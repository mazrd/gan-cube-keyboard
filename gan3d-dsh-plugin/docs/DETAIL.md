# GAN 魔方键盘 · DeepSeek Harness 插件

把 [gan3d](http://127.0.0.1:8765/binder.html) 魔方键盘接入 DeepSeek Harness：激活插件时自动拉起本地 gan3d 服务，并在 Windows 上拉起系统级 3D 魔方悬浮窗（Electron 透明置顶窗口，只显示 3D 魔方）；同时承接 DSH 的会话切换与「当前会话」上报。

> **型号限制：当前只适配 GAN12 UI（GAN12ui / GAN12uiFp2）**，其它 GAN 型号尚未适配。
> 本插件不包含魔方键盘本体：需要先在本机安装 gan3d 魔方键盘项目（含 server.js / binder.html / gan-ble.py / overlay-electron/），并在插件配置里把 `cubeDir` 指向该项目目录（详见下文「配置」）。

## 功能

- **服务托管**：插件激活时检测 8765 端口，没有服务就拉起 `node server.js`；卸载时只回收自己拉起的进程（你手动用 `启动魔方键盘.bat` 启动的不受影响）。
- **系统级悬浮窗**：检测 8767 控制口，未运行则拉起 `overlay-electron/`（Electron 无边框透明置顶窗口，加载 `binder.html?ov=1`）。手势 `R' R D' D'`（R'R+8）显示/隐藏；左键拖拽移动、右键拖拽转视角、左键单击选块；大小 / 透明度在后台管理面板（8766）「浮窗外观」里调。
- **BLE 可选托管**：配置 `startBle: true` 时连带启动 `gan-ble.py`（需要蓝牙适配器与魔方在线；默认关闭，建议继续用启动脚本）。
- **DSH 会话联动**：接收服务端广播的 `dsh-cycle` / `dsh-open` 切换 DSH 会话；把当前 sessionId 上报 `/api/dsh/current`（常用信息「当前会话」读它）。
- **焦点交还**：执行方块打字前把焦点从 iframe 交还给 DSH 输入框。
- 调试：`window.__ganCubeOverlay.toggle()` / `.set(true|false)` 可切换页面内的调试浮层（shell.overlay，平时不显示）。

## 配置（编辑 ~/.dsh 里的 cordis.patch.yml 或插件行 config）

| 键 | 默认 | 说明 |
|---|---|---|
| `cubeDir` | （必填，无默认值） | 魔方键盘项目目录（server.js 所在处） |
| `port` | `8765` | 服务端口 |
| `autoStart` | `true` | 激活时自动启动服务 / 悬浮窗 |
| `startBle` | `false` | 连带启动 BLE 监听 |

## 使用

1. 在 DSH 里按魔方手势 **R' R D' D'**：屏幕中央出现透明背景的 3D 魔方（系统悬浮窗）；再按一次隐藏。
2. 转动魔方选中方块 → `RR'+1` 执行（与独立页面完全一致的手势）。
3. 也可直接在普通浏览器打开 <http://127.0.0.1:8765/binder.html> 使用完整页面。

## 限制

- 系统悬浮窗目前仅 Windows（Electron 透明窗口 + 私有控制口 8767）。
- 服务端口固定 8765（server.js 内部约定）；端口被其它程序占用时不自动启动。
- 仅连接本机已安装的 gan3d 项目（`cubeDir` 配置）。
