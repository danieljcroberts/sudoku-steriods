import { describe, expect, it } from "vitest";
import type { ModerationData } from "./moderation";
import {
  addReport,
  MAX_REPORT_DAYS,
  MAX_REPORTERS,
  parseClear,
  parseReportEntry,
  reportList,
} from "./reports";

const NONE: ModerationData = { hidden: [], words: [], banned: [] };
const DAY = "2026-12-19";

describe("reports", () => {
  it("counts each reporter once per reported id", () => {
    const one = addReport(null, "aaaa1111", "Rude", DAY, 1000);
    expect(one).toEqual({
      name: "Rude",
      by: ["aaaa1111"],
      days: [DAY],
      last: 1000,
    });
    // Tapping again changes nothing.
    expect(addReport(one, "aaaa1111", "Rude", DAY, 2000)).toBe(one);
    const two = addReport(one, "bbbb2222", "Rude", DAY, 2000);
    expect(two.by).toEqual(["aaaa1111", "bbbb2222"]);
    expect(two.last).toBe(2000);
    // The same reporter on another day (or a new name) updates the details only.
    const later = addReport(two, "aaaa1111", "Ruder", "2026-12-20", 3000);
    expect(later).toEqual({
      name: "Ruder",
      by: ["aaaa1111", "bbbb2222"],
      days: [DAY, "2026-12-20"],
      last: 3000,
    });
  });

  it("bounds the reporters and days kept", () => {
    let e = addReport(null, "r0000000", "Rude", DAY, 0);
    for (let i = 1; i < MAX_REPORTERS + 5; i++)
      e = addReport(e, `r${String(i).padStart(7, "0")}`, "Rude", DAY, i);
    expect(e.by).toHaveLength(MAX_REPORTERS);
    for (let d = 1; d <= MAX_REPORT_DAYS + 2; d++)
      e = addReport(
        e,
        "r0000000",
        "Rude",
        `2027-01-${String(d).padStart(2, "0")}`,
        0,
      );
    expect(e.days).toHaveLength(MAX_REPORT_DAYS);
    expect(e.days.at(-1)).toBe(`2027-01-${MAX_REPORT_DAYS + 2}`);
  });

  it("reads saved entries, dropping bad ones", () => {
    const e = addReport(null, "aaaa1111", "Rude", DAY, 1000);
    expect(parseReportEntry(JSON.parse(JSON.stringify(e)))).toEqual(e);
    expect(parseReportEntry({ ...e, by: ["aaaa1111", "x", 3] })).toEqual(e);
    expect(parseReportEntry({ ...e, days: "nope" })).toBeNull();
    expect(parseReportEntry(null)).toBeNull();
  });

  it("lists the most reported ids first, marking those dealt with", () => {
    const a = addReport(null, "r1111111", "Rude", DAY, 1000);
    const b = addReport(
      addReport(null, "r1111111", "Worse", DAY, 500),
      "r2222222",
      "Worse",
      DAY,
      600,
    );
    const c = addReport(null, "r2222222", "Odd", DAY, 2000);
    const mod = { ...NONE, hidden: ["cccc3333"] };
    const list = reportList(
      [
        ["aaaa1111", a],
        ["bbbb2222", b],
        ["cccc3333", c],
      ],
      mod,
    );
    expect(list.map((r) => [r.id, r.name, r.reports, r.hidden])).toEqual([
      ["bbbb2222", "Worse", 2, false],
      ["cccc3333", "Odd", 1, true],
      ["aaaa1111", "Rude", 1, false],
    ]);
  });

  it("parses the owner's clear request", () => {
    expect(parseClear({ clear: ["aaaa1111"] })).toEqual(["aaaa1111"]);
    expect(parseClear({ clear: ["x"] })).toBeNull();
    expect(parseClear({})).toBeNull();
    expect(parseClear(null)).toBeNull();
  });
});
