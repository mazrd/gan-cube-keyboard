// DSH 会话统计 worker: zstd 多帧解压 + 逐行解析都在这里做 → 不阻塞主线程 (魔方响应不受影响)
// 主进程用法: new Worker(path.join(__dirname, 'tools', 'dsh-msg-count-worker.cjs'))
//   postMessage({ id, file }) → 回 postMessage({ id, count, truncated, firstUser, turnOpen, title, cwd })
//   - count:      user/assistant 消息条数
//   - firstUser:  第一条用户消息文本 (≤40字, 无 title 会话的标题兜底)
//   - turnOpen:   true=执行中 (turn/start 比 turn/end 多), false=已完成, null=无法判定(截断)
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
  let firstUser = '';
  let title = '', cwd = '';
  let turnStart = 0, turnEnd = 0, sawTurnEnd = false;
  for (const line of text.split('\n')) {
    if (!line) continue;
    if (!title && line.indexOf('"session/title"') >= 0) {
      try { const o = JSON.parse(line); if (o.data && o.data.title) title = String(o.data.title); } catch (e) {}
    }
    if (!cwd && line.indexOf('"cwd"') >= 0) {
      try { const o = JSON.parse(line); if (o.cwd) cwd = String(o.cwd); } catch (e) {}
    }
    const isUser = line.indexOf('"user/message"') >= 0;
    const isAssistant = line.indexOf('"assistant/message"') >= 0;
    if (!isUser && !isAssistant) {
      // turn 计数 (执行状态判据): 执行中 = turn/start 比 turn/end 多
      if (line.indexOf('"turn/start"') >= 0) turnStart++;
      else if (line.indexOf('"turn/end"') >= 0) { turnEnd++; sawTurnEnd = true; }
      continue;
    }
    try {
      const o = JSON.parse(line);
      if (o.type === 'user/message' && o.data && o.data.role === 'user') {
        let t = '';
        for (const c of (o.data.content) || []) if (c && c.type === 'text' && c.text) { t = c.text; break; }
        if (t) {
          count++;
          if (!firstUser) firstUser = String(t).replace(/\s+/g, ' ').trim().slice(0, 40);
        }
      } else if (o.type === 'assistant/message' && o.data && o.data.message && o.data.message.role === 'assistant') {
        let t = '';
        for (const c of (o.data.message.content) || []) if (c && c.type === 'text' && c.text) { t += (t ? '\n' : '') + c.text; }
        if (t) count++;
      }
    } catch (e) {}
  }
  // 执行状态: turn 开始数 > 结束数 → 执行中 (黄); 相等 → 已完成 (红)
  // 截断时尾部 (turn/end 所在) 可能丢失 → 没见过任何 turn/end 且计数对不上 → 不可判定
  let turnOpen = null;
  if (turnStart === turnEnd) turnOpen = false;
  else if (turnStart > turnEnd && (sawTurnEnd || turnStart === turnEnd + 1)) turnOpen = true;
  return { count: count, frames: frames, truncated: (frames >= 2000), firstUser: firstUser, turnOpen: turnOpen, title: title, cwd: cwd };
}

parentPort.on('message', (m) => {
  try {
    const r = countMessages(m && m.file);
    parentPort.postMessage({ id: m && m.id, count: r.count, truncated: r.truncated, firstUser: r.firstUser, turnOpen: r.turnOpen, title: r.title, cwd: r.cwd });
  } catch (e) {
    try { parentPort.postMessage({ id: m && m.id, error: String(e && e.message || e) }); } catch (e2) {}
  }
});
