#!/usr/bin/env python3
# X 连接精确统计 (v2 — 修正版)
#   ✗ 旧法错在: ss -x 只列出 Xorg 那一端的行, 客户端那端没有路径 → grep X11 抓不到客户端
#   ✓ 正法: 取 Xorg 端 socket 的 *对端 inode*, 再去 /proc/*/fd 找谁持有那个 inode = 真正的客户端
import os, re, subprocess, collections, json, sys

def scan():
    try:
        out = subprocess.run(['ss', '-x', '-p'], capture_output=True, text=True, timeout=20).stdout
    except Exception:
        return None
    xorg_peers = set()          # 客户端 socket inode (Xorg 端的对端)
    n_xorg = 0
    for line in out.splitlines():
        if 'X11-unix/X1' not in line or '"Xorg"' not in line:
            continue
        n_xorg += 1
        toks = line.split()
        try:
            i = toks.index('*')
        except ValueError:
            continue
        after = [t for t in toks[i + 1:] if t.isdigit()]
        if after:
            xorg_peers.add(after[0])
    # 扫 /proc/*/fd 找这些 inode 的持有者
    owner = {}
    for pid in os.listdir('/proc'):
        if not pid.isdigit():
            continue
        fd = '/proc/%s/fd' % pid
        try:
            ents = os.listdir(fd)
        except Exception:
            continue
        for e in ents:
            try:
                t = os.readlink(os.path.join(fd, e))
            except Exception:
                continue
            m = re.match(r'socket:\[(\d+)\]', t)
            if m and m.group(1) in xorg_peers:
                owner.setdefault(int(pid), []).append(m.group(1))
    return n_xorg, owner

def cmdline(pid):
    try:
        return open('/proc/%d/cmdline' % pid).read().replace('\0', ' ').strip()[:70]
    except Exception:
        return ''

def comm(pid):
    try:
        return open('/proc/%d/comm' % pid).read().strip()
    except Exception:
        return '?'

def as_json():
    r = scan()
    if not r:
        return {'error': 'ss failed'}
    n, owner = r
    top = []
    for pid, inos in sorted(owner.items(), key=lambda kv: -len(kv[1])):
        top.append({'pid': pid, 'comm': comm(pid), 'count': len(set(inos)), 'cmd': cmdline(pid)})
    return {'total': n, 'limit': 256, 'top': top}

if __name__ == '__main__':
    if '--json' in sys.argv:
        print(json.dumps(as_json(), ensure_ascii=False)); raise SystemExit(0)
    r = scan()
    if not r:
        print('ss 失败'); raise SystemExit(1)
    n, owner = r
    print('X 客户端连接数: %d / 256   %s' % (n, '⚠️ 快满!' if n >= 230 else ('△ 偏高' if n >= 180 else '✓ 健康')))
    tot = sum(len(v) for v in owner.values())
    print('(按 inode 归到进程: %d 条, 差 %d 条 = 别的用户/内核持有)' % (tot, (n or 0) - tot))
    print('%-9s %-16s %5s  %s' % ('PID', '进程', '连接', '命令行'))
    for pid, inos in sorted(owner.items(), key=lambda kv: -len(kv[1]))[:12]:
        print('%-9d %-16s %5d  %s' % (pid, comm(pid), len(set(inos)), cmdline(pid)))
