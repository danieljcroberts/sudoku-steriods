import { describe, expect, it } from "vitest";
import { parseGrid } from "./board";
import { EASY_PUZZLE, EASY_SOLUTION } from "./fixtures";
import { findConflicts, isSolved } from "./validate";

describe("validate", () => {
  it("finds no conflicts in a valid puzzle or solution", () => {
    expect(findConflicts(parseGrid(EASY_PUZZLE)).size).toBe(0);
    expect(findConflicts(parseGrid(EASY_SOLUTION)).size).toBe(0);
  });

  it("flags duplicates in a row", () => {
    const g = parseGrid(EASY_PUZZLE);
    g[2] = 5; // row 0 already has 5 at index 0
    expect([...findConflicts(g)].sort((a, b) => a - b)).toEqual([0, 2]);
  });

  it("flags duplicates in a column", () => {
    const g = parseGrid(EASY_PUZZLE);
    g[9 * 8] = 5; // column 0 already has 5 at index 0
    expect(findConflicts(g)).toEqual(new Set([0, 72]));
  });

  it("flags duplicates in a box", () => {
    const g = parseGrid(EASY_PUZZLE);
    g[10] = 9; // box 0 already has 9 at index 19
    expect(findConflicts(g).has(10)).toBe(true);
    expect(findConflicts(g).has(19)).toBe(true);
  });

  it("recognises a solved grid", () => {
    expect(isSolved(parseGrid(EASY_SOLUTION))).toBe(true);
    expect(isSolved(parseGrid(EASY_PUZZLE))).toBe(false);
    const swapped = parseGrid(EASY_SOLUTION);
    [swapped[0], swapped[1]] = [swapped[1]!, swapped[0]!];
    expect(isSolved(swapped)).toBe(false);
  });
});
