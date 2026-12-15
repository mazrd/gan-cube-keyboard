# 🖼 把一张图片加入方块图库并可选绑定到当前方块
#   用法: img-show.ps1 <图片路径> [id]
param([string]$Img, [string]$Id = '')
if (-not $Img -or -not (Test-Path $Img)) { Write-Output '用法: img-show.ps1 <图片路径> [id]'; exit 1 }
$obj = @{ from = $Img }
if ($Id) { $obj.id = $Id }
$body = $obj | ConvertTo-Json -Compress
try { Invoke-RestMethod -Uri 'http://localhost:8765/api/image/import' -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) | ConvertTo-Json -Compress } catch { Write-Output $_.Exception.Message }
