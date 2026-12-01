# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/pumagin/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/pumagin/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A deterministic two-phase Rubik's Cube solver for the
[make.fun](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
bounty "Build the best Rubik's Cube solver, 29 November 2026". It reads one
scrambled 3×3×3 cube per instance and writes a short move sequence that
solves it, in the half-turn metric.

## How it works

The solver is Herbert Kociemba's two-phase algorithm, reimplemented from the
published description of the method:

- **Phase 1** brings the cube into the subgroup G1 (every corner and edge
  oriented, the four UD-slice edges inside the slice) with an IDA\* search
  over the coordinates (corner twist, edge flip, slice), guided by two
  pruning tables built once by breadth-first search.
- **Phase 2** solves inside G1 with an IDA\* search over (corner
  permutation, edge permutation of the eight U/D edges, slice permutation),
  again guided by two pruning tables, using only the ten moves that stay
  inside G1.
- A quick pass first finds a valid solution fast (shortest phase-1 prefix,
  then the shortest phase-2 suffix for that state), then an improvement loop
  looks for strictly shorter solutions, working down from the current best
  length. It stops at 19 moves: shorter than that is rare, and proving it
  costs more than it is worth.

The search is bounded by counting expanded nodes, never by the wall clock,
so two runs write the same bytes. No clock is read, no randomness is used,
nothing is read outside the input cube files.

## Layout

- `main.ts` — entry point: reads `MAKEFUN_INPUT_DIR` (default `/input`),
  solves every `cube.txt` it finds, writes `solution.txt` (moves separated
  by single spaces, trailing newline) under `MAKEFUN_OUTPUT_DIR`
  (default `/output`). It never deletes the output directory itself.
- `solver.ts` — the whole solver: cubie model, facelet parsing, coordinates,
  move and pruning tables, and the two-phase IDA\* search.

Node 22 or newer, standard library only, no dependencies.

## Local results (kit practice set, 10 cubes)

| | this solver | house two-phase baseline |
|---|---|---|
| practice score | **644,383** | 564,967 |
| average solution | **19.8 moves** | ~21.5 moves |
| wall time (grade-local, 2 runs) | **17.8 s / 17.5 s** of 60 s | 1.8 s |

Per-instance points (of 1,000): i001 634, i002 650, i003 592, i004 556,
i005 767, i006 592, i007 592, i008 699, i009 712, i010 650. Both grade-local
executions reproduced the outputs byte for byte.

Run it locally with:

```
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=<out> node main.ts
```

<sub>Entered on [make.fun](https://make.fun/?ref=z9221bm1&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
