#!/usr/bin/env python3
"""capture-axis.py — 轴标定: 10s 纯左右平转(yaw) + 10s 纯前后俯仰(pitch)
输出两相位下各字段的方差, 确定 yaw/pitch 对应字段"""
import sys, os, time, asyncio, struct, statistics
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
DUR = 24
OUT = os.path.join(os.environ.get('TEMP', '/tmp'), 'gan-axis-cap.txt')

from Crypto.Cipher import AES
from bleak import BleakScanner, BleakClient

BASE_KEY = bytes([0x01,0x02,0x42,0x28,0x31,0x91,0x16,0x07,0x20,0x05,0x18,0x54,0x42,0x11,0x12,0x53])
BASE_IV  = bytes([0x11,0x03,0x32,0x28,0x21,0x01,0x76,0x27,0x20,0x95,0x78,0x14,0x32,0x12,0x02,0x43])
salt = bytes(int(p, 16) for p in reversed(MAC.split(':')))
KEY = bytes((BASE_KEY[i] + salt[i]) % 0xFF for i in range(6)) + BASE_KEY[6:]
IV  = bytes((BASE_IV[i] + salt[i]) % 0xFF for i in range(6)) + BASE_IV[6:]

def dec(raw):
    out = bytearray(raw)
    for off in (len(raw) - 16, 0):
        if off < 0: continue
        chunk = AES.new(KEY, AES.MODE_CBC, IV).decrypt(bytes(out[off:off+16]))
        end = chunk[-1]
        if 0 < end <= 16: chunk = chunk[:-end]
        out[off:off+len(chunk)] = chunk
    return bytes(out)

rows = []          # (t, 20B payload)  仅 0xEC
t0 = [0.0]

def on_notify(sender, data):
    raw = bytes(data)
    if len(raw) < 16: return
    try:
        p = dec(raw)
    except Exception:
        return
    if p[0] == 0xEC:
        rows.append((time.time() - t0[0], p))

STATE = '0000fff6-0000-1000-8000-00805f9b34fb'

async def main():
    global t0
    dev = await BleakScanner.find_device_by_address(MAC, timeout=25.0)
    if not dev:
        print('NOT FOUND'); return 1
    async with BleakClient(dev) as client:
        await client.start_notify(STATE, on_notify)
        # 触发: 发 facelets 请求 + 用户立刻持续大幅运动 (验证"运动触发式"假设)
        try:
            CMD = '0000fff5-0000-1000-8000-00805f9b34fb'
            await client.write_gatt_char(CMD, bytes([0xDD,0x04,0x00,0xED,0x00,0x00]+[0]*14), response=False)
        except Exception:
            pass
        t0[0] = time.time()
        print('立刻开始持续晃动/转动魔方 35s (幅度大一点, 不要停!)')
        await asyncio.sleep(35)
    with open(OUT, 'w', encoding='utf-8') as f:
        for t, p in rows:
            f.write(f'{t:.3f}\t{p.hex()}\n')
    print(f'samples: {len(rows)} -> {OUT}')
    return 0

sys.exit(asyncio.run(main()))
