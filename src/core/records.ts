import { type Difficulty, DIFFICULTIES } from "./generator";

/** Fastest solve, in seconds, per difficulty. Missing = never solved. */
export type BestTimes = Partial<Record<Difficulty, number>>;

export interface RecordResult {
  best: BestTimes;
  /** True when `seconds` beat (or set the first) best time for the level. */
  isNewBest: boolean;
  /** The best time before this solve, if there was one. */
  previous?: number;
}

function validTime(t: unknown): t is number {
  return typeof t === "number" && Number.isFinite(t) && t >= 0;
}

/**
 * Record a solve. Returns the updated best times (a new object when the time
 * is a new best, otherwise the same object).
 */
export function recordTime(
  best: BestTimes,
  difficulty: Difficulty,
  seconds: number,
): RecordResult {
  const previous = best[difficulty];
  if (!validTime(seconds) || (previous !== undefined && seconds >= previous)) {
    return { best, isNewBest: false, previous };
  }
  return {
    best: { ...best, [difficulty]: Math.floor(seconds) },
    isNewBest: true,
    previous,
  };
}

export function serializeBestTimes(best: BestTimes): string {
  return JSON.stringify(best);
}

/** Parse saved best times; bad or missing entries are dropped. */
export function deserializeBestTimes(text: string | null): BestTimes {
  if (!text) return {};
  try {
    const data: unknown = JSON.parse(text);
    if (typeof data !== "object" || data === null) return {};
    const out: BestTimes = {};
    for (const d of DIFFICULTIES) {
      const t = (data as Record<string, unknown>)[d];
      if (validTime(t)) out[d] = Math.floor(t);
    }
    return out;
  } catch {
    return {};
  }
}
