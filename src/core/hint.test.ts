import { describe, expect, it } from "vitest";
import { parseGrid, PEERS } from "./board";
import {
  EASY_PUZZLE,
  EASY_SOLUTION,
  EXPERT_NEEDS,
  EXTREME_NEEDS,
  HARD_PUZZLE,
} from "./fixtures";
import {
  findHint,
  hintCells,
  hintFocus,
  hintLevels,
  hintText,
  TECHNIQUE_EXPLAINS,
  TECHNIQUE_NAMES,
  techniqueNote,
  techniqueParts,
  unitName,
} from "./hint";
import { candidatesOf, type Technique } from "./rater";

// Needs a naked pair (see rater.test.ts): "puzzle solution".
const PAIR =
  ".569.....1...236.823.....9.....6..3.....31..4...5....99....5.8..4........27.46... 856917243179423658234658197482769531795231864613584729961375482548192376327846915";

describe("techniqueNote", () => {
  const puzzle = (pair: string) => parseGrid(pair.split(" ")[0]!);

  it("gives every technique a short explanation", () => {
    for (const technique of Object.keys(TECHNIQUE_NAMES) as Technique[]) {
      expect(TECHNIQUE_EXPLAINS[technique]).toMatch(/\w.*\.$/);
      expect(TECHNIQUE_EXPLAINS[technique].length).toBeLessThan(300);
    }
  });

  it("makes the technique name a part that can be tapped", () => {
    const parts = techniqueParts(puzzle(EXPERT_NEEDS.xChain));
    expect(parts).toEqual([
      { text: "Needed: " },
      { text: "X-chain", technique: "xChain" },
      { text: "." },
    ]);
    expect(parts.map((p) => p.text).join("")).toBe(
      techniqueNote(puzzle(EXPERT_NEEDS.xChain)),
    );
    expect(techniqueParts(parseGrid(HARD_PUZZLE))).toEqual([
      { text: "Needed: more than a " },
      { text: "forcing chain", technique: "forcingChain" },
      { text: "." },
    ]);
    expect(techniqueParts(parseGrid(EASY_SOLUTION))).toEqual([]);
  });

  it("names the hardest technique the puzzle needs", () => {
    expect(techniqueNote(puzzle(EXPERT_NEEDS.xChain))).toBe("Needed: X-chain.");
    expect(techniqueNote(puzzle(EXPERT_NEEDS.xyzWing))).toBe(
      "Needed: XYZ-wing.",
    );
    expect(techniqueNote(puzzle(PAIR))).toBe("Needed: Naked pair.");
    expect(techniqueNote(parseGrid(EASY_PUZZLE))).toMatch(
      /^Needed: (Naked|Hidden) single\.$/,
    );
  });

  it("names the chain extreme and fiendish puzzles need", () => {
    expect(techniqueNote(puzzle(EXTREME_NEEDS.xyChain))).toBe(
      "Needed: XY-chain.",
    );
    expect(techniqueNote(puzzle(EXTREME_NEEDS.forcingChain))).toBe(
      "Needed: Forcing chain.",
    );
    expect(techniqueNote(parseGrid(HARD_PUZZLE))).toBe(
      "Needed: more than a forcing chain.",
    );
  });

  it("says nothing when there is nothing to solve", () => {
    expect(techniqueNote(parseGrid(EASY_SOLUTION))).toBe("");
  });
});

/** Fill hints until one needs more than a single (or a given technique). */
function untilPattern(puzzle: string, solution: string, technique?: Technique) {
  let grid = parseGrid(puzzle);
  const sol = parseGrid(solution);
  for (;;) {
    const hint = findHint(grid, sol);
    if (hint?.kind !== "step") throw new Error("no pattern hint");
    const last = hint.before.at(-1);
    if (last && (!technique || last.technique === technique))
      return { hint, grid };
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
    const { hint } = untilPattern(puzzle, solution);
    const last = hint.before.at(-1)!;
    expect(hintText(hint, 1)).toMatch(
      /^Look for .* \(dashed cells\)\. That leads to a (naked|hidden) single/,
    );
    expect(hintText(hint, 2)).toContain(
      `${hint.digit} goes in the highlighted cell`,
    );
    expect(hintCells(hint).pattern).toEqual(last.cells);
  });

  it("carries the candidates left after the eliminations", () => {
    const [puzzle, solution] = PAIR.split(" ") as [string, string];
    const { hint, grid } = untilPattern(puzzle, solution);
    const before = candidatesOf(grid);
    expect(hint.cands).toHaveLength(81);
    let removed = 0;
    for (let i = 0; i < 81; i++) {
      expect(hint.cands[i]! & ~before[i]!).toBe(0);
      removed += count(before[i]! & ~hint.cands[i]!);
    }
    expect(removed).toBeGreaterThan(0);
  });

  const NEEDS = { ...EXPERT_NEEDS, ...EXTREME_NEEDS };
  for (const technique of [
    "xyzWing",
    "simpleColouring",
    "xChain",
    "xyChain",
    "forcingChain",
  ] as const) {
    it(`names and explains a ${technique}`, () => {
      const [puzzle, solution] = NEEDS[technique].split(" ") as [
        string,
        string,
      ];
      const { hint, grid } = untilPattern(puzzle, solution, technique);
      const last = hint.before.at(-1)!;
      expect(hintText(hint, 1)).toContain(TECHNIQUE_NAMES[technique]);
      expect(hintText(hint, 1)).toContain("(dashed cells)");
      expect(hintText(hint, 2)).toMatch(
        new RegExp(`^${TECHNIQUE_NAMES[technique]}: .*${last.digits[0]}`, "i"),
      );
      expect(hintCells(hint).pattern).toEqual(last.cells);
      if (technique === "xyzWing") {
        // The pivot comes first and has three candidates.
        expect(count(candidatesOf(grid)[last.cells[0]!]!)).toBe(3);
      } else if (technique === "forcingChain") {
        // The tried cell, then where it ran out of digits; tried wrongly.
        const [tried, dead] = last.cells as [number, number];
        expect(last.digits[0]).not.toBe(Number(solution[tried]));
        expect(hintText(hint, 1)).toContain(
          `try ${last.digits[0]} in cell (row ${Math.floor(tried / 9) + 1}`,
        );
        // Further presses step through the singles of the chain.
        const chain = last.chain!;
        expect(chain.length).toBeGreaterThan(0);
        expect(hintLevels(hint)).toBe(2 + chain.length);
        expect(hintFocus(hint, 3)).toBe(chain[0]!.cell);
        expect(hintText(hint, 3)).toContain(`Step 1 of ${chain.length}:`);
        expect(hintText(hint, 2 + chain.length)).toContain("Next it breaks");
        expect(hintText(hint, 99)).toBe(hintText(hint, 2 + chain.length));
        expect(hintText(hint, 2)).toContain(
          `leave cell (row ${Math.floor(dead / 9) + 1}, column ${(dead % 9) + 1}) with no digit`,
        );
      } else if (technique === "xyChain") {
        // In chain order: every cell sees the next.
        const [first, end] = [last.cells[0]!, last.cells.at(-1)!];
        expect(hintText(hint, 2)).toContain(
          `from cell (row ${Math.floor(first / 9) + 1}, column ${(first % 9) + 1}) to cell (row ${Math.floor(end / 9) + 1}`,
        );
        last.cells.slice(1).forEach((c, k) => {
          expect(PEERS[last.cells[k]!]).toContain(c);
        });
      } else {
        expect(last.cells.length).toBeGreaterThanOrEqual(3);
      }
    });
  }

  it("points at a wrong digit first", () => {
    const values = parseGrid(EASY_PUZZLE);
    values[2] = 1; // the solution has 4 here
    const hint = findHint(values, parseGrid(EASY_SOLUTION))!;
    expect(hint).toEqual({ kind: "mistake", cell: 2 });
    expect(hintText(hint, 1)).toBe(
      "The highlighted cell (row 1, column 3) is wrong.",
    );
  });

  it("explains a forcing chain that leaves a digit no place", () => {
    const step = {
      technique: "forcingChain" as const,
      cells: [3],
      digits: [4, 7],
      units: [11],
      covers: [],
    };
    const hint = {
      kind: "step" as const,
      cell: 3,
      digit: 2,
      step: {
        ...step,
        technique: "nakedSingle" as const,
        place: { cell: 3, digit: 2 },
      },
      before: [step],
      cands: new Array<number>(81).fill(0),
    };
    expect(hintText(hint, 1)).toBe(
      "Look for a forcing chain: try 4 in cell (row 1, column 4) (dashed cells). That leads to a naked single.",
    );
    expect(hintText(hint, 2)).toBe(
      "Forcing chain: if cell (row 1, column 4) were 4, the singles that follow would leave no place for 7 in column 3. So it can't be 4. 2 goes in the highlighted cell: it's the only digit left for that cell.",
    );
  });

  it("falls back to the cell with the fewest options when logic is stuck", () => {
    // An empty board has many solutions, so no logic can pick a digit.
    const empty = new Array<number>(81).fill(0);
    const hint = findHint(empty, parseGrid(EASY_SOLUTION))!;
    expect(hint.kind).toBe("guess");
    if (hint.kind !== "guess") return;
    expect(hint.digit).toBe(Number(EASY_SOLUTION[hint.cell]));
    expect(hint.options).toContain(hint.digit);
    expect(hintText(hint, 1)).toContain(hint.options.join(", "));
    expect(hintText(hint, 2)).toBe(`The highlighted cell is ${hint.digit}.`);
  });

  it("has nothing to say about a solved board", () => {
    const solved = parseGrid(EASY_SOLUTION);
    expect(findHint(solved, solved)).toBeNull();
  });
});

function count(mask: number): number {
  let n = 0;
  for (let m = mask; m; m &= m - 1) n++;
  return n;
}
