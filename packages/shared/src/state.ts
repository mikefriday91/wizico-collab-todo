import type { TaskDto } from './domain';
import type { ListEvent } from './events';
import type { Op } from './ops';
import { resolvePosition } from './ordering';

/**
 * Pure state transitions used by the client.
 *
 *   confirmed state  = server snapshot + server events (strictly in version order)
 *   visible state    = confirmed state + pending (not yet acknowledged) ops, re-applied
 *
 * Re-deriving the visible state from scratch on every change makes optimistic updates,
 * rollbacks (just drop the rejected op) and offline work fall out of the same mechanism.
 */

export type TaskMap = Readonly<Record<string, TaskDto>>;

export interface ConfirmedState {
  version: number;
  tasks: TaskMap;
}

export type EventApplyResult =
  | { status: 'applied'; state: ConfirmedState }
  /** Event version <= current: already applied (e.g. delivered via ack *and* broadcast). */
  | { status: 'duplicate' }
  /** Event version > current + 1: we missed something and must resync from a snapshot. */
  | { status: 'gap' };

export function applyEvent(state: ConfirmedState, event: ListEvent): EventApplyResult {
  if (event.version <= state.version) return { status: 'duplicate' };
  if (event.version !== state.version + 1) return { status: 'gap' };

  const tasks: Record<string, TaskDto> = { ...state.tasks };
  if (event.type === 'task.upserted') tasks[event.task.id] = event.task;
  else delete tasks[event.taskId];

  return { status: 'applied', state: { version: event.version, tasks } };
}

export interface OptimisticContext {
  userId: string;
  listId: string;
  now: string;
  /** Last known state of tasks deleted recently (lets `task.restore` be optimistic). */
  tombstones?: TaskMap;
}

/**
 * Best-effort local prediction of what the server will do. Business rules are *not*
 * re-checked here (UI does it before enqueueing); if the prediction is wrong the server's
 * events/ack win and the visible state is recomputed.
 */
export function applyOptimistic(tasks: TaskMap, op: Op, ctx: OptimisticContext): TaskMap {
  const next: Record<string, TaskDto> = { ...tasks };
  const touch = (t: TaskDto, patch: Partial<TaskDto>): TaskDto => ({
    ...t,
    ...patch,
    updatedById: ctx.userId,
    updatedAt: ctx.now,
  });

  switch (op.type) {
    case 'task.create': {
      if (next[op.taskId]) return tasks;
      next[op.taskId] = {
        id: op.taskId,
        listId: ctx.listId,
        text: op.text.trim(),
        textVersion: 1,
        completed: false,
        position: resolvePosition(Object.values(tasks), op.taskId, {
          afterId: op.afterId ?? undefined,
          beforeId: undefined,
        }),
        createdById: ctx.userId,
        updatedById: ctx.userId,
        updatedAt: ctx.now,
      };
      return next;
    }
    case 'task.updateText': {
      const t = next[op.taskId];
      if (!t) return tasks;
      next[op.taskId] = touch(t, { text: op.text.trim() });
      return next;
    }
    case 'task.setCompleted': {
      const t = next[op.taskId];
      if (!t) return tasks;
      next[op.taskId] = touch(t, { completed: op.completed });
      return next;
    }
    case 'task.move': {
      const t = next[op.taskId];
      if (!t) return tasks;
      const position = resolvePosition(Object.values(tasks), op.taskId, op);
      next[op.taskId] = touch(t, { position });
      return next;
    }
    case 'task.delete': {
      if (!next[op.taskId]) return tasks;
      delete next[op.taskId];
      return next;
    }
    case 'task.restore': {
      const t = ctx.tombstones?.[op.taskId];
      if (next[op.taskId] || !t) return tasks; // unknown tombstone: wait for the server event
      next[op.taskId] = touch(t, op.text ? { text: op.text.trim() } : {});
      return next;
    }
  }
}

export function applyOptimisticAll(
  tasks: TaskMap,
  ops: readonly Op[],
  ctx: OptimisticContext,
): TaskMap {
  return ops.reduce((acc, op) => applyOptimistic(acc, op, ctx), tasks);
}

export function toTaskMap(tasks: readonly TaskDto[]): TaskMap {
  return Object.fromEntries(tasks.map((t) => [t.id, t]));
}
