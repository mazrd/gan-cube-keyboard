#!/usr/bin/env bash
# 🔥 X 服务器连接体检 / 清理
#   背景: X 每个 display 上限 256 个客户端; 打满后**所有** xdotool 失效
#         (表现: 魔方按键方块按了没反应、切窗口/终端不生效)
# 用法:
#   bash 诊断X连接.sh           # 体检: 总数 + 占用排行 + 常驻连接状态
#   bash 诊断X连接.sh --clean   # 清理: 干掉遗留的调试/无头 Chrome 实例 (+ 报告释放数)
cd "$(dirname "$0")"
export DISPLAY="${DISPLAY:-:1}"

if [ "$1" = "--clean" ]; then
  echo "=== 清理遗留调试浏览器 ==="
  before=$(ss -x 2>/dev/null | grep -c 'X11-unix/X1')
  # 只杀: /tmp/cube-dbg-* 数据目录 或 --headless 的 Chrome (调试遗留), 不动用户正式浏览器 ✓
  pkill -f 'user-data-dir=/tmp/cube-dbg' 2>/dev/null && echo "  ✓ 杀掉 /tmp/cube-dbg-* 实例" || echo "  · 无 /tmp/cube-dbg-* 实例"
  pkill -f 'chrome.*--headless=new.*remote-debugging-port=922' 2>/dev/null && echo "  ✓ 杀掉遗留无头调试 Chrome" || echo "  · 无遗留无头 Chrome"
  sleep 3
  after=$(ss -x 2>/dev/null | grep -c 'X11-unix/X1')
  echo "  X 连接: $before → $after (释放 $((before-after)))"
  echo
fi

echo "=== X 客户端体检 ==="
python3 xconn.py 2>/dev/null || echo "(xconn.py 不可用, 退回简单计数)"
echo
echo "=== 魔方常驻 X 连接 (X 满了也能发键 ✓) ==="
curl -s http://localhost:8765/x-health 2>/dev/null | python3 -c "
import json,sys
try: d=json.load(sys.stdin)
except Exception: print('  (魔方服务未运行)'); raise SystemExit
s=d.get('stream') or {}
print('  总数: %s/256  状态: %s' % (d.get('total'), d.get('level')))
print('  常驻连接: %s (启动 %s 次, 已发 %s 条, pid %s)' % ('✓ 活着' if s.get('alive') else '✗ 未建', s.get('starts'), s.get('sent'), s.get('pid')))
" 2>/dev/null
echo
echo "=== 结论建议 ==="
n=$(ss -x 2>/dev/null | grep -c 'X11-unix/X1')
if [ "$n" -ge 240 ]; then
  echo "  ⚠️ X 已满 ($n/256) — 新按键/窗口操作全部失效 ✗"
  echo "     ① bash 诊断X连接.sh --clean   清掉遗留调试浏览器"
  echo "     ② 关掉上面排行榜里的 Electron 大户 (百度网盘/飞书/向日葵 各占 3-21 条)"
  echo "     ③ 魔方自己的按键不受影响 (走常驻连接 ✓)"
elif [ "$n" -ge 200 ]; then
  echo "  △ 偏高 ($n/256) — 建议提前清理, 别等满"
else
  echo "  ✓ 健康 ($n/256), 余量 $((256-n)) 条"
fi
