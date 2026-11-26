import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type Role, type Task } from '@prisma/client';
import {
  checkTaskDeletion,
  resolvePosition,
  sortTasks,
  type CreateTaskOp,
  type DeleteTaskOp,
  type ListEvent,
  type MoveTaskOp,
  type OpAck,
  type OpEnvelope,
  type RestoreTaskOp,
  type SetCompletedOp,
  type UpdateTextOp,
} from '@wizico/shared';
import type { AuthUser } from '../auth/auth.types';
import { DomainError } from '../common/domain-error';
import { ListLock } from '../common/list-lock';
import { ListsService } from '../lists/lists.service';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { Broadcaster } from '../realtime/broadcaster.service';
import { PresenceService } from '../realtime/presence.service';
import { toTaskDto } from './task.mapper';

/** What an op handler decided: nothing changed, or a task was upserted / deleted. */
type Change =
  { kind: 'none' } | { kind: 'upsert'; task: Task } | { kind: 'delete'; taskId: string };

interface OpContext {
  tx: Tx;
  user: AuthUser;
  role: Role;
  listId: string;
}

/**
 * Applies client operations to a list.
 *
 * Pipeline for every op (single DB transaction):
 *   1. idempotency  - (userId, opId) already processed? return the stored ack, no side effects
 *   2. lock         - SELECT ... FOR UPDATE on the list row: ops on one list are serialized
 *                     (also across API instances), ops on different lists run in parallel
 *   3. authorize    - membership is re-checked inside the transaction
 *   4. apply        - validate business rules against the *current* state, mutate
 *   5. version      - list.version += 1 if something changed; the event carries the version
 *   6. record       - store the ack in ProcessedOp
 * After commit: broadcast the event to the list room, then return the ack (same socket,
 * so the actor always receives the broadcast before the ack; both are deduped by version).
 */
@Injectable()
export class OpsService {
  private readonly logger = new Logger(OpsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly lists: ListsService,
    private readonly presence: PresenceService,
    private readonly broadcaster: Broadcaster,
    private readonly lock: ListLock,
  ) {}

  async apply(user: AuthUser, envelope: OpEnvelope): Promise<OpAck> {
    const { listId, opId } = envelope;
    try {
      return await this.lock.run(listId, async () => {
        const { ack, events } = await this.prisma.$transaction((tx) =>
          this.applyInTx(tx, user, envelope),
        );
        for (const event of events) this.broadcaster.toList(listId, 'list.event', event);
        if (events.some((e) => e.type === 'task.deleted')) this.afterDelete(listId, events);
        return ack;
      });
    } catch (err) {
      if (err instanceof DomainError) return { ok: false, error: err.toOpError() };
      if (isUniqueViolation(err)) {
        // Two concurrent creates with the same client id, or an (astronomically unlikely)
        // position collision. Safe to ask the client to retry; nothing was committed.
        this.logger.warn(`Unique violation for op ${opId}: ${String(err)}`);
      } else {
        this.logger.error(`Op ${opId} failed`, err instanceof Error ? err.stack : String(err));
      }
      return { ok: false, error: { code: 'INTERNAL', message: 'Could not apply the change' } };
    }
  }

  private async applyInTx(
    tx: Tx,
    user: AuthUser,
    { opId, listId, op }: OpEnvelope,
  ): Promise<{ ack: OpAck; events: ListEvent[] }> {
    const processed = await tx.processedOp.findUnique({
      where: { userId_opId: { userId: user.id, opId } },
    });
    if (processed) {
      const stored = processed.result as unknown as OpAck;
      return { ack: stored.ok ? { ...stored, duplicate: true } : stored, events: [] };
    }

    const locked = await tx.$queryRaw<{ version: number }[]>`
      SELECT version FROM "TodoList" WHERE id = ${listId}::uuid FOR UPDATE`;
    const current = locked[0];
    if (!current) throw new DomainError('LIST_NOT_FOUND', 'List not found');

    const role = await this.lists.requireRole(listId, user.id, tx);
    const ctx: OpContext = { tx, user, role, listId };

    let change: Change;
    switch (op.type) {
      case 'task.create':
        change = await this.create(ctx, op);
        break;
      case 'task.updateText':
        change = await this.updateText(ctx, op);
        break;
      case 'task.setCompleted':
        change = await this.setCompleted(ctx, op);
        break;
      case 'task.move':
        change = await this.move(ctx, op);
        break;
      case 'task.delete':
        change = await this.remove(ctx, op);
        break;
      case 'task.restore':
        change = await this.restore(ctx, op);
        break;
    }

    let version = current.version;
    const events: ListEvent[] = [];
    if (change.kind !== 'none') {
      version += 1;
      await tx.todoList.update({ where: { id: listId }, data: { version } });
      const base = { listId, version, opId, actorId: user.id };
      events.push(
        change.kind === 'upsert'
          ? { ...base, type: 'task.upserted', task: toTaskDto(change.task) }
          : { ...base, type: 'task.deleted', taskId: change.taskId },
      );
    }

    const ack: OpAck = { ok: true, version, events };
    await tx.processedOp.create({
      data: { userId: user.id, opId, listId, result: ack as unknown as Prisma.InputJsonValue },
    });
    return { ack, events };
  }

  // ---------------------------------------------------------------- handlers

  private async create(ctx: OpContext, op: CreateTaskOp): Promise<Change> {
    const existing = await ctx.tx.task.findUnique({ where: { id: op.taskId } });
    if (existing) {
      // Same task re-sent under a new opId (e.g. client lost its queue metadata): no-op.
      if (existing.listId === ctx.listId && existing.createdById === ctx.user.id) {
        return { kind: 'none' };
      }
      throw new DomainError('VALIDATION', 'Task id is already in use');
    }
    const position = await this.position(ctx, op.taskId, {
      afterId: op.afterId ?? undefined,
      beforeId: undefined,
    });
    const task = await ctx.tx.task.create({
      data: {
        id: op.taskId,
        listId: ctx.listId,
        text: op.text,
        position,
        createdById: ctx.user.id,
        updatedById: ctx.user.id,
      },
    });
    return { kind: 'upsert', task };
  }

  /**
   * Optimistic concurrency control on the text field:
   *   - same text as the server already has -> no-op (concurrent identical edits converge)
   *   - baseVersion == textVersion          -> apply, textVersion += 1
   *   - otherwise                           -> TEXT_CONFLICT with the current server task,
   *                                            the client asks the user to resolve
   */
  private async updateText(ctx: OpContext, op: UpdateTextOp): Promise<Change> {
    const task = await this.findLive(ctx, op.taskId);
    if (task.text === op.text) return { kind: 'none' };
    if (task.textVersion !== op.baseVersion) {
      const author = await ctx.tx.user.findUnique({
        where: { id: task.updatedById },
        select: { name: true },
      });
      throw new DomainError(
        'TEXT_CONFLICT',
        `${author?.name ?? 'Someone'} changed this task while you were editing`,
        {
          serverTask: toTaskDto(task),
          editors: author ? [{ userId: task.updatedById, name: author.name }] : [],
        },
      );
    }
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: { text: op.text, textVersion: { increment: 1 }, updatedById: ctx.user.id },
    });
    return { kind: 'upsert', task: updated };
  }

  private async setCompleted(ctx: OpContext, op: SetCompletedOp): Promise<Change> {
    const task = await this.findLive(ctx, op.taskId);
    if (task.completed === op.completed) return { kind: 'none' };
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: { completed: op.completed, updatedById: ctx.user.id },
    });
    return { kind: 'upsert', task: updated };
  }

  private async move(ctx: OpContext, op: MoveTaskOp): Promise<Change> {
    const task = await this.findLive(ctx, op.taskId);

    // Already exactly where the client wants it (e.g. both users made the same move).
    const visible = sortTasks(
      await ctx.tx.task.findMany({
        where: { listId: ctx.listId, deletedAt: null },
        select: { id: true, position: true },
      }),
    );
    const idx = visible.findIndex((t) => t.id === task.id);
    if (
      (visible[idx - 1]?.id ?? null) === op.afterId &&
      (visible[idx + 1]?.id ?? null) === op.beforeId
    ) {
      return { kind: 'none' };
    }

    const position = await this.position(ctx, task.id, op);
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: { position, updatedById: ctx.user.id },
    });
    return { kind: 'upsert', task: updated };
  }

  private async remove(ctx: OpContext, op: DeleteTaskOp): Promise<Change> {
    const task = await this.findInList(ctx, op.taskId);
    // Idempotent: the desired end state ("task is gone") is already reached.
    if (task.deletedAt) return { kind: 'none' };

    const decision = checkTaskDeletion({
      actorId: ctx.user.id,
      actorRole: ctx.role,
      task,
      editors: this.presence.editorsOf(ctx.listId, task.id),
      confirm: op.confirm,
    });
    if (!decision.allowed) {
      throw new DomainError(
        decision.code,
        decision.message,
        decision.code === 'CONFIRMATION_REQUIRED'
          ? { reason: decision.reason, editors: decision.editors }
          : undefined,
      );
    }

    await ctx.tx.task.update({
      where: { id: task.id },
      data: { deletedAt: new Date(), deletedById: ctx.user.id, updatedById: ctx.user.id },
    });
    return { kind: 'delete', taskId: task.id };
  }

  /**
   * Undo a delete (any member may restore, like "undo" in a shared document). The task
   * keeps its old position key: keys stay unique across tombstones, so it cannot collide.
   */
  private async restore(ctx: OpContext, op: RestoreTaskOp): Promise<Change> {
    const task = await this.findInList(ctx, op.taskId);
    if (!task.deletedAt) return { kind: 'none' }; // someone already restored it
    const textChanged = op.text !== undefined && op.text !== task.text;
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: {
        deletedAt: null,
        deletedById: null,
        updatedById: ctx.user.id,
        ...(textChanged ? { text: op.text, textVersion: { increment: 1 } } : {}),
      },
    });
    return { kind: 'upsert', task: updated };
  }

  // ---------------------------------------------------------------- helpers

  private async findInList(ctx: OpContext, taskId: string): Promise<Task> {
    const task = await ctx.tx.task.findUnique({ where: { id: taskId } });
    if (!task || task.listId !== ctx.listId) {
      throw new DomainError('TASK_NOT_FOUND', 'Task not found');
    }
    return task;
  }

  private async findLive(ctx: OpContext, taskId: string): Promise<Task> {
    const task = await this.findInList(ctx, taskId);
    if (task.deletedAt) {
      const by = task.deletedById
        ? await ctx.tx.user.findUnique({ where: { id: task.deletedById }, select: { name: true } })
        : null;
      throw new DomainError('TASK_DELETED', `This task was deleted by ${by?.name ?? 'someone'}`, {
        deletedByName: by?.name,
        serverTask: toTaskDto(task),
      });
    }
    return task;
  }

  /** Server-side position resolution against the current (locked) state of the list. */
  private async position(
    ctx: OpContext,
    taskId: string,
    intent: { afterId: string | null | undefined; beforeId: string | null | undefined },
  ): Promise<string> {
    const all = await ctx.tx.task.findMany({
      where: { listId: ctx.listId },
      select: { id: true, position: true, deletedAt: true },
    });
    const live = new Set(all.filter((t) => !t.deletedAt).map((t) => t.id));
    return resolvePosition(all, taskId, intent, (id) => live.has(id));
  }

  private afterDelete(listId: string, events: ListEvent[]): void {
    let changed = false;
    for (const e of events) {
      if (e.type === 'task.deleted') changed = this.presence.clearTask(listId, e.taskId) || changed;
    }
    if (changed) {
      this.broadcaster.toList(listId, 'presence.state', {
        listId,
        users: this.presence.users(listId),
      });
    }
  }
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}
