import "./ui/style.css";
import { mountApp } from "./ui/app";
import {
  type NativeHost,
  isNativeApp,
  registerServiceWorker,
} from "./pwa/register";
import { type GenerateFn, workerGenerator } from "./ui/generate";
import { type NativeBarsHost, nativeStatusBar } from "./ui/native-bars";

/** Puzzles are made in a Web Worker so the page never freezes on a hard one. */
function createGenerator(): GenerateFn | undefined {
  if (typeof Worker === "undefined") return undefined;
  try {
    const worker = new Worker(
      new URL("./ui/generator.worker.ts", import.meta.url),
      { type: "module" },
    );
    return workerGenerator(worker);
  } catch {
    return undefined;
  }
}

const root = document.getElementById("app");
const app = root
  ? mountApp(root, {
      storage: window.localStorage,
      url: window.location.href,
      replaceUrl: (url) => window.history.replaceState(null, "", url),
      clipboard: navigator.clipboard,
      // The native share sheet (Android, iOS, some desktops); Copy otherwise.
      share:
        typeof navigator.share === "function"
          ? (data) => navigator.share(data)
          : undefined,
      reload: () => window.location.reload(),
      // Reloading only fetches a new version for the web copy, not the APK.
      reloadUpdates: !isNativeApp(window as NativeHost),
      generate: createGenerator(),
      // Inside the Android app only: theme-color metas don't reach its bar.
      statusBar: nativeStatusBar(window as NativeBarsHost),
    })
  : null;

// Offline support. Only in production builds: in dev a service worker would
// serve stale files and fight hot reload.
if (import.meta.env.PROD) {
  window.addEventListener("load", () =>
    registerServiceWorker(navigator, {
      onUpdate: () => app?.showUpdate(),
      doc: document,
      win: window as NativeHost,
      caches: "caches" in window ? window.caches : undefined,
    }),
  );
}
