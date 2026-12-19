/**
 * The live-play relay: a Cloudflare Worker with one Durable Object per room.
 * Players connect a WebSocket to `/room/<CODE>?id=<player id>`; the room
 * logic itself is in room.ts. Deploy with `npx wrangler deploy` from this
 * folder (see README.md), then put the URL in src/ui/live-config.ts.
 */
import { isDay } from "../src/core/daily";
import { isPlayerId, parseRoomCode } from "../src/core/live";
import { Room, type RoomData } from "./room";
import {
  dayInRange,
  dayViewable,
  type DayData,
  newKey,
  ScoreDay,
  type ScoreEntry,
} from "./scores";

// The few Cloudflare runtime types used here (to avoid a types dependency).
interface DurableObjectStorage {
  get<T>(key: string): Promise<T | undefined>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
  put(key: string, value: unknown): Promise<void>;
  deleteAll(): Promise<void>;
  setAlarm(time: number): Promise<void>;
}
interface DurableObjectState {
  storage: DurableObjectStorage;
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
}
interface RoomNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}
interface Env {
  ROOMS: RoomNamespace;
  /** One ScoreBoard per day of the online daily leaderboard. */
  SCORES: RoomNamespace;
}
type ServerSocket = WebSocket & { accept(): void };
declare const WebSocketPair: new () => { 0: WebSocket; 1: ServerSocket };

/** A room is forgotten this long after its last message. */
const ROOM_TTL_MS = 2 * 24 * 60 * 60 * 1000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};
/** Largest score submission body accepted. */
const MAX_BODY = 1024;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const score = /^\/scores\/(\d{4}-\d{2}-\d{2})(\/ticket)?$/.exec(
      url.pathname,
    );
    if (score) {
      if (request.method === "OPTIONS")
        return new Response(null, { status: 204, headers: CORS });
      const day = score[1]!;
      const open =
        request.method === "GET" && !score[2] ? dayViewable : dayInRange;
      if (!isDay(day) || !open(day, Date.now()))
        return json({ error: "Not a day open for scores" }, 400);
      return env.SCORES.get(env.SCORES.idFromName(day)).fetch(request);
    }
    const m = /^\/room\/([A-Za-z]+)$/.exec(url.pathname);
    if (!m)
      return new Response("sudoku-steriods live server\n", { headers: CORS });
    const code = parseRoomCode(m[1]!);
    if (code === null) return new Response("Bad room code\n", { status: 400 });
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected a WebSocket\n", { status: 426 });
    }
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
  },
};

export class LiveRoom {
  private room = new Room();
  private sockets = new Set<ServerSocket>();

  constructor(private state: DurableObjectState) {
    void state.blockConcurrencyWhile(async () => {
      const saved = await state.storage.get<RoomData>("room");
      if (saved) this.room = new Room(saved);
    });
  }

  async fetch(request: Request): Promise<Response> {
    const id = new URL(request.url).searchParams.get("id");
    if (!isPlayerId(id))
      return new Response("Bad player id\n", { status: 400 });
    const pair = new WebSocketPair();
    const socket = pair[1];
    socket.accept();
    const { welcome, joined } = this.room.join(id);
    this.broadcast(joined);
    this.sockets.add(socket);
    socket.send(welcome);
    socket.addEventListener("message", (e: MessageEvent) => {
      if (typeof e.data !== "string") return;
      const result = this.room.receive(id, e.data);
      if (!result) return;
      this.broadcast(result.out);
      if (result.changed) void this.save();
    });
    const close = () => {
      if (!this.sockets.delete(socket)) return;
      const left = this.room.leave(id);
      if (left) this.broadcast(left);
    };
    socket.addEventListener("close", close);
    socket.addEventListener("error", close);
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
    } as ResponseInit);
  }

  /** Clean up rooms nobody has used for a while. */
  async alarm(): Promise<void> {
    if (this.sockets.size > 0) {
      await this.state.storage.setAlarm(Date.now() + ROOM_TTL_MS);
      return;
    }
    this.room = new Room();
    await this.state.storage.deleteAll();
  }

  private async save(): Promise<void> {
    await this.state.storage.put("room", this.room.data);
    await this.state.storage.setAlarm(Date.now() + ROOM_TTL_MS);
  }

  private broadcast(text: string): void {
    for (const s of this.sockets) {
      try {
        s.send(text);
      } catch {
        this.sockets.delete(s);
      }
    }
  }
}

/**
 * One day of the online daily leaderboard (logic in scores.ts). Saves the
 * day's ticket key under "key" and each player's entry under "e:<id>".
 */
export class ScoreBoard {
  private scores: ScoreDay | null = null;
  /** The ticket key is in storage (it is only saved once a ticket is made). */
  private keySaved = false;

  constructor(private state: DurableObjectState) {}

  private async load(day: string): Promise<ScoreDay> {
    if (this.scores) return this.scores;
    const storage = this.state.storage;
    // Viewing a past day that nobody played mustn't fill storage, so a new
    // key is only saved when the first ticket is signed with it.
    const saved = await storage.get<string>("key");
    this.keySaved = saved !== undefined;
    const data: DayData = { key: saved ?? newKey(), entries: {} };
    for (const [k, e] of await storage.list<ScoreEntry>({ prefix: "e:" }))
      data.entries[k.slice(2)] = e;
    this.scores = new ScoreDay(day, data);
    return this.scores;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const [, , day, ticket] = url.pathname.split("/");
    const scores = await this.state.blockConcurrencyWhile(() =>
      this.load(day!),
    );
    if (ticket === "ticket") {
      if (request.method !== "POST") return json({ error: "Use POST" }, 405);
      if (!this.keySaved) {
        await this.state.storage.put("key", scores.data.key);
        this.keySaved = true;
      }
      return json(await scores.ticket(Date.now()));
    }
    if (request.method === "GET") {
      const id = url.searchParams.get("id");
      return json(scores.board(isPlayerId(id) ? id : null));
    }
    if (request.method !== "POST")
      return json({ error: "Use GET or POST" }, 405);
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: "Too big" }, 413);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return json({ error: "Bad JSON" }, 400);
    }
    const out = await scores.submit(raw, Date.now());
    if (!out.ok) return json({ error: out.error }, out.status);
    if (out.changed) {
      const id = (raw as { id: string }).id;
      await this.state.storage.put(`e:${id}`, scores.data.entries[id]);
    }
    return json(out.result);
  }
}
