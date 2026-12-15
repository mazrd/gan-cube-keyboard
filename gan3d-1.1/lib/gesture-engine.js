/**
 * gesture-engine.js — 魔方手势引擎
 * =========================================
 * 324槽编码/解码、面和面排列、和弦检测
 * 纯数据 + 纯函数: 无 DOM、无 BLE、无 Three.js
 * 双模式: CommonJS + 浏览器全局 (window.GestureEngine)
 */

(function (factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    window.GestureEngine = factory();
  }
})(function () {
  'use strict';

  // ================================================================
  // 1. 面常量
  // ================================================================

  var FACE_MOVES = ['U', "U'", 'D', "D'", 'F', "F'", 'B', "B'", 'R', "R'", 'L', "L'"];
  var FACE_IDX = {};
  for (var _i = 0; _i < FACE_MOVES.length; _i++) FACE_IDX[FACE_MOVES[_i]] = _i;

  var FACE_COLORS = {
    U: '#ffffff', D: '#ffff00', F: '#009b48',
    B: '#0046ad', R: '#b71234', L: '#ff5800',
    "U'": '#ffffff', "D'": '#ffff00', "F'": '#009b48',
    "B'": '#0046ad', "R'": '#b71234', "L'": '#ff5800',
  };

  var FACE_STROKE = {
    U: '#ccc', D: '#ccc', F: '#fff',
    B: '#fff', R: '#fff', L: '#fff',
    "U'": '#ccc', "D'": '#ccc', "F'": '#fff',
    "B'": '#fff', "R'": '#fff', "L'": '#fff',
  };

  // ================================================================
  // 2. 面和面排列 (36 groups)
  // ================================================================

  // 每个 group = (源面 → 当前面) 的有序对
  // U/D/F/B: same face or opposite face; R/L: only opposite-direction same face
  var OPPOSITE = { U: 'D', D: 'U', F: 'B', B: 'F', R: 'L', L: 'R' };
  var VALID_PAIRS = [];
  for (var si = 0; si < FACE_MOVES.length; si++) {
    var src = FACE_MOVES[si];
    var srcBase = src.replace("'", '');
    for (var ci = 0; ci < FACE_MOVES.length; ci++) {
      var cur = FACE_MOVES[ci];
      var curBase = cur.replace("'", '');
      if (srcBase === 'R' || srcBase === 'L') {
        // R/L: only opposite-direction same face (R→R', R'→R, L→L', L'→L)
        if (srcBase === curBase && src !== cur) {
          VALID_PAIRS.push([src, cur]);
        }
      } else {
        // U/D/F/B: same face or opposite face (includes src===cur, e.g. U→U)
        if (srcBase === curBase || OPPOSITE[srcBase] === curBase) {
          VALID_PAIRS.push([src, cur]);
        }
      }
    }
  }
  // U/D:16 + F/B:16 + R/L:4 = 36 groups

  var N_GROUPS = VALID_PAIRS.length; // 36
  var N_SLOTS = 9;                   // 方块面 1-9
  var N_TOTAL = N_GROUPS * N_SLOTS;  // 324

  // 编排组 (24-27: B→F, B→F', B→B, B→B')
  var ORCHESTRATE_GROUPS = new Set([24, 25, 26, 27]);

  // ================================================================
  // 3. 方块面编码 (每个 group 的 9 个 slot)
  // ================================================================

  function buildBlockFacePairs(groupIdx) {
    var pair = VALID_PAIRS[groupIdx];
    var src = pair[0], cur = pair[1];
    var srcNorm = src.replace("'", ''), curNorm = cur.replace("'", '');
    // 面优先级: 源面 > 当前面
    var faces;
    var whiteYellow = (srcNorm === 'U' || srcNorm === 'D');
    var greenBlue = (srcNorm === 'F' || srcNorm === 'B');
    if (!whiteYellow && !greenBlue) {
      // R/L groups: white→yellow→R/L→F/B
      faces = ['U', 'D', 'R', 'L', 'F', 'B'];
    } else if (whiteYellow) {
      // white/yellow → R/L→F/B
      faces = ['U', 'D', 'R', 'L', 'F', 'B'];
    } else {
      // green/blue → R/L→U/D
      faces = ['F', 'B', 'R', 'L', 'U', 'D'];
    }
    var pairs = [];
    var map = {};
    for (var pi = 0; pi < faces.length; pi += 2) {
      var f1 = faces[pi], f2 = faces[pi + 1];
      // Same-face f1 (4) — 二进制顺序: f1→0, f1'→1 (UU→1, UU'→2, U'U→3, U'U'→4)
      pairs.push([f1, f1]);        // 0
      pairs.push([f1, f1 + "'"]);  // 1
      pairs.push([f1 + "'", f1]);  // 2
      pairs.push([f1 + "'", f1 + "'"]); // 3
      // Same-face f2 (4)
      pairs.push([f2, f2]);        // 4
      pairs.push([f2, f2 + "'"]);  // 5
      pairs.push([f2 + "'", f2]);  // 6
      pairs.push([f2 + "'", f2 + "'"]); // 7
      // Opposite-face f1↔f2 (8)
      pairs.push([f1, f2]);        // 8
      pairs.push([f1, f2 + "'"]);  // 9
      pairs.push([f1 + "'", f2]);  // 10
      pairs.push([f1 + "'", f2 + "'"]); // 11
      pairs.push([f2, f1]);        // 12
      pairs.push([f2, f1 + "'"]);  // 13
      pairs.push([f2 + "'", f1]);  // 14
      pairs.push([f2 + "'", f1 + "'"]); // 15
    }
    // Deduplicate by preserving only first occurrence
    var seen = {};
    var deduped = [];
    for (var i = 0; i < pairs.length; i++) {
      var k = pairs[i][0] + ',' + pairs[i][1];
      if (!seen[k]) {
        seen[k] = true;
        deduped.push(pairs[i]);
        map[k] = deduped.length - 1;
      }
    }
    // Truncate to 9 (each group has exactly 9 valid block slots)
    var truncated = deduped.slice(0, N_SLOTS);
    var truncMap = {};
    for (var j = 0; j < truncated.length; j++) {
      truncMap[truncated[j][0] + ',' + truncated[j][1]] = j;
    }
    return { pairs: truncated, map: truncMap };
  }

  // ---- Build once at init ----
  var BLOCK_FACE_BY_GROUP = [];
  var BLOCK_FACE_IDX_BY_GROUP = [];
  for (var g = 0; g < N_GROUPS; g++) {
    var result = buildBlockFacePairs(g);
    BLOCK_FACE_BY_GROUP.push(result.pairs);
    BLOCK_FACE_IDX_BY_GROUP.push(result.map);
  }

  // ================================================================
  // 4. Group 工具函数
  // ================================================================

  function groupMoves(g) { return VALID_PAIRS[g]; }

  function groupIdx(src, cur) {
    for (var i = 0; i < VALID_PAIRS.length; i++) {
      if (VALID_PAIRS[i][0] === src && VALID_PAIRS[i][1] === cur) return i;
    }
    return -1;
  }

  /** Actual distinct face count for a full gesture */
  function gestureFaceCount(g, s) {
    var m2m3 = BLOCK_FACE_BY_GROUP[g][s];
    if (!m2m3) return 4;
    var faces = {};
    faces[VALID_PAIRS[g][0].charAt(0)] = true;
    faces[VALID_PAIRS[g][1].charAt(0)] = true;
    faces[m2m3[0].charAt(0)] = true;
    faces[m2m3[1].charAt(0)] = true;
    return Object.keys(faces).length;
  }

  // ---- Global display order ----
  var GLOBAL_ORDER = [];
  for (var gi = 0; gi < N_GROUPS; gi++) {
    for (var si = 0; si < N_SLOTS; si++) {
      GLOBAL_ORDER.push({ g: gi, s: si, faces: gestureFaceCount(gi, si) });
    }
  }
  GLOBAL_ORDER.sort(function (a, b) {
    return a.faces - b.faces || a.g - b.g || a.s - b.s;
  });

  var GLOBAL_INDEX_LOOKUP = new Map();
  for (var oi = 0; oi < GLOBAL_ORDER.length; oi++) {
    var entry = GLOBAL_ORDER[oi];
    GLOBAL_INDEX_LOOKUP.set(entry.g * N_SLOTS + entry.s, oi);
  }

  // ---- Supported atomic moves ----
  var SUPPORTED = new Set(FACE_MOVES);

  // ================================================================
  // 5. 序列 ↔ 索引 转换
  // ================================================================

  /** 4步手势序列 → 全局索引 (0-323) */
  function getIndexFromSequence(seq) {
    if (!seq || seq.length < 4) return -1;
    var g = groupIdx(seq[0], seq[1]);
    if (g < 0) return -1;
    var map = BLOCK_FACE_IDX_BY_GROUP[g];
    var key = seq[2] + ',' + seq[3];
    if (!(key in map)) return -1;
    return g * N_SLOTS + map[key];
  }

  /** 全局索引 → 4步手势序列 */
  function getSequenceFromIndex(idx) {
    var g = Math.floor(idx / N_SLOTS);
    var s = idx % N_SLOTS;
    if (g >= N_GROUPS || s >= N_SLOTS) return null;
    var pair = VALID_PAIRS[g];
    var blockPair = BLOCK_FACE_BY_GROUP[g][s];
    if (!blockPair) return null;
    return [pair[0], pair[1], blockPair[0], blockPair[1]];
  }

  /** 4步手势 → block slot 编号 (1-9) */
  function getBlockSlot(seq) {
    var g = groupIdx(seq[0], seq[1]);
    if (g < 0) return 1;
    var map = BLOCK_FACE_IDX_BY_GROUP[g];
    var k = seq[2] + ',' + seq[3];
    return (k in map) ? map[k] + 1 : 1;
  }

  /** 检查序列是否合法 (4步, 面都在范围内) */
  function isValidSequence(seq) {
    if (!seq || seq.length !== 4) return false;
    for (var i = 0; i < 4; i++) {
      if (!SUPPORTED.has(seq[i])) return false;
    }
    return getIndexFromSequence(seq) >= 0;
  }

  // ================================================================
  // 6. 和弦检测
  // ================================================================

  /**
   * 创建和弦检测器 (管理缓冲区 + 定时器)
   * @param {number} chordSize - 和弦长度 (默认 4)
   * @param {number} timeoutMs - 超时时间 (默认 800ms)
   * @param {function} onChord - 和弦完成回调: (moves: string[]) => void
   * @param {function} [onMove] - 单步回调: (move: string, buffer: string[]) => void
   * @returns {{ push: function, flush: function, clear: function, getBuffer: function }}
   */
  function createChordDetector(chordSize, timeoutMs, onChord, onMove) {
    chordSize = chordSize || 4;
    timeoutMs = timeoutMs || 800;
    var buffer = [];
    var timer = null;

    var ATOMIC = new Set(['U', "U'", 'R', "R'", 'F', "F'", 'B', "B'", 'L', "L'", 'D', "D'"]);

    function flush() {
      if (buffer.length === 0) return;
      var chord = buffer.slice(); // copy
      buffer = [];
      if (timer) { clearTimeout(timer); timer = null; }
      onChord(chord);
    }

    function push(move) {
      if (!ATOMIC.has(move)) return;
      buffer.push(move);
      if (timer) { clearTimeout(timer); timer = null; }
      if (onMove) onMove(move, buffer);
      if (buffer.length >= chordSize) {
        flush();
      } else {
        timer = setTimeout(flush, timeoutMs);
      }
    }

    function clear() {
      buffer = [];
      if (timer) { clearTimeout(timer); timer = null; }
    }

    function getBuffer() { return buffer.slice(); }

    return { push: push, flush: flush, clear: clear, getBuffer: getBuffer };
  }

  // ================================================================
  // 7. 公开 API
  // ================================================================

  return {
    FACE_MOVES: FACE_MOVES,
    FACE_IDX: FACE_IDX,
    FACE_COLORS: FACE_COLORS,
    FACE_STROKE: FACE_STROKE,
    VALID_PAIRS: VALID_PAIRS,
    N_GROUPS: N_GROUPS,
    N_SLOTS: N_SLOTS,
    N_TOTAL: N_TOTAL,
    ORCHESTRATE_GROUPS: ORCHESTRATE_GROUPS,
    BLOCK_FACE_BY_GROUP: BLOCK_FACE_BY_GROUP,
    BLOCK_FACE_IDX_BY_GROUP: BLOCK_FACE_IDX_BY_GROUP,
    GLOBAL_ORDER: GLOBAL_ORDER,
    GLOBAL_INDEX_LOOKUP: GLOBAL_INDEX_LOOKUP,
    SUPPORTED: SUPPORTED,

    groupMoves: groupMoves,
    groupIdx: groupIdx,
    gestureFaceCount: gestureFaceCount,
    getIndexFromSequence: getIndexFromSequence,
    getSequenceFromIndex: getSequenceFromIndex,
    getBlockSlot: getBlockSlot,
    isValidSequence: isValidSequence,

    createChordDetector: createChordDetector,
  };
});
