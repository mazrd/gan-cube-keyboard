// ================================================================
// lib/binder/cube3d.js — // 3D 预览: Three.js 魔方/手势高亮/vocab 面片/WebSocket 同步 + cube 状态
// 由 scripts/split-binder.py 自动切分 (行为零变化重构)
// ================================================================

// ---- Cube Panel State (Three.js 3D preview) ----
// Integer 0x colors for Three.js (distinct from FACE_COLORS CSS strings)
const CUBE_COLORS = {
  U: 0xf4f6f9, D: 0xf6df6f, F: 0x7fce9a,
  B: 0x7fb3f0, R: 0xf2857e, L: 0xf7a35c
};
  // ══════════════════════════════════════════════════════════════
  // 🎨 皮肤 (skin / theme) — 一套皮肤 = 面配色 + 网格 + 文字 + 内胆 + 面板底 (+ 网页主题)
  //    palettes[face] = [实块底, 网格/边框, 空块底]
  // ══════════════════════════════════════════════════════════════
  var SKINS = {
    classic: {
      name: '🎨 经典粉彩', theme: 'classic',
      text: '#1f2c46', num: '#26334d', dim: '#5b6a86', sel: '#ffd500',
      grid: '#e7ebf1', gridAlpha: 0.9, rim: 0,
      core: 0x272d3a, spec: 0x8a92a4,
      panel: 'radial-gradient(circle at 50% 42%, #1d2334 0%, #12172a 62%, #0b0f1d 100%)',
      palettes: {
        U: ['#f4f6f9', '#c9cfd9', '#aeb6c2'], D: ['#f6df6f', '#d9bd4e', '#b8a35c'],
        F: ['#7fce9a', '#5da97c', '#79a489'], B: ['#7fb3f0', '#5c8fd4', '#7b93bd'],
        R: ['#f2857e', '#d45f58', '#bd7a76'], L: ['#f7a35c', '#db8138', '#c08a62']
      }
    },
    midnight: {
      name: '🌙 极夜', theme: 'midnight',
      text: '#dbe9f8', num: '#8fb3d9', dim: '#7f9bbd', sel: '#ffd23f',
      grid: '#0b1220', gridAlpha: 0.95, rim: 0,
      core: 0x11161f, spec: 0x5d6b80,
      panel: 'radial-gradient(circle at 50% 42%, #131c2c 0%, #0b111c 65%, #05080e 100%)',
      palettes: {
        U: ['#2b3a52', '#17222f', '#1f2b3c'], D: ['#4a3f16', '#2a2410', '#382f13'],
        F: ['#17402d', '#0d2419', '#132f22'], B: ['#16304d', '#0c1c2d', '#122740'],
        R: ['#4a1f22', '#2b1113', '#38181a'], L: ['#4a3018', '#2b1b0d', '#372412']
      }
    },
    cyber: {
      name: '⚡ 赛博霓虹', theme: 'cyber',
      text: '#04121a', num: '#062030', dim: '#0d6070', sel: '#ffe14d',
      grid: '#050a12', gridAlpha: 0.95, rim: 0,
      core: 0x0a0f18, spec: 0x39e6ff,
      panel: 'radial-gradient(circle at 50% 40%, #131a2e 0%, #0a0f1c 60%, #05070f 100%)',
      palettes: {
        U: ['#8ef7ff', '#0b2b38', '#5fd8e8'], D: ['#ffe066', '#3a2f06', '#e8c74a'],
        F: ['#7dffb0', '#082a18', '#5ae08d'], B: ['#7fb8ff', '#0a1f38', '#5c95e0'],
        R: ['#ff8ad4', '#360a24', '#e06cb2'], L: ['#ffb37a', '#341a08', '#e0955c']
      }
    },
    paper: {
      name: '📜 暖纸', theme: 'paper',
      text: '#3b2f22', num: '#5b4a37', dim: '#8a7761', sel: '#c9510c',
      grid: '#e3d7c4', gridAlpha: 0.95, rim: 0,
      core: 0x6b5b46, spec: 0xc7b79b,
      panel: 'radial-gradient(circle at 50% 42%, #2a2318 0%, #1a1610 62%, #100d09 100%)',
      palettes: {
        U: ['#f6efe2', '#cfc0a8', '#e6dbc9'], D: ['#f0d79a', '#c2a668', '#dcc48b'],
        F: ['#b8cfa4', '#8ba173', '#a7bd93'], B: ['#a8c0d6', '#7d94aa', '#96aec4'],
        R: ['#e0a79a', '#b57d70', '#cf9488'], L: ['#e8bd8e', '#bd9161', '#d4a97c']
      }
    },
    mono: {
      name: '◻ 极简灰阶', theme: 'mono',
      text: '#12161c', num: '#2b3138', dim: '#6b7480', sel: '#ff9500',
      // 文字保持灰阶; 只有【数字】用标准魔方六色 (白/黄/绿/蓝/红/橙)
      numByFace: {
        U: '#ffffff',   // 上 = 白
        D: '#ffd500',   // 下 = 黄
        F: '#009b48',   // 前 = 绿
        B: '#0046ad',   // 后 = 蓝
        R: '#c41e3a',   // 右 = 红
        L: '#ff5800'    // 左 = 橙
      },
      // 灰阶靠【亮度阶梯】区分六个面 (U 最亮 → R 最暗), 网格用深灰把格子切出来
      grid: '#3a4046', gridAlpha: 0.95, rim: 0,
      core: 0x1e2227, spec: 0x8b949e,
      panel: 'radial-gradient(circle at 50% 42%, #24272c 0%, #17191d 62%, #0d0f12 100%)',
      palettes: {
        U: ['#f8f9fa', '#3a4046', '#dfe3e7'],
        D: ['#c2c8ce', '#3a4046', '#a3aab1'],
        F: ['#9aa2aa', '#3a4046', '#7e868e'],
        B: ['#e2e6ea', '#3a4046', '#c3c9cf'],
        R: ['#565c63', '#2b3137', '#3f444a'],
        L: ['#b4bbc2', '#3a4046', '#959ca3']
      }
    }
  };
  var _skinName = 'classic';
  function skin() { return SKINS[_skinName] || SKINS.classic; }
  // 底色亮度 (0..1)
  function _lumOf(hex) {
    try {
      var h = String(hex).replace('#', '');
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    } catch (e) { return 1; }
  }
  // 依据底色亮度选文字色 (深底 → 亮字), 任何皮肤/灰阶皮肤都不会"看不清"
  function _textOn(hex, fallback) {
    return _lumOf(hex) < 0.55 ? '#f2f6fb' : (fallback || '#1f2c46');
  }
  // 格子文字色: 皮肤若给了 textSet (彩色字方案) 就按 底色亮/暗 取对应彩色, 否则回到自动黑白
  // kind: 'num' 编号 | 'main' 内容 | 'sub' 有下一级 | 'empty' 空块
  function _labelColor(SK, cellBg, kind) {
    var TS = SK.textSet;
    if (TS) {
      var set = (_lumOf(cellBg) < 0.58) ? (TS.light || TS.dark) : (TS.dark || TS.light);
      return set[kind] || set.main || _textOn(cellBg, SK.text);
    }
    return _textOn(cellBg, (kind === 'num' ? SK.num : (kind === 'empty' ? SK.dim : SK.text)));
  }
// 🖥 终端内浏览器 (terminal-browser / Electron): 它把每帧画面编码成图像传给终端
//    → 页面持续重绘 = kitty 定时/持续闪屏。检测到就进入「静止渲染」模式。
var IS_TERM_BROWSER = false;
try {
  IS_TERM_BROWSER = (typeof window.terminalBrowser !== 'undefined') ||
                    ((typeof navigator !== 'undefined') && /Electron/i.test(navigator.userAgent || ''));
} catch (e) {}
window.__termBrowser = IS_TERM_BROWSER;
try { if (IS_TERM_BROWSER) document.body.classList.add('term-browser'); } catch (e) {}

const FACE_CENTER = {
  U: { pos: [0, 1.5, 0], rot: [-Math.PI/2, 0, 0] },
  D: { pos: [0, -1.5, 0], rot: [Math.PI/2, 0, 0] },
  F: { pos: [0, 0, 1.5], rot: [0, 0, 0] },
  B: { pos: [0, 0, -1.5], rot: [0, Math.PI, 0] },
  R: { pos: [1.5, 0, 0], rot: [0, Math.PI/2, 0] },
  L: { pos: [-1.5, 0, 0], rot: [0, -Math.PI/2, 0] },
};
let cubeScene, cubeCamera, cubeRenderer, cubeGroup, gestureGroup3d;
let gyroActive = false, gyroTimer = null;
let srcIndicator, curPlane, curDot, blockMarker;
let gestureClearTimer = null;
let cubeWs = null;
let _bindChordBuf = [];   // 绑定模式下缓冲的原子动作 (每 4 动 = 一个绑定选择手势)
let _bindChordTimer = null; // 绑定手势超时(凑不足4个则清空)
let cubePanelVisible = true;
let cubeDirty = true;   // 需要重绘时置 true (静止不重绘, 避免 terminal-browser 闪屏)
let winFaceGrid = {};   // 3D 窗口管理器: face → [ {mesh,mat,colorHex,opacity} x9 ]

// 8. CUBE VISUALIZATION (Three.js 3D preview)
// ================================================================

function makeDisc(radius, color, innerRadius) {
  const geo = innerRadius
    ? new THREE.RingGeometry(innerRadius, radius, 24)
    : new THREE.CircleGeometry(radius, 24);
  const mat = new THREE.MeshBasicMaterial({
    color, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.9
  });
  return new THREE.Mesh(geo, mat);
}

function makeDot(radius, color) {
  const geo = new THREE.SphereGeometry(radius, 8, 8);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, depthTest: false }));
}

function placeOnFace(mesh, face) {
  const c = FACE_CENTER[face];
  mesh.position.set(...c.pos);
  mesh.rotation.set(...c.rot);
}

// Face normal vectors (pointing outward from cube center)
function faceNormal(face) {
  switch (face) {
    case 'U': return new THREE.Vector3(0, 1, 0);
    case 'D': return new THREE.Vector3(0, -1, 0);
    case 'F': return new THREE.Vector3(0, 0, 1);
    case 'B': return new THREE.Vector3(0, 0, -1);
    case 'R': return new THREE.Vector3(1, 0, 0);
    case 'L': return new THREE.Vector3(-1, 0, 0);
    default:  return new THREE.Vector3(0, 1, 0);
  }
}

function blockPosOnFace(face, blockNum) {
  const idx = blockNum - 1;
  const col = idx % 3, row = Math.floor(idx / 3);
  const cx = col - 1;      // -1(left), 0(center), 1(right)
  const cy = 1 - row;      // 1(top), 0(mid), -1(bottom)
  switch (face) {
    case 'U': return new THREE.Vector3(cx, 1.5, -cy);     // z inverted: row0→back
    case 'D': return new THREE.Vector3(cx, -1.5, cy);     // row0→front
    case 'F': return new THREE.Vector3(cx, cy, 1.5);
    case 'B': return new THREE.Vector3(-cx, cy, -1.5);    // x mirrored from behind
    case 'R': return new THREE.Vector3(1.5, cy, -cx);     // z inverted
    case 'L': return new THREE.Vector3(-1.5, cy, cx);
    default:  return new THREE.Vector3(0, 0, 0);
  }
}

// ♻️ 释放 mesh 的 GPU 资源 (geometry + material) — 防止 WebGL 泄漏堆积 (连续转动时页面卡顿 ✗)
function disposeMeshDeep(m) {
  try {
    if (!m) return;
    if (m.geometry && m.geometry.dispose) m.geometry.dispose();
    if (m.material) {
      var mats = Array.isArray(m.material) ? m.material : [m.material];
      for (var i = 0; i < mats.length; i++) {
        try { if (mats[i].map && mats[i].map.dispose) mats[i].map.dispose(); } catch (_e) {}
        try { mats[i].dispose(); } catch (_e) {}
      }
    }
  } catch (e) {}
}
function disposeGroupDeep(g) {
  try {
    if (!g) return;
    (g.children || []).slice().forEach(function (c) {
      disposeGroupDeep(c);
      disposeMeshDeep(c);
    });
  } catch (e) {}
}

function clearGestureHighlight() {
  if (gestureClearTimer) { clearTimeout(gestureClearTimer); gestureClearTimer = null; }
  // Restore highlighted face squares
  if (curPlane && curPlane.faceSquares) {
    curPlane.faceSquares.forEach(function(child) {
      if (child.children[0] && child.children[0].material) {
        child.children[0].material.opacity = 0.3;   // 与基色透明度同步 (淡色提亮后 0.18→0.3)
        child.children[0].material.needsUpdate = true;
        // Restore original face color
        if (child.userData && child.userData.face) {
          var origColor = child.userData.face === 'U' ? '#f4f6f9' :
            child.userData.face === 'D' ? '#f6df6f' :
            child.userData.face === 'L' ? '#f7a35c' :
            child.userData.face === 'R' ? '#f2857e' :
            child.userData.face === 'F' ? '#7fce9a' : '#7fb3f0';
          child.children[0].material.color.set(origColor);
        }
      }
    });
  }
  // Remove disc and dot indicators
  [srcIndicator, curDot, blockMarker].forEach(m => {
    if (m && m.parent) {
      m.parent.remove(m);
    }
    disposeMeshDeep(m);
  });
  if (srcIndicator && srcIndicator.dotMesh && srcIndicator.dotMesh.parent) {
    srcIndicator.dotMesh.parent.remove(srcIndicator.dotMesh);
    srcIndicator.dotMesh = null;
  }
  srcIndicator = curPlane = curDot = blockMarker = null;
}

function showGestureHighlight(src, cur, blockSlot) {
  if (!cubeRenderer) return;
  clearGestureHighlight();

  const srcBase = src.replace("'", '');
  const srcIsPrime = src.includes("'");
  const curBase = cur.replace("'", '');
  const curIsPrime = cur.includes("'");
  const sameFace = srcBase === curBase;

  // === Source disc (always on src face) ===
  if (srcIsPrime) {
    srcIndicator = makeDisc(0.35, CUBE_COLORS[srcBase], 0.15);
    var srcDot = makeDot(0.08, 0x0d1b2a);
    placeOnFace(srcDot, srcBase);
    gestureGroup3d.add(srcDot);
    srcIndicator.dotMesh = srcDot;
  } else {
    srcIndicator = makeDisc(0.35, CUBE_COLORS[srcBase]);
  }
  placeOnFace(srcIndicator, srcBase);
  gestureGroup3d.add(srcIndicator);

  // === Current face highlight: CW vs CCW distinction ===
  var faceSquares = [];
  cubeGroup.children.forEach(function(child) {
    if (child.userData && child.userData.face === curBase) {
      faceSquares.push(child);
      if (child.children[0] && child.children[0].material) {
        var mat = child.children[0].material;
        if (sameFace) {
          // Same face (U→U' etc): tint squares to source color
          mat.color.set(CUBE_COLORS[srcBase]);
          mat.opacity = curIsPrime ? 0.75 : 0.55;
        } else if (curIsPrime) {
          // CCW current face (e.g., F'): tint to source + high opacity
          mat.color.set(CUBE_COLORS[srcBase]);
          mat.opacity = 0.55;
        } else {
          // CW current face (e.g., F): just brighten in own color
          mat.opacity = 0.45;
        }
        mat.needsUpdate = true;
      }
    }
  });
  curPlane = { faceSquares: faceSquares, face: curBase };

  // === Current face prime: center square turns dark ===
  if (curIsPrime) {
    var centerIdx = 4; // block 5 = center of 3x3 grid
    if (faceSquares[centerIdx] && faceSquares[centerIdx].children[0] && faceSquares[centerIdx].children[0].material) {
      faceSquares[centerIdx].children[0].material.color.set(0x0d1b2a);
      faceSquares[centerIdx].children[0].material.opacity = 0.9;
      faceSquares[centerIdx].children[0].material.needsUpdate = true;
    }
  }

  // === Block marker: only for complete 4-move gestures ===
  if (blockSlot && blockSlot >= 1 && blockSlot <= 9) {
    var pos = blockPosOnFace(curBase, blockSlot);
    blockMarker = makeDot(0.12, 0xffffff);
    blockMarker.position.copy(pos);
    cubeGroup.add(blockMarker);
  }

  gestureClearTimer = setTimeout(clearGestureHighlight, 2000);
}

function initCube() {
  if (typeof THREE === 'undefined') {
    console.warn('[binder] THREE not loaded, cube panel disabled');
    return;
  }
  // 幂等: 已初始化则不再重建 (避免多次 appendChild 产生多个 canvas/魔方)
  if (cubeRenderer) return;
  const container = document.getElementById('cube-container');
  if (!container) return;

  const size = Math.min(container.clientWidth, container.clientHeight) || 280;

  cubeScene = new THREE.Scene();
  function themeBgHex() {
    try { var c = window.getComputedStyle(document.body).getPropertyValue('--bg-primary').trim();
      if (/^#[0-9a-fA-F]{3,8}$/.test(c)) return c; } catch(_e){}
    return '#14142a';
  }
  var __ovModeBg = false; try { __ovModeBg = document.documentElement.classList.contains('ov-mode'); } catch (_e) {}
  if (__ovModeBg) cubeScene.background = null;   // 🪟 浮窗模式: 背景透明 (只画魔方)
  else cubeScene.background = new THREE.Color(themeBgHex());   // 跟随主题 --bg-primary, 无黑边
  window.cube3dSetThemeBg = function(){ try { if (cubeScene) cubeScene.background.set(themeBgHex()); } catch(_e){} };
  cubeCamera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);   // 🔄 改回透视 (正交实测效果不好, 用户要求恢复)
  cubeCamera.position.set(0, 4.2, 8.2);
  cubeCamera.lookAt(0, 0, 0);

  try {
    var __ovMode = false; try { __ovMode = document.documentElement.classList.contains('ov-mode'); } catch (_e) {}
    // 🪟 浮窗模式 (html.ov-mode ← binder.html?ov=1): alpha 画布 → 背景透明 (只有 3D 魔方本身, 无黑框)
    cubeRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: __ovMode, failIfMajorPerformanceCaveat: false });
    if (__ovMode) { try { cubeRenderer.setClearAlpha(0); } catch (_e) {} }
    cubeRenderer.setSize(size, size);
    // 🔎 画质: 至少 2x 超采样 (面板很小, 多铺像素代价低), 上限 3x
    cubeRenderer.setPixelRatio(Math.min(3, Math.max(2, window.devicePixelRatio || 1)));
    container.appendChild(cubeRenderer.domElement);
    // 🧟 WebGL 上下文丢失 (GPU 进程崩溃/驱动重置) → 画面永久冻住; 自动重载页面重建上下文
    try {
      cubeRenderer.domElement.addEventListener('webglcontextlost', function (ev) {
        try { ev.preventDefault(); } catch (e0) {}
        console.warn('[3D] webglcontextlost → 自动重载页面');
        setTimeout(function () { try { location.reload(); } catch (e1) {} }, 300);
      }, false);
    } catch (e2) {}
  } catch (e) {
    // WebGL unavailable (e.g. Qt WebEngine without GPU) — hide 3D cube, rest of UI still works
    console.warn('[3D] WebGL unavailable:', e.message);
    cubeRenderer = null;
    container.innerHTML = '<div style="color:#888;font-size:11px;padding:20px;text-align:center;">3D预览不可用<br><small>WebGL 不可用</small></div>';
  }

  // 光照: 环境 + 主方向光 + 补光 → 贴图面(Lambert)产生明暗立体感
  cubeScene.add(new THREE.AmbientLight(0xffffff, 0.45));   // 💡 提亮: 更明亮
  try {
    var _keyLight = new THREE.DirectionalLight(0xffffff, 0.92);  // 💡 主光 (贴纸已不受光, 只照内胆)
    _keyLight.position.set(6, 9, 7);   // 右上前主光
    cubeScene.add(_keyLight);
    var _fillLight = new THREE.DirectionalLight(0x9ec6ff, 0.3);
    _fillLight.position.set(-7, -3, -5);  // 左下后冷色补光
    cubeScene.add(_fillLight);
    var _topLight = new THREE.PointLight(0xffffff, 0.5, 40);
    _topLight.position.set(0, 10, 2);   // 顶部点光: 顶面更亮, 强化立体
    cubeScene.add(_topLight);
    // 🛋 跟随相机的"头灯"×2: 主光有方向 → 背光的 F/R 面边缘抓不到高光 ✗
    //    相机挂两盏偏侧定向光 → 无论从哪个角度看, 正对面的圆润边都有高光 ✓✓
    try {
      cubeScene.add(cubeCamera);   // 相机入场景, 灯才能挂在相机上随视角走
      var _hl1 = new THREE.DirectionalLight(0xffffff, 0.6);
      _hl1.position.set(1.6, 1.4, 0.4);   // 相机局部右上偏 → 高光偏侧更自然
      cubeCamera.add(_hl1);
      var _hl2 = new THREE.DirectionalLight(0xdfe8ff, 0.3);
      _hl2.position.set(-1.3, -0.9, 0.3); // 左下弱补, 边的另一侧也有过渡
      cubeCamera.add(_hl2);
    } catch (_e2) {}
  } catch (_e) {}

  cubeGroup = new THREE.Group();
  // 🔍 魔方整体显示尺寸: 1 = 原始大小; 0.94 ≈ 缩小 6% (用户要求"稍微缩小一点点")
  //    直接缩放 group → 贴纸/内胆/高亮环/点击拾取一起缩放, 相机/视角/纹理都不用动
  var CUBE_DISPLAY_SCALE = 0.94;
  try { cubeGroup.scale.setScalar(CUBE_DISPLAY_SCALE); } catch (e0) {}
  window.cube3dSetScale = function (v) {
    var x = parseFloat(v);
    if (!isFinite(x) || x <= 0.2 || x > 2) return CUBE_DISPLAY_SCALE;
    CUBE_DISPLAY_SCALE = x;
    try { cubeGroup.scale.setScalar(x); if (window.cubeWake) window.cubeWake(); } catch (e) {}
    try { localStorage.setItem('cubeScale', String(x)); } catch (e) {}
    console.log('[CUBE] 显示比例 = ' + x);
    return x;
  };
  try { var _sv = parseFloat(localStorage.getItem('cubeScale')); if (_sv && _sv > 0.2) { CUBE_DISPLAY_SCALE = _sv; cubeGroup.scale.setScalar(_sv); } } catch (e) {}
  cubeScene.add(cubeGroup);
  window.cubeGroup = cubeGroup;   // 暴露给 init.js 的复位视角用
  window.cubeCamera = cubeCamera;   // 调试/模式圆点投影用
  window.cubeRenderer = cubeRenderer;

  // ── 真实“墙角”背景: 左墙/右墙/地面 三块真几何 → 信息/功能面板可“真贴墙” ──
  try {
    function themeHex(){ try{ var c=getComputedStyle(document.body).getPropertyValue('--bg-primary').trim(); if(/^#[0-9a-fA-F]{3,8}$/.test(c)) return c; }catch(_e){} return '#14142a'; }
    function shade(hex, f){ // f>0 变亮, f<0 变暗
      var n=parseInt(hex.slice(1),16), r=(n>>16)&255,g=(n>>8)&255,b=n&255;
      r=Math.max(0,Math.min(255,Math.round(r*(1+f)))); g=Math.max(0,Math.min(255,Math.round(g*(1+f)))); b=Math.max(0,Math.min(255,Math.round(b*(1+f))));
      return '#'+((1<<24)+(r<<16)+(g<<8)+b).toString(16).slice(1);
    }
    // ── 蜂窝六边形球壳(内壁): 画布绘制六边形网格纹理, 面片感清晰 ──
    var _hexC = document.createElement('canvas'); _hexC.width = 2048; _hexC.height = 1024;
    var _hexTex = new THREE.CanvasTexture(_hexC);
    _hexTex.minFilter = THREE.LinearFilter; _hexTex.magFilter = THREE.LinearFilter;
    function paintHexWall() {
      // 影棚墙 v2: 竖向三段渐变 (上亮下暗) + 主光晕 + 地面光池 + 细颗粒噪点 (摄影质感/防色带)
      var x = _hexC.getContext('2d');
      var lg = x.createLinearGradient(0, 0, 0, 1024);
      lg.addColorStop(0, '#3a4256');    // 顶部: 较亮的青灰
      lg.addColorStop(0.5, '#262c3b');  // 中部: 深灰蓝
      lg.addColorStop(1, '#12141c');    // 底部: 近黑
      x.fillStyle = lg;
      x.fillRect(0, 0, 2048, 1024);
      function blob(cx, cy, r, col) {
        var g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, col);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        x.fillStyle = g;
        x.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
      // 魔方正后主光晕 (中性白, 托出轮廓)
      blob(1024, 460, 540, 'rgba(190,205,235,0.11)');
      // 左上暖聚光斑 / 右上冷聚光斑
      blob(540, 170, 360, 'rgba(255,215,160,0.06)');
      blob(1580, 200, 400, 'rgba(120,165,255,0.07)');
      // 地面光池
      blob(1024, 900, 600, 'rgba(100,120,160,0.08)');
      // 细颗粒噪点: 消除渐变色带, 胶片质感
      try {
        var gd = x.getImageData(0, 0, 2048, 1024);
        var dd = gd.data;
        for (var i = 0; i < dd.length; i += 4) {
          var nz = (Math.random() - 0.5) * 10;
          dd[i] += nz; dd[i + 1] += nz; dd[i + 2] += nz;
        }
        x.putImageData(gd, 0, 0);
      } catch (_e) {}
      _hexTex.needsUpdate = true;
    }
    paintHexWall();
    // 魔方底下柔和投影 (不随魔方旋转, 固定于场景 = 接地感)
    try {
      var _shC = document.createElement('canvas'); _shC.width = 256; _shC.height = 256;
      var _sx = _shC.getContext('2d');
      var _sg = _sx.createRadialGradient(128, 128, 10, 128, 128, 124);
      _sg.addColorStop(0, 'rgba(0,0,0,0.55)');
      _sg.addColorStop(0.6, 'rgba(0,0,0,0.28)');
      _sg.addColorStop(1, 'rgba(0,0,0,0)');
      _sx.fillStyle = _sg; _sx.fillRect(0, 0, 256, 256);
      var _shTex = new THREE.CanvasTexture(_shC);
      _shTex.minFilter = THREE.LinearFilter; _shTex.magFilter = THREE.LinearFilter;
      var _shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(4.6, 4.6),
        new THREE.MeshBasicMaterial({ map: _shTex, transparent: true, depthWrite: false })
      );
      _shadow.rotation.x = -Math.PI / 2;
      _shadow.position.y = -1.85;
      cubeScene.add(_shadow);
    } catch (_e) {}
    var _sph = new THREE.Mesh(
      new THREE.SphereGeometry(12.6, 48, 32),
      new THREE.MeshBasicMaterial({ map: _hexTex, side: THREE.BackSide })
    );
    cubeScene.add(_sph);
    // 🪟 浮窗模式: 隐藏蜂窝球壳墙 + 地面投影 → 背景完全透明, 只留 3D 魔方
    try { if (document.documentElement.classList.contains('ov-mode')) { _sph.visible = false; _shadow.visible = false; } } catch (_e) {}
    function _wallsRecolor(){ try { paintHexWall(); } catch(_e){} }
    window.__wallsRecolor = _wallsRecolor;

    // 主题联动: 墙体重染色
    var _prevSetTheme2 = window.cube3dSetThemeBg;
    window.cube3dSetThemeBg = function(){ try{ _wallsRecolor(); }catch(_e){} if(_prevSetTheme2) _prevSetTheme2(); };
  } catch(_e) {}

  try { if (window.cubeWake) window.cubeWake(); } catch(_e){}

  // Build individual rounded square faces (54 total = 6 faces × 9 squares)
  const cubeSize = 1.0;
  const border = (3 * cubeSize) / 2 - 0.5; // = 1.0 for order 3
  const COLORS_RUBIKS = {
    // 🎨 明亮立体调 (真实魔方贴纸感: 比饱和淡一档, 比粉彩亮一档)
    U: '#f4f6f9', D: '#f6df6f', L: '#f7a35c', R: '#f2857e', F: '#7fce9a', B: '#7fb3f0'
  };
  // ⬛ 圆润实心内胆: BoxGeometry 顶点向内钳制+投影 = RoundedBox (纯 core three 实现)
  //    一石二鸟: ① 封死面间所有缝隙 (任何角度都看不到背面线条 ✗) ② 圆润棱角 ✓
  //    深色塑料主体 + 外面彩色贴纸 = 真魔方结构 ✓; 关闭拾取 (不挡方块点击)
  try {
    (function () {
      var SIZE = 3.0, R = 0.12, SEG = 5;
      var geo = new THREE.BoxGeometry(SIZE, SIZE, SIZE, SEG, SEG, SEG);
      var pos = geo.attributes.position, v = new THREE.Vector3(), cl = new THREE.Vector3();
      var inner = SIZE / 2 - R;
      for (var i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        cl.set(Math.max(-inner, Math.min(inner, v.x)),
               Math.max(-inner, Math.min(inner, v.y)),
               Math.max(-inner, Math.min(inner, v.z)));
        var d = v.clone().sub(cl);
        if (d.lengthSq() > 1e-9) { d.setLength(R); v.copy(cl).add(d); }
        pos.setXYZ(i, v.x, v.y, v.z);
      }
      geo.computeVertexNormals();
      var _sk0 = skin();
      var body = new THREE.Mesh(geo, new THREE.MeshPhongMaterial({
        color: _sk0.core, shininess: 80, specular: _sk0.spec   // ✨ 抛光塑料: 边缘抓高光 = 立体感
      }));
      body.raycast = function () {};    // 不参与点击拾取
      cubeGroup.add(body);
      window.__cube3dBody = body;
    })();
  } catch (_e) { console.log('[BODY] × ' + _e.message); }
  const faceDefs = [
    { axis: 'y', val: 1,  norm: [0,1,0],   a1: 'x', a2: 'z', a1sign: 1, a2sign: 1, faceKey: 'U' },
    { axis: 'y', val: -1, norm: [0,-1,0],  a1: 'x', a2: 'z', a1sign: 1, a2sign: -1, faceKey: 'D' },
    { axis: 'x', val: -1, norm: [-1,0,0],  a1: 'z', a2: 'y', a1sign: 1, a2sign: 1, faceKey: 'L' },
    { axis: 'x', val: 1,  norm: [1,0,0],   a1: 'z', a2: 'y', a1sign: -1, a2sign: 1, faceKey: 'R' },
    { axis: 'z', val: 1,  norm: [0,0,1],   a1: 'x', a2: 'y', a1sign: 1, a2sign: 1, faceKey: 'F' },
    { axis: 'z', val: -1, norm: [0,0,-1],  a1: 'x', a2: 'y', a1sign: -1, a2sign: 1, faceKey: 'B' },
  ];

  // Rounded square shape (bezier corners, matching rubiks-cube)
  const sqShape = new THREE.Shape();
  sqShape.moveTo(-0.4, 0.5); sqShape.lineTo(0.4, 0.5);
  sqShape.bezierCurveTo(0.5, 0.5, 0.5, 0.5, 0.5, 0.4);
  sqShape.lineTo(0.5, -0.4);
  sqShape.bezierCurveTo(0.5, -0.5, 0.5, -0.5, 0.4, -0.5);
  sqShape.lineTo(-0.4, -0.5);
  sqShape.bezierCurveTo(-0.5, -0.5, -0.5, -0.5, -0.5, -0.4);
  sqShape.lineTo(-0.5, 0.4);
  sqShape.bezierCurveTo(-0.5, 0.5, -0.5, 0.5, -0.4, 0.5);

  const sqGeo = new THREE.ShapeGeometry(sqShape);

  faceDefs.forEach(function(def) {
    for (let a = -border; a <= border; a += cubeSize) {
      for (let b = -border; b <= border; b += cubeSize) {
        var pos = new THREE.Vector3();
        if (def.axis === 'x') pos.x = border + cubeSize * 0.5;
        else if (def.axis === 'y') pos.y = border + cubeSize * 0.5;
        else pos.z = border + cubeSize * 0.5;
        pos.multiplyScalar(def.val > 0 ? 1 : -1);
        // Fill in other two axes
        if (def.a1 === 'x') pos.x = a * def.a1sign;
        else if (def.a1 === 'y') pos.y = a * def.a1sign;
        else pos.z = a * def.a1sign;
        if (def.a2 === 'x') pos.x = b * def.a2sign;
        else if (def.a2 === 'y') pos.y = b * def.a2sign;
        else pos.z = b * def.a2sign;

        var colorHex = COLORS_RUBIKS[def.faceKey];

        // Semi-transparent colored square (DoubleSide so all faces visible from any angle)
        var sqMat = new THREE.MeshBasicMaterial({
          color: colorHex, transparent: true, opacity: 0.3,   // 淡色后提亮, 面色更明显
          side: THREE.DoubleSide, depthWrite: false, depthTest: true
        });
        var sqMesh = new THREE.Mesh(sqGeo, sqMat);
        sqMesh.scale.set(0.9, 0.9, 0.9);
        sqMesh.renderOrder = 0;

        // Edge outline — 🚧 depthTest 开 + 外移 0.03:
        //   原来 depthTest:false → 背面的轮廓穿透整颗魔方可见 ✗ (用户要求: 看不到背面)
        //   开深度测试并贴在面贴图(±1.51)外侧(1.53) → 自己面可见 ✓, 被前面的面挡住 ✓
        var edgeGeo = new THREE.EdgesGeometry(sqGeo);
        var edgeMat = new THREE.LineBasicMaterial({
          color: 0x000000, transparent: true, opacity: 0.45, depthTest: true
        });
        var edges = new THREE.LineSegments(edgeGeo, edgeMat);
        edges.scale.set(0.9, 0.9, 0.9);
        edges.position.z = 0.03;   // sqGroup 局部 +z = 面外法线 (lookAt(norm) 保证)
        edges.renderOrder = 0;
        edges.visible = false;     // 🎨 网格线由面贴图自绘 (贴纸缩小后会错位 ✗ 故隐藏)

        var sqGroup = new THREE.Group();
        sqGroup.add(sqMesh);
        sqGroup.add(edges);
        sqGroup.position.copy(pos);
        sqGroup.lookAt(pos.clone().add(new THREE.Vector3(def.norm[0], def.norm[1], def.norm[2])));

        // Store face key + position info for vocab concept labels
        sqGroup.userData = { face: def.faceKey, pos: pos.clone() };

        cubeGroup.add(sqGroup);
      }
    }
  });

  // ---- 3D 魔方窗口管理器: 面↔格子 材质注册表 (4面×9窗贴纹理) ----
  // Windows face registry: face → [9 squares]; squares matched by position == blockPosOnFace
  winFaceGrid = {};   // { face: [ {mesh, mat, colorHex, opacity} x9 ] }
  const _faces = ['U', 'D', 'F', 'B', 'R', 'L'];   // 6 面 (U/D/F/B 供窗口/信息仓库, 递归导航用它) 
  _faces.forEach(function(fkey) {
    winFaceGrid[fkey] = [];
    for (var bn = 1; bn <= 9; bn++) {
      var tgt = blockPosOnFace(fkey, bn);
      var found = null;
      cubeGroup.children.forEach(function(ch) {
        if (ch.userData && ch.userData.face === fkey) {
          var p = ch.position;
          if (Math.abs(p.x - tgt.x) < 0.01 && Math.abs(p.y - tgt.y) < 0.01 && Math.abs(p.z - tgt.z) < 0.01) {
            found = ch;
          }
        }
      });
      if (found && found.children[0] && found.children[0].material) {
        winFaceGrid[fkey].push({
          mesh: found,
          mat: found.children[0].material,
          colorHex: found.children[0].material.color.getHex(),
          opacity: found.children[0].material.opacity
        });
      } else {
        winFaceGrid[fkey].push(null);
      }
    }
  });

  // ---- 3D 窗口管理器: 把 4 面 9 窗缩略图/标题 拼成纹理贴到魔方面 ----
  // slotsByFace: { U:[9 slots], D:.., F:.., B:.. }; 每个 slot 为 {type,thumb,label}
  // 每个槽位生成一个 1/9 小方块纹理, 赋给魔方对应面块 (避免整面纹理的UV偏移问题)
  // 🎨 方块底色跟随所在面的淡色 (U/D/F/B/R/L 各自面色) + 深色文字 (淡底深字 ✓)
  function _faceBlockColors(faceKey) {
    var P = skin().palettes || SKINS.classic.palettes;
    return P[faceKey] || P.U;
  }
  function slotTexture(slot, faceKey) {
    var PC = _faceBlockColors(faceKey);          // [实块底, 边框, 空槽]
    var c = document.createElement('canvas');
    var S = 64; c.width = S; c.height = S;
    var ctx = c.getContext('2d');
    var tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
    ctx.fillStyle = '#182334'; ctx.fillRect(0, 0, S, S);  // 兜底
    if (!slot) {
      ctx.fillStyle = PC[2]; ctx.fillRect(4, 4, S - 8, S - 8);          // 空槽: 面色降一档
      ctx.strokeStyle = PC[1]; ctx.lineWidth = 2; ctx.strokeRect(4, 4, S - 8, S - 8);
      ctx.fillStyle = PC[1]; ctx.font = '28px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('□', S / 2, S / 2);
    } else if (slot.type === 'text' || !slot.thumb) {
      ctx.fillStyle = PC[0]; ctx.fillRect(4, 4, S - 8, S - 8);          // 实块: 面淡色底
      ctx.strokeStyle = PC[1]; ctx.lineWidth = 1; ctx.strokeRect(4, 4, S - 8, S - 8);
      ctx.fillStyle = '#26334d'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';   // 深色文字
      var pre = (slot.type === 'text' ? '📝 ' : '') + (slot.label || '');
      var lines = String(pre).split('\n').slice(0, 3).map(function(s){ return s.slice(0, 8); });
      ctx.font = 'bold 9px sans-serif';
      for (var li = 0; li < lines.length; li++) ctx.fillText(lines[li], S / 2, 12 + li * 10);
      tex.needsUpdate = true;
    } else {
      var im = new Image();
      im.onload = function(){ ctx.drawImage(im, 4, 4, S - 8, S - 8); tex.needsUpdate = true; };
      im.src = slot.thumb;
    }
    return tex;
  }

  function applyWinMosaics(slotsByFace) {
    if (!winFaceGrid || !slotsByFace) return;
    clearWinMosaics();
    var applied = 0;
    _faces.forEach(function(fkey) {
      var slots = slotsByFace[fkey] || [];
      var grid = winFaceGrid[fkey];
      if (!grid) return;
      grid.forEach(function(entry, idx) {
        if (!entry) return;
        var slot = slots[idx];
        if (!slot) { slot = { type: 'text', label: '' }; }  // 空格也贴满, 视觉一致
        var tex = slotTexture(slot, fkey);   // 🎨 传面: 方块底色用所在面的淡色
        try { if (entry.mat.map && entry.mat.map !== tex && entry.mat.map.dispose) entry.mat.map.dispose(); } catch (e) {}   // ♻️ 旧贴图 dispose (防 WebGL 纹理堆积)
        entry.mat.map = tex;
        entry.mat.color.set(0xffffff);
        entry.mat.opacity = 0.95;
        entry.mat.needsUpdate = true;
        entry.applied = true;
        applied++;
      });
    });
    window.__cube3dWinMosaicApplied = applied;  // 诊断
    return applied;
  }

  function clearWinMosaics() {
    if (!winFaceGrid) return;
    _faces.forEach(function(fkey) {
      var grid = winFaceGrid[fkey];
      if (!grid) return;
      grid.forEach(function(entry) {
        if (entry && entry.applied) {
          try { if (entry.mat.map && entry.mat.map.dispose) entry.mat.map.dispose(); } catch (e) {}   // ♻️ dispose 旧贴图
          entry.mat.map = null;
          entry.mat.color.setHex(entry.colorHex);
          entry.mat.opacity = entry.opacity;
          entry.mat.needsUpdate = true;
          entry.applied = false;
        }
      });
    });
  }

  // ── 递归 CUBE 导航 → 3D 贴面 (全 6 面)。slotsByFace: {face:[{type,label,face,block},x9]}
  // 每个块涂类型色 + 编号 + 截断文字; face 颜色半透明打底。
  function navSlotTexture(slot, fkey, idx) {
    var c = document.createElement('canvas');
    var S = 160; c.width = S; c.height = S;
    var ctx = c.getContext('2d');
    var tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
    ctx.fillStyle = '#0b1420'; ctx.fillRect(0, 0, S, S);
    var t = slot && slot.type;
    // 🎨 方块底色 = 所在面的淡色 (用户要求: 方块颜色按面来)
    //    实块 = 面淡色  空块 = 面色降一档  边框 = 面色深一档 (同面统一, 靠明度分实/空)
    var PC = _faceBlockColors(fkey);
    var hasContent = slot && t !== 'empty' && (slot.label || slot.action || slot.sub || t === 'two' || t === 'mode' || t === 'sub');
    var k = hasContent ? PC[0] : PC[2];
    ctx.fillStyle = k; ctx.fillRect(4, 4, S - 8, S - 8);
    // 选中块金框
    var selected = slot && slot.face === fkey && slot.block === idx;
    ctx.strokeStyle = selected ? '#ffd500' : PC[1];
    ctx.lineWidth = selected ? 4 : 2;
    ctx.strokeRect(4, 4, S - 8, S - 8);
    // 编号 (左上, 深色 — 淡底 ✓)
    ctx.fillStyle = '#26334d'; ctx.font = 'bold 22px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(String(idx), 12, 10);
    // 标签: 动作显示简写+手势, 子体显示名
    // 文字自适应 (2026-12-08 用户要求: Emacs 子方块上的字小一点, 长标签别糊出格子):
    //   20px 起手 → 超宽就逐级缩字号 (最小 11px) → 还超宽就折两行。
    var label = slot ? (slot.label || '') : '';
    if (slot && (slot.action || slot.type)) {
      ctx.fillStyle = '#1f2c46';
      ctx.textAlign = 'center';
      var text1 = '';
      if (slot.action) text1 = String(slot.action).replace(/^[=!]/, '').slice(0, 16);
      else if (t === 'sub' || t === 'two') text1 = '▶ ' + label.slice(0, 14);
      else text1 = (label || '').slice(0, 14);
      // (已移除) 手势码第二行 — 用户要求方块上不显示手势标识
      navFitText(ctx, text1, S, 46);
    }
    tex.needsUpdate = true;
    return tex;
  }
  // 📐 单格贴图 (160px) 的文字: 同一套多行自适应 (最多 3 行)
  function navFitText(ctx, text, S, y0) {
    labelDraw(ctx, String(text || ''), S / 2, y0 + 26, {
      maxW: S - 18,
      maxH: S * 0.52,
      maxPx: 20,
      minPx: 9,
      maxLines: 3
    });
  }
  var FACE_STROKE_BYFACE = { U:'#e8e8e8', D:'#c8a520', F:'#2f9e5f', B:'#3a6fd8', R:'#c94f42', L:'#d98a2b' };   // U白 D黄 F绿 B蓝 R红 L橙 (深色)

  function applyNavMap(slotsByFace) {
    if (!winFaceGrid || !slotsByFace) return 0;
    var applied = 0;
    _faces.forEach(function(fkey) {
      var slots = slotsByFace[fkey] || [];
      var grid = winFaceGrid[fkey];
      if (!grid) return;
      grid.forEach(function(entry, idx) {
        if (!entry) return;
        var slot = slots[idx] || { type: 'empty', label: '' };
        var _nv = navSlotTexture(slot, fkey, idx + 1);
        try { if (entry.mat.map && entry.mat.map !== _nv && entry.mat.map.dispose) entry.mat.map.dispose(); } catch (e) {}   // ♻️ 旧贴图 dispose
        entry.mat.map = _nv;
        entry.mat.color.set(0xffffff);
        entry.mat.opacity = 0.96;
        entry.mat.needsUpdate = true;
        entry.applied = true;
        applied++;
      });
    });
    window.__cube3dNavApplied = applied;
    return applied;
  }
  function clearNavMap() {
    if (!winFaceGrid) return;
    _faces.forEach(function(fkey) {
      var grid = winFaceGrid[fkey];
      if (!grid) return;
      grid.forEach(function(entry) {
        if (entry && entry.applied) {
          try { if (entry.mat.map && entry.mat.map.dispose) entry.mat.map.dispose(); } catch (e) {}   // ♻️ dispose 旧贴图
          entry.mat.map = null;
          entry.mat.color.setHex(entry.colorHex);
          entry.mat.opacity = entry.opacity;
          entry.mat.needsUpdate = true;
          entry.applied = false;
        }
      });
    });
  }
  // ── 递归导航「选中块」3D 高亮: 在对应 (face,block) 放一个发光圆环/点 ──
  var _navSelGroup = null;
  // ⏺ 启动录制抓帧循环 (只有抢到录制权的页面才调用 ✓ 多标签不会重复抓帧)
  var _recCanvas = null;
  function _startCubeRecCapture(fps, w) {
    try {
      window.__cubeRecW = w || 960;
      if (window.__cubeRecTimer) clearInterval(window.__cubeRecTimer);
      var _ms = Math.max(8, Math.round(1000 / (fps || 24)));
      setCubeInfo('⏺ 录制中… (' + (fps || 48) + 'fps · ' + (w || 960) + 'px · DD\'+4 停止并保存)');
      window.__cubeRecCount = 0;
      console.log('[REC] ⏺ 本页开始抓帧 @' + (fps || 48) + 'fps · ' + (w || 960) + 'px');
      window.__cubeRecTimer = setInterval(function () {
        try {
          if (!cubeRenderer || !cubeScene || !cubeCamera) return;
          cubeRenderer.render(cubeScene, cubeCamera);          // 强制渲染一帧再读
          var src = cubeRenderer.domElement;
          var _tw = window.__cubeRecW || 960;
          var w = _tw, h = Math.max(2, Math.round(src.height * _tw / Math.max(1, src.width)));
          var c = _recCanvas || (_recCanvas = document.createElement('canvas'));
          if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
          c.getContext('2d').drawImage(src, 0, 0, w, h);
          window.__cubeRecCount++;
          // ⚡ 二进制 JPEG 直传 (toBlob + image/jpeg body): 无 base64 开销, 高分辨率下明显更快 ✓
          if (c.toBlob) {
            c.toBlob(function (blob) {
              if (!blob) return;
              fetch('/api/cube-record/frame-bin', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob }).catch(function () {});
            }, 'image/jpeg', 0.85);
          } else {
            fetch('/api/cube-record/frame', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: c.toDataURL('image/jpeg', 0.85) }) }).catch(function () {});
          }
        } catch (e) {}
      }, _ms);
      window.__cubeRecStart = _startCubeRecCapture;   // 供后续复用
    } catch (e) { console.log('[REC] 启动抓帧失败 ' + e.message); }
  }
  window.__cubeRecStartCapture = _startCubeRecCapture;   // 跨作用域调用 (WS 处理器在别的闭包内)

  var _navSelTimer = null;   // 声明选中标记计时器 (避免引用未声明变量崩溃)
  window.cube3dNavSelect = function(face, block) {
    if (!cubeGroup || !face) return;
    if (typeof makeDot !== 'function' && typeof makeDisc !== 'function') return;
    clearNavSelectLocal();
    var pos = blockPosOnFace(face, block);
    // 🎯 对齐贴纸格心: 贴纸宽 2.74 < 方块网格 3.0 → 面内坐标按 2.74/3 缩放
    //    (否则标记按 ±1 放, 而贴纸格心在 ±0.913 → 偏向外缘不居中 ✗ 用户实测)
    try {
      var _k = 2.74 / 3.0;
      ['x', 'y', 'z'].forEach(function (ax) { if (Math.abs(pos[ax]) < 1.49) pos[ax] *= _k; });
    } catch (_e) {}
    var grp = new THREE.Group();
    // 🔴 实心红圆 = 选中标记: 居方块中央, 半径 = 右上角圆点的 2 倍
    //    (圆点: 贴图上 5*U=15px / 1080px × 贴纸宽 2.74 ≈ 0.038 → 2倍 ≈ 0.076)
    //    开深度测试 + 沿法线外移 0.04 → 自己面可见 ✓, 背面被魔方挡住 ✓ (不穿帮)
    try {
      var _mr = 0.076;
      // 🔴🛰 立体红圆 = 凸起半球铆钉: 球心贴在贴纸(1.51)外侧 → 凸出半球
      //    MeshPhong + 光泽 → 有高光/明暗过渡 = 立体感 ✓ (后面半个球被魔方挡住 ✓)
      var _mgeo = new THREE.SphereGeometry(_mr, 20, 14);
      var _mmat = new THREE.MeshPhongMaterial({
        color: 0xf5c518, shininess: 55, specular: 0x666666
      });
      var _mk = new THREE.Mesh(_mgeo, _mmat);
      var _n = faceNormal(face);
      _mk.position.copy(pos).add(new THREE.Vector3(_n.x * 0.015, _n.y * 0.015, _n.z * 0.015));
      grp.add(_mk);
      // ⭕ 深色细描边环: 黄铆钉在黄面(D)上也能看清 ✓ (贴在贴纸上, 铆钉底部位置)
      try {
        var _rg = new THREE.RingGeometry(_mr * 0.88, _mr * 1.06, 32);
        var _rm = new THREE.MeshBasicMaterial({
          color: 0x2a3040, side: THREE.DoubleSide, depthTest: true, transparent: true, opacity: 0.85
        });
        var _ring = new THREE.Mesh(_rg, _rm);
        _ring.position.copy(pos).add(new THREE.Vector3(_n.x * 0.012, _n.y * 0.012, _n.z * 0.012));
        _ring.lookAt(_ring.position.clone().add(new THREE.Vector3(_n.x, _n.y, _n.z)));
        grp.add(_ring);
      } catch (_e2) {}
    } catch (_e) {}
    grp.userData = { navSel: true, face: face, block: block };
    cubeGroup.add(grp);
    _navSelGroup = grp;
    // 保持选中标记: 不再自动清除, 直到选中新块或被显式清除
  };
  function clearNavSelectLocal() {
    // ♻️ 同时释放 GPU 资源 (geometry/material) — 防止连续选面/选块时 WebGL 泄漏堆积
    try {
      (cubeGroup.children || []).forEach(function (ch) {
        if (ch && ch.userData && ch.userData.navSel) { disposeGroupDeep(ch); disposeMeshDeep(ch); }
      });
    } catch (_e2) {}

    // 清除所有旧的选中标记 (按 userData 标记), 确保新标记不会被旧标记覆盖/残留
    var removables = [];
    (cubeGroup.children || []).forEach(function(ch){ if (ch && ch.userData && ch.userData.navSel) removables.push(ch); });
    removables.forEach(function(ch){ cubeGroup.remove(ch); });
    if (_navSelGroup) { _navSelTimer && clearTimeout(_navSelTimer); _navSelTimer=null; cubeGroup.remove(_navSelGroup); _navSelGroup=null; }
    _navSelGroup = null;
  }
  window.cube3dNavSelectClear = function(){ clearNavSelectLocal(); };

  // ── 🎯 历史轨迹光圈: 把该 (模式,层) 下走过的位置画成暗色小点 ──
  var _navTrailGroup = null;
  window.cube3dNavTrail = function (trail, curFace, curBlock) {
    try {
      if (_navTrailGroup) { cubeGroup.remove(_navTrailGroup); _navTrailGroup = null; }
      if (!cubeGroup || !trail || !trail.length) return;
      var grp = new THREE.Group();
      // 只画最近 12 个, 并跳过与当前选中重合的位置
      var arr = trail.slice(-12);
      for (var i = 0; i < arr.length; i++) {
        var t = arr[i];
        if (!t || !t.face || !(t.block >= 1 && t.block <= 9)) continue;
        if (t.face === curFace && t.block === curBlock) continue;
        var age = (arr.length - 1 - i) / Math.max(1, arr.length - 1);   // 0=最新 1=最旧
        try {
          var dot = makeDot(0.085 - 0.045 * age, 0x9fd0ff);
          if (!dot) continue;
          dot.position.copy(blockPosOnFace(t.face, t.block));
          if (dot.material) { dot.material.transparent = true; dot.material.opacity = 0.55 - 0.34 * age; }
          grp.add(dot);
        } catch (_e) {}
      }
      if (grp.children.length) { cubeGroup.add(grp); _navTrailGroup = grp; if (window.cubeWake) window.cubeWake(); }
    } catch (e) {}
  };
  window.cube3dNavTrailClear = function () { try { if (_navTrailGroup) { cubeGroup.remove(_navTrailGroup); _navTrailGroup = null; } } catch (_e) {} };

  window.cube3dApplyNavMap = applyNavMap;
  window.cube3dClearNavMap = clearNavMap;

  // ═══ 整面贴图 (可靠对齐, 用一整块面板盖住每个整面, 画 3×3 内容) ═══
  var _wholeFaceTiles = null;   // { face: THREE.Mesh }
  var FACE_CENTER = { U:[0,1.51,0], D:[0,-1.51,0], F:[0,0,1.51], B:[0,0,-1.51], R:[1.51,0,0], L:[-1.51,0,0] };
  // FACE_UP: 每个面正对相机时, 该面「上」应指向的全局方向 (= canvas 顶部/块1行)
  // 依据 blockPosOnFace: U面行0在 -z; D面行0在 +z; F/B/R/L 面行0 在 +y
  var FACE_UP = { U:[0,0,-1], D:[0,0,1], F:[0,1,0], B:[0,1,0], R:[0,1,0], L:[0,1,0] };
  // ══════════════════════════════════════════════════════════════════════
  // 📐 标签排版器 (2026-12-08): 按文字多少自适应 —— 字少一行大字, 字多自动多行 + 缩字号
  //    · 行数 1..maxLines 逐一试算: 每行宽度上限 / 总高度上限 反推最大可用字号
  //    · 取"字号最大"的那个行数 (并列时选行数少的)
  //    · 断行用 DP: 让最长那行尽量短 (两端对齐的观感), 不会出现"末行只剩一个字"
  // ══════════════════════════════════════════════════════════════════════
  // 把 chars 切成 k 段, 让最长一段的宽度最小 → {maxW(参考字号下的宽度), cuts:[[from,to],..]}
  function labelSplitMinMax(pre, k) {
    var N = pre.length - 1;
    if (k < 1 || k > N) return null;
    var dp = [], cut = [];
    for (var a = 0; a <= k; a++) { dp.push(new Array(N + 1).fill(Infinity)); cut.push(new Array(N + 1).fill(0)); }
    dp[0][0] = 0;
    for (var a = 1; a <= k; a++) {
      for (var i = 1; i <= N; i++) {
        for (var j = a - 1; j < i; j++) {
          if (dp[a - 1][j] === Infinity) continue;
          var v = Math.max(dp[a - 1][j], pre[i] - pre[j]);
          if (v < dp[a][i]) { dp[a][i] = v; cut[a][i] = j; }
        }
      }
    }
    if (dp[k][N] === Infinity) return null;
    var cuts = [], i = N;
    for (var b = k; b >= 1; b--) { var j2 = cut[b][i]; cuts.unshift([j2, i]); i = j2; }
    if (i !== 0) return null;
    return { maxW: dp[k][N], cuts: cuts };
  }
  // 计算排版: → {px, lines:[str,...]} 或 null
  function labelLayout(ctx, text, opt) {
    var chars = Array.from(String(text || ''));
    if (!chars.length) return null;
    var maxW = opt.maxW, maxH = opt.maxH, maxPx = opt.maxPx, minPx = opt.minPx || 9;
    var maxLines = Math.min(opt.maxLines || 4, chars.length);
    var REF = 100;
    var savedFont = ctx.font;
    ctx.font = 'bold ' + REF + 'px sans-serif';
    var pre = [0];
    for (var i = 0; i < chars.length; i++) pre.push(pre[i] + ctx.measureText(chars[i]).width);
    ctx.font = savedFont;
    var best = null;
    for (var n = 1; n <= maxLines; n++) {
      var seg = labelSplitMinMax(pre, n);
      if (!seg) continue;
      var pxW = Math.floor(maxW * REF / Math.max(1, seg.maxW));
      var pxH = Math.floor(maxH / (n * 1.18 + (n - 1) * 0.18));
      var px = Math.min(maxPx, pxW, pxH);
      if (px < minPx) px = Math.min(minPx, maxPx);          // 保底: 宁可略挤也别缩成蚂蚁
      if (!best || px > best.px + 0.5 || (Math.abs(px - best.px) <= 0.5 && n < best.n)) best = { n: n, px: px, seg: seg };
    }
    if (!best) return { px: maxPx, lines: [String(text || '')] };
    var lines = best.seg.cuts.map(function (c) { return chars.slice(c[0], c[1]).join('').trim(); }).filter(function (x) { return x.length; });
    return { px: best.px, lines: lines };
  }
  function labelDraw(ctx, text, cx, cy, opt) {
    var lay = labelLayout(ctx, text, opt);
    if (!lay) return;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold ' + Math.round(lay.px) + 'px sans-serif';
    var n = lay.lines.length, step = lay.px * 1.36;
    var top = cy - (n - 1) * step / 2;
    for (var i = 0; i < n; i++) ctx.fillText(lay.lines[i], cx, top + i * step);
  }
  // 📐 整面贴图的格子标签: 按文字多少自适应 (1~4 行)
  function wholeFaceLabel(ctx, text, cx, cy, cell, U) {
    var t = String(text || '');
    if (!t) return;
    labelDraw(ctx, t, cx, cy, {
      maxW: cell - 26 * U,
      maxH: cell * 0.52,
      maxPx: Math.round(25 * U),
      minPx: Math.round(11 * U),
      maxLines: 4
    });
  }

  function wholeFaceTexture(slots, fkey, reuseTex) {
    // ♻️ reuseTex: 复用已有贴图的 canvas 重绘 (原来每次都 new 1024² canvas + CanvasTexture, 每次刷新 6 张 = ~24MB 分配且从不 dispose → 内存堆积/GC 压力)
    var c = (reuseTex && reuseTex.image && reuseTex.image.getContext) ? reuseTex.image : document.createElement('canvas');
    var S = 1024;
    if (c.width !== S || c.height !== S) { c.width = S; c.height = S; }   // 2 的幂: mipmap 在 WebGL1 下也能生效 (1080 非 2 的幂会被降级)
    var ctx = c.getContext('2d');
    var cell = S/3;
    var U = cell/120;
    var SK = skin();
    var PC = _faceBlockColors(fkey);           // [实块底, 网格/边框, 空块底]
    // ① 整面先铺「网格色」: 格子之间露出的就是网格线; 画布外缘不留边 →
    //    六个面在立方体棱上颜色直接相接, 不会出现"每面一圈黑框"的拼接感
    ctx.fillStyle = SK.grid; ctx.fillRect(0, 0, S, S);
    var gh = 3.2 * U;                          // 内边界缝宽 (两格各让一半)
    for (var r = 0; r < 3; r++) {
      for (var col = 0; col < 3; col++) {
        var idx = r * 3 + col;
        var slot = slots[idx] || { type: 'empty', label: '' };
        var t = slot.type || 'empty';
        var lab = slot.label != null ? String(slot.label) : '';
        var act = slot.action != null ? String(slot.action) : '';
        var isSlotCell = slot.__g !== undefined;
        var bnd = isSlotCell ? !!slot.__bnd : !!slot.sub;
        var hasContent = (t === 'action' && act) || bnd || t === 'mode' || t === 'two' ||
                         (t !== 'empty' && lab && lab.trim() && lab !== String(idx + 1));
        // ② 格子区域: 外缘方向贴满画布边缘 (与邻面无缝), 只有内部方向让出网格缝
        var bx = col * cell, by = r * cell;
        var x0 = bx + (col === 0 ? 0 : gh / 2), x1 = bx + cell - (col === 2 ? 0 : gh / 2);
        var y0 = by + (r === 0 ? 0 : gh / 2), y1 = by + cell - (r === 2 ? 0 : gh / 2);
        ctx.fillStyle = hasContent ? PC[0] : PC[2];
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        // ③ 选中: 金色内描边 (画在格子内部, 不跨面)
        if (slot.__sel) {
          var sw = 5 * U;
          ctx.strokeStyle = SK.sel; ctx.lineWidth = sw;
          ctx.strokeRect(x0 + sw / 2 + 1, y0 + sw / 2 + 1, (x1 - x0) - sw - 2, (y1 - y0) - sw - 2);
          ctx.fillStyle = SK.sel;
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + 34 * U, y0); ctx.lineTo(x0, y0 + 34 * U);
          ctx.closePath(); ctx.fill();
        }
        // 编号(左上角)
        ctx.font = 'bold ' + Math.round(20 * U) + 'px sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.shadowBlur = 0;
        var _cellBg = hasContent ? PC[0] : PC[2];
        var _numColor = (SK.numByFace && SK.numByFace[fkey]) ? SK.numByFace[fkey] : _labelColor(SK, _cellBg, 'num');
        var _numTxt = String(idx + 1);
        if (SK.numByFace) {
          // 标准魔方色里 U=白 在浅灰面上等于隐形 → 加一圈对比描边 (浅面用深描边 / 深面用亮描边)
          ctx.lineJoin = 'round';
          ctx.lineWidth = 6 * U;
          ctx.strokeStyle = (_lumOf(_cellBg) > 0.5) ? 'rgba(0,0,0,0.62)' : 'rgba(255,255,255,0.62)';
          ctx.strokeText(_numTxt, x0 + 8 * U, y0 + 6 * U);
          ctx.lineWidth = 1;
        }
        ctx.fillStyle = _numColor; ctx.fillText(_numTxt, x0 + 8 * U, y0 + 6 * U);
        // ● 右上角圆点 (三态): 手势自设色 > 有子体=蓝 > 默认白
        var DOT_CUSTOM = { green: '#3ec46d', yellow: '#f2c94c', red: '#ef5350' };
        var dotColor = (slot.dot && DOT_CUSTOM[slot.dot]) ? DOT_CUSTOM[slot.dot]
                       : (bnd ? '#3d8bd6' : '#ffffff');
        ctx.beginPath(); ctx.arc(x1 - 12 * U, y0 + 12 * U, 5 * U, 0, Math.PI * 2);
        ctx.fillStyle = dotColor; ctx.fill();
        ctx.lineWidth = 1.5 * U;
        ctx.strokeStyle = (dotColor === '#ffffff') ? '#3a4656' : '#ffffff';
        ctx.stroke();
        // 🖼 方块图片: 覆盖格子 (cover), 底部加暗条保证文字可读
        if (slot.image) {
          var _im = window.blockImage ? window.blockImage(slot.image) : null;
          if (_im && _im.__ready && _im.naturalWidth) {
            var _px = x0 + 2 * U, _py = y0 + 2 * U, _pw = (x1 - x0) - 4 * U, _ph = (y1 - y0) - 4 * U;
            var _sc = Math.max(_pw / _im.naturalWidth, _ph / _im.naturalHeight);
            var _dw = _im.naturalWidth * _sc, _dh = _im.naturalHeight * _sc;
            try {
              ctx.save();
              ctx.beginPath(); ctx.rect(_px, _py, _pw, _ph); ctx.clip();
              ctx.drawImage(_im, _px + (_pw - _dw) / 2, _py + (_ph - _dh) / 2, _dw, _dh);
              ctx.restore();
              var _grd = ctx.createLinearGradient(0, y0 + (y1 - y0) * 0.6, 0, y1 - 3 * U);
              _grd.addColorStop(0, 'rgba(0,0,0,0)');
              _grd.addColorStop(1, 'rgba(0,0,0,0.78)');
              ctx.fillStyle = _grd;
              ctx.fillRect(_px, y0 + (y1 - y0) * 0.6, _pw, (y1 - y0) * 0.4 - 3 * U);
            } catch (_e) {}
          }
        }
        // 下半部: 绑定的动作名
        var bl = (lab && lab.trim() && lab !== String(idx + 1)) ? lab : '\u2014';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = slot.image ? 6 : 0;
        var _labKind = slot.image ? 'main' : (bnd ? 'sub' : (hasContent ? 'main' : 'empty'));
        ctx.fillStyle = slot.image ? '#ffffff' : _labelColor(SK, _cellBg, _labKind);
        wholeFaceLabel(ctx, bl, (x0 + x1) / 2, y0 + (y1 - y0) * 0.70, (x1 - x0), U);
        ctx.shadowBlur = 0;
      }
    }
    if (reuseTex) { reuseTex.needsUpdate = true; return reuseTex; }
    var tex = new THREE.CanvasTexture(c);
    // 1080² 贴图缩到约 200px 显示: 开 mipmap + 各向异性才不闪不糊 (magFilter 仍线性, 放大不糊棱)
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.wrapS = THREE.ClampToEdgeWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
    try { tex.anisotropy = (cubeRenderer && cubeRenderer.capabilities) ? cubeRenderer.capabilities.getMaxAnisotropy() : 8; } catch(_e){}
    return tex;
  }

  // ⚡ 贴图内容签名: 只取真正参与绘制的字段 (face/block 是选中位置标记, 由 _navSelGroup 单独高亮, 不参与整面贴图)
  function wholeFaceSig(slots, fk) {
    try {
      var a = [];
      for (var i = 0; i < 9; i++) {
        var sl = slots[i] || {};
        a.push([sl.type || '', sl.label || '', sl.action || '', sl.sub ? 1 : 0, sl.image || '', sl.dot || '', sl.__sel ? 1 : 0, (sl.__g !== undefined) ? 1 : 0, sl.__bnd ? 1 : 0]);
      }
      var sk = ''; try { sk = (skin() && skin().name) || ''; } catch (e) {}
      return fk + '|' + sk + '|' + JSON.stringify(a);
    } catch (e) { return 'x' + Math.random(); }
  }
  function applyWholeFaceMap(slotsByFace) {
    if (!cubeGroup) return 0;
    if (!_wholeFaceTiles) _wholeFaceTiles = {};
    var cnt = 0;
    ['U','D','F','B','R','L'].forEach(function(fk){
      var slots = slotsByFace[fk] || [];
      var _sig = wholeFaceSig(slots, fk);
      var old = _wholeFaceTiles[fk];
      if (old && old.parent === cubeGroup && old.material && old.material.map) {
        // ♻️ 复用同一张 canvas/贴图/网格: 只重绘 + needsUpdate (零新增分配; 原来每次 6×1024² = ~24MB 且不释放)
        if (old.userData && old.userData.__sig === _sig) { cnt++; return; }   // ⚡ 内容没变 → 连重绘都省 (手势导航不触发重画)
        wholeFaceTexture(slots, fk, old.material.map);
        if (old.userData) old.userData.__sig = _sig;
        cnt++;
        return;
      }
      var _sz = 3.0 - (skin().rim * 2);                 // 🎨 贴纸铺满整面 (皮肤 rim 决定棱上那条细缝)
      var geo = new THREE.PlaneGeometry(_sz, _sz);
      var tex = wholeFaceTexture(slots, fk);
      // 📄 贴纸 = 不受光照的基本材质: 正对相机(2D 视角)时不会被主光+高光叠爆 ✗
      //    颜色永远 = 设计色 ✓; 立体感由圆润深色内胆(Phong)承担 ✓
      var mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, transparent: false, depthTest: true });
      var mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(FACE_CENTER[fk][0], FACE_CENTER[fk][1], FACE_CENTER[fk][2]);
      // 朝向: 法线 = 面外方向; 并用每面「上方向」让文字正立 (接近平面公告板效果)
      var n = faceNormal(fk);
      // FACE_UP: 面的「上」应指向的全局方向 (使 canvas 顶部=块1行, 正立)
      var T = new THREE.Vector3().fromArray(FACE_UP[fk]);
      var Tn = T.clone().sub(n.clone().multiplyScalar(T.dot(n)));
      if (Tn.lengthSq() < 1e-8) Tn.set(0, 1, 0).sub(n.clone().multiplyScalar(n.y));
      Tn.normalize();
      // PlaneGeometry: canvas顶部(V=0)=局部 +y ⇒ 想让块1行(canvas顶)朝 T, 则局部 +y 朝 Tn。
      var yb = Tn.clone();
      var xb = new THREE.Vector3().crossVectors(yb, n).normalize();
      var basis = new THREE.Matrix4().makeBasis(xb, yb, n);
      mesh.quaternion.setFromRotationMatrix(basis);
      mesh.renderOrder = 5;
      mesh.userData.__sig = _sig;
      cubeGroup.add(mesh);
      _wholeFaceTiles[fk] = mesh;
      cnt++;
    });
    window.__cube3dWholeFace = cnt;
    try { cubeDirty = true; if (window.cubeWake) window.cubeWake(); } catch(_) {}
    return cnt;
  }
  function clearWholeFaceMap() {
    if (_wholeFaceTiles && cubeGroup){
      Object.keys(_wholeFaceTiles).forEach(function(fk){
        var m = _wholeFaceTiles[fk];
        if (!m) return;
        cubeGroup.remove(m);
        // ♻️ 释放 GPU 资源 (原来只 remove 不 dispose → 贴图/几何泄漏)
        try { if (m.geometry && m.geometry.dispose) m.geometry.dispose(); } catch (e) {}
        try { if (m.material) { if (m.material.map && m.material.map.dispose) m.material.map.dispose(); if (m.material.dispose) m.material.dispose(); } } catch (e) {}
      });
      _wholeFaceTiles = null;
    }
  }
  // (已回滚 2026-10-11) 曾试过每帧旋转贴图对齐屏幕上方 → 贴图网格与拾取网格/物理块位错位 (点击错块/返回错乱)。
  //    新方案: 拖拽改转相机(轨道环绕+俯仰限制), 魔方自身永不转 → 文字永不颠倒且网格永远对齐。
  var _fsN = new THREE.Vector3(), _fsUp = new THREE.Vector3(),
      _fsC = new THREE.Vector3(), _fsToCam = new THREE.Vector3();
  // 🔍 调试探针: 暴露内部对象供页面 console/CDP 验证 (只读)
  window.__cube3dProbe = {
    group: function () { return cubeGroup; },
    body: function () { return window.__cube3dBody || null; },
    tex: function (slots, fk) { return wholeFaceTexture(slots || [], fk || 'U'); },
    skin: function () { return skin(); },
    camera: function () { return cubeCamera; },
    tiles: function () { return _wholeFaceTiles; },
    // 返回每个可见面「贴纸上方向 vs 屏幕上方」的夹角(度); ≈0 即文字正立
    uprightDeg: function () {
      var out = {};
      if (!_wholeFaceTiles || !cubeGroup || !cubeCamera) return out;
      var qg = cubeGroup.quaternion;
      Object.keys(_wholeFaceTiles).forEach(function (fk) {
        var m = _wholeFaceTiles[fk]; if (!m) return;
        var n = faceNormal(fk).applyQuaternion(qg);
        var c = new THREE.Vector3(FACE_CENTER[fk][0], FACE_CENTER[fk][1], FACE_CENTER[fk][2]).applyQuaternion(qg);
        if (n.dot(cubeCamera.position.clone().sub(c)) < 0.06) return;   // 背面不计
        var upW = new THREE.Vector3(0, 1, 0).applyQuaternion(m.quaternion).applyQuaternion(qg);
        var camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(cubeCamera.quaternion);
        out[fk] = Math.round(upW.angleTo(camUp) * 180 / Math.PI);
      });
      return out;
    }
  };
  // ══════════════════════════════════════════════════════════════
  // 🎨 皮肤 API: 换肤 = 面配色 / 网格 / 文字 / 内胆 / 面板底 / 网页主题
  // ══════════════════════════════════════════════════════════════
  function applySkinToScene() {
    var SK = skin();
    try {
      var body = window.__cube3dBody;
      if (body && body.material) {
        if (body.material.color) body.material.color.setHex(SK.core);
        if (body.material.specular) body.material.specular.setHex(SK.spec);
      }
    } catch (e) {}
    try {
      var panel = document.getElementById('cube-panel');
      if (panel) panel.style.background = SK.panel;
    } catch (e) {}
    try { document.body.setAttribute('data-cube-skin', SK.theme || _skinName); } catch (e) {}
  }
  window.cube3dSkinList = function () {
    return Object.keys(SKINS).map(function (k) { return { id: k, name: SKINS[k].name }; });
  };
  window.cube3dGetSkin = function () { return _skinName; };
  window.cube3dSetSkin = function (name, opts) {
    opts = opts || {};
    if (!SKINS[name]) name = 'classic';
    _skinName = name;
    applySkinToScene();
    try { clearWholeFaceMap(); } catch (e) {}   // 皮肤 rim 变了 → 旧 tile 的 PlaneGeometry 尺寸失效, 清掉重建
    // 重画六面 (贴纸配色/网格/文字都变了)
    try {
      if (window.nav2dInvalidate3DNode) window.nav2dInvalidate3DNode();
      if (typeof applyTo3D === 'function') {}        // 跨模块: 交给 nav2d 重贴
      if (window.__slot3dActive && window.slot3dRefreshView) window.slot3dRefreshView();
      else if (typeof window.nav2dRefresh3D === 'function') window.nav2dRefresh3D();
    } catch (e) {}
    try { if (window.cubeWake) window.cubeWake(); } catch (e) {}
    if (!opts.silent) { try { localStorage.setItem('ganCubeSkin', name); } catch (e) {} }
    console.log('[SKIN] 🎨 ' + (SKINS[name].name || name) + ' (theme=' + (SKINS[name].theme || name) + ')');
    return _skinName;
  };
  // 启动时恢复上次皮肤
  try {
    var _saved = localStorage.getItem('ganCubeSkin');
    if (_saved && SKINS[_saved]) { _skinName = _saved; }
    applySkinToScene();
  } catch (e) {}
  window.cube3dApplyWholeFaceMap = applyWholeFaceMap;
  window.cube3dClearWholeFaceMap = clearWholeFaceMap;

  window.cube3dApplyWinMosaics = applyWinMosaics;
  window.cube3dClearWinMosaics = clearWinMosaics;

  // Coordinate axes from B/L/D corner (attached to cubeGroup so they rotate with cube)
  var ox = -1.5, oy = -1.5, oz = -1.5, ae = 2.55;   // 轴缩短, 不再穿屏
  var arrowColor = 0x8fa8cc;
  var arrowMat = new THREE.LineBasicMaterial({ color: arrowColor, transparent: true, opacity: 0.35, depthTest: false });
  function addArrow(x1,y1,z1,x2,y2,z2) {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([x1,y1,z1,x2,y2,z2], 3));
    cubeGroup.add(new THREE.Line(g, arrowMat));
  }
  var SHOW_AXES = false;   // 3D 更干净: 默认隐藏坐标轴(改 true 可恢复)
  if (SHOW_AXES) {
  addArrow(ox,oy,oz, ae,oy,oz); // +X (toward R)
  addArrow(ox,oy,oz, ox,ae,oz); // +Y (toward U)
  addArrow(ox,oy,oz, ox,oy,ae); // +Z (toward F)
  // Arrowheads
  var ha = 0.25, hl = 0.4;
  function addHead(x,y,z, dx,dy,dz) {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([x,y,z, x+dx*hl,y+dy*hl,z+dz*hl], 3));
    cubeGroup.add(new THREE.Line(g, arrowMat));
  }
  addHead(ae,oy,oz, -1, 1, 0); addHead(ae,oy,oz, -1, -1, 0);
  addHead(ae,oy,oz, -1, 0, 1); addHead(ae,oy,oz, -1, 0, -1);
  addHead(ox,ae,oz, 1, -1, 0); addHead(ox,ae,oz, -1, -1, 0);
  addHead(ox,ae,oz, 0, -1, 1); addHead(ox,ae,oz, 0, -1, -1);
  addHead(ox,oy,ae, 1, 0, -1); addHead(ox,oy,ae, -1, 0, -1);
  addHead(ox,oy,ae, 0, 1, -1); addHead(ox,oy,ae, 0, -1, -1);
  } // end SHOW_AXES

  gestureGroup3d = new THREE.Group();
  cubeGroup.add(gestureGroup3d);
  vocabFaceGroup = new THREE.Group();
  cubeGroup.add(vocabFaceGroup);

  // Mouse drag to rotate — 🎥 轨道相机模式 (2026-10-11): 拖拽只转相机, 魔方自身永不转。
  //    → 贴图网格/拾取/物理块位永远对齐; 相机 up 恒 (0,1,0) 且俯仰限制 ±78° → 文字永不颠倒。
  //    (旧实现转 cubeGroup.rotation 可翻滚 180° → 背面文字颠倒; 且曾配贴图公告板导致点击错块)
  var dragState = null;
  function _orbitFromCamera() {
    var p = cubeCamera.position;
    var r = p.length() || 9;
    var ph = Math.acos(Math.max(-1, Math.min(1, p.y / r)));   // 极角 (0=顶)
    var th = Math.atan2(p.x, p.z);
    return { r: r, th: th, ph: ph };
  }
    function _orbitApply(o) {
    // ⚠ 旧写法 `Math.min(Math.PI - 75°, o.ph)` 把俯仰锁在 75°~105° (只能左右看)
    //   现在允许从正上方到正下方 (±10° 留极点余量), 鼠标上下拖能全方位看
    var lo = 12 * Math.PI / 180, hi = Math.PI - 12 * Math.PI / 180;   // 距极点 12° (up 翻转阈值在 5.7°, 拖拽永远够不到)
    var ph = Math.max(lo, Math.min(hi, o.ph));
    o.ph = ph;
    cubeCamera.position.set(o.r * Math.sin(ph) * Math.sin(o.th), o.r * Math.cos(ph), o.r * Math.sin(ph) * Math.cos(o.th));
    _camLookAtSafe();
    }
  var _dragging = false;
  container.addEventListener('mousedown', function(e) {
    if (gyroActive) return;
    // 🪟 ov-mode (系统悬浮窗): 左键 = 拖窗口 (不转视角); 右键 = 转视角; 其它键忽略
    try {
      if (document.documentElement.classList.contains('ov-mode')) {
        if (e.button === 0) { e.preventDefault(); return; }
        if (e.button !== 2) return;
        e.preventDefault();
      }
    } catch (_e0) {}
    // 🎥 用户拖拽: 停掉一切会让相机/魔方继续动的东西 (否则鼠标和动画互相抢 → 跳变)
    _dragging = true;
    _viewAuto = null; _viewTween = null; _viewNoAuto = false;
    try { if (cubeGroup && cubeGroup.quaternion) cubeGroup.quaternion._target = null; } catch (e2) {}
    // 从「正上/正下」这种极点视角开始拖 → 先把 up 归位并把俯仰拉到 12°, 免得 lookAt 退化/翻 up
    try {
      var _p = cubeCamera.position, _r = _p.length() || 9;
      var _ph = Math.acos(Math.max(-1, Math.min(1, _p.y / _r)));
      var lo0 = 12 * Math.PI / 180, hi0 = Math.PI - 12 * Math.PI / 180;
      if (_ph < lo0 || _ph > hi0) {
        var _th2 = Math.atan2(_p.x, _p.z);
        if (!isFinite(_th2)) _th2 = 0;
        var _ph2 = Math.max(lo0, Math.min(hi0, _ph));
        cubeCamera.up.set(0, 1, 0);
        cubeCamera.position.set(_r * Math.sin(_ph2) * Math.sin(_th2), _r * Math.cos(_ph2), _r * Math.sin(_ph2) * Math.cos(_th2));
        _camLookAtSafe();
      } else if (cubeCamera.up.y < 0.5) {
        cubeCamera.up.set(0, 1, 0); _camLookAtSafe();
      }
    } catch (e3) {}
    dragState = { x: e.clientX, y: e.clientY, orbit: _orbitFromCamera() };
    e.preventDefault();
  });
  window.addEventListener('mousemove', function(e) {
    if (gyroActive || !dragState) return;
    var dx = e.clientX - dragState.x;
    var dy = e.clientY - dragState.y;
    var o = dragState.orbit;
    o.th -= dx * 0.008;          // 水平拖 → 方位角 (拖左 = 魔方向左转的视觉效果)
    o.ph -= dy * 0.008;          // 垂直拖 → 俯仰 (拖上 = 视角升高)
    dragState.x = e.clientX; dragState.y = e.clientY;
    _orbitApply(o);
    try { if (window.__cubeSetDirty) window.__cubeSetDirty(); else cubeDirty = true; } catch(_) {}
  });
  window.addEventListener('mouseup', function() { dragState = null; _dragging = false; });
  window.addEventListener('blur', function() { dragState = null; _dragging = false; });

  // 🪟 ov-mode (系统悬浮窗): 左键按住拖动 → 调 pywebview js_api.drag_window() 原生拖动窗口
  //    (用 screenX/screenY: 窗口移动后 clientX 会变, screen 坐标稳定). 移动 >3px 才触发 → 单纯左键点击仍可选中方块.
  var _ovDown = null;
  container.addEventListener('mousedown', function (e) {
    try {
      if (!document.documentElement.classList.contains('ov-mode')) return;
      if (e.button === 0) _ovDown = { x: e.screenX, y: e.screenY };
    } catch (_e) {}
  });
  var _ovDragT = 0;
  window.addEventListener('mousemove', function (e) {
    if (!_ovDown) return;
    if (Date.now() - _ovDragT < 700) return;   // 防连发: 一次拖拽只调一次 drag_window
    if (Math.abs(e.screenX - _ovDown.x) > 3 || Math.abs(e.screenY - _ovDown.y) > 3) {
      _ovDown = null; _ovDragT = Date.now();
      try {
        // ⚠️ 不用 pywebview js_api (会让窗口透明失效 → 白底); 改用本机 HTTP 控制口
        fetch('http://127.0.0.1:8767/drag', { method: 'POST' }).catch(function () {});
      } catch (_e) {}
    }
  });
  window.addEventListener('mouseup', function () {
    _ovDown = null;
    if (Date.now() - _ovDragT < 8000) {
      try { fetch('http://127.0.0.1:8767/dragend', { method: 'POST' }).catch(function () {}); } catch (_e) {}
    }
  });
  window.addEventListener('contextmenu', function (e) {
    try { if (document.documentElement.classList.contains('ov-mode')) e.preventDefault(); } catch (_e) {}
  });

  // ── 3D 魔方点击块 → 递归导航 (需开启贴3D; 区分拖拽/点击) ──
  var _downPos = null;
  var _moved = false;
  container.addEventListener('mousedown', function(e){ _downPos = {x:e.clientX, y:e.clientY}; _moved = false; });
  container.addEventListener('mousemove', function(e){
    if (_downPos && (Math.abs(e.clientX-_downPos.x)>4 || Math.abs(e.clientY-_downPos.y)>4)) _moved = true;
  });
  container.addEventListener('click', function(e) {
    if (_moved) return;   // 是拖拽, 忽略
    if (gyroActive) return;
    if (!nav3dClickable) return;
    var rect = container.getBoundingClientRect();
    var nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    var ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    var raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(nx, ny), cubeCamera);
    // 优先命中“墙面功能块”: 命中即执行, 不走魔方块
    try {
      var _wps = [];
      cubeScene.children.forEach(function(ch){ if (ch.userData && ch.userData.wallPanel) _wps.push(ch); });
      if (_wps.length) {
        var _wh = raycaster.intersectObjects(_wps, false);
        if (_wh.length) {
          var _uv = _wh[0].uv;   // PlaneGeometry uv: (0,0)左下 → (1,1)右上
          var _p0 = (window.__wallBtns && window.__wallBtns[0]) ? window.__wallBtns[0].panel : null;
          var _pcw = _p0 ? _p0.cw : 448, _pch = _p0 ? _p0.ch : 768;
          var _px = _uv.x * _pcw, _py = (1 - _uv.y) * _pch;   // canvas 坐标(y向下)
          var _btns = window.__wallBtns || [];
          for (var _bi=0; _bi<_btns.length; _bi++){
            var _r = _btns[_bi].rect;
            if (_px>=_r.x && _px<=_r.x+_r.w && _py>=_r.y && _py<=_r.y+_r.h) { try { _btns[_bi].act(); } catch(_e){} return; }
          }
          return;   // 点在面板空白处: 吃掉点击, 不穿透到魔方
        }
      }
    } catch(_eWall) {}
    // 收集所有块片 (sqGroup 里的透明方块)
    var meshes = [];
    cubeGroup.children.forEach(function(ch){ if (ch.children && ch.children[0] && ch.children[0].isMesh) meshes.push(ch.children[0]); });
    var hits = raycaster.intersectObjects(meshes, false);
    if (!hits.length) return;
    var hit = hits[0];
    var grp = hit.object.parent;               // sqGroup
    var face = grp && grp.userData && grp.userData.face;
    if (!face || !winFaceGrid) return;
    // 反查 (face, block): 用 blockPosOnFace 匹配 grp.position
    var grid = winFaceGrid[face];
    if (!grid) return;
    var block = -1;
    for (var i=0;i<grid.length;i++){
      if (grid[i] && grid[i].mesh === grp){ block = i+1; break; }
    }
    if (block < 1) return;
    if (window.__slot3dActive && window.__slot3dClickBlock) { window.__slot3dClickBlock(face, block); return; }
    if (window.nav2dClickBlock) window.nav2dClickBlock(face, block);
  });

  // 自停止渲染循环: 仅在“需要重绘”时跑 RAF; 静止时完全停止循环,
  // 避免 terminal-browser/kitty 图形协议持续上传导致闪屏。
  // 任何需要重绘的地方调用 cubeWake() 重新唤醒循环。
  var _animRunning = false;

  // 🏷 模式圆点: 把方块 8 个顶点投影到屏幕, 取左上角 → 定位圆点 (跟随旋转)
  function updateModeDot() {
    var dot = document.getElementById('tree-mode-dot');
    if (!dot || !cubeRenderer || !cubeCamera || !cubeGroup) return;
    var panel = document.getElementById('cube-panel');
    if (!panel || panel.classList.contains('hidden') || panel.style.display === 'none') return;
    var canvas = cubeRenderer.domElement;
    if (!canvas || !canvas.getBoundingClientRect) return;
    var rect = canvas.getBoundingClientRect();
    var prect = panel.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // 浏览器缩放(zoom)修正: rect 是视觉像素, left/top 要写布局像素
    var sc = (canvas.offsetWidth ? (rect.width / canvas.offsetWidth) : 1) || 1;
    try { cubeGroup.updateMatrixWorld(); } catch (_e) {}
    // 固定贴在方块"右上前"那个顶点 (随立方体一起旋转, 不跳角)
    var S = 1.58;
    var v = new THREE.Vector3(S, S, -S);   // 立方体"右上后"顶点 (默认视角下位于顶部角落)
    cubeGroup.localToWorld(v);
    v.project(cubeCamera);
    var sx = (v.x * 0.5 + 0.5) * rect.width + (rect.left - prect.left);
    var sy = (-v.y * 0.5 + 0.5) * rect.height + (rect.top - prect.top);
    if (!isFinite(sx) || !isFinite(sy)) return;
    dot.style.left = Math.round(sx / sc - 5) + 'px';
    dot.style.top  = Math.round(sy / sc - 5) + 'px';

    // 🏷 层数标记: 左上后角顶点 (-S,S,-S), 颜色 = 层数
    var ldot = document.getElementById('tree-layer-dot');
    if (ldot) {
      var lv = new THREE.Vector3(-S, S, -S);
      cubeGroup.localToWorld(lv);
      lv.project(cubeCamera);
      var lx = (lv.x * 0.5 + 0.5) * rect.width + (rect.left - prect.left);
      var ly = (-lv.y * 0.5 + 0.5) * rect.height + (rect.top - prect.top);
      if (isFinite(lx) && isFinite(ly)) {
        ldot.style.left = Math.round(lx / sc - 6) + 'px';
        ldot.style.top  = Math.round(ly / sc - 6) + 'px';
      }
    }
  }
  window.updateModeDot = updateModeDot;

  // 🎥 视角缓动: 相机沿球面弧线转到目标位 (R'R+数字 视角切换的"缓慢旋转"效果)
  //    球坐标插值 (θ 走最短弧) + easeInOutCubic → 像绕着魔方缓缓转过去
  // ⏱ 自转持续时长: 交互/切视角后缓慢转这么久就停下 (0 = 永不自转); 转着 = 每帧渲染 = 卡
  var AUTO_ROTATE_MS = 6000;
  window.cube3dSetAutoRotateMs = function (ms) { AUTO_ROTATE_MS = Math.max(0, ms | 0); return AUTO_ROTATE_MS; };
  var _viewTween = null, _viewAuto = null, _viewNoAuto = false;   // _viewNoAuto: 这一次到位后不自转 (选中方块回落默认视角用)
  window.__cubeViewAnimate = function (tx, ty, tz, dur, up) {
    try {
      if (!cubeCamera) return false;
      if (_dragging) return false;          // 🖱 用户正在拖: 别抢镜头 (拖完下一次事件再对齐)
      try { var _U = up || [0, 1, 0]; cubeCamera.up.set(_U[0], _U[1], _U[2]); } catch (e2) {}   // 🎯 up 随目标 (U/D 面必需; 普通视角传默认复位 ✓)
      var p = cubeCamera.position;
      var r0 = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z) || 1e-6;
      var r1 = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1e-6;
      var th0 = Math.atan2(p.x, p.z), th1 = Math.atan2(tx, tz);
      var ph0 = Math.acos(Math.max(-1, Math.min(1, p.y / r0)));
      var ph1 = Math.acos(Math.max(-1, Math.min(1, ty / r1)));
      var dth = th1 - th0;
      while (dth > Math.PI) dth -= 2 * Math.PI;
      while (dth < -Math.PI) dth += 2 * Math.PI;
      _viewAuto = null;
      _viewNoAuto = false;   // 新缓动默认允许到位后自转
      // 📏 归一到「刷新后」的基准占比 (_refFrac, 稳定值)。
      //    以前记"当时"的瞬时占比: 自转/视角角度一变占比就变 → 每次切视角再回面都漂移
      //    (实测 0.70 → 0.84 → 0.88, 半径 13.4 → 11.5 → 11.0), 用户看到"越来越小/越来越大" ✗
      try {
        if (!(_refFrac > 0.05)) _setRefFracFromNow();
        if (_refFrac > 0.05) _normTarget = _refFrac;
        else { var _ff = _fillFrac(); if (_ff > 0.05) _normTarget = _ff; }
      } catch (eF) {}
      _viewTween = { r0: r0, th0: th0, ph0: ph0, dr: r1 - r0, dth: dth, dph: ph1 - ph0, t0: performance.now(), dur: dur || 900 };
      cubeWake();
      return true;
    } catch (e) { _viewTween = null; return false; }
  };

  // 🛑 选中方块后"落定": 若正在自转 → 停转, 相机转到**正对选中面的 2D 平面视角**
  //    (⚠️ 不切 nav2d 面板: tree-only 全屏模式下它被 CSS 强制 display:none,
  //      切过去 = 魔方+面板全没了 → 黑/红屏 ✗ — 用户实测踩坑)
  //    🎯 真·正视: 相机落在【面轴】上 (x/y/z 只有一个非零) → 零倾角、零畸变
  //       U/D 面必须换 up: 视线与 (0,1,0) 平行会让 lookAt 退化 ✗
  //       U 用 (0,0,-1) / D 用 (0,0,1) = 贴图"上方"方向 (FACE_UP) → 文字正立 ✓✓
  //    半径不写死: 用当前相机距离 → 切到正视面时「大小不变、只转方向」(用户要求: 视图大小始终不变)
  var FACE_VIEW2D = {
    U: { d: [0, 1, 0],  up: [0, 0, -1] },
    D: { d: [0, -1, 0], up: [0, 0, 1] },
    F: { d: [0, 0, 1],  up: [0, 1, 0] },
    B: { d: [0, 0, -1], up: [0, 1, 0] },
    R: { d: [1, 0, 0],  up: [0, 1, 0] },
    L: { d: [-1, 0, 0], up: [0, 1, 0] }
  };
  //    force=true (面选时): 不管有没有自转都切 2D 视角 + 停转 (用户要求)
  window.__cubeViewSettle = function (face, force) {
    if (_dragging) return false;                  // 🖱 拖拽中不抢镜头
    if (!force && !_viewAuto) return false;       // 块选中: 没在自转 → 不动 (尊重手动视角)
    _viewAuto = null;
    var v = FACE_VIEW2D[face] || FACE_VIEW2D.F;
    // 📏 保持当前视距: 只在球面上转到该面方向, 不改半径 (否则"正视"会突然变大/变小)
    var _r = 7.6;
    try { var _cp = cubeCamera.position; _r = Math.sqrt(_cp.x * _cp.x + _cp.y * _cp.y + _cp.z * _cp.z) || 7.6; } catch (e0) {}
    var _p = [v.d[0] * _r, v.d[1] * _r, v.d[2] * _r];
    // 🔄 姿态复位: 拖过/自动转过 → 不正对着也不是"正视" ✗
    try {
      if (cubeGroup) {
        cubeGroup.quaternion.set(0, 0, 0, 1);
        if (cubeGroup.quaternion._target) cubeGroup.quaternion._target = null;
      }
    } catch (e) {}
    try { if (window.cube3dLockView) window.cube3dLockView(true); } catch (e) {}
    window.__cubeViewAnimate(_p[0], _p[1], _p[2], 700, v.up);   // 缓动到面正视 (带 up, 半径不变)
    _viewNoAuto = true;                           // (须在 __cubeViewAnimate 之后置位) 到位后静止
    console.log('[VIEW] ' + (face || 'F') + ' 面 → 停转 + 真·正视 (r=' + _r.toFixed(2) + ', up=' + v.up.join(',') + ')');
    return true;
  };

  // 🏁 方向跑马灯: 贴在【魔方顶部边缘】(不是网页顶部), 只有一条灯带
  //    下钻 = 灯带左→右 · 返回 = 右→左 (标签箭头同步) ✓
  //    定位: 投影魔方 8 个角点 → 屏幕包围盒 → 取 top/left/width (每帧跟随, 视角缓动中也贴边 ✓)
  var _mqBox3 = null;
  function _cubeScreenBox() {
    var el = cubeRenderer && cubeRenderer.domElement;
    if (!el || !cubeCamera || !cubeGroup) return null;
    var r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    // ⚠️ project() 用的是 camera.matrixWorldInverse —— 它只在 renderer.render() 里更新。
    //    刚改过相机位置后必须自己把它刷新, 否则量到的是"上一帧"的视角, 归一会走不到位。
    try {
      cubeCamera.updateMatrixWorld(true);
      cubeCamera.matrixWorldInverse.copy(cubeCamera.matrixWorld).invert();
    } catch (e) {}
    // 📏 用真实包围盒 (含贴纸/标签/内胆), 不再手写 ±1.5 —— 手写值偏小, 灯带会落进魔方里
    var bb = null;
    try {
      if (typeof THREE.Box3 === 'function') {
        if (!_mqBox3) _mqBox3 = new THREE.Box3();
        cubeGroup.updateMatrixWorld(true);
        _mqBox3.setFromObject(cubeGroup);
        if (!_mqBox3.isEmpty()) bb = _mqBox3;
      }
    } catch (e) { bb = null; }
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, v = new THREE.Vector3();
    for (var sx = 0; sx <= 1; sx++) for (var sy = 0; sy <= 1; sy++) for (var sz = 0; sz <= 1; sz++) {
      if (bb) v.set(sx ? bb.max.x : bb.min.x, sy ? bb.max.y : bb.min.y, sz ? bb.max.z : bb.min.z);
      else v.set((sx ? 1 : -1) * 1.5, (sy ? 1 : -1) * 1.5, (sz ? 1 : -1) * 1.5).applyMatrix4(cubeGroup.matrixWorld);
      v.project(cubeCamera);
      var px = (v.x * 0.5 + 0.5) * r.width + r.left;
      var py = (1 - (v.y * 0.5 + 0.5)) * r.height + r.top;
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (py < minY) minY = py; if (py > maxY) maxY = py;
    }
    return { left: minX, right: maxX, top: minY, bottom: maxY };
  }
  // 🚫 方向灯带已停用 (用户: 显示效果不好)。保留实现与开关, 需要时 cube3dSetMarquee(true) 打开。
  var MARQUEE_ON = false;
  window.cube3dSetMarquee = function (on) {
    MARQUEE_ON = !!on;
    if (!MARQUEE_ON) {
      var old = document.getElementById('nav-marquee');
      if (old && old.parentNode) old.parentNode.removeChild(old);
    }
    return MARQUEE_ON;
  };
  window.__cubeNavMarquee = function (dir) {
    try {
      if (!MARQUEE_ON) return false;          // 默认关闭: 不画灯带、不建 DOM
      if (!cubePanelVisible) { console.log('[MARQUEE] 魔方未显示, 跳过'); return false; }
      try { _fitCubeToCanvas(); } catch (e0) {}   // 先保证整块可见, 灯带才不会算到画外
      var el = document.getElementById('nav-marquee');
      if (!el) {
        el = document.createElement('div');
        el.id = 'nav-marquee';
        el.innerHTML = '<div class="nm-sweep"></div><div class="nm-label"></div>';
        document.body.appendChild(el);
      }
      var down = (dir !== 'up');
      el.querySelector('.nm-label').textContent = down ? '▶▶ 进入下一层' : '◀◀ 返回上一层';
      // 🎯 贴到魔方顶部边缘 (先算一次, 之后每帧跟随)
      var place = function () {
        var b = _cubeScreenBox(); if (!b) return;
        var H = 4, CLEAR = 42;                 // 条高 4 + 标签 16 + 留白 → 连同辉光一起抬出包围盒
        var top = b.top - CLEAR;
        el.classList.remove('below');
        if (top < 4) {                         // 上方贴到视口顶 → 改放魔方下方, 绝不压在魔方上
          top = Math.min((window.innerHeight || 800) - H - 4, b.bottom + 8);
          el.classList.add('below');
        }
        el.style.left = b.left.toFixed(1) + 'px';
        el.style.width = Math.max(40, b.right - b.left).toFixed(1) + 'px';
        el.style.top = Math.max(2, top).toFixed(1) + 'px';
      };
      // 显示期间一直跟随 (以前只跟 820ms, 之后魔方继续转 → 灯带漂到魔方身上挡住顶面)
      el.classList.remove('on', 'ltr', 'rtl');
      void el.offsetWidth;
      el.classList.add('on', down ? 'ltr' : 'rtl');     // ⚠️ 必须先挂 on, 下面的跟随循环以它为终止条件
      var _mqSeq = (window.__cubeNavMarqueeSeq = (window.__cubeNavMarqueeSeq || 0) + 1);
      (function follow() {
        if (window.__cubeNavMarqueeSeq !== _mqSeq) return;   // 被新一次触发接管
        place();
        if (el.classList.contains('on')) requestAnimationFrame(follow);
      })();
      if (window.__cubeNavMarqueeT) clearTimeout(window.__cubeNavMarqueeT);
      window.__cubeNavMarqueeT = setTimeout(function () { try { el.classList.remove('on'); } catch (e) {} }, 700);
      console.log('[MARQUEE] ' + (down ? '下钻 左→右' : '返回 右→左') + ' @魔方顶部');
      return true;
    } catch (e) { return false; }
  };

  // 📊 渲染统计 (仅 ?cubedbg=1): 区分「循环一直跑」还是「单帧太重」
  var _dbgOn = (location.search.indexOf('cubedbg=1') >= 0);
  var _dbgF = 0, _dbgR = 0, _dbgT = 0;
  if (_dbgOn) {
    _dbgT = performance.now();
    setInterval(function () {
      var now = performance.now(), dt = (now - _dbgT) / 1000;
      var dpr = window.devicePixelRatio || 1;
      var el = cubeRenderer && cubeRenderer.domElement;
      console.log('[CUBEDBG] fps=' + Math.round(_dbgF / dt) + ' renders=' + _dbgR +
        ' auto=' + (!!_viewAuto) + ' tween=' + (!!_viewTween) + ' visible=' + (!!cubePanelVisible) +
        ' dpr=' + dpr + ' canvas=' + (el ? el.width + 'x' + el.height : '-'));
      _dbgF = 0; _dbgR = 0; _dbgT = now;
    }, 2000);
  }

  function cubeWake() {
    if (!_animRunning && cubeRenderer) {
      _animRunning = true;
      requestAnimationFrame(animateCube);
    }
  }
  function animateCube() {
    if (!cubeRenderer) { _animRunning = false; return; }
    if (_dbgOn) _dbgF++;
    // 有目标四元数时平滑插值
    if (cubeGroup && cubeGroup.quaternion._target) {
      var slerpFactor = gyroActive ? 0.55 : 0.15;
      cubeGroup.quaternion.slerp(cubeGroup.quaternion._target, slerpFactor);
    }
    // 🎥 视角缓动中: 每帧沿球面弧线推进相机
    var busyV = false;
    // 🛑 仅 3D 视图才转动: 切到 2D 面板/魔方被隐藏时 → 取消缓动与自转 (用户要求)
    //    (cubePanelVisible 由 2D/3D 切换、词汇表弹窗、隐藏魔方等所有路径同步维护 ✓)
    if (!cubePanelVisible && (_viewTween || _viewAuto)) {
      _viewTween = null; _viewAuto = null;
    }
    if (cubeCamera && _viewTween) {
      var k = Math.min(1, (performance.now() - _viewTween.t0) / _viewTween.dur);
      var e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;   // easeInOutCubic
      var r = _viewTween.r0 + _viewTween.dr * e;
      var th = _viewTween.th0 + _viewTween.dth * e;
      var ph = _viewTween.ph0 + _viewTween.dph * e;
      cubeCamera.position.set(r * Math.sin(ph) * Math.sin(th), r * Math.cos(ph), r * Math.sin(ph) * Math.cos(th));
      _camLookAtSafe();
      cubeDirty = true;
      if (k >= 1) {
        // 到位 → 转入持续缓慢自转 (仅 3D 视图且未要求静止; 2D 下即停 — 见上面的闸)
        _viewTween = null;
        // 🖥 终端内浏览器: 永不自转 (否则每帧上传一张图 → 终端持续闪烁)
        _needNormalizeSize = true;   // 到位后把表观大小归一 (正视单面不会显得变小)
        if (cubePanelVisible && !_viewNoAuto && !IS_TERM_BROWSER) _viewAuto = { r: r, th: th, ph: ph, speed: 0.16, last: performance.now(), stopAt: performance.now() + AUTO_ROTATE_MS };
        else if (IS_TERM_BROWSER) { _viewAuto = null; }
      } else { busyV = true; }
    }
    // 📏 程序化切视角/选面到位后, 把表观大小归一 (直视单面时投影变小的问题)
    if (_needNormalizeSize && !_viewTween) {
      _needNormalizeSize = false;
      _normalizeCubeSize(_normTarget);
      // 自转是在 tween 到位的同一帧里建的 (r 记的是归一化之前的半径) → 归一化改完半径要同步给自转,
      // 否则下一帧 _viewAuto 用旧 r 把相机又拉回去 (归一化白做 → 大小漂移)
      if (_viewAuto && cubeCamera) { try { _viewAuto.r = cubeCamera.position.length(); } catch (e0) {} }
    }
    // 🎥 持续缓慢自转: 水平环绕 (拖拽/新手势即停)
    if (cubeCamera && !_viewTween && _viewAuto) {
      var _now = performance.now();
      // ⏹ 自转只转一小会儿就停: 停下后循环自然退出(不再每帧渲染), 视图也稳定下来
      if (_viewAuto.stopAt && _now > _viewAuto.stopAt) {
        _viewAuto = null;
        cubeDirty = true;                       // 再画最后一帧
      } else {
      var _dt = Math.min(0.06, (_now - (_viewAuto.last || _now)) / 1000);
      _viewAuto.last = _now;
      _viewAuto.th += _viewAuto.speed * _dt;
      cubeCamera.position.set(_viewAuto.r * Math.sin(_viewAuto.ph) * Math.sin(_viewAuto.th),
                              _viewAuto.r * Math.cos(_viewAuto.ph),
                              _viewAuto.r * Math.sin(_viewAuto.ph) * Math.cos(_viewAuto.th));
      _camLookAtSafe();
      cubeDirty = true;
      busyV = true;
      }
    }
    var busyT =
      (cubeGroup && cubeGroup.quaternion._target &&
       cubeGroup.quaternion.angleTo(cubeGroup.quaternion._target) > 1e-4);
    var need = cubeDirty || gyroActive || busyT || busyV || window.__explodeActive;
    if (need) {
      // 爆炸图循环升降: 各层在堆叠范围内循环流动, 每层都有机会到达顶部完整展示
      if (window.__explodeActive && _expSlabs && _expSlabs.length) {
        var _t = performance.now() / 1000;
        var n2 = _expSlabs.length;
        for (var si = 0; si < n2; si++) {
          var sl = _expSlabs[si];
          var ph = (_t * 0.1 + si / n2) % 1;                   // 0..1 相位 (层间均布)
          sl.mesh.position.y = _expTopY - ph * _expSpan;       // 自上而下流动, 到底回顶
          var edge = Math.min(ph, 1 - ph);                     // 端点淡入淡出
          var alpha = Math.min(1, edge * n2 * 1.4 + 0.06);
          sl.topMat.opacity = 0.94 * alpha;
          sl.sideM.opacity = 0.95 * alpha;
          sl.gsl.material.opacity = alpha;
        }
        cubeDirty = true;
      }
      if (cubePanelVisible && cubeRenderer) { if (_dbgOn) _dbgR++; cubeRenderer.render(cubeScene, cubeCamera); }
      try { updateModeDot(); } catch (_e) {}
      cubeDirty = false;
      if (busyT || busyV || gyroActive || window.__explodeActive) {
        requestAnimationFrame(animateCube);   // 动画未完成, 继续
      } else {
        _animRunning = false;
      }
      // 若需多重绘加速可延帧, 这里单帧后停
    } else {
      _animRunning = false;   // 空闲, 停止循环
    }
  }
  window.cubeWake = cubeWake;
  setTimeout(function () { try { updateModeDot(); } catch (_e) {} }, 400);
  setTimeout(function () { try { if (window.updateAudioBadge) window.updateAudioBadge(); } catch (_e) {} }, 600);
  setInterval(function () { try { if (window.updateAudioBadge) window.updateAudioBadge(); } catch (_e) {} }, 2500);
  // 调试/强制渲染出口
  window.cube3dForceRender = function () {
    try { cubeRenderer.render(cubeScene, cubeCamera); return 'rendered'; } catch (e) { return 'err: ' + e.message; }
  };
  window.cube3dPanelVisible = function () { return !!cubePanelVisible; };
  window.__cubeGetCam = function () { return cubeCamera ? cubeCamera.position.toArray() : null; };   // 调试: 读相机位置
  window.__cubeGetAnim = function () { return { tween: !!_viewTween, auto: !!_viewAuto, dragging: !!_dragging, running: !!_animRunning }; };
  // 首次渲染一帧 + 启动
  window.__cubeSetDirty = function() { cubeDirty = true; cubeWake(); };
  cubeWake();

  // 3D 魔方点击块 → 递归导航 的开关 (由 nav2d.js 在贴3D时开启)
  var nav3dClickable = false;
  window.cube3dSetNavClickable = function(on){ nav3dClickable = !!on; return nav3dClickable; };

  // ── 🧨 爆炸图模式 (L'L+D'D 切换): Three.js 板块堆叠展示导航来源链 ──
  window.__explodeActive = false;
  var _expGroup = null, _expTimer = null;
  var _expSlabs = null, _expTopY = 0, _expSpan = 1.9;   // 循环升降: 板列表 / 顶端y / 总行程
  function _expLevelTex(node, face, block) {
    var c = document.createElement('canvas'); c.width = 384; c.height = 384;
    var x = c.getContext('2d');
    x.fillStyle = '#2b3346'; x.fillRect(0, 0, 384, 384);
    var FCX = { U: '#e8e8e8', D: '#c8a520', F: '#2f9e5f', B: '#3a6fd8', R: '#c94f42', L: '#d98a2b' };
    var faces = (node && node.faces) ? node.faces[face] : null;
    var u = 128;
    for (var bi = 0; bi < 9; bi++) {
      var cc = bi % 3, rr = Math.floor(bi / 3);
      var chosen = bi === block - 1;
      var sl = faces ? faces[bi] : null;
      x.fillStyle = chosen ? '#1f4a36' : (sl && sl.type && sl.type !== 'empty' ? '#333d55' : '#28303f');
      x.fillRect(cc * u + 6, rr * u + 6, u - 12, u - 12);
      x.lineWidth = chosen ? 10 : 3;
      x.strokeStyle = chosen ? (FCX[face] || '#7ee2a8') : '#3a4560';
      x.strokeRect(cc * u + 6, rr * u + 6, u - 12, u - 12);
      var bl = (sl && sl.label && sl.label.trim()) ? sl.label.trim().slice(0, 8) : '';
      if (bl) {
        x.fillStyle = chosen ? '#ffffff' : '#9aa8c4';
        x.textAlign = 'center'; x.textBaseline = 'middle';
        var fs = 34; x.font = 'bold ' + fs + 'px sans-serif';
        while (x.measureText(bl).width > u - 30 && fs > 14) { fs -= 2; x.font = 'bold ' + fs + 'px sans-serif'; }
        x.fillText(bl, cc * u + u / 2, rr * u + u * 0.6);
      }
      if (chosen) {
        x.fillStyle = FCX[face] || '#7ee2a8';
        x.font = 'bold 26px sans-serif';
        x.fillText(face + block, cc * u + u / 2, rr * u + 30);
      }
    }
    var tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
    return tex;
  }
  function _expLabelSprite(text, accent) {
    var c = document.createElement('canvas'); c.width = 512; c.height = 96;
    var x = c.getContext('2d');
    x.clearRect(0, 0, 512, 96);
    x.fillStyle = accent ? '#7ee2a8' : '#cfd6e4';
    x.font = 'bold 44px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(String(text || '').slice(0, 14), 256, 48);
    var tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.scale.set(2.4, 0.45, 1);
    return sp;
  }
  function _expTeardown() {
    if (_expGroup) { cubeScene.remove(_expGroup); _expGroup = null; }
    if (cubeGroup) cubeGroup.visible = true;
    window.__explodeActive = false;
    _expSlabs = null;
    try { cubeDirty = true; if (window.cubeWake) window.cubeWake(); } catch (_e) {}
    try { cubeRenderer.render(cubeScene, cubeCamera); } catch (_e2) {}   // 同步立即画一帧
  }
  function _expBuild(tree, nav) {
    _expTeardown();
    if (cubeGroup) cubeGroup.visible = false;
    _expGroup = new THREE.Group();
    var path = (nav && Array.isArray(nav.path)) ? nav.path : [];
    var levels = [];
    var node = tree;
    for (var i = 0; i < path.length; i++) {
      var seg = path[i];
      var slot = (node && node.faces && node.faces[seg.face]) ? node.faces[seg.face][seg.block - 1] : null;
      levels.push({ node: node, face: seg.face, block: seg.block });
      node = slot ? slot.sub : null;
    }
    var cf = (nav && nav.face) || 'U', cs2 = (nav && nav.selected) || 1;
    levels.push({ node: node, face: cf, block: cs2, current: true });
    var n = levels.length;
    var pitch = 1.9, totalH = (n - 1) * pitch;   // 层距拉大, 从上往下堆叠为主
    var JUMPPAIR = ['UU', "UU'", "U'U", "U'U'", 'DD', "DD'", "D'D", "D'D'", 'UD'];   // 数字1-9 对应的手势对
    _expSlabs = [];
    _expSpan = pitch * n;        // 总行程 (含缓冲槽, 循环不重叠)
    _expTopY = totalH / 2 + pitch * 0.5;
    for (var li = 0; li < n; li++) {
      var lv = levels[li];
      var tex = _expLevelTex(lv.node, lv.face, lv.block);
      var topMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.94, depthWrite: false });
      var sideM = new THREE.MeshBasicMaterial({ color: 0x1c2230, transparent: true, opacity: 0.95, depthWrite: false });
      var mats = [sideM, sideM, topMat, sideM, sideM, sideM];
      var slab = new THREE.Mesh(new THREE.BoxGeometry(3, 0.12, 3), mats);
      slab.position.y = totalH / 2 - li * pitch;
      slab.position.x = li * 0.35;   // 轻微错位
      slab.renderOrder = li * 2;
      _expGroup.add(slab);
      // 手势标签挂为板块子节点 (随板升降)
      var gp = JUMPPAIR[Math.min(li + 2, 8)];   // 数字3-9 → 第1-7层 (1/2保留给UU'UU')
      var gsl = _expLabelSprite("UU'+" + gp, lv.current);
      gsl.scale.set(1.9, 0.36, 1);
      gsl.position.set(2.55, 0, 0);
      gsl.renderOrder = li * 2 + 1;
      slab.add(gsl);
      _expSlabs.push({ mesh: slab, topMat: topMat, sideM: sideM, gsl: gsl });
    }
    _expGroup.rotation.y = 0.5;
    cubeScene.add(_expGroup);
    window.__explodeActive = true;
    try { cubeDirty = true; if (window.cubeWake) window.cubeWake(); } catch (_e) {}
    try { cubeRenderer.render(cubeScene, cubeCamera); } catch (_e2) {}   // 同步立即画一帧 (遮挡/失焦窗口 rAF 停摆也不依赖)
  }
  window.cube3dExplodeToggle = function (tree, nav) {
    if (window.__explodeActive) { _expTeardown(); return false; }
    _expBuild(tree, nav);
    console.log('[EXPLODE] 已构建:', !!_expGroup, '激活:', window.__explodeActive);
    return true;
  };
  window.cube3dExplodeExit = function () {
    _expTeardown();
    try { fetch('/explode-active', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: false }) }); } catch (_e) {}
  };
  // 手机/远程访问: 镜像模式提示
  try {
    if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      setTimeout(function () { if (window.showToast) window.showToast('📱 手机镜像模式 · 在电脑上操作', true); }, 1500);
    }
  } catch (_e) {}

  // 页面加载/刷新: 拉取服务端爆炸图状态 (手机/多页面打开时对齐, 不误改服务端)
  try {
    fetch('/explode-active').then(function (r) { return r.json(); }).then(function (d) {
      if (d && d.explodeMode && !window.__explodeActive) {
        window.__explodeActive = true;   // 标记对齐 (堆叠会在下一次广播或刷新时呈现)
        fetch('/cube-tree').then(function (r2) { return r2.json(); }).then(function (td) {
          if (window.__explodeActive && window.cube3dExplodeToggle) window.cube3dExplodeToggle(td && td.tree, td && td.nav);
        }).catch(function () {});
        if (window.setCubeInfo) window.setCubeInfo('🧨 爆炸图模式 (同步)');
      }
    }).catch(function () {});
  } catch (_e) {}
  window.cube3dExplodeRefresh = function () {
    if (!window.__explodeActive) return;
    if (_expTimer) clearTimeout(_expTimer);
    _expTimer = setTimeout(function () {
      fetch('/cube-tree').then(function (r) { return r.json(); }).then(function (td) {
        if (window.__explodeActive) _expBuild(td && td.tree, td && td.nav);
      }).catch(function () {});
    }, 220);
  };

  // 📸 截图 v4: 纯等轴测爆炸堆叠 (无3D渲染/无层信息) — 层加大+全图2×超采样
  window.cube3dScreenshot = function () {
    if (!cubeRenderer || !cubeScene || !cubeCamera) { if (window.showToast) window.showToast('3D 不可用', true); return; }
    fetch('/cube-tree').then(function (r) { return r.json(); }).then(function (td) {
      var tree = td && td.tree, nav = td && td.nav;
      var levels = [];
      var node = tree;
      var path = (nav && Array.isArray(nav.path)) ? nav.path : [];
      for (var i = 0; i < path.length; i++) {
        var seg = path[i];
        var slot = (node && node.faces && node.faces[seg.face]) ? node.faces[seg.face][seg.block - 1] : null;
        levels.push({ node: node, face: seg.face, block: seg.block,
          slotLabel: (slot && slot.label) || '', nodeLabel: (node && node.meta && node.meta.label) || '仓库' });
        node = slot ? slot.sub : null;
      }
      var cf = (nav && nav.face) || 'U', cs = (nav && nav.selected) || 1;
      var curSlot = (node && node.faces && node.faces[cf]) ? node.faces[cf][cs - 1] : null;
      levels.push({ node: node, face: cf, block: cs,
        slotLabel: (curSlot && curSlot.label) || '', nodeLabel: (node && node.meta && node.meta.label) || '仓库', current: true });
      if (!levels.length) levels.push({ node: tree, face: cf, block: cs, slotLabel: '', nodeLabel: '仓库', current: true });

      // ── 等轴测爆炸堆叠 (逻辑尺寸, 全图 2× 超采样输出) ──
      var SS = 2;                       // 超采样倍数
      var s3 = 224, thick = 20, gap = 40, pad = 48;   // 层更大(s3×2) 更扁(thick÷2)
      var slabW = s3 * 6, slabH = s3 * 3 + thick;
      var cascade = 44;                 // 每层右移
      // 宽度: 左角外扩 3*s3 (P3 = ox-3*s3) + 右侧余量 — 保证左侧不被裁
      var W = pad * 2 + 3 * s3 + slabW + cascade * (levels.length - 1) + 3 * s3;
      var chainH = levels.length * (slabH + gap) + pad;
      var H = chainH + pad;
      // 📐 分辨率上限: 层数多时画布会爆炸 (10 层 ≈ 6360×14832 = 9400万像素 ✗)
      //    统一按"最长边 + 总像素"上限缩放 (逻辑坐标不变, 只缩 context) → 层数再多也在上限内
      var MAX_SIDE = 4096;          // 最长边 ≤ 4096px
      var MAX_PIX = 12e6;           // 总像素 ≤ 12MP
      var k = Math.min(SS, MAX_SIDE / W, MAX_SIDE / H, Math.sqrt(MAX_PIX / (W * H)));
      k = Math.max(k, 0.12);        // 兜底: 别缩到看不见
      var out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(W * k));
      out.height = Math.max(1, Math.round(H * k));
      var d = out.getContext('2d');
      d.scale(k, k);
      // 背景: 竖向渐变
      var lg = d.createLinearGradient(0, 0, 0, H);
      lg.addColorStop(0, '#3a4256'); lg.addColorStop(0.5, '#262c3b'); lg.addColorStop(1, '#12141c');
      d.fillStyle = lg; d.fillRect(0, 0, W, H);
      var FC = { U: '#e8e8e8', D: '#c8a520', F: '#2f9e5f', B: '#3a6fd8', R: '#c94f42', L: '#d98a2b' };
      var y0 = pad;
      levels.forEach(function (lv, li) {
        var ox = pad + 3 * s3 + cascade * li;
        var oy = y0 + li * (slabH + gap);
        var P0 = [ox, oy];
        var P1 = [ox + 3 * s3, oy + 1.5 * s3];
        var P2 = [ox, oy + 3 * s3];
        var P3 = [ox - 3 * s3, oy + 1.5 * s3];
        // 层间虚线连接 (先画, 压在板下)
        if (li > 0) {
          var pv = levels[li - 1];
          var prow = Math.floor((pv.block - 1) / 3), pcol = (pv.block - 1) % 3;
          var pOx = pad + 3 * s3 + cascade * (li - 1);
          var pOy = y0 + (li - 1) * (slabH + gap);
          var fromX = pOx + (pcol - prow) * s3;
          var fromY = pOy + (pcol + prow + 1) * 0.5 * s3 + thick;
          d.strokeStyle = 'rgba(127,138,163,0.85)'; d.lineWidth = 4;
          d.setLineDash([12, 9]);
          d.beginPath(); d.moveTo(fromX, fromY); d.lineTo(ox, oy - 4); d.stroke();
          d.setLineDash([]);
          d.fillStyle = 'rgba(127,138,163,0.9)';
          d.beginPath(); d.moveTo(ox - 10, oy - 18); d.lineTo(ox + 10, oy - 18); d.lineTo(ox, oy + 2); d.closePath(); d.fill();
        }
        // 侧面厚度
        d.fillStyle = '#161b26';
        d.beginPath(); d.moveTo(P1[0], P1[1]); d.lineTo(P2[0], P2[1]); d.lineTo(P2[0], P2[1] + thick); d.lineTo(P1[0], P1[1] + thick); d.closePath(); d.fill();
        d.fillStyle = '#1e2432';
        d.beginPath(); d.moveTo(P3[0], P3[1]); d.lineTo(P2[0], P2[1]); d.lineTo(P2[0], P2[1] + thick); d.lineTo(P3[0], P3[1] + thick); d.closePath(); d.fill();
        // 顶面
        d.fillStyle = '#2b3346';
        d.beginPath(); d.moveTo(P0[0], P0[1]); d.lineTo(P1[0], P1[1]); d.lineTo(P2[0], P2[1]); d.lineTo(P3[0], P3[1]); d.closePath(); d.fill();
        // 顶面 3×3 网格
        d.save();
        d.transform(s3, 0.5 * s3, -s3, 0.5 * s3, ox, oy);
        var faces = (lv.node && lv.node.faces) ? lv.node.faces[lv.face] : null;
        for (var bi = 0; bi < 9; bi++) {
          var cc = bi % 3, rr = Math.floor(bi / 3);
          var isChosen = (bi === lv.block - 1);
          var sl = faces ? faces[bi] : null;
          d.fillStyle = isChosen ? '#1f4a36' : (sl && sl.type && sl.type !== 'empty' ? '#333d55' : '#28303f');
          d.fillRect(cc + 0.05, rr + 0.05, 0.9, 0.9);
          d.lineWidth = (isChosen ? 7 : 2.5) / s3;
          d.strokeStyle = isChosen ? (FC[lv.face] || '#7ee2a8') : '#3a4560';
          d.strokeRect(cc + 0.05, rr + 0.05, 0.9, 0.9);
          var bl = (sl && sl.label && sl.label.trim()) ? sl.label.trim().slice(0, 10) : '';
          if (bl) {
            d.fillStyle = isChosen ? '#ffffff' : '#9aa8c4';
            d.textAlign = 'center'; d.textBaseline = 'middle';
            // 自适应: 先缩字号, 仍超宽则截断 — 文字始终在格子内
            var fs2 = 0.30;
            d.font = 'bold ' + fs2 + 'px sans-serif';
            while (d.measureText(bl).width > 0.78 && fs2 > 0.13) { fs2 -= 0.01; d.font = 'bold ' + fs2 + 'px sans-serif'; }
            while (d.measureText(bl).width > 0.78 && bl.length > 1) { bl = bl.slice(0, -1); }
            d.fillText(bl, cc + 0.5, rr + 0.58);
          }
          if (isChosen) {
            d.fillStyle = (FC[lv.face] || '#7ee2a8');
            d.font = 'bold 0.24px sans-serif';
            d.fillText(lv.face + lv.block, cc + 0.5, rr + 0.22);
          }
        }
        d.restore();
        // 顶面外框
        d.strokeStyle = lv.current ? '#7ee2a8' : '#4a5570';
        d.lineWidth = lv.current ? 5 : 2.5;
        d.beginPath(); d.moveTo(P0[0], P0[1]); d.lineTo(P1[0], P1[1]); d.lineTo(P2[0], P2[1]); d.lineTo(P3[0], P3[1]); d.closePath(); d.stroke();
      });
      var url = out.toDataURL('image/png');
      var ts = new Date();
      function _p2(n){ return (n < 10 ? '0' : '') + n; }
      var name = '3d-tree-' + ts.getFullYear() + _p2(ts.getMonth() + 1) + _p2(ts.getDate())
               + '-' + _p2(ts.getHours()) + _p2(ts.getMinutes()) + _p2(ts.getSeconds()) + '.png';
      var a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      var _scaled = k < SS - 0.001 ? (' · 按上限缩放 ' + k.toFixed(2) + '×') : '';
      if (window.showToast) window.showToast('📸 已截图: ' + name + ' (' + out.width + '×' + out.height + 'px, ' + levels.length + '层' + _scaled + ')', false);
      console.log('[SHOT] ' + out.width + '×' + out.height + ' k=' + k.toFixed(3) + ' 逻辑 ' + W + '×' + H + ' 层=' + levels.length);
    }).catch(function (e) {
      if (window.showToast) window.showToast('截图失败: ' + e.message, true);
    });
  };  window.cube3dFaceView = function(face) {
    if (!cubeCamera || !face) return false;
    var pos = FACE_VIEW_POS[face];
    if (!pos) return false;
    cubeCamera.position.set(pos[0], pos[1], pos[2]);
    cubeCamera.lookAt(0, 0, 0);
    if (window._resizeCube) window._resizeCube();
    return true;
  };

  // 自动旋转到某一面向相机 (供递归导航切换面时跟随)。用 slerp 平滑过渡。
  // 🎥 安全 lookAt: 相机在极点(正上/正下方)时 up=(0,1,0) 与视线平行 → lookAt 退化,
  //    屏幕上方变成随机方向 → U/D 面文字颠倒。约定: 上看屏幕上=-Z (U面 FACE_UP), 下看=+Z (D面)。
  function _camLookAtSafe() {
    if (!cubeCamera) return;
    var p = cubeCamera.position, r = p.length() || 1;
    // ⚠ 阈值必须比拖拽俯仰限制更靠极点, 否则拖到一半会突然翻 up → 画面瞬间转 90° (用户报"跳变")
    if (p.y / r > 0.995) cubeCamera.up.set(0, 0, -1);        // φ<5.7°: 正上看 U → 屏幕上 = -Z
    else if (p.y / r < -0.995) cubeCamera.up.set(0, 0, 1);   // φ>174°: 正下看 D → 屏幕上 = +Z
    else cubeCamera.up.set(0, 1, 0);
    cubeCamera.lookAt(0, 0, 0);
  }

  window.cube3dFaceTo = function(face) {
    if (!cubeGroup || !cubeCamera || gyroActive) return false;
    if (_dragging) return false;                  // 🖱 拖拽中不给魔方加旋转目标 (否则边转边拖 = 跳)
    // 🎯 确定性对齐 (2026-10-11 修复): 旧实现 setFromUnitVectors 只对齐法线,
    //    绕法线的翻转角任意 → 进入子体时 U/D 面经常颠倒。
    //    新实现: 法线 localN → 相机方向, 且面上「上」FACE_UP → 屏幕上方 → 永远正立。
    var ln = faceNormal(face);
    var ly = new THREE.Vector3().fromArray(FACE_UP[face] || [0,1,0]);
    ly.sub(ln.clone().multiplyScalar(ly.dot(ln)));
    if (ly.lengthSq() < 1e-6) ly.set(0, 1, 0).sub(ln.clone().multiplyScalar(ln.y));
    ly.normalize();
    var lx = new THREE.Vector3().crossVectors(ly, ln).normalize();
    var Ml = new THREE.Matrix4().makeBasis(lx, ly, ln);              // 局部基
    var N = cubeCamera.position.clone().normalize();                // 面 → 相机方向
    var Y = new THREE.Vector3(0, 1, 0).applyQuaternion(cubeCamera.quaternion);   // 屏幕上方(世界)
    Y.sub(N.clone().multiplyScalar(Y.dot(N)));
    if (Y.lengthSq() < 1e-6) Y.set(0, 0, N.y > 0 ? -1 : 1).sub(N.clone().multiplyScalar(N.z * (N.y > 0 ? -1 : 1)));   // 极点相机: 按约定屏幕上=∓Z
    Y.normalize();
    var X = new THREE.Vector3().crossVectors(Y, N).normalize();
    var Mw = new THREE.Matrix4().makeBasis(X, Y, N);                 // 世界基
    var q = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().multiplyMatrices(Mw, Ml.clone().transpose())   // q = Mw · Ml⁻¹
    );
    cubeGroup.quaternion._target = q;
    try { if (window.cubeWake) window.cubeWake(); } catch (_e) {}
    return true;
  };

  // 🎯 光圈跟随: 光圈在哪个面, 魔方就自动转到哪个面 (面变化时才转)
  window.__autoFaceFollow = true;
  window.__lastAutoFace = null;
  window.setAutoFaceFollow = function (on) {
    window.__autoFaceFollow = !!on;
    if (on) window.__lastAutoFace = null;   // 重新开启时立即对齐
    if (window.showToast) window.showToast(on ? '🎯 光圈跟随面: 开' : '🎯 光圈跟随面: 关', false);
  };
  window.cube3dAutoFace = function (face, force) {
    try {
      if (!window.__autoFaceFollow || !face) return false;
      if (gyroActive) return false;                       // 陀螺仪模式不抢
      var panel = document.getElementById('cube-panel');
      if (panel && panel.classList.contains('hidden')) return false;
      // force=true: 忽略"已在该面"缓存, 强制重新对齐 (进入临时树/返回时用)
      if (!force && window.__lastAutoFace === face) return false;
      window.__lastAutoFace = face;
      if (window.cube3dLockView) window.cube3dLockView(false);  // 自动跟随 = 解除视角锁定
      return window.cube3dFaceTo(face);
    } catch (e) { return false; }
  };
  // 手动切视角 (R'R+1~6) / 复位 → 让下次导航事件强制重新对齐
  window.cube3dInvalidateAutoFace = function () { window.__lastAutoFace = null; };

  // 3D 魔方自适应容器尺寸 (含 3D 全屏放大)
  // 默认相机位置: 仅在没有显式锁定视角时覆盖 (视角切换后会锁定, 避免 resize 把视角改回)
  var _viewLockedResize = false;
  window.cube3dLockView = function(on) { var prev = _viewLockedResize; _viewLockedResize = !!on; return prev; };
  window.cube3dIsViewLocked = function() { return _viewLockedResize; };

  // 🎯 唯一的「默认视角」入口 —— 刷新后看到的样子就是它, 之后不再被 resize 改动
  //    (以前 cube3d 用 (-2.6,2.1,2.6)、init.js 用 (-2.45,1.88,2.45)、正视面用 (…,7.6,…),
  //     三套半径互相打架: 任何一次 resize 都会把相机拽回某个默认值 → 魔方大小跳变)
  var CUBE_VIEW_DEFAULT = {              // 非全屏 (面板并排)
    dir: [0, 4.2, 8.2],
    r: 9.21
  };
  var CUBE_VIEW_FULL = {                 // 3D 全屏 / 纯树
    dir: [-2.6, 2.1, 2.6],
    r: 4.35
  };
  window.cube3dApplyDefaultView = function(isFull) {
    if (!cubeCamera) return false;
    var v = isFull ? CUBE_VIEW_FULL : CUBE_VIEW_DEFAULT;
    try {
      cubeCamera.up.set(0, 1, 0);
      cubeCamera.position.set(v.dir[0], v.dir[1], v.dir[2]);
      cubeCamera.lookAt(0, 0, 0);
      cubeCamera.updateProjectionMatrix();
      _viewTween = null; _viewAuto = null;
      cubeDirty = true;
      return true;
    } catch (e) { return false; }
  };

  // 📏 表观大小归一: 切到「正视单面」时投影面积本来就比 3/4 视角小 → 看起来"变小了"。
  //    做法: 动画开始前记下当时的"投影占画面比例", 动画结束后把相机距离调到同一比例。
  //    (透视下投影尺寸不是简单 1/r, 所以用阻尼迭代, 6 次内收敛)
  var _needNormalizeSize = false;
  var _normTarget = 0.90;              // 目标占比: 默认 90%; 切视角/选面前会改成"刷新后的基准"
  var _refFrac = 0;                    // 「刷新后」的基准占比 (页面加载装框后定一次), 之后切视角/选面都归一到它
  function _setRefFracFromNow() {
    try {
      var f = _fillFrac();
      if (f > 0.05) _refFrac = Math.min(1, f);
    } catch (e) {}
  }
  function _fillFrac() {
    if (!cubeRenderer || !cubeGroup) return 0;
    var el = cubeRenderer.domElement;
    // ⚠️ 必须和 _cubeScreenBox 用同一坐标系: 那里用 getBoundingClientRect (视觉/布局像素),
    //    这里若用 clientWidth 会在 canvas 被 CSS 缩放时量出错误占比 (如 420 宽被当成 323)
    var rc = null;
    try { rc = el.getBoundingClientRect(); } catch (e) {}
    var w = (rc && rc.width) || el.clientWidth || 0, h = (rc && rc.height) || el.clientHeight || 0;
    if (!w || !h) return 0;
    var b = _cubeScreenBox();
    if (!b) return 0;
    return Math.max((b.right - b.left) / w, (b.bottom - b.top) / h);
  }
  function _normalizeCubeSize(target) {
    if (!cubeRenderer || !cubeCamera || !cubeGroup) return;
    if (_viewTween || _dragging) return;
    var tgt = (typeof target === 'number' && target > 0.05 && target <= 1.0) ? target : 0.90;
    for (var i = 0; i < 6; i++) {
      var f = _fillFrac();
      if (!(f > 0)) break;
      if (Math.abs(f - tgt) < 0.02) break;                 // 差 2 个百分点以内就算到
      var k = Math.pow(f / tgt, 0.8);                      // 阻尼: 透视下别一步过冲
      k = Math.max(0.6, Math.min(1.7, k));
      cubeCamera.position.multiplyScalar(k);
      cubeCamera.lookAt(0, 0, 0);
      cubeCamera.updateMatrixWorld(true);
      cubeCamera.matrixWorldInverse.copy(cubeCamera.matrixWorld).invert();
      cubeCamera.updateProjectionMatrix();
      cubeDirty = true;
    }
    if (location.search.indexOf('cubedbg=1') >= 0) {
      console.log('[CUBEDBG] normalize → r=' + cubeCamera.position.length().toFixed(2) +
        ' 占比=' + _fillFrac().toFixed(3) + ' (目标 ' + tgt.toFixed(3) + ')');
    }
  }
  window.cube3dNormalizeSize = _normalizeCubeSize;
  window.__cubeFillFrac = _fillFrac;   // 调试: 读当前投影占比
  window.__cubeGetRefFrac = function () { return _refFrac; };   // 调试: 读「刷新后」基准占比
  window.__cubeGetQual = function () {   // 调试: 读渲染质量参数
    try {
      var el = cubeRenderer && cubeRenderer.domElement;
      if (!el) return null;
      return { pr: cubeRenderer.getPixelRatio(), w: el.width, h: el.height,
               cssW: el.clientWidth, cssH: el.clientHeight, dpr: window.devicePixelRatio || 1 };
    } catch (e) { return null; }
  };
  window.__cubeGetBox = _cubeScreenBox;   // 调试: 读投影包围盒

  // 📐 装框: 面板很窄时魔方会宽出画布被裁掉 → 只按需把相机往外推, 让整块刚好装进画面
  //    (只在容器尺寸变化/首次时调用, 所以不会自己来回跳; 已经装得下就一点都不动)
  function _fitCubeToCanvas() {
    if (!cubeRenderer || !cubeCamera || !cubeGroup) return;
    if (_viewTween) return;          // 视角缓动中不要插手: 会和动画抢相机 (表现为"旋转变成跳一下")
    var el = cubeRenderer.domElement;
    var w = el.clientWidth || 0, h = el.clientHeight || 0;
    if (!w || !h) return;
    var moved = false;
    for (var i = 0; i < 4; i++) {                 // 内部迭代几次, 一次调用就收敛 (避免多轮 resize 才装好)
      var b = _cubeScreenBox();
      if (!b) break;
      var bw = b.right - b.left, bh = b.bottom - b.top;
      if (!(bw > 0) || !(bh > 0)) break;
      var f = Math.max(bw / w, bh / h);
      if (f <= 0.94) break;                       // 已经完整可见 → 停
      var k = f / 0.90;                           // 目标约占 90%
      if (!isFinite(k) || k <= 1.001) break;
      cubeCamera.position.multiplyScalar(k);
      cubeCamera.lookAt(0, 0, 0);
      cubeCamera.updateMatrixWorld(true);
      cubeCamera.updateProjectionMatrix();
      moved = true;
    }
    if (moved) {
      cubeDirty = true;
      if (location.search.indexOf('cubedbg=1') >= 0) {
        console.log('[CUBEDBG] fit → cam=' + cubeCamera.position.toArray().map(function (n) { return n.toFixed(2); }).join(',') +
          ' (canvas ' + w + 'x' + h + ')');
      }
    }
  }
  window.cube3dFitCanvas = _fitCubeToCanvas;

  // 📐 resize 只改画布尺寸 + 宽高比, **绝不重置相机** —— 这样魔方大小/角度保持刷新时的样子
  //    仅在「首次测量」或「全屏模式真的变了」时应用一次默认视角, 之后不再动
  var _lastViewMode = null;
  window._resizeCube = function() {
    if (!cubeRenderer || !cubeCamera) return;
    const container = document.getElementById('cube-container');
    if (!container) return;
    const w = container.clientWidth || 280;
    const h = container.clientHeight || 280;
    const realSize = container.clientWidth > 0 && container.clientHeight > 0;   // 50ms 首次调用时布局可能还没好 (回退 280)
    const full = document.body.classList.contains('cube-fullscreen');
    if (location.search.indexOf('cubedbg=1') >= 0) {
      console.log('[CUBEDBG] cube3d._resizeCube w=' + w + ' h=' + h + ' full=' + full +
        ' cam=' + cubeCamera.position.toArray().map(function(n){return n.toFixed(2);}).join(',') +
        ' scale=' + (cubeGroup ? cubeGroup.scale.x.toFixed(3) : '?'));
    }
    cubeRenderer.setSize(w, h);
    cubeCamera.aspect = w / h;      // 只更新宽高比, 不动位置
    if (_lastViewMode !== full) {   // 首次 or 全屏切换 → 用该模式的默认视角
      _lastViewMode = full;
      window.cube3dApplyDefaultView(full);
      _refFrac = 0;                 // 模式/布局变了 → 「刷新后的基准占比」重新取
    }
    cubeCamera.updateProjectionMatrix();
    _fitCubeToCanvas();             // 窄面板: 只往外推, 不往里拉
    // 📏 首次装框完成后, 把此刻的占比定为「刷新后的基准」; 之后每次切视角/选面都归一到它
    //    (只在容器真实有尺寸时取, 避免 50ms 那次用 280 回退尺寸量出错的基准)
    if (realSize && !(_refFrac > 0.05)) _setRefFracFromNow();
  };
  setTimeout(function(){ if (window._resizeCube) window._resizeCube(); }, 50);
  window.addEventListener('resize', function(){ if (window._resizeCube) window._resizeCube(); });

  // 🪟 浮窗模式: 把窗口透明边界收紧到 3D 魔方的实际剪影 (读 alpha 像素求包围盒 → 上报主进程 POST /ov-crop)
  //    画布容器固定为基准尺寸 (binder.html ov-mode CSS), 窗口只是裁切 → 渲染/视角/大小完全不变。
  if (document.documentElement.classList.contains('ov-mode')) {
    try {
      const _ovBuf = { a: null };
      let _ovLastKey = '';
      // 🌀 旋转/视角动画期间: 窗口固定成一个「安全方形」, 不跟着剪影每帧 resize / 平移 (那会造成抖动)。
      //    安全尺寸 = 用魔方顶点包围球半径 R + 当前相机距离/fov 算出的最大投影半幅 × 2 (±任意朝向都装得下)。
      //    busy 期间只增不减 (锁定): 相机若在动画中靠近(魔方变大)就补大到新的安全值, 但不缩小 → 不会来回抖。
      let _ovSafeLocked = 0;
      let _ovIdleSince = 0;
      let _ovRadius = 0, _ovRadiusTs = 0;
      function _ovBoundRadius() {
        const now = performance.now();
        if (_ovRadius > 0 && now - _ovRadiusTs < 3000) return _ovRadius;
        try {
          const v = new THREE.Vector3(); let R = 0;
          cubeGroup.updateMatrixWorld(true);
          cubeGroup.traverse(function (o) {
            if (!(o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.position)) return;
            const pos = o.geometry.attributes.position;
            for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); const l = v.length(); if (l > R) R = l; }
          });
          _ovRadius = R; _ovRadiusTs = now;
        } catch (e) {}
        return _ovRadius;
      }
      function _ovSafeSquare() {
        try {
          const R = _ovBoundRadius(); if (!(R > 0)) return 0;
          const d = cubeCamera.position.length(); if (d <= R * 1.02) return 0;
          const ndc = Math.tan(Math.asin(Math.min(0.98, R / d))) / Math.tan(cubeCamera.fov * Math.PI / 360);
          const px = ndc * cubeRenderer.domElement.getBoundingClientRect().height;
          return Math.min(1600, Math.ceil(px) + 4);
        } catch (e) { return 0; }
      }
      function _ovBusy() {
        try {
          if (cubeGroup && cubeGroup.quaternion && cubeGroup.quaternion._target &&
              cubeGroup.quaternion.angleTo(cubeGroup.quaternion._target) > 1e-4) return true;
          if (_viewTween || _viewAuto || _dragging) return true;
        } catch (e) {}
        return false;
      }
      function _ovCropTick() {
        try {
          if (!cubeRenderer || !cubeCamera || !cubeGroup) return;
          const gl = cubeRenderer.getContext();
          const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight;
          if (!bw || !bh) return;
          if (!_ovBuf.a || _ovBuf.a.length !== bw * bh * 4) _ovBuf.a = new Uint8Array(bw * bh * 4);
          cubeRenderer.render(cubeGroup.parent, cubeCamera);
          gl.readPixels(0, 0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, _ovBuf.a);
          let minx = bw, maxx = -1, miny = bh, maxy = -1;
          for (let y = 0; y < bh; y += 2) for (let x = 0; x < bw; x += 2) {
            if (_ovBuf.a[(y * bw + x) * 4 + 3] > 8) { if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
          }
          if (maxx < 0) return;
          const rc = cubeRenderer.domElement.getBoundingClientRect();
          const sx = rc.width / bw, sy = rc.height / bh;
          // 相对「视图中心」(画布中心) 的各向伸出量 → 窗口四边各自贴合剪影 (透视下剪影上下不对称, 不能对称裁)
          // ⚠ gl.readPixels 的 y=0 在底部: miny=最底, maxy=最顶
          const cx = bw / 2, cy = bh / 2;
          const leftExt = Math.max(0, cx - minx) * sx, rightExt = Math.max(0, maxx - cx) * sx;
          const upExt = Math.max(0, maxy - cy) * sy, downExt = Math.max(0, cy - miny) * sy;
          const pad = 2;
          let w = Math.ceil(leftExt + rightExt) + pad * 2, h = Math.ceil(upExt + downExt) + pad * 2;
          let dx = Math.round((rightExt - leftExt) / 2), dy = Math.round((downExt - upExt) / 2);
          // 🌀 旋转中 → 安全方形 (居中, 无平移) → 窗口不再抖; 转完 (idle) 再收紧到剪影
          if (_ovBusy()) {
            _ovIdleSince = 0;
            const safe = _ovSafeSquare();
            if (safe > _ovSafeLocked) _ovSafeLocked = safe;
            if (_ovSafeLocked) { w = _ovSafeLocked; h = _ovSafeLocked; dx = 0; dy = 0; }
          } else {
            _ovSafeLocked = 0;
            if (!_ovIdleSince) _ovIdleSince = Date.now();
            if (Date.now() - _ovIdleSince < 160) return;   // 等停稳 160ms 再收紧, 避免收尾时连跳两次
          }
          const key = w + 'x' + h + '@' + dx + ',' + dy;
          if (key === _ovLastKey) return;
          _ovLastKey = key;
          // 窗口中心被主进程挪到 (视图中心 + dx,dy) → 把画布容器反向平移 (-dx,-dy), 让「视图中心」保持在原位
          // (容器本来 flex 居中于窗口: 窗口中心 = 视图中心 + dx,dy → 平移后容器中心 = 视图中心 ✓)
          try {
            const cont = cubeRenderer.domElement.parentElement;
            if (cont) cont.style.transform = (dx || dy) ? ('translate(' + (-dx) + 'px,' + (-dy) + 'px)') : '';
          } catch (e) {}
          fetch('http://127.0.0.1:8767/ov-crop', { method: 'POST', body: JSON.stringify({ w: w, h: h, dx: dx, dy: dy }) })
            .then(function (r) { return r.json(); }).then(function (j) { if (j && j.skipped) _ovLastKey = ''; }).catch(function () {});
        } catch (e) {}
      }
      // 40ms 轮询 (一次扫描 ~1-2ms): 面切换的旋转是 0.3s 级的 slerp, 要足够快才跟得上「对角线剪影」的峰值,
      // 否则旋转途中窗口比魔方小 → 边缘会被裁掉 (不影响渲染, 但看起来是缺角)
      setInterval(_ovCropTick, 40);
      setTimeout(_ovCropTick, 800);
    } catch (e) {}
  }
}

function setCubeInfo(text) {
  if (window.__toastQuiet) return;   // 手势/导航广播处理期间静默, 不打印提示行
  const el = document.getElementById('cube-info');
  if (!el) return;
  el.textContent = text;
  // 提示行现在固定一行 + 省略号, 全文放 title 悬停可见
  el.title = text || '';
}
window.setCubeInfo = setCubeInfo;

// 右上角: 当前选中块的绑定快捷键


function updateSelShortcut(slot) {
  const el = document.getElementById('sel-shortcut');
  if (!el) return;
  if (!slot || ((!slot.action || slot.action === '') && (!slot.label || slot.label === ''))) {
    el.textContent = '—'; el.style.display = ''; el.title = '';
    return;
  }
  // 完整展开: 显示 label + action（有差异时都显示），多行不截断
  const lab = (slot.label && slot.label !== '') ? slot.label : '';
  const act = (slot.action && slot.action !== '' && slot.action !== lab) ? slot.action : '';
  let html = escapeHtml(lab);
  if (act) html += (lab ? ' · ' : '') + '<span style="color:#9fd0ff">' + escapeHtml(act) + '</span>';
  el.innerHTML = html || '—';
  el.title = '当前块: ' + ((lab + (act ? ('  ' + act) : '')) || '空');
  el.style.display = '';
}

// ── 记录最近一次 3D 导航选中的 (面,块,路径) — 供键盘/按钮触发文本绑定时定位 ──
let _lastNavSel = null;   // {face, block, path, crumb}
function trackLastNavSel(face, block, nav) {
  _lastNavSel = {
    face: face,
    block: block,
    path: nav && Array.isArray(nav.path) ? nav.path.map(function(s){ return {face:s.face, block:s.block}; }) : [],
    crumb: nav && nav.crumb ? nav.crumb : '',
    selectedSlot: nav && nav.selectedSlot ? { label: nav.selectedSlot.label || '', action: nav.selectedSlot.action || '' } : null
  };
}
window.__getLastNavSel = function() { return _lastNavSel; };
window.__setLastNavSel = function(v) { _lastNavSel = v; };

function showVocabSelectionOnCube() {
  if (!cubeRenderer) return;
  // Only clear old sprites, keep vocabSelectedSlots data intact
  conceptSprites.forEach(function(s) {
    if (s.parent) s.parent.remove(s);
    if (s.material) {
      if (s.material.map) s.material.map.dispose();
      s.material.dispose();
    }
  });
  conceptSprites = [];

  vocabSelectedSlots.forEach(function(sel, i) {
    var seq = sel.seq;
    var curBase = seq[1].replace("'", '');
    var gIdx = groupIdx(seq[0], seq[1]);
    if (gIdx < 0) return;
    var bmap = BLOCK_FACE_IDX_BY_GROUP[gIdx];
    var bfKey = seq[2] + ',' + seq[3];
    if (!(bfKey in bmap)) return;
    var sIdx = bmap[bfKey];
    var blockSlot = sIdx + 1;
    var pos = blockPosOnFace(curBase, blockSlot);
    var normal = faceNormal(curBase);

    // Canvas texture sized to square face
    var canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 512;
    var ctx = canvas.getContext('2d');
    var accentColor = (i === 0) ? '#ff8800' : '#00d4ff';
    if (sel.empty) {
      // Empty slot: dashed outline
      ctx.fillStyle = '#0d0d1a';
      ctx.fillRect(0, 0, 512, 512);
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 8;
      ctx.setLineDash([30, 20]);
      ctx.strokeRect(20, 20, 472, 472);
      ctx.setLineDash([]);
      ctx.fillStyle = accentColor;
      ctx.globalAlpha = 0.5;
      ctx.font = 'bold 80px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('▢', 256, 256);
      ctx.globalAlpha = 1.0;
    } else {
      ctx.fillStyle = '#0d0d1a';
      ctx.fillRect(0, 0, 512, 512);
      ctx.fillStyle = accentColor;
      ctx.font = 'bold 120px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sel.concept, 256, 200);
      ctx.fillStyle = '#999999';
      ctx.font = '30px sans-serif';
      ctx.fillText(sel.philosopher || '', 256, 400);
    }

    // 选择顺序角标 ①②
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 72px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(i === 0 ? '①' : '②', 24, 16);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    var texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    var mat = new THREE.MeshBasicMaterial({
      map: texture, side: THREE.DoubleSide, depthTest: false,
      transparent: false, depthWrite: false
    });
    var plane = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.82), mat);
    plane.position.copy(pos.clone().addScaledVector(normal, 0.04));
    plane.lookAt(pos.clone().add(normal));
    cubeGroup.add(plane);
    conceptSprites.push(plane);
  });
}

function clearVocabSelection() {
  conceptSprites.forEach(function(s) {
    if (s.parent) s.parent.remove(s);
    if (s.material) {
      if (s.material.map) s.material.map.dispose();
      s.material.dispose();
    }
  });
  conceptSprites = [];
  vocabSelectedSlots = [];
}

function updateVocabInfo() {
  if (vocabSelectedSlots.length === 0) {
    setCubeInfo(currentMode === 'vocab' ? '📖 策略模式' : '');
    return;
  }
  var parts = vocabSelectedSlots.map(function(sel) {
    return sel.concept + ' (' + (sel.philosopher || '?') + ')';
  });
  setCubeInfo('📖 词汇模式: ' + parts.join(' + '));
}

// Show ALL bound vocab concepts on the cube faces
function refreshVocabFaceSprites() {
  if (!vocabFaceGroup) return;
  // Clear previous sprites
  while (vocabFaceGroup.children.length > 0) {
    var child = vocabFaceGroup.children[0];
    vocabFaceGroup.remove(child);
    if (child.material) {
      if (child.material.map) child.material.map.dispose();
      child.material.dispose();
    }
  }

  // Only show in vocab mode
  if (currentMode !== 'vocab') return;

  // Iterate all vocab bindings
  vocabBindings.forEach(function(b, globalIdx) {
    var entry = GLOBAL_ORDER[globalIdx];
    if (!entry) return;
    var seq = getSequenceFromIndex(globalIdx);
    // The "current" face (m1) is the target face for display
    var curBase = seq[1].replace("'", '');
    var blockSlot = entry.s + 1; // 1-indexed
    var pos = blockPosOnFace(curBase, blockSlot);

    // Canvas texture sized to match the square face
    var canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    var ctx = canvas.getContext('2d');
    var isImage = b.philosopher === 'image';
    // Dark opaque background
    ctx.fillStyle = '#0d0d1a';
    ctx.fillRect(0, 0, 512, 512);
    if (isImage) {
      // Load and draw image
      var img = new Image();
      img.crossOrigin = 'anonymous';
      var imgSrc = 'image/' + b.concept;
      var texture = new THREE.CanvasTexture(canvas);
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      var material = new THREE.MeshBasicMaterial({
        map: texture, side: THREE.DoubleSide, depthTest: false,
        transparent: false, depthWrite: false
      });
      var plane = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.82), material);
      var normal = faceNormal(curBase);
      plane.position.copy(pos.clone().addScaledVector(normal, 0.03));
      plane.lookAt(pos.clone().add(normal));
      vocabFaceGroup.add(plane);
      // Load image async, update texture when ready
      img.onload = function() {
        ctx.drawImage(img, 0, 0, 512, 512);
        texture.needsUpdate = true;
      };
      img.src = imgSrc;
      // Draw placeholder
      ctx.fillStyle = '#333355';
      ctx.fillRect(0, 0, 512, 512);
      ctx.fillStyle = '#888888';
      ctx.font = 'bold 40px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🖼 ' + (b.label || b.concept), 256, 256);
      texture.needsUpdate = true;
      return;
    }
    // Concept name — large, fill the square
    var text = b.concept;
    ctx.fillStyle = '#ff8800';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Auto-fit font size to fill most of the square
    var fontSize = 120;
    ctx.font = 'bold ' + fontSize + 'px sans-serif';
    while (fontSize > 30 && ctx.measureText(text).width > 440) {
      fontSize -= 8;
      ctx.font = 'bold ' + fontSize + 'px sans-serif';
    }
    ctx.fillText(text, 256, 220);
    // Philosopher name at bottom
    if (b.philosopher) {
      ctx.fillStyle = '#999999';
      ctx.font = '28px sans-serif';
      ctx.fillText(b.philosopher, 256, 400);
    }

    var texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    var material = new THREE.MeshBasicMaterial({
      map: texture, side: THREE.DoubleSide, depthTest: false,
      transparent: false, depthWrite: false
    });
    var plane = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.82), material);
    // Position exactly on the square, slightly outward
    var normal = faceNormal(curBase);
    plane.position.copy(pos.clone().addScaledVector(normal, 0.03));
    // Orient to face outward
    plane.lookAt(pos.clone().add(normal));
    vocabFaceGroup.add(plane);
  });
}

function connectCubeWS() {
  // 🛡 防重连叠加: 已有连接 (CONNECTING=0 / OPEN=1) 就不再新建 —
  //   原来 onclose 的 3s 定时器 + 看门狗 cube3dReconnectWS 可能同时触发, 各建一条 WS,
  //   旧的那条没有关闭 → 服务端 WS 客户端越堆越多 (刚重启就 17 个), 同一事件被处理多次。
  try {
    if (cubeWs && cubeWs.readyState !== 2 && cubeWs.readyState !== 3) return;
  } catch (e) {}
  cubeWs = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');   // 跟随访问地址 — 手机/远程可同步
  cubeWs.onopen = () => {
    setCubeInfo('');
    // 🔎 连接身份识别: 上报 UA (区分 DSH 侧栏 iframe / 外部浏览器 / 手机)
    try { cubeWs.send(JSON.stringify({ type: 'hello', ua: navigator.userAgent })); } catch (_e) {}
    // 服务重启(代码改动自动重启)后: 需要刷新一次拿到最新前端 (防旧JS缓存)
    // 🩺 但"盲目 reload"很危险: 服务刚起来/还没起来时刷新会白屏卡死 →
    //    交给 selfheal 看门狗: 先 ping /status 确认通, 再安全刷新 (带 20s 去抖)
    try {
      if (sessionStorage.getItem('__wsDropped') === '1') {
        sessionStorage.removeItem('__wsDropped');
        if (window.__selfhealReload) window.__selfhealNeedReload = true;   // 由看门狗确认后刷
        else location.reload();
      }
    } catch(_e){}
  };
  cubeWs.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      // 手势/导航广播处理期间静默: 不打印任何提示 (含其后短时间内的异步回调)
      window.__toastQuiet = true;
      try { clearTimeout(window.__toastQuietT); } catch (_e) {}
      window.__toastQuietT = setTimeout(function () { window.__toastQuiet = false; }, 500);
      // 块动作为 @path → 执行时广播该块路径，此处让网页可见(并易复制交 Agent)
      if (msg.type === 'agent' && msg.kind === 'path' && msg.text) {
        if (window.setCubeInfo) window.setCubeInfo('🪧 路径: ' + msg.text);
        if (window.showToast) window.showToast('路径: ' + msg.text, false);
        // 存到全局最后路径，方便抄给命令 Agent
        try { window.__lastCubePath = msg.text; } catch (e) {}
        try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(msg.text); } catch (e) {}
        return;
      }
      // ↩️ 撤回手势 → 立即重绘 3D 高亮 (避免相机/选中块还停在被撤回的状态)
      if (msg.type === 'nav' && msg.ev === 'undo') {
        try {
          if (msg.nav && msg.nav.face && msg.nav.selected && window.cube3dNavSelect) {
            window.cube3dNavSelect(msg.nav.face, msg.nav.selected);
          }
          if (msg.nav && window.__nav2dOnNavSet) window.__nav2dOnNavSet(msg.nav);
        } catch (e) {}
      }
      // 💡 手势进度指示灯 (gan-ble 随每个原子动作上报 4 动缓冲长度)
      if (msg.type === 'gesture-buf') {
        if (window.setGestureLights) window.setGestureLights(msg.buf, msg.seq, msg.cancel);
        return;
      }
      // 服务端命令 (如 !toggle-3d 脚本 → /toggle3d → 广播)
      if (msg.type === 'command' && msg.command === 'toggle3d') {
        if (window.toggleCubeFullscreen) window.toggleCubeFullscreen();
        return;
      }
      // 递归 CUBE 导航流模式切换 (server /nav-stream 广播 → 浏览器 Web Bluetooth 同步)
      if (msg.type === 'nav-stream') {
        if (typeof setBleNavStream === 'function') setBleNavStream(msg.navStreamMode);
        if (window.updateNavStreamIndicator) window.updateNavStreamIndicator(msg.navStreamMode);
        return;
      }
      // 服务端树被修改 (API挂载/刷新) → 自动重拉树并重绘
      if (msg.type === 'cube-tree-refresh') {
        if (window.nav2dRefresh) window.nav2dRefresh();
        if (window.nav2dRefresh3D) setTimeout(function(){ window.nav2dRefresh3D(); }, 150);
        return;
      }
      // 递归 CUBE 导航事件 (选面/选块/下钻/执行) → 3D 高亮 + 状态栏 + 2D 面板
      if (msg.type === 'nav') {
          window.__lastNavEv = msg.ev;
          // 💡 手势指示灯: 跟随【服务端导航事件】计数 (权威 ✓), 不再用 Python 缓冲长度 ✗
          //    part1=1 · face=2 · 选面后第一动(块)=3 · block=4 · 其它动作=清零
          try {
            var _ev = msg.ev, _lc = null;
            if (_ev === 'part1') _lc = (window.__glLastEv === 'face') ? 3 : 1;
            else if (_ev === 'face') _lc = 2;
            else if (_ev === 'block') _lc = 4;
            else if (_ev === 'special') _lc = 2;
            else if (_ev === 'special-part1') _lc = 3;
            else if (/^(execute|descend|back|root|invalid|cancel|jump-layer|undo-clear|view|bindtext|bind|repeat-last|exportblk|export-vocab|vocabtable|filetable-toggle|mark-package|screenshot|explode-toggle|linkmark|swapmark|swapnow|clear|mode|mode-jump|work|philosophy)$/.test(String(_ev))) _lc = 0;
            if (_lc !== null && window.setGestureLights) window.setGestureLights(_lc);
            window.__glLastEv = _ev;
          } catch (_e) {}
          // 🏁 层级变化 → 顶部方向跑马灯 (深度增加=下钻 左→右 · 减少=返回上层 右→左)
          try {
            var _d = (msg.nav && typeof msg.nav.depth === 'number') ? msg.nav.depth : null;
            if (_d !== null) {
              if (window.__navLastDepth == null) window.__navLastDepth = _d;
              else if (_d > window.__navLastDepth) window.__cubeNavMarquee('down');
              else if (_d < window.__navLastDepth) window.__cubeNavMarquee('up');
              window.__navLastDepth = _d;
            }
          } catch (e) {}
        // RR' 6 导出当前块为新3D树: 下载 root (可直接回导)
        if (msg.ev === 'exportblk') {
          if (window.showToast) window.showToast(msg.saved ? '💾 已保存: ' + msg.saved : '已导出: ' + (msg.label || ''), false);
        }
        // 临时树流: tree-enter=换本地树; tree-pop=弹回上层临时树; tree-exit=全部退出
        if (msg.ev === 'tree-enter' && msg.tree && window.__nav2dSetLocalTree) {
          window.__nav2dSetLocalTree(msg.tree);
          window.__bindNavTree = msg.tree;   // 绑定树引用 (实时添加时取当前分类名)
          if (window.__slot3dBindNav && window.nav2dHandleEvent) { window.nav2dHandleEvent(msg); if (window.cubeWake) window.cubeWake(); }   // 3D 渲染绑定树
          if (msg.kind === 'bind' || msg.kind === 'slot') {
            if (window.setTreeMode) window.setTreeMode(msg.kind === 'slot' ? 'slot' : 'bind');
          }
          if (msg.kind === 'slot') {
            window.__slot3dActive = true;
          }
          // 📁 树缓冲区 (不同树文件=不同 buffer): 与主树完全同一套样式/交互, 只是内容不同
          if (msg.kind === 'buffer' || msg.kind === 'main') {
            window.__vocabTreeActive = false; window.__fileTreeActive = false;
            window.__tempTreeCount = msg.kind === 'buffer' ? (msg.depth || 1) : 0;
            window.__treeTargetPathArr = null; window.__treeTarget = null;
            if (window.nav2dInvalidate3DNode) window.nav2dInvalidate3DNode();
            if (window.nav2dSet3D) window.nav2dSet3D(true);
            if (window.setTreeMode) window.setTreeMode('tree');
            if (window.cubeWake) window.cubeWake();
          }
          if (msg.kind === 'file' || msg.kind === 'vocab') window.__tempTreeCount = msg.depth || (window.__tempTreeCount + 1);
          if (msg.kind === 'work') { window.__tempTreeCount = msg.depth || (window.__tempTreeCount + 1); if (window.setTreeMode) window.setTreeMode('work'); }
          if (msg.nav && msg.nav.face && window.cube3dAutoFace) window.cube3dAutoFace(msg.nav.face, true);   // 🎯 进入临时树: 强制对齐光圈所在面
          if (msg.kind === 'file') {
            window.__fileTreeActive = true;
            if (window.nav2dInvalidate3DNode) window.nav2dInvalidate3DNode();
            if (window.nav2dSet3D) window.nav2dSet3D(true);
            if (window.nav2dRefresh3D) window.nav2dRefresh3D();
            if (window.cubeWake) window.cubeWake();
            if (window.setTreeMode) window.setTreeMode('file');
          }
          if (msg.kind === 'vocab') {
            window.__vocabTreeActive = true;
            if (window.nav2dInvalidate3DNode) window.nav2dInvalidate3DNode();
            if (window.nav2dSet3D) window.nav2dSet3D(true);
            if (window.nav2dRefresh3D) window.nav2dRefresh3D();
            if (window.cubeWake) window.cubeWake();
            if (window.setTreeMode) window.setTreeMode('vocab');
          }
        }
        if (msg.ev === 'newtree-updated') {
          // 🌳 新3D树内容变化 (建子体/绑定/载入) → 刷新本地树, 保持挂载态
          window.__vocabTreeActive = true;
          if (msg.tree && window.__nav2dSetLocalTree) window.__nav2dSetLocalTree(msg.tree);
          if (window.setTreeMode) window.setTreeMode('vocab');
          setTimeout(function () {
            if (window.nav2dRefresh3D) window.nav2dRefresh3D();
            if (msg.nav && window.applyNavRing) window.applyNavRing(msg.nav, true);
          }, 380);
          if (msg.toast && window.showToast) window.showToast(msg.toast, false);
        }
        if (msg.ev === 'tree-pop') { window.__tempTreeCount = Math.max(0, window.__tempTreeCount - 1); }
        if (msg.ev === 'tree-pop' && window.__slot3dActive && window.__lastSlotTree && window.__nav2dSetLocalTree) {
          window.__nav2dSetLocalTree(window.__lastSlotTree);   // 绑定完成/取消 → 回到槽位树
        }
        if (msg.ev === 'tree-exit') {
          if (window.cube3dNavTrailClear) window.cube3dNavTrailClear();
          window.__bindNavActive = false;
          window.__fileTreeActive = false; window.__vocabTreeActive = false;
          window.__tempTreeCount = 0; window.__treeTarget = null;
          if (window.setTreeMode) window.setTreeMode('tree');
          if (typeof updateModeIndicator === 'function') updateModeIndicator();
          if (window.__slot3dActive) { window.__slot3dActive = false; if (window.showToast) window.showToast('已退出槽位模式', false); }
          if (window.nav2dRefresh) window.nav2dRefresh();
        }
        if (msg.ev === 'dsh-ask-input') {
          if (!window.openInputModal) return;
          window.__bindtextDialogOpen = true;
          if (window.vtHeartStart) window.vtHeartStart();   // 🧊 续命: 弹窗开着别被 60s 超时解冻
          window.openInputModal({
            title: '🤖 询问会话: ' + (msg.label || msg.sid || '') + '  【手势: LLLL/UU\'U\'U\'确定 · L\'L\'L\'L\'取消】',
            fields: [{ key: 'q', label: '你的问题 (基于该会话上下文回答)', value: '' }],
            onCancel: function () { window.__bindtextDialogOpen = false; window.vtHeartStop&&window.vtHeartStop();try{fetch('/nav-restore',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})}catch(_e){} },
            onOk: function (v) {
              window.__bindtextDialogOpen = false;
              window.vtHeartStop&&window.vtHeartStop();try{fetch('/nav-restore',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})}catch(_e){}
              var q = (v.q || '').trim();
              if (!q) { if (window.showToast) window.showToast('问题不能为空', true); return; }
              if (window.showToast) window.showToast('🤖 思考中…');
              fetch(_dgUrl(msg.action, msg.dialogId), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: q }) })
                .then(function (r) { return r.json(); })
                .then(function (d) {
                  if (d.error) { if (window.showToast) window.showToast('× ' + d.error, true); return; }
                  if (window.showToast) window.showToast('🤖 ' + String(d.answer || '').replace(/\s+/g, ' ').slice(0, 80), false);
                }).catch(function () { if (window.showToast) window.showToast('请求失败', true); });
            }
          });
        }
        if (msg.ev === 'browser-tabs') {
          if (window.showToast) window.showToast('🌐 标签子体已同步: ' + (msg.tabs || 0) + ' 个标签', false);
        }
        if (msg.ev === 'api-mount-done') {
          if (window.showToast) window.showToast('🔌 ' + (msg.kind || '') + ' 已挂载: ' + (msg.status || ''), false);
        }
        // 🎛 弹窗动作 URL: 带上对话令牌, 服务端据此去重 (多页面同时确认只执行一次)
        var _dgUrl = function (action, dgid) {
          if (!dgid) return action;
          return action + (action.indexOf('?') >= 0 ? '&' : '?') + 'dg=' + encodeURIComponent(dgid);
        };
        if (msg.ev === 'api-input') {
          if (!window.openInputModal) return;
          window.__bindtextDialogOpen = true;
          if (window.vtHeartStart) window.vtHeartStart();   // 🧊 续命
          var _isTermNew = /\/api\/terminal\/(new)$/.test(msg.action) || /\/api\/terminal\/s\/[^/]+\/w-new$/.test(msg.action);
          window.openInputModal({
            title: '⚡ ' + (msg.label || msg.action || '命令') + (msg.pkgHint ? '  ' + msg.pkgHint : '') + '  【手势: LLLL/UU\'U\'U\'确定 · L\'L\'L\'L\'取消】',
            fields: [{
              key: 'q',
              label: msg.fieldLabel || (/eval/.test(msg.action) ? 'Elisp 表达式' : '要发送的内容/按键'),
              value: msg.prefill || '',
              placeholder: msg.placeholder || (_isTermNew ? '留空 = 自动命名' : '')
            }],
            onCancel: function () { window.__bindtextDialogOpen = false; window.vtHeartStop&&window.vtHeartStop();try{fetch('/nav-restore',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})}catch(_e){} },
            onOk: function (v) {
              window.__bindtextDialogOpen = false;
              window.vtHeartStop&&window.vtHeartStop();try{fetch('/nav-restore',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})}catch(_e){}
              var q = (v.q || '').trim();
              if (!q && !msg.allowEmpty) { if (window.showToast) window.showToast('内容不能为空', true); return; }
              if (q && _isTermNew && window.showToast) window.showToast('➕ 创建: ' + q);
              if (window.showToast) window.showToast('⚡ 执行中…');
              fetch(_dgUrl(msg.action, msg.dialogId), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: q }) })
                .then(function (r) { return r.json(); })
                .then(function (d) {
                  if (d.error) { if (window.showToast) window.showToast('× ' + d.error, true); return; }
                  var out = d.result || d.sent || JSON.stringify(d).slice(0, 80);
                  if (window.showToast) window.showToast('⚡ ' + String(out).replace(/\s+/g, ' ').slice(0, 80), false);
                }).catch(function () { if (window.showToast) window.showToast('请求失败', true); });
            }
          });
        }
        if (msg.ev === 'dsh-answer') {
          var _ans = String(msg.answer || '');
          if (window.__readerPush) window.__readerPush(msg.title || 'dsh', _ans);
          if (window.showInfoBanner) window.showInfoBanner(msg.title || '信息', _ans || '(空)');
          else {
            var _a = _ans.replace(/\s+/g, ' ').slice(0, 80);
            if (window.showToast) window.showToast('🤖 ' + (msg.title || '') + ' → ' + _a + (_ans.length > 80 ? '… 📄点此分页读' : ''), false, function () { if (window.__readerOpen) window.__readerOpen(); });
          }
        }
        if (msg.ev === 'pkg-mark') {
          window.setPkgBadge(msg.on, msg);
          if (msg.on) {
            if (window.showToast) window.showToast('📌 信息包已标记 · ' + (msg.path || '') + ' [' + (msg.label || '') + '] · ' + (msg.count || 0) + ' 块 → 到 dsh 会话方块执行「📦 信息包」', false);
          } else {
            if (window.showToast) window.showToast('📌 已取消信息包标记 · ' + (msg.path || ''), false);
          }
          window.__pkgMark = msg.on ? { path: msg.path, label: msg.label, count: msg.count } : null;
        }
        if (msg.ev === 'pkg-sent') {
          var _kbs = Math.max(1, Math.round((msg.size || 0) / 1024));
          if (msg.preview) {
            window.__lastPkgMd = msg.markdown || '';
            if (window.showToast) window.showToast('📦 信息包预览 · ' + (msg.count || 0) + ' 块 (' + _kbs + 'KB, 未发送) · ' + (msg.path || ''), false);
          } else {
            if (window.showToast) window.showToast('📦 信息包已发送 · ' + (msg.count || 0) + ' 块 (' + _kbs + 'KB) → ' + (msg.target || 'Agent'), false);
          }
          window.__lastPkg = { path: msg.path, label: msg.label, count: msg.count, saved: msg.saved, session: msg.session, preview: !!msg.preview, ts: Date.now() };
        }
        if (msg.ev === 'pkg-answer') {
          if (window.__readerPush) window.__readerPush(msg.title || 'Agent', String(msg.answer || ''));
          if (window.showInfoBanner) window.showInfoBanner(msg.title || 'Agent', String(msg.answer || ''));
          else {
            var _pa = String(msg.answer || '').replace(/\s+/g, ' ').slice(0, 100);
            if (window.showToast) window.showToast('🤖 ' + (msg.title || 'Agent') + ': ' + _pa + (String(msg.answer || '').length > 100 ? '… 📄点此分页读' : ''), false, function () { if (window.__readerOpen) window.__readerOpen(); });
          }
        }
        // 🎹 动作和弦执行 (navStream 下 4 步手势 → 按键宏/文本/脚本)
        if (msg.ev === 'chord-exec') {
          if (window.showToast) window.showToast('🎹 和弦 ' + (msg.label || msg.action || ''), false);
        }
        // 📄 阅读器: __pager__ 方块执行 → 直接打开分页阅读器
        if (msg.ev === 'pager-open') {
          if (window.__readerOpen) window.__readerOpen();
        }
        // 🤖 pi agent 回答 → 全文进阅读器 (与 dsh/信息包同机制) + 点 toast 分页读
        if (msg.ev === 'pi-answer') {
          if (window.__readerPush) window.__readerPush('🤖 pi: ' + String(msg.prompt || '会话'), String(msg.answer || ''));
          if (window.showInfoBanner) window.showInfoBanner('🤖 pi: ' + String(msg.prompt || '会话'), String(msg.answer || ''));
          else {
            var _pa = String(msg.answer || '').replace(/\s+/g, ' ').slice(0, 90);
            var _tail = msg.replay ? '' : (' · ' + (msg.lines || 0) + ' 块 · ' + Math.round((msg.ms || 0) / 1000) + 's');
            if (window.showToast) window.showToast('🤖 pi: ' + _pa + _tail + '  📄点此分页读', false, function () { if (window.__readerOpen) window.__readerOpen(); });
          }
        }
        if (msg.ev === 'pkg-error') {
          if (window.showToast) window.showToast('📦 信息包失败: ' + (msg.error || '未知错误'), true);
        }
        if (msg.ev === 'dsh-sync-done') {
          if (window.showToast) window.showToast('📁 dsh 已挂载: ' + (msg.folders || 0) + ' 文件夹 / ' + (msg.sessions || 0) + ' 会话', false);
        }
        if (msg.ev === 'bind-done') {
          // 绑定树绑定完成: 服务端已恢复原导航 → 立即换回原树并刷新
          window.__bindNavActive = false;
          if (typeof updateModeIndicator === 'function') updateModeIndicator();
          if (window.showToast) window.showToast('✓ 已绑定: ' + (msg.label || msg.action || ''), false);
          if (msg.tree && window.__nav2dSetLocalTree) window.__nav2dSetLocalTree(msg.tree);
          if (window.nav2dRefresh) window.nav2dRefresh();
        }
        if (msg.ev === 'bind-exit') {
          window.__bindNavActive = false;
          window.slot3dRestoreAfterBind();   // 取消绑定导航: 恢复槽位视图
          if (typeof updateModeIndicator === 'function') updateModeIndicator();
          if (window.nav2dRefresh) window.nav2dRefresh();
        }
        // L'L+DD' = 3D树 ↔ 3D槽位模式切换 (服务端槽位树导航器驱动)
        // L'L+DD' = 文件表视图开关 (已保存的方块JSON列表)
        if (msg.ev === 'filetable-toggle') {
          // 服务端权威: on=true 挂载文件树, on=false 退出
          if (msg.files) window.__ftFiles = msg.files;
          if (msg.on === false) {
            window.__fileTreeActive = false;
            window.__tempTreeCount = 0; window.__treeTarget = null; window.__treeTargetPathArr = null;
            if (window.setTreeMode) window.setTreeMode('tree');
          } else {
            // 🎯 目标方块由服务端权威下发 (嵌套时继承父层)
            if (Array.isArray(msg.targetPath) && msg.targetPath.length) window.__treeTargetPathArr = msg.targetPath;
            if (window.setTreeMode) window.setTreeMode('file');
            window.fileTreeEnter(msg.files || window.__ftFiles);
          }
        }
        if (msg.ev === 'image-bind') {
          if (window.showToast) window.showToast('🖼 已绑定图片: ' + (msg.label || msg.id || ''), false);
          window.loadBlockImage(msg.id, function () { if (window.nav2dRefresh3D) window.nav2dRefresh3D(); });
          if (window.nav2dRefresh) window.nav2dRefresh();
          return;
        }
        if (msg.ev === 'image-saved') {
          if (window.showToast) window.showToast('🖼 已存图: ' + (msg.name || msg.id || ''), false);
          if (window.loadImageList) window.loadImageList();
          if (window.loadCaps) window.loadCaps();
          if (window.nav2dRefresh3D) window.nav2dRefresh3D();
          return;
        }
        if (msg.ev === 'image-show') {
          if (window.showToast) window.showToast('🖼 ' + (msg.label || msg.id || ''), false);
          window.loadBlockImage(msg.id, function () { if (window.nav2dRefresh3D) window.nav2dRefresh3D(); });
          return;
        }
        if (msg.ev === 'sound-play') {
          // 🔊 服务端广播: 播放音效 (DJ pad / API 触发)
          if (window.playSound) window.playSound(msg.id, msg.rate || 1);
          return;
        }
        if (msg.ev === 'sound-bind') {
          window.__treeTargetPathArr = null; window.__treeTarget = null;
          if (window.showToast) window.showToast('🔊 已绑定音效: ' + (msg.label || msg.id || ''), false);
          window.playSound && window.playSound(msg.id, 1);
          if (window.nav2dRefresh) window.nav2dRefresh();
          return;
        }
        if (msg.ev === 'sound-saved') {
          if (window.showToast) window.showToast('🔊 已存音效: ' + (msg.name || msg.id || ''), false);
          if (window.loadSoundList) window.loadSoundList();
          if (window.loadCaps) window.loadCaps();
          return;
        }
        if (msg.ev === 'linkmark') {
          if (window.setCubeInfo) setCubeInfo('🔗 已标记目标: ' + (msg.path || ''));
          if (window.showToast) window.showToast('🔗 已标记目标 ' + (msg.path || '') + "  — 到源方块按 R'R+9 建链接 (再按一次=取消)", false);
        }
        if (msg.ev === 'link-set') {
          if (window.applyNavRing && msg.nav) window.applyNavRing(msg.nav, false);
          if (window.showToast) window.showToast('🔗 链接已建立: ' + (msg.at || '') + ' → ' + (msg.link || ''), false);
          if (window.nav2dRefresh) window.nav2dRefresh();
        }
        if (msg.ev === 'repeat-jump') {
          if (window.applyNavRing) window.applyNavRing(msg.nav, true);
          if (window.nav2dRefresh3D) setTimeout(function(){ window.nav2dRefresh3D(); }, 120);
        }
        if (msg.ev === 'link-jump') {
          if (window.showToast) window.showToast('🔗 跳转 → ' + (msg.link || ''), false);
          if (window.nav2dRefresh) window.nav2dRefresh();
        }
        if (msg.ev === 'link-error') {
          if (window.showToast) window.showToast('× ' + (msg.error || '链接错误'), true);
        }
        if (msg.ev === 'mksub-done') {
          if (window.applyNavRing && msg.nav) window.applyNavRing(msg.nav, true);
          if (window.showToast) window.showToast('🧩 已创建子体并进入', false);
          if (window.nav2dRefresh) window.nav2dRefresh();
        }
        if (msg.ev === 'open-file-tree') {
          // 🔗 词汇树里点了"📁 文件表" → 嵌套打开文件树 (目标由服务端继承下发)
          if (Array.isArray(msg.targetPath) && msg.targetPath.length) window.__treeTargetPathArr = msg.targetPath;
          fetch('/file-table').then(function (r) { return r.json(); }).then(function (d) {
            if (!d || !d.ok) { if (window.showToast) window.showToast((d && d.error) || '文件表为空', true); return; }
            window.fileTreeEnter(d.files || []);
          }).catch(function () { if (window.showToast) window.showToast('文件表加载失败', true); });
          return;
        }
        if (msg.ev === 'open-vocab-tree') {
          // 🔗 文件树里点了"📋 词汇表" → 嵌套打开词汇树 (目标继承)
          if (Array.isArray(msg.targetPath) && msg.targetPath.length) window.__treeTargetPathArr = msg.targetPath;
          fetch('/vocab-table').then(function (r) { return r.json(); }).then(function (d) {
            if (!d || !d.ok) { if (window.showToast) window.showToast((d && d.error) || '词汇表未找到', true); return; }
            window.vocabTreeEnter(d, window.__treeTarget);
          }).catch(function () { if (window.showToast) window.showToast('词汇表加载失败', true); });
          return;
        }
        if (msg.ev === 'mode-jumped') {
          if (window.showToast) window.showToast('⤴ ' + (msg.name || ('#' + msg.n)), false);
          // 🎯 模式圆点/临时树状态同步 (从新树跳到别的模式时不能还显示"新3D树")
          var _tt = msg.treeTag || 'main';
          window.__vocabTreeActive = (_tt === 'vocab');
          window.__fileTreeActive = false;
          if (_tt !== 'vocab') { window.__tempTreeCount = 0; window.__treeTarget = null; window.__treeTargetPathArr = null; }
          if (window.setTreeMode) window.setTreeMode(_tt === 'vocab' ? 'vocab' : 'tree');
          if (window.nav2dInvalidate3DNode) window.nav2dInvalidate3DNode();
          // 🎯 关键: 切回主树时必须【重取本地树】— 否则客户端仍用新树/文件树的旧副本渲染
          if (_tt !== 'vocab') {
            if (window.nav2dRefresh) window.nav2dRefresh();          // 重新 fetch /cube-tree (主树)
            setTimeout(function () { if (window.nav2dRefresh3D) window.nav2dRefresh3D(); }, 260);
          } else {
            if (window.nav2dRefresh3D) window.nav2dRefresh3D();
          }
          if (window.applyNavRing && msg.nav) window.applyNavRing(msg.nav, true);
          if (msg.nav && window.setTreeDepth && msg.nav.depth) window.setTreeDepth(msg.nav.depth);
        }
        if (msg.ev === 'reader-op') {
          if (msg.op && window.__readerGesture) window.__readerGesture(msg.op);
        }
        if (msg.ev === 'pi-skip') {
          // ⏭ #pi: 块已有子体 → 本次跳过 (不再重复调用 agent)
          if (window.showToast) window.showToast('⏭ 已有 ' + (msg.subs || 0) + ' 个子体, 跳过重复查询 (' + (msg.path || '') + ')', false);
          return;
        }
        if (msg.ev === 'pi-start') {
          if (window.showToast) window.showToast('🤖 pi 运行中… (回答将写入输出方块)', false);
        }
        if (msg.ev === 'pi-done') {
          if (window.showToast) window.showToast('🤖 pi 完成: ' + (msg.lines || 0) + ' 块 → ' + (msg.at || '') + ' | ' + (msg.first || ''), false);
          if (window.nav2dRefresh) window.nav2dRefresh();
        }
        if (msg.ev === 'rule-toast') {
          if (window.showToast) window.showToast('📜 ' + (msg.msg || ''), false);
        }
        if (msg.ev === 'var-show') {
          if (msg.error) { if (window.showToast) window.showToast('🔢 ' + msg.error, true); }
          else if (window.showToast) window.showToast('🔢 ' + (msg.label || msg.key) + ' = ' + (msg.value || '(空)'), false);
        }
        if (msg.ev === 'preset-mounted') {
          if (window.showToast) window.showToast('🧩 ' + (msg.kind || '') + ' 预置已生成 (下钻进入, 内容实时)', false);
        }
        if (msg.ev === 'file-mounted') {
          if (window.showToast) window.showToast('🌳 文件已挂载到新3D树 (可编辑): ' + String((msg.file || '')).split('/').pop(), false);
        }
        if (msg.ev === 'file-load') {
          if (window.applyNavRing && msg.nav) window.applyNavRing(msg.nav, true);
          window.__treeTargetPathArr = null; window.__treeTarget = null;
          window.__tempTreeCount = 0; window.__treeTarget = null;
          if (window.setTreeMode) window.setTreeMode('tree');
          window.__fileTreeActive = false;
          if (window.showToast) window.showToast('📂 已加载: ' + String(msg.label || msg.file || '').slice(0, 24), false);
          if (window.nav2dRefresh) window.nav2dRefresh();
          setTimeout(function () { if (window.nav2dRefresh3D) window.nav2dRefresh3D(); }, 250);
        }
        if (msg.ev === 'file-del') {
          window.__treeTargetPathArr = null; window.__treeTarget = null;
          window.__tempTreeCount = 0; window.__treeTarget = null;
          if (window.showToast) window.showToast('🗑 已删除: ' + String((msg.file || '').split('/').pop()).slice(0, 24), false);
          window.__ftFiles = msg.files || [];
          window.fileTreeEnter(window.__ftFiles);   // 重建文件树 (服务端去重 → 原地刷新)
        }
        if (msg.ev === 'add-act-prompt') {
          // 🎤 附加行为: 用现有输入弹窗把脚本/API 写到目标方块
          var _t = window.__treeTarget;
          if (!_t || !window.openBlockTextBind) { if (window.showToast) window.showToast('无目标方块', true); return; }
          window.openBlockTextBind(_t.face, _t.block, { path: _t.path || [] });
          return;
        }
        if (msg.ev === 'file-error') {
          window.__fileTreeActive = false;
          if (window.showToast) window.showToast('× ' + (msg.error || '操作失败'), true);
          if (window.nav2dRefresh) window.nav2dRefresh();
        }
        if (msg.ev === 'work-enter') {
          if (window.setTreeMode) window.setTreeMode('work');
          if (window.cube3dAutoFace && msg.nav) window.cube3dAutoFace(msg.nav.face, true);
          if (window.showToast) window.showToast('🧩 工作区 (' + (msg.count || 0) + ' 块) · 再按 R\'R+7 退出 · 编辑自动保存', false);
        }
        if (msg.ev === 'work-exit') {
          window.__tempTreeCount = 0;
          if (window.setTreeMode) window.setTreeMode('tree');
          if (window.applyNavRing && msg.nav) window.applyNavRing(msg.nav, true);
          if (window.showToast) window.showToast('🧩 已退出工作区 (已保存)', false);
        }
        if (msg.ev === 'file-exit') {
          if (window.applyNavRing && msg.nav) window.applyNavRing(msg.nav, true);
          if (window.cube3dNavTrailClear) window.cube3dNavTrailClear();
          window.__treeTargetPathArr = null; window.__treeTarget = null;
          window.__tempTreeCount = 0; window.__treeTarget = null;
          if (window.setTreeMode) window.setTreeMode('tree');
          window.__fileTreeActive = false;
          if (window.nav2dRefresh) window.nav2dRefresh();
          if (window.showToast) window.showToast('✖ 已退出文件树', false);
        }
        if (msg.ev === 'slot-bind') {
          try {
            if (typeof msg.slotPath === 'string' && msg.slotPath) {
              // 子体槽位: 路径寻址写绑定 (服务端持久化 slot-groups.json)
              fetch('/slot-groups/bind', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path: msg.slotPath, action: msg.action || '', label: msg.label || msg.action || '' }) }).catch(function(){});
            } else if (typeof msg.globalIdx === 'number' && typeof addBinding === 'function') {
              addBinding(msg.globalIdx, msg.action, msg.label);
              if (window.saveConfigToServer) window.saveConfigToServer(true);
            }
            if (window.showToast) window.showToast('✓ 已绑定到槽位: ' + (msg.label || msg.action || ''), false);
            if (msg.attached && msg.subKey && window.__slot3dSub) window.__slot3dSub.key = msg.subKey;   // 选取子体: 更新当前子体容器
            window.__bindNavActive = false;
            window.slot3dRestoreAfterBind();   // 恢复槽位 3D 视图/面板
            if (typeof updateModeIndicator === 'function') updateModeIndicator();
          } catch(_e){}
        }
        // 清除/下钻/回等事件后主动拉一次最新树
        if ((msg.ev === 'cleared' || msg.ev === 'swapped' || msg.ev === 'swapmark' || msg.ev === 'descend' || msg.ev === 'back' || msg.ev === 'root') && window.nav2dRefresh) {
          window.nav2dRefresh();
        }
        // 绑定模式下: 手势应驱动绑定菜单(选分类/动作), 而不是 3D 旋转/导航。
        // 把每个原子动作(msg.move)缓冲成 4 步手势 → handleBindModeGesture, 并跳过 3D 效果。
        if ((window.isBindActive && window.isBindActive()) && typeof msg.move === 'string') {
          _bindChordBuf.push(msg.move);
          // 4 手势一组: 若超时未凑满整组则舍弃
          if (_bindChordTimer) { clearTimeout(_bindChordTimer); _bindChordTimer = null; }
          _bindChordTimer = setTimeout(function(){
            if (_bindChordBuf.length > 0 && _bindChordBuf.length < 4) {
              _bindChordBuf = [];
            }
          }, 1000);
          if (_bindChordBuf.length >= 4) {
            if (_bindChordTimer) { clearTimeout(_bindChordTimer); _bindChordTimer = null; }
            var _bc = _bindChordBuf.slice(); _bindChordBuf = [];
            if (window.handleBindModeGesture) window.handleBindModeGesture(_bc);
          }
          return;   // 绑定模式已消费, 不再执行 3D/导航效果
        }
        // R'R + 数字 1-6 → 切 3D 固定视角 (直接在此处理, 不依赖 nav2d 版本)
        if (msg.ev === 'view' && typeof msg.view === 'number' && msg.view >= 0 && msg.view <= 5 && typeof window.switch3DView === 'function') {
          window.switch3DView(msg.view);
        }
        // ⏺ 录制抓帧循环 (抽成函数: 抢占录制权成功后才启动)
        //    每帧: 强制 render (WebGL 默认不保留绘制缓冲 ✗) → 缩 480 宽离屏 canvas → JPEG → POST
        //    抽帧节奏 = 1000/fps; 推送不排队 (fetch 异步, 丢帧也不阻塞画面 ✓)
        // ⏺ 魔方 GIF 录制 (服务端 DD'+3/4 触发): 客户端渲染抓帧 → 推送 JPEG 到服务端
        if (msg.ev === 'cube-record') {
          try {
            if (msg.on) {
              if (window.__cubeRecTimer) clearInterval(window.__cubeRecTimer);
              window.__cubeRecOwns = false;
              // 🎫 抢录制权: 多标签同时收到广播 → 只有抢到的页面抓帧 (否则帧数 ×N ✗)
              fetch('/api/cube-record/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tok: msg.tok || '' }) })
                .then(function (r) { return r.json(); })
                .then(function (res) {
                  console.log('[REC] claim → ' + JSON.stringify(res));
                  if (!res || !res.ok) { console.log('[REC] 本页未获得录制权, 不抓帧'); return; }
                  window.__cubeRecOwns = true;   // 本页是录制者 → 抓帧 + 完成后弹下载 ✓
                  try { window.__cubeRecStartCapture(msg.fps || 48, msg.w || 960); console.log('[REC] 抓帧已启动'); }
                  catch (e2) { console.log('[REC] 启动抓帧异常: ' + e2.message); }
                })
                .catch(function () {});
              return;
            }
            // ⏹ 停止抓帧
            if (window.__cubeRecTimer) { clearInterval(window.__cubeRecTimer); window.__cubeRecTimer = null; }
            setCubeInfo('⏹ 录制结束 · ' + (window.__cubeRecCount || 0) + ' 帧已提交');
          } catch (e) { console.log('[REC] × ' + e.message); }
        }
        // ⏺ 录制完成 → 按浏览器下载方式保存 MP4 (走 /api/file/download 的 attachment ✓)
        if (msg.ev === 'cube-record-saved') {
          if (!window.__cubeRecOwns) { console.log('[REC] 非录制标签, 跳过下载'); return; }
          window.__cubeRecOwns = false;
          try {
            var _a = document.createElement('a');
            _a.href = msg.url;
            _a.download = msg.name || '';
            _a.style.display = 'none';
            document.body.appendChild(_a);
            _a.click();
            setTimeout(function () { try { document.body.removeChild(_a); } catch (e) {} }, 1200);
            setCubeInfo('⏺ 已下载: ' + (msg.name || '') + ' (' + (msg.frames || 0) + ' 帧)');
            console.log('[REC] ⬇ 浏览器下载 ' + (msg.name || ''));
          } catch (e) { console.log('[REC] 下载触发失败 ' + e.message); }
        }
        // ↻ RR'+7 → 重复执行上一个历史方块 (原「绑定模式」已移除, 此格改用途)
        if (msg.ev === 'repeat-last') {
          var _rl = msg.ok ? ('↻ 重复: ' + (msg.label || msg.action || '')) : '↻ 还没有执行过方块';
          if (window.showToast) window.showToast(_rl, !msg.ok);
          setCubeInfo(msg.ok ? ('↻ ' + (msg.label || '') + (msg.path ? '  @ ' + msg.path : '')) : '↻ 无历史方块');
        }
        if (msg.ev === 'bind') {
          setCubeInfo('(RR\'+7 已改为「重复上一个方块」)');
        }
        // 3D槽位模式: 选面/选格; 子体层级时渲染子体容器
        if (window.__slot3dActive && msg.ev === 'face' && msg.nav && msg.nav.face) {
          if (msg.sub && window.slot3dShowSub) window.slot3dShowSub(msg.sub);
          else if (window.slot3dShow) window.slot3dShow(msg.nav.face);
        }
        if (window.__slot3dActive && msg.ev === 'block' && msg.nav && msg.nav.face && typeof msg.nav.selected === 'number') {
          window.__slot3dLastSel = { face: msg.nav.face, block: msg.nav.selected };
          window.__slot3dSel = { face: msg.nav.face, block: msg.nav.selected };
          if (window.cube3dNavSelect) window.cube3dNavSelect(msg.nav.face, msg.nav.selected);
          if (msg.sub && window.slot3dShowSub) window.slot3dShowSub(msg.sub);
          else if (window.slot3dShow) window.slot3dShow(msg.nav.face);   // 重绘: 选中格金框亮底
        }
        // 下钻进入子体
        if (window.__slot3dActive && msg.ev === 'descend' && msg.sub && window.slot3dShowSub) {
          window.slot3dShowSub(msg.sub);
        }
        // 3D槽位模式: RR'1 执行反馈 (成功不再弹绿色 toast; 只剩未绑定的警告)
        if (window.__slot3dActive && msg.ev === 'execute' && msg.slot3d && window.showToast) {
          if (!(msg.executed && msg.action)) window.showToast('\u8be5\u69fd\u4f4d\u672a\u7ed1\u5b9a', true);
        }
        // RR' 8 (文本/语音绑定) → 弹输入框, 直接把内容绑定到当前选中的3D块
        // 4动手势组广播 (词汇表冻结期): 直接映射到 (组,槽) 绑定词汇
        // 爆炸图模式下 RR'+D'D' 已禁用
        if (msg.ev === 'bindtext-disabled') {
          if (window.showToast) window.showToast('🧨 爆炸图模式中 · 再按两次L\'L+D\'D可恢复添加', true);
          return;
        }
        if (msg.ev === 'vt-seq') {
          if (window.__bindtextDialogOpen) {
            var _ov = document.getElementById('modal-input');
            if (!_ov || !_ov.classList.contains('active')) {
              // 弹窗已消失但标志卡住 → 立即自愈: 清标志 + 通知服务端解冻
              window.__bindtextDialogOpen = false;
              try { fetch('/nav-restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (_e) {}
              if (window.showToast) window.showToast('⚠️ 弹窗状态已自愈', false);
              return;
            }
          }
          if (window.__bindtextDialogOpen && window.bindtextDialogGesture) { window.bindtextDialogGesture(msg.seq); return; }
          if (window.vocabTableSeqEvent) window.vocabTableSeqEvent(msg.seq);
          return;
        }
        // 🧨 L'L+D'D (数字7) → 爆炸图模式切换 (再按一次退出)
        if (msg.ev === 'explode-toggle') {
          // 服务端权威: 页面对齐到广播的 on 状态
          var _on = msg.on === true;
          try { fetch('/explode-active', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: _on }) }); } catch (_e) {}
          if (!_on) {
            // 退出: 同步立即拆除 (无 fetch 依赖, 任何情况下都能退)
            if (window.cube3dExplodeExit) window.cube3dExplodeExit();
            setCubeInfo('🧊 3D 树模式');
            if (window.nav2dRefresh) window.nav2dRefresh();
            return;
          }
          if (window.__explodeActive) return;   // 已在爆炸图
          fetch('/cube-tree').then(function (r) { return r.json(); }).then(function (td) {
            try {
              if (!window.__explodeActive && window.cube3dExplodeToggle) window.cube3dExplodeToggle(td && td.tree, td && td.nav);
              setCubeInfo('🧨 爆炸图模式 (L\'L+D\'D 退出)');
            } catch (e) {
              console.error('[EXPLODE] 构建×', e);
              if (window.showToast) window.showToast('爆炸图× ' + e.message, true);
              try { if (window.cube3dExplodeExit) window.cube3dExplodeExit(); } catch (_e2) {}
            }
          }).catch(function (e) { console.error('[EXPLODE] fetch×', e); });
          return;
        }
        // ⤴ UU'+数字 → 已切回第 N 层
        if (msg.ev === 'jump-layer') {
          setCubeInfo('↴ 已切回第 ' + ((msg.level || 0) + 1) + ' 层');
          if (window.nav2dRefresh) window.nav2dRefresh();
          try { if (window.cube3dForceRender) window.cube3dForceRender(); } catch (_e) {}
        }
        // 爆炸图激活时: 导航变化 → 自动重建堆叠 (防抖)
        if (window.__explodeActive && (msg.ev === 'descend' || msg.ev === 'back' || msg.ev === 'root' || msg.ev === 'jump-layer')) {
          window.cube3dExplodeRefresh();
        }
        // 📸 L'L+D'D' → 截图 3D 树: 认领制 — 只有服务端批准的第一个页面执行, 其余忽略
        if (msg.ev === 'screenshot-ping' && msg.shotId) {
          if (document.visibilityState !== 'visible') return;
          fetch('/screenshot-claim', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shotId: msg.shotId }) })
            .then(function (r) { return r.json(); })
            .then(function (d) {
              if (d && d.win) {
                setCubeInfo('📸 截图 3D 树...');
                if (window.cube3dScreenshot) window.cube3dScreenshot();
              }
            }).catch(function () {});
        }
        // 词汇表选择状态: 3D树冻结 — 任何导航事件不再驱动3D
        if (window.__vocabTableActive && (msg.ev === 'face' || msg.ev === 'block')) {
          return;
        }
        if (msg.ev === 'bindtext-disabled') {
          if (window.showToast) window.showToast('🧨 爆炸图模式下已禁用添加词汇', true);
          return;
        }
        if (msg.ev === 'bindtext') {
          // 爆炸图模式下禁用添加词汇 (页面本地状态在对齐机制下始终准确)
          if (window.__explodeActive) {
            if (window.showToast) window.showToast('🧨 爆炸图模式中 · 再按两次L\'L+D\'D可恢复添加', true);
            return;
          }
          setCubeInfo('🎤 绑定文本到 @ ' + (msg.face||'') + ':' + (msg.block||''));
          _bindChordBuf = [];
          if (_bindChordTimer) { clearTimeout(_bindChordTimer); _bindChordTimer = null; }
          if (msg.bindNav) {
            // 绑定树导航中: RR'8 = 实时添加 (根层→添加分类; 分类内→添加动作)
            var _atRoot = !(msg.nav && msg.nav.path && msg.nav.path.length >= 1);
            var _cat = '实时';
            try {
              var _p0 = msg.nav && msg.nav.path && msg.nav.path[0];
              if (_p0 && window.__bindNavTree) {
                var _cc = window.__bindNavTree.faces[_p0.face][_p0.block - 1];
                if (_cc && _cc.label) _cat = _cc.label;
              }
            } catch(_e){}
            if (!window.openInputModal) { if (window.showToast) window.showToast('输入框不可用', true); return; }
            if (_atRoot) {
              // 根层: 添加分类
              window.openInputModal({
                title: '⚡ 实时添加分类 (动作库)',
                fields: [ { key: 'name', label: '分类名称 (如 剪辑 / 写作)', value: '' } ],
                onOk: function(v) {
                  var nm = (v.name || '').trim();
                  if (!nm) { if (window.showToast) window.showToast('名称不能为空', true); return; }
                  fetch('/library-add-category', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: nm }) })
                    .then(function(r){ return r.json(); })
                    .then(function(res) {
                      if (!res.ok) { if (window.showToast) window.showToast(res.error || '添加失败', true); return; }
                      if (window.showToast) window.showToast(res.existed ? '分类已存在: ' + nm : '✓ 已添加分类: ' + nm, false);
                      try {
                        if (res.tree && window.__nav2dSetLocalTree) window.__nav2dSetLocalTree(res.tree, true);
                        if (window.cubeWake) window.cubeWake();
                      } catch(_e){}
                    })
                    .catch(function(e){ if (window.showToast) window.showToast('失败: ' + e.message, true); });
                }
              });
              return;
            }
            window.openInputModal({
              title: '⚡ 实时添加动作 [' + _cat + '] → ' + (window.__slotBindTargetDesc || '目标'),
              fields: [
                { key: 'action', label: '快捷键 (如 ctrl+shift+t / Super+1)', value: '' },
                { key: 'label', label: '名称 (如 新建标签页)', value: '' }
              ],
              onOk: function(v) {
                var act = (v.action || '').trim();
                if (!act) { if (window.showToast) window.showToast('快捷键不能为空', true); return; }
                var lab = (v.label || '').trim() || act;
                fetch('/library-add-action', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ category: _cat, action: act, label: lab }) })
                  .then(function(r){ return r.json(); })
                  .then(function(res) {
                    if (!res.ok) { if (window.showToast) window.showToast(res.error || '添加失败', true); return; }
                    // 同步页面内存动作库 (刷新/重进绑定后仍可见)
                    try {
                      if (typeof customCategories !== 'undefined') {
                        var _c2 = customCategories.find(function(c){ return c.name === res.category; });
                        if (!_c2) { _c2 = { name: res.category, items: [] }; customCategories.unshift(_c2); }
                        if (!_c2.items.some(function(x){ return x.action === act; })) _c2.items.push({ action: act, label: lab });
                      }
                    } catch(_e){}
                    if (window.showToast) window.showToast('✓ 已加入动作库[' + res.category + ']: ' + lab + ' · RR\'1 选取绑定', false);
                    // 立即重渲染: 新动作格在 3D 上可见 (保持当前位置)
                    try {
                      if (window.nav2dInvalidate3DNode) window.nav2dInvalidate3DNode();   // 失效旧节点缓存
                      if (res.tree && window.__nav2dSetLocalTree) window.__nav2dSetLocalTree(res.tree, true);   // 保留当前位置
                      if (res.nav && window.nav2dHandleEvent) window.nav2dHandleEvent({ type: 'nav', ev: 'bindtext-refresh', nav: res.nav });
                      // 视角转向新动作所在面 + 高亮环 (用户立刻看到刚添加的格子)
                      if (res.insertedFace && window.cube3dFaceTo) {
                        window.cube3dFaceTo(res.insertedFace);
                        if (window.cube3dNavSelect) window.cube3dNavSelect(res.insertedFace, res.insertedBlock || 1);
                      }
                      if (window.cubeWake) window.cubeWake();
                    } catch(_e){}
                  })
                  .catch(function(e){ if (window.showToast) window.showToast('失败: ' + e.message, true); });
              }
            });
            return;
          }
          if (window.openBlockTextBind) window.openBlockTextBind(msg.face, msg.block, msg.nav);
        }
        // 🗂 RR'DD (vocabtable) → 词汇表集成到 3D 树: 挂载临时"词汇树", 正常导航选词, RR'1 绑定
        if (msg.ev === 'vocabtable') {
          _bindChordBuf = [];
          if (_bindChordTimer) { clearTimeout(_bindChordTimer); _bindChordTimer = null; }
          fetch('/vocab-table').then(function (r) { return r.json(); }).then(function (d) {
            if (!d || !d.ok) { if (window.showToast) window.showToast((d && d.error) || '词汇表未找到', true); return; }
            var _nav = msg.nav || {};
            var _sel = window.__getLastNavSel ? window.__getLastNavSel() : null;
            var _target = {
              face: msg.face || (_nav.face) || (_sel && _sel.face) || 'F',
              block: msg.block || (_nav.selected) || (_sel && _sel.block) || 1,
              path: Array.isArray(_nav.path) ? _nav.path.map(function (s) { return { face: s.face, block: s.block }; }) : ((_sel && _sel.path) || []),
              crumb: _nav.crumb || ''
            };
            if (Array.isArray(msg.targetPath) && msg.targetPath.length) window.__treeTargetPathArr = msg.targetPath;
            window.vocabTreeEnter(d, _target);
          }).catch(function (e) { if (window.showToast) window.showToast('词汇表加载失败: ' + e.message, true); });
        }
        if (msg.ev === 'vocab-bind') {
          if (window.applyNavRing && msg.nav) window.applyNavRing(msg.nav, true);
          window.__treeTargetPathArr = null; window.__treeTarget = null;
          window.__tempTreeCount = 0; window.__treeTarget = null;
          window.__vocabTreeActive = false;
          var _tp2 = (msg.target && msg.target.length) ? msg.target[msg.target.length - 1] : null;
          if (window.showToast) window.showToast('✓ 已绑定「' + String(msg.word || '').slice(0, 16) + '」→ ' + (_tp2 ? (_tp2.face + ':' + _tp2.block) : ''), false);
          if (window.nav2dRefresh) window.nav2dRefresh();
          setTimeout(function () { if (window.nav2dRefresh3D) window.nav2dRefresh3D(); }, 200);
        }
        if (msg.ev === 'vocab-exit') {
          if (window.applyNavRing && msg.nav) window.applyNavRing(msg.nav, true);
          if (window.cube3dNavTrailClear) window.cube3dNavTrailClear();
          window.__treeTargetPathArr = null; window.__treeTarget = null;
          window.__tempTreeCount = 0; window.__treeTarget = null;
          if (window.setTreeMode) window.setTreeMode('tree');
          window.__vocabTreeActive = false;
          if (window.nav2dRefresh) window.nav2dRefresh();
          if (window.showToast) window.showToast('✖ 已退出词汇树', false);
        }
        // RR' 2 自动创建子体: 已创建 (不再弹提示)
        if (window.nav2dHandleEvent) window.nav2dHandleEvent(msg);
        // 🎯 历史轨迹: 数据仍按(树|层)记忆, 但不再在魔方上画蓝点 (用户要求去掉)
        if (msg.ev === 'trail-clear' && window.cube3dNavTrailClear) window.cube3dNavTrailClear();
        // 🎯 光圈跟随: 光圈的 face 变化 → 魔方自动转到该面
        //    视角切换(R'R+1~6)例外: 保持所选视角不被立即吸成"单面视图";
        //    记住当前面, 光圈换到别的面时才恢复跟随
        if (msg.ev === 'view' || msg.ev === 'toggle-panel') {
          if (msg.nav && msg.nav.face) window.__lastAutoFace = msg.nav.face;
        } else if (msg.nav && msg.nav.face && window.cube3dAutoFace) {
          window.cube3dAutoFace(msg.nav.face, msg.ev === 'tree-enter' || msg.ev === 'vocab-exit' || msg.ev === 'file-exit' || msg.ev === 'set-restore');
        }
        // 🏷 层数标记
        if (msg.nav && msg.nav.depth && window.setTreeDepth) window.setTreeDepth(msg.nav.depth);
        if (msg.ev === 'face' && msg.nav && msg.nav.face) {
          var _nsb2 = document.getElementById('nav-stream-badge');
          var _navStreaming = _nsb2 && _nsb2.style.display !== 'none';
          // 🎯 3D 视图下选面 (UU/DD/FF/BB/U'U'/D'D') → 直接切到该面的 2D 正视视角 + 停转 (用户要求)
          if (cubePanelVisible && window.__cubeViewSettle) window.__cubeViewSettle(msg.nav.face, true);
          if (!_navStreaming && !window.__slot3dActive && typeof showGestureHighlight === 'function') showGestureHighlight(msg.nav.face, msg.nav.face);   // 导航流/槽位模式: 不画手势高亮盘 (遮挡格子)
          updateSelShortcut(msg.nav.selectedSlot);
          trackLastNavSel(msg.nav.face, msg.nav.selected || 1, msg.nav);
        } else if (msg.ev === 'block' && msg.nav) {
          if (window.__cubeViewSettle) window.__cubeViewSettle(msg.nav.face);   // 🛑 选中到具体方块 → 停转 + 正对该面 2D 视角 (UUUU 这类)
          updateSelShortcut(msg.nav.selectedSlot);
          trackLastNavSel(msg.nav.face, msg.nav.selected || 1, msg.nav);
        } else if (msg.ev === 'execute') {
          updateSelShortcut(null);
        } else if (msg.ev === 'descend') {
          updateSelShortcut(null);
        } else if (msg.ev === 'root' || msg.ev === 'back') {
          updateSelShortcut(null);
        }
        return;
      }
      // 配置被其它端/流程更新 (如绑定模式实时添加动作) → 同步页面内存的动作库
      if (msg.type === 'config-reload' && msg.config) {
        try {
          if (Array.isArray(msg.config.customCategories) && typeof customCategories !== 'undefined') {
            customCategories = msg.config.customCategories;
            if (typeof renderActionLibrary === 'function') renderActionLibrary();
          }
        } catch(_e){}
      }
      if (msg.type === 'gesture') {
        // 窗口模式: 转动选择/激活窗口
        if (winModeActiveGetter && winModeActiveGetter() && msg.sequence && msg.sequence.length === 4 && typeof onWinGesture === 'function') {
          onWinGesture(msg.sequence);
          return;
        }
        // 系统命令优先 (仅已知系统命令; 非此列表的 !xxx 不拦截, 如 !hello 脚本/占位)
        if (msg.action && typeof msg.action === 'string' && SYS_COMMANDS.includes(msg.action)) {
          handleSystemCommand(msg.action);
          return;
        }
        // gan-ble.py 路径: server 广播的手势 → 3D魔方高亮
        if (msg.src && msg.cur) {
          showGestureHighlight(msg.src, msg.cur, msg.blockSlot);
        }
        // 槽位模式: 手势只展开对应槽位, 不执行动作 + 锁定为绑定目标
        if (currentMode === 'slot') {
          if (msg.sequence && msg.sequence.length === 4) {
            var _si = getIndexFromSequence(msg.sequence);
            if (_si >= 0) {
              // 选中槽位 → 记为绑定目标 (供绑定模式免选槽位)
              bindTargetSlotPinned = _si;
              bindTargetSeqPinned = msg.sequence;
              revealGestureSlot(_si);
            }
          }
          return;
        }
        // 录入模式: 手势选择目标槽位
        if (recordMode) {
          if (msg.sequence && msg.sequence.length === 4) {
            recordTargetSlot = getIndexFromSequence(msg.sequence);
            var rslot = document.getElementById('record-slot');
            if (rslot) rslot.textContent = '目标槽位: ' + msg.sequence.join('');
            showToast('已选槽位: ' + msg.sequence.join(''), false);
          }
          return;
        }
        // 策略模式: 手势选择概念 (不执行动作)
        if (currentMode === 'vocab') {
          if (msg.sequence && msg.sequence.length === 4) handleVocabModeGesture(msg.sequence);
          return;
        }
        // 交互模式: 手势选择交互词
        if (currentMode === 'interact') {
          if (msg.sequence && msg.sequence.length === 4) handleInteractModeGesture(msg.sequence);
          return;
        }
        // 动作模式: server 已执行按键, 这里仅高亮
      }
    } catch {}
  };
  cubeWs.onclose = () => {
    try { sessionStorage.setItem('__wsDropped', '1'); } catch(_e){}
    cubeWs = null; setTimeout(connectCubeWS, 3000);
  };
  // ⏱ 连接超时: WebSocket 有时会永远停在 CONNECTING(0) (半开/服务端僵住) →
  //    上面的防重连判断 (readyState 0/1 都算在用) 会让它永不重连 → 页面看着像卡死。
  //    5s 没连上就强制丢弃这条重来。
  (function () {
    var ws = cubeWs;
    setTimeout(function () {
      try {
        if (cubeWs === ws && ws && ws.readyState === 0) {
          console.warn('[WS] 连接超时 (CONNECTING 5s) → 强制重连');
          try { ws.onclose = null; ws.onerror = null; } catch (e) {}
          try { ws.close(); } catch (e) {}
          cubeWs = null;
          setTimeout(connectCubeWS, 1000);
        }
      } catch (e) {}
    }, 5000);
  })();
  // 🩺 给看门狗用: 暴露 WS 状态 (0=CONNECTING 1=OPEN 2=CLOSING 3=CLOSED, -1=未创建)
  window.__cubeWsState = function () { try { return cubeWs ? cubeWs.readyState : -1; } catch (e) { return -1; } };
  // 🩺 给看门狗用: 立即重建 WS (浏览器后台节流可能让上面的 3s 定时器很慢)
  window.cube3dReconnectWS = function () {
    try {
      if (cubeWs && cubeWs.readyState <= 1) return false;   // 还活着
      if (cubeWs) { try { cubeWs.onclose = null; cubeWs.close(); } catch (e) {} }
      connectCubeWS();
      return true;
    } catch (e) { return false; }
  };
}

// ── 3D树绑定: 不弹窗, 把魔方临时换成"分类→动作"目录树 ──
window.bindViaTree = function(face, block, navOrPath, targetSlot) {
  var p = (navOrPath && navOrPath.path) ? navOrPath.path : (Array.isArray(navOrPath) ? navOrPath : []);
  var targetPath = (p || []).map(function(sg){ return { face: sg.face, block: sg.block }; });
  targetPath.push({ face: face, block: block });
  var cats = (typeof getBindCategories === 'function') ? getBindCategories() : [];
  var F = ['U','D','F','B','R','L'];
  function container(label) {
    var o = { meta: { label: label || '', kind: 'root' }, faces: {} };
    F.forEach(function(f) { var a = []; for (var i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); o.faces[f] = a; });
    return o;
  }
  function pack(c, arr) {
    var fi = 0;
    arr.forEach(function(n) {
      while (true) {
        if (fi > 5) return;
        var A = c.faces[F[fi]], ix = -1;
        for (var i = 0; i < 9; i++) { var s2 = A[i]; if (s2.type === 'empty' && !s2.label) { ix = i; break; } }
        if (ix >= 0) { A[ix] = n; break; }
        fi++;
      }
    });
  }
  var root = container('绑定');
  var items = [];
  cats.forEach(function(cat) {
    var acts = (typeof getBindActions === 'function') ? getBindActions(cat) : [];
    var sub = container(cat);
    var list = [];
    acts.forEach(function(a2) {
      list.push({ type: 'action', label: String(a2.label || a2.action || '').slice(0, 10), action: (a2.action || a2.label || '') });
    });
    pack(sub, list);
    items.push({ type: 'action', label: String(cat).slice(0, 10), sub: sub });
  });
  pack(root, items);
  window.__slot3dBindNav = !!window.__slot3dActive;   // 槽位绑定导航: 3D 暂由绑定树接管, 结束后恢复槽位视图
  if (window.__slot3dBindNav) window.__slot3dActive = false;   // 解除 applyTo3D 守卫 → 3D 渲染绑定树
  window.__bindNavActive = true;   // 绑定导航中: 模式徽章 → 绑定模式
  if (typeof updateModeIndicator === 'function') updateModeIndicator();
  fetch('/tree-enter', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'bind', tree: root, targetPath: (targetSlot != null ? null : targetPath), targetSlot: targetSlot, slotPath: (targetSlot == null ? (window.__slotBindCommitPath || null) : null) })
  }).catch(function(e){ if (window.showToast) showToast('绑定树进入失败: ' + e.message, true); });
};

// ── 3D槽位模式: 魔方临时挂载"组→槽位"目录树(每格=一个槽位, 显示其手势) ──
window.__slot3dActive = false;
window.__lastSlotTree = null;
window.__buildSlotTree = function() {
  var F = ['U','D','F','B','R','L'];
  function container(label) { var o = { meta: { label: label || '', kind: 'root' }, faces: {} }; F.forEach(function(f) { var a = []; for (var i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); o.faces[f] = a; }); return o; }
  function pack(c, arr) { var fi = 0; arr.forEach(function(n) { while (true) { if (fi > 5) return; var A = c.faces[F[fi]], ix = -1; for (var i = 0; i < 9; i++) { var s2 = A[i]; if (s2.type === 'empty' && !s2.label) { ix = i; break; } } if (ix >= 0) { A[ix] = n; break; } fi++; } }); }
  var root = container('槽位');
  var items = [];
  for (var g = 0; g < N_GROUPS; g++) {
    var sub = container('组' + (g + 1));
    var list = [];
    for (var s = 0; s < N_SLOTS; s++) {
      var gi = GLOBAL_INDEX_LOOKUP.get(g * N_SLOTS + s);
      var seq = (typeof getSequenceFromIndex === 'function') ? getSequenceFromIndex(gi) : [];
      var digits = seq.slice(2).join('');
      var bnd = (typeof bindings !== 'undefined') ? bindings.get(gi) : null;
      var lbl = '\u25a3' + (s + 1) + ' ' + digits + (bnd ? ' ' + String(bnd.label || bnd.action).slice(0, 8) : '');
      var cell = { type: 'action', label: lbl.slice(0, 12) };
      if (bnd) cell.action = bnd.action;    // RR'1 → 触发该槽位动作
      list.push(cell);
    }
    pack(sub, list);
    var gm = (typeof groupMoves === 'function') ? groupMoves(g) : ['', ''];
    items.push({ type: 'action', label: (String(gm[0]) + '-' + String(gm[1])).slice(0, 12), sub: sub });
  }
  pack(root, items);
  return root;
};
window.slot3dEnter = function() {
  window.__lastSlotTree = window.__buildSlotTree();
  window.__slot3dActive = true;
  fetch('/tree-enter', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tree: window.__lastSlotTree, kind: 'slot' })
  }).catch(function(e){ if (window.showToast) showToast('槽位模式进入失败: ' + e.message, true); });
};
// ── 🗂 词汇表集成到3D树: 构建"词汇树" (组=一格, 组内9词=子体) ──
window.__vocabTreeActive = false;
window.__vocabTreeTarget = null;
window.__buildVocabTree = function (data) {
  var F = ['U', 'D', 'F', 'B', 'R', 'L'];
  function container(label) {
    var o = { meta: { label: label || '', kind: 'root' }, faces: {} };
    F.forEach(function (f) { var a = []; for (var i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); o.faces[f] = a; });
    return o;
  }
  function pack(c, arr) {
    var fi = 0;
    arr.forEach(function (n) {
      while (true) {
        if (fi > 5) return;
        var A = c.faces[F[fi]], ix = -1;
        for (var i = 0; i < 9; i++) { var s = A[i]; if (s.type === 'empty' && !s.label) { ix = i; break; } }
        if (ix >= 0) { A[ix] = n; break; }
        fi++;
      }
    });
  }
  var gmap = {};
  (data.groups || []).forEach(function (g) { gmap[String(g.key || '').toUpperCase().replace(/\s+/g, '')] = g; });
  var root = container('词汇表');
  var items = [];
  var nWords = 0;
  for (var g = 0; g < VALID_PAIRS.length; g++) {
    var pair = VALID_PAIRS[g];
    var key = String(pair.join('')).toUpperCase().replace(/\s+/g, '');
    var grp = gmap[key];
    if (!grp) continue;
    var words = grp.slots || [];
    var sub = container('组 ' + pair[0] + '→' + pair[1]);
    var list = [];
    for (var s = 0; s < 9; s++) {
      var raw = String(words[s] || '').trim();
      if (!raw) continue;
      // 🧩 词条语法: "显示词|动作" → label/action 分离
      //    动作可为: 文本 / 按键(Super+1) / !脚本 / /api/... / #goto:U1/F3 (超链接)
      var m = raw.split(/[|｜]/, 2);
      var lbl = String(m[0] || '').trim();
      var act = (m.length > 1 ? String(m[1] || '').trim() : lbl);
      if (!lbl) continue;
      var cell = { type: 'action', label: (act.indexOf('#goto:') === 0 ? '🔗 ' + lbl : lbl), action: act };
      if (act.indexOf('#goto:') === 0) cell.link = act.slice(6);
      list.push(cell);
      nWords++;
    }
    if (!list.length) continue;
    pack(sub, list);
    var cnt = list.length;
    items.push({ type: 'action', label: (pair[0] + ' ' + pair[1] + ' (' + cnt + ')').slice(0, 14), sub: sub });
  }
  // 🧩 能力库分组 (capabilities.json 驱动): 文件表用跨树链接, 其余展开为子树
  var _capNodes = window.__capGroupNodes
    ? window.__capGroupNodes(container, pack, { files: 1 }, { files: '__openfile__' })
    : [];
  items = items.concat(_capNodes);
  pack(root, items);
  root.meta.words = nWords;
  return nWords ? root : null;
};

// 🎯 临时树目标: 第一层从 3D 树进入时记录真实方块, 嵌套层继承 (所有操作都作用于同一个真实方块)
window.__tempTreeCount = 0;
window.__treeTarget = null;
window.__treeTargetPathArr = null;   // 🎯 服务端权威下发 (嵌套继承)
window.__treeTargetPath = function () {
  if (Array.isArray(window.__treeTargetPathArr) && window.__treeTargetPathArr.length) {
    return window.__treeTargetPathArr.map(function (x) { return { face: x.face, block: x.block }; });
  }
  var t = window.__treeTarget;
  if (!t) return null;
  return ((t.path || []).map(function (s) { return { face: s.face, block: s.block }; }))
    .concat(t.face ? [{ face: t.face, block: t.block }] : []);
};

window.vocabTreeEnter = function (data, target) {
  if (!(window.__caps || []).length) { window.loadCaps && window.loadCaps(); }
  var tree = window.__buildVocabTree(data);
  if (!tree) { if (window.showToast) window.showToast('词汇表为空', true); return; }
  if (window.__vocabTableActive && window.closeVocabTableModal) { try { window.closeVocabTableModal(false); } catch (_e) {} }
  window.__vocabTreeActive = true;
  if (window.__tempTreeCount === 0) { window.__treeTarget = target || null; window.__vocabTreeTarget = target || null; }
  var fullPath = window.__treeTargetPath();
  fetch('/tree-enter', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'vocab', tree: tree, targetPath: fullPath })
  }).then(function (r) { return r.json(); }).then(function (d) {
    if (d && d.error) { window.__vocabTreeActive = false; if (window.showToast) window.showToast('词汇树进入失败: ' + d.error, true); }
  }).catch(function (e) { window.__vocabTreeActive = false; if (window.showToast) window.showToast('词汇树进入失败: ' + e.message, true); });
};

window.__slotBindFromNav = function(nav) {
  try {
    // 服务端槽位树: 下钻进组后 path[0]={face:页,block:组}, 当前 face+selected=槽位
    var p = (nav && nav.path) || [];
    if (p.length < 1) return;
    var gi = null;
    if (typeof groupMoves === 'function' && typeof N_GROUPS !== 'undefined') {
      var EXCL = { 'UU':1, "UU'":1, "U'U":1, "U'U'":1, 'DD':1, "DD'":1, "D'D":1, "D'D'":1, 'UD':1, 'FF':1, 'BB':1, "L'L":1, "R'R":1, "RR'":1 };
      var byFace = { U: [], D: [], F: [], B: [], R: [], L: [] };
      for (var g = 0; g < N_GROUPS; g++) {
        var pr = groupMoves(g); var kk = pr[0] + pr[1];
        if (byFace[pr[0]] && !EXCL[kk]) byFace[pr[0]].push(g);
      }
      var pg = byFace[p[0].face];
      var g2 = pg ? pg[p[0].block - 1] : -1;
      var sel = nav.selected;
      if (g2 >= 0 && sel >= 1 && sel <= 9 && typeof GLOBAL_INDEX_LOOKUP !== 'undefined') {
        gi = GLOBAL_INDEX_LOOKUP.get(g2 * N_SLOTS + (sel - 1));
      }
    }
    if (gi == null || gi < 0) return;
    if (window.bindViaTree) window.bindViaTree(null, null, nav, gi);   // 绑定目标=该槽位
  } catch(e) { console.log('[slot-bind]', e); }
};

// ── 3D槽位显示模式: 选面=选组系, 6面显示该面系6个组, 每格=槽位(手势/绑定) ──
window.__slot3dActive = false;
window.__slot3dFace = 'U';
window.slot3dShow = function(faceChar) {
  faceChar = faceChar || 'U';
  var _prevFace = window.__slot3dFace;
  window.__slot3dActive = true;   // 先置位: 阻止渲染期间任何 applyTo3D 覆盖
  if (typeof N_GROUPS === 'undefined' || typeof cube3dApplyWholeFaceMap !== 'function') return;
  var F = ['U','D','F','B','R','L'];
  // 排除与 3D 树/命令冲突的手势对:
  //   面选择(UU DD FF BB U'U' D'D') + RR'命令数字(U/D轴9对) + 前缀(L'L / R'R / RR')
  var EXCL = { 'UU':1, "UU'":1, 'U\'U':1, "U'U'":1, 'DD':1, "DD'":1, 'D\'D':1, "D'D'":1, 'UD':1,
    'UU':1, 'DD':1, 'FF':1, 'BB':1, "U'U'":1, "D'D'":1,
    "L'L":1, 'R\'R':1, "RR'":1 };
  EXCL = { 'UU':1, "UU'":1, 'U\'U':1, "U'U'":1, 'DD':1, "DD'":1, 'D\'D':1, "D'D'":1, 'UD':1,
    'FF':1, 'BB':1, "U'U'":1, "D'D'":1, "L'L":1, 'R\'R':1, "RR'":1 };
  // 找出“首动=faceChar”的组 (最多6个, 对应6面)
  var groups = [];
  for (var g = 0; g < N_GROUPS && groups.length < 6; g++) {
    try {
      var gm = (typeof groupMoves === 'function') ? groupMoves(g) : null;
      if (gm && gm[0] === faceChar && !EXCL[gm[0] + gm[1]]) groups.push(g);
    } catch(_e){}
  }
  if (!groups.length) { if (window.showToast) window.showToast('该面无槽位组', true); return; }
  window.__slot3dFace = faceChar;
  var slotsByFace = {};
  for (var fi = 0; fi < 6; fi++) {
    var g = groups[fi];
    var arr = [];
    if (g === undefined) { slotsByFace[F[fi]] = arr; continue; }
    for (var s = 0; s < 9; s++) {
      var gi = (typeof GLOBAL_INDEX_LOOKUP !== 'undefined') ? GLOBAL_INDEX_LOOKUP.get(g * N_SLOTS + s) : -1;
      var seq = (gi != null && typeof getSequenceFromIndex === 'function') ? getSequenceFromIndex(gi) : [];
      var bnd = (typeof bindings !== 'undefined') ? bindings.get(gi) : null;
      var full = (seq && seq.length === 4) ? seq.join('') : '';
      var _sel = window.__slot3dSel;
      arr.push({
        type: 'action',
        label: bnd ? (bnd.label || bnd.action || '') : '',
        __bnd: !!bnd,
        __sel: !!(_sel && F[fi] === _sel.face && (s + 1) === _sel.block),
        __g: (seq && seq.length === 4) ? seq.join(' ') : '',
        __noG: true,
        face: F[fi], block: s + 1, sub: false
      });
    }
    slotsByFace[F[fi]] = arr;
  }
  window.cube3dApplyWholeFaceMap(slotsByFace);
  window.__slot3dActive = true;
  if (window.cube3dSetNavClickable) window.cube3dSetNavClickable(true);
  // 隐藏54贴纸(树内容), 槽位视图更纯净
  cubeGroup.children.forEach(function(ch){ if (ch.userData && ch.userData.face) ch.visible = false; });
  if (window.cubeWake) window.cubeWake();
  // 重渲染后恢复最后一次选中环 (避免切页后选中指示丢失/错位)
  if (window.__slot3dLastSel && window.cube3dNavSelect) {
    try { window.cube3dNavSelect(window.__slot3dLastSel.face, window.__slot3dLastSel.block); } catch(_e){}
  }
  if (window.showToast && _prevFace !== faceChar) window.showToast('\u{1F3AF}\u{1F3AF} 3D\u69fd\u4f4d[' + faceChar + '] \u70b9\u683c\u9009\u4e2d \u00b7 R\u02bcR+DD\u02bc\u8fdb\u5165\u7ed1\u5b9a \u00b7 \u518d\u6309\u6309\u94ae\u9000\u51fa', false);
};
// 子体层级渲染: 每面=9子槽位 (编号居中, 绑定名底部, 选中金框)
window.slot3dShowSub = function(sub) {
  window.__slot3dActive = true;
  window.__slot3dSub = sub;
  var F = ['U','D','F','B','R','L'];
  var map = {};
  F.forEach(function(f){
    var cells = (sub.faces && sub.faces[f]) || [];
    var arr = [];
    for (var i = 0; i < 9; i++) {
      var c = cells[i] || {};
      var bnd = !!(c.action);
      arr.push({ type: 'action', label: bnd ? (c.label || c.action) : '', __bnd: bnd,
        __sel: (f === sub.selFace && (i + 1) === sub.selCell),
        __g: String(i + 1), __noG: true, face: f, block: i + 1, sub: false });
    }
    map[f] = arr;
  });
  window.cube3dApplyWholeFaceMap(map);
  if (window.cube3dSetNavClickable) window.cube3dSetNavClickable(true);
  if (window.cubeGroup) window.cubeGroup.children.forEach(function(ch){ if (ch.userData && ch.userData.face) ch.visible = false; });
  if (window.cubeWake) window.cubeWake();
};
// 当前层级感知刷新 (绑定完成/退出后调用)
window.slot3dRefreshView = function() {
  if (!window.__slot3dActive) return;
  if (window.__slot3dSub && window.slot3dShowSub) window.slot3dShowSub(window.__slot3dSub);
  else if (window.slot3dShow) window.slot3dShow(window.__slot3dFace);
};
// 槽位绑定导航结束(选中/取消): 恢复槽位 3D 视图与面板
window.slot3dRestoreAfterBind = function() {
  if (!window.__slot3dBindNav) return;
  window.__slot3dBindNav = false;
  window.__slot3dActive = true;
  window.__slotBindCommitPath = null;
  try {
    if (window.__nav2dSetLocalTree && window.__buildSlotDisplayTree) window.__nav2dSetLocalTree(window.__buildSlotDisplayTree());
    if (window.slot3dRefreshView) window.slot3dRefreshView();
  } catch(_e){}
};
window.slot3dExit = function() {
  window.__slot3dActive = false;
  window.__slot3dSub = null;
  if (window.cubeGroup) cubeGroup.children.forEach(function(ch){ if (ch.userData && ch.userData.face) ch.visible = true; });
  if (window.cube3dClearWholeFaceMap) window.cube3dClearWholeFaceMap();
  if (window.nav2dRefresh) window.nav2dRefresh();
  if (window.showToast) window.showToast('已退出3D槽位', false);
};
// 槽位模式: 点击格子 = 选中该槽位 (同步服务端状态+路径), 不弹绑定
// 绑定一律通过手势 R'R+D'D 进入 (与3D树相同逻辑)
window.__slot3dClickBlock = function(face, block) {
  try {
    fetch('/slot3d-select', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ face: face, block: block })
    }).catch(function(e){ if (window.showToast) showToast('\u9009\u4e2d\u5931\u8d25: ' + e.message, true); });
  } catch(_e){}
};
// 槽位显示树: 根='槽位', 6面=按首动分页的组 (与服务端 SLOT3D_BY_FACE 同构件), 供路径面板独立渲染
window.__buildSlotDisplayTree = function() {
  var F = ['U','D','F','B','R','L'];
  function container(label){ var o = { meta: { label: label || '', kind: 'root' }, faces: {} }; F.forEach(function(f){ var a = []; for (var i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); o.faces[f] = a; }); return o; }
  var root = container('\u69fd\u4f4d');
  var EXCL = { 'UU':1, "UU'":1, "U'U":1, "U'U'":1, 'DD':1, "DD'":1, "D'D":1, "D'D'":1, 'UD':1, 'FF':1, 'BB':1, "L'L":1, "R'R":1, "RR'":1 };
  var byFace = { U: [], D: [], F: [], B: [], R: [], L: [] };
  for (var g = 0; g < N_GROUPS; g++) {
    var pr = groupMoves(g); var kk = pr[0] + pr[1];
    if (byFace[pr[0]] && !EXCL[kk]) byFace[pr[0]].push(g);
  }
  F.forEach(function(f) {
    byFace[f].slice(0, 9).forEach(function(g, i) {
      var pair = groupMoves(g);
      root.faces[f][i] = { type: 'action', label: pair.join('') };
    });
  });
  return root;
};


// ═══════════════════════════════════════════════════════════
// ── 文件表 → 集成到 3D 树 (L'LDD' 开/关) ──
//    · 挂载临时"文件树": 每个文件 = 一格, 选中后 RR'1 / 点击 = 加载
//    · 末尾一格 "🗑 删除" 带子体: RR'2 进组 → 选文件 → RR'1 = 删除 (移入回收站)
//    · RR'4 回根 / L'LDD' 再按 / R'R+D'D = 退出
// ═══════════════════════════════════════════════════════════
window.__fileTreeActive = false;
window.__ftFiles = [];

// 🏷 3D 树模式圆点: 纯色小圆点贴在当前方块的角上, 颜色 = 模式
// Ctrl+Shift+H = 显示/隐藏完整界面 (默认只显示 3D 树)
try {
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey && e.shiftKey && (e.key === 'A' || e.key === 'a')) {
      if (window.setAutoFaceFollow) window.setAutoFaceFollow(!window.__autoFaceFollow);
      return;
    }
    if (e.ctrlKey && e.shiftKey && (e.key === 'M' || e.key === 'm')) {
      if (window.setSoundOn) window.setSoundOn(!window.__soundOn);
      if (window.updateAudioBadge) window.updateAudioBadge();
      return;
    }
    if (e.ctrlKey && e.shiftKey && (e.key === 'H' || e.key === 'h')) {
      document.body.classList.toggle('tree-only');
      if (window.showToast) window.showToast(document.body.classList.contains('tree-only') ? '🖥 只显示 3D 树' : '🖥 已显示完整界面', false);
    }
  });
} catch (_e) {}

// 🖼 方块图片 (canvas 贴图用): 缓存 + 就绪后触发 3D 重绘
window.__imgCache = {};
window.loadBlockImage = function (id, cb) {
  if (!id) return null;
  if (window.__imgCache[id]) return window.__imgCache[id];
  var img = new Image();
  img.__ready = false;
  img.onload = function () { img.__ready = true; if (cb) cb(); };
  img.onerror = function () { img.__ready = false; };
  img.src = '/api/image/file/' + encodeURIComponent(id);
  window.__imgCache[id] = img;
  return img;
};
window.blockImage = function (id) {
  return window.loadBlockImage(id, function () { try { if (window.nav2dRefresh3D) window.nav2dRefresh3D(); } catch (_e) {} });
};
window.loadImageList = function () {
  return fetch('/api/image/list', { cache: 'no-store' }).then(function (r) { return r.json(); })
    .then(function (d) { if (d && d.ok) window.__images = d.images || []; return window.__images; })
    .catch(function () { return window.__images || []; });
};
window.__images = window.__images || [];
window.loadImageList();

// 🔊 音效播放器 (WebAudio; 首次交互后解锁; 带缓冲缓存)
window.__audioCtx = null;
window.__soundBufs = {};
window.__soundOn = true;
window.__sounds = [];
window.__audioUnlocked = false;
window.__pendingSound = null;
window.__audioHintShown = false;

function _armSilent() {
  // 经典技巧: 用户手势内推一个静音 buffer, 让 AudioContext 真正进入 running
  try {
    var c = window.__audioCtx; if (!c) return;
    var b = c.createBuffer(1, 1, c.sampleRate || 22050);
    var src = c.createBufferSource(); src.buffer = b; src.connect(c.destination); src.start(0);
  } catch (e) {}
}
function _actx() {
  try {
    if (!window.__audioCtx) {
      window.__audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      window.__audioCtx.addEventListener && window.__audioCtx.addEventListener('statechange', function () {
        window.__audioUnlocked = (window.__audioCtx.state === 'running');
        if (window.__audioUnlocked && window.__pendingSound) {
          var p = window.__pendingSound; window.__pendingSound = null;
          window.playSound(p[0], p[1]);
        }
      });
    }
    if (window.__audioCtx.state === 'suspended') {
      var pr = window.__audioCtx.resume();
      if (pr && pr.then) pr.then(function () { _armSilent(); window.__audioUnlocked = (window.__audioCtx.state === 'running'); });
    } else {
      window.__audioUnlocked = true;
    }
  } catch (e) {}
  return window.__audioCtx;
}
// 🎧 解锁: 必须在真实用户手势(点击/按键)内调用 — 魔方手势走 BLE, 不算 DOM 手势!
window.unlockAudio = function () { _actx(); _armSilent(); return !!(window.__audioCtx && window.__audioCtx.state === 'running'); };
try {
  ['pointerdown', 'mousedown', 'click', 'keydown', 'touchstart', 'touchend'].forEach(function (ev) {
    document.addEventListener(ev, function () { window.unlockAudio(); }, { passive: true });
  });
  window.addEventListener('focus', function () { window.unlockAudio(); });
} catch (e) {}

window.setSoundOn = function (on) { window.__soundOn = !!on; if (window.showToast) window.showToast(on ? '🔊 音效开' : '🔇 音效关', false); };

// 🔊 音频状态小徽章 (suspended 时提示点击解锁)
window.updateAudioBadge = function () {
  var el = document.getElementById('audio-badge');
  if (!el) return;
  var on = window.__soundOn;
  var ready = !!(window.__audioCtx && window.__audioCtx.state === 'running');
  var txt = !on ? '🔇' : (ready ? '🔊' : '🔈');
  var tip = !on ? '音效已关 (Ctrl+Shift+M 开)' : (ready ? '音效就绪' : '音效待解锁 — 点击页面任意处启用 (浏览器自动播放限制)');
  var bc = !on ? '#3a2b2b' : (ready ? '#1f4a2c' : '#4a3d1e');
  var cl = !on ? '#8b8b8b' : (ready ? '#4ade80' : '#f5c76b');
  // 🛡 值没变就不碰 DOM —— 每 2.5s 无条件 textContent= 会触发重绘 (终端内 = 定时闪屏)
  if (el.textContent !== txt) el.textContent = txt;
  if (el.title !== tip) el.title = tip;
  if (el.style.borderColor !== bc) el.style.borderColor = bc;
  if (el.style.color !== cl) el.style.color = cl;
};
window.playSound = function (id, rate) {
  if (!window.__soundOn || !id) return;
  var ctx = _actx(); if (!ctx) return;
  if (ctx.state !== 'running') {
    // 未解锁: 记住这次请求, 等点击解锁后自动补播
    window.__pendingSound = [id, rate || 1];
    window.updateAudioBadge && window.updateAudioBadge();
    if (!window.__audioHintShown && window.showToast) {
      window.__audioHintShown = true;
      window.showToast('🔈 音效待解锁: 点击页面任意处一次即可 (浏览器自动播放限制)', false);
    }
    return;
  }
  function fire(buf) {
    try {
      var src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate || 1;
      var g = ctx.createGain(); g.gain.value = 0.9;
      src.connect(g); g.connect(ctx.destination);
      src.start();
    } catch (e) {}
  }
  if (window.__soundBufs[id]) { fire(window.__soundBufs[id]); return; }
  fetch('/api/sound/file/' + encodeURIComponent(id) + '.wav')
    .then(function (r) { return r.arrayBuffer(); })
    .then(function (ab) { return new Promise(function (res, rej) { ctx.decodeAudioData(ab, res, rej); }); })
    .then(function (buf) { window.__soundBufs[id] = buf; fire(buf); })
    .catch(function () {});
};
window.loadSoundList = function () {
  return fetch('/api/sound/list').then(function (r) { return r.json(); })
    .then(function (d) { if (d && d.ok) window.__sounds = d.sounds || []; return window.__sounds; })
    .catch(function () { return []; });
};
window.loadSoundList();

// 🧩 能力库 (capabilities.json → /api/caps): 一切皆方块的可扩展来源
window.__caps = [];
window.loadCaps = function () {
  return fetch('/api/caps', { cache: 'no-store' }).then(function (r) { return r.json(); })
    .then(function (d) { if (d && d.ok) window.__caps = d.groups || []; return window.__caps; })
    .catch(function () { return window.__caps; });
};
window.loadCaps();   // 启动即加载能力库

// 把一批能力分组转成树节点 (excludeIds: 不展开的分组, 改用 crossLink 动作)
window.__capGroupNodes = function (container, pack, excludeIds, crossLink) {
  var out = [];
  (window.__caps || []).forEach(function (g) {
    if (!g || !g.items || !g.items.length) return;
    if (excludeIds && excludeIds[g.id]) {
      var act = crossLink && crossLink[g.id];
      if (act) out.push({ type: 'action', label: g.label, action: act });
      return;
    }
    var sub = container(g.label);
    var leaves = g.items.map(function (it) {
      if (it.sub && it.sub.length) {
        var s2 = container(it.label);
        pack(s2, it.sub.map(function (x) { return { type: 'action', label: x.label, action: x.action }; }));
        return { type: 'action', label: it.label, sub: s2 };
      }
      return { type: 'action', label: it.label, action: it.action };
    });
    pack(sub, leaves);
    out.push({ type: 'action', label: g.label, sub: sub });
  });
  return out;
};

// 兼容: 旧的音效组接口 (内部走能力库)
window.__soundGroupNode = function (container, pack) {
  var g = null;
  (window.__caps || []).forEach(function (x) { if (x && x.id === 'sounds') g = x; });
  if (!g) {
    // 回退: 直接读音效清单
    var list = window.__sounds || [];
    if (!list.length) return null;
    var by = {}, order = [];
    list.forEach(function (x) { var c = x.cat || '其它'; if (!by[c]) { by[c] = []; order.push(c); } by[c].push(x); });
    g = { id: 'sounds', label: '🔊 音效库', items: order.map(function (c) {
      return { label: '🔊 ' + c + ' (' + by[c].length + ')', sub: by[c].map(function (x) { return { label: ('♪ ' + x.name).slice(0, 12), action: '__soundbind__' + x.id }; }) };
    }) };
  }
  var root = container(g.label);
  pack(root, g.items.map(function (it) {
    if (it.sub && it.sub.length) {
      var s2 = container(it.label);
      pack(s2, it.sub.map(function (x) { return { type: 'action', label: x.label, action: x.action }; }));
      return { type: 'action', label: it.label, sub: s2 };
    }
    return { type: 'action', label: it.label, action: it.action };
  }));
  return root;
};

// 🏷 层数标记 (深度): 1=根层, 2=一层子体, ... 颜色区分
window.__treeDepth = 1;
window.DEPTH_COLORS = ['#6b7280', '#4ade80', '#f5c76b', '#fb923c', '#f87171', '#c084fc', '#38bdf8', '#f472b6', '#a3e635'];
window.setTreeDepth = function (d) {
  var n = Math.max(1, parseInt(d, 10) || 1);
  window.__treeDepth = n;
  var el = document.getElementById('tree-layer-dot');
  if (!el) return;
  var c = window.DEPTH_COLORS[(n - 1) % window.DEPTH_COLORS.length];
  el.style.background = c;
  el.textContent = String(n);
  el.title = '层数: 第 ' + n + ' 层' + (n === 1 ? ' (根层)' : '');
  el.dataset.depth = n;
  if (window.cubeWake) window.cubeWake();
};

// 📦 信息包标记徽章
window.setPkgBadge = function (on, info) {
  try {
    var el = document.getElementById('pkg-badge');
    if (!el) return;
    info = info || {};
    if (on) {
      var t = document.getElementById('pkg-badge-text');
      if (t) t.textContent = (info.path || '') + (info.label ? ' ' + info.label : '') + (info.count != null ? ' · ' + info.count + '块' : '');
      el.title = '已标记信息包: ' + (info.path || '') + ' ' + (info.label || '') + '\n到 dsh 方块 → 某会话 → 「📦 信息包」投递\n再按 LL+UD 取消标记';
      el.classList.add('on');
    } else {
      el.classList.remove('on');
    }
  } catch (e) {}
};
// 载入时恢复标记状态
(function () {
  try {
    fetch('/api/package/mark').then(function (r) { return r.json(); }).then(function (d) {
      if (d && d.mark) window.setPkgBadge(true, { path: (d.mark.path || []).map(function (x) { return x.face + x.block; }).join('>'), label: d.mark.label, count: d.mark.count });
    }).catch(function () {});
  } catch (e) {}
})();

// 🎯 用服务端 nav 快照强制刷新光圈 + 面 (返回/绑定/加载后调用, 不依赖导航事件)
window.applyNavRing = function (nav, force) {
  try {
    if (!nav || !nav.face) return;
    if (window.cube3dNavTrail) { /* 轨迹已关闭可视化 */ }
    if (window.cube3dNavSelect && nav.selected) window.cube3dNavSelect(nav.face, nav.selected);
    if (window.setTreeDepth && nav.depth) window.setTreeDepth(nav.depth);
    if (window.cube3dAutoFace) window.cube3dAutoFace(nav.face, !!force);
    if (window.cubeWake) window.cubeWake();
  } catch (e) {}
};

window.__treeMode = 'tree';
window.setTreeMode = function (mode) {
  window.__treeMode = mode || 'tree';
  var el = document.getElementById('tree-mode-dot');
  if (!el) return;
  var M = {
    tree:  { t: '3D 树',   c: '#6b7280' },
    vocab: { t: '新3D树',  c: '#38bdf8' },
    file:  { t: '文件树',  c: '#f5c76b' },
    bind:  { t: '绑定树',  c: '#4ade80' },
    slot:  { t: '槽位树',  c: '#c084fc' },
    work:  { t: '工作区',  c: '#a78bfa' }
  };
  var m = M[window.__treeMode] || M.tree;
  el.dataset.mode = window.__treeMode;
  el.style.background = m.c;
  el.title = '3D 树模式: ' + m.t;
  if (window.cubeWake) window.cubeWake();
};

window.__buildFileTree = function (files) {
  var F = ['U', 'D', 'F', 'B', 'R', 'L'];
  function container(label) { var o = { meta: { label: label || '', kind: 'root' }, faces: {} }; F.forEach(function (f) { var a = []; for (var i = 0; i < 9; i++) a.push({ type: 'empty', label: '' }); o.faces[f] = a; }); return o; }
  function pack(c, arr) { var fi = 0; arr.forEach(function (n) { while (true) { if (fi > 5) return; var A = c.faces[F[fi]], ix = -1; for (var i = 0; i < 9; i++) { var s = A[i]; if (s.type === 'empty' && !s.label) { ix = i; break; } } if (ix >= 0) { A[ix] = n; break; } fi++; } }); }
  function packFaces(c, arr, faceOrder) { var fi = 0; arr.forEach(function (n) { while (true) { if (fi >= faceOrder.length) return; var A = c.faces[faceOrder[fi]], ix = -1; for (var i = 0; i < 9; i++) { var s = A[i]; if (s.type === 'empty' && !s.label) { ix = i; break; } } if (ix >= 0) { A[ix] = n; break; } fi++; } }); }
  function shortName(f) {
    var lbl = String((f && f.label) || '').trim();
    if (!lbl) lbl = String((f && f.file) || '').split('/').pop().replace(/\.json$/, '');
    // 🧹 剔掉开头自带的图标/符号 — 否则与 '📂 ' 前缀凑成双图标
    var bare = lbl.replace(/^[\s\u2000-\u206F\u2190-\u2BFF\u{1F000}-\u{1FAFF}\uFE0F\u200D\u2600-\u27BF\u2B00-\u2BFF#*·・,，。.:：\-]+/gu, '').trim();
    return (bare || lbl).slice(0, 12);
  }
  var list = (files || []).filter(function (f) { return f && f.file; });
  if (!list.length) return null;
  var root = container('文件表');
  // 🗂 按 group 分组 (保存时所在节点), 与词汇树"组 → 子项"结构一致
  var groups = {}, order = [];
  list.forEach(function (f) {
    var g = String((f.group || '未分组')).slice(0, 16) || '未分组';
    if (!groups[g]) { groups[g] = []; order.push(g); }
    groups[g].push(f);
  });
  // ── 布局: 文件组填 U/D/F/B (左前), 系统项填 R/L (右面靠前) ──
  var fileItems = [];
  order.forEach(function (g) {
    var sub = container('组 ' + g);
    pack(sub, groups[g].map(function (f) { return { type: 'action', label: '📂 ' + shortName(f), action: '__ftload__' + f.file }; }));
    fileItems.push({ type: 'action', label: ('📁 ' + g + ' (' + groups[g].length + ')').slice(0, 14), sub: sub });
  });
  // 系统项: 🗑删除 + 📋词汇表 + 能力库 (放 R/L 面, 靠前)
  var sysItems = [];
  var delNode = container('🗑 删除');
  pack(delNode, list.map(function (f) { return { type: 'action', label: '🗑 ' + shortName(f), action: '__ftdel__' + f.file }; }));
  sysItems.push({ type: 'action', label: '🗑 删除 (' + list.length + ')', sub: delNode });
  sysItems.push({ type: 'action', label: '📋 词汇表', action: '__openvocab__' });
  var _capNodes2 = window.__capGroupNodes
    ? window.__capGroupNodes(container, pack, { files: 1, vocab: 1 }, {})
    : [];
  sysItems = sysItems.concat(_capNodes2);
  // 文件组 → U/D/F/B (左前)
  var LEFT = ['U', 'D', 'F', 'B'];
  packFaces(root, fileItems, LEFT);
  // 系统项 → R/L (右面靠前: R1,R2…R9,L1,L2…)
  var RIGHT = ['R', 'L'];
  packFaces(root, sysItems, RIGHT);
  root.meta.files = list.length;
  root.meta.groups = order.length;
  return root;
};

window.fileTreeEnter = function (files) {
  window.__ftFiles = files || [];
  if (!(window.__caps || []).length) { window.loadCaps && window.loadCaps(); }
  var tree = window.__buildFileTree(window.__ftFiles);
  if (!tree) { if (window.showToast) window.showToast('暂无保存的方块 (RR\'+DD\' 保存)', true); return; }
  window.__fileTreeActive = true;
  fetch('/tree-enter', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'file', tree: tree, targetPath: window.__treeTargetPath() })
  }).then(function (r) { return r.json(); }).then(function (d) {
    if (d && d.error) { window.__fileTreeActive = false; if (window.showToast) window.showToast('文件树进入失败: ' + d.error, true); }
  }).catch(function (e) { window.__fileTreeActive = false; if (window.showToast) window.showToast('文件树进入失败: ' + e.message, true); });
};
