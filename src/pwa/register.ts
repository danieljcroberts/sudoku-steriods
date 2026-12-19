/** The parts of a ServiceWorkerRegistration we need. */
export interface RegistrationLike {
  update(): Promise<unknown>;
}

/** The parts of `navigator.serviceWorker` we need, so tests can pass a fake. */
export interface ServiceWorkerContainerLike {
  register(url: string, options?: RegistrationOptions): Promise<unknown>;
  /** The worker controlling this page, or null on the very first visit. */
  controller?: unknown;
  addEventListener?(type: "controllerchange", listener: () => void): void;
}

/** The parts of `navigator` we need, so tests can pass a fake. */
export interface ServiceWorkerHost {
  serviceWorker?: ServiceWorkerContainerLike;
}

/** How often an open page asks the server whether there is a new version. */
export const UPDATE_CHECK_MS = 60 * 60 * 1000;

export interface RegisterOptions {
  url?: string;
  /**
   * Called (once) when a new version of the app has taken over this page,
   * which keeps running the old code until it is reloaded.
   */
  onUpdate?: () => void;
  /** Where to listen for "the page became visible again" (default: none). */
  doc?: Pick<Document, "addEventListener"> & { hidden: boolean };
  /** Timer used for the periodic update check (default: setInterval). */
  every?: (fn: () => void, ms: number) => unknown;
}

/**
 * Registers ./sw.js (relative, so it works under any sub-path). Returns false
 * when service workers aren't supported. Registration errors are logged, never
 * thrown: the game must work without offline support.
 *
 * The service worker activates new versions at once (skipWaiting + claim), so
 * a page left open switches to a new worker while still running old code.
 * That switch fires `controllerchange`; when the page already had a worker
 * (so this isn't the first install) it calls `onUpdate`. To notice deploys in
 * a page that stays open for a long time, it also checks for a new sw.js every
 * hour and whenever the page becomes visible again.
 */
export function registerServiceWorker(
  nav: ServiceWorkerHost,
  options: RegisterOptions = {},
): boolean {
  const sw = nav.serviceWorker;
  if (!sw) return false;
  const hadController = Boolean(sw.controller);
  let notified = false;
  sw.addEventListener?.("controllerchange", () => {
    if (!hadController || notified) return;
    notified = true;
    options.onUpdate?.();
  });
  sw.register(options.url ?? "./sw.js", { scope: "./" })
    .then((reg) => {
      const registration = reg as RegistrationLike | undefined;
      if (!registration || typeof registration.update !== "function") return;
      const check = () => {
        registration.update().catch(() => {
          // Offline or the server is down: try again next time.
        });
      };
      const every = options.every ?? ((fn, ms) => setInterval(fn, ms));
      every(check, UPDATE_CHECK_MS);
      options.doc?.addEventListener("visibilitychange", () => {
        if (!options.doc?.hidden) check();
      });
    })
    .catch((err: unknown) => {
      console.warn("Service worker registration failed", err);
    });
  return true;
}
