import { CELLS, colOf, PEERS, rowOf } from "../core/board";
import {
  conflicts,
  deserializeGame,
  type GameState,
  isComplete,
  isGiven,
  mistakes,
  newGame,
  serializeGame,
  setCell,
} from "../core/game";
import { type Difficulty, DIFFICULTIES } from "../core/generator";
import { randomSeed } from "../core/random";

export const STORAGE_KEY = "sudoku-steriods:game";

export interface AppOptions {
  /** Where the current game is saved. Omit to disable saving. */
  storage?: Pick<Storage, "getItem" | "setItem">;
  /** Seed source for new games (injectable for tests). */
  nextSeed?: () => number;
}

export interface AppHandle {
  getState(): GameState;
  select(i: number): void;
  input(value: number): void;
  newGame(difficulty: Difficulty): void;
  destroy(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function mountApp(
  root: HTMLElement,
  options: AppOptions = {},
): AppHandle {
  const { storage } = options;
  const nextSeed = options.nextSeed ?? randomSeed;

  let state = deserializeGame(safeGet(storage)) ?? newGame("easy", nextSeed());
  let selected: number | null = null;
  let message = "";

  // --- Build DOM -----------------------------------------------------------
  root.replaceChildren();
  const app = el("main", "app");

  const toolbar = el("div", "toolbar");
  const difficultySelect = el("select", "difficulty");
  difficultySelect.setAttribute("aria-label", "Difficulty");
  for (const d of DIFFICULTIES) {
    const opt = el("option", undefined, d[0]!.toUpperCase() + d.slice(1));
    opt.value = d;
    difficultySelect.append(opt);
  }
  const newButton = el("button", "new-game", "New game");
  newButton.type = "button";
  const checkButton = el("button", "check", "Check");
  checkButton.type = "button";
  toolbar.append(difficultySelect, newButton, checkButton);

  const status = el("p", "status");
  status.setAttribute("role", "status");

  const grid = el("div", "grid");
  grid.setAttribute("role", "grid");
  grid.setAttribute("aria-label", "Sudoku board");
  const cells: HTMLButtonElement[] = [];
  for (let i = 0; i < CELLS; i++) {
    const cell = el("button", "cell");
    cell.type = "button";
    cell.dataset.index = String(i);
    if (colOf(i) % 3 === 2 && colOf(i) !== 8) cell.classList.add("box-right");
    if (rowOf(i) % 3 === 2 && rowOf(i) !== 8) cell.classList.add("box-bottom");
    cells.push(cell);
    grid.append(cell);
  }

  const pad = el("div", "numpad");
  for (let d = 1; d <= 9; d++) {
    const b = el("button", "num", String(d));
    b.type = "button";
    b.dataset.value = String(d);
    pad.append(b);
  }
  const erase = el("button", "num erase", "⌫");
  erase.type = "button";
  erase.dataset.value = "0";
  erase.setAttribute("aria-label", "Erase");
  pad.append(erase);

  app.append(toolbar, status, grid, pad);
  root.append(app);

  // --- Behaviour -----------------------------------------------------------
  function save(): void {
    try {
      storage?.setItem(STORAGE_KEY, serializeGame(state));
    } catch {
      // Storage full or unavailable: the game still works, it just won't persist.
    }
  }

  function render(): void {
    difficultySelect.value = state.difficulty;
    const bad = conflicts(state);
    const solved = isComplete(state);
    const peers =
      selected === null ? new Set<number>() : new Set(PEERS[selected]);
    const selectedValue = selected === null ? 0 : state.values[selected]!;
    for (let i = 0; i < CELLS; i++) {
      const v = state.values[i]!;
      const cell = cells[i]!;
      cell.textContent = v === 0 ? "" : String(v);
      cell.classList.toggle("given", isGiven(state, i));
      cell.classList.toggle("conflict", bad.has(i));
      cell.classList.toggle("selected", i === selected);
      cell.classList.toggle("peer", peers.has(i));
      cell.classList.toggle(
        "same",
        selectedValue !== 0 && v === selectedValue && i !== selected,
      );
      cell.setAttribute(
        "aria-label",
        `Row ${rowOf(i) + 1}, column ${colOf(i) + 1}, ${v === 0 ? "empty" : v}${isGiven(state, i) ? ", given" : ""}`,
      );
    }
    app.classList.toggle("solved", solved);
    status.textContent = solved ? "Solved! 🎉" : message;
  }

  function select(i: number): void {
    if (i < 0 || i >= CELLS) return;
    selected = i;
    message = "";
    render();
  }

  function input(value: number): void {
    if (selected === null || isComplete(state)) return;
    const next = setCell(state, selected, value);
    if (next === state) return;
    state = next;
    message = "";
    save();
    render();
  }

  function startNewGame(difficulty: Difficulty): void {
    state = newGame(difficulty, nextSeed());
    selected = null;
    message = "";
    save();
    render();
  }

  function check(): void {
    if (isComplete(state)) return;
    const wrong = mistakes(state).length;
    const empty = state.values.filter((v) => v === 0).length;
    message =
      wrong > 0
        ? `${wrong} ${wrong === 1 ? "cell is" : "cells are"} wrong.`
        : `No mistakes so far. ${empty} to go.`;
    render();
  }

  grid.addEventListener("click", (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>(".cell");
    if (target?.dataset.index) select(Number(target.dataset.index));
  });
  pad.addEventListener("click", (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>(".num");
    if (target?.dataset.value) input(Number(target.dataset.value));
  });
  newButton.addEventListener("click", () =>
    startNewGame(difficultySelect.value as Difficulty),
  );
  checkButton.addEventListener("click", check);

  function onKey(e: KeyboardEvent): void {
    if (e.target instanceof HTMLSelectElement) return;
    if (/^[1-9]$/.test(e.key)) input(Number(e.key));
    else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0")
      input(0);
    else if (e.key.startsWith("Arrow")) {
      const cur = selected ?? 0;
      const r = rowOf(cur);
      const c = colOf(cur);
      const moves: Record<string, [number, number]> = {
        ArrowUp: [(r + 8) % 9, c],
        ArrowDown: [(r + 1) % 9, c],
        ArrowLeft: [r, (c + 8) % 9],
        ArrowRight: [r, (c + 1) % 9],
      };
      const move = moves[e.key];
      if (!move) return;
      e.preventDefault();
      select(selected === null ? 0 : move[0] * 9 + move[1]);
      cells[selected!]?.focus();
    }
  }
  document.addEventListener("keydown", onKey);

  save();
  render();

  return {
    getState: () => state,
    select,
    input,
    newGame: startNewGame,
    destroy: () => {
      document.removeEventListener("keydown", onKey);
      root.replaceChildren();
    },
  };
}

function safeGet(storage: AppOptions["storage"]): string | null {
  try {
    return storage?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}
