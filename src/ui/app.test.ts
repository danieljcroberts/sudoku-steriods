// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseGrid } from "../core/board";
import { EASY_PUZZLE, EASY_SOLUTION } from "../core/fixtures";
import { type GameState, serializeGame } from "../core/game";
import { type AppHandle, mountApp, STORAGE_KEY } from "./app";

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.data.set(k, v);
  }
}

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

let root: HTMLElement;
let app: AppHandle;
let storage: MemoryStorage;

function cell(i: number): HTMLButtonElement {
  return root.querySelector<HTMLButtonElement>(`.cell[data-index="${i}"]`)!;
}
function padButton(v: number): HTMLButtonElement {
  return root.querySelector<HTMLButtonElement>(`.num[data-value="${v}"]`)!;
}
function key(k: string): void {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: k }));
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

  it("starts a fresh game when the save is corrupt", () => {
    app.destroy();
    storage.setItem(STORAGE_KEY, "garbage");
    app = mountApp(root, { storage, nextSeed: () => 5 });
    expect(app.getState().seed).toBe(5);
    expect(root.querySelectorAll(".cell")).toHaveLength(81);
  });
});
