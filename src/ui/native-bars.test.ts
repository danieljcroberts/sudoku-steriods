import { describe, expect, it } from "vitest";
import { type NativeBarsHost, nativeStatusBar } from "./native-bars";

/** A fake Capacitor bridge that records native calls. */
function fakeApp(darkDevice = false, fail = false) {
  const calls: [string, string, unknown][] = [];
  let onChange: (() => void) | undefined;
  const media = { matches: darkDevice };
  const win: NativeBarsHost = {
    Capacitor: {
      isNativePlatform: () => true,
      nativePromise: (plugin, method, options) => {
        calls.push([plugin, method, options]);
        if (fail === true) throw new Error("bridge gone");
        return Promise.reject(new Error("not implemented"));
      },
    },
    matchMedia: (query) => {
      expect(query).toBe("(prefers-color-scheme: dark)");
      return {
        get matches() {
          return media.matches;
        },
        addEventListener: (_type, listener) => (onChange = listener),
      };
    },
  };
  const switchDevice = (dark: boolean) => {
    media.matches = dark;
    onChange?.();
  };
  return { win, calls, switchDevice };
}

const AUTO = { light: "#f8fafc", dark: "#0f172a" };

describe("nativeStatusBar", () => {
  it("does nothing in a browser", () => {
    expect(nativeStatusBar(undefined)).toBeUndefined();
    expect(nativeStatusBar({})).toBeUndefined();
    // Capacitor web runtime (not the APK), or a bridge without nativePromise.
    expect(
      nativeStatusBar({
        Capacitor: {
          isNativePlatform: () => false,
          nativePromise: () => Promise.resolve(),
        },
      }),
    ).toBeUndefined();
    expect(nativeStatusBar({ Capacitor: {} })).toBeUndefined();
  });

  it("sets the bar colour and icon style from the theme", () => {
    const { win, calls } = fakeApp();
    const set = nativeStatusBar(win)!;
    set({ light: "#0f172a", dark: "#0f172a" });
    expect(calls).toEqual([
      ["StatusBar", "setBackgroundColor", { color: "#0f172a" }],
      ["SystemBars", "setStyle", { style: "DARK", bar: "StatusBar" }],
      ["SystemBars", "setStyle", { style: "DARK", bar: "NavigationBar" }],
    ]);
    calls.length = 0;
    set({ light: "#f4ecd8", dark: "#f4ecd8" });
    expect(calls).toEqual([
      ["StatusBar", "setBackgroundColor", { color: "#f4ecd8" }],
      ["SystemBars", "setStyle", { style: "LIGHT", bar: "StatusBar" }],
      ["SystemBars", "setStyle", { style: "LIGHT", bar: "NavigationBar" }],
    ]);
  });

  it("follows the device's light/dark mode for the auto theme", () => {
    const { win, calls, switchDevice } = fakeApp(true);
    const set = nativeStatusBar(win)!;
    set(AUTO);
    expect(calls[0]).toEqual([
      "StatusBar",
      "setBackgroundColor",
      { color: "#0f172a" },
    ]);
    calls.length = 0;
    switchDevice(false);
    expect(calls).toEqual([
      ["StatusBar", "setBackgroundColor", { color: "#f8fafc" }],
      ["SystemBars", "setStyle", { style: "LIGHT", bar: "StatusBar" }],
      ["SystemBars", "setStyle", { style: "LIGHT", bar: "NavigationBar" }],
    ]);
  });

  it("ignores a missing plugin or a broken bridge", () => {
    expect(() => nativeStatusBar(fakeApp().win)!(AUTO)).not.toThrow();
    expect(() =>
      nativeStatusBar(fakeApp(false, true).win)!(AUTO),
    ).not.toThrow();
  });
});
