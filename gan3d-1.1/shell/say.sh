#!/usr/bin/env bash
# 🗣 语音朗读 (espeak-ng / espeak / spd-say)
TXT="${1:-你好，方块键盘}"
if command -v espeak-ng >/dev/null 2>&1; then espeak-ng -v zh "$TXT"
elif command -v espeak >/dev/null 2>&1; then espeak "$TXT"
elif command -v spd-say >/dev/null 2>&1; then spd-say "$TXT"
else echo "$TXT"; fi
