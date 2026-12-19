import { barStyle } from "../core/theme";
import { isNativeApp } from "../pwa/register";

/** The bit of a MediaQueryList we need. */
export interface MediaQueryLike {
  matches: boolean;
  addEventListener?(type: "change", listener: () => void): void;
}

/**
 * The parts of `window` the native status bar needs. Capacitor's native
 * bridge (injected into the APK's WebView) defines `Capacitor.nativePromise`,
 * so plugins can be called without bundling `@capacitor/core`.
 */
export interface NativeBarsHost {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    nativePromise?: (
      plugin: string,
      method: string,
      options?: Record<string, unknown>,
    ) => Promise<unknown>;
  };
  matchMedia?: (query: string) => MediaQueryLike;
}

/** Status bar colours for a light and a dark device (`themeColors`). */
export type BarColors = { light: string; dark: string };

/**
 * Inside the Capacitor app the `theme-color` meta does nothing, so this sets
 * the system bars natively. Returns undefined in a browser.
 *
 * - `StatusBar.setBackgroundColor` (@capacitor/status-bar, added in CI)
 *   colours the bar on Android 14 and older.
 * - `SystemBars.setStyle` (built into Capacitor) picks light or dark icons for
 *   the status bar and the navigation bar (gesture handle).
 *   On Android 15+ the app is edge-to-edge: the page itself is drawn under
 *   the bars, so the icons are all that needs to match.
 *
 * Errors (plugin missing, old app) are ignored: the bar just keeps its colour.
 */
export function nativeStatusBar(
  win: NativeBarsHost | undefined,
): ((colors: BarColors) => void) | undefined {
  const cap = win?.Capacitor;
  const nativePromise = cap?.nativePromise;
  if (!cap || !isNativeApp(win) || typeof nativePromise !== "function") {
    return undefined;
  }

  const send = (plugin: string, method: string, options: object) => {
    try {
      void nativePromise
        .call(cap, plugin, method, options as Record<string, unknown>)
        .catch(() => {});
    } catch {
      // Bridge not ready or plugin missing: nothing to do.
    }
  };

  const dark = win?.matchMedia?.("(prefers-color-scheme: dark)");
  let current: BarColors | undefined;
  const apply = () => {
    if (!current) return;
    const color = dark?.matches ? current.dark : current.light;
    send("StatusBar", "setBackgroundColor", { color });
    const style = barStyle(color);
    send("SystemBars", "setStyle", { style, bar: "StatusBar" });
    send("SystemBars", "setStyle", { style, bar: "NavigationBar" });
  };
  // "Auto" follows the device: re-apply when it switches light/dark.
  dark?.addEventListener?.("change", apply);

  return (colors) => {
    current = colors;
    apply();
  };
}
