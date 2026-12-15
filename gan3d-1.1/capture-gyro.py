#!/usr/bin/env python3
"""capture-gyro.py — 捕获 GAN12 原始 BLE 通知并解密, 统计事件类型分布 + 转储 GYRO 样本
用法: python capture-gyro.py [秒数]   (期间转动/翻转魔方)
"""
import sys, os, time, json
from collections import Counter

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
DURATION = int(sys.argv[1]) if len(sys.argv) > 1 else 45
OUT = os.path.join(os.environ.get('TEMP', '/tmp'), 'gan-gyro-cap.txt')

try:
    from Crypto.Cipher import AES
except ImportError:
    print('[ERR] pip install pycryptodome'); sys.exit(1)

from bleak import BleakScanner, BleakClient

BASE_KEY = bytes([0x01,0x02,0x42,0x28,0x31,0x91,0x16,0x07,0x20,0x05,0x18,0x54,0x42,0x11,0x12,0x53])
BASE_IV  = bytes([0x11,0x03,0x32,0x28,0x21,0x01,0x76,0x27,0x20,0x95,0x78,0x14,0x32,0x12,0x02,0x43])
salt = bytes(int(p, 16) for p in reversed(MAC.split(':')))
key = bytes((BASE_KEY[i] + salt[i]) % 0xFF for i in range(6)) + BASE_KEY[6:]
iv  = bytes((BASE_IV[i] + salt[i]) % 0xFF for i in range(6)) + BASE_IV[6:]

def dec(raw):
    # 每块用全新 cipher (CBC 对象不能复用 — 链式状态会串)
    out = bytearray(raw)
    for off in (len(raw) - 16, 0):
        if off < 0: continue
        chunk = AES.new(key, AES.MODE_CBC, iv).decrypt(bytes(out[off:off+16]))
        end = chunk[-1]
        if 0 < end <= 16: chunk = chunk[:-end]
        out[off:off+len(chunk)] = chunk
    return bytes(out)

STATE = '0000fff6-0000-1000-8000-00805f9b34fb'
CMD   = '0000fff5-0000-1000-8000-00805f9b34fb'

types = Counter()
gyro_samples = []
t0 = [0]
move_count = [0]

def on_notify(sender, data):
    raw = bytes(data)
    if len(raw) < 16: return
    try:
        p = dec(raw)
    except Exception:
        return
    et = p[0]
    types[et] += 1
    ts = time.time() - t0[0]
    if et == 0xEC and len(gyro_samples) < 4000:
        gyro_samples.append((round(ts, 3), p.hex()))
    if et == 0x01:
        move_count[0] += 1

import asyncio

async def main():
    global t0
    print(f'scanning {MAC} ...')
    dev = await BleakScanner.find_device_by_address(MAC, timeout=25.0)
    if not dev:
        print('NOT FOUND'); return 1
    async with BleakClient(dev) as client:
        print('connected')
        await client.start_notify(STATE, on_notify)
        try:
            await client.write_gatt_char(CMD, bytes([0xDD,0x04,0x00,0xED,0x00,0x00]+[0]*14), response=False)
        except Exception: pass
        t0[0] = time.time()
        print(f'capturing {DURATION}s — 请: 先静止5s, 再缓慢左右平转(yaw), 再前后翻转(pitch), 期间也可转动面')
        await asyncio.sleep(DURATION)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('types: ' + json.dumps({('0x%02x' % k): v for k, v in sorted(types.items())}) + '\n')
        f.write(f'moves(0x01): {move_count[0]}\n')
        for ts, hx in gyro_samples:
            f.write(f'{ts}\t{hx}\n')
    print('types:', {('0x%02x' % k): v for k, v in sorted(types.items())})
    print(f'gyro samples: {len(gyro_samples)}  -> {OUT}')
    return 0

sys.exit(asyncio.run(main()))
