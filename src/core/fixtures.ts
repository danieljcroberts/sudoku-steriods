import { parseGrid } from "./board";
import type { GameState } from "./game";

// Well-known puzzles used by the tests.
export const EASY_PUZZLE =
  "53..7....6..195....98....6.8...6...34..8.3..17...2...6.6....28....419..5....8..79";
export const EASY_SOLUTION =
  "534678912672195348198342567859761423426853791713924856961537284287419635345286179";

// Arto Inkala's "world's hardest sudoku" — forces deep backtracking.
export const HARD_PUZZLE =
  "8..........36......7..9.2...5...7.......457.....1...3...1....68..85...1..9....4..";
export const HARD_SOLUTION =
  "812753649943682175675491283154237896369845721287169534521974368438526917796318452";

/** A game on EASY_PUZZLE with no moves made. */
export function knownGame(): GameState {
  const givens = parseGrid(EASY_PUZZLE);
  return {
    givens,
    values: [...givens],
    solution: parseGrid(EASY_SOLUTION),
    difficulty: "easy",
    seed: 0,
    notes: new Array<number>(81).fill(0),
    elapsed: 0,
  };
}
