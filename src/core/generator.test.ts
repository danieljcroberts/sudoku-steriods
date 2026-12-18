import { describe, expect, it } from "vitest";
import { serializeGrid } from "./board";
import {
  countClues,
  DIFFICULTIES,
  generatePuzzle,
  MIN_CLUES,
} from "./generator";
import { createRng, shuffle } from "./random";
import { ratePuzzle } from "./rater";
import { countSolutions } from "./solver";
import { findConflicts, isSolved } from "./validate";

describe("random", () => {
  it("is deterministic for a seed", () => {
    const a = createRng(42);
    const b = createRng(42);
    for (let i = 0; i < 5; i++) expect(a()).toBe(b());
  });

  it("shuffle keeps all items", () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    expect(shuffle(items, createRng(1)).sort()).toEqual(items);
  });
});

describe("generator", () => {
  for (const difficulty of DIFFICULTIES) {
    for (const seed of [1, 2, 3]) {
      it(`${difficulty} seed ${seed}: unique solution matching the stored one`, () => {
        const { puzzle, solution } = generatePuzzle(difficulty, seed);
        expect(isSolved(solution)).toBe(true);
        expect(findConflicts(puzzle).size).toBe(0);
        expect(countSolutions(puzzle)).toBe(1);
        // Every given agrees with the solution.
        puzzle.forEach((v, i) => {
          if (v !== 0) expect(v).toBe(solution[i]);
        });
        expect(countClues(puzzle)).toBeGreaterThanOrEqual(
          MIN_CLUES[difficulty],
        );
        if (difficulty === "easy")
          expect(countClues(puzzle)).toBe(MIN_CLUES.easy);
        // The hardest technique needed matches the difficulty, and logic alone
        // reaches the stored solution.
        const rating = ratePuzzle(puzzle);
        expect(rating.difficulty).toBe(difficulty);
        expect(serializeGrid(rating.grid)).toBe(serializeGrid(solution));
      });
    }
  }

  it("is reproducible from a seed", () => {
    const a = generatePuzzle("medium", 1234);
    const b = generatePuzzle("medium", 1234);
    expect(serializeGrid(a.puzzle)).toBe(serializeGrid(b.puzzle));
    expect(serializeGrid(generatePuzzle("medium", 1235).puzzle)).not.toBe(
      serializeGrid(a.puzzle),
    );
  });
});
