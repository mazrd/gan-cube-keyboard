@echo off
rem ====================================================
rem  GAN Cube Keyboard - one-click STOP (Windows entry)
rem ====================================================
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f=Join-Path '%~dp0' (-join([char[]](0x505C,0x6B62,0x9B54,0x65B9,0x952E,0x76D8))+'.ps1'); & $f"
pause
