# ══════════════════════════════════════════════════
#  GAN 魔方键盘 — 一键启动 (Windows)
#  特性: 彻底清理旧进程 + 端口占用强杀 + 启动失败自检
#  用法: powershell -ExecutionPolicy Bypass -File 启动魔方键盘.ps1 [MAC]
# ══════════════════════════════════════════════════
param([string]$Mac = '')
$ErrorActionPreference = 'SilentlyContinue'
$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Dir
$Port = 8765
$NodeBin = (Get-Command node -ErrorAction SilentlyContinue).Source
$PyBin = if ($env:GAN_PYTHON) { $env:GAN_PYTHON } else { (Get-Command python -ErrorAction SilentlyContinue).Source }
$LogSrv = Join-Path $env:TEMP 'gan-server.log'
$LogBle = Join-Path $env:TEMP 'gan-ble.log'

function Ok($m)   { Write-Host "  ✓ $m" -ForegroundColor Green }
function Fail($m) { Write-Host "  ✗ $m" -ForegroundColor Red }
function Info($m) { Write-Host "  · $m" -ForegroundColor Cyan }

Write-Host "╔══════════════════════════════════════════╗"
Write-Host "║     GAN 魔方键盘 启动中… (Windows)      ║"
Write-Host "╚══════════════════════════════════════════╝"
Write-Host ""

if (-not $NodeBin) { Fail "未找到 node — 请先安装 Node.js"; exit 1 }
if (-not $PyBin)   { Fail "未找到 python — 请先安装 Python 3 (并 pip install bleak)"; exit 1 }

# ────────────────────────────────────────────
# 1) 彻底清理旧进程 + 端口强杀
# ────────────────────────────────────────────
Info "清理旧进程…"
Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -like '*gan-ble.py*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -like ("*" + $Dir + "*server.js*") -or $_.CommandLine -like '*parse-move-helper.js*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
function Kill-Port([int]$p) {
    Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique |
        ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
}
Kill-Port $Port
$PortFree = $false
foreach ($i in 1..10) {
    if (-not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) { $PortFree = $true; break }
    Kill-Port $Port
    Start-Sleep -Milliseconds 500
}
if ($PortFree) { Ok "旧进程已清理, 端口 $Port 已释放" }
else { Fail "端口 $Port 仍被占用! 请手动检查: netstat -ano | findstr $Port"; exit 1 }

'' | Out-File $LogSrv -Encoding utf8
'' | Out-File $LogBle -Encoding utf8

# ────────────────────────────────────────────
# 2) 启动 server.js (后台 + 自检)
# ────────────────────────────────────────────
Info "启动 server.js…"
$proc = Start-Process -FilePath $NodeBin -ArgumentList ('"' + (Join-Path $Dir 'server.js') + '"') `
    -WorkingDirectory $Dir -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $LogSrv -RedirectStandardError "$env:TEMP\gan-server.err.log"

Start-Sleep 2
if ($proc.HasExited) { Fail "server 进程启动后立即退出:"; Get-Content $LogSrv -Tail 8; Get-Content "$env:TEMP\gan-server.err.log" -Tail 8; exit 1 }

$Ready = $false
foreach ($i in 1..20) {
    # 原生 TCP 探测 (PS5.1 的 Invoke-WebRequest 会卡在系统代理自动检测上)
    try {
        $tcp = New-Object Net.Sockets.TcpClient
        $iar = $tcp.BeginConnect('127.0.0.1', $Port, $null, $null)
        if ($iar.AsyncWaitHandle.WaitOne(1000) -and $tcp.Connected) { $Ready = $true }
        $tcp.Close()
    } catch {}
    if ($Ready) { break }
    if ($proc.HasExited) { Fail "server 进程中途退出:"; Get-Content $LogSrv -Tail 8; Get-Content "$env:TEMP\gan-server.err.log" -Tail 8; exit 1 }
    Start-Sleep 1
}
if ($Ready) { Ok "server.js 就绪 → http://localhost:$Port (PID $($proc.Id))" }
else { Fail "server 未响应 (查看 $LogSrv)"; Get-Content $LogSrv -Tail 8; exit 1 }

# ────────────────────────────────────────────
# 3) 启动 BLE 魔方连接 (cwd 必须是 $Dir, helper 依赖相对路径)
# ────────────────────────────────────────────
if (-not $Mac) { $Mac = (try { (Get-Content (Join-Path $Dir 'config.json') -Raw | ConvertFrom-Json).mac } catch { '' }) }
Info "启动 BLE 魔方连接 (MAC: $Mac)…"
$bleArgs = @('-u', ('"' + (Join-Path $Dir 'gan-ble.py') + '"')); if ($Mac) { $bleArgs += $Mac }
  $bleProc = Start-Process -FilePath $PyBin -ArgumentList $bleArgs `
    -WorkingDirectory $Dir -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $LogBle -RedirectStandardError "$env:TEMP\gan-ble.err.log"

Start-Sleep 2
if ($bleProc.HasExited) { Fail "BLE 进程启动后立即退出:"; Get-Content $LogBle -Tail 8; Get-Content "$env:TEMP\gan-ble.err.log" -Tail 8; exit 1 }

$BleOk = $false
foreach ($i in 1..15) {
    try {
        if ((Get-Content $LogBle -Raw -ErrorAction SilentlyContinue) -match 'Connected!') { $BleOk = $true; break }
    } catch {}
    if ($bleProc.HasExited) { Fail "BLE 进程中途退出:"; Get-Content $LogBle -Tail 8; Get-Content "$env:TEMP\gan-ble.err.log" -Tail 8; exit 1 }
    Start-Sleep 1
}
if ($BleOk) { Ok "魔方 BLE 已连接" } else { Info "魔方 BLE 连接中… (确认魔方已开机; 稍后自动重试)" }

# ────────────────────────────────────────────
# 4) 打开浏览器
# ────────────────────────────────────────────
Start-Process "http://localhost:$Port/binder.html"
Ok "已打开控制页面"

Write-Host ""
Write-Host "──────────────────────────────────────────"
Ok "GAN 魔方键盘已就绪"
Write-Host "  停止: $Dir\停止魔方键盘.bat"
Write-Host "  日志: $LogSrv · $LogBle"
Write-Host "──────────────────────────────────────────"
