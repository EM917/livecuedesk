"""0.30.1：同一个安装目录同一时间只许一个后端，已经开着窗口时不再开第二个窗口。

12-09 主播双击一次，屏幕上出来两个一样的窗口、程序坞两个图标：第二份靠端口探测认出第一份，然后故意再开一个窗口连过去；
第一份还没开始听口时认不出，第二份会另起一个完整的后端。现在：
- app/filelock.py + app/instance.py take_instance_lock：探测没认出别人、自己要起后端之前，先拿一把锁；
- 首页响应多一个 X-TLT-UI（window / browser / none），窗口模式认出对方也开着窗口就不再开窗口（start_decision）；
- main.py _claim_start 在没拿到锁时每隔半秒探测一次、最多等 15 秒。
main.py 测不了（import 就会 execv）：钉语法树，再把 _claim_start 单独抠出来用假的探测和假的时钟跑。
测试不真起 main.py。
"""
import ast
import asyncio
import errno
import os
import re
import subprocess
import sys
import urllib.request
from email.message import Message
from pathlib import Path
from types import SimpleNamespace

import pytest

from app import filelock, i18n, instance
from app.instance import (ALREADY_RUNNING, OPEN_EXISTING, START, WAIT, Found, peer_ui, start_decision,
                          take_instance_lock)

REPO = Path(__file__).resolve().parent.parent


@pytest.fixture(autouse=True)
def fresh_lock_state(monkeypatch):
    """每条用例从「本进程还没拿过锁」开始，用完把拿着的描述符关掉。"""
    monkeypatch.setitem(instance._LOCK, "fd", None)
    yield
    fd = instance._LOCK["fd"]
    if fd is not None:
        os.close(fd)


# ---- 锁 --------------------------------------------------------------------------------------------

def test_a_second_taker_of_the_same_directory_is_refused(tmp_path):
    path = tmp_path / "a.lock"
    held, fd = filelock.try_lock(path)
    assert held is False and fd is not None
    try:
        assert filelock.try_lock(path) == (True, None)
    finally:
        os.close(fd)


def test_the_lock_is_free_again_right_after_the_holder_lets_go(tmp_path):
    path = tmp_path / "a.lock"
    _, fd = filelock.try_lock(path)
    os.close(fd)
    held, again = filelock.try_lock(path)
    assert held is False and again is not None
    os.close(again)


def test_the_lock_is_free_again_right_after_the_holding_process_exits(tmp_path):
    """真的两个进程：持有者退出（内核放锁）之后，马上拿得到。看护崩溃重启、一键更新 execv 靠的就是这个。"""
    path = tmp_path / "a.lock"
    code = ("import sys, time\nsys.path.insert(0, sys.argv[1])\nfrom app import filelock\n"
            "held, fd = filelock.try_lock(sys.argv[2])\nprint('got' if fd is not None else 'no', flush=True)\n"
            "time.sleep(60)\n")
    child = subprocess.Popen([sys.executable, "-c", code, str(REPO), str(path)], stdout=subprocess.PIPE, text=True)
    try:
        assert child.stdout.readline().strip() == "got"
        assert filelock.try_lock(path) == (True, None)
    finally:
        child.kill()
        child.wait()
    held, fd = filelock.try_lock(path)
    assert held is False and fd is not None
    os.close(fd)


@pytest.mark.skipif(sys.platform == "win32", reason="单实例锁在 Windows 上设计成不拿（app/instance.py take_instance_lock 直接返回 True，见 app/filelock.py 说明）")
def test_two_different_install_directories_do_not_get_in_each_others_way(tmp_path, monkeypatch):
    monkeypatch.setattr(instance.tempfile, "gettempdir", lambda: str(tmp_path))
    one, two = tmp_path / "one", tmp_path / "two"
    one.mkdir()
    two.mkdir()
    assert instance.lock_path(one) != instance.lock_path(two)
    assert instance.lock_path(one).parent == tmp_path, "锁文件在临时目录里，不在安装目录里"
    assert take_instance_lock(one) is True
    held, fd = filelock.try_lock(instance.lock_path(two))
    assert held is False and fd is not None
    os.close(fd)
    held, other = filelock.try_lock(instance.lock_path(one))
    assert held is True and other is None


def test_the_same_directory_written_two_ways_is_one_lock(tmp_path, monkeypatch):
    monkeypatch.setattr(instance.tempfile, "gettempdir", lambda: str(tmp_path))
    (tmp_path / "x").mkdir()
    assert instance.lock_path(tmp_path / "x") == instance.lock_path(tmp_path / "x" / ".." / "x")


@pytest.mark.skipif(sys.platform == "win32", reason="单实例锁在 Windows 上设计成不拿（app/instance.py take_instance_lock 直接返回 True，见 app/filelock.py 说明）")
def test_take_instance_lock_holds_on_and_a_second_copy_is_told_so(tmp_path):
    path = tmp_path / "a.lock"
    assert take_instance_lock(tmp_path, path) is True
    # 本进程再问一次：已经拿着，还是 True，不去抢自己
    assert take_instance_lock(tmp_path, path) is True
    # 另一个「进程」（另一个描述符）来拿：拿不到
    instance._LOCK["fd"], mine = None, instance._LOCK["fd"]
    try:
        assert take_instance_lock(tmp_path, path) is False
    finally:
        instance._LOCK["fd"] = mine


def test_the_descriptor_is_not_inheritable(tmp_path):
    _, fd = filelock.try_lock(tmp_path / "a.lock")
    try:
        assert os.get_inheritable(fd) is False
    finally:
        os.close(fd)


def test_the_descriptor_does_not_leak_into_a_child_process(tmp_path):
    """起一个子进程（像 ffmpeg）：它继承不到这把锁，父进程放了锁之后别人马上拿得到。"""
    path = tmp_path / "a.lock"
    _, fd = filelock.try_lock(path)
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
    try:
        os.close(fd)
        held, again = filelock.try_lock(path)
        assert held is False and again is not None
        os.close(again)
    finally:
        child.kill()
        child.wait()


@pytest.mark.parametrize("how", ["try_lock raises", "no fcntl", "fcntl raises ENOLCK", "directory not writable"])
def test_any_trouble_taking_the_lock_counts_as_having_it(how, tmp_path, monkeypatch):
    """拿锁这一步自己出任何错，都当作拿到了、照常启动：绝不能「明明没有别的在跑，却起不来」。"""
    path = tmp_path / "a.lock"
    if how == "try_lock raises":
        def boom(_path):
            raise RuntimeError("boom")
        monkeypatch.setattr(filelock, "try_lock", boom)
    elif how == "no fcntl":
        monkeypatch.setitem(sys.modules, "fcntl", None)          # import fcntl 会抛 ImportError
    elif how == "fcntl raises ENOLCK":
        def flock(_fd, _op):
            raise OSError(errno.ENOLCK, "no locks")
        monkeypatch.setitem(sys.modules, "fcntl", SimpleNamespace(flock=flock, LOCK_EX=2, LOCK_NB=4))
    else:
        path = tmp_path / "no" / "such" / "dir" / "a.lock"
    assert take_instance_lock(tmp_path, path) is True
    assert take_instance_lock(tmp_path, path) is True


def test_windows_skips_the_lock(tmp_path, monkeypatch):
    monkeypatch.setattr(instance.os, "name", "nt")
    called = []
    monkeypatch.setattr(filelock, "try_lock", lambda p: called.append(p) or (True, None))
    assert take_instance_lock(tmp_path) is True and not called


def test_the_update_guard_still_uses_the_same_lock_code(tmp_path):
    """update_guard 的拿锁几行提成了共用的小函数，行为不变：被别的进程拿着返回 False，其余都是 True。"""
    from app import update_guard
    assert update_guard._held_elsewhere is filelock.held_elsewhere
    src = (REPO / "app" / "update_guard.py").read_text(encoding="utf-8")
    assert "filelock.try_lock(_lock_path(root))" in src and "fcntl" not in src


# ---- X-TLT-UI -----------------------------------------------------------------------------------------

def _headers(**kw):
    msg = Message()
    for key, value in kw.items():
        msg[key.replace("_", "-")] = value
    return msg


@pytest.mark.parametrize("given,expected", [
    ("window", "window"), ("browser", "browser"), ("none", "none"),
    (" Window ", "window"), ("popup", None), ("", None), (None, None)])
def test_peer_ui_reads_the_header(given, expected):
    headers = _headers() if given is None else _headers(X_TLT_UI=given)
    assert peer_ui(headers) == expected
    assert peer_ui({"X-TLT-UI": given} if given is not None else {}) == expected


def test_peer_ui_without_a_header_object_is_none():
    assert peer_ui(None) is None


def test_install_headers_carry_the_ui_only_when_it_is_a_known_value(tmp_path):
    assert instance.install_headers(tmp_path, "window")[instance.UI_HEADER] == "window"
    assert instance.install_headers(tmp_path, "none")[instance.UI_HEADER] == "none"
    assert instance.UI_HEADER not in instance.install_headers(tmp_path)
    assert instance.UI_HEADER not in instance.install_headers(tmp_path, "weird")


def test_found_without_a_ui_is_still_found_and_true():
    assert Found("u", None, None).ui is None and Found("u", None, None)
    assert Found("u", True, "1", "window").ui == "window"


def _probe(port):
    with urllib.request.urlopen("http://127.0.0.1:{}".format(port), timeout=5) as resp:
        resp.read(instance.PROBE_BYTES)
        return resp.headers


async def _serve_and_probe(ui):
    from aiohttp.test_utils import TestServer
    from app.server import CaptionServer
    server = TestServer(CaptionServer(port=0, ui=ui).build_app(), host="127.0.0.1")
    await server.start_server()
    try:
        return await asyncio.get_running_loop().run_in_executor(None, _probe, server.port)
    finally:
        await server.close()


@pytest.mark.parametrize("lang", ["zh", "en"])
@pytest.mark.parametrize("ui", ["window", "browser", "none", None])
def test_the_real_index_page_says_how_this_copy_shows_its_ui(ui, lang):
    with i18n.use(lang):
        headers = asyncio.run(_serve_and_probe(ui))
    assert peer_ui(headers) == ui
    assert instance.same_install(headers, REPO) is True, "原来的两个头照旧"


# ---- 决定：开不开窗口、起不起后端 -----------------------------------------------------------------------

def _found(same=True, ui="window"):
    return Found("http://127.0.0.1:8765", same, "0.30.0", ui)


def test_window_mode_and_the_other_copy_is_this_folders_and_has_a_window_opens_nothing():
    assert start_decision("window", _found(), True) == ALREADY_RUNNING
    assert start_decision("window", _found(), False) == ALREADY_RUNNING, "认出别人时锁拿没拿到都不相干"


@pytest.mark.parametrize("found", [
    _found(ui="browser"),                 # 对方是浏览器模式
    _found(ui="none"),                    # 对方是 --no-open
    _found(ui=None),                      # 对方没带这个头（0.30.0 和更早）
    _found(same=False),                   # 不是同一个安装目录
    _found(same=None),                    # 对方没说是哪一份
    _found(same=False, ui=None)])
def test_every_other_case_keeps_the_old_behaviour_of_opening_onto_the_existing_one(found):
    assert start_decision("window", found, True) == OPEN_EXISTING


def test_browser_mode_always_opens_a_tab_onto_the_existing_one():
    for found in (_found(), _found(ui="browser"), _found(ui=None), _found(same=False)):
        assert start_decision("browser", found, True) == OPEN_EXISTING


def test_a_launch_with_a_link_or_demo_is_decided_as_before_even_when_the_other_has_a_window():
    assert start_decision("window", _found(), True, plain=False) == OPEN_EXISTING


def test_nobody_found_and_the_lock_taken_starts_the_backend():
    assert start_decision("window", None, True) == START
    assert start_decision("browser", None, True) == START


def test_nobody_found_and_the_lock_held_elsewhere_waits():
    assert start_decision("window", None, False) == WAIT
    assert start_decision("browser", None, False) == WAIT


def test_a_launch_that_is_not_plain_never_waits():
    for mode in ("window", "browser"):
        assert start_decision(mode, None, False, plain=False) == START


# ---- 两句话 --------------------------------------------------------------------------------------------

@pytest.mark.parametrize("text", [instance.ALREADY_RUNNING_TEXT, instance.STARTING_TEXT])
def test_the_two_lines_read_in_both_languages(text):
    assert text.startswith("[信息] ") and "LiveCueDesk " in text   # 第二句是「[信息] 另一份 LiveCueDesk 正在启动…」，不以产品名开头
    assert not re.search(r"LiveCueDesk[一-鿿]|[一-鿿]LiveCueDesk", text), "LiveCueDesk 和汉字之间留一个半角空格"
    english = i18n.text(text, "en")
    assert english.startswith("[Info] ") and not i18n.CJK.search(english)
    assert "LiveCueDesk" in english and "Terminal window" in english


def test_the_two_lines_say_what_the_sheet_says():
    assert instance.ALREADY_RUNNING_TEXT == ("[信息] LiveCueDesk 已经开着了，这次没有再开第二个。要回到它，请点程序坞里的 "
                                             "LiveCueDesk 图标。这个终端窗口可以关掉。")
    assert instance.STARTING_TEXT == ("[信息] 另一份 LiveCueDesk 正在启动，这次没有再开第二个。等几秒它的窗口就会出来；"
                                      "这个终端窗口可以关掉。")


# ---- main.py：语法树 + 把 _claim_start 抠出来跑 ----------------------------------------------------------

def _main_tree():
    return ast.parse((REPO / "main.py").read_text(encoding="utf-8"))


def _func(name):
    return next(n for n in _main_tree().body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
                and n.name == name)


def _calls(node, name):
    return [n for n in ast.walk(node) if isinstance(n, ast.Call)
            and (getattr(n.func, "id", None) == name or getattr(n.func, "attr", None) == name)]


def test_the_window_path_takes_the_lock_between_the_probe_and_the_update_guard_check():
    body = _func("run_with_window").body
    probe = next(i for i, s in enumerate(body) if _calls(s, "_existing_instance_url"))
    claim = next(i for i, s in enumerate(body) if _calls(s, "_claim_start"))
    reuse = next(i for i, s in enumerate(body) if isinstance(s, ast.If) and ast.unparse(s.test) == "existing")
    check = next(i for i, s in enumerate(body) if _calls(s, "_check_update_guard"))
    assert probe < claim < reuse < check
    assert ast.unparse(_calls(body[claim], "_claim_start")[0]) == "_claim_start(args, 'window')"
    # 「对方已经开着窗口」那一句在复用分支的最前面，先于打开窗口的那句话
    reuse_body = [ast.unparse(s) for s in body[reuse].body]
    decide = next(i for i, s in enumerate(reuse_body) if "start_decision" in s and "ALREADY_RUNNING" in s)
    opened = next(i for i, s in enumerate(reuse_body) if "打开已有实例的窗口" in s)
    assert decide < opened and "return" in reuse_body[decide]


def test_the_browser_path_takes_the_lock_between_the_probe_and_the_update_guard_check():
    branch = next(n for n in ast.walk(_func("main")) if isinstance(n, ast.If)
                  and "args.no_open" in ast.unparse(n.test) and "args.url" in ast.unparse(n.test))
    body = branch.body
    probe = next(i for i, s in enumerate(body) if _calls(s, "_existing_instance_url"))
    claim = next(i for i, s in enumerate(body) if _calls(s, "_claim_start"))
    reuse = next(i for i, s in enumerate(body) if isinstance(s, ast.If) and ast.unparse(s.test) == "existing")
    check = next(i for i, s in enumerate(body) if _calls(s, "_check_update_guard"))
    assert probe < claim < reuse < check
    assert ast.unparse(_calls(body[claim], "_claim_start")[0]) == "_claim_start(args, 'browser')"


def test_no_open_and_link_launches_do_not_claim_anything():
    """--no-open、带网址的启动走 main() 的 else 分支：那里不调 _claim_start。"""
    branch = next(n for n in ast.walk(_func("main")) if isinstance(n, ast.If)
                  and "args.no_open" in ast.unparse(n.test) and "args.url" in ast.unparse(n.test))
    assert not any(_calls(s, "_claim_start") for s in branch.orelse)


def test_every_server_is_built_with_the_ui_it_was_started_for():
    main_async = _func("main_async")
    (server,) = [c for c in _calls(main_async, "CaptionServer")]
    assert ast.unparse(server) == "CaptionServer(port=port, ui=_ui_mode(args, state))"
    ns = {}
    exec(compile(ast.Module([_func("_ui_mode")], []), "main.py", "exec"), ns)
    mode = ns["_ui_mode"]
    assert mode(SimpleNamespace(no_open=False), {}) == "window"
    assert mode(SimpleNamespace(no_open=True), None) == "none"
    assert mode(SimpleNamespace(no_open=False), None) == "browser"


class _Clock:
    def __init__(self):
        self.now = 1000.0
        self.sleeps = []

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds


def _claim(monkeypatch, args, *, lock, probes):
    """抠出 _claim_start 来跑：probes 是每次探测依次返回的结果（用完了一直返回最后一个）。"""
    clock = _Clock()
    seen = []

    def existing(port):
        seen.append(port)
        return probes[min(len(seen) - 1, len(probes) - 1)] if probes else None

    taken = []
    locks = list(lock) if isinstance(lock, list) else None  # 列表 = 每次拿锁依次返回的结果

    def take(root, path=None):
        taken.append(root)
        return locks.pop(0) if locks else (lock if locks is None else True)

    monkeypatch.setattr(instance, "take_instance_lock", take)
    printed = []
    ns = {"time": clock, "sys": sys, "i18n": i18n, "_existing_instance_url": existing,
          "ROOT": REPO, "print": lambda *a: printed.append(" ".join(a))}
    exec(compile(ast.Module([_func("_claim_start")], []), "main.py", "exec"), ns)
    return ns["_claim_start"], clock, seen, taken, printed


def _args(**kw):
    base = dict(url=None, demo=False, no_open=False, port=8765)
    base.update(kw)
    return SimpleNamespace(**base)


@pytest.mark.parametrize("mode", ["window", "browser"])
def test_claim_with_the_lock_goes_ahead_without_waiting(monkeypatch, mode):
    claim, clock, seen, taken, printed = _claim(monkeypatch, _args(), lock=True, probes=[])
    assert claim(_args(), mode) is None
    assert taken == [REPO] and not clock.sleeps and not seen and not printed


@pytest.mark.parametrize("kw", [dict(url="https://example.invalid/live"), dict(demo=True), dict(no_open=True)])
def test_claim_leaves_link_demo_and_no_open_launches_alone(monkeypatch, kw):
    """这几种启动不拿锁、不等：就算锁被别人拿着也照旧往下走。"""
    claim, clock, seen, taken, printed = _claim(monkeypatch, _args(**kw), lock=False, probes=[])
    assert claim(_args(**kw), "window") is None
    assert not taken and not clock.sleeps and not seen and not printed


def test_claim_without_the_lock_waits_for_the_other_one_to_start_listening(monkeypatch):
    other = _found()
    claim, clock, seen, taken, printed = _claim(monkeypatch, _args(), lock=False, probes=[None, None, other])
    assert claim(_args(), "window") is other
    assert seen == [8765, 8765, 8765] and clock.sleeps == [instance.WAIT_STEP] * 3 and not printed


def test_claim_gives_up_after_fifteen_seconds_with_one_line_and_exit_code_zero(monkeypatch):
    claim, clock, seen, taken, printed = _claim(monkeypatch, _args(), lock=False, probes=[None])
    with pytest.raises(SystemExit) as exit_info:
        claim(_args(), "window")
    assert exit_info.value.code == 0
    assert printed == [i18n.text(instance.STARTING_TEXT, i18n.ZH)]
    assert 14.5 <= sum(clock.sleeps) <= 15.5 and instance.WAIT_SECONDS == 15 and instance.WAIT_STEP == 0.5


def test_claim_takes_over_when_the_lock_holder_vanished_before_listening(monkeypatch):
    """先拿锁的那一份没开始监听就没了：等的这一份再试锁，拿到就自己起，不打字也不退出。"""
    claim, clock, seen, taken, printed = _claim(monkeypatch, _args(), lock=[False, True], probes=[None])
    assert claim(_args(), "window") is None
    assert not printed and len(taken) == 2 and len(clock.sleeps) == 1
