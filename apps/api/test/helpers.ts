import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  JoinAck,
  ListEvent,
  ListSnapshot,
  Op,
  OpAck,
  PresenceUser,
  ServerToClientEvents,
  TaskDto,
} from '@wizico/shared';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { DEMO_PASSWORD, DEMO_USERS, seed } from '../src/seed-data';

export type DemoUser = (typeof DEMO_USERS)[number];
export const [ALICE, BOB, CAROL] = DEMO_USERS;

export interface TestEnv {
  app: INestApplication;
  url: string;
  prisma: PrismaClient;
}

export async function startApp(): Promise<TestEnv> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.listen(0);
  const address = app.getHttpServer().address() as { port: number };
  return { app, url: `http://127.0.0.1:${address.port}`, prisma: new PrismaClient() };
}

export async function resetDb(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "ProcessedOp", "Invite", "Task", "Membership", "TodoList", "User" CASCADE',
  );
  await seed(prisma);
}

export async function login(env: TestEnv, user: DemoUser): Promise<string> {
  const res = await http(env, 'POST', '/auth/login', undefined, {
    email: user.email,
    password: DEMO_PASSWORD,
  });
  return (res.body as { accessToken: string }).accessToken;
}

export async function http(
  env: TestEnv,
  method: string,
  path: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; body: any }> {
  const res = await fetch(env.url + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}

type TypedSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** A test client that records everything it receives and mirrors the list via events. */
export class Client {
  readonly events: ListEvent[] = [];
  presence: PresenceUser[] = [];
  deletedLists: string[] = [];
  version = 0;
  tasks = new Map<string, TaskDto>();

  private constructor(
    readonly user: DemoUser,
    readonly socket: TypedSocket,
  ) {
    socket.on('list.event', (e) => {
      this.events.push(e);
      this.apply(e);
    });
    socket.on('presence.state', (p) => (this.presence = p.users));
    socket.on('list.deleted', (p) => this.deletedLists.push(p.listId));
  }

  static async connect(env: TestEnv, user: DemoUser): Promise<Client> {
    const token = await login(env, user);
    const socket: TypedSocket = io(env.url, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    return new Client(user, socket);
  }

  async join(listId: string): Promise<ListSnapshot> {
    const res = await this.joinRaw(listId);
    if (!res.ok) throw new Error(`join failed: ${res.error.code}`);
    this.version = res.snapshot.version;
    this.tasks = new Map(res.snapshot.tasks.map((t) => [t.id, t]));
    return res.snapshot;
  }

  joinRaw(listId: string): Promise<JoinAck> {
    return this.socket.emitWithAck('list.join', { listId });
  }

  op(listId: string, op: Op, opId: string = randomUUID()): Promise<OpAck> {
    return this.socket.emitWithAck('op', { opId, listId, op });
  }

  focus(listId: string, taskId: string | null): void {
    this.socket.emit('presence.focus', { listId, taskId });
  }

  /** Visible order as derived purely from snapshot + events. */
  order(): string[] {
    return [...this.tasks.values()]
      .sort((a, b) =>
        a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1,
      )
      .map((t) => t.id);
  }

  close(): void {
    this.socket.close();
  }

  private apply(e: ListEvent): void {
    if (e.version <= this.version) return;
    if (e.version !== this.version + 1) throw new Error(`gap: ${this.version} -> ${e.version}`);
    this.version = e.version;
    if (e.type === 'task.upserted') this.tasks.set(e.task.id, e.task);
    else this.tasks.delete(e.taskId);
  }
}

export async function eventually(check: () => void, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  for (;;) {
    try {
      check();
      return;
    } catch (err) {
      if (Date.now() - start > timeoutMs) throw err;
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}

export const newId = () => randomUUID();
