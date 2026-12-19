/**
 * The live-play relay: a Cloudflare Worker with one Durable Object per room.
 * Players connect a WebSocket to `/room/<CODE>?id=<player id>`; the room
 * logic itself is in room.ts. Deploy with `npx wrangler deploy` from this
 * folder (see README.md), then put the URL in src/ui/live-config.ts.
 */
import { isDay } from "../src/core/daily";
import { isPlayerId, parseRoomCode, PING, PONG } from "../src/core/live";
import { parseReport } from "../src/core/online-scores";
import {
  changeModeration,
  isAdmin,
  type ModerationData,
  NO_MODERATION,
  parseModeration,
} from "./moderation";
import {
  addReport,
  parseClear,
  parseReportEntry,
  type ReportEntry,
  reportList,
} from "./reports";
import { Heartbeats, Room, type RoomData } from "./room";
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
  delete(key: string): Promise<boolean>;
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
  /**
   * The one Moderation object: hidden names, filter words, banned ids and
   * players' reports.
   */
  MODERATION: RoomNamespace;
  /**
   * Secret for the /admin routes (`npx wrangler secret put ADMIN_TOKEN`, at
   * least 16 characters). Without it they answer 404.
   */
  ADMIN_TOKEN?: string;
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
/** Largest admin request body accepted. */
const MAX_ADMIN_BODY = 64 * 1024;
/** How long a day's board reuses the moderation lists before re-reading. */
const MODERATION_CACHE_MS = 60 * 1000;

function moderation(env: Env) {
  return env.MODERATION.get(env.MODERATION.idFromName("names"));
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const score =
      /^\/scores\/(\d{4}-\d{2}-\d{2})(\/ticket|\/delete|\/report)?$/.exec(
        url.pathname,
      );
    if (score) {
      if (request.method === "OPTIONS")
        return new Response(null, { status: 204, headers: CORS });
      const day = score[1]!;
      // Deleting your own entries works for any day, however old.
      if (score[2] === "/delete") {
        if (!isDay(day)) return json({ error: "Not a day" }, 400);
        return env.SCORES.get(env.SCORES.idFromName(day)).fetch(request);
      }
      // Any board the app can show can be read and reported from.
      const open =
        (request.method === "GET" && !score[2]) || score[2] === "/report"
          ? dayViewable
          : dayInRange;
      if (!isDay(day) || !open(day, Date.now()))
        return json({ error: "Not a day open for scores" }, 400);
      return env.SCORES.get(env.SCORES.idFromName(day)).fetch(request);
    }
    if (url.pathname.startsWith("/admin/")) return admin(request, url, env);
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

/**
 * The owner's routes (see README.md), all needing
 * `Authorization: Bearer <ADMIN_TOKEN>`:
 * - GET  /admin/moderation          -> { hidden, words, banned }
 * - POST /admin/moderation  { hide?, unhide?, words?, unwords?, ban?, unban? }
 *                                    -> same
 * - GET  /admin/scores/<day>        -> every entry of that day, with ids
 * - GET  /admin/reports              -> reported ids, most reported first
 * - POST /admin/reports  { clear }   -> same, without the cleared ids
 */
async function admin(request: Request, url: URL, env: Env): Promise<Response> {
  if (!env.ADMIN_TOKEN) return json({ error: "Not found" }, 404);
  if (!isAdmin(request.headers.get("Authorization"), env.ADMIN_TOKEN))
    return json({ error: "Unauthorized" }, 401);
  if (url.pathname === "/admin/moderation") {
    if (request.method !== "GET" && request.method !== "POST")
      return json({ error: "Use GET or POST" }, 405);
    const body = request.method === "POST" ? await request.text() : null;
    if (body !== null && body.length > MAX_ADMIN_BODY)
      return json({ error: "Too big" }, 413);
    return moderation(env).fetch(
      new Request("https://moderation/", { method: request.method, body }),
    );
  }
  if (url.pathname === "/admin/reports") {
    if (request.method !== "GET" && request.method !== "POST")
      return json({ error: "Use GET or POST" }, 405);
    const body = request.method === "POST" ? await request.text() : null;
    if (body !== null && body.length > MAX_ADMIN_BODY)
      return json({ error: "Too big" }, 413);
    return moderation(env).fetch(
      new Request("https://moderation/reports", {
        method: request.method,
        body,
      }),
    );
  }
  const scores = /^\/admin\/scores\/(\d{4}-\d{2}-\d{2})$/.exec(url.pathname);
  if (scores && isDay(scores[1]!)) {
    if (request.method !== "GET") return json({ error: "Use GET" }, 405);
    const day = scores[1]!;
    return env.SCORES.get(env.SCORES.idFromName(day)).fetch(
      new Request(`https://scores/admin/${day}`),
    );
  }
  return json({ error: "Not found" }, 404);
}

/**
 * The moderation lists (hidden names, filter words, banned ids; logic in
 * moderation.ts), saved under "data", and players' reports (reports.ts), one
 * per reported id under "r:<id>". Paths:
 * - "/": GET / POST the lists (from admin());
 * - "/report": POST { day, reporter, targets } (from a ScoreBoard);
 * - "/reports": GET / POST { clear } (from admin()).
 */
export class Moderation {
  private data: ModerationData = NO_MODERATION;

  constructor(private state: DurableObjectState) {
    void state.blockConcurrencyWhile(async () => {
      this.data = parseModeration(await state.storage.get("data"));
    });
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/report") return this.report(request);
    if (path === "/reports") return this.reports(request);
    if (request.method === "GET") return json(this.data);
    let raw: unknown;
    try {
      raw = JSON.parse(await request.text());
    } catch {
      return json({ error: "Bad JSON" }, 400);
    }
    const out = changeModeration(this.data, raw);
    if (!out.ok) return json({ error: out.error }, 400);
    this.data = out.data;
    await this.state.storage.put("data", this.data);
    return json(this.data);
  }

  private async report(request: Request): Promise<Response> {
    const { day, reporter, targets } = (await request.json()) as {
      day: string;
      reporter: string;
      targets: { id: string; name: string }[];
    };
    const storage = this.state.storage;
    for (const t of targets) {
      const old = parseReportEntry(await storage.get(`r:${t.id}`));
      const entry = addReport(old, reporter, t.name, day, Date.now());
      if (entry !== old) await storage.put(`r:${t.id}`, entry);
    }
    return json({ reported: true });
  }

  private async reports(request: Request): Promise<Response> {
    const storage = this.state.storage;
    if (request.method === "POST") {
      let clear: string[] | null = null;
      try {
        clear = parseClear(JSON.parse(await request.text()));
      } catch {
        // Reported below.
      }
      if (!clear) return json({ error: "Send { clear: [player ids] }" }, 400);
      for (const id of clear) await storage.delete(`r:${id}`);
    }
    const entries: [string, ReportEntry][] = [];
    for (const [k, raw] of await storage.list<unknown>({ prefix: "r:" })) {
      const e = parseReportEntry(raw);
      if (e) entries.push([k.slice(2), e]);
    }
    return json(reportList(entries, this.data));
  }
}

export class LiveRoom {
  private room = new Room();
  private sockets = new Set<ServerSocket>();
  private beats = new Heartbeats<ServerSocket>();
  /** How to drop each socket (tell the room the player left). */
  private closers = new Map<ServerSocket, () => void>();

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
      const now = Date.now();
      const ping = e.data === PING;
      this.beats.seen(socket, now, ping);
      this.sweep(now);
      if (ping) {
        try {
          socket.send(PONG);
        } catch {
          close();
        }
        return;
      }
      const result = this.room.receive(id, e.data);
      if (!result) return;
      this.broadcast(result.out);
      if (result.changed) void this.save();
    });
    const close = () => {
      this.beats.forget(socket);
      this.closers.delete(socket);
      if (!this.sockets.delete(socket)) return;
      const left = this.room.leave(id);
      if (left) this.broadcast(left);
    };
    this.closers.set(socket, close);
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

  /** Drop pinging sockets that went quiet (a phone that lost its network). */
  private sweep(now: number): void {
    for (const s of this.beats.stale(now)) {
      const close = this.closers.get(s);
      try {
        s.close(1001, "No heartbeat");
      } catch {
        // Already closed.
      }
      close?.();
    }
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
  private mod: { data: ModerationData; at: number } | null = null;

  constructor(
    private state: DurableObjectState,
    private env: Env,
  ) {}

  /** The moderation lists, re-read at most once a MODERATION_CACHE_MS. */
  private async moderation(): Promise<ModerationData> {
    const now = Date.now();
    if (this.mod && now - this.mod.at < MODERATION_CACHE_MS)
      return this.mod.data;
    try {
      const res = await moderation(this.env).fetch(
        new Request("https://moderation/"),
      );
      this.mod = { data: parseModeration(await res.json()), at: now };
    } catch {
      // Keep showing the board: with the last lists, or none.
      return this.mod?.data ?? NO_MODERATION;
    }
    return this.mod.data;
  }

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
    // "/scores/<day>[/ticket|/delete|/report]" from players, "/admin/<day>" from admin().
    const [, kind, day, ticket] = url.pathname.split("/");
    const scores = await this.state.blockConcurrencyWhile(() =>
      this.load(day!),
    );
    if (kind === "admin") return json(scores.entries(await this.moderation()));
    if (ticket === "report") return this.report(request, scores);
    if (ticket === "delete") {
      if (request.method !== "POST") return json({ error: "Use POST" }, 405);
      const text = await request.text();
      let id: unknown;
      try {
        id = (JSON.parse(text) as { id?: unknown } | null)?.id;
      } catch {
        return json({ error: "Bad JSON" }, 400);
      }
      if (text.length > MAX_BODY || !isPlayerId(id))
        return json({ error: "Bad player id" }, 400);
      if (scores.remove(id)) await this.state.storage.delete(`e:${id}`);
      return json({ removed: true });
    }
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
      return json(
        scores.board(isPlayerId(id) ? id : null, await this.moderation()),
      );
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
    const out = await scores.submit(raw, Date.now(), await this.moderation());
    if (!out.ok) return json({ error: out.error }, out.status);
    if (out.changed) {
      const id = (raw as { id: string }).id;
      await this.state.storage.put(`e:${id}`, scores.data.entries[id]);
    }
    return json(out.result);
  }

  /** A player flags a name: count it in the Moderation object. */
  private async report(request: Request, scores: ScoreDay): Promise<Response> {
    if (request.method !== "POST") return json({ error: "Use POST" }, 405);
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: "Too big" }, 413);
    let report = null;
    try {
      report = parseReport(JSON.parse(text));
    } catch {
      // Reported below.
    }
    if (!report) return json({ error: "Bad report" }, 400);
    const targets = scores.reported(report, await this.moderation());
    if (targets.length === 0) return json({ error: "Not on the board" }, 404);
    const res = await moderation(this.env).fetch(
      new Request("https://moderation/report", {
        method: "POST",
        body: JSON.stringify({ day: scores.day, reporter: report.id, targets }),
      }),
    );
    return res.ok
      ? json({ reported: true })
      : json({ error: "Try later" }, 503);
  }
}
