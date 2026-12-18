/**
 * Grid model. A grid is a flat array of 81 numbers in row-major order;
 * 0 means empty, 1-9 are digits. Index i is row Math.floor(i / 9), column i % 9.
 */
export type Grid = number[];

export const SIZE = 9;
export const CELLS = 81;

export function emptyGrid(): Grid {
  return new Array<number>(CELLS).fill(0);
}

export function rowOf(i: number): number {
  return Math.floor(i / SIZE);
}

export function colOf(i: number): number {
  return i % SIZE;
}

export function boxOf(i: number): number {
  return Math.floor(rowOf(i) / 3) * 3 + Math.floor(colOf(i) / 3);
}

function buildUnits(): number[][] {
  const units: number[][] = [];
  for (let r = 0; r < SIZE; r++)
    units.push(range(SIZE).map((c) => r * SIZE + c));
  for (let c = 0; c < SIZE; c++)
    units.push(range(SIZE).map((r) => r * SIZE + c));
  for (let b = 0; b < SIZE; b++) {
    const r0 = Math.floor(b / 3) * 3;
    const c0 = (b % 3) * 3;
    units.push(
      range(SIZE).map((k) => (r0 + Math.floor(k / 3)) * SIZE + c0 + (k % 3)),
    );
  }
  return units;
}

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

/** All 27 units: 9 rows, then 9 columns, then 9 boxes. */
export const UNITS: readonly (readonly number[])[] = buildUnits();

/** PEERS[i] = the 20 other cells sharing a row, column or box with i. */
export const PEERS: readonly (readonly number[])[] = range(CELLS).map((i) => {
  const set = new Set<number>();
  for (const unit of UNITS) {
    if (unit.includes(i)) for (const j of unit) if (j !== i) set.add(j);
  }
  return [...set].sort((a, b) => a - b);
});

/**
 * Parse an 81-character string. Digits 1-9 are values; '0' and '.' are empty.
 * Whitespace is ignored so multi-line puzzles can be pasted. Throws on bad input.
 */
export function parseGrid(text: string): Grid {
  const chars = text.replace(/\s+/g, "");
  if (chars.length !== CELLS) {
    throw new Error(`Expected ${CELLS} cells, got ${chars.length}`);
  }
  return [...chars].map((ch, i) => {
    if (ch === "." || ch === "0") return 0;
    if (ch >= "1" && ch <= "9") return Number(ch);
    throw new Error(`Invalid character '${ch}' at cell ${i}`);
  });
}

/** Serialize to the 81-character form, using '.' for empty cells. */
export function serializeGrid(grid: Grid): string {
  return grid.map((v) => (v === 0 ? "." : String(v))).join("");
}

export function isValidGridShape(value: unknown): value is Grid {
  return (
    Array.isArray(value) &&
    value.length === CELLS &&
    value.every((v) => Number.isInteger(v) && v >= 0 && v <= 9)
  );
}
