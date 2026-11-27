"""崩了自己起来要用的几样小东西：退出码、「我要退」记号、崩溃栈记录、看护重启后读环境变量。

只用标准库，不 import 任何别的 app 模块（main.py、window_close.py、pipeline.py 都从这里取）。
看护 app/supervisor.py 不 import app，所以窗口秒数、退出码、记号文件名在那边各写一份，
tests/test_crash_exit.py 比两边相等。

这个文件里的路径都是函数、每次现算：tests/conftest.py 能换成临时目录；不要写成模块常量。
"""
import faulthandler
import json
import os
import re
import threading
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# 程序自己崩了（未捕获的异常、后台服务异常退出）就用这个退出码；看护（app/supervisor.py）只在它和
# 几个「被信号杀死」的崩法上重启。启动失败、缺组件、又按一次 Ctrl-C、看门狗硬退仍是 1，不重启
EXIT_CRASH = 70

# ---- 崩后接着听的几个数（正文里的 30 秒、120 秒、60 秒、10 分钟都指这几个名字，别处不再写数字）----
LIVE_BEAT_EVERY_TICKS = 3     # 统计循环（_stats_loop，interval=10 秒）每 3 跳刷新一次 beat，即约 30 秒
LIVE_BEAT_MAX_AGE_SEC = 120   # beat 距现在超过这么久就不接着听
RESUME_MIN_RAN_SEC = 60       # 崩之前这一场至少跑了这么久（beat − started_at）才接着听
RESTART_WINDOW_SEC = 600      # 「窗口内第一次崩」的窗口；必须等于 supervisor.WINDOW_SEC（测试比相等）

KEEP_CRASH_FILES = 10         # logs/crash-*.txt 只留最近这么多个非空的

RESTART_ENV_KEYS = ("TLT_CRASH_RESTART", "TLT_RESTART_NO", "TLT_PREV_PID", "TLT_PREV_EXIT",
                    "TLT_PREV_RAN_SEC")

_CRASH_FILE = re.compile(r"^crash-.*-(\d+)\.txt$")
_STATE = {"file": None}       # faulthandler 一直写着的文件，要留着引用，不然被回收就关了


# ---- 路径（每次现算）----------------------------------------------------------------------
def logs_dir():
    return ROOT / "logs"


def live_marker_path():
    return logs_dir() / "live-now.json"


def quit_intent_path():
    return logs_dir() / "quit-intent.json"


def crash_dir():
    return logs_dir()


# ---- 他要退的记号 ----------------------------------------------------------------------------
def mark_quit_intent():
    """退出前留一个「我要退」的记号 {"pid", "at"}（临时文件 + os.replace）：看护看到 pid 对得上就不重启，
    哪怕退出途中被信号打断成了「崩」。写失败不许抛。"""
    path = None
    try:
        path = quit_intent_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".tmp-{}".format(os.getpid()))
        with open(str(tmp), "w", encoding="utf-8") as fh:
            json.dump({"pid": os.getpid(), "at": time.time()}, fh)
        os.replace(str(tmp), str(path))
        return True
    except Exception:
        return False


# ---- 看护重启后读环境变量 --------------------------------------------------------------------
def _to_int(value):
    """环境变量是字符串：能转成整数就转（"123" → 123、"-11" → -11），转不了是 None。"""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return None


def take_restart_note(environ=None):
    """读看护重启时传的五个环境变量，**读完立刻从 environ 里删掉这五个**（一键更新的 execv 会把环境带过去，
    不删就被当成又崩了一次，同 app/bootstrap.clear_install_deferred 的道理）。

    返回 None（没有 TLT_CRASH_RESTART=1）或 dict，四个键都是 int 或 None：
      restart_no    窗口内第几次崩（含这一次；窗口里第一次崩 = 1）
      prev_pid      上一个进程的进程号
      prev_exit     上一个进程的退出码，被信号杀死的是负的信号号
      prev_ran_sec  上一个进程跑了多少秒（整数）
    转不了整数的置 None。pipeline 比较 prev_pid 时两边都是 int 才比。"""
    env = os.environ if environ is None else environ
    raw = {key: env.pop(key, None) for key in RESTART_ENV_KEYS}
    if str(raw["TLT_CRASH_RESTART"] or "").strip() != "1":
        return None
    return {"restart_no": _to_int(raw["TLT_RESTART_NO"]), "prev_pid": _to_int(raw["TLT_PREV_PID"]),
            "prev_exit": _to_int(raw["TLT_PREV_EXIT"]), "prev_ran_sec": _to_int(raw["TLT_PREV_RAN_SEC"])}


# ---- 崩溃栈记录 -------------------------------------------------------------------------------
def _pid_alive(pid):
    """只探测，不发任何信号。查不了就当还活着（不删它的文件）。"""
    try:
        os.kill(int(pid), 0)
    except ProcessLookupError:
        return False
    except (OSError, ValueError, TypeError):
        return True
    return True


def cleanup_crash_files(directory=None, keep=KEEP_CRASH_FILES, alive=None):
    """空文件不能越攒越多：先删「大小为 0 且文件名里的进程号已经不是活进程」的，再按修改时间只留最近 keep 个
    非空的。任何一步出错都跳过，绝不拦启动。"""
    alive = _pid_alive if alive is None else alive
    directory = crash_dir() if directory is None else Path(directory)
    try:
        files = [f for f in directory.glob("crash-*.txt") if f.is_file()]
    except OSError:
        return
    full = []
    for f in files:
        try:
            size = f.stat().st_size
            if size == 0:
                m = _CRASH_FILE.match(f.name)
                if m and not alive(int(m.group(1))):
                    f.unlink()
                continue
            full.append((f.stat().st_mtime, f.name, f))
        except OSError:
            continue
    full.sort()
    for _mtime, _name, f in full[:max(0, len(full) - keep)]:
        try:
            f.unlink()
        except OSError:
            pass


def install_crash_handlers():
    """原生库崩（segfault、abort）时 Python 把各线程的栈写进 logs/crash-<时间>-<pid>.txt（faulthandler）；
    后台小线程出了未捕获的异常只记一行，不让它杀进程。只在最终进程里装（main() 里 clear_install_deferred 之后）。
    返回写栈的文件路径，没装上返回 None；绝不拦启动。"""
    path = None
    try:
        directory = crash_dir()
        directory.mkdir(parents=True, exist_ok=True)
        cleanup_crash_files(directory)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        path = directory / "crash-{}-{}.txt".format(stamp, os.getpid())
        handle = open(str(path), "w", encoding="utf-8")
        faulthandler.enable(file=handle, all_threads=True)
        _STATE["file"] = handle
    except Exception:
        path = None
    try:
        previous = threading.excepthook

        def hook(args):
            try:
                print("[警告] 后台线程 {} 出了未捕获的异常：{}（不退出）".format(
                    getattr(args.thread, "name", "?"), getattr(args.exc_type, "__name__", "?")))
            except Exception:
                pass
            previous(args)

        threading.excepthook = hook
    except Exception:
        pass
    return path
