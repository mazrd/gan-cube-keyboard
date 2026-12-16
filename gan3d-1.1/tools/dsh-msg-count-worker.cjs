// DSH 会话消息数统计 worker: zstd 多帧解压 + 逐行解析都在这里做 → 不阻塞主线程 (魔方响应不受影响)
// 主进程用法: new Worker(path.join(__dirname, 'tools', 'dsh-msg-count-worker.cjs'))
//   postMessage({ id, file }) → 回 postMessage({ id, count } | { id, error })
const { parentPort } = require('worker_threads');
const fs = require('fs');
const zlib = require('zlib');
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

function countMessages(file) {
  const maxBytes = 64 * 1024 * 1024;
  const sz = fs.statSync(file).size;
  const n = Math.min(sz, maxBytes);
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(n);
  try { fs.readSync(fd, buf, 0, n, 0); } finally { fs.closeSync(fd); }
  const out = [];
  let pos = 0, total = 0, frames = 0;
  while (pos < n && total < maxBytes && frames < 2000) {
    const i = buf.indexOf(MAGIC, pos);
    if (i < 0) break;
    pos = i + 4;
    try { const b = zlib.zstdDecompressSync(buf.slice(i, n)); out.push(b); total += b.length; frames++; } catch (e) {}
  }
  const text = Buffer.concat(out).toString('utf8');
  let count = 0;
  for (const line of text.split('\n')) {
    if (line.indexOf('"user/message"') < 0 && line.indexOf('"assistant/message"') < 0) continue;
    try {
      const o = JSON.parse(line);
      if (o.type === 'user/message' && o.data && o.data.role === 'user') {
        let t = '';
        for (const c of (o.data.content) || []) if (c && c.type === 'text' && c.text) { t = c.text; break; }
        if (t) count++;
      } else if (o.type === 'assistant/message' && o.data && o.data.message && o.data.message.role === 'assistant') {
        let t = '';
        for (const c of (o.data.message.content) || []) if (c && c.type === 'text' && c.text) { t += (t ? '\n' : '') + c.text; }
        if (t) count++;
      }
    } catch (e) {}
  }
  return { count: count, frames: frames, truncated: (frames >= 2000) };
}

parentPort.on('message', (m) => {
  try {
    const r = countMessages(m && m.file);
    parentPort.postMessage({ id: m && m.id, count: r.count, truncated: r.truncated });
  } catch (e) {
    try { parentPort.postMessage({ id: m && m.id, error: String(e && e.message || e) }); } catch (e2) {}
  }
});
