// 测试: 插件 client.js 浮窗版 (屏幕中央半透明浮窗 + 手势 UU'+1 切换; 不再占侧边栏)
//   node tools/dsh-overlay-test.js
const fs = require('fs');
const path = require('path');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'gan3d-dsh-plugin', 'client.js'), 'utf8');
  let def = null;
  const wsInstances = [];
  global.window = {
    __ModuleLoader__: { load(d) { def = d; } },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    addEventListener() {}, removeEventListener() {},
    location: { reload() {} },
  };
  global.document = { addEventListener() {}, removeEventListener() {}, querySelectorAll() { return []; } };
  function WS(u) { this.url = u; this.onmessage = null; this.onclose = null; this.onerror = null; this.close = () => {}; wsInstances.push(this); }
  global.WebSocket = WS;
  const reportCalls = [];
  global.fetch = async (url, opts) => {
    try { if (typeof url === 'string' && url.indexOf('/api/dsh/current') >= 0) reportCalls.push(JSON.parse((opts && opts.body) || '{}').sessionId); } catch (e) {}
    return { ok: true, json: async () => ({}) };
  };
  (0, eval)(src);
  if (!def || !def.factory) { console.log('FAIL load'); process.exit(1); }

  const React = { createElement(type, props, ...children) { return { type, props: props || {}, children }; }, useEffect() {}, useRef(v) { return { current: v }; }, useState(v) { return [v, () => {}]; } };
  const mod = def.factory((name) => { if (name === 'react') return React; throw new Error('unknown require ' + name); });

  let registered = null, injName = '', effectErrs = [];
  let openTabCalls = 0;
  const closedTabs = [];
  let mounted = { sid: 'session-a' };
  const ctx = {
    effect(fn) { try { fn(); } catch (e) { effectErrs.push(String(e && e.message)); } },
    slots: {
      inject(n, fn) { injName = n; return fn(); },
      register(opts, Comp) { registered = { opts, Comp }; return () => {}; },
    },
    sidebarRight: {
      openTab() { openTabCalls++; throw new Error('openTab should not be called'); },
      toggleExpanded() { openTabCalls++; },
      tabsIn(sid) { return sid === 'session-a' ? [{ id: 'tab3', kind: 'gan-cube' }, { id: 'tab1', kind: 'files' }] : []; },
      closeIn(sid, id) { closedTabs.push(sid + ':' + id); },
      mounted: { getSnapshot() { return mounted.sid; }, subscribe() { return () => {}; } },
    },
    locale: { register() {}, bind() { return (k) => k; } },
    get() { return undefined; },
  };
  mod.apply(ctx);
  await sleep(150);

  const okInject = injName === 'shell.overlay';
  const okDef = !!(registered && registered.opts && registered.opts.name === 'shell.overlay' && registered.opts.id === 'gan-cube-overlay');
  const OV = window.__ganCubeOverlay;
  const ws = wsInstances[0];
  const okWs = !!(ws && typeof ws.onmessage === 'function');
  console.log('closedTabs =', JSON.stringify(closedTabs));
  console.log('slot inject =', JSON.stringify(injName), '| def ok =', okDef, '| OV =', !!OV, '| ws =', okWs);
  console.log('effectErrs =', JSON.stringify(effectErrs), '| openTabCalls =', openTabCalls, '| reportCalls =', JSON.stringify(reportCalls.slice(0, 3)));

  // 初始隐藏
  const initialHidden = OV && OV.visible === false;
  // 手势消息 → 显示 / 隐藏
  ws.onmessage({ data: JSON.stringify({ type: 'nav', ev: 'toggle-overlay' }) });
  const after1 = OV.visible;
  ws.onmessage({ data: JSON.stringify({ type: 'nav', ev: 'toggle-overlay' }) });
  const after2 = OV.visible;
  ws.onmessage({ data: JSON.stringify({ type: 'nav', ev: 'face', nav: { face: 'U' } }) });
  const afterOther = OV.visible;
  console.log('toggle: init', initialHidden, '→', after1, '→', after2, ' | unrelated nav keeps', afterOther);

  // 用 hook 桩渲染组件 (初始隐藏 → null; 显示 → 中央半透明面板 + iframe)
  function renderComp(Comp) {
    let i = 0; const st = [];
    React.useState = (init) => { const idx = i++; if (!(idx in st)) st[idx] = init; return [st[idx], () => {}]; };
    React.useEffect = () => {};
    return Comp();
  }
  const hiddenNode = renderComp(registered.Comp);
  OV.set(true);
  const shownNode = renderComp(registered.Comp);
  let found = { root: false, panel: false, iframe: '' };
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (n.props && n.props.id === 'gan-cube-overlay-root') { found.root = true; found['data-open'] = n.props['data-open']; }
    if (n.props && n.props.id === 'gan-cube-overlay-panel') { found.panel = true; found.opacity = n.props.style && n.props.style.opacity; found.align = n.props.style; }
    if (n.type === 'iframe') found.iframe = String(n.props.src || '');
    (n.children || []).forEach(walk);
  })(shownNode);
  console.log('hidden render null =', hiddenNode === null, '| shown:', JSON.stringify({ root: found.root, panel: found.panel, dataOpen: found['data-open'], opacity: found.opacity, iframe: found.iframe.slice(0, 60) }));

  // 🪟 系统悬浮窗接管 toggle-overlay → OV 不再被手势消息切 (保持 false)
  const ok = okInject && okDef && okWs && !!OV && initialHidden && after1 === false && after2 === false && afterOther === false &&
    hiddenNode === null && found.root && found.panel && found['data-open'] === '1' && found.iframe.indexOf('/binder.html') >= 0 &&
    openTabCalls === 0 && reportCalls.indexOf('session-a') >= 0 && closedTabs.indexOf('session-a:tab3') >= 0 && closedTabs.indexOf('session-a:tab1') < 0;
  console.log(ok ? 'PASS' : 'FAIL');
  process.exit(ok ? 0 : 1);
})();
