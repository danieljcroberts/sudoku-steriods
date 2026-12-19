import { CACHE_PREFIX } from "./sw";

/** The parts of `window.caches` (CacheStorage) we need, so tests can pass a fake. */
export interface CacheStorageLike {
  keys(): Promise<ReadonlyArray<string>>;
  delete(name: string): Promise<boolean>;
}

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
  /** Workers registered earlier (used to remove them inside the native app). */
  getRegistrations?(): Promise<
    ReadonlyArray<{ unregister(): Promise<unknown> }>
  >;
}

/** The parts of `window` that reveal the Capacitor (Android) shell. */
export interface NativeHost {
  Capacitor?: { isNativePlatform?: () => boolean };
}

/**
 * True inside the Capacitor app (the APK), where the files are bundled
 * locally. Capacitor's native bridge defines `window.Capacitor`; the web build
 * never loads `@capacitor/core`, so it is absent in a normal browser.
 */
export function isNativeApp(win: NativeHost | undefined): boolean {
  const cap = win?.Capacitor;
  if (!cap) return false;
  return typeof cap.isNativePlatform === "function"
    ? cap.isNativePlatform()
    : true;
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
  /** The window, checked for Capacitor (default: none, i.e. a browser). */
  win?: NativeHost;
  /** Cache Storage, cleared of the old worker's caches inside the native app. */
  caches?: CacheStorageLike;
}

/**
 * Deletes the Cache Storage entries our service worker created (names starting
 * with CACHE_PREFIX), leaving anything else alone. Never throws.
 */
export async function deleteOldCaches(
  caches: CacheStorageLike | undefined,
): Promise<string[]> {
  if (!caches) return [];
  try {
    const names = (await caches.keys()).filter((k) =>
      k.startsWith(CACHE_PREFIX),
    );
    await Promise.all(names.map((k) => caches.delete(k)));
    return names;
  } catch {
    // Not allowed or already gone: the app works either way.
    return [];
  }
}

/**
 * Registers ./sw.js (relative, so it works under any sub-path). Returns false
 * when service workers aren't supported, or inside the Capacitor app: there
 * the files are already bundled in the APK, and a second cache could serve
 * stale assets after an app update. Any worker an older APK registered is
 * unregistered there and its leftover caches are deleted to free the space.
 * Registration errors are logged, never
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
  if (isNativeApp(options.win)) {
    // Caches can outlive their worker, so clear them even without one.
    void deleteOldCaches(options.caches);
    if (!sw) return false;
    sw.getRegistrations?.()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {
        // Nothing to clean up, or not allowed: the app works either way.
      });
    return false;
  }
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
