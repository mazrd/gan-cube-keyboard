/**
 * @local/gan-cube-keyboard — Client 半区
 * =====================================
 * 🪟 屏幕中央半透明浮窗 (不再占 DSH 右侧边栏):
 *   ① ctx.slots 「shell.overlay」挂全屏浮层: 中央面板 (半透明) + iframe 控制页, 默认隐藏 (首次显示才建 iframe)
 *   ② 魔方手势 R'R+8 → 服务端广播 nav ev='toggle-overlay' → 本客户端 WS 收到后 显示/隐藏 浮层
 *   ③ 会话切换不再 openTab; 仍把当前 sessionId 上报 /api/dsh/current (常用信息「当前会话」用)
 *   ④ 焦点交还 (postMessage release-focus) 保持原样
 */
window.__ModuleLoader__.load({
  id: '@local/gan-cube-keyboard',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useRef, useState } = React;

    const ID = '@local/gan-cube-keyboard/tab';
    const KIND = 'gan-cube';
    const BASE = 'http://127.0.0.1:8765';
    const PAGE = BASE + '/binder.html';

    const NS = 'ganCubeKeyboard';
    const DICT = {
      zh: {
        title: '魔方键盘',
        reload: '刷新页面',
        hide: '隐藏 (手势 R\'R+8)',
      },
      en: {
        title: 'Cube keyboard',
        reload: 'Reload page',
        hide: 'Hide (gesture R\'R+8)',
      },
    };

    function makeT(ctx) {
      try {
        if (ctx && ctx.locale && typeof ctx.locale.bind === 'function') {
          ctx.locale.register(NS, DICT);
          const bound = ctx.locale.bind(NS);
          if (typeof bound === 'function') return bound;
        }
      } catch (e) {}
      const lang = (typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '')) ? 'zh' : 'en';
      const d = DICT[lang] || DICT.en;
      return (k) => (k in d ? d[k] : k);
    }

    /** 指南入口图标: 3x3 魔方面 (小尺寸胶囊) */
    function CubeGlyph(props) {
      const size = (props && props.size) || 16;
      return h('svg', Object.assign({}, props, {
        viewBox: '0 0 36 36', width: size, height: size,
        'aria-hidden': true, style: { display: 'block', flexShrink: 0 },
      }),
        h('rect', { x: 1, y: 1, width: 34, height: 34, rx: 7, fill: '#1a1a2e' }),
        h('rect', { x: 5, y: 5, width: 7.2, height: 7.2, rx: 1.5, fill: '#f4f6f9' }),
        h('rect', { x: 14.4, y: 5, width: 7.2, height: 7.2, rx: 1.5, fill: '#00d4ff' }),
        h('rect', { x: 23.8, y: 5, width: 7.2, height: 7.2, rx: 1.5, fill: '#f2857e' }),
        h('rect', { x: 5, y: 14.4, width: 7.2, height: 7.2, rx: 1.5, fill: '#7fce9a' }),
        h('rect', { x: 14.4, y: 14.4, width: 7.2, height: 7.2, rx: 1.5, fill: '#f6df6f' }),
        h('rect', { x: 23.8, y: 14.4, width: 7.2, height: 7.2, rx: 1.5, fill: '#7fb3f0' }),
        h('rect', { x: 5, y: 23.8, width: 7.2, height: 7.2, rx: 1.5, fill: '#f7a35c' }),
        h('rect', { x: 14.4, y: 23.8, width: 7.2, height: 7.2, rx: 1.5, fill: '#ef5350' }),
        h('rect', { x: 23.8, y: 23.8, width: 7.2, height: 7.2, rx: 1.5, fill: '#ff5800' }));
    }

    /** 状态点: success / danger / muted (语义色 token 优先, 字面色兜底) */
    function Dot(kind) {
      const color = kind === 'ok' ? 'var(--dsw-alias-color-success, #3ec46d)'
        : kind === 'bad' ? 'var(--dsw-alias-color-danger, #ef5350)'
        : 'rgba(128,128,140,.6)';
      return h('i', { style: { display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: color, marginRight: 6, flexShrink: 0 } });
    }

    /** 浮窗开关 + 外观设置 (物理屏幕中央, 透明背景只显示 3D 魔方) — 手势 R'R+8 经服务端 WS nav ev='toggle-overlay' 切换 */
    const OV = {
      visible: false,
      size: 0.34,      // 缩放: 相对 760×780 基准 (1/3 ≈ 0.333)
      opacity: 0.88,   // 透明度
      subs: new Set(),
      cfgSubs: new Set(),
      set(v) {
        const nv = !!v;
        if (OV.visible === nv) return;
        OV.visible = nv;
        OV.subs.forEach((fn) => { try { fn(nv); } catch (e) {} });
      },
      toggle() { OV.set(!OV.visible); },
      setCfg(size, opacity) {
        var ch = false;
        if (typeof size === 'number' && isFinite(size)) { var s1 = Math.min(1.5, Math.max(0.1, size)); if (s1 !== OV.size) { OV.size = s1; ch = true; } }
        if (typeof opacity === 'number' && isFinite(opacity)) { var o1 = Math.min(1, Math.max(0.1, opacity)); if (o1 !== OV.opacity) { OV.opacity = o1; ch = true; } }
        if (ch) OV.cfgSubs.forEach((fn) => { try { fn(); } catch (e) {} });
      },
      subscribe(fn) {
        OV.subs.add(fn);
        try { fn(OV.visible); } catch (e) {}
        return () => { try { OV.subs.delete(fn); } catch (e) {} };
      },
      subscribeCfg(fn) {
        OV.cfgSubs.add(fn);
        try { fn(); } catch (e) {}
        return () => { try { OV.cfgSubs.delete(fn); } catch (e) {} };
      },
    };
    try { window.__ganCubeOverlay = OV; } catch (e) {}   // 调试: window.__ganCubeOverlay.toggle()

    /** 🪟 浮窗 — 物理屏幕中央, 透明背景只显示 3D 魔方 (iframe 加载 binder.html?ov=1: 无边框/无标题栏/无按钮面板);
     *  手势 R'R+8 显示/隐藏; 隐藏时 display:none → iframe 暂停渲染, 省 CPU/内存。
     *  尺寸/透明度由服务端 /api/overlay/settings (后台管理面板可调) + WS ev='overlay-settings' 实时生效。
     *  需要设置参数 → 看完整网页 http://127.0.0.1:8765/binder.html (带按钮面板)。 */
    function CubeOverlay() {
      const [visible, setVisible] = useState(OV.visible);
      const [render, setRender] = useState(OV.visible);
      const [booted, setBooted] = useState(false);
      const [, bumpCfg] = useState(0);
      const [off, setOff] = useState([0, 0]);
      const rootRef = useRef(null);
      const offRef = useRef([0, 0]);

      useEffect(() => OV.subscribe(setVisible), []);
      useEffect(() => OV.subscribeCfg(() => bumpCfg(n => n + 1)), []);

      // 📍 对齐「物理屏幕中央」: DSH 的 shell.overlay 容器可能只在主内容列里 (不是整个窗口) →
      //    用根元素的实际矩形中心算: 屏幕可用区中心(换算到 viewport 坐标) − 根元素当前中心
      useEffect(() => {
        const upd = () => {
          try {
            const el = rootRef.current;
            if (!el) return;
            const prev = offRef.current;
            const r = el.getBoundingClientRect();
            const curCx = r.left + r.width / 2 - prev[0];   // 去掉此前 translate 的布局中心
            const curCy = r.top + r.height / 2 - prev[1];
            const s = window.screen || {};
            const sw = s.availWidth || s.width || window.innerWidth;
            const sh = s.availHeight || s.height || window.innerHeight;
            const wx = (typeof window.screenX === 'number') ? window.screenX : (window.screenLeft || 0);
            const wy = (typeof window.screenY === 'number') ? window.screenY : (window.screenTop || 0);
            const tx = (s.availLeft || 0) + sw / 2 - wx;
            const ty = (s.availTop || 0) + sh / 2 - wy;
            const nx = Math.round(tx - curCx), ny = Math.round(ty - curCy);
            if (nx !== prev[0] || ny !== prev[1]) { offRef.current = [nx, ny]; setOff([nx, ny]); }
          } catch (e) {}
        };
        upd();
        window.addEventListener('resize', upd);
        const timer = setInterval(upd, 2000);   // 窗口被拖动时 resize 不一定触发 → 轮询
        return () => { clearInterval(timer); window.removeEventListener('resize', upd); };
      }, [booted]);

      useEffect(() => {
        if (visible) {
          setBooted(true);
          setRender(true);
          return;
        }
        const t = setTimeout(() => setRender(false), 180);   // 淡出结束后再 display:none (iframe 停止 rAF)
        return () => clearTimeout(t);
      }, [visible]);

      if (!booted && !visible) return null;   // 从未显示过 → 完全不渲染 (不加载 iframe)

      const ovW = Math.round(760 * OV.size);
      const ovH = Math.round(780 * OV.size);

      return h('div', {
        ref: rootRef,
        id: 'gan-cube-overlay-root',
        'data-open': visible ? '1' : '0',
        style: {
          position: 'fixed', inset: 0, display: render ? 'flex' : 'none',
          alignItems: 'center', justifyContent: 'center',
          pointerEvents: 'none', opacity: visible ? 1 : 0, transition: 'opacity .16s ease',
          transform: 'translate(' + off[0] + 'px,' + off[1] + 'px)',
        },
      }, h('div', {
        id: 'gan-cube-overlay-panel',
        style: {
          pointerEvents: 'auto',
          width: 'min(' + ovW + 'px, 92vw)', height: 'min(' + ovH + 'px, 88vh)',
          display: 'flex', flexDirection: 'column',
          border: 'none', outline: 'none', background: 'transparent', boxShadow: 'none',
          overflow: 'hidden', borderRadius: 0,
          opacity: OV.opacity,   // 可调透明度 (背景完全透明: 只剩 3D 魔方本身)
        },
      },
        h('iframe', {
          key: 'ov',
          src: PAGE + '?ov=1',
          title: 'GAN cube keyboard (3D only)',
          allowTransparency: 'true',
          style: { flex: 1, width: '100%', height: '100%', minHeight: 0, border: 'none', background: 'transparent', display: 'block' },
        }),
      ));
    }

    let T = (k) => k;   // apply 时替换为真正的翻译函数

    return {
      inject: ['slots', 'sidebarRight', 'locale'],
      apply(ctx) {
        T = makeT(ctx);

        // ① 不再注册侧边栏 tab / 不再 openTab — 改成 shell.overlay 全屏浮层里的中央半透明面板
        //    (shell.overlay 是框架级浮层, 点击穿透; 面板自己 opt-in pointer-events)
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register(
          { name: 'shell.overlay', id: 'gan-cube-overlay', order: 100, label: () => T('title') },
          CubeOverlay,
        )), 'gan-cube: overlay slot');

        // ③ 🎯 焦点交还: 魔方页点完(非编辑区域)会把焦点还给对话框
        //     iframe 与本页跨源 → 只能靠 postMessage; 这里记住「进 iframe 之前」那个输入框再还原,
        //     这样 RR'+1 之类的快捷键/文本能直接落进输入框, 不用先点一下输入框。
        ctx.effect(() => {
          let lastText = null;
          const isTextTarget = (el) => {
            if (!el || el === document.body || !el.tagName) return false;
            const tag = el.tagName.toLowerCase();
            if (tag === 'textarea') return true;
            if (tag === 'input') {
              const ty = (el.getAttribute('type') || 'text').toLowerCase();
              return ['text', 'search', 'url', 'email', 'password', 'number', 'tel'].indexOf(ty) >= 0;
            }
            return !!(el.isContentEditable ||
              (el.getAttribute && el.getAttribute('contenteditable') === 'true'));
          };
          const track = (e) => {
            if (!e.target || e.target.tagName === 'IFRAME') return;  // 焦点落进 iframe 本身 → 不算
            if (isTextTarget(e.target)) lastText = e.target;
          };
          const restore = () => {
            // ① 上次记下的输入框 (最准)
            if (lastText && lastText.isConnected && typeof lastText.focus === 'function') {
              try { lastText.focus(); } catch (e) {}
              if (document.activeElement === lastText) return true;
            }
            // ② 兜底: 按常见选择器找对话框 —— 跳过隐藏/过小的元素, 并确认 focus 真的生效
            //    (以前只 focus 不看结果, 焦点没落上时打字就打到别处了)
            const sels = [
              '[contenteditable="true"]', '[contenteditable=""]',
              '[role="textbox"]', '.ProseMirror', '[data-slate-editor]',
              'textarea', 'input[type="text"]', 'input[type="search"]'
            ];
            for (let i = 0; i < sels.length; i++) {
              const els = document.querySelectorAll(sels[i]);
              for (let k = 0; k < els.length; k++) {
                const el = els[k];
                if (!el || typeof el.focus !== 'function') continue;
                const r = el.getBoundingClientRect();
                if (r.width < 40 || r.height < 10) continue;      // 隐藏/极小 → 不是对话框
                try { el.focus(); } catch (e) {}
                if (document.activeElement === el) { lastText = el; return true; }
              }
            }
            return false;
          };
          // 🎯 共用的"焦点到 DSH"入口: 服务端 WS 广播 {type:'dsh-focus'} → 这里 restore() 把焦点落回输入框
          try { window.__ganCubeRestoreFocus = restore; } catch (e) {}
          const onMsg = (e) => {
            if (e.origin !== BASE) return;                    // 只认我们自己的魔方服务
            if (!e.data || e.data.type !== 'gan-cube:release-focus') return;
            restore();
          };
          document.addEventListener('focusin', track, true);
          window.addEventListener('message', onMsg);
          return () => {
            document.removeEventListener('focusin', track, true);
            window.removeEventListener('message', onMsg);
          };
        }, 'gan-cube: focus relay');

        // ③b 会话循环切换: 魔方服务 /api/dsh/cycle → WS 广播 {type:'dsh-cycle',dir} → 这里调 DSH 的
        //     uiWorkspace.openSession(sessionId)。"最近会话" = /api/dsh/sessions 按 mtime 降序, 首尾循环。
        ctx.effect(() => {
          let closing = false;
          let socket = null;
          let retryTimer = 0;

          const readCurrent = () => {
            try {
              const raw = window.localStorage.getItem('dsh.sessions.current');
              if (!raw) return '';
              const v = JSON.parse(raw);
              const sid = (v && (v.sessionId
                || (v.value && v.value.sessionId)
                || (v.current && v.current.sessionId))) || '';
              return (typeof sid === 'string' && /^session-/.test(sid)) ? sid : '';
            } catch (e) { return ''; }
          };

          const openById = (sid) => {
            if (!sid || typeof sid !== 'string') return;
            let uw = null;
            try {
              uw = (typeof ctx.get === 'function') ? ctx.get('uiWorkspace') : null;
              if (!uw) uw = ctx.uiWorkspace;
            } catch (e) { uw = null; }
            if (uw && typeof uw.openSession === 'function') {
              try { uw.openSession(sid); return; } catch (e) {}
            }
            // 兜底: 与 dsh 网页 open 操作同法 (写当前会话 + 重载)
            try {
              window.localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: sid }));
              window.location.reload();
            } catch (e) {}
          };

          const cycle = (dir) => {
            fetch(BASE + '/api/dsh/sessions', { cache: 'no-store' })
              .then((r) => r.json())
              .then((data) => {
                const all = [];
                for (const f of (data && data.folders) || []) {
                  for (const s of (f && f.sessions) || []) all.push(s);
                }
                all.sort((a, b) => (b.created || 0) - (a.created || 0));
                if (!all.length) return;
                // 只在"最近 20 个会话"里循环 (按最近活动 mtime 降序), 免得要转 160 次才绕回来
                const MAX_RECENT = 20;
                const recent = all.slice(0, MAX_RECENT);
                const cur = readCurrent();
                let idx = -1;
                for (let i = 0; i < recent.length; i++) { if (recent[i].id === cur) { idx = i; break; } }
                const step = dir === 'prev' ? -1 : 1;
                const target = idx < 0
                  ? (dir === 'prev' ? recent[recent.length - 1] : recent[0])
                  : recent[(idx + step + recent.length) % recent.length];
                if (!target || target.id === cur) return;
                openById(target.id);
              })
              .catch(() => {});
          };

          // 🎚 浮窗外观设置 (尺寸/透明度) — 进页面先取一次; 之后靠 WS overlay-settings 实时推送
          try {
            fetch(BASE + '/api/overlay/settings').then(r => r.json()).then(j => { if (j && j.ok) OV.setCfg(j.size, j.opacity); }).catch(() => {});
          } catch (e) {}

          const connect = () => {
            if (closing) return;
            try {
              socket = new WebSocket('ws://127.0.0.1:8765/ws');
            } catch (e) {
              retryTimer = setTimeout(connect, 5000);
              return;
            }
            socket.onmessage = (ev) => {
              try {
                const m = JSON.parse(ev.data);
                if (m && m.type === 'dsh-cycle') cycle(m.dir === 'prev' ? 'prev' : 'next');
                else if (m && m.type === 'dsh-open' && typeof m.id === 'string' && /^session-/.test(m.id)) openById(m.id);
                else if (m && m.type === 'dsh-focus') { try { if (typeof window.__ganCubeRestoreFocus === 'function') window.__ganCubeRestoreFocus(); } catch (e) {} }   // 🎯 焦点到 DSH 输入框
                // 🪟 手势 R'R+8 → toggle-overlay: 现在由「系统悬浮窗」overlay_window.py (独立进程, WS 监听) 显示/隐藏;
                //    DSH 页面里不再显示浮窗 (OV 保留仅作调试: window.__ganCubeOverlay.toggle())
                else if (m && m.type === 'nav' && m.ev === 'overlay-settings') OV.setCfg(m.size, m.opacity);   // 面板调尺寸/透明度 → 实时生效
              } catch (e) {}
            };
            socket.onclose = () => { if (!closing) retryTimer = setTimeout(connect, 5000); };
            socket.onerror = () => { try { socket.close(); } catch (e) {} };
          };
          connect();
          return () => {
            closing = true;
            try { clearTimeout(retryTimer); } catch (e) {}
            try { socket && socket.close(); } catch (e) {}
          };
        }, 'gan-cube: session cycle');

        // ④b 📍 当前会话上报 (常用信息里的「当前会话」读它) — 浮窗版不再碰侧边栏:
        //     只监听「屏幕上的会话」ctx.sidebarRight.mounted 变化来记下 sessionId 并 POST /api/dsh/current,
        //     不调用 openTab / toggleExpanded (侧边栏彻底不显示魔方键盘)
        ctx.effect(() => {
          let last = undefined;
          let lastReport = 0;
          const timers = [];
          let polling = 0;
          let mounted = null;
          try { mounted = ctx.sidebarRight && ctx.sidebarRight.mounted; } catch (e) {}
          // 📍 把「当前会话」上报给魔方服务 (常用信息文件里的「当前会话」读它)
          const report = (sid) => {
            try {
              fetch(BASE + '/api/dsh/current', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId: sid }),
              }).catch(() => {});
            } catch (e) {}
          };
          // 🧹 旧版遗留清理: 以前自动把「魔方键盘」tab 写进了各会话的侧边栏布局 (localStorage 持久化) →
          //    新版不再注册这个 tab 类型; 这里把旧 tab 从布局里关掉, 免得侧边栏残留失效 tab / 空面板
          const cleanupOldTab = (sid) => {
            try {
              const sr = ctx.sidebarRight;
              if (!sr || !sid) return;
              const tabs = (typeof sr.tabsIn === 'function') ? sr.tabsIn(sid) : null;
              if (Array.isArray(tabs)) {
                for (const tb of tabs) {
                  if (!tb || tb.kind !== KIND) continue;
                  try { if (typeof sr.closeIn === 'function') sr.closeIn(sid, tb.id); else sr.close(tb.id); } catch (e) {}
                }
              }
            } catch (e) {}
          };
          const check = () => {
            let sid;
            try { sid = mounted && typeof mounted.getSnapshot === 'function' ? mounted.getSnapshot() : undefined; } catch (e) {}
            if (!sid) return;
            if (sid !== last) {
              last = sid;
              lastReport = Date.now();
              cleanupOldTab(sid);
              report(sid);
            } else if (Date.now() - lastReport > 30000) {
              lastReport = Date.now();
              report(sid);      // 30s 一次: 服务重启后也能补上
            }
          };
          let unsub = null;
          try { if (mounted && typeof mounted.subscribe === 'function') unsub = mounted.subscribe(check); } catch (e) {}
          try { check(); polling = setInterval(check, 1500); } catch (e) {}
          return () => {
            try { if (typeof unsub === 'function') unsub(); } catch (e) {}
            try { clearInterval(polling); } catch (e) {}
            timers.forEach(clearTimeout);
          };
        }, 'gan-cube: expand on session switch');

        // (侧边栏自动打开逻辑已全部移除 — 现在只有手势控制的屏幕中央浮窗)
      },
    };
  },
});
