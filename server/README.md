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

## Protocol

Players connect to `wss://<host>/room/<CODE>?id=<player id>`. Messages are
JSON; their types and validation live in `src/core/live.ts`.
