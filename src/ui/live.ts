import {
  type ClientMessage,
  parseServerMessage,
  PING,
  PING_INTERVAL_MS,
  PONG,
  PONG_TIMEOUT_MS,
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
  /**
   * Where to listen for the network coming back (`online`) and the app coming
   * back to the front (`visibilitychange`). Defaults to the page's window; none
   * outside a browser.
   */
  events?: EventTarget;
  /** Whether the page is hidden (then a visibility change doesn't wake us). */
  hidden?: () => boolean;
}

/** URL of a room on the live server. */
export function roomUrl(server: string, room: string, id: string): string {
  const base = server.replace(/\/+$/, "");
  return `${base}/room/${encodeURIComponent(room)}?id=${encodeURIComponent(id)}`;
}

/**
 * A WebSocket to one room that reconnects by itself when it drops, and keeps
 * messages sent while offline until it is back. It pings the relay every
 * PING_INTERVAL_MS; once the relay has answered a ping on a socket, a ping
 * with no reply within PONG_TIMEOUT_MS counts as a drop, so a phone that
 * silently lost its network reconnects within seconds instead of waiting for
 * the browser to notice.
 */
export class LiveConnection {
  private socket: SocketLike | null = null;
  private queue: string[] = [];
  private closed = false;
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  /** The relay has answered a ping on this socket (so it understands them). */
  private heartbeat = false;
  connected = false;
  /** Removes the window listeners added in `listen`. */
  private unlisten: (() => void)[] = [];

  constructor(private options: LiveConnectionOptions) {
    this.listen();
    this.open();
  }

  /**
   * Check the connection now: skip any backoff wait, or ping a socket that
   * may have died while the phone was away, so a dead link is found within
   * PONG_TIMEOUT_MS instead of PING_INTERVAL_MS + PONG_TIMEOUT_MS.
   */
  wake(): void {
    if (this.closed) return;
    const socket = this.socket;
    if (socket === null) {
      if (this.retryTimer !== null) clearTimeout(this.retryTimer);
      this.retryTimer = null;
      this.open();
    } else if (socket.readyState === OPEN && this.heartbeat) {
      this.sendPing(socket);
    }
  }

  private listen(): void {
    const target =
      this.options.events ??
      (typeof window !== "undefined" ? (window as EventTarget) : null);
    if (!target) return;
    const hidden =
      this.options.hidden ??
      (() => typeof document !== "undefined" && document.hidden);
    const onOnline = () => this.wake();
    const onVisible = () => {
      if (!hidden()) this.wake();
    };
    target.addEventListener("online", onOnline);
    target.addEventListener("visibilitychange", onVisible);
    this.unlisten = [
      () => target.removeEventListener("online", onOnline),
      () => target.removeEventListener("visibilitychange", onVisible),
    ];
  }

  send(message: ClientMessage): void {
    const text = JSON.stringify(message);
    if (this.socket && this.socket.readyState === OPEN) this.socket.send(text);
    else this.queue.push(text);
  }

  /** Leave for good: no more reconnects or messages. */
  close(): void {
    this.closed = true;
    for (const off of this.unlisten) off();
    this.unlisten = [];
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.stopHeartbeat();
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
      this.startHeartbeat(socket);
      this.options.onStatus(true);
    };
    socket.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      // Anything from the relay shows the link is alive.
      if (this.pongTimer !== null) clearTimeout(this.pongTimer);
      this.pongTimer = null;
      if (e.data === PONG) {
        this.heartbeat = true;
        return;
      }
      const message = parseServerMessage(e.data);
      if (message) this.options.onMessage(message);
    };
    socket.onerror = () => socket.close();
    socket.onclose = () => this.dropped(socket);
  }

  /** `socket` is gone: say so and try again. */
  private dropped(socket: SocketLike): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.stopHeartbeat();
    const was = this.connected;
    this.connected = false;
    if (was) this.options.onStatus(false);
    this.retry();
  }

  private startHeartbeat(socket: SocketLike): void {
    this.stopHeartbeat();
    this.sendPing(socket);
    this.pingTimer = setInterval(() => this.sendPing(socket), PING_INTERVAL_MS);
  }

  private sendPing(socket: SocketLike): void {
    if (this.socket !== socket || socket.readyState !== OPEN) return;
    socket.send(PING);
    if (this.heartbeat && this.pongTimer === null) {
      this.pongTimer = setTimeout(() => {
        this.pongTimer = null;
        // No answer: give up on this socket without waiting for its close.
        socket.onclose = socket.onmessage = socket.onerror = null;
        socket.onopen = null;
        try {
          socket.close();
        } catch {
          // Already closing.
        }
        this.dropped(socket);
      }, PONG_TIMEOUT_MS);
    }
  }

  private stopHeartbeat(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    if (this.pongTimer !== null) clearTimeout(this.pongTimer);
    this.pingTimer = this.pongTimer = null;
    this.heartbeat = false;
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
