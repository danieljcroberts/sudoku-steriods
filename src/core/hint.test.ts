import { describe, expect, it } from "vitest";
import { parseGrid } from "./board";
import {
  EASY_PUZZLE,
  EASY_SOLUTION,
  HARD_PUZZLE,
  HARD_SOLUTION,
} from "./fixtures";
import { findHint, hintCells, hintText, unitName } from "./hint";

// Needs a naked pair (see rater.test.ts): "puzzle solution".
const PAIR =
  ".569.....1...236.823.....9.....6..3.....31..4...5....99....5.8..4........27.46... 856917243179423658234658197482769531795231864613584729961375482548192376327846915";

/** Fill hints until one needs more than a single. */
function untilPattern(puzzle: string, solution: string) {
  let grid = parseGrid(puzzle);
  const sol = parseGrid(solution);
  for (;;) {
    const hint = findHint(grid, sol);
    if (hint?.kind !== "step") throw new Error("no pattern hint");
    if (hint.before.length > 0) return hint;
    grid = [...grid];
    grid[hint.cell] = hint.digit;
  }
}

describe("findHint", () => {
  it("points at a single and names it", () => {
    const hint = findHint(parseGrid(EASY_PUZZLE), parseGrid(EASY_SOLUTION))!;
    expect(hint.kind).toBe("step");
    if (hint.kind !== "step") return;
    expect(hint.digit).toBe(Number(EASY_SOLUTION[hint.cell]));
    expect(hint.before).toEqual([]);
    const unit = unitName(hint.step.units[0]!);
    expect(hintText(hint, 1)).toBe(`Look for a hidden single in ${unit}.`);
    expect(hintText(hint, 2)).toBe(
      `${hint.digit} goes in the highlighted cell: it's the only place for ${hint.digit} in ${unit}.`,
    );
    const cells = hintCells(hint);
    expect(cells.target).toBe(hint.cell);
    expect(cells.area).toHaveLength(9);
    expect(cells.area).toContain(hint.cell);
    expect(cells.pattern).toEqual([]);
  });

  it("explains the pattern that leads to the next single", () => {
    const [puzzle, solution] = PAIR.split(" ") as [string, string];
    const hint = untilPattern(puzzle, solution);
    const last = hint.before.at(-1)!;
    expect(hintText(hint, 1)).toMatch(
      /^Look for .* \(dashed cells\)\. That leads to a (naked|hidden) single/,
    );
    expect(hintText(hint, 2)).toContain(
      `${hint.digit} goes in the highlighted cell`,
    );
    expect(hintCells(hint).pattern).toEqual(last.cells);
  });

  it("points at a wrong digit first", () => {
    const values = parseGrid(EASY_PUZZLE);
    values[2] = 1; // the solution has 4 here
    const hint = findHint(values, parseGrid(EASY_SOLUTION))!;
    expect(hint).toEqual({ kind: "mistake", cell: 2 });
    expect(hintText(hint, 1)).toBe(
      "The highlighted cell (row 1, column 3) is wrong.",
    );
  });

  it("falls back to the cell with the fewest options when logic is stuck", () => {
    const hint = findHint(parseGrid(HARD_PUZZLE), parseGrid(HARD_SOLUTION))!;
    expect(hint.kind).toBe("guess");
    if (hint.kind !== "guess") return;
    expect(hint.digit).toBe(Number(HARD_SOLUTION[hint.cell]));
    expect(hint.options).toContain(hint.digit);
    expect(hintText(hint, 1)).toContain(hint.options.join(", "));
    expect(hintText(hint, 2)).toBe(`The highlighted cell is ${hint.digit}.`);
  });

  it("has nothing to say about a solved board", () => {
    const solved = parseGrid(EASY_SOLUTION);
    expect(findHint(solved, solved)).toBeNull();
  });
});
