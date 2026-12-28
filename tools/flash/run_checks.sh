#!/bin/bash
# 闪购快检查：语法 + 打包脚本语法 + smallfix（纯 node：不起进程、不占口、不写文件）。
# 不起浏览器、不起后台程序。要起浏览器的整套在本机发版前跑，不在这里。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
NODE=""
for c in "$(command -v node 2>/dev/null || true)" /usr/local/bin/node /opt/homebrew/bin/node "$HOME/.volta/bin/node"; do
  if [ -n "$c" ] && [ -x "$c" ] && "$c" -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' 2>/dev/null; then NODE="$c"; break; fi
done
[ -n "$NODE" ] || { echo "要 Node 22 以上，没找到" >&2; exit 2; }
for f in flash/launcher.mjs flash/tiktok-flash-sale-autoroll.user.js tests/flash_helper/*.mjs; do
  "$NODE" --check "$f"
done
bash -n tools/flash/build-app.sh
"$NODE" tests/flash_helper/smallfix.flashcheck.mjs --tlt "$ROOT"
echo "闪购快检查：过"
