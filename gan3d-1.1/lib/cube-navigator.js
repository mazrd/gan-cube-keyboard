/**
 * cube-navigator.js — 递归 CUBE 快捷键存储 & 流式手势导航引擎
 * =============================================================
 * 让快捷键存储本身成为一个「体→面→块」递归下钻的树:
 *
 *   体 (CubeNode) → 6 面 → 每面 9 块 → 每个块又可作为下一级「体」递归展开
 *
 * 手势语法 (原子动作为单位, 流式逐步推进导航状态机, 不再是固定 4 步和弦):
 *
 *   [选面]  [选块]  [选面]  [选块] ... [执行/返回/切模式]
 *    F'     5       B      3           R
 *
 *   原子动作  | 职责
 *   ---------|--------------------------------------------------
 *   F/F' B/B' L/L' | 选「面」: 6 个取值正好对上 6 个面 (映射见 FACE_SELECT_MAP)
 *   U/U' D/D' 两动一组 | 编码数字 1-9: 4 种取值(U,U',D,D')×2动 = 16, 取前 9 → 选「块」
 *   R   | 执行/选中当前块的语义 (子体→下钻; 叶子→触发动作)
 *   R'  | 返回上一层 / 取消
 *
 * 纯数据 + 纯函数: 无 DOM、无 BLE、无依赖
 * 双模式: CommonJS + 浏览器全局 (window.CubeNavigator)
 */

(function (factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    window.CubeNavigator = factory();
  }
})(function () {
  'use strict';

  // ================================================================
  // 1. 常量
  // ================================================================

  // 6 个面
  var FACES = ['U', 'D', 'F', 'B', 'R', 'L'];

  // ================================================================
  // 统一 token 语法: 每个语义单元 = 固定 2 个原子动作
  //   选面 = 2动 (都 ∈ {F,F',B,B',L,L'})  → 面
  //   选块 = 2动 (都 ∈ {U,U',D,D'})       → 数字 1-9
  //   特殊命令 = R R' (恰好2动) + 数字1-9 (2动) → 共 4 动
  // ================================================================

  // 选块：每个原子动作取值 (U/U'/D/D')
  var DIGIT_VALUE = { 'U': 0, "U'": 1, 'D': 2, "D'": 3 };
  var DIGIT_LABEL = { 'U': 'U(0)', "U'": "U'(1)", 'D': 'D(2)', "D'": "D'(3)" };
  var DIGIT_MOVES = Object.keys(DIGIT_VALUE);  // 4 个选块动作

  // 数字 1-9 → 选块手势 (两动)。显式表 (用户指定):
  //   1:UU, 2:UU', 3:U'U, 4:U'U', 5:DD, 6:DD', 7:D'D, 8:D'D', 9:UD
  var BLOCK_MOVES_BY_DIGIT = [
    null,                               // 占位 (0 不用)
    ['U', 'U'],   // 1
    ['U', "U'"],  // 2
    ["U'", 'U'],  // 3
    ["U'", "U'"], // 4
    ['D', 'D'],   // 5
    ['D', "D'"],  // 6
    ["D'", 'D'],  // 7
    ["D'", "D'"], // 8
    ['U', 'D']    // 9
  ];
  var DIGIT_BY_BLOCK_MOVES = {};       // "UU" → 1, "UU'" → 2 ...
  BLOCK_MOVES_BY_DIGIT.forEach(function (pair, digit) {
    if (pair) DIGIT_BY_BLOCK_MOVES[pair[0] + '' + pair[1]] = digit;
  });

  // 选面：6 个面选择原子动作 (2 动一组)
  //   U=U U, D=D D, F=F F, B=B B, R=U'U', L=D'D'
  var FACE_SELECT_MAP = {
    'U U': 'U', "D D": 'D',
    'F F': 'F', 'B B': 'B',
    "U' U'": 'R', "D' D'": 'L'
  };
  var FACE_SELECT_MOVES = Object.keys(FACE_SELECT_MAP);
  var FACE_SELECT_ATOMS = ['U', 'D', 'F', 'B', "U'", "D'"]; // 6 个面选择原子

  // 块数字编码轴：当前面所在轴 (只有 U/D 轴 和 F/B 轴; RL 轴已取消)
  // 块数字 1-9 用该轴两个面 (A, C) 编码: 1=AA 2=AA' 3=A'A 4=A'A' 5=CC 6=CC' 7=C'C 8=C'C' 9=AC
  //   U/D/R/L 面都用 U/D 轴; F/B 面用 F/B 轴
  var BLOCK_AXIS_BY_FACE = {
    'U': { A: 'U', C: 'D' }, 'D': { A: 'U', C: 'D' },
    'F': { A: 'F', C: 'B' }, 'B': { A: 'F', C: 'B' },
    'R': { A: 'U', C: 'D' }, 'L': { A: 'U', C: 'D' }
  };
  // 给定 face → 块数字轴的两面
  function blockAxis(face) {
    var ax = BLOCK_AXIS_BY_FACE[face] || BLOCK_AXIS_BY_FACE['U'];
    return ax;
  }
  // 给定轴 (A,C) 和原子 (a,b) → 块数字 1-9 或 0
  function digitsForAxis(A, C, a, b) {
    var Ap = A + "'", Cp = C + "'";
    var key = a + '' + b;
    var m = {};
    m[A + A] = 1; m[A + Ap] = 2; m[Ap + A] = 3; m[Ap + Ap] = 4;
    m[C + C] = 5; m[C + Cp] = 6; m[Cp + C] = 7; m[Cp + Cp] = 8;
    m[A + C] = 9;
    return m[key] || 0;
  }
  // 原子是否属于该轴 (a 是 A/A'/C/C' 之一)
  function atomInAxis(ax, a) {
    var A = ax.A, C = ax.C;
    return a === A || a === (A + "'") || a === C || a === (C + "'");
  }

  // 特殊命令前缀: 恰好两动 (R, R')
  var SPECIAL_PREFIX = ['R', "R'"];
  var SPECIAL_PREFIX_KEY = 'R' + "R'";   // "RR'"
  // R R' 后的数字 1-9 → 命令
  var SPECIAL_COMMANDS = {
    1: 'execute',   // 执行/选中: 子体→下钻, 叶子→触发
    2: 'descend',   // 仅下钻子体
    3: 'back',      // 返回上一层
    4: 'root',      // 回根
    5: 'vocabtable',// 2D 词汇表 (Excel): 列=面(横坐标), 行=块(纵坐标), 交点词绑到当前格 (原 cancel 已替换)
    6: 'export-tree', // 📤 导出 = 把当前缓冲区写回它的来源文件 (与网页底栏导出按钮同功能, 不新建文件)
    7: 'repeat-last', // ↻ 重复执行上一个历史方块 (原 'bind' 绑定模式 — 客户端已移除菜单 ✗ 此格闲置→改用途)
    8: 'bindtext',  // 文本/语音绑定: 弹输入框, 把内容直接绑到当前选中的3D块
    9: 'export-vocab'// 📤 导出全树词汇到 vocab-table.xlsx (一次添加, 多次复用)
  };
  var SPECIAL_COMMAND_LABEL = {
    'execute': '执行/下钻', 'descend': '进入', 'back': '返回',
    'root': '回根', 'cancel': '取消', 'toggle-mode': '切模式',
    'repeat-last': '↻ 重复上一个方块', 'bind': '绑定模式(已废弃)',
    'bindtext': '文本/语音绑定', 'export-tree': '导出(写回来源文件)', 'clear-action': '清除动作',
      'toggle-panel': '展开/收起按钮面板' 
  };

  var N_BLOCK = 9;   // 每面 9 块
  // 进入子体(下钻/新建子体)后默认的当前面 (先前为 F)；可按需改 U/D/F/B/R/L
  var SUB_DEFAULT_FACE = 'U';
  // 状态机内部缓冲
  var TOKEN_EMPTY = 0, TOKEN_DIGIT = 1, TOKEN_FACE = 2, TOKEN_SPECIAL = 3, TOKEN_INVALID = 4, TOKEN_VIEWSPECIAL = 5;
  var TOKEN_JUMP = 6;   // 跳层前缀 F'B' (仅 expectBlock=false 时生效, 不占用 F/B 面的选块数字)

  // ================================================================
  // 2. 数据结构
  // ================================================================

  // 空槽位
  function emptySlot() {
    return { type: 'empty', label: '' };
  }
  // 新「体」(CubeNode): 6 面 × 9 块
  // kind: 'root' | 'folder' | 'mode' | 'category'
  function newCube(label, kind) {
    var n = { meta: { label: label || '仓库', kind: kind || 'folder', seeded: false }, faces: {} };
    FACES.forEach(function (f) { n.faces[f] = []; for (var i = 0; i < N_BLOCK; i++) n.faces[f].push(emptySlot()); });
    return n;
  }

  // ---- 序列化 / 反序列化 (递归) ----
  function serialize(node) {
    if (!node) return null;
    var out = { meta: node.meta ? { label: node.meta.label, kind: node.meta.kind } : {}, faces: {} };
    FACES.forEach(function (f) {
      // 🛡 兜底: 面必须是 9 槽 (数组被 filter/删减压紧时补齐, 防客户端稀疏数组崩溃)
      var src = node.faces[f] || [];
      var arr9 = [];
      for (var _i = 0; _i < 9; _i++) arr9.push(src[_i] || { type: 'empty', label: '' });
      node.faces[f] = arr9;
      out.faces[f] = arr9.map(function (s) {
        if (!s || s.type === 'empty') {
          // 空槽也可能带 ● 圆点自设色 (标记空位也合法)
          if (s && s.dot !== undefined) return { type: 'empty', label: '', dot: s.dot };
          return { type: 'empty', label: '' };
        }
        var o = {
          type: s.type,
          label: s.label || ''
        };
        // 叶子动作
        if (s.action !== undefined) o.action = s.action;
        if (s.ref !== undefined) o.ref = s.ref;
        // 🔗 统一方块模型: 超链接 / 属性 (随树持久化)
        if (s.link !== undefined) o.link = s.link;
        if (s.attrs !== undefined) o.attrs = s.attrs;
        if (s.sound !== undefined) o.sound = s.sound;
        if (s.image !== undefined) o.image = s.image;
        if (s.dot !== undefined) o.dot = s.dot;        // ● 右上角圆点自设色 (green/yellow/red)
        // 子体递归
        if (s.sub) o.sub = serialize(s.sub);
        return o;
      });
    });
    return out;
  }
  function deserialize(obj) {
    if (!obj || !obj.faces) return newCube('仓库', 'root');
    var node = { meta: obj.meta || { label: '仓库', kind: 'folder' }, faces: {} };
    FACES.forEach(function (f) {
      var arr = obj.faces[f] || [];
      node.faces[f] = [];
      for (var i = 0; i < N_BLOCK; i++) {
        var s = arr[i] || { type: 'empty', label: '' };
        if (s && s.type !== 'empty') {
          var o = { type: s.type, label: s.label || '' };
          if (s.action !== undefined) o.action = s.action;
          if (s.ref !== undefined) o.ref = s.ref;
          if (s.link !== undefined) o.link = s.link;
          if (s.attrs !== undefined) o.attrs = s.attrs;
          if (s.sound !== undefined) o.sound = s.sound;
          if (s.image !== undefined) o.image = s.image;
          if (s.dot !== undefined) o.dot = s.dot;      // ● 圆点色
          if (s.sub) o.sub = deserialize(s.sub);
          node.faces[f].push(o);
        } else {
          var _es = emptySlot();
          if (s && s.dot !== undefined) _es.dot = s.dot;   // ● 空槽圆点色
          node.faces[f].push(_es);
        }
      }
    });
    return node;
  }

  // ================================================================
  // 3. 手势解析 (数字 / 面)
  // ================================================================

  /**
   * 两动一组编码数字 1-9
   * @param {string} a 第一个数字原子动作 (U/U'/D/D')
   * @param {string} b 第二个数字原子动作
   * @returns {number} 1-9, 或 0 表示非法编码
   */
  function encodeDigit(a, b) {
    if (a === undefined || b === undefined) return 0;
    if (!(a in DIGIT_VALUE) || !(b in DIGIT_VALUE)) return 0;
    var k = a + '' + b;
    return DIGIT_BY_BLOCK_MOVES[k] || 0;   // 显式表查数字 (未列入则为 0/非法)
  }

  /** 数字原子动作集合判定 */
  function isDigitAtom(m) { return m in DIGIT_VALUE; }

  /** 面选择原子动作集合判定 (F/F'/B/B'/L/L') */
  function isFaceSelectAtom(m) { return FACE_SELECT_ATOMS.indexOf(m) >= 0; }

  /** 特殊命令前缀原子判定 (R 或 R') */
  function isSpecialAtom(m) { return m === 'R' || m === "R'"; }

  /** 两动该是哪种 token (face token 依据新 FACE_SELECT_MAP; block 由 face 轴判定, 在 step 内处理) */
  function classifyToken(a, b) {
    // 特殊前缀 R R'
    if (a === 'R' && b === "R'") return TOKEN_SPECIAL;
    // 视角切换前缀 R' R (R撇 R)
    if (a === "R'" && b === 'R') return TOKEN_VIEWSPECIAL;
    // 跳层前缀 U U撇 (爆炸图/快速回溯; 仅 expectBlock=false 时生效, expectBlock 时仍是选块数字2)
    if (a === 'U' && b === "U'") return TOKEN_JUMP;
    // 选面: k 在 FACE_SELECT_MAP 中 (U U,D D,F F,B B,U'U',D'D')
    if (a !== undefined && b !== undefined) {
      var k = a + ' ' + b;
      if (k in FACE_SELECT_MAP) return TOKEN_FACE;
    }
    return TOKEN_INVALID;
  }

  /** 两动 token → 数字 (选块) (based on face 的轴) 或 0 */
  function tokenToDigit(a, b, face) {
    var ax = blockAxis(face || 'U');
    if (!atomInAxis(ax, a) || !atomInAxis(ax, b)) return 0;
    return digitsForAxis(ax.A, ax.C, a, b);
  }

  /** 命令数字 (RR'/R'R 后的数字 1-9): 固定用 U/D 轴标准编码 (与 face 无关) */
  function cmdDigit(a, b) {
    return digitsForAxis('U', 'D', a, b);
  }

  /** 两动 token → 面 (选面) 或 null */
  function tokenToFace(a, b) {
    var k = a + ' ' + b;
    return FACE_SELECT_MAP[k] || null;
  }

  /** 面 → 其选面 token (两动) 或 null */
  function faceSelectMoveFor(face) {
    while (typeof face === 'object' && face != null) { /* 兼容调用 */ }
    for (var k in FACE_SELECT_MAP) {
      if (FACE_SELECT_MAP[k] === face) return { a: k.split(' ')[0], b: k.split(' ')[1] };
    }
    return null;
  }

  /** 块编号 → 选块 token (两动), based on face 轴 */
  function blockToDigitMoves(block, face) {
    if (!(block >= 1 && block <= 9)) return null;
    var ax = blockAxis(face || 'U');
    var A = ax.A, C = ax.C, Ap = A + "'", Cp = C + "'";
    var tbl = [
      null, [A, A], [A, Ap], [Ap, A], [Ap, Ap],
      [C, C], [C, Cp], [Cp, C], [Cp, Cp], [A, C]
    ];
    var pair = tbl[block];
    return pair ? { a: pair[0], b: pair[1] } : null;
  }
  // ================================================================
  // 4. 导航状态机
  // ================================================================

  /**
   * 创建导航器 (流式消耗原子动作)
   * @param {CubeNode} root 根节点
   * @returns 导航器对象
   *
   * 语义:
   *   select-face 动作 (F/F'/B/B'/L/L') → 切换当前节点的当前面 并 选中该面第1块 (或保持已选块)
   *   数字动作 (U/U'/D/D' 两动) → 选中当前面的第 N 块
   *   R   → 执行: 选中块是子体 → 下钻; 是叶子动作 → 触发 (返回 {executed});
   *         选中块是 mode → 返回 {mode} 供上层切换; 空块 → 返回 {empty}
   *   R'  → 返回上一层 (栈弹出)。栈空则不动作
   */
  function createNavigator(root) {
    var state = {
      root: root || newCube('仓库', 'root'),
      stack: [],     // [{node, face, selected}]  — 当前层 = 栈顶 (无栈时 = root)
      tokBuf: [],    // 当前未满的 token 缓冲 (最多 2 个原子动作)
      awaitSpecial: false, awaitLL: false, awaitLL2: false, awaitJump: false, // 已收到前缀, 等待数字 token (命令)
      selMem: {},        // 🎯 选中光圈记忆: "模式|树|层" → { face, block, trail[] }
      mode: 'action',    // 当前 UI 模式 (影响记忆分区)
      treeTag: 'main',   // 当前树标识 (main / vocab / file / bind / slot)
      awaitView: false,    // 已收到 R' R 前缀, 等待数字 token (视角 1-6)
      expectBlock: false,  // 已选面, 期待后 2 动为块 (4 手势一组: 面+块)
      lastTokenEvent: '',
      cmd: null,     // 最近一次特殊命令 ({name, digit})
      lastActivity: Date.now(), // 最后一步动作时间 (用于超时清半截 token / 回根)
      timeouts: { partialMs: 0, resetMs: 0 }, // 0=禁用; 由 server 配置
    };
    // 根层占位
    reset();

    // ══════════════════════════════════════════════════════════
    // 🎯 选中光圈记忆: key = 模式 | 树 | 层  → { face, block, trail[] }
    //    · 不同模式 (action/vocab/emacs/...) 各自独立
    //    · 不同层 (根 / 每个子体路径) 各自独立
    //    · trail = 该 (模式,层) 下的历史轨迹 (最近 24 个, 去重相邻)
    // ══════════════════════════════════════════════════════════
    function layerKey() {
      var kk = '';
      for (var i = 1; i < state.stack.length; i++) {
        var sg = state.stack[i].segment;
        if (sg) kk += (kk ? '>' : '') + sg.face + sg.block;
      }
      return kk;   // '' = 根层
    }
    function memKey() {
      // 🎯 只按 (树|层) 记忆 — 与模式无关: 同一个方块在哪个模式/层下都有独立光圈记忆
      return (state.treeTag || 'main') + '|' + layerKey();
    }
    function rememberSel() {
      try {
        if (!state.selMem) state.selMem = {};
        var f = curFace(), b = curSelected();
        if (!f || !(b >= 1 && b <= 9)) return;
        var k = memKey();
        var rec = state.selMem[k] || { trail: [] };
        rec.face = f; rec.block = b; rec.ts = Date.now();
        if (!rec.trail) rec.trail = [];
        var last = rec.trail[rec.trail.length - 1];
        if (!last || last.face !== f || last.block !== b) {
          rec.trail.push({ face: f, block: b });
          if (rec.trail.length > 24) rec.trail.shift();
        }
        state.selMem[k] = rec;
        // 🧹 防堆积: key=(树|层) 只增不减 (每进过一层留一条) → 超过 400 条淘汰最久未用的
        var _ks = Object.keys(state.selMem);
        if (_ks.length > 400) {
          _ks.sort(function (a, b) { return ((state.selMem[a] && state.selMem[a].ts) || 0) - ((state.selMem[b] && state.selMem[b].ts) || 0); });
          for (var _ri = 0; _ri < _ks.length - 400; _ri++) delete state.selMem[_ks[_ri]];
        }
      } catch (e) {}
    }
    function restoreSel() {
      try {
        var rec = state.selMem && state.selMem[memKey()];
        if (!rec || !rec.face) return false;
        if (curEntry()) curEntry().face = rec.face;
        if (rec.block >= 1 && rec.block <= 9) setCurSelected(rec.block);
        return true;
      } catch (e) { return false; }
    }
    function selTrail() {
      try { var rec = state.selMem && state.selMem[memKey()]; return (rec && rec.trail) ? rec.trail.slice() : []; }
      catch (e) { return []; }
    }
    function selMemDump() {
      try {
        var out = {};
        Object.keys(state.selMem || {}).forEach(function (k) { var r = state.selMem[k]; out[k] = { face: r.face, block: r.block, n: (r.trail || []).length }; });
        return out;
      } catch (e) { return {}; }
    }

    function curEntry() {
      return state.stack[state.stack.length - 1];
    }
    function curNode() {
      return curEntry() ? curEntry().node : state.root;
    }
    function curFace() {
      return curEntry() ? curEntry().face : 'U';
    }
    function curSlots() {
      return curNode().faces[curFace()] || [];
    }
    function curSelected() {
      var e = curEntry(); return e ? e.selected : (state.rootSelected || 1);
    }
    function setCurSelected(s) {
      if (curEntry()) curEntry().selected = s;
      else state.rootSelected = (s >= 1 && s <= N_BLOCK) ? s : 1;
    }
    function clearTokBuf() { state.tokBuf = []; state.awaitSpecial = false; state.awaitView = false; state.awaitJump = false; state.expectBlock = false; }

    /**
     * 记录一步动作, 并返回是否需要清理半截 token (前一步与当前步间隔 > partialMs).
     * 返回 true 时调用方应清空半截 token 再处理当前 move (由 step 内部完成).
     */
    function _touch() {
      var now = Date.now();
      var gap = now - state.lastActivity;
      // ⚠️ partialMs = 0 表示「禁用过期」(与 setTimeouts/expireTimeout 语义一致)
      //    漏掉 >0 判断的话 0 会变成「永远过期」→ 每一动都清半截 token
      var stalePartial = state.timeouts.partialMs > 0 && state.partialStart && (now - state.partialStart) > state.timeouts.partialMs;
      state.lastActivity = now;
      return stalePartial;
    }
    function _markPartial() {
      if (state.tokBuf.length === 0 || state.awaitSpecial || state.awaitView) state.partialStart = Date.now();
    }
    function _markComplete() { state.partialStart = null; }

    /**
     * 超时检查: 距上次动作超过 resetMs 则回根; 超过 partialMs 则清半截 token.
     * @returns {{clearedPartial:boolean, resetRoot:boolean}}
     */
    function expireTimeout(now) {
      now = now || Date.now();
      var r = { clearedPartial: false, resetRoot: false };
      var ms = now - state.lastActivity;
      if (state.timeouts.resetMs > 0 && ms > state.timeouts.resetMs) {
        state.stack = [{ node: state.root, face: 'U', selected: 1 }];
        clearTokBuf();
        state.partialStart = null;
        state.lastActivity = now;
        r.resetRoot = true;
        return r;
      }
      if (state.timeouts.partialMs > 0 && state.tokBuf.length > 0 && state.partialStart &&
          (now - state.partialStart) > state.timeouts.partialMs) {
        clearTokBuf();
        state.partialStart = null;
        r.clearedPartial = true;
      }
      return r;
    }

    /** 配置超时 (由 server 端调用): {partialMs, resetMs} */
    function setTimeouts(partialMs, resetMs) {
      state.timeouts.partialMs = (typeof partialMs === 'number' && partialMs > 0) ? partialMs : 0;
      state.timeouts.resetMs = (typeof resetMs === 'number' && resetMs > 0) ? resetMs : 0;
      return state.timeouts;
    }

    function reset() {
      state.stack = [{ node: state.root, face: 'U', selected: 1 }];
      clearTokBuf();
      return snapshot();
    }

    /** 面包屑: 根标签 + 每层「面字母+块数字」 (如 动作库 › F2 › R5) */
    function _breadcrumb() {
      var parts = [];
      state.stack.forEach(function (e, i) {
        if (i === 0) {
          parts.push(e.node.meta.label || '仓库');
        } else if (e.segment && e.segment.face && e.segment.block) {
          parts.push((e.segment.face || '') + (e.segment.block || ''));   // 面字母+块数字
        } else {
          parts.push(e.node.meta.label || '体');
        }
      });
      return parts.join(' › ') || '仓库';
    }

    /** 当前层快照 (供 UI 显示 / 上报) */
    function snapshot() {
      var n = curNode(), face = curFace(), sel = curSelected();
      var slots = curSlots().map(function (s, i) {
        if (!s) s = { type: 'empty' };   // 🛡 防御: null 槽位按空块处理 (历史数据/外部写入可能存 null)
        var o = { idx: i + 1, type: s.type, label: s.label || '' };
        if (s.action !== undefined) o.action = s.action;
        if (s.ref !== undefined) o.ref = s.ref;
        if (s.sub) o.sub = true;
        return o;
      });
      var path = [];
      state.stack.forEach(function (e, i) {
        if (i > 0 && e.segment) path.push({ face: e.segment.face, block: e.segment.block });
      });
      return {
        depth: state.stack.length,
        nodeLabel: (n.meta && n.meta.label) || '',
        nodeKind: (n.meta && n.meta.kind) || '',
        face: face,
        faceSelectMove: faceSelectMoveFor(face),
        selected: sel,
        selectedSlot: slots[sel - 1] || null,
        slots: slots,
        crumb: _breadcrumb(),
        atRoot: state.stack.length === 1,
        path: path,          // 当前导航绝对路径 (root 后逐层 {face,block})
        mode: state.mode || 'action',
        treeTag: state.treeTag || 'main',
        layerKey: layerKey(),
        trail: selTrail(),   // 🎯 该(模式,层) 下的历史轨迹
        tokBuf: state.tokBuf.slice(),
        awaitSpecial: !!state.awaitSpecial,
        awaitView: !!state.awaitView,
        lastCmd: state.cmd ? JSON.parse(JSON.stringify(state.cmd)) : null,
      };
    }

    /** 执行「选中块」的默认语义: 子体→下钻; 叶子→触发; mode→切模式; 空→empty */
    /**
     * 对选中块做「执行/下钻」两态处理:
     *   execute (默认): 有 action → 触发; 否则有 sub → 下钻; 
     *   descend (forceDescend): 有 sub → 下钻; 否则有 action → 触发;
     *   mode 块 → 返回 {mode}。空块 → empty。
     * 一个块可同时有 action 与 sub (两态), 用命令区分触发还是下钻。
     */
    function actOnSelected(forceDescend) {
      var sel = curSelected();
      // 无有效选中块(如 cancel 后 sel=0/越界)时不生成非法 segment:
      // 否则会造出 F0 这类坏段 → 前端 nodeAt 解析失败 → 3D 回落成“仓库根”
      if (sel < 1 || sel > 9) {
        return { event: 'empty' };
      }
      var slot = curSlots()[sel - 1];
      var res = { event: 'empty' };
      var _seg = { face: curFace(), block: sel };   // 记录到达子体的 (面,块) 段
      // 子体位置记忆: 下钻恢复上次面/格, 返回时保存 (记住上一个面)
      var _childKey = (function () {
        try {
          var p = getNavPath();
          return p.map(function (sg) { return sg.face + sg.block; }).join('>') + '>' + curFace() + sel;
        } catch (e) { return null; }
      })();
      function restoreChildFace(base) {
        if (_childKey && state.childMem && state.childMem[_childKey]) {
          base.face = state.childMem[_childKey].face;
          base.selected = state.childMem[_childKey].selected;
        }
        return base;
      }
      if (!slot || slot.type === 'empty') {
        // 空块 + 下钻(RR' 2) → 自动创建空子体并进入
        if (forceDescend) {
          // 🏷 子体名继承方块名 (没有才用「子体」) —— 子体与方块同上同一个名字,
          //    进层后标题/面包屑才是用户认识的那个名字, 而不是干巴巴的「子体」
          var _eNm = String((slot && slot.label) || '子体').slice(0, 24);
          var emptyNewSub = newCube(_eNm, 'folder');
          curSlots()[sel - 1] = { type: 'folder', label: _eNm, sub: emptyNewSub };
          var _r1 = restoreChildFace({ face: SUB_DEFAULT_FACE, selected: 1 });
          state.expectBlock = false; state.tokBuf = []; state.partialStart = null; state.stack.push({ node: emptyNewSub, face: _r1.face, selected: _r1.selected, segment: _seg });
          res.event = 'descend'; res.node = emptyNewSub; res.created = true;
        } else res.event = 'empty';
      }
      else if (slot.type === 'mode') { res.event = 'mode'; res.mode = slot.ref; }
      else {
        var hasAction = slot.action !== undefined && slot.action !== '';
        var hasSub = !!slot.sub;
        if (forceDescend) {
          // 仅下钻: 优先 sub, 若无 sub 则自动创建空子体并进入 (RR' 2)
          if (hasSub) {
            var _r2 = restoreChildFace({ face: SUB_DEFAULT_FACE, selected: 1 });
            state.expectBlock = false; state.tokBuf = []; state.partialStart = null; state.stack.push({ node: slot.sub, face: _r2.face, selected: _r2.selected, segment: _seg });
            restoreSel();   // 🎯 进入该层: 恢复上次光圈位置 (按模式/树/层)
            res.event = 'descend'; res.node = slot.sub; res.created = false;
          }
          else {
            // 🏷 自动建子体: 子体名继承该方块名 (无名字才用「子体」)
            var newSub = newCube(String(slot.label || '子体').slice(0, 24), 'folder');
            slot.sub = newSub;
            var _r3 = restoreChildFace({ face: SUB_DEFAULT_FACE, selected: 1 });
            state.expectBlock = false; state.tokBuf = []; state.partialStart = null; state.stack.push({ node: newSub, face: _r3.face, selected: _r3.selected, segment: _seg });
            res.event = 'descend'; res.node = newSub; res.created = true;
          }
        } else {
          // 执行/下钻: 优先 action, 回退 sub
          if (hasAction) { res.event = 'execute'; res.action = slot.action; res.label = slot.label; }
          else if (hasSub) {
            var _r4 = restoreChildFace({ face: SUB_DEFAULT_FACE, selected: 1 });
            state.expectBlock = false; state.tokBuf = []; state.partialStart = null; state.stack.push({ node: slot.sub, face: _r4.face, selected: _r4.selected, segment: _seg });
            res.event = 'descend'; res.node = slot.sub;
          }
          else res.event = 'empty';
        }
      }
      return res;
    }

    /**
     * 推进一个原子动作. 统一 token 语法 (每 2 动一个语义单元, 特殊命令 = R R' + 数字 = 4 动).
     * @param {string} move 原子动作 (U,U',D,D',F,F',B,B',R,R',L,L')
     * @returns {{snapshot:object, event:string, ...}}
     *   event: 'face'|'block'|'special-wait'|'execute'|'descend'|'back'|'root'|'cancel'|'mode'|'empty'|'invalid'|'need-more'
     */
    // 工厂级: 当前导航绝对路径 (修复: 之前只有 API 属性, 内部调用全部静默失败)
    function getNavPath() {
        var p = [];
        state.stack.forEach(function (e, i) {
            if (i > 0 && e.segment && e.segment.block >= 1 && e.segment.block <= 9) p.push({ face: e.segment.face, block: e.segment.block });
        });
        return p;
    }
    function _stepCore(move) {
      move = String(move);
      var r = { snapshot: snapshot() };

      // 原子动作合法性
      var ATOMIC = { 'U':1,"U'":1,'D':1,"D'":1,'F':1,"F'":1,'B':1,"B'":1,'R':1,"R'":1,'L':1,"L'":1 };
      if (!(move in ATOMIC)) { clearTokBuf(); state.partialStart = null; r.event = 'invalid'; r.snapshot = snapshot(); return r; }

      // 超时: 上一步与本步间隔过久, 清掉上一段的半截 token (防把新 token 拼接成旧半截)
      if (_touch()) {
        clearTokBuf();
        state.partialStart = null;
        r.staleCleared = true;
      }

      // 视角切换进行中 (已吃 R' R), 当前 move 属于视角数字第一动
      if (state.awaitView) {
        if (!isDigitAtom(move)) {
          // 非数字 -> 取消视角前缀, 当作普通 token 首动
          state.awaitView = false; state.tokBuf = [move]; state.partialStart = Date.now();
        } else {
          state.tokBuf.push(move);
          if (state.tokBuf.length >= 2) {
            var vd = cmdDigit(state.tokBuf[0], state.tokBuf[1]);
            state.tokBuf = []; state.awaitView = false; state.partialStart = null;
            if (vd === 7) {
              // R'R 7 → 🧩 工作区 (存放不同功能但常一起用的方块; 再按一次退出并保存)
              //   ⚠️ 原为"绑定模式", 与 RR'+7 重复 → 让位给工作区; 绑定模式仍可用 RR'+7
              r.event = 'work';
              r.snapshot = snapshot(); return r;
            }
            // 🪟 8 = 显示/隐藏 魔方键盘浮窗 (屏幕中央, 透明背景只显示 3D 魔方; 插件客户端收到 toggle-overlay 切换)
            //   ⚠️ 原「哲学阐释」的 R'R+8 让位给浮窗开关 (用户要求: R'R+8 控制显示和隐藏)
            if (vd === 8) {
              r.event = 'toggle-overlay';
              r.face = curFace(); r.block = curSelected(); r.selected = curSelected();
              r.snapshot = snapshot(); return r;
            }
            // 🔗 9 = 链接 (两态: 无标记→标记目标; 有标记→当前块链接到它) — 原 8/9 成对, 8 让位给哲学阐释
            if (vd === 9) {
              // 🔽 展开/收起网页底部按钮面板 (原 linknow 链接: 改由手势让位给面板开关)
              r.event = 'toggle-panel';
              r.face = curFace(); r.block = curSelected(); r.selected = curSelected();
              r.snapshot = snapshot(); return r;
            }
            if (vd < 1 || vd > 6) { r.event = 'invalid'; r.snapshot = snapshot(); return r; }
            // vd ∈ 1..6 → 视角索引 VIEWS6[vd-1] (1..4 四角等轴, 5=U 面, 6=D 面)
            r.view = vd - 1; r.event = 'view';
            r.snapshot = snapshot(); return r;
          }
          if (!state.partialStart) state.partialStart = Date.now();
          r.event = 'view-part1'; r.snapshot = snapshot(); return r;
        }
      }

      // 跳层命令进行中 (已吃 F'B'), 当前 move 属于数字组第一动
      if (state.awaitJump) {
        if (!isDigitAtom(move)) {
          state.awaitJump = false;
          state.tokBuf = [move];
          state.partialStart = Date.now();
        } else {
          state.tokBuf.push(move);
          if (state.tokBuf.length >= 2) {
            var jd = cmdDigit(state.tokBuf[0], state.tokBuf[1]);
            state.tokBuf = []; state.awaitJump = false; state.partialStart = null;
            if (jd <= 2) { r.event = 'invalid'; r.snapshot = snapshot(); return r; }   // 数字1、2 保留 (浮窗已改为 R'R+8)
            var lv = Math.max(0, Math.min(jd - 3, state.stack.length - 1));   // 数字3-9 → 第1-7层, 超深钳到当前层
            while (state.stack.length - 1 > lv) state.stack.pop();
            state.cmd = { name: 'jump-layer', digit: jd };
            r.event = 'jump-layer'; r.level = lv; r.snapshot = snapshot(); return r;
          }
          if (!state.partialStart) state.partialStart = Date.now();
          r.event = 'jump-part1'; r.snapshot = snapshot(); return r;
        }
      }

      // 特殊命令进行中 (已吃 R R'), 当前 move 属于数字组第一动
      if (state.awaitSpecial) {
        if (!isDigitAtom(move)) {
          // 非数字 -> 取消特殊前缀, 当作普通 token 首动
          state.awaitSpecial = false;
          state.tokBuf = [move];
          state.partialStart = Date.now();
        } else {
          state.tokBuf.push(move);
          if (state.tokBuf.length >= 2) {

              // L'L + DU (书签保存): DU 非法数字, 在 awaitLL 下特判
              if (state.awaitLL && state.tokBuf[0] === 'D' && state.tokBuf[1] === 'U') {
                state.tokBuf = []; state.awaitSpecial = false; state.awaitLL = false; state.awaitLL2 = false; state.partialStart = null;
              }
              if (state.awaitLL2 && state.tokBuf[0] === 'D' && state.tokBuf[1] === 'U') {
                state.tokBuf = []; state.awaitSpecial = false; state.awaitLL2 = false; state.partialStart = null;
              }
            var d = cmdDigit(state.tokBuf[0], state.tokBuf[1]);
            state.tokBuf = []; state.awaitSpecial = false; state.partialStart = null;
            if (d === 0) { r.event = 'invalid'; r.snapshot = snapshot(); return r; }
            if (state.awaitLL2) {
              // ⤴ LL'+数字 = 模式直跳
              state.awaitLL2 = false;
              if (d >= 1 && d <= 9) { r.event = 'mode-jump'; r.n = d; r.snapshot = snapshot(); return r; }
              r.event = 'invalid'; r.snapshot = snapshot(); return r;
            }
            if (state.awaitLL) {
              state.awaitLL = false;
              if (d === 1) { r.event = 'undo-clear'; r.snapshot = snapshot(); return r; }   // L'L+1 = 撤回清除
              if (d >= 2 && d <= 3) {
                r.event = 'clear'; r.mode = d; r.face = curFace(); r.block = curSelected(); r.selected = curSelected(); r.snapshot = snapshot(); return r;
              }
              if (d === 4) { r.event = 'swapmark'; r.face = curFace(); r.block = curSelected(); r.selected = curSelected(); r.snapshot = snapshot(); return r; }
              if (d === 5) { r.event = 'swapnow'; r.face = curFace(); r.block = curSelected(); r.selected = curSelected(); r.snapshot = snapshot(); return r; }
              if (d === 6) { r.event = 'filetable-toggle'; r.snapshot = snapshot(); return r; }
              if (d === 8) { r.event = 'screenshot'; r.snapshot = snapshot(); return r; }   // 📸 截图3D树
              if (d === 7) { r.event = 'explode-toggle'; r.snapshot = snapshot(); return r; }   // 🧨 爆炸图模式切换
              if (d === 9) { r.event = 'mark-package'; r.face = curFace(); r.block = curSelected(); r.selected = curSelected(); r.snapshot = snapshot(); return r; }   // 📦 标记当前块为「信息包」(再到 dsh 会话方块执行)
              r.event = 'invalid'; r.snapshot = snapshot(); return r;
            }
            var cmdName = SPECIAL_COMMANDS[d] || 'none';
            state.cmd = { name: cmdName, digit: d };
            var cr = dispatchSpecial(cmdName);
            Object.keys(cr).forEach(function (k) { r[k] = cr[k]; });
            r.snapshot = snapshot();
            return r;
          }
          if (!state.partialStart) state.partialStart = Date.now();
          r.event = 'special-part1'; r.cmdDigitPending = true; r.snapshot = snapshot(); return r;
        }
      }

      // 收第一个原子动作入缓冲
      state.tokBuf.push(move);
      if (state.tokBuf.length < 2) {
        if (!state.partialStart) state.partialStart = Date.now();
        r.event = 'part1'; r.snapshot = snapshot(); return r;  // 等第二个动作
      }

      var a = state.tokBuf[0], b = state.tokBuf[1];
      state.tokBuf = [];
      state.partialStart = null;
      var kind = classifyToken(a, b);

      // F'B' 前缀: 跳层 (未处于选格等待时)
      if (kind === TOKEN_JUMP && !state.expectBlock) {
        state.awaitJump = true;
        state.tokBuf = [];
        state.partialStart = Date.now();
        r.event = 'jump-wait'; r.snapshot = snapshot(); return r;
      }
      // L'L(=L撇→L) 前缀: 也进入等待数字命令状态, 表示“清理/删除”命令
      if (a === "L'" && b === 'L') {
        state.awaitSpecial = true; state.awaitLL = true;
        state.tokBuf = []; state.partialStart = Date.now();
        r.event = 'special'; r.specialPrefix = true; r.snapshot = snapshot(); return r;
      }
      // LL'(=L→L撇) 前缀: 模式直跳 (1=3D树 2=新3D树 3=配置层 4-9=各预置)
      if (a === 'L' && b === "L'" && !state.expectBlock) {
        state.awaitSpecial = true; state.awaitLL2 = true;
        state.tokBuf = []; state.partialStart = Date.now();
        r.event = 'special'; r.specialPrefix = true; r.snapshot = snapshot(); return r;
      }

      if (kind === TOKEN_SPECIAL) {
        // R R' 前缀: 进入等待数字命令状态 (期望再 2 动数字)
        state.awaitSpecial = true;
        state.tokBuf = [];
        state.partialStart = Date.now();      // 整组计时: 前缀后等待数字也计入超时
        r.event = 'special'; r.specialPrefix = true; r.snapshot = snapshot(); return r;
      }
      if (kind === TOKEN_VIEWSPECIAL) {
        // R' R 前缀: 进入等待数字视角状态 (期望再 2 动数字 1-6)
        state.awaitView = true;
        state.tokBuf = [];
        state.partialStart = Date.now();      // 整组计时: R'R 后等待数字也计入超时
        r.event = 'view-wait'; r.viewPrefix = true; r.snapshot = snapshot(); return r;
      }
      // face 或 block (基于 expectBlock 与当前面的轴)
      if (state.expectBlock) {
        var blkFace = curFace();
        var blk = tokenToDigit(a, b, blkFace);
        if (blk !== 0) {
          setCurSelected(blk);
          state.expectBlock = false;   // 一组(面+块)完成
          state.partialStart = null;
          rememberSel();               // 🎯 记入光圈记忆
          r.event = 'block'; r.block = blk; r.face = blkFace; r.digitMoves = [a, b]; r.selected = curSelected();
          r.snapshot = snapshot(); return r;
        }
        // 不是该面的合法块 → 视为重新选面 (fall through)
      }
      var fk = a + ' ' + b;
      if (fk in FACE_SELECT_MAP) {
        var f = FACE_SELECT_MAP[fk];
        if (curEntry()) curEntry().face = f;
        if (curSelected() > curSlots().length) setCurSelected(1);
        rememberSel();               // 🎯 记入光圈记忆
        state.expectBlock = true;   // 选面后期待选块
        state.partialStart = Date.now();      // 整组计时: 选面后等块也计入超时
        r.event = 'face'; r.face = f; r.faceMoves = [a, b]; r.snapshot = snapshot(); return r;
      }
      r.event = 'invalid'; r.snapshot = snapshot(); return r;

      r.event = 'invalid'; r.snapshot = snapshot(); return r;
    }

    // ══════════════════════════════════════════════════════════════════
    // 🧹 前缀自动过滤 + 失配自愈 (2026-12-26 用户: 转错时不要等超时)
    //    · partialMs 超时只作兜底;
    //    · 半截序列若已不可能再拼出任何合法手势 → 立即丢弃 (不再等 partialMs);
    //    · 两动 token 判 invalid 时, 不把「最后这一动」一起吞掉 → 把它当新开头再解析一次 (转错后下一把立刻生效)
    // ══════════════════════════════════════════════════════════════════
    // 常态下这两动不能作为任何 token 的首动 (F' / B' 在非选块期无任何合法第二动)
    var _PREFIX_DEAD_ATOMS = { "F'": 1, "B'": 1 };
    function _prefixViable() {
      try {
        if (!state.tokBuf || state.tokBuf.length !== 1) return true;
        if (state.awaitSpecial || state.awaitView || state.awaitJump) return true;
        var a = state.tokBuf[0];
        if (state.expectBlock) {
          // 选块等待中: 该面轴的数字首动 / 选面 / 特殊前缀 才可能
          if (a === 'L') return false;                 // 选块期 L 起不了 (LL' 只在非选块时)
          if (blockAxis(curFace()).A === 'U' && (a === "F'" || a === "B'")) return false;
          return true;
        }
        return !_PREFIX_DEAD_ATOMS[a];
      } catch (e) { return true; }
    }
    function _resetPendingToken() {
      state.tokBuf = [];
      state.awaitSpecial = false; state.awaitLL = false; state.awaitLL2 = false;
      state.awaitView = false; state.awaitJump = false;
      state.partialStart = null;
    }
    function step(move) {
      move = String(move);
      var r = _stepCore(move);
      if (r && r.event === 'invalid') {
        // 🔄 失配自愈: 可能上一动转错留下残渣 → 把这一动当新开头再解析一次 (只重试一次)
        _resetPendingToken();
        r = _stepCore(move);
        if (r && r.event !== 'invalid') r.resynced = true;
      }
      // 🔎 立即过滤: 留下的半截已不可能拼出合法手势 → 马上清掉, 不等 partialMs 超时
      if (r && r.event !== 'invalid' && !_prefixViable()) {
        _resetPendingToken();
        r.prefixFiltered = true;
        r.event = 'invalid';
        r.snapshot = snapshot();
      }
      return r;
    }

    /** 分发特殊命令 By name (execute/descend/back/root/cancel/toggle-mode) */
    function dispatchSpecial(name) {
      switch (name) {
        case 'repeat-last':          // ↻ 重复执行上一个历史方块 (原 'bind' 绑定模式已废弃)
          return { event: 'repeat-last', face: curFace(), block: curSelected(), selected: curSelected() };
        case 'execute':
        case 'descend':
          return actOnSelected(name === 'descend');
        case 'back':
          if (state.stack.length > 1) {
            // 记录被弹出的子体段, 用于回退后选中父体中对应 (face,block)
            var popped = state.stack[state.stack.length - 1];
            if (popped && popped.segment && state.stack.length >= 2) {
              var parent = state.stack[state.stack.length - 2];
              parent.face = popped.segment.face;
              parent.selected = popped.segment.block;
              // 记住该子体最后的面/格 (下次进入恢复)
              try {
                if (!state.childMem) state.childMem = {};
                var _ck = (function () {
                  var kk = '';
                  for (var si = 1; si <= state.stack.length - 1; si++) {
                    var sg2 = state.stack[si].segment;
                    if (sg2) kk += (kk ? '>' : '') + sg2.face + sg2.block;
                  }
                  return kk;
                }()) + '>' + popped.segment.face + popped.segment.block;
                state.childMem[_ck] = { face: popped.face, selected: popped.selected };
              } catch (e) {}
            }
            state.stack.pop();
            state.expectBlock = false; state.tokBuf = []; state.partialStart = null;  // 防止子层未完成的选格状态污染父层
            restoreSel();   // 🎯 回到父层: 恢复该层光圈记忆
            state.cmd = { name: 'back' };
            return { event: 'back' };
          }
          return { event: 'root' };
        case 'root':
          state.stack = [{ node: state.root, face: 'U', selected: 1 }];
          restoreSel();   // 🎯 回根: 恢复根层光圈记忆
          clearTokBuf();
          state.partialStart = null;
          return { event: 'root' };
        case 'toggle-panel':
          // 🔽 展开/收起底部按钮面板 (客户端 nav2d 收到 toggle-panel 时点 #cnb-toggle)
          return { event: 'toggle-panel', face: curFace(), block: curSelected(), selected: curSelected() };
        case 'export-vocab':
          // 📤 导出全树词汇 (原手势 R'R+9, 现保留实现)
          return { event: 'export-vocab', face: curFace(), block: curSelected(), selected: curSelected() };
        case 'vocabtable':
          // 2D 词汇表: 携带当前面/格 (作为默认列/行) , 客户端弹 Excel 词汇表
          return { event: 'vocabtable', face: curFace(), block: curSelected(), selected: curSelected() };
        case 'cancel':
          setCurSelected(0);
          return { event: 'cancel', selected: 0 };
        case 'bind':
          // 进入绑定模式: 携带当前选中的面/块与(若有)对应槽位, 供客户端弹出绑定菜单
          return {
            event: 'bind',
            face: curFace(),
            block: curSelected(),
            selected: curSelected()
          };
        case 'bindtext':
          // 文本/语音绑定: 携带当前选中的面/块, 供客户端弹出输入框直接绑到该块
          return {
            event: 'bindtext',
            face: curFace(),
            block: curSelected(),
            selected: curSelected()
          };
        case 'export-tree':
          // 导出当前块(整格含子体)为新3D树: 交由 server 转换并回传序列化根
          return { event: 'exportblk', face: curFace(), block: curSelected(), selected: curSelected() };
        case 'clear-action':
          // 清除当前块的绑定动作
          return { event: 'clear-action', face: curFace(), block: curSelected(), selected: curSelected() };
        case 'toggle-mode':
          return { event: 'mode', mode: '__cycle__' };
        default:
          return { event: 'invalid' };
      }
    }

    return {
      reset: reset,
      snapshot: snapshot,
      step: step,
      curNode: curNode,
      curFace: curFace,
      curSelected: curSelected,
      curSlots: curSlots,
      setTimeouts: setTimeouts,
      expireTimeout: expireTimeout,
      // 当前导航的绝对路径 (root 后逐层 {face,block})
      getPath: function () { return getNavPath(); },
      serialize: function () { return serialize(state.root); },
      // 深层递归查找: 按 (face,digit) 路径取槽 / 置槽
      getSlot: function (path) { return getSlotByPath(state.root, path); },
      setSlot: function (path, slot) { return setSlotByPath(state.root, path, slot); },
      // 🎯 光圈记忆对外接口
      setMode: function (m) {
        // 🎯 层记忆与模式无关 → 切模式只记录模式名, 光圈位置自然保持不变
        state.mode = m || 'action';
        return state.mode;
      },
      setTreeTag: function (t) {
        // 🎯 切树只换记忆分区, 不动当前光圈 (临时树退出时由 importNavState 还原)
        state.treeTag = t || 'main';
        return state.treeTag;
      },
      rememberSel: rememberSel,
      restoreSel: restoreSel,
      selMem: selMemDump,
      // 🎯 记忆持久化 (跨重启保留)
      exportMem: function () { try { return JSON.parse(JSON.stringify(state.selMem || {})); } catch (e) { return {}; } },
      importMem: function (m) { try { state.selMem = (m && typeof m === 'object') ? m : {}; } catch (e) {} },
      // 绑定树挂载/恢复: 按引用保存当前根与栈, 换入另一棵树导航
      exportNavState: function () { return { root: state.root, stack: state.stack.slice(), rootSel: state.rootSelected }; },
      importNavState: function (st) {
        state.root = st.root; state.stack = st.stack;
        if (st.rootSel !== undefined) state.rootSelected = st.rootSel;
        state.tokBuf = []; state.awaitSpecial = false; state.awaitView = false; state.expectBlock = false;
        state.awaitJump = false; state.awaitLL = false; state.awaitLL2 = false;   // 和弦提前返回后的状态残留一并清
        state.partialStart = null;
      },
    };
  }

  // 路径 = [{face:'F', block:3}, {face:'B', block:1}, ...] 逐层下钻
  function resolvePath(node, path) {
    if (!path || !path.length) return { node: node, slot: null, index: -1 };
    var n = node, idx = -1;
    for (var i = 0; i < path.length; i++) {
      var seg = path[i];
      var face = seg.face, block = seg.block;
      if (block < 1 || block > N_BLOCK) return { node: n, slot: null, index: -1 };
      if (i === path.length - 1) {
        return { node: n, slot: (n.faces[face] || [])[block - 1] || null, index: block - 1, face: face };
      }
      var s = (n.faces[face] || [])[block - 1];
      if (!s || !s.sub) return { node: n, slot: null, index: -1, face: face };
      n = s.sub;
    }
    return { node: n, slot: null, index: -1 };
  }
  function getSlotByPath(root, path) { return resolvePath(root, path).slot; }
  function setSlotByPath(root, path, slot) {
    var r = resolvePath(root, path);
    if (r.index < 0) return false;
    (r.node.faces[r.face] || (r.node.faces[r.face] = []))[r.index] = slot;
    return true;
  }

  // ================================================================
  // 5. 高级工具: 从扁平 config.gestures[] 迁移到 CUBE 树
  // ================================================================

  /**
   * 迁移: 现有 config.gestures[] (flat) → CUBE 树
   * 用「体→面→块」递归填充: 优先填根 U 面块 1-9,
   * 满一层体后把某块升级为「子体」并在其内继续填 (自相似递归下钻)。
   * @param {Array} gestures config.gestures[] 数组
   * @param {object} opts { onlyType?: 'action'|'vocab'|'interact'|'emacs' } 只迁移某类型
   * @returns {CubeNode} 根节点
   */
  function migrateGestures(gestures, opts) {
    opts = opts || {};
    // 首层 9 块 (若 onlyType 过滤后不足, 仍保留 9 空间)
    var root = newCube('动作库', 'root');
    var targetType = opts.onlyType || null;
    var items = (gestures || []).filter(function (g) {
      if (!Array.isArray(g.sequence) || g.sequence.length < 4) return false;
      if (targetType && g.type && g.type !== targetType) return false; // 只迁移目标类型
      return true;
    });
    // 每层容量 = 6面×9块 = 54; 一个「体」最多放 54 个动作
    var CAP = FACES.length * N_BLOCK;
    // 先填首层: root.faces.F 平铺前 min(9,..), 其余跨面
    fillNode(root, items);
    return root;
  }

  // 把一个列表的动作尽量塞进 node (所有 6 面 × 9 块), 塞不下的归入最后一个块升级子体递归
  function fillNode(node, items) {
    var list = items.slice();
    var total = items.length;
    // 每面按序填满 9 块
    for (var f = 0; f < FACES.length && list.length > 0; f++) {
      var face = FACES[f];
      for (var b = 1; b <= N_BLOCK && list.length > 0; b++) {
        node.faces[face][b - 1] = slotFor(list.shift());
      }
    }
    // 若还有剩余 (超过一层体容量 54), 把 F 面块 9 升级为子体并递归下钻
    if (list.length > 0) {
      var filled = total - list.length;
      var subName = '更多 (' + filled + '~)';
      var sub = newCube(subName, 'folder');
      node.faces['F'][N_BLOCK - 1] = { type: 'folder', label: subName, sub: sub };
      fillNode(sub, list);
    }
  }

  function slotFor(g) {
    // g 可能是原始 config.gestures 元素 (含 sequence/action/label/type) 或序列数组
    var seq = Array.isArray(g) ? g : (g && g.sequence);
    var label = (g && !Array.isArray(g) && g.label) ? g.label
      : (Array.isArray(seq) ? seq.join('') : '动作');
    var action = (g && !Array.isArray(g) && typeof g.action === 'string' && g.action) ? g.action : '';
    return { type: 'action', label: label, action: action, ref: Array.isArray(seq) ? seq.join('') : '' };
  }

  // ================================================================
  // 6. 公开 API
  // ================================================================

  return {
    FACES: FACES,
    N_BLOCK: N_BLOCK,
    FACE_SELECT_MAP: FACE_SELECT_MAP,
    FACE_SELECT_ATOMS: FACE_SELECT_ATOMS,
    DIGIT_VALUE: DIGIT_VALUE,
    DIGIT_LABEL: DIGIT_LABEL,
    BLOCK_MOVES_BY_DIGIT: BLOCK_MOVES_BY_DIGIT,
    DIGIT_BY_BLOCK_MOVES: DIGIT_BY_BLOCK_MOVES,
    FACE_SELECT_MOVES: FACE_SELECT_MOVES,
    DIGIT_MOVES: DIGIT_MOVES,
    SPECIAL_PREFIX: SPECIAL_PREFIX,
    SPECIAL_COMMANDS: SPECIAL_COMMANDS,
    SPECIAL_COMMAND_LABEL: SPECIAL_COMMAND_LABEL,

    emptySlot: emptySlot,
    newCube: newCube,
    serialize: serialize,
    deserialize: deserialize,
    encodeDigit: encodeDigit,
    isDigitAtom: isDigitAtom,
    isFaceSelectAtom: isFaceSelectAtom,
    isSpecialAtom: isSpecialAtom,
    classifyToken: classifyToken,
    tokenToDigit: tokenToDigit,
    tokenToFace: tokenToFace,
    faceSelectMoveFor: faceSelectMoveFor,
    blockToDigitMoves: blockToDigitMoves,
    createNavigator: createNavigator,
    getSlotByPath: getSlotByPath,
    setSlotByPath: setSlotByPath,
    migrateGestures: migrateGestures,
  };
});
