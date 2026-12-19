// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseGrid } from "../core/board";
import {
  EASY_PUZZLE,
  EASY_SOLUTION,
  HARD_PUZZLE,
  knownGame,
} from "../core/fixtures";
import { newGame, serializeGame } from "../core/game";
import {
  type AppHandle,
  BEST_TIMES_KEY,
  LEADERBOARD_KEY,
  mountApp,
  NAME_KEY,
  STORAGE_KEY,
  THEME_KEY,
} from "./app";

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.data.set(k, v);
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
function button(selector: string): HTMLButtonElement {
  return root.querySelector<HTMLButtonElement>(selector)!;
}

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, serializeGame(knownGame()));
  app = mountApp(root, { storage, nextSeed: () => 99 });
});

afterEach(() => {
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

  it("starts a new game at the chosen difficulty", () => {
    const select = root.querySelector<HTMLSelectElement>(".difficulty")!;
    select.value = "medium";
    root.querySelector<HTMLButtonElement>(".new-game")!.click();
    expect(app.getState().difficulty).toBe("medium");
    expect(app.getState().seed).toBe(99);
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).seed).toBe(99);
  });

  it("offers beginner to expert levels", () => {
    const select = root.querySelector<HTMLSelectElement>(".difficulty")!;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Beginner",
      "Easy",
      "Medium",
      "Hard",
      "Expert",
    ]);
    for (const level of ["beginner", "expert"]) {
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

  it("new game clears undo and redo", () => {
    cell(2).click();
    key("4");
    app.undo();
    app.newGame("easy");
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

    it("ignores corrupt saved best times", () => {
      storage.setItem(BEST_TIMES_KEY, "{oops");
      remount(30);
      solve();
      expect(app.getBestTimes()).toEqual({ easy: 30 });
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
    }
    const panel = () => root.querySelector<HTMLElement>(".leaderboard")!;
    const rows = () =>
      [...root.querySelectorAll(".leaderboard-entry")].map((r) =>
        [...r.children].map((c) => c.textContent).join(" "),
      );
    const tab = (d: string) =>
      button(`.leaderboard-tab[data-difficulty="${d}"]`);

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

    it("opens a puzzle link on start and strips it from the URL", () => {
      const replaced = remount(`${BASE}?p=${HARD}&x=1`);
      expect(app.getState().givens).toEqual(parseGrid(HARD_PUZZLE));
      expect(app.getState().difficulty).toBe("expert");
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
      expect(confirm.textContent).toMatch(/shared expert puzzle/);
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

      it("challenges a friend with your solve time and name", () => {
        storage.setItem(STORAGE_KEY, serializeGame(knownGame()));
        remount(BASE);
        app.setName("  Dan ");
        expect(storage.getItem(NAME_KEY)).toBe("Dan");
        // Before solving, the link is a race (no time).
        expect(app.challengeLink()).toBe(`${BASE}?p=${EASY_PUZZLE}&by=Dan`);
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
  });
});
