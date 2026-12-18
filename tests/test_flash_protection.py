"""闪购保护钱和直播的几条规矩里，原先只写在 docs/flash-sale.md、没有别的测试钉着的那几条。

每条都调真代码、喂假状态（或读真的页面文件），不连真的 9334、不读真的密钥、不起真的进程；
违反了会红（做法见每条的说明）。已经有测试钉着的规矩不在这里重复。
"""
import asyncio
import json
import re
from html.parser import HTMLParser
from pathlib import Path

import pytest

from app import alert_notify, window_attention
from app import flash_sale as fs
from app.pipeline import Pipeline
from tests.helpers import run
from tests.test_flash_launch_pipeline import UNREACH, launching
from tests.test_flash_launch_pipeline import OK as LAUNCH_OK
from tests.test_pipeline_flash_remind import Rig, stopped_run
from tests.test_pipeline_flash_remind import doc as remind_doc
from tests.test_pipeline_flash import (FAKE_TOKEN, REAL_CONTROL_TOKEN_PATH, FakePost, Script, bare_pipeline, click,
                                       control_pipeline, paused_doc, poll, press, results, run_watch, sample)

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
FIXTURES = ROOT / "tests" / "fixtures" / "flash_sale"


@pytest.fixture(autouse=True)
def start_gate_open(monkeypatch):
    """开始、继续在发布闸后面；这里测的不是闸，显式打开。"""
    monkeypatch.setattr(fs, "START_ENABLED", True)


# ---- 1. 轮询发现连不上，也不会自己再把闪购后台拉起来（docs §8）-------------------------------------
# 人在专用 Chrome 里按 ⌘Q 就是要它退出：只有人点「打开闪购助手」那一下才拉起。

async def _poll_while_down(p, t, tick=None):
    tick = tick or p._flash_tick
    for _ in range(6):
        await tick()
        t.clock["mono"] += fs.POLL_DOWN_SEC


def _nothing_was_launched(p, t):
    assert t.started == [] and t.written == []
    assert not p._flash_opening and p._flash_proc is None and not p._bg_tasks
    assert p.server.config["flash_sale"]["conn"] == "unreachable"      # 轮询确实看见了「连不上」


def test_polling_a_helper_that_is_down_never_launches_it(tmp_path, monkeypatch):
    def boom(*_a, **_k):
        raise AssertionError("轮询不该起进程")
    monkeypatch.setattr(fs, "spawn_launcher", boom)
    p, t = launching(tmp_path, monkeypatch, [UNREACH])
    asyncio.run(_poll_while_down(p, t))
    _nothing_was_launched(p, t)


# ---- 2. 发控制指令、拉起后台，都不往闪购自己的数据目录里写东西（docs §14、§8）-------------------------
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
    return {f.name: f.read_bytes() for f in sorted(folder.rglob("*")) if f.is_file()}


def test_sending_commands_leaves_the_helpers_data_folder_as_it_was(tmp_path, monkeypatch):
    folder = _helper_data_folder(tmp_path, monkeypatch)
    monkeypatch.setenv("TLT_ACTION_LOG_DIR", str(tmp_path / "rec"))
    before = _snapshot(folder)
    post = FakePost()
    p, clock = control_pipeline(tmp_path / "p", post=post)
    p._flash_read_token = fs.read_control_token          # 生产代码的默认读法：调用时才取 control_token_path()
    poll(p, clock, sample("running"))
    press(p, clock, "stop")
    poll(p, clock, paused_doc("user_interaction"))
    press(p, clock, "resume")
    assert [c[:2] for c in post.calls] == [("stop", FAKE_TOKEN), ("resume", FAKE_TOKEN)]    # 密钥确实是从那里读的
    assert [r["error"] for r in results(p)] == [None, None]
    assert _snapshot(folder) == before
    assert list((tmp_path / "rec").glob("actions-*.jsonl")), "动作记录没写出来，这条就测了个空"


def test_opening_the_helper_leaves_its_data_folder_as_it_was(tmp_path, monkeypatch):
    folder = _helper_data_folder(tmp_path, monkeypatch)
    before = _snapshot(folder)
    (tmp_path / "p").mkdir()
    p, t = launching(tmp_path / "p", monkeypatch, [UNREACH, UNREACH, UNREACH, LAUNCH_OK])
    click(p)
    assert len(t.started) == 1 and t.written                           # 真的拉起了一次、记了进程号
    assert _snapshot(folder) == before


# ---- 3. 闪购的提醒不借系统通知、不借报警的通知路径（docs §11，CLAUDE.md 第六条）------------------------

def _record_notifications(monkeypatch):
    calls = []
    for owner, name in ((alert_notify.AlertNotifier, "note_alert"), (alert_notify.AlertNotifier, "send"),
                        (Pipeline, "_notify_alert_burst"), (window_attention, "request_attention")):
        monkeypatch.setattr(owner, name, lambda *a, _n=name, **k: calls.append(_n))
    return calls


def test_flash_states_and_command_results_never_send_a_system_notification(monkeypatch, tmp_path):
    calls = _record_notifications(monkeypatch)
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


def test_the_four_top_notices_never_send_a_system_notification(monkeypatch):
    """§15 的四类顶部提示（确认框、连续失败、没有回应、自己停了）本来就是因为中控不看顶栏才有的，最容易有人想「干脆发个系统通知」。"""
    monkeypatch.delenv("TLT_FLASH_REMIND", raising=False)      # conftest 默认把提醒关了
    calls = _record_notifications(monkeypatch)
    shown = set()

    async def go():
        rig = Rig()
        for _ in range(5):
            await rig.tick(remind_doc("awaiting"))                      # 确认框连着 10 秒
        shown.update(m["id"] for m in rig.sent())
        rig = Rig()
        await rig.tick(remind_doc("running", paused_reason="error"))    # 连续失败，马上
        shown.update(m["id"] for m in rig.sent())
        rig = Rig()
        for _ in range(2):
            await rig.tick(remind_doc("running"))
        await rig.tick(("unreachable", None))
        for _ in range(3):
            await rig.tick(("unreachable", None), dt=15)                # 没有回应，30 秒
        shown.update(m["id"] for m in rig.sent())
        rig = Rig()
        for _ in range(3):
            await rig.tick(remind_doc("running", last_stop={"at": "2026-11-26T22:00:00+08:00", "how": "crash",
                                                            "by": "panel", "request_id": None}))
        await rig.tick(stopped_run("auto"))                             # 闪购自己停了
        shown.update(m["id"] for m in rig.sent())
    run(go())
    from app.pipeline_flash_remind import REMIND_INCIDENTS
    assert shown >= set(REMIND_INCIDENTS), "四类没出齐，这条就测了个空"
    assert calls == []


# ---- 3b. 批准在等、截止时间不让顶栏按钮变色（docs §7）-----------------------------------------------
# 每天都有的「等你批准」要是进了 attention，按钮天天是橙的，真要处理的事就被淹了。

def test_approvals_and_the_cutoff_time_never_turn_the_top_button_orange():
    from app.flash_sale import StatusTracker
    from tests.test_pipeline_flash import START_WALL, iso
    doc = dict(sample("running"), updated_at=iso(START_WALL), approvals_pending=3, cutoff_at="2026-10-29T23:30:00+08:00")
    state = StatusTracker().update("ok", doc, 0.0)
    assert state["approvals_pending"] == 3 and state["cutoff_ms"], "批准件数和截止时间没进状态，这条就测了个空"
    assert state["attention"] == []


# ---- 4. 浮窗页不加载闪购脚本（docs §11）-----------------------------------------------------------

class _ScriptSrcs(HTMLParser):
    def __init__(self):
        super().__init__()
        self.srcs = []

    def handle_starttag(self, tag, attrs):
        if tag == "script":
            self.srcs.append(dict(attrs).get("src") or "")


def float_page_scripts(html):
    parser = _ScriptSrcs()
    parser.feed(html)
    return parser.srcs


def test_the_float_page_loads_no_flash_script():
    srcs = float_page_scripts((WEB / "float.html").read_text(encoding="utf-8"))
    assert srcs, "解析出来一个脚本都没有，这条就测了个空"
    assert not [s for s in srcs if "flash" in s.lower()], srcs
    for src in srcs:
        name = src.split("?")[0].rsplit("/", 1)[-1]
        assert not re.search(r"flash", (WEB / name).read_text(encoding="utf-8"), re.IGNORECASE), name


# ---- 5. 页面不直连闪购的 9333/9334（docs §1）-------------------------------------------------------
# 页面直连的话，后端那一整套「发之前看状态、读密钥只给后端」就绕过去了。

DIRECT = re.compile(r"(?i)(?:https?|wss?)://[^\s\"'`]*933[34]|(?:localhost|127\.0\.0\.1):933[34]/")
NETWORK = re.compile(r"\b(?:fetch|XMLHttpRequest|EventSource|sendBeacon|importScripts)\b|new\s+WebSocket\b")


def without_comments(src):
    """注释里写着 127.0.0.1:9334 是正常的（说明页面为什么不直连），只查真的写法。"""
    src = re.sub(r"(?s)<!--.*?-->|/\*.*?\*/", "", src)
    return re.sub(r"(?m)(^|\s)//[^\n]*", r"\1", src)


def page_problems(name, src):
    src = without_comments(src)
    bad = []
    if DIRECT.search(src):
        bad.append(name + "：写了 9333/9334 的地址")
    if name == "flash.js" and NETWORK.search(src):
        bad.append(name + "：闪购的渲染脚本里出现了发网络请求的写法")
    return bad


def test_no_page_script_talks_to_the_helpers_ports_and_flash_js_makes_no_requests():
    names = sorted(p.name for p in WEB.glob("*.js")) + sorted(p.name for p in WEB.glob("*.html"))
    assert "flash.js" in names and "app.js" in names
    problems = []
    for name in names:
        problems += page_problems(name, (WEB / name).read_text(encoding="utf-8"))
    assert problems == []


# ---- 6. 测试夹具和样例里只有编出来的名字（docs §12、§13）-----------------------------------------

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
    return bad


def test_the_flash_fixtures_hold_only_made_up_titles_and_the_example_shop():
    docs = _fixture_docs()
    assert len(docs) >= 6 and sum(len(d.get("products") or []) for d in docs.values()) > 20
    assert fixture_problems(docs) == []
