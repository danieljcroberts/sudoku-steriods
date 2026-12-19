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
Capacitor and builds a debug APK on every push to `main`. Download it from Actions → Android debug
APK → Artifacts.

See [CLAUDE.md](CLAUDE.md) for the code layout and conventions.
