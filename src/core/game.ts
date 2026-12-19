import { type Challenge, validChallenge } from "./challenge";
import { CELLS, type Grid, isValidGridShape, PEERS } from "./board";
import {
  type Difficulty,
  DIFFICULTIES,
  generatePuzzle,
  type Puzzle,
} from "./generator";
import { eliminatedCandidatesOf } from "./rater";
import { findConflicts, isSolved } from "./validate";

/** Immutable game state. All updates return a new object. */
export interface GameState {
  /** Original puzzle; non-zero cells are givens and cannot be edited. */
  givens: Grid;
  /** Current board: givens plus the player's entries. */
  values: Grid;
  solution: Grid;
  difficulty: Difficulty;
  seed: number;
  /** Pencil notes per cell, as a bitmask: bit d (1-9) set = note d. */
  notes: number[];
  /** Seconds spent playing this puzzle. */
  elapsed: number;
  /** A friend's time to beat, when the puzzle came from a challenge link. */
  challenge?: Challenge;
  /** The day ("YYYY-MM-DD") when this is that day's daily puzzle. */
  daily?: string;
  /**
   * Hints shown on this puzzle (each 💡 press that revealed something). A
   * solve with hints doesn't count for best times, leaderboards or the daily.
   */
  hints?: number;
}

/** All valid note bits (1-9). */
const NOTE_MASK = 0b11_1111_1110;

export function newGame(difficulty: Difficulty, seed: number): GameState {
  return gameFromGenerated(generatePuzzle(difficulty, seed));
}

/**
 * A fresh game from a puzzle that was already generated (e.g. in a Web
 * Worker): `gameFromGenerated(generatePuzzle(d, seed))` is `newGame`.
 */
export function gameFromGenerated({
  puzzle,
  solution,
  difficulty,
  seed,
}: Puzzle): GameState {
  return {
    givens: puzzle,
    values: [...puzzle],
    solution,
    difficulty,
    seed,
    notes: new Array<number>(CELLS).fill(0),
    elapsed: 0,
  };
}

export function isGiven(state: GameState, i: number): boolean {
  return (state.givens[i] ?? 0) !== 0;
}

function validIndex(i: number): boolean {
  return Number.isInteger(i) && i >= 0 && i < CELLS;
}

/**
 * Set a cell to 1-9, or 0 to clear. Givens and out-of-range input are ignored.
 * Placing a digit clears that cell's notes and removes the digit from the
 * notes of its peers (same row, column and box).
 */
export function setCell(state: GameState, i: number, value: number): GameState {
  if (!validIndex(i) || !Number.isInteger(value) || value < 0 || value > 9)
    return state;
  if (isGiven(state, i) || state.values[i] === value) return state;
  const values = [...state.values];
  values[i] = value;
  let notes = state.notes;
  if (value !== 0) {
    notes = [...notes];
    notes[i] = 0;
    for (const p of PEERS[i]!) notes[p] = notes[p]! & ~(1 << value);
  }
  return { ...state, values, notes };
}

/** Toggle pencil note `digit` (1-9) on an empty, editable cell. */
export function toggleNote(
  state: GameState,
  i: number,
  digit: number,
): GameState {
  if (!validIndex(i) || !Number.isInteger(digit) || digit < 1 || digit > 9)
    return state;
  if (isGiven(state, i) || state.values[i] !== 0) return state;
  const notes = [...state.notes];
  notes[i] = notes[i]! ^ (1 << digit);
  return { ...state, notes };
}

/**
 * What the ✎ Fill button does: note all candidates, note them after the
 * rater's medium eliminations, or only clean up the player's own notes.
 */
export type FillMode = "candidates" | "eliminations" | "clean";
export const FILL_MODES: readonly FillMode[] = [
  "candidates",
  "eliminations",
  "clean",
];

/** A saved fill mode, or "candidates" for anything unknown. */
export function parseFillMode(value: unknown): FillMode {
  return FILL_MODES.includes(value as FillMode)
    ? (value as FillMode)
    : "candidates";
}

/** Digits not already in cell i's row, column or box (as a note mask). */
function candidateMask(values: Grid, i: number): number {
  let mask = NOTE_MASK;
  for (const p of PEERS[i]!) mask &= ~(1 << values[p]!);
  return mask;
}

/**
 * Fill every empty cell's notes with its candidates: the digits not already
 * in its row, column or box (counting the player's entries, right or wrong).
 * With `eliminations`, the candidates also lose what locked candidates and
 * naked/hidden pairs and triples rule out (see `eliminatedCandidatesOf`).
 * Existing notes in empty cells are replaced. Returns the same state if
 * nothing changes.
 */
export function fillNotes(state: GameState, eliminations = false): GameState {
  const reduced = eliminations ? eliminatedCandidatesOf(state.values) : null;
  let notes: number[] | null = null;
  for (let i = 0; i < CELLS; i++) {
    if (state.values[i] !== 0) continue;
    const mask = reduced ? reduced[i]! : candidateMask(state.values, i);
    if (mask === state.notes[i]) continue;
    notes ??= [...state.notes];
    notes[i] = mask;
  }
  return notes ? { ...state, notes } : state;
}

/**
 * Remove notes that clash with a digit already placed in the same row, column
 * or box, keeping every other note (nothing is added). Returns the same state
 * if no note clashes.
 */
export function cleanNotes(state: GameState): GameState {
  let notes: number[] | null = null;
  for (let i = 0; i < CELLS; i++) {
    const old = state.notes[i]!;
    if (old === 0) continue;
    const mask =
      state.values[i] !== 0 ? 0 : old & candidateMask(state.values, i);
    if (mask === old) continue;
    notes ??= [...state.notes];
    notes[i] = mask;
  }
  return notes ? { ...state, notes } : state;
}

/**
 * Apply a hint's eliminations to the notes: every noted cell keeps only the
 * digits still in `cands` (candidate bitmasks). Cells without notes stay
 * empty, and nothing is added. Returns the same state if nothing changes.
 */
export function eliminateNotes(state: GameState, cands: number[]): GameState {
  let notes: number[] | null = null;
  for (let i = 0; i < CELLS; i++) {
    const old = state.notes[i]!;
    if (old === 0) continue;
    const mask = state.values[i] !== 0 ? 0 : old & cands[i]!;
    if (mask === old) continue;
    notes ??= [...state.notes];
    notes[i] = mask;
  }
  return notes ? { ...state, notes } : state;
}

/** How many notes `cleanNotes` (or any other change) removed. */
export function notesRemoved(before: GameState, after: GameState): number {
  let n = 0;
  for (let i = 0; i < CELLS; i++) {
    let gone = before.notes[i]! & ~after.notes[i]!;
    for (; gone; gone &= gone - 1) n++;
  }
  return n;
}

/** Digits (ascending) noted in cell i. */
export function notesOf(state: GameState, i: number): number[] {
  const out: number[] = [];
  const mask = state.notes[i] ?? 0;
  for (let d = 1; d <= 9; d++) if (mask & (1 << d)) out.push(d);
  return out;
}

/** Erase a cell: its value if it has one, otherwise its notes. */
export function clearCell(state: GameState, i: number): GameState {
  if (!validIndex(i) || isGiven(state, i)) return state;
  if (state.values[i] !== 0) return setCell(state, i, 0);
  if (state.notes[i] === 0) return state;
  const notes = [...state.notes];
  notes[i] = 0;
  return { ...state, notes };
}

/** Add whole seconds of play time. */
export function addTime(state: GameState, seconds: number): GameState {
  if (!Number.isFinite(seconds) || seconds <= 0) return state;
  return { ...state, elapsed: state.elapsed + seconds };
}

/** Count one more hint used on this puzzle. */
export function useHint(state: GameState): GameState {
  return { ...state, hints: hintsUsed(state) + 1 };
}

/** How many hints were used on this puzzle (0 when none). */
export function hintsUsed(state: GameState): number {
  return state.hints ?? 0;
}

/** Format seconds as m:ss, or h:mm:ss from one hour. */
export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function conflicts(state: GameState): Set<number> {
  return findConflicts(state.values);
}

export function isComplete(state: GameState): boolean {
  return isSolved(state.values);
}

/**
 * True when the player has something to lose: an entry or a pencil note on an
 * unsolved puzzle. Used to ask before replacing the game.
 */
export function hasProgress(state: GameState): boolean {
  if (isComplete(state)) return false;
  for (let i = 0; i < CELLS; i++) {
    if (state.notes[i] !== 0) return true;
    if (!isGiven(state, i) && state.values[i] !== 0) return true;
  }
  return false;
}

/** Cells the player filled that differ from the solution. */
export function mistakes(state: GameState): number[] {
  const out: number[] = [];
  for (let i = 0; i < CELLS; i++) {
    const v = state.values[i]!;
    if (v !== 0 && !isGiven(state, i) && v !== state.solution[i]) out.push(i);
  }
  return out;
}

export function serializeGame(state: GameState): string {
  return JSON.stringify(state);
}

/** Parse a saved game, returning null if it is missing or malformed. */
export function deserializeGame(text: string | null): GameState | null {
  if (!text) return null;
  try {
    const data = JSON.parse(text) as Partial<GameState>;
    if (
      !isValidGridShape(data.givens) ||
      !isValidGridShape(data.values) ||
      !isValidGridShape(data.solution) ||
      !DIFFICULTIES.includes(data.difficulty as Difficulty) ||
      typeof data.seed !== "number"
    ) {
      return null;
    }
    // Givens must be preserved in values.
    for (let i = 0; i < CELLS; i++) {
      const g = data.givens[i]!;
      if (g !== 0 && data.values[i] !== g) return null;
    }
    // notes, elapsed and challenge were added after the first release:
    // default them.
    const notes =
      Array.isArray(data.notes) &&
      data.notes.length === CELLS &&
      data.notes.every((n) => Number.isInteger(n) && (n & ~NOTE_MASK) === 0)
        ? data.notes
        : new Array<number>(CELLS).fill(0);
    const elapsed =
      typeof data.elapsed === "number" &&
      Number.isFinite(data.elapsed) &&
      data.elapsed >= 0
        ? data.elapsed
        : 0;
    const challenge = validChallenge(data.challenge);
    const daily =
      typeof data.daily === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.daily)
        ? data.daily
        : undefined;
    const hints =
      Number.isInteger(data.hints) && (data.hints as number) > 0
        ? (data.hints as number)
        : 0;
    return {
      givens: data.givens,
      values: data.values,
      solution: data.solution,
      difficulty: data.difficulty as Difficulty,
      seed: data.seed as number,
      notes,
      elapsed,
      ...(challenge ? { challenge } : {}),
      ...(daily ? { daily } : {}),
      ...(hints ? { hints } : {}),
    };
  } catch {
    return null;
  }
}
