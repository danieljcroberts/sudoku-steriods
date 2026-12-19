import { CELLS } from "./board";
import { decodeNotes, encodeNotes } from "./challenge";
import type { GameState } from "./game";
import { createHistory, type History } from "./history";

/**
 * Saving the undo/redo history next to the game, so undo still works after a
 * reload. Only the board (values) and pencil notes of each step are saved:
 * undo/redo keep the current clock and challenge, and everything else is the
 * same for every step of one game.
 */

/** Undo steps (and redo steps) kept in the saved copy. */
export const SAVED_HISTORY_LIMIT = 100;

/** One step: 81 digits, then the packed notes when there are any. */
function encodeStep(state: GameState): string {
  const values = state.values.join("");
  return state.notes.some((n) => n !== 0)
    ? values + encodeNotes(state.notes)
    : values;
}

function decodeStep(
  text: unknown,
  present: GameState,
): Pick<GameState, "values" | "notes"> | null {
  if (typeof text !== "string" || !/^[0-9]{81}/.test(text)) return null;
  const values = [...text.slice(0, CELLS)].map(Number);
  // Steps must belong to this puzzle: givens kept.
  for (let i = 0; i < CELLS; i++) {
    const g = present.givens[i]!;
    if (g !== 0 && values[i] !== g) return null;
  }
  const rest = text.slice(CELLS);
  let notes: number[];
  try {
    notes = rest ? decodeNotes(rest) : new Array<number>(CELLS).fill(0);
  } catch {
    return null;
  }
  return { values, notes };
}

/** Saved form of the history: the puzzle, the present board and the steps. */
export function serializeHistory(
  h: History<GameState>,
  limit = SAVED_HISTORY_LIMIT,
): string {
  return JSON.stringify({
    givens: h.present.givens.join(""),
    present: encodeStep(h.present),
    past: h.past.slice(Math.max(0, h.past.length - limit)).map(encodeStep),
    future: h.future.slice(0, limit).map(encodeStep),
  });
}

/**
 * Rebuild the saved history around `present` (the saved game). Anything that
 * doesn't fit (another puzzle, a board that has moved on since, bad data)
 * gives a fresh history, as before this was saved.
 */
export function deserializeHistory(
  text: string | null,
  present: GameState,
): History<GameState> {
  const fresh = createHistory(present);
  if (!text) return fresh;
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    if (
      data.givens !== present.givens.join("") ||
      data.present !== encodeStep(present) ||
      !Array.isArray(data.past) ||
      !Array.isArray(data.future)
    ) {
      return fresh;
    }
    const steps = (list: unknown[]): GameState[] | null => {
      const out: GameState[] = [];
      for (const item of list) {
        const step = decodeStep(item, present);
        if (!step) return null;
        out.push({ ...present, ...step });
      }
      return out;
    };
    const past = steps(data.past);
    const future = steps(data.future);
    if (!past || !future) return fresh;
    return { past, present, future };
  } catch {
    return fresh;
  }
}
