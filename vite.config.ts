/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { serviceWorkerPlugin } from "./src/pwa/plugin.ts";

export default defineConfig({
  // Relative base so the build works from any sub-path (e.g. GitHub Pages
  // project sites) and inside a Capacitor WebView.
  base: "./",
  plugins: [serviceWorkerPlugin()],
  test: {
    include: [
      "src/**/*.test.ts",
      "server/**/*.test.ts",
      "scripts/**/*.test.ts",
    ],
    // The factory runner is a small shared box (4 cores, often heavily
    // loaded). One worker per test file (17+) starves each of CPU, so even a
    // trivial synchronous test can exceed the 5s default wall-clock timeout.
    // Cap the workers, and allow for time spent waiting on the scheduler.
    maxWorkers: 2,
    testTimeout: 30_000,
    // Vitest turns CSS into "" by default, even with ?raw. theme.test.ts reads
    // style.css (via ?raw, so the type check needs no @types/node).
    css: { include: [/style\.css/] },
  },
});
