#!/bin/bash
# ══════════════════════════════════════════════════
#  GAN 魔方键盘 — 一键启动
#  特性: 彻底清理旧进程 + 端口占用强杀 + 启动失败自检
# ══════════════════════════════════════════════════
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
NODE="node"
[ -x "$NODE" ] || NODE="node"
MAC="${1:-}"
PORT=8765

GREEN='\033[0;32m'; RED='\033[0;31m'; CYAN='\033[0;36m'; YEL='\033[1;33m'; NC='\033[0m'
ok()   { echo -e "${GREEN}  ✓ $*${NC}"; }
fail() { echo -e "${RED}  ✗ $*${NC}"; }
info() { echo -e "${CYAN}  · $*${NC}"; }

echo "╔══════════════════════════════════════════╗"
echo "║     GAN 魔方键盘 启动中…                ║"
echo "╚══════════════════════════════════════════╝"
echo ""

# ────────────────────────────────────────────
# 1) 彻底清理旧进程 (多重手段, 防漏网)
# ────────────────────────────────────────────
info "清理旧进程…"
# a) 按本项目绝对路径杀 (兼容绝对路径启动)
pkill -9 -f "$DIR/server\.js"      2>/dev/null
pkill -9 -f "$DIR/gan-ble\.py"     2>/dev/null
# b) 按命令行特征杀 (兼容相对路径启动 / 任意目录)
pkill -9 -f 'node +server\.js'     2>/dev/null
pkill -9 -f 'python3 +.*gan-ble\.py' 2>/dev/null
pkill -9 -f 'parse-move-helper\.js'  2>/dev/null
# c) 按端口强杀 (最可靠 — 命令行不匹配的进程也能杀掉)
kill_port() {
  if command -v fuser >/dev/null 2>&1; then
    fuser -k -9 "$PORT/tcp" 2>/dev/null
  elif command -v lsof >/dev/null 2>&1; then
    lsof -ti tcp:"$PORT" 2>/dev/null | xargs -r kill -9 2>/dev/null
  else
    ss -tlnp 2>/dev/null | grep ":$PORT " | grep -oP 'pid=\K[0-9]+' | sort -u | xargs -r kill -9 2>/dev/null
  fi
}
kill_port

# d) 等待端口真正释放 (最多 5 秒)
PORT_FREE=0
for i in $(seq 1 10); do
  if ! ss -tln 2>/dev/null | grep -q ":$PORT "; then PORT_FREE=1; break; fi
  kill_port   # 再补一刀
  sleep 0.5
done
if [ "$PORT_FREE" = "1" ]; then
  ok "旧进程已清理, 端口 $PORT 已释放"
else
  fail "端口 $PORT 仍被占用! 请手动检查: ss -tlnp | grep $PORT"
  ss -tlnp 2>/dev/null | grep ":$PORT "
  exit 1
fi

# e) 清空旧日志 (防误判残留的 Connected! / EADDRINUSE)
: > /tmp/gan-server.log 2>/dev/null
: > /tmp/gan-ble.log 2>/dev/null

# ────────────────────────────────────────────
# 2) 启动 server.js (前台自检后再放行)
# ────────────────────────────────────────────
info "启动 server.js…"
setsid nohup "$NODE" "$DIR/server.js" >> /tmp/gan-server.log 2>&1 < /dev/null &
SERVER_PID=$!
sleep 2

# 自检: 进程是否存活 + 是否端口冲突
if ! kill -0 "$SERVER_PID" 2>/dev/null; then
  fail "server 进程启动后立即退出:"
  tail -8 /tmp/gan-server.log
  exit 1
fi
if grep -q "EADDRINUSE" /tmp/gan-server.log 2>/dev/null; then
  fail "端口 $PORT 被占用 (EADDRINUSE):"
  tail -8 /tmp/gan-server.log
  exit 1
fi

# 等待 HTTP 就绪
READY=0
for i in $(seq 1 20); do
  if curl -s -o /dev/null --max-time 2 "http://localhost:$PORT/status" 2>/dev/null; then READY=1; break; fi
  # 期间进程死掉立即报错
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    fail "server 进程中途退出:"
    tail -8 /tmp/gan-server.log
    exit 1
  fi
  sleep 1
done
if [ "$READY" = "1" ]; then
  LISTEN_PID=$(ss -tlnp 2>/dev/null | grep ":$PORT " | grep -oP 'pid=\K[0-9]+' | head -1)
  if [ -n "$LISTEN_PID" ] && [ "$LISTEN_PID" != "$SERVER_PID" ]; then
    fail "端口被其他进程 (PID $LISTEN_PID) 抢占, 非 本次启动 (PID $SERVER_PID)"
    exit 1
  fi
  ok "server.js 就绪 → http://localhost:$PORT (PID ${LISTEN_PID:-$SERVER_PID})"
else
  fail "server 未响应 (查看 /tmp/gan-server.log)"
  tail -8 /tmp/gan-server.log
  exit 1
fi

# ────────────────────────────────────────────
# 3) 启动 BLE 魔方连接 (cwd 必须是 $DIR, helper 依赖相对路径)
# ────────────────────────────────────────────
info "启动 BLE 魔方连接 (MAC: $MAC)…"
if [ -n "$MAC" ]; then
  setsid nohup /usr/bin/python3 -u "$DIR/gan-ble.py" "$MAC" >> /tmp/gan-ble.log 2>&1 < /dev/null &
else
  setsid nohup /usr/bin/python3 -u "$DIR/gan-ble.py" >> /tmp/gan-ble.log 2>&1 < /dev/null &
fi
BLE_PID=$!
sleep 2
if ! kill -0 "$BLE_PID" 2>/dev/null; then
  fail "BLE 进程启动后立即退出:"
  tail -8 /tmp/gan-ble.log
  exit 1
fi

# 等待魔方连接
BLE_OK=0
for i in $(seq 1 15); do
  if grep -q "Connected!" /tmp/gan-ble.log 2>/dev/null; then BLE_OK=1; break; fi
  if ! kill -0 "$BLE_PID" 2>/dev/null; then
    fail "BLE 进程中途退出:"
    tail -8 /tmp/gan-ble.log
    exit 1
  fi
  sleep 1
done
if [ "$BLE_OK" = "1" ]; then ok "魔方 BLE 已连接"; else info "魔方 BLE 连接中… (确认魔方已开机)"; fi

# ────────────────────────────────────────────
# 4) 打开浏览器
# ────────────────────────────────────────────
if [ -n "$DISPLAY" ]; then
  if command -v google-chrome &>/dev/null; then
    setsid google-chrome "http://localhost:$PORT/binder.html" >/dev/null 2>&1 &
    ok "已打开控制页面"
  elif command -v xdg-open &>/dev/null; then
    xdg-open "http://localhost:$PORT/binder.html" >/dev/null 2>&1
    ok "已打开控制页面"
  fi
else
  info "手动打开: http://localhost:$PORT/binder.html"
fi

echo ""
echo "──────────────────────────────────────────"
ok "GAN 魔方键盘已就绪"
echo "  停止: $DIR/停止魔方键盘.sh"
echo "  日志: /tmp/gan-server.log / /tmp/gan-ble.log"
echo "──────────────────────────────────────────"
