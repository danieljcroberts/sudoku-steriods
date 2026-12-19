import type { Plugin } from "vite";
import { buildServiceWorker } from "./sw.ts";

/** Files in public/ that are copied into the build and should be precached. */
export const PUBLIC_ASSETS = [
  "manifest.webmanifest",
  "icon.svg",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "apple-touch-icon.png",
  "privacy.html",
];

/**
 * Emits sw.js next to index.html in production builds, precaching every file
 * in the bundle plus PUBLIC_ASSETS. No dependency on vite-plugin-pwa/workbox.
 */
export function serviceWorkerPlugin(): Plugin {
  return {
    name: "sudoku-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const files = [...Object.keys(bundle), ...PUBLIC_ASSETS];
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: buildServiceWorker(files),
      });
    },
  };
}
