#!/usr/bin/env node
/**
 * gen-dsh-sessions.js — 生成「DSH 会话」魔方树文件 (exports/dsh-sessions.json)
 *
 *   node tools/gen-dsh-sessions.js            # 从 http://127.0.0.1:8765/api/dsh/sessions 拉取后生成
 *   node tools/gen-dsh-sessions.js --offline # 直接读 ~/.dsh/sessions 文件系统 (不用服务)
 *
 * 结构:
 *   根: 每个「项目分组」= 一个 📁 文件夹方块; 组内: 一个会话 = 一个方块
 *       方块 action = /api/dsh/switch?id=session-xxx (由 DSH 插件客户端调 uiWorkspace.openSession)
 *   分组: 按会话所在工作目录名 (解码 ~XXXX) 合并; 只有 1 个会话的目录合并进「📦 单会话」
 *   顺序: 组按最近活动时间降序; 组内按会话时间降序
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const OUT = path.join(__dirname, '..', 'exports', 'dsh-sessions.json');
const BASE = process.env.GAN3D_BASE || 'http://127.0.0.1:8765';
const FACES = ['U', 'D', 'F', 'B', 'R', 'L'];

function decodeName(s) {
  return String(s || '').replace(/~[0-9a-fA-F]{4}/g, m => String.fromCharCode(parseInt(m.slice(1), 16)));
}

/** 取全部会话 (扁平) */
async function fetchSessions() {
  if (process.argv.includes('--offline')) return scanOffline();
  const r = await fetch(BASE + '/api/dsh/sessions');
  const data = await r.json();
  const out = [];
  for (const f of data.folders || []) {
    for (const s of f.sessions || []) out.push({ id: s.id, title: s.title || '', created: s.created || 0, folder: decodeName(f.name) });
  }
  return out;
}

/** 离线: 扫 ~/.dsh/sessions/<folder>/session-<id>/session.jsonl.zstd 的 mtime */
function scanOffline() {
  const root = path.join(os.homedir(), '.dsh', 'sessions');
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(root); } catch (e) { return out; }
  for (const d of entries) {
    const fp = path.join(root, d);
    let st; try { st = fs.statSync(fp); } catch (e) { continue; }
    if (!st.isDirectory()) continue;
    const decoded = decodeName(d.replace(/^-+/, '').replace(/-+$/, '').split('-').pop());
    let sds = [];
    try { sds = fs.readdirSync(fp); } catch (e) {}
    for (const sd of sds) {
      if (!sd.startsWith('session-')) continue;
      let smt; try { smt = fs.statSync(path.join(fp, sd)); } catch (e) { continue; }
      out.push({ id: sd, title: '', created: smt.mtimeMs, folder: decoded });
    }
  }
  return out;
}

/** 把方块依次放进 faces (每面 9 格, 最多 54 个) */
function placeBlocks(faces, blocks) {
  let fi = 0, idx = 0;
  for (const b of blocks) {
    while (fi < FACES.length && faces[FACES[fi]].length >= 9) fi++;
    if (fi >= FACES.length) break;      // 超过 54 个: 丢弃 (调用方保证不超)
    faces[FACES[fi]].push(b);
  }
}
function emptyFaces() { return { U: [], D: [], F: [], B: [], R: [], L: [] }; }
function mkSub() { return { meta: null, faces: emptyFaces() }; }

(async () => {
  const sessions = await fetchSessions();
  if (!sessions.length) { console.error('没有会话可生成'); process.exit(1); }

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

  // 根方块: 先放多会话分组, 最后放「单会话」组 (合并所有单会话目录)
  const rootFaces = emptyFaces();
  const rootBlocks = [];

  const mkSessionBlock = (s) => ({
    type: 'action',
    label: s.title || ('会话 ' + String(s.id).slice(8, 16)),
    action: '/api/dsh/switch?id=' + s.id,
  });

  // 最近的放最前? 保留组序; 组内会话降序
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

  // 根层最多 54: 超出部分合并成「📦 其他」? 这里直接截断并告警 (正常情况下 28 个 < 54)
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
  console.log('  多会话分组: ' + multi.slice(0, 6).map(g => g.name + '(' + g.sessions.length + ')').join(', ') + ' …');
  console.log('  单会话合并 ' + singles.length + ' 个');
})();
