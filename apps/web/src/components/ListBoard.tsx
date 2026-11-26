'use client';

import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import type { PresenceUser } from '@wizico/shared';
import { useAuth } from '@/lib/auth';
import type { ConnectionStatus } from '@/lib/sync/engine';
import { useListSync } from '@/lib/sync/useListSync';
import { Avatar } from './Avatar';
import { DevPanel } from './DevPanel';
import { InviteDialog } from './InviteDialog';
import { Modal } from './Modal';
import { PromptDialog } from './PromptDialog';
import { TaskItem } from './TaskItem';

const STATUS: Record<ConnectionStatus, { label: string; cls: string }> = {
  online: { label: 'Live', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
  syncing: { label: 'Syncing…', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/40' },
  connecting: { label: 'Connecting…', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/40' },
  offline: { label: 'No connection', cls: 'bg-red-500/15 text-red-300 border-red-500/40' },
};

const EMPTY: PresenceUser[] = [];

export function ListBoard({ listId, embedded = false }: { listId: string; embedded?: boolean }) {
  const { session } = useAuth();
  const sync = useListSync(listId);
  const [newText, setNewText] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<{ taskId: string; message: string } | null>(
    null,
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const state = sync?.state;
  const engine = sync?.engine;
  const meId = session!.user.id;

  /** Other users' focus, grouped by task (stable arrays keep TaskItem memoized). */
  const editorsByTask = useMemo(() => {
    const map = new Map<string, PresenceUser[]>();
    for (const p of state?.presence ?? []) {
      if (!p.editingTaskId || p.userId === meId) continue;
      map.set(p.editingTaskId, [...(map.get(p.editingTaskId) ?? []), p]);
    }
    return map;
  }, [state?.presence, meId]);

  const pendingTaskIds = useMemo(
    () => new Set(state?.pending.map((p) => p.op.taskId) ?? []),
    [state?.pending],
  );

  const members = state?.meta?.members;
  const nameOf = useCallback(
    (userId: string) =>
      userId === meId ? 'you' : (members?.find((m) => m.userId === userId)?.name ?? 'someone'),
    [members, meId],
  );

  const onFocus = useCallback((id: string | null) => engine?.focus(id), [engine]);
  const onDraft = useCallback((t: string) => engine?.setDraft(t), [engine]);
  const onSave = useCallback(
    (id: string, text: string, base: number) => engine?.updateText(id, text, base),
    [engine],
  );
  const onToggle = useCallback((id: string, c: boolean) => engine?.setCompleted(id, c), [engine]);
  const onDelete = useCallback(
    (id: string) => {
      if (!engine) return;
      const res = engine.requestDelete(id);
      if (res.kind === 'blocked') toast.error(res.message);
      if (res.kind === 'confirm') setConfirmDelete({ taskId: id, message: res.message });
    },
    [engine],
  );

  if (!state || !engine) return <p className="p-10 text-center text-sm text-muted">Loading…</p>;

  if (state.gone) {
    return (
      <div className="mx-auto max-w-md p-10 text-center">
        <p className="mb-4">{state.gone}</p>
        {!embedded && (
          <Link className="btn" href="/">
            Back to my lists
          </Link>
        )}
      </div>
    );
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = state.tasks.map((t) => t.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return; // the task vanished mid-drag (deleted remotely)
    const next = arrayMove(ids, from, to);
    // Send neighbours (intent), not an index: the server resolves it against its own order.
    engine.move(String(active.id), next[to - 1] ?? null, next[to + 1] ?? null);
  };

  const addTask = (e: React.FormEvent) => {
    e.preventDefault();
    const text = newText.trim();
    if (!text) return;
    engine.createTask(text);
    setNewText('');
  };

  const online = new Set(state.presence.map((p) => p.userId));
  const status = STATUS[state.status];
  const prompt = state.prompts[0];
  const done = state.tasks.filter((t) => t.completed).length;

  return (
    <main className={embedded ? 'p-4' : 'mx-auto max-w-2xl p-6'}>
      <header className="mb-5 flex flex-wrap items-center gap-3">
        {!embedded && (
          <Link href="/" className="text-muted hover:text-white" aria-label="Back">
            ←
          </Link>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-bold">{state.meta?.title ?? '…'}</h1>
          <p className="text-xs text-muted">
            {done}/{state.tasks.length} done · you are {state.meta?.role ?? '…'}
          </p>
        </div>
        <div className="flex -space-x-1">
          {state.meta?.members.map((m) => (
            <Avatar key={m.userId} userId={m.userId} name={m.name} online={online.has(m.userId)} />
          ))}
        </div>
        <span
          className={`rounded-full border px-2.5 py-0.5 text-xs ${status.cls}`}
          data-testid="connection"
        >
          {status.label}
          {state.status === 'offline' &&
            state.pending.length > 0 &&
            ` · ${state.pending.length} queued`}
        </span>
        {state.meta?.role === 'admin' && !embedded && (
          <button className="btn" onClick={() => setInviteOpen(true)}>
            Invite
          </button>
        )}
      </header>

      {state.status === 'offline' && (
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          You are offline. Keep working — changes are saved locally and will sync in order when the
          connection is back.
        </div>
      )}
      {state.stale && state.status !== 'offline' && (
        <div className="mb-4 text-xs text-muted">Showing cached data, syncing…</div>
      )}

      <form onSubmit={addTask} className="mb-4 flex gap-2">
        <input
          className="input"
          placeholder="Add a task…"
          value={newText}
          maxLength={500}
          onChange={(e) => setNewText(e.target.value)}
        />
        <button className="btn btn-primary" disabled={!newText.trim()}>
          Add
        </button>
      </form>

      {!state.ready ? (
        <p className="text-sm text-muted">Loading tasks…</p>
      ) : state.tasks.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">No tasks yet.</p>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext
            items={state.tasks.map((t) => t.id)}
            strategy={verticalListSortingStrategy}
          >
            <ul className="flex flex-col gap-2">
              {state.tasks.map((t) => (
                <TaskItem
                  key={t.id}
                  task={t}
                  meId={meId}
                  role={state.meta?.role ?? 'member'}
                  editors={editorsByTask.get(t.id) ?? EMPTY}
                  pending={pendingTaskIds.has(t.id)}
                  nameOf={nameOf}
                  onFocus={onFocus}
                  onDraft={onDraft}
                  onSave={onSave}
                  onToggle={onToggle}
                  onDelete={onDelete}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}

      <DevPanel state={state} engine={engine} />

      {prompt && <PromptDialog key={prompt.id} prompt={prompt} engine={engine} />}
      {!prompt && confirmDelete && (
        <Modal title="Delete this task?" tone="danger" onClose={() => setConfirmDelete(null)}>
          <p className="mb-4 text-sm text-muted">{confirmDelete.message}</p>
          <div className="flex justify-end gap-2">
            <button className="btn" onClick={() => setConfirmDelete(null)}>
              Cancel
            </button>
            <button
              className="btn btn-danger"
              onClick={() => {
                const res = engine.requestDelete(confirmDelete.taskId, {
                  completed: true,
                  beingEdited: true,
                });
                if (res.kind === 'blocked') toast.error(res.message);
                setConfirmDelete(null);
              }}
            >
              Delete
            </button>
          </div>
        </Modal>
      )}
      {inviteOpen && session && (
        <InviteDialog listId={listId} token={session.token} onClose={() => setInviteOpen(false)} />
      )}
    </main>
  );
}
