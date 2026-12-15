// ================================================================
// lib/binder/state.js — // 全局状态: 绑定 Map/当前模式/绑定模式状态/编辑状态 + SYS_COMMANDS + emacs 库派生
// 由 scripts/split-binder.py 自动切分 (行为零变化重构)
// ================================================================

// 2. DATA MODEL
// ================================================================

// ── 模式注册表 (可配置, 默认仅动作模式) ──
// config.json `modes` 控制哪些模式启用 (默认只开 action)。
// 交互/Emacs/安卓 作为可「下载/从库里启用」的可选模式。
// modesMeta: 每个模式的定义 (标签/图标/绑定库/切换命令)
let modesMeta = {
  action:   { label: '动作', icon: '🎮', enabled: true,
              bindingsMap: 'bindings',       toggleCmd: '!toggleActionMode', defaultInit: '' },
  vocab:    { label: '策略', icon: '📖', enabled: false,     // 默认关闭 (从模式库启用)
              bindingsMap: 'vocabBindings',  toggleCmd: '!toggleVocabMode', defaultInit: 'seedVocab' },
  interact: { label: '交互', icon: '💬', enabled: false,   // 默认关闭 (可下载/启用)
              bindingsMap: 'interactBindings', toggleCmd: '!toggleInteractMode', defaultInit: '' },
  emacs:    { label: 'Emacs', icon: '⌨️', enabled: false,  // 默认关闭 (可下载/启用)
              bindingsMap: 'emacsBindings',  toggleCmd: '!toggleEmacsMode', defaultInit: '' },
  board:    { label: '安卓', icon: '📱', enabled: false,   // 默认关闭 (可下载/启用)
              bindingsMap: 'boardBindings',  toggleCmd: '!toggleBoardMode', defaultInit: 'seedBoardDefaults' },
};

/** 已启用模式 key 数组 (来自 config.json modes) */
let enabledModes = ['action'];
/** 应用 config.json 的 modes 启用设置 */
function applyModesConfig(cfg) {
  var m = (cfg && cfg.modes) || {};
  enabledModes = [];
  for (var key in modesMeta) {
    var on = (typeof m[key] === 'boolean') ? m[key] : modesMeta[key].enabled;
    modesMeta[key].enabled = on;
    if (on) enabledModes.push(key);
  }
  if (enabledModes.indexOf('action') < 0) enabledModes.unshift('action'); // 动作模式始终最低保留
  return enabledModes;
}
function isModeEnabled(modeKey) { return enabledModes.indexOf(modeKey) >= 0; }
function modeEnabledAndDefault(modeKey) { return isModeEnabled(modeKey); }

/** Map<globalIdx, {action: string, label: string}> -- action bindings only */
let bindings = new Map();
/** Map<globalIdx, {concept: string, philosopher: string, label: string}> -- vocab bindings only */
let vocabBindings = new Map();
/** Map<globalIdx, {word: string, category: string, label: string}> -- interact bindings only */
let interactBindings = new Map();
/** Map<globalIdx, {action: string, label: string, category: string}> -- emacs 快捷键绑定 (独立槽位) */
let emacsBindings = new Map();
/** Map<globalIdx, {action: string, label: string, category: string}> -- 安卓(主板)快捷键绑定 (独立槽位, 经 WiFi 送板执行) */
let boardBindings = new Map();
/** 安卓快捷分类库 (预置常用: 打开应用/上下/回车/回到主界面/打开设置…) */
let BOARD_CATEGORIES = [
  { name: '系统', items: [
    { action: 'Home', label: '回到主界面 (Home)' },
    { action: 'Back', label: '返回' },
    { action: 'Menu', label: '菜单（最近应用）' },
    { action: 'Return', label: '回车 / 确认' },
    { action: '/sh /data/local/tmp/scroll.sh down 5', label: '下 (滚轮下/下一屏)' },
    { action: '/sh /data/local/tmp/scroll.sh up 5', label: '上 (滚轮上/上一屏)' },
    { action: 'Tab', label: 'Tab 切换焦点' },
  ]},
  { name: '打开桌面应用', items: [
    { action: '/am start -n com.example.webaccess/.MainActivity', label: '打开桌面应用1 (webaccess)' },
    { action: '/am start -n com.android.chrome/com.google.android.apps.chrome.Main', label: '打开桌面应用2 (Chrome)' },
    { action: '/am start -n com.android.settings/.Settings', label: '打开桌面应用3 (设置)' },
    { action: '/am start -n com.amaze.filemanager/.ui.activities.MainActivity', label: '打开桌面应用4 (文件管理)' },
    { action: '/am start -n com.example.popmaster7/com.example.bubblemaster.MainActivity', label: '打开桌面应用5 (视频弹窗)' },
    { action: '/am start -n com.ss.android.ugc.aweme.mobile/com.ss.android.ugc.aweme.splash.SplashActivity', label: '打开 抖音' },
    { action: '/am start -n com.android.launcher3/.uioverrides.QuickstepLauncher', label: '回到桌面 (launcher)' },
  ]},
  { name: '鼠标/触控', items: [
    { action: '/input tap 960 540', label: '模拟鼠标左键 (屏幕中心点击)' },
    { action: '/input tap 960 200', label: '鼠标左键·顶部' },
    { action: '/input tap 960 800', label: '鼠标左键·底部' },
    { action: '/input swipe 960 540 960 540 1200', label: '长按 (800ms)' },
    { action: '/input swipe 960 800 960 300 200', label: '向上滑动 (列表)' },
    { action: '/input swipe 960 300 960 800 200', label: '向下滑动 (列表)' },
    { action: '/input keyevent 23', label: '模拟选中/点击 (DPAD中键)' },
  ]},
];
/** 用户自建 安卓 标签: [{name, items:[{action,label}]}] */
let customBoardCategories = [];
/** 安卓 tab 当前选中分类 */
let currentBoardCategory = '系统';
/** 预置绑定的常用板快捷键: seq → Android 动作 (未手动绑定时内置生效) */
const BOARD_DEFAULT_BINDINGS = [
  { seq: 'DDDD', action: 'Home', label: '回到桌面' },
  { seq: "DDDD'", action: 'Home', label: '回到主界面' },
  { seq: 'UUUU', action: 'Return', label: '回车' },
  { seq: "UUU'U'", action: '/sh /data/local/tmp/scroll.sh up 5', label: '上 (滚轮上/上一屏)' },
  { seq: "U'U'UU", action: '/sh /data/local/tmp/scroll.sh down 5', label: '下 (滚轮下/下一屏)' },
  { seq: "U'UUU", action: 'Back', label: '返回' },
  // 新增常用: 选中 / 鼠标左键 / 打开桌面应用
  { seq: "U'UU'U", action: '/input keyevent 23', label: '选中 (DPAD中键)' },
  { seq: "UU'UU'", action: '/input tap 960 540', label: '鼠标左键 (中心点击)' },
  { seq: "UU'U'U", action: '/am start -n com.example.webaccess/.MainActivity', label: '打开桌面应用1' },
  { seq: "UUU'U", action: '/am start -n com.android.chrome/com.google.android.apps.chrome.Main', label: '打开桌面应用2 (Chrome)' },
  { seq: 'UUUU\u0027', action: '/am start -n com.android.settings/.Settings', label: '打开桌面应用3 (设置)' },
  { seq: "UU'UU", action: '/am start -n com.amaze.filemanager/.ui.activities.MainActivity', label: '打开桌面应用4 (文件)' },
  { seq: "U'U'U'U'", action: '/am start -n com.ss.android.ugc.aweme.mobile/com.ss.android.ugc.aweme.splash.SplashActivity', label: '打开抖音' },
];
/** 初始化: 若 boardBindings 为空则灌入预置常用板快捷键 */
function seedBoardDefaults() {
  if (boardBindings.size > 0 || typeof getIndexFromSequence !== 'function') return;
  BOARD_DEFAULT_BINDINGS.forEach(function(b) {
    var idx = getIndexFromSequence(b.seq.split(''));
    if (idx >= 0 && !boardBindings.has(idx)) boardBindings.set(idx, { action: b.action, label: b.label, category: '系统' });
  });
  refreshBoundSets && refreshBoundSets();
}
/** Emacs 快捷键分类库 (来自 ~/.emacs.d 解析, GET /emacs-keys) */
let emacsLibrary = [];
/** 用户自建 Emacs 标签: [{name, items:[{action,label}]}] (可拖到槽位绑定) */
let customEmacsCategories = [];
/** Emacs tab 当前选中分类 */
let currentEmacsCategory = '全部';

// 动作模式 "Emacs" 分类的快捷键 → 作为 Emacs 模式默认分类 (拷贝, 不动动作模式)
function getActionEmacsItems() {
  if (typeof actionLibrary !== 'undefined' && actionLibrary && actionLibrary.length) {
    var libCat = actionLibrary.find(function(c) { return c.name === 'Emacs'; });
    if (libCat) return (libCat.items || []).map(function(it) { return { action: it.action, label: it.label }; });
  }
  return PREDEFINED_ACTIONS
    .filter(function(a) { return a.category === 'Emacs'; })
    .map(function(a) { return { action: a.action, label: a.label }; });
}
// Emacs 模式完整库 = 默认 "Emacs" 分类 (动作库拷贝) + ~/.emacs.d 解析分类 + 用户自建标签
function getMergedEmacsLibrary() {
  var items = getActionEmacsItems();
  var cats = [];
  if (items.length) cats.push({ name: 'emacs-动作', label: 'Emacs', items: items });
  var lib = cats.concat(emacsLibrary || []);
  customEmacsCategories.forEach(function(c) {
    lib.push({ name: c.name, label: c.name, items: c.items || [], _custom: true });
  });
  return lib;
}
/** Set of action strings currently bound */
let boundActions = new Set();
/** Set of vocab concepts currently bound */
let boundVocabConcepts = new Set();
/** Set of emacs key strings currently bound */
let boundEmacsActions = new Set();
/** Current gesture interpretation mode: 'action' | 'vocab' | 'interact' | 'emacs' */
let currentMode = 'action';
let prevModeBeforeSlot = 'action';  // 槽位模式作为子模式: 记住进入前的模式, 退出时恢复
// 已知系统命令 (handleSystemCommand 能处理的)。非此列表的 !xxx 是脚本/其它, 不拦截
const SYS_COMMANDS = ['!toggleVocabMode','!vocabCompare','!vocabConnect','!vocabAssociate','!vocabSwap','!vocabSwapMode','!vocabClear','!gridRepeat','!repeatLast','!orchestrate','!toggleBindMode','!toggleExpandAll','!toggleSlotMode','!toggleSingleMode','!toggleQuickBind','!soulInject','!backToAction','!toggleActionMode','!toggleInteractMode','!toggleEmacsMode','!toggleBoardMode','!toggleBlindMode','!toggleRecordMode','!speakState','!readPage','!saveConfig','!disconnect-cube','!reconnect-cube','!toggleWinMode'];
let lastActionKey = null;       // 最后执行的动作 (单键模式用)
let lastActionLabel = "";       // 最后执行的动作标签
let lastSingleMove = null;      // 单键模式上一次转动 (RR' 退出检测)
let blindMode = false;          // 盲人模式: 语音提示开关
/** Currently selected vocab concepts in vocab mode */
let vocabSelectedSlots = [];
let vocabSwapMode = false;  // 交换模式: 转A → 转B 自动交换
// vocabSelectedSlots entries: { globalIdx, concept, philosopher, label, seq }
/** Three.js sprites for concept display on cube */
let conceptSprites = [];
/** Three.js group for persistent vocab face labels */
let vocabFaceGroup = null;
// ---- Grid mode state ----
/** Accumulated grid selection components: up to 3 (zone, slot, quadrant) */
let gridSelection = [];
/** Last executed grid coordinate code (for repeat clicks) */
let lastGridCode = '';
/** Last dispatched action string (for action mode repeat) */
let lastAction = '';

// ---- Bind Mode (3-gesture binding) ----
const BIND_PHASE = {
  IDLE: -1, CATEGORY: 0, ACTION: 1, SLOT: 2, CONFIRM: 3
};
let bindMode = {
  active: false,
  phase: BIND_PHASE.IDLE,
  action: null, label: null,
  categoryIdx: 0, selectedCategory: null, actionPage: 0,
  actionPageMem: {},   // 每个类别记住上次翻到的页码 (快绑提速)
  targetSlot: -1, targetSeq: null,
  timer: null
};
// 槽位模式里选中的目标槽位 (globalIdx + seq): 供绑定模式直接使用, 免去再选槽位
let bindTargetSlotPinned = -1;
let bindTargetSeqPinned = null;
let quickBindMode = true;   // 快绑模式(默认开): 选完槽位自动绑定, 跳过确认。!toggleQuickBind 可关
let recordMode = false;     // 录入模式: 创建策略/交互快捷键
let recordType = 'vocab';   // 录入类型: 'vocab' | 'interact'
let recordTargetSlot = -1;  // 录入目标槽位 (globalIdx)
// Custom user-added tags & items (persisted to config.json)
let customCategories = [];      // [{name: '生活', items: [{action, label}]}]
let actionLibrary = null;       // config.actionLibrary 提供时优先 (全部动作库可编辑)
let customPhilosophers = [];    // [{name: '生活', items: [{concept, desc}]}]
// Vocab library state
let customInteractWords = [];   // user-added interact words [{word, category}]
let currentTab = 'action';              // 'action' | 'vocab' | 'interact' | 'image'
let currentVocabPhilosopher = '全部';    // philosopher name filter
let currentInteractCategory = '全部';      // interact category filter
// Image/script library state
let imageFiles = [];      // list of image filenames
let shellFiles = [];      // list of shell script filenames
// Loaded config.json (for defaultMac etc.)
let appConfig = null;
let currentSearch = '';
let currentCategory = '全部';
