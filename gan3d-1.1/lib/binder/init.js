// ================================================================
// lib/binder/init.js — // 初始化: DOM 事件绑定/init/导入导出文件/全屏/3D 视图/网格轮询 + 工具函数
// 由 scripts/split-binder.py 自动切分 (行为零变化重构)
// ================================================================

let toastTimer = null;

// 📝 页面内文本输入 —— Electron 不支持 window.prompt() (直接返回 null, 点了没反应),
//    所以统一用 bindings.js 的 openInputModal; 没有它时才退回原生 prompt。
function askText(title, label, defVal, onOk) {
  if (typeof window.openInputModal === 'function') {
    window.openInputModal({
      title: title,
      fields: [{ key: 'v', label: label, value: String(defVal == null ? '' : defVal) }],
      onOk: function (vals) { onOk(String((vals && vals.v) || '')); }
    });
    return;
  }
  var r = prompt(title, defVal == null ? '' : String(defVal));
  if (r === null) return;
  onOk(r);
}
window.askText = askText;

// showToast(msg, isWarn, onClick) — 第 3 参数可选: 传入后 toast 可点击 (如分页阅读 Agent 回答)
function showToast(msg, isWarn, onClick) {
  if (window.__toastQuiet) return;   // 手势/导航广播处理期间静默, 不打印任何提示
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = isWarn ? 'show warn' : 'show';
  el.onclick = null;
  if (typeof onClick === 'function') {
    el.classList.add('clickable');
    el.onclick = function () { try { onClick(); } catch (e) { console.log('toast click ×', e); } el.className = ''; el.onclick = null; };
  }
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; el.onclick = null; }, 2500);
}

// ℹ️ 顶部信息条 (dsh-answer / 常用信息方块): 显示在网页上方, 不占中间; 点正文或 📄 打开分页;
//    ⚠ toast 在 WS 导航处理期间被 __toastQuiet 静默 → 所以信息类回答不能只靠 showToast (会"无法展示")
let _infoTimer = null, _infoBound = false;
function _infoBind() {
  if (_infoBound) return;
  var el = document.getElementById('info-banner');
  if (!el) return;
  _infoBound = true;
  var closeBtn = document.getElementById('info-banner-close');
  var moreBtn = document.getElementById('info-banner-more');
  var bodyEl = document.getElementById('info-banner-body');
  if (closeBtn) closeBtn.addEventListener('click', function (e) { e.stopPropagation(); window.hideInfoBanner(); });
  if (moreBtn) moreBtn.addEventListener('click', function (e) { e.stopPropagation(); if (window.__readerOpen) window.__readerOpen(0); });
  if (bodyEl) bodyEl.addEventListener('click', function () { if (window.__readerOpen) window.__readerOpen(0); });
}
function showInfoBanner(title, text) {
  var el = document.getElementById('info-banner');
  if (!el) { if (window.showToast) window.showToast(String(title || '') + ' → ' + String(text || ''), false); return; }
  _infoBind();
  var tEl = document.getElementById('info-banner-title');
  var bEl = document.getElementById('info-banner-body');
  if (tEl) tEl.textContent = title || '信息';
  if (bEl) { bEl.textContent = String(text == null ? '' : text); bEl.scrollTop = 0; }
  el.hidden = false;
  el.classList.add('show');
  if (_infoTimer) clearTimeout(_infoTimer);
  var n = String(text == null ? '' : text).length;
  var ms = 5000 + Math.min(15000, n * 120);   // 短答案 ~5s, 长答案最多 20s
  _infoTimer = setTimeout(function () { window.hideInfoBanner(); }, ms);
}
window.showInfoBanner = showInfoBanner;
window.hideInfoBanner = function () {
  var el = document.getElementById('info-banner');
  if (el) { el.classList.remove('show'); el.hidden = true; }
  if (_infoTimer) { clearTimeout(_infoTimer); _infoTimer = null; }
};

// ================================================================
// 10. INITIALIZATION & EVENT BINDING
// ================================================================
// ── 动态渲染模式标签栏 (按 enabledModes, 默认仅动作模式) ──
function renderModeTabs() {
  var bar = document.getElementById('lib-tab-bar');
  if (!bar) return;
  // (可选)补一个「➕ 模式库」入口, 用于启用/下载交互/Emacs/安卓
  bar.innerHTML = '';
  enabledModes.forEach(function(key) {
    var meta = modesMeta[key];
    if (!meta) return;
    var b = document.createElement('button');
    b.className = 'lib-tab' + (key === currentTab ? ' active' : '');
    b.dataset.tab = key;
    b.textContent = meta.icon + ' ' + meta.label;
    bar.appendChild(b);
  });
  // 「➕ 模式库」按钮: 打开模式库弹窗 (启用/下载可选模式)
  var libBtn = document.createElement('button');
  libBtn.className = 'lib-tab';
  libBtn.id = 'lib-tab-library';
  libBtn.textContent = '➕ 模式库';
  libBtn.title = '下载/启用 交互、Emacs、安卓 模式';
  libBtn.addEventListener('click', function(){ if (typeof openModeLibrary === 'function') openModeLibrary(); });
  bar.appendChild(libBtn);
}

function init() {
  // 默认: 仅动作模式已启用; 交互/Emacs/安卓 默认从库里可选启用
  applyModesConfig(appConfig);
  renderModeTabs();
  // 灌入预置板快捷键默认绑定 (已禁用: 用户要求清空默认手势, 以空库起步)
  // if (typeof seedBoardDefaults === 'function') seedBoardDefaults();
  // Render static UI
  renderCatPills();
  renderActionLibrary();
  renderGestureGrid();
  updateBindingCount();
  updateModeIndicator();
  // ── 默认: 只用 2D 显示, 隐藏 3D 魔方面板 + 手势槽位网格 ──
  // 默认 3D: 显示 3D 魔方面板 (默认视图 = 3D)
  cubePanelVisible = true;
  // 默认 3D: 直接显示 3D 魔方 + 自动贴递归 2D 内容到六面
  cubePanelVisible = true;
  var cp = document.getElementById('cube-panel');
  if (cp) cp.classList.remove('hidden');
  var gp = document.getElementById('gesture-panel');
  if (gp) gp.style.display = 'none';   // 隐藏手势快捷键槽位
  var ap = document.getElementById('action-panel');
  if (ap) ap.style.display = 'none';   // 隐藏旧动作库/拖拽绑定
  var btc = document.getElementById('btn-toggle-cube');
  if (btc) { btc.textContent = '📦 隐藏魔方'; btc.style.display = ''; }
  var bn3 = document.getElementById('btn-nav3d');
  if (bn3) bn3.style.display = '';  // 显示贴3D按钮
  // 默认打开 3D 全屏: 初始化 cube + 自动贴递归 2D 内容到六面 + 进入全屏
  setTimeout(function(){
    if (window.nav2dOpen) window.nav2dOpen(false);
    if (window.initCube) window.initCube();
    if (window.nav2dSet3D) window.nav2dSet3D(true);   // 自动贴面 (效果同 2D)
    if (window.toggleCubeFullscreen) { if (!document.body.classList.contains('cube-fullscreen')) window.toggleCubeFullscreen(); }
    if (window._resizeCube) window._resizeCube();
    // 刷新后默认进入视角 1 (等布局/canvas 尺寸稳定, 保证比例与手动切换一致)
    setTimeout(function(){
      if (window._resizeCube) window._resizeCube();
      if (window.switch3DView) window.switch3DView(0);
    }, 900);
  }, 400);
  // 🗺 递归 CUBE 2D 节点可视化: 打开/返回/回根
  var btnNav2d = document.getElementById('btn-nav2d');
  if (btnNav2d) btnNav2d.addEventListener('click', function(){ if (window.nav2dOpen) window.nav2dOpen(); });
  // 🖥 2D ↔ 3D 显示切换
  var btnView = document.getElementById('btn-view2d3d');
  var curView = '3d';   // 默认 3D
  var cubePanelEl = document.getElementById('cube-panel');
  if (btnView) btnView.addEventListener('click', function(){
    if (curView === '2d') {
      // 切到 3D: 隐藏 2D 面板, 显示 3D 魔方
      if (window.nav2dOpen) window.nav2dOpen(false);
      if (cubePanelEl) cubePanelEl.classList.remove('hidden');
      cubePanelVisible = true;
      curView = '3d';
      btnView.textContent = '🗺 转2D';
      // 确保 3D 初始化 + 按 2D 内容贴到六面 (效果与 2D 一致)
      if (window.initCube) window.initCube();
      if (window.nav2dSet3D) window.nav2dSet3D(true);
      var b3 = document.getElementById('btn-nav3d');
      if (b3) { b3.style.display = ''; b3.classList.add('active'); }
      if (window._resizeCube) window._resizeCube();
    } else {
      // 切回 2D
      if (cubePanelEl) cubePanelEl.classList.add('hidden');
      cubePanelVisible = false;
      curView = '2d';
      btnView.textContent = '🖥 转3D';
      var b3 = document.getElementById('btn-nav3d');
      if (b3) { b3.style.display = 'none'; b3.classList.remove('active'); }
      if (window.nav2dSet3D) window.nav2dSet3D(false);
      if (window.nav2dOpen) window.nav2dOpen(true);
    }
  });
  // 初始: 默认 3D, 按钮文字="转2D" (点它可切到 2D)
  if (btnView) btnView.textContent = '🗺 转2D';
  // 🎥 RR'9 (toggle-mode/切换) → 切到 3D 视图
  window.switchTo3D = function(){
    if (curView === '3d') return;
    if (window.nav2dOpen) window.nav2dOpen(false);
    if (cubePanelEl) cubePanelEl.classList.remove('hidden');
    cubePanelVisible = true;
    curView = '3d';
    if (btnView) btnView.textContent = '🗺 转2D';
    if (window.initCube) window.initCube();
    if (window.nav2dSet3D) window.nav2dSet3D(true);
    var b3 = document.getElementById('btn-nav3d');
    if (b3) { b3.style.display = ''; b3.classList.add('active'); }
    if (window.toggleCubeFullscreen) { if (!document.body.classList.contains('cube-fullscreen')) window.toggleCubeFullscreen(); }
    if (window._resizeCube) window._resizeCube();
    try { if (window.__cubeSetDirty) window.__cubeSetDirty(); } catch(_) {}
  };
  // 🖥 切到 2D 面板 (选中方块落定时用 — 与按钮同逻辑)
  window.switchTo2D = function(){
    if (curView === '2d') return;
    if (cubePanelEl) cubePanelEl.classList.add('hidden');
    cubePanelVisible = false;
    curView = '2d';
    if (btnView) btnView.textContent = '🖥 转3D';
    var b3 = document.getElementById('btn-nav3d');
    if (b3) { b3.style.display = 'none'; b3.classList.remove('active'); }
    if (window.nav2dSet3D) window.nav2dSet3D(false);
    if (window.nav2dOpen) window.nav2dOpen(true);
  };
  // ── 模式切换按钮: 3D 导航模式 ↔ 槽位显示模式 ──
  // 由于手势路由已自动共存, 此按钮主要切换「工作界面 + currentMode」:
  //   3D 导航: currentMode=action, 显示 3D 魔方递归导航, 隐藏槽位网格
  //   槽位显示: currentMode=slot, 显示 2D 手势槽位网格(浏览/选中槽位), 收起 3D
  var navMode3D = true;   // 当前视角焦点: true=3D导航, false=槽位
  var navMode3DReturn = null; // 从槽位模式返回时恢复的父模式
  window.setNavMode3D = function(on) {
    var to3D = !!on;
    if (to3D === navMode3D) { updateModeSwitchBtn(); return; }
    navMode3D = to3D;
    if (to3D) {
      // → 3D 导航: 退出槽位浏览, 回父模式/action, 显示 3D 魔方
      if (currentMode === 'slot') currentMode = navMode3DReturn || 'action';
      navMode3DReturn = null;
      if (window.nav2dOpen) window.nav2dOpen(false);
      if (cubePanelEl) cubePanelEl.classList.remove('hidden');
      cubePanelVisible = true;
      curView = '3d';
      if (btnView) btnView.textContent = '🗺 转2D';
      if (window.initCube) window.initCube();
      if (window.nav2dSet3D) window.nav2dSet3D(true);
      var b3 = document.getElementById('btn-nav3d');
      if (b3) { b3.style.display = ''; b3.classList.add('active'); }
      var sBadge = document.getElementById('slot-sub-badge'); if (sBadge) sBadge.style.display = 'none';
      if (window._resizeCube) window._resizeCube();
    } else {
      // → 槽位显示: 进入槽位浏览, 显示 2D 手势槽位网格, 收起 3D
      if (currentMode !== 'slot') { navMode3DReturn = currentMode; currentMode = 'slot'; }
      if (cubePanelEl) cubePanelEl.classList.add('hidden');
      cubePanelVisible = false;
      curView = '2d';
      if (btnView) btnView.textContent = '🖥 转3D';
      var b3 = document.getElementById('btn-nav3d');
      if (b3) { b3.style.display = 'none'; b3.classList.remove('active'); }
      if (window.nav2dSet3D) window.nav2dSet3D(false);
      if (window.nav2dOpen) window.nav2dOpen(false);
      var gp = document.getElementById('gesture-panel');
      if (gp) gp.style.display = '';
      // 回槽位/2D: 同时恢复侧边动作库, 并离开纯魔方全屏(避免 CSS 把两侧面板藏掉)
      var apx = document.getElementById('action-panel');
      if (apx) apx.style.display = '';
      if (document.body) document.body.classList.remove('cube-fullscreen');
    }
    updateModeIndicator();
    if (window.renderGestureGrid) window.renderGestureGrid();
    if (typeof syncUiMode === 'function') syncUiMode();   // 同步 server uiMode (slot=只广播不执行)
    updateModeSwitchBtn();
    // ── 让「3D导航/槽位」真正影响手势路由: 3D导航→nav_stream ON; 槽位→OFF(纯4步和弦) ──
    try {
      fetch('/nav-stream', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: !!navMode3D })
      }).then(function(r){ return r.json(); }).then(function(d){
        if (d && typeof d.navStreamMode === 'boolean' && window.updateNavStreamIndicator) {
          window.updateNavStreamIndicator(d.navStreamMode);
        }
      }).catch(function(){});
    } catch (_e) {}
  };
  function updateModeSwitchBtn() {
    var b = document.getElementById('btn-mode-switch');
    if (!b) return;
    if (navMode3D) { b.textContent = '🔍 切到槽位'; b.style.borderColor = 'var(--blue)'; b.style.color = '#7fd1ff'; }
    else { b.textContent = '🧭 切到3D导航'; b.style.borderColor = 'var(--green)'; b.style.color = 'var(--green)'; }
  }
  var btnModeSwitch = document.getElementById('btn-mode-switch');
  if (btnModeSwitch) btnModeSwitch.addEventListener('click', function(){
    window.setNavMode3D(!navMode3D);
  });
  // 初始状态: 3D 导航
  updateModeSwitchBtn();

  // ◈ 贴3D: 把递归 2D 贴到魔方六个面 (翻转)
  var btnNav3d = document.getElementById('btn-nav3d');
  var nav3dOn = false;
  if (btnNav3d) btnNav3d.addEventListener('click', function(){
    if (!window.nav2dSet3D) return;
    nav3dOn = !nav3dOn;
    btnNav3d.classList.toggle('active', nav3dOn);
    window.nav2dSet3D(nav3dOn);
  });
  var backBtn = document.getElementById('nav2d-back');
  if (backBtn) backBtn.addEventListener('click', function(){ if (window.nav2dBack) window.nav2dBack(); });
  var rrBtn = document.getElementById('nav2d-reroot');
  if (rrBtn) rrBtn.addEventListener('click', function(){
    fetch('/nav-reset', { method:'POST', headers:{'Content-Type':'application/json'}, body:'{}' })
      .then(r=>r.json()).then(function(){ if (window.nav2dRefresh) window.nav2dRefresh(); });
  });
  // 递归 CUBE 导航流: 徽标监听 + 从 /status 同步 server 导航流模式
  if (typeof setupNavStreamUI === 'function') setupNavStreamUI();
  fetch('/status').then(function(r){return r.json();}).then(function(d){
    if (d && typeof d.navStreamMode === 'boolean' && typeof updateNavStreamIndicator === 'function') {
      updateNavStreamIndicator(d.navStreamMode);
    }
  }).catch(function(){});

  // ---- Tab switcher (动作库 / 词汇库) ----
  document.getElementById('lib-tab-bar').addEventListener('click', e => {
    const tab = e.target.closest('.lib-tab');
    if (!tab) return;
    const newTab = tab.dataset.tab;
    if (newTab === currentTab) return;
    currentTab = newTab;

    // Update tab active states
    document.querySelectorAll('.lib-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === currentTab));

    // Update search placeholder
    const searchInput = document.getElementById('action-search');
    searchInput.value = '';
    currentSearch = '';
    searchInput.placeholder = currentTab === 'action' ? '🔍 搜索动作…' :
      currentTab === 'vocab' ? '🔍 搜索概念…' :
      currentTab === 'emacs' ? '🔍 搜索 Emacs 快捷键…' :
      currentTab === 'board' ? '🔍 搜索安卓动作…' :
      currentTab === 'image' ? '🔍 搜索图片…' : '🔍 搜索脚本…';

    // Re-render
    renderCatPills();
    renderActionLibrary();
  });

  // ---- Category pills ----
  document.getElementById('cat-pills').addEventListener('click', e => {
    const pill = e.target.closest('.cat-pill');
    if (!pill) return;

    // Create tag buttons
    if (pill.id === 'btn-add-cat-action') {
      askText('新建动作标签', '标签名称', '', function (name) {
        name = String(name || '').trim();
        if (!name) return;
        if (CATEGORIES.includes(name) || customCategories.some(t => t.name === name)) {
          showToast('标签已存在: ' + name, true); return;
        }
        customCategories.push({ name, items: [] });
        currentCategory = name;
        renderCatPills();
        renderActionLibrary();
      });
      return;
    }
    if (pill.id === 'btn-add-cat-vocab') {
      askText('新建词汇标签', '标签名称', '', function (name) {
        name = String(name || '').trim();
        if (!name) return;
        if (VOCAB_PHILOSOPHERS.some(p => p.name === name) || customPhilosophers.some(p => p.name === name)) {
          showToast('标签已存在: ' + name, true); return;
        }
        customPhilosophers.push({ name, items: [] });
        currentVocabPhilosopher = name;
        renderCatPills();
        renderActionLibrary();
      });
      return;
    }
    if (pill.id === 'btn-add-cat-interact') {
      askText('新建交互标签', '标签名称', '', function (name) {
        name = String(name || '').trim();
        if (!name) return;
        currentInteractCategory = name;
        renderCatPills();
        renderActionLibrary();
      });
      return;
    }
    if (pill.id === 'btn-add-cat-emacs') {
      askText('新建 Emacs 标签', '标签名称', '', function (name) {
        name = String(name || '').trim();
        if (!name) return;
        if (getMergedEmacsLibrary().some(function(c) { return c.label === name; })) {
          showToast('标签已存在: ' + name, true); return;
        }
        customEmacsCategories.push({ name: name, items: [] });
        currentEmacsCategory = name;
        renderCatPills();
        renderActionLibrary();
      });
      return;
    }

    // Delete tag via ✕ button (nested span)
    // ⚠️ 用页面内确认弹窗 (Electron 的 confirm 也会弹窗, 但样式不统一; 统一走 showConfirm)
    if (e.target.dataset.delemacs) {
      e.stopPropagation();
      var _delEmacs = e.target.dataset.delemacs;
      window.showConfirm('删除标签', '删除标签 "' + _delEmacs + '" 及其所有条目？', '删除', function () {
        customEmacsCategories = customEmacsCategories.filter(function(c) { return c.name !== _delEmacs; });
        if (currentEmacsCategory === _delEmacs) currentEmacsCategory = '全部';
        renderCatPills();
        renderActionLibrary();
      });
      return;
    }
    if (e.target.dataset.delcat) {
      e.stopPropagation();
      var _delCat = e.target.dataset.delcat;
      window.showConfirm('删除标签', '删除标签 "' + _delCat + '" 及其所有条目？', '删除', function () {
        customCategories = customCategories.filter(t => t.name !== _delCat);
        if (currentCategory === _delCat) currentCategory = '全部';
        renderCatPills();
        renderActionLibrary();
      });
      return;
    }
    if (e.target.dataset.delphil) {
      e.stopPropagation();
      var _delPhil = e.target.dataset.delphil;
      window.showConfirm('删除标签', '删除标签 "' + _delPhil + '" 及其所有条目？', '删除', function () {
        customPhilosophers = customPhilosophers.filter(p => p.name !== _delPhil);
        if (currentVocabPhilosopher === _delPhil) currentVocabPhilosopher = '全部';
        renderCatPills();
        renderActionLibrary();
      });
      return;
    }

    // Regular pill selection
    if (currentTab === 'interact') {
      currentInteractCategory = pill.dataset.interactCat || '全部';
    } else if (currentTab === 'action') {
      currentCategory = pill.dataset.cat;
    } else if (currentTab === 'emacs') {
      currentEmacsCategory = pill.dataset.emacsCat || '全部';
    } else if (currentTab === 'board') {
      currentBoardCategory = pill.dataset.boardCat || '全部';
    } else {
      currentVocabPhilosopher = pill.dataset.philosopher || '全部';
    }
    renderCatPills();
    renderActionLibrary();
  });

  // ---- Search ----
  document.getElementById('action-search').addEventListener('input', debounce(e => {
    currentSearch = e.target.value;
    renderActionLibrary();
  }, 150));

  // ---- Toolbar buttons ----
  // 展开/折叠全部 — 合并为单个切换按钮
  function updateExpandBtn() {
    var allOpen = true;
    document.querySelectorAll('.gesture-group').forEach(function(g) { if (!g.open) allOpen = false; });
    var b = document.getElementById('btn-toggle-expand');
    if (b) b.textContent = allOpen ? '折叠全部' : '展开全部';
  }
  document.getElementById('btn-toggle-expand').addEventListener('click', () => {
    handleSystemCommand('!toggleExpandAll');
    updateExpandBtn();
  });
  updateExpandBtn();
  document.getElementById('btn-import').addEventListener('click', showImportModal);
  document.getElementById('btn-export').addEventListener('click', (e) => {
    if (e.ctrlKey) { showExportModal(); return; }
    saveConfigToServer();
  });
  // 导出配置文件 — 直接下载服务器上的 config.json
  function exportConfigFile() {
    fetch('/config.json')
      .then(function(r) { return r.json(); })
      .then(function(cfg) {
        var json = JSON.stringify(cfg, null, 2);
        var blob = new Blob([json], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = 'config.json';
        document.body.appendChild(a); a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast('已导出 config.json (' + (cfg.gestures ? cfg.gestures.length : 0) + ' 条手势)', false);
      })
      .catch(function(e) { showToast('导出失败: ' + e.message, true); });
  }
  document.getElementById('btn-export-file').addEventListener('click', exportConfigFile);
  document.getElementById('btn-reset').addEventListener('click', () => {
    // 只清空当前模式 (显示模式) 的绑定
    var m = getDisplayMode();
    var label, count;
    if (m === 'vocab') { label = '策略'; count = vocabBindings.size; }
    else if (m === 'interact') { label = '交互'; count = interactBindings.size; }
    else if (m === 'emacs') { label = 'Emacs'; count = emacsBindings.size; }
    else if (m === 'board') { label = '安卓'; count = boardBindings.size; }
    else { label = '动作'; count = bindings.size; }
    showConfirm('⚠️ 清空' + label + '模式绑定', '确定清空 ' + label + ' 模式的 ' + count + ' 条绑定？此操作不可撤销。', '确认清空', function() {
      if (m === 'vocab') { vocabBindings.clear(); clearVocabSelection(); refreshVocabFaceSprites(); }
      else if (m === 'interact') { interactBindings.clear(); }
      else if (m === 'emacs') { emacsBindings.clear(); }
      else if (m === 'board') { boardBindings.clear(); refreshBoundSets(); }
      else { bindings.clear(); }
      refreshBoundSets();
      refreshSlotDisplay();
      renderActionLibrary();
      updateBindingCount();
      showToast('已清空' + label + '模式绑定', true);
    });
  });

  // ---- 页面内确认弹窗 ----
  window.__confirmOk = null;
  window.showConfirm = function (title, message, okText, onOk) { showConfirm(title, message, okText, onOk); };   // 供其它模块调用
  function showConfirm(title, message, okText, onOk) {
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-message').textContent = message;
    document.getElementById('confirm-ok').textContent = okText || '确认';
    window.__confirmOk = onOk;
    document.getElementById('modal-confirm').classList.add('active');
  }
  document.getElementById('confirm-cancel').addEventListener('click', () => {
    window.__confirmOk = null;
    document.getElementById('modal-confirm').classList.remove('active');
  });
  document.getElementById('confirm-ok').addEventListener('click', () => {
    var fn = window.__confirmOk;
    window.__confirmOk = null;
    document.getElementById('modal-confirm').classList.remove('active');
    if (fn) fn();
  });

  // ---- 绑定模式取消/关闭 ----
  document.getElementById('bind-cancel-btn').addEventListener('click', () => {
    exitBindMode();
    showToast('已退出绑定模式', false);
  });


  // ---- Cube panel toggle ----
  document.getElementById('btn-toggle-cube').addEventListener('click', () => {
    const panel = document.getElementById('cube-panel');
    cubePanelVisible = !cubePanelVisible;
    panel.classList.toggle('hidden', !cubePanelVisible);
    document.getElementById('btn-toggle-cube').textContent =
      cubePanelVisible ? '📦 隐藏魔方' : '🖱 显示魔方';
  });

  // ---- 3D 全屏模式: 只显示魔方 ----
  var cubeFullscreen = false;
  // 📐 只改画布尺寸 + 宽高比, 不动相机 (相机由 cube3d 单点管理 → 魔方大小不会因面板/窗口变化而跳)
  function resizeCubeRenderer() {
    if (!cubeRenderer) return;
    var c = document.getElementById('cube-container');
    var w = c.clientWidth, h = c.clientHeight;
    if (w > 0 && h > 0) {
      if (location.search.indexOf('cubedbg=1') >= 0 && cubeCamera) {
        console.log('[CUBEDBG] init.resizeCubeRenderer w=' + w + ' h=' + h +
          ' full=' + document.body.classList.contains('cube-fullscreen') +
          ' cam=' + [cubeCamera.position.x, cubeCamera.position.y, cubeCamera.position.z].map(function(n){return n.toFixed(2);}).join(','));
      }
      cubeRenderer.setSize(w, h);
      if (cubeCamera) {
        cubeCamera.aspect = w / h;
        cubeCamera.updateProjectionMatrix();
      }
      try { if (window.__cubeSetDirty) window.__cubeSetDirty(); else cubeDirty = true; } catch (e) {}
    }
  }
  function toggleCubeFullscreen() {
    cubeFullscreen = !cubeFullscreen;
    document.body.classList.toggle('cube-fullscreen', cubeFullscreen);
    var btn = document.getElementById('btn-cube-fullscreen');
    if (btn) btn.textContent = cubeFullscreen ? '📐 退出3D' : '📐 3D全屏';
    setTimeout(function() {
      resizeCubeRenderer();                                        // 等布局稳定再量画布
      // 进出全屏是显式操作: 这里才应用对应默认视角 (唯一会主动改相机的地方)
      if (typeof window.cube3dApplyDefaultView === 'function') window.cube3dApplyDefaultView(cubeFullscreen);
    }, 80);
  }
  window.toggleCubeFullscreen = toggleCubeFullscreen;  // 暴露给顶层 cubeWs 命令处理器
  document.getElementById('btn-cube-fullscreen').addEventListener('click', toggleCubeFullscreen);
  window.addEventListener('resize', function() {
    if (cubeFullscreen) setTimeout(resizeCubeRenderer, 80);
  });
  // 容器尺寸变化时自动重设渲染器, 保证 canvas 精确等于容器 (避免黑边/超屏)
  (function(){
    var c = document.getElementById('cube-container');
    if (c && typeof ResizeObserver === 'function') {
      try {
        var ro = new ResizeObserver(function(){ setTimeout(resizeCubeRenderer, 20); });
        ro.observe(c);
      } catch (e) {}
    } else if (c) {
      setTimeout(resizeCubeRenderer, 300);
    }
  })();

  // ---- 录入模式 ----
  function updateRecordTypeUI() {
    var vb = document.getElementById('record-type-vocab');
    var ib = document.getElementById('record-type-interact');
    if (vb) vb.style.borderColor = (recordType === 'vocab') ? 'var(--green)' : '';
    if (vb) vb.style.color = (recordType === 'vocab') ? 'var(--green)' : '';
    if (ib) ib.style.borderColor = (recordType === 'interact') ? 'var(--accent)' : '';
    if (ib) ib.style.color = (recordType === 'interact') ? 'var(--accent)' : '';
  }
  function createRecordBinding() {
    var text = (document.getElementById('record-text').value || '').trim();
    if (!text) { showToast('请输入快捷键 (或语音)', true); return; }
    if (recordTargetSlot < 0) { showToast('请先转手势选择槽位', true); return; }
    if (recordType === 'vocab') {
      addVocabBinding(recordTargetSlot, text, '🎤 录入', text);
      showToast('已创建策略: ' + text, false);
    } else {
      for (const [idx, b] of interactBindings) {
        if (b.word === text && idx !== recordTargetSlot) interactBindings.delete(idx);
      }
      interactBindings.set(recordTargetSlot, { word: text, category: '🎤 录入', label: text });
      refreshBoundSets();
      showToast('已创建交互: ' + text, false);
    }
    refreshSlotDisplay();
    renderActionLibrary();
  }
  document.getElementById('btn-record-mode').addEventListener('click', () => {
    handleSystemCommand('!toggleRecordMode');
  });
  document.getElementById('record-type-vocab').addEventListener('click', () => {
    recordType = 'vocab'; updateRecordTypeUI();
  });
  document.getElementById('record-type-interact').addEventListener('click', () => {
    recordType = 'interact'; updateRecordTypeUI();
  });
  document.getElementById('record-create').addEventListener('click', createRecordBinding);
  document.getElementById('record-cancel').addEventListener('click', () => {
    handleSystemCommand('!toggleRecordMode');
  });

  // ── 文本/语音绑定到当前选中 3D 块 (RR'8 / Ctrl+Shift+T / 此按钮) ──
  var btb = document.getElementById('btn-block-textbind');
  if (btb) btb.addEventListener('click', function() {
    if (window.blockTextBind) window.blockTextBind();
    else if (window.openBlockTextBind) window.openBlockTextBind(null, null, null);
  });

  // ── Markdown ↔ 3D 递归结构 (📄 MD⇄3D) ──
  var MDC = window.MdCube || null;
  var mdcBtn = document.getElementById('btn-md-cube');
  if (mdcBtn) mdcBtn.addEventListener('click', function() {
    var el = document.getElementById('modal-md3d');
    if (!el) return;
    el.classList.add('active');
    var msg = document.getElementById('md3d-msg'); if (msg) { msg.textContent = ''; msg.style.color = ''; }
  });
  (function wireMdCube() {
    var impBtn = document.getElementById('md3d-import');
    if (!impBtn) return;
    impBtn.addEventListener('click', function() {
      var msg = document.getElementById('md3d-msg');
      var txt = (document.getElementById('md3d-text').value || '').trim();
      if (!txt) { if (msg) { msg.textContent = '请输入网址 或 Markdown/文本'; msg.style.color = 'var(--orange)'; } return; }
      // HTTP(S) 网址 → 3D 凝练(每块≤4字概念, 由 server 抓取+凝练, 规避 CORS)
      if (/^https?:\/\//i.test(txt)) {
        if (msg) { msg.textContent = '🔎 正在抓取并凝练该网址…'; msg.style.color = 'var(--accent)'; }
        fetch('./webcube?url=' + encodeURIComponent(txt), { cache: 'no-store' })
          .then(function(r){ return r.json(); })
          .then(function(d){
            if (!d || !d.ok) { if (msg) { msg.textContent = '网址转3D失败: ' + ((d && d.error) || '未知'); msg.style.color = 'var(--red)'; } return; }
            return fetch('/cube-tree', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ tree: d.tree })
            }).then(function(r){ return r.json(); }).then(function(rd){
              if (rd && rd.error) { if (msg) { msg.textContent = '保存失败: ' + rd.error; msg.style.color = 'var(--red)'; } return; }
              if (msg) { msg.textContent = '✓ 网址已凝练成3D概念树（' + (d.nonEmpty || 0) + ' 块，每块≤4字）'; msg.style.color = 'var(--green)'; }
              if (window.nav2dRefresh) window.nav2dRefresh();
              setTimeout(function(){ if (window.nav2dRefresh3D) window.nav2dRefresh3D(); }, 300);
            });
          })
          .catch(function(e){ if (msg) { msg.textContent = '网址转3D失败: ' + e.message; msg.style.color = 'var(--red)'; } });
        return;
      }
      if (!MDC) { if (msg) msg.textContent = '转换模块未加载'; return; }
      try {
        var res = MDC.mdToCube(txt);
        if (!res || !res.serialized || !res.nonEmpty) {
          if (msg) { msg.textContent = '⚠ 未能解析出任何内容。请用列表项（如 `- 条目`）或多行文本，再试。未覆盖现有数据。'; msg.style.color = 'var(--orange)'; }
          return;
        }
        if (msg) { msg.textContent = '🔎 解析到 ' + res.nonEmpty + ' 个块，正在写入…'; msg.style.color = 'var(--accent)'; }
        fetch('/cube-tree', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tree: res.serialized })
        }).then(function(r){ return r.json(); }).then(function(d){
          if (d && d.error) { if (msg) { msg.textContent = '保存失败: ' + d.error; msg.style.color = 'var(--red)'; } return; }
          if (msg) { msg.textContent = '✓ 已转换为 3D 递归结构并保存（' + res.nonEmpty + ' 块），刷新树中以显示'; msg.style.color = 'var(--green)'; }
          if (window.nav2dRefresh) window.nav2dRefresh();
          setTimeout(function(){ if (window.nav2dRefresh3D) window.nav2dRefresh3D(); }, 300);
        }).catch(function(e){
          if (msg) { msg.textContent = '保存失败: ' + e.message; msg.style.color = 'var(--red)'; }
        });
      } catch (e) {
        if (msg) { msg.textContent = '转换失败: ' + e.message; msg.style.color = 'var(--red)'; }
      }
    });
    var expBtn = document.getElementById('md3d-export');
    if (expBtn) expBtn.addEventListener('click', function() {
      var msg = document.getElementById('md3d-msg');
      fetch('/cube-tree', { cache: 'no-store' }).then(function(r){ return r.json(); }).then(function(d){
        if (!MDC) { if (msg) msg.textContent = '转换模块未加载'; return; }
        var md = MDC.cubeToMd(d.tree);
        document.getElementById('md3d-text').value = md;
        if (msg) { msg.textContent = '已导出当前 3D 结构为 Markdown（可复制或下载）'; msg.style.color = 'var(--green)'; }
      }).catch(function(e){ if (msg) { msg.textContent = '读取失败: ' + e.message; msg.style.color = 'var(--red)'; } });
    });
    var dlBtn = document.getElementById('md3d-download');
    if (dlBtn) dlBtn.addEventListener('click', function() {
      var txt = document.getElementById('md3d-text').value;
      if (!txt) { var show = document.getElementById('md3d-msg'); if (show) { show.textContent = '请先导出 Markdown'; show.style.color = 'var(--orange)'; } return; }
      var blob = new Blob([txt], { type: 'text/markdown;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = 'cube3d.md';
      document.body.appendChild(a); a.click();
      document.body.removeChild(a); URL.revokeObjectURL(url);
    });
    var cc = document.getElementById('md3d-cancel');
    if (cc) cc.addEventListener('click', function(){ document.getElementById('modal-md3d').classList.remove('active'); });
  })();

  // ---- 视角切换: 前 4 个为原四角等轴视角, 第 5/6 为 U/D 面(带斜角, 范围更大) ----
  var VIEWS6 = [
    { pos: [0, 4.2, 8.2],  label: '正视居中' },   // 1: 正对墙角, 魔方居中
    { pos: [3.94, 3.17, -3.94],  label: '右上前' },   // 2
    { pos: [-3.94, -3.17, 3.94], label: '左下前' },   // 3
    { pos: [3.94, -3.17, -3.94], label: '右下前' },   // 4
    { pos: [-3.26, 6.54, 3.26],  label: 'U面大范围' }, // 5 (上方斜视, 见 U 面+侧面)
    { pos: [3.26, -6.54, -3.26], label: 'D面大范围' }  // 6 (下方斜视, 见 D 面+侧面)
  ];
  function switchCubeView(index) {
    var v = VIEWS6[index];
    if (!cubeCamera || !v) return;
    // 锁定视角: 避免之后 _resizeCube 把相机位置改回默认
    try { if (window.cube3dLockView) window.cube3dLockView(true); } catch(_) {}
    // 🎯 保持当前视距, 只转方向 → 纯旋转 (以前用预设的固定半径: 窄面板被"装框"推远后,
    //    切视角会变成大幅缩放, 看起来就不像旋转了)
    var _cur = cubeCamera.position.length() || 9;
    var _tgt = Math.sqrt(v.pos[0] * v.pos[0] + v.pos[1] * v.pos[1] + v.pos[2] * v.pos[2]) || 9;
    var _k = _cur / _tgt;
    var _pos = [v.pos[0] * _k, v.pos[1] * _k, v.pos[2] * _k];
    // 🎥 缓慢旋转过去: 相机沿球面弧线缓动 (R'R+数字后的旋转效果 ✓); 动画不可用则直接落位
    if (!(window.__cubeViewAnimate && window.__cubeViewAnimate(_pos[0], _pos[1], _pos[2], 900))) {
      cubeCamera.position.set(_pos[0], _pos[1], _pos[2]);
      cubeCamera.lookAt(0, 0, 0);
    }
    document.querySelectorAll('.view-btn').forEach(function(b) {
      b.classList.toggle('active', parseInt(b.dataset.view) === index);
    });
  }
  // 重置魔方姿态到默认摆放 (切固定视角时, 保证角度/比例不受魔方当前朝向影响)
  function resetCubePose() {
    try {
      if (window.cubeGroup) {
        window.cubeGroup.quaternion.set(0, 0, 0, 1);  // identity = 标准摆放
        if (window.cubeGroup.quaternion._target) window.cubeGroup.quaternion._target = null;
      }
    } catch(_) {}
  }
  // R'R 视角切换: 由魔方触发 (服务端 state machine 判定 R'R + 数字 1-6)
  window.switch3DView = function(index) {
    if (!(index >= 0 && index <= 5)) return;
    if (window.switchTo3D) window.switchTo3D();   // 确保先显示 3D
    resetCubePose();                                // 重置姿态 → 固定视角角度/比例恒定
    switchCubeView(index);
    try { if (window.__cubeSetDirty) window.__cubeSetDirty(); } catch(_) {}
    if (window._resizeCube) window._resizeCube();
  };
  document.querySelectorAll('.view-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
      switchCubeView(parseInt(btn.dataset.view));
    });
  });

  // 视角切换快捷键 (用 document 捕获阶段, 尽量收到被 terminal-browser 拦截的按键)
  // 支持: Alt+1..6 / Shift+1..6 / Ctrl+Alt+1..6 / 纯数字 1..6 (焦点在页面时)
  document.addEventListener('keydown', function(e) {
    // Ctrl+Shift+F: 3D 全屏
    if (e.ctrlKey && e.shiftKey && (e.key === 'F' || e.key === 'f')) {
      e.preventDefault(); e.stopPropagation(); toggleCubeFullscreen(); return;
    }
    // Ctrl+Shift+T: 文本/语音绑定到当前选中的 3D 块
    if (e.ctrlKey && e.shiftKey && (e.key === 'T' || e.key === 't')) {
      e.preventDefault(); e.stopPropagation();
      if (window.blockTextBind) window.blockTextBind(); else if (window.openBlockTextBind) window.openBlockTextBind(null, null, null);
      return;
    }
    // Ctrl+Shift+S: 截图 — 只截 3D 树 (自动下载 PNG)
    if (e.ctrlKey && e.shiftKey && (e.key === 'S' || e.key === 's')) {
      e.preventDefault(); e.stopPropagation();
      if (window.cube3dScreenshot) window.cube3dScreenshot();
      return;
    }
    // 不劫持打字/输入框里的按键
    var tag = (e.target && (e.target.tagName || ''));
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
    var num = parseInt(e.key);
    if (isNaN(num)) {
      var m = e.code && e.code.match(/^Digit(\d)$/);
      if (m) num = parseInt(m[1]);
    }
    if (!(num >= 1 && num <= 6)) return;
    // 允许: Alt, 或 Shift, 或 Ctrl+Alt(有时 terminal-browser 把 Alt 转成 AltGr/Ctrl), 或纯数字
    var ok = e.altKey || e.shiftKey || (e.ctrlKey && e.altKey) || (!e.ctrlKey && !e.shiftKey && !e.altKey);
    if (!ok) return;
    e.preventDefault(); e.stopPropagation();
    switchCubeView(num - 1);
    try { if (window.__cubeSetDirty) window.__cubeSetDirty(); else cubeDirty = true; } catch (err) {}
  }, true);   // capture 阶段

  // ---- BLE modal ----
  document.getElementById('btn-ble').addEventListener('click', bleOpenModal);
  document.getElementById('ble-close-btn').addEventListener('click', () => {
    document.getElementById('modal-ble').classList.remove('active');
  });
  document.getElementById('ble-connect-btn').addEventListener('click', bleConnect);
  document.getElementById('ble-disconnect-btn').addEventListener('click', bleDisconnect);
  document.getElementById('ble-local-btn').addEventListener('click', bleLocalStart);
  // Close BLE modal on overlay click
  document.getElementById('modal-ble').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) e.currentTarget.classList.remove('active');
  });

  // ---- Import modal ----
  document.getElementById('import-cancel').addEventListener('click', () => {
    document.getElementById('modal-import').classList.remove('active');
  });
  document.getElementById('import-apply').addEventListener('click', () => {
    const msgEl = document.getElementById('import-msg');
    let text = document.getElementById('import-textarea').value.trim();

    // If file was selected, prefer file content
    const fileInput = document.getElementById('import-file');
    if (fileInput.files && fileInput.files.length > 0) {
      const reader = new FileReader();
      reader.onload = function() {
        applyImportText(reader.result, msgEl);
      };
      reader.readAsText(fileInput.files[0]);
      return;
    }

    if (!text) {
      msgEl.textContent = '请粘贴 JSON 或选择文件';
      return;
    }
    applyImportText(text, msgEl);
  });

  // ---- Export modal ----
  document.getElementById('export-cancel').addEventListener('click', () => {
    document.getElementById('modal-export').classList.remove('active');
  });
  document.getElementById('export-clipboard').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(exportToJson());
      showToast('已复制到剪贴板！', false);
    } catch {
      showToast('复制失败，请手动选择文本', true);
    }
  });
  document.getElementById('export-download').addEventListener('click', () => {
    const json = exportToJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'gestures-export.json';
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('已下载 gestures-export.json', false);
  });
  document.getElementById('export-save-server').addEventListener('click', async () => {
    await saveConfigToServer();
    document.getElementById('modal-export').classList.remove('active');
  });

  // Close modals on overlay click
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', e => {
      if (e.target === overlay) overlay.classList.remove('active');
    });
  });

  // ---- Auto-load config.json ----
  fetch('config.json?_=' + Date.now())
    .then(r => r.json())
    .then(cfg => {
      appConfig = cfg; // store for defaultMac etc.
      // 预置库开关: 配置含 actionLibrary 或 presetLib:false → 隐藏硬编码预置分类/动作
      window.PRESET_LIB_HIDDEN = (cfg.presetLib === false) || Array.isArray(cfg.actionLibrary);
      // 模式启用由 config.json modes 控制 (默认仅动作)
      applyModesConfig(cfg);
      renderModeTabs();
      // 启动自动进入窗口模式 (config.json winModeAutoStart)
      if (cfg.winModeAutoStart === true && typeof gotoWinMode === 'function') {
        setTimeout(function() { gotoWinMode(true); }, 600);
      }
      // 实时窗口画面贴图开关 (config.json liveWinThumb)
      window.liveWinThumb = (cfg.liveWinThumb !== false);
      // 动作库由 config 驱动 (存在则优先于硬编码 PREDEFINED_ACTIONS)
      if (cfg.actionLibrary && Array.isArray(cfg.actionLibrary)) {
        actionLibrary = cfg.actionLibrary;
      }
      // Restore custom tags
      if (cfg.customCategories && Array.isArray(cfg.customCategories)) {
        customCategories = cfg.customCategories;
      }
      if (cfg.customPhilosophers && Array.isArray(cfg.customPhilosophers)) {
        customPhilosophers = cfg.customPhilosophers;
      }
      if (cfg.customEmacsCategories && Array.isArray(cfg.customEmacsCategories)) {
        customEmacsCategories = cfg.customEmacsCategories;
      }
      renderCatPills(); // re-render pills with custom tags
      if (cfg.gestures && Array.isArray(cfg.gestures)) {
        const result = importGestures(cfg.gestures);
        refreshBoundSets();
        refreshSlotDisplay();
        renderActionLibrary();
        refreshVocabFaceSprites();

        updateBindingCount();
        const msg = '已从 config.json 导入 ' + result.imported + ' 条手势';
        showToast(msg + (result.skipped > 0 ? ' (跳过 ' + result.skipped + ' 条不支持的move)' : ''), result.skipped > 10);
        console.log('[binder] ' + msg + ', skipped=' + result.skipped);
      }
    })
    .catch(() => {
      console.log('[binder] config.json 未找到，从空白开始');
    });

  // ---- Emacs 快捷键库 (从 ~/.emacs.d 解析, 由 server /emacs-keys 提供) ----
  fetch('emacs-keys?_=' + Date.now())
    .then(r => r.json())
    .then(d => {
      if (d && Array.isArray(d.categories)) {
        emacsLibrary = d.categories;
        console.log('[binder] Emacs 快捷键库: ' + d.categories.length + ' 分类, ' +
          d.categories.reduce(function(n, c) { return n + (c.items ? c.items.length : 0); }, 0) + ' 项');
        if (currentTab === 'emacs') { renderCatPills(); renderActionLibrary(); }
      }
    })
    .catch(() => console.log('[binder] /emacs-keys 不可用'));

  console.log('[binder] 初始化完成 — 324 槽位 (R/L仅反向同面, 方块面按组优先, 占面少的在前)');

  // ---- Initialize 3D cube preview ----
  initCube();
  connectCubeWS();
  bleInitStatus();  // 页面加载时反映本地 gan-ble 连接状态 (按钮变绿)

  // ---- 页面缩放 (Ctrl+Plus/Minus/0, 持久化 localStorage, 默认 1.6) ----
  function applyPageZoom() {
    var z = parseFloat(localStorage.getItem('qt-zoom') || '1.3') || 1.3;
    document.documentElement.style.zoom = z;
  }
  document.addEventListener('keydown', function(e) {
    if (!e.ctrlKey) return;
    var z = parseFloat(localStorage.getItem('qt-zoom') || '1.3') || 1.3;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); z = Math.min(3, z + 0.1); }
    else if (e.key === '-') { e.preventDefault(); z = Math.max(0.5, z - 0.1); }
    else if (e.key === '0') { e.preventDefault(); z = 1; }
    else return;
    localStorage.setItem('qt-zoom', String(z));
    applyPageZoom();
    showToast('缩放: ' + Math.round(z * 100) + '%', false);
  });
  applyPageZoom();
  // 快绑默认开启 → ⚡ 按钮初始为橙色
  var qbBtn = document.getElementById('btn-quick-bind');
  if (qbBtn && quickBindMode) {
    qbBtn.style.borderColor = 'var(--orange)';
    qbBtn.style.color = 'var(--orange)';
  }

  // ---- Grid overlay auto-detect (poll grid-mouse daemon) ----
  // 仅在首次检测到 8767 在线后才开始轮询 (避免 ERR_CONNECTION_REFUSED 刷屏)
  var gridPollTimer = null;
  var lastGridVisible = null;
  function startGridPoll() {
    if (gridPollTimer) return;
    gridPollTimer = setInterval(function() {
      fetch('http://localhost:8767/status')
        .then(function(r) { return r.json(); })
        .then(function(d) {
          var isVisible = d.visible;
          if (isVisible !== lastGridVisible) {
            lastGridVisible = isVisible;
            if (isVisible && currentMode !== 'grid') {
              currentMode = 'grid'; gridSelection = [];
              updateModeIndicator(); refreshSlotDisplay();
              setCubeInfo('⊞ 网格模式'); showToast('网格模式已开启', false);
            } else if (!isVisible && currentMode === 'grid') {
              currentMode = 'action'; gridSelection = [];
              updateModeIndicator(); refreshSlotDisplay();
              setCubeInfo(''); showToast('网格模式已关闭', false);
            }
          }
        })
        .catch(function() {});
    }, 1000);
  }
  // 先探测 8767 是否运行, 运行时才启动轮询
  fetch('http://localhost:8767/status').then(function(r){return r.json();}).then(function(){
    startGridPoll();
  }).catch(function(){
    // grid-mouse 未运行, 不轮询
  });

  // ---- Auto-reconnect BLE (if previously paired) ----
  // Retry up to 3 times with increasing delays
  (function doAutoConnect(attempt) {
    attempt = attempt || 0;
    if (attempt >= 3) { bleLog('自动连接: 重试 ' + attempt + ' 次后放弃'); return; }
    var savedMac = '';
    try { savedMac = localStorage.getItem(BLE_MAC_STORAGE_KEY); } catch(e) {}
    if (!savedMac) return;
    if (!navigator.bluetooth || !navigator.bluetooth.getDevices) return;
    var delay = [2000, 4000, 6000][attempt] || 6000;
    setTimeout(function() {
      navigator.bluetooth.getDevices().then(function(devices) {
        if (!devices || devices.length === 0) {
          doAutoConnect(attempt + 1);
          return;
        }
        var savedName = '';
        try { savedName = localStorage.getItem(BLE_MAC_STORAGE_KEY + '_name'); } catch(e) {}
        // Try fuzzy name match, fallback to first device if only one
        var match = devices.find(function(d) { return d.name && savedName && d.name.indexOf(savedName) >= 0; });
        if (!match && savedName) {
          match = devices.find(function(d) { return d.name && savedName && savedName.indexOf(d.name) >= 0; });
        }
        if (!match && devices.length === 1) {
          match = devices[0];
        }
        if (match) {
          bleLog('自动连接: ' + (match.name || '魔方') + ' (尝试 ' + (attempt + 1) + '/3)');
          bleAutoConnect(match);
        } else {
          doAutoConnect(attempt + 1);
        }
      }).catch(function(e) {
        bleLog('自动连接: getDevices 失败 (' + (e.message || e) + ')，第 ' + (attempt + 1) + ' 次');
        doAutoConnect(attempt + 1);
      });
    }, delay);
  })();
}

function applyImportText(text, msgEl) {
  let data;
  try { data = JSON.parse(text); } catch (e) {
    msgEl.textContent = 'JSON 格式无效: ' + e.message;
    return;
  }

  // Accept either a full config.json or a bare gestures array
  let gesturesArray;
  if (Array.isArray(data)) {
    gesturesArray = data;
  } else if (data.gestures && Array.isArray(data.gestures)) {
    gesturesArray = data.gestures;
    // Restore custom tags from full config
    if (data.customCategories && Array.isArray(data.customCategories)) {
      customCategories = data.customCategories;
    }
    if (data.customPhilosophers && Array.isArray(data.customPhilosophers)) {
      customPhilosophers = data.customPhilosophers;
    }
  } else {
    msgEl.textContent = '未找到 gestures 数组（需要 config.json 或纯手势数组）';
    return;
  }

  bindings.clear();
  vocabBindings.clear();
  clearVocabSelection();
  const result = importGestures(gesturesArray);
  refreshBoundSets();
  refreshSlotDisplay();
  renderCatPills();
  renderActionLibrary();
  refreshVocabFaceSprites();
  updateBindingCount();

  let msg = '已导入 ' + result.imported + ' 条手势';
  if (result.skipped > 0) msg += '，跳过 ' + result.skipped + ' 条（不支持的move）';
  msgEl.textContent = msg;
  msgEl.style.color = result.imported > 0 ? 'var(--green)' : 'var(--orange)';

  if (result.imported > 0) {
    document.getElementById('modal-import').classList.remove('active');
    showToast(msg, result.skipped > 0);
  }
}

function debounce(fn, ms) {
  let timer;
  return function(...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), ms);
  };
}

// ——— 工具栏上传：A) 绑定分类/动作者 文件   B) 3D树 文件 ———
(function wireUploadButtons() {
  function readFileAsText(file, cb) {
    const fr = new FileReader();
    fr.onload = function(){ cb(String(fr.result || '')); };
    fr.onerror = function(){ cb(null); };
    fr.readAsText(file);
  }
  // 通用 upsert：把 src 数组里的分类们并入全局 store（同名覆盖 items，异名追加）
  function upsert(store, arr) {
    if (!Array.isArray(arr)) return;
    if (typeof store === 'undefined') return;
    arr.forEach(function(c){ if (!c || typeof c !== 'object') return;
      var name = (c.name !== undefined) ? c.name : (c.category || '');
      if (!name) return;
      var items = Array.isArray(c.items) ? c.items : [];
      var hit = null;
      for (var i = 0; i < store.length; i++) { var nm = store[i] && (store[i].name !== undefined ? store[i].name : store[i].category); if (nm === name) { hit = store[i]; break; } }
      if (hit) { hit.items = items; } else { store.push({ name: name, items: items }); }
    });
  }
  function wire() {
    var b1 = document.getElementById('btn-upload-bindlib');
    var f1 = document.getElementById('file-upload-bindlib');
    if (b1 && f1 && !b1._u) {
      b1._u = 1;
      b1.addEventListener('click', function(){ f1.value = ''; f1.click(); });
      f1.addEventListener('change', function(){
        var file = f1.files && f1.files[0]; if (!file) return;
        readFileAsText(file, function(text){
          if (text === null) { showToast('读取失败', true); return; }
          var o; try { o = JSON.parse(text); } catch(e){ showToast('不是有效 JSON（分类/动作文件）', true); return; }
          if (o && typeof o === 'object') {
            if (Array.isArray(o.actionLibrary)) { actionLibrary = o.actionLibrary; }
            window.PRESET_LIB_HIDDEN = (o.presetLib === false) || Array.isArray(o.actionLibrary);
            if (o.customCategories) upsert(customCategories, o.customCategories);
            if (o.customPhilosophers) upsert(customPhilosophers, o.customPhilosophers);
            if (o.customEmacsCategories) upsert(customEmacsCategories, o.customEmacsCategories);
            if (o.customBoardCategories) upsert(customBoardCategories, o.customBoardCategories);
          }
          try { if (window.renderActionLibrary) window.renderActionLibrary(); } catch(_e){}
          try { if (window.saveConfigToServer) window.saveConfigToServer(); } catch(_e){}
          showToast('✓ 已导入分类/动作库 (' + (file.name || '') + ')', false);
        });
      });
    }
    var b2 = document.getElementById('btn-upload-cubetree');
    var f2 = document.getElementById('file-upload-cubetree');
    if (b2 && f2 && !b2._u) {
      b2._u = 1;
      b2.addEventListener('click', function(){ f2.value = ''; f2.click(); });
      f2.addEventListener('change', function(){
        var file = f2.files && f2.files[0]; if (!file) return;
        readFileAsText(file, function(text){
          if (text === null) { showToast('读取失败', true); return; }
          var txt = String(text || '').replace(/^\uFEFF/, '');
          var trim = txt.trim();
          var isJsonExt = /\.json$/i.test(String((file && file.name) || ''));
          function apply(treeObj, n){
            // 🌳 导入 = 覆盖【当前缓冲区】(主树 / 当前挂载的树文件)
            fetch('/api/trees/import', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ tree: treeObj })
            }).then(function(r){ return r.json(); }).then(function(d){
              if (d && d.error) { showToast('导入失败: ' + d.error, true); return; }
              showToast('✓ 3D树已导入 (' + (file.name || '') + (n != null ? ' · ' + n + '块' : '') + ')', false);
              if (window.nav2dRefresh) window.nav2dRefresh();
              setTimeout(function(){ if (window.nav2dRefresh3D) window.nav2dRefresh3D(); }, 300);
            }).catch(function(e){ showToast('导入失败: ' + e.message, true); });
          }
          var looksJson = isJsonExt || trim.charAt(0) === '{';
          if (!looksJson) {
            // .md / 纯文本 → MD ⇄ 3D 转换管线
            var MD = (typeof window.MDC !== 'undefined') ? window.MDC : (typeof MDC !== 'undefined' ? MDC : null);
            if (MD && MD.mdToCube) {
              var res;
              try { res = MD.mdToCube(txt); }
              catch(e){ showToast('Markdown 转换失败: ' + e.message, true); return; }
              if (!res || !res.serialized || !res.nonEmpty) { showToast('未解析出内容（用 - 列表 / 多行文本）', true); return; }
              apply(res.serialized, res.nonEmpty);
            } else { showToast('Markdown 转换模块不可用', true); }
          } else {
            // 原生/导出的 cube-tree JSON：接受 {tree:…} 或 裸根节点
            var o2; try { o2 = JSON.parse(txt); } catch(e){ showToast('JSON 无效', true); return; }
            var root = (o2 && o2.tree) ? o2.tree : o2;
            apply(root, null);
          }
        });
      });
    }
  }
  for (var i = 0; i < 15; i++) { setTimeout(wire, 120 * i); }
})();

// ——— 工具栏导出：A) 分类/动作库为 JSON   B) 当前 3D 树为 cube-tree.json ———
(function wireExportButtons() {
  function download(name, obj) {
    try {
      var blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a'); a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 600);
      showToast('已导出 → ' + name, false);
    } catch (e) { showToast('导出失败: ' + e.message, true); }
  }
  function snap(arr) { return Array.isArray(arr) ? JSON.parse(JSON.stringify(arr)) : []; }
  function wire() {
    var eb = document.getElementById('btn-download-bindlib');
    if (eb && !eb._x) {
      eb._x = 1;
      eb.addEventListener('click', function(){
        var o = { name: 'GAN Cube Keymapper - 分类/动作库', exported: new Date().toISOString() };
        if (typeof customCategories !== 'undefined' && customCategories.length) o.customCategories = snap(customCategories);
        if (typeof customPhilosophers !== 'undefined' && customPhilosophers.length) o.customPhilosophers = snap(customPhilosophers);
        if (typeof customEmacsCategories !== 'undefined' && customEmacsCategories.length) o.customEmacsCategories = snap(customEmacsCategories);
        if (typeof customBoardCategories !== 'undefined' && customBoardCategories.length) o.customBoardCategories = snap(customBoardCategories);
        download('action-library.json', o);
      });
    }
    var et = document.getElementById('btn-download-cubetree');
    if (et && !et._x) {
      et._x = 1;
      et.addEventListener('click', function(){
        fetch('/cube-tree', { cache: 'no-store' })
          .then(function(r){ return r.json(); })
          .then(function(d){
            if (!d || !d.tree) { showToast('读取 3D 树失败', true); return; }
            download('cube-tree.json', { tree: JSON.parse(JSON.stringify(d.tree)), ts: Date.now() });
          })
          .catch(function(e){ showToast('导出失败: ' + e.message, true); });
      });
    }
  }
  for (var i = 0; i < 15; i++) { setTimeout(wire, 120 * i); }
})();

// ——— 🌳 树状TXT: 当前3D整树 → 层层展开的文本(类 tree 命令) ———
(function wireTreeTxtExport() {
  var FACES_ORDER = ['U', 'F', 'R', 'B', 'L', 'D'];
  function collect(container) {
    var out = [];
    if (!container || !container.faces) return out;
    FACES_ORDER.forEach(function(f){
      var arr = container.faces[f] || [];
      for (var i = 0; i < arr.length; i++) {
        var s = arr[i];
        if (!s) continue;
        var lab = s.label != null ? String(s.label) : '';
        var act = s.action != null ? String(s.action) : '';
        var has = (s.type !== 'empty') || lab.length || act.length || !!s.sub;
        if (!has) continue;
        out.push({ face: f, num: i + 1, slot: s, label: lab, action: act });
      }
    });
    return out;
  }
  function emit(c, prefix, linesBuf) {
    var kids = collect(c);
    kids.forEach(function(k, kIdx){
      var isLast = kIdx === kids.length - 1;
      var joint = k.face + k.num;
      var tag = (k.slot && k.slot.type === 'action' && k.act) ? '' : '';
      // 显示“标识 + 标签(若有)”；可选动作摘要放括号让单行更短
      var text = joint;
      if (k.label && k.label.trim() && k.label !== joint) text += '  ·  ' + k.label;
      else if (k.act && k.act.trim() && k.slot && k.slot.type === 'action') text += '   (' + k.act + ')';
      linesBuf.push(prefix + (isLast ? '└─ ' : '├─ ') + text);
      var sub = k.slot && k.slot.sub;
      if (sub && sub.faces) {
        emit(sub, prefix + (isLast ? '   ' : '│  '), linesBuf);
      }
    });
  }
  function download(name, text) {
    try {
      var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a'); a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 800);
      if (window.showToast) window.showToast('已导出树状TXT → ' + name, false);
    } catch (e) { if (window.showToast) window.showToast('导出失败: ' + e.message, true); }
  }
  function wire() {
    var btn = document.getElementById('btn-export-tree-astext');
    if (btn && !btn._w) {
      btn._w = 1;
      btn.addEventListener('click', function(){
        fetch('/cube-tree', { cache: 'no-store' })
          .then(function(r){ return r.json(); })
          .then(function(d){
            if (!d || !d.tree) { if (window.showToast) window.showToast('读取3D树失败', true); return; }
            var rootLabel = (d.tree && d.tree.meta && d.tree.meta.label) || '仓库';
            var buf = [];
            buf.push('.\n' + rootLabel + '\n');
            emit(d.tree, '', buf);
            buf.push('\n');
            download('cube-tree.txt', buf.join('\n'));
          })
          .catch(function(e){ if (window.showToast) window.showToast('导出失败: ' + e.message, true); });
      });
    }
  }
  for (var i = 0; i < 15; i++) { setTimeout(wire, 120 * i); }
})();


// ——— 网页背景切换 (bg-picker) ———
(function wireBgPicker() {
  var PRESETS = ['bg-a','bg-b','bg-c','bg-d','bg-e'];
  function applyBg(v) {
    var b = document.body; if (!b) return;
    PRESETS.forEach(function(c){ b.classList.remove(c); });
    if (PRESETS.indexOf(v) >= 0) b.classList.add(v);
    function _flushCubeBg() {
      if (window.cube3dSetThemeBg) { window.cube3dSetThemeBg(); }
    }
    _flushCubeBg();
    // 颜色/立方体可能滞后一帧：多时段补刷，保证“切了立见”，不必再手动转3D
    [0, 60, 200, 600].forEach(function(ms){ setTimeout(_flushCubeBg, ms); });
    try { localStorage.bgPicker = v; } catch(_e){}
  }
  function wire() {
    var sel = document.getElementById('bg-picker');
    if (!sel || sel._w) return; sel._w = 1;
    var init = 'bg-a';
    try { init = localStorage.bgPicker || 'bg-a'; } catch(_e){}
    if (PRESETS.indexOf(init) < 0) init = 'bg-a';
    sel.value = init; applyBg(init);
    sel.addEventListener('change', function(){ var v = sel.value || 'bg-a'; applyBg(v); });
  }
  for (var i = 0; i < 15; i++) { setTimeout(wire, 110 * i); }
})();

// ——— (已移除) 左右 2D 侧栏: 路径树 + 快捷功能 ———
(function wireSidePanels() {
  var FUNCS = [
    { t:'▶ 执行/下钻',   hint:"RR'\u00b7UU",  seq:['R',"R'",'U','U'] },
    { t:'📂 进入子体',   hint:"RR'\u00b7UU'", seq:['R',"R'",'U',"U'"] },
    { t:'⤴ 返回上一层',  hint:"RR'\u00b7U'U", seq:['R',"R'",'U\'','U'] },
    { t:'⌂ 回根',       hint:"RR'\u00b7U'U'",seq:['R',"R'",'U\'',"U'"] },
    { t:'✖ 取消选中',   hint:"RR'\u00b7DD",  seq:['R',"R'",'D','D'] },
    { t:'🎯 导出当前块', hint:"RR'\u00b7DD'", seq:['R',"R'",'D',"D'"] }
  ];
  function buildFuncs() {
    var box = document.getElementById('csp-funcs');
    if (!box || box._w) return; box._w = 1;
    FUNCS.forEach(function(f){
      var b = document.createElement('button');
      b.className = 'csp-btn';
      b.innerHTML = f.t + '<span class="hint">' + f.hint + '</span>';
      b.addEventListener('click', function(){
        (function go(i){
          if (i >= f.seq.length) return;
          fetch('/nav-move', {
            method:'POST', headers:{'Content-Type':'application/json'},
            body: JSON.stringify({ move: f.seq[i] })
          }).then(function(){ go(i+1); }).catch(function(){ go(i+1); });
        })(0);
      });
      box.appendChild(b);
    });
  }
  // 路径树 DOM 渲染 (nav2d adoptNav 每次导航调用)
  window.cube3dWallInfo = function(lines) {
    var box = document.getElementById('csp-tree');
    if (!box) return;
    var arr = Array.isArray(lines) ? lines : [String(lines || '仓库')];
    var max = 12;
    var show = arr.length > max ? arr.slice(arr.length - max) : arr;
    var html = '';
    for (var i = 0; i < show.length; i++) {
      var cur = (i === show.length - 1) ? ' cur' : '';
      html += '<div class="tl' + cur + '">' + escapeHtml(show[i]) + '</div>';
    }
    box.innerHTML = html;
  };
  function wire(){
    buildFuncs();
    // (已移除) 3D槽位按钮处理 — 槽位模式已移除
  }
  for (var i = 0; i < 15; i++) { setTimeout(wire, 110 * i); }
})();

// ---- Start ----
document.addEventListener('DOMContentLoaded', init);
// 页面加载完成后: 把当前 UI 模式同步给 server — 若 server 卡在 bind (上次绑定未退出就刷新/关页), 此处自动解锁
window.addEventListener('load', function() {
  setTimeout(function() {
    try {
      if (typeof syncUiMode === 'function') syncUiMode();
      if (typeof currentMode === 'string') console.log('[INIT] 模式同步 → server:', currentMode);
    } catch(_e){}
  }, 800);
});
