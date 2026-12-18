import { describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "./register";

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
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
