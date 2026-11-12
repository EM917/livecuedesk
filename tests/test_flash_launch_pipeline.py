"""「打开闪购助手」的内置拉起（app/pipeline_flash.py，0.21.0）：本程序文件夹里有 flash/launcher.mjs 就有按钮；点了以后
先读 /status、再拉起它的后台、等它应答、起来以后再看一会儿；浮层里说哪一句。

钉着的底线：
- 没有 flash/ 时行为和 0.20.0 一样（照旧 open -a）；控制端口不在 8765–8774 的那一份、不是 macOS、演示模式都不认 flash/；
- 只在人点那一下拉起：启动（attach）、轮询、打开浮层时再找都不拉起；没带 Origin 的本机进程发来的不拉起；
- 任何时候最多一份后台：/status 有应答（不管像不像闪购助手）就不拉；连不上要读两次；自己拉起的进程还在、
  或记下的进程号还是它，也不拉，只等；
- 只拉起、绝不结束它：假进程对象上除了 poll 以外的方法一碰就记账，账一直是空的；
- 拉起出什么错都只是浮层里的一句话。

**绝不起真的 Node、真的后台、专用 Chrome**：找 Node、起进程、查记下的进程号、记进程号全部换成记账的替身；读 /status
换成按剧本交结果的假函数（没注入时走的也是 tests/conftest.py 换过的、没人听的地址）；等待换成拨钟的假 sleep。
tmp_path 里那个 launcher.mjs 是空文件，只用来「在不在」，从不执行。
"""
import ast
import asyncio
import re
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

from app import flash_sale as fs
from app import i18n, pipeline_flash
from app.i18n import CJK
from app.server import CONTROL_SOURCE
from tests.i18n_rules import EN_CAUSAL, EN_LABELS, ZH_CAUSAL, ZH_LABELS
from tests.test_flash_find import attach, fake_fetch, find, not_found_line
from tests.test_pipeline_flash import FakeExec, bare_pipeline, click, full_pipeline, installed_app, out_lines, sample

ROOT = Path(__file__).resolve().parent.parent
APP = "Flash Sale Helper.app"
UNREACH = ("unreachable", None)
OK = ("ok", sample("idle"))
WHERE = "127.0.0.1:9"                      # tests/conftest.py 换过的状态地址（没人听）
WATCH = pipeline_flash._LAUNCH_WATCH_SEC   # 起来以后再看这么多秒

# 浮层里的六句（和 app/pipeline_flash.py、docs/i18n-style.md 一字不差）
OPENING = ("正在打开闪购助手…", "Opening Flash Sale Helper…")
OPENED = ("闪购助手已打开。", "Flash Sale Helper is open.")
ALREADY = ("闪购助手已经开着，没有再打开一次。刚退出专用 Chrome 的话，等几秒再点。",
           "Flash Sale Helper is already open. It wasn’t opened again. "
           "If you just quit the dedicated Chrome, wait a few seconds, then click again.")
UNREADABLE = ("闪购助手现在读不到状态，所以没有再打开一次。过几秒再看；一直这样的话，在专用 Chrome 里按 ⌘Q 退出，再点一次。",
              "Flash Sale Helper’s status can’t be read right now, so it wasn’t opened again. "
              "Check again in a few seconds. If it stays this way, press ⌘Q in the dedicated Chrome "
              "to quit it, then click again.")
SILENT = ("闪购助手的后台还开着，但没有回应。在专用 Chrome 里按 ⌘Q 退出，等几秒，再点一次「打开闪购助手」。",
          "Flash Sale Helper’s background process is still open, but it isn’t responding. "
          "Press ⌘Q in the dedicated Chrome to quit it, wait a few seconds, "
          "then click Open Flash Sale Helper again.")
FAILED = ("闪购助手没能打开，字幕和翻译不受影响。可以再点一次「打开闪购助手」；还是打不开的话，"
          "先用回退文件夹里的入口单独打开闪购助手。",
          "Flash Sale Helper didn’t open. Captions and translation aren’t affected. "
          "Click Open Flash Sale Helper to try again. If it still doesn’t open, "
          "open Flash Sale Helper on its own from the shortcut in the fallback folder.")


class FakeProc:
    """假的进程对象：只有 pid 和 poll。poll 交出 rc（None = 还在）；script 不空时每次 poll 先换成剧本里的下一个。
    别的方法（结束它的那几个也在内）一碰就记进 calls：用例断言 calls 一直是空的。"""

    def __init__(self, rc=None, pid=4242, script=()):
        self.pid, self.rc = pid, rc
        self.script = list(script)
        self.polls = 0
        self.calls = []

    def poll(self):
        self.polls += 1
        if self.script:
            self.rc = self.script.pop(0)
        return self.rc

    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)

        def record(*args, **kwargs):
            self.calls.append(name)
        return record


def flash_folder(tmp_path, monkeypatch):
    """tmp_path 里放一个 flash/launcher.mjs（空文件），把 flash_sale.launcher_dir 指过去 → 那个文件的路径。"""
    folder = tmp_path / "flash"
    folder.mkdir(exist_ok=True)
    launcher = folder / "launcher.mjs"
    launcher.write_text("", encoding="utf-8")
    monkeypatch.setattr(fs, "launcher_dir", lambda: folder)
    return launcher


def launching(tmp_path, monkeypatch, steps, proc=None):
    """接上了、flash/ 里有后台的 Pipeline，外加一本账 t：
    - 读 /status 按顺序交出 steps（用完以后一直交最后一个），t.fetched 记次数；
    - 单调时钟 t.clock 手拨；等待换成假 sleep：记进 t.sleeps、把钟拨快；
    - 找 Node 交回 /fake/node；起进程记进 t.started（argv、环境），交回 t.proc；记下的进程号查不到；
      记进程号记进 t.written。
    凡是会走到 find_launcher 的都显式给平台（darwin），不靠本机是 macOS。"""
    p = bare_pipeline()
    p.server.port = 8765                       # 只拿来认「是不是装好的那一份」，不监听
    p._flash_platform = "darwin"
    p._flash_launcher = flash_folder(tmp_path, monkeypatch)
    p._flash_on = True
    t = SimpleNamespace(launcher=p._flash_launcher, clock={"mono": 500.0}, steps=list(steps), fetched=[],
                        sleeps=[], started=[], written=[], proc=proc if proc is not None else FakeProc())

    async def fetch(url):
        t.fetched.append(url)
        return t.steps.pop(0) if len(t.steps) > 1 else t.steps[0]

    async def sleep(sec):
        t.sleeps.append(sec)
        t.clock["mono"] += sec

    def start(argv, env):
        t.started.append((list(argv), dict(env)))
        return t.proc

    def write(pid, launcher):
        t.written.append((pid, launcher))
        return True

    p._flash_fetch = fetch
    p._flash_mono = lambda: t.clock["mono"]
    p._flash_launch_sleep = sleep
    p._flash_find_node = lambda: ("/fake/node", None)
    p._flash_start_launcher = start
    p._flash_recorded = lambda: None
    p._flash_write_record = write
    return p, t


def said(p):
    """发过的 notice（按先后），每条是 (中文, 英文)。全部写在闪购浮层里（where=flash），英文里没有中文。"""
    out = []
    for notice in p.server.of_type("notice"):
        assert notice["where"] == "flash"
        with i18n.use("en"):
            en = i18n.render(notice)["text"]
        assert not CJK.search(en)
        out.append((str(notice["text"]), en))
    return out


def never_fetch(p):
    async def boom(url):
        raise AssertionError("这里不该读 /status")
    p._flash_fetch = boom


# ---- 有 flash/ 就有按钮；什么时候不认它 -----------------------------------------------------------

def test_flash_folder_alone_gives_the_button_without_asking_9334(tmp_path, monkeypatch, capsys):
    """没有 .app、/status 上也没人：本程序文件夹里有 flash/launcher.mjs 就有按钮和「打开闪购助手」。启动时只看文件在不在：
    不读那一次 /status、不打「没找到」，更不拉起。"""
    launcher = flash_folder(tmp_path, monkeypatch)
    p = bare_pipeline()
    p.server.port = 8765
    p._flash_fetch = fetch = fake_fetch(UNREACH)
    started = []
    p._flash_start_launcher = lambda argv, env: started.append(argv)
    attach(p, [tmp_path / "nope" / APP])
    assert p._flash_on and p._flash_launcher == launcher and p._flash_app is None
    assert p.server.config["flash_sale"] == dict(fs.empty_state("checking"), app_found=True)
    assert out_lines(capsys) == [
        "[信息] 闪购助手：本程序文件夹里有它的后台（{}），开始查看 {} 的状态".format(launcher, WHERE)]
    assert fetch.calls == [] and started == [] and p._flash_proc is None and not p._flash_opening


def test_with_both_the_flash_folder_and_an_app_the_folder_is_what_gets_reported(tmp_path, monkeypatch, capsys):
    launcher = flash_folder(tmp_path, monkeypatch)
    app = installed_app(tmp_path)
    p = bare_pipeline()
    p.server.port = 8774
    attach(p, [app])
    assert p._flash_launcher == launcher and p._flash_app == app
    assert out_lines(capsys) == [
        "[信息] 闪购助手：本程序文件夹里有它的后台（{}），开始查看 {} 的状态".format(launcher, WHERE)]


@pytest.mark.parametrize("port", [0, 8764, 8775, 8790])
def test_a_copy_on_another_port_ignores_the_flash_folder(port, tmp_path, monkeypatch, capsys):
    """控制端口不在 8765–8774 的那一份（开发副本、测试副本）：当没有 flash/，和 0.20.0 一样（没有 .app、/status 上
    也没人就没有按钮）。终端先说这一份不拉起，再是原来的「没找到」。"""
    flash_folder(tmp_path, monkeypatch)
    p = bare_pipeline()
    p.server.port = port
    p._flash_fetch = fake_fetch(UNREACH)
    gone = tmp_path / "nope" / APP
    attach(p, [gone])
    assert "flash_sale" not in p.server.config and not p._flash_on and p._flash_launcher is None
    assert out_lines(capsys) == [
        "[信息] 闪购助手：控制端口 {} 不在 8765–8774 里，这一份不拉起它的后台".format(port), not_found_line(gone)]
    assert p.handle_control({"type": "open_flash_helper"}) is None and not p._bg_tasks


def test_a_copy_on_another_port_still_opens_an_installed_app_the_old_way(tmp_path, monkeypatch, capsys):
    flash_folder(tmp_path, monkeypatch)
    app = installed_app(tmp_path)
    p = bare_pipeline()
    p.server.port = 8790
    started = []
    p._flash_start_launcher = lambda argv, env: started.append(argv)
    p._flash_exec = exe = FakeExec(rc=0)
    attach(p, [app])
    assert p._flash_launcher is None and p._flash_app == app
    never_fetch(p)
    click(p)
    assert [list(a) for a, _k in exe.calls] == [["open", "-a", str(app)]] and started == []
    assert out_lines(capsys) == [
        "[信息] 闪购助手：控制端口 8790 不在 8765–8774 里，这一份不拉起它的后台",
        "[信息] 闪购助手：已装，开始查看 {} 的状态".format(WHERE),
        "[信息] 闪购助手：执行 open -a {}".format(app)]


@pytest.mark.parametrize("platform", ["linux", "win32"])
def test_off_macos_the_flash_folder_means_nothing(platform, tmp_path, monkeypatch, capsys):
    flash_folder(tmp_path, monkeypatch)
    p = bare_pipeline()
    p.server.port = 8765
    asyncio.run(p.attach_flash_sale(platform=platform, candidates=[installed_app(tmp_path)]))
    assert "flash_sale" not in p.server.config and p._flash_task is None and p._flash_launcher is None
    assert out_lines(capsys) == []


def test_demo_mode_and_construction_never_look_for_the_flash_folder(tmp_path, monkeypatch):
    """构造 Pipeline（真的构造函数）不找 flash/（找只在 attach_flash_sale 里；演示模式根本不调它，见 tests/test_pipeline_flash.py
    里读 main.py 语法树的那一条）。没接上的 Pipeline 收到「打开」什么都不做，哪怕 flash/ 就在那里。"""
    flash_folder(tmp_path, monkeypatch)
    looked = []
    real = fs.find_launcher
    monkeypatch.setattr(fs, "find_launcher", lambda *a, **k: looked.append(1) or real(*a, **k))
    p = full_pipeline(monkeypatch, tmp_path)           # 走真的 Pipeline.__init__
    assert looked == [] and p._flash_launcher is None and p._flash_proc is None
    assert p.handle_control({"type": "open_flash_helper"}) is None
    assert looked == [] and not p._bg_tasks and not p._flash_opening


# ---- 点「打开闪购助手」：拉起、等它应答 -----------------------------------------------------------

def test_a_click_starts_the_launcher_once_and_waits_for_9334(tmp_path, monkeypatch, capsys):
    """连不上（读两次）→「正在打开…」→ 找 Node → 起进程之前再读一次 → 拉起一次 → 每秒读一次，有应答 →「已打开」。
    argv 只有 Node 和 launcher 的完整路径；环境里没有 FSA_ 开头的变量；进程号连同 launcher 的路径记下来。"""
    monkeypatch.setenv("FSA_X", "1")
    monkeypatch.setenv("FSA_ANYTHING", "1")
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK])
    click(p)
    (argv, env), = t.started
    assert argv == ["/fake/node", str(t.launcher)]
    assert not [key for key in env if key.startswith("FSA_")] and env
    assert t.written == [(4242, t.launcher)]
    assert said(p) == [OPENING, OPENED]
    assert len(t.fetched) == 4
    # 连不上以后隔 1 秒再读一次；拉起以后等了 1 秒就有应答；之后再看这个进程 WATCH 秒（每秒 poll 一次）
    assert t.sleeps == [fs.LAUNCH_POLL_SEC] * (2 + WATCH) and fs.LAUNCH_POLL_SEC == 1
    assert p._flash_proc is t.proc and t.proc.calls == [] and t.proc.polls == 1 + WATCH
    # 有应答的那一刻（钟拨了 2 秒）起一阵每 3 秒查一次，并马上查一次
    assert p._flash_boost_until == 502.0 + fs.BOOST_SEC and p._flash_wake_ev.is_set()
    assert not p._flash_opening
    assert out_lines(capsys) == [
        "[信息] 闪购助手：拉起后台 /fake/node {}".format(t.launcher),
        "[信息] 闪购助手：后台已拉起，进程号 4242"]


def test_a_pid_that_could_not_be_recorded_is_said_in_the_terminal_only(tmp_path, monkeypatch, capsys):
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK])
    p._flash_write_record = lambda pid, launcher: False
    click(p)
    assert said(p) == [OPENING, OPENED] and len(t.started) == 1
    assert out_lines(capsys)[-1] == "[信息] 闪购助手：后台已拉起，进程号 4242（没能记下进程号）"


@pytest.mark.parametrize("lead", [[], [UNREACH]])
def test_a_helper_already_answering_is_never_started_twice(lead, tmp_path, monkeypatch, capsys):
    """/status 有应答、像闪购助手的回话：不拉，说「已经开着」。第一次读连不上、隔 1 秒那一次有应答也一样。"""
    p, t = launching(tmp_path, monkeypatch, lead + [OK])
    click(p)
    assert t.started == [] and t.written == [] and p._flash_proc is None
    assert said(p) == [ALREADY]
    assert t.sleeps == [1] * len(lead) and len(t.fetched) == len(lead) + 1
    assert p._flash_boost_until is not None and p._flash_wake_ev.is_set() and not p._flash_opening
    assert out_lines(capsys) == ["[信息] 闪购助手：{} 上已经有闪购助手在应答，不再拉起".format(WHERE)]


@pytest.mark.parametrize("lead", [[], [UNREACH]])
@pytest.mark.parametrize("answer, detail", [
    (("bad_response", "json"), "json"),
    (("bad_response", "no_answer"), "no_answer"),
    (("bad_response", "http_500"), "http_500"),
    (("ok", dict(sample("idle"), schema=2)), "schema"),
    (("ok", dict(sample("idle"), page="somewhere")), "page"),
    (("ok", [1]), "not_ok"),
])
def test_something_answering_that_cannot_be_read_is_not_started_over(lead, answer, detail, tmp_path, monkeypatch, capsys):
    """有东西应答但读不出闪购助手的状态：也不拉（只有连不上才往下走），说「读不到状态」。哪一种只进终端。"""
    p, t = launching(tmp_path, monkeypatch, lead + [answer])
    click(p)
    assert t.started == [] and p._flash_proc is None
    assert said(p) == [UNREADABLE]
    assert out_lines(capsys) == [
        "[警告] 闪购助手：{} 上有东西在应答，但读不出闪购助手的状态（{}），没有拉起".format(WHERE, detail)]


def test_an_answer_that_shows_up_while_node_is_being_found_stops_the_launch(tmp_path, monkeypatch, capsys):
    """找 Node 可能要十几秒：起进程之前再读一次，这期间有了应答就不拉。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, OK])
    click(p)
    assert t.started == [] and p._flash_proc is None
    assert said(p) == [OPENING, ALREADY]
    assert out_lines(capsys) == ["[信息] 闪购助手：{} 上已经有闪购助手在应答，不再拉起".format(WHERE)]


@pytest.mark.parametrize("why, line", [
    ("missing", "没找到 Node"), ("too_old", "Node 的版本低于 22"), ("no_version", "读不出 Node 的版本"),
    ("something_new", "something_new"),
])
def test_no_node_says_so_in_plain_words(why, line, tmp_path, monkeypatch, capsys):
    p, t = launching(tmp_path, monkeypatch, [UNREACH])
    p._flash_find_node = lambda: (None, why)
    click(p)
    assert t.started == [] and p._flash_proc is None and not p._flash_opening
    assert said(p) == [OPENING, FAILED]
    assert len(t.fetched) == 2                                     # 没有 Node 就不用再读第三次
    assert out_lines(capsys) == ["[警告] 闪购助手：没有拉起后台：" + line]


def test_without_an_injected_finder_the_real_one_is_the_conftest_stub(tmp_path, monkeypatch, capsys):
    """不注入找 Node 的函数：调用那一刻取 flash_sale.find_node，测试里是 tests/conftest.py 换上的「什么都找不到」。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH])
    p._flash_find_node = None
    click(p)
    assert t.started == [] and said(p) == [OPENING, FAILED]
    assert out_lines(capsys) == ["[警告] 闪购助手：没有拉起后台：没找到 Node"]


def cannot_start(argv, env):
    raise OSError(8, "x")


@pytest.mark.parametrize("starter, name", [
    (cannot_start, "OSError"),
    (None, "RuntimeError"),                    # 不注入：flash_sale.spawn_launcher 在 pytest 里直接拒绝，绝不真的起
])
def test_a_launcher_that_cannot_be_started_is_one_notice(starter, name, tmp_path, monkeypatch, capsys):
    p, t = launching(tmp_path, monkeypatch, [UNREACH])
    p._flash_start_launcher = starter
    click(p)
    assert said(p) == [OPENING, FAILED]
    assert p._flash_proc is None and not p._flash_opening and t.written == []
    assert out_lines(capsys)[-1] == "[警告] 闪购助手：拉起后台时出错（{}）".format(name)


@pytest.mark.parametrize("rc", [1, -9])
def test_a_launcher_that_exits_while_9334_stays_closed_fails_at_once(rc, tmp_path, monkeypatch, capsys):
    """拉起的进程以非 0 退出了、/status 还是连不上：不用等到点，说「没能打开」（进程不在了，再点一次会重新拉）。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH], proc=FakeProc(rc=rc))
    click(p)
    assert len(t.started) == 1 and t.sleeps == [1, 1]
    assert said(p) == [OPENING, FAILED] and t.proc.calls == []
    assert out_lines(capsys)[-1] == "[警告] 闪购助手：后台退出了（返回码 {}），{} 还是连不上".format(rc, WHERE)


def test_a_launcher_that_exits_cleanly_while_9334_stays_closed_is_told_how_to_quit(tmp_path, monkeypatch, capsys):
    """拉起的进程自己以 0 退出、/status 一直连不上：不说「没能打开」（那一句让人再点一次、用回退入口，这时多半还是
    同样的结果），说的是在专用 Chrome 里按 ⌘Q 那一句。再点一次照样会重新拉（进程已经不在了）。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH], proc=FakeProc(rc=0))
    click(p)
    assert len(t.started) == 1 and t.sleeps == [1, 1]
    assert said(p) == [OPENING, SILENT] and t.proc.calls == [] and not p._flash_opening
    assert out_lines(capsys)[-2:] == [
        "[警告] 闪购助手：后台退出了（返回码 0），{} 还是连不上".format(WHERE),
        "[警告] 闪购助手：拉起的后台（进程号 4242）是自己以返回码 0 退出的，{} 一直连不上".format(WHERE)]
    click(p)
    assert len(t.started) == 2 and said(p) == [OPENING, SILENT, OPENING, SILENT]


def test_a_launcher_from_an_earlier_click_that_exits_cleanly_is_a_plain_failure(tmp_path, monkeypatch, capsys):
    """以前拉起、这次只是在等它应答的那个进程以 0 退出了（比如人刚照「按 ⌘Q」那一句做完，它过几秒才退）：不再说
    「后台还开着」，说「没能打开」；再点一次会重新拉。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH])
    p._flash_proc = old = FakeProc(script=[None, 0], pid=1111)
    click(p)
    assert t.started == [] and said(p) == [OPENING, FAILED] and old.calls == []
    assert out_lines(capsys)[-1] == "[警告] 闪购助手：后台退出了（返回码 0），{} 还是连不上".format(WHERE)
    click(p)
    assert len(t.started) == 1 and p._flash_proc is t.proc


def test_a_launcher_that_stays_up_but_never_answers_is_told_how_to_quit(tmp_path, monkeypatch, capsys):
    """拉起的进程还在，等满 LAUNCH_WAIT_SEC 秒 /status 也没有应答：再点也不会再拉一份，所以说的是「还开着，但没有回应」
    和怎么让它退出。再点一次：不拉第二份，等，还是那一句。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH])
    click(p)
    assert len(t.started) == 1
    assert t.sleeps == [1] * (1 + fs.LAUNCH_WAIT_SEC)
    assert said(p) == [OPENING, SILENT] and not p._flash_opening
    assert out_lines(capsys)[-2:] == [
        "[警告] 闪购助手：等了 {} 秒，{} 还是连不上".format(fs.LAUNCH_WAIT_SEC, WHERE),
        "[警告] 闪购助手：后台（进程号 4242）还在，但 {} 一直连不上".format(WHERE)]
    click(p)
    assert len(t.started) == 1 and t.written == [(4242, t.launcher)]
    assert said(p) == [OPENING, SILENT, OPENING, SILENT] and t.proc.calls == []
    assert out_lines(capsys)[0] == "[信息] 闪购助手：上次拉起的后台（进程号 4242）还在，不再拉一次，等 {} 应答".format(WHERE)


def test_exiting_cleanly_while_another_one_answers_is_not_a_failure(tmp_path, monkeypatch, capsys):
    """看的是 /status 有没有应答，不是这个进程的退出码：它返回 0 退出了、/status 有应答，算起来了。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK], proc=FakeProc(rc=0))
    click(p)
    assert said(p) == [OPENING, OPENED]
    assert t.sleeps == [1, 1, 1]                       # 起来以后看第一眼它已经正常退出：不再看
    assert p._flash_proc is None and t.proc.calls == []
    assert out_lines(capsys)[-1] == "[信息] 闪购助手：后台已拉起，进程号 4242"


def test_a_double_click_starts_only_one(tmp_path, monkeypatch):
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK])
    gate = {}
    scripted = p._flash_fetch

    async def held(url):
        await gate["ev"].wait()
        return await scripted(url)
    p._flash_fetch = held

    async def go():
        gate["ev"] = asyncio.Event()
        assert p.handle_control({"type": "open_flash_helper"}) is None
        await asyncio.sleep(0.01)
        assert p._flash_opening
        assert p.handle_control({"type": "open_flash_helper"}) is None
        assert len(p._bg_tasks) == 1
        gate["ev"].set()
        await asyncio.gather(*list(p._bg_tasks))

    asyncio.run(go())
    assert len(t.started) == 1 and not p._flash_opening
    assert said(p) == [OPENING, OPENED]


def test_a_click_while_a_launch_is_waiting_repeats_the_progress_sentence(tmp_path, monkeypatch):
    """等后台应答的那几十秒里控制页再点一次：页面每点一次都先清掉浮层里那一句（web/app.js），所以把「正在打开…」
    再发一遍，不拉第二份。没带 Origin 的本机进程这时发来的，什么都不发。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, UNREACH, OK])
    gate = {}
    scripted = p._flash_launch_sleep

    async def held(sec):
        if t.started and not gate["go_on"].is_set():       # 已经拉起、在等它应答的第一秒
            gate["waiting"].set()
            await gate["go_on"].wait()
        await scripted(sec)
    p._flash_launch_sleep = held

    async def go():
        gate["go_on"], gate["waiting"] = asyncio.Event(), asyncio.Event()
        assert p.handle_control({"type": "open_flash_helper"}) is None
        await gate["waiting"].wait()
        assert p._flash_opening and said(p) == [OPENING]
        token = CONTROL_SOURCE.set("local")
        try:
            assert p.handle_control({"type": "open_flash_helper"}) is None
        finally:
            CONTROL_SOURCE.reset(token)
        await asyncio.sleep(0.01)
        assert said(p) == [OPENING]
        assert p.handle_control({"type": "open_flash_helper"}) is None
        await asyncio.sleep(0.01)                           # 让补发的那一句发出去
        assert said(p) == [OPENING, OPENING]
        gate["go_on"].set()
        await asyncio.gather(*list(p._bg_tasks))

    asyncio.run(go())
    assert len(t.started) == 1 and not p._flash_opening and p._flash_launch_said is None
    assert said(p) == [OPENING, OPENING, OPENED]


def test_a_click_just_as_the_answer_arrives_does_not_put_the_progress_sentence_after_the_result(tmp_path, monkeypatch):
    """点击和「有应答了」落在事件循环同一轮：补发是另起的任务，轮到它时结果已经要出来了，它就什么都不发。
    不然浮层里最后留下的是「正在打开…」，结果那一句被盖掉。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK])
    scripted = p._flash_fetch
    seen = []

    async def fetch(url):
        seen.append(url)
        if len(seen) == 4:                                  # 等应答的那一次，交出「有应答」之前
            assert p.handle_control({"type": "open_flash_helper"}) is None
        return await scripted(url)
    p._flash_fetch = fetch
    click(p)
    assert len(seen) == 4 and len(t.started) == 1
    assert said(p) == [OPENING, OPENED]


def test_a_click_while_the_result_is_going_out_adds_nothing_after_it(tmp_path, monkeypatch):
    """结果那一句正在发的时候又点了一次：不再补进度句（它会排到结果后面）。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK])
    real = p.server.broadcast

    async def broadcast(msg):
        result = msg.get("type") == "notice" and str(msg.get("text")) == OPENED[0]
        if result:
            assert p.handle_control({"type": "open_flash_helper"}) is None
        await real(msg)
        if result:                                          # 页面连着时逐个发送会让出事件循环：这里也让两步
            await asyncio.sleep(0)
            await asyncio.sleep(0)
    monkeypatch.setattr(p.server, "broadcast", broadcast)
    click(p)
    assert said(p) == [OPENING, OPENED] and len(t.started) == 1


def test_finding_node_and_reading_the_recorded_pid_run_off_the_event_loop(tmp_path, monkeypatch):
    """找 Node、查记下的进程号会起子进程、最坏要十几秒：得放进线程里跑（run_in_executor），不能卡住字幕和翻译所在的事件循环。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK])
    idents = {}
    scripted = p._flash_fetch

    async def fetch(url):
        idents.setdefault("loop", set()).add(threading.get_ident())
        return await scripted(url)

    def find_node():
        idents.setdefault("find_node", set()).add(threading.get_ident())
        return "/fake/node", None

    def recorded():
        idents.setdefault("recorded", set()).add(threading.get_ident())
        return None
    p._flash_fetch = fetch
    p._flash_find_node = find_node
    p._flash_recorded = recorded
    click(p)
    assert len(idents["loop"]) == 1 and idents.keys() == {"loop", "find_node", "recorded"}
    (loop_thread,) = idents["loop"]
    assert loop_thread not in idents["find_node"] and loop_thread not in idents["recorded"]
    assert said(p) == [OPENING, OPENED]


def test_a_launcher_we_started_and_still_alive_is_not_started_again(tmp_path, monkeypatch, capsys):
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, OK])
    p._flash_proc = proc = FakeProc()
    click(p)
    assert t.started == [] and t.written == [] and p._flash_proc is proc and proc.calls == []
    assert said(p) == [OPENING, OPENED]
    assert out_lines(capsys) == [
        "[信息] 闪购助手：上次拉起的后台（进程号 4242）还在，不再拉一次，等 {} 应答".format(WHERE)]


def test_a_launcher_we_started_that_has_exited_is_replaced(tmp_path, monkeypatch, capsys):
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK])
    p._flash_proc = old = FakeProc(rc=0, pid=1111)
    click(p)
    assert len(t.started) == 1 and p._flash_proc is t.proc and old.calls == []
    assert said(p) == [OPENING, OPENED]


@pytest.mark.parametrize("steps, later, texts, tail", [
    ([UNREACH, UNREACH, OK], 777, [OPENING, OPENED], None),
    ([UNREACH], 777, [OPENING, SILENT], "[警告] 闪购助手：后台（进程号 777）还在，但 {} 一直连不上".format(WHERE)),
    ([UNREACH], None, [OPENING, FAILED], "[警告] 闪购助手：等了 {} 秒，{} 还是连不上".format(fs.LAUNCH_WAIT_SEC, WHERE)),
])
def test_a_recorded_launcher_still_alive_is_not_started_again(steps, later, texts, tail, tmp_path, monkeypatch, capsys):
    """上次记下的进程号还是它（本程序重开以后手里没有进程对象）：不拉，只等它应答。等到点还没有应答：那时它还在说
    「还开着，但没有回应」，不在了说「没能打开」。"""
    p, t = launching(tmp_path, monkeypatch, steps)
    answers = [777, later]
    p._flash_recorded = lambda: answers.pop(0)
    click(p)
    assert t.started == [] and t.written == [] and p._flash_proc is None
    assert said(p) == texts
    lines = out_lines(capsys)
    assert lines[0] == "[信息] 闪购助手：上次拉起的后台（进程号 777）还在，不再拉一次，等 {} 应答".format(WHERE)
    if tail is None:
        assert len(lines) == 1 and t.sleeps == [1, 1]            # 没有进程对象：起来以后也没有可看的
    else:
        assert lines[-1] == tail and t.sleeps == [1] * (1 + fs.LAUNCH_WAIT_SEC)


def test_a_local_script_cannot_launch(tmp_path, monkeypatch, capsys):
    """没带 Origin 的本机进程（app/server.py 的 CONTROL_SOURCE 是 local）发来的「打开」：有 flash/ 时不拉起，终端一行。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH])
    source = CONTROL_SOURCE.set("local")
    try:
        assert p.handle_control({"type": "open_flash_helper"}) is None
    finally:
        CONTROL_SOURCE.reset(source)
    assert not p._bg_tasks and not p._flash_opening
    assert t.started == [] and t.fetched == [] and p.server.sent == []
    assert out_lines(capsys) == ["[信息] 闪购助手：没带 Origin 的本机进程发来的「打开」不拉起后台，要在控制页上点"]


def test_the_flash_folder_wins_over_an_installed_app(tmp_path, monkeypatch):
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK])
    p._flash_app = installed_app(tmp_path)
    p._flash_exec = exe = FakeExec(rc=0)
    click(p)
    assert exe.calls == [] and len(t.started) == 1


@pytest.mark.parametrize("source", ["page", "local"])
def test_without_the_flash_folder_open_a_is_used_as_before(source, tmp_path, monkeypatch, capsys):
    """没有 flash/：和 0.20.0 一样 open -a 那个 .app，不读 /status、不说「正在打开」；没带 Origin 的本机进程发来的也照旧。"""
    p, t = launching(tmp_path, monkeypatch, [UNREACH])
    p._flash_launcher = None
    p._flash_app = app = installed_app(tmp_path)
    p._flash_exec = exe = FakeExec(rc=0)
    held = CONTROL_SOURCE.set(source)
    try:
        click(p)
    finally:
        CONTROL_SOURCE.reset(held)
    assert [list(a) for a, _k in exe.calls] == [["open", "-a", str(app)]]
    assert t.started == [] and t.fetched == [] and p.server.sent == []
    assert out_lines(capsys) == ["[信息] 闪购助手：执行 open -a {}".format(app)]


def test_the_page_cannot_put_anything_into_the_launch(tmp_path, monkeypatch):
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK])
    click(p, {"type": "open_flash_helper", "argv": ["rm", "-rf", "/"], "path": "/bin/sh", "node": "/bin/sh",
              "launcher": "/tmp/x.mjs", "env": {"FSA_X": "1"}, "cwd": "/"})
    (argv, env), = t.started
    assert argv == ["/fake/node", str(t.launcher)] and "FSA_X" not in env


# ---- 起来以后再看一会儿 -------------------------------------------------------------------------

def test_a_launcher_that_answers_and_then_exits_with_an_error_gets_the_failure_notice(tmp_path, monkeypatch, capsys):
    """/status 先有应答（「已打开」），之后这个进程以 1 退出、/status 又连不上了：补一句「没能打开」。"""
    proc = FakeProc(script=[None, None, 1])
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK, UNREACH], proc=proc)
    click(p)
    assert len(t.started) == 1
    assert said(p) == [OPENING, OPENED, FAILED]
    assert t.sleeps == [1, 1, 1, 1] and len(t.fetched) == 5
    assert p._flash_proc is None and proc.calls == [] and not p._flash_opening
    assert out_lines(capsys)[-1] == "[警告] 闪购助手：后台起来以后又退出了（返回码 1），{} 又连不上了".format(WHERE)


@pytest.mark.parametrize("script, steps", [
    ([None, None, 1], [UNREACH, UNREACH, UNREACH, OK, OK]),          # 以 1 退出，但 /status 还有应答
    ([None, None, 0], [UNREACH, UNREACH, UNREACH, OK, UNREACH]),     # 返回码 0
])
def test_after_it_is_up_only_an_error_exit_with_9334_gone_is_a_failure(script, steps, tmp_path, monkeypatch, capsys):
    proc = FakeProc(script=script)
    p, t = launching(tmp_path, monkeypatch, steps, proc=proc)
    click(p)
    assert said(p) == [OPENING, OPENED] and t.sleeps == [1, 1, 1, 1] and proc.calls == []
    assert out_lines(capsys)[-1] == "[信息] 闪购助手：后台已拉起，进程号 4242"


def test_the_watch_after_start_never_talks_over_a_launch_in_progress_or_a_newer_launcher(tmp_path, monkeypatch, capsys):
    p, t = launching(tmp_path, monkeypatch, [UNREACH])
    p._flash_proc = proc = FakeProc(rc=1)
    p._flash_opening = True                                # 正好又有一次拉起在进行：那一次自己会说结果
    asyncio.run(p._flash_watch_started(proc))
    assert said(p) == [] and proc.calls == []
    assert out_lines(capsys) == ["[警告] 闪购助手：后台起来以后又退出了（返回码 1），{} 又连不上了".format(WHERE)]
    p._flash_opening = False
    p._flash_proc = FakeProc()                             # 这期间又拉起了新的一个：不再看旧的
    old = FakeProc(rc=1)
    asyncio.run(p._flash_watch_started(old))
    assert old.polls == 0 and said(p) == [] and out_lines(capsys) == []


# ---- 回收；退出时不动它 -------------------------------------------------------------------------

def test_the_poll_reaps_a_launcher_that_has_exited_and_only_polls_it(tmp_path, monkeypatch):
    """每一跳轮询顺手 poll 一次：已经退出就回收、把引用清掉；还在就留着。只 poll。"""
    p, _t = launching(tmp_path, monkeypatch, [UNREACH])
    p._flash_proc = proc = FakeProc()
    asyncio.run(p._flash_tick())
    assert p._flash_proc is proc and proc.polls == 1
    proc.rc = 0
    asyncio.run(p._flash_tick())
    assert p._flash_proc is None and proc.polls == 2 and proc.calls == []
    asyncio.run(p._flash_tick())                           # 没有进程对象：照常
    assert proc.polls == 2


def test_a_poll_that_fails_on_the_process_object_still_checks_the_status(tmp_path, monkeypatch):
    p, t = launching(tmp_path, monkeypatch, [OK])

    class Broken(FakeProc):
        def poll(self):
            raise OSError(10, "no child")
    p._flash_proc = proc = Broken()
    asyncio.run(p._flash_tick())
    assert len(t.fetched) == 1 and p.server.config["flash_sale"]["conn"] == "ok" and p._flash_proc is proc


def test_stopping_the_poll_never_touches_the_launcher(tmp_path, monkeypatch):
    """本程序退出、关窗口时只停轮询（stop_flash_watch）：不 poll、不结束、不清引用。"""
    p, _t = launching(tmp_path, monkeypatch, [UNREACH])
    p._flash_proc = proc = FakeProc()
    p.stop_flash_watch()
    p.stop_flash_watch()
    assert proc.calls == [] and proc.polls == 0 and p._flash_proc is proc


def test_pipeline_code_never_ends_the_launcher():
    """只拉起、绝不结束：两个文件的全文（注释也算）里不分大小写都没有 kill、signal、terminate 这几个词；语法树里的属性名、
    变量名、字符串常量也一样（用子进程去结束它也拦得住）。"""
    word = re.compile(r"kill|signal|terminate", re.IGNORECASE)
    for name in ("pipeline_flash.py", "flash_sale.py"):
        src = (ROOT / "app" / name).read_text(encoding="utf-8")
        assert not word.search(src), (name, word.search(src).group(0))
        tree = ast.parse(src)
        used = {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)}
        used |= {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
        used |= {n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str)}
        assert not [u for u in used if word.search(u)], name


# ---- 打开浮层时再找 -----------------------------------------------------------------------------

def test_opening_the_panel_notices_the_flash_folder_coming_and_going(tmp_path, monkeypatch, capsys):
    """flash/ 是装完才放进去的、或者被挪走了：打开浮层（flash_find）时再看一次，不用重启。只看文件，不读 /status、不拉起。"""
    p = bare_pipeline()
    p.server.port = 8765
    p._flash_platform, p._flash_candidates = "darwin", [tmp_path / "nope" / APP]
    p._flash_on = True
    p._flash_base = fs.empty_state("unreachable")
    p._flash_last = p._flash_compose()
    assert p._flash_last["app_found"] is False
    never_fetch(p)
    started = []
    p._flash_start_launcher = lambda argv, env: started.append(argv)
    launcher = flash_folder(tmp_path, monkeypatch)
    find(p)
    assert p._flash_launcher == launcher and p.server.config["flash_sale"]["app_found"] is True
    assert p.server.of_type("flash_sale")[-1]["app_found"] is True
    assert out_lines(capsys) == ["[信息] 闪购助手：找到了它的后台 {}".format(launcher)]
    before = list(p.server.sent)
    find(p)                                                # 没变：不广播、不打印
    assert p.server.sent == before and out_lines(capsys) == []
    launcher.unlink()
    find(p)
    assert p._flash_launcher is None and p.server.of_type("flash_sale")[-1]["app_found"] is False
    assert out_lines(capsys) == ["[信息] 闪购助手：本程序文件夹里它的后台不在了（{}）".format(launcher)]
    assert started == [] and p._flash_proc is None


def test_with_the_flash_folder_there_a_vanished_app_changes_nothing_on_the_page(tmp_path, monkeypatch, capsys):
    launcher = flash_folder(tmp_path, monkeypatch)
    app = installed_app(tmp_path)
    p = bare_pipeline()
    p.server.port = 8765
    attach(p, [app])
    capsys.readouterr()
    before = list(p.server.sent)
    app.rmdir()
    find(p)
    assert p._flash_app is None and p._flash_launcher == launcher
    assert p.server.config["flash_sale"]["app_found"] is True and p.server.sent == before
    assert out_lines(capsys) == []


# ---- 出什么错都只影响闪购；终端两种语言一样；句子里没有技术词 -----------------------------------------

def test_an_error_while_reading_the_status_is_one_notice_and_never_escapes(tmp_path, monkeypatch, capsys):
    p, t = launching(tmp_path, monkeypatch, [UNREACH])

    async def boom(url):
        raise RuntimeError("x")
    p._flash_fetch = boom
    click(p)                                               # 任务里的异常要是漏出来，这里的 gather 就抛了
    assert said(p) == [FAILED] and t.started == [] and not p._flash_opening
    assert out_lines(capsys) == ["[警告] 闪购助手：拉起后台时出错（RuntimeError）"]


def test_a_notice_that_cannot_be_sent_never_escapes_either(tmp_path, monkeypatch, capsys):
    p, t = launching(tmp_path, monkeypatch, [UNREACH, UNREACH, UNREACH, OK], proc=FakeProc(rc=0))

    async def broken(msg):
        raise RuntimeError("x")
    monkeypatch.setattr(p.server, "broadcast", broken)
    click(p)
    assert len(t.started) == 1 and not p._flash_opening
    assert out_lines(capsys).count("[警告] 闪购助手：发提示出错（RuntimeError）") == 1      # 同一种只打一次


def test_launch_terminal_output_is_identical_in_both_ui_languages(tmp_path, monkeypatch, capsys):
    def one_run(lang):
        sent = []
        for steps, proc, node in (([UNREACH, UNREACH, UNREACH, OK, UNREACH], FakeProc(script=[None, 1]), "/fake/node"),
                                  ([UNREACH], FakeProc(), "/fake/node"),
                                  ([UNREACH], FakeProc(), None),
                                  ([("bad_response", "json")], FakeProc(), "/fake/node"),
                                  ([OK], FakeProc(), "/fake/node")):
            p, _t = launching(tmp_path, monkeypatch, steps, proc=proc)
            p._flash_find_node = lambda node=node: (node, None if node else "too_old")
            with i18n.use(lang):
                click(p)
            sent.append([m["type"] for m in p.server.sent])
        return capsys.readouterr().out.encode("utf-8"), sent

    zh_out, zh_sent = one_run("zh")
    en_out, en_sent = one_run("en")
    assert zh_out == en_out and zh_out
    assert zh_sent == en_sent and {t for run in zh_sent for t in run} == {"notice"}


def test_the_launch_sentences_use_one_name_and_no_technical_words():
    """新加的六句：一律叫「闪购助手」/ Flash Sale Helper；不出现 Node、端口号这类词（哪一种技术原因只进终端）；
    只写看到的和人能做的，不贴标签、不猜原因（第八条）。"""
    p = bare_pipeline()
    texts = [p._flash_opening_text(), p._flash_opened_text(), p._flash_already_text(), p._flash_unreadable_text(),
             p._flash_silent_text(), p._flash_launch_failure_text()]
    pairs = []
    for text in texts:
        with i18n.use("en"):
            pairs.append((str(text), i18n.text(text)))
    assert pairs == [OPENING, OPENED, ALREADY, UNREADABLE, SILENT, FAILED]
    for zh, en in pairs:
        assert "闪购助手" in zh and "Flash Sale Helper" in en
        assert not CJK.search(en)
        for word in ("Node", "node", "9334", "127.0.0.1", "端口", "launcher", "进程号"):
            assert word not in zh, (word, zh)
        for word in ("Node", "node", "9334", "127.0.0.1", " port", "launcher", "PID"):
            assert word not in en, (word, en)
        assert not (ZH_LABELS.search(zh) or ZH_CAUSAL.search(zh)), zh
        assert not (EN_LABELS.search(en) or EN_CAUSAL.search(en)), en
