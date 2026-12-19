import { describe, expect, it } from "vitest";
import { knownGame } from "./fixtures";
import { addTime, type GameState, setCell, toggleNote } from "./game";
import {
  canRedo,
  canUndo,
  createHistory,
  type History,
  pushHistory,
  replacePresent,
  undoHistory,
} from "./history";
import { deserializeHistory, serializeHistory } from "./saved-history";

/** knownGame with a few moves: 4 in cell 2, note 6 in cell 3, 6 in cell 5. */
function played(): History<GameState> {
  let h = createHistory(knownGame());
  h = pushHistory(h, setCell(h.present, 2, 4));
  h = pushHistory(h, toggleNote(h.present, 3, 6));
  h = pushHistory(h, setCell(h.present, 5, 6));
  return undoHistory(h);
}

function boards(states: readonly GameState[]) {
  return states.map((s) => ({ values: s.values, notes: s.notes }));
}

describe("saved history", () => {
  it("round-trips undo and redo steps around the saved game", () => {
    const h = played();
    const present = { ...h.present, elapsed: 42 };
    const back = deserializeHistory(serializeHistory(h), present);
    expect(back.present).toBe(present);
    expect(boards(back.past)).toEqual(boards(h.past));
    expect(boards(back.future)).toEqual(boards(h.future));
    // Steps take the rest (clock, difficulty...) from the saved game.
    expect(back.past.every((s) => s.elapsed === 42)).toBe(true);
    expect(back.past[1]!.notes[3]).toBe(0);
    expect(back.past[1]!.values[2]).toBe(4);
    expect(back.present.notes[3]).toBe(1 << 6);
  });

  it("ignores clock ticks of the present", () => {
    const h = played();
    const text = serializeHistory(h);
    const ticked = addTime(h.present, 10);
    expect(canUndo(deserializeHistory(text, ticked))).toBe(true);
  });

  it("keeps only the latest steps", () => {
    let h = createHistory(knownGame());
    for (const i of [2, 3, 5]) h = pushHistory(h, setCell(h.present, i, 1));
    const back = deserializeHistory(serializeHistory(h, 2), h.present);
    expect(back.past).toHaveLength(2);
    expect(back.past[0]!.values[2]).toBe(1);
    expect(back.past[0]!.values[3]).toBe(0);
  });

  it("starts fresh when the history doesn't fit the saved game", () => {
    const h = played();
    const text = serializeHistory(h);
    const fresh = (t: string | null, g: GameState) => {
      const back = deserializeHistory(t, g);
      expect(canUndo(back) || canRedo(back)).toBe(false);
      expect(back.present).toBe(g);
    };
    fresh(null, h.present);
    fresh("not json", h.present);
    fresh("{}", h.present);
    // The board moved on since the history was saved.
    fresh(text, setCell(h.present, 6, 8));
    // Another puzzle.
    const other = { ...knownGame(), givens: new Array<number>(81).fill(0) };
    fresh(text, other);
    // A step that changes a given, or bad notes.
    const data = JSON.parse(text);
    fresh(JSON.stringify({ ...data, past: ["9".repeat(81)] }), h.present);
    fresh(JSON.stringify({ ...data, past: [data.past[0] + "!"] }), h.present);
  });

  it("is unaffected by replacePresent on the same board", () => {
    const h = played();
    const r = replacePresent(h, addTime(h.present, 1));
    expect(serializeHistory(r)).toBe(serializeHistory(h));
  });
});
