// ================================================================
// lib/binder/dragdrop.js — // 拖拽: 动作芯片拖拽绑定/槽位拖拽/磁吸对准/可拖拽列表渲染
// 由 scripts/split-binder.py 自动切分 (行为零变化重构)
// ================================================================

// 6. DRAG AND DROP
// ================================================================
let dragAction = null;
let dragLabel = null;
let lastMagneticSlot = null;
let slotRects = new Map();      // element → {cx,cy} cache, populated on dragstart
let rafPending = false;         // rAF throttle gate
let pendingDragEvent = null;    // latest dragover event to process in rAF

// ---- Render file paths (📂 路径) ----
function renderVocabPaths(list, searchLower) {
  var filtered = VOCAB_PATHS.filter(function(p) {
    return !searchLower || p.path.toLowerCase().includes(searchLower) || p.desc.includes(searchLower);
  });
  if (filtered.length === 0) {
    list.innerHTML = '<div class="empty-hint">没有匹配的路径</div>';
    return;
  }
  var html = filtered.map(function(p) {
    return '<div class="action-chip vocab-chip" draggable="true" data-type="vocab" data-concept="' +
      escapeHtml(p.path) + '" data-philosopher="📂 路径" data-label="' + escapeHtml(p.path) + '" title="' +
      escapeHtml(p.desc) + '">' +
      '<span class="chip-bound-dot"></span>' +
      '<span class="chip-key">📄 ' + escapeHtml(p.path) + '</span>' +
      '<span class="chip-label">' + escapeHtml(p.desc) + '</span>' +
      '<span class="chip-cat">路径</span></div>';
  }).join('');
  list.innerHTML = html;
  bindDragEvents();
}

function bindDragEvents() {
  document.querySelectorAll('.action-chip').forEach(chip => {
    chip.addEventListener('dragstart', onDragStart);
    chip.addEventListener('dragend', onDragEnd);
    // Click on bound chip → locate slot on the right
    chip.addEventListener('click', onChipClick);
  });
}

// ---- Render AI tips (🤖 AI技巧) ----
function renderVocabAiTips(list, searchLower) {
  var filtered = VOCAB_AI_TIPS.filter(function(p) {
    return !searchLower || p.tip.toLowerCase().includes(searchLower) || p.desc.includes(searchLower);
  });
  if (filtered.length === 0) {
    list.innerHTML = '<div class="empty-hint">没有匹配的AI技巧</div>';
    return;
  }
  var html = filtered.map(function(p) {
    return '<div class="action-chip vocab-chip" draggable="true" data-type="vocab" ' +
      'data-concept="' + escapeHtml(p.tip) + '" data-philosopher="🤖 AI技巧" ' +
      'data-label="' + escapeHtml(p.tip) + '" title="' + escapeHtml(p.desc) + '">' +
      '<span class="chip-bound-dot"></span>' +
      '<span class="chip-key">💡 ' + escapeHtml(p.tip) + '</span>' +
      '<span class="chip-label">' + escapeHtml(p.desc) + '</span>' +
      '<span class="chip-cat">AI技巧</span></div>';
  }).join('');
  list.innerHTML = html;
  bindDragEvents();
}

// ---- Render interaction words (💬 交互) ----
function renderInteractLibrary(list, searchLower) {
  // Merge predefined + custom words
  var allWords = INTERACT_WORDS.concat(customInteractWords);

  // Build category list: predefined + any custom categories
  var allCats = ['Action', 'Context', 'Constraint', 'Output', 'Entity', 'Path'];
  customInteractWords.forEach(function(w) {
    if (allCats.indexOf(w.category) < 0) allCats.push(w.category);
  });

  var cats = currentInteractCategory === '全部' ? allCats : [currentInteractCategory];
  var grouped = {};
  cats.forEach(function(c) { grouped[c] = []; });
  allWords.forEach(function(w) {
    if ((currentInteractCategory === '全部' || w.category === currentInteractCategory) &&
        (!searchLower || w.word.includes(searchLower) || w.category.includes(searchLower))) {
      if (!grouped[w.category]) grouped[w.category] = [];
      grouped[w.category].push(w);
    }
  });

  var html = '';

  // Inline add row when viewing a specific category
  if (currentInteractCategory !== '全部' && !searchLower) {
    html += '<div class="add-action-row">' +
      '<input class="add-action-input" placeholder="交互词 (如 hello)" id="new-interact-word" />' +
      '<button class="add-action-btn" id="btn-add-interact-word">＋</button></div>';
  }

  cats.forEach(function(cat) {
    var items = grouped[cat] || [];
    if (items.length === 0) return;
    html += '<div style="font-size:10px;color:var(--orange);padding:6px 4px 2px;border-bottom:1px solid var(--border-dim);margin-bottom:4px;">' + cat + '</div>';
    html += items.map(function(w) {
      var isCustom = w._custom;
      return '<div class="action-chip vocab-chip' + (isCustom ? ' custom' : '') + '" draggable="true" data-type="vocab" ' +
        'data-concept="' + escapeHtml(w.word) + '" data-philosopher="💬 交互" ' +
        'data-label="' + escapeHtml(w.word) + '">' +
        '<span class="chip-bound-dot"></span>' +
        '<span class="chip-key">' + escapeHtml(w.word) + '</span>' +
        '<span class="chip-cat">' + cat + '</span>' +
        (isCustom ? '<span class="chip-del" data-del-interact="' + escapeHtml(w.word) + '" data-del-cat="' + escapeHtml(cat) + '">✕</span>' : '') +
        '</div>';
    }).join('');
  });

  if (!html) {
    list.innerHTML = '<div class="empty-hint">没有匹配的交互词</div>';
    return;
  }
  list.innerHTML = html;
  bindDragEvents();

  // Bind add-word button
  var addBtn = document.getElementById('btn-add-interact-word');
  if (addBtn) {
    addBtn.addEventListener('click', function() {
      var input = document.getElementById('new-interact-word');
      var word = input ? input.value.trim() : '';
      if (!word) { showToast('请输入交互词', true); return; }
      customInteractWords.push({ word: word, category: currentInteractCategory, _custom: true });
      showToast('已添加: ' + word, false);
      renderActionLibrary();
    });
  }

  // Bind delete buttons on custom interact words
  list.querySelectorAll('.chip-del').forEach(del => {
    del.addEventListener('click', function(e) {
      e.stopPropagation();
      var word = del.dataset.delInteract;
      var cat = del.dataset.delCat;
      customInteractWords = customInteractWords.filter(function(w) {
        return !(w.word === word && w.category === cat);
      });
      showToast('已删除: ' + word, false);
      renderActionLibrary();
    });
  });
}

// ---- Render Emacs shortcuts (⌨️ Emacs, 来自 ~/.emacs.d 解析 + 用户自建) ----
function renderEmacsLibrary(list, searchLower) {
  var lib = getMergedEmacsLibrary();
  if (!lib.length) {
    list.innerHTML = '<div class="empty-hint">未找到 Emacs 快捷键<br><span style="font-size:10px">需启动 server.js 且 ~/.emacs.d/diff-config 存在</span></div>';
    return;
  }
  var customMap = {};
  customEmacsCategories.forEach(function(c) { customMap[c.name] = true; });
  var allItems = [];
  lib.forEach(function(c) {
    (c.items || []).forEach(function(it) {
      allItems.push({ action: it.action, label: it.label, category: c.label, custom: !!c._custom });
    });
  });
  var filtered = allItems.filter(function(it) {
    var catMatch = currentEmacsCategory === '全部' || it.category === currentEmacsCategory;
    var textMatch = !searchLower ||
      it.action.toLowerCase().includes(searchLower) ||
      it.label.toLowerCase().includes(searchLower) ||
      it.category.toLowerCase().includes(searchLower);
    return catMatch && textMatch;
  });

  var html = '';
  // 自建标签下: 内联添加行 (添加快捷键 action + label)
  if (customMap[currentEmacsCategory] && !searchLower) {
    html += '<div class="add-action-row">' +
      '<input class="add-action-input" placeholder="快捷键 (如 M-x / C-c e t)" id="new-emacs-action" />' +
      '<input class="add-action-input" placeholder="标签" id="new-emacs-label" style="max-width:90px" />' +
      '<button class="add-action-btn" id="btn-add-emacs">＋</button></div>';
  }
  html += filtered.map(function(it) {
    var isBound = boundEmacsActions.has(it.action);
    return '<div class="action-chip emacs-chip' + (isBound ? ' bound' : '') + '" draggable="true" data-type="emacs" ' +
      'data-action="' + escapeHtml(it.action) + '" data-label="' + escapeHtml(it.label) +
      '" data-category="' + escapeHtml(it.category) + '" title="' + escapeHtml(it.action) + '">' +
      '<span class="chip-bound-dot"></span>' +
      '<span class="chip-key">' + escapeHtml(it.action) + '</span>' +
      '<span class="chip-label">' + escapeHtml(it.label) + '</span>' +
      '<span class="chip-cat">' + escapeHtml(it.category) + '</span>' +
      (it.custom ? '<span class="chip-del" data-delemacs-action="' + escapeHtml(it.action) + '" data-delemacs-cat="' + escapeHtml(it.category) + '">✕</span>' : '') +
      '</div>';
  }).join('');
  if (!html) {
    list.innerHTML = '<div class="empty-hint">没有匹配的 Emacs 快捷键</div>';
    return;
  }
  list.innerHTML = html;
  bindDragEvents();

  // 添加快捷键
  var addBtn = document.getElementById('btn-add-emacs');
  if (addBtn) {
    addBtn.addEventListener('click', function() {
      var aInput = document.getElementById('new-emacs-action');
      var lInput = document.getElementById('new-emacs-label');
      var action = aInput ? aInput.value.trim() : '';
      var label = lInput ? lInput.value.trim() : '';
      if (!action) { showToast('请输入快捷键', true); return; }
      var cat = customEmacsCategories.find(function(c) { return c.name === currentEmacsCategory; });
      if (!cat) { showToast('请先选择自建标签', true); return; }
      cat.items.push({ action: action, label: label || action });
      showToast('已添加: ' + action, false);
      renderActionLibrary();
    });
  }

  // 删除自建快捷键
  list.querySelectorAll('.chip-del').forEach(function(del) {
    del.addEventListener('click', function(e) {
      e.stopPropagation();
      var action = del.dataset.delemacsAction;
      var cat = del.dataset.delemacsCat;
      var c = customEmacsCategories.find(function(x) { return x.name === cat; });
      if (c) c.items = c.items.filter(function(it) { return it.action !== action; });
      showToast('已删除: ' + action, false);
      renderActionLibrary();
    });
  });
}

// 📱 安卓模式动作库渲染 (预置常用 + 自建, 拖到手势槽位→addBoardBinding→经WiFi送板执行)
function renderBoardLibrary(list, searchLower) {
  var lib = BOARD_CATEGORIES;
  var allItems = [];
  lib.forEach(function(c) { (c.items || []).forEach(function(it) { allItems.push({ action: it.action, label: it.label, category: c.name, custom: false }); }); });
  customBoardCategories.forEach(function(c) { (c.items || []).forEach(function(it) { allItems.push({ action: it.action, label: it.label, category: c.name, custom: true, catName: c.name }); }); });
  var filtered = allItems.filter(function(it) {
    var catMatch = currentBoardCategory === '全部' || it.category === currentBoardCategory;
    var textMatch = !searchLower ||
      it.action.toLowerCase().includes(searchLower) ||
      it.label.toLowerCase().includes(searchLower) ||
      it.category.toLowerCase().includes(searchLower);
    return catMatch && textMatch;
  });
  var html = '';
  if (currentBoardCategory !== '全部') {
    var isCustom = customBoardCategories.some(function(c) { return c.name === currentBoardCategory; });
    if (isCustom && !searchLower) {
      html += '<div class="add-action-row">' +
        '<input class="add-action-input" placeholder="Android 动作 (如 Return/=/am start)" id="new-board-action" />' +
        '<input class="add-action-input" placeholder="标签" id="new-board-label" style="max-width:80px" />' +
        '<button class="add-action-btn" id="btn-add-board">＋</button></div>';
    }
  }
  html += filtered.map(function(it) {
    var _b = false;
    for (var _e of boardBindings.values()) { if (_e.action === it.action) { _b = true; break; } }
    return '<div class="action-chip' + (_b ? ' bound' : '') + '" draggable="true" data-type="board" ' +
      'data-action="' + escapeHtml(it.action) + '" data-label="' + escapeHtml(it.label) +
      '" data-category="' + escapeHtml(it.category) + '" title="' + escapeHtml(it.action) + '">' +
      '<span class="chip-bound-dot"></span>' +
      '<span class="chip-key">' + escapeHtml(it.action) + '</span>' +
      '<span class="chip-label">' + escapeHtml(it.label) + '</span>' +
      '<span class="chip-cat">' + escapeHtml(it.category) + '</span>' +
      (it.custom ? '<span class="chip-del" data-delboard-action="' + escapeHtml(it.action) + '" data-delboard-cat="' + escapeHtml(it.category) + '">✕</span>' : '') +
      '</div>';
  }).join('');
  if (!html) { list.innerHTML = '<div class="empty-hint">没有匹配的安卓动作</div>'; return; }
  list.innerHTML = html;
  bindDragEvents();
  var addBtn = document.getElementById('btn-add-board');
  if (addBtn) {
    addBtn.addEventListener('click', function() {
      var aInput = document.getElementById('new-board-action');
      var lInput = document.getElementById('new-board-label');
      var action = aInput ? aInput.value.trim() : '';
      var label = lInput ? lInput.value.trim() : '';
      if (!action) { showToast('请输入安卓动作', true); return; }
      var cat = customBoardCategories.find(function(c) { return c.name === currentBoardCategory; });
      if (!cat) { showToast('请先选择自建标签', true); return; }
      cat.items.push({ action: action, label: label || action });
      showToast('已添加: ' + action, false);
      renderActionLibrary();
    });
  }
  list.querySelectorAll('.chip-del').forEach(function(del) {
    del.addEventListener('click', function(e) {
      e.stopPropagation();
      var action = del.dataset.delboardAction;
      var cat = del.dataset.delboardCat;
      var c = customBoardCategories.find(function(x) { return x.name === cat; });
      if (c) c.items = c.items.filter(function(it) { return it.action !== action; });
      showToast('已删除: ' + action, false);
      renderActionLibrary();
    });
  });
}

let chipClickFlag = false; // prevent click from firing after drag

function revealGestureSlot(globalIdx) {
  var slotEl = document.querySelector('.slot[data-global-idx="' + globalIdx + '"]');
  if (!slotEl) return;
  var group = slotEl.closest('.gesture-group');
  if (group) group.open = true;
  slotEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  slotEl.style.transition = 'none';
  slotEl.style.boxShadow = '0 0 12px var(--accent)';
  slotEl.style.outline = '3px solid var(--accent)';
  setTimeout(function() {
    slotEl.style.transition = '';
    slotEl.style.boxShadow = '';
    slotEl.style.outline = '';
  }, 800);
}

function onChipClick(e) {
  if (chipClickFlag) { chipClickFlag = false; return; }
  const chip = e.currentTarget;
  const chipType = chip.dataset.type;

  let targetSlot = null;
  if (chipType === 'vocab') {
    const concept = chip.dataset.concept;
    if (!concept || !boundVocabConcepts.has(concept)) return;
    for (const [idx, b] of vocabBindings) {
      if (b.concept === concept) { targetSlot = idx; break; }
    }
  } else if (chipType === 'emacs') {
    const action = chip.dataset.action;
    if (!action) return;
    for (const [idx, b] of emacsBindings) {
      if (b.action === action) { targetSlot = idx; break; }
    }
  } else {
    const action = chip.dataset.action;
    if (!action || !boundActions.has(action)) return;
    for (const [idx, b] of bindings) {
      if (b.action === action) { targetSlot = idx; break; }
    }
  }
  if (targetSlot == null) return;
  // Find the slot element
  const slotEl = document.querySelector(`.slot[data-global-idx="${targetSlot}"]`);
  if (!slotEl) return;
  // Expand parent group
  const group = slotEl.closest('.gesture-group');
  if (group) group.open = true;
  // Scroll into view
  slotEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  // Flash highlight
  slotEl.style.transition = 'none';
  slotEl.style.boxShadow = '0 0 12px var(--accent)';
  slotEl.style.outline = '3px solid var(--accent)';
  setTimeout(() => {
    slotEl.style.transition = '';
    slotEl.style.boxShadow = '';
    slotEl.style.outline = '';
  }, 800);
}

function onDragStart(e) {
  chipClickFlag = true; // suppress click after drag
  const chip = e.currentTarget;
  if (chip.classList.contains('bound') && !e.ctrlKey) {
    // Allow dragging bound chips to move bindings (no Ctrl needed)
  }
  const chipType = chip.dataset.type;
  dragAction = chip.dataset.action || null;
  dragLabel = chip.dataset.label;
  chip.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'link';

  if (chipType === 'vocab') {
    e.dataTransfer.setData('text/plain', JSON.stringify({
      type: 'vocab',
      concept: chip.dataset.concept,
      philosopher: chip.dataset.philosopher,
      label: chip.dataset.label
    }));
  } else if (chipType === 'image') {
    e.dataTransfer.setData('text/plain', JSON.stringify({
      type: 'image',
      filename: chip.dataset.filename,
      label: chip.dataset.label
    }));
  } else if (chipType === 'shell') {
    e.dataTransfer.setData('text/plain', JSON.stringify({
      type: 'shell',
      action: chip.dataset.action,
      filename: chip.dataset.filename,
      label: chip.dataset.label
    }));
  } else if (chipType === 'emacs') {
    e.dataTransfer.setData('text/plain', JSON.stringify({
      type: 'emacs',
      action: chip.dataset.action,
      label: chip.dataset.label,
      category: chip.dataset.category || ''
    }));
  } else if (chipType === 'board') {
    e.dataTransfer.setData('text/plain', JSON.stringify({
      type: 'board',
      action: chip.dataset.action,
      label: chip.dataset.label,
      category: chip.dataset.category || ''
    }));
  } else {
    e.dataTransfer.setData('text/plain', JSON.stringify({
      action: dragAction, label: dragLabel
    }));
  }

  // Pre-cache all slot center positions (read once, no layout thrash during drag)
  slotRects.clear();
  document.querySelectorAll('.slot').forEach(s => {
    if (s.offsetParent === null) return; // skip hidden (collapsed group)
    const r = s.getBoundingClientRect();
    slotRects.set(s, { cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
  });

  // Freeze CSS transitions for all slots during drag
  document.body.classList.add('dragging-active');
}

function onDragEnd(e) {
  e.currentTarget.classList.remove('dragging');
  clearMagnetic();
  dragAction = null;
  dragLabel = null;
  slotRects.clear();
  rafPending = false;
  pendingDragEvent = null;
  document.body.classList.remove('dragging-active');
}

function bindSlotEvents() {
  // Bind dnd to ALL slots (not just bound) so refreshSlotDisplay doesn't break drag
  document.querySelectorAll('.slot').forEach(slot => {
    slot.addEventListener('dragover', onDragOver);
    slot.addEventListener('dragenter', onDragEnter);
    slot.addEventListener('dragleave', onDragLeave);
    slot.addEventListener('drop', onDrop);
    slot.addEventListener('dragstart', onSlotDragStart);
    slot.addEventListener('dragend', onSlotDragEnd);

    // Hover preview on 3D cube
    slot.addEventListener('mouseenter', function() {
      if (!cubeRenderer) return;
      if (document.body.classList.contains('dragging-active')) return;
      const seqStr = slot.dataset.seq;
      if (!seqStr) return;
      const seq = seqStr.split(',');
      const sIdx = parseInt(slot.dataset.slotIdx);
      if (isNaN(sIdx)) return;
      showGestureHighlight(seq[0], seq[1], sIdx + 1);
      setCubeInfo(seq[0] + '→' + seq[1] + ' ▣' + (sIdx + 1));
    });
    slot.addEventListener('mouseleave', function() {
      if (document.body.classList.contains('dragging-active')) return;
      clearGestureHighlight();
      setCubeInfo('');
    });
    // 槽位模式点选: 直接点击格子 → 锁定为目标槽 (无需手势)
    slot.addEventListener('click', function(ev) {
      if (typeof currentMode === 'undefined' || currentMode !== 'slot') return;
      ev.stopPropagation(); ev.preventDefault();
      var globalIdx = parseInt(slot.dataset.globalIdx);
      if (isNaN(globalIdx)) return;
      bindTargetSlotPinned = globalIdx;
      bindTargetSeqPinned = slot.dataset.seq ? slot.dataset.seq.split(',') : null;
      if (typeof showToast === 'function') showToast('📌 已选中槽位: ' + (bindTargetSeqPinned ? bindTargetSeqPinned.join('') : globalIdx), false);
      if (typeof revealGestureSlot === 'function') revealGestureSlot(globalIdx);
    });
  });

  // Delegated unbind clicks
  document.getElementById('gesture-panel').addEventListener('click', e => {
    // 槽位模式下点选槽位 → 记为绑定目标 (供绑定模式免选槽位)
    if (currentMode === 'slot' && e.target.classList && e.target.closest('.slot')) {
      const slotEl = e.target.closest('.slot');
      const globalIdx = parseInt(slotEl.dataset.globalIdx);
      if (!isNaN(globalIdx)) {
        bindTargetSlotPinned = globalIdx;
        bindTargetSeqPinned = slotEl.dataset.seq ? slotEl.dataset.seq.split(',') : null;
        showToast('📌 已选中槽位: ' + (bindTargetSeqPinned ? bindTargetSeqPinned.join('') : globalIdx), false);
        revealGestureSlot(globalIdx);
      }
    }
    if (e.target.classList.contains('slot-unbind')) {
      e.stopPropagation();
      const globalIdx = parseInt(e.target.dataset.globalIdx);
      removeBinding(globalIdx);
      refreshSlotDisplay();
      renderActionLibrary();
      updateBindingCount();
      showToast('已解绑', false);
    }
  });
}

// ---- Slot-to-slot drag ----
let slotDragSourceIdx = null;

function onSlotDragStart(e) {
  const slot = e.currentTarget;
  if (!slot.classList.contains('bound')) { e.preventDefault(); return; }
  const globalIdx = parseInt(slot.dataset.globalIdx);
  const actBinding = bindings.get(globalIdx);
  const vocBinding = vocabBindings.get(globalIdx);
  // Pick binding from current mode
  const binding = getDisplayMode() === 'vocab' ? vocBinding : getDisplayMode() === 'interact' ? interactBindings.get(globalIdx) : getDisplayMode() === 'emacs' ? emacsBindings.get(globalIdx) : actBinding;
  if (!binding) { e.preventDefault(); return; }
  const dispMode = getDisplayMode();
  const bindingType = dispMode === 'vocab' ? 'vocab' : dispMode === 'emacs' ? 'emacs' : 'action';
  const emacsBinding = emacsBindings.get(globalIdx);
  slotDragSourceIdx = globalIdx;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', JSON.stringify({
    type: bindingType,
    action: actBinding ? actBinding.action : (emacsBinding ? emacsBinding.action : undefined),
    concept: vocBinding ? vocBinding.concept : undefined,
    philosopher: vocBinding ? vocBinding.philosopher : undefined,
    label: binding.label, sourceIdx: globalIdx
  }));
  // Pre-cache slot positions for magnetic snap
  slotRects.clear();
  document.querySelectorAll('.slot').forEach(s => {
    if (s.offsetParent === null) return;
    const r = s.getBoundingClientRect();
    slotRects.set(s, { cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
  });
  document.body.classList.add('dragging-active');
}

function onSlotDragEnd(e) {
  clearMagnetic();
  slotDragSourceIdx = null;
  slotRects.clear();
  rafPending = false;
  pendingDragEvent = null;
  document.body.classList.remove('dragging-active');
}

const MAGNETIC_RADIUS = 65; // px

function onDragOver(e) {
  e.preventDefault();
  // Match dropEffect to drag type: chip=link, slot=move
  e.dataTransfer.dropEffect = slotDragSourceIdx != null ? 'move' : 'link';
  // Stash the latest event; rAF callback processes it once per frame
  pendingDragEvent = e;
  if (!rafPending) {
    rafPending = true;
    requestAnimationFrame(processDragFrame);
  }
}

function processDragFrame() {
  rafPending = false;
  const e = pendingDragEvent;
  if (!e) return;
  pendingDragEvent = null;

  const slot = e.currentTarget;
  // Use cached position (populated in onDragStart) — avoids getBoundingClientRect
  const cached = slotRects.get(slot);
  if (!cached) return;
  const dist = Math.hypot(e.clientX - cached.cx, e.clientY - cached.cy);

  if (dist < MAGNETIC_RADIUS) {
    if (lastMagneticSlot && lastMagneticSlot !== slot) {
      lastMagneticSlot.classList.remove('magnetic');
    }
    if (lastMagneticSlot !== slot) {
      slot.classList.add('magnetic');
      lastMagneticSlot = slot;
    }
  } else {
    if (lastMagneticSlot === slot) {
      slot.classList.remove('magnetic');
      lastMagneticSlot = null;
    }
  }
}

function onDragEnter(e) {
  e.preventDefault();
}

function onDragLeave(e) {
  const slot = e.currentTarget;
  if (lastMagneticSlot === slot) {
    slot.classList.remove('magnetic');
    lastMagneticSlot = null;
  }
}

function onDrop(e) {
  e.preventDefault();
  rafPending = false;
  pendingDragEvent = null;
  const slot = e.currentTarget;
  slot.classList.remove('magnetic');
  lastMagneticSlot = null;

  const globalIdx = parseInt(slot.dataset.globalIdx);
  if (isNaN(globalIdx)) return;

  let data;
  try { data = JSON.parse(e.dataTransfer.getData('text/plain')); } catch(ex) { return; }
  if (!data || (!data.action && !data.concept)) return;

  const seq = getSequenceFromIndex(globalIdx);

  // Slot-to-slot move: swap or move binding
  if (data.sourceIdx != null && slotDragSourceIdx != null) {
    const srcIdx = data.sourceIdx;
    if (srcIdx === globalIdx) return; // same slot, no-op
    // Determine which Map the source binding is in
    let srcBinding, srcMap;
    if (bindings.has(srcIdx)) { srcBinding = bindings.get(srcIdx); srcMap = bindings; }
    else if (vocabBindings.has(srcIdx)) { srcBinding = vocabBindings.get(srcIdx); srcMap = vocabBindings; }
    else if (interactBindings.has(srcIdx)) { srcBinding = interactBindings.get(srcIdx); srcMap = interactBindings; }
    else if (emacsBindings.has(srcIdx)) { srcBinding = emacsBindings.get(srcIdx); srcMap = emacsBindings; }
    else if (boardBindings.has(srcIdx)) { srcBinding = boardBindings.get(srcIdx); srcMap = boardBindings; }
    else return;
    // Orchestration group: always copy to dest, never remove source
    const isOrchTarget = slot.closest('.gesture-group')?.classList.contains('orchestrate');
    if (isOrchTarget) {
      (srcMap || bindings).set(globalIdx, srcBinding);
    } else {
      // Normal slot: move/swap behavior
      let dstBinding, dstMap;
      if (bindings.has(globalIdx)) { dstBinding = bindings.get(globalIdx); dstMap = bindings; }
      else if (vocabBindings.has(globalIdx)) { dstBinding = vocabBindings.get(globalIdx); dstMap = vocabBindings; }
      else if (interactBindings.has(globalIdx)) { dstBinding = interactBindings.get(globalIdx); dstMap = interactBindings; }
      else if (emacsBindings.has(globalIdx)) { dstBinding = emacsBindings.get(globalIdx); dstMap = emacsBindings; }
      if (dstBinding && dstMap === srcMap) {
        srcMap.set(srcIdx, dstBinding);
        dstMap.set(globalIdx, srcBinding);
      } else if (dstBinding) {
        srcMap.delete(srcIdx);
        dstMap.delete(globalIdx);
        dstMap.set(srcIdx, dstBinding);
        srcMap.set(globalIdx, srcBinding);
      } else {
        (dstMap || srcMap).set(globalIdx, srcBinding);
        srcMap.delete(srcIdx);
      }
    }
    refreshBoundSets();
    refreshSlotDisplay();
    renderActionLibrary();
    updateBindingCount();
    const label = data.label || data.action || data.concept;
    showToast('已绑定: ' + label + ' → ' + seq.join(''), false);
    return;
  }

  // Chip-to-slot bind (from left panel)
  if (currentTab === 'interact' || currentMode === 'interact') {
    // Interact mode: store in its own independent slot space
    interactBindings.set(globalIdx, {
      word: data.concept || data.action || data.word,
      action: data.action || null,
      category: data.philosopher || data.category || 'Interact',
      label: data.label || data.concept || data.action
    });
    // Auto-switch to interact mode so the gesture prints the word
    if (currentMode !== 'interact') {
      currentMode = 'interact';
      updateModeIndicator();
    }
  } else if (data.type === 'vocab') {
    addVocabBinding(globalIdx, data.concept, data.philosopher, data.label);
  } else if (data.type === 'image') {
    addVocabBinding(globalIdx, data.filename, 'image', data.label);
  } else if (data.type === 'shell') {
    addBinding(globalIdx, data.action, data.label);
  } else if (data.type === 'emacs') {
    // Emacs 快捷键绑定到独立槽位, 自动切到 Emacs 模式
    addEmacsBinding(globalIdx, data.action, data.label, data.category || '');
    if (currentMode !== 'emacs') {
      currentMode = 'emacs';
      updateModeIndicator();
    }
  } else if (data.type === 'board') {
    // 安卓模式: 预置快捷键拖绑到独立槽位, 自动切到安卓模式
    addBoardBinding(globalIdx, data.action, data.label, data.category || '');
    if (currentMode !== 'board') {
      currentMode = 'board';
      updateModeIndicator();
    }
  } else {
    addBinding(globalIdx, data.action, data.label);
  }

  refreshSlotDisplay();
  renderActionLibrary();
  updateBindingCount();
  const bindLabel = data.label || data.action || data.concept;
  showToast('已绑定: ' + bindLabel + ' → ' + seq.join(''), false);
}

function clearMagnetic() {
  if (lastMagneticSlot) {
    lastMagneticSlot.classList.remove('magnetic');
    lastMagneticSlot = null;
  }
}
