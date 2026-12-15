# 🖼📸 截屏 → 直接进图库 (可在方块上一键显示当前屏幕)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:USERPROFILE 'Pictures'
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
$out = Join-Path $dir ("cube-shot-{0}.png" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
& powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PSScriptRoot\..\lib\win-shot.ps1" -Out $out
if (-not (Test-Path $out)) { Write-Output '无截图工具'; exit 1 }
$body = @{ from = $out } | ConvertTo-Json -Compress
try { Invoke-RestMethod -Uri 'http://localhost:8765/api/image/import' -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) | ConvertTo-Json -Compress } catch { Write-Output $_.Exception.Message }
