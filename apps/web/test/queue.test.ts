import { describe, expect, it } from 'vitest';
import type { ListEvent, Op, TaskDto } from '@wizico/shared';
import { dropTaskOps, enqueue, rebaseAfterAck, type PendingOp } from '../src/lib/sync/queue';

const T = '00000000-0000-4000-8000-000000000001';
const U = '00000000-0000-4000-8000-000000000002';

let n = 0;
const push = (q: PendingOp[], op: Op, inFlight: string | null = null) =>
  enqueue(q, op, `op${++n}`, 0, inFlight);

const edit = (text: string, baseVersion = 1): Op => ({
  type: 'task.updateText',
  taskId: T,
  text,
  baseVersion,
});

describe('enqueue', () => {
  it('folds text edits into a pending create', () => {
    let q = push([], { type: 'task.create', taskId: T, text: 'a' });
    q = push(q, edit('ab'));
    expect(q).toHaveLength(1);
    expect(q[0]!.op).toMatchObject({ type: 'task.create', text: 'ab' });
  });

  it('coalesces consecutive unsent text edits, keeping the original baseVersion', () => {
    let q = push([], edit('a', 3));
    q = push(q, edit('ab', 3));
    expect(q).toHaveLength(1);
    expect(q[0]!.op).toMatchObject({ text: 'ab', baseVersion: 3 });
  });

  it('never mutates the op in flight', () => {
    let q = push([], edit('a', 1));
    const inFlight = q[0]!.opId;
    q = push(q, edit('ab', 1), inFlight);
    expect(q.map((p) => (p.op as { text: string }).text)).toEqual(['a', 'ab']);
  });

  it('keeps only the latest completion state of a task', () => {
    let q = push([], { type: 'task.setCompleted', taskId: T, completed: true });
    q = push(q, { type: 'task.setCompleted', taskId: T, completed: false });
    expect(q).toHaveLength(1);
    expect(q[0]!.op).toMatchObject({ completed: false });
  });

  it('does not coalesce across an intermediate op on the same task (order matters)', () => {
    let q = push([], { type: 'task.setCompleted', taskId: T, completed: true });
    q = push(q, { type: 'task.delete', taskId: T });
    q = push(q, { type: 'task.setCompleted', taskId: T, completed: false });
    expect(q.map((p) => p.op.type)).toEqual([
      'task.setCompleted',
      'task.delete',
      'task.setCompleted',
    ]);
  });

  it('does not coalesce across different tasks or op types', () => {
    let q = push([], edit('a'));
    q = push(q, { type: 'task.updateText', taskId: U, text: 'x', baseVersion: 1 });
    q = push(q, { type: 'task.move', taskId: T, afterId: null, beforeId: null });
    q = push(q, { type: 'task.move', taskId: T, afterId: U, beforeId: null });
    expect(q).toHaveLength(4);
  });
});

describe('rebaseAfterAck', () => {
  const upserted = (textVersion: number): ListEvent => ({
    type: 'task.upserted',
    listId: 'l',
    version: 10,
    opId: 'x',
    actorId: 'me',
    task: { id: T, textVersion } as TaskDto,
  });

  it('rebases own follow-up edits onto the version our edit produced', () => {
    const acked = edit('a', 1);
    const q: PendingOp[] = [{ opId: 'b', op: edit('ab', 1), enqueuedAt: 0, attempts: 0 }];
    expect(rebaseAfterAck(q, acked, [upserted(2)])[0]!.op).toMatchObject({ baseVersion: 2 });
  });

  it('does nothing for no-op acks (no event) or other tasks', () => {
    const q: PendingOp[] = [{ opId: 'b', op: edit('ab', 1), enqueuedAt: 0, attempts: 0 }];
    expect(rebaseAfterAck(q, edit('a', 1), [])[0]!.op).toMatchObject({ baseVersion: 1 });
  });
});

describe('dropTaskOps', () => {
  it('removes ops for a task, optionally filtered by type', () => {
    let q = push([], edit('a'));
    q = push(q, { type: 'task.move', taskId: T, afterId: null, beforeId: null });
    q = push(q, { type: 'task.setCompleted', taskId: U, completed: true });
    const res = dropTaskOps(q, T, ['task.updateText']);
    expect(res.dropped).toHaveLength(1);
    expect(res.queue.map((p) => p.op.type)).toEqual(['task.move', 'task.setCompleted']);
  });
});
