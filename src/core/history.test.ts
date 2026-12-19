import { describe, expect, it } from "vitest";
import {
  canRedo,
  canUndo,
  createHistory,
  mapHistory,
  pushHistory,
  redoHistory,
  replacePresent,
  undoHistory,
} from "./history";

describe("history", () => {
  it("starts with nothing to undo or redo", () => {
    const h = createHistory("a");
    expect(h.present).toBe("a");
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(false);
    expect(undoHistory(h)).toBe(h);
    expect(redoHistory(h)).toBe(h);
  });

  it("undoes and redoes in order", () => {
    let h = createHistory("a");
    h = pushHistory(h, "b");
    h = pushHistory(h, "c");
    h = undoHistory(h);
    expect(h.present).toBe("b");
    h = undoHistory(h);
    expect(h.present).toBe("a");
    expect(canUndo(h)).toBe(false);
    expect(h.future).toEqual(["b", "c"]);
    h = redoHistory(h);
    expect(h.present).toBe("b");
    h = redoHistory(h);
    expect(h.present).toBe("c");
    expect(canRedo(h)).toBe(false);
    expect(h.past).toEqual(["a", "b"]);
  });

  it("a new move clears the redo stack", () => {
    let h = pushHistory(createHistory("a"), "b");
    h = undoHistory(h);
    expect(canRedo(h)).toBe(true);
    h = pushHistory(h, "x");
    expect(canRedo(h)).toBe(false);
    expect(h.past).toEqual(["a"]);
  });

  it("does not record a step when nothing changed", () => {
    const h = pushHistory(createHistory("a"), "b");
    expect(pushHistory(h, "b")).toBe(h);
    expect(replacePresent(h, "b")).toBe(h);
  });

  it("replacePresent keeps past and future", () => {
    let h = pushHistory(pushHistory(createHistory("a"), "b"), "c");
    h = undoHistory(h);
    const r = replacePresent(h, "b2");
    expect(r.present).toBe("b2");
    expect(r.past).toEqual(["a"]);
    expect(r.future).toEqual(["c"]);
  });

  it("drops the oldest steps beyond the limit", () => {
    let h = createHistory(0);
    for (let i = 1; i <= 5; i++) h = pushHistory(h, i, 3);
    expect(h.past).toEqual([2, 3, 4]);
    expect(h.present).toBe(5);
  });

  it("does not mutate the previous history", () => {
    const a = pushHistory(createHistory("a"), "b");
    const b = undoHistory(a);
    expect(a.present).toBe("b");
    expect(a.past).toEqual(["a"]);
    expect(b.present).toBe("a");
  });

  it("maps every state, past and future included", () => {
    let h = createHistory(1);
    h = pushHistory(h, 2);
    h = pushHistory(h, 3);
    h = undoHistory(h);
    const m = mapHistory(h, (n) => n * 10);
    expect(m).toEqual({ past: [10], present: 20, future: [30] });
    expect(undoHistory(m).present).toBe(10);
  });
});
