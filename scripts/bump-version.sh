#!/bin/sh
# 每次改版（commit 之前）執行一次：版本號 +1、日期改成今天（台北時間），並更新頁面最下面的版本文字
cd "$(dirname "$0")/.."
N=$(head -1 VERSION 2>/dev/null | sed 's/.*\.//' | tr -dc '0-9'); N=$(( ${N:-0} + 1 ))
D=$(TZ=Asia/Taipei date +%Y/%m/%d)
printf 'v1.%s\n%s\n' "$N" "$D" > VERSION
if [ -f build/build.sh ]; then
  sh build/build.sh   # 有建置腳本的平台：重新產生 index.html（會讀 VERSION）
else
  sed -i -E "s#(id=\"app-ver\">[^<]*) v1\.[0-9]+・[0-9/]+ 更新#\1 v1.$N・$D 更新#" index.html
fi
grep -o 'id="app-ver">[^<]*' index.html | sed 's/id="app-ver">//'
