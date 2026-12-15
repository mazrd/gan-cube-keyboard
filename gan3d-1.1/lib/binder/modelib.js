// ================================================================
// lib/binder/modelib.js — 📦 模式库 (可配置模式: 下载/启用可选模式)
// 默认仅动作模式; 交互/Emacs/安卓 作为可启用的库模式。
// 启用状态保存到 config.json 的 `modes` 字段 (POST /config)。
// ================================================================

(function () {
  'use strict';
  if (window.__modeLibLoaded) return;
  window.__modeLibLoaded = true;

  var LIB_MODES = ['vocab', 'interact', 'emacs', 'board'];  // 可选模式 (动作始终可用)

  function openModeLibrary() {
    var modal = document.getElementById('modal-mode-library');
    if (!modal) { alert('模式库模块未加载'); return; }
    renderModeLibList();
    modal.classList.add('active');
  }

  function renderModeLibList() {
    var list = document.getElementById('mode-lib-list');
    if (!list) return;
    var html = '';
    // 基础模式 (动作) 始终启用, 显示但不可关
    html += modeRow('action', '🎮 动作', true, true);
    // 可选模式: 可切换启用 (默认关闭, 从库下载/启用)
    html += modeRow('vocab', '📖 策略', isModeEnabled('vocab'), false);
    html += modeRow('interact', '💬 交互', isModeEnabled('interact'), false);
    html += modeRow('emacs', '⌨️ Emacs', isModeEnabled('emacs'), false);
    html += modeRow('board', '📱 安卓 (主板执行)', isModeEnabled('board'), false);
    list.innerHTML = html;
  }

  function modeRow(key, label, on, locked) {
    var meta = modesMeta[key] || {};
    return '<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #1e2630;">' +
      '<span style="font-size:15px;">' + (meta.icon || '') + '</span>' +
      '<label style="flex:1;font-size:13px;color:var(--text-primary);cursor:pointer;">' + label + '</label>' +
      '<button data-modekey="' + key + '" data-locked="' + (locked?'1':'0') + '" ' +
        'style="min-width:54px;padding:4px 8px;border-radius:6px;border:1px solid ' + (on ? 'var(--green)' : '#334') + ';' +
        'color:' + (on ? 'var(--green)' : '#7788aa') + ';background:transparent;cursor:pointer;">' +
        (on ? '✅ 已启用' : '⏸ 停用') + '</button>' +
      '</div>';
  }

  // 启用/停用切换 (本地状态)
  function toggleMode(key, locked) {
    if (locked) return;
    modesMeta[key].enabled = !modesMeta[key].enabled;
    renderModeLibList();
  }

  // 保存到 config.json
  function saveModes() {
    var msg = document.getElementById('mode-lib-msg');
    if (!appConfig) appConfig = {};
    appConfig.modes = {};
    for (var k in modesMeta) appConfig.modes[k] = !!modesMeta[k].enabled;
    // 合并: 保留原有 gestures 等字段
    var payload = JSON.parse(JSON.stringify(appConfig || {}));
    if (msg) msg.textContent = '保存中…';
    fetch('/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(r => r.json()).then(d => {
      if (msg) msg.textContent = d.ok ? '✅ 已保存，重新应用模式…' : ('⚠ ' + (d.error || '失败'));
      if (d.ok) {
        // 重新应用模式并刷新标签
        applyModesConfig(appConfig);
        renderModeTabs();
        renderCatPills();
        renderActionLibrary();
        if (msg) setTimeout(function(){ var m=document.getElementById('modal-mode-library'); if(m)m.classList.remove('active'); }, 600);
      }
    }).catch(e => { if (msg) msg.textContent = '⚠ 保存失败: ' + e.message; });
  }

  document.addEventListener('DOMContentLoaded', function() {
    // 关闭/保存按钮
    var close = document.getElementById('mode-lib-close');
    if (close) close.addEventListener('click', function(){ document.getElementById('modal-mode-library').classList.remove('active'); });
    var save = document.getElementById('mode-lib-save');
    if (save) save.addEventListener('click', saveModes);
    // 行内切换按钮
    var listWrap = document.getElementById('mode-lib-list');
    if (listWrap) listWrap.addEventListener('click', function(e){
      var btn = e.target.closest('button[data-modekey]');
      if (btn) toggleMode(btn.dataset.modekey, btn.dataset.locked === '1');
    });
  });
})();
