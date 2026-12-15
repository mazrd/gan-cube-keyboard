#!/usr/bin/env bash
# 📊 当前仓库状态摘要
cd "$(dirname "$0")/.." 2>/dev/null || exit 0
echo "分支 $(git rev-parse --abbrev-ref HEAD 2>/dev/null) · 改动 $(git status --porcelain 2>/dev/null | wc -l) 项"
