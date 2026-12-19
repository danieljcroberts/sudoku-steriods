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
  | "swordfish"
  | "xyzWing"
  | "simpleColouring"
  | "xChain"
  | "xyChain"
  | "forcingChain";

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
  xyzWing: "expert",
  simpleColouring: "expert",
  xChain: "expert",
  // Chains (CHAIN_STEPS): ratePuzzle leaves these out; rateWithChains (and so
  // rateDifficulty) uses them to split puzzles beyond the core techniques.
  xyChain: "extreme",
  forcingChain: "fiendish",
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
  extreme: 4,
  fiendish: 5,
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
   * Difficulty of the hardest technique (beginner..expert, or extreme and
   * fiendish from rateWithChains); null if the puzzle wasn't solved.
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
  /**
   * The cells that make the pattern (for singles: the cell filled), sorted,
   * except for wings, which list the pivot first, forcing chains, which list
   * the tried cell first, and XY-chains, which are in chain order.
   */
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
  /**
   * Forcing chains only: the singles that follow the tried digit, in order,
   * up to the dead end (hints step through them).
   */
  chain?: { cell: number; digit: number; technique: Technique }[];
}

/** Working state: placed values plus candidate bitmasks (0 for filled cells). */
class Board {
  values: Grid;
  cands: number[];
  /** Set to record what each step found in `found` (off when just rating). */
  record = false;
  found: StepInfo | null = null;
  /**
   * Fewest cells a locked candidate may have. The rater never meets a lone
   * cell here (hidden singles go first), but `eliminatedCandidatesOf` places
   * nothing, so it sets 2 to keep singles for the player to find.
   */
  minLocked = 1;

  constructor(grid: Grid) {
    this.values = [...grid];
    this.cands = grid.map((v, i) => {
      if (v !== 0) return 0;
      let used = 0;
      for (const p of PEERS[i]!) used |= 1 << grid[p]!;
      return ALL & ~used;
    });
  }

  /** When set, every placement is appended here (forcing chains). */
  log: { cell: number; digit: number; technique: Technique }[] | null = null;

  place(i: number, d: number): void {
    const m = this.cands[i]!;
    this.log?.push({
      cell: i,
      digit: d,
      technique: (m & (m - 1)) === 0 ? "nakedSingle" : "hiddenSingle",
    });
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
      if (inBox.length >= b.minLocked && inBox.every((c) => line.includes(c))) {
        for (const c of line)
          if (!box.includes(c)) progress = b.eliminate(c, bit) || progress;
        if (progress)
          b.note(() => pattern("lockedCandidates", inBox, [d], [box], [line]));
      }
      if (
        inLine.length >= b.minLocked &&
        inLine.every((c) => box.includes(c))
      ) {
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
        b.note(() => ({
          ...pattern("yWing", [], digitsOf(c), [], []),
          cells: [pivot, p, q], // pivot first (hint texts name it)
        }));
        return true;
      }
    }
  }
  return false;
};

/**
 * XYZ-wing: a pivot {a,b,c} sees pincers {a,c} and {b,c}; any cell that sees
 * all three can't be c.
 */
const xyzWing: Step = (b) => {
  for (let pivot = 0; pivot < CELLS; pivot++) {
    const pm = b.cands[pivot]!;
    if (popcount(pm) !== 3) continue;
    const pincers = PEERS[pivot]!.filter((p) => {
      const m = b.cands[p]!;
      return popcount(m) === 2 && (m & pm) === m;
    });
    for (const [p, q] of combinations(pincers, 2) as [number, number][]) {
      const mp = b.cands[p]!;
      const mq = b.cands[q]!;
      const c = mp & mq;
      if (popcount(c) !== 1 || (mp | mq) !== pm) continue;
      let progress = false;
      for (const x of PEERS[pivot]!) {
        if (x !== p && x !== q && PEER_SETS[p]!.has(x) && PEER_SETS[q]!.has(x))
          progress = b.eliminate(x, c) || progress;
      }
      if (progress) {
        b.note(() => ({
          ...pattern("xyzWing", [], digitsOf(c), [], []),
          cells: [pivot, p, q], // pivot first (hint texts name it)
        }));
        return true;
      }
    }
  }
  return false;
};

/** Pairs of cells that are the only two places for digit d in some unit. */
function strongLinks(b: Board, d: number): Map<number, number[]> {
  const links = new Map<number, number[]>();
  for (const unit of UNITS) {
    const cells = b.cellsWith(unit, d);
    if (cells.length !== 2) continue;
    const [x, y] = cells as [number, number];
    for (const [from, to] of [
      [x, y],
      [y, x],
    ] as const) {
      const list = links.get(from) ?? [];
      if (!list.includes(to)) list.push(to);
      links.set(from, list);
    }
  }
  return links;
}

/**
 * Simple colouring: on one digit, cells linked by strong links (the only two
 * places in a unit) alternate between "is d" and "isn't d", so give them two
 * colours. If two cells of one colour see each other, that colour is false
 * (wrap); a cell that sees both colours can't be d (trap).
 */
const simpleColouring: Step = (b) => {
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << d;
    const links = strongLinks(b, d);
    const seen = new Set<number>();
    for (const start of links.keys()) {
      if (seen.has(start)) continue;
      // Two-colour the cluster from start.
      const colour = new Map<number, 0 | 1>([[start, 0]]);
      const queue = [start];
      seen.add(start);
      while (queue.length) {
        const c = queue.shift()!;
        for (const n of links.get(c)!) {
          if (colour.has(n)) continue;
          colour.set(n, colour.get(c) === 0 ? 1 : 0);
          seen.add(n);
          queue.push(n);
        }
      }
      if (colour.size < 4) continue; // smaller clusters are simpler patterns
      const cluster = [...colour.keys()];
      const sides = [0, 1].map((k) =>
        cluster.filter((c) => colour.get(c) === k),
      );
      // Wrap: two cells of one colour in a unit.
      for (const side of sides) {
        const clash = side.some((x) => side.some((y) => PEER_SETS[x]!.has(y)));
        if (!clash) continue;
        for (const c of side) b.eliminate(c, bit);
        b.note(() => pattern("simpleColouring", cluster, [d], [], []));
        return true;
      }
      // Trap: an uncoloured cell that sees both colours.
      let progress = false;
      for (let x = 0; x < CELLS; x++) {
        if (!(b.cands[x]! & bit) || colour.has(x)) continue;
        const peers = PEER_SETS[x]!;
        if (sides.every((side) => side.some((c) => peers.has(c))))
          progress = b.eliminate(x, bit) || progress;
      }
      if (progress) {
        b.note(() => pattern("simpleColouring", cluster, [d], [], []));
        return true;
      }
    }
  }
  return false;
};

/**
 * X-chain: on one digit, a chain from cell s to cell e that alternates strong
 * links (one of the two must be d) and weak links (both can't be d), starting
 * and ending with a strong link. If s isn't d then e is, so a cell that sees
 * both s and e can't be d.
 */
const xChain: Step = (b) => {
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << d;
    const links = strongLinks(b, d);
    const withD: number[] = [];
    for (let c = 0; c < CELLS; c++) if (b.cands[c]! & bit) withD.push(c);
    for (const s of links.keys()) {
      // Breadth-first over (cell, on): "on" cells are d if s isn't.
      const parent = new Map<number, number>(); // key = cell * 2 + on
      const queue = [s * 2];
      parent.set(s * 2, -1);
      while (queue.length) {
        const key = queue.shift()!;
        const c = key >> 1;
        const on = key & 1;
        const next = on
          ? withD.filter((n) => PEER_SETS[c]!.has(n)) // weak: on -> off
          : (links.get(c) ?? []); // strong: off -> on
        for (const n of next) {
          const nk = n * 2 + (on ^ 1);
          if (parent.has(nk)) continue;
          parent.set(nk, key);
          queue.push(nk);
          if (on || n === s) continue;
          // n is on: s or n is d, so cells seeing both aren't.
          let progress = false;
          for (const x of withD) {
            if (
              x !== s &&
              x !== n &&
              PEER_SETS[s]!.has(x) &&
              PEER_SETS[n]!.has(x)
            )
              progress = b.eliminate(x, bit) || progress;
          }
          if (progress) {
            b.note(() => {
              const chain: number[] = [];
              for (let k = nk; k !== -1; k = parent.get(k)!) chain.push(k >> 1);
              return pattern("xChain", [...new Set(chain)], [d], [], []);
            });
            return true;
          }
        }
      }
    }
  }
  return false;
};

/**
 * XY-chain: a chain of cells with two candidates each, every cell seeing the
 * next and sharing one digit with it. If the first cell isn't z, its other
 * digit is forced, which forces the next cell, and so on until the last cell
 * is z. So one end is z, and a cell that sees both ends can't be z.
 */
const xyChain: Step = (b) => {
  const pairs: number[] = [];
  for (let c = 0; c < CELLS; c++)
    if (popcount(b.cands[c]!) === 2) pairs.push(c);
  for (const s of pairs) {
    for (const z of digitsOf(b.cands[s]!)) {
      const bit = 1 << z;
      // Breadth-first over (cell, digit that cell must be if s isn't z).
      const parent = new Map<number, number>(); // key = cell * 10 + digit
      const first = s * 10 + lowestDigit(b.cands[s]! & ~bit);
      parent.set(first, -1);
      const queue = [first];
      while (queue.length) {
        const key = queue.shift()!;
        const c = Math.floor(key / 10);
        const on = key % 10;
        for (const n of pairs) {
          if (n === s || !PEER_SETS[c]!.has(n)) continue;
          const m = b.cands[n]!;
          if (!(m & (1 << on))) continue;
          const next = lowestDigit(m & ~(1 << on));
          const nk = n * 10 + next;
          if (parent.has(nk) || onPath(parent, key, n)) continue;
          parent.set(nk, key);
          queue.push(nk);
          if (next !== z) continue;
          // s or n is z, so cells seeing both aren't.
          let progress = false;
          for (const x of PEERS[s]!) {
            if (x !== n && PEER_SETS[n]!.has(x))
              progress = b.eliminate(x, bit) || progress;
          }
          if (progress) {
            b.note(() => {
              const chain: number[] = [];
              for (let k = nk; k !== -1; k = parent.get(k)!)
                chain.push(Math.floor(k / 10));
              return {
                ...pattern("xyChain", [], [z], [], []),
                cells: chain.reverse(), // in chain order (hint texts name the ends)
              };
            });
            return true;
          }
        }
      }
    }
  }
  return false;
};

/** Whether cell n is already on the XY-chain path that ends at `key`. */
function onPath(parent: Map<number, number>, key: number, n: number): boolean {
  for (let k = key; k !== -1; k = parent.get(k)!) {
    if (Math.floor(k / 10) === n) return true;
  }
  return false;
}

/**
 * Forcing chain (by contradiction): try a candidate and fill in only the
 * singles that follow. If that leaves a cell with no digit, or a digit with no
 * place in a row, column or box, the candidate is wrong. Cells with the fewest
 * candidates are tried first. The pattern is the tried cell and the cell that
 * ran out of digits; or the tried cell alone, with the unit (`units`) and the
 * digit (second in `digits`) that ran out of places.
 */
const forcingChain: Step = (b) => {
  const open: number[] = [];
  for (let c = 0; c < CELLS; c++) if (b.cands[c]) open.push(c);
  open.sort((x, y) => popcount(b.cands[x]!) - popcount(b.cands[y]!) || x - y);
  for (const c of open) {
    for (const d of digitsOf(b.cands[c]!)) {
      const dead = deadEndAfter(b, c, d);
      if (!dead) continue;
      b.eliminate(c, 1 << d);
      b.note(() => ({
        ...pattern(
          "forcingChain",
          [],
          dead.unit === undefined ? [d] : [d, dead.digit!],
          dead.unit === undefined ? [] : [dead.unit],
          [],
        ),
        // The tried cell first (hint texts name it).
        cells: dead.cell === undefined ? [c] : [c, dead.cell],
        chain: dead.chain,
      }));
      return true;
    }
  }
  return false;
};

/**
 * Place d in cell c on a copy of the board and apply singles until nothing
 * changes. Returns where it broke down: a cell with no candidates left, or a
 * unit (with the digit) where a digit has no place; null if it didn't.
 */
function deadEndAfter(
  b: Board,
  c: number,
  d: number,
): {
  cell?: number;
  unit?: number;
  digit?: number;
  chain: { cell: number; digit: number; technique: Technique }[];
} | null {
  const t = new Board(b.values);
  t.cands = [...b.cands];
  t.place(c, d);
  const chain: { cell: number; digit: number; technique: Technique }[] = [];
  t.log = chain;
  for (;;) {
    for (let i = 0; i < CELLS; i++) {
      if (t.values[i] === 0 && t.cands[i] === 0) return { cell: i, chain };
    }
    for (let u = 0; u < UNITS.length; u++) {
      let placed = 0;
      let possible = 0;
      for (const x of UNITS[u]!) {
        placed |= 1 << t.values[x]!;
        possible |= t.cands[x]!;
      }
      const missing = ALL & ~placed & ~possible;
      if (missing) return { unit: u, digit: lowestDigit(missing), chain };
    }
    if (!nakedSingle(t) && !hiddenSingle(t)) return null;
  }
}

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
  ["xyzWing", xyzWing],
  ["simpleColouring", simpleColouring],
  ["xChain", xChain],
];

/**
 * The chains after the core techniques: rateWithChains (and so rateDifficulty)
 * and hints use them, ratePuzzle doesn't. An XY-chain makes a puzzle extreme,
 * a forcing chain fiendish.
 */
const CHAIN_STEPS: [Technique, Step][] = [
  ["xyChain", xyChain],
  ["forcingChain", forcingChain],
];

/** What hints may use: the rater's techniques, then the chains. */
const HINT_STEPS: [Technique, Step][] = [...STEPS, ...CHAIN_STEPS];

/**
 * Apply `steps` (easiest first, back to the easiest after any progress) until
 * the grid is full or none helps. Counts uses; returns the hardest index used.
 */
function runSteps(
  b: Board,
  steps: [Technique, Step][],
  uses: Partial<Record<Technique, number>>,
): number {
  let hardest = -1;
  while (!b.isFilled() && !b.isStuck()) {
    const k = steps.findIndex(([, step]) => step(b));
    if (k === -1) break;
    const t = steps[k]![0];
    uses[t] = (uses[t] ?? 0) + 1;
    hardest = Math.max(hardest, k);
  }
  return hardest;
}

function invalidRating(grid: Grid): Rating {
  return {
    solved: false,
    grid: [...grid],
    uses: {},
    hardest: null,
    difficulty: null,
  };
}

function finish(
  b: Board,
  grid: Grid,
  uses: Partial<Record<Technique, number>>,
  top: Technique | null,
): Rating {
  const solved = b.isFilled() && !hasConflicts(b.values);
  return {
    solved,
    grid: b.values,
    uses,
    hardest: top,
    difficulty: solved ? singlesLevel(top, grid) : null,
  };
}

/**
 * Solve with logic only and report which techniques were needed. Pass
 * `maxDifficulty` to stop early once a harder technique would be needed
 * (the result is then unsolved); the generator uses this to save time.
 * Leaves out the chains, so puzzles that need them come back unsolved.
 */
export function ratePuzzle(grid: Grid, maxDifficulty?: Difficulty): Rating {
  if (grid.length !== CELLS || hasConflicts(grid)) return invalidRating(grid);
  const limit = LEVEL[maxDifficulty ?? "expert"];
  const steps = STEPS.filter(([t]) => LEVEL[TECHNIQUE_DIFFICULTY[t]] <= limit);
  const b = new Board(grid);
  const uses: Partial<Record<Technique, number>> = {};
  const hardest = runSteps(b, steps, uses);
  return finish(b, grid, uses, hardest === -1 ? null : steps[hardest]![0]);
}

/**
 * Like ratePuzzle, but where the core techniques get stuck it carries on
 * with the chains (XY-chain, then forcing chain), so puzzles beyond the
 * core rate as extreme or fiendish. Still unsolved (difficulty null) when
 * even forcing chains get stuck. Ratings up to expert are the same.
 */
export function rateWithChains(grid: Grid): Rating {
  if (grid.length !== CELLS || hasConflicts(grid)) return invalidRating(grid);
  const b = new Board(grid);
  const uses: Partial<Record<Technique, number>> = {};
  const core = runSteps(b, STEPS, uses);
  let top = core === -1 ? null : STEPS[core]![0];
  if (!b.isFilled() && !b.isStuck()) {
    const k = runSteps(b, HINT_STEPS, uses);
    if (k >= STEPS.length) top = HINT_STEPS[k]![0];
  }
  return finish(b, grid, uses, top);
}

function singlesLevel(top: Technique | null, grid: Grid): Difficulty {
  if (top && TECHNIQUE_DIFFICULTY[top] !== "easy") {
    return TECHNIQUE_DIFFICULTY[top];
  }
  const clues = grid.filter((v) => v !== 0).length;
  return clues >= BEGINNER_CLUES ? "beginner" : "easy";
}

/**
 * Difficulty of a puzzle known to have exactly one solution: beginner..expert
 * by the core techniques, extreme when XY-chains are enough, fiendish when
 * it needs forcing chains or more than any technique here.
 */
export function rateDifficulty(grid: Grid): Difficulty {
  return rateWithChains(grid).difficulty ?? "fiendish";
}

/** The next cell a player can fill by logic, and the steps that lead to it. */
export interface NextPlacement {
  /** The single (naked or hidden) that fills the cell. */
  step: StepInfo & { place: { cell: number; digit: number } };
  /** Eliminations the rater needed first, in order (empty for plain singles). */
  before: StepInfo[];
  /** Candidate bitmasks after those eliminations (0 for filled cells). */
  cands: number[];
}

/**
 * Walk the rater's steps (plus the chains, HINT_STEPS) from
 * `grid` until one fills a cell. Returns null if the grid is invalid, full,
 * or the techniques get stuck before filling one.
 */
export function nextPlacement(grid: Grid): NextPlacement | null {
  if (grid.length !== CELLS || hasConflicts(grid)) return null;
  const b = new Board(grid);
  b.record = true;
  const before: StepInfo[] = [];
  while (!b.isFilled() && !b.isStuck()) {
    if (!HINT_STEPS.some(([, step]) => step(b))) return null;
    const found = b.take();
    if (!found) return null;
    if (found.place) {
      return {
        step: found as NextPlacement["step"],
        before,
        cands: [...b.cands],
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

/** Elimination-only techniques offered by "Fill with eliminations". */
const FILL_ELIMINATIONS: Step[] = STEPS.filter(
  ([t]) => TECHNIQUE_DIFFICULTY[t] === "medium",
).map(([, step]) => step);

/**
 * Candidates of each empty cell of `grid` after the medium eliminations
 * (locked candidates, naked/hidden pairs and triples) have been applied as
 * often as they help, without placing any digits (0 for filled cells).
 */
export function eliminatedCandidatesOf(grid: Grid): number[] {
  const b = new Board(grid);
  b.minLocked = 2;
  while (!b.isStuck() && FILL_ELIMINATIONS.some((step) => step(b))) {
    // keep going until no elimination applies
  }
  return b.cands;
}
