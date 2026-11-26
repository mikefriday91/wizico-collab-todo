import { io, type Socket } from 'socket.io-client';
import {
  applyEvent,
  applyOptimisticAll,
  checkTaskDeletion,
  sortTasks,
  toTaskMap,
  type ClientToServerEvents,
  type ConfirmationReason,
  type ConfirmedState,
  type ListEvent,
  type ListSnapshot,
  type MemberDto,
  type Op,
  type OpAck,
  type OpError,
  type PresenceUser,
  type Role,
  type ServerToClientEvents,
  type TaskDto,
  type TaskMap,
} from '@wizico/shared';
import { dropTaskOps, enqueue, rebaseAfterAck, type PendingOp } from './queue';
import { safeStorage } from '../storage';

type TypedSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export type ConnectionStatus = 'connecting' | 'syncing' | 'online' | 'offline';

export type Prompt =
  | {
      id: string;
      kind: 'textConflict';
      taskId: string;
      mine: string;
      server: TaskDto;
      byName: string;
    }
  | {
      id: string;
      kind: 'taskDeleted';
      taskId: string;
      text: string;
      byName: string | null;
      offline: boolean;
    }
  | {
      id: string;
      kind: 'confirmDelete';
      taskId: string;
      reasons: ConfirmationReason[];
      message: string;
      confirm: { completed?: boolean; beingEdited?: boolean };
    };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type PromptInput = DistributiveOmit<Prompt, 'id'>;

export interface LogEntry {
  id: number;
  at: number;
  kind: 'send' | 'ack' | 'reject' | 'event' | 'resync' | 'status' | 'retry';
  text: string;
}

export interface ListMeta {
  title: string;
  ownerId: string;
  role: Role;
  members: MemberDto[];
}

export interface EngineState {
  status: ConnectionStatus;
  /** Set when the list became unavailable (deleted, membership revoked). */
  gone: string | null;
  /** True once we have *some* state to show (cache or server snapshot). */
  ready: boolean;
  /** Showing cached state that has not been confirmed by the server yet. */
  stale: boolean;
  meta: ListMeta | null;
  version: number;
  tasks: TaskDto[];
  pending: PendingOp[];
  inFlightOpId: string | null;
  presence: PresenceUser[];
  prompts: Prompt[];
  log: LogEntry[];
  chaos: { offline: boolean; latencyMs: number };
}

export type DeleteRequest =
  | { kind: 'enqueued' }
  | { kind: 'blocked'; message: string }
  | { kind: 'confirm'; reasons: ConfirmationReason[]; message: string };

export interface EngineOptions {
  apiUrl: string;
  listId: string;
  token: string;
  user: { id: string; name: string };
  notify: (level: 'info' | 'error', message: string) => void;
  onUnauthorized: () => void;
}

const ACK_TIMEOUT_MS = 8_000;
const MAX_ATTEMPTS = 5;
const LOG_SIZE = 40;

interface PersistedCache {
  confirmed: ConfirmedState;
  meta: ListMeta;
}

/**
 * Client-side sync engine for one list.
 *
 *   confirmed  = last server snapshot + server events applied strictly in version order
 *   pending    = outbox of local ops (persisted), sent one at a time, in order
 *   visible    = confirmed + pending re-applied optimistically (recomputed on every change)
 *
 * Offline: ops keep accumulating in `pending` and stay visible. On reconnect we re-join,
 * take a fresh snapshot (authoritative) and replay the outbox in order. Op ids make the
 * replay idempotent, so an op whose ack was lost is never applied twice.
 */
export class ListSyncEngine {
  private socket: TypedSocket | null = null;
  private listeners = new Set<() => void>();
  private confirmed: ConfirmedState | null = null;
  private meta: ListMeta | null = null;
  private pending: PendingOp[] = [];
  private inFlight: { opId: string; attempt: number } | null = null;
  private attemptSeq = 0;
  private status: ConnectionStatus = 'connecting';
  private gone: string | null = null;
  private stale = false;
  private presence: PresenceUser[] = [];
  private prompts: Prompt[] = [];
  private log: LogEntry[] = [];
  private logSeq = 0;
  private tombstones: Record<string, TaskDto> = {};
  private focusTaskId: string | null = null;
  private draft: string | null = null;
  private chaos = { offline: false, latencyMs: 0 };
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Backoff gate after a failed send (timeout / INTERNAL). */
  private retryNotBefore = 0;
  private state: EngineState;
  private readonly storageKey: string;
  private disposed = false;

  constructor(private readonly opts: EngineOptions) {
    this.storageKey = `collab-todo:${opts.user.id}:${opts.listId}`;
    this.loadPersisted();
    this.state = this.computeState();
  }

  // ------------------------------------------------------------------ lifecycle

  start(): void {
    const socket: TypedSocket = io(this.opts.apiUrl, {
      auth: { token: this.opts.token },
      transports: ['websocket'],
      reconnectionDelay: 500,
      reconnectionDelayMax: 3_000,
    });
    this.socket = socket;

    socket.on('connect', () => void this.onConnect());
    socket.on('disconnect', (reason) => {
      this.setStatus('offline', `disconnected (${reason})`);
      this.inFlight = null;
      // Server-initiated disconnects are not retried automatically by socket.io.
      if (reason === 'io server disconnect' && !this.chaos.offline) socket.connect();
    });
    socket.on('connect_error', (err) => {
      if (err.message === 'UNAUTHORIZED') {
        this.opts.notify('error', 'Session expired, please sign in again');
        this.opts.onUnauthorized();
        return;
      }
      this.setStatus('offline', `connect error: ${err.message}`);
    });
    socket.on('list.event', (e) => this.delayed(() => this.onEvent(e)));
    socket.on('presence.state', (p) =>
      this.delayed(() => {
        if (p.listId !== this.opts.listId) return;
        this.presence = p.users;
        this.emit();
      }),
    );
    socket.on('members.updated', (p) => {
      if (p.listId !== this.opts.listId || !this.meta) return;
      this.meta = { ...this.meta, members: p.members };
      this.emit();
    });
    socket.on('list.deleted', (p) => {
      if (p.listId === this.opts.listId) this.markGone(`This list was deleted by ${p.byName}`);
    });

    window.addEventListener('offline', this.onBrowserOffline);
    window.addEventListener('online', this.onBrowserOnline);
  }

  dispose(): void {
    this.disposed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    window.removeEventListener('offline', this.onBrowserOffline);
    window.removeEventListener('online', this.onBrowserOnline);
    this.socket?.emit('list.leave', { listId: this.opts.listId });
    this.socket?.disconnect();
    this.socket = null;
    this.listeners.clear();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): EngineState => this.state;

  // ------------------------------------------------------------------ public actions

  createTask(text: string, afterId?: string | null): string {
    const taskId = crypto.randomUUID();
    this.push({ type: 'task.create', taskId, text, afterId: afterId ?? null });
    return taskId;
  }

  updateText(taskId: string, text: string, baseVersion: number): void {
    this.push({ type: 'task.updateText', taskId, text, baseVersion });
  }

  setCompleted(taskId: string, completed: boolean): void {
    this.push({ type: 'task.setCompleted', taskId, completed });
  }

  move(taskId: string, afterId: string | null, beforeId: string | null): void {
    this.push({ type: 'task.move', taskId, afterId, beforeId });
  }

  /**
   * Evaluate the shared deletion rules locally (with live presence) so the UI can block or
   * ask for confirmation *before* sending. The server re-checks with its own state.
   */
  requestDelete(
    taskId: string,
    confirm: { completed?: boolean; beingEdited?: boolean } = {},
  ): DeleteRequest {
    const task = this.state.tasks.find((t) => t.id === taskId);
    if (!task || !this.meta) return { kind: 'blocked', message: 'Task not found' };

    const editors = this.presence
      .filter((p) => p.editingTaskId === taskId && p.userId !== this.opts.user.id)
      .map(({ userId, name }) => ({ userId, name }));
    const reasons: ConfirmationReason[] = [];
    const messages: string[] = [];
    const flags = { ...confirm };
    for (;;) {
      const decision = checkTaskDeletion({
        actorId: this.opts.user.id,
        actorRole: this.meta.role,
        task,
        editors,
        confirm: flags,
      });
      if (decision.allowed) break;
      if (decision.code !== 'CONFIRMATION_REQUIRED')
        return { kind: 'blocked', message: decision.message };
      reasons.push(decision.reason);
      messages.push(decision.message);
      flags[decision.reason] = true;
    }
    if (reasons.length > 0) return { kind: 'confirm', reasons, message: messages.join(' ') };
    this.deleteTask(taskId, flags);
    return { kind: 'enqueued' };
  }

  deleteTask(taskId: string, confirm: { completed?: boolean; beingEdited?: boolean } = {}): void {
    const task = this.state.tasks.find((t) => t.id === taskId);
    if (task) this.tombstones[taskId] = task;
    this.push({ type: 'task.delete', taskId, confirm });
  }

  restoreTask(taskId: string, text?: string): void {
    this.push({ type: 'task.restore', taskId, text });
  }

  /** Focus presence + remember the draft so it survives a concurrent delete. */
  focus(taskId: string | null): void {
    if (this.focusTaskId === taskId) return;
    this.focusTaskId = taskId;
    if (taskId === null) this.draft = null;
    this.socket?.emit('presence.focus', { listId: this.opts.listId, taskId });
  }

  setDraft(text: string): void {
    this.draft = text;
  }

  resolvePrompt(
    id: string,
    action:
      | { type: 'dismiss' }
      | { type: 'keepMine'; text?: string }
      | { type: 'restore'; text?: string }
      | { type: 'confirmDelete' },
  ): void {
    const prompt = this.prompts.find((p) => p.id === id);
    if (!prompt) return;
    this.prompts = this.prompts.filter((p) => p.id !== id);

    if (prompt.kind === 'textConflict' && action.type === 'keepMine') {
      const text = (action.text ?? prompt.mine).trim();
      // Based on the version the user actually saw in the dialog: if it changed again in the
      // meantime, the server reports a fresh conflict instead of silently overwriting.
      if (text && text !== prompt.server.text)
        this.updateText(prompt.taskId, text, prompt.server.textVersion);
    } else if (prompt.kind === 'taskDeleted' && action.type === 'restore') {
      this.restoreTask(prompt.taskId, action.text?.trim() || prompt.text);
    } else if (prompt.kind === 'confirmDelete' && action.type === 'confirmDelete') {
      this.deleteTask(prompt.taskId, {
        ...prompt.confirm,
        ...Object.fromEntries(prompt.reasons.map((r) => [r, true])),
      });
    }
    this.emit();
  }

  resync(): void {
    void this.syncSnapshot('manual');
  }

  // ------------------------------------------------------------------ chaos (demo tooling)

  setOffline(offline: boolean): void {
    this.chaos = { ...this.chaos, offline };
    if (offline) this.socket?.disconnect();
    else this.socket?.connect();
    this.addLog('status', offline ? 'chaos: forced offline' : 'chaos: back online');
    this.emit();
  }

  setLatency(latencyMs: number): void {
    this.chaos = { ...this.chaos, latencyMs };
    this.emit();
  }

  // ------------------------------------------------------------------ connection

  private onBrowserOffline = () => {
    // socket.io would only notice after the ping timeout; react to the OS signal at once.
    this.socket?.disconnect();
  };

  private onBrowserOnline = () => {
    if (!this.chaos.offline) this.socket?.connect();
  };

  private async onConnect(): Promise<void> {
    this.setStatus('syncing', 'connected, joining list');
    const res = await this.call(() =>
      this.socket!.timeout(ACK_TIMEOUT_MS).emitWithAck('list.join', { listId: this.opts.listId }),
    ).catch(() => null);
    if (!res) {
      this.addLog('retry', 'join timed out, retrying');
      this.socket?.disconnect().connect();
      return;
    }
    if (!res.ok) return this.handleFatal(res.error);

    this.applySnapshot(res.snapshot, 'join');
    if (this.focusTaskId) {
      this.socket?.emit('presence.focus', { listId: this.opts.listId, taskId: this.focusTaskId });
    }
    this.setStatus('online', `online at v${res.snapshot.version}`);
    this.retryNotBefore = 0; // fresh connection: replay the outbox right away
    void this.pump();
  }

  private async syncSnapshot(reason: string): Promise<void> {
    if (!this.socket?.connected) return;
    this.addLog('resync', `resync (${reason})`);
    const res = await this.call(() =>
      this.socket!.timeout(ACK_TIMEOUT_MS).emitWithAck('list.sync', { listId: this.opts.listId }),
    ).catch(() => null);
    if (!res) return;
    if (!res.ok) return this.handleFatal(res.error);
    this.applySnapshot(res.snapshot, reason);
  }

  private applySnapshot(snapshot: ListSnapshot, reason: string): void {
    const previous = this.confirmed?.tasks ?? {};
    this.confirmed = { version: snapshot.version, tasks: toTaskMap(snapshot.tasks) };
    this.meta = {
      title: snapshot.list.title,
      ownerId: snapshot.list.ownerId,
      role: snapshot.role,
      members: snapshot.members,
    };
    this.presence = snapshot.presence;
    this.stale = false;

    // The task we were editing disappeared while we were away (deleted by someone).
    const editing = this.focusTaskId;
    if (
      editing &&
      !this.confirmed.tasks[editing] &&
      !this.pending.some((p) => p.op.type === 'task.create' && p.op.taskId === editing)
    ) {
      const last = previous[editing];
      if (last) this.tombstones[editing] = last;
      this.addPrompt({
        kind: 'taskDeleted',
        taskId: editing,
        text: this.draft ?? last?.text ?? '',
        byName: null,
        offline: true,
      });
      this.focus(null);
    }
    this.addLog(
      'resync',
      `snapshot v${snapshot.version} (${reason}), ${snapshot.tasks.length} tasks`,
    );
    this.persist();
    this.emit();
  }

  // ------------------------------------------------------------------ incoming events

  private onEvent(event: ListEvent): void {
    if (event.listId !== this.opts.listId || !this.confirmed || this.stale) return;
    const before = this.confirmed.tasks;
    const res = applyEvent(this.confirmed, event);
    if (res.status === 'duplicate') return;
    if (res.status === 'gap') {
      this.addLog('resync', `gap: have v${this.confirmed.version}, got v${event.version}`);
      void this.syncSnapshot('gap');
      return;
    }
    this.confirmed = res.state;
    const actor = this.memberName(event.actorId);
    this.addLog('event', `v${event.version} ${event.type} by ${actor}`);

    if (event.type === 'task.deleted') {
      const last = before[event.taskId];
      if (last) this.tombstones[event.taskId] = last;
      if (event.taskId === this.focusTaskId && event.actorId !== this.opts.user.id) {
        this.addPrompt({
          kind: 'taskDeleted',
          taskId: event.taskId,
          text: this.draft ?? last?.text ?? '',
          byName: actor,
          offline: false,
        });
        this.focus(null);
      }
    }
    this.persist();
    this.emit();
  }

  // ------------------------------------------------------------------ outgoing ops

  private push(op: Op): void {
    if (this.gone) return;
    this.pending = enqueue(
      this.pending,
      op,
      crypto.randomUUID(),
      Date.now(),
      this.inFlight?.opId ?? null,
    );
    this.persist();
    this.emit();
    void this.pump();
  }

  /** Send the head of the outbox; one op in flight at a time keeps the order intact. */
  private async pump(): Promise<void> {
    if (this.inFlight || this.status !== 'online' || !this.socket?.connected || this.disposed)
      return;
    if (Date.now() < this.retryNotBefore) return;
    const head = this.pending[0];
    if (!head) return;

    const attempt = ++this.attemptSeq;
    this.inFlight = { opId: head.opId, attempt };
    head.attempts += 1;
    this.addLog('send', `${head.op.type}${head.attempts > 1 ? ` (attempt ${head.attempts})` : ''}`);
    this.emit();

    let ack: OpAck | null = null;
    try {
      ack = await this.call(() =>
        this.socket!.timeout(ACK_TIMEOUT_MS).emitWithAck('op', {
          opId: head.opId,
          listId: this.opts.listId,
          op: head.op,
        }),
      );
    } catch {
      ack = null; // timeout or disconnect: the op stays queued; the opId makes a resend safe
    }

    // A reconnect may have started a newer attempt in the meantime: ignore stale results.
    if (this.inFlight?.attempt !== attempt) return;
    this.inFlight = null;

    if (!ack) {
      this.addLog('retry', `${head.op.type}: no ack, will retry`);
      this.scheduleRetry(head);
      this.emit();
      return;
    }
    this.handleAck(head, ack);
    void this.pump();
  }

  private handleAck(head: PendingOp, ack: OpAck): void {
    if (this.pending[0]?.opId !== head.opId) return;

    if (ack.ok) {
      this.pending = rebaseAfterAck(this.pending.slice(1), head.op, ack.events);
      this.addLog('ack', `${head.op.type} → v${ack.version}${ack.duplicate ? ' (duplicate)' : ''}`);
      // Our own events normally arrived already via the room broadcast; applying them here
      // too covers a lost broadcast. Duplicates are ignored by version.
      for (const e of ack.events) this.onEvent(e);
    } else if (ack.error.code === 'INTERNAL' && head.attempts < MAX_ATTEMPTS) {
      this.addLog('retry', `${head.op.type}: server error, retrying`);
      this.scheduleRetry(head);
      return;
    } else {
      this.pending = this.pending.slice(1);
      this.addLog('reject', `${head.op.type}: ${ack.error.code}`);
      this.handleRejection(head.op, ack.error);
    }
    this.persist();
    this.emit();
  }

  private handleRejection(op: Op, error: OpError): void {
    switch (error.code) {
      case 'TEXT_CONFLICT': {
        if (op.type !== 'task.updateText' || !error.details?.serverTask) break;
        // Later queued edits of this task are stale as well; fold them into one decision.
        const { queue, dropped } = dropTaskOps(this.pending, op.taskId, ['task.updateText']);
        this.pending = queue;
        const latest = dropped.at(-1)?.op;
        const mine = latest?.type === 'task.updateText' ? latest.text : op.text;
        this.addPrompt({
          kind: 'textConflict',
          taskId: op.taskId,
          mine,
          server: error.details.serverTask,
          byName: error.details.editors?.[0]?.name ?? 'Someone',
        });
        return;
      }
      case 'TASK_DELETED': {
        const { queue } = dropTaskOps(this.pending, op.taskId);
        this.pending = queue;
        if (error.details?.serverTask) this.tombstones[op.taskId] = error.details.serverTask;
        if (op.type === 'task.updateText' || op.type === 'task.create') {
          this.addPrompt({
            kind: 'taskDeleted',
            taskId: op.taskId,
            text: op.text,
            byName: error.details?.deletedByName ?? null,
            offline: true,
          });
        } else {
          this.opts.notify('info', error.message);
        }
        return;
      }
      case 'CONFIRMATION_REQUIRED': {
        if (op.type !== 'task.delete' || !error.details?.reason) break;
        this.addPrompt({
          kind: 'confirmDelete',
          taskId: op.taskId,
          reasons: [error.details.reason],
          message: error.message,
          confirm: op.confirm ?? {},
        });
        return;
      }
      case 'LIST_NOT_FOUND':
      case 'NOT_A_MEMBER':
      case 'UNAUTHORIZED':
        this.handleFatal(error);
        return;
    }
    this.opts.notify('error', error.message);
  }

  private scheduleRetry(head: PendingOp): void {
    if (head.attempts >= MAX_ATTEMPTS && this.status === 'online') {
      // The server keeps failing on this op: drop it rather than block the whole outbox.
      this.pending = this.pending.filter((p) => p.opId !== head.opId);
      this.opts.notify('error', `Could not save a change (${head.op.type}); it was discarded`);
      this.persist();
      this.emit();
      void this.pump();
      return;
    }
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const delay = Math.min(500 * 2 ** head.attempts, 5_000);
    this.retryNotBefore = Date.now() + delay;
    this.retryTimer = setTimeout(() => void this.pump(), delay);
  }

  private handleFatal(error: OpError): void {
    switch (error.code) {
      case 'UNAUTHORIZED':
        this.opts.onUnauthorized();
        return;
      case 'NOT_A_MEMBER':
        this.markGone('You are no longer a member of this list');
        return;
      case 'LIST_NOT_FOUND':
        this.markGone('This list no longer exists');
        return;
      default:
        // Transient server problem while joining/syncing: reconnect later.
        this.addLog('retry', `join/sync failed: ${error.code}`);
        this.socket?.disconnect();
        setTimeout(() => {
          if (!this.chaos.offline && !this.disposed) this.socket?.connect();
        }, 2_000);
    }
  }

  private markGone(reason: string): void {
    this.gone = reason;
    this.pending = [];
    safeStorage.remove(this.storageKey);
    this.socket?.disconnect();
    this.emit();
  }

  // ------------------------------------------------------------------ helpers

  /** Artificial latency on both directions (chaos panel); 0 = passthrough. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    const ms = this.chaos.latencyMs;
    if (ms > 0) await sleep(ms);
    const res = await fn();
    if (this.chaos.latencyMs > 0) await sleep(this.chaos.latencyMs);
    return res;
  }

  private delayed(fn: () => void): void {
    if (this.chaos.latencyMs > 0) setTimeout(fn, this.chaos.latencyMs);
    else fn();
  }

  private memberName(userId: string): string {
    if (userId === this.opts.user.id) return 'you';
    return this.meta?.members.find((m) => m.userId === userId)?.name ?? 'someone';
  }

  private addPrompt(prompt: PromptInput): void {
    // One open prompt per task and kind: newer information replaces the older prompt.
    this.prompts = [
      ...this.prompts.filter((p) => !(p.taskId === prompt.taskId && p.kind === prompt.kind)),
      { ...prompt, id: crypto.randomUUID() },
    ];
    this.emit();
  }

  private setStatus(status: ConnectionStatus, text: string): void {
    if (this.status === status) return;
    this.status = status;
    this.addLog('status', text);
    this.emit();
  }

  private addLog(kind: LogEntry['kind'], text: string): void {
    this.log = [{ id: ++this.logSeq, at: Date.now(), kind, text }, ...this.log].slice(0, LOG_SIZE);
  }

  private persist(): void {
    if (this.gone) return;
    const value: { pending: PendingOp[]; cache?: PersistedCache } = { pending: this.pending };
    if (this.confirmed && this.meta) value.cache = { confirmed: this.confirmed, meta: this.meta };
    safeStorage.set(this.storageKey, value);
  }

  private loadPersisted(): void {
    const saved = safeStorage.get<{ pending?: PendingOp[]; cache?: PersistedCache }>(
      this.storageKey,
    );
    if (!saved) return;
    this.pending = Array.isArray(saved.pending) ? saved.pending : [];
    if (saved.cache) {
      // Offline-first: show the last known state immediately; the server snapshot replaces it.
      this.confirmed = saved.cache.confirmed;
      this.meta = saved.cache.meta;
      this.stale = true;
    }
  }

  private emit(): void {
    if (this.disposed) return;
    this.state = this.computeState();
    for (const l of this.listeners) l();
  }

  private computeState(): EngineState {
    const base: TaskMap = this.confirmed?.tasks ?? {};
    const visible = applyOptimisticAll(
      base,
      this.pending.map((p) => p.op),
      {
        userId: this.opts.user.id,
        listId: this.opts.listId,
        now: new Date().toISOString(),
        tombstones: this.tombstones,
      },
    );
    return {
      status: this.status,
      gone: this.gone,
      ready: this.confirmed !== null,
      stale: this.stale,
      meta: this.meta,
      version: this.confirmed?.version ?? 0,
      tasks: sortTasks(Object.values(visible)),
      pending: this.pending,
      inFlightOpId: this.inFlight?.opId ?? null,
      presence: this.presence,
      prompts: this.prompts,
      log: this.log,
      chaos: this.chaos,
    };
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
