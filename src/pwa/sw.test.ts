import { describe, expect, it } from "vitest";
import { PUBLIC_ASSETS } from "./plugin";
import manifest from "../../public/manifest.webmanifest?raw";
import {
  buildServiceWorker,
  CACHE_PREFIX,
  hashString,
  precacheList,
} from "./sw";

const publicFiles = Object.keys(
  import.meta.glob("/public/*", { query: "?url", import: "default" }),
).map((p) => p.replace(/^\/public\//, ""));

describe("precacheList", () => {
  it("adds the app shell, makes paths relative, skips sw.js and maps, sorts", () => {
    expect(
      precacheList([
        "index.html",
        "assets/a-1.js",
        "sw.js",
        "assets/a-1.js.map",
        "/x.png",
      ]),
    ).toEqual(["./", "./assets/a-1.js", "./index.html", "./x.png"]);
  });

  it("removes duplicates", () => {
    expect(precacheList(["a.js", "a.js"])).toEqual([
      "./",
      "./a.js",
      "./index.html",
    ]);
  });
});

describe("hashString", () => {
  it("is stable and changes with the input", () => {
    expect(hashString("abc")).toBe(hashString("abc"));
    expect(hashString("abc")).not.toBe(hashString("abd"));
    expect(hashString("")).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("buildServiceWorker", () => {
  it("precaches the given files under a versioned cache name", () => {
    const sw = buildServiceWorker(["index.html", "assets/index-abc.js"]);
    expect(sw).toContain('"./assets/index-abc.js"');
    expect(sw).toContain('"./index.html"');
    expect(sw).toMatch(
      new RegExp(`const CACHE = "${CACHE_PREFIX}[0-9a-f]{8}"`),
    );
  });

  it("changes the cache name when the build output changes", () => {
    const cacheName = (sw: string) => /const CACHE = "([^"]+)"/.exec(sw)?.[1];
    const a = buildServiceWorker(["index.html", "assets/index-abc.js"]);
    const b = buildServiceWorker(["index.html", "assets/index-def.js"]);
    expect(cacheName(a)).not.toBe(cacheName(b));
    expect(cacheName(a)).toBe(
      cacheName(buildServiceWorker(["assets/index-abc.js", "index.html"])),
    );
  });

  it("only uses relative URLs so the app works from a sub-path", () => {
    const sw = buildServiceWorker(["index.html", ...PUBLIC_ASSETS]);
    const precache = JSON.parse(
      /const PRECACHE = (\[.*\]);/.exec(sw)![1]!,
    ) as string[];
    for (const url of precache) expect(url.startsWith("./")).toBe(true);
  });

  it("is valid JavaScript", () => {
    expect(
      () => new Function(buildServiceWorker(["index.html"])),
    ).not.toThrow();
  });
});

describe("public assets", () => {
  it("PUBLIC_ASSETS matches the files in public/", () => {
    expect([...PUBLIC_ASSETS].sort()).toEqual([...publicFiles].sort());
  });

  it("manifest is installable: relative start_url/scope, standalone, 192 and 512 icons", () => {
    const m = JSON.parse(manifest) as {
      start_url: string;
      scope: string;
      display: string;
      icons: { src: string; sizes: string; purpose?: string }[];
    };
    expect(m.start_url).toBe("./");
    expect(m.scope).toBe("./");
    expect(m.display).toBe("standalone");
    const sizes = m.icons
      .filter((i) => i.purpose !== "maskable")
      .map((i) => i.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    expect(m.icons.some((i) => i.purpose === "maskable")).toBe(true);
    for (const icon of m.icons) {
      expect(icon.src.startsWith("/")).toBe(false);
      expect(publicFiles).toContain(icon.src);
    }
  });
});
