# 🗣 语音朗读 (Windows 自带 TTS; 与 lib/win-speak.ps1 同实现)
param([string]$Txt = '你好，方块键盘')
$ErrorActionPreference = 'SilentlyContinue'
try {
    Add-Type -AssemblyName System.Speech
    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
    $zh = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1
    if ($zh) { $s.SelectVoice($zh.VoiceInfo.Name) }
    $s.Rate = 2
    $s.Speak($Txt)
    $s.Dispose()
} catch { Write-Output $Txt }
