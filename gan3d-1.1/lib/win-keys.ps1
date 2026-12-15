# ════════════════════════════════════════════════════════════
# win-keys.ps1 — GAN 魔方键盘 Windows 按键桥 (常驻 PowerShell)
# 用法: powershell -NoProfile -NonInteractive -Command -
#   首行:  . 'C:\...\lib\win-keys.ps1'
#   之后:  GT <base64-utf8>   → 输入文本 (SendInput Unicode, 中文可用)
#          GK ctrl+alt+n      → 组合键/单键 (keybd_event, 支持 Win 键)
# 对应 Linux 端的常驻 xdotool 连接 (key-executor.js xStream)
# ════════════════════════════════════════════════════════════
$ErrorActionPreference = 'SilentlyContinue'
try { [Console]::InputEncoding = [System.Text.Encoding]::UTF8 } catch {}
Add-Type -AssemblyName System.Windows.Forms

if (-not ('Kbd' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class Kbd {
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
}
'@
}

# ── ⌨ Unicode 文本注入 (SendInput + KEYEVENTF_UNICODE) ──
#    SendKeys 只认 ASCII 可见键, 中文/emoji 会被静默丢弃 → 改用 SendInput 逐字符注入。
if (-not ('UniType' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class UniType {
    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)]
    public struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }
    [StructLayout(LayoutKind.Explicit)]
    public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public HARDWAREINPUT hi; }
    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT { public uint type; public InputUnion u; }
    [DllImport("user32.dll", SetLastError=true)]
    public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    const uint KEYEVENTF_UNICODE = 0x0004;
    const uint KEYEVENTF_KEYUP = 0x0002;
    public static int LastError = 0;
    public static long Failed = 0;
    public static int StructSize() { return Marshal.SizeOf(typeof(INPUT)); }
    static void SendOne(INPUT[] a) {
        if (SendInput(1, a, Marshal.SizeOf(typeof(INPUT))) == 0) {
            Failed++;
            LastError = Marshal.GetLastWin32Error();
        }
    }
    public static void SendText(string s) {
        if (String.IsNullOrEmpty(s)) return;
        int i = 0;
        foreach (char ch in s) {
            if (ch == '\r') continue;
            if (ch == '\n') { SendVk(0x0D); i++; continue; }
            if (ch == '\t') { SendVk(0x09); i++; continue; }
            INPUT[] a = new INPUT[1];
            a[0].type = 1;
            a[0].u.ki.wVk = 0;
            a[0].u.ki.wScan = (ushort)ch;
            a[0].u.ki.dwFlags = KEYEVENTF_UNICODE;
            SendOne(a);
            a[0].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
            SendOne(a);
            i++;
            if (i % 50 == 0) System.Threading.Thread.Sleep(8);
        }
    }
    public static void SendVk(ushort vk) {
        INPUT[] a = new INPUT[1];
        a[0].type = 1;
        a[0].u.ki.wVk = vk;
        a[0].u.ki.wScan = 0;
        a[0].u.ki.dwFlags = 0;
        SendOne(a);
        a[0].u.ki.dwFlags = KEYEVENTF_KEYUP;
        SendOne(a);
    }
}
'@
}
try { [Console]::Error.WriteLine('[UNIBRIDGE] UniType ready, INPUT size=' + [UniType]::StructSize()); }
catch { [Console]::Error.WriteLine('[UNIBRIDGE] UniType 不可用: ' + $_.Exception.Message); }

# ── 🖱 鼠标注入 (user32 mouse_event; 标志: MOVE=1 LD=2 LU=4 RD=8 RU=16 MD=32 MU=64 WHEEL=2048) ──
if (-not ('Mouse' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class Mouse {
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);
}
'@
}
# MM dx dy — 光标相对移动
function MM([int]$dx, [int]$dy) {
    [Mouse]::mouse_event(1, $dx, $dy, 0, [UIntPtr]::Zero)
}
# MA nx ny — 光标绝对定位 (0..65535 归一化主屏; 绕过指针加速度, 陀螺仪位置模式用)
function MA([int]$nx, [int]$ny) {
    if ($nx -lt 0) { $nx = 0 }; if ($nx -gt 65535) { $nx = 65535 }
    if ($ny -lt 0) { $ny = 0 }; if ($ny -gt 65535) { $ny = 65535 }
    [Mouse]::mouse_event(0x8001, $nx, $ny, 0, [UIntPtr]::Zero)
}
# MC b — 点击 (1=左 2=右 3=中)
function MC([int]$b) {
    if ($b -eq 2) { [Mouse]::mouse_event(8,0,0,0,[UIntPtr]::Zero); [Mouse]::mouse_event(16,0,0,0,[UIntPtr]::Zero) }
    elseif ($b -eq 3) { [Mouse]::mouse_event(32,0,0,0,[UIntPtr]::Zero); [Mouse]::mouse_event(64,0,0,0,[UIntPtr]::Zero) }
    else { [Mouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [Mouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero) }
}
# WH d — 滚轮 (正=上 负=下, 1 格=120)
function WH([int]$d) {
    [Mouse]::mouse_event(2048, 0, 0, ($d * 120), [UIntPtr]::Zero)
}

# ── 虚拟键码表 (X keysym 名 → VK; PS 哈希键不区分大小写 → 首见即收, 防重复键) ──
$GK_VK = @{}
foreach ($pair in @(
    'Return=13','Enter=13','Esc=27','Escape=27','Tab=9','BackSpace=8',
    'Delete=46','Del=46','Insert=45','Ins=45',
    'Left=37','Up=38','Right=39','Down=40','Home=36','End=35',
    'Page_Up=33','Prior=33','Page_Down=34','Next=34','Space=32',
    'Caps_Lock=20','Num_Lock=144','Scroll_Lock=145','Pause=19','Print=42',
    'Shift_L=160','Shift_R=161','Control_L=162','Control_R=163','Alt_L=164','Alt_R=165',
    'Meta_L=91','Meta_R=92','Super_L=91','Super_R=92'
)) {
    $k, $v = $pair -split '='
    if (-not $GK_VK.ContainsKey($k)) { $GK_VK[$k] = [int]$v }
}
$GK_MODVK = @{}
foreach ($pair in @('ctrl=17','control=17','alt=18','shift=16','super=91','win=91','meta=91')) {
    $k, $v = $pair -split '='
    if (-not $GK_MODVK.ContainsKey($k)) { $GK_MODVK[$k] = [int]$v }
}

# GK <spec> — spec: "ctrl+alt+n" / "Return" / "super+d" / "F5" / "Page_Up" / "ctrl+slash"
function GK([string]$spec) {
    if (-not $spec) { return }
    $parts = @($spec -split '\+')
    $mainName = [string]$parts[-1]
    $mods = @()
    if ($parts.Count -gt 1) { $mods = $parts[0..($parts.Count-2)] }

    $vk = 0
    if ($mainName -match '^F([1-9]|1[0-9]|2[0-4])$') {
        $vk = 0x70 + ([int]$Matches[1]) - 1
    } elseif ($GK_VK.ContainsKey($mainName)) {
        $vk = $GK_VK[$mainName]
    } elseif ($mainName.Length -eq 1) {
        $c = $mainName[0]
        if ($c -ge 'a' -and $c -le 'z') { $vk = [int][char]([string]$c).ToUpperInvariant() }
        elseif ($c -ge 'A' -and $c -le 'Z') { $vk = [int]$c }
        elseif ($c -ge '0' -and $c -le '9') { $vk = [int]$c }
    }

    if ($vk -gt 0) {
        # 修饰键按下 → 主键 → 主键释放 → 修饰键释放 (keybd_event 全键支持, 含 Win)
        $downMods = @()
        foreach ($m in $mods) {
            $mv = $GK_MODVK[[string]$m]
            if ($mv) { [Kbd]::keybd_event([byte]$mv, 0, 0, [UIntPtr]::Zero); $downMods += $mv }
        }
        [Kbd]::keybd_event([byte]$vk, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 15
        [Kbd]::keybd_event([byte]$vk, 0, 2, [UIntPtr]::Zero)
        foreach ($mv in $downMods) { [Kbd]::keybd_event([byte]$mv, 0, 2, [UIntPtr]::Zero) }
    } else {
        # 标点/符号 → SendKeys (转义特殊字符; super 无 SendKeys 等价, 忽略)
        $sk = ''
        $modS = @{ ctrl='^'; control='^'; alt='%'; shift='+' }
        foreach ($m in $mods) { $sk += [string]$modS[[string]$m] }
        $e = $mainName -replace '([%+^~()\[\]{}])', '{$1}'
        [System.Windows.Forms.SendKeys]::SendWait($sk + $e)
    }
}

# GT <b64> — 输入文本 (UTF-8 base64; \n→{ENTER} \t→{TAB}; SendKeys 特殊字符转义)
function GT([string]$b64) {
    try {
        $s = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String([string]$b64))
        $before = [UniType]::Failed
        [UniType]::SendText($s)
        if ([UniType]::Failed -gt $before) {
            [Console]::Error.WriteLine('[UNIBRIDGE] SendInput 失败 ' + ([UniType]::Failed - $before) + ' 次 (总 ' + [UniType]::Failed + '), lastErr=' + [UniType]::LastError)
        }
    } catch {
        [Console]::Error.WriteLine('[UNIBRIDGE] GT 异常: ' + $_.Exception.Message)
    }
}

# GW <hwnd> — 激活窗口 (ALT 键技巧绕过前台锁 + SetForegroundWindow)
function GW([string]$hwnd) {
    try {
        $h = [IntPtr][Int64]$hwnd
        Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class WinF{[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr hWnd);[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr hWnd,int nCmdShow);}' -ErrorAction SilentlyContinue
        [WinF]::ShowWindow($h, 9) | Out-Null   # SW_RESTORE
        [Kbd]::keybd_event(18, 0, 0, [UIntPtr]::Zero)      # ALT down
        [Kbd]::keybd_event(18, 0, 2, [UIntPtr]::Zero)      # ALT up
        [WinF]::SetForegroundWindow($h) | Out-Null
    } catch {}
}
