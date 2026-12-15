// ================================================================
// lib/binder/commands.js — // 系统命令: 手势→动作执行/模式手势路由/灵魂注入/编排/语音
// 由 scripts/split-binder.py 自动切分 (行为零变化重构)
// ================================================================

function bleIsKeyName(action) {
  var COMBO_RE = /^(Ctrl|Alt|Super|Win|Meta|Shift)(\+(Ctrl|Alt|Super|Win|Meta|Shift))*\+\S+$/i;
  if (COMBO_RE.test(action)) return true;
  var KNOWN_KEYS = ['Space','Return','Escape','Tab','BackSpace','Delete','Insert',
    'Up','Down','Left','Right','Home','End','Page_Up','Page_Down',
    'F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12',
    'Shift_L','Shift_R','Control_L','Control_R','Alt_L','Alt_R','Meta_L','Meta_R','Super_L','Super_R'];
  return KNOWN_KEYS.indexOf(action) >= 0;
}

// Emacs 键位串发送: 走 server executeEmacsKey (不经过 bleSendKey 的 '=' 前缀逻辑)
function bleSendEmacsKey(action) {
  var key = String(action || '').trim().replace(/^=+/, '');
  if (!key) return;
  lastAction = key;
  fetch('/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: key, emacs: true, mode: currentMode, force: true })
  }).then(function(r) { return r.json(); }).then(function(d) {
    bleLog('⌨️ emacs ' + key + ' → ' + (d.ok ? 'ok' : d.action || ''));
  }).catch(function(e) {
    bleLog('Emacs 发送失败: ' + e.message);
  });
}

// 📱 安卓模式发送: POST /move 带 sequence 与 mode=board,
// server 以 relayOnly 不执行, 仅入队 boardMoves → 板上经 WiFi 执行该 Android 动作
function bleSendBoardKey(action, seq) {
  var key = (action || '').trim();
  if (!key) return;
  fetch('/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: key, sequence: seq || [], mode: 'board', force: true })
  }).then(function(r) { return r.json(); }).then(function(d) {
    bleLog('📱 板: ' + key + ' → ' + (d.ok ? 'ok' : 'skip'));
  }).catch(function(e) {
    bleLog('📱 板发送失败: ' + e.message);
  });
}

function bleSendKey(action) {
  var key = action.trim();
  // Grid toggle: Ctrl+Alt+G → POST directly to grid-mouse daemon
  if (/^ctrl\+alt\+g$/i.test(key)) {
    fetch('http://localhost:8767/toggle', { method: 'POST' })
      .then(function(r) { return r.json(); })
      .then(function(d) { bleLog('⊞ 网格 ' + (d.visible ? '开启' : '关闭')); })
      .catch(function(e) { bleLog('网格切换失败: ' + e.message); });
    return;
  }
  // Multi-key chord: !chord:key1,key2,key3 → POST each key in sequence
  if (key.startsWith('!chord:')) {
    var chordKeys = key.slice(7).split(','); // Remove '!chord:'
    bleLog('🎹 和弦: ' + chordKeys.join(' '));
    function sendChord(i) {
      if (i >= chordKeys.length) return;
      fetch('/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: chordKeys[i].trim() })
      }).then(function() {
        setTimeout(function() { sendChord(i + 1); }, 80);
      }).catch(function() {
        setTimeout(function() { sendChord(i + 1); }, 80);
      });
    }
    sendChord(0);
    return;
  }
  // URL open: !openurl:URL → POST /open-url
  if (key.startsWith('!openurl:')) {
    var url = key.slice(9); // remove '!openurl:'
    fetch('/open-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: url })
    }).then(function(r) { return r.json(); }).then(function(d) {
      bleLog('🔗 ' + (url.length > 40 ? url.slice(0, 40) + '…' : url) + ' → ok');
    }).catch(function(e) {
      bleLog('打开网址失败: ' + e.message);
    });
    return;
  }
  // Script execution: !scriptname → POST /exec
  if (key.startsWith('!') && !SYS_COMMANDS.includes(key)) {
    fetch('/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ script: key })
    }).then(function(r) { return r.json(); }).then(function(d) {
      bleLog('📜 ' + key + ' → ' + (d.ok ? 'ok' : d.error || 'err'));
    }).catch(function(e) {
      bleLog('脚本执行失败: ' + e.message);
    });
    return;
  }
  if (!bleIsKeyName(key) && !key.startsWith('=')) key = '=' + key;
  lastAction = key;
  fetch('/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: key, mode: currentMode, force: true })
  }).then(function(r) { return r.json(); }).then(function(d) {
    bleLog('→ ' + action + ' ok');
  }).catch(function(e) {
    bleLog('发送失败: ' + e.message);
  });
}

// ---- Soul Inject: collect vocab concepts + descriptions → clipboard ----
function soulInject() {
  var lines = [];
  for (var idx of vocabBindings.keys()) {
    // Skip mode-shortcut slots (groups 32-35: R→R', R'→R, L→L', L'→L)
    var _entry = GLOBAL_ORDER[idx];
    if (_entry && _entry.g >= 32 && _entry.g <= 35) continue;
    var b = vocabBindings.get(idx);
    var desc = getConceptDesc(b.concept, b.philosopher);
    lines.push("### " + b.concept);
    lines.push("- **哲学家**: " + (b.philosopher || "未知"));
    lines.push("- **描述**: " + (desc || "暂无描述"));
    lines.push("");
  }
  if (lines.length === 0) {
    showToast("策略模式下没有绑定的概念", true);
    bleLog("!soulInject: 无绑定的概念");
    return;
  }
  var result = "<!-- soul-inject -->\n\n" + lines.join("\n");

  // 直接 POST 到服务器追加到 CLAUDE.md
  fetch('/soul-inject', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: result
  }).then(function(r) { return r.json(); }).then(function(d) {
    showToast("已注入 " + d.count + " 个概念到 CLAUDE.md", false);
    bleLog("!soulInject: " + d.count + " concepts injected");
  }).catch(function(e) {
    showToast("注入失败: " + e.message, true);
    bleLog("!soulInject 失败: " + e.message);
  });
}

// ---- Orchestrate: collect strings from orchestration slots → clipboard ----
// ---- Speak TTS (盲人模式语音提示) ----
function speak(text) {
  if (!blindMode) return;
  fetch('/speak', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text })
  }).catch(function(e) { console.warn('[SPEAK]', e.message); });
}
function orchestrateSlots() {
  var parts = [];
  for (var g = 0; g < N_GROUPS; g++) {
    if (!ORCHESTRATE_GROUPS.has(g)) continue;
    for (var s = 0; s < N_SLOTS; s++) {
      var key = g * N_SLOTS + s;
      var globalIdx = GLOBAL_INDEX_LOOKUP.get(key);
      var binding = bindings.get(globalIdx);
      if (binding) {
        var text = (binding.label || binding.action);
        // Keep = on first item, strip from rest
        if (parts.length > 0 && text.charAt(0) === '=') text = text.slice(1);
        parts.push(text);
      }
    }
  }
  if (parts.length === 0) {
    showToast('编排槽位为空，请先绑定内容', true);
    bleLog('!orchestrate: 无内容');
    return;
  }
  var result = parts.join(';');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(result).then(function() {
      showToast('已复制 ' + parts.length + ' 项到剪贴板', false);
      bleLog('!orchestrate: ' + result.slice(0, 60) + '... (' + parts.length + '项)');
    }).catch(function(e) {
      showToast('剪贴板写入失败: ' + e.message, true);
    });
  } else {
    // Fallback: select text in a temporary input
    var ta = document.createElement('textarea');
    ta.value = result;
    ta.style.position = 'fixed'; ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showToast('已复制 ' + parts.length + ' 项', false); } catch(e) { showToast('复制失败', true); }
    document.body.removeChild(ta);
  }
}

// ---- System command handler ----
// 把当前 UI 模式同步给 server (槽位模式下 server 的 /move 只广播不执行按键)
function syncUiMode() {
  fetch('/mode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: currentMode })
  }).catch(function() {});
}

function handleSystemCommand(action) {
  switch (action) {
    case '!toggleVocabMode':
      if (!isModeEnabled('vocab')) { showToast('📖 策略模式未启用 — 请从 📦 模式库启用', true); break; }
      if (currentMode !== 'vocab') {
        currentMode = 'vocab';   // 设定到策略模式, 从交互/动作都能进, 不弹回动作
        updateModeIndicator();
        renderGestureGrid();
        renderCatPills();
        renderActionLibrary();
        refreshVocabFaceSprites();
        setCubeInfo('📖 策略模式');
        showToast('已切换到策略模式', false);
        bleLog('切换模式: vocab');
      } else {
        showToast('已在策略模式', false);  // 重复触发不退出 (退出用 !toggleActionMode/!backToAction)
      }
      syncUiMode();  // 通知 server: 策略模式下手势不执行动作
      break;
    case '!vocabSwap':
      if (vocabSelectedSlots.length < 2) { showToast('请先选中2个槽位', true); return; }
      var a = vocabSelectedSlots[0], b = vocabSelectedSlots[1];
      var ba = vocabBindings.get(a.globalIdx) || null;
      var bb = vocabBindings.get(b.globalIdx) || null;
      // Move/swap: a→b, b→a
      if (bb) { vocabBindings.set(a.globalIdx, bb); } else { vocabBindings.delete(a.globalIdx); }
      if (ba) { vocabBindings.set(b.globalIdx, ba); } else { vocabBindings.delete(b.globalIdx); }
      // Rebuild selection from vocabBindings
      vocabSelectedSlots = [];
      var newA = vocabBindings.get(a.globalIdx);
      if (newA) {
        vocabSelectedSlots.push({
          globalIdx: a.globalIdx, concept: newA.concept,
          philosopher: newA.philosopher, label: newA.label,
          seq: getSequenceFromIndex(a.globalIdx)
        });
      }
      var newB = vocabBindings.get(b.globalIdx);
      if (newB) {
        vocabSelectedSlots.push({
          globalIdx: b.globalIdx, concept: newB.concept,
          philosopher: newB.philosopher, label: newB.label,
          seq: getSequenceFromIndex(b.globalIdx)
        });
      }
      refreshBoundSets();
      refreshSlotDisplay();
      refreshVocabFaceSprites();
      showVocabSelectionOnCube();
      updateVocabInfo();
      var msg = (ba && bb) ? '已交换' : (ba ? '已移动' : '已交换');
      showToast(msg + ': ' + (newA ? newA.concept : '空') + ' ↔ ' + (newB ? newB.concept : '空'), false);
      bleLog(msg);
      break;
    case '!vocabClear':
      clearVocabSelection();
      showVocabSelectionOnCube();
      updateVocabInfo();
      showToast('已清除概念选择', false);
      bleLog('清除词汇选择');
      break;
    case '!vocabCompare':
      if (vocabSelectedSlots.length < 2) { showToast('请先选择2个概念', true); return; }
      showVocabCompareModal(vocabSelectedSlots[0], vocabSelectedSlots[1]);
      break;
    case '!vocabConnect':
      if (vocabSelectedSlots.length < 2) { showToast('请先选择2个概念', true); return; }
      showVocabConnectResult(vocabSelectedSlots[0], vocabSelectedSlots[1]);
      break;
    case '!vocabAssociate':
      if (vocabSelectedSlots.length < 2) { showToast('请先选择2个概念', true); return; }
      showVocabAssociateResult(vocabSelectedSlots[0], vocabSelectedSlots[1]);
      break;
    case '!repeatLast':
      if (!lastAction) { showToast('还没有上一次命令', true); return; }
      bleLog('↻ 重复: ' + lastAction);
      bleSendKey(lastAction);
      break;
    case '!gridRepeat':
      if (!lastGridCode) { showToast('还没有网格点击记录', true); return; }
      fetch('http://localhost:8767/go/' + lastGridCode, { method: 'POST' })
        .then(function(r) { return r.json(); })
        .then(function(d) {
          showToast('重复点击: ' + lastGridCode, false);
          bleLog('⊞ 重复 ' + lastGridCode);
        })
        .catch(function(e) { showToast('重复点击失败: ' + e.message, true); });
      break;
    case '!orchestrate':
      orchestrateSlots();
      break;
    case '!toggleBindMode':
      if (bindMode.active) { exitBindMode(); bleLog('!bindMode 退出'); }
      else { enterBindMode(); bleLog('!bindMode 进入'); }
      break;
    case '!toggleExpandAll':
      var allOpen = true;
      document.querySelectorAll('.gesture-group').forEach(function(g) { if (!g.open) allOpen = false; });
      document.querySelectorAll('.gesture-group').forEach(function(g) { g.open = !allOpen; });
      showToast(allOpen ? '已折叠全部组' : '已展开全部组', false);
      bleLog('!toggleExpandAll ' + (allOpen ? '→ 折叠' : '→ 展开'));
      break;
    case '!toggleSlotMode':
      if (currentMode !== 'slot') {
        prevModeBeforeSlot = currentMode;  // 记住来源模式 (动作/策略/交互)
        currentMode = 'slot';
      } else {
        currentMode = prevModeBeforeSlot || 'action';  // 回到来源模式
      }
      updateModeIndicator();
      renderGestureGrid();
      var slotReturnNames = { action: '🎮 动作模式', vocab: '📖 策略模式', interact: '💬 交互模式', emacs: '⌨️ Emacs 模式', single: '🎯 单键模式' };
      showToast(currentMode === 'slot' ? '🔍 槽位浏览模式' : (slotReturnNames[currentMode] || '🎮 动作模式'), false);
      bleLog('!toggleSlotMode → ' + currentMode);
      syncUiMode();  // 通知 server, 槽位模式下不执行按键
      break;
    case '!toggleQuickBind':
      quickBindMode = !quickBindMode;
      updateModeIndicator();
      var qbBtn = document.getElementById('btn-quick-bind');
      if (qbBtn) {
        qbBtn.style.borderColor = quickBindMode ? 'var(--orange)' : '';
        qbBtn.style.color = quickBindMode ? 'var(--orange)' : '';
      }
      showToast(quickBindMode ? '⚡ 快绑模式: 选完槽位自动绑定' : '🎮 绑定模式: 需确认', false);
      bleLog('!toggleQuickBind → ' + quickBindMode);
      break;
    case '!toggleRecordMode':
      recordMode = !recordMode;
      var recOverlay = document.getElementById('modal-record');
      if (recOverlay) recOverlay.classList.toggle('active', recordMode);
      if (recordMode) {
        // 默认类型跟随当前模式
        var rm = getDisplayMode();
        recordType = (rm === 'interact') ? 'interact' : 'vocab';
        recordTargetSlot = -1;
        document.getElementById('record-slot').textContent = '未选择 (转手势选槽位)';
        document.getElementById('record-text').value = '';
        updateRecordTypeUI();
        showToast('🎤 录入模式: 转手势选槽位', false);
      } else {
        showToast('已退出录入模式', false);
      }
      bleLog('!toggleRecordMode → ' + recordMode);
      break;
    case '!vocabSwapMode':
      // 交换模式仅限策略/交互模式下可用
      if (!vocabSwapMode && currentMode !== 'vocab' && currentMode !== 'interact') {
        showToast('交换模式仅在策略/交互模式可用', true);
        bleLog('!vocabSwapMode 拒绝: 当前模式 ' + currentMode);
        break;
      }
      vocabSwapMode = !vocabSwapMode;
      if (vocabSwapMode) vocabSelectedSlots = [];
      updateModeIndicator();
      showToast(vocabSwapMode ? '🔁 交换模式: 转A → 转B 自动交换' : '已退出交换模式', false);
      bleLog('!vocabSwapMode → ' + vocabSwapMode);
      break;
    case "!toggleSingleMode":
      currentMode = (currentMode === "single") ? "action" : "single";
      lastSingleMove = null;
      bleMoveBuffer = [];     // 清除残留缓冲012      if (bleChordTimer) { clearTimeout(bleChordTimer); bleChordTimer = null; }
      updateModeIndicator();
      showToast(currentMode === "single" ? "🎯 单键模式 — 重复上次动作" : "🎮 动作模式", false);
      if (currentMode === "single" && !lastActionKey) showToast("尚未执行过动作，单键模式无效", true);
      bleLog("!toggleSingleMode → " + currentMode);
      break;
    case '!soulInject':
      soulInject();
      break;
    case '!toggleInteractMode':
      if (!isModeEnabled('interact')) { showToast('💬 交互模式未启用 — 请从 📦 模式库启用', true); break; }
      if (currentMode !== 'interact') {
        currentMode = 'interact';   // 设定到交互模式, 从策略/动作都能进, 不弹回动作
        updateModeIndicator();       // 会同步左侧标签到交互
        var searchInput2 = document.getElementById('action-search');
        if (searchInput2) {
          searchInput2.value = '';
          currentSearch = '';
          searchInput2.placeholder = '🔍 搜索交互词…';
        }
        renderGestureGrid();
        renderCatPills();
        renderActionLibrary();
        showToast("💬 交互模式 — 选择交互词", false);
        bleLog("!toggleInteractMode → interact");
        speak("交互模式");
      } else {
        showToast('已在交互模式', false);  // 重复触发不退出 (退出用 !toggleActionMode/!backToAction)
      }
      syncUiMode();  // 通知 server: 交互模式下手势不执行动作
      break;
    case '!toggleEmacsMode':
      if (!isModeEnabled('emacs')) { showToast('⌨️ Emacs 模式未启用 — 请从 📦 模式库启用', true); break; }
      if (currentMode !== 'emacs') {
        currentMode = 'emacs';   // 设定到 Emacs 模式, 从任意模式都能进
        updateModeIndicator();   // 会同步左侧标签到 Emacs
        var searchEmacs = document.getElementById('action-search');
        if (searchEmacs) { searchEmacs.value = ''; currentSearch = ''; searchEmacs.placeholder = '🔍 搜索 Emacs 快捷键…'; }
        renderGestureGrid();
        renderCatPills();
        renderActionLibrary();
        setCubeInfo('⌨️ Emacs 模式');
        showToast('已切换到 Emacs 模式', false);
        bleLog('切换模式: emacs');
        speak('Emacs 模式');
      } else {
        showToast('已在 Emacs 模式', false);  // 重复触发不退出 (退出用 !toggleActionMode/!backToAction)
      }
      syncUiMode();  // 通知 server: Emacs 模式下手势键位串执行
      break;
    case '!toggleBoardMode':
      if (!isModeEnabled('board')) { showToast('📱 安卓模式未启用 — 请从 📦 模式库启用', true); break; }
      if (currentMode !== 'board') {
        currentMode = 'board';   // 设定到 安卓模式, 从任意模式都能进
        updateModeIndicator();   // 会同步左侧标签到 安卓
        var searchBr = document.getElementById('action-search');
        if (searchBr) { searchBr.value = ''; currentSearch = ''; searchBr.placeholder = '🔍 搜索安卓动作…'; }
        renderGestureGrid();
        renderCatPills();
        renderActionLibrary();
        // 切到「📱 安卓」标签的配置界面
        var brTab = document.querySelector('.lib-tab[data-tab="board"]');
        if (brTab) { currentTab = 'board'; document.querySelectorAll('.lib-tab').forEach(function(t){ t.classList.toggle('active', t.dataset.tab === 'board'); }); }
        if (typeof window.__showBoardPanel === 'function') { window.__showBoardPanel(); }
        setCubeInfo('📱 安卓模式');
        showToast('已切换到 安卓模式 (手势→板执行)', false);
        bleLog('切换模式: board');
        speak('安卓模式');
      } else {
        showToast('已在安卓模式', false);  // 重复触发不退出 (退出用 !toggleActionMode/!backToAction)
      }
      syncUiMode();  // 通知 server: 安卓模式手势经 WiFi 送板执行
      break;
    case '!toggleBlindMode':
      blindMode = !blindMode;
      updateModeIndicator();
      if (blindMode) {
        showToast("🔊 盲人模式已开启", false);
        bleLog("!toggleBlindMode → ON");
        speak("盲人模式已开启");
      } else {
        showToast("盲人模式已关闭", false);
        bleLog("!toggleBlindMode → OFF");
        window.speechSynthesis.cancel();
      }
      break;
    case '!speakState':
      if (!blindMode) { showToast("请先开启盲人模式", true); break; }
      var modeNames = { action: "动作模式", vocab: "策略模式", emacs: "Emacs 模式", slot: "训练模式", single: "单键模式" };
      var modeName = modeNames[currentMode] || currentMode;
      var lastAct = lastActionLabel || lastActionKey || "无";
      var msg = modeName + "，" + lastAct;
      speak(msg);
      bleLog("!speakState → " + msg);
    case '!readPage':
      if (!blindMode) { showToast("请先开启盲人模式", true); break; }
      var pageTitle = document.title || "未知页面";
      var bindCount = document.getElementById("binding-count");
      var counts = bindCount ? bindCount.textContent : "";
      var modeName = { action: "动作模式", vocab: "策略模式", emacs: "Emacs 模式", slot: "训练模式", single: "单键模式" }[currentMode] || currentMode;
      var parts = [pageTitle.replace(" — ", "，"), modeName, counts];
      speak(parts.join("，"));
      bleLog("!readPage → " + parts.join("、"));
      break;
      break;
    case '!toggleActionMode':
      currentMode = 'action';
      lastSingleMove = null;
      currentTab = 'action';
      document.querySelectorAll('.lib-tab').forEach(function(t) {
        t.classList.toggle('active', t.dataset.tab === currentTab);
      });
      updateModeIndicator();
      renderGestureGrid();   // 网格随模式重渲染
      renderCatPills();
      renderActionLibrary();
      showToast('🎮 动作模式', false);
      bleLog('!toggleActionMode → action');
      syncUiMode();  // 通知 server 回动作模式
      break;
    case '!backToAction':
      currentMode = 'action';
      lastSingleMove = null;
      updateModeIndicator();
      renderGestureGrid();   // 网格随模式重渲染
      showToast('🎮 已返回动作模式', false);
      bleLog('!backToAction → action');
      syncUiMode();  // 通知 server 回动作模式
      break;
    case '!saveConfig':
      saveConfigToServer().then(function() {
        showToast('配置已保存', false);
        bleLog('!saveConfig ok');
      }).catch(function(e) {
        showToast('保存失败: ' + e.message, true);
        bleLog('!saveConfig 失败: ' + e.message);
      });
      break;
    case '!disconnect-cube':
      // 断开后台服务: 断开魔方 + 停止 gan-binder-backend
      bleLog('!disconnect-cube → 断开后台服务');
      showToast('🔌 断开后台服务…', false);
      fetch('/exec', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ script: 'disconnect-cube' })
      }).then(function(r){ return r.json(); }).then(function(d){
        showToast(d.ok ? '✅ 魔方已断开' : ('⚠ ' + (d.error || '断开失败')), !d.ok);
      }).catch(function(e){ showToast('⚠ 断开失败: ' + e.message, true); });
      break;
    case '!reconnect-cube':
      // 连接/重启后台服务: 启动 gan-binder-backend (断开后一键重连)
      bleLog('!reconnect-cube → 启动后台服务');
      showToast('🔁 启动后台服务…', false);
      fetch('/exec', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ script: 'reconnect-cube' })
      }).then(function(r){ return r.json(); }).then(function(d){
        showToast(d.ok ? '✅ 后台服务已启动' : ('⚠ ' + (d.error || '启动失败')), !d.ok);
      }).catch(function(e){ showToast('⚠ 启动失败: ' + e.message, true); });
      break;
    case '!toggleWinMode':
      // 🧊 3D 魔方窗口管理器: 进入/退出窗口模式 (显示窗口标签映射)
      if (winModeActiveGetter && winModeActiveGetter()) { gotoWinMode(false); showToast('已退出窗口模式', false); }
      else { gotoWinMode(true); }
      break;
    default:
      // Unknown !commands → route to script execution
      bleSendKey(action);
  }
}

// ---- Vocab mode: 4-step gesture selects 2 concepts ----
function handleVocabModeGesture(seq) {
  const m0 = seq[0], m1 = seq[1], m2 = seq[2], m3 = seq[3];

  // Standard 4-step mapping → one slot
  const idx = getIndexFromSequence(seq);
  if (idx < 0) {
    bleLog('无效词汇手势: ' + seq.join(''));
    return;
  }

  const concept = vocabBindings.get(idx);

  // 📂 路径: open file path directly instead of selecting
  if (concept && concept.philosopher === '📂 路径') {
    var fullPath = '~/gan-cube-keymapper/' + concept.concept;
    bleLog('📂 路径: ' + fullPath);
    fetch('/open-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'file://' + fullPath })
    }).then(function(r) { return r.json(); }).then(function(d) {
      bleLog('📂 已打开: ' + concept.concept);
    }).catch(function(e) {
      bleLog('📂 打开失败: ' + e.message);
    });
    return;
  }

  // Toggle: 再转同一槽位 → 取消选中
  var existingIdx = vocabSelectedSlots.findIndex(function(s) { return s.globalIdx === idx; });
  if (existingIdx >= 0) {
    vocabSelectedSlots.splice(existingIdx, 1);
    showVocabSelectionOnCube();
    updateVocabInfo();
    bleLog('词汇选择: 取消 ' + (concept ? concept.concept : '▢空槽'));
    if (cubeRenderer) {
      clearGestureHighlight();
      showGestureHighlight(m0, m1, bleGetBlockSlot(seq));
    }
    return;
  }

  // 交换模式: 已有1个选中, 第2个自动交换 (2 手势完成)
  if (vocabSwapMode && vocabSelectedSlots.length === 1) {
    var first = vocabSelectedSlots[0];
    var selA = first.globalIdx, selB = idx;
    var ba = vocabBindings.get(selA) || null;
    var bb = vocabBindings.get(selB) || null;
    if (bb) vocabBindings.set(selA, bb); else vocabBindings.delete(selA);
    if (ba) vocabBindings.set(selB, ba); else vocabBindings.delete(selB);
    vocabSelectedSlots = [];
    vocabSwapMode = false;
    refreshBoundSets();
    refreshSlotDisplay();
    refreshVocabFaceSprites();
    showVocabSelectionOnCube();
    updateVocabInfo();
    updateModeIndicator();
    showToast('🔁 已交换: ' + (ba ? ba.concept : '▢空') + ' ↔ ' + (bb ? bb.concept : '▢空'), false);
    bleLog('!vocabSwapMode 自动交换完成');
    return;
  }

  // If already have 2 selected, clear oldest first (FIFO)
  if (vocabSelectedSlots.length >= 2) {
    vocabSelectedSlots.shift();
  }

  // Allow selecting empty slots (for move/swap operations)
  vocabSelectedSlots.push({
    globalIdx: idx,
    concept: concept ? concept.concept : '',
    philosopher: concept ? concept.philosopher : '',
    label: concept ? concept.label : '',
    seq: seq,
    empty: !concept
  });

  showVocabSelectionOnCube();
  updateVocabInfo();
  var selNames = vocabSelectedSlots.map(function(s) { return s.empty ? '▢空槽' : s.concept; });
  bleLog('词汇选择 [' + vocabSelectedSlots.length + '/2]: ' + selNames.join(' + '));

  // Show gesture highlight on cube
  if (cubeRenderer) {
    clearGestureHighlight();
    showGestureHighlight(m0, m1, bleGetBlockSlot(seq));
  }
}

// ---- Interact mode: 4-step gesture selects an interaction word ----
function handleInteractModeGesture(seq) {
  const m0 = seq[0], m1 = seq[1], m2 = seq[2], m3 = seq[3];
  const idx = getIndexFromSequence(seq);
  if (idx < 0) {
    bleLog('无效交互手势: ' + seq.join(''));
    return;
  }
  const binding = interactBindings.get(idx);
  if (binding) {
    if (binding.action && binding.action !== binding.word) {
      // Key mapping: execute directly
      bleLog('💬 按键: ' + binding.action + ' (' + binding.label + ')');
      if (blindMode) speak(binding.label || binding.action);
      bleSendKey(binding.action);
    } else {
      // Interaction word: type into system (via xdotool)
      bleLog('💬 打印: ' + binding.word + ' (' + binding.category + ')');
      if (blindMode) speak(binding.word);
      bleSendKey('=' + binding.word);
    }
  } else {
    bleLog('💬 空槽位: ' + idx);
  }
  // Show gesture highlight on cube
  if (cubeRenderer) {
    clearGestureHighlight();
    showGestureHighlight(m0, m1, bleGetBlockSlot(seq));
  }
}

// ---- Grid mode: 3 gestures → grid coordinate → execute ----
function handleGridModeGesture(seq) {
  const m0 = seq[0], m1 = seq[1], m2 = seq[2], m3 = seq[3];
  const idx = getIndexFromSequence(seq);
  if (idx < 0) { bleLog('无效网格手势: ' + seq.join('')); return; }

  // Group index for validation
  const g = groupIdx(m0, m1);
  if (g < 0) { bleLog('网格手势无效组: ' + seq.join('')); return; }

  const entry = GLOBAL_ORDER[idx];
  const step = gridSelection.length; // 0=zone, 1=slot, 2=quadrant
  const blockPos = (entry ? entry.s : 0) + 1; // 1-9

  if (step === 0 || step === 1) {
    // First/second gesture: zone/slot coordinate
    // Face mapping: cube face (m1's base) → grid row letter (standard 6 faces)
    var faceBase = m1.replace("'", '').toLowerCase();
    // Validate: only standard 6 faces are valid grid rows
    if ('uflrbd'.indexOf(faceBase) < 0) {
      bleLog('网格手势面无效: ' + faceBase); return;
    }
    // R/L validation: system only allows R→R', R'→R, L→L', L'→L
    // If getIndexFromSequence passed, the pair is already valid
    // Block position → grid column 1-6
    var gridCol = Math.min(blockPos, 6);
    var label = step === 0 ? '区域' : '位置';
    gridSelection.push({ type: step === 0 ? 'zone' : 'slot', row: faceBase, col: gridCol });
    bleLog('网格' + label + ' ' + (step+1) + '/3: ' + faceBase + gridCol);
  } else {
    // Third gesture: quadrant (fixed U→U group, first 4 slots)
    var quadG = groupIdx('U', 'U');
    if (g !== quadG) {
      bleLog('第三组必须用 U→U 组'); return;
    }
    if (blockPos > 4) {
      bleLog('第三组只用前4槽(1-4)'); return;
    }
    var quad = blockPos; // slot 0→1, 1→2, 2→3, 3→4

    // Build 5-char grid code and execute
    var z = gridSelection[0], s = gridSelection[1];
    var code = z.row + z.col + s.row + s.col + quad;
    bleLog('网格坐标: ' + code + ' (区域' + z.row + z.col + ' 位置' + s.row + s.col + ' 象限' + quad + ')');
    lastGridCode = code;

    // POST to grid-mouse daemon
    fetch('http://localhost:8767/go/' + code, { method: 'POST' })
      .then(function(r) { return r.json(); })
      .then(function(d) {
        bleLog('⊞ 网格 ' + code + (d.clicked ? ' → 点击' : ' → ' + (d.copied ? '复制' : 'ok')));
      })
      .catch(function(e) {
        bleLog('网格执行失败: ' + e.message + ' (需启动 grid-mouse.py)');
      });

    gridSelection = []; // reset for next sequence
    return;
  }

  // Show gesture highlight
  if (cubeRenderer) {
    clearGestureHighlight();
    showGestureHighlight(m0, m1, bleGetBlockSlot(seq));
  }
}
