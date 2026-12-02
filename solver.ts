// Nonogram solver, written from scratch for make.fun's nonogram-solver-01.
// Pure local computation: no network, no model calls, no clock reads.
// Determinism: all budgets are counted in line solves, never in wall time,
// so two runs write identical bytes.
//
// Approach:
//   1. Exact line solving (forward/backward dynamic programming over each
//      line's block placements) propagated to a fixed point, tracking
//      dirty lines so a trial only re-solves the lines it can affect.
//   2. Probing at every search node: every unknown cell tried both ways
//      with line solving; a value that contradicts is ruled out, cells
//      both trials agree on are kept. This is what cracks random dense
//      puzzles, where plain line solving settles almost nothing.
//   3. Depth-first search branching on single cells: the first unknown
//      cell of the row/column with the fewest unknown cells, filled first.
//
// Cell values: 0 unknown, 1 filled, 2 empty. Grids are row-major Int8Arrays.

export const UNKNOWN = 0;
export const FILLED = 1;
export const EMPTY = 2;

// ---------------------------------------------------------------------------
// Puzzle parsing / clues / verification
// ---------------------------------------------------------------------------

/** Parse puzzle.txt: "<width> <height>", then row clues, then column clues. */
export function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

/** Block lengths of one line of filled/empty cells. */
export function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

/** Clues of a solved grid: { rows, cols }. */
export function cluesOf(cells, width, height) {
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(lineClue(cells.subarray(y * width, (y + 1) * width)));
  for (let x = 0; x < width; x++) {
    const col = new Int8Array(height);
    for (let y = 0; y < height; y++) col[y] = cells[y * width + x];
    cols.push(lineClue(col));
  }
  return { rows, cols };
}

function sameClue(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Whether a fully assigned grid satisfies every clue. */
export function verifyGrid(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  for (let y = 0; y < H; y++) {
    if (!sameClue(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  }
  const col = new Int8Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!sameClue(lineClue(col), cols[x])) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Exact line solving
// ---------------------------------------------------------------------------
//
// Forward table fwd[j][i]: blocks 0..j-1 fit inside the prefix [0, i).
// Backward table bwd[j][i]: blocks j..k-1 fit inside the suffix [i, L).
// A cell may be empty when some split of the blocks fits around it; a cell
// may be filled when some block placement covers it with both sides fitting.
// Cells forced one way in every consistent placement are written to `out`.
// Returns false when no placement fits the known cells (contradiction).

// Shared scratch, grown on demand. solveLine is synchronous and never
// re-entrant, so one set of buffers is enough.
const scratch = {
  fwd: new Uint8Array(0),
  bwd: new Uint8Array(0),
  filledBefore: new Int32Array(0),
  emptyBefore: new Int32Array(0),
  diff: new Int32Array(0),
};

function ensureScratch(k, L) {
  const n = (k + 1) * (L + 1);
  if (scratch.fwd.length < n) {
    scratch.fwd = new Uint8Array(n);
    scratch.bwd = new Uint8Array(n);
  }
  if (scratch.filledBefore.length < L + 1) {
    scratch.filledBefore = new Int32Array(L + 1);
    scratch.emptyBefore = new Int32Array(L + 1);
    scratch.diff = new Int32Array(L + 1);
  }
}

export function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const W = L + 1;
  ensureScratch(k, L);
  const { fwd, bwd, filledBefore, emptyBefore, diff } = scratch;
  for (let i = 0; i < L; i++) {
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const fb = filledBefore;
  const eb = emptyBefore;

  // Forward pass.
  for (let i = 0; i <= L; i++) fwd[i] = fb[i] === 0 ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    for (let i = 0; i <= L; i++) {
      let ok = 0;
      if (i > 0 && line[i - 1] !== FILLED && fwd[base + i - 1]) ok = 1;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && eb[i] - eb[s] === 0) {
          if (j === 1) ok = fb[s] === 0 ? 1 : 0;
          else if (s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1]) ok = 1;
        }
      }
      fwd[base + i] = ok;
    }
  }
  if (!fwd[k * W + L]) return false;

  // Backward pass.
  for (let i = 0; i <= L; i++) bwd[k * W + i] = fb[L] - fb[i] === 0 ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W;
    const next = (j + 1) * W;
    for (let i = L; i >= 0; i--) {
      let ok = 0;
      if (i < L && line[i] !== FILLED && bwd[base + i + 1]) ok = 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && eb[e] - eb[i] === 0) {
          if (j === k - 1) ok = fb[L] - fb[e] === 0 ? 1 : 0;
          else if (e < L && line[e] !== FILLED && bwd[next + e + 1]) ok = 1;
        }
      }
      bwd[base + i] = ok;
    }
  }

  // Which cells can be empty: some split of the blocks fits around them.
  const canEmpty = new Uint8Array(L);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W + c] && bwd[j * W + c + 1]) { canEmpty[c] = 1; break; }
    }
  }
  // Which cells can be filled: some block placement covers them.
  diff.fill(0, 0, L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      const e = s + len;
      if (eb[e] - eb[s] !== 0) continue;
      const left = j === 0
        ? fb[s] === 0
        : s >= 1 && line[s - 1] !== FILLED && fwd[j * W + s - 1];
      if (!left) continue;
      const right = j === k - 1
        ? fb[L] - fb[e] === 0
        : e < L && line[e] !== FILLED && bwd[(j + 1) * W + e + 1];
      if (!right) continue;
      diff[s]++;
      diff[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += diff[c];
    const f = line[c] !== EMPTY && run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Propagation to a fixed point
// ---------------------------------------------------------------------------

const propScratch = {
  rowBuf: new Int8Array(0),
  rowOut: new Int8Array(0),
  rowDirty: new Uint8Array(0),
  colDirty: new Uint8Array(0),
};

function ensurePropScratch(n) {
  if (propScratch.rowBuf.length < n) {
    propScratch.rowBuf = new Int8Array(n);
    propScratch.rowOut = new Int8Array(n);
  }
  if (propScratch.rowDirty.length < n) {
    propScratch.rowDirty = new Uint8Array(n);
    propScratch.colDirty = new Uint8Array(n);
  }
}

/**
 * Line solving to a fixed point on `grid` (changed in place). Only the
 * lines flagged in `dirtyRows`/`dirtyCols` are solved at first (null means
 * all of them); a line that gains a cell marks the perpendicular line
 * dirty, so the fixed point is still exact. Returns
 * { status: 'solved' | 'stuck' | 'contradiction' | 'over', work }.
 * `budget` counts line solves; 'over' means the budget ran out mid-way.
 */
export function propagate(puzzle, grid, budget, dirtyRows = null, dirtyCols = null) {
  const { width: W, height: H, rows, cols } = puzzle;
  ensurePropScratch(Math.max(W, H));
  const { rowBuf, rowOut, rowDirty, colDirty } = propScratch;
  for (let y = 0; y < H; y++) rowDirty[y] = dirtyRows ? dirtyRows[y] : 1;
  for (let x = 0; x < W; x++) colDirty[x] = dirtyCols ? dirtyCols[x] : 1;
  let work = 0;
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      for (let x = 0; x < W; x++) rowBuf[x] = grid[y * W + x];
      if (++work > budget) return { status: 'over', work };
      if (!solveLine(rowBuf.subarray(0, W), rows[y], rowOut.subarray(0, W))) {
        return { status: 'contradiction', work };
      }
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      for (let y = 0; y < H; y++) rowBuf[y] = grid[y * W + x];
      if (++work > budget) return { status: 'over', work };
      if (!solveLine(rowBuf.subarray(0, H), cols[x], rowOut.subarray(0, H))) {
        return { status: 'contradiction', work };
      }
      for (let y = 0; y < H; y++) {
        if (rowOut[y] !== rowBuf[y]) {
          grid[y * W + x] = rowOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  }
  return { status: verifyGrid(puzzle, grid) ? 'solved' : 'contradiction', work };
}

// ---------------------------------------------------------------------------
// Probing
// ---------------------------------------------------------------------------

/** Line solving with one cell set, on a copy: the copy and its status. */
function trial(puzzle, grid, cell, value, budget) {
  const { width: W, height: H } = puzzle;
  const g = grid.slice();
  g[cell] = value;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const r = propagate(puzzle, g, budget, dr, dc);
  return { grid: g, status: r.status, work: r.work };
}

/**
 * Probe `grid` in place: line solving, then each unknown cell tried filled
 * and empty; a value that contradicts is ruled out (the other set), the
 * cells both trials agree on are kept, and it goes on until a full pass
 * moves nothing. Returns { status, work }. `dirtyRows`/`dirtyCols` are the
 * lines already known dirty (null means all).
 */
export function probe(puzzle, grid, budget, dirtyRows = null, dirtyCols = null) {
  let work = 0;
  let r = propagate(puzzle, grid, budget, dirtyRows, dirtyCols);
  work += r.work;
  if (r.status !== 'stuck') return { status: r.status, work };
  const { width: W, height: H } = puzzle;
  const total = grid.length;
  for (let moved = true; moved;) {
    moved = false;
    for (let cell = 0; cell < total; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (work >= budget) return { status: 'stuck', work };
      const a = trial(puzzle, grid, cell, FILLED, budget - work);
      work += a.work;
      if (a.status === 'solved') { grid.set(a.grid); return { status: 'solved', work }; }
      if (work >= budget) return { status: 'stuck', work };
      const b = trial(puzzle, grid, cell, EMPTY, budget - work);
      work += b.work;
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return { status: 'solved', work };
      }
      if (work >= budget) return { status: 'stuck', work };
      if (a.status === 'contradiction' && b.status === 'contradiction') {
        return { status: 'contradiction', work };
      }
      if (a.status === 'contradiction') {
        // FILLED is impossible here, so the cell is EMPTY (and everything
        // the EMPTY trial forced follows, when that trial ran to a fixed
        // point; otherwise just the cell, and propagation catches up).
        if (b.status === 'stuck') grid.set(b.grid);
        else grid[cell] = EMPTY;
        moved = true;
      } else if (b.status === 'contradiction') {
        if (a.status === 'stuck') grid.set(a.grid);
        else grid[cell] = FILLED;
        moved = true;
      } else {
        // Both viable: keep the cells the two trials agree on.
        const dr = new Uint8Array(H);
        const dc = new Uint8Array(W);
        let changed = false;
        for (let i = 0; i < total; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            dr[(i / W) | 0] = 1;
            dc[i % W] = 1;
            changed = true;
          }
        }
        if (changed) {
          moved = true;
          const rr = propagate(puzzle, grid, budget - work, dr, dc);
          work += rr.work;
          if (rr.status !== 'stuck') return { status: rr.status, work };
        }
      }
    }
  }
  return { status: 'stuck', work };
}

// ---------------------------------------------------------------------------
// Search driver
// ---------------------------------------------------------------------------

/** The unknown cell to branch on: first unknown cell of the line with the fewest unknown cells. */
function branchCell(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  return best;
}

/**
 * Solve one puzzle. `workBudget` counts line solves across propagation,
 * probing and search. Returns { status: 'solved' | 'unsolved', grid, work }.
 * The returned grid is the solved grid, or the best partial grid reached
 * (unknown cells left as UNKNOWN) when the budget ran out.
 */
export function solvePuzzle(puzzle, workBudget) {
  const { width: W, height: H } = puzzle;
  const root = new Int8Array(W * H);
  let work = 0;
  let exhausted = false;

  const dfs = (grid, dirtyRows, dirtyCols) => {
    if (exhausted) return null;
    const pr = probe(puzzle, grid, workBudget - work, dirtyRows, dirtyCols);
    work += pr.work;
    if (pr.status === 'over') { exhausted = true; return null; }
    if (pr.status === 'contradiction') return null;
    if (pr.status === 'solved') return grid;
    const cell = branchCell(puzzle, grid);
    if (cell < 0) return null;
    const y = (cell / W) | 0;
    const x = cell % W;
    for (const v of [FILLED, EMPTY]) {
      const g2 = grid.slice();
      g2[cell] = v;
      const dr = new Uint8Array(H);
      const dc = new Uint8Array(W);
      dr[y] = 1;
      dc[x] = 1;
      const sol = dfs(g2, dr, dc);
      if (sol) return sol;
      if (exhausted) return null;
    }
    return null;
  };

  const sol = dfs(root, null, null);
  return sol
    ? { status: 'solved', grid: sol, work }
    : { status: 'unsolved', grid: root, work };
}
