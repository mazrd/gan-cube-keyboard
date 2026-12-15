#!/usr/bin/env bash
# 🖼 把图库里的图片绑定到指定方块 (或用当前导航选中的方块)
#   用法: img-bind.sh <image-id> [face] [block]
ID="$1"; FACE="$2"; BLOCK="$3"
if [ -z "$ID" ]; then echo "用法: img-bind.sh <image-id> [face] [block]"; exit 1; fi
if [ -n "$FACE" ] && [ -n "$BLOCK" ]; then
  BODY=$(python3 -c "import json,sys;print(json.dumps({'id':sys.argv[1],'path':[{'face':sys.argv[2],'block':int(sys.argv[3])}]}))" "$ID" "$FACE" "$BLOCK")
else
  # 取当前导航选中方块
  NAV=$(curl -s http://localhost:8765/nav-path)
  BODY=$(python3 -c "
import json,sys
d=json.loads(sys.argv[1])['nav']
print(json.dumps({'id':sys.argv[2],'path':[{'face':d['face'],'block':d['selected']}]}))
" "$NAV" "$ID")
fi
curl -s -X POST http://localhost:8765/api/image/bind -H 'Content-Type: application/json' -d "$BODY"
echo
