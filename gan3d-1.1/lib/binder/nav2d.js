// ================================================================
// lib/binder/nav2d.js — 🧭 递归 CUBE 树 2D 节点可视化 (体→面→块)
// ================================================================
// 以「当前体」为视图: 顶部面包屑, 主体 6 面 × 9 块 2D 网格。
// 从 server GET /cube-tree 拉树; 随 WS 'nav' 广播 / 'cube-tree' 实时刷新,
// 高亮当前选中块 (nav.selected), 点击子体块可下钻 (POST /nav-set)。
// 依赖: window.CubeNavigator (lib/cube-navigator.js)
// ================================================================
(function () {
  'use strict';
  if (window.__nav2dLoaded) return;
  window.__nav2dLoaded = true;

  const FACE_ORDER = ['U', 'D', 'F', 'B', 'R', 'L'];
  const FACE_LABEL = { U: '上(U)', D: '下(D)', F: '前(F)', B: '后(B)', R: '右(R)', L: '左(L)' };
  const FACE_COLOR = { U:'#4a78ff', D:'#ffc916', F:'#2fb85a', B:'#5a6bf0', R:'#e0433a', L:'#ff6b2b' };

  let cubeTree = null;      // 全树 (序列化)
  let renderRoot = null;    // 当前渲染的体 (栈为下拉链)
  let navState = null;      // server 当前导航快照 {depth, face, selected, crumb...}
  let drillStack = [];      // [{label}] 面包屑栈
  let drillPath = [];       // [{face,block}] 到达当前体的绝对路径 (root 时为 [])
  let ctxMenu = null;       // 当前右键菜单的槽位 {face,block}

  function $(id) { return document.getElementById(id); }

  // 以服务端快照为准, 同步 navState / drillPath / drillStack (带 path 时同步更新路径)
  function adoptNav(nav) {
    if (!nav) return;
    navState = nav;
    // 左墙信息面板: 树状路径(每层节点label) + 当前选中手势码
    try {
      if (window.cube3dWallInfo) {
        var _g = '';
        try {
          if (window.CubeNavigator && window.CubeNavigator.blockToDigitMoves && nav.selected) {
            var _dm = window.CubeNavigator.blockToDigitMoves(nav.selected, nav.face);
            if (_dm) _g = _dm.a + ' ' + _dm.b;
          }
        } catch(_e){}
        // 沿 path 逐层取节点 label → 树状行
        var _lines = [];
        try {
          var _rootName = (cubeTree && cubeTree.meta && cubeTree.meta.label) || '仓库';
          _lines.push(_rootName);
          var _n = cubeTree;
          var _path = Array.isArray(nav.path) ? nav.path : [];
          for (var _i=0; _i<_path.length; _i++){
            var _seg = _path[_i];
            if (!_n || !_n.faces || !_n.faces[_seg.face]) break;
            var _slot = _n.faces[_seg.face][_seg.block-1];
            if (!_slot) break;
            var _lab = (_slot.label || _slot.action || '');
            _lab = String(_lab).replace(/^[=!]/,'').slice(0,8);
            var _isLast = (_i === _path.length-1);
            _lines.push((Array(_i+1).join('   ')) + (_isLast?'└─ ':'├─ ') + _seg.face + _seg.block + ' ' + _lab);
            if (_slot.sub) _n = _slot.sub; else break;
          }
          // 补: 当前层内被选中的块(不在 path 上) → 树尾 ◆ 行
          try {
            var _selLab = '';
            if (nav.face && nav.selected && _n && _n.faces && _n.faces[nav.face]) {
              var _cs = _n.faces[nav.face][nav.selected-1];
              if (_cs) _selLab = String(_cs.label || _cs.action || '').replace(/^[=!]/,'').slice(0,8);
            }
            var _ind = Array(_path.length+1).join('   ');
            _lines.push(_ind + '◆ ' + (nav.face||'') + (nav.selected||'') + ' ' + (_selLab||'(选中)'));
          } catch(_eS){}
        } catch(_eT){}
        window.cube3dWallInfo(_lines, _g, nav.face ? (nav.face + (nav.selected||'')) : '');
      }
    } catch(_eW){}

    if (Array.isArray(nav.path)) drillPath = nav.path;       // 服务端权威路径 (含在 snapshot.path)
    if (nav.crumb) drillStack = nav.crumb.split('›').map(s => ({ label: s.trim() }));
  }

  // ---- 从 server 拉全树 ----
  function fetchTree(cb) {
    fetch('/cube-tree', { cache: 'no-store' })
      .then(r => r.json()).then(d => {
        cubeTree = (d && d.tree) || null;
        renderRoot = cubeTree;
        adoptNav((d && d.nav) || null);
        cb && cb();
      }).catch(() => {});
  }

  function faceColor(f) { return FACE_COLOR[f] || '#999'; }

  // ---- 渲染内容 ----
  function slotView(slot, f, idx) {
    const num = idx + 1;
    if (!slot || slot.type === 'empty') {
      // 空块也渲染一个可点元素, 支持右键(创建/编辑)与下钻(有 sub 才可)
      return `<div class="nav2d-cell empty" data-face="${f}" data-block="${num}" data-type="empty"><span class="num">${num}</span><span class="t">· 空 ·</span></div>`;
    }
    const selCls = navState && navState.face === f && navState.selected === num ? ' is-sel' : '';
    const hasAction = slot.action !== undefined && slot.action !== '';
    const hasSub = !!slot.sub;
    // 动作简写: 取 action 字符串, 去掉可能的前缀缩短展示; 前缀 = 面字母+块号
    const actShort = (slot.action !== undefined && slot.action !== '')
      ? String(slot.action).replace(/^[=!]/, '').slice(0, 10) : '';
    const posLabel = `${f}${num}: ${actShort}`;
    // 与魔方对齐: 每个块显示其「选块手势」(选块2动), 如 U面第5块 = U' U
    const blkG = (window.CubeNavigator && window.CubeNavigator.blockToDigitMoves)
      ? (function(dm){ return dm ? dm.a + ' ' + dm.b : ''; })(window.CubeNavigator.blockToDigitMoves(num)) : '';
    const gLine = blkG ? `<span class="g">${esc(blkG)}</span>` : '';
    // 两态块: 既有 action 又有 sub (触发 + 下钻)
    if (hasAction && hasSub) {
      return `<div class="nav2d-cell two${selCls}" data-face="${f}" data-block="${num}" data-type="two" data-sub="1"
        title="触发: ${esc(slot.action || '')}\n下钻: ${esc(slot.label || '子体')}\n手势: ${esc(blkG)}">${num}<span class="t">${esc(posLabel)}</span>${gLine}</div>`;
    }
    if (hasAction) {
      return `<div class="nav2d-cell action${selCls}" data-face="${f}" data-block="${num}" data-type="action"
        title="动作: ${esc(slot.action || '')}\n手势: ${esc(blkG)}">${num}<span class="t">${esc(posLabel)}</span>${gLine}</div>`;
    }
    if (slot.type === 'folder' || hasSub) {
      return `<div class="nav2d-cell sub${selCls}" data-face="${f}" data-block="${num}" data-type="sub" data-sub="1"
        title="子体: ${esc(slot.label || '文件夹')} (点击下钻)">${num}<span class="t">> ${esc(slot.label || '子体')}</span></div>`;
    }
    if (slot.type === 'mode') {
      return `<div class="nav2d-cell mode${selCls}" data-face="${f}" data-block="${num}" data-type="mode"
        title="模式: ${esc(slot.label || '')}">${num}<span class="t">M ${esc(slot.label || '模式')}</span></div>`;
    }
    if (slot.type === 'text' || slot.type === 'snapshot' || slot.ref) {
      return `<div class="nav2d-cell other${selCls}" data-face="${f}" data-block="${num}"
        title="${esc(slot.label || '')}">${num}<span class="t">${esc(slot.label || '')}</span></div>`;
    }
    return '';
  }

  function renderNode(node) {
    if (!node) node = { faces: {} };
    const faces = node.faces || {};
    const curFace = navState && navState.face;
    let html = '';
    // 十字展开排序: U上 / L左·F中·R右 / D下 / B最下。让 R 在右、L 在左。
    const CROSS_AREA = { U:'u', L:'l', F:'f', R:'r', D:'d', B:'b' };
    for (const f of FACE_ORDER) {
      const arr = (faces[f] || []);
      const cells = [];
      for (let i = 0; i < 9; i++) cells.push(arr[i] || { type: 'empty' });
      const isCur = f === curFace;
      const filled = cells.filter(c => c && c.type !== 'empty').length;
      // 与魔方对齐: 面头部显示该面的「选面手势」(选面2动), 如 U面 = F F
      const faceG = (window.CubeNavigator && window.CubeNavigator.faceSelectMoveFor)
        ? (function(fm){ return (fm && fm.a !== undefined) ? fm.a + ' ' + fm.b : ''; })(window.CubeNavigator.faceSelectMoveFor(f)) : '';
      html += `
        <div class="nav2d-face${isCur ? ' is-cur' : ''}" style="--fc:${faceColor(f)}" data-face="${f}" data-area="${CROSS_AREA[f]}">
          <div class="nav2d-face-head"><span class="face-name">${FACE_LABEL[f] || f}</span><span class="crumbb">${esc(faceG)}</span><span class="cnt">${filled}/9</span></div>
          <div class="nav2d-grid">${cells.map((c, i) => slotView(c, f, i)).join('') || '<div class="nav2d-empty">空</div>'}</div>
        </div>`;
    }
    return html;
  }

  function renderCrumb() {
    const depth = navState && typeof navState.depth === 'number' ? navState.depth : (drillPath.length + 1);
    // 简写路径: 根=「仓库」, 之后每段显示 面字母+块号 (如 U3 › F2)
    const segs = drillPath.map(function(seg, i) {
      const isLast = i === drillPath.length - 1;
      return `<span class="${isLast ? 'crumb-cur' : ''}" data-crumb="${i}">${esc(seg.face)}${seg.block}</span>`;
    });
    const path = ('<span class="crumb-root" data-crumb="root">仓库</span>' +
      (segs.length ? '<span class="crumb-arrow">›</span>' + segs.join('<span class="crumb-arrow">›</span>') : ''));
    // 顶部: 左侧简写路径 + 右侧深度徽章
    return `<div class="nav2d-crumb-row"><span class="nav2d-crumb-path">${path}</span>` +
      `<span class="nav2d-depth" title="当前深度">深度 ${depth}</span></div>`;
  }

  function render() {
    const el = $('nav2d-body');
    const crumbEl = $('nav2d-crumb');
    if (crumbEl) crumbEl.innerHTML = renderCrumb();
    // 始终按当前导航路径动态解析要显示的体 (下钻→子体, 返回→父体)
    renderRoot = nodeAt(drillPath) || cubeTree;
    if (el) el.innerHTML = renderNode(renderRoot);
    // 高亮面包屑到当前深度
    if (crumbEl && navState) {
      crumbEl.querySelectorAll('[data-crumb]').forEach((n, i) => {
        n.classList.toggle('on', i === drillStack.length - 1);
      });
    }
    // 自动滚动选中块/当前面到可见区域 (转动魔方选中后, 2D 自动定位到该格)
    if (navState && navState.face && el) {
      const selCell = el.querySelector('.nav2d-cell.is-sel');
      const target = selCell || el.querySelector('.nav2d-face.is-cur');
      if (target && typeof target.scrollIntoView === 'function') {
        try { target.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
      }
    }
    if (nav3dActive && !window.__slot3dActive) applyTo3D();
    try { syncHeadButtons(); } catch (e) {}
  }

  // ── 递归 2D → 3D 贴面: 把当前体的 6 面 × 9 块画到魔方六个面上 ──
  let nav3dActive = false;
  let _nav3dNode = null;
  function applyTo3D() {
    if (window.__slot3dActive) return;   // 槽位模式: 禁止树贴图覆盖槽位显示
    if (typeof window.cube3dApplyNavMap !== 'function') return;
    const cur = _nav3dNode || nodeAt(drillPath) || cubeTree;
    if (!cur || !cur.faces) return;
    const slotsByFace = {};
    FACE_ORDER.forEach(f => {
      const arr = (cur.faces[f] || []);
      slotsByFace[f] = [];
      for (let i = 0; i < 9; i++) {
        const s = arr[i] || { type: 'empty', label: '' };
        let type = s.type || 'empty';
        if (type === 'folder') type = 'sub';
        let isTwo = false;
        if (s.action !== undefined && s.action !== '' && (s.sub || type === 'folder')) isTwo = true;
        slotsByFace[f].push({
          type: isTwo ? 'two' : type,
          label: (s.label || '').split('\n')[0].slice(0, 22),
          action: (s.action !== undefined && s.action !== '') ? s.action : '',
          face: f, block: (navState && navState.face === f) ? navState.selected : -1,
          sub: !!s.sub,
          image: s.image || '',   // 🖼 方块图片
          dot: s.dot || ''        // ● 右上角圆点自设色 (green/yellow/red; 空=自动: 子体蓝/默认白)
        });
      }
    });
    // 整面贴图 (可靠对齐, 显示完整 3×3 内容 + 快捷键/手势)
    if (typeof window.cube3dApplyWholeFaceMap === 'function') window.cube3dApplyWholeFaceMap(slotsByFace);
    else if (typeof window.cube3dApplyNavMap === 'function') window.cube3dApplyNavMap(slotsByFace);
  }
  function setNav3D(on, node) {
    nav3dActive = !!on;
    if (typeof window.cube3dSetNavClickable === 'function') window.cube3dSetNavClickable(on);
    if (on) {
      _nav3dNode = node || null;
      if (!cubeTree && !node) {
        // 树未加载 → 先抓树再贴面
        fetchTree(function(){ _nav3dNode = node || null; applyTo3D(); });
      } else {
        applyTo3D();
      }
    }
    else if (typeof window.cube3dClearNavMap === 'function') window.cube3dClearNavMap();
    return nav3dActive;
  }

  // 🖱 3D/2D 点击某块 → 只选中 (不执行), 执行交给手势(RR'1)或右键菜单
  function clickBlock(face, block) {
    if (!cubeTree) return;
    fetch('/nav-enter', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ face: face, block: block, mode: 'select' })
    }).then(r => r.json()).then(d => {
      if (d && d.nav && window.__nav2dOnNavSet) window.__nav2dOnNavSet(d.nav);
      if (d && d.nav && d.nav.crumb) drillStack = d.nav.crumb.split('›').map(s => ({ label: s.trim() }));
      render();
      if (nav3dActive && d && d.nav && window.cube3dNavSelect) window.cube3dNavSelect(d.nav.face, d.nav.selected);
    }).catch(() => {});
  }

  // ---- 实时导航事件 (WS) ----
  // ⤴ LL'+数字 切缓冲区: 同步本地树/3D 贴面/下拉选中
  function onBufferJump(msg) {
    if (msg.nav) adoptNav(msg.nav);
    if (window.nav2dInvalidate3DNode) window.nav2dInvalidate3DNode();
    if (msg.ok) {
      curBufId = String(msg.slot || msg.idx || 1);
      curBufName = msg.file ? String(msg.file).split('/').pop() : '';
      curBufLabel = msg.label || curBufName;
    } else {
      // 切换失败也不再弹提示 (用户要求: 所有手势静默)
    }
    fetchTree(function () {
      render();
      if (nav3dActive && typeof window.cube3dApplyWholeFaceMap === 'function') applyTo3D();
      if (Array.isArray(msg.slots)) renderSlots(msg.slots, msg.slot); else loadSlots();
      loadFiles();
    });
  }

  function onNavEvent(msg) {
    if (msg && msg.ev === 'buffer-jump') { onBufferJump(msg); return; }
    // 🎯 服务端要"把方块文字打进输入框"之前会先广播这个 → 立刻把焦点交还给 DSH 输入框,
    //    否则键盘桥的 SendKeys 会打进取到焦点的魔方页(iframe), 输入框里什么都看不到。
    if (msg && msg.ev === 'focus-composer') {
      if (typeof window.cubeFocusRelay === 'function') window.cubeFocusRelay();
      return;
    }
    // 🔽 R'R+9 → 展开/收起底部按钮面板 (与点 #cnb-toggle 等价)
    if (msg && msg.ev === 'toggle-panel') {
      if (typeof window.cnbTogglePanel === 'function') window.cnbTogglePanel();
      return;
    }
    // 🪟 浮窗显示/隐藏 (手势 R'R+8): 由插件客户端处理; 页面本身不动 (别触发多余 render)
    if (msg && msg.ev === 'toggle-overlay') return;
    if (msg && msg.ev === 'export-slot') {          // 📤 导出(手势 RR'+6 或底栏) 完成 → 刷新列表
      if (Array.isArray(msg.slots)) renderSlots(msg.slots); else loadSlots();
      loadFiles();
      return;
    }
    // R'R 视角切换事件 → 切 3D 到指定视角 (由服务端 state machine 判定 R'R 前缀, view 为 0-5)
    if (msg && msg.ev === 'view' && typeof msg.view === 'number' && msg.view >= 0 && msg.view <= 5 && typeof window.switch3DView === 'function') {
      window.switch3DView(msg.view);
    }
    if (nav3dActive && typeof window.cube3dFaceTo === 'function') {
      // 选面 → 转向该面; 进入子体 → 默认 U 面朝前(朝向相机); 返回/回根 → 回到默认正(前)面
      if (msg.ev === 'face' && msg.nav && msg.nav.face) {
        window.cube3dFaceTo(msg.nav.face);
      } else if (msg.ev === 'descend') {
        window.cube3dFaceTo((msg.nav && msg.nav.face) || 'U');   // 进入子体：朝向子体当前面
        _nav3dNode = null;
        if (!window.__slot3dActive && window.nav2dRefresh) window.nav2dRefresh();   // 槽位模式下不拉真实树
      } else if (msg.ev === 'back') {
        window.cube3dFaceTo((msg.nav && msg.nav.face) || 'U');   // 返回：朝向恢复后的面 (记住上一个面)
        _nav3dNode = null;
        if (!window.__slot3dActive && window.nav2dRefresh) window.nav2dRefresh();
      } else if (msg.ev === 'root') {
        window.cube3dFaceTo((msg.nav && msg.nav.face) || 'U');   // 回根：朝向当前面
        _nav3dNode = null;
        if (!window.__slot3dActive && window.nav2dRefresh) window.nav2dRefresh();
      } else if (msg.ev === 'undo') {
        // ↩️ 撤回手势: 视角/层级也拨回手势前的状态 (否则相机还停在被撤回的那个面上)
        window.cube3dFaceTo((msg.nav && msg.nav.face) || 'U');
        _nav3dNode = null;
        if (!window.__slot3dActive && window.nav2dRefresh) window.nav2dRefresh();
      }
      // 选中块在 3D 上发光高亮 (face/block/back/descend/root 都以服务端 snapshot 的 face+selected 为准)
      if (msg.nav && msg.nav.face && msg.nav.selected && typeof window.cube3dNavSelect === 'function') {
        window.cube3dNavSelect(msg.nav.face, msg.nav.selected);
      }
    }
    // 更新选中 (以服务端 snapshot 为准, 同步路径)
    if (msg.nav) {
      adoptNav(msg.nav);
      render();

    }
    // 显示信息栏 (手势导航不再打印提示 - 用户要求保持静默)
  }

  // ---- 深钻 / 返回 ----
  function drillIntoPath(newPath, newStack) {
    // newPath: 到达目标体的绝对路径; newStack: 对应面包屑标签
    drillPath = newPath;
    drillStack = newStack;
    // 服务端同步到该路径 (用 /nav-set 逐层导航)
    fetch('/nav-set', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: newPath })
    }).then(r => r.json()).then(d => {
      if (d && d.nav && window.__nav2dOnNavSet) window.__nav2dOnNavSet(d.nav);
      render();
    }).catch(() => {});
  }

  // 进入当前体某子块块 (两态块: 有 sub 才进入; 否则视为该块子体入口, 用 /cube-set 挂子体前先提示)
  // 下钻/进入: 一律交给服务端 /nav-enter 权威判定 (有 sub → descend, 无 → execute/empty),
  // 避免本地 cubeTree 缓存未刷新导致的「明明有子体却提示无法下钻」。
  function drill(f, block) {
    if (!cubeTree) return;
    // 进入下钻: 强制 descend (两态块也下钻, 而不是触发 action)
    fetch('/nav-enter', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ face: f, block: block, mode: 'descend' })
    }).then(r => r.json()).then(d => {
      if (d && d.nav && window.__nav2dOnNavSet) window.__nav2dOnNavSet(d.nav);   // adoptNav: 同步 path + crumb
      if (d && d.event === 'descend') {
        showNavToast('📂 已进入子体');
        // 下钻后强制拉最新树 + 渲染子体 (确保 cubeTree 含刚建的子体路径)
        fetchTree(function(){ render(); });
        return;
      } else if (d && d.event === 'execute') {
        // 执行成功不再弹绿色 toast (用户要求): 效果本身已可见 —— 按键已发 / 文字已进输入框,
        // 顶部 #cube-info 也有 "🧭 ▶ crumb → action" 一行。失败/空块仍然提示。
        void 0;
      } else if (d && d.event === 'empty') {
        showNavToast('⚠ 该块为空/无子体');
      }
      render();
    }).catch(() => {});
  }

  // 返回上层 (面包屑回退): 走服务端 back 命令 (R R' + 数字3 = U' U), 以服务端真实栈为准, 免疫本地路径不同步
  function back() {
    var seq = ['R', "R'", "U'", 'U'];
    (function stepBack(i) {
      if (i >= seq.length) return;
      fetch('/nav-move', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ move: seq[i] }) })
        .then(r=>r.json()).then(d => {
          if (d && d.nav && window.__nav2dOnNavSet) window.__nav2dOnNavSet(d.nav);
          if (i === seq.length - 1) {         // 完成一组 back 序列后再渲染
            fetchTree(function(){ render(); });
          }
          stepBack(i + 1);
        }).catch(function(){ stepBack(i + 1); });
    })(0);
  }

  function getCurRoot() { return renderRoot; }

  // ---- 公共小工具 ----
  function slotAt(face, block) {
    const cur = nodeAt(drillPath);
    return (cur && cur.faces && cur.faces[face] && cur.faces[face][block - 1]) || null;
  }
  function drillPathStr() {
    let s = '仓库';
    (drillPath || []).forEach(function (seg) { s += ' › ' + seg.face + seg.block; });
    return s;
  }
  function selRef() {
    if (!navState || !navState.face || !navState.selected) return null;
    return { face: navState.face, block: navState.selected };
  }
  // 写块请求体: 若目标 = 光圈所在块 → 让服务端用「当前方块」权威路径 (atCursor),
  // 避免客户端 drillPath 与服务端光标不同步时写错层 (深层树尤明显)
  function blockBody(face, block, slot) {
    const isCursor = !!(navState && navState.face === face && Number(navState.selected) === Number(block));
    if (isCursor) return { atCursor: true, slot: slot };
    return { path: drillPath.concat([{ face: face, block: block }]), slot: slot };
  }

  // ================================================================
  // ⬇ 下一级: 进入当前选中块的子体 (无子体则现场新建)
  // ================================================================
  function descendSelected() {
    if (!cubeTree) { showNavToast('⚠ 树未加载, 稍后再试'); return; }
    const sel = selRef();
    if (!sel) { showNavToast('⚠ 请先选一个块 (转魔方或点格子)'); return; }
    const slot = slotAt(sel.face, sel.block);
    if (slot && slot.sub) { drill(sel.face, sel.block); return; }
    // 该块还没有下一级 → 不自作主张新建, 直接开编辑窗并提示 (新建入口在窗里)
    openBlockEditor(sel.face, sel.block);
    const msg = $('be-msg');
    if (msg) msg.innerHTML = '⚠ 该块还没有下一级 → 点下方 <b style="color:#7ff0b5">📂 新建下一级</b> 创建子体';
  }

  // ================================================================
  // ▶ 执行选中方块 (同手势 RR'+1): 有 action 就执行, 两态块优先 action, 纯子体则下钻
  //    底栏「▶ 执行」按钮 / 测试用 (以前只能转魔方 RR'+1, 网页上点不到)
  // ================================================================
  function executeSelected() {
    if (!cubeTree) { showNavToast('⚠ 树未加载, 稍后再试'); return; }
    const sel = selRef();
    if (!sel) { showNavToast('⚠ 请先选一个块 (转魔方或点格子)'); return; }
    fetch('/nav-enter', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ face: sel.face, block: sel.block })
    }).then(r => r.json()).then(function (d) {
      if (d && d.nav && window.__nav2dOnNavSet) window.__nav2dOnNavSet(d.nav);   // adoptNav: 同步 path + crumb
      if (!d || d.error) { showNavToast('⚠ 执行失败: ' + ((d && d.error) || '未知错误')); render(); return; }
      if (d.event === 'execute') {
        // 执行成功不弹绿色 toast (与手势一致): 效果已可见
        void 0;
      } else if (d.event === 'descend') {
        fetchTree(function () { render(); });   // 下钻后拉最新树
      } else if (d.event === 'empty') {
        showNavToast('⚠ 该块为空 / 无动作');
      }
      render();
    }).catch(function () { showNavToast('⚠ 执行请求失败'); });
  }

  // 📝 页面内输入提示 (不用浏览器原生 prompt(): 侧栏 iframe 里会被拦 → 静默返回 null →
  //    点了"新建下一级"什么都没发生)。openInputModal 只在按"确定"时回调 onOk, 取消不调用。
  function navPrompt(title, label, defVal, onOk) {
    if (typeof window.openInputModal === 'function') {
      window.openInputModal({
        title: title,
        fields: [{ key: 'v', label: label, value: String(defVal == null ? '' : defVal) }],
        onOk: function (vals) { onOk(String((vals && vals.v) || '')); }
      });
      return;
    }
    const r = prompt(title, defVal == null ? '' : String(defVal));
    if (r === null) return;
    onOk(r);
  }

  // 📂 从编辑窗新建当前块的子体 (显式按钮, 不靠“点就建”)
  function newSubFromEditor() {
    if (!beTarget) return;
    const face = beTarget.face, block = beTarget.block;
    const old = slotAt(face, block) || {};
    if (old.sub) { closeBlockEditor(); drill(face, block); return; }   // 已有子体 → 直接进
    const defName = (($('be-label') && $('be-label').value.trim()) || old.label || (face + block));
    const defOne = String(defName).split('\n')[0];
    navPrompt('📂 新建下一级 (子体)', '子体名称', defOne, function (name) {
      const nm = String(name || '').trim() || defOne;
      const node = { meta: { label: nm, kind: 'folder' }, faces: { U: [], D: [], F: [], B: [], R: [], L: [] } };
      const body = blockBody(face, block, {
        type: (old.type && old.type !== 'empty') ? old.type : 'folder',
        label: nm,
        action: (old.action !== undefined) ? old.action : undefined,
        ref: (old.ref !== undefined) ? old.ref : undefined,
        dot: old.dot,
        sub: node
      });
      fetch('/cube-set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(r => r.json()).then(function (d) {
          if (!d || d.error) { const m = $('be-msg'); if (m) m.textContent = '新建失败: ' + ((d && d.error) || '未知错误'); return; }
          closeBlockEditor();
          showNavToast('📂 已新建下一级: ' + nm);
          fetchTree(function () { render(); drill(face, block); });
        }).catch(function () { const m = $('be-msg'); if (m) m.textContent = '新建请求失败'; });
    });
  }

  // ================================================================
  // ✏️ 编辑当前方块 (名称 / 动作 / 圆点)
  // ================================================================
  let beTarget = null;      // {face, block}
  let beDot = '';           // 选中的圆点色

  function editSelected() {
    const sel = selRef();
    if (!sel) { showNavToast('⚠ 请先选一个块 (转魔方或点格子)'); return; }
    openBlockEditor(sel.face, sel.block);
  }

  function openBlockEditor(face, block) {
    const m = $('modal-block-edit');
    if (!m) { showNavToast('⚠ 缺少编辑弹窗'); return; }
    if (!cubeTree) { showNavToast('⚠ 树未加载, 稍后再试'); return; }
    const slot = slotAt(face, block) || {};
    beTarget = { face: face, block: block };
    beDot = slot.dot || '';

    // 信息行: 路径 + 选面/选块手势 + 类型
    let info = '📍 <b style="color:#ffd500">' + esc(drillPathStr()) + ' › ' + face + block + '</b>';
    try {
      const dm = (window.CubeNavigator && window.CubeNavigator.blockToDigitMoves)
        ? window.CubeNavigator.blockToDigitMoves(block, face) : null;
      const fm = (window.CubeNavigator && window.CubeNavigator.faceSelectMoveFor)
        ? window.CubeNavigator.faceSelectMoveFor(face) : null;
      if (dm) {
        info += '<br>手势: <code style="color:#7ff0b5">' + esc((fm ? fm.a + ' ' + fm.b + ' → ' : '') + dm.a + ' ' + dm.b) + '</code>';
      }
    } catch (e) {}
    const kindMap = { action: '动作', text: '文本', sub: '子体', folder: '文件夹', mode: '模式', empty: '空块', snapshot: '快照', two: '动作+子体' };
    const kinds = [];
    if (slot.type) kinds.push(kindMap[slot.type] || slot.type);
    if (slot.sub) kinds.push('有下一级');
    if (slot.action !== undefined && slot.action !== '') kinds.push('已绑动作');
    info += '<br>类型: ' + (kinds.length ? esc(kinds.join(' · ')) : '空块');
    $('be-info').innerHTML = info;

    $('be-label').value = slot.label || '';
    $('be-action').value = (slot.action !== undefined && slot.action !== '') ? String(slot.action) : '';
    syncDotButtons(m);
    $('be-msg').textContent = '';
    m.classList.add('active');
    setTimeout(function () { const el = $('be-label'); if (el) { el.focus(); el.select(); } }, 30);
  }

  function syncDotButtons(root) {
    const r = root || $('modal-block-edit');
    if (!r) return;
    Array.prototype.forEach.call(r.querySelectorAll('.be-dot'), function (b) {
      b.classList.toggle('on', (b.getAttribute('data-dot') || '') === beDot);
    });
  }

  function closeBlockEditor() {
    const m = $('modal-block-edit');
    if (m) m.classList.remove('active');
    beTarget = null;
  }

  function saveBlockEditor() {
    if (!beTarget) return;
    const face = beTarget.face, block = beTarget.block;
    const label = $('be-label').value.trim();
    const action = $('be-action').value.trim();
    const old = slotAt(face, block) || {};
    // 类型推断: 原有非空类型保留; 否则按内容推断
    let type = (old.type && old.type !== 'empty') ? old.type
      : (action ? 'action' : (old.sub ? 'folder' : (label ? 'text' : 'empty')));
    if (!action && !label && !old.sub) type = 'empty';

    const slot = { type: type, label: label, action: action, dot: beDot };
    if (old.ref !== undefined) slot.ref = old.ref;      // 引用块保留 ref
    // 子体: 不传 → 服务端保留原有子体

    $('be-msg').textContent = '保存中…';
    fetch('/cube-set', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(blockBody(face, block, slot))
    }).then(r => r.json()).then(function (d) {
      if (!d || d.error) { $('be-msg').textContent = '保存失败: ' + ((d && d.error) || '未知错误'); return; }
      closeBlockEditor();
      showNavToast('💾 已保存 ' + face + block + (label ? ' · ' + label : ''));
      fetchTree(function () { render(); if (nav3dActive) applyTo3D(); });
    }).catch(function () { $('be-msg').textContent = '保存请求失败 (服务端未响应)'; });
  }

  function clearBlockEditor() {
    if (!beTarget) return;
    const face = beTarget.face, block = beTarget.block;
    if (!window.confirm('清空方块 ' + face + block + ' ？\n名称 / 动作 / 圆点 / 下一级 全部删除。')) return;
    fetch('/cube-set', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(blockBody(face, block, { type: 'empty', label: '', action: '', dot: '', sub: null }))
    }).then(r => r.json()).then(function (d) {
      if (!d || d.error) { $('be-msg').textContent = '清空失败: ' + ((d && d.error) || '未知错误'); return; }
      closeBlockEditor();
      showNavToast('🗑 已清空 ' + face + block);
      fetchTree(function () { render(); if (nav3dActive) applyTo3D(); });
    }).catch(function () { $('be-msg').textContent = '清空请求失败'; });
  }

  // 顶栏/悬浮条按钮可用状态 (每帧 render 后同步; 顶栏与 3D 悬浮条共用 data-nav)
  function navBtns(name) {
    return Array.prototype.slice.call(document.querySelectorAll('[data-nav="' + name + '"]'));
  }
  function gotoRoot() {
    fetch('/nav-reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then(function () { showNavToast('⌂ 已回根层'); fetchTree(render); }).catch(function () {});
  }
  function syncHeadButtons() {
    const sel = selRef();
    const hasPath = !!(drillPath && drillPath.length);
    const s = sel ? slotAt(sel.face, sel.block) : null;
    navBtns('back').forEach(function (b) { b.disabled = !hasPath; });
    navBtns('root').forEach(function (b) { b.disabled = !hasPath; });
    navBtns('down').forEach(function (b) {
      b.disabled = !sel;
      b.classList.toggle('hot', !!(s && s.sub));
    });
    navBtns('edit').forEach(function (b) { b.disabled = !sel; });
    // 3D 悬浮条上的路径/选中提示
    const c = $('cnb-crumb');
    if (c) {
      const full = drillPathStr() + (sel ? ' · ' + sel.face + sel.block : ' · 未选块');
      if (c.textContent !== full) c.textContent = full;
      c.title = full;          // 末尾省略号截断时, 悬停看全路径
    }
  }

  // ================================================================
  // 🌳 树缓冲区: 不同树文件 = 同一套 3D 树的不同 buffer
  // ================================================================
  let curBufId = 'main';
  let curBufName = 'cube-tree.json';
  let curBufLabel = '';
  // 📄 文件列表里"已选但尚未导入"的文件: 选完不再自动导入(防误覆盖当前缓冲区), 点「📥 导入选中」才导入
  let pendingImportFile = null;

  let __filesSeq = 0, __slotsSeq = 0;    // 🛡 并发刷新护栏: 只认最后一次请求 (否则旧响应会把新列表盖回去)

  // 📄 文件列表 = 磁盘上的树文件 (导入/导出/改名/新建/删除的源头)
  function renderFiles(files, pickId) {
    const sel = $('cnb-buf');
    if (!sel || !files) return;
    sel.innerHTML = '';
    files.forEach(function (b, i) {
      const o = document.createElement('option');
      o.value = b.id;
      o.textContent = (i + 1) + '. ' + (b.active ? '● ' : '') + (b.label || b.name) + ' · ' + b.blocks + '块';
      o.title = b.file + '\n' + b.blocks + ' 块 · ' + new Date(b.mtime).toLocaleString()
        + '\n选中 = 只记下选择 (不自动导入); 点「📥 导入选中」才复制导入当前缓冲区 (与文件不绑定)'
        + '\n✎改名 / 🗑删 作用于这个文件';
      if (b.active) o.selected = true;
      sel.appendChild(o);
    });
    if (pickId) sel.value = pickId;
    // 🔒 已选待导入的文件: 刷新列表/切缓冲区后仍保持选中 (不被 active 项冲掉)
    if (pendingImportFile) {
      try {
        var hasOpt = Array.prototype.some.call(sel.options, function (o) { return o.value === pendingImportFile; });
        if (hasOpt) sel.value = pendingImportFile; else pendingImportFile = null;
      } catch (e) {}
    }
  }
  function loadFiles(pickId) {
    const seq = ++__filesSeq;
    fetch('/api/trees', { cache: 'no-store' }).then(r => r.json()).then(function (d) {
      if (seq !== __filesSeq) return;
      if (d && d.files) renderFiles(d.files, pickId);
    }).catch(function () {});
  }

  // 🧩 缓冲区 = 固定 9 个槽 (1=主树) — 点谁切谁, 空槽也切 (空的可编辑视图)
  function renderSlots(slots, pickId) {
    const sel = $('cnb-tabs');
    if (!sel || !slots) return;
    sel.innerHTML = '';
    slots.forEach(function (b) {
      const o = document.createElement('option');
      o.value = String(b.slot);
      const mark = b.active ? '● ' : '';
      const srcTxt = b.source ? (' ← ' + String(b.source).split('/').pop())
        : ((b.blocks || b.hasContent) ? ' · 无来源文件' : ' · 空缓冲区');
      o.textContent = b.slot + '. ' + mark + (b.label || ('缓冲区 ' + b.slot)) + ' · ' + (b.blocks || 0) + '块' + srcTxt;
      o.title = '槽 ' + b.slot + (b.source ? ('\n来源文件: ' + b.source + '\n📤 导出 = 写回该文件 (不新建)')
        : ((b.blocks || b.hasContent) ? '\n内容只在这个缓冲区里 (来源文件已删除/未设置)\n要落盘: 先 📥 新建文件再导入, 或直接用 📄 文件列表导入一个文件' : '\n还没有导入文件\n在 📄 文件列表里选一个即可导入 (复制一份, 与文件不绑定)'))
        + '\n手势: LL\' + ' + b.slot;
      if (b.active) { o.selected = true; curBufId = String(b.slot); curBufName = b.name || ''; curBufLabel = b.label || ''; }
      sel.appendChild(o);
    });
    if (pickId) sel.value = String(pickId);
  }
  function loadSlots(pickId) {
    const seq = ++__slotsSeq;
    fetch('/api/trees', { cache: 'no-store' }).then(r => r.json()).then(function (d) {
      if (seq !== __slotsSeq) return;
      if (d && d.slots) renderSlots(d.slots, pickId);
    }).catch(function () {});
  }

  // 切到某缓冲区槽 (不管有没有导入文件) — 静默切换, 不弹任何提示
  function switchSlot(n) {
    fetch('/api/trees/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slot: n }) })
      .then(r => r.json()).then(function (d) {
        if (!d || d.error) { loadSlots(); return; }
        curBufId = String(d.slot || n); curBufName = (d.file || '').split('/').pop(); curBufLabel = d.label || '';
        if (window.nav2dInvalidate3DNode) window.nav2dInvalidate3DNode();
        fetchTree(function () {
          render();
          if (nav3dActive && typeof window.cube3dApplyWholeFaceMap === 'function') applyTo3D();
          if (d.nav && d.nav.face && window.cube3dNavSelect) { try { window.cube3dNavSelect(d.nav.face, d.nav.selected || 1); } catch (e) {} }
          if (Array.isArray(d.slots)) renderSlots(d.slots, d.slot); else loadSlots();
          loadFiles();
        });
      }).catch(function () { loadSlots(); });
  }

  // 📄 文件 → 导入到当前缓冲区 (复制; 与文件不绑定)
  function importFileIntoBuffer(fileId) {
    if (!fileId) return;
    showNavToast('📥 导入到当前缓冲区…');
    fetch('/api/trees/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: fileId }) })
      .then(r => r.json()).then(function (d) {
        if (!d || d.error) { showNavToast('⚠ 导入失败: ' + ((d && d.error) || ''), true); return; }
        pendingImportFile = null;
        showNavToast('📥 已导入到槽' + d.slot + ' 「' + (d.label || '') + '」 · ' + d.blocks + ' 块');
        if (window.nav2dInvalidate3DNode) window.nav2dInvalidate3DNode();
        fetchTree(function () {
          render();
          if (nav3dActive && typeof window.cube3dApplyWholeFaceMap === 'function') applyTo3D();
          if (Array.isArray(d.slots)) renderSlots(d.slots, d.slot); else loadSlots();
          loadFiles();
        });
      }).catch(function () { showNavToast('⚠ 导入请求失败', true); });
  }

  // 📥 显式导入: 把「📄 文件」下拉里选中的文件导入到当前缓冲区 (选完文件/缓冲区后不再自动导入)
  function importSelectedFile() {
    const sel = $('cnb-buf');
    const id = (sel && sel.value) || pendingImportFile || '';
    if (!id) { showNavToast('⚠ 先在 📄 文件列表选一个文件', true); return; }
    importFileIntoBuffer(id);
  }

  // 📥 上传本地文件 (.json / .md) → 导入当前缓冲区
  function importLocalFile() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,.md,.txt';
    inp.addEventListener('change', function () {
      const f = inp.files && inp.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = function () {
        const txt = String(rd.result || '').replace(/^\uFEFF/, '');
        let root = null;
        try { const o = JSON.parse(txt); root = o.tree || o; } catch (e) { root = null; }
        if (!root) {
          const MD = (typeof window.MDC !== 'undefined') ? window.MDC : null;
          if (MD && MD.mdToCube) { const res = MD.mdToCube(txt); if (res && res.serialized) root = res.serialized; }
        }
        if (!root) { showNavToast('⚠ 只支持 JSON 树 / Markdown 大纲', true); return; }
        fetch('/api/trees/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tree: root }) })
          .then(r => r.json()).then(function (d) {
            if (!d || d.error) { showNavToast('⚠ 导入失败: ' + ((d && d.error) || ''), true); return; }
            showNavToast('📥 已导入到槽' + d.slot + ' · ' + d.blocks + ' 块');
            fetchTree(function () { render(); if (nav3dActive) applyTo3D(); loadFiles(); loadSlots(d.slot); });
          }).catch(function () { showNavToast('⚠ 导入请求失败', true); });
      };
      rd.readAsText(f);
    });
    inp.click();
  }

  // 📤 导出 = 写回当前缓冲区的来源文件 (不新建文件)
  function exportTree() {
    fetch('/api/trees/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then(r => r.json()).then(function (d) {
        if (!d || d.error) { showNavToast('⚠ ' + ((d && d.error) || '导出失败'), true); return; }
        showNavToast('📤 已写回 ' + d.file + ' · ' + d.blocks + ' 块');
        if (Array.isArray(d.slots)) renderSlots(d.slots);
        if (Array.isArray(d.files)) renderFiles(d.files); else loadFiles();
        setTimeout(function () { loadFiles(); loadSlots(); }, 300);
      }).catch(function () { showNavToast('⚠ 导出请求失败', true); });
  }

  // ✕ 清空当前缓冲区槽 (回到空缓冲区; 不删文件)
  function closeBuffer() {
    const n = parseInt(curBufId, 10) || 1;
    if (!(n >= 2)) { showNavToast('⚠ 当前是主树 (槽1), 不能清空', true); return; }
    if (!window.confirm('清空缓冲区槽 ' + n + '「' + (curBufLabel || '') + '」？\n(只是把缓冲区清空, 磁盘文件不会被删)')) return;
    fetch('/api/trees/close', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slot: n }) })
      .then(r => r.json()).then(function (o) {
        if (!o || o.error) { showNavToast('⚠ 清空失败: ' + ((o && o.error) || ''), true); return; }
        showNavToast('🧹 槽 ' + n + ' 已清空');
        if (window.nav2dInvalidate3DNode) window.nav2dInvalidate3DNode();
        fetchTree(function () { render(); if (nav3dActive) applyTo3D(); });
        if (Array.isArray(o.slots)) renderSlots(o.slots); else loadSlots();
        loadFiles();
      }).catch(function () { showNavToast('⚠ 请求失败', true); });
  }

  // 📄 文件操作 (直接是按钮, 不再藏在二级菜单里)
  function currentFilePick() {
    const sel = $('cnb-buf');
    if (!sel || !sel.selectedIndex || sel.selectedIndex < 0) return null;
    const o = sel.options[sel.selectedIndex];
    if (!o) return null;
    return { id: o.value, text: o.textContent };
  }
  function refreshLists(files, slots, pickFile) {
    if (Array.isArray(files)) renderFiles(files, pickFile); else loadFiles(pickFile);
    if (Array.isArray(slots)) renderSlots(slots); else loadSlots();
  }

  // ＋新建文件
  //   ⚠️ 不用浏览器原生 prompt(): 侧栏 iframe 里可能被拦/静默返回 null → 点了没反应
  function createFileUI() {
    const doCreate = function (name) {
      fetch('/api/files/tree-create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name }) })
        .then(r => r.json()).then(function (d) {
          if (!d || d.error) { showNavToast('⚠ 新建失败: ' + ((d && d.error) || ''), true); return; }
          showNavToast('＋ 已新建 ' + d.file + ' (空树) — 选中它即导入当前缓冲区');
          refreshLists(d.files, d.slots, d.abs || d.file);
        }).catch(function () { showNavToast('⚠ 新建请求失败', true); });
    };
    if (typeof window.openInputModal === 'function') {
      window.openInputModal({
        title: '＋ 新建树文件',
        fields: [{ key: 'name', label: '文件名 (存到 exports/, 建一棵空树)', value: '新树' }],
        onOk: function (v) {
          const n = String((v && v.name) || '').trim();
          if (n) doCreate(n); else showNavToast('⚠ 文件名不能为空', true);
        }
      });
      return;
    }
    const name = prompt('新建树文件名 (存到 exports/, 建一个空树):', '新树');
    if (name === null) return;
    doCreate(name);
  }

  // ✎重命名当前文件
  function renameFileUI() {
    const pick = currentFilePick();
    if (!pick || pick.id === 'main') { showNavToast('⚠ 先在 📄 文件列表里选中一个文件 (主树不能改名)', true); return; }
    const old = pick.text.replace(/^\d+\.\s*(●\s*)?/, '').replace(/\s*·\s*\d+块$/, '');
    const doRename = function (name) {
      fetch('/api/files/tree-rename', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: pick.id, name: name }) })
        .then(r => r.json()).then(function (d) {
          if (!d || d.error) { showNavToast('⚠ 重命名失败: ' + ((d && d.error) || ''), true); return; }
          showNavToast('✎ 已重命名 → ' + d.file);
          refreshLists(d.files, d.slots, d.abs || d.file);
        }).catch(function () { showNavToast('⚠ 重命名请求失败', true); });
    };
    if (typeof window.openInputModal === 'function') {
      window.openInputModal({
        title: '✎ 重命名文件',
        fields: [{ key: 'name', label: '新文件名 (同目录)', value: old }],
        onOk: function (v) {
          const n = String((v && v.name) || '').trim();
          if (n) doRename(n); else showNavToast('⚠ 文件名不能为空', true);
        }
      });
      return;
    }
    const name = prompt('重命名为 (同目录):', old);
    if (name === null) return;
    doRename(name);
  }

  // 🗑删除当前文件 (页面内确认弹窗, 不用原生 confirm — 侧栏里可能被拦)
  function deleteFileUI() {
    const pick = currentFilePick();
    if (!pick || pick.id === 'main') { showNavToast('⚠ 先在 📄 文件列表里选中一个文件 (主树不能删除)', true); return; }
    const doDelete = function () {
      fetch('/api/files/tree-delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: pick.id }) })
        .then(r => r.json()).then(function (d) {
          if (!d || d.error) { showNavToast('⚠ 删除失败: ' + ((d && d.error) || ''), true); return; }
          showNavToast('🗑 已删除 ' + pick.id);
          refreshLists(d.files, d.slots);
        }).catch(function () { showNavToast('⚠ 删除请求失败', true); });
    };
    if (typeof window.showConfirm === 'function') {
      window.showConfirm('🗑 删除文件', pick.id + '\n(磁盘文件会被删除; 已导入到缓冲区的副本不受影响)', '删除', doDelete);
      return;
    }
    if (!window.confirm('删除文件 ' + pick.id + '？\n(磁盘文件会被删除; 已导入到缓冲区的副本不受影响)')) return;
    doDelete();
  }

  // ❓ 使用说明弹窗
  function openHelp() {
    const m = $('modal-help');
    if (!m) return;
    // 🖥 页面 UI 缩放 (html style.zoom, 默认 1.3) 会让 vh/px 放大 → 弹窗会超出屏幕
    //    这里按 zoom 折算可用布局尺寸, 保证整窗 (含「知道了」按钮) 都在视口内
    try {
      const z = parseFloat(localStorage.getItem('qt-zoom') || '1.3') || 1.3;
      const box = m.querySelector('.modal-box');
      if (box) {
        const availH = window.innerHeight / z, availW = window.innerWidth / z;
        box.style.height = Math.max(320, Math.min(760, availH * 0.9)) + 'px';
        box.style.width = Math.max(320, Math.min(900, availW * 0.92)) + 'px';
      }
    } catch (e) {}
    m.classList.add('active');
    const btn = $('help-close');
    if (btn) setTimeout(function () { try { btn.focus(); } catch (e) {} }, 30);
  }
  function closeHelp() {
    const m = $('modal-help');
    if (m) m.classList.remove('active');
  }
  if (!window.__helpKeysBound) {
    window.__helpKeysBound = 1;
    document.addEventListener('keydown', function (e) {
      const m = $('modal-help');
      if (!m || !m.classList.contains('active')) return;
      if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); closeHelp(); }
    }, true);
    document.addEventListener('mousedown', function (e) {
      const m = $('modal-help');
      if (m && e.target === m) closeHelp();
    });
  }
  window.nav2dOpenHelp = openHelp;
  window.nav2dCloseHelp = closeHelp;

  function bindNavHead() {
    // 注: #nav2d-back / #nav2d-reroot 由 init.js 绑定, 此处跳过, 防重复导航(点一次退两层)
    navBtns('back').forEach(function (b) {
      if (b.id === 'nav2d-back' || b.dataset.navBound) return;
      b.dataset.navBound = '1';
      b.addEventListener('click', function (e) { e.preventDefault(); back(); });
    });
    navBtns('root').forEach(function (b) {
      if (b.id === 'nav2d-reroot' || b.dataset.navBound) return;
      b.dataset.navBound = '1';
      b.addEventListener('click', function (e) { e.preventDefault(); gotoRoot(); });
    });
    navBtns('down').forEach(function (b) {
      if (b.dataset.navBound) return;
      b.dataset.navBound = '1';
      b.addEventListener('click', function (e) { e.preventDefault(); descendSelected(); });
    });
    navBtns('edit').forEach(function (b) {
      if (b.dataset.navBound) return;
      b.dataset.navBound = '1';
      b.addEventListener('click', function (e) { e.preventDefault(); editSelected(); });
    });
    navBtns('exec').forEach(function (b) {
      if (b.dataset.navBound) return;
      b.dataset.navBound = '1';
      b.addEventListener('click', function (e) { e.preventDefault(); executeSelected(); });
    });
    const hc = $('help-close'); if (hc) hc.addEventListener('click', closeHelp);
    const bs = $('be-save');   if (bs) bs.addEventListener('click', saveBlockEditor);
    const bn = $('be-newsub');  if (bn) bn.addEventListener('click', newSubFromEditor);
    // 🌳 缓冲区 / 文件列表 / 导入导出
    navBtns('import').forEach(function (b) { if (b.dataset.navBound) return; b.dataset.navBound = '1'; b.addEventListener('click', function (e) { e.preventDefault(); importLocalFile(); }); });
    navBtns('importfile').forEach(function (b) { if (b.dataset.navBound) return; b.dataset.navBound = '1'; b.addEventListener('click', function (e) { e.preventDefault(); importSelectedFile(); }); });
    navBtns('export').forEach(function (b) { if (b.dataset.navBound) return; b.dataset.navBound = '1'; b.addEventListener('click', function (e) { e.preventDefault(); exportTree(); }); });
    navBtns('reload').forEach(function (b) { if (b.dataset.navBound) return; b.dataset.navBound = '1'; b.addEventListener('click', function (e) { e.preventDefault(); switchSlot(curBufId); }); });
    navBtns('close').forEach(function (b) { if (b.dataset.navBound) return; b.dataset.navBound = '1'; b.addEventListener('click', function (e) { e.preventDefault(); closeBuffer(); }); });
    [['filecreate', createFileUI], ['filerename', renameFileUI], ['filedelete', deleteFileUI]].forEach(function (pair) {
      navBtns(pair[0]).forEach(function (b) {
        if (b.dataset.navBound) return; b.dataset.navBound = '1';
        b.addEventListener('click', function (e) { e.preventDefault(); pair[1](); });
      });
    });
    // ❓ 使用说明 (弹窗: 使用技巧 + 常用按键 + 手势速查)
    navBtns('help').forEach(function (b) {
      if (b.dataset.navBound) return; b.dataset.navBound = '1';
      b.addEventListener('click', function (e) { e.preventDefault(); openHelp(); });
    });

    // 📏 底部悬浮条实际高度 → CSS 变量 --cnb-h
    // 窄屏 (DSH 侧栏) 下悬浮条可能叠到 3~5 行, toast 若仍固定在 bottom:14px 就会盖住按钮,
    // 这里把测量值交给 CSS, 让 toast 自动抬到悬浮条上方。
    (function bindNavbarHeightVar() {
      const nb = document.getElementById('cube-navbar');
      if (!nb || nb.dataset.hVarBound) return;
      nb.dataset.hVarBound = '1';
      const applyH = function () {
        const h = Math.round(nb.getBoundingClientRect().height) || 0;
        document.documentElement.style.setProperty('--cnb-h', h + 'px');
      };
      applyH();
      if (window.ResizeObserver) { try { new ResizeObserver(applyH).observe(nb); } catch (e) {} }
      window.addEventListener('resize', applyH);
      // 展开/换肤/槽位变化后行数会变, 延迟再量一次
      setTimeout(applyH, 400); setTimeout(applyH, 1500);
    })();

    // 🎨 皮肤 / 主题
    const skinSel = $('cnb-skin');
    if (skinSel && !skinSel.dataset.bound) {
      skinSel.dataset.bound = '1';
      if (typeof window.cube3dSkinList === 'function') {
        skinSel.innerHTML = '';
        window.cube3dSkinList().forEach(function (sk) {
          const o = document.createElement('option');
          o.value = sk.id; o.textContent = sk.name;
          skinSel.appendChild(o);
        });
        if (typeof window.cube3dGetSkin === 'function') skinSel.value = window.cube3dGetSkin();
      }
      skinSel.addEventListener('change', function () {
        if (typeof window.cube3dSetSkin !== 'function') return;
        const id = window.cube3dSetSkin(skinSel.value);
        showNavToast('🎨 皮肤: ' + (skinSel.selectedOptions[0] || {}).textContent);
        // 换肤后重贴六面 (配色/网格/文字都变了)
        if (window.nav2dInvalidate3DNode) window.nav2dInvalidate3DNode();
        fetchTree(function () { render(); if (nav3dActive) applyTo3D(); });
      });
    }

    const bufSel = $('cnb-buf');       // 📄 文件列表 → 只选文件, 不自动导入 (防误覆盖); 点「📥 导入选中」才导入当前缓冲区
    if (bufSel && !bufSel.dataset.bound) {
      bufSel.dataset.bound = '1';
      bufSel.addEventListener('change', function () {
        pendingImportFile = bufSel.value || null;
        if (pendingImportFile) showNavToast('📄 已选文件 — 点「📥 导入选中」导入到当前缓冲区');
      });
    }
    const tabSel = $('cnb-tabs');      // 🧩 缓冲区 → 点谁切谁 (空槽也切)
    if (tabSel && !tabSel.dataset.bound) {
      tabSel.dataset.bound = '1';
      tabSel.addEventListener('change', function () { switchSlot(tabSel.value); });
    }
    loadFiles(); loadSlots();

    // 🔽 按钮面板展开/收起 (状态存 localStorage; 收起后整个面板只剩一颗小箭头)
    (function bindNavbarToggle() {
      const nb = document.getElementById('cube-navbar');
      const btn = $('cnb-toggle');
      if (!nb || !btn || btn.dataset.bound) return;
      btn.dataset.bound = '1';
      const KEY = 'cnbPanelCollapsed';
      const apply = function (collapsed) {
        nb.classList.toggle('collapsed', !!collapsed);
        btn.textContent = collapsed ? '▲' : '▼';
        btn.title = collapsed ? '展开按钮面板' : '收起按钮面板';
        btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      };
      let saved = false;
      try { saved = localStorage.getItem(KEY) === '1'; } catch (e) {}
      apply(saved);
      const toggle = function () {
        const next = !nb.classList.contains('collapsed');
        apply(next);
        try { localStorage.setItem(KEY, next ? '1' : '0'); } catch (e) {}
        // 高度变了 → --cnb-h 由 ResizeObserver 自动重算, 无需再派发 resize (那会额外触发一次 setSize)
      };
      btn.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        toggle();
      });
      window.cnbTogglePanel = toggle;   // 🔽 R'R+9 手势也走这里
      // Ctrl+Alt+B 同样可切换
      document.addEventListener('keydown', function (e) {
        if (e.ctrlKey && e.altKey && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); btn.click(); }
      });
    })();

    // 📶 设备 MAC 输入框: 回显 config → 写入 config.json → 用它启动本地 BLE 监听
    (function bindMacInput() {
      const inp = $('cnb-mac');
      const conn = $('cnb-mac-connect');
      const state = $('cnb-mac-state');
      if (!inp || !conn || inp.dataset.bound) return;
      inp.dataset.bound = '1';
      const RE = /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/;
      const LSKEY = 'cnbLastMac';
      const setState = function (txt, cls) {
        if (!state) return;
        state.textContent = txt;
        state.className = 'cnb-mac-state' + (cls ? ' ' + cls : '');
      };
      const markValid = function () {
        const ok = RE.test((inp.value || '').trim());
        inp.classList.toggle('invalid', !ok && !!inp.value.trim());
        return ok;
      };
      // 回显: 服务端 config 优先, 失败再用上次输入
      fetch('/ble-mac', { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (d) { if (d && d.mac && !inp.value) { inp.value = d.mac; } markValid(); })
        .catch(function () {
          try { const v = localStorage.getItem(LSKEY); if (v && !inp.value) inp.value = v; } catch (e) {}
          markValid();
        });
      const refreshState = function () {
        fetch('/ble-status', { cache: 'no-store' })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (!d) return;
            if (d.cubeConnected) setState('● 已连', 'on');
            else if (d.ganbleRunning) setState('○ 扫描中', 'off');
            else setState('× 未启动', '');
          })
          .catch(function () { setState('—', ''); });
      };
      const connect = function () {
        const mac = (inp.value || '').trim().toUpperCase();
        if (!RE.test(mac)) { markValid(); showNavToast('📶 MAC 格式不对: ' + (mac || '(空)')); return; }
        inp.value = mac;
        inp.classList.remove('invalid');
        try { localStorage.setItem(LSKEY, mac); } catch (e) {}
        setState('… 写入', '');
        fetch('/ble-mac', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mac: mac })
        }).then(function (r) { return r.json(); }).then(function (d) {
          if (!d || !d.ok) { showNavToast('📶 保存失败: ' + ((d && d.error) || '未知')); setState('× 失败', ''); return; }
          setState('… 启动', '');
          return fetch('/ble-start', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mac: mac })
          }).then(function (r) { return r.json(); }).then(function (b) {
            showNavToast('📶 ' + mac + ' → ' + ((b && b.error) ? ('启动失败: ' + b.error) : '监听已启动, 转一下魔方唤醒'));
            setTimeout(refreshState, 700);
          });
        }).catch(function (e) { showNavToast('📶 连接失败: ' + e.message); setState('× 失败', ''); });
      };
      inp.addEventListener('input', markValid);
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); connect(); } });
      conn.addEventListener('click', function (e) { e.preventDefault(); connect(); });
      markValid();
      refreshState();
      setInterval(refreshState, 8000);
    })();

    // ⏱ 超时舍弃时长: 滑块 + 数字框双向同步 → POST /nav-partial (服务端立刻重设给导航器, 不用重启)
    (function bindPartialTune() {
      const sl = $('cnb-partial-slider');
      const num = $('cnb-partial');
      const st = $('cnb-partial-state');
      if (!sl || !num || sl.dataset.bound) return;
      sl.dataset.bound = '1';
      const MIN = parseInt(sl.getAttribute('min'), 10) || 200;
      const MAX = parseInt(sl.getAttribute('max'), 10) || 5000;
      const KEY = 'cnbPartialMs';
      const clamp = function (v) { return Math.max(MIN, Math.min(MAX, Math.round(v))); };
      const setState = function (t, cls) {
        if (!st) return;
        st.textContent = t;
        st.className = 'cnb-mac-state' + (cls ? ' ' + cls : '');
      };
      const paint = function (v) { sl.value = String(v); num.value = String(v); };
      const remember = function (v) { try { localStorage.setItem(KEY, String(v)); } catch (e) {} };
      let lastSent = null;      // 去重: change 与 blur 会连着触发, 值没变就不必重复 POST
      let userEdited = false;   // ⚠️ 只有用户真的动过才允许提交
      // 原因: 浏览器刷新会"恢复表单状态", 把上次遗留的数字塞回 input, 随后 blur 一触发
      //       就会把这个旧值写回服务器 (实测 1500 被莫名改成 800/850)。恢复出来的值不算用户操作。
      const push = function () {
        if (!userEdited) return;
        const ms = clamp(parseInt(num.value, 10) || 1500);
        paint(ms);
        if (ms === lastSent) return;
        lastSent = ms;
        setState('… 写入', '');
        fetch('/nav-partial', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ms: ms })
        }).then(function (r) { return r.json(); }).then(function (d) {
          if (!d || !d.ok) { setState('× ' + ((d && d.error) || '失败'), 'off'); lastSent = null; return; }
          paint(d.ms); remember(d.ms); lastSent = d.ms;
          setState('● ' + d.ms + 'ms', 'on');
          showNavToast('⏱ 超时舍弃 = ' + d.ms + 'ms');
        }).catch(function (e) { setState('× ' + e.message, 'off'); lastSent = null; });
      };
      // 滑块: 拖动时实时跟着数字框走, 松手(change)才提交
      //   ⚠️ 面板收起时滑块是 display:none, 不该再提交 (否则收起/展开时的间接事件会误改值)
      const nbEl = document.getElementById('cube-navbar');
      const markUser = function () { userEdited = true; };
      sl.addEventListener('pointerdown', markUser);
      sl.addEventListener('keydown', markUser);
      num.addEventListener('pointerdown', markUser);
      sl.addEventListener('input', function () { userEdited = true; num.value = sl.value; });
      sl.addEventListener('change', function () {
        if (nbEl && nbEl.classList.contains('collapsed')) return;
        push();
      });
      // 数字框: 打字就自动提交(防抖), 另外回车/失焦立即提交
      //   ⚠️ 只挂 change 不行 —— change 要等失焦才触发, 输入后不点别处就等于没保存
      let typeTimer = null;
      const pushDebounced = function () {
        clearTimeout(typeTimer);
        typeTimer = setTimeout(push, 500);
      };
      num.addEventListener('input', function () { userEdited = true; pushDebounced(); });
      num.addEventListener('change', function () { clearTimeout(typeTimer); push(); });
      num.addEventListener('blur', function () { clearTimeout(typeTimer); push(); });
      num.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); num.blur(); } });
      // 初值: 服务端为准, 失败退上次本地值
      fetch('/nav-partial', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) {
        if (d && typeof d.ms === 'number') { paint(d.ms); lastSent = d.ms; setState('● ' + d.ms + 'ms', 'on'); remember(d.ms); return; }
        throw new Error('no ms');
      }).catch(function () {
        let v = 1500;
        try { const lv = parseInt(localStorage.getItem(KEY), 10); if (isFinite(lv)) v = clamp(lv); } catch (e) {}
        paint(v);
        lastSent = v;      // ⚠️ 兜底值也算"已确认": 否则一次 blur 就把本地旧值写回服务器
      });
    })();
    const bc = $('be-cancel'); if (bc) bc.addEventListener('click', closeBlockEditor);
    const bx = $('be-clear');  if (bx) bx.addEventListener('click', clearBlockEditor);
    const dots = document.querySelectorAll('#be-dot .be-dot');
    Array.prototype.forEach.call(dots, function (b) {
      b.addEventListener('click', function () {
        beDot = b.getAttribute('data-dot') || '';
        syncDotButtons();
      });
    });
    const m = $('modal-block-edit');
    if (m) {
      m.addEventListener('mousedown', function (e) { if (e.target === m) closeBlockEditor(); });
      m.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && e.target && e.target.classList && e.target.classList.contains('be-inp')) { e.preventDefault(); saveBlockEditor(); }
        else if (e.key === 'Escape') { e.preventDefault(); closeBlockEditor(); }
      });
    }
    // ⌨ 快捷键: Alt+↑ 上一级 / Alt+↓ 下一级 / Alt+Enter 编辑当前方块
    document.addEventListener('keydown', function (e) {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target;
      const tag = (t && t.tagName) || '';
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (t && t.isContentEditable)) return;
      if ($('modal-block-edit') && $('modal-block-edit').classList.contains('active')) return;
      if (e.key === 'ArrowUp') { e.preventDefault(); back(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); descendSelected(); }
      else if (e.key === 'Enter') { e.preventDefault(); editSelected(); }
      else return;
      syncHeadButtons();
    });
    // 初始一次同步 (默认 3D 树模式下 2D 面板不打开, 靠这个把按钮状态/路径拉准)
    if (!cubeTree && !navState) {
      fetchTree(function () { try { syncHeadButtons(); } catch (e) {} });
    } else {
      try { syncHeadButtons(); } catch (e) {}
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindNavHead);
  else bindNavHead();

  // 根据绝对路径取节点 (root=[] → cubeTree)
  function nodeAt(path) {
    let n = cubeTree;
    for (const seg of path || []) {
      if (!n || !n.faces || !n.faces[seg.face]) return null;
      const s = n.faces[seg.face][seg.block - 1];
      if (!s || !s.sub) return null;
      n = s.sub;
    }
    return n;
  }

  // 显示临时提示
  function showNavToast(msg) { if (typeof showToast === 'function') showToast(msg, false); }

  // ---- 公开: 供 init / cube3d 调用 ----
  window.nav2dOpen = function (bool) {
    const p = $('nav2d-panel');
    if (!p) return;
    const open = (bool === undefined) ? (p.style.display !== 'block') : !!bool;
    p.style.display = open ? 'block' : 'none';
    if (open) fetchTree(render);
    return open;
  };
  window.nav2dHandleEvent = onNavEvent;        // 供 cube3d WS 调用
  window.nav2dRefresh = function () { fetchTree(render); };
  // 绑定树模式: 临时把本地树换成服务器下发的绑定目录树(退出时 nav2dRefresh 恢复)
  window.__nav2dSetLocalTree = function (t, keepPath) {
    cubeTree = t || cubeTree; renderRoot = cubeTree;
    if (!keepPath && navState) navState.path = [];   // keepPath=true: 保留当前导航位置 (实时添加后原地刷新)
    render();
  };
  window.nav2dDrill = drill;
  window.nav2dBack = back;
  window.nav2dDown = descendSelected;              // ⬇ 下一级
  window.nav2dExec = executeSelected;              // ▶ 执行当前选中方块 (同 RR'+1)
  window.nav2dEdit = editSelected;                // ✏️ 编辑当前方块
  window.nav2dEditBlock = openBlockEditor;        // 指定块编辑 (face, block)
  window.__nav2dOnNavSet = function (nav) { adoptNav(nav); };
  window.__nav2dGetCurRoot = getCurRoot;
  window.nav2dSet3D = setNav3D;                // 递归 2D → 3D 贴面开关
  window.nav2dRefresh3D = applyTo3D;
  // 供外部失效 3D 节点缓存 (实时添加后强制用新树渲染)
  window.nav2dInvalidate3DNode = function () { _nav3dNode = null; };
  window.nav2dClickBlock = clickBlock;         // 3D 魔方点击块 → 递归导航

  // ---- 右键上下文菜单: 两态编辑 / 清空 / 进入 / 触发 ----
  function cellPos(e) {
    const cell = e.target.closest('.nav2d-cell');
    if (!cell) return null;
    return {
      face: cell.getAttribute('data-face'),
      block: parseInt(cell.getAttribute('data-block'), 10),
      type: cell.getAttribute('data-type')
    };
  }
  function renderCtxMenu(x, y) {
    let menu = $('nav2d-ctx');
    if (!menu) {
      menu = document.createElement('div');
      menu.id = 'nav2d-ctx';
      menu.className = 'nav2d-ctx';
      document.body.appendChild(menu);
    }
    if (!ctxMenu) { menu.style.display = 'none'; return; }
    const hasSub = ctxMenu.hasSub || ctxMenu.type === 'sub' || ctxMenu.type === 'two';
    const hasAction = ctxMenu.hasAction;
    const isEmpty = ctxMenu.isEmpty;
    menu.innerHTML = '';
    const mk = (label, act) => { const b = document.createElement('button'); b.textContent = label; b.addEventListener('mousedown', e => { e.stopPropagation(); act(); hideCtx(); }); menu.appendChild(b); };
    if (isEmpty) {
      // 空块: 新建动作 / 新建子体
      mk('＋ 新建动作', () => {
        navPrompt('＋ 新建动作', '快捷键动作 (如 Super+2 / =hello / !script)', 'Super+1', function (a) {
          a = String(a || '').trim();
          if (!a) return;
          setBlock(ctxMenu.face, ctxMenu.block, { type:'action', label: a, action: a });
        });
      });
      mk('📂 新建子体', () => {
        navPrompt('📂 新建子体', '子体名', '子体', function (n) {
          n = String(n || '').trim();
          if (!n) return;
          const node = { meta:{ label:n, kind:'folder' }, faces:{ U:[],D:[],F:[],B:[],R:[],L:[] } };
          setBlock(ctxMenu.face, ctxMenu.block, { type:'folder', label:n, sub:node });
        });
      });
    } else {
      if (hasSub) mk('📂 进入(下钻)', () => drill(ctxMenu.face, ctxMenu.block));
      if (hasAction) mk('⚡ 触发动作', () => {
        fetch('/nav-enter', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ face: ctxMenu.face, block: ctxMenu.block }) })
          .then(r=>r.json()).then(()=>{}).catch(()=>{});
      });
      // 设置/修改动作 (对任何非空块可用): 保留 sub, 更新 action
      mk('✏️ 设置动作', () => {
        const cur = nodeAt(drillPath);
        const s = cur && cur.faces && cur.faces[ctxMenu.face] && cur.faces[ctxMenu.face][ctxMenu.block - 1] || {};
        const prev = (s.action !== undefined && s.action !== '') ? s.action : (s.label || '');
        navPrompt('✏️ 设置动作', '动作 (如 Super+2 / =hello / !script)', prev, function (a) {
          a = String(a == null ? '' : a).trim();
          setBlock(ctxMenu.face, ctxMenu.block, { type: s.type || 'action', label: a, action: a });
        });
      });
      mk('🔗 挂子体(两态化)', () => attachSub(ctxMenu.face, ctxMenu.block));
      mk('🗑 清空', () => setBlock(ctxMenu.face, ctxMenu.block, { type:'empty', label:'' }));
    }
    // 导航操作: 返回上一级 / 返回根 (始终可用)
    mk('⬆ 返回上一级', () => back());
    mk('⌂ 返回根', () => {
      fetch('/nav-reset', { method:'POST', headers:{'Content-Type':'application/json'}, body:'{}' })
        .then(r => r.json()).then(function(){ fetchTree(render); }).catch(function(){});
    });
    menu.style.display = 'block';
    menu.style.left = Math.min(x, window.innerWidth - 190) + 'px';
    menu.style.top = Math.min(y, window.innerHeight - 200) + 'px';
  }
  function hideCtx() { const m = $('nav2d-ctx'); if (m) m.style.display = 'none'; ctxMenu = null; }
  // 挂子体: 保留现有 action, 加一个全新空子体 → 两态块
  function attachSub(face, block) {
    if (!cubeTree) return;
    const cur = nodeAt(drillPath);
    const slot = cur && cur.faces && cur.faces[face] && cur.faces[face][block - 1];
    if (!slot) return;
    // 无名字则给一个默认名; 两态化
    fetch('/cube-set', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: drillPath.concat([{ face: face, block: block }]),
        slot: {
          type: slot.type || 'action',
          label: (slot.label || '区块') + ' › 子体',
          action: slot.action !== undefined ? slot.action : undefined,
          ref: slot.ref !== undefined ? slot.ref : undefined,
          sub: { meta: { label: (slot.label || '区块') + '子体', kind: 'folder' }, faces: { U: [], D: [], F: [], B: [], R: [], L: [] } }
        }
      })
    }).then(r => r.json()).then(() => fetchTree(render)).catch(() => {});
  }
  // 设置块 (两态/清空共用): 若 slot.action 是 undefined 则只更新 action
  function setBlock(face, block, slot) {
    if (!cubeTree) return;
    const cur = nodeAt(drillPath);
    const old = cur && cur.faces && cur.faces[face] && cur.faces[face][block - 1] || {};
    const merged = {
      type: slot.type || old.type || 'action',
      label: slot.label !== undefined ? slot.label : (old.label || ''),
      action: slot.action !== undefined ? slot.action : old.action,
      ref: slot.ref !== undefined ? slot.ref : old.ref
    };
    if (slot.sub) merged.sub = slot.sub;
    else if (old.sub) merged.sub = old.sub;
    // 🎨 保留扩展字段 (圆点/图片/音效/链接), 避免改动作时丢标记
    ['dot', 'image', 'sound', 'link', 'attrs'].forEach(function (k) {
      if (slot[k] !== undefined) { if (slot[k] !== null && slot[k] !== '') merged[k] = slot[k]; }
      else if (old[k] !== undefined) merged[k] = old[k];
    });
    fetch('/cube-set', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: drillPath.concat([{ face: face, block: block }]), slot: merged })
    }).then(r => r.json()).then(() => fetchTree(render)).catch(() => {});
  }

  // ---- 事件代理 ----
  document.addEventListener('click', function (e) {
    // 点击空白处关闭菜单
    if (!e.target.closest('.nav2d-ctx') && !e.target.closest('.nav2d-cell')) hideCtx();
    // 单击子体块 → 下钻
    const cell = e.target.closest('.nav2d-cell[data-sub]');
    if (cell && !e.target.closest('.nav2d-ctx')) {
      const f = cell.getAttribute('data-face');
      const b = parseInt(cell.getAttribute('data-block'), 10);
      drill(f, b);
    }
  });
  document.addEventListener('contextmenu', function (e) {
    // 仅在 2D 面板内拦截右键; 面板外交给浏览器默认
    if (!e.target.closest('#nav2d-panel')) return;
    e.preventDefault();
    const pos = cellPos(e);
    if (!pos) { hideCtx(); return; }
    const cur = nodeAt(drillPath);
    const slot = cur && cur.faces && cur.faces[pos.face] && cur.faces[pos.face][pos.block - 1];
    const hasAction = slot ? (slot.action !== undefined && slot.action !== '') : false;
    const hasSub = slot ? !!slot.sub : false;
    ctxMenu = { face: pos.face, block: pos.block, type: pos.type || (slot ? (slot.type || 'empty') : 'empty'), hasAction: hasAction, hasSub: hasSub, isEmpty: !slot || slot.type === 'empty' };
    renderCtxMenu(e.clientX, e.clientY);
  });

  function esc(s) { return (s || '').replace(/[<>&"]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c])); }

  // ═══════════════════════════════════════════════════════════════════════
  // ⌨️ 网页端键盘导航 (2026-12-24):
  //    Backspace = 上一级 (back) · Enter = 下一级 (descendSelected) ·
  //    ↑↓←→ = 当前面 3×3 内移动选中 · F2 = 编辑当前块 (弹输入框) ·
  //    F3..F8 = 切面 U/D/F/B/R/L (顺序同 FACE_ORDER)
  //    输入框 / 弹窗 / 阅读器 / 绑定浮层 打开时不抢键。
  // ═══════════════════════════════════════════════════════════════════════
  (function bindNavKeys() {
    if (window.__navKeysBound) return;
    window.__navKeysBound = 1;
    var FACE_BY_FN = { F3: 'U', F4: 'D', F5: 'F', F6: 'B', F7: 'R', F8: 'L' };
    function moveSel(dr, dc) {
      if (!navState || !navState.face) return;
      var cur = parseInt(navState.selected, 10) || 1;
      var r = Math.floor((cur - 1) / 3), c = (cur - 1) % 3;
      var nr = Math.max(0, Math.min(2, r + dr)), nc = Math.max(0, Math.min(2, c + dc));
      var n = nr * 3 + nc + 1;
      if (n === cur) return;              // 已在边上 → 不动
      clickBlock(navState.face, n);
    }
    function focusFaceKey(f) {
      if (!navState) return;
      if (navState.face === f) return;
      var b = parseInt(navState.selected, 10) || 1;   // 换面保留同一格号
      clickBlock(f, b);
    }
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.altKey || e.metaKey) return;         // 组合键留给别的处理器 (Alt+↑↓ 仍走旧快捷键)
      var t = e.target || {};
      var tag = String(t.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return;
      if (document.querySelector('.modal-overlay.active')) return;
      var bo = document.getElementById('bind-overlay');
      if (bo && bo.classList.contains('active')) return;
      var ro = document.getElementById('reader-overlay');
      if (ro && !ro.hidden) return;
      var k = e.key;
      if (k === 'Backspace') { e.preventDefault(); back(); return; }
      if (k === 'Enter') { e.preventDefault(); descendSelected(); return; }
      if (k === 'F2') { e.preventDefault(); editSelected(); return; }
      if (FACE_BY_FN[k]) { e.preventDefault(); focusFaceKey(FACE_BY_FN[k]); return; }
      if (k === 'ArrowLeft') { e.preventDefault(); moveSel(0, -1); return; }
      if (k === 'ArrowRight') { e.preventDefault(); moveSel(0, 1); return; }
      if (k === 'ArrowUp') { e.preventDefault(); moveSel(-1, 0); return; }
      if (k === 'ArrowDown') { e.preventDefault(); moveSel(1, 0); return; }
    }, true);
  })();
})();
