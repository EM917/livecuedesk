#!/usr/bin/env bash
# macOS launcher: double-click this file in Finder to start LiveCueDesk.
# It looks for an installed Python. If there is none, a dialog points to the official download.
cd "$(dirname "$0")"

echo "=============================================="
echo "  LiveCueDesk 正在启动…"
echo "  保持此窗口打开。"
echo "  关闭此窗口将退出程序。"
echo "  字幕显示在 LiveCueDesk 窗口中。"
echo "=============================================="

# find_python() 和 .app 里的启动脚本共用一份，见 tools/find_python.sh。传项目根：有 .venv
# 时先用建它的那个解释器。
if [ ! -f "tools/find_python.sh" ]; then
  echo ""
  echo "[缺少文件] 缺少 tools/find_python.sh。"
  echo "  重新下载 LiveCueDesk。"
  exit 1
fi
# [ -f ] 只看得到文件在不在，读不读得到要真的打开一次：以前读不了时 find_python 没定义，下面那一支打印
# 「未检测到 Python」、还打开 python.org，其实这一步根本没去找 Python（.app 启动器 2026-10-29 同一个问题，
# 见那边的注释）。「终端」整个读不了这个文件夹时连本文件都打不开、走不到这里（sandbox-exec 拒掉整个文件夹
# 的 file-read-data 实测：bash 在窗口里报「本文件路径: Operation not permitted」，退出码 126）；
# 这里接住的是单个文件读不了的情况
if ! err="$( { : < "tools/find_python.sh"; } 2>&1 )"; then
  err="${err##*: }"
  echo ""
  echo "[无法读取文件] 无法读取 tools/find_python.sh，系统返回「${err:-?}」。"
  echo "  确认当前账户有权读取此文件夹，或重新下载 LiveCueDesk。"
  exit 1
fi
. "tools/find_python.sh"
if ! type find_python >/dev/null 2>&1; then
  echo ""
  echo "[文件不完整] tools/find_python.sh 内容不完整。"
  echo "  重新下载 LiveCueDesk。"
  exit 1
fi

PY="$(find_python "$PWD")" || {
  echo ""
  echo "[未检测到 Python 3.10 或更高版本] 需要安装 Python（免费，约 2 分钟）："
  echo "  1. 下载页已打开：https://www.python.org/downloads/"
  echo "  2. 下载 macOS 安装包并安装"
  echo "  3. 重新双击此文件"
  open "https://www.python.org/downloads/"
  # 上面的终端说明保持中文；这个对话框在 Python 之前弹出、读不到界面语言设置，
  # 所以中文一段、英文一段并列（用户 09-28 决定 4；与 .app 启动器的同一句一致）
  osascript -e 'display dialog "需要安装 Python\n\n需要 3.10 或更高版本（免费，约 2 分钟）。\n下载页已打开。安装后重新打开 LiveCueDesk。\n\nPython required\n\nVersion 3.10 or later is needed (free, about 2 minutes).\nThe download page is open. Install Python, then open LiveCueDesk again." with title "LiveCueDesk" buttons {"OK"} default button 1 with icon note' >/dev/null 2>&1
  exit 1
}

# 崩了自己起来：条件全满足才走看护，任何一条不满足都和以前一样直接 exec（app/supervisor.py）
supervise=1
[ -f "app/supervisor.py" ] || supervise=0
[ "${TLT_SUPERVISE:-1}" = "0" ] && supervise=0
[ -e ".no-supervise" ] && supervise=0
for a in "$@"; do
  case "$a" in
    --demo|--doctor|-h|--help|http://*|https://*) supervise=0 ;;
  esac
done
# 看护脚本本身读不了或语法坏了（文件不完整）：不让它挡住启动
if [ "$supervise" = "1" ]; then
  "$PY" -I -c "import ast;ast.parse(open('app/supervisor.py',encoding='utf-8').read())" >/dev/null 2>&1 || supervise=0
fi
if [ "$supervise" = "1" ]; then
  exec "$PY" -m app.supervisor -- "$PY" main.py "$@"
fi
exec "$PY" main.py "$@"
