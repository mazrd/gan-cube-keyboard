#!/usr/bin/env bash
# 🖼 把一张图片加入方块图库并可选绑定到当前方块
#   用法: img-show.sh <图片路径> [id]
#   通过 API 导入: POST /api/image/import {from}
IMG="$1"; ID="${2:-}"
if [ -z "$IMG" ] || [ ! -f "$IMG" ]; then echo "用法: img-show.sh <图片路径> [id]"; exit 1; fi
BODY=$(python3 -c "import json,sys;print(json.dumps({'from':sys.argv[1],'id':sys.argv[2] or None}))" "$IMG" "$ID")
curl -s -X POST http://localhost:8765/api/image/import -H 'Content-Type: application/json' -d "$BODY"
echo
