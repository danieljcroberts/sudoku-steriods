import "./ui/style.css";
import { mountApp } from "./ui/app";
import { registerServiceWorker } from "./pwa/register";

const root = document.getElementById("app");
const app = root
  ? mountApp(root, {
      storage: window.localStorage,
      url: window.location.href,
      replaceUrl: (url) => window.history.replaceState(null, "", url),
      clipboard: navigator.clipboard,
      reload: () => window.location.reload(),
    })
  : null;

// Offline support. Only in production builds: in dev a service worker would
// serve stale files and fight hot reload.
if (import.meta.env.PROD) {
  window.addEventListener("load", () =>
    registerServiceWorker(navigator, {
      onUpdate: () => app?.showUpdate(),
      doc: document,
    }),
  );
}
