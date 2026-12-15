/**
 * md-cube.js — Markdown ↔ 3D 递归魔方结构 双向转换
 * =============================================================
 * 玩法 B「实体卡导航」:
 *   - 标题层级 → 每个标题 = 一个可下钻的子体「章节块」
 *   - Markdown 表格 → 每一行 = 一个实体块(以第一列为名)，实体下钻看到其「属性」，
 *     含 URL 的列存成 动作(action)，可在 3D 里点块直接打开
 *   - 列表项 / 短句子 → 一个块；链接 `[文本](url)` → label=文本, action=url
 *   - 长叙述宜短句：不做整段庞然大物(超长会按最近标题下沉或截短展示)
 */

(function (factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else window.MdCube = factory();
})(function () {
  'use strict';

  var FACES = ['U', 'D', 'F', 'B', 'R', 'L'];
  var N_BLOCK = 9;

  // ---------- cube 原语 ----------
  function emptySlot() { return { type: 'empty', label: '' }; }
  function newCube(label, kind) {
    var n = { meta: { label: label || '仓库', kind: kind || 'folder' }, faces: {} };
    FACES.forEach(function (f) { n.faces[f] = []; for (var i = 0; i < N_BLOCK; i++) n.faces[f].push(emptySlot()); });
    return n;
  }
  function serialize(tree) {
    if (!tree) return null;
    var out = { meta: tree.meta ? { label: tree.meta.label, kind: tree.meta.kind } : {}, faces: {} };
    FACES.forEach(function (f) {
      out.faces[f] = (tree.faces[f] || []).map(function (s) {
        if (!s || s.type === 'empty') return { type: 'empty', label: '' };
        var o = { type: s.type, label: s.label || '' };
        if (s.action !== undefined) o.action = s.action;
        if (s.ref !== undefined) o.ref = s.ref;
        if (s.sub) o.sub = serialize(s.sub);
        return o;
      });
    });
    return out;
  }
  // ---------- 行词法 ----------
  function headingOf(l) {
    var m = /^(\s*)(#{1,6})(\s+.*)$/.exec(l);
    return m ? { n: m[2].length, text: cleanInline(m[3].trim()) } : null;
  }
  var URL_RE = /\bhttps?:\/\/[^\s)\]>,;]+/;
  var MDLINK = /\[([^\]]{1,90})\]\(\s*(https?:[^)\s]+)\s*\)/;
  var IS_SEP = /^\s*\|?\s*:?-{3,}\s*\|?(\s*:?-{3,}\s*\|?\s*)*$/;
  var CELL_SPLIT = /^(\s*)\|?(.*?)\|\s*$/;

  // 单元格拆分: 返回数组
  function tableCells(l) {
    var t = l.replace(/^\s*\|\s*|\s*\|\s*$/g, '');
    var cols = [];
    var cur = '', esc = false;
    for (var i = 0; i < t.length; i++) {
      var ch = t[i];
      if (ch === '\\') { cur += ch; esc = true; continue; }
      if (ch === '|' && (i === 0 || t[i - 1] !== '\\')) { cols.push(cur.trim()); cur = ''; continue; }
      cur += ch; (esc = false);
    }
    cols.push(cur.trim());
    return cols.filter(function (s) { return s !== '' || cols.length < 2; });
  }
  function isTableSepline(l) { return IS_SEP.test(l.trim()); }
  function isTableRow(l) { return l.trim().length > 0 && (l.trim().startsWith('|') || l.trim().endsWith('|')); }

  // 行内清理: 移除 markdown 粗斜、链接→保留 text, 去掉脚注/图片
  function cleanInline(t) {
    return t
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')                       // 图片
      .replace(/\[([^\]]{1,120})\]\([^)]*\)/gm, '$1')              // 链接文本
      .replace(/\*\*|__|\*|_|`/g, '')                              // 加粗/斜体/代码
      .replace(/^\s*[#>]+\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function kickLinks(t) {
    // 提取链接 → 返回 {label, url}
    var m = MDLINK.exec(t);
    if (m) return { label: cleanInline(m[1]) || cleanInline(t), url: m[2] };
    var u = URL_RE.exec(t);
    if (u) return { label: t.replace(URL_RE, '').trim() || u[0], url: u[0] };
    return null;
  }
  // ---------- 堆栈 / 写入 ----------
  function makeStack(rootCube) {
    var st = [{ cube: rootCube, cursor: { face: 0, block: 0 }, isSection: false, leafLevel: 0 }];
    function cur() { return st[st.length - 1]; }
    function popTo(level) {
      while (st.length > 1 && cur().isSection && st[st.length - 1].level >= level) st.pop();
    }
    function place(item, into) {
      var cv = into || cur();
      var c = cv.cube;
      if (item.face && c.faces[item.face]) { return setAt(c, item.face, item.block || 1, item); }
      for (var it = 0; it < N_BLOCK * FACES.length; it++) {
        var f = FACES[cv.cursor.face % FACES.length];
        var bi = cv.cursor.block % N_BLOCK;
        var arr = c.faces[f];
        if (!arr[bi] || arr[bi].type === 'empty') {
          var s = { type: 'action', label: item.label || item.action || '', action: item.action || item.label || '' };
          arr[bi] = s;
          if (item.sub) s.sub = item.sub;
          advance(cv.cursor);
          return s;
        }
        advance(cv.cursor);
      }
      // 本'体'满 → 在其 F9 造 '更多' sub 再放
      var more = moreSub(c);
      return place(item, { cube: more, cursor: { face: 0, block: 0 }, isSection: false, leafLevel: 0 });
    }
    function moreSub(c) {
      var f = c.faces['F']; while (f.length < N_BLOCK) f.push(emptySlot());
      var last = f[N_BLOCK - 1];
      if (!last.sub) { last.sub = newCube('更多', 'folder'); last.type = 'action'; last.label = last.label || '更多'; }
      return last.sub;
    }
    function setAt(c, face, block, item) { var a = c.faces[face]; while (a.length < block) a.push(emptySlot()); a[block - 1] = { type: 'action', label: item.label || item.action, action: item.action || item.label }; return a[block - 1]; }
    return { place: place, popTo: popTo, cur: cur, open: function (lvl, item) {
      // 开章节: 父层放入口块，返回其 sub context（作为正文 target）
      while (st.length > 1 && st[st.length - 1].isSection && st[st.length - 1].level > lvl) st.pop();
      var sub = newCube(item.label || item.action, 'folder');
      var entry = place({ label: item.label, action: item.action, sub: sub }, null);
      st.push({ cube: sub, cursor: { face: 0, block: 0 }, isSection: true, level: lvl, entry: entry });
    } };
  }
  function advance(c) { c.block++; if (c.block >= N_BLOCK) { c.block = 0; c.face = (c.face + 1) % FACES.length; } }

  // ---------- 主解析 ----------
  function buildCube(mdText) {
    var lines = (mdText || '').split('\n');
    var rootLabel = '仓库', fmt = /^#\s+(.+)$/m.exec(mdText || '');
    if (fmt) rootLabel = cleanInline(fmt[1]);
    var root = newCube(rootLabel, 'root');
    var s = makeStack(root);
    var i = 0, n = lines.length;

    while (i < n) {
      var raw = lines[i];
      if (!raw || !raw.trim()) { i++; continue; }
      var H = headingOf(raw);
      if (H) {
        if (H.n === 1) { i++; continue; }            // 根标题只设置 meta
        s.open(H.n, { label: H.text, action: H.text });
        i++; continue;
      }
      var T = raw.trim();
      if (isTableSepline(T)) { i++; continue; }       // |---|---|
      if (isTableRow(T)) {
        // 读取整张表 (含表头 + 后续行的连续表格)
        var headerCells = null, headerNames = tableCells(T);
        // 下一条若为分隔行则已跳过；这里要么已有分隔行后数据行。
        var firstCol = tableCells(T); // 若本身就是数据行，则自己 header 缺失：
        // 我们实现: 表头行=T(通常 header)，随后数据行成实体
        headerCells = headerNames;
        // 此情况下当前行即表头(若列含标签但与前面不符仍视作表头)
        i++;
        // 数据行：
        var createdRows = 0;
        while (i < n) {
          var r = lines[i];
          if (!r || !r.trim()) { if (createdRows > 0) { i++; break; } i++; continue; }
          if (isTableSepline(r.trim())) { i++; continue; }
          if (!r.trim().startsWith('|')) break; // 表格结束
          var cells = tableCells(r);
          if (cells.length >= 1) {
            createdRows++;
            var name = cells[0] || ('条目' + createdRows);
            var sub = newCube(name, 'folder');
            var entry = s.place({ label: name, action: name, sub: sub }, null);
            // 把各列放进 sub
            (function (subCube, cells2, headerCells2) {
              var cc = { cube: subCube, cursor: { face: 0, block: 0 }, isSection: false, leafLevel: 0 };
              for (var cI = 1; cI < cells2.length; cI++) {
                var rawCell = cells2[cI] || '';
                var hdn = (headerCells2 && headerCells2[cI]) ? headerCells2[cI].trim() : ('列' + cI);
                var lk = kickLinks(rawCell);
                if (lk && lk.url) {
                  s.place({ label: hdn + ': ' + (lk.label ? lk.label : shortTo(rawCell, 40)), action: '!openurl:' + lk.url }, { cube: subCube, cursor: cc.cursor });
                  advance(cc.cursor);
                } else {
                  var clean = cleanInline(rawCell);
                  if (clean) {
                    s.place({ label: hdn + ': ' + shortTo(clean, 46), action: clean }, { cube: subCube, cursor: cc.cursor });
                    advance(cc.cursor);
                  }
                }
              }
            })(sub, cells, headerCells);
          }
          i++;
        }
        continue;
      }

      // 普通/列表/段落行
      var content = raw.trim();
      var bullet = null;
      var bm = /^([-*+0-9]+[.)]?)\s+(.*)$/.exec(content);
      if (bm) { content = bm[2]; }
      content = content.replace(/^#/,'');
      if (!content) { i++; continue; }
      // 行内链接/url / 或显式 label :: action
      var doubleColon = /^(.+?)\s*::\s*(.+)$/.exec(content);
      if (doubleColon && !/(^|[^\\])\[[^\]]*\]\(/.test(content)) {
        s.place({ label: cleanInline(doubleColon[1]), action: doubleColon[2].trim() });
      } else {
        var link = kickLinks(content);
        if (link && link.url) {
          s.place({ label: cleanInline(link.label) || content, action: '!openurl:' + link.url });
        } else {
          var cl = cleanInline(content);
          if (cl) s.place({ label: shortTo(cl, cl.length), action: cl });
        }
      }
      i++;
    }
    return root;
  }
  function shortTo(str, max) { str = String(str || ''); return str.length > max ? (str.slice(0, max - 1) + '…') : str; }

  function mdToCube(txt) {
    var root = buildCube(txt || '');
    var count = countNonEmpty(root);
    return { serialized: serialize(root), root: root, nonEmpty: count };
  }
  function countNonEmpty(node) {
    if (!node) return 0; var c = 0;
    FACES.forEach(function (f) { (node.faces[f] || []).forEach(function (s) { if (s && s.type !== 'empty' && (s.label || s.action || s.sub)) { c++; if (s.sub) c += countNonEmpty(s.sub); } }); });
    return c;
  }

  // ---------- 导出 (Markdown) ----------
  function ind(n) { var x = ''; for (var k = 0; k < n; k++) x += '  '; return x; }
  function nodeToMd2(node, depth, parentIsSub, parentLabel) {
    var out = [];
    var meta = node.meta || {}; var kind = meta.kind || 'folder';
    if (kind === 'root') { out.push('# ' + (meta.label || '仓库')); out.push(''); }
    FACES.forEach(function (f) {
      var arr = node.faces[f] || []; var slots = [];
      for (var i = 0; i < N_BLOCK; i++) { var sx = arr[i]; if (sx && sx.type !== 'empty' && (sx.label || sx.action || sx.sub)) slots.push({ b: i + 1, s: sx }); }
      if (slots.length === 0) return;
      slots.forEach(function (e) {
        var s = e.s;
        var lab = (s.label || '').split('\n')[0];
        var act = (s.action !== undefined && s.action !== '' && s.action !== lab) ? s.action : '';
        out.push(ind(depth) + '- ' + lab + (act ? ' :: ' + act : ''));
        if (s.sub) {
          var inner = nodeToMd2(s.sub, depth + 1, true, lab).join('\n').split('\n');
          inner.forEach(function (ln) { if (ln.trim() !== '') out.push(ind(depth + 1) + ln.trim()); });
        }
      });
    });
    return out;
  }
  function cubeToMd(tree) { tree = tree || newCube('仓库', 'root'); return nodeToMd2(tree, 0, false, '').join('\n'); }

  return { FACES: FACES, emptySlot: emptySlot, newCube: newCube, serialize: serialize, mdToCube: mdToCube, cubeToMd: cubeToMd };
});

// ── CLI ──
if (typeof module !== 'undefined' && require.main === module) {
  var CubeNav = require('./cube-navigator.js');
  var fs = require('fs');
  var api = module.exports;
  var args = process.argv.slice(2), cmd = args[0] || 'help';
  function readTree(fp) { var raw = JSON.parse(fs.readFileSync(fp, 'utf8')); return raw.tree ? CubeNav.deserialize(raw.tree) : CubeNav.deserialize(raw); }
  function writeTree(fp, root) { fs.writeFileSync(fp, JSON.stringify({ tree: CubeNav.serialize(root), ts: Date.now() }, null, 2)); }
  if (cmd === 'export') { var tr = readTree(args[1]); var outDs = api.cubeToMd(tr); if (args[2]) fs.writeFileSync(args[2], outDs, 'utf8'); else console.log(outDs); }
  else if (cmd === 'import') { var mdin = fs.readFileSync(args[1], 'utf8'); var rr = api.mdToCube(mdin); writeTree(args[2] || 'cube-tree.json', rr.root); console.log('转换并存入 →', args[2] || 'cube-tree.json'); }
  else { console.log('用法:\n  node md-cube.js export cube-tree.json [out.md]\n  node md-cube.js import  in.md [cube-tree.json]'); }
}
