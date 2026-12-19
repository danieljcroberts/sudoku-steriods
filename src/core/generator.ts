import { CELLS, emptyGrid, type Grid } from "./board";
import { createRng, type Rng, shuffle } from "./random";
import { BEGINNER_CLUES, rateDifficulty, ratePuzzle } from "./rater";
import { countSolutions, solve } from "./solver";

export type Difficulty =
  "beginner" | "easy" | "medium" | "hard" | "expert" | "extreme" | "fiendish";

/** All levels, easiest first (the order of the picker). */
export const DIFFICULTIES: readonly Difficulty[] = [
  "beginner",
  "easy",
  "medium",
  "hard",
  "expert",
  "extreme",
  "fiendish",
];

/**
 * Fewest givens the generator leaves for each difficulty. Difficulty itself
 * comes from the solving techniques a puzzle needs (see rater.ts); this floor
 * just keeps beginner and easy puzzles from being long and sparse (beginner
 * and easy both need only singles; beginner gives many more clues). The
 * harder levels dig as far as they can.
 */
export const MIN_CLUES: Record<Difficulty, number> = {
  beginner: BEGINNER_CLUES,
  easy: 36,
  medium: 17,
  hard: 17,
  expert: 17,
  extreme: 17,
  fiendish: 17,
};

/**
 * Attempts before giving up on an exact match. Each attempt takes a few ms
 * and about 1 in 11 lands on "hard" (1 in 6 on "expert", roughly 1 in 5 to
 * 1 in 10 on "extreme" and "fiendish"), so running out is practically
 * impossible.
 */
const MAX_ATTEMPTS = 200;

export interface Puzzle {
  puzzle: Grid;
  solution: Grid;
  difficulty: Difficulty;
  seed: number;
}

/** Levels past the core techniques (rated by the chains). */
const BEYOND_CORE: readonly Difficulty[] = ["extreme", "fiendish"];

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
 * Extreme and fiendish go beyond the core techniques, so they only check that
 * the solution stays unique (with the backtracking solver).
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
    const ok = BEYOND_CORE.includes(difficulty)
      ? countSolutions(puzzle, 2) === 1
      : ratePuzzle(puzzle, difficulty).solved;
    if (ok) clues--;
    else puzzle[i] = saved;
  }
  return puzzle;
}

/**
 * Generate a puzzle with exactly one solution whose hardest required
 * technique matches `difficulty`: singles only for beginner (45 clues) and
 * easy (36), up to pairs/triples and locked candidates for medium,
 * X-wing/Y-wing/swordfish for hard, XYZ-wing/simple colouring/X-chains for
 * expert, XY-chains for extreme and forcing chains (or more) for fiendish.
 * The same seed and difficulty always give the same puzzle.
 */
export function generatePuzzle(difficulty: Difficulty, seed: number): Puzzle {
  const rng = createRng(seed);
  let fallback: { puzzle: Grid; solution: Grid } | null = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const solution = generateSolvedGrid(rng);
    const puzzle = dig(solution, difficulty, rng);
    if (rateDifficulty(puzzle) === difficulty) {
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
