import { gameFromGenerated, type GameState, newGame } from "./game";
import type { Puzzle } from "./generator";
import type { Difficulty } from "./generator";

/**
 * The daily puzzle: one puzzle per calendar day, generated from the date, so
 * everyone playing on the same day gets the same grid. Days are local
 * "YYYY-MM-DD" strings (the UI passes today's date in).
 */

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar day written as "YYYY-MM-DD". */
export function isDay(day: unknown): day is string {
  if (typeof day !== "string") return false;
  const m = DAY_RE.exec(day);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d
  );
}

function check(day: string): void {
  if (!isDay(day)) throw new Error(`Invalid day '${day}'`);
}

/** Generator seed for a day: FNV-1a hash of the date, never 0 (0 = custom). */
export function dailySeed(day: string): number {
  check(day);
  let h = 0x811c9dc5;
  for (const ch of `daily:${day}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h || 1;
}

/**
 * Difficulty by day of the week, getting harder towards the weekend:
 * Monday/Tuesday easy, Wednesday/Thursday medium, Friday/Saturday hard,
 * Sunday expert.
 */
const WEEKDAY_DIFFICULTY: readonly Difficulty[] = [
  "expert", // Sunday
  "easy",
  "easy",
  "medium",
  "medium",
  "hard",
  "hard", // Saturday
];

/** Day of the week, 0 = Sunday. */
export function weekday(day: string): number {
  check(day);
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function dailyDifficulty(day: string): Difficulty {
  return WEEKDAY_DIFFICULTY[weekday(day)]!;
}

/** A new game on the given day's puzzle (marked with `daily`). */
export function dailyGame(day: string): GameState {
  return { ...newGame(dailyDifficulty(day), dailySeed(day)), daily: day };
}

/** The daily puzzle for `day`, built from its already generated puzzle. */
export function dailyGameFrom(day: string, puzzle: Puzzle): GameState {
  return {
    ...gameFromGenerated(puzzle),
    daily: day,
  };
}

/** The day after (offset 1) or before (-1) `day`. */
export function addDays(day: string, offset: number): string {
  check(day);
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d + offset));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Solve time (seconds) of each daily puzzle solved, by day. */
export type DailyResults = Record<string, number>;

/**
 * Record a daily solve. Only the first solve of a day counts (replays don't
 * change it), so the result is returned unchanged if the day is done already.
 */
export function recordDaily(
  results: DailyResults,
  day: string,
  seconds: number,
): DailyResults {
  if (!isDay(day) || !Number.isFinite(seconds) || seconds < 0) return results;
  if (results[day] !== undefined) return results;
  return { ...results, [day]: Math.floor(seconds) };
}

/**
 * Days in a row with the daily puzzle solved, counting back from `today`. A
 * streak still counts while today's puzzle isn't done yet (it runs up to
 * yesterday), so it only breaks once a whole day is missed.
 */
export function dailyStreak(results: DailyResults, today: string): number {
  let day = results[today] !== undefined ? today : addDays(today, -1);
  let streak = 0;
  while (results[day] !== undefined) {
    streak++;
    day = addDays(day, -1);
  }
  return streak;
}

/** The longest run of consecutive days with the daily puzzle solved. */
export function longestStreak(results: DailyResults): number {
  let best = 0;
  for (const day of Object.keys(results)) {
    // Only count from the first day of each run.
    if (!isDay(day) || results[addDays(day, -1)] !== undefined) continue;
    let run = 0;
    for (let d = day; results[d] !== undefined; d = addDays(d, 1)) run++;
    best = Math.max(best, run);
  }
  return best;
}

export function serializeDaily(results: DailyResults): string {
  return JSON.stringify(results);
}

/** Parse saved daily results; bad entries are dropped, bad data gives {}. */
export function deserializeDaily(text: string | null): DailyResults {
  if (!text) return {};
  try {
    const data: unknown = JSON.parse(text);
    if (typeof data !== "object" || data === null || Array.isArray(data))
      return {};
    const out: DailyResults = {};
    for (const [day, t] of Object.entries(data as Record<string, unknown>)) {
      if (isDay(day) && typeof t === "number" && Number.isFinite(t) && t >= 0)
        out[day] = Math.floor(t);
    }
    return out;
  } catch {
    return {};
  }
}

/** One day in a month grid: solved days carry their time. */
export interface CalendarDay {
  day: string;
  date: number;
  seconds?: number;
}

/**
 * The weeks (Monday first) of a month "YYYY-MM": seven slots each, null
 * before the 1st and after the last day.
 */
export function calendarMonth(
  month: string,
  results: DailyResults,
): (CalendarDay | null)[][] {
  const first = `${month}-01`;
  check(first);
  const lead = (weekday(first) + 6) % 7;
  const weeks: (CalendarDay | null)[][] = [];
  let week: (CalendarDay | null)[] = Array(lead).fill(null);
  for (let d = first; d.startsWith(month); d = addDays(d, 1)) {
    week.push({ day: d, date: Number(d.slice(8)), seconds: results[d] });
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
  }
  if (week.length > 0) {
    while (week.length < 7) week.push(null);
    weeks.push(week);
  }
  return weeks;
}

/** The month "YYYY-MM" before (-1) or after (1) `month`. */
export function addMonths(month: string, offset: number): string {
  check(`${month}-01`);
  const [y, m] = month.split("-").map(Number) as [number, number];
  const date = new Date(Date.UTC(y, m - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}
