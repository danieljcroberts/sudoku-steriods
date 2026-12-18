import { CELLS, type Grid, UNITS } from "./board";

/** Indices of filled cells whose value repeats within a row, column or box. */
export function findConflicts(grid: Grid): Set<number> {
  const conflicts = new Set<number>();
  for (const unit of UNITS) {
    const seen = new Map<number, number[]>();
    for (const i of unit) {
      const v = grid[i] ?? 0;
      if (v === 0) continue;
      const list = seen.get(v);
      if (list) list.push(i);
      else seen.set(v, [i]);
    }
    for (const list of seen.values()) {
      if (list.length > 1) for (const i of list) conflicts.add(i);
    }
  }
  return conflicts;
}

export function hasConflicts(grid: Grid): boolean {
  return findConflicts(grid).size > 0;
}

export function isFilled(grid: Grid): boolean {
  return grid.length === CELLS && grid.every((v) => v !== 0);
}

/** A grid is solved when every cell is filled and no unit repeats a digit. */
export function isSolved(grid: Grid): boolean {
  return isFilled(grid) && !hasConflicts(grid);
}
