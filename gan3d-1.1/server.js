/**
 * CIF 词方 - 终端标签切换服务器
 * 全局快捷键 + WebSocket 同步当前 tab 标签到浏览器
 */

const http = require('http');
const { execSync, exec } = require('child_process');
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

// ── 共享模块 ──
const keyExec = require('./lib/key-executor');
const platform = require('./lib/platform');   // 🪟 平台抽象层 (Windows 适配)
const IS_WIN = platform.IS_WIN;
// 🔥 X 连接哨兵: X 服务器每 display 上限 256 客户端, 打满后**所有** xdotool 失效 ✗
//    定时体检 + 高水位预警(带占用大戸); 另: key-executor 启动时已建常驻连接 → 按键不受满影响 ✓
let _xWarnAt = 0, _xLastCount = 0;
function xClientCount() {
    if (IS_WIN) return -1;
    try {
        const o = require('child_process').execSync("ss -x 2>/dev/null | grep -c X11-unix/X1", { timeout: 5000, shell: '/bin/bash' }).toString().trim();
        return parseInt(o, 10) || 0;
    } catch (e) { return -1; }
}
function xTopHolders() {
    if (IS_WIN) return [];
    try { return (JSON.parse(require('child_process').execSync('python3 ' + JSON.stringify(__dirname + '/xconn.py') + ' --json', { timeout: 20000 }).toString()).top) || []; }
    catch (e) { return []; }
}
function xSentry() {
    const n = xClientCount();
    if (n < 0) return;
    _xLastCount = n;
    if (n < 200) return;
    const top = xTopHolders().slice(0, 4).map(function (t) { return t.comm + '(' + t.count + ')'; }).join(' · ');
    const msg = 'X 客户端 ' + n + '/256' + (n >= 240 ? ' — 已满! 新按键/窗口操作会失败 ✗' : ' — 偏高') + (top ? ' | 占用最大: ' + top : '');
    console.log('[XSENTRY] ' + msg);
    if (Date.now() - _xWarnAt > 10 * 60 * 1000) {
        _xWarnAt = Date.now();
        try { broadcast({ type: 'nav', ev: 'dsh-answer', title: '🔥 X', op: 'x-sentry', answer: msg }); } catch (e) {}
    }
}
setTimeout(xSentry, 4000);
setInterval(xSentry, 60000);
// 开机就把常驻 X 连接建上 (此时 X 通常还有余量 → 占住之后就一直能用 ✓)
setTimeout(function () { try { keyExec.xStreamStart(); } catch (e) {} }, 1500);
// 🔥 X 连接满时直接告知用户 (see lib/key-executor reportXError)
try { keyExec.setXErrorNotifier(function (m) { try { broadcast({ type: 'nav', ev: 'dsh-answer', title: '🔥', op: 'x-full', answer: m }); } catch (e) {} }); } catch (e) {}
const configLoader = require('./lib/config-loader');
const GestureEngine = require('./lib/gesture-engine');
const CubeNavigator = require('./lib/cube-navigator');
const emacsKeys = require('./lib/emacs-keys');
const executeEmacsKey = keyExec.executeEmacsKey;
const executeEmacsSmart = keyExec.executeEmacsSmart;   // TUI 优先 emacsclient, 回退 xdotool
const { createTabManager } = require('./lib/tab-manager');

// Load config (使用共享模块)
let CONFIG = {};
// 各模式独立槽位映射: { type: { sequence: {action,label} } }
// 同序列可跨模式绑定 (动作/策略/交互/Emacs 各自独立槽位, config.gestures[].type 区分)
// gan-ble.py 的 gesture_map 是跨模式合并的 (同序列后绑定覆盖先绑定) → 由 server 按当前 uiMode 重新解析
let modeGestureMap = {};
// 递归 CUBE 导航流模式标志
let navStreamMode = false;
// ── 板桥接缓冲: 已识别并要在远程板(Android)上执行的按键 ──
// 主机当 BLE 桥, 板子当终端。每个在主机执行的动作同时入队,
// 板子通过 GET /board-moves 轮询拉取后在本地 input 注入。
const boardMoves = [];   // {id, key, label, ts, seq}
let boardCursor = 0;
const BOARD_MOVES_MAX = 200;
// 仅转发模式: 主机只识别并转发手势到板, 不在本机执行按键 (板侧用自己映射执行)
// 由 config.json 的 relayOnly 控制, 缺省 false (仅转发时主机不改动桌面)
let relayOnly = false;
// 🪟 BLE 心跳: gan-ble.py 每 5s POST /ble-heartbeat (Windows 无 bluetoothctl, 用它探测连接状态)
let bleHeartbeat = { ts: 0, connected: false, name: '', mac: '' };
function syncRelayOnly() { relayOnly = !!(CONFIG && CONFIG.relayOnly); }
// Emacs TUI 接管模式: 手势由运行中的 Emacs (emacsclient) 接收执行,
// server 只负责识别 + 记入 recent (供 Emacs 轮询), 不再本机 xdotool 执行。
let emacsTuiMode = !!(CONFIG && CONFIG.emacsTui);
// 模式切换命令 → server 立即同步 uiMode (消除竞态: 切换广播后浏览器 POST /mode 未达时,
// 用户马上转魔方会按旧模式解析串台; 浏览器随后 POST /mode 会再次修正 toggle 翻转语义)
// RR'UU(数字1=execute) 保留给导航器执行; 其余会移动光标 → 切模式时回退
// 这些和弦**会移动光标** → 不做 navUndoRestoreBack(4) 回退 (否则导航被撤销)
//   RR'UU  = 下钻(保留导航)
//   L'L'L'L' = ⟲ 返回上一个链接 (自带 gotoBlock 导航, 必须保留)
const NAV_MODE_CHORD_KEEP_NAV = { "RR'UU": 1, "L'L'L'L'": 1, "DD'UU": 1, "DD'UU'": 1 };   // 整合/分离自带导航回退, 不回退两遍
const NAV_MODE_SWITCH_CMDS = {
    '!toggleActionMode': 1, '!backToAction': 1, '!toggleInteractMode': 1,
    '!toggleEmacsMode': 1, '!toggleVocabMode': 1, '!toggleBoardMode': 1
};

function syncServerModeFromCommand(cmd) {
    if (cmd === '!toggleInteractMode') uiMode = 'interact';
    else if (cmd === '!toggleEmacsMode') uiMode = 'emacs';
    else if (cmd === '!toggleVocabMode') uiMode = 'vocab';
    else if (cmd === '!toggleBoardMode') uiMode = 'board';
    else if (cmd === '!toggleActionMode' || cmd === '!backToAction') uiMode = 'action';
    else if (cmd === '!toggleSingleMode') uiMode = 'single';
    else if (cmd === '!toggleSlotMode') uiMode = 'slot';
    // 🎯 通知导航器切模式 (光圈记忆按模式分区; 新模式此层无记忆则以当前位置播种, 防止跳到 U1)
    if (cubeNavigator && cubeNavigator.setMode) cubeNavigator.setMode(uiMode);
}

// 🎯 导航流模式下的"模式切换和弦": 4 步手势完成后按配置触发模式切换
//    (navStream 时所有原子动作只走 /nav-move, 配置的 4 步和弦不会执行 → 模式切不了)
let navChordBuf = [];
// 🎯 导航器状态回退环: 记录每次 move 之前的状态, 用于撤销"模式切换和弦"对导航器的副作用
//    (RR'UU/RR'UU'/RR'U'U/RR'U'U' 既是配置的模式切换手势, 也是导航器的 execute/descend/back/root)
let navUndoRing = [];
// ↩️ 撤回手势 (D'D'D'D'): 连续 4 个 D' → 回退这 4 动 (回到手势之前的导航状态)
let navCancelRun = 0;
const NAV_CANCEL_MOVE = "D'";
// 💡 手势进度指示灯: gan-ble 随 /nav-move 上报 move_buffer 长度 (0-4) 与已缓冲动作
let navBufCount = 0, navBufSeq = [];
// ↩️ 手势撤回快照: 在手势第 1 动之前拍下「完整状态」(导航指针 + 选中记忆 + 模式),
//    D'D'D'D' 撤回时整块还原 —— 比 navUndoRing 可靠 (环会被模式和弦清空/覆盖)
let navGestureSnap = null;
function captureNavGestureSnap() {
    try {
        const st = cubeNavigator.exportNavState();
        return {
            // ⚠️ 必须深拷贝栈条目: exportNavState 的 stack 只是 slice() 浅拷贝,
            //    条目对象会被后续原子动作原地修改 (face/selected) → 快照会"跟着变"失效
            nav: {
                root: st.root,
                rootSel: st.rootSel,
                stack: (st.stack || []).map(function (e) {
                    return { node: e.node, face: e.face, selected: e.selected, segment: e.segment };
                })
            },
            mem: cubeNavigator.exportMem ? cubeNavigator.exportMem() : null,
            mode: uiMode,
            swaps: treeSwaps.length
        };
    } catch (e) { return null; }
}
function restoreNavGestureSnap(snap) {
    if (!snap || !cubeNavigator) return false;
    try {
        cubeNavigator.importNavState(snap.nav);         // 指针 + 栈 + 清掉半截 token
        if (snap.mem && cubeNavigator.importMem) cubeNavigator.importMem(snap.mem);
        return true;
    } catch (e) { return false; }
}
const NAV_CANCEL_N = 4;
let clearUndoStack = [];   // ↩️ 清除撤回: 清除前的方块快照 + 路径
function navUndoPush() {
    try {
        const st = cubeNavigator.exportNavState();
        navUndoRing.push({
            root: st.root, rootSel: st.rootSel,
            stack: st.stack.map(function (e) { return { node: e.node, face: e.face, selected: e.selected, segment: e.segment }; })
        });
        if (navUndoRing.length > 6) navUndoRing.shift();
    } catch (e) {}
}
function navUndoRestoreBack(n) {
    try {
        if (navUndoRing.length < n) return false;
        const st = navUndoRing[navUndoRing.length - n];
        cubeNavigator.importNavState(st);
        navUndoRing = [];
        return true;
    } catch (e) { return false; }
}
function navUndoClear() { navUndoRing = []; }
let navRetBuf = [];   // 键盘和弦缓冲 (前缀感知 + 时序判据)
let navRetLast = 0;   // 上一动时刻 (和弦须"从停顿中起步": 连续导航中不触发)
const NAV_KEY_CHORDS = [
    { seq: ["U", "U'", "U'", "U'"], action: '__return__', label: 'Return' },
    { seq: ["U", "U'", "U", "U"],   action: '__esc__',    label: 'ESC' },
    { seq: ["U", "D'", "U", "D'"],  direct: function () { cubeCopyAt(navCursorPath()); }, label: 'Copy' },
    { seq: ["D", "U'", "D", "U'"],  direct: function () { cubePasteAt(navCursorPath()); }, label: 'Paste' },
    // 📁 文件树专属 (仅文件树挂载时生效, 见 fileTreeXlsxExport/Import 内的判断)
    // ⚠️ 原为 UU'UU' — 与用户的 ctrl+alt+n 快捷键冲突 → 改 UU'U'U (第 4 动为 U, 与 Return 的 U' 区分开 ✓)
    { seq: ["U", "U'", "U'", "U"],  direct: function () { fileTreeXlsxExport(); },  label: '📤 文件→XLSX' },
    { seq: ["D", "D'", "D", "D'"],  direct: function () { fileTreeXlsxImport(); },  label: '📥 XLSX→文件' },
    // 📥 缓冲文件夹 → pi 提取词 → 挂到「📚 词汇」块下
    { seq: ["D", "D'", "D'", "D"],  direct: function () { processInbox(); },        label: '📥 处理缓冲 (DD\'+7)' },
    // 🧩✂️ DD' + 数字 (与 RR'/L'L/R'R/LL' 同款"前缀+数字"编码, 数字用 U/D 轴 2 动)
    //    1 = D D' U U    → 一键整合 (本面其他方块 → 选中方块的子体)
    //    2 = D D' U U'   → 一键分离 (选中方块的子体 → 散回本面空槽)
    //    ⚠️ 不用裸 DDDD: DD 开头是"选面" ✗ (用户反馈)
    { seq: ["D", "D'", "U", "U"],   direct: function () { cubeIntegrate(); }, label: '🧩 一键整合 (DD\'+1)' },
    { seq: ["D", "D'", "U", "U'"],  direct: function () { cubeSplit(); },     label: '✂️ 一键分离 (DD\'+2)' },
    // ⏺ 魔方 GIF 录制: 3=开始(再按=停止并保存) 4=停止并保存
    { seq: ["D", "D'", "U'", "U"],  direct: function () { cubeRecStart(); },   label: '⏺ 开始/停止录制 (DD\'+3)' },
    { seq: ["D", "D'", "U'", "U'"], direct: function () { cubeRecStop(); },    label: '⏹ 停止录制并保存 (DD\'+4)' },
    // ● 方块圆点标记 (D'D+数字): 3=绿 4=黄 5=红 6=清除 — 作用于当前选中的方块
    //    (⚠️ 原用 DD'+数字, 与整合/分离/XLSX 家族冲突 → 改 D'D 前缀, 用户指定)
    { seq: ["D'", "D", "U'", "U"],  direct: function () { setBlockDot('green'); },  label: '● 绿标 (D\'D+3)' },
    { seq: ["D'", "D", "U'", "U'"], direct: function () { setBlockDot('yellow'); }, label: '● 黄标 (D\'D+4)' },
    { seq: ["D'", "D", "D", "D"],   direct: function () { setBlockDot('red'); },    label: '● 红标 (D\'D+5)' },
    { seq: ["D'", "D", "D", "D'"],  direct: function () { setBlockDot(''); },       label: '● 清除标记 (D\'D+6)' },
    // ⟲ 返回上一个链接 (回到"方块链接所在的那一层") — 四连左撇
    //    (原用 U'U'U'U', 但该序列已有对应方块 → 改用 L'L'L'L';
    //     弹窗取消/阅读器退出也用它, 但它们各自在 vtFrozen/readerOpen 分支里处理 —
    //     本和弦带 !vtFrozen && !readerOpen 守卫 → 那些上下文下不会抢占 ✓)
    { seq: ["L'", "L'", "L'", "L'"], direct: function () { cubeLinkBack(); },      label: '⟲ 返回上个链接' },
    // 🖱 鼠标模式开关: 魔方陀螺仪 → 光标 (转动魔方=移动, F=左键 B=右键 U/D=滚轮)
    { seq: ["L", "R", "L", "R"],    direct: function () { toggleMouseMode(); },   label: '🖱 鼠标模式' }
];
let mouseMode = false;
const _gyroState = { lastQ: null, pk: 0, still: 0 };
// 🔬 自动标定: ①纯前后倾(3.6s) ②纯左右转(3.6s) ③放平静置(1.6s=基准姿态)
//    → 解出 (tilt轴, yaw轴, 基准四元数 qRef); 位置模式: 相对基准的倾角 → 绝对屏幕坐标
const _mouseCal = { phase: '', t0: 0, tilt: [0, 0, 0], yaw: [0, 0, 0], rest: [0, 0, 0, 0], restN: 0, vecs: null };
const MOUSE_CAL_MS = 3600, MOUSE_REST_MS = 1600;
function mouseCfg() {
    // mode: 'pos'=绝对位置(魔方停=光标停, 好控) | 'vel'=相对速度
    // posMaxDeg: ±此倾角 = 屏幕边缘 (软饱和, 中心段更细腻)
    const d = { mode: 'pos', sens: 10, invertX: false, invertY: false, stillDeg: 0.45, maxStep: 80, posMaxDeg: 32 };
    try { return Object.assign(d, (CONFIG && CONFIG.mouse) || {}); } catch (e) { return d; }
}
function toggleMouseMode() {
    mouseMode = !mouseMode;
    _gyroState.lastQ = null; _gyroState.pk = 0; _gyroState.still = 0;
    _mouseCal.phase = mouseMode ? 'rest' : '';
    _mouseCal.t0 = Date.now();
    _mouseCal.rest = [0, 0, 0, 0]; _mouseCal.restN = 0; _mouseCal.vecs = null;
    console.log('[MOUSE] 鼠标模式 ' + (mouseMode ? 'ON (静置标定)' : 'OFF'));
    if (mouseMode) {
        broadcast({ type: 'nav', ev: 'rule-toast', msg: '🖱 标定: 请放平魔方保持不动 (1.6秒)' });
    } else {
        broadcast({ type: 'nav', ev: 'rule-toast', msg: '🖱 鼠标模式 OFF — 回到 3D 导航' });
    }
    broadcast({ type: 'nav', ev: 'mouse-mode', on: mouseMode, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
}
/** 鼠标模式核心 v5 — 法线倾斜映射 (解决两处硬伤):
 *    ✗ 旧: 旋转角投影 → 四元数符号翻转(q≡−q)会"跳"; sin(θ/2) 超过±180°回绕 → "转一圈光标回来"
 *    ✓ 新: 取魔方【法线向量】up = R(q_rel)·(0,0,1) 的 (x,y) 分量:
 *          - 对 q 符号翻转天然免疫 (旋转矩阵不变) → 不跳
 *          - 倾角 ±90° 内严格单调 → 无回绕
 *          - 前后倾 → up.y · 左右倾 → up.x (用户要的自然映射)
 *    标定简化为一段: 放平静置 1.6s 取基准姿态 qRef */
function gyroToMouse(qRaw) {
    try {
        if (!Array.isArray(qRaw) || qRaw.length !== 4) return;
        let w = qRaw[0] / 32768, x = qRaw[1] / 32768, y = qRaw[2] / 32768, z = qRaw[3] / 32768;
        const n = Math.sqrt(w * w + x * x + y * y + z * z);
        if (!n || !isFinite(n) || n < 0.05) return;
        w /= n; x /= n; y /= n; z /= n;
        const st = _gyroState;
        st.lastQ = [w, x, y, z];
        const cfg = mouseCfg();
        // 标定: 放平静置 → 平均四元数 = 基准
        if (_mouseCal.phase === 'rest') {
            if (Date.now() - _mouseCal.t0 < MOUSE_REST_MS) {
                if (w < 0 || (_mouseCal.restN === 0 && w < 0)) { /* 对齐符号 */ }
                const sgn = (_mouseCal.restN === 0) ? 1 : (_mouseCal.rest[0] >= 0 ? 1 : -1);
                _mouseCal.rest[0] += sgn * w; _mouseCal.rest[1] += sgn * x;
                _mouseCal.rest[2] += sgn * y; _mouseCal.rest[3] += sgn * z;
                _mouseCal.restN++;
                return;
            }
            let rw = _mouseCal.rest[0] / _mouseCal.restN, rx = _mouseCal.rest[1] / _mouseCal.restN,
                ry = _mouseCal.rest[2] / _mouseCal.restN, rz = _mouseCal.rest[3] / _mouseCal.restN;
            if (rw < 0) { rw = -rw; rx = -rx; ry = -ry; rz = -rz; }
            const qn = Math.sqrt(rw*rw + rx*rx + ry*ry + rz*rz) || 1;
            _mouseCal.vecs = { qref: [rw / qn, rx / qn, ry / qn, rz / qn] };
            _mouseCal.phase = 'done';
            console.log('[MOUSE] 标定完成 qref=[' + _mouseCal.vecs.qref.map(c => c.toFixed(2)).join(',') + ']');
            broadcast({ type: 'nav', ev: 'rule-toast', msg: '🖱 标定完成 ✓ — 前后倾=上下 · 左右倾=左右 · 放平=回中 · F=左键 B=右键 U/D=滚轮 · LRLR 退出' });
            return;
        }
        if (!_mouseCal.vecs) return;
        // q_rel = q_now ⊗ qref⁻¹ (相对基准的旋转; qref⁻¹=(rw,−rx,−ry,−rz))
        const rq = _mouseCal.vecs.qref;
        const rw = rq[0], rx = rq[1], ry = rq[2], rz = rq[3];
        const W = w * rw + x * rx + y * ry + z * rz;
        const X = -w * rx + x * rw - y * rz + z * ry;
        const Y = -w * ry + y * rw - z * rx + x * rz;
        const Z = -w * rz + z * rw - x * ry + y * rx;
        // 魔方法线 (0,0,1) 经 q_rel 旋转后的世界方向 (对 q 符号免疫):
        const upX = 2 * (X * Z + W * Y);     // 左右倾分量 (sin 倾角)
        const upY = 2 * (Y * Z - W * X);     // 前后倾分量
        const m = Math.sin((cfg.posMaxDeg || 32) * Math.PI / 180);   // ±posMaxDeg → 半屏基准
        const sat = v => v / (1 + Math.abs(v));                        // 软饱和
        let nx = 32768 + 32768 * sat(upX / m * (cfg.invertX ? -1 : 1)) * 1.27;
        let ny = 32768 + 32768 * sat(upY / m * (cfg.invertY ? 1 : -1)) * 1.27;
        platform.mouseMoveAbs(nx, ny);
        st.pk++;
    } catch (e) {}
}
/** 鼠标模式下的转面 → 鼠标动作 (L/R 面忽略 — 保留给 LRLR 退出和弦, 不误触中键) */
function mouseFaceAction(move) {
    try {
        const f = String(move || '')[0];
        if (f === 'F') platform.mouseClick(1);
        else if (f === 'B') platform.mouseClick(2);
        else if (f === 'U') platform.mouseWheel(1);
        else if (f === 'D') platform.mouseWheel(-1);
        // L/R 忽略
    } catch (e) {}
}

// 前缀感知的和弦检测:
//   · 缓冲 = 某和弦的前缀 → 保留继续积累 (即使中途完成了 R 面选择等 token, 命中时会整体回退)
//   · 不是前缀 → 清空 (选面/选块的 U,U 序列自然被丢弃, 不再误触)
function navReturnChord(move) {
    try {
        if (typeof move !== 'string' || !move) return null;
        const _now = Date.now();
        // 时序判据: 和弦是"故意的一手" — 起步前须停顿 (>350ms);
        // 连续导航 (选面→选块的连击, 间隔短) 中永不起步 → 不再误触
        if (navRetBuf.length === 0) {
            if (_now - navRetLast < 350) { navRetLast = _now; return null; }
        } else if (_now - navRetLast > 1500) {
            navRetBuf = [];   // 手内超时作废, 需重新停顿起步
        }
        navRetLast = _now;
        navRetBuf.push(move);
        if (navRetBuf.length > 4) navRetBuf.shift();
        if (navRetBuf.length === 4 && !vtFrozen && !readerOpen) {   // 弹窗=确定 / 阅读器=翻页, 各让位
            const hit = NAV_KEY_CHORDS.find(c => c.seq.length === 4 && c.seq.every((m, i) => m === navRetBuf[i]));
            if (hit) {
                navRetBuf = [];
                if (hit.direct) {   // 直执行型 (拷贝/粘贴): 在当前块上立即生效
                    try { hit.direct(); } catch (e) { broadcast({ type: 'nav', ev: 'rule-toast', msg: 'x ' + e.message }); }
                    return { action: '__noop__', label: hit.label, seq: hit.seq.join(''), exec: true };
                }
                return { action: hit.action, label: hit.label, seq: hit.seq.join(''), exec: true };
            }
        }
        // 非任何和弦的前缀 → 清空 (防选块序列滑窗拼出和弦)
        const isPrefix = NAV_KEY_CHORDS.some(c => navRetBuf.length < c.seq.length && c.seq.slice(0, navRetBuf.length).every((m, i) => m === navRetBuf[i]));
        if (!isPrefix) navRetBuf = [];
    } catch (e) {}
    return null;
}
function navChordModeSwitch(move) {
    try {
        if (move === '__skip__') { navChordBuf = []; return null; }
        navChordBuf.push(move);
        if (navChordBuf.length > 4) navChordBuf.shift();
        if (navChordBuf.length < 4) return null;
        const seq = navChordBuf.join('');
        navChordBuf = [];
        const cmd = (modeGestureMap['action'] || {})[seq];
        if (!cmd || typeof cmd.action !== 'string') return null;
        // 只接管"模式切换类"系统命令 (不动其它和弦)
        if (NAV_MODE_SWITCH_CMDS[cmd.action]) {
            return { action: cmd.action, label: cmd.label || '', seq: seq };
        }
        // 🎹 动作和弦: 默认【关闭】— 4 步面原子序列(UUUU'→Super+2 等)与导航流全面冲突,
        //    会干扰魔方转动; 需要时设 config.navStreamActionChords=true 恢复。
        //    (这些动作已可经 ⌨快捷键预置/🔧命令预置 方块执行)
        try {
            if (CONFIG && CONFIG.navStreamActionChords === true) {
                const _a = cmd.action;
                if (_a && _a[0] !== '!' && _a[0] !== '/' && !/^(RR'|R'R|L'L)/.test(seq) && uiMode === 'action') {
                    return { action: _a, label: cmd.label || '', seq: seq, exec: true };
                }
            }
        } catch (e) {}
        return null;
    } catch (e) { return null; }
}

function buildModeGestureMap(cfg) {
    const map = {};
    for (const g of (cfg && cfg.gestures) || []) {
        const type = g.type || 'action';
        const seq = Array.isArray(g.sequence) ? g.sequence.join('') : g.sequence;
        if (!seq) continue;
        // vocab/interact 词绑定无 action 字段 → 用 concept/word 作为模式内标识,
        // 否则 modeGestureMap[vocab/interact] 为空, 广播会串成其它模式 (如 emacs) 的按键
        const action = (typeof g.action === 'string' && g.action) ? g.action
            : (typeof g.concept === 'string' ? g.concept
                : (typeof g.word === 'string' ? g.word : null));
        if (!action) continue;
        if (!map[type]) map[type] = {};
        map[type][seq] = { action, label: g.label || '' };
    }
    return map;
}
(function () {
    const result = configLoader.loadConfig();
    CONFIG = result.config;
    syncRelayOnly();
    navStreamMode = !!(CONFIG && CONFIG.navStreamMode);
    modeGestureMap = buildModeGestureMap(CONFIG);
    if (CONFIG && Object.keys(CONFIG).length) {
        console.log(`[CONFIG] Loaded: ${CONFIG.name || 'unnamed'}, gestures: ${(CONFIG.gestures || []).length}, dimensions: ${Object.keys(CONFIG.dimensions || {}).length}`);
    }
})();

// ════════════════════════════════════════════════════════════════
// 递归 CUBE 快捷键树 (体→面→块 递归下钻存储)
// 纯逻辑模块 lib/cube-navigator.js; 持久化到 cube-tree.json
// ════════════════════════════════════════════════════════════════
const CUBE_TREE_PATH = path.join(__dirname, 'cube-tree.json');
let cubeTreeRoot = null;      // CubeNode 根
let cubeNavigator = null;     // 当前活动的导航状态机
let navRouteCmd = null;       // 最近一次导航执行的动作 (供广播/记录)
// 递归导航超时 (ms): 半截 token 超时清空; 长时间无操作回根
// ⚠️ let: 界面上「⏱ 舍弃」滑块可在线改 (POST /nav-partial) — 改完立刻重设给导航器, 不用重启
let NAV_PARTIAL_MS = CONFIG && typeof CONFIG.navPartialMs === 'number' ? CONFIG.navPartialMs : 1200;
// 允许范围 (与前端滑块 min/max 一致)
const NAV_PARTIAL_MIN = 200, NAV_PARTIAL_MAX = 5000;
// 回根超时: 默认关闭 (0 = 禁用, 不自动回根)。如需启用设 >0 (如 4000)。
const NAV_RESET_MS   = CONFIG && typeof CONFIG.navResetMs === 'number'   ? CONFIG.navResetMs   : 0;
function loadCubeTree() {
    try {
        // 优先加载 cube-tree.json (用户通过 3D 块绑定写在这里), 否则从 config.gestures 重建
        if (fs.existsSync(CUBE_TREE_PATH)) {
            try {
                const raw = JSON.parse(fs.readFileSync(CUBE_TREE_PATH, 'utf8'));
                const t = CubeNavigator.deserialize(raw.tree || {});
                const filled = Object.values(t.faces || {}).some(function(arr){ return (arr||[]).some(function(s){ return s && (s.label || s.action); }); });
                if (filled) { cubeTreeRoot = t; }
                else { cubeTreeRoot = CubeNavigator.migrateGestures((CONFIG && CONFIG.gestures) ? CONFIG.gestures : []); }
            } catch (e) {
                cubeTreeRoot = CubeNavigator.migrateGestures((CONFIG && CONFIG.gestures) ? CONFIG.gestures : []);
            }
        } else {
            cubeTreeRoot = CubeNavigator.migrateGestures((CONFIG && CONFIG.gestures) ? CONFIG.gestures : []);
        }
    } catch (e) {
        console.log('[CUBETREE] 加载失败, 重建: ' + e.message);
        cubeTreeRoot = CubeNavigator.newCube('动作库', 'root');
    }
    cubeNavigator = CubeNavigator.createNavigator(cubeTreeRoot);
    if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
    console.log(`[CUBETREE] root 就绪: ${(cubeTreeRoot.meta && cubeTreeRoot.meta.label) || '仓库'} (${Object.keys(cubeTreeRoot.faces || {}).length}面)`);
}
// 原子写盘: 先写临时文件再改名, 防止并发/中断导致文件截断
function atomicWrite(file, data) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
}
let __lastTreeBlocks = 0;           // 🛡 上次成功保存的主树块数 (用于"骤降"检测)
let __panicGuardOff = false;        // 手动放行 (确认要大幅精简时用)
function saveCubeTree() {
    if (treeSwaps.length > 0) {
        // 🧩 工作区挂载中 → 编辑自动回写 workspace.json
        if (treeSwaps[treeSwaps.length - 1].kind === 'work') {
            try {
                const _st = cubeNavigator.exportNavState();
                if (_st && _st.root && _st.root === __workRoot) { saveWorkspace(_st.root, 'auto'); return true; }
            } catch (e) {}
        }
        // 🧩 缓冲区 (kind='buffer'): 编辑只写进 **该缓冲区自己的缓存** (buffers-cache/slot-N.json),
        //    绝不碰源文件 —— 文件与缓冲区不绑定, 多个缓冲区可同时加载同一个文件,
        //    要落盘只能显式「导出」(= 写回该缓冲区的来源文件)
        if (treeSwaps[treeSwaps.length - 1].kind === 'buffer') {
            try {
                const _st = cubeNavigator.exportNavState();
                if (_st && _st.root && _st.root === __newTreeRoot) {
                    const _t = cubeNavigator.serialize();
                    const _top = treeSwaps[treeSwaps.length - 1];
                    const _wp = __newTreeWritePath || bufferCachePath(_top.slot || 2);
                    ensureBufferCacheDir();
                    atomicWrite(_wp, JSON.stringify({ label: (_t.meta && _t.meta.label) || '', tree: _t, source: __newTreeFile || null, ts: Date.now() }, null, 2));
                    _top.dirty = true;
                    return true;
                }
            } catch (e) { console.log('[BUFFER] 缓存写入失败 ' + e.message); }
            return false;
        }
        // 🌳 新3D树挂载中 → 编辑持久化到 new-3d-tree.json (它是可编辑的 3D 树克隆)
        //    仅当导航器当前根 === 挂载的新树 (拾取等操作会先 importNavState 回主树, 不能误存)
        if (treeSwaps[treeSwaps.length - 1].kind === 'vocab') {
            try {
                const _st = cubeNavigator.exportNavState();
                if (_st && _st.root && _st.root === __newTreeRoot) {
                    const _t = cubeNavigator.serialize();
                    const _w = { file: __newTreeFile, tree: _t, ts: Date.now() };
                    atomicWrite(NEW_TREE_PATH, JSON.stringify(_w, null, 2));
                    // 🌳 实时回写源文件 (文件树/其他读者看到的就是最新)
                    if (__newTreeFile) {
                        try { atomicWrite(absTreePath(__newTreeFile), JSON.stringify({ label: (_t.meta && _t.meta.label) || '', tree: _t, ts: Date.now() }, null, 2)); } catch (e2) { console.log('[BUFFER] 回写失败 ' + e2.message); }
                    }
                    return true;
                }
            } catch (e) {}
        }
        console.log('[CUBETREE] 临时树挂载中, 跳过保存'); return false;
    }
    try {
        const tree = cubeNavigator ? cubeNavigator.serialize() : CubeNavigator.serialize(cubeTreeRoot);
        // 🛡 防呆护栏: 块数骤降 (临时树/半截树被误写) → 拒绝写入 + 存 panic 现场 + 原文件不动
        const nNew = countTreeBlocks(tree);
        if (!__panicGuardOff && __lastTreeBlocks > 200 && nNew < __lastTreeBlocks * 0.6) {
            try {
                const bdir = path.join(__dirname, 'exports');
                if (!fs.existsSync(bdir)) fs.mkdirSync(bdir, { recursive: true });
                atomicWrite(path.join(bdir, 'panic-tree-' + Date.now() + '.json'), JSON.stringify({ tree: tree, ts: Date.now(), from: __lastTreeBlocks, to: nNew }, null, 2));
            } catch (e2) {}
            console.log('[CUBETREE] ⛔ 拒绝保存: 块数骤降 ' + __lastTreeBlocks + ' → ' + nNew + ' (已存 exports/panic-tree-*.json, 原文件未动)');
            return false;
        }
        // 滚动备份 (保留最近 3 份, 便于任何误写后一键回滚)
        try {
            const bdir = path.join(__dirname, 'exports');
            if (fs.existsSync(CUBE_TREE_PATH)) {
                const keep = [];
                for (const f of fs.readdirSync(bdir)) if (/^cube-tree\.bak-\d+\.json$/.test(f)) keep.push(f);
                keep.sort();
                if (keep.length >= 3) { for (const f of keep.slice(0, keep.length - 2)) { try { fs.unlinkSync(path.join(bdir, f)); } catch (e3) {} } }
                fs.copyFileSync(CUBE_TREE_PATH, path.join(bdir, 'cube-tree.bak-' + Date.now() + '.json'));
            }
        } catch (e4) {}
        atomicWrite(CUBE_TREE_PATH, JSON.stringify({ tree: tree, ts: Date.now() }, null, 2));
        __lastTreeBlocks = nNew;
        return true;
    } catch (e) { console.log('[CUBETREE] 保存失败: ' + e.message); return false; }
}
function resetCubeNavRoot() {
    if (cubeTreeRoot) {
        cubeTreeRoot = CubeNavigator.deserialize(CubeNavigator.serialize(cubeTreeRoot));
        cubeNavigator = CubeNavigator.createNavigator(cubeTreeRoot);
        if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
    }
}
loadCubeTree();
try { __lastTreeBlocks = countTreeBlocks(cubeNavigator ? cubeNavigator.serialize() : null); console.log('[CUBETREE] 基线块数 = ' + __lastTreeBlocks); } catch (e) {}

// 🎯 光圈记忆持久化 (nav-memory.json) — 跨重启保留各(模式|树|层)的选中位置与轨迹
const NAV_MEM_PATH = path.join(__dirname, 'nav-memory.json');
try {
    if (fs.existsSync(NAV_MEM_PATH) && cubeNavigator && cubeNavigator.importMem) {
        cubeNavigator.importMem(JSON.parse(fs.readFileSync(NAV_MEM_PATH, 'utf8') || '{}'));
        console.log('[NAV-MEM] 已加载光圈记忆');
    }
} catch (e) { console.log('[NAV-MEM] 加载 × ' + e.message); }
let _navMemTimer = null;
function scheduleSaveNavMem() {
    if (_navMemTimer) return;
    _navMemTimer = setTimeout(function () {
        _navMemTimer = null;
        try {
            if (cubeNavigator && cubeNavigator.exportMem) atomicWrite(NAV_MEM_PATH, JSON.stringify(cubeNavigator.exportMem()));
        } catch (e) {}
        try { captureSlotNav(activeBufferSlot()); } catch (e2) {}
    }, 3000);
}

// ── 🧩 缓冲区导航位置记忆 (buffer-nav-memory.json) ──
//    每个槽记住"上次在哪一层(path) + 哪一面哪一块"; 切槽回来恢复原位, 不再回根
const SLOT_NAV_MEM_PATH = path.join(__dirname, 'buffer-nav-memory.json');
let __slotNavMem = {};
try {
    if (fs.existsSync(SLOT_NAV_MEM_PATH)) {
        const _o = JSON.parse(fs.readFileSync(SLOT_NAV_MEM_PATH, 'utf8') || '{}');
        if (_o && _o.slots && typeof _o.slots === 'object') __slotNavMem = _o.slots;
    }
} catch (e) { console.log('[SLOT-NAV] 加载 × ' + e.message); }
// 启动时(活动 = 主树): 恢复到主树上次位置 (树切换栈此时还没建, 直接按槽1恢复)
try { if (cubeNavigator && cubeTreeRoot) applySlotNav(cubeTreeRoot, 1); } catch (e) { console.log('[SLOT-NAV] 启动恢复 × ' + e.message); }
let _slotNavTimer = null;
function flushSlotNavMem() {
    try { atomicWrite(SLOT_NAV_MEM_PATH, JSON.stringify({ slots: __slotNavMem, ts: Date.now() }, null, 2)); } catch (e) {}
}
function scheduleSaveSlotNavMem() {
    if (_slotNavTimer) return;
    _slotNavTimer = setTimeout(function () { _slotNavTimer = null; flushSlotNavMem(); }, 1200);
}
function captureSlotNav(slot) {
    try {
        slot = parseInt(slot, 10) || 0;
        if (!cubeNavigator || !slot) return;
        const s = cubeNavigator.snapshot();
        __slotNavMem[slot] = {
            path: (s.path || []).map(function (p) { return { face: p.face, block: p.block }; }),
            face: s.face || 'U',
            selected: s.selected || 1,
            ts: Date.now()
        };
        scheduleSaveSlotNavMem();
    } catch (e) {}
}
function forgetSlotNav(slot) {
    try { delete __slotNavMem[parseInt(slot, 10) || 0]; scheduleSaveSlotNavMem(); } catch (e) {}
}
// 按记忆恢复某槽的位置: 从 root 沿 path 逐层挂 stack, 顶层设成记忆的面/块
function applySlotNav(root, slot) {
    try {
        slot = parseInt(slot, 10) || 0;
        const rec = slot ? __slotNavMem[slot] : null;
        if (!rec || !cubeNavigator) return false;
        const st = cubeNavigator.exportNavState ? cubeNavigator.exportNavState() : null;
        const r = (st && st.root) || root;
        if (!r) return false;
        const stack = [{ node: r, face: 'U', selected: 1 }];
        let node = r;
        const arr = Array.isArray(rec.path) ? rec.path : [];
        for (let i = 0; i < arr.length; i++) {
            const seg = arr[i] || {};
            const sl = node && node.faces && node.faces[seg.face] && node.faces[seg.face][(parseInt(seg.block, 10) || 0) - 1];
            if (!sl || !sl.sub) break;
            node = sl.sub;
            stack.push({ node: node, face: 'U', selected: 1, segment: { face: seg.face, block: parseInt(seg.block, 10) || 1 } });
        }
        const top = stack[stack.length - 1];
        top.face = /^[UDFBRL]$/i.test(String(rec.face || '')) ? String(rec.face).toUpperCase() : 'U';
        top.selected = Math.min(9, Math.max(1, parseInt(rec.selected, 10) || 1));
        cubeNavigator.importNavState({ root: r, stack: stack, rootSel: top.selected });
        console.log('[SLOT-NAV] 槽' + slot + ' 恢复位置: ' + (arr.map(function (p) { return p.face + p.block; }).join('/') || '根') + ' → ' + top.face + top.selected);
        return true;
    } catch (e) { console.log('[SLOT-NAV] 恢复 × ' + e.message); return false; }
}

function saveBookmarkNow(face, block, pathArr, crumb) {
    let bmAction = '';
    let bmLabel = '';
    try {
        const full = (pathArr || []).concat([{ face: face || 'U', block: block || 1 }]);
        const sl = cubeNavigator.getSlot ? cubeNavigator.getSlot(full) : null;
        bmAction = (sl && sl.action) ? String(sl.action) : '';
        bmLabel = (sl && sl.label) ? String(sl.label).trim() : '';
    } catch (e) {}
    // 书签名 = 方块内容 (而非路径)
    const bm = { id: 'bm-' + Date.now().toString(36), name: (bmLabel || ((crumb || '书签') + ' ' + (face || '') + (block || ''))).slice(0, 24), face: face || 'U', block: block || 1, path: pathArr || [], action: bmAction, label: bmLabel, crumb: crumb || '', createdAt: Date.now() };
    bookmarks.push(bm);
    saveBookmarksFile();
    broadcast({ type: 'nav', ev: 'dsh-answer', title: '🔖 书签已保存', op: 'save', answer: bm.name });
    console.log('[BOOKMARK] 保存: ' + bm.name);
}

// ── 递归导航「执行」共用: 系统命令/URL/脚本/Emacs/普通动作 ──
const NAV_SYS_UI_SET = new Set([
    '!toggleVocabMode','!vocabCompare','!vocabConnect','!vocabAssociate','!vocabSwap',
    '!vocabSwapMode','!vocabClear','!gridRepeat','!repeatLast','!orchestrate','!toggleBindMode',
    '!toggleExpandAll','!toggleSlotMode','!toggleSingleMode','!toggleQuickBind','!toggleRecordMode','!soulInject',
    '!backToAction','!toggleActionMode','!toggleInteractMode','!toggleEmacsMode','!toggleBlindMode','!toggleBoardMode',
    '!speakState','!readPage','!saveConfig'
]);
// 执行一个叶子动作 (供 /nav-move 与 /nav-enter 共用)
let __pkgSendHook = null;   // 📦 信息包: 由主作用域注入 (navExecuteEmit 是顶层函数, 取不到内部构建器)
let __ftActionHook = null;  // 🧩 文件动作 (__ftload__=挂载可编辑新3D树 / __ftdel__=删除): 同上注入
let __presetHook = null;    // 🧩 预置动作 (/preset/files|vocab|caps|keys|cmds): 同上注入
let __cmdHook = null;       // ⌨ 命令方块 (__cmd:<原子序列>): 回放 = 与物理手势同路径
let __varHook = null;       // 🔢 变量方块 (#var:<key>): 执行时求值展示
// ⌨ 网页内按键: 走 CDP 直发标签 (不依赖焦点 — 焦点在魔方页/终端也生效)
// 用法: !tab:<键> 发给"当前活动标签";  !tab@<hint>:<键> 发给 URL/标题含 hint 的标签
const CDP_NAMED = {
    'space': [' ', 'Space', 32], 'enter': ['Enter', 'Enter', 13], 'return': ['Enter', 'Enter', 13],
    'escape': ['Escape', 'Escape', 27], 'esc': ['Escape', 'Escape', 27],
    'left': ['ArrowLeft', 'ArrowLeft', 37], 'right': ['ArrowRight', 'ArrowRight', 39],
    'up': ['ArrowUp', 'ArrowUp', 38], 'down': ['ArrowDown', 'ArrowDown', 40],
    'pageup': ['PageUp', 'PageUp', 33], 'pagedown': ['PageDown', 'PageDown', 34],
    'page_up': ['PageUp', 'PageUp', 33], 'page_down': ['PageDown', 'PageDown', 34],
    'home': ['Home', 'Home', 36], 'end': ['End', 'End', 35],
    'tab': ['Tab', 'Tab', 9], 'backspace': ['Backspace', 'Backspace', 8], 'delete': ['Delete', 'Delete', 46],
    'arrowup': ['ArrowUp', 'ArrowUp', 38], 'arrowdown': ['ArrowDown', 'ArrowDown', 40],
    'arrowleft': ['ArrowLeft', 'ArrowLeft', 37], 'arrowright': ['ArrowRight', 'ArrowRight', 39],
};
const CDP_PUNCT = {
    slash: ['/', 'Slash', 191], period: ['.', 'Period', 190], comma: [',', 'Comma', 188],
    minus: ['-', 'Minus', 189], equal: ['=', 'Equal', 187], semicolon: [';', 'Semicolon', 186],
    quote: ["'", 'Quote', 222], grave: ['`', 'Backquote', 192],
    bracketleft: ['[', 'BracketLeft', 219], bracketright: [']', 'BracketRight', 221],
    backslash: ['\\', 'Backslash', 220],
};
const CDP_SHIFTED = { '/': '?', '.': '>', ',': '<', '-': '_', '=': '+', ';': ':', "'": '"', '`': '~', '[': '{', ']': '}', '\\': '|' };
function cdpKeySpec(raw) {
    const parts = String(raw || '').split('+').map(x => x.trim()).filter(Boolean);
    const last = parts.pop() || '';
    let mods = 0;
    for (const p of parts) {
        const l = p.toLowerCase();
        if (l === 'ctrl' || l === 'control') mods |= 2;
        else if (l === 'alt') mods |= 1;
        else if (l === 'shift') mods |= 8;
        else if (l === 'meta' || l === 'super' || l === 'win') mods |= 4;
    }
    const l = last.toLowerCase();
    let key, code, vk, text = null;
    if (CDP_NAMED[l]) { key = CDP_NAMED[l][0]; code = CDP_NAMED[l][1]; vk = CDP_NAMED[l][2]; if (l === 'space') text = ' '; if (l === 'enter' || l === 'return') text = '\r'; }
    else if (CDP_PUNCT[l]) { key = CDP_PUNCT[l][0]; code = CDP_PUNCT[l][1]; vk = CDP_PUNCT[l][2]; text = (mods & 8) ? (CDP_SHIFTED[key] || key) : key; }
    else if (/^[a-z]$/.test(l)) { key = l; code = 'Key' + l.toUpperCase(); vk = l.toUpperCase().charCodeAt(0); text = (mods & 8) ? l.toUpperCase() : l; }
    else if (/^[0-9]$/.test(l)) { key = l; code = 'Digit' + l; vk = l.charCodeAt(0); text = l; }
    else if (last.length === 1) { key = last; code = ''; vk = 0; text = last; }
    else return null;
    return { key, code, vk, modifiers: mods, text };
}
function cdpHttpGetJson(port, pathname) {
    return new Promise((resolve) => {
        try {
            const req = require('http').get({ host: '127.0.0.1', port: port, path: pathname, timeout: 2500 }, (r) => {
                let d = ''; r.on('data', c => d += c); r.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { resolve([]); } });
            });
            req.on('error', () => resolve([]));
            req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve([]); });
        } catch (e) { resolve([]); }
    });
}
function activeChromeTitle() {
    try {
        if (IS_WIN) {
            // 🪟 Windows: 前台窗口标题 (无 X11)
            return platform.activeWindowTitle().replace(/\s*-\s*(Google Chrome|Microsoft\s*Edge|Chrome|Edge).*$/i, '').trim();
        }
        return require('child_process').execSync('DISPLAY=:1 xdotool getactivewindow getwindowname', { timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] })
            .toString().trim().replace(/\s*-\s*(Google Chrome|Chromium|chrome).*$/i, '').trim();
    } catch (e) { return ''; }
}
function cdpSendKeyOnce(wsUrl, kp) {
    return new Promise((resolve, reject) => {
        let done = false;
        const WebSocketCtor = require('ws');
        let w; try { w = new WebSocketCtor(wsUrl); } catch (e) { return reject(e); }
        const timer = setTimeout(() => { if (!done) { done = true; try { w.close(); } catch (e) {} reject(new Error('cdp 超时')); } }, 6000);
        let step = 0;
        const base = { key: kp.key, code: kp.code, windowsVirtualKeyCode: kp.vk, nativeVirtualKeyCode: kp.vk, modifiers: kp.modifiers };
        const p1 = Object.assign({ type: 'rawKeyDown' }, base, (kp.text && !(kp.modifiers & 8)) ? { text: kp.text } : {});
        const p2 = Object.assign({ type: 'keyUp' }, base);
        w.on('open', () => { try { w.send(JSON.stringify({ id: 1, method: 'Input.dispatchKeyEvent', params: p1 })); } catch (e) {} });
        w.on('message', (m) => {
            let d; try { d = JSON.parse(m); } catch (e) { return; }
            if (d.id !== 1 && d.id !== 2) return;      // ⚠️ keyUp 的响应是 id=2 (曾漏处理 → 每键白等 6s 超时)
            if (step === 0) { step = 1; try { w.send(JSON.stringify({ id: 2, method: 'Input.dispatchKeyEvent', params: p2 })); } catch (e) {} }
            else if (!done) { done = true; clearTimeout(timer); try { w.close(); } catch (e) {} resolve(true); }
        });
        w.on('error', (e) => { if (!done) { done = true; clearTimeout(timer); reject(e); } });
    });
}
async function browserSendKey(spec, hint, strict) {
    const kp = cdpKeySpec(spec);
    if (!kp) return { error: '不认识的键: ' + spec };
    let list = (await cdpHttpGetJson(9222, '/json/list')).filter(t => t.type === 'page' && !/^(chrome|devtools|edge|about)/i.test(t.url || ''));
    list = list.filter(t => !/:8765\b/.test(t.url || ''));            // 排除魔方面板自身, 免得键敲回自己
    if (!list.length) return { error: '没有可用的浏览器标签 (9222)' };
    const act = activeChromeTitle();
    let activeTab = null;
    if (act) activeTab = list.find(t => act.startsWith((t.title || '').slice(0, 24))) || list.find(t => (t.title || '').startsWith(act.slice(0, 24)));
    let tab = null, note = '';
    if (strict && hint) {
        // !tab!@hint: 严格指定 (找不到就报错)
        const h = hint.toLowerCase();
        tab = list.find(t => (t.url || '').toLowerCase().includes(h) || (t.title || '').toLowerCase().includes(h));
        if (!tab) return { error: '未找到标签: ' + hint + ' (现有: ' + list.map(t => (t.title || '').slice(0, 10)).join(' / ') + ')' };
        note = '指定';
    } else {
        // ① 当前正在看的标签优先 → 任意网站都能用 (不要求必须在某站)
        tab = activeTab;
        if (tab) note = '当前标签';
        else if (hint) {
            const h = hint.toLowerCase();
            tab = list.find(t => (t.url || '').toLowerCase().includes(h) || (t.title || '').toLowerCase().includes(h));
            if (tab) note = '⤵' + hint + '标签';
        }
        if (!tab) { tab = list[0]; note = '⤵首个标签'; }
    }
    const ok = await cdpSendKeyOnce(tab.webSocketDebuggerUrl, kp);
    return { ok: !!ok, tab: (tab.title || '').slice(0, 28), spec, note: note };
}

// 🧊 弹窗冻结: 弹输入框期间 4 动手势不进导航器, 改为广播 vt-seq 给弹窗
//   LLLL / UU'U'U' → 确定    L'L'L'L' → 取消   (弹窗关闭后客户端 POST /nav-restore 解冻)
const _dialogSeen = new Map();   // 🎛 dialogId → {ts, body, code}: 弹窗动作去重
function newDialogId() {
    return 'dg' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
}
function freezeForDialog(reason) {
    vtFrozen = true; vtFrozenAt = Date.now(); vtSeq = [];
    console.log('[FREEZE] 弹窗手势模式开启: ' + (reason || ''));
}


// ── 📥 XLSX 导入: 多工作表解析 (复用 xlsx=ZIP[XML] 思路, 自包含不依赖 parseXlsx) ──
function parseXlsxSheets(buf) {
    const zlib = require('zlib');
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000) && eocd < 0; i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) eocd = i;
    }
    if (eocd < 0) throw new Error('不是有效的 xlsx(ZIP) 文件');
    const count = buf.readUInt16LE(eocd + 10);
    let off = buf.readUInt32LE(eocd + 16);
    const entries = {};
    for (let i = 0; i < count; i++) {
        if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
        const method = buf.readUInt16LE(off + 10);
        const csize = buf.readUInt32LE(off + 20);
        const nlen = buf.readUInt16LE(off + 28), elen = buf.readUInt16LE(off + 30), clen = buf.readUInt16LE(off + 32);
        const lho = buf.readUInt32LE(off + 42);
        entries[buf.slice(off + 46, off + 46 + nlen).toString('utf8')] = { method, csize, lho };
        off += 46 + nlen + elen + clen;
    }
    function zfile(name) {
        const e = entries[name]; if (!e) return null;
        const nlen2 = buf.readUInt16LE(e.lho + 26), elen2 = buf.readUInt16LE(e.lho + 28);
        const ds = e.lho + 30 + nlen2 + elen2;
        const raw = buf.slice(ds, ds + e.csize);
        return e.method === 8 ? zlib.inflateRawSync(raw) : raw;
    }
    function xesc(s) {
        return String(s).replace(/&#x([0-9a-fA-F]+);/g, function (_m, h) { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ''; } })
            .replace(/&#(\d+);/g, function (_m, d) { try { return String.fromCodePoint(+d); } catch (e) { return ''; } })
            .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    }
    // 共享字符串
    const shared = [];
    const ssBuf = zfile('xl/sharedStrings.xml');
    if (ssBuf) {
        const re = /<si>([\s\S]*?)<\/si>/g; let m;
        while ((m = re.exec(ssBuf.toString('utf8')))) {
            let txt = ''; const tre = /<t[^>]*>([\s\S]*?)<\/t>/g; let tm;
            while ((tm = tre.exec(m[1]))) txt += tm[1];
            shared.push(xesc(txt));
        }
    }
    // 工作表名 (workbook.xml + rels); 失败则退回 sheetN 顺序
    const names = {};
    try {
        const wb = zfile('xl/workbook.xml').toString('utf8');
        const rels = zfile('xl/_rels/workbook.xml.rels').toString('utf8');
        const ridMap = {};
        // ⚠️ 属性顺序不定 (openpyxl 写 Target 在 Id 前) → 逐个元素分别取, 不假设顺序
        let rm; const rre = /<Relationship\b[^>]*>/g;
        while ((rm = rre.exec(rels))) {
            const el = rm[0];
            const id = (el.match(/Id="([^"]+)"/) || [])[1];
            const tg = (el.match(/Target="([^"]+)"/) || [])[1];
            if (id && tg) ridMap[id] = tg.replace(/^\/?xl\//, '').replace(/^\//, '');
        }
        const sre = /<sheet[^>]*name="([^"]*)"[^>]*r:id="([^"]+)"/g; let sm;
        while ((sm = sre.exec(wb))) { const t = ridMap[sm[2]]; if (t) names['xl/' + t.replace(/^xl\//, '')] = xesc(sm[1]); }
    } catch (e) {}
    const sheetNames = Object.keys(entries).filter(n => /^xl\/worksheets\/sheet[^/]*\.xml$/.test(n)).sort((a, b) => {
        const na = parseInt((a.match(/(\d+)/) || [0, 0])[1], 10), nb = parseInt((b.match(/(\d+)/) || [0, 0])[1], 10);
        return na - nb;
    });
    if (!sheetNames.length) throw new Error('xlsx 中找不到工作表');
    const colIdx = c => { let n = 0; for (const ch of c) n = n * 26 + (ch.charCodeAt(0) - 64); return n; };
    const out = [];
    for (const sn of sheetNames) {
        const xml = zfile(sn).toString('utf8');
        const rows = {};
        const cre = /<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let cm;
        while ((cm = cre.exec(xml))) {
            const attrs = cm[1], inner = cm[2] || '';
            const rm = attrs.match(/r="([A-Z]+)(\d+)"/);
            if (!rm) continue;
            let val = '';
            const vm = inner.match(/<v[^>]*>([\s\S]*?)<\/v>/);
            if (vm) val = (/t="s"/.test(attrs) ? (shared[parseInt(vm[1], 10)] || '') : xesc(vm[1]));
            else { const im = inner.match(/<t[^>]*>([\s\S]*?)<\/t>/); if (im) val = xesc(im[1]); }
            const r = parseInt(rm[2], 10), c = colIdx(rm[1]);
            if (!rows[r]) rows[r] = {};
            rows[r][c] = val;
        }
        // 🔗 超链接 (承载方块动作): <hyperlink ref="A2" r:id="rId1"/> + worksheets/_rels/*.rels
        const linkByRef = {};
        try {
            const relPath = sn.replace(/^xl\//, '').replace(/[^/]+$/, '_rels/$&.rels');
            const sr = zfile('xl/' + relPath);
            if (sr) {
                const idmap = {};
                let sm2; const rre2 = /<Relationship\b[^>]*>/g;
                while ((sm2 = rre2.exec(sr.toString('utf8')))) {
                    const id = (sm2[0].match(/Id="([^"]+)"/) || [])[1];
                    const tg = (sm2[0].match(/Target="([^"]+)"/) || [])[1];
                    if (id && tg) idmap[id] = xesc(tg);
                }
                let hm; const hre = /<hyperlink\b[^>]*>/g;
                while ((hm = hre.exec(xml))) {
                    const rf = (hm[0].match(/ref="([^"]+)"/) || [])[1];
                    const rid = (hm[0].match(/r:id="([^"]+)"/) || [])[1];
                    const loc = (hm[0].match(/location="([^"]+)"/) || [])[1];
                    const tip = (hm[0].match(/tooltip="([^"]*)"/) || [])[1];
                    if (rf) linkByRef[rf] = idmap[rid] || tip || loc || '';
                }
            }
        } catch (e) {}
        const rkeys = Object.keys(rows).map(Number).sort((a, b) => a - b);
        const grid = [], glinks = [];
        for (const r of rkeys) {
            const cs = Object.keys(rows[r]).map(Number);
            const maxc = Math.max.apply(null, cs);
            const row = [], lrow = [];
            for (let i = 1; i <= maxc; i++) {
                row.push(rows[r][i] != null ? String(rows[r][i]) : '');
                // ⚠️ i 是 1-based 列号, 换算函数按 0-based → 传 i-1 (曾因此查错列, 超链接全丢)
                const _cn = (function (ix) { let t = '', n = ix + 1; while (n > 0) { const rr = (n - 1) % 26; t = String.fromCharCode(65 + rr) + t; n = Math.floor((n - 1) / 26); } return t; })(i - 1);
                const ref = _cn + r;
                lrow.push(linkByRef[ref] || '');
            }
            grid.push(row); glinks.push(lrow);
        }
        out.push({ name: names[sn] || sn.replace(/^xl\/worksheets\//, '').replace(/\.xml$/, ''), rows: grid, links: glinks });
    }
    return out;
}

// ── 📥 工作表 → 方块树 (sheet → 行组 → 单元格) ──
function xlsxToCubeTree(sheets, opts) {
    opts = opts || {};
    const E9 = () => { const a = []; for (let i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); return a; };
    const cont = () => ({ meta: { kind: 'root' }, faces: { U: E9(), D: E9(), F: E9(), B: E9(), R: E9(), L: E9() } });
    const ORD = ['U', 'D', 'F', 'B', 'R', 'L'];
    const pack = (c, nodes) => {
        let fi = 0;
        for (const n of nodes) {
            let placed = false;
            while (fi < ORD.length && !placed) {
                const A = c.faces[ORD[fi]];
                for (let i = 0; i < 9; i++) { if (!A[i] || (!A[i].label && !A[i].action)) { A[i] = n; placed = true; break; } }
                if (!placed) fi++;
            }
            if (!placed) break;   // 超过 54 个 (6面x9) 截断
        }
        return c;
    };
    const cut = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > (n || 15) ? s.slice(0, n || 15) + '…' : s; };
    const root = cont();
    root.meta.label = opts.label || '📊 表格';
    const sheetNodes = [];
    let totalRows = 0, totalCells = 0;
    for (const sh of (sheets || []).slice(0, 54)) {
        let grid = (sh.rows || []).filter(r => r.some(x => String(x || '').trim() !== ''));
        if (!grid.length) continue;
        // 首行是否表头: >=2 个非空且不含纯数字
        let headers = null, body = grid, bodyOff = 0, linksGrid = sh.links || [];
        const r0 = grid[0].filter(x => String(x).trim() !== '');
        // 表头判别: 该行 >=2 个非空、不含纯数字, 且**表里还有其他行** (单行表不算表头, 否则数据被吃掉)
        if (grid.length >= 2 && r0.length >= 2 && !r0.some(x => /^-?\d+(\.\d+)?$/.test(String(x).trim()))) { headers = grid[0]; body = grid.slice(1); bodyOff = 1; }
        const sc = cont();
        const rowNodes = body.slice(0, 54).map((row, ri) => {
            const cells = [];
            const rowLabel = (row.find(x => String(x || '').trim() !== '') || ('行' + (ri + 1)));
            const rc = cont();
            const lrow = linksGrid[ri + bodyOff] || [];
            for (let i = 0; i < row.length; i++) {
                const v = String(row[i] == null ? '' : row[i]).trim();
                const lk = String(lrow[i] || '').trim();
                if (!v && !lk) continue;
                const hl = headers && headers[i] ? cut(headers[i], 8) : ('列' + (i + 1));
                const blk = { type: 'action', label: cut(hl + ': ' + (v || lk), 16) };
                if (lk) blk.action = lk;   // 🔗 超链接里的动作 (优先级最高)
                else if (opts.type !== false && v.length <= 200 && !/^[\/=!#]/.test(v)) blk.action = '!type:' + v;
                cells.push(blk);
                totalCells++;
            }
            if (!cells.length) return null;
            pack(rc, cells);
            totalRows++;
            return { type: 'action', label: cut(rowLabel, 15), sub: rc };
        }).filter(Boolean);
        pack(sc, rowNodes);
        sheetNodes.push({ type: 'action', label: cut('📄 ' + sh.name + ' (' + rowNodes.length + '行)', 18), sub: sc });
    }
    pack(root, sheetNodes);
    root.meta.stats = { sheets: sheetNodes.length, rows: totalRows, cells: totalCells };
    return root;
}


// 📂 XLSX 收放目录 (项目下专用目录, 便于维护; config.xlsxDir 可改)
function xlsxDirPath() {
    let d = 'xlsx';
    try {
        const c = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
        if (c && c.xlsxDir) d = String(c.xlsxDir);
    } catch (e) {}
    const full = path.isAbsolute(d) ? d : path.join(__dirname, d);
    if (!fs.existsSync(full)) { try { fs.mkdirSync(full, { recursive: true }); } catch (e) {} }
    return full;
}
function xlsxDirRel() {   // 相对项目的写法 (下载 URL 用)
    const full = xlsxDirPath();
    const rel = path.relative(__dirname, full);
    return rel && !rel.startsWith('..') ? rel.split(path.sep).join('/') : '';
}

// ── 📤 方块树 → 工作表 (xlsxToCubeTree 的逆向) ──
function cubeTreeToSheets(tree, opts) {
    opts = opts || {};
    const F = ['U', 'D', 'F', 'B', 'R', 'L'];
    const kids = n => { const o = []; if (!n || !n.faces) return o; for (const f of F) for (const x of (n.faces[f] || [])) if (x && (x.label || x.action)) o.push(x); return o; };
    const info = b => {   // {header, value} — 列头藏在标签 "列头: 值" 里
        const a = String((b && b.action) || '');
        const m = a.match(/^!type:([\s\S]*)$/);
        const l = String((b && b.label) || '');
        const m2 = l.match(/^([^:：]{1,14})[:：]\s*([\s\S]+)$/);
        const value = m ? m[1] : (m2 ? m2[2] : l).trim();
        return { header: m2 ? m2[1].trim() : '', value: value };
    };
    const val = b => info(b).value;
    const sheetNodes = kids(tree).filter(x => x.label || x.sub);
    const sheets = [];
    for (const sh of sheetNodes.filter(x => !/^_pi_tree$/.test(String(x.label || '').replace(/^[^\w\u4e00-\u9fff]+/, ''))).slice(0, 54)) {
        const rows = [];
        const rs = kids(sh.sub);
        let hdr = null, hdrLk = null;
        const links = [];
        if (rs.length) {
            for (const row of rs) {
                const cs = kids(row.sub);
                if (!cs.length) {
                    rows.push([val(row)]);
                    links.push([String(row.action || '')]);
                    continue;
                }
                const infos = cs.map(info);
                if (!hdr && infos.some(x => x.header)) { hdr = infos.map(x => x.header); hdrLk = infos.map(() => ''); }
                rows.push(infos.map(x => x.value));
                // 🔗 每格的动作挂到该格; 无动作时用行块自身的动作
                const lr = cs.map(x => String(x.action || ''));
                if (row.action && !lr[0]) lr[0] = String(row.action);
                links.push(lr);
            }
            // ↺ 还原表头行 (全为合成名 "列N" 时不加, 免得多出人造表头)
            if (hdr && hdr.some(x => x) && !hdr.every(x => !x || /^列\d+$/.test(x))) { rows.unshift(hdr); links.unshift(hdrLk || hdr.map(() => '')); }
        } else { rows.push([val(sh)]); links.push([String(sh.action || '')]); }
        let nm = String(sh.label || '').replace(/^\s*[^\w\u4e00-\u9fff]+/, '').replace(/\(\s*\d+\s*行\s*\)\s*$/, '').trim();
        sheets.push({ name: (nm || ('sheet' + (sheets.length + 1))).slice(0, 28), rows: rows, links: links });
    }
    if (!sheets.length) sheets.push({ name: 'sheet1', rows: [[val(tree)]] });
    return sheets;
}

// ── 📤 通用 .xlsx 写入器 (多工作表, 无第三方依赖, ZIP store 不压缩) ──
function writeXlsxSheets(sheets, opts) {
    opts = opts || {};
    const crc32b = (buf) => {
        let c, table = crc32b.table;
        if (!table) { table = crc32b.table = new Int32Array(256); for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c; } }
        let crc = -1; for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xFF];
        return (crc ^ -1) >>> 0;
    };
    const xesc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const colName = (i) => { let s = '', n = i + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
    const files = [];
    const n = Math.max(1, sheets.length);
    let ov = '', wbSheets = '', rels = '';
    for (let i = 0; i < n; i++) {
        const sh = sheets[i] || { name: 'sheet' + (i + 1), rows: [] };
        const safeName = xesc(String(sh.name || ('sheet' + (i + 1))).replace(/[\\\/\?\*\[\]:]/g, '-').slice(0, 30));
        wbSheets += '<sheet name="' + safeName + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
        rels += '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
        ov += '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
        // ⚠️ 用 r:id 挂超链接 → worksheet 根必须声明 xmlns:r (否则 "unbound prefix")
        let sx = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>';
        const hlinks = [];   // 🔗 单元格超链接 (承载方块动作)
        (sh.rows || []).slice(0, 2000).forEach((row, ri) => {
            const rn = ri + 1;
            sx += '<row r="' + rn + '">';
            (row || []).slice(0, 64).forEach((cell, ci) => {
                const ref = colName(ci) + rn;
                const lk = (sh.links && sh.links[ri]) ? sh.links[ri][ci] : null;
                if (lk && String(lk).length <= 2000) hlinks.push({ ref: ref, target: String(lk) });
                if (cell == null || cell === '') {
                    if (lk && String(lk).length <= 2000) sx += '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve"></t></is></c>';   // 空值但有动作 → 保留空单元格挂链接
                    return;
                }
                if (typeof cell === 'number' && isFinite(cell)) sx += '<c r="' + ref + '"><v>' + cell + '</v></c>';
                else sx += '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xesc(cell) + '</t></is></c>';
            });
            sx += '</row>';
        });
        sx += '</sheetData>';
        if (hlinks.length) {
            let hl = '<hyperlinks>';
            hlinks.forEach((h, k) => { hl += '<hyperlink ref="' + h.ref + '" r:id="rId' + (k + 1) + '" tooltip="' + xesc(h.target) + '"/>'; });
            hl += '</hyperlinks>';
            sx += hl;
            let srel = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
            hlinks.forEach((h, k) => { srel += '<Relationship Id="rId' + (k + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="' + xesc(h.target) + '" TargetMode="External"/>'; });
            srel += '</Relationships>';
            files.push(['xl/worksheets/_rels/sheet' + (i + 1) + '.xml.rels', srel]);
        }
        sx += '</worksheet>';
        files.push(['xl/worksheets/sheet' + (i + 1) + '.xml', sx]);
    }
    // 🔒 隐藏表 _pi_tree: 原始方块树 (gzip+base64, 分块放单元格) → 导入时可精确还原结构
    let _hiddenName = '';
    if (opts.tree) {
        try {
            const zlib = require('zlib');
            const raw = JSON.stringify({ v: 1, label: opts.label || '', tree: opts.tree });
            const b64 = zlib.deflateRawSync(Buffer.from(raw, 'utf8')).toString('base64');
            const CH = 30000;
            const chunks = [];
            for (let i = 0; i < b64.length; i += CH) chunks.push(b64.slice(i, i + CH));
            if (!chunks.length) chunks.push('');
            const idx = n;                       // 隐藏表排在最后
            let hx = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
            chunks.forEach((c, i) => { hx += '<row r="' + (i + 1) + '"><c r="A' + (i + 1) + '" t="inlineStr"><is><t xml:space="preserve">' + xesc(c) + '</t></is></c></row>'; });
            hx += '</sheetData></worksheet>';
            wbSheets += '<sheet name="_pi_tree" sheetId="' + (idx + 1) + '" state="hidden" r:id="rId' + (idx + 1) + '"/>';
            rels += '<Relationship Id="rId' + (idx + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (idx + 1) + '.xml"/>';
            ov += '<Override PartName="/xl/worksheets/sheet' + (idx + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
            files.push(['xl/worksheets/sheet' + (idx + 1) + '.xml', hx]);
            _hiddenName = '_pi_tree';
            console.log('[XLSX] 已内嵌原始树 (' + Math.round(raw.length / 1024) + 'KB → ' + Math.round(b64.length / 1024) + 'KB base64, ' + chunks.length + ' 块)');
        } catch (e) { console.log('[XLSX] 内嵌原始树失败: ' + e.message); }
    }
    files.unshift(
        ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + ov + '</Types>'],
        ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
        ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + wbSheets + '</sheets></workbook>'],
        ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels + '</Relationships>']
    );
    const chunks = []; const central = []; let offset = 0;
    for (const [name, content] of files) {
        const data = Buffer.from(content, 'utf8');
        const nb = Buffer.from(name, 'utf8');
        const crc = crc32b(data);
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8);
        lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12); lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26); lh.writeUInt16LE(0, 28);
        chunks.push(lh, nb, data);
        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0, 8); cd.writeUInt16LE(0, 10);
        cd.writeUInt16LE(0, 12); cd.writeUInt16LE(0, 14); cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nb.length, 28);
        cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32); cd.writeUInt16LE(0, 34); cd.writeUInt16LE(0, 36); cd.writeUInt32LE(offset, 42);
        central.push(Buffer.concat([cd, nb]));
        offset += 30 + nb.length + data.length;
    }
    const cdBuf = Buffer.concat(central);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
    return Buffer.concat([Buffer.concat(chunks), cdBuf, eocd]);
}

// ── 📤 文件块 → XLSX (手势 UU'UU') ──
//   ⚠️ 不能用 currentTargetPath(): 文件树挂载时它返回"目标方块"(attach 用) 而非当前光标块
function navSelectedSlot() {
    try {
        const snap = cubeNavigator.snapshot();
        const p = (cubeNavigator.getPath ? cubeNavigator.getPath() : []).map(x => ({ face: x.face, block: x.block }));
        if (snap && snap.face && snap.selected) p.push({ face: snap.face, block: snap.selected });
        if (!p.length) return null;
        const slot = cubeNavigator.getSlot(p);
        return { slot: slot, path: p };
    } catch (e) { return null; }
}
function collectFileSlots(node, out, depth) {
    out = out || [];
    if (!node || !node.faces || (depth || 0) > 5) return out;
    for (const f of ['U', 'D', 'F', 'B', 'R', 'L']) {
        for (const sl of (node.faces[f] || [])) {
            if (!sl) continue;
            const m = /^__(?:ftload|ftattach)__(.+)$/.exec(String(sl.action || ''));
            if (m) out.push({ file: m[1], label: String(sl.label || '').replace(/^[^\w\u4e00-\u9fff]+/, '') });
            else if (sl.sub) collectFileSlots(sl.sub, out, (depth || 0) + 1);
        }
    }
    return out;
}
function fileTreeXlsxExport() {
    const say = (msg, err) => { console.log('[XLSX-OUT] ' + (err ? '✗ ' : '') + msg); broadcast({ type: 'nav', ev: 'dsh-answer', title: '📤 导出XLSX', op: 'xlsx-export', answer: (err ? '× ' : '') + msg }); };
    try {
        const sel = navSelectedSlot();
        const selAction = String((sel && sel.slot && sel.slot.action) || '');
        let files = [];
        const m0 = /^__(?:ftload|ftattach)__(.+)$/.exec(selAction);
        if (m0) files = [{ file: m0[1], label: String((sel.slot.label) || '') }];
        // 选中组/根 → 收集其子树里的文件 (文件树的"整组导出")
        if (!files.length && sel && sel.slot && sel.slot.sub) files = collectFileSlots(sel.slot.sub, []);
        // 🎯 3D 树场景: 选中的是**普通方块** (没有 📂 文件引用) → 直接把"这一个方块"导出成表
        //    (否则会一路回退到"导出整棵文件树" ✗ — 这正是用户遇到的: 明明选了方块却导出了所有方块)
        let localTree = null, localLabel = '';
        if (!files.length && sel && sel.slot && (sel.slot.sub || sel.slot.label)) {
            const _sl = sel.slot;
            localLabel = String(_sl.label || '').replace(/^[^\w\u4e00-\u9fff]+/, '').trim() || '选中的方块';
            // 包一层合成根 → cubeTreeToSheets 会把该方块当"一张表", 其子块当"行"
            const _E9 = () => { const a = []; for (let i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); return a; };
            localTree = { meta: { label: localLabel, kind: 'root' }, faces: { U: [_sl], D: _E9(), F: _E9(), B: _E9(), R: _E9(), L: _E9() } };
        }
        // 最后兜底 → 整棵文件树 (仅在什么都没选中/空方块时)
        if (!files.length && !localTree) { try { files = collectFileSlots(cubeNavigator.exportNavState().root, []); } catch (e) {} }
        if (!files.length && !localTree) { say('没有可导出的内容 — 选中一个方块(或文件树里的 📂 文件)再按', true); return; }
        const sheets = [];
        const usedNames = {};
        let srcs = 0, firstTree = null, firstLabel = '';
        if (localTree) {                 // 🎯 3D 树: 只导出"选中的那个方块"
            const _shs = cubeTreeToSheets(localTree, {});
            for (const sh of _shs) { usedNames[String(sh.name).slice(0, 28)] = 1; sheets.push({ name: String(sh.name).slice(0, 28), rows: sh.rows, links: sh.links || [] }); }
            srcs = 1; firstTree = localTree; firstLabel = localLabel;
        }
        for (const fi of files) {
            const f = fi.file;
            if (f.indexOf('..') >= 0 || f.indexOf('exports/') !== 0) continue;
            const full = path.join(__dirname, f);
            if (!fs.existsSync(full)) { console.log('[XLSX-OUT] 跳过(不存在): ' + f); continue; }
            let tree = null;
            try { const parsed = JSON.parse(fs.readFileSync(full, 'utf8')); tree = parsed.tree || parsed; } catch (e) { console.log('[XLSX-OUT] 跳过(解析失败): ' + f); continue; }
            if (!firstTree) { firstTree = tree; firstLabel = fi.label || path.basename(f).replace(/\.json$/, ''); }
            const shs = cubeTreeToSheets(tree, {});
            const multi = files.length > 1 || shs.length > 1;
            for (const sh of shs) {
                let nm = String(sh.name || 'sheet').slice(0, 28);
                if (usedNames[nm]) {                       // 重名 → 加文件前缀
                    const pre = (fi.label || path.basename(f).replace(/\.json$/, '')).replace(/[^\w\u4e00-\u9fff]/g, '').slice(0, 8);
                    let cand = (pre ? pre + '-' : '') + nm, k = 2;
                    const base = cand;
                    while (usedNames[cand]) { cand = base + '-' + k; k++; }
                    nm = cand.slice(0, 28);
                }
                usedNames[nm] = 1;
                sheets.push({ name: nm, rows: sh.rows, links: sh.links || [] });
            }
            srcs++;
        }
        if (!sheets.length) { say('没有可导出的内容 (文件为空或不可读)', true); return; }
        // 🔒 单文件导出 → 内嵌原始树 (保证"方块树→xlsx→方块树"结构无损); 多文件合并时不内嵌
        const buf = writeXlsxSheets(sheets, (srcs === 1 && firstTree) ? { tree: firstTree, label: firstLabel } : {});
        const xdir = xlsxDirPath();
        const _clean = (x) => String(x || '').replace(/[^\w\u4e00-\u9fff-]/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
        const base = localTree
            ? _clean(localLabel)
            : (files.length === 1
                ? _clean(files[0].label || path.basename(files[0].file).replace(/\.json$/, ''))
                : (_clean(path.basename(files[0].file).replace(/\.json$/, '')).slice(0, 20) + '等' + files.length + '个'));
        const d = new Date(), pp = n => String(n).padStart(2, '0');
        const stamp = '' + d.getFullYear() + pp(d.getMonth() + 1) + pp(d.getDate()) + '-' + pp(d.getHours()) + pp(d.getMinutes()) + pp(d.getSeconds());
        const rel = (xlsxDirRel() ? xlsxDirRel() + '/' : '') + (base || 'export') + '-' + stamp + '.xlsx';
        fs.writeFileSync(path.join(__dirname, rel), buf);
        const rows = sheets.reduce((a, x) => a + (x.rows || []).length, 0);
        say('✓ ' + (localTree ? ('选中方块「' + localLabel + '」') : (srcs + '个文件')) + ' → ' + sheets.length + '表/' + rows + '行 · ' + rel + ' · 下载 /api/file/download?f=' + encodeURIComponent(rel));
    } catch (e) { say('导出失败: ' + e.message, true); }
}

// ── 📥 XLSX 导入 (手势 DD'DD'): 弹输入框填路径 → 复用 /api/file/import-xlsx ──
function fileTreeXlsxImport() {
    const inFileTree = !!(treeSwaps.length && treeSwaps[treeSwaps.length - 1] && treeSwaps[treeSwaps.length - 1].kind === 'file');
    if (!inFileTree) { broadcast({ type: 'nav', ev: 'dsh-answer', title: '📥 导入XLSX', op: 'xlsx-import', answer: '× 请先进入文件树 (L\'LDD) 再用此手势' }); return; }
    broadcast({
        type: 'nav', ev: 'api-input', action: '/api/file/import-xlsx', label: '📥 导入XLSX → 文件.json',
        fieldLabel: 'xlsx 文件路径', placeholder: IS_WIN ? '例: C:\\Users\\你\\表格.xlsx' : '例: ~/表格.xlsx', allowEmpty: false,
        dialogId: newDialogId()
    });
    freezeForDialog('filetree-import-xlsx');
}

// 🏷 终端会话/窗口命名: 有信息包标记则用标记方块名, 否则时间ID (t-MMDD-HHMM)
function termSanitizeName(s) {
    return String(s || '')
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, '')  // 去 emoji
        .replace(/[^\w\u4e00-\u9fff-]/g, '-')
        .replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '')
        .slice(0, 24);
}
function termTimeId() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return 't-' + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
}
function termPkgName() {
    if (pkgMark && pkgMark.label) { const n = termSanitizeName(pkgMark.label); if (n) return n; }
    return termTimeId();
}
function termFromPkg(name) {
    return !!(pkgMark && pkgMark.label && termSanitizeName(pkgMark.label) === name);
}
function termUniqueName(name, existing) {
    let n = name, i = 2;
    while ((existing || []).indexOf(n) >= 0) { n = name + '-' + i; i++; }
    return n;
}

// ↻ 阶段七·历史方块: 记录"最近一次被执行的方块" (供 RR'+7 重复执行)
//    只记真正的"方块执行" (execute 事件), 不记导航/和弦/系统命令 ✓
let lastExecBlock = null;
let execBlockHist = [];          // 最近 20 条 (方便以后做"再上一步")
function rememberExecBlock(action, label, path) {
    if (!action) return;
    const rec = { action: action, label: label || '', path: path || [], ts: Date.now() };
    lastExecBlock = rec;
    execBlockHist.push(rec);
    if (execBlockHist.length > 20) execBlockHist.shift();
}
// ⏺ 魔方 GIF 录制 (DD'+3 开始/停止 · DD'+4 停止保存)
//    客户端渲染 + 抓帧 (canvas → JPEG) → POST 帧 → 服务端 ffmpeg 合成 GIF
let cubeRec = { on: false, dir: null, n: 0, t0: 0, tok: '', claimed: false };
const REC_FPS = 48;   // ⏫ 再翻倍 (用户要求)
const REC_W = 960;    // ⏫ 分辨率翻倍 (480 → 960)
function cubeRecStart() {
    if (cubeRec.on) { cubeRecStop(); return true; }        // 再按 = 停止并保存 (toggle ✓)
    try {
        const ts = new Date();
        const p = (x) => String(x).padStart(2, '0');
        const name = 'rec-' + ts.getFullYear() + p(ts.getMonth() + 1) + p(ts.getDate()) + '-' + p(ts.getHours()) + p(ts.getMinutes()) + p(ts.getSeconds());
        const dir = path.join(__dirname, 'recordings', name);
        fs.mkdirSync(dir, { recursive: true });
        const tok = 'r' + Date.now();
        cubeRec = { on: true, dir: dir, n: 0, t0: Date.now(), tok: tok, claimed: false };
        broadcast({ type: 'nav', ev: 'cube-record', on: true, fps: REC_FPS, w: REC_W, tok: tok });
        broadcast({ type: 'nav', ev: 'rule-toast', msg: '⏺ 开始录制魔方 (DD\'+4 停止并保存 GIF)' });
        console.log('[REC] ⏺ 开始 → ' + dir);
    } catch (e) { console.log('[REC] 启动失败 ' + e.message); }
    return true;
}
function cubeRecStop() {
    if (!cubeRec.on) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '⏺ 当前没有在录制' }); return false; }
    const dir = cubeRec.dir, n = cubeRec.n, ms = Date.now() - cubeRec.t0;
    cubeRec.on = false;
    broadcast({ type: 'nav', ev: 'cube-record', on: false });
    console.log('[REC] ⏹ 停止: ' + n + ' 帧 / ' + (ms / 1000).toFixed(1) + 's');
    // 等最后一帧落盘 → ffmpeg 合成 GIF
    setTimeout(function () {
        try {
            if (n < 2) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '⏹ 帧数太少 (' + n + '), 未生成 GIF' }); return; }
            const base = '魔方录制-' + path.basename(dir).replace(/^rec-/, '');
            const mp4 = path.join(__dirname, 'exports', base + '.mp4');
            // 🎞 按【实测平均帧率】合成 → 播放速度 = 录制速度 (抓帧节奏有抖动, 不能写死 12)
            const _fps = Math.max(4, Math.min(60, Math.round(n / Math.max(0.4, ms / 1000))));   // 上限 60 (多页同录时会 >24, 钳死会变慢放 ✗)
            console.log('[REC] 合成 MP4: ' + n + ' 帧 / ' + (ms / 1000).toFixed(1) + 's → ' + _fps + ' fps');
            // H.264: 尺寸须为偶数 (scale 兜底) · yuv420p 保证浏览器/播放器通用 · faststart 便于网页播放
            require('child_process').execSync(
                'ffmpeg -y -loglevel error -framerate ' + _fps + ' -i ' + JSON.stringify(path.join(dir, 'frame-%04d.jpg')) +
                ' -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" -c:v libx264 -pix_fmt yuv420p -crf 20 -preset veryfast -movflags +faststart ' + JSON.stringify(mp4),
                { timeout: 180000 });
            const kb = Math.round(fs.statSync(mp4).size / 1024);
            const rel = 'exports/' + path.basename(mp4);
            const url = '/api/file/download?f=' + encodeURIComponent(rel);
            broadcast({ type: 'nav', ev: 'dsh-answer', title: '⏺ 录制', op: 'mp4', answer: '✓ MP4 已生成: ' + rel + ' (' + n + ' 帧 · ' + _fps + 'fps · ' + kb + ' KB) → 浏览器下载' });
            broadcast({ type: 'nav', ev: 'rule-toast', msg: '✓ MP4 下载: ' + path.basename(mp4) + ' (' + kb + ' KB)' });
            // 🌐 直接走浏览器下载 (同 /api/file/download 的 attachment 方式)
            broadcast({ type: 'nav', ev: 'cube-record-saved', url: url, name: path.basename(mp4), kb: kb, frames: n });
            console.log('[REC] ✓ MP4 → ' + rel + ' (' + kb + ' KB, ' + n + ' 帧) → 已通知浏览器下载');
            // 🧹 帧目录滚动清理 (960px×48fps ≈ 11MB/s!) — 只留最近 1 次
            try {
                const rdir = path.join(__dirname, 'recordings');
                const dirs = fs.readdirSync(rdir).filter(function (x) { return /^rec-/.test(x); }).sort();
                dirs.slice(0, Math.max(0, dirs.length - 1)).forEach(function (d) {   // 只留最近 1 次 (960px/48fps 很占地方)
                    try { fs.rmSync(path.join(rdir, d), { recursive: true, force: true }); console.log('[REC] 🧹 清理旧帧目录 ' + d); } catch (e2) {}
                });
            } catch (e3) {}
        } catch (e) {
            console.log('[REC] × ffmpeg 失败: ' + e.message);
            broadcast({ type: 'nav', ev: 'rule-toast', msg: '× GIF 合成失败: ' + String(e.message).slice(0, 80) });
        }
    }, 400);
    return true;
}

// 📥 缓冲文件夹处理 (与 exports/ 同级): 放入文件 → DD'+7 → pi 提取关键词语 → 挂到「📚 词汇」块下
//    · 词汇块在【根级】(1 级) → 词在它的子体里 (2 级) = "最多 2 级" ✓
//    · 处理完文件移到 inbox/done/<时间戳>/ ✓ 不丢原件
const INBOX_DIR = path.join(__dirname, 'inbox');
const INBOX_EXTS = /\.(md|markdown|txt|json|js|mjs|cjs|ts|py|el|sh|css|html?|csv|log|yml|yaml|ini|conf|el)$/i;
const INBOX_MAX_CHARS = 24000;
const INBOX_MAX_WORDS = 12;
let __inboxBusy = false;

function inboxEnsure() { try { fs.mkdirSync(INBOX_DIR, { recursive: true }); } catch (e) {} }
function inboxList() {
    try {
        return fs.readdirSync(INBOX_DIR)
            .filter(function (f) { return INBOX_EXTS.test(f) && fs.statSync(path.join(INBOX_DIR, f)).isFile(); })
            .sort();
    } catch (e) { return []; }
}

// 找/建根级「📚 词汇」块 → 返回路径
function vocabAnchorPath() {
    try {
        const st = cubeNavigator.exportNavState ? cubeNavigator.exportNavState() : null;
        const root = st && st.root; if (!root) return null;
        for (const f of ['U', 'D', 'F', 'B', 'R', 'L']) {
            const arr = root.faces[f] || [];
            for (let i = 0; i < arr.length; i++) {
                const sl = arr[i];
                if (sl && sl.label && /词汇/.test(String(sl.label))) return [{ face: f, block: i + 1 }];
            }
        }
        for (const f of ['U', 'D', 'F', 'B', 'R', 'L']) {
            const arr = root.faces[f] || [];
            for (let i = 0; i < arr.length; i++) {
                const sl = arr[i];
                if (!sl || sl.type === 'empty' || !sl.label) {
                    if (cubeNavigator.setSlot([{ face: f, block: i + 1 }], { type: 'action', label: '📚 词汇', action: '' })) {
                        console.log('[INBOX] 创建词汇块 @ ' + f + (i + 1));
                        return [{ face: f, block: i + 1 }];
                    }
                }
            }
        }
    } catch (e) { console.log('[INBOX] vocabAnchor × ' + e.message); }
    return null;
}

// 把词挂到词汇块子体 (2 级) — 去重 + 填空槽
function appendWordsToVocab(words) {
    const p = vocabAnchorPath(); if (!p) return 0;
    const blk = cubeNavigator.getSlot(p); if (!blk) return 0;
    if (!blk.sub || !blk.sub.faces) {
        blk.sub = CubeNavigator.deserialize({ meta: { label: (blk.label || '词汇') + '-词', kind: 'folder' }, faces: {} });
    }
    const sub = blk.sub;
    const exist = new Set();
    (function collect(n) {
        if (!n || !n.faces) return;
        for (const f of ['U', 'D', 'F', 'B', 'R', 'L']) {
            for (const sl of (n.faces[f] || [])) {
                if (sl && sl.label) exist.add(String(sl.label));
                if (sl && sl.sub) collect(sl.sub);
            }
        }
    })(sub);
    let added = 0;
    for (const w of words) {
        if (!w || exist.has(w)) continue;
        let placed = false;
        for (const f of ['U', 'D', 'F', 'B', 'R', 'L']) {
            if (!sub.faces[f]) sub.faces[f] = [];
            for (let i = 0; i < 9; i++) {
                const sl = sub.faces[f][i];
                if (!sl || sl.type === 'empty' || !sl.label) {
                    sub.faces[f][i] = { type: 'action', label: String(w).slice(0, 24), action: '!type:' + String(w).slice(0, 24) };
                    exist.add(w); added++; placed = true; break;
                }
            }
            if (placed) break;
        }
        if (!placed) break;   // 子体满了
    }
    if (added) { saveCubeTree(); broadcast({ type: 'cube-tree-refresh' }); }
    console.log('[INBOX] 词汇块 +' + added + ' 词 @ ' + linkPathStr(p));
    return added;
}

function inboxParseWords(ans) {
    const t = String(ans || '');
    let arr = null;
    const m = t.match(/\[[\s\S]*?\]/);
    if (m) { try { arr = JSON.parse(m[0]); } catch (e) {} }
    if (!Array.isArray(arr)) {
        arr = t.split(/[\n,，、;；]+/).map(function (x) { return x.replace(/^[-*\d.\s"']+|["'\s]+$/g, '').trim(); }).filter(Boolean);
    }
    const out = [], seen = new Set();
    for (const w of (arr || [])) {
        const v = String(w).replace(/[\r\n]/g, ' ').trim().slice(0, 24);
        if (!v || v.length > 24 || /^[\[{]/.test(v)) continue;
        if (seen.has(v)) continue;
        seen.add(v); out.push(v);
        if (out.length >= INBOX_MAX_WORDS) break;
    }
    return out;
}

function processInbox() {
    inboxEnsure();
    if (__inboxBusy) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '📥 缓冲处理中, 请稍候' }); return false; }
    const files = inboxList();
    if (!files.length) {
        broadcast({ type: 'nav', ev: 'rule-toast', msg: '📥 缓冲夹是空的 — 把文件放进 ' + INBOX_DIR + ' 再按 DD\'+7' });
        return false;
    }
    __inboxBusy = true;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const doneDir = path.join(INBOX_DIR, 'done', stamp);
    let totalAdded = 0, i = 0;
    broadcast({ type: 'nav', ev: 'rule-toast', msg: '📥 开始处理 ' + files.length + ' 个文件 (pi 提取词…)' });

    function next() {
        if (i >= files.length) {
            __inboxBusy = false;
            try { fs.mkdirSync(doneDir, { recursive: true }); files.forEach(function (f) { try { fs.renameSync(path.join(INBOX_DIR, f), path.join(doneDir, f)); } catch (e) {} }); } catch (e) {}
            broadcast({ type: 'nav', ev: 'dsh-answer', title: '📥 缓冲', op: 'inbox', answer: '✓ ' + files.length + ' 个文件 → 新增 ' + totalAdded + ' 个词 (挂在「📚 词汇」下)' });
            broadcast({ type: 'nav', ev: 'rule-toast', msg: '✓ 缓冲处理完成: ' + files.length + ' 文件 · ' + totalAdded + ' 新词' });
            console.log('[INBOX] ✓ 完成: ' + files.length + ' 文件, +' + totalAdded + ' 词 → ' + doneDir);
            return;
        }
        const fname = files[i++];
        let text = '';
        try { text = fs.readFileSync(path.join(INBOX_DIR, fname), 'utf8').slice(0, INBOX_MAX_CHARS); } catch (e) { text = ''; }
        if (!text.trim()) { console.log('[INBOX] 跳过空/二进制文件: ' + fname); return next(); }
        const prompt = [
            '你是词汇提取器。请从下面的文件内容中提取"关键术语 / 概念 / 命令 / 专有名词 / 人名 / 产品名"。',
            '要求:',
            '1) 最多 ' + INBOX_MAX_WORDS + ' 个;',
            '2) 每个词 ≤ 12 个汉字 (英文词也可);',
            '3) 不要句子、不要解释、不要重复;',
            '4) 只输出一个 JSON 数组, 例如 ["光锥","互补原理"]。',
            '',
            '文件: ' + fname,
            '=====',
            text,
            '====='
        ].join('\n');
        console.log('[INBOX] 🤖 pi 处理: ' + fname + ' (' + text.length + ' 字符)');
        piRun(prompt, {
            label: '📥 ' + fname.slice(0, 16),
            onDone: function (ans) {
                try {
                    const words = inboxParseWords(ans);
                    const added = words.length ? appendWordsToVocab(words) : 0;
                    totalAdded += added;
                    console.log('[INBOX] ' + fname + ' → ' + words.length + ' 词 (新增 ' + added + '): ' + words.join(' '));
                    broadcast({ type: 'nav', ev: 'rule-toast', msg: '📥 ' + fname.slice(0, 18) + ': ' + words.length + ' 词 (+' + added + ')' });
                } catch (e) { console.log('[INBOX] × ' + fname + ': ' + e.message); }
                next();
            }
        });
    }
    next();
    return true;
}

// ● 方块右上角圆点标记: 写 slot.dot (green/yellow/red; 空=清除 → 自动: 子体蓝/默认白)
function setBlockDot(color) {
    try {
        const path = navCursorPath();
        if (!path || !path.length) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '● 请先选中一个方块' }); return; }
        const slot = cubeNavigator.getSlot(path);
        if (!slot) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '● 当前位置不是方块' }); return; }
        if (color) slot.dot = color; else delete slot.dot;
        saveCubeTree();
        const NAMES = { green: '🟢 绿', yellow: '🟡 黄', red: '🔴 红' };
        broadcast({ type: 'nav', ev: 'rule-toast', msg: color ? ('● 已标记 ' + (NAMES[color] || color) + ' · ' + linkPathStr(path)) : ('● 已清除标记 · ' + linkPathStr(path)) });
        broadcast({ type: 'cube-tree-refresh' });   // 客户端重拉树重绘
        console.log('[DOT] ' + (color || '清除') + ' @ ' + linkPathStr(path));
    } catch (e) { console.log('[DOT] × ' + e.message); }
}

// ↻ 重复执行上一个历史方块 (RR'+7): 光圈先跳回去 (看得见在哪儿) → 再执行
function repeatLastBlock() {
    const h = lastExecBlock;
    if (!h || !h.action) {
        broadcast({ type: 'nav', ev: 'repeat-last', ok: false, answer: '还没有执行过方块' });
        console.log('[REPEAT] 无历史方块');
        return;
    }
    const _pathStr = linkPathStr(h.path || []);
    console.log('[REPEAT] ↻ ' + (h.label || '') + ' | ' + String(h.action).slice(0, 60) + ' | ' + (_pathStr || '(路径未记录)'));
    broadcast({ type: 'nav', ev: 'repeat-last', ok: true, label: h.label, action: String(h.action).slice(0, 80), path: _pathStr });
    // ① 光圈跳回去那个方块 (和 #goto: 同一套跳转) — 跳完广播 nav 让画面光圈也跟过去
    try {
        if (h.path && h.path.length) {
            gotoBlock(h.path);
            try { broadcast({ type: 'nav', ev: 'repeat-jump', nav: cubeNavigator.snapshot() }); } catch (e) {}
        }
    } catch (e) { console.log('[REPEAT] 跳转失败 ' + e.message); }
    // ② 再执行 (稍等, 等跳转稳定 + 避免和跳转的广播打架)
    setTimeout(function () {
        try { navExecuteEmit(h.action, h.label); }
        catch (e) { console.log('[REPEAT] × ' + e.message); }
    }, 160);
}

function navExecuteEmit(execAction, execLabel) {
    // ↻ 顶层记录"刚执行的方块" 供 RR'+7 重复 —— 覆盖所有执行入口
    //    (/nav-enter 点块 · /nav-move 手势 · 客户端 · 链接跳转 …)
    //    跳过内部导航标记 (action 以 !nav- 开头的不是用户方块)
    try { if (execAction && !/^!nav-/.test(String(execAction))) rememberExecBlock(execAction, execLabel, navCursorPath()); } catch (e) {}
    // 🧩 一键整合方块 (把本面其他方块收进当前选中方块作为子体)
    if (execAction && /^__integrate__$/.test(String(execAction).trim())) {
        cubeIntegrate();
        return;
    }
    // ✂️ 一键分离方块 (把选中方块的子体散回本面) — 整合的逆操作
    if (execAction && /^__split__$/.test(String(execAction).trim())) {
        cubeSplit();
        return;
    }
    // 🪟 抬窗口方块: action = !win:terminal|browser|emacs|editor (切到哪个窗口就把焦点给它)
    if (execAction && /^!win:[\w-]+$/i.test(String(execAction).trim())) {
        const _k = String(execAction).trim().slice(5).toLowerCase();
        const _r = activateWindowBy(_k);
        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🪟 窗口', op: 'win', answer: _r.ok ? ('✓ 已切到 ' + _k + ' (' + String(_r.name || '').slice(0, 24) + ')') : ('× ' + _r.error) });
        return;
    }
    // ⟲ 返回上一个链接方块
    if (execAction && /^__linkback__$/.test(String(execAction).trim())) {
        cubeLinkBack();
        return;
    }
    // 🔗 链接方块: #goto:<路径> → 魔方内跳转到目标方块 (块间流动)
    if (execAction && /^#goto:/.test(String(execAction))) {
        const _gs = String(execAction).slice(6).trim();
        const _segs = _gs.split('/').map(function (t) {
            const m = /^\s*([UDFBRL])\s*([1-9])\s*$/i.exec(String(t));
            return m ? { face: m[1].toUpperCase(), block: parseInt(m[2], 10) } : null;
        }).filter(Boolean);
        if (!_segs.length) {
            broadcast({ type: 'nav', ev: 'dsh-answer', title: '🔗 跳转', op: 'goto', answer: '× 链接路径无效: ' + _gs });
        } else {
            try {
                        pushLinkJump(navCursorPath());                           // ⟲ 记来源, 供"返回上一个链接"
                gotoBlock(_segs);
                broadcast({ type: 'nav', ev: 'dsh-answer', title: '🔗 跳转', op: 'goto', answer: '→ ' + linkPathStr(_segs) + ' (⟲ L\'L\'L\'L\' 可返回)' });
                console.log('[GOTO] → ' + linkPathStr(_segs) + ' ← 来源 ' + linkPathStr(_from));
            } catch (e) {
                broadcast({ type: 'nav', ev: 'dsh-answer', title: '🔗 跳转', op: 'goto', answer: '× ' + e.message });
            }
        }
        return;
    }
    // 🤖 pi agent: #pi:<任务> 直接问 / __piask__ 弹输入框 (纯魔方输入)
    if (execAction && /^#pi:/.test(String(execAction))) {
        // 🧠 在当前方块下新建子体 (追问 → 概念长在这块上, 而不是只进 L2 输出)
        const _piPath = navCursorPath();
        const _piLabel = String(execLabel || '').replace(/^[^\w\u4e00-\u9fff]+/, '').trim();
        // ⏭ 幂等护栏: 该方块**已有子体** = 已经查过了 → 不再重复调用 pi
        //    (哲学阐释自动生成的 🔑/🔗 追问块, 查过一次就长出了子体; 重复执行只会白跑一次 agent)
        try {
            const _cur = (_piPath && _piPath.length) ? cubeNavigator.getSlot(_piPath) : null;
            let _nSub = 0;
            if (_cur && _cur.sub && _cur.sub.faces) {
                for (const _fk of ['U', 'D', 'F', 'B', 'R', 'L']) {
                    for (const _x of (_cur.sub.faces[_fk] || [])) { if (_x && (_x.label || _x.action || _x.sub)) _nSub++; }
                }
            }
            if (_nSub > 0) {
                broadcast({ type: 'nav', ev: 'dsh-answer', title: '🧠 追问', op: 'pi-skip', answer: '⏭ 该方块已有 ' + _nSub + ' 个子体 (已查询过, 跳过重复执行) — 要重查请先清空子体 (L\' L U\' U 或 🗑)' });
                broadcast({ type: 'nav', ev: 'pi-skip', path: linkPathStr(_piPath), subs: _nSub });
                console.log('[PI-SKIP] ' + linkPathStr(_piPath) + ' 已有 ' + _nSub + ' 子块 → 跳过重复查询');
                return;
            }
        } catch (e) { console.log('[PI-SKIP] 检查 × ' + e.message); }
        let _piTask = String(execAction).slice(4);
        // 「请解释「X」的哲学含义」这类 → 走哲学模板 (释义词/要点/关键词 都是短词 → 块标签 ≤5 字)
        const _chain = navAncestorContext(_piPath);
        if (/解释|哲学|含义|概念|意义/.test(_piTask)) {
            const _t = _piTask.replace(/^请?解释[「『"“]?/, '').replace(/[」』"”]?(的)?(哲学)?(含义|意思|意义|概念).*$/, '').trim() || _piLabel || _piTask;
            _piTask = philoPrompt(_t, _chain);
        } else if (_chain.length) {
            _piTask = '语境: 该任务所在的魔方块树路径为 ' + _chain.join(' › ') + '（从上层到当前块）\n\n' + _piTask;
        }
        piRun(_piTask, {
            label: execLabel || '',
            onDone: function (ans) {
                try {
                    if (!_piPath || !_piPath.length) return;
                    applyPhilosophy(_piPath, _piLabel || '追问', ans);
                    if (typeof broadcast === 'function') broadcast({ type: 'nav', ev: 'dsh-answer', title: '🧠 追问', op: 'inline', answer: '✓ 已在当前方块下写入子体' });
                } catch (e) { console.log('[PI-INLINE] × ' + e.message); }
            }
        });
        return;
    }
    if (execAction && String(execAction).trim() === '__piask__') {
        broadcast({ type: 'nav', ev: 'api-input', action: '/api/pi/ask', label: '问 pi agent (自开发)', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
        return;
    }
    // ESC 键: 发送到焦点窗口 (手势 UU'UU)
    if (execAction && String(execAction).trim() === '__esc__') {
        try { executeAction('Escape'); } catch (e) { console.log('[ESC] x ' + e.message); }
        broadcast({ type: 'nav', ev: 'rule-toast', msg: 'Esc ESC 已发送' });
        return;
    }
    // 📋 方块拷贝: __copy__ = 当前块→剪贴板 · __paste__ = 剪贴板→当前块 (深拷贝, 互不影响)
    if (execAction && /^__copy__$/.test(String(execAction).trim())) {
        try {
            const _cp = navCursorPath();
            if (!_cp || !_cp.length) throw new Error('无当前块');
            const _cs = cubeNavigator.getSlot(_cp);
            if (!_cs || (!_cs.label && !_cs.action && !_cs.sub)) throw new Error('当前块为空');
            cubeClipboard = JSON.parse(JSON.stringify(_cs));
            const _n = (function cnt(n) { let c = 1; for (const fk of ['U','D','F','B','R','L']) for (const sl of ((n.faces)||{})[fk] || []) { if (sl && (sl.label || sl.action || sl.sub)) c += cnt(sl.sub || { faces: {} }); } return c; })(cubeClipboard.sub || { faces: {} });
            broadcast({ type: 'nav', ev: 'rule-toast', msg: '📋 已拷贝「' + String(_cs.label || '').slice(0, 12) + '」(' + _n + ' 块) — 到目标块执行 📋粘贴' });
            console.log('[COPY] 📋 ' + linkPathStr(_cp) + ' → 剪贴板 (' + _n + ' 块)');
        } catch (e) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '📋 拷贝 × ' + e.message }); }
        return;
    }
    if (execAction && /^__paste__$/.test(String(execAction).trim())) {
        try {
            if (!cubeClipboard) throw new Error('剪贴板为空 — 先在源块执行 📋拷贝');
            const _pp2 = navCursorPath();
            if (!_pp2 || !_pp2.length) throw new Error('无当前块');
            const _old2 = cubeNavigator.getSlot(_pp2) || {};
            const _np = JSON.parse(JSON.stringify(cubeClipboard));   // 再深拷贝: 粘贴多次互不影响
            if (!_np.sub && _old2.sub) _np.sub = _old2.sub;         // 剪贴板无子体 → 保留目标原子体
            if (!cubeNavigator.setSlot(_pp2, _np)) throw new Error('写入失败');
            saveCubeTree();
            broadcast({ type: 'nav', ev: 'rule-toast', msg: '📋 已粘贴「' + String(_np.label || '').slice(0, 12) + '」→ ' + linkPathStr(_pp2) });
            broadcast({ type: 'cube-tree-refresh' });
            console.log('[COPY] 📋 粘贴 → ' + linkPathStr(_pp2));
        } catch (e) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '📋 粘贴 × ' + e.message }); }
        return;
    }
    // Return 键: 发送回车到焦点窗口 (手势 UU'U'U')
    if (execAction && String(execAction).trim() === '__return__') {
        try { executeAction('Return'); } catch (e) { console.log('[RETURN] x ' + e.message); }
        broadcast({ type: 'nav', ev: 'rule-toast', msg: 'Enter Return 已发送' });
        return;
    }
    // 直执行型和弦 (拷贝/粘贴) 的空动作: 逻辑已在和弦层完成, 不触发按键
    if (execAction && String(execAction).trim() === '__noop__') return;
    // 📄 阅读器: __pager__ = 打开分页阅读器 (一次一屏 · 前一页/下一页 · Agent 回答全文)
    if (execAction && String(execAction).trim() === '__pager__') {
        broadcast({ type: 'nav', ev: 'pager-open' });
        return;
    }
    // 💘 elisp: #lisp:(...) 内联求值 / #fn:名字 调用 defun (函数即方块)
    if (execAction && /^#lisp:/.test(String(execAction))) {
        elispRun(String(execAction).slice(6), elispCtx(execAction, execLabel));
        try { elisp.runHooks('execute-hook', elispCtx(execAction, execLabel)); } catch (e) {}
        return;
    }
    if (execAction && /^#fn:([A-Za-z][\w-]*)$/.test(String(execAction).trim())) {
        elispCallFn(String(execAction).trim().slice(4), elispCtx(execAction, execLabel));
        try { elisp.runHooks('execute-hook', elispCtx(execAction, execLabel)); } catch (e) {}
        return;
    }
    // 📜 规则方块: #rule:<id> → 执行该规则; 规则 pattern 匹配 → 规则优先于内置 (系统自扩展点)
    if (execAction && /^#rule:/.test(String(execAction))) {
        const _r = getRule(String(execAction).slice(6).trim());
        if (_r) { try { runRule(_r, { action: String(execAction), label: execLabel || '' }); } catch (e) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '📜 规则× ' + e.message }); } }
        else broadcast({ type: 'nav', ev: 'rule-toast', msg: '📜 未知规则: ' + execAction });
        return;
    }
    if (execAction && String(execAction)[0] === '#') {
        const _mr = matchActionRule(String(execAction));
        if (_mr) { try { runRule(_mr, { action: String(execAction), label: execLabel || '' }); } catch (e) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '📜 规则× ' + e.message }); } return; }
    }
    // 🔢 变量方块: action = #var:<key> → 执行时求值并展示 (值随用随取, 永远最新)
    if (execAction && /^#var:/.test(String(execAction))) {
        try { if (__varHook) __varHook(String(execAction), execLabel || ''); } catch (e) {}
        return;
    }
    // ⌨ 命令方块: action = __cmd:<原子序列> → 逐原子回放 (与物理手势完全同路径)
    if (execAction && /^__cmd:/.test(String(execAction))) {
        try { if (__cmdHook) __cmdHook(String(execAction)); else broadcast({ type: 'nav', ev: 'file-error', error: '命令模块未就绪' }); } catch (e) {}
        return;
    }
    // 🧩 预置方块: action = /preset/files|vocab|caps → 子体实时生成 (一切皆方块)
    if (execAction && /^\/preset\/(files|vocab|caps|keys|cmds)$/.test(String(execAction).trim())) {
        try { if (__presetHook) __presetHook(String(execAction).trim(), execLabel || ''); else broadcast({ type: 'nav', ev: 'file-error', error: '预置模块未就绪' }); } catch (e) {}
        return;
    }
    // 🧩 文件动作: __ftload__<file>=挂载为可编辑新3D树 / __ftdel__<file>=删除 (任意树内可用)
    if (execAction && /^__ft(load|del|attach)__/.test(String(execAction))) {
        try { if (__ftActionHook) __ftActionHook(String(execAction), execLabel || ''); else broadcast({ type: 'nav', ev: 'file-error', error: '文件模块未就绪' }); } catch (e) {}
        return;
    }
    // 📦 action = #package / #package:send / #package:preview → 打包当前块+全部子体 (不触发按键)
    if (execAction && /^#package/.test(String(execAction))) {
        try { if (__pkgSendHook) __pkgSendHook(String(execAction), execLabel || ''); else broadcast({ type: 'nav', ev: 'pkg-error', error: '信息包模块未就绪' }); } catch (e) {}
        return;
    }
    console.log('[EXEC] action=' + JSON.stringify(execAction) + ' label=' + JSON.stringify(execLabel));
    if (!execAction) return;
    // 🔌 API 动作: action 以 /api/ 开头 → 调用 HTTP 接口而非键盘宏
    if (execAction.startsWith('/api/')) {
        (async () => {
            try {
                const http = require('http');
                const call = (method, apiPath, body) => new Promise((resolve, reject) => {
                    const req = http.request({ host: '127.0.0.1', port: PORT || 8765, path: encodeURI(apiPath), method,
                        headers: { 'Content-Type': 'application/json' } }, res => {
                        let b = ''; res.on('data', c => b += c);
                        res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(new Error('bad json')); } });
                    });
                    req.on('error', reject);
                    if (body) req.write(JSON.stringify(body));
                    req.end();
                });
                const askMatch = execAction.match(/^\/api\/dsh\/s\/(session-[0-9a-f-]+)\/ask$/i);
                if (askMatch) {
                    // ask 需要问题 → 让客户端弹输入框 (手势: LLLL确定 / L'L'L'L'取消)
                    broadcast({ type: 'nav', ev: 'dsh-ask-input', sid: askMatch[1], action: execAction, label: execLabel || '', dialogId: newDialogId() });
                    freezeForDialog('dsh-ask ' + askMatch[1].slice(0, 12));   // 🧊 弹窗期内 LLLL=确定 L'L'L'L'=取消
                    return;
                }
                // 参数类命令 (emacs求值 / tui发键输入) → 客户端弹输入框
                if (/\/api\/emacs\/eval$/.test(execAction) || /\/api\/tui\/s\/[^/]+\/(keys|type)$/.test(execAction) || /\/api\/browser\/(open|eval)$/.test(execAction) || /\/api\/browser\/t\/[0-9a-f-]+\/(open|eval)$/i.test(execAction) || /\/api\/terminal\/s\/[^/]+\/(run|keys)$/.test(execAction) || /\/api\/terminal\/s\/[^/]+\/w\/[^/]+\/keys$/.test(execAction) || /\/api\/vocab\/from-file$/.test(execAction) || /\/api\/file\/import-xlsx$/.test(execAction) || /\/api\/terminal\/(new|kill|switch)$/.test(execAction) || /\/api\/terminal\/s\/[^/]+\/w-new$/.test(execAction) || /\/api\/emacs\/here\/(eval|type|new-buffer|mx|bm-set|bm-jump)$/.test(execAction) || /\/api\/pi\/ask$/.test(execAction)) {
                    // ➕ 新建会话/窗口: 弹输入框. 预填 = 标记方块名(有信息包标记时) 否则 时间ID; 允许留空由服务端兜底
                    const _isNewTerm = /\/api\/terminal\/new$/.test(execAction) || /\/api\/terminal\/s\/[^/]+\/w-new$/.test(execAction);
                    let _extra = {};
                    if (/\/api\/emacs\/here\/eval$/.test(execAction)) _extra = { fieldLabel: 'Elisp 表达式 (在当前缓冲区求值)', placeholder: '例: (buffer-name) / (point)', allowEmpty: false };
                    else if (/\/api\/emacs\/here\/type$/.test(execAction)) _extra = { fieldLabel: '要插入缓冲区的文本', placeholder: '文本 (插入到末尾)', allowEmpty: false };
                    else if (/\/api\/emacs\/here\/new-buffer$/.test(execAction)) { const _pf3 = termPkgName(); _extra = { prefill: _pf3, allowEmpty: true, fieldLabel: '新缓冲区名 (留空自动)', placeholder: '留空 = 自动命名' }; }
                    else if (/\/api\/emacs\/here\/mx$/.test(execAction)) _extra = { fieldLabel: 'M-x 命令名 (与 Emacs 完全一致)', placeholder: '例: bookmark-bmenu-list / org-agenda / magit-status', allowEmpty: false };
                    else if (/\/api\/emacs\/here\/bm-set$/.test(execAction)) _extra = { fieldLabel: '书签名', placeholder: '例: my-notes', allowEmpty: false };
                    else if (/\/api\/emacs\/here\/bm-jump$/.test(execAction)) _extra = { fieldLabel: '书签名 (跳转)', placeholder: '例: config', allowEmpty: false };
                    else if (/\/api\/pi\/ask$/.test(execAction)) _extra = { fieldLabel: '问 pi agent (有 📌 信息包标记会自动带上)', placeholder: '例: 帮我修一下 xxx 方块', allowEmpty: false };
                    if (_isNewTerm) {
                        const _pf = termPkgName(), _fromPkg = termFromPkg(_pf);
                        _extra = {
                            prefill: _pf, allowEmpty: true,
                            fieldLabel: _fromPkg ? ('名称 · 取自标记方块「' + _pf + '」') : '名称 · 时间ID (可直接改)',
                            pkgHint: _fromPkg ? ('📌 用标记方块命名: ' + _pf) : ''
                        };
                    }
                    _extra.dialogId = newDialogId();   // 🎛 一次弹框一个令牌 → 多客户端重复确认只执行一次
                    broadcast(Object.assign({ type: 'nav', ev: 'api-input', action: execAction, label: execLabel || '' }, _extra));
                    freezeForDialog('api-input ' + execAction.slice(0, 40));   // 🧊 弹窗期内 LLLL=确定 L'L'L'L'=取消
                    return;
                }
                const isPost = /\/(ask|summary)$/.test(execAction);
                const data = isPost ? await call('POST', execAction, {}) : await call('GET', execAction);
                if (data && data.ok === false || data.error) throw new Error(data.error || '接口错误');
                const ans = data.answer || ('✓ ' + (data.count != null ? data.count + ' 条消息' : '完成'));
                broadcast({ type: 'nav', ev: 'dsh-answer', title: execLabel || '', op: execAction.slice(1, 40), answer: String(ans).slice(0, 400) });
            } catch (e) {
                broadcast({ type: 'nav', ev: 'dsh-answer', title: execLabel || '', op: 'api', answer: '× ' + e.message });
            }
        })();
        pushRecent({ type: 'gesture', ts: Date.now(), mode: uiMode, action: execAction, label: execLabel, sequence: [], src: '', cur: '' });
        return;
    }
    if (execAction.startsWith('!') && NAV_SYS_UI_SET.has(execAction)) {
        syncServerModeFromCommand(execAction);
        pushRecent({ type: 'cmd', ts: Date.now(), mode: uiMode, action: execAction, label: execLabel });
        broadcast({ type: 'gesture', action: execAction, label: execLabel });
    } else if (execAction === '__work__' || execAction === '__workspace__') {
        // 🧩 工作区切换方块 (与 R'R+7 等价)
        try { toggleWorkspace(navCursorPath()); } catch (e) { console.log('[WORK] × ' + e.message); }
    } else if (/^!type:/i.test(execAction)) {
        // ⌨ 输入文本到"当前焦点窗口" (不抢焦点/不强制终端) — 字母表/符号输入用
        const _txt = execAction.slice(6);
        try {
            if (IS_WIN) { platform.typeText(_txt); console.log('[TYPE] ' + JSON.stringify(_txt).slice(0, 60) + ' → 当前焦点窗口 (win)'); }
            else execSync(`xdotool type --clearmodifiers --delay 2 '${_txt.replace(/'/g, "'\\''")}'`, { timeout: 3000 });
            console.log('[TYPE] ' + JSON.stringify(_txt) + ' → 当前焦点窗口');
        } catch (e) { console.error('[TYPE] ✗ ' + e.message); }
    } else if (/^!tab(!?@[^:]*)?:/i.test(execAction)) {
        // ⌨ 网页内按键 (CDP 直发标签, 不受焦点影响)
        const _mt = execAction.match(/^!tab(?:!?@([^:]*))?:(.+)$/i);
        const _strict = /^!tab!@/i.test(execAction);
        const _hint = (_mt[1] || '').trim();
        const _spec = _mt[2].trim();
        browserSendKey(_spec, _hint, _strict).catch(e => ({ error: String((e && e.message) || e) })).then(r => {
            if (r.error) { console.log('[TABKEY] ✗ ' + r.error); broadcast({ type: 'nav', ev: 'dsh-answer', title: '⌨', op: 'tabkey', answer: '✗ ' + r.error }); }
            else {
                const _fb = r.note ? ' (' + r.note + ')' : '';
                console.log('[TABKEY] ' + _spec + ' → ' + r.tab + _fb);
                broadcast({ type: 'nav', ev: 'dsh-answer', title: '⌨', op: 'tabkey', answer: '⌨ ' + _spec + ' → ' + r.tab + _fb });
            }
        });
    } else if (/^!url:/i.test(execAction)) {
        // 🌐 网址方块: action = !url:https://…
        //    内部转调 /api/browser/open (走已验证的 CDP 开新标签 + 重建 🌐 挂载树)
        const _u = execAction.slice(5).trim();
        if (/^https?:\/\//i.test(_u)) {
            const _body = JSON.stringify({ prompt: _u });
            const _rq = require('http').request({ host: '127.0.0.1', port: PORT, path: '/api/browser/open', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(_body) } }, function (rs) { rs.resume(); });
            _rq.on('error', function (e) { console.log('[URL] ✗ ' + e.message); broadcast({ type: 'nav', ev: 'dsh-answer', title: '🌐', op: 'url', answer: '× ' + e.message }); });
            _rq.end(_body);
            console.log('[URL] → ' + _u);
        } else {
            broadcast({ type: 'nav', ev: 'dsh-answer', title: '🌐', op: 'url', answer: '× 非法网址: ' + _u.slice(0, 40) });
        }
    } else if (execAction.startsWith('!openurl:')) {
        try {
            const _u = execAction.slice('!openurl:'.length);
            if (IS_WIN) platform.openUrl(_u);
            else require('child_process').exec(`xdg-open "${_u.replace(/"/g, '\\"')}"`, { timeout: 5000 }, function () {});
        } catch (e) {}
    } else if (execAction.startsWith('!')) {
        const n = execAction.slice(1);
        if (n && !n.includes('..') && !n.includes('/')) {
            if (IS_WIN) platform.runScriptSync(n, 10000);              // 🪟 shell/<n>.ps1
            else {
                const p = path.join(__dirname, 'shell', n + '.sh');
                if (fs.existsSync(p)) { try { execSync('bash "' + p + '"', { timeout: 10000 }); } catch (e) {} }
            }
        }
    } else if (keyExec.isEmacsKeySeq(execAction)) {
        executeEmacsSmart(execAction);
    } else if (execAction) {
        const _hadEq = (execAction[0] === '=');           // '=' 前缀 = 强制输入文本 (执行器据此判定)
        const real0 = _hadEq ? execAction.slice(1) : execAction;
        const real = interpolateVars(real0, { label: execLabel || '', action: real0 });   // 🔢 {var} 插值
        if (real !== real0) console.log('[VAR] 🔢 插值: ' + JSON.stringify(real0) + ' → ' + JSON.stringify(real).slice(0, 80));
        vocabMarkUse(real);   // 词汇使用频率 +1 (词汇表排序依据)
        // ⚠️ 必须把 '=' 还给执行器 — 否则 '/compact' 这类斜杠命令被 classifyAction 当成系统命令丢弃 (不输入)
        executeAction(_hadEq ? ('=' + real) : real);
    }
    pushRecent({ type: 'gesture', ts: Date.now(), mode: uiMode, action: execAction, label: execLabel, sequence: [], src: '', cur: '' });
}

// Watch config.json for changes (hot reload)
configLoader.watchConfig(function (newConfig, raw) {
    console.log(`[CONFIG] File changed, reloading...`);
    CONFIG = newConfig;
    const _mn = mergeLibExtras();
    if (_mn > 0) {
        try { atomicWrite(configLoader.CONFIG_PATH, JSON.stringify(CONFIG, null, 2), 'utf8'); console.log('[CONFIG] 合并实时添加动作 ' + _mn + ' 条 → 已写回文件'); } catch (e) {}
    } else {
        console.log('[CONFIG] 🧭 文件变更, 已重载');
    }
    syncRelayOnly();
    modeGestureMap = buildModeGestureMap(CONFIG);
    broadcast({ type: 'config-reload', config: CONFIG });
    const dimStrings = getDimStrings();
    broadcast({ type: 'face-change', face: currentFace, slot: activeSlot, dims: dimStrings });
});

// tmux 窗口/Claude 等待检测 (依赖注入 onBroadcast, 解耦 WebSocket)
const tabManager = createTabManager({ onBroadcast: broadcast });
tabManager.start();

// 🔍 事件循环延迟监视器 (间隔漂移法: tick 实际到达时间 - 预期, >500ms 记日志)
global.__loopLags = [];
(function () {
    var last = Date.now();
    setInterval(function () {
        var now = Date.now();
        var lag = now - last - 300;
        last = now;
        if (lag > 500) {
            global.__loopLags.push({ ts: now, lag: lag });
            if (global.__loopLags.length > 60) global.__loopLags.shift();
            console.log('[LOOP-LAG] ' + lag + 'ms @ ' + new Date(now).toLocaleTimeString());
        }
    }, 300);
})();

console.log(`[CIF] Platform: ${platform}`);

// ============================================================
// Tab 管理 → lib/tab-manager.js (tmux 窗口/Claude 检测)
// 保留: 手势状态 (FACE_ORDER/currentFace/uiMode/...) + broadcast (路由依赖)
// ============================================================

const FACE_ORDER = ['U', 'F', 'L', 'R', 'B', 'D'];
const FACE_COLORS = { U: '#ffffff', D: '#ffff00', F: '#009b48', B: '#0046ad', R: '#b71234', L: '#ff5800' };
let currentFace = 'U';
let currentMode = 'face'; // 'face', 'body', 'view'
let bindNavSeen=false, bindNavAnchor=null; // 进入绑定时的导航路径(用于退出后钻回那层)
let lastBindExit=0; // 最近一次结束绑定的时刻，防迟到 /nav-reset 把刚停层弹根
let swapMark = null; // 交换源(整格含子体); 之后选中的同层块将被整格互换
let vtSavedNav = null; // 词汇表打开前的导航快照 (选择期间导航被手势改动, 关闭时恢复)
let vtFrozen = false; // 词汇表选择期: 手势不进导航器, 4动成组广播给表格
let vtFrozenAt = 0; // 冻结时刻
let fileTableMode = false; // 文件表视图打开中 (L'LDD' 开/关): 冻结手势流, 4动成组广播
const shotClaims = {}; // 截图认领表: shotId → 是否已被某页面认领
let explodeMode = false; // 爆炸图模式 (由页面经 /explode-active 上报, 非服务端翻转)
let explodeFrozenAt = 0; // 冻结时刻
let vtSeq = [];       // 冻结期手势缓冲
let treeSwaps = []; // 临时树挂载栈: {saved, kind:'bind'|'slot', targetPath, targetSlot}

// ── 3D槽位模式: 独立扁平状态机 (无下钻) ──
// 按首动分面的组列表 (排除与系统手势冲突的组)
const SLOT3D_EXCL = { 'UU': 1, "UU'": 1, "U'U": 1, "U'U'": 1, 'DD': 1, "DD'": 1, "D'D": 1, "D'D'": 1, 'UD': 1, 'FF': 1, 'BB': 1, "L'L": 1, "R'R": 1, "RR'": 1 };
const SLOT3D_BY_FACE = { U: [], D: [], F: [], B: [], R: [], L: [] };
(function () {
    for (let g = 0; g < GestureEngine.N_GROUPS; g++) {
        const pair = GestureEngine.groupMoves(g);
        const key = pair[0] + pair[1];
        if (SLOT3D_BY_FACE[pair[0]] && !SLOT3D_EXCL[key]) SLOT3D_BY_FACE[pair[0]].push(g);
    }
})();
// 面手势(同轴两动)=切页+选面; 本面轴数字对=选格; R'R+D'D=绑定; RR'+UU=执行; L'L+DD'=退出
let slot3d = { on: false, page: 'U', face: 'U', cell: 1, buf: [], prefix: null, last: 0, expectDigit: false,
               sub: null, parents: [] };
// sub = { key:'F>F3', faces:{U:[{label,action}×9],...}, selFace:'U', selCell:1 }; parents = 下钻前快照栈
// 槽位子体容器 (持久化 slot-groups.json): key = 层级路径, 如 'F>F3' 或 'F>F3>U5'
const SLOT_GROUPS_FILE = path.join(__dirname, 'slot-groups.json');
let slotGroups = {};
function loadSlotGroups() { try { slotGroups = JSON.parse(fs.readFileSync(SLOT_GROUPS_FILE, 'utf8')); } catch (e) { slotGroups = {}; } }
function saveSlotGroups() { try { atomicWrite(SLOT_GROUPS_FILE, JSON.stringify(slotGroups, null, 2), 'utf8'); } catch (e) { console.log('[SLOT-GROUPS] save fail: ' + e.message); } }
function slotContainer(key) {
    if (!slotGroups[key]) {
        const faces = {};
        ['U', 'D', 'F', 'B', 'R', 'L'].forEach(f => { const a = []; for (let i = 0; i < 9; i++) a.push({ label: '', action: '' }); faces[f] = a; });
        slotGroups[key] = { faces };
    }
    return slotGroups[key];
}
loadSlotGroups();
/** 子体广播载荷 (客户端渲染用) */
function slot3dSubPayload() {
    const sub = slot3d.sub;
    const faces = {};
    ['U', 'D', 'F', 'B', 'R', 'L'].forEach(f => {
        faces[f] = (sub.faces[f] || []).map(c => ({ label: c.label || '', action: c.action || '' }));
    });
    return { path: sub.key, selFace: sub.selFace, selCell: sub.selCell, faces };
}
const SLOT3D_FACES = ['U', 'D', 'F', 'B', 'R', 'L'];
const SLOT3D_OPP = { U: 'D', D: 'U', F: 'B', B: 'F', R: 'L', L: 'R' };
/** 两动→数字 (a[0] 为轴首字母, C=对面): 与树 tokenToDigit 同规则 */
function slot3dDigit(a, b) {
    const A = a[0], C = SLOT3D_OPP[A];
    const key = a + b;
    const m = {};
    m[A + A] = 1; m[A + A + "'"] = 2; m[A + "'" + A] = 3; m[A + "'" + A + "'"] = 4;
    m[C + C] = 5; m[C + C + "'"] = 6; m[C + "'" + C] = 7; m[C + "'" + C + "'"] = 8; m[A + C] = 9;
    return m[key] || 0;
}
function slot3dDigitU_D(a, b) {
    const key = a + b;
    const m = { 'UU': 1, "UU'": 2, "U'U": 3, "U'U'": 4, 'DD': 5, "DD'": 6, "D'D": 7, "D'D'": 8, 'UD': 9 };
    return m[key] || 0;
}
/** 页 page 上面 face 所显示的组 index (无则 -1) */
function slot3dGroupAt(page, face) {
    const idx = SLOT3D_FACES.indexOf(face);
    const list = SLOT3D_BY_FACE[page] || [];
    return (idx >= 0 && idx < list.length) ? list[idx] : -1;
}
function slot3dGi() {
    const g = slot3dGroupAt(slot3d.page, slot3d.face);
    if (g < 0 || slot3d.cell < 1) return null;
    const gi = GestureEngine.GLOBAL_INDEX_LOOKUP.get(g * 9 + (slot3d.cell - 1));
    return gi === undefined ? null : gi;
}
// 绑定模式看门狗: uiMode='bind' 最长保留 10 分钟, 防止客户端刷新/掉线导致永久卡死 (手势全部失效)
let bindSince = 0;

// ── 统一方块模型工具 ──
// 🔊 音效库 (音节/铃声/DJ 音效, 程序合成)
const SoundLib = require('./lib/sound-lib.js');
const SOUND_DIR = path.join(__dirname, 'sounds');
const ImageLib = require('./lib/image-lib.js');
const IMAGE_DIR = path.join(__dirname, 'images');
try { const _ii = ImageLib.ensureImages(IMAGE_DIR); console.log('[IMAGE] 图片库就绪: ' + _ii.count + ' 张 (新增 ' + _ii.added + ', ' + Math.round(_ii.bytes/1024) + 'KB)'); }
catch (e) { console.log('[IMAGE] 初始化 × ' + e.message); }
try { const _si = SoundLib.ensureSounds(SOUND_DIR); console.log('[SOUND] 音效库就绪: ' + _si.count + ' 个 (新增 ' + _si.added + ', ' + Math.round(_si.bytes/1024) + 'KB)'); }
catch (e) { console.log('[SOUND] 初始化 × ' + e.message); }

// 🧩 能力库: 读 capabilities.json 解析成"分组 → 子项" (可扩展: 改 json 即加能力)
function readCapabilities() {
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'capabilities.json'), 'utf8')); }
    catch (e) { return { version: 1, groups: [] }; }
}
function _capShortName(f) {
    var lbl = String((f && f.label) || '').trim();
    if (!lbl) lbl = String((f && f.file) || '').split('/').pop().replace(/\.json$/, '');
    // 🧹 同样剔掉开头自带的图标 — 否则与 '📂 ' 前缀凑成双图标
    var bare = lbl.replace(/^[\s\u2000-\u206F\u2190-\u2BFF\u{1F000}-\u{1FAFF}\uFE0F\u200D\u2600-\u27BF\u2B00-\u2BFF#*·・,，。.:：\-]+/gu, '').trim();
    return (bare || lbl).slice(0, 12);
}
function buildCaps() {
    const caps = readCapabilities();
    const out = [];
    (caps.groups || []).forEach(function (g) {
        const kind = g.kind || 'items';
        if (kind === 'items') {
            out.push({ id: g.id, label: g.label, items: (g.items || []).map(function (x) { return { label: x.label, action: x.action, desc: x.desc || '' }; }) });
        } else if (kind === 'sounds') {
            const list = SoundLib.listSounds(SOUND_DIR);
            const by = {}, order = [];
            list.forEach(function (x) { const c = x.cat || '其它'; if (!by[c]) { by[c] = []; order.push(c); } by[c].push(x); });
            out.push({ id: g.id, label: g.label, items: order.map(function (c) {
                return { label: '🔊 ' + c + ' (' + by[c].length + ')', desc: '音效分类', sub: by[c].map(function (x) { return { label: ('♪ ' + x.name).slice(0, 12), action: '__soundbind__' + x.id }; }) };
            }) });
        } else if (kind === 'images') {
            const list = ImageLib.listImages(IMAGE_DIR);
            out.push({ id: g.id, label: g.label, items: list.map(function (x) {
                return { label: ('🖼 ' + x.name).slice(0, 14), action: '__imagebind__' + x.id, desc: 'image: ' + x.id + (x.ext || '') };
            }) });
        } else if (kind === 'scripts') {
            const dir = path.join(__dirname, g.dir || 'shell');
            const ext = g.ext || platform.scriptExt().slice(1);   // 🪟 Windows: ps1 · Linux: sh
            let files = [];
            try { files = fs.readdirSync(dir).filter(function (f) { return f.endsWith('.' + ext); }).sort(); } catch (e) {}
            out.push({ id: g.id, label: g.label, items: files.map(function (f) {
                return { label: ('📜 ' + f.replace('.' + ext, '')).slice(0, 14), action: '!' + f.replace('.' + ext, ''), desc: 'shell: ' + f };
            }) });
        } else if (kind === 'files') {
            const list = readFileTable();
            const by = {}, order = [];
            list.forEach(function (x) { const k = x.group || '未分组'; if (!by[k]) { by[k] = []; order.push(k); } by[k].push(x); });
            out.push({ id: g.id, label: g.label, items: order.map(function (k) {
                return { label: ('📁 ' + k + ' (' + by[k].length + ')').slice(0, 14), desc: '已存方块', sub: by[k].map(function (x) { return { label: '📂 ' + _capShortName(x), action: '__ftload__' + x.file }; }) };
            }) });
        }
    });
    return out;
}

// 🎯 临时树挂载后恢复光圈: 优先恢复该(树|层)记忆; 首次则沿用来源方块的 face/block
//    (解决: 从 3D 树 F4 切到词汇树却默认停在 U1)
function restoreTempTreeSel(root, targetPath) {
    try {
        if (!cubeNavigator) return;
        // 🎯 临时树首层【始终对齐到来源方块】(不恢复该树自己的旧位置)
        //    用户诉求: "我选了第5个方块, 切到词汇树却跳到第2个"(旧记忆) → 改为跟随当前位置
        const tp = Array.isArray(targetPath) ? targetPath : [];
        const last = tp.length ? tp[tp.length - 1] : null;
        if (last && last.face) {
            const blk = Math.min(9, Math.max(1, parseInt(last.block, 10) || 1));
            cubeNavigator.importNavState({ root: root, stack: [{ node: root, face: last.face, selected: blk }] });
            if (cubeNavigator.rememberSel) cubeNavigator.rememberSel();
            console.log('[TREE] 光圈对齐来源方块 ' + last.face + blk);
        } else if (cubeNavigator.restoreSel) {
            cubeNavigator.restoreSel();   // 无来源方块 (嵌套打开) → 退回该树记忆
        }
    } catch (e) { console.log('[TREE] 光圈恢复 × ' + e.message); }
}

// 🎯 目标方块路径 (临时树写操作的作用对象)
//   嵌套中 → 继承父层目标; 否则由当前导航位置计算 (绝对路径)
// 📍 当前所在的 dsh 会话: 从根沿当前导航路径向下走, 记住最深一个 action=/api/dsh/s/<sid> 的方块
// (无 ID 的 /api/dsh/here/<op> 动作执行时用它解析会话 → 提示词方块可随意搬运复用)
    // ── 极简 .xlsx 解析 (无第三方依赖): xlsx = ZIP[XML] → 目录 + zlib.inflateRaw + 正则取单元格 ──
    function parseXlsx(buf) {
        const zlib = require('zlib');
        let eocd = -1;
        for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000) && eocd < 0; i--) {
            if (buf.readUInt32LE(i) === 0x06054b50) eocd = i;
        }
        if (eocd < 0) throw new Error('不是有效的 xlsx(ZIP) 文件');
        const count = buf.readUInt16LE(eocd + 10);
        let off = buf.readUInt32LE(eocd + 16);
        const entries = {};
        for (let i = 0; i < count; i++) {
            if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
            const method = buf.readUInt16LE(off + 10);
            const csize = buf.readUInt32LE(off + 20);
            const nlen = buf.readUInt16LE(off + 28), elen = buf.readUInt16LE(off + 30), clen = buf.readUInt16LE(off + 32);
            const lho = buf.readUInt32LE(off + 42);
            entries[buf.slice(off + 46, off + 46 + nlen).toString('utf8')] = { method, csize, lho };
            off += 46 + nlen + elen + clen;
        }
        function file(name) {
            const e = entries[name]; if (!e) return null;
            const nlen2 = buf.readUInt16LE(e.lho + 26), elen2 = buf.readUInt16LE(e.lho + 28);
            const ds = e.lho + 30 + nlen2 + elen2;
            const raw = buf.slice(ds, ds + e.csize);
            return e.method === 8 ? zlib.inflateRawSync(raw) : raw;
        }
        function xesc(s) { return String(s).replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ''; } }).replace(/&#(\d+);/g, function (_, d) { try { return String.fromCodePoint(+d); } catch (e) { return ''; } }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }
        const shared = [];
        const ssBuf = file('xl/sharedStrings.xml');
        if (ssBuf) {
            const re = /<si>([\s\S]*?)<\/si>/g; let m;
            while ((m = re.exec(ssBuf.toString('utf8')))) {
                let txt = ''; const tre = /<t[^>]*>([\s\S]*?)<\/t>/g; let tm;
                while ((tm = tre.exec(m[1]))) txt += tm[1];
                shared.push(xesc(txt));
            }
        }
        const sheetBuf = file('xl/worksheets/sheet1.xml') || file('xl/worksheets/sheet.xml');
        if (!sheetBuf) throw new Error('xlsx 中找不到 worksheet');
        const grid = {};
        const cre = /<c([^>]*)>([\s\S]*?)<\/c>/g; let cm;
        while ((cm = cre.exec(sheetBuf.toString('utf8')))) {
            const attrs = cm[1], inner = cm[2];
            const rm = attrs.match(/r="([A-Z]+)(\d+)"/);
            if (!rm) continue;
            let val = '';
            const vm = inner.match(/<v[^>]*>([\s\S]*?)<\/v>/);
            if (vm) val = (/t="s"/.test(attrs) ? (shared[parseInt(vm[1], 10)] || '') : xesc(vm[1]));
            else { const im = inner.match(/<t[^>]*>([\s\S]*?)<\/t>/); if (im) val = xesc(im[1]); }
            let c = 0; for (const ch of rm[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
            grid[(+rm[2]) + ',' + c] = String(val).trim();
        }
        let maxR = 0, maxC = 0;
        for (const k in grid) { const p = k.split(','); if (+p[0] > maxR) maxR = +p[0]; if (+p[1] > maxC) maxC = +p[1]; }
        if (!maxR || !maxC) throw new Error('表格为空');
        const table = [];
        for (let r = 1; r <= maxR; r++) { const row = []; for (let c = 1; c <= maxC; c++) row.push(grid[r + ',' + c] || ''); table.push(row); }
        return table;
    }
    function parseCsv(text) {
        const rows = []; let row = [], cur = '', inQ = false;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (inQ) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch; }
            else if (ch === '"') inQ = true;
            else if (ch === ',') { row.push(cur); cur = ''; }
            else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
            else cur += ch;
        }
        if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
        return rows;
    }

// 📍 当前 DSH 窗口会话 (插件 client 监听 sidebarRight.mounted 后 POST /api/dsh/current 上报)
let dshCurrentSid = '';
let dshCurrentTs = 0;
function currentDshSession() {
    try {
        const st = cubeNavigator.exportNavState();
        if (!st) return null;
        let node = st.root, sid = null, label = '';
        const p = (cubeNavigator.getPath ? cubeNavigator.getPath() : []).map(x => ({ face: x.face, block: x.block }));
        const snap = cubeNavigator.snapshot();
        if (snap && snap.face && snap.selected) p.push({ face: snap.face, block: snap.selected });
        for (const seg of p) {
            const slot = (((node.faces || {})[seg.face]) || [])[seg.block - 1];
            if (!slot) break;
            const m = String(slot.action || '').match(/^\/api\/dsh\/s\/(session-[0-9a-f-]+)(\/|$)/i);
            if (m) { sid = m[1]; label = slot.label || ''; }
            if (!slot.sub) break;
            node = slot.sub;
        }
        return sid ? { sessionId: sid, label: label } : null;
    } catch (e) { return null; }
}

// 🌐 当前所在的浏览器标签: 从根沿导航路径向下, 记住最深一个 action=/api/browser/t/<id> 的方块
// (无 ID 的 /api/browser/here/<op> 执行时用它解析标签 → 标签下的方块可复制/搬运复用)
function currentBrowserTab() {
    try {
        const st = cubeNavigator.exportNavState();
        if (!st) return null;
        let node = st.root, tid = null, label = '';
        const p = (cubeNavigator.getPath ? cubeNavigator.getPath() : []).map(x => ({ face: x.face, block: x.block }));
        const snap = cubeNavigator.snapshot();
        if (snap && snap.face && snap.selected) p.push({ face: snap.face, block: snap.selected });
        for (const seg of p) {
            const slot = (((node.faces || {})[seg.face]) || [])[seg.block - 1];
            if (!slot) break;
            const m = String(slot.action || '').match(/^\/api\/browser\/t\/([0-9a-f-]+)(\/|$)/i);
            if (m) { tid = m[1]; label = slot.label || ''; }
            if (!slot.sub) break;
            node = slot.sub;
        }
        return tid ? { id: tid, label: label } : null;
    } catch (e) { return null; }
}

function currentTargetPath(r, nav) {
    // 🌳 新3D树挂载中: 目标 = 新树内当前块 (克隆语义: 操作作用于新树自身)
    if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'vocab') return newTreeCurPath();
    if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].targetPath) {
        return treeSwaps[treeSwaps.length - 1].targetPath;
    }
    const p = ((cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath() : []).map(function (x) { return { face: x.face, block: x.block }; });
    const face = (r && r.face) || (nav && nav.face);
    const block = (r && r.block != null) ? r.block : (nav && nav.selected);
    if (face && block) p.push({ face: face, block: block });
    return p;
}

// 🔊 播放广播 (方块音效 / API 触发)
function playSound(id, opts) {
    if (!id) return false;
    if (!SoundLib.soundPath(SOUND_DIR, id)) return false;
    broadcast({ type: 'nav', ev: 'sound-play', id: id, rate: (opts && opts.rate) || 1, label: (opts && opts.label) || '' });
    return true;
}
// 🔊 选中方块时自动播放其音效 (DJ pad)
function maybePlayBlockSound(r, nav) {
    try {
        if (!cubeNavigator || !cubeNavigator.getSlot) return;
        if (r.event !== 'block') return;
        const p = ((cubeNavigator.getPath) ? cubeNavigator.getPath() : []).concat([{ face: r.face || (nav && nav.face), block: (r.block != null ? r.block : (nav && nav.selected)) }]);
        const sl = cubeNavigator.getSlot(p);
        if (sl && sl.sound) playSound(sl.sound, { rate: (sl.attrs && sl.attrs.rate) || 1, label: sl.label || '' });
    } catch (e) {}
}

// 🖥 emacs 跨请求状态 (⚠️ 必须模块级: 写进 http 处理函数内部会变成"每请求一份" ✗)
let __emacsCache = { ts: 0, alive: false, version: '', cur: '', buffers: [], bookmarks: [], cmdFlags: null, err: '' };
let __emacsFails = 0, __emacsDeadUntil = 0;
let _emacsBusy = false;
let _emacsAliveCache = { ts: 0, ok: false };
let _emacsSig = '';
// 🤖 pi agent 状态 (模块级, 跨请求共享)
let __piCache = { ts: 0, ok: false, version: '', err: '' };
let __piTreeRefresh = null;   // 🧩 由处理函数注入 (模块级 piRun 需要刷新挂载块, 但 applyPiSubtree 在请求作用域内)
let pkgMark = null;   // 📦 信息包标记 (L'L+UD): { path:[{face,block}], label, ts }
let cubeClipboard = null;   // 📋 方块剪贴板 (和弦 U D' U D' = 拷贝 / D U' D U' = 粘贴)
function cubeCopyAt(pp) {
    const _cs = cubeNavigator.getSlot(pp);
    if (!_cs || (!_cs.label && !_cs.action && !_cs.sub)) throw new Error('当前块为空');
    cubeClipboard = JSON.parse(JSON.stringify(_cs));
    let _n = 1;
    (function cnt(n) { for (const fk of ['U','D','F','B','R','L']) for (const sl of ((n.faces)||{})[fk] || []) { if (sl && (sl.label || sl.action || sl.sub)) { _n++; cnt(sl.sub || { faces: {} }); } } })(cubeClipboard.sub || { faces: {} });
    broadcast({ type: 'nav', ev: 'rule-toast', msg: '已拷贝「' + String(_cs.label || '').slice(0, 12) + '」(' + _n + ' 块) · 到目标块按 D U撇 D U撇 粘贴' });
    console.log('[COPY] ' + linkPathStr(pp) + ' → 剪贴板 (' + _n + ' 块)');
}
// 🎯 当前光标块路径 (拷/粘等"对当前块操作"必须用这个)
//   ⚠️ 不能用 currentTargetPath(): 临时树(工作区/文件树/新3D树)挂载时它返回的是"目标方块"
//      (= 进入临时树前主树里的光标位置) → 拷/粘会跑到那个块上 (用户实测: 粘到了源树选中的数字方块)
function navCursorPath() {
    try {
        const snap = cubeNavigator.snapshot();
        const p = (cubeNavigator.getPath ? cubeNavigator.getPath() : []).map(x => ({ face: x.face, block: x.block }));
        if (snap && snap.face && snap.selected) p.push({ face: snap.face, block: snap.selected });
        return p;
    } catch (e) { return []; }
}
function cubePasteAt(pp) {
    if (!cubeClipboard) throw new Error('剪贴板为空 — 先在源块按 U D撇 U D撇 拷贝');
    const _old = cubeNavigator.getSlot(pp) || {};
    const _np = JSON.parse(JSON.stringify(cubeClipboard));
    if (!_np.sub && _old.sub) _np.sub = _old.sub;
    if (!cubeNavigator.setSlot(pp, _np)) throw new Error('写入失败');
    saveCubeTree();
    broadcast({ type: 'nav', ev: 'rule-toast', msg: '已粘贴「' + String(_np.label || '').slice(0, 12) + '」→ ' + linkPathStr(pp) });
    broadcast({ type: 'cube-tree-refresh' });
    console.log('[COPY] 粘贴 → ' + linkPathStr(pp));
}
let linkMark = null;   // 🔗 链接标记 (R'R+8): 目标路径数组 [{face,block}]
function emptyNode(label) {
    var f = ['U', 'D', 'F', 'B', 'R', 'L'], o = { meta: { label: label || '', kind: 'folder' }, faces: {} };
    f.forEach(function (k) { var a = []; for (var i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); o.faces[k] = a; });
    return o;
}
function parseLinkPath(str) {
    return String(str || '').replace(/^#goto:/, '')
        .split(/[\/\s,>+]+/).map(function (ch) {
            var m = /^([UDFBRL])([1-9])$/i.exec(String(ch).trim().toUpperCase());
            return m ? { face: m[1], block: parseInt(m[2], 10) } : null;
        }).filter(Boolean);
}
function linkPathStr(segs) { return (segs || []).map(function (s) { return s.face + s.block; }).join('/'); }

// ── 文件表读写 (供 HTTP 路由与 3D 文件树共用) ──
function readFileTable() {
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'file-table.json'), 'utf8') || '[]'); } catch (e) { return []; }
}
function doLoadCubeFile(fname) {
    if (!fname || fname.indexOf('..') >= 0 || fname.indexOf('exports/') !== 0) throw new Error('仅允许 exports/ 下的文件');
    const full = path.join(__dirname, fname);
    if (!fs.existsSync(full)) throw new Error('文件不存在: ' + fname);
    const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
    const tree = parsed.tree || parsed;
    if (!tree || !tree.faces) throw new Error('文件里没有树结构');
    try {
        const bdir = path.join(__dirname, 'exports');
        if (!fs.existsSync(bdir)) fs.mkdirSync(bdir, { recursive: true });
        fs.writeFileSync(path.join(bdir, 'auto-backup-' + Date.now() + '.json'), JSON.stringify({ tree: cubeTreeRoot, ts: Date.now() }, null, 2), 'utf8');
    } catch (e) {}
    cubeTreeRoot = tree;
    if (cubeNavigator.importNavState) cubeNavigator.importNavState({ root: tree, stack: [{ node: tree, face: 'U', selected: 1 }] });
    saveCubeTree();
    console.log('[FILE-LOAD] 已加载 ' + fname + ' -> 当前3D树');
    return { file: fname, label: parsed.label || '' };
}
// 解包"单包装层"文件树: 根meta 与 U1 同名且 U1 有子体 → 用 U1.sub 作实际内容
// (旧导出格式把块裹进新根 U1, 载入后多一层); 其余块(≤2)迁入内容空位, 整树结构不误伤
function fileTreeUnwrap(node) {
    try {
        let n = node, guard = 0;
        while (n && n.faces && guard++ < 3) {
            const meta = String((n.meta && n.meta.label) || '');
            const u1 = (n.faces.U || [])[0];
            const others = [];
            for (const fk of ['U', 'D', 'F', 'B', 'R', 'L']) {
                (n.faces[fk] || []).forEach(function (sl, i) {
                    if (!sl || (!sl.label && !sl.action && !sl.sub)) return;
                    if (fk === 'U' && i === 0) return;
                    others.push(sl);
                });
            }
            if (!u1 || !u1.sub || !u1.sub.faces || !meta || u1.label !== meta || others.length > 2) break;
            // 解包无意义守卫: U1 子体为空 → 不解 (保持原结构)
            let _cnt = 0;
            for (const fk2 of ['U', 'D', 'F', 'B', 'R', 'L']) (u1.sub.faces[fk2] || []).forEach(c => { if (c && (c.label || c.action || c.sub)) _cnt++; });
            if (_cnt === 0) break;
            // 身份继承: 内层 meta 是通用名('子体'/空) → 用包装块名 (否则挂载/回写/再载入全变'子体')
            try { if (u1.sub.meta && (!u1.sub.meta.label || u1.sub.meta.label === '子体') && u1.label) u1.sub.meta.label = u1.label; } catch (e3) {}
            const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
            let fi = 0;
            for (const b of others) {
                while (fi <= 5) {
                    const arr = u1.sub.faces[FK[fi]] || (u1.sub.faces[FK[fi]] = []);
                    let ix = -1;
                    for (let i2 = 0; i2 < 9; i2++) { const c = arr[i2]; if (!c || (!c.label && !c.action && !c.sub)) { ix = i2; break; } }
                    if (ix >= 0) { arr[ix] = b; break; }
                    fi++;
                }
            }
            n = u1.sub;
        }
        return n;
    } catch (e) { return node; }
}

// 把文件里的树挂到目标方块的 sub (统一操作逻辑: "加载到当前方块")
function attachCubeFileToSlot(fname, targetPath) {
    if (!fname || fname.indexOf('..') >= 0 || fname.indexOf('exports/') !== 0) throw new Error('仅允许 exports/ 下的文件');
    const full = path.join(__dirname, fname);
    if (!fs.existsSync(full)) throw new Error('文件不存在: ' + fname);
    const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
    const node = fileTreeUnwrap(parsed.tree || parsed);   // 解包单包装层 (旧导出格式多一层)
    if (!node || !node.faces) throw new Error('文件里没有树结构');
    let label = String(parsed.label || (node.meta && node.meta.label) || '').slice(0, 20);
    if (!label || label === '子体') label = path.basename(fname).replace(/\.json$/, '').replace(/-\d{8}-\d{6}$/, '').slice(0, 20) || '方块';
    if (targetPath && targetPath.length && cubeNavigator && cubeNavigator.setSlot) {
        // 保留目标方块原有内容 (label/action), 只把载入的树挂为其 sub → 真正的"加载到当前方块"
        let slot;
        const oldSlot = cubeNavigator.getSlot ? cubeNavigator.getSlot(targetPath) : null;
        if (oldSlot && (oldSlot.action || oldSlot.label)) {
            slot = { type: oldSlot.type || 'action', label: oldSlot.label || '', action: oldSlot.action || '', sub: node };
        } else {
            slot = { type: 'folder', label: label, action: '', sub: node };
        }
        if (!cubeNavigator.setSlot(targetPath, slot)) throw new Error('目标方块写入失败');
        saveCubeTree();
        console.log('[FILE-LOAD] 已挂到方块 ' + JSON.stringify(targetPath) + ' ← ' + fname);
        return { file: fname, label: label, mode: 'block', target: targetPath };
    }
    // 无目标方块 → 回退: 整体替换当前树
    try {
        const bdir = path.join(__dirname, 'exports');
        if (!fs.existsSync(bdir)) fs.mkdirSync(bdir, { recursive: true });
        fs.writeFileSync(path.join(bdir, 'auto-backup-' + Date.now() + '.json'), JSON.stringify({ tree: cubeTreeRoot, ts: Date.now() }, null, 2), 'utf8');
    } catch (e) {}
    cubeTreeRoot = node;
    cubeNavigator.importNavState({ root: node, stack: [{ node: node, face: 'U', selected: 1 }] });
    saveCubeTree();
    console.log('[FILE-LOAD] 无目标方块 → 整体替换为 ' + fname);
    return { file: fname, label: label, mode: 'tree' };
}

function doDeleteCubeFile(fname) {
    if (!fname || fname.indexOf('..') >= 0 || fname.indexOf('exports/') !== 0) throw new Error('仅允许 exports/ 下的文件');
    const full = path.join(__dirname, fname);
    let list = readFileTable();
    const before = list.length;
    list = list.filter(x => x && x.file !== fname);
    fs.writeFileSync(path.join(__dirname, 'file-table.json'), JSON.stringify(list, null, 2), 'utf8');
    let moved = '';
    try {
        if (fs.existsSync(full)) {
            const tdir = path.join(__dirname, 'exports', 'trash');
            if (!fs.existsSync(tdir)) fs.mkdirSync(tdir, { recursive: true });
            const tname = Date.now() + '-' + path.basename(fname);
            fs.renameSync(full, path.join(tdir, tname));
            moved = 'exports/trash/' + tname;
        }
    } catch (e) { console.log('[FT] 文件移入回收站失败: ' + e.message); }
    console.log('[FT] 删除 ' + fname + ' (登记 ' + before + '→' + list.length + (moved ? ', 已移入 ' + moved : '') + ')');
    return { removed: before - list.length, moved: moved, count: list.length, files: list };
}

// ── 词汇树 (treeSwaps kind='vocab') 绑定: 把选中词写入 targetPath; 返回 true = 已处理 ──
function vocabTreeTryBind(r) {
    if (!treeSwaps.length || treeSwaps[treeSwaps.length - 1].kind !== 'vocab') return false;
    const top = treeSwaps[treeSwaps.length - 1];
    const word = String((r && (r.label || r.action)) || '').trim();
    // 🐛 修复(词汇树bug): 无绑定目标时不再「静默丢词」— 退出但给出明确提示
    if (!word || !top.targetPath || !top.targetPath.length) {
        try { cubeNavigator.importNavState(top.realSaved || top.saved); } catch (_e0) {}
        popAllTempTrees();
        uiMode = 'action'; bindSince = 0;
        broadcast({ type: 'nav', ev: 'file-error', error: '词汇绑定失败: 无目标方块 (先在主树定位到目标块再挂载词汇树)', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
        console.log('[VOCAB-TREE] × 无目标, 词被丢弃: ' + JSON.stringify(word));
        return true;
    }
    try {
        // 📤 拾取 = 深拷贝整块 (含子体/音效/图片/链接/类型) — 新3D树里拾取文件夹块会带上整棵子树
        let picked = null;
        try {
            const _pk = (r && r.snapshot && r.snapshot.slots) || null;
            if (_pk) { const _c = _pk[(r.selected || 1) - 1]; if (_c && _c.idx !== undefined) picked = _c; }
        } catch (_e2) {}
        try { cubeNavigator.importNavState(top.realSaved || top.saved); } catch (_e0) {}
        const slot = { type: (picked && picked.type) || 'action', label: word, action: (picked && picked.action) || word };
        if (picked) {
            ['sound', 'image', 'link', 'attrs'].forEach(k => { if (picked[k]) slot[k] = JSON.parse(JSON.stringify(picked[k])); });
            if (picked.sub) slot.sub = CubeNavigator.deserialize(JSON.parse(JSON.stringify(picked.sub)));
        }
        // 拾取块无子体时, 保留目标方块已有的 sub (词与子树共存)
        if (!slot.sub) {
            try {
                if (top.targetPath && cubeNavigator.getSlot) {
                    const oldS = cubeNavigator.getSlot(top.targetPath);
                    if (oldS && oldS.sub) slot.sub = oldS.sub;
                }
            } catch (_e) {}
        }
        if (word && top.targetPath) cubeNavigator.setSlot(top.targetPath, slot);
        popAllTempTrees();
        uiMode = 'action'; bindSince = 0;
        saveCubeTree();   // 🌳 弹栈后: 导航器=主树 → 存主树 (不再误存新树)
        broadcast({ type: 'nav', ev: 'vocab-bind', word: word, target: top.targetPath || null, tree: (cubeNavigator ? cubeNavigator.serialize() : null), nav: cubeNavigator ? cubeNavigator.snapshot() : null });
        console.log('[VOCAB-TREE] 绑定「' + word + '」→ ' + JSON.stringify(top.targetPath || null));
    } catch (e) { console.log('[VOCAB-TREE] × ' + e.message); }
    return true;
}

// ── 弹出所有临时树 (词汇/文件), 回到真实 3D 树 ──
// ══════════════════════════════════════════════════════════════
// 🌳 新3D树 (词汇树的抽象升级): 是 3D 树的"克隆" — 自己就是一棵可编辑的树
//    · 持久化 new-3d-tree.json (首次从 vocab-table.xlsx 播种)
//    · 挂载中所有编辑(建子体/绑音效/绑图片/附加行为/绑定模式)都写进新树并保存
//    · RR'1 仍把当前块绑回主树目标方块 (拾取语义)
// ══════════════════════════════════════════════════════════════
const NEW_TREE_PATH = path.join(__dirname, 'new-3d-tree.json');
let __newTreeRoot = null;   // 当前挂载的新树根引用 (saveCubeTree 判归属)
let __newTreeFile = null;   // 🌳 当前挂载树的「来源文件」(导出目标; 缓冲区为 null = 未导入文件)
let __newTreeWritePath = null;   // 缓冲区编辑写盘位置 (buffers-cache/slot-N.json); null=沿用 NEW_TREE_PATH
function inNewTree() { return !!(treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'vocab'); }
// 新树内的"当前块"路径 (祖先 + 当前面/块)
function newTreeCurPath() {
    const p = (cubeNavigator.getPath ? cubeNavigator.getPath() : []).map(x => ({ face: x.face, block: x.block }));
    const s = cubeNavigator.snapshot();
    if (s && s.face && s.selected) p.push({ face: s.face, block: s.selected });
    return p;
}
// 弹掉新树之上的临时树并保持新树挂载; 没有新树则全弹回真实树
function popAboveNewTree() {
    if (!treeSwaps.length) return false;
    let vi = -1;
    for (let i = treeSwaps.length - 1; i >= 0; i--) if (treeSwaps[i].kind === 'vocab') { vi = i; break; }
    if (vi < 0) return popAllTempTrees();
    let st = null;
    while (treeSwaps.length - 1 > vi) st = treeSwaps.pop().saved;
    if (st) { try { cubeNavigator.importNavState(st); } catch (e) {} }
    return true;
}
function countTreeBlocks(n, d) {
    if (!n || !n.faces || (d || 0) > 12) return 0;
    let c = 0;
    for (const fk of ['U', 'D', 'F', 'B', 'R', 'L']) {
        const arr = (n.faces[fk] || []);
        for (const s of arr) { if (s && (s.label || s.action || s.sub)) c++; if (s && s.sub) c += countTreeBlocks(s.sub, (d || 0) + 1); }
    }
    return c;
}
// 读词汇分组 (xlsx/csv → [{key,label,slots[9]}])
function readVocabGroups() {
    let table = null;
    try {
        const xp = path.join(__dirname, 'vocab-table.xlsx'), cp = path.join(__dirname, 'vocab-table.csv');
        if (fs.existsSync(xp)) table = parseXlsx(fs.readFileSync(xp));
        else if (fs.existsSync(cp)) table = parseCsv(fs.readFileSync(cp, 'utf8'));
    } catch (e) { return []; }
    if (!table) return [];
    const out = [];
    (table.slice(1) || []).forEach(function (r) {
        const lbl = String(r[0] || '').trim();
        if (!lbl || lbl === '手势组' || lbl.endsWith('#动作')) return;
        const slots = [];
        for (let i = 1; i <= 9; i++) slots.push(r[i] || '');
        out.push({ key: lbl.toUpperCase().replace(/\s+/g, ''), label: lbl, slots: slots });
    });
    return out;
}
// ══════════════════════════════════════════════════════════════
// 🔢 变量 (vars): 动态(时间/系统, 求值器白名单) + 静态(vars.json 可配置)
//    动作文本支持 {key} 插值 → 方块具有代码性质
// ══════════════════════════════════════════════════════════════
const VARS_PATH = path.join(__dirname, 'vars.json');
function readVarsRegistry() {
    try { const v = JSON.parse(fs.readFileSync(VARS_PATH, 'utf8')); return { dynamic: v.dynamic || [], static: v.static || [] }; } catch (e) { return { dynamic: [], static: [] }; }
}
function evalVar(key) {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    switch (String(key)) {
        case 'time': return d.toLocaleTimeString('zh-CN', { hour12: false });
        case 'date': return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
        case 'datetime': return evalVar('date') + ' ' + evalVar('time');
        case 'weekday': return '星期' + '日一二三四五六'[d.getDay()];
        case 'week': { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return '第' + Math.ceil(((t - y0) / 86400000 + 1) / 7) + '周'; }
        case 'timestamp': return String(Date.now());
        case 'year': return String(d.getFullYear());
        case 'month': return pad(d.getMonth() + 1);
        case 'day': return pad(d.getDate());
        case 'hour': return pad(d.getHours());
        case 'minute': return pad(d.getMinutes());
        case 'host': try { return require('os').hostname(); } catch (e) { return ''; }
        case 'user': return process.env.USER || process.env.USERNAME || '';
        case 'cwd': return process.cwd();
        case 'uptime': return Math.floor(process.uptime()) + '秒';
        case 'port': return String(PORT || 8765);
        case 'blocks': try { return String(countTreeBlocks(cubeNavigator.exportNavState().root)); } catch (e) { return '?'; }
    }
    for (const v of readVarsRegistry().static) if (v.key === key) return String(v.value !== undefined ? v.value : '');
    return undefined;   // 未知变量
}
// 动作文本插值: {time}/{date}/{nickname}/... → 当前值 (未知变量原样保留)
function interpolateVars(text, extra) {
    return String(text).replace(/\{([A-Za-z_][\w-]*)\}/g, function (m, k) {
        if (extra && Object.prototype.hasOwnProperty.call(extra, k)) return String(extra[k]);
        const v = evalVar(k);
        return (v !== undefined) ? v : m;
    });
}

// ══════════════════════════════════════════════════════════════
// 📜 规则引擎 (自举): 规则用数据定义, 能调用系统内部函数 → 系统可用自身规则构建/扩展自身
//    规则可: 定义新动作前缀 / 定义新预置种类 / 改树 / 挂树 / 跳模式 / 注册新规则
// ══════════════════════════════════════════════════════════════
const RULES_PATH = path.join(__dirname, 'rules.json');
function loadRules() {
    try { return JSON.parse(fs.readFileSync(RULES_PATH, 'utf8')) || []; } catch (e) { return []; }
}
function saveRules(list) {
    try { fs.writeFileSync(RULES_PATH, JSON.stringify(list, null, 2), 'utf8'); return true; } catch (e) { return false; }
}
function getRule(id) { return loadRules().find(r => r && r.id === id) || null; }
function addRule(rule) {
    if (!rule || !rule.id || !rule.on) throw new Error('规则需 {id, on, do}');
    const list = loadRules();
    const i = list.findIndex(r => r.id === rule.id);
    if (i >= 0) list[i] = rule; else list.push(rule);
    saveRules(list);
    console.log('[RULE] 📜 ' + (i >= 0 ? '更新' : '注册') + '规则 ' + rule.id);
    return rule;
}
function delRule(id) {
    const list = loadRules().filter(r => r.id !== id);
    return saveRules(list) && list.length;
}
// 规则 eval 上下文 = 系统内部标准库 (规则因此能构建/扩展系统自身)
function mkPresetNode(label, items) {
    const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
    const empty9 = () => { const a = []; for (let i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); return a; };
    const node = { meta: { label: label || '', kind: 'root' }, faces: { U: empty9(), D: empty9(), F: empty9(), B: empty9(), R: empty9(), L: empty9() } };
    let fi = 0;
    for (const it of (items || [])) {
        const b = { type: it.sub ? 'folder' : 'action', label: String(it.label || '').slice(0, 14), action: it.action || '' };
        if (it.sub) b.sub = it.sub;
        while (fi <= 5) {
            const A = node.faces[FK[fi]];
            let ix = -1;
            for (let i = 0; i < 9; i++) { if (!A[i].label && A[i].type === 'empty') { ix = i; break; } }
            if (ix >= 0) { A[ix] = b; break; }
            fi++;
        }
    }
    return node;
}
function ruleContext(rule, ctx) {
    return {
        rule: rule, ctx: ctx || {},
        // —— 系统内部标准库 ——
        CubeNavigator: CubeNavigator, cubeNavigator: cubeNavigator,
        nav: () => cubeNavigator.snapshot(), executeAction: executeAction, broadcast: broadcast,
        evalVar: evalVar, interpolateVars: interpolateVars, mkPresetNode: mkPresetNode,
        currentTargetPath: currentTargetPath, saveCubeTree: saveCubeTree,
        mountNewTree: mountNewTree, mountFileAsNewTree: mountFileAsNewTree,
        modeJump: modeJump, popAllTempTrees: popAllTempTrees, inNewTree: inNewTree,
        applyPresetToSlot: applyPresetToSlot, buildPresetTree: buildPresetTree, presetKindOf: presetKindOf,
        readFileTable: readFileTable, readVocabGroups: readVocabGroups, buildCaps: buildCaps, readVarsRegistry: readVarsRegistry,
        loadRules: loadRules, addRule: addRule, delRule: delRule, getRule: getRule,
        toast: (m) => broadcast({ type: 'nav', ev: 'rule-toast', msg: String(m).slice(0, 160) }),
        log: function () { console.log('[RULE·eval] ' + Array.prototype.slice.call(arguments).map(JSON.stringify).join(' ')); },
        require: require, __dirname: __dirname
    };
}
// 执行规则 (返回最后一个 op 的值 — preset 规则用它返回树)
function runRule(rule, ctx) {
    let out;
    for (const op of (rule.do || [])) {
        if (!op || !op.type) continue;
        if (op.type === 'eval') {
            out = require('vm').runInNewContext(String(op.code || ''), ruleContext(rule, ctx), { timeout: 3000 });
        } else if (op.type === 'elisp') {
            out = elispRun(String(op.code || ''), { rule: rule.id, action: (ctx && ctx.action) || '', via: 'rule' });
        } else if (op.type === 'toast') {
            broadcast({ type: 'nav', ev: 'rule-toast', msg: String(op.msg || '').slice(0, 160) });
        } else if (op.type === 'api') {
            const u = String(op.url || '');
            const isPost = /\/(ask|summary)$/.test(u);
            const body = isPost ? '{}' : null;
            const rq = require('http').request({ host: '127.0.0.1', port: PORT || 8765, path: encodeURI(u), method: isPost ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' } }, rs => { rs.resume(); });
            rq.on('error', () => {}); if (body) rq.write(body); rq.end();
        } else if (op.type === 'atoms') {
            const seq = String(op.seq || '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
            (async () => { for (const mv of seq) { try { await new Promise(r2 => { const b2 = JSON.stringify({ move: mv }); const rq2 = require('http').request({ host: '127.0.0.1', port: PORT || 8765, path: '/nav-move', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b2) } }, rs => { rs.resume(); r2(); }); rq2.on('error', () => r2()); rq2.write(b2); rq2.end(); }); } catch (e) {} await new Promise(r3 => setTimeout(r3, 140)); } })();
        }
    }
    return out;
}
function matchActionRule(action) {
    const a = String(action || '');
    for (const r of loadRules()) {
        if (r && r.on && r.on.kind === 'action' && r.on.pattern) {
            try { if (new RegExp(r.on.pattern).test(a)) return r; } catch (e) {}
        }
    }
    return null;
}
function matchPresetRule(kindName) {
    return loadRules().find(r => r && r.on && r.on.kind === 'preset' && r.on.kindName === kindName) || null;
}

// ══════════════════════════════════════════════════════════════
// 💘 内置 elisp 解释器 (借鉴 Emacs: 系统即解释器, 一切可编程)
//    defun 的函数 = 方块 (#fn:名字); cube-init.el = init file; message = toast; hooks
// ══════════════════════════════════════════════════════════════
const elisp = require('./lib/elisp').create({
    print: (m) => broadcast({ type: 'nav', ev: 'rule-toast', msg: String(m).slice(0, 160) }),
    onHookError: (n, e) => console.log('[ELISP] hook ' + n + ' × ' + e.message)
});
function elispCtx(action, label) {
    return { action: action || '', label: label || '', nav: cubeNavigator ? cubeNavigator.snapshot() : null, path: currentTargetPath(null, cubeNavigator ? cubeNavigator.snapshot() : null) };
}
function elispRun(code, ctx) {
    try {
        if (ctx) elisp.global.define('ctx', ctx);
        const out = elisp.eval(String(code));
        return out;
    } catch (e) {
        broadcast({ type: 'nav', ev: 'rule-toast', msg: '💘 ' + e.message });
        console.log('[ELISP] × ' + e.message);
        return null;
    }
}
function elispCallFn(name, ctx) {
    const lam = elisp.userFns[name];
    if (!lam) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '💘 未定义函数: ' + name }); return null; }
    return elispRun('(' + name + ' ctx)', ctx);
}
// —— 桥接: elisp 名字 → 系统内部函数 (继承系统即继承扩展能力) ——
elisp.bridge('var', (k) => { const v = evalVar(String(k)); return v === undefined ? null : v; });
elisp.bridge('vars-list', () => { try { return JSON.parse(require('child_process').execSync('curl -s --max-time 3 http://127.0.0.1:' + (PORT || 8765) + '/api/vars', { timeout: 4000 }).toString()).vars; } catch (e) { return null; } });
elisp.bridge('nav', () => cubeNavigator ? cubeNavigator.snapshot() : null);
elisp.bridge('ctx-path', (ctx) => { const p = (ctx && ctx.path) ? ctx.path : currentTargetPath(null, cubeNavigator.snapshot()); return linkPathStr(p); });
elisp.bridge('block-get', (p) => { try { return cubeNavigator.getSlot(parseLinkPath(String(p))) || null; } catch (e) { return null; } });
elisp.bridge('block-set', (p, label, action) => {
    const segs = parseLinkPath(String(p));
    const old = cubeNavigator.getSlot(segs) || {};
    const slot = { type: old.type || 'action', label: String(label !== undefined && label !== null ? label : (old.label || '')) };
    if (action !== undefined && action !== null) slot.action = String(action); else if (old.action) slot.action = old.action;
    ['sub', 'sound', 'image', 'link', 'attrs'].forEach(k => { if (old[k]) slot[k] = old[k]; });
    return cubeNavigator.setSlot(segs, slot);
});
elisp.bridge('save-tree', () => saveCubeTree());
elisp.bridge('cube-tree', () => cubeNavigator ? cubeNavigator.serialize() : null);
elisp.bridge('mk-node', (label, items) => mkPresetNode(label, (items || []).map(x => ({ label: (Array.isArray(x) ? x[0] : x), action: (Array.isArray(x) ? (x[1] || '') : '') }))));
elisp.bridge('mode-jump', (n) => modeJump(Number(n)));
elisp.bridge('mount-new-tree', () => mountNewTree(null));
elisp.bridge('cube-goto', (p) => { try { pushLinkJump(navCursorPath()); } catch (e) {} gotoBlock(parseLinkPath(String(p))); });
elisp.bridge('toast', (m) => broadcast({ type: 'nav', ev: 'rule-toast', msg: String(m).slice(0, 160) }));
elisp.bridge('js-includes', (str, re) => { try { return new RegExp(String(re)).test(String(str)) ? true : null; } catch (e) { return null; } });
elisp.bridge('shell', (cmd) => { try { return require('child_process').execSync(String(cmd), { timeout: 8000 }).toString().trim() || null; } catch (e) { return null; } });
elisp.bridge('emacs-eval', (code) => { try { return require('child_process').execFileSync('emacs', ['--batch', '--eval', String(code)], { timeout: 12000 }).toString().trim() || null; } catch (e) { return null; } });   // 继承真 Emacs
elisp.bridge('add-rule-elisp', (id, label, kind, key, code) => addRule({
    id: String(id), group: 'elisp', label: String(label || id),
    on: (String(kind) === 'preset') ? { kind: 'preset', kindName: String(key) } : { kind: 'action', pattern: String(key) },
    do: [{ type: 'elisp', code: String(code) }]
}));

// ══════════════════════════════════════════════════════════════
// 🤖 pi agent 集成 — 自开发闭环: 魔方转动=输入, 树方块=输出
//    pi -p <prompt> [--session-id cube-keyboard] 于项目目录运行 (有全部工具权限)
// ══════════════════════════════════════════════════════════════
let readerOpen = false;   // 📄 分页阅读器打开中: 原子动作路由为翻页/切条/字号/关闭 (客户端经 /reader-state 上报)
let readerKeyBuf = [];    // 阅读器内 4 动缓冲 (识别 L'L'L'L' 退出)
const PI_AGENT = { running: false, since: 0, last: null };
function piConfig() {
    let c = {};
    try { c = (CONFIG && CONFIG.piAgent) || {}; } catch (e) {}
    return Object.assign({ session: 'cube-keyboard', output: 'L2', timeoutMs: 300000 }, c);
}
function piOutSegs() {
    const cfg = piConfig();
    const m = /^([UDFBL])([1-9])$/.exec(String(cfg.output || 'L2'));
    return m ? [{ face: m[1], block: parseInt(m[2], 10) }] : [{ face: 'L', block: 2 }];
}
// 回答 → 写成输出方块的子树 (纯 3D 视图输出: 每行一块, 可导航/可执行)
function piWriteOutput(answer) {
    try {
        const segs = piOutSegs();
        const lines = String(answer || '').split('\n').map(x => x.trim()).filter(Boolean).slice(0, 54);
        const items = lines.map(ln => ({ label: ln.slice(0, 14), action: ln.slice(0, 180) }));
        const node = mkPresetNode('pi 输出', items);
        const old = cubeNavigator.getSlot(segs) || {};
        cubeNavigator.setSlot(segs, { type: 'folder', label: ('🤖 ' + (lines[0] || 'pi 输出')).slice(0, 14), sub: node, action: old.action || '' });
        saveCubeTree();
        broadcast({ type: 'cube-tree-refresh' });
        broadcast({ type: 'nav', ev: 'pi-done', lines: lines.length, first: (lines[0] || '').slice(0, 60), at: cfgLabel(segs) });
        return lines.length;
    } catch (e) { console.log('[PI] 输出写入 × ' + e.message); return 0; }
}
function cfgLabel(segs) { return segs.map(x => x.face + x.block).join('/'); }

// 🔤 生成块标签一律 ≤5 字 (句首短语; 全文保留在该块 action 里, 不丢信息)
function philoShortLabel(text) {
    let s = String(text || '').replace(/[\s\u3000]+/g, '');
    // 去常见虚词开头
    s = s.replace(/^(它|其|这|那|此|是|乃|即|而|故|因|所以|因为|使|让|把|将|被|由|以|与|和|的|之)+/, '');
    // 取第一个停顿前的片段
    const head = (s.split(/[，。；：、,.;:!?！？—\-（）()【】\[\]"'“”‘’·]/)[0] || s).trim();
    let core = head.length > 5 ? head.slice(0, 5) : head;
    if (core.length < 2) core = s.slice(0, 5);
    return core || '·';
}

// ════════ 🧠 哲学阐释 (R'R+8): 问 pi → 简化成方块子体 (含义方块 + 关键词 + 跳转链接) ════════
//    "概念之间的流动": 关键词若在树里已有同名词块 → 生成 #goto: 链接; 没有 → #pi: 继续追问
// (当前未使用: 曾用于自动生成 #goto 链接, 因匹配不准已改为"用户手工加链接";
//  保留供以后"建议链接"类功能选用 — 匹配策略: 排除挂载块/句子标签, 精确同名优先)
function philoFindPathByLabel(kw, selfStr) {
    try {
        const root = cubeNavigator.exportNavState().root;
        const k = String(kw || '').trim();
        if (!k || k.length < 2) return null;
        let hit = null, steps = 0;
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        // 路径是否穿过挂载块 (/api/...) — 那些子树里的"行块"不是概念块
        const inMountPath = function (p) {
            let n = root;
            for (const sg of p) {
                const sl = ((n.faces || {})[sg.face] || [])[sg.block - 1];
                if (!sl) return false;
                if (/^\/api\//.test(String(sl.action || ''))) return true;
                if (!sl.sub) return false;
                n = sl.sub;
            }
            return false;
        };
        (function walk(node, path) {
            if (hit || steps > 4000 || path.length > 6) return;
            for (const f of FK) {
                for (let i = 0; i < 9; i++) {
                    const sl = ((node.faces || {})[f] || [])[i];
                    if (!sl || (!sl.label && !sl.action)) continue;
                    steps++;
                    const p2 = path.concat([{ face: f, block: i + 1 }]);
                    const pstr = linkPathStr(p2);
                    const lb = String(sl.label || '').replace(/^[^\w\u4e00-\u9fff]+/, '').trim();
                    // ⛔ 挂载块内部 (/api/...) 不算概念块 (终端/浏览器/emacs/pi 输出里的行块会误命中)
                    const inMount = inMountPath(path);
                    // 严格匹配: 句子式标签(带标点/过长)不算; 优先精确同名, 其次"短标签包含该词"
                    if (pstr !== selfStr && lb && !inMount && lb.length <= 12 && !/[，。；：！？,.!?…—·]/.test(lb) && (
                        lb === k ||
                        (lb.length <= k.length + 6 && lb.indexOf(k) >= 0) ||
                        (k.length <= lb.length + 4 && k.indexOf(lb) >= 0))) {
                        if (lb === k) { hit = pstr; return; }          // 精确命中 → 直接用
                        if (!hit) hit = pstr;                          // 否则先记着, 继续找精确的
                    }
                    if (sl.sub) walk(sl.sub, p2);
                }
            }
        })(root, []);
        return hit;
    } catch (e) { return null; }
}
function applyPhilosophy(path, label, ans) {
    try {
        const lines = String(ans || '').split('\n').map(x => x.trim()).filter(Boolean);
        const grab = (k) => {
            const l = lines.find(x => new RegExp('^' + k + '\\s*[:：]').test(x)) || lines.find(x => x.indexOf(k) === 0);
            return l ? l.replace(/^[^:：]*[:：]\s*/, '').trim() : '';
        };
        const def = grab('释义');
        const defWord = grab('释义词');
        const points = grab('要点').split(/[|、;；]/).map(x => x.trim()).filter(Boolean);
        // 🔤 词条只保留"纯词": 去引号/括号/标点, 且 **不超过 5 个字** (用户要求)
        const cleanTerm = (t) => String(t || '')
            .replace(/[（(【\[][^）)】\]]*[）)】\]]/g, '')
            .replace(/["'“”‘’《》「」『』]/g, '')
            .replace(/^[^\w\u4e00-\u9fff]+/, '')
            .replace(/[^\u4e00-\u9fff\w]/g, '')
            .trim();
        const shortify = (arr) => {
            const seen = {};
            return arr.map(cleanTerm).filter(t => {
                if (!t || t.length > 5 || seen[t]) return false;   // ⏱ 只留 ≤5 字且不重复
                seen[t] = 1; return true;
            });
        };
        const kws = shortify(grab('关键词').split(/[,，、;；|]/));
        const rels = shortify(grab('关联').split(/[,，、;；|]/));
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        const E9 = () => { const a = []; for (let i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); return a; };
        const cont = (l) => ({ meta: { label: l || '', kind: 'root' }, faces: { U: E9(), D: E9(), F: E9(), B: E9(), R: E9(), L: E9() } });
        const selfStr = linkPathStr(path);
        const nodes = [];
        // 没有 释义/关键词 结构 (普通提问) → 直接把回答按行写成子体 (每行一块, 可下钻)
        const plain = (!def && !kws.length && !rels.length);
        if (plain) {
            // 📐 同样收敛到 1-2 个面: 最多 13 行 + 1 个原文组 = 14 块
            for (const ln of lines.slice(0, 13)) nodes.push({ type: 'action', label: ('📄 ' + philoShortLabel(ln)).slice(0, 8), action: '!type:' + ln.slice(0, 190) });
        }
        // 📖/• 含义块: 标签 ≤5 字 (句首短语), 全文放 action (点开/执行可见全文)
        if (def) {
            const _dw = cleanTerm(defWord) || philoShortLabel(def);
            nodes.push({ type: 'action', label: ('📖 ' + (_dw.length > 5 ? _dw.slice(0, 5) : _dw)).slice(0, 8), action: '!type:' + def.slice(0, 190) });
        }
        for (const p of points.slice(0, 3)) nodes.push({ type: 'action', label: ('• ' + philoShortLabel(p)).slice(0, 8), action: '!type:' + p.slice(0, 190) });
        // 🚫 不再自动生成方块链接 (#goto:): 自动匹配同名词块不准 (会误指到无关块),
        //    改为**普通概念块** (执行 = 继续追问该概念 → 概念网络照样生长);
        //    #goto: 链接由用户之后手工添加 (R'R+9 标记 → 源块再按一次)
        const mkConcept = (icon, term) => ({
            type: 'action',
            label: (icon + term).slice(0, 8),
            action: '#pi:请解释「' + term + '」的哲学含义'
        });
        for (const kw of kws.slice(0, 5)) nodes.push(mkConcept('🔑', kw));
        for (const rl of rels.slice(0, 4)) nodes.push(mkConcept('🔗', rl));
        const osub = cont('原始回答');
        let fi = 0;
        for (const ln of lines.slice(0, 54)) {
            while (fi < FK.length && osub.faces[FK[fi]].length >= 9) fi++;
            if (fi >= FK.length) break;
            osub.faces[FK[fi]].push({ type: 'action', label: philoShortLabel(ln).slice(0, 6), action: '!type:' + ln.slice(0, 190) });
        }
        if (!plain || lines.length > 13) nodes.push({ type: 'folder', label: ('📎原文' + lines.length).slice(0, 8), sub: osub });
        // 合并进选中方块的子体 (保留已有块; 同名跳过) — 末尾追加
        const slot = cubeNavigator.getSlot(path);
        if (!slot) throw new Error('目标方块不存在');
        if (!slot.sub || !slot.sub.faces) slot.sub = cont(String(label || '').slice(0, 16));
        const exist = {};
        for (const f of FK) for (const sl of (slot.sub.faces[f] || [])) if (sl && sl.label) exist[String(sl.label)] = 1;
        // 📐 落位策略: 让生成块**只占 1-2 个面** (不散到 3+ 面)
        //    先找"最早的一对相邻面"能装下全部节点; 找不到再退化为顺序填充
        const todo = nodes.filter(nd => !exist[String(nd.label)]);
        const freeAt = (f) => { const A = slot.sub.faces[f] = slot.sub.faces[f] || E9(); let n = 0; for (let i = 0; i < 9; i++) if (!A[i] || (!A[i].label && !A[i].action)) n++; return n; };
        const free = FK.map(freeAt);
        let startFace = -1;
        for (let i = 0; i < FK.length; i++) {
            const cap = free[i] + (i + 1 < FK.length ? free[i + 1] : 0);
            if (cap >= todo.length) { startFace = i; break; }
        }
        if (startFace < 0) {   // 没有足够空位 → 从第一个有空位的面顺序填 (尽力而为)
            startFace = free.findIndex(n => n > 0);
            if (startFace < 0) startFace = 0;
        }
        let fi2 = startFace;
        let added = 0;
        const spanFaces = new Set();
        for (const nd of todo) {
            let placed = false;
            while (fi2 < FK.length && !placed) {
                const A = slot.sub.faces[FK[fi2]] = slot.sub.faces[FK[fi2]] || E9();
                for (let i = 0; i < 9; i++) { if (!A[i] || (!A[i].label && !A[i].action)) { A[i] = nd; placed = true; added++; spanFaces.add(FK[fi2]); break; } }
                if (!placed) fi2++;
            }
            if (!placed) break;
        }
        slot.type = slot.type || 'folder';
        saveCubeTree();
        broadcast({ type: 'cube-tree-refresh' });
        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🧠 哲学', op: 'philosophy', answer: '✓ 「' + String(label).slice(0, 16) + '」→ ' + added + ' 个子块 · 占 ' + spanFaces.size + ' 个面' + (kws.length ? ' · 🔑 ' + kws.slice(0, 4).join('/') : '') + ' (链接请手工加: R\'R+9)' });
        console.log('[PHILO] ✓ ' + selfStr + ' ← ' + added + ' 块 · 概念 ' + (kws.length + rels.length));
    } catch (e) {
        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🧠 哲学', op: 'philosophy', answer: '× ' + e.message });
        console.log('[PHILO] × ' + e.message);
    }
}
// 🧭 递归父层语境: 从根到当前方块的标签链 (如 ["读书","福柯","权力"])
//    pi 查询必须带上它 —— 否则「权力」只会得到泛泛的词典式解释, 而非「福柯语境下的权力」
function navAncestorContext(path) {
    try {
        if (!path || !path.length) return [];
        const root = cubeNavigator.exportNavState().root;
        let n = root; const chain = [];
        for (const sg of path) {
            const sl = ((n.faces || {})[sg.face] || [])[sg.block - 1];
            if (!sl) break;
            const lb = String(sl.label || '').replace(/^[^\w\u4e00-\u9fff]+/, '').trim();
            if (lb) chain.push(lb.slice(0, 12));
            if (!sl.sub) break;
            n = sl.sub;
        }
        return chain;
    } catch (e) { return []; }
}

// 🧠 哲学提示模板 (统一: 释义词/要点/关键词/关联 全部是短词 → 生成块标签 ≤5 字)
function philoPrompt(term, chain) {
    chain = chain || [];
    let ctx = '';
    if (chain.length) {
        const parent = chain.length >= 2 ? chain[chain.length - 2] : '';
        ctx = '语境: 「' + String(term).slice(0, 30) + '」位于魔方块树的路径 ' + chain.join(' › ') + ' 中。\n' +
              (parent ? '请**优先解释它在父概念「' + parent + '」语境下的特定含义**，不要只给通用词典式解释。\n' : '') + '\n';
    }
    return ctx + [
        '请对「' + String(term).slice(0, 40) + '」做一个精炼的哲学阐释，严格按下面五行格式输出',
        '（每行一条；不要任何多余文字、标题、编号、markdown 符号）：',
        '释义: <一句话说明它的哲学含义，可以长>',
        '释义词: <2-5 个字的概括词，用于做方块标题>',
        '要点: <2-6 字短语> | <2-6 字短语> | <2-6 字短语>',
        '关键词: <2-5 字概念>, <2-5 字概念>, <2-5 字概念>',
        '关联: <2-5 字概念>, <2-5 字概念>'
    ].join('\n');
}
function piPhilosophy(path, label) {
    const _chain = navAncestorContext(path);
    return piRun(philoPrompt(label, _chain), { label: '🧠 哲学: ' + String(label).slice(0, 20), onDone: function (ans) { applyPhilosophy(path, label, ans); } });
}

function piRun(prompt, opts) {
    if (PI_AGENT.running) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '🤖 pi 正在运行中, 请稍候' }); return false; }
    const cfg = piConfig();
    prompt = String(prompt || '').trim();
    if (!prompt) return false;
    // 📦 信息包上下文: 有标记则把「当前组件」一并交给 agent (根据已有组件自开发)
    try {
        if (pkgMark && pkgMark.pkg && pkgMark.pkg.markdown) {
            prompt = pkgMark.pkg.markdown + '\n\n---\n\n以上是我在魔方里标记的组件。任务: ' + prompt;
        }
    } catch (e) {}
    PI_AGENT.running = true; PI_AGENT.since = Date.now();
    broadcast({ type: 'nav', ev: 'pi-start', prompt: prompt.slice(-80) });
    try { if (__piTreeRefresh) setTimeout(__piTreeRefresh, 150); } catch (e) {}
    console.log('[PI] 🤖 启动 (session=' + (cfg.session || '临时') + '): ' + prompt.slice(0, 80).replace(/\n/g, ' '));
    try {
        const args = ['-p', prompt];
        if (cfg.session) args.push('--session-id', String(cfg.session));
        const child = require('child_process').spawn('pi', args, { cwd: __dirname, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });   // stdin=ignore: pi -p 会等 stdin EOF, 管道不关就挂起
        PI_AGENT.child = child;
        PI_AGENT.startedAt = Date.now();
        PI_AGENT.prompt = prompt.slice(0, 200);
        let out = '', err = '';
        const killer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) {} }, cfg.timeoutMs);
        child.stdout.on('data', d => { out += d.toString(); });
        child.stderr.on('data', d => { err += d.toString(); });
        child.on('close', (code) => {
            clearTimeout(killer);
            PI_AGENT.running = false;
            const ans = out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim() || (err ? '× ' + err.slice(0, 300) : '(空)');
            PI_AGENT.child = null;
            PI_AGENT.last = { ts: Date.now(), code, answer: ans, prompt: (PI_AGENT.prompt || '') };
            const n = piWriteOutput(ans);
            // 📄 全文送阅读器 (与 dsh/信息包同机制) — 长回答点 toast 即分页读
            broadcast({ type: 'nav', ev: 'pi-answer', title: '🤖 pi', prompt: (PI_AGENT.prompt || '').slice(0, 60), answer: ans, lines: n, ms: Date.now() - (PI_AGENT.startedAt || Date.now()) });
            try { if (__piTreeRefresh) __piTreeRefresh(); } catch (e) {}
            if (opts && typeof opts.onDone === 'function') { try { opts.onDone(ans, code); } catch (e) { console.log('[PI] onDone × ' + e.message); } }
            console.log('[PI] 🤖 完成 (' + code + ') ' + ans.length + ' 字 → ' + n + ' 块');
        });
        child.on('error', (e) => {
            PI_AGENT.running = false;
            broadcast({ type: 'nav', ev: 'rule-toast', msg: '🤖 pi 启动失败: ' + e.message });
            console.log('[PI] × ' + e.message);
        });
        return true;
    } catch (e) {
        PI_AGENT.running = false;
        broadcast({ type: 'nav', ev: 'rule-toast', msg: '🤖 × ' + e.message });
        return false;
    }
}

// ══════════════════════════════════════════════════════════════
// 🧩 预置 (preset): 方块 action = /preset/files|vocab|caps
//    子体 = 来源的实时投影 (下钻时重新生成), 文件树/词汇树/能力库皆为此种方块
// ══════════════════════════════════════════════════════════════
function presetKindOf(slot) {
    const a = String((slot && slot.action) || '').trim();
    const m = a.match(/^\/preset\/([A-Za-z][\w-]*)$/);
    if (m) {
        if (BUILTIN_PRESETS.indexOf(m[1]) >= 0) return m[1];
        if (matchPresetRule(m[1])) return m[1];   // 📜 规则定义的种类
        return null;
    }
    const p = slot && slot.preset;
    return (BUILTIN_PRESETS.concat(loadRules().filter(r => r.on && r.on.kind === 'preset').map(r => r.on.kindName)).indexOf(p) >= 0) ? p : null;
}
const BUILTIN_PRESETS = ['files', 'vocab', 'caps', 'keys', 'cmds', 'vars', 'tree', 'newtree', 'rules', 'fns'];
function buildPresetTree(kind) {
    // 📜 规则定义的预置种类 (系统用规则扩展自身: 新预置无需改代码)
    try {
        const _pr = matchPresetRule(kind);
        if (_pr) { const t = runRule(_pr, { kind: kind }); if (t && t.faces) return t; }
    } catch (e) { console.log('[RULE] 预置规则 × ' + e.message); }
    const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
    const empty9 = () => { const a = []; for (let i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); return a; };
    const container = (label) => ({ meta: { label: label || '', kind: 'root' }, faces: { U: empty9(), D: empty9(), F: empty9(), B: empty9(), R: empty9(), L: empty9() } });
    const pack = (c, arr) => {
        let fi = 0;
        for (const n of arr) {
            while (fi <= 5) {
                const A = c.faces[FK[fi]];
                let ix = -1;
                for (let i = 0; i < 9; i++) { if (A[i].type === 'empty' && !A[i].label) { ix = i; break; } }
                if (ix >= 0) { A[ix] = n; break; }
                fi++;
            }
        }
    };
    const shortName = (x) => {
        let lbl = String((x && x.label) || '').trim();
        if (!lbl) lbl = String((x && x.file) || '').split('/').pop().replace(/\.json$/, '');
        // 🧹 剔掉开头自带的图标/符号 (标签常是 "📊 os-…") — 否则与 '📂 ' 前缀凑成双图标
        const bare = lbl.replace(/^[\s\u2000-\u206F\u2190-\u2BFF\u{1F000}-\u{1FAFF}\uFE0F\u200D\u2600-\u27BF\u2B00-\u2BFF#*·・,，。.:：\-]+/gu, '').trim();
        return (bare || lbl).slice(0, 12);
    };
    function packFaces(c, arr, faceOrder) { let fi = 0; for (const n of arr) { while (fi < faceOrder.length) { const A = c.faces[faceOrder[fi]]; let ix = -1; for (let i = 0; i < 9; i++) { if (!A[i] || (!A[i].label && !A[i].action)) { ix = i; break; } } if (ix >= 0) { A[ix] = n; break; } fi++; } } }
    if (kind === 'files') {
        const list = readFileTable().filter(x => x && x.file);
        if (!list.length) return null;
        const root = container('文件表');
        const groups = {}, order = [];
        list.forEach(x => { const g = String(x.group || '未分组').slice(0, 16) || '未分组'; if (!groups[g]) { groups[g] = []; order.push(g); } groups[g].push(x); });
        const items = [];
        order.forEach(g => {
            // 单块双模式: RR'1=挂载新3D树(编辑) · RR'2=整个文件挂到3D树目标块
            const sub = container('组 ' + g);
            pack(sub, groups[g].map(x => ({ type: 'action', label: '📂 ' + shortName(x), action: '__ftload__' + x.file })));
            items.push({ type: 'action', label: ('📁 ' + g + ' (' + groups[g].length + ')').slice(0, 14), sub: sub });
        });
        const sysStart = items.length;   // 文件组到此为止, 后面是系统项
        // 🗑 删除 (扁平: 直接放文件块, 少一层下钻)
        const delNode = container('🗑 删除');
        pack(delNode, list.map(x => ({ type: 'action', label: '🗑 ' + shortName(x), action: '__ftdel__' + x.file })));
        items.push({ type: 'action', label: '🗑 删除 (' + list.length + ')', sub: delNode });
        // 布局: 文件组→U/D/F/B (左前), 系统项→R/L (右面靠前)
        const LEFT = ['U', 'D', 'F', 'B'], RIGHT = ['R', 'L'];
        packFaces(root, items.slice(0, sysStart), LEFT);
        packFaces(root, items.slice(sysStart), RIGHT);
        root.meta.files = list.length;
        return root;
    }
    if (kind === 'vocab') {
        const groups = readVocabGroups();
        if (!groups.length) return null;
        const root = container('词汇表');
        const items = [];
        let n = 0;
        groups.forEach(g => {
            const sub = container('组 ' + g.label);
            const list = [];
            for (let si = 0; si < 9; si++) {
                const raw = String(g.slots[si] || '').trim();
                if (!raw) continue;
                const m = raw.split(/[|｜]/, 2);
                const lbl = String(m[0] || '').trim();
                const act = (m.length > 1 ? String(m[1] || '').trim() : lbl);
                if (!lbl) continue;
                const cell = { type: 'action', label: (act.indexOf('#goto:') === 0 ? '🔗 ' + lbl : lbl), action: act };
                if (act.indexOf('#goto:') === 0) cell.link = act.slice(6);
                list.push(cell); n++;
            }
            if (!list.length) return;
            pack(sub, list);
            items.push({ type: 'action', label: (g.label + ' (' + list.length + ')').slice(0, 14), sub: sub });
        });
        pack(root, items);
        root.meta.words = n;
        return n ? root : null;
    }
    if (kind === 'vars') {
        // 🔢 变量预置: 动态(时间/系统) + 静态(自定义) → 块动作 #var:<key> (执行时求值)
        const reg = readVarsRegistry();
        const all = (reg.dynamic || []).map(v => Object.assign({ dyn: true }, v))
            .concat((reg.static || []).map(v => Object.assign({ dyn: false }, v)));
        if (!all.length) return null;
        const root = container('变量');
        const groups = {}, order = [];
        all.forEach(v => { const g = String(v.group || '其它').slice(0, 14) || '其它'; if (!groups[g]) { groups[g] = []; order.push(g); } groups[g].push(v); });
        const items = [];
        order.forEach(g => {
            const sub = container(g);
            pack(sub, groups[g].map(v => ({ type: 'action', label: String(v.label).slice(0, 14), action: '#var:' + v.key })));
            items.push({ type: 'action', label: ('🔢 ' + g + ' (' + groups[g].length + ')').slice(0, 14), sub: sub });
        });
        pack(root, items);
        root.meta.vars = all.length;
        return root;
    }
    if (kind === 'fns') {
        // 💘 函数预置: cube-init.el / 运行中 defun 的函数即方块 (#fn:名字)
        const fns = elisp.listFns();
        if (!fns.length) return null;
        const root = container('elisp 函数');
        pack(root, fns.map(fn => ({ type: 'action', label: ('λ ' + fn.name + ' (' + fn.params.join(' ') + ')').slice(0, 14), action: '#fn:' + fn.name })));
        root.meta.fns = fns.length;
        return root;
    }
    if (kind === 'rules') {
        // 📜 规则预置: 规则即方块 (执行=运行规则) — 系统定义即系统界面
        const list = loadRules().filter(r => r && r.id);
        if (!list.length) return null;
        const root = container('规则');
        const groups = {}, order = [];
        list.forEach(r => { const g = String(r.group || '其它').slice(0, 14) || '其它'; if (!groups[g]) { groups[g] = []; order.push(g); } groups[g].push(r); });
        const items = [];
        order.forEach(g => {
            const sub = container(g);
            pack(sub, groups[g].map(r => ({
                type: 'action',
                label: (r.label || r.id).slice(0, 14),
                action: '#rule:' + r.id,
                attrs: { rule: r.id }
            })));
            items.push({ type: 'action', label: ('📜 ' + g + ' (' + groups[g].length + ')').slice(0, 14), sub: sub });
        });
        pack(root, items);
        root.meta.rules = list.length;
        return root;
    }
    if (kind === 'keys') {
        // ⌨ 快捷键预置 = 动作库 (config.gestures) 的实时投影; 编辑走绑定模式/RR'8 实时添加
        try {
            const t = CubeNavigator.migrateGestures((CONFIG && CONFIG.gestures) || [], {});
            t.meta = t.meta || {}; t.meta.label = '动作库';
            return t;
        } catch (e) { return null; }
    }
    if (kind === 'cmds') {
        // 🔧 命令预置 = commands.json 注册表 (可配置); 块动作 __cmd:<原子序列> 与物理手势同路径回放
        let list = [];
        try { list = JSON.parse(fs.readFileSync(path.join(__dirname, 'commands.json'), 'utf8')); } catch (e) {}
        list = (list || []).filter(x => x && x.label && x.seq);
        if (!list.length) return null;
        const root = container('命令');
        const groups = {}, order = [];
        list.forEach(x => { const g = String(x.group || '其它').slice(0, 14) || '其它'; if (!groups[g]) { groups[g] = []; order.push(g); } groups[g].push(x); });
        const items = [];
        order.forEach(g => {
            const sub = container(g);
            pack(sub, groups[g].map(x => ({ type: 'action', label: String(x.label).slice(0, 14), action: '__cmd:' + String(x.seq).trim() })));
            items.push({ type: 'action', label: ('🔧 ' + g + ' (' + groups[g].length + ')').slice(0, 14), sub: sub });
        });
        pack(root, items);
        root.meta.cmds = list.length;
        return root;
    }
    if (kind === 'caps') {
        const groups = buildCaps().filter(g => g && g.items && g.items.length);
        if (!groups.length) return null;
        const root = container('能力库');
        const items = [];
        groups.forEach(g => {
            if (g.id === 'files') { items.push({ type: 'action', label: g.label, action: '__openfile__' }); return; }
            const sub = container(g.label);
            pack(sub, g.items.map(it => {
                if (it.sub && it.sub.length) {
                    const s3 = container(it.label);
                    pack(s3, it.sub.map(x => ({ type: 'action', label: x.label, action: x.action })));
                    return { type: 'action', label: it.label, sub: s3 };
                }
                return { type: 'action', label: it.label, action: it.action };
            }));
            items.push({ type: 'action', label: g.label, sub: sub });
        });
        pack(root, items);
        return root;
    }
    return null;
}
// 把预置子体【原位】写入方块 (保持导航器已持有的节点引用有效)
function applyPresetToSlot(slot) {
    const kind = presetKindOf(slot);
    if (!kind) return false;
    const tree = buildPresetTree(kind);
    if (!tree) return false;
    if (!slot.sub) slot.sub = { meta: { label: kind, kind: 'root' }, faces: { U: [], D: [], F: [], B: [], R: [], L: [] } };
    slot.sub.faces = tree.faces;
    slot.sub.meta = tree.meta;
    slot.type = 'folder';
    return true;
}

// 首次播种: 词汇分组 → 新树 (词条语法 "显示词|动作")
function seedNewTreeFromVocab() {
    const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
    const empty9 = () => { const a = []; for (let i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); return a; };
    const container = (label) => ({ meta: { label: label || '', kind: 'root' }, faces: { U: empty9(), D: empty9(), F: empty9(), B: empty9(), R: empty9(), L: empty9() } });
    const pack = (c, arr) => {
        let fi = 0;
        for (const n of arr) {
            while (fi <= 5) {
                const A = c.faces[FK[fi]];
                let ix = -1;
                for (let i = 0; i < 9; i++) { if (A[i].type === 'empty' && !A[i].label) { ix = i; break; } }
                if (ix >= 0) { A[ix] = n; break; }
                fi++;
            }
        }
    };
    const root = container('新3D树');
    const items = [];
    let n = 0;
    for (const g of readVocabGroups()) {
        const sub = container('组 ' + g.label);
        const list = [];
        for (let s = 0; s < 9; s++) {
            const raw = String(g.slots[s] || '').trim();
            if (!raw) continue;
            const m = raw.split(/[|｜]/, 2);
            const lbl = String(m[0] || '').trim();
            const act = (m.length > 1 ? String(m[1] || '').trim() : lbl);
            if (!lbl) continue;
            const cell = { type: 'action', label: (act.indexOf('#goto:') === 0 ? '🔗 ' + lbl : lbl), action: act };
            if (act.indexOf('#goto:') === 0) cell.link = act.slice(6);
            list.push(cell); n++;
        }
        if (!list.length) continue;
        pack(sub, list);
        items.push({ type: 'action', label: (g.label + ' (' + list.length + ')').slice(0, 14), sub: sub });
    }
    // 🧩 能力组 (与旧词汇树一致): 文件表=跨树链接 __openfile__, 其余展开为子树
    try {
        for (const g of buildCaps()) {
            if (!g || !g.items || !g.items.length) continue;
            if (g.id === 'files') { items.push({ type: 'action', label: g.label, action: '__openfile__' }); continue; }
            const sub2 = container(g.label);
            pack(sub2, g.items.map(function (it) {
                if (it.sub && it.sub.length) {
                    const s3 = container(it.label);
                    pack(s3, it.sub.map(function (x) { return { type: 'action', label: x.label, action: x.action }; }));
                    return { type: 'action', label: it.label, sub: s3 };
                }
                return { type: 'action', label: it.label, action: it.action };
            }));
            items.push({ type: 'action', label: g.label, sub: sub2 });
        }
    } catch (e) { console.log('[NEW-TREE] 能力组 × ' + e.message); }
    pack(root, items);
    root.meta.words = n;
    return root;
}
// 载入新树 (文件优先; 首次播种自 vocab-table.xlsx 并落盘)
function loadNewTree() {
    try {
        if (fs.existsSync(NEW_TREE_PATH)) {
            const w = JSON.parse(fs.readFileSync(NEW_TREE_PATH, 'utf8'));
            __newTreeFile = (typeof w.file === 'string' && w.file && fs.existsSync(absTreePath(w.file) || '')) ? absTreePath(w.file) : null;
            if (w.tree && w.tree.faces) return CubeNavigator.deserialize(w.tree);
        }
    } catch (e) { console.log('[NEW-TREE] 读取失败 ' + e.message); }
    __newTreeFile = null;
    const root = seedNewTreeFromVocab();
    try { atomicWrite(NEW_TREE_PATH, JSON.stringify({ tree: CubeNavigator.serialize(root), ts: Date.now() }, null, 2)); } catch (e) {}
    console.log('[NEW-TREE] 首次播种自词汇表: ' + countTreeBlocks(root) + ' 块');
    return root;
}
// ⤴ LL'+数字 = 魔方缓冲区切换 (原「模式直跳」已停用)
//    序号 = listTreeBuffers() 的稳定顺序: 1=主树 2=新3D树缓存 3..=家目录树/项目内树/exports 快照
//    (旧的预置直跳仍可通过 🧊 3D树预置 / 🌳 新3D树预置 方块动作=#preset/tree|newtree 触发)
const MODE_JUMP = {};
const MODE_JUMP_KIND = {};
// 在当前树里找 /preset/<kind> 方块的路径
// 🎯 找预置方块: 取【最浅路径】(根层直挂优先)
//    否则会命中 ⚡能力预置>⚙功能 里的副本 → 层数越跳越深 + 受活视图刷新耦合
function findPresetBlockPath(kind) {
    try {
        const root = cubeNavigator.exportNavState().root;
        const hits = [];
        (function walk(node, path, depth) {
            if (depth > 5) return;
            for (const fk of ['U', 'D', 'F', 'B', 'R', 'L']) {
                const arr = (node.faces || {})[fk] || [];
                for (let i = 0; i < arr.length; i++) {
                    const b = arr[i];
                    if (!b) continue;
                    const p = path.concat([{ face: fk, block: i + 1 }]);
                    if (presetKindOf(b) === kind) { hits.push(p); continue; }   // 命中即不再深入该块
                    if (b.sub) walk(b.sub, p, depth + 1);
                }
            }
        })(root, [], 0);
        if (!hits.length) return null;
        hits.sort(function (a, b) { return a.length - b.length; });   // 最短路径优先 (根层)
        return hits[0];
    } catch (e) { return null; }
}
function modeJump(n) {
    // ⤴ LL'+1..9 = 魔方缓冲区切换 (原「模式直跳」已改; 1=主树 2=新3D树缓存 …)
    try { return gestureBufferJump(n); } catch (e) { console.log('[BUFFER] × ' + e.message); return false; }
}

// 🌳 文件 → 新3D树【可编辑挂载】: 查看/编辑实时回写源文件; RR'1 拾取到主树 (不干扰主树)
// ══════════════════════════════════════════════════════════════
// 🌳 树缓冲区 (tree buffers)
//   把磁盘上任意树文件当成“当前 3D 树”的一个缓冲区:
//   同一套样式/交互/编辑, 切换 = 换内容; 编辑实时回写所属文件;
//   每个文件有自己的光圈记忆分区 (cubeNavigator.setTreeTag)
// ══════════════════════════════════════════════════════════════
const TREE_BUF_DIRS = [__dirname, path.join(__dirname, 'exports'), require('os').homedir()];
const TREE_BUF_SKIP = /^(panic-tree-|auto-backup-|cube-tree\.bak-)/;
function isTreeObj(o) { const t = o && (o.tree || o); return !!(t && t.faces && typeof t.faces === 'object'); }
function absTreePath(p) { if (!p) return null; return path.isAbsolute(p) ? path.normalize(p) : path.join(__dirname, p); }
// id: 'main' | 绕对路径 | 相对 __dirname 的路径 (白名单目录内)
function resolveTreeBufferPath(id) {
    if (!id || id === 'main') return CUBE_TREE_PATH;
    if (String(id).indexOf('..') >= 0) throw new Error('路径不允许包含 ..');
    const abs = path.isAbsolute(id) ? path.normalize(id) : path.resolve(__dirname, id);
    const okDir = TREE_BUF_DIRS.some(d => abs !== d && abs.startsWith(d + path.sep));
    if (!okDir) throw new Error('树文件不在允许目录内: ' + id);
    if (!fs.existsSync(abs)) throw new Error('树文件不存在: ' + id);
    return abs;
}
function treeBufMeta(abs) {
    try {
        const st = fs.statSync(abs);
        if (!st.isFile() || st.size > 16 * 1024 * 1024) return null;
        const o = JSON.parse(fs.readFileSync(abs, 'utf8'));
        if (!isTreeObj(o)) return null;
        const t = o.tree || o;
        let blocks = 0;
        try { blocks = countTreeBlocks(t); } catch (e) {}
        return { label: String((t.meta && t.meta.label) || ''), blocks: blocks, mtime: st.mtimeMs, size: st.size };
    } catch (e) { return null; }
}
function treeBufActiveFile() { return treeSwaps.length ? (__newTreeFile || '') : CUBE_TREE_PATH; }
function listTreeBuffers() {
    // 稳定顺序 (手势 LL'+数字 靠这个序号): 0=主树 1=新3D树缓存 2=家目录树 3=项目内树 4=exports 快照
    const cands = [];
    const add = (abs, rank) => cands.push({ abs: abs, rank: rank });
    add(CUBE_TREE_PATH, 0);
    add(path.join(__dirname, 'new-3d-tree.json'), 1);
    try { const _hd = require('os').homedir(); for (const f of fs.readdirSync(_hd)) if (/-3d\.json$/i.test(f)) add(path.join(_hd, f), 2); } catch (e) {}
    ['read-book-3d.json', '代码产物-3d.json', '大纲-3d.json', 'vibe-coding-3d.json'].forEach(f => add(path.join(__dirname, f), 3));
    try {
        const ed = path.join(__dirname, 'exports');
        fs.readdirSync(ed).filter(f => /\.json$/i.test(f) && !TREE_BUF_SKIP.test(f))
            .map(f => { try { return { f, m: fs.statSync(path.join(ed, f)).mtimeMs }; } catch (e) { return null; } })
            .filter(Boolean).sort((a, b) => b.m - a.m).slice(0, 25)
            .forEach(r => add(path.join(ed, r.f), 4));
    } catch (e) {}
    const seen = {}; const out = [];
    const activeFile = treeBufActiveFile();
    for (const c of cands) {
        const key = path.normalize(c.abs);
        if (seen[key] || !fs.existsSync(key)) continue;
        seen[key] = 1;
        const meta = treeBufMeta(key);
        if (!meta) continue;
        const isMain = (key === path.normalize(CUBE_TREE_PATH));
        const base = path.basename(key);
        let label;
        if (isMain) {
            label = '主树' + (meta.label && !/^(仓库|os|子体|root)$/i.test(meta.label) ? '(' + meta.label + ')' : '');
        } else if (/^new-3d-tree\.json$/i.test(base)) {
            label = '🌳 新3D树缓存' + (meta.label ? '(' + meta.label + ')' : '');
        } else if (meta.label && !/^(仓库|子体|root)$/i.test(meta.label)) {
            label = meta.label;
        } else {
            label = base.replace(/\.json$/i, '').replace(/-\d{8}-\d{6}$/, '');
        }
        if (!isMain && label && label !== base.replace(/\.json$/i, '')) {
            label = base + ' (' + label + ')';     // 文件名优先 (改名后立刻看得出), 内容标签作补充
        }
        out.push({
            id: isMain ? 'main' : key,
            file: isMain ? 'cube-tree.json' : (key.startsWith(__dirname + path.sep) ? path.relative(__dirname, key) : key),
            name: base,
            label: label,
            blocks: meta.blocks,
            mtime: meta.mtime,
            rank: c.rank,
            active: !!(activeFile && path.normalize(activeFile) === key),
        });
    }
    // 稳定排序: 先 rank 再文件名 (不随 mtime 漂移 → 手势序号固定)
    out.sort((a, b) => (a.rank - b.rank) || a.name.localeCompare(b.name, 'zh'));
    return out;
}

// ── 🧩 缓冲区槽 (editor-style buffers): 固定 9 个槽 — 1=主树, 2..9=打开的文件 (空槽也占位) ──
const BUFFERS_STATE_PATH = path.join(__dirname, 'buffers-state.json');
const BUFFER_TOTAL = 9;                  // LL'+1..9 = 固定 9 个缓冲区槽 (1=主树)
let __bufferSlots = new Array(BUFFER_TOTAL - 1).fill(null);   // 槽 2..9: {file, t} 或 null

function loadBuffersState() {
    __bufferSlots = new Array(BUFFER_TOTAL - 1).fill(null);
    try {
        if (fs.existsSync(BUFFERS_STATE_PATH)) {
            const o = JSON.parse(fs.readFileSync(BUFFERS_STATE_PATH, 'utf8'));
            const okPath = f => (typeof f === 'string' && f && path.normalize(f) !== path.normalize(CUBE_TREE_PATH) && fs.existsSync(f)) ? path.normalize(f) : null;
            if (Array.isArray(o && o.slots)) {
                // 新格式: 固定 8 槽 (null=空)
                for (let i = 0; i < BUFFER_TOTAL - 1; i++) {
                    const f = okPath(o.slots[i] && (o.slots[i].file || o.slots[i]));
                    if (f) __bufferSlots[i] = { file: f, t: (o.slots[i] && o.slots[i].t) || Date.now() + i };
                }
            } else if (Array.isArray(o && o.files)) {
                // 旧格式 (紧凑列表) → 顺次填进空槽
                o.files.forEach(f => { const k = okPath(f); if (k && __bufferSlots.indexOf(null) >= 0) __bufferSlots[__bufferSlots.findIndex(x => x === null)] = { file: k, t: Date.now() }; });
            }
        }
    } catch (e) { console.log('[BUFFER] 状态读取失败: ' + e.message); }
    const used = __bufferSlots.filter(Boolean).length;
    console.log('[BUFFER] 缓冲区 ' + BUFFER_TOTAL + ' 槽: 已用 ' + (used + 1) + ' (含主树), 空 ' + (BUFFER_TOTAL - 1 - used));
}
function saveBuffersState() {
    try { atomicWrite(BUFFERS_STATE_PATH, JSON.stringify({ slots: __bufferSlots, ts: Date.now() }, null, 2)); } catch (e) {}
}
function bufferSlotNumberOf(abs) {
    const k = path.normalize(abs);
    if (k === path.normalize(CUBE_TREE_PATH)) return 1;
    const i = __bufferSlots.findIndex(x => x && x.file === k);
    return i < 0 ? 0 : i + 2;
}
function bufferSlotFile(n) {          // 槽号 → 文件 (主树 / 文件 / null=空)
    if (n === 1) return CUBE_TREE_PATH;
    const e = __bufferSlots[n - 2];
    return e ? e.file : null;
}
// 文件 → 占一个缓冲区槽: 已开过则返回原槽; preferSlot(2..9) 空着就填它; 否则第一个空槽; 满了淘汰最旧
function ensureBufferSlot(abs, preferSlot) {
    const k = path.normalize(abs);
    if (k === path.normalize(CUBE_TREE_PATH)) return 1;
    const exist = __bufferSlots.findIndex(x => x && x.file === k);
    if (exist >= 0) { __bufferSlots[exist].t = Date.now(); saveBuffersState(); return exist + 2; }
    let idx = -1;
    const p = parseInt(preferSlot, 10);
    if (p >= 2 && p <= BUFFER_TOTAL && !__bufferSlots[p - 2]) idx = p - 2;
    if (idx < 0) idx = __bufferSlots.findIndex(x => x === null);
    if (idx < 0) {
        // 全满 → 淘汰最久未用的 (openedAt 最小)
        idx = 0;
        for (let i = 1; i < __bufferSlots.length; i++) if ((__bufferSlots[i].t || 0) < (__bufferSlots[idx].t || 0)) idx = i;
        console.log('[BUFFER] 9 槽已满 → 淘汰最久: 槽' + (idx + 2) + ' ' + __bufferSlots[idx].file);
    }
    __bufferSlots[idx] = { file: k, t: Date.now() };
    saveBuffersState();
    return idx + 2;
}
function clearBufferSlot(n) {
    const i = parseInt(n, 10) - 2;
    if (i < 0 || i >= __bufferSlots.length) return false;
    if (!__bufferSlots[i]) return false;
    console.log('[BUFFER] 关闭槽' + n + ': ' + __bufferSlots[i].file);
    __bufferSlots[i] = null;
    saveBuffersState();
    return true;
}
function bufSlotView(n) {
    // 1 = 主树; 2..9 = 缓冲区 (永远存在, 来源文件可有可无)
    if (n === 1) {
        const t = CubeNavigator.serialize(cubeTreeRoot);      // ⚠ 主树永远取 cubeTreeRoot (导航器可能正停在缓冲区)
        const lab = (t.meta && t.meta.label) || '';
        return {
            slot: 1, id: 'main', label: '主树' + (lab && !/^(仓库|os|子体|root)$/i.test(lab) ? '(' + lab + ')' : ''),
            source: 'cube-tree.json', file: 'cube-tree.json', name: 'cube-tree.json',
            blocks: countTreeBlocks(t), dirty: false, active: !treeSwaps.length,
        };
    }
    const m = slotMeta(n);
    const cp = bufferCachePath(n);
    let label = (m && m.label) || ('缓冲区 ' + n);
    // 来源文件以【槽元数据】为准 (删除/重命名后会置空或改指向); 没有元数据才用缓存里记的
    let blocks = 0, src = m ? (m.file || null) : null, hasCache = false;
    try {
        if (fs.existsSync(cp)) {
            const o = JSON.parse(fs.readFileSync(cp, 'utf8'));
            if (o && o.tree && o.tree.faces) {
                blocks = countTreeBlocks(o.tree); hasCache = true; label = o.label || label;
                if (!m && o.source) src = o.source;
                if (m && m.file && !fs.existsSync(m.file)) src = null;   // 文件已删 → 断开来源
            }
        }
    } catch (e) {}
    if (!hasCache && src) { const mm = treeBufMeta(src); if (mm) { blocks = mm.blocks; if (mm.label) label = mm.label; } }
    const srcRel = src ? (path.normalize(src).startsWith(__dirname + path.sep) ? path.relative(__dirname, path.normalize(src)) : path.normalize(src)) : '';
    return {
        slot: n,
        id: '__slot' + n,
        label: label,
        source: srcRel,                       // '' = 尚未导入文件 (空缓冲区)
        file: srcRel,
        name: src ? path.basename(src) : '',
        blocks: blocks,
        hasContent: hasCache || !!src,
        dirty: !!(treeSwaps.length && (treeSwaps[treeSwaps.length - 1].slot === n) && treeSwaps[treeSwaps.length - 1].dirty),
        active: !!(treeSwaps.length && (treeSwaps[treeSwaps.length - 1].slot === n)),
    };
}
// 固定 9 个 (1=主树 + 8 个缓冲区, 空缓冲区也返回)
function listBufferSlots() {
    const out = [];
    for (let n = 1; n <= BUFFER_TOTAL; n++) out.push(bufSlotView(n));
    return out;
}
loadBuffersState();

// ── 🧩 缓冲区私有缓存目录 (缓冲区编辑的落点; 源文件只由「导出」显式覆盖) ──
const BUFFER_CACHE_DIR = path.join(__dirname, 'buffers-cache');
function ensureBufferCacheDir() { try { if (!fs.existsSync(BUFFER_CACHE_DIR)) fs.mkdirSync(BUFFER_CACHE_DIR, { recursive: true }); } catch (e) {} }
function bufferCachePath(slot) { return path.join(BUFFER_CACHE_DIR, 'slot-' + (parseInt(slot, 10) || 2) + '.json'); }
function activeBufferSlot() { try { return treeSwaps.length ? (treeSwaps[treeSwaps.length - 1].slot || 0) : 1; } catch (e) { return 1; } }
function slotMeta(n) { return (n >= 2 && n <= BUFFER_TOTAL) ? __bufferSlots[n - 2] : null; }
function setSlotMeta(n, meta) { if (n >= 2 && n <= BUFFER_TOTAL) { __bufferSlots[n - 2] = meta; saveBuffersState(); } }

// 读取缓冲区内容: 私有缓存 → 源文件 → 空树
function bufferContentOf(slot) {
    let tree = null, label = '缓冲区 ' + slot, source = (slotMeta(slot) || {}).file || null, cached = false;
    try {
        const cp = bufferCachePath(slot);
        if (fs.existsSync(cp)) {
            const o = JSON.parse(fs.readFileSync(cp, 'utf8'));
            if (o && o.tree && o.tree.faces) { tree = o.tree; label = o.label || label; source = o.source || source; cached = true; }
        }
    } catch (e) {}
    if (!tree && source && fs.existsSync(source)) {
        try {
            const o = JSON.parse(fs.readFileSync(source, 'utf8'));
            const n = fileTreeUnwrap(o.tree || o);
            if (n && n.faces) { tree = CubeNavigator.serialize(n); label = (n.meta && n.meta.label) || path.basename(source); }
        } catch (e) { console.log('[BUFFER] 源文件读取失败 ' + e.message); }
    }
    if (!tree) { tree = CubeNavigator.serialize(CubeNavigator.newCube(label, 'root')); label = '缓冲区 ' + slot; }
    return { tree: tree, label: label, source: source, cached: cached };
}

// 切到某缓冲区槽 (1=主树; 2..9=缓冲区, 空槽也照样切 = 空的可编辑视图)
function switchToSlot(n) {
    n = Math.max(1, Math.min(BUFFER_TOTAL, parseInt(n, 10) || 1));
    try { captureSlotNav(activeBufferSlot()); } catch (e0) {}   // 离开前记住当前槽的位置
    if (n === 1) {
        const out = openTreeBuffer('main');
        out.slot = 1;
        return out;
    }
    popAllTempTrees();                        // 槽之间不嵌套
    const c = bufferContentOf(n);
    __newTreeFile = c.source || null;         // 来源文件 = 导出目标 (未导入文件时为 null)
    __newTreeWritePath = bufferCachePath(n);
    if (!c.cached) { try { atomicWrite(__newTreeWritePath, JSON.stringify({ label: c.label, tree: c.tree, source: c.source, ts: Date.now() }, null, 2)); } catch (e) {} }
    if (!slotMeta(n)) setSlotMeta(n, { file: c.source || null, label: c.label, t: Date.now() });
    mountNewTree(null, 'buffer', { tree: c.tree, slot: n });
    const nav = cubeNavigator.snapshot();
    const blocks = countTreeBlocks(cubeNavigator.serialize());
    console.log('[BUFFER] 🧩 切到槽' + n + ' 「' + c.label + '」 (' + blocks + ' 块' + (c.source ? ', 来源=' + c.source : ', 无来源文件') + ')');
    return { ok: true, active: '__slot' + n, slot: n, file: c.source || '', label: c.label, blocks: blocks, source: c.source || null, nav: nav };
}

// 把文件(或上传的树)导入【当前缓冲区】= 复制一份, 不与文件绑定
function importIntoActiveSlot(opts) {
    opts = opts || {};
    const slot = activeBufferSlot();
    let tree = opts.tree || null;
    let source = null;
    if (!tree && opts.file) {
        source = resolveTreeBufferPath(opts.file);
        const o = JSON.parse(fs.readFileSync(source, 'utf8'));
        const n = fileTreeUnwrap(o.tree || o);
        if (!n || !n.faces) throw new Error('文件里没有树结构');
        tree = CubeNavigator.serialize(n);
    }
    if (!tree || !tree.faces) throw new Error('没有可导入的树');
    const t = CubeNavigator.deserialize(CubeNavigator.serialize(tree));
    if (slot === 0) {
        // 临时树 (新3D树 RR'DD): 就地替换, 由 saveCubeTree 回写它的源文件
        cubeNavigator.importNavState({ root: t, stack: [{ node: t, face: 'U', selected: 1 }], rootSel: 1 });
        if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
        __newTreeRoot = t;
        if (source) __newTreeFile = source;
        const top0 = treeSwaps[treeSwaps.length - 1];
        if (top0) { top0.saved = cubeNavigator.exportNavState(); top0.realSaved = top0.saved; }
        saveCubeTree();
        const nav0 = cubeNavigator.snapshot();
        broadcast({ type: 'nav', ev: 'tree-import', tree: cubeNavigator.serialize(), nav: nav0, slot: 0, file: source || '' });
        console.log('[BUFFER] 📥 导入到临时树 (' + countTreeBlocks(cubeNavigator.serialize()) + ' 块)');
        return { ok: true, slot: 0, target: source || '', blocks: countTreeBlocks(cubeNavigator.serialize()), nav: nav0 };
    }
    if (slot === 1) {
        // 主树: 直接替换 + 落盘 (主树本身就是 cube-tree.json)
        cubeTreeRoot = t;
        cubeNavigator = CubeNavigator.createNavigator(cubeTreeRoot);
        forgetSlotNav(1);
        if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
        saveCubeTree();
        const nav = cubeNavigator.snapshot();
        broadcast({ type: 'nav', ev: 'tree-import', tree: cubeNavigator.serialize(), nav: nav, file: 'cube-tree.json', slot: 1 });
        console.log('[BUFFER] 📥 导入到主树 (' + countTreeBlocks(cubeNavigator.serialize()) + ' 块)' + (source ? ' ← ' + source : ''));
        return { ok: true, slot: 1, target: 'cube-tree.json', blocks: countTreeBlocks(cubeNavigator.serialize()), nav: nav };
    }
    // 缓冲区: 换根(独立副本) + 记来源文件 + 写私有缓存 (源文件保持不动)
    cubeNavigator.importNavState({ root: t, stack: [{ node: t, face: 'U', selected: 1 }], rootSel: 1 });
    if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
    __newTreeRoot = t;
    if (source) __newTreeFile = source;
    __newTreeWritePath = bufferCachePath(slot);
    const top = treeSwaps[treeSwaps.length - 1];
    if (top) { top.saved = cubeNavigator.exportNavState(); top.realSaved = top.saved; top.dirty = true; }
    const _lab = (t.meta && t.meta.label) || (source ? path.basename(source) : ('缓冲区 ' + slot));
    setSlotMeta(slot, { file: __newTreeFile || null, label: _lab, t: Date.now() });
    forgetSlotNav(slot);
    saveCubeTree();
    const nav = cubeNavigator.snapshot();
    broadcast({ type: 'nav', ev: 'tree-import', tree: cubeNavigator.serialize(), nav: nav, slot: slot, file: source || '' });
    console.log('[BUFFER] 📥 导入到槽' + slot + ' 「' + _lab + '」 (' + countTreeBlocks(cubeNavigator.serialize()) + ' 块)' + (source ? ' ← ' + source : ''));
    return { ok: true, slot: slot, target: source || '', label: _lab, blocks: countTreeBlocks(cubeNavigator.serialize()), nav: nav };
}

// 导出 = 把当前缓冲区写回它的【来源文件】(不新建文件); 无来源文件时提示先导入/新建
function exportActiveSlot() {
    const slot = activeBufferSlot();
    const t = cubeNavigator.serialize();
    const blocks = countTreeBlocks(t);
    if (slot === 1) {
        const okw = saveCubeTree();
        return { ok: !!okw, slot: 1, file: 'cube-tree.json', blocks: blocks, wrote: !!okw };
    }
    if (slot === 0) {
        // 临时树: 直接写回它的源文件 (没有就提示)
        const src0 = __newTreeFile || null;
        if (!src0) return { error: '当前是临时树 (新3D树), 没有来源文件 — 先用「📄 文件」导入到某个缓冲区' };
        atomicWrite(src0, JSON.stringify({ label: (t.meta && t.meta.label) || path.basename(src0), tree: t, ts: Date.now() }, null, 2));
        saveCubeTree();
        console.log('[BUFFER] 📤 导出临时树 → ' + src0 + ' (' + blocks + ' 块)');
        return { ok: true, slot: 0, file: src0, abs: src0, blocks: blocks, wrote: true };
    }
    const src = __newTreeFile || (slotMeta(slot) || {}).file || null;
    if (!src) return { error: '缓冲区槽' + slot + ' 还没有来源文件 — 先在 📄 文件列表里导入一个文件 (或先「＋新建文件」)' };
    if (!fs.existsSync(src)) return { error: '来源文件不存在: ' + src };
    atomicWrite(src, JSON.stringify({ label: (t.meta && t.meta.label) || path.basename(src), tree: t, ts: Date.now() }, null, 2));
    __newTreeWritePath = bufferCachePath(slot);
    saveCubeTree();                              // 同步私有缓存
    const rel = src.startsWith(__dirname + path.sep) ? path.relative(__dirname, src) : src;
    console.log('[BUFFER] 📤 导出 槽' + slot + ' → ' + rel + ' (' + blocks + ' 块)');
    return { ok: true, slot: slot, file: rel, abs: src, blocks: blocks, wrote: true };
}

function patchBufferCacheSources(fromAbs, toAbsOrNull) {
    for (let n = 2; n <= BUFFER_TOTAL; n++) {
        const cp = bufferCachePath(n);
        try {
            if (!fs.existsSync(cp)) continue;
            const o = JSON.parse(fs.readFileSync(cp, 'utf8'));
            const cur = o && o.source ? path.normalize(o.source) : null;
            if (cur !== fromAbs) continue;
            o.source = toAbsOrNull;
            atomicWrite(cp, JSON.stringify(o, null, 2));
        } catch (e) {}
    }
}

// ── 文件管理: 新建 / 重命名 / 删除 (文件列表用) ──
function safeTreeFileName(name) {
    let n = String(name || '').trim().replace(/[\/\\:*?"<>|]+/g, '_').replace(/\s+/g, ' ');
    if (!n) throw new Error('文件名不能为空');
    if (!/\.json$/i.test(n)) n += '.json';
    return n.slice(0, 80);
}
function createTreeFile(name) {
    const fname = safeTreeFileName(name);
    const abs = path.join(__dirname, 'exports', fname);
    if (fs.existsSync(abs)) throw new Error('文件已存在: exports/' + fname);
    const tree = CubeNavigator.serialize(CubeNavigator.newCube(fname.replace(/\.json$/i, ''), 'root'));
    if (!fs.existsSync(path.join(__dirname, 'exports'))) fs.mkdirSync(path.join(__dirname, 'exports'), { recursive: true });
    atomicWrite(abs, JSON.stringify({ label: fname.replace(/\.json$/i, ''), tree: tree, ts: Date.now() }, null, 2));
    console.log('[FILE] ＋ 新建 ' + fname);
    return { ok: true, file: 'exports/' + fname, abs: abs };
}
function renameTreeFile(file, name) {
    const abs = resolveTreeBufferPath(file);
    if (abs === CUBE_TREE_PATH) throw new Error('主树 cube-tree.json 不能重命名');
    const dir = path.dirname(abs);
    if (dir !== path.join(__dirname, 'exports') && dir !== __dirname && !dir.startsWith(require('os').homedir())) throw new Error('只能重命名项目内/家目录的树文件');
    const fname = safeTreeFileName(name);
    const target = path.join(dir, fname);
    if (target === abs) return { ok: true, file: file, abs: abs, unchanged: true };
    if (fs.existsSync(target)) throw new Error('目标文件已存在: ' + fname);
    fs.renameSync(abs, target);
    // 缓冲区来源引用同步 (只改指向, 内容不动)
    __bufferSlots.forEach((m, i) => { if (m && m.file === abs) { m.file = target; } });
    if (__newTreeFile === abs) __newTreeFile = target;
    patchBufferCacheSources(path.normalize(abs), target);
    saveBuffersState();
    console.log('[FILE] ✎ 重命名 ' + path.basename(abs) + ' → ' + fname);
    return { ok: true, file: target.startsWith(__dirname + path.sep) ? path.relative(__dirname, target) : target, abs: target };
}
function deleteTreeFile(file) {
    const abs = resolveTreeBufferPath(file);
    if (abs === CUBE_TREE_PATH) throw new Error('主树 cube-tree.json 不能删除');
    // 🛡 软删除: 移到 exports/.trash/ 而不是直接 unlink (误点也能救回来)
    try {
        const tdir = path.join(__dirname, 'exports', '.trash');
        if (!fs.existsSync(tdir)) fs.mkdirSync(tdir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const dest = path.join(tdir, path.basename(abs) + '.' + stamp + '.deleted');
        fs.renameSync(abs, dest);
        console.log('[FILE] 🗑 已移入回收站: ' + path.relative(__dirname, dest));
    } catch (e) {
        fs.unlinkSync(abs);          // 跨盘/权限问题 → 退回真删除
    }
    // 缓冲区只断开来源指向 (缓冲区里的内容还在, 不受影响)
    __bufferSlots.forEach((m, i) => { if (m && m.file === abs) { m.file = null; } });
    if (__newTreeFile === abs) __newTreeFile = null;
    patchBufferCacheSources(path.normalize(abs), null);
    saveBuffersState();
    console.log('[FILE] 🗑 删除 ' + abs);
    return { ok: true, abs: abs };
}

// ⤴ LL'+数字 = 切到第 N 个缓冲区 (原「模式直跳」已改: 1=主树 2=新3D树缓存 … 9)
function gestureBufferJump(n) {
    const slotNo = Math.max(1, Math.min(BUFFER_TOTAL, parseInt(n, 10) || 1));
    let out;
    try { out = switchToSlot(slotNo); }
    catch (e) {
        broadcast({ type: 'nav', ev: 'buffer-jump', ok: false, n: n, slot: slotNo, answer: '切换失败: ' + e.message });
        console.log("[BUFFER] LL'+" + n + " × " + e.message);
        return false;
    }
    const slots = listBufferSlots();
    broadcast({ type: 'nav', ev: 'buffer-jump', ok: true, n: n, idx: slotNo, total: BUFFER_TOTAL, slot: slotNo,
                active: out.active, file: out.file, label: out.label, blocks: out.blocks,
                source: out.source || null, nav: out.nav, slots: slots });
    console.log("[BUFFER] LL'+" + n + " → 槽" + slotNo + ' 「' + out.label + '」 (' + out.blocks + ' 块)');
    return true;
}

// 切缓冲区: 先把当前缓冲区的改动落盘 → 回到主树 / 挂载目标文件
function openTreeBuffer(id) {
    // 注: 不在这里回写当前缓冲区 — 每个编辑操作都已即时 saveCubeTree(),
    //     切换时再写一遍只会把用户文件重新格式化 (无意义风险)
    const abs = resolveTreeBufferPath(id);
    if (abs === CUBE_TREE_PATH) {
        try { captureSlotNav(activeBufferSlot()); } catch (e0) {}
        popAllTempTrees();
        try {
            __newTreeRoot = null; __newTreeFile = null;
            if (cubeNavigator.setTreeTag) cubeNavigator.setTreeTag('main');
            cubeNavigator.importNavState({ root: cubeTreeRoot, stack: [{ node: cubeTreeRoot, face: 'U', selected: 1 }], rootSel: 1 });
            if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
            applySlotNav(cubeTreeRoot, 1);   // 🧩 回主树也恢复上次位置 (不再回根)
        } catch (e) { console.log('[BUFFER] 回主树 × ' + e.message); }
        uiMode = 'action'; bindSince = 0;
        const nav = cubeNavigator.snapshot();
        broadcast({ type: 'nav', ev: 'tree-enter', kind: 'main', file: 'cube-tree.json', depth: 0, tree: CubeNavigator.serialize(cubeTreeRoot), nav: nav });
        const blocks = countTreeBlocks(CubeNavigator.serialize(cubeTreeRoot));
        console.log('[BUFFER] 📁 切到主树 cube-tree.json (' + blocks + ' 块)');
        return { ok: true, active: 'main', file: 'cube-tree.json', label: (cubeTreeRoot.meta && cubeTreeRoot.meta.label) || '主树', blocks: blocks, nav: nav };
    }
    // 非主树: 走缓冲区 (若该文件属于某槽 → 切到那个槽; 否则导入到当前槽)
    const known = __bufferSlots.findIndex(m => m && m.file === abs);
    if (known >= 0) return switchToSlot(known + 2);
    const out = importIntoActiveSlot({ file: abs });
    return { ok: true, active: '__slot' + out.slot, slot: out.slot, file: out.target || '', label: out.label || '', blocks: out.blocks, nav: out.nav };
}

function mountFileAsNewTree(fname, targetPath) {
    // 🌳 允许: exports/xxx.json 相对路径 + 白名单目录下的绕对路径 (树缓冲区)
    const full = resolveTreeBufferPath(fname);
    const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
    const node = fileTreeUnwrap(parsed.tree || parsed);   // 解包单包装层
    if (!node || !node.faces) throw new Error('文件里没有树结构');
    const tree = CubeNavigator.deserialize(CubeNavigator.serialize(node));   // 深拷贝规范化
    try {
        let _ml = (tree.meta && tree.meta.label) || '';
        if (!_ml || _ml === '子体') _ml = path.basename(full).replace(/\.json$/, '').replace(/-\d{8}-\d{6}$/, '').slice(0, 20);
        if (_ml) tree.meta = Object.assign({}, tree.meta, { label: _ml });
    } catch (e4) {}
    atomicWrite(NEW_TREE_PATH, JSON.stringify({ file: full, tree: CubeNavigator.serialize(tree), ts: Date.now() }, null, 2));
    __newTreeFile = full;
    console.log('[NEW-TREE] 📂 文件挂载为可编辑新3D树: ' + full + ' (' + countTreeBlocks(tree) + ' 块)');
    return mountNewTree(targetPath, 'buffer');
}

// 挂载新树 (RR'DD / 文件树里的 📋)
function mountNewTree(targetPath, kind, opts) {
    kind = kind || 'vocab';                 // 'vocab' = 原新3D树(拾取模式) / 'buffer' = 树缓冲区(普通编辑执行)
    opts = opts || {};
    const root = opts.tree ? CubeNavigator.deserialize(opts.tree) : loadNewTree();
    __newTreeRoot = root;
    const saved = cubeNavigator.exportNavState();
    treeSwaps.push({ kind: kind, saved: saved, realSaved: saved, targetPath: targetPath || null, slot: opts.slot || 0 });
    // 🎯 光圈记忆分区: 缓冲区按【槽号】分, 每个 buffer 记住自己的位置
    const _tag = (kind === 'buffer') ? ('buf:slot' + (opts.slot || 0)) : 'vocab';
    if (cubeNavigator.setTreeTag) cubeNavigator.setTreeTag(_tag);
    cubeNavigator.importNavState({ root: root, stack: [{ node: root, face: 'U', selected: 1 }] });
    if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
    restoreTempTreeSel(root, targetPath);
    if (kind === 'buffer') applySlotNav(root, opts.slot || 0);   // 🧩 缓冲区: 恢复该槽上次的层/面/块
    // buffer = 跟主树一样的用法 (执行块动作); vocab = RR'1 拾取到主树目标
    if (kind === 'buffer') { uiMode = 'action'; bindSince = 0; } else { uiMode = 'vocab'; bindSince = Date.now(); }
    broadcast({ type: 'nav', ev: 'tree-enter', kind: kind, depth: treeSwaps.length, tree: CubeNavigator.serialize(root), nav: cubeNavigator.snapshot(), file: __newTreeFile || '' });
    console.log('[NEW-TREE] 🌳 挂载 (' + kind + ' 深度 ' + treeSwaps.length + ' 来源=' + (__newTreeFile || '词汇播种') + ' 目标=' + linkPathStr(targetPath || []) + ' 块数=' + countTreeBlocks(root) + ')');
    return true;
}
// 新树内容变化 → 通知客户端刷新本地树 (延迟发, 赢过 nav2dRefresh 的主树拉取)
function broadcastNewTreeUpdated(toast) {
    setTimeout(function () {
        try {
            broadcast({ type: 'nav', ev: 'newtree-updated', tree: cubeNavigator.serialize(), nav: cubeNavigator.snapshot(), depth: treeSwaps.length, toast: toast || '' });
        } catch (e) {}
    }, 350);
}
function popAllTempTrees() {
    var realNav = null, popped = false;
    while (treeSwaps.length) {
        const t = treeSwaps.pop();
        realNav = t.realSaved || realNav;
        popped = true;
    }
    if (realNav) { try { cubeNavigator.importNavState(realNav); } catch (e) {} }
    if (popped) {
        if (cubeNavigator && cubeNavigator.setTreeTag) cubeNavigator.setTreeTag('main');
        try { uiMode = 'action'; bindSince = 0; } catch (e) {}   // 🎯 临时树模式残留一并复位
    }
    return popped;
}

// ══════════════════════════════════════════════════════════════
// 临时树 (词汇/文件) 动作统一处理 — 手势 /nav-move 与点击 /nav-enter 共用
//   返回 null = 未处理; 返回 {ev} = 已处理并已广播
// ══════════════════════════════════════════════════════════════
function tempTreeExecute(r) {
    if (!treeSwaps.length) return null;
    const top = treeSwaps[treeSwaps.length - 1];
    const kind = top.kind;
    if (kind !== 'vocab' && kind !== 'file') return null;
    const act = String((r && r.action) || '');

    // 1) 🔗 嵌套: 打开另一种树 (不弹栈, 目标方块继承)
    if (act === '__openvocab__' || act === '__openfile__') {
        if (act === '__openvocab__') { mountNewTree(top.targetPath || null); return { ev: 'tree-enter' }; }   // 🌳 直挂新3D树
        broadcast({ type: 'nav', ev: 'open-file-tree', targetPath: top.targetPath || null, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
        console.log('[TREE] 嵌套打开 文件树 (深度 ' + treeSwaps.length + ') 目标=' + linkPathStr(top.targetPath || []));
        return { ev: 'open-tree' };
    }

    // 2) 🧩 功能方块: 建子体 / 设链接 (作用于目标方块, 与 3D 树同一套模型)
    if (act === '__mksub__' || act === '__mklink__') {
        const ftp = top.targetPath;
        try { cubeNavigator.importNavState(top.realSaved || top.saved); } catch (e) {}
        popAllTempTrees();
        uiMode = 'action'; bindSince = 0;
        let out;
        try {
            if (!ftp || !ftp.length) throw new Error('无目标方块');
            const oldS = cubeNavigator.getSlot(ftp) || {};
            if (act === '__mksub__') {
                const ns = oldS.sub || emptyNode('子体');
                if (!cubeNavigator.setSlot(ftp, Object.assign({}, oldS, { sub: ns }))) throw new Error('写入失败');
                saveCubeTree();
                drillToPath(ftp);
                out = { type: 'nav', ev: 'mksub-done', target: ftp, nav: cubeNavigator.snapshot() };
                console.log('[MODEL] 建子体 @ ' + linkPathStr(ftp));
            } else {
                if (!linkMark) throw new Error("未标记目标: 先到目标位置按 R'R+9 标记 (再按一次取消)");
                const str = linkPathStr(linkMark);
                const sl = Object.assign({}, oldS, { type: 'link', link: str, action: '#goto:' + str, label: linkLabelFor(oldS, linkMark) });
                if (!cubeNavigator.setSlot(ftp, sl)) throw new Error('写入失败');
                saveCubeTree();
                out = { type: 'nav', ev: 'link-set', at: linkPathStr(ftp), link: str, nav: cubeNavigator.snapshot() };
                console.log('[MODEL] 建链接 @ ' + linkPathStr(ftp) + ' → ' + str);
            }
        } catch (e) { out = { type: 'nav', ev: 'file-error', error: e.message, nav: cubeNavigator ? cubeNavigator.snapshot() : null }; }
        broadcast(out);
        broadcast({ type: 'cube-tree-refresh' });
        return { ev: out.ev };
    }

    // 2.3) 🎛 模式切换方块: __mode:<name>__ (一切皆方块 — 不再依赖冲突手势)
    const _mm2 = /^__mode:([a-z]+)__$/.exec(act);
    if (_mm2) {
        const nm = _mm2[1];
        const MAP = { action: '!toggleActionMode', vocab: '!toggleVocabMode', emacs: '!toggleEmacsMode', interact: '!toggleInteractMode', board: '!toggleBoardMode' };
        try { cubeNavigator.importNavState(top.realSaved || top.saved); } catch (e) {}
        popAllTempTrees();
        uiMode = 'action'; bindSince = 0;
        if (MAP[nm]) { syncServerModeFromCommand(MAP[nm]); }   // 内含 setMode → 光圈位置保持不动
        broadcast({ type: 'nav', ev: 'mode', mode: uiMode, action: MAP[nm] || '', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
        broadcast({ type: 'cube-tree-refresh' });
        console.log('[MODE-BLOCK] 切到 ' + nm + ' (uiMode=' + uiMode + ')');
        return { ev: 'mode' };
    }

    // 2.4) 🖼 绑定图片到目标方块: __imagebind__<id>
    if (/^__imagebind__/.test(act)) {
        const iid = act.replace('__imagebind__', '');
        try { cubeNavigator.importNavState(top.realSaved || top.saved); } catch (e) {}
        popAllTempTrees();
        uiMode = 'action'; bindSince = 0;
        let out;
        try {
            if (!top.targetPath || !top.targetPath.length) throw new Error('无目标方块');
            if (!ImageLib.imagePath(IMAGE_DIR, iid)) throw new Error('图片不存在: ' + iid);
            const rec = ImageLib.listImages(IMAGE_DIR).find(x => x.id === iid) || { id: iid, name: iid };
            const oldS = cubeNavigator.getSlot(top.targetPath) || {};
            const slot = Object.assign({}, oldS, { type: 'action', image: iid, action: '#image:' + iid, label: (oldS.label && !/^🖼/.test(oldS.label) && !oldS.sound) ? oldS.label : ('🖼 ' + rec.name) });
            delete slot.sound;   // 🖼 与 🔊 互斥: 绑图片即清除音效
            if (!cubeNavigator.setSlot(top.targetPath, slot)) throw new Error('写入失败');
            saveCubeTree();
            out = { type: 'nav', ev: 'image-bind', id: iid, path: top.targetPath, label: slot.label, nav: cubeNavigator.snapshot() };
            console.log('[IMAGE] 绑定「' + rec.name + '」→ ' + linkPathStr(top.targetPath));
        } catch (e) { out = { type: 'nav', ev: 'file-error', error: e.message, nav: cubeNavigator ? cubeNavigator.snapshot() : null }; }
        broadcast(out);
        broadcast({ type: 'cube-tree-refresh' });
        return { ev: out.ev };
    }

    // 2.5) 🔊 绑定音效到目标方块: __soundbind__<id>
    if (/^__soundbind__/.test(act)) {
        const sid = act.replace('__soundbind__', '');
        try { cubeNavigator.importNavState(top.realSaved || top.saved); } catch (e) {}
        popAllTempTrees();
        uiMode = 'action'; bindSince = 0;
        let out;
        try {
            if (!top.targetPath || !top.targetPath.length) throw new Error('无目标方块');
            if (!SoundLib.soundPath(SOUND_DIR, sid)) throw new Error('音效不存在: ' + sid);
            const rec = SoundLib.listSounds(SOUND_DIR).find(x => x.id === sid) || { id: sid, name: sid };
            const oldS = cubeNavigator.getSlot(top.targetPath) || {};
            const slot = Object.assign({}, oldS, { type: 'action', sound: sid, action: '#sound:' + sid, label: (oldS.label && !/^♪/.test(oldS.label) && !oldS.image) ? oldS.label : ('♪ ' + rec.name) });
            delete slot.image;   // 🔊 与 🖼 互斥: 绑音效即清除图片
            if (!cubeNavigator.setSlot(top.targetPath, slot)) throw new Error('写入失败');
            saveCubeTree();
            out = { type: 'nav', ev: 'sound-bind', id: sid, path: top.targetPath, label: slot.label, nav: cubeNavigator.snapshot() };
            console.log('[SOUND] 绑定「' + rec.name + '」→ ' + linkPathStr(top.targetPath));
        } catch (e) { out = { type: 'nav', ev: 'file-error', error: e.message, nav: cubeNavigator ? cubeNavigator.snapshot() : null }; }
        broadcast(out);
        broadcast({ type: 'cube-tree-refresh' });
        return { ev: out.ev };
    }

    // 3) 🎤 附加行为: 通知客户端弹输入框 (脚本/API) 写到目标方块
    if (act === '__addact__') {
        const last = (top.targetPath && top.targetPath.length) ? top.targetPath[top.targetPath.length - 1] : null;
        broadcast({ type: 'nav', ev: 'add-act-prompt', face: last && last.face, block: last && last.block, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
        console.log('[MODEL] 附加行为 → 目标 ' + (last ? (last.face + last.block) : '?'));
        return { ev: 'add-act-prompt' };
    }

    // 4) 📂 文件: RR'1 = 挂载到新3D树【查看/编辑】/ 删除
    const mm = /^__(ftload|ftdel|ftattach)__(.+)$/.exec(act);
    if (kind === 'file' && mm) {
        const _ftp = top.targetPath;
        // 🗑 删除文件: 【不要】弹掉文件树 — 用户还要接着删/接着逛; 由 file-del 事件驱动客户端原位重建视图
        //   (旧行为: 与 ftload 同路, 先恢复导航再 popAllTempTrees() → 删一个就退出文件树模式 ✗)
        if (mm[1] === 'ftdel') {
            try {
                const rrD = doDeleteCubeFile(mm[2]);
                broadcast({ type: 'nav', ev: 'file-del', file: mm[2], removed: rrD.removed, count: rrD.count, files: rrD.files, nav: cubeNavigator.snapshot() });
                console.log('[FTDEL] 已删除 ' + mm[2] + ' (登记 ' + rrD.count + ') 文件树保持打开');
                return { ev: 'file-del' };
            } catch (e) {
                broadcast({ type: 'nav', ev: 'file-error', error: e.message, nav: cubeNavigator.snapshot() });
                return { ev: 'file-error' };
            }
        }
        try { cubeNavigator.importNavState(top.realSaved || top.saved); } catch (e) {}
        popAllTempTrees();          // 文件树只是"选文件的浏览器" → 弹掉
        uiMode = 'action'; bindSince = 0;
        try {
            if (mm[1] === 'ftattach') {
                // 📥 整个文件挂到目标块子体 (老行为): 整棵树, 不进新3D树
                const rrA = attachCubeFileToSlot(mm[2], _ftp);
                broadcast({ type: 'nav', ev: 'file-load', file: mm[2], label: rrA.label, mode: rrA.mode, target: rrA.target || null, nav: cubeNavigator.snapshot() });
                broadcast({ type: 'cube-tree-refresh' });
                return { ev: 'file-load' };
            }
            if (mm[1] === 'ftload') {
                // 📥 RR'1 = 整个文件挂到 3D 树目标块子体 (RR'2 = 挂可编辑新3D树)
                const rrL = attachCubeFileToSlot(mm[2], _ftp);
                broadcast({ type: 'nav', ev: 'file-load', file: mm[2], label: rrL.label, mode: rrL.mode, target: rrL.target || null, nav: cubeNavigator.snapshot() });
                broadcast({ type: 'cube-tree-refresh' });
                return { ev: 'file-load' };
            }
            const rr2 = doDeleteCubeFile(mm[2]);
            broadcast({ type: 'nav', ev: 'file-del', file: mm[2], removed: rr2.removed, count: rr2.count, files: rr2.files, nav: cubeNavigator.snapshot() });
            return { ev: 'file-del' };
        } catch (e) {
            broadcast({ type: 'nav', ev: 'file-error', error: e.message, nav: cubeNavigator.snapshot() });
            return { ev: 'file-error' };
        }
    }

    // 5) 🗂 词汇: 绑定词到目标方块 (保留已有 sub)
    if (kind === 'vocab') {
        if (vocabTreeTryBind(r)) return { ev: 'vocab-bind' };
    }
    return null;
}

// 🧩 工作区 (R'R+7): 存放"功能不同但常一起用"的方块 — 持久化 workspace.json (可编辑, 像新3D树)
const WORKSPACE_PATH = path.join(__dirname, 'workspace.json');
let __workRoot = null;
function _wsE9() { const a = []; for (let i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); return a; }
function _wsCont(label) { const c = { meta: { label: label || '', kind: 'root' }, faces: {} }; for (const f of ['U', 'D', 'F', 'B', 'R', 'L']) c.faces[f] = _wsE9(); return c; }
function workspaceSeed() {
    const root = _wsCont('🧩 工作区');
    const g1 = _wsCont('🧩 组合1');
    g1.faces.U[0] = { type: 'action', label: '💡 主树拷块 UD\'UD\' → 这里粘贴 DU\'DU\'', action: '' };
    root.faces.U[0] = { type: 'action', label: '🧩 组合1', sub: g1 };
    root.faces.U[1] = { type: 'action', label: '💡 存放不同功能、常一起用的方块', action: '' };
    return root;
}
function loadWorkspace() {
    try {
        if (fs.existsSync(WORKSPACE_PATH)) {
            const w = JSON.parse(fs.readFileSync(WORKSPACE_PATH, 'utf8'));
            if (w && w.tree && w.tree.faces) return CubeNavigator.deserialize(w.tree);
        }
    } catch (e) { console.log('[WORK] 读取失败 ' + e.message); }
    const root = workspaceSeed();
    try { atomicWrite(WORKSPACE_PATH, JSON.stringify({ tree: CubeNavigator.serialize(root), ts: Date.now() }, null, 2)); } catch (e) {}
    console.log('[WORK] 首次播种工作区');
    return root;
}
function saveWorkspace(root, why) {
    try {
        const t = root || __workRoot || (cubeNavigator.exportNavState().root);
        atomicWrite(WORKSPACE_PATH, JSON.stringify({ tree: CubeNavigator.serialize(t), ts: Date.now() }, null, 2));
        console.log('[WORK] 已保存' + (why ? ' (' + why + ')' : '') + ' · ' + countTreeBlocks(t) + ' 块');
        return true;
    } catch (e) { console.log('[WORK] 保存失败 ' + e.message); return false; }
}
function popAllWorkTrees() {
    var savedNav = null, popped = false;
    while (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'work') { savedNav = treeSwaps.pop().saved; popped = true; }
    if (popped && savedNav) { try { cubeNavigator.importNavState(savedNav); } catch (e) {} }
    return popped;
}
// 切换工作区: 未进入→挂载 (像新3D树那样可编辑, 编辑自动回写); 已进入→保存并退出
function toggleWorkspace(targetPath) {
    if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'work') {
        saveWorkspace(cubeNavigator.exportNavState().root, 'exit');
        popAllWorkTrees();
        uiMode = 'action'; bindSince = 0;
        broadcast({ type: 'nav', ev: 'work-exit', nav: cubeNavigator.snapshot() });
        console.log('[WORK] 退出工作区');
        return { ev: 'work-exit' };
    }
    const root = loadWorkspace();
    __workRoot = root;
    const saved = cubeNavigator.exportNavState();
    treeSwaps.push({ kind: 'work', saved: saved, realSaved: saved, targetPath: targetPath || null });
    if (cubeNavigator.setTreeTag) cubeNavigator.setTreeTag('work');
    cubeNavigator.importNavState({ root: root, stack: [{ node: root, face: 'U', selected: 1 }] });
    try { restoreTempTreeSel(root, targetPath); } catch (e) {}
    uiMode = 'action'; bindSince = 0;
    const n = countTreeBlocks(root);
    broadcast({ type: 'nav', ev: 'tree-enter', kind: 'work', depth: treeSwaps.length, tree: CubeNavigator.serialize(root), nav: cubeNavigator.snapshot() });
    broadcast({ type: 'nav', ev: 'work-enter', count: n });
    console.log('[WORK] 进入工作区 (' + n + ' 块)');
    return { ev: 'work-enter' };
}

// ── 弹出所有连续挂载的文件树 ──
function popAllFileTrees() {
    var savedNav = null, popped = false;
    while (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'file') {
        savedNav = treeSwaps.pop().saved;
        popped = true;
    }
    if (popped && savedNav) { try { cubeNavigator.importNavState(savedNav); } catch (e) {} }
    return popped;
}

// ── 弹出所有连续挂载的词汇树 (防御重复挂载) ──
function popAllVocabTrees() {
    var savedNav = null, popped = false;
    while (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'vocab') {
        savedNav = treeSwaps.pop().saved;
        popped = true;
    }
    if (popped && savedNav) { try { cubeNavigator.importNavState(savedNav); } catch (e) {} }
    if (popped) {
        // 🐛 修复(词汇树bug): mountNewTree 设了 setTreeTag('vocab'), 退出时必须按剩余栈恢复分区;
        //   否则 treeTag 卡在 'vocab' → 主树光圈记忆写进 vocab 分区 (层记忆错乱/位置不记)
        var _nt = treeSwaps.length ? treeSwaps[treeSwaps.length - 1] : null;
        try { if (cubeNavigator && cubeNavigator.setTreeTag) cubeNavigator.setTreeTag(_nt ? (_nt.kind || 'bind') : 'main'); } catch (e) {}
        if (!_nt || _nt.kind !== 'vocab') { __newTreeRoot = null; __newTreeFile = null; }   // 新树不再挂载 → 清引用
    }
    return popped;
}
function bindWatchdog() {
    if (uiMode === 'bind' && bindSince && (Date.now() - bindSince) > 600000) {
        uiMode = 'action'; bindSince = 0;
        while (treeSwaps.length) { const t = treeSwaps.pop(); try { cubeNavigator.importNavState(t.saved); } catch (e) {} }
        console.log('[BIND] watchdog: over 10min, auto restore action (treeSwaps cleared)');
        return true;
    }
    return false;
}
function slot3dCrumb() {
    if (slot3d.sub) return '槽位子体[' + slot3d.sub.key + '] › 槽' + slot3d.sub.selFace + slot3d.sub.selCell;
    const g = slot3dGroupAt(slot3d.page, slot3d.face);
    const pair = g >= 0 ? GestureEngine.groupMoves(g).join('') : '--';
    return '槽位[' + slot3d.page + '页] › 组' + pair + ' › 槽' + slot3d.cell;
}
function slot3dNavMsg(ev, extra) {
    const sub = slot3d.sub ? slot3dSubPayload() : null;
    const nav = sub
        ? { depth: 3, nodeLabel: '槽位子体', nodeKind: 'root',
            face: slot3d.sub.selFace, selected: slot3d.sub.selCell,
            crumb: slot3dCrumb(), path: [{ face: slot3d.sub.selFace, block: slot3d.sub.selCell }], atRoot: false, sub }
        : { depth: 2, nodeLabel: '槽位', nodeKind: 'root',
            face: slot3d.face, selected: slot3d.cell,
            crumb: slot3dCrumb(), path: [{ face: slot3d.face, block: slot3d.cell }], atRoot: false };
    return Object.assign({ type: 'nav', ev: slot3dEvWrap(ev), nav }, extra || {});
}
function slot3dEvWrap(ev) { return ev; }
/** 当前选中槽位的子体容器路径 key */
// 动作库实时添加持久层: 独立文件, 防 stale 页面整份保存覆盖
const LIB_EXTRA_FILE = path.join(__dirname, 'action-library-extra.json');
let libExtras = {};
function loadLibExtras() { try { libExtras = JSON.parse(fs.readFileSync(LIB_EXTRA_FILE, 'utf8')); } catch (e) { libExtras = {}; } }
function saveLibExtras() { try { atomicWrite(LIB_EXTRA_FILE, JSON.stringify(libExtras, null, 2), 'utf8'); } catch (e) {} }
function mergeLibExtras() {
    let n = 0;
    if (!Array.isArray(CONFIG.customCategories)) CONFIG.customCategories = [];
    (libExtras.__categories || []).forEach(name => {
        if (!CONFIG.customCategories.some(c => c.name === name)) { CONFIG.customCategories.push({ name, items: [] }); n++; }
    });
    for (const catName of Object.keys(libExtras)) {
        if (catName === '__categories') continue;
        let cat = CONFIG.customCategories.find(c => c.name === catName);
        if (!cat) { cat = { name: catName, items: [] }; CONFIG.customCategories.push(cat); }
        for (const it of libExtras[catName]) {
            if (!cat.items) cat.items = [];
            if (!cat.items.some(x => x.action === it.action)) { cat.items.push(it); n++; }
        }
    }
    return n;
}
loadLibExtras();
mergeLibExtras();
function slot3dSubKey() {
    return slot3d.page + '>' + slot3d.face + slot3d.cell;
}
/** 喂一个原子动作; 返回事件数组 [{ev, face?, block?, globalIdx?, view?}] */
function slot3dFeed(move) {
    const out = [];
    const now = Date.now();
    if (slot3d.last && (now - slot3d.last) > NAV_PARTIAL_MS) { slot3d.buf = []; slot3d.prefix = null; }
    slot3d.last = now;
    slot3d.buf.push(move);
    if (slot3d.buf.length < 2) return out;
    const a = slot3d.buf.shift(), b = slot3d.buf.shift();
    // 前缀命令: 本 token = U/D 轴数字
    if (slot3d.prefix) {
        const pre = slot3d.prefix; slot3d.prefix = null;
        const d = slot3dDigitU_D(a, b);
        if (pre === "L'L" && d === 6) { out.push({ ev: 'slot3d-toggle' }); return out; }
        if (pre === "R'R" && d === 7) { out.push({ ev: 'bind' }); return out; }
        if (pre === "R'R" && d === 9) { out.push({ ev: 'toggle-panel' }); return out; }   // 🔽 展开/收起底部按钮面板
        if (pre === "R'R" && d >= 1 && d <= 6) { out.push({ ev: 'view', view: d - 1 }); return out; }
        if (pre === "RR'" && d === 1) { out.push({ ev: 'execute' }); return out; }
        if (pre === "RR'" && d === 2) { out.push({ ev: 'descend' }); return out; }
        if (pre === "RR'" && d === 3) { out.push({ ev: 'back' }); return out; }
        return out;
    }
    if (a === "L'" && b === 'L') { slot3d.prefix = "L'L"; return out; }
    if (a === 'R' && b === "R'") { slot3d.prefix = "RR'"; return out; }
    if (a === "R'" && b === 'R') { slot3d.prefix = "R'R"; return out; }
    // ── 子体层级: 面手势=切子面, 数字=选子格, RR'1=执行, RR'2=进更深子体, RR'3=返回 ──
    if (slot3d.sub) {
        const sub = slot3d.sub;
        const sameLetterSub = a[0] === b[0];
        if (sameLetterSub) {
            sub.selFace = a[0]; sub.selCell = 1; sub.expectDigit = true;
            out.push(Object.assign(slot3dNavMsg('face'), { face: a[0], sub: slot3dSubPayload() }));
            return out;
        }
        const onAxisSub = a[0] === sub.selFace || a[0] === SLOT3D_OPP[sub.selFace];
        if (onAxisSub) {
            const d2 = slot3dDigit(a, b);
            if (d2 > 0) {
                sub.selCell = d2; sub.expectDigit = false;
                out.push(Object.assign(slot3dNavMsg('block'), { block: d2, sub: slot3dSubPayload() }));
                return out;
            }
        }
        return out;
    }
    const sameLetter = a[0] === b[0];
    // 选格期待中: 本面轴数字对 → 选格; 不是本面轴数字 → 落到选面
    if (slot3d.cell > 0 || slot3d.expectDigit) {
        const onAxis = a[0] === slot3d.face || a[0] === SLOT3D_OPP[slot3d.face];
        if (onAxis) {
            const d = slot3dDigit(a, b);
            if (d > 0) {
                slot3d.cell = d; slot3d.expectDigit = false;
                out.push(Object.assign(slot3dNavMsg('block'), { block: d, globalIdx: slot3dGi() }));
                return out;
            }
        }
        slot3d.expectDigit = false;
    }
    // 同字母对 → 选面/切页 (默认格=1, 与3D树选面后默认块1一致)
    if (sameLetter) {
        const f = a[0];
        slot3d.page = f; slot3d.face = f; slot3d.cell = 1; slot3d.expectDigit = true;
        out.push(Object.assign(slot3dNavMsg('face'), { face: f }));
        return out;
    }
    // 跨轴对且在当前面轴上 → 选格 (免 expectDigit 直接选)
    const onAxis = a[0] === slot3d.face || a[0] === SLOT3D_OPP[slot3d.face];
    if (onAxis) {
        const d = slot3dDigit(a, b);
        if (d > 0) {
            slot3d.cell = d; slot3d.expectDigit = false;
            out.push(Object.assign(slot3dNavMsg('block'), { block: d, globalIdx: slot3dGi() }));
            return out;
        }
    }
    return out;
}
let uiMode = 'action';    // 手势UI模式: 'action' | 'slot' (槽位模式下 /move 只广播不执行按键)
let sourceFace = 'U';
let sourceColor = FACE_COLORS.U;
let activeSlot = 5; // currently selected slot (1-9)
// 槽位模式: 当前选中手势及它绑定的动作 (供 /status / Emacs TUI)
let activeGesture = '';   // 当前选中手势序列串, 如 "UUU'U"
let activeAction = '';    // 该手势在 action 模式下绑定的快捷键
let activeLabel = '';     // 绑定的动作标签
let activeSeq = [];       // 当前选中手势的原始序列数组 (供 buildSlotGrid)

/** 槽位模式辅助: 返回当前手势所在 group 的 9 个槽位数组\n * [{slot, sequence, action, label}], 供 /status Emacs 九宫格显示。 */
function buildSlotGrid() {
    const out = [];
    if (!Array.isArray(activeSeq) || activeSeq.length < 2) return out;
    const g = GestureEngine.groupIdx(activeSeq[0], activeSeq[1]);
    if (g < 0) return out;
    const pair = GestureEngine.groupMoves(g);
    const mapper = GestureEngine.getBlockSlot;
    const blocks = GestureEngine.BLOCK_FACE_BY_GROUP[g] || [];
    blocks.forEach((bm) => {
        const seq = [pair[0], pair[1], bm[0], bm[1]];         // src, cur, m2, m3
        const slot = mapper(seq);                             // cube block 槽位 1-9
        const seqStr = seq.join('');
        const bound = (modeGestureMap['action'] || {})[seqStr];
        out.push({
            slot,
            sequence: seq,
            gesture: seqStr,
            action: (bound && bound.action) ? bound.action : '',
            label: (bound && bound.label) ? bound.label : '',
        });
    });
    return out;
}

// ── 最近事件环形缓冲 (供 Emacs TUI / 外部轮询客户端实时读, GET /status) ──
const MAX_RECENT = 60;
let recentEvents = [];
function pushRecent(ev) {
    recentEvents.push(ev);
    if (recentEvents.length > MAX_RECENT) recentEvents.shift();
}


function getDimStrings() {
    if (sourceFace === 'F' && CONFIG.dimensions) {
        const dimKey = `F_${currentFace}`;
        return CONFIG.dimensions[dimKey] || [];
    }
    return [];
}

/** Broadcast any message to all WebSocket clients */
function broadcast(msg) {
    // ⚠ 序列化一次 + 背压保护 (客户端停止读取时 ws 无限缓冲 → 内存暴涨; 见 内存审计)
    // [只读观测] 记录发给前端的 nav，含 ev/depth/path(ms)
    if (msg && msg.type === 'nav') {
        const dp = (msg.nav && typeof msg.nav.depth === 'number') ? msg.nav.depth : -1;
        const pth = (msg.nav && Array.isArray(msg.nav.path)) ? msg.nav.path.map(function (s) { return (s.face||'')+(s.block!=null?s.block:''); }).join('>') : '';
        console.log('[NAVOUT] ev=' + msg.ev + ' depth=' + dp + ' path=[' + pth + '] crumb=' + String((msg.nav&&msg.nav.crumb)||'') + ' t=' + Date.now());
    }
    const data = JSON.stringify(msg);
    wss.clients.forEach((client) => {
        if (client.readyState !== WebSocket.OPEN) return;
        if (client.bufferedAmount > 8 * 1024 * 1024) {   // >8MB: 判死链, 踢掉 (客户端会自动重连)
            try { client.terminate(); } catch (e) {}
            return;
        }
        if (client.bufferedAmount > 512 * 1024) return;  // >512KB: 本条暂缓 (丢帧不丢连接)
        try { client.send(data); } catch (e) {}
    });
}

// ── 🪟 浮窗外观设置: {size: 相对 760×780 基准的缩放 (默认 ≈1/3), opacity: 0.88} — 存 overlay-settings.json
const OVERLAY_SETTINGS_FILE = path.join(__dirname, 'overlay-settings.json');
let __overlaySettings = null;
function getOverlaySettings() {
    if (__overlaySettings) return __overlaySettings;
    const s = { size: 0.34, opacity: 0.88 };
    try {
        const j = JSON.parse(fs.readFileSync(OVERLAY_SETTINGS_FILE, 'utf8'));
        if (j && typeof j.size === 'number' && isFinite(j.size)) s.size = Math.min(1.5, Math.max(0.1, j.size));
        if (j && typeof j.opacity === 'number' && isFinite(j.opacity)) s.opacity = Math.min(1, Math.max(0.1, j.opacity));
    } catch (e) {}
    __overlaySettings = s;
    return s;
}
function saveOverlaySettings(v) {
    __overlaySettings = v;
    try { fs.writeFileSync(OVERLAY_SETTINGS_FILE, JSON.stringify(v, null, 2), 'utf8'); } catch (e) {}
}

// 🎯 打字前先让客户端把焦点交还给 DSH 输入框
//    SendKeys 打进「当前焦点窗口」; 执行方块时焦点常在魔方页(iframe)里 →
//    先广播 focus-composer, 客户端 postMessage 给插件把焦点还给对话框, 180ms 后再打。
try {
    if (typeof keyExec.setBeforeTypeHook === 'function') {
        keyExec.setBeforeTypeHook(function () {
            // 连发三次 (0/120/250ms): 第一次可能还没切完焦点, 后两次补救;
            // 真正的打字在 380ms 之后 (见 key-executor.js 的 TYPE_FOCUS_DELAY_MS)。
            var fire = function () { try { broadcast({ type: 'nav', ev: 'focus-composer' }); } catch (e) {} };
            fire();
            setTimeout(fire, 120);
            setTimeout(fire, 250);
        });
        console.log('[KEY] 打字前交还焦点钩子已注册 (focus-composer ×3, 380ms 后打字)');
    }
} catch (e) {}

// ============================================================
// 按键映射 (xdotool) — 使用 lib/key-executor.js
// ============================================================

const KNOWN_KEYS = keyExec.KNOWN_KEYS;
const classifyAction = keyExec.classifyAction;
const normalizeCombo = keyExec.normalizeCombo;
const executeAction = keyExec.executeAction;   // (executeEmacsKey 已在顶部引入)

// ── 词汇使用频率: 词汇被输出一次 +1, 词汇表按频率排序 ──
let vocabUsage = {};
try { vocabUsage = JSON.parse(fs.readFileSync(path.join(__dirname, 'vocab-usage.json'), 'utf8') || '{}'); } catch (e) { vocabUsage = {}; }
function vocabMarkUse(word) {
    try {
        const w = String(word || '').trim();
        if (!w) return;
        vocabUsage[w] = (vocabUsage[w] || 0) + 1;
        atomicWrite(path.join(__dirname, 'vocab-usage.json'), JSON.stringify(vocabUsage), 'utf8');
    } catch (e) {}
}

// ============================================================
// Claude 等待确认检测 → lib/tab-manager.js (tabManager.start() 定时轮询)
// ============================================================

// ============================================================
// HTTP + WebSocket 服务器
// ============================================================

const PORT = 8765;
// 浏览器标签轮询同步器 (4s): handler 首次请求时注册实现函数
global.__apiSyncFns = global.__apiSyncFns || [];
console.log('[API-SYNC] 模块级定时器已装载 (4s)');
let __apiSyncBusy = false;
setInterval(() => {
    if (__apiSyncBusy) { return; }        // ⚡ 防重入: 上轮未跑完就跳过 (子进程阻塞时不再叠加)
    __apiSyncBusy = true;
    try {
        const t0 = Date.now();
        (global.__apiSyncFns || []).forEach(fn => { const r = fn(); if (r && r.catch) r.catch(() => {}); });
        const ms = Date.now() - t0;
        if (ms > 800) console.log('[API-SYNC] 本轮耗时 ' + ms + 'ms (偏慢)');
    } catch (e) {} finally { setTimeout(() => { __apiSyncBusy = false; }, 200); }
}, 4000);
const HOST = '0.0.0.0';

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
};

function serveStatic(req, res) {
    if (req.method !== 'GET') return false;
    let urlPath = req.url.split('?')[0]; // strip query string
    if (urlPath === '/') urlPath = '/binder.html';
    // Security: only allow safe extensions, prevent path traversal
    const ext = path.extname(urlPath).toLowerCase();
    if (!(ext in MIME)) return false;
    const safePath = path.normalize(urlPath).replace(/^(\.\.[\/\\])+/, '');
    const filePath = path.join(__dirname, safePath);
    // Ensure file is within project directory
    if (!filePath.startsWith(__dirname + path.sep)) return false;
    // ⚡ 异步读取 (原 readFileSync: 每次选块播音效都拉 wav, Windows Defender 扫描句柄
    //    + 同步读 → 连续转动时事件循环被卡 0.7~1.8s → 手势/页面全慢 ✗)
    fs.readFile(filePath, function (e, content) {
        if (e) {
            if (e.code === 'ENOENT') { try { res.writeHead(404); res.end('Not found'); } catch (_e2) {} return; }
            try { res.writeHead(500); res.end('Internal error'); } catch (_e2) {}
            return;
        }
        const headers = { 'Content-Type': MIME[ext], 'Access-Control-Allow-Origin': '*' };
        if (ext === '.html' || ext === '.js' || ext === '.css') {
            // 不缓存 (避免改布局/CSS/JS 后浏览器拿旧页面); 强制终端浏览器每次都重新拉取
            headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
        } else {
            // 音效/图片等媒体: 允许浏览器缓存 (选块音效每次重拉既慢又打爆服务器)
            headers['Cache-Control'] = 'public, max-age=3600';
        }
        res.writeHead(200, headers);
        res.end(content);
    });
    return true;
}

// ══════════════════════════════════════════════════════════════════════════
// ⚡ 性能/内存: DSH 会话缓存 (模块级!)
//   原来 `const _dshCache = new Map()` 写在请求处理函数里 → 每次请求都新建,
//   缓存永远失效 → 每次 /api/dsh/sessions 都重读+解压 160 个会话文件 ≈ 0.6~1s,
//   把事件循环阻塞住 → 魔方手势响应变慢 (LOOP-LAG 1996ms 就是它)。
//   → 缓存提到模块级 + 上限(防堆积) + 扫描结果 TTL 4s。
// ══════════════════════════════════════════════════════════════════════════
const __dshMetaCache = new Map();              // zstdFile@mtimeMs:size → {title, cwd} (上限 800)
let __dshScanCache = { t: 0, folders: null };  // scanDshSessions 结果 (TTL 4s)
const __dshCountCache = new Map();             // sid → {key, n} 消息数 (worker 后台算, 不阻塞主线程)
const __dshCountPending = new Map();           // worker 请求 id → {sid, key}
let __dshCountSeq = 0;
let __dshCountWorker = null;
function __dshGetCountWorker() {
    if (__dshCountWorker) return __dshCountWorker;
    try {
        const { Worker } = require('worker_threads');
        const wk = new Worker(path.join(__dirname, 'tools', 'dsh-msg-count-worker.cjs'));
        wk.unref();
        wk.on('message', function (m) {
            try {
                if (!m || !m.id) return;
                const p = __dshCountPending.get(m.id);
                __dshCountPending.delete(m.id);
                if (!p) return;
                if (typeof m.count === 'number') {
                    // v:2 = 含执行状态 (turnOpen) + 首条用户消息 (firstUser) — 老缓存视为不完整
                    __dshCountCache.set(p.sid, { key: p.key, v: 2, n: m.count, firstUser: m.firstUser || '', turnOpen: (typeof m.turnOpen === 'boolean') ? m.turnOpen : null, mt: p.mt || 0,
                        createdAt: m.createdAt || 0, lastPromptAt: m.lastPromptAt || 0, turns: m.turns || 0, origin: m.origin || '', title: m.title || '' });
                    if (__dshCountCache.size > 400) { try { __dshCountCache.delete(__dshCountCache.keys().next().value); } catch (e) {} }
                    // 元数据也由 worker 顺带提取 (title/cwd) → 主线程零同步解压
                    if (m.title || m.cwd) {
                        try { __dshMetaCache.set(p.key, { title: m.title || '', cwd: m.cwd || '' }); if (__dshMetaCache.size > 800) { __dshMetaCache.delete(__dshMetaCache.keys().next().value); } } catch (e) {}
                    }
                    __dshUpdateSessionBlock(p.sid);   // 🟡🔴 会话块圆点实时上色 (内存+广播, 不落盘)
                }
            } catch (e) {}
        });
        wk.on('error', function () { try { wk.terminate(); } catch (e) {} __dshCountWorker = null; });
        wk.on('exit', function () { __dshCountWorker = null; });
        __dshCountWorker = wk;
    } catch (e) { __dshCountWorker = null; }
    return __dshCountWorker;
}
// 找 session-<sid> 对应的 zstd 文件 (独立函数, 不依赖请求作用域)
function __dshFindZstdBySid(sid) {
    try {
        const sdir = path.join(platform.homeDir(), '.dsh', 'sessions');
        for (const d of fs.readdirSync(sdir)) {
            const sp = path.join(sdir, d, sid);
            let files; try { files = fs.readdirSync(sp); } catch (e) { continue; }
            for (const f of files) if (/^session(\.v\d+)?\.jsonl\.zstd$/i.test(f)) return path.join(sp, f);
        }
    } catch (e) {}
    return null;
}
// 消息数: 命中缓存返回 n; 未命中/文件变了 → 交给 worker 后台算 (不阻塞主线程)
// ⚡ 已知 zstd 文件路径时用 __dshCountKick (跳过全目录扫描); __dshMsgCount 留给只有 sid 的旧调用点
// 🟡 执行中判定: turn 未闭合 且 30 分钟内有写入 (旧会话 turn 没闭合是当年中断, 进程早没了 → 不算执行中)
const __DSH_RUN_WINDOW_MS = 30 * 60 * 1000;
function __dshRunning(c) {
    if (!c || c.v !== 2) return null;
    if (c.turnOpen !== true) return false;
    return (Date.now() - (c.mt || 0)) < __DSH_RUN_WINDOW_MS;
}
function __dshCountKick(sid, zf, zfKey) {
    try {
        if (!zf) return { n: null };
        let key = zfKey || zf;
        let mt = 0;
        try { const st = fs.statSync(zf); key = zf + '@' + Math.round(st.mtimeMs) + ':' + st.size; mt = st.mtimeMs; } catch (e) {}
        const c = __dshCountCache.get(sid);
        if (c && c.key === key && c.v === 2) return { n: c.n, firstUser: c.firstUser || '', turnOpen: (typeof c.turnOpen === 'boolean') ? c.turnOpen : null };
        let busy = false;
        __dshCountPending.forEach(function (v) { if (v.sid === sid && v.key === key) busy = true; });
        if (!busy) {
            const w = __dshGetCountWorker();
            if (w) {
                const id = ++__dshCountSeq;
                __dshCountPending.set(id, { sid: sid, key: key, mt: mt });
                try { w.postMessage({ id: id, file: zf }); } catch (e) { __dshCountPending.delete(id); }
            }
        }
        return { n: c ? c.n : null, firstUser: (c && c.firstUser) || '', turnOpen: (c && c.v === 2 && typeof c.turnOpen === 'boolean') ? c.turnOpen : null };
    } catch (e) { return { n: null }; }
}
function __dshMsgCount(sid) {
    try {
        const zf = __dshFindZstdBySid(sid);
        if (!zf) return { n: null };
        let key = zf;
        let mt = 0;
        try { const st = fs.statSync(zf); key = zf + '@' + Math.round(st.mtimeMs) + ':' + st.size; mt = st.mtimeMs; } catch (e) {}
        const c = __dshCountCache.get(sid);
        if (c && c.key === key && c.v === 2) return { n: c.n, firstUser: c.firstUser || '', turnOpen: (typeof c.turnOpen === 'boolean') ? c.turnOpen : null };
        let busy = false;
        __dshCountPending.forEach(function (v) { if (v.sid === sid && v.key === key) busy = true; });
        if (!busy) {
            const w = __dshGetCountWorker();
            if (w) {
                const id = ++__dshCountSeq;
                __dshCountPending.set(id, { sid: sid, key: key, mt: mt });
                try { w.postMessage({ id: id, file: zf }); } catch (e) { __dshCountPending.delete(id); }
            }
        }
        return { n: c ? c.n : null, firstUser: (c && c.firstUser) || '', turnOpen: (c && c.v === 2 && typeof c.turnOpen === 'boolean') ? c.turnOpen : null };
    } catch (e) { return { n: null }; }
}

// 🟡🔴 会话块圆点: worker 算完 → 找树上该会话块 → 上色/补标题 → 防抖广播刷新
//    (dsh 挂载块是活视图, 每次下钻会重建; 这里只改内存不落盘, 状态源自 __dshCountCache)
let __dshDotFlushT = 0, __dshDotDirty = false;
function __dshUpdateSessionBlock(sid) {
    try {
        const c = __dshCountCache.get(sid);
        if (!c || c.v !== 2) return;
        const st = (cubeNavigator && cubeNavigator.exportNavState) ? cubeNavigator.exportNavState() : null;
        const root = st && st.root;
        if (!root || !root.faces) return;
        let hit = null;
        (function walk(n) {
            if (hit || !n || !n.faces) return;
            for (const fk of ['U', 'D', 'F', 'B', 'R', 'L']) {
                for (const sl of ((n.faces) || {})[fk] || []) {
                    if (!sl) continue;
                    if (String(sl.action || '') === '/api/dsh/s/' + sid) { hit = sl; return; }
                    if (sl.sub && sl.sub.faces) walk(sl.sub);
                    if (hit) return;
                }
            }
        })(root);
        if (!hit) return;
        let ch = false;
        // 🟡 黄 = 执行中 (turn 未闭合 且 近期活跃) · 🔴 红 = 已完成/空闲 — 用户语义: 反映真实执行情况
        const wantDot = (__dshRunning(c) === true) ? 'yellow' : 'red';
        if ((hit.dot || undefined) !== wantDot) { if (wantDot) hit.dot = wantDot; else delete hit.dot; ch = true; }
        // 标题兜底: 占位「会话 MM/DD HH:mm」→ 用首条用户消息 (更真实反映内容)
        if (!hit.label || /^会话 \d/.test(String(hit.label))) {
            // 标题优先 (worker 顺带提取的 session/title), 兜底首条用户消息
            const mt = __dshMetaCache.get(c.key);
            const better = (mt && mt.title) || c.firstUser;
            if (better) { hit.label = String(better).replace(/\s+/g, ' ').trim().slice(0, 24); ch = true; }
        }
        if (ch) {
            __dshDotDirty = true;
            if (!__dshDotFlushT) __dshDotFlushT = setTimeout(function () {
                __dshDotFlushT = 0;
                if (__dshDotDirty) { __dshDotDirty = false; try { broadcast({ type: 'cube-tree-refresh' }); } catch (e) {} }
            }, 400);
        }
    } catch (e) {}
}

// ═══════════════════════════════════════════════════════════════════════════
// 🕘 最近会话缓冲区 (槽6, exports/dsh-recent.json) 定时重排
//    — 与 DSH 侧边栏「最近更新」同规则: 隐藏已归档/空白/subagent·side, 置顶在前,
//      其余 updatedAt = max(createdAt, lastPromptAt) 降序; 标题 = 最新 session/title, 空→未命名
//    — 每 15s 检查: 会话文件变 → __dshCountKick 让 worker 算 → 算完重排 (就地更新, 不打断导航)
// ═══════════════════════════════════════════════════════════════════════════
const DSH_RECENT_FILE = path.join(__dirname, 'exports', 'dsh-recent.json');
let __dshRecentSig = '';
let __dshRecentBusy = false;
let __dshRecentLast = 0;

function __dshRecentSlot() {
    for (let n = 2; n <= BUFFER_TOTAL; n++) {
        try { const f = bufferSlotFile(n); if (f && path.resolve(f) === path.resolve(DSH_RECENT_FILE)) return n; } catch (e) {}
    }
    return 0;
}
function __dshRecentRows() {
    const sdir = path.join(platform.homeDir(), '.dsh', 'sessions');
    const out = [];
    let dirs = []; try { dirs = fs.readdirSync(sdir); } catch (e) { return out; }
    for (const d of dirs) {
        const fp = path.join(sdir, d);
        let sds = []; try { sds = fs.readdirSync(fp); } catch (e) { continue; }
        for (const sd of sds) {
            if (!sd.startsWith('session-')) continue;
            const sp = path.join(fp, sd);
            let zf = null;
            try { for (const f of fs.readdirSync(sp)) if (/^session(\.v\d+)?\.jsonl\.zstd$/i.test(f)) { zf = path.join(sp, f); break; } } catch (e) { continue; }
            if (!zf) continue;
            let key = zf; try { const st = fs.statSync(zf); key = zf + '@' + Math.round(st.mtimeMs) + ':' + st.size; } catch (e) {}
            const c = __dshCountCache.get(sd);
            if (!(c && c.key === key && c.v === 2)) { try { __dshCountKick(sd, zf, key); } catch (e) {} }
            // 用已有缓存 (即使 key 变了=正在重算, 也先用旧值顶一轮; 下一轮用新值重排)
            out.push({ sid: sd, key: key, c: (c && c.v === 2) ? c : null });
        }
    }
    return out;
}
function __dshRecentSync() {
    if (__dshRecentBusy) return;
    const slot = __dshRecentSlot();
    if (!slot) return;
    __dshRecentBusy = true;
    try {
        const rows = __dshRecentRows();
        if (rows.some(r => !r.c)) return;   // 还有会话从没算过 → 等 worker 回一轮
        let arch = new Set(), pins = [];
        try { const w = JSON.parse(fs.readFileSync(path.join(platform.homeDir(), '.dsh', 'storages', 'workspace.json'), 'utf8')); const g = w.global || {}; arch = new Set(g.archivedSessionIds || []); pins = g.pinnedSessionIds || []; } catch (e) {}
        const vis = rows.filter(r => r.c && !arch.has(r.sid) && (r.c.turns || 0) > 0 && r.c.origin !== 'subagent' && r.c.origin !== 'side');
        const upd = (r) => Math.max(r.c.createdAt || 0, r.c.lastPromptAt || 0);
        const byRec = (a, b) => (upd(b) - upd(a)) || (a.sid < b.sid ? -1 : 1);
        const pinSet = new Set(pins);
        const pinRows = pins.map(id => vis.find(r => r.sid === id)).filter(Boolean);
        const sorted = pinRows.concat(vis.filter(r => !pinSet.has(r.sid)).sort(byRec)).slice(0, 54);
        if (!sorted.length) return;   // 统计还没准备好 → 别把树刷空
        const blocks = sorted.map(r => {
            // ⚠ 活跃会话文件在写 → key(mtime+size) 可能瞬间变 → 用同一回包里的 c.title (不依赖 __dshMetaCache 的 key 命中)
            const mm = __dshMetaCache.get(r.key) || {};
            const lab = String(r.c.title || mm.title || '').trim() || ((r.c.turns || 0) > 0 ? '未命名' : '新会话');
            const b = { type: 'action', label: lab, action: '/api/dsh/switch?id=' + r.sid };
            const run = __dshRunning(r.c);
            if (run === true) b.dot = 'yellow'; else if (run === false) b.dot = 'red';
            return b;
        });
        const sig = JSON.stringify(blocks.map(b => [b.label, b.action, b.dot || '']));
        if (sig === __dshRecentSig) return;
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        const faces = {};
        let bi = 0;
        for (const fk of FK) { faces[fk] = []; for (let k = 0; k < 9; k++) faces[fk].push(blocks[bi++] || { type: 'empty', label: '' }); }
        const label = '🕘 最近会话 (' + sorted.length + ')';
        if (activeBufferSlot() === slot) {
            const root = cubeNavigator && cubeNavigator.exportNavState ? cubeNavigator.exportNavState().root : null;
            if (root && root.faces) {
                for (const fk of FK) root.faces[fk] = faces[fk];
                if (!root.meta) root.meta = {};
                root.meta.label = label;
                const treeSer = cubeNavigator.serialize();
                try { fs.writeFileSync(bufferCachePath(slot), JSON.stringify({ label: label, tree: treeSer, source: DSH_RECENT_FILE, ts: Date.now() }, null, 2)); } catch (e) {}
                try { fs.writeFileSync(DSH_RECENT_FILE, JSON.stringify({ file: 'exports/dsh-recent.json', tree: treeSer, ts: Date.now() }, null, 2)); } catch (e) {}
                const top = treeSwaps[treeSwaps.length - 1];
                if (top) { top.saved = cubeNavigator.exportNavState(); top.dirty = false; }
                broadcast({ type: 'cube-tree-refresh' });
            }
        } else {
            const tree = { meta: { label: label, kind: 'root' }, faces: faces };
            try { fs.writeFileSync(bufferCachePath(slot), JSON.stringify({ label: label, tree: tree, source: DSH_RECENT_FILE, ts: Date.now() }, null, 2)); } catch (e) {}
            try { fs.writeFileSync(DSH_RECENT_FILE, JSON.stringify({ file: 'exports/dsh-recent.json', tree: tree, ts: Date.now() }, null, 2)); } catch (e) {}
        }
        __dshRecentSig = sig;
        console.log('[DSH-RECENT] 定时重排 → ' + sorted.length + ' 条 · ' + blocks.slice(0, 3).map(b => b.label).join(' | '));
    } catch (e) { try { console.log('[DSH-RECENT] ERR ' + e.message); } catch (e2) {} }
    finally { __dshRecentBusy = false; }
}
setInterval(function () { try { if (Date.now() - __dshRecentLast < 15000) return; __dshRecentLast = Date.now(); __dshRecentSync(); } catch (e) { try { console.log('[DSH-RECENT] TICK-ERR ' + e.message); } catch (e2) {} } }, 5000);

const server = http.createServer((req, res) => {

    // 🎛 弹窗动作去重: 多页面/多客户端同时确认时, 同一 dialogId 只真正执行一次
    //   (弹框广播时下发 dialogId, 客户端 POST 时带 ?dg=<id>; 重复请求直接回放上次结果)
    if (req.method === 'POST' && req.url) {
        const _dgM = req.url.match(/[?&]dg=([A-Za-z0-9_.-]+)/);
        if (_dgM) {
            const _id = _dgM[1];
            const _hit = _dialogSeen.get(_id);
            if (_hit) {
                if (_hit.body) {
                    console.log('[DEDUP] 弹窗重复确认已忽略: ' + _id);
                    res.writeHead(_hit.code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(_hit.body);
                    return;
                }
                // 第一个请求还在执行中 → 拒绝并发重复
                console.log('[DEDUP] 弹窗并发重复已忽略: ' + _id);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, deduped: true, pending: true }));
                return;
            }
            // 剥离 dg 参数 → 后续精确匹配路由 (req.url === '/api/terminal/new') 不受影响
            try {
                const _uu = new URL(req.url, 'http://x');
                _uu.searchParams.delete('dg');
                req.url = _uu.pathname + (_uu.search || '');
            } catch (_ue) {}
            _dialogSeen.set(_id, { ts: Date.now(), body: null, code: 200 });
            const _now = Date.now();
            for (const [_k, _v] of _dialogSeen) { if (_now - _v.ts > 300000) _dialogSeen.delete(_k); }   // 5 分钟清理
            const _origEnd = res.end.bind(res);
            res.end = function (chunk, enc, cb) {
                try {
                    const _e = _dialogSeen.get(_id);
                    if (_e && !_e.body && chunk != null) { _e.body = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk); _e.code = res.statusCode || 200; }
                } catch (_er) {}
                return _origEnd(chunk, enc, cb);
            };
        }
    }

    if (req.method === 'OPTIONS') {
        res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
        });
        res.end();
        return;
    }

    // Serve static files (binder.html, aes-js.min.js, config.json, etc.)
    if (serveStatic(req, res)) return;

    // GET /webcube?url=… — 网址→凝练3D树 (每块标签≤4字概念)
    if (req.method === 'GET' && req.url.indexOf('/webcube') === 0) {
        try { require('./lib/webcube.js').handle(req, res); return; }
        catch (e) { res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify({ ok: false, error: String(e) })); return; }
    }

    // GET /status — 供 Emacs TUI / 外部客户端轮询实时状态 (模式/面/最近手势流)
    if (req.method === 'GET' && req.url.split('?')[0] === '/status') {
        let ble = { ganbleRunning:false, serviceActive:false, cubeConnected:false, cubeName:'', mac:'' };
        if (IS_WIN) {
            // 🪟 Windows: 进程探测 + 心跳 (无 systemctl/bluetoothctl)
            try { ble.ganbleRunning = platform.procRunning('gan-ble.py'); } catch(e) {}
            try { ble.mac = (CONFIG && CONFIG.mac) || ble.mac; } catch(e) {}
            if (Date.now() - bleHeartbeat.ts < 20000 && bleHeartbeat.mac === ble.mac) {
                ble.cubeConnected = bleHeartbeat.connected;
                ble.cubeName = bleHeartbeat.name;
            }
        } else {
        try { ble.serviceActive = (execSync('systemctl --user is-active gan-binder-backend',{encoding:'utf8'}).trim()==='active'); } catch(e){}
        try { ble.ganbleRunning = (execSync('pgrep -f gan-ble.py',{encoding:'utf8'}).trim().length>0); } catch(e){}
        try {
            const out = execSync('bluetoothctl info ' + ((CONFIG && (CONFIG.mac || CONFIG.defaultMac)) || ''),{encoding:'utf8',timeout:4000});
            ble.cubeConnected = /Connected: yes/.test(out);
            const m = out.match(/Name: (.+)/); if(m) ble.cubeName=m[1].trim();
        } catch(e){}
        }   // end if (!IS_WIN)
        const status = {
            ok: true, uiMode, currentFace, activeSlot, activeGesture, activeAction, activeLabel, ts: Date.now(),
            emacsTui: !!emacsTuiMode,
            navStreamMode: !!navStreamMode,
            navPartialMs: NAV_PARTIAL_MS,   // 超时舍弃的半截 token 存活时长 (来自 config.json)
            cubeNav: cubeNavigator ? cubeNavigator.snapshot() : null,
            slotGrid: buildSlotGrid(),   // 当前手势组 9 槽及其动作
            ble, recent: recentEvents.slice(-MAX_RECENT)
        };
        res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
        res.end(JSON.stringify(status));
        return;
    }

    // GET /emacs-keys — 返回 ~/.emacs.d 解析出的 Emacs 快捷键分类库
    // (剥离查询字符串: 页面 fetch 带 ?_= 缓存绕参, 否则匹配失败 404)
    const emacsPath = req.url.split('?')[0];
    if (req.method === 'GET' && emacsPath === '/emacs-keys') {
        const lib = emacsKeys.getEmacsLibrary();
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ categories: lib }));
        return;
    }

    // POST /mode — 浏览器同步手势UI模式 (槽位模式下 /move 只广播不执行按键)
    if (req.method === 'POST' && req.url === '/mode') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            // 词汇树挂载中: 模式由服务端锁定 (页面上报的 action 不得覆盖/清树)
            const _vocabMounted = treeSwaps.length > 0 && treeSwaps[treeSwaps.length - 1].kind === 'vocab';
            if (typeof data.mode === 'string' && !_vocabMounted) uiMode = data.mode;
            if (cubeNavigator && cubeNavigator.setMode) cubeNavigator.setMode(uiMode);   // 🎯 光圈记忆按模式分区
            if (uiMode === 'bind') bindSince = Date.now();
            else if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'bind') {
                while (treeSwaps.length) { const t = treeSwaps.pop(); try { cubeNavigator.importNavState(t.saved); } catch (e) {} }
                console.log('[MODE] 模式切出 bind → 清残留绑定树 (' + treeSwaps.length + ')');
                broadcast({ type:'nav', ev:'tree-exit', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
            }
            // 记录进入绑定的导航锚，退绑时钻回(否则绑定过程中的导航可能被弹到仓库根)
            if (uiMode === 'bind') {
              if (!bindNavSeen) { bindNavSeen = true; bindNavAnchor = (cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath().slice() : null; }
            } else if (bindNavSeen) {
              bindNavSeen = false; lastBindExit = Date.now();   // 延后防迟到 reset
              const _a = bindNavAnchor; bindNavAnchor = null;
              if (_a && _a.length >= 1) { setTimeout(function(){ drillToPath(_a); }, 5); }
            }
            console.log(`[MODE] uiMode = ${uiMode}`, 't='+Date.now());
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, mode: uiMode }));
        });
        return;
    }

    // POST /emacs-tui — 启停 "Emacs TUI 接管" (手势由 Emacs 执行, server 只收只记)
    if (req.method === 'POST' && req.url === '/emacs-tui') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            if (typeof data.enabled === 'boolean') emacsTuiMode = data.enabled;
            console.log(`[EMACS-TUI] emacsTuiMode = ${emacsTuiMode}`);
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, emacsTui: emacsTuiMode }));
        });
        return;
    }

    // POST /ble-heartbeat — gan-ble.py 心跳 (连接状态上报; Windows 无 bluetoothctl 探测)
    if (req.method === 'POST' && req.url === '/ble-heartbeat') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            bleHeartbeat = {
                ts: Date.now(),
                connected: !!(data.connected),
                name: String(data.name || ''),
                mac: String(data.mac || '').toUpperCase(),
            };
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true }));
        });
        return;
    }

    // GET|POST /ble-mac — 读写设备 MAC (底栏 MAC 输入框用)
    // POST body: { mac: "AA:BB:CC:DD:EE:FF" } → 校验后写入 config.json 的 mac/defaultMac,
    // 让 /ble-start 与 gan-ble.py 都跟着走; 不自动重启监听(由前端再调 /ble-start)。
    if ((req.method === 'GET' || req.method === 'POST') && req.url.split('?')[0] === '/ble-mac') {
        const _curMac = ((CONFIG && (CONFIG.mac || CONFIG.defaultMac)) || '').toUpperCase();
        if (req.method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, mac: _curMac }));
            return;
        }
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            const jout = (o, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(o)); };
            let mac = '';
            try { mac = String(JSON.parse(body || '{}').mac || '').trim().toUpperCase(); } catch (e) { return jout({ ok: false, error: 'Invalid JSON' }, 400); }
            if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac)) return jout({ ok: false, error: '格式应为 AA:BB:CC:DD:EE:FF', mac: _curMac }, 400);
            try {
                CONFIG.mac = mac;
                CONFIG.defaultMac = mac;
                if (!CONFIG.deviceModels || typeof CONFIG.deviceModels !== 'object') CONFIG.deviceModels = {};
                if (!CONFIG.deviceModels[mac]) CONFIG.deviceModels[mac] = 'GAN';
                const p = path.join(__dirname, 'config.json');
                const cur = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
                cur.mac = mac; cur.defaultMac = mac;
                cur.deviceModels = cur.deviceModels || {};
                if (!cur.deviceModels[mac]) cur.deviceModels[mac] = 'GAN';
                fs.writeFileSync(p, JSON.stringify(cur, null, 2));
                console.log('[BLE] MAC 已更新 → ' + mac);
                jout({ ok: true, mac });
            } catch (e) { jout({ ok: false, error: e.message, mac: _curMac }, 500); }
        });
        return;
    }

    // POST /ble-start — 启动本地 BlueZ 监听 (gan-binder-backend.service 里的 gan-ble.py)
    if (req.method === 'POST' && req.url === '/ble-start') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            // 🪟 [Win 适配] 兜底 MAC 必须取 config (mac / defaultMac), 不能沿用参考包作者的硬编码
            const _cfgMac = (CONFIG && (CONFIG.mac || CONFIG.defaultMac)) || '';
            const mac = (data.mac || _cfgMac).toUpperCase();
            let status = { ok: true, mac, started: false, restarted: false, serviceActive: false, ganbleRunning: false, error: '' };
            try {
                if (IS_WIN) {
                    // 🪟 Windows: 无 systemd — 直接后台拉起 python gan-ble.py <mac>
                    try { status.ganbleRunning = platform.procRunning('gan-ble.py'); } catch (e) { status.ganbleRunning = false; }
                    if (!status.ganbleRunning) {
                        try {
                            platform.startGanBle(mac, platform.tmpFile('gan-ble.log'));
                            status.started = true;
                        } catch (e) { status.error = '启动 gan-ble 失败: ' + e.message; }
                    }
                } else {
                try { status.serviceActive = (execSync('systemctl --user is-active gan-binder-backend', { encoding: 'utf8' }).trim() === 'active'); } catch (e) {}
                try { status.ganbleRunning = (execSync('pgrep -f gan-ble.py', { encoding: 'utf8' }).trim().length > 0); } catch (e) { status.ganbleRunning = false; }
                if (!status.ganbleRunning) {
                    try {
                        if (status.serviceActive) {
                            execSync('systemctl --user restart gan-binder-backend', { encoding: 'utf8', timeout: 10000 });
                            status.restarted = true;
                        } else {
                            execSync('systemctl --user start gan-binder-backend', { encoding: 'utf8', timeout: 10000 });
                            status.started = true;
                        }
                    } catch (e) {
                        status.error = '启动服务失败: ' + e.message;
                    }
                }
                }   // end if (!IS_WIN)
            } catch (e) {
                status.ok = false;
                status.error = e.message;
            }
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify(status));
        });
        return;
    }

    // GET /ble-status — 查询本地 BLE 监听状态 (gan-ble 运行 + 魔方连接)
    if (req.method === 'GET' && req.url === '/ble-status') {
        let status = { ok: true, ganbleRunning: false, serviceActive: false, cubeConnected: false, cubeName: '', cubeModel: '', mac: '' };
        try {
            if (IS_WIN) {
                // 🪟 Windows: 进程探测 + 心跳 (无 bluetoothctl/systemctl)
                try { status.ganbleRunning = platform.procRunning('gan-ble.py'); } catch (e) {}
                try { status.mac = ((CONFIG && CONFIG.mac) || status.mac).toUpperCase(); } catch (e) {}
                if (Date.now() - bleHeartbeat.ts < 20000 && bleHeartbeat.mac === status.mac) {
                    status.cubeConnected = bleHeartbeat.connected;
                    status.cubeName = bleHeartbeat.name;
                }
                const dm = (CONFIG && CONFIG.deviceModels) || {};
                status.cubeModel = dm[status.mac] || '';
            } else {
            try { status.serviceActive = (execSync('systemctl --user is-active gan-binder-backend', { encoding: 'utf8' }).trim() === 'active'); } catch (e) {}
            try { status.ganbleRunning = (execSync('pgrep -f gan-ble.py', { encoding: 'utf8' }).trim().length > 0); } catch (e) {}
            try {
                const out = execSync('bluetoothctl info ' + ((CONFIG && (CONFIG.mac || CONFIG.defaultMac)) || ''), { encoding: 'utf8', timeout: 5000 });
                status.cubeConnected = /Connected: yes/.test(out);
                const m = out.match(/Name: (.+)/);
                if (m) status.cubeName = m[1].trim();
                // 设备型号映射: config.json deviceModels[mac] (GAN12 等广播通用 GANi3XXX, 需按 MAC 识别)
                const dm = (CONFIG && CONFIG.deviceModels) || {};
                status.cubeModel = dm[status.mac] || '';
            } catch (e) {}
            }   // end if (!IS_WIN)
        } catch (e) { status.ok = false; }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify(status));
        return;
    }

    // ── 🪟 浮窗外观设置 (size / opacity): 后台管理面板可调, 改后广播给所有页面实时生效 ──
    if (req.url === '/api/overlay/settings' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify(Object.assign({ ok: true }, getOverlaySettings())));
        return;
    }
    if (req.url === '/api/overlay/settings' && req.method === 'POST') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            try {
                let data = {}; try { data = JSON.parse(body || '{}'); } catch (e) {}
                const cur = getOverlaySettings();
                const next = { size: cur.size, opacity: cur.opacity };
                if (data.size != null) { const n = Number(data.size); if (isFinite(n)) next.size = Math.min(1.5, Math.max(0.1, n)); }
                if (data.opacity != null) { const n = Number(data.opacity); if (isFinite(n)) next.opacity = Math.min(1, Math.max(0.1, n)); }
                saveOverlaySettings(next);
                try { broadcast({ type: 'nav', ev: 'overlay-settings', size: next.size, opacity: next.opacity }); } catch (e) {}
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify(Object.assign({ ok: true }, next)));
            } catch (e) {
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: String(e && e.message || e) }));
            }
        });
        return;
    }

    // GET /board-moves — 供 Android 板轮询拉取主机识别的魔方动作, 在板上本地执行
    if (req.method === 'GET' && req.url.startsWith('/board-moves')) {
        let since = 0;
        try { since = parseInt((req.url.split('since=')[1] || '0').split('&')[0], 10) || 0; } catch (e) {}
        const pending = boardMoves.filter(m => m.id > since);
        if (pending.length) console.log(`[BOARD] poll since=${since} deliver=${pending.length} (${pending.map(m=>m.seq||m.key).join(',')})`);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ cursor: boardCursor, has: pending.length, moves: pending }));
        return;
    }

    // GET /board-gestures — 供 Android 板/主机配置UI 读取板侧快捷键映射 (WIFI 桥接)
    if (req.method === 'GET' && req.url === '/board-gestures') {
        let content = '';
        try { content = fs.readFileSync(path.join(__dirname, 'board-gestures.json'), 'utf8'); } catch (e) {}
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(content || '{}');
        return;
    }

    // POST /board-gestures — 主机 Qt 配置UI 保存板侧快捷键映射
    if (req.method === 'POST' && req.url === '/board-gestures') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            try {
                const obj = JSON.parse(body);
                if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('need object');
                const fp = path.join(__dirname, 'board-gestures.json');
                fs.writeFileSync(fp, JSON.stringify(obj, null, 2), 'utf8');
                console.log(`[BOARD] 板映射已保存: ${Object.keys(obj).length} 手势`);
                res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, count: Object.keys(obj).length }));
            } catch (e) {
                res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // POST /toggle3d — 广播命令给 binder 切换 3D 全屏 (供 !toggle-3d 脚本调用) (供 !toggle-3d 脚本调用)
    if (req.method === 'POST' && req.url === '/toggle3d') {
        broadcast({ type: 'command', command: 'toggle3d' });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true }));
        return;
    }

    // POST /move — xdotool key mapping from cube gestures
    if (req.method === 'POST' && req.url === '/move') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            const key = data.key;
            // 爆炸图模式下禁用 UU'UU' → Ctrl+Alt+N (避免与选层手势冲突)
            if (explodeMode && key && key.replace(/\s|=/g, '').toLowerCase() === 'ctrl+alt+n') {
                broadcast({ type: 'nav', ev: 'uuuunu-blocked' });
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, blocked: true }));
                return;
            }
            // 系统UI命令由浏览器 handleSystemCommand 处理 — 不执行 xdotool (避免把 "!toggleSlotMode" 打出来)
            const SYS_UI_CMDS = new Set([
                '!toggleVocabMode','!vocabCompare','!vocabConnect','!vocabAssociate','!vocabSwap',
                '!vocabSwapMode','!vocabClear','!gridRepeat','!repeatLast','!orchestrate','!toggleBindMode',
                '!toggleExpandAll','!toggleSlotMode','!toggleSingleMode','!toggleQuickBind','!toggleRecordMode','!soulInject',
                '!backToAction','!toggleActionMode','!toggleInteractMode','!toggleEmacsMode','!toggleBlindMode','!toggleBoardMode',
                '!speakState','!readPage','!saveConfig'
            ]);
            bindWatchdog();
            // 模式感知解析: gan-ble.py 的 gesture_map 跨模式合并 (同序列多模式绑定时后绑定覆盖先绑定),
            // 例如 UUUU 同时绑 action:Super+1 和 emacs:C-c e t → gan-ble 总会发后者。
            // 由 server 按当前 uiMode 从各模式独立槽位重新解析 → 回动作模式不再执行 Emacs 键。
            // 例外: 系统命令 (模式切换 !toggleActionMode/!backToAction 等) 绑在动作映射里, 跨模式可用 —
            // 在任意模式下都转发浏览器, 不被当前模式的独立槽位解析吞掉。
            let effKey = key;
            let effLabel = data.label || '';
            // 浏览器显式带 mode (bleSendKey 等): 优先用请求模式, 消除前端/服务端状态不同步的串台
            const reqMode = (typeof data.mode === 'string' && data.mode) ? data.mode : uiMode;
            if (Array.isArray(data.sequence) && data.sequence.length >= 2) {
                const seq = data.sequence.join('');
                const actionCmd = (modeGestureMap['action'] || {})[seq];
                if (actionCmd && typeof actionCmd.action === 'string' && actionCmd.action.startsWith('!') && SYS_UI_CMDS.has(actionCmd.action)) {
                    effKey = actionCmd.action;
                    effLabel = actionCmd.label || effLabel;
                    // 模式切换命令: server 立即同步 uiMode (消除切换后马上转魔方的竞态窗口)
                    syncServerModeFromCommand(actionCmd.action);
                } else if (reqMode === 'action' || reqMode === 'emacs' || reqMode === 'vocab' || reqMode === 'interact' || reqMode === 'board') {
                    // 各主模式独立槽位: 按当前模式重新解析, 避免广播串成其它模式 (如交互模式显示 emacs 按键)
                    const resolved = (modeGestureMap[reqMode] || {})[seq];
                    if (resolved) {
                        effKey = resolved.action;
                        effLabel = resolved.label || effLabel;
                    } else if (reqMode === 'board') {
                        // 安卓模式: 手动/未落库时直接用传入的板动作为 effKey (送板执行), 不置空
                        effKey = effKey; // 保留传入 key
                    } else {
                        effKey = '';   // 当前模式该手势未绑定 → 只广播, 不执行其它模式的跨模式绑定
                    }
                }
            }
            // 广播手势信息给浏览器 — 未绑定动作(空key)也广播, 供绑定模式/槽位模式路由
            if (Array.isArray(data.sequence) && data.sequence.length >= 2) {
                const gMsg = { type: 'gesture', src: data.sequence[0], cur: data.sequence[1], action: effKey || '', label: effLabel, sequence: data.sequence };
                try { gMsg.blockSlot = GestureEngine.getBlockSlot(data.sequence); } catch (e) {}
                // 槽位模式: 手势 → 更新当前选中槽位 activeSlot (1-9), 供 /status / Emacs TUI
                if (reqMode === 'slot' && Array.isArray(data.sequence) && data.sequence.length >= 4) {
                    try {
                        const ns = GestureEngine.getBlockSlot(data.sequence);
                        if (typeof ns === 'number' && ns >= 1 && ns <= 9) {
                            activeSlot = ns;
                            activeGesture = data.sequence.join('');
                            activeSeq = data.sequence;
                            // 槽位模式下, 从 action 模式的绑定反查该手势对应的动作 (QT: 槽位选中后用 action 绑定)
                            const actBound = (modeGestureMap['action'] || {})[activeGesture];
                            activeAction = (actBound && typeof actBound.action === 'string') ? actBound.action : ((typeof effKey === 'string') ? effKey : '');
                            activeLabel = (actBound && actBound.label) || effLabel || '';
                            broadcast({ type: 'slot-select', slot: activeSlot, sequence: data.sequence, action: activeAction, label: activeLabel });
                        }
                    } catch (e) {}
                }
                pushRecent({ type: 'gesture', ts: Date.now(), mode: reqMode, sequence: data.sequence, action: effKey || '', label: effLabel, src: data.sequence[0], cur: data.sequence[1] });
                broadcast(gMsg);
            } else if (typeof effKey === 'string' && effKey.startsWith('!')) {
                // 无序列的系统命令 (gan-ble.py 单键/其它路径) 也转发给浏览器
                pushRecent({ type: 'cmd', ts: Date.now(), mode: reqMode, action: effKey, label: effLabel });
                broadcast({ type: 'gesture', action: effKey, label: effLabel });
            }
            if (!effKey) {
                // 未绑定动作 (空手势): 只广播不执行
                res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, action: '' }));
                return;
            }

            let ok;
            const isSysUI = typeof effKey === 'string' && effKey.startsWith('!') && SYS_UI_CMDS.has(effKey);
            const execMode = reqMode; // 与解析一致: 浏览器显式 mode 优先, 否则 server 全局 uiMode
            const force = data.force === true; // 浏览器显式按键 (bleSendKey/bleSendEmacsKey): 跳过"只广播"模式限制
            // 主机是否执行: 安卓模式(board)交给板; Emacs TUI 接管时(emacsTuiMode)也
            // 不本机执行(由运行中的 Emacs 经 emacsclient 接执行),
            // 其它模式(动作/Emacs/交互/策略)才在电脑上执行。
            const hostSkip = (reqMode === 'board') || emacsTuiMode;
            function hostExec(fn, arg) { return hostSkip ? true : fn(arg); }
            if (isSysUI) {
                ok = true; // 浏览器 handleSystemCommand 处理
            } else if (typeof effKey === 'string' && effKey.startsWith('!openurl:')) {
                // URL: 魔方直连路径 (gan-ble POST /move) 不经浏览器 bleSendKey, 这里直接打开默认浏览器
                const url = effKey.slice('!openurl:'.length);
                if (hostSkip) { ok = true; }
                else try {
                    if (IS_WIN) platform.openUrl(url);
                    else {
                        const { exec } = require('child_process');
                        exec(`xdg-open "${url.replace(/"/g,'\\"')}"`, { timeout: 5000 }, () => {});
                    }
                    ok = true;
                } catch(e) { ok = false; }
            } else if (force) {
                // 浏览器显式按键 (交互词打印/按键映射/Emacs 键位串): 直接执行, 不受当前模式"只广播"限制
                if (execMode === 'emacs' || data.emacs === true || keyExec.isEmacsKeySeq(effKey)) {
                    ok = hostExec(executeEmacsSmart, effKey);
                } else {
                    ok = hostExec(executeAction, effKey);
                }
            } else if (execMode === 'bind') {
                ok = true; // 绑定模式: 手势只广播供绑定路由, 不执行动作映射 (如语音)
            } else if (execMode === 'slot') {
                ok = true; // 槽位模式: 只广播手势用于展开槽位, 不执行按键 (activeSlot 已在广播阶段更新)
            } else if (execMode === 'vocab' || execMode === 'interact') {
                ok = true; // 策略/交互模式: 手势只广播供浏览器选择概念/交互词, 不执行动作
            } else if (execMode === 'emacs' || data.emacs === true || keyExec.isEmacsKeySeq(effKey)) {
                // Emacs 键位串: TUI 经 emacsclient 注入终端 Emacs; GUI 回退 xdotool
                ok = hostExec(executeEmacsSmart, effKey);
            } else {
                ok = hostExec(executeAction, effKey);
            }
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok, action: effKey }));

            // ── 板桥接: 把识别动作入队, 供 Android 板轮询后本地执行 ──
            // 只转发真正的按键/文本/脚本动作 (跳过仅主机内部用的系统 UI 命令与打开URL)
            const isBoardRoutable =
                typeof effKey === 'string' && effKey.length > 0 &&
                !effKey.startsWith('!') &&             // 系统命令走浏览器, 不外发
                !(isSysUI);
            // 仅【安卓模式】把动作入队转给板 (板执行), 其它模式不入队(主机自己执行)
            if (reqMode === 'board' && isBoardRoutable) {
                boardMoves.push({
                    id: ++boardCursor,
                    key: effKey,
                    label: effLabel,
                    seq: Array.isArray(data.sequence) ? data.sequence.join('') : '',
                    ts: Date.now(),
                });
                if (boardMoves.length > BOARD_MOVES_MAX) boardMoves.splice(0, boardMoves.length - BOARD_MOVES_MAX);
            }
        });
        return;
    }

    // POST /switch — simplified pass-through, no mode/face/camera/tab logic
    if (req.method === 'POST' && req.url === '/switch') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: false, msg: 'pass-through' }));
        });
        return;
    }

    // POST /config — save gesture config back to config.json
    if (req.method === 'POST' && req.url === '/config') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {
                res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: 'Invalid JSON' }));
                return;
            }
            if (!data.gestures || !Array.isArray(data.gestures)) {
                res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: 'Need gestures array' }));
                return;
            }
            // 合并实时添加的 extra 动作 (stale 页面快照不含它们, 合并防丢)
            if (Array.isArray(CONFIG.customCategories)) {
                (libExtras.__categories || []).forEach(name => {
                    if (!(data.customCategories || []).some(c => c.name === name)) { data.customCategories = data.customCategories || []; data.customCategories.push({ name, items: [] }); }
                });
                for (const catName of Object.keys(libExtras)) {
                    if (catName === '__categories') continue;
                    let cat = (data.customCategories || []).find(c => c.name === catName);
                    if (!cat) { cat = { name: catName, items: [] }; data.customCategories.push(cat); }
                    cat.items = cat.items || [];
                    for (const it of libExtras[catName]) if (!cat.items.some(x => x.action === it.action)) cat.items.push(it);
                }
            }
            // 防丢保护: 现有绑定较多而新快照骤减 (页面内存不完整) → 拒绝保存 (显式清空 newN==0 放行)
            const _curN = (CONFIG && Array.isArray(CONFIG.gestures)) ? CONFIG.gestures.length : 0;
            const _newN = data.gestures.length;
            if (_curN >= 10 && _newN > 0 && _newN < _curN * 0.5) {
                console.log('[CONFIG] × 拒绝保存: 新 ' + _newN + ' 条 < 现有 ' + _curN + ' 条的50% (快照不完整?)');
                res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: '快照条目骤减 (' + _newN + '/' + _curN + '), 已拒绝保存以防丢数据', kept: _curN }));
                return;
            }
            try {
                const jsonStr = JSON.stringify(data, null, 2);
                fs.writeFileSync(configLoader.CONFIG_PATH, jsonStr, 'utf8');
                // Reload config internally
                CONFIG = configLoader.loadConfig().config;
                // Broadcast to all WebSocket clients
                broadcast({ type: 'config-reload', config: CONFIG });
                console.log(`[CONFIG] Saved via POST /config: ${data.gestures.length} gestures`);
                res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, saved: data.gestures.length }));
            } catch (e) {
                console.error(`[CONFIG] Save failed: ${e.message}`);
                res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: 'Write failed: ' + e.message }));
            }
        });
        return;
    }

    // POST /exec — execute a shell script
    if (req.method === 'POST' && req.url === '/exec') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            try {
                var data = JSON.parse(body);
                var scriptName = (data.script || '').replace(/^!/, '');
                if (!scriptName || scriptName.includes('..') || scriptName.includes('/')) {
                    res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ error: 'Invalid script name' }));
                    return;
                }
                var scriptPath = IS_WIN
                    ? path.join(__dirname, 'shell', scriptName + '.ps1')   // 🪟 Windows: PowerShell 能力脚本
                    : path.join(__dirname, 'shell', scriptName + '.sh');
                if (!fs.existsSync(scriptPath)) {
                    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ error: 'Script not found: ' + scriptName }));
                    return;
                }
                var { exec } = require('child_process');
                if (IS_WIN) {
                    platform.runScript(scriptName, 15000, function (err, stdout, stderr) {
                        var result = { ok: !err, script: scriptName };
                        if (stdout) result.stdout = stdout;
                        if (stderr) result.stderr = stderr;
                        if (err) result.error = err.message;
                        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                        res.end(JSON.stringify(result));
                    });
                } else {
                exec('bash "' + scriptPath + '"', { timeout: 10000 }, function(err, stdout, stderr) {
                    var result = { ok: !err, script: scriptName };
                    if (stdout) result.stdout = stdout;
                    if (stderr) result.stderr = stderr;
                    if (err) result.error = err.message;
                    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify(result));
                });
                }   // end if (!IS_WIN)
            } catch(e) {
                res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // GET /windows — 列出当前桌面窗口 (供 3D 魔方窗口管理器映射)
    if (req.method === 'GET' && req.url === '/windows') {
        try {
            if (IS_WIN) {
                // 🪟 Windows: EnumWindows 原生枚举 (lib/win-enumwin.ps1)
                const wins = platform.listWindows() || [];
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, count: wins.length, windows: wins, active: (wins.find(w => w.active) || {}).id || '' }));
                return;
            }
            const execSyncW = require('child_process').execSync;
            const disp = (process.env.DISPLAY || ':1');
            // 用 xdotool 搜索可见窗口
            let wins = [];
            try {
                const ids = execSyncW(`DISPLAY=${disp} xdotool search --onlyvisible --name '.*'`, { encoding: 'utf8', timeout: 5000 })
                    .trim().split(/\s+/).filter(Boolean);
                const all = [];
                for (const id of ids) {
                    let name = '';
                    try { name = execSyncW(`DISPLAY=${disp} xdotool getwindowname ${id}`, { encoding: 'utf8', timeout: 3000 }).trim(); } catch (e) {}
                    let cls = '';
            try { cls = execSyncW(`DISPLAY=${disp} xdotool getwindowclassname ${id}`, { encoding: 'utf8', timeout: 3000 }).trim().split('\n')[0]; } catch (e) {}
                    let chld = '';
                    try { chld = execSyncW(`DISPLAY=${disp} xdotool getwindowname ${id} >/dev/null 2>&1; echo; xprop -id ${id} WM_TRANSIENT_FOR 2>/dev/null`, { encoding: 'utf8', timeout: 3000 }).trim(); } catch (e) {}
                    let pid = '';
                    try { pid = execSyncW(`xprop -id ${id} _NET_WM_PID 2>/dev/null | grep -oE '[0-9]+' | head -1`, { encoding: 'utf8', timeout: 3000 }).trim(); } catch (e) {}
                    if (name || cls) all.push({ id, name: name || cls, cls, pid, active: false });
                }
                // 去重 (同窗口多 handle): 按 name 去重取首个
                const seen = {}; wins = [];
                for (const w of all) {
                    const key = w.name;
                    if (!seen[key]) { seen[key] = true; wins.push(w); }
                }
            } catch (e) { /* xdotool 不可用 */ }
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, count: wins.length, windows: wins, active: '' }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: e.message }));
        }
        return;
    }

    // GET /children?pid=X — 列出同一进程(pid)的所有窗口 (子窗口展开用)
    if (req.method === 'GET' && req.url.startsWith('/children')) {
        try {
            const urlP = new URL(req.url, 'http://x');
            const pid = (urlP.searchParams.get('pid') || '').toString();
            if (IS_WIN) {
                // 🪟 Windows: 按进程过滤枚举
                const wins = platform.listWindowsByPid(pid) || [];
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, pid, count: wins.length, windows: wins }));
                return;
            }
            const execSyncW = require('child_process').execSync;
            const disp = (process.env.DISPLAY || ':1');
            let wins = [];
            if (pid) {
                try {
                    const ids = execSyncW(`DISPLAY=${disp} xdotool search --onlyvisible --name '.*' && echo '---' && xdotool search --pid ${pid}`, { encoding: 'utf8', timeout: 5000 })
                        .split('---').pop().trim().split(/\s+/).filter(Boolean);
                    for (const id of ids) {
                        let name = ''; let cls = ''; let wpid = '';
                        try { name = execSyncW(`DISPLAY=${disp} xdotool getwindowname ${id}`, { encoding: 'utf8', timeout: 3000 }).trim(); } catch (e) {}
                        try { cls = execSyncW(`DISPLAY=${disp} xdotool getwindowclassname ${id}`, { encoding: 'utf8', timeout: 3000 }).trim().split('\n')[0]; } catch (e) {}
                        try { wpid = execSyncW(`xprop -id ${id} _NET_WM_PID 2>/dev/null | grep -oE '[0-9]+' | head -1`, { encoding: 'utf8', timeout: 3000 }).trim(); } catch (e) {}
                        if ((name || cls) && wpid && wpid === pid) wins.push({ id, name: name || cls, cls, pid: wpid });
                    }
                    // 去重
                    const seen = {}; wins = wins.filter(w => { if (seen[w.id]) return false; seen[w.id] = true; return true; });
                } catch (e) {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, pid, count: wins.length, windows: wins }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: e.message }));
        }
        return;
    }

    // GET /screenshot — 抓取整屏缩略图 (存储屏幕快照用)
    if (req.method === 'GET' && req.url === '/screenshot') {
        try {
            const tmp = IS_WIN ? platform.tmpFile('screenshot-full.png') : '/tmp/screenshot-full.png';
            if (IS_WIN) {
                // 🪟 Windows: GDI+ CopyFromScreen
                if (!platform.takeScreenshot(tmp, 960, 540)) throw new Error('截图失败');
            } else {
            const disp = (process.env.DISPLAY || ':1');
            const { execSync: ex } = require('child_process');
            try { ex(`DISPLAY=${disp} import -window root -resize 960x540 -depth 8 ${tmp}`, { timeout: 5000 }); } catch(e) { throw e; }
            }   // end if (!IS_WIN)
            const b64 = fs.readFileSync(tmp).toString('base64');
            try { fs.unlinkSync(tmp); } catch(e) {}
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, b64 }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: e.message }));
        }
        return;
    }

    var SLOTS_PATH = path.join(__dirname, 'window-slots.json');
    // GET /window-slots — 读取持久化的 3D 信息仓库槽位结构 (4面×9)
    if (req.method === 'GET' && req.url === '/window-slots') {
        let saved = null;
        try { saved = JSON.parse(fs.readFileSync(SLOTS_PATH, 'utf8')); } catch(e) { saved = null; }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, saved: saved || {} }));
        return;
    }
    // POST /window-slots — 保存槽位结构 {faces:{U:[9],D:[9],F:[9],B:[9]}}
    if (req.method === 'POST' && req.url === '/window-slots') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                const faces = data && data.faces;
                if (!faces) { res.writeHead(400, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'}); res.end(JSON.stringify({ error: 'Need faces' })); return; }
                fs.writeFileSync(SLOTS_PATH, JSON.stringify({ faces: faces, savedAt: Date.now() }, null, 2));
                res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
                res.end(JSON.stringify({ ok: true, saved: Date.now() }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
                res.end(JSON.stringify({ error: 'Write failed: ' + e.message }));
            }
        });
        return;
    }

    // ════════════════════════════════════════════════════════════
    // 递归 CUBE 快捷键树端点 (体→面→块)
    // ════════════════════════════════════════════════════════════
    // GET /cube-tree — 返回整棵树 + 当前导航快照
    if (req.method === 'GET' && req.url === '/cube-tree') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({
            ok: true,
            tree: cubeNavigator ? cubeNavigator.serialize() : (cubeTreeRoot ? CubeNavigator.serialize(cubeTreeRoot) : null),
            nav: cubeNavigator ? cubeNavigator.snapshot() : null,
        }));
        return;
    }


    function buildVocabRows() {
        const FACE_MOVES = ['U',"U'",'D',"D'",'F',"F'",'B',"B'",'R',"R'",'L',"L'"];
        const OPPOSITE = { U:'D', D:'U', F:'B', B:'F' };
        const VP = [];
        for (const src of FACE_MOVES) for (const cur of FACE_MOVES) {
            const sb = src.replace("'", ''), cb = cur.replace("'", '');
            if (sb === 'R' || sb === 'L') { if (sb === cb && src !== cur) VP.push([src, cur]); }
            else if (sb === cb || OPPOSITE[sb] === cb) VP.push([src, cur]);
        }
        const HID = new Set(['U U', "U' U'", 'F F', "F' F'", 'B B', "B' B'", 'D D', "D' D'"]);
        return VP.filter(function (p) { return !HID.has(p[0] + ' ' + p[1]); })
            .map(function (p) { return { key: (p[0] + ' ' + p[1]).toUpperCase().replace(/\s+/g, ''), label: p[0] + ' ' + p[1], slots: new Array(9).fill('') }; });
    }

    // ── 极简 .xlsx 写入器 (无第三方依赖): 构建最小 ZIP[XML] 结构 ──
    function writeVocabXlsx(rows) {
        const zlib = require('zlib');
        const crc32b = (buf) => {
            let c, table = crc32b.table;
            if (!table) { table = crc32b.table = new Int32Array(256); for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c; } }
            let crc = -1; for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xFF];
            return (crc ^ -1) >>> 0;
        };
        const xesc = (sv) => String(sv).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '>');
        // sheet1: A列=手势组, B-J=槽位
        let sh = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
        sh += '<row r="1">';
        sh += '<c r="A1" t="inlineStr"><is><t>\\u624B\\u52BF\\u7EC4</t></is></c>';
        for (let i = 1; i <= 9; i++) sh += '<c r="' + String.fromCharCode(65 + i) + '1" t="inlineStr"><is><t>' + xesc('\u69FD' + i) + '</t></is></c>';
        sh += '</row>';
        let rn = 1;
        rows.forEach(function (r) {
            rn += 1;
            sh += '<row r="' + rn + '">';
            sh += '<c r="A' + rn + '" t="inlineStr"><is><t>' + xesc(r.label) + '</t></is></c>';
            r.slots.forEach(function (w, ci) {
                if (w) sh += '<c r="' + String.fromCharCode(66 + ci) + rn + '" t="inlineStr"><is><t>' + xesc(w) + '</t></is></c>';
            });
            sh += '</row>';

        });
        sh += '</sheetData></worksheet>';
        const files = [
            ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
            ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
            ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="vocab" sheetId="1" r:id="rId1"/></sheets></workbook>'],
            ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
            ['xl/worksheets/sheet1.xml', sh]
        ];
        // 构建 ZIP (store 不压缩, 简单可靠)
        const chunks = []; const central = []; let offset = 0;
        for (const [name, content] of files) {
            const data = Buffer.from(content, 'utf8');
            const nb = Buffer.from(name, 'utf8');
            const crc = crc32b(data);
            const lh = Buffer.alloc(30);
            lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8);
            lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12); lh.writeUInt32LE(crc, 14);
            lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26); lh.writeUInt16LE(0, 28);
            chunks.push(lh, nb, data);
            const cd = Buffer.alloc(46);
            cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0, 8); cd.writeUInt16LE(0, 10);
            cd.writeUInt16LE(0, 12); cd.writeUInt16LE(0, 14); cd.writeUInt32LE(crc, 16);
            cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nb.length, 28);
            cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32); cd.writeUInt16LE(0, 34); cd.writeUInt16LE(0, 36); cd.writeUInt32LE(offset, 42);
            central.push(Buffer.concat([cd, nb]));
            offset += 30 + nb.length + data.length;
        }
        const cdBuf = Buffer.concat(central);
        const eocd = Buffer.alloc(22);
        eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
        eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10);
        eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
        const zip = Buffer.concat([...chunks, cdBuf, eocd]);
        atomicWrite(path.join(__dirname, 'vocab-table.xlsx'), zip);
    }

    // GET /vocab-table — 读 Excel 词汇表: 第1行=列头(横坐标/面), 第1列=行头(纵坐标/块), 交叉格=词汇
    if (req.method === 'GET' && req.url === '/vocab-table') {
        let table = null, src = '';
        try {
            const xp = path.join(__dirname, 'vocab-table.xlsx');
            const cp = path.join(__dirname, 'vocab-table.csv');
            if (fs.existsSync(xp)) { table = parseXlsx(fs.readFileSync(xp)); src = 'vocab-table.xlsx'; }
            else if (fs.existsSync(cp)) { table = parseCsv(fs.readFileSync(cp, 'utf8')); src = 'vocab-table.csv'; }
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: false, error: '词汇表解析失败: ' + e.message }));
            return;
        }
        if (!table) {
            res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: false, error: '未找到词汇表: 请把 vocab-table.xlsx 放在程序目录 (第1行=面列头, 第1列=块行号, 交叉格=词汇)' }));
            return;
        }
        // 槽组格式: A列=手势组(如 F U'), B~J列=槽位1-9词汇; 动作行: A=组名#动作, B~J=对应动作
        // 📊 按使用频率排序: 高频词排前面 (展平重排后回填网格, 频率相同保持原序)
        const allCells = [];
        let seq0 = 0;
        const groupsPre = [];
        table.slice(1).forEach(function (r) {
            if ((r[0] || '') === '') return;
            const lbl = String(r[0]).trim();
            if (lbl.endsWith('#动作')) {
                if (groupsPre.length) {
                    const acts = [];
                    for (let i = 1; i <= 9; i++) acts.push(r[i] || '');
                    groupsPre[groupsPre.length - 1].actions = acts;
                }
                return;
            }
            if (lbl === '手势组') return;   // 跳过表头行
            const slots = [];
            for (let i = 1; i <= 9; i++) slots.push(r[i] || '');
            groupsPre.push({ key: lbl.toUpperCase().replace(/\s+/g, ''), label: lbl, slots: slots });
        });
        const cells2 = [];
        groupsPre.forEach(function (g, gi) {
            g.slots.forEach(function (w, si) {
                if (w) cells2.push({ word: w, gi: gi, si: si, seq: seq0++, use: vocabUsage[w] || 0 });
            });
        });
        const used2 = cells2.filter(function (c) { return c.use > 0; }).sort(function (a, b) { return b.use - a.use || a.seq - b.seq; });
        const unused2 = cells2.filter(function (c) { return !(c.use > 0); });
        const sorted2 = used2.concat(unused2).map(function (c) { return { word: c.word, gi: c.gi, si: c.si }; });
        groupsPre.forEach(function (g) { g.slots = new Array(9).fill(''); });
        sorted2.forEach(function (c, idx) {
            const gi = Math.floor(idx / 9), si = idx % 9;
            if (gi < groupsPre.length) groupsPre[gi].slots[si] = c.word;
        });
        const groups = [];
        groupsPre.forEach(function (g) {
            groups.push({ key: g.key, label: g.label, slots: g.slots });
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, src: src, cols: ['1','2','3','4','5','6','7','8','9'], groups: groups }));
        return;
    }

    // GET /explode-active — 查询当前爆炸图状态 (手机/新页面拉取对齐)
    if (req.method === 'GET' && req.url === '/explode-active') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, explodeMode: explodeMode }));
        return;
    }

    // POST /explode-active — 页面上报爆炸图状态 (页面自行判断, 服务端镜像)
    if (req.method === 'POST' && req.url === '/explode-active') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            try { const d = JSON.parse(body || '{}'); explodeMode = !!d.on; } catch (e) {}
            console.log('[EXPLODE] 页面上报 →', explodeMode);
            if (!explodeMode) { vtFrozen = false; vtSeq = []; }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, explodeMode: explodeMode }));
        });
        return;
    }

    // POST /screenshot-claim — 截图认领: 第一个认领的标签页 win=true, 其余 false
    if (req.method === 'POST' && req.url === '/screenshot-claim') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            let win = false;
            try {
                const d = JSON.parse(body || '{}');
                if (d.shotId && shotClaims[d.shotId] === false) { shotClaims[d.shotId] = true; win = true; }
            } catch (e) {}
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, win: win }));
        });
        return;
    }

    // POST /vt-alive — 词汇表弹窗心跳 (页面每20s续命; 停跳60s服务端自动解冻)
    if (req.method === 'POST' && req.url === '/vt-alive') {
        if (vtFrozen) vtFrozenAt = Date.now();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, frozen: vtFrozen }));
        return;
    }

    // POST /nav-restore — 恢复词汇表打开前的导航状态 (词汇表选择期间的导航变动作废)
    if (req.method === 'POST' && req.url === '/nav-restore') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            vtFrozen = false; vtSeq = [];
            console.log('[VT] restore 调用, vtSavedNav=' + (vtSavedNav ? '有(stack=' + vtSavedNav.stack.length + ')' : '空'));
            if (vtSavedNav) {
                try { cubeNavigator.importNavState(vtSavedNav); console.log('[VT] 恢复完成: face=' + vtSavedNav.stack[vtSavedNav.stack.length-1].face + ' sel=' + vtSavedNav.stack[vtSavedNav.stack.length-1].selected); } catch (e) { console.log('[VT] 恢复失败: ' + e.message); }
                vtSavedNav = null;
            }
            broadcast({ type: 'nav', ev: 'nav-restore', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
        });
        return;
    }

    // POST /cube-tree — 整体替换存储树 (由 UI/迁移调用)
    // 🌳 树缓冲区: 列出可切换的树文件 (=不同缓冲区, 同一套 3D 树风格/交互)
    if (req.method === 'GET' && req.url === '/api/trees') {
        try {
            const files = listTreeBuffers();
            const slots = listBufferSlots();
            const act = files.find(b => b.active) || null;
            const actSlot = slots.find(b => b.active) || slots[0];
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({
                ok: true,
                active: act ? act.id : 'main',
                activeSlot: actSlot ? actSlot.slot : 1,
                files: files,            // 📄 文件列表 (导入/导出来源)
                buffers: files,          // 兼容旧字段
                slots: slots,            // 🧩 缓冲区槽 (LL'+1..9)
                depth: treeSwaps.length
            }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: e.message }));
        }
        return;
    }

    // 🌳 切缓冲区: {id: 'main' | 文件路径}
    if (req.method === 'POST' && req.url === '/api/trees/open') {
        let body = ''; req.on('data', c => body += c);
        req.on('end', () => {
            try {
                const data = JSON.parse(body || '{}');
                // ① {slot:n} = 切到第 n 个缓冲区 (空槽也切 = 空的可编辑视图)
                // ② {id}  = 兼容: 'main' 回主树; 其它文件 → 当作「导入到当前缓冲区」
                let out;
                if (data.slot) {
                    out = switchToSlot(data.slot);
                } else if (!data.id || data.id === 'main') {
                    out = openTreeBuffer('main'); out.slot = 1;
                } else {
                    out = importIntoActiveSlot({ file: data.id });
                }
                out.slots = listBufferSlots();
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify(out));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // 🌳 清空缓冲区槽: {slot:n} → 该槽回到「空缓冲区」(不删文件; 清掉私有缓存与来源指向)
    if (req.method === 'POST' && req.url === '/api/trees/close') {
        let body = ''; req.on('data', c => body += c);
        req.on('end', () => {
            try {
                const data = JSON.parse(body || '{}');
                const n = parseInt(data.slot, 10);
                if (!(n >= 2 && n <= BUFFER_TOTAL)) throw new Error('只能清空槽 2..' + BUFFER_TOTAL + ' (槽1=主树)');
                const wasActive = !!(treeSwaps.length && treeSwaps[treeSwaps.length - 1].slot === n);
                try { fs.unlinkSync(bufferCachePath(n)); } catch (e) {}
                setSlotMeta(n, null);
                forgetSlotNav(n);
                let nav = cubeNavigator ? cubeNavigator.snapshot() : null;
                if (wasActive) { const o = switchToSlot(n); nav = o.nav; }   // 当前槽 → 立刻变成空缓冲区视图
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, slot: n, wasActive: wasActive, slots: listBufferSlots(), nav: nav }));
                console.log('[BUFFER] 🧹 清空槽' + n);
            } catch (e) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // 📍 当前 DSH 窗口会话上报/读取 — 插件 client 切会话时 POST `{sessionId}` ({} 里传 \'\' 可清空)
    if (req.url && (req.url === '/api/dsh/current' || req.url.indexOf('/api/dsh/current?') === 0) && (req.method === 'POST' || req.method === 'GET')) {
        const jcur = (obj) => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        let bodyC = '';
        req.on('data', c => { bodyC += c; });
        req.on('end', () => {
            try {
                let sid = '';
                let hasField = false;
                try {
                    const d = JSON.parse(bodyC || '{}');
                    if (d && typeof d === 'object') {
                        if (Object.prototype.hasOwnProperty.call(d, 'sessionId')) { sid = String(d.sessionId || ''); hasField = true; }
                        else if (Object.prototype.hasOwnProperty.call(d, 'id')) { sid = String(d.id || ''); hasField = true; }
                    }
                } catch (e) {}
                if (hasField) {
                    if (sid && !/^session-[0-9a-f-]+$/i.test(sid)) { jcur({ ok: false, error: 'bad sessionId' }); return; }
                    dshCurrentSid = sid;
                    dshCurrentTs = sid ? Date.now() : 0;
                }
                jcur({ ok: true, sessionId: dshCurrentSid, ts: dshCurrentTs });
            } catch (e) { jcur({ ok: false, error: e.message }); }
        });
        return;
    }

    // 🌳 导出: 把当前缓冲区 **写回它的来源文件** (不新建文件; 无来源 → 提示先导入/新建)
    if (req.method === 'POST' && req.url === '/api/trees/export') {
        try {
            const out = exportActiveSlot();
            if (out.error) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify(out));
                return;
            }
            out.files = listTreeBuffers();
            out.slots = listBufferSlots();
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify(out));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: e.message }));
        }
        return;
    }

    // 📄 文件列表管理: 新建 / 重命名 / 删除
    if (req.method === 'POST' && (req.url === '/api/files/tree-create' || req.url === '/api/files/tree-rename' || req.url === '/api/files/tree-delete')) {
        let body = ''; req.on('data', c => body += c);
        req.on('end', () => {
            try {
                const data = JSON.parse(body || '{}');
                let out;
                if (req.url === '/api/files/tree-create') out = createTreeFile(data.name);
                else if (req.url === '/api/files/tree-rename') out = renameTreeFile(data.file, data.name);
                else out = deleteTreeFile(data.file);
                out.files = listTreeBuffers();
                out.slots = listBufferSlots();
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify(out));
            } catch (e) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // 🌳 关闭缓冲区槽: {slot:n} → 腾空该槽 (当前在该槽则回主树)
    if (req.method === 'POST' && req.url === '/api/trees/close') {
        let body = ''; req.on('data', c => body += c);
        req.on('end', () => {
            try {
                const data = JSON.parse(body || '{}');
                const n = parseInt(data.slot, 10);
                if (!(n >= 2 && n <= BUFFER_TOTAL)) throw new Error('只能关闭槽 2..' + BUFFER_TOTAL + ' (槽1=主树)');
                const wasActive = listBufferSlots().some(s => s.slot === n && s.active);
                const okClose = clearBufferSlot(n);
                let nav = cubeNavigator ? cubeNavigator.snapshot() : null;
                if (wasActive) { const o = openTreeBuffer('main'); nav = o.nav; }
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: okClose, slot: n, wasActive: wasActive, active: wasActive ? 'main' : undefined, slots: listBufferSlots(), nav: nav }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // 🌳 导出: 把当前缓冲区存成 exports/ 下的新文件 (立刻出现在左下角文件列表里)
    if (req.method === 'POST' && req.url === '/api/trees/export') {
        try {
            const t = cubeNavigator.serialize();
            const ed = path.join(__dirname, 'exports');
            if (!fs.existsSync(ed)) fs.mkdirSync(ed, { recursive: true });
            const base = String((t.meta && t.meta.label) || (treeSwaps.length ? path.basename(__newTreeFile || 'buffer') : 'cube-tree')).replace(/[\/\\:*?"<>|\s]+/g, '_').slice(0, 24) || 'tree';
            const d = new Date(); const p2 = n => String(n).padStart(2, '0');
            const stamp = '' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
            const fname = base + '-' + stamp + '.json';
            const rel = 'exports/' + fname;
            atomicWrite(path.join(ed, fname), JSON.stringify({ label: (t.meta && t.meta.label) || base, tree: t, ts: Date.now() }, null, 2));
            const blocks = countTreeBlocks(t);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, file: rel, name: fname, blocks: blocks }));
            console.log('[BUFFER] 📤 导出 → ' + rel + ' (' + blocks + ' 块)');
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: e.message }));
        }
        return;
    }

    // 🌳 导入: 把文件 / 上传的树 **复制进当前缓冲区** (不与文件绑定, 同一文件可被多个缓冲区加载)
    if (req.method === 'POST' && req.url === '/api/trees/import') {
        let body = ''; req.on('data', c => body += c);
        req.on('end', () => {
            try {
                const data = JSON.parse(body || '{}');
                const out = importIntoActiveSlot({ file: data.file || data.id || null, tree: data.tree || null });
                out.slots = listBufferSlots();
                out.files = listTreeBuffers();
                try { broadcast({ type: 'cube-tree-refresh' }); } catch (e3) {}   // 让已打开的页面立即重拉树/重绘
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify(out));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // 🌳 导出: 把当前缓冲区存成 exports/ 下的新文件 (立刻出现在左下角文件列表里)
    if (req.method === 'POST' && req.url === '/api/trees/export') {
        try {
            const t = cubeNavigator.serialize();
            const ed = path.join(__dirname, 'exports');
            if (!fs.existsSync(ed)) fs.mkdirSync(ed, { recursive: true });
            const base = String((t.meta && t.meta.label) || (treeSwaps.length ? path.basename(__newTreeFile || 'buffer') : 'cube-tree')).replace(/[\/\\:*?"<>|\s]+/g, '_').slice(0, 24) || 'tree';
            const d = new Date(); const p2 = n => String(n).padStart(2, '0');
            const stamp = '' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
            const fname = base + '-' + stamp + '.json';
            const rel = 'exports/' + fname;
            atomicWrite(path.join(ed, fname), JSON.stringify({ label: (t.meta && t.meta.label) || base, tree: t, ts: Date.now() }, null, 2));
            const blocks = countTreeBlocks(t);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, file: rel, name: fname, blocks: blocks }));
            console.log('[BUFFER] 📤 导出 → ' + rel + ' (' + blocks + ' 块)');
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: e.message }));
        }
        return;
    }

    // 🌳 导入: 覆盖【当前缓冲区】(主树 / 当前挂载的树文件)
    if (req.method === 'POST' && req.url === '/api/trees/import') {
        let body = ''; req.on('data', c => body += c);
        req.on('end', () => {
            try {
                const data = JSON.parse(body || '{}');
                const t = CubeNavigator.deserialize((data && data.tree) || {});
                let target = 'cube-tree.json';
                if (treeSwaps.length) {
                    // 覆盖当前挂载的树: 换根 + 回写源文件
                    cubeNavigator.importNavState({ root: t, stack: [{ node: t, face: 'U', selected: 1 }], rootSel: 1 });
                    if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
                    const _tag2 = (treeSwaps[treeSwaps.length - 1].kind === 'buffer') ? ('buf:' + require('path').basename(__newTreeFile || 'buffer')) : 'vocab';
                    if (cubeNavigator.setTreeTag) cubeNavigator.setTreeTag(_tag2);
                    __newTreeRoot = t;                        // saveCubeTree 的归属校验靠这个
                    treeSwaps[treeSwaps.length - 1].saved = cubeNavigator.exportNavState();
                    saveCubeTree();
                    target = __newTreeFile || 'new-3d-tree.json';
                } else {
                    cubeTreeRoot = t;
                    cubeNavigator = CubeNavigator.createNavigator(cubeTreeRoot);
                    if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
                    saveCubeTree();
                }
                const nav = cubeNavigator.snapshot();
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                let _slotNo = 1;
                try { _slotNo = treeSwaps.length ? ensureBufferSlot(__newTreeFile || CUBE_TREE_PATH) : 1; } catch (e) {}
                res.end(JSON.stringify({ ok: true, target: target, slot: _slotNo, slots: listBufferSlots(), blocks: countTreeBlocks(cubeNavigator.serialize()), nav: nav }));
                broadcast({ type: 'nav', ev: 'tree-import', tree: cubeNavigator.serialize(), nav: nav, file: target });
                broadcast({ type: 'cube-tree-refresh' });
                console.log('[BUFFER] 📥 已导入到 ' + target + ' (' + countTreeBlocks(cubeNavigator.serialize()) + ' 块)');
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // POST /cube-tree — 导入/替换主树 (旧接口, 保留兼容)
    if (req.method === 'POST' && req.url === '/cube-tree') {
        // 防污染: 绑定树挂载期间禁止上传/保存 (避免把绑定树存成 3D 文件)
        if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'bind') {
            res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: '绑定树挂载中, 请先退出绑定模式再上传' }));
            return;
        }
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                const t = CubeNavigator.deserialize((data && data.tree) || {});
                cubeTreeRoot = t;
                cubeNavigator = CubeNavigator.createNavigator(cubeTreeRoot);
                // 关键: 重建后必须重设超时, 否则 partialMs 回落 0 → 每个原子都当半截超时清空,
                // token 永远凑不成 face/block → 3D 无反应。
                if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
                saveCubeTree();
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, nav: cubeNavigator.snapshot() }));
                broadcast({ type: 'cube-tree', nav: cubeNavigator.snapshot() });
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // GET /node — 按路径读单个节点并展开其子体 (供 MCP/Agent/调试)
    // path: 每个段 = {面}{块}，如 U1 或 /U1/F5；用 / ` , > + 空白 分隔；空 = 根。
    // depth: 递归下钻子体层数(默认1)。format: json|plain。
    if (req.method === 'GET' && req.url.startsWith('/node')) {
        try {
            const U = new URL(req.url, 'http://x');
            const pStr = (U.searchParams.get('path') || '').replace(/^\/|\/$/g, '');
            const depth = Math.max(1, Math.min(64, parseInt(U.searchParams.get('depth') || '1', 10) || 1));
            const fmt = (U.searchParams.get('format') || 'json').toLowerCase();
            const segs = (pStr ? pStr.split(/[\/\s,>+]+/) : [])
              .map(function(ch){ var m=/^([UDFBRL])([1-9])$/.exec(ch.trim()); return m?{face:m[1],block:parseInt(m[2],10)}:null; })
              .filter(Boolean);
            function resolveFrom(root, seg) {
                // 从一个 container 下钻目标块的子体容器(如有) / 命中目标 slot
                var arr = (root && root.faces && root.faces[seg.face]) || [];
                var slot = arr[seg.block - 1] || null;
                return slot;
            }
            function collect(container, d) {
                var out = [];
                var faces = (container && container.faces) || {};
                ['U','D','F','B','R','L'].forEach(function(f){
                    (faces[f]||[]).forEach(function(s,idx){
                        if(!s) return;
                        if(s.type==='empty'||(!s.label&&!s.action&&!s.sub)) return;
                        var o = { face:f, block:idx+1, type:(s.sub?'folder':(s.type||'action')), label:s.label||'', action:(s.action!==undefined&&s.action!==s.label)?s.action:'' };
                        if(s.sub && d>1) o.children = collect(s.sub, d-1);
                        out.push(o);
                    });
                });
                return out;
            }
            function metaOf(node){ return node&&node.meta||{}; }
            // —— 简洁：沿 path 下钻到块停留，返回其所在容器的非空块列表(可聚焦一块) ——
            let container = cubeTreeRoot;
            let targetKey = null;
            let activeLabel = (cubeTreeRoot && cubeTreeRoot.meta && cubeTreeRoot.meta.label) || '仓库';
            const pathWalked = [];
            let originKey=null;
            for (let si=0; si<segs.length; si++){
                const seg=segs[si];
                const arr=(container&&container.faces&&container.faces[seg.face])||[];
                const slot=arr[seg.block-1]||null;
                if(!slot || slot.type==='empty') throw new Error('块不存在/为空: '+seg.face+seg.block);
                pathWalked.push({face:seg.face, block:seg.block});
                const segLabel = (slot.label!==undefined&&slot.label!=='')?slot.label:(seg.face+seg.block);
                if(si===segs.length-1){
                    originKey={face:seg.face, block:seg.block}; activeLabel=segLabel;
                    if(slot.sub){ container = slot.sub; /* 下钻 → targetKey=null, 列其子体 */ }
                    else { targetKey={face:seg.face, block:seg.block}; /* 叶子块 → targetKey 列它自己 */ }
                    break;
                }
                if(!slot.sub){ originKey={face:seg.face, block:seg.block}; targetKey={face:seg.face, block:seg.block}; activeLabel=segLabel; break; }
                container = slot.sub;
                activeLabel = segLabel;
            }
            // —— 构造返回: 下钻到的容器则列其全部子体块; 若停在叶子块, 则只列该块 ——
            function slotDesc(f, b, s){ return { face:f, block:b, label:s.label||'', action:(s.action!==undefined&&s.action!=='')?s.action:'', hasSub:!!s.sub, type:s.type||(s.sub?'folder':'action') }; }
            let blocks=[];
            if (targetKey) {
                // 叶子块: 位置在“当前容器”内找该块
                const arr0=(container.faces&&container.faces[targetKey.face])||[];
                const slot0=arr0[targetKey.block-1]||null;
                if (slot0) blocks=[ slotDesc(targetKey.face, targetKey.block, slot0) ];
            } else {
                const faces=(container&&container.faces)||{};
                ['U','D','F','B','R','L'].forEach(function(f){(faces[f]||[]).forEach(function(s,idx){ if(!s) return; if(s.type==='empty'||(!s.label&&!s.action&&!s.sub)) return; blocks.push(slotDesc(f,idx+1,s)); });});
            }
            const payload={ ok:true, path:pathWalked, label:activeLabel, focus:originKey||null, containerLabel:(container&&container.meta&&container.meta.label)||'', kind:(container&&container.meta&&container.meta.kind)||'folder', blocks:blocks };
            if(fmt==='plain'){
                res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Access-Control-Allow-Origin':'*'});
                const rows = blocks.map(function(b){ return (b.face+b.block)+'  '+(b.label||'')+(b.action?(' :: '+b.action):'')+(b.hasSub?'  ↳':''); });
                res.end('# '+(activeLabel||'根')+'\n'+(rows.length?rows.join('\n'):'(空)'));
                return;
            }
            res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
            res.end(JSON.stringify(payload));
        } catch(e){ res.writeHead(500, {'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'}); res.end(JSON.stringify({error:e.message})); }
        return;
    }

    // POST /cube-tree/save — 把当前导航器根持久化到 cube-tree.json
    if (req.method === 'POST' && req.url === '/cube-tree/save') {
        const ok = saveCubeTree();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok, path: CUBE_TREE_PATH }));
        return;
    }

    // ── dsh (DeepSeek Harness) 后端: 会话扫描 + 每会话独立 API (ask/summary/export) ──
    // ⚡ _dshCache 已上移到模块级 __dshMetaCache (原来每次请求新建 → 缓存永远失效)
    const DSH_PROVIDER = {              // 与 dsh harness 同源模型 (settings.yaml: zaicodingplan)
        baseURL: 'https://open.bigmodel.cn/api/coding/paas/v4',
        model: 'glm-5.3-flash',
        credFile: () => path.join(platform.homeDir(), '.dsh', '.credentials.yaml'),
        keyName: 'ZAICODINGPLAN_API_KEY'
    };
    function dshApiKey() {
        try {
            const txt = fs.readFileSync(DSH_PROVIDER.credFile(), 'utf8');
            const m = txt.match(new RegExp(DSH_PROVIDER.keyName + '\\s*[:=]\\s*["\']?([A-Za-z0-9._-]+)'));
            return m ? m[1] : '';
        } catch (e) { return ''; }
    }
    // DSH 会话文件: 文件名随版本变化 (session.v4.jsonl.zstd / session.jsonl.zstd …)
    function dshFindSessionZstd(dir) {
        try {
            const fs2 = fs.readdirSync(dir);
            for (const f of fs2) if (/^session(\.v\d+)?\.jsonl\.zstd$/i.test(f)) return path.join(dir, f);
            for (const f of fs2) if (/\.jsonl\.zstd$/i.test(f)) return path.join(dir, f);
        } catch (e) {}
        return null;
    }
    // 读 zstd 会话文件: 文件是多帧 zstd 串联 (每次追加一帧)。Node 自带 zlib.zstdDecompressSync (Node>=23.8)
    // 时逐帧解压; 没有就退回 zstd 命令。返回 utf8 字符串 (最多 maxBytes)。
    function dshZstdRead(file, maxBytes) {
        const zlib = require('zlib');
        maxBytes = maxBytes || (8 * 1024 * 1024);
        if (typeof zlib.zstdDecompressSync === 'function') {
            try {
                const sz = fs.statSync(file).size;
                const n = Math.min(sz, maxBytes);
                const fd = fs.openSync(file, 'r');
                const buf = Buffer.alloc(n);
                try { fs.readSync(fd, buf, 0, n, 0); } finally { fs.closeSync(fd); }
                const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
                const out = [];
                let pos = 0, total = 0, frames = 0;
                while (pos < n && total < maxBytes && frames < 2000) {
                    const i = buf.indexOf(MAGIC, pos);
                    if (i < 0) break;
                    pos = i + 4;
                    try {
                        const b = zlib.zstdDecompressSync(buf.slice(i, n));
                        out.push(b); total += b.length; frames++;
                    } catch (e) {}
                }
                if (out.length) {
                    let s = Buffer.concat(out).toString('utf8');
                    if (s.length > maxBytes) s = s.slice(0, maxBytes);
                    return s;
                }
            } catch (e) {}
        }
        return require('child_process').execSync(
            'zstd -dc ' + JSON.stringify(file) + ' 2>/dev/null | head -c ' + maxBytes,
            { timeout: 20000, maxBuffer: Math.min(maxBytes * 2, 128 * 1024 * 1024) }).toString('utf8');
    }
    function dshSessionMeta(zstdFile, mtimeMs) {
        // ⚡ 键用 zstd 文件自身 mtime+size (会话目录 mtime 在文件追加时不变 → 旧键永不更新)
        let _fst = null;
        try { _fst = fs.statSync(zstdFile); } catch (e) {}
        const ck = zstdFile + '@' + (_fst ? (Math.round(_fst.mtimeMs) + ':' + _fst.size) : String(mtimeMs || 0));
        if (__dshMetaCache.has(ck)) return __dshMetaCache.get(ck);
        let title = '', cwd = '';
        try {
            const out = dshZstdRead(zstdFile, 1024 * 1024);   // 前 1MB 足够拿 title / cwd / 首条消息
            const lines = out.split('\n');
            for (const line of lines) {
                if (line.indexOf('"cwd"') >= 0 && !cwd) {
                    try { const o = JSON.parse(line); if (o.cwd) cwd = String(o.cwd); } catch (e) {}
                }
                if (line.indexOf('"session/title"') >= 0) {
                    try { const o = JSON.parse(line); if (o.data && o.data.title) title = String(o.data.title); } catch (e) {}
                }
                if (!title && line.indexOf('"user/message"') >= 0) {
                    try {
                        const o = JSON.parse(line);
                        for (const c of (o.data && o.data.content) || []) {
                            if (c && c.type === 'text' && c.text) { title = String(c.text).replace(/\s+/g, ' ').trim().slice(0, 24); break; }
                        }
                    } catch (e) {}
                }
            }
        } catch (e) {}
        const meta = { title, cwd };
        __dshMetaCache.set(ck, meta);
        if (__dshMetaCache.size > 800) { try { __dshMetaCache.delete(__dshMetaCache.keys().next().value); } catch (e) {} }
        return meta;
    }
    // ── dsh web 真会话集成: POST /api/<method> (typert RPC, 本机回环免信任门槛) ──
    const DSH_WEB = { port: 8790, child: null, candidates: [3080, 8790] };   // 3080 = dsh web 默认端口
    function dshWebUp(port) {
        const p = port || DSH_WEB.port;
        return new Promise((resolve) => {
            const req = require('http').get({ host: '127.0.0.1', port: p, path: '/', timeout: 1200 }, res => { res.resume(); resolve(res.statusCode === 200); });
            req.on('error', () => resolve(false));
            req.on('timeout', () => { req.destroy(); resolve(false); });
        });
    }
    // dsh 网页基地址 (供跳转/展示): 优先配置, 否则用当前探测到的端口
    function dshWebBase(port) { return 'http://127.0.0.1:' + (port || DSH_WEB.port) + '/'; }
    // 探测端口: config.dshWebUrl / agentPackage.endpoint 的端口 → 3080 → 8790
    function dshWebCandidates() {
        const out = [];
        const push = (p) => { p = parseInt(p, 10); if (p > 0 && out.indexOf(p) < 0) out.push(p); };
        try { if (CONFIG && CONFIG.dshWebUrl) push(new URL(CONFIG.dshWebUrl).port); } catch (e) {}
        try { if (CONFIG && CONFIG.agentPackage && CONFIG.agentPackage.endpoint) push(new URL(CONFIG.agentPackage.endpoint).port); } catch (e) {}
        (DSH_WEB.candidates || []).forEach(push);
        push(DSH_WEB.port);
        return out;
    }
    async function dshEnsureWeb() {
        // 候选端口优先 (config.dshWebUrl → 3080 → 历史端口), 取第一个活着的
        for (const p of dshWebCandidates()) {
            if (await dshWebUp(p)) {
                if (p !== DSH_WEB.port) { console.log('[DSH-WEB] 使用端口 ' + p); DSH_WEB.port = p; }
                return true;
            }
        }
        try {
            if (!DSH_WEB.child) {
                DSH_WEB.child = require('child_process').spawn('dsh', ['web', '--port', String(DSH_WEB.port)],
                    { detached: true, stdio: 'ignore', env: process.env });
                DSH_WEB.child.unref();
                console.log('[DSH-WEB] 已启动 dsh web --port ' + DSH_WEB.port);
            }
            for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 1000)); if (await dshWebUp()) return true; }
        } catch (e) { console.log('[DSH-WEB] 启动失败 ' + e.message); }
        return await dshWebUp();
    }
    function dshRpc(method, payload, timeoutMs) {
        return new Promise((resolve, reject) => {
            const body = JSON.stringify({ type: 'client-request', rpcId: require('crypto').randomUUID(), method, payload });
            const req = require('http').request({ host: '127.0.0.1', port: DSH_WEB.port, path: '/api/' + method, method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }, timeout: timeoutMs || 15000 }, res => {
                let b = ''; res.on('data', c => b += c);
                res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(new Error('bad rpc json')); } });
            });
            req.on('error', reject); req.on('timeout', () => { req.destroy(); reject(new Error('rpc timeout')); });
            req.write(body); req.end();
        });
    }
    function dshHistoryInfo(h) {
        const evs = (h.result && h.result.value && h.result.value.events) || [];
        const msgs = [];
        let maxSeq = 0;
        for (const e of evs) {
            const ev = (e && e.event) || {};
            const seq = ev.seq || 0;
            if (seq > maxSeq) maxSeq = seq;
            if (ev.type === 'assistant/message' && ev.data && ev.data.message && ev.data.message.role === 'assistant') {
                let t = '';
                for (const c of ev.data.message.content || []) if (c && c.type === 'text' && c.text) t += (t ? '\n' : '') + c.text;
                if (t) msgs.push({ role: 'assistant', text: t, seq });
            } else if (ev.type === 'user/message' && ev.data && ev.data.role === 'user') {
                let t = '';
                for (const c of ev.data.content || []) if (c && c.type === 'text' && c.text) t += (t ? '\n' : '') + c.text;
                if (t) msgs.push({ role: 'user', text: t, seq });
            }
        }
        return { maxSeq, msgs };
    }
    async function dshLastAssistant(sid) {
        const h = await dshRpc('session.history', { sessionId: sid, maxMessages: 6 }, 20000);
        const info = dshHistoryInfo(h);
        const a = info.msgs.filter(m => m.role === 'assistant');
        return { text: a.length ? a[a.length - 1].text : '', maxSeq: info.maxSeq };
    }
    async function dshSessionAsk(sid, prompt, timeoutMs) {
        if (!await dshEnsureWeb()) throw new Error('dsh web 不可用 (端口 ' + DSH_WEB.port + ')');
        let watermark = 0;
        try { watermark = (await dshLastAssistant(sid)).maxSeq; } catch (e) {}
        const r = await dshRpc('session.prompt', { sessionId: sid, mode: 'queue', content: [{ type: 'text', text: prompt }], clientTimeZone: 'Asia/Shanghai' }, 30000);
        if (r.error || !(r.result && r.result.value && r.result.value.accepted)) throw new Error('dsh 拒绝: ' + JSON.stringify(r).slice(0, 120));
        const deadline = Date.now() + (timeoutMs || 180000);
        while (Date.now() < deadline) {
            await new Promise(r2 => setTimeout(r2, 2500));
            try {
                const info = dshHistoryInfo(await dshRpc('session.history', { sessionId: sid, maxMessages: 20 }, 20000));
                const hit = info.msgs.filter(m => m.role === 'assistant' && m.seq > watermark).pop();
                if (hit) return hit.text;
            } catch (e) {}
        }
        throw new Error('等待回答超时');
    }

    // ══════════════════════════════════════════════════════════
    // 📦 信息包 (Info Package): 当前选中块 + 全部嵌套子体 → 发送给 Agent
    //    手势: LL + 数字9 (L'L + UD)     默认端点: http://127.0.0.1:8790/ (dsh web)
    // ══════════════════════════════════════════════════════════
    const AGENT_PKG_DEFAULTS = {
        endpoint: 'http://127.0.0.1:8790/',
        mode: 'dsh',            // dsh = 发到 dsh 会话 (原生, 能取回答); http = 直接 POST 到 endpoint
        session: '',            // dsh 会话标题/ID 片段; 留空 = 自动找/建「🧊 魔方信息包」专用会话
        reuse: true,            // 命中会话时复用 (false = 每次都新建)
        timeoutMs: 180000,      // 等待 Agent 回答超时
        saveLocal: true,        // 同时留档到 exports/packages/
        maxDepth: 12,           // 递归深度上限 (防环)
        maxBlocks: 2000,        // 块数上限 (防失控)
        includeJson: false,     // 是否附 JSON 明细 (默认不附, 只发 块内容+动作)
        jumpOnSend: true,       // 投递到会话后自动把网页切到该会话
        prompt: "这是我在 3D 魔方键盘中选中的方块及其全部子体（信息包），请把它当作任务清单：按每块的「内容(标签)」和「动作(action=)」自顶向下逐块理解并【执行】。动作约定：纯文本=作为指令执行/输入；/api/...=本机接口(前缀 http://localhost:8765)；!名称=Shell 脚本；#sound:xx=播放音效；#image:xx=展示图片；#goto:路径=魔方内跳转。缩进表示子体（子任务）。全部执行完后，逐块简短汇报结果。"
    };
    const PKG_SESSION_TITLE = '🧊 魔方信息包';

    function agentPkgConfig() {
        let c = {};
        try { c = (CONFIG && CONFIG.agentPackage) || {}; } catch (e) {}
        return Object.assign({}, AGENT_PKG_DEFAULTS, c);
    }
    function setAgentPkgConfig(patch) {
        const next = Object.assign({}, agentPkgConfig(), patch || {});
        try { CONFIG.agentPackage = next; } catch (e) {}
        try { atomicWrite(configLoader.CONFIG_PATH, JSON.stringify(CONFIG, null, 2), 'utf8'); } catch (e) {}
        return next;
    }

    // 递归收集: 选中块 + 其全部子体 → 扁平行 (depth/path 相对选中块)
    function collectPkgBlocks(slot, relPath, depth, out, maxDepth, maxBlocks) {
        if (!slot || out.length >= (maxBlocks || 2000)) return;
        const sub = slot.sub;
        const row = {
            path: relPath, depth: depth,
            label: slot.label || '', kind: slot.type || (sub ? 'folder' : 'action'),
            action: slot.action || '', sound: slot.sound || '', image: slot.image || '',
            link: slot.link || '', attrs: slot.attrs || null, hasSub: !!sub, kids: 0
        };
        out.push(row);
        if (!sub || depth >= maxDepth) return;
        for (const fk of ['U', 'D', 'F', 'B', 'R', 'L']) {
            const arr = (sub.faces && sub.faces[fk]) || [];
            for (let i = 0; i < arr.length; i++) {
                const c = arr[i];
                if (!c) continue;
                const isEmpty = !c.label && !c.action && !c.sub && !c.sound && !c.image && !c.link;
                if (isEmpty) continue;
                row.kids++;
                collectPkgBlocks(c, relPath + '>' + fk + (i + 1), depth + 1, out, maxDepth, maxBlocks);
            }
        }
    }

    // 构建信息包 (纯数据, 不发送)
    function buildInfoPackage(opt) {
        opt = opt || {};
        const cfg = agentPkgConfig();
        const st = (cubeNavigator && cubeNavigator.exportNavState) ? cubeNavigator.exportNavState() : null;
        if (!st) throw new Error('导航器未就绪');
        let anc, face, block, slot;
        if (opt.path && opt.path.length) {
            // 按绝对路径取块 (信息包标记用)
            anc = opt.path.map(x => ({ face: x.face, block: x.block }));
            face = anc[anc.length - 1].face;
            block = anc[anc.length - 1].block;
            slot = (cubeNavigator.getSlot ? cubeNavigator.getSlot(anc) : null);
            if (!slot) throw new Error('标记的方块已不存在: ' + anc.map(x => x.face + x.block).join(' > '));
        } else {
            const stack = st.stack || [];
            const top = stack[stack.length - 1] || { node: st.root, face: 'U', selected: st.rootSel || 1 };
            const node = top.node || st.root;
            face = opt.face || top.face || 'U';
            block = opt.block || top.selected || 1;
            slot = ((node.faces || {})[face] || [])[block - 1] || null;
            if (!slot) throw new Error('当前选中块不存在 (' + face + block + ')');
            anc = (cubeNavigator.getPath ? cubeNavigator.getPath() : []).map(x => ({ face: x.face, block: x.block }));
            anc.push({ face: face, block: block });
        }
        const pathStr = anc.map(x => x.face + x.block).join(' > ');

        const blocks = [];
        collectPkgBlocks(slot, face + block, 0, blocks, cfg.maxDepth, cfg.maxBlocks);

        const treeTag = (function () { try { return uiMode === 'vocab' ? 'vocab' : (uiMode === 'file' ? 'file' : 'main'); } catch (e) { return 'main'; } })();
        const treeLabel = treeTag === 'vocab' ? '词汇树(临时)' : (treeTag === 'file' ? '文件树(临时)' : '3D树');
        const rootLabel = ((st.root && st.root.meta && st.root.meta.label) || 'os');

        const pkg = {
            type: 'cube-info-package', version: 1,
            ts: Date.now(), tsText: new Date().toLocaleString('zh-CN'),
            source: {
                tree: treeTag, treeLabel: treeLabel, rootLabel: rootLabel,
                face: face, block: block, path: anc, pathStr: pathStr,
                label: slot.label || '', kind: slot.type || (slot.sub ? 'folder' : 'action'),
                action: slot.action || '', sound: slot.sound || '', image: slot.image || '', link: slot.link || ''
            },
            stats: { total: blocks.length, subs: blocks.filter(b => b.hasSub).length, maxDepth: blocks.reduce((m, b) => Math.max(m, b.depth), 0) },
            blocks: blocks,
            agent: { mode: cfg.mode, endpoint: cfg.endpoint, session: cfg.session || '', prompt: cfg.prompt }
        };
        pkg.markdown = pkgToMarkdown(pkg, cfg);
        return pkg;
    }

    function pkgToMarkdown(pkg, cfg) {
        cfg = cfg || agentPkgConfig();
        const L = [];
        const sc = pkg.source;
        L.push('# 📦 魔方信息包');
        L.push('');
        L.push('| 项 | 值 |');
        L.push('|---|---|');
        L.push('| 来源树 | ' + sc.treeLabel + ' · 根 `' + sc.rootLabel + '` |');
        L.push('| 位置 | `' + sc.pathStr + '` (面 ' + sc.face + ' · 第 ' + sc.block + ' 块) |');
        L.push('| 方块 | **' + (sc.label || '(空)') + '** · 类型 `' + sc.kind + '` |');
        if (sc.action) L.push('| 动作 | `' + sc.action + '` |');
        L.push('| 规模 | ' + pkg.stats.total + ' 块 (含子体 ' + pkg.stats.subs + ' 个, 最深 ' + pkg.stats.maxDepth + ' 层) |');
        L.push('| 时间 | ' + pkg.tsText + ' |');
        L.push('');
        L.push('## 结构');
        L.push('');
        L.push('```');
        for (const b of pkg.blocks) {
            // 只提取 块内容(标签) + 动作 — 音效/图片/链接本来就编码在 action 里 (#sound:/#image:/#goto:)
            const ind = b.depth === 0 ? '' : new Array(b.depth).join('  ') + '└ ';
            L.push(ind + (b.label || '(空)') + ' [' + b.kind + ']' + (b.action ? '  action=' + b.action : '') + (b.depth === 0 ? '   ← 当前块' : ''));
        }
        L.push('```');
        // 默认不附 JSON 明细 (只要 块内容+动作; agentPackage.includeJson=true 可显式打开)
        if (cfg.includeJson === true) {
            L.push('');
            L.push('## 明细 (JSON)');
            L.push('');
            L.push('```json');
            L.push(JSON.stringify({ source: pkg.source, stats: pkg.stats, blocks: pkg.blocks }, null, 2));
            L.push('```');
        }
        return L.join('\n');
    }

    // 在 dsh 里找会话 (按标题/ID 片段)
    async function dshFindSessionByTitle(q) {
        const r = await dshRpc('session.list', {}, 20000);
        const items = (((r || {}).result || {}).value || {}).items || [];
        const want = String(q || '').trim().toLowerCase();
        if (!want) return null;
        const hit = items.find(x => String(x.sessionId || '').toLowerCase().includes(want))
            || items.find(x => String((((x.projections || {}).values || {}).title) || '').toLowerCase().includes(want));
        if (!hit) return null;
        return { sessionId: hit.sessionId, title: (((hit.projections || {}).values || {}).title) || hit.sessionId };
    }
    // 找/建专用会话
    async function dshResolveSession(cfg) {
        const found = await dshFindSessionByTitle(cfg.session || PKG_SESSION_TITLE);
        if (found && cfg.reuse) return found;
        const c = await dshRpc('session.create', {}, 20000);
        const sid = (((c || {}).result || {}).value || {}).sessionId;
        if (!sid) throw new Error('无法创建 dsh 会话');
        const title = cfg.session || PKG_SESSION_TITLE;
        try { await dshRpc('session.rename', { sessionId: sid, title: title }, 15000); } catch (e) {}
        return { sessionId: sid, title: title };
    }

    // 发送信息包 (返回 { mode, endpoint, saved, session } ; dsh 模式后台等回答)
    async function deliverInfoPackage(pkg, opt) {
        opt = opt || {};
        try { await dshEnsureWeb(); } catch (e) {}   // 端口自适应 (3080/8790)
        const cfg = agentPkgConfig();
        const mode = opt.mode || cfg.mode;
        const endpoint = opt.endpoint || cfg.endpoint;
        const out = { mode: mode, endpoint: endpoint, saved: null, session: null, bytes: Buffer.byteLength(pkg.markdown, 'utf8') };
        // 本地留档
        if (cfg.saveLocal) {
            try {
                const dir = path.join(__dirname, 'exports', 'packages');
                if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
                const base = 'pkg-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '-' + pkg.source.face + pkg.source.block;
                fs.writeFileSync(path.join(dir, base + '.json'), JSON.stringify(pkg, null, 2), 'utf8');
                fs.writeFileSync(path.join(dir, base + '.md'), pkg.markdown, 'utf8');
                out.saved = 'exports/packages/' + base;
            } catch (e) { console.log('[PKG] 留档失败 ' + e.message); }
        }
        if (mode === 'http') {
            // 直接 POST 到任意 Agent 端点
            const payload = JSON.stringify(pkg);
            const r = await new Promise((resolve, reject) => {
                let u; try { u = new URL(endpoint); } catch (e) { return reject(new Error('端点非法: ' + endpoint)); }
                const req2 = require('http').request({ host: u.hostname, port: u.port || 80, path: (u.pathname || '/') + (u.search || ''), method: 'POST',
                    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload), 'X-Cube-Package': '1' }, timeout: 60000 },
                    res2 => { let b = ''; res2.on('data', c => b += c); res2.on('end', () => resolve({ code: res2.statusCode, body: b.slice(0, 2000) })); });
                req2.on('error', reject); req2.on('timeout', () => { req2.destroy(); reject(new Error('HTTP 超时')); });
                req2.write(payload); req2.end();
            });
            out.http = { code: r.code, body: r.body.slice(0, 400) };
            if (r.code >= 400) throw new Error('端点返回 ' + r.code + ': ' + r.body.slice(0, 120));
            return out;
        }
        // dsh 原生: 指定会话 → 直接用; 否则建/找会话
        const sess = opt.sessionId ? { sessionId: opt.sessionId, title: opt.sessionTitle || opt.sessionId } : await dshResolveSession(cfg);
        out.session = sess;
        const sid = sess.sessionId;
        let watermark = 0;
        try { watermark = (await dshLastAssistant(sid)).maxSeq; } catch (e) {}
        const text = (cfg.prompt ? cfg.prompt + '\n\n---\n\n' : '') + pkg.markdown;
        const pr = await dshRpc('session.prompt', { sessionId: sid, mode: 'queue', content: [{ type: 'text', text: text }], clientTimeZone: 'Asia/Shanghai' }, 40000);
        if ((pr || {}).error || !((pr || {}).result || {}).value || !pr.result.value.accepted) throw new Error('dsh 拒绝: ' + JSON.stringify(pr).slice(0, 140));
        // 后台等回答 → 广播
        if (!opt.noBroadcastSent) broadcast({ type: 'nav', ev: 'pkg-sent', count: pkg.stats.total, size: out.bytes, target: sess.title + ' · ' + endpoint, session: sess, saved: out.saved, path: pkg.source.pathStr, label: pkg.source.label });
        console.log('[PKG] 📦 已发送 ' + pkg.source.pathStr + ' (' + pkg.stats.total + ' 块, ' + out.bytes + 'B) → ' + sess.title);
        (async () => {
            const deadline = Date.now() + (cfg.timeoutMs || 180000);
            while (Date.now() < deadline) {
                await new Promise(r2 => setTimeout(r2, 2500));
                try {
                    const info = dshHistoryInfo(await dshRpc('session.history', { sessionId: sid, maxMessages: 20 }, 20000));
                    const hit = info.msgs.filter(m => m.role === 'assistant' && m.seq > watermark).pop();
                    if (hit) {
                        broadcast({ type: 'nav', ev: 'pkg-answer', sid: sid, title: sess.title, answer: String(hit.text).slice(0, 600) });
                        console.log('[PKG] 🤖 回答 ' + String(hit.text).length + ' 字');
                        return;
                    }
                } catch (e) {}
            }
            broadcast({ type: 'nav', ev: 'pkg-error', error: '等待 Agent 回答超时' });
        })();
        return out;
    }

    // 📦 注入给 navExecuteEmit: 绑定/点击 #package 方块时执行
    __pkgSendHook = function (action, label) {
        const mode = /^#package:/.test(action) ? action.slice(9) : 'send';
        const pkg = buildInfoPackage({});
        console.log('[PKG] (#package) ' + mode + ' ' + pkg.source.pathStr + ' → ' + pkg.stats.total + ' 块' + (label ? ' [' + label + ']' : ''));
        if (mode === 'preview') {
            broadcast({ type: 'nav', ev: 'pkg-sent', preview: true, count: pkg.stats.total, size: Buffer.byteLength(pkg.markdown, 'utf8'), target: '(仅预览, 未发送)', path: pkg.source.pathStr, label: pkg.source.label, markdown: pkg.markdown.slice(0, 6000) });
            return;
        }
        deliverInfoPackage(pkg).catch(e => {
            broadcast({ type: 'nav', ev: 'pkg-error', error: e.message });
            console.log('[PKG] × ' + e.message);
        });
    };

    // 🧩 预置动作: 生成子体写到当前块 (一切皆方块 — 绑到哪, 预置就长在哪)
    __presetHook = function (action, label) {
        const kind = action.slice('/preset/'.length);
        // 🧊/🌳 树预置 = 跳转型方块 (不生成子体): 执行即切缓冲区 (1=主树 2=新3D树缓存)
        if (kind === 'tree') { modeJump(1); return; }
        if (kind === 'newtree') { modeJump(2); return; }
        try {
            const tp = currentTargetPath(null, cubeNavigator.snapshot());
            if (!tp || !tp.length) throw new Error('无目标方块');
            const oldS = cubeNavigator.getSlot(tp) || {};
            const slot = { type: 'folder', label: oldS.label || label || ({ files: '🗂 文件预置', vocab: '📖 词汇预置', caps: '⚡ 能力预置', keys: '⌨ 快捷键预置', cmds: '🔧 命令预置', vars: '🔢 变量预置', tree: '🧊 3D树预置', newtree: '🌳 新3D树预置', rules: '📜 规则预置', fns: 'λ 函数预置' })[kind], action: '/preset/' + kind };
            if (!applyPresetToSlot(slot)) throw new Error('预置为空 (来源无内容)');
            if (oldS.sub) slot.sub = oldS.sub;   // 已有子体不覆盖 (预置生成会在下钻时刷新)
            applyPresetToSlot(slot);
            if (!cubeNavigator.setSlot(tp, slot)) throw new Error('写入失败');
            saveCubeTree();
            broadcast({ type: 'nav', ev: 'preset-mounted', kind: kind, path: tp, nav: cubeNavigator.snapshot() });
            broadcast({ type: 'cube-tree-refresh' });
            console.log('[PRESET] 🧩 ' + kind + ' 预置已生成 → ' + linkPathStr(tp));
        } catch (e) {
            broadcast({ type: 'nav', ev: 'file-error', error: e.message });
            console.log('[PRESET] × ' + e.message);
        }
    };

    // 🤖 pi 挂载块刷新钩子 (模块级 piRun 通过它刷新子树)
    __piTreeRefresh = function () {
        try {
            const ms = findMountSlot('/api/pi');
            if (ms) { applyPiSubtree(ms); saveCubeTree(); broadcast({ type: 'cube-tree-refresh' }); }
        } catch (e) { console.log('[PI] 树刷新 × ' + e.message); }
    };
    // 🧩 文件动作 (任意树内): 挂载可编辑新3D树 / 整个文件挂到目标块 / 删除
    __ftActionHook = function (act) {
        const m = /^__(ftload|ftdel|ftattach)__(.+)$/.exec(act);
        if (!m) return;
        if (m[1] === 'ftattach') {
            try {
                const _top = treeSwaps.length ? treeSwaps[treeSwaps.length - 1] : null;
                const _tp = (_top && _top.targetPath && _top.targetPath.length) ? _top.targetPath : currentTargetPath(null, cubeNavigator.snapshot());
                if (!_tp || !_tp.length) throw new Error('无目标方块 (先在主树定位目标块)');
                const rr = attachCubeFileToSlot(m[2], _tp);
                broadcast({ type: 'nav', ev: 'file-load', file: m[2], label: rr.label, mode: rr.mode, target: rr.target || null, nav: cubeNavigator.snapshot() });
                broadcast({ type: 'cube-tree-refresh' });
            } catch (e) { broadcast({ type: 'nav', ev: 'file-error', error: '整文件挂载 × ' + e.message }); }
            return;
        }
        if (m[1] === 'ftdel') {
            try {
                const rr = doDeleteCubeFile(m[2]);
                broadcast({ type: 'nav', ev: 'file-del', file: m[2], removed: rr.removed, count: rr.count, files: rr.files, nav: cubeNavigator.snapshot() });
            } catch (e) { broadcast({ type: 'nav', ev: 'file-error', error: e.message }); }
            return;
        }
        try {
            const tp = currentTargetPath(null, cubeNavigator.snapshot());
            const rrH = attachCubeFileToSlot(m[2], tp);
            broadcast({ type: 'nav', ev: 'file-load', file: m[2], label: rrH.label, mode: rrH.mode, target: rrH.target || null, nav: cubeNavigator.snapshot() });
            broadcast({ type: 'cube-tree-refresh' });
        } catch (e) {
            broadcast({ type: 'nav', ev: 'file-error', error: e.message });
            console.log('[FT] × ' + e.message);
        }
    };

    // ⌨ 命令回放: __cmd:R R' U' U → 逐原子 POST /nav-move (与物理手势同路径, 含广播/音效/记忆)
    let __cmdReplaying = false;   // 防回环 (回放中再遇 __cmd 不再展开)
    __cmdHook = function (act) {
        if (__cmdReplaying) { console.log('[CMD] × 回放中忽略嵌套 __cmd'); return; }
        const seq = String(act).slice('__cmd:'.length).trim().split(/\s+/).filter(x => x).slice(0, 8);
        if (!seq.length) return;
        console.log('[CMD] ⌨ 回放: ' + seq.join(' '));
        (async () => {
            await new Promise(r => setTimeout(r, 350));   // 等外层 execute 完成收尾
            __cmdReplaying = true;
            try {
                for (const mv of seq) {
                    await new Promise((resolve) => {
                        const body = JSON.stringify({ move: mv });
                        const req2 = require('http').request({ host: '127.0.0.1', port: PORT || 8765, path: '/nav-move', method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
                            res2 => { res2.resume(); resolve(); });
                        req2.on('error', () => resolve());
                        req2.write(body); req2.end();
                    });
                    await new Promise(r => setTimeout(r, 140));
                }
            } finally { setTimeout(() => { __cmdReplaying = false; }, 600); }
        })();
    };

    // 🔢 变量方块: #var:<key> → 求值展示
    __varHook = function (act, label) {
        const key = String(act).slice('#var:'.length).trim();
        const v = evalVar(key);
        if (v === undefined) {
            broadcast({ type: 'nav', ev: 'var-show', key: key, value: '', error: '未知变量: ' + key });
            return;
        }
        broadcast({ type: 'nav', ev: 'var-show', key: key, value: String(v).slice(0, 120), label: label || '' });
        console.log('[VAR] 🔢 ' + key + ' = ' + String(v).slice(0, 60));
    };

    function scanDshSessions() {
        // ⚡ 4s 内复用上次扫描结果 (原来每次请求全量 stat+解压, 阻塞事件循环 ~1s)
        {
            const _nowS = Date.now();
            if (__dshScanCache.folders && (_nowS - __dshScanCache.t) < 4000) return __dshScanCache.folders;
        }
        const sdir = path.join(platform.homeDir(), '.dsh', 'sessions');
        const folders = [];
        if (!fs.existsSync(sdir)) return folders;
        let entries = [];
        try { entries = fs.readdirSync(sdir); } catch (e) { return folders; }
        for (const d of entries) {
            const fp = path.join(sdir, d);
            let st; try { st = fs.statSync(fp); } catch (e) { continue; }
            if (!st.isDirectory()) continue;
            const name = d.replace(/^-+/, '').replace(/-+$/, '');
            const segs = name ? name.split('-').filter(Boolean) : [];
            let disp = '~';
            if (segs.length) {
                const last = segs[segs.length - 1];
                disp = (/^\d/.test(last) && segs.length >= 2) ? segs[segs.length - 2] + '-' + last : last;
            }
            // 目录名是工具生成的 ~XXXX 码点转义 (如 ~4E3B~677F = 主板) → 还原成中文, 真实可读
            disp = disp.replace(/~([0-9A-Fa-f]{4})/g, function (m, h) { return String.fromCharCode(parseInt(h, 16)); });
            const sessions = [];
            let sds = [];
            try { sds = fs.readdirSync(fp); } catch (e) {}
            for (const sd of sds) {
                if (!sd.startsWith('session-')) continue;
                const sp = path.join(fp, sd);
                let smt; try { smt = fs.statSync(sp); } catch (e) { continue; }
                const zf = dshFindSessionZstd(sp);
                // ⚡ 元数据只读缓存 (worker 已顺带提取 title/cwd 回填) — 冷扫不做同步 zstd 解压
                //    (原来这里每会话解压前 1MB: 160 个 ≈ 2-8s 同步阻塞 → LOOP-LAG 元凶)
                let _fst = null;
                try { if (zf) _fst = fs.statSync(zf); } catch (e) {}
                const _ck = zf + '@' + (_fst ? (Math.round(_fst.mtimeMs) + ':' + _fst.size) : Math.round(smt.mtimeMs));
                const _mt = _fst ? _fst.mtimeMs : smt.mtimeMs;   // 最后活动时刻 (目录 mtime 在文件追加时不变, 不能用)
                const meta = zf ? (__dshMetaCache.get(_ck) || { title: '', cwd: '' }) : { title: '', cwd: '' };
                // 🟡🔴 执行状态 (worker 缓存): true=执行中(黄) false=已完成(红) null=未知(尚未算完)
                const dc = __dshCountCache.get(sd);
                const turnOpen = __dshRunning(dc);
                const firstUser = (dc && dc.firstUser) || '';
                const _upd = (dc && dc.v === 2 && (dc.createdAt || dc.lastPromptAt)) ? Math.max(dc.createdAt || 0, dc.lastPromptAt || 0) : _mt;
                let title = meta.title;
                if (!title && firstUser) title = firstUser.slice(0, 24);   // 无标题会话 → 首条用户消息 (比「会话 MM/DD」真实)
                if (!title) title = '会话 ' + new Date(_mt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
                sessions.push({ id: sd, title, created: _mt, updatedAt: _upd, turns: (dc && dc.v === 2) ? (dc.turns || 0) : null, origin: (dc && dc.origin) || '', cwd: meta.cwd, api: '/api/dsh/s/' + sd, turnOpen: turnOpen, firstUser: firstUser, zf: zf, zfKey: _ck });
            }
            sessions.sort((a, b) => b.created - a.created);
            folders.push({ key: d, name: disp, sessions, latest: sessions.length ? sessions[0].created : 0 });
        }
        folders.sort((a, b) => (b.latest || 0) - (a.latest || 0));   // 最近使用的文件夹在前 (原来按名称排, 不反映使用情况)
        __dshScanCache = { t: Date.now(), folders: folders };
        return folders;
    }
    // 挂载: 块 action='/api/dsh' → 子体 = 📁文件夹 → 会话块(action=会话API) → 命令方块(也是API)
    function applyDshSubtree(slot) {
        const folders = scanDshSessions();
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        const mkFaces = () => ({ U: [], D: [], F: [], B: [], R: [], L: [] });
        const sub = { faces: mkFaces() };
        let fi = 0;
        for (const f of folders) {
            const fb = { type: 'folder', label: '📁' + f.name, sub: { faces: mkFaces() } };
            let sfi = 0;
            for (const sess of f.sessions) {
                // 会话块: 自带 API 接口 + 命令方块子体
                const sb = {
                    type: 'folder',
                    label: sess.title,
                    action: sess.api,
                    sub: { faces: mkFaces() }
                };
                // 🟡🔴 圆点 = 真实执行状态 (worker 后台判定, 首次挂载可能还没有 → 算完由回调补上)
                if (sess.turnOpen === true) sb.dot = 'yellow';
                else if (sess.turnOpen === false) sb.dot = 'red';
                try { __dshCountKick(sess.id, sess.zf, sess.zfKey); } catch (e) {}   // 触发后台计算 (算完回调给块上色; 已知 zf 跳过目录扫描)
                // 命令用无 ID 的 /api/dsh/here/<op> → 执行时回溯本会话 → 方块可复制/导出/从文件树载入到任何会话下复用
                fillCmds(sb.sub, [
                    { label: '打开', action: '/api/dsh/here/open' },
                    { label: '📦 信息包', action: '/api/dsh/here/package' }
                ]);
                if (fb.sub.faces[FK[sfi]].length >= 9 && sfi < FK.length - 1) sfi++;
                if (fb.sub.faces[FK[sfi]].length >= 9) break;
                fb.sub.faces[FK[sfi]].push(sb);
            }
            if (sub.faces[FK[fi]].length >= 9 && fi < FK.length - 1) fi++;
            if (sub.faces[FK[fi]].length >= 9) break;
            sub.faces[FK[fi]].push(fb);
        }
        // 🧬 用户块迁移: 旧子体中非系统块 (action 非 /api/dsh|/api/terminal 且非 📁📁 头) → 保留
        //    dsh 活视图每次下钻重新生成 → 用户放的块会被吞 → 这里迁移回来 (与终端树同机制)
        if (slot.sub && slot.sub.faces) {
            const _FK = ['U','D','F','B','R','L'];
            let _fi = 0;
            for (const _fk of _FK) {
                for (const _b of (slot.sub.faces[_fk] || [])) {
                    if (!_b || (!_b.label && !_b.action)) continue;
                    const _a = String(_b.action || '');
                    if (_a.indexOf('/api/dsh') === 0 || _a.indexOf('/api/terminal') === 0) continue;
                    if (/^📁/.test(String(_b.label || ''))) continue;
                    if (/^(🟢|🔴|➕|⏎|🗑|🖥|🗓|🔄)/.test(String(_b.label || ''))) continue;
                    if (/^(🟢|🔴|➕|⏎|🗑|🖥|🗓|🔄)/.test(String(_b.label || ''))) continue;   // 系统状态/命令块不迁移
                    // 用户块 → 填入新子体空位
                    while (_fi <= 5) {
                        const _arr = sub.faces[_FK[_fi]];
                        let _ix = -1;
                        for (let _i = 0; _i < 9; _i++) { if (!_arr[_i] || (!_arr[_i].label && !_arr[_i].action)) { _ix = _i; break; } }
                        if (_ix >= 0) { _arr[_ix] = _b; break; }
                        _fi++;
                    }
                }
            }
        }
        // 原位更新: 导航器可能持有 slot.sub 引用
        if (slot.sub && slot.sub.faces) {
            slot.sub.faces = sub.faces;
        } else {
            slot.sub = sub;
        }
        slot.type = 'folder';
        return folders;
    }
    // ── 浏览器 (CDP): 标签即会话 ──
    const BROWSER_CDP = { port: 9222, child: null,
        get bin() { return platform.chromeBin(); },          // 🪟 Windows: chrome.exe / msedge.exe 自动探测
        get userDir() { return platform.chromeUserDir(); } };
    function cdpUp() {
        return new Promise((resolve) => {
            const req = require('http').get({ host: '127.0.0.1', port: BROWSER_CDP.port, path: '/json/version', timeout: 1500 }, res => { res.resume(); resolve(res.statusCode === 200); });
            req.on('error', () => resolve(false));
            req.on('timeout', () => { req.destroy(); resolve(false); });
        });
    }
    function chromeRunning() {
        if (IS_WIN) {
            // 🪟 Windows: 进程探测 (chrome / msedge)
            return platform.procRunning('chrome') || platform.procRunning('msedge');
        }
        try { return !!shRun('pgrep chrome 2>/dev/null | head -1', 3000).trim(); } catch (e) { return false; }
    }
    async function browserEnsureCdp() {
        if (await cdpUp()) return true;
        try {
            const cp = require('child_process').spawn(BROWSER_CDP.bin, ['--remote-debugging-port=' + BROWSER_CDP.port, '--user-data-dir=' + BROWSER_CDP.userDir, '--no-first-run'], { detached: true, stdio: ['ignore', 'ignore', 'pipe'], env: process.env });
            let errTail = '';
            cp.stderr && cp.stderr.on('data', d => { errTail = (errTail + d).slice(-300); });
            cp.unref();
            console.log('[BROWSER] 拉起谷歌浏览器 (调试模式)…');
            for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 1000)); if (await cdpUp()) return true; }
            if (errTail) console.log('[BROWSER] chrome stderr: ' + errTail);
        } catch (e) { console.log('[BROWSER] 拉起失败 ' + e.message); }
        return await cdpUp();
    }
    // 稳定标签顺序: 首见追加/关闭移除 — chrome /json 顺序动态变化(MRU), 不能直接用作块顺序
    if (!global.__browserTabOrder) global.__browserTabOrder = [];
    function stableOrderTabs(tabs) {
        const g = global.__browserTabOrder;
        for (const t of tabs) if (!g.includes(t.id)) g.push(t.id);
        global.__browserTabOrder = g.filter(id => tabs.some(t => t.id === id));
        const byId = {};
        tabs.forEach(t => { byId[t.id] = t; });
        return global.__browserTabOrder.map(id => byId[id]).filter(Boolean);
    }
    function cdpTabs() {
        return new Promise((resolve, reject) => {
            require('http').get({ host: '127.0.0.1', port: BROWSER_CDP.port, path: '/json', timeout: 3000 }, res => {
                let b = ''; res.on('data', c => b += c);
                res.on('end', () => { try { resolve(JSON.parse(b).filter(t => t.type === 'page')); } catch (e) { reject(e); } });
            }).on('error', reject);
        });
    }
    function cdpCall(wsUrl, method, params, timeoutMs) {
        return new Promise((resolve, reject) => {
            let done = false;
            const WebSocketCtor = require('ws');
            const w = new WebSocketCtor(wsUrl);
            const timer = setTimeout(() => { if (!done) { done = true; try { w.close(); } catch (e) {} reject(new Error('cdp 超时')); } }, timeoutMs || 15000);
            w.on('open', () => w.send(JSON.stringify({ id: 1, method, params: params || {} })));
            w.on('message', (m) => {
                const d = JSON.parse(m);
                if (d.id === 1) { done = true; clearTimeout(timer); try { w.close(); } catch (e) {} resolve(d.result || {}); }
            });
            w.on('error', (e) => { if (!done) { done = true; clearTimeout(timer); reject(e); } });
        });
    }
    // 🧬 通用: 活视图用户块迁移 + 原位更新 (browser/emacs/tui 共用)
    function migrateUserBlocks(slot, sub, excludePrefixes, systemLabelRe) {
        if (slot.sub && slot.sub.faces) {
            const _FK = ['U','D','F','B','R','L'];
            let _fi = 0;
            for (const _fk of _FK) {
                for (const _b of (slot.sub.faces[_fk] || [])) {
                    if (!_b || (!_b.label && !_b.action)) continue;
                    const _a = String(_b.action || '');
                    if (excludePrefixes.some(p => _a.indexOf(p) === 0)) continue;
                    // ⚠️ 系统状态/命令块 (🟢已连接/➕新建/标签列表…) 也不迁移 —
                    //    否则每次重建都会把旧的复制一遍 (browser 曾堆 7 个"已连接")
                    if (systemLabelRe && systemLabelRe.test(String(_b.label || ''))) continue;
                    while (_fi <= 5) {
                        const _arr = sub.faces[_FK[_fi]];
                        let _ix = -1;
                        for (let _i = 0; _i < 9; _i++) { if (!_arr[_i] || (!_arr[_i].label && !_arr[_i].action)) { _ix = _i; break; } }
                        if (_ix >= 0) { _arr[_ix] = _b; break; }
                        _fi++;
                    }
                }
            }
        }
        if (slot.sub && slot.sub.faces) {
            slot.sub.faces = sub.faces;
        } else {
            slot.sub = sub;
        }
        slot.type = 'folder';
    }

    function applyBrowserSubtree(slot) {
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        const mkFaces = () => ({ U: [], D: [], F: [], B: [], R: [], L: [] });
        const sub = { faces: mkFaces() };
        migrateUserBlocks(slot, sub, ['/api/browser', '/api/terminal'], /^(🟢|🔴|⚪|🌐|标签列表|🔄|⚙️)/);
        if (!require('fs').existsSync(BROWSER_CDP.bin)) { sub.faces.U.push({ type: 'action', label: '🔴 未找到 chrome' }); return '未找到chrome'; }
        let cdp = false;
        try { cdp = /"Browser"/.test(shRun('curl -s --max-time 1 http://127.0.0.1:9222/json/version', 3000)); } catch (e) {}
        if (cdp) sub.faces.U.push({ type: 'action', label: '🟢 谷歌浏览器(调试)已连接' });
        else if (chromeRunning()) sub.faces.U.push({ type: 'action', label: '⚪ 调试浏览器未运行' });
        else sub.faces.U.push({ type: 'action', label: '⚪ 调试浏览器未运行' });
        if (!cdp) sub.faces.U.push({ type: 'action', label: '⚙️启动/重启浏览器', action: '/api/browser/restart-debug' });
        sub.faces.U.push({ type: 'action', label: '🌐 开网址', action: '/api/browser/open' });
        sub.faces.U.push({ type: 'action', label: '标签列表', action: '/api/browser/tabs' });
        sub.faces.U.push({ type: 'action', label: '🔄刷新标签', action: '/api/browser/refresh' });
        return 'browser 就绪';
    }
    // 挂载后异步填标签 (标签列表可能变化, 每次刷新重建)
    async function applyBrowserTabs(slot) {
        let tabs = [];
        try { if (await browserEnsureCdp()) tabs = stableOrderTabs(await cdpTabs()); } catch (e) {}
        return applyBrowserTabsRaw(slot, tabs);
    }
    async function applyBrowserTabsRaw(slot, tabs) {
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        const sub = slot.sub || { faces: { U: [], D: [], F: [], B: [], R: [], L: [] } };
        // 先清除旧标签块 (action 以 /api/browser/t/ 开头), 保留 开网址/刷新 等命令块
        // ⚠️ filter 会压紧数组 → 必须补回 9 槽 (否则 serialize 出稀疏树 → 客户端渲染崩溃)
        for (const fk of FK) {
            const kept = (sub.faces[fk] || []).filter(sl => !sl || String(sl.action || '').indexOf('/api/browser/t/') !== 0);
            while (kept.length < 9) kept.push({ type: 'empty', label: '' });
            sub.faces[fk] = kept.slice(0, 9);
        }
        let fi = 0;   // 标签块从 U 面继续 (前面已有 开网址/标签列表/刷新, 下钻即见)
        // ⚠️ 必须按【空槽】判断是否满 — 上面补过 9 槽, 用 length>=9 会误判"全满"→ 标签全被跳过
        const freeIdx = (arr) => arr.findIndex(x => !x || (!x.label && !x.action && !x.sub && x.type !== 'folder'));
        for (const t of tabs) {
            const api = '/api/browser/t/' + t.id;   // 标签块自身保留 ID (它是标签的身份, here 解析靠它)
            const tb = { type: 'folder', label: '🌐' + String(t.title || t.url).slice(0, 22), action: api, sub: { faces: { U: [], D: [], F: [], B: [], R: [], L: [] } } };
            // 📍 命令用无 ID 的 /api/browser/here/<op> → 执行时回溯本标签 → 方块可复制/搬运到任何标签下复用
            fillCmds(tb.sub, [{ label: '打开', action: '/api/browser/here/activate' }, { label: '刷新', action: '/api/browser/here/reload' },
             { label: '截屏', action: '/api/browser/here/screenshot' }, { label: '关闭', action: '/api/browser/here/close' }]);
            let ix = -1;
            while (fi < FK.length && (ix = freeIdx(sub.faces[FK[fi]])) < 0) fi++;
            if (fi >= FK.length) break;
            sub.faces[FK[fi]][ix] = tb;
        }
        return { cdp: true, tabs: tabs.length };
    }

    // ── 终端 (tmux 会话即终端会话) ──
    function applyTerminalSubtree(slot) {
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        const mkFaces = () => ({ U: [], D: [], F: [], B: [], R: [], L: [] });
        const sessions = tmuxSessions();
        const _oldSub = slot.sub;
        // 🔁 去重: 清掉旧子体里的浏览器系统块 (状态/命令), 只留用户块给迁移
        if (_oldSub && _oldSub.faces) {
            for (const fk of ['U','D','F','B','R','L']) {
                _oldSub.faces[fk] = (_oldSub.faces[fk] || []).filter(b => !b || !/^(🟢|🔴|⚪|🌐|标签列表|🔄|⚙️)/.test(String(b.label || '')));
            }
        }
        const sub = { faces: mkFaces() };
        sub.faces.U.push({ type: 'action', label: sessions.length ? ('🟢 tmux (' + sessions.length + '会话)') : '🔴 tmux 无会话' });
        sub.faces.U.push({ type: 'action', label: '➕ 新建会话', action: '/api/terminal/new' });     // 弹输入框起名(可空)
        sub.faces.U.push({ type: 'action', label: '⏎ 回车', action: '/api/terminal/enter' });       // Enter→最近活动面板
        sub.faces.U.push({ type: 'action', label: '🗑 删除会话', action: '/api/terminal/kill' });     // 弹窗输入会话名
        let fi = 0;   // 会话块从 U 面继续 (下钻即见)
        for (const name of sessions) {
            const api = '/api/terminal/s/' + encodeURIComponent(name);
            const sb = { type: 'folder', label: '🖥' + name, action: api, sub: { faces: mkFaces() } };
            sb.sub.faces.U.push({ type: 'action', label: '🔄刷新窗口', action: '/api/terminal/refresh' });
            sb.sub.faces.U.push({ type: 'action', label: '➕ 新建窗口', action: api + '/w-new' });   // 弹输入框: 标记方块名/时间ID
            // tmux 窗口 = 终端的"标签", 每个窗口一个块 (切换/读屏/发键)
            try {
                const wins = shRun("tmux list-windows -t " + shq(name) + " -F '#I|#W'", 4000).split('\n').filter(Boolean);
                for (const wl of wins) {
                    const [wi, wn] = wl.split('|');
                    const wapi = api + '/w/' + encodeURIComponent(wi);
                    const wb = { type: 'folder', label: '🗓' + wi + ':' + wn, action: wapi, sub: { faces: mkFaces() } };
                    fillCmds(wb.sub, [{ label: '切换', action: wapi + '/switch' }, { label: '读屏', action: wapi + '/screen' },
                     { label: '发键', action: wapi + '/keys' }]);
                    sb.sub.faces.U.push(wb);
                }
            } catch (e) {}
            fillCmds(sb.sub, [{ label: '⤴ 切换到此会话', action: '/api/terminal/switch?' + encodeURIComponent(name) },
             { label: '运行命令', action: api + '/run' }, { label: '读屏', action: api + '/screen' },
             { label: '发键', action: api + '/keys' }]);
            if (sub.faces[FK[fi]].length >= 9 && fi < FK.length - 1) fi++;
            if (sub.faces[FK[fi]].length >= 9) break;
            sub.faces[FK[fi]].push(sb);
        }
        // 🧬 用户块迁移: 旧子体中非系统块 (action 非 /api/terminal 且非 🟢🔴 状态块)
        //    重新生成时保留 — 退出再进终端方块, 自己加的块不再消失
        if (_oldSub && _oldSub.faces) {
            let _fi = 0;
            for (const _fk of FK) {
                for (const _b of (_oldSub.faces[_fk] || [])) {
                    if (!_b || (!_b.label && !_b.action)) continue;
                    const _a = String(_b.action || '');
                    if (_a.indexOf('/api/terminal') === 0) continue;           // 系统块: 会话/窗口/命令以新生成为准
                    if (/^[\u{1F7E2}\u{1F534}]/u.test(String(_b.label || ''))) continue;  // 🟢🔴 状态块
                    while (_fi <= 5) {                                          // 填入新子体空位
                        const _arr = sub.faces[FK[_fi]];
                        let _ix = -1;
                        for (let _i = 0; _i < 9; _i++) { if (!_arr[_i] || (!_arr[_i].label && !_arr[_i].action)) { _ix = _i; break; } }
                        if (_ix >= 0) { _arr[_ix] = _b; break; }
                        _fi++;
                    }
                }
            }
        }
        // 原位更新: 用户可能正下钻在终端树里, 导航器栈持有 sub 的旧引用 —
        // 整体替换会让导航器继续用旧结构 (方块前移了但子体不更新) → 只换 faces/meta
        if (slot.sub && slot.sub.faces) {
            slot.sub.faces = sub.faces;
            slot.sub.meta = sub.meta || slot.sub.meta;
        } else {
            slot.sub = sub;
        }
        slot.type = 'folder';
        return sessions.length ? ('tmux ' + sessions.length + ' 会话') : 'tmux 无会话';
    }

    // ── 通用探测器: emacs / tui(tmux) → 子树构建 (同 dsh 模式) ──
    function isLocalReq(req) {
        const a = (req.socket && req.socket.remoteAddress) || '';
        return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
    }
    function shq(v) { return "'" + String(v).replace(/'/g, "'\\''") + "'"; }
    function shRun(cmd, timeoutMs) {
        return require('child_process').execSync(cmd, { timeout: timeoutMs || 8000, maxBuffer: 4 * 1024 * 1024 }).toString('utf8');
    }
    // ⚡ 异步版 (永不阻塞事件循环 — 周期轮询必须用它; Windows 下 tmux 每次调用 ~200-400ms,
    //    execSync 会卡住事件循环 → /nav-move 手势 token 被超时清除 → 光圈标记不动/错位 ✗)
    function shRunAsync(cmd, timeoutMs) {
        return new Promise((resolve) => {
            try {
                require('child_process').exec(cmd, { timeout: timeoutMs || 8000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
                    (err, stdout) => resolve(err ? null : String(stdout || '')));
            } catch (e) { resolve(null); }
        });
    }
    async function tmuxSessionsAsync() {
        const out = await shRunAsync("tmux ls -F '#S' 2>/dev/null", 4000);
        if (out === null) return [];
        return out.split('\n').map(x => x.trim()).filter(Boolean);
    }
    // 🔌 emacs 集成总开关 (config.emacsEnabled=true 才启用; 默认禁用 — daemon 易卡死拖垮服务)
    function emacsEnabled() { try { return CONFIG && CONFIG.emacsEnabled === true; } catch (e) { return false; } }
    // ⚡ emacs 存活探测: 用【非阻塞 socket 连接】代替 execSync('emacsclient') 
    //    (socket 文件可能是陈旧的 → emacsclient 会永久挂起, execSync 把事件循环堵死)
    function emacsServerSock() {
        if (IS_WIN) return platform.emacsServerCandidates();   // 🪟 Windows: %TEMP%\emacs\server 等
        const cands = [];
        try { cands.push(require('path').join(process.env.XDG_RUNTIME_DIR || ('/run/user/' + (process.getuid ? process.getuid() : 1000)), 'emacs', 'server')); } catch (e) {}
        cands.push('/tmp/emacs' + (process.getuid ? process.getuid() : 1000) + '/server');
        cands.push('/tmp/emacs0/server');
        for (const p of cands) { try { if (require('fs').existsSync(p)) return p; } catch (e) {} }
        return null;
    }
    function emacsProbe() {
        return new Promise((resolve) => {
            if (!emacsEnabled()) { _emacsAliveCache = { ts: Date.now(), ok: false }; resolve(false); return; }
            const sock = emacsServerSock();
            if (!sock) { _emacsAliveCache = { ts: Date.now(), ok: false }; resolve(false); return; }
            let done = false;
            const fin = (ok) => { if (done) return; done = true; _emacsAliveCache = { ts: Date.now(), ok: ok }; resolve(ok); };
            try {
                const c = require('net').connect(sock);
                c.on('connect', () => { try { c.destroy(); } catch (e) {} fin(true); });
                c.on('error', () => { try { c.destroy(); } catch (e) {} fin(false); });
                setTimeout(() => { try { c.destroy(); } catch (e) {} fin(false); }, 400);
            } catch (e) { fin(false); }
        });
    }
    // 同步版: 只返回缓存值 (永不阻塞); 缓存 5 秒有效
    function emacsAlive() {
        if (!emacsEnabled()) return false;
        return _emacsAliveCache.ok;
    }
    function emacsEval(elisp, timeoutMs) {
        return shRun('emacsclient -e ' + shq(elisp), timeoutMs || 10000).trim();
    }
    // ⚡ 异步版: spawn + 超时 SIGKILL — 永不阻塞事件循环 (emacs daemon 卡死时 execSync 会堵满 5s)
    // ⚡ 异步求值: spawn + 超时 SIGKILL — 永不阻塞事件循环
    //   返回 {out} | {busy:true}(单飞冲突, 非错误) | {timeout:true}(无响应)
    function emacsEvalAsync(elisp, timeoutMs) {
        return new Promise((resolve) => {
            if (_emacsBusy) { resolve({ busy: true }); return; }   // 上次还没回 → 本轮跳过 (不算失败)
            _emacsBusy = true;
            let out = '', done = false;
            const fin = (v) => { if (done) return; done = true; _emacsBusy = false; resolve(v); };
            let cp;
            try { cp = require('child_process').spawn('emacsclient', ['-e', String(elisp)], { stdio: ['ignore', 'pipe', 'ignore'], env: process.env }); }
            catch (e) { fin({ timeout: true }); return; }
            cp.stdout.on('data', d => { out += d.toString(); });
            const to = setTimeout(() => { try { cp.kill('SIGKILL'); } catch (e) {} fin({ timeout: true }); }, timeoutMs || 3000);
            cp.on('error', () => { clearTimeout(to); fin({ timeout: true }); });   // ENOENT/EPIPE 也归为无响应
            cp.on('close', (code) => { clearTimeout(to); if (code !== 0) { fin({ timeout: true }); return; } fin({ out: out.trim() }); });
        });
    }
    function extractStrings(elispOut) {
        const out = [];
        const re = /"((?:[^"\\]|\\.)*)"/g;
        let m; while ((m = re.exec(elispOut))) out.push(m[1].replace(/\\n/g, ' ').slice(0, 60));
        return out;
    }

    // ════════ 🖥 emacs 集成核心 (对标 browser/terminal; 铁律: 绝不同步等待 emacs) ════════
    //   历史事故: emacsclient -e 同步调用 → daemon 弹 modal 永不返回 → 事件循环卡死
    //             整个服务(含浏览器/终端)一起挂掉
    //   对策: 探测=socket(400ms) · 求值=spawn+超时SIGKILL · 单飞 · 熔断 · 总开关
    const EMACS_TIMEOUT = 1500;
    function emacsCircuitOpen() { return Date.now() < __emacsDeadUntil; }
    function emacsMarkFail(why) {
        __emacsFails++;
        if (__emacsFails >= 3 && !emacsCircuitOpen()) {
            __emacsDeadUntil = Date.now() + 60000;
            console.log('[EMACS] ⛔ 熔断 60s (连续失败 ' + __emacsFails + ' 次): ' + why);
            broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'circuit', answer: '⛔ emacs 无响应, 熔断 60s — 可点「启动 daemon」' });
        }
    }
    function emacsMarkOk() { __emacsFails = 0; __emacsDeadUntil = 0; }
    async function emacsEvalSafe(elisp, timeoutMs) {
        if (!emacsEnabled()) return { error: 'emacs 集成已禁用 (点「▶ 启用 emacs 集成」方块)' };
        if (emacsCircuitOpen()) return { error: 'emacs 熔断中 (连续无响应), 请启动 daemon' };
        const r = await emacsEvalAsync(elisp, timeoutMs || EMACS_TIMEOUT);
        if (r && r.busy) return { busy: true };                  // 单飞冲突 → 调用方本轮跳过, 不计失败
        if (!r || r.timeout) { emacsMarkFail('eval 超时/无响应'); return { error: 'emacs 无响应 (超时 ' + (timeoutMs || EMACS_TIMEOUT) + 'ms)' }; }
        emacsMarkOk();
        return { out: r.out };
    }
    async function emacsStatus(force) {
        const now = Date.now();
        if (!force && now - __emacsCache.ts < 3000) return __emacsCache;
        const alive = await emacsProbe();
        __emacsCache.alive = alive; __emacsCache.ts = now;
        _emacsAliveCache = { ts: now, ok: alive };      // 与旧缓存打通 (GET /api/emacs 的 alive)
        if (alive) {
            const r = await emacsEvalSafe('(list emacs-version (buffer-name))', 2000);
            if (r.out) { const ss = extractStrings(r.out); __emacsCache.version = (ss[0] || '').replace(/^GNU Emacs\s*/i, ''); __emacsCache.cur = ss[1] || ''; __emacsCache.err = ''; }
            else if (!r.busy) __emacsCache.err = r.error || '';
        } else { __emacsCache.version = ''; __emacsCache.cur = ''; }
        return __emacsCache;
    }
    async function emacsBuffers() {
        // 🚫 过滤 dired (目录) 缓冲区 — 用户明确不要"一堆目录方块"
        const EL = '(let (r) (dolist (b (buffer-list)) (unless (with-current-buffer b (derived-mode-p (quote dired-mode))) (push (concat (buffer-name b) (if (buffer-modified-p b) " *" "")) r))) (nreverse r))';
        const r = await emacsEvalSafe(EL, 2500);
        if (r.busy) return { busy: true };              // 本轮跳过, 不改状态
        if (r.error) { __emacsCache.err = r.error; return { error: r.error }; }
        __emacsCache.buffers = extractStrings(r.out);
        __emacsCache.err = '';
        return { list: __emacsCache.buffers };
    }
    // 📑 书签列表 (非交互, 安全)
    async function emacsBookmarks() {
        const r = await emacsEvalSafe('(progn (require (quote bookmark)) (bookmark-all-names))', 2000);
        if (r.busy) return { busy: true };
        if (r.error) return { error: r.error };
        __emacsCache.bookmarks = extractStrings(r.out);
        return { list: __emacsCache.bookmarks };
    }
    // ✅ 校验 M-x 命令是否真实存在 (commandp) — 保证"与 Emacs 完全一致", 不存在的自动不显示
    async function emacsCheckCommands(names) {
        const EL = '(mapcar (lambda (n) (if (commandp (intern n)) 1 0)) (quote (' + names.join(' ') + ')))';
        const r = await emacsEvalSafe(EL, 2500);
        if (r.busy) return { busy: true };
        if (r.error) return { error: r.error };
        const flags = String(r.out || '').split(/[^01]+/).filter(x => x === '0' || x === '1').map(x => x === '1');
        return { flags: flags };
    }
    // ══════════════════════════════════════════════════════════════════════
    // 🎯 Emacs 功能表 (功能型, 不是按键清单)
    //   每个格子 = 一件"要达成的事"; run 里是达成它需要的一串按键/命令。
    //   全部走 tmux 里那个 emacs pane → 用户看得见、走的是真实实例。
    //   step 语法:  key:<tmux键>  |  mx:<M-x 命令名>  |  text:<原样文字>
    // ══════════════════════════════════════════════════════════════════════
    // ⚠ 只放用户点名要的格子, 不自造
    const EMACS_FUNCS = [
        ['U', 'Emacs / dsh', [
            ['dsh-emacs',     '🖥 打开 dsh-emacs',      ['mx:dsh-emacs']],
            ['dsh-send',      '📨 发送消息 C-c C-c',    ['key:C-c C-c']],
            ['dsh-up',        '⬆ 上移',                ['key:Up']],
            ['dsh-down',      '⬇ 下移',                ['key:Down']],
            ['dsh-new',       '🆕 新会话 (c)',          ['mx:dsh-emacs-list-sessions-display', 'wait:1500', 'key:c']],
            ['switch-window', '🔁 切换窗口',            ['mx:other-window']],
            ['voice',         '🎤 语音启停 C-A-N',      ['x:ctrl+alt+n']],
            ['ret',           '⏎ 回车',                ['key:Enter']],
            ['clear-input',   '🧹 清空输入 C-a C-k',    ['key:C-a C-k']]
        ]],
        ['F', '翻页', [
            ['page-up',       '⬆ 上翻页',              ['hex:1b 5b 35 7e']],   // ESC[5~ = <prior>
            ['page-down',     '⬇ 下翻页',              ['hex:1b 5b 36 7e']],   // ESC[6~ = <next>
            // 终端里的 Emacs 改不了字号 (font 由终端决定), 所以放大/缩小走终端自己的缩放快捷键
            // tmux 里的文字没有自己的字号 (由终端字体决定), 所以放大/缩小 = 改终端字体大小,
            // 窗口几何不变 (按用户要求: 只放大文字, 不动窗口)
            ['zoom-in',       '🔍 放大',                ['sh:$HOME/bin/term-font-zoom.sh 1']],
            ['zoom-out',      '🔎 缩小',                ['sh:$HOME/bin/term-font-zoom.sh -1']]
        ]],
        ['B', '窗口/缓冲', [
            ['only-this',     '🧹 只留当前窗口',        ['mx:delete-other-windows']],
            ['prev-buffer',   '⏮ 上一个缓冲 C-c t p',   ['key:C-c', 'text:t', 'text:p']],
            ['next-buffer',   '⏭ 下一个缓冲 C-c t n',   ['key:C-c', 'text:t', 'text:n']]
        ]],
        ['D', 'Emacs 开关', [
            ['restart-emacs', '🔄 重启 Emacs',          ['el:(let ((confirm-kill-processes nil) (confirm-kill-emacs nil)) (save-buffers-kill-emacs t t))']],
            ['kill-emacs',    '⛔ 关闭 Emacs',          ['el:(let ((confirm-kill-processes nil) (confirm-kill-emacs nil)) (save-buffers-kill-emacs t))']]
        ]]
    ];

    // 跑一串"达成某事"的按键 (tmux 真实按键, 分步留间隔防串位)
    function emacsRunSteps(steps) {
        const pane = tmuxEmacsPane();
        if (!pane) return { error: '未找到 tmux 里的 emacs pane — 需要在 tmux 里跑 emacs -nw' };
        let delay = 0;
        for (const raw of steps) {
            const s = String(raw || '');
            const i = s.indexOf(':');
            const kind = i > 0 ? s.slice(0, i) : '';
            const val = i > 0 ? s.slice(i + 1) : s;
            if (kind === 'key') {
                setTimeout(() => { try { tmuxKeys(pane, val); } catch (e) {} }, delay);
                delay += 120;
            } else if (kind === 'mx') {
                setTimeout(() => { try { tmuxKeys(pane, 'M-x'); } catch (e) {} }, delay);
                setTimeout(() => { try { tmuxKeys(pane, val, true); } catch (e) {} }, delay + 220);
                setTimeout(() => { try { tmuxKeys(pane, 'Enter'); } catch (e) {} }, delay + 460);
                delay += 620;
            } else if (kind === 'text') {
                setTimeout(() => { try { tmuxKeys(pane, val, true); } catch (e) {} }, delay);
                delay += 140;
            } else if (kind === 'x') {           // 系统级按键 (xdotool) —— 等同于人手按一下全局热键
                setTimeout(() => {
                    try {
                        require('child_process').execSync('xdotool key --clearmodifiers ' + val,
                            { timeout: 4000, env: Object.assign({}, process.env, { DISPLAY: process.env.DISPLAY || ':1' }) });
                        console.log('[XKEY] ' + val);
                    } catch (e) { console.log('[XKEY] × ' + val + ': ' + e.message); }
                }, delay);
                delay += 200;
            } else if (kind === 'sh') {           // 跑本地脚本 (args 用空格分隔)
                setTimeout(() => {
                    try {
                        require('child_process').execSync(val, { timeout: 6000, env: process.env });
                        console.log('[SH] ' + val);
                    } catch (e) { console.log('[SH] × ' + val + ': ' + e.message); }
                }, delay);
                delay += 250;
            } else if (kind === 'hex') {          // 直接发原始字节 (如 PageUp/PageDown 的终端序列)
                setTimeout(() => {
                    try { require('child_process').execSync('tmux send-keys -t ' + shq(pane) + ' -H ' + String(val).trim(), { timeout: 4000 }); }
                    catch (e) { console.log('[HEX] × ' + e.message); }
                }, delay);
                delay += 150;
            } else if (kind === 'wait') {        // 纯等待 (给异步命令留时间)
                delay += parseInt(val, 10) || 1000;
            } else if (kind === 'el') {          // 在 pane 那个 emacs 里跑一段 elisp (eval-expression)
                setTimeout(() => { try { tmuxKeys(pane, 'C-g'); } catch (e) {} }, delay);
                setTimeout(() => { try { tmuxKeys(pane, 'M-x'); } catch (e) {} }, delay + 160);
                setTimeout(() => { try { tmuxKeys(pane, 'eval-expression', true); } catch (e) {} }, delay + 380);
                setTimeout(() => { try { tmuxKeys(pane, 'Enter'); } catch (e) {} }, delay + 600);
                setTimeout(() => { try { tmuxKeys(pane, val, true); } catch (e) {} }, delay + 940);
                setTimeout(() => { try { tmuxKeys(pane, 'Enter'); } catch (e) {} }, delay + 1160);
                delay += 1330;
            }
        }
        return { ok: true, pane: pane, steps: steps.length };
    }
    function findEmacsFunc(id) {
        for (const [fk, title, items] of EMACS_FUNCS) for (const it of items) {
            if (it[0] === id) return { face: fk, title: title, id: it[0], label: it[1], steps: it[2] };
            for (const k of (it[3] || [])) if (k[0] === id) return { face: fk, title: title, id: k[0], label: k[1], steps: k[2] };
        }
        return null;
    }

    // ⌨ M-x 运行器: 走 tmux 真实按键 (≡ 手打 M-x, 完全兼容且可交互; tmux 里看得见)
    //    ⚠️ 不用 call-interactively: 会弹提示 → daemon 永久等输入 (历史卡死事故)
    function emacsMxRun(cmd, args) {
        const clean = String(cmd || '').trim().replace(/^M-x\s+/i, '').replace(/\s+RET$/i, '');
        if (!clean) return { error: '需要 M-x 命令名' };
        const pane = tmuxEmacsPane();
        if (!pane) return { error: '未找到 tmux 里的 emacs pane — M-x 需要可见终端才能交互 (请在 tmux 里运行 emacs -nw)' };
        try {
            // ⏱ 分步注入: M-x 提示行要等 emacs 起来, 补全 UI 也要时间 — 一步发完会串位
            tmuxKeys(pane, 'M-x');
            setTimeout(function () {
                try {
                    tmuxKeys(pane, clean, true);
                    setTimeout(function () {
                        try {
                            tmuxKeys(pane, 'Enter');
                            if (args) setTimeout(function () { try { tmuxKeys(pane, String(args), true); setTimeout(function () { try { tmuxKeys(pane, 'Enter'); } catch (e) {} }, 300); } catch (e) {} }, 450);
                        } catch (e) {}
                    }, 220);
                } catch (e) {}
            }, 200);
            return { via: 'tmux', pane: pane, cmd: clean, args: args || '' };
        } catch (e) { return { error: 'tmux 发键失败: ' + e.message }; }
    }
    // 🎯 here 解析: 沿导航路径取最深的 /api/emacs/s/<buf> 方块 (同 currentDshSession/currentBrowserTab)
    function currentEmacsBuffer() {
        try {
            const st = cubeNavigator.exportNavState();
            if (!st) return null;
            let node = st.root, buf = null, label = '';
            const p = (cubeNavigator.getPath ? cubeNavigator.getPath() : []).map(x => ({ face: x.face, block: x.block }));
            const snap = cubeNavigator.snapshot();
            if (snap && snap.face && snap.selected) p.push({ face: snap.face, block: snap.selected });
            for (const seg of p) {
                const slot = (((node.faces || {})[seg.face]) || [])[seg.block - 1];
                if (!slot) break;
                const m = String(slot.action || '').match(/^\/api\/emacs\/s\/([^/]+)/);
                if (m) { buf = decodeURIComponent(m[1]); label = slot.label || ''; }
                if (!slot.sub) break;
                node = slot.sub;
            }
            return buf ? { buf: buf, label: label } : null;
        } catch (e) { return null; }
    }
    function emacsBufElisp(name) { return '"' + String(name).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }
    function emacsRefreshTree(why) {
        try {
            const ms = findMountSlot('/api/emacs');
            if (ms) { applyEmacsSubtree(ms); saveCubeTree(); broadcast({ type: 'cube-tree-refresh' }); }
            console.log('[EMACS] 子树已刷新' + (why ? ' (' + why + ')' : ''));
        } catch (e) { console.log('[EMACS] 刷新 × ' + e.message); }
    }

    function tmuxSessions() {
        try {
            const out = shRun("tmux ls -F '#S' 2>/dev/null", 4000);
            return out.split('\n').map(x => x.trim()).filter(Boolean);
        } catch (e) { return []; }
    }
    // 找到 tmux 里正在跑 emacs 的 pane → 对它发真实按键 (= 手打)
    function tmuxEmacsPane() {
        try {
            const out = shRun("tmux list-panes -a -F '#{pane_id}|#{pane_current_command}'", 4000);
            for (const line of out.split('\n')) {
                const [pid, cmd] = line.split('|');
                if (cmd && cmd.indexOf('emacs') === 0) return pid;
            }
        } catch (e) {}
        return null;
    }
    function tmuxKeys(pane, tokens, literal) {
        if (literal) shRun('tmux send-keys -t ' + shq(pane) + ' -l ' + shq(tokens), 6000);
        else shRun('tmux send-keys -t ' + shq(pane) + ' ' + tokens.split(/\s+/).filter(Boolean).map(shq).join(' '), 6000);
    }

    function fillCmds(sub, cmds) {
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        let fi = 0;
        for (const c of cmds) {
            while (fi < FK.length - 1 && sub.faces[FK[fi]].length >= 9) fi++;
            if (sub.faces[FK[fi]].length >= 9) break;
            sub.faces[FK[fi]].push({ type: 'action', label: c.label, action: c.action });
        }
    }
    // 🔁 原位更新 (与 terminal/browser 同法): 用户可能正下钻在 emacs 树里,
    //    导航器栈持有 sub 的旧引用 — 整体替换会让导航器继续用旧结构 (方块前移了但子体不更新)
    function emacsApplyInPlace(slot, sub) {
        if (slot.sub && slot.sub.faces) {
            slot.sub.faces = sub.faces;
            slot.sub.meta = sub.meta || slot.sub.meta;
        } else {
            slot.sub = sub;
        }
        slot.type = 'folder';
    }

    // 🤖 pi agent 挂载块子树 (对标 browser/terminal: 状态 + 命令 + 输出/会话层)
    function piProbe(force) {
        const now = Date.now();
        if (!force && now - __piCache.ts < 60000) return __piCache;
        __piCache.ts = now;
        try {
            const w = shRun('command -v pi || true', 2500).trim();
            __piCache.ok = !!w;
            __piCache.version = w ? (shRun('pi --version 2>/dev/null || true', 2500).trim().split('\n')[0] || '') : '';
            __piCache.err = w ? '' : 'PATH 里找不到 pi';
        } catch (e) { __piCache.ok = false; __piCache.err = e.message; }
        return __piCache;
    }
    function piApplyInPlace(slot, sub) {
        if (slot.sub && slot.sub.faces) { slot.sub.faces = sub.faces; slot.sub.meta = sub.meta || slot.sub.meta; }
        else slot.sub = sub;
        slot.type = 'folder';
    }
    function applyPiSubtree(slot) {
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        const mkFaces = () => ({ U: [], D: [], F: [], B: [], R: [], L: [] });
        const A = (l, a) => ({ type: 'action', label: l, action: a || '' });
        const sub = { faces: mkFaces() };
        slot.type = 'folder';
        const st = piProbe(false);
        const cfg = piConfig();
        const running = PI_AGENT.running;
        sub.faces.U.push(A(running ? '⏳ pi 运行中…' : (st.ok ? ('🟢 pi ' + (st.version || '就绪')) : '🔴 未找到 pi')));
        sub.faces.U.push(A('➕ 问 pi…', '/api/pi/ask'));
        sub.faces.U.push(A('📦 带包问', '#pi:请基于信息包完成我上次标记的任务'));
        sub.faces.U.push(A('🔁 继续上次', '#pi:继续'));
        sub.faces.U.push(A('📄 阅读器: 最新输出', '/api/pi/reader'));
        sub.faces.U.push(A('🔄 刷新', '/api/pi/refresh'));
        sub.faces.U.push(A('📊 状态', '/api/pi'));
        sub.faces.U.push(A('🧹 清空输出', '/api/pi/clear'));
        sub.faces.U.push(A('⛔ 中止运行', '/api/pi/abort'));
        // 📄 最新输出行 → 方块 (下钻即读; 全文在阅读器)
        const last = PI_AGENT.last;
        if (last && last.answer) {
            const lines = String(last.answer).split('\n').map(x => x.trim()).filter(Boolean);
            const outSub = { faces: mkFaces() };
            let fi = 0;
            for (const ln of lines.slice(0, 54)) {
                while (fi < FK.length && outSub.faces[FK[fi]].length >= 9) fi++;
                if (fi >= FK.length) break;
                outSub.faces[FK[fi]].push(A(ln.slice(0, 16), '!type:' + ln.slice(0, 180)));
            }
            const t = new Date(last.ts || Date.now());
            const hhmm = ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2);
            sub.faces.D.push({ type: 'folder', label: ('📄 最新输出 ' + hhmm + ' (' + lines.length + '行)').slice(0, 18), sub: outSub });
        } else {
            sub.faces.D.push(A('📄 暂无输出 — 点「➕ 问 pi…」开始'));
        }
        // 🗂 会话层 (对标 tmux 会话 / 浏览器标签 / emacs 缓冲区)
        const sess = cfg.session || '(临时)';
        const ss = { faces: mkFaces() };
        ss.faces.U.push(A('📄 阅读器: 本次会话输出', '/api/pi/reader'));
        ss.faces.U.push(A('📊 会话状态', '/api/pi'));
        ss.faces.U.push(A('🧹 清空会话输出', '/api/pi/clear'));
        sub.faces.D.push({ type: 'folder', label: ('🗂 ' + sess).slice(0, 16), action: '/api/pi', sub: ss });
        sub.faces.R.push(A('ℹ️ ' + (running ? '运行中 ' + Math.round((Date.now() - (PI_AGENT.since || Date.now())) / 1000) + 's' : (last ? '上次 ' + String(last.answer || '').length + ' 字' : '未运行过')) + (st.ok ? '' : ' · ' + st.err), ''));
        sub.faces.R.push(A('📤 输出位置 ' + (cfg.output || 'L2'), ''));
        migrateUserBlocks(slot, sub, ['/api/pi', '/api/terminal', '/api/emacs'], /^(🟢|🔴|⏳|➕|📦|🔁|📄|🔄|📊|🧹|⛔|🗂|ℹ️|📤)/);
        piApplyInPlace(slot, sub);
        return running ? 'pi 运行中' : (st.ok ? ('pi ' + (st.version || '就绪')) : '未找到 pi');
    }

    // 📚 M-x 命令目录 (全部为真实 M-x 命令; 渲染前用 commandp 校验, 不存在的自动不显示)
    const EMACS_MX_GROUPS = [
        ['📄 文件', [['打开文件', 'find-file'], ['保存', 'save-buffer'], ['另存为', 'write-file'], ['重载文件', 'revert-buffer'],
            ['打开目录 dired', 'dired'], ['跳到所在目录', 'dired-jump'], ['另窗打开目录', 'dired-jump-other-window'],
            ['最近文件', 'recentf-open-files'], ['重命名文件', 'rename-file'], ['删除文件', 'delete-file'],
            ['插入文件内容', 'insert-file'], ['保存全部缓冲', 'save-some-buffers'], ['恢复自动保存', 'recover-this-file'],
            ['保存并退出', 'save-buffers-kill-terminal']]],
        ['📁 dired 批量', [['新建目录', 'dired-create-directory'], ['复制文件', 'dired-do-copy'], ['重命名/移动', 'dired-do-rename'],
            ['删除标记文件', 'dired-do-delete'], ['压缩/解压', 'dired-do-compress'], ['压缩到…', 'dired-do-compress-to'],
            ['目录内批量替换', 'dired-do-query-replace-regexp'], ['正则标记文件', 'dired-mark-files-regexp'],
            ['可编辑目录 wdired', 'wdired-change-to-wdired-mode'], ['只读切换', 'dired-toggle-read-only'],
            ['简略视图', 'dired-hide-details-mode'], ['排序切换', 'dired-sort-toggle-or-edit']]],
        ['🚀 项目', [['切换项目', 'project-switch-project'], ['项目内找文件', 'project-find-file'],
            ['项目内搜索 regexp', 'project-find-regexp'], ['项目内替换', 'project-query-replace-regexp'],
            ['项目缓冲列表', 'project-list-buffers'], ['项目目录', 'project-dired'], ['项目编译', 'project-compile'],
            ['项目 eshell', 'project-eshell'], ['关掉项目缓冲', 'project-kill-buffers'], ['记住项目', 'project-remember-project'],
            ['忘记项目', 'project-forget-project'], ['项目版本控制', 'project-vc-dir'],
            ['项目异步 shell', 'project-async-shell-command'], ['项目内查找', 'project-search']]],
        ['📋 缓冲区', [['切换缓冲区', 'switch-to-buffer'], ['另窗切换缓冲', 'switch-to-buffer-other-window'],
            ['缓冲区列表 ibuffer', 'ibuffer'], ['关闭缓冲区', 'kill-buffer'], ['按名关闭多个', 'kill-matching-buffers'],
            ['重命名缓冲区', 'rename-buffer'], ['只读切换', 'read-only-mode'], ['克隆间接缓冲', 'clone-indirect-buffer'],
            ['重命名关联文件', 'rename-visited-file'], ['还原缓冲区', 'revert-buffer']]],
        ['🪟 窗口/标签', [['左右分屏', 'split-window-right'], ['上下分屏', 'split-window-below'], ['关闭其他窗口', 'delete-other-windows'],
            ['关闭此窗口', 'delete-window'], ['切换窗口 C-x o', 'other-window'], ['平衡窗口', 'balance-windows'],
            ['加高窗口', 'enlarge-window'], ['缩小高度', 'shrink-window'], ['加宽窗口', 'enlarge-window-horizontally'],
            ['缩小宽度', 'shrink-window-horizontally'], ['窗格←', 'windmove-left'], ['窗格→', 'windmove-right'],
            ['窗格↑', 'windmove-up'], ['窗格↓', 'windmove-down'], ['滚动另一窗', 'scroll-other-window'],
            ['居中/顶/底', 'recenter-top-bottom'], ['新建标签页', 'tab-bar-new-tab'], ['下一个标签页', 'tab-bar-switch-to-next-tab'],
            ['新建 frame', 'make-frame'], ['切到下一 frame', 'other-frame'], ['关闭 frame', 'delete-frame'],
            ['最大化 frame', 'toggle-frame-maximized'], ['全屏 frame', 'toggle-frame-fullscreen']]],
        ['🔍 搜索', [['增量搜索', 'isearch-forward'], ['反向搜索', 'isearch-backward'], ['查找替换', 'query-replace'],
            ['正则替换', 'query-replace-regexp'], ['匹配行 occur', 'occur'], ['多处 occur', 'multi-occur'],
            ['跨缓冲 occur', 'multi-occur-in-matching-buffers'], ['grep', 'grep'], ['递归 grep', 'rgrep'],
            ['consult 搜索行', 'consult-line'], ['ripgrep 实时', 'consult-ripgrep'], ['大纲跳转', 'consult-outline'],
            ['consult 切缓冲', 'consult-buffer'], ['swiper', 'swiper'], ['avy 跳字符', 'avy-goto-char'],
            ['avy 跳字符(计时)', 'avy-goto-char-timer'], ['高亮当前符号', 'highlight-symbol-at-point']]],
        ['🎯 跳转', [['跳函数 imenu', 'imenu'], ['consult-imenu', 'consult-imenu'], ['跳定义 xref', 'xref-find-definitions'],
            ['跳引用 xref', 'xref-find-references'], ['xref 返回', 'xref-go-back'], ['文件头', 'beginning-of-buffer'],
            ['文件尾', 'end-of-buffer'], ['跳行 goto-line', 'goto-line']]],
        ['✏️ 编辑', [['撤销', 'undo'], ['只撤销', 'undo-only'], ['重做', 'undo-redo'], ['注释切换', 'comment-dwim'],
            ['整行注释', 'comment-line'], ['缩进区域', 'indent-region'], ['排序行', 'sort-lines'], ['删除重复行', 'delete-duplicate-lines'],
            ['转大写', 'upcase-dwim'], ['转小写', 'downcase-dwim'], ['首字母大写', 'capitalize-dwim'], ['重排段落', 'fill-paragraph'],
            ['对齐 =号', 'align-regexp'], ['交换字符', 'transpose-chars'], ['删行尾空白', 'delete-trailing-whitespace'],
            ['只留一个空格', 'just-one-space'], ['矩形填字符串', 'string-rectangle'], ['删整行', 'kill-whole-line'],
            ['复制当前行', 'duplicate-line'], ['复制 dwim', 'duplicate-dwim']]],
        ['🧬 结构/括号', [['前向 s 表达式', 'forward-sexp'], ['后向 s 表达式', 'backward-sexp'], ['选中 s 表达式', 'mark-sexp'],
            ['进入下一层', 'down-list'], ['检查括号', 'check-parens'], ['电对括号模式', 'electric-pair-mode'],
            ['高亮括号模式', 'show-paren-mode'], ['缩写补全模式', 'abbrev-mode']]],
        ['🛠 工具/终端', [['shell', 'shell'], ['eshell', 'eshell'], ['term', 'term'], ['vterm', 'vterm'], ['ansi-term', 'ansi-term'],
            ['编译 compile', 'compile'], ['重新编译', 'recompile'], ['下一个错误', 'next-error'], ['上一个错误', 'previous-error'],
            ['进程管理 proced', 'proced'], ['进程列表', 'list-processes'], ['异步 shell 命令', 'async-shell-command'],
            ['对区域跑命令', 'shell-command-on-region']]],
        ['📚 org', [['日程 agenda', 'org-agenda'], ['记录 capture', 'org-capture'], ['待办切换 todo', 'org-todo'],
            ['日程安排', 'org-schedule'], ['截止日期', 'org-deadline'], ['开始计时', 'org-clock-in'], ['停止计时', 'org-clock-out'],
            ['导出', 'org-export-dispatch'], ['存链接', 'org-store-link'], ['插链接', 'org-insert-link'],
            ['打开链接', 'org-open-at-point'], ['运行代码块', 'org-babel-execute-src-block'], ['tangle 代码块', 'org-babel-tangle'],
            ['折叠当前子树', 'org-narrow-to-subtree'], ['勾选框', 'org-toggle-checkbox'], ['表格对齐', 'org-table-align'],
            ['排序', 'org-sort'], ['refile 归档', 'org-refile'], ['归档子树', 'org-archive-subtree'],
            ['日程列表', 'org-agenda-list'], ['按标签查', 'org-tags-view'], ['全文查', 'org-search-view'], ['折叠/展开', 'org-cycle']]],
        ['🌳 导航/显示', [['treemacs', 'treemacs'], ['treemacs 跳窗', 'treemacs-select-window'], ['neotree', 'neotree-toggle'],
            ['which-key 提示', 'which-key-mode'], ['放大字号', 'text-scale-increase'], ['缩小字号', 'text-scale-decrease'],
            ['字号调整', 'text-scale-adjust'], ['显示行号', 'display-line-numbers-mode'], ['高亮当前行', 'global-hl-line-mode'],
            ['显示空白字符', 'whitespace-mode'], ['软折行', 'visual-line-mode'], ['折行开关 truncate', 'toggle-truncate-lines'],
            ['像素级滚动', 'pixel-scroll-precision-mode'], ['自动换行模式', 'auto-fill-mode']]],
        ['🎛 宏/寄存器', [['开始录宏', 'kmacro-start-macro'], ['结束录宏', 'kmacro-end-macro'], ['执行宏', 'kmacro-call-macro'],
            ['命名宏', 'kmacro-name-last-macro'], ['插入宏定义', 'insert-kbd-macro'], ['宏作用于每行', 'apply-macro-to-region-lines'],
            ['复制到寄存器', 'copy-to-register'], ['插入寄存器', 'insert-register'], ['位置存寄存器', 'point-to-register'],
            ['跳到寄存器', 'jump-to-register'], ['查看寄存器', 'view-register']]],
        ['🧩 补全/AI', [['embark 动作', 'embark-act'], ['embark 汇总', 'embark-collect'], ['embark 导出', 'embark-export'],
            ['corfu 补全模式', 'corfu-mode'], ['cape dabbrev', 'cape-dabbrev'], ['vertico 模式', 'vertico-mode'],
            ['marginalia 注释', 'marginalia-mode'], ['gptel 发送', 'gptel-send'], ['gptel 菜单', 'gptel-menu'],
            ['lsp 重命名', 'lsp-rename'], ['lsp 跳定义', 'lsp-find-definition'], ['lsp 跳引用', 'lsp-find-references']]],
        ['⚙ elisp/调试', [['eval-expression', 'eval-expression'], ['求值上个表达式', 'eval-last-sexp'], ['求值整个 buffer', 'eval-buffer'],
            ['加载文件', 'load-file'], ['ielm REPL', 'ielm'], ['字节编译并加载', 'emacs-lisp-byte-compile-and-load'],
            ['调试 on error', 'toggle-debug-on-error'], ['性能采样', 'profiler-start'],
            ['安装包', 'package-install'], ['包列表', 'list-packages']]],
        ['❓ 帮助', [['按键帮助', 'describe-key'], ['函数帮助', 'describe-function'], ['变量帮助', 'describe-variable'],
            ['模式帮助', 'describe-mode'], ['绑定列表', 'describe-bindings'], ['消息记录', 'view-echo-area-messages'],
            ['命令查找 apropos', 'apropos-command'], ['按键回放', 'view-lossage']]]
    ];

    function emacsMxCatalog() {   // → [{label, cmd, ok}]
        const out = [], flags = __emacsCache.cmdFlags;
        let i = 0;
        for (const [g, items] of EMACS_MX_GROUPS) for (const [lbl, cmd] of items) {
            const ok = (flags && flags.length) ? !!flags[i] : true;   // 校验失败则 fail-open
            i++;
            if (ok) out.push({ group: g, label: lbl, cmd: cmd });
        }
        return out;
    }

    function applyEmacsSubtree(slot) {
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        const mkFaces = () => ({ U: [], D: [], F: [], B: [], R: [], L: [] });
        const cont = (label) => ({ meta: { label: label || '', kind: 'root' }, faces: mkFaces() });
        const pack = (c, nodes) => {
            let fi = 0;
            for (const n of nodes) {
                let placed = false;
                while (fi < FK.length && !placed) {
                    const A = c.faces[FK[fi]];
                    for (let i = 0; i < 9; i++) { if (!A[i] || (!A[i].label && !A[i].action)) { A[i] = n; placed = true; break; } }
                    if (!placed) fi++;
                }
                if (!placed) break;
            }
            return c;
        };
        const A = (label, action) => ({ type: 'action', label: label, action: action || '' });
        const sub = { faces: mkFaces() };
        slot.type = 'folder';
        if (!emacsEnabled()) {
            sub.faces.U.push(A('🔌 emacs 集成已禁用'));
            sub.faces.U.push(A('▶ 启用 emacs 集成', '/api/emacs/enable'));
            sub.faces.U.push(A('▶ 启动 daemon', '/api/emacs/start-daemon'));
            sub.faces.U.push(A('ℹ️ 同步调用曾拖垮整个服务'));
            migrateUserBlocks(slot, sub, ['/api/emacs', '/api/terminal'], /^(🔌|▶|ℹ️|🟢|🔴|⛔|🔄|➕|⚙|✏️|⏎|🖥|📋|📚|📑)/);
            emacsApplyInPlace(slot, sub);
            return 'emacs 已禁用';
        }
        const c = __emacsCache;
        const dead = emacsCircuitOpen();
        const alive = c.alive && !dead;
        const pane = tmuxEmacsPane();
        // ── 5 个功能面: 每格 = 一件"要达成的事" ──
        const mxA = (label, cmd) => A(label, '/api/emacs/here/mx?cmd=' + encodeURIComponent(cmd));
        for (const [fk, _title, items] of EMACS_FUNCS) {
            for (const it of items) {
                const [id, lbl, _steps, kids] = it;
                if (kids && kids.length) {          // 带子体的文件夹: 下钻后才能执行
                    const kc = cont(lbl);
                    pack(kc, kids.map(k => A(String(k[1]).slice(0, 24), '/api/emacs/fn/' + k[0])));
                    sub.faces[fk].push({ type: 'folder', label: String(lbl).slice(0, 24), sub: kc });
                } else {
                    sub.faces[fk].push(A(String(lbl).slice(0, 24), '/api/emacs/fn/' + id));
                }
            }
        }
        migrateUserBlocks(slot, sub, ['/api/emacs', '/api/terminal', '/api/voice'], /^(🔌|▶|ℹ️|🟢|🔴|⛔|🔄|➕|⚙|✏️|⏎|🖥|📋|📚|📑|🔖|🎤)/);
        emacsApplyInPlace(slot, sub);
        return alive ? ('emacs 在线 ' + (c.version || '')) : 'emacs 未响应';
    }

    function applyTuiSubtree(slot) {
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        const mkFaces = () => ({ U: [], D: [], F: [], B: [], R: [], L: [] });
        const sessions = tmuxSessions();
        const sub = { faces: mkFaces() };
        sub.faces.U.push({ type: 'action', label: sessions.length ? ('🟢 tmux 在线 (' + sessions.length + '会话)') : '🔴 tmux 无会话' });
        let fi = 0;
        for (const name of sessions) {
            const api = '/api/tui/s/' + encodeURIComponent(name);
            const sb = { type: 'folder', label: '📺' + name, action: api, sub: { faces: mkFaces() } };
            fillCmds(sb.sub, [{ label: '发键', action: api + '/keys' }, { label: '输入', action: api + '/type' },
             { label: '读屏', action: api + '/capture' }, { label: '窗口', action: api + '/windows' }]);
            if (sub.faces[FK[fi]].length >= 9 && fi < FK.length - 1) fi++;
            if (sub.faces[FK[fi]].length >= 9) break;
            sub.faces[FK[fi]].push(sb);
        }
        migrateUserBlocks(slot, sub, ['/api/tui', '/api/terminal']);
        return sessions.length ? ('tmux ' + sessions.length + ' 会话') : 'tmux 无会话';
    }

    // 会话记录解码: → messages[{role,text,time}]
    function dshTranscript(sid, maxMsgs) {
        const sdir = path.join(platform.homeDir(), '.dsh', 'sessions');
        let zf = null;
        try {
            for (const d of fs.readdirSync(sdir)) {
                const p = dshFindSessionZstd(path.join(sdir, d, sid));
                if (p) { zf = p; break; }
            }
        } catch (e) {}
        if (!zf) return null;
        let msgs = [];
        try {
            const out = dshZstdRead(zf, 64 * 1024 * 1024);
            for (const line of out.split('\n')) {
                if (line.indexOf('"user/message"') < 0 && line.indexOf('"assistant/message"') < 0) continue;   // ⚡ 跳过非消息行, 少 parse 大量 JSON
                try {
                    const o = JSON.parse(line);
                    if (o.type === 'user/message' && o.data && o.data.role === 'user') {
                        let t = '';
                        for (const c of (o.data.content) || []) if (c && c.type === 'text' && c.text) { t = c.text; break; }
                        if (t) msgs.push({ role: 'user', text: t, time: o.time });
                    } else if (o.type === 'assistant/message' && o.data && o.data.message && o.data.message.role === 'assistant') {
                        let t = '';
                        for (const c of (o.data.message.content) || []) if (c && c.type === 'text' && c.text) { t += (t ? '\n' : '') + c.text; }
                        if (t) msgs.push({ role: 'assistant', text: t, time: o.time });
                    }
                } catch (e) {}
            }
        } catch (e) { return null; }
        return msgs.slice(-(maxMsgs || 200));
    }
    // 调 harness 同源模型 (OpenAI 兼容)
    async function dshChat(messages, timeoutMs) {
        const key = dshApiKey();
        if (!key) throw new Error('未配置 ' + DSH_PROVIDER.keyName + ' (检查 ~/.dsh/.credentials.yaml)');
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), timeoutMs || 120000);
        try {
            const resp = await fetch(DSH_PROVIDER.baseURL + '/chat/completions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
                body: JSON.stringify({ model: DSH_PROVIDER.model, messages }),
                signal: ctrl.signal
            });
            const data = await resp.json();
            if (data.error) throw new Error(data.error.message || 'provider error');
            return (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content || '').trim();
        } finally { clearTimeout(tm); }
    }
    function dshFindSession(sid) {
        for (const f of scanDshSessions()) {
            const hit = f.sessions.find(s => s.id === sid);
            if (hit) return Object.assign({ folder: f.name, folderKey: f.key }, hit);
        }
        return null;
    }

    // GET /api/dsh/sessions — dsh 文件夹+会话列表 (手机/外部也可查询)
    // ── 📦 信息包 API: /api/package/{preview,send,config} ──
    if (req.url && req.url.indexOf('/api/package') === 0) {
        const joutP = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        (async () => {
            try {
                const u = new URL(req.url, 'http://x');
                const sub = u.pathname.replace('/api/package', '') || '/preview';
                let body = {};
                if (req.method === 'POST') {
                    const chunks = [];
                    await new Promise(r2 => { req.on('data', c => chunks.push(c)); req.on('end', r2); });
                    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) {}
                }
                const face = body.face || u.searchParams.get('face') || null;
                const block = body.block || u.searchParams.get('block') || null;
                if (sub === '/mark' || sub === '/marker') {
                    if (req.method === 'POST') {
                        if (body.clear) { pkgMark = null; broadcast({ type: 'nav', ev: 'pkg-mark', on: false }); return joutP({ ok: true, mark: null }); }
                        const _p = body.path || (face && block ? [{ face: face, block: parseInt(block, 10) }] : null);
                        if (!_p) return joutP({ error: 'need path or face+block' }, 400);
                        const _pk = buildInfoPackage({ path: _p });
                        pkgMark = { path: _p, label: _pk.source.label, ts: Date.now(), count: _pk.stats.total, subs: _pk.stats.subs, depth: _pk.stats.maxDepth, pkg: _pk, tree: _pk.source.treeLabel };
                        const _ps = _p.map(x => x.face + x.block).join('>');
                        broadcast({ type: 'nav', ev: 'pkg-mark', on: true, path: _ps, label: pkgMark.label, count: pkgMark.count, subs: pkgMark.subs, depth: pkgMark.depth, tree: pkgMark.tree });
                        return joutP({ ok: true, mark: pkgMark });
                    }
                    return joutP({ ok: true, mark: pkgMark || null });
                }
                if (sub === '/config' || sub === '/cfg') {
                    if (req.method === 'POST') return joutP({ ok: true, config: setAgentPkgConfig(body) });
                    return joutP({ ok: true, config: agentPkgConfig() });
                }
                if (sub === '/preview') {
                    const pkg = buildInfoPackage({ face: face, block: block ? parseInt(block, 10) : null });
                    if (u.searchParams.get('json') === '1') return joutP({ ok: true, package: pkg });
                    return joutP({ ok: true, source: pkg.source, stats: pkg.stats, markdown: pkg.markdown });
                }
                if (sub === '/send') {
                    const pkg = buildInfoPackage({ face: face, block: block ? parseInt(block, 10) : null });
                    const r2 = await deliverInfoPackage(pkg, { mode: body.mode, endpoint: body.endpoint, session: body.session });
                    return joutP({ ok: true, source: pkg.source, stats: pkg.stats, delivery: r2 });
                }
                joutP({ error: 'unknown', hint: 'GET /api/package/preview?face=F&block=2 | POST /api/package/send | GET|POST /api/package/config' }, 404);
            } catch (e) { joutP({ error: e.message }, 500); }
        })();
        return;
    }

    // 🤖 pi agent API: POST {prompt} 问 | GET 状态
    if (req.url && req.url.indexOf('/api/pi') === 0) {
        const joutPI = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        (async () => {
            try {
                const _sub = (req.url.split('?')[0] || '').replace('/api/pi', '');
                // 🔄 刷新挂载块子树
                if (_sub === '/refresh') {
                    piProbe(true);
                    if (__piTreeRefresh) __piTreeRefresh();
                    return joutPI({ ok: true, running: PI_AGENT.running, pi: __piCache });
                }
                // 📄 阅读器: 把最新输出全文推给客户端阅读器 (与 dsh/信息包同机制)
                if (_sub === '/reader') {
                    const ans = (PI_AGENT.last && PI_AGENT.last.answer) || '(暂无输出)';
                    broadcast({ type: 'nav', ev: 'pi-answer', title: '🤖 pi', answer: ans, lines: ans.split('\n').length, replay: true });
                    broadcast({ type: 'nav', ev: 'pager-open', title: '🤖 pi' });
                    return joutPI({ ok: true, chars: ans.length, lines: ans.split('\n').length });
                }
                // 🧹 清空输出
                if (_sub === '/clear') {
                    PI_AGENT.last = null;
                    try {
                        const segs = piOutSegs();
                        const old = cubeNavigator.getSlot(segs) || {};
                        cubeNavigator.setSlot(segs, { type: 'folder', label: '🤖 pi 输出', action: old.action || '', sub: mkPresetNode('pi 输出', []) });
                        saveCubeTree();
                    } catch (e) {}
                    if (__piTreeRefresh) __piTreeRefresh();
                    broadcast({ type: 'cube-tree-refresh' });
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: '🤖 pi', op: 'clear', answer: '🧹 已清空 pi 输出' });
                    return joutPI({ ok: true });
                }
                // ⛔ 中止运行
                if (_sub === '/abort') {
                    if (!PI_AGENT.running || !PI_AGENT.child) return joutPI({ ok: false, error: '当前没有运行中的 pi' });
                    try { PI_AGENT.child.kill('SIGKILL'); } catch (e) {}
                    PI_AGENT.running = false; PI_AGENT.child = null;
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: '🤖 pi', op: 'abort', answer: '⛔ 已中止 pi 运行' });
                    if (__piTreeRefresh) __piTreeRefresh();
                    return joutPI({ ok: true, aborted: true });
                }
                if (req.method === 'POST') {
                    const chunks = [];
                    await new Promise(r2 => { req.on('data', c => chunks.push(c)); req.on('end', r2); });
                    const b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
                    const prompt = String(b.prompt || '').trim();
                    if (!prompt) return joutPI({ error: 'need prompt' }, 400);
                    const ok = piRun(prompt, b);
                    return joutPI({ ok: ok, running: PI_AGENT.running, note: ok ? '异步运行, 完成后写输出方块' : 'busy' });
                }
                const cfg = piConfig();
                return joutPI({ ok: true, running: PI_AGENT.running, session: cfg.session || '', output: cfg.output, last: PI_AGENT.last });
            } catch (e) { joutPI({ error: e.message }, 500); }
        })();
        return;
    }

    // 💘 elisp API: GET (fns/?run=code) | POST {code} 求值
    if (req.url && req.url.indexOf('/api/elisp') === 0) {
        const joutL = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        (async () => {
            try {
                const u = new URL(req.url, 'http://x');
                if (req.method === 'POST') {
                    const chunks = [];
                    await new Promise(r2 => { req.on('data', c => chunks.push(c)); req.on('end', r2); });
                    const b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
                    if (!b.code) return joutL({ error: 'need code' }, 400);
                    const out = elispRun(String(b.code), b.ctx || null);
                    return joutL({ ok: true, result: elisp.str(out), type: typeof out });
                }
                const run = u.searchParams.get('run');
                if (run) { const out = elispRun(String(run), null); return joutL({ ok: true, result: elisp.str(out) }); }
                return joutL({ ok: true, fns: elisp.listFns(), hooks: Object.keys(elisp.hooks) });
            } catch (e) { joutL({ error: e.message }, 500); }
        })();
        return;
    }

    // 📜 规则 API: GET 列表 | POST 注册/更新 | DELETE 删除 (系统的自我扩展接口)
    if (req.url && req.url.indexOf('/api/rules') === 0) {
        const joutR = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        (async () => {
            try {
                const u = new URL(req.url, 'http://x');
                if (req.method === 'POST') {
                    const chunks = [];
                    await new Promise(r2 => { req.on('data', c => chunks.push(c)); req.on('end', r2); });
                    const b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
                    if (b.delete) return joutR({ ok: true, removed: delRule(String(b.delete)) });
                    const r = addRule(b);
                    broadcast({ type: 'nav', ev: 'rule-toast', msg: '📜 规则已注册: ' + r.id + ' ' + (r.label || '') });
                    return joutR({ ok: true, rule: r });
                }
                if (u.searchParams.get('run')) {
                    const r = getRule(u.searchParams.get('run'));
                    if (!r) return joutR({ error: '未知规则' }, 404);
                    const out = runRule(r, { via: 'api' });
                    return joutR({ ok: true, rule: r.id, result: (out === undefined ? null : (out && out.faces ? '(tree ' + countTreeBlocks(out) + '块)' : String(out).slice(0, 200))) });
                }
                return joutR({ ok: true, rules: loadRules() });
            } catch (e) { joutR({ error: e.message }, 500); }
        })();
        return;
    }

    // ── 📤 导出文件下载: GET /api/file/download?f=exports/xlsx/x.xlsx ──
    if (req.method === 'GET' && req.url.indexOf('/api/file/download') === 0) {
        try {
            const u = new URL(req.url, 'http://x');
            const f = String(u.searchParams.get('f') || '');
            const _xr = xlsxDirRel();
            const _okPath = f.indexOf('..') < 0 && (f.indexOf('exports/') === 0 || (!!_xr && (f === _xr || f.indexOf(_xr + '/') === 0)));
            if (!f || !_okPath) { res.writeHead(400, { 'Access-Control-Allow-Origin': '*' }); res.end('bad path'); return; }
            const full = path.join(__dirname, f);
            if (!fs.existsSync(full)) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); res.end('not found'); return; }
            const isX = /\.xlsx$/i.test(full);
            res.writeHead(200, {
                'Content-Type': isX ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/octet-stream',
                'Content-Disposition': 'attachment; filename="' + encodeURIComponent(path.basename(full)) + '"',
                'Access-Control-Allow-Origin': '*'
            });
            fs.createReadStream(full).pipe(res);
            console.log('[DL] ' + f);
        } catch (e) { res.writeHead(500, { 'Access-Control-Allow-Origin': '*' }); res.end(String(e.message)); }
        return;
    }

    // ── 📥 XLSX 导入: xlsx → 方块 JSON → 登记文件表 (2026-10-04) ──
    // POST /api/file/import-xlsx  body: {prompt: xlsx路径, group?, label?, type?}
    if (req.method === 'POST' && req.url === '/api/file/import-xlsx') {
        const joutX = (o, c) => { res.writeHead(c || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(o)); };
        let _xb = ''; req.on('data', c => _xb += c);
        req.on('end', () => {
            try {
                let b = {}; try { b = JSON.parse(_xb || '{}'); } catch (e) {}
                let p = String(b.prompt || b.path || '').trim().replace(/^~(?=\/)/, (process.env.HOME || '') + '');
                if (!p) return joutX({ error: '需要 xlsx 文件路径' }, 400);
                if (p[0] !== '/') {
                    const _xr2 = xlsxDirRel();
                    if (p.indexOf('/') < 0) {
                        // 裸文件名 → 先在 xlsx 专用目录找 (便于维护: 把 xlsx 丢进项目目录即可)
                        const _inDir = path.join(xlsxDirPath(), p);
                        if (fs.existsSync(_inDir)) p = _inDir;
                        else if (fs.existsSync(_inDir + '.xlsx')) p = _inDir + '.xlsx';
                        else p = path.join(platform.homeDir(), p);
                    } else if (/^exports\//.test(p) || (!!_xr2 && (p === _xr2 || p.indexOf(_xr2 + '/') === 0))) {
                        p = path.join(__dirname, p);
                    } else p = path.join(platform.homeDir(), p);
                }
                if (!fs.existsSync(p)) return joutX({ error: '文件不存在: ' + p }, 404);
                const allSheets = parseXlsxSheets(fs.readFileSync(p));
                const base = path.basename(p).replace(/\.xlsx$/i, '');
                let label = String(b.label || ('📊 ' + base)).slice(0, 24);
                // 🔒 内嵌原始树? (单文件导出的 xlsx 带隐藏表 _pi_tree)
                const _hs = allSheets.find(x => /^_pi_tree$/i.test(String(x.name || '').trim()));
                const tables = allSheets.filter(x => !/^_pi_tree$/i.test(String(x.name || '').trim()));
                let hiddenTree = null, hiddenLabel = '', fidNote = '';
                if (_hs) {
                    try {
                        const zlib = require('zlib');
                        const b64 = (_hs.rows || []).map(r => String((r && r[0]) || '')).join('');
                        const obj = JSON.parse(zlib.inflateRawSync(Buffer.from(b64, 'base64')).toString('utf8'));
                        if (obj && obj.tree) { hiddenTree = obj.tree; hiddenLabel = obj.label || ''; }
                    } catch (e) { fidNote = '隐藏树解码失败(' + e.message + ') '; console.log('[XLSX] ' + fidNote); }
                }
                let useTree = false;
                const _mode = String(b.mode || 'auto');
                if (hiddenTree && _mode !== 'table') {
                    if (_mode === 'tree') useTree = true;
                    else {
                        try {   // 表格未被改动 → 说明只是"搬运", 用原树精确还原
                            const expect = cubeTreeToSheets(hiddenTree, {});
                            // ⚠️ 归一化: 尾部空单元格/空行不写进 xlsx, 解析回来会少列 → 比较前先裁掉尾部空列
                            const _normRows = a => (a || []).map(x => ({ n: x.name, r: (x.rows || []).map(row => { const rw = (row || []).slice(); while (rw.length && (rw[rw.length - 1] === '' || rw[rw.length - 1] == null)) rw.pop(); return rw; }).filter((rw, i, arr) => !(rw.length === 0 && i === arr.length - 1)) }));
                            const sig = a => JSON.stringify(_normRows(a));
                            useTree = (sig(expect) === sig(tables));
                            fidNote = useTree ? '原树结构精确还原' : '表格已修改 → 按表格转换';
                            if (!useTree && process.env.XLSX_DEBUG) {
                                for (let i = 0; i < Math.max(expect.length, tables.length); i++) {
                                    const a = expect[i], bb = tables[i];
                                    if (!a || !bb) { console.log('[XLSX-DIFF] 表#' + i + ' 缺失 (expect ' + expect.length + ' / got ' + tables.length + ')'); break; }
                                    if (a.name !== bb.name) { console.log('[XLSX-DIFF] 表名: ' + JSON.stringify(a.name) + ' vs ' + JSON.stringify(bb.name)); break; }
                                    if (JSON.stringify(a.rows) !== JSON.stringify(bb.rows)) {
                                        console.log('[XLSX-DIFF] 表[' + a.name + '] expect ' + a.rows.length + ' 行 / got ' + bb.rows.length + ' 行');
                                        for (let r2 = 0; r2 < Math.max(a.rows.length, bb.rows.length); r2++) {
                                            const x2 = JSON.stringify((a.rows || [])[r2]), y2 = JSON.stringify((bb.rows || [])[r2]);
                                            if (x2 !== y2) { console.log('[XLSX-DIFF]   行' + r2 + ' | expect=' + String(x2).slice(0, 150) + ' | got=' + String(y2).slice(0, 150)); break; }
                                        }
                                        break;
                                    }
                                }
                            }
                        } catch (e) { useTree = false; fidNote = '对比失败 → 按表格转换'; if (process.env.XLSX_DEBUG) console.log('[XLSX-DIFF] 异常 ' + e.message); }
                    }
                    if (useTree && _mode === 'tree') fidNote = '强制用内嵌原始树';
                }
                const sheets = tables;
                if (!hiddenTree && !fidNote) fidNote = '按表格内容转换';
                if (hiddenTree && _mode === 'table') fidNote = '按表格内容转换 (忽略内嵌树)';
                const xlTree = useTree ? hiddenTree : xlsxToCubeTree(tables, { label: label, type: b.type !== false });
                if (!String(b.label || '').trim() && useTree && hiddenLabel) label = String(hiddenLabel).slice(0, 24);
                const safe = (base.replace(/[^\w\u4e00-\u9fff-]/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'xlsx');
                const d = new Date(), pp = n => String(n).padStart(2, '0');
                const stamp = '' + d.getFullYear() + pp(d.getMonth() + 1) + pp(d.getDate()) + '-' + pp(d.getHours()) + pp(d.getMinutes()) + pp(d.getSeconds());
                const rel = 'exports/' + safe + '-' + stamp + '.json';
                fs.writeFileSync(path.join(__dirname, rel), JSON.stringify({ label: label, tree: xlTree, ts: Date.now(), source: p, restored: useTree }, null, 1), 'utf8');
                let list = readFileTable();
                list = list.filter(x => x && x.file !== rel);
                list.push({ file: rel, label: label, ts: Date.now(), group: String(b.group || '表格').slice(0, 16) });
                fs.writeFileSync(path.join(__dirname, 'file-table.json'), JSON.stringify(list, null, 2), 'utf8');
                // ① 主树里的「文件预置」副本原位刷新
                try { const _fp = findPresetBlockPath('files'); if (_fp) { const _fs2 = cubeNavigator.getSlot(_fp); if (_fs2) applyPresetToSlot(_fs2); saveCubeTree(); } } catch (e) {}
                // ② 正在浏览的【临时文件树】(L'LDD) 也要原地重建 — 否则导入了却看不见
                try {
                    const _top = treeSwaps.length ? treeSwaps[treeSwaps.length - 1] : null;
                    if (_top && _top.kind === 'file') {
                        broadcast({ type: 'nav', ev: 'filetable-toggle', on: true, files: readFileTable(), targetPath: _top.targetPath || null });
                        console.log('[XLSX] 已请求客户端重建文件树 (' + readFileTable().length + ' 个文件)');
                    }
                } catch (e) {}
                let st = (xlTree.meta && xlTree.meta.stats) || null;
                if (!st) {
                    const cnt = { sheets: 0, rows: 0, cells: 0 };
                    const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
                    const kidsOf = n => { const o = []; if (!n || !n.faces) return o; for (const f of FK) for (const x of (n.faces[f] || [])) if (x && (x.label || x.action)) o.push(x); return o; };
                    for (const sh of kidsOf(xlTree)) { cnt.sheets++; for (const rw of kidsOf(sh.sub)) { cnt.rows++; for (const c of kidsOf(rw.sub)) cnt.cells++; } }
                    st = cnt;
                }
                const msg = '✓ ' + label + ' · ' + (st.sheets || 0) + '表/' + (st.rows || 0) + '行/' + (st.cells || 0) + '格' + (fidNote ? ' · 🔒 ' + fidNote : '') + ' → ' + rel;
                console.log('[XLSX] ' + msg);
                broadcast({ type: 'nav', ev: 'dsh-answer', title: '📥 导入XLSX', op: 'import-xlsx', answer: msg });
                broadcast({ type: 'cube-tree-refresh' });
                joutX({ ok: true, file: rel, label: label, sheets: st.sheets || 0, rows: st.rows || 0, cells: st.cells || 0, restored: !!useTree, note: fidNote, sheetNames: sheets.map(x => x.name), xlsxDir: xlsxDirPath() });
            } catch (e) { joutX({ error: e.message }, 500); }
        });
        return;
    }

    // ── 📄 文件取词: 从文本文件提取词汇 → 写成方块 (2026-10-02) ──
    // POST /api/vocab/from-file  body: {prompt: 文件路径, targetPath?: [{face,block}...]}
    //   · 词表文件(每行一个短词条) → 按行取; 普通文本 → 中英文词频统计取商频词
    //   · 词块 action = '=词' (纯文本后端, 执行即输入) → 以后转魔方选词即可, 无需手动输入
    if (req.method === 'POST' && req.url === '/api/vocab/from-file') {
        const joutW = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        let _wb = '';
        req.on('data', c => { _wb += c; });
        req.on('end', () => {
            (async () => {
            try {
                const b = JSON.parse(_wb || '{}');
                const fp = String(b.prompt || b.path || '').trim().replace(/^~(?=\/)/, (process.env.HOME || ''));
                if (!fp) return joutW({ error: 'need prompt (文件路径)' }, 400);
                if (!fs.existsSync(fp)) return joutW({ error: '文件不存在: ' + fp }, 404);
                const st = fs.statSync(fp);
                if (st.isDirectory()) return joutW({ error: '是目录, 需要文本文件: ' + fp }, 400);
                if (st.size > 4 * 1024 * 1024) return joutW({ error: '文件过大 (' + Math.round(st.size / 1024) + 'KB > 4MB)' }, 400);
                const buf = fs.readFileSync(fp);
                if (buf.slice(0, 4096).indexOf(0) >= 0) return joutW({ error: '非文本文件 (含二进制字节)' }, 400);
                const text = buf.toString('utf8');
                // ① 取词: 词表模式(每行一短词条, 兼容命令行/路径) / 频率模式(中文 jieba + 英文词频)
                const MAXN = 300;
                const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
                const shortL = lines.filter(s => s.length <= 48 && !/\t/.test(s));
                let words = [];
                if (lines.length >= 5 && shortL.length >= lines.length * 0.7) {
                    const seen = new Set();
                    for (const s of shortL) { if (!seen.has(s)) { seen.add(s); words.push(s); } if (words.length >= MAXN) break; }
                    console.log('[FILE-VOCAB] 词表模式: ' + words.length + ' 行');
                } else {
                    const freq = new Map();
                    const re = /[A-Za-z][A-Za-z0-9_-]{1,31}/g;
                    let m;
                    while ((m = re.exec(text)) !== null) freq.set(m[0], (freq.get(m[0]) || 0) + 1);
                    // 🀄 中文分词: jieba (未装/超时自动退回正则片段)
                    if (/[\u4e00-\u9fff]/.test(text)) {
                        try {
                            const r2 = require('child_process').spawnSync(platform.pythonBin(), ['-c',
                                'import sys, jieba, collections\nc = collections.Counter(w.strip() for w in jieba.cut(sys.stdin.read()) if len(w.strip()) > 1)\nfor w, n in c.most_common(400):\n    print(w, n)'],
                                { input: text.slice(0, 2000000), timeout: 12000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', windowsHide: true });
                            if (r2.status === 0 && r2.stdout) {
                                r2.stdout.split('\n').forEach(function (ln) { const p = ln.split(' '); if (p[0]) freq.set(p[0], parseInt(p[1], 10) || 1); });
                                console.log('[FILE-VOCAB] jieba 中文分词 ✓');
                            }
                        } catch (e3) {}
                        if (![...freq.keys()].some(w => /[\u4e00-\u9fff]/.test(w))) {
                            const rec = /[\u4e00-\u9fff]{2,6}/g; let m2;
                            while ((m2 = rec.exec(text)) !== null) freq.set(m2[0], (freq.get(m2[0]) || 0) + 1);
                        }
                    }
                    words = [...freq.entries()].sort((a, b2) => b2[1] - a[1]).slice(0, MAXN).map(e => e[0]);
                }
                if (!words.length) return joutW({ error: '未提取到词汇' }, 422);
                // ② 建树: 54 槽/层 (UDFBRL×9), 每层最多 53 词 + L9「…更多」嵌套下层
                const FO = ['U', 'D', 'F', 'B', 'R', 'L'];
                const base = path.basename(fp);
                function mkLayer(chunk, isLast) {
                    const node = { faces: { U: [], D: [], F: [], B: [], R: [], L: [] }, meta: { label: isLast ? '📄 ' + base : '…更多', kind: 'folder' } };
                    FO.forEach(f => { for (let i = 0; i < 9; i++) node.faces[f].push({ type: 'empty', label: '' }); });
                    chunk.forEach((w, i) => {
                        node.faces[FO[Math.floor(i / 9)]][i % 9] = { type: 'action', label: w, action: '=' + w };
                    });
                    return node;
                }
                const root = mkLayer(words.slice(0, 53), words.length <= 53);
                let cur = root;
                for (let off = 53; off < words.length; off += 53) {
                    const rest = words.slice(off, off + 53 + 1);
                    const next = mkLayer(rest.slice(0, 53), off + 53 >= words.length);
                    cur.faces.L[8] = { type: 'folder', label: '…更多 (' + (words.length - off) + ')', sub: next };
                    cur = next;
                }
                // ③ 写入目标方块:
                //    显式 targetPath → 精确写入;
                //    否则 → 一律落【词库主位】B 面第一个空位 (B4-B9, 全满覆写 B4)。
                //    (魔方流程里执行功能块必须先导航过去, "先选目标"早已丢失; 且预置投影会吞写入 → 固定家最可预期)
                let tp = null, _toHome = false;
                if (Array.isArray(b.targetPath) && b.targetPath.length) {
                    tp = b.targetPath.map(x => ({ face: x.face, block: x.block }));
                } else {
                    try {
                        const _stv = cubeNavigator.exportNavState();
                        for (let bi = 4; bi <= 9; bi++) {
                            const s2 = ((_stv.root.faces || {}).B || [])[bi - 1];
                            if (!s2 || (!s2.label && !s2.sub && !s2.action)) { tp = [{ face: 'B', block: bi }]; break; }
                        }
                        if (!tp) tp = [{ face: 'B', block: 4 }];
                        _toHome = true;
                    } catch (e) { tp = [{ face: 'B', block: 4 }]; _toHome = true; }
                }
                const oldS = cubeNavigator.getSlot(tp) || {};
                const merged = Object.assign({}, oldS, { type: oldS.sub ? 'folder' : 'folder', label: oldS.label || ('📄 ' + base), sub: root });
                if (!cubeNavigator.setSlot(tp, merged)) throw new Error('目标方块写入失败: ' + linkPathStr(tp));
                saveCubeTree();
                broadcast({ type: 'cube-tree-refresh' });
                const msg = '✓ ' + base + ' → ' + words.length + ' 词写入 ' + linkPathStr(tp) + (_toHome ? ' 【词库主位】' : '') + ' (下钻选词即输入)';
                broadcast({ type: 'nav', ev: 'dsh-answer', title: '📄 文件取词', op: 'vocab', answer: msg });
                console.log('[FILE-VOCAB] ' + fp + ' → ' + words.length + ' 词 → ' + linkPathStr(tp));
                joutW({ ok: true, result: '✓ ' + words.length + ' 词 → ' + linkPathStr(tp), count: words.length, file: base, words: words.slice(0, 20) });
            } catch (e) { joutW({ error: e.message }, 500); }
            })();
        });
        return;
    }

    // 🔢 变量 API: GET 列表(当前值) | POST 设置静态变量
    if (req.url && req.url.indexOf('/api/vars') === 0) {
        const joutV = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        (async () => {
            try {
                if (req.method === 'POST') {
                    const chunks = [];
                    await new Promise(r2 => { req.on('data', c => chunks.push(c)); req.on('end', r2); });
                    const b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
                    const key = String(b.key || '').trim();
                    if (!/^[A-Za-z_][\w-]*$/.test(key)) return joutV({ error: '非法 key: ' + key }, 400);
                    const reg = readVarsRegistry();
                    let hit = reg.static.find(v => v.key === key);
                    if (!hit) { hit = { group: b.group || '自定义', label: b.label || key, key: key }; reg.static.push(hit); }
                    if (b.label) hit.label = b.label;
                    if (b.group) hit.group = b.group;
                    hit.value = String(b.value !== undefined ? b.value : '');
                    fs.writeFileSync(VARS_PATH, JSON.stringify(reg, null, 2), 'utf8');
                    broadcast({ type: 'nav', ev: 'var-show', key: key, value: hit.value, label: '已保存' });
                    return joutV({ ok: true, var: hit });
                }
                const reg = readVarsRegistry();
                const list = (reg.dynamic || []).map(v => ({ group: v.group, label: v.label, key: v.key, dynamic: true, value: evalVar(v.key) }))
                    .concat((reg.static || []).map(v => ({ group: v.group, label: v.label, key: v.key, dynamic: false, value: v.value })));
                return joutV({ ok: true, vars: list });
            } catch (e) { joutV({ error: e.message }, 500); }
        })();
        return;
    }

    // 🌳 新3D树 API
    if (req.url && req.url.indexOf('/api/newtree') === 0) {
        const joutN = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        try {
            const u = new URL(req.url, 'http://x');
            if (u.pathname.endsWith('/reset')) {
                try { fs.unlinkSync(NEW_TREE_PATH); } catch (e) {}
                __newTreeFile = null;
                const root = seedNewTreeFromVocab();
                try { atomicWrite(NEW_TREE_PATH, JSON.stringify({ tree: CubeNavigator.serialize(root), ts: Date.now() }, null, 2)); } catch (e) {}
                if (inNewTree()) { try { cubeNavigator.importNavState({ root: root, stack: [{ node: root, face: 'U', selected: 1 }] }); broadcastNewTreeUpdated('🌳 新3D树已重置(重新播种)'); } catch (e) {} }
                return joutN({ ok: true, reset: true, blocks: countTreeBlocks(root) });
            }
            let info = { ok: true, mounted: inNewTree(), file: 'new-3d-tree.json', exists: fs.existsSync(NEW_TREE_PATH) };
            try { const t = JSON.parse(fs.readFileSync(NEW_TREE_PATH, 'utf8')).tree; info.blocks = countTreeBlocks(t); info.meta = t.meta || null; } catch (e) { info.blocks = 0; }
            return joutN(info);
        } catch (e) { return joutN({ error: e.message }, 500); }
    }

    // ℹ️ /api/info/* — 常用信息查询 (方块执行 → 返回 {answer} → 客户端 dsh-answer 显示)
    if (req.url && req.url.indexOf('/api/info/') === 0 && (req.method === 'GET' || req.method === 'POST')) {
        const jinfo = (obj) => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        (async () => {
            try {
                const u = new URL(req.url, 'http://x');
                const op = u.pathname.slice('/api/info/'.length).replace(/\/+$/, '');
                const now = new Date();
                const pad2 = (n) => (n < 10 ? '0' : '') + n;
                const DOW = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
                const fmtT = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
                const dayOfYear = (d) => Math.floor((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(d.getFullYear(), 0, 1)) / 86400000) + 1;
                const weekOfYear = (d) => Math.floor((dayOfYear(d) + new Date(d.getFullYear(), 0, 1).getDay() - 1) / 7) + 1;
                const ans = (title, text) => ({ ok: true, title: title, answer: String(text).slice(0, 380) });
                const relFromRoot = (p) => { try { const r = path.relative(__dirname, p); return r && !r.startsWith('..') ? r : String(p); } catch (e) { return String(p); } };
                if (op === 'mem') {
                    const mu = process.memoryUsage();
                    const mb = (x) => (x / 1048576).toFixed(1);
                    let wsN = 0; try { wsN = wss.clients.size; } catch (e) {}
                    let selMemN = 0; try { selMemN = Object.keys((cubeNavigator && cubeNavigator.selMem) ? (cubeNavigator.selMem() || {}) : {}).length; } catch (e) {}
                    let lagMax = 0; try { for (const l of (global.__loopLags || [])) if (l && l.lag > lagMax) lagMax = l.lag; } catch (e) {}
                    return jinfo(ans('🧠 内存', 'rss ' + mb(mu.rss) + 'MB · heap ' + mb(mu.heapUsed) + '/' + mb(mu.heapTotal) + 'MB · ext ' + mb(mu.external) + 'MB · WS ' + wsN + ' · 元数据缓存 ' + __dshMetaCache.size + ' · 消息数缓存 ' + __dshCountCache.size + ' · selMem ' + selMemN + ' · 最大lag ' + lagMax + 'ms'));
                }

                if (op === 'time') {
                    return jinfo(ans('🕐 当前时间', fmtT(now) + ' ' + DOW[now.getDay()] + ' · 今年第 ' + dayOfYear(now) + ' 天 / 第 ' + weekOfYear(now) + ' 周'));
                }
                if (op === 'date') {
                    const y = now.getFullYear();
                    const diy = ((y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 366 : 365);
                    const doy = dayOfYear(now);
                    return jinfo(ans('📅 今天日期', y + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()) + ' ' + DOW[now.getDay()] + ' · 第 ' + weekOfYear(now) + ' 周 · 第 ' + doy + '/' + diy + ' 天 (剩 ' + (diy - doy) + ' 天)'));
                }
                if (op === 'session') {
                    let sid = dshCurrentSid || '';
                    let how = 'DSH 窗口';
                    if (!sid) { const cur = currentDshSession(); if (cur) { sid = cur.sessionId; how = '光标所在'; } }
                    if (!sid) {
                        const fs2 = scanDshSessions() || [];
                        const all2 = [];
                        for (const f2 of fs2) for (const sv2 of (f2.sessions || [])) all2.push(sv2);
                        all2.sort((a, b) => (b.created || 0) - (a.created || 0));
                        if (all2[0]) { sid = all2[0].id; how = '最近'; }
                    }
                    if (!sid) return jinfo(ans('💬 当前会话', '没有可读取的 DSH 会话'));
                    const sess = dshFindSession(sid) || {};
                    let nmsg = '';
                    // ⚡ 不再同步解压整个会话 (101MB 的会话 ≈ 0.4s 阻塞): 用缓存值, 未命中交给 worker 后台算 (下次查询显示)
                    try { const mc = __dshMsgCount(sid); if (mc && mc.n != null) nmsg = ' · 消息 ' + mc.n + ' 条'; } catch (e) {}
                    const title = sess.title || ('会话 ' + String(sid).slice(8, 16));
                    const when = sess.created ? (' · 修改 ' + fmtT(new Date(sess.created)).slice(5, 16)) : '';
                    const folder = sess.folder ? (' · 项目 ' + String(sess.folder).slice(0, 20)) : '';
                    return jinfo(ans('💬 当前会话', '[' + how + '] ' + String(title).slice(0, 40) + ' · ' + String(sid).slice(0, 16) + nmsg + when + folder));
                }
                if (op === 'sessions') {
                    const folders = scanDshSessions() || [];
                    let total = 0, d1 = 0, d7 = 0, d30 = 0;
                    const all = [];
                    for (const f of folders) for (const sv of (f.sessions || [])) {
                        total++; all.push(sv);
                        const age = Date.now() - (sv.created || 0);
                        if (age <= 86400000) d1++; if (age <= 7 * 86400000) d7++; if (age <= 30 * 86400000) d30++;
                    }
                    all.sort((a, b) => (b.created || 0) - (a.created || 0));
                    const last3 = all.slice(0, 3).map(x => String(x.title || x.id).slice(0, 18)).join(' | ');
                    return jinfo(ans('📊 会话统计', total + ' 个会话 / ' + folders.length + ' 个项目 · 24h ' + d1 + ' · 7天 ' + d7 + ' · 30天 ' + d30 + (last3 ? ' · 最近: ' + last3 : '')));
                }
                if (op === 'recent') {
                    const folders = scanDshSessions() || [];
                    const all = [];
                    for (const f of folders) for (const sv of (f.sessions || [])) all.push(sv);
                    all.sort((a, b) => (b.created || 0) - (a.created || 0));
                    const top = all.slice(0, 4).map((x, i) => (i + 1) + ') ' + String(x.title || ('会话 ' + String(x.id).slice(8, 14))).slice(0, 22) + ' ' + fmtT(new Date(x.created || 0)).slice(5, 16));
                    return jinfo(ans('📝 最近会话', top.join(' · ') || '没有会话'));
                }
                if (op === 'here') {
                    const snap = cubeNavigator.snapshot();
                    const pth = (snap.path || []).map(x => x.face + x.block).join(' > ') || '(根)';
                    const sel = snap.selectedSlot || {};
                    return jinfo(ans('📍 当前位置', (snap.nodeLabel || '未命名') + ' · 深度 ' + snap.depth + ' · 路径 ' + pth + ' · 光标 ' + snap.face + snap.selected + ' [' + String(sel.label || (sel.type === 'empty' ? '空' : '')).slice(0, 18) + ']'));
                }
                if (op === 'buffer') {
                    const slot = activeBufferSlot();
                    const ser = cubeNavigator ? cubeNavigator.serialize() : null;
                    const label = (ser && ser.meta && ser.meta.label) || ('槽' + slot);
                    const blocks = countTreeBlocks(ser);
                    const src = __newTreeFile || (slotMeta(slot) || {}).file || '';
                    let used = 0;
                    try { used = listBufferSlots().filter(x => x.hasContent).length; } catch (e) {}
                    return jinfo(ans('🗂 当前缓冲区', '槽' + slot + ' ' + String(label).slice(0, 26) + ' · ' + blocks + ' 块' + (src ? ' · 源 ' + relFromRoot(src).slice(0, 40) : ' · 无来源文件') + ' · 已用 ' + used + '/' + BUFFER_TOTAL));
                }
                if (op === 'cube') {
                    let running = false, mac = '', connected = false, name = '';
                    try {
                        if (IS_WIN) {
                            try { running = platform.procRunning('gan-ble.py'); } catch (e) {}
                            try { mac = String((CONFIG && (CONFIG.mac || CONFIG.defaultMac)) || '').toUpperCase(); } catch (e) {}
                            if (Date.now() - bleHeartbeat.ts < 20000 && bleHeartbeat.mac === mac) { connected = !!bleHeartbeat.connected; name = bleHeartbeat.name || ''; }
                        } else {
                            try { running = (execSync('pgrep -f gan-ble.py', { encoding: 'utf8' }).trim().length > 0); } catch (e) {}
                            try { mac = String((CONFIG && (CONFIG.mac || CONFIG.defaultMac)) || '').toUpperCase(); } catch (e) {}
                            try { const o = execSync('bluetoothctl info ' + ((CONFIG && (CONFIG.mac || CONFIG.defaultMac)) || ''), { encoding: 'utf8', timeout: 5000 }); connected = /Connected: yes/.test(o); const m = o.match(/Name: (.+)/); if (m) name = m[1].trim(); } catch (e) {}
                        }
                    } catch (e) {}
                    const model = String((CONFIG && CONFIG.deviceModels && CONFIG.deviceModels[mac]) || '');
                    return jinfo(ans('🧊 魔方状态', (connected ? '已连接 ' + (name || '') + (model ? ' (' + model + ')' : '') : '未连接') + ' · MAC ' + (mac || '-') + ' · BLE 进程 ' + (running ? '运行' : '未运行')));
                }
                if (op === 'system') {
                    const os = require('os');
                    const cpus = os.cpus() || [];
                    let user = ''; try { user = os.userInfo().username; } catch (e) {}
                    const gb = (x) => (x / 1073741824).toFixed(1);
                    const dur = (s) => { s = Math.floor(s); const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return (d ? d + '天' : '') + h + '小时' + m + '分'; };
                    let ip = ''; try { const nifs = os.networkInterfaces(); for (const k of Object.keys(nifs)) { for (const a of (nifs[k] || [])) { if (a.family === 'IPv4' && !a.internal) { ip = a.address; break; } } if (ip) break; } } catch (e) {}
                    return jinfo(ans('🖥 电脑信息', (os.hostname() || '') + (user ? ' / ' + user : '') + ' · ' + os.platform() + '/' + os.arch() + ' · Node ' + process.version + ' · ' + cpus.length + ' 核 · 内存 ' + gb(os.totalmem() - os.freemem()) + '/' + gb(os.totalmem()) + ' GB · 开机 ' + dur(os.uptime()) + (ip ? ' · IP ' + ip : '')));
                }
                if (op === 'server') {
                    const dur = (s) => { s = Math.floor(s); const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return (d ? d + '天' : '') + h + '小时' + m + '分'; };
                    let wsN = 0; try { wsN = wss.clients.size; } catch (e) {}
                    return jinfo(ans('🌐 服务信息', '端口 ' + (PORT || 8765) + ' · 运行 ' + dur(process.uptime()) + ' · 模式 ' + uiMode + ' · 槽 ' + activeBufferSlot() + ' · WS 客户端 ' + wsN + ' · PID ' + process.pid));
                }
                if (op === 'files') {
                    let files = [];
                    try { files = listTreeBuffers() || []; } catch (e) {}
                    let blocks = 0; for (const f of files) blocks += (f.blocks || 0);
                    const top = files.slice().sort((a, b) => (b.blocks || 0) - (a.blocks || 0)).slice(0, 4).map(f => f.name + '(' + (f.blocks || 0) + ')').join(' · ');
                    return jinfo(ans('🌳 树文件', files.length + ' 个文件 · 共 ' + blocks + ' 块 · 最大: ' + top));
                }
                if (op === 'help') {
                    return jinfo(ans('❓ 说明', '常用信息: 执行方块即查一次, 结果显示为提示条; 长答案点提示条可打开分页阅读。源文件 exports/dsh-info.json · 路由 /api/info/* · 内存诊断 /api/info/mem (rss/heap/WS/缓存)'));
                }
                return jinfo({ ok: false, error: '未知信息项: ' + op });
            } catch (e) {
                return jinfo({ ok: false, error: e.message });
            }
        })();
        return;
    }

    if (req.method === 'GET' && req.url === '/api/dsh/sessions') {
        const folders = scanDshSessions();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, folders, total: folders.reduce((a, f) => a + f.sessions.length, 0) }));
        return;
    }

    // 🎯 切换到指定 DSH 会话 (会话树里每个方块用这个): GET /api/dsh/switch?id=session-...
    if (req.method === 'GET' && req.url && req.url.indexOf('/api/dsh/switch') === 0) {
        let sid = '';
        try { sid = new URL(req.url, 'http://x').searchParams.get('id') || ''; } catch (e) {}
        if (!/^session-[0-9a-f-]+$/i.test(sid)) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: false, error: 'bad session id' }));
            return;
        }
        broadcast({ type: 'dsh-open', id: sid });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, id: sid, answer: '✓ 已切换会话' }));
        console.log('[DSH-SWITCH] → ' + sid);
        return;
    }

    // 🔁 DSH 会话循环切换 (上一个 / 下一个): 广播给 DSH 客户端插件, 由它调 uiWorkspace.openSession()
    //    GET /api/dsh/cycle?dir=prev|next
    if (req.method === 'GET' && req.url && req.url.indexOf('/api/dsh/cycle') === 0) {
        let dir = 'next';
        try { dir = (new URL(req.url, 'http://x').searchParams.get('dir') === 'prev') ? 'prev' : 'next'; } catch (e) {}
        broadcast({ type: 'dsh-cycle', dir: dir });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, dir: dir, answer: dir === 'prev' ? '⬆ 上一个会话' : '⬇ 下一个会话' }));
        console.log('[DSH-CYCLE] ' + dir + ' → 已广播 (由 DSH 插件客户端切换会话)');
        return;
    }

    // 🎯 焦点到 DSH: 把 DSH 窗口抬到前台 + WS 通知插件把焦点落到输入框 (dsh-focus → 插件 restore())
    //    方块 action = /api/dsh/focus
    if ((req.method === 'GET' || req.method === 'POST') && req.url && req.url.split('?')[0] === '/api/dsh/focus') {
        let _act = null;
        try { _act = activateWindowBy('dsh'); } catch (e) { _act = { error: e.message }; }
        broadcast({ type: 'dsh-focus' });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, answer: '🎯 焦点 → DSH', win: (_act && (_act.ok ? _act.name || 'ok' : _act.error || 'fail')) || '' }));
        console.log('[DSH-FOCUS] → 已广播 dsh-focus; 窗口激活 ' + JSON.stringify(_act || null));
        return;
    }

    // 在 cube 树里按 action 前缀找挂载块
    function findMountSlot(actionExact) {
        let hit = null;
        (function walk(node) {
            if (hit || !node || !node.faces) return;
            for (const fk of ['U', 'D', 'F', 'B', 'R', 'L']) {
                for (const sl of node.faces[fk] || []) {
                    if (!sl) continue;
                    if (String(sl.action || '').trim() === actionExact) { hit = sl; return; }
                    if (sl.sub) walk(sl.sub);
                    if (hit) return;
                }
            }
        })(cubeNavigator ? cubeNavigator.exportNavState().root : cubeTreeRoot);   // 走导航器活跃根 (可能与 cubeTreeRoot 分叉)
        return hit;
    }

    // ── 浏览器 API (CDP, 标签即会话) ──
    if (req.url && req.url.indexOf('/api/browser') === 0) {
        const joutB = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        // 🌐 无 ID: /api/browser/here/<op> → 解析当前所在标签 (与 dsh here 同机制)
        const mBHere = req.url.match(/^\/api\/browser\/here\/(open|reload|screenshot|close|eval|activate)$/i);
        if (mBHere && !req.url.match(/^\/api\/browser\/t\//i)) {
            const cur = currentBrowserTab();
            if (!cur) { joutB({ error: '当前不在任何浏览器标签下 (需在标签方块的子体中执行)' }, 400); return; }
            req.url = '/api/browser/t/' + cur.id + '/' + mBHere[1];
            console.log('[BROWSER-HERE] ' + mBHere[1] + ' → 标签 ' + cur.id + ' (' + cur.label + ')');
        }
        const mB = req.url.match(/^\/api\/browser\/t\/([0-9a-f-]+)\/(open|reload|screenshot|close|eval)$/i);
        if (mB) {
            if (!isLocalReq(req)) { joutB({ error: '仅限本机调用' }, 403); return; }
            const tid = mB[1], op = mB[2];
            (async () => {
                try {
                    if (!(await cdpUp())) throw new Error('浏览器 CDP 未就绪');
                    const tabs = await cdpTabs();
                    const tab = tabs.find(t => t.id === tid);
                    if (!tab) { joutB({ error: '标签不存在(可能已关闭), 请刷新挂载' }, 404); return; }
                    if (op === 'close') {
                        await new Promise((resolve, reject) => {
                            require('http').get({ host: '127.0.0.1', port: BROWSER_CDP.port, path: '/json/close/' + tid }, res => { res.resume(); resolve(); }).on('error', reject);
                        });
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '浏览器', op, answer: '✓ 标签已关闭, 子体已同步' });
                        const rb = await rebuildBrowserMount();
                        joutB({ ok: true, op, tabs: rb ? rb.tabs : null });
                        return;
                    }
                    const ws = tab.webSocketDebuggerUrl;
                    if (op === 'open') {
                        let body = ''; req.on('data', c => body += c);
                        req.on('end', async () => {
                            try { const b = JSON.parse(body || '{}'); const url2 = (b.prompt || '').trim();
                                if (!url2) { joutB({ error: 'need prompt (url)' }, 400); return; }
                                await cdpCall(ws, 'Page.navigate', { url: url2 });
                                broadcast({ type: 'nav', ev: 'dsh-answer', title: '🌐', op, answer: '✓ 已打开 ' + url2.slice(0, 60) });
                                joutB({ ok: true, op, url: url2 });
                            } catch (e) { joutB({ error: e.message }, 500); }
                        });
                        return;
                    }
                    if (op === 'reload') { await cdpCall(ws, 'Page.reload', {}); broadcast({ type: 'nav', ev: 'dsh-answer', title: '🌐', op, answer: '✓ 已刷新' }); joutB({ ok: true, op }); return; }
                    if (op === 'screenshot') {
                        const r = await cdpCall(ws, 'Page.captureScreenshot', { format: 'png' });
                        const f = IS_WIN ? platform.tmpFile('cube-tab-' + tid.slice(0, 8) + '-' + Date.now() + '.png') : '/tmp/cube-tab-' + tid.slice(0, 8) + '-' + Date.now() + '.png';
                        require('fs').writeFileSync(f, Buffer.from(r.data, 'base64'));
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🌐', op, answer: '✓ 截图: ' + f });
                        joutB({ ok: true, op, file: f }); return;
                    }
                    if (op === 'eval') {
                        let body = ''; req.on('data', c => body += c);
                        req.on('end', async () => {
                            try { const b = JSON.parse(body || '{}'); const js = (b.prompt || '').trim();
                                if (!js) { joutB({ error: 'need prompt (js)' }, 400); return; }
                                const r = await cdpCall(ws, 'Runtime.evaluate', { expression: js, returnByValue: true });
                                const out = r.result ? (r.result.value !== undefined ? JSON.stringify(r.result.value) : (r.result.description || '')) : '';
                                broadcast({ type: 'nav', ev: 'dsh-answer', title: '🌐JS', op, answer: String(out).slice(0, 200) });
                                joutB({ ok: true, op, result: out });
                            } catch (e) { joutB({ error: e.message }, 500); }
                        });
                        return;
                    }
                    joutB({ error: 'unknown op' }, 404);
                } catch (e) { joutB({ error: e.message }, 500); }
            })();
            return;
        }
        // 标签实时同步: 4秒轮询 CDP, 签名(顺序+标题+URL)变化才重建+广播
        let _tabSig = '';
        async function browserSyncTabs(force) {
            try {
                if (!(await cdpUp())) {
                    if (_tabSig !== '') {
                        _tabSig = '';
                        const ms = findMountSlot('/api/browser');
                        if (ms) { applyBrowserSubtree(ms); saveCubeTree(); broadcast({ type: 'cube-tree-refresh' }); }
                    }
                    return;
                }
                let tabs = await cdpTabs();
                tabs = stableOrderTabs(tabs);
                // 签名只看ID集合: 标题变化不重建 (避免浏览时反复重建子树, 干扰导航/书签)
                const sig = JSON.stringify(tabs.map(t => t.id));
                if (force || sig !== _tabSig) {
                    _tabSig = sig;
                    const ms = findMountSlot('/api/browser');
                    console.log('[BROWSER-SYNC] 变化 → 重建 (挂载块' + (ms ? '找到' : '未找到') + ')');
                    if (ms) {
                        await applyBrowserTabsRaw(ms, tabs);
                        saveCubeTree();
                        broadcast({ type: 'cube-tree-refresh' });
                    }
                }
            } catch (e) {}
        }
        if (!global.__browserSyncFn) global.__browserSyncFn = browserSyncTabs;
        // ── 终端同步: tmux 会话/窗口变化 → 重建 ──
        let _termSig = '';
        async function terminalSync() {
            const ss = await tmuxSessionsAsync();   // ⚡ 异步 (原 execSync 卡事件循环)
            let sig = ss.join(',');
            for (const n of ss) {
                const w = await shRunAsync("tmux list-windows -t " + shq(n) + " -F '#I|#W'", 3000);
                if (w !== null) sig += '|' + w.replace(/\s+/g, '');
            }
            if (sig !== _termSig) {
                const first = _termSig === '';
                _termSig = sig;
                const ms = findMountSlot('/api/terminal');
                if (ms && !first) {
                    applyTerminalSubtree(ms); saveCubeTree();
                    broadcast({ type: 'cube-tree-refresh' });
                    console.log('[TERM-SYNC] 终端子树已重建');
                }
            }
        }
        // ── dsh 同步: 会话目录变化 → 重建 ──
        let _dshSig = '';
        async function dshSync() {
            const sdir = path.join(platform.homeDir(), '.dsh', 'sessions');
            let sig = '';
            try {
                const parts = [];
                for (const d of fs.readdirSync(sdir)) {
                    let sds = [];
                    try { sds = fs.readdirSync(path.join(sdir, d)).filter(x => x.startsWith('session-')).sort(); } catch (e) {}
                    if (sds.length) parts.push(d + ':' + sds.join(','));
                }
                sig = parts.join('|');
            } catch (e) {}
            if (sig !== _dshSig) {
                const first = _dshSig === '';
                _dshSig = sig;
                const ms = findMountSlot('/api/dsh');
                if (ms && !first) {
                    applyDshSubtree(ms); saveCubeTree();
                    broadcast({ type: 'cube-tree-refresh' });
                    console.log('[DSH-SYNC] 轮询同步会话子树');
                }
            }
        }
        // ── emacs 同步: daemon 活性 + 缓冲区列表变化 → 重建 ──
        async function emacsSync() {
            // 🔌 没有 /api/emacs 挂载块 → 整个跳过 (连探测都不做)
            let ms = null;
            try { ms = findMountSlot('/api/emacs'); } catch (e) {}
            if (!ms) return;
            // 未启用也渲染一次 (显示"🔌 已禁用 + 启用/启动 daemon"方块)
            if (!emacsEnabled()) {
                if (_emacsSig !== 'disabled') { _emacsSig = 'disabled'; applyEmacsSubtree(ms); saveCubeTree(); broadcast({ type: 'cube-tree-refresh' }); }
                return;
            }
            if (emacsCircuitOpen()) {
                if (_emacsSig !== 'circuit') { _emacsSig = 'circuit'; applyEmacsSubtree(ms); saveCubeTree(); broadcast({ type: 'cube-tree-refresh' }); }
                return;
            }
            const st = await emacsStatus(false);            // 非阻塞探测 (socket 400ms, 缓存 3s)
            let sig = st.alive ? 'alive' : 'dead';
            if (st.alive) {
                const bb = await emacsBuffers();            // spawn+超时, 单飞 (已过滤 dired)
                if (bb.busy) return;                        // 有别的 emacs 调用在飞 → 本轮不动
                await emacsBookmarks();                     // 📑 书签
                if (!__emacsCache.cmdFlags) {                // ✅ M-x 目录可用性校验 (一次即可)
                    const _names = [];
                    for (const [g, items] of EMACS_MX_GROUPS) for (const it of items) _names.push(it[1]);
                    const ck = await emacsCheckCommands(_names);
                    if (ck.flags && ck.flags.length === _names.length) __emacsCache.cmdFlags = ck.flags;
                }
                sig = bb.error ? ('dead:' + String(bb.error).slice(0, 20)) : ('alive:' + (bb.list || []).join(',') + '|bm' + (__emacsCache.bookmarks || []).length);
            }
            if (sig !== _emacsSig) {
                const first = _emacsSig === '';
                _emacsSig = sig;
                if (!first) { applyEmacsSubtree(ms); saveCubeTree(); broadcast({ type: 'cube-tree-refresh' }); console.log('[EMACS-SYNC] 子树已重建 (' + sig.slice(0, 40) + ')'); }
            }
        }
        if (!global.__apiSyncFns || !global.__apiSyncFns.length) {
            global.__apiSyncFns = [browserSyncTabs, terminalSync, dshSync, emacsSync];
            console.log('[API-SYNC] 4s轮询已注册: browser/terminal/dsh/emacs');
        }
        // 重建浏览器挂载块的标签子体 (open/close 后自动同步)
        async function rebuildBrowserMount() {
            const mslot = findMountSlot('/api/browser');
            if (!mslot) return null;
            applyBrowserSubtree(mslot);
            let tabs = await cdpTabs();
            tabs = stableOrderTabs(tabs);
            await applyBrowserTabsRaw(mslot, tabs);
            _tabSig = JSON.stringify(tabs.map(t => t.id));   // ⚠️ 必须与 browserSyncTabs 同格式(ID-only), 否则每 4s 误判变化 → 全树重建死循环
            saveCubeTree();
            broadcast({ type: 'cube-tree-refresh' });
            broadcast({ type: 'nav', ev: 'browser-tabs', tabs: tabs.length, nav: cubeNavigator.snapshot() });
            return { tabs: tabs.length };
        }
        if ((req.method === 'GET' || req.method === 'POST') && req.url === '/api/browser/restart-debug') {
            if (!isLocalReq(req)) { joutB({ error: '仅限本机调用' }, 403); return; }
            (async () => {
                try {
                    try { if (IS_WIN) platform.killAll('chrome'); else shRun('pkill -9 chrome', 3000); } catch (e) {}
                    for (let i = 0; i < 15 && chromeRunning(); i++) await new Promise(r => setTimeout(r, 600));
                    require('child_process').spawn(BROWSER_CDP.bin, ['--remote-debugging-port=' + BROWSER_CDP.port, '--user-data-dir=' + BROWSER_CDP.userDir, '--no-first-run', '--restore-last-session=true'], { detached: true, stdio: 'ignore', env: process.env }).unref();
                    let up = false;
                    for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 1000)); if (await cdpUp()) { up = true; break; } }
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: '浏览器', op: 'restart', answer: up ? '✓ Chrome已带调试端口启动' : '× 启动超时' });
                    joutB({ ok: up, alive: up });
                } catch (e) { joutB({ error: e.message }, 500); }
            })();
            return;
        }
        if (req.method === 'GET' && req.url === '/api/browser/refresh') {
            (async () => {
                try {
                    const r2 = await rebuildBrowserMount();
                    if (!r2) { joutB({ error: '未找到 /api/browser 挂载块' }, 404); return; }
                    joutB({ ok: true, tabs: r2.tabs });
                } catch (e) { joutB({ error: e.message }, 500); }
            })();
            return;
        }
        const mBA = req.url.match(/^\/api\/browser\/t\/([0-9a-f-]+)\/activate$/i);
        if (mBA && req.method === 'GET') {
            (async () => {
                try {
                    if (!(await cdpUp())) throw new Error('CDP 未就绪');
                    const tabs = await cdpTabs();
                    const tab = tabs.find(t => t.id === mBA[1]);
                    if (!tab) throw new Error('标签不存在, 请刷新');
                    // Target.activateTarget (浏览器级) — 唯一可靠的标签切换通道
                    const ver = await new Promise((resolve, reject) => {
                        require('http').get({ host: '127.0.0.1', port: BROWSER_CDP.port, path: '/json/version' }, res => { let b = ''; res.on('data', c => b += c); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); }).on('error', reject);
                    });
                    await cdpCall(ver.webSocketDebuggerUrl, 'Target.activateTarget', { targetId: tab.id });
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: '🌐', op: 'activate', answer: '✓ 已切到前台: ' + String(tab.title || tab.url).slice(0, 40) });
                    try { activateWindowBy('browser'); } catch (e) {}   // 🪟 切到浏览器 → 系统焦点跟过去
                    joutB({ ok: true });
                } catch (e) { joutB({ error: e.message }, 500); }
            })();
            return;
        }
        if (req.method === 'GET' && (req.url === '/api/browser' || req.url === '/api/browser/tabs')) {
            (async () => {
                const up = await cdpUp();
                let tabs = [];
                if (up) { try { tabs = stableOrderTabs(await cdpTabs()); } catch (e) {} }
                joutB({ ok: true, cdp: up, count: tabs.length, tabs: tabs.map(t => ({ id: t.id, title: String(t.title || '').slice(0, 40), url: t.url })) });
            })();
            return;
        }
        if (req.method === 'POST' && req.url === '/api/browser/open') {
            let body = ''; req.on('data', c => body += c);
            req.on('end', async () => {
                try {
                    const b = JSON.parse(body || '{}'); const u = (b.prompt || '').trim();
                    if (!u) { joutB({ error: 'need prompt (url)' }, 400); return; }
                    if (!(await browserEnsureCdp())) throw new Error('浏览器启动中, 请稍候重试 (等待超时30s)');
                    await new Promise((resolve, reject) => {
                        require('http').request({ host: '127.0.0.1', port: BROWSER_CDP.port, path: '/json/new?' + encodeURIComponent(u), method: 'PUT' }, res => { res.resume(); resolve(); }).on('error', reject).end();
                    });
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: '🌐', op: 'open', answer: '✓ 新标签: ' + u.slice(0, 60) });
                    await rebuildBrowserMount();
                    joutB({ ok: true, url: u });
                } catch (e) { joutB({ error: e.message }, 500); }
            });
            return;
        }
    }

    // ── 终端 API (tmux 会话 + 命令带回显) ──
    if (req.url && req.url.indexOf('/api/terminal') === 0) {
        const joutT = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        if (req.method === 'GET' && req.url === '/api/terminal') {
            const ss = tmuxSessions();
            joutT({ ok: true, sessions: ss });
            return;
        }
        // ➕ 新建 tmux 会话 (prompt=会话名, 可空自动编号)
        if (req.method === 'POST' && req.url === '/api/terminal/new') {
            let _nb = ''; req.on('data', c => _nb += c);
            req.on('end', () => {
                try {
                    let b = {}; try { b = JSON.parse(_nb || '{}'); } catch (e) {}
                    let name = termSanitizeName(b.prompt || b.name || '');
                    if (!name) name = termPkgName();                       // 📌 标记方块名 / ⏱ 时间ID
                    name = termUniqueName(name, tmuxSessions());            // 重名自动 -2/-3
                    if (tmuxSessions().indexOf(name) >= 0) { joutT({ error: '会话已存在: ' + name, sessions: tmuxSessions() }, 409); return; }
                    shRun('tmux new-session -d -s ' + shq(name) + ' -c ' + process.env.HOME, 4000);
                    try { const ms = findMountSlot('/api/terminal'); if (ms) { applyTerminalSubtree(ms); saveCubeTree(); broadcast({ type: 'cube-tree-refresh' }); } } catch (e) {}
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: 'terminal', op: 'new', answer: '➕ 已创建会话 ' + name + ' (终端树已刷新)' });
                    joutT({ ok: true, session: name, sessions: tmuxSessions() });
                } catch (e) { joutT({ error: e.message }, 500); }
            });
            return;
        }
        // ➕ 在会话里新建 tmux 窗口 (prompt=窗口名, 可空 → 标记方块名/时间ID)
        const mTWN = req.url.match(/^\/api\/terminal\/s\/([^/]+)\/w-new$/);
        if (req.method === 'POST' && mTWN) {
            let _wb = ''; req.on('data', c => _wb += c);
            req.on('end', () => {
                try {
                    const sess = decodeURIComponent(mTWN[1]);
                    let b = {}; try { b = JSON.parse(_wb || '{}'); } catch (e) {}
                    let wname = termSanitizeName(b.prompt || b.name || '');
                    if (!wname) wname = termPkgName();
                    const ex = shRun('tmux list-windows -t ' + shq(sess) + " -F '#W'", 4000).split('\n').filter(Boolean);
                    wname = termUniqueName(wname, ex);
                    shRun('tmux new-window -t ' + shq(sess) + ' -n ' + shq(wname) + ' -c ' + process.env.HOME, 4000);
                    try { const ms = findMountSlot('/api/terminal'); if (ms) { applyTerminalSubtree(ms); saveCubeTree(); broadcast({ type: 'cube-tree-refresh' }); } } catch (e) {}
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: 'terminal', op: 'w-new', answer: '➕ 已新建窗口 ' + wname + ' @ ' + sess });
                    joutT({ ok: true, session: sess, window: wname });
                } catch (e) { joutT({ error: e.message }, 500); }
            });
            return;
        }
        // ⤴ 切换 tmux 客户端到某会话 (块 action 带 ?名字, 或 prompt=会话名)
        if (req.method === 'POST' && req.url.indexOf('/api/terminal/switch') === 0) {
            let _sb = ''; req.on('data', c => _sb += c);
            req.on('end', () => {
                try {
                    let b = {}; try { b = JSON.parse(_sb || '{}'); } catch (e) {}
                    let name = String(b.prompt || b.session || '').trim();
                    try { const _q = new URL(req.url, 'http://x').searchParams.get('_') || ''; const _q2 = (req.url.split('?')[1] || ''); if (_q2) name = decodeURIComponent(_q2); } catch (e) {}   // ?名字

                    if (!name || tmuxSessions().indexOf(name) < 0) { joutT({ error: '会话不存在: ' + (name || '(空)'), sessions: tmuxSessions() }, 404); return; }
                    let out = '';
                    try {
                        const client = shRun("tmux list-clients -F '#{client_tty}'", 3000).split('\n').filter(Boolean)[0] || '';
                        out = client ? shRun('tmux switch-client ' + (client ? '-c ' + shq(client) : '') + ' -t ' + shq(name), 4000) : shRun('tmux attach-session -t ' + shq(name) + ' -d', 4000);
                    } catch (e) { out = e.message; }
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: 'terminal', op: 'switch', answer: (out && out.indexOf('error') >= 0 ? '× ' + out : '⤴ 已切到会话 ' + name) });
                    try { activateWindowBy('terminal'); } catch (e) {}   // 🪟 切到终端 → 系统焦点跟过去
                    joutT({ ok: true, session: name, output: out.trim() });
                } catch (e) { joutT({ error: e.message }, 500); }
            });
            return;
        }
        // ⏎ 回车: 发送 Enter 到最近活动的 tmux 面板
        if (req.method === 'POST' && req.url === '/api/terminal/enter') {
            try {
                const line = shRun("tmux list-panes -a -F '#{pane_last_activity} #{session_name}:#{window_index}.#{pane_index}'", 4000).split('\n').filter(Boolean).sort((a, b) => Number(b.split(' ')[0]) - Number(a.split(' ')[0]))[0];
                if (!line) { joutT({ error: '无 tmux 面板' }, 404); return; }
                const target = line.split(' ')[1];
                shRun('tmux send-keys -t ' + shq(target) + ' Enter', 4000);
                broadcast({ type: 'nav', ev: 'dsh-answer', title: 'terminal', op: 'enter', answer: '⏎ 已发送回车 → ' + target });
                joutT({ ok: true, target: target });
            } catch (e) { joutT({ error: e.message }, 500); }
            return;
        }
        // 删除 tmux 会话 (prompt=会话名; 不存在则列出现有会话)
        if (req.method === 'POST' && req.url === '/api/terminal/kill') {
            let _kb = ''; req.on('data', c => _kb += c);
            req.on('end', () => {
                try {
                    let b = {}; try { b = JSON.parse(_kb || '{}'); } catch (e) {}
                    const name = String(b.prompt || b.session || '').trim();
                    const ss = tmuxSessions();
                    if (!name || ss.indexOf(name) < 0) {
                        joutT({ error: '会话不存在: ' + (name || '(空)'), sessions: ss }, 404);
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: 'terminal', op: 'kill', answer: 'x 会话不存在: ' + (name || '(空)') + ' · 现有: ' + ss.join(' ') });
                        return;
                    }
                    shRun('tmux kill-session -t ' + shq(name), 4000);
                    try { const ms = findMountSlot('/api/terminal'); if (ms) { applyTerminalSubtree(ms); saveCubeTree(); broadcast({ type: 'cube-tree-refresh' }); } } catch (e) {}
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: 'terminal', op: 'kill', answer: '已删除会话 ' + name + ' (剩 ' + tmuxSessions().join(' ') + ')' });
                    joutT({ ok: true, killed: name, sessions: tmuxSessions() });
                } catch (e) { joutT({ error: e.message }, 500); }
            });
            return;
        }
        if (req.method === 'GET' && req.url === '/api/terminal/refresh') {
            try {
                const mslot = findMountSlot('/api/terminal');
                if (!mslot) { joutT({ error: '未找到 /api/terminal 挂载块' }, 404); return; }
                const st = applyTerminalSubtree(mslot);
                saveCubeTree();
                broadcast({ type: 'cube-tree-refresh' });
                broadcast({ type: 'nav', ev: 'dsh-answer', title: 'terminal', op: 'refresh', answer: st });
                joutT({ ok: true, status: st });
            } catch (e) { joutT({ error: e.message }, 500); }
            return;
        }
        const mTW = req.url.match(/^\/api\/terminal\/s\/([^/]+)\/w\/([^/]+)\/(switch|screen|keys)$/);
        if (mTW) {
            if (!isLocalReq(req)) { joutT({ error: '仅限本机调用' }, 403); return; }
            const tname = decodeURIComponent(mTW[1]), widx = decodeURIComponent(mTW[2]), wop = mTW[3];
            try {
                const target = shq(tname) + ':' + shq(widx).replace(/'/g, '');
                if (wop === 'switch') {
                    // 切换窗口 = 搬动【附着的客户端】到 name:idx (select-window 只改会话内部记录, 用户看不到)
                    let _out = '';
                    try {
                        const _cli = shRun("tmux list-clients -F '#{client_tty}'", 3000).split('\n').filter(Boolean)[0] || '';
                        _out = _cli
                            ? shRun('tmux switch-client -c ' + shq(_cli) + ' -t ' + shq(tname + ':' + widx), 5000)
                            : shRun('tmux select-window -t ' + shq(tname + ':' + widx), 5000);   // 无附着客户端时退回
                    } catch (e) { _out = e.message; }
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: 'terminal', op: 'switch-window', answer: (_out && String(_out).indexOf('error') >= 0 ? '× ' + _out : '🪟 已切到窗口 ' + tname + ':' + widx) });
                    joutT({ ok: true, switched: tname + ':' + widx, output: String(_out || '').trim() });
                    return;
                }
                if (wop === 'screen') { joutT({ ok: true, screen: shRun('tmux capture-pane -p -t ' + shq(tname + ':' + widx), 6000).slice(-8000) }); return; }
                if (wop === 'keys') {
                    if (req.method !== 'POST') { joutT({ error: 'need POST {"prompt":"keys"}' }, 400); return; }
                    let body = ''; req.on('data', c => body += c);
                    req.on('end', () => {
                        try {
                            const b = JSON.parse(body || '{}'); const val = (b.prompt || '').trim();
                            if (!val) { joutT({ error: 'need prompt' }, 400); return; }
                            shRun('tmux send-keys -t ' + shq(tname + ':' + widx) + ' ' + val.split(/\s+/).map(shq).join(' '), 6000);
                            joutT({ ok: true, sent: val });
                        } catch (e) { joutT({ error: e.message }, 500); }
                    });
                    return;
                }
            } catch (e) { joutT({ error: e.message }, 500); return; }
        }
        const mT2 = req.url.match(/^\/api\/terminal\/s\/([^/]+)\/(run|screen|windows)$/);
        if (mT2) {
            if (!isLocalReq(req)) { joutT({ error: '仅限本机调用' }, 403); return; }
            const name = decodeURIComponent(mT2[1]), op = mT2[2];
            try {
                if (op === 'screen') { joutT({ ok: true, screen: shRun('tmux capture-pane -p -t ' + shq(name), 6000).slice(-8000) }); return; }
                if (op === 'windows') { joutT({ ok: true, windows: shRun('tmux list-windows -t ' + shq(name), 6000).split('\n').filter(Boolean) }); return; }
                if (op === 'run') {
                    if (req.method !== 'POST') { joutT({ error: 'need POST {"prompt":"cmd"}' }, 400); return; }
                    let body = ''; req.on('data', c => body += c);
                    req.on('end', () => {
                        try {
                            const b = JSON.parse(body || '{}'); const cmd = (b.prompt || '').trim();
                            if (!cmd) { joutT({ error: 'need prompt (命令)' }, 400); return; }
                            shRun('tmux send-keys -t ' + shq(name) + ' -l ' + shq(cmd), 6000);
                            shRun('tmux send-keys -t ' + shq(name) + ' Enter', 1000);
                            const wait = Number(b.wait) > 0 ? Math.min(Number(b.wait), 10) : 1.5;
                            setTimeout(() => {
                                try {
                                    const out = shRun('tmux capture-pane -p -t ' + shq(name), 6000).split('\n').filter(x => x.trim()).slice(-15).join('\n');
                                    broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥' + name, op: 'run', answer: String(cmd + ' → ' + out).slice(0, 300) });
                                    joutT({ ok: true, cmd, output: out });
                                } catch (e) { joutT({ error: e.message }, 500); }
                            }, wait * 1000);
                        } catch (e) { joutT({ error: e.message }, 500); }
                    });
                    return;
                }
            } catch (e) { joutT({ error: e.message }, 500); return; }
        }
    }

    // ── tui(tmux) / emacs 通用 API ──
    if (req.url && req.url.indexOf('/api/tui') === 0) {
        const local = isLocalReq(req);
        const jout = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        if (req.method === 'GET' && req.url === '/api/tui') {
            const ss = tmuxSessions();
            jout({ ok: true, running: ss.length > 0, sessions: ss });
            return;
        }
        const mT = req.url.match(/^\/api\/tui\/s\/([^/]+)\/(capture|windows|keys|type)$/);
        if (mT) {
            if (!local) { jout({ error: '仅限本机调用 (安全限制)' }, 403); return; }
            const name = decodeURIComponent(mT[1]), op = mT[2];
            try {
                if (op === 'capture') { jout({ ok: true, screen: shRun('tmux capture-pane -p -t ' + shq(name), 6000).slice(-8000) }); return; }
                if (op === 'windows') { jout({ ok: true, windows: shRun('tmux list-windows -t ' + shq(name), 6000).split('\n').filter(Boolean) }); return; }
                // keys/type 需要 POST body
                if (req.method !== 'POST') { jout({ error: 'need POST {"prompt":"..."}' }, 400); return; }
                let body = ''; req.on('data', c => body += c);
                req.on('end', () => {
                    try {
                        const b = JSON.parse(body || '{}'); const val = (b.prompt || '').trim();
                        if (!val) { jout({ error: 'need prompt' }, 400); return; }
                        if (op === 'type') shRun('tmux send-keys -t ' + shq(name) + ' -l ' + shq(val) + ' Enter', 6000);
                        else shRun('tmux send-keys -t ' + shq(name) + ' ' + val.split(/\s+/).map(shq).join(' '), 6000);
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '📺' + name, op, answer: '✓ 已发送: ' + val.slice(0, 60) });
                        jout({ ok: true, sent: val });
                    } catch (e) { jout({ error: e.message }, 500); }
                });
                return;
            } catch (e) { jout({ error: e.message }, 500); return; }
        }
    }
    // ════════ 🖥 emacs here 路由 (无 ID, 同 /api/browser/here 机制) ════════
    // 🎯 /api/emacs/fn/<id> — 功能型动作 (串好几步按键达成一件事)
    if (req.url && req.url.indexOf('/api/emacs/fn/') === 0) {
        const joutF = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        const mF = req.url.match(/^\/api\/emacs\/fn\/([a-z0-9_-]+)/i);
        if (!mF) { joutF({ error: 'bad fn id' }, 400); return; }
        if (!emacsEnabled()) { joutF({ error: 'emacs 集成已禁用' }, 400); return; }
        const f = findEmacsFunc(mF[1]);
        if (!f) { joutF({ error: '未知功能: ' + mF[1] }, 404); return; }
        const r = emacsRunSteps(f.steps);
        const msg = r.error ? ('× ' + r.error) : ('▶ ' + f.label + ' (tmux ' + r.pane + ')');
        console.log('[EMACS-FN] ' + msg);
        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'fn', answer: msg });
        if (r.error) { joutF({ error: r.error }, 500); return; }
        joutF({ ok: true, fn: f.id, label: f.label, via: 'tmux', pane: r.pane, steps: r.steps });
        return;
    }

    if (req.url && req.url.indexOf('/api/emacs/here/') === 0) {
        const joutH = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        const mH = req.url.match(/^\/api\/emacs\/here\/(refresh|switch|content|eval|type|ret|other-window|new-buffer|kill-buffer|export|mx|bm-list|bm-set|bm-jump)(?:\?(.*))?$/);
        const _q = new URLSearchParams((mH && mH[2]) || '');
        if (mH) {
            const op = mH[1];
            if (!emacsEnabled()) { joutH({ error: 'emacs 集成已禁用 (点「▶ 启用 emacs 集成」)' }, 400); return; }
            const needPrompt = (op === 'eval' || op === 'type' || op === 'new-buffer');
            let body = ''; 
            const run = async (b) => {
                const cur = currentEmacsBuffer();
                const buf = cur ? cur.buf : '';
                const Q = emacsBufElisp(buf);
                const needBuf = (op !== 'refresh' && op !== 'new-buffer' && op !== 'mx' && op !== 'bm-list' && op !== 'bm-set' && op !== 'bm-jump');
                if (needBuf && !buf) { joutH({ error: '当前不在任何缓冲区块下 (先在 emacs 块里下钻选中一个 📋 缓冲区)' }, 400); return; }
                try {
            // ⌨ M-x / 📑 书签: 走 tmux 真实按键 (tmux 里看得见; 且完全兼容 M-x)
                    if (op === 'mx' || op === 'bm-list' || op === 'bm-set' || op === 'bm-jump') {
                        const _arg = String((b && b.prompt) || _q.get('cmd') || _q.get('name') || '').trim();
                        let _r;
                        if (op === 'mx') _r = emacsMxRun(_arg);
                        else if (op === 'bm-list') _r = emacsMxRun('bookmark-bmenu-list');
                        else if (op === 'bm-set') _r = emacsMxRun('bookmark-set', _arg);
                        else _r = _arg ? emacsMxRun('bookmark-jump', _arg) : { error: '需要书签名' };
                        const _m = _r.error ? ('× ' + _r.error) : ('⌨ M-x ' + _r.cmd + (_r.args ? ' → ' + _r.args : '') + ' (tmux ' + _r.pane + ')');
                        console.log('[EMACS-MX] ' + _m);
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: op, answer: _m });
                        joutH(_r.error ? { error: _r.error } : { ok: true, op: op, via: 'tmux', pane: _r.pane, cmd: _r.cmd, args: _r.args || '' });
                        return;
                    }
                    if (op === 'refresh') {
                        await emacsStatus(true); await emacsBuffers(); await emacsBookmarks();   // 📑 书签一并刷新
                        emacsRefreshTree('here/refresh');
                        joutH({ ok: true, alive: __emacsCache.alive, version: __emacsCache.version, buffers: (__emacsCache.buffers || []).length, err: __emacsCache.err || '' });
                        return;
                    }
                    if (op === 'switch') {
                        const r = await emacsEvalSafe('(condition-case _e (progn (switch-to-buffer ' + Q + ') (redisplay) (buffer-name)) (error (format "× %s" _e)))', 1500);
                        if (r.error) { joutH({ error: r.error }, 500); return; }
                        try { if (activateWindowBy('emacs').error) activateWindowBy('terminal'); } catch (e) {}   // 🪟 emacs 多在终端里
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'switch', answer: '⤴ 已切到缓冲区 ' + buf });
                        emacsRefreshTree('switch'); joutH({ ok: true, op: op, buffer: buf, result: String(r.out || '').slice(0, 120) });
                        return;
                    }
                    if (op === 'content') {
                        const r = await emacsEvalSafe('(with-current-buffer ' + Q + ' (buffer-substring-no-properties (point-min) (min (point-max) (+ (point-min) 3000))))', 1800);
                        if (r.error) { joutH({ error: r.error }, 500); return; }
                        const txt = String(r.out || '').replace(/^"|"$/g, '').replace(/\\n/g, '\n').replace(/\\"/g, '"');
                        // 写成方块子体 (下钻可读)
                        try {
                            const ms = findMountSlot('/api/emacs');
                            const p = navCursorPath();
                            const slot = cubeNavigator.getSlot(p);
                            if (slot) {
                                const E9 = () => { const a = []; for (let i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); return a; };
                                const c = { meta: { label: '内容 ' + buf, kind: 'root' }, faces: { U: E9(), D: E9(), F: E9(), B: E9(), R: E9(), L: E9() } };
                                const FL = ['U', 'D', 'F', 'B', 'R', 'L']; let fi = 0;
                                for (const ln of txt.split('\n').slice(0, 54)) {
                                    while (fi < FL.length && c.faces[FL[fi]].length && c.faces[FL[fi]].filter(x => x && x.label).length >= 9) fi++;
                                    if (fi >= FL.length) break;
                                    const A = c.faces[FL[fi]];
                                    let ix = -1; for (let i = 0; i < 9; i++) if (!A[i] || (!A[i].label && !A[i].action)) { ix = i; break; }
                                    if (ix < 0) { fi++; continue; }
                                    A[ix] = { type: 'action', label: (ln.replace(/\t/g, '  ').slice(0, 18) || '␣') };
                                }
                                slot.sub = slot.sub || { faces: { U: E9(), D: E9(), F: E9(), B: E9(), R: E9(), L: E9() } };
                                slot.sub.faces.D = slot.sub.faces.D || E9();
                                let ix2 = slot.sub.faces.D.findIndex(x => !x || (!x.label && !x.action));
                                if (ix2 < 0) { slot.sub.faces.D = E9(); ix2 = 0; }
                                slot.sub.faces.D[ix2] = { type: 'action', label: '📄 内容 (' + txt.split('\n').length + '行)', sub: c };
                                if (ms) applyEmacsSubtree(ms);
                                saveCubeTree(); broadcast({ type: 'cube-tree-refresh' });
                            }
                        } catch (e) { console.log('[EMACS] content 写块 × ' + e.message); }
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'content', answer: '👁 ' + buf + ' · ' + txt.split('\n').length + ' 行 (已写成子体)' });
                        joutH({ ok: true, op: op, buffer: buf, lines: txt.split('\n').length });
                        return;
                    }
                    if (op === 'eval') {
                        const code = String((b && b.prompt) || '').trim();
                        if (!code) { joutH({ error: '需要 elisp 表达式' }, 400); return; }
                        const r = await emacsEvalSafe('(condition-case _e (with-current-buffer ' + Q + ' ' + code + ') (error (format "× %s" _e)))', 1800);
                        if (r.error) { joutH({ error: r.error }, 500); return; }
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'eval', answer: '⚙ ' + buf + ' → ' + String(r.out || '').slice(0, 120) });
                        emacsRefreshTree('eval'); joutH({ ok: true, op: op, buffer: buf, result: String(r.out || '').slice(0, 300) });
                        return;
                    }
                    if (op === 'type') {
                        const txt = String((b && b.prompt) || '');
                        if (!txt) { joutH({ error: '需要插入的文本' }, 400); return; }
                        const r = await emacsEvalSafe('(with-current-buffer ' + Q + ' (goto-char (point-max)) (insert ' + emacsBufElisp(txt) + ') (buffer-size))', 1500);
                        if (r.error) { joutH({ error: r.error }, 500); return; }
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'type', answer: '✏️ 已插入 ' + txt.length + ' 字符 → ' + buf });
                        emacsRefreshTree('type'); joutH({ ok: true, op: op, buffer: buf, size: String(r.out || '') });
                        return;
                    }
                    if (op === 'new-buffer') {
                        const nm = String((b && b.prompt) || '').trim() || ('cube-' + Date.now().toString(36).slice(-5));
                        const r = await emacsEvalSafe('(condition-case _e (progn (switch-to-buffer (get-buffer-create ' + emacsBufElisp(nm) + ')) (buffer-name)) (error (format "× %s" _e)))', 1500);
                        if (r.error) { joutH({ error: r.error }, 500); return; }
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'new-buffer', answer: '➕ 已建缓冲区 ' + nm });
                        await emacsBuffers(); emacsRefreshTree('new-buffer'); joutH({ ok: true, op: op, buffer: nm });
                        return;
                    }
                    if (op === 'export') {
                        const r = await emacsEvalSafe('(with-current-buffer ' + Q + ' (buffer-substring-no-properties (point-min) (point-max)))', 2500);
                        if (r.error) { joutH({ error: r.error }, 500); return; }
                        const txt = String(r.out || '').replace(/^"|"$/g, '').replace(/\\n/g, '\n').replace(/\\"/g, '"');
                        const E9 = () => { const a = []; for (let i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); return a; };
                        const c = { meta: { label: '📝 ' + buf, kind: 'root' }, faces: { U: E9(), D: E9(), F: E9(), B: E9(), R: E9(), L: E9() } };
                        const FL = ['U', 'D', 'F', 'B', 'R', 'L']; let fi = 0;
                        for (const ln of txt.split('\n').slice(0, 600)) {
                            while (fi < FL.length && c.faces[FL[fi]].filter(x => x && x.label).length >= 9) fi++;
                            if (fi >= FL.length) break;
                            const A = c.faces[FL[fi]]; let ix = -1;
                            for (let i = 0; i < 9; i++) if (!A[i] || (!A[i].label && !A[i].action)) { ix = i; break; }
                            if (ix < 0) { fi++; continue; }
                            A[ix] = { type: 'action', label: (ln.replace(/\t/g, '  ').slice(0, 18) || '␣'), action: '!type:' + ln.slice(0, 200) };
                        }
                        const tree = { meta: { label: '📝 ' + buf, kind: 'root' }, faces: { U: E9(), D: E9(), F: E9(), B: E9(), R: E9(), L: E9() } };
                        tree.faces.U[0] = { type: 'action', label: '📝 ' + buf, sub: c };
                        const safe = String(buf).replace(/[^\w\u4e00-\u9fff-]/g, '-').slice(0, 24) || 'emacs';
                        const p2 = path.join(__dirname, 'exports');
                        const rel = 'exports/emacs-' + safe + '-' + Date.now() + '.json';
                        fs.writeFileSync(path.join(__dirname, rel), JSON.stringify({ label: '📝 ' + buf, tree: tree, ts: Date.now(), source: 'emacs:' + buf }, null, 1), 'utf8');
                        let list = readFileTable(); list = list.filter(x => x && x.file !== rel);
                        list.push({ file: rel, label: '📝 ' + buf, ts: Date.now(), group: 'emacs' });
                        fs.writeFileSync(path.join(__dirname, 'file-table.json'), JSON.stringify(list, null, 2), 'utf8');
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'export', answer: '📤 ' + buf + ' → ' + rel + ' (已登记文件表「emacs」组)' });
                        joutH({ ok: true, op: op, file: rel, lines: txt.split('\n').length });
                        return;
                    }
                    if (op === 'kill-buffer') {
                        const r0 = await emacsEvalSafe('(with-current-buffer ' + Q + ' (buffer-substring-no-properties (point-min) (point-max)))', 2000);
                        let backup = '';
                        if (r0.out) {
                            try {
                                const tdir = path.join(__dirname, 'exports', 'trash');
                                if (!fs.existsSync(tdir)) fs.mkdirSync(tdir, { recursive: true });
                                backup = path.join('exports', 'trash', Date.now() + '-emacs-' + String(buf).replace(/[^\w\u4e00-\u9fff-]/g, '-') + '.txt');
                                fs.writeFileSync(path.join(__dirname, backup), String(r0.out).replace(/^"|"$/g, '').replace(/\\n/g, '\n'), 'utf8');
                            } catch (e) {}
                        }
                        const r = await emacsEvalSafe('(condition-case _e (progn (kill-buffer ' + Q + ') "killed") (error (format "× %s" _e)))', 1500);
                        if (r.error) { joutH({ error: r.error }, 500); return; }
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'kill-buffer', answer: '🗑 已关闭 ' + buf + (backup ? ' · 备份 ' + backup : '') });
                        await emacsBuffers(); emacsRefreshTree('kill-buffer'); joutH({ ok: true, op: op, buffer: buf, backup: backup });
                        return;
                    }
                    if (op === 'ret' || op === 'other-window') {
                        const pane = tmuxEmacsPane();
                        if (pane) {
                            if (op === 'ret') tmuxKeys(pane, 'Enter'); else tmuxKeys(pane, 'C-x o');
                            broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: op, answer: (op === 'ret' ? '⏎ 回车' : '🖥 切窗口') + ' (tmux 按键)' });
                            joutH({ ok: true, op: op, via: 'tmux-keys' });
                            return;
                        }
                        const code = (op === 'ret')
                            ? '(with-current-buffer ' + Q + ' (goto-char (point-max)) (newline))'
                            : '(other-window 1)';
                        const r = await emacsEvalSafe('(condition-case _e (progn ' + code + ' "ok") (error (format "× %s" _e)))', 1500);
                        if (r.error) { joutH({ error: r.error }, 500); return; }
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: op, answer: (op === 'ret' ? '⏎ 回车' : '🖥 切窗口') });
                        emacsRefreshTree(op); joutH({ ok: true, op: op, via: 'elisp' });
                        return;
                    }
                    joutH({ error: 'unknown op' }, 404);
                } catch (e) { joutH({ error: e.message }, 500); }
            };
            if (req.method === 'POST') {
                req.on('data', c => body += c);
                req.on('end', () => { let b = {}; try { b = JSON.parse(body || '{}'); } catch (e) {} run(b); });
            } else run({});
            return;
        }
    }
    // ▶ 启用/停止 emacs 集成 · 启动 daemon
    if (req.url === '/api/emacs/enable' || req.url === '/api/emacs/disable') {
        const joutE = (o, c) => { res.writeHead(c || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(o)); };
        try {
            const cp2 = path.join(__dirname, 'config.json');
            const cfg = JSON.parse(fs.readFileSync(cp2, 'utf8'));
            cfg.emacsEnabled = (req.url === '/api/emacs/enable');
            fs.writeFileSync(cp2, JSON.stringify(cfg, null, 2), 'utf8');
            try { CONFIG.emacsEnabled = cfg.emacsEnabled; } catch (e) {}
            if (cfg.emacsEnabled) { emacsStatus(true).then(() => emacsRefreshTree('enable')); }
            else emacsRefreshTree('disable');
            broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'enable', answer: (cfg.emacsEnabled ? '✅ 已启用 emacs 集成' : '🔌 已禁用 emacs 集成') });
            joutE({ ok: true, emacsEnabled: cfg.emacsEnabled });
        } catch (e) { joutE({ error: e.message }, 500); }
        return;
    }
    if (req.url === '/api/emacs/start-daemon') {
        const joutD = (o, c) => { res.writeHead(c || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(o)); };
        (async () => {
            try {
                if (emacsAlive()) { joutD({ ok: true, note: 'daemon 已在运行' }); return; }
                try { require('child_process').spawn('emacs', ['--daemon'], { detached: true, stdio: 'ignore', env: process.env }).unref(); } catch (e) {}
                let up = false;
                for (let i = 0; i < 12; i++) { await new Promise(r => setTimeout(r, 500)); if (await emacsProbe()) { up = true; break; } }
                if (up) { __emacsFails = 0; __emacsDeadUntil = 0; await emacsStatus(true); await emacsBuffers(); emacsRefreshTree('start-daemon'); }
                broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'start-daemon', answer: up ? '✅ daemon 已启动' : '× daemon 启动超时 (可能未安装 emacs 或 socket 权限)' });
                joutD({ ok: up, alive: up, error: up ? '' : '启动超时' });
            } catch (e) { joutD({ error: e.message }, 500); }
        })();
        return;
    }
    // 📋 在缓冲区块上执行 = 切换到该缓冲区
    if (req.method === 'POST' && /^\/api\/emacs\/s\/[^/]+$/.test(req.url || '')) {
        const joutS = (o, c) => { res.writeHead(c || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(o)); };
        const nm = decodeURIComponent(req.url.replace('/api/emacs/s/', ''));
        (async () => {
            if (!emacsEnabled()) { joutS({ error: 'emacs 集成已禁用' }, 400); return; }
            const r = await emacsEvalSafe('(condition-case _e (progn (switch-to-buffer ' + emacsBufElisp(nm) + ') (redisplay) (buffer-name)) (error (format "× %s" _e)))', 1500);
            if (r.error) { joutS({ error: r.error }, 500); return; }
            broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'switch', answer: '⤴ 已切到缓冲区 ' + nm });
            joutS({ ok: true, buffer: nm });
        })();
        return;
    }

    if (req.url && req.url.indexOf('/api/emacs') === 0) {
        const local = isLocalReq(req);
        const jout = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        if (req.method === 'GET' && req.url === '/api/emacs') {
            jout({ ok: true, alive: emacsAlive() });
            return;
        }
        const mE = req.url.match(/^\/api\/emacs\/(buffers|frames|eval|bookmarks|kill|restart|other-window|up|down|ret)$/);
        if (mE) {
            if (!local) { jout({ error: '仅限本机调用 (安全限制)' }, 403); return; }
            const op = mE[1];
            // 🔌 emacs 集成禁用 → 直接返回 (避免 execSync 同步阻塞拖垮服务)
            if (!emacsEnabled()) { jout({ ok: false, error: 'emacs 集成已禁用 (config.emacsEnabled=true 启用)' }); return; }
            try {
                if (op === 'buffers' && req.method === 'GET') {
                    const list = extractStrings(emacsEval('(mapcar #\'buffer-name (buffer-list))'));
                    jout({ ok: true, count: list.length, list });
                    return;
                }
                if (op === 'frames' && req.method === 'GET') {
                    const names = extractStrings(emacsEval("(mapcar (lambda (f) (frame-parameter f 'name)) (frame-list))"));
                    jout({ ok: true, count: names.length, list: names });
                    return;
                }
                // 一发即走的 M-x 类操作 (GET/POST 均可)
                // 用"模拟真实按键"驱动 TTY emacs (异步eval在终端不重绘, 按键路径必刷新)
                const KOPS = { up: 'Up', down: 'Down', ret: 'Enter', bookmarks: 'M-x', 'other-window': 'C-x o' };
                const KSEQ = { bookmarks: ['M-x', 'l', 'bookmark-list', 'Enter'] };   // M-x 后: 清提示行+命令+回车
                const MOPS = {
                    bookmarks: '(progn (bookmark-bmenu-list) (switch-to-buffer "*Bookmark List*") (redisplay))',
                    'other-window': '(other-window 1)',
                    up: '(progn (forward-line -1) (sit-for 0))',
                    down: '(progn (forward-line 1) (sit-for 0))',
                    ret: '(condition-case nil (if (fboundp (quote evil-ret)) (evil-ret) (newline)) (error nil))'
                };
                const MANS = { bookmarks: '书签列表已打开', 'other-window': '已切换窗口', up: '光标上移', down: '光标下移', ret: '回车' };
                if (MOPS[op]) {
                    const pane = tmuxEmacsPane();
                    if (pane) {
                        // 真实按键路径 (= 手打, 终端必刷新)
                        try {
                            if (op === 'bookmarks') { tmuxKeys(pane, 'M-x'); tmuxKeys(pane, 'bookmark-list', true); tmuxKeys(pane, 'Enter'); }
                            else if (op === 'other-window') tmuxKeys(pane, 'C-x o');
                            else tmuxKeys(pane, KOPS[op]);
                            broadcast({ type: 'nav', ev: 'dsh-answer', title: 'Emacs(tui)', op, answer: MANS[op] + ' (按键)' });
                            jout({ ok: true, op, answer: MANS[op] + ' (tmux按键)', via: 'tmux-keys' });
                        } catch (e) { jout({ error: 'tmux按键失败: ' + e.message }, 500); }
                        return;
                    }
                    const out = emacsEval(MOPS[op], 8000);
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: 'Emacs', op, answer: MANS[op] });
                    jout({ ok: true, op, answer: MANS[op], result: out.slice(0, 200) });
                    return;
                }
                if (op === 'kill' || op === 'restart') {
                    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
                    (async () => {
                        try {
                            const pane = tmuxEmacsPane();
                            if (!pane) {
                                jout({ error: '未检测到 tmux 里的 emacs — 请在 tmux 中运行 emacs -nw 后再执行 ' + op }, 400);
                                return;
                            }
                            tmuxKeys(pane, 'C-x C-c');
                            await sleep(2500);
                            if (op === 'restart') {
                                tmuxKeys(pane, 'emacs -nw', true);
                                tmuxKeys(pane, 'Enter');
                                let up = false;
                                for (let i = 0; i < 25; i++) { await sleep(1000); if (tmuxEmacsPane() === pane) { up = true; break; } }
                                if (!up) throw new Error('重启超时 (可能有未保存文件在等你确认, 请到终端处理)');
                                broadcast({ type: 'nav', ev: 'dsh-answer', title: 'Emacs', op, answer: '✓ 已重启 (tmux)' });
                                jout({ ok: true, op, via: 'tmux-keys', alive: true });
                                return;
                            }
                            broadcast({ type: 'nav', ev: 'dsh-answer', title: 'Emacs', op, answer: '✓ 已关闭' });
                            jout({ ok: true, op, via: 'tmux-keys' });
                        } catch (e) { jout({ error: e.message }, 500); }
                    })();
                    return;
                }
                if (op === 'eval') {
                    if (req.method !== 'POST') { jout({ error: 'need POST {"prompt":"<elisp>"}' }, 400); return; }
                    let body = ''; req.on('data', c => body += c);
                    req.on('end', () => {
                        try {
                            const b = JSON.parse(body || '{}'); const elisp = (b.prompt || '').trim();
                            if (!elisp) { jout({ error: 'need prompt (elisp)' }, 400); return; }
                            const out = emacsEval(elisp, 15000);
                            broadcast({ type: 'nav', ev: 'dsh-answer', title: 'Emacs', op: 'eval', answer: out.slice(0, 300) });
                            jout({ ok: true, result: out });
                        } catch (e) { jout({ error: e.message }, 500); }
                    });
                    return;
                }
            } catch (e) { jout({ error: e.message }, 500); return; }
        }
    }

    // GET /api/dsh/s/<sid>/view — 会话对话视图 (HTML, 10s自动刷新)
    if (req.method === 'GET' && req.url && req.url.indexOf('/api/dsh/s/') === 0 && req.url.indexOf('/view') > 0) {
        let vsid = '';
        try { vsid = decodeURIComponent(req.url.slice('/api/dsh/s/'.length).split('/')[0]); } catch (e) {}
        const msgs = dshTranscript(vsid, 200) || [];
        const rows = msgs.map(m => {
            const cls = m.role === 'user' ? 'u' : 'a';
            const who = m.role === 'user' ? '🧑 我' : '🤖 Claude';
            return '<div class="msg ' + cls + '"><div class="who">' + who + '</div><div class="txt">' +
                String(m.text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>') + '</div></div>';
        }).join('');
        const html = '<!doctype html><html><head><meta charset="utf-8"><title>dsh 会话视图</title>' +
            '<meta http-equiv="refresh" content="10">' +
            '<style>body{font-family:system-ui;background:#0f1420;color:#dfe6f3;max-width:900px;margin:20px auto;padding:0 16px}' +
            '.msg{margin:10px 0;padding:10px 14px;border-radius:10px;background:#1a2233}.msg.u{background:#20304d}' +
            '.who{font-size:12px;color:#8fa3c8;margin-bottom:4px}.txt{line-height:1.5;word-break:break-word}' +
            'h3{color:#8fd3ff}</style></head><body>' +
            '<h3>dsh 会话视图 (' + vsid.slice(0, 14) + '…) · 10s自动刷新</h3>' + (rows || '<p>(暂无消息)</p>') +
            '</body></html>';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
    }

    // 会话模糊查找: q = ID / ID前缀 / 标题精确 / 标题包含 (ws 可选工作区过滤)
    function findSessionLoose(q, ws) {
        q = String(q || '').trim();
        if (!q) return { list: [] };
        const folders = scanDshSessions();
        const all = [];
        for (const f of folders) {
            if (ws && f.name !== ws) continue;
            for (const sess of f.sessions) all.push(Object.assign({ folder: f.name }, sess));
        }
        let hits = all.filter(x => x.id === q || x.id === 'session-' + q);
        if (!hits.length) hits = all.filter(x => x.title === q);
        if (!hits.length) hits = all.filter(x => x.title.indexOf(q) >= 0);
        return { list: hits };
    }

    // POST/GET /api/dsh/input — 自定义输入统一接口 (会话名即可, 无需长ID)
    //   POST {"session":"测试对话", "content":"...", "workspace":"可选"}
    //   GET  /api/dsh/input?session=测试对话&content=...
    if (req.url && req.url.indexOf('/api/dsh/input') === 0) {
        const joutI = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        (async () => {
            try {
                let q = {}; 
                if (req.method === 'POST') {
                    const chunks = [];
                    await new Promise((resolve) => { req.on('data', c => chunks.push(c)); req.on('end', resolve); });
                    try { q = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) {}
                } else {
                    const u = new URL(req.url, 'http://x');
                    q = { session: u.searchParams.get('session'), content: u.searchParams.get('content'), workspace: u.searchParams.get('workspace') };
                }
                const sessQ = String(q.session || '').trim();
                const content = String(q.content || '').trim();
                if (!sessQ || !content) { joutI({ error: 'need session + content', hint: 'POST {"session":"测试对话","content":"..."} 或 GET ?session=..&content=..' }, 400); return; }
                const found = findSessionLoose(sessQ, q.workspace);
                if (!found.list.length) { joutI({ error: '会话不存在: ' + sessQ }, 404); return; }
                if (found.list.length > 1) {
                    joutI({ error: '匹配到多个会话, 请用更长标题或ID', candidates: found.list.map(x => ({ title: x.title, id: x.id, folder: x.folder })) }, 300);
                    return;
                }
                const sess = found.list[0];
                const answer = await dshSessionAsk(sess.id, content, 180000);
                broadcast({ type: 'nav', ev: 'dsh-answer', sid: sess.id, title: sess.title, op: 'input', via: 'dsh-session', answer: String(answer).slice(0, 400) });
                console.log('[DSH-INPUT] ' + sess.title + ' ← ' + content.slice(0, 30) + ' → ' + answer.length + ' 字');
                joutI({ ok: true, session: { id: sess.id, title: sess.title, folder: sess.folder }, content, answer });
            } catch (e) { joutI({ error: e.message }, 500); }
        })();
        return;
    }

    // ── 每会话独立 API: /api/dsh/s/<sid>/export | /ask | /summary | /<自定义命令> ──
    let mDshS = req.url && req.url.match(/^\/api\/dsh\/s\/(session-[0-9a-f-]+)(?:\/([^\/?]+))?(\?.*)?$/i);
    const mDshHere = req.url && req.url.match(/^\/api\/dsh\/here\/([^\/?]+)(\?.*)?$/i);
    if (mDshHere && !mDshS) {
        // 📍 无 ID: /api/dsh/here/<op> → 回溯当前所在会话
        const cur = currentDshSession();
        if (!cur) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: '当前不在任何 dsh 会话里 (需在会话方块的子体中执行)' }));
            broadcast({ type: 'nav', ev: 'dsh-answer', title: 'here', op: 'here', answer: '× 不在 dsh 会话里, 无法解析 here 动作' });
            return;
        }
        mDshS = [req.url, cur.sessionId, mDshHere[1], mDshHere[2] || ''];   // 桥接到原 /api/dsh/s/<sid>/<op> 逻辑
    }
    if (mDshS && (req.method === 'GET' || req.method === 'POST')) {
        const sid = mDshS[1];
        let op = '';
        try { op = decodeURIComponent(mDshS[2] || ''); } catch (e) { op = mDshS[2] || ''; }
        const qs = new URL(req.url, 'http://x').searchParams;
        const sess = dshFindSession(sid);
        const jout = (obj, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
        if (!sess) { jout({ error: '会话不存在: ' + sid }, 404); return; }
        if (!op) { jout({ ok: true, session: sess }); return; }   // 会话信息
        if (op === 'export') {
            const msgs = dshTranscript(sid);
            if (!msgs) { jout({ error: '会话记录解码失败' }, 500); return; }
            jout({ ok: true, sid, title: sess.title, cwd: sess.cwd, count: msgs.length, messages: msgs });
            return;
        }
        // 打开 = 跳转到 dsh 网页的对应会话 (localStorage 设当前会话 + 重载 + 前置)
        // 端口无关: 匹配任意候选端口的标签; CDP 不在则先拉起浏览器
        if (op === 'open' || op === 'jump') {
            (async () => {
                try {
                    await dshEnsureWeb();
                    await browserEnsureCdp();
                    const ports = dshWebCandidates();
                    const base = dshWebBase();
                    const matchTab = (tabs) => tabs.find(t => ports.some(p => (t.url || '').indexOf(':' + p + '/') >= 0 || (t.url || '').indexOf(':' + p) >= 0));
                    let tabs = await cdpTabs();
                    // 只用「已在目标端口」的标签; 没有就新开一个 (不动用户的其它标签)
                    let tab = tabs.find(t => (t.url || '').indexOf(':' + DSH_WEB.port) >= 0);
                    if (!tab) {
                        await new Promise((resolve, reject) => {
                            require('http').request({ host: '127.0.0.1', port: BROWSER_CDP.port, path: '/json/new?' + encodeURIComponent(base), method: 'PUT' }, res => { res.resume(); resolve(); }).on('error', reject).end();
                        });
                        await new Promise(r => setTimeout(r, 6000));
                        tabs = await cdpTabs();
                        tab = tabs.find(t => (t.url || '').indexOf(':' + DSH_WEB.port) >= 0) || matchTab(tabs);
                    }
                    if (!tab) throw new Error('未找到 dsh 网页标签 (' + base + ', 目标端口 ' + DSH_WEB.port + ')');
                    // ① 设 localStorage 当前会话 → ② 重载 → 网页即打开该会话
                    await cdpCall(tab.webSocketDebuggerUrl, 'Runtime.evaluate', { expression: `localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: ${JSON.stringify(sid)} })); location.reload();` });
                    await new Promise(r => setTimeout(r, 2500));
                    await cdpCall(tab.webSocketDebuggerUrl, 'Runtime.evaluate', { expression: `location.reload();` });
                    // ③ 前置标签
                    const ver = await new Promise((resolve, reject) => {
                        require('http').get({ host: '127.0.0.1', port: BROWSER_CDP.port, path: '/json/version' }, res => { let b = ''; res.on('data', c => b += c); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); }).on('error', reject);
                    });
                    await cdpCall(ver.webSocketDebuggerUrl, 'Target.activateTarget', { targetId: tab.id });
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: sess.title, op: 'open', answer: '✓ 已跳转到网页会话' });
                    console.log('[DSH-OPEN] ' + sess.title + ' → ' + base + ' (' + tab.url.slice(0, 60) + ')');
                    jout({ ok: true, op: 'open', sessionId: sid, url: base });
                } catch (e) { console.log('[DSH-OPEN] × ' + e.message); jout({ error: e.message }, 500); }
            })();
            return;
        }
        // 📦 信息包 → 投递到「本会话」(先用手势 L'L+UD 标记方块)
        if (op === 'package' || op === 'pkg') {
            (async () => {
                try {
                    await dshEnsureWeb();   // 确保 DSH_WEB.port 正确 (跳转用)
                    if (!pkgMark || !pkgMark.path || !pkgMark.path.length) throw new Error('未标记方块: 先选中方块按 L\'L+UD (LL+9) 标记信息包');
                    const pkg = pkgMark.pkg || buildInfoPackage({ path: pkgMark.path });
                    console.log('[PKG] 投递到会话「' + sess.title + '」: ' + pkg.source.pathStr + ' → ' + pkg.stats.total + ' 块');
                    const cfg = agentPkgConfig();
                    const out = await deliverInfoPackage(pkg, { sessionId: sid, sessionTitle: sess.title, noBroadcastSent: true });
                    broadcast({ type: 'nav', ev: 'dsh-answer', sid: sid, title: sess.title, op: 'package', answer: '📦 信息包已投递到此会话 (' + pkg.stats.total + ' 块, ' + Math.round(Buffer.byteLength(pkg.markdown, 'utf8') / 1024) + 'KB)' });
                    if (cfg.jumpOnSend) {
                        try {
                            await browserEnsureCdp();
                            const ports2 = dshWebCandidates();
                            let tabs2 = await cdpTabs();
                            let tab2 = tabs2.find(t => (t.url || '').indexOf(':' + DSH_WEB.port) >= 0);
                            if (!tab2) {
                                await new Promise((resolve, reject) => {
                                    require('http').request({ host: '127.0.0.1', port: BROWSER_CDP.port, path: '/json/new?' + encodeURIComponent(dshWebBase()), method: 'PUT' }, res => { res.resume(); resolve(); }).on('error', reject).end();
                                });
                                await new Promise(r => setTimeout(r, 6000));
                                tabs2 = await cdpTabs();
                                tab2 = tabs2.find(t => (t.url || '').indexOf(':' + DSH_WEB.port) >= 0);
                            }
                            if (tab2) {
                                await cdpCall(tab2.webSocketDebuggerUrl, 'Runtime.evaluate', { expression: `localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: ${JSON.stringify(sid)} })); location.reload();` });
                                const ver2 = await new Promise((resolve, reject) => {
                                    require('http').get({ host: '127.0.0.1', port: BROWSER_CDP.port, path: '/json/version' }, res => { let b = ''; res.on('data', c => b += c); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); }).on('error', reject);
                                });
                                await cdpCall(ver2.webSocketDebuggerUrl, 'Target.activateTarget', { targetId: tab2.id });
                            }
                        } catch (e) { console.log('[PKG] 跳转网页失败(不影响投递): ' + e.message); }
                    }
                    jout({ ok: true, op: 'package', sessionId: sid, source: pkg.source, stats: pkg.stats, delivery: out });
                } catch (e) { console.log('[PKG] × ' + e.message); jout({ error: e.message }, 400); }
            })();
            return;
        }
        // ask / summary / 任意自定义命令 (op即指令, 如 /翻译成英文)
        {
            let body = '', prompt = '', viaWeb = false;
            const runAsk = async () => {
                try {
                    if (op === 'summary') prompt = '用300字以内总结这个会话的要点, 中文输出。';
                    else if (op !== 'ask') prompt = op + (prompt ? '：' + prompt : '');   // 自定义命令: op本身即指令
                    if (!prompt) { jout({ error: 'need prompt: POST {"prompt":"..."} 或 GET ?prompt=...' }, 400); return; }
                    let answer = '';
                    try {
                        // ① 真会话 (dsh web): 问答写入会话, 网页端实时可见
                        answer = await dshSessionAsk(sid, prompt);
                        viaWeb = true;
                    } catch (webErr) {
                        // ② 回退: 直连同源模型 (只读上下文)
                        console.log('[DSH-API] web不可用 → 直连模型 (' + webErr.message + ')');
                        const msgs = dshTranscript(sid, 40) || [];
                        const ctx = msgs.map(m => ({ role: m.role, content: String(m.text).slice(0, 4000) }));
                        answer = await dshChat(ctx.concat([{ role: 'user', content: prompt }]));
                    }
                    broadcast({ type: 'nav', ev: 'dsh-answer', sid, title: sess.title, op, via: viaWeb ? 'dsh-session' : 'direct', answer: answer.slice(0, 400) });
                    console.log('[DSH-API] ' + op.slice(0, 20) + ' ' + sid + ' → ' + answer.length + ' 字');
                    jout({ ok: true, sid, title: sess.title, op, prompt, via: viaWeb ? 'dsh-session' : 'direct', answer });
                } catch (e) {
                    console.log('[DSH-API] ' + op.slice(0, 20) + ' × ' + e.message);
                    jout({ error: e.message }, 500);
                }
            };
            if (req.method === 'POST') {
                const chunks = [];
                req.on('data', c => chunks.push(c));
                req.on('end', async () => {
                    try { const b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); prompt = (b.prompt || '').trim(); } catch (e) {}
                    await runAsk();
                });
            } else {
                prompt = (qs.get('prompt') || '').trim();   // GET ?prompt= 浏览器/手机可直接用
                runAsk();
            }
        }
        return;
    }

    // POST /cube-set — 设置(写入)某个路径的块 (两态块: 可同时含 action 与 sub)
    // body: { path:[{face,block},...], slot:{type,label,action,ref?,sub?} } — 保存到 cube-tree.json
    if (req.method === 'POST' && req.url === '/cube-set') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                // 🎯 atCursor: 不传 path 时直接操作「当前方块」= 光圈所在块 (face+selected)
                //    UI 编辑/新建下一级 用这个, 永远写用户正在看的那块, 不靠客户端缓存路径
                if ((!Array.isArray(data.path) || !data.path.length) && data.atCursor) {
                    const cp = navCursorPath();
                    if (cp && cp.length) data.path = cp;
                }
                if (!cubeNavigator || !Array.isArray(data.path) || !data.path.length) {
                    res.writeHead(400, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
                    res.end(JSON.stringify({ error: 'need path via navigator.setSlot (use /cube-set root:path)' }));
                    return;
                }
                // 校验路径段
                for (const seg of data.path) if (!seg || !seg.face || !(seg.block >= 1 && seg.block <= 9)) {
                    res.writeHead(400,{ 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'}); res.end(JSON.stringify({ error:'bad path' })); return;
                }
                const src = data.slot || {};
                // 🔌 会话命名空间: 祖先是会话块(action=/api/dsh/s/...)且新动作为相对名 → 自动补全前缀
                try {
                    if (src.action && typeof src.action === 'string' && src.action.trim() && !src.action.trim().startsWith('/')) {
                        let anc = null;
                        for (let di = data.path.length - 1; di >= 1 && !anc; di--) {
                            const ps = cubeNavigator.getSlot ? cubeNavigator.getSlot(data.path.slice(0, di)) : null;
                            const pa = ps && ps.action ? String(ps.action) : '';
                            if (pa.indexOf('/api/dsh/s/') === 0) anc = pa;
                        }
                        if (anc) src.action = anc + '/' + src.action.trim();
                    }
                } catch (e) {}
                const slot = { type: src.type || 'action', label: src.label || '' };
                if (src.action !== undefined) slot.action = src.action;
                if (src.ref !== undefined) slot.ref = src.ref;
                // 🎨 扩展字段: 圆点/图片/音效/链接/attrs — 显式传值则覆盖, 显式空串/null 则清除, 未传则保留原值
                ['dot', 'image', 'sound', 'link', 'attrs'].forEach(function (k) {
                    if (src[k] !== undefined) {
                        if (src[k] !== null && src[k] !== '') slot[k] = src[k];
                        return;   // 显式空串/null = 清除, 不再继承
                    }
                    try {
                        const _eq = cubeNavigator.getSlot ? cubeNavigator.getSlot(data.path) : null;
                        if (_eq && _eq[k] !== undefined) slot[k] = JSON.parse(JSON.stringify(_eq[k]));
                    } catch (e) {}
                });
                if (src.sub) slot.sub = CubeNavigator.deserialize(src.sub);
                if (src.sub === null) slot.sub = undefined;   // 显式清空子体
                // —— 修复子体消失：写块若未带 sub，但该路径已有 sub，则保留原子体（绑定动作不应抹掉其下子体）——
                if (!src.sub && src.sub !== null) {
                    try {
                        const eq = cubeNavigator.getSlot ? cubeNavigator.getSlot(data.path) : null;
                        if (eq && eq.sub) slot.sub = eq.sub;
                    } catch (e) {}
                    // 若保留旧 sub，则类型应至少是 folder/两态；保留原本更安全
                }
                const ok = cubeNavigator.setSlot(data.path, slot);
                if (ok) saveCubeTree();
                // 🔌 dsh 挂载: 块 action(或旧版label) = /api/dsh → 子体自动填 文件夹→会话→命令方块 (全是API接口)
                let dshSync = null;
                const _isDshMount = ok && ((String(slot.action || '').trim() === '/api/dsh') || (String(slot.label || '').trim() === '/api/dsh'));
                if (_isDshMount) {
                    // 归一化: 接口作为动作而非块内容
                    if (!slot.action) slot.action = '/api/dsh';
                    if (String(slot.label || '').trim() === '/api/dsh' || !String(slot.label || '').trim()) slot.label = 'dsh';
                }
                if (_isDshMount) {
                    try {
                        const folders = applyDshSubtree(slot);
                        saveCubeTree();
                        dshSync = { folders: folders.length, sessions: folders.reduce((a, f) => a + f.sessions.length, 0) };
                        broadcast({ type: 'nav', ev: 'dsh-sync-done', folders: dshSync.folders, sessions: dshSync.sessions, nav: cubeNavigator.snapshot() });
                        console.log('[DSH-SYNC] 已挂载 ' + dshSync.folders + ' 文件夹 / ' + dshSync.sessions + ' 会话 → /api/dsh 块子体');
                    } catch (e) { console.log('[DSH-SYNC] × ' + e.message); }
                }
                // 🧩 预置挂载: action=/preset/files|vocab|caps → 子体实时生成 (下钻时还会刷新)
                const _pk2 = ok && presetKindOf(slot);
                if (_pk2) {
                    try {
                        if (!String(slot.label || '').trim()) slot.label = ({ files: '🗂 文件预置', vocab: '📖 词汇预置', caps: '⚡ 能力预置', keys: '⌨ 快捷键预置', cmds: '🔧 命令预置', vars: '🔢 变量预置', tree: '🧊 3D树预置', newtree: '🌳 新3D树预置', rules: '📜 规则预置', fns: 'λ 函数预置' })[_pk2];
                        applyPresetToSlot(slot);
                        saveCubeTree();
                        broadcast({ type: 'nav', ev: 'preset-mounted', kind: _pk2, nav: cubeNavigator.snapshot() });
                        console.log('[PRESET] 🧩 挂载 ' + _pk2 + ' 预置');
                    } catch (e) { console.log('[PRESET] × ' + e.message); }
                }
                // 🔌 tui/emacs 挂载 (同 dsh 模式)
                const _apiM = ok && String(slot.action || '').trim().match(/^\/api\/(tui|emacs|browser|terminal)$/);
                if (_apiM) {
                    const kind = _apiM[1];
                    if (!String(slot.label || '').trim()) slot.label = kind;
                    try {
                        const st = (kind === 'emacs') ? applyEmacsSubtree(slot) : (kind === 'tui') ? applyTuiSubtree(slot) : (kind === 'browser') ? applyBrowserSubtree(slot) : applyTerminalSubtree(slot);
                        saveCubeTree();
                        broadcast({ type: 'nav', ev: 'api-mount-done', kind, status: st, nav: cubeNavigator.snapshot() });
                        console.log('[API-MOUNT] ' + kind + ' → ' + st);
                        // browser: 标签子体异步补齐 (CDP 探测+启动)
                        if (kind === 'browser') {
                            (async () => {
                                try {
                                    const r2 = await applyBrowserTabs(slot);
                                    saveCubeTree();
                                    broadcast({ type: 'nav', ev: 'browser-tabs', tabs: r2.tabs, nav: cubeNavigator.snapshot() });
                                    console.log('[API-MOUNT] browser 标签子体已填 ' + r2.tabs + ' 个');
                                } catch (e) { console.log('[API-MOUNT] browser标签 × ' + e.message); }
                            })();
                        }
                    } catch (e) { console.log('[API-MOUNT] × ' + e.message); }
                }
                // 若正在绑定且绑点在子层，则同步钻回绑定锚定层再广播——否则其 fast snapshot=仓库根，
                // 前端依之会在“完成即刷新”时整个视图跳回仓库顶
                if (uiMode === 'bind' && bindNavAnchor && bindNavAnchor.length >= 1) { drillToPath(bindNavAnchor); }
                res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
                res.end(JSON.stringify({ ok, dshSync, path: data.path, nav: cubeNavigator.snapshot() }));
                broadcast({ type: 'cube-tree', nav: cubeNavigator.snapshot() });
            } catch (e) {
                res.writeHead(500, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // GET /nav-path — 当前导航绝对路径 (root 后逐层 {face,block}, 供 2D 面板准确定位)
    if (req.method === 'GET' && req.url === '/nav-path') {
        res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
        res.end(JSON.stringify({ ok:true, path: cubeNavigator && cubeNavigator.getPath ? cubeNavigator.getPath() : [], nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
        return;
    }

    // POST /tree-enter (/bind-enter 兼容) — 挂载临时树(绑定/槽位), 支持栈式链挂
    if (req.method === 'POST' && (req.url === '/tree-enter' || req.url === '/bind-enter')) {
        let body=''; req.on('data',c=>body+=c);
        req.on('end',()=>{
          try {
            const data = JSON.parse(body);
            if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'file' && (data.kind || '') === 'file') {
              try {
                const _nfroot = CubeNavigator.deserialize(data.tree || {});
                cubeNavigator.importNavState({ root: _nfroot, stack: [{ node: _nfroot, face: 'U', selected: 1 }] });
                restoreTempTreeSel(_nfroot, (treeSwaps.length ? treeSwaps[treeSwaps.length - 1].targetPath : data.targetPath));
                broadcast({ type:'nav', ev:'tree-enter', kind:'file', depth: treeSwaps.length, tree: data.tree || {}, nav: cubeNavigator.snapshot() });
                console.log('[FILE-TREE] 已在文件树 → 已刷新');
              } catch (e) { console.log('[FILE-TREE] 刷新 × ' + e.message); }
              res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
              res.end(JSON.stringify({ ok:true, refreshed:true, depth: treeSwaps.length }));
              return;
            }
            if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'vocab' && (data.kind || '') === 'vocab') {
              // 已在词汇树中: 不重复压栈, 用最新数据刷新 (防重复挂载堆栈)
              try {
                const _nvroot = CubeNavigator.deserialize(data.tree || {});
                cubeNavigator.importNavState({ root: _nvroot, stack: [{ node: _nvroot, face: 'U', selected: 1 }] });
                restoreTempTreeSel(_nvroot, (treeSwaps.length ? treeSwaps[treeSwaps.length - 1].targetPath : data.targetPath));
                broadcast({ type:'nav', ev:'tree-enter', kind:'vocab', depth: treeSwaps.length, tree: data.tree || {}, nav: cubeNavigator.snapshot() });
                console.log('[VOCAB-TREE] 已在词汇树 → 已刷新');
              } catch (e) { console.log('[VOCAB-TREE] 刷新 × ' + e.message); }
              res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
              res.end(JSON.stringify({ ok:true, refreshed:true, depth: treeSwaps.length }));
              return;
            }
            if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'bind' && (data.kind || 'bind') === 'bind') {
              // 已在绑定树中: 不重复压栈, 但用最新动作库刷新挂载树的根内容 (防止显示旧动作库)
              try {
                const _nbroot = CubeNavigator.deserialize(data.tree || {});
                cubeNavigator.importNavState({ root: _nbroot, stack: [{ node: _nbroot, face: 'U', selected: 1 }] });
                restoreTempTreeSel(_nbroot, data.targetPath);
                broadcast({ type:'nav', ev:'tree-enter', kind:'bind', depth: treeSwaps.length, tree: data.tree || {}, nav: cubeNavigator.snapshot() });
                console.log('[TREE-ENTER] 已在绑定树 → 动作库已刷新 (显示最新)');
              } catch(e) { console.log('[TREE-ENTER] 刷新 × ' + e.message); }
              res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
              res.end(JSON.stringify({ ok:true, refreshed:true, depth: treeSwaps.length }));
              return;
            }
            if (((data.kind || '') === 'vocab' || (data.kind || '') === 'file') && (!data.targetPath || !data.targetPath.length)) {
                data.targetPath = currentTargetPath(null, cubeNavigator ? cubeNavigator.snapshot() : null);
            }
            const _savedNow = cubeNavigator.exportNavState();
            // 嵌套挂载: 真实树锚点继承最底层 (写入操作必须落在真实树上, 不能落进上层临时树)
            // 🌳 例外: 从新3D树里挂载 → 锚点=新树 (新树自身就是可编辑的真实树)
            const _fromNew = !!(treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'vocab');
            const _realSaved = (!_fromNew && treeSwaps.length && treeSwaps[treeSwaps.length - 1].realSaved)
              ? treeSwaps[treeSwaps.length - 1].realSaved : _savedNow;
            if (_fromNew && (data.kind || 'bind') !== 'vocab') data.targetPath = newTreeCurPath();   // 目标=新树当前块
            treeSwaps.push({
              saved: _savedNow,
              realSaved: _realSaved,
              kind: data.kind || 'bind',
              targetPath: data.targetPath || null,
              targetSlot: (typeof data.targetSlot === 'number' ? data.targetSlot : null),
              slotPath: (typeof data.slotPath === 'string' && data.slotPath) ? data.slotPath : null
            });
            console.log('[TREE-ENTER] 挂载 kind=' + (data.kind || 'bind') + ' targetSlot=' + data.targetSlot + ' slotPath=' + (data.slotPath || '-') + ' 深度=' + treeSwaps.length);
            const broot = CubeNavigator.deserialize(data.tree || {});
            if (cubeNavigator && cubeNavigator.setTreeTag) cubeNavigator.setTreeTag(data.kind || 'bind');   // 🎯 先切记忆分区
            cubeNavigator.importNavState({ root: broot, stack: [{ node: broot, face: 'U', selected: 1 }] });
            if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
            restoreTempTreeSel(broot, data.targetPath);   // 🎯 恢复/播种该树首层光圈位置
            if ((data.kind || 'bind') === 'bind') { uiMode = 'bind'; bindSince = Date.now(); }   // 锁执行: 绑定导航中手势不再触发快捷键
            if ((data.kind || '') === 'vocab') { uiMode = 'vocab'; bindSince = Date.now(); }        // 词汇树: 同样锁执行, RR'1 用于绑定
            if ((data.kind || '') === 'file') { uiMode = 'file'; bindSince = Date.now(); }          // 文件树: 锁执行, RR'1 用于加载/删除
            broadcast({ type:'nav', ev:'tree-enter', kind: data.kind || 'bind', depth: treeSwaps.length, tree: data.tree || {}, nav: cubeNavigator.snapshot() });
            res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
            res.end(JSON.stringify({ ok:true, depth: treeSwaps.length }));
          } catch(e) {
            res.writeHead(500, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
            res.end(JSON.stringify({ ok:false, error: e.message }));
          }
        });
        return;
    }

    // POST /nav-reset — 导航状态机回根
    if (req.method === 'POST' && req.url === '/nav-reset') {
        // 绑定中忽略复位：避免槽位 reset 把正在绑的那层弹回仓库根（退出后仍能看到第二层的目标块）
        const sinceExit = Date.now() - lastBindExit;
        if (uiMode === 'bind' || sinceExit < 3000) {
            console.log('[NAV-RESET] 忽略(绑定刚结束/绑定中, 防迟到回根)@' + new Date().toISOString());
        } else if (cubeNavigator) {
            navUndoClear();
            cubeNavigator.reset();
            console.log('[NAV-RESET] 回根@', new Date().toISOString());
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
        broadcast({ type: 'nav', ev: 'reset', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
        return;
    }

    // GET|POST /nav-partial — 读写「超时舍弃」时长 (底栏 ⏱ 舍弃 滑块用)
    // POST body: { ms: 1500 } → 校验 200..5000 → 写 config.json → 立刻重设给导航器(无需重启)
    if ((req.method === 'GET' || req.method === 'POST') && req.url.split('?')[0] === '/nav-partial') {
        const jout = (o, code) => { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(o)); };
        if (req.method === 'GET') return jout({ ok: true, ms: NAV_PARTIAL_MS, min: NAV_PARTIAL_MIN, max: NAV_PARTIAL_MAX });
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            let ms = null;
            try {
                const d = JSON.parse(body || '{}');
                ms = (typeof d.ms === 'number') ? d.ms : parseInt(d.ms, 10);
            } catch (e) { return jout({ ok: false, error: 'Invalid JSON', ms: NAV_PARTIAL_MS }, 400); }
            if (!isFinite(ms)) return jout({ ok: false, error: 'need {ms:number}', ms: NAV_PARTIAL_MS }, 400);
            ms = Math.round(ms);
            if (ms < NAV_PARTIAL_MIN || ms > NAV_PARTIAL_MAX) {
                return jout({ ok: false, error: `范围 ${NAV_PARTIAL_MIN}–${NAV_PARTIAL_MAX}ms`, ms: NAV_PARTIAL_MS }, 400);
            }
            const prev = NAV_PARTIAL_MS;
            NAV_PARTIAL_MS = ms;
            if (CONFIG) CONFIG.navPartialMs = ms;
            // 立刻生效 (不重启)
            try { if (cubeNavigator && cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS); } catch (e) {}
            // 落盘 (node 自己写: UTF-8 无 BOM / LF, 与 server 其它写 config 的路径一致)
            try {
                const p = path.join(__dirname, 'config.json');
                let cur = {};
                try {
                    let raw = fs.readFileSync(p, 'utf8');
                    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);   // 防历史 BOM
                    cur = JSON.parse(raw);
                } catch (e) { cur = {}; }
                cur.navPartialMs = ms;
                fs.writeFileSync(p, JSON.stringify(cur, null, 2));
            } catch (e) { console.log('[NAV] 写 config 失败: ' + e.message); }
            console.log('[NAV] 超时舍弃 ' + prev + 'ms → ' + ms + 'ms');
            try { broadcast({ type: 'nav-partial', ms: NAV_PARTIAL_MS }); } catch (e) {}
            jout({ ok: true, ms: NAV_PARTIAL_MS, prev });
        });
        return;
    }

    // GET /nav-stream — 只读查询当前导航流模式
    // 🪟 [Win 适配] 参考包只实现了 POST, 但 binder 启动时会 GET /nav-stream 初始化徽标
    // (bindings.js setupNavStreamUI), 缺这条会 404 且徽标状态读不到。此处补只读分支, 不改状态。
    if (req.method === 'GET' && req.url.split('?')[0] === '/nav-stream') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, navStreamMode: !!navStreamMode }));
        return;
    }

    // POST /nav-stream — 切换递归 CUBE 导航流模式 (gan-ble.py 每个原子动作实时送 /nav-move)
    // body: { on?: boolean } — 省略则翻转; 写入 config.json navStreamMode 供热重载
    if (req.method === 'POST' && req.url === '/nav-stream') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            try {
                let want = null;
                if (body) { const d = JSON.parse(body); if (typeof d.on === 'boolean') want = d.on; }
                const cur = !!(CONFIG && CONFIG.navStreamMode) || navStreamMode;
                navStreamMode = (want !== null) ? want : !cur;
                // 持久化到 config.json 供 gan-ble.py 热重载读取
                try {
                    const p = path.join(__dirname, 'config.json');
                    if (fs.existsSync(p)) {
                        const c = JSON.parse(fs.readFileSync(p, 'utf8'));
                        c.navStreamMode = navStreamMode;
                        fs.writeFileSync(p, JSON.stringify(c, null, 2));
                    }
                } catch (e) {}
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, navStreamMode }));
                broadcast({ type: 'nav-stream', navStreamMode });
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // POST /nav-set — 直接定位到某路径 (供 UI 手动编辑/预览)
    // body: { path: [{face:'U', block:1}, ...] }
    if (req.method === 'POST' && req.url === '/nav-set') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                if (!cubeNavigator) throw new Error('navigator 未就绪');
                // 🔖 书签模式下不重置: token 重放于书签树 (否则 reset 会打掉书签树状态)
                cubeNavigator.reset();
                const p = (data && data.path) || [];
                for (let i = 0; i < p.length; i++) {
                    const seg = p[i];
                    // 选面 token = 2 个原子动作
                    const fm = CubeNavigator.faceSelectMoveFor(seg.face);
                    if (!fm) throw new Error('非法的面: ' + seg.face);
                    cubeNavigator.step(fm.a);
                    cubeNavigator.step(fm.b);
                    // 选块 token = 2 个原子动作
                    const dm = CubeNavigator.blockToDigitMoves(seg.block, seg.face);   // ⚠️ 必须传 face: 块数字是"面相对轴", 漏传会按 U/D 轴算 → 非 U/D 面选错块
                    if (!dm) throw new Error('非法的块: ' + seg.block);
                    cubeNavigator.step(dm.a);
                    cubeNavigator.step(dm.b);
                    // 非最后一段: 有子体 → 真实下钻 (RR'+U'U = 数字2 = 强制下钻, 双态块也进子体)
                    if (i < p.length - 1) {
                        cubeNavigator.step('R');
                        cubeNavigator.step("R'");
                        cubeNavigator.step('U');
                        cubeNavigator.step("U'");
                    }
                    // 若最后一个段选中的不是 sub, 停在该层 (UI 可接着 /nav-move 下钻)
                }
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, nav: cubeNavigator.snapshot() }));
                broadcast({ type: 'nav', ev: 'set', nav: cubeNavigator.snapshot() });
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // POST /nav-enter — UI 直击: 在当前体里选 (face,block), 若是子体则下钻, 若是叶子则执行
    // body: { face:'U', block:2 }
    if (req.method === 'POST' && req.url === '/nav-enter') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                const face = data.face, block = data.block;
                if (!cubeNavigator || !face || !(block >= 1 && block <= 9)) {
                    res.writeHead(400, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
                    res.end(JSON.stringify({ error: 'need face + block(1-9)' }));
                    return;
                }
                // 选面 (2 动)
                const fm = CubeNavigator.faceSelectMoveFor(face);
                if (!fm) { res.writeHead(400,{ 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'}); res.end(JSON.stringify({ error:'bad face' })); return; }
                cubeNavigator.step(fm.a); cubeNavigator.step(fm.b);
                // 选块 (2 动)
                const dm = CubeNavigator.blockToDigitMoves(block, face);   // 面相关: F/B/R/L 轴不同
                if (!dm) { res.writeHead(400,{ 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'}); res.end(JSON.stringify({ error:'bad block' })); return; }
                cubeNavigator.step(dm.a);
                const _rBlk = cubeNavigator.step(dm.b);   // 选块结果 (face/block 已确定)
                try { maybePlayBlockSound(_rBlk, cubeNavigator.snapshot()); } catch (e) {}   // 🔊 点击选中方块出声
                // 🖱 只选中模式 (鼠标点方块): 选完面+块就回, 不发命令 → 不会执行动作
                if (data.mode === 'select') {
                    const navSel = cubeNavigator.snapshot();
                    res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
                    res.end(JSON.stringify({ ok:true, event:'select', nav: navSel, face, block, cursor: navCursorPath() }));
                    broadcast({ type:'nav', ev:'select', nav: navSel, face, block });
                    try { captureSlotNav(activeBufferSlot()); } catch (e2) {}   // 🧩 记住该槽当前位置 (跨重启)
                    return;
                }
                // 命令: 默认 execute (两态块优先触发 action); mode='descend' 时强制下钻 (R R' + 数字2=U U')
                const wantDescend = data.mode === 'descend';
                const cmds = wantDescend
                  ? [['R'], ["R'"], ['U'], ["U'"]]            // R R' + U U' (数字2=descend)
                  : [['R'], ["R'"], ['U'], ['U']];              // R R' + U U (数字1=execute)
                const exec = cubeNavigator.step(cmds[0][0]), exec2 = cubeNavigator.step(cmds[1][0]), exec3 = cubeNavigator.step(cmds[2][0]), exec4 = cubeNavigator.step(cmds[3][0]);
                const r = exec4; // 'execute'/'descend'/...
                const nav = cubeNavigator.snapshot();
                let execAction = '', executed = false, execLabel = '';
                // 🧭 鼠标下钻 API 挂载块 (dsh/terminal/browser/emacs/tui) → 与手势路径(/nav-move)一致: 实时刷新子树
                //    (否则点击下钻看到的是磁盘旧投影, 会话圆点/排序不更新)
                if (r.event === 'descend') {
                    try {
                        const _pp = (cubeNavigator.getPath ? cubeNavigator.getPath() : []).map(x => ({ face: x.face, block: x.block }));
                        const _seg = _pp[_pp.length - 1];
                        if (_seg) {
                            const _pslot = cubeNavigator.getSlot(_pp);
                            const _am = /^\/api\/(dsh|terminal|browser|emacs|tui)$/.exec(String((_pslot && _pslot.action) || '').trim());
                            if (_am) {
                                if (_am[1] === 'dsh') applyDshSubtree(_pslot);
                                else if (_am[1] === 'terminal') applyTerminalSubtree(_pslot);
                                else if (_am[1] === 'browser') applyBrowserSubtree(_pslot);
                                else if (_am[1] === 'emacs') applyEmacsSubtree(_pslot);
                                else applyTuiSubtree(_pslot);
                                console.log('[WORK] 🧭 点击下钻刷新 ' + _am[1] + ' 子树');
                                try { Object.assign(nav, cubeNavigator.snapshot()); } catch (e2) {}   // 响应用刷新后的快照 (否则还是旧标签)
                            }
                        }
                    } catch (e) {}
                }
                if (r.event === 'execute' && treeSwaps.length && (treeSwaps[treeSwaps.length - 1].kind === 'file' || treeSwaps[treeSwaps.length - 1].kind === 'vocab')) {
                    const _th2 = tempTreeExecute(r);
                    if (_th2) {
                        res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
                        res.end(JSON.stringify({ ok:true, event:_th2.ev, nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
                        return;
                    }
                }
                if (r.event === 'execute' && vocabTreeTryBind(r)) {
                    res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
                    res.end(JSON.stringify({ ok:true, event:'vocab-bind', nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
                    return;
                }
                if (r.event === 'execute') {
                    executed = true; execAction = r.action || ''; execLabel = r.label || '';
                    // 🔌 执行 dsh 挂载块 → 先自动刷新子树的 文件夹+会话 (新建会话无需重新绑定)
                    if (execAction === '/api/dsh') {
                        try {
                            const _pv = curPathBlock();
                            const _slot = cubeNavigator.getSlot((_pv.path || []).concat([{ face: _pv.face, block: _pv.block }]));
                            if (_slot) {
                                const folders = applyDshSubtree(_slot);
                                saveCubeTree();
                                broadcast({ type: 'nav', ev: 'dsh-sync-done', folders: folders.length, sessions: folders.reduce((a, f) => a + f.sessions.length, 0), nav: cubeNavigator.snapshot() });
                                console.log('[DSH-SYNC] 执行刷新: ' + folders.length + ' 文件夹 / ' + folders.reduce((a, f) => a + f.sessions.length, 0) + ' 会话');
                            }
                        } catch (e) { console.log('[DSH-SYNC] × ' + e.message); }
                        return;   // 挂载块执行 = 仅刷新, 不再走 API/键盘执行
                    }
                    // 🔗 超链接方块 (点击路径同样生效)
                    try {
                        const _cp2 = ((cubeNavigator.getPath) ? cubeNavigator.getPath() : []).concat([{ face: r.face || (nav && nav.face), block: (r.block != null ? r.block : (nav && nav.selected)) }]);
                        const _cs2 = cubeNavigator.getSlot ? cubeNavigator.getSlot(_cp2) : null;
                        const _lk2 = (_cs2 && _cs2.link) || ((_cs2 && /^#goto:/.test(String(_cs2.action || ''))) ? String(_cs2.action).slice(6) : '');
                        if (_lk2) {
                            const _sg2 = parseLinkPath(_lk2);
                            if (_sg2.length) {
                                pushLinkJump(_cp2);               // ⟲ 记来源 (UI 点击路径也要记, 否则返回无历史)
                                gotoBlock(_sg2);
                                broadcast({ type: 'nav', ev: 'link-jump', link: _lk2, nav: cubeNavigator.snapshot() });
                                console.log('[LINK] 跳转(点击) → ' + _lk2 + ' ← 来源 ' + linkPathStr(_cp2));
                                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                                res.end(JSON.stringify({ ok: true, event: 'link-jump', link: _lk2, nav: cubeNavigator.snapshot() }));
                                return;
                            }
                        }
                    } catch (e) { console.log('[LINK] 点击跳转 × ' + e.message); }
                    navExecuteEmit(execAction, execLabel);
                }
                else if (r.event === 'mode') { /* mode switch */ }
                else if (r.event === 'descend') {
                    // 🧩 预置方块: UI 直击下钻同样实时刷新子体 (与 /nav-move descend 分支一致)
                    try {
                        const _pp = (cubeNavigator.getPath ? cubeNavigator.getPath() : []).map(x => ({ face: x.face, block: x.block }));
                        const _pslot = _pp.length ? cubeNavigator.getSlot(_pp) : null;
                        if (_pslot && presetKindOf(_pslot) && applyPresetToSlot(_pslot)) {
                            saveCubeTree();   // 固化: 防重启后回到旧快照
                            if (inNewTree()) broadcastNewTreeUpdated(); else broadcast({ type: 'cube-tree-refresh' });
                            console.log('[PRESET] 🧩 直击下钻刷新 ' + presetKindOf(_pslot) + ' 预置');
                        }
                    } catch (e) {}
                }
                res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
                res.end(JSON.stringify({ ok:true, event:r.event, nav, executed, action:execAction, face, block }));
                broadcast({ type:'nav', ev:r.event, nav, executed, action:execAction, face, block, mode: r.mode || null });
                try { captureSlotNav(activeBufferSlot()); } catch (e2) {}   // 🧩 记住该槽当前位置 (跨重启)
            } catch (e) {
                res.writeHead(500, { 'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'});
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // POST /library-add-action — 绑定模式实时添加动作: 入动作库 + 插入挂载的绑定树 + 保存配置
    // body: { category, action, label }
    if (req.method === 'POST' && req.url === '/library-add-action') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            const action = (typeof data.action === 'string') ? data.action.trim() : '';
            const label = (typeof data.label === 'string' && data.label.trim()) ? data.label.trim() : action;
            let category = (typeof data.category === 'string' && data.category.trim()) ? data.category.trim() : '实时';
            if (!action) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: 'need action' }));
                return;
            }
            try {
                if (!Array.isArray(CONFIG.customCategories)) CONFIG.customCategories = [];
                let cat = CONFIG.customCategories.find(c => c.name === category);
                if (!cat) { cat = { name: category, items: [] }; CONFIG.customCategories.unshift(cat); }
                cat.items = (cat.items || []).filter(it => it.action !== action);   // 同动作去重
                cat.items.push({ action, label });
                // extra 持久层: 防后续 stale 页面整份保存覆盖
                if (!libExtras[category]) libExtras[category] = [];
                libExtras[category] = libExtras[category].filter(it => it.action !== action);
                libExtras[category].push({ action, label });
                saveLibExtras();
                // 持久化整个 config (保留 gestures/dimensions 等其它键)
                atomicWrite(configLoader.CONFIG_PATH, JSON.stringify(CONFIG, null, 2), 'utf8');
                broadcast({ type: 'config-reload', config: CONFIG });
                // 插入挂载中的绑定树: 当前分类容器第一个空格 (让3D上立刻可见)
                let inserted = false, insertedFace = null, insertedBlock = null;
                if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'bind' && cubeNavigator && cubeNavigator.getSlot) {
                    try {
                        const pth = (cubeNavigator.getPath ? cubeNavigator.getPath().slice() : []);
                        const p0 = pth[0];
                        const catCell = p0 ? cubeNavigator.getSlot([p0]) : null;
                        let cont = (catCell && catCell.sub) ? catCell.sub : null;
                        if (!cont) {
                            // 当前位置无分类容器 → 按分类名找; 再不行 → 第一个有空位的分类
                            const rootNode = cubeNavigator.serialize();
                            let named = null, spaced = null;
                            if (rootNode && rootNode.faces) {
                                for (const f of ['U','D','F','B','R','L']) {
                                    for (const c of (rootNode.faces[f] || [])) {
                                        if (!c || !c.sub || !c.sub.faces) continue;
                                        if (!named && c.label === category) named = c.sub;
                                        const hasSpace = ['U','D','F','B','R','L'].some(ff => (c.sub.faces[ff] || []).some(x => x && x.type === 'empty' && !x.label));
                                        if (!spaced && hasSpace) spaced = c.sub;
                                    }
                                    if (named) break;
                                }
                            }
                            cont = named || spaced;
                        }
                        if (cont && cont.faces) {
                            // 插入顺序: 当前浏览面优先 (用户立即可见), 其余面兜底
                            const curF = (cubeNavigator.snapshot().face) || 'U';
                            const order = [curF].concat(['U','D','F','B','R','L'].filter(f => f !== curF));
                            for (const f of order) {
                                const arr = cont.faces[f] || [];
                                const ix = arr.findIndex(x => x && x.type === 'empty' && !x.label);
                                if (ix >= 0) {
                                    arr[ix] = { type: 'action', label: label.slice(0, 10), action };
                                    inserted = true; insertedFace = f; insertedBlock = ix + 1;
                                    break;
                                }
                            }
                        }
                    } catch (e) { console.log('[LIB-ADD] tree insert × ' + e.message); }
                }
                console.log('[LIB-ADD] [' + category + '] ' + action + ' (' + label + ')' + (inserted ? ' +绑定树' : ''));
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, category, inserted, insertedFace, insertedBlock, tree: inserted ? (cubeNavigator.serialize()) : null }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: e.message }));
            }
        });
        return;
    }

    // POST /library-add-category — 绑定模式根层实时添加分类
    // body: { name }
    if (req.method === 'POST' && req.url === '/library-add-category') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            const name = (typeof data.name === 'string' && data.name.trim()) ? data.name.trim() : '';
            if (!name) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: 'need name' }));
                return;
            }
            try {
                if (!Array.isArray(CONFIG.customCategories)) CONFIG.customCategories = [];
                if (CONFIG.customCategories.some(c => c.name === name)) {
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ ok: true, name, existed: true }));
                    return;
                }
                CONFIG.customCategories.push({ name, items: [] });
                if (!libExtras.__categories) libExtras.__categories = [];
                if (!libExtras.__categories.includes(name)) { libExtras.__categories.push(name); saveLibExtras(); }
                atomicWrite(configLoader.CONFIG_PATH, JSON.stringify(CONFIG, null, 2), 'utf8');
                broadcast({ type: 'config-reload', config: CONFIG });
                // 插入挂载中的绑定树根层: 第一个空格 (含空子体容器)
                let inserted = false;
                if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'bind' && cubeNavigator && cubeNavigator.getSlot) {
                    try {
                        // 插入顺序: 当前浏览面优先 (用户立即可见), 其余面兜底
                        const curF = (cubeNavigator.snapshot().face) || 'U';
                        const F6 = ['U','D','F','B','R','L'];
                        const order = [curF].concat(F6.filter(f => f !== curF));
                        for (const f of order) {
                            const arr = (rootNode && rootNode.faces && rootNode.faces[f]) || [];
                            const ix = arr.findIndex(x => x && x.type === 'empty' && !x.label);
                            if (ix >= 0) {
                                const faces = {};
                                F6.forEach(ff => { faces[ff] = []; for (let i = 0; i < 9; i++) faces[ff].push({ type: 'empty', label: '' }); });
                                // 直接写导航器真实树的格子 (含空子体容器)
                                const realCell = cubeNavigator.getSlot([{ face: f, block: ix + 1 }]);
                                if (realCell) {
                                    realCell.type = 'action'; realCell.label = name.slice(0, 10);
                                    realCell.sub = { meta: { label: name, kind: 'root' }, faces };
                                }
                                if (rootNode && rootNode.faces && rootNode.faces[f]) rootNode.faces[f][ix] = { type: 'action', label: name.slice(0, 10), sub: { meta: { label: name, kind: 'root' }, faces } };
                                inserted = true; insertedCatFace = f; insertedCatBlock = ix + 1;
                                console.log('[LIB-CAT] 分类插入 ' + f + (ix+1));
                                break;
                            }
                        }
                    } catch (e) { console.log('[LIB-CAT] tree insert × ' + e.message); }
                }
                console.log('[LIB-CAT] 新增分类 [' + name + ']' + (inserted ? ' +绑定树' : ''));
                var _tree = null;
                try { if (inserted) _tree = cubeNavigator.serialize(); } catch (_e2) { _tree = null; }
                if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, name, inserted, insertedFace, insertedBlock, tree: _tree }));
            } catch (e) {
                if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: e.message }));
            }
        });
        return;
    }

    // POST /bindtree-select — 绑定树导航中确认选中 (写入目标并退出绑定导航)
    // body: { action, label }
    if (req.method === 'POST' && req.url === '/bindtree-select') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            const action = (typeof data.action === 'string') ? data.action.trim() : '';
            const label = (typeof data.label === 'string' && data.label.trim()) ? data.label.trim() : action;
            if (!action || !treeSwaps.length || treeSwaps[treeSwaps.length - 1].kind !== 'bind') {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: 'not in bind nav' }));
                return;
            }
            const _top = treeSwaps.pop();
            try {
                cubeNavigator.importNavState(_top.saved);
                uiMode = 'action'; bindSince = 0;   // 恢复执行
                if (_top.targetPath) {
                    const _bslot = { type: 'action', label, action };
                    const _oldT = cubeNavigator.getSlot(_top.targetPath);
                    if (_oldT && _oldT.sub && _bslot && !_bslot.sub) _bslot.sub = _oldT.sub;
                    if (cubeNavigator.setSlot(_top.targetPath, _bslot)) { saveCubeTree(); }
                }
                broadcast({ type:'nav', ev: (_top.targetSlot != null || _top.slotPath) ? 'slot-bind' : 'bind-done', globalIdx: _top.targetSlot, slotPath: _top.slotPath, label, action, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                console.log('[BIND-TREE] select → ' + action + ' (' + label + ') 目标=' + (_top.targetSlot != null ? '槽位' + _top.targetSlot : (_top.slotPath || JSON.stringify(_top.targetPath))));
            } catch (e) { console.log('[BIND-TREE] select × ' + e.message); }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, event: 'bind-done' }));
        });
        return;
    }

    // POST /slot-groups/bind — 子体槽位绑定 (路径寻址, 持久化 slot-groups.json)
    // body: { path:'F>F3>U5', action, label } 或 { path, remove:true }
    if (req.method === 'POST' && req.url === '/slot-groups/bind') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            const full = (typeof data.path === 'string') ? data.path : '';
            const parts = full.split('>');
            const lastSeg = parts[parts.length - 1] || '';
            const face = lastSeg[0];
            const cell = parseInt(lastSeg.slice(1), 10);
            const contKey = parts.slice(0, -1).join('>');
            if (!contKey || !SLOT3D_FACES.includes(face) || !(cell >= 1 && cell <= 9)) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: 'bad path' }));
                return;
            }
            const cont = slotContainer(contKey);
            if (data.remove) {
                cont.faces[face][cell - 1] = { label: '', action: '' };
            } else if (typeof data.action === 'string' && data.action) {
                cont.faces[face][cell - 1] = { label: data.label || data.action, action: data.action };
            } else {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: 'need action or remove' }));
                return;
            }
            saveSlotGroups();
            console.log('[SLOT-GROUPS] bind ' + full + ' → ' + (data.remove ? '(removed)' : data.action));
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, path: full, sub: slot3d.sub ? slot3dSubPayload() : null }));
        });
        return;
    }

    // POST /gesture-live-sync — UI 实时绑定同步: 立即更新 modeGestureMap 供手势执行 (不等保存配置)
    // body: { seq:'FB\u0027F\u0027F', action, label, mode:'action', remove?:true }
    if (req.method === 'POST' && req.url === '/gesture-live-sync') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            const mode = (typeof data.mode === 'string' && data.mode) ? data.mode : 'action';
            const seq = (typeof data.seq === 'string') ? data.seq : '';
            if (!seq || !modeGestureMap[mode]) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: 'need seq + valid mode' }));
                return;
            }
            if (data.remove) {
                delete modeGestureMap[mode][seq];
                console.log('[LIVE-SYNC] - ' + mode + ' ' + seq);
            } else if (typeof data.action === 'string' && data.action) {
                // move 语义镜像: 同动作的其他槽位让位 (与客户端 addBinding 一致)
                const mm = modeGestureMap[mode];
                for (const k of Object.keys(mm)) {
                    if (k !== seq && mm[k] && mm[k].action === data.action) delete mm[k];
                }
                mm[seq] = { action: data.action, label: data.label || data.action };
                console.log('[LIVE-SYNC] + ' + mode + ' ' + seq + ' → ' + data.action);
            } else {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: 'need action or remove' }));
                return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true }));
        });
        return;
    }

    // POST /slot3d-select — 槽位模式下鼠标点击选格 (同步状态+广播, 不弹绑定)
    if (req.method === 'POST' && req.url === '/slot3d-select') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            const face = data.face, block = parseInt(data.block, 10);
            if (!slot3d.on) {
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: 'slot3d off' }));
                return;
            }
            if (SLOT3D_FACES.includes(face) && block >= 1 && block <= 9) {
                slot3d.face = face; slot3d.cell = block; slot3d.expectDigit = true;
                slot3d.buf = []; slot3d.prefix = null;
                const gi = slot3dGi();
                broadcast(slot3dNavMsg('block', { block, globalIdx: gi, slot3d: true }));
                console.log('[SLOT3D] select ' + face + ':' + block + ' gi=' + gi);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, event: 'block', face, block, globalIdx: gi, crumb: slot3dCrumb() }));
                return;
            }
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: false, error: 'need face + block(1-9)' }));
        });
        return;
    }

    // POST /gyro — 魔方陀螺仪姿态包 (gan-ble.py 转发; 仅鼠标模式开启时驱动光标)
    if (req.method === 'POST' && req.url === '/gyro') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            if (mouseMode) {
                try {
                    const q = JSON.parse(body).q;
                    if (!global.__gyroLog) global.__gyroLog = [];
                    global.__gyroLog.push([Date.now(), q]);
                    if (global.__gyroLog.length > 3000) global.__gyroLog.shift();
                    gyroToMouse(q);
                } catch (e) {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true }));
        });
        return;
    }

    // GET /gyro-dump — 落盘陀螺仪录制 (轴标定分析)
    if (req.method === 'GET' && req.url === '/gyro-dump') {
        const f = path.join(require('os').tmpdir(), 'gan-gyro-live.json');
        try {
            fs.writeFileSync(f, JSON.stringify(global.__gyroLog || []));
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, n: (global.__gyroLog || []).length, file: f }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: false, error: e.message }));
        }
        return;
    }

    // POST /nav-move — 流式推进一个原子动作 (U,U',D,D',F,F',B,B',R,R',L,L')
    // 语义见 cube-navigator.js: select-face / digit-block / R执行 / R'返回
    // POST /reader-state — 客户端上报分页阅读器开关状态 (打开时魔方=翻页器)
    if (req.method === 'POST' && req.url === '/reader-state') {
        let body = '';
        req.on('data', c => body += c);
        req.on('end', () => {
            try { const d = JSON.parse(body || '{}'); readerOpen = !!(d && d.open); if (!readerOpen) readerKeyBuf = []; } catch (e) {}
            console.log('[READER] 状态: ' + (readerOpen ? '打开 (魔方=翻页手势)' : '关闭'));
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, readerOpen: readerOpen }));
        });
        return;
    }

    if (req.method === 'POST' && req.url === '/nav-move') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            let data = {};
            try { data = JSON.parse(body); } catch {}
            const move = data.move;
            if (!cubeNavigator) {
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: 'navigator 未就绪' }));
                return;
            }
            if (typeof move !== 'string') {
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: false, error: 'need move', nav: cubeNavigator.snapshot() }));
                return;
            }

            bindWatchdog();
            // 💡 手势进度指示灯: 把当前 4 动缓冲长度广播给网页 (每转 1 次亮 1 个灯)
            if (typeof data.buf === 'number') {
                // ↩️ 手势第 1 动: 拍下完整快照 (供 D'D'D'D' 整块撤回)
                if ((data.buf | 0) === 1) navGestureSnap = captureNavGestureSnap();
                navBufCount = Math.max(0, Math.min(4, data.buf | 0));
                navBufSeq = Array.isArray(data.seq) ? data.seq.slice(0, 4) : [];
                broadcast({ type: 'gesture-buf', buf: navBufCount, seq: navBufSeq, cancel: !!data.cancel });
            }
            // 🎯 导航流模式: 4 步模式切换和弦
            //    navStream 下所有原子动作只走 /nav-move, 配置的 4 步和弦不会执行 → 模式切不了;
            //    而这些手势又和导航器的 execute/descend/back/root 冲突 → 先回退导航器再切模式
            let _modeChord = null;
            try {
                navUndoPush();
                // ══════════════════════════════════════════════════════════════
                // 🅱 备用机制:「必须凑满 4 动 + D'D'D'D' 撤回」—— 已停用(注释保留)
                //    停用原因: 漏掉一动就整组失效; 现改用「超时舍弃」(见 config.navPartialMs)
                //    恢复方法: 去掉下面 `@REVERT-4MOVES-BEGIN/END` 之间的注释符即可
                // ──────────────────────────────────────────────────────────────
                /* @REVERT-4MOVES-BEGIN
                if (!readerOpen && !vtFrozen) {
                    navCancelRun = (move === NAV_CANCEL_MOVE) ? navCancelRun + 1 : 0;
                    if (navCancelRun >= NAV_CANCEL_N) {
                        navCancelRun = 0;
                        // 优先: 整块还原「手势开始前」的快照 (指针/栈/选中记忆/模式)
                        const snap = navGestureSnap; navGestureSnap = null;
                        let okU = restoreNavGestureSnap(snap);
                        const modeBack = !!(snap && snap.mode && snap.mode !== uiMode);
                        if (modeBack) uiMode = snap.mode;
                        if (!okU) okU = navUndoRestoreBack(NAV_CANCEL_N);   // 兜底 (无 buf 上报时)
                        navUndoRing = [];                                   // 环已不可信, 清掉防串
                        navBufCount = 0; navBufSeq = [];
                        broadcast({ type: 'gesture-buf', buf: 0, seq: [], cancel: true });
                        broadcast({ type: 'nav', ev: 'undo', ok: okU, restored: !!snap, mode: uiMode,
                                    msg: "↩ 撤回 (D'D'D'D')", nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                        if (modeBack) {
                            broadcast({ type: 'nav', ev: 'mode', mode: uiMode, action: '', label: '',
                                        nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                        }
                        console.log("[UNDO] D'D'D'D' 撤回手势 → " + (okU ? ('已还原到手势前状态' + (snap ? ' (快照)' : ' (回退环)') + (modeBack ? ', 模式还原 ' + uiMode : '')) : '历史不足, 仅清空半截手势'));
                        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                        res.end(JSON.stringify({ ok: true, event: 'undo', undone: okU, nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
                        return;
                    }
                } else { navCancelRun = 0; }
                @REVERT-4MOVES-END */
                // 🅰 现机制: 超时舍弃 —— 半截 token 由 config.navPartialMs (当前 1500ms, 原 3000ms) 到期丢弃,
                //    下面的 expireTimeout() 每动检查一次, 清掉不完整的 token 再处理当前动作
                navCancelRun = 0;
                // Enter Return 和弦: 独立滑窗, 主树/临时树都生效
                _modeChord = navReturnChord(move);
                // 只在主 3D 树里接管模式和弦 (临时树内 RR'2/3/4 是下钻/返回/回根, 不可抢占)
                if (!_modeChord) _modeChord = (treeSwaps.length === 0) ? navChordModeSwitch(move) : (navChordModeSwitch('__skip__') && null);
            } catch (e) {}
            if (_modeChord) {
                // 会移动光标的和弦 → 回退导航器副作用; execute 类保留 (照常执行方块)
                const _keepNav = NAV_MODE_CHORD_KEEP_NAV[_modeChord.seq];
                if (!_keepNav) { try { navUndoRestoreBack(4); } catch (e) {} }
                // 🎹 动作和弦: navStream 下执行按键宏/文本/脚本 (事后回退导航副作用, 光标原地)
                if (_modeChord.exec) {
                    try { navExecuteEmit(_modeChord.action, _modeChord.label); } catch (e) {}
                    broadcast({ type: 'nav', ev: 'chord-exec', action: _modeChord.action, label: _modeChord.label, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                    console.log('[CHORD-EXEC] ' + _modeChord.seq + ' → ' + _modeChord.action + ' (navStream 动作和弦)');
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ ok: true, event: 'chord-exec', action: _modeChord.action, nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
                    return;
                }
                try { syncServerModeFromCommand(_modeChord.action); } catch (e) {}
                broadcast({ type: 'nav', ev: 'mode', mode: uiMode, action: _modeChord.action, label: _modeChord.label, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                console.log('[MODE-CHORD] ' + _modeChord.seq + ' → ' + _modeChord.action + ' (uiMode=' + uiMode + (_keepNav ? ', 保留导航' : ', 导航已回退') + ')');
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, event: 'mode-chord', mode: uiMode, action: _modeChord.action, nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
                return;
            }

            // 🖱 鼠标模式: 转面 = 鼠标动作 (和弦检测已在上一步完成 → LRLR 可正常退出)
            if (mouseMode) {
                mouseFaceAction(move);
                broadcast({ type: 'nav', ev: 'mouse-face', move: move, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, event: 'mouse-face', move: move }));
                return;
            }

            // ── 3D槽位模式: 扁平状态机 (与3D树完全分离, 不触碰 cubeNavigator) ──
            if (false && slot3d.on) {   // (已移除) 槽位模式 — 只保留3D树模式
                // 绑定模式中: 槽位状态冻结, 但原子动作仍广播 — 客户端绑定菜单靠它缓冲4步选择手势
                if (uiMode === 'bind') {
                    const bmsg = slot3dNavMsg('bind-move');
                    bmsg.move = move;
                    broadcast(Object.assign({ slot3d: true }, bmsg));
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ ok: true, event: 'bind-move', slot3d: true }));
                    return;
                }
                const evs = slot3dFeed(move);
                let lastEv = null; let lastResp = { ok: true, slot3d: true };
                for (const e of evs) {
                    if (e.ev === 'slot3d-toggle') {
                        slot3d.on = false;
                        broadcast({ type: 'nav', ev: 'slot3d-toggle', on: false, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                        lastEv = 'slot3d-toggle'; lastResp = { ok: true, event: 'slot3d-toggle', on: false };
                        console.log('[SLOT3D] OFF (L\u0027L+DD\u0027)');
                        continue;
                    }
                    if (e.ev === 'view') {
                        broadcast({ type: 'nav', ev: 'view', view: e.view, slot3d: true });
                        lastEv = 'view'; lastResp = { ok: true, event: 'view', view: e.view, slot3d: true };
                        continue;
                    }
                    if (e.ev === 'toggle-panel') {
                        broadcast({ type: 'nav', ev: 'toggle-panel', slot3d: true });
                        lastEv = 'toggle-panel'; lastResp = { ok: true, event: 'toggle-panel', slot3d: true };
                        continue;
                    }
                    if (e.ev === 'bind') {
                        const gi = slot3d.sub ? null : slot3dGi();
                        const slotPath = slot3d.sub ? (slot3d.sub.key + '>' + slot3d.sub.selFace + slot3d.sub.selCell) : null;
                        uiMode = 'bind'; bindSince = Date.now();   // 立即锁执行: 后续手势归绑定菜单, 不再触发快捷键 (退出时由客户端 syncBindMode 恢复)
                        broadcast(slot3dNavMsg('bind', { globalIdx: gi, slotPath, slot3d: true }));
                        lastEv = 'bind'; lastResp = { ok: true, event: 'bind', slot3d: true, globalIdx: gi, slotPath };
                        console.log('[SLOT3D] bind gi=' + gi + ' path=' + slotPath + ' (uiMode→bind)');
                        continue;
                    }
                    if (e.ev === 'execute') {
                        let bound = null;
                        if (slot3d.sub) {
                            const arr = slot3d.sub.faces[slot3d.sub.selFace] || [];
                            const c = arr[slot3d.sub.selCell - 1];
                            if (c && c.action) bound = { action: c.action, label: c.label || c.action };
                        } else {
                            const gi = slot3dGi();
                            if (gi != null) {
                                const g = Math.floor(gi / 9), sl = gi % 9;
                                const pair = GestureEngine.groupMoves(g);
                                const dm = GestureEngine.BLOCK_FACE_BY_GROUP[g] && GestureEngine.BLOCK_FACE_BY_GROUP[g][sl];
                                if (dm) {
                                    const seqStr = pair[0] + pair[1] + dm[0] + dm[1];
                                    bound = (modeGestureMap['action'] || {})[seqStr] || null;
                                }
                            }
                        }
                        if (bound && bound.action) {
                            navExecuteEmit(bound.action, bound.label || '');
                            broadcast(slot3dNavMsg('execute', { executed: true, action: bound.action, label: bound.label || '', slot3d: true }));
                            lastEv = 'execute'; lastResp = { ok: true, event: 'execute', executed: true, action: bound.action, slot3d: true };
                        } else {
                            broadcast(slot3dNavMsg('execute', { executed: false, slot3d: true }));
                            lastEv = 'execute'; lastResp = { ok: true, event: 'execute', executed: false, slot3d: true };
                        }
                        continue;
                    }
                    if (e.ev === 'descend') {
                        // 进入选中槽位的子体 (无则创建): 根层 key='页>面格'; 子体层 key=父key+'>面格'
                        slot3d.parents.push(slot3d.sub
                            ? { subKey: slot3d.sub.key, selFace: slot3d.sub.selFace, selCell: slot3d.sub.selCell }
                            : { page: slot3d.page, face: slot3d.face, cell: slot3d.cell });
                        const key = slot3d.sub
                            ? (slot3d.sub.key + '>' + slot3d.sub.selFace + slot3d.sub.selCell)
                            : slot3dSubKey();
                        const cont = slotContainer(key);
                        slot3d.sub = { key, faces: cont.faces, selFace: 'U', selCell: 1 };
                        saveSlotGroups();
                        broadcast(slot3dNavMsg('descend', { sub: slot3dSubPayload(), slot3d: true }));
                        lastEv = 'descend'; lastResp = { ok: true, event: 'descend', slot3d: true, sub: slot3dSubPayload() };
                        console.log('[SLOT3D] descend → ' + key);
                        continue;
                    }
                    if (e.ev === 'back') {
                        const p = slot3d.parents.pop();
                        if (p) {
                            if (p.subKey) {
                                const cont = slotGroups[p.subKey];
                                slot3d.sub = { key: p.subKey, faces: (cont && cont.faces) || slot3d.sub.faces, selFace: p.selFace, selCell: p.selCell };
                                broadcast(slot3dNavMsg('face', { sub: slot3dSubPayload(), slot3d: true }));
                                lastEv = 'face'; lastResp = { ok: true, event: 'face', slot3d: true, sub: slot3dSubPayload() };
                            } else {
                                slot3d.sub = null;
                                slot3d.page = p.page; slot3d.face = p.face; slot3d.cell = p.cell; slot3d.expectDigit = false;
                                broadcast(slot3dNavMsg('face', { face: slot3d.face, slot3d: true }));
                                lastEv = 'face'; lastResp = { ok: true, event: 'face', slot3d: true };
                            }
                            console.log('[SLOT3D] back → ' + (p.subKey || (p.page + '>' + p.face + p.cell)));
                        }
                        if (lastEv) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(lastResp)); return; }
                        continue;
                    }
                    // face / block
                    broadcast(Object.assign({ slot3d: true }, e));
                    lastEv = e.ev;
                    lastResp = Object.assign({ ok: true, slot3d: true, event: e.ev }, e);
                }
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify(lastResp));
                return;
            }

            // 词汇表冻结期: 手势缓冲, 每4动成组广播 (映射到 组x槽), 导航器完全不动
            if (vtFrozen && vtFrozenAt && Date.now() - vtFrozenAt > 60000) {
                vtFrozen = false; vtSeq = [];   // 60s 无心跳超时: 弹窗页已关也不永久卡死
                try { if (vtSavedNav) { cubeNavigator.importNavState(vtSavedNav); vtSavedNav = null; } } catch (e) {}
            }
            if (vtFrozen) {
                vtSeq.push(String(move));
                if (vtSeq.length >= 4) {
                    const _k = vtSeq.join('');
                    if (fileTableMode && _k === "L'L'L'L'") {
                        // 退出手势: 服务端直接关表+解冻 (不依赖页面状态, 任何情况都能退)
                        vtSeq = [];
                        fileTableMode = false; vtFrozen = false;
                        try { if (vtSavedNav) { cubeNavigator.importNavState(vtSavedNav); vtSavedNav = null; } } catch (e) {}
                        broadcast({ type: 'nav', ev: 'filetable-toggle', on: false, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                        console.log("[FT] 文件表退出 (L'L'L'L' 手势)");
                    } else {
                        broadcast({ type: 'nav', ev: fileTableMode ? 'ft-seq' : 'vt-seq', seq: vtSeq.slice() });
                        vtSeq = [];
                    }
                }
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, event: 'vt', vtBuffered: vtSeq.length, nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
                return;
            }

            // 超时兜底: 距上次动作过久, 清半截token / 回根 (防迷路)。
            // 先广播超时事件, 再处理本次 move (step 内部也会对跨时段拼接做保护)。
            const to = cubeNavigator.expireTimeout ? cubeNavigator.expireTimeout() : null;
            if (to && (to.clearedPartial || to.resetRoot)) {
                if (to.resetRoot) {
                    broadcast({ type: 'nav', ev: 'timeout-reset', nav: cubeNavigator.snapshot() });
                } else if (to.clearedPartial) {
                    broadcast({ type: 'nav', ev: 'timeout-clear', nav: cubeNavigator.snapshot() });
                }
            }

            // 📄 阅读器手势层: 打开期间魔方原子动作路由为阅读操作 (不喂导航器)
            if (readerOpen) {
                // ✕ 退出手势 L'L'L'L' (4 动缓冲识别; 兼容 LLLL / L'L'L'L)
                readerKeyBuf.push(String(move));
                if (readerKeyBuf.length > 4) readerKeyBuf.shift();
                const _rk = readerKeyBuf.join('');
                if (_rk === "L'L'L'L'" || _rk === 'LLLL' || _rk === "L'L'L'L") {
                    readerKeyBuf = [];
                    readerOpen = false;
                    broadcast({ type: 'nav', ev: 'reader-op', op: 'close', move: move });
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ ok: true, event: 'reader-op', op: 'close', via: "L'L'L'L'" }));
                    console.log("[READER] ✕ L'L'L'L' → 关闭");
                    return;
                }
                const _rop = { 'U': 'next', "U'": 'prev', 'D': 'prevItem', "D'": 'nextItem', 'R': 'fontUp', "R'": 'fontDown', 'F': 'close', "F'": 'close' }[move];
                if (_rop === 'close') { readerOpen = false; readerKeyBuf = []; }
                broadcast({ type: 'nav', ev: 'reader-op', op: _rop || 'noop', move: move });
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, event: 'reader-op', op: _rop || 'noop' }));
                console.log('[READER] 🎛 ' + move + ' → ' + (_rop || 'noop'));
                return;
            }

            const r = cubeNavigator.step(move);
            const nav = cubeNavigator.snapshot();

            console.log('[nav-move]', String(move), '→', r.event, '| tokBuf=' + JSON.stringify(nav.tokBuf || []), '| expectBlock=' + !!nav.expectBlock, '| face=' + nav.face, '| sel=' + nav.selected, '| stale=' + !!r.staleCleared, '| uiMode=' + uiMode, '| t=' + Date.now());

            // 📤 RR' 6 (数字6) = 导出: 与网页底栏「📤 导出」按钮完全一致
            //    把【当前缓冲区】写回它的来源文件 (覆盖, 不新建文件); 无来源文件 → 提示先导入/新建
            if (r.event === 'exportblk') {
                try {
                    const out = exportActiveSlot();
                    if (out.error) {
                        broadcast({ type: 'nav', ev: 'rule-toast', msg: '⚠ ' + out.error });
                        console.log('[EXPORT] RR\'+6 × ' + out.error);
                        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                        res.end(JSON.stringify({ ok: false, event: 'export-slot', error: out.error, nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
                        return;
                    }
                    broadcast({ type: 'nav', ev: 'export-slot', slot: out.slot, file: out.file, blocks: out.blocks,
                                msg: '📤 已写回 ' + out.file + ' · ' + out.blocks + ' 块',
                                slots: listBufferSlots(), nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                    broadcast({ type: 'nav', ev: 'rule-toast', msg: '📤 已写回 ' + out.file + ' · ' + out.blocks + ' 块' });
                    console.log("[EXPORT] RR'+6 写回: " + out.file + " (" + out.blocks + " 块)");
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ ok: true, event: 'export-slot', slot: out.slot, file: out.file, blocks: out.blocks, nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
                    return;
                } catch (e) {
                    console.log("[EXPORT] RR'+6 × " + e.message);
                    broadcast({ type: 'nav', ev: 'rule-toast', msg: '⚠ 导出失败: ' + e.message });
                }
            }

            /* ══════════════════════════════════════════════════════════════
               🅱 备用 (旧 RR'+6 行为): 导出当前方块(整格含子体)为新 3D 树文件
                  产物 exports/<块名>-<时间戳>.json + 登记 file-table.json
                  恢复: 去掉本注释块首尾标记即可 (下面的 if 保持原样)
            ──────────────────────────────────────────────────────────────
            if (r.event === 'exportblk') {
                try {
                    function cloneTree(o) { return o==null ? null : JSON.parse(JSON.stringify(o)); }
                    function nineEmpty() { var a=[]; for (var k=0;k<9;k++) a.push({ type:'empty', label:'' }); return a; }
                    var cf = r.face || (nav && nav.face);
                    var cb = (r.block !== undefined && r.block != null) ? r.block : (r.selected !== undefined && r.selected != null ? r.selected : (nav && nav.selected));
                    var pth = (cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath().slice() : (Array.isArray(nav.path)?nav.path.slice():[]);
                    var fpath = (pth||[]).concat([{ face: cf, block: cb }]);
                    var slot = (cubeNavigator && cubeNavigator.getSlot) ? cubeNavigator.getSlot(fpath) : null;
                    var lbl = (slot && slot.label) || ('导出块' + (cf||'') + (cb!=null?cb:''));
                    // 有子体 → 直接以子体为根 (平铺; 旧格式裹 U1 再载入会多一层)
                    // 叶子块(无子体) → 仍裹 U1 (根必须有 faces)
                    var root;
                    if (slot && slot.sub && slot.sub.faces) {
                        root = cloneTree(slot.sub);
                        root.meta = { label: lbl, kind: 'root' };
                    } else {
                        var faces0 = { U: nineEmpty(), D: nineEmpty(), R: nineEmpty(), L: nineEmpty(), B: nineEmpty(), F: nineEmpty() };
                        faces0.U[0] = slot ? cloneTree(slot) : { type: 'empty', label: '' };
                        root = { meta: { label: lbl, kind: 'root' }, faces: faces0 };
                    }
                    // 💾 保存到 exports/ 目录 + 登记文件表 (替代浏览器下载)
                    try {
                        const expDir = path.join(__dirname, 'exports');
                        if (!fs.existsSync(expDir)) fs.mkdirSync(expDir, { recursive: true });
                        const safe = String(lbl || 'block').replace(/[\/:*?"<>|\s]+/g, '_').slice(0, 40) || 'block';
                        const ts = new Date();
                        const stamp = ts.getFullYear() + String(ts.getMonth()+1).padStart(2,'0') + String(ts.getDate()).padStart(2,'0') + '-' + String(ts.getHours()).padStart(2,'0') + String(ts.getMinutes()).padStart(2,'0') + String(ts.getSeconds()).padStart(2,'0');
                        const fname = safe + '-' + stamp + '.json';
                        const fpath = path.join(expDir, fname);
                        fs.writeFileSync(fpath, JSON.stringify({ tree: root, label: lbl, crumb: (nav && nav.crumb) || '', ts: Date.now() }, null, 2), 'utf8');
                        let ft = [];
                        const ftF = path.join(__dirname, 'file-table.json');
                        try { ft = JSON.parse(fs.readFileSync(ftF, 'utf8') || '[]'); } catch (e) { ft = []; }
                        // 🗂 分组: 用保存时所在节点 (crumb 末段) 作为组名, 与词汇树"组"概念一致
                        var _crumbSeg = String((nav && nav.crumb) || '').split('›').map(function (x) { return x.trim(); }).filter(Boolean);
                        var _grp = _crumbSeg.length ? _crumbSeg[_crumbSeg.length - 1] : '未分组';
                        ft.unshift({ file: 'exports/' + fname, label: String(lbl || '').slice(0, 40), ts: Date.now(), group: String(_grp).slice(0, 24) || '未分组' });
                        if (ft.length > 200) ft = ft.slice(0, 200);
                        atomicWrite(ftF, JSON.stringify(ft, null, 2), 'utf8');
                        broadcast({ type:'nav', ev:'exportblk', label: lbl, saved: 'exports/' + fname, nav: cubeNavigator?cubeNavigator.snapshot():nav });
                        console.log('[EXPORT] 已保存: ' + fname);
                    } catch (e) { console.log('[EXPORT] × ' + e.message); }
                    res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
                    res.end(JSON.stringify({ ok:true, event:'exportblk', label:lbl, nav: cubeNavigator?cubeNavigator.snapshot():nav }));
                    return; // 由外层 for 结束当前请求(不再走后续兜底)
                } catch (e) {
                    console.log('[EXPORTBLK] × ' + e.message);
                }
            }

            ══════════════════════════════════════════════════════════════ */

            // ── 临时树(绑定/槽位): root/cancel=弹出恢复; bind的execute=写入/广播; slot的execute=放行触发 ──
            // (已移除) 槽位模式切换 — 只保留3D树模式
            if (r.event === 'slot3d-toggle') { console.log('[SLOT3D] 已禁用 (只保留3D树模式)'); }
            // 绑定树模式中 RR'8 (bindtext) = 实时添加动作: 客户端弹输入框, 直接入库+绑定
            if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'bind' && r.event === 'bindtext') {
                broadcast({ type:'nav', ev:'bindtext', bindNav: true, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
                res.end(JSON.stringify({ ok:true, event:'bindtext' }));
                return;
            }
            // 绑定树模式中 RR'1 对分类/子体格 = 选取该子树挂到目标节点 (动作叶子由 execute 拦截处理)
            //   树模式目标(targetPath): 整格写入目标块(含子体); 槽位模式(targetSlot/slotPath): 填充槽位子体组
            if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'bind' && r.event === 'descend'
                && nav.lastCmd && nav.lastCmd.name === 'execute') {   // RR'+UU 在分类格 = 选取子树挂载; RR'+UU' = 下钻浏览(放行)
                console.log('[ATTACH] 选取子体触发 lastCmd=' + JSON.stringify(nav.lastCmd));
                var _ta = treeSwaps[treeSwaps.length - 1];
                try {
                    var _pp = (cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath().slice() : [];
                    var _sf2 = r.face || (nav && nav.face);
                    var _sb2 = (r.block !== undefined && r.block != null) ? r.block : (nav && nav.selected);
                    var _pth3 = (_pp || []).concat([{ face: _sf2, block: _sb2 }]);
                    var _cell = (cubeNavigator && cubeNavigator.getSlot) ? cubeNavigator.getSlot(_pth3) : null;
                    var acts = [];
                    (function walk(c) {
                        if (!c || !c.sub || !c.sub.faces) return;
                        ['U','D','F','B','R','L'].forEach(function(f) {
                            (c.sub.faces[f] || []).forEach(function(cc) {
                                if (cc && cc.type === 'action' && (cc.action || cc.label)) acts.push({ label: cc.label || cc.action, action: cc.action || cc.label });
                            });
                            if (c.sub.faces[f]) (c.sub.faces[f] || []).forEach(function(cc) { if (cc && cc.sub) walk(cc); });
                        });
                    })(_cell);
                    if (_ta.targetPath) {
                        // 3D树目标: 先弹出恢复真实树, 再把选中节点(含子体)整格写入目标块
                        treeSwaps.pop();
                        cubeNavigator.importNavState(_ta.saved);
                        var _node = _cell ? JSON.parse(JSON.stringify(_cell)) : { type: 'action', label: '子体' };
                        if (!_node.type || _node.type === 'empty') _node = { type: 'action', label: (_cell && _cell.label) || '子体' };
                        if (cubeNavigator.setSlot(_ta.targetPath, _node)) { saveCubeTree(); }
                        uiMode = 'action'; bindSince = 0;
                        broadcast({ type:'nav', ev:'bind-done', label: _node.label || '', action: _node.action || '', tree: (cubeNavigator ? cubeNavigator.serialize() : null), nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                        console.log('[BIND-TREE] 选取子体→树块 ' + JSON.stringify(_ta.targetPath) + ' (' + (_node.label || '') + ')');
                    } else {
                        // 槽位目标: 动作填充槽位子体组
                        var _key = _ta.slotPath
                            ? (_ta.slotPath.split('>').slice(0, -1).join('>') + '>' + _ta.slotPath.split('>').pop()[0] + _ta.slotPath.split('>').pop().slice(1))
                            : slot3dSubKey();
                        var cont2 = slotContainer(_key);
                        ['U','D','F','B','R','L'].forEach(function(f) {
                            cont2.faces[f] = [];
                            for (var zi = 0; zi < 9; zi++) cont2.faces[f].push({ label: '', action: '' });
                        });
                        acts.slice(0, 54).forEach(function(a3, zi) {
                            cont2.faces[SLOT3D_FACES[Math.floor(zi / 9)]][zi % 9] = { label: a3.label, action: a3.action };
                        });
                        saveSlotGroups();
                        treeSwaps.pop();
                        uiMode = 'action'; bindSince = 0;
                        broadcast({ type:'nav', ev:'slot-bind', globalIdx: _ta.targetSlot, slotPath: _ta.slotPath, attached: true, subKey: _key, label: (_cell && _cell.label) || '子体', sub: (slot3d.sub && slot3d.sub.key === _key) ? slot3dSubPayload() : null, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                        console.log('[SLOT3D] 选取子体 ' + _key + ' ← ' + acts.length + ' 动作');
                    }
                } catch(ea) { console.log('[ATTACH] × ' + ea.message); }
                res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
                res.end(JSON.stringify({ ok:true, event:'attached' }));
                return;
            }
            // 绑定树模式中再次 R'R+D'D = 完整退出绑定模式回3D树 (无论当前在动作层还是分类层)
            if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'file' && (r.event === 'bind' || r.event === 'repeat-last')) {
                popAllFileTrees();
                uiMode = 'action'; bindSince = 0;
                broadcast({ type: 'nav', ev: 'file-exit', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                console.log("[FILE-TREE] 退出 (R'R+D'D)");
                res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
                res.end(JSON.stringify({ ok:true, event:'file-exit' }));
                return;
            }
            if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'vocab' && (r.event === 'bind' || r.event === 'repeat-last')) {
                // 🌳 新3D树内 R'R+D'D = 绑定模式 (目标=新树当前块, 选动作写入新树)
                //    (退出新树用 RR'DD 或 RR'4 — 两者仍有效)
                const _ntp = newTreeCurPath();
                const _groot = CubeNavigator.migrateGestures((CONFIG && CONFIG.gestures) || [], {});
                const _savedNow = cubeNavigator.exportNavState();
                treeSwaps.push({ kind: 'bind', saved: _savedNow, realSaved: _savedNow, targetPath: _ntp });
                if (cubeNavigator.setTreeTag) cubeNavigator.setTreeTag('bind');
                cubeNavigator.importNavState({ root: _groot, stack: [{ node: _groot, face: 'U', selected: 1 }] });
                if (cubeNavigator.setTimeouts) cubeNavigator.setTimeouts(NAV_PARTIAL_MS, NAV_RESET_MS);
                uiMode = 'bind'; bindSince = Date.now();
                broadcast({ type:'nav', ev:'tree-enter', kind:'bind', depth: treeSwaps.length, tree: CubeNavigator.serialize(_groot), nav: cubeNavigator.snapshot() });
                console.log('[NEW-TREE] 🌳 内绑定模式 (目标=新树 ' + linkPathStr(_ntp) + ')');
                res.writeHead(200, {'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*'});
                res.end(JSON.stringify({ ok:true, event:'bind-enter', target: _ntp }));
                return;
            }
            if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'bind' && (r.event === 'bind' || r.event === 'repeat-last')) {
                var _tb = treeSwaps.pop();
                cubeNavigator.importNavState(_tb.saved);
                uiMode = 'action'; bindSince = 0;   // 恢复执行
                saveCubeTree();   // 磁盘自愈: 写回真实3D树 (修复历史污染)
                broadcast({ type:'nav', ev:'bind-exit', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                console.log('[BIND-TREE] 退出绑定 → 回3D树');
                res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
                res.end(JSON.stringify({ ok:true, event:'bind-exit' }));
                return;
            }
            if (treeSwaps.length && (r.event === 'root' || r.event === 'cancel') && treeSwaps[treeSwaps.length - 1].kind === 'file') {
                popAllFileTrees();
                uiMode = 'action'; bindSince = 0;
                broadcast({ type: 'nav', ev: 'file-exit', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                console.log("[FILE-TREE] 退出 (RR'4 回根)");
                res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
                res.end(JSON.stringify({ ok:true, event:'file-exit' }));
                return;
            }
            if (treeSwaps.length && (r.event === 'root' || r.event === 'cancel') && treeSwaps[treeSwaps.length - 1].kind === 'vocab') {
                popAllVocabTrees();
                uiMode = 'action'; bindSince = 0;
                broadcast({ type:'nav', ev:'vocab-exit', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                console.log("[VOCAB-TREE] 退出 (RR'4 回根)");
                res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
                res.end(JSON.stringify({ ok:true, event:'vocab-exit' }));
                return;
            }
            if (treeSwaps.length && (r.event === 'root' || r.event === 'cancel')) {
                var _tp = treeSwaps.pop();
                cubeNavigator.importNavState(_tp.saved);
                uiMode = 'action'; bindSince = 0;   // 弹出恢复执行
                broadcast({ type:'nav', ev: treeSwaps.length ? 'tree-pop' : 'tree-exit', depth: treeSwaps.length, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
            } else if (treeSwaps.length && r.event === 'execute') {
                const _th = tempTreeExecute(r);
                if (_th) {
                    res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
                    res.end(JSON.stringify({ ok:true, event:_th.ev }));
                    return;
                }
                var _top = treeSwaps[treeSwaps.length - 1];
                if (_top.kind === 'bind') {
                    try {
                        cubeNavigator.importNavState(_top.saved);
                        var _bslot = { type: 'action', label: (r.label || r.action), action: r.action };
                        if (_top.targetPath) {
                            var _oldT = cubeNavigator.getSlot(_top.targetPath);
                            if (_oldT && _oldT.sub && !_bslot.sub) _bslot.sub = _oldT.sub;
                            if (cubeNavigator.setSlot(_top.targetPath, _bslot)) { saveCubeTree(); }
                        }
                        treeSwaps.pop();
                        uiMode = 'action'; bindSince = 0;   // 退出绑定导航, 恢复执行
                        saveCubeTree();   // 磁盘自愈
                        broadcast({ type:'nav', ev: (_top.targetSlot != null || _top.slotPath) ? 'slot-bind' : 'bind-done', globalIdx: _top.targetSlot, slotPath: _top.slotPath, label: _bslot.label, action: _bslot.action, tree: (cubeNavigator ? cubeNavigator.serialize() : null), nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                    } catch(eb) { console.log('[TREE] × ' + eb.message); }
                    res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*' });
                    res.end(JSON.stringify({ ok:true, event:'bind-done' }));
                    return;
                }
                // slot 类: 放行 → 正常 execute 广播, 客户端触发槽位动作
            }
            // LL: 4=标记源A(记其绝对路径)；5=将"当前(任意层)B"与A整格(含sub)互换；同层时选中B亦自动换
            function swapTwo(pA, pB) {
                try {
                    function raw(o) { return JSON.parse(JSON.stringify(o || null)); }
                    const a0 = cubeNavigator.getSlot(pA), b0 = cubeNavigator.getSlot(pB);
                    if (a0 && b0 && cubeNavigator.setSlot(pA, raw(b0)) && cubeNavigator.setSlot(pB, raw(a0))) saveCubeTree();
                    broadcast({ type: 'nav', ev: 'swapped', nav: cubeNavigator ? cubeNavigator.snapshot() : nav, a: pA, b: pB });
                } catch (e) { console.log('[SWAP] \u00d7 ' + e.message); } finally { swapMark = null; }
            }
            function curPathBlock() {
                const p0 = (cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath().slice() : (Array.isArray(nav.path) ? nav.path.slice() : []);
                const cf = r.face || (nav && nav.face);
                const cb = (r.block !== undefined && r.block != null) ? r.block : (nav && nav.selected);
                return { path: p0, face: cf, block: cb };
            }
            if (r.event === 'swapmark') {
                const v = curPathBlock();
                swapMark = (v.face && v.block) ? v : null;
                broadcast({ type: 'nav', ev: 'swapmark', nav: cubeNavigator ? cubeNavigator.snapshot() : nav, face: v.face, block: v.block });
            } else if (r.event === 'swapnow' && swapMark) {
                const v = curPathBlock();
                const pA = (swapMark.path || []).concat([{ face: swapMark.face, block: swapMark.block }]);
                const pB = (v.path || []).concat([{ face: v.face, block: v.block }]);
                swapTwo(pA, pB);
            }
            // 下钻创建子体后 → 持久化
            if (r.event === 'descend' && r.created === true) {
                try { saveCubeTree(); console.log('[CUBETREE] 新子体已持久化'); } catch(e) { console.log('[CUBETREE] save × ' + e.message); }
            }
                        // LL'(L′-L) 清除当前块绑定 (mode:1=动作,2=子体,3=动作+子体)
            if (r.event === 'clear-action' || r.event === 'clear') {
                var modec = (r.event === 'clear') ? (r.mode || 1) : 1;
                // 🖥💻 终端树特化: 在会话块/窗口块上清空(mode3) = 删除该 tmux 会话/窗口
                if (modec === 3 && cubeNavigator && cubeNavigator.getSlot) {
                    try {
                        var _wsF = r.face || (nav && nav.face);
                        var _wsB = (r.block !== undefined && r.block != null) ? r.block : ((r.selected !== undefined && r.selected != null) ? r.selected : (nav && nav.selected));
                        var _wsP = (cubeNavigator.getPath ? cubeNavigator.getPath().slice() : []).concat([{ face: _wsF, block: _wsB }]);
                        var _wsSlot = cubeNavigator.getSlot(_wsP);
                        var _wsM = /^\/api\/terminal\/s\/([^/]+)(?:\/w\/([^/]+))?$/.exec(String((_wsSlot && _wsSlot.action) || ''));
                        if (_wsM) {
                            var _tname = decodeURIComponent(_wsM[1]);
                            if (_wsM[2]) {
                                var _twin = decodeURIComponent(_wsM[2]);
                                shRun('tmux kill-window -t ' + shq(_tname + ':' + _twin), 4000);
                                broadcast({ type: 'nav', ev: 'dsh-answer', title: 'terminal', op: 'kill-window', answer: '🗑 已删除窗口 ' + _tname + ':' + _twin });
                            } else {
                                shRun('tmux kill-session -t ' + shq(_tname), 4000);
                                broadcast({ type: 'nav', ev: 'dsh-answer', title: 'terminal', op: 'kill-session', answer: '🗑 已删除会话 ' + _tname });
                            }
                            try {
                                var _wms = findMountSlot('/api/terminal');
                                if (_wms) {
                                    applyTerminalSubtree(_wms); saveCubeTree();
                                    // 当前正下钻在终端树里且节点与挂载 sub 分叉 → 原位同步 (列表立刻前移)
                                    var _stK = cubeNavigator.exportNavState();
                                    var _curNode = _stK.stack.length ? (_stK.stack[_stK.stack.length - 1].node || null) : null;
                                    if (_curNode && _wms.sub && _curNode !== _wms.sub && _curNode.faces) {
                                        _curNode.faces = _wms.sub.faces;
                                        if (_wms.sub.meta) _curNode.meta = _wms.sub.meta;
                                    }
                                }
                            } catch (e) { console.log('[TERMKILL] regen × ' + e.message); }
                            broadcast({ type: 'cube-tree-refresh' });
                            console.log('[TERMKILL] LL+3 on ' + (_wsM[2] ? 'window ' + _tname + ':' + _twin : 'session ' + _tname));
                            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                            res.end(JSON.stringify({ ok: true, event: 'term-kill', target: _wsM[2] ? (_tname + ':' + _twin) : _tname }));
                            return;
                        }
                    } catch (e) { console.log('[TERMKILL] × ' + e.message); }
                }
                // 🖥 emacs 特化: 缓冲区块上全清(mode 3) = kill-buffer (先备份内容到 exports/trash/)
                if (modec === 3 && cubeNavigator && cubeNavigator.getSlot) {
                    try {
                        var _eF = r.face || (nav && nav.face);
                        var _eB = (r.block !== undefined && r.block != null) ? r.block : ((r.selected !== undefined && r.selected != null) ? r.selected : (nav && nav.selected));
                        var _eP = (cubeNavigator.getPath ? cubeNavigator.getPath().slice() : []).concat([{ face: _eF, block: _eB }]);
                        var _eS = cubeNavigator.getSlot(_eP);
                        var _eM = /^\/api\/emacs\/s\/([^/]+)$/.exec(String((_eS && _eS.action) || ''));
                        if (_eM && emacsEnabled()) {
                            var _eName = decodeURIComponent(_eM[1]);
                            (async () => {
                                const rb = await emacsEvalSafe('(with-current-buffer ' + emacsBufElisp(_eName) + ' (buffer-substring-no-properties (point-min) (point-max)))', 2000);
                                let bk = '';
                                if (rb.out) { try { const td = path.join(__dirname, 'exports', 'trash'); if (!fs.existsSync(td)) fs.mkdirSync(td, { recursive: true }); bk = path.join('exports', 'trash', Date.now() + '-emacs-' + _eName.replace(/[^\w\u4e00-\u9fff-]/g, '-') + '.txt'); fs.writeFileSync(path.join(__dirname, bk), String(rb.out).replace(/^"|"$/g, '').replace(/\\n/g, '\n'), 'utf8'); } catch (e) {} }
                                const rk = await emacsEvalSafe('(condition-case _e (progn (kill-buffer ' + emacsBufElisp(_eName) + ') "killed") (error (format "× %s" _e)))', 1500);
                                broadcast({ type: 'nav', ev: 'dsh-answer', title: '🖥 emacs', op: 'kill-buffer', answer: (rk.error ? ('× ' + rk.error) : ('🗑 已关闭缓冲区 ' + _eName + (bk ? ' · 备份 ' + bk : ''))) });
                                await emacsBuffers(); emacsRefreshTree('kill-buffer(gesture)');
                            })();
                            console.log('[EMACSKILL] LL+3 on 缓冲区块 → ' + _eName);
                            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                            res.end(JSON.stringify({ ok: true, event: 'emacs-kill-buffer', buffer: _eName }));
                            return;
                        }
                    } catch (e) { console.log('[EMACSKILL] × ' + e.message); }
                }
                // 📁 文件树特化: 在文件块上清空/清子体(mode 2/3) = 从文件表删除该文件 (与终端树删会话同法)
                //    文件树是"文件表的只读视图", 本地清空不会持久 → 必须落到文件表, 否则切模式回来又出现
                if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'file' && (modec === 2 || modec === 3) && cubeNavigator && cubeNavigator.getSlot) {
                    try {
                        var _ftF = r.face || (nav && nav.face);
                        var _ftB = (r.block !== undefined && r.block != null) ? r.block : ((r.selected !== undefined && r.selected != null) ? r.selected : (nav && nav.selected));
                        var _ftP = (cubeNavigator.getPath ? cubeNavigator.getPath().slice() : []).concat([{ face: _ftF, block: _ftB }]);
                        var _ftS = cubeNavigator.getSlot(_ftP);
                        var _ftM = /^__(?:ftload|ftattach)__(.+)$/.exec(String((_ftS && _ftS.action) || ''));
                        if (_ftM) {
                            var _del = doDeleteCubeFile(_ftM[1]);
                            broadcast({ type: 'nav', ev: 'file-del', file: _ftM[1], removed: _del.removed, count: _del.count, files: _del.files, nav: cubeNavigator.snapshot() });
                            broadcast({ type: 'nav', ev: 'dsh-answer', title: '📁 文件树', op: 'ft-del', answer: '🗑 已从文件表删除 ' + String((_ftS && _ftS.label) || _ftM[1]).slice(0, 24) + ' (登记 ' + _del.count + ')' });
                            console.log('[FTDEL] LL+' + modec + ' on 文件块 → 已删除 ' + _ftM[1]);
                            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                            res.end(JSON.stringify({ ok: true, event: 'file-del', file: _ftM[1], count: _del.count }));
                            return;
                        }
                        // 非文件块 (组/根/更深层): 明确告知文件树是只读视图, 别让用户以为删掉了
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '📁 文件树', op: 'ft-readonly', answer: 'ℹ️ 文件树是只读视图 — 改内容: 对文件块按 RR\'2 挂为可编辑新3D树; 删文件: 用「🗑 删除」组, 或对文件块按 L\'L+3 (L\' L U\' U)' });
                        console.log('[FTDEL] 非文件块 → 只读提示');
                        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                        res.end(JSON.stringify({ ok: true, event: 'ft-readonly' }));
                        return;
                    } catch (e) { console.log('[FTDEL] × ' + e.message); }
                }
                // 绑定树模式: 清分类格(mode3) → 同步删除动作库配置中的分类 (持久化删除)
                if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'bind' && modec === 3 && cubeNavigator && cubeNavigator.getSlot) {
                    try {
                        var _cp = (cubeNavigator.getPath ? cubeNavigator.getPath().slice() : []);
                        if (_cp.length === 0) {
                            var _csel = (nav && nav.face) ? nav.face : 'U';
                            var _cblk = (nav && nav.selected) || 1;
                            var _ccell = cubeNavigator.getSlot([{ face: _csel, block: _cblk }]);
                            if (_ccell && _ccell.label) {
                                var _cname = _ccell.label;
                                if (Array.isArray(CONFIG.customCategories)) {
                                    CONFIG.customCategories = CONFIG.customCategories.filter(c => c.name !== _cname);
                                }
                                if (libExtras.__categories) libExtras.__categories = libExtras.__categories.filter(n => n !== _cname);
                                delete libExtras[_cname];
                                saveLibExtras();
                                atomicWrite(configLoader.CONFIG_PATH, JSON.stringify(CONFIG, null, 2), 'utf8');
                                broadcast({ type: 'config-reload', config: CONFIG });
                                console.log('[BIND-TREE] 删除分类 [' + _cname + '] → 已同步删除动作库配置');
                            }
                        }
                    } catch (e) { console.log('[BIND-TREE] 删分类 × ' + e.message); }
                }
                try {
                    var selFace = r.face || (nav && nav.face);
                    var selBlk = (r.block !== undefined && r.block != null) ? r.block : (r.selected !== undefined && r.selected != null ? r.selected : (nav && nav.selected));
                    var pp = (cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath().slice() : (Array.isArray(nav.path) ? nav.path.slice() : []);
                    var pth2 = (pp || []).concat([{ face: selFace, block: selBlk }]);
                    var c2 = (cubeNavigator && cubeNavigator.getSlot) ? cubeNavigator.getSlot(pth2) : null;
                    var ns2 = null;
                    // ↩️ 撤回快照: 清除前保存被清的块 (深拷贝)
                    if (c2 && (c2.label || c2.action || c2.sub)) {
                        clearUndoStack.push({
                            path: pth2.map(function (x) { return { face: x.face, block: x.block }; }),
                            slot: JSON.parse(JSON.stringify(c2)),
                            mode: modec, ts: Date.now()
                        });
                        if (clearUndoStack.length > 10) clearUndoStack.shift();
                    }
                    if (c2) {
                        if (modec === 3) ns2 = { type: 'empty', label: '' };
                        else if (modec === 2) {
                            ns2 = { type: 'action', label: c2.label || '', action: (c2.action != null && c2.action !== '') ? c2.action : (c2.label || '') };
                            if (!ns2.label && !ns2.action) ns2 = { type: 'empty', label: '' };
                        } else {
                            // 1: 清动作保留 label/sub
                            if (c2.sub) ns2 = { type: (c2.type && c2.type !== 'empty') ? c2.type : 'action', label: c2.label || '', sub: c2.sub };
                            else ns2 = { type: 'action', label: c2.label || '', action: '' };
                            if (ns2.type === 'empty' || (!ns2.label && !ns2.action && !ns2.sub)) ns2 = { type: 'empty', label: '' };
                        }
                    }
                    if (ns2) { if (cubeNavigator && cubeNavigator.setSlot && cubeNavigator.setSlot(pth2, ns2)) { saveCubeTree(); } }
                    broadcast({ type: 'nav', ev: 'cleared', mode: modec, nav: cubeNavigator ? cubeNavigator.snapshot() : nav, face: selFace, block: selBlk });
                    if (clearUndoStack.length) broadcast({ type: 'nav', ev: 'rule-toast', msg: '已清除 · L撇 L U U 撤回' });
                } catch (e) { console.log('[CLEAR] × ' + e.message); }
            }            let executed = false, execAction = '', execLabel = '';

            // 执行 / 模式切换 / 下钻 等事件处理
            if (r.event === 'execute') {
                executed = true; execAction = String(r.action || ''); execLabel = r.label || '';
                // —— 最简单：块动作写 @path（或 !path / @c）→ 不触发键，只打印该块完整路径供 Agent ——
                const act0 = execAction.trim();
                if (act0 === '@path' || act0 === '!path' || act0 === '@c' || act0 === '!printPath' || act0 === '!where') {
                    const cpth = (cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath() : [];
                    const base = (cubeTreeRoot && cubeTreeRoot.meta && cubeTreeRoot.meta.label) || '仓库';
                    const segs = cpth.map(function (sg) { return (sg.face || '') + (sg.block != null ? sg.block : ''); });
                    const curFace = r.face || (nav && nav.face);
                    const curBlk = (r.block !== undefined && r.block != null) ? r.block : (r.selected !== undefined && r.selected != null ? r.selected : (nav && nav.selected));
                    if (curFace) segs.push(curFace + (curBlk != null ? curBlk : ''));
                    const tracePath = base + (segs.length ? (' › ' + segs.join(' › ')) : '');
                    const readable = (nav && nav.crumb) || tracePath;
                    console.log('[PATH] ' + tracePath);
                    // —— 把“坐标”像文本一样打到你当前焦点输入框(纯 ASCII 避开中文/输入法错位)；不回车，便于你自行回车后交 Agent ——
                    try {
                        const coord = segs.join('/');       // 如 U3 或 U1/U2；Agent 用 cube-expand 可解析
                        if (IS_WIN) {
                            platform.typeText(coord);        // 🪟 Windows 桥: 类型到焦点窗口
                        } else {
                            const esc = coord.replace(/'/g, "'/\\''");
                            const { execSync } = require('child_process');
                            execSync("xdotool type --clearmodifiers --delay 2 '" + esc + "'", { timeout: 3000 });
                        }
                    } catch (e) { console.log('[PATH] type × ' + e.message); }
                    pushRecent({ type: 'cmd', ts: Date.now(), mode: uiMode, action: '@path', label: tracePath, sequenceType: 'path' });
                    broadcast({ type: 'agent', kind: 'path', text: tracePath, crumb: readable });
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ ok: true, event: 'execute', pathOnly: true, path: tracePath, crumb: readable, nav: nav }));
                    return;
                }
                // 🖼 图片方块: action = #image:<id> → 展示 (不触发按键)
                if (/^#image:/.test(String(execAction || ''))) {
                    const iid = String(execAction).slice(7);
                    broadcast({ type: 'nav', ev: 'image-show', id: iid, label: execLabel, nav: nav });
                    console.log('[IMAGE] 展示: ' + iid);
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ ok: true, event: 'image-show', id: iid, nav: nav }));
                    return;
                }
                // 🔊 音效方块: action = #sound:<id> → 播放 (不触发按键)
                if (/^#sound:/.test(String(execAction || ''))) {
                    const sid = String(execAction).slice(7);
                    playSound(sid, { rate: (r.attrs && r.attrs.rate) || 1, label: execLabel });
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ ok: true, event: 'sound-play', id: sid, nav: nav }));
                    return;
                }
                // 🔗 超链接方块: 有 link (或 action = #goto:路径) → 跳转而非执行
                try {
                    const _cpath = ((cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath() : []).concat([{ face: r.face || (nav && nav.face), block: (r.block != null ? r.block : (nav && nav.selected)) }]);
                    const _cslot = cubeNavigator.getSlot ? cubeNavigator.getSlot(_cpath) : null;
                    const _link = (_cslot && _cslot.link) || ((_cslot && /^#goto:/.test(String(_cslot.action || ''))) ? String(_cslot.action).slice(6) : '');
                    if (_link) {
                        const _segs = parseLinkPath(_link);
                        if (_segs.length) {
                            pushLinkJump(_cpath);      // ⟲ 记来源 (手势/键盘执行链接块的路径 — 最常用, 之前漏了!)
                            gotoBlock(_segs);
                            broadcast({ type: 'nav', ev: 'link-jump', link: _link, nav: cubeNavigator.snapshot() });
                            console.log('[LINK] 跳转 → ' + _link + ' ← 来源 ' + linkPathStr(_cpath));
                            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                            res.end(JSON.stringify({ ok: true, event: 'link-jump', link: _link, nav: cubeNavigator.snapshot() }));
                            return;
                        }
                    }
                } catch (e) { console.log('[LINK] 跳转 × ' + e.message); }
                navExecuteEmit(execAction, execLabel);
            } else if (r.event === 'linkmark') {
                // 🔗 R'R+8: 标记当前方块为链接目标
                const _p = ((cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath() : []).concat([{ face: r.face || (nav && nav.face), block: (r.block != null ? r.block : (nav && nav.selected)) }]);
                linkMark = _p;
                broadcast({ type: 'nav', ev: 'linkmark', path: linkPathStr(_p), nav });
                console.log('[LINK] 标记目标 = ' + linkPathStr(_p));
            } else if (r.event === 'linknow') {
                // 🔗 R'R+9 两态: 无标记 → 标记当前位置; 有标记 → 当前块链接到它 (原 8/9 成对, 8 让位给哲学阐释)
                const _lp = ((cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath() : []).concat([{ face: r.face || (nav && nav.face), block: (r.block != null ? r.block : (nav && nav.selected)) }]);
                if (!linkMark) {
                    linkMark = _lp;
                    broadcast({ type: 'nav', ev: 'linkmark', path: linkPathStr(_lp), nav });
                    broadcast({ type: 'nav', ev: 'dsh-answer', title: '🔗 链接', op: 'linkmark', answer: '📌 已标记目标 ' + linkPathStr(_lp) + ' — 到源方块按 R\'R+9 建链接 (可连多个块); 在标记块上再按一次=取消' });
                    console.log('[LINK] 标记目标 = ' + linkPathStr(_lp));
                } else {
                    try {
                        const _cp = ((cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath() : []).concat([{ face: r.face || (nav && nav.face), block: (r.block != null ? r.block : (nav && nav.selected)) }]);
                        // ✖ 光标还在标记块上再按一次 = 取消标记 (toggle)
                        if (linkPathStr(_cp) === linkPathStr(linkMark)) {
                            const _was = linkPathStr(linkMark);
                            linkMark = null;
                            broadcast({ type: 'nav', ev: 'dsh-answer', title: '🔗 链接', op: 'linkclear', answer: '✖ 已取消链接标记 ' + _was });
                            console.log('[LINK] 取消标记 ' + _was);
                            return;
                        }
                        const _old = cubeNavigator.getSlot(_cp) || {};
                        const _str = linkPathStr(linkMark);
                        // 🔗 图标 + 源方块原文 (源空→目标原文→路径)
                        const _slot = Object.assign({}, _old, { type: 'link', link: _str, action: '#goto:' + _str, label: linkLabelFor(_old, linkMark) });
                        if (cubeNavigator.setSlot(_cp, _slot)) saveCubeTree();
                        broadcast({ type: 'nav', ev: 'link-set', link: _str, at: linkPathStr(_cp), nav });
                        console.log('[LINK] 已设链接 ' + linkPathStr(_cp) + ' → ' + _str);
                    } catch (e) { console.log('[LINK] × ' + e.message); }
                }
            } else if (r.event === 'philosophy') {
                // 🧠 R'R+8: 问 pi 当前方块词汇的哲学阐释 → 简化成子体 (释义/关键词/关联链接)
                try {
                    const _pp = ((cubeNavigator && cubeNavigator.getPath) ? cubeNavigator.getPath() : []).concat([{ face: r.face || (nav && nav.face), block: (r.block != null ? r.block : (nav && nav.selected)) }]);
                    const _sl = cubeNavigator.getSlot(_pp) || {};
                    const _lbl = String(_sl.label || _sl.action || '').trim();
                    if (!_lbl) { broadcast({ type: 'nav', ev: 'dsh-answer', title: '🧠 哲学', op: 'philosophy', answer: '× 当前方块没有文字内容' }); }
                    else {
                        const _ctx0 = navAncestorContext(_pp);
                        _ctx0.pop();   // 去掉自己, 只留父层
                        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🧠 哲学', op: 'philosophy', answer: '⏳ 正在问 pi: 「' + _lbl.slice(0, 20) + '」' + (_ctx0.length ? ' (语境: ' + _ctx0.join(' › ') + ')' : '') + ' 的哲学阐释…' });
                        piPhilosophy(_pp, _lbl);
                    }
                } catch (e) { console.log('[PHILO] × ' + e.message); }
            } else if (r.event === 'repeat-last' || r.event === 'bind') {
                // ↻ RR'+7 = 重复执行上一个历史方块
                //    (原为「绑定模式」— 客户端早已移除该菜单 ✗, 这一格闲置 → 改用途)
                //    ⚠️ 词汇/新3D树里的 R'R+D'D 进「绑定树」在更前面单独处理 ✓ 不受影响
                repeatLastBlock();
            } else if (r.event === 'bindtext' && explodeMode) {
                // 爆炸图模式下禁用添加词汇 (状态由页面经 /explode-active 上报, 服务端镜像)
                broadcast({ type: 'nav', ev: 'bindtext-disabled' });
            } else if (r.event === 'bindtext') {
                // 文本/语音绑定 (RR' 8): 弹输入框; 同时冻结手势流 — 弹窗内 LLLL/UUUU/L'L'L'L' 走 vt-seq
                // (爆炸图模式下的禁用由页面本地状态判断, 见客户端 bindtext 处理器)
                try {
                    const _bs = cubeNavigator.exportNavState ? cubeNavigator.exportNavState() : null;
                    vtSavedNav = _bs ? { root: _bs.root, rootSel: _bs.rootSel, stack: _bs.stack.map(function (e) { return Object.assign({}, e); }) } : null;
                } catch (e) { vtSavedNav = null; }
                vtFrozen = true; vtFrozenAt = Date.now(); vtSeq = [];
                broadcast({ type: 'nav', ev: 'bindtext', face: r.face, block: r.selected, nav });
            } else if (r.event === 'export-vocab') {
                // 📤 RR'+UD (数字9): 当前块+递归子体词汇 → 追加写入 vocab-table.xlsx (已有词不重复)
                try {
                    function collectWords(node, out, seen) {
                        if (!node || !node.faces) return;
                        for (const fk of ['U','D','F','B','R','L']) {
                            const slots = node.faces[fk] || [];
                            for (let bi = 0; bi < slots.length; bi++) {
                                const sl = slots[bi];
                                if (sl && sl.label && String(sl.label).trim()) {
                                    const w = String(sl.label).trim();
                                    if (!seen.has(w)) { seen.add(w); out.push(w); }
                                }
                                if (sl && sl.sub) collectWords(sl.sub, out, seen);
                            }
                        }
                    }
                    const _pv = curPathBlock();
                    const _pslot = cubeNavigator.getSlot((_pv.path || []).concat([{ face: _pv.face, block: _pv.block }]));
                    const words = [];
                    const _seen = new Set();
                    if (_pslot && _pslot.label && String(_pslot.label).trim()) {
                        const w0 = String(_pslot.label).trim();
                        if (!_seen.has(w0)) { _seen.add(w0); words.push(w0); }
                    }
                    if (_pslot && _pslot.sub) collectWords(_pslot.sub, words, _seen);
                    // 追加: 读取现有表格 (保留用户数据), 新词填入空闲槽
                    const xfile = path.join(__dirname, 'vocab-table.xlsx');
                    const rows = [];
                    if (fs.existsSync(xfile)) {
                        try {
                            const t = parseXlsx(fs.readFileSync(xfile));
                            for (let ri = 1; ri < t.length; ri++) {
                                const r0 = t[ri];
                                if (!r0 || !r0[0]) continue;
                                const lbl = String(r0[0]).trim();
                                const slots = [];
                                for (let i = 1; i <= 9; i++) slots.push(r0[i] || '');
                                if (lbl.endsWith('#动作')) {
                                    if (rows.length) {
                                        const acts = [];
                                        for (let i = 1; i <= 9; i++) acts.push(r0[i] || '');
                                        rows[rows.length - 1].actions = acts;
                                    }
                                    continue;
                                }
                                rows.push({ key: lbl.toUpperCase().replace(/\s+/g, ''), label: lbl, slots: slots });
                            }
                        } catch (e) {}
                    }
                    if (!rows.length) {
                        for (const g of buildVocabRows()) rows.push({ key: g.key, label: g.label, slots: g.slots.slice() });
                    }
                    const exist = new Set();
                    rows.forEach(function (r) { r.slots.forEach(function (w) { if (w) exist.add(w); }); });
                    let added = 0;
                    for (const w of words) {
                        if (exist.has(w)) continue;
                        let placed = false;
                        for (const r of rows) {
                            const ci = r.slots.indexOf('');
                            if (ci >= 0) { r.slots[ci] = w; exist.add(w); placed = true; added++; break; }
                        }
                        if (!placed) break;   // 表已满
                    }
                    writeVocabXlsx(rows);
                    broadcast({ type: 'nav', ev: 'export-vocab-done', count: words.length, added: added });
                    console.log('[VOCAB-EXPORT] 词' + words.length + ' 新增' + added + ' → vocab-table.xlsx (追加)');
                } catch (e) { console.log('[VOCAB-EXPORT] × ' + e.message); }
            } else if (r.event === 'jump-layer') {
                // ⤴ F'B'+数字: 直接切回第 N 层 (0=根)
                broadcast({ type: 'nav', ev: 'jump-layer', level: r.level, nav });
            } else if (r.event === 'explode-toggle') {
                // 🧨 L'L+D'D (数字7): 爆炸图模式切换 — 客户端构建3D层叠视图
                explodeMode = !explodeMode;   // 服务端权威翻转
                console.log('[EXPLODE] 翻转 →', explodeMode);
                broadcast({ type: 'nav', ev: 'explode-toggle', on: explodeMode, nav });
                explodeFrozenAt = 0;
            } else if (r.event === 'screenshot') {
                // 📸 L'L+D'D' (数字8): 截图3D树 — 多标签只允许第一个认领的页面执行
                const _shotId = 's' + Date.now();
                shotClaims[_shotId] = false;
                setTimeout(function () { delete shotClaims[_shotId]; }, 3000);
                broadcast({ type: 'nav', ev: 'screenshot-ping', shotId: _shotId });
            } else if (r.event === 'work') {
                // 🧩 R'R+7 = 工作区 (再按一次退出; 退出时保存到 workspace.json)
                toggleWorkspace(currentTargetPath(r, nav));
            } else if (r.event === 'filetable-toggle') {
                // 📁 L'LDD' = 文件树 (集成到3D树): 挂载临时"文件树", 正常导航选文件; 再按一次退出
                if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'file') {
                    popAllFileTrees();
                    uiMode = 'action'; bindSince = 0;
                    broadcast({ type: 'nav', ev: 'file-exit', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                    console.log('[FILE-TREE] 退出 (L\'LDD\' 再按)');
                } else {
                    const _ftp = currentTargetPath(r, nav);
                    broadcast({ type: 'nav', ev: 'filetable-toggle', on: true, files: readFileTable(), targetPath: _ftp, nav });
                    console.log('[FILE-TREE] 请求挂载, 文件数=' + readFileTable().length + ' 目标=' + linkPathStr(_ftp));
                }
            } else if (r.event === 'vocabtable') {
                // 🗂 RR'DD = 词汇树 (集成到3D树): 挂载临时"词汇树", 正常导航选词; 再按一次退出
                if (treeSwaps.length && treeSwaps[treeSwaps.length - 1].kind === 'vocab') {
                    popAllVocabTrees();
                    uiMode = 'action'; bindSince = 0;
                    broadcast({ type: 'nav', ev: 'vocab-exit', nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                    console.log('[VOCAB-TREE] 退出 (RR\'DD 再按)');
                } else {
                    // 🌳 直接挂载新3D树 (服务端权威, 客户端不再从 xlsx 重建)
                    mountNewTree(currentTargetPath(r, nav));
                }
            } else if (r.event === 'mode-jump') {
                // ⤴ LL'+数字: 切魔方缓冲区 (1=主树 2=新3D树缓存 … 9)
                let _bj = false;
                try { _bj = modeJump(r.n); } catch (e) { console.log('[BUFFER] × ' + e.message); }
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, event: 'buffer-jump', n: r.n, okJump: _bj, nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
                return;
            } else if (r.event === 'undo-clear') {
                // ↩️ F'B'+1 = 撤回最近一次清除 (恢复被清的方块)
                try {
                    if (!clearUndoStack.length) {
                        broadcast({ type: 'nav', ev: 'rule-toast', msg: '无可撤回的清除' });
                    } else {
                        const u = clearUndoStack.pop();
                        const restored = cubeNavigator.setSlot(u.path, u.slot);
                        if (restored) {
                            saveCubeTree();
                            broadcast({ type: 'nav', ev: 'rule-toast', msg: '已撤回: [' + (u.slot.label || '(空)') + '] → ' + u.path.map(x => x.face + x.block).join('>') });
                            broadcast({ type: 'cube-tree-refresh' });
                            console.log('[UNDO-CLEAR] ↩️ ' + (u.slot.label || '') + ' → ' + u.path.map(x => x.face + x.block).join('>'));
                        } else {
                            broadcast({ type: 'nav', ev: 'rule-toast', msg: '撤回失败 (路径已变)' });
                        }
                    }
                } catch (e) { broadcast({ type: 'nav', ev: 'rule-toast', msg: '撤回 × ' + e.message }); }
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, event: 'undo-clear', nav: cubeNavigator ? cubeNavigator.snapshot() : null }));
                return;
            } else if (r.event === 'mark-package') {
                // 📦 LL+UD (数字9): 标记当前块为「信息包」(再到 dsh 会话方块的「📦 信息包」执行)
                try {
                    const _mp = currentTargetPath(r, nav);
                    const _mpSlot = cubeNavigator.getSlot ? cubeNavigator.getSlot(_mp) : null;
                    const _mpStr = linkPathStr(_mp);
                    const _mpLabel = (_mpSlot && _mpSlot.label) || (nav && nav.selectedSlot && nav.selectedSlot.label) || '';
                    const same = pkgMark && linkPathStr(pkgMark.path) === _mpStr;
                    if (same) {
                        pkgMark = null;
                        broadcast({ type: 'nav', ev: 'pkg-mark', on: false, path: _mpStr, label: _mpLabel });
                        console.log('[PKG] 已取消标记 ' + _mpStr);
                    } else {
                        // 预览规模 (只数块, 不生成全文)
                        const _prev = buildInfoPackage({ path: _mp });
                        pkgMark = { path: _mp, label: _mpLabel, ts: Date.now(), count: _prev.stats.total, subs: _prev.stats.subs, depth: _prev.stats.maxDepth, pkg: _prev, tree: _prev.source.treeLabel };
                        broadcast({ type: 'nav', ev: 'pkg-mark', on: true, path: _mpStr, label: _mpLabel, count: pkgMark.count, subs: pkgMark.subs, depth: pkgMark.depth, tree: _prev.source.treeLabel });
                        console.log('[PKG] 📌 已标记 ' + _mpStr + ' [' + _mpLabel + '] → ' + pkgMark.count + ' 块 (等待投递到 dsh 会话)');
                    }
                } catch (e) {
                    broadcast({ type: 'nav', ev: 'pkg-error', error: e.message });
                    console.log('[PKG] × ' + e.message);
                }
            } else if (r.event === 'mode') {
                // 进入模式子节点: 更新 server uiMode 并广播
                const m = r.mode;
                if (m === 'emacs') uiMode = 'emacs';
                else if (m === 'vocab') uiMode = 'vocab';
                else if (m === 'interact') uiMode = 'interact';
                else if (m === 'board') uiMode = 'board';
                else uiMode = 'action';
                if (cubeNavigator && cubeNavigator.setMode) cubeNavigator.setMode(uiMode);   // 🎯 光圈记忆按模式分区
                pushRecent({ type: 'cmd', ts: Date.now(), mode: uiMode, action: '!nav-mode', label: nav.nodeLabel });
            } else if (r.event === 'descend') {
                pushRecent({ type: 'cmd', ts: Date.now(), mode: uiMode, action: '!nav-descend', label: nav.crumb });
                // 📂 文件块上 RR'2 (强制下钻, created=自动建空子体) = 整个文件挂到 3D 树目标块
                //    (RR'1 = 挂载为可编辑新3D树; 单块双手势)
                try {
                    if (r.created === true) {
                        const _dp = (cubeNavigator.getPath ? cubeNavigator.getPath() : []).map(x => ({ face: x.face, block: x.block }));   // 下钻后 getPath 已含刚钻的块, 不再 concat
                        const _dslot = _dp.length ? cubeNavigator.getSlot(_dp) : null;
                        const _dm = /^__ftload__(.+)$/.exec(String((_dslot && _dslot.action) || ''));
                        if (_dm) {
                            const _topD = treeSwaps.length ? treeSwaps[treeSwaps.length - 1] : null;
                            const _dtp = (_topD && _topD.targetPath && _topD.targetPath.length) ? _topD.targetPath : currentTargetPath(null, cubeNavigator.snapshot());
                            if (_topD && _topD.kind === 'file') {
                                try { cubeNavigator.importNavState(_topD.realSaved || _topD.saved); } catch (e) {}
                                popAllTempTrees();
                                uiMode = 'action'; bindSince = 0;
                            }
                            mountFileAsNewTree(_dm[1], _dtp);
                            broadcast({ type: 'nav', ev: 'file-mounted', file: _dm[1], nav: cubeNavigator.snapshot() });
                            console.log('[FT] RR-2 挂可编辑新3D树: ' + _dm[1]);
                            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                            res.end(JSON.stringify({ ok: true, event: 'tree-enter', file: _dm[1] }));
                            return;
                        }
                    }
                } catch (e) { console.log('[FT] RR-2 × ' + e.message); }
                // 🧩 预置方块: 下钻时实时刷新子体 (投影永远最新, 原位替换不破坏导航引用)
                try {
                    const _pp = (cubeNavigator.getPath ? cubeNavigator.getPath() : []).map(x => ({ face: x.face, block: x.block }));
                    const _seg = _pp[_pp.length - 1];
                    if (_seg) {
                        const _pslot = cubeNavigator.getSlot(_pp);
                        if (_pslot && presetKindOf(_pslot) && applyPresetToSlot(_pslot)) {
                            if (inNewTree()) broadcastNewTreeUpdated(); else broadcast({ type: 'cube-tree-refresh' });
                            console.log('[PRESET] 🧩 下钻刷新 ' + presetKindOf(_pslot) + ' 预置');
                        }
                        // 🧭 API 挂载块 (终端/网页/Emacs/dsh/tui): 下钻实时刷新子树 — 工作台即活视图
                        const _am = /^\/api\/(dsh|terminal|browser|emacs|tui)$/.exec(String((_pslot && _pslot.action) || '').trim());
                        if (_am) {
                            try {
                                // 锚定: 优先用导航器刚下钻进的节点 (slot.sub 可能与它是两个对象 → 后续刷新打不到导航器)
                                const _stD = cubeNavigator.exportNavState();
                                const _navNode = _stD.stack.length ? (_stD.stack[_stD.stack.length - 1].node || null) : null;
                                const _oldSub = _pslot.sub && _pslot.sub !== _navNode ? _pslot.sub : (_navNode || _pslot.sub) || { faces: { U: [], D: [], F: [], B: [], R: [], L: [] }, meta: {} };
                                if (_am[1] === 'dsh') applyDshSubtree(_pslot);
                                else if (_am[1] === 'terminal') applyTerminalSubtree(_pslot);
                                else if (_am[1] === 'browser') {
                                    applyBrowserSubtree(_pslot);
                                    // 🌐 标签是异步取的 → 补一次 (否则一下钻标签块就没了)
                                    const _bslot = _pslot, _boldSub = _oldSub;
                                    (async () => {
                                        try {
                                            const _tabs = stableOrderTabs(await cdpTabs());
                                            await applyBrowserTabsRaw(_bslot, _tabs);
                                            if (_bslot.sub && _bslot.sub !== _boldSub) { _boldSub.faces = _bslot.sub.faces; _bslot.sub = _boldSub; }
                                            saveCubeTree();
                                            broadcast({ type: 'cube-tree-refresh' });
                                            broadcast({ type: 'nav', ev: 'browser-tabs', tabs: _tabs.length, nav: cubeNavigator ? cubeNavigator.snapshot() : null });
                                        } catch (e) {}
                                    })();
                                }
                                else if (_am[1] === 'emacs') applyEmacsSubtree(_pslot);
                                else applyTuiSubtree(_pslot);
                                if (_pslot.sub && _pslot.sub !== _oldSub) {   // 原位合并: 保住导航器已持有的引用
                                    _oldSub.faces = _pslot.sub.faces;
                                    _oldSub.meta = _pslot.sub.meta || _oldSub.meta;
                                    _pslot.sub = _oldSub;
                                }
                                if (inNewTree()) broadcastNewTreeUpdated(); else broadcast({ type: 'cube-tree-refresh' });
                                console.log('[WORK] 🧭 下钻刷新 ' + _am[1] + ' 子树');
                            } catch (e) { console.log('[WORK] × ' + e.message); }
                        }
                    }
                } catch (e) {}
            }

            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, move, event: r.event, nav, executed, action: execAction, label: execLabel, mode: r.mode || null, view: (r.event === 'view' && typeof r.view === 'number') ? r.view : null, face: r.face !== undefined ? r.face : null, block: r.block !== undefined ? r.block : null, selected: r.selected !== undefined ? r.selected : null, created: r.created === true }));
            // 🔊 选中方块 → 播放其音效 (DJ pad)
            try { maybePlayBlockSound(r, nav); } catch (e) {}
            try { scheduleSaveNavMem(); } catch (e) {}   // 🎯 光圈记忆落盘 (防抖)

            // bind 事件已由上方 ev:'bind' 单独广播 (不夹 move), 通用广播跳过 bind 以免污染绑定手势缓冲
            // slot3d-toggle 已由上方显式广播, 这里跳过以免客户端收到两次→进又立即退
            if (r.event !== 'bind' && r.event !== 'slot3d-toggle' && r.event !== 'explode-toggle' && r.event !== 'vocabtable' && r.event !== 'screenshot' && r.event !== 'jump-layer' && r.event !== 'bindtext' && r.event !== 'filetable-toggle' ) {
                // (已单独广播的事件在此跳过 — 否则客户端收到两次: 爆炸图进又立即退/弹窗重复)
                broadcast({ type: 'nav', ev: r.event, move, nav, executed, action: execAction, label: execLabel, mode: r.mode || null, view: (r.event === 'view' && typeof r.view === 'number') ? r.view : null, face: r.face !== undefined ? r.face : null, block: r.block !== undefined ? r.block : null, selected: r.selected !== undefined ? r.selected : null, created: r.created === true });
            }
        });
        return;
    }

    // POST /window-activate — 激活指定窗口 (按 id)
    if (req.method === 'POST' && req.url === '/window-activate') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                const id = (data.id || '').toString();
                if (IS_WIN) {
                    // 🪟 Windows: SetForegroundWindow (HWND)
                    platform.activateWindow(id);
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ ok: true, id }));
                    return;
                }
                const disp = (process.env.DISPLAY || ':1');
                require('child_process').execSync(`DISPLAY=${disp} xdotool windowactivate ${id} 2>/dev/null || DISPLAY=${disp} xdotool windowfocus ${id}`, { timeout: 5000 });
                res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, id }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // GET /win-thumb?id=X — 截取窗口缩略图 (import) 返回 PNG base64
    if (req.method === 'GET' && req.url.startsWith('/win-thumb')) {
        try {
            const urlP = new URL(req.url, 'http://x');
            const id = (urlP.searchParams.get('id') || '').toString();
            if (!id || !/^[0-9]+$/.test(id)) { throw new Error('bad id'); }
            if (IS_WIN) {
                // 🪟 Windows: PrintWindow 截指定窗口 (lib/win-shot.ps1)
                const tmp = platform.tmpFile('winthumb-' + id + '.png');
                if (!platform.windowThumb(id, tmp, 720, 540)) throw new Error('窗口截图失败');
                const b64 = fs.readFileSync(tmp).toString('base64');
                try { fs.unlinkSync(tmp); } catch(e) {}
                res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, id, b64 }));
                return;
            }
            const disp = (process.env.DISPLAY || ':1');
            const tmp = '/tmp/winthumb-' + id + '.png';
            const { execSync: ex } = require('child_process');
            try { ex(`DISPLAY=${disp} import -window ${id} -resize 720x540 -depth 8 ${tmp}`, { timeout: 5000 }); } catch(e) { throw e; }
            const b64 = fs.readFileSync(tmp).toString('base64');
            try { fs.unlinkSync(tmp); } catch(e) {}
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, id, b64 }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: e.message, id: '' }));
        }
        return;
    }

    if (req.method === 'POST' && req.url === '/soul-inject') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            try {
                const claudePath = path.join(__dirname, 'CLAUDE.md');
                const count = (body.match(/^### /gm) || []).length;
                let content = fs.readFileSync(claudePath, 'utf8');
                const marker = '<!-- soul-inject -->';
                const startIdx = content.indexOf(marker);
                if (startIdx >= 0) {
                    // Replace existing section: find next heading after marker
                    const rest = content.slice(startIdx);
                    const nextSection = rest.search(/\n(?=# |## |<!--|$)/);
                    const endIdx = nextSection > 0 ? startIdx + nextSection : content.length;
                    content = content.slice(0, startIdx) + marker + '\n' + body + '\n' + content.slice(endIdx);
                } else {
                    // Append at end
                    content += '\n' + marker + '\n' + body + '\n';
                }
                fs.writeFileSync(claudePath, content, 'utf8');
                console.log(`[SOUL] ${startIdx >= 0 ? 'Replaced' : 'Injected'} ${count} concepts into CLAUDE.md`);
                res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, count, replaced: startIdx >= 0, file: 'CLAUDE.md' }));
            } catch(e) {
                console.error(`[SOUL] Failed: ${e.message}`);
                res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // POST /speak — text-to-speech via espeak-ng (盲人模式)
    if (req.method === 'POST' && req.url === '/speak') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                const text = (data.text || '').trim();
                if (!text) throw new Error('no text');
                if (IS_WIN) {
                    // 🪟 Windows: System.Speech 朗读 (中文嗓音自动优先)
                    platform.speak(text);
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                    res.end(JSON.stringify({ ok: true, text }));
                    return;
                }
                // Kill previous TTS, then speak fresh (never overlap)
                try { execSync('pkill espeak-ng 2>/dev/null; pkill aplay 2>/dev/null'); } catch(e) {}
                // Spawn TTS (detached, won't block response)
                const child = require('child_process').spawn('bash', ['-c',
                    'espeak-ng -v zh "' + text.replace(/"/g, '\\"') + '" --stdout | aplay -q'],
                    { detached: true, stdio: 'ignore' });
                child.unref();
                res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, text }));
            } catch(e) {
                res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // POST /open-url — open a URL in the default browser
    if (req.method === 'POST' && req.url === '/open-url') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            try {
                const data = JSON.parse(body);
                const url = data.url || '';
                if (!url) throw new Error('no url');
                if (IS_WIN) { platform.openUrl(url); }
                else {
                    const { exec } = require('child_process');
                    exec(`xdg-open "${url.replace(/"/g,'\\"')}"`, { timeout: 5000 }, () => {});
                }
                res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true }));
            } catch(e) {
                res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // POST /file-table/load — 加载已保存的方块 JSON 到当前 3D 树 (替换整棵树, 原树自动备份)
    // POST /file-table/delete — 删除文件登记 + 把 JSON 移到 exports/trash/ (可恢复)
    if (req.method === 'POST' && req.url === '/file-table/delete') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            try {
                const data = JSON.parse(body || '{}');
                const fname = String(data.file || '');
                if (!fname || fname.indexOf('..') >= 0 || fname.indexOf('exports/') !== 0) throw new Error('仅允许 exports/ 下的文件');
                const full = path.join(__dirname, fname);
                const listPath = path.join(__dirname, 'file-table.json');
                let list = [];
                try { list = JSON.parse(fs.readFileSync(listPath, 'utf8') || '[]'); } catch (e) {}
                const before = list.length;
                list = list.filter(x => x && x.file !== fname);
                fs.writeFileSync(listPath, JSON.stringify(list, null, 2), 'utf8');
                let moved = '';
                try {
                    if (fs.existsSync(full)) {
                        const tdir = path.join(__dirname, 'exports', 'trash');
                        if (!fs.existsSync(tdir)) fs.mkdirSync(tdir, { recursive: true });
                        const base = path.basename(fname);
                        const tname = Date.now() + '-' + base;
                        fs.renameSync(full, path.join(tdir, tname));
                        moved = 'exports/trash/' + tname;
                    }
                } catch (e) { console.log('[FT] 文件移入回收站失败: ' + e.message); }
                broadcast({ type: 'nav', ev: 'ft-files', files: list });
                console.log('[FT] 删除 ' + fname + ' (登记 ' + before + '→' + list.length + (moved ? ', 已移入 ' + moved : '') + ')');
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, removed: before - list.length, moved: moved, count: list.length }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    if (req.method === 'POST' && req.url === '/file-table/load') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            try {
                const data = JSON.parse(body || '{}');
                const fname = String(data.file || '');
                if (!fname || fname.indexOf('..') >= 0 || fname.indexOf('exports/') !== 0) throw new Error('仅允许 exports/ 下的文件');
                const full = path.join(__dirname, fname);
                if (!fs.existsSync(full)) throw new Error('文件不存在: ' + fname);
                const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
                const tree = parsed.tree || parsed;
                if (!tree || !tree.faces) throw new Error('文件里没有树结构');
                // 原树自动备份
                try {
                    const bdir = path.join(__dirname, 'exports');
                    if (!fs.existsSync(bdir)) fs.mkdirSync(bdir, { recursive: true });
                    const bname = 'auto-backup-' + Date.now() + '.json';
                    fs.writeFileSync(path.join(bdir, bname), JSON.stringify({ tree: cubeTreeRoot, ts: Date.now() }, null, 2), 'utf8');
                } catch (e) {}
                cubeTreeRoot = tree;
                if (cubeNavigator.importNavState) cubeNavigator.importNavState({ root: tree, stack: [{ node: tree, face: 'U', selected: 1 }] });
                saveCubeTree();
                // 加载完成 → 关闭文件表 + 解冻手势 (服务端权威, 各页面同步关闭)
                fileTableMode = false; vtFrozen = false; vtSeq = []; vtSavedNav = null;
                broadcast({ type: 'nav', ev: 'filetable-toggle', on: false, nav: cubeNavigator.snapshot() });
                broadcast({ type: 'nav', ev: 'file-loaded', file: fname, label: parsed.label || '', nav: cubeNavigator.snapshot() });
                broadcast({ type: 'cube-tree-refresh' });
                console.log('[FILE-LOAD] 已加载 ' + fname + ' -> 当前3D树');
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, file: fname, label: parsed.label || '' }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // POST /file-table/exit — 文件表关闭: 仅解冻 (加载后的新树保留, 不恢复旧导航)
    if (req.method === 'POST' && req.url === '/file-table/exit') {
        vtFrozen = false; vtSeq = [];
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true }));
        return;
    }

    // ══════════ 🖼 图片库 API ══════════
    const _isurl = req.url.split('?')[0];
    // GET /api/image/list — 图片清单
    if (req.method === 'GET' && _isurl === '/api/image/list') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, dir: 'images/', images: ImageLib.listImages(IMAGE_DIR) }));
        return;
    }
    // GET /api/image/file/<id> — 图片数据
    if (req.method === 'GET' && _isurl.indexOf('/api/image/file/') === 0) {
        const _iid = decodeURIComponent(_isurl.slice('/api/image/file/'.length));
        const _ifp = ImageLib.imagePath(IMAGE_DIR, _iid);
        if (!_ifp) { res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify({ error: '图片不存在: ' + _iid })); return; }
        try {
            const _ib = fs.readFileSync(_ifp);
            res.writeHead(200, { 'Content-Type': ImageLib.mimeOf(_ifp), 'Content-Length': _ib.length, 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' });
            res.end(_ib);
        } catch (e) { res.writeHead(500); res.end(''); }
        return;
    }
    // POST /api/image/save — 存图 { id, name, data(base64) | mime }
    if (req.method === 'POST' && _isurl === '/api/image/save') {
        let _ib = ''; req.on('data', c => _ib += c);
        req.on('end', () => {
            try {
                const d = JSON.parse(_ib || '{}');
                if (!d.data) throw new Error('需要 data(base64)');
                const m = /^data:([^;]+);base64,(.*)$/.exec(String(d.data));
                const mime = m ? m[1] : (d.mime || 'image/png');
                const b64 = m ? m[2] : String(d.data);
                const buf = Buffer.from(b64, 'base64');
                if (buf.length > 12 * 1024 * 1024) throw new Error('图片过大 (>12MB)');
                const rec = ImageLib.saveImage(IMAGE_DIR, String(d.id || ''), d.name, buf, mime);
                broadcast({ type: 'nav', ev: 'image-saved', id: rec.id, name: rec.name });
                console.log('[IMAGE] 已存图: ' + rec.id + ' (' + buf.length + 'B)');
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, image: rec }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }
    // POST /api/image/import — 从磁盘路径导入 (脚本/截图 产出) { from, id?, name? }
    if (req.method === 'POST' && _isurl === '/api/image/import') {
        let _ib = ''; req.on('data', c => _ib += c);
        req.on('end', () => {
            try {
                const d = JSON.parse(_ib || '{}');
                const rec = ImageLib.importImage(IMAGE_DIR, d.from, d.id, d.name);
                broadcast({ type: 'nav', ev: 'image-saved', id: rec.id, name: rec.name });
                console.log('[IMAGE] 已导入: ' + rec.id + ' ← ' + d.from);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, image: rec }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }
    // POST /api/image/bind — 把图片绑到方块 { path:[{face,block}], id }
    if (req.method === 'POST' && _isurl === '/api/image/bind') {
        let _ib = ''; req.on('data', c => _ib += c);
        req.on('end', () => {
            try {
                const d = JSON.parse(_ib || '{}');
                const id = String(d.id || '');
                if (!ImageLib.imagePath(IMAGE_DIR, id)) throw new Error('图片不存在: ' + id);
                const rec = ImageLib.listImages(IMAGE_DIR).find(x => x.id === id) || { id: id, name: id };
                const pth = Array.isArray(d.path) ? d.path.map(x => ({ face: x.face, block: x.block })) : null;
                if (!pth || !pth.length) throw new Error('需要 path');
                const oldS = cubeNavigator.getSlot(pth) || {};
                const slot = Object.assign({}, oldS, { type: 'action', image: id, action: '#image:' + id, label: (oldS.label && !/^🖼/.test(oldS.label) && !oldS.sound) ? oldS.label : ('🖼 ' + rec.name) });
                delete slot.sound;
                if (!cubeNavigator.setSlot(pth, slot)) throw new Error('写入失败');
                saveCubeTree();
                broadcast({ type: 'nav', ev: 'image-bind', id: id, path: pth, label: slot.label, nav: cubeNavigator.snapshot() });
                console.log('[IMAGE] 绑定「' + rec.name + '」→ ' + linkPathStr(pth));
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, id: id, label: slot.label }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // ══════════ 🧩 能力库 (capabilities) ══════════
    // 一切皆方块: capabilities.json 声明"能力分组", 树里就是一个可下钻的方块;
    // 叶子 action 决定执行后端 (文本/按键/!脚本//api/#goto:/#sound:/__内部操作__)
    if (req.method === 'GET' && req.url.split('?')[0] === '/api/caps') {
        try {
            const caps = buildCaps();
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ ok: true, groups: caps }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: false, error: e.message }));
        }
        return;
    }

    // ══════════ 🔊 音效库 API ══════════
    const _surl = req.url.split('?')[0];
    // GET /api/sound/list — 音效清单
    if (req.method === 'GET' && _surl === '/api/sound/list') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, dir: 'sounds/', sounds: SoundLib.listSounds(SOUND_DIR) }));
        return;
    }
    // GET /api/sound/file/<id>.wav (也支持 /api/sound/<id>) — 音频数据
    if (req.method === 'GET' && (_surl.indexOf('/api/sound/file/') === 0 || /^\/api\/sound\/[A-Za-z0-9_\-]+$/.test(_surl))) {
        const _sid = decodeURIComponent(_surl.replace(/^\/api\/sound\/(file\/)?/, '').replace(/\.wav$/i, ''));
        const _fp = SoundLib.soundPath(SOUND_DIR, _sid);
        if (!_fp) { res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify({ error: '音效不存在: ' + _sid })); return; }
        try {
            const _buf = fs.readFileSync(_fp);
            res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': _buf.length, 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' });
            res.end(_buf);
        } catch (e) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: e.message })); }
        return;
    }
    // POST /api/sound/play — 广播播放 { id, rate }
    if (req.method === 'POST' && _surl === '/api/sound/play') {
        let _b = ''; req.on('data', c => _b += c);
        req.on('end', () => {
            let d = {}; try { d = JSON.parse(_b || '{}'); } catch (e) {}
            const ok = playSound(String(d.id || ''), { rate: d.rate || 1, label: d.label || '' });
            res.writeHead(ok ? 200 : 404, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: ok, id: d.id || '' }));
        });
        return;
    }
    // POST /api/sound/bind — 把音效绑到方块 { path:[{face,block}], id, rate? }
    if (req.method === 'POST' && _surl === '/api/sound/bind') {
        let _b = ''; req.on('data', c => _b += c);
        req.on('end', () => {
            try {
                const d = JSON.parse(_b || '{}');
                const id = String(d.id || '');
                if (!SoundLib.soundPath(SOUND_DIR, id)) throw new Error('音效不存在: ' + id);
                const rec = SoundLib.listSounds(SOUND_DIR).find(x => x.id === id) || { id: id, name: id };
                const pth = Array.isArray(d.path) ? d.path.map(x => ({ face: x.face, block: x.block })) : null;
                if (!pth || !pth.length) throw new Error('需要 path');
                const oldS = cubeNavigator.getSlot(pth) || {};
                const slot = Object.assign({}, oldS, { type: 'action', sound: id, action: '#sound:' + id, label: (oldS.label && !/^♪/.test(oldS.label) && !oldS.image) ? oldS.label : ('♪ ' + rec.name) });
                delete slot.image;
                if (d.rate) slot.attrs = Object.assign({}, oldS.attrs, { rate: d.rate });
                if (!cubeNavigator.setSlot(pth, slot)) throw new Error('写入失败');
                saveCubeTree();
                broadcast({ type: 'nav', ev: 'sound-bind', id: id, path: pth, label: slot.label, nav: cubeNavigator.snapshot() });
                console.log('[SOUND] 绑定「' + rec.name + '」→ ' + linkPathStr(pth));
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, id: id, label: slot.label }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }
    // POST /api/sound/save — 存自定义音效 { id, name, cat, wav(base64) | samples[] }
    if (req.method === 'POST' && _surl === '/api/sound/save') {
        let _b = ''; req.on('data', c => _b += c);
        req.on('end', () => {
            try {
                const d = JSON.parse(_b || '{}');
                let wav;
                if (typeof d.wav === 'string' && d.wav) wav = Buffer.from(d.wav.replace(/^data:audio\/\w+;base64,/, ''), 'base64');
                else if (Array.isArray(d.samples) && d.samples.length) wav = SoundLib.encodeWav16(Float32Array.from(d.samples));
                else throw new Error('需要 wav(base64) 或 samples[]');
                const rec = SoundLib.saveSound(SOUND_DIR, String(d.id || ''), d.name, d.cat, wav);
                broadcast({ type: 'nav', ev: 'sound-saved', id: rec.id, name: rec.name });
                console.log('[SOUND] 已存自定义音效: ' + rec.id + ' (' + wav.length + 'B)');
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, sound: rec }));
            } catch (e) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: e.message }));
            }
        });
        return;
    }

    // GET /file-table — 已保存方块 JSON 的文件表
    // ⏺ POST /api/cube-record/frame-bin — 客户端推送一帧 (原始 JPEG 二进制; 省 base64 开销 ✓)
    if (req.method === 'POST' && req.url === '/api/cube-record/frame-bin') {
        const chunks = [];
        let bytes = 0;
        req.on('data', c => { chunks.push(c); bytes += c.length; });
        req.on('end', () => {
            try {
                if (cubeRec.on && bytes > 500) {
                    if (cubeRec.n >= 2400) { setTimeout(function () { try { cubeRecStop(); } catch (e) {} }, 0); }
                    else {
                        const fn = path.join(cubeRec.dir, 'frame-' + String(cubeRec.n).padStart(4, '0') + '.jpg');
                        fs.writeFileSync(fn, Buffer.concat(chunks, bytes));
                        cubeRec.n++;
                    }
                }
                res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, n: cubeRec.n }));
            } catch (e) { res.writeHead(200, { 'Content-Type':'application/json','Access-Control-Allow-Origin':'*' }); res.end(JSON.stringify({ ok:false })); }
        });
        return;
    }
    // ⏺ POST /api/cube-record/frame — 客户端推送一帧 (base64 JPEG, 兼容保留)
    if (req.method === 'POST' && req.url === '/api/cube-record/frame') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            try {
                if (cubeRec.on && cubeRec.n >= 1200) {   // 防跑飞: 上限 1200 帧 (48fps × 25s ≈ 峰值 280MB) → 自动停止保存
                    console.log('[REC] 达到帧数上限 1200, 自动停止');
                    setTimeout(function () { try { cubeRecStop(); } catch (e) {} }, 0);
                }
                if (cubeRec.on && body.length > 100) {
                    const m = /^data:image\/jpeg;base64,(.+)$/.exec(JSON.parse(body).data || '');
                    if (m) {
                        const fn = path.join(cubeRec.dir, 'frame-' + String(cubeRec.n).padStart(4, '0') + '.jpg');
                        fs.writeFileSync(fn, Buffer.from(m[1], 'base64'));
                        cubeRec.n++;
                    }
                }
                res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ ok: true, n: cubeRec.n }));
            } catch (e) { res.writeHead(200, { 'Content-Type':'application/json','Access-Control-Allow-Origin':'*' }); res.end(JSON.stringify({ ok:false })); }
        });
        return;
    }
    // ⏺ POST /api/cube-record/claim — 抢录制权 (多标签只让一个页面抓帧, 否则帧数 ×N ✗)
    if (req.method === 'POST' && req.url === '/api/cube-record/claim') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            let ok = false;
            try {
                const t = (JSON.parse(body || '{}').tok || '');
                if (cubeRec.on && t && t === cubeRec.tok && !cubeRec.claimed) { cubeRec.claimed = true; ok = true; console.log('[REC] 录制权 → 某页面 (tok ' + t + ')'); }
            } catch (e) {}
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: ok, n: cubeRec.n }));
        });
        return;
    }
    // ⏺ GET /api/cube-record/state — 录制状态
    if (req.method === 'GET' && req.url.indexOf('/api/cube-record/state') === 0) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ on: cubeRec.on, frames: cubeRec.n, dir: cubeRec.dir ? path.basename(cubeRec.dir) : null }));
        return;
    }
    // 🔥 GET /x-health — X 客户端体检 (总数/上限/常驻连接/占用大戸)
    if (req.method === 'GET' && req.url.indexOf('/x-health') === 0) {
        const n = xClientCount();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({
            ok: true, total: n, limit: 256,
            level: (n >= 240 ? 'full' : (n >= 200 ? 'high' : 'ok')),
            stream: (function () { try { return keyExec.xStreamStats(); } catch (e) { return null; } })(),
            top: xTopHolders().slice(0, 10)
        }));
        return;
    }
    if (req.method === 'GET' && req.url === '/file-table') {
        let ft = [];
        try { ft = JSON.parse(fs.readFileSync(path.join(__dirname, 'file-table.json'), 'utf8') || '[]'); } catch (e) { ft = []; }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, count: ft.length, files: ft }));
        return;
    }

    // GET /list/image — list files in image/ directory
    if (req.method === 'GET' && req.url === '/list/image') {
        try {
            const imageDir = path.join(__dirname, 'image');
            const files = fs.readdirSync(imageDir).filter(f => /\.(png|jpg|jpeg|gif|svg|webp|bmp)$/i.test(f));
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify(files));
        } catch(e) {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify([]));
        }
        return;
    }

    // GET /list/shell — list files in shell/ directory
    if (req.method === 'GET' && req.url === '/list/shell') {
        try {
            const shellDir = path.join(__dirname, 'shell');
            const ext = platform.scriptExt();   // 🪟 Windows: .ps1 · Linux: .sh
            const files = fs.readdirSync(shellDir).filter(f => f.endsWith(ext));
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify(files));
        } catch(e) {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify([]));
        }
        return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
});

// 退出时持久化递归 CUBE 树
function shutdown() {
    try { saveCubeTree(); } catch (e) {}
    process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// 把导航钻回某组子体段(face+返回)，恢复“进入绑定前所在的那层”。每条段：选面+选块后 RR'2 下钻进入其子体。
// 🔗 跳转到方块: 下钻到父层后"选中"目标块 (与 drillToPath 不同 — 不进入目标块内部)
// 🔗 链接标签: 「图标 + 内容」—— 源块原文优先; 源块空则用目标块原文; 再空才用路径
function linkLabelFor(srcSlot, markPath) {
    const bare = (v) => String(v || '').replace(/^[^\w\u4e00-\u9fff]+/, '').trim();
    const src = bare(srcSlot && srcSlot.label);
    if (src) return ('🔗 ' + src).slice(0, 18);
    let tgt = '';
    try {
        const ts = cubeNavigator.getSlot(markPath) || {};
        tgt = bare(ts.label) || (!/^[#\/!]/.test(String(ts.action || '')) ? bare(ts.action) : '');
    } catch (e) {}
    return ('🔗 ' + (tgt || linkPathStr(markPath))).slice(0, 18);
}

// 🪟 窗口激活: 按类型把对应系统窗口抬到前台并聚焦
//    用途: 切到终端/浏览器/emacs 方块时, 焦点跟着走 (用户要求: "切到终端焦点就在终端上")
//    ⚠️ 与弹窗的 DOM 焦点无关 (弹窗只在页面内聚焦输入框, 不动系统窗口)
const WIN_CLASSES = {
    terminal: ['gnome-terminal', 'xterm', 'konsole', 'alacritty', 'kitty', 'terminator', 'tilix', 'xfce4-terminal', 'st'],
    browser: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'firefox', 'microsoft-edge'],
    emacs: ['emacs'],
    editor: ['code', 'code-oss', 'codium', 'sublime_text', 'gedit'],
};
function activateWindowBy(kind) {
    const _cache = (activateWindowBy._cache = activateWindowBy._cache || {});
    try {
        if (IS_WIN) {
            // 🪟 Windows: 按进程名找主窗口 + SetForegroundWindow (lib/win-activate.ps1)
            const r = platform.activateWindowByKind(kind);
            if (r && r.ok) { _cache[kind] = { id: r.id, name: r.name }; console.log('[WIN] 激活(win) ' + kind + ' → ' + r.id + ' (' + String(r.name || '').slice(0, 40) + ')'); }
            return r;
        }
        const disp = process.env.DISPLAY || ':1';
        const shq2 = (x) => "'" + String(x).replace(/'/g, "'\\''") + "'";
        const cls = WIN_CLASSES[String(kind || '').toLowerCase()] || [String(kind || '')];
        for (const c of cls) {
            let out = '';
            try { out = require('child_process').execSync('DISPLAY=' + disp + ' xdotool search --onlyvisible --class ' + shq2(c) + ' 2>/dev/null || true', { timeout: 3000 }).toString().trim(); } catch (e) {}
            const ids = out.split(/\n/).map(x => x.trim()).filter(Boolean);
            if (!ids.length) continue;
            const id = ids[ids.length - 1];      // 取最后一个 (通常是最新打开的)
            let name = '';
            try { name = require('child_process').execSync('DISPLAY=' + disp + ' xdotool getwindowname ' + id + ' 2>/dev/null || true', { timeout: 2500 }).toString().trim(); } catch (e) {}
            _cache[kind] = { id: id, name: name };           // 缓存: X 满了也能用旧 id 抬窗
            require('child_process').execSync('DISPLAY=' + disp + ' xdotool windowactivate ' + id + ' 2>/dev/null || DISPLAY=' + disp + ' xdotool windowfocus ' + id, { timeout: 4000 });
            console.log('[WIN] 激活 ' + kind + ' → ' + id + ' (' + name.slice(0, 40) + ')');
            return { ok: true, kind: kind, id: id, name: name };
        }
        // 🔥 搜不到 (常见原因: X 客户端已满, 新连接被拒 ✗) → 回退用缓存的 id + 常驻连接
        const cch = _cache[kind];
        if (cch && cch.id) {
            if (keyExec.xStreamSend('windowactivate ' + cch.id)) {
                console.log('[WIN] X 连接紧张, 用缓存 id 经常驻连接激活 ' + kind + ' → ' + cch.id);
                return { ok: true, kind: kind, id: cch.id, name: cch.name, viaCache: true };
            }
        }
        console.log('[WIN] 未找到 ' + kind + ' 窗口 (' + cls.join('/') + ')');
        return { error: '未找到 ' + kind + ' 窗口' };
    } catch (e) {
        console.log('[WIN] × ' + e.message);
        return { error: e.message };
    }
}

// ⟲ 链接返回: 记录通过 #goto: 跳转的历史 (来源路径), 供"返回上一个链接"手势回退
let linkJumpStack = [];
// ⟲ 记录跳转来源 (供返回) — 两条跳转路径共用: navExecuteEmit 的 #goto: 分支 + /nav-enter 的点击跳转
function pushLinkJump(from) {
    try {
        const p = from || navCursorPath();
        if (p && p.length) { linkJumpStack.push(p); if (linkJumpStack.length > 20) linkJumpStack.shift(); console.log('[GOTO] 记来源 ' + linkPathStr(p) + ' (栈 ' + linkJumpStack.length + ')'); }
    } catch (e) {}
}
function cubeLinkBack() {
    try {
        // ⚠️ 该和弦在 KEEP_NAV 白名单里 (路由不会回退导航副作用) → 自己回退掉"4 个 L' 泄漏给导航器"的位移
        try { navUndoRestoreBack(4); } catch (e) {}
        if (!linkJumpStack.length) {
            broadcast({ type: 'nav', ev: 'dsh-answer', title: '⟲ 链接返回', op: 'linkback', answer: '× 没有可返回的链接 (还没通过链接跳转过)' });
            return;
        }
        const prev = linkJumpStack.pop();
        gotoBlock(prev);
        broadcast({ type: 'nav', ev: 'dsh-answer', title: '⟲ 链接返回', op: 'linkback', answer: '← 已返回 ' + linkPathStr(prev) + (linkJumpStack.length ? ' (还有 ' + linkJumpStack.length + ' 层)' : '') });
        console.log('[LINKBACK] ← ' + linkPathStr(prev) + ' (剩 ' + linkJumpStack.length + ')');
    } catch (e) {
        broadcast({ type: 'nav', ev: 'dsh-answer', title: '⟲ 链接返回', op: 'linkback', answer: '× ' + e.message });
        console.log('[LINKBACK] × ' + e.message);
    }
}

// ✂️ 一键分离 (整合的逆操作): 把"选中方块的子体"散开回当前面的空槽
function cubeSplit() {
    const say = (msg, err) => broadcast({ type: 'nav', ev: 'dsh-answer', title: '✂️ 分离', op: 'split', answer: (err ? '× ' : '') + msg });
    try {
        // 🛡 只在主 3D 树里工作: 临时树挂载时(工作区/新3D树/文件树/词汇树)拒绝 —
        //    和弦的泄漏位移可能把临时树弹掉 → 操作会落到主树并写盘 ✗ (2026-10-04 事故)
        if (treeSwaps.length) { say('临时树挂载中 (' + String(treeSwaps[treeSwaps.length - 1].kind || '') + ') — 请先退出再操作', true); return; }
        try { navUndoRestoreBack(4); } catch (e) {}
        const snap = cubeNavigator.snapshot();
        const face = (snap && snap.face) || 'U';
        const sel = (snap && snap.selected) || 1;
        const root = cubeNavigator.exportNavState().root;
        const p = (cubeNavigator.getPath ? cubeNavigator.getPath() : []);
        let node = root;
        for (const sg of p) { const sl = ((node.faces || {})[sg.face] || [])[sg.block - 1]; if (!sl || !sl.sub) { node = null; break; } node = sl.sub; }
        if (!node) { say('当前层不可用', true); return; }
        const arr = (node.faces[face] || []);
        const has = (x) => !!(x && (x.label || x.action || x.sub));
        const target = arr[sel - 1];
        if (!has(target)) { say('选中的方块是空的', true); return; }
        if (!target.sub || !target.sub.faces) { say('「' + String(target.label || '').slice(0, 12) + '」没有子体可分离', true); return; }
        // 收集子体里所有非空块 (按 U/D/F/B/R/L 顺序)
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        const kids = [];
        for (const f of FK) for (const x of (target.sub.faces[f] || [])) if (has(x)) kids.push({ f: f, blk: x });
        if (!kids.length) { say('「' + String(target.label || '').slice(0, 12) + '」没有子体可分离', true); return; }
        // 散回空槽: **先当前面, 放不下就溢出到其他面** (单面只有 8 个空槽 ✗ 会留残余 → 不干净)
        const order = [face].concat(FK.filter(f => f !== face));
        let moved = 0;
        const usedFaces = {};
        for (const k of kids) {
            let done = false;
            for (const f of order) {
                const A = node.faces[f] = node.faces[f] || [ { type: 'empty', label: '' }, { type: 'empty', label: '' }, { type: 'empty', label: '' }, { type: 'empty', label: '' }, { type: 'empty', label: '' }, { type: 'empty', label: '' }, { type: 'empty', label: '' }, { type: 'empty', label: '' }, { type: 'empty', label: '' } ];
                for (let i = 0; i < 9; i++) {
                    if (f === face && i === sel - 1) continue;    // 跳过目标块自己那格
                    if (has(A[i])) continue;
                    A[i] = k.blk;
                    target.sub.faces[k.f][(target.sub.faces[k.f] || []).indexOf(k.blk)] = { type: 'empty', label: '' };
                    usedFaces[f] = (usedFaces[f] || 0) + 1;
                    moved++; done = true; break;
                }
                if (done) break;
            }
            if (!done) break;
        }
        if (!moved) { say('整层没有空槽可放子体', true); return; }
        // 🧹 子体已空 → 把 sub 一并清掉 (真正"干净": 选中方块变回叶子)
        let leftInside = 0;
        for (const f of FK) for (const x of (target.sub.faces[f] || [])) if (has(x)) leftInside++;
        if (!leftInside) delete target.sub;
        try { cubeNavigator.setSlot(p.concat([{ face: face, block: sel }]), target); } catch (e) {}
        saveCubeTree();
        broadcast({ type: 'cube-tree-refresh' });
        const spread = Object.keys(usedFaces).map(f => f + usedFaces[f]).join(' ');
        broadcast({ type: 'nav', ev: 'dsh-answer', title: '✂️ 分离', op: 'split', answer: '✓ 从「' + String(target.label || '').slice(0, 12) + '」散出 ' + moved + ' 块 (' + spread + ')' + (leftInside ? ' · 块内还剩 ' + leftInside : ' · 已清空 ✓') });
        console.log('[SPLIT] ← ' + String(target.label || '') + ' 的子体 ' + moved + ' 块 (' + spread + ')' + (leftInside ? ' 剩 ' + leftInside : ' 已清空'));
    } catch (e) {
        broadcast({ type: 'nav', ev: 'dsh-answer', title: '✂️ 分离', op: 'split', answer: '× ' + e.message });
        console.log('[SPLIT] × ' + e.message);
    }
}

// 🧩 一键整合: 把**当前面上的其他方块**移动为"选中方块"的子体 (3D 树模式下用)
//    用途: 把散落在一个面上的若干方块收进一个"总块"里, 形成层级
function cubeIntegrate() {
    const say = (msg, err) => broadcast({ type: 'nav', ev: 'dsh-answer', title: '🧩 整合', op: 'integrate', answer: (err ? '× ' : '') + msg });
    try {
        // 🛡 只在主 3D 树里工作: 临时树挂载时(工作区/新3D树/文件树/词汇树)拒绝 —
        //    和弦的泄漏位移可能把临时树弹掉 → 操作会落到主树并写盘 ✗ (2026-10-04 事故)
        if (treeSwaps.length) { say('临时树挂载中 (' + String(treeSwaps[treeSwaps.length - 1].kind || '') + ') — 请先退出再操作', true); return; }
        // ⚠️ 和弦的 4 个 D 会先泄漏给导航器 (面会被切走!) → 先回退这 4 步, 再读"用户原来所在的面"
        try { navUndoRestoreBack(4); } catch (e) {}
        const snap = cubeNavigator.snapshot();
        const face = (snap && snap.face) || 'U';
        const sel = (snap && snap.selected) || 1;
        const root = cubeNavigator.exportNavState().root;
        // 当前层的面数组
        const p = (cubeNavigator.getPath ? cubeNavigator.getPath() : []);
        let node = root;
        for (const sg of p) { const sl = ((node.faces || {})[sg.face] || [])[sg.block - 1]; if (!sl || !sl.sub) { node = null; break; } node = sl.sub; }
        if (!node) { say('当前层不可用', true); return; }
        const arr = (node.faces[face] || []);
        const E9 = () => { const a = []; for (let i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); return a; };
        const has = (x) => !!(x && (x.label || x.action || x.sub));
        const target = arr[sel - 1];
        if (!has(target)) { say('选中的方块是空的 — 先选中一个有内容的方块', true); return; }
        const others = [];
        for (let i = 0; i < 9; i++) { if (i === sel - 1) continue; if (has(arr[i])) others.push({ i: i, blk: arr[i] }); }
        if (!others.length) { say('本面 (' + face + ') 没有其他方块可整合', true); return; }
        // 塞进选中方块的子体 (空槽)
        const FK = ['U', 'D', 'F', 'B', 'R', 'L'];
        if (!target.sub || !target.sub.faces) target.sub = { meta: { label: String(target.label || '').slice(0, 16), kind: 'root' }, faces: { U: E9(), D: E9(), F: E9(), B: E9(), R: E9(), L: E9() } };
        let moved = 0;
        for (const o of others) {
            let placed = false;
            for (const f of FK) {
                const A = target.sub.faces[f] = target.sub.faces[f] || E9();
                for (let k = 0; k < 9; k++) { if (!A[k] || (!A[k].label && !A[k].action)) { A[k] = o.blk; placed = true; break; } }
                if (placed) break;
            }
            if (!placed) break;
            arr[o.i] = { type: 'empty', label: '' };   // 原位清空
            moved++;
        }
        try { cubeNavigator.setSlot(p.concat([{ face: face, block: sel }]), target); } catch (e) {}
        saveCubeTree();
        broadcast({ type: 'cube-tree-refresh' });
        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🧩 整合', op: 'integrate', answer: '✓ 把 ' + moved + ' 个方块整合进「' + String(target.label || '').slice(0, 12) + '」作为子体 (' + face + ' 面)' });
        console.log('[INTEGRATE] ' + face + ' 面 ' + moved + ' 块 → ' + String(target.label || '') + ' 的子体');
    } catch (e) {
        broadcast({ type: 'nav', ev: 'dsh-answer', title: '🧩 整合', op: 'integrate', answer: '× ' + e.message });
        console.log('[INTEGRATE] × ' + e.message);
    }
}

function gotoBlock(segs) {
    try {
        if (!cubeNavigator || !CubeNavigator) return;
        cubeNavigator.reset();
        const arr = (segs || []).filter(Boolean);
        for (let i = 0; i < arr.length; i++) {
            const seg = arr[i];
            const fm = CubeNavigator.faceSelectMoveFor(seg.face);
            if (fm && fm.a !== undefined) { cubeNavigator.step(fm.a); cubeNavigator.step(fm.b); }
            const dm = CubeNavigator.blockToDigitMoves(seg.block, seg.face);
            if (dm && dm.a !== undefined) { cubeNavigator.step(dm.a); cubeNavigator.step(dm.b); }
            if (i < arr.length - 1) {   // 非最后一段 → 下钻
                cubeNavigator.step('R'); cubeNavigator.step("R'"); cubeNavigator.step('U'); cubeNavigator.step("U'");
            }
        }
        const nav = cubeNavigator.snapshot();
        if (typeof broadcast === 'function') broadcast({ type: 'nav', ev: 'set-restore', nav: nav });
        console.log('[LINK] 定位 → crumb=' + (nav.crumb || '') + ' ' + (nav.face || '') + ':' + (nav.selected || ''));
    } catch (e) { console.log('[LINK] gotoBlock × ' + e.message); }
}

function drillToPath(segs) {
  try {
    if (!cubeNavigator || !CubeNavigator) return;
    cubeNavigator.reset();
    for (const seg of segs || []) {
      const fm = CubeNavigator.faceSelectMoveFor(seg.face);
      if (fm && fm.a !== undefined) { cubeNavigator.step(fm.a); cubeNavigator.step(fm.b); }
      const dm = CubeNavigator.blockToDigitMoves(seg.block, seg.face);
      if (dm && dm.a !== undefined) { cubeNavigator.step(dm.a); cubeNavigator.step(dm.b); }
      // RR' + U,U' → 数字2 = descend
      cubeNavigator.step('R'); cubeNavigator.step("R'"); cubeNavigator.step('U'); cubeNavigator.step("U'");
    }
    const nav = cubeNavigator.snapshot();
    console.log('[BIND-RESTORE] 钻回 → crumb=' + (nav.crumb||'' ) + ' depth=' + nav.depth);
    // 推送前端让其重渲染到第二层(否则页面还停在旧“根”快照)
    if (typeof broadcast === 'function') broadcast({ type: 'nav', ev: 'set-restore', nav: nav });
  } catch (e) { console.log('[BIND-RESTORE] × ' + e.message); }
}

// 🗂 回填 file-table 的 group 字段 (旧条目从导出文件的 crumb 推断)
function backfillFileGroups() {
    try {
        const p = path.join(__dirname, 'file-table.json');
        let list = [];
        try { list = JSON.parse(fs.readFileSync(p, 'utf8') || '[]'); } catch (e) { return; }
        let changed = 0;
        list.forEach(function (it) {
            if (it && !it.group) {
                let g = '未分组';
                try {
                    const fp = path.join(__dirname, it.file);
                    if (fs.existsSync(fp)) {
                        const d = JSON.parse(fs.readFileSync(fp, 'utf8'));
                        const seg = String(d.crumb || '').split('›').map(function (x) { return x.trim(); }).filter(Boolean);
                        if (seg.length) g = seg[seg.length - 1];
                    }
                } catch (e) {}
                it.group = String(g).slice(0, 24) || '未分组';
                changed++;
            }
        });
        if (changed) { fs.writeFileSync(p, JSON.stringify(list, null, 2), 'utf8'); console.log('[FT] 回填 group: ' + changed + ' 条'); }
    } catch (e) { console.log('[FT] 回填 group × ' + e.message); }
}
backfillFileGroups();

// 💘 载入 cube-init.el (= .emacs): defun 即方块, hook 即行为
try {
    const _initEl = fs.readFileSync(path.join(__dirname, 'cube-init.el'), 'utf8');
    elisp.eval(_initEl);
    console.log('[ELISP] 💘 cube-init.el 已载入: ' + Object.keys(elisp.userFns).length + ' defun, ' + Object.keys(elisp.hooks).length + ' hook');
} catch (e) { console.log('[ELISP] init × ' + e.message); }

server.listen(PORT, HOST, () => {
    console.log(`[CIF] Server running on http://${HOST}:${PORT}`);
    console.log(`[CIF] Current face: ${currentFace}`);
    console.log(`[CIF] Shortcuts: Ctrl+Alt+面字母 选面, Ctrl+Alt+1-9 切tab`);
});

// WebSocket for browser sync
const wss = new WebSocket.Server({ server, path: '/ws', maxPayload: 1 * 1024 * 1024 });   // ⚠ 单消息上限 1MB (防超大包内存尖峰)

// ⏰ WS 保活: 半开/假死连接检测 (浏览器协议层自动回 pong; 连续无 pong 判死踢掉)
setInterval(() => {
    wss.clients.forEach((ws) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ws.__alive === false) { try { ws.terminate(); } catch (e) {} return; }
        ws.__alive = false;
        try { ws.ping(); } catch (e) {}
    });
}, 30000);

wss.on('connection', (ws) => {
    ws.__alive = true;
    ws.on('pong', () => { ws.__alive = true; });
    console.log('[WS] Client connected');
    // Send current state
    const activeTabLabel = tabManager.getActiveTabLabel();
    if (activeTabLabel) {
        ws.send(JSON.stringify({ type: 'active-tab', label: activeTabLabel }));
    }
    // Send current blink state
    const blinkSlots = tabManager.getBlinkSlots();
    if (Object.keys(blinkSlots).length > 0) {
        ws.send(JSON.stringify({ type: 'claude-blink', slots: Object.keys(blinkSlots) }));
    }
    ws.on('message', (raw) => {
        try {
            const msg = JSON.parse(raw);
            // 🔎 连接身份识别: 客户端 hello (binder 页 onopen 上报 UA)
            if (msg.type === 'hello' && msg.ua) {
                const ua = String(msg.ua);
                const who = /Electron|DeepSeek Harness/i.test(ua) ? 'DSH侧栏/桌面'
                    : /Edg\//i.test(ua) ? 'Edge'
                    : /Chrome\//i.test(ua) ? 'Chrome'
                    : /Firefox/i.test(ua) ? 'Firefox' : 'other';
                console.log('[WS] hello → ' + who + '  ua=' + ua.slice(0, 80));
            }
            // Forward cube moves to all other clients (e.g. overlay)
            if (msg.type === 'cube-move' || msg.type === 'gesture') {
                broadcast({ ...msg, source: 'ws' });
            }
        } catch {}
    });
    ws.on('close', () => console.log('[WS] Client disconnected'));
});
