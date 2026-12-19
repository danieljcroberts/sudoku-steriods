import { describe, expect, it } from "vitest";
import { isComplete } from "./game";
import { generatePuzzle } from "./generator";
import {
  addDays,
  addMonths,
  calendarMonth,
  dailyDifficulty,
  dailyGame,
  dailyGameFrom,
  dailySeed,
  dailyStreak,
  deserializeDaily,
  longestStreak,
  isDay,
  recordDaily,
  serializeDaily,
  weekday,
} from "./daily";

describe("daily puzzle", () => {
  it("validates days", () => {
    expect(isDay("2026-12-19")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2026-02-29")).toBe(false);
    expect(isDay("2026-13-01")).toBe(false);
    expect(isDay("2026-1-01")).toBe(false);
    expect(isDay(20261219)).toBe(false);
    expect(() => dailySeed("tomorrow")).toThrow(/Invalid day/);
  });

  it("gives each day its own fixed, non-zero seed", () => {
    expect(dailySeed("2026-12-19")).toBe(dailySeed("2026-12-19"));
    expect(dailySeed("2026-12-19")).not.toBe(dailySeed("2026-12-20"));
    expect(dailySeed("2026-12-19")).toBeGreaterThan(0);
    expect(dailySeed("2026-12-19")).toBeLessThanOrEqual(0xffffffff);
  });

  it("gets harder through the week", () => {
    expect(weekday("2026-12-19")).toBe(6); // Saturday
    expect(dailyDifficulty("2026-12-21")).toBe("easy"); // Monday
    expect(dailyDifficulty("2026-12-22")).toBe("easy");
    expect(dailyDifficulty("2026-12-23")).toBe("medium");
    expect(dailyDifficulty("2026-12-24")).toBe("medium");
    expect(dailyDifficulty("2026-12-25")).toBe("hard");
    expect(dailyDifficulty("2026-12-26")).toBe("hard");
    expect(dailyDifficulty("2026-12-27")).toBe("expert"); // Sunday
  });

  it("builds the same game for everyone on a day", () => {
    const a = dailyGame("2026-12-21");
    const b = dailyGame("2026-12-21");
    expect(a.givens).toEqual(b.givens);
    expect(a.daily).toBe("2026-12-21");
    expect(a.seed).toBe(dailySeed("2026-12-21"));
    expect(a.difficulty).toBe("easy");
    expect(isComplete(a)).toBe(false);
    expect(dailyGame("2026-12-22").givens).not.toEqual(a.givens);
  });

  it("builds the daily game from a puzzle generated elsewhere", () => {
    const day = "2026-12-21";
    const puzzle = generatePuzzle(dailyDifficulty(day), dailySeed(day));
    expect(dailyGameFrom(day, puzzle)).toEqual(dailyGame(day));
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });

  it("records only the first solve of a day", () => {
    const once = recordDaily({}, "2026-12-19", 272.6);
    expect(once).toEqual({ "2026-12-19": 272 });
    expect(recordDaily(once, "2026-12-19", 100)).toBe(once);
    expect(recordDaily(once, "bad", 100)).toBe(once);
    expect(recordDaily(once, "2026-12-20", -1)).toBe(once);
  });

  it("counts the streak back from today, or from yesterday until today is done", () => {
    const r = { "2026-12-17": 1, "2026-12-18": 1, "2026-12-19": 1 };
    expect(dailyStreak(r, "2026-12-19")).toBe(3);
    expect(dailyStreak(r, "2026-12-20")).toBe(3);
    expect(dailyStreak(r, "2026-12-21")).toBe(0);
    expect(dailyStreak({}, "2026-12-19")).toBe(0);
  });

  it("finds the longest streak, across month and year ends", () => {
    expect(longestStreak({})).toBe(0);
    expect(longestStreak({ "2026-12-19": 1 })).toBe(1);
    const r = {
      "2025-12-30": 1,
      "2025-12-31": 1,
      "2026-01-01": 1,
      "2026-01-02": 1,
      "2026-12-17": 1,
      "2026-12-19": 1,
      "2026-12-20": 1,
    };
    expect(longestStreak(r)).toBe(4);
    // Unaffected by key order.
    expect(longestStreak(Object.fromEntries(Object.entries(r).reverse()))).toBe(
      4,
    );
  });

  it("saves and loads results, dropping bad entries", () => {
    const r = { "2026-12-19": 272 };
    expect(deserializeDaily(serializeDaily(r))).toEqual(r);
    expect(
      deserializeDaily(
        JSON.stringify({ "2026-12-19": 5, x: 3, "2026-12-20": "1" }),
      ),
    ).toEqual({ "2026-12-19": 5 });
    expect(deserializeDaily("[1]")).toEqual({});
    expect(deserializeDaily("{oops")).toEqual({});
    expect(deserializeDaily(null)).toEqual({});
  });
});

describe("daily calendar", () => {
  it("lays out a month Monday first with results", () => {
    const weeks = calendarMonth("2026-12", { "2026-12-19": 90 });
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    // 1 Dec 2026 is a Tuesday
    expect(weeks[0]![0]).toBeNull();
    expect(weeks[0]![1]!.day).toBe("2026-12-01");
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(weeks.flat().find((c) => c?.day === "2026-12-19")!.seconds).toBe(90);
    expect(
      weeks.flat().find((c) => c?.day === "2026-12-18")!.seconds,
    ).toBeUndefined();
  });

  it("steps months across years", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });
});
