import { describe, expect, it, vi } from "vitest";
import {
  deleteOldCaches,
  isNativeApp,
  registerServiceWorker,
  UPDATE_CHECK_MS,
} from "./register";

function fakeContainer(controller: unknown, update = vi.fn()) {
  const listeners: Array<() => void> = [];
  const register = vi.fn(() => Promise.resolve({ update }));
  return {
    register,
    update,
    controller,
    addEventListener: (_type: "controllerchange", fn: () => void) => {
      listeners.push(fn);
    },
    fire: () => listeners.forEach((fn) => fn()),
  };
}

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

describe("registerServiceWorker", () => {
  it("registers ./sw.js with a relative scope", () => {
    const register = vi.fn(() => Promise.resolve({}));
    expect(registerServiceWorker({ serviceWorker: { register } })).toBe(true);
    expect(register).toHaveBeenCalledWith("./sw.js", { scope: "./" });
  });

  it("does nothing when service workers are unsupported", () => {
    expect(registerServiceWorker({})).toBe(false);
  });

  it("logs, rather than throws, when registration fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const register = vi.fn(() => Promise.reject(new Error("nope")));
    expect(registerServiceWorker({ serviceWorker: { register } })).toBe(true);
    await flush();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("reports an update once when a new worker takes over an open page", () => {
    const sw = fakeContainer({ old: true });
    const onUpdate = vi.fn();
    registerServiceWorker({ serviceWorker: sw }, { onUpdate });
    expect(onUpdate).not.toHaveBeenCalled();
    sw.fire();
    sw.fire();
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when the first ever worker takes control", () => {
    const sw = fakeContainer(null);
    const onUpdate = vi.fn();
    registerServiceWorker({ serviceWorker: sw }, { onUpdate });
    sw.fire();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("checks for a new version hourly and when the page is shown again", async () => {
    const update = vi.fn(() => Promise.resolve());
    const sw = fakeContainer({}, update);
    let timer: (() => void) | null = null;
    let interval = 0;
    let onVisible: (() => void) | null = null;
    const doc = {
      hidden: true,
      addEventListener: (_type: string, fn: () => void) => {
        onVisible = fn;
      },
    };
    registerServiceWorker(
      { serviceWorker: sw },
      {
        doc: doc as never,
        every: (fn, ms) => {
          timer = fn;
          interval = ms;
        },
      },
    );
    await flush();
    expect(interval).toBe(UPDATE_CHECK_MS);
    timer!();
    expect(update).toHaveBeenCalledTimes(1);
    onVisible!(); // still hidden
    expect(update).toHaveBeenCalledTimes(1);
    doc.hidden = false;
    onVisible!();
    expect(update).toHaveBeenCalledTimes(2);
  });

  it("ignores failed update checks (offline)", async () => {
    const update = vi.fn(() => Promise.reject(new Error("offline")));
    const sw = fakeContainer({}, update);
    let timer: (() => void) | null = null;
    registerServiceWorker(
      { serviceWorker: sw },
      { every: (fn) => (timer = fn) },
    );
    await flush();
    timer!();
    await flush();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("skips registration inside the Capacitor app and removes old workers", async () => {
    const register = vi.fn(() => Promise.resolve({}));
    const unregister = vi.fn(() => Promise.resolve(true));
    const getRegistrations = vi.fn(() => Promise.resolve([{ unregister }]));
    const win = { Capacitor: { isNativePlatform: () => true } };
    expect(
      registerServiceWorker(
        { serviceWorker: { register, getRegistrations } },
        { win },
      ),
    ).toBe(false);
    await flush();
    expect(register).not.toHaveBeenCalled();
    expect(unregister).toHaveBeenCalledTimes(1);
  });

  it("deletes the old worker's caches inside the Capacitor app", async () => {
    const caches = fakeCaches(["sudoku-steriods-abc123", "other-cache"]);
    const register = vi.fn(() => Promise.resolve({}));
    registerServiceWorker(
      { serviceWorker: { register } },
      { win: { Capacitor: {} }, caches },
    );
    await flush();
    expect(caches.delete).toHaveBeenCalledTimes(1);
    expect(caches.delete).toHaveBeenCalledWith("sudoku-steriods-abc123");
  });

  it("deletes old caches in the app even without service worker support", async () => {
    const caches = fakeCaches(["sudoku-steriods-1"]);
    expect(registerServiceWorker({}, { win: { Capacitor: {} }, caches })).toBe(
      false,
    );
    await flush();
    expect(caches.delete).toHaveBeenCalledWith("sudoku-steriods-1");
  });

  it("still registers in a browser window without Capacitor", async () => {
    const register = vi.fn(() => Promise.resolve({}));
    const caches = fakeCaches(["sudoku-steriods-abc123"]);
    expect(
      registerServiceWorker(
        { serviceWorker: { register } },
        { win: {}, caches },
      ),
    ).toBe(true);
    expect(register).toHaveBeenCalled();
    await flush();
    expect(caches.keys).not.toHaveBeenCalled();
    expect(caches.delete).not.toHaveBeenCalled();
  });
});

function fakeCaches(names: string[]) {
  return {
    keys: vi.fn(() => Promise.resolve(names)),
    delete: vi.fn(() => Promise.resolve(true)),
  };
}

describe("deleteOldCaches", () => {
  it("deletes only this app's caches and returns their names", async () => {
    const caches = fakeCaches(["sudoku-steriods-a", "x", "sudoku-steriods-b"]);
    expect(await deleteOldCaches(caches)).toEqual([
      "sudoku-steriods-a",
      "sudoku-steriods-b",
    ]);
    expect(caches.delete).toHaveBeenCalledTimes(2);
  });

  it("never throws", async () => {
    expect(await deleteOldCaches(undefined)).toEqual([]);
    const failing = {
      keys: vi.fn(() => Promise.reject(new Error("denied"))),
      delete: vi.fn(),
    };
    expect(await deleteOldCaches(failing)).toEqual([]);
    const badDelete = {
      keys: vi.fn(() => Promise.resolve(["sudoku-steriods-a"])),
      delete: vi.fn(() => Promise.reject(new Error("denied"))),
    };
    expect(await deleteOldCaches(badDelete)).toEqual([]);
  });
});

describe("isNativeApp", () => {
  it("detects the Capacitor shell", () => {
    expect(isNativeApp(undefined)).toBe(false);
    expect(isNativeApp({})).toBe(false);
    expect(isNativeApp({ Capacitor: {} })).toBe(true);
    expect(isNativeApp({ Capacitor: { isNativePlatform: () => true } })).toBe(
      true,
    );
    expect(isNativeApp({ Capacitor: { isNativePlatform: () => false } })).toBe(
      false,
    );
  });
});
