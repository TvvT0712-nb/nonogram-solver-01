// Nonogram solver, written from scratch for make.fun's nonogram-solver-01.
// Pure local computation: no network, no model calls, no clock reads.
// Determinism: all budgets are counted in line solves, never in wall time,
// so two runs write identical bytes.
//
// Approach:
//   1. Exact line solving (forward/backward dynamic programming over each
//      line's block placements) propagated to a fixed point, tracking
//      dirty lines so a trial only re-solves the lines it can affect.
//   2. Root probing for puzzles up to 50 on a side, one pass at a time
//      with a progress check: probing cracks the 40-50 tier (it settles
//      nearly every cell there) but is useless on 60-70 (about 1 cell a
//      pass), so a pass that resolves little stops the probing. If probing
//      barely scratches the puzzle (most cells still unknown), the exact
//      search will not finish it within any affordable budget either, so
//      a hardness gate caps the search and the puzzle fails fast instead
//      of eating the set's wall budget.
//   3. Depth-first search branching on the LINE with the fewest
//      consistent placements: each branch fixes a whole line at once.
//      For dense random grids this is far stronger per node than
//      branching on single cells. When the best line still has too many
//      placements to enumerate, the node falls back to single-cell
//      branching. The search runs on an explicit stack, not recursion,
//      so deep single-cell fallback paths cannot overflow the call stack.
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
      if (work >= budget) return { status: 'over', work };
      work++;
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
      if (work >= budget) return { status: 'over', work };
      work++;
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
export function probe(puzzle, grid, budget, dirtyRows = null, dirtyCols = null, maxPasses = Infinity) {
  let work = 0;
  let r = propagate(puzzle, grid, budget, dirtyRows, dirtyCols);
  work += r.work;
  if (r.status !== 'stuck') return { status: r.status, work };
  const { width: W, height: H } = puzzle;
  const total = grid.length;
  let passes = 0;
  for (let moved = true; moved && passes < maxPasses;) {
    moved = false;
    passes++;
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

/**
 * All full assignments of one line consistent with its clue and the cells
 * already known (FILLED must stay filled, EMPTY must stay empty).
 * Enumerated left to right, block by block; stops after `cap` placements
 * and reports truncated. Returns { placements, total, truncated }.
 * `total` is the number found (== cap when truncated).
 */
export function linePlacements(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  const placements = [];
  let truncated = false;
  const cur = new Int8Array(L);
  // Minimum cells blocks j..k-1 need from a start (blocks + gaps between).
  const minNeed = new Int32Array(k + 1);
  for (let j = k - 1; j >= 0; j--) minNeed[j] = minNeed[j + 1] + clue[j] + (j + 1 < k ? 1 : 0);

  function placeBlock(j, pos) {
    if (placements.length >= cap) { truncated = true; return; }
    if (j === k) {
      for (let i = pos; i < L; i++) {
        if (line[i] === FILLED) return;
        cur[i] = EMPTY;
      }
      placements.push(cur.slice());
      return;
    }
    const len = clue[j];
    const latest = L - minNeed[j];
    for (let s = pos; s <= latest; s++) {
      // Cells [pos, s) must be empty-compatible; a FILLED there rules out
      // this s and every larger one.
      let ok = true;
      for (let i = pos; i < s; i++) {
        if (line[i] === FILLED) { ok = false; break; }
      }
      if (!ok) break;
      for (let i = s; i < s + len; i++) {
        if (line[i] === EMPTY) { ok = false; break; }
      }
      if (!ok) continue;
      // Separator after the block (unless it is the last) must not be FILLED.
      if (j < k - 1 && line[s + len] === FILLED) continue;
      for (let i = pos; i < s; i++) cur[i] = EMPTY;
      for (let i = s; i < s + len; i++) cur[i] = FILLED;
      if (j < k - 1) cur[s + len] = EMPTY;
      // Next block starts after the separator; the last block has no
      // separator, so its tail starts right at its end.
      placeBlock(j + 1, s + len + (j < k - 1 ? 1 : 0));
      if (placements.length >= cap) { truncated = true; return; }
    }
  }
  placeBlock(0, 0);
  return { placements, total: placements.length, truncated };
}

// Scratch for column lines in bestLine (avoids an allocation per column).
const bestLineScratch = { col: new Int8Array(0) };

/**
 * The row or column with the fewest consistent placements (counted up to
 * `cap`; a line with 0 placements is a contradiction). Returns
 * { isRow, index, count, placements, truncated, line, clue }.
 * `line` is the line's current cells (a copy for columns, a view for rows).
 */
export function bestLine(puzzle, grid, cap = 32) {
  const { width: W, height: H, rows, cols } = puzzle;
  if (bestLineScratch.col.length < H) bestLineScratch.col = new Int8Array(H);
  const colBuf = bestLineScratch.col;
  let best = null;
  const consider = (isRow, index, line, clue) => {
    let unknown = 0;
    for (let i = 0; i < line.length; i++) if (line[i] === UNKNOWN) unknown++;
    if (unknown === 0) return;
    const r = linePlacements(line, clue, cap);
    if (r.total === 0) {
      best = { isRow, index, count: 0, placements: [], truncated: false, line, clue };
      return;
    }
    if (!best || r.total < best.count) {
      best = { isRow, index, count: r.total, placements: r.placements, truncated: r.truncated, line, clue };
    }
  };
  for (let y = 0; y < H; y++) {
    consider(true, y, grid.subarray(y * W, (y + 1) * W), rows[y]);
    if (best && best.count === 0) return best;
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) colBuf[y] = grid[y * W + x];
    // Slice exactly H cells: the scratch buffer is grown on demand and
    // may be longer than this puzzle's height.
    consider(false, x, colBuf.slice(0, H), cols[x]);
    if (best && best.count === 0) return best;
  }
  return best;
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
 * The returned grid is the solved grid, or the root grid (as far as root
 * probing and propagation resolved it; unknown cells left as UNKNOWN)
 * when the budget ran out.
 */
export function solvePuzzle(puzzle, workBudget) {
  const { width: W, height: H } = puzzle;
  // Dimension sanity: a malformed puzzle.txt (non-integer, negative, or
  // absurd dimensions) must not allocate a giant grid and crash the run.
  // Legitimate competition puzzles are at most 70 on a side (4,900 cells);
  // anything far beyond that is rejected without allocating.
  if (!Number.isInteger(W) || !Number.isInteger(H) || W <= 0 || H <= 0
      || W > 1000 || H > 1000 || W * H > 100000) {
    return { status: 'unsolved', grid: new Int8Array(0), work: 0 };
  }
  const root = new Int8Array(W * H);
  let work = 0;
  const countUnknown = (g) => {
    let n = 0;
    for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN) n++;
    return n;
  };

  // Root probing — but only for puzzles up to 50 on a side. Measured:
  // probing cracks the 40-50 tier (i005: 1874 -> 26 unknown in one call)
  // and is useless on 60-70 (i007: 4024 -> 4023 unknown for ~40k work),
  // where it would burn the budget for ~1 cell per pass. One pass at a
  // time; stop as soon as a pass resolves little (<2% of unknowns).
  if (Math.max(W, H) <= 50) {
    // The probe may use up to 100k work (or the whole budget if smaller).
    // It must NOT be capped at a fraction of the budget: the most
    // probe-hungry solvable puzzle (i005) needs ~73k of probe work, and a
    // 40% cap starves it whenever the shared global budget trims the
    // per-puzzle budget below ~182k (caught by a direct main.ts run
    // scoring 500,000 while grade-local on the old commit scored
    // 600,000). The per-pass progress check below is what stops the
    // probe from wasting work on hard puzzles, not this cap.
    const probeCap = Math.min(100000, workBudget);
    let spent = 0;
    while (spent < probeCap) {
      const unkBefore = countUnknown(root);
      if (unkBefore === 0) break;
      const pr = probe(puzzle, root, Math.min(40000, probeCap - spent), null, null, 1);
      spent += pr.work;
      work += pr.work;
      if (pr.status === 'solved') return { status: 'solved', grid: root, work };
      if (pr.status === 'contradiction') return { status: 'unsolved', grid: root, work };
      if (pr.status === 'over') break;
      const resolved = unkBefore - countUnknown(root);
      if (resolved < Math.max(2, Math.floor(unkBefore * 0.02))) break;
    }
    // Hardness gate: if probing barely scratched the puzzle (most cells
    // still unknown), the exact search will not finish it within any
    // affordable budget either (measured: a fresh 45x49 where probing
    // resolved 24/2194 cells burned the full 250k budget unsolved, while
    // the practice 40-50s that solve drop to ~25 unknown after probing).
    // Cap the search so a hard puzzle fails fast instead of eating the
    // set's wall budget.
    if (countUnknown(root) > (W * H) / 2) {
      workBudget = Math.min(workBudget, work + 20000);
    }
  }

  // Search: propagate to a fixed point, then branch on the LINE with the
  // fewest consistent placements (each branch fixes a whole line at once —
  // far stronger than branching on single cells for dense random grids,
  // where a full probing pass resolves ~1 cell). When the best line still
  // has too many placements to enumerate, fall back to single-cell
  // branching for that node.
  //
  // The search runs on an explicit stack, not recursion: single-cell
  // fallback nodes can run thousands of levels deep, and a recursive
  // search overflows the call stack there.
  //
  // Frame: { grid, dr, dc, stage, kind, b, placements, cell, next }.
  // stage 0: propagate, then set up branching. stage 1: try the next
  // branch move.
  const stack = [{ grid: root, dr: null, dc: null, stage: 0 }];
  while (stack.length > 0) {
    const f = stack[stack.length - 1];
    if (f.stage === 0) {
      const pr = propagate(puzzle, f.grid, workBudget - work, f.dr, f.dc);
      work += pr.work;
      if (pr.status === 'over') break; // budget exhausted: unsolved
      if (pr.status === 'contradiction') { stack.pop(); continue; }
      if (pr.status === 'solved') return { status: 'solved', grid: f.grid, work };
      const b = bestLine(puzzle, f.grid);
      if (!b || b.count === 0) { stack.pop(); continue; }
      let placements = b.placements;
      let kind = 'line';
      let cell = -1;
      if (b.truncated) {
        const full = linePlacements(b.line, b.clue, 512);
        if (full.truncated) {
          kind = 'cell';
          cell = branchCell(puzzle, f.grid);
          if (cell < 0) { stack.pop(); continue; }
        } else placements = full.placements;
      }
      f.kind = kind; f.b = b; f.placements = placements; f.cell = cell; f.next = 0; f.stage = 1;
    } else if (f.kind === 'line') {
      if (f.next >= f.placements.length) { stack.pop(); continue; }
      const p = f.placements[f.next++];
      const g2 = f.grid.slice();
      if (f.b.isRow) {
        for (let x = 0; x < W; x++) g2[f.b.index * W + x] = p[x];
      } else {
        for (let y = 0; y < H; y++) g2[y * W + f.b.index] = p[y];
      }
      const dr = new Uint8Array(H);
      const dc = new Uint8Array(W);
      if (f.b.isRow) {
        for (let x = 0; x < W; x++) dc[x] = 1;
      } else {
        for (let y = 0; y < H; y++) dr[y] = 1;
      }
      stack.push({ grid: g2, dr, dc, stage: 0 });
    } else {
      // Single-cell branch: FILLED first, then EMPTY.
      if (f.next >= 2) { stack.pop(); continue; }
      const v = f.next === 0 ? FILLED : EMPTY;
      f.next++;
      const g2 = f.grid.slice();
      g2[f.cell] = v;
      const dr = new Uint8Array(H);
      const dc = new Uint8Array(W);
      dr[(f.cell / W) | 0] = 1;
      dc[f.cell % W] = 1;
      stack.push({ grid: g2, dr, dc, stage: 0 });
    }
  }
  return { status: 'unsolved', grid: root, work };
}
