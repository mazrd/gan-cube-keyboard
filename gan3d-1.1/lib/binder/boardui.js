// ================================================================
// lib/binder/boardui.js — 📱 安卓模式 (WiFi 桥接)
// 安卓作为一等模式: 通过 !toggleBoardMode 或「📱 安卓」标签切换,
// 左栏显示 BOARD_CATEGORIES 预置常用快捷键 (打开应用/上下/回车/主界面/设置),
// 拖到手势槽位 → addBoardBinding → 经 WiFi 送板执行。
// 本模块只负责: 标签按钮注入 + 标签点击切换模式 + 板分类 pill/add 事件 + WiFi 同步。
// ================================================================

(function () {
  'use strict';
  if (window.__boardUiLoaded) return;
  window.__boardUiLoaded = true;

  // ── 1. 注入「📱 安卓」标签按钮 ──
  function injectTabButton() {
    const bar = document.getElementById('lib-tab-bar');
    if (!bar) return;
    if (document.getElementById('lib-tab-board')) return;
    const btn = document.createElement('button');
    btn.className = 'lib-tab';
    btn.dataset.tab = 'board';
    btn.textContent = '📱 安卓';
    btn.id = 'lib-tab-board';
    bar.appendChild(btn);
    btn.addEventListener('click', function(e) {
      e.preventDefault();
      enterBoardMode();
    });
  }

  // ── 2. 切换到 安卓模式 (与命令 !toggleBoardMode 一致) ──
  function enterBoardMode() {
    // currentMode/currentTab 是全局 (state.js); updateModeIndicator 同步标签
    if (typeof currentMode !== 'undefined') currentMode = 'board';
    if (typeof updateModeIndicator === 'function') updateModeIndicator();
    var searchEl = document.getElementById('action-search');
    if (searchEl) { searchEl.value = ''; if (typeof currentSearch !== 'undefined') currentSearch = ''; searchEl.placeholder = '🔍 搜索安卓动作…'; }
    if (typeof renderGestureGrid === 'function') renderGestureGrid();
    if (typeof renderCatPills === 'function') renderCatPills();
    if (typeof renderActionLibrary === 'function') renderActionLibrary();
    if (typeof showToast === 'function') showToast('📱 安卓模式 — 手势经 WiFi 送板', false);
    if (typeof syncUiMode === 'function') syncUiMode();
  }

  // 供 commands.js !toggleBoardMode 调用 (切到安卓标签)
  window.__showBoardPanel = enterBoardMode;

  // ── 3. 板分类 pill 点击 + ＋ 标签 + ✕ 删除 ──
  function wirePills() {
    document.getElementById('cat-pills').addEventListener('click', function(e) {
      const pill = e.target.closest('.cat-pill');
      if (!pill) return;
      if (e.target.closest('[data-delboardcat]')) {
        const name = e.target.closest('[data-delboardcat]').dataset.delboardcat;
        if (typeof customBoardCategories !== 'undefined') {
          customBoardCategories = customBoardCategories.filter(function(c) { return c.name !== name; });
        }
        if (currentBoardCategory === name) currentBoardCategory = '全部';
        renderCatPills(); renderActionLibrary();
        return;
      }
      if (pill.dataset.boardCat) {
        currentBoardCategory = pill.dataset.boardCat;
        renderCatPills(); renderActionLibrary();
        return;
      }
      if (pill.id === 'btn-add-cat-board') {
        // ⚠️ Electron 不支持 window.prompt(); 统一用页面内输入框
        if (typeof window.askText === 'function') {
          window.askText('新建安卓动作标签', '标签名称', '', addBoardCategory);
        } else {
          const name = prompt('新建安卓动作标签名称:');
          if (!name || !name.trim()) return;
          addBoardCategory(name);
        }
      }
    });

    function addBoardCategory(raw) {
      const nm = String(raw || '').trim();
      if (!nm) return;
      if (BOARD_CATEGORIES.some(c => c.name === nm) || customBoardCategories.some(c => c.name === nm)) {
        showToast('标签已存在: ' + nm, true); return;
      }
      customBoardCategories.push({ name: nm, items: [] });
      currentBoardCategory = nm;
      renderCatPills(); renderActionLibrary();
    }
  }

  // ── 4. 反馈 server 已进入/退出安卓模式 (跨模式时 server 需重新解析) ──
  function wireModeReset() {
    // 切其它标签时回到常规视图 (动作/交互/Emacs), 不影响已进安卓模式的 currentMode
    var others = document.querySelectorAll('.lib-tab:not([data-tab=board])');
    others.forEach(function(t) { t.addEventListener('click', function() { /* 由其它 tab 自身逻辑处理 */ }); });
  }

  document.addEventListener('DOMContentLoaded', function() {
    injectTabButton();
    wirePills();
    wireModeReset();
  });
})();
