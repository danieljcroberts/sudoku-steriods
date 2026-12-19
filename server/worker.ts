/**
 * The live-play relay: a Cloudflare Worker with one Durable Object per room.
 * Players connect a WebSocket to `/room/<CODE>?id=<player id>`; the room
 * logic itself is in room.ts. Deploy with `npx wrangler deploy` from this
 * folder (see README.md), then put the URL in src/ui/live-config.ts.
 */
import { isPlayerId, parseRoomCode } from "../src/core/live";
import { Room, type RoomData } from "./room";

// The few Cloudflare runtime types used here (to avoid a types dependency).
interface DurableObjectStorage {
  get<T>(key: string): Promise<T | undefined>;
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
}
type ServerSocket = WebSocket & { accept(): void };
declare const WebSocketPair: new () => { 0: WebSocket; 1: ServerSocket };

/** A room is forgotten this long after its last message. */
const ROOM_TTL_MS = 2 * 24 * 60 * 60 * 1000;

const CORS = { "Access-Control-Allow-Origin": "*" };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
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
