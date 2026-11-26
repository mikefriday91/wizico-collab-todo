'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import type { InviteDto, ListSummaryDto } from '@wizico/shared';
import { RequireAuth } from '@/components/RequireAuth';
import { Modal } from '@/components/Modal';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useUserEvents } from '@/lib/useUserEvents';

function Dashboard() {
  const { session, logout } = useAuth();
  const token = session!.token;
  const [lists, setLists] = useState<ListSummaryDto[] | null>(null);
  const [invites, setInvites] = useState<InviteDto[]>([]);
  const [title, setTitle] = useState('');
  const [toDelete, setToDelete] = useState<ListSummaryDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [l, i] = await Promise.all([
        api<ListSummaryDto[]>('/lists', { token }),
        api<InviteDto[]>('/invites', { token }),
      ]);
      setLists(l);
      setInvites(i);
      setLoadError(null);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'UNAUTHORIZED') return logout();
      setLoadError(err instanceof Error ? err.message : 'Failed to load');
    }
  }, [token, logout]);

  useEffect(() => void load(), [load]);
  useUserEvents(token, load);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/lists', { method: 'POST', token, body: { title } });
      setTitle('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create the list');
    }
  };

  const remove = async (list: ListSummaryDto) => {
    setToDelete(null);
    try {
      await api(`/lists/${list.id}`, { method: 'DELETE', token });
      toast(`Deleted “${list.title}”`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete the list');
    }
  };

  const accept = async (invite: InviteDto) => {
    try {
      await api(`/invites/${invite.token}/accept`, { method: 'POST', token });
      toast.success(`Joined “${invite.listTitle}”`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not accept the invite');
      await load();
    }
  };

  return (
    <main className="mx-auto max-w-2xl p-6">
      <header className="mb-8 flex items-center justify-between">
        <div>
          <p className="font-mono text-xs tracking-[0.3em] text-accent">/// COLLAB TODO</p>
          <h1 className="mt-1 text-2xl font-bold">Your lists</h1>
        </div>
        <div className="flex items-center gap-3 text-sm text-muted">
          <Link href="/demo" className="hover:text-white">
            Demo
          </Link>
          <span>{session!.user.name}</span>
          <button className="btn" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>

      {invites.length > 0 && (
        <section className="card mb-6 border-accent/50 p-4">
          <h2 className="mb-3 text-sm font-semibold">Invitations</h2>
          <ul className="flex flex-col gap-2">
            {invites.map((i) => (
              <li key={i.token} className="flex items-center justify-between gap-3 text-sm">
                <span>
                  <b>{i.invitedByName}</b> invited you to <b>{i.listTitle}</b>
                </span>
                <button className="btn btn-primary" onClick={() => accept(i)}>
                  Accept
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <form onSubmit={create} className="mb-6 flex gap-2">
        <input
          className="input"
          placeholder="New list title"
          value={title}
          maxLength={120}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button className="btn btn-primary" disabled={!title.trim()}>
          Create
        </button>
      </form>

      {loadError && (
        <p className="mb-4 text-sm text-red-400">
          {loadError}{' '}
          <button className="underline" onClick={load}>
            Retry
          </button>
        </p>
      )}
      {lists === null && !loadError && <p className="text-sm text-muted">Loading…</p>}
      {lists?.length === 0 && (
        <p className="text-sm text-muted">No lists yet — create one above.</p>
      )}

      <ul className="flex flex-col gap-2">
        {lists?.map((l) => (
          <li key={l.id} className="card flex items-center justify-between gap-3 p-4">
            <Link href={`/lists/${l.id}`} className="min-w-0 flex-1">
              <p className="truncate font-medium hover:text-accent">{l.title}</p>
              <p className="text-xs text-muted">
                {l.role === 'admin' ? 'Admin' : `Member · owner ${l.ownerName}`} · {l.memberCount}{' '}
                member{l.memberCount === 1 ? '' : 's'}
              </p>
            </Link>
            {l.role === 'admin' && (
              <button className="btn btn-danger" onClick={() => setToDelete(l)}>
                Delete
              </button>
            )}
          </li>
        ))}
      </ul>

      {toDelete && (
        <Modal title="Delete list?" tone="danger" onClose={() => setToDelete(null)}>
          <p className="mb-4 text-sm text-muted">
            “{toDelete.title}” and all its tasks will be deleted for every member. Anyone viewing it
            right now will be notified.
          </p>
          <div className="flex justify-end gap-2">
            <button className="btn" onClick={() => setToDelete(null)}>
              Cancel
            </button>
            <button className="btn btn-danger" onClick={() => remove(toDelete)}>
              Delete
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}

export default function Page() {
  return (
    <RequireAuth>
      <Dashboard />
    </RequireAuth>
  );
}
