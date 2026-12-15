# ════════════════════════════════════════════════════════════
# win-activate.ps1 — 激活窗口 (对应 xdotool windowactivate)
# 参数:
#   -Hwnd <十进制HWND>          按 HWND 激活 (/window-activate)
#   -Names <proc1,proc2,...>    按进程名找主窗口激活 (activateWindowBy 类型)
#   -PrintTitle                 仅打印前台窗口标题 (activeChromeTitle)
# ════════════════════════════════════════════════════════════
param([string]$Hwnd = '', [string]$Names = '', [switch]$PrintTitle)
$ErrorActionPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class WinAct {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern int GetWindowTextW(IntPtr hWnd, System.Text.StringBuilder s, int n);
    public static string Title(IntPtr h) { var sb = new System.Text.StringBuilder(512); GetWindowTextW(h, sb, 512); return sb.ToString(); }
}
'@

if ($PrintTitle) {
    $t = [WinAct]::Title([WinAct]::GetForegroundWindow())
    Write-Output $t
    exit 0
}

$target = [IntPtr]::Zero
if ($Hwnd) {
    $target = [IntPtr][Int64]$Hwnd
} elseif ($Names) {
    # 取最后一个有主窗口的匹配进程 (通常是最新打开的, 与 xdotool 版一致)
    foreach ($nm in ($Names -split ',')) {
        $procs = @(Get-Process -Name $nm.Trim() -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
        if ($procs.Count -gt 0) {
            $target = $procs[-1].MainWindowHandle
            Write-Output ("NAME " + $nm.Trim() + " HWND " + $target.ToInt64())
            break
        }
    }
    if ($target -eq [IntPtr]::Zero) { Write-Output 'NOTFOUND'; exit 2 }
}
if ($target -eq [IntPtr]::Zero) { Write-Output 'NOTFOUND'; exit 2 }

[WinAct]::ShowWindow($target, 9) | Out-Null           # SW_RESTORE (最小化先还原)
[WinAct]::keybd_event(18, 0, 0, [UIntPtr]::Zero)      # ALT down/up 技巧绕过前台锁
[WinAct]::keybd_event(18, 0, 2, [UIntPtr]::Zero)
$ok = [WinAct]::SetForegroundWindow($target)
Write-Output ("OK " + $(if ($ok) { 1 } else { 0 }))
exit 0
