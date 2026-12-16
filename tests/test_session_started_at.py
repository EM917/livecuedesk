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
    assert 'self.server.config["session_started_at"] = None' in start
    assert '"session_started_at": None' in start, "开新的一场时广播 None，开着的页面也跟着清"
    demo = src[src.index("    async def start_demo("):src.index("    async def run_demo(")]
    assert 'self.server.config["session_started_at"] = None' in demo
    run_demo = src[src.index("    async def run_demo("):]
    assert run_demo.index("await self._mark_session_live()") < run_demo.index('await self.server.status("live"')
