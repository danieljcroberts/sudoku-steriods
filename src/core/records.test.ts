import { describe, expect, it } from "vitest";
import {
  deserializeBestTimes,
  recordTime,
  serializeBestTimes,
} from "./records";

describe("best times", () => {
  it("sets the first best time for a difficulty", () => {
    const r = recordTime({}, "easy", 125);
    expect(r).toEqual({ best: { easy: 125 }, isNewBest: true });
  });

  it("only replaces a best time with a faster one", () => {
    const best = { easy: 100, hard: 900 };
    const slower = recordTime(best, "easy", 100);
    expect(slower.isNewBest).toBe(false);
    expect(slower.best).toBe(best);
    expect(slower.previous).toBe(100);
    const faster = recordTime(best, "easy", 80);
    expect(faster).toEqual({
      best: { easy: 80, hard: 900 },
      isNewBest: true,
      previous: 100,
    });
    expect(best.easy).toBe(100);
  });

  it("keeps difficulties separate", () => {
    const r = recordTime({ easy: 60 }, "medium", 300);
    expect(r.isNewBest).toBe(true);
    expect(r.best).toEqual({ easy: 60, medium: 300 });
  });

  it("ignores invalid times", () => {
    for (const t of [NaN, -1, Infinity]) {
      expect(recordTime({}, "easy", t).isNewBest).toBe(false);
    }
  });

  it("round-trips and drops bad saved data", () => {
    const best = { easy: 61, hard: 1234 };
    expect(deserializeBestTimes(serializeBestTimes(best))).toEqual(best);
    expect(deserializeBestTimes(null)).toEqual({});
    expect(deserializeBestTimes("not json")).toEqual({});
    expect(deserializeBestTimes("[1,2]")).toEqual({});
    expect(deserializeBestTimes("null")).toEqual({});
    expect(
      deserializeBestTimes(
        '{"easy":"5","medium":-3,"hard":42.7,"nightmare":1}',
      ),
    ).toEqual({ hard: 42 });
  });
});
