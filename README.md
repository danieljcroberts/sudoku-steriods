# sudoku-steriods

A basic Sudoku game, built as a TypeScript web app that will later be wrapped as an Android app.

Features: puzzles with exactly one solution at seven difficulty levels (beginner to fiendish, rated by the techniques they need), tap, number-pad or keyboard input,
pencil notes, undo/redo, a play timer, highlighting of the selected row/column/box, matching digits and conflicts,
a "check" for mistakes, sharing a puzzle by link (or playing a pasted 81-character puzzle, or a
`?seed=123&d=hard` link), and auto-save of the current game (including notes and time).
It is an installable PWA and works offline after the first visit.

## Run

```sh
npm ci
npm run dev      # http://localhost:5173
./test.sh        # type check, format check, tests, build
npm run build    # static site in dist/
```

Keyboard: 1-9 to enter, Backspace/Delete/0 to erase, arrow keys to move, N to toggle notes mode,
U or Ctrl/Cmd+Z to undo, R, Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z to redo.

## Deploy

`dist/` is a static site. [.github/workflows/pages.yml](.github/workflows/pages.yml) runs
`./test.sh` on every push to `main` and publishes `dist/` to GitHub Pages:
https://danieljcroberts.github.io/sudoku-steriods/

Android: [.github/workflows/android.yml](.github/workflows/android.yml) wraps the build with
Capacitor and builds a debug APK on every push to `main`. Download it from Actions → Android build
→ Artifacts. It is for sideloading and testing only: the Play Store app is the TWA (below). The
Capacitor build has its own application ID (`io.github.danieljcroberts.sudokusteriods.capacitor`,
shown as "Sudoku (Capacitor)"), so both can be installed side by side, and it builds no AAB, so
there is no Capacitor bundle to upload to Play by mistake.

### Release signing (Capacitor APK)

When these repository secrets are set (Settings → Secrets and variables → Actions), the same
workflow also builds a signed `app-release.apk` (to sideload), in the `sudoku-steriods-release`
artifact. Without them only the debug APK is built.

| Secret                      | Value                                               |
| --------------------------- | --------------------------------------------------- |
| `ANDROID_KEYSTORE_BASE64`   | the keystore file, base64: `base64 -w0 release.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password                               |
| `ANDROID_KEY_ALIAS`         | the key alias (e.g. `upload`)                       |
| `ANDROID_KEY_PASSWORD`      | the key password                                    |

Create the keystore once, on your own machine, and keep a backup outside GitHub (with Play App
Signing it is the _upload_ key, which Google can reset if it is lost):

```sh
keytool -genkeypair -v -keystore release.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

Each build's `versionCode` is the workflow run number (always rising, so each APK installs over
the last) and its `versionName` is `version` in `package.json`. Bump it with `npm run release -- patch|minor|major` (see Play
Store step 4).

### Play Store (TWA)

[.github/workflows/twa.yml](.github/workflows/twa.yml) also wraps the site as a Trusted Web
Activity with [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap): a small Android app
that opens `https://sudoku-steriods.pages.dev/` full screen, with no browser bar. This is the app
for Google Play (package `io.github.danieljcroberts.sudokusteriods`; the Capacitor build uses a
different ID and builds no AAB, so only this workflow's bundle can go to Play).

1. **Origin.** The app must be served at the root of its host, because Android only looks for
   `https://<host>/.well-known/assetlinks.json`. GitHub Pages serves it under `/sudoku-steriods/`,
   so it is deployed to Cloudflare Pages too: Workers & Pages → Create → Pages → connect this repo,
   project name `sudoku-steriods`, build command `npm ci && npm run build`, output `dist`. If the
   name is taken, put the host you get into `host` in [twa-manifest.json](twa-manifest.json)
   before the first release (it can't change after publishing).
2. **Upload key.** Create it once on your own machine and keep a backup outside GitHub:
   `keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000`
   (you may reuse the Capacitor `release.jks` if its alias is `upload`). Add the secrets:

   | Secret                  | Value                                              |
   | ----------------------- | -------------------------------------------------- |
   | `TWA_KEYSTORE_BASE64`   | the keystore file, base64: `base64 -w0 upload.jks` |
   | `TWA_KEYSTORE_PASSWORD` | the keystore password                              |
   | `TWA_KEY_PASSWORD`      | the key password                                   |

   Then each push to `main` uploads `app-release-bundle.aab` (for Play) and
   `app-release-signed.apk` (to sideload) in the `sudoku-steriods-twa` artifact. Without the
   secrets the workflow only checks that the project builds, unsigned.

3. **Fingerprints.** `sha256_cert_fingerprints` in
   [public/.well-known/assetlinks.json](public/.well-known/assetlinks.json) must list the app's
   SHA-256 fingerprints (`AA:BB:...`, public values). After the first upload, Play Console → Test
   and release → App integrity → App signing shows a ready-made "Digital Asset Links JSON"
   snippet: save it to a file (or copy it) and run `npm run assetlinks -- play.json` (or
   `pbpaste | npm run assetlinks`). It checks the package name and adds the fingerprints, keeping
   any already there. Add the upload key's too (to test sideloaded builds):
   `npm run assetlinks -- AA:BB:...` with the value from
   `keytool -list -v -keystore upload.jks -alias upload`. Until the app-signing key is listed, the
   Play app shows a browser bar, so once `appVersionCode` passes the first upload (the next
   `npm run release`), `npm run release` refuses while the list is empty (before any file is
   changed), and `./test.sh` fails too.
4. **Version.** Before each Play upload, run `npm run release -- patch` (or `minor`, `major`, or
   an exact `1.2.0`). It sets `version` in `package.json` (and the lockfile) and `appVersion` in
   `twa-manifest.json` to the new name, and adds 1 to `appVersionCode` (Play needs a higher one
   for every upload). Then run `./test.sh`, commit (`Release 1.2.0`), tag `v1.2.0` if you like,
   and push: the next TWA/Android builds carry the new version name.

Check: `curl https://sudoku-steriods.pages.dev/.well-known/assetlinks.json`, Google's
[Statement List tester](https://developers.google.com/digital-asset-links/tools/generator), or on
a phone with the app installed: `adb shell pm get-app-links io.github.danieljcroberts.sudokusteriods`.

**Privacy policy.** Play Console → App content → Privacy policy:
`https://sudoku-steriods.pages.dev/privacy.html` (the page is `public/privacy.html`).

See [CLAUDE.md](CLAUDE.md) for the code layout and conventions.
