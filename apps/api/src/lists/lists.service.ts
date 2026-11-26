import { Injectable } from '@nestjs/common';
import { Prisma, type Role } from '@prisma/client';
import { sortTasks, type ListSnapshot, type ListSummaryDto, type MemberDto } from '@wizico/shared';
import { DomainError } from '../common/domain-error';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { Broadcaster } from '../realtime/broadcaster.service';
import { PresenceService } from '../realtime/presence.service';
import { toTaskDto } from '../tasks/task.mapper';
import type { AuthUser } from '../auth/auth.types';

@Injectable()
export class ListsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly broadcaster: Broadcaster,
    private readonly presence: PresenceService,
  ) {}

  /**
   * Resolve the caller's role in a list or fail. Pass a transaction client to check
   * membership atomically with the operation that depends on it.
   */
  async requireRole(listId: string, userId: string, db: Tx = this.prisma): Promise<Role> {
    const membership = await db.membership.findUnique({
      where: { listId_userId: { listId, userId } },
      select: { role: true },
    });
    if (membership) return membership.role;
    const exists = await db.todoList.count({ where: { id: listId } });
    throw exists
      ? new DomainError('NOT_A_MEMBER', 'You are not a member of this list')
      : new DomainError('LIST_NOT_FOUND', 'List not found');
  }

  async requireAdmin(listId: string, userId: string, db: Tx = this.prisma): Promise<void> {
    const role = await this.requireRole(listId, userId, db);
    if (role !== 'admin') throw new DomainError('FORBIDDEN', 'Only the list admin can do this');
  }

  async listsOf(userId: string): Promise<ListSummaryDto[]> {
    const memberships = await this.prisma.membership.findMany({
      where: { userId },
      include: {
        list: {
          include: { owner: { select: { name: true } }, _count: { select: { memberships: true } } },
        },
      },
      orderBy: { list: { createdAt: 'desc' } },
    });
    return memberships.map(({ role, list }) => ({
      id: list.id,
      title: list.title,
      role,
      ownerName: list.owner.name,
      memberCount: list._count.memberships,
      createdAt: list.createdAt.toISOString(),
    }));
  }

  async create(user: AuthUser, title: string): Promise<ListSummaryDto> {
    const list = await this.prisma.todoList.create({
      data: {
        title,
        ownerId: user.id,
        memberships: { create: { userId: user.id, role: 'admin' } },
      },
    });
    return {
      id: list.id,
      title: list.title,
      role: 'admin',
      ownerName: user.name,
      memberCount: 1,
      createdAt: list.createdAt.toISOString(),
    };
  }

  async remove(user: AuthUser, listId: string): Promise<void> {
    const memberIds = await this.prisma.$transaction(async (tx) => {
      await this.requireAdmin(listId, user.id, tx);
      const members = await tx.membership.findMany({ where: { listId }, select: { userId: true } });
      await tx.todoList.delete({ where: { id: listId } }); // cascades tasks/memberships/invites
      return members.map((m) => m.userId);
    });

    // Connected clients get kicked out of the list view; pending offline ops for this
    // list will be rejected with LIST_NOT_FOUND and dropped by the client.
    this.broadcaster.toList(listId, 'list.deleted', { listId, byName: user.name });
    this.broadcaster.evictList(listId);
    this.presence.dropList(listId);
    for (const id of memberIds) this.broadcaster.toUser(id, 'lists.changed');
  }

  async members(listId: string, db: Tx = this.prisma): Promise<MemberDto[]> {
    const memberships = await db.membership.findMany({
      where: { listId },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((m) => ({
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      role: m.role,
    }));
  }

  /**
   * Authoritative snapshot. Read in a REPEATABLE READ transaction so that `version` and
   * `tasks` describe the same point in time (a concurrent op cannot slip in between).
   */
  async snapshot(listId: string, userId: string): Promise<ListSnapshot> {
    const data = await this.prisma.$transaction(
      async (tx) => {
        const role = await this.requireRole(listId, userId, tx);
        const list = await tx.todoList.findUniqueOrThrow({ where: { id: listId } });
        const tasks = await tx.task.findMany({ where: { listId, deletedAt: null } });
        const members = await this.members(listId, tx);
        return { role, list, tasks, members };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    return {
      list: { id: data.list.id, title: data.list.title, ownerId: data.list.ownerId },
      version: data.list.version,
      role: data.role,
      members: data.members,
      tasks: sortTasks(data.tasks.map(toTaskDto)),
      presence: this.presence.users(listId),
    };
  }
}
