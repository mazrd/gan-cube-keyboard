#!/usr/bin/env node
/**
 * gen-dsh-sessions.js — 生成「DSH 会话」魔方树文件
 *
 *   node tools/gen-dsh-sessions.js             # 全部会话 (分组) → exports/dsh-sessions.json
 *   node tools/gen-dsh-sessions.js --recent    # 最近 54 个会话 (扁平, 按 DSH 侧边栏「最近更新」排序) → exports/dsh-recent.json
 *   node tools/gen-dsh-sessions.js --recent 12 # 自定义数量 (1..54)
 *   node tools/gen-dsh-sessions.js --offline   # 直接读 ~/.dsh/sessions 文件系统 (不用服务, 可与 --recent 合用)
 *
 * 结构:
 *   根: 每个「项目分组」= 一个 📁 文件夹方块; 组内: 一个会话 = 一个方块
 *       方块 action = /api/dsh/switch?id=session-xxx (由 DSH 插件客户端调 uiWorkspace.openSession)
 *   分组: 按会话所在工作目录名 (解码 ~XXXX) 合并; 只有 1 个会话的目录合并进「📦 单会话」
 *   顺序: 组按最近活动时间降序; 组内按会话时间降序
 *   标题: 会话标题事件 → 首条用户消息 → 日期兜底 (不再是"会话 + 数字")
 *
 * 会话文件的 zstd 是多帧串联 (每帧一次追加), 用 Node 自带 zlib.zstdDecompressSync 逐帧解。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'exports', 'dsh-sessions.json');
const OUT_RECENT = path.join(__dirname, '..', 'exports', 'dsh-recent.json');
const ARGS = process.argv.slice(2);
const RECENT_I = ARGS.indexOf('--recent');
const RECENT_MODE = RECENT_I >= 0;
const RECENT_N = RECENT_MODE ? Math.max(1, Math.min(54, parseInt(ARGS[RECENT_I + 1], 10) || 54)) : 0;
const BASE = process.env.GAN3D_BASE || 'http://127.0.0.1:8765';
const FACES = ['U', 'D', 'F', 'B', 'R', 'L'];
const SESS_ROOT = path.join(os.homedir(), '.dsh', 'sessions');
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const GENERIC_TITLE_RE = /^会话\s+\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}$/;

/** DSH 侧边栏的筛选/排序状态 (与 DSH workspace 存储同一个 workspace.json) */
function readWorkspaceState() {
  try {
    const w = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.dsh', 'storages', 'workspace.json'), 'utf8'));
    const g = (w && w.global) || {};
    return { archived: new Set(g.archivedSessionIds || []), pinned: g.pinnedSessionIds || [] };
  } catch (e) { return { archived: new Set(), pinned: [] }; }
}

/**
 * 读完整会话 jsonl (zstd 多帧) → DSH 侧边栏「最近更新」排序键:
 *   updatedAt = max(createdAt, lastPromptAt)  (lastPromptAt = 最后一条 data.source.kind==='user' 的 user/message 的 time)
 *   侧边栏可见性: turns (turn/start 数) > 0 = 非空白; origin !== 'subagent'/'side'
 */
function readSessionStats(dir) {
  const f = findZstd(dir);
  if (!f) return null;
  let buf;
  try { buf = fs.readFileSync(f); } catch (e) { return null; }
  const n = Math.min(buf.length, 64 * 1024 * 1024);
  let pos = 0, frames = 0, text = '';
  while (pos < n && frames < 6000) {
    const i = buf.indexOf(MAGIC, pos);
    if (i < 0) break;
    pos = i + 4;
    try { text += zlib.zstdDecompressSync(buf.slice(i, n)).toString('utf8'); frames++; } catch (e) {}
  }
  let createdAt = 0, lastPromptAt = 0, turns = 0, origin = '', title = '';
  for (const line of text.split('\n')) {
    if (!line) continue;
    // 标题 = 最新 session/title 事件 (last-wins; DSH 侧边栏显示的就是它, 空则显示「未命名」)
    if (line.indexOf('"session/title"') >= 0) {
      try { const o = JSON.parse(line); if (o.type === 'session/title' && o.data && o.data.title) title = String(o.data.title); } catch (e) {}
    }
    if (!createdAt && line.indexOf('"type":"session"') >= 0) {
      try { const o = JSON.parse(line); if (o.type === 'session') { createdAt = o.createdAt || 0; if (o.origin) origin = String(o.origin); } } catch (e) {}
    }
    if (line.indexOf('"turn/start"') >= 0) turns++;
    if (line.indexOf('"user/message"') >= 0) {
      try {
        const o = JSON.parse(line);
        if (o.type === 'user/message' && o.data && o.data.source && o.data.source.kind === 'user' && o.time > lastPromptAt) lastPromptAt = o.time;
      } catch (e) {}
    }
  }
  return { createdAt, lastPromptAt, updatedAt: Math.max(createdAt, lastPromptAt), turns, origin, title };
}

function decodeName(s) {
  return String(s || '').replace(/~[0-9a-fA-F]{4}/g, m => String.fromCharCode(parseInt(m.slice(1), 16)));
}

function findZstd(dir) {
  try {
    const list = fs.readdirSync(dir);
    for (const f of list) if (/^session(\.v\d+)?\.jsonl\.zstd$/i.test(f)) return path.join(dir, f);
    for (const f of list) if (/\.jsonl\.zstd$/i.test(f)) return path.join(dir, f);
  } catch (e) {}
  return null;
}

/** 从会话 zstd 文件前 1MB 取 title 事件 + 首条用户消息 (逐帧解压) */
function readSessionMeta(dir) {
  const f = findZstd(dir);
  if (!f) return { title: '', user: '' };
  let buf;
  try {
    const n = Math.min(fs.statSync(f).size, 1024 * 1024);
    const fd = fs.openSync(f, 'r');
    buf = Buffer.alloc(n);
    try { fs.readSync(fd, buf, 0, n, 0); } finally { fs.closeSync(fd); }
  } catch (e) { return { title: '', user: '' }; }
  let title = '', user = '', pos = 0, frames = 0;
  while (frames < 500) {
    const i = buf.indexOf(MAGIC, pos);
    if (i < 0) break;
    pos = i + 4;
    let out;
    try { out = zlib.zstdDecompressSync(buf.slice(i)); } catch (e) { continue; }
    frames++;
    const lines = out.toString('utf8').split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch (e) { continue; }
      if (o.type === 'session/title' && o.data && o.data.title) title = String(o.data.title);
      if (!user && o.type === 'user/message') {
        const parts = (o.data && o.data.content) || [];
        for (const c of parts) {
          if (!c) continue;
          const t = typeof c === 'string' ? c : c.text;
          if (!t) continue;
          if (typeof c === 'object' && (c.type === 'tool_result' || c.type === 'image')) continue;
          user = String(t).replace(/\s+/g, ' ').trim();
          if (user) break;
        }
      }
    }
    if (title && user) break;
  }
  return { title, user };
}

function labelOf(s, meta) {
  let t = (meta && meta.title) || '';
  if (!t && s.title && !GENERIC_TITLE_RE.test(String(s.title))) t = String(s.title);
  if (!t && meta && meta.user) t = meta.user.slice(0, 24);
  if (!t) {
    const d = new Date(s.created || Date.now());
    const p2 = x => String(x).padStart(2, '0');
    t = '空会话 ' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  return t.replace(/\s+/g, ' ').trim();
}

/** DSH 侧边栏的显示文本 (client-ui-workspace displayTitle): blank→「新会话」, 空标题→「未命名」, 否则最新 title */
function sidebarLabel(st) {
  const t = String((st && st.title) || '').trim();
  if (t) return t;
  return ((st && st.turns) || 0) > 0 ? '未命名' : '新会话';
}

/** 取全部会话 (扁平): {id,title,created,folder} + 计算 label */
async function fetchSessions() {
  if (process.argv.includes('--offline')) return scanOffline();
  const r = await fetch(BASE + '/api/dsh/sessions');
  const data = await r.json();
  const out = [];
  for (const f of data.folders || []) {
    for (const s of f.sessions || []) {
      const dir = path.join(SESS_ROOT, f.key || '', s.id);
      const st = readSessionStats(dir) || {};
      out.push(Object.assign({
        id: s.id, title: st.title || s.title || '', created: s.created || 0,
        folder: decodeName(f.name), label: sidebarLabel(st),
      }, st));
    }
  }
  return out;
}

/** 离线: 扫 ~/.dsh/sessions/<folder>/session-<id> */
function scanOffline() {
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(SESS_ROOT); } catch (e) { return out; }
  for (const d of entries) {
    const fp = path.join(SESS_ROOT, d);
    let st; try { st = fs.statSync(fp); } catch (e) { continue; }
    if (!st.isDirectory()) continue;
    const decoded = decodeName(d.replace(/^-+/, '').replace(/-+$/, '').split('-').pop());
    let sds = [];
    try { sds = fs.readdirSync(fp); } catch (e) {}
    for (const sd of sds) {
      if (!sd.startsWith('session-')) continue;
      let smt; try { smt = fs.statSync(path.join(fp, sd)); } catch (e) { continue; }
      const s = { id: sd, title: '', created: smt.mtimeMs };
      const st = readSessionStats(path.join(fp, sd)) || {};
      out.push(Object.assign({ folder: decoded, label: sidebarLabel(st) }, s, st, { created: st.createdAt || smt.mtimeMs }));
    }
  }
  return out;
}

/** 把方块依次放进 faces (每面 9 格, 最多 54 个) */
function placeBlocks(faces, blocks) {
  let fi = 0;
  for (const b of blocks) {
    while (fi < FACES.length && faces[FACES[fi]].length >= 9) fi++;
    if (fi >= FACES.length) break;      // 超过 54 个: 丢弃 (调用方保证不超)
    faces[FACES[fi]].push(b);
  }
}
function emptyFaces() { return { U: [], D: [], F: [], B: [], R: [], L: [] }; }

(async () => {
  const sessions = await fetchSessions();
  if (!sessions.length) { console.error('没有会话可生成'); process.exit(1); }

  const mkSessionBlock = (s) => ({
    type: 'action',
    label: s.label || s.title || ('会话 ' + String(s.id).slice(8, 16)),
    action: '/api/dsh/switch?id=' + s.id,
  });

  // ── 最近会话模式: 显示「当前 DSH 侧边栏 → 最近更新」的列表 (与 dsh-client-ui-workspace 同规则) ──
  //   可见性: 隐藏已归档 (默认) · 隐藏空白会话 (turn/start 数 0) · 隐藏 origin=subagent/side
  //   排序:   置顶在前 (pinnedSessionIds), 其余按 updatedAt = max(createdAt, lastPromptAt) 降序 (同 orderByRecency)
  if (RECENT_MODE) {
    const ws = readWorkspaceState();
    const vis = sessions.filter(s => !ws.archived.has(s.id) && (s.turns || 0) > 0 && s.origin !== 'subagent' && s.origin !== 'side');
    const byRecency = (a, b) => ((b.updatedAt || 0) - (a.updatedAt || 0)) || (a.id < b.id ? -1 : 1);
    const pinned = ws.pinned.map(id => vis.find(s => s.id === id)).filter(Boolean);
    const pinnedSet = new Set(ws.pinned);
    const rest = vis.filter(s => !pinnedSet.has(s.id)).sort(byRecency);
    const sorted = pinned.concat(rest).slice(0, RECENT_N);
    const faces = emptyFaces();
    placeBlocks(faces, sorted.map(mkSessionBlock));
    const tree = {
      file: 'exports/dsh-recent.json',
      tree: { meta: { label: '🕘 最近会话 (' + sorted.length + ')', kind: 'root' }, faces },
      ts: Date.now(),
    };
    fs.writeFileSync(OUT_RECENT, JSON.stringify(tree, null, 2), 'utf8');
    console.log('生成 ' + OUT_RECENT);
    console.log('  侧边栏「最近更新」前 ' + sorted.length + ' 个 (可见 ' + vis.length + ' 个, 已归档 ' + ws.archived.size + ' 个已过滤)');
    sorted.slice(0, 8).forEach(function (s, i) {
      console.log('   ' + (i + 1) + '. ' + new Date(s.updatedAt || 0).toLocaleString() + '  ' + s.label);
    });
    return;
  }

  // 按项目名合并 (同一显示名的多个目录合成一组)
  const groups = new Map();
  for (const s of sessions) {
    const key = s.folder || '(未知)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const groupList = [...groups.entries()].map(([name, list]) => ({
    name, sessions: list.sort((a, b) => (b.created || 0) - (a.created || 0)),
  }));

  const multi = groupList.filter(g => g.sessions.length > 1)
    .sort((a, b) => (b.sessions[0].created || 0) - (a.sessions[0].created || 0));
  const singles = groupList.filter(g => g.sessions.length === 1)
    .flatMap(g => g.sessions)
    .sort((a, b) => (b.created || 0) - (a.created || 0));

  const rootFaces = emptyFaces();
  const rootBlocks = [];

  for (const g of multi) {
    const faces = emptyFaces();
    placeBlocks(faces, g.sessions.map(mkSessionBlock));
    rootBlocks.push({
      type: 'folder',
      label: '📁 ' + g.name + ' (' + g.sessions.length + ')',
      sub: { meta: { label: g.name, kind: 'folder' }, faces },
    });
  }
  if (singles.length) {
    const faces = emptyFaces();
    placeBlocks(faces, singles.map(mkSessionBlock));
    rootBlocks.push({
      type: 'folder',
      label: '📦 单会话 (' + singles.length + ')',
      sub: { meta: { label: '单会话', kind: 'folder' }, faces },
    });
  }

  if (rootBlocks.length > 54) {
    console.warn('[WARN] 根分组 ' + rootBlocks.length + ' > 54, 只保留前 54 个组');
  }
  placeBlocks(rootFaces, rootBlocks.slice(0, 54));

  const tree = {
    file: 'exports/dsh-sessions.json',
    tree: { meta: { label: '💬 DSH 会话', kind: 'root' }, faces: rootFaces },
    ts: Date.now(),
  };
  fs.writeFileSync(OUT, JSON.stringify(tree, null, 2), 'utf8');

  console.log('生成 ' + OUT);
  console.log('  会话 ' + sessions.length + ' 个; 分组 ' + (multi.length + (singles.length ? 1 : 0)) + ' 个 (多会话 ' + multi.length + ' + 单会话合并 1)');
  console.log('  根层方块数 ' + rootBlocks.length + ' / 54');
  const some = sessions.slice(0, 6).map(s => s.label);
  console.log('  示例标题: ' + some.join(' | '));
})();
