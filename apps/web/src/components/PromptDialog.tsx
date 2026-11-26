'use client';

import { useState } from 'react';
import type { ListSyncEngine, Prompt } from '@/lib/sync/engine';
import { Modal } from './Modal';

/** Renders the oldest open conflict/decision prompt raised by the sync engine. */
export function PromptDialog({ prompt, engine }: { prompt: Prompt; engine: ListSyncEngine }) {
  const dismiss = () => engine.resolvePrompt(prompt.id, { type: 'dismiss' });

  if (prompt.kind === 'textConflict') {
    return <TextConflict key={prompt.id} prompt={prompt} engine={engine} onDismiss={dismiss} />;
  }

  if (prompt.kind === 'taskDeleted') {
    return (
      <Modal title="Task was deleted" tone="warning" onClose={dismiss}>
        <p className="mb-3 text-sm text-muted">
          {prompt.byName ? `${prompt.byName} deleted` : 'Someone deleted'} the task
          {prompt.offline ? ' while you were offline' : ' you were editing'}. Your text:
        </p>
        <blockquote className="mb-4 rounded-lg border border-line bg-panel-2 p-3 text-sm">
          {prompt.text || '—'}
        </blockquote>
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={dismiss}>
            Discard my changes
          </button>
          <button
            className="btn btn-primary"
            onClick={() => engine.resolvePrompt(prompt.id, { type: 'restore', text: prompt.text })}
          >
            Restore task with my text
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Delete this task?" tone="danger" onClose={dismiss}>
      <p className="mb-4 text-sm text-muted">{prompt.message}</p>
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={dismiss}>
          Cancel
        </button>
        <button
          className="btn btn-danger"
          onClick={() => engine.resolvePrompt(prompt.id, { type: 'confirmDelete' })}
        >
          Delete anyway
        </button>
      </div>
    </Modal>
  );
}

function TextConflict({
  prompt,
  engine,
  onDismiss,
}: {
  prompt: Extract<Prompt, { kind: 'textConflict' }>;
  engine: ListSyncEngine;
  onDismiss: () => void;
}) {
  const [merged, setMerged] = useState(prompt.mine);
  return (
    <Modal title="Edit conflict" tone="warning" onClose={onDismiss}>
      <p className="mb-3 text-sm text-muted">
        {prompt.byName} changed this task while you were editing it. Nothing was overwritten —
        choose what to keep:
      </p>
      <div className="mb-3 grid gap-2 text-sm">
        <div className="rounded-lg border border-line bg-panel-2 p-3">
          <p className="mb-1 text-[11px] uppercase tracking-wider text-muted">Theirs (saved)</p>
          {prompt.server.text}
        </div>
        <div className="rounded-lg border border-accent/50 bg-panel-2 p-3">
          <p className="mb-1 text-[11px] uppercase tracking-wider text-muted">
            Yours (edit to merge)
          </p>
          <textarea
            className="input min-h-16 resize-y"
            value={merged}
            maxLength={500}
            onChange={(e) => setMerged(e.target.value)}
          />
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={onDismiss}>
          Keep theirs
        </button>
        <button
          className="btn btn-primary"
          disabled={!merged.trim()}
          onClick={() => engine.resolvePrompt(prompt.id, { type: 'keepMine', text: merged })}
        >
          Save mine
        </button>
      </div>
    </Modal>
  );
}
