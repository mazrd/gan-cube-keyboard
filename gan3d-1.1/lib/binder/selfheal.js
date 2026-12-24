// ================================================================
// lib/binder/selfheal.js — 🩺 页面自愈看门狗
//   · 每 5s ping /status：服务断开 → 顶部横幅提示 + 自动重连（不盲目 reload）
//   · WebSocket 掉线（readyState>1）→ 立即重建，不等被浏览器节流的 setTimeout
//   · 服务恢复后**先确认能通**再 reload（避免"服务没起来就刷新"→ 白屏卡死）
//   · 窗口重新可见/获得焦点 → 唤醒渲染循环 + 重拉树（防止后台被节流后画面冻住）
// ================================================================
(function () {
  'use strict';
  if (window.__selfhealLoaded) return;
  window.__selfhealLoaded = true;

  // 💓 心跳: 主进程(overlay-electron/main.js) 每 5s 探这个时间戳; 主线程卡死→时间戳停→主进程自动 reload
  window.__cubeHb = Date.now();
  setInterval(function () { window.__cubeHb = Date.now(); }, 1000);

  // ⏱ 事件循环停顿看门狗: 每秒 tick; 如果哪次间隔 >8s (主线程被某段同步计算堵死) → 软刷新
  //    (极端死循环时本定时器也跑不了 → 由主进程心跳兜底)
  (function () {
    var last = Date.now();
    setInterval(function () {
      var now = Date.now(), gap = now - last;
      last = now;
      if (gap > 8000 && document.readyState === 'complete') {
        console.log('[SELFHEAL] 事件循环卡顿 ' + gap + 'ms → reload');
        try { location.reload(); } catch (e) {}
      }
    }, 1000);
  })();

  var PING_MS = 5000, PING_TIMEOUT = 5000, RELOAD_GUARD_MS = 20000;   // 3s→5s: 页面忙(渲染/布局)时别把一次慢响应当断开
  var failCount = 0, lastReloadAt = 0, banner = null;

  function bannerEl() {
    if (banner) return banner;
    banner = document.createElement('div');
    banner.id = 'selfheal-banner';
    banner.style.cssText = [
      'position:fixed', 'left:50%', 'transform:translateX(-50%)', 'bottom:78px', 'z-index:99999',
      'font:12px/1.4 ui-monospace,monospace', 'padding:6px 12px', 'border-radius:8px',
      'background:rgba(10,14,22,.92)', 'border:1px solid #4a3d1e', 'color:#f5c76b',
      'box-shadow:0 4px 18px #000a', 'pointer-events:none', 'display:none', 'white-space:nowrap'
    ].join(';');
    document.body.appendChild(banner);
    return banner;
  }
  function showBanner(text, kind) {
    var b = bannerEl();
    b.textContent = text;
    b.style.display = 'block';
    b.style.borderColor = kind === 'err' ? '#5a2b2b' : '#1f4a2c';
    b.style.color = kind === 'err' ? '#ff8b84' : '#7ff0b5';
    if (kind !== 'err') setTimeout(function () { if (b) b.style.display = 'none'; }, 2500);
  }
  // 🧹 恢复时必须把错误横幅收掉 —— 否则单次抖动留下的"断开"提示会一直挂着(用户实报: 明明连着还显示断开)
  function hideBanner() {
    if (banner) banner.style.display = 'none';
  }

  function ping() {
    var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) {} }, PING_TIMEOUT) : null;
    var opt = { cache: 'no-store' };
    if (ctl) opt.signal = ctl.signal;
    return fetch('/status', opt).then(function (r) {
      if (timer) clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }, function (e) { if (timer) clearTimeout(timer); throw e; });
  }

  // 安全刷新：先确认服务在线，且 20s 内不重复刷（避免刷新风暴 / 刷到白屏）
  function safeReload(reason) {
    if (Date.now() - lastReloadAt < RELOAD_GUARD_MS) return;
    lastReloadAt = Date.now();
    console.log('[SELFHEAL] reload ← ' + reason);
    try { sessionStorage.removeItem('__wsDropped'); } catch (e) {}
    location.reload();
  }
  window.__selfhealReload = safeReload;

  function wsDown() {
    var st = (typeof window.__cubeWsState === 'function') ? window.__cubeWsState() : -1;
    return st !== 0 && st !== 1;          // 只认 CONNECTING/OPEN; -1/2/3 都算掉线
  }

  function tick() {
    ping().then(function () {
      var wasDown = failCount >= 2;
      failCount = 0;
      // 通了就一定把错误横幅收掉 (wasDown 只是决定要不要额外报一句"已恢复")
      if (wasDown) showBanner('✅ 服务已恢复', 'ok');
      else hideBanner();
      // WS 掉线 → 手动重建（connectCubeWS 自带 3s 重试，但被节流时可能很慢）
      if (wsDown() && typeof window.cube3dReconnectWS === 'function') {
        console.log('[SELFHEAL] WS 不在线 → 重建');
        window.cube3dReconnectWS();
      }
      // 之前标记"需要刷新"（服务重启过）→ 现在服务确实通了，再刷
      if (window.__selfhealNeedReload) {
        window.__selfhealNeedReload = false;
        safeReload('服务重启后重载前端');
      }
    }).catch(function () {
      failCount++;
      // 只偶发一次失败不报 (避免一次抖动就挂个红条); 连续 2 次才提示
      if (failCount >= 2) showBanner('⏳ 与后端断开，重连中…（第 ' + failCount + ' 次）', 'err');
    });
  }

  function wake() {
    try { if (window.cubeWake) window.cubeWake(); } catch (e) {}
    try { if (window.nav2dRefresh) window.nav2dRefresh(); } catch (e) {}
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') { wake(); tick(); }
  });
  window.addEventListener('focus', function () { wake(); });
  window.addEventListener('pageshow', function () { wake(); });
  window.addEventListener('online', function () { wake(); tick(); });

  setTimeout(tick, 1500);
  setInterval(tick, PING_MS);
  console.log('[SELFHEAL] 🩺 看门狗已启动 (ping /status 每 ' + (PING_MS / 1000) + 's)');
})();
