#!/usr/bin/env python3
"""capture-all.py — 枚举 GAN12 所有特征, 订阅全部 notify 通道, 按通道分类捕获
用法: python capture-all.py [秒数]
"""
import sys, os, time, asyncio
from collections import defaultdict

try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
except Exception:
    pass

def _cfg_mac():
    import json
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'config.json'), encoding='utf-8') as f:
            return (json.load(f).get('mac') or '').strip()
    except Exception:
        return ''
MAC = (os.environ.get('GAN_MAC') or _cfg_mac() or '').upper()
if not MAC:
    print('缺少魔方 MAC: 设置环境变量 GAN_MAC, 或在 config.json 的 mac 里填写')
    sys.exit(1)
DURATION = int(sys.argv[1]) if len(sys.argv) > 1 else 30
OUT = os.path.join(os.environ.get('TEMP', '/tmp'), 'gan-all-cap.txt')

from bleak import BleakScanner, BleakClient

chans = defaultdict(list)    # char uuid -> [hex...]
uniq = defaultdict(set)      # char uuid -> set(hex) 去重统计
t0 = [0.0]

def make_cb(uuid):
    def cb(sender, data):
        ts = time.time() - t0[0]
        hx = bytes(data).hex()
        chans[uuid].append((round(ts, 3), hx))
        uniq[uuid].add(hx)
    return cb

async def main():
    global t0
    print('scanning...')
    dev = await BleakScanner.find_device_by_address(MAC, timeout=25.0)
    if not dev:
        print('NOT FOUND'); return 1
    async with BleakClient(dev) as client:
        print('connected')
        notify_chars = []
        for svc in client.services:
            for ch in svc.characteristics:
                if 'notify' in (ch.properties or []):
                    notify_chars.append(ch)
        for ch in notify_chars:
            try:
                await client.start_notify(ch, make_cb(ch.uuid))
                print(f'subscribed {ch.uuid} ({ch.properties})')
            except Exception as e:
                print(f'subscribe FAIL {ch.uuid}: {e}')
        t0[0] = time.time()
        print(f'capturing {DURATION}s — 请转动+翻转魔方')
        await asyncio.sleep(DURATION)
    with open(OUT, 'w', encoding='utf-8') as f:
        for uuid, arr in chans.items():
            f.write(f'== {uuid}  n={len(arr)}  uniq={len(uniq[uuid])}\n')
            for ts, hx in arr:      # 全量落盘 (不截断 — 之前的 120 条截断把变化数据丢了)
                f.write(f'{ts}\t{hx}\n')
    for uuid in chans:
        print(f'{uuid}: n={len(chans[uuid])} uniq={len(uniq[uuid])}')
    print('->', OUT)
    return 0

sys.exit(asyncio.run(main()))
