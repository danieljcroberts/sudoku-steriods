# sudoku-steriods

A basic Sudoku game, built as a TypeScript web app that will later be wrapped as an Android app.

Features: puzzles with exactly one solution at three difficulty levels, tap, number-pad or keyboard input,
conflict highlighting, a "check" for mistakes, and auto-save of the current game.

## Run

```sh
npm ci
npm run dev      # http://localhost:5173
./test.sh        # type check, format check, tests, build
npm run build    # static site in dist/
```

Keyboard: 1-9 to enter, Backspace/Delete/0 to erase, arrow keys to move.

See [CLAUDE.md](CLAUDE.md) for the code layout and conventions.
