import { CELLS, type Grid, parseGrid, serializeGrid } from "./board";
import { type GameState, newGame } from "./game";
import { type Difficulty, DIFFICULTIES } from "./generator";
import { ratePuzzle } from "./rater";
import { countSolutions, solve } from "./solver";
import { hasConflicts } from "./validate";

/**
 * Where a shared puzzle comes from: a generator seed + difficulty
 * (`?seed=123&d=hard`) or the puzzle itself (`?p=<81 chars>`).
 */
export type PuzzleSource =
  | { kind: "seed"; seed: number; difficulty: Difficulty }
  | { kind: "puzzle"; givens: Grid };

/**
 * Read a puzzle source from a URL query string (with or without the leading
 * '?'). Returns null when the query has no puzzle in it; throws with a
 * readable message when it has one that is malformed.
 */
export function parseShareQuery(query: string): PuzzleSource | null {
  const params = new URLSearchParams(query);
  const p = params.get("p") ?? params.get("puzzle");
  if (p !== null) return { kind: "puzzle", givens: parseGrid(p) };
  const seed = params.get("seed");
  if (seed === null) return null;
  if (!/^\d{1,10}$/.test(seed.trim()) || Number(seed) > 0xffffffff) {
    throw new Error(`Invalid seed '${seed}'`);
  }
  const d = (params.get("d") ?? params.get("difficulty") ?? "easy")
    .trim()
    .toLowerCase();
  if (!DIFFICULTIES.includes(d as Difficulty)) {
    throw new Error(`Unknown difficulty '${d}'`);
  }
  return { kind: "seed", seed: Number(seed), difficulty: d as Difficulty };
}

/**
 * Parse what a player pasted: a share link, a bare query like
 * `seed=123&d=hard`, or an 81-character puzzle ('.' or '0' for blanks,
 * whitespace ignored). Throws with a readable message on bad input.
 */
export function parsePuzzleInput(text: string): PuzzleSource {
  const trimmed = text.trim();
  if (trimmed === "") throw new Error("Paste a puzzle or a link first");
  const q = trimmed.indexOf("?");
  const query = q >= 0 ? trimmed.slice(q + 1) : trimmed;
  if (/[=]/.test(query)) {
    const source = parseShareQuery(query);
    if (source) return source;
    throw new Error("That link has no puzzle in it");
  }
  return { kind: "puzzle", givens: parseGrid(trimmed) };
}

/**
 * Start a game on a given puzzle. Throws unless the puzzle has exactly one
 * solution. Its difficulty is the rater's verdict, or "hard" when it needs
 * techniques beyond the rater.
 */
export function gameFromPuzzle(givens: Grid): GameState {
  if (givens.length !== CELLS) throw new Error(`Expected ${CELLS} cells`);
  if (hasConflicts(givens)) throw new Error("The puzzle breaks the rules");
  const count = countSolutions(givens, 2);
  if (count === 0) throw new Error("The puzzle has no solution");
  if (count > 1) throw new Error("The puzzle has more than one solution");
  const solution = solve(givens)!;
  return {
    givens: [...givens],
    values: [...givens],
    solution,
    difficulty: ratePuzzle(givens).difficulty ?? "hard",
    seed: 0,
    notes: new Array<number>(CELLS).fill(0),
    elapsed: 0,
  };
}

/** Build a fresh game from a source. Throws if the puzzle is unusable. */
export function gameFromSource(source: PuzzleSource): GameState {
  return source.kind === "seed"
    ? newGame(source.difficulty, source.seed)
    : gameFromPuzzle(source.givens);
}

/**
 * Query string that reproduces this puzzle, e.g. `?p=53..7....6..` . It uses
 * the puzzle itself rather than the seed so links keep working even if the
 * generator changes.
 */
export function shareQuery(state: GameState): string {
  return `?p=${serializeGrid(state.givens)}`;
}

/** True when two games are on the same puzzle. */
export function samePuzzle(a: GameState, b: GameState): boolean {
  return a.givens.every((v, i) => v === b.givens[i]);
}
