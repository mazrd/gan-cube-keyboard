#!/usr/bin/env bash
# 🔒 锁屏
command -v loginctl >/dev/null 2>&1 && loginctl lock-session || \
  (command -v gnome-screensaver-command >/dev/null 2>&1 && gnome-screensaver-command -l) || echo "锁屏不可用"
