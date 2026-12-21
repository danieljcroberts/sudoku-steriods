import { CELLS, parseGrid, serializeGrid } from "./board";
import { cleanName, decodeNotes, encodeNotes } from "./challenge";
import type { GameState } from "./game";
import { type Difficulty, DIFFICULTIES } from "./generator";

/**
 * Live play over a small relay server (see server/). This file is the pure
 * part: message types, encoding and validation, and the game rules for live
 * races and live co-op. No network code here.
 *
 * - Race: everyone solves the same puzzle on their own board and sends only
 *   how many cells they have right (`progress`), never the digits.
 * - Co-op: everyone plays one shared board. Each change is sent as the new
 *   content of one cell (`move`); the later move wins.
 */
export type LiveMode = "race" | "coop";

/**
 * The live protocol's version. Bump it only for a change old code can't
 * follow (a new message it would misread, a field it would reject): the site,
 * installed apps and the relay update separately, so for a while old and new
 * code meet. `setup`, `hello` and the server's `welcome` carry it as `v`;
 * messages without one come from code older than the field: version 1.
 */
export const PROTOCOL_VERSION = 1;
const MAX_VERSION = 999;

/** The protocol version a message was sent with (1 when it has none). */
export function versionOf(m: { v?: number }): number {
  return m.v ?? 1;
}

/**
 * How another player's (or the server's) version compares with ours: "newer"
 * means this app needs updating, "older" that theirs does, null that they
 * can play together.
 */
export function versionGap(
  theirs: number,
  ours = PROTOCOL_VERSION,
): "newer" | "older" | null {
  return theirs > ours ? "newer" : theirs < ours ? "older" : null;
}
export const LIVE_MODES: LiveMode[] = ["race", "coop"];

/** First message in a room: the puzzle (and, for co-op, the board so far). */
export interface SetupMessage {
  type: "setup";
  mode: LiveMode;
  /** The givens, 81 digits with 0 for blanks. */
  puzzle: string;
  /**
   * The level, as old apps know it: a level added later is sent as the
   * nearest older one (see WIRE_DIFFICULTY) and the real one goes in `level`.
   */
  difficulty: Difficulty;
  /** The real level when `difficulty` stands in for it. */
  level?: Difficulty;
  seed: number;
  /** Co-op only: the host's board and notes when the room was made. */
  values?: string;
  notes?: string;
  /** Protocol version of the host's app (see PROTOCOL_VERSION). */
  v?: number;
}

/** Who someone is. */
export interface HelloMessage {
  type: "hello";
  name: string;
  /** Protocol version of this player's app. */
  v?: number;
}

/** Race: how far someone is. `solved` is their time once they finish. */
export interface ProgressMessage {
  type: "progress";
  filled: number;
  solved?: number;
  /** Optional: they stopped the race (old clients ignore it). */
  gaveUp?: boolean;
}

/** Co-op: the new content of one cell. */
export interface MoveMessage {
  type: "move";
  cell: number;
  value: number;
  notes: number;
}

/** Co-op: the cell someone has selected (-1 for none). */
export interface CursorMessage {
  type: "cursor";
  cell: number;
}

/** What a player sends. */
export type ClientMessage =
  SetupMessage | HelloMessage | ProgressMessage | MoveMessage | CursorMessage;

/** A player's message as the server relays it: with the sender and a number. */
export type RelayedMessage = ClientMessage & { from: string; seq: number };

/** What the server sends. */
export type ServerMessage =
  | RelayedMessage
  /** On connecting: everything needed to catch up, oldest first. */
  | {
      type: "welcome";
      log: RelayedMessage[];
      online: string[];
      /** The server's protocol version (missing from older servers). */
      v?: number;
    }
  | { type: "joined"; from: string }
  | { type: "left"; from: string };

/** Longest message accepted, in characters. */
export const MAX_MESSAGE = 2048;

/**
 * Heartbeat: clients send the plain text PING every PING_INTERVAL_MS and the
 * relay answers that socket alone with PONG. They aren't JSON, so code from
 * before the heartbeat drops them (no version bump): a client only starts
 * timing out pongs once the relay has answered one, and the relay only
 * watches sockets that have pinged.
 */
export const PING = "ping";
export const PONG = "pong";
export const PING_INTERVAL_MS = 10_000;
/** No reply (pong or anything else) this long after a ping: the link is dead. */
export const PONG_TIMEOUT_MS = 5_000;
/** The relay drops a pinging socket that has sent nothing for this long. */
export const STALE_MS = 3 * PING_INTERVAL_MS;
/** Letters used in room codes (no I or O, which look like 1 and 0). */
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export const CODE_LENGTH = 4;
const CODE_PATTERN = new RegExp(`^[${CODE_LETTERS}]{${CODE_LENGTH}}$`);
const ID_PATTERN = /^[a-z0-9]{4,16}$/;
const NOTE_MASK = 0b11_1111_1110;
const MAX_SECONDS = 9_999_999;

/** A new room code like "KXQB", from a random source in [0, 1). */
export function newRoomCode(random: () => number): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_LETTERS[Math.floor(random() * CODE_LETTERS.length)];
  }
  return code;
}

/**
 * Read a room code typed by a player or found in a link (`?room=KXQB`).
 * Case and spaces don't matter. Null when it isn't a valid code.
 */
export function parseRoomCode(text: string): string | null {
  let t = text.trim();
  const m = /[?&]room=([^&#]*)/.exec(t);
  if (m) t = decodeURIComponent(m[1]!);
  t = t.replace(/\s+/g, "").toUpperCase();
  return CODE_PATTERN.test(t) ? t : null;
}

/**
 * The room a rematch moves to: worked out from the old code, so everyone in
 * a race finds the same new room without swapping codes again (and with no
 * extra message to the server). Never the same code as `code`.
 */
export function nextRoomCode(code: string, salt = "rematch"): string {
  // FNV-1a over the code, then one letter per step of the hash.
  let h = 0x811c9dc5;
  for (const ch of `${salt}:${code}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  let next = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    next += CODE_LETTERS[h % CODE_LETTERS.length];
    h = Math.floor(h / CODE_LETTERS.length);
    h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0 || 1;
  }
  return next === code ? nextRoomCode(code, `${salt}+`) : next;
}

/** A random id for this player in a room, like "k3x9q2ma". */
export function newPlayerId(random: () => number): string {
  let id = "";
  for (let i = 0; i < 8; i++) id += Math.floor(random() * 36).toString(36);
  return id;
}

export function isPlayerId(id: unknown): id is string {
  return typeof id === "string" && ID_PATTERN.test(id);
}

function isInt(x: unknown, min: number, max: number): x is number {
  return Number.isInteger(x) && (x as number) >= min && (x as number) <= max;
}

function isDigits(x: unknown, length: number): x is string {
  return typeof x === "string" && new RegExp(`^[0-9]{${length}}$`).test(x);
}

/**
 * Check a message a player sent and return a clean copy (unknown fields
 * dropped), or null when it isn't valid.
 */
export function parseClientMessage(data: unknown): ClientMessage | null {
  if (typeof data !== "object" || data === null) return null;
  const m = data as Record<string, unknown>;
  switch (m.type) {
    case "setup": {
      if (
        !LIVE_MODES.includes(m.mode as LiveMode) ||
        !isDigits(m.puzzle, CELLS) ||
        !DIFFICULTIES.includes(m.difficulty as Difficulty) ||
        !isInt(m.seed, 0, 0xffffffff)
      )
        return null;
      const out: SetupMessage = {
        type: "setup",
        mode: m.mode as LiveMode,
        puzzle: m.puzzle,
        difficulty: m.difficulty as Difficulty,
        seed: m.seed,
      };
      if (m.level !== undefined) {
        if (!DIFFICULTIES.includes(m.level as Difficulty)) return null;
        out.level = m.level as Difficulty;
      }
      if (m.values !== undefined) {
        if (!isDigits(m.values, CELLS)) return null;
        out.values = m.values;
      }
      if (m.notes !== undefined) {
        if (typeof m.notes !== "string") return null;
        try {
          decodeNotes(m.notes);
        } catch {
          return null;
        }
        out.notes = m.notes;
      }
      if (m.v !== undefined) {
        if (!isInt(m.v, 1, MAX_VERSION)) return null;
        out.v = m.v;
      }
      return out;
    }
    case "hello": {
      if (typeof m.name !== "string") return null;
      const out: HelloMessage = { type: "hello", name: cleanName(m.name) };
      if (m.v !== undefined) {
        if (!isInt(m.v, 1, MAX_VERSION)) return null;
        out.v = m.v;
      }
      return out;
    }
    case "progress": {
      if (!isInt(m.filled, 0, CELLS)) return null;
      const out: ProgressMessage = { type: "progress", filled: m.filled };
      if (m.solved !== undefined) {
        if (!isInt(m.solved, 0, MAX_SECONDS)) return null;
        out.solved = m.solved;
      }
      if (m.gaveUp !== undefined) {
        if (typeof m.gaveUp !== "boolean") return null;
        if (m.gaveUp) out.gaveUp = true;
      }
      return out;
    }
    case "move":
      return isInt(m.cell, 0, CELLS - 1) &&
        isInt(m.value, 0, 9) &&
        isInt(m.notes, 0, NOTE_MASK) &&
        (m.notes & ~NOTE_MASK) === 0 &&
        // A cell with a digit has no notes.
        (m.value === 0 || m.notes === 0)
        ? { type: "move", cell: m.cell, value: m.value, notes: m.notes }
        : null;
    case "cursor":
      return isInt(m.cell, -1, CELLS - 1)
        ? { type: "cursor", cell: m.cell }
        : null;
    default:
      return null;
  }
}

function parseRelayed(data: unknown): RelayedMessage | null {
  const msg = parseClientMessage(data);
  if (!msg) return null;
  const { from, seq } = data as Record<string, unknown>;
  if (!isPlayerId(from) || !isInt(seq, 0, Number.MAX_SAFE_INTEGER)) return null;
  return { ...msg, from, seq };
}

/** Parse a message from the server. Null when it is malformed. */
export function parseServerMessage(text: string): ServerMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const m = data as Record<string, unknown>;
  if (m.type === "welcome") {
    if (!Array.isArray(m.log) || !Array.isArray(m.online)) return null;
    const log: RelayedMessage[] = [];
    for (const entry of m.log) {
      const parsed = parseRelayed(entry);
      if (parsed) log.push(parsed);
    }
    return {
      type: "welcome",
      log,
      online: m.online.filter(isPlayerId),
      ...(isInt(m.v, 1, MAX_VERSION) ? { v: m.v } : {}),
    };
  }
  if (m.type === "joined" || m.type === "left") {
    return isPlayerId(m.from) ? { type: m.type, from: m.from } : null;
  }
  return parseRelayed(m);
}

/**
 * Levels newer than the live protocol, sent as an older level so that old
 * relays and apps (which drop setups with a level they don't know) still
 * play; new apps read the real one from `level`.
 */
export const WIRE_DIFFICULTY: Partial<Record<Difficulty, Difficulty>> = {
  fiendish: "extreme",
};

/** The setup message that opens a room on this game. */
export function setupMessage(mode: LiveMode, state: GameState): SetupMessage {
  const out: SetupMessage = {
    type: "setup",
    mode,
    puzzle: digits(state.givens),
    difficulty: WIRE_DIFFICULTY[state.difficulty] ?? state.difficulty,
    seed: state.seed,
    v: PROTOCOL_VERSION,
  };
  if (WIRE_DIFFICULTY[state.difficulty]) out.level = state.difficulty;
  if (mode === "coop") {
    out.values = digits(state.values);
    if (state.notes.some((n) => n !== 0)) out.notes = encodeNotes(state.notes);
  }
  return out;
}

function digits(grid: number[]): string {
  return serializeGrid(grid).replace(/\./g, "0");
}

/**
 * The game a room starts from: the puzzle, plus the shared board for co-op.
 * `base` is the game made from `setup.puzzle` (its solution and so on).
 * Throws when the setup's board doesn't fit the puzzle.
 */
export function gameFromSetup(base: GameState, setup: SetupMessage): GameState {
  const game: GameState = {
    ...base,
    values: [...base.givens],
    notes: new Array<number>(CELLS).fill(0),
    difficulty: setup.level ?? setup.difficulty,
    seed: setup.seed,
    elapsed: 0,
  };
  delete game.challenge;
  if (setup.mode !== "coop") return game;
  const values = setup.values ? parseGrid(setup.values) : game.values;
  for (let i = 0; i < CELLS; i++) {
    if (game.givens[i] !== 0 && values[i] !== game.givens[i])
      throw new Error("The shared board doesn't match the puzzle");
  }
  const notes = setup.notes ? decodeNotes(setup.notes) : game.notes;
  return {
    ...game,
    values,
    notes: notes.map((n, i) => (values[i] === 0 ? n : 0)),
  };
}

/** Cells holding the right digit, givens included (81 when solved). */
export function filledCount(state: GameState): number {
  let n = 0;
  for (let i = 0; i < CELLS; i++) {
    if (state.values[i] !== 0 && state.values[i] === state.solution[i]) n++;
  }
  return n;
}

/** Co-op: the moves that turn board `a` into board `b`. */
export function diffMoves(a: GameState, b: GameState): MoveMessage[] {
  const moves: MoveMessage[] = [];
  for (let i = 0; i < CELLS; i++) {
    if (b.givens[i] !== 0) continue;
    if (a.values[i] !== b.values[i] || a.notes[i] !== b.notes[i]) {
      moves.push({
        type: "move",
        cell: i,
        value: b.values[i]!,
        notes: b.values[i] === 0 ? b.notes[i]! : 0,
      });
    }
  }
  return moves;
}

/**
 * Co-op: apply someone's move. Returns the same object when nothing changes
 * (or the cell is a given).
 */
export function applyMove(state: GameState, move: MoveMessage): GameState {
  const i = move.cell;
  if (i < 0 || i >= CELLS || state.givens[i] !== 0) return state;
  const notes = move.value === 0 ? move.notes : 0;
  if (state.values[i] === move.value && state.notes[i] === notes) return state;
  const values = [...state.values];
  values[i] = move.value;
  const allNotes = [...state.notes];
  allNotes[i] = notes;
  return { ...state, values, notes: allNotes };
}

/** One player in a race, as shown in the leader bar. */
export interface Racer {
  id: string;
  name: string;
  filled: number;
  /** Solve time in seconds, once they have finished. */
  solved?: number;
  /** They gave up. */
  gaveUp?: boolean;
}

/**
 * Who is ahead: the fastest finisher, or if nobody has finished, whoever has
 * the most cells right. Null when it's a tie (or nobody is playing).
 */
export function leaderOf(racers: Racer[]): string | null {
  const done = racers.filter((r) => r.solved !== undefined);
  const pool = done.length > 0 ? done : racers;
  const score = (r: Racer) =>
    done.length > 0 ? -(r.solved as number) : r.filled;
  let best: Racer | null = null;
  let tied = false;
  for (const r of pool) {
    if (best === null || score(r) > score(best)) {
      best = r;
      tied = false;
    } else if (score(r) === score(best)) {
      tied = true;
    }
  }
  return best === null || tied ? null : best.id;
}

/** Co-op: who last put the digit in each cell (null for none/given). */
export type Credit = (string | null)[];

export function emptyCredit(): Credit {
  return new Array<string | null>(CELLS).fill(null);
}

/** Credit `who` for every cell whose digit differs between `a` and `b`. */
export function creditChanges(
  credit: Credit,
  a: GameState,
  b: GameState,
  who: string,
): void {
  for (let i = 0; i < CELLS; i++) {
    if (b.givens[i] !== 0 || a.values[i] === b.values[i]) continue;
    credit[i] = b.values[i] === 0 ? null : who;
  }
}

/** Co-op: right digits each player placed (cells nobody is credited for are left out). */
export function contributions(
  credit: Credit,
  state: GameState,
): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < CELLS; i++) {
    const who = credit[i];
    if (!who || state.givens[i] !== 0) continue;
    if (state.values[i] !== state.solution[i]) continue;
    out.set(who, (out.get(who) ?? 0) + 1);
  }
  return out;
}
