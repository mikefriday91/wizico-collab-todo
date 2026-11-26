/**
 * Domain DTOs shared by the API and the web client.
 * Everything that crosses the wire is plain JSON (dates as ISO strings).
 */

export const ROLES = ['admin', 'member'] as const;
export type Role = (typeof ROLES)[number];

export interface UserDto {
  id: string;
  email: string;
  name: string;
}

export interface TaskDto {
  id: string;
  listId: string;
  text: string;
  /**
   * Monotonic version of the `text` field only. Used for optimistic concurrency
   * control of text edits (see TEXT_CONFLICT). Other fields are last-write-wins.
   */
  textVersion: number;
  completed: boolean;
  /** Fractional index key; tasks are ordered by (position, id). */
  position: string;
  createdById: string;
  updatedById: string;
  updatedAt: string;
}

export interface MemberDto {
  userId: string;
  name: string;
  email: string;
  role: Role;
}

export interface ListSummaryDto {
  id: string;
  title: string;
  role: Role;
  ownerName: string;
  memberCount: number;
  createdAt: string;
}

export interface PresenceUser {
  userId: string;
  name: string;
  /** Task the user is currently editing (focus presence), if any. */
  editingTaskId: string | null;
}

/** Full authoritative state of a list, sent on join and on resync. */
export interface ListSnapshot {
  list: { id: string; title: string; ownerId: string };
  /** List revision: incremented by every applied operation. */
  version: number;
  role: Role;
  members: MemberDto[];
  tasks: TaskDto[];
  presence: PresenceUser[];
}

export interface InviteDto {
  token: string;
  listId: string;
  listTitle: string;
  email: string | null;
  invitedByName: string;
  expiresAt: string;
}

export const TASK_TEXT_MAX = 500;
export const LIST_TITLE_MAX = 120;
