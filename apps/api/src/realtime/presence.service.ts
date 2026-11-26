import { Injectable } from '@nestjs/common';
import type { PresenceUser } from '@wizico/shared';

interface SocketPresence {
  userId: string;
  name: string;
  editingTaskId: string | null;
  /** Monotonic counter: with several tabs, the most recent focus wins. */
  focusSeq: number;
}

/**
 * Ephemeral, in-memory presence (who is online in which list and what they edit).
 *
 * Tracked per *socket* and aggregated per *user*, so a user with two tabs stays online
 * until the last tab disconnects. Presence is deliberately not persisted: it is soft
 * state that is rebuilt from live connections (see README for the multi-instance story).
 */
@Injectable()
export class PresenceService {
  private readonly lists = new Map<string, Map<string, SocketPresence>>();
  private seq = 0;

  join(listId: string, socketId: string, user: { id: string; name: string }): void {
    let sockets = this.lists.get(listId);
    if (!sockets) {
      sockets = new Map();
      this.lists.set(listId, sockets);
    }
    if (!sockets.has(socketId)) {
      sockets.set(socketId, { userId: user.id, name: user.name, editingTaskId: null, focusSeq: 0 });
    }
  }

  /** @returns true if the presence state of the list changed. */
  leave(listId: string, socketId: string): boolean {
    const sockets = this.lists.get(listId);
    if (!sockets?.delete(socketId)) return false;
    if (sockets.size === 0) this.lists.delete(listId);
    return true;
  }

  /** Remove a socket from every list. @returns ids of lists whose presence changed. */
  leaveAll(socketId: string): string[] {
    const changed: string[] = [];
    for (const listId of [...this.lists.keys()]) {
      if (this.leave(listId, socketId)) changed.push(listId);
    }
    return changed;
  }

  dropList(listId: string): void {
    this.lists.delete(listId);
  }

  isJoined(listId: string, socketId: string): boolean {
    return this.lists.get(listId)?.has(socketId) ?? false;
  }

  /** @returns true if the presence state of the list changed. */
  focus(listId: string, socketId: string, taskId: string | null): boolean {
    const entry = this.lists.get(listId)?.get(socketId);
    if (!entry || entry.editingTaskId === taskId) return false;
    entry.editingTaskId = taskId;
    entry.focusSeq = ++this.seq;
    return true;
  }

  /** Clear focus on a task for everyone (e.g. the task was deleted). */
  clearTask(listId: string, taskId: string): boolean {
    let changed = false;
    for (const entry of this.lists.get(listId)?.values() ?? []) {
      if (entry.editingTaskId === taskId) {
        entry.editingTaskId = null;
        changed = true;
      }
    }
    return changed;
  }

  users(listId: string): PresenceUser[] {
    const byUser = new Map<string, SocketPresence>();
    for (const entry of this.lists.get(listId)?.values() ?? []) {
      const current = byUser.get(entry.userId);
      const entryEditing = entry.editingTaskId !== null;
      const currentEditing = current?.editingTaskId != null;
      if (
        !current ||
        (entryEditing && !currentEditing) ||
        (entryEditing === currentEditing && entry.focusSeq > current.focusSeq)
      ) {
        byUser.set(entry.userId, entry);
      }
    }
    return [...byUser.values()]
      .map(({ userId, name, editingTaskId }) => ({ userId, name, editingTaskId }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  editorsOf(listId: string, taskId: string): { userId: string; name: string }[] {
    const editors = new Map<string, string>();
    for (const entry of this.lists.get(listId)?.values() ?? []) {
      if (entry.editingTaskId === taskId) editors.set(entry.userId, entry.name);
    }
    return [...editors].map(([userId, name]) => ({ userId, name }));
  }
}
