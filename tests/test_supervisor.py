"""崩了自己起来的看护（app/supervisor.py）：纯逻辑，不起真程序。时钟、子进程、睡眠、对话框、ps、kill 都是假的。"""
import re
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

from app import supervisor

ROOT = Path(__file__).resolve().parent.parent
CHILD = ["/fake/python", "main.py"]
ABORT_CODE = -int(signal.SIGABRT)    # 被 SIGABRT 杀死的退出码：macOS 上是 -6，Windows 的信号号不一样（22），不写死


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t

    def sleep(self, sec):
        self.t += sec


class FakeChild:
    def __init__(self, clock, pid, returncode, ran):
        self.clock, self.pid, self.returncode, self.ran = clock, pid, returncode, ran
        self.waited = False

    def wait(self, timeout=None):
        if self.returncode is None:                 # 永远不退出的子进程
            self.clock.t += timeout or 0
            raise subprocess.TimeoutExpired("fake", timeout)
        if not self.waited:
            self.waited = True
            self.clock.t += self.ran
        return self.returncode


class TimedChild(FakeChild):
    """像真的子进程：活满 ran 秒才退出，之前每次 wait(timeout) 都走完 timeout 再超时（看护借这个空当做别的事）。"""

    def wait(self, timeout=None):
        if not hasattr(self, "end"):
            self.end = self.clock.t + self.ran
        if timeout is None or self.clock.t + timeout >= self.end:
            self.clock.t = max(self.clock.t, self.end)
            return self.returncode
        self.clock.t += timeout
        raise subprocess.TimeoutExpired("fake", timeout)


class WaitsForTerm(FakeChild):
    """关终端后自己不收尾的子进程：stop() 之前每次 wait 都超时；stop() 之后再花 ran 秒收尾，以 returncode 退出。
    看护补发 SIGTERM 时由测试调 stop()；不等 SIGTERM 就自己收尾的，在 on_spawn 里直接 stop()。"""

    stopping = False

    def stop(self):
        self.stopping = True

    def wait(self, timeout=None):
        if self.stopping:
            self.clock.t += self.ran
            self.ran = 0
            return self.returncode
        self.clock.t += timeout or 0
        raise subprocess.TimeoutExpired("fake", timeout)


class Rig:
    """script 是每次启动的 (退出码, 活了多久) 列表。"""

    def __init__(self, script, argv=None, on_spawn=None, child_cls=FakeChild):
        self.clock = Clock()
        self.child_cls = child_cls
        self.children = []
        self.script = list(script)
        self.spawned = []           # (argv, env)
        self.dialogs = []
        self.lines = []
        self.kills = []
        self.ps_text = "/fake/python main.py"
        self.on_spawn = on_spawn
        self.sup = supervisor.Supervisor(
            argv or CHILD, environ={"KEEP": "1"}, clock=self.clock, wall=lambda: 1.7e9, spawn=self._spawn,
            sleep=self.clock.sleep, dialog=self.dialogs.append, ps=lambda pid: self.ps_text,
            kill=lambda pid, sig: self.kills.append((pid, sig)), getppid=lambda: 4242,
            terminal_gone=lambda: False, out=self.lines.append)
        self.sup.install_signals = lambda: None

    def _spawn(self, argv, env):
        self.spawned.append((list(argv), dict(env)))
        code, ran = self.script[len(self.spawned) - 1]
        child = self.child_cls(self.clock, 5000 + len(self.spawned), code, ran)
        self.children.append(child)
        if self.on_spawn:
            self.on_spawn(self, child)
        return child

    def run(self):
        return self.sup.run()


def _close_terminal(rig, child):
    """关终端：看护收到 SIGHUP（直接调处理函数，不发真信号；没有 SIGHUP 的平台用 SIGINT），终端也读不到了。"""
    rig.sup.terminal_gone = lambda: True
    rig.sup.on_quit_signal(getattr(signal, "SIGHUP", signal.SIGINT))


# ---- classify_exit -----------------------------------------------------------------------

# 写死的是 macOS 上六个崩溃信号的号（SIGILL 4、SIGTRAP 5、SIGABRT 6、SIGFPE 8、SIGBUS 10、SIGSEGV 11）。各平台不一样：
# Linux 上 SIGBUS 是 7、10 是 SIGUSR1；Windows 的 signal 模块里没有 SIGTRAP、SIGBUS，SIGABRT 是 22。看护只管 macOS 的
# 终端入口，所以写死号码的这几处只在 macOS 上跑；各平台都跑的是 test_crash_codes_follow_this_machines_signal_numbers。
MAC_SIGNAL_NUMBERS = pytest.mark.skipif(sys.platform != "darwin",
                                        reason="写死的是 macOS 的信号号：Linux、Windows 上号码不同或没有这个信号名")


@pytest.mark.parametrize("code,expected", [
    (70, "crash"),
    pytest.param(-4, "crash", marks=MAC_SIGNAL_NUMBERS), pytest.param(-5, "crash", marks=MAC_SIGNAL_NUMBERS),
    pytest.param(-6, "crash", marks=MAC_SIGNAL_NUMBERS), pytest.param(-8, "crash", marks=MAC_SIGNAL_NUMBERS),
    pytest.param(-10, "crash", marks=MAC_SIGNAL_NUMBERS), pytest.param(-11, "crash", marks=MAC_SIGNAL_NUMBERS),
    (0, "deliberate"), (1, "deliberate"), (-1, "deliberate"), (-2, "deliberate"), (-9, "deliberate"),
    (-15, "deliberate"), (130, "deliberate"), (137, "deliberate"), (139, "deliberate"), (143, "deliberate"),
    (99, "deliberate"), (None, "deliberate"),
])
def test_classify_exit_table(code, expected):
    assert supervisor.classify_exit(code) == expected


@pytest.mark.parametrize("code", [70, -4, -5, -6, -8, -10, -11, 0, 1, -9, -15, 130, 99])
def test_quit_intent_is_never_restarted(code):
    assert supervisor.classify_exit(code, quit_intent=True) == "deliberate"


@MAC_SIGNAL_NUMBERS
def test_crash_signal_numbers_are_the_six_names():
    assert sorted(-int(getattr(signal, n)) for n in supervisor.CRASH_SIGNAL_NAMES) == [-11, -10, -8, -6, -5, -4]


def test_crash_codes_follow_this_machines_signal_numbers():
    """各平台都跑、不写死号码：六个名字里本机有的，它的负号算崩；本机没有的名字跳过、不报错（Windows 没有 SIGTRAP、
    SIGBUS）。SIGSEGV 每个平台都有，它的负号一定在里面；除了退出码 70 都是负数；SIGINT、SIGTERM 的负号不算崩。"""
    codes = supervisor._crash_codes()
    assert supervisor.EXIT_CRASH in codes
    assert -int(signal.SIGSEGV) in codes
    assert all(code < 0 for code in codes if code != supervisor.EXIT_CRASH)
    present = [name for name in supervisor.CRASH_SIGNAL_NAMES if hasattr(signal, name)]
    assert "SIGSEGV" in present and "SIGABRT" in present
    for name in present:
        assert supervisor.classify_exit(-int(getattr(signal, name))) == "crash", name
    assert len(codes) - 1 <= len(present)                                  # 不会凭空多出号码
    for name in ("SIGINT", "SIGTERM"):
        assert supervisor.classify_exit(-int(getattr(signal, name))) == "deliberate", name


# ---- 重启次数、退避 ------------------------------------------------------------------------

def test_three_crashes_restart_and_the_fourth_gives_up_with_a_dialog():
    rig = Rig([(70, 100), (70, 100), (70, 100), (70, 100)])
    code = rig.run()
    assert len(rig.spawned) == 4            # 第 1 次启动 + 3 次重启
    assert code == 70
    assert len(rig.dialogs) == 1
    text = rig.dialogs[0]
    assert "10" in text and "4" in text
    assert text.index("LiveCueDesk 多次意外退出") < text.index("LiveCueDesk keeps quitting")   # 中文一段在前、英文一段在后


def test_the_give_up_dialog_is_pinned_in_both_languages():
    """12-24 定稿：中文一段、英文一段，每段第一行是标题、空一行是正文。"""
    assert supervisor.dialog_text(4, 10) == (
        "LiveCueDesk 多次意外退出\n\n10 分钟内退出 4 次，已停止自动重新打开。\n"
        "重新打开后仍意外退出时，将程序文件夹 logs 中最新的 supervisor 日志发送给开发者。\n\n"
        "LiveCueDesk keeps quitting unexpectedly\n\nIt quit 4 times in 10 minutes and won’t reopen by itself.\n"
        "Open it again. If it quits again, send the newest supervisor log from the logs folder in the app "
        "folder to the developer.")


def test_backoff_is_2_5_10_and_restart_no_is_the_count_in_the_window():
    rig = Rig([(70, 100), (70, 100), (70, 100), (0, 100)])
    start = rig.clock.t
    rig.run()
    envs = [env for _, env in rig.spawned]
    assert "TLT_CRASH_RESTART" not in envs[0]
    assert [e["TLT_RESTART_NO"] for e in envs[1:]] == ["1", "2", "3"]
    assert all(e["TLT_CRASH_RESTART"] == "1" for e in envs[1:])
    assert envs[1]["TLT_PREV_PID"] == "5001" and envs[1]["TLT_PREV_EXIT"] == "70"
    assert envs[1]["TLT_PREV_RAN_SEC"] == "100"
    # 4 次启动各活 100 秒，加上三次退避 2 + 5 + 10
    assert rig.clock.t - start == pytest.approx(4 * 100 + 2 + 5 + 10)


def test_two_quick_deaths_stop_at_once():
    rig = Rig([(70, 3), (70, 3)])
    rig.run()
    assert len(rig.spawned) == 2
    assert len(rig.dialogs) == 1


def test_one_quick_death_then_a_long_life_still_restarts():
    rig = Rig([(70, 3), (70, 300), (0, 10)])
    rig.run()
    assert len(rig.spawned) == 3
    assert rig.dialogs == []


def test_the_window_slides_so_old_crashes_do_not_count():
    rig = Rig([(70, 100), (70, 100), (70, 100), (70, 700), (70, 100), (0, 1)])
    rig.run()
    assert len(rig.spawned) == 6          # 第 4 次崩时前面的已经滑出 10 分钟窗口
    assert rig.dialogs == []
    # 第 4 次崩（活了 700 秒）时前面三次已滑出窗口，窗口内它是第 1 次；再崩一次才是第 2 次
    assert [spawn[1]["TLT_RESTART_NO"] for spawn in rig.spawned[4:6]] == ["1", "2"]


def test_slow_crashes_stop_after_six_restarts_in_an_hour_with_a_dialog_and_a_log_line():
    # 每次活 400 秒再崩：10 分钟窗口里最多 2 次，永远凑不够 4 次；但一小时内第 7 次崩就不再重启
    rig = Rig([(70, 400)] * 7)
    code = rig.run()
    assert len(rig.spawned) == 7            # 第 1 次启动 + 6 次重启
    assert code == 70
    assert len(rig.dialogs) == 1
    text = rig.dialogs[0]
    assert "60" in text and "7" in text
    assert text.index("LiveCueDesk 多次意外退出") < text.index("LiveCueDesk keeps quitting")
    assert any("too_many_crashes_hour" in line or "停止重启" in line for line in rig.lines)


def test_slow_crashes_that_slide_out_of_the_hour_keep_restarting():
    # 每次活 600 秒：第 7 次崩时最早的一次已经滑出一小时，窗口里只剩 6 次，不到限
    rig = Rig([(70, 600)] * 7 + [(0, 1)])
    rig.run()
    assert len(rig.spawned) == 8
    assert rig.dialogs == []


def test_the_ten_minute_rule_still_wins_when_it_trips_first():
    rig = Rig([(70, 100)] * 4)
    rig.run()
    assert len(rig.spawned) == 4
    assert "10" in rig.dialogs[0]


@pytest.mark.parametrize("code", [0, 1, -9, -15, 143, 99])
def test_a_deliberate_exit_is_not_restarted_and_the_code_is_copied(code):
    rig = Rig([(code, 100)])
    got = rig.run()
    assert len(rig.spawned) == 1
    assert got == (128 - code if code < 0 else code)


def test_quitting_makes_even_a_crash_final():
    rig = Rig([(-11, 100)], on_spawn=lambda r, c: setattr(r.sup, "quitting", True))
    rig.run()
    assert len(rig.spawned) == 1
    assert rig.sup.crashes == []                                      # 要退了：这次崩不记账（改坏一轮 TM27）
    assert not any("秒后第" in line for line in rig.lines)            # 也不写「N 秒后第 M 次重启」
    assert any("不重启" in line for line in rig.lines)


def test_a_signal_during_the_backoff_wait_stops_the_restart():
    rig = Rig([(70, 100), (0, 1)])
    real_sleep = rig.sup.sleep

    def sleep(sec):
        rig.sup.quitting = True
        real_sleep(sec)

    rig.sup.sleep = sleep
    rig.run()
    assert len(rig.spawned) == 1


def test_quit_intent_file_written_by_the_child_means_no_restart(tmp_path):
    def write_intent(rig, child):
        supervisor.quit_intent_path().parent.mkdir(parents=True, exist_ok=True)
        supervisor.quit_intent_path().write_text('{"pid": %d, "at": 1}' % child.pid, encoding="utf-8")

    rig = Rig([(ABORT_CODE, 100)], on_spawn=write_intent)
    rig.run()
    assert len(rig.spawned) == 1
    assert not supervisor.quit_intent_path().exists()        # 读完就删


def test_a_quit_intent_from_another_pid_does_not_count():
    def write_intent(rig, child):
        supervisor.quit_intent_path().parent.mkdir(parents=True, exist_ok=True)
        supervisor.quit_intent_path().write_text('{"pid": 1, "at": 1}', encoding="utf-8")

    rig = Rig([(ABORT_CODE, 100), (0, 1)], on_spawn=write_intent)
    rig.run()
    assert len(rig.spawned) == 2


def test_browser_mode_restart_gets_no_open_but_window_mode_does_not():
    rig = Rig([(70, 100), (0, 1)], argv=CHILD + ["--browser"])
    rig.run()
    assert "--no-open" not in rig.spawned[0][0]
    assert rig.spawned[1][0][-1] == "--no-open"
    rig = Rig([(70, 100), (0, 1)], argv=CHILD + ["--browser", "--no-open"])
    rig.run()
    assert rig.spawned[1][0].count("--no-open") == 1
    rig = Rig([(70, 100), (0, 1)])
    rig.run()
    assert rig.spawned[1][0] == CHILD


def test_the_supervisors_own_environ_is_not_changed_and_stale_restart_keys_are_dropped():
    rig = Rig([(0, 1)])
    rig.sup.environ = {"TLT_CRASH_RESTART": "1", "TLT_RESTART_NO": "9", "KEEP": "1"}
    rig.run()
    assert "TLT_CRASH_RESTART" not in rig.spawned[0][1] and rig.spawned[0][1]["KEEP"] == "1"
    assert rig.sup.environ["TLT_RESTART_NO"] == "9"


def test_an_orphaned_supervisor_does_not_restart():
    rig = Rig([(70, 100), (0, 1)])
    rig.sup.initial_ppid = 4242
    rig.sup.getppid = lambda: 1
    rig.run()
    assert len(rig.spawned) == 1
    assert rig.dialogs == []                    # 被收养不是「连着崩」，不弹框
    assert any("orphaned" in line for line in rig.lines)


def test_a_gone_terminal_does_not_restart():
    rig = Rig([(70, 100), (0, 1)])
    rig.sup.terminal_gone = lambda: True
    rig.run()
    assert len(rig.spawned) == 1


def test_giving_up_writes_the_reason_into_the_log_file():
    rig = Rig([(70, 3), (70, 3)])
    rig.run()
    logs = sorted(supervisor.logs_dir().glob("supervisor-*.log"))
    assert len(logs) == 1
    text = logs[0].read_text(encoding="utf-8")
    assert "quick_deaths" in text and "停止重启" in text


def test_a_supervisor_record_is_written_with_both_pids():
    rig = Rig([(0, 1)])
    rig.run()
    record = supervisor._read_json(supervisor.supervisor_json_path())
    assert record["child_pid"] == 5001 and isinstance(record["wrapper_pid"], int)
    assert isinstance(record["started_at"], int)


# ---- 信号：只对记下的子进程号发 SIGTERM，发之前核对命令行 -----------------------------------------

def test_sigterm_is_forwarded_only_to_the_recorded_child_after_checking_its_command_line():
    rig = Rig([(0, 1)])
    rig.sup.child_pid = 5001
    rig.sup.on_quit_signal(signal.SIGTERM)
    assert rig.sup.quitting and rig.kills == [(5001, signal.SIGTERM)]


def test_sigterm_is_not_forwarded_when_the_command_line_does_not_match():
    rig = Rig([(0, 1)])
    rig.sup.child_pid = 5001
    rig.ps_text = "/usr/bin/vim notes.txt"
    rig.sup.on_quit_signal(signal.SIGTERM)
    assert rig.sup.quitting and rig.kills == []
    rig.ps_text = None
    rig.sup.on_quit_signal(signal.SIGTERM)
    assert rig.kills == []


def test_sighup_and_sigint_only_set_quitting_and_send_nothing():
    rig = Rig([(0, 1)])
    rig.sup.child_pid = 5001
    assert hasattr(signal, "SIGHUP") or sys.platform == "win32"
    if hasattr(signal, "SIGHUP"):                     # Windows 的 signal 模块里没有 SIGHUP：那边只发 SIGINT
        rig.sup.on_quit_signal(signal.SIGHUP)
    rig.sup.on_quit_signal(signal.SIGINT)
    assert rig.sup.quitting and rig.kills == []


def test_a_drill_child_is_recognised_by_its_own_script_name():
    rig = Rig([(0, 1)], argv=["/fake/python", "tools/drill/drill_boot.py"])
    rig.sup.child_pid = 5001
    rig.ps_text = "/fake/python /x/tools/drill/drill_boot.py"
    assert rig.sup.forward_term() is True


def test_after_quitting_a_stuck_child_gets_one_more_sigterm_after_30s_then_is_let_go():
    rig = Rig([(None, 0)])
    rig.sup.quitting = True
    got = rig.run()
    assert got == 1
    assert rig.kills == [(5001, signal.SIGTERM)]                       # 只补发一次，不发别的
    waited = rig.clock.t - 1000.0
    assert supervisor.QUIT_WAIT_SEC + supervisor.QUIT_TERM_WAIT_SEC <= waited \
        < supervisor.QUIT_WAIT_SEC + supervisor.QUIT_TERM_WAIT_SEC + 2


# ---- should_supervise ----------------------------------------------------------------------

@pytest.mark.parametrize("argv", [["--demo"], ["--doctor"], ["-h"], ["--help"], ["--browser", "--demo"],
                                  ["https://example.invalid/@x/live"], ["http://example.invalid/a.flv"]])
def test_should_not_supervise_these_arguments(tmp_path, argv):
    ok, why = supervisor.should_supervise(argv, {}, tmp_path, ps=lambda pid: "", pid_alive=lambda pid: False)
    assert ok is False and why in ("flag", "url_argument")


def test_should_supervise_plain_and_ordinary_arguments(tmp_path):
    for argv in ([], ["--browser"], ["--target", "en"], ["--port", "8770"]):
        assert supervisor.should_supervise(argv, {}, tmp_path, ps=lambda pid: "",
                                           pid_alive=lambda pid: False) == (True, "ok")


def test_should_not_supervise_with_the_env_switch_or_the_marker_file(tmp_path):
    assert supervisor.should_supervise([], {"TLT_SUPERVISE": "0"}, tmp_path)[0] is False
    assert supervisor.should_supervise([], {"TLT_SUPERVISE": "1"}, tmp_path, ps=lambda p: "",
                                       pid_alive=lambda p: False)[0] is True
    (tmp_path / ".no-supervise").write_text("", encoding="utf-8")
    assert supervisor.should_supervise([], {}, tmp_path) == (False, "no_supervise_file")


def test_should_not_supervise_when_another_live_supervisor_owns_the_folder(tmp_path):
    supervisor._write_json_atomic(supervisor.supervisor_json_path(), {"wrapper_pid": 777, "child_pid": 778})
    alive = lambda pid: True        # noqa: E731
    assert supervisor.should_supervise([], {}, tmp_path, ps=lambda pid: "python -m app.supervisor -- x",
                                       pid_alive=alive) == (False, "already_supervised")
    # 进程号被别的程序用了：命令行里没有 app.supervisor，不算
    assert supervisor.should_supervise([], {}, tmp_path, ps=lambda pid: "/usr/bin/vim",
                                       pid_alive=alive) == (True, "ok")
    # 记着的看护已经死了
    assert supervisor.should_supervise([], {}, tmp_path, ps=lambda pid: "app.supervisor",
                                       pid_alive=lambda pid: False) == (True, "ok")


def test_the_shell_case_list_matches_the_supervisor_lists():
    """Start.command 里的 case 清单和 supervisor 里的是同一份。"""
    text = (ROOT / "Start.command").read_text(encoding="utf-8")
    m = re.search(r'for a in "\$@"; do\n\s*case "\$a" in\n\s*([^)]*)\) supervise=0 ;;', text)
    assert m, "Start.command 里没找到 case 清单"
    shell = set(m.group(1).split("|"))
    python = set(supervisor.NO_SUPERVISE_FLAGS) | {p + "*" for p in supervisor.NO_SUPERVISE_URL_PREFIXES}
    assert shell == python
    assert "--url" not in text.split("崩了自己起来")[1]


# ---- 源码钉死 -----------------------------------------------------------------------------

def test_supervisor_source_has_no_port_or_name_based_process_hunting():
    text = (ROOT / "app" / "supervisor.py").read_text(encoding="utf-8")
    for banned in ("lsof", "pgrep", "pkill", "killall", "SIGKILL", "kill -9"):
        assert banned not in text, banned
    for line in text.splitlines():
        stripped = line.strip()
        assert not stripped.startswith(("import app", "from app")), stripped


def test_supervisor_only_ever_sends_sigterm():
    text = (ROOT / "app" / "supervisor.py").read_text(encoding="utf-8")
    sent = re.findall(r"self\.kill\([^)]*\)", text)
    assert sent == ["self.kill(pid, signal.SIGTERM)"]


# ---- 入口：任何异常都退化成 exec ---------------------------------------------------------------

def test_main_falls_back_to_exec_when_supervision_cannot_start(monkeypatch):
    execs = []
    monkeypatch.setattr(supervisor, "_exec", lambda argv: execs.append(list(argv)))
    monkeypatch.setattr(supervisor, "should_supervise", lambda *a, **k: (True, "ok"))

    def boom(*a, **k):
        raise OSError("read-only")

    monkeypatch.setattr(supervisor, "run", boom)
    supervisor.main(["--", "/fake/python", "main.py", "--browser"])
    assert execs == [["/fake/python", "main.py", "--browser"]]


def test_main_execs_the_original_command_when_it_should_not_supervise(monkeypatch):
    execs = []
    monkeypatch.setattr(supervisor, "_exec", lambda argv: execs.append(list(argv)))
    monkeypatch.setattr(supervisor, "run", lambda *a, **k: pytest.fail("不该看护"))
    supervisor.main(["--", "/fake/python", "main.py", "--demo"])
    assert execs == [["/fake/python", "main.py", "--demo"]]


# ---- S3 复查（反方）后加的几条：等着重启时不另起一份、第一次起不来往外抛、已起来的不再 exec ------------------

def test_a_second_launch_during_the_restart_wait_prints_a_line_and_does_not_exec(tmp_path, monkeypatch, capsys):
    supervisor._write_json_atomic(supervisor.supervisor_json_path(),
                                  {"wrapper_pid": 777, "child_pid": 778, "state": "restarting",
                                   "started_at": int(time.time())})
    alive = lambda pid: True        # noqa: E731
    ps = lambda pid: "python -m app.supervisor -- x"        # noqa: E731
    assert supervisor.should_supervise([], {}, tmp_path, ps=ps, pid_alive=alive) == (False, "restarting_wait")
    # 运行中：和以前一样不看护、照常 exec；已停手（弹框里）：可以接着看护
    for state, expected in (("running", (False, "already_supervised")), ("stopped", (True, "ok"))):
        supervisor._write_json_atomic(supervisor.supervisor_json_path(),
                                      {"wrapper_pid": 777, "child_pid": 778, "state": state})
        assert supervisor.should_supervise([], {}, tmp_path, ps=ps, pid_alive=alive) == expected
    execs = []
    monkeypatch.setattr(supervisor, "_exec", lambda argv: execs.append(list(argv)))
    monkeypatch.setattr(supervisor, "should_supervise", lambda *a, **k: (False, "restarting_wait"))
    assert supervisor.main(["--", "/fake/python", "main.py"]) == 0
    assert execs == [] and capsys.readouterr().out == (       # 只打在终端里：照旧是界面改短以前的原句
        "[信息] LiveCueDesk 正在自己重新打开，请稍等几秒，不用再点。 / LiveCueDesk is reopening by itself. "
        "Please wait a few seconds; no need to open it again.\n")


def test_the_record_says_restarting_during_the_backoff_and_stopped_when_giving_up():
    states = []
    rig = Rig([(70, 100), (70, 100), (70, 100), (70, 100)])
    real = rig.sup._set_state
    rig.sup._set_state = lambda state: (states.append(state), real(state))[1]
    rig.run()
    assert states.count("restarting") == 3 and states[-1] == "stopped"


def test_a_restarted_child_is_marked_restarting_for_its_first_20_seconds_then_running():
    """强复查 C 建议 3：重启起来的子进程还没占上端口的头几秒，再双击不许另起一份。重启后头 RESTART_SETTLE_SEC 秒
    记录仍写 restarting（再双击只说「请稍等」），到点改回 running。第一次启动照旧直接写 running。"""
    seen = []
    rig = Rig([(70, 100), (0, 60)], child_cls=TimedChild)
    real = rig.sup._write_record

    def spy(state=supervisor.STATE_RUNNING, strict=True):
        seen.append((state, rig.clock.t))
        return real(state, strict)

    rig.sup._write_record = spy
    assert rig.run() == 0
    assert [s for s, _ in seen] == ["running", "restarting", "restarting", "running"]
    assert seen[3][1] - seen[2][1] == pytest.approx(supervisor.RESTART_SETTLE_SEC, abs=supervisor.POLL_SEC)


def test_a_restarting_record_older_than_a_minute_or_without_a_time_is_not_believed(tmp_path):
    """看护在等重启时被挂起（Ctrl-Z）之类：记录一直写着 restarting。超过 RESTARTING_STALE_SEC 秒、或没有写入时刻，
    就不认；再双击回到「已有看护 → 直接起」，不会永远只说「请稍等」。"""
    alive = lambda pid: True                                    # noqa: E731
    ps = lambda pid: "python -m app.supervisor -- x"            # noqa: E731
    at = 1_700_000_000
    record = {"wrapper_pid": 777, "child_pid": 778, "state": "restarting", "started_at": at}
    supervisor._write_json_atomic(supervisor.supervisor_json_path(), record)
    assert supervisor.supervisor_restarting(ps=ps, pid_alive=alive, now=at + 5) is True
    assert supervisor.supervisor_restarting(ps=ps, pid_alive=alive, now=at + supervisor.RESTARTING_STALE_SEC) is True
    assert supervisor.supervisor_restarting(ps=ps, pid_alive=alive, now=at + supervisor.RESTARTING_STALE_SEC + 1) is False
    supervisor._write_json_atomic(supervisor.supervisor_json_path(), dict(record, started_at=int(time.time()) - 600))
    assert supervisor.should_supervise([], {}, tmp_path, ps=ps, pid_alive=alive) == (False, "already_supervised")
    del record["started_at"]
    supervisor._write_json_atomic(supervisor.supervisor_json_path(), record)
    assert supervisor.supervisor_restarting(ps=ps, pid_alive=alive, now=at) is False


def test_closing_the_terminal_lets_the_child_finish_and_never_restarts():
    """复查 A 测试第 8 条（伪终端里关终端）用假的演：看护收到 SIGHUP、终端没了；子进程自己没收尾，看护等满
    QUIT_WAIT_SEC 只对它补发一次 SIGTERM，它花 2 秒收完尾以 0 退出；看护不重启、不弹框、不放手、照抄退出码。
    12-01 伪终端演练 H1 看到的就是这样（看护 30.5 秒后退出、子进程退出码 0）。"""
    rig = Rig([(0, 2)], on_spawn=_close_terminal, child_cls=WaitsForTerm)
    rig.sup.kill = lambda pid, sig: (rig.kills.append((pid, sig)), rig.children[-1].stop())
    assert rig.run() == 0
    assert len(rig.spawned) == 1 and rig.dialogs == [] and rig.sup.crashes == []
    assert rig.kills == [(5001, signal.SIGTERM)]                      # 只对记下的子进程补发一次
    waited = rig.clock.t - 1000.0
    assert supervisor.QUIT_WAIT_SEC <= waited < supervisor.QUIT_WAIT_SEC + supervisor.QUIT_TERM_WAIT_SEC
    assert any("不重启" in line for line in rig.lines)
    assert not any("秒后第" in line or "已放手" in line for line in rig.lines)


@pytest.mark.parametrize("code", [0, -11])
def test_after_the_terminal_closes_a_child_that_finishes_or_crashes_by_itself_is_not_restarted(code):
    """关终端后子进程自己收尾（退出码 0），或收尾途中崩了（-11）：都不重启、不补发 SIGTERM、不记崩溃、不弹框。
    -11 这一条同时咬住改坏一轮的 TM27（关终端这条路上）。"""
    def close_and_finish(rig, child):
        _close_terminal(rig, child)
        child.stop()

    rig = Rig([(code, 1)], on_spawn=close_and_finish, child_cls=WaitsForTerm)
    assert rig.run() == (128 - code if code < 0 else code)
    assert len(rig.spawned) == 1 and rig.kills == [] and rig.dialogs == [] and rig.sup.crashes == []
    assert not any("秒后第" in line or "停止重启" in line for line in rig.lines)


def test_a_first_spawn_that_raises_goes_out_to_the_caller_instead_of_being_swallowed():
    rig = Rig([(0, 1)])

    def boom(argv, env):
        raise OSError("popen failed")

    rig.sup.spawn = boom
    with pytest.raises(OSError):
        rig.run()


def test_an_interrupt_after_the_child_started_waits_for_it_and_never_starts_a_second_one():
    rig = Rig([(0, 1)])
    real_start = rig.sup._start_child

    def start_then_interrupt(*a, **k):
        real_start(*a, **k)
        raise KeyboardInterrupt()

    rig.sup._start_child = start_then_interrupt
    assert rig.run() == 0 and len(rig.spawned) == 1
