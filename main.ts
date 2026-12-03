// Entry point for make.fun's nonogram-solver-01.
// Reads every /input/<id>/puzzle.txt, solves each puzzle, writes
// /output/<id>/solution.txt ('#' filled, '.' empty, one line per row).
// Pure local computation, standard library only, no clock reads: all work
// is budgeted by line solves (a global budget shared across the set plus
// a per-puzzle cap), so two runs write identical bytes and the whole set
// always finishes well inside the 60 s wall budget.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FILLED, parsePuzzle, solvePuzzle } from './solver.ts';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Total work (line solves) the whole set may spend. The small and medium
// puzzles need ~84k to solve; the large puzzles do not solve for any
// from-scratch exact search in this budget (see REVISION-LOG round 2), so
// they get a small cap and fail fast instead of eating the set's wall
// budget. At ~12k line solves/s this is ~10 s of work, leaving wide
// headroom under the 60 s budget even on a slower sandbox.
const GLOBAL_WORK_BUDGET = 120000;

// Per-puzzle cap (line solves) by size. The small and medium puzzles solve
// far below these caps; the caps only stop a pathological puzzle from
// eating the set's budget. The largest puzzles are hard for any
// from-scratch exact search (random dense grids: line solving settles
// almost nothing and probing resolves ~1 cell a pass), so they get a
// small cap and the set banks the puzzles it can solve.
function workBudgetFor(width, height) {
  const side = Math.max(width, height);
  if (side <= 30) return 150000;
  if (side <= 50) return 250000;
  return 5000;
}

function gridText(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) row += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

function main() {
  let remaining = GLOBAL_WORK_BUDGET;
  for (const id of readdirSync(INPUT_DIR).sort()) {
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    try {
      const puzzle = parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'));
      // A malformed puzzle (bad dimensions) must not crash the run or
      // allocate a giant grid: answer it with a placeholder and move on.
      // Legitimate puzzles are at most 70 on a side.
      const sane = Number.isInteger(puzzle.width) && Number.isInteger(puzzle.height)
        && puzzle.width > 0 && puzzle.height > 0
        && puzzle.width <= 1000 && puzzle.height <= 1000
        && puzzle.width * puzzle.height <= 100000;
      if (!sane) {
        writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), '.\n');
        continue;
      }
      const budget = Math.min(workBudgetFor(puzzle.width, puzzle.height), remaining);
      const { grid, work } = solvePuzzle(puzzle, Math.max(budget, 0));
      remaining -= work;
      writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), gridText(puzzle, grid));
    } catch {
      // One bad instance must never forfeit the other nine: write a
      // placeholder answer and keep going.
      writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), '.\n');
    }
  }
}

main();
