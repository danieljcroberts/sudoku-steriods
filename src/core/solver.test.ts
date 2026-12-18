import { describe, expect, it } from "vitest";
import { emptyGrid, parseGrid, serializeGrid } from "./board";
import {
  EASY_PUZZLE,
  EASY_SOLUTION,
  HARD_PUZZLE,
  HARD_SOLUTION,
} from "./fixtures";
import { countSolutions, hasUniqueSolution, solve } from "./solver";

describe("solver", () => {
  it("solves known puzzles", () => {
    expect(serializeGrid(solve(parseGrid(EASY_PUZZLE))!)).toBe(EASY_SOLUTION);
    expect(serializeGrid(solve(parseGrid(HARD_PUZZLE))!)).toBe(HARD_SOLUTION);
  });

  it("does not modify its input", () => {
    const g = parseGrid(EASY_PUZZLE);
    solve(g);
    expect(serializeGrid(g)).toBe(EASY_PUZZLE);
  });

  it("returns null for conflicting givens", () => {
    const g = parseGrid(EASY_PUZZLE);
    g[2] = 5;
    expect(solve(g)).toBeNull();
    expect(countSolutions(g)).toBe(0);
  });

  it("returns null for a conflict-free but unsolvable grid", () => {
    // Row 0 has 1-8 in cols 0-7; column 8 has a 9 lower down, so cell 8 has no candidate.
    const g = emptyGrid();
    for (let c = 0; c < 8; c++) g[c] = c + 1;
    g[9 * 4 + 8] = 9;
    expect(solve(g)).toBeNull();
  });

  it("counts solutions up to the limit", () => {
    expect(countSolutions(parseGrid(EASY_PUZZLE))).toBe(1);
    expect(hasUniqueSolution(parseGrid(HARD_PUZZLE))).toBe(true);
    expect(countSolutions(emptyGrid(), 5)).toBe(5);
    expect(hasUniqueSolution(emptyGrid())).toBe(false);
  });
});
