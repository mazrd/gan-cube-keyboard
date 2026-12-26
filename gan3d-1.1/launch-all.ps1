# ============================================================
#  GAN 魔方键盘 —— 一键启动 (server + BLE + 后台管理 + 系统浮窗)
#  幂等: 已经在运行的组件只报告, 不重启 (不会杀掉正在用的服务)
#  用法: powershell -NoProfile -ExecutionPolicy Bypass -File launch-all.ps1 [-NoBrowser]
# ============================================================
param([switch]$NoBrowser)
$ErrorActionPreference = 'SilentlyContinue'
$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Dir
$Node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $Node) { $Node = 'C:\Program Files\nodejs\node.exe' }
$Py = $env:GAN_PYTHON
if (-not $Py) { $Py = 'C:\Python314\python.exe' }
if (-not (Test-Path $Py)) { $Py = (Get-Command python -ErrorAction SilentlyContinue).Source }
$Tmp = $env:TEMP

function Test-Port([int]$p) {
    try {
        $c = New-Object System.Net.Sockets.TcpClient
        $ar = $c.BeginConnect('127.0.0.1', $p, $null, $null)
        $ok = $ar.AsyncWaitHandle.WaitOne(400) -and $c.Connected
        $c.Close()
        return $ok
    } catch { return $false }
}
function Wait-Port([int]$p, [int]$sec) {
    $n = [int]($sec * 4)
    for ($i = 0; $i -lt $n; $i++) { if (Test-Port $p) { return $true }; Start-Sleep -Milliseconds 250 }
    return $false
}
function Ok($m) { Write-Host "  [OK] $m" -ForegroundColor Green }
function Info($m) { Write-Host "  [..] $m" -ForegroundColor Cyan }
function Bad($m) { Write-Host "  [!!] $m" -ForegroundColor Red }

Write-Host "=== GAN 魔方键盘 启动 (全组件) ==="

# 1) server (8765)
if (Test-Port 8765) { Ok "server 已在运行 (8765)" }
else {
    Info "启动 server.js ..."
    Start-Process -FilePath $Node -ArgumentList @("$Dir\server.js") -WorkingDirectory $Dir -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $Tmp 'gan3d-server.log') -RedirectStandardError (Join-Path $Tmp 'gan3d-server.err.log') | Out-Null
    if (Wait-Port 8765 15) { Ok "server 已启动 (8765)" } else { Bad "server 未响应 (查看 %TEMP%\gan3d-server.log)" }
}

# 2) BLE bridge
$bleProc = Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -like '*gan-ble.py*' }
if ($bleProc) { Ok "BLE 桥已在运行 (PID $($bleProc[0].ProcessId))" }
else {
    $mac = ''
    try { $mac = (Get-Content (Join-Path $Dir 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json).mac } catch {}
    Info "启动 gan-ble.py (MAC: $mac) ..."
    $a = @('-u', (Join-Path $Dir 'gan-ble.py'))
    if ($mac) { $a += $mac }
    Start-Process -FilePath $Py -ArgumentList $a -WorkingDirectory $Dir -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $Tmp 'gan-ble.log') -RedirectStandardError (Join-Path $Tmp 'gan-ble.err.log') | Out-Null
    Start-Sleep -Seconds 2
    Ok "BLE 桥已启动 (稍后自动连接魔方)"
}

# 3) admin panel (8766)
if (Test-Port 8766) { Ok "后台管理 已在运行 (8766)" }
else {
    Info "启动 admin_panel.py ..."
    Start-Process -FilePath $Py -ArgumentList @('-u', (Join-Path $Dir 'admin_panel.py')) -WorkingDirectory $Dir -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $Tmp 'gan3d-admin.log') -RedirectStandardError (Join-Path $Tmp 'gan3d-admin.err.log') | Out-Null
    if (Wait-Port 8766 10) { Ok "后台管理 已启动 (http://127.0.0.1:8766/)" } else { Bad "后台管理 未响应" }
}

# 4) system overlay (Electron, 8767) — 由后台管理的 overlaywin-start 拉起
if (-not (Test-Port 8767)) {
    Info "启动 系统悬浮窗 (Electron) ..."
    try { Invoke-RestMethod -Uri 'http://127.0.0.1:8766/api/action' -Method Post -ContentType 'application/json' -Body '{"action":"overlaywin-start"}' -TimeoutSec 8 | Out-Null } catch {}
    if (Wait-Port 8767 15) { Ok "系统悬浮窗 已启动 (8767)" } else { Bad "系统悬浮窗 未响应" }
} else { Ok "系统悬浮窗 已在运行 (8767)" }

# 4b) 浮窗重启后默认是隐藏的 → 显示出来
try {
    $s = Invoke-RestMethod -Uri 'http://127.0.0.1:8767/state' -TimeoutSec 2
    if ($s -and ($s.visible -eq $false)) {
        Invoke-RestMethod -Uri 'http://127.0.0.1:8767/show' -Method Post -TimeoutSec 3 | Out-Null
        Ok "已显示 系统悬浮窗"
    }
} catch {}

# 5) open the 3D page
if (-not $NoBrowser) { Start-Process 'http://127.0.0.1:8765/binder.html' }

Write-Host "---------------------------------------------------"
Info "3D 页面:  http://127.0.0.1:8765/binder.html"
Info "后台管理: http://127.0.0.1:8766/"
Write-Host "=== 启动完成 ==="
