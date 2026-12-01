// main.ts — entry point: read every cube in the input directory, solve it
// with the two-phase solver in solver.ts, write one solution.txt per cube.
//
//   node /bot/main.ts
//   MAKEFUN_INPUT_DIR=... MAKEFUN_OUTPUT_DIR=... node main.ts   (local runs)
//
// The output directory itself is never removed: the grader mounts /output
// as a volume, so only per-instance directories are created inside it.
// The search is bounded by node counts, never by the clock, so two runs
// write the same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTables, setBudgets, solveCube, solutionText } from './solver.ts';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Node budgets for the whole set of ten cubes. The global budget caps the
// work over all cubes; the per-cube cap keeps one hard cube from eating it.
const GLOBAL_NODE_BUDGET = 24000000;
const PER_CUBE_NODE_CAP = 6000000;

function main() {
  buildTables();
  setBudgets(GLOBAL_NODE_BUDGET, PER_CUBE_NODE_CAP);
  const ids = readdirSync(INPUT_DIR).sort();
  for (const id of ids) {
    const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
    const moves = solveCube(facelets);
    const text = moves === null ? '' : solutionText(moves);
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), text + '\n', 'utf8');
  }
}

main();
