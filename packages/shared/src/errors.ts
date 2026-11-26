import type { TaskDto } from './domain';

/**
 * Machine-readable error codes returned in operation acks and HTTP errors.
 * The client branches on `code`, never on `message`.
 */
export const ERROR_CODES = [
  'VALIDATION',
  'UNAUTHORIZED',
  'NOT_A_MEMBER',
  'LIST_NOT_FOUND',
  'TASK_NOT_FOUND',
  /** Target task is soft-deleted (tombstone); the client may offer "restore". */
  'TASK_DELETED',
  /** Role/ownership does not allow the action. */
  'FORBIDDEN',
  /** A completed task must be un-checked before a member can delete it. */
  'TASK_COMPLETED',
  /** Action is allowed but needs an explicit confirmation flag (see `details.reason`). */
  'CONFIRMATION_REQUIRED',
  /** Text edit was based on a stale `textVersion`; `details.serverTask` holds the current state. */
  'TEXT_CONFLICT',
  /** Invite link is unknown, expired or already used. */
  'INVITE_INVALID',
  'INTERNAL',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ConfirmationReason = 'completed' | 'beingEdited';

export interface OpErrorDetails {
  serverTask?: TaskDto;
  reason?: ConfirmationReason;
  /** Users (other than the actor) currently editing the task. */
  editors?: { userId: string; name: string }[];
  /** Who deleted the task (for TASK_DELETED). */
  deletedByName?: string;
  issues?: string[];
}

export interface OpError {
  code: ErrorCode;
  message: string;
  details?: OpErrorDetails;
}

export function opError(code: ErrorCode, message: string, details?: OpErrorDetails): OpError {
  return details ? { code, message, details } : { code, message };
}

/** Errors that will never succeed on retry: the op must be dropped from the client queue. */
export function isPermanentError(code: ErrorCode): boolean {
  return code !== 'INTERNAL' && code !== 'UNAUTHORIZED';
}
