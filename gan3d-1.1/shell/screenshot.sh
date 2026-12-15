#!/usr/bin/env bash
# 📸 截图到 ~/Pictures
OUT="$HOME/Pictures/cube-$(date +%Y%m%d-%H%M%S).png"
mkdir -p "$HOME/Pictures"
if command -v gnome-screenshot >/dev/null 2>&1; then gnome-screenshot -f "$OUT"
elif command -v scrot >/dev/null 2>&1; then scrot "$OUT"
elif command -v import >/dev/null 2>&1; then import -window root "$OUT"
else echo "无截图工具"; exit 1; fi
echo "$OUT"
