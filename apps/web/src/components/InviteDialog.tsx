'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import type { InviteDto } from '@wizico/shared';
import { api, ApiError } from '@/lib/api';
import { Modal } from './Modal';

export function InviteDialog({
  listId,
  token,
  onClose,
}: {
  listId: string;
  token: string;
  onClose: () => void;
}) {
  const [email, setEmail] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (byEmail: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const invite = await api<InviteDto>(`/lists/${listId}/invites`, {
        method: 'POST',
        token,
        body: byEmail ? { email } : {},
      });
      if (byEmail) {
        toast.success(`Invite sent to ${email}. It will show up on their dashboard.`);
        setEmail('');
      } else {
        setLink(`${window.location.origin}/invite/${invite.token}`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the invite');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Invite to this list" onClose={onClose}>
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void create(true);
        }}
      >
        <input
          className="input"
          type="email"
          placeholder="bob@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <button className="btn btn-primary" disabled={busy}>
          Invite
        </button>
      </form>
      <div className="mb-2 text-center text-xs text-muted">or</div>
      {link ? (
        <div className="flex gap-2">
          <input
            className="input font-mono text-xs"
            readOnly
            value={link}
            onFocus={(e) => e.target.select()}
          />
          <button
            className="btn"
            onClick={() => navigator.clipboard.writeText(link).then(() => toast('Link copied'))}
          >
            Copy
          </button>
        </div>
      ) : (
        <button className="btn w-full" onClick={() => create(false)} disabled={busy}>
          Create a single-use invite link
        </button>
      )}
      {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
    </Modal>
  );
}
