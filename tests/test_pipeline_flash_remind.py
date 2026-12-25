"""闪购助手的四类事在顶部持续提示里各出一条（app/pipeline_flash_remind.py）。

绝不碰本机真的闪购助手：抓取换成假的（照 tests/test_pipeline_flash.py），跑真的 _flash_tick，
单调时钟由用例自己拨。tests/conftest.py 默认把这个功能关掉（TLT_FLASH_REMIND=0），这里的用例自己打开。
钉住：四类各自凭哪个字段认；每天都有的「等批准」不出条；主播自己点的停止、同传发的停止不算自己停了；
同一件事只一条、没了就撤、点 × 收起以后不再挂；开关；手机收不到；中英成对、只写观察。
"""
import copy
import json
import re
from datetime import datetime, timezone
from pathlib import Path

import pytest

from app import i18n, settings, viewer
from app.i18n import CJK
from app.pipeline import Pipeline
from app.pipeline_flash_remind import (DIALOG_INCIDENT, FAILING_INCIDENT, GONE_INCIDENT, REMIND_INCIDENTS,
                                       STOPPED_INCIDENT, remind_enabled)
from tests.helpers import run
from tests.test_pipeline_flash import bare_pipeline, iso, sample

FLASH_REMIND_ON = True        # tests/conftest.py 默认关掉这个功能；有这个标记的文件不关（见 _flash_remind_is_off_unless_…）
START_WALL = datetime(2026, 11, 27, 21, 0, 0, tzinfo=timezone.utc).timestamp()
AT_OLD = "2026-11-26T22:00:00+08:00"
AT_NEW = "2026-11-27T21:05:09+08:00"
AT_NEWER = "2026-11-27T21:30:00+08:00"


@pytest.fixture(autouse=True)
def remind_on(monkeypatch):
    monkeypatch.delenv("TLT_FLASH_REMIND", raising=False)


def stop(at, by, how="crash", rid=None):       # 缺省用一个「认不出」的 how：idle、six 是正常收场，不出条
    return {"at": at, "how": how, "by": by, "request_id": rid}


def doc(name="running", **over):
    return dict(sample(name), **over)


class Rig:
    """真的 _flash_tick，假的抓取；dt 是这一跳离上一跳多少秒（单调时钟）。"""

    def __init__(self):
        self.p = bare_pipeline()
        self.mono = 1000.0
        self.p._flash_mono = lambda: self.mono
        self.listening = True                       # 同传此刻在不在听一场（_stream_active）
        self.p._stream_active = lambda: self.listening
        self.frozen = None                          # 不是 None 时，假的 /status 一直报这个 updated_at（造「陈旧」）

    async def tick(self, step, dt=3.0):
        self.mono += dt

        async def fetch(url):
            if isinstance(step, dict):
                body = copy.deepcopy(step)
                body["updated_at"] = self.frozen or iso(START_WALL + self.mono)
                return "ok", body
            return step
        self.p._flash_fetch = fetch
        await self.p._flash_tick()

    def shown(self, key):
        return self.p._incident_shown(key)

    def incidents(self):
        return sorted((self.p.server.config.get("incidents") or {}))

    def sent(self):
        return [m for m in self.p.server.sent if m.get("type") == "incident"]


# ---- 有弹窗要他处理（paused_reason=awaiting_approval） --------------------------------------------

def test_a_waiting_confirmation_shows_after_ten_seconds_and_goes_when_answered():
    async def go():
        rig = Rig()
        await rig.tick(doc("awaiting"))
        await rig.tick(doc("awaiting"))
        await rig.tick(doc("awaiting"))
        assert rig.incidents() == []                              # 刚弹出来：不到 10 秒不打扰
        await rig.tick(doc("awaiting"))
        await rig.tick(doc("awaiting"))
        assert rig.incidents() == [DIALOG_INCIDENT]
        item = rig.shown(DIALOG_INCIDENT)
        assert item["level"] == "warn" and item["text"] == "闪购待确认，已暂停续开"
        await rig.tick(doc("awaiting"))
        assert len(rig.sent()) == 1                               # 同一件事只一条，不反复发
        await rig.tick(doc("running"))
        assert rig.incidents() == []
        assert rig.sent()[-1]["level"] == "clear"
    run(go())


# ---- 连着没执行成（paused_reason=error） -----------------------------------------------------------

def test_repeated_failures_show_at_once_and_go_when_resumed():
    async def go():
        rig = Rig()
        await rig.tick(doc("running"))
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == [FAILING_INCIDENT]
        assert rig.shown(FAILING_INCIDENT)["text"] == "闪购连续失败，已暂停续开"
        await rig.tick(doc("running"))
        assert rig.incidents() == []
    run(go())


def test_approvals_waiting_every_day_and_a_cutoff_time_show_no_notice():
    async def go():
        rig = Rig()
        for _ in range(12):
            await rig.tick(doc("running", approvals_pending=3, cutoff_at="2026-11-27T23:30:00+08:00"))
        assert rig.incidents() == [] and rig.sent() == []
        for _ in range(6):                                          # 没开始、不暂停也不出
            await rig.tick(doc("idle"))
        assert rig.incidents() == []
    run(go())


def test_pauses_that_are_not_in_the_four_stay_in_the_top_bar_button_only():
    async def go():
        rig = Rig()
        for reason in ("captcha", "user_interaction", "not_started"):
            for _ in range(8):
                await rig.tick(doc("running", paused_reason=reason))
        for _ in range(8):
            await rig.tick(doc("running", page="captcha"))
        assert rig.incidents() == []
    run(go())


def test_a_captcha_is_never_shown_as_a_waiting_confirmation_not_even_for_a_moment():
    """TM42（12-01 故意改坏一轮）：验证码不是确认框。每一跳都看，不只看最后一跳——验证码那几跳里挂出来、
    下一种暂停一来又撤掉的，只在最后断言一次是看不出的。"""
    async def go():
        rig = Rig()
        await rig.tick(doc("running"))
        for page, reason in (("ok", "captcha"), ("captcha", "captcha"), ("ok", "user_interaction"),
                             ("ok", "not_started")):
            for _ in range(8):                                    # 24 秒，比确认框要等的 10 秒长
                await rig.tick(doc("running", page=page, paused_reason=reason))
                assert rig.incidents() == []                      # 每一跳四条都不挂：不是确认框，也不是连续失败
        assert rig.sent() == []
    run(go())


def test_a_stale_status_neither_raises_nor_takes_away_a_notice():
    """TM48（12-01 故意改坏一轮）：连得上，但 updated_at 超过 15 秒没变（陈旧）时，里面的值是旧的：
    不据此挂，也不据此撤。"""
    async def go():
        rig = Rig()
        await rig.tick(doc("running"))
        rig.frozen = iso(START_WALL + rig.mono)                  # 和上一跳同一个 updated_at，从此不变
        await rig.tick(doc("running"), dt=20)                    # 停了 20 秒（超过 15 秒）：陈旧
        assert rig.p._flash_base["stale"] is True
        for _ in range(6):                                        # 陈旧时读到的确认框（18 秒，够挂了）：不挂
            await rig.tick(doc("awaiting"))
        for _ in range(2):                                        # 陈旧时读到的连续失败：不挂
            await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == []
        assert [m for m in rig.sent() if m["id"] in REMIND_INCIDENTS] == []
        rig.frozen = None
        await rig.tick(doc("running", paused_reason="error"))    # 又在更新了：照常出
        assert rig.incidents() == [FAILING_INCIDENT]
        rig.frozen = iso(START_WALL + rig.mono)
        await rig.tick(doc("running"), dt=20)                    # 又陈旧了，读到的「没暂停」是旧的：不撤
        assert rig.p._flash_base["stale"] is True
        assert rig.incidents() == [FAILING_INCIDENT]
        rig.frozen = None
        await rig.tick(doc("running"))                           # 新鲜的「没暂停」：撤
        assert rig.incidents() == []
    run(go())


# ---- 没了或连不上 -------------------------------------------------------------------------------

def test_a_helper_that_was_running_and_stops_answering_shows_after_thirty_seconds_and_goes_when_back():
    async def go():
        rig = Rig()
        await rig.tick(doc("running"))
        await rig.tick(doc("running"))
        await rig.tick(("unreachable", None))                       # 第一次没查到：交回上一份，不算
        assert rig.incidents() == []
        await rig.tick(("unreachable", None), dt=15)                # 第二次：交出「连不上」，开始计时
        await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == []
        await rig.tick(("unreachable", None), dt=15)                # 连着 30 秒
        assert rig.incidents() == [GONE_INCIDENT]
        await rig.tick(("unreachable", None), dt=15)
        assert len([m for m in rig.sent() if m["id"] == GONE_INCIDENT]) == 1
        await rig.tick(doc("running"))
        assert rig.incidents() == []
    run(go())


def test_unreadable_replies_count_the_same_as_not_connecting():
    async def go():
        rig = Rig()
        await rig.tick(doc("running"))
        for _ in range(6):
            await rig.tick(("bad_response", "no_answer"), dt=15)
        assert rig.incidents() == [GONE_INCIDENT]
    run(go())


def test_a_helper_that_was_not_running_leaving_is_not_a_notice():
    async def go():
        rig = Rig()
        await rig.tick(doc("idle"))
        await rig.tick(doc("idle"))
        for _ in range(8):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == []
        rig2 = Rig()                                                # 开着、但从没连上过
        for _ in range(8):
            await rig2.tick(("unreachable", None), dt=15)
        assert rig2.incidents() == []
        rig3 = Rig()                                                # 停止在排队时它退了：不算
        await rig3.tick(doc("running", stop_pending=True))
        await rig3.tick(doc("running", stop_pending=True))
        for _ in range(8):
            await rig3.tick(("unreachable", None), dt=15)
        assert rig3.incidents() == []
    run(go())


def test_a_dialog_or_failure_notice_stays_as_it_is_while_the_helper_does_not_answer():
    async def go():
        rig = Rig()
        for _ in range(6):
            await rig.tick(doc("awaiting"))
        assert rig.incidents() == [DIALOG_INCIDENT]
        await rig.tick(("unreachable", None))
        await rig.tick(("unreachable", None), dt=15)
        assert DIALOG_INCIDENT in rig.incidents()                    # 读不到这一跳：保持原样，不撤
    run(go())


def test_a_dismissed_dialog_is_not_shown_again_after_the_helper_was_out_of_reach_for_a_while():
    async def go():
        rig = Rig()
        for _ in range(6):
            await rig.tick(doc("awaiting"))
        item = rig.shown(DIALOG_INCIDENT)
        assert await rig.p._dismiss_incident(DIALOG_INCIDENT, item["ts"])
        for _ in range(4):
            await rig.tick(("unreachable", None), dt=15)
        for _ in range(6):
            await rig.tick(doc("awaiting"))                          # 连上了，同一个弹窗还在
        assert DIALOG_INCIDENT not in rig.incidents()                # 点过 × 的不再弹
        await rig.tick(doc("running"))                               # 弹窗没了，再来才是新的一回
        for _ in range(6):
            await rig.tick(doc("awaiting"))
        assert DIALOG_INCIDENT in rig.incidents()
    run(go())


def test_a_helper_quit_after_listening_ended_is_not_a_notice_and_does_not_wait_for_the_next_day():
    async def go():
        rig = Rig()
        await rig.tick(doc("running"))
        await rig.tick(doc("running"))
        rig.listening = False                                     # 下播了，同传停了，闪购助手没点停止就退了
        for _ in range(6):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == []
        rig.listening = True                                      # 第二天又开始听，闪购助手还没打开
        for _ in range(6):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == []
    run(go())


def test_a_short_pause_in_listening_does_not_forget_the_helper_was_running():
    """裁决 A：停一下再开（点停止再开始、换直播间）不满 30 秒，不清 was_running，已挂的「没有回应」不撤；
    重新在听以后闪购助手还没回来，照样在；再闪一下，30 秒从头算。"""
    async def go():
        rig = Rig()
        await rig.tick(doc("running"))
        await rig.tick(doc("running"))
        for _ in range(4):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == [GONE_INCIDENT]
        rig.listening = False
        for _ in range(2):
            await rig.tick(("unreachable", None), dt=15)         # 没在听才 15 秒：不满 30 秒，已挂的不撤
            assert rig.incidents() == [GONE_INCIDENT]
        rig.listening = True
        for _ in range(3):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == [GONE_INCIDENT]                # 又在听了，闪购助手还没回来：照样在
        rig.listening = False                                    # 又闪一下：30 秒从头算，不接着上一回没在听的那 15 秒
        for _ in range(2):
            await rig.tick(("unreachable", None), dt=15)
            assert rig.incidents() == [GONE_INCIDENT]
    run(go())


def test_not_listening_for_a_full_thirty_seconds_takes_the_notice_away_and_it_stays_away_next_day():
    """复查 A：连着没在听满 30 秒才算下播：已挂的撤、was_running 清；第二天先开始听、后开闪购助手，不会冒出来。"""
    async def go():
        rig = Rig()
        await rig.tick(doc("running"))
        await rig.tick(doc("running"))
        for _ in range(4):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == [GONE_INCIDENT]
        rig.listening = False
        for _ in range(2):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == [GONE_INCIDENT]                # 第 1、2 跳：才 0 秒、15 秒
        await rig.tick(("unreachable", None), dt=15)             # 第 3 跳：满 30 秒
        assert rig.incidents() == []
        rig.listening = True                                     # 第二天先开始听，闪购助手还没开
        for _ in range(6):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == []
    run(go())


def test_not_listening_and_not_reachable_takes_the_dialog_and_failure_notices_away_too():
    """复查 B：下播时先停同传、再退闪购助手，挂着的「确认框」「连续失败」不留到下次闪购助手打开。"""
    async def go():
        rig = Rig()
        for _ in range(6):
            await rig.tick(doc("awaiting"))
        await rig.tick(doc("running", paused_reason="error"))
        assert FAILING_INCIDENT in rig.incidents()
        rig.listening = False
        for _ in range(3):
            await rig.tick(("unreachable", None), dt=15)
        assert FAILING_INCIDENT in rig.incidents()                # 没在听才 15 秒：不撤
        await rig.tick(("unreachable", None), dt=15)              # 连着满 30 秒：撤
        assert rig.incidents() == []
        rig = Rig()                                               # 确认框那一条同理
        for _ in range(6):
            await rig.tick(doc("awaiting"))
        assert rig.incidents() == [DIALOG_INCIDENT]
        rig.listening = False
        for _ in range(3):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == [DIALOG_INCIDENT]
        await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == []
    run(go())


def test_a_not_responding_notice_goes_when_listening_ends():
    async def go():
        rig = Rig()
        await rig.tick(doc("running"))
        await rig.tick(doc("running"))
        for _ in range(4):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == [GONE_INCIDENT]                 # 直播中没了：照旧出
        rig.listening = False
        for _ in range(3):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == []                              # 下播连着满 30 秒：撤，不挂到第二天
    run(go())


def test_when_the_helper_stops_answering_the_dialog_and_failure_notices_make_way_and_come_back_if_still_true():
    async def go():
        rig = Rig()
        for _ in range(6):
            await rig.tick(doc("awaiting"))
        assert rig.incidents() == [DIALOG_INCIDENT]
        for _ in range(4):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == [GONE_INCIDENT]                 # 「没有回应」出来那一刻，确认框那句撤下
        await rig.tick(doc("awaiting"))
        assert rig.incidents() == [DIALOG_INCIDENT]               # 又连上了、确认框还在：马上再出
        await rig.tick(doc("running"))
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == [FAILING_INCIDENT]
        for _ in range(4):
            await rig.tick(("unreachable", None), dt=15)
        assert rig.incidents() == [GONE_INCIDENT]
        await rig.tick(doc("running"))
        assert rig.incidents() == []                              # 连上时已经好了：什么都不出
    run(go())


# ---- 自己停了（last_stop.by == auto） ------------------------------------------------------------

def stopped_run(by, running=False):
    return doc("idle" if not running else "running", running=running, paused_reason=None,
               last_stop=stop(AT_NEW, by))


def test_a_stop_the_helper_made_by_itself_shows_and_goes_when_started_again():
    async def go():
        rig = Rig()
        for _ in range(3):
            await rig.tick(doc("running", last_stop=stop(AT_OLD, "panel")))      # 基线
        assert rig.incidents() == []
        await rig.tick(stopped_run("auto"))
        assert rig.incidents() == [STOPPED_INCIDENT]
        item = rig.shown(STOPPED_INCIDENT)
        assert item["text"] == "闪购已停止，不再自动续开"
        await rig.tick(stopped_run("auto"))
        assert len([m for m in rig.sent() if m["id"] == STOPPED_INCIDENT]) == 1
        await rig.tick(stopped_run("auto", running=True))                         # 人重新开始了
        assert rig.incidents() == []
    run(go())


@pytest.mark.parametrize("key,steps,line", [
    (STOPPED_INCIDENT, [(doc("running", last_stop=stop(AT_OLD, "panel")), 3)] * 3 + [(stopped_run("auto"), 3)],
     "闪购在 {time} 自己停了，不会再自动续上。点顶栏的「闪购」，再点「开始」。"),
    (GONE_INCIDENT, [(doc("running"), 3)] * 2 + [(("unreachable", None), 15)] * 4,
     "闪购没有回应，不会再自动续上。看看专用 Chrome 和闪购还开着没。"),
    (FAILING_INCIDENT, [(doc("running"), 3), (doc("running", paused_reason="error"), 3)],
     "闪购连续失败太多次，已暂停，不会再自动续上。去专用 Chrome 里看闪购面板。"),
    (DIALOG_INCIDENT, [(doc("awaiting"), 3)] * 6,
     "专用 Chrome 里有确认框，处理之前闪购不会续开。核对后点确定或取消。"),
])
def test_the_terminal_and_run_log_line_keeps_the_full_sentence(key, steps, line, capsys):
    """界面上的四条改短了，终端和运行日志里记的那一行一个字不动（带几点停的）；长句不发给页面。"""
    async def go():
        rig = Rig()
        for step, dt in steps:
            await rig.tick(step, dt=dt)
        assert rig.incidents() == [key]
        when = datetime.fromisoformat(AT_NEW).astimezone().strftime("%H:%M")
        want = "[提示] " + line.format(time=when)
        assert [x for x in capsys.readouterr().out.splitlines() if x.startswith("[提示]")] == [want]
        (msg,) = rig.sent()
        assert set(msg) == {"type", "id", "level", "text", "ts"}
        assert "\n" not in msg["text"] and str(msg["text"]) not in want
    run(go())


@pytest.mark.parametrize("by", ["panel", "tlt", None, "launcher", "someone"])
def test_a_stop_by_the_streamer_by_this_app_or_by_an_unknown_party_is_not_a_notice(by):
    async def go():
        rig = Rig()
        for _ in range(3):
            await rig.tick(doc("running", last_stop=stop(AT_OLD, "panel")))
        for _ in range(4):
            await rig.tick(stopped_run(by))
        assert rig.incidents() == []
    run(go())


def test_a_stop_that_was_already_there_when_the_app_started_is_only_a_baseline():
    async def go():
        rig = Rig()
        for _ in range(6):
            await rig.tick(stopped_run("auto"))
        assert rig.incidents() == []
        await rig.tick(doc("idle", last_stop=stop(AT_NEWER, "auto", how="crash")))     # 之后新的一回才算
        assert rig.incidents() == [STOPPED_INCIDENT]
    run(go())


def test_the_first_stop_after_a_null_last_stop_is_a_new_one_not_a_baseline():
    async def go():
        rig = Rig()
        for _ in range(3):
            await rig.tick(doc("running", last_stop=None))          # 先读到 null：记「读过、没有」
        assert rig.incidents() == []
        await rig.tick(stopped_run("auto"))                         # 第一次出现的 last_stop，by=auto，running 变 false
        assert rig.incidents() == [STOPPED_INCIDENT]
    run(go())


@pytest.mark.parametrize("how", ["idle", "six"])
def test_a_normal_end_of_the_day_stop_by_auto_is_not_a_notice(how):
    async def go():
        rig = Rig()
        for _ in range(3):
            await rig.tick(doc("running", last_stop=stop(AT_OLD, "panel")))
        for _ in range(4):
            await rig.tick(doc("idle", running=False, paused_reason=None, last_stop=stop(AT_NEW, "auto", how=how)))
        assert rig.incidents() == []
    run(go())


def test_an_unrecognised_how_by_auto_still_shows():
    async def go():
        rig = Rig()
        for _ in range(3):
            await rig.tick(doc("running", last_stop=stop(AT_OLD, "panel")))
        await rig.tick(doc("idle", running=False, paused_reason=None, last_stop=stop(AT_NEW, "auto", how="brand_new")))
        assert rig.incidents() == [STOPPED_INCIDENT]
    run(go())


def test_when_this_app_is_not_listening_the_self_stopped_notice_is_not_shown_and_is_taken_away():
    async def go():
        rig = Rig()
        for _ in range(3):
            await rig.tick(doc("running", last_stop=stop(AT_OLD, "panel")))
        rig.listening = False
        await rig.tick(stopped_run("auto"))
        assert rig.incidents() == []                                # 同传没在听：不出
        rig.listening = True
        await rig.tick(stopped_run("auto"))
        assert rig.incidents() == []                                # 那一回已经作废，听起来以后也不补出
        rig2 = Rig()
        for _ in range(3):
            await rig2.tick(doc("running", last_stop=stop(AT_OLD, "panel")))
        await rig2.tick(stopped_run("auto"))
        assert rig2.incidents() == [STOPPED_INCIDENT]
        rig2.listening = False                                       # 已挂的，下播后撤掉
        await rig2.tick(stopped_run("auto"))
        assert rig2.incidents() == []
    run(go())


def test_an_old_helper_that_reports_no_last_stop_never_raises_this_one():
    async def go():
        rig = Rig()
        await rig.tick(doc("running"))
        await rig.tick(doc("running"))
        for _ in range(4):
            await rig.tick(doc("idle", running=False))
        assert rig.incidents() == []
    run(go())


def test_a_newer_stop_by_the_streamer_takes_the_notice_away():
    async def go():
        rig = Rig()
        for _ in range(3):
            await rig.tick(doc("running", last_stop=stop(AT_OLD, "panel")))
        await rig.tick(stopped_run("auto"))
        assert rig.incidents() == [STOPPED_INCIDENT]
        await rig.tick(doc("idle", last_stop=stop(AT_NEWER, "panel", how="panel")))
        assert rig.incidents() == []
    run(go())


def test_the_stop_is_read_only_when_the_page_is_ok_for_two_polls_in_a_row():
    async def go():
        rig = Rig()
        for _ in range(3):
            await rig.tick(doc("running", last_stop=stop(AT_OLD, "panel")))
        await rig.tick(doc("idle", page="loading", running=False, last_stop=stop(AT_NEW, "auto")))
        await rig.tick(doc("idle", page="ok", running=False, last_stop=stop(AT_NEW, "auto")))   # 只连着一跳 ok
        assert rig.incidents() == []
        await rig.tick(doc("idle", page="ok", running=False, last_stop=stop(AT_NEW, "auto")))
        assert rig.incidents() == [STOPPED_INCIDENT]
    run(go())


# ---- 收起、开关 ---------------------------------------------------------------------------------

def test_after_the_close_button_the_same_event_is_not_shown_again_but_a_new_one_is():
    async def go():
        rig = Rig()
        await rig.tick(doc("running", paused_reason="error"))
        item = rig.shown(FAILING_INCIDENT)
        assert await rig.p._dismiss_incident(FAILING_INCIDENT, item["ts"])
        assert rig.incidents() == []
        for _ in range(4):
            await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == []                                # 同一回事：不再挂
        await rig.tick(doc("running"))
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == [FAILING_INCIDENT]                # 没了又来了：新的一回
    run(go())


def test_the_four_are_dismissible_and_kept_off_the_phone():
    assert set(REMIND_INCIDENTS) <= set(Pipeline.DISMISSABLE_INCIDENTS)
    assert set(REMIND_INCIDENTS) <= set(viewer.PRIVATE_INCIDENT_IDS)
    assert not any(k.startswith("session:") for k in REMIND_INCIDENTS)      # 跨场保留，不在换场时被清
    for key in REMIND_INCIDENTS:
        msg = {"type": "incident", "id": key, "level": "warn", "text": "x", "ts": 1.0}
        assert viewer.filter_payload(msg) is None


def test_the_environment_switch_and_the_setting_turn_it_off_and_take_a_shown_one_away(monkeypatch):
    async def go():
        rig = Rig()
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == [FAILING_INCIDENT]
        settings.save_setting("flash_remind_enabled", False)
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == []
        settings.save_setting("flash_remind_enabled", True)
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == [FAILING_INCIDENT]
        monkeypatch.setenv("TLT_FLASH_REMIND", "0")
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == []
    run(go())


def test_the_switch_is_on_when_nothing_is_set(monkeypatch):
    monkeypatch.delenv("TLT_FLASH_REMIND", raising=False)
    assert remind_enabled() is True


def test_while_switched_off_nothing_is_worked_out_and_switching_on_starts_from_scratch(capsys):
    async def go():
        rig = Rig()
        for _ in range(3):
            await rig.tick(doc("running", last_stop=stop(AT_OLD, "panel")))
        settings.save_setting("flash_remind_enabled", False)

        def boom(*a, **k):
            raise RuntimeError("x")
        rig.p._flash_remind_conditions = boom                     # 关着时根本不该算
        await rig.tick(stopped_run("auto"))                       # 关着的时候它自己停了
        await rig.tick(stopped_run("auto"))
        del rig.p._flash_remind_conditions
        settings.save_setting("flash_remind_enabled", True)
        for _ in range(3):
            await rig.tick(stopped_run("auto"))
        assert rig.incidents() == []                              # 再打开等于刚启动：关着时那一回只当基线
    run(go())
    assert "闪购助手提醒：出错" not in capsys.readouterr().out


def test_the_settings_switch_saves_tells_every_page_and_takes_a_shown_one_away_at_once():
    async def go():
        rig = Rig()
        configs = lambda: [m for m in rig.p.server.sent if m.get("type") == "config"]   # noqa: E731
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == [FAILING_INCIDENT]
        await rig.p.handle_control({"type": "set_flash_remind", "value": False})
        assert rig.incidents() == []                              # 当场撤，不等下一跳
        assert settings.load_settings()["flash_remind_enabled"] is False
        assert configs()[-1] == {"type": "config", "flash_remind_enabled": False}
        assert rig.p.server.config["flash_remind_enabled"] is False
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == []
        await rig.p.handle_control({"type": "set_flash_remind", "value": True})
        assert configs()[-1] == {"type": "config", "flash_remind_enabled": True}
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.incidents() == [FAILING_INCIDENT]
        n = len(rig.p.server.sent)
        assert await rig.p.handle_control({"type": "set_flash_remind", "value": "false"}) is None   # 不是布尔：不理
        assert len(rig.p.server.sent) == n and settings.load_settings()["flash_remind_enabled"] is True
    run(go())


def test_a_failure_inside_never_stops_the_poll(monkeypatch, capsys):
    async def go():
        rig = Rig()

        async def boom(*a, **k):
            raise RuntimeError("x")
        monkeypatch.setattr(rig.p, "_incident", boom)
        await rig.tick(doc("running", paused_reason="error"))
        await rig.tick(doc("running", paused_reason="error"))
        assert rig.p._flash_base["conn"] == "ok"
    run(go())
    assert capsys.readouterr().out.count("闪购助手提醒：出错") == 1


# ---- 文字 --------------------------------------------------------------------------------------

def texts():
    async def go():
        rig = Rig()
        for _ in range(3):
            await rig.tick(doc("running", last_stop=stop(AT_OLD, "panel")))
        await rig.tick(stopped_run("auto"))
        await rig.tick(stopped_run("auto", running=True))
        for _ in range(6):
            await rig.tick(doc("awaiting"))
        await rig.tick(doc("running", paused_reason="error"))
        for _ in range(6):
            await rig.tick(("unreachable", None), dt=15)
        return {m["id"]: m for m in rig.sent() if m["level"] != "clear"}
    return run(go())


def test_the_text_is_a_pair_with_the_effect_first_and_observations_only():
    out = texts()
    assert set(out) == set(REMIND_INCIDENTS)
    causal = re.compile(r"(?i)because|due to|caused by|probably|likely|因为|由于|导致|可能是|原因")
    for key, msg in out.items():
        zh = str(msg["text"])
        with i18n.use("en"):
            en = i18n.render(msg)["text"]
        assert zh and en and en != zh and not CJK.search(en), key
        assert not causal.search(zh) and not causal.search(en), key
        assert "{" not in zh and "{" not in en, key
        assert "闪购" in zh, key
        # 四句全文在 test_i18n_protected 逐字钉着；这里钉每一句都说了续开停着、不换行（换行以后的会被收起来）
        assert "续开" in zh and "utomatic renewals" in en and "\n" not in zh, key
    assert str(out[STOPPED_INCIDENT]["text"]) == "闪购已停止，不再自动续开"


def test_the_new_file_leaves_no_secrets_or_requests_behind():
    """只读轮询交出的状态：不发请求、不读密钥、不发控制指令。读语法树，注释和文档串不算。"""
    import ast
    src = (Path(__file__).resolve().parent.parent / "app" / "pipeline_flash_remind.py").read_text(encoding="utf-8")
    tree = ast.parse(src)
    names = {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)}
    names |= {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
    for banned in ("post_control", "_flash_post", "_flash_read_token", "read_control_token", "fetch_status",
                   "_flash_fetch", "_flash_control", "_open_flash_helper", "_flash_launch_run", "spawn_launcher", "audit"):
        assert banned not in names, banned
    assert json.dumps(sorted(names))                                         # 名字都是纯字符串
