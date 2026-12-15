/* 手势进度指示灯 (顶栏)
 * 作用: 魔方每转 1 个原子动作亮 1 个灯, 满 4 个成组 (选中面+块)
 *       连转 D'D'D'D' 撤回 → 4 个灯闪红并归零
 * 数据: 服务端广播 {type:'gesture-buf', buf:0-4, seq:['U',"U'"], cancel?:true}
 *       (gan-ble.py 把 move_buffer 长度随每个动作一起上报)
 */
(function () {
  var SIZE = 4;
  var box = null, dots = [], seqEl = null, needEl = null, cancelTimer = null;

  function build() {
    box = document.getElementById('gesture-lights');
    if (!box) return false;
    dots = Array.prototype.slice.call(box.querySelectorAll('.gl-dot'));
    seqEl = document.getElementById('gl-seq');
    needEl = document.getElementById('gl-need');
    return dots.length === SIZE;
  }

  function render(n, seq, cancel) {
    if ((!box || !dots.length) && !build()) return;
    n = Math.max(0, Math.min(SIZE, n | 0));

    dots.forEach(function (d, i) {
      d.classList.toggle('on', i < n);
      d.classList.toggle('full', n >= SIZE);
    });

    if (seqEl && seq !== undefined && seq !== null) {   // ✋ 未提供 seq 时保留上一次文本 (由导航事件驱动计数时不清空 ✗)
      seqEl.textContent = (Array.isArray(seq) ? seq : (String(seq).match(/[UDFBLR]'?/g) || [])).join(' ');
    }

    if (needEl) {
      needEl.textContent = n === 0 ? '待输入' : (n >= SIZE ? '成组 ✓' : '还需 ' + (SIZE - n));
      needEl.style.color = n >= SIZE ? 'var(--green)' : (n ? '#7fb2ff' : '#5d6a7d');
    }

    // 撤回: 闪红一下再归零
    if (cancel) {
      box.classList.add('cancel');
      if (cancelTimer) clearTimeout(cancelTimer);
      cancelTimer = setTimeout(function () {
        box.classList.remove('cancel');
        dots.forEach(function (d) { d.classList.remove('on', 'full'); });
        if (seqEl) seqEl.textContent = '';
        if (needEl) { needEl.textContent = '已撤回'; needEl.style.color = 'var(--red)'; }
        setTimeout(function () { if (needEl) { needEl.textContent = '待输入'; needEl.style.color = '#5d6a7d'; } }, 900);
      }, 450);
    }
  }

  window.setGestureLights = render;

  // 页面加载时初始化一次 (显示「待输入」)
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { render(0); });
  } else {
    render(0);
  }
})();
