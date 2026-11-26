import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  compareKeys,
  generateKeyBetween,
  isValidKey,
  resolvePosition,
  sortTasks,
  type Positioned,
} from '../src/ordering';

const ids = (tasks: Positioned[]) => sortTasks(tasks).map((t) => t.id);

describe('generateKeyBetween', () => {
  it('produces keys strictly between the bounds', () => {
    expect(generateKeyBetween(null, null)).toBe('V');
    const a = generateKeyBetween(null, null);
    const b = generateKeyBetween(a, null);
    const c = generateKeyBetween(null, a);
    const m = generateKeyBetween(a, b);
    expect(compareKeys(c, a)).toBeLessThan(0);
    expect(compareKeys(a, m)).toBeLessThan(0);
    expect(compareKeys(m, b)).toBeLessThan(0);
  });

  it('rejects invalid or inverted bounds', () => {
    expect(() => generateKeyBetween('b', 'a')).toThrow();
    expect(() => generateKeyBetween('a', 'a')).toThrow();
    expect(() => generateKeyBetween('a0', null)).toThrow(); // trailing zero is invalid
    expect(() => generateKeyBetween('a!', null)).toThrow();
  });

  it('keeps appended keys short (≈1 char per 31 appends)', () => {
    let key: string | null = null;
    for (let i = 0; i < 1000; i++) key = generateKeyBetween(key, null);
    expect(key!.length).toBeLessThanOrEqual(40);
  });

  it('property: any random sequence of insertions keeps keys valid, unique and ordered', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(), { minLength: 1, maxLength: 200 }), (slots) => {
        const keys: string[] = [];
        for (const slot of slots) {
          const i = slot % (keys.length + 1); // insert at index i
          const key = generateKeyBetween(keys[i - 1] ?? null, keys[i] ?? null);
          expect(isValidKey(key)).toBe(true);
          keys.splice(i, 0, key);
        }
        for (let i = 1; i < keys.length; i++) {
          expect(compareKeys(keys[i - 1]!, keys[i]!)).toBeLessThan(0);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe('resolvePosition', () => {
  const list = (): Positioned[] => [
    { id: 'a', position: 'A' },
    { id: 'b', position: 'B' },
    { id: 'c', position: 'C' },
    { id: 'd', position: 'D' },
  ];

  const move = (tasks: Positioned[], id: string, afterId: string | null, beforeId: string | null) =>
    tasks.map((t) =>
      t.id === id ? { ...t, position: resolvePosition(tasks, id, { afterId, beforeId }) } : t,
    );

  it('places the task right after `afterId`', () => {
    expect(ids(move(list(), 'd', 'a', 'b'))).toEqual(['a', 'd', 'b', 'c']);
  });

  it('moves to the top / bottom', () => {
    expect(ids(move(list(), 'c', null, 'a'))).toEqual(['c', 'a', 'b', 'd']);
    expect(ids(move(list(), 'a', 'd', null))).toEqual(['b', 'c', 'd', 'a']);
  });

  it('falls back to `beforeId` when the `afterId` anchor is gone', () => {
    const tasks = list();
    const pos = resolvePosition(tasks, 'a', { afterId: 'zzz', beforeId: 'd' });
    expect(ids(tasks.map((t) => (t.id === 'a' ? { ...t, position: pos } : t)))).toEqual([
      'b',
      'c',
      'a',
      'd',
    ]);
  });

  it('ignores tombstones as anchors but still avoids their keys', () => {
    const tasks: Positioned[] = [
      { id: 'a', position: 'A' },
      { id: 'dead', position: 'AV' }, // deleted task between a and b
      { id: 'b', position: 'B' },
    ];
    const visible = (id: string) => id !== 'dead';
    const pos = resolvePosition(tasks, 'new', { afterId: 'a', beforeId: undefined }, visible);
    expect(pos).not.toBe('AV');
    expect(compareKeys('A', pos)).toBeLessThan(0);
    expect(compareKeys(pos, 'AV')).toBeLessThan(0);
    // Anchoring on a tombstone falls through to the next rule.
    const pos2 = resolvePosition(tasks, 'b', { afterId: 'dead', beforeId: 'a' }, visible);
    expect(compareKeys(pos2, 'A')).toBeLessThan(0);
  });
});

/**
 * Model check of concurrent drag & drop.
 *
 * A server applies ops serially; several clients issue moves/deletes based on their
 * *stale* views (they only see a prefix of the server's event log) and receive events
 * with arbitrary delays. Invariants:
 *   - server keys are always valid and unique (incl. tombstones) => total order, no dupes
 *   - no task is lost or duplicated
 *   - after delivering all events every client has exactly the server's order
 *   - a move whose `afterId` anchor still exists lands right after it
 */
describe('property: concurrent moves converge', () => {
  type Action =
    | { kind: 'move'; client: number; task: number; to: number }
    | { kind: 'delete'; client: number; task: number }
    | { kind: 'deliver'; client: number; count: number };

  const action = (clients: number): fc.Arbitrary<Action> =>
    fc.oneof(
      {
        weight: 5,
        arbitrary: fc.record({
          kind: fc.constant('move' as const),
          client: fc.nat(clients - 1),
          task: fc.nat(),
          to: fc.nat(),
        }),
      },
      {
        weight: 1,
        arbitrary: fc.record({
          kind: fc.constant('delete' as const),
          client: fc.nat(clients - 1),
          task: fc.nat(),
        }),
      },
      {
        weight: 4,
        arbitrary: fc.record({
          kind: fc.constant('deliver' as const),
          client: fc.nat(clients - 1),
          count: fc.integer({ min: 1, max: 3 }),
        }),
      },
    );

  interface ServerTask extends Positioned {
    deleted: boolean;
  }
  type Event = { id: string; position: string; deleted: boolean };

  it('holds for random interleavings', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 8 }),
        fc.integer({ min: 2, max: 4 }),
        fc.array(action(4), { maxLength: 80 }),
        (taskCount, clientCount, actions) => {
          // --- initial state, identical everywhere
          let key: string | null = null;
          const server = new Map<string, ServerTask>();
          for (let i = 0; i < taskCount; i++) {
            key = generateKeyBetween(key, null);
            server.set(`t${i}`, { id: `t${i}`, position: key, deleted: false });
          }
          const log: Event[] = [];
          const clients = Array.from({ length: clientCount }, () => ({
            seen: 0,
            view: new Map([...server.values()].map((t) => [t.id, { ...t }])),
          }));

          const visibleOrder = (m: Map<string, ServerTask>) =>
            ids([...m.values()].filter((t) => !t.deleted));

          for (const a of actions) {
            const client = clients[a.client % clientCount]!;
            const order = visibleOrder(client.view);
            if (a.kind === 'deliver') {
              for (let i = 0; i < a.count && client.seen < log.length; i++) {
                const e = log[client.seen++]!;
                client.view.set(e.id, { ...e });
              }
              continue;
            }
            if (order.length === 0) continue;
            const taskId = order[a.task % order.length]!;

            if (a.kind === 'delete') {
              const t = server.get(taskId)!;
              if (t.deleted) continue; // server would answer "already deleted"
              t.deleted = true;
              log.push({ ...t });
              continue;
            }

            // Client computes neighbours from its own (possibly stale) view.
            const without = order.filter((id) => id !== taskId);
            const to = a.to % (without.length + 1);
            const afterId = without[to - 1] ?? null;
            const beforeId = without[to] ?? null;

            // Server applies against its authoritative state.
            const t = server.get(taskId)!;
            if (t.deleted) continue; // server rejects: TASK_DELETED
            const isAnchor = (id: string) => !server.get(id)?.deleted;
            t.position = resolvePosition(
              [...server.values()],
              taskId,
              { afterId, beforeId },
              isAnchor,
            );
            log.push({ ...t });

            const serverOrder = visibleOrder(server);
            if (afterId && isAnchor(afterId)) {
              expect(serverOrder[serverOrder.indexOf(afterId) + 1]).toBe(taskId);
            }
          }

          // --- invariants
          const keys = [...server.values()].map((t) => t.position);
          expect(new Set(keys).size).toBe(keys.length);
          keys.forEach((k) => expect(isValidKey(k)).toBe(true));
          expect(ids([...server.values()]).sort()).toEqual([...server.keys()].sort());

          for (const client of clients) {
            while (client.seen < log.length) {
              const e = log[client.seen++]!;
              client.view.set(e.id, { ...e });
            }
            expect(visibleOrder(client.view)).toEqual(visibleOrder(server));
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});
