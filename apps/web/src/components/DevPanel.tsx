'use client';

import { useState } from 'react';
import type { EngineState, ListSyncEngine } from '@/lib/sync/engine';

const KIND_COLOR: Record<string, string> = {
  send: 'text-sky-300',
  ack: 'text-emerald-300',
  reject: 'text-red-300',
  event: 'text-violet-300',
  resync: 'text-amber-300',
  status: 'text-muted',
  retry: 'text-orange-300',
};

/**
 * Chaos + debug panel: simulate network failures and watch the sync engine work
 * (list version, outbox, op log). Meant for reviewers and the /demo page.
 */
export function DevPanel({ state, engine }: { state: EngineState; engine: ListSyncEngine }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="card mt-6 overflow-hidden text-xs">
      <button
        className="flex w-full items-center justify-between px-3 py-2 font-mono text-muted hover:text-white"
        onClick={() => setOpen((o) => !o)}
      >
        <span>⚙ chaos & debug</span>
        <span>
          v{state.version} · outbox {state.pending.length} {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div className="border-t border-line p-3">
          <div className="mb-3 flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="accent-accent"
                checked={state.chaos.offline}
                onChange={(e) => engine.setOffline(e.target.checked)}
              />
              Simulate offline
            </label>
            <label className="flex items-center gap-2">
              Latency
              <input
                type="range"
                min={0}
                max={3000}
                step={250}
                value={state.chaos.latencyMs}
                onChange={(e) => engine.setLatency(Number(e.target.value))}
              />
              <span className="w-12 font-mono">{state.chaos.latencyMs}ms</span>
            </label>
            <button className="btn px-2 py-0.5 text-xs" onClick={() => engine.resync()}>
              Force resync
            </button>
          </div>

          {state.pending.length > 0 && (
            <div className="mb-3">
              <p className="mb-1 text-muted">Outbox (sent in order, one at a time):</p>
              <ol className="list-decimal pl-5 font-mono">
                {state.pending.map((p) => (
                  <li key={p.opId} className={p.opId === state.inFlightOpId ? 'text-sky-300' : ''}>
                    {p.op.type}
                    {'text' in p.op && p.op.text ? ` “${p.op.text.slice(0, 24)}”` : ''}
                    {p.op.type === 'task.updateText' ? ` @v${p.op.baseVersion}` : ''}
                    {p.opId === state.inFlightOpId ? ' ⇢ in flight' : ''}
                  </li>
                ))}
              </ol>
            </div>
          )}

          <p className="mb-1 text-muted">Log:</p>
          <ul className="max-h-40 overflow-y-auto font-mono">
            {state.log.map((l) => (
              <li key={l.id} className={KIND_COLOR[l.kind]}>
                <span className="text-muted">{new Date(l.at).toLocaleTimeString()}</span> {l.text}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
