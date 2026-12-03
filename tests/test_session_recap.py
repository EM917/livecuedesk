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


def test_the_heard_percent_is_rounded_not_cut_off(tmp_path):
    """TM21（12-01 故意改坏一轮）：听到的百分比四舍五入，不是截掉小数。94.97% 写 95%，94.4% 写 94%。"""
    stats = dict(STATS, audio_sec=6838.0)                        # 6838 / 7200 = 94.97%
    write(tmp_path, "session-20261125-200000", [head(), seg(), summary(**stats), end(**stats)])
    assert sr.recap_of("session-20261125-200000", tmp_path)["heard"]["pct"] == 95
    assert sr.list_recaps(directory=tmp_path)[0]["heard_pct"] == 95
    assert sr._heard({"audio_sec": 944.0, "heard_span_sec": 1000.0})["pct"] == 94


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


# ---- 被崩溃切成两份的一场（app/pipeline_crash.py）：按一场算 ----------------------------------------------

def _crashed_pair(tmp_path, second_segments=True, beat=None, **second_extra):
    """第一份 20:00 开、崩在 20:30 前后（崩后补的 session_end 是 unclean_exit）；第二份接着听，session_start 带
    resumed_after / resumed_from / crash_last_beat_at（整数 epoch 秒）。时间按真实格式造（秒、毫秒的 ISO 字符串），
    不依赖机器时区。"""
    from datetime import datetime

    first = dict(breaks=1, audio_sec=1700.0, monitored_sec=1800.0, heard_span_sec=1790.0, comments_received=100)
    write(tmp_path, "session-20261120-200000",
          [head("2026-11-20T20:00:00"), seg(), summary(**first),
           end("unclean_exit", ended="2026-11-20T20:29:50", recovered=True, **first)])
    beat = int(datetime.fromisoformat("2026-11-20T20:30:00").timestamp()) if beat is None else beat
    start2 = dict(head("2026-11-20T20:30:30"), resumed_after="crash", resumed_from="session-20261120-200000.jsonl",
                  crash_last_beat_at=beat, **second_extra)
    second = dict(breaks=0, audio_sec=1800.0, monitored_sec=1800.0, heard_span_sec=1790.0, comments_received=50)
    records = [start2]
    if second_segments:
        records.append(dict(seg(seq=1), at="2026-11-20T20:30:42.317"))
    records += [seg(seq=2), {"type": "alert", "term": "x"}, summary(**second),
                end("user_stop", ended="2026-11-20T21:00:30", **second)]
    write(tmp_path, "session-20261120-203030", records)


def test_a_crash_split_session_is_one_row_in_the_list(tmp_path):
    _crashed_pair(tmp_path)
    rows = sr.list_recaps(directory=tmp_path)
    assert len(rows) == 1
    row = rows[0]
    assert row["id"] == "session-20261120-200000" and row["started_at"] == "2026-11-20T20:00:00"
    assert row["duration_sec"] == 1790 + 1800            # 各份相加（第一份 20:00:00 到 20:29:50，第二份 20:30:30 到 21:00:30）
    assert row["complete"] is True                       # 结束原因取最后一份
    assert row["crash"] == {"n": 1, "gap_sec": 42}
    assert row["breaks"] == 1


def test_recap_of_adds_the_parts_and_counts_the_gap_into_the_denominator_only(tmp_path):
    _crashed_pair(tmp_path)
    out = sr.recap_of("session-20261120-200000", tmp_path)
    assert out["crash"] == {"n": 1, "gap_sec": 42}       # 42.317 取整
    assert out["captions"] == 3 and out["alerts"] == 1 and out["comments"] == 150
    assert out["end_reason"] == "user_stop" and out["complete"] is True
    assert out["duration_sec"] == 3590
    heard = out["heard"]
    assert heard["audio_sec"] == 3500.0                  # 听到的各份相加，缺口不算听到
    assert heard["span_sec"] == pytest.approx(1790 + 1790 + 42.317, abs=0.2)     # 缺口算进分母
    assert heard["pct"] == int(round(3500.0 / (1790 + 1790 + 42.317) * 100))
    assert out["breaks"] == 1


def test_without_a_segment_the_second_sessions_own_start_time_is_used(tmp_path):
    _crashed_pair(tmp_path, second_segments=False)
    out = sr.recap_of("session-20261120-200000", tmp_path)
    assert out["crash"] == {"n": 1, "gap_sec": 30}       # 20:30:00 到它自己的 started_at 20:30:30


def test_a_missing_or_wrongly_typed_beat_gives_a_zero_gap_but_still_counts_the_crash(tmp_path):
    _crashed_pair(tmp_path, beat="2026-11-20T20:30:00")                   # ISO 字符串（写错类型）：不抛
    assert sr.recap_of("session-20261120-200000", tmp_path)["crash"] == {"n": 1, "gap_sec": 0}
    for f in tmp_path.glob("*.jsonl"):
        f.unlink()
    _crashed_pair(tmp_path, beat=None)
    out_path = tmp_path / "session-20261120-203030.jsonl"
    lines = out_path.read_text(encoding="utf-8").splitlines()
    first = json.loads(lines[0])
    del first["crash_last_beat_at"]                                       # 缺失
    out_path.write_text("\n".join([json.dumps(first)] + lines[1:]) + "\n", encoding="utf-8")
    assert sr.recap_of("session-20261120-200000", tmp_path)["crash"] == {"n": 1, "gap_sec": 0}


def test_only_the_second_part_is_one_part_and_does_not_fail(tmp_path):
    _crashed_pair(tmp_path)
    (tmp_path / "session-20261120-200000.jsonl").unlink()                 # 第一份被删了
    rows = sr.list_recaps(directory=tmp_path)
    assert [r["id"] for r in rows] == ["session-20261120-203030"] and "crash" not in rows[0]
    out = sr.recap_of("session-20261120-203030", tmp_path)
    assert "crash" not in out and out["captions"] == 2


def test_a_resumed_from_that_points_nowhere_is_ignored(tmp_path):
    _crashed_pair(tmp_path, )
    (tmp_path / "session-20261120-200000.jsonl").unlink()
    path = tmp_path / "session-20261120-203030.jsonl"
    text = path.read_text(encoding="utf-8").replace("session-20261120-200000.jsonl", "session-19990101-000000.jsonl")
    path.write_text(text, encoding="utf-8")
    assert len(sr.list_recaps(directory=tmp_path)) == 1


def test_a_chain_is_cut_at_four_parts(tmp_path):
    names = ["session-20261120-200000", "session-20261120-201000", "session-20261120-202000",
             "session-20261120-203000", "session-20261120-204000"]
    stats = dict(breaks=0, audio_sec=500.0, monitored_sec=600.0, heard_span_sec=600.0)
    for i, name in enumerate(names):
        start = dict(head("2026-11-20T20:{:02d}:00".format(i * 10)))
        if i:
            start.update(resumed_after="crash", resumed_from=names[i - 1] + ".jsonl", crash_last_beat_at=1)
        write(tmp_path, name, [start, seg(), summary(**stats),
                               end("unclean_exit", ended="2026-11-20T20:{:02d}:00".format(i * 10 + 9), **stats)])
    assert sr.recap_of(names[0], tmp_path)["crash"]["n"] == 3               # 四份：三个接缝，第五份不串
    rows = sr.list_recaps(directory=tmp_path)
    assert rows[0]["id"] == names[1] and rows[0]["crash"]["n"] == 3         # 从最新的往回数四份
    assert len(rows) == 2 and rows[1]["id"] == names[0]


def test_unrelated_sessions_are_never_chained(tmp_path):
    stats = dict(breaks=0, audio_sec=500.0, monitored_sec=600.0, heard_span_sec=600.0)
    for name, started in (("session-20261120-200000", "2026-11-20T20:00:00"),
                          ("session-20261120-210000", "2026-11-20T21:00:00")):
        write(tmp_path, name, [head(started), seg(), summary(**stats), end(ended=started[:11] + "21:59:00", **stats)])
    rows = sr.list_recaps(directory=tmp_path)
    assert len(rows) == 2 and all("crash" not in r for r in rows)
    assert "crash" not in sr.recap_of("session-20261120-200000", tmp_path)


def test_the_merged_result_has_no_caption_text(tmp_path):
    _crashed_pair(tmp_path)
    blob = json.dumps(sr.recap_of("session-20261120-200000", tmp_path)) + json.dumps(sr.list_recaps(directory=tmp_path))
    assert CAPTION not in blob


# ---- 翻译用量（session_end.api_usage，app/usage_meter.py 记）----------------------------------------------------

U = {"claude_haiku": {"calls": 3, "in": 1200, "out": 300}, "claude_review": {"calls": 1, "in": 1500, "out": 120}}


def test_a_closed_session_brings_its_translation_usage(tmp_path):
    write(tmp_path, "session-20261125-200000", [head(), seg(), end(**STATS, api_usage=U)])
    assert sr.recap_of("session-20261125-200000", tmp_path)["api_usage"] == U


def test_an_old_session_has_no_translation_usage(tmp_path):
    write(tmp_path, "session-20261125-200000", [head(), seg(), end(**STATS)])
    assert sr.recap_of("session-20261125-200000", tmp_path)["api_usage"] is None


def test_bad_usage_values_and_unknown_kinds_are_dropped(tmp_path):
    messy = {"claude_haiku": {"calls": 2, "in": -5, "out": True, "extra": 1},
             "claude_sonnet": {"calls": 0, "in": 5, "out": 5}, "claude_other": {"calls": "3"},
             "claude_review": "x", "google": {"calls": 9}, "deepl": {"calls": 1, "chars": 10},
             "claude_x": {"calls": 1}}
    write(tmp_path, "session-20261125-200000", [head(), seg(), end(**STATS, api_usage=messy)])
    assert sr.recap_of("session-20261125-200000", tmp_path)["api_usage"] == {"claude_haiku": {"calls": 2}}
    for n, bad in enumerate(({"google": {"calls": 9}, "claude_haiku": {"calls": 10 ** 12 + 1}},
                             {"claude_haiku": {"calls": 1.5}})):
        name = "session-2026112%d-210000" % (6 + n)
        write(tmp_path, name, [head("2026-11-2%d" % (6 + n) + "T21:00:00"), seg(),
                               end(ended="2026-11-2%d" % (6 + n) + "T22:00:00", **STATS, api_usage=bad)])
        assert sr.recap_of(name, tmp_path)["api_usage"] is None


def test_an_unclean_exit_never_reads_usage_from_the_stream_summary(tmp_path):
    write(tmp_path, "session-20261125-200000",
          [head(), seg(), summary(**STATS, api_usage=U), end("unclean_exit", recovered=True, **STATS)])
    assert sr.recap_of("session-20261125-200000", tmp_path)["api_usage"] is None


def test_a_crash_split_session_has_no_translation_usage(tmp_path):
    _crashed_pair(tmp_path)
    path = tmp_path / "session-20261120-203030.jsonl"
    lines = path.read_text(encoding="utf-8").splitlines()
    last = json.loads(lines[-1])
    assert last["type"] == "session_end"
    last["api_usage"] = U
    lines[-1] = json.dumps(last, ensure_ascii=False)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    out = sr.recap_of("session-20261120-200000", tmp_path)
    assert out["crash"]["n"] == 1                       # 确认真是串起来的一场，防假绿
    assert out["api_usage"] is None


def test_no_session_end_means_no_translation_usage(tmp_path):
    write(tmp_path, "session-20261125-200000", [head(), seg(), summary(**STATS, api_usage=U)])
    out = sr.recap_of("session-20261125-200000", tmp_path)
    assert out["complete"] is False and out["api_usage"] is None


def test_a_kind_with_only_calls_is_kept(tmp_path):
    write(tmp_path, "session-20261125-200000",
          [head(), seg(), end(**STATS, api_usage={"claude_haiku": {"calls": 3}})])
    assert sr.recap_of("session-20261125-200000", tmp_path)["api_usage"] == {"claude_haiku": {"calls": 3}}


def test_a_crash_recovered_end_is_not_a_closing_record(tmp_path):
    write(tmp_path, "session-20261125-200000",
          [head(), seg(), summary(**STATS), end("unclean_exit", ended="2026-11-25T21:30:00", recovered=True)])
    write(tmp_path, "session-20261126-200000",
          [head("2026-11-26T20:00:00"), seg(), summary(**STATS), end("user_stop", ended="2026-11-26T22:00:00", **STATS)])
    rows = {r["id"]: r for r in sr.list_recaps(directory=tmp_path)}
    assert rows["session-20261125-200000"]["complete"] is False
    assert rows["session-20261126-200000"]["complete"] is True      # 防改反：正常收尾照样算
    out = sr.recap_of("session-20261125-200000", tmp_path)
    assert out["complete"] is False and out["end_reason"] == "unclean_exit"
    assert out["heard"]["pct"] == 94 and out["breaks"] == 3
    assert sr.recap_of("session-20261126-200000", tmp_path)["complete"] is True


def test_a_crash_chain_whose_last_part_is_also_recovered_is_not_complete(tmp_path):
    _crashed_pair(tmp_path)
    path = tmp_path / "session-20261120-203030.jsonl"
    lines = path.read_text(encoding="utf-8").splitlines()
    lines[-1] = json.dumps(end("unclean_exit", ended="2026-11-20T21:00:30", recovered=True))
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    (row,) = sr.list_recaps(directory=tmp_path)
    assert row["complete"] is False and row["crash"]["n"] == 1
    assert sr.recap_of("session-20261120-200000", tmp_path)["complete"] is False


def test_a_clock_set_back_keeps_the_session_listed_without_a_length(tmp_path):
    write(tmp_path, "session-20261125-200000",
          [head("2026-11-25T20:00:00"), seg(), end(ended="2026-11-25T18:00:00", **STATS)])
    (row,) = sr.list_recaps(directory=tmp_path)
    assert row["duration_sec"] is None and row["heard_pct"] == 94
    assert sr.recap_of("session-20261125-200000", tmp_path)["duration_sec"] is None


def test_a_start_with_a_timezone_and_an_end_without_gives_no_length_not_an_error(tmp_path):
    write(tmp_path, "session-20261125-200000",
          [head("2026-11-25T20:00:00+08:00"), seg(), end(ended="2026-11-25T22:00:00", **STATS)])
    (row,) = sr.list_recaps(directory=tmp_path)
    assert row["duration_sec"] is None


def test_one_unreadable_file_does_not_hide_the_others(tmp_path, monkeypatch):
    for day in (24, 25, 26):
        write(tmp_path, "session-202611%d-200000" % day,
              [head("2026-11-%dT20:00:00" % day), seg(), end(ended="2026-11-%dT22:00:00" % day, **STATS)])
    real = sr._tail_records

    def flaky(path, *a, **k):
        if "20261125" in str(path):
            raise RuntimeError("boom")
        return real(path, *a, **k)
    monkeypatch.setattr(sr, "_tail_records", flaky)
    assert [r["id"] for r in sr.list_recaps(directory=tmp_path)] == ["session-20261126-200000", "session-20261124-200000"]


def test_a_failing_chain_does_not_swallow_its_older_part(tmp_path, monkeypatch):
    _crashed_pair(tmp_path)
    real = sr._chain_row

    def flaky(chain):
        if len(chain) == 2:
            raise RuntimeError("boom")
        return real(chain)
    monkeypatch.setattr(sr, "_chain_row", flaky)
    rows = sr.list_recaps(directory=tmp_path)
    assert len(rows) == 1 and rows[0]["id"] == "session-20261120-200000" and "crash" not in rows[0]
