/**
 * @local/gan-cube-keyboard — Host 半区
 * =====================================
 * 生命周期管理: 激活时自动拉起 gan3d 服务 (已在运行则跳过; 用 HTTP /status 校验,
 * 避免端口被其它程序占用时误判), 卸载时只回收【本插件拉起】的进程。
 * node 可执行文件: PATH 优先, 失败兜底 Electron 以 node 模式运行 (ELECTRON_RUN_AS_NODE)。
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULTS = {
  cubeDir: '',            // 必填: 魔方键盘 (gan3d) 项目目录, 没有默认值 (避免写死作者本机路径)
  port: 8765,
  autoStart: true,
  startBle: false,
};

/** 端口是否监听 (TCP, 800ms 超时) */
function portListening(port) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    const done = (ok) => { try { s.destroy(); } catch (e) {} resolve(ok); };
    s.on('connect', () => done(true));
    s.on('error', () => done(false));
    setTimeout(() => done(false), 800);
  });
}

/** /status 是否 200 (区分"gan3d 服务"与"端口被其它程序占用") */
function httpOk(port) {
  return new Promise((resolve) => {
    try {
      const req = http.get({ host: '127.0.0.1', port, path: '/status', timeout: 1500 }, (r) => {
        r.resume();
        resolve(r.statusCode === 200);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
    } catch (e) { resolve(false); }
  });
}

/** spawn 一个 js: PATH 的 node 优先, ENOENT 兜底 Electron-as-node */
function spawnJs(args, opts) {
  return new Promise((resolve) => {
    const child = spawn('node', args, opts);
    child.once('error', (err) => {
      if (err && err.code === 'ENOENT' && process.execPath) {
        // 兜底: 当前宿主 (Electron) 以纯 node 模式运行
        const child2 = spawn(process.execPath, args, Object.assign({}, opts, {
          env: Object.assign({}, (opts && opts.env) || process.env, { ELECTRON_RUN_AS_NODE: '1' }),
        }));
        resolve(child2);
      } else {
        resolve(null);
      }
    });
    if (child.pid) resolve(child);   // 已成功启动: 立即返回 (error 分支只在首个 tick 生效)
  });
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {Record<string, unknown>} config 来自 cordis.patch.yml 行的 config
 */
export function apply(ctx, config) {
  const cfg = Object.assign({}, DEFAULTS, config || {});
  const log = (...a) => { try { console.log('[gan-cube]', ...a); } catch (e) {} };
  const children = [];   // 仅本插件拉起的进程
  let disposed = false;

  const spawnServer = async () => {
    if (await portListening(cfg.port)) {
      if (await httpOk(cfg.port)) {
        log('gan3d server already running on port ' + cfg.port + ' (外部启动, 不接管)');
        return { started: false, external: true };
      }
      log('port ' + cfg.port + ' occupied by a non-gan3d process; not spawning');
      return { started: false, error: 'port occupied' };
    }
    if (!cfg.cubeDir) {
      log('cubeDir 未配置: 请在插件配置里把 cubeDir 设为 gan3d 项目目录 (server.js 所在处)');
      return { started: false, error: 'cubeDir not configured' };
    }
    const serverJs = path.join(cfg.cubeDir, 'server.js');
    if (!fs.existsSync(serverJs)) {
      log('server.js not found under ' + cfg.cubeDir);
      return { started: false, error: 'server.js not found' };
    }
    try {
      const child = await spawnJs([serverJs], {
        cwd: cfg.cubeDir, stdio: 'ignore', detached: false, windowsHide: true,
      });
      if (!child) { log('spawn failed (no node executable)'); return { started: false, error: 'spawn failed' }; }
      child.on('exit', (code) => log('server exited code=' + code));
      children.push(child);
      // 等就绪 (最多 20s; dispose 即止)
      for (let i = 0; i < 40 && !disposed; i++) {
        await new Promise(r => setTimeout(r, 500));
        if (await httpOk(cfg.port)) break;
      }
      const ok = await httpOk(cfg.port);
      log(ok ? 'server started on port ' + cfg.port : 'server did not come up in 20s');
      return { started: ok, external: false };
    } catch (e) {
      log('spawn failed: ' + (e && e.message));
      return { started: false, error: e && e.message };
    }
  };

  const spawnBle = () => {
    if (!cfg.cubeDir) { log('cubeDir 未配置, skip BLE'); return; }
    const py = path.join(cfg.cubeDir, 'gan-ble.py');
    if (!fs.existsSync(py)) { log('gan-ble.py not found, skip BLE'); return; }
    try {
      const child = spawn('python', ['-u', py], {
        cwd: cfg.cubeDir, stdio: 'ignore', detached: false, windowsHide: true,
      });
      child.on('exit', (code) => log('gan-ble exited code=' + code));
      children.push(child);
      log('gan-ble.py spawned (pid ' + child.pid + ')');
    } catch (e) { log('gan-ble spawn failed: ' + (e && e.message)); }
  };

  // 🪟 系统级悬浮窗 overlay_window.py (pywebview + WebView2 透明置顶窗口)
  const overlayAlive = () => new Promise((resolve) => {
    try {
      const req = http.get({ host: '127.0.0.1', port: 8767, path: '/state', timeout: 1200 }, (r) => { r.resume(); resolve(r.statusCode === 200); });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
    } catch (e) { resolve(false); }
  });

  const ensureOverlayWindow = async () => {
    if (!cfg.cubeDir) return;
    if (await overlayAlive()) return;
    const pyFile = path.join(cfg.cubeDir, 'overlay_window.py');
    const elecDir = path.join(cfg.cubeDir, 'overlay-electron');
    const elecExe = path.join(elecDir, 'node_modules', 'electron', 'dist', 'electron.exe');
    try {
      let child;
      if (fs.existsSync(elecExe)) {
        // ⚡ Electron 版 (透明窗口稳定)
        const env = Object.assign({}, process.env); delete env.ELECTRON_RUN_AS_NODE;
        child = spawn(elecExe, [elecDir], { cwd: cfg.cubeDir, stdio: 'ignore', detached: false, windowsHide: true, env });
        log('overlay window (electron) spawned (pid ' + child.pid + ')');
      } else if (fs.existsSync(pyFile)) {
        child = spawn('python', ['-u', pyFile], { cwd: cfg.cubeDir, stdio: 'ignore', detached: false, windowsHide: true });
        log('overlay window (pywebview) spawned (pid ' + child.pid + ')');
      } else { log('overlay window not found, skip'); return; }
      child.on('error', (e) => log('overlay window spawn error: ' + (e && e.message)));
      child.on('exit', (code) => log('overlay window exited code=' + code));
      children.push(child);
    } catch (e) { log('overlay window spawn failed: ' + (e && e.message)); }
  };

  if (cfg.autoStart) {
    spawnServer().then((r) => {
      if (!disposed && r.started && cfg.startBle) spawnBle();
    }).catch((e) => log('autostart error: ' + (e && e.message)));
    setTimeout(() => { if (!disposed) ensureOverlayWindow(); }, 800);
  }

  // 卸载: 只杀自己拉起的子进程 (外部启动的服务保持运行)
  return () => {
    disposed = true;
    for (const c of children) {
      try { c.kill(); } catch (e) {}
    }
    children.length = 0;
    log('disposed (children killed)');
  };
}
