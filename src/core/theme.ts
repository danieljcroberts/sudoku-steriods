/**
 * Colour themes. The UI applies one as `data-theme` on the <html> element and
 * style.css holds the colours; "auto" follows the device's light/dark setting.
 */
export const THEMES = ["auto", "light", "dark", "sepia", "contrast"] as const;

export type Theme = (typeof THEMES)[number];

export const DEFAULT_THEME: Theme = "auto";

/** Names shown in the theme picker. */
export const THEME_LABELS: Record<Theme, string> = {
  auto: "Auto (device)",
  light: "Light",
  dark: "Dark",
  sepia: "Sepia",
  contrast: "High contrast",
};

export function isTheme(value: unknown): value is Theme {
  return (
    typeof value === "string" && (THEMES as readonly string[]).includes(value)
  );
}

/** Read a saved theme; anything missing or unknown falls back to the default. */
export function parseTheme(saved: string | null | undefined): Theme {
  return isTheme(saved) ? saved : DEFAULT_THEME;
}

/**
 * Status bar colour (`<meta name="theme-color">`) for each fixed theme: the
 * theme's `--bg` in style.css, so the bar blends into the page. index.html
 * repeats these in its inline script (a test keeps them in sync).
 */
export const THEME_COLORS: Record<Exclude<Theme, "auto">, string> = {
  light: "#f8fafc",
  dark: "#0f172a",
  sepia: "#f4ecd8",
  contrast: "#000000",
};

/**
 * The status bar colour to use when the device is in light or dark mode. Only
 * "auto" differs between the two; fixed themes use their colour for both.
 */
export function themeColors(theme: Theme): { light: string; dark: string } {
  if (theme === "auto") {
    return { light: THEME_COLORS.light, dark: THEME_COLORS.dark };
  }
  const color = THEME_COLORS[theme];
  return { light: color, dark: color };
}

/**
 * Icon style for a system bar drawn in `color` (#rrggbb), in Capacitor's
 * naming: "DARK" means light icons for a dark bar, "LIGHT" dark icons for a
 * light bar. Uses relative luminance, like Android's own check.
 */
export function barStyle(color: string): "DARK" | "LIGHT" {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return "LIGHT";
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return luminance > 0.5 ? "LIGHT" : "DARK";
}
