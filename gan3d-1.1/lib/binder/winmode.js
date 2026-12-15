// ================================================================
// lib/binder/winmode.js — 🧊 3D 魔方窗口管理器 (多面九宫格 + 子窗口展开 + 2D/3D)
//
// 借鉴文件管理器 / 桌面工作区:
//   3D 魔方 4 个面 (U/D/F/B) 存窗口, 每面 3×3 九宫格(9槽), 共36槽。
//   R/L 面保留给全局动作: 确认/取消/退出/展开/2D-3D切换/存快照。
//
// 手势 (R→R' 组 → getBlockSlot 1-9):
//   ▣1 = 确认激活选中窗口  ▣9 = 取消选择
//   ▣3 = 展开选中窗口的子窗口 (同进程)   ▣2 = 2D/3D 形态切换
//   ▣8 = 存储屏幕快照到选中槽位
//   切面 = U/D/F/B 四次;   L'L'L'L' = 退出
// ================================================================

(function () {
  'use strict';
  if (window.__winModeLoaded) return;
  window.__winModeLoaded = true;

  const FACE_WIN = ['U', 'D', 'F', 'B'];
  const FACE_LABEL = { U: '上(U)', D: '下(D)', F: '前(F)', B: '后(B)' };
  const WIN_PER_FACE = 9;

  let winModeActive = false;
  let currentFace = 'F';
  let winSlots = {};           // { face: [{cell,id,title,pid,cls,type},...] }
  let gridWins = [];           // 当前面 9 格 [{cell,id,title,pid,cls,type}]
  let selectedCell = 0;
  let pollTimer = null, thumbTimer = null;
  let liveThumb = true;
  let navPath = [];            // 展开导航栈 (文件管理器式): [{label,id,pid}]
  let expandOpen = false;
  let thumbCache = {};         // id/thumbKey → dataURL (供 3D 魔方贴面复用)
  let savedInjected = null;    // 持久化的快照/文本槽 (首帧注入)

  // ============================================================
  // 统一 CUBE 结构 (重构): 一切皆 CubeNode, 递归; 模式也是 Cube 节点
  //   CubeNode = { faces: {U,D,F,B 各9格}, meta:{label} }
  //   Slot = { type, label, ref, text?, sub? , ... }
  //     type: window|snapshot|text|mode|folder|empty
  //   navigator 为路径栈: [{node, face}] — 顶(node,face) = 当前层"魔方节点 + 当前面"
  // ============================================================
  const FACE_ORDER = ['F', 'U', 'D', 'B'];      // 分配/浏览顺序
  let cubeRoot = null;          // 仓库根 CubeNode
  let navigator = [];           // [{node: CubeNode, face: 'F'}]

  function emptySlot() { return { type: 'empty', label: '' }; }
  function newCube(label) {
    var n = { meta: { label: label || '仓库', seeded: false }, faces: {} };
    FACE_ORDER.forEach(function(f){ n.faces[f] = []; for (var i=0;i<9;i++){ n.faces[f].push(emptySlot()); } });
    return n;
  }
  function curNode() { return navigator[navigator.length-1] ? navigator[navigator.length-1].node : cubeRoot; }  function curFace() { return navigator[navigator.length-1] ? navigator[navigator.length-1].face : currentFace; }
  function curSlots() { var n=curNode(); return n ? (n.faces[curFace()] || []) : []; }
  // 若当前是3D形态, 重新贴当前CubeNode的面 (3D下树导航联动)
  function sync3DIfIn3D() {
    if (typeof document.body !== 'undefined' && document.body.classList.contains('cube-fullscreen') && typeof window.cube3dApplyWinMosaics === 'function') {
      build3DMosaics();
    }
  }
  // 进入子节点 (下钻): slot.sub 必须是 CubeNode
  function drillInto(slot) {
    if (!slot || !slot.sub || typeof slot.sub.faces !== 'object') return false;
    navigator.push({ node: slot.sub, face: 'F' });
    currentFace = 'F';
    expandOpen = false;
    closeExpand();
    showWinToast('📂 进入 ' + (slot.label || '子仓库'));
    renderCurrentFace();
    sync3DIfIn3D();
    return true;
  }
  // 返回上一层 (弹出)
  function backLevel() {
    if (navigator.length <= 0) { return false; }
    navigator.pop();
    if (navigator.length === 0) currentFace = 'F';
    else currentFace = navigator[navigator.length-1].face;
    closeExpand();
    renderCurrentFace();
    sync3DIfIn3D();
    return true;
  }
  // 路径面包屑文字
  function crumbText() {
    var parts = [];
    parts.push(cubeRoot ? (cubeRoot.meta.label || '仓库') : '仓库');
    navigator.forEach(function(se, i){ if (i>0) parts.push(se.node.meta.label || '子仓库'); });
    return parts.join(' › ');
  }
  // 手淘进入某面 (同逻辑多面)
  function switchFace(f) {
    console.log('[winmode:switchFace] f=', f, 'navLen=', navigator.length);
    if (navigator.length) navigator[navigator.length-1].face = f;
    currentFace = f;
    renderCurrentFace();
    sync3DIfIn3D();
  }



  function gridEl() { return document.getElementById('win-grid'); }

  // ---- 生命周期 ----
  function enterWinMode() {
    winModeActive = true; selectedCell = 0; currentFace = 'F';
    navPath = []; expandOpen = false;
    // 统一 CUBE 重构: 初始化仓库树
    cubeRoot = newCube('仓库');
    navigator = [{ node: cubeRoot, face: 'F' }];
    liveThumb = (window.liveWinThumb !== false);
    hideCube(true);
    closeExpand();
    if (typeof setCubeInfo === 'function') setCubeInfo('窗口模式: 转U/D/F/B面 · ▣1激活 ▣3进入/展开 ▣2切2D/3D ▣8存快照 ▣4存文本 ▣5保存 · L\'L\'L\'L\'退出');
    showWinToast('🧊 窗口模式: 递归 CUBE 仓库 · R→R\'→▣3 进入(子/展开)');
    buildGrid();
    loadSavedSlots();
    startPoll();
  }
  function exitWinMode() {
    winModeActive = false; selectedCell = 0; expandOpen = false;
    // 隐藏九宫格覆盖层 (position:fixed 铺满全屏, 必须移除 .active 否则盖住正常界面)
    const g = gridEl();
    if (g) g.classList.remove('active');
    closeExpand();
    hideCube(false);
    stopPoll();
    if (typeof setCubeInfo === 'function') setCubeInfo('');
    showWinToast('已退出窗口模式');
  }

  function hideCube(hide) {
    const c = document.getElementById('cube-container');
    const i = document.getElementById('cube-info');
    if (c) c.style.display = hide ? 'none' : '';
    if (i) i.style.display = hide ? 'none' : '';
  }

  // ---- 2D/3D 形态切换 ----
  function toggleForm() {
    if (typeof window.toggleCubeFullscreen === 'function') {
      window.toggleCubeFullscreen();
      // 切到 3D: 隐藏 win-grid(避免覆盖魔方), 显示 cube-container, 贴 4 面窗口缩略图
      var full = typeof document.body !== 'undefined' && document.body.classList.contains('cube-fullscreen');
      if (full) {
        var g = gridEl(); if (g) g.classList.remove('active');
        hideCube(false);   // 显示 3D 魔方
        build3DMosaics();
        showWinToast('🔄 3D 魔方形态 — 4面显示窗口, 转动浏览工作区 (▣2回2D)');
      } else {
        var g2 = gridEl(); if (g2) g2.classList.add('active');
        hideCube(true);    // 隐藏魔方
        if (window.cube3dClearWinMosaics) window.cube3dClearWinMosaics();
        showWinToast('💠 已回 2D 九宫格');
      }
    } else {
      showWinToast('⚠ 无 3D 切换器');
    }
  }

  // ---- 构建 9 格 ----
  function buildGrid() {
    let g = gridEl(); if (!g) return;
    const bar = g.querySelector('#win-grid-bar');
    const ex = g.querySelector('#win-grid-expand');
    g.innerHTML = '';
    if (bar) g.appendChild(bar);
    if (ex) g.appendChild(ex);
    const box = document.createElement('div');
    box.className = 'grid-box';
    for (let i = 1; i <= 9; i++) {
      const cell = document.createElement('div');
      cell.className = 'win-cell' + (i === selectedCell ? ' sel' : '');
      cell.dataset.cell = i;
      cell.innerHTML = '<span class="cell-title"></span><img src="" alt=""/><span class="cell-num">▣' + i + '</span><span class="cell-type"></span>';
      cell.addEventListener('click', function(ev){
        if (!winModeActive) return;
        const c = parseInt(ev.currentTarget.dataset.cell);
        const w = gridWins.find(x => x.cell === c);
        if (w) { selectCell(c); if (w && w.id) activateWindow(w); }
      });
      box.appendChild(cell);
    }
    g.appendChild(box);
    g.classList.add('active');
  }

  function updateCell(cell, win) {
    const el = gridEl(); if (!el) return;
    const node = el.querySelector('.win-cell[data-cell="' + cell + '"]');
    if (!node) return;
    const t = node.querySelector('.cell-title');
    const ty = node.querySelector('.cell-type');
    if (t) t.textContent = win ? win.title : '';
    if (ty) ty.textContent = win ? (win.type === 'snapshot' ? '🖼' : win.type === 'text' ? '📝' : win.type === 'folder' ? '📂' : win.type === 'mode' ? '♟' : '') : '';
    const img = node.querySelector('img');
    if (win && win.id && win.type !== 'text') {
      img.style.display = '';
      // snapshot 槽位抓整屏, 或按 id/pid 抓窗口
      const url = win.type === 'snapshot'
        ? '/screenshot?t=' + Date.now()
        : '/win-thumb?id=' + encodeURIComponent(win.id) + '&t=' + Date.now();
      fetch(url, { cache: 'no-store' })
        .then(r => r.json())
        .then(d => {
          if (d && d.ok && d.b64) {
            img.src = 'data:image/png;base64,' + d.b64;
          } else { img.style.display = 'none'; node.style.background = win.type === 'snapshot' ? '#263044' : '#1a2230'; }
        }).catch(() => { img.style.display = 'none'; node.style.background = '#1a2230'; });
    } else {
      if (img) img.style.display = 'none';
      if (win && win.type === 'folder') node.style.background = '#243551';
      else if (win && win.type === 'mode') node.style.background = '#331a33';
      else if (win && win.type === 'text') node.style.background = '#192030';
      else if (win && win.type === 'snapshot') node.style.background = '#263044';
      else node.style.background = '#1a2230';
    }
  }

  function selectCell(c) {
    selectedCell = c;
    const el = gridEl(); if (!el) return;
    el.querySelectorAll('.win-cell').forEach(cell => cell.classList.toggle('sel', parseInt(cell.dataset.cell) === c));
    const w = gridWins.find(x => x.cell === c);
    if (w) {
      const typ = w.type === 'folder' ? '📂' : w.type === 'mode' ? '♟' : w.type === 'snapshot' ? '🖼' : w.type === 'text' ? '📝' : '';
      if (w.id) showWinToast('🪟 已选中[' + FACE_LABEL[curFace()] + '] ' + typ + ' ' + w.title + ' · ▣1激活 ▣3进入/展开');
      else if (w.sub) showWinToast('📂 已选中 ' + (w.title||'子仓库') + ' · ▣3进入');
      else showWinToast('🗂 已选中第 ' + c + ' 格 (空)');
    }
  }

  // ---- 渲染当前面 (来自 navigator 当前节点) ----
  function renderCurrentFace() {
    gridWins = [];
    const slots = curSlots();
    for (let i = 0; i < WIN_PER_FACE; i++) {
      const s = slots[i];
      const base = { cell: i + 1, title: s.label || '', type: s.type || 'empty', sub: s.sub || null };
      if (s.type === 'window') gridWins.push({ ...base, id: s.ref, pid: s.pid || '', cls: s.cls || '' });
      else if (s.type === 'snapshot') gridWins.push({ ...base, id: s.ref || 'snap:' + i, pid: '', cls: '' });
      else if (s.type === 'text') gridWins.push({ ...base, id: null, text: s.text || '' });
      else if (s.type === 'mode') gridWins.push({ ...base, id: null, modeKey: s.ref });
      else if (s.type === 'folder') gridWins.push({ ...base, id: null });
      else gridWins.push({ ...base, id: null, pid: '', cls: '' });
    }
    const el = gridEl(); if (!el) return;
    const bar = el.querySelector('#win-grid-bar');
    // 统计当前节点 4 面内容, 决定提示语
    var node = curNode();
    var totalFilled = 0, filledCur = 0;
    if (node) {
      ['U','D','F','B'].forEach(function(f){
        (node.faces[f]||[]).forEach(function(s){ if (s && s.type !== 'empty') { totalFilled++; if (f === curFace()) filledCur++; } });
      });
    }
    var empties = totalFilled === 0;
    if (bar) {
      if (empties) bar.textContent = '🗂 ' + crumbText() + ' · 空目录 › 用 ▣4存文本/▣6建夹/▣8快照 填充 · ▣9返回';
      else if (filledCur === 0 && totalFilled > 0) bar.textContent = '🧊 ' + crumbText() + ' · 本面无内容, 转U/D/F/B看共'+totalFilled+'项 · ▣9返回';
      else bar.textContent = '🧊 ' + crumbText() + ' · 面:' + FACE_LABEL[curFace()] + ' · 共'+totalFilled+'项 · ▣1激活 ▣3进入 ▣9返回';
    }
    for (let i = 1; i <= 9; i++) {
      const w = gridWins.find(x => x.cell === i);
      updateCell(i, (w && (w.id || w.sub)) ? w : null);
    }
    refreshThumbs();
  }

  // ---- 分配窗口到根 CubeNode 的 4 面 (F→U→D→B); 保留快照/文本/模式/文件夹槽 ----
  function distributeWindows(windows) {
    if (!cubeRoot) { renderCurrentFace(); return; }
    const saved = savedInjected || {};   // 持久化槽 (首帧)
    savedInjected = null;
    // 已有根节点: 保留非 window 类型槽位
    const prev = cubeRoot.faces || {};
    // 重置为 window 槽清空 (每帧从实时窗口重建), 保留非 window
    const order = ['F', 'U', 'D', 'B'];
    order.forEach(f => {
      if (!Array.isArray(cubeRoot.faces[f])) cubeRoot.faces[f] = new Array(9).fill(emptySlot());
      for (let ci = 0; ci < 9; ci++) {
        const rs = saved[f] && saved[f][ci];
        const ps = prev[f] && prev[f][ci];
        if (rs && rs.type !== 'window') {
          cubeRoot.faces[f][ci] = rs.type === 'snapshot'
            ? { type:'snapshot', label: rs.title || '🖼 快照', ref:'snap:'+ci }
            : rs.type === 'mode'
              ? { type:'mode', label: rs.label || '♟ 模式', ref: rs.ref }
              : rs.type === 'folder'
                ? { type:'folder', label: rs.label || '📂 文件夹', sub: rs.sub ? parseNode(rs.sub) : newCube('文件夹') }
                : { type:'text', label: rs.title || '📝 文本', text: rs.text || '' };
        } else if (ps && ps.type !== 'window') {
          // 运行时保留非窗口槽 (来自 ▣4/▣8/建文件夹/进模式)
        }
      }
    });
    // 填窗口到下一个空 window 槽位
    let k = 0;
    for (const w of windows) {
      let placed = false;
      while (k < 36) {
        const f = order[Math.floor(k / 9)];
        const ci = k % 9;
        const slot = cubeRoot.faces[f][ci];
        if (!slot || slot.type === 'empty' || slot.type === 'window') {
          cubeRoot.faces[f][ci] = { type:'window', label: w.title || w.name || '', ref: w.id, pid: w.pid || '', cls: w.cls || '', name: w.name || w.title || '' };
          k++; placed = true; break;
        }
        k++;
      }
      if (!placed) break;
    }
    // 顺手在空面(D/B)放置模式入口 + 示例文件夹 (已禁用: 用户要求清空默认手势)
    // seedModeSlots();
    renderCurrentFace();
  }
  // 在根节点空闲槽放置模式/文件夹入口 (仅首次; 用 meta.seeded 标记防重复)
  function seedModeSlots() {
    if (!cubeRoot) return;
    if (cubeRoot.meta.seeded) return;   // 已 seed 过
    cubeRoot.meta.seeded = true;
    var placed = 0;
    var seed = [
      { type:'mode', label:'♟ Emacs', ref:'emacs' },
      { type:'mode', label:'♟ 交互', ref:'interact' },
      { type:'mode', label:'♟ 策略', ref:'vocab' },
      { type:'mode', label:'♟ 安卓', ref:'board' },
      { type:'folder', label:'📂 我的仓库', sub: newCube('我的仓库') }
    ];
    ['D', 'B'].forEach(function(f){
      for (var ci=0; ci<9 && placed<seed.length; ci++) {
        var s = cubeRoot.faces[f][ci];
        if (!s || s.type === 'empty') {
          var se = seed[placed++];
          if (se.type === 'folder') {
            cubeRoot.faces[f][ci] = { type:'folder', label: se.label, sub: newCube('我的仓库') };
          } else {
            cubeRoot.faces[f][ci] = { type:'mode', label: se.label, ref: se.ref };
          }
        }
      }
    });
  }
  // 从持久化 JSON {faces} 重建 CubeNode (树解析)
  function parseNode(raw) {
    if (!raw || !raw.faces) return null;
    var n = { meta: { label: (raw.meta && raw.meta.label) || '子仓库' }, faces: {} };
    var order = ['F', 'U', 'D', 'B'];
    order.forEach(function(f){
      n.faces[f] = [];
      var arr = raw.faces[f] || [];
      for (var i=0;i<9;i++){
        var s = arr[i];
        if (!s) { n.faces[f].push(emptySlot()); }
        else if (s.type === 'window') n.faces[f].push({ type:'window', label:s.label||'', ref:s.ref, pid:s.pid||'', cls:s.cls||'' });
        else if (s.type === 'snapshot') n.faces[f].push({ type:'snapshot', label:s.label||'🖼', ref:'snap:'+i });
        else if (s.type === 'text') n.faces[f].push({ type:'text', label:s.label||'📝', text:s.text||'' });
        else if (s.type === 'mode') n.faces[f].push({ type:'mode', label:s.label||'♟', ref:s.ref });
        else if (s.type === 'folder') n.faces[f].push({ type:'folder', label:s.label||'📂', sub: parseNode(s.sub) || newCube('文件夹') });
        else n.faces[f].push(emptySlot());
      }
    });
    return n;
  }
  // 序列化 CubeNode (供保存 JSON)
  function serialize(slot) {
    if (!slot || slot.type === 'empty') return null;
    if (slot.type === 'window') return { type:'window', label: slot.label, ref: slot.ref };
    if (slot.type === 'snapshot') return { type:'snapshot', label: slot.label };
    if (slot.type === 'text') return { type:'text', label: slot.label, text: slot.text || '' };
    if (slot.type === 'mode') return { type:'mode', label: slot.label, ref: slot.ref };
    if (slot.type === 'folder') return { type:'folder', label: slot.label, sub: serNode(slot.sub) };
    return null;
  }
  function serNode(node) {
    if (!node) return null;
    var o = { meta: node.meta, faces: {} };
    ['F','U','D','B'].forEach(function(f){ o.faces[f] = (node.faces[f]||[]).slice(0,9).map(serialize); });
    return o;
  }

  // ============================================================
  // 模式 = Cube 子节点: 进入模式槽 → 其 subcube 是该模式的 9 绑定槽
  // ============================================================
  function buildModeSubCube(modeKey, label) {
    var sub = newCube(label || modeKey);
    // 该模式已知的一些绑定 (此骨架: 9 个占位, 标注 '切到该模式后用手势绑/用')
    try {
      var keys = [];
      if (modeKey === 'emacs' && typeof window.emacsBindings !== 'undefined') keys = window.emacsBindings;
      else if (modeKey === 'board' && typeof window.boardBindings !== 'undefined') keys = window.boardBindings;
      // 统一: 若有 bindings getter
      var getters = window.__modeSlotGetters || {};
      if (getters[modeKey]) keys = getters[modeKey]();
      var arr = keys || [];
      for (var ci=0; ci<9; ci++) {
        var e = arr[ci];
        var slot = e && e.action ? { type:'mode', label: (e.label||e.action), ref: modeKey+'.'+ci } : { type:'text', label: '▪ 槽'+(ci+1), text: '' };
        sub.faces['F'][ci] = slot;
      }
    } catch(e) {}
    return sub;
  }



  function refreshThumbs() {
    if (!winModeActive || !liveThumb) return;
    let idx = 0;
    function next() {
      if (idx >= gridWins.length) return;
      const w = gridWins[idx++];
      if (w && w.id) updateCell(w.cell, w);
      setTimeout(next, 120);
    }
    next();
  }

  function refreshWindows() {
    if (!winModeActive) return;
    fetch('/windows', { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        if (d && Array.isArray(d.windows)) {
          const wins = d.windows.map(w => ({ id: w.id, title: w.name || '', pid: w.pid || '', cls: w.cls || '' }));
          distributeWindows(wins);
        }
      }).catch(()=>{});
  }
  function startPoll() {
    clearInterval(pollTimer); clearInterval(thumbTimer);
    refreshWindows();
    pollTimer = setInterval(refreshWindows, 5000);
    thumbTimer = setInterval(refreshThumbs, 15000);
    refreshThumbs();
  }
  function stopPoll() {
    if (pollTimer) clearInterval(pollTimer);
    if (thumbTimer) clearInterval(thumbTimer);
    pollTimer = thumbTimer = null;
  }

  // ---- 3D 魔方贴面: 把 4 面×9 槽位内容贴到魔方 U/D/F/B 面 ----
  function fetchThumb(id, cb) {
    if (thumbCache[id]) return cb(thumbCache[id]);
    fetch('/win-thumb?id=' + encodeURIComponent(id) + '&t=' + Date.now(), { cache: 'no-store' })
      .then(r => r.json()).then(d => {
        if (d && d.ok && d.b64) { thumbCache[id] = 'data:image/png;base64,' + d.b64; }
        cb(thumbCache[id] || '');
      }).catch(() => cb(''));
  }
  function build3DMosaics() {
    if (typeof window.cube3dApplyWinMosaics !== 'function') return;
    var node = curNode() || cubeRoot;
    if (!node) return;
    var slotsByFace = {};
    var need = [];
    ['U', 'D', 'F', 'B'].forEach(f => {
      slotsByFace[f] = [];
      var arr = (node.faces[f] || []);
      for (var i = 0; i < 9; i++) {
        var s = arr[i];
        if (s && s.type === 'window' && s.ref) {
          slotsByFace[f].push({ type: 'window', label: s.label || '', thumb: thumbCache[s.ref] || '', _id: s.ref });
          if (!thumbCache[s.ref]) need.push({ f: f, i: i, id: s.ref, label: s.label || '' });
        } else if (s && s.type === 'snapshot') {
          slotsByFace[f].push({ type: 'snapshot', label: s.label || '快照', thumb: '' });
          need.push({ f: f, i: i, snap: true, id: 's' });
        } else if (s && s.type === 'text') {
          slotsByFace[f].push({ type: 'text', label: s.label || '📝 文本' });
        } else if (s && s.type === 'folder') {
          slotsByFace[f].push({ type: 'text', label: '📂 ' + (s.label || '文件夹') });
        } else if (s && s.type === 'mode') {
          slotsByFace[f].push({ type: 'text', label: '♟ ' + (s.label || '模式') });
        } else {
          slotsByFace[f].push({ type: 'empty', label: '' });
        }
      }
    });
    function fillNeeded() {
      var pending = need.length; if (pending === 0) { apply(); return; }
      need.forEach(n => {
        if (n.snap) {
          fetch('/screenshot?t=' + Date.now(), { cache: 'no-store' })
            .then(r => r.json()).then(d => { if (d.ok && d.b64) slotsByFace[n.f][n.i].thumb = 'data:image/png;base64,' + d.b64; if (--pending === 0) apply(); })
            .catch(() => { if (--pending === 0) apply(); });
        } else {
          fetchThumb(n.id, function(b64){ slotsByFace[n.f][n.i].thumb = b64 || ''; slotsByFace[n.f][n.i].label = n.label; if (--pending === 0) apply(); });
        }
      });
    }
    function apply() { if (typeof window.cube3dApplyWinMosaics === 'function') window.cube3dApplyWinMosaics(slotsByFace); }
    if (need.length) fillNeeded(); else apply();
  }

  // ---- 3D 信息仓库持久化 (统一 CUBE 树) ----
  function loadSavedSlots() {
    if (!cubeRoot) return;
    fetch('/window-slots', { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        if (!d || !d.ok || !d.saved || !d.saved.faces) return;
        // 保存的是完整树: 用其 faces 作为首帧注入 (distributeWindows 逐格保留非窗口槽)
        savedInjected = d.saved.faces;
        // 也重建仓库树 (含子文件夹): 若存在子树则并入
        if (d.saved.faces && !d.saved.childrenRebuilt) {
          // 根节点窗口槽稍后由 refreshWindows 填充; 注入解析的子树到这个骨架
          if (cubeRoot && cubeRoot.meta) {}
        }
        refreshWindows();
      }).catch(()=>{});
  }
  function saveSlots() {
    if (!cubeRoot) return;
    var tree = serNode(cubeRoot);   // 序列化整棵树 (folder/mode 递归)
    fetch('/window-slots', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ faces: tree ? tree.faces : {}, tree: tree }) })
      .then(r => r.json()).then(d => showWinToast(d && d.ok ? '💾 CUBE 仓库已保存到 window-slots.json' : '⚠ 保存失败'))
      .catch(() => showWinToast('⚠ 保存失败'));
  }

  // ================================================================
  // 展开 (子窗口) — 文件管理器式递归
  // ================================================================
  function openExpand() {
    const e = gridEl(); if (!e) return;
    const ex = e.querySelector('#win-grid-expand');
    const box = e.querySelector('.grid-box');
    if (!ex || !box) return;
    expandOpen = true;
    box.style.display = 'none';      // 隐藏九宫格, 显示展开面板
    ex.style.display = 'flex';
    renderExpand();
  }
  function closeExpand() {
    const e = gridEl(); if (!e) return;
    const ex = e.querySelector('#win-grid-expand');
    const box = e.querySelector('.grid-box');
    expandOpen = false;
    if (ex) ex.style.display = 'none';
    if (box) box.style.display = '';
  }

  // 展开选中窗口的同进程子窗口 → 构建子Cube并下钻 (统一树导航)
  function expandChildrenToFolder(w) {
    console.log('[winmode:expandWindow] w=', w && w.title);
    if (!w || !w.id) { showWinToast('⚠ 该槽位无窗口'); return; }
    if (!w.pid) { showWinToast('⚠ 无 PID, 无法取子窗口'); return; }
    fetch('/children?pid=' + encodeURIComponent(w.pid), { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        if (!d.ok) throw new Error('err');
        const subs = (d.windows || []).filter(x => x.id !== w.id);
        var sub = newCube(w.title + ' 的子窗口');
        if (subs.length) {
          subs.slice(0, 9).forEach(function(ch, i) {
            sub.faces['F'][i] = { type:'window', label: ch.name || ch.cls || '窗口', ref: ch.id, pid: w.pid, cls: ch.cls || '' };
          });
        } else {
          sub.faces['F'][0] = { type:'text', label:'无子窗口', text:'' };
        }
        // 把该子cube挂到选中的窗口槽, 作为其 sub (持久化/递归)
        curSlots()[selectedCell - 1] = { type:'folder', label: w.title, sub: sub };
        drillInto({ label: w.title, sub: sub });
      }).catch(() => { // 回落旧展开
        expandChildrenOf(w);
      });
  }

  // 展开选中槽位窗口的子窗口 (同 PID)
  function expandChildrenOf(w) {
    if (!w || !w.id) { showWinToast('⚠ 该槽位无窗口, 无法展开'); return; }
    if (!w.pid) { showWinToast('⚠ 无 PID, 无法取子窗口'); return; }
    fetch('/children?pid=' + encodeURIComponent(w.pid), { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        if (!d.ok) throw new Error('err');
        const subs = (d.windows || []).filter(x => x.id !== w.id);
        // 存储到当前展开导航
        navPath.push({ label: w.title, id: w.id, pid: w.pid, subs: subs, win: w });
        openExpand();
        renderExpand();
      }).catch(() => showWinToast('⚠ 取子窗口失败'));
  }
  // 展开"/screenshot"作为子节点 (存储快照的"内容")
  function addSnapshotAsChild(slot) {
    navPath.push({ label: '屏幕快照', id: 'snap:' + Date.now(), type: 'snapshot', win: null });
    openExpand();
    renderExpand();
  }

  function renderExpand() {
    const e = gridEl(); if (!e) return;
    const ex = e.querySelector('#win-grid-expand');
    if (!ex) return;
    const head = ex.querySelector('#win-expand-head');
    const list = ex.querySelector('#win-expand-list');
    const pathStr = navPath.map(p => p.label).join(' › ');
    head.innerHTML = '<span class="root">🧊 ' + '面:' + FACE_LABEL[currentFace] + '</span><span class="path">› ' + pathStr + '</span>';
    list.innerHTML = '';
    list.className = 'win-expand-grid';
    list.style.display = 'grid';
    list.style.gridTemplateColumns = 'repeat(3, 1fr)';
    list.style.gridTemplateRows = 'repeat(3, 1fr)';
    list.style.gap = '6px';
    const current = navPath[navPath.length - 1];
    const items = (current && current.subs) || [];
    if (!items || items.length === 0) {
      list.className = ''; list.id = 'win-expand-list';
      list.innerHTML = '<div class="empty">(该窗口无子窗口 / 标签页)<br>按 R→R\'→▣9 返回</div>';
      return;
    }
    // 用主九宫格同款 win-cell 网格; 所有子项都保留, 有画面显示画面, 无画面显示大标题文字块
    items.forEach(function(s, k) {
      const d = document.createElement('div');
      d.className = 'win-cell sub-cell sub-title-cell';
      d.dataset.sub = k;
      d.style.display = '';
      d.style.cursor = 'pointer';
      d.innerHTML = '<span class="cell-title"></span><img src="" alt=""/><span class="cell-num">#' + (k + 1) + '</span>';
      const title = d.querySelector('.cell-title');
      title.textContent = (s.cls || s.name || '窗口') + ' — ' + (s.name || s.cls || '');
      // 若名字过于重复(同应用多窗口), 简化显示
      const dt = d.querySelector('.cell-title');
      dt.style.whiteSpace = 'normal'; dt.style.wordBreak = 'break-word'; dt.style.padding = '10px';
      const img = d.querySelector('img');
      img.style.display = 'none';       // 默认无图, 有图才显示
      d.style.background = '#182334';   // 兜底纯色
      fetch('/win-thumb?id=' + encodeURIComponent(s.id) + '&t=' + Date.now(), { cache: 'no-store' })
        .then(r => r.json())
        .then(d2 => {
          if (d2 && d2.ok && d2.b64) {
            img.src = 'data:image/png;base64,' + d2.b64;
            img.style.display = '';      // 有画面: 显示真实窗口画面
            dt.style.display = 'none';   // 有图则不重叠标题, 用底部条
          } else {
            // 无画面: 保持大标题文字块
            dt.style.color = '#dfe8f3'; dt.style.fontSize = '14px'; dt.style.lineHeight = '1.4';
          }
        }).catch(() => { dt.style.color = '#dfe8f3'; dt.style.fontSize = '14px'; });
      d.addEventListener('click', function(){ activateWindow({ id: s.id }); showWinToast('🪟 已切换: ' + (s.name || s.cls)); closeExpand(); });
      list.appendChild(d);
    });
  }
  function esc(s){ return (s||'').replace(/[<>&"]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c])); }

  // ================================================================
  // 手势
  // ================================================================
  function onWinGesture(seq) {
    if (!winModeActive || !seq || !seq.length) return;
    if (seq.join('') === "L'L'L'L'") { exitWinMode(); showWinToast('已退出窗口模式'); return; }
    if (seq.length !== 4) return;
    const curBase = (seq[1] || '').replace(/'/g, '');
    const g = typeof groupIdx === 'function' ? groupIdx(seq[0], seq[1]) : -1;

    // R→R' 组 (32/33): 全局动作
    if (g === 32 || g === 33) {
      let s = -1;
      try { s = GestureEngine.getBlockSlot(seq); } catch(e) {}
      if (s === 1) { onWinConfirm(seq); }
      else if (s === 9) { // ▣9: 返回 / 取消
        if (expandOpen) { closeExpand(); }
        else if (navigator.length > 1) { backLevel(); }
        else { selectedCell = 0; selectCell(9); showWinToast('已取消选择'); }
      }
      else if (s === 3) { drillSelected(); }   // ▣3: 进入 (子窗口/文件夹/模式)
      else if (s === 2) { toggleForm(); }
      else if (s === 8) {
        // 存储屏幕快照到当前选中槽位
        const slots = curSlots();
        if (selectedCell >= 1 && selectedCell <= 9) {
          slots[selectedCell - 1] = { type:'snapshot', label: '🖼 快照 ' + new Date().toLocaleTimeString(), ref:'snap:'+Date.now() };
          renderCurrentFace();
          showWinToast('🖼 已存快照 [面:' + curFace() + '] 第' + selectedCell + '格 (▣5保存)');
        }
      }
      else if (s === 4) {
        // 存文本到选中槽位
        if (selectedCell >= 1 && selectedCell <= 9) {
          // ⚠️ Electron 不支持 window.prompt(); 统一用 init.js 的 askText (页面内输入框)
          window.askText('输入要存入的文本', '文本', '', function (txt) {
            const slots = curSlots();
            slots[selectedCell - 1] = { type:'text', label: ((txt || '').slice(0, 20) || '📝 文本'), text: txt || '' };
            renderCurrentFace();
            showWinToast('📝 已存文本 [面:' + curFace() + '] 第' + selectedCell + '格 (▣5保存)');
          });
        }
      }
      else if (s === 5) { saveSlots(); }
      else if (s === 6) { newFolderSlot(); }   // ▣6: 新建文件夹(空子Cube)
      return;                                     // 全局动作处理完毕, 提前返回
    }

    // 切面 (U/D/F/B)
    if (FACE_WIN.indexOf(curBase) >= 0) {
      if (curFace() !== curBase) {
        // 切换到新面: 同步 navigator (switchFace 更新顶.face + 渲染)
        switchFace(curBase);
        let first = gridWins.find(x => x.cell === 1);
        selectCell(1);
        showWinToast('🧊 切到 ' + FACE_LABEL[curBase] + (first && first.id ? ' · ' + first.title : ''));
        return;
      }
      let slot = -1;
      try { slot = GestureEngine.getBlockSlot(seq); } catch(e) {}
      if (slot >= 1 && slot <= 9) {
        const w = gridWins.find(x => x.cell === slot);
        selectCell(slot);
        if (w && w.id) showWinToast('🪟 已选中[' + FACE_LABEL[curFace()] + '] ' + w.title + ' · ▣1激活 ▣3展开');
        else showWinToast('🪟 已选中第 ' + slot + ' 格 (空)');
      }
      return;
    }
    showWinToast('⚠ ' + curBase + ' 面 (R/L) 不存储窗口');
  }

  // ---- 动作: 新建文件夹槽 (▣6) ----
  function newFolderSlot() {    if (selectedCell >= 1 && selectedCell <= 9) {
      window.askText('新建文件夹', '文件夹名', '', function (name) {
        const slots = curSlots();
        slots[selectedCell - 1] = { type:'folder', label: (name || '📂 文件夹'), sub: newCube('文件夹') };
        renderCurrentFace();
        showWinToast('📂 已建文件夹 [面:' + curFace() + '] 第' + selectedCell + '格 (▣3进入)');
      });
    } else showWinToast('⚠ 先选中一格再 ▣6 建文件夹');
  }
  // ---- 动作: ▣3 进入选中槽位 (子窗口/文件夹/模式) ----
  function drillSelected() {
    console.log('[winmode:drill] selCell=', selectedCell, 'gridWinsLen=', gridWins.length);
    const w = gridWins.find(x => x.cell === selectedCell);
    if (!w) { showWinToast('⚠ 先选中一格'); return; }
    if (w.type === 'folder' && w.sub) { drillInto(w); return; }
    if (w.type === 'mode') {
      // 进入模式子Cube (该模式9绑定槽)
      var sub = buildModeSubCube(w.modeKey, w.title);
      curSlots()[selectedCell - 1] = { type:'mode', label: w.title, ref: w.modeKey, sub: sub };
      navigator.push({ node: sub, face: 'F' }); currentFace = 'F'; closeExpand(); renderCurrentFace();
      // 真正切换到该模式: 若未启用则临时启用 (模式=Cube节点, 进入节点即启用)
      try {
        if (typeof applyModesConfig === 'function' && w.modeKey && isModeEnabled && !isModeEnabled(w.modeKey)) {
          modesMeta[w.modeKey].enabled = true;
          applyModesConfig({ modes: (function(){ var o={}; o[w.modeKey]=true; return o; })() });
        }
      } catch(e) {}
      if (typeof handleSystemCommand === 'function') {
        var cmdMap = { emacs:'!toggleEmacsMode', interact:'!toggleInteractMode', vocab:'!toggleVocabMode', board:'!toggleBoardMode' };
        var cmd = cmdMap[w.modeKey] || ('!toggleActionMode');
        handleSystemCommand(cmd);
      }
      showWinToast('♟ 已进入模式: ' + (w.title||w.modeKey));
      return;
    }
    if (w.id && w.pid) { expandChildrenToFolder(w); return; }  // 窗口 → 拉同进程子窗口形成子cube
    if (w.id) expandChildrenOf(w);   // 无pid回落旧展开
    else showWinToast('⚠ 该槽位不可进入');
  }

  function onWinConfirm(seq) {
    let s = -1;
    try { s = GestureEngine.getBlockSlot(seq); } catch(e) {}
    if (s === 1 && selectedCell) {
      const w = gridWins.find(x => x.cell === selectedCell);
      if (w && w.id) { activateWindow(w); showWinToast('🪟 已弹出: ' + w.title); }
      else showWinToast('🪟 该格无窗口');
    }
  }

  function activateWindow(w) {
    if (!w || !w.id) return;
    if (String(w.id).indexOf('snap:') === 0) { showWinToast('🖼 快照槽位 (不可激活窗口)'); return; }
    fetch('/window-activate', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ id: w.id })
    }).then(r=>r.json()).catch(()=>{});
  }

  function showWinToast(msg) { if (typeof showToast === 'function') showToast(msg, false); }

  // 立即暴露
  window.gotoWinMode = function(bool) { if (bool === false) exitWinMode(); else enterWinMode(); };
  window.winModeActiveGetter = function(){ return winModeActive; };
  window.onWinGesture = onWinGesture;
  window.onWinConfirm = onWinConfirm;
  // 诊断 getter (统一树结构验证)
  window.__cubeDiag = function() {
    function s2j(s){ if(!s||s.type==='empty') return null; var o={type:s.type,label:(s.label||'').slice(0,14)};
      if(s.type==='window'){o.ref=s.ref;} if(s.type==='mode'){o.ref=s.ref;} if(s.type==='text'){o.txt=(s.text||'').slice(0,10);} if(s.sub){o.sub='cube';} return o; }
    var root = cubeRoot;
    var faces = {};
    ['U','D','F','B'].forEach(function(f){ faces[f] = (root&&root.faces[f]||[]).map(s2j); });
    var navNode = curNode(), navFace = curFace();
    return JSON.stringify({ rootFaces: faces, navDepth: navigator.length, navFace: navFace,
      currentLabel: navigator.length ? (navigator[navigator.length-1].node.meta.label||'') : (cubeRoot&&cubeRoot.meta.label||''),
      navSlots: (navNode?navNode.faces[navFace]||[]:[]).map(s2j),
      gridPid: (function(){ var n=gridWins.find(x=>x.cell===selectedCell); return n?(n.pid||(n.id||'')):null; })(),
      gridId: (function(){ var n=gridWins.find(x=>x.cell===selectedCell); return n?n.id:null; })(),
      selCell: selectedCell });
  };
  window.__cubeResetToRoot = function() { navigator = [{ node: cubeRoot, face: 'F' }]; currentFace = 'F'; selectedCell = 0; renderCurrentFace(); return 'reset to root'; };
  window.__cubeDrillCell = function(c) { selectedCell = c; drillSelected(); return 'drill cell '+c; };
  window.__cubeLogHooks = function() {
    var oldD = window.drillSelected, oldS = window.switchFace;
    // wrap: log
    return 'hooks'; 
  };
})();
