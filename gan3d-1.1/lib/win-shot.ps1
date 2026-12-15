# ════════════════════════════════════════════════════════════
# win-shot.ps1 — 截图 (对应 ImageMagick `import -window root`)
# 参数:
#   -Out <png路径>          输出文件
#   -W <宽> -H <高>         缩放到指定尺寸 (缺省全屏原始尺寸)
#   -Hwnd <十进制HWND>      截指定窗口 (PrintWindow; 缺省截全屏)
# ════════════════════════════════════════════════════════════
param([string]$Out = '', [int]$W = 0, [int]$H = 0, [string]$Hwnd = '')
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName System.Windows.Forms

    $bmp = $null
    if ($Hwnd) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class WinCap {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
}
'@
        $h = [IntPtr][Int64]$Hwnd
        $r = New-Object WinCap+RECT
        [WinCap]::GetWindowRect($h, [ref]$r) | Out-Null
        $w0 = [Math]::Max(1, $r.R - $r.L); $h0 = [Math]::Max(1, $r.B - $r.T)
        $bmp = New-Object System.Drawing.Bitmap($w0, $h0)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $hdc = $g.GetHdc()
        [WinCap]::PrintWindow($h, $hdc, 2) | Out-Null   # PW_RENDERFULLCONTENT (Chrome 等自绘窗口)
        $g.ReleaseHdc($hdc); $g.Dispose()
    } else {
        $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $bmp = New-Object System.Drawing.Bitmap($vs.Width, $vs.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($vs.X, $vs.Y, 0, 0, $bmp.Size)
        $g.Dispose()
    }

    if ($W -gt 0 -and $H -gt 0 -and ($W -ne $bmp.Width -or $H -ne $bmp.Height)) {
        $small = New-Object System.Drawing.Bitmap($W, $H)
        $g2 = [System.Drawing.Graphics]::FromImage($small)
        $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
        $g2.DrawImage($bmp, 0, 0, $W, $H)
        $g2.Dispose(); $bmp.Dispose(); $bmp = $small
    }
    $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Output "OK $Out"
    exit 0
} catch {
    Write-Output ("ERR " + $_.Exception.Message)
    exit 1
}
