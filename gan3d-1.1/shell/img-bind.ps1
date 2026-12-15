# 🖼 把图库里的图片绑定到指定方块 (或用当前导航选中的方块)
#   用法: img-bind.ps1 <image-id> [face] [block]
param([string]$Id, [string]$Face, [int]$Block = 0)
if (-not $Id) { Write-Output '用法: img-bind.ps1 <image-id> [face] [block]'; exit 1 }
$obj = @{ id = $Id }
if ($Face -and $Block -gt 0) {
    $obj.path = @(@{ face = $Face; block = $Block })
} else {
    $nav = Invoke-RestMethod -Uri 'http://localhost:8765/nav-path' -Method Get
    $obj.path = @(@{ face = $nav.nav.face; block = [int]$nav.nav.selected })
}
$body = $obj | ConvertTo-Json -Compress
try { Invoke-RestMethod -Uri 'http://localhost:8765/api/image/bind' -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) | ConvertTo-Json -Compress } catch { Write-Output $_.Exception.Message }
