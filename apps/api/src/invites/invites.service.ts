import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { InviteDto } from '@wizico/shared';
import { DomainError } from '../common/domain-error';
import { config } from '../config';
import { ListsService } from '../lists/lists.service';
import { PrismaService } from '../prisma/prisma.service';
import { Broadcaster } from '../realtime/broadcaster.service';
import type { AuthUser } from '../auth/auth.types';

const inviteInclude = {
  list: { select: { title: true, owner: { select: { name: true } } } },
} as const;

@Injectable()
export class InvitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lists: ListsService,
    private readonly broadcaster: Broadcaster,
  ) {}

  /**
   * Create an invite. With `email` it is bound to that user (shown in their dashboard);
   * without it, it is a single-use shareable link. Both expire.
   */
  async create(user: AuthUser, listId: string, email?: string): Promise<InviteDto> {
    await this.lists.requireAdmin(listId, user.id);

    let invitee: { id: string } | null = null;
    if (email) {
      if (email === user.email) throw new DomainError('VALIDATION', 'You cannot invite yourself');
      invitee = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (invitee) {
        const already = await this.prisma.membership.count({
          where: { listId, userId: invitee.id },
        });
        if (already) throw new DomainError('VALIDATION', 'This user is already a member');
      }
      // Unknown emails are accepted on purpose: the invite waits until that user signs up
      // (and we do not leak which emails are registered).
    }

    const invite = await this.prisma.invite.create({
      data: {
        token: randomBytes(24).toString('base64url'),
        listId,
        email: email ?? null,
        createdById: user.id,
        expiresAt: new Date(Date.now() + config().INVITE_TTL_HOURS * 3600_000),
      },
      include: inviteInclude,
    });

    if (invitee) this.broadcaster.toUser(invitee.id, 'lists.changed');
    return this.toDto(invite);
  }

  async pendingFor(user: AuthUser): Promise<InviteDto[]> {
    const invites = await this.prisma.invite.findMany({
      where: {
        email: user.email,
        usedAt: null,
        expiresAt: { gt: new Date() },
        list: { memberships: { none: { userId: user.id } } },
      },
      include: inviteInclude,
      orderBy: { createdAt: 'desc' },
    });
    return invites.map((i) => this.toDto(i));
  }

  async preview(user: AuthUser, token: string): Promise<InviteDto & { alreadyMember: boolean }> {
    const invite = await this.prisma.invite.findUnique({
      where: { token },
      include: inviteInclude,
    });
    if (!invite) throw new DomainError('INVITE_INVALID', 'Invite not found');
    const alreadyMember =
      (await this.prisma.membership.count({ where: { listId: invite.listId, userId: user.id } })) >
      0;
    if (!alreadyMember) this.assertUsable(invite, user);
    return { ...this.toDto(invite), alreadyMember };
  }

  async accept(user: AuthUser, token: string): Promise<{ listId: string }> {
    const listId = await this.prisma.$transaction(async (tx) => {
      const invite = await tx.invite.findUnique({ where: { token } });
      if (!invite) throw new DomainError('INVITE_INVALID', 'Invite not found');

      // Idempotent: accepting twice (double click, two tabs) is not an error.
      const member = await tx.membership.count({
        where: { listId: invite.listId, userId: user.id },
      });
      if (member) return invite.listId;

      this.assertUsable(invite, user);

      // Consume atomically: of two concurrent accepts of a single-use link only one wins.
      const consumed = await tx.invite.updateMany({
        where: { id: invite.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date(), usedById: user.id },
      });
      if (consumed.count === 0) {
        throw new DomainError('INVITE_INVALID', 'This invite has already been used');
      }
      await tx.membership.create({
        data: { listId: invite.listId, userId: user.id, role: 'member' },
      });
      return invite.listId;
    });

    const members = await this.lists.members(listId);
    this.broadcaster.toList(listId, 'members.updated', { listId, members });
    for (const m of members) this.broadcaster.toUser(m.userId, 'lists.changed');
    return { listId };
  }

  private assertUsable(
    invite: { email: string | null; usedAt: Date | null; expiresAt: Date },
    user: AuthUser,
  ): void {
    if (invite.usedAt) throw new DomainError('INVITE_INVALID', 'This invite has already been used');
    if (invite.expiresAt <= new Date())
      throw new DomainError('INVITE_INVALID', 'This invite has expired');
    if (invite.email && invite.email !== user.email) {
      throw new DomainError('FORBIDDEN', 'This invite was sent to a different email address');
    }
  }

  private toDto(invite: {
    token: string;
    listId: string;
    email: string | null;
    expiresAt: Date;
    list: { title: string; owner: { name: string } };
  }): InviteDto {
    return {
      token: invite.token,
      listId: invite.listId,
      listTitle: invite.list.title,
      email: invite.email,
      invitedByName: invite.list.owner.name,
      expiresAt: invite.expiresAt.toISOString(),
    };
  }
}
