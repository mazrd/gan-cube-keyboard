#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════════
# binder-browser — 魔方键盘专用「最小浏览器」
#   本质: 用 Chromium 内核的 --app 模式起一个**没有地址栏/标签栏/书签栏**的窗口,
#         配一个**独立 profile**(与日常浏览器完全隔离), 只打开 binder.html。
#   用法:
#     tools/binder-browser.sh                  # 打开(3/4 栏大小, 居中)
#     tools/binder-browser.sh --kiosk          # 全屏 kiosk (无边框, 自动全屏)
#     tools/binder-browser.sh --size 1440x1053 # 指定客户区大小
#     tools/binder-browser.sh --pos 0,27       # 指定左上角
#     tools/binder-browser.sh --port 9230      # 开 CDP 调试端口(自动化用)
#     tools/binder-browser.sh --devtools       # 带 DevTools
#     tools/binder-browser.sh --wait 60        # 等服务器起来(最多 60s)
#     tools/binder-browser.sh --print          # 只打印将执行的命令
#     tools/binder-browser.sh --kill           # 关掉本 profile 的窗口
#     tools/binder-browser.sh --status         # 是否已在运行
# ══════════════════════════════════════════════════════════════════════════════
set -uo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)"
PORT_APP="${PORT:-8765}"
URL="http://localhost:${PORT_APP}/binder.html"
PROFILE="${BINDER_PROFILE:-$HOME/.local/share/gan3d/binder-browser-profile}"
WMCLASS="GanBinder"
SIZE="1440x1053"; POS=""; KIOSK=0; CDP=""; DEVTOOLS=0; AUTOSIZE=1; WAIT=0; PRINT=0

while [ $# -gt 0 ]; do
  case "$1" in
    --kiosk)     KIOSK=1 ;;
    --size)      SIZE="${2:-1440x1053}"; shift ;;
    --pos)       POS="${2:-}"; shift ;;
    --port)      CDP="${2:-9231}"; shift ;;
    --profile)   PROFILE="${2:-$PROFILE}"; shift ;;
    --url)       URL="${2:-$URL}"; shift ;;
    --devtools)  DEVTOOLS=1 ;;
    --no-size)   AUTOSIZE=0 ;;
    --wait)      WAIT="${2:-60}"; shift ;;
    --print)     PRINT=1 ;;
    --kill)
      pkill -f -- "--user-data-dir=$PROFILE" && echo "已关闭 binder-browser" || echo "(没有在运行)"
      exit 0 ;;
    --status)
      if DISPLAY="${DISPLAY:-:1}" xdotool search --class "$WMCLASS" >/dev/null 2>&1; then echo "running"; else echo "stopped"; fi; exit 0 ;;
    -h|--help)   sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "未知参数: $1 (--help 看用法)"; exit 2 ;;
  esac
  shift
done

# ── 找浏览器: Chromium 系 (app 模式支持最好) ──
pick_browser() {
  for b in google-chrome google-chrome-stable chromium chromium-browser brave-browser microsoft-edge vivaldi; do
    command -v "$b" >/dev/null 2>&1 && { echo "$b"; return; }
  done
  for p in /opt/google/chrome/chrome /snap/bin/chromium; do [ -x "$p" ] && { echo "$p"; return; }; done
  echo ""
}
BROWSER="$(pick_browser)"
if [ -z "$BROWSER" ]; then
  echo "✗ 没找到 Chromium 系浏览器 (google-chrome / chromium / brave / edge)"; exit 3
fi

# ── 等服务器就绪 (可选) ──
if [ "$WAIT" -gt 0 ] 2>/dev/null; then
  for i in $(seq 1 "$WAIT"); do
    curl -s -m 1 -o /dev/null "http://localhost:${PORT_APP}/status" && break
    sleep 1
  done
fi

# ── 已有一个窗口 → 直接聚焦, 不重复开 ──
if DISPLAY="${DISPLAY:-:0}" xdotool search --class "$WMCLASS" >/dev/null 2>&1; then
  if [ "$PRINT" = "0" ]; then
    ID=$(DISPLAY="${DISPLAY:-:0}" xdotool search --class "$WMCLASS" | head -1)
    DISPLAY="${DISPLAY:-:0}" xdotool windowactivate "$ID" 2>/dev/null
    echo "✓ 已在运行, 已聚焦 (class=$WMCLASS)"; exit 0
  fi
fi

mkdir -p "$PROFILE"
ARGS=(
  "--app=$URL"
  "--user-data-dir=$PROFILE"
  "--class=$WMCLASS"
  "--no-first-run" "--no-default-browser-check"
  "--disable-session-crashed-bubble" "--hide-crash-restore-bubble"
  "--disable-background-networking" "--disable-component-update" "--disable-sync"
  "--password-store=basic" "--use-mock-keychain"
  "--ignore-gpu-blocklist"           # 3D 魔方要 WebGL
  # 🩺 防止"用着用着不刷新": 浏览器在后台/被遮挡时会节流定时器与 rAF
  "--disable-background-timer-throttling"
  "--disable-renderer-backgrounding"
  "--disable-backgrounding-occluded-windows"
  "--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling"
  "--window-size=${SIZE/x/,}"
)
[ -n "$POS" ]      && ARGS+=("--window-position=${POS}")
[ "$KIOSK" = "1" ] && ARGS+=("--kiosk" "--start-fullscreen")   # app 模式窗口大小由 --window-size 决定
[ -n "$CDP" ]      && ARGS+=("--remote-debugging-port=$CDP" "--remote-allow-origins=*")
[ "$DEVTOOLS" = "1" ] && ARGS+=("--auto-open-devtools-for-tabs")

if [ "$PRINT" = "1" ]; then
  printf '%s' "$BROWSER"; printf ' %q' "${ARGS[@]}"; echo; exit 0
fi

echo "▶ 启动最小浏览器: $BROWSER"
echo "  URL:     $URL"
echo "  profile: $PROFILE"
echo "  模式:    $( [ "$KIOSK" = 1 ] && echo 'kiosk 全屏' || echo "app 窗口 $SIZE" )"
setsid "$BROWSER" "${ARGS[@]}" >/tmp/binder-browser.log 2>&1 < /dev/null &

# ── 等窗口出现 (最多 20s) → 精确摆放 (app 模式常忽略 --window-size) ──
WIN=""
for i in $(seq 1 20); do
  WIN=$(DISPLAY="${DISPLAY:-:1}" xdotool search --class "$WMCLASS" 2>/dev/null | while read w; do
          n=$(DISPLAY="${DISPLAY:-:1}" xdotool getwindowname "$w" 2>/dev/null)
          case "$n" in *binder*|*魔方*) echo "$w"; break;; esac; done | head -1)
  [ -n "$WIN" ] && break
  sleep 1
done
if [ -n "$WIN" ] && [ "$AUTOSIZE" = "1" ] && [ "$KIOSK" = "0" ]; then
  W="${SIZE%x*}"; H="${SIZE#*x}"
  if [ -z "$POS" ]; then
    WA=$(DISPLAY="${DISPLAY:-:1}" xprop -root _NET_WORKAREA 2>/dev/null | sed 's/^[^=]*= *//')
    AX=$(echo "$WA" | cut -d, -f1 | tr -d ' '); AY=$(echo "$WA" | cut -d, -f2 | tr -d ' ')
    AX=${AX:-0}; AY=${AY:-0}
    POS="$(( AX + (1920 - W) / 2 )),${AY}"
  fi
  PX="${POS%,*}"; PY="${POS#*,}"
  # 若被 Tiling Assistant/Mutter 平铺了, 先取消平铺, 否则 xdotool 改不动 (WM 会抢回去)
  DISPLAY="${DISPLAY:-:1}" xdotool windowactivate --sync "$WIN" 2>/dev/null
  DISPLAY="${DISPLAY:-:1}" xdotool key --clearmodifiers super+Down 2>/dev/null
  sleep 0.3
  DISPLAY="${DISPLAY:-:1}" xdotool windowsize "$WIN" "$W" "$H" 2>/dev/null
  DISPLAY="${DISPLAY:-:1}" xdotool windowmove "$WIN" "$PX" "$PY" 2>/dev/null
  # 二次对齐 (WM 会按标题栏内边距修正)
  sleep 0.3
  DISPLAY="${DISPLAY:-:1}" xdotool windowmove "$WIN" "$PX" "$PY" 2>/dev/null
fi
sleep 1
echo "  窗口:    ${WIN:-（未检测到, 看日志）}"
echo "  日志:    /tmp/binder-browser.log"
echo "  关闭:    $0 --kill"
