// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pkg from "../../package.json" with { type: "json" };
import { parseGrid } from "../core/board";
import { TECHNIQUE_EXPLAINS } from "../core/hint";
import {
  EASY_PUZZLE,
  EASY_SOLUTION,
  HARD_PUZZLE,
  knownGame,
} from "../core/fixtures";
import { dailyGame, dailySeed } from "../core/daily";
import { type Difficulty, generatePuzzle } from "../core/generator";
import type { GenerateFn } from "./generate";
import {
  fillNotes,
  notesRemoved,
  newGame,
  notesOf,
  serializeGame,
  setCell,
  toggleNote,
} from "../core/game";
import type { SocketLike } from "./live";
import { Room } from "../../server/room";
import { newKey, ScoreDay } from "../../server/scores";
import { nextRoomCode, PROTOCOL_VERSION, setupMessage } from "../core/live";
import { parseReport } from "../core/online-scores";
import {
  type AppHandle,
  BEST_TIMES_KEY,
  DAILY_KEY,
  FILL_KEY,
  HISTORY_KEY,
  LEADERBOARD_KEY,
  STATS_KEY,
  LIVE_KEY,
  LONG_PRESS_MS,
  mountApp,
  NAME_KEY,
  ONLINE_KEY,
  PAUSED_KEY,
  STORAGE_KEY,
  THEME_KEY,
} from "./app";

// Tests never talk to the real live server: apps get `liveServer` and fake
// sockets when they need one, and otherwise run with the live modes off.
vi.mock("./live-config", () => ({ LIVE_SERVER: "" }));

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.data.set(k, v);
  }
  removeItem(k: string): void {
    this.data.delete(k);
  }
}

let root: HTMLElement;
let app: AppHandle;
let storage: MemoryStorage;

function cell(i: number): HTMLButtonElement {
  return root.querySelector<HTMLButtonElement>(`.cell[data-index="${i}"]`)!;
}
function padButton(v: number): HTMLButtonElement {
  return root.querySelector<HTMLButtonElement>(`.num[data-value="${v}"]`)!;
}
function key(k: string, init: KeyboardEventInit = {}): void {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: k, ...init }));
}
const PAIR_PUZZLE =
  ".569.....1...236.823.....9.....6..3.....31..4...5....99....5.8..4........27.46... 856917243179423658234658197482769531795231864613584729961375482548192376327846915";
function bits(m: number): number {
  let n = 0;
  for (; m; m &= m - 1) n++;
  return n;
}
function button(selector: string): HTMLButtonElement {
  return root.querySelector<HTMLButtonElement>(selector)!;
}

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, serializeGame(knownGame()));
  app = mountApp(root, { storage, nextSeed: () => 99 });
  // Most tests play the game, so leave the start screen.
  button(".home-continue").click();
});

afterEach(() => {
  vi.useRealTimers();
  app.destroy();
  root.remove();
});

describe("app", () => {
  it("renders 81 cells with givens locked", () => {
    expect(root.querySelectorAll(".cell")).toHaveLength(81);
    expect(cell(0).textContent).toBe("5");
    expect(cell(0).classList.contains("given")).toBe(true);
    expect(cell(2).textContent).toBe("");
  });

  it("enters a number via tap + number pad and saves it", () => {
    cell(2).click();
    expect(cell(2).classList.contains("selected")).toBe(true);
    padButton(4).click();
    expect(cell(2).textContent).toBe("4");
    expect(app.getState().values[2]).toBe(4);
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).values[2]).toBe(4);
  });

  it("enters and erases with the keyboard", () => {
    cell(2).click();
    key("4");
    expect(cell(2).textContent).toBe("4");
    key("Backspace");
    expect(cell(2).textContent).toBe("");
  });

  it("does not let givens be changed", () => {
    cell(0).click();
    padButton(1).click();
    key("2");
    padButton(0).click();
    expect(cell(0).textContent).toBe("5");
    expect(app.getState().values[0]).toBe(5);
  });

  it("highlights conflicting cells", () => {
    cell(2).click();
    padButton(5).click(); // row 0 already has a 5
    expect(cell(2).classList.contains("conflict")).toBe(true);
    expect(cell(0).classList.contains("conflict")).toBe(true);
    padButton(0).click();
    expect(cell(0).classList.contains("conflict")).toBe(false);
  });

  it("moves the selection with arrow keys", () => {
    cell(0).click();
    key("ArrowRight");
    expect(cell(1).classList.contains("selected")).toBe(true);
    key("ArrowUp"); // wraps to bottom row
    expect(cell(73).classList.contains("selected")).toBe(true);
  });

  it("gives a hint in two steps and hides it after a move", () => {
    const hintButton = button(".hint");
    const status = () => root.querySelector(".status")!.textContent;
    hintButton.click();
    expect(status()).toMatch(
      /^💡 Look for a hidden single in (row|column|box) \d\.$/,
    );
    const target = root.querySelector<HTMLButtonElement>(".hint-target")!;
    const i = Number(target.dataset.index);
    expect(app.getState().values[i]).toBe(0);
    expect(target.classList.contains("selected")).toBe(true);
    expect(root.querySelectorAll(".hint-area")).toHaveLength(9);
    // Asking again gives the digit.
    key("h");
    const digit = Number(EASY_SOLUTION[i]);
    expect(status()).toMatch(
      new RegExp(
        `^💡 ${digit} goes in the highlighted cell: it's the only place for ${digit} in`,
      ),
    );
    padButton(digit).click();
    expect(app.getState().values[i]).toBe(digit);
    expect(root.querySelector(".hint-target")).toBeNull();
    expect(root.querySelector(".hint-area")).toBeNull();
    expect(status()).toBe("");
  });

  it("applies a hint's eliminations to the notes", () => {
    app.destroy();
    const [p, sol] = PAIR_PUZZLE.split(" ") as [string, string];
    const givens = parseGrid(p);
    storage.setItem(
      STORAGE_KEY,
      serializeGame({
        ...knownGame(),
        givens,
        values: [...givens],
        solution: parseGrid(sol),
        difficulty: "medium",
      }),
    );
    app = mountApp(root, { storage, nextSeed: () => 99 });
    const apply = button(".hint-apply");
    expect(apply.hidden).toBe(true);
    button(".fill-notes").click();
    // Press hint until it needs an elimination, filling singles as we go.
    for (let n = 0; n < 60 && apply.hidden; n++) {
      button(".hint").click();
      if (!apply.hidden) break;
      button(".hint").click();
      const t = Number(
        root.querySelector<HTMLElement>(".hint-target")!.dataset.index,
      );
      padButton(Number(sol[t])).click();
      button(".fill-notes").click();
    }
    expect(apply.hidden).toBe(false);
    const notes = () => app.getState().notes.reduce((a, m) => a + bits(m), 0);
    const hintsBefore = app.getState().hints;
    const before = notes();
    apply.click();
    expect(notes()).toBeLessThan(before);
    expect(app.getState().hints).toBe(hintsBefore); // not a new hint
    expect(root.querySelector(".status")!.textContent).toMatch(
      /Removed \d+ note/,
    );
    // Applying again changes nothing; undo brings the notes back.
    apply.click();
    expect(root.querySelector(".status")!.textContent).toMatch(/already match/);
    button(".undo").click();
    expect(notes()).toBe(before);
    // Another digit hides the hint and the button.
    cell(80).click();
  });

  it("hints at a wrong digit first", () => {
    cell(2).click();
    padButton(1).click(); // wrong; answer is 4
    cell(40).click();
    button(".hint").click();
    expect(root.querySelector(".status")!.textContent).toBe(
      "💡 The highlighted cell (row 1, column 3) is wrong.",
    );
    expect(cell(2).classList.contains("hint-target")).toBe(true);
    expect(cell(2).classList.contains("selected")).toBe(true);
  });

  it("fills candidate notes as one undoable step", () => {
    const status = () => root.querySelector(".status")!.textContent;
    cell(3).click();
    key("n");
    key("9"); // a note the fill will replace (9 is in column 3)
    key("n");
    button(".fill-notes").click();
    const state = app.getState();
    expect(notesOf(state, 2)).toEqual([1, 2, 4]);
    expect(notesOf(state, 3)).not.toContain(9);
    expect(state.notes[0]).toBe(0); // given
    expect(cell(2).querySelector(".notes")!.textContent).toBe("124");
    expect(status()).toMatch(/Notes filled in/);
    // Pressing again changes nothing and isn't another undo step.
    key("f");
    expect(app.getState()).toBe(state);
    expect(status()).toMatch(/already/);
    // One undo brings back the notes as they were before.
    button(".undo").click();
    expect(notesOf(app.getState(), 3)).toEqual([9]);
    expect(app.getState().notes[2]).toBe(0);
    button(".redo").click();
    expect(app.getState().notes).toEqual(state.notes);
  });

  it("fills notes after eliminations when picked in the footer", () => {
    vi.useFakeTimers();
    const picker = root.querySelector<HTMLSelectElement>(".fill-mode")!;
    expect(picker.value).toBe("candidates");
    picker.value = "eliminations";
    picker.dispatchEvent(new Event("change"));
    expect(storage.getItem(FILL_KEY)).toBe("eliminations");
    const before = app.getState();
    key("f");
    expect(app.getState().notes).toEqual(fillNotes(before, true).notes);
    expect(app.getState().notes).not.toEqual(fillNotes(before).notes);
    expect(root.querySelector(".status")!.textContent).toMatch(
      /minus eliminations/,
    );
    // The removed notes show faded for a moment, then go.
    const gone = root.querySelectorAll(".cell .notes .gone");
    expect(gone.length).toBe(
      notesRemoved(fillNotes(before), fillNotes(before, true)),
    );
    expect(gone.length).toBeGreaterThan(0);
    vi.advanceTimersByTime(2500);
    expect(root.querySelectorAll(".cell .notes .gone").length).toBe(0);
    // The choice is remembered.
    app.destroy();
    app = mountApp(root, { storage });
    expect(root.querySelector<HTMLSelectElement>(".fill-mode")!.value).toBe(
      "eliminations",
    );
  });

  it("only cleans up clashing notes in clean-up mode", () => {
    const status = () => root.querySelector(".status")!.textContent;
    const picker = root.querySelector<HTMLSelectElement>(".fill-mode")!;
    picker.value = "clean";
    picker.dispatchEvent(new Event("change"));
    expect(button(".fill-notes").textContent).toBe("✎ Clean");
    key("f");
    expect(status()).toMatch(/No notes clash/);
    cell(2).click();
    key("n");
    key("1"); // a candidate: kept
    key("5"); // 5 is in row 0: removed
    key("8"); // 8 is in column 2: removed
    key("n");
    button(".fill-notes").click();
    expect(notesOf(app.getState(), 2)).toEqual([1]);
    expect(app.getState().notes.filter((n) => n !== 0)).toHaveLength(1);
    expect(status()).toBe("✎ Removed 2 wrong notes. Undo puts them back.");
    button(".undo").click();
    expect(notesOf(app.getState(), 2)).toEqual([1, 5, 8]);
  });

  it("reports mistakes on check", () => {
    cell(2).click();
    padButton(1).click(); // wrong; answer is 4
    root.querySelector<HTMLButtonElement>(".check")!.click();
    expect(root.querySelector(".status")!.textContent).toMatch(
      /1 cell is wrong/,
    );
  });

  it("shows the solved state when the board is complete", () => {
    const solution = parseGrid(EASY_SOLUTION);
    for (let i = 0; i < 81; i++) {
      if (app.getState().givens[i] !== 0) continue;
      app.select(i);
      app.input(solution[i]!);
    }
    expect(root.querySelector(".status")!.textContent).toMatch(/Solved/);
    expect(root.querySelector(".app")!.classList.contains("solved")).toBe(true);
  });

  it("marks a pad digit complete once all nine are placed", () => {
    const solution = parseGrid(EASY_SOLUTION);
    const nums = () =>
      Array.from(root.querySelectorAll<HTMLElement>(".numpad .num"));
    expect(nums().some((b) => b.classList.contains("complete"))).toBe(false);
    for (let i = 0; i < 81; i++) {
      if (app.getState().givens[i] !== 0 || solution[i] !== 7) continue;
      app.select(i);
      app.input(7);
    }
    const done = nums().filter((b) => b.classList.contains("complete"));
    expect(done.map((b) => b.dataset.value)).toContain("7");
    // A wrong digit doesn't count.
    const empty = app.getState().values.indexOf(0);
    app.select(empty);
    app.input(solution[empty]! === 1 ? 2 : 1);
    expect(nums()[solution[empty]! - 1]!.classList.contains("complete")).toBe(
      false,
    );
  });

  it("starts a new game at the chosen difficulty", () => {
    const select = root.querySelector<HTMLSelectElement>(".difficulty")!;
    select.value = "medium";
    root.querySelector<HTMLButtonElement>(".new-game")!.click();
    expect(app.getState().difficulty).toBe("medium");
    expect(app.getState().seed).toBe(99);
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).seed).toBe(99);
  });

  it("keeps the picked difficulty while playing on", () => {
    const select = root.querySelector<HTMLSelectElement>(".difficulty")!;
    select.value = "hard";
    select.dispatchEvent(new Event("change"));
    cell(2).click();
    padButton(4).click();
    app.select(3);
    expect(select.value).toBe("hard");
    expect(app.getState().difficulty).toBe("easy");
    button(".new-game").click();
    expect(root.querySelector(".confirm")!.textContent).toMatch(/hard/);
    button(".confirm-yes").click();
    expect(app.getState().difficulty).toBe("hard");
    expect(select.value).toBe("hard");
  });

  it("offers beginner to fiendish levels", () => {
    const select = root.querySelector<HTMLSelectElement>(".difficulty")!;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Beginner",
      "Easy",
      "Medium",
      "Hard",
      "Expert",
      "Extreme",
      "Fiendish",
    ]);
    for (const level of ["beginner", "fiendish"]) {
      select.value = level;
      button(".new-game").click();
      expect(app.getState().difficulty).toBe(level);
      expect(select.value).toBe(level);
      expect(JSON.parse(storage.getItem(STORAGE_KEY)!).difficulty).toBe(level);
    }
  });

  it("asks before replacing a game with progress", () => {
    const confirm = root.querySelector<HTMLElement>(".confirm")!;
    cell(2).click();
    padButton(4).click();
    const before = app.getState();
    root.querySelector<HTMLSelectElement>(".difficulty")!.value = "hard";
    button(".new-game").click();
    expect(app.getState()).toBe(before);
    expect(confirm.hidden).toBe(false);
    expect(confirm.textContent).toMatch(/hard/);

    button(".confirm-no").click();
    expect(confirm.hidden).toBe(true);
    expect(app.getState()).toBe(before);
    expect(cell(2).textContent).toBe("4");
    // Cancelling puts the picker back to the current game's difficulty.
    expect(root.querySelector<HTMLSelectElement>(".difficulty")!.value).toBe(
      "easy",
    );

    root.querySelector<HTMLSelectElement>(".difficulty")!.value = "hard";
    button(".new-game").click();
    expect(confirm.hidden).toBe(false);
    button(".confirm-yes").click();
    expect(confirm.hidden).toBe(true);
    expect(app.getState().seed).toBe(99);
    expect(app.getState().difficulty).toBe("hard");
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).seed).toBe(99);
  });

  it("counts pencil notes as progress and cancels the prompt with Escape", () => {
    const confirm = root.querySelector<HTMLElement>(".confirm")!;
    cell(2).click();
    app.setNotesMode(true);
    padButton(4).click();
    button(".new-game").click();
    expect(confirm.hidden).toBe(false);
    key("Escape");
    expect(confirm.hidden).toBe(true);
    expect(app.getState().notes[2]).toBe(1 << 4);
  });

  it("dismisses the prompt when the player keeps playing", () => {
    const confirm = root.querySelector<HTMLElement>(".confirm")!;
    cell(2).click();
    padButton(4).click();
    button(".new-game").click();
    expect(confirm.hidden).toBe(false);
    cell(3).click();
    expect(confirm.hidden).toBe(true);
    expect(app.getState().values[2]).toBe(4);
  });

  it("starts a fresh game when the save is corrupt", () => {
    app.destroy();
    storage.setItem(STORAGE_KEY, "garbage");
    app = mountApp(root, { storage, nextSeed: () => 5 });
    expect(app.getState().seed).toBe(5);
    expect(root.querySelectorAll(".cell")).toHaveLength(81);
  });

  it("adds pencil notes in notes mode and shows them in the cell", () => {
    cell(2).click();
    button(".notes-toggle").click();
    expect(button(".notes-toggle").getAttribute("aria-pressed")).toBe("true");
    padButton(1).click();
    key("4");
    expect(cell(2).querySelector(".notes")!.textContent).toBe("14");
    expect(cell(2).getAttribute("aria-label")).toMatch(/notes 1 4/);
    expect(app.getState().values[2]).toBe(0);
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).notes[2]).toBe(
      (1 << 1) | (1 << 4),
    );
    key("n"); // back to normal entry
    key("4");
    expect(cell(2).textContent).toBe("4");
    expect(cell(2).querySelector(".notes")).toBeNull();
  });

  it("erase clears notes too", () => {
    cell(2).click();
    app.setNotesMode(true);
    key("7");
    button(".erase").click();
    expect(cell(2).querySelector(".notes")).toBeNull();
  });

  it("undoes moves one at a time", () => {
    expect(button(".undo").disabled).toBe(true);
    cell(2).click();
    key("4");
    cell(3).click();
    key("6");
    button(".undo").click();
    expect(cell(3).textContent).toBe("");
    expect(cell(2).textContent).toBe("4");
    key("z", { ctrlKey: true });
    expect(cell(2).textContent).toBe("");
    expect(button(".undo").disabled).toBe(true);
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).values[2]).toBe(0);
  });

  it("undo restores notes removed by placing a digit", () => {
    cell(3).click();
    app.setNotesMode(true);
    key("4");
    app.setNotesMode(false);
    cell(2).click();
    key("4"); // same row: clears note 4 from cell 3
    expect(cell(3).querySelector(".notes")).toBeNull();
    app.undo();
    expect(cell(3).querySelector(".notes")!.textContent).toBe("4");
  });

  it("highlights notes that match the selected digit", () => {
    cell(30).click();
    app.setNotesMode(true);
    key("5");
    key("7");
    app.setNotesMode(false);
    const matches = () =>
      [...cell(30).querySelectorAll(".notes .match")].map((n) => n.textContent);
    expect(matches()).toEqual([]);
    cell(0).click(); // given 5
    expect(matches()).toEqual(["5"]);
    cell(4).click(); // given 7
    expect(matches()).toEqual(["7"]);
    cell(1).click(); // given 3: not among the notes
    expect(matches()).toEqual([]);
    cell(2).click(); // empty cell
    key("7"); // placing a 7 in row 0 highlights the note 7 too
    expect(matches()).toEqual(["7"]);
  });

  describe("highlighting a digit from the number pad", () => {
    const sameCells = () =>
      [...root.querySelectorAll<HTMLElement>(".cell.same")].map((c) =>
        Number(c.dataset.index),
      );
    const cellsWith = (d: number) =>
      app
        .getState()
        .values.flatMap((v, i) => (v === d ? [i] : []))
        .sort((a, b) => a - b);
    function press(v: number, ms: number): void {
      const b = padButton(v);
      b.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      vi.advanceTimersByTime(ms);
      b.dispatchEvent(new Event("pointerup", { bubbles: true }));
      b.click();
    }

    it("highlights on a tap when no cell is selected, and toggles off", () => {
      padButton(5).click();
      expect(sameCells()).toEqual(cellsWith(5));
      expect(sameCells().length).toBeGreaterThan(0);
      expect(padButton(5).classList.contains("highlighted")).toBe(true);
      expect(padButton(5).getAttribute("aria-pressed")).toBe("true");
      expect(app.getState().values).toEqual(knownGame().values);
      padButton(5).click();
      expect(sameCells()).toEqual([]);
      expect(padButton(5).classList.contains("highlighted")).toBe(false);
    });

    it("highlights notes of a digit not placed anywhere", () => {
      cell(30).click();
      app.setNotesMode(true);
      key("5");
      app.setNotesMode(false);
      cell(2).click(); // empty cell: no digit highlighted
      expect(cell(30).querySelector(".notes .match")).toBeNull();
      vi.useFakeTimers();
      try {
        press(5, LONG_PRESS_MS);
      } finally {
        vi.useRealTimers();
      }
      expect(cell(30).querySelector(".notes .match")?.textContent).toBe("5");
      expect(app.getState().values[2]).toBe(0); // the long press entered nothing
      expect(sameCells()).toEqual(cellsWith(5));
    });

    it("a short press still enters the digit and clears the highlight", () => {
      padButton(5).click(); // highlight 5 (nothing selected)
      cell(2).click(); // selecting a cell clears it
      expect(sameCells()).toEqual([]);
      vi.useFakeTimers();
      try {
        press(9, 100);
        expect(app.getState().values[2]).toBe(9);
        press(4, LONG_PRESS_MS); // highlight 4 with a cell selected
        expect(padButton(4).classList.contains("highlighted")).toBe(true);
        press(1, 100); // entering a digit drops the pad highlight
      } finally {
        vi.useRealTimers();
      }
      expect(app.getState().values[2]).toBe(1);
      expect(padButton(4).classList.contains("highlighted")).toBe(false);
      expect(sameCells()).toEqual(cellsWith(1).filter((i) => i !== 2));
    });

    it("tapping the selected cell again deselects it, so pad taps highlight", () => {
      cell(2).click();
      expect(cell(2).classList.contains("selected")).toBe(true);
      cell(2).click();
      expect(root.querySelectorAll(".cell.selected").length).toBe(0);
      expect(root.querySelectorAll(".cell.peer").length).toBe(0);
      padButton(5).click();
      expect(sameCells()).toEqual(cellsWith(5));
      expect(app.getState().values).toEqual(knownGame().values);
    });

    it("Escape clears the pad highlight first, then the selection", () => {
      cell(2).click();
      const b = padButton(4);
      vi.useFakeTimers();
      try {
        press(4, LONG_PRESS_MS); // long-press: highlight with the cell still selected
      } finally {
        vi.useRealTimers();
      }
      expect(b.classList.contains("highlighted")).toBe(true);
      key("Escape");
      expect(b.classList.contains("highlighted")).toBe(false);
      expect(cell(2).classList.contains("selected")).toBe(true);
      key("Escape");
      expect(root.querySelectorAll(".cell.selected").length).toBe(0);
      key("7");
      expect(app.getState().values).toEqual(knownGame().values);
      expect(sameCells()).toEqual(cellsWith(7));
    });

    it("keyboard digits highlight with no cell selected; Escape clears", () => {
      key("7");
      expect(sameCells()).toEqual(cellsWith(7));
      key("Escape");
      expect(sameCells()).toEqual([]);
    });
  });

  it("redoes undone moves, including pencil notes", () => {
    expect(button(".redo").disabled).toBe(true);
    cell(2).click();
    key("4");
    cell(3).click();
    app.setNotesMode(true);
    key("6");
    key("u");
    key("u");
    expect(cell(2).textContent).toBe("");
    expect(button(".redo").disabled).toBe(false);
    button(".redo").click();
    expect(cell(2).textContent).toBe("4");
    key("y", { ctrlKey: true });
    expect(cell(3).querySelector(".notes")!.textContent).toBe("6");
    expect(button(".redo").disabled).toBe(true);
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).notes[3]).toBe(1 << 6);
    key("z", { ctrlKey: true });
    key("Z", { ctrlKey: true, shiftKey: true });
    expect(cell(3).querySelector(".notes")!.textContent).toBe("6");
  });

  it("a new move clears redo", () => {
    cell(2).click();
    key("4");
    app.undo();
    expect(button(".redo").disabled).toBe(false);
    key("5");
    expect(button(".redo").disabled).toBe(true);
    app.redo();
    expect(cell(2).textContent).toBe("5");
  });

  it("undo and redo do not rewind the clock", () => {
    app.destroy();
    vi.useFakeTimers();
    try {
      app = mountApp(root, { storage, nextSeed: () => 1 });
      app.select(2);
      app.input(4);
      vi.advanceTimersByTime(30_000);
      app.undo();
      expect(app.getState().elapsed).toBe(30);
      vi.advanceTimersByTime(5_000);
      app.redo();
      expect(app.getState().values[2]).toBe(4);
      expect(app.getState().elapsed).toBe(35);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pauses the clock and hides the board until resumed", () => {
    app.destroy();
    vi.useFakeTimers();
    try {
      app = mountApp(root, { storage, nextSeed: () => 1 });
      button(".home-continue").click();
      const appEl = root.querySelector(".app")!;
      const cover = root.querySelector<HTMLElement>(".pause-cover")!;
      app.select(2);
      vi.advanceTimersByTime(10_000);
      expect(app.getState().elapsed).toBe(10);
      expect(cover.hidden).toBe(true);

      button(".pause").click();
      expect(app.isPaused()).toBe(true);
      expect(appEl.classList.contains("paused")).toBe(true);
      expect(cover.hidden).toBe(false);
      vi.advanceTimersByTime(60_000);
      expect(app.getState().elapsed).toBe(10);
      // No moves, hints or cell picking while paused.
      key("4");
      padButton(4).click();
      app.select(3);
      key("h");
      app.fillNotes();
      app.undo();
      expect(app.getState().values[2]).toBe(0);
      expect(app.getState().notes.every((n) => n === 0)).toBe(true);
      expect(cell(3).classList.contains("selected")).toBe(false);
      expect(button(".hint").disabled).toBe(true);

      button(".resume").click();
      expect(app.isPaused()).toBe(false);
      expect(appEl.classList.contains("paused")).toBe(false);
      expect(cover.hidden).toBe(true);
      vi.advanceTimersByTime(5_000);
      expect(app.getState().elapsed).toBe(15);
      key("4");
      expect(app.getState().values[2]).toBe(4);

      // P toggles it too; a new game starts unpaused.
      key("p");
      expect(app.isPaused()).toBe(true);
      key("P");
      expect(app.isPaused()).toBe(false);
      key("p");
      app.newGame("easy");
      expect(app.isPaused()).toBe(false);
      expect(cover.hidden).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pauses by itself when the app is backgrounded", () => {
    let hidden = false;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => hidden,
    });
    const setHidden = (h: boolean) => {
      hidden = h;
      document.dispatchEvent(new Event("visibilitychange"));
    };
    try {
      const cover = root.querySelector<HTMLElement>(".pause-cover")!;
      setHidden(true);
      expect(app.isPaused()).toBe(true);
      // Coming back keeps the board covered until Resume.
      setHidden(false);
      expect(app.isPaused()).toBe(true);
      expect(cover.hidden).toBe(false);
      button(".resume").click();
      expect(app.isPaused()).toBe(false);

      // A solved board has nothing to hide.
      const solution = parseGrid(EASY_SOLUTION);
      for (let i = 0; i < 81; i++) {
        if (app.getState().givens[i] !== 0) continue;
        app.select(i);
        app.input(solution[i]!);
      }
      setHidden(true);
      expect(app.isPaused()).toBe(false);
      setHidden(false);
    } finally {
      delete (document as { hidden?: boolean }).hidden;
    }
  });

  it("stays paused across a reload", () => {
    button(".pause").click();
    expect(storage.getItem(PAUSED_KEY)).toBe("1");
    app.destroy();
    root.replaceChildren();
    app = mountApp(root, { storage, nextSeed: () => 99 });
    expect(app.isPaused()).toBe(true);
    expect(root.querySelector<HTMLElement>(".pause-cover")!.hidden).toBe(false);
    button(".resume").click();
    expect(storage.getItem(PAUSED_KEY)).toBeNull();
    app.destroy();
    root.replaceChildren();
    app = mountApp(root, { storage, nextSeed: () => 99 });
    expect(app.isPaused()).toBe(false);
  });

  it("offers no pause once solved", () => {
    const solution = parseGrid(EASY_SOLUTION);
    expect(button(".pause").hidden).toBe(false);
    for (let i = 0; i < 81; i++) {
      if (app.getState().givens[i] !== 0) continue;
      app.select(i);
      app.input(solution[i]!);
    }
    expect(button(".pause").hidden).toBe(true);
    app.togglePause();
    expect(app.isPaused()).toBe(false);
  });

  it("keeps undo and redo across a reload", () => {
    cell(2).click();
    key("4");
    cell(3).click();
    app.setNotesMode(true);
    key("6");
    app.setNotesMode(false);
    cell(5).click();
    key("6");
    app.undo();
    // Reload: a new app on the same storage.
    app.destroy();
    app = mountApp(root, { storage, nextSeed: () => 99 });
    expect(button(".undo").disabled).toBe(false);
    expect(button(".redo").disabled).toBe(false);
    app.redo();
    expect(cell(5).textContent).toBe("6");
    app.undo();
    app.undo();
    expect(cell(3).querySelector(".notes")).toBeNull();
    expect(cell(2).textContent).toBe("4");
    app.undo();
    expect(cell(2).textContent).toBe("");
    expect(button(".undo").disabled).toBe(true);
  });

  it("drops a saved history that doesn't match the saved game", () => {
    cell(2).click();
    key("4");
    app.destroy();
    // The game was saved again without its history (e.g. storage full).
    const game = JSON.parse(storage.getItem(STORAGE_KEY)!);
    game.values[3] = 6;
    storage.setItem(STORAGE_KEY, JSON.stringify(game));
    app = mountApp(root, { storage, nextSeed: () => 99 });
    expect(button(".undo").disabled).toBe(true);
    storage.setItem(HISTORY_KEY, "garbage");
    app.destroy();
    app = mountApp(root, { storage, nextSeed: () => 99 });
    expect(button(".undo").disabled).toBe(true);
  });

  it("new game clears undo and redo", () => {
    cell(2).click();
    key("4");
    app.undo();
    app.newGame("easy");
    expect(button(".undo").disabled).toBe(true);
    expect(button(".redo").disabled).toBe(true);
    // Also after a reload.
    app.destroy();
    app = mountApp(root, { storage, nextSeed: () => 99 });
    expect(button(".undo").disabled).toBe(true);
    expect(button(".redo").disabled).toBe(true);
  });

  it("counts play time, saves it, and stops when solved", () => {
    app.destroy();
    vi.useFakeTimers();
    try {
      app = mountApp(root, { storage, nextSeed: () => 1 });
      expect(root.querySelector(".timer")!.textContent).toMatch(/0:00/);
      vi.advanceTimersByTime(65_000);
      expect(root.querySelector(".timer")!.textContent).toMatch(/1:05/);
      expect(JSON.parse(storage.getItem(STORAGE_KEY)!).elapsed).toBe(65);
      const solution = parseGrid(EASY_SOLUTION);
      for (let i = 0; i < 81; i++) {
        app.select(i);
        app.input(solution[i]!);
      }
      vi.advanceTimersByTime(10_000);
      expect(app.getState().elapsed).toBe(65);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("start screen, menu and settings", () => {
    const homeEl = () => root.querySelector<HTMLElement>(".home")!;
    const menuEl = () => root.querySelector<HTMLElement>(".menu")!;
    const settingsEl = () => root.querySelector<HTMLElement>(".settings")!;
    function remount(url?: string): void {
      app.destroy();
      app = mountApp(root, {
        storage,
        nextSeed: () => 99,
        ...(url ? { url, replaceUrl: () => {} } : {}),
      });
    }

    it("opens on the start screen when there is no game in progress", () => {
      // The saved game has no moves.
      remount();
      expect(homeEl().hidden).toBe(false);
      expect(root.querySelector(".app")!.classList.contains("home-view")).toBe(
        true,
      );
      expect(button(".home-continue").textContent).toBe(
        "Continue · Easy · 0:00",
      );
      // Keys do nothing behind it.
      app.select(2);
      key("4");
      expect(app.getState().values[2]).toBe(0);
      button(".home-continue").click();
      expect(homeEl().hidden).toBe(true);
    });

    it("goes straight to a game that has moves", () => {
      app.select(2);
      app.input(4);
      remount();
      expect(homeEl().hidden).toBe(true);
      // ‹ Menu goes back; Continue returns.
      button(".home-button").click();
      expect(homeEl().hidden).toBe(false);
      button(".home-continue").click();
      expect(homeEl().hidden).toBe(true);
    });

    it("skips the start screen when opened from a link", () => {
      remount("https://example.com/?seed=5&d=hard");
      expect(homeEl().hidden).toBe(true);
      expect(app.getState().difficulty).toBe("hard");
    });

    it("starts a game of the level that is tapped", () => {
      remount();
      root
        .querySelector<HTMLElement>('.home-level[data-difficulty="hard"]')!
        .click();
      expect(homeEl().hidden).toBe(true);
      expect(app.getState().difficulty).toBe("hard");
    });

    it("asks before a level replaces a game with moves", () => {
      app.select(2);
      app.input(4);
      button(".home-button").click();
      root
        .querySelector<HTMLElement>('.home-level[data-difficulty="hard"]')!
        .click();
      expect(homeEl().hidden).toBe(true);
      expect(app.getState().difficulty).toBe("easy");
      expect(root.querySelector<HTMLElement>(".confirm")!.hidden).toBe(false);
    });

    it("opens the daily, records and share panels from the start screen", () => {
      remount();
      button(".home-records").click();
      expect(root.querySelector<HTMLElement>(".leaderboard")!.hidden).toBe(
        false,
      );
      button(".home-button").click();
      button(".home-enter").click();
      expect(root.querySelector<HTMLElement>(".share")!.hidden).toBe(false);
      button(".home-button").click();
      button(".home-settings").click();
      expect(settingsEl().hidden).toBe(false);
      button(".home-button").click();
      button(".home-daily").click();
      expect(homeEl().hidden).toBe(true);
      expect(app.getState().daily).toBeDefined();
    });

    it("keeps the extra controls in the menu, closed by Escape", () => {
      expect(menuEl().hidden).toBe(true);
      button(".menu-toggle").click();
      expect(menuEl().hidden).toBe(false);
      expect(button(".menu-toggle").getAttribute("aria-expanded")).toBe("true");
      key("Escape");
      expect(menuEl().hidden).toBe(true);
      // Picking an item closes it.
      button(".menu-toggle").click();
      button(".share-toggle").click();
      expect(menuEl().hidden).toBe(true);
      expect(root.querySelector<HTMLElement>(".share")!.hidden).toBe(false);
    });

    it("has theme and fill settings in a panel", () => {
      expect(settingsEl().hidden).toBe(true);
      button(".menu-toggle").click();
      button(".settings-toggle").click();
      expect(settingsEl().hidden).toBe(false);
      const theme = root.querySelector<HTMLSelectElement>(".theme")!;
      expect(settingsEl().contains(theme)).toBe(true);
      theme.value = "dark";
      theme.dispatchEvent(new Event("change"));
      expect(app.getTheme()).toBe("dark");
      key("Escape");
      expect(settingsEl().hidden).toBe(true);
    });

    it("only offers Redo when there is something to redo", () => {
      expect(button(".redo").hidden).toBe(true);
      app.select(2);
      app.input(4);
      app.undo();
      expect(button(".redo").hidden).toBe(false);
    });
  });

  describe("update ready", () => {
    it("is hidden until a new version is installed", () => {
      expect(root.querySelector<HTMLElement>(".update")!.hidden).toBe(true);
      app.showUpdate();
      const bar = root.querySelector<HTMLElement>(".update")!;
      expect(bar.hidden).toBe(false);
      expect(bar.textContent).toContain("Update ready");
      button(".update-later").click();
      expect(bar.hidden).toBe(true);
    });

    it("saves the game, then reloads", () => {
      app.destroy();
      root.replaceChildren();
      const saved: (number | undefined)[] = [];
      const reload = vi.fn(() =>
        saved.push(JSON.parse(storage.getItem(STORAGE_KEY)!).values[2]),
      );
      app = mountApp(root, { storage, nextSeed: () => 99, reload });
      cell(2).click();
      padButton(4).click();
      app.showUpdate();
      button(".update-reload").click();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(saved).toEqual([4]);
    });
  });

  describe("best times", () => {
    function solve(): void {
      const solution = parseGrid(EASY_SOLUTION);
      for (let i = 0; i < 81; i++) {
        if (app.getState().givens[i] !== 0) continue;
        app.select(i);
        app.input(solution[i]!);
      }
    }
    function remount(elapsed: number, game = knownGame()): void {
      app.destroy();
      storage.setItem(STORAGE_KEY, serializeGame({ ...game, elapsed }));
      app = mountApp(root, {
        storage,
        nextSeed: () => 99,
        now: () => new Date(2026, 11, 19, 10, 30),
      });
      button(".home-continue").click();
    }
    const status = () => root.querySelector(".status")!.textContent;
    const best = () => root.querySelector<HTMLElement>(".best")!;

    it("records the first solve as the best time and shows it", () => {
      remount(125);
      expect(best().hidden).toBe(true);
      solve();
      expect(status()).toMatch(/Solved in 2:05/);
      expect(status()).toMatch(/first easy best/);
      expect(app.getBestTimes()).toEqual({ easy: 125 });
      expect(JSON.parse(storage.getItem(BEST_TIMES_KEY)!)).toEqual({
        easy: 125,
      });
      expect(best().hidden).toBe(false);
      expect(best().textContent).toBe("Best 2:05");
    });

    it("only replaces the best time with a faster solve", () => {
      storage.setItem(BEST_TIMES_KEY, JSON.stringify({ easy: 100 }));
      remount(150);
      expect(best().textContent).toBe("Best 1:40");
      solve();
      expect(status()).toMatch(
        /Solved in 2:30! 🎉 #2 on your easy leaderboard\. Best easy: 1:40/,
      );
      expect(app.getBestTimes()).toEqual({ easy: 100 });

      remount(90);
      solve();
      expect(status()).toMatch(/New easy best \(was 1:40\)/);
      expect(app.getBestTimes()).toEqual({ easy: 90 });
    });

    it("keeps best times per difficulty", () => {
      storage.setItem(BEST_TIMES_KEY, JSON.stringify({ hard: 600 }));
      remount(10);
      expect(best().hidden).toBe(true);
      solve();
      expect(app.getBestTimes()).toEqual({ easy: 10, hard: 600 });
    });

    it("does not record again when a solved game is reloaded", () => {
      remount(50);
      solve();
      storage.setItem(BEST_TIMES_KEY, JSON.stringify({ easy: 20 }));
      app.destroy();
      app = mountApp(root, { storage, nextSeed: () => 99 });
      expect(status()).toMatch(/Solved in 0:50/);
      expect(app.getBestTimes()).toEqual({ easy: 20 });
    });

    it("names the hardest technique the puzzle needed", () => {
      remount(30);
      expect(status()).not.toMatch(/Needed/);
      solve();
      expect(status()).toMatch(/Needed: (Naked|Hidden) single\./);
      // Still there after a reload of the solved game.
      app.destroy();
      app = mountApp(root, { storage, nextSeed: () => 99 });
      expect(status()).toMatch(/Needed: (Naked|Hidden) single\./);
    });

    it("opens a short explanation when the technique name is tapped", () => {
      remount(30);
      solve();
      const link = () =>
        root.querySelector<HTMLButtonElement>(".technique-link");
      const explain = () => root.querySelector(".technique-explain");
      expect(link()!.textContent).toMatch(/^(Naked|Hidden) single$/);
      expect(explain()).toBeNull();
      link()!.click();
      expect(link()!.getAttribute("aria-expanded")).toBe("true");
      expect(explain()!.textContent).toBe(
        TECHNIQUE_EXPLAINS[
          link()!.textContent === "Naked single"
            ? "nakedSingle"
            : "hiddenSingle"
        ],
      );
      expect(status()).toMatch(/Needed: (Naked|Hidden) single\./);
      // Escape closes it first; the solved board stays solved.
      key("Escape");
      expect(explain()).toBeNull();
      expect(link()!.getAttribute("aria-expanded")).toBe("false");
      link()!.click();
      link()!.click();
      expect(explain()).toBeNull();
      // A new game drops any open explanation.
      link()!.click();
      expect(explain()).not.toBeNull();
      button(".new-game").click();
      expect(explain()).toBeNull();
    });

    it("doesn't record a solve that used hints", () => {
      storage.setItem(BEST_TIMES_KEY, JSON.stringify({ easy: 100 }));
      remount(9);
      const hints = () => root.querySelector<HTMLElement>(".hints-used")!;
      expect(hints().hidden).toBe(true);
      button(".hint").click();
      button(".hint").click();
      expect(app.getState().hints).toBe(2);
      expect(hints().hidden).toBe(false);
      expect(hints().textContent).toBe("💡 2");
      // The count survives undo and a reload.
      cell(2).click();
      padButton(4).click();
      app.undo();
      expect(app.getState().hints).toBe(2);
      remount(9, app.getState());
      expect(app.getState().hints).toBe(2);
      solve();
      expect(status()).toMatch(
        /Solved in 0:09 with 2 hints\. 💡 Hinted solves aren't recorded\./,
      );
      expect(app.getBestTimes()).toEqual({ easy: 100 });
      expect(storage.getItem(LEADERBOARD_KEY)).toBeNull();
      // Only the separate "with hints" count moves.
      expect(app.getStats()).toEqual({
        easy: { solved: 1, total: 100, hinted: 1 },
      });
      // A new game starts without hints.
      app.newGame("easy");
      expect(app.getState().hints).toBeUndefined();
      expect(hints().hidden).toBe(true);
    });

    it("ignores corrupt saved best times", () => {
      storage.setItem(BEST_TIMES_KEY, "{oops");
      remount(30);
      solve();
      expect(app.getBestTimes()).toEqual({ easy: 30 });
    });
  });

  describe("daily puzzle", () => {
    const MONDAY = "2026-12-21";
    function remount(url?: string): void {
      app.destroy();
      app = mountApp(root, {
        storage,
        nextSeed: () => 99,
        now: () => new Date(2026, 11, 21, 10, 30),
        ...(url ? { url, replaceUrl: () => {} } : {}),
      });
    }
    function solve(): void {
      const { givens, solution } = app.getState();
      for (let i = 0; i < 81; i++) {
        if (givens[i] !== 0) continue;
        app.select(i);
        app.input(solution[i]!);
      }
    }
    const status = () => root.querySelector(".status")!.textContent;
    const label = () => root.querySelector<HTMLElement>(".daily-label")!;

    it("starts today's puzzle from the 📅 button", () => {
      remount();
      expect(label().hidden).toBe(true);
      button(".daily-button").click();
      const state = app.getState();
      expect(state.daily).toBe(MONDAY);
      expect(state.givens).toEqual(dailyGame(MONDAY).givens);
      expect(state.difficulty).toBe("easy");
      expect(label().hidden).toBe(false);
      expect(label().textContent).toBe("📅 Mon 21 Dec");
      expect(status()).toMatch(/same grid for everyone today/);
      // Pressing it again keeps the game.
      app.select(state.givens.indexOf(0));
      app.input(state.solution[state.givens.indexOf(0)]!);
      const played = app.getState();
      button(".daily-button").click();
      expect(app.getState()).toBe(played);
      expect(status()).toMatch(/This is today's daily puzzle/);
    });

    it("asks first when there is progress", () => {
      remount();
      app.select(2);
      app.input(4);
      button(".daily-button").click();
      expect(app.getState().daily).toBeUndefined();
      expect(root.querySelector<HTMLElement>(".confirm")!.hidden).toBe(false);
      expect(root.querySelector(".confirm-text")!.textContent).toMatch(
        /today's daily puzzle \(easy\)/,
      );
      button(".confirm-yes").click();
      expect(app.getState().daily).toBe(MONDAY);
    });

    it("records the first solve, the streak and survives a reload", () => {
      storage.setItem(
        DAILY_KEY,
        JSON.stringify({ "2026-12-19": 300, "2026-12-20": 200 }),
      );
      remount();
      button(".daily-button").click();
      expect(button(".daily-button").textContent).toBe("📅");
      solve();
      expect(status()).toMatch(/Daily done: 3 days in a row! 🔥/);
      const results = { "2026-12-19": 300, "2026-12-20": 200, [MONDAY]: 0 };
      expect(app.getDailyResults()).toEqual(results);
      expect(JSON.parse(storage.getItem(DAILY_KEY)!)).toEqual(results);
      expect(button(".daily-button").textContent).toBe("📅✓");

      remount();
      expect(app.getState().daily).toBe(MONDAY);
      button(".daily-button").click();
      expect(status()).toMatch(/A new one comes tomorrow/);
    });

    it("shows dailies solved, the streak and the best streak in the 🏆 panel", () => {
      const box = () => root.querySelector<HTMLElement>(".daily-stats")!;
      const dailyStats = () =>
        [...box().querySelectorAll(".leaderboard-stat")].map((r) =>
          [...r.children].map((c) => c.textContent).join(" "),
        );
      remount();
      button(".leaderboard-toggle").click();
      expect(box().hidden).toBe(true);

      storage.setItem(
        DAILY_KEY,
        JSON.stringify({
          "2026-12-01": 1,
          "2026-12-02": 1,
          "2026-12-03": 1,
          "2026-12-20": 200,
        }),
      );
      remount();
      button(".leaderboard-toggle").click();
      expect(box().hidden).toBe(false);
      expect(dailyStats()).toEqual(["Solved 4", "Streak 1", "Best streak 3"]);
      // The panel updates when today's daily is solved.
      button(".daily-button").click();
      solve();
      expect(dailyStats()).toEqual(["Solved 5", "Streak 2", "Best streak 3"]);
    });

    it("doesn't count a hinted daily solve", () => {
      remount();
      button(".daily-button").click();
      button(".hint").click();
      solve();
      expect(status()).toMatch(/Hinted solves aren't recorded/);
      expect(status()).not.toMatch(/Daily done/);
      expect(app.getDailyResults()).toEqual({});
      expect(button(".daily-button").textContent).toBe("📅");
    });

    describe("daily links", () => {
      const BASE = "https://example.com/p/sudoku/";

      it("shares the daily with its day, and it counts as the friend's", () => {
        remount();
        button(".daily-button").click();
        const link = app.shareLink();
        expect(link).toContain(`&daily=${MONDAY}`);
        button(".share-toggle").click();
        expect(root.querySelector(".share-hint")!.textContent).toMatch(
          /counts as your friend's daily/,
        );

        // The friend: a fresh install opening the link.
        storage = new MemoryStorage();
        remount(`${BASE}${new URL(link).search}`);
        expect(app.getState().daily).toBe(MONDAY);
        expect(app.getState().seed).toBe(dailySeed(MONDAY));
        expect(status()).toMatch(/counts as your daily/);
        solve();
        expect(app.getDailyResults()).toEqual({ [MONDAY]: 0 });
        expect(status()).toMatch(/Daily done!/);
      });

      it("attaches a challenge to the daily already on the board", () => {
        remount();
        button(".daily-button").click();
        const daily = app.getState();
        remount(`${BASE}?daily=${MONDAY}&vs=95&by=Dan`);
        expect(app.getState().givens).toEqual(daily.givens);
        expect(app.getState().daily).toBe(MONDAY);
        expect(app.getState().challenge).toEqual({ time: 95, name: "Dan" });
      });

      it("asks first when there is progress", () => {
        remount();
        app.select(2);
        app.input(4);
        remount(`${BASE}?daily=${MONDAY}&by=Dan`);
        expect(app.getState().daily).toBeUndefined();
        expect(root.querySelector(".confirm-text")!.textContent).toMatch(
          /Dan's daily challenge \(Mon 21 Dec, easy\)/,
        );
        button(".confirm-yes").click();
        expect(app.getState().daily).toBe(MONDAY);
        expect(app.getState().challenge).toEqual({ name: "Dan" });
      });

      it("plays an old day's daily as a normal puzzle", () => {
        const OLD = "2026-12-14";
        remount(`${BASE}?daily=${OLD}`);
        expect(app.getState().daily).toBeUndefined();
        expect(app.getState().givens).toEqual(dailyGame(OLD).givens);
        solve();
        expect(app.getDailyResults()).toEqual({});
      });

      it("plays a grid that isn't the day's daily as a shared puzzle", () => {
        remount(`${BASE}?p=${EASY_PUZZLE}&daily=${MONDAY}`);
        expect(app.getState().daily).toBeUndefined();
        expect(app.getState().seed).toBe(0);
        expect(status()).toMatch(/isn't the daily puzzle/);
      });
    });
  });

  describe("leaderboard", () => {
    function solve(): void {
      const solution = parseGrid(EASY_SOLUTION);
      for (let i = 0; i < 81; i++) {
        if (app.getState().givens[i] !== 0) continue;
        app.select(i);
        app.input(solution[i]!);
      }
    }
    function remount(
      elapsed: number,
      game = { ...knownGame(), seed: 7 },
    ): void {
      app.destroy();
      storage.setItem(STORAGE_KEY, serializeGame({ ...game, elapsed }));
      app = mountApp(root, {
        storage,
        nextSeed: () => 99,
        now: () => new Date(2026, 11, 19, 10, 30),
      });
      button(".home-continue").click();
    }
    const panel = () => root.querySelector<HTMLElement>(".leaderboard")!;
    const rows = () =>
      [...root.querySelectorAll(".leaderboard-entry")].map((r) =>
        [...r.children].map((c) => c.textContent).join(" "),
      );
    const tab = (d: string) =>
      button(`.leaderboard-tab[data-difficulty="${d}"]`);

    it("lists the hardest technique each solve needed", () => {
      remount(0);
      solve();
      button(".leaderboard-toggle").click();
      const text = root.querySelector(".technique-stats")!;
      expect(text.textContent).toMatch(/Hardest technique needed: .+ ×1/);
    });

    it("opens with the current level's tab and an empty state", () => {
      expect(panel().hidden).toBe(true);
      button(".leaderboard-toggle").click();
      expect(panel().hidden).toBe(false);
      expect(button(".leaderboard-toggle").getAttribute("aria-expanded")).toBe(
        "true",
      );
      expect(tab("easy").getAttribute("aria-selected")).toBe("true");
      expect(rows()).toEqual([]);
      expect(
        root.querySelector<HTMLElement>(".leaderboard-empty")!.hidden,
      ).toBe(false);
      button(".leaderboard-close").click();
      expect(panel().hidden).toBe(true);
    });

    it("adds solves in order, shows the placing and survives a remount", () => {
      remount(200);
      solve();
      expect(app.getLeaderboard().easy).toEqual([
        { seconds: 200, date: "2026-12-19", seed: 7 },
      ]);
      remount(100);
      solve();
      remount(150);
      solve();
      expect(root.querySelector(".status")!.textContent).toMatch(
        /#2 on your easy leaderboard/,
      );
      const saved = JSON.parse(storage.getItem(LEADERBOARD_KEY)!);
      expect(saved.easy.map((e: { seconds: number }) => e.seconds)).toEqual([
        100, 150, 200,
      ]);

      button(".leaderboard-toggle").click();
      expect(rows()).toEqual([
        "#1 1:40 19 Dec 2026",
        "#2 2:30 19 Dec 2026",
        "#3 3:20 19 Dec 2026",
      ]);
      expect(
        root.querySelector(".leaderboard-entry.latest")!.textContent,
      ).toMatch(/^#2/);
      expect(
        root.querySelector<HTMLElement>(".leaderboard-empty")!.hidden,
      ).toBe(true);

      app.destroy();
      app = mountApp(root, { storage, nextSeed: () => 99 });
      expect(app.getLeaderboard().easy).toHaveLength(3);
    });

    it("switches difficulty tabs", () => {
      storage.setItem(
        LEADERBOARD_KEY,
        JSON.stringify({ hard: [{ seconds: 600, date: "2026-03-04" }] }),
      );
      remount(10);
      button(".leaderboard-toggle").click();
      expect(rows()).toEqual([]);
      tab("hard").click();
      expect(tab("hard").getAttribute("aria-selected")).toBe("true");
      expect(tab("easy").getAttribute("aria-selected")).toBe("false");
      expect(rows()).toEqual(["#1 10:00 4 Mar 2026"]);
    });

    it("updates the open panel when a solve lands", () => {
      remount(42);
      button(".leaderboard-toggle").click();
      solve();
      expect(rows()).toEqual(["#1 0:42 19 Dec 2026"]);
    });

    it("tags shared puzzles as custom", () => {
      remount(30, { ...knownGame(), seed: 0 });
      solve();
      expect(app.getLeaderboard().easy).toEqual([
        { seconds: 30, date: "2026-12-19", seed: 0, custom: true },
      ]);
      button(".leaderboard-toggle").click();
      expect(rows()).toEqual(["#1 0:30 19 Dec 2026 custom"]);
    });

    it("starts from existing best times when there is no leaderboard yet", () => {
      storage.setItem(BEST_TIMES_KEY, JSON.stringify({ easy: 90 }));
      remount(120);
      expect(app.getLeaderboard()).toEqual({ easy: [{ seconds: 90 }] });
      button(".leaderboard-toggle").click();
      expect(rows()).toEqual(["#1 1:30 earlier"]);
      solve();
      expect(rows()).toEqual(["#1 1:30 earlier", "#2 2:00 19 Dec 2026"]);
    });

    const stats = () =>
      [...root.querySelectorAll(".leaderboard-stat")].map((r) =>
        [...r.children].map((c) => c.textContent).join(" "),
      );

    it("counts every solve and shows solved, average and best", () => {
      button(".leaderboard-toggle").click();
      expect(
        root.querySelector<HTMLElement>(".leaderboard-stats")!.hidden,
      ).toBe(true);
      for (let i = 0; i < 12; i++) {
        remount(100 + i * 10);
        solve();
      }
      // 12 solves, only 10 fit on the board, but all count.
      expect(app.getLeaderboard().easy).toHaveLength(10);
      const techniques = { hiddenSingle: 12 };
      expect(app.getStats()).toEqual({
        easy: { solved: 12, total: 1860, techniques },
      });
      expect(JSON.parse(storage.getItem(STATS_KEY)!)).toEqual({
        easy: { solved: 12, total: 1860, techniques },
      });
      button(".leaderboard-toggle").click();
      expect(stats()).toEqual(["Solved 12", "Average 2:35", "Best 1:40"]);
      tab("hard").click();
      expect(
        root.querySelector<HTMLElement>(".leaderboard-stats")!.hidden,
      ).toBe(true);

      app.destroy();
      app = mountApp(root, { storage, nextSeed: () => 99 });
      expect(app.getStats().easy).toEqual({
        solved: 12,
        total: 1860,
        techniques: { hiddenSingle: 12 },
      });
    });

    it("starts stats from the leaderboard when none are saved", () => {
      storage.setItem(
        LEADERBOARD_KEY,
        JSON.stringify({ easy: [{ seconds: 60 }, { seconds: 120 }] }),
      );
      remount(30);
      expect(app.getStats()).toEqual({ easy: { solved: 2, total: 180 } });
      solve();
      button(".leaderboard-toggle").click();
      expect(stats()).toEqual(["Solved 3", "Average 1:10", "Best 0:30"]);
    });

    it("closes with Escape and ignores a corrupt save", () => {
      storage.setItem(LEADERBOARD_KEY, "{oops");
      remount(30);
      button(".leaderboard-toggle").click();
      key("Escape");
      expect(panel().hidden).toBe(true);
      solve();
      expect(app.getLeaderboard().easy).toHaveLength(1);
    });
  });

  describe("sharing", () => {
    const BASE = "https://example.com/p/sudoku/";
    const HARD = HARD_PUZZLE.replace(/\./g, "0");

    function remount(url: string, extra = {}): string[] {
      app.destroy();
      const replaced: string[] = [];
      app = mountApp(root, {
        storage,
        nextSeed: () => 1,
        url,
        replaceUrl: (u) => replaced.push(u),
        ...extra,
      });
      return replaced;
    }

    it("builds a link to the current puzzle under the page's path", () => {
      remount(`${BASE}?x=1#top`);
      expect(app.shareLink()).toBe(`${BASE}?p=${EASY_PUZZLE}`);
      button(".share-toggle").click();
      const panel = root.querySelector<HTMLElement>(".share")!;
      expect(panel.hidden).toBe(false);
      expect(root.querySelector<HTMLInputElement>(".share-link")!.value).toBe(
        app.shareLink(),
      );
      button(".share-close").click();
      expect(panel.hidden).toBe(true);
    });

    it("copies the link to the clipboard", async () => {
      const writeText = vi.fn(() => Promise.resolve());
      remount(BASE, { clipboard: { writeText } });
      button(".share-toggle").click();
      button(".share-copy").click();
      await Promise.resolve();
      await Promise.resolve();
      expect(writeText).toHaveBeenCalledWith(app.shareLink());
      expect(root.querySelector(".share-message")!.textContent).toMatch(
        /copied/,
      );
    });

    it("has no Send button without a native share sheet", () => {
      remount(BASE);
      expect(root.querySelector(".share-send")).toBeNull();
    });

    it("sends the link through the native share sheet", async () => {
      const share = vi.fn((_: ShareData) => Promise.resolve());
      const writeText = vi.fn(() => Promise.resolve());
      remount(BASE, { share, clipboard: { writeText } });
      button(".share-toggle").click();
      button(".share-send").click();
      await Promise.resolve();
      await Promise.resolve();
      expect(share).toHaveBeenCalledWith({
        title: "Sudoku",
        text: "Try this Sudoku!",
        url: app.shareLink(),
      });
      expect(writeText).not.toHaveBeenCalled();
    });

    it("says nothing when the share sheet is closed", async () => {
      const abort = new Error("cancelled");
      abort.name = "AbortError";
      const writeText = vi.fn(() => Promise.resolve());
      remount(BASE, {
        share: () => Promise.reject(abort),
        clipboard: { writeText },
      });
      button(".share-toggle").click();
      button(".share-send").click();
      for (let i = 0; i < 4; i++) await Promise.resolve();
      expect(writeText).not.toHaveBeenCalled();
      expect(root.querySelector(".share-message")!.textContent).toBe("");
    });

    it("copies the link when the share sheet fails", async () => {
      const writeText = vi.fn(() => Promise.resolve());
      remount(BASE, {
        share: () => Promise.reject(new Error("NotAllowedError")),
        clipboard: { writeText },
      });
      button(".share-toggle").click();
      button(".share-send").click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
      expect(writeText).toHaveBeenCalledWith(app.shareLink());
      expect(root.querySelector(".share-message")!.textContent).toMatch(
        /copied/,
      );
    });

    it("opens a puzzle link on start and strips it from the URL", () => {
      const replaced = remount(`${BASE}?p=${HARD}&x=1`);
      expect(app.getState().givens).toEqual(parseGrid(HARD_PUZZLE));
      expect(app.getState().difficulty).toBe("fiendish");
      expect(replaced).toEqual([`${BASE}?x=1`]);
      // The opened puzzle is saved, so a reload resumes it.
      expect(JSON.parse(storage.getItem(STORAGE_KEY)!).givens).toEqual(
        parseGrid(HARD_PUZZLE),
      );
    });

    it("opens a seed link", () => {
      remount(`${BASE}?seed=42&d=medium`);
      const expected = newGame("medium", 42);
      expect(app.getState().givens).toEqual(expected.givens);
      expect(app.getState().seed).toBe(42);
    });

    it("keeps progress when the link is the puzzle being played", () => {
      app.select(2);
      app.input(4);
      remount(`${BASE}?p=${EASY_PUZZLE}`);
      expect(app.getState().values[2]).toBe(4);
      expect(root.querySelector(".status")!.textContent).toMatch(/already/);
    });

    it("asks before a link replaces a game with progress", () => {
      app.select(2);
      app.input(4);
      remount(`${BASE}?p=${HARD}`);
      const confirm = root.querySelector<HTMLElement>(".confirm")!;
      expect(confirm.hidden).toBe(false);
      expect(confirm.textContent).toMatch(/shared fiendish puzzle/);
      expect(app.getState().values[2]).toBe(4);
      button(".confirm-yes").click();
      expect(app.getState().givens).toEqual(parseGrid(HARD_PUZZLE));
    });

    it("reports a bad link and keeps the saved game", () => {
      const replaced = remount(`${BASE}?p=123`);
      expect(app.getState().givens).toEqual(parseGrid(EASY_PUZZLE));
      expect(root.querySelector(".status")!.textContent).toMatch(
        /Couldn't open.*81/,
      );
      expect(replaced).toEqual([BASE]);
    });

    it("leaves the URL alone when it has no puzzle", () => {
      expect(remount(`${BASE}?x=1`)).toEqual([]);
    });

    it("plays a pasted puzzle from the panel", () => {
      button(".share-toggle").click();
      const input = root.querySelector<HTMLTextAreaElement>(".share-input")!;
      const message = root.querySelector(".share-message")!;
      input.value = "not a puzzle";
      button(".share-play").click();
      expect(message.textContent).toMatch(/81/);
      input.value = ".".repeat(81);
      button(".share-play").click();
      expect(message.textContent).toMatch(/more than one solution/);
      input.value = HARD_PUZZLE.match(/.{9}/g)!.join("\n");
      button(".share-play").click();
      expect(root.querySelector<HTMLElement>(".share")!.hidden).toBe(true);
      expect(app.getState().givens).toEqual(parseGrid(HARD_PUZZLE));
      expect(app.getState().elapsed).toBe(0);
      expect(button(".undo").disabled).toBe(true);
    });

    it("does not treat typing in the panel as moves", () => {
      button(".share-toggle").click();
      app.select(2);
      const input = root.querySelector<HTMLTextAreaElement>(".share-input")!;
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "4", bubbles: true }),
      );
      expect(app.getState().values[2]).toBe(0);
    });

    it("openPuzzle asks first when there is progress", () => {
      app.select(2);
      app.input(4);
      expect(app.openPuzzle(`?seed=3&d=easy`)).toBeNull();
      expect(root.querySelector<HTMLElement>(".confirm")!.hidden).toBe(false);
      button(".confirm-no").click();
      expect(app.getState().values[2]).toBe(4);
    });

    describe("challenges and co-op", () => {
      const status = () => root.querySelector(".status")!.textContent;
      const target = () => root.querySelector<HTMLElement>(".target")!;
      function solveRest(): void {
        const solution = parseGrid(EASY_SOLUTION);
        for (let i = 0; i < 81; i++) {
          if (app.getState().values[i] !== 0) continue;
          app.select(i);
          app.input(solution[i]!);
        }
      }
      function withTime(seconds: number): void {
        // Solve with a known clock: save the game with that time and reload.
        storage.setItem(
          STORAGE_KEY,
          serializeGame({ ...app.getState(), elapsed: seconds }),
        );
        remount(BASE);
      }

      it("leaves the time out of the link after a hinted solve", () => {
        storage.setItem(
          STORAGE_KEY,
          serializeGame({ ...knownGame(), hints: 2 }),
        );
        remount(BASE);
        withTime(9);
        solveRest();
        expect(app.getState().hints).toBe(2);
        expect(app.challengeLink()).not.toMatch(/vs=/);
        button(".challenge-button").click();
        expect(root.querySelector(".share-hint")!.textContent).toMatch(/hints/);
      });

      it("challenges a friend with your solve time and name", () => {
        storage.setItem(STORAGE_KEY, serializeGame(knownGame()));
        remount(BASE);
        app.setName("  Dan ");
        expect(storage.getItem(NAME_KEY)).toBe("Dan");
        // Before solving, the link is a race: no time, the cells filled so far.
        expect(app.challengeLink()).toBe(
          `${BASE}?p=${EASY_PUZZLE}&by=Dan&f=30`,
        );
        expect(button(".challenge-button").hidden).toBe(true);
        withTime(272);
        solveRest();
        expect(app.challengeLink()).toBe(
          `${BASE}?p=${EASY_PUZZLE}&vs=272&by=Dan`,
        );
        const challenge = button(".challenge-button");
        expect(challenge.hidden).toBe(false);
        challenge.click();
        expect(root.querySelector<HTMLElement>(".share")!.hidden).toBe(false);
        expect(root.querySelector<HTMLInputElement>(".share-link")!.value).toBe(
          app.challengeLink(),
        );
        expect(root.querySelector(".share-hint")!.textContent).toMatch(/4:32/);
        const name = root.querySelector<HTMLInputElement>(".share-name")!;
        expect(name.value).toBe("Dan");
        name.value = "Sam";
        name.dispatchEvent(new Event("input"));
        expect(root.querySelector<HTMLInputElement>(".share-link")!.value).toBe(
          `${BASE}?p=${EASY_PUZZLE}&vs=272&by=Sam`,
        );
      });

      it("opens a challenge link, shows the target and the result", () => {
        storage.setItem(STORAGE_KEY, serializeGame(newGame("medium", 42)));
        const replaced = remount(`${BASE}?p=${EASY_PUZZLE}&vs=272&by=Dan`);
        expect(replaced).toEqual([BASE]);
        expect(app.getState().challenge).toEqual({ time: 272, name: "Dan" });
        expect(target().hidden).toBe(false);
        expect(target().textContent).toBe("Beat Dan: 4:32");
        withTime(231);
        expect(target().textContent).toBe("Beat Dan: 4:32"); // saved
        solveRest();
        expect(target().hidden).toBe(true);
        expect(status()).toMatch(/Solved in 3:51!.*You beat Dan by 0:41!/);
      });

      it("reports a loss", () => {
        remount(`${BASE}?p=${EASY_PUZZLE}&vs=100`);
        expect(target().textContent).toBe("Beat 1:40");
        withTime(112);
        solveRest();
        expect(status()).toMatch(/Your friend was faster by 0:12\./);
      });

      it("asks before a challenge replaces a game with progress", () => {
        storage.setItem(STORAGE_KEY, serializeGame(newGame("medium", 42)));
        remount(BASE);
        app.select(app.getState().values.indexOf(0));
        app.input(1);
        remount(`${BASE}?p=${EASY_PUZZLE}&vs=100&by=Dan`);
        expect(root.querySelector(".confirm")!.textContent).toMatch(
          /Take on Dan's easy challenge\?/,
        );
        button(".confirm-yes").click();
        expect(app.getState().challenge).toEqual({ time: 100, name: "Dan" });
      });

      it("adds a reply to the puzzle already solved", () => {
        withTime(200);
        solveRest();
        remount(`${BASE}?p=${EASY_PUZZLE}&vs=260&by=Sam`);
        expect(app.getState().values).toEqual(parseGrid(EASY_SOLUTION));
        expect(status()).toMatch(/You beat Sam by 1:00!/);
      });

      it("keeps the challenge through undo", () => {
        remount(`${BASE}?p=${EASY_PUZZLE}&vs=100&by=Dan`);
        app.select(2);
        app.input(4);
        app.undo();
        expect(app.getState().challenge).toEqual({ time: 100, name: "Dan" });
      });

      it("passes the board to a friend and back (co-op)", () => {
        app.select(2);
        app.input(4);
        app.setNotesMode(true);
        app.select(3);
        app.input(6);
        const link = app.progressLink();
        expect(link).toMatch(/&v=\d{81}&n=[\w-]{122}/);
        button(".share-toggle").click();
        button('.share-mode[data-mode="progress"]').click();
        expect(root.querySelector<HTMLInputElement>(".share-link")!.value).toBe(
          link,
        );
        const mine = app.getState();

        // The friend has nothing saved yet: the board opens straight away.
        storage = new MemoryStorage();
        remount(link);
        expect(app.getState().values).toEqual(mine.values);
        expect(app.getState().notes).toEqual(mine.notes);
        app.setNotesMode(false);
        app.select(5);
        app.input(8);
        const back = app.progressLink();

        // Back on the first phone: same puzzle, so ask before loading it.
        storage.setItem(STORAGE_KEY, serializeGame(mine));
        remount(back);
        expect(root.querySelector(".confirm")!.textContent).toMatch(
          /shared progress/,
        );
        button(".confirm-yes").click();
        expect(app.getState().values[5]).toBe(8);
        expect(app.getState().values[2]).toBe(4);
      });

      it("reports progress that doesn't fit the puzzle", () => {
        const bad = "1" + EASY_PUZZLE.slice(1).replace(/\./g, "0");
        remount(`${BASE}?p=${EASY_PUZZLE}&v=${bad}`);
        expect(status()).toMatch(/Couldn't open.*match/);
      });
    });
  });

  it("links to the privacy policy with a relative URL", () => {
    const link = root.querySelector<HTMLAnchorElement>(
      ".footer a.privacy-link",
    )!;
    expect(link.textContent).toBe("Privacy");
    expect(link.getAttribute("href")).toBe("./privacy.html");
  });

  it("shows the package version in the footer", () => {
    const version = root.querySelector<HTMLElement>(".footer .app-version")!;
    expect(version.textContent).toBe(`v${pkg.version}`);
    expect(version.previousElementSibling?.matches("a.privacy-link")).toBe(
      true,
    );
  });

  describe("themes", () => {
    const html = document.documentElement;
    const picker = () => root.querySelector<HTMLSelectElement>(".theme")!;

    afterEach(() => delete html.dataset.theme);

    it("starts on the automatic theme", () => {
      expect(app.getTheme()).toBe("auto");
      expect(html.dataset.theme).toBe("auto");
      expect(picker().value).toBe("auto");
      expect([...picker().options].map((o) => o.value)).toEqual([
        "auto",
        "light",
        "dark",
        "sepia",
        "contrast",
      ]);
    });

    it("switches and saves the theme from the picker", () => {
      picker().value = "dark";
      picker().dispatchEvent(new Event("change"));
      expect(app.getTheme()).toBe("dark");
      expect(html.dataset.theme).toBe("dark");
      expect(storage.getItem(THEME_KEY)).toBe("dark");
    });

    it("restores the saved theme and ignores unknown ones", () => {
      app.setTheme("sepia");
      app.destroy();
      app = mountApp(root, { storage });
      expect(app.getTheme()).toBe("sepia");
      expect(picker().value).toBe("sepia");
      expect(html.dataset.theme).toBe("sepia");

      storage.setItem(THEME_KEY, "neon");
      app.destroy();
      app = mountApp(root, { storage });
      expect(app.getTheme()).toBe("auto");
    });

    it("can put the theme on another element", () => {
      const target = document.createElement("div");
      app.destroy();
      storage.setItem(THEME_KEY, "contrast");
      app = mountApp(root, { storage, themeRoot: target });
      expect(target.dataset.theme).toBe("contrast");
    });

    it("colours the phone status bar to match the theme", () => {
      const meta = (media: string) => {
        const m = document.createElement("meta");
        m.name = "theme-color";
        m.media = `(prefers-color-scheme: ${media})`;
        document.head.append(m);
        return m;
      };
      const light = meta("light");
      const dark = meta("dark");
      try {
        app.destroy();
        app = mountApp(root, { storage });
        expect([light.content, dark.content]).toEqual(["#f8fafc", "#0f172a"]);
        app.setTheme("sepia");
        expect([light.content, dark.content]).toEqual(["#f4ecd8", "#f4ecd8"]);
        picker().value = "dark";
        picker().dispatchEvent(new Event("change"));
        expect([light.content, dark.content]).toEqual(["#0f172a", "#0f172a"]);
        app.setTheme("auto");
        expect([light.content, dark.content]).toEqual(["#f8fafc", "#0f172a"]);
      } finally {
        light.remove();
        dark.remove();
      }
    });

    it("hands the status bar colours to the native app", () => {
      const seen: { light: string; dark: string }[] = [];
      app.destroy();
      storage.setItem(THEME_KEY, "sepia");
      app = mountApp(root, { storage, statusBar: (c) => seen.push(c) });
      expect(seen).toEqual([{ light: "#f4ecd8", dark: "#f4ecd8" }]);
      app.setTheme("auto");
      expect(seen.at(-1)).toEqual({ light: "#f8fafc", dark: "#0f172a" });
    });
  });
});

/** The live server in memory: the real room logic behind fake WebSockets. */
class FakeLiveServer {
  rooms = new Map<string, { room: Room; sockets: Set<FakeSocket> }>();
  connect = (url: string): SocketLike => {
    const u = new URL(url);
    const code = u.pathname.split("/").pop()!;
    const id = u.searchParams.get("id")!;
    if (!this.rooms.has(code))
      this.rooms.set(code, { room: new Room(), sockets: new Set() });
    const entry = this.rooms.get(code)!;
    const socket = new FakeSocket(this, entry, id);
    this.sockets.push(socket);
    queueMicrotask(() => {
      socket.readyState = 1;
      socket.onopen?.(new Event("open"));
      const { welcome, joined } = entry.room.join(id);
      for (const other of entry.sockets) other.deliver(joined);
      entry.sockets.add(socket);
      socket.deliver(welcome);
    });
    return socket;
  };
  /** Everything the server relayed (to check what races share). */
  relayed: string[] = [];
  /** Every socket ever opened, oldest first. */
  sockets: FakeSocket[] = [];
}

class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  constructor(
    private server: FakeLiveServer,
    private entry: { room: Room; sockets: Set<FakeSocket> },
    private id: string,
  ) {}
  send(data: string): void {
    const result = this.entry.room.receive(this.id, data);
    if (!result) return;
    this.server.relayed.push(result.out);
    for (const s of this.entry.sockets) s.deliver(result.out);
  }
  close(): void {
    this.readyState = 3;
    if (!this.entry.sockets.delete(this)) return;
    const left = this.entry.room.leave(this.id);
    if (left) for (const s of this.entry.sockets) s.deliver(left);
  }
  /** The network drops: the server sees the player leave, the client a close. */
  drop(): void {
    this.close();
    this.onclose?.({} as CloseEvent);
  }
  deliver(text: string): void {
    queueMicrotask(() => {
      if (this.readyState === 1)
        this.onmessage?.({ data: text } as MessageEvent);
    });
  }
}

/** Let queued socket messages arrive. */
async function flush(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
}

describe("live play", () => {
  const BASE = "https://example.com/p/sudoku/";
  let server: FakeLiveServer;
  let friendRoot: HTMLElement;
  let friend: AppHandle | null;
  let friendStorage: MemoryStorage;

  function seq(start: number): () => number {
    let x = start;
    return () => (x = (x * 9301 + 49297) % 233280) / 233280;
  }

  function mountHost(url = BASE, nextSeed = () => 1): void {
    app.destroy();
    app = mountApp(root, {
      storage,
      nextSeed,
      url,
      liveServer: "wss://live.test",
      createSocket: server.connect,
      random: seq(1),
    });
  }

  function mountFriend(
    url = BASE,
    extra: Partial<Parameters<typeof mountApp>[1]> = {},
  ): AppHandle {
    friend?.destroy();
    friend = mountApp(friendRoot, {
      storage: friendStorage,
      nextSeed: () => 7,
      url,
      replaceUrl: () => {},
      liveServer: "wss://live.test",
      createSocket: server.connect,
      random: seq(2),
      ...extra,
    });
    return friend;
  }

  const leaders = (r: HTMLElement) =>
    [...r.querySelectorAll(".leaders-text > span")].map((e) => e.textContent);
  const leading = (r: HTMLElement) =>
    r.querySelector(".racer.leading")?.textContent ?? null;
  const statusOf = (r: HTMLElement) => r.querySelector(".status")!.textContent;
  const solution = parseGrid(EASY_SOLUTION);

  function solveAll(a: AppHandle): void {
    for (let i = 0; i < 81; i++) {
      if (a.getState().values[i] === solution[i]) continue;
      a.select(i);
      a.input(solution[i]!);
    }
  }

  beforeEach(() => {
    server = new FakeLiveServer();
    friendRoot = document.createElement("div");
    document.body.append(friendRoot);
    friendStorage = new MemoryStorage();
    friend = null;
  });

  afterEach(() => {
    friend?.destroy();
    friendRoot.remove();
  });

  it("hides the live modes when there is no live server", () => {
    button(".share-toggle").click();
    button('.share-mode[data-mode="progress"]').click();
    expect(root.querySelector<HTMLElement>(".coop-modes")!.hidden).toBe(true);
    expect(root.querySelector<HTMLElement>(".live")!.hidden).toBe(true);
    expect(app.joinRoom("KXQB")).toMatch(/isn't switched on/);
  });

  describe("protocol versions", () => {
    const NEWER = PROTOCOL_VERSION + 1;

    /** A player on a newer app, talking to the room directly. */
    async function futurePlayer(code: string, id = "zzzz9999") {
      const socket = server.connect(`wss://live.test/room/${code}?id=${id}`);
      await flush();
      return (msg: object) => socket.send(JSON.stringify({ ...msg, v: NEWER }));
    }

    it("offers the Update bar when reloading can fetch the newer version", async () => {
      const reload = vi.fn();
      const send = await futurePlayer("KXQB");
      send({ ...setupMessage("race", knownGame()) });
      mountFriend(`${BASE}?room=KXQB`, { reload });
      await flush();
      const bar = friendRoot.querySelector<HTMLElement>(".update")!;
      expect(bar.hidden).toBe(false);
      expect(bar.textContent).toContain("play live");
      friendRoot.querySelector<HTMLElement>(".update-reload")!.click();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("doesn't offer it inside the app, where Reload changes nothing", async () => {
      const send = await futurePlayer("KXQB");
      send({ ...setupMessage("race", knownGame()) });
      mountFriend(`${BASE}?room=KXQB`, {
        reload: vi.fn(),
        reloadUpdates: false,
      });
      await flush();
      expect(friendRoot.querySelector<HTMLElement>(".update")!.hidden).toBe(
        true,
      );
    });

    it("won't join a room opened with a newer app, and tells its host", async () => {
      const send = await futurePlayer("KXQB");
      send({ ...setupMessage("race", knownGame()) });
      send({ type: "hello", name: "Kim" });
      const f = mountFriend(`${BASE}?room=KXQB`);
      await flush();
      expect(f.getRoom()).toBeNull();
      expect(statusOf(friendRoot)).toBe(
        "Update the app to play live: room KXQB was opened with a newer version.",
      );
      // It said hello (with its version) on the way out, so the host knows.
      const hello = server.relayed.map((t) => JSON.parse(t)).at(-1);
      expect(hello).toMatchObject({ type: "hello", v: PROTOCOL_VERSION });
    });

    it("ignores a newer player who joins, and says why", async () => {
      mountHost();
      app.startRoom("race");
      const code = app.getRoom()!.code;
      await flush();
      const send = await futurePlayer(code);
      send({ type: "hello", name: "Kim" });
      send({ type: "progress", filled: 50 });
      await flush();
      expect(app.getRoom()).toEqual({ code, mode: "race" });
      expect(statusOf(root)).toBe(
        "Kim has a newer version of the app. Update to play live together.",
      );
      // Still waiting: Kim doesn't count as a racer.
      expect(leaders(root)).toEqual([
        `Room ${code}: waiting for a friend to join…`,
      ]);
    });

    it("leaves when the live server speaks a newer version", async () => {
      app.destroy();
      app = mountApp(root, {
        storage,
        nextSeed: () => 1,
        liveServer: "wss://live.test",
        random: () => 0.5,
        createSocket: () => {
          const socket: SocketLike = {
            readyState: 0,
            send: () => {},
            close: () => {},
            onopen: null,
            onmessage: null,
            onclose: null,
            onerror: null,
          };
          queueMicrotask(() => {
            (socket as { readyState: number }).readyState = 1;
            socket.onopen?.(new Event("open"));
            socket.onmessage?.({
              data: JSON.stringify({
                type: "welcome",
                log: [],
                online: [],
                v: NEWER,
              }),
            } as MessageEvent);
          });
          return socket;
        },
      });
      expect(app.joinRoom("ABCD")).toBeNull();
      await flush();
      expect(app.getRoom()).toBeNull();
      expect(statusOf(root)).toBe(
        "Update the app to play live: the live server has a newer version.",
      );
    });
  });

  it("races live, showing who is ahead by correct cells only", async () => {
    mountHost();
    app.setName("Dan");
    button(".share-toggle").click();
    button('.share-mode[data-mode="progress"]').click();
    const picker = [...root.querySelectorAll(".coop-mode")];
    expect(picker.map((b) => b.textContent)).toEqual([
      "Live race",
      "Live co-op",
      "Pass the board",
    ]);
    expect(picker[0]!.getAttribute("aria-selected")).toBe("true");
    button(".live-start").click();
    const code = app.getRoom()!.code;
    expect(app.getRoom()).toEqual({ code, mode: "race" });
    expect(app.roomLink()).toBe(`${BASE}?room=${code}`);
    expect(root.querySelector<HTMLInputElement>(".share-link")!.value).toBe(
      app.roomLink(),
    );
    expect(root.querySelector(".live-room")!.textContent).toContain(code);
    await flush();

    // Nobody has joined: the board waits.
    expect(leaders(root)).toEqual([
      `Room ${code}: waiting for a friend to join…`,
    ]);
    app.select(2);
    app.input(4);
    expect(app.getState().values[2]).toBe(0);
    expect(statusOf(root)).toMatch(/starts when your friend joins/);

    // The friend opens the link (with a different game saved, no progress).
    friendStorage.setItem(STORAGE_KEY, serializeGame(newGame("medium", 5)));
    friendStorage.setItem(NAME_KEY, "Sam");
    const f = mountFriend(`${BASE}?room=${code}`);
    await flush();
    expect(f.getRoom()).toEqual({ code, mode: "race" });
    expect(f.getState().givens).toEqual(parseGrid(EASY_PUZZLE));
    expect(statusOf(friendRoot)).toMatch(/race is on against Dan/);
    expect(leaders(friendRoot)).toEqual(["You 30/81", "Dan 30/81"]);
    expect(leaders(root)).toEqual(["You 30/81", "Sam 30/81"]);
    expect(statusOf(root)).toMatch(/Sam joined\. Go!/);

    // A right digit counts, a wrong one doesn't.
    app.select(2);
    app.input(4);
    f.select(2);
    f.input(9);
    await flush();
    expect(leaders(friendRoot)).toEqual(["You 30/81", "Dan 31/81"]);
    expect(leading(friendRoot)).toBe("Dan 31/81");
    expect(leading(root)).toBe("You 31/81");
    // Only counts travel, never the digits.
    expect(server.relayed.some((m) => m.includes('"move"'))).toBe(false);

    solveAll(app);
    await flush();
    expect(statusOf(root)).toMatch(/You won the race! 🏁/);
    expect(statusOf(friendRoot)).toMatch(/Dan finished in 0:00\. Keep going!/);
    expect(leading(friendRoot)).toBe("Dan ✓ 0:00");
    solveAll(f);
    await flush();
    expect(statusOf(friendRoot)).toMatch(/Dan won the race in 0:00\./);
  });

  const rematchButton = (r: HTMLElement) =>
    r.querySelector<HTMLButtonElement>(".live-rematch")!;

  /** Dan hosts a race (seeds 1, 2, ...), Sam joins it. */
  async function startRace(): Promise<{ f: AppHandle; code: string }> {
    let seed = 1;
    mountHost(BASE, () => seed++);
    app.setName("Dan");
    app.startRoom("race");
    const code = app.getRoom()!.code;
    await flush();
    friendStorage.setItem(NAME_KEY, "Sam");
    const f = mountFriend(`${BASE}?room=${code}`);
    await flush();
    return { f, code };
  }

  it("rematches in the next room without swapping codes", async () => {
    const { f, code } = await startRace();
    expect(rematchButton(root).hidden).toBe(true);
    solveAll(app);
    await flush();
    // Once someone has finished, both can ask for a rematch.
    expect(rematchButton(root).hidden).toBe(false);
    expect(rematchButton(root).textContent).toBe("Rematch");
    expect(rematchButton(friendRoot).hidden).toBe(false);
    const first = app.getState().givens;

    rematchButton(root).click();
    await flush();
    const next = nextRoomCode(code);
    expect(app.getRoom()).toEqual({ code: next, mode: "race" });
    expect(app.getState().givens).not.toEqual(first);
    expect(app.getState().difficulty).toBe("easy");
    expect(statusOf(root)).toMatch(
      /Rematch! The race starts when your friend joins/,
    );
    expect(rematchButton(root).hidden).toBe(true);
    // Sam, still in the old room, hears about it...
    expect(statusOf(friendRoot)).toMatch(/Dan wants a rematch/);
    expect(rematchButton(friendRoot).textContent).toBe("Join rematch");
    // ...without counting as a player in the new room.
    expect(leaders(root)).toEqual([
      `Room ${next}: waiting for a friend to join…`,
    ]);

    rematchButton(friendRoot).click();
    await flush();
    expect(f.getRoom()).toEqual({ code: next, mode: "race" });
    expect(f.getState().givens).toEqual(app.getState().givens);
    expect(statusOf(friendRoot)).toMatch(/race is on against Dan/);
    expect(statusOf(root)).toMatch(/Sam joined\. Go!/);
    expect(leaders(root).map((t) => t!.split(" ")[0])).toEqual(["You", "Sam"]);
    expect(JSON.parse(storage.getItem(LIVE_KEY)!).room).toBe(next);
  });

  it("lets the loser give up, stopping the clock and the board", async () => {
    // Only the clock is faked: the fake sockets still need real timeouts.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const { f } = await startRace();
      const giveUp = (r: HTMLElement) =>
        r.querySelector<HTMLButtonElement>(".live-give-up")!;
      expect(giveUp(friendRoot).hidden).toBe(true);
      f.giveUp(); // nobody has won yet: nothing happens
      vi.advanceTimersByTime(5_000);
      expect(f.getState().elapsed).toBe(5);

      solveAll(app);
      await flush();
      // The winner has nothing to give up; the loser does.
      expect(giveUp(root).hidden).toBe(true);
      expect(giveUp(friendRoot).hidden).toBe(false);
      vi.advanceTimersByTime(3_000);
      expect(f.getState().elapsed).toBe(8);

      giveUp(friendRoot).click();
      expect(giveUp(friendRoot).hidden).toBe(true);
      expect(statusOf(friendRoot)).toMatch(
        /You gave up at 30\/81\. Dan won the race in 0:05\./,
      );
      expect(leaders(friendRoot)).toEqual([
        "You (gave up) 30/81",
        "Dan ✓ 0:05",
      ]);
      await flush();
      // The winner is told.
      expect(statusOf(root)).toMatch(/gave up\./);
      expect(leaders(root)[1]).toMatch(/\(gave up\)$/);
      // The clock has stopped and the board takes no more digits.
      vi.advanceTimersByTime(10_000);
      expect(f.getState().elapsed).toBe(8);
      const empty = f.getState().values.indexOf(0);
      f.select(empty);
      f.input(solution[empty]!);
      expect(f.getState().values[empty]).toBe(0);
      expect(
        friendRoot.querySelector<HTMLButtonElement>(".hint")!.disabled,
      ).toBe(true);
      // A rematch is still on offer.
      expect(rematchButton(friendRoot).hidden).toBe(false);

      // A reload remembers it.
      expect(JSON.parse(friendStorage.getItem(LIVE_KEY)!).gaveUp).toBe(true);
      mountFriend();
      await flush();
      vi.advanceTimersByTime(10_000);
      expect(friend!.getState().elapsed).toBe(8);
      expect(leaders(friendRoot)[0]).toBe("You (gave up) 30/81");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says how far behind the loser finished", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const { f } = await startRace();
      solveAll(app);
      await flush();
      vi.advanceTimersByTime(42_000);
      solveAll(f);
      await flush();
      expect(statusOf(friendRoot)).toMatch(
        /Dan won the race in 0:00, 0:42 ahead of you\./,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends up in one rematch when both ask at once", async () => {
    const { f } = await startRace();
    solveAll(app);
    solveAll(f);
    await flush();
    app.rematch();
    f.rematch();
    await flush();
    await flush();
    expect(f.getRoom()!.code).toBe(app.getRoom()!.code);
    expect(f.getState().givens).toEqual(app.getState().givens);
    expect(leaders(root).map((t) => t!.split(" ")[0])).toEqual(["You", "Sam"]);
    expect(leaders(friendRoot).map((t) => t!.split(" ")[0])).toEqual([
      "You",
      "Dan",
    ]);
  });

  it("plays co-op live on one board, with partner cursors and own undo", async () => {
    let game = setCell(knownGame(), 2, 4);
    game = toggleNote(game, 3, 6);
    storage.setItem(STORAGE_KEY, serializeGame(game));
    mountHost();
    app.setName("Dan");
    app.startRoom("coop");
    const code = app.getRoom()!.code;
    // Co-op keeps the board as it is.
    expect(app.getState().values[2]).toBe(4);
    await flush();
    expect(leaders(root)).toEqual([`Room ${code}: waiting for a friend…`]);
    app.select(10); // before the friend is there

    // The friend has progress of their own, so is asked first.
    friendStorage.setItem(STORAGE_KEY, serializeGame(newGame("medium", 5)));
    const f = mountFriend();
    const g = f.getState();
    f.select(g.values.indexOf(0));
    f.input(1);
    expect(f.joinRoom(code.toLowerCase())).toBeNull();
    await flush();
    expect(friendRoot.querySelector(".confirm")!.textContent).toMatch(
      /Join Dan's live co-op game\?/,
    );
    const yes = friendRoot.querySelector<HTMLButtonElement>(".confirm-yes")!;
    expect(yes.textContent).toBe("Join");
    yes.click();
    await flush();
    expect(f.getState().values).toEqual(app.getState().values);
    expect(f.getState().notes).toEqual(app.getState().notes);
    expect(leaders(root)).toEqual(["Co-op with your friend · 31/81"]);
    expect(
      friendRoot.querySelector('.cell[data-index="10"]')!.classList,
    ).toContain("partner");

    // Moves go both ways.
    f.select(4);
    f.input(7);
    await flush();
    expect(app.getState().values[4]).toBe(7);
    app.select(5);
    app.input(8);
    await flush();
    expect(f.getState().values[5]).toBe(8);
    // Each sees where the other is.
    expect(
      friendRoot.querySelector('.cell[data-index="5"]')!.classList,
    ).toContain("partner");
    expect(root.querySelector('.cell[data-index="4"]')!.classList).toContain(
      "partner",
    );

    // Undo takes back only my own move, on both boards.
    app.undo();
    await flush();
    expect(app.getState().values[5]).toBe(0);
    expect(app.getState().values[4]).toBe(7);
    expect(f.getState().values[5]).toBe(0);

    // A reload rejoins the room and catches up on missed moves.
    expect(JSON.parse(storage.getItem(LIVE_KEY)!).room).toBe(code);
    app.destroy();
    f.select(6);
    f.input(2);
    await flush();
    mountHost();
    await flush();
    expect(app.getRoom()).toEqual({ code, mode: "coop" });
    expect(app.getState().values[6]).toBe(2);
    expect(app.getState().values[4]).toBe(7);

    // Finishing together.
    solveAll(f);
    await flush();
    expect(statusOf(root)).toMatch(/Solved together with/);
    expect(statusOf(root)).toMatch(/Cells placed: .*\d/);

    // Leaving forgets the room.
    button(".live-leave").click();
    expect(app.getRoom()).toBeNull();
    expect(storage.getItem(LIVE_KEY)).toBe("");
  });

  it("shows when a connection drops and comes back", async () => {
    mountHost();
    app.setName("Dan");
    app.startRoom("coop");
    await flush();
    const f = mountFriend();
    f.setName("Ann");
    f.joinRoom(app.getRoom()!.code);
    await flush();
    expect(leaders(root)).toEqual(["Co-op with Ann · 30/81"]);
    expect(leaders(friendRoot)).toEqual(["Co-op with Dan · 30/81"]);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      server.sockets[0]!.drop();
      expect(leaders(root)).toEqual([
        "Co-op with Ann · 30/81",
        "Reconnecting…",
      ]);
      expect(root.querySelector(".live-status.reconnecting")).not.toBeNull();
      await vi.advanceTimersByTimeAsync(0);
      expect(leaders(friendRoot)).toEqual(["Co-op with Dan (offline) · 30/81"]);

      // A move made while offline waits, then arrives on reconnect.
      const cell = app.getState().values.indexOf(0);
      app.select(cell);
      app.input(solution[cell]!);
      await vi.advanceTimersByTimeAsync(0);
      expect(f.getState().values[cell]).toBe(0);

      await vi.advanceTimersByTimeAsync(1000);
    } finally {
      vi.useRealTimers();
    }
    await flush();
    expect(leaders(root)).toEqual(["Co-op with Ann · 31/81", "You 1"]);
    expect(leaders(friendRoot)).toEqual([
      "Co-op with Dan · 31/81",
      "You 0",
      "Dan 1",
    ]);
  });

  it("leaves the room when the friend says no", async () => {
    mountHost();
    app.startRoom("coop");
    const code = app.getRoom()!.code;
    friendStorage.setItem(STORAGE_KEY, serializeGame(newGame("medium", 5)));
    const f = mountFriend();
    f.select(f.getState().values.indexOf(0));
    f.input(1);
    // A pasted room link works too.
    expect(f.openPuzzle(`${BASE}?room=${code}`)).toBeNull();
    await flush();
    friendRoot.querySelector<HTMLButtonElement>(".confirm-no")!.click();
    expect(f.getRoom()).toBeNull();
    expect(f.getState().difficulty).toBe("medium");
    expect(f.joinRoom("nope")).toMatch(/room code/);
  });

  it("shows who is ahead from a race link sent mid-game", () => {
    mountHost(`${BASE}?p=${EASY_PUZZLE}&by=Dan&f=41`);
    expect(leaders(root)).toEqual([
      "You 30/81",
      "Dan 41/81",
      "(their count when they sent the link)",
    ]);
    expect(leading(root)).toBe("Dan 41/81");
    expect(root.querySelector<HTMLElement>(".target")!.hidden).toBe(true);
    expect(root.querySelector<HTMLElement>(".live-leave")!.hidden).toBe(true);
  });
});

describe("generating off the main thread", () => {
  /** A `generate` option whose puzzles arrive only when released. */
  function slowGenerator() {
    const calls: {
      difficulty: Difficulty;
      seed: number;
      release: () => void;
      fail: () => void;
    }[] = [];
    const generate: GenerateFn = (difficulty, seed) =>
      new Promise((resolve, reject) => {
        calls.push({
          difficulty,
          seed,
          release: () => resolve(generatePuzzle(difficulty, seed)),
          fail: () => reject(new Error("worker gone")),
        });
      });
    return { generate, calls };
  }

  let seed = 0;
  function mountSlow(generate: GenerateFn, now?: () => Date): void {
    app.destroy();
    root.replaceChildren();
    seed = 100;
    app = mountApp(root, { storage, nextSeed: () => ++seed, generate, now });
  }

  it("makes the next puzzle ahead of time and starts it from there", async () => {
    const { generate, calls } = slowGenerator();
    mountSlow(generate);
    // The saved game is easy: its next puzzle is made straight away.
    expect(calls.map((c) => [c.difficulty, c.seed])).toEqual([["easy", 101]]);
    // Picking a level starts on that one too.
    const select = root.querySelector<HTMLSelectElement>(".difficulty")!;
    select.value = "beginner";
    select.dispatchEvent(new Event("change"));
    expect(calls[1]).toMatchObject({ difficulty: "beginner", seed: 102 });

    const before = app.getState();
    button(".new-game").click();
    // Not ready yet: the old board stays, on hold.
    expect(app.getState()).toBe(before);
    expect(root.querySelector(".app")!.classList.contains("generating")).toBe(
      true,
    );
    expect(root.querySelector(".status")!.textContent).toMatch(/Making/);
    cell(2).click();
    app.input(4);
    expect(app.getState()).toBe(before);

    calls[1]!.release();
    await flush();
    expect(app.getState().difficulty).toBe("beginner");
    expect(app.getState().seed).toBe(102);
    expect(app.getState().givens).toEqual(
      generatePuzzle("beginner", 102).puzzle,
    );
    expect(root.querySelector(".app")!.classList.contains("generating")).toBe(
      false,
    );
    // ...and the next beginner puzzle is already on its way.
    expect(calls[2]).toMatchObject({ difficulty: "beginner", seed: 103 });
  });

  it("drops a puzzle that arrives after another game started", async () => {
    const { generate, calls } = slowGenerator();
    mountSlow(generate);
    app.requestNewGame("easy"); // takes the prefetched easy (call 0)
    app.newGame("beginner"); // supersedes it (call 1)
    calls[0]!.release();
    await flush();
    expect(app.getState().difficulty).toBe("easy");
    expect(app.getState().seed).toBe(0); // still the saved game
    calls[1]!.release();
    await flush();
    expect(app.getState().difficulty).toBe("beginner");
  });

  it("says so when no puzzle can be made", async () => {
    const { generate, calls } = slowGenerator();
    mountSlow(generate);
    const before = app.getState();
    app.requestNewGame("easy");
    calls[0]!.fail();
    await flush();
    expect(app.getState()).toBe(before);
    expect(root.querySelector(".status")!.textContent).toMatch(
      /Couldn't make a puzzle: worker gone/,
    );
    cell(2).click();
    app.input(4);
    expect(app.getState().values[2]).toBe(4);
  });

  it("generates the daily puzzle with the day's seed", async () => {
    const { generate, calls } = slowGenerator();
    const day = "2026-12-21"; // a Monday: easy
    mountSlow(generate, () => new Date(2026, 11, 21, 10, 30));
    app.playDaily();
    const call = calls.find((c) => c.seed === dailySeed(day))!;
    expect(call.difficulty).toBe("easy");
    call.release();
    await flush();
    expect(app.getState()).toEqual(dailyGame(day));
  });

  it("makes today's daily ahead of time once the next puzzle is ready", async () => {
    const { generate, calls } = slowGenerator();
    const day = "2026-12-19"; // a Saturday: hard
    mountSlow(generate, () => new Date(2026, 11, 19, 10, 30));
    // The level's next puzzle goes first (the worker does one at a time).
    expect(calls.map((c) => c.seed)).toEqual([101]);
    calls[0]!.release();
    await flush();
    expect(calls[1]).toMatchObject({
      difficulty: "hard",
      seed: dailySeed(day),
    });
    calls[1]!.release();
    await flush();
    app.playDaily();
    await flush();
    expect(app.getState()).toEqual(dailyGame(day));
    expect(calls).toHaveLength(3); // no second daily, just the next hard one
    expect(calls[2]).toMatchObject({ difficulty: "hard", seed: 102 });
    // Replaying it later reuses the same puzzle.
    app.newGame("easy");
    calls.find((c) => c.difficulty === "easy")!.release();
    await flush();
    expect(app.getState().daily).toBeUndefined();
    app.playDaily();
    await flush();
    expect(app.getState().daily).toBe(day);
    expect(calls.some((c, i) => i > 2 && c.seed === dailySeed(day))).toBe(
      false,
    );
  });

  it("makes the new day's daily when the page is visible after midnight", async () => {
    const { generate, calls } = slowGenerator();
    let clock = new Date(2026, 11, 19, 23, 50);
    mountSlow(generate, () => clock);
    calls[0]!.release();
    await flush();
    calls[1]!.release(); // Saturday's daily
    await flush();
    const before = calls.length;
    clock = new Date(2026, 11, 20, 0, 10);
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    // Sunday's daily is made now, so 📅 is instant.
    expect(calls.length).toBe(before + 1);
    expect(calls[before]).toMatchObject({
      difficulty: "expert",
      seed: dailySeed("2026-12-20"),
    });
  });

  it("doesn't make today's daily when it is already solved", async () => {
    storage.setItem(DAILY_KEY, JSON.stringify({ "2026-12-19": 300 }));
    const { generate, calls } = slowGenerator();
    mountSlow(generate, () => new Date(2026, 11, 19, 10, 30));
    calls[0]!.release();
    await flush();
    expect(calls).toHaveLength(1);
  });

  it("checks a daily link against the daily made in the worker", async () => {
    const { generate, calls } = slowGenerator();
    const day = "2026-12-21";
    app.destroy();
    root.replaceChildren();
    const link = `https://example.com/?p=${dailyGame(day).givens.join("")}&daily=${day}&by=Dan`;
    app = mountApp(root, {
      storage,
      nextSeed: () => 1,
      generate,
      now: () => new Date(2026, 11, 21, 10, 30),
      url: link,
      replaceUrl: () => {},
    });
    calls.find((c) => c.seed === dailySeed(day))!.release();
    await flush();
    expect(app.getState()).toEqual({
      ...dailyGame(day),
      challenge: { name: "Dan" },
    });
  });
});

describe("online daily leaderboard", () => {
  const MONDAY = "2026-12-21";
  /** The score server's clock (ms). */
  let serverNow: number;
  let days: Map<string, ScoreDay>;
  /** False: every request fails as if offline. */
  let reachable: boolean;
  let requests: string[];
  /** Ids the fake server counted reports for, as `day|id|reporter`. */
  let reported: string[];

  /** A fake fetch backed by the real score logic (server/scores.ts). */
  const fakeFetch = async (url: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? "GET"} ${url}`);
    if (!reachable) throw new TypeError("Failed to fetch");
    const u = new URL(url);
    const m = /^\/scores\/([\d-]+)(\/ticket|\/delete|\/report)?$/.exec(
      u.pathname,
    )!;
    const day = m[1]!;
    if (!days.has(day))
      days.set(day, new ScoreDay(day, { key: newKey(), entries: {} }));
    const scores = days.get(day)!;
    const reply = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status });
    if (m[2] === "/delete") {
      scores.remove(JSON.parse(init!.body as string).id);
      return reply({ removed: true });
    }
    if (m[2] === "/report") {
      const report = parseReport(JSON.parse(init!.body as string));
      if (!report) return reply({ error: "Bad report" }, 400);
      const targets = scores.reported(report);
      if (targets.length === 0)
        return reply({ error: "Not on the board" }, 404);
      for (const t of targets) reported.push(`${day}|${t.id}|${report.id}`);
      return reply({ reported: true });
    }
    if (m[2]) return reply(await scores.ticket(serverNow));
    if (init?.method === "GET")
      return reply(scores.board(u.searchParams.get("id")));
    const out = await scores.submit(
      JSON.parse(init!.body as string),
      serverNow,
    );
    return out.ok ? reply(out.result) : reply({ error: out.error }, out.status);
  };

  function mount(): void {
    app.destroy();
    app = mountApp(root, {
      storage,
      nextSeed: () => 99,
      now: () => new Date(2026, 11, 21, 10, 30),
      liveServer: "wss://live.test",
      createSocket: () => {
        throw new Error("no sockets here");
      },
      fetch: fakeFetch,
      random: () => 0.5,
    });
  }

  /** Reload with the saved game's clock moved on (the server's too). */
  function playFor(seconds: number): void {
    const saved = JSON.parse(storage.getItem(STORAGE_KEY)!);
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...saved, elapsed: seconds }),
    );
    serverNow += (seconds + 5) * 1000;
    mount();
  }

  function solve(): void {
    const { givens, solution } = app.getState();
    for (let i = 0; i < 81; i++) {
      if (givens[i] !== 0) continue;
      app.select(i);
      app.input(solution[i]!);
    }
  }

  const status = () => root.querySelector(".status")!.textContent;
  const panel = () => root.querySelector<HTMLElement>(".leaderboard")!;
  const onlineStatus = () => root.querySelector(".online-status")!.textContent;
  /** The 🌐 rows' text, without their report buttons. */
  const rows = () =>
    [...root.querySelectorAll(".online-list li")].map((r) => {
      const copy = r.cloneNode(true) as HTMLElement;
      copy.querySelector(".online-report")?.remove();
      return copy.textContent;
    });

  async function startDaily(): Promise<void> {
    button(".daily-button").click();
    await vi.waitFor(() =>
      expect(app.getOnline().tickets[MONDAY]).toBeDefined(),
    );
  }

  beforeEach(() => {
    serverNow = Date.UTC(2026, 11, 21, 9);
    days = new Map();
    reachable = true;
    requests = [];
    reported = [];
  });

  it("reports a name from the board, once per player", async () => {
    const ticket = await fakeFetch(
      `https://live.test/scores/${MONDAY}/ticket`,
      {
        method: "POST",
      },
    ).then((r) => r.json());
    mount();
    await startDaily();
    serverNow += 600_000;
    const solved = (id: string, name: string, seconds: number) =>
      days.get(MONDAY)!.submit(
        {
          id,
          name,
          seconds,
          puzzle: app.getState().givens.join(""),
          values: app.getState().solution.join(""),
          ticket,
        },
        serverNow,
      );
    await solved("zzzz9999", "Rude", 100);
    await solved("yyyy8888", "", 200);
    app.setOnlineEnabled(true);
    playFor(300);
    solve();
    await vi.waitFor(() => expect(status()).toMatch(/🌐 #3 of 3 today\./));
    app.openBoard("online");
    await vi.waitFor(() =>
      expect(rows()).toEqual([
        "#11:40Rude",
        "#23:20Anonymous",
        "#35:00Anonymous (you)",
      ]),
    );
    // Only named rows of other players can be reported.
    const reportButtons = () => [
      ...root.querySelectorAll<HTMLButtonElement>(".online-report"),
    ];
    expect(reportButtons()).toHaveLength(1);
    const report = () => reportButtons()[0]!;
    expect(report().textContent).toBe("⚑");
    expect(report().getAttribute("aria-label")).toBe("Report this name: Rude");
    report().click(); // asks to tap again
    expect(report().textContent).toBe("Report?");
    expect(reported).toEqual([]);
    report().click();
    await vi.waitFor(() => expect(report().textContent).toBe("Reported"));
    expect(report().disabled).toBe(true);
    const id = app.getOnline().id;
    expect(reported).toEqual([`${MONDAY}|zzzz9999|${id}`]);

    // Offline: the button offers a retry.
    mount();
    app.openBoard("online");
    await vi.waitFor(() => expect(reportButtons()).toHaveLength(1));
    reachable = false;
    report().click();
    report().click();
    await vi.waitFor(() => expect(report().textContent).toBe("⚑ Retry"));
    reachable = true;
    report().click();
    await vi.waitFor(() => expect(report().textContent).toBe("Reported"));
    expect(reported).toHaveLength(2);

    // A row that left the board meanwhile.
    mount();
    app.openBoard("online");
    await vi.waitFor(() => expect(reportButtons()).toHaveLength(1));
    days.get(MONDAY)!.remove("zzzz9999");
    report().click();
    report().click();
    await vi.waitFor(() => expect(report().textContent).toBe("Gone"));
  });

  it("is hidden without a live server", () => {
    expect(root.querySelector(".online-tab")).toBeNull();
    button(".leaderboard-toggle").click();
    expect(root.querySelector<HTMLElement>(".online")!.hidden).toBe(true);
  });

  it("posts an opted-in daily solve and shows the board", async () => {
    // Someone else was faster.
    const other = await fakeFetch(`https://live.test/scores/${MONDAY}/ticket`, {
      method: "POST",
    }).then((r) => r.json());
    mount();
    await startDaily();
    serverNow += 600_000;
    await days.get(MONDAY)!.submit(
      {
        id: "zzzz9999",
        name: "Ada",
        seconds: 100,
        puzzle: app.getState().givens.join(""),
        values: app.getState().solution.join(""),
        ticket: other,
      },
      serverNow,
    );

    // A daily opens the 🏆 panel on the online tab. Posting is off at first.
    button(".leaderboard-toggle").click();
    expect(
      root.querySelector(".online-tab")!.getAttribute("aria-selected"),
    ).toBe("true");
    await vi.waitFor(() => expect(rows()).toEqual(["#11:40Ada"]));
    expect(onlineStatus()).toMatch(/1 player today. Turn on posting/);
    const optIn = root.querySelector<HTMLInputElement>(".online-optin-box")!;
    expect(optIn.checked).toBe(false);
    optIn.click();
    expect(app.getOnline().enabled).toBe(true);
    const name = root.querySelector<HTMLInputElement>(".online-name")!;
    name.value = "Dan";
    name.dispatchEvent(new Event("input"));
    expect(app.getName()).toBe("Dan");

    playFor(300);
    solve();
    expect(status()).toMatch(/Posting your time/);
    await vi.waitFor(() => expect(status()).toMatch(/🌐 #2 of 2 today\./));
    expect(app.getOnline().pending).toBeNull();

    button(".leaderboard-toggle").click();
    await vi.waitFor(() =>
      expect(rows()).toEqual(["#11:40Ada", "#25:00Dan (you)"]),
    );
    expect(root.querySelector(".online-list .you")).not.toBeNull();
    expect(onlineStatus()).toBe("You're #2 of 2 today.");
    // The place is saved, and shown with the daily stats.
    expect(app.getOnline().ranks).toEqual({ [MONDAY]: { rank: 2, total: 2 } });
    expect(JSON.parse(storage.getItem(ONLINE_KEY)!).ranks[MONDAY]).toEqual({
      rank: 2,
      total: 2,
    });
    const bestOnline = [...root.querySelectorAll(".daily-stats div")].at(-1)!;
    expect(bestOnline.textContent).toBe("Best online#2 of 2");
    // Your own solves are still a tab away.
    button('.leaderboard-tab[data-difficulty="easy"]').click();
    expect(root.querySelector<HTMLElement>(".online")!.hidden).toBe(true);
    expect(root.querySelector(".leaderboard-title")!.textContent).toBe(
      "Your solves",
    );
  });

  it("steps back through past days' boards", async () => {
    const SUNDAY = "2026-12-20";
    const post = async (day: string, id: string, name: string, s: number) => {
      const ticket = await fakeFetch(`https://live.test/scores/${day}/ticket`, {
        method: "POST",
      }).then((r) => r.json());
      serverNow += s * 1000;
      await days.get(day)!.submit(
        {
          id,
          name,
          seconds: s,
          puzzle: EASY_PUZZLE.replace(/\./g, "0"),
          values: EASY_SOLUTION,
          ticket,
        },
        serverNow,
      );
    };
    mount();
    app.setOnlineEnabled(true);
    await post(SUNDAY, "aaaa1111", "Ada", 300);
    await post(SUNDAY, app.getOnline().id, "Dan", 400);

    app.openBoard("online");
    const day = () => root.querySelector(".online-day")!.textContent;
    const prev = button(".online-prev");
    const next = button(".online-next");
    await vi.waitFor(() =>
      expect(onlineStatus()).toMatch(/No times yet today/),
    );
    expect(day()).toBe("Today");
    expect(next.disabled).toBe(true);

    prev.click();
    expect(day()).toBe("Yesterday, Sun 20 Dec");
    expect(root.querySelector(".leaderboard-title")!.textContent).toBe(
      "Daily puzzle, Sun 20 Dec: everyone's times",
    );
    await vi.waitFor(() =>
      expect(rows()).toEqual(["#15:00Ada", "#26:40Dan (you)"]),
    );
    expect(onlineStatus()).toBe("You were #2 of 2 on Sun 20 Dec.");
    // Fetching a board saves your place on it (you posted from elsewhere).
    expect(app.getOnline().ranks[SUNDAY]).toEqual({ rank: 2, total: 2 });
    expect(requests).toContain(
      `GET https://live.test/scores/${SUNDAY}?id=${app.getOnline().id}`,
    );

    prev.click();
    await vi.waitFor(() =>
      expect(onlineStatus()).toBe("No times on Sat 19 Dec."),
    );
    expect(rows()).toEqual([]);
    // A week back at most.
    for (let i = 0; i < 10; i++) prev.click();
    expect(day()).toBe("Mon 14 Dec");
    expect(prev.disabled).toBe(true);

    for (let i = 0; i < 7; i++) next.click();
    expect(day()).toBe("Today");
    // Reopening the panel starts on today again.
    prev.click();
    app.openBoard("online");
    expect(day()).toBe("Today");
  });

  it("shows a month calendar of daily results", () => {
    storage.setItem(
      DAILY_KEY,
      JSON.stringify({ "2026-12-18": 300, "2026-12-20": 75 }),
    );
    reachable = false;
    mount();
    app.openBoard("online");
    const cells = [...root.querySelectorAll(".cal-day.solved")];
    expect(
      cells.map((c) => c.querySelector(".cal-time")!.textContent),
    ).toContain("5:00");
    expect(root.querySelectorAll(".cal-day.missed")).toHaveLength(1);
  });

  it("shows your saved place when a past board can't be fetched", async () => {
    storage.setItem(
      ONLINE_KEY,
      JSON.stringify({
        enabled: true,
        id: "bbbb2222",
        ranks: { "2026-12-20": { rank: 3, total: 17 } },
      }),
    );
    storage.setItem(DAILY_KEY, JSON.stringify({ "2026-12-20": 300 }));
    reachable = false;
    mount();
    app.openBoard("online");
    const stats = [...root.querySelectorAll(".daily-stats div")].map(
      (s) => s.textContent,
    );
    expect(stats.at(-1)).toBe("Best online#3 of 17");
    button(".online-prev").click();
    await vi.waitFor(() =>
      expect(onlineStatus()).toBe(
        "Couldn't reach the online board. Check your connection. Your place when last seen: #3 of 17.",
      ),
    );
  });

  it("doesn't post without opting in, but can post right after", async () => {
    mount();
    await startDaily();
    playFor(200);
    solve();
    expect(status()).toMatch(/Post it on the 🌐 board from 🏆/);
    expect(
      requests.filter((r) => r.startsWith("POST") && !r.endsWith("ticket")),
    ).toEqual([]);
    app.openBoard("online");
    root.querySelector<HTMLInputElement>(".online-optin-box")!.click();
    await vi.waitFor(() => expect(status()).toMatch(/🌐 #1 of 1 today\./));
    expect(panel().hidden).toBe(false);
  });

  it("removes your entries and turns posting off", async () => {
    mount();
    await startDaily();
    app.setOnlineEnabled(true);
    playFor(200);
    solve();
    await vi.waitFor(() => expect(status()).toMatch(/🌐 #1 of 1 today\./));
    const id = app.getOnline().id;
    expect(days.get(MONDAY)!.board(id).you).not.toBeNull();
    app.openBoard("online");
    const remove = button(".online-remove");
    remove.click(); // asks to tap again
    expect(days.get(MONDAY)!.board(id).you).not.toBeNull();
    remove.click();
    await vi.waitFor(() =>
      expect(onlineStatus()).toMatch(/entries were deleted/),
    );
    expect(days.get(MONDAY)!.board(id).you).toBeNull();
    expect(app.getOnline().enabled).toBe(false);
    expect(app.getOnline().ranks).toEqual({});
  });

  it("keeps a solve made offline and posts it later", async () => {
    mount();
    await startDaily();
    app.setOnlineEnabled(true);
    playFor(200);
    reachable = false;
    solve();
    await vi.waitFor(() =>
      expect(status()).toMatch(/Offline: your time will be posted/),
    );
    expect(JSON.parse(storage.getItem(ONLINE_KEY)!).pending.day).toBe(MONDAY);

    reachable = true;
    mount();
    await vi.waitFor(() => expect(app.getOnline().pending).toBeNull());
    expect(days.get(MONDAY)!.board(app.getOnline().id).you).toEqual({
      rank: 1,
      seconds: 200,
    });
  });

  it("posts an offline solve as soon as the connection returns", async () => {
    mount();
    await startDaily();
    app.setOnlineEnabled(true);
    playFor(200);
    reachable = false;
    solve();
    await vi.waitFor(() =>
      expect(status()).toMatch(/Offline: your time will be posted/),
    );

    reachable = true;
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(status()).toMatch(/🌐 #1 of 1 today\./));
    expect(app.getOnline().pending).toBeNull();
    expect(days.get(MONDAY)!.board(app.getOnline().id).you?.seconds).toBe(200);
  });

  it("stops listening for the connection once destroyed", async () => {
    mount();
    await startDaily();
    app.setOnlineEnabled(true);
    playFor(200);
    reachable = false;
    solve();
    await vi.waitFor(() => expect(app.getOnline().pending).not.toBeNull());
    app.destroy();
    reachable = true;
    requests = [];
    window.dispatchEvent(new Event("online"));
    await Promise.resolve();
    expect(requests).toEqual([]);
    mount();
  });

  it("says so when the server refuses a time", async () => {
    mount();
    await startDaily();
    app.setOnlineEnabled(true);
    // Claims 20 minutes, but the ticket is only a minute old.
    const saved = JSON.parse(storage.getItem(STORAGE_KEY)!);
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...saved, elapsed: 1200 }));
    serverNow += 60_000;
    mount();
    solve();
    await vi.waitFor(() =>
      expect(status()).toMatch(
        /didn't take this time \(Time longer than the ticket allows\)/,
      ),
    );
    expect(app.getOnline().pending).toBeNull();
  });
});
