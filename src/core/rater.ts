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

/**
 * What one step of a technique found, for hints (see core/hint.ts). Units are
 * indexes into UNITS: 0-8 rows, 9-17 columns, 18-26 boxes.
 */
export interface StepInfo {
  technique: Technique;
  /** The cells that make the pattern (for singles: the cell filled). */
  cells: number[];
  /** The digits the pattern is about. */
  digits: number[];
  /** Where the pattern lives (e.g. the row of a hidden single or naked pair). */
  units: number[];
  /**
   * For locked candidates and fish: the units the digit is confined to, so it
   * can't go anywhere else in them.
   */
  covers: number[];
  /** Singles only: the digit placed. */
  place?: { cell: number; digit: number };
}

/** Working state: placed values plus candidate bitmasks (0 for filled cells). */
class Board {
  values: Grid;
  cands: number[];
  /** Set to record what each step found in `found` (off when just rating). */
  record = false;
  found: StepInfo | null = null;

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

  /** Remember what a step found (only when recording, first find wins). */
  note(info: () => StepInfo): void {
    if (this.record && !this.found) this.found = info();
  }

  /** What the last step found (when recording), clearing it. */
  take(): StepInfo | null {
    const found = this.found;
    this.found = null;
    return found;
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
      const d = lowestDigit(m);
      b.note(() => single("nakedSingle", i, d, []));
      b.place(i, d);
      progress = true;
    }
  }
  return progress;
};

const hiddenSingle: Step = (b) => {
  for (let u = 0; u < UNITS.length; u++) {
    for (let d = 1; d <= 9; d++) {
      const cells = b.cellsWith(UNITS[u]!, d);
      if (cells.length === 1) {
        b.note(() => single("hiddenSingle", cells[0]!, d, [u]));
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
        if (progress)
          b.note(() => pattern("lockedCandidates", inBox, [d], [box], [line]));
      }
      if (inLine.length > 0 && inLine.every((c) => box.includes(c))) {
        for (const c of box)
          if (!line.includes(c)) progress = b.eliminate(c, bit) || progress;
        if (progress)
          b.note(() => pattern("lockedCandidates", inLine, [d], [line], [box]));
      }
      if (progress) return true;
    }
  }
  return false;
};

/** n cells in a unit whose candidates together are just n digits. */
function nakedSubset(technique: Technique, n: number): Step {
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
        if (progress) {
          b.note(() => pattern(technique, group, digitsOf(mask), [unit], []));
          return true;
        }
      }
    }
    return false;
  };
}

/** n digits in a unit that fit only in the same n cells. */
function hiddenSubset(technique: Technique, n: number): Step {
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
        if (progress) {
          b.note(() => pattern(technique, [...cells], ds, [unit], []));
          return true;
        }
      }
    }
    return false;
  };
}

/** X-wing (n = 2) and swordfish (n = 3), on rows and on columns. */
function fish(technique: Technique, n: number): Step {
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
        if (progress) {
          b.note(() => {
            const used = [...baseSet].sort((x, y) => x - y);
            const cols = [...Array(9).keys()].filter((j) => spots & (1 << j));
            return pattern(
              technique,
              used.flatMap((k) => b.cellsWith(bases[k]!, d)),
              [d],
              used.map((k) => unitIndex(bases[k]!)),
              cols.map((j) => unitIndex(covers[j]!)),
            );
          });
          return true;
        }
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
      if (progress) {
        b.note(() => pattern("yWing", [pivot, p, q], digitsOf(c), [], []));
        return true;
      }
    }
  }
  return false;
};

function digitsOf(mask: number): number[] {
  const out: number[] = [];
  for (let d = 1; d <= 9; d++) if (mask & (1 << d)) out.push(d);
  return out;
}

function unitIndex(unit: readonly number[]): number {
  return UNITS.indexOf(unit);
}

function single(
  technique: Technique,
  cell: number,
  digit: number,
  units: number[],
): StepInfo {
  return {
    technique,
    cells: [cell],
    digits: [digit],
    units,
    covers: [],
    place: { cell, digit },
  };
}

function pattern(
  technique: Technique,
  cells: number[],
  digits: number[],
  units: (number | readonly number[])[],
  covers: (number | readonly number[])[],
): StepInfo {
  const idx = (u: number | readonly number[]) =>
    typeof u === "number" ? u : unitIndex(u);
  return {
    technique,
    cells: [...cells].sort((x, y) => x - y),
    digits,
    units: units.map(idx),
    covers: covers.map(idx),
  };
}

/** Techniques from easiest to hardest. */
const STEPS: [Technique, Step][] = [
  ["hiddenSingle", hiddenSingle],
  ["nakedSingle", nakedSingle],
  ["lockedCandidates", lockedCandidates],
  ["nakedPair", nakedSubset("nakedPair", 2)],
  ["hiddenPair", hiddenSubset("hiddenPair", 2)],
  ["nakedTriple", nakedSubset("nakedTriple", 3)],
  ["hiddenTriple", hiddenSubset("hiddenTriple", 3)],
  ["xWing", fish("xWing", 2)],
  ["yWing", yWing],
  ["swordfish", fish("swordfish", 3)],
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

/** The next cell a player can fill by logic, and the steps that lead to it. */
export interface NextPlacement {
  /** The single (naked or hidden) that fills the cell. */
  step: StepInfo & { place: { cell: number; digit: number } };
  /** Eliminations the rater needed first, in order (empty for plain singles). */
  before: StepInfo[];
}

/**
 * Walk the rater's steps from `grid` until one fills a cell. Returns null if
 * the grid is invalid, full, or the techniques get stuck before filling one.
 */
export function nextPlacement(grid: Grid): NextPlacement | null {
  if (grid.length !== CELLS || hasConflicts(grid)) return null;
  const b = new Board(grid);
  b.record = true;
  const before: StepInfo[] = [];
  while (!b.isFilled() && !b.isStuck()) {
    if (!STEPS.some(([, step]) => step(b))) return null;
    const found = b.take();
    if (!found) return null;
    if (found.place) {
      return {
        step: found as NextPlacement["step"],
        before,
      };
    }
    before.push(found);
  }
  return null;
}

/** Candidate digits of each empty cell of `grid` (0 for filled cells). */
export function candidatesOf(grid: Grid): number[] {
  return new Board(grid).cands;
}
