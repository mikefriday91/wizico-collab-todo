'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { UserDto } from '@wizico/shared';
import { api, ApiError } from './api';
import { safeStorage } from './storage';

interface Session {
  token: string;
  user: UserDto;
}

interface AuthContextValue {
  session: Session | null;
  /** False until the persisted session has been restored (avoids a login-page flash). */
  ready: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const KEY = 'collab-todo:session';

/**
 * `persist=false` keeps the session in memory only. Used by the /demo split screen, where
 * two same-origin iframes must hold *different* sessions (localStorage is shared).
 */
export function AuthProvider({
  children,
  persist = true,
}: {
  children: React.ReactNode;
  persist?: boolean;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!persist);

  useEffect(() => {
    if (!persist) return;
    const saved = safeStorage.get<Session>(KEY);
    setSession(saved);
    setReady(true);
    if (!saved) return;
    // Validate the restored token in the background; drop it only if the server rejects it
    // (an offline start must keep the session so queued changes are not lost).
    api<UserDto>('/auth/me', { token: saved.token }).catch((err: unknown) => {
      if (err instanceof ApiError && err.code === 'UNAUTHORIZED') {
        safeStorage.remove(KEY);
        setSession(null);
      }
    });
  }, [persist]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api<{ accessToken: string; user: UserDto }>('/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      const next = { token: res.accessToken, user: res.user };
      if (persist) safeStorage.set(KEY, next);
      setSession(next);
    },
    [persist],
  );

  const logout = useCallback(() => {
    if (persist) safeStorage.remove(KEY);
    setSession(null);
  }, [persist]);

  const value = useMemo(() => ({ session, ready, login, logout }), [session, ready, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
