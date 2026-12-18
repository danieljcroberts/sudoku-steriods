import { CELLS, emptyGrid, type Grid } from "./board";
import { createRng, type Rng, shuffle } from "./random";
import { ratePuzzle } from "./rater";
import { solve } from "./solver";

export type Difficulty = "easy" | "medium" | "hard";

export const DIFFICULTIES: readonly Difficulty[] = ["easy", "medium", "hard"];

/**
 * Fewest givens the generator leaves for each difficulty. Difficulty itself
 * comes from the solving techniques a puzzle needs (see rater.ts); this floor
 * just keeps easy puzzles from being long and sparse. Medium and hard dig as
 * far as the techniques allow.
 */
export const MIN_CLUES: Record<Difficulty, number> = {
  easy: 36,
  medium: 17,
  hard: 17,
};

/**
 * Attempts before giving up on an exact match. Each attempt takes a few ms
 * and about 1 in 8 lands on "hard", so running out is practically impossible.
 */
const MAX_ATTEMPTS = 200;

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
 * Remove clues from a solved grid in random order, keeping each removal only
 * if the puzzle can still be solved by logic no harder than `difficulty`.
 * Logic never guesses, so a puzzle it can solve has exactly one solution.
 */
function dig(solution: Grid, difficulty: Difficulty, rng: Rng): Grid {
  const puzzle = [...solution];
  let clues = CELLS;
  for (const i of shuffle(
    Array.from({ length: CELLS }, (_, k) => k),
    rng,
  )) {
    if (clues <= MIN_CLUES[difficulty]) break;
    const saved = puzzle[i]!;
    puzzle[i] = 0;
    if (ratePuzzle(puzzle, difficulty).solved) clues--;
    else puzzle[i] = saved;
  }
  return puzzle;
}

/**
 * Generate a puzzle with exactly one solution whose hardest required
 * technique matches `difficulty`: singles only for easy, up to pairs/triples
 * and locked candidates for medium, X-wing/Y-wing/swordfish for hard. The
 * same seed and difficulty always give the same puzzle.
 */
export function generatePuzzle(difficulty: Difficulty, seed: number): Puzzle {
  const rng = createRng(seed);
  let fallback: { puzzle: Grid; solution: Grid } | null = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const solution = generateSolvedGrid(rng);
    const puzzle = dig(solution, difficulty, rng);
    if (ratePuzzle(puzzle).difficulty === difficulty) {
      return { puzzle, solution, difficulty, seed };
    }
    fallback ??= { puzzle, solution };
  }
  // Still unique and no harder than asked, just easier than intended.
  return { ...fallback!, difficulty, seed };
}

export function countClues(grid: Grid): number {
  return grid.filter((v) => v !== 0).length;
}
