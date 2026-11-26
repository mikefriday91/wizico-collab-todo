'use client';

import { useEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@wizico/shared';
import { API_URL } from './config';

/** Subscribes to the user's personal room (new invites, lists added/removed). */
export function useUserEvents(token: string | undefined, onListsChanged: () => void): void {
  const cb = useRef(onListsChanged);
  cb.current = onListsChanged;

  useEffect(() => {
    if (!token) return;
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(API_URL, {
      auth: { token },
      transports: ['websocket'],
    });
    socket.on('lists.changed', () => cb.current());
    // After a reconnect we may have missed notifications: refetch.
    socket.io.on('reconnect', () => cb.current());
    return () => {
      socket.disconnect();
    };
  }, [token]);
}
