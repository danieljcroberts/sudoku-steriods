import { describe, expect, it } from "vitest";
import { parseGrid } from "./board";
import { EXPERT_NEEDS, knownGame } from "./fixtures";
import {
  addTime,
  clearCell,
  deserializeGame,
  cleanNotes,
  eliminateNotes,
  fillNotes,
  notesRemoved,
  parseFillMode,
  formatTime,
  hasProgress,
  hintsUsed,
  isComplete,
  mistakes,
  newGame,
  notesOf,
  serializeGame,
  setCell,
  toggleNote,
  gameFromGenerated,
  useHint,
} from "./game";
import { generatePuzzle } from "./generator";

describe("game", () => {
  it("starts with values equal to givens", () => {
    const g = newGame("easy", 7);
    expect(g.values).toEqual(g.givens);
  });

  it("builds the same game from an already generated puzzle", () => {
    expect(gameFromGenerated(generatePuzzle("easy", 7))).toEqual(
      newGame("easy", 7),
    );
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

  it("keeps a fiendish game", () => {
    const g = { ...knownGame(), difficulty: "fiendish" as const };
    expect(deserializeGame(serializeGame(g))).toEqual(g);
  });

  it("keeps a valid daily day and drops a bad one", () => {
    const g = { ...knownGame(), daily: "2026-12-19" };
    expect(deserializeGame(serializeGame(g))!.daily).toBe("2026-12-19");
    const bad = deserializeGame(JSON.stringify({ ...knownGame(), daily: 7 }));
    expect(bad).not.toBeNull();
    expect(bad!.daily).toBeUndefined();
  });

  it("counts hints and keeps the count in saves", () => {
    const g = knownGame();
    expect(hintsUsed(g)).toBe(0);
    const h = useHint(useHint(g));
    expect(hintsUsed(h)).toBe(2);
    expect(hintsUsed(g)).toBe(0);
    expect(deserializeGame(serializeGame(h))).toEqual(h);
    for (const hints of [-1, 1.5, "3", null]) {
      const bad = deserializeGame(JSON.stringify({ ...g, hints }));
      expect(bad).not.toBeNull();
      expect(bad!.hints).toBeUndefined();
    }
  });

  it("keeps a valid challenge and drops a bad one", () => {
    const g = { ...knownGame(), challenge: { time: 272, name: "Dan" } };
    expect(deserializeGame(serializeGame(g))).toEqual(g);
    const bad = deserializeGame(
      JSON.stringify({ ...knownGame(), challenge: { time: "x" } }),
    );
    expect(bad).not.toBeNull();
    expect(bad!.challenge).toBeUndefined();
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

  it("starts with no notes and no time", () => {
    const g = newGame("easy", 7);
    expect(g.notes).toEqual(new Array(81).fill(0));
    expect(g.elapsed).toBe(0);
  });

  it("toggles pencil notes on empty editable cells only", () => {
    const g = knownGame();
    let n = toggleNote(g, 2, 4);
    n = toggleNote(n, 2, 1);
    expect(notesOf(n, 2)).toEqual([1, 4]);
    expect(notesOf(g, 2)).toEqual([]); // not mutated
    expect(notesOf(toggleNote(n, 2, 4), 2)).toEqual([1]);
    expect(toggleNote(g, 0, 1)).toBe(g); // given
    expect(toggleNote(g, 2, 0)).toBe(g);
    expect(toggleNote(g, 2, 10)).toBe(g);
    const filled = setCell(g, 2, 4);
    expect(toggleNote(filled, 2, 1)).toBe(filled);
  });

  it("placing a digit clears the cell's notes and that digit in peers", () => {
    let g = knownGame();
    g = toggleNote(g, 2, 4); // the cell itself
    g = toggleNote(g, 2, 1);
    g = toggleNote(g, 3, 4); // same row
    g = toggleNote(g, 3, 2);
    g = toggleNote(g, 20, 4); // same box (row 2, col 2)
    g = toggleNote(g, 70, 4); // row 7, col 7: not a peer of 2
    g = setCell(g, 2, 4);
    expect(notesOf(g, 2)).toEqual([]);
    expect(notesOf(g, 3)).toEqual([2]);
    expect(notesOf(g, 20)).toEqual([]);
    expect(notesOf(g, 70)).toEqual([4]);
  });

  it("clearCell erases the value first, then the notes", () => {
    let g = knownGame();
    g = toggleNote(g, 2, 7);
    expect(notesOf(clearCell(g, 2), 2)).toEqual([]);
    g = setCell(g, 3, 6);
    expect(clearCell(g, 3).values[3]).toBe(0);
    expect(clearCell(g, 0)).toBe(g); // given
    const blank = knownGame();
    expect(clearCell(blank, 2)).toBe(blank);
  });

  it("adds play time and formats it", () => {
    const g = knownGame();
    expect(addTime(g, 5).elapsed).toBe(5);
    expect(addTime(g, 0)).toBe(g);
    expect(addTime(g, Number.NaN)).toBe(g);
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(65)).toBe("1:05");
    expect(formatTime(3600 + 62)).toBe("1:01:02");
  });

  it("round-trips notes and time through serialization", () => {
    const g = addTime(toggleNote(knownGame(), 2, 4), 42);
    expect(deserializeGame(serializeGame(g))).toEqual(g);
  });

  it("loads saves from before notes and the timer existed", () => {
    const { notes: _n, elapsed: _e, ...old } = setCell(knownGame(), 2, 4);
    const loaded = deserializeGame(JSON.stringify(old));
    expect(loaded?.values[2]).toBe(4);
    expect(loaded?.notes).toEqual(new Array(81).fill(0));
    expect(loaded?.elapsed).toBe(0);
  });

  it("drops bad notes and time from a save instead of crashing", () => {
    const g = knownGame();
    const loaded = deserializeGame(
      JSON.stringify({ ...g, notes: [1, 2, 3], elapsed: -5 }),
    );
    expect(loaded?.notes).toEqual(new Array(81).fill(0));
    expect(loaded?.elapsed).toBe(0);
  });

  it("hasProgress is true only for entries or notes on an unsolved puzzle", () => {
    const g = knownGame();
    expect(hasProgress(g)).toBe(false);
    expect(hasProgress(addTime(g, 30))).toBe(false);
    expect(hasProgress(setCell(g, 2, 4))).toBe(true);
    expect(hasProgress(toggleNote(g, 2, 4))).toBe(true);
    expect(hasProgress(clearCell(setCell(g, 2, 4), 2))).toBe(false);
    const solved = { ...g, values: [...g.solution] };
    expect(hasProgress(solved)).toBe(false);
  });

  it("fills every empty cell's notes with its candidates", () => {
    const g = toggleNote(knownGame(), 3, 9);
    const filled = fillNotes(g);
    // Cell 2: row 0 has 5 3 7, column 2 has 8, box 0 has 5 3 6 9 8.
    expect(notesOf(filled, 2)).toEqual([1, 2, 4]);
    // An existing note is replaced by the candidates (9 is in column 3).
    expect(notesOf(filled, 3)).not.toContain(9);
    expect(notesOf(filled, 3)).toContain(6);
    // Filled cells get no notes; every candidate list includes the answer.
    for (let i = 0; i < 81; i++) {
      if (g.values[i] !== 0) expect(filled.notes[i]).toBe(0);
      else expect(notesOf(filled, i)).toContain(g.solution[i]);
    }
    expect(g.notes[2]).toBe(0); // not mutated
    expect(fillNotes(filled)).toBe(filled); // nothing left to change
  });

  it("counts the player's entries when filling notes", () => {
    const filled = fillNotes(setCell(knownGame(), 2, 4));
    expect(filled.notes[2]).toBe(0);
    expect(notesOf(filled, 3)).not.toContain(4); // same row
  });

  it("fills notes after the medium eliminations when asked", () => {
    const [puzzle, answer] = EXPERT_NEEDS.simpleColouring.split(" ");
    const givens = parseGrid(puzzle!);
    const g = {
      ...knownGame(),
      givens,
      values: [...givens],
      solution: parseGrid(answer!),
    };
    const plain = fillNotes(g);
    const reduced = fillNotes(g, true);
    let fewer = 0;
    for (let i = 0; i < 81; i++) {
      // Only ever removes candidates, and never the answer.
      expect(reduced.notes[i]! & ~plain.notes[i]!).toBe(0);
      if (g.values[i] === 0) {
        expect(notesOf(reduced, i)).toContain(g.solution[i]);
        if (reduced.notes[i] !== plain.notes[i]) fewer++;
      }
    }
    expect(fewer).toBeGreaterThan(0);
    expect(fillNotes(reduced, true)).toBe(reduced);
    // Plain fill puts the eliminated candidates back.
    expect(fillNotes(reduced)).toEqual(plain);
  });

  it("cleans up notes that clash with placed digits", () => {
    let g = knownGame();
    g = toggleNote(g, 2, 1); // a candidate: kept
    g = toggleNote(g, 2, 5); // 5 is in row 0: removed
    g = toggleNote(g, 2, 8); // 8 is in column 2: removed
    g = toggleNote(g, 3, 6); // a candidate: kept
    const cleaned = cleanNotes(g);
    expect(notesOf(cleaned, 2)).toEqual([1]);
    expect(notesOf(cleaned, 3)).toEqual([6]);
    expect(notesRemoved(g, cleaned)).toBe(2);
    expect(cleanNotes(cleaned)).toBe(cleaned); // nothing left to clean
    // It never adds notes.
    expect(cleaned.notes.filter((m) => m !== 0)).toHaveLength(2);
  });

  it("reads saved fill modes", () => {
    expect(parseFillMode("eliminations")).toBe("eliminations");
    expect(parseFillMode("clean")).toBe("clean");
    expect(parseFillMode(null)).toBe("candidates");
    expect(parseFillMode("bogus")).toBe("candidates");
  });
});

describe("eliminateNotes", () => {
  it("keeps only candidates that remain, in noted cells only", () => {
    const g = knownGame();
    const empty = g.values.findIndex((v) => v === 0);
    const other = g.values.findIndex((v, i) => v === 0 && i > empty);
    const noted = { ...g, notes: [...g.notes] };
    noted.notes[empty] = (1 << 1) | (1 << 2) | (1 << 3);
    const cands = new Array<number>(81).fill(0);
    cands[empty] = (1 << 2) | (1 << 5);
    cands[other] = 1 << 4;
    const next = eliminateNotes(noted, cands);
    expect(next.notes[empty]).toBe(1 << 2);
    expect(next.notes[other]).toBe(0); // no notes there: nothing added
    expect(eliminateNotes(next, cands)).toBe(next);
  });
});
