"""闪购保护钱和直播的几条规矩里，没有别的测试钉着的那几条。

每条都调真代码、喂假状态（或读真的页面文件），不连真的 9334、不读真的密钥、不起真的进程；
违反了会红（做法见每条的说明）。已经有测试钉着的规矩不在这里重复。

第 3d、4、5 条（以及 5b、5c）是字样检查，挡不住存心绕的（拼字符串凑端口、换个解析器插 HTML）。它们扫 web/ 下的
文件，界面那两条线还在改：**最终的头上要再跑一遍这个文件**（尤其第 3d、4、5、5b、5c 条）。
"""
import ast
import asyncio
import builtins
import io
import json
import os
import re
import subprocess
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse

import pytest

from app import action_log, alert_notify, audit, window_attention
from app import flash_sale as fs
from app.pipeline import Pipeline
from tests.helpers import run
from tests.test_flash_guard_money import BookAudit
from tests.test_flash_launch_pipeline import UNREACH, launching
from tests.test_flash_launch_pipeline import OK as LAUNCH_OK
from tests.test_pipeline_flash_remind import Rig, stopped_run
from tests.test_pipeline_flash_remind import doc as remind_doc
from tests.test_pipeline_flash import (FAKE_TOKEN, REAL_CONTROL_TOKEN_PATH, FakePost, Script, bare_pipeline, click,
                                       control_pipeline, opening_pipeline, paused_doc, poll, press, results, run_watch, sample,
                                       FakeExec)

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
FIXTURES = ROOT / "tests" / "fixtures" / "flash_sale"
REAL_RECORD_PATH = fs.launch_record_path       # 导入时取：此刻还没被 tests/conftest.py 的夹具换掉


@pytest.fixture(autouse=True)
def start_gate_open(monkeypatch):
    """开始、继续在发布闸后面；这里测的不是闸，显式打开。"""
    monkeypatch.setattr(fs, "START_ENABLED", True)




# ---- 1. 轮询发现连不上，也不会自己再把闪购后台拉起来-------------------------------------
# 人在专用 Chrome 里按 ⌘Q 就是要它退出：只有人点「打开闪购助手」那一下才拉起。

async def _poll_while_down(p, t, tick=None):
    tick = tick or p._flash_tick
    for _ in range(6):
        await tick()
        t.clock["mono"] += fs.POLL_DOWN_SEC
    # 轮询里要是 _spawn 了拉起的任务，让出事件循环让它跑起来再断言（不然 asyncio.run 收尾时它没开跑就被取消，空过）
    for _ in range(5):
        await asyncio.sleep(0)
    if p._bg_tasks:
        await asyncio.gather(*list(p._bg_tasks), return_exceptions=True)
        await asyncio.sleep(0)


def _nothing_was_launched(p, t):
    assert len(t.fetched) == 6                                          # 六跳都真的查过 /status
    assert t.started == [] and t.written == []
    assert not p._flash_opening and p._flash_proc is None and not p._bg_tasks
    assert p.server.config["flash_sale"]["conn"] == "unreachable"      # 轮询确实看见了「连不上」


def test_polling_a_helper_that_is_down_never_launches_it(tmp_path, monkeypatch):
    p, t = launching(tmp_path, monkeypatch, [UNREACH])
    asyncio.run(_poll_while_down(p, t))
    _nothing_was_launched(p, t)


# ---- 2. 发控制指令、拉起后台，都不往闪购自己的数据目录里写东西-------------------------
# 只许读密钥一个文件；动作记录写在自己的目录里。

def _helper_data_folder(tmp_path, monkeypatch):
    """HOME 指到 tmp_path：真代码要是拼出「~/Library/Application Support/FlashSaleHelper」，就落在这里。"""
    for name in ("HOME", "USERPROFILE"):
        monkeypatch.setenv(name, str(tmp_path))
    folder = REAL_CONTROL_TOKEN_PATH(home=tmp_path).parent
    folder.mkdir(parents=True)
    # conftest 把 control_token_path 换成了不存在的路径；换回指到这个文件夹，「从它推出数据目录」的写法也会落进快照
    monkeypatch.setattr(fs, "control_token_path", lambda home=None: folder / "control-token")
    (folder / "control-token").write_text(FAKE_TOKEN + "\n", encoding="ascii")
    (folder / "control.log").write_text("helper's own log\n", encoding="utf-8")
    (folder / "click.log").write_text("helper's own clicks\n", encoding="utf-8")
    return folder


def _snapshot(folder):
    """目录里的每一项（文件记内容，目录记 None），键是相对路径：新建空目录、改名也看得出来。"""
    return {str(f.relative_to(folder)): (f.read_bytes() if f.is_file() else None) for f in sorted(folder.rglob("*"))}


def _watch_reads(monkeypatch, folder):
    """记下对 folder 里任何东西的「读」打开（open / io.open / os.open / Path.open / read_text / read_bytes）。
    钉不到的：os.stat、os.listdir、os.scandir、atime；不走 Python 这几个入口的写法看不见。"""
    reads = []
    prefix = str(folder)

    def note(path, mode="r"):
        if str(path).startswith(prefix) and not set(str(mode)) & set("wax"):
            reads.append(Path(str(path)).name)
    real_open, real_io_open, real_os_open = builtins.open, io.open, os.open
    real_path_open, real_text, real_bytes = Path.open, Path.read_text, Path.read_bytes

    def spy_open(file, mode="r", *a, **k):
        note(file, mode)
        return real_open(file, mode, *a, **k)

    def spy_io_open(file, mode="r", *a, **k):
        note(file, mode)
        return real_io_open(file, mode, *a, **k)

    def spy_os_open(path, flags, *a, **k):
        note(path, "w" if flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND) else "r")
        return real_os_open(path, flags, *a, **k)

    def spy_path_open(self, mode="r", *a, **k):
        note(self, mode)
        return real_path_open(self, mode, *a, **k)

    def spy_text(self, *a, **k):
        note(self)
        return real_text(self, *a, **k)

    def spy_bytes(self, *a, **k):
        note(self)
        return real_bytes(self, *a, **k)
    monkeypatch.setattr(builtins, "open", spy_open)
    monkeypatch.setattr(io, "open", spy_io_open)
    monkeypatch.setattr(os, "open", spy_os_open)
    monkeypatch.setattr(Path, "open", spy_path_open)
    monkeypatch.setattr(Path, "read_text", spy_text)
    monkeypatch.setattr(Path, "read_bytes", spy_bytes)
    return reads


def _send_stop_and_resume(tmp_path, folder, recorded_in):
    post = FakePost()
    p, clock = control_pipeline(tmp_path / "p", post=post)
    p._flash_read_token = fs.read_control_token          # 生产代码的默认读法：调用时才取 control_token_path()
    poll(p, clock, sample("running"))
    press(p, clock, "stop")
    poll(p, clock, paused_doc("user_interaction"))
    press(p, clock, "resume")
    assert [c[:2] for c in post.calls] == [("stop", FAKE_TOKEN), ("resume", FAKE_TOKEN)]    # 密钥确实是从那里读的
    assert [r["error"] for r in results(p)] == [None, None]
    assert list(recorded_in.glob("actions-*.jsonl")), "动作记录没写出来，这条就测了个空"


def test_sending_commands_leaves_the_helpers_data_folder_as_it_was(tmp_path, monkeypatch):
    folder = _helper_data_folder(tmp_path, monkeypatch)
    monkeypatch.setenv("TLT_ACTION_LOG_DIR", str(tmp_path / "rec"))
    before = _snapshot(folder)
    reads = _watch_reads(monkeypatch, folder)
    _send_stop_and_resume(tmp_path, folder, tmp_path / "rec")
    seen = list(reads)                                            # 先记下：下面拍快照自己也要读文件
    assert _snapshot(folder) == before
    assert seen and set(seen) == {"control-token"}, seen          # 读了，而且只读了密钥这一个文件


def test_sending_commands_with_the_default_record_folder_leaves_the_helpers_data_folder_as_it_was(tmp_path, monkeypatch):
    """不设 TLT_ACTION_LOG_DIR：动作记录退回生产默认目录（app/action_log.py 的 _directory 读 app.audit.LOG_DIR），
    这里只把那个常量换到 tmp。要是有人把默认目录改成闪购的数据目录，记录就落进快照里。"""
    folder = _helper_data_folder(tmp_path, monkeypatch)
    monkeypatch.delenv(action_log.ENV_DIR, raising=False)
    default_dir = tmp_path / "default-rec"
    monkeypatch.setattr(audit, "LOG_DIR", default_dir)
    assert action_log._directory() == default_dir                # 确实走的是默认那一支
    before = _snapshot(folder)
    _send_stop_and_resume(tmp_path, folder, default_dir)
    assert _snapshot(folder) == before


def _launch_through_the_real_record_writer(tmp_path, monkeypatch, folder):
    """拉起一次：写进程号记录走生产默认的 flash_sale.write_launch_record（不用 launching 的写盘替身），
    只把记录路径从「本程序目录」换到 tmp 下面同样的相对位置。起进程、找 Node 仍是假的。"""
    program = tmp_path / "program"
    relative = REAL_RECORD_PATH().relative_to(ROOT)
    (program / relative).parent.mkdir(parents=True)
    monkeypatch.setattr(fs, "launch_record_path", lambda: program / relative)
    (tmp_path / "p").mkdir()
    p, t = launching(tmp_path / "p", monkeypatch, [UNREACH, UNREACH, UNREACH, LAUNCH_OK])
    p._flash_write_record = None                                  # 生产默认：flash_sale.write_launch_record
    click(p)
    assert len(t.started) == 1 and t.written == []                # 真的拉起了一次；没走 launching 的记账替身
    return program / relative, t


def test_opening_the_helper_really_writes_its_record_in_this_programs_folder_and_not_the_helpers(tmp_path, monkeypatch):
    folder = _helper_data_folder(tmp_path, monkeypatch)
    before = _snapshot(folder)
    reads = _watch_reads(monkeypatch, folder)
    record, t = _launch_through_the_real_record_writer(tmp_path, monkeypatch, folder)
    seen = list(reads)                                            # 先记下：下面拍快照自己也要读文件
    assert json.loads(record.read_text(encoding="utf-8"))["pid"] == t.proc.pid     # 真写盘了，落在本程序目录那一份
    assert _snapshot(folder) == before
    assert seen == [], "拉起不该读闪购数据目录里的任何文件：" + repr(seen)


def test_the_launch_record_path_is_in_this_programs_folder_never_under_the_helpers_data_folder(tmp_path):
    record = REAL_RECORD_PATH()
    assert record == ROOT / "logs" / "flash-launcher.json"
    for home in (tmp_path, Path("/Users/someone")):
        data_folder = REAL_CONTROL_TOKEN_PATH(home=home).parent
        assert data_folder not in (record, *record.parents), (record, data_folder)
        assert "FlashSaleHelper" not in str(record)


def test_opening_the_helper_writes_nothing_to_the_audit(tmp_path, monkeypatch):
    """点「打开闪购助手」、拉起后台这条路上，已有的审计一笔不记（调用、碰没见过的属性、赋值都算）。
    和三条指令不写审计的那条一个写法：同一个会记账的假审计放在 p.audit 和 p._session_state["audit"] 两处。
    防空转：拉起确实走到了（起了一次进程、写了一次记录）；同一个假审计在后来的轮询那条路上确实记得到。"""
    audit = BookAudit()
    (tmp_path / "p").mkdir()
    p, t = launching(tmp_path / "p", monkeypatch, [UNREACH, UNREACH, UNREACH, LAUNCH_OK])
    p.audit = audit
    p._session_state = {"audit": audit}
    click(p)
    assert len(t.started) == 1 and len(t.written) == 1             # 拉起真的走了一遍
    assert audit.calls == [] and audit.touched == [] and audit.sets == []
    asyncio.run(p._flash_tick())
    assert audit.calls or audit.touched or audit.sets, "假审计在轮询那条路上也没被碰到，这条就测了个空"


def test_opening_the_installed_app_with_open_a_writes_nothing_to_the_audit(tmp_path):
    """同上，走另一条路：用 open -a 打开装好的 .app（不是内置拉起）。
    防空转：假的 exec 真的收到了 open -a <app 路径>；同一个假审计在后来的轮询那条路上确实记得到。"""
    audit = BookAudit()
    exe = FakeExec(rc=0)
    p, clock = opening_pipeline(tmp_path, exe)
    p.audit = audit
    p._session_state = {"audit": audit}
    click(p)
    assert [list(argv) for argv, _kw in exe.calls] == [["open", "-a", str(p._flash_app)]]     # 真的走到了打开
    assert audit.calls == [] and audit.touched == [] and audit.sets == []
    poll(p, clock, sample("running"))
    assert audit.calls or audit.touched or audit.sets, "假审计在轮询那条路上也没被碰到，这条就测了个空"


# ---- 3. 闪购的提醒不借系统通知、不借报警的通知路径------------------------
# 两层：Python 里发通知的几个入口；再往下，任何子进程的参数里不出现发通知的命令。

NOTIFY_COMMAND = re.compile(r"osascript|notify-send|powershell", re.IGNORECASE)


def _record_notifications(monkeypatch):
    calls = []
    for owner, name in ((alert_notify.AlertNotifier, "note_alert"), (alert_notify.AlertNotifier, "send"),
                        (Pipeline, "_notify_alert_burst"), (window_attention, "request_attention")):
        monkeypatch.setattr(owner, name, lambda *a, _n=name, **k: calls.append(_n))
    return calls


def _record_subprocesses(monkeypatch):
    """把起子进程的几个入口换成记账替身，返回 argv 清单（每条是一整行字符串）。"""
    argvs = []

    def note(args):
        argvs.append(" ".join(str(a) for a in args) if isinstance(args, (list, tuple)) else str(args))

    class Done:
        returncode, stdout, stderr, pid = 0, "", "", 1

        def poll(self):
            return 0

        def wait(self, *a, **k):
            return 0

        def communicate(self, *a, **k):
            return "", ""

    def fake_run(args, *a, **k):
        note(args)
        return Done()

    class FakePopen(Done):
        def __init__(self, args, *a, **k):
            note(args)

    async def fake_exec(*args, **k):
        note(args)
        raise FileNotFoundError("记账替身：没有真的起进程")

    async def fake_shell(cmd, *a, **k):
        note(cmd)
        raise FileNotFoundError("记账替身：没有真的起进程")
    for name in ("run", "call", "check_call", "check_output"):
        monkeypatch.setattr(subprocess, name, fake_run)
    monkeypatch.setattr(subprocess, "Popen", FakePopen)
    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_exec)
    monkeypatch.setattr(asyncio, "create_subprocess_shell", fake_shell)
    monkeypatch.setattr(os, "system", lambda cmd: note(cmd) or 0)
    return argvs


def _notification_commands(argvs):
    return [a for a in argvs if NOTIFY_COMMAND.search(a)]


def test_the_subprocess_ledger_sees_a_notification_command(monkeypatch):
    """防空转：记账替身真的接得住 osascript / notify-send / powershell。"""
    argvs = _record_subprocesses(monkeypatch)
    subprocess.run(["osascript", "-e", "display notification"])
    subprocess.Popen(["notify-send", "x"])
    run(_exec("powershell", "-Command", "x"))
    assert len(_notification_commands(argvs)) == 3


async def _exec(*args):
    try:
        await asyncio.create_subprocess_exec(*args)
    except FileNotFoundError:
        pass


def test_flash_states_and_command_results_never_send_a_system_notification(monkeypatch, tmp_path):
    calls = _record_notifications(monkeypatch)
    argvs = _record_subprocesses(monkeypatch)
    # 要人处理的几种状态都走一遍：卡住、读不出、连不上、陈旧、确认框
    p = bare_pipeline()
    p._alert_notifier = alert_notify.AlertNotifier()      # 违反的代码走 self._alert_notifier 也看得见，不抛 AttributeError 被吞掉
    steps = ([sample("running")] * 22 + [("bad_response", "no_answer")] * 2 + [("unreachable", None)] * 2
             + [sample("awaiting"), sample("awaiting")])
    Script(p, steps)
    run_watch(p)
    assert p.server.of_type("flash_sale")[-1]["attention"], "没有一份要人处理的状态，这条就测了个空"
    # 指令：接受、被拒、出错
    for i, result in enumerate((None, "captcha", "http_403")):
        q, clock = control_pipeline(tmp_path / str(i), post=FakePost(result=result))
        poll(q, clock, sample("running"))
        click(q, {"type": "flash_control", "action": "stop"})
        assert results(q)
    assert calls == []
    assert _notification_commands(argvs) == []


def test_pending_approvals_and_the_cutoff_time_never_send_a_system_notification(monkeypatch):
    """有批准在等、有截止时间，不发系统通知（每天都有的「等你批准」要是弹通知，会把真要处理的事淹掉）。
    喂带着批准件数和截止时间的状态；先断言这两样真进了广播出去的状态，再断言通知探子和子进程账本都是空的。
    按模块属性调用（window_attention.request_attention()）和起 osascript 子进程两种写法都拦；
    按名字导入的写法探子拦不住，由下面 3d 的字样检查拦。"""
    calls = _record_notifications(monkeypatch)
    argvs = _record_subprocesses(monkeypatch)
    p = bare_pipeline()
    p._alert_notifier = alert_notify.AlertNotifier()
    doc = dict(sample("running"), approvals_pending=3, cutoff_at="2026-10-29T23:30:00+08:00")
    Script(p, [doc, doc])
    run_watch(p)
    sent = p.server.of_type("flash_sale")
    assert sent and sent[-1]["approvals_pending"] == 3 and sent[-1]["cutoff_ms"], "批准件数和截止时间没进状态，这条就测了个空"
    assert calls == []
    assert _notification_commands(argvs) == []


# ---- 3d. 闪购后端的代码里不出现发系统通知的名字（字样检查）-----------------------------------------
# 探子只换模块属性；在文件头按名字导入（from .window_attention import request_attention）的写法拿到的是真函数，探子看不见。

FLASH_BACKEND_FILES = ("pipeline_flash.py", "flash_sale.py", "pipeline_flash_remind.py", "pipeline_flash_recap.py")
NOTIFY_NAMES = re.compile(r"window_attention|request_attention|alert_notify|AlertNotifier|_notify_alert_burst|osascript|notify-send")


def python_code_only(src):
    """剥掉注释和文档串后的代码文本（注释经 ast 就不见了；文档串是函数、类、模块开头的那句字符串）。"""
    tree = ast.parse(src)
    for node in ast.walk(tree):
        body = getattr(node, "body", None)
        if isinstance(node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and body \
                and isinstance(body[0], ast.Expr) and isinstance(getattr(body[0], "value", None), ast.Constant) \
                and isinstance(body[0].value.value, str):
            node.body = body[1:] or [ast.Pass()]
    return ast.unparse(tree)


def test_the_flash_backend_code_names_no_notification_helper():
    """字样检查，挡不住存心绕的。"""
    for name in FLASH_BACKEND_FILES:
        code = python_code_only((ROOT / "app" / name).read_text(encoding="utf-8"))
        assert len(code) > 500, name + " 剥完几乎是空的，这条就测了个空"
        found = NOTIFY_NAMES.search(code)
        assert not found, "{}：代码里出现 {!r}".format(name, found.group(0))
    # 自测：名字导入、字符串里的命令抓得到；文档串和注释里提到的不算
    assert NOTIFY_NAMES.search(python_code_only("from .window_attention import request_attention\nrequest_attention()"))
    assert NOTIFY_NAMES.search(python_code_only("import subprocess\nsubprocess.run(['osascript', '-e', 'x'])"))
    assert not NOTIFY_NAMES.search(python_code_only('"""不要调 request_attention"""\ndef f():\n    """别发 osascript"""\n    # window_attention\n    return 1'))


def test_the_four_top_notices_never_send_a_system_notification(monkeypatch):
    """四类顶部提示（确认框、连续失败、没有回应、自己停了）本来就是因为中控不看顶栏才有的，最容易有人想「干脆发个系统通知」。"""
    from app.pipeline_flash_remind import REMIND_INCIDENTS
    assert len(REMIND_INCIDENTS) == 4                          # 哪天加了第五类，这条要跟着补
    monkeypatch.delenv("TLT_FLASH_REMIND", raising=False)      # conftest 默认把提醒关了
    calls = _record_notifications(monkeypatch)
    argvs = _record_subprocesses(monkeypatch)
    shown = set()

    def make_rig():
        rig = Rig()
        rig.p._alert_notifier = alert_notify.AlertNotifier()   # 违反的代码走 self._alert_notifier.send() 不抛 AttributeError 被吞掉
        return rig

    async def go():
        rig = make_rig()
        for _ in range(5):
            await rig.tick(remind_doc("awaiting"))                      # 确认框连着 10 秒
        shown.update(m["id"] for m in rig.sent())
        rig = make_rig()
        await rig.tick(remind_doc("running", paused_reason="error"))    # 连续失败，马上
        shown.update(m["id"] for m in rig.sent())
        rig = make_rig()
        for _ in range(2):
            await rig.tick(remind_doc("running"))
        await rig.tick(("unreachable", None))
        for _ in range(3):
            await rig.tick(("unreachable", None), dt=15)                # 没有回应，30 秒
        shown.update(m["id"] for m in rig.sent())
        rig = make_rig()
        for _ in range(3):
            await rig.tick(remind_doc("running", last_stop={"at": "2026-11-26T22:00:00+08:00", "how": "crash",
                                                            "by": "panel", "request_id": None}))
        await rig.tick(stopped_run("auto"))                             # 闪购自己停了
        shown.update(m["id"] for m in rig.sent())
    run(go())
    assert shown == set(REMIND_INCIDENTS), "四类没出齐，这条就测了个空"
    assert calls == []
    assert _notification_commands(argvs) == []


# ---- 3b. 批准在等、截止时间不进后端的 attention 名单----------------------------
# 每天都有的「等你批准」要是进了后端 attention，名单天天不空，真要处理的事就被淹了。

def test_approvals_and_the_cutoff_time_stay_out_of_the_backend_attention_list():
    """只钉后端：StatusTracker 算的 attention 名单里不放批准件数和截止时间。

    前端那一半不在这里：有批准在等时，顶栏的闪购按钮和小格会变成「要处理」（web/flash.js 的 flashNeedsAttention）；
    截止时间不让任何东西变色；两者都不发系统通知（见 3 里的 test_pending_approvals_and_the_cutoff_time_never_send_a_system_notification）。批准在等时的按钮由 tests/live-stop-offline.test.mjs 里的一条 node 测试钉着；截止时间不变色那一半没有 node 测试，等最终的头再写。"""
    from app.flash_sale import StatusTracker
    from tests.test_pipeline_flash import START_WALL, iso
    doc = dict(sample("running"), updated_at=iso(START_WALL), approvals_pending=3, cutoff_at="2026-10-29T23:30:00+08:00")
    state = StatusTracker().update("ok", doc, 0.0)
    assert state["approvals_pending"] == 3 and state["cutoff_ms"], "批准件数和截止时间没进状态，这条就测了个空"
    assert state["attention"] == []


# ---- 4–5c 共用：web/ 下的脚本怎么读 -----------------------------------------------------------------
# 这几条是字样检查，挡不住存心绕的（拼字符串凑端口、换个解析器插 HTML）；最终的头上要再跑一遍。

# 注释里写「全局函数」「var 不会清掉它」这样的句子很常见（8 个文件都有），所以不是见到 function / var 就算：
# 要像代码——function 后面跟（名字和）括号，var 后面跟「名字 =」，或者有 =>。
# 箭头函数只认 `) =>` 和 `名字 => {` / `名字 => (`：注释里写「状态 => 颜色」这样的说明不算代码。
CODE_WORDS = re.compile(r"\bfunction\s*\w*\s*\(|\bvar\s+\w+\s*[=;,]|\)\s*=>|\b[A-Za-z_$][\w$]*\s*=>\s*[{(]")
SCRIPT_SUFFIXES = (".js", ".mjs", ".html")
MIN_WEB_FILES = 20                 # 写这条时 web/ 里是 17 个 .js + 3 个 .html；界面合并后只许多不许少


def web_files():
    return sorted(p for p in WEB.rglob("*") if p.is_file() and p.suffix in SCRIPT_SUFFIXES and "vendor" not in p.parts)


def _string_still_open(prefix):
    """从行首扫到 prefix 末尾：单、双、反引号各自配对，反斜杠转义的下一个字符不算；返回末尾是否还在字符串里。"""
    quote, i = None, 0
    while i < len(prefix):
        ch = prefix[i]
        if quote is None:
            if ch in "\"'`":
                quote = ch
        elif ch == "\\":
            i += 1
        elif ch == quote:
            quote = None
        i += 1
    return quote is not None


def strip_comments(src, html=False):
    """按行剥注释 → (剥完的文本, 被剥掉的片段)。
    只认：整行 // 、行尾的「空白 + //」、行首的 /* … */（可跨行）、行内「空白 + /* … */」、html 的 <!-- … -->。
    不能像整篇正则那样先找 /*：viewer.js 里一句 // 注释写着 app/*.py，会把后面一百多行真代码当块注释吞掉。"""
    removed = []
    if html:
        removed += re.findall(r"(?s)<!--.*?-->", src)
        src = re.sub(r"(?s)<!--.*?-->", lambda m: "\n" * m.group(0).count("\n"), src)
    kept, in_block = [], False
    for line in src.split("\n"):
        if in_block:
            end = line.find("*/")
            if end < 0:
                removed.append(line)
                kept.append("")
                continue
            removed.append(line[:end + 2])
            line, in_block = line[end + 2:], False
        text = line.lstrip()
        if text.startswith("/*"):
            end = text.find("*/", 2)
            if end < 0:
                in_block = True
                removed.append(text)
                kept.append("")
                continue
            removed.append(text[:end + 2])
            line = text[end + 2:]
        elif text.startswith("//"):
            removed.append(text)
            kept.append("")
            continue
        for m in re.finditer(r"\s/\*.*?\*/", line):
            removed.append(m.group(0))
        line = re.sub(r"\s/\*.*?\*/", "", line)
        for m in re.finditer(r"\s//", line):
            if not _string_still_open(line[:m.start()]):      # 落在没闭合的字符串里的 // 不剥
                removed.append(line[m.start():])
                line = line[:m.start()]
                break
        kept.append(line)
    return "\n".join(kept), removed


def stripped(path):
    code, removed = strip_comments(path.read_text(encoding="utf-8"), html=path.suffix == ".html")
    return code, removed


def test_stripping_comments_by_line_keeps_the_code_after_a_comment_that_mentions_a_glob():
    """viewer.js 的那一句：// 注释里写着 app/*.py，后面的真代码不能被当成块注释吞掉。"""
    src = "// 见 app/*.py 里的写法\nconst a = fetch('http://127.0.0.1:9334/x');\n/* 块\n注释 */ var b = 1;\n/** 说明 */\nx(); // 行尾\n"
    code, removed = strip_comments(src)
    assert "fetch('http://127.0.0.1:9334/x')" in code and "var b = 1;" in code and "x();" in code
    assert "app/*.py" not in code and "行尾" not in code and "块" not in code
    assert not [r for r in removed if CODE_WORDS.search(r)]


def test_the_code_words_see_arrow_functions_but_not_an_arrow_in_prose():
    """自检的自检：真的箭头函数认得出；注释里「状态 => 颜色」这样的说明不会误红，被它吞掉的真代码仍认得出。"""
    assert CODE_WORDS.search("const f = (a) => a + 1;") and CODE_WORDS.search("list.map(x => { y(x); });")
    assert not CODE_WORDS.search("// 状态 => 颜色：看 flash.js") and not CODE_WORDS.search("state => color")
    code, removed = strip_comments("// 状态 => 颜色：看 flash.js\nx();\n")
    assert code.strip() == "x();" and not [r for r in removed if CODE_WORDS.search(r)]
    code, removed = strip_comments("/* 说明\nconst f = (a) => a;\n*/\nx();\n")      # 块注释吞掉了真代码：自检要红
    assert [r for r in removed if CODE_WORDS.search(r)]


def test_trailing_comment_is_cut_by_pairing_quotes_not_by_any_quote_seen():
    """纯函数自测：行尾 // 只在落进没闭合的字符串时才不剥（旧写法只要前面出现过一个引号就不剥）。"""
    cases = [
        ('s = "a // b"; x();', "", "字符串里带 //，整行是代码"),
        ("u = 'see // here'; y();", "", "单引号里的 //"),
        ('x = L("a", "b"); // 9334 是闪购端口', "// 9334 是闪购端口", "字符串之后的行尾注释"),
        ("f('a'); g(`b`); // fetch 9334", "// fetch 9334", "三种引号都闭合后的注释"),
        (r'x = "say \" // hi"; z();', "", "转义引号不算闭合，// 仍在字符串里"),
        (r'x = "q\""; // note', "// note", "转义引号之后字符串闭合，注释要剥"),
        ("t = `a ${b} // c`; w();", "", "模板字符串里的 //"),
        ("t = `a`; // 尾注", "// 尾注", "模板字符串闭合之后的注释"),
    ]
    for src, expect_removed, why in cases:
        code, removed = strip_comments(src)
        assert "".join(removed).strip() == expect_removed, (why, src, removed)
        assert (code == src) == (expect_removed == ""), (why, code)


def test_the_comment_stripper_removes_prose_and_never_code_in_every_web_file():
    """自检：被剥掉的片段里不许出现 function / var / =>（出现就是把真代码当注释吞了）。"""
    files = web_files()
    assert len(files) >= MIN_WEB_FILES, [f.name for f in files]
    swallowed = []
    for path in files:
        code, removed = stripped(path)
        assert code.strip(), path.name + " 剥完是空的"
        swallowed += ["{}：{}".format(path.relative_to(WEB), r[:80]) for r in removed if CODE_WORDS.search(r)]
    assert swallowed == []


# ---- 4. 浮窗页不加载闪购脚本-----------------------------------------------------------
# 只认闪购自己的标识（web/flash.js 实际导出的名字、flash_sale、flash_control、flash.js），不查任意的 flash 字样；
# 内联脚本、子目录里的脚本都不抛错；从浮窗页直接加载的脚本再往下多跟一层。

class _Scripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.srcs, self.inline, self._in = [], [], False

    def handle_starttag(self, tag, attrs):
        if tag == "script":
            src = dict(attrs).get("src")
            if src:
                self.srcs.append(src)
            else:
                self._in = True
                self.inline.append("")

    def handle_endtag(self, tag):
        if tag == "script":
            self._in = False

    def handle_data(self, data):
        if self._in:
            self.inline[-1] += data


def float_page_scripts(html):
    parser = _Scripts()
    parser.feed(html)
    return parser.srcs, parser.inline


def flash_identifiers():
    """闪购自己的标识：web/flash.js module.exports 里列的名字，加上 flash_sale、flash_control、flash.js。"""
    src = (WEB / "flash.js").read_text(encoding="utf-8")
    block = re.search(r"module\.exports\s*=\s*\{(.*?)\};", src, re.DOTALL).group(1)
    names = re.findall(r"[A-Za-z_]\w*", strip_comments(block)[0])
    assert len(names) > 30 and "renderFlashPanel" in names and "flashButtonState" in names, "没读出 flash.js 的导出"
    return re.compile(r"\b(?:" + "|".join(sorted(set(names))) + r"|flash_sale|flash_control)\b|\bflash\.js\b")


def resolve_script(ref):
    """页面里写的脚本地址 → web/ 下的文件（/static/x.js?v=3、相对路径、子目录都行）；外部地址和找不到的返回 None。"""
    parsed = urlparse(ref)
    if parsed.scheme in ("http", "https") or parsed.netloc:
        return None
    rel = parsed.path.lstrip("/")
    if rel.startswith("static/"):
        rel = rel[len("static/"):]
    path = WEB / rel
    return path if rel and path.is_file() else None


def referenced_scripts(code):
    """脚本代码里写着的别的脚本：import … from "x.js"、import("x.js")、importScripts("x.js")、src = "/static/x.js"。"""
    return [m.group(1) for m in re.finditer(r"[\"'`]([^\"'`\s]+\.m?js)(?:\?[^\"'`]*)?[\"'`]", code)]


FOLLOW_EXTRA_LEVELS = 1


def float_page_closure():
    """浮窗页加载的脚本，再往下多跟 FOLLOW_EXTRA_LEVELS 层 → ({文件: 剥完注释的代码}, 内联脚本体, 页面自己的代码)。"""
    page_code, _ = strip_comments((WEB / "float.html").read_text(encoding="utf-8"), html=True)
    srcs, inline = float_page_scripts(page_code)
    seen, level = {}, [resolve_script(s) for s in srcs]
    for _depth in range(FOLLOW_EXTRA_LEVELS + 1):
        nxt = []
        for path in level:
            if path is None or path in seen:
                continue
            seen[path] = stripped(path)[0]
            nxt += [resolve_script(r) for r in referenced_scripts(seen[path])]
        level = nxt
    return seen, inline, srcs, page_code


def test_the_float_page_loads_no_flash_script():
    seen, inline, srcs, page_code = float_page_closure()
    assert srcs and seen, "解析出来一个脚本都没有，这条就测了个空"
    assert len(seen) >= len(srcs) - 1, "浮窗页写的脚本大多没解析到 web/ 下的文件"
    assert not [s for s in srcs if re.search(r"flash", urlparse(s).path.rsplit("/", 1)[-1], re.IGNORECASE)], srcs
    ids = flash_identifiers()
    problems = ["{}：出现 {!r}".format(p.relative_to(WEB), ids.search(code).group(0)) for p, code in seen.items() if ids.search(code)]
    problems += ["内联脚本：出现 {!r}".format(ids.search(body).group(0)) for body in inline if ids.search(body)]
    if ids.search(page_code):
        problems.append("float.html：出现 {!r}".format(ids.search(page_code).group(0)))
    assert problems == []


def test_the_float_page_check_copes_with_inline_scripts_subfolders_and_a_second_level(monkeypatch):
    """float.html 加内联脚本、脚本挪进子目录都不抛错；多跟的那一层里有闪购标识也看得见。"""
    ids = flash_identifiers()
    srcs, inline = float_page_scripts('<script src="/static/js/a.js?v=2"></script><script>var x = renderFlashPanel;</script><script src="https://cdn.example/x.js"></script>')
    assert srcs == ["/static/js/a.js?v=2", "https://cdn.example/x.js"] and len(inline) == 1 and ids.search(inline[0])
    assert resolve_script("/static/js/a.js?v=2") is None and resolve_script("https://cdn.example/x.js") is None
    assert resolve_script("/static/guard.js?v=7") == WEB / "guard.js"
    assert referenced_scripts("import x from './b.js'; s.src = '/static/c.js?v=1';") == ["./b.js", "/static/c.js"]


# ---- 5. 页面不直连闪购的 9333/9334；闪购的渲染脚本不发请求、不发系统通知-----------------------
# 页面直连的话，后端那一整套「发之前看状态、读密钥只给后端」就绕过去了。

DIRECT = re.compile(r"(?i)(?:https?|wss?)://[^\s\"'`]*933[34]|(?:localhost|127\.0\.0\.1):933[34]/")
PORT_LITERAL = re.compile(r"(?<![\w.])933[34](?![\w])")
NETWORK = re.compile(r"\b(?:fetch|XMLHttpRequest|EventSource|sendBeacon|importScripts|Notification)\b|new\s+WebSocket\b")
FLASH_SCRIPT = re.compile(r"flash.*\.m?js")

# 9333/9334 的数字在 web/ 的脚本里一律不许出现；这几处是写给人看的句子（告诉用户连的是哪个端口），逐处放行。
# 每一条：(文件, 那一行里的一小段原文, 理由)。界面改了句子，要来这里照新句子改。
ALLOWED_PORT_SENTENCES = [
    ("flash.js", "127.0.0.1:9334 连不上，每 15 秒再查一次", "状态行的句子（中文）：连不上时告诉用户查的是哪个端口"),
    ("flash.js", "Can’t connect to 127.0.0.1:9334. Checking again", "同一句的英文"),
    ("flash.js", "127.0.0.1:9334 在 2 秒内没有回应。", "状态行的句子（中文）：没回应"),
    ("flash.js", "127.0.0.1:9334 didn’t answer within 2 sec.", "同一句的英文"),
    ("flash.js", "127.0.0.1:9334 返回的内容读不出来", "状态行的句子（中文）：读不出"),
    ("flash.js", "Couldn’t read the response from 127.0.0.1:9334", "同一句的英文"),
    ("flash.js", "没有发出：连不上 127.0.0.1:9334", "控制结果的句子（中文）：没发出"),
    ("flash.js", "Not sent: Couldn’t connect to 127.0.0.1:9334", "同一句的英文"),
    ("flash.js", "127.0.0.1:9334 回了 HTTP", "控制结果的句子（中文）：被拒"),
    ("flash.js", "Not accepted: 127.0.0.1:9334 replied with HTTP", "同一句的英文"),
]


def port_problems(path, code):
    name = path.name
    bad = []
    if DIRECT.search(code):
        bad.append(name + "：写了 9333/9334 的地址")
    for line in code.split("\n"):
        if PORT_LITERAL.search(line) and not any(name == f and frag in line for f, frag, _why in ALLOWED_PORT_SENTENCES):
            bad.append("{}：出现数字 9333/9334：{}".format(name, line.strip()[:70]))
    return bad


def flash_scripts():
    return [p for p in web_files() if FLASH_SCRIPT.fullmatch(p.name)]


def test_no_page_script_talks_to_the_helpers_ports_and_flash_scripts_make_no_requests():
    """字样检查，挡不住存心绕的。"""
    files = web_files()
    assert len(files) >= MIN_WEB_FILES and "flash.js" in [p.name for p in files], [p.name for p in files]
    problems = []
    for path in files:
        code, _removed = stripped(path)
        problems += port_problems(path, code)
        if re.search(r"\bNotification\b", code):           # 任何页面脚本都不发系统通知，不只闪购的
            problems.append(path.name + "：出现 Notification")
    flash = flash_scripts()
    assert flash, "没有任何 flash*.js，这条就测了个空"
    for path in flash:
        found = NETWORK.search(stripped(path)[0])
        if found:
            problems.append("{}：闪购脚本里出现了发网络请求、发系统通知的写法 {!r}".format(path.name, found.group(0)))
    assert problems == []


def test_the_port_check_catches_the_usual_ways_of_reaching_the_helper_directly():
    here = WEB / "app.js"
    for sneaky in ("fetch('http://127.0.0.1:9334/status')", "const FLASH_PORT = 9334;", "fetch('//127.0.0.1:9334')",
                   "location.hostname + ':9334'", "ws://localhost:9333/x"):
        assert port_problems(here, sneaky), sneaky
    assert not port_problems(here, "const n = 19334 + a9334;")
    assert not port_problems(WEB / "flash.js", "L('没有发出：连不上 127.0.0.1:9334。', 'Not sent: Couldn’t connect to 127.0.0.1:9334.')")
    assert NETWORK.search("new Notification('x')") and NETWORK.search("fetch(u)") and not NETWORK.search("flashFetchCount")


# ---- 5b. 闪购的数据不经 innerHTML---------------------------------------------------------
# 商品标题、记录正文是闪购助手从 TikTok 页面抄来的字，进页面只能走 textContent。字样检查，挡不住存心绕的。

HTML_SINKS = re.compile(r"\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b|\bdocument\.write(?:ln)?\s*\(|\bsrcdoc\b"
                        r"|\bDOMParser\b|\bcreateContextualFragment\b|\bparseFromString\b|\bsetHTMLUnsafe\b|\bparseHTMLUnsafe\b")


def test_flash_data_never_goes_through_innerHTML():
    flash = flash_scripts()
    assert flash, "没有任何 flash*.js，这条就测了个空"
    problems = []
    for path in flash:
        found = HTML_SINKS.search(stripped(path)[0])
        if found:
            problems.append("{}：用了 {}".format(path.name, found.group(0)))
    # 别的脚本里同一行既写了闪购的名字又往 innerHTML 里放：不放行（别的脚本里不带闪购字样的 innerHTML 由下面
    # test_other_scripts_only_clear_with_innerHTML_or_set_listed_constants 管：先把闪购的字取进变量、下一行再塞 innerHTML 也逃不掉）
    ids = flash_identifiers()
    for path in web_files():
        if path in flash or path.suffix == ".html":
            continue
        for line in stripped(path)[0].split("\n"):
            if HTML_SINKS.search(line) and (ids.search(line) or re.search(r"(?i)flash", line)):
                problems.append("{}：闪购相关的一行里用了 innerHTML：{}".format(path.name, line.strip()[:70]))
    assert problems == []


# 别的脚本（app.js、viewer.js、i18n.js、index.html 里的内联脚本……）也不许把变量塞进 innerHTML：闪购助手来的商品名、记录正文
# 可能先被取进一个变量、下一行再塞进去，上面「同一行写了闪购名字」的检查看不见。所以别的脚本里 innerHTML / outerHTML 只许赋空串，
# 外加下面逐处放行的几处写死的内容；别的「按 HTML 解释」的写法（insertAdjacentHTML、document.write、srcdoc、DOMParser……）一处都不许有。
# 字样检查，挡不住存心绕的（比如拿字符串拼出属性名再取，或写成 ||=、??=、Object.assign(el, {innerHTML: t})）。
# 检查是逐行看的：赋值折成几行时只看第一行（放行的那一处后面接着的几行是写死的字）。

HTML_ASSIGN = re.compile(r"\.(?:innerHTML|outerHTML)\s*[+|]?=(?!=)\s*(?P<rhs>[^;\n]*)")
HTML_SINKS_OTHER = re.compile(r"\b(?:insertAdjacentHTML|createContextualFragment|parseFromString|setHTMLUnsafe|parseHTMLUnsafe)\b"
                              r"|\bdocument\.write(?:ln)?\s*\(|\bsrcdoc\b|\bDOMParser\b")
EMPTY_STRING = re.compile(r"""^(?:""|'')$""")
# 每一条：(文件, 那一行里的一小段原文, 为什么这里的内容不是闪购助手来的)
ALLOWED_HTML_ASSIGNMENTS = [
    ("i18n.js", 'el.innerHTML = el.getAttribute("data-en-html")', "英文界面：放进去的是我们自己写在页面源码里的 data-en-html"),
    ("viewer.js", 'el.innerHTML = el.getAttribute("data-en-html")', "同上（手机同看页）"),
    ("viewer.js", "dismissBtn.innerHTML = ICON_XMARK", "写死的叉号图标（viewer.js 里 ICON_XMARK 是一整段写死的 svg）"),
    ("app.js", "scIcon.innerHTML = SC_ICON_SVG[state] || SC_ICON_SVG.checking", "自检图标：SC_ICON_SVG 是 app.js 里写死的几段 svg，下标是自检状态码"),
    ("index.html", '__note.innerHTML = "<b>请不要直接打开这个文件</b><br>" +', "直接打开页面文件时那段写死的说明（含中英文，没有任何运行时的内容）"),
]


def html_assign_problems(name, code):
    bad = []
    for line in code.split("\n"):
        for m in HTML_ASSIGN.finditer(line):
            if EMPTY_STRING.match(m.group("rhs").strip()):
                continue
            if any(name == f and frag in line for f, frag, _why in ALLOWED_HTML_ASSIGNMENTS):
                continue
            bad.append("{}：往 innerHTML/outerHTML 里放了空串以外的东西：{}".format(name, line.strip()[:70]))
        if HTML_SINKS_OTHER.search(line):
            bad.append("{}：用了按 HTML 解释的写法：{}".format(name, line.strip()[:70]))
    return bad


def test_other_scripts_only_clear_with_innerHTML_or_set_listed_constants():
    """字样检查，挡不住存心绕的。"""
    flash = flash_scripts()
    others = [p for p in web_files() if p not in flash]
    assert len(others) >= MIN_WEB_FILES - len(flash) and "app.js" in [p.name for p in others], [p.name for p in others]
    problems, cleared, seen = [], 0, set()
    for path in others:
        code = stripped(path)[0]
        problems += html_assign_problems(path.name, code)
        cleared += sum(1 for m in HTML_ASSIGN.finditer(code) if EMPTY_STRING.match(m.group("rhs").strip()))
        seen |= {(path.name, frag) for f, frag, _why in ALLOWED_HTML_ASSIGNMENTS if f == path.name and frag in code}
    # 防空转：真的读到了一批清空、也认出了放行表里的每一处（放行表里有读不到的死项，说明页面改过、该来改这张表）
    assert cleared >= 10, cleared
    assert seen == {(f, frag) for f, frag, _why in ALLOWED_HTML_ASSIGNMENTS}, sorted({(f, frag) for f, frag, _why in ALLOWED_HTML_ASSIGNMENTS} - seen)
    assert problems == []


def test_the_innerHTML_check_catches_a_variable_set_on_the_next_line():
    """自检：先取进变量、下一行再塞进去的写法要红；清空和放行的几处不红。"""
    sneaky = ("var t = p.title;\nrow.innerHTML = t;", "row.innerHTML = '<b>' + t + '</b>';", "row.innerHTML += t;", "row.outerHTML = t;",
              "row.insertAdjacentHTML('beforeend', t);", "document.write(t);", "f.srcdoc = t;", "new DOMParser().parseFromString(t, 'text/html');")
    for code in sneaky:
        assert html_assign_problems("app.js", code), code
    assert not html_assign_problems("app.js", "list.innerHTML = '';\nlist.innerHTML = \"\";\nx.innerHTML = '';")
    assert not html_assign_problems("i18n.js", 'if (a) el.innerHTML = el.getAttribute("data-en-html");')
    assert html_assign_problems("app.js", 'if (a) el.innerHTML = el.getAttribute("data-en-html");'), "放行是按文件名的：别的文件里同样的写法不放行"
    assert not html_assign_problems("app.js", "if (a.innerHTML === '') { b.textContent = ''; }"), "比较不算赋值"


# ---- 6. 测试夹具和样例里只有编出来的名字-----------------------------------------

def _fixture_docs():
    return {path.name: json.loads(path.read_text(encoding="utf-8")) for path in sorted(FIXTURES.glob("*.json"))
            if path.name != "shared-rules.json"}


def fixture_problems(docs):
    """每个商品标题带「(Fictional)」，每个 shop 是 example_shop。"""
    bad = []
    for name, doc in docs.items():
        for product in doc.get("products") or []:
            if "(Fictional)" not in str(product.get("title")):
                bad.append("{}：标题 {!r}".format(name, product.get("title")))
            if product.get("shop") not in (None, "example_shop"):
                bad.append("{}：shop {!r}".format(name, product.get("shop")))
        if doc.get("shop") not in (None, "example_shop"):
            bad.append("{}：shop {!r}".format(name, doc.get("shop")))
        for alert in doc.get("alerts") or []:
            bad += record_name_problems(str(alert.get("text")), name)
    return bad


def test_the_flash_fixtures_hold_only_made_up_titles_and_the_example_shop():
    docs = _fixture_docs()
    assert len(docs) >= 6 and sum(len(d.get("products") or []) for d in docs.values()) > 20
    named = [a["text"] for d in docs.values() for a in d.get("alerts") or [] if RECORD_NAME.match(str(a.get("text")))]
    assert named, "夹具的记录正文里一个商品名都没取出来，这半条就测了个空"
    assert fixture_problems(docs) == []
    bad = dict(docs["running.json"], alerts=[{"text": "❌ Real Shoes: 续开后出现提示"}])
    assert fixture_problems({"x.json": bad})                      # 自测：记录正文里的商品名不带 (Fictional) 要红


NODE_TITLE = re.compile(r"""["']?\btitle["']?\s*:\s*(["'`])(.*?)\1""")        # 键带不带引号都认：从 JSON 粘来的常带引号
# 记录正文：「❌ 商品名: 说明」这种，开头是个符号，商品名在第一个冒号之前
RECORD_TEXT = re.compile(r"""\btext["']?\s*:\s*(["'`])(.*?)\1""")
RECORD_NAME = re.compile(r"^[^\w\s]+\s*([^:：]+?)\s*[:：]")


def record_name_problems(text, where):
    """记录正文里取出的商品名也要带 (Fictional)。没有「符号 商品名:」这种形状的句子（如「✅ 已批准这种弹窗…」）不查。"""
    name = RECORD_NAME.match(text)
    return ["{}：记录正文里的商品名 {!r}".format(where, name.group(1))] if name and "(Fictional)" not in name.group(1) else []


def node_title_problems(text, name):
    """node 测试里写死的商品标题（title: "…"）要带 (Fictional)。按钮提示（闪购 · …、Flash Sale · …）和空串不算商品标题。"""
    bad = []
    for m in NODE_TITLE.finditer(text):
        title = m.group(2)
        if title and not title.startswith(("闪购", "Flash Sale")) and "(Fictional)" not in title:
            bad.append("{}：标题 {!r}".format(name, title))
    return bad


def test_the_node_tests_hold_only_made_up_product_titles():
    files = sorted((ROOT / "tests").glob("flash*.test.mjs")) + [ROOT / "tests" / "flash-fixtures.mjs"]
    seen = 0
    problems = []
    for path in files:
        text = path.read_text(encoding="utf-8")
        seen += len([m for m in NODE_TITLE.finditer(text) if "(Fictional)" in m.group(2)])
        problems += node_title_problems(text, path.name)
    records = 0
    for path in files:
        for m in RECORD_TEXT.finditer(path.read_text(encoding="utf-8")):
            records += 1 if RECORD_NAME.match(m.group(2)) else 0
            problems += record_name_problems(m.group(2), path.name)
    assert seen >= 1, "只扫到 {} 个带 (Fictional) 的标题，这条就测了个空".format(seen)
    assert records >= 1, "一条带商品名的记录正文都没扫到，记录正文这半条就测了个空"
    assert problems == []
    assert node_title_problems('product({ title: "Real Shoes" })', "x") and not node_title_problems('title: "闪购 · 要处理"', "x")
    assert node_title_problems('{"title": "Real Shoes"}', "x") and node_title_problems("{'title': 'Real Shoes'}", "x")
    assert record_name_problems("❌ Real Shoes: 续开后出现提示", "x") and not record_name_problems("❌ Toner Mist (Fictional): 续开", "x")
    assert not record_name_problems("✅ 已批准这种弹窗，以后自动确认", "x") and not record_name_problems("x", "x")


# ---- 7. 一键更新不动 logs/ ------------------------------------------------------------------------
# 本机动作记录（logs/actions-*.jsonl）和闪购拉起记录（logs/flash-launcher.json）都在 logs/ 里：它们不进仓库，
# 一键更新（快进式合并）也碰不到它们；更新只许丢弃已跟踪文件的改动（git checkout -- .），不许清未跟踪的文件。

@pytest.mark.parametrize("name", ["logs/actions-20261217.jsonl", "logs/flash-launcher.json"])
def test_the_action_record_and_the_launch_record_are_ignored_by_git(name):
    """用 git check-ignore --no-index 问 git 本身（和 test_gitignore_secrets.py 同一个写法）。"""
    try:
        done = subprocess.run(["git", "check-ignore", "--no-index", "-q", "--", name], cwd=str(ROOT),
                              capture_output=True, timeout=30)
    except (OSError, subprocess.SubprocessError):
        pytest.skip("没有可用的 git")
    if done.returncode == 128:
        pytest.skip("{} 不在 git 仓库里".format(ROOT))
    assert done.returncode == 0, name + " 没被 .gitignore 盖住"


def test_the_updater_never_cleans_untracked_files_or_hard_resets():
    """字样检查：app/updater.py 剥掉注释和文档串后，不出现 git clean、reset --hard。（checkout -- . 是允许的：只动已跟踪的文件。）"""
    code = python_code_only((ROOT / "app" / "updater.py").read_text(encoding="utf-8"))
    assert "merge" in code and "--ff-only" in code, "没读到更新的代码，这条就测了个空"
    found = re.search(r"git\s+clean|\bclean\s+-[a-z]*[fdx]|reset\s+--hard|[\"']clean[\"']|[\"']--hard[\"']", code)
    assert not found, "app/updater.py 出现 " + repr(found.group(0))
    assert re.search(r"reset\s+--hard", python_code_only("steps = ['git reset --hard']"))      # 自测
