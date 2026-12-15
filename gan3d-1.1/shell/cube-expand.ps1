# cube-expand.ps1 — 展开 3D 魔方树的一个方块 (CLI 版, 与 cube3d MCP 的 cube3d_resolve 等价)
# 用法:
#   powershell -File shell\cube-expand.ps1                  # 仓库根层
#   powershell -File shell\cube-expand.ps1 '仓库 › U2'      # 口语路径
#   powershell -File shell\cube-expand.ps1 'U2/F5'          # 面块路径
#   powershell -File shell\cube-expand.ps1 'U2' 3           # depth=3 递归
#   powershell -File shell\cube-expand.ps1 -Json 'U2'       # JSON 明细
param([string]$Raw = '', [int]$Depth = 1, [switch]$Json)
$Port = if ($env:CUBE_PORT) { $env:CUBE_PORT } else { 8765 }
$HostU = if ($env:CUBE_HOST) { $env:CUBE_HOST } else { '127.0.0.1' }
$Fmt = if ($Json) { 'json' } else { 'plain' }

# 归一化: 分隔符/口语根词 → 合法 U1..L9 段
$segs = ($Raw -split '[›»>,，、|/ ]+' | Where-Object { $_ -match '^[UDFBRLudfbrl][1-9]$' } |
    ForEach-Object { $_.ToUpper() })
$p = $segs -join '/'
$url = "http://${HostU}:${Port}/node?path=$([uri]::EscapeDataString($p))&depth=$Depth&format=$Fmt"
try {
    $out = Invoke-RestMethod -Uri $url -Method Get -TimeoutSec 6
    if ($Json) { $out | ConvertTo-Json -Depth 8 } else { $out }
} catch {
    Write-Output "✗ 无法连接 ${HostU}:${Port} — 魔方服务未启动? 先运行: 启动魔方键盘.bat"
    exit 1
}
