// DSH 会话统计 worker: zstd 多帧解压 + 逐行解析都在这里做 → 不阻塞主线程 (魔方响应不受影响)
// 主进程用法: new Worker(path.join(__dirname, 'tools', 'dsh-msg-count-worker.cjs'))
//   postMessage({ id, file }) → 回 postMessage({ id, count, truncated, firstUser, turnOpen, title, cwd, createdAt, lastPromptAt, turns, origin })
//   - count:      user/assistant 消息条数
//   - firstUser:  第一条用户消息文本 (≤40字, 无 title 会话的标题兜底)
//   - turnOpen:   true=执行中 (turn/start 比 turn/end 多), false=已完成, null=无法判定(截断)
//   - lastPromptAt: 最近一次「人发」提示词的时间 (user/message 且 data.source.kind==='user') — DSH 侧边栏「最近更新」排序键
//   - createdAt: 会话 header.createdAt; turns: turn/start 数 (0=空白会话, 侧边栏隐藏); origin: header.origin (subagent/side 侧边栏隐藏)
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
  // ⚠ 帧上限 6000: 大会话 (1 万行) 需要 6000 帧才读到尾部; 2000 帧会截断 → lastPromptAt/turnOpen 不准
  while (pos < n && total < maxBytes && frames < 6000) {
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
  let createdAt = 0, lastPromptAt = 0, origin = '';
  for (const line of text.split('\n')) {
    if (!line) continue;
    if (!createdAt && line.indexOf('"type":"session"') >= 0) {
      try { const o = JSON.parse(line); if (o.type === 'session') { createdAt = o.createdAt || 0; if (o.origin) origin = String(o.origin); if (!cwd && o.cwd) cwd = String(o.cwd); } } catch (e) {}
    }
    // 标题 = 最新 session/title 事件 (last-wins: fallback → LLM 生成 → 用户改名 依次覆盖; DSH 侧边栏同款)
    if (line.indexOf('"session/title"') >= 0) {
      try { const o = JSON.parse(line); if (o.type === 'session/title' && o.data && o.data.title) title = String(o.data.title); } catch (e) {}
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
        if (o.data.source && o.data.source.kind === 'user' && o.time) lastPromptAt = Math.max(lastPromptAt, o.time);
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
  return { count: count, frames: frames, truncated: (frames >= 6000), firstUser: firstUser, turnOpen: turnOpen, title: title, cwd: cwd, createdAt: createdAt, lastPromptAt: lastPromptAt, turns: turnStart, origin: origin };
}

parentPort.on('message', (m) => {
  try {
    const r = countMessages(m && m.file);
    parentPort.postMessage({ id: m && m.id, count: r.count, truncated: r.truncated, firstUser: r.firstUser, turnOpen: r.turnOpen, title: r.title, cwd: r.cwd, createdAt: r.createdAt, lastPromptAt: r.lastPromptAt, turns: r.turns, origin: r.origin });
  } catch (e) {
    try { parentPort.postMessage({ id: m && m.id, error: String(e && e.message || e) }); } catch (e2) {}
  }
});
