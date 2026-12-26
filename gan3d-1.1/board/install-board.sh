#!/bin/bash
# 在 adb 主板 (Ubuntu 22.04 aarch64) 上安装/更新 gan3d 的 systemd 服务
# 用法: sudo bash install-board.sh
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
cp "$DIR/gan3d-server.service" "$DIR/gan3d-ble.service" "$DIR/gan3d-ui.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable gan3d-server gan3d-ble gan3d-ui >/dev/null 2>&1 || true
systemctl restart gan3d-server gan3d-ble gan3d-ui
sleep 4
systemctl --no-pager --lines=0 status gan3d-server gan3d-ble gan3d-ui | grep -E 'Active|Main PID' || true
curl -s -m 5 -o /dev/null -w 'status http=%{http_code}\n' http://127.0.0.1:8765/status
