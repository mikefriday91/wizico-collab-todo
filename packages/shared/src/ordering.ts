/**
 * Ordering via fractional indexing.
 *
 * Every task has a string `position`; the list is sorted by (position, id). Moving a task
 * rewrites only *that* task's key to one strictly between its new neighbours, so moves of
 * different tasks never conflict and a move is a single-row, last-write-wins update.
 *
 * Keys are strings over a base-62 alphabet ordered by char code. Invariant: a key is
 * non-empty and never ends with the smallest digit ('0'), which guarantees there is always
 * room for another key below it.
 */

export const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const ZERO = DIGITS[0]!;
const MAX = DIGITS[DIGITS.length - 1]!;
const MID = DIGITS[Math.floor(DIGITS.length / 2)]!;

function digitIndex(ch: string): number {
  const i = DIGITS.indexOf(ch);
  if (i < 0) throw new Error(`Invalid position digit: ${ch}`);
  return i;
}

export function isValidKey(key: string): boolean {
  if (key.length === 0 || key.endsWith(ZERO)) return false;
  for (const ch of key) if (!DIGITS.includes(ch)) return false;
  return true;
}

/** Plain code-unit comparison (NOT localeCompare: collation would break the order). */
export function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Midpoint between `a` (lower bound, '' = -inf) and `b` (upper bound, null = +inf).
 * Adapted from the well-known fractional-indexing algorithm (D. Greenspan / rocicorp).
 */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    // Strip the common prefix (treating missing chars of `a` as ZERO).
    let n = 0;
    while ((a[n] ?? ZERO) === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const digitA = a.length > 0 ? digitIndex(a[0]!) : 0;
  const digitB = b !== null ? digitIndex(b[0]!) : DIGITS.length;
  if (digitB - digitA > 1) {
    return DIGITS[Math.round((digitA + digitB) / 2)]!;
  }
  // First digits are consecutive.
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[digitA]! + midpoint(a.slice(1), null);
}

/** Key strictly greater than `a` that grows by ~1 char per 31 appends (keeps appends short). */
function keyAfter(a: string): string {
  const first = a[0];
  if (first === undefined) return MID;
  if (first === MAX) return MAX + keyAfter(a.slice(1));
  return DIGITS[digitIndex(first) + 1]!;
}

/** Key strictly smaller than `b`. */
function keyBefore(b: string): string {
  const first = b[0];
  if (first === undefined) return MID;
  const i = digitIndex(first);
  if (i > 1) return DIGITS[i - 1]!;
  // i is 0 or 1: prefix with ZERO and recurse so the key never ends with ZERO.
  return ZERO + keyBefore(i === 1 ? '' : b.slice(1));
}

/** Generate a key strictly between `a` and `b` (either may be null = open bound). */
export function generateKeyBetween(a: string | null, b: string | null): string {
  if (a !== null && !isValidKey(a)) throw new Error(`Invalid lower key: ${a}`);
  if (b !== null && !isValidKey(b)) throw new Error(`Invalid upper key: ${b}`);
  if (a !== null && b !== null && compareKeys(a, b) >= 0) {
    throw new Error(`Lower key must be < upper key: ${a} >= ${b}`);
  }
  if (a === null && b === null) return MID;
  if (a === null) return keyBefore(b!);
  if (b === null) return keyAfter(a);
  return midpoint(a, b);
}

// ---- Task ordering ----

export interface Positioned {
  id: string;
  position: string;
}

export function compareTasks(a: Positioned, b: Positioned): number {
  return compareKeys(a.position, b.position) || compareKeys(a.id, b.id);
}

export function sortTasks<T extends Positioned>(tasks: Iterable<T>): T[] {
  return [...tasks].sort(compareTasks);
}

export interface PlacementIntent {
  /** Task that should end up right before the moved one (null = "at the top"). */
  afterId: string | null | undefined;
  /** Task that should end up right after the moved one (null = "at the bottom"). */
  beforeId: string | null | undefined;
}

/**
 * Resolve a placement intent against the *current* authoritative order and return a fresh
 * position key for `taskId`.
 *
 * `all` must contain every task of the list that owns a position key, **including
 * tombstones**: keys are kept unique across deleted tasks too, so restoring a task can
 * reuse its old key without colliding with tasks inserted while it was deleted.
 * `isAnchor` tells which tasks may serve as anchors (i.e. are visible/not deleted).
 *
 * Resolution order (the client's view may be stale):
 *   1. `afterId` still exists        -> place right after it
 *   2. `beforeId` still exists       -> place right before it
 *   3. explicit `afterId === null`   -> top of the list
 *   4. otherwise                     -> bottom of the list
 */
export function resolvePosition(
  all: readonly Positioned[],
  taskId: string,
  intent: PlacementIntent,
  isAnchor: (id: string) => boolean = () => true,
): string {
  const others = sortTasks(all.filter((t) => t.id !== taskId));
  const indexOf = (id: string | null | undefined) =>
    id ? others.findIndex((t) => t.id === id && isAnchor(id)) : -1;

  const keyAt = (i: number) => (i >= 0 && i < others.length ? others[i]!.position : null);

  const afterIdx = indexOf(intent.afterId);
  if (afterIdx >= 0) return between(keyAt(afterIdx), keyAt(afterIdx + 1));

  const beforeIdx = indexOf(intent.beforeId);
  if (beforeIdx >= 0) return between(keyAt(beforeIdx - 1), keyAt(beforeIdx));

  if (intent.afterId === null && intent.beforeId !== undefined) {
    return between(null, keyAt(0));
  }
  return between(keyAt(others.length - 1), null);
}

function between(a: string | null, b: string | null): string {
  // Defensive: with duplicate keys (should never happen server-side) fall back to after `a`.
  if (a !== null && b !== null && compareKeys(a, b) >= 0) return generateKeyBetween(a, null);
  return generateKeyBetween(a, b);
}
