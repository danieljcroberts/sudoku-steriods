import { type Difficulty, DIFFICULTIES } from "./generator";
import type { BestTimes } from "./records";

/** One solve on the leaderboard. */
export interface LeaderboardEntry {
  /** Solve time in whole seconds. */
  seconds: number;
  /** Day of the solve, "YYYY-MM-DD". Missing for times carried over from best times. */
  date?: string;
  /** Generator seed of the puzzle (0 for shared/pasted puzzles). */
  seed?: number;
  /** True for shared or pasted puzzles. */
  custom?: boolean;
}

/** Fastest solves per difficulty, fastest first. */
export type Leaderboard = Partial<Record<Difficulty, LeaderboardEntry[]>>;

export const LEADERBOARD_SIZE = 10;

export interface AddResult {
  board: Leaderboard;
  /** 1-based place of the new entry, or null if it didn't make the board. */
  rank: number | null;
}

function validTime(t: unknown): t is number {
  return typeof t === "number" && Number.isFinite(t) && t >= 0;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A clean copy of `raw`, or null if it isn't a usable entry. */
function cleanEntry(raw: unknown): LeaderboardEntry | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!validTime(r.seconds)) return null;
  const entry: LeaderboardEntry = { seconds: Math.floor(r.seconds) };
  if (typeof r.date === "string" && DATE_RE.test(r.date)) entry.date = r.date;
  if (typeof r.seed === "number" && Number.isInteger(r.seed))
    entry.seed = r.seed;
  if (r.custom === true) entry.custom = true;
  return entry;
}

/**
 * Add a solve. Entries stay sorted fastest first; an equal time goes after the
 * existing ones. Returns the same board (and rank null) when the entry is
 * invalid or too slow for a full board.
 */
export function addEntry(
  board: Leaderboard,
  difficulty: Difficulty,
  entry: LeaderboardEntry,
  max = LEADERBOARD_SIZE,
): AddResult {
  const clean = cleanEntry(entry);
  if (!clean) return { board, rank: null };
  const list = board[difficulty] ?? [];
  let at = list.findIndex((e) => e.seconds > clean.seconds);
  if (at === -1) at = list.length;
  if (at >= max) return { board, rank: null };
  const next = [...list.slice(0, at), clean, ...list.slice(at)].slice(0, max);
  return { board: { ...board, [difficulty]: next }, rank: at + 1 };
}

/** Seed a leaderboard from older best times (one undated entry per level). */
export function leaderboardFromBestTimes(best: BestTimes): Leaderboard {
  const board: Leaderboard = {};
  for (const d of DIFFICULTIES) {
    const t = best[d];
    if (validTime(t)) board[d] = [{ seconds: Math.floor(t) }];
  }
  return board;
}

export function serializeLeaderboard(board: Leaderboard): string {
  return JSON.stringify(board);
}

/**
 * Parse a saved leaderboard: bad entries are dropped, lists are sorted and
 * trimmed. Returns null when nothing usable was saved (so the caller can fall
 * back, e.g. to `leaderboardFromBestTimes`).
 */
export function deserializeLeaderboard(
  text: string | null,
  max = LEADERBOARD_SIZE,
): Leaderboard | null {
  if (!text) return null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data))
    return null;
  const board: Leaderboard = {};
  for (const d of DIFFICULTIES) {
    const raw = (data as Record<string, unknown>)[d];
    if (!Array.isArray(raw)) continue;
    const list = raw
      .map(cleanEntry)
      .filter((e): e is LeaderboardEntry => e !== null)
      // Array.prototype.sort is stable, so ties keep their saved order.
      .sort((a, b) => a.seconds - b.seconds)
      .slice(0, max);
    if (list.length) board[d] = list;
  }
  return board;
}
