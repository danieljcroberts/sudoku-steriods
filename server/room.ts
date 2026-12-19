import {
  isPlayerId,
  MAX_MESSAGE,
  parseClientMessage,
  PROTOCOL_VERSION,
  type RelayedMessage,
  STALE_MS,
  type ServerMessage,
} from "../src/core/live";

/**
 * One live room, with no network code: the Worker (worker.ts) feeds it
 * connections and messages and sends out what it returns.
 *
 * The room is a relay. Every valid message goes to everyone in the room,
 * sender included (so they learn its `seq`, which only goes up). It also keeps what a player
 * who joins late (or reconnects) needs to catch up:
 * - the first `setup` (the puzzle),
 * - the latest `hello` and `progress` of each player,
 * - every co-op `move`, in order (up to MAX_MOVES).
 * `cursor` messages are passed on but not kept.
 */
export const MAX_MOVES = 5000;

/** What a room saves between restarts. */
export interface RoomData {
  seq: number;
  setup: RelayedMessage | null;
  /** Latest hello/progress per player, keyed `<id>:<type>`. */
  latest: Record<string, RelayedMessage>;
  moves: RelayedMessage[];
}

export function emptyRoom(): RoomData {
  return { seq: 0, setup: null, latest: {}, moves: [] };
}

export class Room {
  data: RoomData;
  /** Open connections per player id (a reconnect may overlap the old one). */
  private online = new Map<string, number>();

  constructor(data: RoomData = emptyRoom()) {
    this.data = data;
  }

  /** A player connected: the welcome for them and the news for the others. */
  join(id: string): { welcome: string; joined: string } {
    this.online.set(id, (this.online.get(id) ?? 0) + 1);
    const { setup, latest, moves } = this.data;
    const log = [
      ...(setup ? [setup] : []),
      ...Object.values(latest),
      ...moves,
    ].sort((a, b) => a.seq - b.seq);
    return {
      welcome: send({
        type: "welcome",
        log,
        online: [...this.online.keys()],
        v: PROTOCOL_VERSION,
      }),
      joined: send({ type: "joined", from: id }),
    };
  }

  /** A connection closed. Returns the news for the others, if they left. */
  leave(id: string): string | null {
    const n = (this.online.get(id) ?? 0) - 1;
    if (n > 0) {
      this.online.set(id, n);
      return null;
    }
    this.online.delete(id);
    return send({ type: "left", from: id });
  }

  /**
   * A message from player `id`. Returns what to send to everyone, or null to
   * drop it (invalid, too big, or a second setup). `changed` says whether
   * `data` changed and should be saved.
   */
  receive(id: string, text: string): { out: string; changed: boolean } | null {
    if (!isPlayerId(id) || text.length > MAX_MESSAGE) return null;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return null;
    }
    const msg = parseClientMessage(raw);
    if (!msg) return null;
    if (msg.type === "setup" && this.data.setup) return null;
    // Cursors aren't kept, so they don't take a new number: after a restart
    // the numbers carry on from the saved `seq` without going backwards.
    const seq = msg.type === "cursor" ? this.data.seq : ++this.data.seq;
    const relayed: RelayedMessage = { ...msg, from: id, seq };
    let changed = true;
    switch (relayed.type) {
      case "setup":
        this.data.setup = relayed;
        break;
      case "hello":
      case "progress":
        this.data.latest[`${id}:${relayed.type}`] = relayed;
        break;
      case "move":
        this.data.moves.push(relayed);
        if (this.data.moves.length > MAX_MOVES) this.data.moves.shift();
        break;
      default:
        changed = false;
    }
    return { out: send(relayed), changed };
  }
}

/**
 * Which connections have gone quiet. Only connections that have pinged (see
 * PING in core/live.ts) are watched, so older clients that never ping are
 * never dropped. The Worker sweeps on every message, so a dead phone is
 * noticed as soon as anyone else in the room pings.
 */
export class Heartbeats<K> {
  private last = new Map<K, number>();

  /** Connection `key` sent something at `now` (`ping`: a heartbeat). */
  seen(key: K, now: number, ping: boolean): void {
    if (ping || this.last.has(key)) this.last.set(key, now);
  }

  forget(key: K): void {
    this.last.delete(key);
  }

  /** Watched connections silent for more than STALE_MS (and forgets them). */
  stale(now: number): K[] {
    const out: K[] = [];
    for (const [key, at] of this.last) if (now - at > STALE_MS) out.push(key);
    for (const key of out) this.last.delete(key);
    return out;
  }
}

function send(msg: ServerMessage): string {
  return JSON.stringify(msg);
}
