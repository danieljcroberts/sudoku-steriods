/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { serviceWorkerPlugin } from "./src/pwa/plugin.ts";

export default defineConfig({
  // Relative base so the build works from any sub-path (e.g. GitHub Pages
  // project sites) and inside a Capacitor WebView.
  base: "./",
  plugins: [serviceWorkerPlugin()],
  test: {
    include: ["src/**/*.test.ts"],
  },
});
