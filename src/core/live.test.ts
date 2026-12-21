import { describe, expect, it } from "vitest";
import { parseGrid } from "./board";
import { encodeNotes } from "./challenge";
import { EASY_PUZZLE, EASY_SOLUTION, knownGame } from "./fixtures";
import { clearCell, setCell, toggleNote } from "./game";
import {
  applyMove,
  contributions,
  creditChanges,
  diffMoves,
  emptyCredit,
  filledCount,
  gameFromSetup,
  leaderOf,
  newPlayerId,
  newRoomCode,
  nextRoomCode,
  parseClientMessage,
  parseRoomCode,
  parseServerMessage,
  setupMessage,
  PROTOCOL_VERSION,
  versionGap,
  versionOf,
} from "./live";

const PUZZLE = EASY_PUZZLE.replace(/\./g, "0");

function counter(): () => number {
  let i = 0;
  return () => (i++ * 0.37) % 1;
}

describe("live", () => {
  it("makes and reads room codes", () => {
    const code = newRoomCode(counter());
    expect(code).toMatch(/^[A-HJ-NP-Z]{4}$/);
    expect(parseRoomCode(` ${code.toLowerCase()} `)).toBe(code);
    expect(parseRoomCode("https://x.test/p/?room=kxqb&y=1")).toBe("KXQB");
    expect(parseRoomCode("KX QB")).toBe("KXQB");
    expect(parseRoomCode("KXQ")).toBeNull();
    expect(parseRoomCode("KXQO")).toBeNull(); // no O in codes
    expect(newPlayerId(counter())).toMatch(/^[a-z0-9]{8}$/);
  });

  it("works out the same rematch room from the old code", () => {
    const seen = new Set<string>();
    let code = "KXQB";
    for (let i = 0; i < 50; i++) {
      const next = nextRoomCode(code);
      expect(parseRoomCode(next)).toBe(next);
      expect(next).not.toBe(code);
      expect(nextRoomCode(code)).toBe(next); // the same for everyone
      seen.add(next);
      code = next;
    }
    // A chain of rematches doesn't fall into a short loop.
    expect(seen.size).toBeGreaterThan(45);
  });

  it("accepts valid client messages and drops extra fields", () => {
    expect(
      parseClientMessage({ type: "move", cell: 2, value: 4, notes: 0, x: 1 }),
    ).toEqual({ type: "move", cell: 2, value: 4, notes: 0 });
    expect(parseClientMessage({ type: "hello", name: "  Dan  " })).toEqual({
      type: "hello",
      name: "Dan",
    });
    expect(
      parseClientMessage({ type: "progress", filled: 81, solved: 90 }),
    ).toEqual({ type: "progress", filled: 81, solved: 90 });
    expect(
      parseClientMessage({ type: "progress", filled: 30, gaveUp: true }),
    ).toEqual({ type: "progress", filled: 30, gaveUp: true });
    expect(
      parseClientMessage({ type: "progress", filled: 30, gaveUp: "yes" }),
    ).toBeNull();
    expect(parseClientMessage({ type: "cursor", cell: -1 })).toEqual({
      type: "cursor",
      cell: -1,
    });
    const setup = setupMessage("coop", knownGame());
    expect(parseClientMessage(JSON.parse(JSON.stringify(setup)))).toEqual(
      setup,
    );
  });

  it("rejects bad client messages", () => {
    for (const bad of [
      null,
      "move",
      { type: "nope" },
      { type: "move", cell: 81, value: 1, notes: 0 },
      { type: "move", cell: 2, value: 10, notes: 0 },
      { type: "move", cell: 2, value: 4, notes: 4 }, // digit and notes
      { type: "move", cell: 2, value: 0, notes: 1 }, // bit 0 isn't a digit
      { type: "progress", filled: 82 },
      { type: "progress", filled: 3, solved: -1 },
      { type: "hello", name: 3 },
      { type: "hello", name: "Dan", v: 0 },
      { type: "hello", name: "Dan", v: "2" },
      { type: "cursor", cell: 1.5 },
      {
        type: "setup",
        mode: "race",
        puzzle: "123",
        difficulty: "easy",
        seed: 1,
      },
      {
        type: "setup",
        mode: "solo",
        puzzle: PUZZLE,
        difficulty: "easy",
        seed: 1,
      },
      {
        type: "setup",
        mode: "coop",
        puzzle: PUZZLE,
        difficulty: "easy",
        seed: 1,
        notes: "short",
      },
    ]) {
      expect(parseClientMessage(bad)).toBeNull();
    }
  });

  it("carries the protocol version in hello, setup and welcome", () => {
    expect(parseClientMessage({ type: "hello", name: "Dan", v: 3 })).toEqual({
      type: "hello",
      name: "Dan",
      v: 3,
    });
    const setup = { ...setupMessage("race", knownGame()), v: 2 };
    expect(parseClientMessage(setup)).toEqual(setup);
    expect(parseClientMessage({ ...setup, v: -1 })).toBeNull();
    const welcome = (v?: unknown) =>
      parseServerMessage(
        JSON.stringify({ type: "welcome", log: [], online: [], v }),
      );
    expect(welcome(2)).toEqual({ type: "welcome", log: [], online: [], v: 2 });
    // An older server sends none; a bad one is ignored.
    expect(welcome()).toEqual({ type: "welcome", log: [], online: [] });
    expect(welcome("x")).toEqual({ type: "welcome", log: [], online: [] });
  });

  it("compares protocol versions, treating a missing one as 1", () => {
    expect(versionOf({})).toBe(1);
    expect(versionOf({ v: 4 })).toBe(4);
    expect(versionGap(PROTOCOL_VERSION)).toBeNull();
    expect(versionGap(PROTOCOL_VERSION + 1)).toBe("newer");
    expect(versionGap(1, 2)).toBe("older");
    expect(versionGap(versionOf({}), 1)).toBeNull();
  });

  it("parses server messages", () => {
    const move = { type: "move", cell: 2, value: 4, notes: 0 };
    expect(
      parseServerMessage(JSON.stringify({ ...move, from: "abcd1234", seq: 3 })),
    ).toEqual({ ...move, from: "abcd1234", seq: 3 });
    expect(
      parseServerMessage(
        JSON.stringify({
          type: "welcome",
          log: [{ ...move, from: "abcd1234", seq: 1 }, { type: "bad" }],
          online: ["abcd1234", "NOT VALID"],
        }),
      ),
    ).toEqual({
      type: "welcome",
      log: [{ ...move, from: "abcd1234", seq: 1 }],
      online: ["abcd1234"],
    });
    expect(parseServerMessage('{"type":"left","from":"abcd1234"}')).toEqual({
      type: "left",
      from: "abcd1234",
    });
    expect(parseServerMessage("{oops")).toBeNull();
    expect(parseServerMessage(JSON.stringify(move))).toBeNull(); // no sender
  });

  it("sets up a race from the puzzle only", () => {
    let game = setCell(knownGame(), 2, 4);
    game = { ...game, elapsed: 50, challenge: { time: 3 } };
    const setup = setupMessage("race", game);
    expect(setup).toEqual({
      type: "setup",
      mode: "race",
      puzzle: PUZZLE,
      difficulty: "easy",
      seed: 0,
      v: PROTOCOL_VERSION,
    });
    const started = gameFromSetup(knownGame(), setup);
    expect(started.values).toEqual(parseGrid(EASY_PUZZLE));
    expect(started.elapsed).toBe(0);
    expect(started.challenge).toBeUndefined();
  });

  it("sends a fiendish level as extreme for old apps, with the real level", () => {
    const game = { ...knownGame(), difficulty: "fiendish" as const };
    const setup = setupMessage("race", game);
    expect(setup.difficulty).toBe("extreme");
    expect(setup.level).toBe("fiendish");
    // Through a relay that knows the field...
    const relayed = parseClientMessage(JSON.parse(JSON.stringify(setup)));
    expect(relayed).toEqual(setup);
    expect(gameFromSetup(knownGame(), setup).difficulty).toBe("fiendish");
    // ...and one that drops it: still plays, as extreme.
    const old = { ...setup };
    delete old.level;
    expect(gameFromSetup(knownGame(), old).difficulty).toBe("extreme");
    expect(parseClientMessage({ ...setup, level: "galaxy" })).toBeNull();
    expect(setupMessage("race", knownGame()).level).toBeUndefined();
  });

  it("sets up co-op with the host's board and notes", () => {
    let game = setCell(knownGame(), 2, 4);
    game = toggleNote(game, 3, 6);
    const setup = setupMessage("coop", game);
    expect(setup.notes).toBe(encodeNotes(game.notes));
    const joined = gameFromSetup(knownGame(), setup);
    expect(joined.values).toEqual(game.values);
    expect(joined.notes).toEqual(game.notes);
    const bad = { ...setup, values: "1" + setup.values!.slice(1) };
    expect(() => gameFromSetup(knownGame(), bad)).toThrow(/match/);
  });

  it("counts only correct cells", () => {
    let game = knownGame();
    expect(filledCount(game)).toBe(30);
    game = setCell(game, 2, 4); // right
    game = setCell(game, 3, 1); // wrong
    expect(filledCount(game)).toBe(31);
    expect(filledCount({ ...game, values: parseGrid(EASY_SOLUTION) })).toBe(81);
  });

  it("turns board changes into moves and applies them", () => {
    const a = toggleNote(knownGame(), 3, 4);
    // Placing 4 at cell 2 also clears the 4 noted in peer cell 3.
    const b = setCell(a, 2, 4);
    const moves = diffMoves(a, b);
    expect(moves).toEqual([
      { type: "move", cell: 2, value: 4, notes: 0 },
      { type: "move", cell: 3, value: 0, notes: 0 },
    ]);
    const applied = moves.reduce(applyMove, a);
    expect(applied.values).toEqual(b.values);
    expect(applied.notes).toEqual(b.notes);
    expect(applyMove(b, moves[0]!)).toBe(b); // no change
    // Givens can't be changed.
    const g = knownGame();
    expect(applyMove(g, { type: "move", cell: 0, value: 1, notes: 0 })).toBe(g);
  });

  it("works out who is leading", () => {
    const r = (id: string, filled: number, solved?: number) => ({
      id,
      name: id,
      filled,
      ...(solved !== undefined ? { solved } : {}),
    });
    expect(leaderOf([])).toBeNull();
    expect(leaderOf([r("a", 40), r("b", 37)])).toBe("a");
    expect(leaderOf([r("a", 40), r("b", 40)])).toBeNull();
    expect(leaderOf([r("a", 70), r("b", 81, 300)])).toBe("b");
    expect(leaderOf([r("a", 81, 250), r("b", 81, 300)])).toBe("a");
  });
});

describe("co-op credit", () => {
  it("counts right digits per player", () => {
    const g = knownGame();
    const i = g.givens.indexOf(0);
    const j = g.givens.indexOf(0, i + 1);
    const credit = emptyCredit();
    const a = setCell(g, i, g.solution[i]!);
    creditChanges(credit, g, a, "me");
    const wrong = g.solution[j] === 1 ? 2 : 1;
    const b = setCell(a, j, wrong);
    creditChanges(credit, a, b, "you");
    expect([...contributions(credit, b)]).toEqual([["me", 1]]);
    const c = setCell(b, j, g.solution[j]!);
    creditChanges(credit, b, c, "you");
    expect(contributions(credit, c).get("you")).toBe(1);
    creditChanges(credit, c, clearCell(c, i), "you");
    expect(contributions(credit, clearCell(c, i)).get("me")).toBeUndefined();
  });
});
