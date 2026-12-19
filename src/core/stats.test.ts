import { describe, expect, it } from "vitest";
import {
  averageTime,
  deserializeStats,
  recordHintedStat,
  recordStat,
  serializeStats,
  statsFromLeaderboard,
} from "./stats";

describe("solve stats", () => {
  it("counts solves and adds up time per difficulty", () => {
    const one = recordStat({}, "easy", 100);
    expect(one).toEqual({ easy: { solved: 1, total: 100 } });
    const two = recordStat(one, "easy", 51.9);
    expect(two).toEqual({ easy: { solved: 2, total: 151 } });
    expect(one.easy).toEqual({ solved: 1, total: 100 });
    expect(recordStat(two, "hard", 600)).toEqual({
      easy: { solved: 2, total: 151 },
      hard: { solved: 1, total: 600 },
    });
  });

  it("ignores invalid times", () => {
    const stats = { easy: { solved: 1, total: 10 } };
    for (const t of [NaN, -1, Infinity]) {
      expect(recordStat(stats, "easy", t)).toBe(stats);
    }
  });

  it("counts hinted solves apart from the average", () => {
    let stats = recordStat({}, "easy", 60);
    stats = recordHintedStat(stats, "easy");
    stats = recordHintedStat(stats, "hard");
    expect(stats).toEqual({
      easy: { solved: 1, total: 60, hinted: 1 },
      hard: { solved: 0, total: 0, hinted: 1 },
    });
    expect(deserializeStats(serializeStats(stats))).toEqual(stats);
    expect(averageTime(stats.easy)).toBe(60);
  });

  it("averages to whole seconds", () => {
    expect(averageTime(undefined)).toBeNull();
    expect(averageTime({ solved: 0, total: 0 })).toBeNull();
    expect(averageTime({ solved: 2, total: 151 })).toBe(76);
    expect(averageTime({ solved: 3, total: 100 })).toBe(33);
  });

  it("starts from the leaderboard", () => {
    expect(
      statsFromLeaderboard({
        easy: [{ seconds: 60 }, { seconds: 90, date: "2026-12-01" }],
        hard: [],
      }),
    ).toEqual({ easy: { solved: 2, total: 150 } });
  });

  it("round-trips and drops bad saved data", () => {
    const stats = {
      easy: { solved: 3, total: 400 },
      expert: { solved: 1, total: 2000 },
    };
    expect(deserializeStats(serializeStats(stats))).toEqual(stats);
    expect(deserializeStats(null)).toBeNull();
    expect(deserializeStats("not json")).toBeNull();
    expect(deserializeStats("[1]")).toBeNull();
    expect(deserializeStats("null")).toBeNull();
    expect(
      deserializeStats(
        JSON.stringify({
          beginner: { solved: 1.5, total: 10 },
          easy: { solved: 0, total: 0 },
          medium: { solved: 2, total: -1 },
          hard: { solved: 2, total: 99.9 },
          expert: "x",
          nightmare: { solved: 1, total: 1 },
        }),
      ),
    ).toEqual({ hard: { solved: 2, total: 99 } });
  });
});

describe("technique counts", () => {
  it("counts solves by hardest technique and keeps them through save/load", () => {
    let s = recordStat({}, "hard", 60, "xWing");
    s = recordStat(s, "hard", 70, "xWing");
    s = recordStat(s, "hard", 80, "yWing");
    s = recordStat(s, "hard", 90);
    expect(s.hard?.solved).toBe(4);
    expect(s.hard?.techniques).toEqual({ xWing: 2, yWing: 1 });
    expect(deserializeStats(serializeStats(s))).toEqual(s);
  });

  it("drops bad technique entries when loading", () => {
    const text = JSON.stringify({
      easy: {
        solved: 1,
        total: 5,
        techniques: { nope: 2, xWing: -1, yWing: 3 },
      },
    });
    expect(deserializeStats(text)?.easy?.techniques).toEqual({ yWing: 3 });
  });
});
