#!/usr/bin/env node
// Bump the app version for a release: npm run release -- patch|minor|major|x.y.z
// Updates package.json, package-lock.json and twa-manifest.json (see release.ts).
// Needs Node 22.18+ / 24 (runs the TypeScript module directly).
import { readFileSync, writeFileSync } from "node:fs";
import { release } from "./release.ts";

const bump = process.argv[2];
if (!bump) {
  console.error("usage: npm run release -- patch|minor|major|x.y.z");
  process.exit(1);
}
const paths = {
  pkg: "package.json",
  lock: "package-lock.json",
  twa: "twa-manifest.json",
};
const files = Object.fromEntries(
  Object.entries(paths).map(([k, p]) => [k, readFileSync(p, "utf8")]),
);
// release() refuses (before any file is written) when the new versionCode
// needs a fingerprint that assetlinks.json doesn't have yet.
const assetlinks = readFileSync("public/.well-known/assetlinks.json", "utf8");
try {
  const r = release(files, bump, assetlinks);
  for (const [k, p] of Object.entries(paths)) writeFileSync(p, r.files[k]);
  console.log(`Version ${r.version} (Play versionCode ${r.versionCode}).`);
  console.log("Next:");
  console.log(`  ./test.sh`);
  console.log(
    `  git commit -am "Release ${r.version}" && git tag v${r.version}`,
  );
} catch (e) {
  console.error(`release: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
