import {
  type ClientMessage,
  parseServerMessage,
  type ServerMessage,
} from "../core/live";

/** The part of a browser WebSocket the client uses (fakeable in tests). */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: Event) => unknown) | null;
  onmessage: ((ev: MessageEvent) => unknown) | null;
  onclose: ((ev: CloseEvent) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
}

export type SocketFactory = (url: string) => SocketLike;

const OPEN = 1;
/** Waits between reconnect attempts grow up to this. */
const MAX_RETRY_MS = 15_000;

export interface LiveConnectionOptions {
  /** Server base URL, e.g. "wss://live.example.workers.dev". */
  server: string;
  room: string;
  id: string;
  onMessage(message: ServerMessage): void;
  /** Called when the connection opens (true) or drops (false). */
  onStatus(connected: boolean): void;
  createSocket?: SocketFactory;
}

/** URL of a room on the live server. */
export function roomUrl(server: string, room: string, id: string): string {
  const base = server.replace(/\/+$/, "");
  return `${base}/room/${encodeURIComponent(room)}?id=${encodeURIComponent(id)}`;
}

/**
 * A WebSocket to one room that reconnects by itself when it drops, and keeps
 * messages sent while offline until it is back.
 */
export class LiveConnection {
  private socket: SocketLike | null = null;
  private queue: string[] = [];
  private closed = false;
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  connected = false;

  constructor(private options: LiveConnectionOptions) {
    this.open();
  }

  send(message: ClientMessage): void {
    const text = JSON.stringify(message);
    if (this.socket && this.socket.readyState === OPEN) this.socket.send(text);
    else this.queue.push(text);
  }

  /** Leave for good: no more reconnects or messages. */
  close(): void {
    this.closed = true;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    const s = this.socket;
    this.socket = null;
    if (s) {
      s.onclose = s.onmessage = s.onerror = s.onopen = null;
      s.close();
    }
  }

  private open(): void {
    const { server, room, id } = this.options;
    const create =
      this.options.createSocket ?? ((url: string) => new WebSocket(url));
    let socket: SocketLike;
    try {
      socket = create(roomUrl(server, room, id));
    } catch {
      this.retry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.retries = 0;
      this.connected = true;
      const queued = this.queue;
      this.queue = [];
      for (const text of queued) socket.send(text);
      this.options.onStatus(true);
    };
    socket.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      const message = parseServerMessage(e.data);
      if (message) this.options.onMessage(message);
    };
    socket.onerror = () => socket.close();
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      const was = this.connected;
      this.connected = false;
      if (was) this.options.onStatus(false);
      this.retry();
    };
  }

  private retry(): void {
    if (this.closed) return;
    const wait = Math.min(1000 * 2 ** this.retries, MAX_RETRY_MS);
    this.retries++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.closed) this.open();
    }, wait);
  }
}
