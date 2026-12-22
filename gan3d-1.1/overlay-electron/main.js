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
function winSize() {
  return [Math.max(60, Math.round(760 * state.size)), Math.max(60, Math.round(780 * state.size))];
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
function showOverlay() {
  if (!win) return;
  applyBounds();
  win.showInactive();
  state.visible = true;
  applyOpacity();
}
function hideOverlay() {
  if (!win) return;
  win.hide();
  state.visible = false;
}
function toggleOverlay() {
  if (state.visible) hideOverlay(); else showOverlay();
  return state.visible;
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
    if (win) win.setBounds(centeredBounds());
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
      const sz = winSize();   // 固定用 settings 的 size 算出的尺寸 (避免 DIP 舍入累积: 380→382→…)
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
  if (moved) savePos();   // 单击(未移动)不改保存位置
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
  }
  if (req.method === 'POST') {
    if (u === '/show') { showOverlay(); return sendJson(res, { ok: true, visible: state.visible }); }
    if (u === '/hide') { hideOverlay(); return sendJson(res, { ok: true, visible: state.visible }); }
    if (u === '/toggle') { toggleOverlay(); return sendJson(res, { ok: true, visible: state.visible }); }
    if (u === '/reload') { try { win.loadURL(PAGE); } catch (e) {} return sendJson(res, { ok: true }); }
    if (u === '/quit') { sendJson(res, { ok: true }); setTimeout(function () { try { app.quit(); } catch (e) { process.exit(0); } }, 200); return; }
    if (u === '/drag') { startDrag(); return sendJson(res, { ok: true }); }
    if (u === '/dragend') { stopDrag(); return sendJson(res, { ok: true }); }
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
  win.webContents.on('did-finish-load', function () { applyOpacity(); });
  win.on('closed', function () { win = null; });
  // 屏蔽新开窗口/导航到别处
  win.webContents.setWindowOpenHandler(function () { return { action: 'deny' }; });

  // 🖱 根治拖拽失灵: 在【主进程】直接 hook Windows 鼠标消息 (WM_LBUTTONDOWN=0x0201 / WM_LBUTTONUP=0x0202)
  //    页面 JS 的 mousedown/fetch 路径仍保留(双保险, startDrag 有防重入), 但页面卡死时主进程仍能拖。
  //    (Windows 专用 API; 失败仅打日志不影响其它功能)
  try {
    win.hookWindowMessage(0x0201, function () { startDrag(); });
    win.hookWindowMessage(0x0202, function () { stopDrag(); });
    console.log('overlay: 主进程鼠标钩子已挂 (拖拽不再依赖页面 JS)');
  } catch (e) {
    console.log('overlay: hookWindowMessage 不可用 → 只靠页面 /drag 路径 (' + (e && e.message) + ')');
  }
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
