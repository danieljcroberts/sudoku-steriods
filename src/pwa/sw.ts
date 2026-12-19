// Builds the service worker source. Pure: no DOM, no Node APIs, so it can be
// unit-tested and used from the Vite plugin in plugin.ts.

export const CACHE_PREFIX = "sudoku-steriods-";

/** Small stable string hash (FNV-1a, 32-bit) used to version the cache. */
export function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Lists the URLs to precache: the app shell (always, since Vite adds
 * index.html to the bundle after other plugins run) plus every build file, relative to
 * the service worker (so the app works from any sub-path). Sorted and
 * de-duplicated so the output is deterministic.
 */
export function precacheList(files: readonly string[]): string[] {
  const urls = new Set<string>(["./", "./index.html"]);
  for (const f of files) {
    if (f === "sw.js" || f.endsWith(".map")) continue;
    urls.add("./" + f.replace(/^\.?\//, ""));
  }
  return [...urls].sort();
}

/**
 * Returns the service worker script. Strategy:
 * - install: precache the app shell and all build assets, then activate at once
 * - activate: delete caches from older versions
 * - page navigations: network first (so online users get the latest
 *   index.html), falling back offline to the cached page (e.g. privacy.html) or index.html
 * - other same-origin GETs: cache first, then network (build assets are
 *   content-hashed, so a cached copy is never stale)
 */
export function buildServiceWorker(files: readonly string[]): string {
  const urls = precacheList(files);
  const cache = CACHE_PREFIX + hashString(urls.join("\n"));
  return `// Generated at build time by src/pwa/plugin.ts. Do not edit.
const CACHE = ${JSON.stringify(cache)};
const PRECACHE = ${JSON.stringify(urls)};

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(${JSON.stringify(CACHE_PREFIX)}) && k !== CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  if (new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() =>
        caches
          .match(req, { cacheName: CACHE, ignoreSearch: true })
          .then((hit) => hit || caches.match("./index.html", { cacheName: CACHE }))
          .then((res) => res || Response.error()),
      ),
    );
    return;
  }
  event.respondWith(
    caches.match(req, { cacheName: CACHE }).then((hit) => hit || fetch(req)),
  );
});
`;
}
