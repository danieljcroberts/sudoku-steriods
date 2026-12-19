import { describe, expect, it } from "vitest";
import {
  changeModeration,
  hasBadWord,
  isAdmin,
  MAX_WORD,
  type ModerationData,
  parseModeration,
  sameToken,
  shownName,
  squash,
} from "./moderation";

const NONE: ModerationData = { hidden: [], words: [], banned: [] };

function change(data: ModerationData, raw: unknown): ModerationData {
  const out = changeModeration(data, raw);
  if (!out.ok) throw new Error(out.error);
  return out.data;
}

describe("squash", () => {
  it("ignores case, spacing, punctuation, accents and look-alikes", () => {
    expect(squash("B.a d")).toBe("bad");
    expect(squash("B4D!")).toBe("badi");
    expect(squash("b@d")).toBe("bad");
    expect(squash("Bâd")).toBe("bad");
    expect(squash("$1lly 0ne")).toBe("sillyone");
    expect(squash("12 34")).toBe("iea");
    expect(squash("--")).toBe("");
  });
});

describe("hasBadWord / shownName", () => {
  const mod = { hidden: ["aaaa1111"], words: ["bad"], banned: [] };

  it("matches filter words anywhere in the name, however written", () => {
    expect(hasBadWord("Very B-A-D guy", mod.words)).toBe(true);
    expect(hasBadWord("b4dger", mod.words)).toBe(true);
    expect(hasBadWord("Dan", mod.words)).toBe(false);
    expect(hasBadWord("Dan", [])).toBe(false);
  });

  it("shows hidden ids and filtered names as Anonymous", () => {
    expect(shownName("aaaa1111", "Dan", mod)).toBe("Anonymous");
    expect(shownName("bbbb2222", "Dan", mod)).toBe("Dan");
    expect(shownName("bbbb2222", "Bad Dan", mod)).toBe("Anonymous");
    expect(shownName("bbbb2222", "Bad Dan", NONE)).toBe("Bad Dan");
  });
});

describe("changeModeration", () => {
  it("hides and unhides ids", () => {
    let mod = change(NONE, { hide: ["aaaa1111", "bbbb2222", "aaaa1111"] });
    expect(mod.hidden).toEqual(["aaaa1111", "bbbb2222"]);
    mod = change(mod, { unhide: ["aaaa1111", "cccc3333"] });
    expect(mod).toEqual({ hidden: ["bbbb2222"], words: [], banned: [] });
  });

  it("bans and unbans ids", () => {
    let mod = change(NONE, { ban: ["aaaa1111", "bbbb2222"] });
    expect(mod.banned).toEqual(["aaaa1111", "bbbb2222"]);
    // Banning doesn't touch the other lists.
    expect(mod.hidden).toEqual([]);
    mod = change(mod, { unban: ["aaaa1111"], hide: ["cccc3333"] });
    expect(mod).toEqual({
      hidden: ["cccc3333"],
      words: [],
      banned: ["bbbb2222"],
    });
    expect(
      change(mod, { ban: ["x".repeat(8)], unban: ["x".repeat(8)] }).banned,
    ).toContain("x".repeat(8));
  });

  it("adds and removes words, normalized", () => {
    let mod = change(NONE, { words: ["B.A.D", "worse", "bad"] });
    expect(mod.words).toEqual(["bad", "worse"]);
    mod = change(mod, { unwords: ["BAD"] });
    expect(mod.words).toEqual(["worse"]);
    // Adding wins when a word is in both lists.
    expect(change(mod, { words: ["x"], unwords: ["x"] }).words).toContain("x");
  });

  it("rejects bad changes without changing anything", () => {
    expect(changeModeration(NONE, null)).toMatchObject({ ok: false });
    expect(changeModeration(NONE, { hide: "aaaa1111" })).toMatchObject({
      ok: false,
    });
    expect(changeModeration(NONE, { hide: ["no"] })).toEqual({
      ok: false,
      error: "Bad id 'no'",
    });
    expect(changeModeration(NONE, { ban: ["no"] })).toEqual({
      ok: false,
      error: "Bad id 'no'",
    });
    expect(changeModeration(NONE, { unban: "aaaa1111" })).toMatchObject({
      ok: false,
    });
    expect(changeModeration(NONE, { words: ["--"] })).toMatchObject({
      ok: false,
      error: "No letters in word '--'",
    });
    expect(
      changeModeration(NONE, { words: ["a".repeat(MAX_WORD + 1)] }),
    ).toMatchObject({ ok: false });
  });
});

describe("parseModeration", () => {
  it("keeps only valid saved entries", () => {
    expect(parseModeration(undefined)).toEqual(NONE);
    expect(parseModeration("x")).toEqual(NONE);
    expect(
      parseModeration({
        hidden: ["aaaa1111", "no", 3],
        words: ["bad", "B"],
        banned: ["bbbb2222", "no"],
      }),
    ).toEqual({ hidden: ["aaaa1111"], words: ["bad"], banned: ["bbbb2222"] });
    // Lists saved before bans existed.
    expect(parseModeration({ hidden: [], words: ["bad"] })).toEqual({
      hidden: [],
      words: ["bad"],
      banned: [],
    });
  });
});

describe("admin token", () => {
  const token = "0123456789abcdef-secret";

  it("needs the exact bearer token", () => {
    expect(isAdmin(`Bearer ${token}`, token)).toBe(true);
    expect(isAdmin(`Bearer ${token}x`, token)).toBe(false);
    expect(isAdmin(token, token)).toBe(false);
    expect(isAdmin(null, token)).toBe(false);
  });

  it("is off without a long enough token", () => {
    expect(isAdmin("Bearer ", undefined)).toBe(false);
    expect(isAdmin("Bearer ", "")).toBe(false);
    expect(isAdmin("Bearer short", "short")).toBe(false);
  });

  it("compares strings", () => {
    expect(sameToken("abc", "abc")).toBe(true);
    expect(sameToken("abc", "abd")).toBe(false);
    expect(sameToken("abc", "ab")).toBe(false);
  });
});
