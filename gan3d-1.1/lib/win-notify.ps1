# ════════════════════════════════════════════════════════════
# win-notify.ps1 — 桌面通知 (对应 notify-send; 气泡托盘)
# 参数: -TitleB64 <标题b64> -MsgB64 <正文b64>
# ════════════════════════════════════════════════════════════
param([string]$TitleB64 = '', [string]$MsgB64 = '')
$ErrorActionPreference = 'SilentlyContinue'
try {
    $dec = { param($b) [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b)) }
    $title = & $dec $TitleB64; if (-not $title) { $title = 'GAN 魔方键盘' }
    $msg = & $dec $MsgB64; if (-not $msg) { $msg = (Get-Date -Format 'HH:mm:ss') }
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $n = New-Object System.Windows.Forms.NotifyIcon
    $n.Icon = [System.Drawing.SystemIcons]::Information
    $n.Visible = $true
    $n.ShowBalloonTip(3000, $title, $msg, [System.Windows.Forms.ToolTipIcon]::Info)
    Start-Sleep -Milliseconds 3500
    $n.Visible = $false; $n.Dispose()
} catch { exit 1 }
