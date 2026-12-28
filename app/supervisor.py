"""崩了自己起来的看护：Start.command 在终端里起它，它再起 main.py，main.py 崩了就重新起一个。

只管终端入口（桌面「打开同传」转到的 Start.command）；.app 图标入口不管。只管「崩溃」：退出码 70
（程序自己捕到未预料的异常后退出，见 app/crash_exit.py）和被 SIGILL / SIGTRAP / SIGABRT / SIGFPE / SIGBUS /
SIGSEGV 杀死两种。其余一切（正常退出 0、启动失败 1、被 -9 杀、关终端、kill、没见过的码）都当成「他要退或
起不来」，不重启——拿不准就不重启。

本文件只用标准库，不 import 任何别的 app 模块：它要在 Python 刚起来、别的东西还没装好的时候也能跑，
任何一处出错都退化成直接启动原命令（宁可没有看护，也不能让程序起不来）。
所以和 app/crash_exit.py 共用的几个数（窗口秒数、退出码 70、退出意图记号的文件名）各写一份，
tests/test_supervisor.py 比两边相等。

绝不：按端口找进程、按进程名找进程、强杀。只对自己记下的子进程号发 SIGTERM，发之前先核对它的命令行。
"""
import json
import os
import signal
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# ---- 常量（时间都是秒）-------------------------------------------------------------------
WINDOW_SEC = 600          # 滑动窗口（和 app/crash_exit.RESTART_WINDOW_SEC 各写一份，测试比两边相等）
MAX_RESTARTS = 3          # 窗口内最多重启几次（第 4 次崩不再重启）
HOUR_WINDOW_SEC = 3600    # 慢慢崩的总上限：一小时的滑动窗口
HOUR_MAX_RESTARTS = 6     # 一小时内最多重启几次（第 7 次崩不再重启）
QUICK_DEATH_SEC = 15      # 活不到这么久就崩 = 开机即崩
QUICK_DEATH_MAX = 2       # 窗口内开机即崩出现第 2 次就立刻停
BACKOFF_SEC = (2, 5, 10)  # 第 1、2、3 次重启前等多久
QUIT_WAIT_SEC = 30        # 他要退出时，最多等子进程自己收尾这么久
QUIT_TERM_WAIT_SEC = 10   # 发过一次 SIGTERM 后再等这么久，还不退就放手
DIALOG_GIVE_UP_SEC = 60   # 到限停手的弹框，没人点就这么久后自己消失
KEEP_LOGS = 10            # logs/supervisor-*.log 只留最近这么多个
POLL_SEC = 0.5            # 等子进程、等退避时每隔多久看一眼有没有收到退出信号
RESTART_SETTLE_SEC = 20   # 崩后重启起来的子进程，头这么久记录里还写 restarting（还没占上端口，这时再双击只说「请稍等」）
RESTARTING_STALE_SEC = 60 # restarting 记录写下超过这么久就不认（看护被挂起时，再双击不至于永远打不开）
PS_TIMEOUT_SEC = 5

EXIT_CRASH = 70           # 和 app/crash_exit.EXIT_CRASH 各写一份，测试比两边相等
CRASH_SIGNAL_NAMES = ("SIGILL", "SIGTRAP", "SIGABRT", "SIGFPE", "SIGBUS", "SIGSEGV")

# 不看护的启动参数、环境变量、文件：Start.command 里的 case 清单和这里是同一份，测试比两边相等
NO_SUPERVISE_FLAGS = ("--demo", "--doctor", "-h", "--help")
NO_SUPERVISE_URL_PREFIXES = ("http://", "https://")     # main.py 的 url 是位置参数，不是 --url 选项
NO_SUPERVISE_ENV = "TLT_SUPERVISE"
NO_SUPERVISE_FILE = ".no-supervise"

RESTART_ENV_KEYS = ("TLT_CRASH_RESTART", "TLT_RESTART_NO", "TLT_PREV_PID", "TLT_PREV_EXIT",
                    "TLT_PREV_RAN_SEC")
QUIT_INTENT_NAME = "quit-intent.json"     # 和 app/crash_exit.quit_intent_path 同一个文件名
SUPERVISOR_JSON_NAME = "supervisor.json"
# supervisor.json 里的 state：running 子进程在跑；restarting 崩了、正在等着重新起，或刚重新起来不到 RESTART_SETTLE_SEC 秒（这时再双击不许另起一份）；
# stopped 已经停手（弹框里），这时再双击可以接着看护
STATE_RUNNING = "running"
STATE_RESTARTING = "restarting"
STATE_STOPPED = "stopped"

# 到限停手时弹的框：中文一段、空一行、英文一段，不依赖界面语言设置（这时 Python 还读不到它）
DIALOG_TITLE = "LiveCueDesk"
DIALOG_ZH_TITLE = "LiveCueDesk 多次意外退出"
DIALOG_ZH_1 = "{minutes} 分钟内退出 {count} 次，已停止自动重新打开。"
DIALOG_ZH_2 = "重新打开后仍意外退出时，将程序文件夹 logs 中最新的 supervisor 日志发送给开发者。"
DIALOG_EN_TITLE = "LiveCueDesk keeps quitting unexpectedly"
DIALOG_EN_1 = "It quit {count} times in {minutes} minutes and won’t reopen by itself."
DIALOG_EN_2 = ("Open it again. If it quits again, send the newest supervisor log from the logs folder "
               "in the app folder to the developer.")


# ---- 路径（每次现算，让 tests/conftest.py 能换成临时目录）---------------------------------------
def logs_dir():
    return ROOT / "logs"


def supervisor_json_path():
    return logs_dir() / SUPERVISOR_JSON_NAME


def quit_intent_path():
    return logs_dir() / QUIT_INTENT_NAME


# ---- 判断 ---------------------------------------------------------------------------------
def _crash_codes():
    codes = {EXIT_CRASH}
    for name in CRASH_SIGNAL_NAMES:
        sig = getattr(signal, name, None)
        if sig is not None:
            codes.add(-int(sig))
    return codes


def classify_exit(returncode, quit_intent=False):
    """子进程退出了：返回 "crash"（该重启）或 "deliberate"（要尊重，不重启）。

    重启只有两种：退出码 70；被 SIGILL、SIGTRAP、SIGABRT、SIGFPE、SIGBUS、SIGSEGV 杀死（Popen 里是负的信号号）。
    其余一切都是 deliberate，包括 0、1、-9、-15、-1、-2、130、137、139、143 和没见过的码。
    quit_intent=True（子进程退出前自己记了「我要退」）一律 deliberate：收尾途中被信号打断的崩，不算崩。"""
    if quit_intent:
        return "deliberate"
    if isinstance(returncode, bool) or not isinstance(returncode, int):
        return "deliberate"
    return "crash" if returncode in _crash_codes() else "deliberate"


def _ps_command(pid):
    """那个进程号现在的命令行（ps 的一行）；进程不在了是空串，查不了是 None。只读。"""
    try:
        done = subprocess.run(["ps", "-o", "command=", "-p", str(int(pid))], stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=PS_TIMEOUT_SEC)
        return done.stdout.decode("utf-8", "replace")
    except (OSError, ValueError, TypeError, subprocess.SubprocessError):
        return None


def _pid_alive(pid):
    """只探测，不发任何信号（信号 0）。"""
    try:
        os.kill(int(pid), 0)
    except ProcessLookupError:
        return False
    except (OSError, ValueError, TypeError):
        return True        # 没权限探测之类：按活着算，宁可少看护
    return True


def _read_json(path):
    try:
        with open(str(path), "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _write_json_atomic(path, data):
    """临时文件 + os.replace。写不了返回 False，不抛。"""
    tmp = None
    try:
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".tmp-{}".format(os.getpid()))
        with open(str(tmp), "w", encoding="utf-8") as fh:
            json.dump(data, fh)
        os.replace(str(tmp), str(path))
        return True
    except (OSError, ValueError, TypeError):
        try:
            if tmp is not None:
                os.remove(str(tmp))
        except OSError:
            pass
        return False


def _alive_record(ps=None, pid_alive=None, path=None):
    """这个文件夹里活着的看护的记录（logs/supervisor.json 里的 wrapper_pid 还活着，而且它的命令行里有
    app.supervisor）；没有就是 None。只看，不动它。"""
    record = _read_json(supervisor_json_path() if path is None else path)
    if not record:
        return None
    pid = record.get("wrapper_pid")
    if isinstance(pid, bool) or not isinstance(pid, int) or pid <= 0 or pid == os.getpid():
        return None
    if not (_pid_alive if pid_alive is None else pid_alive)(pid):
        return None
    text = (_ps_command if ps is None else ps)(pid)
    if isinstance(text, str) and "app.supervisor" in text:
        return record
    return None


def another_supervisor_alive(ps=None, pid_alive=None, path=None):
    """这个文件夹里已经有一个活着的、还在看护的看护（已经停手的不算：它在弹框里，只剩等着退出）。"""
    record = _alive_record(ps=ps, pid_alive=pid_alive, path=path)
    return record is not None and record.get("state") != STATE_STOPPED


def supervisor_restarting(ps=None, pid_alive=None, path=None, now=None):
    """活着的看护此刻正在等着重新起程序（崩了、退避中，或刚起来不到 RESTART_SETTLE_SEC 秒）：这时再起一份会撞端口、撞窗口。
    记录写下超过 RESTARTING_STALE_SEC 秒（或没有写入时刻）就不认。"""
    record = _alive_record(ps=ps, pid_alive=pid_alive, path=path)
    if record is None or record.get("state") != STATE_RESTARTING:
        return False
    at = record.get("started_at")                     # _write_record 每次写都刷新它
    return (isinstance(at, int) and not isinstance(at, bool)
            and abs((time.time() if now is None else now) - at) <= RESTARTING_STALE_SEC)


def should_supervise(argv, environ, root, ps=None, pid_alive=None):
    """要不要看护。返回 (是否看护, 原因代码)。argv 是传给 main.py 的那些参数（不含 python 和 main.py）。

    不看护：TLT_SUPERVISE=0；根目录有 .no-supervise；带 --demo / --doctor / -h / --help；带直播间地址或流地址
    （main.py 里 url 是位置参数，以 http:// 或 https:// 开头）；已有一个活着的看护。
    原因代码 restarting_wait 是其中特别的一种：看护正等着重启，调用方不要 exec，打一句话就退出。
    不看护时调用方照原样 exec 原命令，行为和今天逐字节相同。"""
    if str((environ or {}).get(NO_SUPERVISE_ENV, "")).strip() == "0":
        return False, "env_off"
    try:
        if (Path(root) / NO_SUPERVISE_FILE).exists():
            return False, "no_supervise_file"
    except OSError:
        return False, "no_supervise_file"
    for arg in argv or ():
        arg = str(arg)
        if arg in NO_SUPERVISE_FLAGS:
            return False, "flag"
        if not arg.startswith("-") and arg.startswith(NO_SUPERVISE_URL_PREFIXES):
            return False, "url_argument"
    if supervisor_restarting(ps=ps, pid_alive=pid_alive):
        return False, "restarting_wait"
    if another_supervisor_alive(ps=ps, pid_alive=pid_alive):
        return False, "already_supervised"
    return True, "ok"


# ---- 日志、弹框 -----------------------------------------------------------------------------
def new_log_path(now=None, keep=KEEP_LOGS):
    """logs/supervisor-<时间>.log；同类旧日志只留最近 keep 个。logs/ 建不了返回 None。"""
    d = logs_dir()
    try:
        d.mkdir(parents=True, exist_ok=True)
        old = sorted(d.glob("supervisor-*.log"))
        for f in old[:max(0, len(old) - max(0, keep - 1))]:
            try:
                f.unlink()
            except OSError:
                pass
    except OSError:
        return None
    stamp = datetime.fromtimestamp(time.time() if now is None else now).strftime("%Y%m%d-%H%M%S")
    return d / "supervisor-{}.log".format(stamp)


def dialog_text(count, minutes):
    """弹框正文：中文一段、空一行、英文一段；每段第一行是标题，空一行是正文。"""
    zh = DIALOG_ZH_TITLE + "\n\n" + DIALOG_ZH_1.format(minutes=minutes, count=count) + "\n" + DIALOG_ZH_2
    en = DIALOG_EN_TITLE + "\n\n" + DIALOG_EN_1.format(minutes=minutes, count=count) + "\n" + DIALOG_EN_2
    return zh + "\n\n" + en


def show_dialog(text, give_up_sec=DIALOG_GIVE_UP_SEC, run=None):
    """系统对话框（macOS），giving up after 秒数到了自己消失。任何失败都吞掉。"""
    if sys.platform != "darwin" and run is None:
        return False
    try:
        body = str(text).replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")
        title = DIALOG_TITLE.replace("\\", "\\\\").replace('"', '\\"')
        script = ('display dialog "{}" with title "{}" buttons {{"OK"}} default button 1 '
                  'with icon caution giving up after {}'.format(body, title, int(give_up_sec)))
        (run or subprocess.run)(["osascript", "-e", script], stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                timeout=int(give_up_sec) + 10)
        return True
    except Exception:
        return False


def _exit_code_of(returncode):
    """子进程的退出码照抄；被信号杀死的用 128 + 信号号。"""
    if isinstance(returncode, int) and not isinstance(returncode, bool):
        return 128 - returncode if returncode < 0 else returncode
    return 1


class _NoSupervision(Exception):
    """看护起不来（logs/ 建不了、supervisor.json 写不了）：调用方退化成直接 exec 原命令。"""


class Supervisor:
    """一次看护。所有会碰外界的东西（时钟、子进程、睡眠、对话框、ps、kill）都能注入，方便测试。"""

    def __init__(self, child_argv, environ=None, clock=time.monotonic, wall=time.time, spawn=None,
                 sleep=time.sleep, dialog=None, ps=None, kill=None, getppid=None, terminal_gone=None,
                 out=None):
        self.child_argv = list(child_argv)
        self.environ = dict(os.environ if environ is None else environ)
        self.clock = clock
        self.wall = wall
        self.spawn = spawn or self._spawn
        self.sleep = sleep
        self.dialog = dialog or show_dialog
        self.ps = ps or _ps_command
        self.kill = kill or os.kill
        self.getppid = getppid or os.getppid
        self.out = out or print
        self.initial_ppid = self.getppid()
        self.had_tty = self._stdin_is_tty()
        self.terminal_gone = terminal_gone or self._terminal_gone
        self.quitting = False
        self.child = None
        self.child_pid = None
        self.child_name = os.path.basename(self.child_argv[1]) if len(self.child_argv) > 1 else ""
        self.crashes = []            # [(结束时刻, 活了多久)]
        self.log_path = None
        self.term_forwarded = False
        self.settle_until = None     # 崩后重启的子进程：到这个时刻（self.clock）才把记录改回 running

    # -- 小工具 --
    @staticmethod
    def _spawn(argv, env):
        return subprocess.Popen(argv, env=env)

    @staticmethod
    def _stdin_is_tty():
        try:
            return os.isatty(0)
        except OSError:
            return False

    def _terminal_gone(self):
        """开始时 stdin 是终端、现在读不到它的前台进程组了 = 终端窗口没了。查不了就当还在。"""
        if not self.had_tty:
            return False
        try:
            os.tcgetpgrp(0)
        except OSError:
            return True
        return False

    def say(self, line):
        """终端一行，同时写进日志文件。两边出错都不许抛。"""
        try:
            self.out(line)
        except Exception:
            pass
        if self.log_path is not None:
            try:
                with open(str(self.log_path), "a", encoding="utf-8") as fh:
                    fh.write(line + "\n")
            except OSError:
                pass

    # -- 信号 --
    def on_quit_signal(self, signum, frame=None):
        """SIGHUP、SIGINT：只记「他要退」，终端会把同一个信号也发给子进程，它自己收尾。
        SIGTERM：同样记下，并且只对记下的那个子进程号转发一次。"""
        self.quitting = True
        if signum == getattr(signal, "SIGTERM", None):
            self.forward_term()

    def install_signals(self):
        for name in ("SIGHUP", "SIGINT", "SIGTERM"):
            sig = getattr(signal, name, None)
            if sig is None:
                continue
            try:
                signal.signal(sig, self.on_quit_signal)
            except (ValueError, OSError):
                pass

    def forward_term(self):
        """只对记下的子进程号发 SIGTERM；发之前核对命令行里有 main.py（或演练里的 drill_boot.py），
        核对不上就不发。返回发没发。"""
        pid = self.child_pid
        if pid is None:
            return False
        text = self.ps(pid)
        if not isinstance(text, str) or not self.child_name or self.child_name not in text:
            return False
        try:
            self.kill(pid, signal.SIGTERM)
        except (OSError, ValueError):
            return False
        self.term_forwarded = True
        return True

    # -- 主循环 --
    def _write_record(self, state=STATE_RUNNING, strict=True):
        record = {"wrapper_pid": os.getpid(), "child_pid": self.child_pid, "started_at": int(self.wall()),
                  "state": state}
        if not _write_json_atomic(supervisor_json_path(), record) and strict:
            raise _NoSupervision()

    def _set_state(self, state):
        """只改状态（等着重启、已停手）：写不了不算看护起不来，照常往下走。"""
        try:
            self._write_record(state, strict=False)
        except Exception:
            pass

    def _start_child(self, restart_env=None, extra_args=()):
        env = dict(self.environ)
        for key in RESTART_ENV_KEYS:
            env.pop(key, None)
        env.update(restart_env or {})
        argv = self.child_argv + list(extra_args)
        self.child = self.spawn(argv, env)
        self.child_pid = getattr(self.child, "pid", None)
        started = self.clock()
        self.term_forwarded = False
        self.settle_until = started + RESTART_SETTLE_SEC if restart_env else None
        self._write_record(STATE_RESTARTING if restart_env else STATE_RUNNING)
        return started

    def _wait_child(self):
        """等子进程退出，返回退出码。收到退出信号后最多再等 QUIT_WAIT_SEC，到点只对记下的子进程补发一次
        SIGTERM，再等 QUIT_TERM_WAIT_SEC，还不退就放手（返回 None，不发任何强杀）。"""
        quit_at = None
        resent = False
        while True:
            try:
                return self.child.wait(timeout=POLL_SEC)
            except subprocess.TimeoutExpired:
                pass
            if self.settle_until is not None and self.clock() >= self.settle_until:
                self.settle_until = None
                self._set_state(STATE_RUNNING)
            if not self.quitting:
                continue
            now = self.clock()
            if quit_at is None:
                quit_at = now
            waited = now - quit_at
            if not resent and waited >= QUIT_WAIT_SEC:
                resent = True
                self.forward_term()
            elif resent and waited >= QUIT_WAIT_SEC + QUIT_TERM_WAIT_SEC:
                return None

    def _read_quit_intent(self, child_pid):
        """子进程退出前自己记的「我要退」：pid 对得上才算。读完删掉。"""
        path = quit_intent_path()
        record = _read_json(path)
        try:
            os.remove(str(path))
        except OSError:
            pass
        if not record:
            return False
        pid = record.get("pid")
        return (not isinstance(pid, bool)) and isinstance(pid, int) and pid == child_pid

    def _sleep_interruptibly(self, seconds):
        """退避等待：等的时候收到退出信号就不再重启了。返回 True 表示等满了。"""
        end = self.clock() + seconds
        while True:
            if self.quitting:
                return False
            left = end - self.clock()
            if left <= 0:
                return True
            self.sleep(min(POLL_SEC, left))

    def _orphaned(self):
        """被系统收养（父进程变成了 1，而启动时不是）或终端已经没了：不重启。"""
        try:
            if self.getppid() == 1 and self.initial_ppid != 1:
                return True
            return bool(self.terminal_gone())
        except Exception:
            return False

    def _give_up(self, reason, returncode, count, quick, minutes=None):
        minutes = WINDOW_SEC // 60 if minutes is None else minutes
        self._set_state(STATE_STOPPED)
        name = self.log_path.name if self.log_path is not None else "-"
        self.say("[警告] 看护：停止重启（原因代码 {}，退出码 {}，{} 分钟内崩溃 {} 次，其中开机即崩 {} 次）".format(
            reason, returncode, minutes, count, quick))
        self.say("[信息] 看护：已连续崩溃，停止重启（日志 {}）".format(name))
        if reason in ("too_many_crashes", "too_many_crashes_hour", "quick_deaths"):
            try:
                self.dialog(dialog_text(count, minutes))
            except Exception:
                pass

    def run(self):
        """跑到他要退、子进程正常退出、或到限停手为止，返回要用的退出码。"""
        self.log_path = new_log_path(self.wall())
        if self.log_path is None:
            raise _NoSupervision()
        self.install_signals()
        restart_env = None
        extra = ()
        try:
            while True:
                started = self._start_child(restart_env, extra)
                returncode = self._wait_child()
                ran = max(0.0, self.clock() - started)
                if returncode is None:                      # 他要退、子进程收尾太久：放手，自己退
                    self.say("[警告] 看护：子进程收到退出信号后没有退出，已放手")
                    return 1
                intent = self._read_quit_intent(self.child_pid)
                kind = classify_exit(returncode, quit_intent=intent)
                if self.quitting or kind != "crash":
                    self.say("[信息] 看护：上一个进程（PID {}）退出码 {}，不重启".format(self.child_pid, returncode))
                    return _exit_code_of(returncode)
                end = self.clock()
                self.crashes.append((end, ran))
                self.crashes = [c for c in self.crashes if end - c[0] <= HOUR_WINDOW_SEC]
                hour_count = len(self.crashes)
                recent = [c for c in self.crashes if end - c[0] <= WINDOW_SEC]
                count = len(recent)
                quick = sum(1 for c in recent if c[1] < QUICK_DEATH_SEC)
                if hour_count > HOUR_MAX_RESTARTS:
                    self._give_up("too_many_crashes_hour", returncode, hour_count, quick,
                                  minutes=HOUR_WINDOW_SEC // 60)
                    return _exit_code_of(returncode)
                if count > MAX_RESTARTS:
                    self._give_up("too_many_crashes", returncode, count, quick)
                    return _exit_code_of(returncode)
                if quick >= QUICK_DEATH_MAX:
                    self._give_up("quick_deaths", returncode, count, quick)
                    return _exit_code_of(returncode)
                if self._orphaned():
                    self._give_up("orphaned", returncode, count, quick)
                    return _exit_code_of(returncode)
                delay = BACKOFF_SEC[min(count, len(BACKOFF_SEC)) - 1]
                self.say("[信息] 看护：上一个进程（PID {}）退出码 {}，{} 秒后第 {} 次重启".format(
                    self.child_pid, returncode, delay, count))
                self._set_state(STATE_RESTARTING)
                if not self._sleep_interruptibly(delay):
                    self.say("[信息] 看护：等待重启时收到退出信号，不再重启")
                    return _exit_code_of(returncode)
                if self._orphaned():
                    self._give_up("orphaned", returncode, count, quick)
                    return _exit_code_of(returncode)
                restart_env = {"TLT_CRASH_RESTART": "1", "TLT_RESTART_NO": str(count),
                               "TLT_PREV_PID": str(self.child_pid), "TLT_PREV_EXIT": str(returncode),
                               "TLT_PREV_RAN_SEC": str(int(ran))}
                # 浏览器模式重启时不再多开一个标签页
                extra = ("--no-open",) if ("--browser" in self.child_argv
                                           and "--no-open" not in self.child_argv) else ()
        except _NoSupervision:
            if self.child is None:
                raise
            return self._passthrough()
        except BaseException as exc:
            # 程序一次都没起来过：不管出的是什么错（Popen 失败、信号装不上后的 KeyboardInterrupt……），
            # 都往外抛给 main() 去直接 exec 原命令，宁可没有看护也不能让程序起不来
            if self.child is None:
                raise
            # 子进程已经起来了：绝不再起第二份，只等它退出
            self.say("[警告] 看护：自己出错（{}），不再看护，等子进程退出".format(type(exc).__name__))
            return self._passthrough()

    def _passthrough(self):
        """看护自己出了错但子进程已经起来了：不重启、不再起第二份，只等它退出并照抄退出码。
        等的时候又收到 Ctrl-C 就记下继续等（终端也会把它发给子进程，它自己收尾）。"""
        while True:
            try:
                code = self.child.wait()
            except KeyboardInterrupt:
                self.quitting = True
                continue
            except Exception:
                return 1
            return _exit_code_of(code)


def run(child_argv, **kwargs):
    """看护 child_argv（[python, main.py, 参数…]）。返回退出码；logs/ 建不了之类看护起不来时抛 _NoSupervision。"""
    return Supervisor(child_argv, **kwargs).run()


def _exec(child_argv):
    sys.stdout.flush()
    os.execv(child_argv[0], child_argv)


def main(argv=None):
    """python -m app.supervisor -- <python> main.py [参数…]

    看护起不来、条件不满足、入口出了任何异常：都退化成 os.execv 原命令，行为和没有看护时一样。"""
    argv = list(sys.argv[1:] if argv is None else argv)
    if "--" in argv:
        argv = argv[argv.index("--") + 1:]
    if len(argv) < 2:
        print("用法：python -m app.supervisor -- <python> main.py [参数…]")
        return 2
    child_argv = argv
    try:
        ok, _why = should_supervise(child_argv[2:], os.environ, ROOT)
        if not ok and _why == "restarting_wait":
            # 看护正等着重启程序（崩了之后几秒内）：再起一份会撞端口、撞窗口，所以不 exec，说一句就退出
            print("[信息] LiveCueDesk 正在自己重新打开，请稍等几秒，不用再点。 / "
                  "LiveCueDesk is reopening by itself. Please wait a few seconds; "
                  "no need to open it again.")
            return 0
        if not ok:
            _exec(child_argv)
            return 1
        code = run(child_argv)
    except SystemExit:
        raise
    except BaseException:
        # 任何异常（含 logs/ 写不了）：不看护，直接起原命令。子进程已经起来过的异常在 Supervisor.run 里处理
        # （只等它退出、不再起第二份），不会走到这里
        _exec(child_argv)
        return 1
    return code


if __name__ == "__main__":
    sys.exit(main())
