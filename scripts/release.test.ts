import { describe, expect, it } from "vitest";
import { nextVersion, release } from "./release.ts";
import packageJson from "../package.json?raw";
import lockJson from "../package-lock.json?raw";
import twaJson from "../twa-manifest.json?raw";
import assetLinksJson from "../public/.well-known/assetlinks.json?raw";

const FP = "AA:" + Array(31).fill("BB").join(":");
const withFingerprint = assetLinksJson.replace("[]", `["${FP}"]`);

describe("nextVersion", () => {
  it("bumps patch, minor and major", () => {
    expect(nextVersion("1.2.3", "patch")).toBe("1.2.4");
    expect(nextVersion("1.2.3", "minor")).toBe("1.3.0");
    expect(nextVersion("1.2.3", "major")).toBe("2.0.0");
  });

  it("accepts an explicit higher version only", () => {
    expect(nextVersion("0.9.9", "1.0.0")).toBe("1.0.0");
    expect(nextVersion("1.2.3", "1.10.0")).toBe("1.10.0");
    expect(() => nextVersion("1.2.3", "1.2.3")).toThrow(/not higher/);
    expect(() => nextVersion("1.2.3", "1.1.9")).toThrow(/not higher/);
  });

  it("rejects anything else", () => {
    expect(() => nextVersion("1.2.3", "bigger")).toThrow();
    expect(() => nextVersion("1.2.3", "v2.0.0")).toThrow();
    expect(() => nextVersion("1.2", "patch")).toThrow();
  });
});

describe("release", () => {
  const files = { pkg: packageJson, lock: lockJson, twa: twaJson };

  it("bumps every copy of the version in the real files", () => {
    const pkg = JSON.parse(packageJson) as { version: string };
    const twa = JSON.parse(twaJson) as { appVersionCode: number };
    const r = release(files, "minor", withFingerprint);
    expect(r.version).toBe(nextVersion(pkg.version, "minor"));
    expect(r.versionCode).toBe(twa.appVersionCode + 1);

    const lock = JSON.parse(r.files.lock);
    expect(JSON.parse(r.files.pkg).version).toBe(r.version);
    expect(lock.version).toBe(r.version);
    expect(lock.packages[""].version).toBe(r.version);
    const newTwa = JSON.parse(r.files.twa);
    expect(newTwa.appVersion).toBe(r.version);
    expect(newTwa.appVersionCode).toBe(r.versionCode);
  });

  it("changes nothing else (formatting and dependency versions kept)", () => {
    const r = release(files, "patch", withFingerprint);
    const changed = (a: string, b: string) => {
      const x = a.split("\n");
      const y = b.split("\n");
      expect(y.length).toBe(x.length);
      return x.filter((line, i) => line !== y[i]).length;
    };
    expect(changed(packageJson, r.files.pkg)).toBe(1);
    expect(changed(lockJson, r.files.lock)).toBe(2);
    expect(changed(twaJson, r.files.twa)).toBe(2);
  });

  it("refuses a release that needs a fingerprint the assetlinks file lacks", () => {
    // appVersionCode 2 -> release 3 needs one; the list is empty in the repo.
    expect(() => release(files, "patch", assetLinksJson)).toThrow(
      /lists no fingerprint.*npm run assetlinks/,
    );
    expect(release(files, "patch", withFingerprint).versionCode).toBe(3);
  });

  it("allows an empty list before the first Play upload", () => {
    const twa = twaJson.replace(/"appVersionCode": \d+/, '"appVersionCode": 1');
    const r = release({ ...files, twa }, "patch", assetLinksJson);
    expect(r.versionCode).toBe(2);
  });

  it("refuses when the files disagree", () => {
    const twa = twaJson.replace(
      /"appVersion": "[^"]*"/,
      '"appVersion": "9.9.9"',
    );
    expect(() => release({ ...files, twa }, "patch", withFingerprint)).toThrow(
      /disagree/,
    );
  });
});
