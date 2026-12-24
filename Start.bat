@echo off
REM Windows 双击启动器：双击本文件即可启动 LiveCueDesk
chcp 65001 >nul
title LiveCueDesk
echo ==============================================
echo   LiveCueDesk 正在启动…
echo   这个黑色窗口就是程序本身，请保持打开，
echo   关掉它程序就会退出。
echo   字幕会显示在弹出的应用窗口里。
echo ==============================================
cd /d "%~dp0"

REM 能用的是 3.10 到 3.14。下限与 macOS 侧、app/bootstrap.MIN_PYTHON 一致（用户 10-22 决定 D14）；
REM 上限见 tools/find_python.sh 文件头：3.15 上组件装不上，会装到一半失败。
REM 退出码 0=能用，1=太旧，3=太新。太旧、太新都落到下一个候选，不能死在这里
set "TLT_PROBE=import sys; v=sys.version_info; raise SystemExit(1 if v<(3,10) else 3 if v>=(3,15) else 0)"
set "TLT_PY="
set "TLT_TOO_NEW="

REM 先试 py 启动器：python.org 的安装包默认自带，不依赖「Add to PATH」勾选。
REM py -3 挑的是最新的那个，装了 3.15 就是 3.15，所以再按版本号逐个问。3.14 排在最前：只装了 Python
REM 安装管理器、还没有任何 Python 时，第一次问哪个版本它就装哪个（docs.python.org 的 using/windows）
for %%v in (3.14 3 3.13 3.12 3.11 3.10) do if not defined TLT_PY (
    py -%%v -c "%TLT_PROBE%" >nul 2>nul && set "TLT_PY=py -%%v"
    if not defined TLT_PY if errorlevel 3 if not errorlevel 4 set "TLT_TOO_NEW=1"
)

REM 再实测 python 是否真能用——微软商店的假 python 会在这里失败，
REM 不能只用 where 判断（假 python 也在 PATH 上，where 永远成功）
if not defined TLT_PY (
    python -c "%TLT_PROBE%" >nul 2>nul && set "TLT_PY=python"
    if not defined TLT_PY if errorlevel 3 if not errorlevel 4 set "TLT_TOO_NEW=1"
)

REM 最后认 .venv 自己的：建它的 Python 不在 py 列表和 PATH 里（比如 conda）时，装好的程序照样能开
if not defined TLT_PY if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -c "%TLT_PROBE%" >nul 2>nul && set "TLT_PY=.venv\Scripts\python.exe"
)

if defined TLT_PY (
    %TLT_PY% main.py %*
    goto :after
)

echo.
if defined TLT_TOO_NEW (
    echo [只找到 Python 3.15 或更新的版本] 本程序用到的组件没有适用于它的安装包，这次没有安装。请装 Python 3.14（免费，约 2 分钟）：
) else (
    echo [未检测到 Python 3.10 或更新的版本] 需要先安装 Python 才能运行，请装 Python 3.14（免费，约 2 分钟）：
)
echo   1. 已为你打开下载页 https://www.python.org/downloads/latest/python3.14/
echo   2. 下载 Windows 安装包并完成安装（按默认选项装即可，已有的 Python 不用卸载）
if exist ".venv" echo      再删掉本文件夹里的 .venv 文件夹，让程序用 3.14 重新安装组件
echo   3. 装好后重新双击本文件
echo.
echo （在微软商店里搜索 Python 3.14 安装也可以）
start https://www.python.org/downloads/latest/python3.14/
pause
exit /b 1

:after
if %errorlevel% neq 0 (
    echo.
    echo 程序已退出。上面如有报错信息，请截图反馈；直接关闭本窗口即可。
    pause
)
