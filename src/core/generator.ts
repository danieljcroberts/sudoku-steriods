import { CELLS, emptyGrid, type Grid } from "./board";
import { createRng, type Rng, shuffle } from "./random";
import { hasUniqueSolution, solve } from "./solver";

export type Difficulty = "easy" | "medium" | "hard";

export const DIFFICULTIES: readonly Difficulty[] = ["easy", "medium", "hard"];

/**
 * Target number of givens per difficulty. The generator stops removing clues
 * once it reaches the target; for "hard" it may stop a little above it if no
 * further clue can be removed without losing uniqueness.
 */
export const TARGET_CLUES: Record<Difficulty, number> = {
  easy: 40,
  medium: 32,
  hard: 26,
};

export interface Puzzle {
  puzzle: Grid;
  solution: Grid;
  difficulty: Difficulty;
  seed: number;
}

/** Build a random complete, valid grid. */
export function generateSolvedGrid(rng: Rng): Grid {
  const solved = solve(emptyGrid(), (ds) => shuffle(ds, rng));
  if (!solved) throw new Error("Failed to generate a solved grid");
  return solved;
}

/**
 * Generate a puzzle with exactly one solution. The same seed and difficulty
 * always give the same puzzle.
 */
export function generatePuzzle(difficulty: Difficulty, seed: number): Puzzle {
  const rng = createRng(seed);
  const solution = generateSolvedGrid(rng);
  const puzzle = [...solution];
  const target = TARGET_CLUES[difficulty];
  let clues = CELLS;
  for (const i of shuffle(
    Array.from({ length: CELLS }, (_, k) => k),
    rng,
  )) {
    if (clues <= target) break;
    const saved = puzzle[i]!;
    puzzle[i] = 0;
    if (hasUniqueSolution(puzzle)) clues--;
    else puzzle[i] = saved;
  }
  return { puzzle, solution, difficulty, seed };
}

export function countClues(grid: Grid): number {
  return grid.filter((v) => v !== 0).length;
}
