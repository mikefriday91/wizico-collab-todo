'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import type { InviteDto } from '@wizico/shared';
import { RequireAuth } from '@/components/RequireAuth';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

type Preview = InviteDto & { alreadyMember: boolean };

function InviteView() {
  const { token: inviteToken } = useParams<{ token: string }>();
  const { session } = useAuth();
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Preview>(`/invites/${inviteToken}`, { token: session!.token })
      .then((p) => (p.alreadyMember ? router.replace(`/lists/${p.listId}`) : setPreview(p)))
      .catch((err: unknown) =>
        setError(err instanceof ApiError ? err.message : 'Invite not available'),
      );
  }, [inviteToken, session, router]);

  const accept = async () => {
    setBusy(true);
    try {
      const { listId } = await api<{ listId: string }>(`/invites/${inviteToken}/accept`, {
        method: 'POST',
        token: session!.token,
      });
      router.replace(`/lists/${listId}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not accept the invite');
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center p-6">
      <div className="card p-6 text-center">
        {error ? (
          <>
            <p className="mb-4 text-red-300">{error}</p>
            <button className="btn" onClick={() => router.push('/')}>
              Go to my lists
            </button>
          </>
        ) : !preview ? (
          <p className="text-sm text-muted">Loading invite…</p>
        ) : (
          <>
            <p className="text-sm text-muted">{preview.invitedByName} invited you to</p>
            <h1 className="my-2 text-xl font-bold">{preview.listTitle}</h1>
            <p className="mb-5 text-xs text-muted">
              Expires {new Date(preview.expiresAt).toLocaleString()}
            </p>
            <button className="btn btn-primary w-full" onClick={accept} disabled={busy}>
              {busy ? 'Joining…' : 'Join list'}
            </button>
          </>
        )}
      </div>
    </main>
  );
}

export default function InvitePage() {
  return (
    <RequireAuth>
      <InviteView />
    </RequireAuth>
  );
}
