import { describe, expect, it } from "vitest";
import { parseGrid } from "./board";
import { EASY_PUZZLE, EASY_SOLUTION } from "./fixtures";
import {
  deserializeGame,
  type GameState,
  isComplete,
  mistakes,
  newGame,
  serializeGame,
  setCell,
} from "./game";

function knownGame(): GameState {
  const givens = parseGrid(EASY_PUZZLE);
  return {
    givens,
    values: [...givens],
    solution: parseGrid(EASY_SOLUTION),
    difficulty: "easy",
    seed: 0,
  };
}

describe("game", () => {
  it("starts with values equal to givens", () => {
    const g = newGame("easy", 7);
    expect(g.values).toEqual(g.givens);
  });

  it("sets and clears editable cells without mutating", () => {
    const g = knownGame();
    const next = setCell(g, 2, 4);
    expect(next.values[2]).toBe(4);
    expect(g.values[2]).toBe(0);
    expect(setCell(next, 2, 0).values[2]).toBe(0);
  });

  it("ignores edits to givens and invalid values", () => {
    const g = knownGame();
    expect(setCell(g, 0, 1)).toBe(g); // index 0 is a given 5
    expect(setCell(g, 2, 10)).toBe(g);
    expect(setCell(g, 2, -1)).toBe(g);
    expect(setCell(g, 81, 1)).toBe(g);
  });

  it("reports mistakes against the solution", () => {
    let g = knownGame();
    g = setCell(g, 2, 4); // correct
    g = setCell(g, 3, 1); // wrong (should be 6)
    expect(mistakes(g)).toEqual([3]);
  });

  it("detects completion", () => {
    let g = knownGame();
    g.solution.forEach((v, i) => {
      g = setCell(g, i, v);
    });
    expect(isComplete(g)).toBe(true);
  });

  it("round-trips through serialization", () => {
    const g = setCell(knownGame(), 2, 4);
    expect(deserializeGame(serializeGame(g))).toEqual(g);
  });

  it("rejects malformed saves", () => {
    expect(deserializeGame(null)).toBeNull();
    expect(deserializeGame("not json")).toBeNull();
    expect(deserializeGame("{}")).toBeNull();
    const g = knownGame();
    const tampered = { ...g, values: [...g.values] };
    tampered.values[0] = 1; // overwrite a given
    expect(deserializeGame(JSON.stringify(tampered))).toBeNull();
    expect(
      deserializeGame(JSON.stringify({ ...g, difficulty: "insane" })),
    ).toBeNull();
  });
});
