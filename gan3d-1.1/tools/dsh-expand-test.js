// 测试: 插件 client.js ④b 「切换会话后默认展开本页」
//   node tools/dsh-expand-test.js
const fs = require('fs');
const path = require('path');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const log = (...a) => console.log(...a);
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'gan3d-dsh-plugin', 'client.js'), 'utf8');
  let def = null;
  global.window = {
    __ModuleLoader__: { load(d) { def = d; } },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    addEventListener() {}, removeEventListener() {},
    location: { reload() {} },
  };
  global.document = { addEventListener() {}, removeEventListener() {}, querySelectorAll() { return []; } };
  global.WebSocket = function () { this.close = () => {}; this.addEventListener = () => {}; };
  const reportCalls = [];
  global.fetch = async (url, opts) => {
    try {
      if (typeof url === 'string' && url.indexOf('/api/dsh/current') >= 0) {
        reportCalls.push(JSON.parse((opts && opts.body) || '{}').sessionId);
      }
    } catch (e) {}
    return { ok: true, json: async () => ({}) };
  };
  (0, eval)(src);
  if (!def || !def.factory) { console.log('FAIL load'); process.exit(1); }
  const React = { createElement() { return null; }, useEffect() {}, useRef(v) { return { current: v }; }, useState(v) { return [v, () => {}]; } };
  const mod = def.factory((name) => { if (name === 'react') return React; throw new Error('unknown require ' + name); });

  let ready = false, openCalls = 0, openedKind = '', cur = 'session-a';
  let subs = [];
  const mounted = {
    getSnapshot() { return cur; },
    subscribe(cb) { subs.push(cb); return () => { subs = subs.filter(x => x !== cb); }; },
  };
  const setMounted = (v) => { cur = v; subs.forEach(cb => { try { cb(); } catch (e) {} }); };
  const disposers = [];
  const ctx = {
    effect(fn, label) {
      try { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; }
      catch (e) { console.log('[EFFECT-ERR]', label, e && e.message); }
    },
    slots: { inject(n, fn) { return fn && fn(); }, register() { return () => {}; } },
    sidebarRightTabs: { register() { return () => {}; } },
    sidebarRight: {
      openTab(kind) {
        if (!ready) throw new Error('sidebarRight: no session surface is mounted');
        openCalls++; openedKind = kind; return true;
      },
      mounted,
    },
    locale: { register() {}, bind() { return (k) => k; } },
    get() { return undefined; },
  };
  mod.apply(ctx);
  await sleep(150);

  ready = true;
  await sleep(700);
  const afterReady = openCalls;
  const reportedInit = reportCalls.slice();
  log('initial(ready) openCalls =', afterReady, '(期望 1); report =', JSON.stringify(reportedInit));

  setMounted('session-b');
  ready = false; setTimeout(() => { ready = true; }, 150);
  await sleep(900);
  const afterB = openCalls;
  const reportedB = reportCalls.slice();
  log('switch→B openCalls =', afterB, '(期望 2); report =', JSON.stringify(reportedB));

  setMounted(undefined);
  await sleep(600);
  const afterUndef = openCalls;
  const reportAfterUndef = reportCalls.length;
  log('switch→(none) openCalls =', afterUndef, '(期望 2)');

  setMounted('session-a');
  await sleep(600);
  const afterA = openCalls;
  const reportedA = reportCalls.slice();
  log('switch→A openCalls =', afterA, '(期望 3); report =', JSON.stringify(reportedA));

  await sleep(1600);   // 多等一个轮询周期: 同一会话不应重复 openTab
  const afterPoll = openCalls;
  log('same session poll openCalls =', afterPoll, '(期望 3)');

  const okReport = reportedInit.indexOf('session-a') >= 0 &&
    reportedB.indexOf('session-b') >= 0 &&
    reportAfterUndef === 2 && reportCalls.length === 3 &&
    reportedA.filter(x => x === 'session-a').length >= 2;
  const ok = afterReady === 1 && afterB === 2 && afterUndef === 2 && afterA === 3 && afterPoll === 3 &&
    openedKind === 'gan-cube' && okReport;
  log('report check =', okReport);
  console.log(ok ? 'PASS' : 'FAIL');
  process.exit(ok ? 0 : 1);
})();
