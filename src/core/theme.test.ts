// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import indexHtml from "../../index.html?raw";
import css from "../ui/style.css?raw";
import {
  barStyle,
  DEFAULT_THEME,
  isTheme,
  parseTheme,
  THEME_COLORS,
  themeColors,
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

  it("gives the status bar colour for light and dark devices", () => {
    expect(themeColors("auto")).toEqual({ light: "#f8fafc", dark: "#0f172a" });
    expect(themeColors("sepia")).toEqual({
      light: "#f4ecd8",
      dark: "#f4ecd8",
    });
    expect(themeColors("contrast").dark).toBe("#000000");
  });

  it("picks light icons for dark bars and dark icons for light bars", () => {
    expect(barStyle(THEME_COLORS.light)).toBe("LIGHT");
    expect(barStyle(THEME_COLORS.sepia)).toBe("LIGHT");
    expect(barStyle(THEME_COLORS.dark)).toBe("DARK");
    expect(barStyle(THEME_COLORS.contrast)).toBe("DARK");
    expect(barStyle("#FFFFFF")).toBe("LIGHT");
    expect(barStyle("#808080")).toBe("DARK");
    expect(barStyle("red")).toBe("LIGHT");
  });

  it("uses each theme's page background as its status bar colour", () => {
    // Read from disk: Vitest stubs CSS imports, even with ?raw.
    const named: Record<string, string> = {
      black: "#000000",
      white: "#ffffff",
    };
    const bgOf = (selector: string) => {
      const start = css.indexOf(selector + " {");
      expect(start).toBeGreaterThanOrEqual(0);
      const bg = (/--bg:\s*([^;]+);/.exec(css.slice(start))?.[1] ?? "").trim();
      return named[bg] ?? bg;
    };
    expect(bgOf(":root")).toBe(THEME_COLORS.light);
    for (const t of ["dark", "sepia", "contrast"] as const) {
      expect(bgOf(`:root[data-theme="${t}"]`)).toBe(THEME_COLORS[t]);
    }
  });

  it("keeps index.html's status bar colours in sync", () => {
    const doc = new DOMParser().parseFromString(indexHtml, "text/html");
    const metas = [...doc.querySelectorAll('meta[name="theme-color"]')].map(
      (m) => [m.getAttribute("media"), m.getAttribute("content")],
    );
    expect(metas).toEqual([
      ["(prefers-color-scheme: light)", THEME_COLORS.light],
      ["(prefers-color-scheme: dark)", THEME_COLORS.dark],
    ]);
    // The inline script that colours the bar before first paint.
    for (const [t, color] of Object.entries(THEME_COLORS)) {
      expect(indexHtml).toContain(`${t}: "${color}",`);
    }
  });
});
