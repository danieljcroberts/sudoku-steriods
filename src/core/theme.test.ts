import { describe, expect, it } from "vitest";
import {
  DEFAULT_THEME,
  isTheme,
  parseTheme,
  THEME_LABELS,
  THEMES,
} from "./theme";

describe("themes", () => {
  it("has a label for every theme and defaults to auto", () => {
    expect(DEFAULT_THEME).toBe("auto");
    for (const t of THEMES) expect(THEME_LABELS[t]).toBeTruthy();
  });

  it("recognises only known themes", () => {
    expect(isTheme("dark")).toBe(true);
    expect(isTheme("neon")).toBe(false);
    expect(isTheme(3)).toBe(false);
  });

  it("parses saved themes, falling back to the default", () => {
    expect(parseTheme("sepia")).toBe("sepia");
    expect(parseTheme(null)).toBe("auto");
    expect(parseTheme(undefined)).toBe("auto");
    expect(parseTheme("")).toBe("auto");
    expect(parseTheme("DARK")).toBe("auto");
  });
});
