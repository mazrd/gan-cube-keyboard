// GAN cube keyboard — Electron 系统级悬浮窗
// 透明 / 无边框 / 置顶 / 不占任务栏; 加载 binder.html?ov=1 (只显示 3D 魔方)
// 控制口 127.0.0.1:8767 与旧 pywebview 版完全兼容:
//   GET  /state /ping /fixbg
//   POST /show /hide /toggle /reload /quit /drag /dragend
// WS ws://127.0.0.1:8765/ws: nav ev='toggle-overlay' → 显隐; ev='overlay-settings' → 尺寸/透明度
const { app, BrowserWindow, screen } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SETTINGS_FILE = path.join(ROOT, 'overlay-settings.json');
const POS_FILE = path.join(ROOT, 'overlay-position.json');
const PAGE = 'http://127.0.0.1:8765/binder.html?ov=1';
const CTRL_PORT = Number(process.env.GAN_OVERLAY_PORT || 8767);

const state = { visible: false, size: 0.34, opacity: 0.88, pos: null };
let win = null;
let dragState = null;

// ═══════════════════════════════════════════════════════════════════════════
// 🩺 渲染进程看门狗 (2026-12-24 第五十五轮)
//   浮窗"卡住"= 渲染进程主线程被卡住/崩溃/WebGL 挂掉 → 画面不再更新且拖拽点不动。
//   页面里的 selfheal 自己也跑在同一个主线程里 → 真卡死时它也跑不了。
//   所以这里在【主进程】独立看门狗:
//     · 每 5s executeJavaScript 探页面心跳 (window.__cubeHb, 页面每秒刷新)
//     · 4s 超时 / 心跳时间戳 >15s 没动 / webContents 'unresponsive' 事件 → 连续 2 次 → 自动 reload
//     · render-process-gone → 自动重新 loadURL;  GPU 进程挂 → 重载页面
//     · JS 堆 >600MB → 预防性 reload
//   诊断: GET http://127.0.0.1:8767/diag
// ═══════════════════════════════════════════════════════════════════════════
const HB_INTERVAL_MS = 5000, HB_TIMEOUT_MS = 4000;
let hbMiss = 0, hbLastOk = 0, hbReloadCount = 0, hbLastReload = 0, hbInFlight = false;

function pageHeartbeat() {
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents;
  if (wc.isLoading() || hbInFlight) return;       // 正在加载 → 下一轮再探
  hbInFlight = true;
  let timer = null;
  const probe = wc.executeJavaScript(
    "(function(){var m=(window.performance&&window.performance.memory)?Math.round(window.performance.memory.usedJSHeapSize/1048576):-1;return {hb:(window.__cubeHb||0),heap:m};})()", true
  );
  Promise.race([
    probe,
    new Promise(function (_, rej) { timer = setTimeout(function () { rej(new Error('timeout ' + HB_TIMEOUT_MS + 'ms')); }, HB_TIMEOUT_MS); })
  ]).then(function (r) {
    clearTimeout(timer); hbInFlight = false;
    const now = Date.now();
    const age = (r && r.hb) ? (now - r.hb) : 999999;
    if (age > 15000) {                            // 时间戳 15s 没更新 → 主线程卡住
      hbMiss++;
      console.log('[WATCHDOG] heartbeat stale age=' + age + 'ms miss=' + hbMiss + ' heap=' + (r && r.heap) + 'MB');
      if (hbMiss >= 2) reloadRenderer('heartbeat stale');
      return;
    }
    hbMiss = 0; hbLastOk = now;
    if (r && r.heap > 600) { console.log('[WATCHDOG] JS heap ' + r.heap + 'MB → 预防性 reload'); reloadRenderer('heap high'); }
  }, function (e) {
    clearTimeout(timer); hbInFlight = false;
    hbMiss++;
    console.log('[WATCHDOG] heartbeat failed: ' + (e && e.message) + ' (miss ' + hbMiss + ')');
    if (hbMiss >= 2) reloadRenderer('heartbeat timeout');
  });
}

function reloadRenderer(reason) {
  if (!win || win.isDestroyed()) return;
  const now = Date.now();
  if (now - hbLastReload < 12000) return;         // 去抖: 多来源触发只 reload 一次
  hbLastReload = now; hbReloadCount++; hbMiss = 0; hbInFlight = false;
  console.log('[WATCHDOG] ⟳ reload renderer ← ' + reason + ' (#' + hbReloadCount + ')');
  // 先强杀卡死的渲染进程 (对面可能是个死循环/死锁的 main thread), 再重新加载页面
  try { win.webContents.forcefullyCrashRenderer(); } catch (e) { console.log('[WATCHDOG] crash err ' + e.message); }
  setTimeout(function () {
    try { if (win && !win.isDestroyed()) win.loadURL(PAGE); } catch (e) { console.log('[WATCHDOG] loadURL err ' + e.message); }
  }, 250);
}

function readSettings() {
  let s = { size: 0.34, opacity: 0.88 };
  try {
    const j = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    if (typeof j.size === 'number' && isFinite(j.size)) s.size = Math.min(1.5, Math.max(0.1, j.size));
    if (typeof j.opacity === 'number' && isFinite(j.opacity)) s.opacity = Math.min(1, Math.max(0.1, j.opacity));
  } catch (e) {}
  return s;
}
function readPos() {
  try {
    const j = JSON.parse(fs.readFileSync(POS_FILE, 'utf8'));
    if (typeof j.x === 'number' && typeof j.y === 'number') return [Math.round(j.x), Math.round(j.y)];
  } catch (e) {}
  return null;
}
function savePos() {
  try {
    if (!win) return;
    const b = win.getBounds();
    state.pos = [b.x, b.y];
    fs.writeFileSync(POS_FILE, JSON.stringify({ x: b.x, y: b.y }), 'utf8');
  } catch (e) {}
}
function clearPos() {
  state.pos = null;
  try { fs.unlinkSync(POS_FILE); } catch (e) {}
}
let ovCrop = null;   // 🪟 浮窗模式: 页面按 3D 魔方实际剪影报上来的窗口尺寸 {w,h} (POST /ov-crop) → 透明边界贴合魔方
let ovView = null;   // 🪟 视图中心 (屏幕坐标): 画布容器中心 = 魔方投影中心; 裁剪窗口绕它按 dx/dy 偏移
function baseWinSize() {
  return [Math.max(60, Math.round(760 * state.size)), Math.max(60, Math.round(780 * state.size))];
}
function winSize() {
  if (ovCrop && ovCrop.w > 0 && ovCrop.h > 0) return [ovCrop.w, ovCrop.h];
  return baseWinSize();
}
function centeredBounds() {
  const [w, h] = winSize();
  const wa = screen.getPrimaryDisplay().workArea;
  return { width: w, height: h, x: Math.round(wa.x + (wa.width - w) / 2), y: Math.round(wa.y + (wa.height - h) / 2) };
}
function applyBounds() {
  if (!win) return;
  const b = centeredBounds();
  if (state.pos) { win.setBounds({ x: state.pos[0], y: state.pos[1], width: b.width, height: b.height }); }
  else win.setBounds(b);
}
function applyOpacity() {
  if (!win) return;
  try {
    win.webContents.executeJavaScript(
      "(function(){var e=document.getElementById('cube-panel');if(e)e.style.opacity='" + state.opacity + "';})()"
    ).catch(function () {});
  } catch (e) {}
}
// 🪟 浮窗模式: 把「画布基准尺寸」告诉页面 (ov-mode 下 zoom=1 + #cube-container 固定为 760×780*size 视觉像素;
//    窗口只是裁切 → 渲染一像素不变, 窗口收紧到魔方剪影)
function applyCanvasVars() {
  if (!win || win.isDestroyed()) return;
  try {
    const cw = Math.round(760 * state.size), ch = Math.round(780 * state.size);
    win.webContents.executeJavaScript(
      "(function(){try{var s=document.documentElement.style;s.setProperty('--ov-cw','" + cw + "px');s.setProperty('--ov-ch','" + ch + "px');var c2=document.getElementById('cube-container');if(c2)c2.style.transform='';}catch(e){}})()"
    ).catch(function () {});
  } catch (e) {}
}
function showOverlay() {
  if (!win) return;
  applyBounds();
  win.showInactive();
  state.visible = true;
  applyOpacity();
  // 🐛 根因 (Electron 45 bug, electron/electron#56379):
  //    focusable:false + backgroundThrottling:false 的窗口, 在 hide() → show()/showInactive() 之后,
  //    内部子窗口 Chrome_RenderWidgetHostHWND 保持 hidden → 鼠标按键 (mousedown / WM_LBUTTONDOWN) 不再送到
  //    页面、也不进 hookWindowMessage 回调; mousemove / mouseup 仍正常 → 表现 = "拖不动, 但悬停照常"。
  //    (isWindowMessageHooked 仍报 true; 重新 hook 无效; document.visibilityState 还是 visible)
  //    Workaround (issue 里给的): show 之后把窗口尺寸改 1px 再还原 → 子窗口重新可见 → 输入恢复。
  nudgeResizeForInput();
  console.log('[SHOW] showInactive() → visible=true (input nudge applied)');
}
// 🩹 触发 Chromium 重新校验输入区域: 宽 -1px 再还原 (尺寸/位置最终与原来一致; 见 electron#56379)
function nudgeResizeForInput() {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.getBounds();
    win.setBounds({ x: b.x, y: b.y, width: Math.max(1, b.width - 1), height: b.height });
    win.setBounds(b);
    console.log('[SHOW] input nudge: width ' + b.width + ' → ' + Math.max(1, b.width - 1) + ' → ' + b.width);
  } catch (e) {}
}
function hideOverlay() {
  if (!win) return;
  console.log('[HIDE] win.hide()');
  win.hide();
  state.visible = false;
}
function toggleOverlay() {
  if (state.visible) hideOverlay(); else showOverlay();
  return state.visible;
}
// 拖完窗口后: 由窗口中心反推视图中心 (窗口中心 = 视图中心 + dx,dy)
function syncOvView() {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.getBounds();
    ovView = { x: Math.round(b.x + b.width / 2 - (ovCrop ? ovCrop.dx : 0)), y: Math.round(b.y + b.height / 2 - (ovCrop ? ovCrop.dy : 0)) };
  } catch (e) {}
}
function applySettings(size, opacity) {
  let sizeChanged = false, changed = false;
  if (typeof size === 'number' && isFinite(size)) {
    const v = Math.min(1.5, Math.max(0.1, size));
    if (v !== state.size) { state.size = v; sizeChanged = true; changed = true; }
  }
  if (typeof opacity === 'number' && isFinite(opacity)) {
    const v = Math.min(1, Math.max(0.1, opacity));
    if (v !== state.opacity) { state.opacity = v; changed = true; }
  }
  if (sizeChanged) {
    clearPos();            // 改大小 → 回屏幕中央
    ovCrop = null;         // 基准尺寸变了 → 旧的剪影尺寸作废, 由页面重新上报
    ovView = null;
    if (win) win.setBounds(centeredBounds());
    applyCanvasVars();
  }
  if (changed && state.visible) applyOpacity();
}

// 🖱 左键拖拽: 轮询 global cursor (Electron screen.getCursorScreenPoint, DIP 坐标与 setPosition 一致)
function startDrag() {
  if (!win || dragState) return;
  const b = win.getBounds();
  const st = { p0: null, b: b, timer: null, guard: null, moved: false };
  console.log('dragstart b=' + JSON.stringify(b));
  st.timer = setInterval(function () {
    try {
      const p = screen.getCursorScreenPoint();
      // 📍 首次 tick 才记基准: hookWindowMessage 回调里 getCursorScreenPoint 读数滞后 ~20px,
      //    直接当 p0 会把「单击」误判成拖动(窗口被挪走)。按下后 8ms 鼠标静止, 读数才准。
      if (!st.p0) { st.p0 = p; return; }
      const nx = Math.round(st.b.x + (p.x - st.p0.x));
      const ny = Math.round(st.b.y + (p.y - st.p0.y));
      // 🖱 位移阈值: 按下后 <4px 视为单击(不挪窗口, 免得点击选块时窗口抖动)
      if (!st.moved) {
        if (Math.abs(p.x - st.p0.x) < 4 && Math.abs(p.y - st.p0.y) < 4) return;
        st.moved = true;
      }
      // ⚠ 不能用 setPosition: Windows 125% DPI 缩放下每次调用都会让窗口慢慢变大 (越拖越大)
      //    用 setBounds 显式给固定 width/height (原尺寸) → 不再增长
      // 🪟 浮窗模式窗口尺寸会被 /ov-crop 按剪影收紧 → 用拖动开始时的实际 bounds 尺寸, 不再用固定 winSize()
      const sz = [b.width, b.height];
      win.setBounds({ x: nx, y: ny, width: sz[0], height: sz[1] });
    } catch (e) {}
  }, 8);
  st.guard = setTimeout(function () { stopDrag(); }, 20000);
  dragState = st;
}
function stopDrag() {
  if (!dragState) return;
  clearInterval(dragState.timer);
  clearTimeout(dragState.guard);
  const moved = dragState.moved;
  dragState = null;
  console.log('dragend bounds=' + JSON.stringify(win.getBounds()));
  if (moved) { savePos(); syncOvView(); }   // 单击(未移动)不改保存位置
}

function sendJson(res, obj) {
  try {
    const data = Buffer.from(JSON.stringify(obj), 'utf8');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
    res.end(data);
  } catch (e) {}
}
function getHwnd() {
  try {
    const h = win.getNativeWindowHandle();
    return h.length >= 8 ? Number(h.readBigUInt64LE(0)) : h.readUInt32LE(0);
  } catch (e) { return null; }
}

const server = http.createServer(function (req, res) {
  const u = (req.url || '').split('?')[0];
  if (req.method === 'GET') {
    if (u === '/state') return sendJson(res, { ok: true, visible: state.visible, size: state.size, opacity: state.opacity, pos: state.pos, pid: process.pid, hwnd: getHwnd() });
    if (u === '/ping') return sendJson(res, { ok: true });
    if (u === '/fixbg') return sendJson(res, { ok: true, transparent: true });   // Electron 透明窗口无需修
    if (u === '/diag') {
      if (!win || win.isDestroyed()) return sendJson(res, { ok: false, err: 'no window' });
      const wc = win.webContents;
      const t0 = Date.now();
      Promise.race([
        wc.executeJavaScript("(function(){var m=(window.performance&&window.performance.memory)?Math.round(window.performance.memory.usedJSHeapSize/1048576):-1;return {hb:(window.__cubeHb||0),heap:m,ws:(window.__cubeWsState?window.__cubeWsState():-9),hidden:document.hidden,selfheal:!!window.__selfhealLoaded,navKeys:!!window.__navKeysBound};})()", true),
        new Promise(function (_, rej) { setTimeout(function () { rej(new Error('diag timeout')); }, 3000); })
      ]).then(function (r) {
        sendJson(res, { ok: true, latency: Date.now() - t0, page: r, hbMiss: hbMiss, hbLastOk: hbLastOk, reloadCount: hbReloadCount, lastReload: hbLastReload, visible: state.visible, isLoading: wc.isLoading(), crashed: wc.isCrashed(), url: wc.getURL(), pid: process.pid,
          hooks: (function () { try { return { down: win.isWindowMessageHooked(0x0201), up: win.isWindowMessageHooked(0x0202) }; } catch (e) { return null; } })(), dragState: !!dragState,
          winst: { isVisible: win.isVisible(), alwaysOnTop: win.isAlwaysOnTop(), minimized: win.isMinimized(), focused: win.isFocused(), bounds: win.getBounds() } });
      }, function (e) {
        sendJson(res, { ok: false, err: e.message, latency: Date.now() - t0, hbMiss: hbMiss, reloadCount: hbReloadCount, pid: process.pid });
      });
      return;
    }
  }
  if (req.method === 'POST') {
    if (u === '/ov-crop') {
      // 🪟 浮窗裁剪: 页面报来 3D 魔方的实际剪影尺寸 → 窗口以「当前中心」为准收紧 (中心不动)
      let body = '';
      req.on('data', function (c) { body += c; });
      req.on('end', function () {
        try {
          if (!win || win.isDestroyed()) return sendJson(res, { ok: false, err: 'no window' });
          const j = JSON.parse(body || '{}');
          const w = Math.round(+j.w || 0), h = Math.round(+j.h || 0);
          const dx = Math.round(+j.dx || 0), dy = Math.round(+j.dy || 0);
          if (!(w >= 80 && h >= 80 && w <= 1600 && h <= 1600)) return sendJson(res, { ok: false, err: 'bad size' });
          if (dragState) return sendJson(res, { ok: true, skipped: 'drag' });
          ovCrop = { w: w, h: h, dx: dx, dy: dy };
          const rb = win.getBounds();
          if (!ovView) ovView = { x: Math.round(rb.x + rb.width / 2), y: Math.round(rb.y + rb.height / 2) };
          const nx = Math.round(ovView.x + dx - w / 2), ny = Math.round(ovView.y + dy - h / 2);
          if (rb.x === nx && rb.y === ny && rb.width === w && rb.height === h) return sendJson(res, { ok: true, same: true });
          win.setBounds({ x: nx, y: ny, width: w, height: h });
          try { savePos(); } catch (e) {}
          console.log('[CROP] ' + rb.width + 'x' + rb.height + ' → ' + w + 'x' + h + ' @ ' + nx + ',' + ny);
          sendJson(res, { ok: true, w: w, h: h, x: nx, y: ny });
        } catch (e) { sendJson(res, { ok: false, err: e.message }); }
      });
      return;
    }
    if (u === '/eval') {
      // 🧪 诊断用: 在页面执行一段 JS 并回结果 (仅 127.0.0.1 控制口)
      if (!win || win.isDestroyed()) return sendJson(res, { ok: false, err: 'no window' });
      let body = '';
      req.on('data', function (c) { body += c; });
      req.on('end', function () {
        try {
          const js = JSON.parse(body || '{}').js || '';
          Promise.race([
            win.webContents.executeJavaScript(js, true),
            new Promise(function (_, rej) { setTimeout(function () { rej(new Error('eval timeout')); }, 4000); })
          ]).then(function (r) { sendJson(res, { ok: true, result: r }); }, function (e) { sendJson(res, { ok: false, err: e.message }); });
        } catch (e) { sendJson(res, { ok: false, err: e.message }); }
      });
      return;
    }
    if (u === '/show') { showOverlay(); return sendJson(res, { ok: true, visible: state.visible }); }
    if (u === '/hide') { hideOverlay(); return sendJson(res, { ok: true, visible: state.visible }); }
    if (u === '/toggle') { toggleOverlay(); return sendJson(res, { ok: true, visible: state.visible }); }
    if (u === '/reload') { try { win.loadURL(PAGE); } catch (e) {} return sendJson(res, { ok: true }); }
    if (u === '/quit') { sendJson(res, { ok: true }); setTimeout(function () { try { app.quit(); } catch (e) { process.exit(0); } }, 200); return; }
    if (u === '/drag') { startDrag(); return sendJson(res, { ok: true }); }
    if (u === '/dragend') { stopDrag(); return sendJson(res, { ok: true }); }
    if (u === '/debug-hang') {
      // 🧪 自测看门狗: 让渲染进程主线程死循环 15s, 看主进程心跳能否检测并自动 reload (端口只监听 127.0.0.1)
      try { win.webContents.executeJavaScript('(function(){var t=Date.now(); while(Date.now()-t<15000){}})()').catch(function () {}); } catch (e) {}
      return sendJson(res, { ok: true, tip: 'renderer busy 15s' });
    }
  }
  res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
  res.end('{}');
});
server.on('error', function (e) {
  if (e && e.code === 'EADDRINUSE') {
    console.log('overlay already running (port ' + CTRL_PORT + ' busy)');
    app.quit();
  } else console.log('control server error', e && e.message);
});

function startWS() {
  const connect = function () {
    try {
      const ws = new WebSocket('ws://127.0.0.1:8765/ws');
      ws.onmessage = function (ev) {
        try {
          const m = JSON.parse(ev.data);
          if (m && m.type === 'nav') {
            if (m.ev === 'toggle-overlay') toggleOverlay();
            else if (m.ev === 'overlay-settings') applySettings(m.size, m.opacity);
          }
        } catch (e) {}
      };
      ws.onclose = function () { setTimeout(connect, 3000); };
      ws.onerror = function () { try { ws.close(); } catch (e) {} };
    } catch (e) { setTimeout(connect, 3000); }
  };
  connect();
}

function installHooks() {
  if (!win || win.isDestroyed()) return;
  try {
    try { win.unhookWindowMessage(0x0201); } catch (e) {}
    try { win.unhookWindowMessage(0x0202); } catch (e) {}
    win.hookWindowMessage(0x0201, function () { startDrag(); });
    win.hookWindowMessage(0x0202, function () { stopDrag(); });
    console.log('overlay: 主进程鼠标钩子已挂 (0x0201/0x0202)');
  } catch (e) {
    console.log('overlay: hookWindowMessage 不可用 → 只靠页面 /drag 路径 (' + (e && e.message) + ')');
  }
}

function createWindow() {
  const s = readSettings();
  state.size = s.size; state.opacity = s.opacity;
  state.pos = readPos();
  const b = centeredBounds();
  if (state.pos) { b.x = state.pos[0]; b.y = state.pos[1]; }
  win = new BrowserWindow({
    width: b.width, height: b.height, x: b.x, y: b.y,
    frame: false, transparent: true, backgroundColor: '#00000000',
    alwaysOnTop: true, skipTaskbar: true, resizable: false, hasShadow: false,
    focusable: false, show: false, fullscreenable: false, maximizable: false, minimizable: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadURL(PAGE);
  // 页面重载后容器重新居中于窗口 (transform 丢失) → 视图中心回到窗口中心, 旧的 ovView 作废, 等页面重新上报
  win.webContents.on('did-finish-load', function () { ovView = null; applyCanvasVars(); applyOpacity(); });
  // 🩺 看门狗事件 (见文件上方说明)
  win.webContents.on('did-finish-load', function () { hbMiss = 0; console.log('[WATCHDOG] page loaded'); });
  win.webContents.on('did-fail-load', function (e, code, desc, url) { console.log('[WATCHDOG] did-fail-load ' + code + ' ' + desc + ' ' + url); });
  win.webContents.on('unresponsive', function () { console.log('[WATCHDOG] ⚠ webContents unresponsive event'); reloadRenderer('unresponsive event'); });
  win.webContents.on('responsive', function () { console.log('[WATCHDOG] ✓ webContents responsive'); hbMiss = 0; });
  win.webContents.on('render-process-gone', function (e, details) {
    console.log('[WATCHDOG] render-process-gone ' + JSON.stringify(details));
    hbMiss = 0;
    // 自然崩溃 (OOM/GPU等): 重新加载; 我们自己 reloadRenderer 触发的 250ms 内不再重复 load
    if (Date.now() - hbLastReload > 5000) {
      setTimeout(function () { try { if (win && !win.isDestroyed()) win.loadURL(PAGE); } catch (e2) {} }, 400);
    }
  });
  // 📝 渲染进程 console 警告/错误 也写进 gan-overlay.log (下次真卡住时能回溯原因)
  win.webContents.on('console-message', function (ev2, a, b) {
    try {
      var msg = '', lvl = '';
      if (a && typeof a === 'object') { msg = String(a.message || ''); lvl = String(a.level || ''); }
      else { lvl = (a === 2 ? 'warning' : a === 3 ? 'error' : String(a)); msg = String(b || ''); }
      if (lvl === 'warning' || lvl === 'error' || /^\[(SELFHEAL|WATCHDOG|PSBRIDGE)\]|webglcontextlost|^\[3D\]/.test(msg)) {
        console.log('[RENDERER ' + lvl + '] ' + msg.slice(0, 400));
      }
    } catch (e3) {}
  });
  setInterval(pageHeartbeat, HB_INTERVAL_MS);
  win.on('closed', function () { win = null; });
  // 屏蔽新开窗口/导航到别处
  win.webContents.setWindowOpenHandler(function () { return { action: 'deny' }; });

  // 🖱 根治拖拽失灵: 在【主进程】直接 hook Windows 鼠标消息 (WM_LBUTTONDOWN=0x0201 / WM_LBUTTONUP=0x0202)
  //    页面 JS 的 mousedown/fetch 路径仍保留(双保险, startDrag 有防重入), 但页面卡死时主进程仍能拖。
  //    (Windows 专用 API; 失败仅打日志不影响其它功能)
  installHooks();
}

app.whenReady().then(function () {
  server.listen(CTRL_PORT, '127.0.0.1', function () {
    console.log('electron overlay control on ' + CTRL_PORT + ' (pid ' + process.pid + ')');
    createWindow();
    startWS();
    // 如果启动时 settings.size 与初始一致, 初始隐藏 (show:false) → 等 /show 或手势
  });
});

app.on('window-all-closed', function () { app.quit(); });
app.on('before-quit', function () { try { if (dragState) stopDrag(); } catch (e) {} });
app.on('child-process-gone', function (e, details) {
  try { console.log('[WATCHDOG] child-process-gone ' + JSON.stringify(details)); } catch (e2) {}
  if (details && details.type === 'GPU') {
    // GPU 进程挂了 → 画面可能再也画不出来/白屏; 1s 后重载页面重建 WebGL 上下文
    setTimeout(function () { try { if (win && !win.isDestroyed()) win.loadURL(PAGE); } catch (e3) {} }, 1000);
  }
});
