"""直播中记号 logs/live-now.json（app/pipeline_crash.py）：开场写、每 LIVE_BEAT_EVERY_TICKS 跳刷新一次、每条结束的路
之后都没了；写、心跳、删、读任何一步出错都不拦停止和收尾；半成品实例（Pipeline.__new__）上不抛。"""
import json
import os
from types import SimpleNamespace

import pytest

from app import crash_exit, pipeline_crash
from app.audit import AuditLog
from app.pipeline import Pipeline
from tests.helpers import run
from tests.test_resilience_stream import ROOM, RecordingServer, FakeGuard, make_pipeline, rows_of

MARKER_KEYS = {"pid", "url", "media", "brand", "audit_file", "started_at", "beat"}


def _live(monkeypatch, tmp_path):
    p, server = make_pipeline(monkeypatch, tmp_path)
    server.config["room_url"] = ROOM
    p.audit = AuditLog(room_url=ROOM, log_dir=tmp_path / "logs")
    return p, server


def _read():
    return json.loads(crash_exit.live_marker_path().read_text(encoding="utf-8"))


class Clock:
    def __init__(self, t):
        self.t = t

    def time(self):
        return self.t


# ---- 写 --------------------------------------------------------------------------------------

def test_the_marker_has_the_documented_keys_and_integer_times(monkeypatch, tmp_path):
    p, server = _live(monkeypatch, tmp_path)
    p._media_override = "https://pull.example.invalid/a.flv"
    p.brand = "acme"
    p._write_live_marker()
    marker = _read()
    assert set(marker) == MARKER_KEYS
    assert marker["pid"] == os.getpid() and marker["url"] == ROOM
    assert marker["media"] == "https://pull.example.invalid/a.flv" and marker["brand"] == "acme"
    assert marker["audit_file"] == p.audit.path.name
    assert type(marker["started_at"]) is int and type(marker["beat"]) is int
    assert marker["started_at"] == marker["beat"]


def test_demo_mode_and_a_missing_audit_write_nothing(monkeypatch, tmp_path):
    p, server = _live(monkeypatch, tmp_path)
    p.args.demo = True
    p._write_live_marker()
    assert not crash_exit.live_marker_path().exists()
    p.args.demo = False
    p.audit = None
    p._write_live_marker()
    assert not crash_exit.live_marker_path().exists()
    p.audit = SimpleNamespace(path=None)
    p._write_live_marker()
    assert not crash_exit.live_marker_path().exists()


# ---- 心跳 ------------------------------------------------------------------------------------

def test_the_beat_is_refreshed_only_every_third_tick(monkeypatch, tmp_path):
    p, server = _live(monkeypatch, tmp_path)
    clock = Clock(1_800_000_000)
    monkeypatch.setattr(pipeline_crash, "time", clock)
    p._write_live_marker()
    first = _read()
    assert first["beat"] == first["started_at"] == 1_800_000_000
    every = crash_exit.LIVE_BEAT_EVERY_TICKS
    for tick in range(1, every):
        clock.t += 10
        p._beat_live_marker()
        assert _read()["beat"] == 1_800_000_000, tick               # 还没到第 N 跳：不刷新
    clock.t += 10
    p._beat_live_marker()
    marker = _read()
    assert marker["beat"] == 1_800_000_000 + 10 * every and marker["started_at"] == 1_800_000_000
    assert type(marker["beat"]) is int
    for _ in range(every):
        clock.t += 10
        p._beat_live_marker()
    assert _read()["beat"] == clock.t


def test_the_beat_does_not_touch_a_marker_of_another_audit(monkeypatch, tmp_path):
    p, server = _live(monkeypatch, tmp_path)
    p._write_live_marker()
    p.audit = AuditLog(room_url=ROOM, log_dir=tmp_path / "logs")        # 下一场开了（记号还没换）
    before = _read()
    for _ in range(crash_exit.LIVE_BEAT_EVERY_TICKS):
        p._beat_live_marker()
    assert _read() == before


def test_the_stats_loop_has_a_live_marker_step_before_the_audit_health_step():
    import inspect
    text = inspect.getsource(Pipeline._stats_loop)
    assert 'step("live_marker", self._beat_live_marker)' in text
    assert text.index("live_marker") < text.index('step("audit_health"')


# ---- 删：每条路之后都没了 ------------------------------------------------------------------------------

def test_dropping_removes_only_the_marker_of_that_audit(monkeypatch, tmp_path):
    p, server = _live(monkeypatch, tmp_path)
    old = p.audit
    p._write_live_marker()
    new = AuditLog(room_url=ROOM, log_dir=tmp_path / "logs")
    p.audit = new
    p._write_live_marker()                                                # 新一场的记号
    p._drop_live_marker(old)                                              # 晚到的旧收尾
    assert crash_exit.live_marker_path().exists() and _read()["audit_file"] == new.path.name
    p._drop_live_marker(new)
    assert not crash_exit.live_marker_path().exists()


def test_stopping_removes_the_marker_and_closes_the_audit_even_when_removing_fails(monkeypatch, tmp_path):
    p, server = _live(monkeypatch, tmp_path)
    audit = p.audit
    p._write_live_marker()
    run(p.stop_stream())
    assert not crash_exit.live_marker_path().exists()
    assert rows_of(audit.path)[-1]["type"] == "session_end"

    p, server = _live(monkeypatch, tmp_path)
    audit = p.audit
    p._write_live_marker()

    def refuse(*a, **k):
        raise OSError("read-only file system")

    monkeypatch.setattr(os, "remove", refuse)
    run(p.stop_stream())                                                  # 删不掉：停止照样走完
    assert p.audit is None and rows_of(audit.path)[-1]["type"] == "session_end"


def test_a_natural_end_removes_the_marker_too_and_survives_a_failing_removal(monkeypatch, tmp_path):
    p, server = _live(monkeypatch, tmp_path)
    audit = p.audit
    p._write_live_marker()
    p._sleep_guard = FakeGuard()
    p._stats_task = None
    run(p._end_session(audit, reason="stream_ended"))                     # 下播、预算用尽这类自然结束不经过 _stop_locked
    assert not crash_exit.live_marker_path().exists()
    assert rows_of(audit.path)[-1]["type"] == "session_end"

    p, server = _live(monkeypatch, tmp_path)
    audit = p.audit
    p._write_live_marker()
    p._sleep_guard = FakeGuard()
    p._stats_task = None

    def refuse(*a, **k):
        raise OSError("read-only file system")

    monkeypatch.setattr(os, "remove", refuse)
    run(p._end_session(audit, reason="stream_ended"))
    assert rows_of(audit.path)[-1]["type"] == "session_end"


# ---- 写、删、读失败不外抛，终端只警告一次 ---------------------------------------------------------------

def test_a_failing_write_only_warns_once_and_does_not_raise(monkeypatch, tmp_path, capsys):
    p, server = _live(monkeypatch, tmp_path)
    blocker = tmp_path / "file"
    blocker.write_text("x", encoding="utf-8")
    monkeypatch.setattr(crash_exit, "logs_dir", lambda: blocker / "logs")
    p._write_live_marker()
    p._write_live_marker()
    assert p._live_marker_warned is True
    out = capsys.readouterr().out
    assert out.count("直播中记号写不了") == 1 and "崩后不会自动接着听" in out


@pytest.mark.skipif(os.name == "nt", reason="Windows 上权限归 ACL 管")
def test_the_marker_is_created_readable_only_by_this_account(monkeypatch, tmp_path):
    """记号里有直播间地址（手贴过时还有带签名的流地址）：建出来就是 0600，升级前留下的 0644 记号也被换掉（强复查 C 建议 4）。"""
    p, server = _live(monkeypatch, tmp_path)
    path = crash_exit.live_marker_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("{}", encoding="utf-8")
    os.chmod(str(path), 0o644)
    old_mask = os.umask(0o022)
    try:
        p._write_live_marker()
    finally:
        os.umask(old_mask)
    assert os.stat(str(path)).st_mode & 0o777 == 0o600
    assert _read()["url"] == ROOM
    assert [f.name for f in path.parent.iterdir() if ".tmp-" in f.name] == []      # 临时文件没留下


def test_a_half_written_marker_is_ignored_by_drop_and_removed_by_the_start_up_read(monkeypatch, tmp_path):
    p, server = _live(monkeypatch, tmp_path)
    path = crash_exit.live_marker_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text('{"pid": 12', encoding="utf-8")
    p._drop_live_marker(p.audit)
    assert path.exists()
    assert p._take_live_marker() is None and not path.exists()


def test_reading_a_marker_that_is_not_a_json_object_gives_none_and_deletes_it(monkeypatch, tmp_path):
    p, server = _live(monkeypatch, tmp_path)
    path = crash_exit.live_marker_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("[1, 2]", encoding="utf-8")
    assert p._take_live_marker() is None and not path.exists()


# ---- 半成品实例 ------------------------------------------------------------------------------------

def test_none_of_the_marker_functions_raise_on_a_half_built_pipeline():
    p = Pipeline.__new__(Pipeline)
    p._write_live_marker()
    p._beat_live_marker()
    p._drop_live_marker(None)
    p._drop_live_marker(SimpleNamespace(path=None))
    p.discard_live_marker()
    assert p._take_live_marker() is None
    run(p._publish_crash_resumed(True))
    assert not crash_exit.live_marker_path().exists()


def test_a_half_built_pipeline_with_a_server_but_no_audit_args_or_brand(monkeypatch):
    p = Pipeline.__new__(Pipeline)
    p.server = RecordingServer()
    p.audit = SimpleNamespace(path=crash_exit.logs_dir() / "session-x.jsonl")
    p._write_live_marker()
    assert _read()["url"] is None and _read()["brand"] is None
    p._drop_live_marker(p.audit)
    assert not crash_exit.live_marker_path().exists()
