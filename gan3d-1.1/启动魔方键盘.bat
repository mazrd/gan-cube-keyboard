@echo off
rem ====================================================
rem  GAN Cube Keyboard - one-click START (Windows entry)
rem  Usage: this.bat [MAC]   (ASCII-only on purpose)
rem  Runs the Chinese-named launcher .ps1 via char codes
rem  so the bat works under ANY console codepage.
rem ====================================================
setlocal
set "MAC=%~1"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f=Join-Path '%~dp0' (-join([char[]](0x542F,0x52A8,0x9B54,0x65B9,0x952E,0x76D8))+'.ps1'); & $f -Mac '%MAC%'"
pause
