// ================================================================
// lib/sound-lib.js — 音节/音效库 (WAV 合成 + 存储 + 索引)
//   预定义 DJ 音效 (鼓组/贝斯/合成/音节) 全部程序合成, 无外部素材
//   存储: <dir>/<id>.wav + <dir>/index.json
// ================================================================
'use strict';
const fs = require('fs');
const path = require('path');

const SR = 22050;   // 采样率 (够用且体积小)

// ── WAV(16bit 单声道) 编码 ──
function encodeWav16(f32) {
  const n = f32.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    let s = f32[i]; if (s > 1) s = 1; else if (s < -1) s = -1;
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return buf;
}

// ── 基础工具 ──
function buf(sec) { return new Float32Array(Math.max(1, Math.round(sec * SR))); }
function noise() { return Math.random() * 2 - 1; }
function softClip(x, k) { return Math.tanh(x * (k || 1.6)); }
// 简易一阶低通/高通
function lp(sig, cutoff) {
  const a = Math.exp(-2 * Math.PI * cutoff / SR); let y = 0;
  for (let i = 0; i < sig.length; i++) { y = (1 - a) * sig[i] + a * y; sig[i] = y; }
  return sig;
}
function hp(sig, cutoff) {
  const a = Math.exp(-2 * Math.PI * cutoff / SR); let y = 0, prev = 0;
  for (let i = 0; i < sig.length; i++) { const x = sig[i]; y = a * (y + x - prev); prev = x; sig[i] = y; }
  return sig;
}
function norm(sig, peak) {
  let m = 1e-9; for (let i = 0; i < sig.length; i++) { const a = Math.abs(sig[i]); if (a > m) m = a; }
  const g = (peak || 0.92) / m;
  for (let i = 0; i < sig.length; i++) sig[i] *= g;
  return sig;
}

// ══════════════════════════════════════════════════════════════
// 预定义音效 (id, 名称, 分类, 合成函数)
// ══════════════════════════════════════════════════════════════
const DEFS = [
  // ── 鼓组 ──
  { id: 'kick', name: '底鼓 Kick', cat: '鼓组', gen: () => {
      const d = buf(0.42), n = d.length; let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / SR;
        const f = 150 * Math.exp(-t * 26) + 46;
        ph += 2 * Math.PI * f / SR;
        d[i] = Math.sin(ph) * Math.exp(-t * 7.5) + noise() * Math.exp(-t * 240) * 0.5;
      }
      return norm(d);
  }},
  { id: 'snare', name: '军鼓 Snare', cat: '鼓组', gen: () => {
      const d = buf(0.3), n = d.length;
      for (let i = 0; i < n; i++) {
        const t = i / SR;
        d[i] = (noise() * 0.8 + Math.sin(2 * Math.PI * 185 * t) * 0.5) * Math.exp(-t * 20);
      }
      return norm(hp(d, 220));
  }},
  { id: 'hat', name: '踩镲 Hi-hat', cat: '鼓组', gen: () => {
      const d = buf(0.12), n = d.length;
      for (let i = 0; i < n; i++) { const t = i / SR; d[i] = noise() * Math.exp(-t * 62); }
      hp(d, 6500); return norm(d, 0.7);
  }},
  { id: 'hatopen', name: '开镲 Open Hat', cat: '鼓组', gen: () => {
      const d = buf(0.42), n = d.length;
      for (let i = 0; i < n; i++) { const t = i / SR; d[i] = noise() * Math.exp(-t * 8); }
      hp(d, 6000); return norm(d, 0.72);
  }},
  { id: 'clap', name: '拍手 Clap', cat: '鼓组', gen: () => {
      const d = buf(0.36), n = d.length;
      for (let i = 0; i < n; i++) {
        const t = i / SR; let a = 0;
        [0, 0.011, 0.023, 0.036].forEach(o => { if (t >= o) a += Math.exp(-(t - o) * 48); });
        d[i] = noise() * a * 0.7;
      }
      return norm(hp(d, 900));
  }},
  { id: 'tom', name: '通鼓 Tom', cat: '鼓组', gen: () => {
      const d = buf(0.38), n = d.length; let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / SR; const f = 210 * Math.exp(-t * 11) + 78;
        ph += 2 * Math.PI * f / SR;
        d[i] = Math.sin(ph) * Math.exp(-t * 7) + noise() * Math.exp(-t * 160) * 0.25;
      }
      return norm(d);
  }},
  { id: 'rim', name: '边击 Rim', cat: '鼓组', gen: () => {
      const d = buf(0.09), n = d.length;
      for (let i = 0; i < n; i++) {
        const t = i / SR;
        d[i] = (noise() * Math.exp(-t * 190) + Math.sin(2 * Math.PI * 1700 * t) * Math.exp(-t * 90)) * 0.8;
      }
      return norm(hp(d, 700));
  }},
  // ── 贝斯/合成 ──
  { id: 'sub', name: '低音 Sub', cat: '合成', gen: () => {
      const d = buf(0.9), n = d.length; let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / SR; const f = 85 * Math.exp(-t * 2.4) + 34;
        ph += 2 * Math.PI * f / SR;
        d[i] = Math.sin(ph) * Math.exp(-t * 2.6);
      }
      return norm(d);
  }},
  { id: 'zap', name: '镭射 Zap', cat: '合成', gen: () => {
      const d = buf(0.35), n = d.length; let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / SR; const f = 2200 * Math.exp(-t * 13) + 70;
        ph += 2 * Math.PI * f / SR;
        d[i] = (ph % (2 * Math.PI) < Math.PI ? 1 : -1) * Math.exp(-t * 7) * 0.6;
      }
      return norm(lp(d, 6000));
  }},
  { id: 'laser', name: '激光 Laser', cat: '合成', gen: () => {
      const d = buf(0.45), n = d.length; let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / SR; const f = 1400 * Math.exp(-t * 6) + 90;
        ph += 2 * Math.PI * f / SR;
        const saw = (ph / Math.PI) % 2 - 1;
        d[i] = saw * Math.exp(-t * 6);
      }
      return norm(lp(d, 4200));
  }},
  { id: 'riser', name: '升调 Riser', cat: '合成', gen: () => {
      const d = buf(1.2), n = d.length; let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / SR; const p = t / 1.2;
        const f = 160 + 1500 * p * p;
        ph += 2 * Math.PI * f / SR;
        d[i] = (Math.sin(ph) * 0.5 + noise() * 0.35) * p * p;
      }
      return norm(d);
  }},
  { id: 'drop', name: '坠落 Drop', cat: '合成', gen: () => {
      const d = buf(0.75), n = d.length; let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / SR; const f = 900 * Math.exp(-t * 4.5) + 40;
        ph += 2 * Math.PI * f / SR;
        d[i] = (Math.sin(ph) * 0.7 + Math.sin(ph * 2) * 0.2) * Math.exp(-t * 3.2);
      }
      return norm(d);
  }},
  // ── 打击/铃声 ──
  { id: 'bell', name: '铃 Bell', cat: '铃声', gen: () => {
      const d = buf(1.1), n = d.length;
      const f0 = 660, parts = [[1, 0.6, 2.2], [2.76, 0.34, 3.4], [5.4, 0.18, 5.0], [8.9, 0.09, 7.2]];
      for (let i = 0; i < n; i++) {
        const t = i / SR; let s = 0;
        parts.forEach(p => { s += Math.sin(2 * Math.PI * f0 * p[0] * t) * p[1] * Math.exp(-t * p[2]); });
        d[i] = s;
      }
      return norm(d);
  }},
  { id: 'cowbell', name: '牛铃 Cowbell', cat: '铃声', gen: () => {
      const d = buf(0.35), n = d.length;
      for (let i = 0; i < n; i++) {
        const t = i / SR;
        d[i] = (Math.sign(Math.sin(2 * Math.PI * 540 * t)) * 0.5 + Math.sign(Math.sin(2 * Math.PI * 800 * t)) * 0.5) * Math.exp(-t * 11);
      }
      return norm(hp(d, 450), 0.75);
  }},
  { id: 'chime', name: '风铃 Chime', cat: '铃声', gen: () => {
      const d = buf(1.0), n = d.length;
      const fs = [880, 1174.7, 1318.5];
      for (let i = 0; i < n; i++) {
        const t = i / SR; let s = 0;
        fs.forEach((f, k) => { if (t > k * 0.06) s += Math.sin(2 * Math.PI * f * (t - k * 0.06)) * Math.exp(-(t - k * 0.06) * 3.2) * 0.5; });
        d[i] = s;
      }
      return norm(d);
  }},
  { id: 'scratch', name: '搓碟 Scratch', cat: '打击', gen: () => {
      const d = buf(0.5), n = d.length;
      for (let i = 0; i < n; i++) {
        const t = i / SR;
        const mod = 0.5 + 0.5 * Math.sin(2 * Math.PI * 9 * t);
        const g = (Math.sin(2 * Math.PI * 3.5 * t) > 0 ? 1 : 0.25);
        d[i] = noise() * mod * g * (1 - t / 0.5);
      }
      return norm(hp(lp(d, 3500), 500), 0.8);
  }},
  { id: 'shaker', name: '沙锤 Shaker', cat: '打击', gen: () => {
      const d = buf(0.18), n = d.length;
      for (let i = 0; i < n; i++) {
        const t = i / SR;
        d[i] = noise() * Math.min(1, t * 60) * Math.exp(-t * 26);
      }
      return norm(hp(d, 5200), 0.68);
  }},
];

// ── 音节 (共振峰合成 a/e/i/o/u) ──
const VOWELS = [
  { id: 'syl-a', name: '音节 啊(a)', f0: 128, F: [730, 1090, 2440] },
  { id: 'syl-e', name: '音节 诶(e)', f0: 132, F: [530, 1840, 2480] },
  { id: 'syl-i', name: '音节 咦(i)', f0: 140, F: [270, 2290, 3010] },
  { id: 'syl-o', name: '音节 哦(o)', f0: 124, F: [570, 840, 2410] },
  { id: 'syl-u', name: '音节 呜(u)', f0: 118, F: [300, 870, 2240] },
];
VOWELS.forEach(v => {
  DEFS.push({ id: v.id, name: v.name, cat: '音节', gen: () => {
    const dur = 0.5, d = buf(dur), n = d.length;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const p = t / dur;
      const vib = 1 + 0.02 * Math.sin(2 * Math.PI * 5.5 * t);
      const f0 = v.f0 * vib;
      // 声门脉冲 (锯齿) + 共振峰加成
      let s = 0;
      for (let h = 1; h <= 28; h++) {
        const f = f0 * h;
        let amp = 0.10 / h;
        v.F.forEach((F, k) => {
          const bw = [80, 100, 140][k];
          amp += (k === 0 ? 0.42 : k === 1 ? 0.24 : 0.10) * Math.exp(-Math.pow((f - F) / bw, 2));
        });
        s += Math.sin(2 * Math.PI * f * t) * amp;
      }
      const env = Math.min(1, p / 0.06) * Math.exp(-Math.max(0, p - 0.2) * 2.6) * (p < 0.97 ? 1 : (1 - p) / 0.03);
      d[i] = s * Math.max(0, env);
    }
    return norm(lp(d, 6000), 0.85);
  }});
});

function allDefs() { return DEFS.slice(); }

// ── 生成/确保音效文件存在 ──
function ensureSounds(dir) {
  try { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  let idx = [];
  try { idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8') || '[]'); } catch (e) { idx = []; }
  const have = new Set(idx.map(x => x.id));
  let added = 0;
  DEFS.forEach(d => {
    const fp = path.join(dir, d.id + '.wav');
    const need = !fs.existsSync(fp);
    if (need) {
      try { fs.writeFileSync(fp, encodeWav16(d.gen())); } catch (e) { console.log('[SOUND] 生成失败 ' + d.id + ': ' + e.message); return; }
    }
    if (!have.has(d.id)) { idx.push({ id: d.id, name: d.name, cat: d.cat, pre: true, ts: Date.now() }); added++; }
  });
  if (added) { try { fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(idx, null, 2), 'utf8'); } catch (e) {} }
  const n = idx.length;
  let bytes = 0;
  try { fs.readdirSync(dir).forEach(f => { if (f.endsWith('.wav')) bytes += fs.statSync(path.join(dir, f)).size; }); } catch (e) {}
  return { count: n, added, bytes };
}

function listSounds(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8') || '[]'); } catch (e) { return []; }
}
function soundPath(dir, id) {
  if (!/^[A-Za-z0-9_\-]{1,40}$/.test(String(id || ''))) return null;
  const fp = path.join(dir, id + '.wav');
  return fs.existsSync(fp) ? fp : null;
}
// 保存自定义音效 (samples: Float32Array 或 base64 WAV)
function saveSound(dir, id, name, cat, wavBuf) {
  if (!/^[A-Za-z0-9_\-]{1,40}$/.test(String(id || ''))) throw new Error('id 仅允许字母数字-_');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, id + '.wav'), wavBuf);
  let idx = listSounds(dir);
  const i = idx.findIndex(x => x.id === id);
  const rec = { id, name: name || id, cat: cat || '自定义', pre: false, ts: Date.now() };
  if (i >= 0) idx[i] = Object.assign({}, idx[i], rec); else idx.push(rec);
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(idx, null, 2), 'utf8');
  return rec;
}

module.exports = { SR, encodeWav16, ensureSounds, listSounds, soundPath, saveSound, allDefs, DEFS };
