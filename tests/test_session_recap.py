"""每场回顾的「算」（app/session_recap.py）：九种场次各数出对的数；两种「断了几次」的数法一致；返回值里搜不到字幕原文。
审计文件是手写的 JSONL（键的顺序同 AuditLog：session_start 的 type 排在附带键后面，别的记录 type 在最前）。"""
import json
import os

import pytest

from app import session_recap as sr

CAPTION = "Esta crema quita las manchas en una semana"      # 字幕原文（虚构）：不许出现在任何返回值里
TITLE = "Fictional Calm Gel Mask"


def head(started="2026-11-25T20:00:00"):
    return dict({"app_version": "0.0.0", "streamer": "fictional", "room_url": "https://example.invalid/@x/live"},
                type="session_start", started_at=started)


def seg(text=CAPTION, seq=1):
    return {"type": "segment", "seq": seq, "text": text, "raw_text": text, "hits": []}


def end(reason="user_stop", ended="2026-11-25T22:00:00", **fields):
    return dict({"type": "session_end", "ended_at": ended, "reason": reason}, **fields)


def summary(**fields):
    return dict({"type": "stream_summary", "at": "2026-11-25T21:05:00.000"}, **fields)


def flash_round(pid="p1", rnd=1, sold=3, renewals=0, mid=False, title=TITLE):
    return {"type": "flash_round", "product_id": pid, "title": title, "round": rnd, "mid": mid, "sold": sold,
            "restocked": 0, "renewals": renewals, "observed_sec": 120.0, "end": "round_changed", "stock_total": 20,
            "opened_at": "2026-11-25T20:30:00", "closed_at": "2026-11-25T20:40:00"}


def write(folder, name, records, tail_raw=""):
    path = folder / (name + ".jsonl")
    lines = [json.dumps(r, ensure_ascii=False) for r in records]
    path.write_text("\n".join(lines) + "\n" + tail_raw, encoding="utf-8")
    return path


STATS = dict(breaks=3, audio_sec=6800.0, monitored_sec=7300.0, heard_span_sec=7200.0, comments_received=900)


def test_a_complete_session(tmp_path):
    write(tmp_path, "session-20261125-200000",
          [head(), seg(), seg(seq=2), seg("", 3), {"type": "alert", "term": "x"}, summary(**STATS), end(**STATS)])
    out = sr.recap_of("session-20261125-200000", tmp_path)
    assert out["complete"] is True and out["duration_sec"] == 7200 and out["end_reason"] == "user_stop"
    assert out["captions"] == 2 and out["alerts"] == 1 and out["comments"] == 900
    assert out["heard"] == {"audio_sec": 6800.0, "span_sec": 7200.0, "pct": 94, "basis": "heard"}
    assert out["breaks"] == 2                                # 三轮拉流结束，最后一轮是你点停止结束的，不算断
    assert out["started_at"] == "2026-11-25T20:00:00" and out["flash"]["has_rounds"] is False


def test_the_stream_ending_on_its_own_does_not_count_the_last_round_as_a_break(tmp_path):
    write(tmp_path, "session-20261125-200000", [head(), seg(), end("offline", **dict(STATS, breaks=1))])
    assert sr.recap_of("session-20261125-200000", tmp_path)["breaks"] == 0


def test_a_failed_reconnect_end_keeps_every_break(tmp_path):
    write(tmp_path, "session-20261125-200000", [head(), seg(), end("reconnect_exhausted", **STATS)])
    assert sr.recap_of("session-20261125-200000", tmp_path)["breaks"] == 3


def test_a_session_end_without_reason_or_stream_fields_is_filled_in_from_the_last_stream_summary(tmp_path):
    bare_end = {"type": "session_end", "ended_at": "2026-11-25T22:00:00"}       # audit.close() 没带原因：不并拉流汇总
    write(tmp_path, "session-20261125-200000",
          [head(), seg(), summary(**dict(STATS, breaks=1)), seg(seq=2), summary(**STATS), bare_end])
    out = sr.recap_of("session-20261125-200000", tmp_path)
    assert out["complete"] is True and out["end_reason"] is None and out["duration_sec"] == 7200
    assert out["heard"] == {"audio_sec": 6800.0, "span_sec": 7200.0, "pct": 94, "basis": "heard"}
    assert out["breaks"] == 3                                # 没有结束原因：不知道是不是被外面结束的，不减一
    row = sr.list_recaps(directory=tmp_path)[0]
    assert row["complete"] is True and row["heard_pct"] == 94 and row["breaks"] == 3
    # 逐项补：session_end 自己有的那一项不被汇总盖掉
    write(tmp_path, "session-20261125-210000",
          [head("2026-11-25T21:00:00"), seg(), summary(**STATS),
           end("user_stop", ended="2026-11-25T23:00:00", breaks=5)])
    out = sr.recap_of("session-20261125-210000", tmp_path)
    assert out["breaks"] == 4 and out["heard"]["pct"] == 94


def test_the_tail_keeps_looking_for_a_stream_summary_when_session_end_lacks_the_fields(tmp_path):
    bare_end = {"type": "session_end", "ended_at": "2026-11-25T22:00:00"}
    filler = [seg(seq=i) for i in range(1, 900)]            # 比起始的 64 KB 尾巴还长：汇总在更前面
    write(tmp_path, "session-20261125-200000", [head(), summary(**STATS)] + filler + [bare_end])
    assert (tmp_path / "session-20261125-200000.jsonl").stat().st_size > sr.TAIL_START_BYTES
    row = sr.list_recaps(directory=tmp_path)[0]
    assert row["heard_pct"] == 94 and row["breaks"] == 3


def test_a_session_without_session_end_uses_the_last_stream_summary(tmp_path):
    write(tmp_path, "session-20261125-200000",
          [head(), seg(), summary(**dict(STATS, breaks=1)), seg(seq=2), summary(**dict(STATS, breaks=2))])
    out = sr.recap_of("session-20261125-200000", tmp_path)
    assert out["complete"] is False and out["ended_at"] is None and out["end_reason"] is None
    assert out["breaks"] == 2 and out["heard"]["pct"] == 94 and out["comments"] is None
    assert out["duration_sec"] == 3900                       # 到最后一条汇总的时间


def test_an_old_session_without_heard_span_falls_back_to_monitored_sec(tmp_path):
    stats = {k: v for k, v in STATS.items() if k != "heard_span_sec"}
    write(tmp_path, "session-20261125-200000", [head(), end(**stats)])
    heard = sr.recap_of("session-20261125-200000", tmp_path)["heard"]
    assert heard["basis"] == "monitored" and heard["pct"] == 93 and heard["span_sec"] == 7300.0


def test_a_session_with_only_the_header_is_not_listed_but_can_be_read(tmp_path):
    write(tmp_path, "session-20261125-200000", [head()])
    assert sr.list_recaps(directory=tmp_path) == []
    out = sr.recap_of("session-20261125-200000", tmp_path)
    assert out["complete"] is False and out["heard"]["pct"] is None and out["breaks"] is None


def test_short_sessions_are_not_listed(tmp_path):
    write(tmp_path, "session-20261125-200000", [head(), end(ended="2026-11-25T20:00:10", **STATS)])
    write(tmp_path, "session-20261125-210000", [head("2026-11-25T21:00:00"), end(ended="2026-11-25T21:10:00", **STATS)])
    assert [r["id"] for r in sr.list_recaps(directory=tmp_path)] == ["session-20261125-210000"]


def test_flash_sales_by_product_and_by_round(tmp_path):
    write(tmp_path, "session-20261125-200000",
          [head(), flash_round("p1", 1, 4, 1, mid=True), flash_round("p1", 2, 6, 0), flash_round("p2", 1, 2, 2, title=None),
           {"type": "flash_link", "state": "ok"}, end(**STATS)])
    flash = sr.recap_of("session-20261125-200000", tmp_path)["flash"]
    assert flash["has_rounds"] is True and flash["rounds"] == 3 and flash["sold"] == 12 and flash["renewals"] == 3
    first, second = flash["products"]
    assert first["title"] == TITLE and first["sold"] == 10 and first["renewals"] == 1
    assert [(r["round"], r["sold"], r["mid"]) for r in first["rounds"]] == [(1, 4, True), (2, 6, False)]
    assert second["title"] is None and second["sold"] == 2
    assert flash["link_changes"] == 1


def test_broken_lines_are_skipped(tmp_path):
    path = write(tmp_path, "session-20261125-200000", [head(), seg(), end(**STATS)])
    path.write_text(path.read_text(encoding="utf-8").replace('{"type": "session_end"', 'garbage\n{"type": "session_end"'),
                    encoding="utf-8")
    out = sr.recap_of("session-20261125-200000", tmp_path)
    assert out["complete"] is True and out["captions"] == 1
    write(tmp_path, "session-20261126-200000", [head("2026-11-26T20:00:00"), summary(**STATS)], tail_raw='{"type": "stream_su')
    assert sr.recap_of("session-20261126-200000", tmp_path)["breaks"] == 3


def test_two_ways_of_counting_breaks_agree(tmp_path):
    for reason in ("user_stop", "offline", "reconnect_exhausted", None):
        records = [head(), {"type": "stream_break", "reason": "stall"}, {"type": "stream_break", "reason": "eof"},
                   {"type": "stream_break", "reason": "cancelled"}]
        stats = dict(STATS, breaks=3)
        records.append(end(reason, **stats) if reason else summary(**stats))
        name = "session-20261125-2000%02d" % (len(os.listdir(tmp_path)))
        write(tmp_path, name, records)
        by_field = sr.recap_of(name, tmp_path)["breaks"]
        assert by_field == sr._breaks_by_stream_break(records, reason), reason


def test_ids_must_be_whole_session_file_names(tmp_path):
    write(tmp_path, "session-20261125-200000", [head(), end(**STATS)])
    for bad in ("../session-20261125-200000", "session-20261125-200000.jsonl", "session-1", "", None, 5,
                "session-20261125-200000/../x", "session-20261125-200000 ", "actions-20261125"):
        assert sr.recap_of(bad, tmp_path) is None
    assert sr.recap_of("session-20261125-200001", tmp_path) is None          # 不存在


def test_list_is_newest_first_limited_and_can_exclude_the_live_session(tmp_path):
    for day in range(1, 6):
        write(tmp_path, "session-202611%02d-200000" % day,
              [head("2026-11-%02dT20:00:00" % day), end(ended="2026-11-%02dT21:00:00" % day, **STATS)])
    write(tmp_path, "actions-20261105.jsonl"[:-6], [{"type": "request"}])
    (tmp_path / "other.txt").write_text("x")
    rows = sr.list_recaps(limit=3, directory=tmp_path)
    assert [r["id"] for r in rows] == ["session-20261105-200000", "session-20261104-200000", "session-20261103-200000"]
    skip = tmp_path / "session-20261105-200000.jsonl"
    rows = sr.list_recaps(limit=2, exclude=[skip], directory=tmp_path)
    assert [r["id"] for r in rows] == ["session-20261104-200000", "session-20261103-200000"]
    assert set(rows[0]) == {"id", "started_at", "duration_sec", "complete", "heard_pct", "breaks"}


def test_same_second_suffix_sorts_after_the_plain_name(tmp_path):
    for name in ("session-20261125-200000", "session-20261125-200000-2"):
        write(tmp_path, name, [head(), end(**STATS)])
    assert [r["id"] for r in sr.list_recaps(directory=tmp_path)] == ["session-20261125-200000-2", "session-20261125-200000"]


def test_missing_folder_lists_nothing(tmp_path):
    assert sr.list_recaps(directory=tmp_path / "nope") == []


def test_a_long_file_is_read_from_the_tail_for_the_list(tmp_path):
    big = [head()] + [seg(seq=i) for i in range(3000)] + [end(**STATS)]
    write(tmp_path, "session-20261125-200000", big)
    (row,) = sr.list_recaps(directory=tmp_path)
    assert row["complete"] is True and row["breaks"] == 2


def test_nothing_returned_contains_caption_text_or_names(tmp_path):
    write(tmp_path, "session-20261125-200000", [head(), seg(), seg(seq=2), flash_round(), end(**STATS)])
    blob = json.dumps(sr.recap_of("session-20261125-200000", tmp_path), ensure_ascii=False)
    blob += json.dumps(sr.list_recaps(directory=tmp_path), ensure_ascii=False)
    assert CAPTION not in blob and "fictional" not in blob and "example.invalid" not in blob


def test_default_folder_is_the_audit_log_dir(tmp_path, monkeypatch):
    from app import audit
    monkeypatch.setattr(audit, "LOG_DIR", tmp_path)
    write(tmp_path, "session-20261125-200000", [head(), end(**STATS)])
    assert len(sr.list_recaps()) == 1 and sr.recap_of("session-20261125-200000")["complete"] is True


def test_the_tail_stops_at_a_stream_summary_when_there_is_no_session_end(tmp_path, monkeypatch):
    # 没收尾的文件：往回读找到 stream_summary、前面没有 session_end，就不再翻倍去读更前面的内容
    filler = [seg(seq=i) for i in range(1, 400)]
    path = write(tmp_path, "session-20261125-200000", [head()] + filler + [summary(**STATS), seg(seq=500)])
    assert path.stat().st_size > 20000
    monkeypatch.setattr(sr, "TAIL_START_BYTES", 2000)
    sizes = []
    real_open = open

    class Spy:
        def __init__(self, fh):
            self.fh = fh

        def __enter__(self):
            return self

        def __exit__(self, *a):
            self.fh.close()

        def seek(self, pos):
            return self.fh.seek(pos)

        def read(self, n):
            sizes.append(n)
            return self.fh.read(n)

    monkeypatch.setattr(sr, "open", lambda p, mode="r": Spy(real_open(p, mode)), raising=False)
    found = sr._tail_records(path)
    assert found["session_end"] is None and found["stream_summary"]["breaks"] == 3
    assert sizes == [2000]                                   # 只读了第一个窗口
