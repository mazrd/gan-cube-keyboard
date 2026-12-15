# ════════════════════════════════════════════════════════════
# win-enumwin.ps1 — 枚举桌面可见窗口 (对应 xdotool search --onlyvisible)
# 输出: 每行一个 JSON {id,name,cls,pid,active}  (id = HWND 十进制)
# 参数: -PidFilter <pid>  只列指定进程的窗口 (/children 等价)
# ════════════════════════════════════════════════════════════
param([string]$PidFilter = '')
$ErrorActionPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class WinEnum {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern int GetWindowTextW(IntPtr hWnd, [MarshalAs(UnmanagedType.LPWStr)] StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetWindowTextLengthW(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    public static List<long[]> Found = new List<long[]>();
    public static IntPtr Foreground = IntPtr.Zero;
    public static bool Collect(IntPtr h, IntPtr l) {
        if (!IsWindowVisible(h)) return true;
        if (GetWindowTextLengthW(h) <= 0) return true;
        var sb = new StringBuilder(512);
        GetWindowTextW(h, sb, sb.Capacity);
        if (String.IsNullOrEmpty(sb.ToString().Trim())) return true;
        uint pid = 0;
        GetWindowThreadProcessId(h, out pid);
        Found.Add(new long[2] { h.ToInt64(), (long)pid });
        return true;
    }
    public static void Run() {
        Foreground = GetForegroundWindow();
        Found.Clear();
        EnumWindows(Collect, IntPtr.Zero);
    }
}
'@

[WinEnum]::Run()
$fg = [WinEnum]::Foreground.ToInt64()
foreach ($pair in [WinEnum]::Found) {
    $h = $pair[0]; $p = $pair[1]
    if ($PidFilter -and ([string]$p -ne $PidFilter)) { continue }
    $w = Get-Process -Id $p -ErrorAction SilentlyContinue
    $cls = if ($w) { $w.ProcessName } else { '' }
    $sb = New-Object System.Text.StringBuilder 512
    [WinEnum]::GetWindowTextW([IntPtr]$h, $sb, 512) | Out-Null
    $name = $sb.ToString()
    if (-not $name -and $cls) { $name = $cls }
    if (-not $name) { continue }
    [PSCustomObject]@{ id = [string]$h; name = $name; cls = $cls; pid = [string]$p; active = ($h -eq $fg) } | ConvertTo-Json -Compress
}
