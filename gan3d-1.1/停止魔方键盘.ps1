# ══════════════════════════════════════════════════
#  GAN 魔方键盘 — 一键停止 (Windows: 彻底清理进程 + 端口)
# ══════════════════════════════════════════════════
$ErrorActionPreference = 'SilentlyContinue'
$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Port = 8765
function Ok($m) { Write-Host "  ✓ $m" -ForegroundColor Green }

# a) 按本项目路径/命令行特征杀 (⚠ 只查 python.exe/node.exe — 防误杀恰好提到脚本名的包装进程)
Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -like '*gan-ble.py*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { ($_.CommandLine -like ("*" + $Dir + "*server.js*")) -or ($_.CommandLine -like '*parse-move-helper.js*') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# b) 按端口强杀
Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object { Stop-Process -Id $_ -Force }

# c) 确认端口已释放
Start-Sleep 1
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    Write-Host "  ✗ 端口 $Port 仍被占用:" -ForegroundColor Red
    Get-NetTCPConnection -LocalPort $Port -State Listen | Format-Table LocalAddress, LocalPort, OwningProcess
} else {
    Ok "GAN 魔方键盘已停止, 端口 $Port 已释放"
}
