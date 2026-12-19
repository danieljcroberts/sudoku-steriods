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
});
