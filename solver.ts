// solver.ts — a two-phase Rubik's Cube solver, written from scratch.
//
// Method: Herbert Kociemba's two-phase algorithm, reimplemented here from the
// published description of the method (not from any existing solver's code).
//   Phase 1: bring the cube into the subgroup G1 (every corner and edge
//   oriented, the four UD-slice edges inside the slice) with an IDA* search
//   over the coordinates (corner twist, edge flip, slice), guided by two
//   pruning tables built once by breadth-first search.
//   Phase 2: solve inside G1 with an IDA* search over (corner permutation,
//   edge permutation of the eight U/D edges, slice permutation), again guided
//   by two pruning tables, using only the ten moves that stay inside G1.
//   The outer loop tries increasing total lengths, so the first solution it
//   finds is the shortest one the node budget allows; a quick first pass
//   guarantees a valid answer for every cube, then the budget is spent
//   looking for strictly shorter ones.
//
// Determinism: the search is bounded by counting expanded nodes, never by
// the wall clock, so two runs write the same bytes. No clock is read, no
// randomness is used, nothing is read outside the input cube files.

const FACES = 'URFDLB';

// The six clockwise face turns as cubie transforms. A transform lists, for
// each position `to`, which position the cubie now there came from (`cp` /
// `ep`) and the orientation it picked up on the way (`co` / `eo`).
// Corner positions: URF UFL ULB UBR DFR DLF DBL DRB.
// Edge positions:   UR UF UL UB DR DF DL DB FR FL BL BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Compose two transforms: applying `a` and then `b`.
function composeMove(a, b) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = b.cp[to];
    cp[to] = a.cp[from];
    co[to] = (a.co[from] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = b.ep[to];
    ep[to] = a.ep[from];
    eo[to] = (a.eo[from] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// All 18 moves: index face * 3 + power, power 0 quarter, 1 half, 2 counter.
export const MOVES = [];
for (let f = 0; f < 6; f++) {
  MOVES[f * 3] = BASIC[f];
  MOVES[f * 3 + 1] = composeMove(BASIC[f], BASIC[f]);
  MOVES[f * 3 + 2] = composeMove(MOVES[f * 3 + 1], BASIC[f]);
}
export const INV = [2, 1, 0, 5, 4, 3, 8, 7, 6, 11, 10, 9, 14, 13, 12, 17, 16, 15];
const OPP = [3, 4, 5, 0, 1, 2];
export const MOVE_NAMES = ['U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];
// The ten moves that stay inside G1: quarter/half/counter of U and D, half of R, L, F, B.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---------- facelets ----------
// Facelet numbers in Kociemba's order: faces U, R, F, D, L, B, nine each,
// read row by row as seen from outside with U up.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cube a 54-letter facelet string names, or null when it names no cube.
export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// The facelet string of a cubie cube.
export function toFacelets(cp, co, ep, eo) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + co[i]) % 3]] = CORNER_COLOR[cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + eo[i]) % 2]] = EDGE_COLOR[ep[i]][n];
  return out.join('');
}

// Apply move `m` to a cubie cube, in place (via scratch arrays).
export function applyMoveInPlace(cube, m, scratch) {
  const mv = MOVES[m];
  const t = scratch;
  for (let to = 0; to < 8; to++) {
    const from = mv.cp[to];
    t.cp[to] = cube.cp[from];
    t.co[to] = (cube.co[from] + mv.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = mv.ep[to];
    t.ep[to] = cube.ep[from];
    t.eo[to] = (cube.eo[from] + mv.eo[to]) % 2;
  }
  for (let i = 0; i < 8; i++) { cube.cp[i] = t.cp[i]; cube.co[i] = t.co[i]; }
  for (let i = 0; i < 12; i++) { cube.ep[i] = t.ep[i]; cube.eo[i] = t.eo[i]; }
  return cube;
}
export function newScratch() {
  return { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
}

// ---------- small combinatorics ----------
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [];
  for (let k = 0; k <= 12; k++) {
    if (k === 0 || k === n) BINOM[n][k] = 1;
    else if (k > n) BINOM[n][k] = 0;
    else BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
}
const binom = (n, k) => (k < 0 || k > n ? 0 : BINOM[n][k]);
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// ---------- coordinates ----------
// Corner twist: the orientations of the first seven corners as a base-3
// number (0..2186); the eighth follows from the sum being 0 mod 3.
export function getTwist(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
export function coFromTwist(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    sum += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
// Edge flip: the orientations of the first eleven edges as a base-2 number
// (0..2047); the twelfth follows from the sum being 0 mod 2.
export function getFlip(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
export function eoFromFlip(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    sum += eo[i];
    f = (f / 2) | 0;
  }
  eo[11] = sum % 2;
  return eo;
}
// Slice: which four of the twelve edge positions hold the UD-slice edges
// (FR, FL, BL, BR), ranked by the combinadic; 0 is the solved slice.
export function getSlice(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - (binom(pos[3], 4) + binom(pos[2], 3) + binom(pos[1], 2) + binom(pos[0], 1));
}
export function epFromSlice(s) {
  let t = 494 - s;
  let s3 = 11;
  while (binom(s3, 4) > t) s3--;
  t -= binom(s3, 4);
  let s2 = s3 - 1;
  while (binom(s2, 3) > t) s2--;
  t -= binom(s2, 3);
  let s1 = s2 - 1;
  while (binom(s1, 2) > t) s1--;
  t -= binom(s1, 2);
  const s0 = t;
  const sp = [s0, s1, s2, s3];
  const ep = new Array(12);
  let next = 0;
  let si = 0;
  let sliceVal = 8;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && i === sp[si]) { ep[i] = sliceVal++; si++; }
    else ep[i] = next++;
  }
  return ep;
}
// Corner permutation (0..40319) and the permutation of the eight U/D edges
// (0..40319), both as Lehmer codes; and the permutation of the four slice
// edges among the slice positions (0..23). The last two are only meaningful
// inside G1, where the slice edges sit in the slice.
export function getCornPerm(cp) {
  let rank = 0;
  for (let i = 0; i < 8; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (cp[j] < cp[i]) c++;
    rank += c * FACT[7 - i];
  }
  return rank;
}
export function cpFromPerm(p) {
  const cp = new Array(8);
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const q = (p / f) | 0;
    p %= f;
    cp[i] = avail[q];
    avail.splice(q, 1);
  }
  return cp;
}
export function getEdgePerm8(ep) {
  let rank = 0;
  for (let i = 0; i < 8; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (ep[j] < ep[i]) c++;
    rank += c * FACT[7 - i];
  }
  return rank;
}
export function ep8FromPerm(p) {
  const ep = new Array(8);
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const q = (p / f) | 0;
    p %= f;
    ep[i] = avail[q];
    avail.splice(q, 1);
  }
  return ep;
}
// `a` holds the four slice-edge values (8..11) sitting at positions 8..11.
export function getUDSlice4(a) {
  let rank = 0;
  for (let i = 0; i < 4; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (a[j] < a[i]) c++;
    rank += c * FACT[3 - i];
  }
  return rank;
}
export function epSliceFromPerm(u) {
  const ep = new Array(4);
  const avail = [8, 9, 10, 11];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const q = (u / f) | 0;
    u %= f;
    ep[i] = avail[q];
    avail.splice(q, 1);
  }
  return ep;
}

// ---------- move tables ----------
// Each table maps (coordinate, move) to the coordinate after the move.
// Phase-1 tables cover all 18 moves; phase-2 tables only the ten G1 moves.
let twistMove;
let flipMove;
let sliceMove;
let cornPermMove;
let edgePermMove;
let udSliceMove;
// ---------- pruning tables ----------
// prunTS[slice][twist], prunFS[slice][flip]: fewest phase-1 moves from the
// solved (twist, slice) / (flip, slice) to (0, 0). prunCS[udSlice][cornPerm]
// and prunES[udSlice][edgePerm]: fewest phase-2 moves to (0, 0).
let prunTS;
let prunFS;
let prunCS;
let prunES;
let tablesBuilt = false;

function buildPrune(nA, nB, tabA, tabB, nMoves) {
  const total = nA * nB;
  const prun = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  prun[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = prun[s];
    const a = (s / nB) | 0;
    const b = s - a * nB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = tabA[baseA + m] * nB + tabB[baseB + m];
      if (prun[ns] === -1) {
        prun[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return prun;
}

// Build every move table and pruning table. Called once; the tables are
// derived from the cubie model, so they are the same on every run.
export function buildTables() {
  if (tablesBuilt) return;
  tablesBuilt = true;
  twistMove = new Int16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = coFromTwist(t);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const nc = new Array(8);
      for (let to = 0; to < 8; to++) nc[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
      twistMove[t * 18 + m] = getTwist(nc);
    }
  }
  flipMove = new Int16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = eoFromFlip(f);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
      flipMove[f * 18 + m] = getFlip(ne);
    }
  }
  sliceMove = new Int16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const ep = epFromSlice(s);
    const pos = new Set();
    for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.add(i);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const np = [];
      for (let to = 0; to < 12; to++) if (pos.has(mv.ep[to])) np.push(to);
      sliceMove[s * 18 + m] = 494 - (binom(np[3], 4) + binom(np[2], 3) + binom(np[1], 2) + binom(np[0], 1));
    }
  }
  cornPermMove = new Int32Array(40320 * 10);
  for (let p = 0; p < 40320; p++) {
    const cp = cpFromPerm(p);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[PHASE2_MOVES[k]];
      const nc = new Array(8);
      for (let to = 0; to < 8; to++) nc[to] = cp[mv.cp[to]];
      cornPermMove[p * 10 + k] = getCornPerm(nc);
    }
  }
  edgePermMove = new Int32Array(40320 * 10);
  for (let p = 0; p < 40320; p++) {
    const e8 = ep8FromPerm(p);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[PHASE2_MOVES[k]];
      const ne = new Array(8);
      for (let to = 0; to < 8; to++) ne[to] = e8[mv.ep[to]];
      edgePermMove[p * 10 + k] = getEdgePerm8(ne);
    }
  }
  udSliceMove = new Int8Array(24 * 10);
  for (let u = 0; u < 24; u++) {
    const es = epSliceFromPerm(u);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[PHASE2_MOVES[k]];
      const ne = new Array(4);
      for (let to = 0; to < 4; to++) ne[to] = es[mv.ep[8 + to] - 8];
      udSliceMove[u * 10 + k] = getUDSlice4(ne);
    }
  }
  prunTS = buildPrune(495, 2187, sliceMove, twistMove, 18);
  prunFS = buildPrune(495, 2048, sliceMove, flipMove, 18);
  prunCS = buildPrune(24, 40320, udSliceMove, cornPermMove, 10);
  prunES = buildPrune(24, 40320, udSliceMove, edgePermMove, 10);
}

// The built tables, for tests to check against cubie application.
export function getTables() {
  return { twistMove, flipMove, sliceMove, cornPermMove, edgePermMove, udSliceMove, prunTS, prunFS, prunCS, prunES };
}

export function tableStats() {  const unreached = (p) => {
    let n = 0;
    for (let i = 0; i < p.length; i++) if (p[i] < 0) n++;
    return n;
  };
  let maxTS = 0;
  let maxFS = 0;
  let maxCS = 0;
  let maxES = 0;
  for (let i = 0; i < prunTS.length; i++) if (prunTS[i] > maxTS) maxTS = prunTS[i];
  for (let i = 0; i < prunFS.length; i++) if (prunFS[i] > maxFS) maxFS = prunFS[i];
  for (let i = 0; i < prunCS.length; i++) if (prunCS[i] > maxCS) maxCS = prunCS[i];
  for (let i = 0; i < prunES.length; i++) if (prunES[i] > maxES) maxES = prunES[i];
  return {
    prunTS: { max: maxTS, unreached: unreached(prunTS) },
    prunFS: { max: maxFS, unreached: unreached(prunFS) },
    prunCS: { max: maxCS, unreached: unreached(prunCS) },
    prunES: { max: maxES, unreached: unreached(prunES) },
  };
}

// ---------- search ----------
// Budgets are node counts, never wall time, so the search is deterministic.
// The caller sets them through `setBudgets` before solving a set.
let nodeCount = 0;
let nodeLimit = 0;
let perCubeCap = 0;
let cubeStartNodes = 0;
let aborted = false;
let bestLen = 99;
let bestSeq = [];
let p1Nodes = 0;
let p2Nodes = 0;
const p1Seq = new Array(12);
const p2Seq = new Array(18);
let curP1Depth = 0;
// The cubie cube, kept in step with the phase-1 search so a G1 state can
// hand its phase-2 coordinates to the phase-2 search.
let C_cp = [];
let C_co = [];
let C_ep = [];
let C_eo = [];
// The scrambled cube each search starts from (reset before every search,
// because a search that finds something leaves C_* at the state it found).
let O_cp = [];
let O_co = [];
let O_ep = [];
let O_eo = [];
const T_cp = new Array(8);
const T_co = new Array(8);
const T_ep = new Array(12);
const T_eo = new Array(12);

export function setBudgets(globalLimit, cubeCap) {
  nodeLimit = globalLimit;
  perCubeCap = cubeCap;
  nodeCount = 0;
}
export function nodesUsed() {
  return nodeCount;
}

function overBudget() {
  return nodeCount >= nodeLimit || nodeCount - cubeStartNodes >= perCubeCap;
}

function applyCubeMove(m) {
  const mv = MOVES[m];
  for (let to = 0; to < 8; to++) {
    const from = mv.cp[to];
    T_cp[to] = C_cp[from];
    T_co[to] = (C_co[from] + mv.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = mv.ep[to];
    T_ep[to] = C_ep[from];
    T_eo[to] = (C_eo[from] + mv.eo[to]) % 2;
  }
  for (let i = 0; i < 8; i++) { C_cp[i] = T_cp[i]; C_co[i] = T_co[i]; }
  for (let i = 0; i < 12; i++) { C_ep[i] = T_ep[i]; C_eo[i] = T_eo[i]; }
}

function h1(twist, flip, slice) {
  const a = prunTS[slice * 2187 + twist];
  const b = prunFS[slice * 2048 + flip];
  const h = a > b ? a : b;
  return h < 0 ? 0 : h;
}
function h2(corn, edge, slice) {
  const a = prunCS[slice * 40320 + corn];
  const b = prunES[slice * 40320 + edge];
  const h = a > b ? a : b;
  return h < 0 ? 0 : h;
}

// Phase-2 depth-first search. Returns 1 when a solution was recorded,
// 0 when this subtree holds none within the depth limit, -1 on abort.
function dfs2(corn, edge, slice, depth, maxDepth, lastFace) {
  nodeCount++;
  p2Nodes++;
  if (overBudget()) {
    aborted = true;
    return -1;
  }
  const h = h2(corn, edge, slice);
  if (depth + h > maxDepth) return 0;
  if (h === 0) {
    const total = curP1Depth + depth;
    if (total < bestLen) {
      bestLen = total;
      bestSeq = p1Seq.slice(0, curP1Depth).concat(p2Seq.slice(0, depth));
    }
    return 1;
  }
  if (depth === maxDepth) return 0;
  for (let k = 0; k < 10; k++) {
    const m = PHASE2_MOVES[k];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === OPP[lastFace] && face < lastFace) continue;
    const nc = cornPermMove[corn * 10 + k];
    const ne = edgePermMove[edge * 10 + k];
    const ns = udSliceMove[slice * 10 + k];
    if (depth + 1 + h2(nc, ne, ns) > maxDepth) continue;
    p2Seq[depth] = m;
    const r = dfs2(nc, ne, ns, depth + 1, maxDepth, face);
    if (r !== 0) return r;
  }
  return 0;
}

// Phase-1 depth-first search that only looks for a G1 state (it never calls
// the phase-2 search). Returns 1 when the path reaches G1: then curP1Depth
// is the phase-1 depth, p1Seq holds the moves, and C_* is the G1 state (the
// moves on the successful path are deliberately not undone). Returns 0 when
// this subtree holds no G1 state within the depth limit, -1 on abort.
function dfs1Only(twist, flip, slice, depth, maxDepth, lastFace) {
  nodeCount++;
  p1Nodes++;
  if (overBudget()) {
    aborted = true;
    return -1;
  }
  const h = h1(twist, flip, slice);
  if (depth + h > maxDepth) return 0;
  if (h === 0) {
    curP1Depth = depth;
    return 1;
  }
  if (depth === maxDepth) return 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === OPP[lastFace] && face < lastFace) continue;
    const nt = twistMove[twist * 18 + m];
    const nf = flipMove[flip * 18 + m];
    const ns = sliceMove[slice * 18 + m];
    if (depth + 1 + h1(nt, nf, ns) > maxDepth) continue;
    p1Seq[depth] = m;
    applyCubeMove(m);
    const r = dfs1Only(nt, nf, ns, depth + 1, maxDepth, face);
    if (r !== 0) return r;
    applyCubeMove(INV[m]);
  }
  return 0;
}

// Phase-1 depth-first search. Whenever the cube reaches G1 it hands the
// state to the phase-2 search with the remaining length; when that finds
// nothing it keeps walking phase 1, since a longer phase-1 prefix can still
// lead to a shorter phase-2 tail. Returns 1 on a recorded solution,
// 0 when this subtree holds none within the limits, -1 on abort.
function dfs1(twist, flip, slice, depth, maxDepth, totalLimit, lastFace) {
  nodeCount++;
  p1Nodes++;
  if (overBudget()) {
    aborted = true;
    return -1;
  }
  const h = h1(twist, flip, slice);
  if (depth + h > maxDepth) return 0;
  if (h === 0) {
    curP1Depth = depth;
    const corn = getCornPerm(C_cp);
    const edge = getEdgePerm8(C_ep);
    const uslice = getUDSlice4([C_ep[8], C_ep[9], C_ep[10], C_ep[11]]);
    // Phase 2 never needs more than 18 moves (the G1 diameter), so cap it
    // there even when the total limit would allow more.
    const r = dfs2(corn, edge, uslice, 0, Math.min(totalLimit - depth, 18), -1);
    if (r !== 0) return r;
  }
  if (depth === maxDepth) return 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === OPP[lastFace] && face < lastFace) continue;
    const nt = twistMove[twist * 18 + m];
    const nf = flipMove[flip * 18 + m];
    const ns = sliceMove[slice * 18 + m];
    if (depth + 1 + h1(nt, nf, ns) > maxDepth) continue;
    p1Seq[depth] = m;
    applyCubeMove(m);
    const r = dfs1(nt, nf, ns, depth + 1, maxDepth, totalLimit, face);
    applyCubeMove(INV[m]);
    if (r !== 0) return r;
  }
  return 0;
}

// One bounded search for a solution of total length at most `totalLimit`:
// 'found' (bestSeq holds it), 'none' (the search ran out with no solution
// that short), or 'exhausted' (the node budget ran out first). The cubie
// state is reset to the scrambled cube first, because the phase-1 search
// tracks it incrementally and earlier searches leave it elsewhere.
export function improve(totalLimit, t0, f0, s0) {
  C_cp = O_cp.slice();
  C_co = O_co.slice();
  C_ep = O_ep.slice();
  C_eo = O_eo.slice();
  aborted = false;
  const r = dfs1(t0, f0, s0, 0, Math.min(totalLimit, 12), totalLimit, -1);
  if (aborted) return 'exhausted';
  return r === 1 ? 'found' : 'none';
}

// Solve one cube given its 54-letter facelet string. Returns the move
// numbers of the best solution found within the budget, or null when none
// was found (which the quick pass below makes near-impossible).
export function solveCube(facelets) {
  const c = fromFacelets(facelets);
  if (!c) return null;
  O_cp = c.cp.slice();
  O_co = c.co.slice();
  O_ep = c.ep.slice();
  O_eo = c.eo.slice();
  const t0 = getTwist(c.co);
  const f0 = getFlip(c.eo);
  const s0 = getSlice(c.ep);
  const h = h1(t0, f0, s0);
  bestLen = 99;
  bestSeq = [];
  cubeStartNodes = nodeCount;
  solveStats.quickNodes = 0;
  solveStats.improveNodes = 0;
  solveStats.improveCalls = 0;
  solveStats.quickLen = 0;
  p1Nodes = 0;
  p2Nodes = 0;
  // Quick pass: the shortest phase-1 prefix to a G1 state, then the shortest
  // phase-2 suffix for that state. Two small IDA* searches with no nesting,
  // so this always returns a valid solution quickly and leaves most of the
  // budget for improvement.
  let d1 = -1;
  for (let d = h; d <= 12; d++) {
    C_cp = O_cp.slice();
    C_co = O_co.slice();
    C_ep = O_ep.slice();
    C_eo = O_eo.slice();
    aborted = false;
    const r = dfs1Only(t0, f0, s0, 0, d, -1);
    if (r === 1) {
      d1 = curP1Depth;
      break;
    }
    if (r === -1) break;
  }
  if (d1 >= 0) {
    const corn = getCornPerm(C_cp);
    const edge = getEdgePerm8(C_ep);
    const uslice = getUDSlice4([C_ep[8], C_ep[9], C_ep[10], C_ep[11]]);
    curP1Depth = d1;
    for (let d2 = h2(corn, edge, uslice); d2 <= 18; d2++) {
      aborted = false;
      const r = dfs2(corn, edge, uslice, 0, d2, -1);
      if (r === 1) break;
      if (r === -1) break;
    }
  }
  if (bestSeq.length === 0) {
    // The quick pass ran out of budget without a solution; fall back to the
    // nested search with a loose limit, the only remaining way to get any
    // answer at all.
    const r = improve(30, t0, f0, s0);
    if (r !== 'found' && bestSeq.length === 0) return null;
  }
  solveStats.quickNodes = nodeCount - cubeStartNodes;
  solveStats.quickLen = bestLen;
  // Improvement: look for strictly shorter solutions, longest first. Each
  // call searches for any solution shorter than the current best; a call
  // that finds one stops at the first solution in search order (fast), and
  // a call that finds none proves the current best is optimal (slow, but
  // it only happens once, at the end). Going down from the current best
  // instead of up from the lower bound avoids re-proving that no very
  // short solution exists at every length. Stop at 19 moves: shorter than
  // that is rare, and proving it costs more than it is worth.
  while (bestLen > 19) {
    if (overBudget()) break;
    solveStats.improveCalls++;
    const r = improve(bestLen - 1, t0, f0, s0);
    if (r === 'found') continue;
    break;
  }
  solveStats.improveNodes = nodeCount - cubeStartNodes - solveStats.quickNodes;
  solveStats.p1Nodes = p1Nodes;
  solveStats.p2Nodes = p2Nodes;
  return bestSeq.length > 0 ? bestSeq : null;
}

// Test helper: run one nested search for a solution of length at most
// totalLimit, with its own node budget, and report the cost.
export function probeImprove(facelets, totalLimit, budget) {
  const c = fromFacelets(facelets);
  if (!c) return null;
  O_cp = c.cp.slice();
  O_co = c.co.slice();
  O_ep = c.ep.slice();
  O_eo = c.eo.slice();
  bestLen = 99;
  bestSeq = [];
  nodeCount = 0;
  nodeLimit = budget;
  perCubeCap = budget;
  cubeStartNodes = 0;
  p1Nodes = 0;
  p2Nodes = 0;
  const t0 = getTwist(c.co);
  const f0 = getFlip(c.eo);
  const s0 = getSlice(c.ep);
  const t = Date.now();
  const r = improve(totalLimit, t0, f0, s0);
  return { result: r, nodes: nodeCount, p1: p1Nodes, p2: p2Nodes, ms: Date.now() - t, bestLen, best: bestSeq.slice() };
}

export function solutionText(moves) {
  return moves.map((m) => MOVE_NAMES[m]).join(' ');
}

// Diagnostics for tuning: node counts spent in the quick pass and in the
// improvement loop of the most recent solveCube call.
export const solveStats = { quickNodes: 0, improveNodes: 0, improveCalls: 0, quickLen: 0, p1Nodes: 0, p2Nodes: 0 };
