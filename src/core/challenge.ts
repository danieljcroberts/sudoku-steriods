import { CELLS, type Grid, parseGrid, serializeGrid } from "./board";
import type { GameState } from "./game";

/**
 * A friend's challenge on a puzzle, carried in a link (`&vs=272&by=Dan`).
 * `time` is their solve time in seconds; without it the link is a plain race.
 * Times are trusted: anyone could edit the URL, which is fine between friends.
 */
export interface Challenge {
  time?: number;
  name?: string;
  /**
   * How many cells they had right when they sent the link (`&f=41`), so the
   * friend can see who is ahead before the sender has finished.
   */
  filled?: number;
}

/** Someone's board part-way through (co-op "pass the board"). */
export interface Progress {
  values: Grid;
  notes: number[];
  elapsed: number;
}

export type Outcome = "won" | "lost" | "tie";

/** Longest name kept from a link or the name box. */
export const NAME_MAX = 20;
/** Largest time accepted from a link (about 115 days). */
const MAX_SECONDS = 9_999_999;
const NOTE_BITS = 9;
const NOTES_LENGTH = Math.ceil((CELLS * NOTE_BITS) / 6);
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Trim, collapse whitespace, drop control characters and cap the length. */
export function cleanName(name: string): string {
  return name
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX)
    .trim();
}

function parseSeconds(text: string, what: string): number {
  const t = text.trim();
  if (!/^\d{1,7}$/.test(t) || Number(t) > MAX_SECONDS) {
    throw new Error(`Invalid ${what} '${text}'`);
  }
  return Number(t);
}

function isFilled(n: unknown): n is number {
  return Number.isInteger(n) && (n as number) >= 0 && (n as number) <= CELLS;
}

/**
 * Read `vs` (seconds), `by` (name) and `f` (cells right). Null when none is
 * there.
 */
export function parseChallenge(params: URLSearchParams): Challenge | null {
  const vs = params.get("vs");
  const by = params.get("by");
  const f = params.get("f");
  if (vs === null && by === null && f === null) return null;
  const challenge: Challenge = {};
  if (vs !== null && vs.trim() !== "") {
    challenge.time = parseSeconds(vs, "time");
  }
  const name = cleanName(by ?? "");
  if (name) challenge.name = name;
  if (f !== null && f.trim() !== "") {
    const filled = /^\d{1,2}$/.test(f.trim()) ? Number(f) : NaN;
    if (!isFilled(filled)) throw new Error(`Invalid cell count '${f}'`);
    challenge.filled = filled;
  }
  return Object.keys(challenge).length === 0 ? null : challenge;
}

/** Query params for a challenge (empty when there is nothing to send). */
export function challengeParams(challenge: Challenge): string {
  let out = "";
  if (challenge.time !== undefined) out += `&vs=${Math.floor(challenge.time)}`;
  const name = cleanName(challenge.name ?? "");
  if (name) out += `&by=${encodeURIComponent(name)}`;
  if (challenge.filled !== undefined && isFilled(challenge.filled))
    out += `&f=${challenge.filled}`;
  return out;
}

/** Pack 81 note bitmasks (digits 1-9) into 122 URL-safe characters. */
export function encodeNotes(notes: number[]): string {
  let bits = "";
  for (let i = 0; i < CELLS; i++) {
    bits += (((notes[i] ?? 0) >> 1) & 0x1ff)
      .toString(2)
      .padStart(NOTE_BITS, "0");
  }
  bits = bits.padEnd(NOTES_LENGTH * 6, "0");
  let out = "";
  for (let i = 0; i < bits.length; i += 6) {
    out += B64[parseInt(bits.slice(i, i + 6), 2)];
  }
  return out;
}

export function decodeNotes(text: string): number[] {
  const t = text.trim();
  if (t.length !== NOTES_LENGTH) throw new Error("Invalid notes in the link");
  let bits = "";
  for (const ch of t) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error("Invalid notes in the link");
    bits += v.toString(2).padStart(6, "0");
  }
  const notes: number[] = [];
  for (let i = 0; i < CELLS; i++) {
    notes.push(
      parseInt(bits.slice(i * NOTE_BITS, (i + 1) * NOTE_BITS), 2) << 1,
    );
  }
  return notes;
}

/** Read `v` (board), `n` (notes) and `t` (seconds). Null without `v`. */
export function parseProgress(params: URLSearchParams): Progress | null {
  const v = params.get("v");
  if (v === null) return null;
  const n = params.get("n");
  const t = params.get("t");
  return {
    values: parseGrid(v),
    notes: n ? decodeNotes(n) : new Array<number>(CELLS).fill(0),
    elapsed: t ? parseSeconds(t, "time") : 0,
  };
}

/** Query params that carry this game's board, notes and time. */
export function progressParams(state: GameState): string {
  let out = `&v=${serializeGrid(state.values).replace(/\./g, "0")}`;
  if (state.notes.some((n) => n !== 0)) out += `&n=${encodeNotes(state.notes)}`;
  if (state.elapsed > 0) out += `&t=${Math.floor(state.elapsed)}`;
  return out;
}

/**
 * Continue `game` from shared progress. Throws when the board doesn't belong
 * to this puzzle. Notes on filled cells are dropped.
 */
export function applyProgress(game: GameState, progress: Progress): GameState {
  const values = [...progress.values];
  for (let i = 0; i < CELLS; i++) {
    if (game.givens[i] !== 0 && values[i] !== game.givens[i]) {
      throw new Error("The progress doesn't match the puzzle");
    }
  }
  const notes = progress.notes.map((n, i) => (values[i] === 0 ? n : 0));
  return { ...game, values, notes, elapsed: progress.elapsed };
}

/** True when two games have the same entries and notes. */
export function sameProgress(a: GameState, b: GameState): boolean {
  return (
    a.values.every((v, i) => v === b.values[i]) &&
    a.notes.every((n, i) => n === b.notes[i])
  );
}

/** How my time compares with theirs; `margin` is in seconds. */
export function compareTimes(
  mine: number,
  theirs: number,
): { outcome: Outcome; margin: number } {
  const m = Math.floor(mine);
  const t = Math.floor(theirs);
  return {
    outcome: m < t ? "won" : m > t ? "lost" : "tie",
    margin: Math.abs(m - t),
  };
}

/** A challenge from a saved game, or undefined when it is missing or bad. */
export function validChallenge(data: unknown): Challenge | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { time, name, filled } = data as Record<string, unknown>;
  const out: Challenge = {};
  if (
    typeof time === "number" &&
    Number.isInteger(time) &&
    time >= 0 &&
    time <= MAX_SECONDS
  ) {
    out.time = time;
  }
  if (typeof name === "string" && cleanName(name)) out.name = cleanName(name);
  if (isFilled(filled)) out.filled = filled;
  return Object.keys(out).length === 0 ? undefined : out;
}
