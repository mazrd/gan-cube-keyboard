#!/usr/bin/env python3
"""
GAN 魔方 BLE Listener (Python + bleak — 跨平台: Windows / macOS / Linux)
=========================================================================
用 bleak 连接 GAN 魔方 (gen2/gen3/gen4), 解析转动事件,
发 3D 导航流 (/nav-move) 与和弦动作 (/move) 给 keymapper server。

- Linux 旧版用 BlueZ D-Bus; 本版改用 bleak, Windows 原生可用。
- 解密+解析复用 parse-move-helper.js (node 子进程, 与浏览器 cube-protocol.js 一致)。

Usage: python gan-ble.py [MAC]
依赖: pip install bleak   (Node 需在 PATH, 或设 GAN_NODE)
"""

import sys
import json
import os
import re
import shutil
import http.client
import queue
import threading
import time
from collections import deque

IS_WIN = (sys.platform == 'win32')

# Windows 控制台默认 GBK — emoji/中文 print 会炸; 强制 UTF-8 (Python 3.7+)
try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
except Exception:
    pass

try:
    import bleak
    from bleak import BleakScanner, BleakClient
except ImportError as e:
    print(f"[ERROR] Missing dependency: {e}")
    print("Install with: pip install bleak")
    sys.exit(1)

# ── Constants ──
# ⚠ 必须用 IPv4 字面量: Windows 下 'localhost' 会先解析到 ::1 (服务器只监听 0.0.0.0),
#    防火墙静默丢弃 → 每个请求白等 2s → 手势 token 两半间隔超 navPartialMs(800ms) 被清除 ✗
SERVER_HOST = '127.0.0.1'
SERVER_PORT = 8765

FACES = 'URFDLB'

# AES (密钥从 MAC 派生) — 仅旧直解路径用; 现解析走 node helper, 此处可选
try:
    from Crypto.Cipher import AES as _AES  # pycryptodome 可选
except ImportError:
    _AES = None
BASE_KEY = bytes([0x01, 0x02, 0x42, 0x28, 0x31, 0x91, 0x16, 0x07, 0x20, 0x05, 0x18, 0x54, 0x42, 0x11, 0x12, 0x53])
BASE_IV  = bytes([0x11, 0x03, 0x32, 0x28, 0x21, 0x01, 0x76, 0x27, 0x20, 0x95, 0x78, 0x14, 0x32, 0x12, 0x02, 0x43])

def mac_to_salt(mac):
    parts = mac.replace('-', ':').split(':')
    return bytes(int(p, 16) for p in reversed(parts))

# ── GAN 服务/特征 UUID (gen2/gen3/gen4) ──
def _norm(uuid):
    return uuid.lower().replace('-', '')

def _std(uuid32):
    # 32位hex → 标准 8-4-4-4-12
    u = uuid32.lower()
    return f"{u[0:8]}-{u[8:12]}-{u[12:16]}-{u[16:20]}-{u[20:32]}"

ALL_SERVICES = {
    '6e400001b5a3f393e0a9e50e24dc4179': 'gen2',
    '8653000a43e647b79cb05fc21d4ae340': 'gen3',
    '000000100000fff7fff6fff5fff4fff0': 'gen4',
}
ALL_STATE_CHARS = {
    '28be4cb6cd6711e9a32f2a2ae2dbcce4': 'gen2',
    '8653000b43e647b79cb05fc21d4ae340': 'gen3',
    '0000fff600001000800000805f9b34fb': 'gen4',
}
ALL_CMD_CHARS = {
    '28be4a4acd6711e9a32f2a2ae2dbcce4': 'gen2',
    '8653000c43e647b79cb05fc21d4ae340': 'gen3',
    '0000fff500001000800000805f9b34fb': 'gen4',
}

# ── Config ──
def load_config():
    try:
        with open('config.json', encoding='utf-8') as f:
            return json.load(f)
    except Exception as e:
        print(f"[CONFIG] Failed: {e}")
        return {}

CONFIG = load_config()
TARGET_MAC = (sys.argv[1] if len(sys.argv) > 1 else CONFIG.get('mac', '')).upper()
if not TARGET_MAC:
    print('[CONFIG] 缺少魔方 MAC: 请在 config.json 的 mac 里填写, 或用 python gan-ble.py <MAC> 传入')
    sys.exit(1)
CHORD_SIZE = CONFIG.get('gestureChordSize', 4)
CHORD_TIMEOUT = CONFIG.get('gestureTimeoutMs', 800) / 1000.0

# ── 自动共存路由 (3D 导航流 ↔ 4步和弦槽位) ──
NAV_FACESELECT_TOKENS = {'U U':'U','D D':'D','F F':'F','B B':'B',"U' U'":'R',"D' D'":'L'}
NAV_SPECIAL_PREFIX = {"R R'":1, "R' R":1}
nav_stream = bool(CONFIG.get('navStreamMode', False))

gesture_map = {}

def reload_gestures():
    """从 config.json 重新加载手势映射 (热重载) + nav_stream 模式标志"""
    global gesture_map, nav_stream
    try:
        with open('config.json', encoding='utf-8') as f:
            cfg = json.load(f)
        new_map = {}
        for g in cfg.get('gestures', []):
            if 'action' not in g:
                continue
            seq = ''.join(g['sequence']) if isinstance(g['sequence'], list) else g['sequence']
            new_map[seq] = (g['action'], g.get('label', ''))
        gesture_map = new_map
        nav_stream = bool(cfg.get('navStreamMode', False))
        if nav_stream:
            print(f"[CONFIG] 🧭 navStreamMode ON — 实时流式 /nav-move, 忽略 4 步和弦")
        return len(new_map)
    except Exception as e:
        print(f"[CONFIG] reload failed: {e}")
        return None

def watch_config():
    """后台线程: 监听 config.json mtime, 变化时热重载"""
    last_mtime = os.path.getmtime('config.json') if os.path.exists('config.json') else 0
    while True:
        time.sleep(2)
        try:
            if os.path.exists('config.json'):
                mtime = os.path.getmtime('config.json')
                if mtime != last_mtime:
                    last_mtime = mtime
                    n = reload_gestures()
                    if n is not None:
                        print(f"[CONFIG] 🔄 热重载: {n} gestures")
        except Exception:
            pass

reload_gestures()
threading.Thread(target=watch_config, daemon=True).start()

print(f"[CONFIG] Target MAC: {TARGET_MAC}")
print(f"[CONFIG] {len(gesture_map)} gestures, chord={CHORD_SIZE}, timeout={CHORD_TIMEOUT}s")

# ── 有界队列工具: 消费者卡住/服务器长时间不可达时丢最旧数据, 防无界增长 ──
def put_bounded(q, item, cap=300):
    try:
        if q.qsize() >= cap:
            for _ in range(min(50, q.qsize())):
                try: q.get_nowait()
                except queue.Empty: break
        q.put(item)
    except Exception:
        pass

# ── State ──
move_buffer = deque(maxlen=CHORD_SIZE)
chord_deadline = [None]   # (timer 取消令牌): 每次新动重设; 到期触发 trigger_chord
connected = [False]
cube_name = ['']

# ── Key classification (mirror server.js) ──
KNOWN_KEYS = {
    'Return','Escape','Tab','BackSpace','Delete','Insert',
    'Up','Down','Left','Right','Home','End','PageUp','PageDown',
    'F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12',
    'Shift_L','Shift_R','Control_L','Control_R','Alt_L','Alt_R',
    'Meta_L','Meta_R','Super_L','Super_R',
    'slash','minus','equal','comma','period','semicolon','colon',
    'backslash','apostrophe','grave','bracketleft','bracketright',
}
COMBO_RE = re.compile(r'^(Ctrl|Alt|Super|Win|Meta)(\+(Ctrl|Alt|Super|Win|Meta|Shift))*\+\S+$', re.I)
EMACS_RE = re.compile(r'(^|\s)([CMAS]s?|s)-|<\w+>|\b(RET|RETURN|SPC|TAB|ESC|DEL|BS)\b', re.I)

def classify_action(action):
    if action.startswith('='): return 'type'
    if action.startswith('/'): return 'command'
    if COMBO_RE.match(action): return 'combo'
    if EMACS_RE.search(action): return 'emacs'
    if action in KNOWN_KEYS or (len(action) == 1 and action.isalnum()): return 'key'
    return 'type'

# ── HTTP worker (串行队列, 不阻塞 BLE 事件循环) ──
def http_post(path, obj, timeout=5):
    conn = http.client.HTTPConnection(SERVER_HOST, SERVER_PORT, timeout=timeout)
    try:
        body = json.dumps(obj).encode()
        conn.request('POST', path, body, {'Content-Type': 'application/json'})
        resp = conn.getresponse()
        data = resp.read()
        return resp.status, data
    finally:
        conn.close()

_post_queue = queue.Queue()

def _post_raw_worker():
    # 直接 POST 预编码 JSON (send_key 用)
    while True:
        item = _post_queue.get()
        if item is None:
            return
        body_bytes, action = item
        try:
            conn = http.client.HTTPConnection(SERVER_HOST, SERVER_PORT, timeout=5)
            conn.request('POST', '/move', body_bytes, {'Content-Type': 'application/json'})
            resp = conn.getresponse()
            print(f"[CHORD] {action} → {resp.status} {resp.reason}")
            conn.close()
        except Exception as e:
            print(f"[CHORD] {action} × {e}")

threading.Thread(target=_post_raw_worker, daemon=True).start()

def send_key(action, sequence=None, label=None):
    payload = action
    if action:
        kind = classify_action(action)
        if kind == 'type' and not action.startswith('=') and not action.startswith('!'):
            payload = '=' + action
    body_obj = {'key': payload}
    if sequence:
        body_obj['sequence'] = sequence
    if label:
        body_obj['label'] = label
    body = json.dumps(body_obj).encode()
    put_bounded(_post_queue, (body, action), 200)

# ════════════════════════════════════════════════════════════════
# 递归 CUBE 导航流 (体→面→块): 每个原子动作实时流式 POST /nav-move
# ════════════════════════════════════════════════════════════════
_nav_queue = queue.Queue()

def reset_nav_async():
    def _do():
        try:
            http_post('/nav-reset', {})
        except Exception as e:
            print(f"[AUTOROUTE] nav-reset × {e}")
    threading.Thread(target=_do, daemon=True).start()

def _nav_worker():
    while True:
        move = _nav_queue.get()
        if move is None:
            return
        try:
            status, data = http_post('/nav-move', {'move': move})
            d = json.loads(data.decode())
            ev = d.get('event', '?')
            print(f"[NAV] {move} → {ev}")
            if ev == 'execute':
                print(f"[NAV] ▶ 执行: {d.get('action')}")
            elif ev == 'descend':
                print(f"[NAV] 📂 下钻: {d.get('nav', {}).get('crumb')}")
            elif ev == 'root':
                print(f"[NAV] 🏠 回根")
            elif ev == 'back':
                print(f"[NAV] ⤴ 返回: {d.get('nav', {}).get('crumb')}")
        except Exception as e:
            print(f"[NAV] {move} × {e}")
threading.Thread(target=_nav_worker, daemon=True).start()

# ── 和弦定时器 (跨平台: 后台线程持有 deadline, 每动重置) ──
_chord_token = [0]
_chord_lock = threading.Lock()

def _chord_timer_loop():
    while True:
        time.sleep(0.05)
        with _chord_lock:
            dl = chord_deadline[0]
        if dl is not None and time.time() >= dl:
            with _chord_lock:
                if chord_deadline[0] == dl:
                    chord_deadline[0] = None
                    trigger_chord()
threading.Thread(target=_chord_timer_loop, daemon=True).start()

def _restart_chord_timer():
    with _chord_lock:
        chord_deadline[0] = time.time() + CHORD_TIMEOUT

def trigger_chord():
    if not move_buffer:
        return
    seq = list(move_buffer)
    chord = ''.join(move_buffer)
    move_buffer.clear()

    if nav_stream and is_nav_prefix(seq):
        tok = seq[0] + ' ' + seq[1]
        face = NAV_FACESELECT_TOKENS.get(tok, '')
        tag = '选面 ' + face if face else ('特殊 ' + ''.join(seq[:2]))
        print(f"[AUTOROUTE] {chord} → 3D导航 ({tag})")
        return

    if chord == "UU'UU'":
        print(f"[GESTURE] {chord} → Ctrl+Alt+N (定向绑定)")
        send_key('Ctrl+Alt+N', seq, 'Ctrl+Alt+N')
        return

    print(f"[GESTURE] (已禁用) {chord} — 槽位快捷键已关闭")
    return

def is_nav_prefix(moves):
    if len(moves) < 2:
        return False
    tok = moves[0] + ' ' + moves[1]
    if tok in NAV_FACESELECT_TOKENS:
        return True
    if tok in NAV_SPECIAL_PREFIX:
        return True
    return False

def on_move(move):
    ATOMIC = {'U',"U'",'R',"R'",'F',"F'",'B',"B'",'L',"L'",'D',"D'"}
    if move not in ATOMIC:
        return

    if not nav_stream:
        move_buffer.append(move)
        print(f"[BUFFER] {''.join(move_buffer)} ({len(move_buffer)}/{CHORD_SIZE})")
        if len(move_buffer) >= CHORD_SIZE:
            chord_deadline[0] = None
            trigger_chord()
        else:
            _restart_chord_timer()
        return

    put_bounded(_nav_queue, move, 300)
    move_buffer.append(move)
    print(f"[BUFFER] {''.join(move_buffer)} ({len(move_buffer)}/{CHORD_SIZE})")

    if len(move_buffer) >= CHORD_SIZE:
        with _chord_lock:
            chord_deadline[0] = None
        trigger_chord()
    else:
        _restart_chord_timer()

# ── Node helper 子进程 (复用 cube-protocol.js, 与浏览器一致) ──
import subprocess
_helper = [None]
_helper_lines = queue.Queue()

def _find_node():
    n = os.environ.get('GAN_NODE')
    if n and os.path.isfile(n):
        return n
    return shutil.which('node') or shutil.which('node.exe') or 'node'

def helper_start():
    """启动 parse-move-helper.js 子进程 + 后台读行线程 (select 在 Windows 不可用)"""
    if _helper[0] and _helper[0].poll() is None:
        return _helper[0]
    node = _find_node()
    p = subprocess.Popen(
        [node, 'parse-move-helper.js', TARGET_MAC],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        text=True, bufsize=1)
    _helper[0] = p

    def _reader(proc, q):
        try:
            for line in proc.stdout:
                put_bounded(q, line, 200)
        except Exception:
            pass
    threading.Thread(target=_reader, args=(p, _helper_lines), daemon=True).start()
    return p

def helper_feed(raw_bytes):
    """发送原始通知字节给 helper, 读取所有已产出的移动"""
    try:
        p = helper_start()
        p.stdin.write(raw_bytes.hex() + '\n')
        p.stdin.flush()
        # 读取 reader 线程已收到的行 (带 30ms 短等待, 不阻塞太久)
        deadline = time.time() + 0.03
        while time.time() < deadline:
            try:
                line = _helper_lines.get(timeout=max(0, deadline - time.time()))
            except queue.Empty:
                break
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
                if msg.get('type') == 'moves':
                    for m in msg['moves']:
                        print(f"[MOVE] → {m}")
                        on_move(m)
                elif msg.get('type') == 'gyro' and isinstance(msg.get('q'), list) and len(msg['q']) == 4:
                    # 🖱 陀螺仪姿态包 → /gyro (服务器鼠标模式; 30Hz 节流在 worker 里)
                    put_bounded(_gyro_queue, msg['q'], 60)
            except Exception:
                pass
    except Exception as e:
        if os.environ.get('GAN_VERBOSE'):
            print(f"[HELPER] err: {e}")

def on_char_notify(sender, data):
    """bleak 通知回调: sender=句柄, data=bytearray"""
    try:
        raw = bytes(data)
        if len(raw) < 16:
            return
        helper_feed(raw)
    except Exception as e:
        if os.environ.get('GAN_VERBOSE'):
            print(f"[BLE] parse error: {e}")

# ── 陀螺仪流: 0xEC 姿态包 → POST /gyro (服务器鼠标模式用; 模式关闭时服务器自动忽略) ──
_gyro_queue = queue.Queue()
_gyro_last = [None, 0.0]   # [上一包q, 上次发送时刻] — 去重 + 节流

def _gyro_worker():
    while True:
        q = _gyro_queue.get()
        if q is None:
            return
        try:
            if q == _gyro_last[0]:
                continue                       # 重复包 (静置心跳) 不转发
            now = time.time()
            if now - _gyro_last[1] < 0.033:
                continue                       # ≥33ms 一包 (≤30Hz)
            body = json.dumps({'q': q}).encode()
            conn = http.client.HTTPConnection(SERVER_HOST, SERVER_PORT, timeout=2)
            conn.request('POST', '/gyro', body, {'Content-Type': 'application/json'})
            conn.getresponse().read()
            conn.close()
            _gyro_last[0] = q
            _gyro_last[1] = now
        except Exception:
            pass
threading.Thread(target=_gyro_worker, daemon=True).start()

# ── 心跳线程: 每 5s 上报连接状态 (server /ble-heartbeat) ──
def heartbeat_loop():
    while True:
        time.sleep(5)
        try:
            http_post('/ble-heartbeat', {
                'connected': connected[0],
                'name': cube_name[0],
                'mac': TARGET_MAC,
            }, timeout=3)
        except Exception:
            pass
threading.Thread(target=heartbeat_loop, daemon=True).start()

# ════════════════════════════════════════════════════════════════
# bleak 传输层 (跨平台)
# ════════════════════════════════════════════════════════════════
import asyncio

def _gen4_init_cmds():
    # 官方 GanGen4 命令 (补零到 20 字节)
    return [
        ('REQUEST_FACELETS', bytes([0xDD, 0x04, 0x00, 0xED, 0x00, 0x00] + [0] * 14)),
        ('REQUEST_HARDWARE', bytes([0xDF, 0x03, 0x00, 0x00, 0x00] + [0] * 15)),
        ('REQUEST_BATTERY',  bytes([0xDD, 0x04, 0x00, 0xEF, 0x00, 0x00] + [0] * 14)),
    ]

async def run_bleak():
    """扫描 → 连接 → 订阅通知 → 常驻, 断开时返回。"""
    # ① 扫描: 按 MAC 找 (Windows 的 bleak 地址即 MAC)
    dev = None
    scanner = None
    if sys.platform == 'linux':
        # 🐧 BlueZ: discovery 一停, Device1 对象就被删 → BleakClient(dev).connect() 报
        #    "Device with address … could not be found" (板实测)。所以 Linux 上自己 start 一个
        #    scanner 并保持扫描 (keep-on) 直到连上再 stop。
        try:
            scanner = BleakScanner()
            await scanner.start()
            print(f"[BLE] Scanning for {TARGET_MAC} (25s)…")
            deadline = time.time() + 25.0
            while time.time() < deadline and not dev:
                try:
                    ds = scanner.get_discovered_devices()
                    if asyncio.iscoroutine(ds):
                        ds = await ds
                except Exception:
                    ds = []
                for d in ds or []:
                    if (getattr(d, 'address', '') or '').upper() == TARGET_MAC:
                        dev = d
                        break
                if not dev:
                    await asyncio.sleep(0.3)
        except Exception as e:
            print(f"[BLE] scan error: {e}")
        if not dev:
            print("[BLE] ✗ Target not found")
            try:
                if scanner is not None:
                    await scanner.stop()
            except Exception:
                pass
            return 'not_found'
    else:
        print(f"[BLE] Scanning for {TARGET_MAC} (25s)…")
        try:
            dev = await BleakScanner.find_device_by_address(TARGET_MAC, timeout=25.0)
        except Exception as e:
            print(f"[BLE] scan error: {e}")
        if not dev:
            # 兜底: 按 GAN 服务 UUID 找 (MAC 大小写/格式差异)
            print("[BLE] 按地址未找到, 按服务 UUID 兜底扫描…")
            svc_uuids = [_std(u) for u in ALL_SERVICES]
            try:
                devices = await BleakScanner.discover(timeout=15.0, service_uuids=svc_uuids)
                for d in devices:
                    if d.address.upper().replace('-', ':') == TARGET_MAC or any(
                            _norm(u) in ALL_SERVICES for u in (d.metadata or {}).get('uuids', [])):
                        dev = d
                        break
                    if d.name and 'GAN' in (d.name or '').upper():
                        dev = d
                        break
            except Exception as e:
                print(f"[BLE] uuid scan error: {e}")
    if not dev:
        print("[BLE] ✗ Target not found")
        return 'not_found'

    print(f"[BLE] Found: {dev.address} ({dev.name or '?'})")
    cube_name[0] = dev.name or ''

    disconnected = asyncio.Event()

    def _on_disconnect(c):
        print("[BLE]Disconnected!")
        connected[0] = False
        disconnected.set()

    # ② 连接
    client = BleakClient(dev, disconnected_callback=_on_disconnect)
    try:
        print("[BLE] Connecting…")
        await client.connect()
    except Exception as e:
        print(f"[BLE] Connect failed: {e}")
        try:
            if scanner is not None:
                await scanner.stop()
        except Exception:
            pass
        return 'connect_failed'

    connected[0] = True
    print("[BLE] Connected!")
    if scanner is not None:
        try:
            await scanner.stop()
        except Exception:
            pass
        scanner = None
    if dev.name:
        cube_name[0] = dev.name

    try:
        # ③ 找 GAN 服务/特征 (gen2/gen3/gen4 任一)
        state_char = None
        cmd_char = None
        cube_gen = None
        for svc in client.services:
            if _norm(svc.uuid) in ALL_SERVICES:
                cube_gen = ALL_SERVICES[_norm(svc.uuid)]
                for ch in svc.characteristics:
                    nu = _norm(ch.uuid)
                    if nu in ALL_STATE_CHARS:
                        state_char = ch
                    if nu in ALL_CMD_CHARS:
                        cmd_char = ch
                break
        if not state_char:
            print("[GATT] ✗ GAN state characteristic not found")
            await client.disconnect()
            return 'gatt_failed'
        print(f"[GATT] Found service ({cube_gen}), state char: {state_char.uuid}")

        # ④ 订阅通知
        await client.start_notify(state_char, on_char_notify)
        print("[GATT] Notifications enabled ✓")

        # ⑤ gen4 (GAN12 等) 需要命令通道初始化后才推 move
        if cube_gen == 'gen4' and cmd_char:
            for name, cmd in _gen4_init_cmds():
                try:
                    await client.write_gatt_char(cmd_char, cmd, response=False)
                    print(f"[GATT] gen4 {name} 已发送")
                except Exception as e:
                    print(f"[GATT] gen4 {name} 写失败: {e}")

        print("[GAN] Listening for move events... (Ctrl+C to stop)")
        print("[NOTE] Make sure the cube is powered on and moved to trigger BLE advertising!")

        await disconnected.wait()
        print("[BLE] 连接断开")
        return 'connected'
    finally:
        try:
            if client.is_connected:
                await client.disconnect()
        except Exception:
            pass
        connected[0] = False

# ── Start server.js if not running (跨平台) ──
def ensure_server():
    try:
        conn = http.client.HTTPConnection(SERVER_HOST, SERVER_PORT, timeout=2)
        conn.request('GET', '/status')
        resp = conn.getresponse()
        resp.read()
        conn.close()
        if resp.status == 200:
            return   # server 已在运行
    except Exception:
        pass
    try:
        print("[SERVER] Starting keymapper server...")
        node = _find_node()
        if IS_WIN:
            log_path = os.path.join(os.environ.get('TEMP', '.'), 'gan-binder-server.log')
        else:
            log_path = '/tmp/gan-binder-server.log'
        log = open(log_path, 'ab')
        kw = {}
        if IS_WIN:
            kw['creationflags'] = subprocess.CREATE_NEW_PROCESS_GROUP | getattr(subprocess, 'DETACHED_PROCESS', 0)
        subprocess.Popen([node, 'server.js'],
                         cwd=os.path.dirname(os.path.abspath(__file__)) or '.',
                         stdout=log, stderr=subprocess.STDOUT, **kw)
        time.sleep(1)
    except Exception as e:
        print(f"[SERVER] start × {e}")

if __name__ == '__main__':
    print("========================================")
    print("GAN Cube BLE Listener (Python + bleak)")
    print(f"MAC: {TARGET_MAC}  platform: {sys.platform}")
    print("========================================")

    ensure_server()

    # 持续重连循环 (魔方断开/连接失败 → 等待 → 重试)
    attempt = 0
    consec_fail = 0
    try:
        while True:
            attempt += 1
            print(f"\n[RETRY] 连接尝试 #{attempt}...")
            try:
                status = asyncio.run(run_bleak())
            except Exception as e:
                status = 'exception'
                print(f"[RETRY] run_bleak 异常: {e}")
            if status == 'connected':
                consec_fail = 0
                print("[RETRY] 连接断开, 5秒后重连...")
                time.sleep(5)
            else:
                consec_fail += 1
                print(f"[RETRY] 连接失败 ({status}), 连续 {consec_fail} 次")
                delay = min(5 * (1 + consec_fail // 2), 30)
                print(f"[RETRY] {delay}秒后重试...")
                time.sleep(delay)
    except KeyboardInterrupt:
        print("\n[STOP] Exited")
