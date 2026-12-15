# 📊 当前仓库状态摘要
$ErrorActionPreference = 'SilentlyContinue'
Set-Location (Join-Path $PSScriptRoot '..')
$branch = git rev-parse --abbrev-ref HEAD 2>$null
$n = (git status --porcelain 2>$null | Measure-Object -Line).Lines
Write-Output "分支 $branch · 改动 $n 项"
