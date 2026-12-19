import { describe, expect, it } from "vitest";
import privacyHtml from "../public/privacy.html?raw";
import worker from "../server/worker.ts?raw";
import { PUBLIC_ASSETS } from "./pwa/plugin";
import { buildServiceWorker } from "./pwa/sw";

// Prettier rewraps the text, so compare with whitespace collapsed.
const privacy = privacyHtml.replace(/\s+/g, " ");

describe("privacy policy page (public/privacy.html)", () => {
  it("is precached so it opens offline", () => {
    expect(PUBLIC_ASSETS).toContain("privacy.html");
    const sw = buildServiceWorker(["index.html", ...PUBLIC_ASSETS]);
    expect(sw).toContain('"./privacy.html"');
    // Offline navigations try the cached page before falling back to the game.
    expect(sw).toMatch(/caches\s*\.match\(req, \{ cacheName: CACHE/);
  });

  it("only uses relative links on this origin, so it works from a sub-path", () => {
    const urls = [...privacy.matchAll(/(?:href|src)="([^"]*)"/g)].map(
      (m) => m[1]!,
    );
    expect(urls).toContain("./");
    for (const url of urls) {
      if (url.startsWith("https://")) continue;
      expect(url.startsWith("./")).toBe(true);
    }
    // Nothing loaded from elsewhere (fonts, scripts, trackers).
    expect(privacy).not.toMatch(/<(script|link|img)[^>]+(src|href)="https?:/);
  });

  it("covers what the online features send", () => {
    expect(privacy).toMatch(/no accounts, no ads, no analytics/);
    expect(privacy).toMatch(/Live race and co-op/);
    expect(privacy).toMatch(/Online daily leaderboard/);
    expect(privacy).toMatch(/off until you turn it on/);
    expect(privacy).toMatch(/publicly/);
    expect(privacy).toMatch(/⚑ button next to a name on the board reports it/);
    expect(privacy).toMatch(/<h2>Contact<\/h2>/);
  });

  it("states the relay's real room lifetime", () => {
    expect(worker).toMatch(/ROOM_TTL_MS = 2 \* 24 \* 60 \* 60 \* 1000;/);
    expect(privacy).toMatch(/two days after its last activity/);
  });
});
