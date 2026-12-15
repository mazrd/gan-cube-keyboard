#!/usr/bin/env node
// ================================================================
// mcp/cube3d-mcp.js — cube3d MCP 服务器 (stdio / JSON-RPC 2.0)
//
// 把 3D 魔方树的读取能力暴露为 MCP 工具, 供 Claude Code / pi / 其它
// MCP 客户端直接下钻方块树:
//   · cube3d_resolve   — 解析一个方块引用并展开其子体 (支持 仓库›U2 / U2/F5 / 空=根)
//   · cube3d_children  — 列出某层容器下的全部非空块
//
// 数据源: 本机 gan-server 的 GET /node 端点 (http://127.0.0.1:8765/node)
// 依赖: 无 (纯 Node 内置模块, 与 server.js 同风格)
//
// 用法:
//   node mcp/cube3d-mcp.js                 # 端口自动取 CUBE_PORT 或 8765
// 客户端注册 (stdio):
//   { "mcpServers": { "cube3d": { "command": "node", "args": ["<你的项目路径>/mcp/cube3d-mcp.js"] } } }
//
// 调试:  echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node mcp/cube3d-mcp.js
// ================================================================
'use strict';
const http = require('http');
const readline = require('readline');

const PORT = parseInt(process.env.CUBE_PORT || process.env.CUBE_HTTP_PORT || '8765', 10) || 8765;
const HOST = process.env.CUBE_HOST || '127.0.0.1';
const SERVER_INFO = { name: 'cube3d', version: '1.0.0' };

// ── HTTP: GET /node ──────────────────────────────────────────
function nodeGet(qs) {
    return new Promise((resolve, reject) => {
        const req = http.request(
            { host: HOST, port: PORT, path: '/node' + (qs || ''), method: 'GET', timeout: 6000 },
            res => {
                let b = '';
                res.on('data', c => { b += c; });
                res.on('end', () => {
                    if (res.statusCode >= 400) { reject(new Error('HTTP ' + res.statusCode + ': ' + b.slice(0, 200))); return; }
                    resolve(b);
                });
            }
        );
        req.on('timeout', () => { req.destroy(new Error('连接超时 (' + HOST + ':' + PORT + ')')); });
        req.on('error', reject);
        req.end();
    });
}

// ── 路径归一化: "仓库 › U2" / "U2/F5" / "/U2/ F5" → "U2/F5" ──
function normPath(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    return s
        .replace(/[›»>，,、|]+/g, '/')          // 分隔符统一
        .replace(/仓库|根|root|cube|魔方/gi, '/') // 口语根词 → 分隔
        .split(/[\/\s]+/)                        // 斜杠/空白切分
        .map(x => x.trim().toUpperCase())
        .filter(x => /^[UDFBRL][1-9]$/.test(x))  // 只留 合法 面+块 段
        .join('/');
}

// ── 工具实现 ─────────────────────────────────────────────────
async function toolResolve(args) {
    args = args || {};
    const p = normPath(args.path);
    const depth = Math.max(1, Math.min(12, parseInt(args.depth, 10) || 1));
    const format = (args.format === 'json') ? 'json' : 'plain';
    const qs = '?path=' + encodeURIComponent(p) + '&depth=' + depth + '&format=' + format;
    const body = await nodeGet(qs);
    if (format === 'json') {
        let j; try { j = JSON.parse(body); } catch (e) { return '⚠ 返回非 JSON: ' + String(body).slice(0, 300); }
        return '```json\n' + JSON.stringify(j, null, 2) + '\n```';
    }
    return String(body);
}

async function toolChildren(args) {
    args = args || {};
    const p = normPath(args.path);
    const depth = Math.max(1, Math.min(12, parseInt(args.depth, 10) || 1));
    return nodeGet('?path=' + encodeURIComponent(p) + '&depth=' + depth + '&format=plain');
}

// ── 工具声明 (MCP inputSchema = JSON Schema) ─────────────────
const TOOLS = [
    {
        name: 'cube3d_resolve',
        description: '解析 3D 魔方树的一个方块引用并展开: 支持空(=仓库根层)、U1 / F5 这类"面+块号"、嵌套路径 U2/F5、口语"仓库 › U2"。返回该块所在层的非空块列表, 含 label / ::action / ↳(还能再下钻)。服务器需先启动 (./启动魔方键盘.sh)。',
        inputSchema: {
            type: 'object',
            properties: {
                path:    { type: 'string', description: '方块路径, 如 "U2" / "U2/F5" / "仓库 › U2"; 空 = 仓库根层' },
                depth:   { type: 'number', description: '递归下钻层数 1-12, 默认 1' },
                format:  { type: 'string', enum: ['plain', 'json'], description: '返回格式, 默认 plain' }
            }
        }
    },
    {
        name: 'cube3d_children',
        description: '列出某方块(或根)下一层的全部非空子块。等价于 cube3d_resolve(path, depth=1)。↳ 标记表示还有更深子体。',
        inputSchema: {
            type: 'object',
            properties: {
                path:  { type: 'string', description: '容器路径, 空 = 仓库根层' },
                depth: { type: 'number', description: '展开深度 1-12, 默认 1' }
            }
        }
    }
];

// ── JSON-RPC 分发 ────────────────────────────────────────────
function rpcResult(id, result) { return JSON.stringify({ jsonrpc: '2.0', id: id, result: result }); }
function rpcError(id, code, message) { return JSON.stringify({ jsonrpc: '2.0', id: id, error: { code: code, message: message } }); }

async function dispatch(msg) {
    const method = msg.method || '';
    const id = msg.id;
    __rpcPending++;
    try {
    // 通知 (无 id) 不回包
    if (id === undefined || id === null) return null;

    if (method === 'initialize') {
        return rpcResult(id, { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: SERVER_INFO });
    }
    if (method === 'ping') return rpcResult(id, {});
    if (method === 'tools/list') return rpcResult(id, { tools: TOOLS });
    if (method === 'tools/call') {
        const name = msg.params && msg.params.name;
        const args = (msg.params && msg.params.arguments) || {};
        try {
            let text;
            if (name === 'cube3d_resolve') text = await toolResolve(args);
            else if (name === 'cube3d_children') text = await toolChildren(args);
            else return rpcError(id, -32602, '未知工具: ' + name);
            return rpcResult(id, { content: [{ type: 'text', text: text }], isError: false });
        } catch (e) {
            const hint = /ECONNREFUSED|连接/.test(e.message)
                ? e.message + '\n→ 魔方服务未启动? 先运行: ./启动魔方键盘.sh'
                : e.message;
            return rpcResult(id, { content: [{ type: 'text', text: '✗ ' + hint }], isError: true });
        }
    }
    return rpcError(id, -32601, 'method not found: ' + method);
    } finally { __rpcPending--; }
}

// ── stdio 主循环 (每行一条 JSON-RPC 消息) ─────────────────────
let __rpcPending = 0;
const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on('line', async line => {
    line = line.trim();
    if (!line) return;
    let msg;
    try { msg = JSON.parse(line); } catch (e) { process.stdout.write(rpcError(null, -32700, 'parse error') + '\n'); return; }
    try {
        const out = await dispatch(msg);
        if (out) process.stdout.write(out + '\n');
    } catch (e) {
        process.stdout.write(rpcError(msg.id !== undefined ? msg.id : null, -32603, 'internal error: ' + e.message) + '\n');
    }
});
rl.on('close', () => {
    // stdin 关闭后等在途异步请求回完再退出 (否则 tools/call 的 HTTP 结果丢失)
    const timer = setInterval(() => { if (__rpcPending <= 0) { clearInterval(timer); process.exit(0); } }, 25);
    setTimeout(() => { clearInterval(timer); process.exit(0); }, 8000);   // 兜底 8s
});
// 启动横幅 → stderr (不污染 stdio 协议)
console.error('[cube3d-mcp] ready · tools: ' + TOOLS.map(t => t.name).join(', ') + ' · 后端 ' + HOST + ':' + PORT + '/node');
