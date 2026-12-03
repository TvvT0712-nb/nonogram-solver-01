// Tests for line-branching search (solver.ts): enumerate a line's consistent
// placements and branch on the line with the fewest of them. TDD: these
// tests are written before the implementation exists.
// Run: node --test tests/test-line-branch.mjs   (from the entry root)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  UNKNOWN, FILLED, EMPTY,
  linePlacements, bestLine, solvePuzzle, parsePuzzle, verifyGrid,
} from '../solver.ts';
import { generate } from '/home/hatch/workspace/makefun/nonogram-solver-01-run-20261202-kit/program/generator/subject/generate.mjs';

const U = UNKNOWN, F = FILLED, E = EMPTY;

function lineOf(arr) { return Int8Array.from(arr); }
function asRows(ps) { return ps.map((p) => [...p].map((c) => (c === F ? '#' : '.')).join('')); }

test('linePlacements: [3] on length 5, all unknown -> 3 placements', () => {
  const r = linePlacements(lineOf([U, U, U, U, U]), [3], 100);
  assert.equal(r.total, 3);
  assert.equal(r.truncated, false);
  assert.deepEqual(asRows(r.placements), ['###..', '.###.', '..###']);
});

test('linePlacements: known filled narrows placements', () => {
  // clue [3], length 5, cell 1 filled -> only 11100 and 01110.
  const r = linePlacements(lineOf([U, F, U, U, U]), [3], 100);
  assert.equal(r.total, 2);
  assert.deepEqual(asRows(r.placements), ['###..', '.###.']);
});

test('linePlacements: known empties at both ends force the middle', () => {
  const r = linePlacements(lineOf([E, U, U, U, U, E]), [2], 100);
  assert.equal(r.total, 3);
  assert.deepEqual(asRows(r.placements), ['.##...', '..##..', '...##.']);
});

test('linePlacements: contradiction -> 0 placements', () => {
  const r = linePlacements(lineOf([F, E]), [2], 100);
  assert.equal(r.total, 0);
  assert.equal(r.truncated, false);
});

test('linePlacements: empty clue -> one all-empty placement', () => {
  const r = linePlacements(lineOf([U, U, U]), [], 100);
  assert.equal(r.total, 1);
  assert.deepEqual(asRows(r.placements), ['...']);
});

test('linePlacements: cap stops early and reports truncated', () => {
  // [1,1,1] on length 7 has C(5,3)=10 placements.
  const r = linePlacements(lineOf([U, U, U, U, U, U, U]), [1, 1, 1], 4);
  assert.equal(r.total, 4);
  assert.equal(r.truncated, true);
  assert.equal(r.placements.length, 4);
});

test('linePlacements: placements respect known cells exactly', () => {
  // [2,2] on length 7, cell 0 filled and cell 6 empty.
  const r = linePlacements(lineOf([F, U, U, U, U, U, E]), [2, 2], 100);
  for (const p of r.placements) {
    assert.equal(p[0], F);
    assert.equal(p[6], E);
  }
  assert.ok(r.total > 0);
});

test('bestLine: checkerboard 4x4 picks a line with 3 placements', () => {
  const puzzle = {
    width: 4, height: 4,
    rows: [[1, 1], [1, 1], [1, 1], [1, 1]],
    cols: [[1, 1], [1, 1], [1, 1], [1, 1]],
  };
  const grid = new Int8Array(16);
  const b = bestLine(puzzle, grid);
  assert.equal(b.count, 3);
  assert.equal(b.placements.length, 3);
});

test('bestLine: a forced line wins over open lines', () => {
  // Row 0 is [3] on length 4 with cell 0 filled -> 1 placement; other
  // lines are wide open. bestLine must pick row 0.
  const puzzle = {
    width: 4, height: 4,
    rows: [[3], [1, 1], [1, 1], [1, 1]],
    cols: [[1, 1], [1, 1], [1, 1], [1, 1]],
  };
  const grid = new Int8Array(16);
  grid[0] = F;
  const b = bestLine(puzzle, grid);
  assert.equal(b.isRow, true);
  assert.equal(b.index, 0);
  assert.equal(b.count, 1);
});

test('bestLine: contradiction line reports count 0', () => {
  // Row 0 needs [3] but its last cell is EMPTY (middle cell still unknown),
  // so the row has 0 consistent placements.
  const puzzle = {
    width: 3, height: 3,
    rows: [[3], [1], [1]],
    cols: [[1], [1], [1]],
  };
  const grid = new Int8Array(9);
  grid[0] = F; grid[2] = E;
  const b = bestLine(puzzle, grid);
  assert.equal(b.count, 0);
});

test('bestLine: column lines are exactly the puzzle height after a taller puzzle', () => {
  // Regression: the column scratch buffer is grown on demand; after a
  // taller puzzle it is longer than a shorter puzzle's height, and the
  // column line must be sliced to exactly H cells.
  const tall = { width: 2, height: 4, rows: [[1], [1], [1], [1]], cols: [[1], [1]] };
  bestLine(tall, new Int8Array(8));
  const short = { width: 3, height: 2, rows: [[1], [1]], cols: [[1], [1], [1]] };
  const b = bestLine(short, new Int8Array(6));
  assert.equal(b.isRow, false);
  assert.equal(b.count, 2); // 2-cell column, clue [1] -> 2 placements
});

test('solver: large puzzles fail fast at the 5k cap (60-70 tier conceded)', { timeout: 120000 }, () => {
  // Round 2 verdict: no method in this entry solves the 60-70 tier, so
  // main.ts caps them at 5k work. Pin that behaviour: each large puzzle
  // returns a grid of the right size quickly instead of burning budget.
  const kit = '/home/hatch/workspace/makefun/nonogram-solver-01-run-20261202-kit';
  for (let i = 7; i <= 10; i++) {
    const id = 'i' + String(i).padStart(3, '0');
    const text = readFileSync(join(kit, 'practice/input', id, 'puzzle.txt'), 'utf8');
    const p = parsePuzzle(text);
    const t0 = Date.now();
    const r = solvePuzzle(p, 5000);
    assert.equal(r.grid.length, p.width * p.height, `${id} grid wrong size`);
    assert.ok(r.work <= 5000, `${id} work ${r.work} over cap`);
    assert.ok(Date.now() - t0 < 15000, `${id} took too long to fail fast`);
  }
});

test('solver: hard 40-50 puzzle fails fast after probing stalls', { timeout: 120000 }, () => {
  // Fresh 45x49 (seed 15839, index 5) where probing resolves ~24/2194
  // cells: the hardness gate caps the search at +20k work instead of
  // burning the full 250k budget unsolved.
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const next = mulberry32(15839);
  const rng = {
    float: () => next(),
    chance: (p) => next() < p,
    int: (a, b) => a + Math.floor(next() * (b - a + 1)),
  };
  let files;
  for (let k = 0; k <= 5; k++) ({ files } = generate(rng, k));
  const p = parsePuzzle(files['puzzle.txt']);
  assert.equal(p.width, 45);
  assert.equal(p.height, 49);
  const r = solvePuzzle(p, 250000);
  assert.equal(r.status, 'unsolved');
  assert.ok(r.work <= 40000, `work ${r.work} should fail fast, not burn 250k`);
});
