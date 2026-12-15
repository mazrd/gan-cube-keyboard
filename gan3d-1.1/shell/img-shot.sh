#!/usr/bin/env bash
# 🖼📸 截屏 → 直接进图库 (可在方块上一键显示当前屏幕)
OUT="$HOME/Pictures/cube-shot-$(date +%Y%m%d-%H%M%S).png"
mkdir -p "$HOME/Pictures"
if command -v gnome-screenshot >/dev/null 2>&1; then gnome-screenshot -f "$OUT"
elif command -v scrot >/dev/null 2>&1; then scrot "$OUT"
elif command -v import >/dev/null 2>&1; then import -window root "$OUT"
else echo "无截图工具"; exit 1; fi
curl -s -X POST http://localhost:8765/api/image/import -H 'Content-Type: application/json' \
  -d "$(python3 -c "import json,sys;print(json.dumps({'from':sys.argv[1]}))" "$OUT")"
echo
