import { describe, expect, it } from "vitest";
import type { ModerationData } from "./moderation";
import {
  EASY_PUZZLE,
  EASY_SOLUTION,
  HARD_PUZZLE,
  HARD_SOLUTION,
} from "../src/core/fixtures";
import {
  dayInRange,
  dayViewable,
  MAX_TRIES,
  newKey,
  ScoreDay,
  SLACK_SECONDS,
} from "./scores";

const DAY = "2026-12-19";
const PUZZLE = EASY_PUZZLE.replace(/\./g, "0");
const EMPTY = [...PUZZLE].filter((c) => c === "0").length;
const T0 = Date.UTC(2026, 11, 19, 10);
const MIN = 60_000;

function day(): ScoreDay {
  return new ScoreDay(DAY, { key: newKey(), entries: {} });
}

async function post(
  scores: ScoreDay,
  id: string,
  seconds: number,
  extra: Record<string, unknown> = {},
  playedMs = 30 * MIN,
  mod?: ModerationData,
) {
  const ticket = await scores.ticket(T0);
  return scores.submit(
    {
      id,
      name: id.slice(0, 4),
      seconds,
      puzzle: PUZZLE,
      values: EASY_SOLUTION,
      ticket,
      ...extra,
    },
    T0 + playedMs,
    mod,
  );
}

describe("dayInRange", () => {
  it("accepts today and yesterday in any timezone", () => {
    const now = Date.UTC(2026, 11, 19, 11);
    expect(dayInRange("2026-12-19", now)).toBe(true);
    expect(dayInRange("2026-12-18", now)).toBe(true);
    expect(dayInRange("2026-12-20", now)).toBe(true); // UTC+14
    expect(dayInRange("2026-12-17", now)).toBe(true); // yesterday at UTC-12
    expect(dayInRange("2026-12-16", now)).toBe(false);
    expect(dayInRange("2026-12-21", now)).toBe(false);
  });
});

describe("dayViewable", () => {
  it("also accepts the last ONLINE_PAST_DAYS closed days, never the future", () => {
    const now = Date.UTC(2026, 11, 19, 11);
    expect(dayViewable("2026-12-20", now)).toBe(true); // UTC+14
    expect(dayViewable("2026-12-19", now)).toBe(true);
    expect(dayViewable("2026-12-10", now)).toBe(true); // 7 days before the 17th
    expect(dayViewable("2026-12-09", now)).toBe(false);
    expect(dayViewable("2026-12-21", now)).toBe(false);
  });
});

describe("ScoreDay", () => {
  it("ranks solves fastest first, keeping each player's best", async () => {
    const s = day();
    expect(await post(s, "aaaa1111", 300)).toEqual({
      ok: true,
      result: { rank: 1, total: 1 },
      changed: true,
    });
    expect(await post(s, "bbbb2222", 200)).toMatchObject({
      result: { rank: 1, total: 2 },
    });
    // Slower resubmission: kept the old time.
    expect(await post(s, "bbbb2222", 400)).toMatchObject({
      result: { rank: 1, total: 2 },
      changed: false,
    });
    // Faster resubmission replaces it.
    expect(await post(s, "aaaa1111", 100)).toMatchObject({
      result: { rank: 1, total: 2 },
      changed: true,
    });
    expect(s.board("bbbb2222")).toEqual({
      top: [
        { name: "aaaa", seconds: 100 },
        { name: "bbbb", seconds: 200 },
      ],
      total: 2,
      you: { rank: 2, seconds: 200 },
    });
    expect(s.board(null).you).toBeNull();
  });

  it("puts an equal time after the earlier one", async () => {
    const s = day();
    await post(s, "aaaa1111", 300, {}, 30 * MIN);
    await post(s, "bbbb2222", 300, {}, 20 * MIN);
    expect(s.board(null).top.map((r) => r.name)).toEqual(["bbbb", "aaaa"]);
  });

  it("names nameless players Anonymous", async () => {
    const s = day();
    await post(s, "aaaa1111", 300, { name: "  " });
    expect(s.board(null).top[0]!.name).toBe("Anonymous");
  });

  it("rejects bad tickets", async () => {
    const s = day();
    const other = day();
    const ticket = await other.ticket(T0);
    const sub = {
      id: "aaaa1111",
      name: "A",
      seconds: 300,
      puzzle: PUZZLE,
      values: EASY_SOLUTION,
    };
    expect(await s.submit({ ...sub, ticket }, T0 + MIN * 30)).toMatchObject({
      ok: false,
      status: 403,
    });
    const own = await s.ticket(T0);
    // From the future, or too old.
    expect(await s.submit({ ...sub, ticket: own }, T0 - 1)).toMatchObject({
      ok: false,
    });
    expect(
      await s.submit({ ...sub, ticket: own }, T0 + 4 * 24 * 60 * MIN),
    ).toMatchObject({ ok: false });
    expect(
      await s.submit({ ...sub, ticket: own }, T0 + 30 * MIN),
    ).toMatchObject({ ok: true });
  });

  it("rejects times that didn't really pass since the ticket", async () => {
    const s = day();
    expect(await post(s, "aaaa1111", 600, {}, 5 * MIN)).toMatchObject({
      ok: false,
      error: "Time longer than the ticket allows",
    });
    expect(
      await post(s, "aaaa1111", 300 + SLACK_SECONDS, {}, 5 * MIN),
    ).toMatchObject({ ok: true });
  });

  it("rejects boards that aren't a solution of the puzzle", async () => {
    const s = day();
    const swapped = EASY_SOLUTION.slice(1, 2) + EASY_SOLUTION.slice(0, 1);
    const wrong = swapped + EASY_SOLUTION.slice(2);
    expect(await post(s, "aaaa1111", 300, { values: wrong })).toMatchObject({
      ok: false,
    });
    // A valid sudoku, but not keeping these givens.
    expect(
      await post(s, "aaaa1111", 300, { values: HARD_SOLUTION }),
    ).toMatchObject({ ok: false, error: "Not a solution of the puzzle" });
    expect(await post(s, "aaaa1111", 300, { id: "x" })).toMatchObject({
      ok: false,
      error: "Bad submission",
    });
  });

  it("rejects impossibly fast times", async () => {
    const s = day();
    expect(await post(s, "aaaa1111", EMPTY - 1)).toMatchObject({
      ok: false,
      error: "Too fast to be true",
    });
    expect(await post(s, "aaaa1111", EMPTY)).toMatchObject({ ok: true });
  });

  it("limits submissions per player", async () => {
    const s = day();
    for (let i = 0; i < MAX_TRIES; i++) await post(s, "aaaa1111", 300);
    expect(await post(s, "aaaa1111", 300)).toMatchObject({ status: 429 });
    expect(await post(s, "bbbb2222", 300)).toMatchObject({ ok: true });
  });

  it("shows the puzzle most players solved", async () => {
    const s = day();
    const hard = HARD_PUZZLE.replace(/\./g, "0");
    // A fake puzzle posted first doesn't lock everyone else out.
    await post(s, "cccc3333", 100, { puzzle: hard, values: HARD_SOLUTION });
    expect(s.board(null).top).toEqual([{ name: "cccc", seconds: 100 }]);
    await post(s, "aaaa1111", 300);
    expect(await post(s, "bbbb2222", 400)).toMatchObject({
      result: { rank: 2, total: 2 },
    });
    expect(s.board("cccc3333")).toEqual({
      top: [
        { name: "aaaa", seconds: 300 },
        { name: "bbbb", seconds: 400 },
      ],
      total: 2,
      you: null,
    });
  });

  it("shows moderated names as Anonymous, keeping their times", async () => {
    const s = day();
    await post(s, "aaaa1111", 300, { name: "B a d guy" });
    await post(s, "bbbb2222", 400, { name: "Rude" });
    await post(s, "cccc3333", 500, { name: "Dan" });
    const mod = { hidden: ["bbbb2222"], words: ["bad"], banned: [] };
    expect(s.board("bbbb2222", mod)).toEqual({
      top: [
        { name: "Anonymous", seconds: 300 },
        { name: "Anonymous", seconds: 400 },
        { name: "Dan", seconds: 500 },
      ],
      total: 3,
      you: { rank: 2, seconds: 400 },
    });
    // Nothing is rewritten: without the lists the names come back.
    expect(s.board(null).top[0]).toEqual({ name: "B a d guy", seconds: 300 });
  });

  it("lists every entry with its id for the owner", async () => {
    const s = day();
    const hard = HARD_PUZZLE.replace(/\./g, "0");
    await post(s, "cccc3333", 100, { puzzle: hard, values: HARD_SOLUTION });
    await post(s, "aaaa1111", 300);
    await post(s, "bbbb2222", 400);
    const list = s.entries({ hidden: ["aaaa1111"], words: [], banned: [] });
    expect(
      list.map((e) => [e.id, e.name, e.public, e.seconds, e.shown]),
    ).toEqual([
      ["cccc3333", "cccc", "cccc", 100, false],
      ["aaaa1111", "aaaa", "Anonymous", 300, true],
      ["bbbb2222", "bbbb", "bbbb", 400, true],
    ]);
    const banned = s.entries({ hidden: [], words: [], banned: ["cccc3333"] });
    expect(banned.map((e) => [e.id, e.shown, e.banned])).toEqual([
      ["cccc3333", false, true],
      ["aaaa1111", true, false],
      ["bbbb2222", true, false],
    ]);
  });

  it("leaves banned ids off the board, keeping their entries", async () => {
    const s = day();
    await post(s, "aaaa1111", 200, { name: "Cheat" });
    await post(s, "bbbb2222", 300);
    await post(s, "cccc3333", 400);
    const mod = { hidden: [], words: [], banned: ["aaaa1111"] };
    expect(s.board("bbbb2222", mod)).toEqual({
      top: [
        { name: "bbbb", seconds: 300 },
        { name: "cccc", seconds: 400 },
      ],
      total: 2,
      you: { rank: 1, seconds: 300 },
    });
    expect(s.board("aaaa1111", mod).you).toBeNull();
    // A new post is ranked without them.
    expect(await post(s, "dddd4444", 350, {}, 30 * MIN, mod)).toMatchObject({
      result: { rank: 2, total: 3 },
    });
    // Unbanning brings the time back.
    expect(s.board(null).top[0]).toEqual({ name: "Cheat", seconds: 200 });
    expect(s.board(null).total).toBe(4);
  });

  it("doesn't let banned ids pick the shown puzzle", async () => {
    const s = day();
    const hard = HARD_PUZZLE.replace(/\./g, "0");
    const fake = { puzzle: hard, values: HARD_SOLUTION };
    await post(s, "aaaa1111", 100, fake);
    await post(s, "bbbb2222", 100, fake);
    await post(s, "cccc3333", 300);
    const mod = { hidden: [], words: [], banned: ["aaaa1111", "bbbb2222"] };
    expect(s.board(null).top[0]!.seconds).toBe(100);
    expect(s.board(null, mod)).toEqual({
      top: [{ name: "cccc", seconds: 300 }],
      total: 1,
      you: null,
    });
  });
});

describe("ScoreDay.remove", () => {
  it("forgets only that player's entry", async () => {
    const scores = day();
    await post(scores, "a".repeat(16), 600);
    await post(scores, "b".repeat(16), 700);
    expect(scores.remove("a".repeat(16))).toBe(true);
    expect(scores.remove("a".repeat(16))).toBe(false);
    expect(scores.board(null).top.map((r) => r.seconds)).toEqual([700]);
  });

  it("finds the entries a report points at by shown name and time", async () => {
    const s = day();
    await post(s, "aaaa1111", 300, { name: "Rude" });
    await post(s, "bbbb2222", 400, { name: "B a d guy" });
    await post(s, "cccc3333", 300, { name: "Rude" });
    await post(s, "dddd4444", 500, { name: "Dan" });
    const report = { id: "dddd4444", name: "Rude", seconds: 300 };
    // Two players with the same name and time: both are reported.
    expect(s.reported(report)).toEqual([
      { id: "aaaa1111", name: "Rude" },
      { id: "cccc3333", name: "Rude" },
    ]);
    // Never yourself.
    expect(s.reported({ ...report, id: "aaaa1111" })).toEqual([
      { id: "cccc3333", name: "Rude" },
    ]);
    expect(s.reported({ ...report, seconds: 301 })).toEqual([]);
    // A filtered name shows as Anonymous, so it can't be matched any more.
    const mod = { hidden: [], words: ["bad"], banned: ["cccc3333"] };
    const bad = { id: "dddd4444", name: "B a d guy", seconds: 400 };
    expect(s.reported(bad)).toEqual([{ id: "bbbb2222", name: "B a d guy" }]);
    expect(s.reported(bad, mod)).toEqual([]);
    // Banned entries aren't on the board.
    expect(s.reported(report, mod)).toEqual([{ id: "aaaa1111", name: "Rude" }]);
  });
});
