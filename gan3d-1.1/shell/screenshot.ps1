# 📸 截图到 图片 文件夹 (对应 screenshot.sh)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:USERPROFILE 'Pictures'
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
$out = Join-Path $dir ("cube-{0}.png" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
& powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PSScriptRoot\..\lib\win-shot.ps1" -Out $out
if (Test-Path $out) { Write-Output $out } else { Write-Output '无截图工具'; exit 1 }
