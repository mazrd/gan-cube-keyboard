# 📦 信息包 (Info Package)

把手势标记的方块（含**全部嵌套子体**）打包成一份结构化文档，投递到 **dsh 方块下的指定会话**里执行。

## 用法（两步）

```
① L'L + UD  (LL + 数字9)      ← 在任意方块上按一次: 📌 标记为「信息包」
                                (再按一次同一方块 = 取消标记)
② 导航到 dsh 方块 → 某会话 → 「📦 信息包」  ← 投递到该会话执行
```

标记成功后左上角出现紫色徽章 `📦 F2 os · 471块`，随时知道当前标记的是哪块。

| 手势 / 动作 | 说明 |
|---|---|
| `L'L` + `UD` (LL+9) | 📌 **标记 / 取消标记**当前方块为信息包（不发送） |
| dsh 会话方块 → `📦 信息包` | 把标记的包投递到**本会话**（+ 自动把网页切到该会话） |
| 动作 `#package` | 立刻打包当前块并投递到默认会话（不走标记，快捷方式） |
| 动作 `#package:preview` | 只生成并弹提示，不发送 |
| ⚙ 功能 → 📦 发送信息包 / 📦 预览信息包 | 同上（能力库方块） |

> `LL` 家族：1-3 清除 · 4 标记源 · 5 交换 · 6 文件表 · 7 爆炸图 · 8 截图 · **9 信息包**

标记是**快照**：按下标记的那一刻就把包构建好存在服务端，之后移动/编辑方块都不影响它，可反复投递到多个会话。

## HTTP API

```bash
# 标记 / 查看 / 取消
curl -X POST localhost:8765/api/package/mark -d '{"path":[{"face":"F","block":2}]}' -H 'Content-Type: application/json'
curl localhost:8765/api/package/mark
curl -X POST localhost:8765/api/package/mark -d '{"clear":true}' -H 'Content-Type: application/json'

# 预览 (不发送)
curl 'localhost:8765/api/package/preview?face=F&block=2'
curl 'localhost:8765/api/package/preview?face=F&block=2&json=1'

# 投递到指定 dsh 会话 (= dsh 会话方块里「📦 信息包」做的事)
curl -X POST 'localhost:8765/api/dsh/s/<session-id>/package'

# 直接发送 (自动找/建会话)
curl -X POST localhost:8765/api/package/send -d '{"face":"F","block":2}' -H 'Content-Type: application/json'

# 配置
curl localhost:8765/api/package/config
curl -X POST localhost:8765/api/package/config -d '{"jumpOnSend":false}' -H 'Content-Type: application/json'
```

## 配置

### `config.json` → `agentPackage`

| 键 | 默认 | 说明 |
|---|---|---|
| `endpoint` | `http://127.0.0.1:3080/` | Agent 端点（dsh web） |
| `mode` | `dsh` | `dsh` = 原生 dsh 会话（能取回回答）; `http` = 直接 POST 到 endpoint |
| `session` | `''` | 默认会话标题/ID；留空 = 找/建 `🧊 魔方信息包` |
| `reuse` | `true` | 命中会话时复用 |
| `timeoutMs` | `180000` | 等待 Agent 回答超时 |
| `saveLocal` | `true` | 留档到 `exports/packages/` |
| `jumpOnSend` | `true` | 投递后自动把网页切到该会话 |
| `maxDepth` / `maxBlocks` | `12` / `2000` | 递归深度 / 块数上限 |
| `includeJson` | `false` | 是否附 JSON 明细（默认**不附**，正文只有 块内容+动作） |
| `prompt` | (见下) | 发给 Agent 的执行指令（正文最前面） |

### `config.json` → `dshWebUrl`

dsh 网页地址，默认 `http://127.0.0.1:3080/`。

**端口自适应**：`dshEnsureWeb()` 依次探测 `dshWebUrl` → `agentPackage.endpoint` → `3080` → `8790`，取第一个活着的。dsh web 默认端口 `3080`，旧版 `8790` 也兼容（`DSH_WEB.candidates`）。

## 发送的全文结构

```
<执行提示词>  ← 按块内容与动作逐块执行 (可配置 agentPackage.prompt)
---
# 📦 魔方信息包
| 来源树 / 位置 / 方块 / 动作 / 规模 / 时间 |
## 结构
爱好 [action]  action=爱好   ← 当前块
└ 魔方管理器 [action]  action=魔方管理器
  └ 设计 [action]  action=设计
    └ 一切皆方块 [action]  action=一切皆方块
    …(只有 标签+类型+动作, 无 JSON)
```

默认提示词（`config.json → agentPackage.prompt`）：

> 这是我在 3D 魔方键盘中选中的方块及其全部子体（信息包），请把它当作任务清单：按每块的「内容(标签)」和「动作(action=)」自顶向下逐块理解并【执行】。动作约定：纯文本=作为指令执行/输入；/api/...=本机接口(前缀 http://localhost:8765)；!名称=Shell 脚本；#sound:xx=播放音效；#image:xx=展示图片；#goto:路径=魔方内跳转。缩进表示子体（子任务）。全部执行完后，逐块简短汇报结果。

## 包内容（本地留档）

```
# 📦 魔方信息包
| 来源树 | 3D树 · 根 `os` |
| 位置   | `F2` (面 F · 第 2 块) |
| 方块   | **os** · 类型 folder |
| 规模   | 471 块 (含子体 105 个, 最深 5 层) |

> <prompt>

## 结构
os [folder] 子体x1  ← 当前块
└ terminal [folder] action=/api/terminal 子体x2
  └ 🖥cif [folder] action=/api/terminal/s/cif 子体x5
    └ …

## 明细 (JSON)     ← 默认不附 (includeJson=true 才有)
```

每块字段：`path · depth · label · kind · action · sound · image · link · attrs · hasSub · kids`

## 行为

1. 手势 `LL+9` → 服务端用**权威导航状态**取当前块 → 递归展开 → 构建包 → **存为标记**
2. 广播 `pkg-mark` → 客户端左上角徽章 `📦 <路径> <标签> · N块`
3. 在 dsh 会话方块执行 `📦 信息包` → `POST /api/dsh/s/<sid>/package`
4. 服务端：取标记包 → 本地留档 → `session.prompt` 投递 → 后台轮询回答
5. 广播 `pkg-answer` / `pkg-error` → toast
6. `jumpOnSend` → CDP 把 dsh 网页切到该会话（只复用/新建**目标端口**的标签，不动其它标签）

## dsh 网页跳转 (`/api/dsh/s/<sid>/open`)

- 端口无关：只认 `DSH_WEB.port`（自适应）的标签；没有就**新开**一个，不劫持别的标签
- 跳转前确保 CDP 可用（`browserEnsureCdp()`，会自动拉起 `--remote-debugging-port=9222` 的 Chrome）
- 跳转方式：`localStorage['dsh.sessions.current'] = {sessionId}` → `location.reload()` → `Target.activateTarget`

## 实现位置

- `lib/cube-navigator.js` — `awaitLL` 数字 9 → `event: 'mark-package'`
- `server.js`
  - `buildInfoPackage()` / `pkgToMarkdown()` / `collectPkgBlocks()` / `deliverInfoPackage()` / `__pkgSendHook`
  - `pkgMark` — 标记状态（含构建好的包快照）
  - `DSH_WEB` / `dshWebUp()` / `dshEnsureWeb()` / `dshWebCandidates()` / `dshWebBase()` — 端口自适应
  - `navExecuteEmit()` — `#package` 前缀拦截（`/nav-enter` 与 `/nav-move` 共用）
  - `applyDshSubtree()` — 每个会话下加「📦 信息包」命令方块
  - API：`/api/package/{preview,send,config,mark}`、`/api/dsh/s/<sid>/{open,package}`
- `binder.html` + `lib/binder/cube3d.js` — `#pkg-badge` 徽章、`setPkgBadge()`、`pkg-mark/pkg-sent/pkg-answer/pkg-error` toast
- `capabilities.json` — ⚙ 功能 → 📦 发送信息包 / 📦 预览信息包


## 📍 无 ID 会话动作 (`/api/dsh/here/<指令>`)

dsh 会话下的命令方块（📦 信息包 / 打开 / 问答 / 摘要 / 导出）**不再内嵌会话 ID**：

```
旧: /api/dsh/s/session-<id>…/summary   ← ID 写死, 换会话就失效
新: /api/dsh/here/summary                    ← 执行时回溯「当前所在会话」
```

- 回溯规则：从树根沿当前导航路径向下走，取**最深一个** `action=/api/dsh/s/<sid>` 的方块作为所在会话
- 旧式带 ID 的动作**继续可用**（向后兼容）
- 不在会话子树内执行 → 报错提示

### 提示词方块（可搬运复用）

任意块绑 `action = /api/dsh/here/<任意指令>` 即成「提示词方块」——指令就是 URL 里的 op。放到哪个会话的子体下，就发给哪个会话；可随意复制 / 导出 / 从文件树载入。

已预置 3 组提示词库（文件表 → `提示词` 分组，载入到会话子体下的任意方块即可）：

| 文件 | 内容 |
|---|---|
| `exports/prompts-1.json` 📝 提示词-通用 | 总结要点 / 翻译成英文 / 继续 / 更详细 / 换个说法 / 列步骤 / 表格化 / 找风险 / 一句话 |
| `exports/prompts-2.json` 📝 提示词-编程 | 解释代码 / 找Bug / 优化建议 / 加注释 / 写测试 / 重构 / 挑简化 |
| `exports/prompts-3.json` 📝 提示词-写作 | 扩写 / 缩写 / 口语化 / 检查错字 / 起标题 / 换风格 |

自造：选中块 → 🎤 附加行为 输入 `/api/dsh/here/你的指令` → 导出成文件 → 登记进文件表。
