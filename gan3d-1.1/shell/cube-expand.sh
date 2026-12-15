#!/usr/bin/env bash
# cube-expand.sh — 展开 3D 魔方树的一个方块 (CLI 版, 与 cube3d MCP 的 cube3d_resolve 等价)
# 用法:
#   bash shell/cube-expand.sh                # 仓库根层
#   bash shell/cube-expand.sh '仓库 › U2'     # 口语路径
#   bash shell/cube-expand.sh 'U2/F5'         # 面块路径
#   bash shell/cube-expand.sh 'U2' 3          # depth=3 递归
#   bash shell/cube-expand.sh --json 'U2'     # JSON 明细
set -uo pipefail
PORT="${CUBE_PORT:-8765}"
HOST="${CUBE_HOST:-127.0.0.1}"
DEPTH=1
FMT=plain
RAW=""
for a in "$@"; do
  case "$a" in
    --json) FMT=json ;;
    [1-9]|1[0-2]) DEPTH="$a" ;;
    *) RAW="$a" ;;
  esac
done
# 归一化: 分隔符/口语根词 → 合法 U1..L9 段
P="$(printf '%s' "$RAW" | sed -E 's/[›»>，,、|]+/\//g; s/仓库|魔方|根|root|cube/\//gI' \
  | tr -s '/ ' '\n\n' | tr 'udfbrl' 'UDFBRL' | grep -E '^[UDFBRL][1-9]$' | paste -sd/ -)"
URL="http://$HOST:$PORT/node?path=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$P")&depth=$DEPTH&format=$FMT"
if ! OUT="$(curl -sf --max-time 6 "$URL")"; then
  echo "✗ 无法连接 $HOST:$PORT — 魔方服务未启动? 先运行: ./启动魔方键盘.sh" >&2
  exit 1
fi
if [ "$FMT" = json ]; then echo "$OUT" | python3 -m json.tool 2>/dev/null || echo "$OUT"; else echo "$OUT"; fi
