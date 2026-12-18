import { CELLS, type Grid, PEERS } from "./board";
import { hasConflicts } from "./validate";

const ALL = 0x3fe; // bits 1..9 set

function candidates(grid: Grid, i: number): number {
  let used = 0;
  for (const p of PEERS[i]!) used |= 1 << grid[p]!;
  return ALL & ~used;
}

function digits(mask: number): number[] {
  const out: number[] = [];
  for (let d = 1; d <= 9; d++) if (mask & (1 << d)) out.push(d);
  return out;
}

/**
 * Depth-first search picking the empty cell with the fewest candidates.
 * Calls onSolution for each solution found; stops when it returns true.
 */
function search(
  grid: Grid,
  onSolution: (g: Grid) => boolean,
  order?: (ds: number[]) => number[],
): boolean {
  let best = -1;
  let bestMask = 0;
  let bestCount = 10;
  for (let i = 0; i < CELLS; i++) {
    if (grid[i] !== 0) continue;
    const mask = candidates(grid, i);
    const count = digits(mask).length;
    if (count === 0) return false;
    if (count < bestCount) {
      best = i;
      bestMask = mask;
      bestCount = count;
      if (count === 1) break;
    }
  }
  if (best === -1) return onSolution(grid);
  const ds = order ? order(digits(bestMask)) : digits(bestMask);
  for (const d of ds) {
    grid[best] = d;
    if (search(grid, onSolution, order)) {
      grid[best] = 0;
      return true;
    }
  }
  grid[best] = 0;
  return false;
}

/**
 * Solve a puzzle. Returns the first solution found, or null if the grid has
 * conflicting givens or no solution. Does not modify the input.
 * Pass `order` to randomise the digit order (used by the generator).
 */
export function solve(
  grid: Grid,
  order?: (ds: number[]) => number[],
): Grid | null {
  if (grid.length !== CELLS || hasConflicts(grid)) return null;
  let result: Grid | null = null;
  search(
    [...grid],
    (g) => {
      result = [...g];
      return true;
    },
    order,
  );
  return result;
}

/**
 * Count solutions, stopping early at `limit` (default 2, which is all you
 * need to check uniqueness). Returns 0 for grids with conflicting givens.
 */
export function countSolutions(grid: Grid, limit = 2): number {
  if (grid.length !== CELLS || hasConflicts(grid)) return 0;
  let count = 0;
  search([...grid], () => ++count >= limit);
  return count;
}

export function hasUniqueSolution(grid: Grid): boolean {
  return countSolutions(grid, 2) === 1;
}
