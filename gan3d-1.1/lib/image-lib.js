// ================================================================
// lib/image-lib.js — 方块图片库 (存储 + 索引 + 预置演示图)
//   一切皆方块: 方块可带 image 字段, 3D 面上直接绘制该图
//   存储: <dir>/<id>.<ext> + <dir>/index.json
//   后端: API (/api/image/*) 与脚本 (!img-show 等) 都可写入
// ================================================================
'use strict';
const fs = require('fs');
const path = require('path');

const EXT_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp'
};

// ── 预置演示图 (纯 SVG, 无需依赖) ──
function svgWrap(inner, w, h) {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + (w || 256) + '" height="' + (h || 256) + '" viewBox="0 0 ' + (w || 256) + ' ' + (h || 256) + '">' + inner + '</svg>';
}
const DEMOS = [
  { id: 'demo-gradient', name: '渐变 蓝紫', svg: () => svgWrap(
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#a855f7"/></linearGradient></defs>' +
      '<rect width="256" height="256" fill="url(#g)"/>' +
      '<circle cx="128" cy="128" r="58" fill="none" stroke="rgba(255,255,255,.85)" stroke-width="6"/>') },
  { id: 'demo-sunset', name: '日落 暖色', svg: () => svgWrap(
      '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#f97316"/><stop offset="60%" stop-color="#db2777"/><stop offset="100%" stop-color="#1e1b4b"/></linearGradient></defs>' +
      '<rect width="256" height="256" fill="url(#g)"/>' +
      '<circle cx="128" cy="168" r="46" fill="#fde68a" opacity=".95"/>' +
      '<rect y="176" width="256" height="80" fill="#0f172a" opacity=".55"/>') },
  { id: 'demo-grid', name: '网格 科技', svg: () => {
      let g = '<rect width="256" height="256" fill="#0b1220"/>';
      for (let i = 0; i <= 8; i++) {
        const p = i * 32;
        g += '<line x1="' + p + '" y1="0" x2="' + p + '" y2="256" stroke="#1e3a5f" stroke-width="1.5"/>';
        g += '<line x1="0" y1="' + p + '" x2="256" y2="' + p + '" stroke="#1e3a5f" stroke-width="1.5"/>';
      }
      g += '<circle cx="128" cy="128" r="40" fill="none" stroke="#38bdf8" stroke-width="5"/>' +
           '<circle cx="128" cy="128" r="10" fill="#38bdf8"/>';
      return svgWrap(g);
    } },
  { id: 'demo-checker', name: '棋盘 黑白', svg: () => {
      let g = '';
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
        g += '<rect x="' + (c * 32) + '" y="' + (r * 32) + '" width="32" height="32" fill="' + (((r + c) % 2) ? '#0f172a' : '#e2e8f0') + '"/>';
      }
      return svgWrap(g);
    } },
  { id: 'demo-alert', name: '警示 红黑', svg: () => {
      let g = '<rect width="256" height="256" fill="#7f1d1d"/>';
      for (let i = -8; i < 12; i++) {
        g += '<rect x="' + (i * 34) + '" y="-64" width="17" height="400" fill="#facc15" transform="rotate(45 128 128)"/>';
      }
      g += '<text x="128" y="150" font-size="86" text-anchor="middle" fill="#111" font-family="sans-serif" font-weight="bold">!</text>';
      return svgWrap(g);
    } },
  { id: 'demo-info', name: '信息 蓝白', svg: () => svgWrap(
      '<rect width="256" height="256" fill="#0c4a6e"/>' +
      '<circle cx="128" cy="128" r="86" fill="#0ea5e9"/>' +
      '<text x="128" y="164" font-size="110" text-anchor="middle" fill="#fff" font-family="sans-serif" font-weight="bold">i</text>') },
  { id: 'demo-terminal', name: '终端 绿字', svg: () => svgWrap(
      '<rect width="256" height="256" fill="#04110a"/>' +
      '<text x="16" y="46" font-size="26" fill="#22c55e" font-family="monospace">$ ls</text>' +
      '<text x="16" y="80" font-size="26" fill="#22c55e" font-family="monospace">bin  etc</text>' +
      '<text x="16" y="114" font-size="26" fill="#22c55e" font-family="monospace">usr  var</text>' +
      '<text x="16" y="148" font-size="26" fill="#4ade80" font-family="monospace">$ _</text>' +
      '<rect x="16" y="196" width="224" height="4" fill="#166534"/>') },
  { id: 'demo-photo', name: '照片 占位', svg: () => svgWrap(
      '<rect width="256" height="256" fill="#334155"/>' +
      '<rect x="24" y="52" width="208" height="152" rx="10" fill="#64748b"/>' +
      '<circle cx="80" cy="104" r="20" fill="#fbbf24"/>' +
      '<path d="M32 190 L96 128 L144 172 L184 136 L224 190 Z" fill="#1e293b"/>' +
      '<text x="128" y="236" font-size="20" text-anchor="middle" fill="#94a3b8" font-family="sans-serif">IMAGE</text>') }
];

function ensureImages(dir) {
  try { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  let idx = [];
  try { idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8') || '[]'); } catch (e) { idx = []; }
  const have = new Set(idx.map(x => x.id));
  let added = 0;
  DEMOS.forEach(d => {
    const fp = path.join(dir, d.id + '.svg');
    if (!fs.existsSync(fp)) { try { fs.writeFileSync(fp, d.svg(), 'utf8'); } catch (e) { return; } }
    if (!have.has(d.id)) { idx.push({ id: d.id, name: d.name, ext: '.svg', pre: true, ts: Date.now() }); added++; }
  });
  if (added) { try { fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(idx, null, 2), 'utf8'); } catch (e) {} }
  let bytes = 0;
  try { fs.readdirSync(dir).forEach(f => { if (EXT_MIME[path.extname(f).toLowerCase()]) bytes += fs.statSync(path.join(dir, f)).size; }); } catch (e) {}
  return { count: idx.length, added, bytes };
}

function listImages(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8') || '[]'); } catch (e) { return []; }
}
function imagePath(dir, id) {
  if (!/^[A-Za-z0-9_\-\.]{1,60}$/.test(String(id || ''))) return null;
  const rec = listImages(dir).find(x => x.id === id);
  const cands = [];
  if (rec && rec.ext) cands.push(id + rec.ext);
  Object.keys(EXT_MIME).forEach(e => cands.push(id + e));
  for (const c of cands) {
    const fp = path.join(dir, c);
    if (fs.existsSync(fp)) return fp;
  }
  return null;
}
function mimeOf(fp) { return EXT_MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream'; }

function _upsert(dir, id, name, ext) {
  let idx = listImages(dir);
  const rec = { id: id, name: name || id, ext: ext, pre: false, ts: Date.now() };
  const i = idx.findIndex(x => x.id === id);
  if (i >= 0) idx[i] = Object.assign({}, idx[i], rec); else idx.push(rec);
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(idx, null, 2), 'utf8');
  return rec;
}

// 保存 base64 / Buffer
function saveImage(dir, id, name, buf, mime) {
  if (!/^[A-Za-z0-9_\-\.]{1,60}$/.test(String(id || ''))) throw new Error('id 仅允许字母数字-_');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  let ext = '.png';
  for (const e of Object.keys(EXT_MIME)) if (EXT_MIME[e] === mime) ext = e;
  fs.writeFileSync(path.join(dir, id + ext), buf);
  return _upsert(dir, id, name, ext);
}

// 从磁盘文件导入 (脚本/截图 产出的图片)
function importImage(dir, srcPath, id, name) {
  const sp = String(srcPath || '');
  if (!sp || !fs.existsSync(sp)) throw new Error('源文件不存在: ' + sp);
  const st = fs.statSync(sp);
  if (!st.isFile()) throw new Error('不是文件: ' + sp);
  if (st.size > 12 * 1024 * 1024) throw new Error('图片过大 (>12MB)');
  const ext = path.extname(sp).toLowerCase();
  if (!EXT_MIME[ext]) throw new Error('不支持的图片格式: ' + ext);
  let nid = id || path.basename(sp, ext).replace(/[^A-Za-z0-9_\-]/g, '_').slice(0, 40) || ('img' + Date.now());
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(sp, path.join(dir, nid + ext));
  return _upsert(dir, nid, name || path.basename(sp), ext);
}

module.exports = { ensureImages, listImages, imagePath, mimeOf, saveImage, importImage, DEMOS };
