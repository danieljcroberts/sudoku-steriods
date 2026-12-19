/**
 * Immutable undo/redo history: past states, the present one, and states that
 * were undone (the "future"). Every function returns a new History, or the
 * same object when nothing changed.
 */
export interface History<T> {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
}

/** Undo steps kept by default. */
export const DEFAULT_HISTORY_LIMIT = 200;

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] };
}

/**
 * Record a new present state. The old present moves to the past (dropping
 * the oldest entries beyond `limit`) and the redo stack is cleared.
 */
export function pushHistory<T>(
  h: History<T>,
  next: T,
  limit = DEFAULT_HISTORY_LIMIT,
): History<T> {
  if (next === h.present) return h;
  const past = [...h.past, h.present];
  return {
    past: past.length > limit ? past.slice(past.length - limit) : past,
    present: next,
    future: [],
  };
}

/** Replace the present without recording a step (e.g. the clock ticking). */
export function replacePresent<T>(h: History<T>, present: T): History<T> {
  return present === h.present ? h : { ...h, present };
}

export function canUndo<T>(h: History<T>): boolean {
  return h.past.length > 0;
}

export function canRedo<T>(h: History<T>): boolean {
  return h.future.length > 0;
}

export function undoHistory<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h;
  return {
    past: h.past.slice(0, -1),
    present: h.past[h.past.length - 1]!,
    future: [h.present, ...h.future],
  };
}

export function redoHistory<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h;
  return {
    past: [...h.past, h.present],
    present: h.future[0]!,
    future: h.future.slice(1),
  };
}

/**
 * Apply `f` to every state, past and future included. Used for co-op: a
 * partner's move is applied everywhere, so undo only undoes your own moves.
 */
export function mapHistory<T>(h: History<T>, f: (state: T) => T): History<T> {
  return {
    past: h.past.map(f),
    present: f(h.present),
    future: h.future.map(f),
  };
}
