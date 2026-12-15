# 一切皆方块 — 实现规则

> 核心思想：**任何东西都是方块**。一个 JSON 文件树就是一份"能力包"——加载不同的树，
> 就获得不同的能力；方块的动作可以指向 **API / 脚本 / 关键词 / 内部操作** 作为执行后端。

---

## 1. 方块模型（唯一数据结构）

```jsonc
{
  "type":  "empty | action | folder | mode | link",  // 方块类型
  "label": "显示文字",          // 方块正面文字
  "action": "执行动作",         // 见 §2；为空则回退 sub 下钻
  "link":   "U3/F2",            // 超链接目标（绝对路径），执行时跳转
  "sound":  "kick",             // 音效 id，选中该方块即播放（DJ pad）
  "attrs":  { "rate": 1.2 },    // 自由属性（随树持久化）
  "sub":    { "meta": {...}, "faces": {...} }   // 子体（可下钻）
}
```

- **持久化字段白名单**：`type / label / action / ref / link / sound / attrs / sub`
  （`lib/cube-navigator.js` 的 `serialize` / `deserialize`）。新增字段必须同步加进这两处。
- 6 面 × 9 格 = 54 格/层，递归无限层。

---

## 2. 执行后端（action 语法）

| 前缀 / 形式 | 后端 | 说明 |
|---|---|---|
| 任意文本 | 键盘/动作库 | 走 `key-executor`（如 `Return`、`Super+1`） |
| `=文本` | 文本输入 | `xdotool type` |
| `!名称` | **Shell 脚本** | 执行 `shell/<名称>.sh` |
| `/api/...` | **HTTP API** | GET 该接口 |
| `#goto:U3/F2` | **内部·超链接** | 跳转到指定方块（跨层跨面） |
| `#sound:<id>` | **内部·音效** | 播放音效（不触发按键） |
| `__xxx__` | **内部·操作** | 树级操作，见 §3 |
| `@path` `!path` | 内部·路径打印 | 打印该方块完整路径供 Agent 使用 |

> 加新后端只需在 `navExecuteEmit()`（server.js）里加一个 `else if` 分支。

---

## 3. 内部操作（`__xxx__`，由 `tempTreeExecute()` 统一处理）

| 操作 | 作用 |
|---|---|
| `__openvocab__` / `__openfile__` | 嵌套打开另一种树（目标方块继承） |
| `__mksub__` | 给目标方块建子体并进入 |
| `__mklink__` | 目标方块 → 链接到 `R'R+8` 标记位置 |
| `__addact__` | 弹输入框，把脚本/API 写到目标方块 |
| `__soundbind__<id>` | 把音效绑到目标方块（`sound` 字段） |
| `__ftload__<file>` | 把文件树的方块挂到目标方块的 `sub` |
| `__ftdel__<file>` | 删除文件（移入 `exports/trash/`） |

**规则**：手势路径（`/nav-move`）与点击路径（`/nav-enter`）**必须共用** `tempTreeExecute()`，
不允许各写一套（历史 bug 都出自这里）。

---

## 4. 三类树 + 临时树机制

| 树 | 进入 | 本质 |
|---|---|---|
| 3D 树（真实树） | 默认 | `cube-tree.json` 持久化 |
| 词汇树 | `RR'DD` | 临时挂载，按 `vocab-table.xlsx` 生成 |
| 文件树 | `L'LDD'` | 临时挂载，按 `file-table.json` + `group` 生成 |
| 绑定树 / 槽位树 | `R'R7` / 内部 | 复用同一机制 |

**临时树规则**
1. 挂载用 `POST /tree-enter {kind, tree, targetPath}`；栈式，可**嵌套**（词汇↔文件互相打开）。
2. 每层记两个锚点：
   - `saved`：**弹栈**用（恢复到上一层，含上层临时树）
   - `realSaved`：**写操作用**（永远指向真实 3D 树，嵌套时继承最底层）
3. 写操作（绑定词/挂方块/建子体）**必须落在 `realSaved`**，完成后 `popAllTempTrees()` 一次性退净。
4. `kind='vocab'|'file'` 挂载期间锁定 `uiMode`（页面 `/mode` 上报不覆盖），`RR'1` 不触发按键。

---

## 5. 操作规则（三类树完全一致）

| 手势 | 语义 |
|---|---|
| 选面（2 动）→ 选块（2 动） | 选中方块；**若该方块有 `sound` → 立即播放** |
| `RR'1` | 执行：`link` → 跳转；`action` → 后端；无 action 有 sub → 下钻 |
| `RR'2` | 仅下钻（无 sub 自动创建空子体并进入） |
| `RR'3` | 返回上一层 |
| `RR'4` | 回根（临时树=退出该树） |
| `R'R+8` / `R'R+9` | 标记链接目标 / 当前方块设为链接 |
| `L'L+4` / `L'L+5` | 标记源 / 交换两格（含子体） |
| 3D 点击 | 与 `RR'1` / `RR'2` 等价（由 `/nav-enter` 实现） |
| `D'D'D'D'` | ↩️ 撤回：丢弃半截手势并回退这 4 动（半截手势不再超时自动舍弃，必须凑满 4 动） |

**目标方块**：临时树第一层进入时记录当前方块（`targetPath`），嵌套层继承；
所有写操作都作用于它。`bind/load/del/bind-sound` 后归零，下次重新捕获。

---

## 6. 能力库（可扩展点）

`capabilities.json` 声明"能力分组"，`GET /api/caps` 解析后由客户端挂进词汇树/文件树根节点。

```jsonc
{ "id": "scripts", "label": "📜 脚本库", "kind": "scripts", "dir": "shell", "ext": "sh" }
```

| kind | 数据来源 | 生成 |
|---|---|---|
| `items` | JSON 内联 | 叶子方块（label/action 直给） |
| `sounds` | `sounds/` + index.json | 分类 → `__soundbind__<id>` |
| `scripts` | `shell/*.sh` | 叶子 → `!<name>` |
| `files` | `file-table.json` | 分组 → `__ftload__<file>` |

**扩展方式**
- 加脚本：往 `shell/` 丢一个 `.sh`，`/api/caps` 自动收录。
- 加音效：往 `sounds/` 丢 `.wav` 并登记 `sounds/index.json`（或 `POST /api/sound/save`）。
- 加能力组：编辑 `capabilities.json`（无需改代码）。
- 加新 kind：在 `buildCaps()`（server.js）加一个分支。

---

## 7. 文件树 = 能力包

- `RR'+DD'` 保存当前方块 → `exports/<label>-<time>.json`，并登记 `file-table.json`
  （`group` = 保存时所在节点，用于分组）。
- `L'LDD'` → 文件树 → 选文件 → `RR'1` → **挂到目标方块的 `sub`**（保留原 label/action）。
  → 即"加载一份能力包到某个方块"，可继续下钻扩展。
- 文件内容含 `tree/label/crumb/ts`；`sound/link/attrs` 一并持久化。

---

## 8. 音效（DJ）

- 预定义 22 个（`lib/sound-lib.js` 程序合成 WAV）：鼓组/合成/铃声/打击/音节(a e i o u)。
- API：`/api/sound/list` · `/api/sound/file/<id>.wav` · `/api/sound/play` · `/api/sound/bind` · `/api/sound/save`。
- 方块带 `sound` → **选中即播放**（DJ pad），手势与点击都生效。
- ⚠️ 浏览器自动播放策略：**魔方手势走 BLE，不算 DOM 手势**，AudioContext 会一直 `suspended`。
  必须点一次页面（任意处）解锁；右下角 🔊/🔈 徽章显示状态，未解锁时会提示并**补播**最后一个音效。


## 🛡 主树防误写护栏 (2026-10-04)

**事故**：临时树测试期间 `cube-tree.json` 被写成"半截树" → 3065 块 → 2266 块（丢约 800 块）✗
**恢复**：从最后完好提交逐块比对照回（顶层仅 1 处差异）✓

**护栏（`saveCubeTree()` 内）**：
| 机制 | 说明 |
|---|---|
| 骤降拒绝 | 新树块数 < 上次的 60% 且上次 > 200 块 → **拒绝写入**，现场存 `exports/panic-tree-*.json`，原文件不动 |
| 滚动备份 | 每次成功保存前，把旧文件复制为 `exports/cube-tree.bak-<ts>.json`，只留最近 3 份 |
| 基线日志 | 启动时打印 `[CUBETREE] 基线块数 = N` |
| 临时树隔离 | 挂载临时树（工作区/新3D树/文件树）时保存走各自分支，**不写主树** |

**教训（给未来的我）**：
- 临时树测试后**必须** `git diff --stat cube-tree.json` 确认没有大额删除 ✗
- 提交运行时数据前，先比对块数：`3065 → 2266` 这种一眼可见的骤降必须拦下


## ⚠️ 恢复主树的正确顺序（血泪教训）

**错误做法**（会白恢复 ✗）：服务还在跑 → 直接改 `cube-tree.json` → 服务内存里的旧树在下次保存时**把它覆盖回去** ✗

**正确顺序**：
```bash
./停止魔方键盘.sh          # ① 先停服 (确认 8765 端口释放)
#  ② 再写文件: python3 -c "..."  (从 git 取完好版本)
./启动魔方键盘.sh          # ③ 再启服 (让它加载恢复后的文件)
#  ④ 验证: 日志 [CUBETREE] 基线块数 = N  应为期望值
```

**为什么**：`saveCubeTree()` 写的是**内存里的树**（`cubeNavigator`）✗，不是磁盘；
服务一跑，任何一次保存（包括 4s 活视图同步 ✗）都会用内存覆盖磁盘 ✗。

**恢复基准**：`git log --format=%h -- cube-tree.json` 找最后的完好提交 →
`git show <hash>:gan3d/gan3d-1.1/cube-tree.json > /tmp/base.json` → 逐块比对后写回 ✓

**恢复后必须核对"内容"而不只是块数** ⚠️：
```bash
python3 -c "import json;t=json.load(open('cube-tree.json'))['tree'];print([ (x or {}).get('label') or '(空)' for x in t['faces']['U']])"
# 期望: ['os','魔方管理器','🤖 派 pi 速查','⌨ 常用快捷键','📂 os','读书','🔤 字母表','🔗 福柯','📝 总结要点']
```
块数对（3051）也可能内容被"重整" ✗ —— 曾出现 U 面混入 os 块子体
（`terminal/browser/emacs/dsh/windows/🤖 pi agent`）而块数不变 ✗，只核对块数会漏掉 ✓

**临时树测试的防护**：`cubeIntegrate`/`cubeSplit` 现在**在临时树挂载时直接拒绝** ✗ ——
和弦的泄漏位移可能把临时树弹掉 → 操作落到主树并写盘 ✗（2026-10-04 第二次事故的根因）
