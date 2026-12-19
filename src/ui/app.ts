import { CELLS, colOf, PEERS, rowOf } from "../core/board";
import {
  type Challenge,
  cleanName,
  compareTimes,
  NAME_MAX,
  sameProgress,
} from "../core/challenge";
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
import {
  addEntry,
  deserializeLeaderboard,
  type Leaderboard,
  leaderboardFromBestTimes,
  serializeLeaderboard,
} from "../core/leaderboard";
import { randomSeed } from "../core/random";
import {
  type BestTimes,
  deserializeBestTimes,
  recordTime,
  serializeBestTimes,
} from "../core/records";
import {
  challengeQuery,
  gameFromSource,
  parsePuzzleInput,
  parseShareQuery,
  progressQuery,
  type PuzzleSource,
  samePuzzle,
  SHARE_PARAMS,
  shareQuery,
} from "../core/share";
import { parseTheme, type Theme, THEME_LABELS, THEMES } from "../core/theme";

export const STORAGE_KEY = "sudoku-steriods:game";
/** Fastest solve per difficulty (see core/records.ts). */
export const BEST_TIMES_KEY = "sudoku-steriods:best";
/** Top solve times per difficulty (see core/leaderboard.ts). */
export const LEADERBOARD_KEY = "sudoku-steriods:leaderboard";
/** The chosen colour theme (see core/theme.ts). */
export const THEME_KEY = "sudoku-steriods:theme";
/** The player's name for challenge links (optional). */
export const NAME_KEY = "sudoku-steriods:name";

/** What the link in the Share panel carries. */
export type ShareMode = "puzzle" | "challenge" | "progress";
const SHARE_MODES: ShareMode[] = ["puzzle", "challenge", "progress"];
const SHARE_MODE_LABELS: Record<ShareMode, string> = {
  puzzle: "Puzzle",
  challenge: "Challenge",
  progress: "Co-op",
};

export interface AppOptions {
  /** Where the current game and best times are saved. Omit to disable saving. */
  storage?: Pick<Storage, "getItem" | "setItem">;
  /** Seed source for new games (injectable for tests). */
  nextSeed?: () => number;
  /**
   * The page URL. A shared puzzle in its query (`?p=...` or `?seed=..&d=..`)
   * is opened on start, and share links are built from it.
   */
  url?: string;
  /** Called with the page URL minus the shared puzzle once it has been read. */
  replaceUrl?: (url: string) => void;
  /** Where "Copy" puts the share link (navigator.clipboard in the browser). */
  clipboard?: Pick<Clipboard, "writeText">;
  /**
   * Element that gets the `data-theme` attribute the CSS themes key off.
   * Defaults to the document's <html> element.
   */
  themeRoot?: HTMLElement;
  /** Clock for leaderboard dates (injectable for tests). */
  now?: () => Date;
}

/** A game waiting for the player to confirm it may replace the current one. */
interface PendingGame {
  question: string;
  /** Difficulty to show in the picker meanwhile (for "New game"). */
  difficulty?: Difficulty;
  start: () => GameState;
}

export interface AppHandle {
  getState(): GameState;
  getBestTimes(): BestTimes;
  getLeaderboard(): Leaderboard;
  select(i: number): void;
  input(value: number): void;
  undo(): void;
  redo(): void;
  setNotesMode(on: boolean): void;
  /** Start a new game right away, without asking. */
  newGame(difficulty: Difficulty): void;
  /** What the "New game" button does: asks first if there is progress to lose. */
  requestNewGame(difficulty: Difficulty): void;
  /** Link that opens the current puzzle. */
  shareLink(): string;
  /**
   * Link that challenges a friend to this puzzle: with your time once solved
   * (a race before that) and your name if you gave one.
   */
  challengeLink(): string;
  /** Link that lets a friend carry on from this board, notes and time. */
  progressLink(): string;
  /** Open the Share panel showing the given kind of link. */
  openShare(mode: ShareMode): void;
  getName(): string;
  /** Set (and remember) the name put in challenge links. */
  setName(name: string): void;
  /**
   * Play a pasted puzzle string or share link (asking first if there is
   * progress to lose). Returns an error message, or null on success.
   */
  openPuzzle(text: string): string | null;
  getTheme(): Theme;
  /** Switch colour theme and remember it. */
  setTheme(theme: Theme): void;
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
  const pageUrl = options.url ?? "http://localhost/";

  let state =
    deserializeGame(safeGet(storage, STORAGE_KEY)) ??
    newGame("easy", nextSeed());
  let bestTimes = deserializeBestTimes(safeGet(storage, BEST_TIMES_KEY));
  // No leaderboard saved yet: start it from the older best times.
  let leaderboard =
    deserializeLeaderboard(safeGet(storage, LEADERBOARD_KEY)) ??
    leaderboardFromBestTimes(bestTimes);
  /** The entry added by the solve just made, to highlight it in the panel. */
  let latest: { difficulty: Difficulty; rank: number } | null = null;
  /** Difficulty tab shown in the leaderboard panel. */
  let boardTab: Difficulty = "easy";
  const now = options.now ?? (() => new Date());
  const themeRoot = options.themeRoot ?? root.ownerDocument.documentElement;
  let theme = parseTheme(safeGet(storage, THEME_KEY));
  /** What to say about the solve that just happened (empty after a reload). */
  let solvedNote = "";
  /** Undo/redo history (in memory, not saved); its present is always `state`. */
  let history: History<GameState> = createHistory(state);
  let selected: number | null = null;
  let message = "";
  let notesMode = false;
  /** Game waiting for confirmation, or null when not asking. */
  let pending: PendingGame | null = null;
  /** Name put in challenge links. */
  let playerName = cleanName(safeGet(storage, NAME_KEY) ?? "");
  /** Which link the Share panel shows. */
  let shareMode: ShareMode = "puzzle";

  // --- Build DOM -----------------------------------------------------------
  root.replaceChildren();
  const app = el("main", "app");

  const toolbar = el("div", "toolbar");
  const difficultySelect = el("select", "difficulty");
  difficultySelect.setAttribute("aria-label", "Difficulty");
  for (const d of DIFFICULTIES) {
    const opt = el("option", undefined, capitalize(d));
    opt.value = d;
    difficultySelect.append(opt);
  }
  const newButton = el("button", "new-game", "New game");
  newButton.type = "button";
  const checkButton = el("button", "check", "Check");
  checkButton.type = "button";
  const shareButton = el("button", "share-toggle", "Share");
  shareButton.type = "button";
  shareButton.setAttribute("aria-expanded", "false");
  const boardButton = el("button", "leaderboard-toggle", "🏆");
  boardButton.type = "button";
  boardButton.setAttribute("aria-label", "Leaderboard");
  boardButton.title = "Leaderboard";
  boardButton.setAttribute("aria-expanded", "false");
  toolbar.append(
    difficultySelect,
    newButton,
    checkButton,
    shareButton,
    boardButton,
  );

  const boardPanel = el("section", "leaderboard");
  boardPanel.setAttribute("aria-label", "Leaderboard");
  boardPanel.hidden = true;
  const boardTitle = el("h2", "leaderboard-title", "Your fastest solves");
  const boardTabs = el("div", "leaderboard-tabs");
  boardTabs.setAttribute("role", "tablist");
  const tabButtons = new Map<Difficulty, HTMLButtonElement>();
  for (const d of DIFFICULTIES) {
    const tab = el("button", "leaderboard-tab", capitalize(d));
    tab.type = "button";
    tab.setAttribute("role", "tab");
    tab.dataset.difficulty = d;
    tabButtons.set(d, tab);
    boardTabs.append(tab);
  }
  const boardList = el("ol", "leaderboard-list");
  const boardEmpty = el(
    "p",
    "leaderboard-empty",
    "No solves yet. Finish a puzzle to get on the board.",
  );
  const closeBoard = el("button", "leaderboard-close", "Close");
  closeBoard.type = "button";
  boardPanel.append(boardTitle, boardTabs, boardList, boardEmpty, closeBoard);

  const sharePanel = el("section", "share");
  sharePanel.setAttribute("aria-label", "Share or enter a puzzle");
  sharePanel.hidden = true;
  const modeTabs = el("div", "share-modes");
  modeTabs.setAttribute("role", "tablist");
  const modeButtons = new Map<ShareMode, HTMLButtonElement>();
  for (const m of SHARE_MODES) {
    const tab = el("button", "share-mode", SHARE_MODE_LABELS[m]);
    tab.type = "button";
    tab.setAttribute("role", "tab");
    tab.dataset.mode = m;
    modeButtons.set(m, tab);
    modeTabs.append(tab);
  }
  const shareHint = el("p", "share-hint");
  const nameLabel = el(
    "label",
    "share-label share-name-label",
    "Your name (optional)",
  );
  const nameInput = el("input", "share-name");
  nameInput.type = "text";
  nameInput.maxLength = NAME_MAX;
  nameInput.setAttribute("autocomplete", "nickname");
  nameInput.value = playerName;
  nameLabel.append(nameInput);
  const linkLabel = el("label", "share-label", "Link");
  const linkRow = el("div", "share-row");
  const linkInput = el("input", "share-link");
  linkInput.readOnly = true;
  linkInput.type = "url";
  const copyButton = el("button", "share-copy", "Copy");
  copyButton.type = "button";
  linkRow.append(linkInput, copyButton);
  linkLabel.append(linkRow);
  const enterLabel = el(
    "label",
    "share-label",
    "Play a puzzle: paste 81 digits (0 or . for blanks) or a link",
  );
  const enterInput = el("textarea", "share-input");
  enterInput.rows = 3;
  enterInput.spellcheck = false;
  enterInput.autocapitalize = "off";
  enterLabel.append(enterInput);
  const shareMessage = el("p", "share-message");
  shareMessage.setAttribute("role", "status");
  const shareButtons = el("div", "share-buttons");
  const closeShare = el("button", "share-close", "Close");
  closeShare.type = "button";
  const playButton = el("button", "share-play", "Play");
  playButton.type = "button";
  shareButtons.append(closeShare, playButton);
  sharePanel.append(
    modeTabs,
    shareHint,
    nameLabel,
    linkLabel,
    enterLabel,
    shareMessage,
    shareButtons,
  );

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
  const best = el("span", "best");
  const target = el("span", "target");
  const status = el("p", "status");
  status.setAttribute("role", "status");
  const challengeButton = el("button", "challenge-button", "⚔ Challenge");
  challengeButton.type = "button";
  challengeButton.title = "Challenge a friend to beat your time";
  info.append(timer, best, target, status, challengeButton);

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

  const footer = el("div", "footer");
  const themeLabel = el("label", "theme-label", "Theme ");
  const themeSelect = el("select", "theme");
  for (const t of THEMES) {
    const opt = el("option", undefined, THEME_LABELS[t]);
    opt.value = t;
    themeSelect.append(opt);
  }
  themeLabel.append(themeSelect);
  footer.append(themeLabel);

  app.append(
    toolbar,
    sharePanel,
    boardPanel,
    confirmBar,
    info,
    grid,
    pad,
    actions,
    footer,
  );
  root.append(app);

  // --- Behaviour -----------------------------------------------------------
  function save(): void {
    try {
      storage?.setItem(STORAGE_KEY, serializeGame(state));
    } catch {
      // Storage full or unavailable: the game still works, it just won't persist.
    }
  }

  function saveBestTimes(): void {
    try {
      storage?.setItem(BEST_TIMES_KEY, serializeBestTimes(bestTimes));
    } catch {
      // As in save(): best times just won't persist.
    }
  }

  function saveLeaderboard(): void {
    try {
      storage?.setItem(LEADERBOARD_KEY, serializeLeaderboard(leaderboard));
    } catch {
      // As in save(): the leaderboard just won't persist.
    }
  }

  function applyTheme(): void {
    themeRoot.dataset.theme = theme;
    themeSelect.value = theme;
  }

  function setTheme(next: Theme): void {
    theme = parseTheme(next);
    applyTheme();
    try {
      storage?.setItem(THEME_KEY, theme);
    } catch {
      // As in save(): the theme just won't persist.
    }
  }

  function renderTimer(): void {
    timer.textContent = `⏱ ${formatTime(state.elapsed)}`;
  }

  function renderBest(): void {
    const t = bestTimes[state.difficulty];
    best.hidden = t === undefined;
    best.textContent = t === undefined ? "" : `Best ${formatTime(t)}`;
    best.title = `Best ${state.difficulty} time`;
  }

  /** "Beat Dan: 4:32" while playing a challenge. */
  function renderTarget(): void {
    const c = state.challenge;
    const show = c !== undefined && !isComplete(state);
    target.hidden = !show;
    if (!show) return;
    target.textContent =
      c.time === undefined
        ? `Racing ${c.name}`
        : `Beat ${c.name ? `${c.name}: ` : ""}${formatTime(c.time)}`;
  }

  /** How the solve compares with the challenge, or "" without a time. */
  function challengeResult(c: Challenge | undefined): string {
    if (c?.time === undefined) return "";
    const { outcome, margin } = compareTimes(state.elapsed, c.time);
    const who = c.name ?? "your friend";
    if (outcome === "tie") return `Dead heat with ${who}!`;
    return outcome === "won"
      ? `You beat ${who} by ${formatTime(margin)}! ⚔`
      : `${capitalize(who)} was faster by ${formatTime(margin)}.`;
  }

  /** Called once, on the move that solves the puzzle. */
  function recordSolve(): void {
    const time = formatTime(state.elapsed);
    const { difficulty } = state;
    const custom = state.seed === 0;
    const added = addEntry(leaderboard, difficulty, {
      seconds: state.elapsed,
      date: isoDay(now()),
      seed: state.seed,
      ...(custom ? { custom } : {}),
    });
    latest = added.rank === null ? null : { difficulty, rank: added.rank };
    if (added.rank !== null) {
      leaderboard = added.board;
      saveLeaderboard();
    }
    const placing =
      added.rank === null
        ? ""
        : ` #${added.rank} on your ${difficulty} leaderboard.`;
    const result = recordTime(bestTimes, difficulty, state.elapsed);
    if (result.isNewBest) {
      bestTimes = result.best;
      saveBestTimes();
      solvedNote =
        result.previous === undefined
          ? `Solved in ${time}! 🎉 Your first ${state.difficulty} best time.`
          : `Solved in ${time}! 🎉 New ${state.difficulty} best (was ${formatTime(result.previous)}).`;
    } else {
      solvedNote = `Solved in ${time}! 🎉${placing} Best ${state.difficulty}: ${formatTime(result.previous ?? 0)}.`;
    }
  }

  function renderLeaderboard(): void {
    for (const [d, tab] of tabButtons) {
      tab.setAttribute("aria-selected", String(d === boardTab));
    }
    const entries = leaderboard[boardTab] ?? [];
    boardList.replaceChildren(
      ...entries.map((entry, i) => {
        const row = el("li", "leaderboard-entry");
        if (latest?.difficulty === boardTab && latest.rank === i + 1)
          row.classList.add("latest");
        row.append(
          el("span", "leaderboard-rank", `#${i + 1}`),
          el("span", "leaderboard-time", formatTime(entry.seconds)),
          el(
            "span",
            "leaderboard-date",
            entry.date ? formatDay(entry.date) : "earlier",
          ),
        );
        if (entry.custom)
          row.append(el("span", "leaderboard-custom", "custom"));
        return row;
      }),
    );
    boardList.hidden = entries.length === 0;
    boardEmpty.hidden = entries.length > 0;
  }

  function setBoardOpen(open: boolean): void {
    boardPanel.hidden = !open;
    boardButton.setAttribute("aria-expanded", String(open));
    if (open) {
      boardTab = state.difficulty;
      renderLeaderboard();
    }
  }

  function showTab(d: Difficulty): void {
    boardTab = d;
    renderLeaderboard();
  }

  function renderCell(
    cell: HTMLButtonElement,
    i: number,
    v: number,
    highlight: number,
  ): void {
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
      const has = noted.includes(d);
      box.append(
        el(
          "span",
          has && d === highlight ? "match" : undefined,
          has ? String(d) : "",
        ),
      );
    }
    cell.replaceChildren(box);
  }

  function render(): void {
    difficultySelect.value = pending?.difficulty ?? state.difficulty;
    const bad = conflicts(state);
    const solved = isComplete(state);
    const peers =
      selected === null ? new Set<number>() : new Set(PEERS[selected]);
    const selectedValue = selected === null ? 0 : state.values[selected]!;
    for (let i = 0; i < CELLS; i++) {
      const v = state.values[i]!;
      const cell = cells[i]!;
      renderCell(cell, i, v, selectedValue);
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
    renderBest();
    renderTarget();
    app.classList.toggle("solved", solved);
    status.textContent = solved
      ? [
          solvedNote || `Solved in ${formatTime(state.elapsed)}! 🎉`,
          challengeResult(state.challenge),
        ]
          .filter(Boolean)
          .join(" ")
      : message;
    challengeButton.hidden = !solved;
    confirmBar.hidden = pending === null;
    if (pending !== null) {
      confirmText.textContent = `${pending.question} This puzzle, its notes and time will be lost.`;
    }
    renderShare();
  }

  function select(i: number): void {
    if (i < 0 || i >= CELLS) return;
    selected = i;
    message = "";
    pending = null;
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
    const wasSolved = isComplete(state);
    history = pushHistory(history, next);
    state = next;
    message = "";
    pending = null;
    if (!wasSolved && isComplete(state)) recordSolve();
    save();
    render();
    if (!boardPanel.hidden) renderLeaderboard();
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
    state = {
      ...moved.present,
      elapsed: state.elapsed,
      challenge: state.challenge,
    };
    history = replacePresent(moved, state);
    message = "";
    pending = null;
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

  function startGame(next: GameState, note = ""): void {
    state = next;
    history = createHistory(state);
    pending = null;
    selected = null;
    message = note;
    solvedNote = "";
    save();
    render();
  }

  function startNewGame(difficulty: Difficulty): void {
    startGame(newGame(difficulty, nextSeed()));
  }

  /** Start `request` now, or ask first if there is progress to lose. */
  function requestGame(request: PendingGame): void {
    if (!hasProgress(state)) {
      startGame(request.start());
      return;
    }
    pending = request;
    render();
    confirmNo.focus();
  }

  function requestNewGame(difficulty: Difficulty): void {
    requestGame({
      question: `Start a new ${difficulty} game?`,
      difficulty,
      start: () => newGame(difficulty, nextSeed()),
    });
  }

  function confirmNewGame(): void {
    if (pending !== null) startGame(pending.start());
  }

  function cancelNewGame(): void {
    if (pending === null) return;
    pending = null;
    render();
  }

  // --- Sharing -------------------------------------------------------------
  function shareLink(): string {
    return new URL(shareQuery(state), pageUrl).href;
  }

  function challengeLink(): string {
    const solved = isComplete(state);
    const query = challengeQuery(state, {
      ...(solved ? { time: state.elapsed } : {}),
      ...(playerName ? { name: playerName } : {}),
    });
    return new URL(query, pageUrl).href;
  }

  function progressLink(): string {
    return new URL(progressQuery(state), pageUrl).href;
  }

  function currentLink(): string {
    if (shareMode === "challenge") return challengeLink();
    if (shareMode === "progress") return progressLink();
    return shareLink();
  }

  function shareHintText(): string {
    if (shareMode === "progress")
      return "Co-op: your friend carries on from your board, notes and time, and can send it back the same way.";
    if (shareMode === "challenge")
      return isComplete(state)
        ? `Challenge a friend to beat your ${formatTime(state.elapsed)} on this puzzle.`
        : "Race a friend on this puzzle: each of you plays on your own clock. Solve it first to put your time in the link.";
    return "Link to this puzzle.";
  }

  function renderShare(): void {
    for (const [m, tab] of modeButtons) {
      tab.setAttribute("aria-selected", String(m === shareMode));
    }
    shareHint.textContent = shareHintText();
    nameLabel.hidden = shareMode !== "challenge";
    linkInput.value = currentLink();
  }

  function setShareMode(mode: ShareMode): void {
    shareMode = mode;
    shareMessage.textContent = "";
    renderShare();
  }

  function openShare(mode: ShareMode): void {
    setBoardOpen(false);
    setShareOpen(true);
    setShareMode(mode);
  }

  function setName(name: string): void {
    playerName = cleanName(name);
    try {
      storage?.setItem(NAME_KEY, playerName);
    } catch {
      // As in save(): the name just won't persist.
    }
    renderShare();
  }

  /** A challenge link for the puzzle already on the board: keep the game. */
  function attachChallenge(challenge: Challenge): void {
    state = { ...state, challenge };
    history = replacePresent(history, state);
    pending = null;
    message =
      challenge.time === undefined
        ? `Racing ${challenge.name}.`
        : `${challenge.name ?? "Your friend"}'s time: ${formatTime(challenge.time)}.`;
    save();
    render();
  }

  /** Open a shared puzzle; returns an error message or null. */
  function openSource(source: PuzzleSource): string | null {
    let next: GameState;
    try {
      next = gameFromSource(source);
    } catch (e) {
      return errorText(e);
    }
    if (samePuzzle(next, state)) {
      if (source.progress && !sameProgress(next, state)) {
        requestGame({
          question: "Load the shared progress on this puzzle?",
          start: () => next,
        });
      } else if (source.challenge) {
        attachChallenge(source.challenge);
      } else {
        message = "You're already playing this puzzle.";
        render();
      }
      return null;
    }
    const who = source.challenge?.name;
    requestGame({
      question: source.progress
        ? `Carry on with the shared ${next.difficulty} puzzle?`
        : source.challenge
          ? `Take on ${who ? `${who}'s` : "the"} ${next.difficulty} challenge?`
          : `Play the shared ${next.difficulty} puzzle?`,
      start: () => next,
    });
    return null;
  }

  function openPuzzle(text: string): string | null {
    let source: PuzzleSource;
    try {
      source = parsePuzzleInput(text);
    } catch (e) {
      return errorText(e);
    }
    return openSource(source);
  }

  function setShareOpen(open: boolean): void {
    sharePanel.hidden = !open;
    shareButton.setAttribute("aria-expanded", String(open));
    shareMessage.textContent = "";
    if (open) renderShare();
  }

  function playEntered(): void {
    const error = openPuzzle(enterInput.value);
    if (error) {
      shareMessage.textContent = error;
      return;
    }
    enterInput.value = "";
    setShareOpen(false);
  }

  async function copyLink(): Promise<void> {
    const link = currentLink();
    try {
      if (!options.clipboard) throw new Error("no clipboard");
      await options.clipboard.writeText(link);
      shareMessage.textContent = "Link copied.";
    } catch {
      linkInput.focus();
      linkInput.select();
      shareMessage.textContent = "Copy the selected link.";
    }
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
  shareButton.addEventListener("click", () =>
    setShareOpen(sharePanel.hidden === true),
  );
  closeShare.addEventListener("click", () => setShareOpen(false));
  modeTabs.addEventListener("click", (e) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>(".share-mode");
    if (tab?.dataset.mode) setShareMode(tab.dataset.mode as ShareMode);
  });
  nameInput.addEventListener("input", () => setName(nameInput.value));
  challengeButton.addEventListener("click", () => openShare("challenge"));
  playButton.addEventListener("click", playEntered);
  copyButton.addEventListener("click", () => void copyLink());
  boardButton.addEventListener("click", () =>
    setBoardOpen(boardPanel.hidden === true),
  );
  closeBoard.addEventListener("click", () => setBoardOpen(false));
  boardTabs.addEventListener("click", (e) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>(
      ".leaderboard-tab",
    );
    if (tab?.dataset.difficulty) showTab(tab.dataset.difficulty as Difficulty);
  });
  themeSelect.addEventListener("change", () =>
    setTheme(parseTheme(themeSelect.value)),
  );

  function onKey(e: KeyboardEvent): void {
    // Let form fields (difficulty picker, share panel) have their keys.
    if (
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    )
      return;
    if (e.key === "Escape") {
      cancelNewGame();
      setBoardOpen(false);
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

  applyTheme();
  save();
  render();
  openSharedFromUrl();

  /** Open a puzzle passed in the page URL, then drop it from the URL. */
  function openSharedFromUrl(): void {
    const url = new URL(pageUrl);
    let error: string | null;
    try {
      const source = parseShareQuery(url.search);
      if (!source) return;
      error = openSource(source);
    } catch (e) {
      error = errorText(e);
    }
    if (error) {
      message = `Couldn't open the shared puzzle: ${error}`;
      render();
    }
    // So a reload resumes the saved game instead of reopening the link.
    for (const k of SHARE_PARAMS) url.searchParams.delete(k);
    options.replaceUrl?.(url.href);
  }

  return {
    getState: () => state,
    getBestTimes: () => bestTimes,
    getLeaderboard: () => leaderboard,
    select,
    input,
    undo,
    redo,
    setNotesMode,
    newGame: startNewGame,
    requestNewGame,
    shareLink,
    challengeLink,
    progressLink,
    openShare,
    getName: () => playerName,
    setName,
    openPuzzle,
    getTheme: () => theme,
    setTheme,
    destroy: () => {
      clearInterval(timerId);
      document.removeEventListener("keydown", onKey);
      root.replaceChildren();
    },
  };
}

function safeGet(storage: AppOptions["storage"], key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function capitalize(s: string): string {
  return s[0]!.toUpperCase() + s.slice(1);
}

/** The local calendar day of `d` as "YYYY-MM-DD". */
function isoDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

/** "2026-12-19" -> "19 Dec 2026". */
function formatDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1] ?? ""} ${y}`;
}

function errorText(e: unknown): string {
  return e instanceof Error ? `${e.message}.` : String(e);
}
