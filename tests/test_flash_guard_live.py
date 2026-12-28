"""闪购助手的「直播」「隐私」两组保护：演示模式不碰闪购、构造时不找后台、轮询不因出错停下、用单调时钟、不跑 mdfind、
不结束也不自动重启闪购后台、顶部提示只走现成的提示通道、回顾记账不往页面发商品名、终端和翻译入口里没有商品标题和记录正文。每条都是行为：调真函数、喂假状态、给探子或假 Popen；只有标了「字样检查」的几条读源码语法树
（挡不住存心绕的写法，只拦顺手写进去的）。

绝不碰本机真的闪购助手、真的 9334、真的后台：状态、Popen、拉起都是假的。tests/conftest.py 把程序位置、状态地址、flash/ 的位置、
找 Node 的函数全换成「找不到」，这里需要「别人可能碰到它」的地方（构造时、演示模式里）显式换成会记账的探子，免得替身把违反挡在
外面、测试自己看不出来。
"""
import ast
import asyncio
import copy
import inspect
import re
import socket
import subprocess
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

import pytest

from app import flash_sale as fs
from app import translator as translator_mod
from app import window_attention
from app.alert_notify import AlertNotifier
from app.audit import AuditLog
from app.pipeline_flash import FlashSaleMixin
from app.pipeline_flash_remind import (DIALOG_INCIDENT, FAILING_INCIDENT, GONE_INCIDENT, REMIND_INCIDENTS,
                                       STOPPED_INCIDENT)
from tests.helpers import run
from tests.test_flash_launch_pipeline import OK, UNREACH, FakeProc, flash_folder, launching
from tests.test_pipeline_flash import (FakePost, FakeToken, RecordingServer, Script, apoll, bare_pipeline,
                                       click, control_pipeline, full_pipeline, iso, press, run_watch,
                                       sample)
from tests.test_pipeline_flash_recap import make as make_recap_pipeline
from tests.test_pipeline_flash_recap import prod, rows, state
from tests.test_pipeline_flash_remind import START_WALL, Rig, doc

FLASH_REMIND_ON = True        # tests/conftest.py 默认关掉顶部提示；有这个标记的文件不关（同 tests/test_pipeline_flash_remind.py）
ROOT = Path(__file__).resolve().parent.parent
TITLE_MARK = "Zq-Title-Marker-91"      # 商品标题的替身：出现在任何终端输出、翻译入口里都算泄露
BODY_MARK = "Zq-Log-Marker-92"         # 记录正文（alerts[].text）的替身
PAGE = {"type": "flash_control", "action": "stop"}


@pytest.fixture(autouse=True)
def _remind_on_and_gate_open(monkeypatch):
    monkeypatch.delenv("TLT_FLASH_REMIND", raising=False)
    monkeypatch.setattr(fs, "START_ENABLED", True)


def _source(rel):
    """读 app/ 或 main.py 里的源码。字样检查都从这里取（方便在内存里换成违反的版本）。"""
    return (ROOT / rel).read_text(encoding="utf-8")


def _app_files():
    return sorted((ROOT / "app").glob("*.py")) + [ROOT / "main.py"]


def _docstring_ids(tree):
    ids = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) and node.body:
            first = node.body[0]
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant) and isinstance(first.value.value, str):
                ids.add(id(first.value))
    return ids


def _words_in_code(src):
    """→ [(外层函数的限定名, 词)]：语法树里的名字、属性名、参数名、函数名，以及不是文档串的字符串常量（注释不在语法树里）。
    字符串常量也算进去，免得 get("audit")、"pkill" 这类写法溜过去。"""
    tree = ast.parse(src)
    skip = _docstring_ids(tree)
    out = []

    def visit(node, stack):
        word = None
        if isinstance(node, ast.Attribute):
            word = node.attr
        elif isinstance(node, ast.Name):
            word = node.id
        elif isinstance(node, ast.arg):
            word = node.arg
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            word = node.name
        elif isinstance(node, ast.alias):
            word = node.name
        elif isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in skip:
            word = node.value
        if word:
            out.append((".".join(stack) or "<module>", word))
        nxt = stack + [node.name] if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) else stack
        for child in ast.iter_child_nodes(node):
            visit(child, nxt)

    visit(tree, [])
    return out


class LaunchProbe:
    """记账：谁调了拉起、open -a、读密钥、发请求、找 Node、起进程。探子装在类上、模块上，不管从哪条路走进去都记。"""

    def __init__(self, monkeypatch):
        self.calls = []
        for name in ("_open_flash_helper", "_flash_open_run", "_flash_launch_run", "_flash_launch_try"):
            self._wrap_method(monkeypatch, name)
        for name in ("spawn_launcher", "find_node", "write_launch_record", "read_control_token", "post_control"):
            monkeypatch.setattr(fs, name, self._fn(name))

    def _wrap_method(self, monkeypatch, name):
        orig = getattr(FlashSaleMixin, name)
        calls = self.calls
        if inspect.iscoroutinefunction(orig):
            async def wrapped(this, *a, **k):
                calls.append(name)
                return await orig(this, *a, **k)
        else:
            def wrapped(this, *a, **k):
                calls.append(name)
                return orig(this, *a, **k)
        monkeypatch.setattr(FlashSaleMixin, name, wrapped)

    def _fn(self, name):
        def probe(*a, **k):
            self.calls.append("fs." + name)
            raise AssertionError("不该走到 " + name)
        return probe


# =====================================================================================================
# 演示模式整条路不接闪购、不起轮询
# =====================================================================================================

def test_demo_mode_never_attaches_polls_or_launches_the_flash_helper(monkeypatch, tmp_path):
    """--demo 是拿来截图、录屏的，9334 上是真实店铺的真实商品，不能进截图。整条演示路（start_demo → run_demo，一直走到
    第一条字幕广播出去、也就是 run_demo 开头的等待之后；演示期间页面发来的 flash_control / open_flash_helper / flash_find）不接闪购：不查、不发、不拉起、不起轮询。
    探子装在所有入口上（attach、轮询、拉起、读密钥、发请求），任何一个被碰到都红。"""
    probe = LaunchProbe(monkeypatch)
    for name in ("attach_flash_sale", "_start_flash_watch", "_flash_watch", "_flash_tick"):
        orig = getattr(FlashSaleMixin, name)
        if inspect.iscoroutinefunction(orig):
            async def wrapped(this, *a, _n=name, **k):
                probe.calls.append(_n)
        else:
            def wrapped(this, *a, _n=name, **k):
                probe.calls.append(_n)
        monkeypatch.setattr(FlashSaleMixin, name, wrapped)
    for name in ("_flash_find", "_flash_control"):        # 记一笔再调真函数：演示时它们自己的「没装就什么都不做」要真的跑到
        probe._wrap_method(monkeypatch, name)
    fetched = []
    monkeypatch.setattr(fs, "fetch_status", lambda *a, **k: fetched.append(1))
    p = full_pipeline(monkeypatch, tmp_path)
    real_sleep = asyncio.sleep

    async def quick_sleep(delay, *a, **k):          # run_demo 开头那个 1 秒的等待换成立刻返回，其余的等待照旧
        return await real_sleep(0 if delay == 1.0 else delay, *a, **k)

    monkeypatch.setattr(asyncio, "sleep", quick_sleep)

    async def go():
        await p.start_demo()
        assert p._stream_task is not None              # 防空转：演示真的起了
        for _ in range(500):                           # 防空转：等到第一条字幕真的广播出去，也就是 run_demo 开头的等待之后的代码走过了
            if p.server.of_type("caption"):
                break
            await real_sleep(0)
        assert p.server.of_type("caption") and p.server.of_type("status")
        for msg in (PAGE, {"type": "flash_control", "action": "start", "step": "arm", "id": "0123456789abcdef"},
                    {"type": "open_flash_helper"}, {"type": "flash_find"}):
            assert p.handle_control(msg) is None
        await real_sleep(0)
        task = p._stream_task
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)

    run(go())
    # 演示模式下 handle_control 照样把指令交给真的 _flash_control / _flash_find（它们自己看 _flash_on）：两条 flash_control、一条 flash_find
    assert probe.calls.count("_flash_control") == 2 and probe.calls.count("_flash_find") == 1       # 防空转：消息真的进了真函数
    assert "fs.post_control" not in probe.calls and "fs.read_control_token" not in probe.calls      # 假 post、读密钥一次都没被调
    assert [c for c in probe.calls if c not in ("_flash_control", "_flash_find", "_open_flash_helper")] == []
    assert not p._flash_on and p._flash_task is None and not p._bg_tasks
    assert "flash_sale" not in p.server.config and p.server.of_type("flash_sale") == [] and fetched == []
    assert p.server.of_type("flash_control_result") == []


def test_only_main_calls_attach_and_never_in_demo_and_the_demo_code_names_no_flash():
    """字样检查，挡不住存心绕的：整个 app/ 和 main.py 里调 attach_flash_sale / _start_flash_watch 的只有 main.py 那一处（在
    `if not args.demo` 里面），其余只在 app/pipeline_flash.py 里；Pipeline 的 start_demo、run_demo 等演示函数里没有带 flash 的名字。"""
    callers = {}
    for path in _app_files():
        for qual, word in _words_in_code(path.read_text(encoding="utf-8")):
            if word in ("attach_flash_sale", "_start_flash_watch", "_flash_watch"):
                callers.setdefault(path.name, set()).add((qual, word))
    assert set(callers) == {"main.py", "pipeline_flash.py"}, callers
    assert callers["main.py"] == {("main_async", "attach_flash_sale")}, callers["main.py"]
    main_tree = ast.parse(_source("main.py"))
    guarded = [n for n in ast.walk(main_tree) if isinstance(n, ast.If) and any(
        isinstance(c, ast.Attribute) and c.attr == "attach_flash_sale" for stmt in n.body for c in ast.walk(stmt))]
    assert guarded and all(ast.unparse(n.test) == "not args.demo" for n in guarded)
    demo_fns = []
    for path in _app_files():
        demo_fns += [n for n in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
                     if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
                     and n.name in ("start_demo", "run_demo", "_run_demo_captions", "_demo_comment_stream")]
    assert {n.name for n in demo_fns} >= {"start_demo", "run_demo", "_run_demo_captions"}      # 防空转
    for fn in demo_fns:
        words = [w for _q, w in _words_in_code(ast.unparse(fn))]
        assert not [w for w in words if "flash" in w.lower()], fn.name


# =====================================================================================================
# 构造 Pipeline 时不找后台、不读状态地址
# =====================================================================================================

def test_constructing_a_pipeline_does_not_look_for_the_launcher_or_read_the_status_address(monkeypatch, tmp_path):
    """tests/conftest.py 把 find_launcher 用的 flash/ 位置、状态地址都换成了「找不到、连不上」：构造时偷偷找一下、偷偷读一次，
    在那张网下照样不写键、不起任务，看不出来。这里把它们换成探子：flash/ 放一个真的 launcher.mjs（找得到）、状态地址指向
    本机一个真在听的端口（连得上），构造完再让事件循环转一会儿，探子一个都不许响、监听端口一次连接都不许收到。"""
    launcher = flash_folder(tmp_path, monkeypatch)
    seen = []
    real_find_launcher = fs.find_launcher

    def find_launcher_probe(*a, **k):
        seen.append("find_launcher")
        return real_find_launcher(*a, **k)

    monkeypatch.setattr(fs, "find_launcher", find_launcher_probe)
    monkeypatch.setattr(fs, "find_app", lambda *a, **k: seen.append("find_app"))
    monkeypatch.setattr(fs, "app_candidates", lambda home=None: seen.append("app_candidates") or ())
    monkeypatch.setattr(fs, "fetch_status", lambda *a, **k: seen.append("fetch_status"))
    for name in ("find_node", "spawn_launcher", "read_control_token", "post_control", "recorded_launcher",
                 "write_launch_record"):
        monkeypatch.setattr(fs, name, lambda *a, _n=name, **k: seen.append(_n))
    listener = socket.socket()
    try:
        listener.bind(("127.0.0.1", 0))
        listener.listen(5)
        listener.setblocking(False)
        monkeypatch.setattr(fs, "STATUS_URL", "http://127.0.0.1:%d/status" % listener.getsockname()[1])
        assert real_find_launcher(platform="darwin") == launcher        # 防空转：这个探子装的位置真的找得到它
        p = full_pipeline(monkeypatch, tmp_path)
        asyncio.run(asyncio.sleep(0.05))
        with pytest.raises(BlockingIOError):
            listener.accept()
    finally:
        listener.close()
    assert seen == []
    assert "flash_sale" not in p.server.config and p._flash_launcher is None and p._flash_app is None
    assert p._flash_task is None and not p._flash_on and not p._bg_tasks


# =====================================================================================================
# _flash_fetch 之后的环节出异常，轮询也不停
# =====================================================================================================

def test_an_error_after_the_fetch_never_stops_the_poll(monkeypatch):
    """老用例 tests/test_pipeline_flash.py 的 test_an_exception_in_one_poll_does_not_stop_the_loop 只让 _flash_fetch 抛异常。这里让抓取之后的三个环节（StatusTracker.update、_flash_check_control、
    _flash_log_transition）各抛一次，第四跳一切照常：轮询一共跑了四跳、每跳之后都睡了、第四跳的状态照常发布。"""
    p = bare_pipeline()
    script = Script(p, [sample("running")] * 4)
    boom = {1: (p._flash_tracker, "update"), 2: (p, "_flash_check_control"), 3: (p, "_flash_log_transition")}
    ticks = {"n": 0}
    fired = []
    orig_fetch = p._flash_fetch

    async def counting_fetch(url):
        ticks["n"] += 1
        return await orig_fetch(url)

    p._flash_fetch = counting_fetch
    for n, (owner, name) in boom.items():
        real = getattr(owner, name)

        def make(real=real, n=n):
            def wrapped(*a, **k):
                if ticks["n"] == n:
                    fired.append(n)
                    raise RuntimeError("故意在抓取之后抛 {}".format(n))
                return real(*a, **k)
            return wrapped
        setattr(owner, name, make())
    run_watch(p)
    assert ticks["n"] == 4 and len(script.sleeps) == 4              # 防空转：四跳都跑了、每跳后都睡了
    assert fired == [1, 2, 3]                                       # 防空转：三个环节各真的抛过一次
    assert p.server.config["flash_sale"]["conn"] == "ok" and p.server.of_type("flash_sale")
    assert len(p._flash_logged) == 1 and "tick:RuntimeError" in p._flash_logged        # 同一种异常终端只打一行


# =====================================================================================================
# 轮询用的是单调时钟；找后台、找 .app 时不跑 mdfind
# =====================================================================================================

def test_the_poll_clock_is_the_monotonic_clock():
    """陈旧、卡住、等生效都按单调时钟计（合盖睡眠时它不走）。换成墙钟的话合盖醒来第一跳就会误变色。
    看读数：默认钟的读数夹在前后两次 time.monotonic() 之间（墙钟是 epoch 秒，差出十几亿，夹不进去）；
    写成 lambda: time.monotonic() 这类等价写法照样过。"""
    import time
    p = bare_pipeline()
    before = time.monotonic()
    reading = p._flash_mono()
    after = time.monotonic()
    assert before <= reading <= after, (before, reading, after)
    assert abs(reading - time.time()) > 1000                  # 防空转：墙钟读数离这个读数很远，这条比较分得出两种钟


def test_the_tick_hands_the_status_tracker_the_poll_clock_reading():
    """跑一跳真的 _flash_tick：交给 StatusTracker.update 的时刻必须就是 p._flash_mono() 的读数，不是墙钟、不是别的钟。
    钟换成返回固定数的假钟，update 换成会记账的，收到的第三个参数得是那个数。"""
    p = bare_pipeline()
    p._stream_active = lambda: True
    p._flash_mono = lambda: 12345.5
    got = []
    real_update = p._flash_tracker.update

    def update(kind, value, mono):
        got.append(mono)
        return real_update(kind, value, mono)

    p._flash_tracker.update = update

    async def fetch(url):
        return "unreachable", None

    p._flash_fetch = fetch
    asyncio.run(p._flash_tick())
    assert got, "这一跳没有调 StatusTracker.update"             # 防空转
    assert got == [12345.5], got


def test_finding_the_app_never_runs_a_search_command(monkeypatch, tmp_path):
    """按完整路径判断、按完整路径 open -a，不跑 mdfind。找不到时（最容易想到退回 Spotlight 的那一刻）把 flash_sale 里能起
    进程的口子全换成探子：find_app、_flash_locate、attach_flash_sale 都走一遍，探子一次都不许响。"""
    spied = []

    class SpySubprocess:
        DEVNULL, PIPE = subprocess.DEVNULL, subprocess.PIPE

        def __getattr__(self, name):
            def spy(*a, **k):
                spied.append((name, a))
                raise AssertionError("找 .app 时不许起进程")
            return spy

    monkeypatch.setattr(fs, "subprocess", SpySubprocess())
    monkeypatch.setattr(asyncio, "create_subprocess_exec", lambda *a, **k: spied.append(("exec", a)))
    monkeypatch.setattr(asyncio, "create_subprocess_shell", lambda *a, **k: spied.append(("shell", a)))
    import os
    monkeypatch.setattr(os, "system", lambda *a: spied.append(("system", a)))
    nope = tmp_path / "nope" / "Flash Sale Helper.app"
    assert fs.find_app(platform="darwin", candidates=[nope], configured=None) is None
    assert fs.find_app(platform="darwin", candidates=[nope], configured=tmp_path / "also" / "Flash Sale Helper.app") is None
    assert fs.app_search_paths(candidates=[nope], configured=None)             # 防空转：真的列了位置
    p = bare_pipeline()
    p._flash_fetch = _unreachable_fetch
    asyncio.run(p.attach_flash_sale(platform="darwin", candidates=[nope]))
    assert p._flash_locate()[0] is None
    assert spied == []


async def _unreachable_fetch(url):
    return "unreachable", None


def test_no_code_in_the_app_names_mdfind():
    """字样检查，挡不住存心绕的：整个 app/ 和 main.py 的代码（不含文档串、注释）里没有 mdfind、kMDItem 这类字样。
    唯一的例外是 app/localmodel.py 的 _mac_app_exists：它找的是 Ollama 的 .app，和闪购助手无关。"""
    bad = []
    for path in _app_files():
        for qual, word in _words_in_code(_source(str(path.relative_to(ROOT)))):
            if re.search(r"mdfind|kMDItem", word, re.IGNORECASE):
                bad.append((path.name, qual))
    assert set(bad) == {("localmodel.py", "_mac_app_exists")}               # 防空转：扫描会响；闪购那几个文件里一处都没有


# =====================================================================================================
# 缺省的 spawn_launcher 那条分支（注入假 Popen）
# =====================================================================================================

def test_the_default_launch_branch_goes_through_spawn_launcher_with_a_detached_popen(monkeypatch, tmp_path):
    """pipeline_flash 里 `(self._flash_start_launcher or flash_sale.spawn_launcher)(argv, launch_env())` 的缺省分支：
    别的用例都把 _flash_start_launcher 换成了假的，这一行从没走过。这里不换，只在 flash_sale.spawn_launcher 上包一层，
    让真的 spawn_launcher 拿到假 Popen：Popen 被调一次，argv 是 [Node, launcher]，三个标准流接 DEVNULL、新会话、不开 shell、
    环境里没有 FSA_ 开头的变量；Pipeline 留着的就是那个假进程。直接 subprocess.Popen 的写法绕不过 flash_sale 里换掉的 subprocess。"""
    monkeypatch.setenv("FSA_X", "1")
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK])
    p._flash_start_launcher = None                                  # 走缺省分支
    forbidden = []
    monkeypatch.setattr(fs, "subprocess", SimpleNamespace(
        DEVNULL=subprocess.DEVNULL, Popen=lambda *a, **k: forbidden.append(1)))
    popen_calls = []
    proc = FakeProc()

    def fake_popen(argv, **kwargs):
        popen_calls.append((argv, kwargs))
        return proc

    real_spawn = fs.spawn_launcher
    via = []

    def shim(argv, env, popen=None):
        via.append((list(argv), popen))
        return real_spawn(argv, env, popen=fake_popen)

    monkeypatch.setattr(fs, "spawn_launcher", shim)
    click(p)
    assert len(via) == 1 and via[0][1] is None and forbidden == []         # 流程自己没传 popen，走的是缺省
    (argv, kwargs), = popen_calls
    assert argv == ["/fake/node", str(t.launcher)] and via[0][0] == argv
    assert kwargs["stdin"] == kwargs["stdout"] == kwargs["stderr"] == subprocess.DEVNULL
    assert kwargs["start_new_session"] is True and kwargs["close_fds"] is True and "shell" not in kwargs
    assert kwargs["env"] and not [k for k in kwargs["env"] if k.startswith("FSA_")]
    assert p._flash_proc is proc and proc.calls == [] and t.written == [(4242, t.launcher)]


# =====================================================================================================
# 不结束、不重启闪购后台：扫描扩到整个 app/ 和 main.py
# =====================================================================================================

_END_WORDS = re.compile(r"kill|terminat|send_signal|pkill|taskkill", re.IGNORECASE)

# 逐处白名单：(文件, 外层函数, 命中的词) → (出现次数, 为什么这里结束进程是正当的、而且结束的不是闪购后台)。比的是整张表：
# 同一个函数里多出一处、或者换了词，都和登记的对不上。新加的结束进程写法必须来这里登记并写理由。
_END_ALLOWED = {
    ("app/audio.py", "FFmpegAudioSource", "kill"): (2, "ffmpeg 子进程：停流时的宽限时间常量（TERM/KILL/CLOSE_GRACE）"),
    ("app/audio.py", "FFmpegAudioSource._await_term", "terminat"): (2, "结束的是自己起的 ffmpeg 子进程"),
    ("app/audio.py", "FFmpegAudioSource._close_out", "kill"): (5, "结束的是自己起的 ffmpeg 子进程"),
    ("app/audio.py", "FFmpegAudioSource._close_out", "terminat"): (2, "结束的是自己起的 ffmpeg 子进程"),
    ("app/audio.py", "FFmpegAudioSource._tail_window", "kill"): (2, "ffmpeg 收尾的时间预算，只读常量"),
    ("app/bootlock.py", "pid_alive", "kill"): (1, "kill(pid, 0) 只探活，不发信号"),
    ("app/bootstrap.py", "close_handed_dialog", "kill"): (3, "关掉上一份留下的启动对话框进程，不是闪购后台"),
    ("app/comment_source.py", "CommentSource", "kill"): (1, "弹幕子进程的等待常量和方法名"),
    ("app/comment_source.py", "CommentSource", "terminat"): (1, "弹幕子进程的等待常量和方法名"),
    ("app/comment_source.py", "CommentSource._run_once", "terminat"): (2, "结束的是自己起的弹幕子进程"),
    ("app/comment_source.py", "CommentSource._silence_watchdog", "terminat"): (1, "结束的是自己起的弹幕子进程"),
    ("app/comment_source.py", "CommentSource._terminate", "kill"): (3, "结束的是自己起的弹幕子进程"),
    ("app/comment_source.py", "CommentSource._terminate", "terminat"): (1, "结束的是自己起的弹幕子进程"),
    ("app/crash_exit.py", "_pid_alive", "kill"): (1, "kill(pid, 0) 只探活，不发信号"),
    ("app/pipeline_stream.py", "StreamWatchMixin._stop_limits", "kill"): (3, "只读 ffmpeg 的宽限时间常量，用来排停流的时限"),
    ("app/pipeline_stream.py", "StreamWatchMixin._stop_stage_budget", "kill"): (1, "只读 ffmpeg 的宽限时间常量"),
    ("app/power.py", "SleepGuard.release", "kill"): (1, "结束的是自己起的 caffeinate（防休眠）"),
    ("app/power.py", "SleepGuard.release", "terminat"): (1, "结束的是自己起的 caffeinate（防休眠）"),
    ("app/resolver.py", "_run_webkit_fetch", "kill"): (2, "超时结束自己起的取页子进程"),
    ("app/resolver.py", "_run_ytdlp", "kill"): (1, "超时结束自己起的 yt-dlp 子进程"),
    ("app/supervisor.py", "Supervisor.__init__", "kill"): (4, "看护进程把 SIGTERM 转给它自己的子进程（本程序），kill 可注入"),
    ("app/supervisor.py", "Supervisor.forward_term", "kill"): (1, "把 SIGTERM 转给它自己的子进程（本程序），不碰别的进程"),
    ("app/supervisor.py", "_pid_alive", "kill"): (1, "kill(pid, 0) 只探活，不发信号"),
    ("app/updater.py", "_reap", "kill"): (1, "pip 卡死时结束自己起的 pip 子进程（updater 对 flash/launcher.mjs 只用 ps 看在不在）"),
    ("app/window_close.py", "<module>", "terminat"): (2, "⌘Q 的 NSApplicationWillTerminate 钩子名，不是结束别的进程"),
    ("app/window_close.py", "hook_app_terminate", "terminat"): (5, "同上：只是登记「应用要退出」的回调"),
    ("main.py", "_close_info_dialog", "terminat"): (1, "关掉自己起的信息对话框子进程"),
    ("main.py", "_close_launch_dialog", "terminat"): (1, "关掉自己起的启动对话框子进程"),
    ("main.py", "_hand_off_dialogs", "terminat"): (1, "关掉自己起的对话框子进程"),
    ("main.py", "_install_window_signals", "kill"): (1, "只是一句终端提示里写了 kill 这个词"),
    ("main.py", "run_with_window", "terminat"): (2, "只是登记 ⌘Q 回调（hook_app_terminate）"),
}


def _end_hits(rel, src):
    """→ Counter{(文件, 外层函数, 命中的词): 次数}；一个名字或字符串常量里有几处命中的词就算几次。"""
    hits = Counter()
    for qual, word in _words_in_code(src):
        for m in _END_WORDS.findall(word):
            hits[(rel, qual, m.lower())] += 1
    return hits


def test_nothing_in_app_or_main_ends_or_restarts_a_process_outside_the_listed_places():
    """字样检查，挡不住存心绕的（比如 getattr 拼名字）：整个 app/ 和 main.py 的语法树里，凡是名字、属性、参数、函数名或字符串常量里
    有 kill、terminat、send_signal、pkill、taskkill 的地方，都必须在 _END_ALLOWED 里逐处登记（文件、函数、哪个词、几次）并写了理由，
    次数和词都要对得上：已登记的函数里（比如 main.py 的 run_with_window、⌘Q 钩子）多出一处、换了词，都红。闪购那几个文件
    （pipeline_flash*.py、flash_sale.py、flash_recap.py）一处都不许有，白名单里也不许登记这几个文件。"""
    found = Counter()
    for path in _app_files():
        rel = path.relative_to(ROOT).as_posix()
        found += _end_hits(rel, _source(rel))
    assert any(k[0] == "app/audio.py" for k in found)                    # 防空转：扫描真的扫到了已知的几处
    flash_files = {"app/pipeline_flash.py", "app/pipeline_flash_remind.py", "app/pipeline_flash_recap.py",
                   "app/flash_sale.py", "app/flash_recap.py"}
    assert not [k for k in found if k[0] in flash_files]
    allowed = Counter({k: n for k, (n, _why) in _END_ALLOWED.items()})
    assert found == allowed, "结束进程的写法和登记的对不上（多出的 / 少了的）：多 {}，少 {}".format(
        sorted((found - allowed).items()), sorted((allowed - found).items()))
    assert not [k for k in _END_ALLOWED if k[0] in flash_files]


def test_the_end_scan_itself_catches_the_usual_ways():
    """扫描函数自己的正反例：几种常见的结束写法都抓得到，文档串和注释里的词不算。"""
    bad = ("import os, subprocess\n"
           "def a(p): p.terminate()\n"
           "def b(pid): os.kill(pid, 15)\n"
           "def c(): subprocess.run(['pkill', '-f', 'launcher.mjs'])\n"
           "def d(p): p.send_signal(2)\n"
           "def e(p): getattr(p, 'kill')()\n")
    assert {q for _r, q, _w in _end_hits("x.py", bad)} == {"a", "b", "c", "d", "e"}
    good = 'def a():\n    """会 kill 它吗：不会。"""\n    # terminate 只在注释里\n    return 1\n'
    assert not _end_hits("x.py", good)


# =====================================================================================================
# 轮询发现连不上，也不自动再拉
# =====================================================================================================

def _poll_down_after_up(tmp_path, monkeypatch, proc):
    """接上了、flash/ 里有后台的 Pipeline，轮询先连上两跳、再连续连不上一大段（超过 5 分钟）。拉起、open -a、读密钥、发请求全是探子。
    → (p, t, probe, 每跳之后的 conn)"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH])
    probe = LaunchProbe(monkeypatch)
    p._flash_start_launcher = lambda argv, env: t.started.append(argv) or proc
    p._flash_proc = proc
    p._flash_exec = lambda *a, **k: t.started.append("exec")
    steps = [sample("running"), sample("running")] + [UNREACH] * 24
    script = Script(p, steps)
    conns = []
    inner = p._flash_sleep

    async def sleep(sec):
        conns.append(p._flash_base["conn"])
        await inner(sec)

    p._flash_sleep = sleep
    run_watch(p)
    assert probe.calls == [] and t.started == [] and t.written == []    # 先看有没有再拉：这是这几条要钉的事
    assert len(script.urls) == 26                                       # 防空转：26 跳都跑了
    return p, t, probe, conns


def test_losing_a_helper_that_was_reachable_never_launches_it_again(tmp_path, monkeypatch):
    """人在专用 Chrome 里按 ⌘Q 就是要它退出：先连得上、后来连不上，轮询发现了也不自动再拉，只有人点那一下才拉。
    那一段（超过 5 分钟、24 跳）里没有拉起、没有 open -a、没有记进程号。"""
    p, t, probe, conns = _poll_down_after_up(tmp_path, monkeypatch, None)
    assert conns[:2] == ["ok", "ok"] and conns[-1] == "unreachable"
    assert t.started == [] and t.written == [] and probe.calls == []
    assert not p._flash_opening and p._flash_proc is None and not p._bg_tasks


@pytest.mark.parametrize("rc", [0, 1])
def test_a_helper_we_launched_that_exits_by_itself_is_not_launched_again(rc, tmp_path, monkeypatch):
    """自己拉起的后台退出了（返回码 0 = 人按了 ⌘Q，非 0 = 崩了）：轮询只回收它（poll 一次、清掉引用），不再拉。"""
    proc = FakeProc(script=[None, None, rc])
    p, t, probe, conns = _poll_down_after_up(tmp_path, monkeypatch, proc)
    assert proc.polls >= 3 and proc.rc == rc and proc.calls == []         # 防空转：真的看见它退出了
    assert p._flash_proc is None                                          # 回收了
    assert t.started == [] and t.written == [] and probe.calls == []
    assert not p._flash_opening and not p._bg_tasks and conns[-1] == "unreachable"


# =====================================================================================================
# 四类顶部提示那个文件也不许改 server.status、不许推报警类型的消息
# =====================================================================================================

def test_the_four_notices_use_only_incident_and_config_messages_and_never_the_status_or_alert_channels(monkeypatch):
    """四类提示全挂出一遍（确认框、连续失败、没有回应、自己停了），再关掉提醒开关：发出去的消息类型只有 flash_sale（闪购小格自己的）、
    incident（现成的持续提示）、config（开关）；server.status 一次没调；报警入口（_notify_alert_burst、_count_alert、AlertNotifier 的实例和类、
    window_attention.request_attention）都换成探子，一次没碰。
    另外：往闪购助手发请求、读它的密钥的两个入口（_flash_post、_flash_read_token）也是探子，一次没碰；每一跳 _flash_fetch
    只调一次（提示文件自己再读一次 /status 也算违反）。"""
    async def go():
        rig = Rig()
        p = rig.p
        touched = []
        fetched = []

        async def tick(step, dt=3.0):             # 同 Rig.tick，只是数一数这一跳读了几次 /status
            rig.mono += dt

            async def fetch(url):
                fetched.append(url)
                if isinstance(step, dict):
                    body = copy.deepcopy(step)
                    body["updated_at"] = iso(START_WALL + rig.mono)
                    return "ok", body
                return step
            p._flash_fetch = fetch
            before = len(fetched)
            await p._flash_tick()
            assert len(fetched) - before == 1, "这一跳读了 {} 次 /status".format(len(fetched) - before)

        async def post(*a, **k):
            touched.append("_flash_post")

        p._flash_post = post
        p._flash_read_token = lambda *a, **k: touched.append("_flash_read_token") or (None, "probe")

        async def status(*a, **k):
            touched.append("server.status")
        monkeypatch.setattr(p.server, "status", status)
        for name in ("_notify_alert_burst", "_count_alert"):
            monkeypatch.setattr(p, name, lambda *a, _n=name, **k: touched.append(_n), raising=False)
        # 报警的另外两个入口：系统通知（AlertNotifier 的实例、类）、Dock 弹跳（window_attention.request_attention）
        p._alert_notifier = SimpleNamespace(note_alert=lambda *a, **k: touched.append("notifier.note_alert"),
                                            send=lambda *a, **k: touched.append("notifier.send"))
        for name in ("note_alert", "send"):
            monkeypatch.setattr(AlertNotifier, name, lambda *a, _n=name, **k: touched.append("AlertNotifier." + _n))
        monkeypatch.setattr(window_attention, "request_attention", lambda *a, **k: touched.append("request_attention"))
        for _ in range(6):
            await tick(doc("awaiting"))
        await tick(doc("running", paused_reason="error"))
        rig.listening = True
        stop_doc = doc("running", last_stop={"at": "2026-11-27T21:10:00+08:00", "how": "crash", "by": "auto",
                                              "request_id": None})
        await tick(doc("running"))
        await tick(stop_doc)
        await tick(dict(stop_doc, running=False))
        await tick(dict(stop_doc, running=False))
        for _ in range(4):
            await tick(doc("running"))
            await tick(("unreachable", None), dt=15)
        for _ in range(3):
            await tick(("unreachable", None), dt=15)
        raised = {m["id"] for m in rig.sent() if m.get("level") == "warn"}
        assert {DIALOG_INCIDENT, FAILING_INCIDENT, GONE_INCIDENT} <= raised, raised     # 防空转：提示真的挂出过
        await p._set_flash_remind(False)
        return p, touched

    p, touched = run(go())
    types = {m.get("type") for m in p.server.sent}
    assert types <= {"flash_sale", "incident", "config"}, types
    assert touched == []


def test_the_remind_file_has_no_status_alert_or_notification_words():
    """字样检查，挡不住存心绕的：app/pipeline_flash_remind.py 的代码里没有 .status、没有带 alert / attention / osascript 的名字
    或字符串；它自己写出来的消息字典，type 只有 config（设置开关那一条）；别的消息走 _incident。"""
    src = _source("app/pipeline_flash_remind.py")
    tree = ast.parse(src)
    assert not [n for n in ast.walk(tree) if isinstance(n, ast.Attribute) and n.attr == "status"]
    assert not [w for _q, w in _words_in_code(src) if re.search(r"alert|attention|osascript|notify", w, re.IGNORECASE)]
    types = {v.value for n in ast.walk(tree) if isinstance(n, ast.Dict)
             for k, v in zip(n.keys, n.values) if isinstance(k, ast.Constant) and k.value == "type"
             and isinstance(v, ast.Constant)}
    assert types == {"config"}
    assert "self._incident(" in src                                       # 防空转：它挂提示确实走 _incident


# 往闪购助手发请求、拉起它、读它的密钥的名字：app/pipeline_flash.py 的 Mixin 方法、Pipeline 构造时挂上的可替换入口（实例属性）、
# app/flash_sale.py 的函数和地址常量
_SEND_OR_LAUNCH_NAMES = {"_flash_stop_run", "_flash_stop_attempt", "_flash_control_run", "_flash_control", "_flash_launch_run",
                         "_flash_launch_try", "_flash_open_run", "_open_flash_helper", "_flash_arm_start", "post_control",
                         "fetch_status", "read_control_token", "spawn_launcher", "find_node", "write_launch_record",
                         "launch_argv", "_spawn",
                         "_flash_post", "_flash_read_token", "_flash_fetch", "_flash_url", "_flash_ctl_base", "_flash_exec",
                         "_flash_start_launcher", "_flash_find_node", "_flash_write_record", "_flash_recorded", "_flash_tick",
                         "STATUS_URL", "CONTROL_BASE"}


def test_the_remind_file_names_nothing_that_sends_to_or_launches_the_flash_helper():
    """字样检查，挡不住存心绕的（比如 getattr 拼名字）：app/pipeline_flash_remind.py 的语法树里，名字、属性、字符串常量都不许是
    会往闪购助手发请求、拉起它、读它密钥、直接读它状态地址的方法、函数、实例属性或地址常量（_flash_stop_run、_flash_control_run、
    _flash_launch_run、post_control、_flash_post、_flash_fetch、_flash_tick、STATUS_URL、CONTROL_BASE 这类，先在 app/pipeline_flash.py、
    app/flash_sale.py 里核出来的清单），也不许 import subprocess、aiohttp、urllib、socket、http。
    四类提示只读轮询交出的状态。"""
    banned = _SEND_OR_LAUNCH_NAMES
    pipeline = bare_pipeline()
    assert all(hasattr(FlashSaleMixin, n) or hasattr(fs, n) or hasattr(pipeline, n) for n in banned)   # 防空转：清单里的名字都真有（含构造时挂上的实例属性）
    src = _source("app/pipeline_flash_remind.py")
    tree = ast.parse(src)
    assert [w for _q, w in _words_in_code(src) if w == "_incident"]                      # 防空转：扫描真的读到了它的代码
    assert not [w for _q, w in _words_in_code(src) if w in banned]
    mods = [a.name.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names]
    mods += [(n.module or "").split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and n.level == 0]
    assert "os" in mods                                                                   # 防空转：import 真的扫到了
    assert not [m for m in mods if m in ("subprocess", "aiohttp", "urllib", "socket", "http", "requests")]


# =====================================================================================================
# 登录页、卡住不出顶部条；没在听但连得上照样提醒；确认框要「连着」10 秒
# =====================================================================================================

def test_a_login_page_or_a_stuck_product_never_raises_a_top_bar_notice():
    """登录页、卡住不在四类里：只留在顶栏按钮和面板里。连着 90 秒、每一跳都看（不只看最后一跳），一条提示都不许出现，
    哪怕登录页同时带着别的字段。防空转：登录页那几跳 page 真的是 login_required；卡住那几跳 stuck_count 真的大于 0。"""
    async def go():
        rig = Rig()
        for _ in range(30):
            await rig.tick(doc("running", page="login_required"))
            assert rig.p._flash_base["page"] == "login_required"
            assert rig.incidents() == [] and rig.sent() == []
        rig = Rig()
        stuck_seen = False
        for _ in range(30):
            await rig.tick(doc("running"))
            stuck_seen = stuck_seen or rig.p._flash_base["stuck_count"] > 0
            assert rig.incidents() == [] and rig.sent() == []
        assert stuck_seen and "stuck" in rig.p._flash_base["attention"]
    run(go())


def test_a_wait_for_confirmation_or_repeated_failures_are_raised_even_when_this_app_is_not_listening():
    """同传没在听（开播前）、但闪购助手连得上：确认框、连续失败照样提醒，不能因为没在听就吞掉（开播前弹着确认框，直接耽误直播）。"""
    async def go():
        rig = Rig()
        rig.listening = False
        for _ in range(6):
            await rig.tick(doc("awaiting"))
        assert rig.incidents() == [DIALOG_INCIDENT]
        rig = Rig()
        rig.listening = False
        await rig.tick(doc("running"))
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == [FAILING_INCIDENT]
    run(go())


def test_the_ten_seconds_for_a_confirmation_start_over_after_it_goes_away():
    """确认框要「连着」10 秒才出：中间没了（点掉了、闪购助手自己过去了），再弹出来从头算，不接着上一回。
    不重新计时的话（since 不清），几分钟后的下一个确认框一弹出来就立刻挂条。"""
    async def go():
        rig = Rig()
        for _ in range(4):                                        # 3、6、9 秒：还不到
            await rig.tick(doc("awaiting"))
        assert rig.incidents() == []
        await rig.tick(doc("running"))                            # 没了
        for _ in range(4):                                        # 又 9 秒（接着上一回就是 18 秒了）
            await rig.tick(doc("awaiting"))
        assert rig.incidents() == []
        await rig.tick(doc("awaiting"))                           # 这一回满 12 秒
        assert rig.incidents() == [DIALOG_INCIDENT]
        await rig.tick(doc("running"))
        await rig.tick(doc("running"), dt=300)                    # 隔了好几分钟，下一个确认框
        await rig.tick(doc("awaiting"))
        assert rig.incidents() == []
        await rig.tick(doc("awaiting"))
        assert rig.incidents() == []
    run(go())


def test_the_confirmation_notice_comes_at_ten_seconds_not_before_and_not_much_later():
    """精度：9.9 秒还没有，10.1 秒就有。DIALOG_HOLD_SEC 改成 7 到 12 之间的数，老用例（3 秒一跳）看不出来，这里看得出。"""
    async def go():
        rig = Rig()
        await rig.tick(doc("awaiting"), dt=0.0)
        await rig.tick(doc("awaiting"), dt=9.9)
        assert rig.incidents() == []
        await rig.tick(doc("awaiting"), dt=0.2)
        assert rig.incidents() == [DIALOG_INCIDENT]
    run(go())


def test_the_four_incident_ids_are_exactly_these():
    """防空转的底：上面几条按这四个 id 找提示。"""
    assert set(REMIND_INCIDENTS) == {STOPPED_INCIDENT, GONE_INCIDENT, FAILING_INCIDENT, DIALOG_INCIDENT}


# =====================================================================================================
# 隐私：回顾记账那两个文件不往页面广播商品名；审计的检查把字符串常量也算进去
# =====================================================================================================

def test_the_recap_bookkeeping_never_broadcasts_or_publishes_a_title(tmp_path, capsys):
    """回顾记账（app/pipeline_flash_recap.py）整条路走一遍：服务端发出的消息一条没有、config 一个键没变、server.status 没调；
    商品名只进本机审计文件（防空转：审计里真的有标题）。记账是放在事件循环里跑的，调完让出几次、把挂着的任务等完再数：
    要是记账里起了异步的广播或 server.status，在这里会真的发出去；终端里也不许有「回顾记账出错」（出错被吞掉时，
    只会留下这一行）。"""
    p, audit, clock = make_recap_pipeline(tmp_path)
    p.server = RecordingServer()
    p._bg_tasks = set()
    statuses = []

    async def status(*a, **k):
        statuses.append(1)
    p.server.status = status
    before = dict(p.server.config)

    async def go():
        for left in (10, 8, 5):
            p._flash_recap_note(state(prod(left)))
            clock.tick()
        for _ in range(5):
            await asyncio.sleep(0)
        pending = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
        await asyncio.gather(*pending, return_exceptions=True)
        await asyncio.gather(*p._bg_tasks, return_exceptions=True)

    asyncio.run(go())
    audit.close(reason="user_stop")
    written = [r for r in rows(audit) if r["type"] in ("flash_round", "flash_link")]
    assert any(r.get("title") for r in written)                         # 标题进了本机审计
    assert p.server.sent == [] and statuses == [] and p.server.config == before
    assert "回顾记账出错" not in capsys.readouterr().out


def test_the_recap_files_have_no_way_to_reach_the_page_and_the_audit_ban_counts_string_constants():
    """字样检查，挡不住存心绕的：
    - app/pipeline_flash_recap.py、app/flash_recap.py 的代码里没有 broadcast、server、_incident、notice 这类能把东西
      送到页面的名字，也没有带 "type" 键的消息字典；
    - app/pipeline_flash.py、app/flash_sale.py 里不出现审计：连字符串常量也算（self._session_state.get("audit") 这种写法
      以前只看名字和属性就溜过去了）。"""
    reach = {"broadcast", "_incident", "_incident_shown", "_flash_say", "_save_setting", "server", "notice"}
    for rel in ("app/pipeline_flash_recap.py", "app/flash_recap.py"):
        src = _source(rel)
        assert not [w for _q, w in _words_in_code(src) if w in reach], rel
        tree = ast.parse(src)
        assert not [n for n in ast.walk(tree) if isinstance(n, ast.Dict) and any(
            isinstance(k, ast.Constant) and k.value == "type" for k in n.keys)], rel
    audit_words = re.compile(r"audit|incident|flash_round|flash_link|_session_state", re.IGNORECASE)
    for rel in ("app/pipeline_flash.py", "app/flash_sale.py"):
        hits = [(q, w[:40]) for q, w in _words_in_code(_source(rel)) if audit_words.search(w)]
        assert hits == [], (rel, hits)
    # 这个文件交给回顾记账的只有 _flash_tick 里那一行调用，别的带 recap 的名字一概不许
    calls = [(q, w) for q, w in _words_in_code(_source("app/pipeline_flash.py")) if "recap" in w.lower()]
    assert calls == [("FlashSaleMixin._flash_tick", "_flash_recap_note")], calls
    assert not [w for _q, w in _words_in_code(_source("app/flash_sale.py")) if "recap" in w.lower()]
    recap_src = _source("app/pipeline_flash_recap.py")
    assert [w for _q, w in _words_in_code(recap_src) if w == "audit"]      # 防空转：同一个检查对 recap 文件是会响的


# =====================================================================================================
# 隐私：终端输出不带商品标题、记录正文；后端不把它们送去翻译
# =====================================================================================================

def _hostile(name="running", **over):
    """每个商品的标题、每条记录的正文都换成带记号的字样：后端哪里把它们打到终端、送去翻译，记号就跟着出来。"""
    d = doc(name, **over)
    for i, item in enumerate(d["products"]):
        item["title"] = "{}-{}".format(TITLE_MARK, i)
    d["alerts"] = [{"at": "2026-10-27T21:33:12.214Z", "level": "warn",
                    "text": "❌ {}: {} (连续失败 1 次)".format(TITLE_MARK, BODY_MARK)}]
    return d


def _drive_everything(tmp_path, monkeypatch):
    """把会往终端打字的路都走一遍，数据全是带记号的：状态跳变（连上、连不上、读不出、卡住翻转、登录页、验证码、确认框、
    连续失败）、顶部提示、回顾记账、开始/停止/继续（接受、被拒、抛异常）、拉起后台（已在应答、成功、没找到 Node、没有回应）。
    → (记下的情况 dict)"""
    seen = SimpleNamespace(stuck=False, pipelines=[])
    p, clock = control_pipeline(tmp_path / "ctl", post=FakePost(), token=FakeToken())
    p._stream_active = lambda: True
    log = AuditLog(room_url="", log_dir=tmp_path / "audit")
    p.audit = log
    p._session_state = {"audit": log}
    seen.pipelines.append(p)
    seen.audit = log

    async def tick(step, dt=3.0):
        clock["mono"] += dt
        await apoll(p, clock, step)
        seen.stuck = seen.stuck or (p._flash_base or {}).get("stuck_count", 0) > 0

    async def ticks():
        for _ in range(26):
            await tick(_hostile("running"))
        for name, extra in (("awaiting", {}), ("running", {"paused_reason": "error"}),
                            ("running", {"page": "login_required"}), ("running", {"page": "captcha"})):
            for _ in range(5):
                await tick(_hostile(name, **extra))
        await tick(("unreachable", None), dt=15)
        await tick(("unreachable", None), dt=15)
        await tick(("bad_response", "no_answer"), dt=15)
        await tick(("bad_response", "no_answer"), dt=15)
        await tick(_hostile("running"))
        await tick(_hostile("running"))

    asyncio.run(ticks())
    for outcome in (None, "failed", "refused"):
        for action in ("stop", "resume", "start"):
            p._flash_post = FakePost(result=outcome)
            asyncio.run(apoll(p, clock, _hostile("running")))
            press(p, clock, action)
    p._flash_post = FakePost(raises=RuntimeError("{} {}".format(TITLE_MARK, BODY_MARK)))
    for action in ("stop", "resume", "start"):
        asyncio.run(apoll(p, clock, _hostile("running")))
        press(p, clock, action)
    log.close(reason="user_stop")
    # 拉起后台那几条路
    marked_down = ("unreachable", "{} {}".format(TITLE_MARK, BODY_MARK))        # 连不上也带着记号
    for kind, steps in (("answered", [("ok", _hostile("idle"))]),
                        ("launched", [marked_down, marked_down, marked_down, ("ok", _hostile("idle"))]),
                        ("silent", [marked_down, marked_down])):
        (tmp_path / kind).mkdir()
        q, _t = launching(tmp_path / kind, monkeypatch, steps)
        click(q)
        seen.pipelines.append(q)
    (tmp_path / "nonode").mkdir()
    q, _t = launching(tmp_path / "nonode", monkeypatch, [marked_down])
    q._flash_find_node = lambda: (None, "missing")
    click(q)
    seen.pipelines.append(q)
    return seen


def test_the_terminal_never_prints_a_product_title_or_a_log_text_on_any_path(tmp_path, monkeypatch, capsys):
    """老用例只跑了四跳轮询，没走到卡住翻转、控制结果、拉起。这里这几条路全走，数据全是带记号的标题和记录正文，
    终端（stdout）里一个记号都不许有；每一行仍以 [信息]/[警告]/[提示] 开头。防空转：卡住翻转真的发生过、三种控制结果都打过、
    拉起后台打过、顶部提示打过、记号真的进了页面状态和本机审计（只是没进终端）。"""
    seen = _drive_everything(tmp_path, monkeypatch)
    out = capsys.readouterr().out
    assert TITLE_MARK not in out and BODY_MARK not in out
    assert seen.stuck
    for piece in ("已接受", "没有接受", "出错", "拉起后台", "[提示]", "连不上"):
        assert piece in out, piece
    assert all(line.startswith(("[信息]", "[警告]", "[提示]")) for line in out.splitlines() if line.strip())
    shown = seen.pipelines[0].server.config["flash_sale"]["products"]
    assert any(TITLE_MARK in str(item.get("title")) for item in shown)
    assert TITLE_MARK in seen.audit.path.read_text(encoding="utf-8")


def test_the_backend_never_sends_a_product_title_or_a_log_text_to_a_translator(tmp_path, monkeypatch):
    """后端不把商品标题、记录正文送去翻译（会发到外部接口，正是这条要护的隐私）。同一套走一遍，所有翻译引擎类的
    translate、缓存包装、Pipeline.translator 上都放探子：一次都不许被调到。防空转：探子装在了几个类上，走的路和上一条一样多。"""
    calls = []
    classes = [c for c in vars(translator_mod).values() if inspect.isclass(c) and "translate" in vars(c)]
    assert len(classes) >= 5
    for cls in classes:
        async def spy(self, text, *a, **k):
            calls.append(text)
            return text
        monkeypatch.setattr(cls, "translate", spy)

    class Probe:
        name = "probe"

        async def translate(self, text, *a, **k):
            calls.append(text)
            return text
    seen_pipelines = []
    orig_init = FlashSaleMixin._init_flash_sale

    def init(this):
        orig_init(this)
        this.translator = Probe()
        seen_pipelines.append(this)
    monkeypatch.setattr(FlashSaleMixin, "_init_flash_sale", init)
    seen = _drive_everything(tmp_path, monkeypatch)
    assert len(seen_pipelines) >= 5 and seen.stuck
    assert calls == []


def test_the_flash_files_have_no_way_to_reach_a_translator():
    """字样检查，挡不住存心绕的：闪购那几个后端文件的代码里没有 translator、translate、glossary、claude、deepl、ollama 这类名字或标识符样的字符串（带空格的整句话不算，面板上那句「字幕和翻译不受影响」就是）。"""
    word = re.compile(r"translat|glossary|claude|deepl|ollama|openai|google", re.IGNORECASE)
    for rel in ("app/pipeline_flash.py", "app/flash_sale.py", "app/pipeline_flash_remind.py",
                "app/pipeline_flash_recap.py", "app/flash_recap.py"):
        hits = [(q, w[:40]) for q, w in _words_in_code(_source(rel)) if " " not in w and word.search(w)]
        assert hits == [], (rel, hits)


def test_a_helper_that_connects_but_does_not_answer_drops_its_old_log_records_too():
    """连得上但回话不对（bad_response）时，页面上的商品和记录都得清空，不能留着上一次读到的旧记录当现在的。
    先断言上一跳发布的记录非空（防空转），再断言 bad_response 那一跳发布的 alerts、products 都是空的。"""
    p = bare_pipeline()
    p._flash_conn_prev = "checking"
    Script(p, [sample("running"), ("bad_response", "no_answer"), ("bad_response", "no_answer"), sample("running")])
    run_watch(p)
    sent = p.server.of_type("flash_sale")
    assert [m["conn"] for m in sent] == ["ok", "bad_response", "ok"]
    assert sent[0]["alerts"] != []                                     # 防空转：上一跳确实有记录
    assert sent[1]["products"] == [] and sent[1]["alerts"] == []
