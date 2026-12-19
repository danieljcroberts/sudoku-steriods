import { describe, expect, it } from "vitest";
import {
  addEntry,
  deserializeLeaderboard,
  type Leaderboard,
  LEADERBOARD_SIZE,
  leaderboardFromBestTimes,
  serializeLeaderboard,
} from "./leaderboard";

describe("leaderboard", () => {
  it("adds the first entry at rank 1", () => {
    const r = addEntry({}, "easy", {
      seconds: 125,
      date: "2026-12-19",
      seed: 7,
    });
    expect(r.rank).toBe(1);
    expect(r.board).toEqual({
      easy: [{ seconds: 125, date: "2026-12-19", seed: 7 }],
    });
  });

  it("keeps entries fastest first and returns the rank", () => {
    let board: Leaderboard = {};
    for (const s of [300, 100, 200])
      board = addEntry(board, "hard", { seconds: s }).board;
    expect(board.hard!.map((e) => e.seconds)).toEqual([100, 200, 300]);
    const r = addEntry(board, "hard", { seconds: 150 });
    expect(r.rank).toBe(2);
    expect(r.board.hard!.map((e) => e.seconds)).toEqual([100, 150, 200, 300]);
    expect(board.hard).toHaveLength(3); // immutable
  });

  it("puts an equal time after the earlier one", () => {
    const first = addEntry({}, "easy", { seconds: 60, date: "2026-01-01" });
    const r = addEntry(first.board, "easy", {
      seconds: 60,
      date: "2026-02-02",
    });
    expect(r.rank).toBe(2);
    expect(r.board.easy!.map((e) => e.date)).toEqual([
      "2026-01-01",
      "2026-02-02",
    ]);
  });

  it("trims to the board size and returns null when too slow", () => {
    let board: Leaderboard = {};
    for (let s = 1; s <= LEADERBOARD_SIZE; s++)
      board = addEntry(board, "easy", { seconds: s * 10 }).board;
    const slow = addEntry(board, "easy", { seconds: 999 });
    expect(slow.rank).toBeNull();
    expect(slow.board).toBe(board);
    const tie = addEntry(board, "easy", { seconds: LEADERBOARD_SIZE * 10 });
    expect(tie.rank).toBeNull();
    const fast = addEntry(board, "easy", { seconds: 5 });
    expect(fast.rank).toBe(1);
    expect(fast.board.easy).toHaveLength(LEADERBOARD_SIZE);
    expect(fast.board.easy!.at(-1)!.seconds).toBe((LEADERBOARD_SIZE - 1) * 10);
  });

  it("keeps difficulties separate and honours a custom size", () => {
    const a = addEntry({}, "easy", { seconds: 10 }, 1).board;
    const b = addEntry(a, "medium", { seconds: 20 }, 1);
    expect(b.rank).toBe(1);
    expect(b.board).toEqual({
      easy: [{ seconds: 10 }],
      medium: [{ seconds: 20 }],
    });
    expect(addEntry(b.board, "easy", { seconds: 11 }, 1).rank).toBeNull();
  });

  it("ignores invalid times and floors fractions", () => {
    for (const t of [NaN, -1, Infinity]) {
      expect(addEntry({}, "easy", { seconds: t }).rank).toBeNull();
    }
    expect(
      addEntry({}, "easy", { seconds: 42.9 }).board.easy![0]!.seconds,
    ).toBe(42);
  });

  it("keeps the custom tag", () => {
    const r = addEntry({}, "hard", { seconds: 5, seed: 0, custom: true });
    expect(r.board.hard).toEqual([{ seconds: 5, seed: 0, custom: true }]);
  });

  it("round-trips through serialize/deserialize", () => {
    const board: Leaderboard = {
      easy: [
        { seconds: 30, date: "2026-12-19", seed: 3 },
        { seconds: 40, seed: 0, custom: true },
      ],
      expert: [{ seconds: 900 }],
    };
    expect(deserializeLeaderboard(serializeLeaderboard(board))).toEqual(board);
  });

  it("returns null for missing or unusable saves", () => {
    for (const t of [null, "", "not json", "[1,2]", "null", "3"]) {
      expect(deserializeLeaderboard(t)).toBeNull();
    }
  });

  it("drops bad entries, sorts and trims saved lists", () => {
    const text = JSON.stringify({
      easy: [
        { seconds: 50, date: "yesterday", seed: 1.5, custom: "yes" },
        { seconds: -1 },
        "fast",
        null,
        { seconds: 20 },
      ],
      medium: "nope",
      nightmare: [{ seconds: 1 }],
      hard: Array.from({ length: 15 }, (_, i) => ({ seconds: 100 - i })),
    });
    const board = deserializeLeaderboard(text)!;
    expect(board.easy).toEqual([{ seconds: 20 }, { seconds: 50 }]);
    expect(board.medium).toBeUndefined();
    expect(board).not.toHaveProperty("nightmare");
    expect(board.hard).toHaveLength(LEADERBOARD_SIZE);
    expect(board.hard![0]!.seconds).toBe(86);
  });

  it("migrates best times as undated entries", () => {
    expect(leaderboardFromBestTimes({ easy: 61, hard: 1234.5 })).toEqual({
      easy: [{ seconds: 61 }],
      hard: [{ seconds: 1234 }],
    });
    expect(leaderboardFromBestTimes({})).toEqual({});
  });
});
