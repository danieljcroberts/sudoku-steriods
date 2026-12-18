import { CELLS, type Grid, isValidGridShape } from "./board";
import { type Difficulty, DIFFICULTIES, generatePuzzle } from "./generator";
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
}

export function newGame(difficulty: Difficulty, seed: number): GameState {
  const { puzzle, solution } = generatePuzzle(difficulty, seed);
  return { givens: puzzle, values: [...puzzle], solution, difficulty, seed };
}

export function isGiven(state: GameState, i: number): boolean {
  return (state.givens[i] ?? 0) !== 0;
}

/** Set a cell to 1-9, or 0 to clear. Givens and out-of-range input are ignored. */
export function setCell(state: GameState, i: number, value: number): GameState {
  if (i < 0 || i >= CELLS || !Number.isInteger(value) || value < 0 || value > 9)
    return state;
  if (isGiven(state, i) || state.values[i] === value) return state;
  const values = [...state.values];
  values[i] = value;
  return { ...state, values };
}

export function conflicts(state: GameState): Set<number> {
  return findConflicts(state.values);
}

export function isComplete(state: GameState): boolean {
  return isSolved(state.values);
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
    return data as GameState;
  } catch {
    return null;
  }
}
