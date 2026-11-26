import { Injectable, Logger } from '@nestjs/common';
import type { Server } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '@wizico/shared';
import type { AuthUser } from '../auth/auth.types';

export interface SocketData {
  user: AuthUser;
}

export type IoServer = Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

export const listRoom = (listId: string) => `list:${listId}`;
export const userRoom = (userId: string) => `user:${userId}`;

type Args<E extends keyof ServerToClientEvents> = Parameters<ServerToClientEvents[E]>;

/**
 * Thin facade over the Socket.IO server so that domain services (HTTP or WS initiated)
 * can push events without depending on the gateway (avoids a circular dependency).
 */
@Injectable()
export class Broadcaster {
  private readonly logger = new Logger(Broadcaster.name);
  private server?: IoServer;

  attach(server: IoServer): void {
    this.server = server;
  }

  toList<E extends keyof ServerToClientEvents>(listId: string, event: E, ...args: Args<E>): void {
    this.emit(listRoom(listId), event, args);
  }

  toUser<E extends keyof ServerToClientEvents>(userId: string, event: E, ...args: Args<E>): void {
    this.emit(userRoom(userId), event, args);
  }

  /** Remove every socket from a list room (e.g. the list was deleted). */
  evictList(listId: string): void {
    this.server?.in(listRoom(listId)).socketsLeave(listRoom(listId));
  }

  private emit<E extends keyof ServerToClientEvents>(room: string, event: E, args: Args<E>): void {
    if (!this.server) {
      this.logger.warn(`Socket server not attached; dropped "${event}" to ${room}`);
      return;
    }
    // Socket.IO's typed emit cannot express a generic event name; the public API above is typed.
    (this.server.to(room).emit as (ev: string, ...a: unknown[]) => boolean)(event, ...args);
  }
}
