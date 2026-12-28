"""审计里闪购回顾的两种记录（flash_round、flash_link）和 AuditLog.pre_close 挂钩（app/audit.py），
还有拉流汇总多出来的 heard_span_sec（app/stream_watch.py）。"""
import json

from app.audit import AuditLog
from app.stream_watch import StreamWatch


def rows(audit):
    return [json.loads(line) for line in audit.path.read_text(encoding="utf-8").splitlines()]


def types(audit):
    return [r["type"] for r in rows(audit)]


def test_flash_records_keep_the_skeleton_keys_and_cannot_be_overridden(tmp_path):
    a = AuditLog(room_url="https://example.invalid/@x/live", log_dir=tmp_path)
    a.flash_link("ok", prev=None, type="evil", at="evil")
    a.flash_round(product_id="p1", title="Fictional Mask", sold=3, type="evil", at="evil")
    a.close()
    link, rnd = [r for r in rows(a) if r["type"].startswith("flash_")]
    assert link["type"] == "flash_link" and link["state"] == "ok" and link["prev"] is None and link["at"] != "evil"
    assert rnd["type"] == "flash_round" and rnd["sold"] == 3 and rnd["title"] == "Fictional Mask" and rnd["at"] != "evil"


def test_pre_close_runs_before_session_end_once_and_whatever_the_reason(tmp_path):
    for reason in ("user_stop", None, "window_closed", "signal"):
        calls = []
        a = AuditLog(room_url="", log_dir=tmp_path)
        a.pre_close = lambda a=a, calls=calls: (calls.append(1), a.flash_round(product_id="p", sold=1))
        a.close(reason=reason) if reason else a.close()
        assert calls == [1], reason
        assert types(a)[-2:] == ["flash_round", "session_end"], reason
        assert a.pre_close is None
        a.close(reason="again")
        assert calls == [1]


def test_pre_close_that_raises_does_not_stop_session_end(tmp_path):
    a = AuditLog(room_url="", log_dir=tmp_path)

    def boom():
        raise RuntimeError("x")
    a.pre_close = boom
    a.close(reason="user_stop")
    assert types(a)[-1] == "session_end" and rows(a)[-1]["reason"] == "user_stop"


def test_pre_close_does_not_run_when_the_file_never_opened(tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("x")
    a = AuditLog(room_url="", log_dir=blocker / "sub")      # 目录建不起来：没有文件
    calls = []
    a.pre_close = lambda: calls.append(1)
    a.close(reason="user_stop")
    assert calls == []


def test_summary_adds_heard_span_sec_after_monitored_sec_and_changes_nothing_else():
    clock = {"t": 100.0}
    watch = StreamWatch(60.0, mono=lambda: clock["t"], wall=lambda: 0.0)
    keys_before = ["breaks", "audio_sec", "monitored_sec", "max_deaf_sec", "stage_overruns",
                   "no_audio_notices", "tail_sec_total", "coverage"]
    out = watch.summary(0)
    assert out["heard_span_sec"] == 0.0                      # 还没收到过音频
    assert list(out)[:3] == ["breaks", "audio_sec", "monitored_sec"] and list(out)[3] == "heard_span_sec"
    assert [k for k in out if k != "heard_span_sec"] == keys_before
    watch.note_audio(5.0, 110.0, 0.0)
    clock["t"] = 170.0
    out = watch.summary(2)
    assert out["heard_span_sec"] == 60.0 and out["monitored_sec"] == 70.0 and out["breaks"] == 2
