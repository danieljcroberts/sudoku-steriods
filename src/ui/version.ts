// The app's version from package.json, injected at build time by Vite
// (`define` in vite.config.ts). Shown in the footer so a phone or the cached
// PWA can be matched to a build.
declare const __APP_VERSION__: string;

export const APP_VERSION: string = __APP_VERSION__;
