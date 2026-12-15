#!/usr/bin/env bash
# 📥 把 XLSX 导入魔方文件树 (等价于 树里执行 ⚙功能 › 📥 导入XLSX)
#   用法: ./导入XLSX.sh <文件.xlsx|裸文件名> [分组名]
#         · 裸文件名 (无 /) 会先在项目 xlsx/ 目录里找 (config.xlsxDir 可改)
#         · 分组名默认「表格」
set -e
F="${1:-}"; G="${2:-表格}"
if [ -z "$F" ]; then echo "用法: $0 <文件.xlsx> [分组名]"; exit 1; fi
case "$F" in */*) [ -f "$F" ] || { echo "✗ 文件不存在: $F"; exit 1; } ;; esac
BODY=$(python3 -c "import json,sys;print(json.dumps({'prompt':sys.argv[1],'group':sys.argv[2]},ensure_ascii=False))" "$F" "$G")
curl -s -X POST http://localhost:8765/api/file/import-xlsx -H 'Content-Type: application/json' -d "$BODY" \
  | python3 -c "
import json,sys
d=json.load(sys.stdin)
if d.get('error'): print('✗', d['error']); sys.exit(1)
print('✓ 已导入:', d['label'])
print('  工作表:', ', '.join(d.get('sheetNames') or []))
print('  规模:', d['sheets'], '表 /', d['rows'], '行 /', d['cells'], '格')
print('  文件:', d['file'], ' (已登记文件表, 分组「$G」)')
print('  用法: 魔方 → 文件树 → 📁 $G → 📂', d['label'], '→ RR\'1 挂到方块 / RR\'2 挂为可编辑新树')
"
