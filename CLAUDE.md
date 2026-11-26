# 規則

- 版本號採語意化版本 vX.Y.Z，顯示在每頁最下面「平台名稱 vX.Y.Z（日期）」。每次改版（commit 之前）執行一次：新功能 `sh scripts/bump-version.sh`（次版號 +1）、修正或小調整 `sh scripts/bump-version.sh patch`、大改版 `sh scripts/bump-version.sh major`。腳本會一起更新日期和 sw.js 的快取名稱。
