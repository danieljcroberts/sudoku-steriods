import { describe, expect, it } from "vitest";
import capacitorConfig from "../capacitor.config.json?raw";
import workflow from "../.github/workflows/android.yml?raw";
import viteConfig from "../vite.config.ts?raw";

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

  it("CI workflow builds a signed release AAB when the keystore secrets are set", () => {
    expect(workflow).toContain("bundleRelease");
    expect(workflow).toContain("app-release.aab");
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
    // Every upload needs a higher versionCode.
    expect(workflow).toContain("versionCode ${GITHUB_RUN_NUMBER}");
  });
});
