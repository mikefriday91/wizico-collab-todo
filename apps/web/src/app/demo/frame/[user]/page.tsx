'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Toaster } from 'sonner';
import { DEMO_LIST_ID, DEMO_PASSWORD, DEMO_USERS, type ListSummaryDto } from '@wizico/shared';
import { ListBoard } from '@/components/ListBoard';
import { api } from '@/lib/api';
import { AuthProvider, useAuth } from '@/lib/auth';

function DemoPane({ userKey }: { userKey: string }) {
  const { session, login } = useAuth();
  const [listId, setListId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const user = DEMO_USERS.find((u) => u.key === userKey);

  useEffect(() => {
    if (!user) return setError('Unknown demo user');
    if (!session) {
      login(user.email, DEMO_PASSWORD).catch((e: unknown) =>
        setError(e instanceof Error ? e.message : 'Login failed'),
      );
      return;
    }
    // Prefer the seeded shared list; fall back to any list (e.g. if it was deleted).
    api<ListSummaryDto[]>('/lists', { token: session.token })
      .then((lists) => {
        const pick =
          lists.find((l) => l.id === DEMO_LIST_ID) ??
          lists.find((l) => l.memberCount > 1) ??
          lists[0];
        if (pick) setListId(pick.id);
        else setError('No shared list found. Re-run the seed or create one in the app.');
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Failed to load lists'));
  }, [session, login, user]);

  if (error) return <p className="p-6 text-sm text-red-300">{error}</p>;
  if (!session || !listId)
    return <p className="p-6 text-sm text-muted">Signing in as {user?.name}…</p>;
  return <ListBoard listId={listId} embedded />;
}

export default function DemoFrame() {
  const { user } = useParams<{ user: string }>();
  return (
    <AuthProvider persist={false}>
      <DemoPane userKey={user} />
      <Toaster theme="dark" position="bottom-right" richColors />
    </AuthProvider>
  );
}
