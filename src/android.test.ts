import { describe, expect, it } from "vitest";
import capacitorConfig from "../capacitor.config.json?raw";
import workflow from "../.github/workflows/android.yml?raw";
import viteConfig from "../vite.config.ts?raw";
import twaManifestJson from "../twa-manifest.json?raw";
import assetLinksJson from "../public/.well-known/assetlinks.json?raw";
import twaWorkflow from "../.github/workflows/twa.yml?raw";
import webManifestJson from "../public/manifest.webmanifest?raw";
import packageJson from "../package.json?raw";
import { FINGERPRINTS_REQUIRED_FROM } from "../scripts/assetlinks.ts";

describe("Android (Capacitor) setup", () => {
  const config = JSON.parse(capacitorConfig) as Record<string, unknown>;

  it("wraps the Vite build output", () => {
    expect(config.webDir).toBe("dist");
    expect(config.appName).toBeTruthy();
    // Android application IDs: dot-separated segments, each starting with a letter.
    expect(config.appId).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
  });

  it("keeps a relative base so assets load inside the WebView", () => {
    expect(viteConfig).toMatch(/base:\s*"\.\/"/);
  });

  it("CI workflow builds and uploads a debug APK", () => {
    expect(workflow).toContain("npm run build");
    expect(workflow).toContain("npx cap add android");
    expect(workflow).toContain("assembleDebug");
    expect(workflow).toContain("app-debug.apk");
    expect(workflow).not.toMatch(/\t/);
  });

  it("bundles the status bar plugin so the bar follows the theme", () => {
    // Installed --no-save, so cap sync needs it listed in package.json too.
    expect(workflow).toContain("@capacitor/status-bar@9");
    expect(workflow).toContain(
      'npm pkg set "dependencies.@capacitor/status-bar=',
    );
    const statusBar = (
      config.plugins as Record<string, Record<string, unknown>>
    ).StatusBar;
    // A solid bar on Android 14 and older, coloured by native-bars.ts.
    expect(statusBar?.overlaysWebView).toBe(false);
    expect(statusBar?.backgroundColor).toBe("#f8fafc");
    // The plugin must not become a web dependency.
    expect(packageJson).not.toContain("@capacitor/");
  });

  it("CI workflow builds a signed release APK when the keystore secrets are set", () => {
    expect(workflow).toContain("assembleRelease");
    expect(workflow).toContain("app-release.apk");
    for (const secret of [
      "ANDROID_KEYSTORE_BASE64",
      "ANDROID_KEYSTORE_PASSWORD",
      "ANDROID_KEY_ALIAS",
      "ANDROID_KEY_PASSWORD",
    ]) {
      expect(workflow).toContain(`\${{ secrets.${secret} }}`);
    }
    // Release steps are skipped (not failed) when no keystore is configured.
    expect(workflow).toContain("if: env.ANDROID_KEYSTORE_BASE64 != ''");
    // The keystore is written outside the workspace and removed afterwards.
    expect(workflow).toContain('KEYSTORE="$RUNNER_TEMP/');
    expect(workflow).toMatch(/trap 'rm -f "\$KEYSTORE"' EXIT/);
    // Each APK installs over the last one.
    expect(workflow).toContain("versionCode ${GITHUB_RUN_NUMBER}");
  });

  it("never builds a Play bundle: the TWA is the Play Store app", () => {
    expect(workflow).not.toContain("bundleRelease");
    expect(workflow).not.toMatch(/\.aab\b/);
  });
});

describe("Play Store TWA (Bubblewrap) setup", () => {
  const twa = JSON.parse(twaManifestJson) as {
    packageId: string;
    host: string;
    name: string;
    startUrl: string;
    themeColor: string;
    backgroundColor: string;
    iconUrl: string;
    maskableIconUrl: string;
    appVersionCode: number;
    appVersion: string;
    enableNotifications: boolean;
    minSdkVersion: number;
    signingKey: { path: string; alias: string };
  };
  const links = JSON.parse(assetLinksJson) as {
    relation: string[];
    target: {
      namespace: string;
      package_name: string;
      sha256_cert_fingerprints: string[];
    };
  }[];
  const web = JSON.parse(webManifestJson) as Record<string, string>;
  const pkg = JSON.parse(packageJson) as { version: string };

  it("has its own package ID and a bare https host at the root", () => {
    expect(twa.packageId).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
    // Two apps with one ID would clash on Play (and on a phone).
    expect(twa.packageId).not.toBe(JSON.parse(capacitorConfig).appId);
    expect(twa.host).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
    expect(twa.startUrl).toBe("/");
    expect(twa.enableNotifications).toBe(false);
    expect(twa.minSdkVersion).toBeGreaterThanOrEqual(24);
  });

  it("matches the web manifest", () => {
    expect(twa.name).toBe(web.name);
    expect(twa.themeColor).toBe(web.theme_color);
    expect(twa.backgroundColor).toBe(web.background_color);
    expect(twa.iconUrl).toMatch(/^https:\/\/.+\/icon-512\.png$/);
    expect(twa.maskableIconUrl).toMatch(
      /^https:\/\/.+\/icon-maskable-512\.png$/,
    );
  });

  it("has a version Play accepts, named after package.json", () => {
    expect(Number.isInteger(twa.appVersionCode)).toBe(true);
    expect(twa.appVersionCode).toBeGreaterThanOrEqual(1);
    expect(twa.appVersion).toBe(pkg.version);
  });

  it("assetlinks.json lets the app's package handle the origin's URLs", () => {
    expect(links).toHaveLength(1);
    const [link] = links;
    expect(link!.relation).toEqual([
      "delegate_permission/common.handle_all_urls",
    ]);
    expect(link!.target.namespace).toBe("android_app");
    expect(link!.target.package_name).toBe(twa.packageId);
    for (const fp of link!.target.sha256_cert_fingerprints) {
      expect(fp).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    }
    const fps = link!.target.sha256_cert_fingerprints;
    expect(new Set(fps).size).toBe(fps.length);
  });

  it("assetlinks.json has a fingerprint once the app is on Play", () => {
    // Before the first upload there is no app-signing key to list, so an empty
    // list is fine; any later release without one would show a browser bar.
    if (twa.appVersionCode < FINGERPRINTS_REQUIRED_FROM) return;
    expect(
      links[0]!.target.sha256_cert_fingerprints,
      "Add Play's App integrity snippet: npm run assetlinks -- play.json (README, Play Store step 3)",
    ).not.toEqual([]);
  });

  it("CI workflow builds with a pinned Bubblewrap and keeps the keystore out of the repo", () => {
    expect(twaWorkflow).toMatch(/@bubblewrap\/cli@\d+\.\d+\.\d+/);
    expect(twaWorkflow).toContain("update --skipVersionUpgrade");
    expect(twaWorkflow).toContain("app-release-bundle.aab");
    expect(twaWorkflow).toContain("app-release-signed.apk");
    for (const secret of [
      "TWA_KEYSTORE_BASE64",
      "TWA_KEYSTORE_PASSWORD",
      "TWA_KEY_PASSWORD",
    ]) {
      expect(twaWorkflow).toContain(`\${{ secrets.${secret} }}`);
    }
    // Signed steps are skipped (not failed) when no keystore is configured.
    expect(twaWorkflow).toContain("if: env.TWA_KEYSTORE_BASE64 != ''");
    expect(twaWorkflow).toContain('KEYSTORE="$RUNNER_TEMP/');
    expect(twaWorkflow).toMatch(/trap 'rm -f "\$KEYSTORE"' EXIT/);
    expect(twaWorkflow).not.toMatch(/git (add|commit|push)/);
    expect(twaWorkflow).not.toMatch(/\t/);
  });
});
