# 魔方键盘 → adb 主板适配 (5a6ff18d19a9b4ca)

主板: **teamhd** — RK3588 / aarch64, Ubuntu 22.04.4 LTS (glibc 2.35, Python 3.10.12), Xorg :0 + Xfce (1024×768), Chromium 已装, root (adb shell)。
无外网 (无默认路由) → 所有依赖从主机下载后用 adb push 上去。

## 已部署内容 (板上)

| 位置 | 内容 |
|---|---|
| `/opt/gan3d/` | 魔方键盘应用 (server.js + lib/ + binder.html + config/cube-tree 等数据, 172 文件 ~8MB) |
| `/opt/node20/` | Node v20.18.1 linux-arm64 (解压), 软链 `/usr/local/bin/node`, `/usr/local/bin/npm` |
| `/usr/local/lib/python3.10/dist-packages/` | bleak 0.11.0 (+ dbus-next 0.2.3 等) — 从 `/opt/gan3d/wheels/*.whl` 解压 |
| `/usr/bin/xdotool`, `libxdo3` | xdotool 1:3.20160805.1-4 (dpkg -i, 来自 mirrors.ustc.edu.cn ubuntu-ports) |
| `/etc/systemd/system/gan3d-*.service` | 3 个服务 (见下) |

## systemd 服务

- `gan3d-server.service` — `node /opt/gan3d/server.js`, cwd `/opt/gan3d`, **Environment=DISPLAY=:0** (key-executor 的常驻 xdotool 需要 DISPLAY, 缺了会 `[XSTREAM] Can't open display: (null)`), Restart=always
- `gan3d-ble.service` — `python3 -u /opt/gan3d/gan-ble.py D4:59:E4:C8:B1:6C`, Restart=always (5s)
- `gan3d-ui.service` — `chromium --no-sandbox --use-gl=egl --ignore-gpu-blocklist --start-maximized --app=http://127.0.0.1:8765/binder.html`, DISPLAY=:0, 等 server

```bash
systemctl status gan3d-server gan3d-ble gan3d-ui
journalctl -u gan3d-server -f      # 服务端日志
journalctl -u gan3d-ble -f         # BLE 日志 (Scanning… / Connected!)
systemctl restart gan3d-server
```
板内访问: `http://127.0.0.1:8765/binder.html`; 从 PC: `adb -s 5a6ff18d19a9b4ca forward tcp:8765 tcp:8765` 然后 `http://127.0.0.1:8765/...`

## 复现步骤 (从 Windows 主机)

1. 把 `gan3d-1.1` 打包(排除 overlay-electron/docs/exports/tools/__pycache__) push 到 `/opt/gan3d`。
2. Node: 下载 `node-v20.18.1-linux-arm64.tar.xz` → push → `tar -xf … --strip-components=1 -C /opt/node20`, 软链到 `/usr/local/bin`。
3. xdotool: 下载 `xdotool_3.20160805.1-4_arm64.deb` + `libxdo3_3.20160805.1-4_arm64.deb` → `dpkg -i`。
4. bleak: 主机 `pip download bleak --platform manylinux2014_aarch64 --python-version 3.10 --implementation cp --abi cp310 --only-binary=:all:` (+ `pip download dbus-next --no-deps`) → push `/opt/gan3d/wheels` → 板上 `python3 -c "import zipfile,glob; [zipfile.ZipFile(w).extractall('/usr/local/lib/python3.10/dist-packages') for w in glob.glob('/opt/gan3d/wheels/*.whl')]"`。
5. `sudo bash install-board.sh` (本目录) → 装 3 个 systemd 服务并启动。
6. 板上验证: `curl -s localhost:8765/status` 返 ok; `DISPLAY=:0 xdotool getactivewindow getwindowname` 可用; `xc` 窗口 "Agent 管理器 — 魔方手势绑定器" 出现。

## 注意 / 已知问题

- **只允许一边连魔方**: 部署后 Windows 侧的 gan-ble.py 已停 (`/api/action ble-stop`), 否则两边抢蓝牙连不上。
- 板载蓝牙: AIC8800 UART (hci0 3C:BE:8E:3E:87:98), `rfkill unblock bluetooth` 后 Powered yes。
  - 开机 dmesg 有 `hci0: command 0x1003 tx timeout`, 但 `bluetoothctl scan on` 可正常 Discovery started。
  - 若 `bluetoothctl devices` 为空 → 多半是魔方没在广播 (未唤醒/已休眠): Windows 上用 bleak 扫也看不到 (实测)。
  - 曾遇 `org.bluez.Error.InProgress` (scan 冲突) → `systemctl restart bluetooth` 后消失 (blueman-applet/tray 也在跑, 可能抢 discovery)。
- 板无外网, 不能 `apt install`; 依赖全离线推。
- 服务日志里有 `Failed to connect to bus: … DBUS_SESSION_BUS_ADDRESS …` (无害) 和 `[Claude] Created tmux session 'cif'` 反复出现 (板没装 tmux → tab-manager 的 ensure 轮询每几秒试一次, 无害但吵)。
- 板上没有 Electron/DSh 插件, 只跑 server+BLE+chromium 页面; 依赖 Windows 特有动作 (DSH 输入、win-keys 等) 的功能在板上无效。
