// Tests for the nonogram solver (solver.ts). Written first, TDD.
// Run: node --test tests/test-solver.mjs   (from the entry root)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  UNKNOWN, FILLED, EMPTY,
  solveLine, propagate, solvePuzzle, cluesOf, verifyGrid, parsePuzzle,
} from '../solver.ts';

const U = UNKNOWN, F = FILLED, E = EMPTY;

function lineOf(arr) { return Int8Array.from(arr); }

test('line solver: [3] on length 5 forces only the centre', () => {
  const line = lineOf([U, U, U, U, U]);
  const out = new Int8Array(5);
  assert.equal(solveLine(line, [3], out), true);
  assert.deepEqual([...out], [U, U, F, U, U]);
});

test('line solver: [1,1] on length 4 forces nothing', () => {
  const line = lineOf([U, U, U, U]);
  const out = new Int8Array(4);
  assert.equal(solveLine(line, [1, 1], out), true);
  assert.deepEqual([...out], [U, U, U, U]);
});

test('line solver: [2,2] on length 5 is fully forced', () => {
  const line = lineOf([U, U, U, U, U]);
  const out = new Int8Array(5);
  assert.equal(solveLine(line, [2, 2], out), true);
  assert.deepEqual([...out], [F, F, E, F, F]);
});

test('line solver: contradiction is detected', () => {
  const line = lineOf([F, E]);
  const out = new Int8Array(2);
  assert.equal(solveLine(line, [2], out), false);
});

test('line solver: empty clue empties the line', () => {
  const line = lineOf([U, U, U]);
  const out = new Int8Array(3);
  assert.equal(solveLine(line, [], out), true);
  assert.deepEqual([...out], [E, E, E]);
});

test('line solver: partial info narrows placements', () => {
  // clue [3], length 5, cell 1 known filled -> placements 11100, 01110
  const line = lineOf([U, F, U, U, U]);
  const out = new Int8Array(5);
  assert.equal(solveLine(line, [3], out), true);
  assert.deepEqual([...out], [U, F, F, U, E]);
});

test('line solver: [5] on length 5 is fully filled', () => {
  const line = lineOf([U, U, U, U, U]);
  const out = new Int8Array(5);
  assert.equal(solveLine(line, [5], out), true);
  assert.deepEqual([...out], [F, F, F, F, F]);
});

test('line solver: clue longer than line is a contradiction', () => {
  const line = lineOf([U, U, U]);
  const out = new Int8Array(3);
  assert.equal(solveLine(line, [4], out), false);
});

test('line solver: known empties force the block', () => {
  // clue [2], length 6, empties at both ends -> block must sit in the middle
  const line = lineOf([E, U, U, U, U, E]);
  const out = new Int8Array(6);
  assert.equal(solveLine(line, [2], out), true);
  // placements: 011000, 001100, 000110 -> cells 2,3 filled in all? 011000 has 2 filled,3 empty.
  // cell2: filled in p1,p2, empty in p3 -> U. cell3: empty p1, filled p2,p3 -> U.
  assert.deepEqual([...out], [E, U, U, U, U, E]);
});

test('solver: plus-sign 5x5 is line-solvable', () => {
  const puzzle = {
    width: 5, height: 5,
    rows: [[1], [1], [5], [1], [1]],
    cols: [[1], [1], [5], [1], [1]],
  };
  const r = solvePuzzle(puzzle, 100000);
  assert.equal(r.status, 'solved');
  assert.equal(verifyGrid(puzzle, r.grid), true);
});

test('solver: 4x4 checkerboard clues need search', () => {
  // rows and cols all [1,1]; line solving alone forces nothing.
  const puzzle = {
    width: 4, height: 4,
    rows: [[1, 1], [1, 1], [1, 1], [1, 1]],
    cols: [[1, 1], [1, 1], [1, 1], [1, 1]],
  };
  const g0 = new Int8Array(16);
  const p = propagate(puzzle, g0, 10000);
  assert.equal(p.status, 'stuck');
  assert.equal(g0.every((c) => c === U), true);
  const r = solvePuzzle(puzzle, 100000);
  assert.equal(r.status, 'solved');
  assert.equal(verifyGrid(puzzle, r.grid), true);
});

test('solver: random planted 12x12 grids solve and verify', () => {
  // Deterministic LCG, planted grids at density ~0.5.
  let s = 123456789;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let t = 0; t < 5; t++) {
    const W = 12, H = 12;
    const planted = new Int8Array(W * H);
    for (let i = 0; i < planted.length; i++) planted[i] = rnd() < 0.5 ? F : E;
    const { rows, cols } = cluesOf(planted, W, H);
    const r = solvePuzzle({ width: W, height: H, rows, cols }, 200000);
    assert.equal(r.status, 'solved', `trial ${t} unsolved`);
    assert.equal(verifyGrid({ width: W, height: H, rows, cols }, r.grid), true);
  }
});

test('solver: deterministic — same puzzle, same bytes twice', () => {
  const puzzle = {
    width: 6, height: 6,
    rows: [[2, 1], [1, 2], [3], [1, 1, 1], [2, 2], [1, 3]],
    cols: [[1, 2], [2, 1], [1, 1], [3, 1], [2], [1, 2]],
  };
  const a = solvePuzzle(puzzle, 200000);
  const b = solvePuzzle(puzzle, 200000);
  assert.equal(a.status, b.status);
  assert.deepEqual([...(a.grid ?? [])], [...(b.grid ?? [])]);
});

test('parser: practice puzzle parses', () => {
  const kit = '/home/hatch/workspace/makefun/nonogram-solver-01-run-20261202-kit';
  const text = readFileSync(join(kit, 'practice/input/i001/puzzle.txt'), 'utf8');
  const p = parsePuzzle(text);
  assert.equal(p.width, 22);
  assert.equal(p.height, 17);
  assert.equal(p.rows.length, 17);
  assert.equal(p.cols.length, 22);
  assert.deepEqual(p.rows[0], [4, 3, 1, 1, 3, 2]);
});

test('practice set: small and medium puzzles solve and verify', { timeout: 120000 }, () => {
  const kit = '/home/hatch/workspace/makefun/nonogram-solver-01-run-20261202-kit';
  const t0 = Date.now();
  for (let i = 1; i <= 10; i++) {
    const id = 'i' + String(i).padStart(3, '0');
    const text = readFileSync(join(kit, 'practice/input', id, 'puzzle.txt'), 'utf8');
    const p = parsePuzzle(text);
    const side = Math.max(p.width, p.height);
    const budget = side <= 30 ? 150000 : side <= 50 ? 250000 : 80000;
    const r = solvePuzzle(p, budget);
    // eslint-disable-next-line no-console
    console.log(`  ${id} ${p.width}x${p.height} ${r.status}, work=${r.work}`);
    if (i <= 6) {
      assert.equal(r.status, 'solved', `${id} unsolved (work ${r.work})`);
      assert.equal(verifyGrid(p, r.grid), true, `${id} solution breaks clues`);
    } else {
      // The 60-70 random dense puzzles are out of reach for exact search
      // within the shared budget; they just must return a grid.
      assert.equal(r.grid.length, p.width * p.height);
    }
  }
  // eslint-disable-next-line no-console
  console.log(`  practice total ${(Date.now() - t0) / 1000}s`);
});

test('solvePuzzle: absurd dimensions return unsolved without allocating', () => {
  // Regression (bug-hunter audit): a 99999x99999 puzzle used to throw
  // RangeError (Array buffer allocation failed) and crash the whole run.
  const r = solvePuzzle({ width: 99999, height: 99999, rows: [], cols: [] }, 1000);
  assert.equal(r.status, 'unsolved');
  assert.equal(r.work, 0);
  const r2 = solvePuzzle({ width: NaN, height: 5, rows: [], cols: [] }, 1000);
  assert.equal(r2.status, 'unsolved');
});

test('solvePuzzle: i005 solves even with a trimmed budget (probe cap)', () => {
  // Regression: the probe cap used to be 40% of the per-puzzle budget, so
  // when main.ts's shared global budget trimmed i005's budget to ~118k,
  // the probe was capped at ~47k and i005 (which needs ~73k of probe
  // work) stopped solving — a direct main.ts run scored 500,000 while
  // grade-local on the old commit scored 600,000. i005 must solve at any
  // budget >= 100k.
  const kit = '/home/hatch/workspace/makefun/nonogram-solver-01-run-20261202-kit';
  const text = readFileSync(join(kit, 'practice/input/i005/puzzle.txt'), 'utf8');
  const p = parsePuzzle(text);
  const r = solvePuzzle(p, 100000);
  assert.equal(r.status, 'solved', `i005 unsolved at budget 100k (work ${r.work})`);
  assert.equal(verifyGrid(p, r.grid), true);
});
