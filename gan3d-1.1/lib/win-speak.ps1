# ════════════════════════════════════════════════════════════
# win-speak.ps1 — 语音朗读 (对应 espeak-ng; 用 Windows 自带 TTS)
# 参数: -B64 <UTF-8 base64 文本>
# ════════════════════════════════════════════════════════════
param([string]$B64 = '')
$ErrorActionPreference = 'SilentlyContinue'
try {
    $text = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($B64))
    if (-not $text) { exit 0 }
    Add-Type -AssemblyName System.Speech
    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
    # 优先中文嗓音; 没有就用默认嗓音 (英文引擎读中文多半无声/字母化, 尽力而为)
    $zh = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1
    if ($zh) { $s.SelectVoice($zh.VoiceInfo.Name) }
    $s.Rate = 2
    $s.Speak($text)
    $s.Dispose()
} catch { exit 1 }
