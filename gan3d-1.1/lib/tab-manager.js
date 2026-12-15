/**
 * tab-manager.js — tmux 终端窗口管理 + Claude 等待确认检测
 * =========================================================
 * Node.js only. 依赖注入: 通过 createTabManager({ onBroadcast }) 注入广播函数,
 * 避免与 server.js 的 WebSocket 实例形成循环依赖。
 *
 * 职责:
 *   - tmux 会话 'cif' 的窗口创建/切换 (detectExistingTabs / switchToTab / openAndSwitch)
 *   - Claude Code 等待确认检测 (checkClaudeWaiting): 每 3s 轮询 tmux 窗口尾部内容,
 *     发现 "Enter to select"/"Esc to cancel" 时广播 claude-blink
 *   - 新 WS 客户端连接时提供当前 blink 状态 (getBlinkSlots)
 *
 * 说明: switchToTab/openAndSwitch 为早期 tab 切换实现, 现已无调用点 (保留供复用)。
 */

const { execSync, exec } = require('child_process');

// ⚡ 异步执行 (永不阻塞事件循环; Windows 下 tmux 每次调用 ~200-400ms,
//    execSync 会把事件循环卡住 → /nav-move 手势 token 被超时清除 ✗)
const TMUX_TIMEOUT = 4000;
function runAsync(cmd, timeoutMs) {
  return new Promise((resolve) => {
    try {
      exec(cmd, { timeout: timeoutMs || TMUX_TIMEOUT, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
        (err, stdout) => resolve(err ? null : String(stdout || '')));
    } catch (e) { resolve(null); }
  });
}

function createTabManager({ onBroadcast }) {
  if (typeof onBroadcast !== 'function') throw new Error('tab-manager: onBroadcast callback required');

  let nextTabIndex = 0;
  let currentTabIndex = -1;
  const labelToTab = {};
  let blinkSlots = {}; // { "U1": true, "U3": true, ... } — Claude 等待确认的窗口

  /** 广播当前 tab 标签给所有浏览器客户端 */
  function broadcastActiveTab(label) {
    onBroadcast({ type: 'active-tab', label });
  }

  function detectExistingTabs() {
    try {
      const out = execSync(`gdbus call --session --dest org.gnome.Terminal --object-path /org/gnome/Terminal --method org.freedesktop.DBus.ObjectManager.GetManagedObjects`, { encoding: 'utf8', timeout: 5000 });
      const count = (out.match(/org\.gnome\.Terminal\.Terminal\d/g) || []).length;
      console.log(`[Tab] Found ${count} existing tabs`);
      nextTabIndex = count;
      currentTabIndex = count - 1;
    } catch {
      console.log('[Tab] No existing tabs');
    }
  }

  function switchToTab(targetTab, label) {
    // Use tmux select-window for instant, unlimited tab switching
    const name = label.replace('>', '');
    try {
      execSync(`tmux select-window -t cif:${name}`, { timeout: 3000 });
      console.log(`[Tab] Switched to ${name} via tmux`);
    } catch (e) {
      console.error(`[Tab] tmux select-window failed: ${e.message}`);
    }
    broadcastActiveTab(label);
  }

  function openAndSwitch(label) {
    const m = label.match(/^([A-Z])(\d+)>$/);
    if (!m) return;
    const name = label.replace('>', ''); // e.g. "U1"

    // Ensure tmux session 'cif' exists
    try {
      execSync('tmux has-session -t cif', { timeout: 2000, stdio: 'ignore' });
    } catch {
      execSync('tmux new-session -d -s cif', { timeout: 3000, stdio: 'ignore' });
      console.log(`[Tab] Created tmux session 'cif'`);
    }

    // Check if window with this name already exists (by listing and matching)
    let windowExists = false;
    try {
      const list = execSync('tmux list-windows -t cif -F "#{window_name}"', { encoding: 'utf8', timeout: 2000, stdio: 'ignore' });
      windowExists = list.trim().split('\n').some(n => n === name);
    } catch {}

    if (windowExists) {
      try {
        execSync(`tmux select-window -t cif:${name}`, { timeout: 2000 });
        console.log(`[Tab] Switched to ${name} via tmux`);
      } catch (e) {
        console.error(`[Tab] tmux select-window failed: ${e.message}`);
      }
    } else {
      try {
        execSync(`tmux new-window -t cif -n ${name}`, { timeout: 3000 });
        console.log(`[Tab] Created tmux window ${name}`);
      } catch (e) {
        console.error(`[Tab] tmux new-window failed: ${e.message}`);
      }
    }

    if (!labelToTab[label]) {
      labelToTab[label] = nextTabIndex++;
    }
    broadcastActiveTab(label);
  }

  async function ensureCifSessionAsync() {
    const has = await runAsync('tmux has-session -t cif');
    if (has === null) {
      await runAsync('tmux new-session -d -s cif');
      console.log(`[Claude] Created tmux session 'cif'`);
    }
  }

  let _pollBusy = false;   // 🚧 防重入: 上一轮未完成不开新一轮
  async function checkClaudeWaiting() {
    if (_pollBusy) return;
    _pollBusy = true;
    try {
      await ensureCifSessionAsync();
      const newBlink = {};
      const list = await runAsync('tmux list-windows -t cif -F "#{window_name}"');
      if (list !== null) {
        const windows = list.trim().split('\n').filter(n => n);
        for (const name of windows) {
          const content = await runAsync(`tmux capture-pane -t cif:${name} -p`);
          if (content === null) continue;
          const lines = content.split('\n');
          const tail = lines.slice(-8).join('\n');
          // Claude Code waiting for user confirmation:
          //   - Has "Enter to select" or "Esc to cancel" at bottom (choice prompt)
          //   - NOT idle (idle has "⏵⏵ accept edits on" or "⏵⏵ bypass permissions on")
          if (tail.includes('Enter to select') || tail.includes('Esc to cancel')) {
            newBlink[name] = true;
          }
        }
      }

      const oldKeys = Object.keys(blinkSlots).sort().join(',');
      const newKeys = Object.keys(newBlink).sort().join(',');
      if (oldKeys !== newKeys) {
        blinkSlots = newBlink;
        console.log(`[Claude] Blink slots: ${newKeys || '(none)'}`);
        onBroadcast({ type: 'claude-blink', slots: Object.keys(blinkSlots) });
      }
    } finally {
      _pollBusy = false;
    }
  }

  /** 启动定时轮询 (Claude 等待检测) + 初始 tab 探测 */
  function start() {
    setInterval(checkClaudeWaiting, 3000);
    setTimeout(checkClaudeWaiting, 5000);
    detectExistingTabs();
  }

  function getBlinkSlots() {
    return blinkSlots;
  }

  /** 当前活动 tab 的标签 (无则 null) */
  function getActiveTabLabel() {
    if (currentTabIndex < 0) return null;
    for (const [label, idx] of Object.entries(labelToTab)) {
      if (idx === currentTabIndex) return label;
    }
    return null;
  }

  return {
    broadcastActiveTab,
    detectExistingTabs,
    switchToTab,
    openAndSwitch,
    checkClaudeWaiting,
    ensureCifSession: ensureCifSessionAsync,   // 兼容旧名 (现为异步)
    getBlinkSlots,
    getActiveTabLabel,
    start,
  };
}

module.exports = { createTabManager };
