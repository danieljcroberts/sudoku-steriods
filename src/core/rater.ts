import { CELLS, type Grid, PEERS, UNITS } from "./board";
import type { Difficulty } from "./generator";
import { hasConflicts } from "./validate";

/**
 * Human-style logical solver used to rate puzzles. It applies techniques in
 * order of difficulty, always going back to the easiest one after any
 * progress, so the hardest technique it records is the hardest one a player
 * actually needs. It never guesses.
 */

export type Technique =
  | "nakedSingle"
  | "hiddenSingle"
  | "lockedCandidates"
  | "nakedPair"
  | "hiddenPair"
  | "nakedTriple"
  | "hiddenTriple"
  | "xWing"
  | "yWing"
  | "swordfish";

/** Which difficulty each technique belongs to. */
export const TECHNIQUE_DIFFICULTY: Record<Technique, Difficulty> = {
  nakedSingle: "easy",
  hiddenSingle: "easy",
  lockedCandidates: "medium",
  nakedPair: "medium",
  hiddenPair: "medium",
  nakedTriple: "medium",
  hiddenTriple: "medium",
  xWing: "hard",
  yWing: "hard",
  swordfish: "hard",
};

/**
 * Puzzles that need only singles count as beginner (rather than easy) when
 * they have at least this many givens.
 */
export const BEGINNER_CLUES = 45;

const LEVEL: Record<Difficulty, number> = {
  beginner: 0,
  easy: 0,
  medium: 1,
  hard: 2,
  expert: 3,
};

export interface Rating {
  /** True if the techniques alone filled the whole grid. */
  solved: boolean;
  /** The grid as far as the techniques got. */
  grid: Grid;
  /** How many times each technique made progress. */
  uses: Partial<Record<Technique, number>>;
  /** Hardest technique used, or null if none was needed. */
  hardest: Technique | null;
  /**
   * Difficulty of the hardest technique (beginner/easy/medium/hard); null if
   * the puzzle wasn't solved.
   */
  difficulty: Difficulty | null;
}

const ALL = 0x3fe; // bits 1..9

function popcount(mask: number): number {
  let n = 0;
  for (let m = mask; m; m &= m - 1) n++;
  return n;
}

function lowestDigit(mask: number): number {
  return 31 - Math.clz32(mask & -mask);
}

function combinations<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]): void => {
    if (acc.length === k) {
      out.push([...acc]);
      return;
    }
    for (let i = start; i < items.length; i++) {
      acc.push(items[i]!);
      pick(i + 1, acc);
      acc.pop();
    }
  };
  pick(0, []);
  return out;
}

const PEER_SETS: readonly Set<number>[] = PEERS.map((p) => new Set(p));
const ROWS = UNITS.slice(0, 9);
const COLS = UNITS.slice(9, 18);
const BOXES = UNITS.slice(18, 27);

/** Box/line pairs that share three cells, for locked candidates. */
const INTERSECTIONS: { box: readonly number[]; line: readonly number[] }[] = [];
for (const box of BOXES) {
  for (const line of [...ROWS, ...COLS]) {
    if (line.filter((c) => box.includes(c)).length === 3) {
      INTERSECTIONS.push({ box, line });
    }
  }
}

/** Working state: placed values plus candidate bitmasks (0 for filled cells). */
class Board {
  values: Grid;
  cands: number[];

  constructor(grid: Grid) {
    this.values = [...grid];
    this.cands = grid.map((v, i) => {
      if (v !== 0) return 0;
      let used = 0;
      for (const p of PEERS[i]!) used |= 1 << grid[p]!;
      return ALL & ~used;
    });
  }

  place(i: number, d: number): void {
    this.values[i] = d;
    this.cands[i] = 0;
    for (const p of PEERS[i]!) this.cands[p]! &= ~(1 << d);
  }

  /** Remove `mask` from cell i. Returns true if anything was removed. */
  eliminate(i: number, mask: number): boolean {
    const before = this.cands[i]!;
    if ((before & mask) === 0) return false;
    this.cands[i] = before & ~mask;
    return true;
  }

  /** Cells in `cells` that still have digit d as a candidate. */
  cellsWith(cells: readonly number[], d: number): number[] {
    const bit = 1 << d;
    return cells.filter((c) => (this.cands[c]! & bit) !== 0);
  }

  isStuck(): boolean {
    for (let i = 0; i < CELLS; i++) {
      if (this.values[i] === 0 && this.cands[i] === 0) return true;
    }
    return false;
  }

  isFilled(): boolean {
    return this.values.every((v) => v !== 0);
  }
}

type Step = (b: Board) => boolean;

const nakedSingle: Step = (b) => {
  let progress = false;
  for (let i = 0; i < CELLS; i++) {
    const m = b.cands[i]!;
    if (b.values[i] === 0 && m !== 0 && (m & (m - 1)) === 0) {
      b.place(i, lowestDigit(m));
      progress = true;
    }
  }
  return progress;
};

const hiddenSingle: Step = (b) => {
  for (const unit of UNITS) {
    for (let d = 1; d <= 9; d++) {
      const cells = b.cellsWith(unit, d);
      if (cells.length === 1) {
        b.place(cells[0]!, d);
        return true;
      }
    }
  }
  return false;
};

/** Pointing (box -> line) and claiming (line -> box). */
const lockedCandidates: Step = (b) => {
  for (const { box, line } of INTERSECTIONS) {
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << d;
      const inBox = b.cellsWith(box, d);
      const inLine = b.cellsWith(line, d);
      let progress = false;
      if (inBox.length > 0 && inBox.every((c) => line.includes(c))) {
        for (const c of line)
          if (!box.includes(c)) progress = b.eliminate(c, bit) || progress;
      }
      if (inLine.length > 0 && inLine.every((c) => box.includes(c))) {
        for (const c of box)
          if (!line.includes(c)) progress = b.eliminate(c, bit) || progress;
      }
      if (progress) return true;
    }
  }
  return false;
};

/** n cells in a unit whose candidates together are just n digits. */
function nakedSubset(n: number): Step {
  return (b) => {
    for (const unit of UNITS) {
      const open = unit.filter((c) => {
        const k = popcount(b.cands[c]!);
        return k >= 2 && k <= n;
      });
      for (const group of combinations(open, n)) {
        let mask = 0;
        for (const c of group) mask |= b.cands[c]!;
        if (popcount(mask) !== n) continue;
        let progress = false;
        for (const c of unit) {
          if (!group.includes(c)) progress = b.eliminate(c, mask) || progress;
        }
        if (progress) return true;
      }
    }
    return false;
  };
}

/** n digits in a unit that fit only in the same n cells. */
function hiddenSubset(n: number): Step {
  return (b) => {
    for (const unit of UNITS) {
      const spots = new Map<number, number[]>();
      for (let d = 1; d <= 9; d++) {
        const cells = b.cellsWith(unit, d);
        if (cells.length >= 2 && cells.length <= n) spots.set(d, cells);
      }
      for (const ds of combinations([...spots.keys()], n)) {
        const cells = new Set(ds.flatMap((d) => spots.get(d)!));
        if (cells.size !== n) continue;
        let keep = 0;
        for (const d of ds) keep |= 1 << d;
        let progress = false;
        for (const c of cells)
          progress = b.eliminate(c, ALL & ~keep) || progress;
        if (progress) return true;
      }
    }
    return false;
  };
}

/** X-wing (n = 2) and swordfish (n = 3), on rows and on columns. */
function fish(n: number): Step {
  const search = (
    b: Board,
    bases: readonly (readonly number[])[],
    covers: readonly (readonly number[])[],
  ): boolean => {
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << d;
      // For each base line, the set of cover indexes where d can go.
      const lines: { base: number; spots: number }[] = [];
      bases.forEach((line, k) => {
        let spots = 0;
        line.forEach((c, j) => {
          if (b.cands[c]! & bit) spots |= 1 << j;
        });
        const count = popcount(spots);
        if (count >= 2 && count <= n) lines.push({ base: k, spots });
      });
      for (const group of combinations(lines, n)) {
        let spots = 0;
        for (const l of group) spots |= l.spots;
        if (popcount(spots) !== n) continue;
        const baseSet = new Set(group.map((l) => l.base));
        let progress = false;
        for (let j = 0; j < 9; j++) {
          if (!(spots & (1 << j))) continue;
          covers[j]!.forEach((c, k) => {
            if (!baseSet.has(k)) progress = b.eliminate(c, bit) || progress;
          });
        }
        if (progress) return true;
      }
    }
    return false;
  };
  return (b) => search(b, ROWS, COLS) || search(b, COLS, ROWS);
}

/**
 * Y-wing: a pivot {a,b} sees pincers {a,c} and {b,c}; any cell that sees both
 * pincers can't be c.
 */
const yWing: Step = (b) => {
  for (let pivot = 0; pivot < CELLS; pivot++) {
    const pm = b.cands[pivot]!;
    if (popcount(pm) !== 2) continue;
    const pincers = PEERS[pivot]!.filter((p) => {
      const m = b.cands[p]!;
      return popcount(m) === 2 && popcount(m & pm) === 1;
    });
    for (const [p, q] of combinations(pincers, 2) as [number, number][]) {
      const mp = b.cands[p]!;
      const mq = b.cands[q]!;
      const c = mp & mq & ~pm;
      // The pincers must share c and cover the pivot's two digits between them.
      if (popcount(c) !== 1 || ((mp | mq) & pm) !== pm) continue;
      let progress = false;
      for (const x of PEERS[p]!) {
        if (x !== q && x !== pivot && PEER_SETS[q]!.has(x)) {
          progress = b.eliminate(x, c) || progress;
        }
      }
      if (progress) return true;
    }
  }
  return false;
};

/** Techniques from easiest to hardest. */
const STEPS: [Technique, Step][] = [
  ["hiddenSingle", hiddenSingle],
  ["nakedSingle", nakedSingle],
  ["lockedCandidates", lockedCandidates],
  ["nakedPair", nakedSubset(2)],
  ["hiddenPair", hiddenSubset(2)],
  ["nakedTriple", nakedSubset(3)],
  ["hiddenTriple", hiddenSubset(3)],
  ["xWing", fish(2)],
  ["yWing", yWing],
  ["swordfish", fish(3)],
];

/**
 * Solve with logic only and report which techniques were needed. Pass
 * `maxDifficulty` to stop early once a harder technique would be needed
 * (the result is then unsolved); the generator uses this to save time.
 */
export function ratePuzzle(grid: Grid, maxDifficulty?: Difficulty): Rating {
  const uses: Partial<Record<Technique, number>> = {};
  if (grid.length !== CELLS || hasConflicts(grid)) {
    return {
      solved: false,
      grid: [...grid],
      uses,
      hardest: null,
      difficulty: null,
    };
  }
  const limit = LEVEL[maxDifficulty ?? "expert"];
  const steps = STEPS.filter(([t]) => LEVEL[TECHNIQUE_DIFFICULTY[t]] <= limit);
  const b = new Board(grid);
  let hardest = -1;
  while (!b.isFilled() && !b.isStuck()) {
    const k = steps.findIndex(([, step]) => step(b));
    if (k === -1) break;
    const t = steps[k]![0];
    uses[t] = (uses[t] ?? 0) + 1;
    hardest = Math.max(hardest, k);
  }
  const solved = b.isFilled() && !hasConflicts(b.values);
  const top = hardest === -1 ? null : steps[hardest]![0];
  return {
    solved,
    grid: b.values,
    uses,
    hardest: top,
    difficulty: solved ? singlesLevel(top, grid) : null,
  };
}

function singlesLevel(top: Technique | null, grid: Grid): Difficulty {
  if (top && TECHNIQUE_DIFFICULTY[top] !== "easy") {
    return TECHNIQUE_DIFFICULTY[top];
  }
  const clues = grid.filter((v) => v !== 0).length;
  return clues >= BEGINNER_CLUES ? "beginner" : "easy";
}

/**
 * Difficulty of a puzzle known to have exactly one solution: the rater's
 * verdict, or "expert" when it needs more than the rater's techniques.
 */
export function rateDifficulty(grid: Grid): Difficulty {
  return ratePuzzle(grid).difficulty ?? "expert";
}
