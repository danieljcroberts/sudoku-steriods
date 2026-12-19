import { parseGrid } from "../src/core/board";
import { addDays } from "../src/core/daily";
import {
  type OnlineBoard,
  ONLINE_PAST_DAYS,
  ONLINE_TOP,
  parseSubmission,
  type Report,
  type SubmitResult,
  type Ticket,
} from "../src/core/online-scores";
import { isSolved } from "../src/core/validate";
import { type ModerationData, NO_MODERATION, shownName } from "./moderation";

/**
 * One day's online board, with no network or storage code: the Worker
 * (worker.ts) keeps one per day in a Durable Object and saves what changes.
 *
 * Anti-cheat (cheap enough for the free plan's CPU limit). A submission is
 * rejected when:
 * - its start ticket isn't one this day signed (HMAC with the day's own
 *   random key), or is older than TICKET_MAX_AGE_MS;
 * - its time is longer than the real time since the ticket allows (plus
 *   SLACK_SECONDS), so a claimed time must really have passed;
 * - its board isn't a solved sudoku keeping the puzzle's givens;
 * - its time is under MIN_SECONDS_PER_CELL per empty cell;
 * - the player has sent more than MAX_TRIES submissions.
 * The server can't rebuild the day's puzzle (too slow for the CPU limit), so
 * the board lists the puzzle most players posted; entries for any other
 * puzzle are kept but not shown.
 * The worker also refuses days that aren't today or yesterday somewhere
 * (`dayInRange`); past boards stay readable for ONLINE_PAST_DAYS more days
 * (`dayViewable`).
 */

export const SLACK_SECONDS = 15;
export const TICKET_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
export const MIN_SECONDS_PER_CELL = 1;
export const MAX_TRIES = 20;
/** Most players kept per day (to bound storage). */
export const MAX_PLAYERS = 10_000;

const HOUR = 60 * 60 * 1000;

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * True when `day` is today or yesterday in some timezone (UTC-12 to UTC+14):
 * the daily can be started that day and finished just after midnight.
 */
export function dayInRange(day: string, nowMs: number): boolean {
  const earliest = addDays(utcDay(nowMs - 12 * HOUR), -1);
  const latest = utcDay(nowMs + 14 * HOUR);
  return day >= earliest && day <= latest;
}

/** A day whose board may be read (GET): open days and the last few closed ones. */
export function dayViewable(day: string, nowMs: number): boolean {
  const earliest = addDays(utcDay(nowMs - 12 * HOUR), -1 - ONLINE_PAST_DAYS);
  const latest = utcDay(nowMs + 14 * HOUR);
  return day >= earliest && day <= latest;
}

export interface ScoreEntry {
  name: string;
  seconds: number;
  /** Server time (ms) of the submission that set this time. */
  at: number;
  /** Givens of the puzzle solved, 81 digits. */
  puzzle: string;
}

/** What a day saves: its ticket key and one entry per player id. */
export interface DayData {
  key: string;
  entries: Record<string, ScoreEntry>;
}

export type SubmitOutcome =
  | { ok: true; result: SubmitResult; changed: boolean }
  | { ok: false; status: number; error: string };

/** A new random key for signing a day's tickets. */
export function newKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function faster(a: ScoreEntry, b: ScoreEntry): number {
  return a.seconds - b.seconds || a.at - b.at;
}

export class ScoreDay {
  /** Submissions per player id since this object was loaded. */
  private tries = new Map<string, number>();
  private hmac: Promise<CryptoKey> | null = null;

  constructor(
    readonly day: string,
    readonly data: DayData,
  ) {}

  private async sign(t: number): Promise<string> {
    this.hmac ??= crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(this.data.key),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sig = await crypto.subtle.sign(
      "HMAC",
      await this.hmac,
      new TextEncoder().encode(`${this.day}:${t}`),
    );
    return base64url(new Uint8Array(sig));
  }

  /** A start ticket: proof of when the player began the day's puzzle. */
  async ticket(nowMs: number): Promise<Ticket> {
    return { t: nowMs, sig: await this.sign(nowMs) };
  }

  /**
   * Checks and saves a solve. Banned ids (`mod`) are saved like anyone's
   * (so unbanning brings them back) but never counted on the board.
   */
  async submit(
    raw: unknown,
    nowMs: number,
    mod: ModerationData = NO_MODERATION,
  ): Promise<SubmitOutcome> {
    const no = (error: string, status = 400): SubmitOutcome => ({
      ok: false,
      status,
      error,
    });
    const sub = parseSubmission(raw);
    if (!sub) return no("Bad submission");
    const tries = (this.tries.get(sub.id) ?? 0) + 1;
    this.tries.set(sub.id, tries);
    if (tries > MAX_TRIES) return no("Too many submissions", 429);
    const { t, sig } = sub.ticket;
    if (
      t > nowMs ||
      nowMs - t > TICKET_MAX_AGE_MS ||
      sig !== (await this.sign(t))
    )
      return no("Bad ticket", 403);
    if (sub.seconds > (nowMs - t) / 1000 + SLACK_SECONDS)
      return no("Time longer than the ticket allows", 403);
    const puzzle = parseGrid(sub.puzzle);
    const values = parseGrid(sub.values);
    if (!isSolved(values) || puzzle.some((g, i) => g !== 0 && g !== values[i]))
      return no("Not a solution of the puzzle");
    const empty = puzzle.filter((g) => g === 0).length;
    if (sub.seconds < empty * MIN_SECONDS_PER_CELL)
      return no("Too fast to be true", 403);

    const old = this.data.entries[sub.id];
    let changed = false;
    if (!old && Object.keys(this.data.entries).length >= MAX_PLAYERS)
      return no("The board is full", 503);
    if (!old || sub.seconds < old.seconds || old.puzzle !== sub.puzzle) {
      this.data.entries[sub.id] = {
        name: sub.name,
        seconds: sub.seconds,
        at: nowMs,
        puzzle: sub.puzzle,
      };
      changed = true;
    } else if (old.name !== sub.name) {
      this.data.entries[sub.id] = { ...old, name: sub.name };
      changed = true;
    }
    const board = this.ranked(mod);
    const at = board.findIndex(([id]) => id === sub.id);
    // Not on the shown board (a different puzzle): place it as if it were.
    const rank =
      at >= 0
        ? at + 1
        : board.filter(([, e]) => e.seconds <= sub.seconds).length + 1;
    return {
      ok: true,
      result: { rank, total: Math.max(board.length, rank) },
      changed,
    };
  }

  /** Forget a player's entry (their own request). True if there was one. */
  remove(id: string): boolean {
    if (!(id in this.data.entries)) return false;
    delete this.data.entries[id];
    return true;
  }

  /** Entries not left out by a ban. */
  private counted(mod: ModerationData): [string, ScoreEntry][] {
    const all = Object.entries(this.data.entries);
    if (mod.banned.length === 0) return all;
    const banned = new Set(mod.banned);
    return all.filter(([id]) => !banned.has(id));
  }

  /**
   * The puzzle most players posted (earliest first on a tie), not counting
   * banned ids.
   */
  private puzzle(mod: ModerationData): string | null {
    const count = new Map<string, { n: number; at: number }>();
    for (const [, e] of this.counted(mod)) {
      const c = count.get(e.puzzle);
      if (c) {
        c.n++;
        c.at = Math.min(c.at, e.at);
      } else count.set(e.puzzle, { n: 1, at: e.at });
    }
    let best: string | null = null;
    let bestC = { n: 0, at: Infinity };
    for (const [p, c] of count) {
      if (c.n > bestC.n || (c.n === bestC.n && c.at < bestC.at)) {
        best = p;
        bestC = c;
      }
    }
    return best;
  }

  /**
   * Entries on the shown board, fastest first (earlier on a tie), without
   * banned ids.
   */
  private ranked(mod: ModerationData): [string, ScoreEntry][] {
    const puzzle = this.puzzle(mod);
    return this.counted(mod)
      .filter(([, e]) => e.puzzle === puzzle)
      .sort(([, a], [, b]) => faster(a, b));
  }

  /**
   * The top of the board and, if `id` is on it, that player's place. Names
   * that `mod` hides or filters are shown as "Anonymous"; ids it bans are
   * left out (a banned player gets `you: null`).
   */
  board(id: string | null, mod: ModerationData = NO_MODERATION): OnlineBoard {
    const board = this.ranked(mod);
    const at = id === null ? -1 : board.findIndex(([pid]) => pid === id);
    return {
      top: board.slice(0, ONLINE_TOP).map(([pid, e]) => ({
        name: shownName(pid, e.name, mod),
        seconds: e.seconds,
      })),
      total: board.length,
      you: at < 0 ? null : { rank: at + 1, seconds: board[at]![1].seconds },
    };
  }

  /**
   * The entries a report points at: rows of the shown top ONLINE_TOP whose
   * shown name and time match (normally one; never the reporter's own), with
   * the name as posted.
   */
  reported(
    report: Report,
    mod: ModerationData = NO_MODERATION,
  ): { id: string; name: string }[] {
    return this.ranked(mod)
      .slice(0, ONLINE_TOP)
      .filter(
        ([id, e]) =>
          id !== report.id &&
          e.seconds === report.seconds &&
          shownName(id, e.name, mod) === report.name,
      )
      .map(([id, e]) => ({ id, name: e.name }));
  }

  /**
   * Every entry with its player id, fastest first, for the owner (GET
   * /admin/scores/<day>): `shown` is false for entries of another puzzle
   * and for banned ids (`banned`), `name` is what was posted and `public`
   * what the board shows.
   */
  entries(mod: ModerationData = NO_MODERATION): AdminEntry[] {
    const puzzle = this.puzzle(mod);
    const banned = new Set(mod.banned);
    return Object.entries(this.data.entries)
      .sort(([, a], [, b]) => faster(a, b))
      .map(([id, e]) => ({
        id,
        name: e.name,
        public: shownName(id, e.name, mod),
        seconds: e.seconds,
        at: e.at,
        shown: e.puzzle === puzzle && !banned.has(id),
        banned: banned.has(id),
      }));
  }
}

/** One entry as the owner sees it in GET /admin/scores/<day>. */
export interface AdminEntry {
  id: string;
  name: string;
  public: string;
  seconds: number;
  at: number;
  shown: boolean;
  banned: boolean;
}
