# sudoku-steriods

A basic Sudoku game, built as a TypeScript web app that will later be wrapped as an Android app.

Features: puzzles with exactly one solution at six difficulty levels (beginner to extreme, rated by the techniques they need), tap, number-pad or keyboard input,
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
→ Artifacts.

### Release signing (Play Store)

When these repository secrets are set (Settings → Secrets and variables → Actions), the same
workflow also builds a signed `app-release.aab` (upload this to Google Play) and `app-release.apk`,
in the `sudoku-steriods-release` artifact. Without them only the debug APK is built.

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

Each build's `versionCode` is the workflow run number (always rising, as Play requires) and its
`versionName` is `version` in `package.json`.

See [CLAUDE.md](CLAUDE.md) for the code layout and conventions.
