#!/bin/bash
# dyfetch.sh —— 抖音链接 → 原始音轨 + 原视频 + 320k MP3 + 节拍表
# 用法: ./dyfetch.sh "<抖音链接>" ["标签"]
set -e
URL="${1:?用法: dyfetch.sh <抖音链接> [标签]}"
TAG="${2:-}"
cd "$(dirname "$0")"
if [ -n "$TAG" ]; then
  exec node fetch.mjs "$URL" --tag "$TAG"
else
  exec node fetch.mjs "$URL"
fi
