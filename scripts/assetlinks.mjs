#!/usr/bin/env node
// Add SHA-256 fingerprints to public/.well-known/assetlinks.json:
//   npm run assetlinks -- play-assetlinks.json     (Play's snippet, saved to a file)
//   pbpaste | npm run assetlinks                   (or piped in)
//   npm run assetlinks -- AA:BB:...:FF             (e.g. the upload key from keytool)
// Needs Node 22.18+ / 24 (runs the TypeScript module directly).
import { readFileSync, writeFileSync } from "node:fs";
import {
  fingerprintsFromSnippet,
  isFingerprint,
  mergeFingerprints,
  parseAssetLinks,
} from "./assetlinks.ts";

const path = "public/.well-known/assetlinks.json";
try {
  const current = readFileSync(path, "utf8");
  const pkg = parseAssetLinks(current).target.package_name;
  const args = process.argv.slice(2);
  // Each argument is a fingerprint or a file holding Play's snippet; with
  // none, the snippet is read from stdin.
  const fps =
    args.length === 0
      ? fingerprintsFromSnippet(readFileSync(0, "utf8"), pkg)
      : args.flatMap((a) =>
          isFingerprint(a)
            ? [a]
            : fingerprintsFromSnippet(readFileSync(a, "utf8"), pkg),
        );
  const r = mergeFingerprints(current, fps);
  if (r.added.length === 0) {
    console.log(`Nothing new: ${path} already lists those fingerprints.`);
  } else {
    writeFileSync(path, r.text);
    for (const fp of r.added) console.log(`Added ${fp}`);
    console.log(`${path} now lists ${r.fingerprints.length}. Next:`);
    console.log("  ./test.sh");
    console.log(`  git commit -am "Add Play fingerprints to assetlinks.json"`);
  }
} catch (e) {
  console.error(`assetlinks: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
