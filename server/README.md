# Live server

A tiny relay for live races and live co-op: a Cloudflare Worker with one
Durable Object per room. It passes messages between the players in a room
and keeps what a late or reconnecting player needs (the puzzle, each
player's latest progress and the co-op moves). Rooms are deleted two days
after their last message. It is not part of the Vite build.

- `room.ts`: the room logic, no network code (tested in `room.test.ts`).
- `worker.ts`: the Worker and the `LiveRoom` Durable Object around it.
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
