import { afterEach, describe, expect, it, vi } from "vitest";
import { PING, PING_INTERVAL_MS, PONG, PONG_TIMEOUT_MS } from "../core/live";
import { LiveConnection, roomUrl, type SocketLike } from "./live";
import { LIVE_SERVER } from "./live-config";

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  constructor(public url: string) {}
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }
  drop(): void {
    this.readyState = 3;
    this.onclose?.({} as CloseEvent);
  }
  receive(data: unknown): void {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent);
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe("live connection", () => {
  it("builds room URLs", () => {
    expect(roomUrl("wss://live.test/", "KXQB", "abcd1234")).toBe(
      "wss://live.test/room/KXQB?id=abcd1234",
    );
  });

  it("queues messages until open, reconnects when dropped, stops on close", () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const statuses: boolean[] = [];
    const messages: unknown[] = [];
    const conn = new LiveConnection({
      server: "wss://live.test",
      room: "KXQB",
      id: "abcd1234",
      createSocket: (url) => {
        const s = new FakeSocket(url);
        sockets.push(s);
        return s;
      },
      onMessage: (m) => messages.push(m),
      onStatus: (up) => statuses.push(up),
    });
    expect(sockets[0]!.url).toBe("wss://live.test/room/KXQB?id=abcd1234");
    conn.send({ type: "cursor", cell: 3 });
    expect(sockets[0]!.sent).toEqual([]);
    sockets[0]!.open();
    expect(sockets[0]!.sent).toEqual(['{"type":"cursor","cell":3}', "ping"]);
    sockets[0]!.receive({ type: "joined", from: "bbbb2222" });
    sockets[0]!.receive({ type: "junk" });
    expect(messages).toEqual([{ type: "joined", from: "bbbb2222" }]);

    sockets[0]!.drop();
    conn.send({ type: "cursor", cell: 4 });
    expect(statuses).toEqual([true, false]);
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    expect(sockets[1]!.sent).toEqual(['{"type":"cursor","cell":4}', "ping"]);

    conn.close();
    expect(sockets[1]!.closed).toBe(true);
    sockets[1]!.drop();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);
    expect(sockets[1]!.sent).toHaveLength(2); // no pings after close
  });

  function connect() {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const statuses: boolean[] = [];
    const messages: unknown[] = [];
    const conn = new LiveConnection({
      server: "wss://live.test",
      room: "KXQB",
      id: "abcd1234",
      createSocket: (url) => {
        const s = new FakeSocket(url);
        sockets.push(s);
        return s;
      },
      onMessage: (m) => messages.push(m),
      onStatus: (up) => statuses.push(up),
    });
    sockets[0]!.open();
    return { conn, sockets, statuses, messages };
  }
  const pings = (s: FakeSocket) => s.sent.filter((t) => t === PING).length;

  it("pings and reconnects when the relay stops answering", () => {
    const { conn, sockets, statuses, messages } = connect();
    const s = sockets[0]!;
    expect(pings(s)).toBe(1);
    s.onmessage?.({ data: PONG } as MessageEvent);
    expect(messages).toEqual([]); // pongs aren't messages
    vi.advanceTimersByTime(PING_INTERVAL_MS);
    expect(pings(s)).toBe(2);
    s.onmessage?.({ data: PONG } as MessageEvent);
    vi.advanceTimersByTime(PING_INTERVAL_MS + PONG_TIMEOUT_MS - 1);
    // Any message counts as an answer, not just a pong.
    s.receive({ type: "joined", from: "bbbb2222" });
    expect(statuses).toEqual([true]);
    vi.advanceTimersByTime(PING_INTERVAL_MS);
    expect(pings(s)).toBe(4);
    // The network silently died: no answer, no close event.
    vi.advanceTimersByTime(PONG_TIMEOUT_MS);
    expect(statuses).toEqual([true, false]);
    expect(s.closed).toBe(true);
    expect(conn.connected).toBe(false);
    s.drop(); // a late close from the dead socket changes nothing
    expect(statuses).toEqual([true, false]);
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    expect(pings(s)).toBe(4);
    conn.close();
  });

  function connectWith(events: EventTarget, hidden = () => false) {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const statuses: boolean[] = [];
    const conn = new LiveConnection({
      server: "wss://live.test",
      room: "KXQB",
      id: "abcd1234",
      createSocket: (url) => {
        const s = new FakeSocket(url);
        sockets.push(s);
        return s;
      },
      onMessage: () => {},
      onStatus: (up) => statuses.push(up),
      events,
      hidden,
    });
    sockets[0]!.open();
    sockets[0]!.receive({ type: "joined", from: "bbbb2222" });
    sockets[0]!.onmessage?.({ data: PONG } as MessageEvent);
    return { conn, sockets, statuses };
  }

  it("reconnects at once when the network comes back", () => {
    const events = new EventTarget();
    const { conn, sockets, statuses } = connectWith(events);
    sockets[0]!.drop();
    expect(statuses).toEqual([true, false]);
    events.dispatchEvent(new Event("online")); // no backoff wait
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    expect(statuses).toEqual([true, false, true]);
    // The timer that was waiting is gone, so nothing opens a third socket.
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);
    conn.close();
  });

  it("doesn't open a second socket while one is still connecting", () => {
    const events = new EventTarget();
    const { conn, sockets } = connectWith(events);
    sockets[0]!.drop();
    events.dispatchEvent(new Event("online"));
    events.dispatchEvent(new Event("online"));
    expect(sockets).toHaveLength(2);
    conn.close();
  });

  it("pings a live socket at once when the app comes back, and drops it if silent", () => {
    const events = new EventTarget();
    let hidden = true;
    const { conn, sockets, statuses } = connectWith(events, () => hidden);
    const s = sockets[0]!;
    vi.advanceTimersByTime(PING_INTERVAL_MS - 1000);
    events.dispatchEvent(new Event("visibilitychange"));
    expect(pings(s)).toBe(1); // hidden: nothing to check
    hidden = false;
    events.dispatchEvent(new Event("visibilitychange"));
    expect(pings(s)).toBe(2);
    // No answer within the pong timeout: the dead socket is replaced.
    vi.advanceTimersByTime(PONG_TIMEOUT_MS);
    expect(statuses).toEqual([true, false]);
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    conn.close();
  });

  it("leaves the listeners alone after close", () => {
    const events = new EventTarget();
    const { conn, sockets } = connectWith(events);
    conn.close();
    events.dispatchEvent(new Event("online"));
    expect(sockets).toHaveLength(1);
  });

  it("never times out against a relay that doesn't answer pings", () => {
    const { conn, sockets, statuses } = connect();
    vi.advanceTimersByTime(10 * PING_INTERVAL_MS);
    expect(pings(sockets[0]!)).toBe(11);
    expect(statuses).toEqual([true]);
    expect(sockets).toHaveLength(1);
    conn.close();
  });
});

describe("LIVE_SERVER", () => {
  it("is empty or a secure WebSocket URL without a trailing slash", () => {
    expect(LIVE_SERVER).toMatch(/^(wss:\/\/[a-z0-9.-]+[a-z0-9])?$/);
  });
});
