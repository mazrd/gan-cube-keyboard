// ================================================================
// lib/binder/ble.js — // BLE: Web Bluetooth 连接/Gen2-4 解析/keepalive/自动重连/本地 BlueZ 轮询 + BLE 状态
// 由 scripts/split-binder.py 自动切分 (行为零变化重构)
// ================================================================

// ---- BLE Cube Connection State (使用 CubeProtocol) ----
const BLE_GEN2_SERVICE = CubeProtocol.BLE_GEN2_SERVICE;
const BLE_GEN2_CMD_CHAR = CubeProtocol.BLE_GEN2_CMD_CHAR;
const BLE_GEN2_STATE_CHAR = CubeProtocol.BLE_GEN2_STATE_CHAR;
const BLE_GEN3_SERVICE = CubeProtocol.BLE_GEN3_SERVICE;
const BLE_GEN3_CMD_CHAR = CubeProtocol.BLE_GEN3_CMD_CHAR;
const BLE_GEN3_STATE_CHAR = CubeProtocol.BLE_GEN3_STATE_CHAR;
const BLE_GEN4_SERVICE = CubeProtocol.BLE_GEN4_SERVICE;
const BLE_GEN4_CMD_CHAR = CubeProtocol.BLE_GEN4_CMD_CHAR;
const BLE_GEN4_STATE_CHAR = CubeProtocol.BLE_GEN4_STATE_CHAR;
const BLE_ENCRYPTION_KEY = CubeProtocol.BLE_ENCRYPTION_KEY;
const BLE_ENCRYPTION_IV = CubeProtocol.BLE_ENCRYPTION_IV;
const BLE_FACES = CubeProtocol.BLE_FACES;
const BLE_CHORD_SIZE = 4;
const BLE_CHORD_TIMEOUT_MS = 800;
const BLE_RECENT_MAX = 20;
const BLE_MAC_STORAGE_KEY = 'gani3_mac_v2';

let bleDevice = null;
let bleServer = null;
let bleCmdChar = null;
let bleStateChar = null;
let bleEncrypter = null;
let bleCubeType = 'gen2';
let bleLastSerial = -1;
let bleLastMoveSerial = -1;
let bleLastCubeTimestamp = 0;
let bleConnected = false;
let bleKeepaliveTimer = null;
let bleManualDisconnect = false;
let bleReconnectAttempts = 0;
const BLE_MAX_RECONNECT = 3;
let bleMoveBuffer = [];
let bleChordTimer = null;
let bleRecentMoves = [];
// 递归 CUBE 导航流模式 (浏览器 Web Bluetooth 直连): 每个原子动作实时 POST /nav-move
let bleNavStreamMode = false;
var bleGetBitWord = CubeProtocol.getBitWord;
var bleBytesToBitString = CubeProtocol.bytesToBitString;
var bleSum = CubeProtocol.sum;

// ---- Kociemba facelet maps (使用 CubeProtocol) ----
var bleToKociembaFacelets = CubeProtocol.toKociembaFacelets;

// ---- AES-128-CBC Encrypter (使用 CubeProtocol) ----
// 注册浏览器 AES 实现
CubeProtocol.setAesImpl({
  createCbcDecrypt: function(key, iv) {
    return function(data) {
      var cipher = new aesjs.ModeOfOperation.cbc(key, iv);
      return cipher.decrypt(data);
    };
  }
});
var BleGanCubeEncrypter = CubeProtocol.BleGanCubeEncrypter;

// ---- BLE 魔方型号识别 (GAN12 UI 适配) ----
// GAN12 与 GAN356i/Mini ui 同用 Gen2 协议 (官方 gan-web-bluetooth 库)
// → 魔方型号不能只看 gen2/gen3/gen4, 还需按设备名/硬件名映射到友好显示名
const BLE_MODEL_ALIASES = [
  // 新到旧顺序匹配, 更长更精确的型号优先
  { re: /GAN12\s*ui\s*M/i,      label: 'GAN12 ui Maglev' },
  { re: /GAN12\s*ui/i,            label: 'GAN12 ui' },
  { re: /GAN12/i,                  label: 'GAN12' },
  { re: /GAN[^ ]* i ?[45]/i,       label: 'GAN i4/i5' },
  { re: /GAN[^ ]* i ?3/i,          label: 'GAN i3' },
  { re: /GAN356/i,                 label: 'GAN356 i' },
  { re: /GAN Mini ui/i,            label: 'GAN Mini ui' },
  { re: /GAN/i,                    label: 'GAN Cube' },
  { re: /AiCube/i,                 label: 'GAN AiCube' },
  { re: /^MG/i,                    label: 'Monster Go 3Ai' },
];

// 从硬件名 (0xFC) 或 BLE 设备名识别友好型号; 识别不到返回 ""
function bleModelLabel(name) {
  if (!name) return '';
  for (var i = 0; i < BLE_MODEL_ALIASES.length; i++) {
    if (BLE_MODEL_ALIASES[i].re.test(name)) return BLE_MODEL_ALIASES[i].label;
  }
  return '';
}

// 按 MAC 查找 config.json deviceModels 显式型号 (GAN12 等广播通用 GANi3XXX,
// 需按 MAC 识别): 匹配大小写/冒号分隔的任意形式
function bleModelFromMac(mac) {
  if (!mac || !appConfig || !appConfig.deviceModels) return '';
  var norm = String(mac).toLowerCase().replace(/[-_.\s]/g, ':').replace(/:+/g, ':');
  for (var k in appConfig.deviceModels) {
    var kk = String(k).toLowerCase().replace(/[-_.\s]/g, ':').replace(/:+/g, ':');
    if (kk === norm) return appConfig.deviceModels[k];
  }
  return '';
}

// 组合魔方显示名: 型号 (若识别) + 代数; 例如 "GAN12 ui (gen2)"
// nameSource 可为硬件名 (0xFC, 更精确) 或 BLE 设备名; mac 可选, 优先查 deviceModels
function bleCubeDisplayName(cubeType, nameSource, mac) {
  var model = bleModelFromMac(mac) || bleModelLabel(nameSource || (bleDevice && bleDevice.name));
  if (model) return model + ' (' + cubeType + ')';
  return cubeType;
}

// ---- BLE UI helpers ----
function bleSetStatus(text, connected) {
  bleConnected = connected;
  var line = document.getElementById('ble-status-line');
  if (line) {
    line.textContent = text;
    line.style.borderLeftColor = connected ? 'var(--green)' : 'var(--red)';
  }
  var btnConn = document.getElementById('ble-connect-btn');
  var btnDisc = document.getElementById('ble-disconnect-btn');
  if (btnConn) btnConn.disabled = connected;
  if (btnDisc) btnDisc.disabled = !connected;
  // Update toolbar button
  var tbtn = document.getElementById('btn-ble');
  if (tbtn) {
    tbtn.textContent = connected ? '🟢 已连接' : '🔗 连接魔方';
    tbtn.style.color = connected ? 'var(--green)' : 'var(--orange)';
    tbtn.style.borderColor = connected ? 'var(--green)' : 'var(--orange)';
  }
}

function bleLog(msg) {
  if (typeof msg === 'string' && msg.indexOf('[DEBUG]') === 0) return; // suppress debug noise
  console.log('[BLE] ' + msg);
}

function bleAddRecentMove(move) {
  bleRecentMoves.push(move);
  if (bleRecentMoves.length > BLE_RECENT_MAX) bleRecentMoves.shift();
  var el = document.getElementById('ble-moves');
  if (el) el.textContent = bleRecentMoves.join(' ');
}

/** 递归 CUBE 导航流: 单个原子动作 → POST /nav-move */
function bleSendNavMove(move) {
  fetch('/nav-move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ move: move })
  }).then(function(r){ return r.json(); }).then(function(d){
    if (d && d.nav) {
      var loc = document.getElementById('nav-crumb');
      if (loc) loc.textContent = d.nav.crumb || '';
    }
    if (d && d.event === 'execute') {
      bleLog('🧭 ' + d.nav.crumb + ' ▶ ' + (d.action || ''));
    } else if (d && d.event === 'face') {
      bleLog('🧭 面->' + d.nav.face);
    } else if (d && d.event === 'block') {
      bleLog('🧭 块' + d.nav.selected + ' ' + ((d.nav.selectedSlot || {}).label || ''));
    } else if (d && d.event === 'view' && typeof d.view === 'number') {
      bleLog('🧭 R\'R → 视角' + (d.view + 1));
      if (window.switch3DView) window.switch3DView(d.view);
    } else if (d && d.event === 'bind') {
      bleLog('🧭 R\'R 7 → 绑定模式 @ ' + d.face + ':' + (d.selected || d.block));
      if (window.cubeBindAt) window.cubeBindAt(d.face, d.selected || d.block);
    } else if (d && d.event === 'bindtext') {
      bleLog('🧭 R R\' 8 → 文本绑定 @ ' + d.face + ':' + (d.selected || d.block));
      if (window.openBlockTextBind) window.openBlockTextBind(d.face, d.selected || d.block);
    }
  }).catch(function(e){ bleLog('🧭 nav × ' + e.message); });
}

// ── 自动共存路由判定: 前两动是否属于 3D 导航流独占地的手势前缀 ──
// 选面手势 (两个相同动作: U U/D D/F F/B B/U'U'/D'D') + R R'(命令) + R' R(切视角) 只归 3D。
var BLE_NAV_FACESELECT = { 'U U':1,'D D':1,'F F':1,'B B':1,"U' U'":1,"D' D'":1 };
var BLE_NAV_SPECIAL = { "R R'":1, "R' R":1 };
function bleNavPrefix(seqMoves) {
  if (seqMoves.length < 2) return false;
  var tok = seqMoves[0] + ' ' + seqMoves[1];
  return BLE_NAV_FACESELECT[tok] === 1 || BLE_NAV_SPECIAL[tok] === 1;
}
// 复位 3D 导航状态机 (槽位和弦后, 避免残留选中态)
function bleResetNav() {
  fetch('/nav-reset', { method:'POST', headers:{'Content-Type':'application/json'}, body:'{}' }).catch(function(e){});
}

function bleOnMoveReceived(move) {
  if (FACE_MOVES.indexOf(move) < 0) return;

  // ── 绑定模式: 手势统一交给浏览器路由, 走导航流广播 → cube3d 4步缓冲 → handleBindModeGesture ──
  if (bindMode.active) {
    bleSendNavMove(move);
    bleMoveBuffer = [];
    if (bleChordTimer) { clearTimeout(bleChordTimer); bleChordTimer = null; }
    return;
  }

  // ── 槽位模式 (bleNavStreamMode=false): 纯 4 步和弦, 所有手势当槽位手势 → /move ──
  // (与 gan-ble 的 nav_stream 一致, 由「3D导航/槽位」按钮切换)
  if (!bleNavStreamMode) {
    // Broadcast move via WebSocket (for overlay)
    if (cubeWs && cubeWs.readyState === WebSocket.OPEN) {
      cubeWs.send(JSON.stringify({ type: 'cube-move', face: move.charAt(0), prime: move.includes("'") }));
    }
    bleMoveBuffer.push(move);
    if (bleChordTimer) { clearTimeout(bleChordTimer); bleChordTimer = null; }
    var sz0 = currentMode === 'single' ? 1 : BLE_CHORD_SIZE;
    var t0 = currentMode === 'single' ? 0 : BLE_CHORD_TIMEOUT_MS;
    if (bleMoveBuffer.length >= sz0) bleTriggerChord();
    else bleChordTimer = setTimeout(function(){ if (bleMoveBuffer.length > 0) bleTriggerChord(); }, t0);
    return;
  }

  // ── 3D 导航模式 (bleNavStreamMode=true): 自动共存 ──
  // 每个原子动作实时喂给 3D 导航流; 同时缓冲 4 步和弦, 由 bleTriggerChord 按首两动分流。
  bleSendNavMove(move);

  // Broadcast move via WebSocket (for overlay)
  if (cubeWs && cubeWs.readyState === WebSocket.OPEN) {
    cubeWs.send(JSON.stringify({ type: 'cube-move', face: move.charAt(0), prime: move.includes("'") }));
  }

  // Single-key mode: R/R' are escape keys, not actions
  if (currentMode === 'single') {
    if (move === 'R' || move === "R'") {
      if (lastSingleMove && ((lastSingleMove === 'R' && move === "R'") || (lastSingleMove === "R'" && move === 'R'))) {
        currentMode = 'action';
        updateModeIndicator();
        bleLog("RR' → 退出单键模式");
        lastSingleMove = null;
        return;
      }
      lastSingleMove = move;
      return;
    }
    lastSingleMove = null;
  }
  bleMoveBuffer.push(move);
  if (bleChordTimer) { clearTimeout(bleChordTimer); bleChordTimer = null; }

  // Single mode: trigger immediately on first non-R move
  var chordSize = currentMode === 'single' ? 1 : BLE_CHORD_SIZE;
  var chordTimeout = currentMode === 'single' ? 0 : BLE_CHORD_TIMEOUT_MS;

  if (bleMoveBuffer.length >= chordSize) {
    bleTriggerChord();
  } else {
    bleChordTimer = setTimeout(function() {
      if (bleMoveBuffer.length > 0) bleTriggerChord();
    }, chordTimeout);
  }
}

function bleTriggerChord() {
  if (bleMoveBuffer.length === 0) return;
  var chord = bleMoveBuffer.join('');
  var rawSeq = bleMoveBuffer.slice();
  bleMoveBuffer = [];

  // ── 3D 导航模式 (bleNavStreamMode=true) 自动共存: 选面/R前缀 → 归 3D 导航流 ──
  // 槽位模式 (bleNavStreamMode=false) 时不跳过, 所有 4 步和弦都触发槽位。
  if (bleNavStreamMode && bleNavPrefix(rawSeq)) {
    return;
  }
  // 槽位和弦: 复位 3D 导航状态机, 避免残留选中态污染后续 3D 导航
  // bleResetNav(); // (去掉: 避免槽位和弦后自动回仓库顶)
  if (bleChordTimer) { clearTimeout(bleChordTimer); bleChordTimer = null; }

  var seq = chord.match(/[A-Z][']?/g) || [];

  // Show on 3D cube if available (不再打印手势提示)
  if (seq.length >= 2 && cubeRenderer) {
    showGestureHighlight(seq[0], seq[1], seq.length >= 4 ? bleGetBlockSlot(seq) : 1);
  }

  // Look up in binder's binding Maps
  var action = null, label = '', emacsAction = false;
  if (seq.length === 4) {
    // 窗口模式: 转动选择/激活窗口
    if (winModeActiveGetter && winModeActiveGetter() && typeof onWinGesture === 'function') {
      onWinGesture(seq);
      return;
    }
    // Slot mode: only reveal slot, no action execution
    // !toggleSlotMode is the only system command allowed to exit slot mode
    if (currentMode === 'slot') {
      var si = getIndexFromSequence(seq);
      if (si >= 0) {
        var sb = bindings.get(si);
        if (sb && (sb.action === '!toggleSlotMode' || sb.action === '!toggleSingleMode')) {
          handleSystemCommand(sb.action);
          return;
        }
        // 选中槽位 → 记为绑定目标 (供绑定模式免选槽位)
        bindTargetSlotPinned = si;
        bindTargetSeqPinned = seq;
        revealGestureSlot(si);
      }
      return;
    }
    var idx = getIndexFromSequence(seq);
    if (idx >= 0) {
      // System commands: always checked first, regardless of mode
      var actBinding = bindings.get(idx);
      if (actBinding && actBinding.action && SYS_COMMANDS.includes(actBinding.action)) {
        // Broadcast gesture via WebSocket
        if (cubeWs && cubeWs.readyState === WebSocket.OPEN) {
          var gIdx = groupIdx(seq[0], seq[1]);
          if (gIdx >= 0) {
            var bmap = BLOCK_FACE_IDX_BY_GROUP[gIdx];
            var k = seq[2] + ',' + seq[3];
            if (k in bmap) {
              cubeWs.send(JSON.stringify({
                type: 'gesture', src: seq[0], cur: seq[1],
                blockSlot: bmap[k] + 1, action: actBinding.action, label: actBinding.label
              }));
            }
          }
        }
        handleSystemCommand(actBinding.action);
        return;
      }

      // Mode-shortcut groups (32-35: R→R', R'→R, L→L', L'→L): work in any mode
      var _modeGroup = groupIdx(seq[0], seq[1]);
      if (_modeGroup >= 32 && _modeGroup <= 35 && actBinding) {
        action = actBinding.action;
        label = actBinding.label || '';
      } else if (currentMode === 'action') {
        // Action mode: normal single-slot dispatch
        if (actBinding) {
          action = actBinding.action;
          label = actBinding.label || '';
        }
      } else if (currentMode === 'emacs') {
        // Emacs 模式: 独立槽位, 执行 Emacs 键位串
        var emacsBinding = emacsBindings.get(idx);
        if (emacsBinding) {
          action = emacsBinding.action;
          label = emacsBinding.label || '';
          emacsAction = true;
        }
      } else if (currentMode === 'board') {
        // 📱 安卓模式: 独立槽位, 绑定的是 Android 动作 (经 WiFi 送板执行)
        var brdBinding = boardBindings.get(idx);
        if (brdBinding) {
          action = brdBinding.action;
          label = brdBinding.label || '';
        }
      } else if (currentMode === 'interact') {
        // Interact mode: 4-step gesture selects an interaction word
        handleInteractModeGesture(seq);
        return;
      } else if (currentMode === 'vocab') {
        // Vocab mode: 4-step gesture selects 2 concept slots
        handleVocabModeGesture(seq);
        // Broadcast gesture via WebSocket (for overlay cube preview)
        if (cubeWs && cubeWs.readyState === WebSocket.OPEN) {
          var gIdx2 = groupIdx(seq[0], seq[1]);
          if (gIdx2 >= 0) {
            var bmap2 = BLOCK_FACE_IDX_BY_GROUP[gIdx2];
            var k2 = seq[2] + ',' + seq[3];
            if (k2 in bmap2) {
              cubeWs.send(JSON.stringify({
                type: 'gesture', src: seq[0], cur: seq[1],
                blockSlot: bmap2[k2] + 1, action: 'vocab:' + (vocabSelectedSlots.map(s => s.concept).join('+')), label: '词汇选择'
              }));
            }
          }
        }
        return;
      } else if (currentMode === 'grid') {
        // Grid mode: check if this slot is the Ctrl+Alt+G toggle
        var gridBinding = actBinding || null;
        if (gridBinding && /^ctrl\+alt\+g$/i.test(gridBinding.action)) {
          // Toggle gesture: send key to toggle grid overlay OFF
          action = gridBinding.action;
          label = gridBinding.label || '';
        } else {
          // Grid coordinate gesture
          handleGridModeGesture(seq);
          return;
        }
      }
    }
  }

  // Broadcast gesture via WebSocket
  if (cubeWs && cubeWs.readyState === WebSocket.OPEN && seq.length === 4) {
    var gIdx = groupIdx(seq[0], seq[1]);
    if (gIdx >= 0) {
      var map = BLOCK_FACE_IDX_BY_GROUP[gIdx];
      var k = seq[2] + ',' + seq[3];
      if (k in map) {
        cubeWs.send(JSON.stringify({
          type: 'gesture', src: seq[0], cur: seq[1],
          blockSlot: map[k] + 1, action: action || '', label: label
        }));
      }
    }
  }

  // Single-key mode: repeat last action for short sequences
  if (!action && seq.length < 4 && currentMode === 'single' && lastActionKey) {
    action = lastActionKey;
    label = '(重复) ' + (lastActionLabel || '');
  }

  if (!action) {
    bleLog('无映射: ' + chord);
    return;
  }
  if (blindMode) speak(label || action || "动作");
  bleLog(chord + ' → ' + action);
  // Store last action for single-key repeat mode
  if (action && !action.startsWith('!')) {
    lastActionKey = action;
    lastActionLabel = label || action;
  }
  if (emacsAction) bleSendEmacsKey(action);
  else if (currentMode === 'board') bleSendBoardKey(action, seq);
  else bleSendKey(action);
}

function bleGetBlockSlot(seq) { return GestureEngine.getBlockSlot(seq); }

// ---- BLE keepalive ----
function bleStopKeepalive() {
  if (bleKeepaliveTimer) { clearInterval(bleKeepaliveTimer); bleKeepaliveTimer = null; }
}

function bleStartKeepalive() {
  bleStopKeepalive();
  if (!bleServer || !bleStateChar) return;
  // Read state characteristic every 10s to keep BLE link alive
  // Note: readValue may fail if characteristic only supports notifications;
  // the BLE traffic itself (even failed reads) prevents idle disconnection.
  bleKeepaliveTimer = setInterval(function() {
    if (!bleServer || !bleStateChar) return;
    bleStateChar.readValue().catch(function(){});
  }, 10000);
}

// ---- GATT disconnect handler ----
function bleOnGattDisconnected(event) {
  bleStopKeepalive();
  bleMoveBuffer = []; if (bleChordTimer) { clearTimeout(bleChordTimer); bleChordTimer = null; }
  if (bleManualDisconnect) { bleManualDisconnect = false; return; }
  if (bleReconnectAttempts >= BLE_MAX_RECONNECT) {
    bleReconnectAttempts = 0;
    bleSetStatus('已断开 (重连失败)', false);
    return;
  }
  bleReconnectAttempts++;
  bleLog('重连 ' + bleReconnectAttempts + '/' + BLE_MAX_RECONNECT + '...');
  setTimeout(async function() {
    if (!bleDevice) return;
    try {
      bleServer = await bleDevice.gatt.connect();
      // Re-discover GAN service and characteristics (stale after disconnect)
      var services = await bleServer.getPrimaryServices();
      var svcUUID = null, cmdUUID = null, stateUUID = null;
      for (var i = 0; i < services.length; i++) {
        var uuid = services[i].uuid.toLowerCase();
        if (uuid === BLE_GEN2_SERVICE) {
          svcUUID = BLE_GEN2_SERVICE; cmdUUID = BLE_GEN2_CMD_CHAR; stateUUID = BLE_GEN2_STATE_CHAR; break;
        } else if (uuid === BLE_GEN3_SERVICE) {
          svcUUID = BLE_GEN3_SERVICE; cmdUUID = BLE_GEN3_CMD_CHAR; stateUUID = BLE_GEN3_STATE_CHAR; break;
        } else if (uuid === BLE_GEN4_SERVICE) {
          svcUUID = BLE_GEN4_SERVICE; cmdUUID = BLE_GEN4_CMD_CHAR; stateUUID = BLE_GEN4_STATE_CHAR; break;
        }
      }
      if (!svcUUID) throw new Error('重连后未找到 GAN 服务');
      var service = await bleServer.getPrimaryService(svcUUID);
      bleCmdChar = await service.getCharacteristic(cmdUUID);
      bleStateChar = await service.getCharacteristic(stateUUID);
      bleStateChar.addEventListener('characteristicvaluechanged', bleOnStateUpdate);
      await bleStateChar.startNotifications();
      bleReconnectAttempts = 0;
      // 重连 scope 无 mac 变量, 用持久化的 MAC 反查 deviceModels
      var hwm = '';
      try { var ls = localStorage.getItem(BLE_MAC_STORAGE_KEY); if (ls) hwm = ls; } catch(e) {}
      bleSetStatus('🟢 ' + bleCubeDisplayName(bleCubeType, bleDevice.name, hwm) + ' 已连接', true);
      bleStartKeepalive();
      bleLog('重连成功');
    } catch(e) {
      bleSetStatus('重连失败', false);
      bleLog('重连失败: ' + (e.message || e));
    }
  }, bleReconnectAttempts * 1000);
}

// ---- BLE state update handler ----
function bleOnStateUpdate(evt) {
  var value = evt.target.value;
  var raw = new Uint8Array(value.buffer);
  if (raw.length < 16) return;

  var decrypted;
  try { decrypted = bleEncrypter.decrypt(raw); } catch(e) { return; }

  var ev = CubeProtocol.getEventType(decrypted);
  var bits = ev.bits;
  var eventType = ev.eventType;

  if (eventType === 0x01) {
    // GYRO (Gen2) — disabled, use manual view switching instead
    // bleHandleGyro(bits);
  } else if (eventType === 0x02) {
    // MOVE (Gen2/Gen3)
    if (bleCubeType === 'gen3') bleHandleMoveGen3(decrypted, bits);
    else bleHandleMoveGen2(decrypted, bits);
  } else if (eventType === 0x04) {
    // FACELETS (silent — just update state for reference)
  } else if (eventType === 0x05) {
    bleHandleHardware(decrypted, bits);
  } else if (eventType === 0x09) {
    bleHandleBattery(decrypted, bits);
  } else if (eventType === 0x06 && bleCubeType === 'gen3') {
    bleHandleMoveHistoryGen3(decrypted, bits);
  }
}

// ---- Gen2 move parser ----
function bleHandleMoveGen2(decrypted, bits) {
  var parsed = CubeProtocol.parseMoveEvent(bits, 'gen2', decrypted, bleLastMoveSerial);
  if (parsed.newSerial !== undefined) bleLastMoveSerial = parsed.newSerial;
  for (var i = 0; i < parsed.moves.length; i++) {
    bleAddRecentMove(parsed.moves[i]);
    bleOnMoveReceived(parsed.moves[i]);
  }
}

// ---- Gen2 GYRO handler: update 3D cube orientation ----
function bleHandleGyro(bits) {
  if (!cubeGroup) return;
  gyroActive = true;
  if (gyroTimer) clearTimeout(gyroTimer);
  gyroTimer = setTimeout(function() { gyroActive = false; }, 3000);
  var g = CubeProtocol.parseGyroEvent(bits);
  // GAN gyro: +X=R, +Y=B, +Z=U → Cube model: +X=R, +Y=U, +Z=F
  // Conjugate by 90° X rotation: q_cube = (gx, -gz, gy, gw)
  var q = new THREE.Quaternion(g.x, -g.z, g.y, g.w).normalize();
  if (!cubeGroup.quaternion._target) {
    cubeGroup.quaternion.copy(q);
    cubeGroup.quaternion._target = q.clone();
  } else {
    cubeGroup.quaternion._target.copy(q);
  }
}

// ---- Gen3 move parser ----
function bleHandleMoveGen3(decrypted, bits) {
  var g3 = CubeProtocol.parseMoveGen3(bits);
  if (g3.serial > 0) bleLastMoveSerial = g3.serial;
  if (g3.cubeTimestamp > 0) bleLastCubeTimestamp = g3.cubeTimestamp;
  for (var i = 0; i < g3.moves.length; i++) {
    bleAddRecentMove(g3.moves[i]);
    bleOnMoveReceived(g3.moves[i]);
  }
}

// ---- Gen3 move history ----
function bleHandleMoveHistoryGen3(decrypted, bits) {
  var hist = CubeProtocol.parseMoveHistoryGen3(bits);
  for (var i = 0; i < hist.length; i++) {
    bleOnMoveReceived(hist[i]);
  }
}

// ---- Battery handler ----
function bleHandleBattery(decrypted, bits) {
  var level = CubeProtocol.parseBattery(decrypted, bits, bleCubeType);
  var el = document.getElementById('ble-battery');
  if (el) el.innerHTML = '<b>电池:</b> ' + level + '%';
}

// ---- Hardware handler ----
function bleHandleHardware(decrypted, bits) {
  var hw = CubeProtocol.parseHardware(decrypted, bits, bleCubeType);
  // 型号优先级: config deviceModels(按MAC) > 硬件名(0xFC) > 设备名
  var configModel = '';
  try { var ls = localStorage.getItem(BLE_MAC_STORAGE_KEY); if (ls) configModel = bleModelFromMac(ls); } catch(e) {}
  var model = configModel || bleModelLabel(hw.name);
  var el = document.getElementById('ble-hardware');
  if (el) {
    var title = model ? '<b>型号:</b> ' + model + '&nbsp;|&nbsp;' : '';
    el.innerHTML = title + '<b>硬件:</b> ' + hw.name + ' v' + hw.hw + ' SW' + hw.sw;
  }
}

// ---- BLE Auto-Connect (via getDevices API) ----
async function bleAutoConnect(device) {
  bleLog('自动连接: ' + (device.name || '魔方'));
  try {
    bleDevice = device;
    bleServer = await bleDevice.gatt.connect();
  } catch(e) {
    bleLog('自动连接失败: ' + (e.message || e));
    return;
  }
  // Read MAC from Device Information Service
  var gattMac = null;
  try {
    var disService = await bleServer.getPrimaryService('0000180a-0000-1000-8000-00805f9b34fb');
    try {
      var serialChar = await disService.getCharacteristic('2a25');
      var serialValue = await serialChar.readValue();
      if (serialValue && serialValue.byteLength >= 6) {
        var bytes = new Uint8Array(serialValue.buffer);
        var possibleMac = Array.from(bytes.slice(0,6)).map(function(b){return b.toString(16).padStart(2,'0');}).join(':');
        if (possibleMac !== '00:00:00:00:00:00' && possibleMac !== 'ff:ff:ff:ff:ff:ff') gattMac = possibleMac;
      }
    } catch(e) {}
  } catch(e) {}
  // Detect generation
  var services = await bleServer.getPrimaryServices();
  var svcUUID = null, cmdUUID = null, stateUUID = null;
  for (var i = 0; i < services.length; i++) {
    var uuid = services[i].uuid.toLowerCase();
    if (uuid === BLE_GEN2_SERVICE) { svcUUID = BLE_GEN2_SERVICE; cmdUUID = BLE_GEN2_CMD_CHAR; stateUUID = BLE_GEN2_STATE_CHAR; bleCubeType = 'gen2'; break; }
    else if (uuid === BLE_GEN3_SERVICE) { svcUUID = BLE_GEN3_SERVICE; cmdUUID = BLE_GEN3_CMD_CHAR; stateUUID = BLE_GEN3_STATE_CHAR; bleCubeType = 'gen3'; break; }
    else if (uuid === BLE_GEN4_SERVICE) { svcUUID = BLE_GEN4_SERVICE; cmdUUID = BLE_GEN4_CMD_CHAR; stateUUID = BLE_GEN4_STATE_CHAR; bleCubeType = 'gen4'; break; }
  }
  if (!svcUUID) { bleLog('自动连接失败: 未找到GAN服务'); return; }
  var service = await bleServer.getPrimaryService(svcUUID);
  bleCmdChar = await service.getCharacteristic(cmdUUID);
  bleStateChar = await service.getCharacteristic(stateUUID);
  // Determine MAC
  var mac = '';
  if (gattMac && _validMac(gattMac)) { mac = gattMac; }
  else {
    try { var lsMac = localStorage.getItem(BLE_MAC_STORAGE_KEY); if (_validMac(lsMac)) mac = lsMac.toLowerCase(); } catch(e) {}
    if (!mac) mac = (appConfig && (appConfig.defaultMac || appConfig.mac)) || '';
  }
  try { localStorage.setItem(BLE_MAC_STORAGE_KEY, mac); } catch(e) {}
  try { localStorage.setItem(BLE_MAC_STORAGE_KEY + '_name', bleDevice.name || ''); } catch(e) {}
  var macBytes = CubeProtocol.macToBytes(mac);
  bleEncrypter = new BleGanCubeEncrypter(BLE_ENCRYPTION_KEY, BLE_ENCRYPTION_IV, new Uint8Array(macBytes));
  bleStateChar.addEventListener('characteristicvaluechanged', bleOnStateUpdate);
  await bleStateChar.startNotifications();
  bleDevice.addEventListener('gattserverdisconnected', bleOnGattDisconnected);
  bleMoveBuffer = []; if (bleChordTimer) { clearTimeout(bleChordTimer); bleChordTimer = null; }
  bleLastSerial = -1; bleLastMoveSerial = -1;
  bleSetStatus('🟢 ' + bleCubeDisplayName(bleCubeType, bleDevice.name, mac) + ' 已连接', true);
  bleStartKeepalive();
  bleLog('自动连接成功: ' + (bleDevice.name || 'GAN Cube') + ' (' + bleCubeDisplayName(bleCubeType, bleDevice.name, mac) + ')');
}

// ---- BLE Connect ----
async function bleConnect() {
  // Qt WebEngine 的 Web Bluetooth 实现不稳定, requestDevice() 会导致段错误
  if (navigator.userAgent.indexOf('QtWebEngine') >= 0) {
    bleSetStatus('⚠ Qt 版不支持浏览器蓝牙 — 请用 run-ble.sh 守护进程连接魔方', false);
    bleLog('QtWebEngine 不支持 requestDevice(), 请改用: bash run-ble.sh');
    showToast('Qt 版请用 bash run-ble.sh 连接魔方', true);
    return;
  }
  if (!navigator.bluetooth) {
    bleSetStatus('浏览器不支持蓝牙 — 请用 Chrome/Edge', false);
    return;
  }
  try {
    var avail = await navigator.bluetooth.getAvailability();
    if (!avail) {
      bleLog('getAvailability=false — Linux需开启 chrome://flags/#enable-experimental-web-platform-features');
      // Don't block: on Linux getAvailability may return false even when BLE works
    }
  } catch(_) {}

  var gattMac = null;

  try {
    var requestOptions = {
      filters: [{ namePrefix: "GAN" }, { namePrefix: "AiCube" }],
      optionalServices: [BLE_GEN2_SERVICE, BLE_GEN3_SERVICE, BLE_GEN4_SERVICE, '0000180a-0000-1000-8000-00805f9b34fb']
    };
    bleDevice = await navigator.bluetooth.requestDevice(requestOptions);
    bleServer = await bleDevice.gatt.connect();

    // Try to read MAC from Device Information Service
    try {
      var disService = await bleServer.getPrimaryService('0000180a-0000-1000-8000-00805f9b34fb');
      try {
        var serialChar = await disService.getCharacteristic('2a25');
        var serialValue = await serialChar.readValue();
        if (serialValue && serialValue.byteLength >= 6) {
          var bytes = new Uint8Array(serialValue.buffer);
          var possibleMac = Array.from(bytes.slice(0,6)).map(function(b){return b.toString(16).padStart(2,'0');}).join(':');
          if (possibleMac !== '00:00:00:00:00:00' && possibleMac !== 'ff:ff:ff:ff:ff:ff') gattMac = possibleMac;
        }
      } catch(e) {}
    } catch(e) {}

    // Detect cube generation
    var services = await bleServer.getPrimaryServices();
    var svcUUID = null, cmdUUID = null, stateUUID = null;

    for (var i = 0; i < services.length; i++) {
      var uuid = services[i].uuid.toLowerCase();
      if (uuid === BLE_GEN2_SERVICE) {
        svcUUID = BLE_GEN2_SERVICE; cmdUUID = BLE_GEN2_CMD_CHAR; stateUUID = BLE_GEN2_STATE_CHAR;
        bleCubeType = 'gen2'; break;
      } else if (uuid === BLE_GEN3_SERVICE) {
        svcUUID = BLE_GEN3_SERVICE; cmdUUID = BLE_GEN3_CMD_CHAR; stateUUID = BLE_GEN3_STATE_CHAR;
        bleCubeType = 'gen3'; break;
      } else if (uuid === BLE_GEN4_SERVICE) {
        svcUUID = BLE_GEN4_SERVICE; cmdUUID = BLE_GEN4_CMD_CHAR; stateUUID = BLE_GEN4_STATE_CHAR;
        bleCubeType = 'gen4'; break;
      }
    }

    if (!svcUUID) throw new Error('未找到 GAN 魔方服务');

    var service = await bleServer.getPrimaryService(svcUUID);
    bleCmdChar = await service.getCharacteristic(cmdUUID);
    bleStateChar = await service.getCharacteristic(stateUUID);

    // Helper: validate MAC (使用 CubeProtocol)
    function _validMac(m) { return CubeProtocol.isValidMac(m); }

    // Determine MAC: manual input > device.id > GATT > device name > config > fallback
    var macInput = document.getElementById('ble-mac');
    var manualMac = macInput && macInput.value.trim();
    var mac = null;

    if (_validMac(manualMac)) {
      mac = manualMac.toLowerCase();
    } else if (_validMac(bleDevice.id)) {
      mac = bleDevice.id.toLowerCase();
    } else if (_validMac(gattMac)) {
      mac = gattMac;
    } else if (bleDevice.name && bleDevice.name.length >= 12) {
      var hexPart = bleDevice.name.slice(-12);
      if (/^[A-Fa-f0-9]{12}$/i.test(hexPart)) {
        var m = [hexPart.substr(10,2),hexPart.substr(8,2),hexPart.substr(6,2),
                 hexPart.substr(4,2),hexPart.substr(2,2),hexPart.substr(0,2)].join(':').toLowerCase();
        if (_validMac(m)) mac = m;
      }
    }
    if (!mac) {
      // Fallback: config.json defaultMac > localStorage > hardcoded default
      if (_validMac(appConfig && appConfig.defaultMac)) {
        mac = appConfig.defaultMac.toLowerCase();
      } else {
        try { var lsMac = localStorage.getItem(BLE_MAC_STORAGE_KEY); if (_validMac(lsMac)) mac = lsMac.toLowerCase(); } catch(e) {}
      }
      if (!mac) { mac = (appConfig && (appConfig.defaultMac || appConfig.mac)) || ''; }
      bleLog('WARN: 使用默认MAC: ' + mac);
    }

    // Save MAC
    if (macInput) { macInput.value = mac; }
    try { localStorage.setItem(BLE_MAC_STORAGE_KEY, mac); } catch(e) {}

    // Initialize encrypter (使用 CubeProtocol)
    var macBytes = CubeProtocol.macToBytes(mac);
    bleEncrypter = new BleGanCubeEncrypter(BLE_ENCRYPTION_KEY, BLE_ENCRYPTION_IV, new Uint8Array(macBytes));

    // Subscribe to state notifications
    bleStateChar.addEventListener('characteristicvaluechanged', bleOnStateUpdate);
    await bleStateChar.startNotifications();

    // Listen for disconnection
    bleDevice.addEventListener('gattserverdisconnected', bleOnGattDisconnected);

    bleLastSerial = -1;
    bleLastMoveSerial = -1;
    bleSetStatus('🟢 ' + bleCubeDisplayName(bleCubeType, bleDevice.name, mac) + ' 已连接', true);
    bleStartKeepalive();
    bleLog('连接成功: ' + (bleDevice.name || 'GAN Cube') + ' (' + bleCubeDisplayName(bleCubeType, bleDevice.name, mac) + ')');
    // Save for auto-reconnect
    try { localStorage.setItem(BLE_MAC_STORAGE_KEY + '_name', bleDevice.name || ''); } catch(e) {}

  } catch(e) {
    var msg = '连接失败';
    if (e.name === 'NotFoundError' || (e.message && e.message.indexOf('no device')>=0)) {
      msg = '未发现魔方 — 确认已开机且在范围内';
    } else if (e.name === 'SecurityError') {
      msg = '需 localhost/HTTPS 访问 (当前用 http://localhost:8765)';
    } else if (e.name === 'NetworkError' || (e.message && e.message.indexOf('GATT')>=0)) {
      msg = '蓝牙连接中断 — 请重试 (Linux需开 chrome://flags 实验性标志)';
    } else if (e.message) {
      msg = e.message.substring(0, 60);
    }
    bleSetStatus(msg, false);
    bleLog('连接失败: ' + (e.message || e));
  }
}

function bleDisconnect() {
  bleManualDisconnect = true;
  bleStopKeepalive();
  // Clear gesture state to prevent stale chords on reconnect
  if (bleChordTimer) { clearTimeout(bleChordTimer); bleChordTimer = null; }
  bleMoveBuffer = [];
  bleRecentMoves = [];
  if (bleDevice && bleDevice.gatt.connected) bleDevice.gatt.disconnect();
  bleSetStatus('已断开', false);
  bleLastSerial = -1;
  bleLastMoveSerial = -1;
  bleCubeType = 'gen2';
  bleLog('已断开');
}

// ---- BLE modal open ----
function bleOpenModal() {
  var macInput = document.getElementById('ble-mac');
  if (macInput && !macInput.value) {
    // Priority: config.json defaultMac(mac) > localStorage > hardcoded (确保默认是当前魔方 GAN12)
    var valid = function(m){ return (typeof CubeProtocol!=='undefined') && CubeProtocol.isValidMac(m); };
    var pref = '';
    if (appConfig && (appConfig.defaultMac || appConfig.mac)) pref = (appConfig.defaultMac || appConfig.mac).toLowerCase();
    if (!valid(pref)) {
      try { var saved = localStorage.getItem(BLE_MAC_STORAGE_KEY); if (saved && valid(saved.toLowerCase())) pref = saved.toLowerCase(); } catch(e) {}
    }
    if (!valid(pref)) pref = (appConfig && (appConfig.defaultMac || appConfig.mac)) || '';
    macInput.value = pref;
    try { localStorage.setItem(BLE_MAC_STORAGE_KEY, pref); } catch(e) {}
  }
  document.getElementById('modal-ble').classList.add('active');
}

// ---- 本地 BlueZ 监听 (gan-ble.py) — 不依赖浏览器 Web Bluetooth ----
function bleLocalStart() {
  var btn = document.getElementById('ble-local-btn');
  var st = document.getElementById('ble-local-status');
  var line = document.getElementById('ble-status-line');
  var mac = (document.getElementById('ble-mac').value || (appConfig && (appConfig.defaultMac || appConfig.mac)) || '').trim();
  btn.disabled = true;
  if (st) st.textContent = '启动中...';
  if (line) { line.textContent = '📡 正在启动本地监听...'; line.style.borderLeftColor = 'var(--orange)'; }
  fetch('/ble-start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mac: mac })
  }).then(function(r){ return r.json(); }).then(function(d){
    if (d.error) { throw new Error(d.error); }
    if (st) st.textContent = d.ganbleRunning ? '✅ 运行中' : '启动中...';
    if (line) {
      line.textContent = d.ganbleRunning ? '📡 本地监听运行中，等待魔方...' : '📡 已请求启动...';
      line.style.borderLeftColor = 'var(--green)';
    }
    showToast('本地监听已启动', false);
    setTimeout(function(){ bleLocalPoll(); }, 1500);
  }).catch(function(e){
    if (st) st.textContent = '⚠ 失败';
    if (line) { line.textContent = '⚠ 启动失败: ' + e.message; line.style.borderLeftColor = 'var(--red)'; }
    showToast('本地监听启动失败: ' + e.message, true);
  }).then(function(){ btn.disabled = false; });
}

function bleLocalPoll() {
  fetch('/ble-status')
    .then(function(r){ return r.json(); })
    .then(function(d){
      var line = document.getElementById('ble-status-line');
      var tbtn = document.getElementById('btn-ble');
      if (!line) return;
      if (d.cubeConnected) {
        var disp = d.cubeModel || d.cubeName;
        line.textContent = '🟢 魔方已连接' + (disp ? ' (' + disp + ')' : '');
        line.style.borderLeftColor = 'var(--green)';
        if (tbtn) {
          tbtn.textContent = '🟢 已连接';
          tbtn.style.color = 'var(--green)';
          tbtn.style.borderColor = 'var(--green)';
        }
        return; // 停止轮询
      }
      line.textContent = '📡 监听中，等待魔方转动唤醒...';
      line.style.borderLeftColor = 'var(--orange)';
      setTimeout(bleLocalPoll, 3000);
    }).catch(function(){});
}

// 页面加载时检查本地 gan-ble 是否已连魔方 → 按钮显示绿色 + 状态栏显示型号
// 全局访问器: 供 UI / server 广播同步导航流模式
function setBleNavStream(on) { bleNavStreamMode = !!on; return bleNavStreamMode; }
function getBleNavStream() { return bleNavStreamMode; }

function bleInitStatus() {
  fetch('/ble-status')
    .then(function(r){ return r.json(); })
    .then(function(d){
      var tbtn = document.getElementById('btn-ble');
      var line = document.getElementById('ble-status-line');
      if (tbtn && d.cubeConnected) {
        tbtn.textContent = '🟢 已连接';
        tbtn.style.color = 'var(--green)';
        tbtn.style.borderColor = 'var(--green)';
      }
      // 状态栏显示型号 (优先 cubeModel, 如 GAN12 ui)
      if (line && d.cubeConnected) {
        var disp = d.cubeModel || d.cubeName;
        line.textContent = '🟢 魔方已连接' + (disp ? ' (' + disp + ')' : '');
        line.style.borderLeftColor = 'var(--green)';
      } else if (line && d.ganbleRunning) {
        line.textContent = '📡 本地监听运行中，等待魔方...';
        line.style.borderLeftColor = 'var(--orange)';
      }
    }).catch(function(){});
}
