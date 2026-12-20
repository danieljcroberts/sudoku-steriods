// Pure release logic (no fs, so Vitest and tsc can check it without
// @types/node). scripts/release.mjs reads and writes the files.

import { FINGERPRINTS_REQUIRED_FROM, parseAssetLinks } from "./assetlinks.ts";

export type Bump = "patch" | "minor" | "major";

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/** The next version: a bump kind, or an explicit "x.y.z" that must be higher. */
export function nextVersion(current: string, bump: string): string {
  const cur = parseVersion(current);
  if (bump === "patch") return `${cur[0]}.${cur[1]}.${cur[2] + 1}`;
  if (bump === "minor") return `${cur[0]}.${cur[1] + 1}.0`;
  if (bump === "major") return `${cur[0] + 1}.0.0`;
  const next = parseVersion(bump);
  if (compareVersions(next, cur) <= 0) {
    throw new Error(`${bump} is not higher than ${current}`);
  }
  return next.join(".");
}

function parseVersion(v: string): [number, number, number] {
  const m = SEMVER.exec(v);
  if (!m) {
    throw new Error(`"${v}" is not patch/minor/major or a version like 1.2.3`);
  }
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < 3; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export interface ReleaseFiles {
  /** package.json */
  pkg: string;
  /** package-lock.json */
  lock: string;
  /** twa-manifest.json */
  twa: string;
}

export interface Release {
  version: string;
  versionCode: number;
  files: ReleaseFiles;
}

/**
 * Bumps the version everywhere a release needs it: package.json (the
 * Capacitor versionName), the lockfile's copies of it, and twa-manifest.json
 * (appVersion = the same name, appVersionCode + 1 as Play needs a higher code
 * for every upload). Edits only those values so the formatting is kept.
 *
 * `assetlinks` is public/.well-known/assetlinks.json. Once the new versionCode
 * reaches FINGERPRINTS_REQUIRED_FROM it must list a fingerprint, or this
 * throws before anything is written (the same rule android.test.ts enforces).
 */
export function release(
  files: ReleaseFiles,
  bump: string,
  assetlinks: string,
): Release {
  const pkg = JSON.parse(files.pkg) as { version: string };
  const lock = JSON.parse(files.lock) as {
    version: string;
    packages: Record<string, { version?: string }>;
  };
  const twa = JSON.parse(files.twa) as {
    appVersion: string;
    appVersionCode: number;
  };
  if (twa.appVersion !== pkg.version || lock.version !== pkg.version) {
    throw new Error(
      `versions disagree: package.json ${pkg.version}, ` +
        `package-lock.json ${lock.version}, twa-manifest.json ${twa.appVersion}`,
    );
  }
  const version = nextVersion(pkg.version, bump);
  const versionCode = twa.appVersionCode + 1;
  if (
    versionCode >= FINGERPRINTS_REQUIRED_FROM &&
    parseAssetLinks(assetlinks).target.sha256_cert_fingerprints.length === 0
  ) {
    throw new Error(
      `assetlinks.json lists no fingerprint, so release ${versionCode} would show ` +
        "a browser bar in the app. Add Play's App integrity snippet first: " +
        "npm run assetlinks -- play.json (README, Play Store step 3)",
    );
  }

  const out: ReleaseFiles = {
    pkg: replaceOnce(files.pkg, /("version":\s*)"[^"]*"/, `$1"${version}"`),
    // The lockfile repeats it at the top and under packages[""], before any
    // dependency's entry.
    lock: replaceOnce(
      replaceOnce(files.lock, /("version":\s*)"[^"]*"/, `$1"${version}"`),
      /("packages":\s*\{\s*"":\s*\{[^{}]*?"version":\s*)"[^"]*"/,
      `$1"${version}"`,
    ),
    twa: replaceOnce(
      replaceOnce(files.twa, /("appVersion":\s*)"[^"]*"/, `$1"${version}"`),
      /("appVersionCode":\s*)\d+/,
      `$1${versionCode}`,
    ),
  };

  // Check the edits landed where intended.
  const newLock = JSON.parse(out.lock) as typeof lock;
  const newTwa = JSON.parse(out.twa) as typeof twa;
  if (
    (JSON.parse(out.pkg) as typeof pkg).version !== version ||
    newLock.version !== version ||
    newLock.packages[""]?.version !== version ||
    newTwa.appVersion !== version ||
    newTwa.appVersionCode !== versionCode
  ) {
    throw new Error("could not update every version field");
  }
  return { version, versionCode, files: out };
}

function replaceOnce(text: string, re: RegExp, to: string): string {
  if (!re.test(text)) throw new Error(`no match for ${re}`);
  return text.replace(re, to);
}
