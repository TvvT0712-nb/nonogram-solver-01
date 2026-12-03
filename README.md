[![make.fun · nonogram-solver-01](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/TvvT0712-nb/nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/TvvT0712-nb/nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram solver

A from-scratch nonogram solver for make.fun's
"Build the best nonogram solver, 2 December 2026" bounty.

`main.ts` (Node 22, standard library only) reads each `/input/<id>/puzzle.txt`
and writes `/output/<id>/solution.txt` (`#` filled, `.` empty, one line per
row). It solves with exact line solving (forward/backward dynamic
programming over each line's block placements) propagated to a fixed point,
root probing for puzzles up to 50 on a side (one pass at a time, stopping
when a pass resolves little), and depth-first search branching on the line
with the fewest consistent placements — each branch fixes a whole line at
once, falling back to single-cell branching when a line has too many
placements to enumerate, on an explicit stack rather than recursion. A
hardness gate caps the search when probing barely scratches a puzzle, so a
hard puzzle fails fast instead of eating the set's wall budget. All work is
budgeted by line solves — a global budget shared across the set plus a
per-puzzle cap, never by wall clock — so two runs write identical bytes and
the set always finishes well inside the 60 s budget. Malformed puzzles are
answered with a placeholder instead of crashing the run.

Practice set: 6 of 10 solved (i001–i006), score 600,000 vs the house
baseline's 200,000. The four 60–70 puzzles are random dense grids where
line solving settles almost nothing and probing resolves about one cell a
pass, so no from-scratch exact search in this entry cracks them within the
shared budget; the entry banks the six it can solve instead of gambling
the set's time on them. Fresh-set spot checks (3 drawn sets): 15-25 6/6,
20-30 6/6, 40-50 5/6, 60-70 0/12.

Run locally:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Or with the kit:

```sh
node cli/makefun.mjs grade-local --kit <kit> --bot <this repo> --driver process
```

## Security

The program reads only the puzzle files under the input directory, writes
only under the output directory, makes no network calls, evaluates no
dynamic code, reads no environment secret, and produces byte-identical
output on repeated runs.
