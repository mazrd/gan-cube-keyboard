/**
 * cube-protocol.js — GAN Cube BLE 协议层
 * =========================================
 * 纯数据 + 纯函数: AES 解密、协议包解析、魔方代数分析
 * 双模式: CommonJS (Node.js) + 浏览器全局 (window.CubeProtocol)
 *
 * 依赖注入: AES-CBC 实现由平台注册
 *   Node.js: CubeProtocol.setAesImpl({ createCbcDecrypt: fn })
 *   浏览器:  CubeProtocol.setAesImpl({ createCbcDecrypt: fn })
 */

(function (factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    window.CubeProtocol = factory();
  }
})(function () {
  'use strict';

  // ================================================================
  // 1. 协议常量
  // ================================================================

  var BLE_GEN2_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dc4179';
  var BLE_GEN2_CMD_CHAR = '28be4a4a-cd67-11e9-a32f-2a2ae2dbcce4';
  var BLE_GEN2_STATE_CHAR = '28be4cb6-cd67-11e9-a32f-2a2ae2dbcce4';

  var BLE_GEN3_SERVICE = '8653000a-43e6-47b7-9cb0-5fc21d4ae340';
  var BLE_GEN3_CMD_CHAR = '8653000c-43e6-47b7-9cb0-5fc21d4ae340';
  var BLE_GEN3_STATE_CHAR = '8653000b-43e6-47b7-9cb0-5fc21d4ae340';

  var BLE_GEN4_SERVICE = '00000010-0000-fff7-fff6-fff5fff4fff0';
  var BLE_GEN4_CMD_CHAR = '0000fff5-0000-1000-8000-00805f9b34fb';
  var BLE_GEN4_STATE_CHAR = '0000fff6-0000-1000-8000-00805f9b34fb';

  var BLE_GEN_SERVICES = {};
  BLE_GEN_SERVICES[BLE_GEN2_SERVICE] = { gen: 'gen2', cmd: BLE_GEN2_CMD_CHAR, state: BLE_GEN2_STATE_CHAR };
  BLE_GEN_SERVICES[BLE_GEN3_SERVICE] = { gen: 'gen3', cmd: BLE_GEN3_CMD_CHAR, state: BLE_GEN3_STATE_CHAR };
  BLE_GEN_SERVICES[BLE_GEN4_SERVICE] = { gen: 'gen4', cmd: BLE_GEN4_CMD_CHAR, state: BLE_GEN4_STATE_CHAR };

  var BLE_ENCRYPTION_KEY = new Uint8Array([
    0x01, 0x02, 0x42, 0x28, 0x31, 0x91, 0x16, 0x07,
    0x20, 0x05, 0x18, 0x54, 0x42, 0x11, 0x12, 0x53
  ]);
  var BLE_ENCRYPTION_IV = new Uint8Array([
    0x11, 0x03, 0x32, 0x28, 0x21, 0x01, 0x76, 0x27,
    0x20, 0x95, 0x78, 0x14, 0x32, 0x12, 0x02, 0x43
  ]);

  var BLE_FACES = 'URFDLB';

  var _aesCrypto = null;

  // ================================================================
  // 2. 位/字节工具函数
  // ================================================================

  function getBitWord(bits, startBit, bitLength, littleEndian) {
    var slice = bits.slice(startBit, startBit + bitLength);
    if (bitLength <= 8) return parseInt(slice, 2);
    var byteCount = bitLength / 8;
    var bytes = [];
    for (var i = 0; i < byteCount; i++) {
      var byteBits = littleEndian
        ? slice.slice(8 * (byteCount - 1 - i), 8 * (byteCount - 1 - i) + 8)
        : slice.slice(8 * i, 8 * i + 8);
      bytes.push(parseInt(byteBits, 2));
    }
    var buf = new Uint8Array(bytes);
    var dv = new DataView(buf.buffer);
    if (bitLength === 16) return dv.getUint16(0, !!littleEndian);
    if (bitLength === 32) return dv.getUint32(0, !!littleEndian);
    return parseInt(slice, 2);
  }

  function bytesToBitString(bytes) {
    var result = '';
    for (var i = 0; i < bytes.length; i++) {
      result += (bytes[i] + 0x100).toString(2).slice(1);
    }
    return result;
  }

  function sum(arr) {
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += arr[i];
    return s;
  }

  function macToBytes(mac) {
    var parts = mac.split(':');
    var bytes = new Uint8Array(6);
    for (var i = 0; i < 6; i++) bytes[5 - i] = parseInt(parts[i], 16);
    return bytes;
  }

  function isValidMac(m) {
    if (!m) return false;
    m = m.toLowerCase();
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(m)) return false;
    if (m === '00:00:00:00:00:00' || m === 'ff:ff:ff:ff:ff:ff') return false;
    return true;
  }

  // ================================================================
  // 3. AES 加密器
  // ================================================================

  function setAesImpl(impl) {
    _aesCrypto = impl;
  }

  function BleGanCubeEncrypter(baseKey, baseIv, salt) {
    if (baseKey.length !== 16) throw new Error('Key must be 16 bytes');
    if (baseIv.length !== 16) throw new Error('IV must be 16 bytes');
    if (salt.length !== 6) throw new Error('Salt must be 6 bytes');
    var key = new Uint8Array(baseKey);
    var iv = new Uint8Array(baseIv);
    for (var i = 0; i < 6; i++) {
      key[i] = (baseKey[i] + salt[i]) % 0xFF;
      iv[i] = (baseIv[i] + salt[i]) % 0xFF;
    }
    this.decrypt = function (data) {
      if (!_aesCrypto) throw new Error('AES implementation not set — call setAesImpl()');
      if (data.length < 16) throw new Error('Data must be at least 16 bytes');
      var raw = (data instanceof Uint8Array) ? data : new Uint8Array(data.buffer || data);
      var cbc1 = _aesCrypto.createCbcDecrypt(key, iv);
      var cbc2 = _aesCrypto.createCbcDecrypt(key, iv);
      if (raw.length > 16) {
        var endChunk = cbc1(raw.subarray(raw.length - 16));
        raw.set(endChunk, raw.length - 16);
      }
      var startChunk = cbc2(raw.subarray(0, 16));
      raw.set(startChunk, 0);
      return raw;
    };
  }

  // ================================================================
  // 4. Kociemba 面块映射
  // ================================================================

  var BLE_CORNER_FACELET_MAP = [
    [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
    [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]
  ];
  var BLE_EDGE_FACELET_MAP = [
    [5, 10], [7, 19], [3, 37], [1, 46],
    [32, 16], [28, 25], [30, 43], [34, 52],
    [23, 12], [21, 41], [50, 39], [48, 14]
  ];

  function toKociembaFacelets(cp, co, ep, eo) {
    var faces = 'URFDLB';
    var facelets = [];
    for (var i = 0; i < 54; i++) facelets[i] = faces[Math.floor(i / 9)];
    for (var i = 0; i < 8; i++) {
      for (var p = 0; p < 3; p++) {
        facelets[BLE_CORNER_FACELET_MAP[i][(p + co[i]) % 3]] =
          faces[Math.floor(BLE_CORNER_FACELET_MAP[cp[i]][p] / 9)];
      }
    }
    for (var i = 0; i < 12; i++) {
      for (var p = 0; p < 2; p++) {
        facelets[BLE_EDGE_FACELET_MAP[i][(p + eo[i]) % 2]] =
          faces[Math.floor(BLE_EDGE_FACELET_MAP[ep[i]][p] / 9)];
      }
    }
    return facelets.join('');
  }

  // ================================================================
  // 5. 事件解析器 (取解密后字节, 返回纯对象)
  // ================================================================

  /** 从解密字节读取事件类型 */
  function getEventType(decrypted) {
    var bits = bytesToBitString(decrypted);
    return {
      eventType: getBitWord(bits, 0, 4),
      bits: bits
    };
  }

  /** Gen2 MOVE: 从 bits 解析移动 (维护 serial 状态) */
  function createGen2MoveParser() {
    var lastSerial = -1;
    return function (bits) {
      var serial = getBitWord(bits, 4, 8);
      var moves = [];
      if (lastSerial === -1) { lastSerial = serial; return moves; }
      var diff = Math.min((serial - lastSerial) & 0xFF, 7);
      lastSerial = serial;
      if (diff === 0) return moves;
      var maxMoves = Math.floor((bits.length - 12) / 5);
      for (var i = Math.min(diff, maxMoves) - 1; i >= 0; i--) {
        var faceBits = getBitWord(bits, 12 + 5 * i, 4);
        var dirBit = getBitWord(bits, 16 + 5 * i, 1);
        if (faceBits < BLE_FACES.length) {
          moves.push(BLE_FACES[faceBits] + (dirBit ? "'" : ''));
        }
      }
      return moves;
    };
  }

  /**
   * Gen2 MOVE: 一次性解析 (传入 lastSerial 外部管理)
   * binder.html 使用此模式 (bleLastMoveSerial 在外部维护)
   */
  function parseMoveEvent(bits, cubeType, decrypted, lastSerial) {
    if (cubeType === 'gen3') {
      var g3 = parseMoveGen3(bits);
      return { moves: g3.moves, newSerial: g3.serial, cubeTimestamp: g3.cubeTimestamp };
    }
    // Gen2
    var serial = getBitWord(bits, 4, 8);
    if (lastSerial === undefined || lastSerial === -1) {
      return { moves: [], newSerial: serial };
    }
    var diff = Math.min((serial - lastSerial) & 0xFF, 7);
    if (diff === 0) return { moves: [], newSerial: serial };
    var maxMoves = Math.floor((bits.length - 12) / 5);
    var moves = [];
    for (var i = Math.min(diff, maxMoves) - 1; i >= 0; i--) {
      var faceBits = getBitWord(bits, 12 + 5 * i, 4);
      var dirBit = getBitWord(bits, 16 + 5 * i, 1);
      if (faceBits < BLE_FACES.length) {
        moves.push(BLE_FACES[faceBits] + (dirBit ? "'" : ''));
      }
    }
    return { moves: moves, newSerial: serial };
  }

  /** Gen2 GYRO: 返回四元数 */
  function parseGyro(bits) {
    var rawW = getBitWord(bits, 4, 16);
    var rawX = getBitWord(bits, 20, 16);
    var rawY = getBitWord(bits, 36, 16);
    var rawZ = getBitWord(bits, 52, 16);
    return {
      w: (1 - (rawW >> 15) * 2) * (rawW & 0x7FFF) / 0x7FFF,
      x: (1 - (rawX >> 15) * 2) * (rawX & 0x7FFF) / 0x7FFF,
      y: (1 - (rawY >> 15) * 2) * (rawY & 0x7FFF) / 0x7FFF,
      z: (1 - (rawZ >> 15) * 2) * (rawZ & 0x7FFF) / 0x7FFF
    };
  }

  /** Gen3 MOVE: 解析单步移动 */
  function parseMoveGen3(bits) {
    var cubeTimestamp = getBitWord(bits, 24, 32, true);
    var serial = getBitWord(bits, 56, 16, true);
    var faceMap = [2, 32, 8, 1, 16, 4];
    var faceRaw = getBitWord(bits, 72, 6);
    var direction = getBitWord(bits, 74, 2);
    var face = -1;
    for (var i = 0; i < faceMap.length; i++) {
      if (faceMap[i] === faceRaw) { face = i; break; }
    }
    var move = null;
    if (face >= 0 && direction < 2) {
      move = BLE_FACES[face] + (direction ? "'" : '');
    }
    return { moves: move ? [move] : [], serial: serial, cubeTimestamp: cubeTimestamp };
  }

  /** Gen3 历史 MOVE 解析 */
  function parseMoveHistoryGen3(bits) {
    var dataLength = getBitWord(bits, 16, 8);
    var moveCount = Math.floor((dataLength * 8) / 22);
    var faceMap = [2, 32, 8, 1, 16, 4];
    var moves = [];
    for (var i = 0; i < moveCount && i < 50; i++) {
      var faceRaw = getBitWord(bits, 72 + i * 22, 6);
      var direction = getBitWord(bits, 74 + i * 22, 2);
      var face = -1;
      for (var j = 0; j < faceMap.length; j++) {
        if (faceMap[j] === faceRaw) { face = j; break; }
      }
      if (face >= 0 && direction < 2) {
        moves.push(BLE_FACES[face] + (direction ? "'" : ''));
      }
    }
    return moves;
  }

  /** 电池 */
  function parseBattery(decrypted, bits, cubeType) {
    var level = cubeType === 'gen3' ? getBitWord(bits, 24, 8) : getBitWord(bits, 8, 8);
    return Math.min(level, 100);
  }

  /** 硬件信息 */
  function parseHardware(decrypted, bits, cubeType) {
    var off = cubeType === 'gen3' ? 24 : 8;
    var hwMaj = getBitWord(bits, off, 8);
    var hwMin = getBitWord(bits, off + 8, 8);
    var swMaj = getBitWord(bits, off + 16, 8);
    var swMin = getBitWord(bits, off + 24, 8);
    var name = '';
    for (var i = 0; i < 8; i++) {
      var cc = getBitWord(bits, off + 32 + i * 8, 8);
      if (cc >= 32 && cc < 127) name += String.fromCharCode(cc);
    }
    return { name: name, hw: hwMaj + '.' + hwMin, sw: swMaj + '.' + swMin };
  }

  /** 检测魔方代数 */
  function detectGeneration(serviceUuids) {
    for (var i = 0; i < serviceUuids.length; i++) {
      var uuid = serviceUuids[i].toLowerCase();
      var info = BLE_GEN_SERVICES[uuid];
      if (info) return info;
    }
    return null;
  }

  // ================================================================
  // 6. 公开 API
  // ================================================================

  return {
    // 常量
    BLE_GEN2_SERVICE: BLE_GEN2_SERVICE,
    BLE_GEN2_CMD_CHAR: BLE_GEN2_CMD_CHAR,
    BLE_GEN2_STATE_CHAR: BLE_GEN2_STATE_CHAR,
    BLE_GEN3_SERVICE: BLE_GEN3_SERVICE,
    BLE_GEN3_CMD_CHAR: BLE_GEN3_CMD_CHAR,
    BLE_GEN3_STATE_CHAR: BLE_GEN3_STATE_CHAR,
    BLE_GEN4_SERVICE: BLE_GEN4_SERVICE,
    BLE_GEN4_CMD_CHAR: BLE_GEN4_CMD_CHAR,
    BLE_GEN4_STATE_CHAR: BLE_GEN4_STATE_CHAR,
    BLE_GEN_SERVICES: BLE_GEN_SERVICES,
    BLE_ENCRYPTION_KEY: BLE_ENCRYPTION_KEY,
    BLE_ENCRYPTION_IV: BLE_ENCRYPTION_IV,
    BLE_FACES: BLE_FACES,

    // 工具函数
    getBitWord: getBitWord,
    bytesToBitString: bytesToBitString,
    sum: sum,
    macToBytes: macToBytes,
    isValidMac: isValidMac,

    // AES
    setAesImpl: setAesImpl,
    BleGanCubeEncrypter: BleGanCubeEncrypter,

    // Kociemba
    toKociembaFacelets: toKociembaFacelets,

    // 事件解析
    getEventType: getEventType,
    createGen2MoveParser: createGen2MoveParser,
    parseMoveEvent: parseMoveEvent,
    parseGyro: parseGyro,
    parseMoveGen3: parseMoveGen3,
    parseMoveHistoryGen3: parseMoveHistoryGen3,
    parseBattery: parseBattery,
    parseHardware: parseHardware,
    detectGeneration: detectGeneration,
  };
});
