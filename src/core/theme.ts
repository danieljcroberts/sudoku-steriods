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
