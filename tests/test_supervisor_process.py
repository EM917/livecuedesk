"""看护（app/supervisor.py）起真的小子进程：用 python -c 造假子程序，不跑真的 main.py。

看护跑在自己的子进程里（它要装信号处理函数），logs/ 的位置在那里换成临时目录——不能让测试往仓库的 logs/ 写。"""
import os
import signal
import subprocess
import sys
import textwrap
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="看护只管 macOS 的终端入口")

_DRIVER = """
import sys
from pathlib import Path
sys.path.insert(0, {root!r})
from app import supervisor as s
logs = Path({logs!r})
s.logs_dir = lambda: logs
s.BACKOFF_SEC = (0, 0, 0)
s.POLL_SEC = 0.05
s.QUIT_WAIT_SEC = 1
s.QUIT_TERM_WAIT_SEC = 3
s.show_dialog = lambda text, *a, **k: (logs / "dialog.txt").write_text(text, encoding="utf-8")
sys.exit(s.main(["--", sys.executable, {child!r}] + {args!r}))
"""


def _start(tmp_path, child_source, args=(), env=None):
    child = tmp_path / "child.py"
    child.write_text(textwrap.dedent(child_source), encoding="utf-8")
    logs = tmp_path / "logs"
    driver = _DRIVER.format(root=str(ROOT), logs=str(logs), child=str(child), args=list(args))
    full_env = dict(os.environ, TLT_SUPERVISE="1", **(env or {}))
    return subprocess.Popen([sys.executable, "-c", driver], cwd=str(tmp_path), env=full_env,
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)


def _run(tmp_path, child_source, args=(), env=None):
    proc = _start(tmp_path, child_source, args, env)
    out, _ = proc.communicate(timeout=60)
    starts = (tmp_path / "starts.txt").read_text(encoding="utf-8").splitlines() \
        if (tmp_path / "starts.txt").exists() else []
    return proc.returncode, starts, out.decode("utf-8", "replace")


_RECORD = """
import os, sys
from pathlib import Path
with open({starts!r}, "a") as fh:
    fh.write("%s|%s|%s\\n" % (os.environ.get("TLT_RESTART_NO", "-"), os.environ.get("TLT_PREV_EXIT", "-"),
                            " ".join(sys.argv[1:])))
"""


def _child(tmp_path, body):
    return _RECORD.format(starts=str(tmp_path / "starts.txt")) + textwrap.dedent(body)


def test_exit_70_once_then_ok_restarts_exactly_once(tmp_path):
    body = """
    n = len(open({starts!r}).read().splitlines())
    os._exit(70 if n == 1 else 0)
    """.format(starts=str(tmp_path / "starts.txt"))
    code, starts, out = _run(tmp_path, _child(tmp_path, body))
    assert code == 0, out
    assert [s.split("|")[:2] for s in starts] == [["-", "-"], ["1", "70"]]


def test_a_segv_crash_is_restarted_and_prev_exit_is_the_negative_signal(tmp_path):
    body = """
    import signal
    if len(open({starts!r}).read().splitlines()) == 1:
        os.kill(os.getpid(), signal.SIGSEGV)
    """.format(starts=str(tmp_path / "starts.txt"))
    code, starts, out = _run(tmp_path, _child(tmp_path, body))
    assert code == 0, out
    assert [s.split("|")[:2] for s in starts] == [["-", "-"], ["1", "-11"]]


@pytest.mark.parametrize("exit_code", [0, 1])
def test_a_plain_exit_is_not_restarted_and_the_code_is_copied(tmp_path, exit_code):
    code, starts, out = _run(tmp_path, _child(tmp_path, "os._exit({})\n".format(exit_code)))
    assert code == exit_code and len(starts) == 1


def test_a_child_killed_by_signal_9_is_not_restarted(tmp_path):
    body = "import signal\nos.kill(os.getpid(), 9)\n"
    code, starts, out = _run(tmp_path, _child(tmp_path, body))
    assert len(starts) == 1 and code == 137


def test_a_crash_after_writing_the_quit_intent_is_not_restarted(tmp_path):
    body = """
    import json, signal
    logs = Path({logs!r}); logs.mkdir(parents=True, exist_ok=True)
    (logs / "quit-intent.json").write_text(json.dumps({{"pid": os.getpid(), "at": 1}}))
    os.kill(os.getpid(), signal.SIGABRT)
    """.format(logs=str(tmp_path / "logs"))
    code, starts, out = _run(tmp_path, _child(tmp_path, body))
    assert len(starts) == 1


def test_four_quick_crashes_stop_and_show_the_dialog(tmp_path):
    code, starts, out = _run(tmp_path, _child(tmp_path, "os._exit(70)\n"))
    assert len(starts) == 2                       # 开机即崩第 2 次立刻停
    assert (tmp_path / "logs" / "dialog.txt").exists()
    assert code == 70


def test_sighup_to_the_supervisor_means_no_restart_and_the_child_is_asked_to_stop(tmp_path):
    body = """
    import time
    Path({ready!r}).write_text("x")
    time.sleep(60)
    """.format(ready=str(tmp_path / "ready"))
    proc = _start(tmp_path, _child(tmp_path, body))
    try:
        deadline = time.monotonic() + 20
        while not (tmp_path / "ready").exists() and time.monotonic() < deadline:
            time.sleep(0.05)
        assert (tmp_path / "ready").exists()
        proc.send_signal(signal.SIGHUP)
        out, _ = proc.communicate(timeout=30)
    finally:
        if proc.poll() is None:
            proc.terminate()
    starts = (tmp_path / "starts.txt").read_text(encoding="utf-8").splitlines()
    assert len(starts) == 1                       # 没有被重启
    assert proc.returncode == 143                 # 等了 QUIT_WAIT_SEC 后补发的 SIGTERM 让子进程退出


def test_browser_mode_restart_adds_no_open(tmp_path):
    body = """
    n = len(open({starts!r}).read().splitlines())
    os._exit(70 if n == 1 else 0)
    """.format(starts=str(tmp_path / "starts.txt"))
    code, starts, out = _run(tmp_path, _child(tmp_path, body), args=["--browser"])
    assert [s.split("|")[2] for s in starts] == ["--browser", "--browser --no-open"]
