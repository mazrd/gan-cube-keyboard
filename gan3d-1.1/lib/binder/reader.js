// ================================================================
// lib/binder/reader.js — 📄 分页阅读器 (优化→前一页 · 一次一屏)
// · 收纳 Agent 回答全文 (pkg-answer / dsh-answer → __readerPush)
// · __pager__ 方块 / 点击 toast → __readerOpen()
// · ◀ 前一页 / 下一页 ▶ (← → 键), ‹上一条 / 下一条› 切历史回答
// 分页: 按容器实际宽高 + 字体测量自动折行, 每页恰一屏, 不滚动
// ================================================================
'use strict';
(function () {
  var hist = [];        // [{title, text, ts}]  新的在前
  var HIST_MAX = 20;
  var curIdx = 0;      // 当前回答 (hist 下标)
  var pages = [];      // 当前回答的分页结果
  var pageNo = 0;
  var overlay = document.getElementById('reader-overlay');

  // ── 文本 → 屏 (折行 + 按每屏行数切页) ──────────────────────
  var _mCtx = null, _mFont = '';
  function charW(ch, font) {
    if (!_mCtx) _mCtx = document.createElement('canvas').getContext('2d');
    if (_mFont !== font) { _mCtx.font = font; _mFont = font; }
    return _mCtx.measureText(ch).width;
  }
  function wrapLines(text, maxW, font) {
    var out = [];
    String(text).split('\n').forEach(function (src) {
      if (!src) { out.push(''); return; }
      var line = '', w = 0;
      for (var i = 0; i < src.length; i++) {
        var ch = src[i], cw = charW(ch, font);
        if (w + cw > maxW && line) { out.push(line); line = ch; w = cw; }
        else { line += ch; w += cw; }
      }
      out.push(line);
    });
    return out;
  }
  function paginate(text) {
    var body = document.getElementById('reader-body');
    var cs = getComputedStyle(body);
    var font = cs.fontSize + ' ' + cs.fontFamily;
    var maxW = body.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0) - 2;
    var lh = parseFloat(cs.lineHeight) || 24;
    var maxH = body.clientHeight - parseFloat(cs.paddingTop || 0) - parseFloat(cs.paddingBottom || 0);
    var perPage = Math.max(4, Math.floor(maxH / lh));
    var lines = wrapLines(text, Math.max(120, maxW), font);
    var ps = [];
    for (var i = 0; i < lines.length; i += perPage) ps.push(lines.slice(i, i + perPage).join('\n'));
    return ps.length ? ps : [''];
  }

  // ── 渲染 ───────────────────────────────────────────────
  function render() {
    if (!hist.length) { document.getElementById('reader-title').textContent = '📄 暂无回答 — 发送信息包后自动收纳'; document.getElementById('reader-body').textContent = '(Agent 的回答会出现在这里 · 一次一屏 · ← → 翻页)'; document.getElementById('reader-ind').innerHTML = '<b>0</b>/0 屏 · 0 条'; setBtns(); return; }
    var it = hist[curIdx];
    pages = paginate(it.text);
    if (pageNo >= pages.length) pageNo = pages.length - 1;
    if (pageNo < 0) pageNo = 0;
    document.getElementById('reader-title').textContent = '📄 ' + (it.title || '回答') + ' · ' + String(it.text).length + ' 字';
    document.getElementById('reader-time').textContent = it.ts ? new Date(it.ts).toLocaleString('zh-CN', { hour12: false }) : '';
    document.getElementById('reader-body').textContent = pages[pageNo];
    document.getElementById('reader-ind').innerHTML = '第 <b>' + (pageNo + 1) + '</b>/<b>' + pages.length + '</b> 屏 · 回答 <b>' + (curIdx + 1) + '</b>/' + hist.length;
    setBtns();
  }
  function setBtns() {
    document.getElementById('reader-prev-page').disabled = !(pages.length && pageNo > 0);
    document.getElementById('reader-next-page').disabled = !(pages.length && pageNo < pages.length - 1);
    document.getElementById('reader-prev-item').disabled = !(curIdx < hist.length - 1);
    document.getElementById('reader-next-item').disabled = !(curIdx > 0);
  }
  function open(idx) {
    overlay.hidden = false;
    if (typeof idx === 'number') { curIdx = Math.max(0, Math.min(hist.length - 1, idx)); }
    render();
    reportState();
  }
  function close() { overlay.hidden = true; reportState(); }
  function reportState() {
    try { fetch('/reader-state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ open: !overlay.hidden }) }); } catch (e) {}
  }
  // 🎛 手势操作 (服务端在阅读器打开期间把魔方原子动作路由到 reader-op)
  var fontPx = 14;
  function setFont(d) {
    fontPx = Math.max(10, Math.min(28, fontPx + d));
    document.getElementById('reader-body').style.font = fontPx + "px/1.75 ui-monospace, 'Cascadia Mono', Consolas, 'Noto Sans Mono CJK SC', monospace";
    pageNo = 0; render();
  }
  window.__readerGesture = function (op) {
    if (overlay.hidden) return;
    if (op === 'next') flip(1);
    else if (op === 'prev') flip(-1);
    else if (op === 'prevItem') jump(1);
    else if (op === 'nextItem') jump(-1);
    else if (op === 'fontUp') setFont(1);
    else if (op === 'fontDown') setFont(-1);
    else if (op === 'close') close();
  };
  function flip(d) {
    var n = pageNo + d;
    if (n >= 0 && n < pages.length) { pageNo = n; render(); }
  }
  function jump(d) {
    var n = curIdx + d;
    if (n >= 0 && n < hist.length) { curIdx = n; pageNo = 0; render(); }
  }

  // ── 事件 ───────────────────────────────────────────────
  document.getElementById('reader-close').onclick = close;
  document.getElementById('reader-prev-page').onclick = function () { flip(-1); };
  document.getElementById('reader-next-page').onclick = function () { flip(1); };
  document.getElementById('reader-prev-item').onclick = function () { jump(1); };   // ‹上一条 (更旧)
  document.getElementById('reader-next-item').onclick = function () { jump(-1); };  // 下一条› (更新)
  document.addEventListener('keydown', function (e) {
    if (overlay.hidden) return;
    if (e.key === 'Escape') { close(); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { flip(-1); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { flip(1); e.preventDefault(); }
  });
  overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
  window.addEventListener('resize', function () { if (!overlay.hidden) render(); });

  // ── 对外 API ─────────────────────────────────────────────
  window.__readerPush = function (title, text) {
    if (!text) return;
    hist.unshift({ title: title || '回答', text: String(text), ts: Date.now() });
    if (hist.length > HIST_MAX) hist.pop();
    curIdx = 0; pageNo = 0;
  };
  window.__readerOpen = function (idx) { open(idx); };
  window.__readerClose = close;
  // 手势提示条 (页脚)
  try {
    var foot = document.getElementById('reader-foot');
    var hint = document.createElement('span');
    hint.style.cssText = 'position:absolute;left:12px;font-size:11px;color:#5f7186;';
    hint.textContent = "🎛 魔方: U/U'=翻屏 D/D'=切条 R/R'=字号 F=关";
    foot.style.position = 'relative';
    foot.appendChild(hint);
  } catch (e) {}
})();
