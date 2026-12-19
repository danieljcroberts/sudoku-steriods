// Runs the generated service worker against fake `self`, `caches` and `fetch`
// to check the offline behaviour, without a browser.
import { describe, expect, it } from "vitest";
import { buildServiceWorker } from "./sw";

type Listener = (event: FakeEvent) => void;
interface FakeEvent {
  request?: { url: string; method: string; mode: string };
  waitUntil(p: Promise<unknown>): void;
  respondWith(p: Promise<unknown>): void;
}

const ORIGIN = "https://example.test";
const BASE = ORIGIN + "/p/sudoku/";

function setup(online: { value: boolean }) {
  const stores = new Map<string, Map<string, string>>();
  const listeners = new Map<string, Listener>();
  const abs = (u: string) => new URL(u, BASE + "sw.js").href;
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return {
        addAll: async (urls: string[]) => {
          for (const u of urls) store.set(abs(u), "body of " + abs(u));
        },
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (
      req: string | { url: string },
      opts: { cacheName: string; ignoreSearch?: boolean },
    ) => {
      const url = new URL(abs(typeof req === "string" ? req : req.url));
      if (opts.ignoreSearch) url.search = "";
      return stores.get(opts.cacheName)?.get(url.href);
    },
  };
  const fetch = async (req: { url: string }) => {
    if (!online.value) throw new TypeError("offline");
    return "network " + req.url;
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const Response = { error: () => "network error" };
  new Function(
    "self",
    "caches",
    "fetch",
    "Response",
    buildServiceWorker(["assets/app-1.js", "privacy.html"]),
  )(self, caches, fetch, Response);

  async function lifecycle(type: string): Promise<void> {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get(type)!({
      waitUntil: (p) => (pending = p),
      respondWith: () => {},
    });
    await pending;
  }
  async function request(path: string, mode = "no-cors", method = "GET") {
    let response: Promise<unknown> | undefined;
    listeners.get("fetch")!({
      request: { url: new URL(path, BASE).href, method, mode },
      waitUntil: () => {},
      respondWith: (p) => (response = p),
    });
    return response === undefined ? "not handled" : await response;
  }
  return { stores, lifecycle, request };
}

describe("generated service worker", () => {
  it("serves the app shell and assets from the cache when offline", async () => {
    const online = { value: true };
    const sw = setup(online);
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    online.value = false;
    // "./" is precached too (the app shell under its directory URL).
    expect(await sw.request("./", "navigate")).toBe("body of " + BASE);
    expect(await sw.request("./?x=1", "navigate")).toBe("body of " + BASE);
    expect(await sw.request("index.html", "navigate")).toBe(
      "body of " + BASE + "index.html",
    );
    // Other precached pages open as themselves; unknown pages get the game.
    expect(await sw.request("privacy.html", "navigate")).toBe(
      "body of " + BASE + "privacy.html",
    );
    expect(await sw.request("nope.html", "navigate")).toBe(
      "body of " + BASE + "index.html",
    );
    expect(await sw.request("assets/app-1.js")).toBe(
      "body of " + BASE + "assets/app-1.js",
    );
  });

  it("prefers the network for page loads when online", async () => {
    const sw = setup({ value: true });
    await sw.lifecycle("install");
    expect(await sw.request("./", "navigate")).toBe("network " + BASE);
  });

  it("leaves non-GET and cross-origin requests alone", async () => {
    const sw = setup({ value: true });
    expect(await sw.request("./api", "cors", "POST")).toBe("not handled");
    expect(await sw.request("https://other.test/x.js")).toBe("not handled");
  });

  it("deletes caches from older versions on activate", async () => {
    const sw = setup({ value: true });
    sw.stores.set("sudoku-steriods-old", new Map());
    sw.stores.set("unrelated", new Map());
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    const keys = [...sw.stores.keys()];
    expect(keys).not.toContain("sudoku-steriods-old");
    expect(keys).toContain("unrelated");
    expect(keys).toHaveLength(2);
  });
});
