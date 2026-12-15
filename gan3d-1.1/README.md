# 🧊 GAN 魔方键盘

把实体 GAN 魔方当成键盘/遥控器：**转魔方 = 操作电脑**。
6 面 × 9 格 = 54 个方块，层层可下钻，每个方块可绑按键、脚本、API、音效或子体。

一句话：**一切皆方块**——一份 JSON 树就是一份能力包，换树即换能力。

> **型号适配：当前只适配 GAN12 UI（GAN12ui / GAN12uiFp2）**，其它 GAN 型号尚未适配。

---

## 核心功能

| 功能 | 说明 |
|---|---|
| 🎛 **魔方即键盘** | BLE 连接实体魔方，每步转动映射为手势，触发按键/动作 |
| 🧩 **3D 方块树** | 54 格 × 无限层；每块可为 `folder / action / mode / link` |
| ⚡ **多后端执行** | 一个 `action` 字段可指向：按键、`=文本`、`!脚本`、`/api`、`#goto:`、`#sound:`、`__内部操作__` |
| 🗂 **三类树** | 3D 真树（持久化）+ 词汇树 + 文件树，可嵌套挂载、栈式返回 |
| 🎵 **音效 DJ** | 预置 22 个合成音效，选中方块即播放（pad 手感） |
| 🖼 **图库** | 图片绑定到方块，手势/点击即展示 |
| 📄 **文件取词** | 输入文件路径 → 提取词汇写成方块子体，下钻选词即输入 |
| 📦 **信息包** | 把手势标记的方块（含全部子体）打包投递给 Agent 会话执行 |
| 🧠 **Agent 联动** | 一键投递到 DeepSeek Harness 会话并回收回答（toast 提示） |
| 🌐 **外部视角** | 直接读取 Emacs 缓冲区/窗口、Chrome 标签页、DSH 会话，做成方块 |
| 🔗 **能力库** | 丢一个 `.sh` / `.wav` / 图片进目录即自动变成方块，无需改代码 |

---

## 快速开始

### Windows 🪟

```bat
启动魔方键盘.bat                    :: 一键启动 (清进程 + 起服务 + 连 BLE + 开页面)
启动魔方键盘.bat AA:BB:CC:DD:EE:FF  :: 指定魔方 MAC
停止魔方键盘.bat                    :: 停止
```

- 依赖：`Node.js` + `Python 3`（`pip install bleak`）
- 按键注入：常驻 PowerShell 桥（`keybd_event` + `SendKeys`，全键支持含 Win 键）
- BLE：[bleak](https://github.com/hbldh/bleak) 原生 Windows 蓝牙（无需 BlueZ）
- 日志：`%TEMP%\gan-server.log` · `%TEMP%\gan-ble.log`
- 能力脚本：`shell\*.ps1`（对应 Linux 版 `shell\*.sh`）

### Linux / X11

```bash
./启动魔方键盘.sh              # 一键启动（清进程 + 起服务 + 连 BLE + 开页面）
./启动魔方键盘.sh AA:BB:CC:DD:EE:FF   # 指定魔方 MAC
./停止魔方键盘.sh              # 停止
```

- 控制页面：<http://localhost:8765/binder.html>
- 日志：Linux `/tmp/gan-server.log` · `/tmp/gan-ble.log`；Windows `%TEMP%\` 下同名

> 🔊 浏览器限制：BLE 手势不算 DOM 手势，需先点一次页面解锁音频（右下角徽章会提示并补播）。

---

## 平台适配架构 🪟

Linux 专属能力已抽象进 **`lib/platform.js`**，server.js / key-executor 按平台自动路由：

| 能力 | Linux/X11 | Windows |
|---|---|---|
| 按键/组合键 | 常驻 `xdotool` 连接 | 常驻 PowerShell 桥 (`keybd_event`, lib/win-keys.ps1) |
| 文本输入 | `xdotool type` | `SendKeys`（Unicode，base64 传输防编码错乱） |
| BLE | (gan-ble.py 统一用 bleak，跨平台) | 同左 |
| 进程探测/杀 | `pgrep` / `pkill` | `Get-Process` / `Get-CimInstance` |
| 窗口列表/激活 | `xdotool search/windowactivate` | `EnumWindows` / `SetForegroundWindow` (win-enumwin.ps1 / win-activate.ps1) |
| 截图 | ImageMagick `import` | GDI+ `CopyFromScreen` / `PrintWindow` (win-shot.ps1) |
| 语音 | `espeak-ng \| aplay` | `System.Speech`（自动选中文嗓音） |
| 通知 | `notify-send` | 气泡托盘 (win-notify.ps1) |
| 锁屏 | `loginctl lock-session` | `rundll32 user32.dll,LockWorkStation` |
| 能力脚本 | `shell/*.sh` (bash) | `shell/*.ps1` (PowerShell) |
| 浏览器 CDP | `/usr/bin/google-chrome` | 自动探测 chrome.exe / msedge.exe |
| BLE 状态 | `systemctl` + `bluetoothctl` | 进程探测 + 心跳 (`POST /ble-heartbeat`) |

tmux 终端树 / Emacs 集成在 Windows 上自动降级（不可用即显示"无会话"），不影响核心魔方导航与按键。

---

## 常用手势

| 手势 | 作用 |
|---|---|
| 选面 → 选块 | 选中方块（带音效则立即播放） |
| `RR'1` / 3D 点击 | 执行：链接跳转 → action 后端 → 下钻 |
| `RR'2` / `RR'3` / `RR'4` | 下钻 / 返回上层 / 回根 |
| `L'L` + `1~9` | 清除 · 标记源 · 交换 · 文件表 · 爆炸图 · 截图 · **信息包** |
| `R'R` + `7 / 8 / 9` | 绑定树 · 标记链接目标 · 设为链接 |
| `RR'DD` / `L'LDD'` | 保存能力包 / 打开文件树 |

---

## 目录速览

```
server.js            HTTP + WebSocket 服务，动作分发与树管理
gan-ble.py           BLE 魔方连接，解析转动
lib/cube-navigator.js 手势状态机与导航核心
lib/cube-protocol.js  转动协议解析
lib/binder/reader.js  📄 分页阅读器 (一次一屏 · 前一页/下一页)
mcp/cube3d-mcp.js    🔌 cube3d MCP 服务器 (Agent 下钻方块树)
shell/cube-expand.sh  CLI 展开方块 (与 MCP 等价)
binder.html          控制页面（3D 视图 + 徽章 + toast + 阅读器）
capabilities.json    能力库声明（分组 / 音效 / 图库 / 脚本 / API）
cube-tree.json       3D 树持久化数据
config.json          端口、手势、Agent 端点等配置
docs/                方块模型、信息包、MCP 等实现文档
shell/  sounds/  images/   脚本 / 音效 / 图片资源
exports/             能力包与信息包留档
```

---

## 扩展方式

- **加脚本**：往 `shell/` 丢一个 `.sh`（Linux）或 `.ps1`（Windows）
- **加音效**：往 `sounds/` 丢 `.wav` 并登记 `index.json`
- **加能力组**：编辑 `capabilities.json`
- **加执行后端**：在 `server.js` 的 `navExecuteEmit()` 加一个分支
- **接 Agent**：注册 `mcp/cube3d-mcp.js` 到 MCP 客户端（见 `docs/mcp.md`）；Agent 回答点 toast 或执行 `__pager__` 方块 → 分页阅读（前一页/下一页）

详见 `docs/block-model.md`（方块模型）、`docs/info-package.md`（信息包）、`docs/mcp.md`（MCP）与 `docs/file-vocab.md`（文件取词）。

## Windows 适配文件清单 🪟

```
lib/platform.js            平台抽象层 (所有 OS 差异的单一收口)
lib/win-keys.ps1           常驻按键桥 (GK 组合键 / GT 文本 / GW 激活窗口)
lib/win-enumwin.ps1        EnumWindows 窗口枚举
lib/win-activate.ps1       窗口激活 / 前台窗口标题
lib/win-shot.ps1           截图 (全屏 CopyFromScreen / 窗口 PrintWindow)
lib/win-speak.ps1          TTS 朗读 (System.Speech)
lib/win-notify.ps1         桌面气泡通知
shell/*.ps1                能力脚本 Windows 版 (beep/say/notify/lock/screenshot/git-status/img-*)
启动魔方键盘.bat/.ps1      Windows 一键启动
停止魔方键盘.bat/.ps1      Windows 一键停止
gan-ble.py                 BLE 监听 (bleak 跨平台, 替代 BlueZ D-Bus)
```
