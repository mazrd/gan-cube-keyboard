#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════════
# GAN 魔方键盘 — 测试门禁 (test gate)
#   用法: tools/gate.sh [-q]        -q = 只打印失败项
#   退出码: 0 = 全绿; 1 = 有失败; 2 = 环境不可用(服务未启动)
#   设计原则: 只读/可逆。会改动的只有: 缓冲区槽(临时文件)、某个块的 dot、
#             导航光标(最后 /nav-reset 复位)，不动任何用户树内容。
# ══════════════════════════════════════════════════════════════════════════════
set -uo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DIR"
QUIET=0; [ "${1:-}" = "-q" ] && QUIET=1
BASE="http://localhost:${PORT:-8765}"
PASS=0; FAIL=0; WARN=0; FAILED=()

c_ok()   { printf '\033[0;32m  ✓ %s\033[0m\n' "$*"; }
c_bad()  { printf '\033[0;31m  ✗ %s\033[0m\n' "$*"; }
c_warn() { printf '\033[1;33m  ! %s\033[0m\n' "$*"; }
c_head() { printf '\n\033[1;36m── %s\033[0m\n' "$*"; }
ok()   { PASS=$((PASS+1)); [ $QUIET = 1 ] || c_ok "$*"; }
bad()  { FAIL=$((FAIL+1)); FAILED+=("$*"); c_bad "$*"; }
warn() { WARN=$((WARN+1)); [ $QUIET = 1 ] || c_warn "$*"; }
ck()   { local name="$1"; shift; if "$@" >/tmp/.gate.out 2>&1; then ok "$name"; else bad "$name | $(tail -2 /tmp/.gate.out | tr '\n' ' ')"; fi; }

# JSON helper: jget '<json>' '<pyexpr on d>'
jget() { python3 -c "import json,sys
try: d=json.loads(sys.argv[1])
except Exception as e: print('JSONERR',e); sys.exit(1)
print($2)" "$1" 2>/dev/null; }
post() { curl -s -m 8 -X POST "$BASE$1" -H 'Content-Type: application/json' -d "${2:-{\}}"; }
get()  { curl -s -m 8 "$BASE$1"; }
mv()   { post /nav-move "{\"move\":\"$1\"}"; }

# ── L0 环境 ───────────────────────────────────────────────────────────────────
c_head "L0 运行环境"
command -v node >/dev/null && ok "node 可用 ($(node -v))" || bad "node 不可用"
command -v python3 >/dev/null && ok "python3 可用 ($(python3 -V 2>&1 | cut -d' ' -f2))" || bad "python3 不可用"
[ -f server.js ] && ok "server.js 存在" || bad "server.js 缺失"
[ -f binder.html ] && ok "binder.html 存在" || bad "binder.html 缺失"
[ -f lib/cube-navigator.js ] && ok "navigator 模块存在" || bad "lib/cube-navigator.js 缺失"

PORT_PID=$(ss -tlnp 2>/dev/null | grep ":$(_port=8765; echo $_port) " | grep -oP 'pid=\K[0-9]+' | head -1)
if [ -z "$PORT_PID" ]; then
  c_bad "服务未在 8765 监听 —— 先跑 ./启动魔方键盘.sh"; echo; exit 2
fi
ok "服务在跑 (pid=$PORT_PID)"
PROC_CWD=$(readlink -f "/proc/$PORT_PID/cwd" 2>/dev/null)
[ "$PROC_CWD" = "$DIR" ] && ok "进程 cwd = 项目目录" || warn "进程 cwd=$PROC_CWD ≠ $DIR (可能跑的是别的目录的代码)"
NEWEST=$(find server.js lib binder.html -newer "/proc/$PORT_PID" -print -quit 2>/dev/null)
[ -z "$NEWEST" ] && ok "运行中代码不旧于进程 (>无更新未重启)" || warn "有文件比进程新 ($NEWEST) → 改动未重启生效"
STATUS=$(get /status)
[ -n "$STATUS" ] && ok "/status 有响应" || bad "/status 无响应"
# 门禁从这里开始一律在主树上跑, 避免把临时缓冲区当成主树
post /api/trees/open '{"slot":1}' >/dev/null 2>&1
post /nav-reset '{}' >/dev/null 2>&1
ok "已复位到主树槽 1"

# ── L1 静态语法 ───────────────────────────────────────────────────────────────
c_head "L1 静态语法"
ck "server.js 语法" node --check server.js
ck "cube-navigator.js 语法" node --check lib/cube-navigator.js
ck "cube3d.js 语法" node --check lib/binder/cube3d.js
ck "nav2d.js 语法" node --check lib/binder/nav2d.js
ck "init.js 语法" node --check lib/binder/init.js
ck "gan-ble.py 语法" python3 -m py_compile gan-ble.py
ck "tools/gate.sh 语法" bash -n tools/gate.sh

# ── L2 配置契约 ───────────────────────────────────────────────────────────────
c_head "L2 配置契约"
PARTIAL=$(jget "$(cat config.json 2>/dev/null | tr -d '\n')" "d.get('navPartialMs')")
[ "${PARTIAL:-0}" -gt 0 ] 2>/dev/null && ok "手势=超时舍弃 (navPartialMs=$PARTIAL > 0)" || bad "navPartialMs=$PARTIAL 应为 >0 (超时舍弃)"
CHORD=$(jget "$(cat config.json 2>/dev/null | tr -d '\n')" "d.get('gestureTimeoutMs')")
[ "${CHORD:-0}" -gt 0 ] 2>/dev/null && ok "和弦缓冲超时 (gestureTimeoutMs=$CHORD)" || bad "gestureTimeoutMs=$CHORD 应为 >0"
grep -q "@REVERT-4MOVES-BEGIN" server.js && ok "4动机制已注释为备用 (server)" || warn "未找到 @REVERT-4MOVES 标记"
grep -q "🅱 备用机制" gan-ble.py && ok "4动机制已注释为备用 (gan-ble)" || warn "gan-ble 未找到备用标记"
grep -q "'/api/trees'" server.js && ok "缓冲区 API 存在" || bad "缺 /api/trees"
grep -q "IS_TERM_BROWSER" lib/binder/cube3d.js && ok "终端内静止渲染 (IS_TERM_BROWSER) 已接入" || bad "缺终端闪屏修复"
grep -q "CUBE_DISPLAY_SCALE" lib/binder/cube3d.js && ok "魔方显示比例可调 (CUBE_DISPLAY_SCALE)" || warn "缺魔方缩放"
grep -q "numByFace" lib/binder/cube3d.js && ok "灰阶皮肤编号用标准魔方色" || warn "缺 numByFace"

# ── L3 树/缓冲区 HTTP 契约 ────────────────────────────────────────────────────
c_head "L3 树与缓冲区"
TREES=$(get /api/trees)
SLOTS=$(jget "$TREES" "len(d.get('slots') or [])")
FILES=$(jget "$TREES" "len(d.get('files') or [])")
[ "$SLOTS" = "9" ] && ok "缓冲区固定 9 槽" || bad "缓冲区槽数=$SLOTS 应为 9"
[ "${FILES:-0}" -ge 3 ] 2>/dev/null && ok "文件列表 $FILES 项" || bad "文件列表为空"
# 内存中的主树 vs 磁盘 cube-tree.json 块数必须一致 (不一致 = 内存被污染/文件未落盘)
CNT_PY='import json,sys
def cnt(n):
    c=0
    for f,v in (n.get("faces") or {}).items():
        for s in v or []:
            if s and (s.get("label") or s.get("action") or s.get("sub")):
                c+=1
                if s.get("sub"): c+=cnt(s["sub"])
    return c
print(cnt((json.load(open(sys.argv[1])).get("tree") or {})))'
FILE_BLOCKS=$(python3 -c "$CNT_PY" cube-tree.json)
MEM_BLOCKS=$(curl -s -m 8 "$BASE/cube-tree" | python3 -c "import json,sys
d=json.load(sys.stdin)
def cnt(n):
    c=0
    for f,v in (n.get('faces') or {}).items():
        for s in v or []:
            if s and (s.get('label') or s.get('action') or s.get('sub')):
                c+=1
                if s.get('sub'): c+=cnt(s['sub'])
    return c
print(cnt(d['tree']))")
[ "${MEM_BLOCKS:-0}" -gt 100 ] && ok "主树非空 (内存 $MEM_BLOCKS 块)" || bad "主树块数异常: 内存 $MEM_BLOCKS"
[ "$MEM_BLOCKS" = "$FILE_BLOCKS" ] && ok "内存树 == 磁盘文件 ($FILE_BLOCKS 块)" || bad "内存树($MEM_BLOCKS) ≠ 磁盘($FILE_BLOCKS) → 内存被污染, 重启服务可恢复"
NAVP=$(get /nav-path); NP=$(jget "$NAVP" "'ok' if d.get('ok') else 'bad'")
[ "$NP" = "ok" ] && ok "/nav-path 可用" || bad "/nav-path 异常"

# ── L4 手势行为 (超时舍弃) ───────────────────────────────────────────────────
c_head "L4 手势行为"
mv U >/dev/null; E=$(mv U | python3 -c "import json,sys;print(json.load(sys.stdin).get('event'))")
[ "$E" = "face" ] && ok "两动选面 (U U → face)" || bad "两动选面异常: $E"
mv "U'" >/dev/null; E=$(mv U | python3 -c "import json,sys;print(json.load(sys.stdin).get('event'))")
[ "$E" = "block" ] && ok "选面后再两动选块 (block)" || bad "选块异常: $E"
mv U >/dev/null; sleep 3.6; E=$(mv U | python3 -c "import json,sys;print(json.load(sys.stdin).get('event'))")
[ "$E" = "part1" ] && ok "半截超时丢弃 (等 3.6s 后回到 part1)" || bad "超时舍弃失效: $E (应 part1)"
sleep 3.2; UNDO=0
for i in 1 2 3 4; do E=$(mv "D'" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('event'))"); [ "$E" = "undo" ] && UNDO=1; done
[ "$UNDO" = "0" ] && ok "D'×4 撤回已停用 (无 undo)" || bad "D'×4 仍在撤回 (应停用)"
mv U >/dev/null; mv U >/dev/null
R=$(post /nav-enter '{"face":"U","block":1,"mode":"select"}')
E=$(jget "$R" "d.get('event')")
[ "$E" = "select" ] && ok "点方块只选中 (/nav-enter mode=select)" || bad "点击选择异常: $E"

# ── L5/L6: 缓冲区工作区 (所有写操作都在临时缓冲区里做, 不碰主树) ────────────
c_head "L5 缓冲区写块 (临时缓冲区, 不碰主树)"
TN="__gate_$(date +%s)"
CR=$(post /api/files/tree-create "{\"name\":\"$TN\"}"); TF=$(jget "$CR" "d.get('file') or ''")
[ -n "$TF" ] && ok "新建临时树文件 ($TF)" || bad "新建文件失败"
post /api/trees/open '{"slot":2}' >/dev/null
post /api/trees/import "{\"file\":\"$TF\"}" >/dev/null
SRC=$(get /api/trees | python3 -c "import json,sys;d=json.load(sys.stdin);print([(s.get('source') or '') for s in d['slots'] if s['slot']==2][0])")
[ -n "$SRC" ] && ok "导入到槽2 (source=$SRC)" || bad "导入后槽2 无来源文件"
AC=$(get /api/trees | python3 -c "import json,sys;print(json.load(sys.stdin).get('activeSlot'))")
[ "$AC" = "2" ] && ok "当前活动槽 = 2" || bad "活动槽=$AC 应为 2"
post /cube-set '{"atCursor":true,"slot":{"type":"text","label":"__gate__","dot":"green"}}' >/dev/null
GOT=$(get /cube-tree | python3 -c "import json,sys;d=json.load(sys.stdin);s=(d['tree']['faces']['U'] or [])[0] or {};print((s.get('label') or '')+'/'+(s.get('dot') or ''))")
[ "$GOT" = "__gate__/green" ] && ok "atCursor 写块 + dot 持久化" || bad "写块/dot 异常: $GOT"
post /cube-set '{"atCursor":true,"slot":{"type":"text","label":"__gate2__"}}' >/dev/null
GOT2=$(get /cube-tree | python3 -c "import json,sys;d=json.load(sys.stdin);s=(d['tree']['faces']['U'] or [])[0] or {};print(s.get('dot') or 'NONE')")
[ "$GOT2" = "green" ] && ok "未传 dot 时保留原值 (继承)" || bad "dot 被清掉: $GOT2"
post /cube-set '{"atCursor":true,"slot":{"label":"__gate2__","dot":""}}' >/dev/null
GOT3=$(get /cube-tree | python3 -c "import json,sys;d=json.load(sys.stdin);s=(d['tree']['faces']['U'] or [])[0] or {};print(s.get('dot') or 'CLEARED')")
[ "$GOT3" = "CLEARED" ] && ok "显式 dot:'' 可清除" || bad "清 dot 失败: $GOT3"

c_head "L6 导出/删除闭环"
N0=$(ls exports/*.json 2>/dev/null | wc -l)
post /api/trees/export '{}' >/dev/null
N1=$(ls exports/*.json 2>/dev/null | wc -l)
grep -q "__gate2__" "$TF" 2>/dev/null && ok "导出 = 写回来源文件 (内容落盘)" || bad "导出未写回来源文件"
[ "$N0" = "$N1" ] && ok "导出未新建文件 (exports 数量不变)" || bad "导出新建了 $((N1-N0)) 个文件"
post /api/files/tree-delete "{\"file\":\"$TF\"}" >/dev/null
[ ! -f "$TF" ] && ok "删除 = 移入回收站 (源文件消失)" || bad "删除后源文件仍在"
ls exports/.trash/*"$TN"* >/dev/null 2>&1 && ok "回收站有副本 (可恢复)" || warn "回收站未找到副本"
ls exports/.trash/*"$TN"* 2>/dev/null | while read f; do rm -f "$f"; done
post /api/trees/close '{"slot":2}' >/dev/null
post /api/trees/open '{"slot":1}' >/dev/null
AS=$(get /api/trees | python3 -c "import json,sys;print(json.load(sys.stdin).get('activeSlot'))")
[ "$AS" = "1" ] && ok "回到主树槽 1" || bad "activeSlot=$AS 应为 1"
post /nav-reset '{}' >/dev/null && ok "导航复位" || bad "/nav-reset 失败"
MEM2=$(get /cube-tree | python3 -c "import json,sys
d=json.load(sys.stdin)
def cnt(n):
    c=0
    for f,v in (n.get('faces') or {}).items():
        for s in v or []:
            if s and (s.get('label') or s.get('action') or s.get('sub')):
                c+=1
                if s.get('sub'): c+=cnt(s['sub'])
    return c
print(cnt(d['tree']))")
[ "$MEM2" = "$FILE_BLOCKS" ] && ok "主树全程未被改动 (仍是 $FILE_BLOCKS 块)" || bad "主树被改动: $MEM2 ≠ $FILE_BLOCKS"

# ── L7 数据卫生 ──────────────────────────────────────────────────────────────
c_head "L7 数据卫生"
BAD=$(python3 - <<'PY'
import json,re
t=json.load(open('cube-tree.json'))['tree']
pat=re.compile(r'__gate|__UI|AAA_ONLY|SEVEN|__BUF_ONLY__|TESTNAME|子体甲|子体丙|子体丁|子体戊|GATE_IMPORT')
n=0
def walk(node):
    global n
    for f,v in (node.get('faces') or {}).items():
        for s in v or []:
            if not s: continue
            for k in ('label','action'):
                if s.get(k) and pat.search(str(s[k])): n+=1
            if s.get('sub'): walk(s['sub'])
walk(t); print(n)
PY
)
[ "$BAD" = "0" ] && ok "主树无测试残留标记" || bad "主树含 $BAD 处测试残留"
[ -d buffers-cache ] && ok "缓冲区缓存目录存在" || warn "buffers-cache 不存在 (首次运行正常)"
grep -q "enabled_layouts || \[\]" ~/.local/share/terminal-browser/app/cli/dist/main.js 2>/dev/null \
  && ok "terminal-browser kitty0.21 兼容补丁在位" || warn "terminal-browser 未打补丁 (非必需)"
grep -qE "allow_remote_control|listen_on" ~/.config/kitty/kitty.conf 2>/dev/null \
  && ok "kitty remote control 已配置" || warn "kitty.conf 未配 remote control (terminal-browser 需要)"
# 🖥 最小浏览器 (binder-browser)
ck "selfheal.js 语法" node --check lib/binder/selfheal.js
grep -q "selfheal.js" binder.html && ok "页面已加载自愈看门狗 (selfheal)" || bad "binder.html 未引入 selfheal.js"
grep -q "cube3dReconnectWS" lib/binder/cube3d.js && ok "WS 可手动重建 (cube3dReconnectWS)" || bad "缺 WS 重建接口"
grep -q "__cubeWsState" lib/binder/cube3d.js && ok "WS 状态可读 (__cubeWsState)" || bad "缺 WS 状态接口"
grep -q "background-timer-throttling" tools/binder-browser.sh && ok "最小浏览器已禁用后台节流" || warn "最小浏览器未禁用后台节流"
ck "最小浏览器脚本语法" bash -n tools/binder-browser.sh
if [ -x tools/binder-browser.sh ]; then
  CMDLINE=$(tools/binder-browser.sh --print 2>/dev/null)
  case "$CMDLINE" in
    *--app=*binder.html*) ok "最小浏览器可用 (app 模式 + 独立 profile)" ;;
    *) bad "最小浏览器 --print 异常: ${CMDLINE:-空}" ;;
  esac
  case "$CMDLINE" in
    *--user-data-dir=*binder-browser-profile*) ok "使用独立 profile (与日常浏览器隔离)" ;;
    *) warn "最小浏览器未使用专用 profile" ;;
  esac
else
  bad "tools/binder-browser.sh 不可执行"
fi
[ -f ~/.local/share/applications/gan3d-binder.desktop ] && ok "桌面入口已安装 (魔方键盘 最小浏览器)" || warn "未安装桌面入口"
grep -q "binder-browser.sh" 启动魔方键盘.sh && ok "启动脚本已接入最小浏览器" || warn "启动脚本仍用普通 Chrome"

# ── 汇总 ─────────────────────────────────────────────────────────────────────
printf '\n\033[1m════════ 门禁结果 ════════\033[0m\n'
printf '  通过 %d   失败 %d   警告 %d\n' "$PASS" "$FAIL" "$WARN"
if [ $FAIL -gt 0 ]; then printf '\033[0;31m失败项:\033[0m\n'; for f in "${FAILED[@]}"; do printf '  - %s\n' "$f"; done; echo; exit 1; fi
printf '\033[0;32m全部通过 ✅\033[0m\n'; exit 0
