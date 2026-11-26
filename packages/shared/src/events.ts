import type { ListSnapshot, MemberDto, PresenceUser, TaskDto } from './domain';
import type { OpEnvelope } from './ops';
import type { OpError } from './errors';

/**
 * Events are *facts* produced by the server after an op was applied. Each carries the
 * list `version` it produced, so clients can detect gaps (missed events) and resync.
 * Events carry full task state, which makes applying them idempotent.
 */
export type ListEvent =
  | {
      type: 'task.upserted';
      listId: string;
      version: number;
      opId: string;
      actorId: string;
      task: TaskDto;
    }
  | {
      type: 'task.deleted';
      listId: string;
      version: number;
      opId: string;
      actorId: string;
      taskId: string;
    };

export type OpAck =
  | { ok: true; version: number; events: ListEvent[]; duplicate?: boolean }
  | { ok: false; error: OpError };

export type JoinAck = { ok: true; snapshot: ListSnapshot } | { ok: false; error: OpError };

/** Socket.IO event names and payloads (typed on both ends). */
export interface ServerToClientEvents {
  'list.event': (event: ListEvent) => void;
  'presence.state': (payload: { listId: string; users: PresenceUser[] }) => void;
  'members.updated': (payload: { listId: string; members: MemberDto[] }) => void;
  'list.deleted': (payload: { listId: string; byName: string }) => void;
  /** Sent to a user's personal room (e.g. a new invite or list membership). */
  'lists.changed': () => void;
}

export interface ClientToServerEvents {
  'list.join': (payload: { listId: string }, ack: (res: JoinAck) => void) => void;
  'list.leave': (payload: { listId: string }) => void;
  'list.sync': (payload: { listId: string }, ack: (res: JoinAck) => void) => void;
  op: (envelope: OpEnvelope, ack: (res: OpAck) => void) => void;
  'presence.focus': (payload: { listId: string; taskId: string | null }) => void;
}
