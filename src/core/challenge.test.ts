import { describe, expect, it } from "vitest";
import {
  applyProgress,
  challengeParams,
  cleanName,
  compareTimes,
  decodeNotes,
  encodeNotes,
  parseChallenge,
  parseProgress,
  progressParams,
  sameProgress,
  validChallenge,
} from "./challenge";
import { knownGame } from "./fixtures";
import { setCell, toggleNote } from "./game";

const q = (s: string) => new URLSearchParams(s);

describe("challenge", () => {
  it("cleans names", () => {
    expect(cleanName("  Dan \n  R  ")).toBe("Dan R");
    expect(cleanName("a\u0000b")).toBe("ab");
    expect(cleanName("x".repeat(40))).toHaveLength(20);
    expect(cleanName("   ")).toBe("");
  });

  it("reads challenge params", () => {
    expect(parseChallenge(q("vs=272&by=Dan"))).toEqual({
      time: 272,
      name: "Dan",
    });
    expect(parseChallenge(q("vs=90"))).toEqual({ time: 90 });
    expect(parseChallenge(q("by=%20Sam%20"))).toEqual({ name: "Sam" });
    expect(parseChallenge(q("p=1"))).toBeNull();
    expect(parseChallenge(q("by=Dan&f=41"))).toEqual({
      name: "Dan",
      filled: 41,
    });
    expect(parseChallenge(q("f=81"))).toEqual({ filled: 81 });
    expect(() => parseChallenge(q("f=82"))).toThrow(/cell count/);
    expect(() => parseChallenge(q("f=-1"))).toThrow(/cell count/);
    expect(parseChallenge(q("by=%20&vs="))).toBeNull();
    expect(() => parseChallenge(q("vs=-3"))).toThrow(/time/);
    expect(() => parseChallenge(q("vs=1.5"))).toThrow(/time/);
    expect(() => parseChallenge(q("vs=99999999"))).toThrow(/time/);
  });

  it("round-trips challenge params", () => {
    const params = challengeParams({ time: 272.7, name: "Ana & Bo" });
    expect(params).toBe("&vs=272&by=Ana%20%26%20Bo");
    expect(parseChallenge(q(params.slice(1)))).toEqual({
      time: 272,
      name: "Ana & Bo",
    });
    expect(challengeParams({})).toBe("");
  });

  it("packs notes into a short URL-safe string and back", () => {
    const notes = new Array<number>(81).fill(0);
    notes[0] = 0b10; // 1
    notes[40] = 0b11_1111_1110; // 1-9
    notes[80] = 1 << 9;
    const text = encodeNotes(notes);
    expect(text).toMatch(/^[A-Za-z0-9_-]{122}$/);
    expect(decodeNotes(text)).toEqual(notes);
    expect(() => decodeNotes("abc")).toThrow(/notes/);
    expect(() => decodeNotes("!".repeat(122))).toThrow(/notes/);
  });

  it("round-trips progress params", () => {
    let game = setCell(knownGame(), 2, 4);
    game = toggleNote(game, 3, 6);
    game = { ...game, elapsed: 75 };
    const progress = parseProgress(q(progressParams(game).slice(1)))!;
    expect(progress.elapsed).toBe(75);
    const loaded = applyProgress(knownGame(), progress);
    expect(loaded.values).toEqual(game.values);
    expect(loaded.notes).toEqual(game.notes);
    expect(loaded.elapsed).toBe(75);
    expect(sameProgress(loaded, game)).toBe(true);
    expect(sameProgress(loaded, knownGame())).toBe(false);
  });

  it("leaves out empty notes and time", () => {
    expect(progressParams(knownGame())).not.toMatch(/&n=|&t=/);
    expect(parseProgress(q("p=1"))).toBeNull();
  });

  it("rejects progress that doesn't fit the puzzle", () => {
    const game = knownGame();
    const values = [...game.values];
    values[0] = 1; // a given is a 5
    expect(() =>
      applyProgress(game, { values, notes: game.notes, elapsed: 0 }),
    ).toThrow(/match/);
  });

  it("drops notes on filled cells", () => {
    const game = knownGame();
    const notes = new Array<number>(81).fill(0b100);
    const loaded = applyProgress(game, {
      values: game.values,
      notes,
      elapsed: 0,
    });
    expect(loaded.notes[0]).toBe(0); // given
    expect(loaded.notes[2]).toBe(0b100);
  });

  it("compares times", () => {
    expect(compareTimes(100, 141)).toEqual({ outcome: "won", margin: 41 });
    expect(compareTimes(141, 100)).toEqual({ outcome: "lost", margin: 41 });
    expect(compareTimes(100.6, 100)).toEqual({ outcome: "tie", margin: 0 });
  });

  it("validates saved challenges", () => {
    expect(validChallenge({ time: 5, name: "Dan" })).toEqual({
      time: 5,
      name: "Dan",
    });
    expect(validChallenge({ time: -1, name: 3 })).toBeUndefined();
    expect(validChallenge({ time: 1.5, name: "Jo" })).toEqual({ name: "Jo" });
    expect(validChallenge("x")).toBeUndefined();
    expect(validChallenge(null)).toBeUndefined();
  });

  it("carries the sender's filled count in race links", () => {
    expect(challengeParams({ name: "Dan", filled: 41 })).toBe("&by=Dan&f=41");
    expect(challengeParams({ filled: 99 })).toBe("");
    expect(validChallenge({ filled: 41 })).toEqual({ filled: 41 });
    expect(validChallenge({ filled: 82, name: "x" })).toEqual({ name: "x" });
  });
});
