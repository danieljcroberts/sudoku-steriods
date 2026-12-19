# Live server

A tiny relay for live races and live co-op: a Cloudflare Worker with one
Durable Object per room. It passes messages between the players in a room
and keeps what a late or reconnecting player needs (the puzzle, each
player's latest progress and the co-op moves). Rooms are deleted two days
after their last message. It is not part of the Vite build.

- `room.ts`: the room logic, no network code (tested in `room.test.ts`).
- `scores.ts`: the online daily leaderboard logic and anti-cheat checks
  (tested in `scores.test.ts`).
- `worker.ts`: the Worker, the `LiveRoom` Durable Object and the
  `ScoreBoard` Durable Object (one per day of the online daily board).
- `wrangler.toml`: the Worker config (free plan: SQLite-backed Durable Object).

## Deploy (once)

```sh
cd server
npx wrangler login      # opens the Cloudflare sign-in
npx wrangler deploy
```

Wrangler prints the Worker's URL, e.g.
`https://sudoku-steriods-live.<your-subdomain>.workers.dev`. Put it in
`src/ui/live-config.ts` with `wss://` instead of `https://`:

```ts
export const LIVE_SERVER =
  "wss://sudoku-steriods-live.<your-subdomain>.workers.dev";
```

Until that is set, the app hides the live modes and works as before.

## Deploy from CI

`.github/workflows/live-server.yml` redeploys the Worker on every push to
`main` that touches `server/` or `src/core/` (the relay bundles the protocol
in `src/core/live.ts` and what it imports), after the type check and the
relay/protocol tests pass. It can also be run by hand (Actions → Live server
deploy → Run workflow). It needs two repository secrets (Settings → Secrets
and variables → Actions); without them the deploy is skipped with a notice:

| Secret                  | Value                                                       |
| ----------------------- | ----------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | an API token with only **Account → Workers Scripts → Edit** |
| `CLOUDFLARE_ACCOUNT_ID` | the account ID (Workers & Pages overview, right column)     |

Create the token at Cloudflare → My Profile → API Tokens → Create Token →
"Edit Cloudflare Workers" template, then trim it to _Account · Workers
Scripts · Edit_ on your one account (no zone permissions are needed for a
`workers.dev` Worker).

## Protocol

Players connect to `wss://<host>/room/<CODE>?id=<player id>`. Messages are
JSON; their types and validation live in `src/core/live.ts`.

## Online daily leaderboard

The same Worker serves the global board for the daily puzzle (plain HTTPS,
JSON bodies; shapes in `src/core/online-scores.ts`):

- `POST /scores/<YYYY-MM-DD>/ticket`: a signed start ticket `{ t, sig }`.
- `POST /scores/<YYYY-MM-DD>`: `{ id, name, seconds, puzzle, values, ticket }`
  returns `{ rank, total }` or `{ error }` with a 4xx status.
- `GET /scores/<YYYY-MM-DD>?id=<player id>`: `{ top, total, you }`.
- `POST /scores/<YYYY-MM-DD>/report`: `{ id, name, seconds }` (the reporter's
  id and the row's shown name and time) returns `{ reported: true }`, or 404
  when no such row is on the board's top 50.

Each day is its own `ScoreBoard` Durable Object (added by the `v2`
migration in `wrangler.toml`, applied by the next `wrangler deploy`). It
makes its own random key for signing tickets on first use, so there is no
secret to set. Only days that are today or yesterday somewhere on Earth
accept requests.

## Removing bad names

Names are free text, so the owner can hide them without a redeploy. A
hidden name is shown as "Anonymous" on every board (past days too); the
time stays. Two lists, kept in one `Moderation` Durable Object (`v3`
migration), logic in `moderation.ts`:

- **hidden ids**: hide one player's name;
- **words**: a simple filter. A name containing a word is hidden, ignoring
  case, spaces, punctuation, accents and look-alikes (`b.4.d` matches `bad`).
  It matches inside words too, so prefer longer words to avoid hiding
  innocent names.

## Reported names

Players can flag a name with the ⚑ button on the 🌐 tab (any day it can
show). The worker counts one report per reporting player id for each
reported id (in the `Moderation` object, logic in `reports.ts`), so instead
of reading every day's list, check the most reported names:

```sh
curl -H "$H" $S/admin/reports
# -> [{ "id", "name", "reports", "days", "last", "hidden", "banned" }, ...]
```

Hide or ban the id as below, then clear its reports (new reports start a
fresh count):

```sh
curl -H "$H" -d '{"clear":["<player id>"]}' $S/admin/reports
```

Reports never hide anything by themselves, and ids are made by the app, so
a count can be inflated by someone determined.

## Removing cheaters' times

Times that slip past the anti-cheat checks can be dropped with a third
list, **banned ids**: a banned player's entries are left off every board
(past days too), don't count towards the total or the shown puzzle, and new
posts from that id are accepted but never shown. Their entries stay in
storage, so unbanning brings them back. Find the id with
`/admin/scores/<day>` (banned entries show `"banned": true`).

Boards re-read the lists at most once a minute. Removing an id or word
brings the names (and times) back (nothing is rewritten).

The admin routes are off (404) until you set a token of 16+ characters
(this doesn't redeploy the code):

```sh
cd server
npx wrangler secret put ADMIN_TOKEN    # paste a long random string
```

Then (`H="Authorization: Bearer <token>"`, `S=https://<worker host>`):

```sh
# Who posted what on a day (ids, posted name, shown name, time):
curl -H "$H" $S/admin/scores/2026-12-19
# Hide a player's name / add filter words:
curl -H "$H" -d '{"hide":["<player id>"],"words":["badword"]}' $S/admin/moderation
# Drop a cheater's times from every board:
curl -H "$H" -d '{"ban":["<player id>"]}' $S/admin/moderation
# Undo:
curl -H "$H" -d '{"unhide":["<player id>"],"unwords":["badword"]}' $S/admin/moderation
curl -H "$H" -d '{"unban":["<player id>"]}' $S/admin/moderation
# Current lists:
curl -H "$H" $S/admin/moderation
```
