import type { ListEvent, Op } from '@wizico/shared';

/**
 * Outbox of operations not yet acknowledged by the server. Persisted, so it survives
 * reloads while offline. Ops are sent strictly one at a time, in order; `queue[0]` is the
 * op in flight (if any). Pure functions only — the engine owns side effects.
 */
export interface PendingOp {
  opId: string;
  op: Op;
  enqueuedAt: number;
  attempts: number;
}

/**
 * Append an op, coalescing with a not-yet-sent op on the same task where that is
 * semantically equivalent (only with the *last* op on that task, so that the relative
 * order of different op types — e.g. complete vs. delete — is never changed). This keeps offline queues short and — more importantly — avoids
 * chains of text edits that all carry the same stale `baseVersion`.
 *
 * The in-flight op is never modified (the server may already be applying it).
 */
export function enqueue(
  queue: readonly PendingOp[],
  op: Op,
  opId: string,
  now: number,
  inFlightOpId: string | null,
): PendingOp[] {
  const unsent = (p: PendingOp) => p.opId !== inFlightOpId;

  if (op.type === 'task.updateText') {
    // Text edit of a task that is itself still waiting to be created: fold into the create.
    const createIdx = queue.findIndex(
      (p) => unsent(p) && p.op.type === 'task.create' && p.op.taskId === op.taskId,
    );
    if (createIdx >= 0) {
      return replaceAt(queue, createIdx, (p) => withText(p, op.text));
    }
    const editIdx = lastOpOnTask(queue, op.taskId);
    const candidate = queue[editIdx];
    if (candidate && unsent(candidate) && candidate.op.type === 'task.updateText') {
      // Keep the *original* baseVersion: it is what the user's edits are based on.
      return replaceAt(queue, editIdx, (p) => withText(p, op.text));
    }
  }

  if (op.type === 'task.setCompleted') {
    const idx = lastOpOnTask(queue, op.taskId);
    const candidate = queue[idx];
    if (candidate && unsent(candidate) && candidate.op.type === 'task.setCompleted') {
      return replaceAt(queue, idx, (p) => ({ ...p, op }));
    }
  }

  return [...queue, { opId, op, enqueuedAt: now, attempts: 0 }];
}

/**
 * After our own text edit was accepted (textVersion b -> b+1), later queued edits of the
 * same task that were based on `b` were made *on top of* that edit by the same user, so
 * they must be rebased to b+1. Otherwise they would be rejected as conflicting with
 * ourselves.
 */
export function rebaseAfterAck(
  queue: readonly PendingOp[],
  acked: Op,
  events: readonly ListEvent[],
): PendingOp[] {
  if (acked.type !== 'task.updateText') return [...queue];
  const upserted = events.find((e) => e.type === 'task.upserted' && e.task.id === acked.taskId);
  if (!upserted || upserted.type !== 'task.upserted') return [...queue];
  const newVersion = upserted.task.textVersion;
  return queue.map((p) =>
    p.op.type === 'task.updateText' &&
    p.op.taskId === acked.taskId &&
    p.op.baseVersion === acked.baseVersion
      ? { ...p, op: { ...p.op, baseVersion: newVersion } }
      : p,
  );
}

/** Remove queued ops for a task (e.g. it turned out to be deleted). Returns removed ops too. */
export function dropTaskOps(
  queue: readonly PendingOp[],
  taskId: string,
  types?: readonly Op['type'][],
): { queue: PendingOp[]; dropped: PendingOp[] } {
  const matches = (p: PendingOp) => p.op.taskId === taskId && (!types || types.includes(p.op.type));
  return { queue: queue.filter((p) => !matches(p)), dropped: queue.filter(matches) };
}

function withText(p: PendingOp, text: string): PendingOp {
  return p.op.type === 'task.create' || p.op.type === 'task.updateText'
    ? { ...p, op: { ...p.op, text } }
    : p;
}

function replaceAt(
  queue: readonly PendingOp[],
  idx: number,
  fn: (p: PendingOp) => PendingOp,
): PendingOp[] {
  return queue.map((p, i) => (i === idx ? fn(p) : p));
}

function lastOpOnTask(queue: readonly PendingOp[], taskId: string): number {
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i]!.op.taskId === taskId) return i;
  return -1;
}
