@echo off
REM Windows 双击启动器：双击本文件即可启动 LiveCueDesk
chcp 65001 >nul
title LiveCueDesk
echo ==============================================
echo   LiveCueDesk 正在启动…
echo   保持此窗口打开。
echo   关闭此窗口将退出程序。
echo   字幕显示在 LiveCueDesk 窗口中。
echo ==============================================
cd /d "%~dp0"

REM 先试 py 启动器：python.org 的安装包默认自带，不依赖「Add to PATH」勾选。
REM 与 macOS 侧同样要求 3.10+（用户 10-22 决定 D14，与 app/bootstrap.MIN_PYTHON 一致；
REM 以前是 3.9）——版本太旧就落到下一个候选，不能死在这里
py -3 -c "import sys; raise SystemExit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul
if %errorlevel%==0 (
    py -3 main.py %*
    goto :after
)

REM 再实测 python 是否真能用——微软商店的假 python 会在这里失败，
REM 不能只用 where 判断（假 python 也在 PATH 上，where 永远成功）
python -c "import sys; raise SystemExit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul
if %errorlevel%==0 (
    python main.py %*
    goto :after
)

echo.
echo [未检测到 Python 3.10 或更高版本] 需要安装 Python（免费，约 2 分钟）：
echo   1. 下载页已打开：https://www.python.org/downloads/
echo   2. 下载 Windows 安装包，按默认选项安装
echo   3. 重新双击此文件
echo.
echo 也可从微软商店安装 Python
start https://www.python.org/downloads/
pause
exit /b 1

:after
if %errorlevel% neq 0 (
    echo.
    echo 程序已退出。如需反馈，可截取上方的错误信息。此窗口可以关闭。
    pause
)
