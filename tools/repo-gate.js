#!/usr/bin/env node
'use strict';
/**
 * GAN 魔方键盘 — 仓库门禁 (repo gate)
 * 用法: node tools/repo-gate.js        (在仓库根目录执行，或任意目录亦可)
 * 退出码: 0 = 全绿 / 1 = 有失败
 *
 * 只读静态检查，不需要服务在跑：
 *   - 必需文件 / 文档存在
 *   - 全部 JSON 可解析、全部 JS 通过 `node --check`、Python 文件 py_compile
 *   - 运行时状态文件没有被 git 跟踪 (模板 *.example.json 必须存在)
 *   - 关键特性锚点 (overlay 设置 API / Electron 透明+拖拽 / !openurl / !tab …)
 *   - 无 node_modules、无超大文件、无内部域名泄露
 */

const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
process.chdir(ROOT);

let pass = 0, fail = 0, warn = 0;
const fails = [];

function ok(msg) { pass++; console.log('  \u2713 ' + msg); }
function bad(msg) { fail++; fails.push(msg); console.log('  \u2717 ' + msg); }
function warnMsg(msg) { warn++; console.log('  ! ' + msg); }
function section(t) { console.log('\n\u2500\u2500 ' + t + ' \u2500\u2500'); }

function gitLsFiles() {
  try {
    const out = cp.execFileSync('git', ['ls-files'], { encoding: 'utf8', maxBuffer: 1 << 26 });
    return out.split(/\r?\n/).filter(Boolean);
  } catch (e) { return null; }
}
function walk(dir, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else out.push(path.relative(ROOT, p).replace(/\\/g, '/'));
  }
}

const tracked = gitLsFiles();
if (!tracked) warnMsg('git 不可用 — 改成遍历文件系统 (跳过 git 相关检查)');
const files = tracked || (() => { const o = []; walk(ROOT, o); return o; })();

// ───────────────────────── 1. 必需文件 ─────────────────────────
section('1. 必需文件');
const REQUIRED = [
  'README.md', 'docs/OPERATIONS.md', '.gitignore',
  'gan3d-1.1/server.js', 'gan3d-1.1/binder.html', 'gan3d-1.1/admin_panel.py',
  'gan3d-1.1/overlay_window.py',
  'gan3d-1.1/overlay-electron/main.js', 'gan3d-1.1/overlay-electron/package.json',
  'gan3d-1.1/lib/cube-navigator.js', 'gan3d-1.1/lib/binder/cube3d.js', 'gan3d-1.1/lib/key-executor.js',
  'gan3d-1.1/tools/gate.sh',
  'gan3d-dsh-plugin/index.js', 'gan3d-dsh-plugin/client.js', 'gan3d-dsh-plugin/package.json',
  'tools/repo-gate.js',
];
for (const f of REQUIRED) {
  if (fs.existsSync(f)) ok('存在 ' + f); else bad('缺少必需文件: ' + f);
}

// ───────────────────────── 2. JSON 可解析 ─────────────────────────
section('2. JSON 可解析');
const jsons = files.filter(f => f.endsWith('.json'));
let jbad = 0;
for (const f of jsons) {
  try { JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { jbad++; bad('JSON 解析失败: ' + f + ' — ' + e.message); }
}
if (!jbad) ok(`${jsons.length} 个 JSON 全部可解析`);

// ───────────────────────── 3. JS 语法 ─────────────────────────
section('3. JS 语法 (node --check)');
const jss = files.filter(f => /\.(js|cjs)$/.test(f));
let sbad = 0;
for (const f of jss) {
  const r = cp.spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) { sbad++; bad('JS 语法失败: ' + f + ' — ' + String(r.stderr || '').split('\n')[0]); }
}
if (!sbad) ok(`${jss.length} 个 JS 全部通过 node --check`);

// ───────────────────────── 4. Python 语法 ─────────────────────────
section('4. Python 语法 (py_compile)');
const pys = files.filter(f => f.endsWith('.py'));
let pyCmd = null, pyArgs = [];
const PYCANDS = [process.env.PYTHON, 'python', 'python3', 'py'].filter(Boolean);
for (const c of PYCANDS) {
  try {
    const r = cp.spawnSync(c, c === 'py' ? ['-3', '--version'] : ['--version'], { encoding: 'utf8' });
    if (r.status === 0) { pyCmd = c; pyArgs = c === 'py' ? ['-3'] : []; break; }
  } catch (e) {}
}
if (!pyCmd) warnMsg('找不到 python 解释器 — 跳过 py_compile');
else {
  let pbad = 0;
  for (const f of pys) {
    const r = cp.spawnSync(pyCmd, pyArgs.concat(['-m', 'py_compile', f]), { encoding: 'utf8' });
    if (r.status !== 0) { pbad++; bad('py_compile 失败: ' + f + ' — ' + String(r.stderr || '').split('\n')[0]); }
  }
  if (!pbad) ok(`${pys.length} 个 Python 文件通过 py_compile`);
  try { fs.rmSync('__pycache__', { recursive: true, force: true }); } catch (e) {}
}

// ───────────────────────── 5. 运行时状态文件不许入库 ─────────────────────────
section('5. 运行时状态文件 (不许被 git 跟踪)');
const STATE_FILES = ['overlay-settings.json', 'overlay-position.json', 'bookmarks.json', 'bookmarks-state.json',
  'file-table.json', 'slot-groups.json', 'action-library-extra.json',
  'cube-tree.json', 'nav-memory.json', 'buffer-nav-memory.json', 'vocab-usage.json', 'buffers-state.json', 'workspace.json'];
if (tracked) {
  let tbad = 0;
  for (const n of STATE_FILES) {
    const rel = 'gan3d-1.1/' + n;
    if (tracked.includes(rel)) { tbad++; bad('运行时状态文件被 git 跟踪: ' + rel + ' （应 git rm --cached）'); }
  }
  if (!tbad) ok(`${STATE_FILES.length} 个运行时状态文件均未被跟踪`);
} else warnMsg('无 git — 跳过「运行时状态文件未跟踪」检查');

// ───────────────────────── 6. 示例模板 ─────────────────────────
section('6. *.example.json 模板');
const EXAMPLE = ['overlay-settings.example.json', 'bookmarks.example.json', 'bookmarks-state.example.json',
  'file-table.example.json', 'slot-groups.example.json', 'action-library-extra.example.json'];
let ebad = 0;
for (const n of EXAMPLE) {
  const p = 'gan3d-1.1/' + n;
  if (!fs.existsSync(p)) { ebad++; bad('缺少模板: ' + p); continue; }
  try { JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { ebad++; bad('模板 JSON 坏了: ' + p); }
}
if (!ebad) ok(`${EXAMPLE.length} 个 *.example.json 模板存在且可解析`);

// ───────────────────────── 7. 关键特性锚点 ─────────────────────────
section('7. 关键特性锚点 (防回归)');
const ANCHORS = [
  ['gan3d-1.1/server.js', /\/api\/overlay\/settings/, 'overlay 设置 API'],
  ['gan3d-1.1/admin_panel.py', /toggle-overlay/, 'toggle-overlay 事件'],
  ['gan3d-1.1/server.js', /!openurl:/, '!openurl: 网址动作'],
  ['gan3d-1.1/server.js', /!tab/, '!tab 网页按键'],
  ['gan3d-1.1/overlay-electron/main.js', /transparent:\s*true/, 'Electron 透明窗口'],
  ['gan3d-1.1/overlay-electron/main.js', /setBounds\s*\(/, '拖拽用 setBounds (防越拖越大)'],
  ['gan3d-1.1/overlay-electron/main.js', /\/dragend/, '拖拽结束 /dragend'],
  ['gan3d-1.1/overlay-electron/main.js', /overlay-settings/, 'overlay-settings WS 处理'],
  ['gan3d-1.1/binder.html', /ov-mode/, 'binder ov-mode 透明样式'],
  ['gan3d-1.1/lib/binder/cube3d.js', /8767\/drag/, 'cube3d 拖拽 fetch /drag'],
  ['gan3d-1.1/admin_panel.py', /overlaywin-start/, '管理面板 overlaywin-start'],
  ['gan3d-1.1/lib/cube-navigator.js', /toggle-overlay/, 'cube-navigator toggle-overlay'],
  ['gan3d-1.1/docs/gestures.md', /R'R\+8|R' R D' D'/, '手势 R\'R+8 文档'],
  ['docs/OPERATIONS.md', /8767/, '操作文档含 8767 控制口'],
  ['docs/OPERATIONS.md', /repo-gate/, '操作文档含门禁说明'],
  ['README.md', /OPERATIONS\.md/, 'README 链接操作文档'],
];
let abad = 0;
for (const [f, re, name] of ANCHORS) {
  let s = '';
  try { s = fs.readFileSync(f, 'utf8'); } catch (e) { abad++; bad('锚点文件缺失: ' + f); continue; }
  if (re.test(s)) ok(name + ' (' + f + ')');
  else { abad++; bad('特性锚点丢失: ' + name + ' — ' + f + ' 不匹配 ' + re); }
}

// ───────────────────────── 8. 仓库卫生 ─────────────────────────
section('8. 仓库卫生');
const nm = files.filter(f => f.includes('node_modules/'));
if (nm.length) bad('node_modules 被跟踪: ' + nm.slice(0, 3).join(', ')); else ok('未跟踪 node_modules');
let big = [];
for (const f of files) { try { const st = fs.statSync(f); if (st.size > 4 * 1024 * 1024) big.push(f + ' (' + Math.round(st.size / 1048576) + 'MB)'); } catch (e) {} }
if (big.length) bad('超大文件(>4MB)被跟踪: ' + big.join(', ')); else ok('无 >4MB 的入库文件');
const tmp = files.filter(f => /(^|\/)(\.DS_Store|Thumbs\.db)$/.test(f) || /(^|\/)tools?\/_tmp/.test(f));
if (tmp.length) bad('临时文件入库: ' + tmp.slice(0, 5).join(', ')); else ok('无临时文件入库');

// ───────────────────────── 9. 隐私 / 内部域名泄露 ─────────────────────────
section('9. 隐私 (内部域名/内网 IP)');
const PRIV = /lztek|axera-tech|artinchip|192\.168\.\d+\.\d+/i;
const TEXT_EXT = /\.(js|cjs|json|md|html|css|py|sh|ps1|bat|yml|yaml|txt)$/i;
let priv = [];
for (const f of files) {
  if (!TEXT_EXT.test(f)) continue;
  if (f === 'tools/repo-gate.js') continue;   // 自身的正则/说明里包含这些关键词
  let s = '';
  try { s = fs.readFileSync(f, 'utf8'); } catch (e) { continue; }
  if (PRIV.test(s)) priv.push(f);
}
if (priv.length) bad('疑似内部域名/内网 IP 泄露: ' + priv.slice(0, 5).join(', ')); else ok('无内部域名/内网 IP 泄露');

// ───────────────────────── 汇总 ─────────────────────────
console.log('\n' + '='.repeat(50));
console.log(`门禁结果: ${pass} 通过, ${fail} 失败, ${warn} 警告`);
if (fail) {
  console.log('\n失败项:');
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
console.log('\u2705 全绿 (ALL GREEN)');
process.exit(0);
