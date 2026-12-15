#!/bin/bash
# ══════════════════════════════════════════════════
#  GAN 魔方键盘 — 一键停止 (彻底清理进程 + 端口)
# ══════════════════════════════════════════════════
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT=8765
GREEN='\033[0;32m'; RED='\033[0;31m'; NC='\033[0m'
ok()   { echo -e "${GREEN}  ✓ $*${NC}"; }
info() { echo -e "  · $*"; }

# a) 按本项目路径/命令行特征杀
pkill -9 -f "$DIR/server\.js"        2>/dev/null
pkill -9 -f "$DIR/gan-ble\.py"       2>/dev/null
pkill -9 -f 'node +server\.js'       2>/dev/null
pkill -9 -f 'python3 +.*gan-ble\.py' 2>/dev/null
pkill -9 -f 'parse-move-helper\.js'  2>/dev/null

# b) 按端口强杀
if command -v fuser >/dev/null 2>&1; then
  fuser -k -9 "$PORT/tcp" 2>/dev/null
elif command -v lsof >/dev/null 2>&1; then
  lsof -ti tcp:"$PORT" 2>/dev/null | xargs -r kill -9 2>/dev/null
else
  ss -tlnp 2>/dev/null | grep ":$PORT " | grep -oP 'pid=\K[0-9]+' | sort -u | xargs -r kill -9 2>/dev/null
fi

# c) 确认端口已释放
sleep 1
if ss -tln 2>/dev/null | grep -q ":$PORT "; then
  echo -e "${RED}  ✗ 端口 $PORT 仍被占用: ${NC}"
  ss -tlnp 2>/dev/null | grep ":$PORT "
else
  ok "GAN 魔方键盘已停止, 端口 $PORT 已释放"
fi
