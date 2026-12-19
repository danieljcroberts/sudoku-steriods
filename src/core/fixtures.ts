import { parseGrid } from "./board";
import type { GameState } from "./game";

// Well-known puzzles used by the tests.
export const EASY_PUZZLE =
  "53..7....6..195....98....6.8...6...34..8.3..17...2...6.6....28....419..5....8..79";
export const EASY_SOLUTION =
  "534678912672195348198342567859761423426853791713924856961537284287419635345286179";

// Arto Inkala's "world's hardest sudoku" — forces deep backtracking.
export const HARD_PUZZLE =
  "8..........36......7..9.2...5...7.......457.....1...3...1....68..85...1..9....4..";
export const HARD_SOLUTION =
  "812753649943682175675491283154237896369845721287169534521974368438526917796318452";

/**
 * Generated expert puzzles whose hardest required technique is the one named
 * (each used once). Format: "puzzle solution".
 */
export const EXPERT_NEEDS = {
  xyzWing:
    "..5..9...47..65...3.9...8.25....317.......4..7......35....1..28...52......1.34... 125389764478265913369471852582643179913752486746198235634917528897526341251834697",
  simpleColouring:
    "85.27...........9.12.........8...15...1..7...2765....9...43.5......5..61.6...9..4 859274613647315892123968745498623157531897426276541389912436578384752961765189234",
  xChain:
    ".83..5...4..89....2..3..6.....2....6..9.3...1...1..27..........1......29..4.5.3.. 783625194456891732291374685317248956629537841548169273972413568135786429864952317",
} as const;

/**
 * Generated extreme puzzles (beyond the rater) that hints walk through with
 * the hint-only technique named, without guessing. Format: "puzzle solution".
 */
export const EXTREME_NEEDS = {
  xyChain:
    "27....6..6..2148.............51.82.....6...4.3...5.1...1......586..7..21......38. 271895634639214857584763912795148263128637549346952178412386795863579421957421386",
  forcingChain:
    ".......7.594.........6...82.374..........1..6.8..9..4..............13..984.97..23 268139574594728631173654982937465218452381796681297345319542867726813459845976123",
} as const;

/** A game on EASY_PUZZLE with no moves made. */
export function knownGame(): GameState {
  const givens = parseGrid(EASY_PUZZLE);
  return {
    givens,
    values: [...givens],
    solution: parseGrid(EASY_SOLUTION),
    difficulty: "easy",
    seed: 0,
    notes: new Array<number>(81).fill(0),
    elapsed: 0,
  };
}
