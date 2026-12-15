// ================================================================
// lib/binder/bindings.js — // 绑定管理: 三手势绑定模式/vocab 操作/绑定增删改/导入导出 config
// 由 scripts/split-binder.py 自动切分 (行为零变化重构)
// ================================================================

// 绑定模式类别/动作列表 — 按当前模式切换 (动作/策略/交互)
function getBindCategories() {
  var cats = [];
  var seen = {};
  var m = getDisplayMode();
  if (m === 'vocab') {
    (VOCAB_PHILOSOPHERS || []).forEach(function(p) { if (!seen[p.name]) { seen[p.name] = true; cats.push(p.name); } });
    (typeof customPhilosophers !== 'undefined' ? customPhilosophers : []).forEach(function(p) { if (!seen[p.name]) { seen[p.name] = true; cats.push(p.name); } });
  } else if (m === 'interact') {
    (INTERACT_WORDS || []).forEach(function(w) { if (!seen[w.category]) { seen[w.category] = true; cats.push(w.category); } });
    (typeof customInteractWords !== 'undefined' ? customInteractWords : []).forEach(function(w) { if (!seen[w.category]) { seen[w.category] = true; cats.push(w.category); } });
  } else if (m === 'emacs') {
    // Emacs 模式: 分类 = 默认 "Emacs" (动作库) + ~/.emacs.d 文件分组
    getMergedEmacsLibrary().forEach(function(c) { if (!seen[c.label]) { seen[c.label] = true; cats.push(c.label); } });
  } else if (m === 'board') {
    // 安卓模式: 分类 = 预置常用 + 自建 (打开应用/系统)
    (BOARD_CATEGORIES || []).forEach(function(c) { if (c.name && !seen[c.name]) { seen[c.name] = true; cats.push(c.name); } });
    (typeof customBoardCategories !== 'undefined' ? customBoardCategories : []).forEach(function(c) { if (c.name && !seen[c.name]) { seen[c.name] = true; cats.push(c.name); } });
  } else {
    if (!window.PRESET_LIB_HIDDEN) {
      if (actionLibrary && actionLibrary.length) {
        // config.actionLibrary 驱动 (全部可编辑)
        actionLibrary.forEach(function(c) { if (c.name && !seen[c.name]) { seen[c.name] = true; cats.push(c.name); } });
      } else {
        PREDEFINED_ACTIONS.forEach(function(a) {
          if (!seen[a.category] && a.category) { seen[a.category] = true; cats.push(a.category); }
        });
      }
    }
    (typeof customCategories !== 'undefined' ? customCategories : []).forEach(function(c) {
      if (!seen[c.name]) { seen[c.name] = true; cats.push(c.name); }
    });
  }
  return cats;
}
function getBindActions(category) {
  var PIVOT_RE = /选u面|选d面|选f面|选b面|选r面|选l面|体视角|视角切换|切换视角|视图|朝向|转向/i;
  var acts = [];
  var m = getDisplayMode();
  if (m === 'vocab') {
    var phil = (VOCAB_PHILOSOPHERS || []).find(function(p) { return p.name === category; });
    if (phil) acts = phil.concepts.map(function(c) { return { action: c.concept, label: c.concept }; });
    var cphil = (typeof customPhilosophers !== 'undefined' ? customPhilosophers : []).find(function(p) { return p.name === category; });
    if (cphil) acts = cphil.items.map(function(c) { return { action: c.concept, label: c.concept }; });
  } else if (m === 'interact') {
    acts = (INTERACT_WORDS || []).filter(function(w) { return w.category === category; }).map(function(w) { return { action: w.word, label: w.word }; });
    var cw = (typeof customInteractWords !== 'undefined' ? customInteractWords : []).filter(function(w) { return w.category === category; }).map(function(w) { return { action: w.word, label: w.word }; });
    acts = acts.concat(cw);
  } else if (m === 'emacs') {
    // Emacs 模式: 动作 = 该分类下的快捷键 (action=Emacs键位串, label=命令名)
    getMergedEmacsLibrary().forEach(function(c) {
      if (c.label === category) {
        (c.items || []).forEach(function(it) { acts.push({ action: it.action, label: it.label }); });
      }
    });
  } else if (m === 'board') {
    // 安卓模式: 动作 = 该分类下的 Android 命令/按键 (action=Android动作)
    (BOARD_CATEGORIES || []).forEach(function(c) {
      if (c.name === category) (c.items || []).forEach(function(it) { acts.push({ action: it.action, label: it.label }); });
    });
    (typeof customBoardCategories !== 'undefined' ? customBoardCategories : []).forEach(function(c) {
      if (c.name === category) (c.items || []).forEach(function(it) { acts.push({ action: it.action, label: it.label }); });
    });
  } else {
    if (actionLibrary && actionLibrary.length) {
      var libCat = actionLibrary.find(function(c) { return c.name === category; });
      acts = libCat ? (libCat.items || []).map(function(it) { return { action: it.action, label: it.label }; }) : [];
    } else {
      if (!window.PRESET_LIB_HIDDEN) {
        acts = PREDEFINED_ACTIONS.filter(function(a) { return a.category === category && !PIVOT_RE.test(String((a.action||'')+' '+(a.label||'')).toLowerCase()); });
      }
      (typeof customCategories !== 'undefined' ? customCategories : []).forEach(function(c) {
        if (c.name === category) (c.items || []).forEach(function(item) { acts.push(item); });
      });
    }
  }
  return acts;
}
function resetBindTimer() {
  // 取消绑定模式超时退出：不再自动退出，绑定模式只由用户显式退出（如 L L' L' L' 或绑定完成）。
  if (bindMode.timer) { clearTimeout(bindMode.timer); bindMode.timer = null; }
}
function exitBindMode() {
  bindMode.active = false; bindMode.phase = BIND_PHASE.IDLE;
  if (bindMode.timer) { clearTimeout(bindMode.timer); bindMode.timer = null; }
  document.getElementById('bind-overlay').classList.remove('active');
  updateModeIndicator();
  renderGestureGrid();
  renderActionLibrary();
  updateBindingCount();
  syncBindMode();  // 通知 server 退出绑定模式, 恢复动作执行
  // 3D槽位模式: 绑定流程结束(含快绑成功)后重渲染槽位视图
  if (window.__slot3dActive && window.slot3dShow) {
    try {
      if (window.slot3dRefreshView) window.slot3dRefreshView();
      else window.slot3dShow(window.__slot3dFace);
      if (window.cubeWake) window.cubeWake();
      [50, 200, 500].forEach(function(ms){ setTimeout(function(){ if (window.cubeWake) window.cubeWake(); }, ms); });
    } catch(_e){}
  }
}
// 带回刚绑定的块(所在层+朝向)，仅在本次绑定确实针对某 3D 块时生效

// 暴露给外部 (cube3d WS R'R 7 → enterBindMode; gan-ble 流式手势 → handleBindModeGesture)
window.exitBindMode = exitBindMode;
// 直接暴露原函数引用 (避免用闭包包装造成函数名指向 window 属性而自递归)
window.handleBindModeGesture = handleBindModeGesture;
window.isBindActive = function() { return !!(typeof bindMode !== 'undefined' && bindMode.active); };

function enterBindMode() {
  bindMode.active = true; bindMode.phase = BIND_PHASE.CATEGORY;
  bindMode.categoryIdx = 0; bindMode.selectedCategory = null; bindMode.actionPage = 0;
  bindMode.action = null; bindMode.label = null;
  // 若槽位模式下已选好目标槽位 → 直接用它, 免去选槽位阶段
  if (bindTargetSlotPinned >= 0 && bindTargetSlotPinned !== undefined) {
    bindMode.targetSlot = bindTargetSlotPinned;
    bindMode.targetSeq = bindTargetSeqPinned;
    console.log("[BIND] 已锁定槽位: " + (bindTargetSeqPinned ? bindTargetSeqPinned.join('') : bindTargetSlotPinned));
  } else {
    bindMode.targetSlot = -1;
    bindMode.targetSeq = null;
  }
  document.getElementById('bind-overlay').classList.add('active');
  renderBindOverlay(); resetBindTimer();
  syncBindMode();  // 通知 server 进入绑定模式, 手势只广播不执行 (如语音)
}
window.enterBindMode = enterBindMode;

// R'R 7 绑定: 从魔方块 (face, block) 构造标准 4 步槽位手势 → 预选槽位 → 进入绑定菜单
window.cubeBindAt = function(face, block, navOrPath) {
  if (window.exitBindMode && bindMode && bindMode.active) window.exitBindMode();
  // 记录目标魔方块 (绑定成功后写到 cube-tree, 让 3D 块显示动作)
  bindMode.targetFace = face; bindMode.targetBlock = block;
  // 记录当前导航路径 (从 server snapshot.nav.path 来)
  var p = (navOrPath && navOrPath.path) ? navOrPath.path : (Array.isArray(navOrPath) ? navOrPath : []);
  bindMode.targetPath = p && p.map(function(s){ return {face: s.face, block: s.block}; });
  var seq = [];
  var CN = (typeof window.CubeNavigator !== 'undefined') ? window.CubeNavigator : null;
  try {
    var fm = CN && CN.faceSelectMoveFor ? CN.faceSelectMoveFor(face) : null;
    var dm = CN && CN.blockToDigitMoves ? CN.blockToDigitMoves(block, face) : null;
    if (fm && fm.a !== undefined && dm && dm.a !== undefined) {
      seq = [fm.a, fm.b, dm.a, dm.b];
    }
  } catch (e) { seq = []; }
  var idx = seq.length === 4 ? getIndexFromSequence(seq) : -1;
  // 目标魔方块已选中 → 直接锁定, 跳过「选槽位」阶段 (选分类→选动作→直接绑定)
  bindTargetSlotPinned = idx >= 0 ? idx : 0;
  bindTargetSeqPinned = seq.length === 4 ? seq : null;
  if (window.enterBindMode) window.enterBindMode();
  return idx;
};

// 绑定模式与 server uiMode 同步 (绑定模式下 /move 不执行按键)
function syncBindMode() {
  fetch('/mode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: bindMode.active ? 'bind' : currentMode })
  }).catch(function(){});
}

function renderBindOverlay() {
  var steps = document.querySelectorAll('.bind-step');
  var keys = [BIND_PHASE.CATEGORY, BIND_PHASE.ACTION, BIND_PHASE.SLOT, BIND_PHASE.CONFIRM];
  steps.forEach(function(el, i) {
    el.classList.toggle('active', bindMode.phase === keys[i]);
    el.classList.toggle('done', bindMode.phase > keys[i]);
  });
  var info = document.getElementById('bind-info');
  var content = document.getElementById('bind-content');
  var hint = document.getElementById('bind-hint');
  switch (bindMode.phase) {
    case BIND_PHASE.CATEGORY:
      info.textContent = 'U→U\'→▣1-9 选分类  DDDD/UUUU 循环翻页';
      renderCategoryGrid(content);
      hint.textContent = '做手势选中分类 (紫色高亮为当前分类)';
      break;
    case BIND_PHASE.ACTION:
      info.textContent = 'U→U\'→▣1-9 选动作  DDDD/UUUU 循环翻页';
      renderActionGrid(content);
      hint.textContent = bindMode.targetSlot >= 0
        ? '📌 槽位已锁定: ' + (bindMode.targetSeq ? bindMode.targetSeq.join('') : '') + ' — 选动作后自动绑定'
        : '做手势选中要绑定的动作';
      break;
    case BIND_PHASE.SLOT:
      info.textContent = '选择目标槽位 — 做标准4步手势';
      content.innerHTML = '<div style="text-align:center;padding:30px;color:var(--accent);font-size:16px;">🔮 请做手势选择目标槽位</div>';
      hint.textContent = '做4步手势选中槽位（如 U→U→U→U）';
      break;
    case BIND_PHASE.CONFIRM:
      var seqStr = bindMode.targetSeq ? bindMode.targetSeq.join('') : '?';
      info.textContent = '确认绑定';
      content.innerHTML =
        '<div style="text-align:center;padding:10px;">' +
        '<div style="color:var(--green);font-size:14px;margin-bottom:8px;">' + escapeHtml(bindMode.label || bindMode.action) + '</div>' +
        '<div style="color:var(--text-secondary);font-size:11px;">→ 槽位: <b style="color:#fff;">' + seqStr + '</b></div>' +
        '</div>';
      hint.textContent = 'R→R\'→▣1 确认 ✅   R→R\'→▣9 取消 ❌';
      break;
  }
}
function renderCategoryGrid(container) {
  var cats = getBindCategories();
  var start = bindMode.categoryIdx * 9;
  var items = cats.slice(start, start + 9);
  var catG = groupIdx('U', "U'");  // 选择手势组
  var html = '<div class="bind-grid">';
  for (var i = 0; i < 9; i++) {
    var cat = items[i] || '';
    var isCustom = bindIsCustomCategory(cat);
    var seq = (typeof GestureEngine !== 'undefined' ? GestureEngine.getSequenceFromIndex(catG * 9 + i) : []).join('');
    html += '<div class="bind-item' + (cat ? ' sel' : '') + (isCustom ? ' custom' : '') + '" data-kind="cat" data-i="' + (start + i) + '" data-cat="' + escapeHtml(cat) + '" draggable="' + (isCustom ? 'true' : 'false') + '">' +
      '<span class="bind-seq">' + (seq || '') + '</span>' +
      '<span class="bind-label">▣' + (i+1) + ' ' + escapeHtml(cat || '（空）') + '</span>' +
      (cat && isCustom ? '<span class="bind-x" title="删除该分类">✕</span>' : '') +
      '</div>';
  }
  html += '</div>';
  if (cats.length > 9) {
    html += '<div style="text-align:center;font-size:10px;color:var(--text-secondary);margin-top:6px;">' +
      'DDDD 下一页  UUUU 上一页 (' + (bindMode.categoryIdx + 1) + '/' + Math.ceil(cats.length / 9) + ')</div>';
  }
  html += '<div style="font-size:10px;color:var(--text-secondary);margin-top:4px;">点击可选中；自定义分类可拖拽调序 / ✕ 删除</div>';
  container.innerHTML = html;
  wireBindOverlayCells(container);
  wireBindDragReorder(container, 'cat');
}

function renderActionGrid(container) {
  var cats = getBindCategories();
  var catName = bindMode.selectedCategory || cats[bindMode.categoryIdx];
  var acts = catName ? getBindActions(catName) : [];
  var page = bindMode.actionPage;
  var items = acts.slice(page * 9, page * 9 + 9);
  var catCustom = bindIsCustomCategory(catName);
  var html = '<div class="bind-headbar">' +
    '<button class="modal-btn" id="bind-back">← 返回分类</button>' +
    '<span class="bind-catname">' + escapeHtml(catName || '') + '</span>' +
    '</div>';
  html += '<div class="bind-grid">';
  var actG = groupIdx('U', "U'");  // 选择手势组
  for (var i = 0; i < 9; i++) {
    var a = items[i];
    var realIdx = page * 9 + i;
    var seq = (typeof GestureEngine !== 'undefined' ? GestureEngine.getSequenceFromIndex(actG * 9 + i) : []).join('');
    html += '<div class="bind-item' + (a ? ' sel' : '') + (catCustom ? ' custom' : '') + '" data-kind="act" data-i="' + realIdx + '" data-cat="' + escapeHtml(catName || '') + '" data-action="' + escapeHtml(a ? (a.action || a.label || '') : '') + '" data-label="' + escapeHtml(a ? (a.label || a.action || '') : '') + '" draggable="' + (catCustom ? 'true' : 'false') + '">' +
      '<span class="bind-seq">' + (seq || '') + '</span>' +
      '<span class="bind-label">▣' + (i+1) + ' ' + escapeHtml(a ? (a.label || a.action) : '（空）') + '</span>' +
      (a && catCustom ? '<span class="bind-x" title="删除该动作">✕</span>' : '') +
      '</div>';
  }
  html += '</div>';
  if (acts.length > 9) {
    html += '<div style="text-align:center;font-size:10px;color:var(--text-secondary);margin-top:6px;">' +
      'DDDD 下一页  UUUU 上一页 (' + (page + 1) + '/' + Math.ceil(acts.length / 9) + ')</div>';
  }
  if (catCustom) {
    html += '<div style="font-size:10px;color:var(--text-secondary);margin-top:4px;">点击可选中；动作可拖拽调序 / ✕ 删除</div>';
  }
  container.innerHTML = html;
  var backBtn = document.getElementById('bind-back');
  if (backBtn) backBtn.addEventListener('click', function() {
    bindMode.phase = (
      typeof BIND_PHASE !== 'undefined' && BIND_PHASE.CATEGORY != null) ? BIND_PHASE.CATEGORY : 0;
    bindMode.actionPage = 0;
    renderBindOverlay();
  });
  wireBindOverlayCells(container);
  wireBindDragReorder(container, 'act', catCustom);
}

// —— 绑定窗口鼠标操作: 删除 + 鼠标选中 + 返回分类 + 自定义拖拽调序 ——
function bindIsCustomCategory(cat){
  var m=getDisplayMode(), arr=bindCustomArr();
  if(!arr||!cat) return false;
  return arr.some(function(c){ return (c.name||c.category)===cat; });
}
// 自定义分类/动作容器 (含引用变量名的写回: set=new)
function bindCustomArr(){
  var m=getDisplayMode();
  if(m==='vocab')  return (typeof customPhilosophers!=='undefined')?customPhilosophers:(customPhilosophers=[]);
  if(m==='board')  return (typeof customBoardCategories!=='undefined')?customBoardCategories:(customBoardCategories=[]);
  if(m==='emacs')  return (typeof customEmacsCategories!=='undefined')?customEmacsCategories:(customEmacsCategories=[]);
  if(m==='interact') return null;
  return (typeof customCategories!=='undefined')?customCategories:(customCategories=[]);
}
function bindCustomWrite(arr){
  var m=getDisplayMode(), v=(typeof customPhilosophers!=='undefined');
  if(m==='vocab') customPhilosophers=arr;
  else if(m==='board') customBoardCategories=arr;
  else if(m==='emacs') customEmacsCategories=arr;
  else customCategories=arr;
}
function bindCatName(c){ return (c.name!==undefined)?c.name:c.category; }
// 返回某自定义分类的 items 引用(可变)
function bindCustomItemsOf(catName){
  var arr=bindCustomArr(); if(!arr) return null;
  for(var i=0;i<arr.length;i++){ if(bindCatName(arr[i])===catName) return arr[i].items||(arr[i].items=[]); }
  var next = bindCustomMakeCat(catName);
  if(!next) return null; bindCustomWrite(arr.concat([next]));
  return next.items;
}
function bindCustomMakeCat(catName){
  var m=getDisplayMode();
  if(m==='interact') return null;
  var o = (m==='vocab')?{name:catName, items:[]} : {name:catName, items:[]};
  return o;
}
// 从某个 act 构造 store key(用于删除动作)
function actKeysOf(items){ return (items||[]).map(function(it){ return (it.action!==undefined)?String(it.action):String(it.concept||it.label||it.word||''); }); }
function bindDeleteCategory(catName){
  var m=getDisplayMode();
  if(m==='interact'){
    if(typeof customInteractWords!=='undefined') customInteractWords=customInteractWords.filter(function(w){return w.category!==catName;});
  } else {
    bindCustomWrite(bindCustomArr().filter(function(c){ return bindCatName(c)!==catName; }));
  }
  // 同步若正在选定它 → 回到选分类页
  try{ if(window.saveConfigToServer) window.saveConfigToServer(); }catch(_e){}
  showToast('已删除分类: '+catName, false);
  if(bindMode&&bindMode.active){ bindMode.selectedCategory=null;
    bindMode.phase=(typeof BIND_PHASE!=='undefined'&&BIND_PHASE.CATEGORY!=null)?BIND_PHASE.CATEGORY:0;
  }
  renderBindOverlay();
}
function bindDeleteAction(catName, actKey){
  var m=getDisplayMode(), items=bindCustomItemsOf(catName);
  if(m==='interact'){
    if(typeof customInteractWords!=='undefined') customInteractWords=customInteractWords.filter(function(w){return !(w.category===catName&&w.word===actKey);});
  } else if(items){
    var kept=(items||[]).filter(function(it){ return String(it.action!==undefined?it.action:(it.concept||it.word||it.label||''))!==String(actKey); });
    var arr=bindCustomArr();
    for(var i=0;i<arr.length;i++){ if(bindCatName(arr[i])===catName) arr[i].items=kept; }
    bindCustomWrite(arr);
  }
  try{ if(window.saveConfigToServer) window.saveConfigToServer(); }catch(_e){}
  showToast('已删除动作: '+actKey, false);
  renderBindOverlay();
}
// 动作重排: 目标分类自定义 items → 按新 keys 顺序写回
function bindReorderActions(catName, orderedItems){
  var arr=bindCustomArr(); if(!arr) { showToast('该分类为预设动作,不可重排/可新建自定义分类', true); return; }
  var hit=false;
  for(var i=0;i<arr.length;i++){ if(bindCatName(arr[i])===catName){ arr[i].items=orderedItems; hit=true; break; } }
  if(!hit){ showToast('仅自定义分类可重排动作', true); return; }
  bindCustomWrite(arr);
  try{ if(window.saveConfigToServer) window.saveConfigToServer(); }catch(_e){}
  renderBindOverlay();
}
// 分类重排: 传入新的【完整显示分类名顺序】→ 按自定义段还原写回
function bindReorderCategories(newOrderNames){
  var m=getDisplayMode(), arr=bindCustomArr();
  if(m==='interact'||!arr){ showToast('该模式不可拖拽分类', true); return; }
  // 从完整显示序中筛出自定义名义尾段, 重建（预置块固定在最前不参与）
  var customs=arr.slice();
  var namesSeq=customs.map(function(c){return bindCatName(c);});
  var inNew=newOrderNames.filter(function(n){return namesSeq.indexOf(n)>=0;});
  var keepReal=[]; inNew.forEach(function(n){ var idx=-1; customs.forEach(function(c,i){ if(idx<0&&bindCatName(c)===n) idx=i; }); if(idx>=0){ keepReal.push(customs[idx]); customs[idx]=null; } });
  var append=customs.filter(Boolean);
  bindCustomWrite(keepReal.concat(append));
  try{ if(window.saveConfigToServer) window.saveConfigToServer(); }catch(_e){}
  renderBindOverlay();
}

// 为网格内项挂 删除✕ / 单击选中 (每次重绘后调用)
function wireBindOverlayCells(container){
  if(!container) return;
  container.querySelectorAll('.bind-x').forEach(function(x){
    if(x.__w1) return; x.__w1=1;
    x.addEventListener('click',function(e){ e.stopPropagation();
      var it=(e.target.closest?e.target.closest('.bind-item'):x.parentNode);
      var kind=it&&it.getAttribute('data-kind'), cat=it&&it.getAttribute('data-cat'); if(!cat)return;
      if(kind==='cat') bindDeleteCategory(cat);
      else { var k=it.getAttribute('data-action')||it.getAttribute('data-label'); bindDeleteAction(cat,k); }
    });
  });
  container.querySelectorAll('.bind-item.sel').forEach(function(cell){
    if(cell.__w2) return; cell.__w2=1;
    cell.addEventListener('click',function(e){
      if(e.target&&e.target.classList&&e.target.classList.contains('bind-x')) return;
      var kind=cell.getAttribute('data-kind'), cat=cell.getAttribute('data-cat');
      if(kind==='cat'){ if(cat){ bindMode.selectedCategory=cat;
          bindMode.actionPage=bindMode.actionPageMem&&bindMode.actionPageMem[cat]?bindMode.actionPageMem[cat]:0;
          bindMode.phase=(typeof BIND_PHASE!=='undefined'&&BIND_PHASE.ACTION!=null)?BIND_PHASE.ACTION:1;
          renderBindOverlay(); } }
      else { var k=cell.getAttribute('data-action')||cell.getAttribute('data-label'); mousePickAction(cat,k,cell.getAttribute('data-label')||k); }
    });
  });
}
// 鼠标点选动作 → 手势 ACTION 分支等效
function mousePickAction(cat,action,label){
  if(!bindMode||!bindMode.active) return;
  bindMode.action=action; bindMode.label=label||action;
  if(cat&&bindMode.actionPageMem) bindMode.actionPageMem[cat]=bindMode.actionPage;
  if(bindMode.targetSlot>=0){
    if(quickBindMode){ bindModeCommit(bindMode.targetSlot,action,label);
      bindTargetSlotPinned=-1; bindTargetSeqPinned=null; exitBindMode(); showToast('⚡ 快绑成功!',false); }
    else { bindMode.phase=(typeof BIND_PHASE!=='undefined'&&BIND_PHASE.CONFIRM!=null)?BIND_PHASE.CONFIRM:3; renderBindOverlay(); }
  } else { bindMode.phase=(typeof BIND_PHASE!=='undefined'&&BIND_PHASE.SLOT!=null)?BIND_PHASE.SLOT:2; renderBindOverlay(); }
}
// HTML5 拖拽: 仅自定义项参与 (分类/动作), 同页相对落点
function wireBindDragReorder(container, kind){
  if(!container) return;
  container.querySelectorAll('.bind-item[data-kind="'+kind+'"]').forEach(function(it){
    if(it.getAttribute('draggable')!=='true') return;
    if(it.__d) return; it.__d=1;
    it.addEventListener('dragstart',function(ev){ ev.dataTransfer.effectAllowed='move';
      ev.dataTransfer.setData('text/plain',String(it.getAttribute('data-i')));
      try{ ev.dataTransfer.setDragImage(it,12,8); }catch(_e){}
      it.classList.add('hl'); });
    it.addEventListener('dragend',function(){ it.classList.remove('hl');
      container.querySelectorAll('.bind-item').forEach(function(x){ x.classList.remove('hl'); }); });
  });
  container.addEventListener('dragover',function(ev){ if(ev.preventDefault) ev.preventDefault(); });
  container.addEventListener('drop',function(ev){
    ev.preventDefault();
    var srcI=parseInt(ev.dataTransfer.getData('text/plain')); if(isNaN(srcI)) return;
    var tgt=ev.target.closest?ev.target.closest('.bind-item'):ev.target, tgtI=-1;
    if(tgt&&tgt.getAttribute('data-kind')===kind) tgtI=parseInt(tgt.getAttribute('data-i'));
    if(tgtI<0||srcI===tgtI) return;
    container.querySelectorAll('.bind-item').forEach(function(x){ x.classList.remove('hl'); });
    var cells=Array.prototype.slice.call(container.querySelectorAll('.bind-item[data-kind="'+kind+'"]'));
    // 排序: 把 src 插到 tgt 原本所在段(同列) → 动画上下意
    cells.sort(function(a,b){ return parseInt(a.getAttribute('data-i'))-parseInt(b.getAttribute('data-i')); });
    var idxS=cells.findIndex(function(c){ return parseInt(c.getAttribute('data-i'))===srcI; });
    var idxT=cells.findIndex(function(c){ return parseInt(c.getAttribute('data-i'))===tgtI; });
    if(idxS<0||idxT<0) return;
    var ordered=cells.slice(); var src=ordered.splice(idxS,1)[0];
    ordered.splice(idxT>idxS?idxT:idxT,0,src);
    if(kind==='cat'){
      var orderNames=ordered.map(function(c){ return c.getAttribute('data-cat'); });
      bindReorderCategories(orderNames);
    } else {
      var catName=ordered[0]?ordered[0].getAttribute('data-cat'):'';
      var full=(catName?getBindActions(catName):[]);
      if(!full.length){ return; }
      // 依据可见序在完整数组上的相对前缀: 直接用当前全 actions按新顺序重排(仅当 actions 份量=cell 数不翻页简况)
      var actItems=ordered.map(function(c){ return c.getAttribute('data-action')||c.getAttribute('data-label'); });
      var vcat=bindCustomArr();
      var hit=false;
      for(var z=0;z<(vcat?0:1);z++){}
      // robust: find current custom cat items & order by keys
      var items=bindCustomItemsOf(catName);
      if(items&&ordered.length&&cells.length===items.length){
        var keys=actItems.slice();
        var rebuilt=keys.map(function(k){ var hitI=-1; for(var q=0;q<items.length;q++){ var it=items[q]; if(String(it.action!==undefined?it.action:(it.label||''))===String(k)){ hitI=q; break; } } return hitI>=0?items[hitI]:null; });
        var rebuiltFull=rebuilt.filter(Boolean); if(!rebuiltFull.length) return;
        bindReorderActions(catName,rebuiltFull);
      } else if(items){ // 翻页场景: 仅整页性替换困难, 提示
        showToast('动作多于9个时建议在本页内拖同页两项调序', true);
      }
    }
  });
}
// 备份: 兼容
function cellActionKey(a){ return a?(a.action||a.concept||a.label||a.word||''):''; }

function handleBindModeGesture(seq) {
  resetBindTimer();
  // L'L'L'L' = exit bind mode from any phase
  // 必须先于组合法性校验: L'→L' 不是合法组 (groupIdx=-1), 否则会被当作无效手势
  if (seq.join('') === "L'L'L'L'") {
    bleLog('bindMode: 手势退出');
    exitBindMode();
    showToast('已退出绑定模式', false);
    return;
  }

  var g = groupIdx(seq[0], seq[1]);
  var s = bleGetBlockSlot(seq);
  if (window.setCubeInfo) window.setCubeInfo('🎯收:' + (seq||[]).join('') + ' ph' + bindMode.phase + ' g' + g + ' s' + s);
  if (g < 0 || s < 1) { bleLog('bindMode: 无效手势'); return; }

    // Pagination: DDDD=next page, UUUU=prev page
  var isNext = seq[0] === 'D' && seq[1] === 'D' && seq[2] === 'D' && seq[3] === 'D';
  var isPrev = seq[0] === 'U' && seq[1] === 'U' && seq[2] === 'U' && seq[3] === 'U';

  switch (bindMode.phase) {
    case BIND_PHASE.CATEGORY: {
      var catG = groupIdx('U', "U'");  // group 1
      var cats = getBindCategories();
      if (isNext) {
        var maxPage = Math.ceil(cats.length / 9) - 1;
        bindMode.categoryIdx = (bindMode.categoryIdx + 1) % (maxPage + 1);
        renderBindOverlay();
        bleLog('bindMode: 分类翻页 ' + (bindMode.categoryIdx + 1));
      } else if (isPrev) {
        var maxPage = Math.ceil(cats.length / 9) - 1;
        bindMode.categoryIdx = bindMode.categoryIdx <= 0 ? maxPage : bindMode.categoryIdx - 1;
        renderBindOverlay();
        bleLog('bindMode: 分类翻页 ' + (bindMode.categoryIdx + 1));
      } else if (g === catG && s >= 1 && s <= 9) {
        var idx = (bindMode.categoryIdx * 9) + (s - 1);
        if (idx < cats.length) {
          bindMode.selectedCategory = cats[idx];
          bindMode.categoryIdx = Math.floor(idx / 9);
          bindMode.actionPage = bindMode.actionPageMem[bindMode.selectedCategory] || 0;  // 从上次页码继续
          bindMode.phase = BIND_PHASE.ACTION;
          bleLog('bindMode: 选分类 → ' + bindMode.selectedCategory + ' (▣' + s + ') 页' + (bindMode.actionPage + 1));
          renderBindOverlay();
        }
      }
      break;
    }
    case BIND_PHASE.ACTION: {
      var actG = groupIdx('U', "U'");   // group 1 (与选类别同组)
      var cats = getBindCategories();
      var catName = bindMode.selectedCategory || cats[bindMode.categoryIdx];
      var acts = catName ? getBindActions(catName) : [];
      if (isNext) {
        var maxPage = Math.ceil(acts.length / 9) - 1;
        bindMode.actionPage = (bindMode.actionPage + 1) % (maxPage + 1);
        renderBindOverlay();
        bleLog('bindMode: 动作翻页');
      } else if (isPrev) {
        var maxPage = Math.ceil(acts.length / 9) - 1;
        bindMode.actionPage = bindMode.actionPage <= 0 ? maxPage : bindMode.actionPage - 1;
        renderBindOverlay();
        bleLog('bindMode: 动作翻页');
      } else if (g === actG && s >= 1 && s <= 9) {
        var idx = (bindMode.actionPage * 9) + (s - 1);
        if (idx < acts.length) {
          bindMode.action = acts[idx].action;
          bindMode.label = acts[idx].label || acts[idx].action;
          bindMode.actionPageMem[bindMode.selectedCategory || catName] = bindMode.actionPage;  // 记住页码
          if (bindMode.targetSlot >= 0) {
            // 已在槽位模式选中目标槽位 → 跳过选槽位阶段
            if (quickBindMode) {
              // 快绑: 选完动作直接绑定, 跳过确认
              bindModeCommit(bindMode.targetSlot, bindMode.action, bindMode.label);
              bleLog('bindMode: ⚡快绑 ' + (bindMode.label || bindMode.action) + ' → ' + (bindMode.targetSeq?bindMode.targetSeq.join(''):''));
              bindTargetSlotPinned = -1; bindTargetSeqPinned = null;
              exitBindMode();
              showToast('⚡ 快绑成功!', false);
            } else {
              bindMode.phase = BIND_PHASE.CONFIRM;
              bleLog('bindMode: 选动作 → ' + bindMode.label + ' (已锁定槽位 ' + (bindMode.targetSeq?bindMode.targetSeq.join(''):'') + ')');
              renderBindOverlay();
            }
          } else {
            bindMode.phase = BIND_PHASE.SLOT;
            bleLog('bindMode: 选动作 → ' + bindMode.label);
            renderBindOverlay();
          }
        }
      }
      break;
    }
    case BIND_PHASE.SLOT: {
      // Any standard 4-step gesture → select target slot
      var idx = getIndexFromSequence(seq);
      if (idx >= 0) {
        bindMode.targetSlot = idx;
        bindMode.targetSeq = seq;
        if (quickBindMode) {
          // 快绑模式: 选完槽位自动绑定, 跳过确认
          bindModeCommit(bindMode.targetSlot, bindMode.action, bindMode.label);
          bleLog('bindMode: ⚡快绑 ' + (bindMode.label || bindMode.action) + ' → ' + seq.join(''));
          exitBindMode();
          showToast('⚡ 快绑成功!', false);
        } else {
          bindMode.phase = BIND_PHASE.CONFIRM;
          bleLog('bindMode: 选槽位 → ' + seq.join(''));
          renderBindOverlay();
          showToast('槽位: ' + seq.join('') + '，请确认或取消', false);
        }
      }
      break;
    }
    case BIND_PHASE.CONFIRM: {
      // R→R' group: slot 1 = confirm, slot 9 = cancel
      var confG = groupIdx('R', "R'");  // group 32
      if (g === confG) {
        if (s === 1 && bindMode.targetSlot >= 0) {
          bindModeCommit(bindMode.targetSlot, bindMode.action, bindMode.label);
          bleLog('bindMode: 确认绑定 ' + (bindMode.label || bindMode.action) + ' → ' + seq.join(''));
          // 绑定完成, 清除槽位模式锁定的目标 (下次再绑需重新在槽位模式选槽)
          bindTargetSlotPinned = -1;
          bindTargetSeqPinned = null;
          exitBindMode();
          showToast('绑定成功!', false);
        } else if (s === 9) {
          bleLog('bindMode: 取消绑定');
          exitBindMode();
          showToast('已取消', false);
        }
      }
      break;
    }
  }
}

function addBinding(globalIdx, action, label) {
  // Orchestration group: copy semantics, keep original binding
  const gEntry = GLOBAL_ORDER[globalIdx];
  const isOrch = gEntry && ORCHESTRATE_GROUPS.has(gEntry.g);
  if (!isOrch) {
    // Normal slot: move semantics — remove old binding for same action
    for (const [idx, b] of bindings) {
      if (b.action === action && idx !== globalIdx) {
        bindings.delete(idx);
      }
    }
  }
  bindings.set(globalIdx, { action, label: label || action });
  refreshBoundSets();
  // 实时同步到服务端执行映射 (modeGestureMap): 不等保存配置即可触发快捷键
  try {
    var _seq = (typeof getSequenceFromIndex === 'function') ? (getSequenceFromIndex(globalIdx) || []).join('') : '';
    if (_seq && window.fetch) {
      fetch('/gesture-live-sync', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seq: _seq, action: action, label: label || action, mode: 'action' }) }).catch(function(){});
    }
  } catch(_e){}
  // 立即持久化到 config.json (静默): 刷新/重启不丢
  try { if (window.saveConfigToServer) window.saveConfigToServer(true); } catch(_e){}
  // 3D槽位模式: 绑定后立即重渲染槽位视图
  if (window.__slot3dActive && window.slot3dShow) {
    try {
      if (window.slot3dRefreshView) window.slot3dRefreshView();
      else window.slot3dShow(window.__slot3dFace);
      if (window.cubeWake) window.cubeWake();
      [50, 200, 500].forEach(function(ms){ setTimeout(function(){ if (window.cubeWake) window.cubeWake(); }, ms); });
    } catch(_e){}
  }
}

function addVocabBinding(globalIdx, concept, philosopher, label) {
  // Remove existing vocab binding for this concept (move semantics)
  for (const [idx, b] of vocabBindings) {
    if (b.concept === concept && idx !== globalIdx) {
      vocabBindings.delete(idx);
    }
  }
  vocabBindings.set(globalIdx, {
    concept, philosopher, label: label || concept
  });
  refreshBoundSets();
  if (currentMode === 'vocab') refreshVocabFaceSprites();
}

// Emacs 快捷键绑定 (独立槽位, 一个键位只占一个槽)
function addEmacsBinding(globalIdx, action, label, category) {
  for (const [idx, b] of emacsBindings) {
    if (b.action === action && idx !== globalIdx) {
      emacsBindings.delete(idx);   // move semantics: 同键位移走
    }
  }
  emacsBindings.set(globalIdx, { action, label: label || action, category: category || '' });
  refreshBoundSets();
}

// 安卓(主板)快捷键绑定 (独立槽位, 经 WiFi 送板执行)
function addBoardBinding(globalIdx, action, label, category) {
  for (const [idx, b] of boardBindings) {
    if (b.action === action && idx !== globalIdx) {
      boardBindings.delete(idx);
    }
  }
  boardBindings.set(globalIdx, { action, label: label || action, category: category || '' });
  refreshBoundSets();
}

// 绑定模式提交 — 按当前模式路由到对应绑定库
function bindModeCommit(globalIdx, action, label) {
  var m = getDisplayMode();
  if (m === 'vocab') {
    addVocabBinding(globalIdx, action, bindMode.selectedCategory || '', label);
  } else if (m === 'interact') {
    for (const [idx, b] of interactBindings) {
      if (b.word === action && idx !== globalIdx) interactBindings.delete(idx);
    }
    interactBindings.set(globalIdx, { word: action, category: bindMode.selectedCategory || '', label: label || action });
    refreshBoundSets();
  } else if (m === 'emacs') {
    addEmacsBinding(globalIdx, action, label, bindMode.selectedCategory || '');
  } else if (m === 'board') {
    addBoardBinding(globalIdx, action, label, bindMode.selectedCategory || '');
  } else {
    // 子体槽位: 路径寻址绑定 (持久化 slot-groups.json, 服务端广播刷新)
    if (window.__slotBindCommitPath && window.fetch) {
      var _p = window.__slotBindCommitPath; window.__slotBindCommitPath = null;
      fetch('/slot-groups/bind', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: _p, action: action, label: label || action }) }).catch(function(){});
    } else if (globalIdx >= 0 && bindMode && bindMode.targetSeq && bindMode.targetSeq.length === 4) {
      addBinding(globalIdx, action, label);
    }
  }
  // 同步写到 cube-tree 对应魔方块 (让 3D 块显示绑定按键)
  if (typeof bindMode !== 'undefined' && bindMode.targetFace && bindMode.targetBlock) {
    cubeWriteToBlock(bindMode.targetFace, bindMode.targetBlock, bindMode.targetPath, action, label || action);
  }
}

// 把绑定写到 cube-tree 的 (face,block) 并入 3D 刷新显示
function cubeWriteToBlock(face, block, path, action, label) {
  var fullPath = (path || []).concat([{ face: face, block: block }]);
  var slot = { type: 'action', label: label, action: action };
  fetch('/cube-set', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: fullPath, slot: slot })
  }).then(function(r){ return r.json(); }).then(function(d){
    if (window.showToast) window.showToast('✓ 已绑定到块 ' + (face||'') + ':' + (block||''), false);
    // 刷新树 + 重贴 3D 六面 (nav2dRefresh 内部 fetchTree 异步, 稍后 applyTo3D)
    if (window.nav2dRefresh) window.nav2dRefresh();
    setTimeout(function(){
      if (window.nav2dRefresh3D) window.nav2dRefresh3D();
      try { if (window.__cubeSetDirty) window.__cubeSetDirty(); } catch(_e){}
    }, 200);
  }).catch(function(){});
}

// ── 文本/语音绑定: 弹输入框, 把内容直接绑到 3D 模式当前选中的 (面,块) ──
// 触发: RR' 8 (bindtext) / 键盘 Ctrl+Shift+T / 工具条按钮。
// 语音输入由用户本地快捷键完成 (input 自动聚焦, 用户可在框内直接输入/听写)。
window.openBlockTextBind = function(face, block, navOrPath) {
  // 现有内容预填: 导航快照的 selectedSlot 含当前格 {label, action} — 已有内容直接显示
  // 注意: 必须在 navOrPath 被改写成 path 数组之前取 selectedSlot
  var _slot = (navOrPath && navOrPath.selectedSlot) ? navOrPath.selectedSlot : null;
  var sel = window.__getLastNavSel ? window.__getLastNavSel() : null;
  if (!_slot && sel && sel.selectedSlot) _slot = sel.selectedSlot;
  var f = face || (sel && sel.face) || 'F';
  var b = block || (sel && sel.block) || 1;
  var p = navOrPath;
  if (p && p.path) p = p.path;
  if (!p && sel && sel.path) p = sel.path;
  var path = Array.isArray(p) ? p.map(function(s){ return {face:s.face, block:s.block}; }) : [];
  var blkLabel = f + ':' + b + (sel && sel.crumb ? '  (' + sel.crumb + ')' : '');
  if (!window.openInputModal) { showToast('输入框不可用', true); return; }
  var _exLabel = (_slot && _slot.label) || '';
  var _exAction = (_slot && _slot.action) || '';
  var _hasExisting = !!(_exLabel.trim() || _exAction.trim());
  window.__bindtextDialogOpen = true;   // 弹窗手势模式开启: LLLL=确定 L'L'L'L'=取消 UUUU=切焦点
  window.vtHeartStart();                // 心跳续命 (服务端冻结60s无心跳自动解冻)
  // 🔌 会话命名空间: 祖先是会话方块(action=/api/dsh/s/...) → 动作栏自动填好前缀, 只需输入后缀(如 ask2/翻译)
  var _openModal = function (preAction) {
    var _pre = _exAction || preAction || '';
    window.openInputModal({
    title: '🎤 文本/语音绑定 → 块 ' + blkLabel + (_hasExisting ? '  【已有内容, 可直接修改】' : (_pre ? '  【已填充会话API前缀, 只需补后缀】' : '  【手势: LLLL/U\'U\'U\'U\'确定 · L\'L\'L\'L\'取消】')),
    fields: [
      { key: 'body', label: '块内容 (可直接语音输入, 本地快捷键触发语音)', value: _exLabel },
      { key: 'action', label: '动作 (可选, 默认同内容; 如 Super+1 / =文本 / !脚本 / 会话API后缀)', value: _pre }
    ],
    onCancel: function() {
      window.__bindtextDialogOpen = false;
      window.vtHeartStop();
      try { fetch('/nav-restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (_e) {}
    },
    onOk: function(v) {
      window.__bindtextDialogOpen = false;
      window.vtHeartStop();
      try { fetch('/nav-restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (_e) {}
      var body = (v.body || '').trim();
      if (!body) { showToast('内容不能为空', true); return; }
      var action = (v.action || '').trim() || body;
      cubeWriteToBlock(f, b, path, action, body);
      showToast('🎤 已绑定: ' + (body.length > 24 ? body.slice(0,24) + '…' : body) + ' → ' + blkLabel, false);
    }
    });
  };
  if (_exAction) { _openModal(''); return; }   // 已有动作: 直接开
  // 查找祖先会话方块 → 预填 API 前缀
  try {
    fetch('/cube-tree').then(function (r) { return r.json(); }).then(function (td) {
      var node = td && td.tree, pre = '';
      for (var i = 0; i < path.length; i++) {
        var seg = path[i];
        if (!node || !node.faces) break;
        var sl2 = (node.faces[seg.face] || [])[seg.block - 1];
        if (!sl2) break;
        var pa = String(sl2.action || '');
        if (pa.indexOf('/api/dsh/s/') === 0) pre = pa + '/';
        if (i < path.length - 1) node = sl2.sub;
      }
      _openModal(pre);
    }).catch(function () { _openModal(''); });
  } catch (_e) { _openModal(''); }
};
// 供无参触发 (键盘/按钮): 用最近选中块
window.blockTextBind = function() { window.openBlockTextBind(null, null, null); };

// ── 2D 词汇表 (Excel): RR'DD 弹出 — 完全参考2D槽位: 28个手势组 × 9槽位 ──
// 每组 = (来源面→当前面), 槽位 = 该组的9个块手势对; 转任意4动手势直接选中词汇绑定
// Excel格式: A列=手势组(如 F U'), B~J列=槽位1-9的词汇
window.__vocabTableActive = false;
var _vt = { el: null, data: null, target: null };
function _vtEsc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function _vtNormKey(s) { return String(s || '').toUpperCase().replace(/\s+/g, ''); }
window.openVocabTableModal = function (data, target) {
  window.closeVocabTableModal(false);   // 只清DOM — 不可发恢复请求, 否则会立刻解开刚建立的冻结!
  _vt.data = data; _vt.target = target;
  // 组字典: 规范化key → {slots, actions}
  var gmap = {};
  (data.groups || []).forEach(function (g) { gmap[_vtNormKey(g.key)] = g; });
  var HIDDEN_2D = { 'UU': 1, "U'U'": 1, 'FF': 1, "F'F'": 1, 'BB': 1, "B'B'": 1, 'DD': 1, "D'D'": 1 };
  var N_GROUPS = (typeof VALID_PAIRS !== 'undefined') ? VALID_PAIRS.length : 0;
  _vt.visG = [];
  for (var g = 0; g < N_GROUPS; g++) {
    if (HIDDEN_2D[_vtNormKey(VALID_PAIRS[g].join(' '))]) continue;
    _vt.visG.push(g);
  }
  _vt.perPage = 10;
  _vt.pages = Math.max(1, Math.ceil(_vt.visG.length / _vt.perPage));
  _vt.page = 0;
  var th = 'border-bottom:1px solid #2b303a;padding:7px 4px;background:#1a1f2b;color:#8b93a1;font-weight:600;text-align:center;font-size:12px;letter-spacing:.3px;';
  var gth = 'border-bottom:1px solid #2b303a;border-right:1px solid #2b303a;padding:7px 4px;background:#1a1f2b;color:#8b93a1;font-weight:600;text-align:center;font-size:11px;';
  var tdFill = 'border-bottom:1px solid #1f232b;border-right:1px solid #1f232b;padding:9px 5px;text-align:center;vertical-align:top;cursor:pointer;transition:background .12s;';
  var tdEmpty = 'border-bottom:1px solid #191d25;border-right:1px solid #191d25;padding:9px 5px;text-align:center;vertical-align:top;cursor:pointer;';
  var targetTxt = _vtEsc(((target && target.face) || '') + ((target && target.block) || ''));
  if (!document.getElementById('vt-style')) {
    var _st = document.createElement('style');
    _st.id = 'vt-style';
    _st.textContent = '#vocab-table-modal .vt-cell:hover{background:#1d2531 !important;}'
      + '#vocab-table-modal .vt-cell[data-sel="1"]{background:#1f4030 !important;box-shadow:inset 0 0 0 2px #4caf7d;}';
    document.head.appendChild(_st);
  }
  var h = '<div style="background:#141821;border:1px solid #2b303a;border-radius:12px;'
    + 'width:min(96vw,1180px);height:100vh;display:flex;flex-direction:column;overflow:hidden;'
    + 'box-shadow:0 18px 64px rgba(0,0,0,.65);">'
    + '<div style="display:flex;align-items:center;gap:12px;padding:12px 16px;background:#1a1f2b;border-bottom:1px solid #2b303a;">'
    +   '<div style="font-weight:700;color:#e8e6e3;font-size:17px;">📋 词汇表</div>'
    +   '<div style="color:#5a6270;font-size:12px;">点击格子 = 绑定到当前块</div>'
    +   '<div style="margin-left:auto;display:flex;align-items:center;gap:14px;">'
    +     '<span style="color:#5a6270;font-size:12px;">绑定目标</span>'
    +     '<span style="color:#9fdcb0;font-size:14px;font-weight:700;font-family:ui-monospace,monospace;">' + (targetTxt || '—') + '</span>'
    +     '<span id="vt-page" style="color:#8b93a1;font-size:13px;background:#0f1420;border:1px solid #2b303a;border-radius:6px;padding:3px 10px;">页 1/' + _vt.pages + '</span>'
    +     '<button id="vt-close" style="background:none;border:none;color:#8b93a1;font-size:16px;cursor:pointer;padding:2px 6px;">✕</button>'
    +   '</div>'
    + '</div>'
    + '<div id="vt-body" style="flex:1;overflow:auto;padding:12px 16px;"></div>'
    + '<div style="padding:9px 16px;border-top:1px solid #2b303a;background:#12161e;color:#5a6270;font-size:12px;display:flex;gap:18px;flex-wrap:wrap;">'
    +   '<span>🔵 圆点 = 该格手势 (4 动) · 上排=选面 下排=选块</span>'
    +   '<span>翻页 <b style="color:#9fdcb0;font-family:ui-monospace,monospace;">DDDD</b> 下 · <b style="color:#9fdcb0;font-family:ui-monospace,monospace;">D&#39;D&#39;D&#39;D&#39;</b> 上</span>'
    +   '<span>退出 <b style="color:#9fdcb0;font-family:ui-monospace,monospace;">L&#39;L&#39;L&#39;L&#39;</b></span>'
    + '</div>'
    + '</div>';
  var ov = document.createElement('div');
  ov.id = 'vocab-table-modal';
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(3,5,9,.72);backdrop-filter:blur(2px);z-index:99990;display:flex;align-items:flex-start;justify-content:center;font-family:system-ui,-apple-system,sans-serif;';
  ov.innerHTML = h;
  document.body.appendChild(ov);
  _vt.el = ov;
  window.__vocabTableActive = true;
  window.vtHeartStart();
  ov.querySelector('#vt-close').addEventListener('click', window.closeVocabTableModal);
  ov.addEventListener('click', function (e) { if (e.target === ov) window.closeVocabTableModal(); });
  // 事件委托: 动作链接执行 / 格子绑定 (重渲染后无需重挂)
  var body2 = ov.querySelector('#vt-body');
  body2.addEventListener('click', function (e) {
    var actEl = e.target && e.target.classList && e.target.classList.contains('vt-act') ? e.target : (e.target.parentElement && e.target.parentElement.classList && e.target.parentElement.classList.contains('vt-act') ? e.target.parentElement : null);
    if (actEl) {
      e.stopPropagation();
      var act = actEl.dataset.href || '';
      if (!act) return;
      if (act.indexOf('http') === 0) { window.open(act, '_blank'); return; }
      if (act.indexOf('/api/') === 0) {
        fetch(act).then(function (r) { return r.text(); }).then(function (t) {
          if (window.showToast) window.showToast('⚡ ' + String(t).slice(0, 50), false);
        }).catch(function () { if (window.showToast) window.showToast('动作执行失败', true); });
        return;
      }
      return;
    }
    var td = e.target && e.target.closest && e.target.closest('.vt-cell');
    if (td) vocabTableBindTd(td);
  });
  _vt.renderPage = function () {
    var body2 = _vt.el && _vt.el.querySelector('#vt-body');
    if (!body2) return;
    var pg = _vt.el.querySelector('#vt-page');
    if (pg) pg.textContent = '页 ' + (_vt.page + 1) + '/' + _vt.pages;
    var h = '<table style="border-collapse:collapse;width:100%;table-layout:fixed;">'
      + '<thead><tr><th style="' + gth + ';width:92px;">面 → 面</th>';
    for (var s2 = 0; s2 < 9; s2++) h += '<th style="' + th + '">槽 ' + (s2 + 1) + '</th>';
    h += '</tr></thead><tbody>';
    var start = _vt.page * _vt.perPage;
    for (var vi = start; vi < Math.min(start + _vt.perPage, _vt.visG.length); vi++) {
      var g2 = _vt.visG[vi];
      var grp = gmap[_vtNormKey(VALID_PAIRS[g2].join(' '))] || { slots: [] };
      var pair = VALID_PAIRS[g2] || ['?', '?'];
      var rowbg = ((vi - start) % 2) ? '#171c25' : 'transparent';
      h += '<tr style="background:' + rowbg + ';">'
        + '<th style="' + gth + ';background:#171c25;">'
        +   '<div style="color:#9fdcb0;font-size:14px;font-weight:700;white-space:nowrap;">' + _vtEsc(pair[0]) + ' <span style="color:#4e5665;">→</span> ' + _vtEsc(pair[1]) + '</div>'
        +   '<div style="color:#4e5665;font-size:10px;font-family:ui-monospace,monospace;margin-top:3px;">' + _vtEsc(pair[0] + ' ' + pair[1]) + '</div>'
        + '</th>';
      for (var s2 = 0; s2 < 9; s2++) {
        var w = grp.slots[s2] || '';
        var bp = (typeof BLOCK_FACE_BY_GROUP !== 'undefined' && BLOCK_FACE_BY_GROUP[g2] && BLOCK_FACE_BY_GROUP[g2][s2]) ? BLOCK_FACE_BY_GROUP[g2][s2] : null;
        var seq = bp ? pair.concat(bp) : null;
        var svg = '';
        try { if (seq && typeof moveCirclesSvg === 'function') svg = moveCirclesSvg(seq); } catch (_e) {}
        h += '<td class="vt-cell" data-vg="' + g2 + '" data-vs="' + s2 + '" data-word="' + _vtEsc(w) + '" style="' + (w ? tdFill : tdEmpty) + '">'
          + (w
              ? '<div style="color:#e8e6e3;font-size:15px;line-height:1.35;word-break:break-word;">' + _vtEsc(w) + '</div>'
              : '<div style="color:#2b3240;font-size:13px;">·</div>')
          + '<div style="margin-top:6px;line-height:0;">' + svg + '</div>'
          + '<div style="color:#4e5665;font-size:10px;font-family:ui-monospace,monospace;margin-top:4px;white-space:nowrap;">' + _vtEsc(bp ? bp.join(' ') : '') + '</div>'
          + '</td>';
      }
      h += '</tr>';
    }
    h += '</tbody></table>';
    body2.innerHTML = h;
  };
  _vt.renderPage();
};
// ── 词汇表心跳: 弹窗开着时每20s向服务端续命; 关闭/页面卸载时停止并解冻 ──// ── 词汇表心跳: 弹窗开着时每20s向服务端续命; 关闭/页面卸载时停止并解冻 ──
window.__vtHeartTimer = null;
window.vtHeartStart = function () {
  if (window.__vtHeartTimer) return;
  window.__vtHeartTimer = setInterval(function () {
    try { fetch('/vt-alive', { method: 'POST', keepalive: true }).catch(function(){}); } catch (_e) {}
  }, 20000);
  try { fetch('/vt-alive', { method: 'POST' }).catch(function(){}); } catch (_e) {}
};
window.vtHeartStop = function () {
  if (window.__vtHeartTimer) { clearInterval(window.__vtHeartTimer); window.__vtHeartTimer = null; }
};
window.addEventListener('beforeunload', function () {
  if (window.__vocabTableActive) {
    try { fetch('/nav-restore', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (_e) {}
  }
  window.vtHeartStop();
});

window.vocabTableSeqEvent = function (seq) {
  if (!_vt.el) return;
  var key = (seq || []).join('');
  // L'L'L'L' → 退出词汇表
  if (key === "L'L'L'L'") {
    if (window.showToast) window.showToast('✖ 退出词汇表');
    window.closeVocabTableModal();
    return;
  }
  // DDDD / D'D'D'D' → 翻页
  if (key === 'DDDD' || key === "D'D'D'D'") {
    if (key === 'DDDD') _vt.page = (_vt.page + 1) % _vt.pages;
    else _vt.page = (_vt.page - 1 + _vt.pages) % _vt.pages;
    _vt.renderPage();
    if (window.showToast) window.showToast('📄 页 ' + (_vt.page + 1) + '/' + _vt.pages, false);
    return;
  }
  var gidx = (typeof getIndexFromSequence === 'function') ? getIndexFromSequence(seq) : -1;
  if (gidx < 0) { if (window.showToast) window.showToast('无效手势: ' + seq.join(' '), true); return; }
  var go = (typeof GLOBAL_ORDER !== 'undefined' && GLOBAL_ORDER[gidx]) ? GLOBAL_ORDER[gidx] : null;
  if (!go) return;
  // 跨页自动跳: 该组不在当前页 → 翻到所在页
  var visPos = _vt.visG.indexOf(go.g);
  if (visPos >= 0) {
    var pg = Math.floor(visPos / _vt.perPage);
    if (pg !== _vt.page) { _vt.page = pg; _vt.renderPage(); }
  }
  var td = _vt.el.querySelector('[data-vg="' + go.g + '"][data-vs="' + go.s + '"]');
  if (!td) return;
  Array.prototype.forEach.call(_vt.el.querySelectorAll('.vt-cell'), function (x) { x.dataset.sel = ''; x.style.boxShadow = ''; x.style.background = ''; });
  td.dataset.sel = '1'; td.style.background = '#1f4030'; td.style.boxShadow = 'inset 0 0 0 2px #4caf7d';
  td.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  vocabTableBindTd(td);
};
function vocabTableBindTd(td) {
  var word = td.dataset.word || '';
  var act = td.dataset.act || '';
  if (!word) { if (window.showToast) window.showToast('该槽为空 — 在 Excel 里填词后重试', true); return; }
  var t = _vt.target;
  if (window.cubeWriteToBlock) window.cubeWriteToBlock(t.face, t.block, t.path, act || word, word);
  if (window.showToast) window.showToast('📋 已绑定「' + (word.length > 16 ? word.slice(0, 16) + '…' : word) + '」' + (act ? ' +动作' : '') + ' → ' + (t.face || '') + ':' + (t.block || ''), false);
  window.closeVocabTableModal();
}
// ── 添加词汇弹窗的手势解释 (LLLL=确定 / L'L'L'L'=取消 / UUUU=切焦点) ──
window.bindtextDialogGesture = function (seq) {
  var key = (seq || []).join('');
  if (key === 'LLLL') {
    var ok = document.getElementById('input-ok');
    if (ok) { ok.click(); if (window.setCubeInfo) window.setCubeInfo('✔ 手势: 已确定'); }
  } else if (key === "L'L'L'L'") {
    var ca = document.getElementById('input-cancel');
    if (ca) { ca.click(); if (window.setCubeInfo) window.setCubeInfo('✖ 手势: 已取消'); }
  } else if (key === "UU'U'U'" || key === "U'U'U'U'" || key === "UUUU" || key === "U'U'U'U") {
    // ⏎ 回车手势 (U U' U' U' / U' U' U' U' 皆可): 与 LLLL 同效 — 提交弹窗
    var ok2 = document.getElementById('input-ok');
    if (ok2) { ok2.click(); if (window.setCubeInfo) window.setCubeInfo('⏎ 手势: 已回车'); }
  }
};

window.closeVocabTableModal = function (notify) {
  if (notify === undefined) notify = true;   // 事件监听器传入 event 对象也算真值
  if (_vt.el && _vt.el.parentNode) _vt.el.parentNode.removeChild(_vt.el);
  _vt.el = null; window.__vocabTableActive = false;
  window.vtHeartStop();
  if (!notify) return;
  // 通知服务端解冻导航并恢复词汇表打开前的状态
  try { fetch('/nav-restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) {}
};
// 安全兜底: 页面关闭/刷新时若表未关, 用 beacon 通知服务端解冻恢复
window.addEventListener('pagehide', function () {
  if (window.__vocabTableActive || window.__bindtextDialogOpen) { try { navigator.sendBeacon('/nav-restore'); } catch (e) {} }
  window.vtHeartStop();
});

function removeBinding(globalIdx) {
  const wasVocab = vocabBindings.has(globalIdx);
  if (bindings.has(globalIdx)) {
    bindings.delete(globalIdx);
    try {
      var _seq = (typeof getSequenceFromIndex === 'function') ? (getSequenceFromIndex(globalIdx) || []).join('') : '';
      if (_seq && window.fetch) {
        fetch('/gesture-live-sync', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ seq: _seq, remove: true, mode: 'action' }) }).catch(function(){});
      }
    } catch(_e){}
  }
  try { if (window.saveConfigToServer) window.saveConfigToServer(true); } catch(_e){}
  if (wasVocab) vocabBindings.delete(globalIdx);
  if (emacsBindings.has(globalIdx)) emacsBindings.delete(globalIdx);
  refreshBoundSets();
  if (wasVocab && currentMode === 'vocab') refreshVocabFaceSprites();
}

function refreshBoundSets() {
  boundActions = new Set();
  boundVocabConcepts = new Set();
  boundEmacsActions = new Set();
  for (const b of bindings.values()) {
    boundActions.add(b.action);
  }
  for (const b of vocabBindings.values()) {
    boundVocabConcepts.add(b.concept);
  }
  for (const b of emacsBindings.values()) {
    boundEmacsActions.add(b.action);
  }
}

function updateBindingCount() {
  const total = bindings.size + vocabBindings.size + emacsBindings.size + boardBindings.size;
  const el = document.getElementById('binding-count');
  if (el) el.textContent = '已绑: ' + total + '/' + (N_GROUPS * N_SLOTS);
}

// 左侧标签页跟随当前显示模式切换 (动作/策略/交互/Emacs; 槽位模式跟随父模式)
function syncTabToMode() {
  var m = getDisplayMode();
  // 若目标模式未启用 → 回退到动作模式标签 (模式库可启用)
  if (!isModeEnabled(m)) m = 'action';
  var tab = m === 'vocab' ? 'vocab' : m === 'interact' ? 'interact' : m === 'emacs' ? 'emacs' : m === 'board' ? 'board' : 'action';
  currentTab = tab;
  document.querySelectorAll('.lib-tab').forEach(function(t) {
    t.classList.toggle('active', t.dataset.tab === tab);
  });
}
// 递归 CUBE 导航流徽标 (切换 + 同步 server navStreamMode)
function updateNavStreamIndicator(on) {
  var badge = document.getElementById('nav-stream-badge');
  if (badge) {
    badge.style.display = on ? '' : 'none';
    badge.textContent = '🧭 导航流';
  }
  if (typeof updateModeIndicator === 'function') updateModeIndicator();   // 徽章可见性变化 → 重新评估模式文本 (3D树模式)
  if (typeof setBleNavStream === 'function') setBleNavStream(on);
}
// 导航流徽标点击: 翻转 server 导航流模式 (POST /nav-stream)
function toggleNavStreamFromUI() {
  var badge = document.getElementById('nav-stream-badge');
  var on = badge ? badge.style.display !== 'none' : false;
  fetch('/nav-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ on: !on })
  }).then(function(r){ return r.json(); }).then(function(d){
    if (d && typeof d.navStreamMode === 'boolean') updateNavStreamIndicator(d.navStreamMode);
  }).catch(function(e){ console.log('nav-stream toggle ×', e); });
}
function setupNavStreamUI() {
  var badge = document.getElementById('nav-stream-badge');
  if (badge) badge.addEventListener('click', toggleNavStreamFromUI);
  // 页面启动: 从服务端读取导航流状态, 初始化徽章 (影响 3D树模式 徽章显示)
  fetch('/nav-stream', { cache: 'no-store' })
    .then(function(r){ return r.json(); })
    .then(function(d){ if (d && typeof d.navStreamMode === 'boolean') updateNavStreamIndicator(d.navStreamMode); })
    .catch(function(){});
}

function updateModeIndicator() {
  const el = document.getElementById('mode-indicator');
  if (!el) return;
  // 动作库3D树绑定导航: 模式徽章跟随 (3D树 ↔ 绑定模式)
  if (window.__vocabTreeActive) {
    el.dataset.mode = 'vocabtree';
    el.textContent = '\ud83d\uddc2 \u8bcd\u6c47\u6811 (3D)';
    el.style.borderColor = '#0ea5e9'; el.style.color = '#38bdf8';
    return;
  }
  if (window.__bindNavActive) {
    el.dataset.mode = 'bindtree';
    el.textContent = '🌳 绑定模式 (动作库)';
    el.style.borderColor = '#22c55e'; el.style.color = '#4ade80';
    var bb3 = document.getElementById("blind-badge"); if (bb3) bb3.style.display = blindMode ? "" : "none";
    return;
  }
  if (bindMode.active) {
    el.dataset.mode = 'bind';
    el.textContent = quickBindMode ? '🔮⚡ 快绑模式' : '🔮 绑定模式';
    var bb = document.getElementById("blind-badge"); if (bb) bb.style.display = blindMode ? "" : "none";
  el.style.borderColor = '#a855f7'; el.style.color = '#c084fc';
    return;
  }
  // 槽位模式作为子模式: 主徽章显示父模式, 槽位用小标签显示在右侧
  var dispMode = getDisplayMode();
  el.dataset.mode = dispMode;
  var _nsb = document.getElementById('nav-stream-badge');
  var _navOn = _nsb && _nsb.style.display !== 'none';
  if (_navOn && dispMode === 'action') {
    el.dataset.mode = '3dtree';
    el.textContent = '🧭 3D树模式';
    var bb4 = document.getElementById("blind-badge"); if (bb4) bb4.style.display = blindMode ? "" : "none";
    return;
  }
  el.textContent = dispMode === 'action' ? '🎮 动作模式' :
    dispMode === 'vocab' ? '📖 策略模式' :
    dispMode === 'interact' ? '💬 交互模式' :
    dispMode === 'emacs' ? '⌨️ Emacs 模式' :
    dispMode === 'board' ? '📱 安卓模式' :
    dispMode === 'single' ? '🎯 单键模式' : '⊞ 网格模式';
  // 槽位子模式标签 (更小, 右侧)
  var slotBadge = document.getElementById('slot-sub-badge');
  if (slotBadge) slotBadge.style.display = (currentMode === 'slot') ? '' : 'none';
  if (dispMode === 'vocab' && vocabSwapMode) el.textContent += ' 🔁';
  var bb = document.getElementById("blind-badge"); if (bb) bb.style.display = blindMode ? "" : "none";
  el.style.borderColor = ''; el.style.color = '';
  syncTabToMode();  // 左侧标签跟随模式切换
}

// ---- Vocab operation helpers ----
function getConceptDesc(conceptName, philosopherName) {
  for (const phil of VOCAB_PHILOSOPHERS) {
    if (phil.name === philosopherName) {
      for (const c of phil.concepts) {
        if (c.concept === conceptName) return c.desc || '';
      }
    }
  }
  for (const p of customPhilosophers) {
    if (p.name === philosopherName) {
      for (const c of p.items) {
        if (c.concept === conceptName) return c.desc || '';
      }
    }
  }
  return '';
}

function showVocabCompareModal(a, b) {
  const descA = getConceptDesc(a.concept, a.philosopher);
  const descB = getConceptDesc(b.concept, b.philosopher);
  const modal = document.createElement('div');
  modal.className = 'modal-overlay active';
  modal.innerHTML = '<div class="modal-box" style="min-width:520px;">' +
    '<h2>⬡ 概念对比: ' + escapeHtml(a.concept) + ' vs ' + escapeHtml(b.concept) + '</h2>' +
    '<table style="font-size:12px;color:var(--text-primary);border-collapse:collapse;width:100%;margin-top:10px;">' +
    '<tr>' +
    '<td style="padding:10px;border:1px solid var(--border-dim);width:50%;vertical-align:top;background:rgba(255,136,0,0.05);">' +
    '<b style="color:var(--orange);">' + escapeHtml(a.concept) + '</b>' +
    '<span style="font-size:10px;color:var(--text-secondary);"> [' + escapeHtml(a.philosopher) + ']</span>' +
    '<p style="margin-top:8px;color:var(--text-secondary);line-height:1.6;">' + escapeHtml(descA) + '</p>' +
    '</td>' +
    '<td style="padding:10px;border:1px solid var(--border-dim);width:50%;vertical-align:top;background:rgba(0,212,255,0.05);">' +
    '<b style="color:var(--accent);">' + escapeHtml(b.concept) + '</b>' +
    '<span style="font-size:10px;color:var(--text-secondary);"> [' + escapeHtml(b.philosopher) + ']</span>' +
    '<p style="margin-top:8px;color:var(--text-secondary);line-height:1.6;">' + escapeHtml(descB) + '</p>' +
    '</td>' +
    '</tr>' +
    '</table>' +
    '<div class="modal-actions" style="margin-top:12px;">' +
    '<button class="modal-btn primary" id="vocab-compare-close">关闭</button>' +
    '</div>' +
    '</div>';
  document.body.appendChild(modal);
  modal.addEventListener('click', function(e) {
    if (e.target === modal || e.target.id === 'vocab-compare-close') {
      document.body.removeChild(modal);
    }
  });
}

function showVocabConnectResult(a, b) {
  const promptText = '请分析以下两个哲学概念的联系与异同：\n\n' +
    '1. ' + a.concept + ' (' + a.philosopher + ')\n' +
    '   ' + (getConceptDesc(a.concept, a.philosopher) || '') + '\n\n' +
    '2. ' + b.concept + ' (' + b.philosopher + ')\n' +
    '   ' + (getConceptDesc(b.concept, b.philosopher) || '') + '\n';
  const modal = document.createElement('div');
  modal.className = 'modal-overlay active';
  modal.innerHTML = '<div class="modal-box" style="min-width:500px;">' +
    '<h2>🔗 概念连接: ' + escapeHtml(a.concept) + ' ↔ ' + escapeHtml(b.concept) + '</h2>' +
    '<p style="font-size:11px;color:var(--text-secondary);margin:8px 0;">已生成分析提示，可复制到AI对话中使用：</p>' +
    '<textarea readonly style="width:100%;height:160px;background:var(--bg-tertiary);color:var(--text-primary);border:1px solid var(--border-dim);border-radius:4px;padding:8px;font-family:var(--font-mono);font-size:11px;resize:vertical;">' + escapeHtml(promptText) + '</textarea>' +
    '<div class="modal-actions" style="margin-top:10px;">' +
    '<button class="modal-btn" id="vocab-connect-copy">📋 复制提示</button>' +
    '<button class="modal-btn primary" id="vocab-connect-close">关闭</button>' +
    '</div>' +
    '</div>';
  document.body.appendChild(modal);
  modal.querySelector('#vocab-connect-copy').addEventListener('click', function() {
    navigator.clipboard.writeText(promptText).then(function() {
      showToast('已复制到剪贴板', false);
    }).catch(function() {
      showToast('复制失败', true);
    });
  });
  modal.addEventListener('click', function(e) {
    if (e.target === modal || e.target.id === 'vocab-connect-close') {
      document.body.removeChild(modal);
    }
  });
}

function showVocabAssociateResult(a, b) {
  const promptText = '请从以下两个哲学概念出发，进行自由联想，探索它们之间可能的深层关联：\n\n' +
    '概念A: ' + a.concept + ' (' + a.philosopher + ')\n' +
    '  ' + (getConceptDesc(a.concept, a.philosopher) || '') + '\n\n' +
    '概念B: ' + b.concept + ' (' + b.philosopher + ')\n' +
    '  ' + (getConceptDesc(b.concept, b.philosopher) || '') + '\n\n' +
    '请尝试：\n' +
    '1. 找出两个概念之间可能的共通主题\n' +
    '2. 它们各自处于什么思想脉络中\n' +
    '3. 如果将它们并置，会产生什么新的洞见\n';
  const modal = document.createElement('div');
  modal.className = 'modal-overlay active';
  modal.innerHTML = '<div class="modal-box" style="min-width:500px;">' +
    '<h2>💡 概念联想: ' + escapeHtml(a.concept) + ' × ' + escapeHtml(b.concept) + '</h2>' +
    '<p style="font-size:11px;color:var(--text-secondary);margin:8px 0;">已生成联想提示，可复制到AI对话中使用：</p>' +
    '<textarea readonly style="width:100%;height:180px;background:var(--bg-tertiary);color:var(--text-primary);border:1px solid var(--border-dim);border-radius:4px;padding:8px;font-family:var(--font-mono);font-size:11px;resize:vertical;">' + escapeHtml(promptText) + '</textarea>' +
    '<div class="modal-actions" style="margin-top:10px;">' +
    '<button class="modal-btn" id="vocab-assoc-copy">📋 复制提示</button>' +
    '<button class="modal-btn primary" id="vocab-assoc-close">关闭</button>' +
    '</div>' +
    '</div>';
  document.body.appendChild(modal);
  modal.querySelector('#vocab-assoc-copy').addEventListener('click', function() {
    navigator.clipboard.writeText(promptText).then(function() {
      showToast('已复制到剪贴板', false);
    }).catch(function() {
      showToast('复制失败', true);
    });
  });
  modal.addEventListener('click', function(e) {
    if (e.target === modal || e.target.id === 'vocab-assoc-close') {
      document.body.removeChild(modal);
    }
  });
}

// ================================================================
// ================================================================
// 7. IMPORT / EXPORT
// ================================================================
function exportToJson() {
  const gestures = [];
  // Export action bindings
  for (const [idx, b] of bindings) {
    gestures.push({
      sequence: getSequenceFromIndex(idx),
      action: b.action,
      label: b.label
    });
  }
  // Export vocab bindings
  for (const [idx, b] of vocabBindings) {
    gestures.push({
      sequence: getSequenceFromIndex(idx),
      type: 'vocab',
      concept: b.concept,
      philosopher: b.philosopher,
      label: b.label
    });
  }
  // Export interact bindings (独立槽位; 打印词无 action, 按键映射词带 action)
  for (const [idx, b] of interactBindings) {
    const entry = {
      sequence: getSequenceFromIndex(idx),
      type: 'interact',
      word: b.word,
      category: b.category || '',
      label: b.label
    };
    if (b.action && b.action !== b.word) entry.action = b.action;
    gestures.push(entry);
  }
  // Export emacs bindings (独立槽位)
  for (const [idx, b] of emacsBindings) {
    gestures.push({
      sequence: getSequenceFromIndex(idx),
      type: 'emacs',
      action: b.action,
      label: b.label
    });
  }
  // Export board bindings (独立槽位: 安卓模式→经WiFi送板执行)
  for (const [idx, b] of boardBindings) {
    gestures.push({
      sequence: getSequenceFromIndex(idx),
      type: 'board',
      action: b.action,
      label: b.label
    });
  }
  gestures.sort((a, b) => getIndexFromSequence(a.sequence) - getIndexFromSequence(b.sequence));
  // 3D 块绑定为核心: 若本次构建的 gestures 为空, 保留已加载的 gestures 不被清空
  // (避免新建分类/动作时 saveConfigToServer 把 config.gestures 清空导致树重建为空)
  if (gestures.length === 0 && appConfig && Array.isArray(appConfig.gestures) && appConfig.gestures.length) {
    gestures = appConfig.gestures.map(function(g){ return Object.assign({}, g); });
  }
  const config = {
    name: 'GAN Cube Keymapper',
    gestures: gestures,
    dimensions: {
      U: { row: 1, col: 1, slots: {} }, D: { row: 1, col: 1, slots: {} },
      F: { row: 1, col: 1, slots: {} }, B: { row: 1, col: 1, slots: {} },
      R: { row: 1, col: 1, slots: {} }, L: { row: 1, col: 1, slots: {} }
    }
  };
  // Persist custom tags
  if (customCategories.length > 0) config.customCategories = customCategories;
  if (customPhilosophers.length > 0) config.customPhilosophers = customPhilosophers;
  if (customEmacsCategories.length > 0) config.customEmacsCategories = customEmacsCategories;
  // Preserve config-level fields from loaded config
  if (appConfig) {
    if (appConfig.defaultMac) config.defaultMac = appConfig.defaultMac;
    if (appConfig.gestureChordSize) config.gestureChordSize = appConfig.gestureChordSize;
    if (appConfig.gestureTimeoutMs) config.gestureTimeoutMs = appConfig.gestureTimeoutMs;
    if (appConfig.actionLibrary && Array.isArray(appConfig.actionLibrary)) {
      config.actionLibrary = appConfig.actionLibrary;  // 保留 config 驱动的动作库
    }
    // 保留桥接/板模式关键标志 (否则配置保存会把 relayOnly 丢掉 → 主机误执行板动作)
    if (typeof appConfig.relayOnly === 'boolean') config.relayOnly = appConfig.relayOnly;
    // 保留模式启用配置 (modes: action/vocab/interact/emacs/board)
    if (appConfig.modes && typeof appConfig.modes === 'object') config.modes = appConfig.modes;
    // 保留目标 MAC / 型号映射 (否则配置保存会丢掉, 导致模型识别失效)
    if (appConfig.mac) config.mac = appConfig.mac;
    if (appConfig.defaultMac) config.defaultMac = appConfig.defaultMac;
    if (appConfig.deviceModels && typeof appConfig.deviceModels === 'object') config.deviceModels = appConfig.deviceModels;
    // 保留启动自动进入窗口模式
    if (typeof appConfig.winModeAutoStart === 'boolean') config.winModeAutoStart = appConfig.winModeAutoStart;
    // 保留 3D 递归导航流模式 (否则保存配置会丢 navStreamMode → 退回旧4步和弦, 手势不解析成面/块/视角)
    if (appConfig.navStreamMode !== undefined) config.navStreamMode = !!appConfig.navStreamMode;
    if (typeof appConfig.navPartialMs === 'number') config.navPartialMs = appConfig.navPartialMs;
  }
  return JSON.stringify(config, null, 2);
}

function importGestures(gesturesArray) {
  let imported = 0, skipped = 0;

  for (const g of gesturesArray) {
    const seq = g.sequence;
    if (!seq || seq.length !== 4) { skipped++; continue; }
    if (!seq.every(m => SUPPORTED.has(m))) { skipped++; continue; }
    const idx = getIndexFromSequence(seq);
    if (idx < 0) { skipped++; continue; } // invalid opposite-face pair
    if (g.type === 'vocab') {
      addVocabBinding(idx, g.concept, g.philosopher, g.label || g.concept);
    } else if (g.type === 'emacs') {
      addEmacsBinding(idx, g.action, g.label || g.action);
    } else if (g.type === 'board') {
      addBoardBinding(idx, g.action, g.label || g.action);
    } else if (g.type === 'interact') {
      // 交互词绑定 (打印词无 action / 按键映射词带 action), move semantics
      const word = g.word || g.action || g.concept;
      for (const [j, b] of interactBindings) {
        if (b.word === word && j !== idx) interactBindings.delete(j);
      }
      interactBindings.set(idx, {
        word: word,
        action: (g.action && g.action !== word) ? g.action : null,
        category: g.category || '',
        label: g.label || word
      });
    } else {
      addBinding(idx, g.action, g.label || g.action);
    }
    imported++;
  }
  return { imported, skipped };
}

function showImportModal() {
  document.getElementById('import-textarea').value = '';
  document.getElementById('import-file').value = '';
  document.getElementById('import-msg').textContent = '';
  document.getElementById('modal-import').classList.add('active');
}

function showExportModal() {
  document.getElementById('export-preview').textContent = exportToJson();
  document.getElementById('modal-export').classList.add('active');
}

async function saveConfigToServer(quiet) {
  const json = exportToJson();
  // 防丢保护: 自动保存时若导出条目明显少于已载入数量 (页面内存不完整), 放弃保存以免清掉大量绑定
  try {
    var _arr = (json && json.gestures) || [];
    var _loaded = (typeof appConfig !== 'undefined' && appConfig && Array.isArray(appConfig.gestures)) ? appConfig.gestures.length : 0;
    if (quiet && _loaded > 0 && _arr.length < _loaded * 0.8) {
      console.warn('[SAVE] 自动保存放弃: 导出 ' + _arr.length + ' 条 < 已载入 ' + _loaded + ' 条 (内存快照不完整)');
      showToast('⚠ 自动保存跳过 (快照不完整)', true);
      return;
    }
  } catch(_e){}
  try {
    const resp = await fetch('/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: json
    });
    const result = await resp.json();
    if (result.ok) {
      if (!quiet) showToast('已保存 ' + result.saved + ' 条手势到 config.json', false);
    } else {
      showToast('保存失败: ' + (result.error || '未知错误'), true);
    }
  } catch(e) {
    // Fallback: show modal for manual copy
    showToast('服务器不可用，请手动导出', true);
    showExportModal();
  }
}

// ---- 通用输入框模态 (新建分类/动作用, 不用浏览器 prompt) ----
window.openInputModal = function(opts) {
  opts = opts || {};
  var ov = document.getElementById('modal-input');
  if (!ov) return;
  document.getElementById('input-title').textContent = opts.title || '输入';
  var fieldsEl = document.getElementById('input-fields');
  fieldsEl.innerHTML = '';
  (opts.fields || [{key:'val', label:'值'}]).forEach(function(f, i){
    var wrap = document.createElement('div'); wrap.className = 'inp';
    var lab = document.createElement('label'); lab.textContent = f.label || (f.placeholder || (i+1)+'字段');
    var inp = document.createElement('input');
    inp.type = 'text';
    inp.placeholder = f.placeholder || '';
    inp.id = 'inp-' + f.key;
    inp.value = f.value || '';
    wrap.appendChild(lab); wrap.appendChild(inp);
    fieldsEl.appendChild(wrap);
  });
  ov.classList.add('active');
  var okBtn = document.getElementById('input-ok'), cancelBtn = document.getElementById('input-cancel');
  // 🎯 自动聚焦到第一个输入框 (弹窗弹出后键盘可直接打字)
  //    · 立即一次 + 延迟两次 (overlay 显示/过渡完成前同步 focus 可能失败)
  //    · 焦点守卫: 弹窗开着时若焦点跑到弹窗外 → 拉回输入框 (点在遮罩/页面其它处也算)
  //    · 焦点在弹窗内 (含确定/取消按钮) 时不干预
  var _focusFirst = function () {
    try { var el = fieldsEl.querySelector('input'); if (!el) return; el.focus(); if (el.select) el.select(); } catch (e) {}
  };
  _focusFirst();
  setTimeout(_focusFirst, 60);
  setTimeout(_focusFirst, 220);
  var _focusGuard = function () {
    if (!ov.classList.contains('active')) return;
    var a = document.activeElement;
    if (a && ov.contains(a)) return;         // 焦点已在弹窗内 → 不动
    _focusFirst();
  };
  document.addEventListener('focusin', _focusGuard);
  ov.addEventListener('mousedown', function (e) { if (e.target === ov) setTimeout(_focusFirst, 0); });
  function finish(){ ov.classList.remove('active');
    document.removeEventListener('focusin', _focusGuard);
    okBtn.removeEventListener('click', onOk); cancelBtn.removeEventListener('click', onCancel);
  }
  function onOk(){
    var vals = {};
    (opts.fields || []).forEach(function(f){ var el=document.getElementById('inp-'+f.key); vals[f.key]=el?el.value.trim():''; });
    finish();
    if (opts.onOk) opts.onOk(vals);
  }
  function onCancel(){ finish(); if (opts.onCancel) opts.onCancel(); }
  okBtn.addEventListener('click', onOk);
  cancelBtn.addEventListener('click', onCancel);
};
window.closeInputModal = function(){ var ov=document.getElementById('modal-input'); if (ov) ov.classList.remove('active'); };

// ---- 绑定模式窗口内: 新建分类 / 新建动作 (用网页内模态窗) ----
(function makeBindNewWire(){
  function wire(){
    var catBtn = document.getElementById('bind-new-cat');
    if (catBtn && !catBtn._wired) {
      catBtn._wired = 1;
      catBtn.addEventListener('click', function(){
        window.openInputModal({
          title: '新建分类',
          fields: [{ key:'name', label:'分类名称' }],
          onOk: function(v){
            var name = v.name || ''; if (!name) return;
            if (typeof customCategories==='undefined') customCategories = [];
            if (customCategories.some(function(c){ return c.name === name; })) { showToast('分类已存在: '+name, true); return; }
            customCategories.push({ name: name, items: [] });
            if (bindMode && bindMode.active) { bindMode.selectedCategory = name; bindMode.phase = (typeof BIND_PHASE!=='undefined')?BIND_PHASE.ACTION:1; }
            renderBindOverlay();
            window.closeInputModal();
            try{ if(window.saveConfigToServer) window.saveConfigToServer(); }catch(_e){}
            showToast('已新建分类: '+name, false);
          }
        });
      });
    }
    var actBtn = document.getElementById('bind-new-act');
    if (actBtn && !actBtn._wired) {
      actBtn._wired = 1;
      actBtn.addEventListener('click', function(){
        var curCat = (bindMode && bindMode.selectedCategory) || '';
        window.openInputModal({
          title: '新建动作' + (curCat ? ' (' + curCat + ')' : ''),
          fields: [
            { key:'cat', label:'分类', value: curCat },
            { key:'label', label:'动作标签' },
            { key:'shortcut', label:'快捷键 (如 Ctrl+T)' }
          ],
          onOk: function(v){
            var cat = (v.cat || '').trim(), label = (v.label || '').trim(), shortcut = (v.shortcut || '').trim();
            if (!cat || !label) return;
            if (typeof customCategories==='undefined') customCategories = [];
            var c = customCategories.find(function(x){ return x.name === cat; });
            if (!c) { c = { name: cat, items: [] }; customCategories.push(c); }
            c.items.push({ action: shortcut || label, label: label });
            if (bindMode && bindMode.active) { bindMode.selectedCategory = cat; bindMode.phase=(typeof BIND_PHASE!=='undefined')?BIND_PHASE.ACTION:1; }
            renderBindOverlay();
            window.closeInputModal();
            try{ if(window.saveConfigToServer) window.saveConfigToServer(); }catch(_e){}
            showToast('已新建动作: '+label+' ('+(shortcut||label)+')', false);
          }
        });
      });
    }
  }
  for (var i=0;i<20;i++){ setTimeout(wire, 100*i); }
})();
