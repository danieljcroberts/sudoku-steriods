import { describe, expect, it } from "vitest";
import { parseGrid, serializeGrid } from "./board";
import {
  EASY_PUZZLE,
  EASY_SOLUTION,
  EXPERT_NEEDS,
  EXTREME_NEEDS,
  HARD_PUZZLE,
  HARD_SOLUTION,
} from "./fixtures";
import type { Difficulty } from "./generator";
import {
  BEGINNER_CLUES,
  candidatesOf,
  eliminatedCandidatesOf,
  nextPlacement,
  rateDifficulty,
  ratePuzzle,
  rateWithChains,
  type Technique,
  TECHNIQUE_DIFFICULTY,
} from "./rater";

// Minimal puzzles (made by the backtracking generator, not the rater) whose
// hardest required technique is the one named. Format: "puzzle solution".
const NEEDS: [Technique, string][] = [
  [
    "hiddenSingle",
    "1.5.2..7.6..4.7...9.285.4......8...5.18.....9.9......72.............1.9.....63... 145329876683417952972856431726984315318675249594132687231598764867241593459763128",
  ],
  [
    "lockedCandidates",
    "......481.8...5.....1...7..94.7.......76..5.2....5.3..523..4......93...8..6...... 652397481789145623431268795945723816317689542268451379523814967174936258896572134",
  ],
  [
    "nakedPair",
    ".569.....1...236.823.....9.....6..3.....31..4...5....99....5.8..4........27.46... 856917243179423658234658197482769531795231864613584729961375482548192376327846915",
  ],
  [
    "hiddenPair",
    "..57.6..37..3.........9.....4..23..8..6.59.4.8..4...........2.16.123........1..59 925746813764381925183592476547123698236859147819467532358974261691235784472618359",
  ],
  [
    "hiddenTriple",
    "....6...2....897...3..5.8.14........2...1.9.8..7....6....39......9.......18..74.. 874163592152489736936752841481976325263514978597238164645391287729845613318627459",
  ],
  [
    "xWing",
    "....82....4....3..........66......23..9...8....13..6.53..2.8..72.4.97..........1. 963182754148765392572934186657841923439526871821379645395218467214697538786453219",
  ],
  [
    "yWing",
    "......4...4....8.6.9...8.3.7.8.26.......8....6.54...2.........3...27...4..7.912.. 876913452143752896592648137738126549924587361615439728251864973389275614467391285",
  ],
  [
    "swordfish",
    "....17..49...4..2..2..96......8.1..7.6.....85..2......2....96..6..4...5..14.3.... 356217894971348526428596713549861237763924185182753469235179648697482351814635972",
  ],
  ["xyzWing", EXPERT_NEEDS.xyzWing],
  ["simpleColouring", EXPERT_NEEDS.simpleColouring],
  ["xChain", EXPERT_NEEDS.xChain],
];

const EASIER: Partial<Record<Difficulty, Difficulty>> = {
  medium: "easy",
  hard: "medium",
  expert: "hard",
};

describe("ratePuzzle", () => {
  it("rates a singles-only puzzle easy", () => {
    const r = ratePuzzle(parseGrid(EASY_PUZZLE));
    expect(r.solved).toBe(true);
    expect(r.difficulty).toBe("easy");
    expect(serializeGrid(r.grid)).toBe(EASY_SOLUTION);
  });

  it("rates a singles-only puzzle with many givens beginner", () => {
    const grid = parseGrid(EASY_PUZZLE);
    const solution = parseGrid(EASY_SOLUTION);
    // Fill in blanks from the solution until it has BEGINNER_CLUES givens.
    let clues = grid.filter((v) => v !== 0).length;
    for (let i = 0; i < 81 && clues < BEGINNER_CLUES; i++) {
      if (grid[i] === 0) {
        grid[i] = solution[i]!;
        clues++;
      }
    }
    expect(ratePuzzle(grid).difficulty).toBe("beginner");
    grid[grid.findIndex((v) => v !== 0)] = 0;
    expect(ratePuzzle(grid).difficulty).toBe("easy");
  });

  it("rates unique puzzles beyond every technique fiendish", () => {
    // Even forcing chains get stuck on HARD_PUZZLE.
    const rating = rateWithChains(parseGrid(HARD_PUZZLE));
    expect(rating.solved).toBe(false);
    expect(rating.difficulty).toBeNull();
    expect(rateDifficulty(parseGrid(HARD_PUZZLE))).toBe("fiendish");
    expect(rateDifficulty(parseGrid(EASY_PUZZLE))).toBe("easy");
  });

  it("rates with chains the same as the core up to expert", () => {
    for (const line of Object.values(EXPERT_NEEDS)) {
      const grid = parseGrid(line.split(" ")[0]!);
      const core = ratePuzzle(grid);
      const chains = rateWithChains(grid);
      expect(chains.difficulty).toBe("expert");
      expect(chains.hardest).toBe(core.hardest);
      expect(chains.uses).toEqual(core.uses);
    }
  });

  for (const [technique, line] of NEEDS) {
    it(`needs ${technique}`, () => {
      const [puzzle, solution] = line.split(" ") as [string, string];
      const grid = parseGrid(puzzle);
      const r = ratePuzzle(grid);
      expect(r.solved).toBe(true);
      expect(serializeGrid(r.grid)).toBe(solution);
      expect(r.hardest).toBe(technique);
      expect(r.uses[technique]).toBeGreaterThan(0);
      const difficulty = TECHNIQUE_DIFFICULTY[technique];
      expect(r.difficulty).toBe(difficulty);
      // Capped one level lower, the logic gets stuck without guessing wrong.
      const easier = EASIER[difficulty];
      if (easier) {
        const capped = ratePuzzle(grid, easier);
        expect(capped.solved).toBe(false);
        expect(capped.difficulty).toBeNull();
        capped.grid.forEach((v, i) => {
          if (v !== 0) expect(v).toBe(Number(solution[i]));
        });
      }
      // Does not modify its input.
      expect(serializeGrid(grid)).toBe(puzzle);
    });
  }

  it("gets stuck, but never wrong, on a puzzle beyond its techniques", () => {
    const r = ratePuzzle(parseGrid(HARD_PUZZLE));
    expect(r.solved).toBe(false);
    expect(r.difficulty).toBeNull();
    r.grid.forEach((v, i) => {
      if (v !== 0) expect(v).toBe(Number(HARD_SOLUTION[i]));
    });
  });

  it("does not solve puzzles with several solutions or bad givens", () => {
    expect(ratePuzzle(new Array<number>(81).fill(0)).solved).toBe(false);
    const bad = parseGrid(EASY_PUZZLE);
    bad[2] = 5;
    expect(ratePuzzle(bad).difficulty).toBeNull();
    expect(ratePuzzle([1, 2, 3]).solved).toBe(false);
  });
});

describe("nextPlacement", () => {
  for (const [technique, line] of NEEDS) {
    it(`walks to the solution and shows the ${technique} on the way`, () => {
      const [puzzle, solution] = line.split(" ") as [string, string];
      let grid = parseGrid(puzzle);
      const seen = new Set<Technique>();
      for (;;) {
        const next = nextPlacement(grid);
        if (!next) break;
        const { cell, digit } = next.step.place;
        expect(grid[cell]).toBe(0);
        expect(digit).toBe(Number(solution[cell]));
        expect(["nakedSingle", "hiddenSingle"]).toContain(next.step.technique);
        expect(next.step.cells).toEqual([cell]);
        for (const s of next.before) {
          expect(s.place).toBeUndefined();
          expect(s.cells.length).toBeGreaterThan(0);
          expect(s.digits.length).toBeGreaterThan(0);
          seen.add(s.technique);
        }
        grid = [...grid];
        grid[cell] = digit;
      }
      expect(serializeGrid(grid)).toBe(solution);
      if (TECHNIQUE_DIFFICULTY[technique] !== "easy") {
        expect(seen.has(technique)).toBe(true);
      }
    });
  }

  for (const [technique, line] of Object.entries(EXTREME_NEEDS)) {
    it(`walks an extreme puzzle to the solution with a ${technique}`, () => {
      const [puzzle, solution] = line.split(" ") as [string, string];
      let grid = parseGrid(puzzle);
      // The core rater stops short; the chains rate it: an XY-chain makes it
      // extreme, a forcing chain fiendish.
      expect(ratePuzzle(grid).solved).toBe(false);
      const rating = rateWithChains(grid);
      expect(rating.solved).toBe(true);
      expect(serializeGrid(rating.grid)).toBe(solution);
      expect(rating.hardest).toBe(technique);
      expect(rateDifficulty(grid)).toBe(
        technique === "xyChain" ? "extreme" : "fiendish",
      );
      const seen = new Set<Technique>();
      for (;;) {
        const next = nextPlacement(grid);
        if (!next) break;
        const { cell, digit } = next.step.place;
        expect(digit).toBe(Number(solution[cell]));
        for (const s of next.before) seen.add(s.technique);
        grid = [...grid];
        grid[cell] = digit;
      }
      expect(serializeGrid(grid)).toBe(solution);
      expect(seen.has(technique as Technique)).toBe(true);
    });
  }

  it("finds a hidden single with its unit", () => {
    const next = nextPlacement(parseGrid(EASY_PUZZLE))!;
    expect(next.before).toEqual([]);
    expect(next.step.technique).toBe("hiddenSingle");
    const unit = next.step.units[0]!;
    expect(unit).toBeGreaterThanOrEqual(0);
    expect(unit).toBeLessThan(27);
  });

  it("returns null when stuck, full or invalid", () => {
    // HARD_PUZZLE gets stuck before filling anything... or after a few cells.
    let grid = parseGrid(HARD_PUZZLE);
    for (let n = 0; n < 81; n++) {
      const next = nextPlacement(grid);
      if (!next) break;
      grid = [...grid];
      grid[next.step.place.cell] = next.step.place.digit;
    }
    expect(grid.includes(0)).toBe(true);
    expect(nextPlacement(parseGrid(EASY_SOLUTION))).toBeNull();
    const bad = parseGrid(EASY_PUZZLE);
    bad[2] = 5;
    expect(nextPlacement(bad)).toBeNull();
  });
});

describe("eliminatedCandidatesOf", () => {
  it("removes what medium eliminations rule out, never the answer", () => {
    const [puzzle, answer] = EXPERT_NEEDS.simpleColouring.split(" ");
    const grid = parseGrid(puzzle!);
    const solution = parseGrid(answer!);
    const plain = candidatesOf(grid);
    const reduced = eliminatedCandidatesOf(grid);
    expect(reduced.some((m, i) => m !== plain[i])).toBe(true);
    for (let i = 0; i < 81; i++) {
      expect(reduced[i]! & ~plain[i]!).toBe(0);
      if (grid[i] === 0) expect(reduced[i]! & (1 << solution[i]!)).not.toBe(0);
      else expect(reduced[i]).toBe(0);
    }
  });

  it("doesn't use lone cells as locked candidates (they are singles)", () => {
    // Otherwise every hidden single would cascade and solve the puzzle.
    const grid = parseGrid(EASY_PUZZLE);
    const reduced = eliminatedCandidatesOf(grid);
    const open = reduced.filter((m) => m & (m - 1)).length;
    expect(open).toBeGreaterThan(30);
    // Ratings are unchanged: it uses its own board.
    expect(ratePuzzle(grid).difficulty).toBe("easy");
  });

  it("finds nothing when no medium pattern applies", () => {
    const grid = parseGrid(HARD_PUZZLE);
    expect(eliminatedCandidatesOf(grid)).toEqual(candidatesOf(grid));
  });
});
