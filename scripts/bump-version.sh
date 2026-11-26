#!/bin/sh
# 改版時（commit 之前）執行一次，版本號採語意化版本 vX.Y.Z：
#   sh scripts/bump-version.sh          新功能 → 次版號 +1（1.27.0 → 1.28.0）
#   sh scripts/bump-version.sh patch    修正、小調整 → 修訂號 +1（1.27.0 → 1.27.1）
#   sh scripts/bump-version.sh major    大改版 → 主版號 +1（1.27.0 → 2.0.0）
# 會一起更新：版本號、日期（台北時間）、sw.js 的快取名稱，頁面最下面顯示「平台名稱 vX.Y.Z（日期）」
cd "$(dirname "$0")/.."
KIND=${1:-minor}
if [ -f VERSION ]; then CUR=$(sed -n 1p VERSION | tr -d 'v '); else CUR=$(grep -o "const APP_VERSION = '[0-9.]*'" index.html | grep -o "[0-9][0-9.]*"); fi
MA=$(echo "$CUR" | cut -d. -f1); MI=$(echo "$CUR" | cut -d. -f2); PA=$(echo "$CUR" | cut -d. -f3)
MA=${MA:-1}; MI=${MI:-0}; PA=${PA:-0}
case "$KIND" in
  major) MA=$((MA + 1)); MI=0; PA=0 ;;
  patch) PA=$((PA + 1)) ;;
  *) MI=$((MI + 1)); PA=0 ;;
esac
NEW="$MA.$MI.$PA"; D=$(TZ=Asia/Taipei date +%Y/%m/%d)
if [ -f VERSION ]; then
  printf 'v%s\n%s\n' "$NEW" "$D" > VERSION
else
  sed -i -E "s/const APP_VERSION = '[0-9.]+'/const APP_VERSION = '$NEW'/; s#const APP_DATE = '[0-9/]+'#const APP_DATE = '$D'#" index.html
fi
[ -f sw.js ] && sed -i -E "s/^const CACHE = '([a-z]+)-v[^']*'/const CACHE = '\1-v$NEW'/" sw.js
[ -f build/build.sh ] && sh build/build.sh
echo "v$NEW（$D）"
