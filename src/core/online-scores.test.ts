import { describe, expect, it } from "vitest";
import { EASY_PUZZLE, EASY_SOLUTION } from "./fixtures";
import {
  defaultOnline,
  deserializeOnline,
  ONLINE_TOP,
  onlineName,
  parseOnlineBoard,
  parseSubmission,
  parseSubmitResult,
  parseTicket,
  pruneTickets,
  scoresBase,
  scoresUrl,
  serializeOnline,
} from "./online-scores";

const PUZZLE = EASY_PUZZLE.replace(/\./g, "0");
const ticket = { t: 1000, sig: "abc_-1" };
const sub = {
  id: "aaaa1111",
  name: "  Dan  ",
  seconds: 300,
  puzzle: PUZZLE,
  values: EASY_SOLUTION,
  ticket,
};

describe("online scores", () => {
  it("names nameless players Anonymous", () => {
    expect(onlineName("  Dan \n ")).toBe("Dan");
    expect(onlineName("")).toBe("Anonymous");
  });

  it("turns the live server URL into the scores URL", () => {
    expect(scoresBase("wss://live.example.dev")).toBe(
      "https://live.example.dev",
    );
    expect(scoresBase("ws://localhost:8787/")).toBe("http://localhost:8787");
    expect(scoresUrl("https://x", "2026-12-19", "/ticket")).toBe(
      "https://x/scores/2026-12-19/ticket",
    );
  });

  it("parses tickets", () => {
    expect(parseTicket(ticket)).toEqual(ticket);
    expect(parseTicket({ t: -1, sig: "a" })).toBeNull();
    expect(parseTicket({ t: 1, sig: "a/b" })).toBeNull();
    expect(parseTicket(null)).toBeNull();
  });

  it("parses submissions and cleans the name", () => {
    expect(parseSubmission(sub)).toEqual({ ...sub, name: "Dan" });
    expect(parseSubmission({ ...sub, name: 5 })).toBeNull();
    expect(parseSubmission({ ...sub, id: "x" })).toBeNull();
    expect(parseSubmission({ ...sub, seconds: 1.5 })).toBeNull();
    expect(parseSubmission({ ...sub, puzzle: EASY_PUZZLE })).toBeNull();
    expect(parseSubmission({ ...sub, values: PUZZLE })).toBeNull();
    expect(parseSubmission({ ...sub, ticket: {} })).toBeNull();
  });

  it("parses server replies", () => {
    expect(parseSubmitResult({ rank: 2, total: 9 })).toEqual({
      rank: 2,
      total: 9,
    });
    expect(parseSubmitResult({ rank: 10, total: 9 })).toBeNull();
    expect(
      parseOnlineBoard({
        top: [{ name: "Dan", seconds: 100 }],
        total: 3,
        you: { rank: 3, seconds: 200 },
      }),
    ).toEqual({
      top: [{ name: "Dan", seconds: 100 }],
      total: 3,
      you: { rank: 3, seconds: 200 },
    });
    expect(parseOnlineBoard({ top: [], total: 0 })).toEqual({
      top: [],
      total: 0,
      you: null,
    });
    expect(parseOnlineBoard({ top: [{ name: "x" }], total: 1 })).toBeNull();
    const many = Array.from({ length: 60 }, () => ({ name: "a", seconds: 1 }));
    expect(parseOnlineBoard({ top: many, total: 60 })!.top).toHaveLength(
      ONLINE_TOP,
    );
  });

  it("saves and restores the settings", () => {
    const settings = {
      enabled: true,
      id: "aaaa1111",
      tickets: { "2026-12-19": ticket },
      pending: { day: "2026-12-19", submission: { ...sub, name: "Dan" } },
    };
    expect(deserializeOnline(serializeOnline(settings))).toEqual(settings);
    expect(deserializeOnline(null)).toEqual(defaultOnline());
    expect(deserializeOnline("{bad")).toEqual(defaultOnline());
    expect(
      deserializeOnline(
        JSON.stringify({
          enabled: "yes",
          id: "!",
          tickets: { nope: ticket, "2026-12-18": { t: "x" } },
          pending: { day: "2026-12-19", submission: {} },
        }),
      ),
    ).toEqual(defaultOnline());
  });

  it("drops tickets of days long gone", () => {
    const s = {
      ...defaultOnline(),
      tickets: {
        "2026-12-15": ticket,
        "2026-12-16": ticket,
        "2026-12-19": ticket,
      },
    };
    expect(Object.keys(pruneTickets(s, "2026-12-19").tickets)).toEqual([
      "2026-12-16",
      "2026-12-19",
    ]);
  });
});
