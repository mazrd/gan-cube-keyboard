// lib/binder/ovtune.js — 🎚 浮窗外观调节 (尺寸 / 透明度) 滑条
//   把主页面右下角 #ov-tune 面板的两个 range 接到 /api/overlay/settings:
//     GET  → 读当前 {size, opacity} (overlay-settings.json)
//     POST → 存盘 + WS 广播 nav ev='overlay-settings' → 系统悬浮窗 (overlay-electron) 实时 applySettings
//   ov-mode (?ov=1, 浮窗自己) 下隐藏面板、不初始化。
(function () {
  'use strict';
  if (new URLSearchParams(location.search).get('ov') === '1') return;   // 浮窗内不显示控件
  function $(id) { return document.getElementById(id); }
  function init() {
    var sz = $('ovt-size'), op = $('ovt-op');
    var szv = $('ovt-size-v'), opv = $('ovt-op-v'), st = $('ovt-state');
    if (!sz || !op) return;
    var label = function () {
      szv.textContent = sz.value + '%';
      opv.textContent = op.value + '%';
    };
    function paint(size, opacity) {
      sz.value = Math.round(size * 100); szv.textContent = sz.value + '%';
      op.value = Math.round(opacity * 100); opv.textContent = op.value + '%';
    }
    fetch('/api/overlay/settings', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) { paint(j.size, j.opacity); st.textContent = '已读取'; }
    }).catch(function () { st.textContent = '读取失败'; });
    var timer = 0;
    function apply() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        var body = JSON.stringify({ size: (+sz.value) / 100, opacity: (+op.value) / 100 });
        fetch('/api/overlay/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body })
          .then(function (r) { return r.json(); }).then(function (j) {
            if (j && j.ok) { st.textContent = '✓ ' + Math.round(j.size * 100) + '% / ' + Math.round(j.opacity * 100) + '%'; }
            else { st.textContent = '✗ 未应用'; }
          }).catch(function () { st.textContent = '✗ 请求失败'; });
      }, 80);
    }
    function onInput() { label(); apply(); }
    sz.addEventListener('input', onInput);
    op.addEventListener('input', onInput);
    // 方向键调滑条时不要被 3D 键盘导航抢走 (nav2d 对 INPUT 已有守卫, 这里双保险)
    [sz, op].forEach(function (el) {
      el.addEventListener('keydown', function (e) { e.stopPropagation(); });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
