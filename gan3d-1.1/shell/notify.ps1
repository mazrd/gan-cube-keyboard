# 🔔 桌面通知 (Windows 气泡托盘; 对应 notify-send)
param([string]$Msg = '方块键盘')
$ErrorActionPreference = 'SilentlyContinue'
& powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PSScriptRoot\..\lib\win-notify.ps1" -TitleB64 ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("🤖 $Msg"))) -MsgB64 ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((Get-Date -Format 'HH:mm:ss'))))
