"""每天问一次接口的节奏和提示（app/pipeline_probe.py）：状态表每一行、什么时候不发、提示怎么挂和撤。
探针本身（api_probe.run_probe）换成按剧本回的桩：不联网。"""
import asyncio
import json
import re
import time
from pathlib import Path

import pytest

from app import api_probe, pipeline_probe, resolver
from app.i18n import Bi
from app.settings import update_setting
from tests import i18n_rules as rules
from tests.helpers import run
from tests.test_resilience_stream import make_pipeline

KEY = "api_probe"
NOW = 1_800_000_000.0                    # 固定的「现在」（本地时区的某一天，下面的日期都用 pipeline_probe._day 算）
H = 3600.0


def result(**over):
    out = api_probe._result()
    out.update(over)
    return out


def passed(baseline=None):
    return result(ok=True, requests=2, checks={"tcp": "ok", "room_api": "ok", "webcast_api": "ok"}, baseline=baseline)


def failed(*codes, requests=2):
    return result(ok=False, requests=requests, failed=list(codes),
                  checks={"tcp": "ok", "room_api": codes[0]})


@pytest.fixture
def rig(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)
    calls = []
    script = []

    async def fake_run_probe(room_api=None, webcast_api=None, baseline=None, busy=None):
        calls.append(baseline)
        return script.pop(0)

    monkeypatch.setattr(api_probe, "run_probe", fake_run_probe)
    monkeypatch.setitem(resolver._ANON, "last", None)
    return p, server, calls, script


def state():
    return pipeline_probe.ApiProbeMixin._probe_load()


def tick(p, now):
    return run(p._probe_tick(now))


def shown(server):
    return (server.config.get("incidents") or {}).get(KEY)


# ---- 状态表每一行 ----------------------------------------------------------------------------

def test_a_pass_resets_the_streak_waits_20_hours_stores_the_baseline_and_clears_the_banner(rig):
    p, server, calls, script = rig
    update_setting(KEY, lambda cur: {"streak": 2, "failed": ["http=500"], "at": NOW - 100})
    run(p._incident(KEY, "warn", "old"))
    script.append(passed({"room_api": ["a"], "webcast_api": ["b"]}))
    tick(p, NOW)
    st = state()
    assert st["streak"] == 0 and st["ok"] is True and st["failed"] == [] and st["at"] == NOW
    assert st["next_at"] == NOW + pipeline_probe.OK_INTERVAL_SEC == NOW + 20 * H
    assert st["baseline"] == {"room_api": ["a"], "webcast_api": ["b"]}
    assert st["runs"] == {"day": pipeline_probe._day(NOW), "n": 1}
    assert shown(server) is None
    assert calls == [None]


def test_offline_counts_nothing_and_retries_in_ten_minutes(rig):
    p, server, calls, script = rig
    update_setting(KEY, lambda cur: {"streak": 1})
    script.append(result(offline=True, checks={"tcp": "offline"}))
    tick(p, NOW)
    st = state()
    assert st["streak"] == 1 and st["next_at"] == NOW + 600 and st["runs"]["n"] == 0
    assert shown(server) is None


def test_the_first_failure_waits_30_minutes_and_shows_nothing(rig):
    p, server, calls, script = rig
    script.append(failed("http=500"))
    tick(p, NOW)
    st = state()
    assert st["streak"] == 1 and st["ok"] is False and st["failed"] == ["http=500"]
    assert st["next_at"] == NOW + 1800 and shown(server) is None
    assert st["runs"]["n"] == 1


def test_the_second_failure_in_a_row_waits_20_hours_and_shows_the_banner_when_idle(rig, capsys):
    p, server, calls, script = rig
    script += [failed("http=500"), failed("http=500", "no_key:status_code")]
    tick(p, NOW)
    tick(p, NOW + 1800)
    st = state()
    assert st["streak"] == 2 and st["next_at"] == NOW + 1800 + 20 * H
    item = shown(server)
    assert item and item["level"] == "warn"
    assert item["text"].startswith("TikTok 接口检查未通过\n检查时间：") and "HTTP 500" in item["text"] and "回话里少了 status_code" in item["text"]
    assert "开始翻译" in item["text"]
    assert st["runs"]["n"] == 2
    at = time.strftime("%m-%d %H:%M", time.localtime(st["at"]))
    assert ("[提示] {} 检查时，TikTok 没有正常回应（HTTP 500、回话里少了 status_code）。不一定影响你这一场，"
            "开播前先点一次「开始翻译」试试。\n").format(at) in capsys.readouterr().out          # 终端：改短以前的原句


def test_more_failures_keep_the_banner_and_do_not_resend_it(rig):
    p, server, calls, script = rig
    script += [failed("timeout"), failed("timeout"), failed("timeout")]
    tick(p, NOW)
    tick(p, NOW + 1800)
    tick(p, NOW + 1800 + 20 * H + 1)
    assert state()["streak"] == 3 and shown(server)
    assert len([m for m in server.messages if m.get("id") == KEY and m.get("level") == "warn"]) == 1


def test_one_unreachable_host_counts_as_a_failure_without_using_a_run(rig):
    p, server, calls, script = rig
    script.append(result(ok=False, requests=0, failed=["tcp_fail:webcast.tiktok.com"],
                         checks={"tcp": "tcp_fail:webcast.tiktok.com"}))
    tick(p, NOW)
    st = state()
    assert st["streak"] == 1 and st["failed"] == ["tcp_fail:webcast.tiktok.com"]
    assert st["runs"]["n"] == 0                                  # 没发 HTTP：不算带请求的运行


@pytest.mark.parametrize("seen_requests", [1, 2])
def test_a_403_or_429_holds_for_24_hours_without_touching_the_streak_or_the_banner(rig, seen_requests):
    p, server, calls, script = rig
    update_setting(KEY, lambda cur: {"streak": 1})
    script.append(result(hold=True, requests=seen_requests, failed=["http=403"], checks={"room_api": "http=403"}))
    tick(p, NOW)
    st = state()
    assert st["hold_until"] == NOW + 24 * H and st["next_at"] == NOW + 24 * H and st["streak"] == 1
    assert st["runs"]["n"] == 1 and shown(server) is None
    script.append(passed())
    assert tick(p, NOW + 23 * H) is None                         # hold 内不问
    assert len(calls) == 1


# ---- 什么时候不发 -----------------------------------------------------------------------------

def test_nothing_is_sent_before_next_at(rig):
    p, server, calls, script = rig
    update_setting(KEY, lambda cur: {"next_at": NOW + 100})
    assert tick(p, NOW) is None and calls == []
    script.append(passed())
    assert tick(p, NOW + 101) is not None and len(calls) == 1


def test_the_switches_stop_everything(rig, monkeypatch):
    p, server, calls, script = rig
    script.append(passed())
    monkeypatch.setenv("TLT_API_PROBE", "0")
    assert tick(p, NOW) is None
    monkeypatch.delenv("TLT_API_PROBE")
    update_setting("api_probe_enabled", lambda cur: False)
    assert tick(p, NOW) is None
    update_setting("api_probe_enabled", lambda cur: True)
    p.args.demo = True
    assert tick(p, NOW) is None
    p.args.demo = False
    assert calls == [] and tick(p, NOW) is not None


def test_nothing_is_sent_while_listening_reconnecting_or_updating(rig, monkeypatch):
    p, server, calls, script = rig
    script.append(passed())
    monkeypatch.setattr(p, "_stream_active", lambda: True)
    assert tick(p, NOW) is None
    monkeypatch.setattr(p, "_stream_active", lambda: False)
    monkeypatch.setattr(p, "_update_in_progress", lambda: True)
    assert tick(p, NOW) is None
    monkeypatch.setattr(p, "_update_in_progress", lambda: False)
    assert calls == [] and tick(p, NOW) is not None


def test_nothing_is_sent_right_after_a_stream_lookup_the_monotonic_clock_decides(rig, monkeypatch):
    p, server, calls, script = rig
    script.append(passed())
    monkeypatch.setattr(resolver, "_monotonic", lambda: 5000.0)
    resolver._ANON["last"] = 5000.0 - 10                         # monotonic 值：10 秒前刚解析过
    assert tick(p, NOW) is None
    resolver._ANON["last"] = 5000.0 - 100
    assert tick(p, NOW) is not None


def test_at_most_three_runs_with_requests_per_local_day(rig):
    p, server, calls, script = rig
    update_setting(KEY, lambda cur: {"runs": {"day": pipeline_probe._day(NOW), "n": 3}})
    script.append(passed())
    assert tick(p, NOW) is None
    assert tick(p, NOW + 36 * H) is not None                      # 隔天重新数


def test_when_the_settings_file_cannot_be_written_memory_still_spaces_runs_and_caps_the_day(rig, monkeypatch):
    """强复查 C 建议 1：设置文件读不出、写不进（update_setting 回 False，load_settings 回 {}）时，「下次什么时候问」
    「今天问了几次」都存不下。内存里那份照样拦：离上次真跑不到 10 分钟不发；同一天带请求的满 3 次不发。"""
    p, server, calls, script = rig
    assert pipeline_probe._day(NOW + 1800) == pipeline_probe._day(NOW)      # 下面几次都在同一个本地日里
    monkeypatch.setattr(pipeline_probe, "update_setting", lambda key, change: False)
    monkeypatch.setattr(pipeline_probe, "load_settings", lambda: {})
    script += [failed("http=500"), failed("http=500"), failed("http=500")]
    assert tick(p, NOW) is not None
    assert tick(p, NOW + 60) is None and tick(p, NOW + 599) is None
    assert tick(p, NOW + 600) is not None
    assert tick(p, NOW + 1200) is not None
    assert tick(p, NOW + 1800) is None                                    # 今天第 4 次：不发
    assert len(calls) == 3


def test_a_403_with_unwritable_settings_stops_asking_for_the_rest_of_the_day(rig, monkeypatch):
    p, server, calls, script = rig
    monkeypatch.setattr(pipeline_probe, "update_setting", lambda key, change: False)
    monkeypatch.setattr(pipeline_probe, "load_settings", lambda: {})
    script += [result(hold=True, requests=1, failed=["http=403"], checks={"room_api": "http=403"}), passed()]
    assert tick(p, NOW) is not None
    assert tick(p, NOW + 600) is None and tick(p, NOW + 1800) is None    # 设置存不下 hold：内存里当天记满
    assert tick(p, NOW + 36 * H) is not None                              # 隔天重新数
    assert len(calls) == 2


# ---- 提示：只在空闲、× 当天不再挂、通了或开播成功就撤 --------------------------------------------------

def test_the_banner_waits_for_idle_and_is_shown_by_the_next_wake(rig, monkeypatch):
    p, server, calls, script = rig
    update_setting(KEY, lambda cur: {"streak": 2, "failed": ["http=500"], "at": NOW - 60, "next_at": NOW + 20 * H})
    monkeypatch.setattr(p, "_stream_active", lambda: True)
    tick(p, NOW)
    assert shown(server) is None
    monkeypatch.setattr(p, "_stream_active", lambda: False)
    tick(p, NOW + 60)                                             # 没到 next_at，不发请求，但提示补挂
    assert shown(server) is not None and calls == []


def test_closing_the_banner_keeps_it_away_for_the_rest_of_the_day_but_not_the_next_day(rig):
    p, server, calls, script = rig
    update_setting(KEY, lambda cur: {"streak": 2, "failed": ["timeout"], "at": NOW - 60, "next_at": NOW + 200 * H})
    tick(p, NOW)
    item = shown(server)
    assert item
    assert run(p._dismiss_incident(KEY, item["ts"])) is True
    assert shown(server) is None and state()["dismissed_on"] == pipeline_probe._day(time.time())
    update_setting(KEY, lambda cur: dict(cur, dismissed_on=pipeline_probe._day(NOW)))
    tick(p, NOW + 60)
    assert shown(server) is None                                  # 当天不再挂
    tick(p, NOW + 30 * H)
    assert shown(server) is not None                              # 隔天会再挂


def test_getting_a_stream_url_clears_the_banner_and_the_streak(rig):
    p, server, calls, script = rig
    update_setting(KEY, lambda cur: {"streak": 3, "failed": ["timeout"], "at": NOW - 60, "next_at": NOW + 200 * H})
    tick(p, NOW)
    assert shown(server)
    run(p._probe_resolve_ok())
    assert shown(server) is None and state()["streak"] == 0
    run(p._probe_resolve_ok())                                    # 没有提示、没有失败：什么也不发


def test_resolve_media_calls_the_probe_hook_only_after_a_real_lookup():
    import inspect
    from app.pipeline import Pipeline
    text = inspect.getsource(Pipeline._resolve_media)
    assert text.count("_probe_resolve_ok()") == 1
    assert text.index("_probe_resolve_ok()") > text.index("resolve_stream_url(")      # 用户自带直连地址那条路不算
    assert text.index("_probe_resolve_ok()") < text.rindex("return media")


def test_the_banner_is_only_ever_mounted_from_probe_incident():
    root = Path(__file__).resolve().parent.parent / "app"
    hits = [p.name for p in root.glob("*.py") if '_incident("api_probe"' in p.read_text(encoding="utf-8")
            or "_incident(PROBE_INCIDENT" in p.read_text(encoding="utf-8")]
    assert hits == ["pipeline_probe.py"]


# ---- 文字 --------------------------------------------------------------------------------------

def test_the_text_is_a_pair_with_observations_only(rig):
    p, server, calls, script = rig
    text = p._probe_text({"failed": ["tcp_fail:webcast.tiktok.com", "http=502", "not_json", "no_key:statusCode",
                                      "shape_changed:data,x", "timeout", "ClientConnectorError"], "at": NOW})
    assert isinstance(text, Bi)
    zh, en = str(text), text.en
    for part in ("连不上 webcast.tiktok.com", "HTTP 502", "回的不是 JSON", "回话里少了 statusCode",
                 "回话的结构和上次不一样（少了 data,x）", "没在时限内回话", "ClientConnectorError"):
        assert part in zh
    for part in ("Couldn’t connect to webcast.tiktok.com", "HTTP 502", "The reply wasn’t JSON",
                 "The reply was missing statusCode", "The reply’s structure differs from last time (missing data,x)",
                 "No reply in time", "Click Start once"):
        assert part in en
    assert not re.search(r"[一-鿿]", en)
    assert not rules.ZH_LABELS.search(zh) and not rules.ZH_CAUSAL.search(zh)
    assert not rules.EN_LABELS.search(en) and not rules.EN_CAUSAL.search(en)
    assert re.match(r"TikTok 接口检查未通过\n检查时间：\d\d-\d\d \d\d:\d\d。结果：", zh)
    assert re.match(r"TikTok check didn’t pass\nChecked at \d\d-\d\d \d\d:\d\d\. Result: ", en)


# ---- 日志 --------------------------------------------------------------------------------------

def test_each_run_writes_one_line_without_content_or_unique_id_and_old_lines_are_trimmed(rig):
    p, server, calls, script = rig
    script.append(passed())
    tick(p, NOW)
    path = pipeline_probe.probe_log_path()
    line = json.loads(path.read_text(encoding="utf-8").splitlines()[0])
    assert set(line) == {"ts", "ok", "checks", "requests", "ms"} and line["ts"] == int(NOW)
    old = {"ts": int(NOW - 91 * 86400), "ok": True, "checks": {}, "requests": 2, "ms": 5}
    with open(path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(old) + "\nnot json\n")
    pipeline_probe.ApiProbeMixin._probe_trim_log(NOW)
    kept = [json.loads(ln) for ln in path.read_text(encoding="utf-8").splitlines()]
    assert [k["ts"] for k in kept] == [int(NOW)]


# ---- 循环 --------------------------------------------------------------------------------------

def test_the_first_wake_is_90_seconds_plus_at_most_300_of_jitter_and_the_loop_survives_errors(rig, monkeypatch):
    p, server, calls, script = rig
    assert pipeline_probe.FIRST_DELAY_SEC == 90 and pipeline_probe.JITTER_MAX_SEC <= 300
    delays = []

    async def fake_sleep(sec):
        delays.append(sec)
        if len(delays) >= 3:
            raise asyncio.CancelledError()

    async def boom(now=None):
        raise RuntimeError("x")

    monkeypatch.setattr(pipeline_probe.asyncio, "sleep", fake_sleep)
    monkeypatch.setattr(pipeline_probe.random, "uniform", lambda a, b: b)
    monkeypatch.setattr(p, "_probe_tick", boom)
    with pytest.raises(asyncio.CancelledError):
        run(p.api_probe_watch())
    assert delays[0] == 90 + 300
    assert len(delays) == 3 and all(pipeline_probe.MIN_WAKE_SEC <= d <= pipeline_probe.WAKE_MAX_SEC
                                    for d in delays[1:])


def test_next_wake_is_between_a_minute_and_six_hours(rig):
    p, server, calls, script = rig
    update_setting(KEY, lambda cur: {"next_at": NOW + 1000 * H})
    assert p._probe_next_wake(NOW) == pipeline_probe.WAKE_MAX_SEC
    update_setting(KEY, lambda cur: {"next_at": NOW + 5})
    assert p._probe_next_wake(NOW) == pipeline_probe.MIN_WAKE_SEC
    update_setting(KEY, lambda cur: {"next_at": NOW + 600})
    assert p._probe_next_wake(NOW) == 600


def test_main_starts_the_watch_but_not_in_demo_mode():
    text = (Path(__file__).resolve().parent.parent / "main.py").read_text(encoding="utf-8")
    m = re.search(r"if not args\.demo:\n\s+probe_watch = asyncio\.ensure_future\(pipeline\.api_probe_watch\(\)\)", text)
    assert m


def test_a_run_abandoned_because_it_got_busy_is_not_counted_logged_or_remembered(rig, monkeypatch):
    p, server, calls, script = rig
    update_setting(KEY, lambda cur: {"streak": 1, "failed": ["http=500"], "at": NOW - 100})
    script.append(result(aborted=True, requests=1, checks={"tcp": "ok", "room_api": "ok"}))
    before = state()
    out = tick(p, NOW)
    assert out["aborted"] is True
    after = state()
    assert after == before                               # 状态一个字不变：不计数、不改下次时间、不动连续失败
    assert after["runs"]["n"] == 0
    path = pipeline_probe.probe_log_path()
    assert not path.exists() or path.read_text(encoding="utf-8") == ""


def test_the_pipeline_hands_its_own_busy_check_to_the_probe(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)
    seen = {}

    async def fake_run_probe(room_api=None, webcast_api=None, baseline=None, busy=None):
        seen["busy"] = busy
        return passed()

    monkeypatch.setattr(api_probe, "run_probe", fake_run_probe)
    monkeypatch.setitem(resolver._ANON, "last", None)
    tick(p, NOW)
    monkeypatch.setattr(p, "_stream_active", lambda: True)
    assert seen["busy"]() is True
    monkeypatch.setattr(p, "_stream_active", lambda: False)
    assert seen["busy"]() is False
