"""内置拉起用的那几个函数（app/flash_sale.py「内置拉起」一节）：找 flash/、找 Node、拼 argv、清环境、脱离着起、
记进程号。接线（点键、等应答、说哪一句）在 tests/test_flash_launch_pipeline.py。

**绝不起真的 node、真的 launcher、专用 Chrome**：tests/conftest.py 把 flash/ 的位置、找 Node 的函数、进程号文件都换成了
找不到的。这里测真的 find_node 时五样全部注入（which / usable / shell / version / home），不真的跑登录 shell、不真的跑
node；起进程的 popen、查命令行的 command 也都注入。只有最后一节的两条真的起进程：起的是 sys.executable，跑 tmp_path 里
一段名叫 launcher.mjs 的 Python（假后台），先经测试总网的 allowing_launcher 登记；收尾只按自己起的那个进程对象结束它
（测试文件里可以结束自己起的假后台，产品代码不行）。
"""
import contextlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import pytest

from app import flash_sale as fs
from tests import socket_net as N

ROOT = Path(__file__).resolve().parent.parent
# 导入时留下真的那几个（导入、收集阶段不在 conftest 的任何夹具里）。REAL_FIND_NODE 只在五样全部注入时才调用
REAL_LAUNCHER_DIR = fs.launcher_dir
REAL_FIND_NODE = fs.find_node
REAL_RECORD_PATH = fs.launch_record_path

SPAWN_WAIT_SEC = 20          # 假后台最多等这么久写出它看到的东西（忙的机器上起一个 Python 也要几秒）


def never(*args, **kwargs):
    raise AssertionError("这里不该被调用")


# ---- 隔离网 ----------------------------------------------------------------------------------

def test_tests_never_see_a_real_launcher_node_or_record():
    """conftest 的 autouse 夹具：flash/ 的位置、进程号文件都是不存在的路径（不是仓库里真的那两个），找 Node 的函数
    换成了什么都找不到。漏传位置的调用走的也是换过的值：缺省值都是调用那一刻才取。"""
    assert fs.find_launcher(platform="darwin") is None
    assert fs.launcher_dir() != REAL_LAUNCHER_DIR() and not fs.launcher_dir().exists()
    assert REAL_LAUNCHER_DIR() == ROOT / "flash"
    # 先比是不是同一个函数，过了才调用：万一没换掉，调用就是真的跑登录 shell、跑 node
    assert fs.find_node is not REAL_FIND_NODE
    assert fs.find_node() == (None, "missing")
    assert fs.launch_record_path() != REAL_RECORD_PATH() and not fs.launch_record_path().exists()
    assert REAL_RECORD_PATH() == ROOT / "logs" / "flash-launcher.json"
    assert fs.read_launch_record() is None
    assert fs.recorded_launcher(command=never) is None


# ---- 找 flash/、认端口 -------------------------------------------------------------------------

def test_the_launcher_is_a_file_named_launcher_mjs_and_only_on_macos(tmp_path):
    folder = tmp_path / "flash"
    folder.mkdir()
    assert fs.find_launcher(platform="darwin", folder=folder) is None            # 空文件夹
    (folder / "launcher.mjs").write_text("// fake\n", encoding="utf-8")
    assert fs.find_launcher(platform="darwin", folder=folder) == folder / "launcher.mjs"
    assert fs.find_launcher(platform="darwin", folder=str(folder)) == folder / "launcher.mjs"
    assert fs.find_launcher(platform="linux", folder=folder) is None
    assert fs.find_launcher(platform="win32", folder=folder) is None

    only_a_folder = tmp_path / "flash-with-a-folder"
    (only_a_folder / "launcher.mjs").mkdir(parents=True)                           # 同名的是个文件夹：不算
    assert fs.find_launcher(platform="darwin", folder=only_a_folder) is None
    other_name = tmp_path / "flash-other-name"
    other_name.mkdir()
    (other_name / "launcher.js").write_text("// fake\n", encoding="utf-8")         # 名字不对：不算
    assert fs.find_launcher(platform="darwin", folder=other_name) is None
    assert fs.find_launcher(platform="darwin", folder=tmp_path / "nope") is None   # 文件夹不存在
    assert fs.find_launcher(platform="darwin", folder="bad\x00name") is None       # 看不了：当没有，不抛


def test_the_launcher_folder_is_looked_up_at_call_time(tmp_path, monkeypatch):
    """不传 folder：用的是调用那一刻的 launcher_dir()（conftest 才换得掉，用例也才指得到 tmp_path）。"""
    folder = tmp_path / "flash"
    folder.mkdir()
    (folder / "launcher.mjs").write_text("// fake\n", encoding="utf-8")
    assert fs.find_launcher(platform="darwin") is None
    monkeypatch.setattr(fs, "launcher_dir", lambda: folder)
    assert fs.find_launcher(platform="darwin") == folder / "launcher.mjs"


@pytest.mark.parametrize("port, ok", [
    (8765, True), (8774, True),
    (8764, False), (8775, False), (8790, False), (0, False), (None, False), ("8765", False), (True, False),
    (8765.0, False),
])
def test_only_the_live_port_range_may_launch(port, ok):
    assert fs.launch_port_ok(port) is ok


# ---- 找 Node ---------------------------------------------------------------------------------

@pytest.mark.parametrize("text, major", [
    ("v26.13.0\n", 26), ("v22.0.0", 22), ("18.19.1", 18), ("  v24.1.0  ", 24),
    ("", None), ("node", None), ("v22", None), (None, None), (b"v22.0.0", None), (22, None),
])
def test_node_major(text, major):
    assert fs.node_major(text) == major


def look_for_node(tmp_path, on_path=None, usable=(), shell="", version="v22.0.0"):
    """真的 find_node，五样全部注入：PATH 里查到的（on_path）、哪些路径算可用（usable）、登录 shell 的输出（shell，
    给异常就抛它）、node --version 的输出（version，给异常就抛它）、家目录（tmp_path/home）。
    → (find_node 的返回值, {"shell": 被调了几次, "version": 问过哪些路径})。"""
    calls = {"shell": 0, "version": []}

    def fake_which(name):
        assert name == "node"
        return on_path

    def fake_shell():
        calls["shell"] += 1
        if isinstance(shell, BaseException):
            raise shell
        return shell

    def fake_version(node):
        calls["version"].append(node)
        if isinstance(version, BaseException):
            raise version
        return version

    found = REAL_FIND_NODE(which=fake_which, usable=lambda path: path in usable, shell=fake_shell,
                           version=fake_version, home=tmp_path / "home")
    return found, calls


def test_node_on_the_path_is_used_and_the_shell_is_not_asked(tmp_path):
    node = str(tmp_path / "bin" / "node")
    found, calls = look_for_node(tmp_path, on_path=node, usable=(node,), shell=AssertionError("shell"))
    assert found == (node, None)
    assert calls == {"shell": 0, "version": [node]}


def test_node_is_looked_for_in_the_fixed_places_then_under_home(tmp_path):
    volta = str(tmp_path / "home" / ".volta" / "bin" / "node")
    assert fs.NODE_FIXED == ("/usr/local/bin/node", "/opt/homebrew/bin/node")
    stale = str(tmp_path / "gone" / "node")           # PATH 里查到了，却不是可执行文件：跳过，接着看

    found, calls = look_for_node(tmp_path, usable=("/opt/homebrew/bin/node",), shell=AssertionError("shell"))
    assert found == ("/opt/homebrew/bin/node", None) and calls["shell"] == 0
    found, _calls = look_for_node(tmp_path, on_path=stale, usable=fs.NODE_FIXED + (volta,))
    assert found == ("/usr/local/bin/node", None)     # 先后：/usr/local/bin 在 /opt/homebrew/bin 前
    found, calls = look_for_node(tmp_path, usable=(volta,), shell=AssertionError("shell"))
    assert found == (volta, None) and calls["shell"] == 0


def test_the_login_shell_is_the_last_resort_and_its_last_line_must_be_a_full_path(tmp_path):
    node = str(tmp_path / "local" / "node" / "bin" / "node")       # 本平台的完整路径
    assert os.path.isabs(node)

    found, calls = look_for_node(tmp_path, usable=(node,), shell="hello from profile\n{}\n\n".format(node))
    assert found == (node, None)
    assert calls == {"shell": 1, "version": [node]}
    # 最后一行不是完整路径（别名、函数名、相对路径）：不用，哪怕它「可用」
    for text in ("node\n", "{}\nnode\n".format(node), "alias node=x\n", "bin/node\n"):
        found, calls = look_for_node(tmp_path, usable=(node, "node", "bin/node", "alias node=x"), shell=text)
        assert found == (None, "missing") and calls == {"shell": 1, "version": []}, text
    # 是完整路径，但那里没有可执行文件
    found, _calls = look_for_node(tmp_path, shell="{}\n".format(node))
    assert found == (None, "missing")
    # 没有输出、读不出、超时、shell 起不来：都是没找到，不抛
    for nothing in ("", "\n\n", None, b"/bin/node\n", subprocess.TimeoutExpired(["zsh"], 10),
                    FileNotFoundError(2, "no zsh"), ValueError("x")):
        found, calls = look_for_node(tmp_path, usable=(node, "/bin/node"), shell=nothing)
        assert found == (None, "missing") and calls["version"] == [], repr(nothing)


@pytest.mark.parametrize("version, expected", [
    ("v22.0.0", None), ("v26.13.0\n", None),
    ("v20.11.0", "too_old"), ("v21.99.9\n", "too_old"), ("18.19.1", "too_old"),
    ("", "no_version"), ("not a version", "no_version"), (None, "no_version"),
    (OSError(8, "exec format"), "no_version"), (subprocess.TimeoutExpired(["node"], 5), "no_version"),
])
def test_a_found_node_must_report_a_new_enough_version(tmp_path, version, expected):
    node = str(tmp_path / "bin" / "node")
    found, calls = look_for_node(tmp_path, on_path=node, usable=(node,), version=version)
    assert found == ((node, None) if expected is None else (None, expected))
    assert calls["version"] == [node]
    assert fs.NODE_MIN_MAJOR == 22


# ---- argv、环境、起进程 ------------------------------------------------------------------------

def test_launch_argv_is_node_then_the_launcher():
    assert fs.launch_argv("/x/node", "/y/flash/launcher.mjs") == ["/x/node", "/y/flash/launcher.mjs"]
    node, launcher = Path("/x y/bin/node"), Path("/a b/flash/launcher.mjs")
    assert fs.launch_argv(node, launcher) == [str(node), str(launcher)]      # 带空格的路径是一个元素


def test_launch_env_drops_every_fsa_variable():
    given = {"HOME": "/h", "PATH": "/usr/bin", "FSA_ANYTHING": "1", "FSA_X": "1", "FSA_SOME_FLAG": "/x",
             "FSA_OTHER": "1", "XFSA_KEEP": "1"}
    before = dict(given)
    env = fs.launch_env(given)
    assert env == {"HOME": "/h", "PATH": "/usr/bin", "XFSA_KEEP": "1"}
    assert given == before and env is not given


def test_launch_env_reads_the_process_environment_at_call_time(monkeypatch):
    monkeypatch.setenv("FSA_X", "1")
    monkeypatch.setenv("TLT_TEST_KEEP_ME", "1")
    env = fs.launch_env()
    assert "FSA_X" not in env and env["TLT_TEST_KEEP_ME"] == "1"
    assert not [key for key in env if key.startswith("FSA_")]
    assert os.environ["FSA_X"] == "1"              # 本程序自己的环境不动


class RecordingPopen:
    def __init__(self):
        self.calls = []

    def __call__(self, *args, **kwargs):
        self.calls.append((args, kwargs))
        return "the-process"


def test_spawn_is_detached_and_keeps_no_pipe():
    popen = RecordingPopen()
    env = {"HOME": "/h"}
    argv = ("/x/node", "/y/flash/launcher.mjs")
    assert fs.spawn_launcher(argv, env, popen=popen) == "the-process"
    (args, kwargs), = popen.calls
    assert args == (["/x/node", "/y/flash/launcher.mjs"],)
    # 正好这几样：新会话、三个标准流都不接回、环境是传进去的那一份；没有 cwd（沿用本程序的工作目录）、不经 shell
    assert kwargs == {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL,
                      "env": env, "start_new_session": True, "close_fds": True}
    assert kwargs["env"] is env and kwargs["start_new_session"] is True and kwargs["close_fds"] is True


def test_spawn_without_an_environment_still_drops_the_fsa_variables(monkeypatch):
    """env 传 None：交给 Popen 的不是 None（那是原样继承），是去掉 FSA_ 以后的一份。"""
    monkeypatch.setenv("FSA_X", "1")
    monkeypatch.setenv("TLT_TEST_KEEP_ME", "1")
    popen = RecordingPopen()
    fs.spawn_launcher(["/x/node", "/y/flash/launcher.mjs"], None, popen=popen)
    (_args, kwargs), = popen.calls
    assert isinstance(kwargs["env"], dict) and kwargs["env"]["TLT_TEST_KEEP_ME"] == "1"
    assert not [key for key in kwargs["env"] if key.startswith("FSA_")]


def test_spawn_refuses_inside_pytest_without_an_injected_popen(monkeypatch):
    monkeypatch.setattr(fs.subprocess, "Popen", never)
    assert os.environ.get("PYTEST_CURRENT_TEST")
    with pytest.raises(RuntimeError):
        fs.spawn_launcher(["x"], {})


def test_outside_pytest_spawn_goes_through_subprocess_popen(monkeypatch):
    """装好的那一份里没有 PYTEST_CURRENT_TEST：不传 popen 用的就是 subprocess.Popen。这里把它换成记账的替身，
    argv 也是不存在的路径，什么都不会真的起来。"""
    popen = RecordingPopen()
    monkeypatch.setattr(fs.subprocess, "Popen", popen)
    monkeypatch.delenv("PYTEST_CURRENT_TEST")
    argv = ["/nonexistent-tlt-test/node", "/nonexistent-tlt-test/flash/not-a-launcher"]
    assert fs.spawn_launcher(argv, {}) == "the-process"
    (args, kwargs), = popen.calls
    assert args == (argv,) and kwargs["start_new_session"] is True and "cwd" not in kwargs


# ---- 进程号记录 --------------------------------------------------------------------------------

def test_the_record_keeps_the_pid_the_launcher_path_and_the_time(tmp_path):
    record = tmp_path / "r.json"
    launcher = tmp_path / "flash" / "launcher.mjs"
    assert fs.write_launch_record(4321, launcher, record) is True
    assert fs.read_launch_record(record) == 4321
    doc = json.loads(record.read_text(encoding="utf-8"))
    assert sorted(doc) == ["at", "launcher", "pid"] and doc["pid"] == 4321
    assert doc["launcher"] == os.path.realpath(str(launcher)) and os.path.isabs(doc["launcher"])
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", doc["at"])

    # 不给 launcher：只有进程号和时刻（旧记录的样子），照样读得回
    assert fs.write_launch_record(4322, path=record) is True
    assert sorted(json.loads(record.read_text(encoding="utf-8"))) == ["at", "pid"]
    assert fs.read_launch_record(record) == 4322


@pytest.mark.skipif(os.name != "posix", reason="建符号链接：只在 macOS / Linux 上测")
def test_the_recorded_launcher_path_has_its_symlinks_resolved(tmp_path):
    real = tmp_path / "real-flash"
    real.mkdir()
    (real / "launcher.mjs").write_text("// fake\n", encoding="utf-8")
    os.symlink(str(real), str(tmp_path / "flash"))
    record = tmp_path / "r.json"
    assert fs.write_launch_record(4321, tmp_path / "flash" / "launcher.mjs", record) is True
    assert json.loads(record.read_text(encoding="utf-8"))["launcher"] == os.path.realpath(str(real / "launcher.mjs"))


def test_a_record_that_cannot_be_written_is_false_not_an_error(tmp_path):
    assert fs.write_launch_record(4321, None, tmp_path / "no-such-folder" / "r.json") is False
    assert fs.write_launch_record("not a pid", None, tmp_path / "r.json") is False
    assert fs.write_launch_record(None, None, tmp_path / "r.json") is False
    assert not (tmp_path / "r.json").exists()


@pytest.mark.parametrize("content", [
    "x", "", "[]", "null", '{"pid": true}', '{"pid": -5}', '{"pid": "7"}', '{"pid": 1}', '{"pid": 0}',
    '{"pid": 4321.5}', '{"at": "2026-11-10T00:00:00Z"}', b"\xff\xfe\x00",
])
def test_an_unreadable_record_is_no_record(tmp_path, content):
    record = tmp_path / "r.json"
    if isinstance(content, bytes):
        record.write_bytes(content)
    else:
        record.write_text(content, encoding="utf-8")
    assert fs.read_launch_record(record) is None
    assert fs.recorded_launcher(record, command=never) is None       # 没有能用的记录：不去查命令行
    assert fs.read_launch_record(tmp_path / "missing.json") is None
    assert fs.read_launch_record(tmp_path) is None                     # 是个文件夹


def asked(text):
    """查命令行的替身：记下问的是哪个进程号，交回 text。"""
    pids = []

    def command(pid):
        pids.append(pid)
        return text

    command.pids = pids
    return command


def test_a_recorded_pid_counts_only_while_its_command_line_has_the_recorded_launcher_path(tmp_path):
    record = tmp_path / "r.json"
    assert fs.write_launch_record(4321, tmp_path / "flash" / "launcher.mjs", record) is True
    launcher = json.loads(record.read_text(encoding="utf-8"))["launcher"]

    command = asked("/x/node {}\n".format(launcher))
    assert fs.recorded_launcher(record, command) == 4321
    assert command.pids == [4321]
    # 进程号换成了别的程序、进程没了、查不了、是别处的另一个 launcher.mjs：都不是它
    elsewhere = str(tmp_path / "elsewhere" / "launcher.mjs")
    for text in ("/x/node {}\n".format(elsewhere), "/x/node /y/flash/launcher.mjs\n", "(node)\n", "", None,
                 "/usr/bin/python3 other.py\n", b"/x/node launcher.mjs"):
        assert fs.recorded_launcher(record, asked(text)) is None, repr(text)


def test_an_old_record_without_the_path_falls_back_to_the_file_name(tmp_path):
    record = tmp_path / "r.json"
    record.write_text('{"pid": 4321, "at": "2026-11-10T00:00:00Z"}\n', encoding="utf-8")
    assert fs.recorded_launcher(record, asked("/x/node /y/flash/launcher.mjs\n")) == 4321
    for text in ("(node)\n", "", None, "/usr/bin/python3 other.py\n"):
        assert fs.recorded_launcher(record, asked(text)) is None, repr(text)
    # 记下的那一项不是一条以 launcher.mjs 结尾的完整路径（文件被改过）：当作没有这一项，同样按文件名判
    for bad in ("", "/", 5, None, "flash/launcher.mjs", str(tmp_path / "flash" / "other.mjs")):
        record.write_text(json.dumps({"pid": 4321, "launcher": bad}), encoding="utf-8")
        assert fs.recorded_launcher(record, asked("/x/node /y/flash/launcher.mjs\n")) == 4321, repr(bad)
        assert fs.recorded_launcher(record, asked("/usr/bin/python3 other.py\n")) is None, repr(bad)


def test_without_a_record_the_command_line_is_never_asked(tmp_path):
    assert fs.recorded_launcher(tmp_path / "missing.json", command=never) is None
    assert fs.recorded_launcher(command=never) is None        # 不传位置：conftest 换过的那个不存在的路径


def test_the_wait_for_an_answer_outlasts_the_helpers_own_startup_wait():
    """LAUNCH_WAIT_SEC 要大于后台自己最长约 25 秒的启动等待。"""
    assert fs.LAUNCH_WAIT_SEC == 40 and fs.LAUNCH_WAIT_SEC > 25
    assert fs.LAUNCH_POLL_SEC == 1


# ---- 真的起一个假后台（sys.executable 跑 tmp_path 里的假 launcher.mjs） -----------------------------

# 假后台：把自己看到的（会话、进程号、三个标准流是不是 /dev/null、环境里 FSA_ 开头的变量、工作目录）写到 argv[1]
# 指的文件（先写临时文件再改名，读的一方不会读到一半），然后睡着等测试来收
FAKE_LAUNCHER = '''\
import json
import os
import sys
import time

null = os.stat(os.devnull).st_rdev
seen = {"sid": os.getsid(0), "pid": os.getpid(),
        "null": [os.fstat(fd).st_rdev == null for fd in (0, 1, 2)],
        "fsa": sorted(key for key in os.environ if key.startswith("FSA_")),
        "cwd": os.getcwd()}
with open(sys.argv[1] + ".tmp", "w", encoding="utf-8") as out:
    json.dump(seen, out)
os.replace(sys.argv[1] + ".tmp", sys.argv[1])
time.sleep(30)
'''


@contextlib.contextmanager
def fake_backend_running(tmp_path):
    """在 tmp_path/flash/launcher.mjs 放假后台，用 fs.spawn_launcher 真的起它 → (进程对象, launcher 的路径, 它写下的 dict)。
    出 with 时只按这个自己起的进程对象收尾。"""
    folder = Path(os.path.realpath(str(tmp_path))) / "flash"
    folder.mkdir()
    path = folder / "launcher.mjs"
    path.write_text(FAKE_LAUNCHER, encoding="utf-8")
    out = tmp_path / "seen.json"
    env = fs.launch_env(dict(os.environ, FSA_X="1", FSA_ANYTHING="1"))
    with N.allowing_launcher(path):
        proc = fs.spawn_launcher([sys.executable, str(path), str(out)], env, popen=subprocess.Popen)
    try:
        seen, deadline = None, time.monotonic() + SPAWN_WAIT_SEC
        while seen is None and time.monotonic() < deadline:
            try:
                seen = json.loads(out.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                time.sleep(0.05)
        assert seen is not None, "假后台 {} 秒内没写出它看到的东西（返回码 {}）".format(SPAWN_WAIT_SEC, proc.poll())
        yield proc, path, seen
    finally:
        proc.terminate()
        proc.wait(10)


@pytest.mark.skipif(os.name != "posix", reason="新会话（setsid）只在 macOS / Linux 上有")
def test_a_spawned_child_is_in_its_own_session_with_null_stdio(tmp_path):
    with fake_backend_running(tmp_path) as (proc, _path, seen):
        assert seen["sid"] == seen["pid"] == proc.pid          # 它是自己那个新会话的头
        assert seen["sid"] != os.getsid(0)                     # 不在本进程的会话里
        assert seen["null"] == [True, True, True]              # 标准输入、输出、错误都是 /dev/null
        assert seen["fsa"] == []                               # FSA_ 开头的变量一个都没带过去
        assert os.path.realpath(seen["cwd"]) == os.path.realpath(os.getcwd())    # 沿用本进程的工作目录
        assert proc.poll() is None                             # 还在：本程序没有动它


@pytest.mark.skipif(os.name != "posix" or not os.path.exists(fs.LAUNCH_PS[0]),
                    reason="要用系统的 ps 读命令行")
def test_a_live_recorded_launcher_is_recognised_by_its_real_command_line(tmp_path, monkeypatch):
    """真的 ps（只读自己起的那个假后台的命令行）：命令行里就是记下的那条完整路径。环境里有个很窄的 COLUMNS 也不截断
    （LAUNCH_PS 里的 -ww）。"""
    monkeypatch.setenv("COLUMNS", "40")
    monkeypatch.setattr(fs, "LAUNCH_PS_TIMEOUT_SEC", 20)       # 忙的机器上起一个 ps 也可能要几秒：和 SPAWN_WAIT_SEC 同量级
    record = tmp_path / "r.json"
    with fake_backend_running(tmp_path) as (proc, path, _seen):
        assert fs.write_launch_record(proc.pid, path, record) is True
        text = fs.launcher_command(proc.pid)
        assert isinstance(text, str) and str(path) in text
        assert fs.recorded_launcher(record) == proc.pid
        # 同一个进程号，记录里是别处的 launcher.mjs：不是它
        assert fs.write_launch_record(proc.pid, tmp_path / "elsewhere" / "launcher.mjs", record) is True
        assert fs.recorded_launcher(record) is None
        assert fs.write_launch_record(proc.pid, path, record) is True
    assert proc.poll() is not None
    assert fs.recorded_launcher(record) is None                # 进程没了：不是它
