#!/usr/bin/env bash
# 🔔 桌面通知 (notify-send)
MSG="${1:-方块键盘}"
command -v notify-send >/dev/null 2>&1 && notify-send "🤖 $MSG" "$(date '+%H:%M:%S')" || echo "$MSG $(date '+%H:%M:%S')"
