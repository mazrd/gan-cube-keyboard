/**
 * key-executor.js — 按键执行器 (xdotool / Windows SendKeys+keybd_event)
 * =========================================
 * Node.js only. 管理按键映射、组合键、文本输入。
 * Linux: 常驻 xdotool 连接; Windows: 常驻 PowerShell 按键桥 (lib/platform.js)。
 */

const { execSync, spawn } = require('child_process');
const plat = require('./platform');
const IS_WIN = plat.IS_WIN;

// ================================================================
// 0a. 打字前的"交还焦点"钩子 (Windows)
//     SendKeys 打进当前焦点窗口; 执行方块时焦点常在魔方页 → 先让客户端把焦点
//     还给 DSH 输入框, 等 TYPE_FOCUS_DELAY_MS 再打。
//     ⏱ 380ms 而不是 180ms: 焦点切换 + React 输入框接管要时间, 太短会打空
//        (实测 180ms 时连按 5 次只有最后 1 次落进输入框)。
// ================================================================
const TYPE_FOCUS_DELAY_MS = 380;
let _beforeTypeHook = null;
function setBeforeTypeHook(fn) { _beforeTypeHook = (typeof fn === 'function') ? fn : null; }

// ================================================================
// 0. X 常驻连接 (xdotool -) —— X 客户端打满时**仍然能发按键** ✓
//    背景: X 服务器每个 display 上限 256 个客户端; 打满后**任何**新 xdotool 都连不上 ✗
//          (用户实测: 连 super+2 都发不出去, 整台魔方按键全灭)
//    对策: 服务启动就连上一条, 之后所有按键复用这条连接 → X 满了也不受影响 ✓
//          副作用: 省掉每次 ~35ms 的进程启动 (实测 35ms → <1ms)
let _xProc = null, _xStarts = 0, _xSent = 0;
function xStreamAlive() {
  if (IS_WIN) return plat.bridgeAlive();
  return !!(_xProc && _xProc.exitCode === null && _xProc.stdin && _xProc.stdin.writable);
}
function xStreamStart() {
  if (IS_WIN) return plat.bridgeStart();          // Windows: 常驻 PowerShell 按键桥 (GK/GT)
  if (xStreamAlive()) return true;
  try {
    _xProc = spawn('xdotool', ['-'], {
      stdio: ['pipe', 'ignore', 'pipe'],
      env: Object.assign({}, process.env, { DISPLAY: process.env.DISPLAY || ':1' })
    });
    _xProc.on('exit', function (c) { console.log('[XSTREAM] 常驻 xdotool 退出 code=' + c); _xProc = null; });
    _xProc.on('error', function (e) { console.log('[XSTREAM] × ' + e.message); _xProc = null; });
    if (_xProc.stderr) _xProc.stderr.on('data', function (d) {
      const s = String(d).trim();
      if (s) console.log('[XSTREAM] ' + s.slice(0, 140));
    });
    _xStarts++;
    console.log('[XSTREAM] 常驻 xdotool 已启动 (第 ' + _xStarts + ' 次) — X 客户端满了也能发键 ✓');
    return true;
  } catch (e) { console.log('[XSTREAM] 启动失败 ' + e.message); return false; }
}
// 走常驻连接发一条 xdotool 命令; 失败返回 false (调用方回退到单次 execSync)
function xStreamSend(cmd) {
  try {
    if (!xStreamStart()) return false;
    _xProc.stdin.write(cmd + '\n');
    _xSent++;
    return true;
  } catch (e) { console.log('[XSTREAM] 写入失败 ' + e.message); _xProc = null; return false; }
}
function xStreamStats() { return IS_WIN ? plat.bridgeStats() : { alive: xStreamAlive(), starts: _xStarts, sent: _xSent, pid: _xProc ? _xProc.pid : null }; }

// ================================================================
// 1. 已知键名
// ================================================================

const KNOWN_KEYS = new Set([
  'Return','Escape','Tab','BackSpace','Delete','Insert',
  'Up','Down','Left','Right','Home','End','Page_Up','Page_Down',
  'F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12',
  'Shift_L','Shift_R','Control_L','Control_R','Alt_L','Alt_R',
  'Meta_L','Meta_R','Super_L','Super_R',
  'slash','minus','equal','comma','period','semicolon','colon',
  'backslash','apostrophe','grave','bracketleft','bracketright',
  'bar','question','asciitilde','exclam','at','numbersign',
  'dollar','percent','asciicircum','ampersand','asterisk',
  'parentleft','parentright','underscore','plus','braceleft',
  'braceright','quotedbl','less','greater','Space',
]);

const COMBO_RE = /^(Ctrl|Alt|Super|Win|Meta|Shift)(\+(Ctrl|Alt|Super|Win|Meta|Shift))*\+\S+$/i;

// ================================================================
// 2. 动作分类
// ================================================================

/**
 * 分类动作类型
 * @param {string} action
 * @returns {'type'|'command'|'combo'|'key'}
 */
function classifyAction(action) {
  if (action.startsWith('=')) return 'type';
  if (action.startsWith('/')) return 'command';
  if (COMBO_RE.test(action)) return 'combo';
  if (KNOWN_KEYS.has(action)) return 'key';
  if (action.length === 1) return 'key';
  return 'type';
}

/**
 * 规范化组合键 (Ctrl→ctrl, Win→super, 等)
 */
function normalizeCombo(action) {
  return action
    .replace(/Ctrl/gi, 'ctrl')
    .replace(/Alt/gi, 'alt')
    .replace(/Win/gi, 'super')
    .replace(/Super/gi, 'super')
    .replace(/Meta/gi, 'super')
    .replace(/Shift/gi, 'shift');
}

// 🩹 X11 keysym 名修正
//    xdotool 要的是 **X keysym 名**, 不是常见写法:
//      ✗ PageUp / PageDown / pagedown  → ✓ Page_Up / Page_Down  (否则 xdotool 直接报错)
//      ✗ esc / ins / del / enter        → ✓ Escape / Insert / Delete / Return
//    用户实测: action="Alt+PageUp" → `xdotool key --clearmodifiers alt+PageUp` 失败 ✗
//    只改「键」那一段, 修饰键段 (ctrl/alt/shift/super) 原样保留 ✓
const KEY_ALIAS = {
  pageup: 'Page_Up', page_up: 'Page_Up', pgup: 'Page_Up', pg_up: 'Page_Up', prior: 'Page_Up',
  pagedown: 'Page_Down', page_down: 'Page_Down', pgdn: 'Page_Down', pg_dn: 'Page_Down',
  esc: 'Escape', ins: 'Insert', del: 'Delete', enter: 'Return', ret: 'Return',
};
function fixKeyNames(spec) {
  const MODS = /^(ctrl|control|alt|shift|super|win|meta|cmd)$/i;
  return String(spec || '').split('+').map(function (seg, i, arr) {
    const k = seg.trim();
    if (i < arr.length - 1) return MODS.test(k) ? k.toLowerCase().replace(/^(control|ctl)$/i, 'ctrl').replace(/^(win|meta|cmd)$/i, 'super') : seg;   // 修饰键段
    return KEY_ALIAS[k.toLowerCase()] || seg;
  }).join('+');
}

// 🔥 X 连接满检测: X 服务器默认上限 256 — 打满后**任何** xdotool 都连不上 (连 super+2 也失败 ✗)
//    典型起因: 某进程泄漏 X 连接 (实测 pi TUI 持有 ~152 条) → 需重启该进程
let _xNotifier = null;
function setXErrorNotifier(fn) { _xNotifier = (typeof fn === 'function') ? fn : null; }
let _xFullWarnedAt = 0;
function reportXError(e, what) {
  const msg = String((e && e.message) || e || '');
  const full = /Maximum number of clients/i.test(msg) || /Can't open display/i.test(msg);
  if (full) {
    console.error('[MOVE] 🔥 X 服务器连接已满 — xdotool 无法连接 X ✗ (' + what + ')');
    console.error('[MOVE]    诊断: ss -x | grep -c X11-unix/X1   (≥250 = 快满/已满)');
    console.error('[MOVE]    修复: 重启占用最多的进程 (可用 /proc/<pid>/fd 统计)');
    if (Date.now() - _xFullWarnedAt > 60000) {        // 一分钟内只提示一次
      _xFullWarnedAt = Date.now();
      try {
        if (_xNotifier) _xNotifier('🔥 X 服务器连接已满 (255/256) — 按键发不出去 ✗ 请重启占用最多的程序 (或退出 pi 后 `pi -c` 续会话)');
      } catch (e2) {}
    }
  } else {
    console.error('[MOVE] xdotool key failed: ' + msg);
  }
}

// ================================================================
// 3. 终端管理
// ================================================================

// 终端窗口 ID 缓存 (窗口 ID 稳定, 避免每次打字都 search)
let _cachedTerminalWinId = null;
function getTerminalWindowId(force) {
  if (!force && _cachedTerminalWinId) return _cachedTerminalWinId;
  try {
    const id = execSync('xdotool search --class gnome-terminal | head -1',
      { encoding: 'utf8', timeout: 3000 }).trim();
    if (id) _cachedTerminalWinId = id;
    return id;
  } catch { return null; }
}

function activateTerminalWindow() {
  if (IS_WIN) return;   // Windows: 文本输入到当前焦点窗口 (SendKeys), 不抢焦点
  try {
    const winId = getTerminalWindowId();
    if (winId) {
      execSync(`xdotool windowactivate ${winId}`, { stdio: 'ignore', timeout: 3000 });
    }
  } catch { getTerminalWindowId(true); /* 失效重查 */ }
}

// ================================================================
// 4. 动作执行
// ================================================================

/**
 * 执行一个键动作
 * @param {string} action - 动作字符串
 * @returns {boolean} 是否成功
 */
// 释放修饰键后执行 xdotool 命令 (合并为单次 xdotool 进程, 减少进程开销)
// 原: keyup 4 修饰键 + sleep 0.05 + key 两次进程 ≈ 145ms
// 现: xdotool key --clearmodifiers 单进程 ≈ 35ms (实测 super+1/alt+0/ctrl+alt+f/ctrl+shift+t 组合键完整保留)
// --clearmodifiers 会清除 X server 当前残留的修饰键状态 (替代 keyup), 再完整发送组合键
function keyupThen(cmd, timeout) {
  const keyCmd = cmd.replace(/^xdotool\s+key\s+/, 'xdotool key --clearmodifiers ');
  execSync(keyCmd, { timeout: timeout || 3000 });
}

// Windows 文本动作是「延迟 380ms 再打」(等焦点交还)。延迟期间用户可能又执行了别的动作
// (最典型: 文本方块 → 紧接着 ⏎ 回车), 若不排队, 回车会先发出去 → 提交旧内容/空内容。
// 这里维护一个"待打文本"槽, 保证: 新文本到来 → 先把上一条打出去; 其它动作到来 → 等这条打完再做。
let _pendingType = null;   // { text, at, timer }

function _doTypeWin(text) {
  try {
    plat.typeText(text);
    console.log(`[MOVE] type(win): "${text.slice(0, 40)}"`);
  } catch (e) { console.error(`[MOVE] type(win) failed: ${e.message}`); }
}

function _flushPendingTypeNow() {
  if (!_pendingType) return;
  const p = _pendingType;
  _pendingType = null;
  clearTimeout(p.timer);
  _doTypeWin(p.text);
}

function executeAction(action) {
  const kind = classifyAction(action);

  // 有文本还在等待 → 非文本动作排到它后面 (保持执行顺序: 文本 → 回车)
  if (kind !== 'type' && _pendingType) {
    const p = _pendingType;
    _pendingType = null;
    clearTimeout(p.timer);
    const rest = Math.max(0, TYPE_FOCUS_DELAY_MS - (Date.now() - p.at));
    setTimeout(function () {
      _doTypeWin(p.text);
      executeAction(action);
    }, rest);
    return true;
  }

  if (kind === 'type') {
    const text = action.startsWith('=') ? action.slice(1) : action;
    if (IS_WIN) {
      // Windows: 常驻 PowerShell 桥 SendInput Unicode 直发
      // ⚠️ 打进的是「当前焦点窗口」。执行方块时焦点往往在魔方页(iframe)里,
      //    直接打 = 字打进了网页, 输入框里什么都看不到。
      //    所以先让客户端把焦点交还给 DSH 输入框, 等一小会儿再打。
      if (!_beforeTypeHook) { _doTypeWin(text); return true; }
      _flushPendingTypeNow();                 // 上一条先打出去, 保证顺序
      try { _beforeTypeHook(); } catch (e) {}
      const item = { text: text, at: Date.now(), timer: 0 };
      item.timer = setTimeout(function () {
        if (_pendingType === item) _pendingType = null;
        _doTypeWin(text);
      }, TYPE_FOCUS_DELAY_MS);
      _pendingType = item;
      return true;
    }
    try {
      activateTerminalWindow();
      // 原: keyup 4 修饰键 + sleep 0.05 (≈100ms) + type ≈ 141ms
      // 现: type --clearmodifiers 单进程 + --delay 2 (逐字符延迟 12ms→2ms)
      //     长文本 (38字符) 257ms → 53ms; 短文本 ~15ms
      execSync(`xdotool type --clearmodifiers --delay 2 '${text.replace(/'/g, "'\\''")}'`, { timeout: 3000 });
      console.log(`[MOVE] type: "${text}"`);
    } catch (e) { console.error(`[MOVE] xdotool type failed: ${e.message}`); }
    return true;
  }

  if (kind === 'command') {
    if (action === '/exit') {
      console.log('[MOVE] /exit → shutting down');
      process.exit(0);
    }
    console.log(`[MOVE] unknown command: ${action}`);
    return false;
  }

  if (kind === 'combo' || kind === 'key') {
    const key = kind === 'combo'
      ? fixKeyNames(normalizeCombo(action))
      : fixKeyNames(KNOWN_KEYS.has(action) ? action : action.toLowerCase());
    // 🪟 Windows: 常驻 PowerShell 桥 keybd_event (全键支持, 含 Win/Super)
    if (IS_WIN) {
      if (plat.sendKeys(key)) {
        console.log(`[MOVE] key(win): ${key}`);
        return true;
      }
      console.error('[MOVE] key(win) failed: 按键桥不可用');
      return false;
    }
    // ① 首选常驻连接 (X 满了也能发 ✓ + 免进程启动)
    if (xStreamSend('key --clearmodifiers ' + key)) {
      console.log(`[MOVE] key(常驻): ${key}`);
      return true;
    }
    // ② 回退: 单次进程
    try {
      keyupThen(`xdotool key ${key}`, 3000);
      console.log(`[MOVE] key: ${key}`);
    } catch (e) { reportXError(e, `key ${key}`); }
    return true;
  }

  return false;
}

// ================================================================
// 5. Emacs 键位转换 (Emacs 模式)
// ================================================================

/** Emacs 特殊键 → xdotool 键名 */
const EMACS_SPECIAL = {
  RET: 'Return', RETURN: 'Return', SPC: 'space', SPACE: 'space',
  TAB: 'Tab', ESC: 'Escape', DEL: 'BackSpace', DELETE: 'BackSpace', BS: 'BackSpace',
  UP: 'Up', DOWN: 'Down', LEFT: 'Left', RIGHT: 'Right',
  HOME: 'Home', END: 'End', PGUP: 'Page_Up', PGDN: 'Page_Down',
  F1: 'F1', F2: 'F2', F3: 'F3', F4: 'F4', F5: 'F5', F6: 'F6',
  F7: 'F7', F8: 'F8', F9: 'F9', F10: 'F10', F11: 'F11', F12: 'F12',
};

/** 角括号形式: <up>, <return>, <f5>, <tab> … */
function angleKey(tok) {
  const m = tok.match(/^<(.+)>$/i);
  if (!m) return null;
  const inner = m[1].toUpperCase().replace(/[^A-Z0-9_]/g, '');
  return EMACS_SPECIAL[inner] || inner;
}

/**
 * Emacs 键位记号 → xdotool 键名数组
 * "C-c e t" → ["ctrl+c","e","t"];  "M-s l" → ["alt+s","l"];  "C-x C-s" → ["ctrl+x","ctrl+s"]
 * @param {string} seqStr - Emacs 键位串 (空格分隔多个键)
 * @returns {string[]}
 */
function emacsToXdotool(seqStr) {
  const tokens = String(seqStr || '').replace(/^=+/, '').trim().split(/\s+/).filter(Boolean);
  return tokens.map(tok => {
    // 角括号特殊键
    const ang = angleKey(tok);
    if (ang) return ang;
    // 前缀修饰: C- ctrl, M-/A- alt, S- shift, s- super
    let mods = [];
    while (tok.length >= 2 && /^[CMASs]-/.test(tok)) {
      const mod = tok[0];
      mods.push(mod === 'C' ? 'ctrl' : (mod === 'M' || mod === 'A') ? 'alt' : mod === 's' ? 'super' : 'shift');
      tok = tok.slice(2);
    }
    let key = tok;
    const upper = key.toUpperCase();
    if (EMACS_SPECIAL[upper]) key = EMACS_SPECIAL[upper];
    else if (key.length === 1 && /[a-zA-Z0-9]/.test(key)) key = key.toLowerCase();
    else if (key === 'RET') key = 'Return';
    return mods.length ? mods.concat([key]).join('+') : key;
  });
}

/**
 * 判断是否是 Emacs 键位串 (含 C-/M-/S-/s- 前缀、角括号、或 Emacs 特殊键)
 * @returns {boolean}
 */
function isEmacsKeySeq(action) {
  if (typeof action !== 'string' || !action) return false;
  action = action.replace(/^=+/, '');   // 容忍 gan-ble 旧路径加的 '=' 前缀
  // C-/M-/A-/S- 前缀 (可带小写 s), 或 s- 超键前缀; 角括号; Emacs 特殊键
  return /(^|\s)([CMAS]s?|s)-/.test(action) || /<\w+>/i.test(action) ||
    /\b(RET|RETURN|SPC|TAB|ESC|DEL|BS)\b/.test(action.toUpperCase());
}

/**
 * 执行 Emacs 键位序列 (经 xdotool, 与 executeAction 相同的修饰键释放处理)
 * 支持两种格式:
 *  1. 键位串: 如 "C-c e t" → ctrl+c e t
 *  2. M-x 命令串: 如 "M-x org-capture RET" → 打开 M-x 提示符 + 输入命令名 + 回车 (一步执行)
 * @param {string} action - 如 "C-c e t" 或 "M-x org-capture RET"
 * @returns {boolean}
 */
const MX_CMD_RE = /^M-x\s+([^\s]+(?:\s+[^\s]+)*)\s+RET$/i;
function executeEmacsKey(action) {
  const raw = String(action || '').replace(/^=+/, '').trim();
  if (!raw) return false;
  // M-x 命令串: "M-x <cmd> RET" → 单进程: alt+x 打开提示符 → sleep 等待 minibuffer → type 命令名 → Return
  const mx = raw.match(MX_CMD_RE);
  if (mx) {
    const cmd = mx[1];
    if (IS_WIN) {
      // Windows 桥: alt+x → 命令名 → 回车 (无 fcitx 需求)
      try {
        plat.sendKeys('alt+x');
        setTimeout(function () { plat.typeText(cmd); }, 160);
        setTimeout(function () { plat.sendKeys('Return'); }, 330);
        console.log(`[MOVE] emacs-mx(win): M-x ${cmd}`);
      } catch (e) { console.error(`[MOVE] emacs-mx(win) failed: ${e.message}`); }
      return true;
    }
    try {
      // fcitx 强制切英文: type 命令名时若输入法是中文, 字母会被拼音引擎吞掉
      // 2>/dev/null || true: 无 fcitx 的机器不报错
      execSync(
        `fcitx-remote -s us 2>/dev/null || true; ` +
        `xdotool key --clearmodifiers alt+x; sleep 0.15; ` +
        `xdotool type --clearmodifiers --delay 2 '${cmd.replace(/'/g, "'\\''")}'; ` +
        `xdotool key --clearmodifiers Return`,
        { timeout: 5000 }
      );
      console.log(`[MOVE] emacs-mx: M-x ${cmd}`);
    } catch (e) { console.error(`[MOVE] emacs-mx failed: ${e.message}`); }
    return true;
  }
  // 普通组合键/单键回落到 executeAction (如 "ctrl+n", "Return")
  if (!isEmacsKeySeq(raw)) return executeAction(raw);
  const keys = emacsToXdotool(raw);
  if (!keys.length) return false;
  if (IS_WIN) {
    // Windows: 逐键经按键桥 (组合键单条发送, 单键逐条)
    try {
      let sent = true;
      for (const k of keys) { if (!plat.sendKeys(k)) sent = false; }
      if (sent) console.log(`[MOVE] emacs-key(win): ${keys.join(' ')}`);
      return true;
    } catch (e) { console.error(`[MOVE] emacs-key(win) failed: ${e.message}`); return true; }
  }
  try {
    keyupThen(`xdotool key ${keys.join(' ')}`, 3000);
    console.log(`[MOVE] emacs-key: ${keys.join(' ')}`);
  } catch (e) { reportXError(e, `emacs-key ${keys.join(' ')}`); }
  return true;
}

// ================================================================
// 7. 经 emacsclient 注入终端 Emacs (emacs -nw) — 无需 GUI/焦点
// ================================================================
// 与 xdotool 不同, xdotool 只对 X 图形 Emacs 有效(需焦点); 终端 Emacs
// 收不到 X 按键。终端 Emacs 若启用了 server, 则可通过 emacsclient
// 把手势动作直接送进 Emacs 执行。此为 TUI 环境下的正确注入路径。

let _ecCache = null;       // cache: true=server可用, false=不可用, null=未测
let _ecCacheAt = 0;
const EC_TTL = 5000;       // 探测缓存 5 秒

/**
 * 探测当前是否有可用的 Emacs server (emacsclient). 结果短缓存。
 * @returns {boolean}
 */
function emacsServerAvailable() {
  const now = Date.now();
  if (_ecCache !== null && (now - _ecCacheAt) < EC_TTL) return _ecCache;
  try {
    const out = execSync(
      `emacsclient -n -e '(message "ec-ok")' 2>/dev/null`,
      { timeout: 2000, encoding: 'utf8' }
    );
    _ecCache = /ec-ok/i.test(out);
  } catch (e) {
    _ecCache = false;
  }
  _ecCacheAt = now;
  return _ecCache;
}

/**
 * 经 emacsclient 在运行中的（终端）Emacs 里执行一个手势动作。
 * 每次都先 load-file gan-binder.el 以确保 gan-binder-exec-safe 已定义。
 * @param {string} action - "C-c e t" / "M-x org-capture RET" / 命令符号名
 * @returns {boolean}
 */
function executeEmacsViaClient(action) {
  if (typeof action !== 'string' || !action.trim()) return false;
  if (!emacsServerAvailable()) return false;
  const modulePath = process.env.HOME
    ? `${process.env.HOME}/.emacs.d/lisp/gan-binder.el`
    : '~/.emacs.d/lisp/gan-binder.el';
  const esc = action.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/`/g, '\\\\`').replace(/\$/g, '\\$');
  const expr =
    `(progn ` +
    `(unless (fboundp 'gan-binder-exec-safe) (load-file "${modulePath}")) ` +
    `(if (and (fboundp 'gan-binder-exec-safe) (gan-binder-exec-safe "${esc}")) "ec-done" "ec-nil"))`;
  try {
    const out = execSync(
      `emacsclient -n -e '${expr.replace(/'/g, "'\\''")}' 2>/dev/null`,
      { timeout: 4000, encoding: 'utf8' }
    );
    if (/ec-done/.test(out)) {
      console.log(`[EMACS] → ${action}`);
      return true;
    }
    if (/ec-nil/.test(out)) {
      console.log(`[EMACS] ✗ 动作无效: ${action}`);
      return false;
    }
  } catch (e) {
    console.error(`[EMACS] emacsclient 失败: ${e.message}`);
  }
  return false;
}

/**
 * 智能执行 Emacs 动作: 优先 emacsclient (终端 Emacs), 回退 xdotool (GUI)。
 * @param {string} action
 * @returns {boolean}
 */
function executeEmacsSmart(action) {
  if (emacsServerAvailable()) {
    const ok = executeEmacsViaClient(action);
    if (ok) return true;
    // ec-nil 表示动作无效(非无 server); 无效则不再回退 xdotool
    return false;
  }
  // 无 server → 回退原有 xdotool 路径 (GUI Emacs)
  return executeEmacsKey(action);
}

module.exports = {
  KNOWN_KEYS,
  COMBO_RE,
  classifyAction,
  normalizeCombo,
  fixKeyNames,
  xStreamStart,
  xStreamStats,
  executeAction,
  setBeforeTypeHook,
  setXErrorNotifier,
  emacsToXdotool,
  isEmacsKeySeq,
  executeEmacsKey,
  executeEmacsViaClient,
  executeEmacsSmart,
  emacsServerAvailable,
  getTerminalWindowId,
  activateTerminalWindow,
};
