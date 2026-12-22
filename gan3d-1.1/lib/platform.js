/**
 * lib/platform.js — 平台抽象层 (Linux/X11 ↔ Windows)
 * =========================================================
 * 把 xdotool / bash / pgrep / notify-send / import 等 Linux 依赖
 * 抽象为跨平台函数; Linux 走原行为, Windows 走 PowerShell 原生实现。
 *
 * 按键注入 (Windows): 常驻 PowerShell 子进程 (lib/win-keys.ps1)
 *   GK <spec>  组合键/单键  (keybd_event — 全键支持, 含 Win 键)
 *   GT <b64>   文本输入     (SendKeys — Unicode 直发)
 * 对应 Linux 端 key-executor.js 的常驻 xdotool 连接。
 */

'use strict';

const { spawn, spawnSync, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_WIN = (process.platform === 'win32');
const LIB_DIR = __dirname;

// ── 基础路径 ──
function homeDir() {
    if (IS_WIN) return process.env.USERPROFILE || path.join('C:', 'Users', process.env.USERNAME || 'Administrator');
    return process.env.HOME || os.homedir();
}
function tmpFile(name) { return path.join(os.tmpdir(), name); }

// ── PowerShell 一次性执行 (argv 数组, 不经 cmd, 无引号地狱) ──
function ps(script, timeoutMs) {
    const r = spawnSync('powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
         '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' + script],
        { encoding: 'utf8', timeout: timeoutMs || 8000, maxBuffer: 12 * 1024 * 1024, windowsHide: true });
    if (r.error) throw r.error;
    return r.stdout || '';
}
// ⚡ 异步版 (永不阻塞事件循环 — 请求路径/周期探测必须用它;
//    spawnSync 在无控制台进程里跑 PowerShell/CIM 要 0.3-1s, 会卡死手势 token ✗)
function psAsync(script, timeoutMs) {
    return new Promise((resolve, reject) => {
        const { execFile } = require('child_process');
        execFile('powershell.exe',
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
             '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' + script],
            { encoding: 'utf8', timeout: timeoutMs || 9000, maxBuffer: 12 * 1024 * 1024, windowsHide: true },
            (err, stdout) => { if (err && !stdout) reject(err); else resolve(stdout || ''); });
    });
}
function psFile(file, args, timeoutMs) {
    const a = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file].concat(args || []);
    const r = spawnSync('powershell.exe', a,
        { encoding: 'utf8', timeout: timeoutMs || 10000, maxBuffer: 12 * 1024 * 1024, windowsHide: true });
    if (r.error) throw r.error;
    return r.stdout || '';
}
function b64(text) { return Buffer.from(String(text), 'utf8').toString('base64'); }

// ══════════════════════════════════════════════════════════════
// 1. 常驻按键桥 (Windows) — 镜像 xdotool 常驻连接
// ══════════════════════════════════════════════════════════════
let _psProc = null, _psStarts = 0, _psSent = 0;

function bridgeAlive() {
    return !!(_psProc && _psProc.exitCode === null && _psProc.stdin && _psProc.stdin.writable);
}
function bridgeStart() {
    if (bridgeAlive()) return true;
    try {
        _psProc = spawn('powershell.exe',
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
            { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
        _psProc.on('exit', function (c) { console.log('[PSBRIDGE] 常驻 PowerShell 退出 code=' + c); _psProc = null; });
        _psProc.on('error', function (e) { console.log('[PSBRIDGE] × ' + e.message); _psProc = null; });
        if (_psProc.stderr) _psProc.stderr.on('data', function (d) {
            const s = String(d).trim();
            if (s) console.log('[PSBRIDGE] ' + s.slice(0, 140));
        });
        // 预载按键函数 (GK/GT/GW)
        const helper = path.join(LIB_DIR, 'win-keys.ps1');
        _psProc.stdin.write(". '" + helper.replace(/'/g, "''") + "'\n");
        _psStarts++;
        console.log('[PSBRIDGE] 常驻 PowerShell 按键桥已启动 (第 ' + _psStarts + ' 次) ✓');
        return true;
    } catch (e) { console.log('[PSBRIDGE] 启动失败 ' + e.message); return false; }
}
function bridgeSend(line) {
    try {
        if (!bridgeStart()) return false;
        _psProc.stdin.write(line + '\n');
        _psSent++;
        return true;
    } catch (e) { console.log('[PSBRIDGE] 写入失败 ' + e.message); _psProc = null; return false; }
}
function bridgeStats() { return { alive: bridgeAlive(), starts: _psStarts, sent: _psSent, pid: _psProc ? _psProc.pid : null }; }

/** 发送组合键/单键 (spec 用 xdotool 风格: ctrl+alt+n / Return / super+d) */
function sendKeys(spec) {
    if (!IS_WIN) return false;
    return bridgeSend('GK ' + String(spec).trim());
}
/** 输入文本 (Unicode 安全: base64 编码后 SendKeys) */
function typeText(text) {
    if (!IS_WIN) return false;
    return bridgeSend('GT ' + b64(String(text)));
}
/** 激活窗口 (常驻桥快速路径; hwnd 十进制字符串) */
function activateWindowFast(hwnd) {
    if (!IS_WIN) return false;
    return bridgeSend('GW ' + String(hwnd).trim());
}

// ════════════════════════════════════════════════════════════════
// 1b. 🖱 鼠标注入 (常驻桥 mouse_event; 魔方陀螺仪鼠标模式用)
// ════════════════════════════════════════════════════════════════
/** 相对移动光标 (dx, dy 像素) */
function mouseMove(dx, dy) {
    if (!IS_WIN) return false;
    const ix = Math.round(dx), iy = Math.round(dy);
    if (!ix && !iy) return true;
    return bridgeSend('MM ' + ix + ' ' + iy);
}
/** 绝对定位光标 (nx, ny = 0..65535 归一化主屏坐标; 绕过指针加速度) */
function mouseMoveAbs(nx, ny) {
    if (!IS_WIN) return false;
    const ix = Math.max(0, Math.min(65535, Math.round(nx)));
    const iy = Math.max(0, Math.min(65535, Math.round(ny)));
    return bridgeSend('MA ' + ix + ' ' + iy);
}
/** 点击 (1=左 2=右 3=中) */
function mouseClick(button) {
    if (!IS_WIN) return false;
    return bridgeSend('MC ' + (button || 1));
}
/** 滚轮 (正=上 负=下, 单位格) */
function mouseWheel(delta) {
    if (!IS_WIN) return false;
    return bridgeSend('WH ' + Math.round(delta));
}

// ══════════════════════════════════════════════════════════════
// 2. 进程探测/杀 (pgrep / pkill 等价)
// ══════════════════════════════════════════════════════════════
// ⚡ 进程探测缓存 (每 pattern 一份; 后台异步刷新, 查询永不阻塞)
//    spawnSync 版在无控制台进程里跑 CIM 要 0.3-1s, 曾把 /status 卡出 ~600ms 周期性阻塞 → 手势 token 被超时清除 ✗
const _procCaches = {};   // pattern -> { at, val, busy }
function _procScript(pattern) {
    return "$ps = Get-Process -Name '" + pattern.replace(/'/g, "''") + "' -ErrorAction SilentlyContinue; " +
        "if (-not $ps) { $me = $PID; $ps = Get-CimInstance Win32_Process -Filter \"CommandLine LIKE '%" + pattern.replace(/'/g, "''") + "%'\" -ErrorAction SilentlyContinue | Where-Object { $_.ProcessId -ne $me } }; " +
        "if ($ps) { 'Y' } else { 'N' }";
}
function procRunning(pattern) {
    if (!IS_WIN) {
        try { return execSync('pgrep -f ' + JSON.stringify(pattern), { encoding: 'utf8', timeout: 4000 }).trim().length > 0; }
        catch (e) { return false; }
    }
    const c = _procCaches[pattern] || (_procCaches[pattern] = { at: 0, val: false, busy: false });
    const now = Date.now();
    if (now - c.at < 3000) return c.val;          // 缓存命中: 立即返回 (零阻塞)
    if (!c.busy) {                                 // 过期: 后台异步刷新
        c.busy = true;
        psAsync(_procScript(pattern), 9000)
            .then(out => { c.val = /Y/.test(out); c.at = Date.now(); })
            .catch(() => { c.at = Date.now(); })
            .then(() => { c.busy = false; });
    }
    return c.val;   // 刷新期间返回旧值 (首次为 false, 3s 内收敛)
}
function killAll(pattern) {
    if (!IS_WIN) {
        try { execSync('pkill -9 -f ' + JSON.stringify(pattern), { timeout: 4000 }); } catch (e) {}
        return;
    }
    try {
        if (/^[A-Za-z0-9_-]+$/.test(pattern)) {
            ps("Get-Process -Name '" + pattern + "' -ErrorAction SilentlyContinue | Stop-Process -Force", 8000);
        } else {
            ps("Get-CimInstance Win32_Process -Filter \"CommandLine LIKE '%" + pattern.replace(/'/g, "''") + "%'\" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }", 10000);
        }
    } catch (e) {}
}

/** 后台分离启动进程 (nohup setsid 等价), 返回 child */
function startDetached(cmd, args, opt) {
    const o = Object.assign({ detached: true, stdio: 'ignore' }, opt || {});
    if (IS_WIN) o.windowsHide = true;
    const c = spawn(cmd, args, o);
    try { c.unref(); } catch (e) {}
    return c;
}

// ══════════════════════════════════════════════════════════════
// 3. Shell 能力脚本 (shell/*.sh ↔ shell/*.ps1)
// ══════════════════════════════════════════════════════════════
function scriptExt() { return IS_WIN ? '.ps1' : '.sh'; }
function scriptPath(name) { return path.join(path.dirname(LIB_DIR), 'shell', name + scriptExt()); }
function runScript(name, timeoutMs, cb) {
    const p = scriptPath(name);
    if (!fs.existsSync(p)) { if (cb) cb(new Error('not found: ' + p)); return; }
    if (IS_WIN) {
        // [Console]::OutputEncoding=UTF8 保证中文输出不乱码
        const c = spawn('powershell.exe',
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
             '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; & \'' + p.replace(/'/g, "''") + '\''],
            { windowsHide: true });
        let out = '', err = '';
        const to = setTimeout(function () { try { c.kill(); } catch (e) {} }, timeoutMs || 10000);
        c.stdout.on('data', d => out += d);
        c.stderr.on('data', d => err += d);
        c.on('error', function (e) { clearTimeout(to); if (cb) cb(e); });
        c.on('close', function (code) { clearTimeout(to); if (cb) cb(code === 0 ? null : new Error('exit ' + code), out, err); });
    } else {
        const { exec } = require('child_process');
        exec('bash "' + p + '"', { timeout: timeoutMs || 10000 }, function (err, stdout, stderr) {
            if (cb) cb(err, stdout, stderr);
        });
    }
}
function runScriptSync(name, timeoutMs) {
    const p = scriptPath(name);
    if (!fs.existsSync(p)) return;
    if (IS_WIN) {
        try { psFile(p, [], timeoutMs || 10000); } catch (e) {}
    } else {
        try { execSync('bash "' + p + '"', { timeout: timeoutMs || 10000 }); } catch (e) {}
    }
}
/** 列出能力脚本名 (去扩展名) */
function listScriptNames(shellDir) {
    try {
        return fs.readdirSync(shellDir)
            .filter(f => f.endsWith(scriptExt()))
            .map(f => f.replace(/\.ps1$|\.sh$/, ''));
    } catch (e) { return []; }
}

// ══════════════════════════════════════════════════════════════
// 4. 桌面窗口 (xdotool 等价)
// ══════════════════════════════════════════════════════════════
function listWindows() {
    if (!IS_WIN) return null; // 调用方走 xdotool 原路径
    try {
        const out = psFile(path.join(LIB_DIR, 'win-enumwin.ps1'), [], 10000);
        return out.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
            try { return JSON.parse(l); } catch (e) { return null; }
        }).filter(Boolean);
    } catch (e) { return []; }
}
function listWindowsByPid(pid) {
    if (!IS_WIN) return null;
    try {
        const out = psFile(path.join(LIB_DIR, 'win-enumwin.ps1'), ['-PidFilter', String(pid)], 10000);
        return out.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
            try { return JSON.parse(l); } catch (e) { return null; }
        }).filter(Boolean);
    } catch (e) { return []; }
}
function activateWindow(hwnd, cb) {
    if (!IS_WIN) return null;
    // 快速路径: 常驻桥
    if (activateWindowFast(hwnd)) { if (cb) cb(null); return true; }
    try { psFile(path.join(LIB_DIR, 'win-activate.ps1'), ['-Hwnd', String(hwnd)], 8000); if (cb) cb(null); return true; }
    catch (e) { if (cb) cb(e); return false; }
}
function activeWindowTitle() {
    if (!IS_WIN) return '';
    try { return psFile(path.join(LIB_DIR, 'win-activate.ps1'), ['-PrintTitle'], 5000).trim(); }
    catch (e) { return ''; }
}
// 窗口类型 → Windows 进程名 (对应 WIN_CLASSES 的 X class)
const WIN_KIND_PROCS = {
    terminal: ['WindowsTerminal', 'powershell', 'pwsh', 'cmd', 'mintty', 'conhost', 'alacritty', 'wezterm-gui'],
    browser: ['chrome', 'msedge', 'firefox', 'chromium', 'brave'],
    emacs: ['emacs', 'runemacs'],
    editor: ['Code', 'Code - Insiders', 'sublime_text', 'notepad++', 'notepad'],
    dsh: ['DeepSeek Harness'],   // 🎯 焦点到 DSH 方块 (!win:dsh / /api/dsh/focus): DSH 桌面窗口进程名
};
function activateWindowByKind(kind) {
    if (!IS_WIN) return null;
    const procs = WIN_KIND_PROCS[String(kind || '').toLowerCase()] || [String(kind || '')];
    try {
        const out = psFile(path.join(LIB_DIR, 'win-activate.ps1'), ['-Names', procs.join(',')], 8000).trim();
        if (/NOTFOUND/.test(out)) return { error: '未找到 ' + kind + ' 窗口' };
        const m = out.match(/NAME (.+?) HWND (\d+)/);   // 进程名可含空格 (如 "DeepSeek Harness")
        return { ok: true, kind: kind, id: m ? m[2] : '', name: m ? m[1] : '' };
    } catch (e) { return { error: e.message }; }
}

// ══════════════════════════════════════════════════════════════
// 5. 截图 (import/scrot 等价)
// ══════════════════════════════════════════════════════════════
function takeScreenshot(outPath, w, h) {
    if (!IS_WIN) return null;
    psFile(path.join(LIB_DIR, 'win-shot.ps1'),
        ['-Out', outPath].concat(w ? ['-W', String(w), '-H', String(h)] : []), 12000);
    return fs.existsSync(outPath);
}
function windowThumb(hwnd, outPath, w, h) {
    if (!IS_WIN) return null;
    psFile(path.join(LIB_DIR, 'win-shot.ps1'),
        ['-Out', outPath, '-Hwnd', String(hwnd)].concat(w ? ['-W', String(w), '-H', String(h)] : []), 12000);
    return fs.existsSync(outPath);
}

// ══════════════════════════════════════════════════════════════
// 6. 系统 API (say/notify/lock/open/beep/wav)
// ══════════════════════════════════════════════════════════════
function speak(text) {
    if (!IS_WIN) return null; // 调用方走 espeak-ng
    const c = spawn('powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
         path.join(LIB_DIR, 'win-speak.ps1'), '-B64', b64(text)],
        { detached: true, stdio: 'ignore', windowsHide: true });
    try { c.unref(); } catch (e) {}
    return true;
}
function notify(title, msg) {
    if (!IS_WIN) return null;
    const c = spawn('powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
         path.join(LIB_DIR, 'win-notify.ps1'), '-TitleB64', b64(title || ''), '-MsgB64', b64(msg || '')],
        { detached: true, stdio: 'ignore', windowsHide: true });
    try { c.unref(); } catch (e) {}
    return true;
}
function lockScreen() {
    if (!IS_WIN) return null;
    try { startDetached('rundll32.exe', ['user32.dll,LockWorkStation']); return true; } catch (e) { return false; }
}
function beepSound() {
    if (!IS_WIN) return null;
    try { startDetached('powershell.exe', ['-NoProfile', '-Command', '[console]::beep(880,300)']); return true; } catch (e) { return false; }
}
function openUrl(url) {
    if (!IS_WIN) return null;
    try { startDetached('cmd.exe', ['/c', 'start', '', String(url)]); return true; } catch (e) { return false; }
}
function playWav(file) {
    if (!IS_WIN) return null;
    try {
        startDetached('powershell.exe', ['-NoProfile', '-Command',
            "(New-Object System.Media.SoundPlayer '" + String(file).replace(/'/g, "''") + "').PlaySync();"]);
        return true;
    } catch (e) { return false; }
}

// ══════════════════════════════════════════════════════════════
// 7. Chrome / Emacs / Python / BLE
// ══════════════════════════════════════════════════════════════
let _chromeCache = null;
function chromeBin() {
    if (!IS_WIN) return '/usr/bin/google-chrome';
    if (_chromeCache) return _chromeCache;
    const cands = [
        process.env.ProgramFiles + '\\Google\\Chrome\\Application\\chrome.exe',
        process.env['ProgramFiles(x86)'] + '\\Google\\Chrome\\Application\\chrome.exe',
        process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe',
        process.env.ProgramFiles + '\\Microsoft\\Edge\\Application\\msedge.exe',           // Edge 兜底 (Chromium, 支持 CDP)
        process.env['ProgramFiles(x86)'] + '\\Microsoft\\Edge\\Application\\msedge.exe',
    ];
    for (const c of cands) { try { if (c && fs.existsSync(c)) { _chromeCache = c; return c; } } catch (e) {} }
    _chromeCache = 'chrome.exe';   // 交给 PATH
    return _chromeCache;
}
function chromeUserDir() {
    if (!IS_WIN) return path.join(homeDir(), '.cube-chrome');
    return path.join(homeDir(), '.cube-chrome');
}
function emacsServerCandidates() {
    const cands = [];
    if (IS_WIN) {
        try { cands.push(path.join(process.env.TEMP || os.tmpdir(), 'emacs', 'server')); } catch (e) {}
        try { cands.push(path.join(homeDir(), '.emacs.d', 'server', 'server')); } catch (e) {}
        try { cands.push(path.join(process.env.APPDATA || '', '.emacs.d', 'server', 'server')); } catch (e) {}
    } else {
        try { cands.push(path.join(process.env.XDG_RUNTIME_DIR || ('/run/user/' + (process.getuid ? process.getuid() : 1000)), 'emacs', 'server')); } catch (e) {}
        cands.push('/tmp/emacs' + (process.getuid ? process.getuid() : 1000) + '/server');
        cands.push('/tmp/emacs0/server');
    }
    for (const p of cands) { try { if (fs.existsSync(p)) return p; } catch (e) {} }
    return null;
}
function pythonBin() {
    if (!IS_WIN) return 'python3';
    return process.env.GAN_PYTHON || 'python';
}
/** 启动 gan-ble.py (供 /ble-start) */
function startGanBle(mac, logFile) {
    const script = path.join(path.dirname(LIB_DIR), 'gan-ble.py');
    const log = logFile || tmpFile('gan-ble.log');
    let out;
    try { out = fs.openSync(log, 'a'); } catch (e) { out = 'ignore'; }
    const c = spawn(pythonBin(), ['-u', script, String(mac).toUpperCase()], {
        detached: true, stdio: ['ignore', out, out], windowsHide: true,
        cwd: path.dirname(LIB_DIR),
    });
    try { c.unref(); } catch (e) {}
    try { if (out !== 'ignore') fs.closeSync(out); } catch (e) {}
    return c;
}

// 启动即预热 gan-ble.py 探测缓存 (首个 /status 就能报对状态)
if (IS_WIN) { try { procRunning('gan-ble.py'); } catch (e) {} }

module.exports = {
    IS_WIN, homeDir, tmpFile,
    ps, psAsync, psFile, b64,
    bridgeStart, bridgeStats, bridgeAlive, sendKeys, typeText, activateWindowFast,
    mouseMove, mouseMoveAbs, mouseClick, mouseWheel,
    procRunning, killAll, startDetached,
    scriptExt, scriptPath, runScript, runScriptSync, listScriptNames,
    listWindows, listWindowsByPid, activateWindow, activeWindowTitle,
    WIN_KIND_PROCS, activateWindowByKind,
    takeScreenshot, windowThumb,
    speak, notify, lockScreen, beepSound, openUrl, playWav,
    chromeBin, chromeUserDir, emacsServerCandidates, pythonBin, startGanBle,
};
