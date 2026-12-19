import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION, STALE_MS } from "../src/core/live";
import { Heartbeats, Room } from "./room";

const A = "aaaa1111";
const B = "bbbb2222";
const move = (cell: number, value: number) =>
  JSON.stringify({ type: "move", cell, value, notes: 0 });
const setup = JSON.stringify({
  type: "setup",
  mode: "coop",
  puzzle: "0".repeat(81),
  difficulty: "easy",
  seed: 1,
});

describe("room", () => {
  it("relays valid messages with the sender and a number", () => {
    const room = new Room();
    const { welcome, joined } = room.join(A);
    expect(JSON.parse(welcome)).toEqual({
      type: "welcome",
      log: [],
      online: [A],
      v: PROTOCOL_VERSION,
    });
    expect(JSON.parse(joined)).toEqual({ type: "joined", from: A });
    const r = room.receive(A, move(2, 4));
    expect(r?.changed).toBe(true);
    expect(JSON.parse(r!.out)).toEqual({
      type: "move",
      cell: 2,
      value: 4,
      notes: 0,
      from: A,
      seq: 1,
    });
  });

  it("drops invalid, oversized and second setup messages", () => {
    const room = new Room();
    expect(room.receive(A, "{oops")).toBeNull();
    expect(room.receive(A, move(99, 1))).toBeNull();
    expect(room.receive(A, " ".repeat(5000))).toBeNull();
    expect(room.receive("BAD ID", move(2, 4))).toBeNull();
    expect(room.receive(A, setup)).not.toBeNull();
    expect(room.receive(B, setup)).toBeNull();
  });

  it("gives a late joiner the setup, latest progress and all moves", () => {
    const room = new Room();
    room.join(A);
    room.receive(A, setup);
    room.receive(A, JSON.stringify({ type: "hello", name: "Dan" }));
    room.receive(A, move(2, 4));
    room.receive(A, JSON.stringify({ type: "progress", filled: 30 }));
    room.receive(A, JSON.stringify({ type: "progress", filled: 31 }));
    const cursor = room.receive(A, JSON.stringify({ type: "cursor", cell: 5 }));
    expect(cursor?.changed).toBe(false);
    room.receive(A, move(3, 6));
    const log = JSON.parse(room.join(B).welcome).log as {
      type: string;
      seq: number;
      filled?: number;
    }[];
    expect(log.map((m) => m.type)).toEqual([
      "setup",
      "hello",
      "move",
      "progress",
      "move",
    ]);
    expect(log[3]!.filled).toBe(31);
    expect(log.map((m) => m.seq)).toEqual([1, 2, 3, 5, 6]);
  });

  it("tracks who is online and restores from saved data", () => {
    const room = new Room();
    room.join(A);
    room.join(A); // a reconnect overlapping the old socket
    room.join(B);
    expect(room.leave(A)).toBeNull();
    expect(JSON.parse(room.leave(A)!)).toEqual({ type: "left", from: A });
    room.receive(B, move(1, 2));
    const copy = new Room(JSON.parse(JSON.stringify(room.data)));
    expect(JSON.parse(copy.join(A).welcome).log).toHaveLength(1);
    // Numbers carry on after a restart.
    expect(JSON.parse(copy.receive(A, move(4, 5))!.out).seq).toBe(2);
  });
});

describe("heartbeats", () => {
  it("finds pinging connections that went quiet, never the others", () => {
    const beats = new Heartbeats<string>();
    beats.seen("old", 0, false); // an old client that never pings
    beats.seen("a", 0, true);
    beats.seen("b", 0, true);
    beats.seen("c", 0, true);
    beats.seen("a", STALE_MS, false); // any message keeps it alive
    beats.forget("c"); // closed normally
    expect(beats.stale(STALE_MS)).toEqual([]);
    expect(beats.stale(STALE_MS + 1)).toEqual(["b"]);
    expect(beats.stale(STALE_MS + 1)).toEqual([]); // reported once
    expect(beats.stale(2 * STALE_MS + 1)).toEqual(["a"]);
    expect(beats.stale(10 * STALE_MS)).toEqual([]);
  });
});
