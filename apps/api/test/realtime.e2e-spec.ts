import { DEMO_LIST_ID } from '../src/seed-data';
import {
  ALICE,
  BOB,
  CAROL,
  Client,
  eventually,
  http,
  login,
  newId,
  resetDb,
  startApp,
  type TestEnv,
} from './helpers';

/**
 * End-to-end scenarios from the task spec, run against the real NestJS app, Postgres and
 * Socket.IO clients. Each conflict scenario from "Обработка конфликтов" has a test here.
 */
describe('Collaborative list (e2e)', () => {
  let env: TestEnv;
  let alice: Client;
  let bob: Client;
  const L = DEMO_LIST_ID;

  beforeAll(async () => {
    env = await startApp();
  });

  afterAll(async () => {
    await env.prisma.$disconnect();
    await env.app.close();
  });

  beforeEach(async () => {
    await resetDb(env.prisma);
    alice = await Client.connect(env, ALICE);
    bob = await Client.connect(env, BOB);
    await alice.join(L);
    await bob.join(L);
  });

  afterEach(() => {
    alice.close();
    bob.close();
  });

  const createTask = async (client: Client, text: string) => {
    const taskId = newId();
    const ack = await client.op(L, { type: 'task.create', taskId, text });
    expect(ack).toMatchObject({ ok: true });
    return taskId;
  };

  describe('sync & presence', () => {
    it('sends a consistent snapshot on join and syncs late joiners', async () => {
      const id = await createTask(alice, 'created before Bob reconnects');
      bob.close();
      bob = await Client.connect(env, BOB);
      const snap = await bob.join(L);
      expect(snap.tasks.map((t) => t.id)).toContain(id);
      expect(snap.version).toBe(alice.version);
      expect(snap.role).toBe('member');
    });

    it('broadcasts who is online and which task they edit', async () => {
      const id = await createTask(alice, 'x');
      bob.focus(L, id);
      await eventually(() =>
        expect(alice.presence).toEqual(
          expect.arrayContaining([{ userId: BOB.id, name: 'Bob', editingTaskId: id }]),
        ),
      );
      bob.close();
      await eventually(() => expect(alice.presence.map((p) => p.userId)).toEqual([ALICE.id]));
    });

    it('rejects non-members and malformed payloads', async () => {
      const carol = await Client.connect(env, CAROL);
      expect(await carol.joinRaw(L)).toMatchObject({ ok: false, error: { code: 'NOT_A_MEMBER' } });
      expect(
        await carol.op(L, { type: 'task.create', taskId: newId(), text: 'hack' }),
      ).toMatchObject({
        ok: false,
        error: { code: 'NOT_A_MEMBER' },
      });
      expect(
        await alice.op(L, { type: 'task.create', taskId: 'not-a-uuid', text: '' } as never),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
      carol.close();
    });

    it('refuses sockets without a valid token', async () => {
      const { io } = await import('socket.io-client');
      const s = io(env.url, {
        auth: { token: 'garbage' },
        transports: ['websocket'],
        reconnection: false,
      });
      const err = await new Promise<Error>((resolve) => s.once('connect_error', resolve));
      expect(err.message).toBe('UNAUTHORIZED');
      s.close();
    });
  });

  describe('idempotency', () => {
    it('applies a re-sent op (same opId) exactly once', async () => {
      const opId = newId();
      const op = { type: 'task.create' as const, taskId: newId(), text: 'once' };
      const first = await alice.op(L, op, opId);
      const second = await alice.op(L, op, opId);
      expect(first).toMatchObject({ ok: true });
      expect(second).toMatchObject({ ok: true, duplicate: true });
      if (first.ok && second.ok) expect(second.version).toBe(first.version);
      await eventually(() => expect(bob.events).toHaveLength(1));
    });

    it('events carry consecutive versions (clients can detect gaps)', async () => {
      for (let i = 0; i < 5; i++) await createTask(i % 2 ? alice : bob, `t${i}`);
      await eventually(() => expect(bob.events).toHaveLength(5));
      const versions = bob.events.map((e) => e.version);
      expect(versions).toEqual([...versions].sort((a, b) => a - b));
      expect(new Set(versions).size).toBe(5);
    });
  });

  describe('conflict: concurrent text edits', () => {
    it('first write wins, the second gets TEXT_CONFLICT with the current server state', async () => {
      const id = await createTask(alice, 'original');
      const [a, b] = await Promise.all([
        alice.op(L, { type: 'task.updateText', taskId: id, text: 'Alice version', baseVersion: 1 }),
        bob.op(L, { type: 'task.updateText', taskId: id, text: 'Bob version', baseVersion: 1 }),
      ]);
      const results = [a, b];
      const winner = results.find((r) => r.ok);
      const loser = results.find((r) => !r.ok);
      expect(winner).toBeDefined();
      expect(loser).toMatchObject({
        ok: false,
        error: { code: 'TEXT_CONFLICT', details: { serverTask: { textVersion: 2 } } },
      });

      // The loser resolves (e.g. "keep mine") by re-submitting on top of the new version.
      const loserClient = loser === a ? alice : bob;
      const retry = await loserClient.op(L, {
        type: 'task.updateText',
        taskId: id,
        text: 'merged',
        baseVersion: 2,
      });
      expect(retry).toMatchObject({ ok: true });
      await eventually(() => {
        expect(alice.tasks.get(id)?.text).toBe('merged');
        expect(bob.tasks.get(id)?.text).toBe('merged');
      });
    });

    it('identical concurrent edits converge without a conflict', async () => {
      const id = await createTask(alice, 'typo');
      const [a, b] = await Promise.all([
        alice.op(L, { type: 'task.updateText', taskId: id, text: 'fixed', baseVersion: 1 }),
        bob.op(L, { type: 'task.updateText', taskId: id, text: 'fixed', baseVersion: 1 }),
      ]);
      expect(a.ok && b.ok).toBe(true);
    });
  });

  describe('conflict: delete while someone edits', () => {
    it('warns the deleter, tells the editor, and lets the editor restore their draft', async () => {
      const id = await createTask(bob, 'being edited');
      bob.focus(L, id);
      await eventually(() =>
        expect(alice.presence.find((p) => p.userId === BOB.id)?.editingTaskId).toBe(id),
      );

      expect(await alice.op(L, { type: 'task.delete', taskId: id })).toMatchObject({
        ok: false,
        error: {
          code: 'CONFIRMATION_REQUIRED',
          details: { reason: 'beingEdited', editors: [{ userId: BOB.id, name: 'Bob' }] },
        },
      });
      expect(
        await alice.op(L, { type: 'task.delete', taskId: id, confirm: { beingEdited: true } }),
      ).toMatchObject({ ok: true });

      // Bob is told, and his focus presence is cleared server-side.
      await eventually(() => expect(bob.tasks.has(id)).toBe(false));
      await eventually(() =>
        expect(alice.presence.find((p) => p.userId === BOB.id)?.editingTaskId).toBeNull(),
      );

      // Bob's in-flight save is rejected with a specific code (UI offers "restore").
      expect(
        await bob.op(L, { type: 'task.updateText', taskId: id, text: 'my draft', baseVersion: 1 }),
      ).toMatchObject({
        ok: false,
        error: { code: 'TASK_DELETED', details: { deletedByName: 'Alice' } },
      });

      expect(await bob.op(L, { type: 'task.restore', taskId: id, text: 'my draft' })).toMatchObject(
        {
          ok: true,
        },
      );
      await eventually(() => expect(alice.tasks.get(id)?.text).toBe('my draft'));
    });

    it('deleting an already deleted task is an idempotent no-op', async () => {
      const id = await createTask(alice, 'x');
      const [a, b] = await Promise.all([
        alice.op(L, { type: 'task.delete', taskId: id }),
        alice.op(L, { type: 'task.delete', taskId: id }),
      ]);
      expect(a.ok && b.ok).toBe(true);
      await eventually(() =>
        expect(bob.events.filter((e) => e.type === 'task.deleted')).toHaveLength(1),
      );
    });
  });

  describe('conflict: concurrent drag & drop', () => {
    it('keeps a valid, identical order for everyone', async () => {
      const snap = await alice.join(L);
      const ids = snap.tasks.map((t) => t.id); // 4 seeded tasks: [0,1,2,3]
      const [t0, t1, t2, t3] = ids as [string, string, string, string];

      // Both users drop different tasks into the same gap, and both move t0 to different
      // places, all based on the same (soon stale) view.
      await Promise.all([
        alice.op(L, { type: 'task.move', taskId: t3, afterId: t1, beforeId: t2 }),
        bob.op(L, { type: 'task.move', taskId: t0, afterId: t1, beforeId: t2 }),
        alice.op(L, { type: 'task.move', taskId: t0, afterId: null, beforeId: t1 }),
        bob.op(L, { type: 'task.move', taskId: t2, afterId: null, beforeId: t0 }),
      ]);

      const final = await bob.socket.emitWithAck('list.sync', { listId: L });
      if (!final.ok) throw new Error('sync failed');
      const serverOrder = final.snapshot.tasks.map((t) => t.id);
      const positions = final.snapshot.tasks.map((t) => t.position);

      expect([...serverOrder].sort()).toEqual([...ids].sort()); // nothing lost/duplicated
      expect(new Set(positions).size).toBe(positions.length); // unique keys
      await eventually(() => {
        expect(alice.order()).toEqual(serverOrder);
        expect(bob.order()).toEqual(serverOrder);
      });
    });

    it('falls back gracefully when the drop anchor was deleted concurrently', async () => {
      const ids = (await alice.join(L)).tasks.map((t) => t.id);
      const [t0, t1, t2, t3] = ids as [string, string, string, string];
      await alice.op(L, { type: 'task.delete', taskId: t1 });
      // Bob still sees t1 and drops t3 after it.
      expect(
        await bob.op(L, { type: 'task.move', taskId: t3, afterId: t1, beforeId: t2 }),
      ).toMatchObject({
        ok: true,
      });
      await eventually(() => expect(bob.order()).toEqual([t0, t3, t2]));
    });

    it('rejects moving a deleted task', async () => {
      const id = await createTask(alice, 'gone');
      await alice.op(L, { type: 'task.delete', taskId: id });
      expect(
        await bob.op(L, { type: 'task.move', taskId: id, afterId: null, beforeId: null }),
      ).toMatchObject({ ok: false, error: { code: 'TASK_DELETED' } });
    });
  });

  describe('permissions & business rules', () => {
    it('member can delete only own tasks', async () => {
      const alicesTask = await createTask(alice, 'by alice');
      const bobsTask = await createTask(bob, 'by bob');
      expect(await bob.op(L, { type: 'task.delete', taskId: alicesTask })).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
      expect(await bob.op(L, { type: 'task.delete', taskId: bobsTask })).toMatchObject({
        ok: true,
      });
    });

    it('completed task: member must un-check first, admin must confirm', async () => {
      const id = await createTask(bob, 'done');
      await bob.op(L, { type: 'task.setCompleted', taskId: id, completed: true });

      expect(await bob.op(L, { type: 'task.delete', taskId: id })).toMatchObject({
        ok: false,
        error: { code: 'TASK_COMPLETED' },
      });
      expect(await alice.op(L, { type: 'task.delete', taskId: id })).toMatchObject({
        ok: false,
        error: { code: 'CONFIRMATION_REQUIRED', details: { reason: 'completed' } },
      });
      expect(
        await alice.op(L, { type: 'task.delete', taskId: id, confirm: { completed: true } }),
      ).toMatchObject({ ok: true });
    });

    it('setCompleted is absolute, so concurrent "check" clicks do not cancel out', async () => {
      const id = await createTask(alice, 'x');
      await Promise.all([
        alice.op(L, { type: 'task.setCompleted', taskId: id, completed: true }),
        bob.op(L, { type: 'task.setCompleted', taskId: id, completed: true }),
      ]);
      await eventually(() => expect(bob.tasks.get(id)?.completed).toBe(true));
    });
  });

  describe('offline replay', () => {
    it('applies a queued batch in order; stale edits surface as conflicts', async () => {
      const id = await createTask(alice, 'shared');
      bob.close(); // Bob goes offline...
      await alice.op(L, {
        type: 'task.updateText',
        taskId: id,
        text: 'Alice edited online',
        baseVersion: 1,
      });

      // ...and queued these while offline (based on textVersion 1).
      const created = newId();
      const queue = [
        { type: 'task.create' as const, taskId: created, text: 'made offline' },
        { type: 'task.move' as const, taskId: created, afterId: null, beforeId: id },
        {
          type: 'task.updateText' as const,
          taskId: id,
          text: 'Bob edited offline',
          baseVersion: 1,
        },
        {
          type: 'task.updateText' as const,
          taskId: created,
          text: 'made offline (edited)',
          baseVersion: 1,
        },
      ];

      bob = await Client.connect(env, BOB);
      await bob.join(L);
      const acks = [];
      for (const op of queue) acks.push(await bob.op(L, op)); // sequential = original order
      expect(acks.map((a) => (a.ok ? 'ok' : a.error.code))).toEqual([
        'ok',
        'ok',
        'TEXT_CONFLICT',
        'ok',
      ]);

      await eventually(() => {
        expect(alice.order().indexOf(created)).toBeLessThan(alice.order().indexOf(id));
        expect(alice.tasks.get(created)?.text).toBe('made offline (edited)');
        expect(alice.tasks.get(id)?.text).toBe('Alice edited online');
      });
    });
  });

  describe('lists & invites (HTTP)', () => {
    it('only the admin can delete a list; members are notified', async () => {
      const bobToken = await login(env, BOB);
      const aliceToken = await login(env, ALICE);
      expect((await http(env, 'DELETE', `/lists/${L}`, bobToken)).body).toMatchObject({
        error: { code: 'FORBIDDEN' },
      });
      expect((await http(env, 'DELETE', `/lists/${L}`, aliceToken)).status).toBe(204);
      await eventually(() => expect(bob.deletedLists).toEqual([L]));
      expect(await bob.op(L, { type: 'task.create', taskId: newId(), text: 'late' })).toMatchObject(
        {
          ok: false,
          error: { code: 'LIST_NOT_FOUND' },
        },
      );
    });

    it('a single-use link can be accepted by only one of two racing users', async () => {
      const aliceToken = await login(env, ALICE);
      const list = (await http(env, 'POST', '/lists', aliceToken, { title: 'Private' })).body;
      const invite = (await http(env, 'POST', `/lists/${list.id}/invites`, aliceToken, {})).body;

      const [bobRes, carolRes] = await Promise.all([
        http(env, 'POST', `/invites/${invite.token}/accept`, await login(env, BOB)),
        http(env, 'POST', `/invites/${invite.token}/accept`, await login(env, CAROL)),
      ]);
      const statuses = [bobRes.status, carolRes.status].sort();
      expect(statuses).toEqual([200, 410]);
    });

    it('an email invite can only be used by its addressee and is idempotent', async () => {
      const aliceToken = await login(env, ALICE);
      const list = (await http(env, 'POST', '/lists', aliceToken, { title: 'For Carol' })).body;
      const invite = (
        await http(env, 'POST', `/lists/${list.id}/invites`, aliceToken, {
          email: 'CAROL@example.com',
        })
      ).body;
      const carolToken = await login(env, CAROL);

      expect((await http(env, 'GET', '/invites', carolToken)).body).toHaveLength(1);
      expect(
        (await http(env, 'POST', `/invites/${invite.token}/accept`, await login(env, BOB))).body,
      ).toMatchObject({
        error: { code: 'FORBIDDEN' },
      });
      expect((await http(env, 'POST', `/invites/${invite.token}/accept`, carolToken)).status).toBe(
        200,
      );
      expect((await http(env, 'POST', `/invites/${invite.token}/accept`, carolToken)).status).toBe(
        200,
      );
      expect((await http(env, 'GET', '/invites', carolToken)).body).toHaveLength(0);
    });
  });
});
