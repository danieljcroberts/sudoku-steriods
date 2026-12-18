import { CELLS, colOf, PEERS, rowOf } from "../core/board";
import {
  addTime,
  clearCell,
  conflicts,
  deserializeGame,
  formatTime,
  type GameState,
  hasProgress,
  isComplete,
  isGiven,
  mistakes,
  newGame,
  notesOf,
  serializeGame,
  setCell,
  toggleNote,
} from "../core/game";
import { type Difficulty, DIFFICULTIES } from "../core/generator";
import {
  canRedo,
  canUndo,
  createHistory,
  type History,
  pushHistory,
  redoHistory,
  replacePresent,
  undoHistory,
} from "../core/history";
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
  undo(): void;
  redo(): void;
  setNotesMode(on: boolean): void;
  /** Start a new game right away, without asking. */
  newGame(difficulty: Difficulty): void;
  /** What the "New game" button does: asks first if there is progress to lose. */
  requestNewGame(difficulty: Difficulty): void;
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
  /** Undo/redo history (in memory, not saved); its present is always `state`. */
  let history: History<GameState> = createHistory(state);
  let selected: number | null = null;
  let message = "";
  let notesMode = false;
  /** Difficulty waiting for confirmation, or null when not asking. */
  let pendingNewGame: Difficulty | null = null;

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

  const confirmBar = el("div", "confirm");
  confirmBar.setAttribute("role", "alertdialog");
  confirmBar.setAttribute("aria-label", "Start a new game?");
  const confirmText = el("p", "confirm-text");
  const confirmYes = el("button", "confirm-yes", "New game");
  confirmYes.type = "button";
  const confirmNo = el("button", "confirm-no", "Keep playing");
  confirmNo.type = "button";
  const confirmButtons = el("div", "confirm-buttons");
  confirmButtons.append(confirmNo, confirmYes);
  confirmBar.append(confirmText, confirmButtons);
  confirmBar.hidden = true;

  const info = el("div", "info");
  const timer = el("span", "timer");
  timer.setAttribute("aria-label", "Time");
  const status = el("p", "status");
  status.setAttribute("role", "status");
  info.append(timer, status);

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

  const actions = el("div", "actions");
  const undoButton = el("button", "undo", "↶ Undo");
  undoButton.type = "button";
  const redoButton = el("button", "redo", "↷ Redo");
  redoButton.type = "button";
  const notesButton = el("button", "notes-toggle", "✎ Notes");
  notesButton.type = "button";
  const erase = el("button", "num erase", "⌫ Erase");
  erase.type = "button";
  erase.dataset.value = "0";
  erase.setAttribute("aria-label", "Erase");
  actions.append(undoButton, redoButton, notesButton, erase);

  app.append(toolbar, confirmBar, info, grid, pad, actions);
  root.append(app);

  // --- Behaviour -----------------------------------------------------------
  function save(): void {
    try {
      storage?.setItem(STORAGE_KEY, serializeGame(state));
    } catch {
      // Storage full or unavailable: the game still works, it just won't persist.
    }
  }

  function renderTimer(): void {
    timer.textContent = `⏱ ${formatTime(state.elapsed)}`;
  }

  function renderCell(cell: HTMLButtonElement, i: number, v: number): void {
    if (v !== 0) {
      cell.textContent = String(v);
      return;
    }
    const noted = notesOf(state, i);
    if (noted.length === 0) {
      cell.textContent = "";
      return;
    }
    const box = el("span", "notes");
    for (let d = 1; d <= 9; d++) {
      box.append(el("span", undefined, noted.includes(d) ? String(d) : ""));
    }
    cell.replaceChildren(box);
  }

  function render(): void {
    difficultySelect.value = pendingNewGame ?? state.difficulty;
    const bad = conflicts(state);
    const solved = isComplete(state);
    const peers =
      selected === null ? new Set<number>() : new Set(PEERS[selected]);
    const selectedValue = selected === null ? 0 : state.values[selected]!;
    for (let i = 0; i < CELLS; i++) {
      const v = state.values[i]!;
      const cell = cells[i]!;
      renderCell(cell, i, v);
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
        `Row ${rowOf(i) + 1}, column ${colOf(i) + 1}, ${describe(i, v)}`,
      );
    }
    notesButton.setAttribute("aria-pressed", String(notesMode));
    notesButton.classList.toggle("active", notesMode);
    undoButton.disabled = !canUndo(history) || solved;
    redoButton.disabled = !canRedo(history) || solved;
    renderTimer();
    app.classList.toggle("solved", solved);
    status.textContent = solved ? "Solved! 🎉" : message;
    confirmBar.hidden = pendingNewGame === null;
    if (pendingNewGame !== null) {
      confirmText.textContent = `Start a new ${pendingNewGame} game? This puzzle, its notes and time will be lost.`;
    }
  }

  function select(i: number): void {
    if (i < 0 || i >= CELLS) return;
    selected = i;
    message = "";
    pendingNewGame = null;
    render();
  }

  function describe(i: number, v: number): string {
    if (isGiven(state, i)) return `${v}, given`;
    if (v !== 0) return String(v);
    const noted = notesOf(state, i);
    return noted.length ? `empty, notes ${noted.join(" ")}` : "empty";
  }

  function commit(next: GameState): void {
    if (next === state) return;
    history = pushHistory(history, next);
    state = next;
    message = "";
    pendingNewGame = null;
    save();
    render();
  }

  function input(value: number): void {
    if (selected === null || isComplete(state)) return;
    if (value === 0) commit(clearCell(state, selected));
    else if (notesMode) commit(toggleNote(state, selected, value));
    else commit(setCell(state, selected, value));
  }

  /** Move through the history, keeping the clock where it is. */
  function travel(step: (h: History<GameState>) => History<GameState>): void {
    if (isComplete(state)) return;
    const moved = step(history);
    if (moved === history) return;
    state = { ...moved.present, elapsed: state.elapsed };
    history = replacePresent(moved, state);
    message = "";
    pendingNewGame = null;
    save();
    render();
  }

  function undo(): void {
    travel(undoHistory);
  }

  function redo(): void {
    travel(redoHistory);
  }

  function setNotesMode(on: boolean): void {
    notesMode = on;
    render();
  }

  function tick(): void {
    if (isComplete(state) || document.hidden) return;
    state = addTime(state, 1);
    history = replacePresent(history, state);
    save();
    renderTimer();
  }

  function startNewGame(difficulty: Difficulty): void {
    state = newGame(difficulty, nextSeed());
    history = createHistory(state);
    pendingNewGame = null;
    selected = null;
    message = "";
    save();
    render();
  }

  function requestNewGame(difficulty: Difficulty): void {
    if (!hasProgress(state)) {
      startNewGame(difficulty);
      return;
    }
    pendingNewGame = difficulty;
    render();
    confirmNo.focus();
  }

  function confirmNewGame(): void {
    if (pendingNewGame !== null) startNewGame(pendingNewGame);
  }

  function cancelNewGame(): void {
    if (pendingNewGame === null) return;
    pendingNewGame = null;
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
  erase.addEventListener("click", () => input(0));
  undoButton.addEventListener("click", undo);
  redoButton.addEventListener("click", redo);
  notesButton.addEventListener("click", () => setNotesMode(!notesMode));
  newButton.addEventListener("click", () =>
    requestNewGame(difficultySelect.value as Difficulty),
  );
  confirmYes.addEventListener("click", confirmNewGame);
  confirmNo.addEventListener("click", cancelNewGame);
  checkButton.addEventListener("click", check);

  function onKey(e: KeyboardEvent): void {
    if (e.target instanceof HTMLSelectElement) return;
    if (e.key === "Escape") {
      cancelNewGame();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && (k === "y" || (k === "z" && e.shiftKey))) {
      e.preventDefault();
      redo();
    } else if (mod && k === "z") {
      e.preventDefault();
      undo();
    } else if (e.ctrlKey || e.metaKey || e.altKey) return;
    else if (/^[1-9]$/.test(e.key)) input(Number(e.key));
    else if (e.key === "n" || e.key === "N") setNotesMode(!notesMode);
    else if (e.key === "u" || e.key === "U") undo();
    else if (e.key === "r" || e.key === "R") redo();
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
  const timerId = setInterval(tick, 1000);

  save();
  render();

  return {
    getState: () => state,
    select,
    input,
    undo,
    redo,
    setNotesMode,
    newGame: startNewGame,
    requestNewGame,
    destroy: () => {
      clearInterval(timerId);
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
