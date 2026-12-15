// lib/webcube.js — GET /webcube?url=… → 抓网页并凝练成「每块标签 ≤4 字概念」的3D树 JSON
// 用途: 网页端「URL → 3D」(把一页抽象为可浏览的概念树, 不放长正文)。
"use strict";
const http = require('http');
const https = require('https');

const FACES = ['U', 'D', 'F', 'B', 'R', 'L'];

function cleanText(x) {
  x = String(x || '');
  x = x.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  x = x.replace(/<[^>]+>/g, ' ');
  x = x.replace(/&#(\d+);/gi, function(_, n) { var c = Number(n); try { c = String.fromCharCode(c & 0xFFFF); return c; } catch (e) { return ' '; } });
  x = x.replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/'/g, '"').replace(/&#39;|&rsquo;|&lsquo;|&apos;/gi, "'");
  x = x.replace(/&[a-zA-Z]+;/gi, ' ');
  x = x.replace(/[\s\u00a0\u3000]+/g, ' ').trim();
  return x;
}

// 凝练 label: 去掉行首编号/标题序号后取前 cap 个“字符”
function conceptLabel(raw, cap) {
  cap = cap || 4;
  let s = cleanText(raw);
  s = s.replace(/^[\uFF08\[]?\s*\d+[\.、．.）\)\]]*\s*/g, '');
  s = s.replace(/^(第?\s*[\d一二三四五六七八九十]+[步章节小点]|[一二三四五六七八九十]+[、\.．])\s*/g, '');
  s = s.replace(/[\|｜·•\-–—:：,，。;；]+/g, ' ').replace(/\s+/g, '').trim();
  if (!s) s = cleanText(raw).replace(/\s+/g, '');
  const a = Array.from(s);
  return (a.length ? a.slice(0, cap).join('') : '?');
}

function emptyFace() { var a = []; for (var i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); return a; }
function newContainer(label) { var faces = {}; FACES.forEach(function(f) { faces[f] = emptyFace(); }); return { meta: { label: label || '', kind: 'root' }, faces: faces }; }

function lastEmptyIndex(arr, start) { for (var i = start; i < arr.length; i++) { var s = arr[i]; if (s.type === 'empty' && !s.label && !s.action && !s.sub) return i; } return -1; }
function packOne(container, block) {
  for (var fi = 0; fi < 6; fi++) {
    var arr = container.faces[FACES[fi]];
    var ix = lastEmptyIndex(arr, 0);
    if (ix >= 0) { arr[ix] = block; return true; }
  }
  return false; // 面满溢出(简单丢弃该块)
}

function emit(container, node) {
  var label = conceptLabel(node.text, 4);
  if (node.children && node.children.length) {
    var sub = newContainer(label);
    node.children.forEach(function(ch) { packOne(sub, emitLabel(null, ch)); });
    return { type: 'action', label: label, action: label, sub: sub };
  }
  return { type: 'action', label: label, action: label };
}
function emitLabel(sub, node) { return emit(sub, node); }

// 把 html 的标题序列变成概念树
function buildFromHtml(html) {
  let doc = String(html || '');
  let title = 'Web';
  const tm = doc.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (tm) title = cleanText(tm[1]);
  doc = doc.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  // 按出现顺序抽取带文本的标题 (h1..h4)
  const toks = [];
  const re = /<(h([1-6]))[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  let m;
  while ((m = re.exec(doc))) {
    var t = cleanText(m[3]);
    if (t && !/^(\s*\/\/|\s*&nbsp;\s*)$/.test(t)) toks.push({ lvl: Number(m[2]), text: t });
  }
  // 标题很少时退回: 首段文字概念(最多8个一级)
  if (toks.length < 2) {
    var paras = doc.match(/<(p|li|div)[^>]*>([\s\S]*?)<\/\1\s*>/gi) || [];
    paras.forEach(function(p) { var t = cleanText(p); if (t) toks.push({ lvl: 2, text: t }); });
  }
  // 构造成根树节点(标题越多通常越利于4字概念化)
  var root = { text: conceptLabel(title, 4), children: [] };
  var path = [root];
  toks.forEach(function(tk) {
    // 同一行可能被正文多次套, 去重近邻文本
    while (path.length - 1 >= tk.lvl + 0 && path[path.length - 1].lvl !== undefined && path[path.length - 1].lvl >= tk.lvl) path.pop();
    var parent = path[path.length - 1];
    var n = { lvl: tk.lvl, text: tk.text, children: [] };
    // 深度截7 防离谱嵌套
    n.skip = (path.length > 7);
    parent.children.push(n);
    path.push(n);
  });
  // 去掉过浅重复, 最多取 54*6 概念
  root.children = root.children.slice(0, 300);
  var box = newContainer(conceptLabel(title, 4));
  root.children.forEach(function(ch) { if (!ch.skip) packOne(box, emit(null, ch)); });
  return box;
}

function countBox(c) {
  var n = 0; if (!c || !c.faces) return 0;
  FACES.forEach(function(f) { (c.faces[f] || []).forEach(function(s) { if (s && (s.type !== 'empty' || s.label || s.action)) { n++; } }); });
  return n;
}

function send(res, code, obj) {
  try {
    var body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end(body);
  } catch (e) { /* noop */ }
}
function handle(req, res) {
  const u = new URL(req.url, 'http://x');
  const url = (u.searchParams.get('url') || '').trim();
  if (!/^https?:\/\//i.test(url)) { send(res, 400, { ok: false, error: 'need http(s) url' }); return; }
  const mod = /^https:/i.test(url) ? https : http;
  mod.get(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36', 'Accept': 'text/html,application/xhtml+xml,text/plain,*/*' }
  }, function(rr) {
    if (rr.statusCode >= 400) { send(res, 502, { ok: false, error: 'http ' + rr.statusCode }); rr.resume(); return; }
    const cs = []; rr.on('data', c => { cs.push(c); if (cs.reduce((a, b) => a + b.length, 0) > (8 << 20)) { rr.destroy(); } });
    rr.on('end', function() {
      let text = Buffer.concat(cs).toString('utf8');
      let tree;
      try { tree = buildFromHtml(text); }
      catch (e) { send(res, 500, { ok: false, error: 'parse:' + e.message }); return; }
      send(res, 200, { ok: true, url: url, nonEmpty: countBox(tree), tree: tree, label: (tree && tree.meta && tree.meta.label) || 'Web' });
    });
    rr.on('error', function(e) { send(res, 502, { ok: false, error: e.message }); });
  }).on('error', function(e) { send(res, 502, { ok: false, error: 'get:' + e.message }); });
}
module.exports = { handle: handle };
