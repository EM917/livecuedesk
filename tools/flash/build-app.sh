#!/bin/bash
# 把 launcher.mjs 和最新的 tiktok-flash-sale-autoroll.user.js 打包成「Flash Sale Helper.app」(0.11 起的名字,所有电脑都一样;以前叫「闪购助手.app」)。
# 改名不改别的:bundle id com.em917.flashsalehelper、可执行文件 MacOS/FlashSaleHelper、数据目录、端口、密钥都和以前一样。
# 改了脚本以后重新运行一次即可:bash tools/flash/build-app.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${FSA_BUILD_DIR:-$HOME/Library/Caches/FlashSaleHelper-build}"   # 打包产物不放 iCloud 桌面,也不直接写进「应用程序」
APP="$OUT/Flash Sale Helper.app"
mkdir -p "$OUT"
rm -rf "$APP"
# 以前在这个打包目录里打出来的旧名字的包(「闪购助手.app」)也删掉,免得这里有两个 app、打包时带错。
# 打包目录万一设成了「应用程序」:不删(那是装好的旧版,由安装脚本处理)
case "${OUT%/}" in
  /Applications|"${HOME:-}/Applications") ;;
  *) rm -rf "$OUT/闪购助手.app" ;;
esac
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$ROOT/flash/launcher.mjs" "$ROOT/flash/tiktok-flash-sale-autoroll.user.js" "$ROOT/LICENSE" "$APP/Contents/Resources/"
cp "$ROOT/tools/flash/FlashSaleHelper.icns" "$APP/Contents/Resources/"
VERSION="$(sed -n "s/.*const VERSION = '\([^']*\)'.*/\1/p" "$ROOT/flash/tiktok-flash-sale-autoroll.user.js" | head -1)"

cat > "$APP/Contents/MacOS/FlashSaleHelper" <<'SH'
#!/bin/bash
# 从 Finder 双击打开时 PATH 很短,自己找 node
DIR="$(cd "$(dirname "$0")/../Resources" && pwd)"
NODE=""
for c in "$(command -v node 2>/dev/null)" /usr/local/bin/node /opt/homebrew/bin/node "$HOME/.volta/bin/node"; do
  if [ -n "$c" ] && [ -x "$c" ]; then NODE="$c"; break; fi
done
[ -z "$NODE" ] && NODE="$(/bin/zsh -lc 'command -v node' 2>/dev/null || true)"
# 0.11 起:下面两个提示框的语言。这时还没有 Node,只能用 shell:
#   有 lang.json:跟着它("lang":"en" = 英文,launcher.mjs 写的紧凑 JSON;中文、读不了 = 中文);
#   没有 lang.json、这台电脑也从没用过闪购助手(配置目录里没有下面这些文件,也没有运行日志;和 launcher.mjs 的 RAN_BEFORE 是同一串):
#     跟 macOS 的系统语言(defaults read -g AppleLanguages 的第一项,zh 开头 = 中文,别的 = 英文,读不了 = 中文);
#   别的情况(用过的电脑)= 中文。中文的两句和 0.10 一字不差
SUP="$HOME/Library/Application Support/FlashSaleHelper"
english() {
  if [ -e "$SUP/lang.json" ]; then grep -q '"lang":"en"' "$SUP/lang.json" 2>/dev/null; return; fi
  local f l
  for f in control-token settings.json click.log control.log pending-stop.json chrome-profile; do [ -e "$SUP/$f" ] && return 1; done
  for f in "$SUP"/launcher-*.pid; do [ -e "$f" ] && return 1; done
  [ -e "$HOME/Library/Logs/FlashSaleHelper.log" ] && return 1
  l="$(defaults read -g AppleLanguages 2>/dev/null | tr -d ' \t\r\n"' | sed -n 's/^(\([^,)]*\).*/\1/p')"
  case "$l" in ''|[zZ][hH]*) return 1 ;; *) return 0 ;; esac
}
if [ -z "$NODE" ]; then
  if english; then
    osascript -e 'display alert "Flash Sale" message "Node.js is not installed on this Mac (version 22 or newer is required); please install it first: https://nodejs.org"'
  else
    osascript -e 'display alert "闪购" message "这台电脑没有安装 Node.js(需要 22 或更新版本),请先安装:https://nodejs.org"'
  fi
  exit 1
fi
if ! "$NODE" -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' 2>/dev/null; then
  V="$("$NODE" -v 2>/dev/null)"
  if english; then
    osascript -e "display alert \"Flash Sale\" message \"This Mac has Node.js $V, which is too old (version 22 or newer is required). Download and install the latest LTS version from https://nodejs.org.\""
  else
    osascript -e "display alert \"闪购\" message \"这台电脑的 Node.js 版本是 $V,太旧了(需要 22 或更新)。请到 https://nodejs.org 下载安装最新的 LTS 版本。\""
  fi
  exit 1
fi
# 正式运行一个 FSA_* 都不认(那些是测试用的,见 launcher.mjs 开头):环境里万一有,清掉,免得误用测试配置或被拒绝启动
for v in ${!FSA_@}; do unset "$v"; done
# 启动程序就作为这个 app 一直运行,直到专用 Chrome 关掉(app 是后台应用,程序坞里没有图标)
exec "$NODE" "$DIR/launcher.mjs" >/dev/null 2>&1
SH
chmod +x "$APP/Contents/MacOS/FlashSaleHelper"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Flash Sale Helper</string>
  <key>CFBundleDisplayName</key><string>Flash Sale Helper</string>
  <key>CFBundleIdentifier</key><string>com.em917.flashsalehelper</string>
  <key>NSHumanReadableCopyright</key><string>Copyright (c) 2026 Elon Mei (EM917). Licensed under the MIT License.</string>
  <key>CFBundleExecutable</key><string>FlashSaleHelper</string>
  <key>CFBundleIconFile</key><string>FlashSaleHelper</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundleVersion</key><string>${VERSION}</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
PLIST
echo "已生成:$APP(脚本 v$VERSION)"
