/// <reference types="vitest/config" />
import { defineConfig } from "vite";

export default defineConfig({
  // Relative base so the build works from any sub-path (e.g. GitHub Pages
  // project sites) and inside a Capacitor WebView.
  base: "./",
  test: {
    include: ["src/**/*.test.ts"],
  },
});
