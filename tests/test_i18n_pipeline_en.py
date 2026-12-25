"""pipeline.py、pipeline_engine.py、pipeline_disk.py 的英文场景（spec §12.1 G7 / G8）。

前半是会话生命周期、健康提示、持续提示、审计类提示（提交 M5a）；后半是翻译引擎的回退与报错、
额度、HTTP 429、报警译文的 why、一键更新暂停、演示模式、本地模型下载、磁盘删除（提交 M5b）。

G7：真的 Pipeline 加记录用的 CaptionServer（tests/test_resilience_stream.py 的 make_pipeline），在
i18n.use("en") 下跑完一段真实流程，这两个提交拥有的消息类型（status / notice / incident /
health / comment_source / alert_update）里，界面文字渲染成英文后没有中文。输入挑得不经过别的
模块的文字：自检项的名字用成对的替身，拿不到流地址时没有浏览器观察（advice 为空），解析失败用
ASCII 的 ResolveError，引擎名换成 ASCII 的替身（translator.engine_label 由它自己的迁移提交写英文）。
别的模块（selfcheck、resolver、browser_login、translator、updater、diskspace……）的句子由各自的
迁移提交补，跨模块组合留给收紧闸的提交。

G8：同一段流程在中文、英文下各跑一次，审计 JSONL 与终端输出逐字节相同（不变量 2），
借用 tests/test_i18n_backend_en.py 的骨架。

模板写坏时这里直接抛（NET="strict"），不像生产里那样退回中文、只打一行警告。
"""
import asyncio
import json
import re
import time
from types import SimpleNamespace

import pytest

import app.asr
from app import i18n
from app import pipeline as pipeline_mod
from app import resolver as resolver_mod
from app import settings as settings_mod
from app.i18n import CJK, L
from app.pipeline import Pipeline, _ASRSlot
from app.resolver import ResolveError
from tests.helpers import run
from tests.test_i18n_backend_en import assert_language_independent, run_in_both_languages
from tests.test_resilience_stream import (DIRECT, ROOM, T0, audit_rows, make_pipeline, of_type,
                                          scripted_resolve)

EN = i18n.EN
OWNED = ("status", "notice", "incident", "health", "comment_source", "alert_update")


@pytest.fixture(autouse=True)
def _broken_templates_raise(monkeypatch):
    monkeypatch.setattr(i18n, "NET", "strict")


def english_ui(messages, types=OWNED):
    """这些类型的消息里，每一句界面文字渲染成英文：[(类型, 路径, 英文)]。"""
    out = []
    for msg in messages:
        if msg.get("type") not in types:
            continue
        for path, value in i18n.ui_values(msg):
            if isinstance(value, str) and value:
                out.append((msg["type"], path, i18n.render(value, EN)))
    return out


def assert_no_chinese(texts):
    bad = [t for t in texts if CJK.search(t[2])]
    assert not bad, bad


def statuses_en(server):
    return [i18n.render(d, EN) for _, d in server.statuses]


def incidents_en(server, key):
    return [i18n.render(m["text"], EN) for m in server.incidents(key) if m["level"] != "clear"]


# ---- 固定句子与拼进别的句子里的片段 ----------------------------------------------------------

def test_fixed_texts_and_fragments_read_as_english():
    assert [i18n.render(Pipeline._duration_text(s), EN) for s in (30, 300, 7260)] == [
        "30 sec", "5 min", "2 hr 1 min"]
    assert [Pipeline._duration_text(s) for s in (30, 300, 7260)] == ["30 秒", "5 分钟", "2 小时 1 分钟"]
    p = Pipeline.__new__(Pipeline)
    assert i18n.render(p._gap_lead({"diverged": True}), EN) == (
        "This computer just resumed after sleep or suspension.")
    assert i18n.render(p._gap_lead({"sec": 300}), EN) == "The app wasn’t running for about 5 min."


def test_audit_texts_read_as_english():
    gap = {"from": "2026-09-29T14:01:02", "to": "2026-09-29T14:03:04",
           "lost_records": 3, "retained_records": 2}
    audit = SimpleNamespace(last_error="OSError 28", last_gap=gap)
    assert i18n.render(Pipeline._audit_failing_text(audit), EN) == (
        "Audit Log: Can’t write. Some records will be lost.\n"
        "The app keeps retrying. Alerts still show. Their records are held in memory and written when "
        "possible.\n"
        "Other records from this period aren’t written later.\n"
        "OSError 28")
    # 没拿到系统的错误信息：那一行整个不写
    bare = i18n.render(Pipeline._audit_failing_text(SimpleNamespace()), EN)
    assert bare.split("\n")[-1] == "Other records from this period aren’t written later."
    assert i18n.render(Pipeline._audit_recovered_text(audit), EN) == (
        "Audit Log: Resumed · 3 records missing\n"
        "Writing failed from 14:01:02 to 14:03:04. Missing: 3. Written afterward: 2 (alerts and session "
        "info).")
    assert Pipeline._audit_recovered_text(audit) == (
        "审计日志：已恢复 · 缺失 3 条记录\n14:01:02至14:03:04写入失败，缺失 3 条，已补写 2 条（报警和场次信息）。")
    unwritten = Pipeline._audit_unwritten_text({"since": "2026-09-29T14:01:02", "lost": 4,
                                                "retained": 1})
    # 主行是两个数相加（确定丢的 4 + 没能补写的 1），详情里分开写
    assert i18n.render(unwritten, EN) == (
        "Audit Log: Didn’t resume · 5 records not written\n"
        "Writing failed from 14:01:02. Alert and session records: 1. Other records: 4.\n"
        "Alerts from this period were only shown on screen.")
    assert unwritten.split("\n")[:2] == [
        "审计日志：未恢复 · 5 条记录未写入", "自14:01:02起写入失败，未写入的记录中，报警和场次记录 1 条，其他 4 条。"]
    unknown = Pipeline._audit_unwritten_text({"since": "2026-09-29T14:01:02", "lost": 4})
    assert unknown.split("\n")[0] == "审计日志：未恢复", "有一个数拿不到：主行不写数"
    assert not CJK.search(i18n.render(unwritten, EN))


# ---- 一场从开始到放弃：状态行、提示、弹幕状态 -------------------------------------------------

@pytest.fixture(autouse=True)
def _v1_reconnect_words(v1_reconnect):
    """这个文件钉的是 V1 那几句重连英文（「attempt N of M」、放弃）：显式钉在 V1 上。V2 的重连英文
    （本场第几次中断、用同一个流地址、查询次数到上限）在 tests/test_reconnect_v2.py 逐字比对。"""


def test_a_session_that_loses_the_network_and_gives_up_is_english(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)
    p.NETWORK_GIVE_UP_SEC = 60.0

    async def unreachable():
        return False, "timeout"

    async def fake_session(media, *a, **k):
        return True, 60.0

    scripted_resolve(monkeypatch, ["http://cdn/a.flv"])
    monkeypatch.setattr(resolver_mod, "tiktok_reachable", unreachable)
    monkeypatch.setattr(p, "_stream_session", fake_session)
    with i18n.use(EN):
        run(p._run_stream_inner(ROOM))
    assert_no_chinese(english_ui(server.messages))
    texts = statuses_en(server)
    assert texts[0] == "Live stream: Looking up the stream URL…"
    main, more = texts[1].split("\n")
    assert main == "Speech model: Loading…" and "Downloads the first time only (" in more
    assert texts[2:4] == ["Live stream: Connecting…",
                          "Live stream: Interrupted. Reconnecting in 2 sec…\nAttempt 1 of 6."]
    main, more = texts[4].split("\n")
    assert main.startswith("Network: Can’t reach TikTok · Not monitoring for ")
    assert more == "The app reconnects when the network is back."
    assert texts[-1] == ("Monitoring: Stopped · Can’t reach TikTok\n"
                         "Couldn’t reach www.tiktok.com for over 1 min.\n"
                         "When the network is back, click Start.")
    notices = [t for kind, _, t in english_ui(server.messages) if kind == "notice"]
    assert notices == ["No usable banned terms. No alerts will show.\n"
                       "Edit banned_terms.txt, then start again."]
    comments = [t for kind, _, t in english_ui(server.messages) if kind == "comment_source"]
    assert comments == ["Off (launch option)\nComments are turned off by the --no-comments launch option."]


def test_reconnects_that_never_get_audio_end_with_an_english_error(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)

    async def empty_round(media, *a, **k):
        return False, 0.0

    scripted_resolve(monkeypatch, ["http://cdn/dead.flv"] * 6)
    monkeypatch.setattr(p, "_stream_session", empty_round)
    with i18n.use(EN):
        run(p._run_stream_inner(ROOM))
    assert_no_chinese(english_ui(server.messages))
    assert server.statuses[-1][0] == "error"
    assert statuses_en(server)[-1] == (
        "Monitoring: Stopped · Couldn’t reconnect\n"
        "The stream was interrupted several times and couldn’t reconnect.\n"
        "1. Check that the stream is still live and your network is working.\n"
        "2. Click Start.")


def test_an_ended_answer_right_after_sleep_is_rechecked_in_english(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)
    sessions = []

    async def fake_session(media, *a, sess=None, **k):
        sessions.append(media)
        if len(sessions) == 1:
            sess["gap"] = {"from": T0, "to": T0 + 1390, "sec": 1380.0, "diverged": True}
        return True, 60.0

    async def probe(url):
        return 2, ""

    scripted_resolve(monkeypatch, ["http://cdn/a.flv",
                                   ResolveError("offline", kind="offline", status=4),
                                   "http://cdn/b.flv",
                                   ResolveError("offline", kind="offline", status=4)])
    monkeypatch.setattr(resolver_mod, "probe_room_status", probe)
    monkeypatch.setattr(p, "_stream_session", fake_session)
    with i18n.use(EN):
        run(p._run_stream_inner(ROOM))
    assert_no_chinese(english_ui(server.messages))
    texts = statuses_en(server)
    assert [t for t in texts if "Checking again" in t] == [
        "Live stream: Checking the stream status…\n"
        "This computer just resumed after sleep or suspension.\n"
        "TikTok returned: ended (status 4).\n"
        "Checking again in 30 sec."]
    assert server.statuses[-1][0] == "ended" and texts[-1] == ""


def test_a_direct_url_that_stops_serving_after_sleep_is_english(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)
    sessions = []

    async def fake_session(media, *a, sess=None, **k):
        sessions.append(media)
        sess["gap"] = {"from": T0, "to": T0 + 1390, "sec": 1380.0, "diverged": True}
        return True, 60.0

    async def dead(url, timeout=8):
        return False

    async def passthrough(url, cookies=None, cookies_browser="auto", trace=None):
        return url

    monkeypatch.setattr(resolver_mod, "resolve_stream_url", passthrough)
    monkeypatch.setattr(resolver_mod, "_media_url_works", dead)
    monkeypatch.setattr(p, "_stream_session", fake_session)
    with i18n.use(EN):
        run(p._run_stream_inner(DIRECT))
    assert_no_chinese(english_ui(server.messages))
    texts = statuses_en(server)
    assert texts[texts.index("Live stream: Connecting…") + 1] == (
        "Live stream: No data. Retrying in 2 sec.\n"
        "This computer just resumed after sleep or suspension.\n"
        "Attempt 1 of 5.")
    assert texts[-1] == ("Monitoring: Stopped · No data from the stream URL\n"
                         "Enter the live link or a new stream URL, then click Start.")


# ---- 持续提示：电脑休眠、音频到达率、设置文件损坏、审计 ------------------------------------------

def _gap_pipeline(monkeypatch, tmp_path):
    from app.audit import AuditLog
    p, server = make_pipeline(monkeypatch, tmp_path)
    p.audit = AuditLog(room_url=ROOM, log_dir=tmp_path / "logs")
    sess = p._session_state = p._new_session_state(p.audit)
    sess["clock"] = (T0, 500.0)
    return p, server, sess


def test_clock_gaps_and_audio_events_are_english(monkeypatch, tmp_path):
    p, server, sess = _gap_pipeline(monkeypatch, tmp_path)
    with i18n.use(EN):
        run(p._check_clock_gap(10, now=(T0 + 1390.0, 510.0)))       # 单调时钟停住：休眠
        run(p._check_clock_gap(10, now=(T0 + 1460.0, 570.0)))       # 两个钟一起多走：没运行
        run(p._on_audio_events(sess, [("quiet", {"audio_sec": 45.0})]))
        # 跨轮覆盖率偏低（session:audio_rate 改由它驱动）：开播 4 分钟、只收到 100 秒
        watch = sess["watch"]
        watch.cov_start = 1000.0
        for i in range(100):
            watch.note_audio(1.0, 1000.0 + i, T0 + i)
        sess["break_no"] = 6
        run(p._check_coverage(sess, 1240.0))
        run(p._check_coverage(sess, 1240.0))
    assert_no_chinese(english_ui(server.messages))
    first, second = incidents_en(server, "session:clock_gap")
    lines = first.split("\n")
    assert lines[0] == "Computer slept for about 23 min. Not monitored."
    assert lines[1].endswith(": this computer was asleep or suspended and wasn’t monitoring.")
    assert lines[2:] == ["During streams, keep the computer plugged in with the lid open."]
    lines = second.split("\n")
    assert lines[0] == "App wasn’t running for about 60 sec. Not monitored."
    assert lines[1].endswith(": the app wasn’t running and wasn’t monitoring.")
    assert lines[2:] == ["During streams, keep the computer plugged in and awake.", "Times this session: 2."]
    assert incidents_en(server, "session:audio_rate") == [
        "Stream audio: 42% received · Rest not checked for banned terms\n"
        "Measured over the last 4 min.\nInterruptions this session: 6."]
    assert incidents_en(server, "session:quiet_audio") == [
        "Stream audio: Too quiet · Not checked for banned terms\n"
        "45 sec of audio arrived below the speech recognition threshold and wasn’t transcribed.\n"
        "Monitoring continues."]
    p.audit.close()


def test_audit_trouble_during_a_session_is_english(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)

    class FakeAudit:
        path = tmp_path / "logs" / "session-x.jsonl"
        failing = True
        last_error = "OSError 28"
        last_gap = {"from": "2026-09-29T14:01:02", "to": "2026-09-29T14:03:04",
                    "lost_records": 3, "retained_records": 2}

        def detached(self):
            return True

    audit = FakeAudit()
    p.audit = audit
    p._audit_watch = {"audit": audit, "failing": False, "detached": False,
                      "disk_low": False, "errored": False}
    monkeypatch.setattr(Pipeline, "_log_free_bytes", staticmethod(lambda _a: 512 * 1024 ** 2))
    with i18n.use(EN):
        run(p._check_audit_health())
        audit.failing = False
        run(p._check_audit_health())
    assert_no_chinese(english_ui(server.messages))
    assert incidents_en(server, "session:audit-moved") == [
        "Audit Log: File moved · New records may be lost\n"
        "The file isn’t at its original location: {}.\n"
        "If it was deleted, new records are lost.\n"
        "To create a new file:\n1. Click Stop.\n2. Click Start.".format(audit.path)]
    assert incidents_en(server, "session:disk-low") == [
        "Storage: 0.5 GB left\n"
        "When storage runs out, the audit log can’t be written.\n"
        "See usage in Records and System > Storage."]
    written = incidents_en(server, "session:audit-write")
    assert written[0].startswith("Audit Log: Can’t write. Some records will be lost.\n")
    assert written[0].endswith("\nOSError 28")
    assert written[1].startswith("Audit Log: Resumed · 3 records missing\nWriting failed from 14:01:02 to 14:03:04.")


def test_a_damaged_settings_file_is_explained_in_english(monkeypatch, tmp_path, capsys):
    p, server = make_pipeline(monkeypatch, tmp_path)
    monkeypatch.setattr(settings_mod, "take_corrupt_notice", lambda: "settings.json.bad-1")
    with i18n.use(EN):
        run(p._announce_settings_backup())
    assert incidents_en(server, "settings-corrupt") == [
        "Settings file damaged. Set up again.\nChoose the translation engine and enter the API key "
        "again.\nThe old file was backed up as settings.json.bad-1."]
    assert "[提示] 设置文件损坏，已备份为 settings.json.bad-1；翻译引擎和密钥需要重新填写\n" in capsys.readouterr().out


# ---- 健康提示：积压三档、识别卡住 --------------------------------------------------------------

def test_health_levels_and_a_stalled_recognition_call_are_english(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)
    with i18n.use(EN):
        run(p._announce_health("lagging", 12.0))
        run(p._announce_health("degraded", 35.0))
        p.telemetry.audio_segments_dropped = 1
        run(p._announce_health("degraded", 70.0))
        p.telemetry.audio_segments_dropped = 3
        run(p._announce_health("degraded", 80.0))
        run(p._announce_health("ok", 0.0))
        p._asr_inflight = (100.0,)
        run(p._check_asr_stall({"audio_segments_dropped": 2, "audio_backlog_sec": 40.0},
                               now=170.0))
    assert_no_chinese(english_ui(server.messages))
    health = [i18n.render(m["text"], EN) for m in server.messages if m["type"] == "health"]
    assert health == [
        "Speech Recognition: 12 sec behind · Alerts delayed",
        "Speech Recognition: 35 sec behind · Audio may be dropped\n"
        "Speech recognition is still running. Banned-term alerts are delayed.\n"
        "Past 60 sec, the oldest audio is dropped and not checked for banned terms.",
        "Speech Recognition: 70 sec behind · 1 clip not checked for banned terms\n"
        "Audio more than 60 sec behind was dropped: 1 clip this session, not checked for banned terms.",
        "Speech Recognition: 80 sec behind · 3 clips not checked for banned terms\n"
        "Audio more than 60 sec behind was dropped: 3 clips this session, not checked for banned terms.",
        "✅ Speech recognition caught up. Detection is back to normal.",
        "Speech Recognition: No response for 70 sec · Alerts may be missed\n"
        "Audio more than 60 sec behind is dropped and not checked for banned terms. Dropped this "
        "session: 2.\n"
        "If this lasts several minutes, quit and reopen the app. Stop and Start don’t reload the model."]


def test_the_health_wording_on_screen_stays_out_of_the_audit_and_the_terminal(monkeypatch, tmp_path, capsys):
    """快要丢声音那一档：页面显示短句加详情，审计和终端照旧记原来那句。"""
    p, server = make_pipeline(monkeypatch, tmp_path)
    logged = []
    p.audit = type("Audit", (), {"health": lambda self, *a, **k: logged.append(k["text"])})()
    run(p._announce_health("degraded", 35.0))
    old = "🔴 检测已降级：识别落后 35 秒，仍在继续处理；积压超过 60 秒会开始丢弃最旧的音频"
    assert logged == [old] and "[健康] " + old in capsys.readouterr().out
    assert [str(m["text"]) for m in server.messages if m["type"] == "health"] == [
        "语音识别：延迟 35 秒 · 可能丢弃声音\n识别仍在继续，违禁词报警将延后。\n"
        "积压超过 60 秒后，最早的声音将被丢弃，不检测违禁词。"]


# ---- 识别模型：加载失败、连续出错恢复不了 ------------------------------------------------------

def test_speech_model_failures_are_english(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)
    config = {"backend": "ct2", "model": "small", "device": "cpu"}

    async def scenario():
        loop = asyncio.get_running_loop()
        got = await p._on_model_load_failed(OSError("cache unreadable"), config, loop)
        slot = _ASRSlot(object(), config=None, audit=None)
        switched = await p._on_asr_failures(slot, "boom", 3, 5.0, None, loop)
        return got, switched

    with i18n.use(EN):
        assert run(scenario()) == (None, False)
    assert_no_chinese(english_ui(server.messages))
    assert statuses_en(server)[-1] == (
        "Speech model: Couldn’t load · No captions or alerts\n"
        "1. Check the network and available storage.\n2. Click Start.\n"
        "3. If it still fails, reopen the app.\nct2/small: cache unreadable")
    failing = ("Speech Recognition: Not checking for banned terms · Reopen the app\n"
               "Failed 3 times in a row and can’t recover. Audio from that time wasn’t checked for "
               "banned terms.\n1. Quit and reopen the app.\n"
               "2. If it still fails, report it to the developer.")
    assert incidents_en(server, "session:asr-failing") == [failing]
    assert [i18n.render(m["text"], EN) for m in server.messages if m["type"] == "health"] == [
        failing]


def test_a_failed_model_load_ends_the_session_with_an_english_status(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)

    def broken(**kw):
        raise OSError("model cache unreadable")

    monkeypatch.setattr(app.asr, "create_transcriber", broken)
    scripted_resolve(monkeypatch, ["http://cdn/a.flv"])
    with i18n.use(EN):
        run(p._run_stream_inner(ROOM))
    assert_no_chinese(english_ui(server.messages))
    assert server.statuses[-1][0] == "error"
    assert statuses_en(server)[-1].startswith(
        "Speech model: Couldn’t load · No captions or alerts\n"
        "1. Check the network and available storage.\n2. Click Start.\n"
        "3. If it still fails, reopen the app.\n")
    assert of_type(audit_rows(tmp_path), "session_end")[0]["reason"] == "model_load_failed"


def test_the_catch_all_keeps_the_english_an_exception_carries(monkeypatch, tmp_path):
    """_run_stream 的兜底：异常带着界面文字（ui）时原样用它，中英都在；没带的写「内部错误」加异常自己的话。
    缺 ffmpeg 时 audio.py 抛的 RuntimeError 就带着，这里是它到界面的唯一出口。异常自己的那句进审计，不变
    （双击启动不带地址时，main.py 只在终端提醒缺组件，窗口照常打开）。"""
    from app import audio

    p, server = make_pipeline(monkeypatch, tmp_path)
    monkeypatch.setattr(audio, "find_ffmpeg", lambda: None)

    async def inner(url):
        async for _ in audio.FFmpegAudioSource("http://cdn/a.flv").frames():
            pass

    p._run_stream_inner = inner
    with i18n.use(EN):
        run(p._run_stream(ROOM))
    state, detail = server.statuses[-1]
    assert state == "error"
    assert str(detail) == "音频组件：未安装\n重新打开程序，将自动安装 ffmpeg。"
    assert i18n.render(detail, EN) == "Audio: Not installed\nReopen the app to install ffmpeg automatically."
    assert_no_chinese(english_ui(server.messages))

    async def other(url):
        raise RuntimeError(i18n.L("中文", "English"))

    p._run_stream_inner = other
    with i18n.use(EN):
        run(p._run_stream(ROOM))
    detail = server.statuses[-1][1]
    assert str(detail) == "监听：已停止 · 内部错误\n中文"
    assert i18n.render(detail, EN) == "Monitoring: Stopped · Internal error\nEnglish"


# ---- 开始、换主播、停止、地址不对 --------------------------------------------------------------

def test_start_switch_and_stop_acks_are_english(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)

    async def scenario():
        async def fake_start(url, media=None):
            return None

        real_start = p.start_stream
        p.start_stream = fake_start
        await p._start_with_ack("https://www.tiktok.com/@alice/live")
        p._stream_task = asyncio.ensure_future(asyncio.Event().wait())
        await asyncio.sleep(0)
        server.config["room_url"] = "https://www.tiktok.com/@alice/live"
        await p._start_with_ack("https://www.tiktok.com/@bob/live")
        p.start_stream = real_start
        await p.stop_stream()
        await p.handle_control({"type": "start", "url": "ftp://example.com/live"})

    with i18n.use(EN):
        run(scenario())
    assert_no_chinese(english_ui(server.messages))
    assert statuses_en(server) == [
        "",     # 回执就是「连接中」这个状态，不另带话
        "Switching to @bob…",
        "Stopping…",
        "",     # 停止之后横幅收起：空 detail，不再有「已停止。输入直播间地址…」
        "Address not valid. Must start with http:// or https://"]
    assert [d for _, d in server.statuses][:3] == [
        "", "正在切换至 @bob…", "正在停止…"]


# ---- G8：审计与终端和界面语言无关 --------------------------------------------------------------

async def _sleep_audio_and_health(p):
    sess = p._session_state = p._new_session_state(p.audit)
    sess["clock"] = (T0, 500.0)
    await p._check_clock_gap(10, now=(T0 + 1390.0, 510.0))
    await p._check_clock_gap(10, now=(T0 + 1460.0, 570.0))
    await p._on_audio_events(sess, [("low", {"audio_sec": 20.0, "wall_sec": 60.0}),
                                    ("quiet", {"audio_sec": 45.0})])
    await p._announce_health("lagging", 12.0)
    await p._announce_health("ok", 0.0)
    await p._incident("session:audit-write", "error",
                      Pipeline._audit_failing_text(SimpleNamespace(last_error="disk full")))


def test_audit_and_terminal_of_these_messages_do_not_depend_on_the_ui_language(tmp_path, capsys):
    results = run_in_both_languages(_sleep_audio_and_health, tmp_path, capsys)
    assert_language_independent(results)
    zh_audit, zh_out, zh_got = results[i18n.ZH]
    # 界面上改短了，终端照旧是改之前的原句（app/incident_log.py）
    assert re.search(r"^\[提示\] \S+ 电脑休眠或挂起了约 23 分钟，程序没有运行，这段时间的直播没有监听。"
                     r"直播期间请接电源、不要合盖$", zh_out, re.M), zh_out
    assert re.search(r"^\[提示\] 本场第 2 次：\S+ 程序约 .+没有运行，这段时间的直播没有监听。"
                     r"直播期间请接电源、不要让电脑休眠$", zh_out, re.M), zh_out
    assert "电脑休眠约 23 分钟，未监听" not in zh_out
    assert "[健康] ⚠️ 识别开始落后（积压 12 秒），报警会相应延迟" in zh_out
    assert "[健康] ✅ 识别已追上，检测恢复正常" in zh_out
    assert '"type": "clock_gap"' in "\n".join(zh_audit)
    _, _, en_got = results[i18n.EN]
    texts = [value for msg in en_got for _, value in i18n.ui_values(msg)]
    assert texts and not [t for t in texts if CJK.search(t)]
    assert zh_got[0]["text"] != en_got[0]["text"]


# =========================================================================================
# 提交 M5b：翻译引擎、额度、429、报警译文的 why、一键更新暂停、演示、本地模型下载、磁盘删除
# =========================================================================================

LABELS = {"deepl": "DeepL", "claude": "Claude", "openai": "OpenAI", "google": "Google",
          "hymt2": "Local Hy-MT2 1.8B"}


@pytest.fixture
def ascii_engine_labels(monkeypatch):
    """引擎的显示名由 translator.py 自己的迁移提交写英文；这里换成 ASCII，只看本提交的句子。"""
    from app import translator
    monkeypatch.setattr(translator, "engine_label", lambda name: LABELS.get(name, str(name)))


class FakeEngine:
    def __init__(self, name, status=None, said="", cooldown=0.0, streak=0, model=None,
                 raises=False):
        self.name, self.model = name, model
        self.last_error = (status, said) if status else None
        self.cooldown_until = time.monotonic() + cooldown if cooldown else 0.0
        self.fail_streak = streak
        self.raises = raises
        self.closed = False

    async def translate(self, text, target, source="auto", glossary=None):
        if self.raises:
            raise RuntimeError("timeout")
        return None

    async def close(self):
        self.closed = True


def notices_en(server):
    return [i18n.render(m["text"], EN) for m in server.messages if m.get("type") == "notice"]


def test_engine_trouble_is_explained_in_english(monkeypatch, tmp_path, ascii_engine_labels):
    p, server = make_pipeline(monkeypatch, tmp_path)
    monkeypatch.setattr(pipeline_mod, "create_translator", lambda name: None)

    async def scenario():
        p.translator = FakeEngine("deepl", status=429, cooldown=30.0)
        await p._note_engine_failure(p.translator)
        p.translator = FakeEngine("claude", status=401)
        await p._note_engine_failure(p.translator)
        await p._settle_engine_incident()
        p.translator = FakeEngine("openai", status=404, model="gpt-x")
        await p._note_engine_failure(p.translator)
        p.translator = FakeEngine("hymt2", status=500, said="model not found", streak=3)
        await p._note_engine_failure(p.translator)

    with i18n.use(EN):
        run(scenario())
    assert_no_chinese(english_ui(server.messages))
    assert notices_en(server) == [
        "Translation paused for 30 sec. Showing the original text.\n"
        "Banned-term alerts aren’t affected. The app then retries automatically."]
    assert incidents_en(server, Pipeline.ENGINE_INCIDENT) == [
        "Translation Engine: Claude API key not accepted · Banned-term alerts not affected\n"
        "Captions show the original text. Retrying every 120 sec.\n"
        "1. Click Stop.\n"
        "2. In Captions > Translation Engine, re-enter the API key or choose another engine.\n"
        "Code 401",
        "Translation Engine: Claude API key not accepted\n"
        "Later captions in this session show only the original text. Banned-term alerts weren’t "
        "affected.\n"
        "In Captions > Translation Engine, re-enter the API key or choose another engine. The app tries "
        "again next session.\n"
        "Code 401",
        "Translation Engine: OpenAI model unavailable · Banned-term alerts not affected\n"
        "Captions show the original text. Retrying every 120 sec.\n"
        "1. Click Stop.\n"
        "2. Choose another engine in Captions > Translation Engine.\n"
        "Code 404 (model gpt-x)",
        "Translation Engine: No translation from Local Hy-MT2 1.8B · Banned-term alerts not affected\n"
        "No translation 3 times in a row. Captions show the original text.\n"
        "1. Click Stop.\n"
        "2. Choose another engine in Captions > Translation Engine.\n"
        "Ollama returned code 500: model not found"]
    # 直播中挂着的那几条先说「停止」（直播中首页隐藏，专家审查 U4）；停止后改写的那条（第二条）不用说。
    # 中文臂同样，位置一律写「字幕 > 翻译引擎」（V5）
    zh = [i18n.render(m["text"], i18n.ZH) for m in server.incidents(Pipeline.ENGINE_INCIDENT)
          if m["level"] != "clear"]
    assert len(zh) == 4
    assert all("在「字幕 > 翻译引擎」中" in t for t in zh), zh
    assert ["1. 点「停止」。" in t.split("\n") for t in zh] == [True, False, True, True], zh
    # 报警受不受影响在主行说（直播中的那几条）；停了以后不是正在发生的事，放详情
    assert ["违禁词报警不受影响" in t.split("\n")[0] for t in zh] == [True, False, True, True], zh


def test_engine_fallbacks_are_explained_in_english(monkeypatch, tmp_path, ascii_engine_labels):
    p, server = make_pipeline(monkeypatch, tmp_path)
    made = []

    def fake_create(name):
        made.append(name)
        return FakeEngine(["hymt2", "google", "hymt2"][len(made) - 1])

    monkeypatch.setattr(pipeline_mod, "create_translator", fake_create)

    async def scenario():
        p.translator = FakeEngine("claude", status=403)
        await p._note_engine_failure(p.translator)          # 本机有本地模型：本场改用它
        p.translator = old = FakeEngine("deepl")
        await p._quota_fallback(old)                        # 额度用完，只有 Google
        p.translator = old = FakeEngine("deepl")
        await p._quota_fallback(old)                        # 额度用完，改用本地引擎

    with i18n.use(EN):
        run(scenario())
    assert_no_chinese(english_ui(server.messages))
    assert notices_en(server) == [
        "Claude unavailable. Using Local Hy-MT2 1.8B.\n"
        "Claude returned code 403.\n"
        "This session is translated on this computer.\n"
        "1. Click Stop.\n"
        "2. In Captions > Translation Engine, re-enter the API key.\n"
        "3. Choose Claude again and click Save.",
        "DeepL quota used up. Captions are sent to Google.\n"
        "The DeepL free quota is used up, and no local model is available on this computer.\n"
        "After you upgrade or renew DeepL, click Stop and choose DeepL again in "
        "Captions > Translation Engine.",
        "DeepL quota used up. Using Local Hy-MT2 1.8B.\n"
        "This session is translated on this computer.\n"
        "After you upgrade or renew DeepL, click Stop, choose DeepL in Captions > Translation Engine and "
        "click Save."]
    assert i18n.render(p.args.translator_note, EN) == notices_en(server)[-1]


def test_engine_fallbacks_say_the_same_thing_in_chinese(monkeypatch, tmp_path):
    """上面那几句的中文整句，引擎名用真的（不套 ascii_engine_labels）。代码 404 才带模型名；DeepL 没有模型名可带。
    DeepL 改走 Google 那一句由 tests/notice.test.mjs 钉着。"""
    p, server = make_pipeline(monkeypatch, tmp_path)
    monkeypatch.setattr(pipeline_mod, "create_translator", lambda name: FakeEngine("hymt2"))

    async def scenario():
        for engine in (FakeEngine("claude", status=403),
                       FakeEngine("openai", status=404, model="gpt-x"),
                       FakeEngine("deepl", status=404)):
            p.translator = engine
            await p._note_engine_failure(engine)
        p.translator = old = FakeEngine("deepl")
        await p._quota_fallback(old)

    run(scenario())
    zh = [i18n.render(m["text"], i18n.ZH) for m in server.messages if m["type"] == "notice"]
    assert zh == [
        "Claude 不可用，已改用本地 Hy-MT2 1.8B\n"
        "Claude 返回代码 403。\n"
        "本场在本机翻译。\n"
        "1. 点「停止」。\n"
        "2. 在「字幕 > 翻译引擎」中重新填写密钥。\n"
        "3. 重新选择 Claude，点「保存」。",
        "OpenAI 兼容接口不可用，已改用本地 Hy-MT2 1.8B\n"
        "OpenAI 兼容接口返回代码 404（模型 gpt-x）。\n"
        "本场在本机翻译。\n"
        "1. 点「停止」。\n"
        "2. 在「字幕 > 翻译引擎」中更换模型。\n"
        "3. 重新选择 OpenAI 兼容接口，点「保存」。",
        "DeepL 不可用，已改用本地 Hy-MT2 1.8B\n"
        "DeepL 返回代码 404。\n"
        "本场在本机翻译。\n"
        "1. 点「停止」。\n"
        "2. 在「字幕 > 翻译引擎」中更换模型。\n"
        "3. 重新选择 DeepL，点「保存」。",
        "DeepL 额度已用完，已改用本地 Hy-MT2 1.8B\n"
        "本场在本机翻译。\n"
        "DeepL 升级或续费后，点「停止」，在「字幕 > 翻译引擎」中选择 DeepL，点「保存」。"]


def test_every_engine_hint_shown_while_monitoring_says_click_stop_first(
        monkeypatch, tmp_path, ascii_engine_labels):
    """直播中出现的引擎提示，叫人去换引擎、换模型、填密钥之前都先说「停止」：直播中首页整块隐藏
    （专家审查 U4）。位置一律写「字幕 > 翻译引擎」（V5）。上面两条只钉了其中几句；这里把直播中会出现的
    每一句都过一遍，中英两臂都查：401、404 的持续提示，Claude 连续 400、402 的持续提示，本地引擎连续
    出错的持续提示，以及本场改用本地模型后 403 和 404 两种「怎么换回来」。"""
    p, server = make_pipeline(monkeypatch, tmp_path)
    local = {"on": False}
    monkeypatch.setattr(pipeline_mod, "create_translator",
                        lambda name: FakeEngine("hymt2") if local["on"] else None)
    streak = Pipeline.ENGINE_ERROR_STREAK

    async def scenario():
        for engine in (FakeEngine("claude", status=401),
                       FakeEngine("openai", status=404, model="gpt-x"),
                       FakeEngine("claude", status=400, model="claude-x", streak=streak,
                                  said="invalid_request_error: bad request."),
                       FakeEngine("claude", status=402, model="claude-x", streak=streak,
                                  said="billing_error: credit balance"),
                       FakeEngine("hymt2", status=500, said="model not found", streak=streak)):
            p.translator = engine
            await p._note_engine_failure(engine)
        local["on"] = True                                   # 本机有本地模型：本场改用它
        for engine in (FakeEngine("claude", status=403),
                       FakeEngine("openai", status=404, model="gpt-x")):
            p.translator = engine
            await p._note_engine_failure(engine)

    with i18n.use(EN):
        run(scenario())
    assert_no_chinese(english_ui(server.messages))
    shown = ([m["text"] for m in server.incidents(Pipeline.ENGINE_INCIDENT) if m["level"] != "clear"]
             + [m["text"] for m in server.messages if m.get("type") == "notice"])
    assert len(shown) == 7, shown
    zh = [i18n.render(t, i18n.ZH) for t in shown]
    en = [i18n.render(t, EN) for t in shown]
    # 前五条是持续提示、后两条是改用本地模型的页脚提示，都按步骤写：先「1. 点「停止」。」，再「2. 在「字幕 > 翻译引擎」中…」
    assert all("1. 点「停止」。\n2. 在「字幕 > 翻译引擎」中" in t for t in zh), zh
    assert all(t.index("1. Click Stop.") < t.index("Captions > Translation Engine") for t in en), en
    # 审查时没有断言钉住的两句，写出全文：Claude 连续 400 的持续提示、改用本地模型后 404 的换回办法
    assert zh[2] == ("翻译引擎：Claude 返回错误 · 违禁词报警不受影响\n字幕显示原文。\n1. 点「停止」。\n"
                     "2. 在「字幕 > 翻译引擎」中更换引擎。\n"
                     "返回代码 400（模型 claude-x）：invalid_request_error: bad request")
    assert en[2] == ("Translation Engine: Claude returned an error · Banned-term alerts not affected\n"
                     "Captions show the original text.\n1. Click Stop.\n"
                     "2. Choose another engine in Captions > Translation Engine.\n"
                     "Code 400 (model claude-x): invalid_request_error: bad request")
    assert "2. 在「字幕 > 翻译引擎」中更换引擎。" in zh[3]
    assert zh[6].endswith("\n1. 点「停止」。\n2. 在「字幕 > 翻译引擎」中更换模型。\n3. 重新选择 OpenAI，点「保存」。"), zh[6]
    assert en[6] == ("OpenAI unavailable. Using Local Hy-MT2 1.8B.\n"
                     "The OpenAI returned code 404 (model gpt-x).\n"      # 夹具里兼容接口的名字换成了 OpenAI
                     "This session is translated on this computer.\n"
                     "1. Click Stop.\n"
                     "2. In Captions > Translation Engine, change the model.\n"
                     "3. Choose OpenAI again and click Save.")


def test_choosing_an_engine_that_is_not_ready_is_english(monkeypatch, tmp_path,
                                                         ascii_engine_labels):
    from app.translator import HYMT2_LARGE
    p, server = make_pipeline(monkeypatch, tmp_path)
    monkeypatch.setattr(Pipeline, "_stream_active", lambda self: True)

    def refuse(name):
        raise RuntimeError(L("缺少密钥", "The API key is missing."))

    monkeypatch.setattr(pipeline_mod, "create_translator", refuse)

    async def scenario():
        p.translator = FakeEngine("deepl")
        await p._keep_engine_until_model("hymt2-7b", HYMT2_LARGE)
        p.translator = None
        await p._keep_engine_until_model("hymt2-7b", HYMT2_LARGE)
        await p.set_engine("deepl")                         # 建引擎抛出的界面文字原样带英文

    with i18n.use(EN):
        run(scenario())
    assert_no_chinese(english_ui(server.messages))
    assert notices_en(server) == [
        "Hy-MT2 7B not downloaded. Captions still sent to DeepL.\nDeepL is used for this session.\n"
        "The model downloads after you click Stop.",
        "Hy-MT2 7B not downloaded. Original text only.\nThe model downloads after you click Stop.",
        "Not switched · The API key is missing."]
    assert i18n.render(server.messages[-1]["text"], i18n.ZH) == "未切换 · 缺少密钥"


@pytest.mark.parametrize("engine,zh,english", [
    ("openai", "未切换 · 未配置接口密钥", "Not switched · No OpenAI-compatible API key"),
    ("deepl", "未切换 · 未配置 DeepL 密钥", "Not switched · No DeepL API key"),
    ("claude", "未切换 · 未配置 Claude 密钥", "Not switched · No Claude API key")])
def test_saving_without_a_key_says_whose_key_is_missing(monkeypatch, tmp_path, engine, zh, english):
    """没填密钥就点「保存」：建引擎的地方是真的（translator.create_translator），整句中英逐字。"""
    from app import translator
    p, server = make_pipeline(monkeypatch, tmp_path)
    monkeypatch.setattr(translator, "api_key", lambda name: None)
    before = p.translator
    run(p.set_engine(engine))
    (text,) = [m["text"] for m in server.messages if m["type"] == "notice"]
    assert (str(text), i18n.render(text, EN)) == (zh, english)
    assert p.translator is before


def test_alert_translation_reasons_are_short_english_fragments(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)

    async def no_strong():
        return None

    monkeypatch.setattr(p, "_strong_translator", no_strong)

    async def scenario():
        p.translator = None
        await p._translate_alert([1], "hola amigos", "es")          # 没有引擎
        p.telemetry.set_backlog(20.0)
        await p._translate_alert([2], "hola amigos", "es")          # 识别在积压
        p.telemetry.set_backlog(0.0)
        p.translator = FakeEngine("hymt2", raises=True)
        await p._translate_alert([3], "hola amigos", "es")          # 译的时候出错

    with i18n.use(EN):
        run(scenario())
    assert_no_chinese(english_ui(server.messages))
    whys = [i18n.render(m["why"], EN) for m in server.messages if m["type"] == "alert_update"]
    assert whys == ["no translation engine is available",
                    "skipped while speech recognition is behind",
                    "translation timed out or failed"]
    # 电脑页面悬停里显示的那一份：整句的开头，首字母大写；主动让路没译的带 skipped
    updates = [m for m in server.messages if m["type"] == "alert_update"]
    assert [(i18n.render(m["reason"], EN), m["skipped"]) for m in updates] == [
        ("No translation engine available", False),
        ("Skipped while speech recognition was behind", True),
        ("Translation timed out or failed", False)]


def test_update_pause_and_resume_are_english(monkeypatch, tmp_path):
    from app.provenance import app_version
    p, server = make_pipeline(monkeypatch, tmp_path)
    monkeypatch.setattr(Pipeline, "_stream_active", lambda self: True)
    started = []

    async def fake_start(url, media=None):
        started.append(url)

    p.start_stream = fake_start
    server.config["room_url"] = ROOM

    class Updater:
        _applying = False

        async def apply(self, live, pause, resume, before_restart):
            await pause("1.0.0", "1.1.0", pip_minutes=10)
            raise RuntimeError("boom")

    p.updater = Updater()

    async def scenario():
        await p._apply_update()
        await p._pause_for_update("1.0.0", "1.1.0")
        settings_mod.save_setting("resume_after_update", {"url": ROOM, "at": time.time()})
        await p.resume_after_update()

    with i18n.use(EN):
        run(scenario())
    assert_no_chinese(english_ui(server.messages))
    texts = statuses_en(server)
    assert texts[0] == ("Updating. Monitoring paused.\nThe app restarts and resumes monitoring when done.\n"
                        "Installing components takes up to about 10 min.")
    assert ("Updating. Monitoring paused.\nThe app restarts and resumes monitoring when done.\n"
            "Takes about 1 min.") in texts
    assert texts[-1] == "Updated to v{}. Resuming monitoring…".format(
        app_version())
    assert incidents_en(server, "update") == [
        "Update failed\nThe app hit an error during the update (RuntimeError)\nCurrent version: v{}".format(
            app_version())]
    assert started == [ROOM]


def test_demo_terms_brands_and_retranslate_notes_are_english(monkeypatch, tmp_path):
    from app import glossary
    p, server = make_pipeline(monkeypatch, tmp_path)
    terms = tmp_path / "terms.txt"
    terms.write_text("uno\n", encoding="utf-8")
    p.detector = SimpleNamespace(source_path=str(terms), source_mtime=0, source_hash="old")
    monkeypatch.setattr(glossary, "BRAND_DIR", tmp_path / "brands")

    def cannot_open(path):
        raise OSError("no opener")

    p._brand_dir_opener = cannot_open

    async def no_strong():
        return None

    monkeypatch.setattr(p, "_strong_translator", no_strong)
    p._recent[7] = {"id": 7, "text": "hola", "lang": "es", "target": "zh-CN"}

    async def scenario():
        demo = asyncio.ensure_future(p.run_demo())
        for _ in range(3):
            await asyncio.sleep(0)
        demo.cancel()
        try:
            await demo
        except asyncio.CancelledError:
            pass
        await p._check_terms_changed()
        await p._open_brands_dir()
        await p.retranslate(7)

    with i18n.use(EN):
        run(scenario())
    assert_no_chinese(english_ui(server.messages, OWNED + ("retranslate_note",)))
    assert statuses_en(server)[:2] == [
        "Demo mode: Starting…",
        "Demo mode: Not a real stream"]
    assert notices_en(server) == [
        "Banned-Term List: Changed · Applies after Stop, then Start",
        "Couldn’t open the folder\nLocation: {}".format(tmp_path / "brands")]
    # 点「重译」被拒：不再是页脚的 notice，而是显示在被点的那条字幕旁边的 retranslate_note
    (note,) = [m for m in server.messages if m.get("type") == "retranslate_note"]
    assert note["id"] == 7
    assert i18n.render(note["text"], EN) == (
        "Can’t retranslate. No local model.\n"
        "After you click Stop, see Translation Engine in Records and System > Startup Check.")


def test_local_model_download_notes_are_english(monkeypatch, tmp_path):
    from app import localmodel
    from app.translator import HYMT2_LARGE, HYMT2_SMALL
    p, server = make_pipeline(monkeypatch, tmp_path)
    p.translator = None
    p.args.translator = "hymt2"

    async def failing_pull(model, on_progress=None):
        on_progress(50.0, 550.0, 1100.0)
        for _ in range(3):
            await asyncio.sleep(0)                  # 让进度那一条先发出去
        return False, None

    async def not_running(timeout=2):
        return False

    async def nothing():
        return None

    monkeypatch.setattr(localmodel, "pull", failing_pull)
    monkeypatch.setattr(localmodel, "is_running", not_running)
    monkeypatch.setattr(localmodel, "is_installed", lambda: True)
    monkeypatch.setattr(p, "_provision_then_check", nothing)

    async def scenario():
        await p._defer_pull(HYMT2_LARGE)
        assert await p._pull_model(HYMT2_SMALL) is False
        p.translator = FakeEngine("hymt2")
        await p._heal_local_engine()

    with i18n.use(EN):
        run(scenario())
    assert_no_chinese(english_ui(server.messages))
    assert statuses_en(server) == [
        "Translation model not downloaded\nHy-MT2 7B downloads automatically after monitoring stops.",
        "Preparing translation model…\nAbout 1.1 GB, only needed once.",
        "Downloading translation model… 50%",
        "Translation model download failed. Original text only.\nDetails: Ollama gave no details\n"
        "Captions show the original text.\nThe app tries again after the next session stops."]
    # 没下载、准备、进度、失败，灯全程是黄的，不中途变灰
    assert [m.get("tone") for m in server.messages if m.get("type") == "status"] == ["attn"] * 4
    assert notices_en(server) == [
        "Starting local translation…"]


def test_disk_delete_notes_are_english(monkeypatch, tmp_path, capsys):
    from app import diskspace
    p, server = make_pipeline(monkeypatch, tmp_path)
    results = iter([(1_200_000, ["a"], ["b (skipped)", "c (skipped)"]),
                    (2_400_000, ["a", "b"], []), (0, [], ["b (skipped)"])])

    async def fake_delete(ids, log=None, **kw):
        freed, done, failed = next(results)
        log.extend(f.replace(" (skipped)", "：不在盘点清单里，跳过") for f in failed)
        return freed, done, failed

    async def no_models():
        return []

    async def nothing():
        return None

    monkeypatch.setattr(diskspace, "delete", fake_delete)
    monkeypatch.setattr(p, "_ollama_models", no_models)
    monkeypatch.setattr(p, "_publish_disk", nothing)

    async def scenario():
        server.config["status"] = {"state": "live"}
        await p._disk_delete(["a"])
        server.config["status"] = {"state": "idle"}
        await p._disk_delete(["a"])
        await p._disk_delete(["a", "b"])
        await p._disk_delete(["b"])

    with i18n.use(EN):
        run(scenario())
    assert_no_chinese(english_ui(server.messages))
    assert notices_en(server) == [
        "Can’t delete during a stream",
        "Deleted 1 item, freed {}. Not deleted: b (skipped), c (skipped)".format(
            diskspace.human(1_200_000)),
        "Deleted 2 items, freed {}".format(diskspace.human(2_400_000)),
        "Not deleted: b (skipped)"]
    done_one, done_two = diskspace.human(1_200_000), diskspace.human(2_400_000)
    assert [str(m["text"]) for m in server.messages if m.get("type") == "notice"] == [
        "直播中无法删除", "已删除 1 项，释放 {}。未删除：b (skipped)、c (skipped)".format(done_one),
        "已删除 2 项，释放 {}".format(done_two), "未删除：b (skipped)"]
    # 终端和运行日志照旧写界面改短以前的整句：一项没删也写「已删除 0 项」
    assert [ln for ln in capsys.readouterr().out.splitlines() if ln.startswith("[磁盘]")] == [
        "[磁盘] 已删除 1 项，释放 {}；未删除：b：不在盘点清单里，跳过；c：不在盘点清单里，跳过".format(done_one),
        "[磁盘] 已删除 2 项，释放 {}".format(done_two),
        "[磁盘] 已删除 0 项，释放 0 B；未删除：b：不在盘点清单里，跳过"]


# ---- G8（M5b）：引擎出错与回退写进审计和终端的，与界面语言无关 --------------------------------

def _engine_trouble_in(lang, monkeypatch, tmp_path, capsys):
    from app.audit import AuditLog
    (tmp_path / lang).mkdir()
    p, server = make_pipeline(monkeypatch, tmp_path / lang)
    p.audit = AuditLog(room_url=ROOM, log_dir=tmp_path / lang / "logs")
    monkeypatch.setattr(pipeline_mod, "create_translator", lambda name: None)

    async def scenario():
        p.translator = FakeEngine("deepl", status=429, cooldown=30.0)
        await p._note_engine_failure(p.translator)
        p.translator = FakeEngine("claude", status=401)
        await p._note_engine_failure(p.translator)
        await p._settle_engine_incident()

    i18n._bad_once.clear()
    capsys.readouterr()
    with i18n.use(lang):
        run(scenario())
    p.audit.close(reason="user_stop")
    rows = [json.dumps({k: v for k, v in json.loads(line).items()
                        if k not in ("at", "ts", "started_at", "ended_at")}, ensure_ascii=False)
            for line in p.audit.path.read_text(encoding="utf-8").splitlines()]
    return rows, capsys.readouterr().out, server


def test_engine_audit_and_terminal_do_not_depend_on_the_ui_language(
        monkeypatch, tmp_path, capsys, ascii_engine_labels):
    zh_rows, zh_out, _ = _engine_trouble_in(i18n.ZH, monkeypatch, tmp_path, capsys)
    en_rows, en_out, en_server = _engine_trouble_in(i18n.EN, monkeypatch, tmp_path, capsys)
    assert en_rows == zh_rows and en_out == zh_out
    assert "[警告] DeepL 返回 HTTP 429，程序暂停请求 30 秒后自动重试" in zh_out
    kinds = [json.loads(r)["type"] for r in zh_rows]
    assert "translation_cooldown" in kinds and "translation_engine_error" in kinds
    assert "returned HTTP" not in zh_out and "returned HTTP" not in "\n".join(zh_rows)
    assert incidents_en(en_server, Pipeline.ENGINE_INCIDENT)[0].startswith(
        "Translation Engine: Claude API key not accepted")


# ---- Claude 拒答（Haiku 5.5 升级）：界面英文成对，审计与终端和界面语言无关 ----------------------

class RefusingEngine:
    name, model = "claude", "claude-haiku-5-5"

    def __init__(self):
        self.refusals = 0
        self.last_error, self.fail_streak, self.cooldown_until = None, 0, 0.0

    async def translate(self, text, target, source="auto", glossary=None):
        from app.translator import note_refusal

        self.refusals += 1
        note_refusal("general_harms")
        return None

    async def close(self):
        pass


def _refusals_in(lang, monkeypatch, tmp_path, capsys):
    from app.audit import AuditLog
    (tmp_path / lang).mkdir()
    p, server = make_pipeline(monkeypatch, tmp_path / lang)
    p.audit = AuditLog(room_url=ROOM, log_dir=tmp_path / lang / "logs")
    p.translator = RefusingEngine()

    async def scenario():
        for seq in (1, 2):
            await p._translate_and_update({"id": seq, "text": "hola amigos", "lang": "es",
                                           "target": "zh-CN", "audio_end_ts": time.time()})

    i18n._bad_once.clear()
    capsys.readouterr()
    with i18n.use(lang):
        run(scenario())
    p.audit.close(reason="user_stop")
    rows = [json.dumps({k: v for k, v in json.loads(line).items()
                        if k not in ("at", "ts", "started_at", "ended_at", "translate_ms")},
                       ensure_ascii=False)
            for line in p.audit.path.read_text(encoding="utf-8").splitlines()]
    return rows, capsys.readouterr().out, server


def test_a_claude_refusal_is_english_and_its_evidence_is_not(monkeypatch, tmp_path, capsys,
                                                            ascii_engine_labels):
    zh_rows, zh_out, _ = _refusals_in(i18n.ZH, monkeypatch, tmp_path, capsys)
    en_rows, en_out, en_server = _refusals_in(i18n.EN, monkeypatch, tmp_path, capsys)
    assert en_rows == zh_rows and en_out == zh_out
    assert [json.loads(r)["type"] for r in zh_rows].count("translation_refusal") == 2
    assert zh_out.count("[警告] Claude 没有翻译第") == 2
    assert notices_en(en_server) == [
        "1 caption not translated. Showing the original text.\n"
        "Claude returned a refusal. Banned-term alerts aren’t affected.\n"
        "Later refusals this session are only written to the audit log."]
    assert_no_chinese(english_ui(en_server.messages))


# ---- Claude 字幕回话后重试：审计与终端和界面语言无关，也没有新的界面文字 --------------------------

class RetryingEngine:
    """第一句：第一次回话、重试译出来；第二句：两次都回话。"""
    name, model = "claude", "claude-haiku-5-5"

    def __init__(self):
        self.answers = ["I can't tell what \"them\" refers to, since your message has no text.",
                        "加进去就行。",
                        "Please send the line you want translated into Simplified Chinese.",
                        "Wait, correction: I should only output the translation."]
        self.last_error, self.fail_streak, self.cooldown_until = None, 0, 0.0

    async def translate(self, text, target, source="auto", glossary=None):
        return self.answers.pop(0)

    async def close(self):
        pass


def _reply_retries_in(lang, monkeypatch, tmp_path, capsys, engine=None):
    from app.audit import AuditLog
    (tmp_path / lang).mkdir()
    p, server = make_pipeline(monkeypatch, tmp_path / lang)
    p.audit = AuditLog(room_url=ROOM, log_dir=tmp_path / lang / "logs")
    p.translator = engine() if engine else RetryingEngine()

    async def scenario():
        for seq in (1, 2):
            await p._translate_and_update({"id": seq, "text": "Just add them.", "lang": "es",
                                           "target": "zh-CN", "audio_end_ts": time.time()})

    i18n._bad_once.clear()
    capsys.readouterr()
    with i18n.use(lang):
        run(scenario())
    p.audit.close(reason="user_stop")
    rows = [json.dumps({k: v for k, v in json.loads(line).items()
                        if k not in ("at", "ts", "started_at", "ended_at", "translate_ms",
                                     "retry_ms")},
                       ensure_ascii=False)
            for line in p.audit.path.read_text(encoding="utf-8").splitlines()]
    return rows, capsys.readouterr().out, server


def test_a_reply_retry_leaves_audit_and_terminal_the_same_in_both_languages(
        monkeypatch, tmp_path, capsys, ascii_engine_labels):
    zh_rows, zh_out, _ = _reply_retries_in(i18n.ZH, monkeypatch, tmp_path, capsys)
    en_rows, en_out, en_server = _reply_retries_in(i18n.EN, monkeypatch, tmp_path, capsys)
    assert en_rows == zh_rows and en_out == zh_out
    rejected = [json.loads(r) for r in zh_rows if json.loads(r)["type"] == "translation_rejected"]
    assert [(r["seq"], r["attempt"], r.get("retry")) for r in rejected] == [
        (1, 1, "ok"), (2, 1, "rejected"), (2, 2, None)]
    # 重试的终端行是中文，两种界面语言下逐字节相同
    assert "[警告] Claude 回来的不是第 1 条字幕的译文（reply_meta），重试一次后译出" in zh_out
    assert "重试一次也不是译文（reply_meta），这一条显示原文" in zh_out
    # 页面上没有新文字：不弹提示、不挂横幅，译出来的那句和原来一样上屏
    assert [m for m in en_server.messages if m.get("type") in ("notice", "incident")] == []
    assert_no_chinese(english_ui(en_server.messages))


class RefusedOnRetryEngine:
    """每一句：第一次回话、重试被拒答（接口 200 + stop_reason=refusal）。"""
    name, model = "claude", "claude-haiku-5-5"

    def __init__(self):
        self.calls = 0
        self.last_error, self.fail_streak, self.cooldown_until = None, 0, 0.0

    async def translate(self, text, target, source="auto", glossary=None):
        from app.translator import note_refusal

        self.calls += 1
        if self.calls % 2:
            return "I can't tell what \"them\" refers to, since your message has no text."
        note_refusal("general_harms")
        return None

    async def close(self):
        pass


def test_a_refused_retry_is_english_on_the_page_and_chinese_in_audit_and_terminal(
        monkeypatch, tmp_path, capsys, ascii_engine_labels):
    zh_rows, zh_out, _ = _reply_retries_in(i18n.ZH, monkeypatch, tmp_path, capsys,
                                           engine=RefusedOnRetryEngine)
    en_rows, en_out, en_server = _reply_retries_in(i18n.EN, monkeypatch, tmp_path, capsys,
                                                   engine=RefusedOnRetryEngine)
    assert en_rows == zh_rows and en_out == zh_out
    kinds = [json.loads(r)["type"] for r in zh_rows]
    assert kinds.count("translation_refusal") == 2 and kinds.count("translation_rejected") == 2
    assert [json.loads(r).get("retry") for r in zh_rows
            if json.loads(r)["type"] == "translation_rejected"] == ["refusal", "refusal"]
    assert "重试一次被拒答，这一条显示原文" in zh_out
    assert zh_out.count("[警告] Claude 没有翻译第") == 2
    # 页面上只有拒答原来那一句提示（已有的成对文字），本场一次
    assert notices_en(en_server) == [
        "1 caption not translated. Showing the original text.\n"
        "Claude returned a refusal. Banned-term alerts aren’t affected.\n"
        "Later refusals this session are only written to the audit log."]
    assert_no_chinese(english_ui(en_server.messages))
