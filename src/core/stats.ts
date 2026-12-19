import { type Difficulty, DIFFICULTIES } from "./generator";
import type { Leaderboard } from "./leaderboard";
import { TECHNIQUE_DIFFICULTY, type Technique } from "./rater";

/** Running totals for one difficulty. */
export interface LevelStats {
  /** Number of puzzles solved. */
  solved: number;
  /** Sum of all solve times, in whole seconds. */
  total: number;
  /** Puzzles solved with hints. Not in `solved`/`total`, so averages stay honest. */
  hinted?: number;
  /** Solves by the hardest technique they needed (unhinted solves only). */
  techniques?: Partial<Record<Technique, number>>;
}

/** Solve count and total time per difficulty. Missing = never solved. */
export type SolveStats = Partial<Record<Difficulty, LevelStats>>;

function validCount(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0;
}

function validTime(t: unknown): t is number {
  return typeof t === "number" && Number.isFinite(t) && t >= 0;
}

/** Add one solve. Returns a new object, or the same one if `seconds` is invalid. */
export function recordStat(
  stats: SolveStats,
  difficulty: Difficulty,
  seconds: number,
  technique?: Technique | null,
): SolveStats {
  if (!validTime(seconds)) return stats;
  const prev = stats[difficulty] ?? { solved: 0, total: 0 };
  const techniques = technique
    ? {
        ...prev.techniques,
        [technique]: (prev.techniques?.[technique] ?? 0) + 1,
      }
    : prev.techniques;
  return {
    ...stats,
    [difficulty]: {
      ...prev,
      solved: prev.solved + 1,
      total: prev.total + Math.floor(seconds),
      ...(techniques ? { techniques } : {}),
    },
  };
}

/** Count one solve that used hints (no time kept). */
export function recordHintedStat(
  stats: SolveStats,
  difficulty: Difficulty,
): SolveStats {
  const prev = stats[difficulty] ?? { solved: 0, total: 0 };
  return {
    ...stats,
    [difficulty]: { ...prev, hinted: (prev.hinted ?? 0) + 1 },
  };
}

/** Average solve time in whole seconds (rounded), or null with no solves. */
export function averageTime(level: LevelStats | undefined): number | null {
  if (!level || level.solved === 0) return null;
  return Math.round(level.total / level.solved);
}

/**
 * Seed stats from a leaderboard, for players who solved puzzles before stats
 * were kept. Only the (up to 10) listed solves are known, so counts may be low.
 */
export function statsFromLeaderboard(board: Leaderboard): SolveStats {
  const stats: SolveStats = {};
  for (const d of DIFFICULTIES) {
    const list = board[d];
    if (!list || list.length === 0) continue;
    stats[d] = {
      solved: list.length,
      total: list.reduce((sum, e) => sum + e.seconds, 0),
    };
  }
  return stats;
}

export function serializeStats(stats: SolveStats): string {
  return JSON.stringify(stats);
}

/**
 * Parse saved stats; bad entries are dropped. Returns null when nothing was
 * saved or it isn't usable (so the caller can fall back to the leaderboard).
 */
export function deserializeStats(text: string | null): SolveStats | null {
  if (!text) return null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data))
    return null;
  const stats: SolveStats = {};
  for (const d of DIFFICULTIES) {
    const raw = (data as Record<string, unknown>)[d];
    if (typeof raw !== "object" || raw === null) continue;
    const { solved, total, hinted, techniques } = raw as Record<
      string,
      unknown
    >;
    const counts: Partial<Record<Technique, number>> = {};
    if (typeof techniques === "object" && techniques !== null) {
      for (const t of Object.keys(TECHNIQUE_DIFFICULTY) as Technique[]) {
        const n = (techniques as Record<string, unknown>)[t];
        if (validCount(n) && n > 0) counts[t] = n;
      }
    }
    const h = validCount(hinted) && hinted > 0 ? hinted : 0;
    if (validCount(solved) && validTime(total) && (solved > 0 || h > 0))
      stats[d] = {
        solved,
        total: Math.floor(total),
        ...(h > 0 ? { hinted: h } : {}),
        ...(Object.keys(counts).length > 0 ? { techniques: counts } : {}),
      };
  }
  return stats;
}
