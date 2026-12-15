# 📄 文件取词 — 从文件提取词汇写成方块

输入一个文件路径 → 自动提取文件里的词汇 → 写成当前方块的子体。以后**下钻选词即输入**，无需手动打字。

## 用法（三步）

```
① D4 ⚡能力预置 → 下钻 → U1 ⚙功能 → U5 📄 文件取词   ← 执行
② 弹窗里输入文件路径 → LLLL 确定
③ 词自动写入【词库主位】= B 面第一个空位 (B4-B9, 全满覆写 B4), toast 会报位置
```

> 魔方流程里执行功能块必须先导航过去，"先选目标"会丢失；且预置投影会吞写入 ——
> 所以默认固定落 B 面，**可预期、可验证**。

也可直接调 API：

```bash
curl -X POST localhost:8765/api/vocab/from-file -H 'Content-Type: application/json' \
  -d '{"prompt":"/path/to/file.txt"}'                        # → 词库主位 (B面空位)
#   {"prompt":"~/notes.txt", "targetPath":[{"face":"U","block":6}]}   # 指定目标块(精确)
```

## 取词规则

| 文件形态 | 策略 |
|---|---|
| 词表（≥5 行且 70%+ 是 ≤48 字符短行）| 每行一个词条，**整行保留**（适合命令表/路径表/术语表）|
| 普通文本 | 中文 **jieba 分词** + 英文单词统计，按词频取 Top 300（jieba 未装时自动退回正则切分）|

- 词块 `action = =词`（纯文本后端）→ 执行即在光标处**输入该词**
- 布局：54 槽/层（U D F B R L × 9），每层 53 词 + L9「…更多」嵌套下一层
- 上限 300 词；文件 ≤4MB；二进制文件拒绝

## 示例

```
# 命令表文件 → 每条命令成一个方块
git status          →  U1  git status :: =git status
git log --oneline   →  U2  git log --oneline :: =git log --oneline
cd ~/gan3d    →  U3  cd ~/gan3d :: =cd ~/gan3d

# 中文文章 → 高频词成方块 (jieba)
魔方键盘…方块…词汇… →  U1 魔方 :: =魔方  U2 方块 :: =方块  U3 词汇 :: =词汇 …
```

## 实现位置

- `server.js` — `POST /api/vocab/from-file`（取词/建树/写入/广播）、`navExecuteEmit()` 参数类命令正则
- `capabilities.json` — ⚙ 功能 → 📄 文件取词
- `lib/binder/cube3d.js` — 复用 `api-input` 弹窗（输入路径）
- 依赖（可选）：`pip install jieba`（中文分词，未装自动退化）


## 📥 XLSX 导入文件树

把 `.xlsx` 转成方块树并登记进文件表 (立刻出现在文件树的「表格」分组)。

**三种触发方式**

| 方式 | 用法 |
|---|---|
| 树里执行 | ⚡能力预置 › ⚙功能 › 📥 导入XLSX → 弹输入框填路径 |
| 命令行 | `./导入XLSX.sh <文件.xlsx> [分组名]` |
| API | `POST /api/file/import-xlsx` `{prompt:"/path/x.xlsx", group:"表格", label?, type?}` |

**转换规则**

```
📊 <文件名>
└─ 📄 <工作表名> (N行)        ← 每个工作表一个组块
    └─ <该行第1个非空单元格>   ← 每行一个块 (标签取首列值)
        ├─ 列头: 值           ← 每格一个块
        ├─ 列头: 值               action = !type:<值>  → 执行即"说出"该值
        └─ …
```

- **首行自动当表头**: 该行 ≥2 个非空且不含纯数字时, 用作各列标签 (否则列名用 `列1/列2…`)
- 单元格动作 `!type:<值>` — 选中执行即把该值输入到当前焦点窗口; `type:false` 可关闭
- 容量: 每表最多 54 行 × 54 格 (6面×9槽); 最多 54 个工作表
- 落盘 `exports/<名>-<时间戳>.json` = `{label, tree, ts, source}`, 与其它文件同构
- **导入后自动刷新**: 主树里的「文件预置」副本原位刷新 + 若正在浏览临时文件树 (`L'LDD`) 也会**原地重建** (广播 `filetable-toggle on:true` → 客户端 `fileTreeEnter`) — 否则"导入了却看不见"
- **xlsx 收放目录**: 项目下 `xlsx/` (`config.json` 的 `xlsxDir` 可改) — 导入时**裸文件名会先在该目录找**;
  导出 (文件树手势 `UU'UU'`) 也落到该目录 ✓ 便于维护
- 内置解析器无需第三方依赖 (xlsx = ZIP[XML]); 表名从 `workbook.xml`+`rels` 读取
