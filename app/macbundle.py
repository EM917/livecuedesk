"""macOS：让真正跑的那个进程住进 .app 里，系统才会按 Info.plist 登记名字和图标。

没有 bundle 的 python 进程，在 LaunchServices 那里的身份就是可执行文件名：Dock 悬停显示
「python3.13」，登记的图标是空白文档，运行时怎么补都只是叠加（2026-09-08 用
NSRunningApplication.icon 验证过）。py2app 一类打包对这个项目太重（venv 1.4 GB、模型
另算），这里用最薄的一层壳：

    LiveCueDesk.app/Contents/
        MacOS/python  -> ../../../.venv/bin/python      同一个解释器，只是路径在 bundle 里
        pyvenv.cfg    （.venv/pyvenv.cfg 的副本）        CPython 按被调用路径找它，找到就把
        lib           -> ../../.venv/lib                 Contents 当 venv 前缀，site-packages
                                                          经链接落回 .venv，包也装进 .venv

实测（2026-09-08）：经这条路启动，sys.prefix 指向 Contents、是 venv、webview/mlx_whisper
都能 import、pip 的目标是 .venv、用 sys.executable 起的子进程同样是 venv、
NSBundle.mainBundle() 就是 .app。后两样文件含本机路径，启动时生成，不入库。
「pip 的目标是 .venv」只对包本身成立：跑 pip 要换成 .venv 里的 python，见 pip_python。

main.py 启动时若发现自己不在 bundle 里，就用 MacOS/python 重新执行自己一次。

0.31.1 起这个文件夹从 OLD_APP_DIR_NAME 改名为 APP_DIR_NAME。旧文件夹里只留着一条跟踪的链接
Contents/MacOS/python：老版本点「立即更新」后的那一次重启，执行的是这个旧路径，删了就重启不起来。
新代码发现自己是从旧壳里起来的，就换进新壳（should_relaunch），并把旧文件夹在访达里藏起来
（hide_old_bundle）。自动退回到旧名字的版本以后，重新执行之前把这两样收拾回去（tidy_after_rollback）。
"""
import os
import shutil
import stat
import sys
from pathlib import Path

APP_DIR_NAME = "LiveCueDesk.app"
OLD_APP_DIR_NAME = "TikTok Live Translator.app"     # 改名以前的文件夹名，只给过渡用
SHELL_DIR_NAMES = (APP_DIR_NAME, OLD_APP_DIR_NAME)
ENV_GUARD = "TLT_IN_BUNDLE"
# 从旧壳换进新壳时记下进程号（exec 不换进程号）：换进去以后解释器万一看着还在旧壳里，也不会再换第二次
MOVED_ENV = "TLT_LEFT_OLD_SHELL"
# 壳里两条启动时生成的链接各指向哪里（相对链接所在的目录）
_PYTHON_TARGET = os.path.join("..", "..", "..", ".venv", "bin", "python")
_LIB_TARGET = os.path.join("..", "..", ".venv", "lib")
# 最先跑起来的那个解释器的真实路径。系统的隐私权限（完全磁盘访问权限）登记的是解释器文件
# 的路径，不是这个 .app（2026-09-17 TCC 日志，见 browser_login.fda_targets）；而进程一路
# execv 进 .venv、execve 进 bundle，到要告诉中控「该加哪个文件」的时候，sys.executable
# 早已不是启动用的那个了。环境变量跟着 exec 走，所以在第一次进 main.py 时记下。
LAUNCH_PYTHON_ENV = "TLT_LAUNCH_PYTHON"
# 这些参数下不开应用窗口，进不进 bundle 没有区别，别多一次 exec
NO_WINDOW_FLAGS = ("--browser", "--no-open", "--doctor", "-h", "--help")


def remember_launch_python(environ=None, executable=None):
    """记下启动用的解释器（只记第一次：exec 之后 main.py 会从头再跑）。返回记下的路径。
    只用标准库、绝不抛异常——这一句跑在 ensure_env() 之前，依赖还没装。"""
    env = os.environ if environ is None else environ
    if not env.get(LAUNCH_PYTHON_ENV):
        try:
            env[LAUNCH_PYTHON_ENV] = os.path.realpath(executable or sys.executable)
        except Exception:
            return None
    return env.get(LAUNCH_PYTHON_ENV)


def ensure_bundle_shell(root):
    """把三样壳文件放好；成功返回 bundle 里的 python 路径，否则 None。

    幂等：链接每次重指、pyvenv.cfg 内容不同才重写（venv 重建后 home/version 会变）。
    任何一步失败都返回 None——这层壳是锦上添花，不能挡住启动。"""
    root = Path(root)
    venv = root / ".venv"
    cfg = venv / "pyvenv.cfg"
    contents = root / APP_DIR_NAME / "Contents"
    try:
        if not cfg.is_file() or not (venv / "bin" / "python").exists():
            return None
        (contents / "MacOS").mkdir(parents=True, exist_ok=True)
        _relink(contents / "MacOS" / "python", _PYTHON_TARGET)
        _relink(contents / "lib", _LIB_TARGET, is_dir=True)
        target = contents / "pyvenv.cfg"
        text = cfg.read_text(encoding="utf-8")
        if not target.is_file() or target.read_text(encoding="utf-8") != text:
            target.write_text(text, encoding="utf-8")
        py = contents / "MacOS" / "python"
        return py if py.exists() else None
    except (OSError, ValueError):
        return None


def _relink(link, target, is_dir=False):
    """把 link 指到 target（相对路径）。is_dir 只在 Windows 上有意义——那里目录链接
    和文件链接是两种东西；这个功能虽只在 macOS 生效，写对了测试才能跨平台跑。"""
    if link.is_symlink():
        if os.readlink(link) == target:
            return
        link.unlink()
    elif link.exists():
        # 有人放了个真文件/目录在这里：不动它，链接失败由上层判定
        if link.is_dir() and not link.is_symlink():
            shutil.rmtree(link)
        else:
            link.unlink()
    os.symlink(target, link, target_is_directory=is_dir)


def pip_python(root, prefix=None, executable=None):
    """程序自己跑 pip、或给中控抄的 pip 命令，用哪个解释器：在壳里时是 .venv/bin/python，
    别处就是 sys.executable。

    壳里的 python sys.prefix 是 Contents，pip 按它摆文件、按它认「本环境」，两样都错：
      * 命令行脚本和数据文件（bin/yt-dlp、share/man 等）写进 Contents/bin、Contents/share——
        程序文件夹里多出没跟踪的文件；
      * 要换掉的旧版本，realpath 之后在 .venv 里、不在 Contents 底下，pip 说它「outside
        environment」不卸：新旧两份 dist-info 并存，importlib.metadata 读到哪份看目录列举顺序。
    换成 .venv/bin/python：同一个解释器、同一个 site-packages，sys.prefix 是 .venv，两样都对。
    --prefix 只把脚本挪回 .venv，旧版照样不卸，所以换解释器而不是加参数。
    .venv/bin/python 不在、或判断不了时退回 sys.executable，不比以前差。"""
    executable = executable or sys.executable
    try:
        here = Path(prefix if prefix is not None else sys.prefix).resolve()
        shells = [(Path(root) / name / "Contents").resolve() for name in SHELL_DIR_NAMES]
    except (OSError, RuntimeError):
        return executable
    if here not in shells:
        return executable
    venv_python = Path(root) / ".venv" / "bin" / "python"
    return str(venv_python) if venv_python.exists() else executable


def inside_bundle(executable=None):
    exe = Path(executable or sys.executable).resolve(strict=False)
    return any(p.name == APP_DIR_NAME for p in Path(executable or sys.executable).parents) \
        or any(p.name == APP_DIR_NAME for p in exe.parents)


def in_old_shell(executable=None):
    """解释器是不是从改名以前的旧文件夹里起的。看被调用的路径、不取 realpath：链接走到底在 .venv 里。"""
    return any(p.name == OLD_APP_DIR_NAME for p in Path(executable or sys.executable).parents)


def should_relaunch(root, argv, environ=None, platform=None, executable=None):
    """要不要进 bundle 重新执行一次。纯函数，方便测试。

    在旧壳里时不看 ENV_GUARD：老版本更新后的重启把那个记号带了过来，照它办就一直留在旧壳里。"""
    env = os.environ if environ is None else environ
    if (platform or sys.platform) != "darwin":
        return False
    if env.get("PYTEST_CURRENT_TEST"):
        return False
    if any(a in NO_WINDOW_FLAGS for a in argv[1:]):
        return False
    if in_old_shell(executable):
        return env.get(MOVED_ENV) != str(os.getpid())
    if env.get(ENV_GUARD) or inside_bundle(executable):
        return False
    return True


def relaunch_inside_bundle(root, argv=None, execve=os.execve):
    """条件满足就 execve 进 bundle 里的 python；不满足或壳没备好就原样返回。

    解释器在旧壳里时同样走这里换进新壳；换不成就留在旧壳里接着跑（名字旧，但起得来），打一行警告。"""
    argv = list(sys.argv if argv is None else argv)
    old = in_old_shell()
    if not should_relaunch(root, argv):
        if not old:
            os.environ.pop(MOVED_ENV, None)     # 已经换过来了，记号不往后传
        return False
    py = ensure_bundle_shell(root)
    if py is None:
        if old:
            print("[警告] 新的启动文件 {} 没能备好，这次仍在旧文件夹里运行".format(APP_DIR_NAME))
        return False
    env = dict(os.environ)
    env[ENV_GUARD] = "1"
    if old:
        env[MOVED_ENV] = str(os.getpid())
    script = str(Path(root) / "main.py")
    try:
        execve(str(py), [str(py), script] + argv[1:], env)
    except OSError as exc:
        if old:
            print("[警告] 没能换进新的启动文件 {}（{}），这次仍在旧文件夹里运行".format(APP_DIR_NAME, exc))
        else:
            print("[信息] 未能以应用身份重新启动（{}），按普通进程继续".format(exc))
        return False
    return True   # execve 成功时不会执行到这里；给假的 execve 用


def hide_old_bundle(root, platform=None, chflags=None, lstat=os.lstat):
    """把改名前的旧文件夹在访达里藏起来（只设文件夹本身的隐藏标记，不跟链接）。尽力而为，设不上只打
    一行警告。不删它、不动里面的东西：里面那条链接是跟踪的，删了工作区就不干净。返回这次有没有设上。"""
    if (platform or sys.platform) != "darwin":
        return False
    old = Path(root) / OLD_APP_DIR_NAME
    try:
        info = lstat(old)
        flags = getattr(info, "st_flags", 0)
        if not stat.S_ISDIR(info.st_mode) or flags & stat.UF_HIDDEN:
            return False
        (chflags or os.chflags)(old, flags | stat.UF_HIDDEN, follow_symlinks=False)
    except FileNotFoundError:
        return False
    except Exception as exc:
        print("[警告] 没能把旧文件夹 {} 藏起来（{}）".format(OLD_APP_DIR_NAME, exc))
        return False
    return True


def restart_python(root, executable=None, os_name=None):
    """自动退回旧版后重启用哪个解释器：现在这个还在就用它；不在了（退回时新的启动文件里跟踪的链接
    跟着没了）换成程序文件夹里 .venv 的；两个都不在就原样返回，让调用方照原来的失败提示走。"""
    executable = executable or sys.executable
    if os.path.exists(executable):
        return executable
    sub = ("Scripts", "python.exe") if (os_name or os.name) == "nt" else ("bin", "python")
    venv_python = Path(root).joinpath(".venv", *sub)
    return str(venv_python) if venv_python.exists() else executable


def tidy_after_rollback(root, executable=None, environ=None, platform=None, os_name=None,
                        chflags=None, lstat=os.lstat):
    """自动退回旧版以后、重新执行之前收拾一下（这时内存里还是新代码），返回重启用哪个解释器。

    三件都尽力而为，失败只打一行警告、不抛：
      * 旧名字的启动文件回来了：取消它的访达隐藏标记，旧代码不会自己取消；
      * 新名字的启动文件里跟踪的文件随着退回没了：清掉启动时生成的东西，免得剩一个打不开的空壳；
      * 重启换成了 .venv 的 python：去掉 ENV_GUARD，让旧代码自己进它的壳。
    清理要排在挑解释器前面：现在这个解释器可能正是要清掉的那条链接。"""
    env = os.environ if environ is None else environ
    _unhide_old_bundle(root, platform, chflags, lstat)
    _remove_new_shell(root)
    executable = executable or sys.executable
    python = restart_python(root, executable, os_name)
    if python != executable:
        env.pop(ENV_GUARD, None)
    return python


def _unhide_old_bundle(root, platform, chflags, lstat):
    """旧文件夹里的 Info.plist 在（它又是能双击的启动文件了）时，取消 hide_old_bundle 设的隐藏标记。"""
    if (platform or sys.platform) != "darwin":
        return
    old = Path(root) / OLD_APP_DIR_NAME
    try:
        if not (old / "Contents" / "Info.plist").is_file():
            return
        info = lstat(old)
        flags = getattr(info, "st_flags", 0)
        if stat.S_ISDIR(info.st_mode) and flags & stat.UF_HIDDEN:
            (chflags or os.chflags)(old, flags & ~stat.UF_HIDDEN, follow_symlinks=False)
    except Exception as exc:
        print("[警告] 没能取消旧启动文件 {} 的隐藏（{}）".format(OLD_APP_DIR_NAME, exc))


def _remove_new_shell(root):
    """新文件夹里没有 Info.plist 时，删掉 ensure_bundle_shell 生成的那几样，再从里到外删空目录。
    别的文件一概不动，装着它们的目录也就留着。"""
    shell = Path(root) / APP_DIR_NAME
    contents = shell / "Contents"
    try:
        if shell.is_symlink() or not shell.is_dir():
            return
        os.lstat(contents / "Info.plist")
        return          # 还是个完整的启动文件
    except FileNotFoundError:
        pass
    except OSError as exc:
        print("[警告] 看不了 {} 里有什么（{}），这次不清理".format(APP_DIR_NAME, exc))
        return
    for path, target in ((contents / "MacOS" / "python", _PYTHON_TARGET), (contents / "lib", _LIB_TARGET),
                         (contents / "pyvenv.cfg", None)):
        try:
            if target is None:
                ours = path.is_file() and not path.is_symlink()
            else:
                ours = path.is_symlink() and os.readlink(path) == target
            if ours:
                path.unlink()
        except OSError as exc:
            print("[警告] 没能删掉 {} 里生成的 {}（{}）".format(APP_DIR_NAME, path.name, exc))
    for folder, _dirs, _files in os.walk(shell, topdown=False):
        try:
            if not os.listdir(folder):
                os.rmdir(folder)
        except OSError as exc:
            print("[警告] 没能删掉空目录 {}（{}）".format(Path(folder).relative_to(root).as_posix(), exc))
