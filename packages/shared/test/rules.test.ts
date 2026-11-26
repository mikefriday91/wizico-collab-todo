import { describe, expect, it } from 'vitest';
import { canAttemptDelete, checkTaskDeletion, type DeletionContext } from '../src/rules';

const base = (over: Partial<DeletionContext> = {}): DeletionContext => ({
  actorId: 'alice',
  actorRole: 'admin',
  task: { createdById: 'bob', completed: false },
  editors: [],
  ...over,
});

describe('checkTaskDeletion', () => {
  it('admin can delete any task', () => {
    expect(checkTaskDeletion(base())).toEqual({ allowed: true });
  });

  it('member can delete only own tasks', () => {
    const member = { actorId: 'bob', actorRole: 'member' as const };
    expect(
      checkTaskDeletion(base({ ...member, task: { createdById: 'bob', completed: false } })),
    ).toEqual({ allowed: true });
    expect(
      checkTaskDeletion(base({ ...member, task: { createdById: 'alice', completed: false } })),
    ).toMatchObject({ allowed: false, code: 'FORBIDDEN' });
  });

  it('member cannot delete a completed task, even their own', () => {
    expect(
      checkTaskDeletion(
        base({
          actorId: 'bob',
          actorRole: 'member',
          task: { createdById: 'bob', completed: true },
        }),
      ),
    ).toMatchObject({ allowed: false, code: 'TASK_COMPLETED' });
  });

  it('permission is checked before completion (no information leak via error codes)', () => {
    expect(
      checkTaskDeletion(
        base({
          actorId: 'bob',
          actorRole: 'member',
          task: { createdById: 'alice', completed: true },
        }),
      ),
    ).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('admin needs confirmation to delete a completed task', () => {
    const task = { createdById: 'bob', completed: true };
    expect(checkTaskDeletion(base({ task }))).toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      reason: 'completed',
    });
    expect(checkTaskDeletion(base({ task, confirm: { completed: true } }))).toEqual({
      allowed: true,
    });
  });

  it('requires acknowledgement when someone else is editing the task', () => {
    const editors = [{ userId: 'bob', name: 'Bob' }];
    expect(checkTaskDeletion(base({ editors }))).toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
      reason: 'beingEdited',
      editors,
    });
    expect(checkTaskDeletion(base({ editors, confirm: { beingEdited: true } }))).toEqual({
      allowed: true,
    });
  });

  it('own editing session does not count as "someone else is editing"', () => {
    expect(checkTaskDeletion(base({ editors: [{ userId: 'alice', name: 'Alice' }] }))).toEqual({
      allowed: true,
    });
  });

  it('asks for both confirmations one after another', () => {
    const ctx = base({
      task: { createdById: 'bob', completed: true },
      editors: [{ userId: 'bob', name: 'Bob' }],
    });
    expect(checkTaskDeletion(ctx)).toMatchObject({ reason: 'completed' });
    expect(checkTaskDeletion({ ...ctx, confirm: { completed: true } })).toMatchObject({
      reason: 'beingEdited',
    });
    expect(checkTaskDeletion({ ...ctx, confirm: { completed: true, beingEdited: true } })).toEqual({
      allowed: true,
    });
  });
});

describe('canAttemptDelete', () => {
  it('reflects hard rules only (confirmations are asked later)', () => {
    expect(canAttemptDelete('alice', 'admin', { createdById: 'bob', completed: true })).toBe(true);
    expect(canAttemptDelete('bob', 'member', { createdById: 'bob', completed: true })).toBe(false);
    expect(canAttemptDelete('bob', 'member', { createdById: 'alice', completed: false })).toBe(
      false,
    );
  });
});
