// ================================================================
// lib/binder/render.js — // 渲染层: 动作库列表/手势网格/分类 pills/槽位显示
// 由 scripts/split-binder.py 自动切分 (行为零变化重构)
// ================================================================

function renderActionLibrary() {
  var PIVOT_RE = /选u面|选d面|选f面|选b面|选r面|选l面|体视角|视角切换|切换视角|视图|朝向|转向/i;
  const list = document.getElementById('action-list');
  const searchLower = currentSearch.toLowerCase();

  if (currentTab === 'interact') {
    renderInteractLibrary(list, searchLower);
    return;
  }
  if (currentTab === 'vocab') {
    renderVocabLibrary(list, searchLower);
    return;
  }
  if (currentTab === 'emacs') {
    renderEmacsLibrary(list, searchLower);
    return;
  }
  if (currentTab === 'board') {
    renderBoardLibrary(list, searchLower);
    return;
  }
  if (currentTab === 'image') {
    renderImageLibrary(list, searchLower);
    return;
  }
  // ---- Action library rendering ----
  // config.actionLibrary 优先 (可编辑); 否则用预置 + 自定义
  let allActions;
  if (actionLibrary && actionLibrary.length) {
    allActions = [];
    actionLibrary.forEach(function(c) {
      (c.items || []).forEach(function(item) {
        allActions.push({ action: item.action, label: item.label, category: c.name, _custom: false });
      });
    });
  } else {
    allActions = [];
    if (!window.PRESET_LIB_HIDDEN) {
      allActions.push(
        ...PREDEFINED_ACTIONS.filter(function(a){ return !PIVOT_RE.test(String((a.action||'')+' '+(a.label||'')).toLowerCase()); }).map(a => ({...a, _custom: false})),
      );
    }
    for (const tag of customCategories) {
      for (const item of tag.items) {
        allActions.push({ action: item.action, label: item.label, category: tag.name, _custom: true });
      }
    }
  }

  const filtered = allActions.filter(a => {
    const catMatch = currentCategory === '全部' || a.category === currentCategory;
    const textMatch = !searchLower ||
      a.action.toLowerCase().includes(searchLower) ||
      a.label.includes(searchLower) ||
      a.category.includes(searchLower);
    return catMatch && textMatch;
  });

  let html = '';
  // Show add button when viewing a specific category (not "全部")
  if (currentCategory !== '全部' && !searchLower) {
    if (currentCategory === '网址') {
      html += `<div class="add-action-row">
        <input class="add-action-input" placeholder="网址 (如 https://...)" id="new-url-value" />
        <input class="add-action-input" placeholder="标签 (可选)" id="new-url-label" />
        <button class="add-action-btn" id="btn-add-url">＋</button>
      </div>`;
    } else {
      html += `<div class="add-action-row">
        <input class="add-action-input" placeholder="动作 (如 Ctrl+n)" id="new-action-key" />
        <input class="add-action-input" placeholder="标签 (可选)" id="new-action-label" />
        <button class="add-action-btn" id="btn-add-action">＋</button>
      </div>`;
    }
  }

  if (filtered.length === 0 && !html) {
    list.innerHTML = '<div class="empty-hint">没有匹配的动作</div>';
    return;
  }

  html += filtered.map(a => {
    const isBound = boundActions.has(a.action);
    return `
      <div class="action-chip${isBound ? ' bound' : ''}${a._custom ? ' custom' : ''}"
           draggable="true"
           data-action="${escapeHtml(a.action)}"
           data-label="${escapeHtml(a.label)}"
           data-category="${escapeHtml(a.category)}">
        <span class="chip-bound-dot"></span>
        <span class="chip-key">${escapeHtml(a.action)}</span>
        <span class="chip-label">${escapeHtml(a.label)}</span>
        ${a._custom ? `<span class="chip-del" data-action="${escapeHtml(a.action)}" data-category="${escapeHtml(a.category)}">✕</span>` : ''}
        <span class="chip-cat">${escapeHtml(a.category)}</span>
      </div>`;
  }).join('');

  list.innerHTML = html;

  // Bind add-button
  const addBtn = document.getElementById('btn-add-action');
  if (addBtn) {
    addBtn.addEventListener('click', () => {
      const keyEl = document.getElementById('new-action-key');
      const labelEl = document.getElementById('new-action-label');
      const action = keyEl.value.trim();
      if (!action) { showToast('请输入动作', true); return; }
      const label = labelEl.value.trim() || action;
      // Check duplicate across predefined + all custom tags
      var exists = PREDEFINED_ACTIONS.some(a => a.action === action);
      for (const tag of customCategories) {
        if (tag.items.some(item => item.action === action)) { exists = true; break; }
      }
      if (exists) { showToast('动作已存在: ' + action, true); return; }
      // Find or create the custom tag
      var tag = customCategories.find(t => t.name === currentCategory);
      if (!tag) { tag = { name: currentCategory, items: [] }; customCategories.push(tag); }
      tag.items.push({ action, label });
      showToast('已添加: ' + label, false);
      renderActionLibrary();
    });
  }

  // Bind URL add-button
  const urlBtn = document.getElementById('btn-add-url');
  if (urlBtn) {
    urlBtn.addEventListener('click', () => {
      const urlEl = document.getElementById('new-url-value');
      const labelEl = document.getElementById('new-url-label');
      var url = urlEl.value.trim();
      if (!url) { showToast('请输入网址', true); return; }
      const label = labelEl.value.trim() || url;
      const action = '!openurl:' + url;
      var tag = customCategories.find(t => t.name === '网址');
      if (!tag) { tag = { name: '网址', items: [] }; customCategories.push(tag); }
      tag.items.push({ action, label });
      showToast('已添加网址: ' + label, false);
      renderActionLibrary();
    });
  }

  // Bind delete buttons on custom chips
  list.querySelectorAll('.chip-del').forEach(del => {
    del.addEventListener('click', e => {
      e.stopPropagation();
      const action = del.dataset.action;
      const catName = del.dataset.category;
      var tag = customCategories.find(t => t.name === catName);
      if (tag) {
        tag.items = tag.items.filter(a => a.action !== action);
        if (tag.items.length === 0) customCategories = customCategories.filter(t => t !== tag);
      }
      showToast('已删除: ' + action, false);
      renderActionLibrary();
    });
  });

  // Re-bind drag + click events
  bindDragEvents();
}

function renderVocabLibrary(list, searchLower) {
  // ---- Show file paths when "📂 路径" is selected ----
  if (currentVocabPhilosopher === '📂 路径') {
    renderVocabPaths(list, searchLower);
    return;
  }
  if (currentVocabPhilosopher === '🤖 AI技巧') {
    renderVocabAiTips(list, searchLower);
    return;
  }

  // Combine predefined + custom vocab concepts
  let allConcepts = [];
  for (const phil of VOCAB_PHILOSOPHERS) {
    for (const c of phil.concepts) {
      allConcepts.push({ ...c, philosopher: phil.name, era: phil.era, _custom: false });
    }
  }
  // Add custom philosophers
  for (const p of customPhilosophers) {
    for (const c of p.items) {
      allConcepts.push({ ...c, philosopher: p.name, era: '', _custom: true });
    }
  }

  const filtered = allConcepts.filter(entry => {
    const philMatch = currentVocabPhilosopher === '全部' || entry.philosopher === currentVocabPhilosopher;
    const textMatch = !searchLower ||
      entry.concept.includes(searchLower) ||
      (entry.desc && entry.desc.includes(searchLower)) ||
      entry.philosopher.includes(searchLower) ||
      entry.era.includes(searchLower);
    return philMatch && textMatch;
  });

  let html = '';
  // Inline add row when viewing a specific philosopher
  if (currentVocabPhilosopher !== '全部' && !searchLower) {
    html += `<div class="add-action-row">
      <input class="add-action-input" placeholder="概念名" id="new-concept-name" />
      <input class="add-action-input" placeholder="简述 (可选)" id="new-concept-desc" />
      <button class="add-action-btn" id="btn-add-concept">＋</button>
    </div>`;
  }

  if (filtered.length === 0 && !html) {
    list.innerHTML = '<div class="empty-hint">没有匹配的概念</div>';
    return;
  }

  html += filtered.map(entry => {
    const isBound = boundVocabConcepts.has(entry.concept);
    return `
      <div class="action-chip vocab-chip${isBound ? ' bound' : ''}${entry._custom ? ' custom' : ''}"
           draggable="true"
           data-type="vocab"
           data-concept="${escapeHtml(entry.concept)}"
           data-philosopher="${escapeHtml(entry.philosopher)}"
           data-label="${escapeHtml(entry.concept)}"
           title="${escapeHtml(entry.desc || '')}">
        <span class="chip-bound-dot"></span>
        <span class="chip-key">${escapeHtml(entry.concept)}</span>
        <span class="chip-label">${escapeHtml(entry.desc || '')}</span>
        ${entry._custom ? `<span class="chip-del" data-concept="${escapeHtml(entry.concept)}" data-philosopher="${escapeHtml(entry.philosopher)}">✕</span>` : ''}
        <span class="chip-cat">${escapeHtml(entry.philosopher)}</span>
      </div>`;
  }).join('');

  list.innerHTML = html;

  // Bind add-concept button
  const addBtn = document.getElementById('btn-add-concept');
  if (addBtn) {
    addBtn.addEventListener('click', () => {
      const nameEl = document.getElementById('new-concept-name');
      const descEl = document.getElementById('new-concept-desc');
      const concept = nameEl.value.trim();
      if (!concept) { showToast('请输入概念名', true); return; }
      const desc = descEl.value.trim() || '';
      const exists = allConcepts.some(c => c.concept === concept);
      if (exists) { showToast('概念已存在: ' + concept, true); return; }
      var tag = customPhilosophers.find(p => p.name === currentVocabPhilosopher);
      if (!tag) { tag = { name: currentVocabPhilosopher, items: [] }; customPhilosophers.push(tag); }
      tag.items.push({ concept, desc });
      showToast('已添加: ' + concept, false);
      renderActionLibrary();
    });
  }

  // Bind delete buttons on custom chips
  list.querySelectorAll('.chip-del').forEach(del => {
    del.addEventListener('click', e => {
      e.stopPropagation();
      const concept = del.dataset.concept;
      const philName = del.dataset.philosopher;
      var tag = customPhilosophers.find(p => p.name === philName);
      if (tag) {
        tag.items = tag.items.filter(c => c.concept !== concept);
        if (tag.items.length === 0) customPhilosophers = customPhilosophers.filter(p => p !== tag);
      }
      showToast('已删除: ' + concept, false);
      renderActionLibrary();
    });
  });

  // Re-bind drag events
  bindDragEvents();
}

// ---- Image library render ----
function renderImageLibrary(list, searchLower) {
  if (imageFiles.length === 0) {
    // Fetch file listing from server
    fetch('/list/image')
      .then(function(r) { return r.json(); })
      .then(function(files) {
        imageFiles = files;
        if (currentTab === 'image') renderActionLibrary();
      })
      .catch(function() {
        list.innerHTML = '<div class="empty-hint">无法加载图片列表（需要 server.js 运行）</div>';
      });
    list.innerHTML = '<div class="empty-hint">加载图片列表中…</div>';
    return;
  }

  var filtered = imageFiles.filter(function(f) {
    return !searchLower || f.toLowerCase().includes(searchLower);
  });

  if (filtered.length === 0) {
    list.innerHTML = '<div class="empty-hint">没有匹配的图片</div>';
    return;
  }

  var html = filtered.map(function(f) {
    var name = f.replace(/\.[^.]+$/, '');
    return '<div class="action-chip" draggable="true" data-type="image" data-filename="' + escapeHtml(f) + '" data-label="' + escapeHtml(name) + '">' +
      '<span class="chip-key">🖼 ' + escapeHtml(name) + '</span>' +
      '<span class="chip-cat">' + escapeHtml(f.split('.').pop()) + '</span>' +
      '</div>';
  }).join('');

  list.innerHTML = html;
  bindDragEvents();
}

// ---- Shell script library render ----
function renderShellLibrary(list, searchLower) {
  if (shellFiles.length === 0) {
    fetch('/list/shell')
      .then(function(r) { return r.json(); })
      .then(function(files) {
        shellFiles = files;
        renderActionLibrary();  // shell tab removed, but scripts needed for '任务' category
      })
      .catch(function() {
        list.innerHTML = '<div class="empty-hint">无法加载脚本列表（需要 server.js 运行）</div>';
      });
    list.innerHTML = '<div class="empty-hint">加载脚本列表中…</div>';
    return;
  }

  var filtered = shellFiles.filter(function(f) {
    return !searchLower || f.toLowerCase().includes(searchLower);
  });

  if (filtered.length === 0) {
    list.innerHTML = '<div class="empty-hint">没有匹配的脚本</div>';
    return;
  }

  var html = filtered.map(function(f) {
    var name = f.replace(/\.sh$/, '');
    return '<div class="action-chip" draggable="true" data-type="shell" data-action="!' + escapeHtml(name) + '" data-filename="' + escapeHtml(f) + '" data-label="' + escapeHtml(name) + '">' +
      '<span class="chip-key">⚡ !' + escapeHtml(name) + '</span>' +
      '<span class="chip-cat">shell</span>' +
      '</div>';
  }).join('');

  list.innerHTML = html;
  bindDragEvents();
}

function renderCatPills() {
  const container = document.getElementById('cat-pills');
  if (currentTab === 'action') {
    var predefinedPills = (window.PRESET_LIB_HIDDEN ? ['全部'] : CATEGORIES).map(c =>
      `<span class="cat-pill${c === currentCategory ? ' active' : ''}" data-cat="${c}">${c}</span>`
    );
    var customPills = customCategories.map(t =>
      `<span class="cat-pill${t.name === currentCategory ? ' active' : ''}" data-cat="${t.name}" title="✕ 删除标签">${escapeHtml(t.name)}<span class="pill-x" data-delcat="${escapeHtml(t.name)}"> ✕</span></span>`
    );
    container.innerHTML = [...predefinedPills, ...customPills, '<span class="cat-pill cat-pill-add" id="btn-add-cat-action" title="创建标签">＋ 标签</span>'].join('');
  } else if (currentTab === 'interact') {
    var interactPills = ['全部', 'Action', 'Context', 'Constraint', 'Output', 'Entity', 'Path'].map(p =>
      `<span class="cat-pill${p === currentInteractCategory ? ' active' : ''}" data-interact-cat="${p}">${p}</span>`
    );
    // Add custom categories as pills
    var customInteractCats = [];
    customInteractWords.forEach(function(w) {
      if (customInteractCats.indexOf(w.category) < 0) customInteractCats.push(w.category);
    });
    var customPills2 = customInteractCats.map(function(c) {
      return `<span class="cat-pill${c === currentInteractCategory ? ' active' : ''}" data-interact-cat="${c}">${escapeHtml(c)}</span>`;
    });
    container.innerHTML = interactPills.join('') + customPills2.join('') +
      '<span class="cat-pill cat-pill-add" id="btn-add-cat-interact" title="创建标签">＋ 标签</span>';
  
  } else if (currentTab === 'emacs') {
    // Emacs 分类 = 默认 "Emacs" + ~/.emacs.d 文件分组标签 + 用户自建标签
    var emacsCats = ['全部'];
    getMergedEmacsLibrary().forEach(function(c) { if (emacsCats.indexOf(c.label) < 0) emacsCats.push(c.label); });
    var emacsPills = emacsCats.map(function(p) {
      var isCustom = customEmacsCategories.some(function(c) { return c.name === p; });
      return `<span class="cat-pill${p === currentEmacsCategory ? ' active' : ''}" data-emacs-cat="${escapeHtml(p)}">${escapeHtml(p)}${isCustom ? '<span class="pill-x" data-delemacs="' + escapeHtml(p) + '"> ✕</span>' : ''}</span>`;
    }).join('');
    container.innerHTML = emacsPills + '<span class="cat-pill cat-pill-add" id="btn-add-cat-emacs" title="创建标签">＋ 标签</span>';
  } else if (currentTab === 'board') {
    // 📱 安卓模式分类 = 预置常用 (系统/打开应用) + 自建
    var boardCats = ['全部'];
    BOARD_CATEGORIES.forEach(function(c) { if (boardCats.indexOf(c.name) < 0) boardCats.push(c.name); });
    customBoardCategories.forEach(function(c) { if (boardCats.indexOf(c.name) < 0) boardCats.push(c.name); });
    var boardPills = boardCats.map(function(p) {
      var isCustom = customBoardCategories.some(function(c) { return c.name === p; });
      return `<span class="cat-pill${p === currentBoardCategory ? ' active' : ''}" data-board-cat="${escapeHtml(p)}">${escapeHtml(p)}${isCustom ? '<span class="pill-x" data-delboardcat="' + escapeHtml(p) + '"> ✕</span>' : ''}</span>`;
    }).join('');
    container.innerHTML = boardPills + '<span class="cat-pill cat-pill-add" id="btn-add-cat-board" title="创建标签">＋ 标签</span>';
  } else if (currentTab === 'vocab' || !['image','shell'].includes(currentTab)) {
    var predefinedPills = ['全部', '📂 路径', '🤖 AI技巧', ...VOCAB_PHILOSOPHERS.map(p => p.name)].map(p =>
      `<span class="cat-pill${p === currentVocabPhilosopher ? ' active' : ''}" data-philosopher="${p}">${p}</span>`
    );
    var customPills = customPhilosophers.map(p =>
      `<span class="cat-pill${p.name === currentVocabPhilosopher ? ' active' : ''}" data-philosopher="${p.name}" title="✕ 删除标签">${escapeHtml(p.name)}<span class="pill-x" data-delphil="${escapeHtml(p.name)}"> ✕</span></span>`
    );
    container.innerHTML = [...predefinedPills, ...customPills, '<span class="cat-pill cat-pill-add" id="btn-add-cat-vocab" title="创建标签">＋ 标签</span>'].join('');
  } else if (currentTab === 'image') {
    container.innerHTML = '<span class="cat-pill active">🖼 全部图片</span>';
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ================================================================
// 5. RENDER: Gesture Grid (right panel)
// ================================================================
// 槽位模式作为子模式: 显示父模式的绑定 (动作/策略/交互)
function getDisplayMode() {
  return currentMode === 'slot' ? (prevModeBeforeSlot || 'action') : currentMode;
}
function renderGestureGrid() {
  const panel = document.getElementById('gesture-panel');
  let html = '';
  // 2D 槽位模式下: 这些“面转动序列”会被隐藏(默认用于3D树/转面)。
  const HIDDEN_2D = new Set(['U U', "U' U'", 'F F', "F' F'", 'B B', "B' B'", 'D D', "D' D'"]);

  for (let g = 0; g < N_GROUPS; g++) {
    // 该组代表序列前两动 = 面转动轴 → 命中即整组不显示
    const _i0 = GLOBAL_INDEX_LOOKUP.get(g * N_SLOTS);
    const _sq0 = (typeof getSequenceFromIndex === 'function' && _i0 != null) ? getSequenceFromIndex(_i0) : null;
    const _head = (_sq0 && _sq0.length >= 2) ? String(_sq0[0]) + ' ' + String(_sq0[1]) : '';
    if (HIDDEN_2D.has(_head)) continue;   // 跳过整组(不显示该槽位)

    const gName = groupName(g);
    let boundInGroup = 0;
    const targetMap = getDisplayMode() === 'vocab' ? vocabBindings : getDisplayMode() === 'interact' ? interactBindings : getDisplayMode() === 'emacs' ? emacsBindings : getDisplayMode() === 'board' ? boardBindings : bindings;
    for (let s = 0; s < N_SLOTS; s++) {
      const key = g * N_SLOTS + s;
      const globalIdx = GLOBAL_INDEX_LOOKUP.get(key);
      if (targetMap.has(globalIdx)) boundInGroup++;
    }

    const orchClass = ORCHESTRATE_GROUPS.has(g) ? ' orchestrate' : '';
    html += `<details class="gesture-group${orchClass}" data-group="${g}"${boundInGroup > 0 ? ' open' : ''}>`;
    html += `<summary>
      <span class="summary-arrow">▶</span>
      <span class="summary-src">${escapeHtml(groupMoves(g)[0])}</span>
      <span class="summary-arrow-text">→</span>
      <span class="summary-cur">${escapeHtml(groupMoves(g)[1])}</span>
      <span class="group-badge${boundInGroup > 0 ? ' has-bindings' : ''}">${boundInGroup > 0 ? boundInGroup + '个' : '空'}</span>
    </summary>`;
    html += '<div class="slot-grid">';

    for (let s = 0; s < N_SLOTS; s++) {
      const key = g * N_SLOTS + s;
      const globalIdx = GLOBAL_INDEX_LOOKUP.get(key);
      const seq = getSequenceFromIndex(globalIdx);
      const actBinding = bindings.get(globalIdx);
      const vocBinding = vocabBindings.get(globalIdx);
      // Show only current mode's binding
      const binding = getDisplayMode() === 'vocab' ? vocBinding : getDisplayMode() === 'interact' ? interactBindings.get(globalIdx) : getDisplayMode() === 'emacs' ? emacsBindings.get(globalIdx) : getDisplayMode() === 'board' ? boardBindings.get(globalIdx) : actBinding;
      const isVocabBinding = getDisplayMode() === 'vocab' && vocBinding;

      html += `<div class="slot${binding ? ' bound' : ''}${isVocabBinding ? ' bound-vocab' : ''}"
                    ${binding ? 'draggable="true"' : ''}"
                    data-global-idx="${globalIdx}"
                    data-seq="${seq.join(',')}"
                    data-slot-idx="${s}">`;
      html += `<span class="slot-unbind" data-global-idx="${globalIdx}">✕</span>`;
      // 4 colored direction circles showing the full gesture
      html += moveCirclesSvg(seq);
      html += `<span class="slot-block-num">▣${s+1}</span>`;
      if (binding) {
        const badgeText = isVocabBinding ? (binding.philosopher + ':' + binding.label) : (binding.label || binding.action);
        html += `<span class="slot-action-badge">${escapeHtml(badgeText)}</span>`;
      }
      html += '</div>';
    }

    html += '</div></details>';
  }

  panel.innerHTML = html;

  // Bind slot events
  bindSlotEvents();
}

function refreshSlotDisplay() {
  // Update all slots efficiently
  document.querySelectorAll('.slot').forEach(slot => {
    const globalIdx = parseInt(slot.dataset.globalIdx);
    const actBinding = bindings.get(globalIdx);
    const vocBinding = vocabBindings.get(globalIdx);
    // Show only current mode's binding
    const binding = getDisplayMode() === 'vocab' ? vocBinding : getDisplayMode() === 'interact' ? interactBindings.get(globalIdx) : getDisplayMode() === 'emacs' ? emacsBindings.get(globalIdx) : getDisplayMode() === 'board' ? boardBindings.get(globalIdx) : actBinding;
    const wasBound = slot.classList.contains('bound');
    const isVocab = getDisplayMode() === 'vocab' && vocBinding;

    if (binding && !wasBound) {
      slot.classList.add('bound');
      if (isVocab) slot.classList.add('bound-vocab');
      slot.draggable = true;
      let badge = slot.querySelector('.slot-action-badge');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'slot-action-badge';
        slot.appendChild(badge);
      }
      badge.textContent = isVocab
        ? binding.philosopher + ':' + binding.label
        : (binding.label || binding.action);
    } else if (!binding && wasBound) {
      slot.classList.remove('bound', 'bound-vocab');
      slot.draggable = false;
      const badge = slot.querySelector('.slot-action-badge');
      if (badge) badge.textContent = '';
    } else if (binding && wasBound) {
      const badge = slot.querySelector('.slot-action-badge');
      if (badge) {
        badge.textContent = isVocab
          ? binding.philosopher + ':' + binding.label
          : (binding.label || binding.action);
      }
      if (isVocab && !slot.classList.contains('bound-vocab')) {
        slot.classList.add('bound-vocab');
      } else if (!isVocab) {
        slot.classList.remove('bound-vocab');
      }
    }
  });

  // Update group badges
  document.querySelectorAll('.gesture-group').forEach(group => {
    const g = parseInt(group.dataset.group);
    let boundInGroup = 0;
    const targetMap2 = getDisplayMode() === 'vocab' ? vocabBindings : getDisplayMode() === 'interact' ? interactBindings : getDisplayMode() === 'emacs' ? emacsBindings : getDisplayMode() === 'board' ? boardBindings : bindings;
    for (let s = 0; s < N_SLOTS; s++) {
      const key = g * N_SLOTS + s;
      const globalIdx = GLOBAL_INDEX_LOOKUP.get(key);
      if (targetMap2.has(globalIdx)) boundInGroup++;
    }
    const badge = group.querySelector('.group-badge');
    if (badge) {
      badge.textContent = boundInGroup > 0 ? boundInGroup + '个' : '空';
      badge.className = 'group-badge' + (boundInGroup > 0 ? ' has-bindings' : '');
    }
    // Auto-open groups with bindings
    if (boundInGroup > 0) group.open = true;
  });
}

// ================================================================
