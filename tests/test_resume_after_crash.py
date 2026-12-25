"""崩后接着听（app/pipeline_crash.py 的 resume_after_crash）：什么时候一句话都不说、没接着听时界面上说什么、
接着听时留下什么，以及「不许」的几件事（闪购助手、手机同看、notice）。全部用桩件：不联网、不起 ffmpeg、不加载模型。"""
import json
import os
import re
import time

import pytest

from app import crash_exit, flash_sale
from app.pipeline import Pipeline
from tests.helpers import run
from tests.test_resilience_stream import ROOM, make_pipeline

CRASH_RESTART = "session:crash_restart"
CRASH_RESUMED = "session:crash_resumed"


def _marker(**over):
    now = int(time.time())
    data = {"pid": 123, "url": ROOM, "media": None, "brand": None, "audit_file": "session-20261120-200000.jsonl",
            "started_at": now - 300, "beat": now - 30}
    data.update(over)
    return data


def _write(data):
    path = crash_exit.live_marker_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


def _note(**over):
    note = {"restart_no": 1, "prev_pid": 123, "prev_exit": -11, "prev_ran_sec": 300}
    note.update(over)
    return note


@pytest.fixture
def rig(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)
    started = []

    async def start_stream(url, media=None):
        started.append((url, media))

    p.start_stream = start_stream
    return p, server, started


def _incident_text(server):
    item = (server.config.get("incidents") or {}).get(CRASH_RESTART)
    return item["text"] if item else None


def _no_notice(server):
    return [m for m in server.messages if m.get("type") == "notice"] == []


def _crash_incidents(server):
    return [m for m in server.messages if m.get("type") == "incident"
            and str(m.get("id", "")).startswith("session:crash")]


# ---- 一句话都不说的几种（不读不删记号）----------------------------------------------------------

def test_a_plain_start_without_a_restart_note_is_silent_and_leaves_the_marker(rig, capsys):
    p, server, started = rig
    path = _write(_marker())
    assert run(p.resume_after_crash(None)) is False
    assert path.exists() and started == []
    assert _crash_incidents(server) == [] and _no_notice(server)
    assert "崩溃" not in capsys.readouterr().out


@pytest.mark.parametrize("attr,value", [("demo", True), ("url", "https://www.tiktok.com/@x/live")])
def test_demo_and_a_room_argument_are_silent_even_with_a_note(rig, capsys, attr, value):
    p, server, started = rig
    setattr(p.args, attr, value)
    path = _write(_marker())
    assert run(p.resume_after_crash(_note())) is False
    assert path.exists() and started == [] and _crash_incidents(server) == [] and _no_notice(server)
    assert "崩溃" not in capsys.readouterr().out


# ---- 没接着听：每一行只弹自己那一句，记号读完就删 --------------------------------------------------

ROW3 = "程序意外退出，已重新打开"
ROW4 = "程序意外退出，监听已停止\nLiveCueDesk 已重新打开。\n点「开始翻译」可继续监听。"
ROW5 = "程序意外退出，监听已停止\nLiveCueDesk 在 10 分钟内多次意外退出。\n点「开始翻译」可继续监听。"


def _cases():
    """记号给的是「怎么造」：用例真跑时拿那一刻的 now 现造。参数化在收集阶段就求值，整套一起跑时收集完到跑到这里
    早过了 120 秒，收集时造好的心跳已经不新鲜，short_run、bad_url 会先被判成 stale_beat。"""
    return [
        pytest.param("no_marker", None, _note(), ROW3, id="no_marker"),
        pytest.param("pid_mismatch", lambda now: _marker(pid=999), _note(), ROW3, id="pid_mismatch-other_pid"),
        pytest.param("pid_mismatch", lambda now: _marker(pid="123"), _note(), ROW3, id="pid_mismatch-pid_as_string"),     # 记号里写成字符串：两边都是 int 才比
        pytest.param("stale_beat", lambda now: _marker(beat=now - 500), _note(), ROW4, id="stale_beat"),
        pytest.param("short_run", lambda now: _marker(started_at=now - 40, beat=now - 30), _note(), ROW4, id="short_run"),
        pytest.param("bad_url", lambda now: _marker(url="ftp://example.invalid/x"), _note(), ROW4, id="bad_url-not_http"),
        pytest.param("bad_url", lambda now: _marker(url=None), _note(), ROW4, id="bad_url-no_url"),
        pytest.param("not_first_crash", lambda now: _marker(), _note(restart_no=2), ROW5, id="not_first_crash-restart_2"),
        pytest.param("not_first_crash", lambda now: _marker(), _note(restart_no=None), ROW5, id="not_first_crash-restart_unknown"),
        pytest.param("not_first_crash", None, _note(restart_no=3), ROW5, id="not_first_crash-restart_3_no_marker"),
    ]


@pytest.mark.parametrize("reason,make_marker,note,text", _cases())
def test_each_negative_case_shows_only_its_own_line_and_deletes_the_marker(rig, capsys, reason, make_marker, note, text):
    p, server, started = rig
    if make_marker is not None:
        _write(make_marker(int(time.time())))                                  # 记号在这条用例真跑时现造
    assert run(p.resume_after_crash(note)) is False
    assert started == []
    assert _incident_text(server) == text
    assert [m["id"] for m in _crash_incidents(server)] == [CRASH_RESTART]      # 只弹这一条
    assert not crash_exit.live_marker_path().exists()                          # 读完（不管接不接）就删
    assert _no_notice(server)
    out = capsys.readouterr().out
    assert "没有自动接着听（{}）".format(reason) in out
    assert "[提示] {}\n".format({       # 终端：界面改短以前的原句
        ROW3: "LiveCueDesk 刚才意外退出过，已自动重新打开。",
        ROW4: "LiveCueDesk 刚才意外退出，已经重新打开，现在没在监听。要继续就点「开始翻译」。",
        ROW5: "LiveCueDesk 10 分钟里意外退出了不止一次，现在没在监听。要继续就点「开始翻译」。"}[text]) in out
    # 页面后连上也看得到：晚连上的页面从 hello 里拿 config["incidents"]
    assert server.config["incidents"][CRASH_RESTART]["text"] == text
    assert server.config["incidents"][CRASH_RESTART]["level"] == "warn"


def test_a_half_written_marker_counts_as_no_marker_and_is_removed(rig):
    p, server, started = rig
    path = crash_exit.live_marker_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text('{"pid": 123, "url": "https://', encoding="utf-8")
    assert run(p.resume_after_crash(_note())) is False
    assert _incident_text(server) == ROW3 and not path.exists()


def test_the_english_lines_are_paired_and_say_only_what_was_seen(rig):
    p, server, started = rig
    from app.i18n import Bi
    english = {
        "no_marker": "App quit unexpectedly and reopened",
        "stale_beat": "App quit unexpectedly. Monitoring stopped.\nLiveCueDesk has reopened.\n"
                      "Click Start to continue.",
        "not_first_crash": "App quit unexpectedly. Monitoring stopped.\n"
                           "LiveCueDesk quit more than once in 10 minutes.\nClick Start to continue.",
    }
    for reason, text_zh in (("no_marker", ROW3), ("stale_beat", ROW4), ("not_first_crash", ROW5)):
        text = p._crash_restart_text(reason)
        assert isinstance(text, Bi) and str(text) == text_zh and text.en == english[reason]
        assert "Click Start" in text.en or reason == "no_marker"
        for word in ("because", "due to", "probably", "likely"):
            assert word not in text.en


# ---- 接着听 -----------------------------------------------------------------------------------

def test_a_valid_marker_resumes_the_same_room_and_remembers_the_beat(rig, capsys):
    p, server, started = rig
    data = _marker(media="https://pull.example.invalid/live.flv", brand="acme")
    _write(data)
    assert run(p.resume_after_crash(_note())) is True
    assert started == [(ROOM, "https://pull.example.invalid/live.flv")]
    assert p._resume_reason == "crash" and p.brand == "acme"
    assert p._crash_resume == {"from_audit": data["audit_file"], "beat": data["beat"]}
    assert type(p._crash_resume["beat"]) is int
    assert not crash_exit.live_marker_path().exists()
    states = [(m["state"], m.get("detail", "")) for m in server.messages if m.get("type") == "status"]
    assert states and states[-1] == ("connecting", "正在恢复监听 @brisafakeperson…")
    assert [m for m in server.messages if m.get("type") == "status"][-1]["tone"] == "attn"        # 灯是黄的
    out = capsys.readouterr().out
    assert "崩溃后接着监听" in out and "https" not in out          # 终端行里没有地址、没有 media
    # 黄条不在这里发：_run_stream_inner 开头会清掉 session: 开头的提示，要在 _begin_session 里发
    assert _crash_incidents(server) == [] and _no_notice(server)


def test_the_note_from_the_environment_strings_connects_with_the_integer_in_the_marker(rig, monkeypatch):
    p, server, started = rig
    _write(_marker(pid=123))
    for key, value in (("TLT_CRASH_RESTART", "1"), ("TLT_RESTART_NO", "1"), ("TLT_PREV_PID", "123"),
                       ("TLT_PREV_EXIT", "70"), ("TLT_PREV_RAN_SEC", "300")):
        monkeypatch.setenv(key, value)
    note = crash_exit.take_restart_note()
    assert run(p.resume_after_crash(note)) is True and len(started) == 1


def test_the_resumed_banner_says_at_least_and_mentions_alerts_only_when_they_were_on(rig):
    p, server, started = rig
    beat = int(time.time()) - 95
    p._crash_resume = {"from_audit": "session-x.jsonl", "beat": beat}
    run(p._publish_crash_resumed(True))
    item = server.config["incidents"][CRASH_RESUMED]
    assert item["level"] == "warn" and "违禁词报警" in item["text"] and "至少 9" in item["text"]
    sec = int(re.search(r"至少 (\d+) 秒", item["text"]).group(1))
    assert str(item["text"]) == (
        "监听：已恢复，至少 {} 秒未监听\n程序曾意外退出。\n中断期间没有字幕和违禁词报警。").format(sec)
    assert item["text"].en == ("Monitoring: Resumed · At least {} sec missed\nThe app quit unexpectedly.\n"
                               "No captions or banned-term alerts during the gap.").format(sec)
    assert p._crash_resume is None                                  # 只发一次
    run(p._publish_crash_resumed(True))
    assert len([m for m in server.messages if m.get("id") == CRASH_RESUMED]) == 1
    p._crash_resume = {"from_audit": "session-x.jsonl", "beat": beat}
    run(p._publish_crash_resumed(False))
    text = server.config["incidents"][CRASH_RESUMED]["text"]
    assert "违禁词" not in text and "没有字幕" in text
    sec = int(re.search(r"至少 (\d+) 秒", text).group(1))
    assert str(text) == (
        "监听：已恢复，至少 {} 秒未监听\n程序曾意外退出。\n中断期间没有字幕。").format(sec)
    assert text.en == ("Monitoring: Resumed · At least {} sec missed\nThe app quit unexpectedly.\n"
                       "No captions during the gap.").format(sec)
    assert _no_notice(server)


def test_session_start_gets_the_crash_fields_only_for_a_crash_resume(rig):
    p, server, started = rig
    p._resume_reason = "crash"
    beat = int(time.time()) - 40
    p._crash_resume = {"from_audit": "session-x.jsonl", "beat": beat}
    extras = p._update_session_extras()
    assert extras["resumed_after"] == "crash" and extras["resumed_from"] == "session-x.jsonl"
    assert extras["crash_last_beat_at"] == beat and type(extras["crash_last_beat_at"]) is int
    # 其它场次：没有这两个键，和以前逐字节相同；没走到发提示的旧记录也被清掉
    p._resume_reason = "update"
    plain = p._update_session_extras()
    assert plain["resumed_after"] == "update" and "resumed_from" not in plain and "crash_last_beat_at" not in plain
    assert p._crash_resume is None
    assert set(p._update_session_extras()) == set(plain)


def test_a_stale_crash_resume_mark_is_dropped_when_a_much_later_session_opens(rig):
    """接着听没开起来（主播下播了、没网），几小时后手点开始：这一场不带 crash 的字段。"""
    p, server, started = rig
    p._resume_reason = "crash"
    p._crash_resume = {"from_audit": "session-x.jsonl", "beat": int(time.time()) - 3 * 3600}
    extras = p._update_session_extras()
    assert extras["resumed_after"] is None and "resumed_from" not in extras
    assert p._crash_resume is None and p._resume_reason is None


def test_a_resume_start_that_never_opened_a_session_clears_both_marks(rig):
    p, server, started = rig
    p._resume_reason = "crash"
    p._crash_resume = {"from_audit": "session-x.jsonl", "beat": int(time.time()) - 40}
    p._stream_task = None
    p._clear_unused_crash_resume()
    assert p._crash_resume is None and p._resume_reason is None


def test_discard_live_marker_deletes_and_never_raises(rig, monkeypatch):
    p, server, started = rig
    path = _write(_marker())
    p.discard_live_marker()
    assert not path.exists()
    p.discard_live_marker()                                          # 没有也不抛
    _write(_marker())
    monkeypatch.setattr(os, "remove", lambda *a, **k: (_ for _ in ()).throw(OSError("read-only")))
    p.discard_live_marker()


# ---- 不许项 -------------------------------------------------------------------------------------

def test_resuming_never_touches_the_flash_helper_or_the_phone_share(rig, monkeypatch):
    p, server, started = rig

    def forbidden(*a, **k):
        raise AssertionError("崩后接着听不许碰闪购")

    for name in ("_open_flash_helper", "_flash_launch_run", "_flash_control", "_flash_arm_start"):
        monkeypatch.setattr(Pipeline, name, forbidden)
    monkeypatch.setattr(flash_sale, "spawn_launcher", forbidden)
    _write(_marker())
    assert run(p.resume_after_crash(_note())) is True
    _write(_marker(pid=1))
    run(p.resume_after_crash(_note()))
    assert not getattr(p, "viewer_share_enabled", False)


def test_the_resume_module_has_no_flash_or_notice_calls_in_its_source():
    from pathlib import Path
    text = (Path(__file__).resolve().parent.parent / "app" / "pipeline_crash.py").read_text(encoding="utf-8")
    for banned in ("_open_flash_helper(", "_flash_launch_run(", "_flash_control(", "_flash_arm_start(",
                   "spawn_launcher(", '"notice"', "enable_viewer_share", "start_viewer_share"):
        assert banned not in text, banned
