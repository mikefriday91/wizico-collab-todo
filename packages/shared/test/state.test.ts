import { describe, expect, it } from 'vitest';
import type { TaskDto } from '../src/domain';
import type { ListEvent } from '../src/events';
import { applyEvent, applyOptimistic, applyOptimisticAll, type ConfirmedState } from '../src/state';
import { sortTasks } from '../src/ordering';

const task = (id: string, position: string, over: Partial<TaskDto> = {}): TaskDto => ({
  id,
  listId: 'l',
  text: id,
  textVersion: 1,
  completed: false,
  position,
  createdById: 'alice',
  updatedById: 'alice',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const upsert = (version: number, t: TaskDto): ListEvent => ({
  type: 'task.upserted',
  listId: 'l',
  version,
  opId: `op${version}`,
  actorId: 'alice',
  task: t,
});

const ctx = { userId: 'bob', listId: 'l', now: '2026-01-02T00:00:00.000Z' };

describe('applyEvent', () => {
  const s0: ConfirmedState = { version: 1, tasks: { a: task('a', 'A') } };

  it('applies the next version', () => {
    const res = applyEvent(s0, upsert(2, task('b', 'B')));
    expect(res.status).toBe('applied');
    if (res.status === 'applied') expect(Object.keys(res.state.tasks)).toEqual(['a', 'b']);
  });

  it('ignores already-applied versions (ack + broadcast double delivery)', () => {
    expect(applyEvent(s0, upsert(1, task('b', 'B'))).status).toBe('duplicate');
  });

  it('detects gaps', () => {
    expect(applyEvent(s0, upsert(3, task('b', 'B'))).status).toBe('gap');
  });

  it('removes deleted tasks', () => {
    const res = applyEvent(s0, {
      type: 'task.deleted',
      listId: 'l',
      version: 2,
      opId: 'x',
      actorId: 'alice',
      taskId: 'a',
    });
    expect(res.status === 'applied' && res.state.tasks).toEqual({});
  });
});

describe('applyOptimistic', () => {
  const tasks = { a: task('a', 'A'), b: task('b', 'B') };

  it('creates at the end by default and is idempotent', () => {
    const op = { type: 'task.create' as const, taskId: 'c', text: '  new  ' };
    const next = applyOptimistic(tasks, op, ctx);
    expect(sortTasks(Object.values(next)).map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(next.c!.text).toBe('new');
    expect(applyOptimistic(next, op, ctx)).toBe(next);
  });

  it('ignores ops on unknown tasks (they will be rejected by the server)', () => {
    const op = { type: 'task.setCompleted' as const, taskId: 'zzz', completed: true };
    expect(applyOptimistic(tasks, op, ctx)).toBe(tasks);
  });

  it('replays a queue of offline ops in order', () => {
    const view = applyOptimisticAll(
      tasks,
      [
        { type: 'task.create', taskId: 'c', text: 'c' },
        { type: 'task.move', taskId: 'c', afterId: null, beforeId: 'a' },
        { type: 'task.updateText', taskId: 'c', text: 'C!', baseVersion: 1 },
        { type: 'task.delete', taskId: 'b' },
      ],
      ctx,
    );
    expect(sortTasks(Object.values(view)).map((t) => `${t.id}:${t.text}`)).toEqual(['c:C!', 'a:a']);
  });

  it('restores a task optimistically only when its tombstone is known', () => {
    const op = { type: 'task.restore' as const, taskId: 'z', text: 'back' };
    expect(applyOptimistic(tasks, op, ctx)).toBe(tasks);
    const next = applyOptimistic(tasks, op, { ...ctx, tombstones: { z: task('z', 'C') } });
    expect(next.z?.text).toBe('back');
  });
});
