/**
 * @local/gan-cube-keyboard — Client 半区
 * =====================================
 * 右侧边栏「魔方键盘」标签页 (keepMounted: 折叠/切会话不丢 3D 页面状态):
 *   ① ctx.sidebarRightTabs 注册页面型 tab 类型 (kind = gan-cube, 带指南入口+图标)
 *   ② sidebar.right.pane.tab 挂 body: 状态条 (轮询 /status + /ble-status) + iframe 控制页
 *   ③ 服务离线→在线跳变时自动重载 iframe (修复冷启动竞态: Host 拉起服务晚于面板挂载)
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
        guideTitle: '魔方键盘',
        guideDesc: '在侧边栏打开 GAN 魔方控制页 (3D 魔方 + 手势绑定)',
        probing: '探测中…',
        offline: '服务未启动',
        online: '服务在线',
        bleOff: 'BLE 未启用',
        connected: '已连接',
        disconnected: '未连接',
        reload: '刷新页面',
        openTab: '在浏览器打开',
        hint: '服务未运行: 稍候自动拉起 (首次可达 20s); 仍失败请运行项目里的 启动魔方键盘.bat',
      },
      en: {
        title: 'Cube keyboard',
        guideTitle: 'Cube keyboard',
        guideDesc: 'Open the GAN cube control page (3D cube + gesture binder) in the sidebar',
        probing: 'Probing…',
        offline: 'Server offline',
        online: 'Server online',
        bleOff: 'BLE disabled',
        connected: 'connected',
        disconnected: 'offline',
        reload: 'Reload page',
        openTab: 'Open in browser',
        hint: 'Server not running: it starts automatically (up to 20s); if it stays down, run the project launcher script',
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

    /** 状态条 + iframe 控制页 */
    function CubePanel() {
      // status: null=探测中 false=离线 object=在线; ble: null=未知 object=/ble-status
      const [status, setStatus] = useState(null);
      const [ble, setBle] = useState(null);
      const [nonce, setNonce] = useState(0);
      const prevOnline = useRef(undefined);

      useEffect(() => {
        let alive = true;
        const poll = async () => {
          try {
            const r = await fetch(BASE + '/status', { cache: 'no-store' });
            const d = await r.json();
            if (!alive) return;
            setStatus(d);
            try {
              const rb = await fetch(BASE + '/ble-status', { cache: 'no-store' });
              setBle(await rb.json());
            } catch (e) { setBle(null); }
          } catch (e) {
            if (alive) { setStatus(false); setBle(null); }
          }
        };
        poll();
        const tm = setInterval(poll, 5000);   // 5s (拉长: /ble-status 会触发服务端进程探测)
        return () => { alive = false; clearInterval(tm); };
      }, []);

      // 冷启动竞态修复: 离线→在线跳变时自动重载 iframe (服务刚被 Host 拉起)
      useEffect(() => {
        const online = !!(status && status.ok);
        if (online && prevOnline.current === false) setNonce(n => n + 1);
        prevOnline.current = online;
      }, [status]);

      const online = !!(status && status.ok);
      const bleState = !ble ? 'unknown' : (!ble.ganbleRunning ? 'off' : (ble.cubeConnected ? 'on' : 'bad'));
      const cubeName = (ble && ble.cubeName) || '';
      const t = T;

      const bar = {
        display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
        padding: '6px 10px', fontSize: 12,
        borderBottom: '1px solid rgba(128,128,140,.25)',
        color: 'var(--dsw-alias-text-secondary, inherit)',
        fontFamily: 'var(--dsw-alias-font-mono, monospace)',
      };
      const btn = {
        background: 'transparent', border: '1px solid rgba(128,128,140,.35)',
        borderRadius: 5, color: 'inherit', fontSize: 11, padding: '2px 8px',
        cursor: 'pointer', lineHeight: '18px',
      };
      const frame = { flex: 1, width: '100%', border: 'none', background: '#14142a', display: online ? 'block' : 'none' };
      const offlineBox = {
        flex: 1, display: online ? 'none' : 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 10,
        color: 'var(--dsw-alias-text-secondary, #889)', fontSize: 13, padding: 20, textAlign: 'center',
      };

      const srvLabel = status == null ? t('probing') : (online ? t('online') + ' · 8765' : t('offline'));
      const srvDot = status == null ? Dot('muted') : Dot(online ? 'ok' : 'bad');
      let bleDot, bleLabel;
      if (bleState === 'on') { bleDot = Dot('ok'); bleLabel = (cubeName.slice(0, 14) || 'cube'); }
      else if (bleState === 'bad') { bleDot = Dot('bad'); bleLabel = t('disconnected'); }
      else if (bleState === 'off') { bleDot = Dot('muted'); bleLabel = t('bleOff'); }
      else { bleDot = null; bleLabel = ''; }

      return h('div', { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
        h('div', { style: bar },
          h('span', { style: { display: 'inline-flex', alignItems: 'center' } }, srvDot, srvLabel),
          bleDot ? h('span', { style: { display: 'inline-flex', alignItems: 'center' } }, bleDot, bleLabel) : null,
          h('span', { style: { marginLeft: 'auto', display: 'inline-flex', gap: 6 } },
            h('button', { style: btn, onClick: () => setNonce(n => n + 1), title: t('reload'), 'aria-label': t('reload') }, '⟳'),
            h('button', { style: btn, onClick: () => { try { window.open(PAGE, '_blank'); } catch (e) {} }, title: t('openTab'), 'aria-label': t('openTab') }, '↗'),
          ),
        ),
        h('iframe', { key: 'f' + nonce, src: PAGE + (nonce ? '?r=' + nonce : ''), style: frame, title: 'GAN cube keyboard' }),
        h('div', { style: offlineBox },
          h('div', null, '🧊'),
          h('div', null, t('hint')),
        ),
      );
    }

    let T = (k) => k;   // apply 时替换为真正的翻译函数

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight', 'locale'],
      apply(ctx) {
        T = makeT(ctx);

        // ① 页面型 tab 类型 + 指南入口; keepMounted: 折叠/切会话保留 3D 页面状态
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: ID,
          kind: KIND,
          keepMounted: true,
          title: () => T('title'),
          guide: [{
            id: 'cube-keyboard',
            order: 40,
            title: () => T('guideTitle'),
            description: () => T('guideDesc'),
            icon: CubeGlyph,
          }],
        }), 'gan-cube: tab type');

        // ② body: 挂到 keyed 席位 (key = definition.id)
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: ID },
          CubePanel,
        )), 'gan-cube: tab body');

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

        // ④b 🎯 切换会话后默认展开本页: DSH 右侧栏布局按【会话】独立存 localStorage
        //     (`dsh.sidebar-right.v1.<sessionId>`)。切换到的新会话往往是「收起 / 没有本页 tab」的空停靠面
        //     → 监听「屏幕上的会话」(ctx.sidebarRight.mounted) 变化, 切到新会话就 openTab(KIND)
        //     (openTab 会自动展开该列并显示/新建本页; 该会话 store 未就绪时会抛错 → 重试)
        ctx.effect(() => {
          let last = undefined;
          let lastReport = 0;
          const timers = [];
          let polling = 0;
          let mounted = null;
          try { mounted = ctx.sidebarRight && ctx.sidebarRight.mounted; } catch (e) {}
          const ensureOpen = (tries) => {
            try { ctx.sidebarRight.openTab(KIND); return; }
            catch (e) { if (tries > 0) timers.push(setTimeout(() => ensureOpen(tries - 1), 250)); }
          };
          // 📍 把「当前会话」上报给魔方服务 (常用信息文件里的「当前会话」读它)
          const report = (sid) => {
            try {
              fetch(BASE + '/api/dsh/current', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId: sid }),
              }).catch(() => {});
            } catch (e) {}
          };
          const check = () => {
            let sid;
            try { sid = mounted && typeof mounted.getSnapshot === 'function' ? mounted.getSnapshot() : undefined; } catch (e) {}
            if (!sid) return;
            if (sid !== last) {
              last = sid;
              lastReport = Date.now();
              ensureOpen(12);   // 最多重试 ~3s (等该会话的席位/store 创建)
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

        // (④ 的 1.2/5/15/40s 定时自动打开已由 ④b 取代: 初始 / 切会话 / 失败重试 都走 ④b,
        //   免得旧定时器在切换后额外重复 openTab 闪一下)
      },
    };
  },
});
