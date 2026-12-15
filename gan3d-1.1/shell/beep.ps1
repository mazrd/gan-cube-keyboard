# 🔊 蜂鸣 (Windows: 系统提示音)
param([string]$Msg = '')
Add-Type -AssemblyName System.Media
[System.Media.SystemSounds]::Asterisk.Play()
Start-Sleep -Milliseconds 200
[console]::beep(880, 180)
