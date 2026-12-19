import { CELLS } from "./board";
import { cleanName } from "./challenge";
import { addDays, isDay } from "./daily";
import { isPlayerId } from "./live";

/**
 * The global (online) daily leaderboard: request and response shapes shared
 * by the app and the score server (server/scores.ts), plus what the app
 * saves. Only the daily puzzle has an online board: everyone plays the same
 * grid that day, so the times are comparable.
 *
 * Routes on the live server's host (https instead of wss):
 * - POST /scores/<day>/ticket       -> Ticket (proof of when you started)
 * - POST /scores/<day>   Submission -> SubmitResult (or { error })
 * - GET  /scores/<day>?id=<id>      -> OnlineBoard (also for the last
 *                                       ONLINE_PAST_DAYS days)
 * - POST /scores/<day>/report Report -> { reported } (flag a name on a
 *                                       board the app can show)
 */

/** Entries returned by GET /scores/<day>. */
export const ONLINE_TOP = 50;
/** How many days back the 🌐 tab's arrows go (the server serves these). */
export const ONLINE_PAST_DAYS = 7;
/** Name shown for players who didn't give one. */
export const ANONYMOUS = "Anonymous";
/** Longest time accepted (a day; a daily solve is posted that day or the next). */
export const MAX_ONLINE_SECONDS = 2 * 24 * 60 * 60;

/** Signed by the server when a daily starts: `t` is its clock (ms). */
export interface Ticket {
  t: number;
  sig: string;
}

/** A daily solve posted to the online board. */
export interface Submission {
  /** This player's id (random, saved on the device). */
  id: string;
  name: string;
  seconds: number;
  /** The puzzle's givens, 81 digits (0 = blank). */
  puzzle: string;
  /** The solved board, 81 digits 1-9. */
  values: string;
  ticket: Ticket;
}

export interface SubmitResult {
  /** 1-based place on the day's board. */
  rank: number;
  /** Players on the day's board. */
  total: number;
}

export interface OnlineRow {
  name: string;
  seconds: number;
}

export interface OnlineBoard {
  /** The fastest ONLINE_TOP players, fastest first. */
  top: OnlineRow[];
  total: number;
  /** The asking player's place, if they are on the board. */
  you: { rank: number; seconds: number } | null;
}

/**
 * A player flagging a name on a day's board. The board doesn't show player
 * ids, so the row is named by what it shows (name and time); the server
 * finds the entry and counts one report per reporter `id`.
 */
export interface Report {
  /** The reporter's own player id. */
  id: string;
  name: string;
  seconds: number;
}

/** The name to post: the cleaned name box, or "Anonymous". */
export function onlineName(name: string): string {
  return cleanName(name) || ANONYMOUS;
}

/** The scores' HTTP base URL from the live server's WebSocket URL. */
export function scoresBase(liveServer: string): string {
  return liveServer.replace(/^ws(s?):\/\//, "http$1://").replace(/\/+$/, "");
}

/** The URL of a day's board on `base` (from scoresBase). */
export function scoresUrl(base: string, day: string, path = ""): string {
  return `${base}/scores/${day}${path}`;
}

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function isInt(x: unknown, min: number, max: number): x is number {
  return Number.isInteger(x) && (x as number) >= min && (x as number) <= max;
}

export function parseTicket(raw: unknown): Ticket | null {
  if (!isObject(raw)) return null;
  const { t, sig } = raw;
  if (!isInt(t, 0, Number.MAX_SAFE_INTEGER)) return null;
  if (typeof sig !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(sig))
    return null;
  return { t, sig };
}

const PUZZLE_RE = new RegExp(`^[0-9]{${CELLS}}$`);
const SOLVED_RE = new RegExp(`^[1-9]{${CELLS}}$`);

/** A clean submission, or null if `raw` isn't one. */
export function parseSubmission(raw: unknown): Submission | null {
  if (!isObject(raw)) return null;
  const { id, name, seconds, puzzle, values } = raw;
  const ticket = parseTicket(raw.ticket);
  if (!ticket || !isPlayerId(id)) return null;
  if (typeof name !== "string") return null;
  if (!isInt(seconds, 0, MAX_ONLINE_SECONDS)) return null;
  if (typeof puzzle !== "string" || !PUZZLE_RE.test(puzzle)) return null;
  if (typeof values !== "string" || !SOLVED_RE.test(values)) return null;
  return { id, name: onlineName(name), seconds, puzzle, values, ticket };
}

/**
 * A clean report, or null if `raw` isn't one. "Anonymous" rows have no name
 * to report.
 */
export function parseReport(raw: unknown): Report | null {
  if (!isObject(raw)) return null;
  const { id, name, seconds } = raw;
  if (!isPlayerId(id) || typeof name !== "string") return null;
  if (!isInt(seconds, 0, MAX_ONLINE_SECONDS)) return null;
  if (name !== cleanName(name) || onlineName(name) === ANONYMOUS) return null;
  return { id, name, seconds };
}

/** True for a row whose name can be reported (anything but "Anonymous"). */
export function reportable(name: string): boolean {
  return onlineName(name) !== ANONYMOUS;
}

export function parseSubmitResult(raw: unknown): SubmitResult | null {
  if (!isObject(raw)) return null;
  const { rank, total } = raw;
  if (!isInt(total, 1, Number.MAX_SAFE_INTEGER)) return null;
  if (!isInt(rank, 1, total)) return null;
  return { rank, total };
}

export function parseOnlineBoard(raw: unknown): OnlineBoard | null {
  if (!isObject(raw) || !Array.isArray(raw.top)) return null;
  const { total } = raw;
  if (!isInt(total, 0, Number.MAX_SAFE_INTEGER)) return null;
  const top: OnlineRow[] = [];
  for (const r of raw.top.slice(0, ONLINE_TOP)) {
    if (!isObject(r) || typeof r.name !== "string") return null;
    if (!isInt(r.seconds, 0, MAX_ONLINE_SECONDS)) return null;
    top.push({ name: onlineName(r.name), seconds: r.seconds });
  }
  let you: OnlineBoard["you"] = null;
  if (isObject(raw.you)) {
    const { rank, seconds } = raw.you;
    if (
      isInt(rank, 1, Number.MAX_SAFE_INTEGER) &&
      isInt(seconds, 0, MAX_ONLINE_SECONDS)
    )
      you = { rank, seconds };
  }
  return { top, total: Math.max(total, top.length), you };
}

/** What the app saves about the online board (under sudoku-steriods:online). */
export interface OnlineSettings {
  /** The player chose to post their daily times. Off until they do. */
  enabled: boolean;
  /** Random player id, made on first use ("" until then). */
  id: string;
  /** Start tickets by day (only the last few days are kept). */
  tickets: Record<string, Ticket>;
  /** A daily solve not posted yet (e.g. made offline), by day. */
  pending: { day: string; submission: Submission } | null;
  /**
   * Your place on each day's board, by day: saved when a post succeeds and
   * refreshed whenever that day's board is fetched, so past ranks show
   * without fetching every past board.
   */
  ranks: Record<string, SubmitResult>;
}

export function defaultOnline(): OnlineSettings {
  return { enabled: false, id: "", tickets: {}, pending: null, ranks: {} };
}

/** Saved ranks beyond this many (the oldest days) are dropped. */
export const KEEP_RANKS = 400;

/**
 * Settings with `day`'s place saved (the same object if nothing changed).
 * Only the newest KEEP_RANKS days are kept.
 */
export function recordRank(
  settings: OnlineSettings,
  day: string,
  result: SubmitResult,
): OnlineSettings {
  const old = settings.ranks[day];
  if (old && old.rank === result.rank && old.total === result.total)
    return settings;
  const ranks = { ...settings.ranks, [day]: { ...result } };
  const days = Object.keys(ranks).sort();
  for (const d of days.slice(0, Math.max(0, days.length - KEEP_RANKS)))
    delete ranks[d];
  return { ...settings, ranks };
}

/** Your best (lowest) saved place and its day; the latest day wins ties. */
export function bestRank(
  ranks: Record<string, SubmitResult>,
): (SubmitResult & { day: string }) | null {
  let best: (SubmitResult & { day: string }) | null = null;
  for (const day of Object.keys(ranks).sort()) {
    const r = ranks[day]!;
    if (!best || r.rank <= best.rank) best = { day, ...r };
  }
  return best;
}

/** Tickets older than this many days are dropped. */
const KEEP_DAYS = 3;

/** Settings without tickets for days long gone (relative to `today`). */
export function pruneTickets(
  settings: OnlineSettings,
  today: string,
): OnlineSettings {
  const oldest = addDays(today, -KEEP_DAYS);
  const tickets: Record<string, Ticket> = {};
  for (const [day, t] of Object.entries(settings.tickets))
    if (day >= oldest) tickets[day] = t;
  return { ...settings, tickets };
}

export function serializeOnline(settings: OnlineSettings): string {
  return JSON.stringify(settings);
}

/** Parse saved settings; anything bad falls back to the defaults. */
export function deserializeOnline(text: string | null): OnlineSettings {
  const out = defaultOnline();
  if (!text) return out;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return out;
  }
  if (!isObject(data)) return out;
  out.enabled = data.enabled === true;
  if (isPlayerId(data.id)) out.id = data.id;
  if (isObject(data.tickets)) {
    for (const [day, raw] of Object.entries(data.tickets)) {
      const t = parseTicket(raw);
      if (isDay(day) && t) out.tickets[day] = t;
    }
  }
  if (isObject(data.pending) && isDay(data.pending.day)) {
    const submission = parseSubmission(data.pending.submission);
    if (submission) out.pending = { day: data.pending.day, submission };
  }
  if (isObject(data.ranks)) {
    for (const [day, raw] of Object.entries(data.ranks)) {
      const r = parseSubmitResult(raw);
      if (isDay(day) && r) out.ranks[day] = r;
    }
  }
  return out;
}
