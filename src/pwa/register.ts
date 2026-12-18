/** The parts of `navigator` we need, so tests can pass a fake. */
export interface ServiceWorkerHost {
  serviceWorker?: {
    register(url: string, options?: RegistrationOptions): Promise<unknown>;
  };
}

/**
 * Registers ./sw.js (relative, so it works under any sub-path). Returns false
 * when service workers aren't supported. Registration errors are logged, never
 * thrown: the game must work without offline support.
 */
export function registerServiceWorker(
  nav: ServiceWorkerHost,
  url = "./sw.js",
): boolean {
  if (!nav.serviceWorker) return false;
  nav.serviceWorker.register(url, { scope: "./" }).catch((err: unknown) => {
    console.warn("Service worker registration failed", err);
  });
  return true;
}
