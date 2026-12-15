#!/usr/bin/env bash
# 🔊 蜂鸣 (优先 paplay, 退化到终端响铃)
if command -v paplay >/dev/null 2>&1 && [ -f /usr/share/sounds/freedesktop/stereo/complete.oga ]; then
  paplay /usr/share/sounds/freedesktop/stereo/complete.oga
elif command -v aplay >/dev/null 2>&1; then
  aplay -q /usr/share/sounds/alsa/Front_Center.wav 2>/dev/null
else
  printf '\a'
fi
