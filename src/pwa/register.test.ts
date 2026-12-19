import { describe, expect, it, vi } from "vitest";
import {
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

  it("still registers in a browser window without Capacitor", () => {
    const register = vi.fn(() => Promise.resolve({}));
    expect(
      registerServiceWorker({ serviceWorker: { register } }, { win: {} }),
    ).toBe(true);
    expect(register).toHaveBeenCalled();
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
