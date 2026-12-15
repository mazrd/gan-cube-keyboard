/**
 * config-loader.js — 配置管理
 * =========================================
 * Node.js only. 读取/验证/热重载 config.json。
 */

const fs = require('fs');
const path = require('path');

// ================================================================
// 1. 配置加载
// ================================================================

const CONFIG_PATH = path.join(__dirname, '..', 'config.json');

/**
 * 加载 config.json
 * @returns {{ config: object, raw: string|null }}
 */
function loadConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const config = JSON.parse(raw);
    return { config, raw };
  } catch (e) {
    console.warn(`[CONFIG] Failed to load ${CONFIG_PATH}: ${e.message}`);
    return { config: {}, raw: null };
  }
}

/**
 * 安全获取配置值 (带默认值)
 */
function getGestures(config) {
  return config.gestures || [];
}

function getMac(config) {
  return config.mac || config.defaultMac || '';
}

function getChordSize(config, defaultSize) {
  return config.gestureChordSize || defaultSize || 4;
}

function getChordTimeout(config, defaultMs) {
  return config.gestureTimeoutMs || defaultMs || 800;
}

function getCustomCategories(config) {
  return config.customCategories || [];
}

function getCustomPhilosophers(config) {
  return config.customPhilosophers || [];
}

// ================================================================
// 2. 配置监视 (热重载)
// ================================================================

/**
 * 监听 config.json 变化
 * @param {function} onChange - 变化回调: (config, raw) => void
 * @returns {fs.FSWatcher}
 */
function watchConfig(onChange) {
  const watcher = fs.watch(CONFIG_PATH, (eventType) => {
    if (eventType === 'change') {
      setTimeout(() => {
        const result = loadConfig();
        if (result.config && onChange) {
          onChange(result.config, result.raw);
        }
      }, 200);
    }
  });
  return watcher;
}

// ================================================================
// 3. 手势映射构建
// ================================================================

/**
 * 从 config 构建手势映射表
 * @param {object} config
 * @returns {object} { "UUUU": { action, label }, ... }
 */
function buildGestureMap(config) {
  const gestures = getGestures(config);
  const map = {};
  for (const g of gestures) {
    const key = Array.isArray(g.sequence) ? g.sequence.join('') : g.sequence;
    if (key && g.action) {
      map[key] = { action: g.action, label: g.label || '' };
    }
  }
  return map;
}

// ================================================================
// 4. 公开 API
// ================================================================

module.exports = {
  CONFIG_PATH,
  loadConfig,
  getGestures,
  getMac,
  getChordSize,
  getChordTimeout,
  getCustomCategories,
  getCustomPhilosophers,
  watchConfig,
  buildGestureMap,
};
