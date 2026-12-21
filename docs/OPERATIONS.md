# 📘 操作文档 · Operations Guide

GAN 魔方键盘（GAN Cube Keyboard）的运行、维护、数据文件与门禁说明。

## 1. 组件与端口

| 组件 | 入口 | 说明 |
|---|---|---|
| 主服务 `gan3d-1.1/server.js` | http://127.0.0.1:8765/（HTTP + WS `/ws`） | 手势引擎、3D 树、按键执行、浮窗设置 API |
| 管理面板 `gan3d-1.1/admin_panel.py` | http://127.0.0.1:8766/ | 状态 / 启动 / 停止 / 重启 / 浮窗外观（大小、透明度） |
| 系统悬浮窗（Electron） | 控制口 http://127.0.0.1:8767/ | 无边框透明置顶 3D 魔方；加载 `http://127.0.0.1:8765/binder.html?ov=1` |
| BLE 桥 `gan3d-1.1/gan-ble.py` | — | 读取 GAN12 UI 魔方，把转动发到 server |

## 2. 安装

```bat
pip install bleak
cd gan3d-1.1\overlay-electron
npm install electron
```

- 实测 Electron 45.8.1。若 Electron 二进制下载不动：
  `set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 然后 `node node_modules\electron\install.js`
- ⚠️ 环境变量 `ELECTRON_RUN_AS_NODE` 必须**未设置**（=1 时 Electron 会以纯 Node 运行，`app` undefined）。
  管理面板 / DSH 插件启动 Electron 时已自动把该变量从 env 中删除。

## 3. 启动 / 停止 / 重启

- Windows：`gan3d-1.1\启动魔方键盘.bat`、`停止魔方键盘.bat`、`启动后台管理.bat`
- Linux / X11：`./启动魔方键盘.sh`、`./停止魔方键盘.sh`
- 管理面板 http://127.0.0.1:8766/ 的按钮：server start/stop/restart；系统悬浮窗 start/stop/toggle。
- 管理面板的等价 HTTP（POST JSON）：

```powershell
curl -X POST http://127.0.0.1:8766/api/action -H "Content-Type: application/json" -d "{\"action\":\"server-restart\"}"
# action: server-start | server-stop | server-restart | ble-restart
#         overlaywin-start | overlaywin-stop | overlaywin-toggle | overlay-toggle
```

- 改完 `server.js` 等代码 → 必须 `server-restart` 才生效（server 只在启动时加载代码/树）。

## 4. 系统悬浮窗（3D 魔方）

- 显隐手势：`R' R D' D'`（= R'R+8）→ 广播 `toggle-overlay`
- **左键拖拽**：页面 `POST 8767/drag` → 主进程每 8ms 轮询 `screen.getCursorScreenPoint()` → `win.setBounds(...)` → 松手 `POST 8767/dragend` 并写 `overlay-position.json`
- **右键拖拽** → 旋转魔方视角；**左键单击** → 选中方块
- **调大小 / 透明度**：管理面板 →「🎚 浮窗外观」滑块 → 💾 应用，
  或 `POST http://127.0.0.1:8765/api/overlay/settings` body `{"size":0.5,"opacity":0.76}`
  - `size` 相对 760×780 的缩放（默认 0.34）；`opacity` 是 `#cube-panel` 的不透明度（默认 0.88）
  - 改 `size` 会清掉已拖拽位置 → 回屏幕中央；`opacity` 只改透明不改位置
- 悬浮窗控制口 8767：
  - `GET /state` → `{ok,visible,size,opacity,pos,pid,hwnd}`；`GET /ping`
  - `POST /show` `/hide` `/toggle` `/reload` `/quit` `/drag` `/dragend`
- **拖不动但窗口还在 → 先重载页面（不用重启）**：`/state` 有响应、`POST 8767/drag` 有 log，但拖拽没反应 → 是渲染页的鼠标监听卡住了。`POST http://127.0.0.1:8767/reload` 重载 `binder.html?ov=1` 即可恢复（窗口尺寸/透明度不变），重载后再试拖拽即可：

```powershell
curl -X POST http://127.0.0.1:8767/reload
```

- **卡死 / 重载后仍拖不动 → 重启悬浮窗**：管理面板「系统悬浮窗 → ■ 停止 → ▶ 启动」，或：

```powershell
curl -X POST http://127.0.0.1:8767/quit
curl -X POST http://127.0.0.1:8766/api/action -H "Content-Type: application/json" -d "{\"action\":\"overlaywin-start\"}"
```

- 已知坑（勿改回去）：
  - 旧 pywebview 壳 `overlay_window.py` 的透明窗口会变白底 → 现主路径是 Electron 壳 `overlay-electron/`；`overlay_window.py` 仅兜底保留
  - Electron `win.setPosition` 在 125% DPI 下会让窗口越拖越大 → 拖拽必须用 `setBounds` + 固定 `winSize()`（见 `main.js` 注释）

## 5. 数据文件

### 运行时状态（本机数据，.gitignore，不入库；模板 `*.example.json`）

| 文件 | 内容 | 缺省行为 |
|---|---|---|
| overlay-settings.json | `{size, opacity}` | 默认 0.34 / 0.88 |
| overlay-position.json | `{x,y}` 上次拖拽位置 | 回屏幕中央 |
| bookmarks.json / bookmarks-state.json | 方块书签 | 空 |
| file-table.json | 文件表 | `[]` |
| slot-groups.json | 槽位子体分组 | `{}` |
| action-library-extra.json | 用户扩展动作 | `{}` |
| cube-tree.json | 主树（个人数据） | 按 config gestures 生成 |
| config.json | 本机配置（已脱敏，mac 为空，页面底栏填 MAC 后写入） | — |
| nav-memory.json / buffer-nav-memory.json | 导航光标记忆 | — |
| vocab-usage.json / buffers-state.json / workspace.json | 词汇统计 / 缓冲区 / 工作区 | — |

首次使用可复制模板（可选，缺失时程序用默认值）：

```bat
cd gan3d-1.1
copy overlay-settings.example.json overlay-settings.json
```

### 预置内容（入库）

`capabilities.json` / `commands.json` / `rules.json` / `vars.json` / `new-3d-tree.json` / `exports/dsh-*.json` / `images/index.json` / `sounds/index.json`

## 6. 门禁

```bash
node tools/repo-gate.js     # 在仓库根执行；退出码 0 = 全绿
```

CI（可选）：仓库当前用于推送的 OAuth token 缺 `workflow` scope，`.github/workflows/gate.yml` 暂未入库；
要启用 Actions，在仓库里添加 `.github/workflows/gate.yml`：

```yaml
name: repo-gate
on: [push, pull_request]
jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '24' }
      - run: node tools/repo-gate.js
```

检查项：必需文件存在、全部 JSON 可解析、全部 JS `node --check`、Python `py_compile`（有 python 时）、
运行时状态文件没有被 git 跟踪、`*.example.json` 模板存在、关键特性锚点（overlay 设置 API、Electron 透明/拖拽、
`!openurl` / `!tab` …）、无 node_modules、无超大文件、无内部域名泄露。

## 7. 提交

```bash
git add -A && git commit -m "..." && git push origin main
```

GitHub: https://github.com/mazrd/gan-cube-keyboard （`main`）
只提交代码 / 文档 / 模板；运行时状态文件不要 `git add -f`。

## 8. 备份与恢复

- `cube-tree.json.bak-*` 是树编辑自动备份（已 gitignore）
- 恢复：把备份拷回 `cube-tree.json` → 管理面板 `server-restart`
