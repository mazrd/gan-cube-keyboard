#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
魔方键盘 · 系统级悬浮窗 (overlay_window.py)
==========================================
真正浮在所有窗口之上的「系统悬浮窗」: 无边框 / 透明背景 / 置顶, 只显示 3D 魔方 (binder.html?ov=1)。
- 由 pywebview (Windows: Edge WebView2) 承载页面
- 监听 ws://127.0.0.1:8765/ws:  nav.ev='toggle-overlay' → 显示/隐藏;  'overlay-settings' → 改尺寸/透明度
- 尺寸/透明度读 overlay-settings.json (与 DSH 内浮窗/后台管理面板同一份)
- 本地控制口 127.0.0.1:8767 (给后台管理面板/脚本用):
    GET  /state   → {ok, visible, size, opacity, pid, hwnd}
    POST /show | /hide | /toggle | /reload | /quit
- 单实例: 8767 被占 → 认为已有实例在跑, 直接退出。
"""
import ctypes
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

HERE = Path(__file__).resolve().parent
SETTINGS_FILE = HERE / 'overlay-settings.json'
BASE_W, BASE_H = 760, 780
PAGE = 'http://127.0.0.1:8765/binder.html?ov=1'
WS_URL = 'ws://127.0.0.1:8765/ws'
CTRL_PORT = int(os.environ.get('GAN_OVERLAY_PORT') or 8767)
TITLE = 'gan-overlay'

state = {'visible': False, 'size': 0.34, 'opacity': 0.88}
win = None
_hwnd = None
_win_lock = threading.RLock()
_httpd = None


# ───────────────────────── helpers ─────────────────────────
def load_settings():
    s = {'size': 0.34, 'opacity': 0.88}
    try:
        j = json.loads(SETTINGS_FILE.read_text(encoding='utf-8'))
        if isinstance(j.get('size'), (int, float)):
            s['size'] = min(1.5, max(0.1, float(j['size'])))
        if isinstance(j.get('opacity'), (int, float)):
            s['opacity'] = min(1.0, max(0.1, float(j['opacity'])))
    except Exception:
        pass
    return s


def screen_size():
    try:
        u = ctypes.windll.user32
        return int(u.GetSystemMetrics(0)), int(u.GetSystemMetrics(1))
    except Exception:
        return 1920, 1080


def win_size():
    return max(60, round(BASE_W * state['size'])), max(60, round(BASE_H * state['size']))


def find_hwnd():
    """按窗口标题找 pywebview 窗口句柄 (pywebview 的 WinForms 窗口标题 = create_window title)"""
    global _hwnd
    if _hwnd:
        return _hwnd
    try:
        import win32gui

        found = []

        def cb(h, _):
            try:
                if win32gui.GetWindowText(h) == TITLE:
                    found.append(h)
            except Exception:
                pass
            return True

        win32gui.EnumWindows(cb, None)
        if found:
            _hwnd = found[0]
            return _hwnd
    except Exception:
        pass
    return None


def center_now(do_resize=True):
    """把窗口摆到物理屏幕中央。
    ⚠️ 本进程 DPI-unaware: GetSystemMetrics 给逻辑尺寸 (1536×864), 而 pywebview 的 move() 位置参数被再放大 DPI 倍
    → 迭代校正: 用 GetWindowRect 量真实外框中心, 反推比例 ratio, 逐次逼近屏幕中心 (物理 960,540)"""
    if win is None:
        return
    try:
        w, h = win_size()
        sw, sh = screen_size()
        mx, my = round((sw - w) / 2), round((sh - h) / 2)
        if do_resize:
            try:
                win.resize(w, h)
            except Exception:
                pass
        try:
            win.move(mx, my)
        except Exception:
            pass
        time.sleep(0.15)
        import win32gui
        ratio = None
        for _ in range(4):
            hw = find_hwnd()
            if not hw:
                break
            l, t, r, b = win32gui.GetWindowRect(hw)
            cx, cy = (l + r) / 2.0, (t + b) / 2.0
            if ratio is None:
                ratio = (l / mx) if mx else ((r - l) / float(w) or 1.0)
                if not ratio or ratio <= 0:
                    ratio = 1.0
            tx, ty = sw / 2.0 * ratio, sh / 2.0 * ratio
            dx, dy = (tx - cx) / ratio, (ty - cy) / ratio
            if abs(dx) <= 0.7 and abs(dy) <= 0.7:
                break
            mx += dx
            my += dy
            try:
                win.move(round(mx), round(my))
            except Exception:
                break
            time.sleep(0.15)
    except Exception:
        pass

def apply_opacity():
    """透明度: 只给 3D 魔方容器 #cube-panel 设 CSS opacity
    ⚠️ 不能给 html/body 设 opacity: Chromium 会把根元素当成独立图层 (白底) → 透明底变灰白块"""
    if win is None:
        return
    try:
        win.evaluate_js(
            "(function(){var e=document.getElementById('cube-panel');if(e)e.style.opacity='%s';})()" % state['opacity'])
    except Exception:
        pass


def _set_toolwindow(hwnd):
    """不进任务栏/不抢焦点: WS_EX_TOOLWINDOW + WS_EX_NOACTIVATE"""
    try:
        import win32gui
        import win32con
        ex = win32gui.GetWindowLong(hwnd, win32con.GWL_EXSTYLE)
        ex |= win32con.WS_EX_TOOLWINDOW | win32con.WS_EX_NOACTIVATE
        win32gui.SetWindowLong(hwnd, win32con.GWL_EXSTYLE, ex)
    except Exception:
        pass


def show_overlay():
    """显示: 不调用 win.show() (hide 后再 show, pywebview 的透明 hack 失效 → 变白底) —
    改成"隐藏=移出屏幕外, 显示=移回屏幕中央", 窗口始终是 shown 状态 → 透明一直有效"""
    with _win_lock:
        state['visible'] = True
        try:
            center_now(do_resize=True)
            apply_opacity()
        except Exception:
            pass
        hw = find_hwnd()
        if hw:
            _set_toolwindow(hw)


def hide_overlay():
    """隐藏: 把窗口挪到屏幕外 (不用 win.hide(), 否则再 show 会丢透明)"""
    with _win_lock:
        state['visible'] = False
        try:
            sw, sh = screen_size()
            win.move(sw + 300, sh + 300)
        except Exception:
            pass


def toggle_overlay():
    if state.get('visible'):
        hide_overlay()
    else:
        show_overlay()
    return state['visible']


def apply_settings(size=None, opacity=None):
    changed = False
    if isinstance(size, (int, float)) and not isinstance(size, bool):
        v = min(1.5, max(0.1, float(size)))
        if v != state['size']:
            state['size'] = v
            changed = True
    if isinstance(opacity, (int, float)) and not isinstance(opacity, bool):
        v = min(1.0, max(0.1, float(opacity)))
        if v != state['opacity']:
            state['opacity'] = v
            changed = True
    if changed and state.get('visible'):
        try:
            center_now(do_resize=True)
            apply_opacity()
        except Exception:
            pass


# ───────────────────────── WS (手势 / 设置 实时) ─────────────────────────
def ws_thread():
    try:
        import websocket  # websocket-client
    except Exception as e:
        print('websocket-client missing:', e, flush=True)
        return
    while True:
        try:
            ws = websocket.create_connection(WS_URL, timeout=5)
            ws.settimeout(None)
            while True:
                msg = ws.recv()
                if not msg:
                    break
                try:
                    m = json.loads(msg)
                except Exception:
                    continue
                if not isinstance(m, dict):
                    continue
                if m.get('type') == 'nav':
                    ev = m.get('ev')
                    if ev == 'toggle-overlay':
                        toggle_overlay()
                    elif ev == 'overlay-settings':
                        apply_settings(m.get('size'), m.get('opacity'))
        except Exception:
            time.sleep(3)


# ───────────────────────── local control HTTP ─────────────────────────
class Ctrl(BaseHTTPRequestHandler):
    def log_message(self, fmt, *a):
        pass

    def _send(self, obj):
        try:
            data = json.dumps(obj, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(data)
        except Exception:
            pass

    def do_GET(self):
        p = urlparse(self.path).path
        if p == '/state':
            return self._send({'ok': True, 'visible': state['visible'], 'size': state['size'],
                               'opacity': state['opacity'], 'pid': os.getpid(), 'hwnd': _hwnd or find_hwnd()})
        if p == '/ping':
            return self._send({'ok': True})
        return self._send({'ok': False, 'error': 'not found'})

    def do_POST(self):
        p = urlparse(self.path).path
        if p == '/show':
            show_overlay(); return self._send({'ok': True, 'visible': state['visible']})
        if p == '/hide':
            hide_overlay(); return self._send({'ok': True, 'visible': state['visible']})
        if p == '/toggle':
            toggle_overlay(); return self._send({'ok': True, 'visible': state['visible']})
        if p == '/reload':
            try: win.load_url(PAGE)
            except Exception: pass
            return self._send({'ok': True})
        if p == '/quit':
            self._send({'ok': True})
            threading.Thread(target=lambda: (time.sleep(0.3), os._exit(0)), daemon=True).start()
            return
        return self._send({'ok': False, 'error': 'not found'})


# ───────────────────────── main ─────────────────────────
def _after_start():
    # 页面加载完后 (显示时才看得到); 先把样式就绪
    for _ in range(30):
        time.sleep(0.5)
        try:
            if win.evaluate_js('document.readyState') == 'complete':
                break
        except Exception:
            pass
    hw = find_hwnd()
    if hw:
        _set_toolwindow(hw)
    hide_overlay()
    try:
        apply_opacity()
    except Exception:
        pass


def main():
    global win, _httpd
    try:
        _httpd = ThreadingHTTPServer(('127.0.0.1', CTRL_PORT), Ctrl)
    except OSError:
        print('overlay window already running (port %d busy)' % CTRL_PORT, flush=True)
        return 0
    _httpd.daemon_threads = True
    threading.Thread(target=_httpd.serve_forever, daemon=True).start()

    s = load_settings()
    state['size'], state['opacity'] = s['size'], s['opacity']
    w, h = win_size()
    sw, sh = screen_size()
    try:
        import webview
    except Exception as e:
        print('pywebview missing:', e, flush=True)
        return 1

    # ⚠️ pywebview 的透明窗口必须是「非 hidden」创建的 (它内部的 hack: Show→Hide → NavigationStarting 时 form.Show());
    #    hidden=True 会走另一条分支 → 透明失效 (白底). 所以先正常创建, 页面加载完在 _after_start 里立刻 hide_overlay()。
    win = webview.create_window(
        TITLE, PAGE,
        width=w, height=h, x=(sw - w) // 2, y=(sh - h) // 2,
        frameless=True, transparent=True, on_top=True,
        resizable=False, easy_drag=False, shadow=False, focus=False,
        text_select=False, zoomable=False,
    )
    threading.Thread(target=ws_thread, daemon=True).start()
    print('overlay window ready (hidden) pid=%d size=%.2f opacity=%.2f' % (os.getpid(), state['size'], state['opacity']), flush=True)
    webview.start(gui='edgechromium', func=_after_start)
    return 0


if __name__ == '__main__':
    sys.exit(main())
