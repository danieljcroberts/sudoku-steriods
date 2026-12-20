import { describe, expect, it } from "vitest";
import {
  FINGERPRINTS_REQUIRED_FROM,
  fingerprintsFromSnippet,
  formatAssetLinks,
  isFingerprint,
  mergeFingerprints,
  normalizeFingerprint,
  parseAssetLinks,
} from "./assetlinks.ts";
import { release } from "./release.ts";
import assetLinksJson from "../public/.well-known/assetlinks.json?raw";
import packageJson from "../package.json?raw";
import lockJson from "../package-lock.json?raw";
import twaJson from "../twa-manifest.json?raw";

const PKG = "io.github.danieljcroberts.sudokusteriods";
const A = Array.from({ length: 32 }, (_, i) =>
  (i * 7).toString(16).padStart(2, "0").toUpperCase(),
).join(":");
const B = Array.from({ length: 32 }, () => "AB").join(":");

// The shape Play Console → App integrity → "Digital Asset Links JSON" shows.
const playSnippet = (pkg: string, fps: string[]) =>
  JSON.stringify([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: pkg,
        sha256_cert_fingerprints: fps,
      },
    },
  ]);

describe("normalizeFingerprint", () => {
  it("upper-cases and accepts bare hex", () => {
    expect(normalizeFingerprint(A.toLowerCase())).toBe(A);
    expect(normalizeFingerprint(`  ${A.replace(/:/g, "")}\n`)).toBe(A);
  });

  it("rejects anything that isn't 32 bytes in AA:BB form", () => {
    expect(() => normalizeFingerprint(A.slice(3))).toThrow(/not a SHA-256/);
    expect(() => normalizeFingerprint(A.replace(":", ""))).toThrow();
    expect(() => normalizeFingerprint("GG" + A.slice(2))).toThrow();
    expect(isFingerprint(A)).toBe(true);
    expect(isFingerprint("play.json")).toBe(false);
  });
});

describe("fingerprintsFromSnippet", () => {
  it("reads Play's statement list (or a single statement)", () => {
    expect(fingerprintsFromSnippet(playSnippet(PKG, [A]), PKG)).toEqual([A]);
    const one = JSON.stringify(JSON.parse(playSnippet(PKG, [B]))[0]);
    expect(fingerprintsFromSnippet(one, PKG)).toEqual([B]);
  });

  it("refuses another app's snippet, empty ones and non-JSON", () => {
    expect(() =>
      fingerprintsFromSnippet(playSnippet("com.example.other", [A]), PKG),
    ).toThrow(/com\.example\.other, not/);
    expect(() => fingerprintsFromSnippet(playSnippet(PKG, []), PKG)).toThrow(
      /no fingerprints/,
    );
    expect(() => fingerprintsFromSnippet("AA:BB", PKG)).toThrow(/not valid/);
  });
});

describe("mergeFingerprints", () => {
  it("formats the committed file exactly as it is", () => {
    expect(formatAssetLinks(parseAssetLinks(assetLinksJson))).toBe(
      assetLinksJson,
    );
  });

  it("adds new fingerprints after the existing ones, skipping repeats", () => {
    const first = mergeFingerprints(assetLinksJson, [A.toLowerCase()]);
    expect(first.added).toEqual([A]);
    const second = mergeFingerprints(first.text, [A, B, B]);
    expect(second.added).toEqual([B]);
    expect(second.fingerprints).toEqual([A, B]);
    const link = parseAssetLinks(second.text);
    expect(link.target.sha256_cert_fingerprints).toEqual([A, B]);
    expect(link.target.package_name).toBe(PKG);
    expect(second.text).toContain(
      `"sha256_cert_fingerprints": [\n        "${A}",\n        "${B}"\n      ]`,
    );
    // Unchanged when nothing is new.
    expect(mergeFingerprints(second.text, [B]).text).toBe(second.text);
  });
});

describe("FINGERPRINTS_REQUIRED_FROM", () => {
  it("applies from the next release, not the current one", () => {
    // android.test.ts fails once appVersionCode reaches it with no fingerprint,
    // so the next `npm run release` needs Play's snippet first.
    const files = { pkg: packageJson, lock: lockJson, twa: twaJson };
    expect(() => release(files, "patch", assetLinksJson)).toThrow(
      /fingerprint/,
    );
    const next = release(
      files,
      "patch",
      assetLinksJson.replace("[]", `["${"AA:".repeat(31)}AA"]`),
    );
    expect(next.versionCode).toBeGreaterThanOrEqual(FINGERPRINTS_REQUIRED_FROM);
  });
});
