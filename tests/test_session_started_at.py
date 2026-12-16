"""这一场的开播时间（config.session_started_at，设计 R1 第 7 条「已播时长」）：

* 后端在这一场第一次到「直播中」时记下墙上时间，放进页面的配置（hello 拿得到）并广播一次 config；
  同一场断流重连再回到直播中不重记；开新的一场、换主播（start_stream）时清成 None；停了（idle / ended / error）从配置里拿掉；
* 页面拿它显示已播时长，也拿它判断「这一场播上过没有」（web/app.js sessionWentLive）；
* 手机同看、浮窗不给：手机的白名单没有 config 这一类，浮窗只拿 FLOAT_CONFIG_KEYS。
"""
import asyncio
from pathlib import Path

from app import viewer
from app.pipeline import Pipeline
from app.server import FLOAT_CONFIG_KEYS, CaptionServer


class RecordingServer(CaptionServer):
    def __init__(self):
        super().__init__(port=0)
        self.messages = []

    async def broadcast(self, msg):
        self.messages.append(msg)
        await super().broadcast(msg)


def _run(coro):
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


def _pipeline():
    p = Pipeline.__new__(Pipeline)
    p.server = RecordingServer()
    return p


def test_first_live_records_the_wall_clock_once(monkeypatch):
    p = _pipeline()
    clock = [1759000000.5]
    monkeypatch.setattr("app.pipeline.time.time", lambda: clock[0])
    _run(p._mark_session_live())
    assert p.server.config["session_started_at"] == 1759000000.5
    assert {"type": "config", "session_started_at": 1759000000.5} in p.server.messages
    sent = len(p.server.messages)
    clock[0] += 600                                 # 断流重连十分钟后又回到直播中：同一场，不重记
    _run(p._mark_session_live())
    assert p.server.config["session_started_at"] == 1759000000.5
    assert len(p.server.messages) == sent


def test_stopping_or_ending_drops_it_from_the_config():
    for state in ("idle", "ended", "error"):
        server = CaptionServer(port=0)
        server.config["session_started_at"] = 1759000000.0
        _run(server.status(state, ""))
        assert "session_started_at" not in server.config, state
    # 连接中（断流重连）、直播中都还是这一场：留着
    for state in ("connecting", "live"):
        server = CaptionServer(port=0)
        server.config["session_started_at"] = 1759000000.0
        _run(server.status(state, ""))
        assert server.config["session_started_at"] == 1759000000.0, state


def test_config_broadcast_updates_what_hello_hands_out():
    server = CaptionServer(port=0)
    _run(server.broadcast({"type": "config", "session_started_at": 1759000123.0}))
    assert server.config["session_started_at"] == 1759000123.0
    _run(server.broadcast({"type": "config", "session_started_at": None}))
    assert server.config["session_started_at"] is None


def test_phone_and_float_never_get_it():
    assert "session_started_at" not in FLOAT_CONFIG_KEYS
    assert CaptionServer._float_config({"session_started_at": 1.0, "status": {"state": "live"}}) == \
        {"status": {"state": "live"}}
    assert viewer.filter_payload({"type": "config", "session_started_at": 1.0}) is None
    server = CaptionServer(port=0)
    server.config["session_started_at"] = 1759000000.0
    server.config["status"] = {"state": "live", "detail": "", "command": None}
    for msg in viewer.replay_snapshot(server):
        assert "session_started_at" not in msg


def test_start_stream_and_demo_clear_it_for_the_new_session():
    src = (Path(__file__).resolve().parents[1] / "app" / "pipeline.py").read_text(encoding="utf-8")
    start = src[src.index("    async def start_stream("):src.index("    async def _mark_session_live(")]
    # 复查后第 1 轮起：不是恢复的（_restore_started_at 没设）就是 None，见下面 test_start_stream_takes_the_restored_start_time…
    assert 'self.server.config["session_started_at"] = started_at' in start
    assert '"session_started_at": started_at})' in start, "开新的一场时广播（None 或恢复的那个），开着的页面也跟着改"
    demo = src[src.index("    async def start_demo("):src.index("    async def run_demo(")]
    assert 'self.server.config["session_started_at"] = None' in demo
    run_demo = src[src.index("    async def run_demo("):]
    assert run_demo.index("await self._mark_session_live()") < run_demo.index('await self.server.status("live"')


# ---- 复查后第 1 轮：一键更新恢复、崩后恢复算同一场（记号里带着开播时间就接着用） ----

import json as _json
import time as _time

from app import crash_exit
from app import settings as settings_mod

URL = "https://www.tiktok.com/@someone/live"


def _resume_rig(monkeypatch, tmp_path):
    monkeypatch.setattr(settings_mod, "SETTINGS_FILE", tmp_path / "settings.json")
    p = _pipeline()
    starts = []

    async def start_stream(url, media=None):                 # 恢复那几处只把开播时间交给 start_stream
        starts.append((url, getattr(p, "_restore_started_at", None)))

    p.start_stream = start_stream
    return p, starts


def test_valid_started_at_accepts_only_a_recent_number():
    now = 1_800_000_000.0
    assert Pipeline._valid_started_at(now - 3600, now) == now - 3600
    assert Pipeline._valid_started_at(int(now - 60), now) == now - 60
    for bad in (None, True, "1799996400", float("nan"), now + 3600, now - 49 * 3600, [now]):
        assert Pipeline._valid_started_at(bad, now) is None, bad


def test_update_resume_marker_with_the_start_time_continues_the_same_session(monkeypatch, tmp_path):
    p, starts = _resume_rig(monkeypatch, tmp_path)
    now = 1_800_000_000.0
    settings_mod.save_setting("resume_after_update",
                              {"url": URL, "at": now - 30, "to_version": "9.9.9", "session_started_at": now - 4000})
    assert _run(p.resume_after_update(now=now)) is True
    assert starts == [(URL, now - 4000)], "带着开播时间：算同一场"


def test_update_resume_marker_without_the_start_time_is_a_new_session(monkeypatch, tmp_path):
    p, starts = _resume_rig(monkeypatch, tmp_path)
    now = 1_800_000_000.0
    settings_mod.save_setting("resume_after_update", {"url": URL, "at": now - 30, "to_version": "9.9.9"})
    assert _run(p.resume_after_update(now=now)) is True
    assert starts == [(URL, None)], "老记号没有这个键：当新的一场"


def test_update_marker_and_failure_token_carry_the_start_time_only_when_there_is_one(monkeypatch, tmp_path):
    p, starts = _resume_rig(monkeypatch, tmp_path)
    assert p._save_update_resume({"url": URL, "session_started_at": 1_800_000_000.0}, "9.9.9")
    assert settings_mod.load_settings()["resume_after_update"]["session_started_at"] == 1_800_000_000.0
    assert p._save_update_resume({"url": URL}, "9.9.9")
    assert "session_started_at" not in settings_mod.load_settings()["resume_after_update"], "没有就不写这个键"
    p._stream_active = lambda: False
    p._incident = lambda *a, **k: asyncio.sleep(0)
    p._active_brand_info = lambda: None
    recent = _time.time() - 600
    _run(p._resume_after_update_failure({"url": URL, "session_started_at": recent}, "pip 返回 1"))
    _run(p._resume_after_update_failure({"url": URL}, "pip 返回 1"))
    assert starts == [(URL, recent), (URL, None)]


def test_pause_for_update_puts_the_start_time_into_the_token_only_after_going_live():
    src = (Path(__file__).resolve().parents[1] / "app" / "pipeline.py").read_text(encoding="utf-8")
    body = src[src.index("    async def _pause_for_update("):src.index("    async def _resume_after_update_failure(")]
    assert 'started_at = (self.server.config or {}).get("session_started_at")' in body
    assert 'token["session_started_at"] = started_at' in body


def _crash_marker(**over):
    now = int(_time.time())
    data = {"pid": 123, "url": URL, "media": None, "brand": None, "audit_file": "session-x.jsonl",
            "started_at": now - 300, "beat": now - 30}
    data.update(over)
    return data


def _crash_rig(monkeypatch, tmp_path, marker):
    p, starts = _resume_rig(monkeypatch, tmp_path)
    monkeypatch.setattr(crash_exit, "live_marker_path", lambda: tmp_path / "live-now.json")
    (tmp_path / "live-now.json").write_text(_json.dumps(marker), encoding="utf-8")
    p.args = type("A", (), {"demo": False, "url": None})()
    p._active_brand_info = lambda: None
    return p, starts


def test_crash_resume_with_the_start_time_continues_the_same_session(monkeypatch, tmp_path):
    started = _time.time() - 5000
    p, starts = _crash_rig(monkeypatch, tmp_path, _crash_marker(session_started_at=started))
    note = {"restart_no": 1, "prev_pid": 123, "prev_exit": -11, "prev_ran_sec": 300}
    assert _run(p.resume_after_crash(note)) is True
    assert starts == [(URL, started)]


def test_crash_resume_without_the_start_time_is_a_new_session(monkeypatch, tmp_path):
    p, starts = _crash_rig(monkeypatch, tmp_path, _crash_marker())
    note = {"restart_no": 1, "prev_pid": 123, "prev_exit": -11, "prev_ran_sec": 300}
    assert _run(p.resume_after_crash(note)) is True
    assert starts == [(URL, None)]


def test_going_live_writes_the_start_time_into_the_live_marker_at_once(monkeypatch, tmp_path):
    p = _pipeline()
    monkeypatch.setattr(crash_exit, "live_marker_path", lambda: tmp_path / "live-now.json")
    p._live_marker = _crash_marker()
    monkeypatch.setattr("app.pipeline.time.time", lambda: 1759000000.5)
    _run(p._mark_session_live())
    written = _json.loads((tmp_path / "live-now.json").read_text(encoding="utf-8"))
    assert written["session_started_at"] == 1759000000.5 and written["url"] == URL


def test_start_stream_takes_the_restored_start_time_and_then_forgets_it():
    src = (Path(__file__).resolve().parents[1] / "app" / "pipeline.py").read_text(encoding="utf-8")
    start = src[src.index("    async def start_stream("):src.index("    async def _mark_session_live(")]
    assert 'started_at = getattr(self, "_restore_started_at", None)' in start
    assert "self._restore_started_at = None" in start
    assert 'self.server.config["session_started_at"] = started_at' in start
    assert '"session_started_at": started_at})' in start


def test_the_frame_loop_records_the_start_time_right_before_going_live():
    src = (Path(__file__).resolve().parents[1] / "app" / "pipeline.py").read_text(encoding="utf-8")
    i = src.index("await self._mark_session_live()     # 这一场第一次到直播中才记开播时间")
    assert src[i:i + 200].count('await self.server.status("live", "")') == 1, "帧循环里先记开播时间、紧接着发 live"
