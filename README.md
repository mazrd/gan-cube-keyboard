# 🧊 GAN 魔方键盘 · GAN Cube Keyboard

把实体 GAN 魔方当成键盘/遥控器：**转魔方 = 操作电脑**，并且可以作为 DeepSeek Harness 的右侧边栏插件使用。

> **型号适配：当前只适配 GAN12 UI（GAN12ui / GAN12uiFp2）**，其它 GAN 型号尚未适配。

---

## 仓库结构

| 目录 | 说明 |
|---|---|
| `gan3d-1.1/` | 魔方键盘本体：Node.js 服务（`server.js`）+ 浏览器控制页（`binder.html`）+ BLE 桥（`gan-ble.py`） |
| `gan3d-dsh-plugin/` | DeepSeek Harness 右侧边栏插件（外壳 + 服务托管） |

## 环境要求

- **Node.js**（实测 v24）
- **Python 3** + `pip install bleak`（BLE 连接魔方）
- **Windows 10/11**（本次适配主路径；Linux/X11 脚本保留）
- 蓝牙适配器 + **GAN12 UI** 魔方

## 快速开始（Windows）

```bat
pip install bleak
cd gan3d-1.1
启动魔方键盘.bat                 :: 一键启动（清进程 + 起服务 + 连 BLE + 开页面）
启动魔方键盘.bat AA:BB:CC:DD:EE:FF   :: 指定魔方 MAC
停止魔方键盘.bat                  :: 停止
```

然后打开 <http://localhost:8765/binder.html>。

- `config.json` 是模板配置，**`mac` / `defaultMac` / `deviceModels` 均为空**。
  在页面底栏的输入框里填入你自己的魔方 MAC（`AA:BB:CC:DD:EE:FF` 格式），点「连接」即可，会自动写入 `config.json`。
- 主树 `cube-tree.json` 首次启动会根据 `config.json` 里的手势自动生成；个人树文件请勿提交（已在 `.gitignore`）。
- 手势说明见 [`gan3d-1.1/docs/gestures.md`](gan3d-1.1/docs/gestures.md)。

## Linux / X11

```bash
cd gan3d-1.1
./启动魔方键盘.sh
./启动魔方键盘.sh AA:BB:CC:DD:EE:FF
./停止魔方键盘.sh
```

## DeepSeek Harness 侧边栏插件

`gan3d-dsh-plugin/` 只负责「在右侧边栏显示控制页 + 自动拉起/回收本地服务」，**不包含魔方键盘本体**。

1. 先把本仓库的 `gan3d-1.1/` 放到本机某个目录（例如 `D:\gan3d-1.1`）；
2. 安装插件——**不需要 npm 账号**，直接从 GitHub 安装（插件在本仓库的 monorepo 子目录里）：
   ```bash
   dsh plugin --profile <你的profile> add "github:mazrd/gan-cube-keyboard#main&path:/gan3d-dsh-plugin"
   ```
   （PowerShell 里要给整个参数加引号，`&` 是它的特殊字符；也可以在 DSH 桌面端「设置 → 插件」里从 GitHub 添加）
   或本地 link 安装（开发用）：在 profile 的 `package.json` 里加 `"@local/gan-cube-keyboard": "link:<本仓库路径>/gan3d-dsh-plugin"`。
3. 在插件配置里把 **`cubeDir` 设为 `gan3d-1.1` 的绝对路径**（必填）；
4. 可选：`startBle: true` 让插件顺带启动 BLE 监听；默认关闭，建议用启动脚本。

插件详情见 [`gan3d-dsh-plugin/docs/DETAIL.md`](gan3d-dsh-plugin/docs/DETAIL.md)。

## 文档

- [`docs/OPERATIONS.md`](docs/OPERATIONS.md) — 操作文档（启动/停止 · 悬浮窗 · 数据文件 · 门禁）

- [`gan3d-1.1/README.md`](gan3d-1.1/README.md) — 功能总览、架构、各平台适配
- [`gan3d-1.1/docs/gestures.md`](gan3d-1.1/docs/gestures.md) — 手势表
- [`gan3d-1.1/docs/block-model.md`](gan3d-1.1/docs/block-model.md) — 方块模型（`action` 约定）
- [`gan3d-1.1/docs/mcp.md`](gan3d-1.1/docs/mcp.md) — MCP 接入
- [`gan3d-1.1/docs/发布到插件市场.md`](gan3d-1.1/docs/发布到插件市场.md) — 提交到 DSH 插件市场的步骤

## 隐私说明

本仓库已做脱敏：

- 不含任何真实设备 MAC、个人树数据、个人词表、个人书签或使用统计；
- 代码里的硬编码 MAC 已改为占位或从 `config.json` / 命令行参数读取；
- 个人路径已改为 `os.homedir()` / `~` / 占位符。

## 许可

本仓库未附带许可证文件。使用/分发前请先与作者确认。
