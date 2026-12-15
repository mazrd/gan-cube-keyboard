#!/usr/bin/env node
/**
 * parse-move-helper.js — 复用 cube-protocol.js 解密+解析移动
 * 从 stdin 读 20 字节 hex 行, 输出移动 JSON 行
 * 用法: node parse-move-helper.js <MAC>
 */
'use strict';
const crypto = require('crypto');
const cp = require('./lib/cube-protocol');

// 🪟 [Win 适配] MAC 兜底取 config.json (mac / defaultMac), 不沿用参考包作者的硬编码
let _cfgMac = '';
try {
  const _c = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'config.json'), 'utf8'));
  _cfgMac = _c.mac || _c.defaultMac || '';
} catch (e) {}
const MAC = (process.argv[2] || _cfgMac || '').toUpperCase();
if (!MAC) { console.error('缺少魔方 MAC: 传入 <MAC> 或在 config.json 里填 mac'); process.exit(1); }

// Node AES impl (匹配 browser aes-js: 返回完整块, 不校验/不删 PKCS7 填充)
cp.setAesImpl({
  createCbcDecrypt: function (key, iv) {
    return function (data) {
      const decipher = crypto.createDecipheriv('aes-128-cbc',
        Buffer.from(key), Buffer.from(iv));
      decipher.setAutoPadding(false);  // 禁用填充校验 (aes-js 语义)
      return new Uint8Array(Buffer.concat([decipher.update(data), decipher.final()]));
    };
  }
});

const encrypter = new cp.BleGanCubeEncrypter(
  cp.BLE_ENCRYPTION_KEY, cp.BLE_ENCRYPTION_IV, new Uint8Array(cp.macToBytes(MAC)));

let lastSerial = -1;
let cubeType = 'gen2';

// readline over stdin
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin, terminal: false });

rl.on('line', (line) => {
  const hex = line.trim();
  if (!hex) return;
  try {
    const raw = new Uint8Array(Buffer.from(hex, 'hex'));
    if (raw.length < 16) return;
    let decrypted;
    try { decrypted = encrypter.decrypt(raw); }
    catch (e) { return; }  // 无效填充, 跳过

    const ev = cp.getEventType(decrypted);
    const bits = ev.bits;
    const eventType = ev.eventType;

    // gen4 (GAN12) 事件类型是【8位】(首字节), 如 0x01=MOVE 0xEC=GYRO 0xED=FACELETS;
    // 而 gen2 是 4 位。加一个 gen4 的 8 位 eventType 读取。
    const evType8 = parseInt(bits.slice(0, 8), 2);

    if (evType8 === 0x01) {
      // MOVE (gen4 / GAN12): 单步事件
      const faceMap = [2, 32, 8, 1, 16, 4];
      const ser = cp.getBitWord(bits, 48, 16, true);
      const direction = cp.getBitWord(bits, 64, 2, false);
      const faceRaw = cp.getBitWord(bits, 66, 6, false);
      const face = faceMap.indexOf(faceRaw);
      if (face >= 0 && direction < 2) {
        const move = cp.BLE_FACES.charAt(face) + (direction ? "'" : '');
        if (ser !== lastSerial) {
          lastSerial = ser;
          process.stdout.write(JSON.stringify({ type: 'moves', moves: [move] }) + '\n');
        }
      }
    } else if (evType8 === 0xEC) {
      // GYRO (gen4 / GAN12): 姿态四元数, bytes 2..9 = 4×int16-LE (实测验证: 转面时冻结, 整体转动时变化)
      //    激活条件: 魔方被握持/运动时才推变化数据 (静置时是静态心跳包)
      const q = [];
      for (let i = 0; i < 4; i++) q.push(cp.getBitWord(bits, 16 + i * 16, 16, true));
      process.stdout.write(JSON.stringify({ type: 'gyro', q: q }) + '\n');
    } else if (eventType === 0x02) {
      // MOVE (gen2)
      const parsed = cp.parseMoveEvent(bits, 'gen2', decrypted, lastSerial);
      lastSerial = parsed.newSerial !== undefined ? parsed.newSerial : lastSerial;
      if (parsed.moves && parsed.moves.length > 0) {
        process.stdout.write(JSON.stringify({ type: 'moves', moves: parsed.moves }) + '\n');
      }
    } else if (eventType === 0x06) {
      // gen3 history
      const hist = cp.parseMoveHistoryGen3(bits);
      if (hist.length > 0) {
        process.stdout.write(JSON.stringify({ type: 'moves', moves: hist }) + '\n');
      }
    }
  } catch (e) {
    // ignore malformed
  }
});
