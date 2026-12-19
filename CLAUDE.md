# CLAUDE.md — notes for agents working on sudoku-steriods

A basic Sudoku game. Today it is a static TypeScript web app (Vite, no UI
framework). The long-term goal is an Android app, made by wrapping this same
web build with Capacitor (debug APK built in CI).

## Commands

- `npm ci` (install from the committed lockfile)
- `npm run dev`: dev server with hot reload
- `./test.sh`: **the factory's test gate**. It runs the type check, the Prettier check, Vitest and the Vite build. It must pass before every merge and should stay fast (currently about 3s).
- `npm run format`: fix formatting (run this if `./test.sh` fails at "format")
- `npm run build`: static output in `dist/`, with a relative `base` so it works from any sub-path

## Layout

```
src/core/   pure game logic: no DOM, no window, no localStorage
  board.ts      Grid = number[81], 0 = empty; parse/serialize to the 81-char string; UNITS/PEERS
  validate.ts   findConflicts / isSolved
  solver.ts     bitmask backtracking solver (MRV); countSolutions(limit) for uniqueness checks
  random.ts     seeded PRNG (mulberry32) + shuffle
  rater.ts      ratePuzzle(grid, max?): human-style logic solver (singles .. X-chains), reports the hardest technique needed
  hint.ts       findHint(values, solution): wrong digit first, else the rater's next placement (nextPlacement) and the eliminations before it, else the cell with fewest options; hintText(hint, level) / hintCells
  generator.ts  DIFFICULTIES (beginner..extreme); generatePuzzle(difficulty, seed): full grid, then remove clues while the rater can still solve it; retry until the rating matches
  history.ts    immutable undo/redo History<T> (past / present / future)
  saved-history.ts serializeHistory/deserializeHistory: undo/redo steps saved next to the game (values + packed notes per step)
  game.ts       immutable GameState (givens/values/solution) + save/load validation
  daily.ts      daily puzzle: dailySeed(day) (hash of the date), dailyDifficulty (by weekday), dailyGame, results + streak
  records.ts    best (fastest) solve time per difficulty: recordTime + save/load
  leaderboard.ts top 10 solves per difficulty: addEntry (returns rank) + save/load, migration from best times
  stats.ts      solve count + total time per difficulty: recordStat, averageTime, save/load, migration from the leaderboard
  theme.ts      THEMES (auto/light/dark/sepia/contrast), labels, parseTheme for saved values
  challenge.ts  challenge (`vs`/`by`/`f`) and co-op progress (`v`/`n`/`t`) link params, notes packing, time comparison
  live.ts       live play protocol (setup/hello/progress/move/cursor), validation, room codes (nextRoomCode for rematches), filledCount, diffMoves/applyMove, leaderOf
  online-scores.ts online daily leaderboard: request/response shapes (Ticket, Submission, OnlineBoard) + validation, onlineName, scoresBase (wss -> https), saved settings (opt-in, id, tickets, pending)
  share.ts      share links (?p=<81 chars>, ?seed=N&d=hard) and pasted puzzles -> GameState
  fixtures.ts   known puzzles for tests
src/ui/     plain-DOM UI
  app.ts        mountApp(root, { storage, nextSeed }) returns a handle (used by tests)
  live.ts       LiveConnection: WebSocket to a room, queues while offline, reconnects with backoff
  online.ts     OnlineScores: fetch client for the online daily board (injectable fetch, never throws)
  generate.ts   GenerateFn + workerGenerator (Web Worker client; falls back to the main thread if the worker dies) + handleGenerate
  generator.worker.ts the worker entry (main.ts loads it with `new Worker(new URL(...), { type: "module" })`)
  live-config.ts LIVE_SERVER: the live server URL ("" hides the live modes); app tests mock it to ""
  style.css     mobile-first layout
src/pwa/    offline / installable (PWA) support
  sw.ts         buildServiceWorker(files): pure generator of the service worker source
  plugin.ts     Vite plugin that emits sw.js at build time; PUBLIC_ASSETS lists public/ files to precache
  register.ts   registerServiceWorker(navigator), called from main.ts in production only
public/     manifest.webmanifest + icons (+ .well-known/assetlinks.json for the TWA), copied as-is into the build
server/     live-play relay + online daily scores: Cloudflare Worker + Durable Objects (worker.ts), pure room logic (room.ts) and score logic (scores.ts), both tested; not in the Vite build
src/main.ts entry point (mounts the app with window.localStorage)
```

## Rules

- `src/core` must stay free of DOM and browser APIs so it can be unit-tested and reused (e.g. on Android). Inject browser things like storage and seeds into the UI.
- Every new core function gets a test in the matching `*.test.ts`. UI behaviour gets a jsdom test in `src/ui/app.test.ts`. Add `// @vitest-environment jsdom` at the top of DOM tests.
- Generator tests use fixed seeds, so keep them deterministic. Don't add tests that loop over many random puzzles, because that slows `./test.sh`.
- `GameState` is immutable: `setCell`/`toggleNote`/`clearCell`/`addTime` return a new object, or the same object if nothing changed.
- Pencil notes are `GameState.notes`: one bitmask per cell (bit d = digit d). Placing a digit clears that cell's notes and removes the digit from its peers' notes. Selecting a cell with a digit highlights that digit in other cells' notes (`.notes .match`). A digit can also be highlighted from the number pad (UI-only `padHighlight`): long-press a pad digit (`LONG_PRESS_MS`, enters nothing), or tap it / type it with no cell selected; the pad button gets `.highlighted`. Tapping it again, Escape, selecting a cell, entering a digit or a new game clears it.
- The ✎ Fill button (or F) calls `fillNotes` (`game.ts`): every empty cell's notes become its candidates (digits not in its row/column/box, counting the player's entries), replacing notes it had, as one undo step. Pressing it again when nothing would change is not an undo step.
- Undo/redo history is a `History<GameState>` (`src/core/history.ts`) held by the UI. It is saved under `sudoku-steriods:history` (`src/core/saved-history.ts`: the givens, the present board and the last `SAVED_HISTORY_LIMIT` = 100 undo and redo steps, each as 81 digits + `encodeNotes`) whenever its steps change (commit, undo/redo, new game, co-op moves), not on clock ticks. On mount it is restored only if its givens and present board match the saved game, otherwise undo starts empty; restored steps take everything except values/notes from the saved game. A new move clears the redo stack. Undo and redo keep the current `elapsed` so they don't rewind the clock; clock ticks use `replacePresent` so they aren't undo steps. The timer ticks once a second while the page is visible and the puzzle isn't solved.
- "New game" asks first (an inline confirm bar, not `window.confirm`) when `hasProgress(state)` is true: any entry or pencil note on an unsolved puzzle. Escape, "Keep playing" or simply playing on dismisses it. `AppHandle.newGame` skips the prompt; `requestNewGame` is the button's behaviour.
- The saved game lives in `localStorage` under `sudoku-steriods:game`. If you change the shape of `GameState`, update `deserializeGame` so that old or bad saves fall back to a new game rather than crashing. Optional fields added later (`notes`, `elapsed`) are defaulted when they're missing or invalid, so older saves keep working.
- Best times live in `localStorage` under `sudoku-steriods:best` (`{ easy?: seconds, ... }`, see `src/core/records.ts`). A solve is recorded once, in `commit` on the move that turns the board from unsolved to solved, so reloading a solved game doesn't record it again. Shared/pasted puzzles count under their rated difficulty. The info bar shows the best time for the current game's difficulty.
- The leaderboard lives in `localStorage` under `sudoku-steriods:leaderboard` (`{ easy?: [{ seconds, date?, seed?, custom? }], ... }`, fastest first, top `LEADERBOARD_SIZE` = 10, see `src/core/leaderboard.ts`). It is updated in `recordSolve` next to the best times, so also once per solve. Ties keep the earlier solve first. `date` is the local day ("YYYY-MM-DD", from the injectable `now` option); shared/pasted puzzles (`seed: 0`) get `custom: true`. If no leaderboard is saved yet it starts from the best times (undated entries shown as "earlier"). The 🏆 toolbar button opens an inline panel (same pattern as Share) with a tab per difficulty, defaulting to the current game's; Escape closes it. The solve message gives the placing when it isn't a new best.
- Stats live in `localStorage` under `sudoku-steriods:stats` (`{ easy?: { solved, total } }`, see `src/core/stats.ts`), updated in `recordSolve` on every solve (not just top 10). If none are saved they start from the leaderboard's entries (so counts may be low for old players). The 🏆 panel ("Your solves") shows Solved / Average / Best for the selected tab above the list; Best comes from the best times.
- Daily puzzle (`src/core/daily.ts`): the 📅 toolbar button plays today's puzzle (local day from the `now` option), the same grid for everyone: seed = hash of "YYYY-MM-DD", difficulty by weekday (Mon/Tue easy, Wed/Thu medium, Fri/Sat hard, Sun expert). It asks first via the confirm bar when there is progress. The game carries `GameState.daily` (the day; optional, validated in `deserializeGame`), shown in the info bar as "📅 Sat 19 Dec". The first solve of each day is saved under `sudoku-steriods:daily` (`{ "YYYY-MM-DD": seconds }`) in `recordSolve`; replays don't change it. The solve message adds the streak (days in a row, still alive until a whole day is missed) and the button shows "📅✓" once today's is done. Daily solves also count on the normal leaderboard under their difficulty. Share/challenge links of a daily add `&daily=YYYY-MM-DD` (progress links don't); a link (`?p=...&daily=` or just `?daily=`) counts as the opener's daily only when the day is within one day of their today (`dailyToClaim`, time zones) and the grid matches the daily they generate (`matchDaily`, via `freshDaily`, so off the main thread); otherwise it plays as a normal/shared puzzle, so old links can't fill a streak. Generator changes change every daily puzzle, so keep the generator stable for a given seed.
- Themes: the picker under the board sets `data-theme` on `<html>` (`mountApp` option `themeRoot` overrides the element) and saves it in `localStorage` under `sudoku-steriods:theme`. Colours live only in CSS variables at the top of `style.css`, one block per theme; "auto" (the default) repeats the dark block inside `prefers-color-scheme: dark`. Use the variables (`--surface`, `--muted`, `--on-accent`, ...) rather than literal colours. A tiny inline script in `index.html` applies the saved theme before first paint. The phone status bar follows the theme: index.html has two `theme-color` metas (media light/dark); `applyTheme` sets them from `themeColors(theme)` (`THEME_COLORS` = each theme's `--bg`; "auto" uses light/dark, fixed themes both the same), and the inline script does the same before first paint. To add a theme: add it to `THEMES`/`THEME_LABELS`/`THEME_COLORS`, add a CSS block and add its colour to the inline script in index.html (tests check they all match).
- Hints: the 💡 Hint button (or H) calls `findHint` (`src/core/hint.ts`). The first press selects and highlights the cell to fill (`.hint-target`), the row/column/box of a hidden single (`.hint-area`) and, when an elimination is needed first, that pattern's cells (`.hint-pattern`, dashed), and names the technique; a second press on the same board gives the digit and explains why. The hint is tied to the `values` array it was made for, so any change of digits hides it (ticks and notes don't). The rater records what each step found (`StepInfo`) only when `Board.record` is on, so rating speed and results are unchanged. Hints are not recorded anywhere (solves with hints still count for times).
- Pause: the ⏸ button next to the timer (or P) sets the UI-only `paused` flag (not saved): the clock stops, `.app.paused` blurs the grid and hides its digits, and a "Paused / ▶ Resume" cover sits over it (`.board` wraps grid + cover). Input, selecting, undo/redo, hint and fill do nothing while paused. Pause isn't offered when solved, while generating or in a live room (`canPause`); starting a game unpauses.
- Keep dependencies minimal (dev-only so far: vite, typescript, vitest, jsdom, prettier). Commit `package-lock.json`.
- Vitest runs with `maxWorkers: 2` and `testTimeout: 30s` (`vite.config.ts`) because the factory runner is a small, heavily shared box. Without them, CPU starvation made trivial tests time out at random.
- TypeScript is v7 (the native compiler). `tsc --noEmit` is the type check, and Vite/Vitest do the transpiling. There is no `@types/node`, so tests read repo files with Vite `?raw` imports, not `node:fs` (CSS needs adding to `test.css.include` in `vite.config.ts`, or Vitest returns "").

## Generating off the main thread

- `main.ts` passes `mountApp` a `generate` option backed by a Web Worker. With it, "New game" and the daily puzzle are generated in the worker (`launch` in `app.ts`): the old board stays on hold (`.generating`, input/undo/clock paused, "Making a new puzzle…") until it arrives. Any other game starting meanwhile bumps `gameToken`, so a late puzzle is dropped.
- The next puzzle is made ahead of time, one per difficulty (`prefetch`): for the current game's level after each start and at mount, and for a level as soon as it is picked. So "New game" is usually instant. Once the level's puzzle is ready (the worker does one at a time), today's daily is made too unless it is already solved or on the board (`prefetchDaily`), and kept for replays, so 📅 is instant as well.
- Without `generate` (most tests) everything stays synchronous, as before. Seed links and the first game on a fresh install still generate synchronously (easy, fast).

## Sharing

- "Share" opens a panel with a link to the current puzzle and a box to paste a puzzle (81 chars, `.`/`0` blank, whitespace ignored) or a link.
- Share links always use the puzzle itself (`?p=...`), not the seed, so they survive generator changes. Seed links (`?seed=123&d=hard`, `d` defaults to easy) are accepted too.
- A pasted/linked puzzle must have exactly one solution; its difficulty is `rateDifficulty` (the rater's verdict, or "extreme" if the rater can't solve it). Custom puzzles get `seed: 0`.
- On start, `mountApp` reads `options.url`; a shared puzzle replaces the game (via the same confirm bar as "New game" when there is progress; kept as is when it's the puzzle already being played), then `replaceUrl` strips the share params so a reload resumes the saved game. Links are built relative to `options.url`, so they work under any sub-path.
- "Send…" (next to Copy) opens the native share sheet with the current tab's link and a short text (`shareText`). It only exists when `mountApp` gets the `share` option (`main.ts` passes `navigator.share` when the browser has it). Closing the sheet (`AbortError`) does nothing; any other failure falls back to Copy.
- The global keydown handler ignores events from inputs/textareas so typing a puzzle doesn't enter digits.
- The Share panel has three tabs: Puzzle (`?p=`), Challenge and Co-op. All link params are listed in `SHARE_PARAMS` (`share.ts`) and stripped after opening.
- Challenge: `?p=...&vs=<seconds>&by=<name>` (`src/core/challenge.ts`). `vs` is only added once the sender has solved the puzzle (before that it is a race link); `by` is the optional name from the name box, saved under `sudoku-steriods:name` and cleaned with `cleanName` (max 20 chars). Opening one sets `GameState.challenge` (`{ time?, name? }`, optional, validated in `deserializeGame`, kept through undo). The info bar shows "Beat Dan: 4:32" while playing; the solved message adds won/lost/tie. Opening a challenge for the puzzle already on the board just attaches it (so a friend's reply shows the result straight away). Times in links are trusted. After a solve, the ⚔ Challenge button opens the panel on the Challenge tab.
- Co-op ("pass the board"): `?p=...&v=<81 digits>&n=<notes>&t=<seconds>`. `n` packs 81 × 9 note bits into 122 base64url chars and is left out when there are no notes. `applyProgress` throws if `v` doesn't keep the givens. A progress link for the puzzle being played asks first (same confirm bar) unless the board is identical. The Co-op tab has a picker: Live race, Live co-op, Pass the board (the picker is hidden while `LIVE_SERVER` is empty).
- Race/challenge links sent before solving carry `&f=<cells right>` (`Challenge.filled`); the friend sees a leader bar "You 30/81 · Dan 41/81" instead of "Racing Dan".

## Live play

- `server/` relays JSON messages per room (`wss://<host>/room/<CODE>?id=<player id>`). It stamps `from` and a rising `seq`, sends every message to everyone (sender included) and keeps what a late/reconnecting player needs: the first `setup`, latest `hello`/`progress` per player, all `move`s. `cursor` is not kept. It is deployed as the Worker `sudoku-steriods-live` on the owner's Cloudflare account (`wss://sudoku-steriods-live.danieljcroberts.workers.dev`, set in `src/ui/live-config.ts`). `.github/workflows/live-server.yml` redeploys it (`npx wrangler@4 deploy` in `server/`, after tsc and the server/live tests) on pushes to main touching `server/` or `src/core/`, using the secrets `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`; without them it skips with a notice (`server/README.md`). Keep protocol changes backward compatible where you can: the site and the relay deploy separately, so for a moment old and new code may meet.
- Room codes are 4 letters; links are `?room=CODE` (in `SHARE_PARAMS`, stripped after opening; pasting one in the Share box joins too).
- Race: the host's puzzle restarts from empty (confirm if there is progress); the board and clock wait until another player's `hello` arrives. Players only send `progress` (correct-cell count from `filledCount`, `solved` seconds), never digits. The leader bar (`.leaders`) highlights `leaderOf`. The first finisher wins (shown in the solve message).
- Rematch: once someone has finished a race (`raceOver`), the leader bar shows a Rematch button. The rematch room is `nextRoomCode(room)` (`core/live.ts`, a hash of the old code), so nobody swaps codes and the server/protocol is unchanged. Pressing it opens the next room (`LiveSession.rematch`): if a race is already there it joins at once (no confirm), otherwise it hosts a new puzzle of the same difficulty. If both host at once, the server keeps the first setup and the other player adopts it (`receiveSetup`). After a race the app also listens quietly in the next room (`LiveSession.peek`, sends nothing so it isn't counted as a player) and says "Dan wants a rematch." with a "Join rematch" button.
- Co-op: `setup` carries the host's board and notes. Every local change (commit, undo, redo) is sent as `move`s from `diffMoves(prev, state)` (full cell content, so the later move wins). A partner's move is applied to the whole undo history (`mapHistory`), so undo only takes back your own moves. Partners' selected cells get `.partner` (`--partner` colour in every theme).
- Connection status in the leader bar: "Connecting…" until the room first opens, then a pulsing "Reconnecting…" dot (`.live-status.reconnecting`, `LiveSession.wasConnected`) whenever `LiveConnection` has dropped; moves queue meanwhile. Partners the server reports as `left` stay listed: race chips get `.offline` (warn dot), co-op says "Co-op with Dan (offline)". The server only notices a dead phone when its socket closes.
- Joining asks first via the confirm bar ("Join") when there is progress; saying no or playing on leaves the room. Starting any other game leaves the room.
- The current room (`{ room, mode, id, seq }`) is saved under `sudoku-steriods:live`, so a reload rejoins and applies only moves with a higher `seq`.
- Tests: `src/ui/app.test.ts` "live play" runs two apps against the real `Room` behind fake sockets (`mountApp` options `liveServer`, `createSocket`, `random`).

## Online daily leaderboard

- Only the daily puzzle has a global board (everyone plays the same grid). It lives on the live server's host (`scoresBase(LIVE_SERVER)`, https), so it is hidden whenever `LIVE_SERVER` is "" (app tests mock it to ""; the online tests pass `liveServer` and a `fetch` backed by the real `server/scores.ts`).
- Server: `/scores/<day>` (GET `?id=` = top `ONLINE_TOP` = 50 + your place; POST = submit) and `POST /scores/<day>/ticket`. One `ScoreBoard` Durable Object per day (migration `v2`), which keeps a random HMAC key (so no Worker secret is needed) and one entry per player id (their best time). Anti-cheat is in `server/scores.ts` (ticket signature/age, claimed time ≤ real time since the ticket + slack, a solved grid keeping the givens, ≥ 1 s per empty cell, submissions per id); the worker refuses days that aren't today/yesterday somewhere. The server can't regenerate the puzzle (too slow for the CPU limit), so it shows the puzzle most players posted.
- Client: settings under `sudoku-steriods:online` (`OnlineSettings`: `enabled` opt-in, off by default; random `id`; start `tickets` by day; one `pending` solve). A ticket is fetched whenever a daily starts (and at mount for an unsolved daily), opted in or not (it carries nothing personal), so opting in right after solving can still post. Only the first solve of a day is posted (in `recordSolve`, next to `recordDaily`); co-op solves aren't. Offline/5xx keeps it pending (retried at mount and when the 🌐 tab opens); a 4xx drops it and says why. The solve message adds "🌐 #7 of 213 today." (`onlineNote`).
- UI: the 🏆 panel gets a "🌐 Today" tab (default when the current game is a daily) with the opt-in checkbox, the name box (same name as challenge links, "Anonymous" when empty), a public-data note, the top 50 with your row `.you`, and your place below if you are further down.
- Past days: ‹ / › (`.online-prev`/`.online-next`) step the 🌐 tab back up to `ONLINE_PAST_DAYS` = 7 days (`onlineBack`, reset to today whenever the panel opens; boards cached by day). The worker serves GET for those days too (`dayViewable` in `server/scores.ts`; tickets and posts still need `dayInRange`), and a day's ticket key is only saved when its first ticket is signed, so viewing an unplayed day writes nothing.

## PWA / offline

- `sw.js` is generated at build time (no workbox/vite-plugin-pwa). It precaches every bundle file plus `PUBLIC_ASSETS`; the cache name is a hash of that list, so each deploy gets a fresh cache and old ones are deleted on activate.
- Page loads are network first (online users always get the latest `index.html`) with the cached `index.html` as the offline fallback. Other requests are cache first (assets are content-hashed).
- New versions activate at once (skipWaiting + claim), so a page left open runs old code under a new worker. `registerServiceWorker` (`register.ts`) calls `onUpdate` on `controllerchange` when the page already had a worker (not on the first install), and checks for a new sw.js hourly and whenever the page becomes visible. `main.ts` wires that to `AppHandle.showUpdate()`: the `.update` bar ("Update ready", Later / Reload) at the top. Reload saves the game, then calls the `mountApp` option `reload`.
- Inside the Capacitor app (`isNativeApp(window)`: `window.Capacitor` is set by the native bridge) `registerServiceWorker` registers nothing and unregisters any worker an older APK installed, because the APK already bundles the files and a second cache could serve stale assets after an app update.
- The service worker is not registered in `npm run dev`. To try offline mode, `npm run build && npm run preview`.
- Adding a file to `public/` means adding it to `PUBLIC_ASSETS` (a test checks they match). All URLs in the manifest and service worker must stay relative.
- Icons were drawn once with a throwaway PIL script; the SVG `public/icon.svg` is the same design.

## Difficulty

Difficulty is the hardest solving technique a puzzle needs (`src/core/rater.ts`, `TECHNIQUE_DIFFICULTY`):

- beginner: naked and hidden singles only, with at least `BEGINNER_CLUES` = 45 givens (`rater.ts`; the rater calls a singles-only puzzle beginner rather than easy when it has that many)
- easy: naked and hidden singles only (and at least `MIN_CLUES.easy` = 36 givens)
- medium: also locked candidates, naked/hidden pairs and triples
- hard: also X-wing, Y-wing, swordfish
- expert: also XYZ-wing, simple colouring (colour wrap and colour trap, clusters of 4+ cells), X-chains (alternating strong/weak links on one digit, found breadth-first)
- extreme: needs more than any technique the rater knows. `ratePuzzle` reports `difficulty: null` (unsolved) for these; `rateDifficulty(grid)` turns that into "extreme" for puzzles already known to be unique (shared/pasted puzzles use it too).

Every beginner..expert puzzle can be solved by these techniques without guessing, which also proves the solution is unique. Extreme puzzles are dug with `countSolutions` instead (uniqueness only) and kept when the rater gets stuck, about 1 in 3 attempts (~30 ms). The generator digs a random solved grid as far as logic of the chosen level allows, then keeps it only if it actually needs that level (about 1 in 11 attempts for hard, 1 in 6 for expert, so either takes ~150 ms on a desktop). Adding techniques after the hard ones only changes expert/extreme puzzles (and the Sunday daily): beginner..hard generation follows exactly the same path. Saves, leaderboards and stats from before extreme existed keep their old "expert" entries, which covered both. If you add a technique, add it to `STEPS` in order of difficulty and add a fixture puzzle that needs it to `rater.test.ts`.

## Deploy / Android

- Web: `dist/` is a static site. `.github/workflows/pages.yml` (added by the owner) runs `npm ci` and `./test.sh` on every push to `main` and publishes `dist/` to https://danieljcroberts.github.io/sudoku-steriods/ (repo is public, Pages Source: GitHub Actions). Keep the code free of secrets: it is public.
- Android: `capacitor.config.json` (appId, appName, webDir `dist`) is committed. `.github/workflows/android.yml` is a GitHub Actions workflow that builds a debug APK on every push to main: `npm ci && npm run build`, then installs Capacitor with `npm install --no-save` (so it is not a dependency and the lockfile is unchanged), runs `npx cap add android`, `./gradlew assembleDebug` and uploads `app-debug.apk` as an artifact (Actions → Android build → Artifacts). The `android/` project is generated in CI, not committed. The generated `build.gradle` gets `versionCode` = the run number and `versionName` = `package.json` version (sed, checked with grep).
- Release signing: when the secrets `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD` are set (owner-provided, see README "Release signing"), the same job also runs `bundleRelease assembleRelease` with Gradle's `-Pandroid.injected.signing.*` properties (so no signing config in the generated project), verifies the signatures and uploads `app-release.aab` + `app-release.apk` (artifact `sudoku-steriods-release`). Without them those steps are skipped with a notice. The keystore is decoded to `$RUNNER_TEMP` and deleted on exit; never commit it or print the secrets.
- Only add or change workflows when an issue explicitly asks for one. The factory does the web build, tests and hosting itself.
- Play Store TWA (Bubblewrap): `twa-manifest.json` (committed; packageId = the Capacitor appId, host `sudoku-steriods.pages.dev` on Cloudflare Pages, where the site sits at the root, `startUrl: /`, hand-bumped `appVersionCode`, `appVersion` = package.json version). `public/.well-known/assetlinks.json` lists the package and the SHA-256 fingerprints (upload key + Play app-signing key; public values, `AA:BB:..` form). It is deliberately not in `PUBLIC_ASSETS` (the precache test only globs `public/*`), and `test.sh` checks the build ships it. `.github/workflows/twa.yml` runs `npx @bubblewrap/cli@<pinned> update --skipVersionUpgrade` then `build` (signed with `TWA_KEYSTORE_BASE64` / `TWA_KEYSTORE_PASSWORD` / `TWA_KEY_PASSWORD`, passed as `BUBBLEWRAP_*` env vars; unsigned check build without them) and uploads `app-release-bundle.aab` + `app-release-signed.apk`. Icon URLs point at the GitHub Pages copy so the build doesn't depend on the TWA host. Setup steps for the owner are in README "Play Store (TWA)".
- Privacy policy (Play Console needs a URL): `public/privacy.html`, a standalone static page (inline CSS, follows the saved theme), linked from the app footer ("Privacy", `./privacy.html`) and precached (`PUBLIC_ASSETS`; offline navigations serve the cached page before falling back to index.html). Play listing URL: `https://sudoku-steriods.pages.dev/privacy.html`. If a feature starts sending or storing anything new (or `ROOM_TTL_MS` changes), update the page and its date; `src/privacy.test.ts` checks the key statements.
- `src/android.test.ts` checks the Capacitor and TWA configs and the workflows. Building the APK needs a JDK and the Android SDK, so do it in CI or a homelab container, not on the factory test runner.
