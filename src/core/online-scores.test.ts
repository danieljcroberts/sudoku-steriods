import { describe, expect, it } from "vitest";
import { EASY_PUZZLE, EASY_SOLUTION } from "./fixtures";
import { addDays } from "./daily";
import {
  bestRank,
  defaultOnline,
  deserializeOnline,
  KEEP_RANKS,
  ONLINE_TOP,
  onlineName,
  parseOnlineBoard,
  parseReport,
  parseSubmission,
  parseSubmitResult,
  parseTicket,
  pruneTickets,
  recordRank,
  reportable,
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
      ranks: { "2026-12-18": { rank: 3, total: 40 } },
    };
    expect(deserializeOnline(serializeOnline(settings))).toEqual(settings);
    // Saves from before ranks existed still load.
    const { ranks: _, ...old } = settings;
    expect(deserializeOnline(JSON.stringify(old)).ranks).toEqual({});
    expect(deserializeOnline(null)).toEqual(defaultOnline());
    expect(deserializeOnline("{bad")).toEqual(defaultOnline());
    expect(
      deserializeOnline(
        JSON.stringify({
          enabled: "yes",
          id: "!",
          tickets: { nope: ticket, "2026-12-18": { t: "x" } },
          pending: { day: "2026-12-19", submission: {} },
          ranks: {
            nope: { rank: 1, total: 1 },
            "2026-12-18": { rank: 5, total: 2 },
          },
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

  it("saves your place per day and finds the best one", () => {
    const s0 = defaultOnline();
    const s1 = recordRank(s0, "2026-12-18", { rank: 4, total: 10 });
    expect(s1.ranks).toEqual({ "2026-12-18": { rank: 4, total: 10 } });
    expect(s0.ranks).toEqual({});
    expect(recordRank(s1, "2026-12-18", { rank: 4, total: 10 })).toBe(s1);
    const s2 = recordRank(s1, "2026-12-18", { rank: 5, total: 12 });
    expect(s2.ranks["2026-12-18"]).toEqual({ rank: 5, total: 12 });
    const s3 = recordRank(s2, "2026-12-19", { rank: 2, total: 3 });
    expect(bestRank(s3.ranks)).toEqual({
      day: "2026-12-19",
      rank: 2,
      total: 3,
    });
    // Ties go to the latest day.
    const s4 = recordRank(s3, "2026-12-10", { rank: 2, total: 99 });
    expect(bestRank(s4.ranks)!.day).toBe("2026-12-19");
    expect(bestRank({})).toBeNull();
  });

  it("keeps only the newest KEEP_RANKS days", () => {
    let s = defaultOnline();
    for (let i = 0; i <= KEEP_RANKS; i++)
      s = recordRank(s, addDays("2025-01-01", i), { rank: 1, total: 1 });
    const kept = Object.keys(s.ranks);
    expect(kept).toHaveLength(KEEP_RANKS);
    expect(kept).not.toContain("2025-01-01");
    expect(kept).toContain(addDays("2025-01-01", KEEP_RANKS));
  });

  it("parses reports of a named row", () => {
    const report = { id: "aaaa1111", name: "Dan", seconds: 300 };
    expect(parseReport(report)).toEqual(report);
    expect(parseReport({ ...report, extra: 1 })).toEqual(report);
    expect(parseReport({ ...report, id: "x" })).toBeNull();
    expect(parseReport({ ...report, seconds: -1 })).toBeNull();
    expect(parseReport({ ...report, seconds: 1.5 })).toBeNull();
    expect(parseReport({ ...report, name: 5 })).toBeNull();
    // Names come back as the board shows them: cleaned, never Anonymous.
    expect(parseReport({ ...report, name: " Dan " })).toBeNull();
    expect(parseReport({ ...report, name: "Anonymous" })).toBeNull();
    expect(parseReport({ ...report, name: "" })).toBeNull();
    expect(parseReport(null)).toBeNull();
    expect(reportable("Dan")).toBe(true);
    expect(reportable("Anonymous")).toBe(false);
  });
});
