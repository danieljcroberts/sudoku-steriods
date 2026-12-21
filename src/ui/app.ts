import {
  CELLS,
  colOf,
  parseGrid,
  PEERS,
  rowOf,
  serializeGrid,
} from "../core/board";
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
  gameFromGenerated,
  type GameState,
  hasProgress,
  hintsUsed,
  isComplete,
  isGiven,
  mistakes,
  newGame,
  notesOf,
  serializeGame,
  setCell,
  toggleNote,
  cleanNotes,
  eliminateNotes,
  type FillMode,
  FILL_MODES,
  fillNotes,
  notesRemoved,
  parseFillMode,
  useHint,
} from "../core/game";
import { type Difficulty, DIFFICULTIES, type Puzzle } from "../core/generator";
import {
  canRedo,
  canUndo,
  createHistory,
  type History,
  mapHistory,
  pushHistory,
  redoHistory,
  replacePresent,
  undoHistory,
} from "../core/history";
import { deserializeHistory, serializeHistory } from "../core/saved-history";
import {
  addEntry,
  deserializeLeaderboard,
  type Leaderboard,
  leaderboardFromBestTimes,
  serializeLeaderboard,
} from "../core/leaderboard";
import {
  applyMove,
  contributions,
  creditChanges,
  emptyCredit,
  type Credit,
  diffMoves,
  filledCount,
  gameFromSetup,
  isPlayerId,
  leaderOf,
  LIVE_MODES,
  type LiveMode,
  type MoveMessage,
  newPlayerId,
  newRoomCode,
  nextRoomCode,
  parseRoomCode,
  PROTOCOL_VERSION,
  type Racer,
  type RelayedMessage,
  type ServerMessage,
  type SetupMessage,
  setupMessage,
  versionGap,
  versionOf,
} from "../core/live";
import {
  findHint,
  type Hint,
  hintCells,
  hintFocus,
  hintLevels,
  hintText,
  type NotePart,
  TECHNIQUE_EXPLAINS,
  TECHNIQUE_NAMES,
  techniqueParts,
} from "../core/hint";
import { TECHNIQUE_DIFFICULTY, type Technique } from "../core/rater";
import {
  bestRank,
  deserializeOnline,
  type OnlineBoard,
  type OnlineSettings,
  ONLINE_PAST_DAYS,
  ONLINE_TOP,
  onlineName,
  reportable,
  type SubmitResult,
  pruneTickets,
  scoresBase,
  recordRank,
  serializeOnline,
} from "../core/online-scores";
import { randomSeed } from "../core/random";
import {
  type BestTimes,
  deserializeBestTimes,
  recordTime,
  serializeBestTimes,
} from "../core/records";
import {
  challengeQuery,
  dailyToClaim,
  matchDaily,
  gameFromPuzzle,
  gameFromSource,
  parsePuzzleInput,
  parseShareQuery,
  progressQuery,
  type PuzzleSource,
  samePuzzle,
  SHARE_PARAMS,
  shareQuery,
} from "../core/share";
import {
  addDays,
  addMonths,
  calendarMonth,
  type DailyResults,
  dailyDifficulty,
  dailyGame,
  dailyGameFrom,
  dailySeed,
  dailyStreak,
  longestStreak,
  deserializeDaily,
  isDay,
  recordDaily,
  serializeDaily,
  weekday,
} from "../core/daily";
import {
  averageTime,
  deserializeStats,
  recordHintedStat,
  recordStat,
  serializeStats,
  type SolveStats,
  statsFromLeaderboard,
} from "../core/stats";
import {
  parseTheme,
  type Theme,
  themeColors,
  THEME_LABELS,
  THEMES,
} from "../core/theme";
import { LiveConnection, type SocketFactory } from "./live";
import { LIVE_SERVER } from "./live-config";
import { APP_VERSION } from "./version";
import { type FetchFn, OnlineScores } from "./online";
import type { GenerateFn } from "./generate";

export const STORAGE_KEY = "sudoku-steriods:game";
/** Fastest solve per difficulty (see core/records.ts). */
export const BEST_TIMES_KEY = "sudoku-steriods:best";
/** Top solve times per difficulty (see core/leaderboard.ts). */
export const LEADERBOARD_KEY = "sudoku-steriods:leaderboard";
/** Solve count and total time per difficulty (see core/stats.ts). */
const TECHNIQUE_ORDER = Object.keys(TECHNIQUE_DIFFICULTY) as Technique[];

export const STATS_KEY = "sudoku-steriods:stats";
/** Solve time of each daily puzzle by day (see core/daily.ts). */
export const DAILY_KEY = "sudoku-steriods:daily";
/** The chosen colour theme (see core/theme.ts). */
export const THEME_KEY = "sudoku-steriods:theme";
/** How long the notes a Fill removed stay visible, faded. */
const GONE_NOTES_MS = 2000;

/** What the ✎ Fill button does (see FillMode in core/game.ts). */
export const FILL_KEY = "sudoku-steriods:fill";
/** The player's name for challenge links (optional). */
export const NAME_KEY = "sudoku-steriods:name";
const UPDATE_TEXT =
  "Update ready. Reload to get the new version; your game is kept.";

/** The live room being played in, so a reload rejoins it. */
export const LIVE_KEY = "sudoku-steriods:live";
/** Undo/redo steps of the saved game, so undo works after a reload. */
export const HISTORY_KEY = "sudoku-steriods:history";
/** "1" while the game is paused, so a reload (or a killed app) stays paused. */
export const PAUSED_KEY = "sudoku-steriods:paused";
/** Online daily leaderboard: opt-in, player id, start tickets, unsent solve. */
export const ONLINE_KEY = "sudoku-steriods:online";

/** What the link in the Share panel carries. */
export type ShareMode = "puzzle" | "challenge" | "progress";
/** A tab of the 🏆 panel: your solves per difficulty, or today's online board. */
export type BoardTab = Difficulty | "online";
/** How long a number-pad press must last to highlight that digit. */
export const LONG_PRESS_MS = 450;

const SHARE_MODES: ShareMode[] = ["puzzle", "challenge", "progress"];
const SHARE_MODE_LABELS: Record<ShareMode, string> = {
  puzzle: "Puzzle",
  challenge: "Challenge",
  progress: "Co-op",
};

/** The ways to play together, picked in the Co-op tab. */
export type CoopMode = LiveMode | "pass";
const COOP_MODES: CoopMode[] = ["race", "coop", "pass"];
const COOP_MODE_LABELS: Record<CoopMode, string> = {
  race: "Live race",
  coop: "Live co-op",
  pass: "Pass the board",
};

/** A live room this player is in (see core/live.ts). */
interface LiveSession {
  room: string;
  /** Unknown until the room's setup arrives (when joining). */
  mode: LiveMode | null;
  /** This player's id in the room. */
  id: string;
  conn: LiveConnection;
  connected: boolean;
  /** Was connected before: a drop shows "Reconnecting…" rather than "Connecting…". */
  wasConnected: boolean;
  /** True once the board on screen is the room's game. */
  started: boolean;
  setup: RelayedMessage | null;
  /** Co-op, while deciding whether to join: the room's board so far. */
  roomBoard: GameState | null;
  /** Highest message number seen, to skip moves already applied. */
  seq: number;
  names: Map<string, string>;
  progress: Map<string, { filled: number; solved?: number; gaveUp?: boolean }>;
  online: Set<string>;
  /** Co-op: the cell each partner has selected. */
  cursors: Map<string, number>;
  /** Race or co-op result, shown with the solve message. */
  result: string;
  /**
   * Opened by Rematch: join the race already in this room at once, or else
   * host a new puzzle of this difficulty (`hosting` once that has begun).
   */
  rematch: { difficulty: Difficulty; hosting: boolean } | null;
  /** After a race: a quiet connection to the rematch room, to see a friend there. */
  peek: LiveConnection | null;
  /** Someone is waiting in the rematch room (their name, if known). */
  rematchBy: string | null;
  /** This player gave up a lost race: the clock and the board stop. */
  gaveUp: boolean;
  /** Players whose app speaks another protocol version: ignored. */
  mismatched: Set<string>;
  /** Co-op: who last placed the digit in each cell. */
  credit: Credit;
}

export interface AppOptions {
  /** Where the current game and best times are saved. Omit to disable saving. */
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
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
   * Opens the system share sheet (navigator.share on phones). When given, the
   * Share panel shows a "Send…" button next to Copy; Copy is the fallback.
   */
  share?: (data: ShareData) => Promise<void>;
  /**
   * Element that gets the `data-theme` attribute the CSS themes key off.
   * Defaults to the document's <html> element.
   */
  themeRoot?: HTMLElement;
  /**
   * Sets the phone's status bar natively (inside the Capacitor app, where the
   * `theme-color` meta does nothing; see native-bars.ts). Called with the
   * theme's colours for a light and a dark device whenever the theme applies.
   */
  statusBar?: (colors: { light: string; dark: string }) => void;
  /** Clock for leaderboard dates and the daily puzzle (injectable for tests). */
  now?: () => Date;
  /**
   * WebSocket URL of the live server (default LIVE_SERVER in
   * live-config.ts). Empty hides the live race and live co-op modes.
   */
  liveServer?: string;
  /** Opens WebSockets to the live server (injectable for tests). */
  createSocket?: SocketFactory;
  /**
   * Talks to the online daily leaderboard on the live server's host
   * (default: the browser's fetch). Unused while `liveServer` is "".
   */
  fetch?: FetchFn;
  /** Random numbers in [0, 1) for room codes and player ids. */
  random?: () => number;
  /** Reloads the page (the "Reload" button on the update bar). */
  reload?: () => void;
  /**
   * Whether reloading fetches a newer version (true for the web/PWA copy,
   * false inside the Android app, which needs a store update). Default true.
   * With `reload`, a newer live relay or room offers the Update bar.
   */
  reloadUpdates?: boolean;
  /**
   * Generates puzzles off the main thread (a Web Worker in main.ts), so the
   * page stays responsive while a hard puzzle is made. The next puzzle of the
   * current (or picked) difficulty is made ahead of time. Omit to generate
   * synchronously (tests).
   */
  generate?: GenerateFn;
}

/** Names in the footer's Fill picker. */
const FILL_MODE_LABELS: Record<FillMode, string> = {
  candidates: "All candidates",
  eliminations: "With eliminations",
  clean: "Clean up only",
};

/** The ✎ button for each fill mode. */
const FILL_BUTTON: Record<FillMode, { text: string; title: string }> = {
  candidates: { text: "✎ Fill", title: "Fill in all candidate notes" },
  eliminations: {
    text: "✎ Fill",
    title:
      "Fill in candidate notes, minus locked candidates, pairs and triples",
  },
  clean: {
    text: "✎ Clean",
    title: "Remove notes that clash with placed digits",
  },
};

/** A game waiting for the player to confirm it may replace the current one. */
interface PendingGame {
  question: string;
  /** Difficulty to show in the picker meanwhile (for "New game"). */
  difficulty?: Difficulty;
  start: () => GameState | Promise<GameState>;
  /** Joining a live room: keep the room when the game starts. */
  keepRoom?: boolean;
  /** Runs after the game has started. */
  then?: () => void;
  /** Runs if the player says no (or plays on instead). */
  cancel?: () => void;
  /** Label of the "yes" button (default "New game"). */
  yes?: string;
}

export interface AppHandle {
  getState(): GameState;
  getBestTimes(): BestTimes;
  getLeaderboard(): Leaderboard;
  getStats(): SolveStats;
  select(i: number): void;
  input(value: number): void;
  undo(): void;
  redo(): void;
  setNotesMode(on: boolean): void;
  /** What the Hint button does: point at the next cell, then give its digit. */
  showHint(): void;
  /** What the Fill button does (per the saved fill mode), as one undo step. */
  fillNotes(): void;
  /** What the ⏸ button (or P) does: stop the clock and hide the board, or resume. */
  togglePause(): void;
  isPaused(): boolean;
  /** Start a new game right away, without asking. */
  newGame(difficulty: Difficulty): void;
  /** What the "New game" button does: asks first if there is progress to lose. */
  requestNewGame(difficulty: Difficulty): void;
  /** What the 📅 button does: play today's puzzle (asking first if needed). */
  playDaily(): void;
  /** Solve times of the daily puzzles solved, by day. */
  getDailyResults(): DailyResults;
  /** Online daily leaderboard settings (opt-in, id, tickets, unsent solve). */
  getOnline(): OnlineSettings;
  /**
   * Opt in to (or out of) posting daily times online. Turning it on right
   * after solving today's daily posts that solve.
   */
  setOnlineEnabled(on: boolean): void;
  /**
   * Ask the server to delete all your entries on the online board (recent
   * days and every day you have a saved place for) and turn posting off.
   * Resolves true when every day was cleared; otherwise try again.
   */
  removeOnlineEntries(): Promise<boolean>;
  /** Open the 🏆 panel on a tab. */
  openBoard(tab: BoardTab): void;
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
  /**
   * Open a live room on the current puzzle (a race restarts it, asking first
   * if there is progress). Does nothing without a live server.
   */
  startRoom(mode: LiveMode): void;
  /** Join a live room by code or link. Returns an error message or null. */
  joinRoom(code: string): string | null;
  leaveRoom(): void;
  /** The live room this player is in, if any. */
  getRoom(): { code: string; mode: LiveMode | null } | null;
  /**
   * After a live race: race again in the next room (worked out from this
   * room's code, so nobody swaps codes). Joins a friend who is already
   * there, or hosts a new puzzle of the same difficulty.
   */
  rematch(): void;
  /**
   * In a live race a friend has already won: stop the clock and the board
   * (the Give up button). Does nothing otherwise.
   */
  giveUp(): void;
  /** Link that invites a friend into the current live room ("" if none). */
  roomLink(): string;
  /** Show the "Update ready" bar: a new version is waiting for a reload. */
  showUpdate(): void;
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

  const savedGame = deserializeGame(safeGet(storage, STORAGE_KEY));
  let state = savedGame ?? newGame("easy", nextSeed());
  let bestTimes = deserializeBestTimes(safeGet(storage, BEST_TIMES_KEY));
  // No leaderboard saved yet: start it from the older best times.
  let leaderboard =
    deserializeLeaderboard(safeGet(storage, LEADERBOARD_KEY)) ??
    leaderboardFromBestTimes(bestTimes);
  // No stats saved yet: start from the solves on the leaderboard.
  let stats =
    deserializeStats(safeGet(storage, STATS_KEY)) ??
    statsFromLeaderboard(leaderboard);
  let dailyResults = deserializeDaily(safeGet(storage, DAILY_KEY));
  /** The entry added by the solve just made, to highlight it in the panel. */
  let latest: { difficulty: Difficulty; rank: number } | null = null;
  /** Tab shown in the leaderboard panel. */
  let boardTab: BoardTab = "easy";
  const now = options.now ?? (() => new Date());
  const themeRoot = options.themeRoot ?? root.ownerDocument.documentElement;
  let theme = parseTheme(safeGet(storage, THEME_KEY));
  let fillMode = parseFillMode(safeGet(storage, FILL_KEY));
  /** What to say about the solve that just happened (empty after a reload). */
  let solvedNote = "";
  /** techniqueParts for the solved puzzle, cached by its givens. */
  let technique: { givens: string; parts: NotePart[] } = {
    givens: "",
    parts: [],
  };
  /** The technique whose explanation is open under the solve message. */
  let explainTechnique: Technique | null = null;
  /** Text and explanation last put in the status line (to keep its buttons). */
  let statusKey = "";
  /**
   * Undo/redo history; its present is always `state`. Saved under HISTORY_KEY
   * when its steps change (not on clock ticks), restored if it fits the game.
   */
  let history: History<GameState> = deserializeHistory(
    safeGet(storage, HISTORY_KEY),
    state,
  );
  let selected: number | null = null;
  /**
   * A digit picked on the number pad (long-press, or a tap with no cell
   * selected) to highlight its cells and notes. 0 = none. Selecting a cell
   * or entering a digit clears it.
   */
  let padHighlight = 0;
  let message = "";
  let notesMode = false;
  /**
   * The hint on show, for the board values it was made for (a new value hides
   * it). Level 1 points at the cell, level 2 also gives the digit.
   */
  let hint: { values: GameState["values"]; hint: Hint; level: number } | null =
    null;
  /** Game waiting for confirmation, or null when not asking. */
  let pending: PendingGame | null = null;
  /** True while a new game is being generated (the board is on hold). */
  let generating = false;
  /**
   * Paused by the player: the clock stops and the board is hidden until they
   * resume. Saved under PAUSED_KEY (a reload stays paused); not offered when
   * solved, generating or live.
   */
  let paused = safeGet(storage, PAUSED_KEY) === "1" && !isComplete(state);
  let pausedSaved = paused;
  /** Bumped by every started game, so a late generated one is dropped. */
  let gameToken = 0;
  const generate = options.generate;
  /** Next puzzles made ahead of time (with `generate`), one per difficulty. */
  const ready = new Map<Difficulty, Promise<GameState>>();
  /** A daily puzzle made ahead of time (with `generate`), so 📅 is instant. */
  let dailyReady: { day: string; puzzle: Promise<Puzzle> } | null = null;
  /** Name put in challenge links. */
  let playerName = cleanName(safeGet(storage, NAME_KEY) ?? "");
  /** Which link the Share panel shows. */
  let shareMode: ShareMode = "puzzle";
  const liveServer = options.liveServer ?? LIVE_SERVER;
  const liveEnabled = liveServer !== "";
  const random = options.random ?? Math.random;
  /** The live room we are in, or null. */
  let session: LiveSession | null = null;
  /** Which way to play together the Co-op tab shows. */
  let coopMode: CoopMode = liveEnabled ? "race" : "pass";
  /** The online daily leaderboard (on the live server's host), if any. */
  const fetchFn: FetchFn | undefined =
    options.fetch ??
    (typeof fetch === "function" ? (u, i) => fetch(u, i) : undefined);
  const scores =
    liveEnabled && fetchFn
      ? new OnlineScores(scoresBase(liveServer), fetchFn)
      : null;
  let online = deserializeOnline(safeGet(storage, ONLINE_KEY));
  /** Days whose start ticket is being fetched. */
  const ticketRequests = new Set<string>();
  /** Online boards as last loaded, by day. */
  const onlineBoards = new Map<string, OnlineBoard>();
  /** Loading state of the board being shown. */
  let onlineLoad: "idle" | "loading" | "failed" = "idle";
  /** Days before today the 🌐 tab shows (0 = today, up to ONLINE_PAST_DAYS). */
  let onlineBack = 0;
  /** Posting the pending solve right now. */
  let posting = false;
  /**
   * Report buttons on the 🌐 rows, by `reportKey`: "armed" asks to tap again;
   * the rest say how sending went. Kept until the app reloads.
   */
  const reports = new Map<
    string,
    "armed" | "sending" | "done" | "gone" | "failed"
  >();
  /** What happened to the daily solve online, added to the solve message. */
  let onlineNote = "";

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
  const dailyButton = el("button", "daily-button", "📅");
  dailyButton.type = "button";
  dailyButton.setAttribute("aria-label", "Daily puzzle");
  dailyButton.title = "Daily puzzle";
  const boardButton = el("button", "leaderboard-toggle", "🏆");
  boardButton.type = "button";
  boardButton.setAttribute("aria-label", "Leaderboard");
  boardButton.title = "Leaderboard";
  boardButton.setAttribute("aria-expanded", "false");
  const homeButton = el("button", "home-button", "‹ Menu");
  homeButton.type = "button";
  homeButton.title = "Back to the start screen";
  const menuButton = el("button", "menu-toggle", "☰");
  menuButton.type = "button";
  menuButton.setAttribute("aria-label", "Menu");
  menuButton.title = "Menu";
  menuButton.setAttribute("aria-expanded", "false");
  const settingsButton = el("button", "settings-toggle", "⚙ Settings");
  settingsButton.type = "button";
  settingsButton.setAttribute("aria-expanded", "false");
  // The everyday controls sit in a sheet behind ☰, so the game screen
  // shows the board and little else.
  const menuSheet = el("div", "menu");
  menuSheet.hidden = true;
  menuSheet.append(
    difficultySelect,
    newButton,
    checkButton,
    shareButton,
    dailyButton,
    boardButton,
    settingsButton,
  );
  toolbar.append(homeButton, menuButton);

  const boardPanel = el("section", "leaderboard");
  boardPanel.setAttribute("aria-label", "Leaderboard");
  boardPanel.hidden = true;
  const boardTitle = el("h2", "leaderboard-title", "Your solves");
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
  const onlineTab = el("button", "leaderboard-tab online-tab", "🌐 Today");
  onlineTab.type = "button";
  onlineTab.setAttribute("role", "tab");
  onlineTab.dataset.difficulty = "online";
  onlineTab.title = "Today's daily puzzle, everyone's times";
  if (scores) boardTabs.append(onlineTab);
  const onlineBox = el("div", "online");
  const optInLabel = el("label", "online-optin");
  const optIn = el("input", "online-optin-box");
  optIn.type = "checkbox";
  optInLabel.append(optIn, " Post my daily times online");
  const onlineNameLabel = el("label", "online-name-label", "Name");
  const onlineNameInput = el("input", "online-name");
  onlineNameInput.type = "text";
  onlineNameInput.maxLength = NAME_MAX;
  onlineNameInput.placeholder = "Anonymous";
  onlineNameInput.setAttribute("autocomplete", "nickname");
  onlineNameLabel.append(onlineNameInput);
  const onlinePrivacy = el(
    "p",
    "online-privacy",
    "Your name and daily times are shown to everyone. Off until you turn it on.",
  );
  const onlineNav = el("div", "online-nav");
  const onlinePrev = el("button", "online-prev", "‹");
  onlinePrev.type = "button";
  onlinePrev.setAttribute("aria-label", "Previous day");
  const onlineDayLabel = el("span", "online-day");
  onlineDayLabel.setAttribute("aria-live", "polite");
  const onlineNext = el("button", "online-next", "›");
  onlineNext.type = "button";
  onlineNext.setAttribute("aria-label", "Next day");
  onlineNav.append(onlinePrev, onlineDayLabel, onlineNext);
  const onlineStatus = el("p", "online-status");
  const onlineList = el("ol", "leaderboard-list online-list");
  const onlineRefresh = el("button", "online-refresh", "Refresh");
  onlineRefresh.type = "button";
  const onlineRemove = el("button", "online-remove", "Remove my entries");
  onlineRemove.type = "button";
  onlineRemove.title =
    "Delete everything you posted to the online board and stop posting";
  onlineBox.append(
    optInLabel,
    onlineNameLabel,
    onlinePrivacy,
    onlineNav,
    onlineStatus,
    onlineList,
    onlineRefresh,
    onlineRemove,
  );
  const boardStats = el("dl", "leaderboard-stats");
  const boardTechniques = el("p", "technique-stats");
  boardTechniques.hidden = true;
  const boardList = el("ol", "leaderboard-list");
  const boardEmpty = el(
    "p",
    "leaderboard-empty",
    "No solves yet. Finish a puzzle to get on the board.",
  );
  // Daily puzzle totals: not tied to a tab, shown once any daily is solved.
  const dailyBox = el("div", "daily-stats");
  const calBox = el("section", "daily-calendar");
  let calMonth = "";
  const dailyStats = el("dl", "leaderboard-stats");
  dailyBox.append(
    el("h3", "daily-stats-title", "📅 Daily puzzles"),
    dailyStats,
    calBox,
  );
  const closeBoard = el("button", "leaderboard-close", "Close");
  closeBoard.type = "button";
  boardPanel.append(
    boardTitle,
    boardTabs,
    boardStats,
    boardTechniques,
    boardList,
    boardEmpty,
    onlineBox,
    dailyBox,
    closeBoard,
  );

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
  const coopTabs = el("div", "coop-modes");
  coopTabs.setAttribute("role", "tablist");
  coopTabs.setAttribute("aria-label", "How to play together");
  const coopButtons = new Map<CoopMode, HTMLButtonElement>();
  for (const m of COOP_MODES) {
    const tab = el("button", "coop-mode", COOP_MODE_LABELS[m]);
    tab.type = "button";
    tab.setAttribute("role", "tab");
    tab.dataset.coop = m;
    coopButtons.set(m, tab);
    coopTabs.append(tab);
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
  const liveBox = el("div", "live");
  const liveStart = el("button", "live-start");
  liveStart.type = "button";
  const joinLabel = el("label", "share-label", "Or join a friend's room");
  const joinRow = el("div", "share-row");
  const codeInput = el("input", "live-code");
  codeInput.type = "text";
  codeInput.placeholder = "Code";
  codeInput.maxLength = 64;
  codeInput.autocapitalize = "characters";
  codeInput.spellcheck = false;
  const joinButton = el("button", "live-join", "Join");
  joinButton.type = "button";
  joinRow.append(codeInput, joinButton);
  joinLabel.append(joinRow);
  const roomCode = el("p", "live-room");
  const leaveRoomButton = el("button", "live-leave-room", "Leave room");
  leaveRoomButton.type = "button";
  liveBox.append(liveStart, joinLabel, roomCode, leaveRoomButton);
  const linkLabel = el("label", "share-label", "Link");
  const linkRow = el("div", "share-row");
  const linkInput = el("input", "share-link");
  linkInput.readOnly = true;
  linkInput.type = "url";
  const copyButton = el("button", "share-copy", "Copy");
  copyButton.type = "button";
  const sendButton = el("button", "share-send", "Send…");
  sendButton.type = "button";
  linkRow.append(linkInput, ...(options.share ? [sendButton] : []), copyButton);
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
    coopTabs,
    shareHint,
    nameLabel,
    liveBox,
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

  // Shown when a new version of the app has been installed in the background.
  const updateBar = el("div", "update");
  updateBar.setAttribute("role", "status");
  const updateText = el("p", "update-text", UPDATE_TEXT);
  const updateLater = el("button", "update-later", "Later");
  updateLater.type = "button";
  const updateReload = el("button", "update-reload", "Reload");
  updateReload.type = "button";
  const updateButtons = el("div", "update-buttons");
  updateButtons.append(updateLater, updateReload);
  updateBar.append(updateText, updateButtons);
  updateBar.hidden = true;

  const info = el("div", "info");
  const timer = el("span", "timer");
  timer.setAttribute("aria-label", "Time");
  const dailyLabel = el("span", "daily-label");
  const best = el("span", "best");
  const hintsLabel = el("span", "hints-used");
  const target = el("span", "target");
  const status = el("p", "status");
  status.setAttribute("role", "status");
  const challengeButton = el("button", "challenge-button", "⚔ Challenge");
  challengeButton.type = "button";
  challengeButton.title = "Challenge a friend to beat your time";
  const pauseButton = el("button", "pause", "⏸");
  pauseButton.type = "button";
  pauseButton.title = "Pause (P)";
  pauseButton.setAttribute("aria-label", "Pause");
  info.append(
    timer,
    pauseButton,
    dailyLabel,
    best,
    hintsLabel,
    target,
    status,
    challengeButton,
  );

  /** Who is ahead (races) or who is here (co-op). */
  const leaders = el("div", "leaders");
  leaders.setAttribute("aria-live", "polite");
  const leadersText = el("span", "leaders-text");
  const rematchButton = el("button", "live-rematch", "Rematch");
  rematchButton.type = "button";
  const giveUpButton = el("button", "live-give-up", "Give up");
  giveUpButton.type = "button";
  giveUpButton.title = "Stop the clock: your friend has already won";
  const leaveButton = el("button", "live-leave", "Leave");
  leaveButton.type = "button";
  leaders.append(leadersText, giveUpButton, rematchButton, leaveButton);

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
  /** The grid plus the cover shown over it while paused. */
  const boardWrap = el("div", "board");
  const pauseCover = el("div", "pause-cover");
  const resumeButton = el("button", "resume", "▶ Resume");
  resumeButton.type = "button";
  pauseCover.append(el("p", "pause-text", "Paused"), resumeButton);
  pauseCover.hidden = true;
  boardWrap.append(grid, pauseCover);

  const pad = el("div", "numpad");
  const padButtons: HTMLButtonElement[] = [];
  for (let d = 1; d <= 9; d++) {
    const b = el("button", "num", String(d));
    b.type = "button";
    b.dataset.value = String(d);
    pad.append(b);
    padButtons.push(b);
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
  const hintButton = el("button", "hint", "💡 Hint");
  hintButton.type = "button";
  hintButton.title = "Hint (H)";
  const applyHintButton = el("button", "hint-apply", "✂ Apply");
  applyHintButton.type = "button";
  applyHintButton.hidden = true;
  applyHintButton.title = "Remove the hint's eliminations from your notes";
  const fillButton = el("button", "fill-notes", "✎ Fill");
  fillButton.type = "button";
  fillButton.title = "Fill in all candidate notes (F)";
  fillButton.setAttribute("aria-label", "Fill in all candidate notes");
  actions.append(
    undoButton,
    redoButton,
    notesButton,
    fillButton,
    erase,
    hintButton,
    applyHintButton,
  );

  const settingsPanel = el("section", "settings");
  settingsPanel.setAttribute("aria-label", "Settings");
  settingsPanel.hidden = true;
  const settingsTitle = el("h2", "settings-title", "Settings");
  const closeSettings = el("button", "settings-close", "Close");
  closeSettings.type = "button";
  const footer = el("div", "footer");
  const themeLabel = el("label", "theme-label", "Theme ");
  const themeSelect = el("select", "theme");
  for (const t of THEMES) {
    const opt = el("option", undefined, THEME_LABELS[t]);
    opt.value = t;
    themeSelect.append(opt);
  }
  themeLabel.append(themeSelect);
  const fillLabel = el("label", "fill-label", "Fill ");
  const fillSelect = el("select", "fill-mode");
  for (const m of FILL_MODES) {
    const opt = el("option", undefined, FILL_MODE_LABELS[m]);
    opt.value = m;
    fillSelect.append(opt);
  }
  fillLabel.append(fillSelect);
  const privacyLink = el("a", "privacy-link", "Privacy");
  privacyLink.setAttribute("href", "./privacy.html");
  const version = el("span", "app-version", `v${APP_VERSION}`);
  version.title = "App version";
  footer.append(themeLabel, fillLabel, privacyLink, version);
  settingsPanel.append(settingsTitle, footer, closeSettings);

  // Start screen: what to play, instead of a row of buttons.
  const home = el("section", "home");
  home.setAttribute("aria-label", "Start");
  const homeTitle = el("h1", "home-title", "Sudoku");
  const continueButton = el("button", "home-continue");
  continueButton.type = "button";
  const homeLevels = el("div", "home-levels");
  const levelButtons = new Map<Difficulty, HTMLButtonElement>();
  for (const d of DIFFICULTIES) {
    const b = el("button", "home-level", capitalize(d));
    b.type = "button";
    b.dataset.difficulty = d;
    levelButtons.set(d, b);
    homeLevels.append(b);
  }
  const homeLevelsTitle = el("h2", "home-subtitle", "New game");
  const homeDaily = el("button", "home-daily");
  homeDaily.type = "button";
  const homeFriend = el("button", "home-friend", "👥 Play with a friend");
  homeFriend.type = "button";
  const homeEnter = el("button", "home-enter", "✎ Enter a puzzle");
  homeEnter.type = "button";
  const homeRecords = el("button", "home-records", "🏆 Records");
  homeRecords.type = "button";
  const homeSettings = el("button", "home-settings", "⚙ Settings");
  homeSettings.type = "button";
  const homeMore = el("div", "home-more");
  homeMore.append(homeFriend, homeEnter, homeRecords, homeSettings);
  home.append(
    homeTitle,
    continueButton,
    homeDaily,
    homeLevelsTitle,
    homeLevels,
    homeMore,
  );

  app.append(
    home,
    updateBar,
    toolbar,
    menuSheet,
    settingsPanel,
    sharePanel,
    boardPanel,
    confirmBar,
    info,
    leaders,
    boardWrap,
    pad,
    actions,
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

  /** Save the undo/redo steps (with the game, after every step change). */
  function saveHistory(): void {
    try {
      storage?.setItem(HISTORY_KEY, serializeHistory(history));
    } catch {
      // As in save(): undo just won't survive a reload.
    }
  }

  function saveBestTimes(): void {
    try {
      storage?.setItem(BEST_TIMES_KEY, serializeBestTimes(bestTimes));
    } catch {
      // As in save(): best times just won't persist.
    }
  }

  function saveStats(): void {
    try {
      storage?.setItem(STATS_KEY, serializeStats(stats));
    } catch {
      // As in save(): stats just won't persist.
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
    // Phone status bar: index.html has one theme-color tag per device mode.
    const colors = themeColors(theme);
    const metas = themeRoot.ownerDocument.querySelectorAll<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    for (const meta of metas) {
      const dark = (meta.media ?? "").includes("dark");
      meta.content = dark ? colors.dark : colors.light;
    }
    options.statusBar?.(colors);
  }

  /** Pick what ✎ Fill does (saved), and label the button to match. */
  function setFillMode(next: FillMode): void {
    fillMode = parseFillMode(next);
    try {
      storage?.setItem(FILL_KEY, fillMode);
    } catch {
      // As in save(): the choice just won't persist.
    }
    render();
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

  function saveDaily(): void {
    try {
      storage?.setItem(DAILY_KEY, serializeDaily(dailyResults));
    } catch {
      // As in save(): the result just won't persist.
    }
  }

  function today(): string {
    return isoDay(now());
  }

  /** "Daily · Sat 19 Dec" on the daily puzzle; ✓ on 📅 once today's is done. */
  function renderDaily(): void {
    const day = state.daily;
    dailyLabel.hidden = day === undefined;
    dailyLabel.textContent = day === undefined ? "" : `📅 ${shortDay(day)}`;
    dailyLabel.title =
      day === undefined ? "" : `Daily puzzle, ${formatDay(day)}`;
    const done = dailyResults[today()] !== undefined;
    dailyButton.textContent = done ? "📅✓" : "📅";
    dailyButton.title = done ? "Daily puzzle (solved today)" : "Daily puzzle";
  }

  function playDaily(): void {
    const day = today();
    const done = dailyResults[day];
    const doneText =
      done === undefined
        ? ""
        : ` You solved it in ${formatTime(done)}; replays don't change that.`;
    if (state.daily === day) {
      message = isComplete(state)
        ? `You've solved today's puzzle. A new one comes tomorrow.`
        : `This is today's daily puzzle.${doneText}`;
      render();
      return;
    }
    const difficulty = dailyDifficulty(day);
    requestGame({
      question: `Play today's daily puzzle (${difficulty})?`,
      start: () => freshDaily(day),
      yes: "Play daily",
      then: () => {
        message = `Daily ${difficulty} puzzle: the same grid for everyone today.${doneText}`;
        render();
      },
    });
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

  /** "💡 2" once hints were used: this solve won't count for records. */
  function renderHints(): void {
    const n = hintsUsed(state);
    hintsLabel.hidden = n === 0;
    hintsLabel.textContent = n === 0 ? "" : `💡 ${n}`;
    hintsLabel.title = `${n} hint${n === 1 ? "" : "s"} used: this solve won't count for records`;
  }

  /** "Beat Dan: 4:32" while playing a challenge. */
  function renderTarget(): void {
    const c = state.challenge;
    // A race link with the sender's progress shows in the leader bar instead.
    const show =
      c !== undefined &&
      !isComplete(state) &&
      (c.time !== undefined || c.filled === undefined);
    target.hidden = !show;
    if (!show) return;
    target.textContent =
      c.time === undefined
        ? `Racing ${c.name ?? "a friend"}`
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
    const hints = hintsUsed(state);
    if (hints > 0) {
      // Hinted solves don't count for times, the leaderboard, the average or the
      // daily (they only bump the separate "with hints" count) (streak, online board).
      latest = null;
      stats = recordHintedStat(stats, state.difficulty);
      saveStats();
      solvedNote = `Solved in ${time} with ${hints} hint${hints === 1 ? "" : "s"}. 💡 Hinted solves aren't recorded.`;
      return;
    }
    const { difficulty } = state;
    const custom = state.seed === 0;
    const added = addEntry(leaderboard, difficulty, {
      seconds: state.elapsed,
      date: isoDay(now()),
      seed: state.seed,
      ...(custom ? { custom } : {}),
    });
    latest = added.rank === null ? null : { difficulty, rank: added.rank };
    stats = recordStat(stats, difficulty, state.elapsed, solvedTechnique());
    saveStats();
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
    if (state.daily !== undefined) {
      const recorded = recordDaily(dailyResults, state.daily, state.elapsed);
      if (recorded !== dailyResults) {
        dailyResults = recorded;
        saveDaily();
        const streak = dailyStreak(dailyResults, today());
        solvedNote +=
          streak > 1
            ? ` Daily done: ${streak} days in a row! 🔥`
            : " Daily done!";
        if (queueDailySolve()) void postPending();
      }
    }
  }

  /**
   * "Needed: X-chain." for the solved puzzle (rated once per puzzle). Each
   * technique name is a button that opens its explanation.
   */
  /** The hardest technique the puzzle needed (null if beyond them all). */
  function solvedTechnique(): Technique | null {
    ratedTechnique();
    if (technique.parts[0]?.text.startsWith("Needed: more")) return null;
    return technique.parts.find((p) => p.technique)?.technique ?? null;
  }

  function ratedTechnique(): void {
    const givens = serializeGrid(state.givens);
    if (technique.givens !== givens) {
      technique = { givens, parts: techniqueParts(state.givens) };
    }
  }

  function neededNode(): HTMLElement | "" {
    ratedTechnique();
    if (technique.parts.length === 0) return "";
    const span = el("span", "needed");
    for (const part of technique.parts) {
      if (!part.technique) {
        span.append(part.text);
        continue;
      }
      const t = part.technique;
      const button = el("button", "technique-link", part.text);
      button.type = "button";
      button.title = "What is this?";
      button.setAttribute("aria-expanded", String(explainTechnique === t));
      button.addEventListener("click", () => {
        explainTechnique = explainTechnique === t ? null : t;
        render();
      });
      span.append(button);
    }
    return span;
  }

  /** Puts the status line in place; rebuilt only when its text or open explanation changes. */
  function setStatus(solved: boolean): void {
    const pieces: (string | HTMLElement)[] = solved
      ? [
          solvedNote || `Solved in ${formatTime(state.elapsed)}! 🎉`,
          onlineNote,
          neededNode(),
          session?.started ? session.result : "",
          challengeResult(state.challenge),
          message,
        ].filter((p): p is string | HTMLElement => Boolean(p))
      : [message];
    const explain =
      solved && explainTechnique !== null
        ? el("span", "technique-explain", TECHNIQUE_EXPLAINS[explainTechnique])
        : null;
    const key =
      pieces
        .map((p) => (typeof p === "string" ? p : (p.textContent ?? "")))
        .join(" ") + (explain ? `|${explainTechnique}` : "");
    if (key === statusKey) return;
    statusKey = key;
    const nodes: Node[] = [];
    pieces.forEach((p, i) => {
      if (i > 0) nodes.push(document.createTextNode(" "));
      nodes.push(typeof p === "string" ? document.createTextNode(p) : p);
    });
    if (explain) nodes.push(explain);
    status.replaceChildren(...nodes);
  }

  function renderDailyStats(): void {
    const solved = Object.keys(dailyResults).length;
    dailyBox.hidden = solved === 0;
    if (solved === 0) return;
    dailyStats.replaceChildren(
      boardStat("Solved", String(solved)),
      boardStat("Streak", String(dailyStreak(dailyResults, today()))),
      boardStat("Best streak", String(longestStreak(dailyResults))),
    );
    renderCalendar();
    const best = bestRank(online.ranks);
    if (best) {
      const stat = boardStat("Best online", `#${best.rank} of ${best.total}`);
      stat.title = `🌐 ${shortDay(best.day)}`;
      dailyStats.append(stat);
    }
  }

  /** Month grid of daily results: solved days show their time, missed ones are marked. */
  function renderCalendar(): void {
    const t = today();
    if (!calMonth) calMonth = t.slice(0, 7);
    const days = Object.keys(dailyResults).sort();
    const firstMonth = (days[0] ?? t).slice(0, 7);
    const nav = (label: string, aria: string, offset: number, off: boolean) => {
      const b = el("button", "cal-nav", label);
      b.type = "button";
      b.setAttribute("aria-label", aria);
      b.disabled = off;
      b.addEventListener("click", () => {
        calMonth = addMonths(calMonth, offset);
        renderCalendar();
      });
      return b;
    };
    const [y, m] = calMonth.split("-").map(Number) as [number, number];
    const head = el("section", "cal-head");
    head.append(
      nav("‹", "Previous month", -1, calMonth <= firstMonth),
      el("span", "cal-title", `${MONTHS[m - 1] ?? ""} ${y}`),
      nav("›", "Next month", 1, calMonth >= t.slice(0, 7)),
    );
    const grid = el("section", "cal-grid");
    for (const w of ["M", "T", "W", "T", "F", "S", "S"]) {
      grid.append(el("span", "cal-dow", w));
    }
    for (const week of calendarMonth(calMonth, dailyResults)) {
      for (const c of week) {
        if (!c) {
          grid.append(el("span", "cal-day empty"));
          continue;
        }
        const solved = c.seconds !== undefined;
        const missed = !solved && c.day < t && c.day > (days[0] ?? t);
        const cell = el(
          "span",
          `cal-day${solved ? " solved" : ""}${missed ? " missed" : ""}${c.day === t ? " today" : ""}`,
        );
        cell.append(el("span", "cal-num", String(c.date)));
        if (solved) cell.append(el("span", "cal-time", formatTime(c.seconds!)));
        cell.title = solved
          ? `${shortDay(c.day)}: ${formatTime(c.seconds!)}`
          : missed
            ? `${shortDay(c.day)}: missed`
            : shortDay(c.day);
        grid.append(cell);
      }
    }
    calBox.replaceChildren(head, grid);
  }

  function boardStat(label: string, value: string): HTMLElement {
    const item = el("div", "leaderboard-stat");
    item.append(el("dt", "", label), el("dd", "", value));
    return item;
  }

  function renderLeaderboard(): void {
    for (const [d, tab] of tabButtons) {
      tab.setAttribute("aria-selected", String(d === boardTab));
    }
    onlineTab.setAttribute("aria-selected", String(boardTab === "online"));
    renderDailyStats();
    const tab = boardTab;
    const isOnline = tab === "online";
    onlineBox.hidden = !isOnline;
    boardTitle.textContent = isOnline
      ? `Daily puzzle, ${shortDay(onlineDay())}: everyone's times`
      : "Your solves";
    if (tab === "online") {
      boardStats.hidden = true;
      boardTechniques.hidden = true;
      boardList.hidden = true;
      boardEmpty.hidden = true;
      renderOnline();
      return;
    }
    const entries = leaderboard[tab] ?? [];
    const level = stats[tab];
    const average = averageTime(level);
    const best = bestTimes[tab] ?? entries[0]?.seconds;
    boardStats.replaceChildren(
      boardStat("Solved", String(level?.solved ?? 0)),
      boardStat("Average", average === null ? "–" : formatTime(average)),
      boardStat("Best", best === undefined ? "–" : formatTime(best)),
      ...(level?.hinted ? [boardStat("With hints", String(level.hinted))] : []),
    );
    const counts = Object.entries(level?.techniques ?? {}) as [
      Technique,
      number,
    ][];
    counts.sort(
      (a, b) => TECHNIQUE_ORDER.indexOf(b[0]) - TECHNIQUE_ORDER.indexOf(a[0]),
    );
    boardTechniques.hidden = counts.length === 0;
    boardTechniques.textContent =
      counts.length === 0
        ? ""
        : `Hardest technique needed: ${counts
            .map(([t, n]) => `${TECHNIQUE_NAMES[t]} ×${n}`)
            .join(" · ")}`;
    boardStats.hidden = !level && best === undefined;
    boardList.replaceChildren(
      ...entries.map((entry, i) => {
        const row = el("li", "leaderboard-entry");
        if (latest?.difficulty === tab && latest.rank === i + 1)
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

  function setBoardOpen(open: boolean, tab?: BoardTab): void {
    boardPanel.hidden = !open;
    boardButton.setAttribute("aria-expanded", String(open));
    if (open) {
      onlineBack = 0;
      for (const [k, v] of reports) if (v === "armed") reports.delete(k);
      // A daily puzzle opens on the online board.
      showTab(
        tab ??
          (scores && state.daily !== undefined ? "online" : state.difficulty),
      );
    }
  }

  function showTab(tab: BoardTab): void {
    boardTab = tab === "online" && !scores ? state.difficulty : tab;
    renderLeaderboard();
    if (boardTab === "online") {
      void postPending();
      void loadOnline();
    }
  }

  // --- Online daily leaderboard ----------------------------------------------

  function saveOnline(): void {
    try {
      storage?.setItem(ONLINE_KEY, serializeOnline(online));
    } catch {
      // As in save(): the settings just won't persist.
    }
  }

  /** Get a start ticket for `day`'s daily (once), so its solve can be posted. */
  function ensureTicket(day: string): void {
    if (!scores || online.tickets[day] || ticketRequests.has(day)) return;
    ticketRequests.add(day);
    void scores.ticket(day).then((ticket) => {
      ticketRequests.delete(day);
      if (!ticket || online.tickets[day]) return;
      online = pruneTickets(
        { ...online, tickets: { ...online.tickets, [day]: ticket } },
        today(),
      );
      saveOnline();
    });
  }

  /** The current game's first solve of its daily, if it can be posted. */
  function queueDailySolve(): boolean {
    const day = state.daily;
    if (!scores || day === undefined) return false;
    if (!isComplete(state) || dailyResults[day] !== state.elapsed) return false;
    if (!online.enabled) {
      onlineNote = "Post it on the 🌐 board from 🏆.";
      return false;
    }
    // Co-op solves aren't one player's time.
    if (session?.started && session.mode === "coop") return false;
    const ticket = online.tickets[day];
    if (!ticket) {
      onlineNote = "Not posted online: this daily was started offline.";
      return false;
    }
    if (!online.id) online = { ...online, id: newPlayerId(random) };
    online = {
      ...online,
      pending: {
        day,
        submission: {
          id: online.id,
          name: onlineName(playerName),
          seconds: state.elapsed,
          puzzle: state.givens.join(""),
          values: state.values.join(""),
          ticket,
        },
      },
    };
    saveOnline();
    onlineNote = "🌐 Posting your time…";
    return true;
  }

  /** Send the unsent daily solve, if any. */
  async function postPending(): Promise<void> {
    const pending = online.pending;
    if (!scores || !pending || !online.enabled || posting) return;
    posting = true;
    const outcome = await scores.submit(pending.day, pending.submission);
    posting = false;
    if (online.pending !== pending) return;
    const shown = state.daily === pending.day && isComplete(state);
    if (outcome.kind === "offline") {
      if (shown)
        onlineNote = "🌐 Offline: your time will be posted when you're back.";
    } else {
      online = { ...online, pending: null };
      if (outcome.kind === "ok")
        online = recordRank(online, pending.day, outcome.result);
      saveOnline();
      if (shown)
        onlineNote =
          outcome.kind === "ok"
            ? `🌐 #${outcome.result.rank} of ${outcome.result.total} today.`
            : `The online board didn't take this time (${outcome.error}).`;
      if (outcome.kind === "ok" && boardTab === "online") void loadOnline();
    }
    render();
  }

  /** The day the 🌐 tab shows. */
  function onlineDay(): string {
    return addDays(today(), -onlineBack);
  }

  async function loadOnline(): Promise<void> {
    if (!scores) return;
    const day = onlineDay();
    onlineLoad = "loading";
    renderOnline();
    const board = await scores.board(day, online.id);
    if (board) onlineBoards.set(day, board);
    if (board?.you) {
      // Keep the saved place current as more players post.
      const ranked = recordRank(online, day, {
        rank: board.you.rank,
        total: board.total,
      });
      if (ranked !== online) {
        online = ranked;
        saveOnline();
        renderDailyStats();
      }
    }
    // Moved to another day meanwhile: that day's load updates the view.
    if (onlineDay() !== day) return;
    onlineLoad = board ? "idle" : "failed";
    renderOnline();
  }

  /** Step the 🌐 tab a day back (-1) or forward (+1). */
  function stepOnlineDay(by: number): void {
    const back = Math.min(ONLINE_PAST_DAYS, Math.max(0, onlineBack - by));
    if (back === onlineBack) return;
    onlineBack = back;
    renderLeaderboard();
    void loadOnline();
  }

  function setOnlineEnabled(on: boolean): void {
    if (!scores) return;
    online = { ...online, enabled: on };
    if (on && !online.id) online = { ...online, id: newPlayerId(random) };
    if (!on) online = { ...online, pending: null };
    saveOnline();
    // Opting in right after solving today's daily posts that solve.
    if (on && !online.pending && queueDailySolve()) void postPending();
    render();
  }

  async function removeOnlineEntries(): Promise<boolean> {
    if (!scores || !online.id) return true;
    const id = online.id;
    const days = new Set(Object.keys(online.ranks));
    if (online.pending) days.add(online.pending.day);
    for (let i = 0; i <= ONLINE_PAST_DAYS + 3; i++)
      days.add(addDays(today(), -i));
    const failed = new Set<string>();
    await Promise.all(
      [...days].map(async (day) => {
        if (!(await scores.remove(day, id))) failed.add(day);
      }),
    );
    const ranks: Record<string, SubmitResult> = {};
    for (const day of failed) {
      const r = online.ranks[day];
      if (r) ranks[day] = r;
    }
    online = { ...online, enabled: false, pending: null, ranks };
    saveOnline();
    onlineBoards.clear();
    render();
    return failed.size === 0;
  }

  const reportKey = (day: string, name: string, seconds: number) =>
    `${day}|${seconds}|${name}`;

  /**
   * Flag a name on `day`'s board: the first tap arms the row's button, the
   * second sends it (the server counts one report per player per name).
   */
  async function reportOnline(
    day: string,
    name: string,
    seconds: number,
  ): Promise<void> {
    const key = reportKey(day, name, seconds);
    const was = reports.get(key);
    if (!scores || was === "sending" || was === "done" || was === "gone")
      return;
    if (was !== "armed") {
      for (const [k, v] of reports) if (v === "armed") reports.delete(k);
      reports.set(key, "armed");
      renderOnline();
      return;
    }
    if (!online.id) {
      online = { ...online, id: newPlayerId(random) };
      saveOnline();
    }
    reports.set(key, "sending");
    renderOnline();
    const out = await scores.report(day, { id: online.id, name, seconds });
    reports.set(
      key,
      out === "ok" ? "done" : out === "gone" ? "gone" : "failed",
    );
    renderOnline();
  }

  const REPORT_LABELS = {
    none: ["⚑", "Report this name"],
    armed: ["Report?", "Tap again to report this name to the owner"],
    sending: ["…", "Reporting…"],
    done: ["Reported", "Thanks: the owner will check this name"],
    gone: ["Gone", "This entry isn't on the board any more"],
    failed: ["⚑ Retry", "Couldn't reach the server: tap to try again"],
  } as const;

  function onlineRow(
    rank: number,
    name: string,
    seconds: number,
    you: boolean,
    day: string,
  ) {
    const row = el("li", "leaderboard-entry online-entry");
    if (you) row.classList.add("you");
    row.append(
      el("span", "leaderboard-rank", `#${rank}`),
      el("span", "leaderboard-time", formatTime(seconds)),
      el("span", "online-player", you ? `${name} (you)` : name),
    );
    if (!you && reportable(name)) {
      const key = reportKey(day, name, seconds);
      const state = reports.get(key) ?? "none";
      const [text, title] = REPORT_LABELS[state];
      const report = el("button", `online-report ${state}`, text);
      report.type = "button";
      report.title = title;
      report.setAttribute("aria-label", `${title}: ${name}`);
      report.disabled =
        state === "sending" || state === "done" || state === "gone";
      report.addEventListener("click", () => {
        if (state === "failed") reports.set(key, "armed");
        void reportOnline(day, name, seconds);
      });
      row.append(report);
    }
    return row;
  }

  function renderOnline(): void {
    if (boardTab !== "online") return;
    optIn.checked = online.enabled;
    onlineRemove.hidden = !online.id;
    if (document.activeElement !== onlineNameInput)
      onlineNameInput.value = playerName;
    const day = onlineDay();
    const past = onlineBack > 0;
    const on = past ? ` on ${shortDay(day)}` : " today";
    onlineDayLabel.textContent =
      onlineBack === 0
        ? "Today"
        : onlineBack === 1
          ? `Yesterday, ${shortDay(day)}`
          : shortDay(day);
    onlinePrev.disabled = onlineBack >= ONLINE_PAST_DAYS;
    onlineNext.disabled = onlineBack === 0;
    const board = onlineBoards.get(day) ?? null;
    const you = board?.you ?? null;
    const rows = (board?.top ?? []).map((r, i) =>
      onlineRow(i + 1, r.name, r.seconds, you?.rank === i + 1, day),
    );
    if (you && you.rank > ONLINE_TOP) {
      rows.push(el("li", "online-gap", "…"));
      rows.push(
        onlineRow(you.rank, onlineName(playerName), you.seconds, true, day),
      );
    }
    onlineList.replaceChildren(...rows);
    onlineList.hidden = rows.length === 0;
    const saved = online.ranks[day];
    const savedNote = saved
      ? ` Your place when last seen: #${saved.rank} of ${saved.total}.`
      : "";
    onlineStatus.textContent =
      onlineLoad === "loading" && !board
        ? `Loading…${savedNote}`
        : onlineLoad === "failed"
          ? `Couldn't reach the online board. Check your connection.${savedNote}`
          : !board || board.total === 0
            ? past
              ? `No times${on}.`
              : "No times yet today. Solve the daily puzzle to be the first!"
            : you
              ? `${past ? "You were" : "You're"} #${you.rank} of ${board.total}${on}.`
              : `${board.total} ${board.total === 1 ? "player" : "players"}${on}.${online.enabled || past ? "" : " Turn on posting to join them."}`;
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
    const ghost = (goneNotes?.[i] ?? 0) & ~(state.notes[i] ?? 0);
    if (noted.length === 0 && ghost === 0) {
      cell.textContent = "";
      return;
    }
    const box = el("span", "notes");
    for (let d = 1; d <= 9; d++) {
      const has = noted.includes(d);
      const gone = !has && (ghost & (1 << d)) !== 0;
      box.append(
        el(
          "span",
          has && d === highlight ? "match" : gone ? "gone" : undefined,
          has || gone ? String(d) : "",
        ),
      );
    }
    cell.replaceChildren(box);
  }

  /** The game and prompt the difficulty picker was last synced to. */
  let pickerGame: GameState["givens"] | null = null;
  let pickerPending: PendingGame | null = null;

  /**
   * Show the current game's (or the pending new game's) difficulty, but only
   * when the game or prompt changes, so a level the player has just picked
   * isn't reverted by an unrelated render (tapping a cell, a clock tick).
   */
  function syncPicker(): void {
    if (state.givens === pickerGame && pending === pickerPending) return;
    pickerGame = state.givens;
    pickerPending = pending;
    difficultySelect.value = pending?.difficulty ?? state.difficulty;
  }

  function render(): void {
    syncPicker();
    const bad = conflicts(state);
    const solved = isComplete(state);
    const done = finished();
    const peers =
      selected === null ? new Set<number>() : new Set(PEERS[selected]);
    if (paused) padHighlight = 0;
    const selectedValue =
      padHighlight || (selected === null ? 0 : state.values[selected]!);
    const partners = partnerCells();
    const shown = hint?.values === state.values ? hintCells(hint.hint) : null;
    const area = new Set(shown?.area);
    const pattern = new Set(shown?.pattern);
    for (let i = 0; i < CELLS; i++) {
      const v = state.values[i]!;
      const cell = cells[i]!;
      renderCell(cell, i, v, selectedValue);
      cell.classList.toggle("given", isGiven(state, i));
      cell.classList.toggle("conflict", bad.has(i));
      cell.classList.toggle("selected", i === selected);
      cell.classList.toggle("peer", peers.has(i));
      cell.classList.toggle("partner", partners.has(i));
      cell.classList.toggle("hint-target", shown?.target === i);
      cell.classList.toggle("hint-area", area.has(i));
      cell.classList.toggle("hint-pattern", pattern.has(i));
      cell.classList.toggle(
        "same",
        selectedValue !== 0 &&
          v === selectedValue &&
          (i !== selected || padHighlight !== 0),
      );
      cell.setAttribute(
        "aria-label",
        `Row ${rowOf(i) + 1}, column ${colOf(i) + 1}, ${describe(i, v)}`,
      );
    }
    const placed = new Array<number>(10).fill(0);
    for (let i = 0; i < state.values.length; i++) {
      const v = state.values[i]!;
      if (v !== 0 && v === state.solution[i]) placed[v]!++;
    }
    for (const b of padButtons) {
      const d = Number(b.dataset.value);
      const complete = placed[d] === 9;
      b.classList.toggle("complete", complete);
      b.title = complete ? `All nine ${d}s are placed` : "";
      const on = padHighlight !== 0 && d === padHighlight;
      b.classList.toggle("highlighted", on);
      b.setAttribute("aria-pressed", String(on));
    }
    notesButton.setAttribute("aria-pressed", String(notesMode));
    notesButton.classList.toggle("active", notesMode);
    undoButton.disabled = !canUndo(history) || done;
    redoButton.disabled = !canRedo(history) || done;
    redoButton.hidden = redoButton.disabled;
    if (paused && !canPause()) paused = false;
    if (paused !== pausedSaved) {
      pausedSaved = paused;
      try {
        if (paused) storage?.setItem(PAUSED_KEY, "1");
        else storage?.removeItem(PAUSED_KEY);
      } catch {
        // Not saved: the pause just won't survive a reload.
      }
    }
    hintButton.disabled = done || generating || paused;
    applyHintButton.hidden = !(
      hint?.values === state.values &&
      hint.hint.kind === "step" &&
      hint.hint.before.length > 0
    );
    applyHintButton.disabled = done || generating || paused;
    fillButton.disabled = done || generating || paused;
    const fill = FILL_BUTTON[fillMode];
    fillButton.textContent = fill.text;
    fillButton.title = `${fill.title} (F)`;
    fillButton.setAttribute("aria-label", fill.title);
    fillSelect.value = fillMode;
    pauseButton.hidden = !canPause();
    pauseButton.textContent = paused ? "▶" : "⏸";
    pauseButton.setAttribute("aria-label", paused ? "Resume" : "Pause");
    pauseButton.setAttribute("aria-pressed", String(paused));
    pauseCover.hidden = !paused;
    grid.inert = paused;
    grid.setAttribute("aria-hidden", String(paused));
    renderTimer();
    renderBest();
    renderHints();
    renderDaily();
    renderTarget();
    app.classList.toggle("solved", solved);
    app.classList.toggle("generating", generating);
    app.classList.toggle("paused", paused);
    app.classList.toggle("gave-up", gaveUp());
    if (!solved) explainTechnique = null;
    setStatus(solved);
    challengeButton.hidden = !solved;
    confirmBar.hidden = pending === null;
    if (pending !== null) {
      confirmText.textContent = `${pending.question} This puzzle, its notes and time will be lost.`;
      confirmYes.textContent = pending.yes ?? "New game";
    }
    renderLeaders();
    renderShare();
  }

  function select(i: number): void {
    if (i < 0 || i >= CELLS || paused) return;
    selected = i;
    padHighlight = 0;
    message = "";
    dismissPending();
    if (session?.started && session.mode === "coop")
      session.conn.send({ type: "cursor", cell: i });
    render();
  }

  /** Clear the selection (tapping the selected cell again, or Escape), so
   * pad digits highlight instead of entering. */
  function deselect(): void {
    if (selected === null || paused) return;
    selected = null;
    message = "";
    if (session?.started && session.mode === "coop")
      session.conn.send({ type: "cursor", cell: -1 });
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
    const prev = state;
    const wasSolved = isComplete(state);
    history = pushHistory(history, next);
    state = next;
    message = "";
    dismissPending();
    if (!wasSolved && isComplete(state)) onSolved();
    shareLocalChange(prev);
    save();
    saveHistory();
    render();
    if (!boardPanel.hidden) renderLeaderboard();
  }

  /** Highlight a digit's cells and notes, or stop if it already is. */
  function highlightDigit(d: number): void {
    if (paused || d < 1 || d > 9) return;
    padHighlight = padHighlight === d ? 0 : d;
    render();
  }

  function input(value: number): void {
    if (selected === null && value !== 0) {
      highlightDigit(value);
      return;
    }
    if (selected === null || finished() || generating || paused) return;
    if (padHighlight !== 0) {
      padHighlight = 0;
      render();
    }
    if (raceWaiting()) {
      message = "The race starts when your friend joins.";
      render();
      return;
    }
    if (value === 0) commit(clearCell(state, selected));
    else if (notesMode) commit(toggleNote(state, selected, value));
    else commit(setCell(state, selected, value));
  }

  /** Move through the history, keeping the clock where it is. */
  function travel(step: (h: History<GameState>) => History<GameState>): void {
    if (finished() || generating || paused) return;
    const moved = step(history);
    if (moved === history) return;
    const prev = state;
    state = {
      ...moved.present,
      elapsed: state.elapsed,
      challenge: state.challenge,
      hints: state.hints,
    };
    history = replacePresent(moved, state);
    message = "";
    dismissPending();
    shareLocalChange(prev);
    save();
    saveHistory();
    render();
  }

  function undo(): void {
    travel(undoHistory);
  }

  function redo(): void {
    travel(redoHistory);
  }

  /** Point at the next cell to fill; asked again, give its digit too. */
  function showHint(): void {
    if (finished() || generating || paused) return;
    if (raceWaiting()) {
      message = "The race starts when your friend joins.";
      render();
      return;
    }
    if (hint?.values === state.values && hint.level < hintLevels(hint.hint)) {
      hint = { ...hint, level: hint.level + 1 };
    } else {
      const found = findHint(state.values, state.solution);
      if (!found) return;
      hint = { values: state.values, hint: found, level: 1 };
    }
    // Every hint shown counts, so the solve won't be recorded.
    state = useHint(state);
    history = replacePresent(history, state);
    save();
    selected = hintFocus(hint.hint, hint.level);
    message = `💡 ${hintText(hint.hint, hint.level)}`;
    dismissPending();
    render();
  }

  /** Remove the shown hint's eliminations from the notes (one undo step). */
  function applyHintEliminations(): void {
    if (finished() || generating || paused) return;
    if (hint?.values !== state.values || hint.hint.kind !== "step") return;
    const next = eliminateNotes(state, hint.hint.cands);
    if (next === state) {
      message = "✂ Your notes already match the hint.";
    } else {
      const removed = notesRemoved(state, next);
      commit(next);
      message = `✂ Removed ${removed} note${removed === 1 ? "" : "s"}. Undo puts them back.`;
    }
    render();
  }

  /** UI-only: notes the last "With eliminations" fill took out, shown faded for a moment. */
  let goneNotes: number[] | null = null;
  let goneTimer: ReturnType<typeof setTimeout> | undefined;
  function showGoneNotes(masks: number[] | null): void {
    clearTimeout(goneTimer);
    goneNotes = masks;
    if (masks) {
      goneTimer = setTimeout(() => {
        goneNotes = null;
        render();
      }, GONE_NOTES_MS);
    }
  }

  /** Note every empty cell's candidates, as one undoable move. */
  function fillAllNotes(): void {
    if (finished() || generating || paused) return;
    if (raceWaiting()) {
      message = "The race starts when your friend joins.";
      render();
      return;
    }
    const next =
      fillMode === "clean"
        ? cleanNotes(state)
        : fillNotes(state, fillMode === "eliminations");
    if (next === state) {
      message =
        fillMode === "clean"
          ? "✎ No notes clash with placed digits."
          : "✎ Notes are already filled in.";
      dismissPending();
      render();
      return;
    }
    const removed = notesRemoved(state, next);
    const all = fillMode === "eliminations" ? fillNotes(state, false) : null;
    commit(next);
    showGoneNotes(
      all ? all.notes.map((m, i) => m & ~(next.notes[i] ?? 0)) : null,
    );
    message =
      fillMode === "clean"
        ? `✎ Removed ${removed} wrong note${removed === 1 ? "" : "s"}. Undo puts them back.`
        : fillMode === "eliminations"
          ? "✎ Notes filled in, minus eliminations. Undo takes them back."
          : "✎ Notes filled in. Undo takes them back.";
    render();
  }

  function setNotesMode(on: boolean): void {
    notesMode = on;
    render();
  }

  /** Gave up a lost live race (see giveUp). */
  function gaveUp(): boolean {
    return session?.started === true && session.gaveUp;
  }

  /** Solved, or gave up: the clock and the board have stopped. */
  function finished(): boolean {
    return isComplete(state) || gaveUp();
  }

  /** Pausing is for solo play on an unfinished, ready board. */
  function canPause(): boolean {
    return !isComplete(state) && !generating && session === null;
  }

  /** Stop the clock and cover the board, or bring them back. */
  function togglePause(): void {
    if (!paused && !canPause()) return;
    paused = !paused;
    message = "";
    render();
    if (!paused) resumeButton.blur();
    else resumeButton.focus();
  }

  function tick(): void {
    if (finished() || document.hidden || raceWaiting() || generating || paused)
      return;
    state = addTime(state, 1);
    history = replacePresent(history, state);
    save();
    renderTimer();
  }

  function startGame(next: GameState, note = "", keepRoom = false): void {
    gameToken++;
    generating = false;
    paused = false;
    if (homeOpen) setHomeOpen(false);
    if (!keepRoom) leaveRoom();
    state = next;
    history = createHistory(state);
    pending = null;
    selected = null;
    padHighlight = 0;
    message = note;
    solvedNote = "";
    onlineNote = "";
    save();
    saveHistory();
    render();
    prefetchNext();
    if (state.daily !== undefined && !isComplete(state))
      ensureTicket(state.daily);
  }

  /** Generate a game in the background (needs `generate`). */
  function generateGame(difficulty: Difficulty): Promise<GameState> {
    const seed = nextSeed();
    return generate!(difficulty, seed).then(gameFromGenerated);
  }

  /** Start making the next `difficulty` puzzle, unless one is on its way. */
  function prefetch(difficulty: Difficulty): void {
    if (!generate || ready.has(difficulty)) return;
    const next = generateGame(difficulty);
    ready.set(difficulty, next);
    next.catch(() => ready.delete(difficulty));
  }

  /**
   * Make the current level's next puzzle, then (once that is done, as the
   * worker does one at a time) today's daily if it is still to play.
   */
  function prefetchNext(): void {
    prefetch(state.difficulty);
    const level = ready.get(state.difficulty);
    if (level) level.then(prefetchDaily, prefetchDaily);
  }

  /** Start making today's daily, unless it is solved, on the board or on its way. */
  function prefetchDaily(): void {
    const day = today();
    if (!generate || dailyResults[day] !== undefined || state.daily === day)
      return;
    if (dailyReady?.day === day) return;
    dailyPuzzle(day);
  }

  /** The day's generated daily puzzle, made once and kept for replays. */
  function dailyPuzzle(day: string): Promise<Puzzle> {
    if (dailyReady?.day === day) return dailyReady.puzzle;
    const puzzle = generate!(dailyDifficulty(day), dailySeed(day));
    const entry = { day, puzzle };
    dailyReady = entry;
    puzzle.catch(() => {
      if (dailyReady === entry) dailyReady = null;
    });
    return puzzle;
  }

  /** A new random game: at once without `generate`, else made ahead/off-thread. */
  function freshGame(difficulty: Difficulty): GameState | Promise<GameState> {
    if (!generate) return newGame(difficulty, nextSeed());
    const next = ready.get(difficulty) ?? generateGame(difficulty);
    ready.delete(difficulty);
    return next;
  }

  /** Today's daily puzzle (generated off the main thread when possible). */
  function freshDaily(day: string): GameState | Promise<GameState> {
    if (!generate) return dailyGame(day);
    return dailyPuzzle(day).then((p) => dailyGameFrom(day, p));
  }

  /** Start the game `request` makes, waiting for it if it is generated. */
  function launch(request: PendingGame): void {
    const next = request.start();
    if (!(next instanceof Promise)) {
      startGame(next, "", request.keepRoom);
      request.then?.();
      return;
    }
    const token = ++gameToken;
    generating = true;
    pending = null;
    message = "Making a new puzzle…";
    render();
    next.then(
      (game) => {
        if (token !== gameToken) return;
        startGame(game, "", request.keepRoom);
        request.then?.();
      },
      (e: unknown) => {
        if (token !== gameToken) return;
        generating = false;
        message = `Couldn't make a puzzle: ${errorText(e)}`;
        render();
      },
    );
  }

  function startNewGame(difficulty: Difficulty): void {
    launch({ question: "", start: () => freshGame(difficulty) });
  }

  /** Start `request` now, or ask first if there is progress to lose. */
  function requestGame(request: PendingGame): void {
    if (!hasProgress(state)) {
      launch(request);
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
      start: () => freshGame(difficulty),
    });
  }

  function confirmNewGame(): void {
    if (pending === null) return;
    launch(pending);
  }

  function cancelNewGame(): void {
    if (pending === null) return;
    dismissPending();
    render();
  }

  /** Drop the question, if any, as the player said no or played on. */
  function dismissPending(): void {
    const request = pending;
    pending = null;
    request?.cancel?.();
  }

  // --- Sharing -------------------------------------------------------------
  function shareLink(): string {
    return new URL(shareQuery(state), pageUrl).href;
  }

  function challengeLink(): string {
    const solved = isComplete(state) && hintsUsed(state) === 0;
    const query = challengeQuery(state, {
      ...(solved ? { time: state.elapsed } : { filled: filledCount(state) }),
      ...(playerName ? { name: playerName } : {}),
    });
    return new URL(query, pageUrl).href;
  }

  function progressLink(): string {
    return new URL(progressQuery(state), pageUrl).href;
  }

  function roomLink(): string {
    if (!session) return "";
    return new URL(`?room=${session.room}`, pageUrl).href;
  }

  /** The live mode the Co-op tab shows, or null for "pass the board". */
  function liveTab(): LiveMode | null {
    return shareMode === "progress" && coopMode !== "pass" ? coopMode : null;
  }

  function currentLink(): string {
    if (shareMode === "challenge") return challengeLink();
    if (liveTab()) return roomLink();
    if (shareMode === "progress") return progressLink();
    return shareLink();
  }

  function shareHintText(): string {
    const live = liveTab();
    if (live && session && session.mode === live)
      return `You're in room ${session.room}. Send your friend the link or the code.`;
    if (live === "race")
      return "Live race: you both solve this puzzle at the same time, each on your own board. Only how many cells each of you has right is shared, never the digits. The clock starts when your friend joins.";
    if (live === "coop")
      return "Live co-op: you both play on one shared board and see each other's moves as they happen.";
    if (shareMode === "progress")
      return "Pass the board: your friend carries on from your board, notes and time, and can send it back the same way.";
    if (shareMode === "challenge" && isComplete(state) && hintsUsed(state) > 0)
      return "You used hints, so your time isn't in the link: it's a plain race.";
    if (shareMode === "challenge")
      return isComplete(state)
        ? `Challenge a friend to beat your ${formatTime(state.elapsed)} on this puzzle.`
        : "Race a friend on this puzzle: each of you plays on your own clock. Solve it first to put your time in the link.";
    return state.daily !== undefined
      ? "Link to this daily puzzle: it counts as your friend's daily too."
      : "Link to this puzzle.";
  }

  function renderShare(): void {
    for (const [m, tab] of modeButtons) {
      tab.setAttribute("aria-selected", String(m === shareMode));
    }
    for (const [m, tab] of coopButtons) {
      tab.setAttribute("aria-selected", String(m === coopMode));
    }
    coopTabs.hidden = shareMode !== "progress" || !liveEnabled;
    shareHint.textContent = shareHintText();
    const live = liveTab();
    const inThisRoom = live !== null && session?.mode === live;
    nameLabel.hidden = shareMode !== "challenge" && live === null;
    liveBox.hidden = live === null;
    liveStart.textContent =
      live === "race" ? "Start a live race" : "Start live co-op";
    liveStart.hidden = joinLabel.hidden = inThisRoom;
    roomCode.hidden = leaveRoomButton.hidden = !inThisRoom;
    roomCode.textContent = session ? `Room code: ${session.room}` : "";
    linkLabel.hidden = live !== null && !inThisRoom;
    enterLabel.hidden = playButton.hidden = live !== null;
    linkInput.value = currentLink();
  }

  function setCoopMode(mode: CoopMode): void {
    coopMode = mode;
    shareMessage.textContent = "";
    renderShare();
  }

  function setShareMode(mode: ShareMode): void {
    shareMode = mode;
    if (mode === "progress" && session?.mode) coopMode = session.mode;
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
    if (session?.started) sendHello(session);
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
    const day = dailyToClaim(source, today());
    if (day !== null) return openDailyLink(source, day);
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

  /**
   * Open a link to `day`'s daily: it counts as the player's own daily once
   * its grid is checked against the real daily (generated here, off the main
   * thread when possible); a grid that doesn't match plays as a shared one.
   */
  function openDailyLink(source: PuzzleSource, day: string): string | null {
    let shared: GameState | null = null;
    if (source.kind !== "daily") {
      try {
        shared = gameFromSource(source);
      } catch (e) {
        return errorText(e);
      }
    }
    if (state.daily === day && (!shared || samePuzzle(shared, state))) {
      if (source.challenge) attachChallenge(source.challenge);
      else {
        message = "You're already playing this daily puzzle.";
        render();
      }
      return null;
    }
    const difficulty = dailyDifficulty(day);
    const when = day === today() ? "today's" : `the ${shortDay(day)}`;
    const who = source.challenge?.name;
    const done = dailyResults[day];
    requestGame({
      question: source.challenge
        ? `Take on ${who ? `${who}'s` : "the"} daily challenge (${shortDay(day)}, ${difficulty})?`
        : `Play ${when} daily puzzle (${difficulty})?`,
      yes: "Play daily",
      start: () => {
        const daily = freshDaily(day);
        return daily instanceof Promise
          ? daily.then((d) => matchDaily(shared, d, source.challenge))
          : matchDaily(shared, daily, source.challenge);
      },
      then: () => {
        if (state.daily !== day)
          message =
            "That isn't the daily puzzle this version makes, so it's played as a shared puzzle.";
        else if (done !== undefined)
          message = `You solved this daily in ${formatTime(done)}; replays don't change that.`;
        else message = "This counts as your daily.";
        render();
      },
    });
    return null;
  }

  function openPuzzle(text: string): string | null {
    if (/[?&]room=/.test(text)) return joinRoom(text);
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

  /** The message that goes with the link in the share sheet. */
  function shareText(): string {
    const live = liveTab();
    if (live === "race") return "Race me live at Sudoku!";
    if (live === "coop") return "Play Sudoku with me on one board!";
    if (shareMode === "progress") return "Your turn on this Sudoku!";
    if (
      shareMode === "challenge" &&
      isComplete(state) &&
      hintsUsed(state) === 0
    )
      return `Can you beat my ${formatTime(state.elapsed)} on this Sudoku?`;
    if (shareMode === "challenge") return "Race me on this Sudoku!";
    return "Try this Sudoku!";
  }

  async function sendLink(): Promise<void> {
    if (!options.share) return copyLink();
    const url = currentLink();
    try {
      await options.share({ title: "Sudoku", text: shareText(), url });
      shareMessage.textContent = "";
    } catch (err) {
      // Closing the share sheet is not an error worth a message.
      if (err instanceof Error && err.name === "AbortError") return;
      await copyLink();
    }
  }

  // --- Live play (see core/live.ts and server/) ---------------------------
  function saveLive(): void {
    const s = session;
    try {
      storage?.setItem(
        LIVE_KEY,
        s?.started && s.mode
          ? JSON.stringify({
              room: s.room,
              mode: s.mode,
              id: s.id,
              seq: s.seq,
              ...(s.gaveUp ? { gaveUp: true } : {}),
              ...(s.mode === "coop" && s.credit.some(Boolean)
                ? { credit: s.credit }
                : {}),
            })
          : "",
      );
    } catch {
      // As in save(): a reload just won't rejoin the room.
    }
  }

  function openSession(
    room: string,
    mode: LiveMode | null,
    started: boolean,
    id = newPlayerId(random),
    seq = 0,
  ): LiveSession {
    const s: LiveSession = {
      room,
      mode,
      id,
      conn: new LiveConnection({
        server: liveServer,
        room,
        id,
        ...(options.createSocket ? { createSocket: options.createSocket } : {}),
        onMessage: (m) => {
          if (session === s) onLiveMessage(s, m);
        },
        onStatus: (up) => {
          if (session !== s) return;
          s.connected = up;
          if (up) s.wasConnected = true;
          render();
        },
      }),
      connected: false,
      wasConnected: false,
      started,
      setup: null,
      roomBoard: null,
      seq,
      names: new Map(),
      progress: new Map(),
      online: new Set(),
      cursors: new Map(),
      result: "",
      rematch: null,
      peek: null,
      rematchBy: null,
      gaveUp: false,
      mismatched: new Set(),
      credit: emptyCredit(),
    };
    return s;
  }

  /** The other players we have heard from. */
  function others(s: LiveSession): string[] {
    return [...new Set([...s.names.keys(), ...s.progress.keys()])].filter(
      (id) => id !== s.id && !s.mismatched.has(id),
    );
  }

  function nameOf(s: LiveSession, id: string): string {
    return s.names.get(id) || "Your friend";
  }

  function possessive(name: string): string {
    return name === "Your friend" ? "your friend's" : `${name}'s`;
  }

  function sendHello(s: LiveSession): void {
    s.conn.send({ type: "hello", name: playerName, v: PROTOCOL_VERSION });
  }

  function sendProgress(s: LiveSession): void {
    s.conn.send({
      type: "progress",
      filled: filledCount(state),
      ...(isComplete(state) ? { solved: Math.floor(state.elapsed) } : {}),
      ...(s.gaveUp ? { gaveUp: true } : {}),
    });
  }

  /** A race whose host is still waiting for someone to join (or a rematch being set up). */
  function raceWaiting(): boolean {
    const s = session;
    if (s === null) return false;
    if (s.rematch && !s.started) return true;
    return (
      s.started &&
      s.mode === "race" &&
      others(s).length === 0 &&
      !isComplete(state)
    );
  }

  /** The fastest other player who finished the race: [id, seconds]. */
  function raceWinner(s: LiveSession): [string, number] | null {
    let winner: [string, number] | null = null;
    for (const [id, p] of s.progress) {
      if (id === s.id) continue;
      if (p.solved !== undefined && (!winner || p.solved < winner[1]))
        winner = [id, p.solved];
    }
    return winner;
  }

  /** A race a friend has won while this player is still solving. */
  function raceLost(s: LiveSession): boolean {
    return (
      s.started && s.mode === "race" && !finished() && raceWinner(s) !== null
    );
  }

  /** Stop the clock and the board once a friend has won the race. */
  function giveUp(): void {
    const s = session;
    if (!s || !raceLost(s)) return;
    const [id, seconds] = raceWinner(s)!;
    s.gaveUp = true;
    sendProgress(s);
    selected = null;
    padHighlight = 0;
    hint = null;
    saveLive();
    message =
      `You gave up at ${filledCount(state)}/${CELLS}. ` +
      `${nameOf(s, id)} won the race in ${formatTime(seconds)}.`;
    dismissPending();
    render();
  }

  /** A live race someone has finished: time for a rematch. */
  function raceOver(s: LiveSession): boolean {
    return (
      s.started &&
      s.mode === "race" &&
      (isComplete(state) ||
        [...s.progress.values()].some((p) => p.solved !== undefined))
    );
  }

  /**
   * After a race, listen in on the rematch room (sending nothing, so nobody
   * there counts us as a player) to tell this player when a friend is waiting.
   */
  function watchRematch(s: LiveSession): void {
    if (s.peek || session !== s || !raceOver(s)) return;
    const names = new Map<string, string>();
    let host: string | null = null;
    const update = (m: RelayedMessage) => {
      if (m.type === "hello") names.set(m.from, m.name);
      if (m.type === "setup" && m.mode === "race" && host === null)
        host = m.from;
      if (host === null || (m.from !== host && m.type !== "setup")) return;
      const name = names.get(host) || "";
      if (s.rematchBy === name) return;
      s.rematchBy = name;
      message = `${name || "Your friend"} wants a rematch.`;
    };
    s.peek = new LiveConnection({
      server: liveServer,
      room: nextRoomCode(s.room),
      id: newPlayerId(random),
      ...(options.createSocket ? { createSocket: options.createSocket } : {}),
      onMessage: (m) => {
        if (session !== s) return;
        if (m.type === "welcome") m.log.forEach(update);
        else if (m.type !== "joined" && m.type !== "left") update(m);
        render();
      },
      onStatus: () => {},
    });
  }

  function rematch(): void {
    const s = session;
    if (!liveEnabled || !s || !raceOver(s)) return;
    const difficulty = state.difficulty;
    leaveRoom();
    const r = openSession(nextRoomCode(s.room), "race", false);
    r.rematch = { difficulty, hosting: false };
    session = r;
    message = "Starting a rematch…";
    render();
  }

  /** Rematch: nobody is in the new room yet, so make a puzzle and open it. */
  function hostRematch(s: LiveSession): void {
    const difficulty = s.rematch!.difficulty;
    s.rematch!.hosting = true;
    launch({
      question: "",
      keepRoom: true,
      start: () => freshGame(difficulty),
      then: () => {
        if (session !== s || s.started) return;
        s.started = true;
        s.conn.send(setupMessage("race", state));
        sendHello(s);
        sendProgress(s);
        saveLive();
        coopMode = "race";
        message = "Rematch! The race starts when your friend joins.";
        render();
      },
    });
  }

  /** Co-op: cells the other players have selected. */
  function partnerCells(): Set<number> {
    const s = session;
    const out = new Set<number>();
    if (!s?.started || s.mode !== "coop") return out;
    for (const [id, cell] of s.cursors) {
      if (cell >= 0 && s.online.has(id)) out.add(cell);
    }
    return out;
  }

  /** Send what changed on this board to the room. */
  function shareLocalChange(prev: GameState): void {
    const s = session;
    if (!s?.started) return;
    if (s.mode === "coop") {
      creditChanges(s.credit, prev, state, s.id);
      for (const move of diffMoves(prev, state)) s.conn.send(move);
    } else if (filledCount(prev) !== filledCount(state)) {
      sendProgress(s);
    }
  }

  /** Co-op: "You placed 30, Dan 21." (empty when nobody is credited). */
  function creditText(s: LiveSession): string {
    const counts = contributions(s.credit, state);
    const rows = [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(([id, n]) => `${id === s.id ? "You" : nameOf(s, id)} ${n}`);
    return rows.length ? ` Cells placed: ${rows.join(", ")}.` : "";
  }

  /** The move that solved the puzzle (ours or, in co-op, a partner's). */
  function onSolved(): void {
    recordSolve();
    const s = session;
    if (!s?.started) return;
    if (s.mode === "race") {
      const winner = raceWinner(s);
      const gap = winner ? Math.floor(state.elapsed) - winner[1] : 0;
      s.result = winner
        ? `${nameOf(s, winner[0])} won the race in ${formatTime(winner[1])}` +
          (gap > 0 ? `, ${formatTime(gap)} ahead of you.` : ".")
        : "You won the race! 🏁";
    } else {
      const names = others(s).map((id) => nameOf(s, id));
      s.result = names.length
        ? `Solved together with ${names.join(", ")}!` + creditText(s)
        : "";
    }
  }

  /** A game that starts `game`'s puzzle again from the beginning. */
  function restartPuzzle(game: GameState): GameState {
    const fresh: GameState = {
      ...game,
      values: [...game.givens],
      notes: new Array<number>(CELLS).fill(0),
      elapsed: 0,
    };
    delete fresh.challenge;
    return fresh;
  }

  function startRoom(mode: LiveMode): void {
    if (!liveEnabled) return;
    const begin = () => {
      leaveRoom();
      const s = openSession(newRoomCode(random), mode, true);
      session = s;
      s.conn.send(setupMessage(mode, state));
      sendHello(s);
      if (mode === "race") sendProgress(s);
      saveLive();
      coopMode = mode;
      message = `Room ${s.room} is open. Send your friend the link or the code.`;
      render();
    };
    if (mode === "race" || isComplete(state)) {
      const fresh = restartPuzzle(state);
      requestGame({
        question:
          mode === "race"
            ? "Start a live race on this puzzle from the beginning?"
            : "Start live co-op on this puzzle?",
        start: () => fresh,
        then: begin,
      });
    } else {
      begin();
    }
  }

  function joinRoom(text: string): string | null {
    if (!liveEnabled) return "Live play isn't switched on in this version.";
    const code = parseRoomCode(text);
    if (!code) return "That isn't a room code (4 letters).";
    if (session?.room === code) {
      message = `You're already in room ${code}.`;
      render();
      return null;
    }
    leaveRoom();
    session = openSession(code, null, false);
    message = `Joining room ${code}…`;
    render();
    return null;
  }

  function leaveRoom(): void {
    const s = session;
    if (!s) return;
    session = null;
    if (pending?.keepRoom) pending = null;
    s.conn.close();
    s.peek?.close();
    saveLive();
  }

  /** The Update bar after "Update the app to play live", when Reload helps. */
  function offerLiveUpdate(): void {
    if (!options.reload || options.reloadUpdates === false) return;
    updateText.textContent =
      "A newer version is needed to play live. Reload to get it; your game is kept.";
    updateBar.hidden = false;
  }

  function onLiveMessage(s: LiveSession, m: ServerMessage): void {
    if (m.type === "welcome") {
      const gap = versionGap(versionOf(m));
      if (gap) {
        // The relay speaks another version: nothing here would work right.
        leaveRoom();
        message =
          gap === "newer"
            ? "Update the app to play live: the live server has a newer version."
            : "Live play is being updated. Try again in a few minutes.";
        if (gap === "newer") offerLiveUpdate();
        render();
        return;
      }
      s.online = new Set(m.online);
      for (const entry of m.log) onRelayed(s, entry, true);
      if (session === s && !s.started && !s.setup && !s.rematch)
        message = `Nobody has opened room ${s.room} yet. Check the code.`;
    } else if (m.type === "joined") {
      s.online.add(m.from);
      // Cursors aren't kept by the server: show ours to the newcomer.
      if (s.started && s.mode === "coop" && selected !== null)
        s.conn.send({ type: "cursor", cell: selected });
    } else if (m.type === "left") {
      s.online.delete(m.from);
      s.cursors.delete(m.from);
    } else {
      onRelayed(s, m, false);
    }
    if (session === s) {
      if (s.started) saveLive();
      else if (s.roomBoard && s.rematch && s.mode === "race") {
        // Rematch: a friend is already there, so join their race straight away.
        startGame(s.roomBoard, "", true);
        enterRoom(s);
      } else if (s.roomBoard && pending === null) offerRoomGame(s);
      else if (s.rematch && !s.rematch.hosting && m.type === "welcome")
        hostRematch(s);
    }
    render();
  }

  function onRelayed(s: LiveSession, m: RelayedMessage, replay: boolean): void {
    const fresh = m.seq > s.seq;
    s.seq = Math.max(s.seq, m.seq);
    if (m.from === s.id || session !== s) return;
    if (m.type === "hello") {
      const gap = versionGap(versionOf(m));
      if (gap) {
        if (!s.mismatched.has(m.from)) {
          s.mismatched.add(m.from);
          s.names.set(m.from, m.name);
          const who = nameOf(s, m.from);
          message =
            gap === "newer"
              ? `${who} has a newer version of the app. Update to play live together.`
              : `${who} has an older version of the app and needs to update it to play live.`;
        }
        return;
      }
      s.mismatched.delete(m.from);
    } else if (s.mismatched.has(m.from)) return;
    switch (m.type) {
      case "setup":
        receiveSetup(s, m);
        break;
      case "hello": {
        const known = s.names.has(m.from);
        s.names.set(m.from, m.name);
        if (!known && !replay && s.started) {
          message =
            s.mode === "race" && !isComplete(state)
              ? `${nameOf(s, m.from)} joined. Go!`
              : `${nameOf(s, m.from)} joined.`;
        }
        break;
      }
      case "progress": {
        const before = s.progress.get(m.from);
        s.progress.set(m.from, {
          filled: m.filled,
          ...(m.solved !== undefined ? { solved: m.solved } : {}),
          ...(m.gaveUp ? { gaveUp: true } : {}),
        });
        if (m.gaveUp && !before?.gaveUp && !replay && s.started) {
          const gave = `${nameOf(s, m.from)} gave up.`;
          message = isComplete(state) && message ? `${message} ${gave}` : gave;
        }
        if (
          m.solved !== undefined &&
          before?.solved === undefined &&
          !replay &&
          s.started &&
          !isComplete(state)
        ) {
          message = `${nameOf(s, m.from)} finished in ${formatTime(m.solved)}. Keep going!`;
        }
        break;
      }
      case "move":
        if (fresh) receiveMove(s, m);
        break;
      case "cursor":
        s.cursors.set(m.from, m.cell);
        break;
    }
  }

  function receiveSetup(s: LiveSession, m: RelayedMessage & SetupMessage) {
    if (s.setup) return;
    const gap = versionGap(versionOf(m));
    if (gap) {
      // Tell the host why we're going (they can't play with us either), then go.
      sendHello(s);
      leaveRoom();
      message =
        gap === "newer"
          ? `Update the app to play live: room ${s.room} was opened with a newer version.`
          : `Room ${s.room} was opened with an older version of the app. Ask your friend to update it.`;
      if (gap === "newer") offerLiveUpdate();
      return;
    }
    s.setup = m;
    s.mode = m.mode;
    if (s.started) {
      if (m.puzzle === setupMessage(m.mode, state).puzzle) return;
      if (s.rematch) {
        // Both asked for a rematch at once and their puzzle got there first.
        s.started = false;
      } else {
        // Rejoining after a reload: the board should be this room's puzzle.
        leaveRoom();
        message = "You left the live room: this is a different puzzle.";
        return;
      }
    }
    try {
      s.roomBoard = gameFromSetup(gameFromPuzzle(parseGrid(m.puzzle)), m);
    } catch (e) {
      leaveRoom();
      message = `Couldn't join room ${s.room}: ${errorText(e)}`;
    }
  }

  function receiveMove(
    s: LiveSession,
    m: MoveMessage & { from: string },
  ): void {
    if (!s.started) {
      if (s.roomBoard) s.roomBoard = applyMove(s.roomBoard, m);
      return;
    }
    if (s.mode !== "coop" || isComplete(state)) return;
    // Apply it to the whole history, so undo only takes back our own moves.
    const before = state;
    history = mapHistory(history, (g) => applyMove(g, m));
    state = history.present;
    creditChanges(s.credit, before, state, m.from);
    if (isComplete(state)) onSolved();
    save();
    saveHistory();
  }

  /** The room's game is on the board: say hello and play. */
  function enterRoom(s: LiveSession): void {
    const host = s.setup ? nameOf(s, s.setup.from) : "Your friend";
    s.started = true;
    s.roomBoard = null;
    sendHello(s);
    if (s.mode === "race") sendProgress(s);
    coopMode = s.mode ?? coopMode;
    saveLive();
    message =
      s.mode === "race"
        ? `The race is on against ${host === "Your friend" ? "your friend" : host}. Go!`
        : `You're playing together in room ${s.room}.`;
    render();
  }

  /** Ask (if needed) and then switch to the room's game. */
  function offerRoomGame(s: LiveSession): void {
    const host = s.setup ? nameOf(s, s.setup.from) : "Your friend";
    requestGame({
      question: `Join ${possessive(host)} live ${s.mode === "race" ? "race" : "co-op game"}?`,
      start: () => s.roomBoard!,
      keepRoom: true,
      yes: "Join",
      then: () => enterRoom(s),
      cancel: () => {
        if (session !== s) return;
        leaveRoom();
        message = `You didn't join room ${s.room}.`;
      },
    });
  }

  /** Read the saved live room (to rejoin after a reload). */
  function resumeRoom(): void {
    if (!liveEnabled) return;
    try {
      const data = JSON.parse(safeGet(storage, LIVE_KEY) || "null") as Record<
        string,
        unknown
      > | null;
      if (!data) return;
      const room = parseRoomCode(String(data.room ?? ""));
      const mode = data.mode as LiveMode;
      const { id, seq } = data;
      if (
        room === null ||
        !LIVE_MODES.includes(mode) ||
        !isPlayerId(id) ||
        !Number.isInteger(seq)
      )
        return;
      session = openSession(room, mode, true, id, seq as number);
      session.gaveUp = mode === "race" && data.gaveUp === true;
      if (
        Array.isArray(data.credit) &&
        data.credit.length === CELLS &&
        data.credit.every((c) => c === null || isPlayerId(c))
      )
        session.credit = data.credit as Credit;
      coopMode = mode;
    } catch {
      // A bad save: just don't rejoin.
    }
  }

  function racerChips(racers: Racer[], offline: Set<string>): HTMLElement[] {
    const lead = leaderOf(racers);
    return racers.map((r) => {
      const chip = el(
        "span",
        "racer",
        `${r.name} ${r.solved !== undefined ? `✓ ${formatTime(r.solved)}` : `${r.filled}/${CELLS}`}${r.gaveUp && r.solved === undefined ? " (gave up)" : ""}`,
      );
      chip.classList.toggle("leading", r.id === lead);
      chip.classList.toggle("offline", offline.has(r.id));
      if (offline.has(r.id)) chip.title = `${r.name} is offline`;
      return chip;
    });
  }

  /** The bar above the board: who's ahead, or who's playing with you. */
  function renderLeaders(): void {
    const s = session;
    const parts: HTMLElement[] = [];
    const note = (text: string) => parts.push(el("span", "leaders-note", text));
    if (s) {
      if (!s.started) {
        note(`Room ${s.room}: joining…`);
      } else if (s.mode === "race") {
        if (raceWaiting()) {
          note(`Room ${s.room}: waiting for a friend to join…`);
        } else {
          const me: Racer = {
            id: s.id,
            name: s.gaveUp ? "You (gave up)" : "You",
            filled: filledCount(state),
            ...(isComplete(state) ? { solved: Math.floor(state.elapsed) } : {}),
          };
          const rest = others(s).map((id): Racer => {
            const p = s.progress.get(id);
            return {
              id,
              name: nameOf(s, id) === "Your friend" ? "Friend" : nameOf(s, id),
              filled: p?.filled ?? 0,
              ...(p?.solved !== undefined ? { solved: p.solved } : {}),
              ...(p?.gaveUp ? { gaveUp: true } : {}),
            };
          });
          const away = new Set(
            rest.map((r) => r.id).filter((id) => !s.online.has(id)),
          );
          parts.push(...racerChips([me, ...rest], away));
        }
      } else {
        // Partners who were here but dropped stay listed, marked offline,
        // so it's clear why their moves stopped arriving.
        const partners = others(s);
        const here = partners.filter((id) => s.online.has(id));
        if (here.length || partners.some((id) => s.names.has(id))) {
          const names = partners
            .filter((id) => s.online.has(id) || s.names.has(id))
            .map(
              (id) =>
                (s.names.get(id) || "your friend") +
                (s.online.has(id) ? "" : " (offline)"),
            );
          note(
            `Co-op with ${names.join(", ")} · ${filledCount(state)}/${CELLS}`,
          );
          const counts = contributions(s.credit, state);
          if (counts.size > 0) {
            const mine = counts.get(s.id) ?? 0;
            const racers: Racer[] = [
              { id: s.id, name: "You", filled: mine },
              ...partners
                .filter((id) => counts.has(id))
                .map((id) => ({
                  id,
                  name: nameOf(s, id),
                  filled: counts.get(id) ?? 0,
                })),
            ];
            const top = leaderOf(racers);
            for (const r of racers) {
              const chip = el("span", "racer", `${r.name} ${r.filled}`);
              chip.classList.toggle("leading", r.id === top);
              chip.title = `Cells ${r.name === "You" ? "you" : r.name} placed`;
              parts.push(chip);
            }
          }
        } else {
          note(`Room ${s.room}: waiting for a friend…`);
        }
      }
      if (!s.connected) {
        const again = s.wasConnected;
        const status = el(
          "span",
          `leaders-offline live-status ${again ? "reconnecting" : "connecting"}`,
          again ? "Reconnecting…" : "Connecting…",
        );
        if (again)
          status.title = "Your moves will be sent when the connection is back";
        parts.push(status);
      }
    } else if (state.challenge?.filled !== undefined && !isComplete(state)) {
      const c = state.challenge;
      parts.push(
        ...racerChips(
          [
            { id: "me", name: "You", filled: filledCount(state) },
            { id: "them", name: c.name ?? "Friend", filled: c.filled! },
          ],
          new Set(),
        ),
      );
      note("(their count when they sent the link)");
    }
    leadersText.replaceChildren(...parts);
    leaders.hidden = parts.length === 0;
    leaveButton.hidden = !s;
    giveUpButton.hidden = !(s && raceLost(s));
    const over = s !== null && raceOver(s);
    rematchButton.hidden = !over;
    if (over) {
      rematchButton.textContent =
        s.rematchBy !== null ? "Join rematch" : "Rematch";
      watchRematch(s);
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
    if (!target?.dataset.index) return;
    const i = Number(target.dataset.index);
    // Tapping the selected cell again deselects it.
    if (i === selected) deselect();
    else select(i);
  });
  // Long-pressing a pad digit highlights it (without entering it).
  let pressTimer: ReturnType<typeof setTimeout> | undefined;
  let longPressed = false;
  const cancelPress = () => clearTimeout(pressTimer);
  pad.addEventListener("pointerdown", (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>(".num");
    if (!target?.dataset.value) return;
    const d = Number(target.dataset.value);
    longPressed = false;
    cancelPress();
    pressTimer = setTimeout(() => {
      longPressed = true;
      padHighlight = 0; // a long press always turns it on
      highlightDigit(d);
    }, LONG_PRESS_MS);
  });
  pad.addEventListener("pointerup", cancelPress);
  pad.addEventListener("pointerleave", cancelPress);
  pad.addEventListener("pointercancel", cancelPress);
  // No context menu / text selection popup on a long press.
  pad.addEventListener("contextmenu", (e) => e.preventDefault());
  pad.addEventListener("click", (e) => {
    if (longPressed) {
      longPressed = false;
      return;
    }
    const target = (e.target as HTMLElement).closest<HTMLElement>(".num");
    if (target?.dataset.value) input(Number(target.dataset.value));
  });
  erase.addEventListener("click", () => input(0));
  undoButton.addEventListener("click", undo);
  redoButton.addEventListener("click", redo);
  notesButton.addEventListener("click", () => setNotesMode(!notesMode));
  hintButton.addEventListener("click", showHint);
  applyHintButton.addEventListener("click", applyHintEliminations);
  fillButton.addEventListener("click", fillAllNotes);
  pauseButton.addEventListener("click", togglePause);
  resumeButton.addEventListener("click", togglePause);
  newButton.addEventListener("click", () =>
    requestNewGame(difficultySelect.value as Difficulty),
  );
  // Picking a level starts making its next puzzle, ready for "New game".
  difficultySelect.addEventListener("change", () =>
    prefetch(difficultySelect.value as Difficulty),
  );
  updateLater.addEventListener("click", () => (updateBar.hidden = true));
  updateReload.addEventListener("click", () => {
    save();
    options.reload?.();
  });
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
  coopTabs.addEventListener("click", (e) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>(".coop-mode");
    if (tab?.dataset.coop) setCoopMode(tab.dataset.coop as CoopMode);
  });
  liveStart.addEventListener("click", () => {
    const mode = liveTab();
    if (mode) startRoom(mode);
  });
  function joinEntered(): void {
    const error = joinRoom(codeInput.value);
    if (error) {
      shareMessage.textContent = error;
      return;
    }
    codeInput.value = "";
    setShareOpen(false);
  }
  joinButton.addEventListener("click", joinEntered);
  codeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") joinEntered();
  });
  const leaveAndSay = () => {
    if (!session) return;
    leaveRoom();
    message = "You left the live room.";
    render();
  };
  leaveButton.addEventListener("click", leaveAndSay);
  rematchButton.addEventListener("click", rematch);
  giveUpButton.addEventListener("click", giveUp);
  leaveRoomButton.addEventListener("click", leaveAndSay);
  playButton.addEventListener("click", playEntered);
  copyButton.addEventListener("click", () => void copyLink());
  sendButton.addEventListener("click", () => void sendLink());
  dailyButton.addEventListener("click", playDaily);
  boardButton.addEventListener("click", () =>
    setBoardOpen(boardPanel.hidden === true),
  );
  closeBoard.addEventListener("click", () => setBoardOpen(false));
  boardTabs.addEventListener("click", (e) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>(
      ".leaderboard-tab",
    );
    if (tab?.dataset.difficulty) showTab(tab.dataset.difficulty as BoardTab);
  });
  optIn.addEventListener("change", () => setOnlineEnabled(optIn.checked));
  onlineNameInput.addEventListener("input", () =>
    setName(onlineNameInput.value),
  );
  onlineRefresh.addEventListener("click", () => void loadOnline());
  let removeArmed = false;
  const disarmRemove = () => {
    removeArmed = false;
    onlineRemove.textContent = "Remove my entries";
  };
  onlineRemove.addEventListener("click", () => {
    if (!removeArmed) {
      removeArmed = true;
      onlineRemove.textContent = "Tap again to delete all my entries";
      return;
    }
    disarmRemove();
    onlineRemove.disabled = true;
    void removeOnlineEntries().then((ok) => {
      onlineRemove.disabled = false;
      onlineStatus.textContent = ok
        ? "Your entries were deleted and posting is off."
        : "Couldn't reach the server for every day. Posting is off; try Remove again when you're online.";
    });
  });
  onlinePrev.addEventListener("click", () => stepOnlineDay(-1));
  onlineNext.addEventListener("click", () => stepOnlineDay(1));
  fillSelect.addEventListener("change", () =>
    setFillMode(parseFillMode(fillSelect.value)),
  );
  themeSelect.addEventListener("change", () =>
    setTheme(parseTheme(themeSelect.value)),
  );

  // --- Start screen, menu and settings --------------------------------------
  /** The start screen is showing instead of the game. */
  let homeOpen = false;

  function setHomeOpen(open: boolean): void {
    homeOpen = open;
    home.hidden = !open;
    app.classList.toggle("home-view", open);
    if (open) {
      setMenuOpen(false);
      renderHome();
    }
  }

  function renderHome(): void {
    const resumable = !isComplete(state) && !finished();
    continueButton.hidden = !resumable;
    continueButton.textContent = `Continue · ${capitalize(state.difficulty)} · ${formatTime(state.elapsed)}`;
    const day = today();
    const done = dailyResults[day] !== undefined;
    const streak = dailyStreak(dailyResults, day);
    homeDaily.textContent =
      `📅 Daily puzzle · ${shortDay(day)} · ${capitalize(dailyDifficulty(day))}` +
      (done ? " ✓" : streak > 1 ? ` · 🔥 ${streak}` : "");
    homeFriend.hidden = false;
  }

  function setMenuOpen(open: boolean): void {
    menuSheet.hidden = !open;
    menuButton.setAttribute("aria-expanded", String(open));
  }

  function setSettingsOpen(open: boolean): void {
    settingsPanel.hidden = !open;
    settingsButton.setAttribute("aria-expanded", String(open));
  }

  /** Leave the start screen for the game, then do `then` there. */
  function fromHome(then?: () => void): void {
    setHomeOpen(false);
    then?.();
    render();
  }

  homeButton.addEventListener("click", () => setHomeOpen(true));
  menuButton.addEventListener("click", () =>
    setMenuOpen(menuSheet.hidden === true),
  );
  // Picking something in the menu closes it (the level picker stays open).
  menuSheet.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("button")) setMenuOpen(false);
  });
  settingsButton.addEventListener("click", () =>
    setSettingsOpen(settingsPanel.hidden === true),
  );
  closeSettings.addEventListener("click", () => setSettingsOpen(false));
  continueButton.addEventListener("click", () => fromHome());
  homeLevels.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>(".home-level");
    if (b?.dataset.difficulty) {
      const d = b.dataset.difficulty as Difficulty;
      fromHome(() => requestNewGame(d));
    }
  });
  homeDaily.addEventListener("click", () => fromHome(playDaily));
  homeFriend.addEventListener("click", () =>
    fromHome(() => openShare("progress")),
  );
  homeEnter.addEventListener("click", () =>
    fromHome(() => openShare("puzzle")),
  );
  homeRecords.addEventListener("click", () =>
    fromHome(() => {
      setShareOpen(false);
      setBoardOpen(true);
    }),
  );
  homeSettings.addEventListener("click", () =>
    fromHome(() => setSettingsOpen(true)),
  );

  function onKey(e: KeyboardEvent): void {
    // Let form fields (difficulty picker, share panel) have their keys.
    if (
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    )
      return;
    if (homeOpen) return;
    if (e.key === "Escape") {
      // One thing per press: the menu or settings, an open explanation, the
      // pad highlight, a prompt or panel, then the selected cell.
      if (menuSheet.hidden !== true || settingsPanel.hidden !== true) {
        setMenuOpen(false);
        setSettingsOpen(false);
        return;
      }
      if (explainTechnique !== null) {
        explainTechnique = null;
        render();
        return;
      }
      const busy = padHighlight !== 0 || pending !== null || !boardPanel.hidden;
      if (padHighlight !== 0) {
        padHighlight = 0;
        render();
      }
      cancelNewGame();
      setBoardOpen(false);
      if (!busy) deselect();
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
    else if (e.key === "h" || e.key === "H") showHint();
    else if (e.key === "f" || e.key === "F") fillAllNotes();
    else if (e.key === "p" || e.key === "P") togglePause();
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
  /** Leaving the app (switching tabs/apps, locking the phone) pauses it, so
   * the board stays covered until the player is back and taps Resume. */
  let seenDay = today();
  function onVisibility(): void {
    if (!document.hidden) {
      // Back on a new day: make that day's daily and refresh the 📅 button.
      const day = today();
      if (day !== seenDay) {
        seenDay = day;
        prefetchDaily();
        render();
      }
      return;
    }
    if (paused || !canPause()) return;
    paused = true;
    message = "";
    render();
  }
  document.addEventListener("visibilitychange", onVisibility);
  /** Back online: post the solve that couldn't be sent (and get the ticket
   * an offline daily start missed), as at mount. */
  function onOnline(): void {
    if (state.daily !== undefined && !isComplete(state))
      ensureTicket(state.daily);
    void postPending();
  }
  const view = root.ownerDocument.defaultView;
  view?.addEventListener("online", onOnline);
  const timerId = setInterval(tick, 1000);

  applyTheme();
  resumeRoom();
  save();
  // Open on the start screen unless there is a game to carry on or the page
  // was opened from a link or room.
  const fromLink = SHARE_PARAMS.some((k) =>
    new URL(pageUrl).searchParams.has(k),
  );
  setHomeOpen(
    !fromLink &&
      session === null &&
      (savedGame === null || isComplete(state) || !hasProgress(state)),
  );
  render();
  openSharedFromUrl();
  prefetchNext();
  if (state.daily !== undefined && !isComplete(state))
    ensureTicket(state.daily);
  void postPending();

  /** Open a puzzle passed in the page URL, then drop it from the URL. */
  function openSharedFromUrl(): void {
    const url = new URL(pageUrl);
    let error: string | null = null;
    const room = url.searchParams.get("room");
    if (room !== null) {
      const problem = joinRoom(room);
      if (problem) error = `Couldn't join the live room: ${problem}`;
    } else {
      try {
        const source = parseShareQuery(url.search);
        if (!source) return;
        error = openSource(source);
      } catch (e) {
        error = errorText(e);
      }
      if (error) error = `Couldn't open the shared puzzle: ${error}`;
    }
    if (error) {
      message = error;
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
    getStats: () => stats,
    select,
    input,
    undo,
    redo,
    setNotesMode,
    showHint,
    fillNotes: fillAllNotes,
    togglePause,
    isPaused: () => paused,
    newGame: startNewGame,
    requestNewGame,
    playDaily,
    getDailyResults: () => dailyResults,
    getOnline: () => online,
    setOnlineEnabled,
    removeOnlineEntries,
    openBoard: (tab) => {
      setShareOpen(false);
      setBoardOpen(true, tab);
    },
    shareLink,
    challengeLink,
    progressLink,
    openShare,
    getName: () => playerName,
    setName,
    openPuzzle,
    getTheme: () => theme,
    setTheme,
    startRoom,
    joinRoom,
    rematch,
    giveUp,
    leaveRoom: () => {
      leaveRoom();
      render();
    },
    getRoom: () =>
      session ? { code: session.room, mode: session.mode } : null,
    roomLink,
    showUpdate: () => {
      updateText.textContent = UPDATE_TEXT;
      updateBar.hidden = false;
    },
    destroy: () => {
      session?.conn.close();
      session?.peek?.close();
      clearInterval(timerId);
      clearTimeout(pressTimer);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisibility);
      view?.removeEventListener("online", onOnline);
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

const WEEKDAYS = "Sun Mon Tue Wed Thu Fri Sat".split(" ");

/** "2026-12-19" -> "Sat 19 Dec". */
function shortDay(iso: string): string {
  if (!isDay(iso)) return iso;
  const [, m, d] = iso.split("-").map(Number);
  return `${WEEKDAYS[weekday(iso)]} ${d} ${MONTHS[(m ?? 1) - 1] ?? ""}`;
}

/** "2026-12-19" -> "19 Dec 2026". */
function formatDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1] ?? ""} ${y}`;
}

function errorText(e: unknown): string {
  return e instanceof Error ? `${e.message}.` : String(e);
}
