// ================================================================
// lib/binder/encoding.js — // 手势编码: 36组×9槽=324 槽位, 全局显示序, 序列↔索引转换, 移动圆点 SVG
// 由 scripts/split-binder.py 自动切分 (行为零变化重构)
// ================================================================

// ================================================================
// 1. ENCODING: 36 groups × 9 slots = 324
//    来源面×当前面: U/D/F/B同面或对立面; R/L仅反向同面(R→R',L→L')
//    方块面1-9: 同面优先→对立面, R/L组优先白面→黄面
//    排序: 占面少的在前
// ================================================================
// All 12 face moves (6 faces × 2 directions)
const FACE_MOVES = ['U',"U'",'D',"D'",'F',"F'",'B',"B'",'R',"R'",'L',"L'"];
const FACE_IDX = {};
FACE_MOVES.forEach((m, i) => { FACE_IDX[m] = i; });

// Opposite faces on a cube
const OPPOSITE = { 'U': 'D', 'D': 'U', 'F': 'B', 'B': 'F', 'R': 'L', 'L': 'R' };

// Face colors for move circles
const FACE_COLORS = {
  'U': '#ffffff', "U'": '#ffffff',
  'D': '#ffff00', "D'": '#ffff00',
  'F': '#009b48', "F'": '#009b48',
  'B': '#0046ad', "B'": '#0046ad',
  'R': '#b71234', "R'": '#b71234',
  'L': '#ff5800', "L'": '#ff5800',
};
// Dark background faces need dark stroke
const FACE_STROKE = {
  'U': '#666', "U'": '#666',
  'D': '#666', "D'": '#666',
  'F': '#00ff88', "F'": '#00ff88',
  'B': '#4488ff', "B'": '#4488ff',
  'R': '#ff6688', "R'": '#ff6688',
  'L': '#ffaa44', "L'": '#ffaa44',
};

// ---- Valid (来源面, 当前面) pairs ----
// U/D/F/B: same face or opposite face;  R/L: only opposite-direction same face (R→R', L→L')
const VALID_PAIRS = [];
const VALID_PAIR_IDX = new Map();  // "src,cur" → group index
for (const src of FACE_MOVES) {
  for (const cur of FACE_MOVES) {
    const srcBase = src.replace("'", '');
    const curBase = cur.replace("'", '');
    if (srcBase === 'R' || srcBase === 'L') {
      // R/L: only opposite-direction same face (R→R', R'→R, L→L', L'→L)
      if (srcBase === curBase && src !== cur) {
        VALID_PAIR_IDX.set(src + ',' + cur, VALID_PAIRS.length);
        VALID_PAIRS.push([src, cur]);
      }
    } else {
      // U/D/F/B: same face or opposite face
      if (srcBase === curBase || OPPOSITE[srcBase] === curBase) {
        VALID_PAIR_IDX.set(src + ',' + cur, VALID_PAIRS.length);
        VALID_PAIRS.push([src, cur]);
      }
    }
  }
}
// U/D:16 + F/B:16 + R/L:4 = 36 groups

// ---- 方块面 1-9: per-group priority based on group faces ----
// U/D groups → white/yellow first, then R/L
// F/B groups → green/blue first, then R/L
// R/L groups → white first, then yellow (便于实际操作)
function buildBlockFacePairs(groupIdx) {
  const [src, cur] = VALID_PAIRS[groupIdx];
  const groupBase = new Set([src, cur].map(m => m.replace("'", '')));
  let faces;
  if (groupBase.has('U') || groupBase.has('D')) {
    faces = ['U','D','R','L','F','B'];       // white/yellow → R/L
  } else if (groupBase.has('F') || groupBase.has('B')) {
    faces = ['F','B','R','L','U','D'];       // green/blue → R/L
  } else {
    faces = ['U','D','R','L','F','B'];       // R/L groups: white→yellow→R/L
  }
  const pairs = [];
  // Per priority pair: same-face then opposite-face
  for (let i = 0; i < faces.length; i += 2) {
    const f1 = faces[i], f2 = faces[i+1];
    const f1moves = [f1, f1+"'"], f2moves = [f2, f2+"'"];
    // Same-face f1 (4)
    for (const m2 of f1moves) for (const m3 of f1moves) pairs.push([m2, m3]);
    // Same-face f2 (4)
    for (const m2 of f2moves) for (const m3 of f2moves) pairs.push([m2, m3]);
    // Opposite-face f1↔f2 (8)
    for (const m2 of f1moves) for (const m3 of f2moves) pairs.push([m2, m3]);
    for (const m2 of f2moves) for (const m3 of f1moves) pairs.push([m2, m3]);
  }
  return pairs.slice(0, 9);
}

const N_GROUPS = VALID_PAIRS.length;  // 36
const N_SLOTS  = 9;                   // 方块面 1-9
const N_TOTAL  = N_GROUPS * N_SLOTS;  // 324

// Orchestration groups: B→F(24), B→F'(25), B→B(26), B→B'(27)
// These 36 slots compose into a ;-separated string via !orchestrate
const ORCHESTRATE_GROUPS = new Set([24, 25, 26, 27]);

// Per-group block face pairs and reverse lookup
const BLOCK_FACE_BY_GROUP = [];       // [g][s] → [m2, m3]
const BLOCK_FACE_IDX_BY_GROUP = [];   // [g][m2+','+m3] → s
for (let g = 0; g < N_GROUPS; g++) {
  const pairs = buildBlockFacePairs(g);
  BLOCK_FACE_BY_GROUP.push(pairs);
  const map = {};
  pairs.forEach((p, i) => { map[p[0]+','+p[1]] = i; });
  BLOCK_FACE_IDX_BY_GROUP.push(map);
}

/** Group index from (来源面, 当前面) */
function groupIdx(src, cur) {
  const k = src + ',' + cur;
  return VALID_PAIR_IDX.has(k) ? VALID_PAIR_IDX.get(k) : -1;
}
/** (来源面, 当前面) from group index */
function groupMoves(g) { return VALID_PAIRS[g]; }

/** Actual distinct face count for a full gesture */
function gestureFaceCount(g, s) {
  const [m0, m1] = VALID_PAIRS[g];
  const [m2, m3] = BLOCK_FACE_BY_GROUP[g][s];
  return new Set([m0, m1, m2, m3].map(m => m.replace("'", ''))).size;
}

// Build global display order: sort all (group, slot) by total distinct faces
const GLOBAL_ORDER = [];
for (let g = 0; g < N_GROUPS; g++) {
  for (let s = 0; s < N_SLOTS; s++) {
    GLOBAL_ORDER.push({ g, s, faces: gestureFaceCount(g, s) });
  }
}
GLOBAL_ORDER.sort((a, b) => a.faces - b.faces || a.g - b.g || a.s - b.s);

// Build reverse lookup: (groupIdx * N_SLOTS + slotIdx) → global index
const GLOBAL_INDEX_LOOKUP = new Map();
GLOBAL_ORDER.forEach((entry, idx) => {
  GLOBAL_INDEX_LOOKUP.set(entry.g * N_SLOTS + entry.s, idx);
});

/** All supported moves (for import filtering) */
const SUPPORTED = new Set(FACE_MOVES);

/** 4-move array → global index, or -1 if invalid */
function getIndexFromSequence(seq) {
  if (seq.length !== 4) return -1;
  const g = groupIdx(seq[0], seq[1]);
  if (g < 0) return -1;
  const bfKey = seq[2]+','+seq[3];
  const map = BLOCK_FACE_IDX_BY_GROUP[g];
  if (!(bfKey in map)) return -1;
  const s = map[bfKey];
  const key = g * N_SLOTS + s;
  return GLOBAL_INDEX_LOOKUP.has(key) ? GLOBAL_INDEX_LOOKUP.get(key) : -1;
}

/** Global index → 4-move array */
function getSequenceFromIndex(idx) {
  const entry = GLOBAL_ORDER[idx];
  const [m0, m1] = VALID_PAIRS[entry.g];
  const [m2, m3] = BLOCK_FACE_BY_GROUP[entry.g][entry.s];
  return [m0, m1, m2, m3];
}

/** Group display name: "U → F", etc. */
function groupName(groupIdx) {
  const [src, cur] = groupMoves(groupIdx);
  return src + ' → ' + cur;
}

/** Generate 4 colored direction circles as inline SVG */
function moveCirclesSvg(seq) {
  const R = 6, G = 2, H = R*2, W = 4*(R*2) + 3*G;
  let parts = '';
  seq.forEach((m, i) => {
    const cx = R + i*(R*2+G);
    const cy = R;
    const fill = FACE_COLORS[m] || '#888';
    const stroke = FACE_STROKE[m] || '#888';
    const isPrime = m.includes("'");
    parts += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${fill}" stroke="${stroke}" stroke-width="0.7"/>`;
    if (isPrime) {
      // Center black dot for counter-clockwise
      parts += `<circle cx="${cx}" cy="${cy}" r="${R*0.4}" fill="#0d1b2a"/>`;
    }
  });
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="move-circles">${parts}</svg>`;
}

// ================================================================
