#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
魔方键盘 · 后台管理面板 (Python 标准库 + psutil 可选)
====================================================
用法:
    python admin_panel.py            # 默认 http://127.0.0.1:8766 , 自动打开浏览器
    python admin_panel.py --port 8766 --no-browser

能做什么:
  · 看: node server.js 服务在线/PID/运行时长/模式/槽位/导航; BLE 桥 (gan-ble.py) 状态, 魔方是否连接
  · 做: 启动 / 停止 / 重启 服务 与 BLE 桥; 模拟手势 UU'+2 → 显示/隐藏 DSH 浮窗
  · 看日志: server 日志 / BLE 日志 / BLE 错误日志 (实时 tail)
  · 改配置: 直接查看/编辑 config.json (保存前校验 JSON, 自动备份 .bak)

只监听 127.0.0.1. 不依赖 Flask, 只用 Python 自带模块; psutil 用于查进程 (没有也能看 HTTP 状态)。
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from urllib.request import Request, urlopen
from urllib.error import URLError

HERE = Path(__file__).resolve().parent
CUBE = 'http://127.0.0.1:8765'
TEMP = Path(tempfile.gettempdir())
SERVER_LOG = TEMP / 'gan3d-server.log'
BLE_LOG = TEMP / 'gan-ble.log'
BLE_ERR = TEMP / 'gan-ble.err.log'
CONFIG = HERE / 'config.json'
IS_WIN = os.name == 'nt'

try:
    import psutil
except Exception:            # 没装 psutil 也能跑 (只是看不到 PID / 不能启停进程)
    psutil = None


# ───────────────────────── HTTP helpers ─────────────────────────
def api_json(path, data=None, timeout=2.0):
    """GET/POST to the cube server (127.0.0.1:8765). Returns dict or None."""
    url = CUBE + path
    try:
        if data is not None:
            req = Request(url, data=json.dumps(data).encode('utf-8'),
                          headers={'Content-Type': 'application/json'}, method='POST')
        else:
            req = Request(url, method='GET')
        with urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode('utf-8', 'replace'))
    except Exception:
        return None


def tail_text(path, lines=200):
    try:
        raw = Path(path).read_bytes()
    except Exception:
        return ''
    txt = raw.decode('utf-8', 'replace').replace('\r\n', '\n').replace('\r', '\n')
    out = txt.split('\n')
    if len(out) > lines:
        out = out[-lines:]
    return '\n'.join(out)


# ───────────────────────── process helpers ─────────────────────────
def find_procs(kind):
    """kind='server' → node server.js (cwd=HERE); kind='ble' → gan-ble.py
    ⚡ 只对 node / python 进程取 cmdline (全量 process_iter(['cmdline']) 在 Windows 上要 ~2s/次, 太慢)"""
    out = []
    if not psutil:
        return out
    here = str(HERE).lower()
    try:
        it = psutil.process_iter(['pid', 'name', 'create_time'])
    except Exception:
        return out
    for p in it:
        try:
            nm = (p.info.get('name') or '').lower()
            if kind == 'server':
                if nm not in ('node.exe', 'node'):
                    continue
            elif kind == 'overlay':
                if not (nm.startswith('python') or nm.startswith('electron')):
                    continue
            else:
                if not nm.startswith('python'):
                    continue
            try:
                cl = p.cmdline()
            except Exception:
                continue
            joined = ' '.join(cl)
            hit = False
            if kind == 'server':
                hit = any(c.lower().endswith('server.js') for c in cl)
                if hit:
                    try:
                        if str(p.cwd()).lower() != here:
                            hit = False
                    except Exception:
                        hit = here in joined.lower() or len(cl) <= 2
            elif kind == 'overlay':
                hit = any(c.lower().endswith('overlay_window.py') for c in cl) or ('overlay-electron' in joined.lower())
            else:
                _base = 'gan-ble.py' if kind == 'ble' else ''
                hit = any(c.lower().endswith(_base) for c in cl) if _base else False
            if not hit:
                continue
            try:
                up = int(time.time() - p.create_time())
            except Exception:
                up = None
            try:
                mem = round(p.memory_info().rss / 1048576, 1)
            except Exception:
                mem = None
            out.append({'pid': p.pid, 'uptime': up, 'memMB': mem, 'cmdline': joined[:300]})
        except Exception:
            continue
    return out


def _spawn(cmd, log_path, err_path=None, env=None):
    """Start a detached background process (Windows: hidden window)."""
    out = open(log_path, 'ab', buffering=0)
    err = open(err_path, 'ab', buffering=0) if err_path else None
    kwargs = dict(cwd=str(HERE), stdin=subprocess.DEVNULL, stdout=out,
                  stderr=(err if err else subprocess.STDOUT), close_fds=True)
    if env is not None:
        kwargs['env'] = env
    if IS_WIN:
        kwargs['creationflags'] = 0x00000008 | 0x00000200 | 0x08000000  # DETACHED | NEW_GROUP | NO_WINDOW
    else:
        kwargs['start_new_session'] = True
    p = subprocess.Popen(cmd, **kwargs)
    return p


def _node_exe():
    exe = shutil.which('node')
    if exe:
        return exe
    for c in (r'C:\Program Files\nodejs\node.exe', r'C:\Program Files (x86)\nodejs\node.exe'):
        if os.path.exists(c):
            return c
    return 'node'


def _kill_procs(kind):
    killed = []
    for pr in find_procs(kind):
        try:
            p = psutil.Process(pr['pid'])
            p.terminate()
            try:
                p.wait(timeout=3)
            except Exception:
                p.kill()
            killed.append(pr['pid'])
        except Exception:
            pass
    return killed


def _wait_gone(kind, secs=3.0):
    t0 = time.time()
    while time.time() - t0 < secs:
        if not find_procs(kind):
            return True
        time.sleep(0.15)
    return False


# ───────────────────────── actions ─────────────────────────
def start_server():
    if api_json('/status', timeout=1.0):
        return {'ok': True, 'message': '服务已在运行', 'already': True}
    exe = _node_exe()
    try:
        p = _spawn([exe, 'server.js'], SERVER_LOG)
        return {'ok': True, 'message': '已启动 server.js (PID %d)' % p.pid, 'pid': p.pid}
    except Exception as e:
        return {'ok': False, 'message': '启动失败: %s' % e}


def stop_server():
    killed = _kill_procs('server')
    if not killed:
        # 可能的其它启动方式: 仍按 HTTP 不可达算停止
        if not api_json('/status', timeout=1.0):
            return {'ok': True, 'message': '服务本来就未运行'}
        return {'ok': False, 'message': '找不到 server.js 进程 (psutil 不可用?)'}
    return {'ok': True, 'message': '已停止 server (PID %s)' % ', '.join(map(str, killed))}


def _ble_mac():
    try:
        c = json.loads(CONFIG.read_text(encoding='utf-8'))
        return c.get('mac') or c.get('defaultMac') or ''
    except Exception:
        return ''


def start_ble():
    if find_procs('ble'):
        return {'ok': True, 'message': 'BLE 桥已在运行', 'already': True}
    mac = _ble_mac()
    cmd = [sys.executable, '-u', str(HERE / 'gan-ble.py')]
    if mac:
        cmd.append(mac)
    try:
        p = _spawn(cmd, BLE_LOG, BLE_ERR)
        return {'ok': True, 'message': '已启动 gan-ble.py (PID %d, MAC %s)' % (p.pid, mac or '—'), 'pid': p.pid}
    except Exception as e:
        return {'ok': False, 'message': '启动 BLE 失败: %s' % e}


def stop_ble():
    killed = _kill_procs('ble')
    if not killed:
        return {'ok': True, 'message': 'BLE 桥未运行'}
    return {'ok': True, 'message': '已停止 BLE 桥 (PID %s)' % ', '.join(map(str, killed))}


OVERLAY_CTRL = 'http://127.0.0.1:8767'


def overlay_ctrl(path='/state', data=None, timeout=1.5):
    """系统悬浮窗 overlay_window.py 的本地控制口 (8767)"""
    try:
        if data is not None:
            req = Request(OVERLAY_CTRL + path, data=json.dumps(data).encode('utf-8'),
                          headers={'Content-Type': 'application/json'}, method='POST')
        else:
            req = Request(OVERLAY_CTRL + path, method='GET')
        with urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode('utf-8', 'replace'))
    except Exception:
        return None


def start_overlay_window():
    """启动系统级悬浮窗 overlay_window.py (pywebview + WebView2: 无边框透明置顶, 屏幕中央)"""
    if overlay_ctrl('/state', timeout=1.2):
        return {'ok': True, 'message': '系统悬浮窗已在运行', 'already': True}
    if find_procs('overlay'):
        return {'ok': True, 'message': '系统悬浮窗进程已在 (启动中)'}
    try:
        elec = HERE / 'overlay-electron' / 'node_modules' / 'electron' / 'dist' / 'electron.exe'
        if elec.exists():
            # ⚡ Electron 版 (透明窗口稳定): electron.exe overlay-electron
            env = dict(os.environ)
            env.pop('ELECTRON_RUN_AS_NODE', None)   # 否则会以 node 模式运行 → app undefined
            p = _spawn([str(elec), str(HERE / 'overlay-electron')],
                       Path(tempfile.gettempdir()) / 'gan-overlay.log', env=env)
            return {'ok': True, 'message': '已启动系统悬浮窗 (Electron, PID %d)' % p.pid, 'pid': p.pid}
        # 兜底: 旧 pywebview 版
        p = _spawn([sys.executable, '-u', str(HERE / 'overlay_window.py')],
                   Path(tempfile.gettempdir()) / 'gan-overlay.log')
        return {'ok': True, 'message': '已启动系统悬浮窗 (pywebview, PID %d)' % p.pid, 'pid': p.pid}
    except Exception as e:
        return {'ok': False, 'message': '启动系统悬浮窗失败: %s' % e}


def stop_overlay_window():
    try:
        overlay_ctrl('/quit', data={}, timeout=1.0)
    except Exception:
        pass
    time.sleep(0.3)
    killed = _kill_procs('overlay')
    return {'ok': True, 'message': '已停止系统悬浮窗' + ((' (PID %s)' % ', '.join(map(str, killed))) if killed else '')}


def gesture_overlay():
    """模拟手势 R'R+8 (R' R D' D') → 服务端广播 toggle-overlay → DSH 浮窗显示/隐藏"""
    if not api_json('/status', timeout=1.0):
        return {'ok': False, 'message': '服务未运行, 无法发手势'}
    seq = ["R'", 'R', "D'", "D'"]
    evs = []
    time.sleep(0.45)      # 和弦检测要求起步前停顿 >350ms
    for mv in seq:
        r = api_json('/nav-move', {'move': mv}, timeout=3.0)
        evs.append((r or {}).get('event'))
        time.sleep(0.12)
    ok = bool(evs) and evs[-1] == 'toggle-overlay'
    return {'ok': ok, 'message': ('已发送手势 R\'R+8 → 浮窗切换' if ok else '手势事件: %s' % evs), 'events': evs}


def do_action(name):
    if name == 'server-start':
        return start_server()
    if name == 'server-stop':
        return stop_server()
    if name == 'server-restart':
        stop_server()
        _wait_gone('server', 3.0)
        time.sleep(0.3)
        return start_server()
    if name == 'ble-start':
        return start_ble()
    if name == 'ble-stop':
        return stop_ble()
    if name == 'ble-restart':
        stop_ble()
        _wait_gone('ble', 2.0)
        time.sleep(0.2)
        return start_ble()
    if name == 'overlay-toggle':
        return gesture_overlay()
    if name == 'overlaywin-start':
        return start_overlay_window()
    if name == 'overlaywin-stop':
        return stop_overlay_window()
    if name == 'overlaywin-toggle':
        j = overlay_ctrl('/toggle', data={}, timeout=1.5)
        if j and j.get('ok'):
            return {'ok': True, 'message': '系统悬浮窗: ' + ('显示' if j.get('visible') else '隐藏')}
        return {'ok': False, 'message': '系统悬浮窗未运行'}
    return {'ok': False, 'message': '未知操作: %s' % name}


# ───────────────────────── state ─────────────────────────
def build_state():
    st = api_json('/status', timeout=1.5)
    ble_status = api_json('/ble-status', timeout=1.5)
    mem = api_json('/api/info/mem', timeout=1.5)
    srv = find_procs('server')
    blep = find_procs('ble')
    out = {'ts': time.time(), 'server': {'online': bool(st and st.get('ok')), 'procs': srv},
           'bleProcs': blep, 'ble': ble_status, 'mem': (mem or {}).get('answer') if mem else None,
           'overlay': api_json('/api/overlay/settings', timeout=1.5),
           'overlayWin': overlay_ctrl('/state'), 'overlayWinProcs': find_procs('overlay')}
    if st:
        cn = st.get('cubeNav') or {}
        out['status'] = {
            'uiMode': st.get('uiMode'), 'activeSlot': st.get('activeSlot'),
            'depth': cn.get('depth'), 'crumb': cn.get('crumb') or cn.get('nodeLabel') or '',
            'selected': cn.get('selected'), 'face': cn.get('face'),
            'ble': st.get('ble') or {},
        }
    return out


# ───────────────────────── HTTP server ─────────────────────────
class Handler(BaseHTTPRequestHandler):
    server_version = 'GanCubeAdmin/1.0'

    def log_message(self, fmt, *args):   # quiet
        pass

    def _send(self, code, body, ctype='application/json; charset=utf-8'):
        if isinstance(body, str):
            body = body.encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:
            pass

    def _json(self, obj, code=200):
        self._send(code, json.dumps(obj, ensure_ascii=False))

    def do_GET(self):
        u = urlparse(self.path)
        if u.path in ('/', '/index.html'):
            return self._send(200, HTML, 'text/html; charset=utf-8')
        if u.path == '/api/state':
            try:
                return self._json(build_state())
            except Exception as e:
                return self._json({'error': str(e)}, 500)
        if u.path == '/api/logs':
            q = parse_qs(u.query)
            name = (q.get('name') or ['server'])[0]
            try:
                n = max(10, min(2000, int((q.get('lines') or ['200'])[0])))
            except Exception:
                n = 200
            p = {'server': SERVER_LOG, 'ble': BLE_LOG, 'blerr': BLE_ERR}.get(name, SERVER_LOG)
            return self._json({'ok': True, 'name': name, 'path': str(p),
                               'text': tail_text(p, n), 'size': p.stat().st_size if p.exists() else 0})
        if u.path == '/api/config':
            try:
                return self._json({'ok': True, 'text': CONFIG.read_text(encoding='utf-8')})
            except Exception as e:
                return self._json({'ok': False, 'error': str(e)})
        if u.path == '/api/overlay/settings':
            j = api_json('/api/overlay/settings', timeout=1.5)
            return self._json(j if j else {'ok': False, 'error': 'server offline'})
        if u.path == '/api/whoami':
            return self._json({'ok': True, 'here': str(HERE), 'psutil': bool(psutil),
                               'python': sys.version.split()[0], 'pid': os.getpid()})
        return self._json({'ok': False, 'error': 'not found'}, 404)

    def do_POST(self):
        u = urlparse(self.path)
        try:
            ln = int(self.headers.get('Content-Length') or 0)
            raw = self.rfile.read(ln) if ln else b''
            body = json.loads(raw.decode('utf-8') or '{}') if raw else {}
        except Exception:
            body = {}
        if u.path == '/api/action':
            name = body.get('action') or ''
            try:
                return self._json(do_action(name))
            except Exception as e:
                return self._json({'ok': False, 'message': str(e)})
        if u.path == '/api/overlay/settings':
            j = api_json('/api/overlay/settings', data=body, timeout=2.0)
            return self._json(j if j else {'ok': False, 'error': 'server offline'})
        if u.path == '/api/config':
            text = body.get('text')
            if not isinstance(text, str):
                return self._json({'ok': False, 'error': '需要 text'})
            try:
                json.loads(text)             # 先校验
            except Exception as e:
                return self._json({'ok': False, 'error': 'JSON 解析失败: %s' % e})
            try:
                if CONFIG.exists():
                    bak = CONFIG.with_name(CONFIG.name + '.bak-' + str(int(time.time())))
                    shutil.copyfile(CONFIG, bak)
                CONFIG.write_text(text, encoding='utf-8')
                return self._json({'ok': True, 'message': 'config.json 已保存 (已备份旧文件)'})
            except Exception as e:
                return self._json({'ok': False, 'error': str(e)})
        return self._json({'ok': False, 'error': 'not found'}, 404)


HTML = r'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>🧊 魔方键盘 · 后台管理</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0d1117;color:#d7e0ee;font:14px/1.5 "Segoe UI","Microsoft YaHei",system-ui,sans-serif}
header{display:flex;align-items:center;gap:14px;padding:14px 22px;border-bottom:1px solid #1e2a3a;background:#111827;position:sticky;top:0;z-index:5}
header h1{font-size:18px;margin:0;font-weight:600}
#hdr{margin-left:auto;display:flex;align-items:center;gap:10px;font-size:12px;color:#7f8ea3}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;padding:16px 22px 40px;max-width:1500px;margin:0 auto}
.card{background:#131a26;border:1px solid #223047;border-radius:12px;padding:14px 16px}
.card h2{font-size:14px;margin:0 0 10px;color:#9fb3cc;font-weight:600;letter-spacing:.3px}
.kv{display:flex;justify-content:space-between;gap:10px;padding:3px 0;border-bottom:1px dashed #1d2a3c;font-size:13px}
.kv span{color:#7f8ea3}.kv b{font-weight:500;text-align:right;word-break:break-all}
.badge{display:inline-flex;align-items:center;gap:5px;padding:1px 8px;border-radius:999px;font-size:12px;border:1px solid #2a3a52}
.badge.ok{color:#7ff0b5;border-color:#1f6b45;background:#0f2a1e}
.badge.bad{color:#ff9a9a;border-color:#6b2626;background:#2a1010}
.badge.mid{color:#f0d27f;border-color:#6b5a1f;background:#2a2410}
.btns{display:flex;flex-wrap:wrap;gap:7px;margin-top:10px}
button{background:#1b2a40;color:#cfe0f5;border:1px solid #2c4464;border-radius:7px;padding:5px 11px;font-size:13px;cursor:pointer}
button:hover{background:#243a58}
button.danger{color:#ffb3b3;border-color:#5d2b2b}
button.primary{color:#9fe8c8;border-color:#2b6b52}
#logbox{background:#0a0f17;border:1px solid #1c2838;border-radius:8px;padding:10px;height:260px;overflow:auto;white-space:pre-wrap;word-break:break-all;font:12px/1.45 Consolas,"Cascadia Mono",monospace;color:#a9bdd4;margin-top:8px}
#config{width:100%;height:280px;background:#0a0f17;color:#b7c9dd;border:1px solid #1c2838;border-radius:8px;padding:8px;font:12px/1.45 Consolas,monospace;margin-top:8px}
.tabs{display:flex;gap:6px;align-items:center}
.tabs button.on{background:#2a4a6e;border-color:#3f6fa0;color:#fff}
.mini{font-size:12px;color:#7f8ea3}
#toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);background:#1e2f45;border:1px solid #36557a;color:#dcecff;padding:8px 16px;border-radius:9px;opacity:0;transition:opacity .25s;pointer-events:none;z-index:20;font-size:13px}
#toast.on{opacity:1}
#memline{font:12px/1.5 Consolas,monospace;color:#9fb3cc;white-space:pre-wrap;word-break:break-all}
</style></head><body>
<header>
  <h1>🧊 魔方键盘 · 后台管理</h1>
  <div id="hdr">
    <span id="badge-srv" class="badge mid">连接中…</span>
    <span id="badge-ble" class="badge mid">BLE …</span>
    <span id="upd" class="mini"></span>
  </div>
</header>
<main>
  <section class="card" style="grid-column:1/-1">
    <h2>🧊 3D 魔方网页（同步 · 带按钮面板）
      <span class="mini">设置参数 / 绑定 / 编辑用这里 · 平时看屏幕中央浮窗（只 3D，无边框）</span>
      <a href="http://127.0.0.1:8765/binder.html" target="_blank" style="float:right;color:#7fd0ff;font-size:12px;text-decoration:none">↗ 新窗口打开完整网页</a>
    </h2>
    <iframe id="cubeWeb" src="http://127.0.0.1:8765/binder.html" style="width:100%;height:780px;border:1px solid #223047;border-radius:10px;background:#14142a"></iframe>
  </section>

  <section class="card">
    <h2>① 服务 · node server.js <span class="mini">:8765</span></h2>
    <div class="kv"><span>状态</span><b id="v-srv">—</b></div>
    <div class="kv"><span>PID / 内存</span><b id="v-srvpid">—</b></div>
    <div class="kv"><span>运行时长</span><b id="v-srvup">—</b></div>
    <div class="kv"><span>模式 / 槽位</span><b id="v-mode">—</b></div>
    <div class="kv"><span>当前导航</span><b id="v-nav">—</b></div>
    <div class="btns">
      <button class="primary" onclick="act('server-start')">▶ 启动</button>
      <button onclick="act('server-restart')">⟳ 重启</button>
      <button class="danger" onclick="act('server-stop')">■ 停止</button>
    </div>
  </section>

  <section class="card">
    <h2>② 蓝牙桥 · gan-ble.py <span class="mini">GAN12 UI</span></h2>
    <div class="kv"><span>魔方连接</span><b id="v-ble">—</b></div>
    <div class="kv"><span>设备 / MAC</span><b id="v-blemac">—</b></div>
    <div class="kv"><span>PID / 内存</span><b id="v-blepid">—</b></div>
    <div class="kv"><span>运行时长</span><b id="v-bleup">—</b></div>
    <div class="btns">
      <button class="primary" onclick="act('ble-start')">▶ 启动</button>
      <button onclick="act('ble-restart')">⟳ 重启</button>
      <button class="danger" onclick="act('ble-stop')">■ 停止</button>
    </div>
  </section>

  <section class="card">
    <h2>③ 快捷操作</h2>
    <div class="mini" style="margin-bottom:8px">浮窗显示/隐藏 = 手势 <b style="color:#cfe0f5">R'R+8</b>（R'、R、D'、D'）—— 这里发 4 个 /nav-move 模拟（BLE 连上后直接转魔方即可）。<br>屏幕中央的浮窗 = <b>透明背景只显示 3D 魔方</b>（无边框、无黑框、无按钮）；要设置参数 → 看上面内嵌的「3D 魔方网页」（带按钮面板，状态与浮窗同步）。</div>
    <div class="btns">
      <button class="primary" onclick="act('overlay-toggle')">🪟 显示 / 隐藏浮窗</button>
      <button onclick="location.reload()">↻ 刷新面板</button>
    </div>
    <div id="memline" style="margin-top:10px">—</div>
  </section>

  <section class="card">
    <h2>🎚 浮窗外观 <span class="mini">实时生效 · 存 overlay-settings.json</span></h2>
    <div class="kv"><span>大小</span><b><span id="ov-size-val">34%</span></b></div>
    <input type="range" id="ov-size" min="10" max="150" step="1" value="34" style="width:100%" oninput="document.getElementById('ov-size-val').textContent=this.value+'%'">
    <div class="kv" style="margin-top:8px"><span>透明度</span><b><span id="ov-op-val">88%</span></b></div>
    <input type="range" id="ov-op" min="10" max="100" step="1" value="88" style="width:100%" oninput="document.getElementById('ov-op-val').textContent=this.value+'%'">
    <div class="btns">
      <button class="primary" onclick="saveOverlay()">💾 应用</button>
      <button onclick="loadOverlay()">↻ 重新读取</button>
      <span class="mini" id="ov-msg"></span>
    </div>
    <div class="mini" style="margin-top:6px">大小 100% = 760×780 基准（默认 34% ≈ 1/3；10%–150%）；透明度 100% = 完全不透明。</div>
    <div class="kv" style="margin-top:2px"><span>🪟 系统悬浮窗</span><b id="ovw-state">—</b></div>
    <div class="mini" style="margin-bottom:6px">系统级窗口 (pywebview + WebView2): 无边框 / 透明背景 / 置顶 / 屏幕中央 — 浮在所有应用之上, 不只在 DSH 里。<br>🖱 <b>左键拖拽</b> = 移动窗口 (记住位置) · <b>右键拖拽</b> = 转视角 · 左键单击 = 选中方块</div>
    <div class="btns">
      <button class="primary" onclick="act('overlaywin-start')">▶ 启动系统悬浮窗</button>
      <button onclick="act('overlaywin-toggle')">🪟 显示 / 隐藏</button>
      <button class="danger" onclick="act('overlaywin-stop')">■ 停止</button>
    </div>
  </section>

  <section class="card" style="grid-column:1/-1">
    <h2>④ 日志 <span class="mini" id="logpath"></span></h2>
    <div class="tabs">
      <button id="lt-server" class="on" onclick="setLog('server')">服务日志</button>
      <button id="lt-ble" onclick="setLog('ble')">BLE 日志</button>
      <button id="lt-blerr" onclick="setLog('blerr')">BLE 错误</button>
      <label class="mini" style="margin-left:auto"><input type="checkbox" id="autolog" checked> 自动刷新</label>
      <select id="logn" onchange="loadLog()" style="background:#1b2a40;color:#cfe0f5;border:1px solid #2c4464;border-radius:6px">
        <option value="120">120 行</option><option value="300" selected>300 行</option><option value="800">800 行</option>
      </select>
    </div>
    <pre id="logbox">…</pre>
  </section>

  <section class="card" style="grid-column:1/-1">
    <h2>⑤ 配置 · config.json <span class="mini">保存前校验 JSON, 自动备份 .bak</span></h2>
    <textarea id="config" spellcheck="false"></textarea>
    <div class="btns">
      <button onclick="loadConfig()">↻ 重新载入</button>
      <button class="primary" onclick="saveConfig()">💾 保存配置</button>
    </div>
  </section>
</main>
<div id="toast"></div>
<script>
let curLog = 'server';
let state = null;
const $ = id => document.getElementById(id);
function fmtUp(s){ if(s==null) return '—'; if(s<60) return s+' 秒'; if(s<3600) return Math.floor(s/60)+' 分 '+(s%60)+' 秒'; const h=Math.floor(s/3600); return h+' 时 '+Math.floor((s%3600)/60)+' 分'; }
function toast(msg){ const t=$('toast'); t.textContent=msg; t.classList.add('on'); clearTimeout(toast._t); toast._t=setTimeout(()=>t.classList.remove('on'), 2600); }
async function refresh(){
  try{
    const r = await fetch('/api/state', {cache:'no-store'});
    state = await r.json();
    if (!ovLoaded && state.overlay && state.overlay.ok) { setOvSliders(state.overlay.size, state.overlay.opacity); ovLoaded = true; }
    const s = state.server||{}, st = state.status||{}, ble = state.ble||{}, bp=(state.bleProcs||[])[0], sp=(s.procs||[])[0];
    const online = !!s.online;
    $('badge-srv').className = 'badge ' + (online?'ok':'bad');
    $('badge-srv').textContent = online ? '服务在线' : '服务离线';
    const bc = ble.cubeConnected;
    $('badge-ble').className = 'badge ' + (bc?'ok':(ble.ganbleRunning?'mid':'bad'));
    $('badge-ble').textContent = bc ? 'BLE 已连接' : (ble.ganbleRunning ? 'BLE 桥运行中·未连接' : 'BLE 未运行');
    $('upd').textContent = '更新 ' + new Date(state.ts*1000).toLocaleTimeString();
    $('v-srv').textContent = online ? '在线' : '离线';
    $('v-srvpid').textContent = sp ? (sp.pid + ' · ' + (sp.memMB!=null? sp.memMB+' MB':'—')) : (online ? '—' : '—');
    $('v-srvup').textContent = sp ? fmtUp(sp.uptime) : '—';
    $('v-mode').textContent = online ? ((st.uiMode||'—') + ' · 槽 ' + (st.activeSlot!=null? st.activeSlot : '—')) : '—';
    $('v-nav').textContent = online ? ('深 ' + (st.depth!=null?st.depth:'—') + ' · ' + (st.crumb||'') + (st.face? ' · '+st.face : '')) : '—';
    $('v-ble').textContent = bc ? ('已连接' + (ble.cubeName? ' · '+ble.cubeName : '')) : (ble.ganbleRunning ? '未连接 (重试中)' : '桥未运行');
    $('v-blemac').textContent = (ble.cubeName? ble.cubeName+' · ' : '') + (ble.mac||'—');
    $('v-blepid').textContent = bp ? (bp.pid + ' · ' + (bp.memMB!=null? bp.memMB+' MB':'—')) : '—';
    $('v-bleup').textContent = bp ? fmtUp(bp.uptime) : '—';
    $('memline').textContent = state.mem || (online ? '—' : '服务离线, 无内存数据');
    const ow = state.overlayWin, owp = (state.overlayWinProcs||[])[0];
    $('ovw-state').textContent = ow ? ((ow.visible ? '显示中' : '已启动 · 隐藏') + ' · PID ' + ow.pid) : (owp ? ('进程运行中 · PID ' + owp.pid) : '未运行');
  }catch(e){ $('badge-srv').className='badge bad'; $('badge-srv').textContent='面板未连上'; }
}
async function act(a){
  try{
    const r = await fetch('/api/action', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({action:a})});
    const j = await r.json();
    toast(j.message || (j.ok?'完成':'失败'));
    setTimeout(refresh, 400);
  }catch(e){ toast('操作失败: '+e); }
}
function setLog(n){ curLog=n; ['server','ble','blerr'].forEach(x=>{ const b=$('lt-'+x); if(b) b.className = (x===n?'on':''); }); loadLog(); }
async function loadLog(){
  try{
    const r = await fetch('/api/logs?name='+curLog+'&lines='+($('logn').value||300), {cache:'no-store'});
    const j = await r.json();
    $('logbox').textContent = j.text || '(空)';
    $('logpath').textContent = j.path || '';
    $('logbox').scrollTop = $('logbox').scrollHeight;
  }catch(e){ $('logbox').textContent = '(读取日志失败) '+e; }
}
async function loadConfig(){
  try{ const j = await (await fetch('/api/config',{cache:'no-store'})).json(); $('config').value = j.text||''; }
  catch(e){ toast('读取配置失败'); }
}
async function saveConfig(){
  try{
    const r = await fetch('/api/config', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({text: $('config').value})});
    const j = await r.json(); toast(j.message||j.error||'完成');
  }catch(e){ toast('保存失败: '+e); }
}
let ovLoaded = false;
function setOvSliders(size, op){
  $('ov-size').value = Math.round(size*100); $('ov-size-val').textContent = Math.round(size*100)+'%';
  $('ov-op').value = Math.round(op*100); $('ov-op-val').textContent = Math.round(op*100)+'%';
}
async function loadOverlay(){
  try{ const j = await (await fetch('/api/overlay/settings',{cache:'no-store'})).json();
    if (j && j.ok) { setOvSliders(j.size, j.opacity); ovLoaded = true; } }catch(e){}
}
async function saveOverlay(){
  try{
    const j = await (await fetch('/api/overlay/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({size:+$('ov-size').value/100, opacity:+$('ov-op').value/100})})).json();
    if (j && j.ok) { $('ov-msg').textContent = '已应用 ' + Math.round(j.size*100) + '% / ' + Math.round(j.opacity*100) + '%'; setOvSliders(j.size, j.opacity); }
    else $('ov-msg').textContent = '失败: ' + JSON.stringify(j && (j.error||j));
  }catch(e){ $('ov-msg').textContent = '失败 '+e; }
}
setInterval(refresh, 2000); refresh();
setInterval(()=>{ if($('autolog').checked) loadLog(); }, 3000); loadLog(); loadConfig(); loadOverlay();
</script>
</body></html>'''


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    port = int(os.environ.get('GAN_ADMIN_PORT') or 8766)
    open_browser = True
    i = 0
    while i < len(argv):
        if argv[i] == '--port' and i + 1 < len(argv):
            port = int(argv[i + 1]); i += 2; continue
        if argv[i] == '--no-browser':
            open_browser = False; i += 1; continue
        if argv[i] in ('-h', '--help'):
            print(__doc__); return 0
        i += 1
    try:
        srv = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    except OSError as e:
        print('端口 %d 已被占用 (面板可能已经在运行): %s' % (port, e)); return 1
    srv.daemon_threads = True
    url = 'http://127.0.0.1:%d/' % port
    print('魔方键盘 · 后台管理面板: %s  (Ctrl+C 退出)' % url, flush=True)
    if open_browser:
        try: webbrowser.open(url)
        except Exception: pass
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == '__main__':
    sys.exit(main())
