import { describe, expect, it } from "vitest";
import {
  boxOf,
  colOf,
  emptyGrid,
  parseGrid,
  PEERS,
  rowOf,
  serializeGrid,
  UNITS,
} from "./board";
import { EASY_PUZZLE, EASY_SOLUTION } from "./fixtures";

describe("board", () => {
  it("round-trips the 81-character format", () => {
    expect(serializeGrid(parseGrid(EASY_PUZZLE))).toBe(EASY_PUZZLE);
    expect(serializeGrid(parseGrid(EASY_SOLUTION))).toBe(EASY_SOLUTION);
  });

  it("treats 0 and . as empty and ignores whitespace", () => {
    const withZeros = EASY_PUZZLE.replace(/\./g, "0");
    const multiline = withZeros.match(/.{9}/g)!.join("\n");
    expect(parseGrid(multiline)).toEqual(parseGrid(EASY_PUZZLE));
  });

  it("rejects wrong length and bad characters", () => {
    expect(() => parseGrid("123")).toThrow(/81 cells/);
    expect(() => parseGrid("x" + EASY_PUZZLE.slice(1))).toThrow(
      /Invalid character/,
    );
  });

  it("computes row, column and box", () => {
    expect([rowOf(0), colOf(0), boxOf(0)]).toEqual([0, 0, 0]);
    expect([rowOf(40), colOf(40), boxOf(40)]).toEqual([4, 4, 4]);
    expect([rowOf(80), colOf(80), boxOf(80)]).toEqual([8, 8, 8]);
    expect(boxOf(5 * 9 + 7)).toBe(5);
  });

  it("has 27 units of 9 and 20 peers per cell", () => {
    expect(UNITS).toHaveLength(27);
    for (const u of UNITS) expect(new Set(u).size).toBe(9);
    for (let i = 0; i < 81; i++) {
      expect(PEERS[i]).toHaveLength(20);
      expect(PEERS[i]).not.toContain(i);
    }
  });

  it("creates an empty grid", () => {
    expect(emptyGrid()).toEqual(new Array(81).fill(0));
  });
});
