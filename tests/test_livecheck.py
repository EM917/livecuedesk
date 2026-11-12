"""直播闸 tools/livecheck.py：先查拉流、再问闪购助手、最后查同传程序，哪个先中就停；只读。

不跑真的 pgrep（Windows 跑器上没有），也不连真的 9334：running、helper_probe 换成假的，问状态的那几条
对面是本机临时端口上的假服务器。最后一条让它照原样去问 9334，看测试总网（tests/socket_net.py）当场拦下。
"""
import json
import shlex
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from tests import socket_net as N
from tools import livecheck

SOURCE = Path(livecheck.__file__).read_text(encoding="utf-8")


@pytest.fixture(autouse=True)
def _no_system_proxy(monkeypatch):
    """系统、环境里设的代理不能把问状态的请求改道：urlopen 缓存的那个 opener 也换掉。"""
    monkeypatch.setattr(urllib.request, "getproxies", dict)
    monkeypatch.setattr(urllib.request, "_opener", None)


def fake_ps(*patterns):
    return lambda pattern: pattern in patterns


@pytest.mark.parametrize("procs,helper,line,code", [
    (("tiktokcdn",), "9334 上有应答", "live stream: 同传程序在拉直播流", 0),
    ((), "9334 上有应答", "live stream: 9334 上有应答", 0),
    ((), "9334 问不了（TimeoutError）", "live stream: 9334 问不了（TimeoutError）", 0),
    ((r"main\.py", "tiktok-live-translator"), None, "app main: 同传程序开着", 0),
    ((r"main\.py",), None, "idle", 1),
    ((), None, "idle", 1),
])
def test_the_first_match_decides(monkeypatch, procs, helper, line, code):
    asked = []
    monkeypatch.setattr(livecheck, "running", fake_ps(*procs))
    monkeypatch.setattr(livecheck, "helper_probe", lambda: asked.append(1) or helper)
    assert livecheck.verdict() == (line, code)
    assert asked == ([] if "tiktokcdn" in procs else [1])     # 在拉流就不再去问闪购助手


@pytest.mark.parametrize("procs,helper,skip", [
    (("tiktokcdn",), None, True), ((), "9334 上有应答", True), ((), "9334 问不了（OSError）", True),
    ((r"main\.py", "tiktok-live-translator"), None, True), ((), None, False),
])
def test_main_prints_what_the_gate_greps_for(monkeypatch, capsys, procs, helper, skip):
    """CLAUDE.md 里那条命令（grep -qx idle）：整行正好是 idle 才往下跑，别的一律 GATE-SKIP。"""
    monkeypatch.setattr(livecheck, "running", fake_ps(*procs))
    monkeypatch.setattr(livecheck, "helper_probe", lambda: helper)
    code = livecheck.main()
    out = capsys.readouterr().out
    assert out.count("\n") == 1
    assert (("live stream" in out) or ("app main" in out)) is skip
    assert (out == "idle\n") is (not skip)
    assert code == (0 if skip else 1)


GATE = "python3 -I tools/livecheck.py | grep -qx idle || { echo GATE-SKIP; exit 0; };"


@pytest.mark.skipif(sys.platform == "win32" or not (shutil.which("sh") and shutil.which("grep")),
                    reason="闸命令是 POSIX shell 写法；开发机、直播机是 macOS")
@pytest.mark.parametrize("prints,runs", [
    ("idle", True),
    ("live stream: x", False),
    ("app main: x", False),
    (None, False),          # 脚本不在：基点早于它的 worktree、不在仓库根目录
    ("", False),            # 起来了但什么都没打（崩在半路）
])
def test_the_gate_only_lets_tests_run_on_an_explicit_idle(tmp_path, prints, runs):
    """文件头和 CLAUDE.md 写的那条闸命令照原样跑，脚本换成只打一行的替身（不查进程、不连 9334）。闸自己坏了
    （脚本不在、什么都没打）要当成不能跑：换回「grep 到 live stream 才停」的写法，None 和 "" 两格就红。"""
    assert GATE in SOURCE
    script = tmp_path / "gate.py"
    if prints is not None:
        script.write_text("print({!r})\n".format(prints) if prints else "", encoding="utf-8")
    cmd = GATE.replace("python3", shlex.quote(sys.executable)).replace(
        "tools/livecheck.py", shlex.quote(str(script)))
    done = subprocess.run(["sh", "-c", cmd + " echo RAN"], capture_output=True, text=True, timeout=60)
    assert done.stdout.split() == (["RAN"] if runs else ["GATE-SKIP"]), done.stderr


@contextmanager
def status_server(body):
    """本机临时端口上的假 /status。"""
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200 if self.path == "/status" else 404)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        assert server.server_address[1] not in N.LIVE_PORTS
        yield "http://127.0.0.1:{}/status".format(server.server_address[1])
    finally:
        server.shutdown()
        server.server_close()
        thread.join(5)


@pytest.mark.parametrize("body", [
    json.dumps({"running": True}).encode(),
    json.dumps({"running": False}).encode(),
    b"[]",
    b"not json",
])
def test_anything_answering_on_the_port_counts_as_open(monkeypatch, body):
    with status_server(body) as url:
        monkeypatch.setattr(livecheck, "STATUS_URL", url)
        assert livecheck.helper_probe() == "9334 上有应答"


def test_an_error_status_still_counts_as_open(monkeypatch):
    with status_server(b"{}") as url:
        monkeypatch.setattr(livecheck, "STATUS_URL", url.replace("/status", "/other"))     # 假服务器回 404
        assert livecheck.helper_probe() == "9334 上有应答"


def test_the_question_does_not_go_through_a_proxy(monkeypatch):
    """系统、环境里设了代理也不能改道：代理指向没人听的口，走了代理这一问就会失败。"""
    monkeypatch.setattr(urllib.request, "getproxies",
                        lambda: {"http": "http://127.0.0.1:{}".format(N.SENTINEL_PORT)})
    with status_server(b"{}") as url:
        monkeypatch.setattr(livecheck, "STATUS_URL", url)
        assert livecheck.helper_probe() == "9334 上有应答"


@pytest.mark.skipif(sys.platform == "win32",
                    reason="Windows 上连本机没人听的端口要重试约 2 秒才被拒，和这里 2 秒的超时撞在一起；"
                           "被拒算没人应答这条分支由下面注入 opener 的那组和最后一条（总网当场拒绝）在各平台覆盖")
def test_nobody_listening_means_nothing_answered(monkeypatch):
    monkeypatch.setattr(livecheck, "STATUS_URL", "http://127.0.0.1:{}/status".format(N.SENTINEL_PORT))
    assert livecheck.helper_probe() is None


def raising_opener(error):
    class Raises:
        def open(self, *a, **kw):
            raise error
    return lambda *a: Raises()


def test_a_refused_connection_wrapped_in_urlerror_means_nothing_answered(monkeypatch):
    """各平台都跑：urllib 把连接被拒包成 URLError，原因是 ConnectionRefusedError 才算没人在听。"""
    monkeypatch.setattr(urllib.request, "build_opener", raising_opener(urllib.error.URLError(ConnectionRefusedError())))
    assert livecheck.helper_probe() is None


@pytest.mark.parametrize("reason,name", [
    (TimeoutError(), "TimeoutError"),
    (ConnectionResetError(), "ConnectionResetError"),
    ("文字原因", "str"),
])
def test_a_urlerror_for_any_other_reason_is_not_idle(reason, name, monkeypatch):
    """URLError 包着的不是连接被拒（连接超时、被重置等）：说明问不了，不放行，那一行带原因的类型名。"""
    monkeypatch.setattr(urllib.request, "build_opener", raising_opener(urllib.error.URLError(reason)))
    assert livecheck.helper_probe() == "9334 问不了（{}）".format(name)
    monkeypatch.setattr(livecheck, "running", fake_ps())
    assert livecheck.verdict() == ("live stream: 9334 问不了（{}）".format(name), 0)


def test_a_question_that_cannot_be_asked_is_not_idle(monkeypatch):
    """连接被拒以外的异常（超时、连上了不回话等）：说明问不了，不放行，那一行带异常类型名。"""
    class Hung:
        def open(self, *a, **kw):
            raise TimeoutError("timed out")
    monkeypatch.setattr(urllib.request, "build_opener", lambda *a: Hung())
    assert livecheck.helper_probe() == "9334 问不了（TimeoutError）"
    monkeypatch.setattr(livecheck, "running", fake_ps())
    assert livecheck.verdict() == ("live stream: 9334 问不了（TimeoutError）", 0)


def test_it_only_reads():
    """只 GET 9334 的 /status：不发控制请求、不读密钥（CLAUDE.md 第九条写的唯一例外就是这一次 GET）。"""
    assert livecheck.STATUS_URL == "http://127.0.0.1:9334/status"
    for word in ("POST", "data=", "/stop", "/start", "/resume", "control-token", "Authorization"):
        assert word not in SOURCE, word


def test_asking_the_real_helper_from_a_test_is_caught(socket_net_hits):
    """反向测试：测试里照原样跑 helper_probe()，去的是真的 127.0.0.1:9334，测试总网要当场拦下，它照「没人应答」处理。网要是没装上，先停：不能让这一条自己变成真的去问。"""
    assert N.installed() and N.MODE == "strict"
    assert livecheck.helper_probe() is None
    assert [h[1:] for h in socket_net_hits] == [("connect", "127.0.0.1:9334", "live")]
