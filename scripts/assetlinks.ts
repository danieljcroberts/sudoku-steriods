// Pure logic for public/.well-known/assetlinks.json (no fs, so Vitest and tsc
// can check it without @types/node). scripts/assetlinks.mjs reads and writes
// the files: npm run assetlinks -- <Play's JSON file | fingerprint>...

export const HANDLE_ALL_URLS = "delegate_permission/common.handle_all_urls";

/**
 * From this Play versionCode on, assetlinks.json must list a fingerprint.
 * versionCode 2 ("Release 1.0.0") is the first Play upload; once it is in the
 * Play Console, App integrity shows the app-signing key's snippet, so every
 * later release (`npm run release` makes it 3+) must carry it, or the app
 * shows a browser bar.
 */
export const FINGERPRINTS_REQUIRED_FROM = 3;

export interface AssetLink {
  relation: string[];
  target: {
    namespace: string;
    package_name: string;
    sha256_cert_fingerprints: string[];
  };
}

const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/**
 * "AA:BB:..." (Play / keytool form), any case, or 64 bare hex digits, to the
 * upper-case colon form. Throws on anything else.
 */
export function normalizeFingerprint(input: string): string {
  const s = input.trim().toUpperCase();
  const hex = s.replace(/:/g, "");
  const fp = /^[0-9A-F]{64}$/.test(hex) ? hex.match(/../g)!.join(":") : s;
  if (!FINGERPRINT.test(fp) || (s.includes(":") && fp !== s)) {
    throw new Error(`"${input.trim()}" is not a SHA-256 fingerprint`);
  }
  return fp;
}

/** True for an argument that looks like a fingerprint rather than a file. */
export function isFingerprint(arg: string): boolean {
  try {
    normalizeFingerprint(arg);
    return true;
  } catch {
    return false;
  }
}

/**
 * The fingerprints in a pasted statement list (Play Console → App integrity →
 * "Digital Asset Links JSON", a single statement, or a whole assetlinks.json)
 * for `packageName`. Throws if it is not JSON, names only other packages, or
 * has no fingerprints, so a wrong paste can't slip in.
 */
export function fingerprintsFromSnippet(
  snippet: string,
  packageName: string,
): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(snippet);
  } catch {
    throw new Error("the snippet is not valid JSON");
  }
  const statements = Array.isArray(parsed) ? parsed : [parsed];
  const fps: string[] = [];
  const others = new Set<string>();
  for (const st of statements) {
    const target = (st as Partial<AssetLink> | null)?.target;
    if (!target || target.namespace !== "android_app") continue;
    if (target.package_name !== packageName) {
      others.add(String(target.package_name));
      continue;
    }
    for (const fp of target.sha256_cert_fingerprints ?? []) {
      fps.push(normalizeFingerprint(String(fp)));
    }
  }
  if (fps.length === 0) {
    throw new Error(
      others.size > 0
        ? `the snippet is for ${[...others].join(", ")}, not ${packageName}`
        : `the snippet has no fingerprints for ${packageName}`,
    );
  }
  return fps;
}

/** Parses assetlinks.json and checks it has the one statement the TWA needs. */
export function parseAssetLinks(text: string): AssetLink {
  const links = JSON.parse(text) as AssetLink[];
  const link = links[0];
  if (
    links.length !== 1 ||
    !link?.relation.includes(HANDLE_ALL_URLS) ||
    link.target.namespace !== "android_app" ||
    !Array.isArray(link.target.sha256_cert_fingerprints)
  ) {
    throw new Error("assetlinks.json should hold one android_app statement");
  }
  return link;
}

/** assetlinks.json text, laid out the way Prettier does (so ./test.sh passes). */
export function formatAssetLinks(link: AssetLink): string {
  const str = (s: string) => JSON.stringify(s);
  const fps = link.target.sha256_cert_fingerprints;
  const fpList =
    fps.length === 0
      ? "[]"
      : `[\n${fps.map((f) => `        ${str(f)}`).join(",\n")}\n      ]`;
  return [
    "[",
    "  {",
    `    "relation": [${link.relation.map(str).join(", ")}],`,
    `    "target": {`,
    `      "namespace": ${str(link.target.namespace)},`,
    `      "package_name": ${str(link.target.package_name)},`,
    `      "sha256_cert_fingerprints": ${fpList}`,
    "    }",
    "  }",
    "]",
    "",
  ].join("\n");
}

export interface Merged {
  text: string;
  /** Fingerprints that were not there before, in the order given. */
  added: string[];
  fingerprints: string[];
}

/**
 * Adds fingerprints to assetlinks.json, keeping the ones already there (the
 * upload key and the Play app-signing key both belong) and skipping repeats.
 */
export function mergeFingerprints(current: string, extra: string[]): Merged {
  const link = parseAssetLinks(current);
  const fingerprints =
    link.target.sha256_cert_fingerprints.map(normalizeFingerprint);
  const added: string[] = [];
  for (const raw of extra) {
    const fp = normalizeFingerprint(raw);
    if (!fingerprints.includes(fp)) {
      fingerprints.push(fp);
      added.push(fp);
    }
  }
  const text = formatAssetLinks({
    ...link,
    target: { ...link.target, sha256_cert_fingerprints: fingerprints },
  });
  return { text, added, fingerprints };
}
