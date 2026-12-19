import { CELLS, colOf, type Grid, rowOf, UNITS } from "./board";
import {
  candidatesOf,
  nextPlacement,
  ratePuzzle,
  type StepInfo,
  type Technique,
} from "./rater";

/**
 * Hints: the next cell a player can fill and how to see it, using the rater's
 * techniques. A hint has two levels: the first points at the cell and names
 * the technique, the second also gives the digit and explains why.
 */

export type Hint =
  /** A placed digit that doesn't match the solution. */
  | { kind: "mistake"; cell: number }
  /**
   * A logical step: `before` are the eliminations needed first (the last one
   * is the one to look for), `step` the single that fills `cell`.
   */
  | {
      kind: "step";
      cell: number;
      digit: number;
      step: StepInfo;
      before: StepInfo[];
      /** Candidates (bitmasks) once `before` has been applied. */
      cands: number[];
    }
  /** The rater's techniques are stuck: the cell with the fewest options. */
  | { kind: "guess"; cell: number; digit: number; options: number[] };

export const TECHNIQUE_NAMES: Record<Technique, string> = {
  nakedSingle: "naked single",
  hiddenSingle: "hidden single",
  lockedCandidates: "locked candidates",
  nakedPair: "naked pair",
  hiddenPair: "hidden pair",
  nakedTriple: "naked triple",
  hiddenTriple: "hidden triple",
  xWing: "X-wing",
  yWing: "Y-wing",
  swordfish: "swordfish",
  xyzWing: "XYZ-wing",
  simpleColouring: "simple colouring",
  xChain: "X-chain",
  xyChain: "XY-chain",
  forcingChain: "forcing chain",
};

/**
 * Short explanations of each technique, shown when a technique name in the
 * solve message is tapped.
 */
export const TECHNIQUE_EXPLAINS: Record<Technique, string> = {
  nakedSingle:
    "The only digit left for this cell: every other digit is already ruled out by its row, column or box. Place it.",
  hiddenSingle:
    "A digit that fits in only one cell of a row, column or box. The cell may allow other digits too, but this digit has nowhere else in that unit, so it goes there.",
  lockedCandidates:
    "If every place for a digit in a box lies in one row or column, that digit must be in that line, so it can be removed from the rest of the line outside the box.",
  nakedPair:
    "Two cells in one unit that have the same two candidates. Those two digits must fill those two cells, so neither can go in any other cell of that unit.",
  hiddenPair:
    "Two digits that can only go in the same two cells of a unit. Those cells must hold those digits, so their other candidates can be removed.",
  nakedTriple:
    "Three cells in one unit whose candidates use only three digits between them. Those digits must fill those three cells, so they can go nowhere else in the unit.",
  hiddenTriple:
    "Three digits that can only go in the same three cells of a unit. Those cells must hold those digits, so their other candidates can be removed.",
  xWing:
    "A digit that sits in exactly two cells of each of two rows, in the same two columns. Either way the digit goes, those columns take it in those rows, so it can be removed from the rest of the columns.",
  yWing:
    "A pivot cell with two candidates, A and B, and two wings that each share one of them: {A,C} and {B,C}. Whichever digit the pivot takes, one wing must be C, so C can be removed from any cell that sees both wings.",
  swordfish:
    "An X-wing across three rows: a digit whose places in three rows all fall in the same three columns. Those columns' places for it are then fixed to those rows, so the digit can be removed from the other cells of the columns.",
  xyzWing:
    "A pivot cell with candidates A, B and C, and two wings {A,C} and {B,C} that both see it. Whatever happens, C ends up in one of the three cells, so C can be removed from any cell that sees all three.",
  simpleColouring:
    "For one digit, paired places in a unit are linked so that if one is not the digit, the other is. Colouring each chain in two alternating colours shows that one colour must be wrong somewhere, or that a cell seeing both colours can't take the digit.",
  xChain:
    "A chain of cells for one digit, where each link says that one of its two cells must hold the digit. The links alternate, so whichever way it runs one end holds the digit. Any cell that sees both ends can't have it.",
  xyChain:
    "A chain of cells with two candidates each, where neighbours share one candidate. The chain forces its two ends to share a digit, so that digit can be removed from any cell that sees both ends.",
  forcingChain:
    "Try a digit in one cell and follow the consequences with simple singles. If that leads to a contradiction (a cell with no digits left, or a digit with nowhere to go in a unit), the digit is ruled out there.",
};

/** One piece of the solve message's technique note; `technique` makes it a tap target. */
export type NotePart = { text: string; technique?: Technique };

/**
 * The hardest technique a puzzle needs, for the solve message: "Needed:
 * X-chain." Puzzles beyond the rater (extreme) name the hint-only chains.
 * Takes a puzzle with one solution (a game's givens); returns no parts when
 * there is nothing to solve.
 */
export function techniqueParts(givens: Grid): NotePart[] {
  const rating = ratePuzzle(givens);
  const named = (t: Technique): NotePart => ({
    text: TECHNIQUE_NAMES[t],
    technique: t,
  });
  if (!rating.solved) {
    if (!rating.grid.includes(0)) return [];
    return [
      { text: "Needed: more than an " },
      named("xChain"),
      { text: " (an " },
      named("xyChain"),
      { text: " or " },
      named("forcingChain"),
      { text: ")." },
    ];
  }
  if (rating.hardest === null) return [];
  const name = TECHNIQUE_NAMES[rating.hardest];
  return [
    { text: "Needed: " },
    {
      text: `${name[0]!.toUpperCase()}${name.slice(1)}`,
      technique: rating.hardest,
    },
    { text: "." },
  ];
}

/** The plain text of techniqueParts: "Needed: X-chain." */
export function techniqueNote(givens: Grid): string {
  return techniqueParts(givens)
    .map((part) => part.text)
    .join("");
}

/**
 * The hint for a board, or null if it is full and correct. Wrong digits come
 * first, since logic from a wrong board leads nowhere.
 */
export function findHint(values: Grid, solution: Grid): Hint | null {
  const wrong = values.findIndex((v, i) => v !== 0 && v !== solution[i]);
  if (wrong !== -1) return { kind: "mistake", cell: wrong };
  if (values.every((v) => v !== 0)) return null;
  const next = nextPlacement(values);
  if (next) {
    const { cell, digit } = next.step.place!;
    return {
      kind: "step",
      cell,
      digit,
      step: next.step,
      before: next.before,
      cands: next.cands,
    };
  }
  const cands = candidatesOf(values);
  let cell = -1;
  for (let i = 0; i < CELLS; i++) {
    if (values[i] !== 0) continue;
    if (cell === -1 || count(cands[i]!) < count(cands[cell]!)) cell = i;
  }
  return {
    kind: "guess",
    cell,
    digit: solution[cell]!,
    options: digits(cands[cell]!),
  };
}

/** Cells to highlight: the cell to fill, its unit, and the pattern to spot. */
export function hintCells(hint: Hint): {
  target: number;
  area: number[];
  pattern: number[];
} {
  if (hint.kind !== "step") return { target: hint.cell, area: [], pattern: [] };
  const last = hint.before.at(-1);
  return {
    target: hint.cell,
    area: hint.step.units.flatMap((u) => [...UNITS[u]!]),
    pattern: last ? last.cells : [],
  };
}

/** The forcing chain a step hint depends on, if its last elimination is one. */
function chainOf(hint: Hint): StepInfo | null {
  if (hint.kind !== "step") return null;
  const last = hint.before.at(-1);
  return last?.technique === "forcingChain" && last.chain?.length ? last : null;
}

/**
 * How many presses this hint has: 2, plus one per single in a forcing chain
 * (level 3 on steps through them) so a long chain can be followed.
 */
export function hintLevels(hint: Hint): number {
  return 2 + (chainOf(hint)?.chain?.length ?? 0);
}

/** The cell a hint level looks at: a chain single from level 3, else the target. */
export function hintFocus(hint: Hint, level: number): number {
  const chain = chainOf(hint)?.chain;
  return chain && level >= 3 ? chain[level - 3]!.cell : hint.cell;
}

/** One single of a forcing chain: "Step 2 of 5: ..." */
function chainText(step: StepInfo, n: number): string {
  const chain = step.chain!;
  const link = chain[n]!;
  const tried = `${step.digits[0]} in ${cellName(step.cells[0]!)}`;
  const why =
    link.technique === "hiddenSingle"
      ? `it's the only place left for ${link.digit} in its row, column or box`
      : `it's the only digit left for it`;
  const start = n === 0 ? `With ${tried}, ` : "Then ";
  const text = `Step ${n + 1} of ${chain.length}: ${start}${cellName(link.cell)} must be ${link.digit} (${why}).`;
  return n === chain.length - 1
    ? `${text} Next it breaks: ${explain(step).replace(/^Forcing chain: /, "")}`
    : text;
}

/**
 * What to say: level 1 points the way, level 2 gives the answer. For a hint
 * that needs a forcing chain, later levels walk through the chain's singles.
 */
export function hintText(hint: Hint, level: number): string {
  const chain = chainOf(hint);
  if (chain && level >= 3) {
    return chainText(chain, Math.min(level - 3, chain.chain!.length - 1));
  }
  if (hint.kind === "mistake") {
    return `The highlighted ${cellName(hint.cell)} is wrong.`;
  }
  if (hint.kind === "guess") {
    if (level === 1) {
      return `This one needs more than the techniques I know. The highlighted cell has the fewest options: ${hint.options.join(", ")}.`;
    }
    return `The highlighted cell is ${hint.digit}.`;
  }
  const { step, before, digit } = hint;
  const single = singleText(step);
  const last = before.at(-1);
  if (level === 1) {
    if (!last) return `Look for a ${single}.`;
    const chain = before.slice(-3).map(where);
    chain[chain.length - 1] += " (dashed cells)";
    const more = before.length > 3 ? "a few steps, then " : "";
    return `Look for ${more}${chain.join(", then ")}. That leads to a ${single}.`;
  }
  const why =
    step.technique === "hiddenSingle"
      ? `it's the only place for ${digit} in ${unitName(step.units[0]!)}`
      : `it's the only digit left for that cell`;
  const reveal = `${digit} goes in the highlighted cell: ${why}.`;
  return last ? `${explain(last)} ${capitalize(reveal)}` : capitalize(reveal);
}

function singleText(step: StepInfo): string {
  return step.technique === "hiddenSingle"
    ? `hidden single in ${unitName(step.units[0]!)}`
    : `naked single`;
}

/** "a naked pair in row 3", "an X-wing on 4", "a Y-wing". */
function where(s: StepInfo): string {
  const name = TECHNIQUE_NAMES[s.technique];
  switch (s.technique) {
    case "lockedCandidates":
      return `locked candidates for ${s.digits[0]} in ${unitName(s.units[0]!)}`;
    case "xWing":
      return `an ${name} on ${s.digits[0]}`;
    case "swordfish":
      return `a ${name} on ${s.digits[0]}`;
    case "yWing":
      return `a ${name}`;
    case "xyzWing":
      return `an ${name}`;
    case "simpleColouring":
      return `${name} on ${s.digits[0]}`;
    case "xChain":
      return `an ${name} on ${s.digits[0]}`;
    case "xyChain":
      return `an ${name} on ${s.digits[0]}`;
    case "forcingChain":
      return `a ${name}: try ${s.digits[0]} in ${cellName(s.cells[0]!)}`;
    default:
      return `a ${name} in ${unitName(s.units[0]!)}`;
  }
}

/** Why the elimination step works, in a sentence or two. */
function explain(s: StepInfo): string {
  const ds = list(s.digits);
  switch (s.technique) {
    case "lockedCandidates":
    case "xWing":
    case "swordfish":
      return `In ${unitList(s.units)}, ${ds} can only go in ${unitList(s.covers)}, so no other cell in ${unitList(s.covers)} can be ${ds}.`;
    case "nakedPair":
    case "nakedTriple":
      return `The dashed cells in ${unitName(s.units[0]!)} can only hold ${ds} between them, so ${ds} can't go anywhere else in ${unitName(s.units[0]!)}.`;
    case "hiddenPair":
    case "hiddenTriple":
      return `In ${unitName(s.units[0]!)}, ${ds} only fit in the dashed cells, so those cells can't hold anything else.`;
    case "yWing":
      return `Y-wing: whatever goes in ${cellName(s.cells[0]!)}, one of the other dashed cells is ${ds}, so no cell that sees both of them can be ${ds}.`;
    case "xyzWing":
      return `XYZ-wing: whichever digit goes in ${cellName(s.cells[0]!)}, one of the dashed cells is ${ds}, so no cell that sees all three can be ${ds}.`;
    case "simpleColouring":
      return `Simple colouring: the dashed cells are linked in pairs that are the only two places for ${ds} in a row, column or box. Colour them alternately: one colour is all ${ds}s, the other has none. A cell that sees both colours can't be ${ds}, and a colour with two cells in one row, column or box can't be the ${ds}s.`;
    case "xChain":
      return `X-chain: along the dashed cells, ${ds} alternates between "must be here" and "can't be here", so it is at one end of the chain or the other. No cell that sees both ends can be ${ds}.`;
    case "xyChain":
      return `XY-chain: each dashed cell has two options and sees the next one along the chain, from ${cellName(s.cells[0]!)} to ${cellName(s.cells.at(-1)!)}. If the first isn't ${ds}, each cell forces the next and the last one is ${ds}. So one of those two ends is ${ds}, and no cell that sees both can be ${ds}.`;
    case "forcingChain": {
      const [d, missing] = s.digits;
      const end =
        s.units.length > 0
          ? `no place for ${missing} in ${unitName(s.units[0]!)}`
          : `${cellName(s.cells[1]!)} with no digit at all`;
      return `Forcing chain: if ${cellName(s.cells[0]!)} were ${d}, the singles that follow would leave ${end}. So it can't be ${d}.`;
    }
    default:
      return "";
  }
}

export function unitName(u: number): string {
  const kind = u < 9 ? "row" : u < 18 ? "column" : "box";
  return `${kind} ${(u % 9) + 1}`;
}

/** "rows 2 and 7", "box 3". */
function unitList(units: number[]): string {
  if (units.length === 1) return unitName(units[0]!);
  const kind = units[0]! < 9 ? "rows" : units[0]! < 18 ? "columns" : "boxes";
  return `${kind} ${list(units.map((u) => (u % 9) + 1))}`;
}

function cellName(i: number): string {
  return `cell (row ${rowOf(i) + 1}, column ${colOf(i) + 1})`;
}

function list(items: (string | number)[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function capitalize(s: string): string {
  return s[0]!.toUpperCase() + s.slice(1);
}

function count(mask: number): number {
  let n = 0;
  for (let m = mask; m; m &= m - 1) n++;
  return n;
}

function digits(mask: number): number[] {
  const out: number[] = [];
  for (let d = 1; d <= 9; d++) if (mask & (1 << d)) out.push(d);
  return out;
}
