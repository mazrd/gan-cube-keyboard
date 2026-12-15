/**
 * emacs-keys.js — 解析 ~/.emacs.d 自定义快捷键
 * =========================================
 * Node.js only. 扫描 ~/.emacs.d/diff-config/t-*.el 中的 keybinding,
 * 按文件分组为分类, 供 Emacs 模式 (binder.html) 作为左侧库使用。
 */

const fs = require('fs');
const path = require('path');

const EMACS_DIR = process.env.HOME
  ? path.join(process.env.HOME, '.emacs.d', 'diff-config')
  : path.join(__dirname, '..', '..', '.emacs.d', 'diff-config');

/** 文件名 → 中文分类标签 (未映射则用文件名) */
const FILE_LABELS = {
  't-app': '应用', 't-edit': '编辑', 't-source': '源码', 't-command': '命令',
  't-org': 'Org', 't-ai': 'AI', 't-21day': '21天', 't-lsp': 'LSP',
  't-temp': '临时', 't-perspective': '透视', 't-key-remap': '键位',
  't-beta': 'Beta', 't-markdown': 'Markdown', 't-path-jump': '路径跳转',
  't-async-compress': '异步压缩', 't-dired-rename': '重命名', 't-startup': '启动',
  't-treemacs': 'Treemacs', 't-treemacs-simple': 'Treemacs', 't-treemacs-minimal': 'Treemacs',
  't-agent-shell': 'Agent', 't-tty': '终端', 't-eaf': 'EAF',
};

// ---- 三种 keybinding 写法 ----
// (global-set-key (kbd "C-c e t") 'show-time)
const KBD_RE = /\b(?:global-set-key|local-set-key|define-key|evil-define-key)\b[^\n()]*(?:\(kbd\s+"([^"]+)"\))\s*(?:[#']([A-Za-z][A-Za-z0-9+*\-]*))?/g;
// :bind (("C-c p" . projectile-command-map))
const DOTTED_RE = /"([^"]+)"\s*\.\s*(?:[#']?)([A-Za-z][A-Za-z0-9+*\-]*)/g;
// general-define-key "C-c t s" '(lambda () (interactive) (cmd ...))
const LAMBDA_RE = /"([^"]+)"\s+'\(lambda[^)]*\(([a-z][a-z0-9-]*)/g;

/**
 * 提取单个 .el 文件中的快捷键
 * @param {string} name - 分类名 (文件名去 .el)
 * @param {string} src - 文件内容
 * @returns {Array<{action: string, label: string}>}
 */
function parseFile(name, src) {
  const items = [];
  const seen = new Set();
  const lines = src.split('\n');

  // 从某行向上找最近的一条 ;; 注释 (最多 5 行), 作为 lambda 绑定标签
  function commentAbove(lineIdx) {
    for (let i = lineIdx - 1; i >= 0 && i >= lineIdx - 5; i--) {
      const cm = lines[i].match(/^\s*;;\s*(.+)$/);
      if (cm) return cm[1].trim();
    }
    return '';
  }
  function lineOf(offset) {
    let ln = 0;
    for (let i = 0; i < offset; i++) if (src[i] === '\n') ln++;
    return ln;
  }
  // 只保留看起来像键位串的 action (排除函数体/路径等误匹配)
  function isKeyLike(a) {
    if (a.length > 60 || /[(){}]/.test(a)) return false;
    return a.split(/\s+/).every(tok => /^(?:[CMAS]s?-)*[A-Za-z0-9_+<>.\/-]+$/.test(tok));
  }
  function add(action, cmd, offset) {
    if (!action || !action.trim()) return;
    action = action.trim();
    if (!isKeyLike(action)) return;
    if (seen.has(action)) return;   // 去重
    seen.add(action);
    const comment = offset != null ? commentAbove(lineOf(offset)) : '';
    const label = cmd || comment || action;
    items.push({ action, label });
  }

  // 1) (kbd "KEYS") 形式
  let m;
  KBD_RE.lastIndex = 0;
  while ((m = KBD_RE.exec(src)) !== null) {
    add(m[1], m[2] || null, m.index);
  }
  // 2) "KEYS" . command 形式 (:bind)
  DOTTED_RE.lastIndex = 0;
  while ((m = DOTTED_RE.exec(src)) !== null) {
    add(m[1], m[2], m.index);
  }
  // 3) general-define-key "KEYS" '(lambda ... (cmd ...)) 形式
  LAMBDA_RE.lastIndex = 0;
  while ((m = LAMBDA_RE.exec(src)) !== null) {
    add(m[1], m[2], m.index);
  }

  return items;
}

/**
 * 扫描 ~/.emacs.d/diff-config 目录
 * @returns {Array<{name: string, label: string, items: Array<{action: string, label: string}>}>}
 */
function getEmacsLibrary() {
  let files = [];
  try {
    files = fs.readdirSync(EMACS_DIR)
      .filter(f => /^t-[a-z0-9-]+\.el$/i.test(f))
      .sort();
  } catch (e) {
    console.warn(`[emacs-keys] 读取 ${EMACS_DIR} 失败: ${e.message}`);
    return [];
  }

  const cats = [];
  for (const f of files) {
    const name = f.replace(/\.el$/i, '');
    const label = FILE_LABELS[name] || name.replace(/^t-/, '');
    try {
      const src = fs.readFileSync(path.join(EMACS_DIR, f), 'utf8');
      const items = parseFile(name, src);
      if (items.length === 0) continue;
      cats.push({ name, label, items });
    } catch (e) {
      console.warn(`[emacs-keys] 解析 ${f} 失败: ${e.message}`);
    }
  }
  return cats;
}

module.exports = { getEmacsLibrary, EMACS_DIR, FILE_LABELS };
