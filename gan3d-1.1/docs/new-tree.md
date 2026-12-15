# 🌳 新3D树（文件树文件的可编辑挂载）

> 🧩 **预置（统一架构）**：**一切皆方块**——文件树/词汇/能力库/快捷键/系统命令都是「根3D树方块的预置」：`action = /preset/files|vocab|caps|keys|cmds`，子体按来源**实时生成**（下钻时刷新）。
>
> - `⌨ /preset/keys` = 动作库（config.gestures）投影 → 块=快捷键，执行即输入；编辑走绑定模式 / `RR'8` 实时添加
> - `🔧 /preset/cmds` = 命令注册表（**commands.json 可配置**）→ 块动作 `__cmd:<原子序列>`，执行=逐原子回放，与物理手势**完全同路径**（广播/音效/记忆全一致），带回环保护
> - `🧊 /preset/tree`、`🌳 /preset/newtree` = **跳转型预置方块**：执行即直跳（3D树根 / 挂载·回新3D树），不生成子体
> - `📜 /preset/rules` = **规则表**（rules.json，系统的自举点）：规则可定义新动作前缀 / 新预置种类，能调用系统内部函数（挂树/跳模式/改树/注册新规则）→ **系统用自身规则构建和扩展自身**
> - `🔢 /preset/vars` = 变量表（**vars.json 可配置**：动态 13 + 静态自定义）→ 块动作 `#var:<key>` 执行时求值展示
>   **动作文本支持 `{key}` 插值**：`"{nickname}在{weekday}测试"` → `"魔方在星期五测试"`，`{label}` = 当前块标签 → **方块具有代码性质**
> - 功能的本质 = **跨层跳转（#goto: 链接, R'R+8/9）+ 方块**：任何命令/快捷键块都可链接到任何树层
> 主树 D 面：`D1 dsh · D2 🗂文件 · D3 📖词汇 · D4 ⚡能力 · D5 ⌨快捷键 · D6 🔧命令 · D7 🔢变量 · D8 🧊3D树 · D9 🌳新3D树` —— **整面即"配置层"**；⚙功能 里也有同名方块可绑到任意位置。
> - 文件预置里选文件 `RR'1` → 挂载为可编辑新3D树（`__ftload__` 已动作化，任意树内可用）
> - 词汇预置里拾取词：主树先 `LL+4` 标记目标 → 预置里选词 `LL+5` 交换（预置下次下钻自愈 → 等效复制）
> - 预置是只读投影：编辑走「挂载为可编辑新3D树」

新3D树 = **文件的可编辑挂载视图**：文件树里选一个文件 → 挂到新3D树 → 查看/编辑（实时回写源文件）→ `RR'1` 把块拾取到主树。**主树完全不受干扰**。系统是三种树形态：

```
📁 文件树 (L'LDD')  +  🧊 3D树 (主树)  +  🌳 新3D树 (RR'DD)
```

## 挂载 / 退出

| 手势 | 作用 |
|---|---|
| `RR'DD` | 挂载新3D树（上次挂载的文件；首次=词汇播种；再按一次 = 退出）|
| 文件树里 `RR'1` 某文件 | **把该文件挂载为可编辑的新3D树**（查看/编辑/拾取）|
| 文件树里 `RR'2` | **挂载为可编辑新3D树**（查看/编辑/拾取）|
| 新树内 `RR'1` 叶子块 | 拾取该块到主树目标（**完整 action/音效/图片/子体**）|
| 新树内 `RR'1` 文件夹块 | = 下钻（既定语义）；整块迁移用 `LL+4` 标记 + `LL+5` 交换 |
| `RR'3` / `RR'4` | 返回 / 回根 = 退出新3D树 |
| `R'R+D'D`（新树内）| **绑定模式**：选动作写入新树当前块 |
| `RR'1`（新树内叶子）| **拾取**：把当前块（含子体）绑回主树目标方块 |

首次挂载自动播种：**vocab-table.xlsx 的 20 组词汇 + 能力组**（⚙功能 / 🔊音效库 / 🖼图库 / 📜脚本库 / 📁文件表 / 🌐API），与旧词汇树布局一致（F4-F9）。

## 持久化与编辑

- 工作副本 `new-3d-tree.json`（记录 `{file: 来源文件, tree}`）；**编辑实时回写源文件**（`exports/xx.json`），文件树/其他读者看到的就是最新
- 编辑方式：
  - `R'R+D'D` 绑定模式 → 选动作 → 写入**新树当前块**（保留其原有子体）
  - 在新树内按 `L'LDD'` 挂文件树 → 载入文件 → 挂到**新树当前块**并留在新树
  - `📦 信息包` 标记（`L'L+UD`）在新树内 = 标记新树的当前块
- 拾取（`RR'1`）写入**主树**目标方块（= 挂载新树时所在的主树块），挂载的文件不变

## 与 3D 树行为一致（克隆语义）

- 光圈记忆独立分区（`vocab` 标签），层记忆跨挂载保留
- 嵌套：从新树内可挂文件树（`L'LDD'`）、进绑定树（`R'R+D'D`），退出后回到新树
- 写入归属：**导航器当前根 === 挂载的新树** 时才落盘到 `new-3d-tree.json`（拾取等回主树的操作不会污染）

## API

```bash
curl localhost:8765/api/newtree                 # {mounted, blocks, meta, file}
curl -X POST localhost:8765/api/newtree/reset   # 删除并重新播种 (从 vocab-table.xlsx)
```

## 实现要点（server.js）

- `NEW_TREE_PATH` / `__newTreeFile`（来源文件）/ `loadNewTree()` / `seedNewTreeFromVocab()`（xlsx 分组 + `buildCaps()` 能力组）/ `mountFileAsNewTree()` / `mountNewTree()`（服务端直挂）
- 文件树 `__ftload__` → `mountFileAsNewTree()`（原"载入到目标方块"改为可编辑挂载；拾取流程替代）
- `inNewTree()` / `newTreeCurPath()` / `popAboveNewTree()`（弹到新树之上、保持新树）
- `saveCubeTree()`：vocab 顶 + 根引用匹配 → 存新树；`__newTreeRoot` 归属判定防误存
- `currentTargetPath()`：新树内 = 新树当前块（文件树挂载目标 / 信息包标记）
- `/tree-enter`：从新树挂载 → `realSaved`=新树（锚点继承修正）
- 文件载入：`_anchorNew` → `popAboveNewTree()` + 广播 `newtree-updated`（留在新树）
- 客户端：`setTreeMode('vocab')` 标签 = 🌳 新3D树；`newtree-updated` → 刷新本地树


## 🔢 变量（vars）

- 动态（求值器白名单）：`time date datetime weekday week timestamp year month day hour minute host user cwd uptime port blocks`
- 静态（vars.json `static`，或 `POST /api/vars {key,value,label,group}` 设置）
- 动作文本插值：`{key}`（未知变量原样保留）；`{label}` = 执行块的标签
- API：`GET /api/vars`（含当前值）/ `POST /api/vars`（设置静态变量）
- 变量块执行（`#var:<key>`）= 求值展示（toast），随用随取永远最新


## ⤴ 魔方缓冲区切换（`LL'`+数字 = L → L' → 数字两动）

`LL'+1..9` = 切到左下角文件列表的第 N 个树文件（原「模式直跳」已停用）。

| 手势 | 缓冲区位 |
|---|---|
| `LL'+1` | 主树 `cube-tree.json` |
| `LL'+2` | 🌳 新3D树缓存 `new-3d-tree.json` |
| `LL'+3..9` | 家目录树 / 项目内树 / exports 快照（按文件名稳定排序）|

- 列表超过 9 个时，第 10 个起只能下拉选（选项里标「仅列表」）
- `🧊 3D树预置` / `🌳 新3D树预置` 方块执行 = 缓冲区 1 / 2（保留）
- 与旧 `LL`（L'→L）前缀（清除/交换/文件表…）不冲突：本前缀是 **L→L'**
- 接口: `GET /api/trees` / `POST /api/trees/open` / `POST /api/trees/import` / `POST /api/trees/export`


## 📜 规则引擎（自举 / Self-extension）

**规则 = 数据**（rules.json），**执行 = 调用系统内部标准库**（vm 沙箱，3s 超时）：

```json
{ "id": "stamp", "group": "自改", "label": "⏱ 盖时间戳",
  "on": { "kind": "action", "pattern": "^#stamp$" },
  "do": [{ "type": "eval", "code": "…调用 currentTargetPath/setSlot/saveCubeTree…" }] }
```

- `on.kind`：`action`（pattern 匹配动作，**优先于内置前缀**）｜`preset`（kindName = 新预置种类，**无需改代码**）
- `do` 操作：`eval`（标准库上下文）/ `api` / `atoms`（手势回放）/ `toast`
- **标准库**：cubeNavigator · mountNewTree · modeJump · applyPresetToSlot · buildPresetTree · saveCubeTree · evalVar/interpolateVars · readFileTable/buildCaps/readVocabGroups · **addRule/delRule**（规则可注册规则）
- 入口：`#rule:<id>` 显式 / 动作 pattern / `/preset/<规则种类>` / `POST /api/rules`（注册）/ `GET /api/rules?run=<id>`（运行）
- **运行中注册即时生效**（loadRules 每次现读）——系统在运行中扩展自身

内置示例：`#stamp` 盖时间戳（改树）· `#rev:文本` 反转 · `#snapshot` 树快照 · `/preset/health` 健康预置（规则定义的预置种类）


## 💘 内置 elisp 解释器（借鉴 Emacs，继承其可扩展性）

**Emacs 的本质 = Lisp 解释器 + 用 Lisp 写的编辑器**。魔方同理：

| Emacs | 魔方 |
|---|---|
| `init.el` / `.emacs` | **`cube-init.el`**（启动加载）|
| `defun` 的命令 | **defun 的函数 = 方块**（`action=#fn:名字`，`/preset/fns` 列出）|
| `M-:` eval | `#lisp:(...)` 内联求值 / `POST /api/elisp` |
| `message` 回显区 | **toast** |
| hooks | `(add-hook 'execute-hook (lambda (ctx) ...))` |
| defvar/setq 全局状态 | 解释器持久全局环境 |

- 解释器：`lib/elisp.js`（s-表达式 reader + eval；特殊形式 quote/if/cond/let/let*/setq/defun/lambda/while/when/unless/progn/and/or/interactive；内建 list/算术/字符串/format/mapcar/apply…；步数+深度防护）
- **桥接（elisp 名字 → 系统内部）**：`var / block-get / block-set / save-tree / cube-tree / mk-node / mode-jump / mount-new-tree / cube-goto / nav / ctx-path / toast / shell / emacs-eval(真 Emacs --batch) / add-rule-elisp / js-includes / get / put`
- 规则引擎新操作 `{type:'elisp'}`；`add-rule-elisp` 可用 elisp 注册新规则/新预置种类（运行中即时生效）
- API：`GET /api/elisp`（fns/hooks）、`?run=(...)`、`POST {code}`
- init 示例：`cube-hello`（变量问候）、`cube-stamp`（elisp 盖时间戳改树）、`cube-health-tree`（生成预置树）、`cube-rename-face`（批量改名）、execute-hook（音效播报）


## 🤖 pi agent 集成（自开发闭环）

**魔方即 I/O**：转动 = 输入，树方块 = 输出，系统用自己的界面开发自己。

```
L1 🤖 pi agent                    L2 🤖 pi 输出
   ├ 🤖 问 pi    (__piask__ 弹输入框)   ← 回答自动写成本子树
   ├ 🤖 带包问   (#pi:… 附上标记的信息包)
   ├ 📍 看输出   (#goto:L2)
   ├ 📊 状态     (/api/pi)
   └ 🔁 继续上次 (#pi:继续)
```

- 运行：`pi -p <任务> --session-id cube-keyboard`（项目目录、全工具权限、**会话持久**可多轮迭代；`stdio stdin=ignore` —— pi 会等 stdin EOF）
- **信息包联动**：`L'L+UD` 标记的组件包自动附在任务前（“根据当前已有的组件自开发”）
- 输出：回答逐行写成输出方块子树（≤54 块，每块可导航/可执行）
- 动作：`#pi:<任务>` 直接问 / `__piask__` 弹输入框（复用 api-input，纯手势输入）/ `POST /api/pi/ask {prompt}` / `GET /api/pi` 状态
- 配置 `config.json → piAgent {session, output, timeoutMs}`


## 🧭 工作台（F1）—— 魔方 = 前端与后端的中介

方块只承载**关键词**，底下接管一切后端；纯魔方操作完成日常工作：

```
F1 🧭 工作台 (/preset/work, 规则定义)
   ├ 💻 终端    (/api/terminal)  → 下钻实时长出 tmux 会话/窗口 (读屏/发键/运行)
   ├ 🌐 网页    (/api/browser)   → 标签列表/开网址/切前台/截屏
   ├ ✏️ Emacs   (/api/emacs)     → 缓冲区/窗口/求值
   ├ 💬 dsh会话 (/api/dsh)       → 会话树 + 📦信息包 + 提示词方块
   ├ 🤖 pi agent (#goto:L1)      → 自开发问答
   ├ 📦 标记信息包 / 🌳 新3D树 / 🗂 文件预置
```

- **活视图**：`/api/(dsh|terminal|browser|emacs|tui)` 方块**下钻即实时刷新**子树（原位合并，不破坏导航引用）
- 工作台本身是 `rules.json` 的 `work` 预置规则（系统用自己的规则定义工作台）
- 已知小坑：`/nav-set` 快速重放在 F 面（选面 F,F 与块1 F,F 同串）有歧义；真实逐动转动无此问题


## 🌐 浏览器标签方块 (无 ID 命令, 同 dsh here 机制)

标签方块的命令不再内嵌标签 ID:

| 块 | action |
|---|---|
| 标签块自身 | `/api/browser/t/<id>` — 保留 (它是标签的身份, here 靠它解析) |
| 其子体·打开 | `/api/browser/here/activate` |
| 其子体·刷新 | `/api/browser/here/reload` |
| 其子体·截屏 | `/api/browser/here/screenshot` |
| 其子体·关闭 | `/api/browser/here/close` |

- 回溯规则: 从根沿当前导航路径向下, 取最深一个 action=`/api/browser/t/<id>` 的方块
- 不在标签子体内执行 → 报错 `当前不在任何浏览器标签下`
- **任意方块可放在任何标签下复用** — 自造动作只需写 `/api/browser/here/<op>`
- 新增 op: 在 here 正则里加名字 + 对应处理即可


## ⌨ 网页内按键 (CDP 直发标签, 焦点无关)

xdotool 按键发给**当前焦点窗口** — 焦点在魔方页/终端时按键会跑偏 (空格敲进 shell)。
网页内按键改用 CDP 直发目标标签:

| 写法 | 含义 |
|---|---|
| `!tab:Space` | 发给**当前活动 Chrome 标签** |
| `!tab@bilibili:Space` | **软指定**: 优先给当前正在看的标签; 认不出活动窗口时才找 bilibili 标签; 都没有就用首个标签 (永不报错) |
| `!tab!@bilibili:Space` | **硬指定**: 必须是 bilibili 标签, 找不到报错并列出当前标签 |
| `!tab@music.163:ctrl+Left` | 支持组合键 (ctrl/alt/shift/meta + 键) |

- 键名: `Space` `Escape` `Enter` `Up/Down/Left/Right` `Page_Up/Page_Down` `Home/End` `Tab` `BackSpace` `Delete` `F1-F12` · 单字符 `a-z 0-9` · 标点 `slash period comma minus equal semicolon quote grave bracketleft bracketright backslash`
- 大写字母须写 `shift+a`; `Shift+.` 会正确变成 `>`
- ⚠️ **浏览器外壳快捷键** (`ctrl+t` 新标签 / `ctrl+w` 关标签 / `alt+Left` 后退) 不走此通道 — 它们由浏览器 UI 处理, 不在页面内, 仍用 xdotool
- 端口: 9222 (用户真实 Chrome)
- 自动排除魔方面板自身 (`:8765`), 免得键敲回自己
- **网站键位组不锁定站点**: 键位按该站整理, 但发给"你正在看的那一页" — 在任何网站都能用

### 输入文本 (`!type:`)

| 写法 | 含义 |
|---|---|
| `!type:abc` | 输入到**当前焦点窗口** (任意应用), **不抢焦点** |
| `=abc` | 输入前先激活终端窗口 (旧行为, 适合对着终端用) |

字母表 (`exports/字母表.json`) 用 `!type:`: 大小写字母 / 数字 / 符号 / 编辑键 4 组共 116 项。


## ➕ 新建会话 / 新建窗口 的命名

块动作 `/api/terminal/new` 与 `/api/terminal/s/<会话>/w-new` 会**弹输入框**:

| 情况 | 预填值 |
|---|---|
| 有 📌 信息包标记 | 标记方块的名称 (如「读书」) — 标题显示 `📌 用标记方块命名: 读书` |
| 无标记 | 时间ID `t-MMDD-HHMM` (如 `t-1004-0946`) |

- 输入框可直接改; **留空 = 用上面的默认值** (服务端兜底)
- 重名自动加后缀: `读书` → `读书-2` → `读书-3`
- 会话名允许中文 (emoji 会被去掉, 其余非法字符转 `-`)
- 流程: 先选一个方块按 `LL+9` 标记信息包 → 再执行「➕ 新建会话」→ 回车确认 = 用该方块名建会话


## 🎛 弹输入框时的手势 (冻结手势流)

弹框期间服务端进入 **vtFrozen**: 4 动手势不进导航器, 改为广播给弹窗:

| 手势 | 作用 |
|---|---|
| `LLLL` | 确定 |
| `U U' U' U'` / `U' U' U' U'` / `U U U U` | 回车 = 确定 |
| `L' L' L' L'` | 取消 |

- 原实现只在 `RR'8 文本/语音绑定` 手势里冻结 → `api-input`(新建会话/发键/求值…)与 `dsh-ask` 弹窗的 LLLL 全都不生效 (手势照旧进导航器)
- 现在: 所有 `api-input` / `dsh-ask-input` 广播处统一 `freezeForDialog()`
- 客户端弹窗开启时 `vtHeartStart()` 续命 (防 60s 超时自动解冻), 关闭时 `vtHeartStop()` + `POST /nav-restore` 解冻
- 60s 无心跳兜底自动解冻, 弹窗页崩溃也不会卡死


## 🎛 弹窗动作去重 (多客户端只执行一次)

**问题**: 服务端把弹窗事件广播给**所有**连着的页面, 每个页面都弹框、都点"确定"
→ N 个客户端 = 执行 N 次 (用户实测: 新建会话一次冒出 5 个)

**修复**: 每次弹框下发一个对话令牌 `dialogId`, 客户端 POST 时带 `?dg=<id>`:

| 请求 | 结果 |
|---|---|
| 第 1 个 `?dg=X` | 真正执行, 响应被缓存 |
| 并发/后续 `?dg=X` | **不执行**, 直接回放上次响应 (`[DEDUP]` 日志) |
| 新弹框 `?dg=Y` | 正常执行 (互不影响) |

- 入口守卫在 `http.createServer` 最前面: 按令牌去重, 并从 URL **剥离 `dg` 参数**再路由
  (否则 `req.url === '/api/terminal/new'` 这类精确匹配会 404)
- 令牌 5 分钟自动清理; 首个请求执行中收到并发重复 → 回 `{deduped:true, pending:true}`
- 覆盖**所有**弹窗动作: 新建会话/窗口、删会话、切会话、发键、运行命令、browser/emacs 求值、dsh 提问、文件取词
- 客户端: `_dgUrl(action, dialogId)` 统一拼令牌
