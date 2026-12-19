import { isDay } from "../src/core/daily";
import { isPlayerId } from "../src/core/live";
import { type ModerationData } from "./moderation";

/**
 * Players' reports of names on the online daily board, with no network or
 * storage code: the `Moderation` Durable Object (worker.ts) saves one
 * `ReportEntry` per reported player id (under "r:<id>") and the owner reads
 * them, most reported first, from GET /admin/reports, so only names others
 * flagged need checking.
 *
 * Each reporter (a player id) counts once per reported id, however often
 * they tap. Ids are made by the app, so a determined spammer can still
 * inflate a count: reports only point the owner at names, they never hide
 * anything by themselves.
 */
export interface ReportEntry {
  /** The name last reported (as posted, before any moderation). */
  name: string;
  /** Distinct reporter ids, oldest first (at most MAX_REPORTERS). */
  by: string[];
  /** Days the name was reported on, newest last (at most MAX_REPORT_DAYS). */
  days: string[];
  /** Server time (ms) of the latest report. */
  last: number;
}

/** Reporters remembered per id (later ones are no longer counted). */
export const MAX_REPORTERS = 100;
/** Days remembered per id. */
export const MAX_REPORT_DAYS = 10;

/** A saved entry, or null if missing or malformed. */
export function parseReportEntry(raw: unknown): ReportEntry | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.name !== "string" || typeof r.last !== "number") return null;
  if (!Array.isArray(r.by) || !Array.isArray(r.days)) return null;
  return {
    name: r.name,
    by: r.by.filter(isPlayerId).slice(0, MAX_REPORTERS),
    days: r.days.filter(isDay).slice(-MAX_REPORT_DAYS),
    last: r.last,
  };
}

/**
 * `entry` with one more report from `reporter` of `name` on `day`, or the
 * same object when that reporter already reported this id (or the list of
 * reporters is full) and nothing else changed.
 */
export function addReport(
  entry: ReportEntry | null,
  reporter: string,
  name: string,
  day: string,
  nowMs: number,
): ReportEntry {
  const old = entry ?? { name, by: [], days: [], last: nowMs };
  const known = old.by.includes(reporter) || old.by.length >= MAX_REPORTERS;
  if (entry && known && old.name === name && old.days.includes(day))
    return entry;
  return {
    name,
    by: known ? old.by : [...old.by, reporter],
    days: [...old.days.filter((d) => d !== day), day].slice(-MAX_REPORT_DAYS),
    last: nowMs,
  };
}

/** One reported id as the owner sees it in GET /admin/reports. */
export interface ReportSummary {
  id: string;
  name: string;
  /** How many different players reported it. */
  reports: number;
  days: string[];
  last: number;
  /** Already dealt with: the name is hidden / the id is banned. */
  hidden: boolean;
  banned: boolean;
}

/** Every reported id, most reported first (latest first on a tie). */
export function reportList(
  entries: Iterable<[string, ReportEntry]>,
  mod: ModerationData,
): ReportSummary[] {
  const hidden = new Set(mod.hidden);
  const banned = new Set(mod.banned);
  return [...entries]
    .map(([id, e]) => ({
      id,
      name: e.name,
      reports: e.by.length,
      days: e.days,
      last: e.last,
      hidden: hidden.has(id),
      banned: banned.has(id),
    }))
    .sort((a, b) => b.reports - a.reports || b.last - a.last);
}

/** The ids in the owner's `{ clear: [...] }` (POST /admin/reports), or null. */
export function parseClear(raw: unknown): string[] | null {
  if (typeof raw !== "object" || raw === null) return null;
  const clear = (raw as Record<string, unknown>).clear;
  if (!Array.isArray(clear) || !clear.every(isPlayerId)) return null;
  return clear;
}
