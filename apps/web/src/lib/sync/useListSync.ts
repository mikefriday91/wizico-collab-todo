'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { API_URL } from '../config';
import { useAuth } from '../auth';
import { ListSyncEngine, type EngineState } from './engine';

/** Owns one sync engine per (user, list) for the lifetime of the component. */
export function useListSync(listId: string): { engine: ListSyncEngine; state: EngineState } | null {
  const { session, logout } = useAuth();
  const [engine, setEngine] = useState<ListSyncEngine | null>(null);

  useEffect(() => {
    if (!session) return;
    const e = new ListSyncEngine({
      apiUrl: API_URL,
      listId,
      token: session.token,
      user: { id: session.user.id, name: session.user.name },
      notify: (level, message) => (level === 'error' ? toast.error(message) : toast(message)),
      onUnauthorized: logout,
    });
    e.start();
    setEngine(e);
    return () => {
      e.dispose();
      setEngine(null);
    };
  }, [listId, session, logout]);

  const state = useSyncExternalStore(
    engine?.subscribe ?? noopSubscribe,
    () => engine?.getState() ?? null,
    () => null,
  );
  return engine && state ? { engine, state } : null;
}

const noopSubscribe = () => () => {};
