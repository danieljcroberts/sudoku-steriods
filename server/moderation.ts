import { isPlayerId } from "../src/core/live";
import { ANONYMOUS } from "../src/core/online-scores";

/**
 * Moderation of names on the online daily board, with no network or storage
 * code: the Worker (worker.ts) keeps one `Moderation` Durable Object and the
 * owner edits it through the admin routes, so a bad name can be removed
 * without a redeploy.
 *
 * - `hidden`: player ids whose name is shown as "Anonymous" (on every day,
 *   past and future). Their times stay on the board.
 * - `banned`: player ids whose entries are left off every board (cheaters
 *   whose times got past the checks in scores.ts). Their entries stay in
 *   storage, so unbanning brings them back.
 * - `words`: a simple word filter. A name containing one of them (ignoring
 *   case, spaces, punctuation and common look-alikes such as 0 for o) is
 *   shown as "Anonymous".
 *
 * Names are filtered when a board is read, so a change applies at once to
 * every day's board, and taking an id or word off the lists brings the name
 * back. Nothing is rewritten in storage.
 */
export interface ModerationData {
  hidden: string[];
  words: string[];
  banned: string[];
}

/** Most ids / words kept (to bound storage and the cost of each check). */
export const MAX_HIDDEN = 5000;
export const MAX_BANNED = 5000;
export const MAX_WORDS = 500;
/** Longest filter word, after normalizing. */
export const MAX_WORD = 40;

export const NO_MODERATION: ModerationData = {
  hidden: [],
  words: [],
  banned: [],
};

const LOOK_ALIKES: Record<string, string> = {
  "0": "o",
  "1": "i",
  "!": "i",
  "|": "i",
  "3": "e",
  "4": "a",
  "@": "a",
  "5": "s",
  $: "s",
  "7": "t",
  "8": "b",
};

/**
 * A name or filter word squashed for matching: lower case, accents dropped,
 * look-alike characters mapped to letters, everything but letters removed
 * (so "B.a d", "BAD" and "b4d" all become "bad").
 */
export function squash(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[0-9!|@$]/g, (c) => LOOK_ALIKES[c] ?? c)
    .replace(/[^\p{L}]/gu, "");
}

/** True when the name contains one of the filter words. */
export function hasBadWord(name: string, words: readonly string[]): boolean {
  const s = squash(name);
  return words.some((w) => w !== "" && s.includes(w));
}

/** The name to show for `id`'s entry: its own, or "Anonymous" if moderated. */
export function shownName(
  id: string,
  name: string,
  mod: ModerationData,
): string {
  return mod.hidden.includes(id) || hasBadWord(name, mod.words)
    ? ANONYMOUS
    : name;
}

/**
 * Saved moderation data, or none if missing or malformed (lists saved before
 * `banned` existed get an empty one).
 */
export function parseModeration(raw: unknown): ModerationData {
  if (typeof raw !== "object" || raw === null)
    return { hidden: [], words: [], banned: [] };
  const r = raw as Record<string, unknown>;
  const hidden = Array.isArray(r.hidden) ? r.hidden.filter(isPlayerId) : [];
  const banned = Array.isArray(r.banned) ? r.banned.filter(isPlayerId) : [];
  const words = Array.isArray(r.words)
    ? r.words.filter(
        (w): w is string =>
          typeof w === "string" && w !== "" && squash(w) === w,
      )
    : [];
  return { hidden, words, banned };
}

/** What the owner sends to POST /admin/moderation (every list optional). */
export interface ModerationChange {
  hide?: string[];
  unhide?: string[];
  words?: string[];
  unwords?: string[];
  ban?: string[];
  unban?: string[];
}

export type ChangeOutcome =
  { ok: true; data: ModerationData } | { ok: false; error: string };

function stringList(x: unknown): string[] | null {
  if (x === undefined) return [];
  if (!Array.isArray(x) || !x.every((s) => typeof s === "string")) return null;
  return x as string[];
}

/** `list` plus `add`, minus `remove` (adding wins when an item is in both). */
function edit(list: string[], add: string[], remove: string[]): string[] {
  const gone = new Set(remove);
  return [...new Set([...list, ...add])].filter(
    (x) => !gone.has(x) || add.includes(x),
  );
}

/**
 * Applies a change to the lists: ids to hide / unhide and ban / unban, words
 * to add / remove (normalized with `squash`). Rejects bad ids, words with no letters
 * and lists over the limits, changing nothing.
 */
export function changeModeration(
  data: ModerationData,
  raw: unknown,
): ChangeOutcome {
  if (typeof raw !== "object" || raw === null)
    return { ok: false, error: "Send a JSON object" };
  const r = raw as Record<string, unknown>;
  const hide = stringList(r.hide);
  const unhide = stringList(r.unhide);
  const add = stringList(r.words);
  const remove = stringList(r.unwords);
  const ban = stringList(r.ban);
  const unban = stringList(r.unban);
  if (!hide || !unhide || !add || !remove || !ban || !unban)
    return {
      ok: false,
      error: "hide, unhide, words, unwords, ban, unban: string lists",
    };
  const badId = [...hide, ...unhide, ...ban, ...unban].find(
    (id) => !isPlayerId(id),
  );
  if (badId !== undefined) return { ok: false, error: `Bad id '${badId}'` };
  const addWords = add.map(squash);
  const badWord = add.find((_, i) => addWords[i] === "");
  if (badWord !== undefined)
    return { ok: false, error: `No letters in word '${badWord}'` };
  if (addWords.some((w) => w.length > MAX_WORD))
    return { ok: false, error: `Words are at most ${MAX_WORD} letters` };
  const hidden = edit(data.hidden, hide, unhide);
  const words = edit(data.words, addWords, remove.map(squash));
  const banned = edit(data.banned, ban, unban);
  if (hidden.length > MAX_HIDDEN)
    return { ok: false, error: `At most ${MAX_HIDDEN} hidden ids` };
  if (words.length > MAX_WORDS)
    return { ok: false, error: `At most ${MAX_WORDS} words` };
  if (banned.length > MAX_BANNED)
    return { ok: false, error: `At most ${MAX_BANNED} banned ids` };
  return { ok: true, data: { hidden, words, banned } };
}

/** Constant-time string comparison for the admin token. */
export function sameToken(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** The admin token from an `Authorization: Bearer <token>` header. */
export function isAdmin(
  header: string | null,
  token: string | undefined,
): boolean {
  if (!token || token.length < 16 || !header?.startsWith("Bearer "))
    return false;
  return sameToken(header.slice(7), token);
}
