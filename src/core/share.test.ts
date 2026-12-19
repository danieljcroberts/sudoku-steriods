import { describe, expect, it } from "vitest";
import { parseGrid, serializeGrid } from "./board";
import {
  EASY_PUZZLE,
  EASY_SOLUTION,
  HARD_PUZZLE,
  HARD_SOLUTION,
  knownGame,
} from "./fixtures";
import { dailyGame } from "./daily";
import { newGame, setCell, toggleNote } from "./game";
import {
  dailyToClaim,
  matchDaily,
  gameFromPuzzle,
  gameFromSource,
  parsePuzzleInput,
  parseShareQuery,
  progressQuery,
  challengeQuery,
  samePuzzle,
  shareQuery,
} from "./share";

describe("share", () => {
  it("reads seed links, defaulting the difficulty to easy", () => {
    expect(parseShareQuery("?seed=123&d=hard")).toEqual({
      kind: "seed",
      seed: 123,
      difficulty: "hard",
    });
    expect(parseShareQuery("seed=7&difficulty=Medium")).toEqual({
      kind: "seed",
      seed: 7,
      difficulty: "medium",
    });
    expect(parseShareQuery("?seed=7")).toMatchObject({ difficulty: "easy" });
  });

  it("reads puzzle links", () => {
    expect(parseShareQuery(`?p=${EASY_PUZZLE}`)).toEqual({
      kind: "puzzle",
      givens: parseGrid(EASY_PUZZLE),
    });
  });

  it("ignores queries without a puzzle", () => {
    expect(parseShareQuery("")).toBeNull();
    expect(parseShareQuery("?utm_source=x")).toBeNull();
  });

  it("rejects malformed links", () => {
    expect(() => parseShareQuery("?seed=abc")).toThrow(/seed/);
    expect(() => parseShareQuery("?seed=-1")).toThrow(/seed/);
    expect(() => parseShareQuery("?seed=99999999999")).toThrow(/seed/);
    expect(() => parseShareQuery("?seed=1&d=insane")).toThrow(/difficulty/);
    expect(() => parseShareQuery("?p=123")).toThrow(/81/);
  });

  it("parses pasted puzzles, links and queries", () => {
    const multiline = EASY_PUZZLE.match(/.{9}/g)!.join("\n");
    expect(parsePuzzleInput(`  ${multiline}\n`)).toEqual({
      kind: "puzzle",
      givens: parseGrid(EASY_PUZZLE),
    });
    expect(
      parsePuzzleInput(`https://example.com/sudoku/?p=${EASY_PUZZLE}`),
    ).toMatchObject({ kind: "puzzle" });
    expect(parsePuzzleInput("seed=5&d=medium")).toEqual({
      kind: "seed",
      seed: 5,
      difficulty: "medium",
    });
    expect(() => parsePuzzleInput("   ")).toThrow(/Paste/);
    expect(() => parsePuzzleInput("https://x/?a=1")).toThrow(/no puzzle/);
    expect(() => parsePuzzleInput("12345")).toThrow(/81/);
  });

  it("builds a game from a puzzle and rates it", () => {
    const easy = gameFromPuzzle(parseGrid(EASY_PUZZLE));
    expect(easy.solution).toEqual(parseGrid(EASY_SOLUTION));
    expect(easy.values).toEqual(easy.givens);
    expect(easy.difficulty).toBe("easy");
    expect(easy.elapsed).toBe(0);
    // Needs more than any technique here: still playable, labelled fiendish.
    const hard = gameFromPuzzle(parseGrid(HARD_PUZZLE));
    expect(hard.solution).toEqual(parseGrid(HARD_SOLUTION));
    expect(hard.difficulty).toBe("fiendish");
  });

  it("refuses puzzles without exactly one solution", () => {
    const empty = parseGrid(".".repeat(81));
    expect(() => gameFromPuzzle(empty)).toThrow(/more than one/);
    const clash = parseGrid("11" + ".".repeat(79));
    expect(() => gameFromPuzzle(clash)).toThrow(/rules/);
    // Valid-looking givens that leave cell 2 with no possible digit.
    const stuck = parseGrid(".".repeat(81));
    stuck[0] = 1;
    stuck[1] = 2;
    for (let r = 1; r <= 7; r++) stuck[r * 9 + 2] = r + 2;
    expect(() => gameFromPuzzle(stuck)).toThrow(/no solution/);
  });

  it("round-trips a game through its share link", () => {
    const g = newGame("medium", 42);
    const again = gameFromSource(parseShareQuery(shareQuery(g))!);
    expect(samePuzzle(again, g)).toBe(true);
    expect(again.solution).toEqual(g.solution);
  });

  it("reproduces a seeded game", () => {
    const g = gameFromSource({ kind: "seed", seed: 42, difficulty: "medium" });
    expect(g).toEqual(newGame("medium", 42));
    expect(samePuzzle(g, knownGame())).toBe(false);
  });

  it("carries a challenge in the link", () => {
    const g = knownGame();
    const query = challengeQuery(g, { time: 272, name: "Dan" });
    expect(query).toBe(`?p=${EASY_PUZZLE}&vs=272&by=Dan`);
    const source = parseShareQuery(query)!;
    expect(source.challenge).toEqual({ time: 272, name: "Dan" });
    const opened = gameFromSource(source);
    expect(opened.challenge).toEqual({ time: 272, name: "Dan" });
    expect(opened.elapsed).toBe(0);
    // A race link without a time or name is just the puzzle.
    expect(challengeQuery(g, {})).toBe(shareQuery(g));
  });

  it("carries progress in the link for co-op", () => {
    let g = setCell(knownGame(), 2, 4);
    g = toggleNote(g, 3, 6);
    g = { ...g, elapsed: 90 };
    const opened = gameFromSource(parsePuzzleInput(progressQuery(g)));
    expect(opened.values).toEqual(g.values);
    expect(opened.notes).toEqual(g.notes);
    expect(opened.elapsed).toBe(90);
    expect(opened.challenge).toBeUndefined();
  });

  it("rejects progress for a different puzzle", () => {
    const other = newGame("medium", 42);
    const query = shareQuery(other) + progressQuery(knownGame()).slice(84);
    expect(() => gameFromSource(parseShareQuery(query)!)).toThrow(/match/);
  });

  describe("daily links", () => {
    const DAY = "2026-12-21"; // a Monday: easy

    it("tags a daily's links with its day, but not progress links", () => {
      const g = dailyGame(DAY);
      const p = serializeGrid(g.givens);
      expect(shareQuery(g)).toBe(`?p=${p}&daily=${DAY}`);
      expect(challengeQuery(g, { time: 90 })).toBe(
        `?p=${p}&daily=${DAY}&vs=90`,
      );
      expect(progressQuery(g)).not.toMatch(/daily/);
      expect(shareQuery(knownGame())).not.toMatch(/daily/);
    });

    it("reads the day with or without the grid", () => {
      expect(parseShareQuery(`?daily=${DAY}`)).toEqual({
        kind: "daily",
        day: DAY,
        daily: DAY,
      });
      const source = parseShareQuery(`?p=${EASY_PUZZLE}&daily=${DAY}&by=Dan`)!;
      expect(source.kind).toBe("puzzle");
      expect(source.daily).toBe(DAY);
      expect(source.challenge).toEqual({ name: "Dan" });
      expect(() => parseShareQuery("?daily=2026-02-30")).toThrow(/day/);
      expect(() => parsePuzzleInput("daily=tomorrow")).toThrow(/day/);
    });

    it("plays an untagged daily link as the seeded puzzle", () => {
      const g = gameFromSource({ kind: "daily", day: DAY });
      expect(g.givens).toEqual(dailyGame(DAY).givens);
      expect(g.daily).toBeUndefined();
    });

    it("claims the day only within a day of today, never for progress", () => {
      const source = parseShareQuery(`?daily=${DAY}`)!;
      expect(dailyToClaim(source, DAY)).toBe(DAY);
      expect(dailyToClaim(source, "2026-12-20")).toBe(DAY);
      expect(dailyToClaim(source, "2026-12-22")).toBe(DAY);
      expect(dailyToClaim(source, "2026-12-23")).toBeNull();
      expect(dailyToClaim(source, "2026-12-19")).toBeNull();
      expect(dailyToClaim(parseShareQuery(`?p=${EASY_PUZZLE}`)!, DAY)).toBe(
        null,
      );
      const withProgress = {
        ...source,
        progress: { values: [], notes: [], elapsed: 0 },
      };
      expect(dailyToClaim(withProgress, DAY)).toBeNull();
    });

    it("keeps the daily only when the shared grid matches", () => {
      const daily = dailyGame(DAY);
      const shared = gameFromPuzzle(daily.givens);
      expect(matchDaily(shared, daily)).toBe(daily);
      expect(matchDaily(null, daily, { name: "Dan" })).toEqual({
        ...daily,
        challenge: { name: "Dan" },
      });
      const other = knownGame();
      expect(matchDaily(other, daily)).toBe(other);
    });
  });
});
