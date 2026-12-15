# 🔌 cube3d MCP — 把 3D 魔方树暴露给 Agent

`mcp/cube3d-mcp.js` 是一个 **stdio MCP 服务器**（JSON-RPC 2.0，零依赖），把魔方树的读取能力包装成 MCP 工具，供 Claude Code / 任何 MCP 客户端直接下钻方块树。

## 工具

| 工具 | 参数 | 说明 |
|---|---|---|
| `cube3d_resolve` | `path` · `depth`(1-12) · `format`(plain/json) | 解析方块引用并展开：空=仓库根层、`U1`/`F5`、嵌套 `U2/F5`、口语 `仓库 › U2` |
| `cube3d_children` | `path` · `depth` | 列出某层全部非空子块（= resolve depth 1） |

返回格式（plain）：每行 `面块  label :: action  ↳`，`↳` = 还有更深子体可下钻。

## 注册

### Claude Code（本项目已注册）

`~/.claude.json → projects["<项目目录>"].mcpServers`：

```json
{
  "cube3d": {
    "command": "node",
    "args": ["<项目目录>/mcp/cube3d-mcp.js"],
    "env": { "CUBE_PORT": "8765" }
  }
}
```

### 通用 MCP 客户端

```json
{ "mcpServers": { "cube3d": { "command": "node", "args": ["<项目目录>/mcp/cube3d-mcp.js"] } } }
```

## CLI 等价物

```bash
bash shell/cube-expand.sh                  # 仓库根层
bash shell/cube-expand.sh '仓库 › U2'      # 口语路径 (自动归一化)
bash shell/cube-expand.sh 'U2/F5' 3        # depth=3
bash shell/cube-expand.sh --json 'U2'      # JSON 明细
```

## 数据源与依赖

- 底层 = gan-server 的 `GET /node` 端点（`server.js`），只读、不依赖导航状态
- **服务需在线**：`./启动魔方键盘.sh`；离线时工具返回友好提示
- 环境变量：`CUBE_PORT`（默认 8765）· `CUBE_HOST`（默认 127.0.0.1）

## 调试

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node mcp/cube3d-mcp.js
# stderr 会打 ready 横幅; stdin 每行一条 JSON-RPC
```

## 关联

- 技能 `~/.agents/skills/cube3d-agent/SKILL.md` 依赖本 MCP（此前只有引用无实现，2026-10-02 补齐）
- 树内入口：`U2 > U1 > 设计 > 词汇树 > mcp`（动作 = 浏览器打开实时树展开）
