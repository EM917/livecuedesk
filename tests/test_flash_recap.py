"""闪购回顾的记账（app/flash_recap.py）：纯逻辑，状态 dict 进、记录出，没有 IO、没有时钟。
状态是 StatusTracker 交出的那份的最小形状：{"conn", "stale", "products": [{"id", "title", "state", "round", "stock_left",
"stock_total", "renewals"}]}。商品名都是虚构的。"""
from app.flash_recap import (ABSENT_TICKS, GAP_SEC, LINKS_CAP, OBSERVE_CAP_SEC, ROUNDS_CAP, TITLE_CAP, UNKNOWN_SEC,
                             FlashRecap, link_of)

WALL = 1_800_000_000.0


def prod(pid="p1", state="live", rnd=1, left=10, total=20, ren=0, title="Fictional Gel Mask"):
    return {"id": pid, "title": title, "state": state, "round": rnd, "stock_left": left, "stock_total": total,
            "renewals": ren}


def st(*products, conn="ok", stale=False):
    return {"conn": conn, "stale": stale, "products": list(products)}


def rounds_of(records):
    return [fields for kind, fields in records if kind == "flash_round"]


def links_of(records):
    return [fields for kind, fields in records if kind == "flash_link"]


def feed(recap, steps, start=1000.0, every=3.0):
    """steps: 状态列表，每跳隔 every 秒。返回所有记录。"""
    out, mono = [], start
    for state in steps:
        out.extend(recap.note(state, mono, WALL + (mono - start)))
        mono += every
    return out


def test_link_states_are_ok_stale_down_bad():
    assert link_of(st()) == "ok"
    assert link_of(st(stale=True)) == "stale"
    assert link_of({"conn": "unreachable"}) == "down"
    assert link_of({"conn": "bad_response"}) == "bad"
    assert link_of(None) == "down"


def test_link_row_is_written_first_and_on_every_change_only():
    recap = FlashRecap()
    out = feed(recap, [st(), st(), {"conn": "unreachable", "products": []}, {"conn": "unreachable", "products": []}, st()])
    states = [(row["state"], row["prev"]) for row in links_of(out)]
    assert states == [("ok", None), ("down", "ok"), ("ok", "down")]


def test_a_first_live_round_is_midway_and_sold_is_the_drop_in_stock():
    recap = FlashRecap()
    out = feed(recap, [st(prod(left=10)), st(prod(left=8)), st(prod(left=5)), st(prod(left=5))])
    assert rounds_of(out) == []
    closed = rounds_of(recap.flush(WALL + 100))
    assert len(closed) == 1
    row = closed[0]
    assert row["mid"] is True and row["sold"] == 5 and row["restocked"] == 0
    assert row["start_left"] == 10 and row["end_left"] == 5 and row["end"] == "session_end"
    assert row["observed_sec"] == 9.0 and row["stock_total"] == 20 and row["round"] == 1


def test_a_rise_in_stock_is_restock_not_a_negative_sale():
    recap = FlashRecap()
    feed(recap, [st(prod(left=10)), st(prod(left=15)), st(prod(left=12))])
    row = rounds_of(recap.flush(WALL))[0]
    assert row["sold"] == 3 and row["restocked"] == 5


def test_round_number_change_closes_the_old_round_and_opens_a_new_one():
    recap = FlashRecap()
    out = feed(recap, [st(prod(rnd=1, left=10)), st(prod(rnd=1, left=6)), st(prod(rnd=2, left=20, ren=1)),
                       st(prod(rnd=2, left=18, ren=1))])
    first = rounds_of(out)
    assert len(first) == 1 and first[0]["end"] == "round_changed" and first[0]["sold"] == 4 and first[0]["round"] == 1
    last = rounds_of(recap.flush(WALL))[0]
    assert last["round"] == 2 and last["sold"] == 2 and last["mid"] is False


def test_renewals_credit_the_new_round_and_a_smaller_number_only_resets():
    recap = FlashRecap()
    out = feed(recap, [st(prod(rnd=1, left=10, ren=2)), st(prod(rnd=2, left=20, ren=3)),
                       st(prod(rnd=2, left=19, ren=1)),            # 变小：只重置，不算续开
                       st(prod(rnd=2, left=18, ren=2))])
    assert rounds_of(out)[0]["renewals"] == 0                       # 刚收的旧轮不记这一次续开
    last = rounds_of(recap.flush(WALL))[0]
    assert last["renewals"] == 1 + 1                                 # 2→3 记在新轮上；3→1 重置；1→2 又一次


def test_leaving_live_counts_the_last_drop_of_that_tick_as_closing_drop():
    recap = FlashRecap()
    out = feed(recap, [st(prod(left=10)), st(prod(left=8)), st(prod(state="stopped", left=3))])
    row = rounds_of(out)[0]
    assert row["end"] == "left_live" and row["sold"] == 7 and row["closing_drop"] == 5 and row["end_left"] == 3


def test_leaving_live_with_a_rise_adds_no_sale():
    recap = FlashRecap()
    out = feed(recap, [st(prod(left=10)), st(prod(state="between_rounds", left=20))])
    row = rounds_of(out)[0]
    assert row["sold"] == 0 and row["closing_drop"] == 0


def test_a_round_opened_after_seeing_it_not_live_is_not_midway():
    recap = FlashRecap()
    feed(recap, [st(prod(state="stopped", left=20)), st(prod(state="live", left=20)), st(prod(left=17))])
    row = rounds_of(recap.flush(WALL))[0]
    assert row["mid"] is False and row["sold"] == 3


def test_a_renewal_during_unknown_polls_goes_to_the_round_still_open_when_it_comes_back():
    recap = FlashRecap()
    steps = ([st(prod(left=10, ren=0))] + [st(prod(state="unknown", left=None, ren=1))] * 2
             + [st(prod(left=9, ren=1))])                             # 回到 live 时这一轮还开着
    out = feed(recap, steps)
    assert rounds_of(out) == []
    # 下一轮新开：不许再带着刚才那一次续开
    out = feed(recap, [st(prod(left=8, rnd=2, ren=1))], start=2000.0)
    out += recap.flush(WALL)
    rows = rounds_of(out)
    assert [(row["round"], row["renewals"]) for row in rows] == [(1, 1), (2, 0)]


def test_unknown_only_pauses_and_closes_after_the_limit():
    recap = FlashRecap()
    steps = [st(prod(left=10))] + [st(prod(state="unknown", left=None))] * 3 + [st(prod(left=9))]
    out = feed(recap, steps)
    assert rounds_of(out) == []                                      # 9 秒的 unknown：不收
    row = rounds_of(recap.flush(WALL))[0]
    assert row["sold"] == 1 and row["observed_sec"] == 3.0           # unknown 那几跳不累计时间

    recap = FlashRecap()
    steps = [st(prod(left=10))] + [st(prod(state="unknown", left=None))] * 3
    out = feed(recap, steps, every=UNKNOWN_SEC)
    row = rounds_of(out)[0]
    assert row["end"] == "unknown_timeout"


def test_absent_for_two_polls_closes_one_poll_does_not():
    recap = FlashRecap()
    out = feed(recap, [st(prod(left=10)), st(), st(prod(left=9))])
    assert rounds_of(out) == []
    assert ABSENT_TICKS == 2
    out = feed(FlashRecap(), [st(prod(left=10)), st(), st()])
    assert [r["end"] for r in rounds_of(out)] == ["gone"]


def test_observed_seconds_per_poll_are_capped():
    recap = FlashRecap()
    feed(recap, [st(prod(left=10)), st(prod(left=9))], every=100.0)
    row = rounds_of(recap.flush(WALL))[0]
    assert row["observed_sec"] == OBSERVE_CAP_SEC


def test_a_short_link_drop_keeps_the_round_a_long_one_closes_it_and_starts_over_like_a_new_session():
    down = {"conn": "unreachable", "products": []}
    recap = FlashRecap()
    out = feed(recap, [st(prod(left=10)), down, st(prod(left=8))])
    assert rounds_of(out) == []
    assert rounds_of(recap.flush(WALL))[0]["sold"] == 2

    recap = FlashRecap()
    out = []
    out += recap.note(st(prod(left=10)), 1000.0, WALL)
    out += recap.note(down, 1003.0, WALL + 3)
    out += recap.note(st(prod(state="stopped", left=10)), 1000.0 + GAP_SEC + 10, WALL + 200)
    out += recap.note(st(prod(left=20, rnd=2)), 1000.0 + GAP_SEC + 13, WALL + 203)
    closed = rounds_of(out)
    assert [r["end"] for r in closed] == ["link_gap"]
    nxt = rounds_of(recap.flush(WALL + 300))[0]
    assert nxt["mid"] is False and nxt["round"] == 2 and nxt["start_left"] == 20   # 回来第一眼停着：之后新开的这一轮从头看到，不算中途

    # 断开超过 120 秒，回来第一眼就在 live：旧轮按 link_gap 收掉，新开的这一轮开头没看到，算中途
    recap = FlashRecap()
    out = []
    out += recap.note(st(prod(left=10)), 1000.0, WALL)
    out += recap.note(down, 1003.0, WALL + 3)
    out += recap.note(st(prod(left=6)), 1000.0 + GAP_SEC + 10, WALL + 200)
    out += recap.note(st(prod(left=4)), 1000.0 + GAP_SEC + 13, WALL + 203)
    closed = rounds_of(out)
    assert [r["end"] for r in closed] == ["link_gap"] and closed[0]["end_left"] == 10
    later = rounds_of(recap.flush(WALL + 300))
    assert len(later) == 1 and later[0]["mid"] is True and later[0]["start_left"] == 6 and later[0]["sold"] == 2


def test_stale_counts_as_a_bad_link_and_adds_nothing():
    recap = FlashRecap()
    feed(recap, [st(prod(left=10)), st(prod(left=1), stale=True), st(prod(left=9))])
    row = rounds_of(recap.flush(WALL))[0]
    assert row["sold"] == 1                                          # 陈旧那一跳的库存不算


def test_title_is_cut_to_thirty_and_control_characters_dropped():
    recap = FlashRecap()
    feed(recap, [st(prod(title="A" * 50 + "\n"))])
    row = rounds_of(recap.flush(WALL))[0]
    assert row["title"] == "A" * TITLE_CAP


def test_flush_is_idempotent_and_note_after_flush_is_silent():
    recap = FlashRecap()
    feed(recap, [st(prod())])
    assert len(rounds_of(recap.flush(WALL))) == 1
    assert recap.flush(WALL) == []
    assert recap.note(st(prod()), 5000.0, WALL) == []


def test_products_without_an_id_and_duplicate_ids_are_ignored_safely():
    recap = FlashRecap()
    feed(recap, [st({"id": None, "state": "live", "stock_left": 3}, prod(left=10), prod(left=1))])
    rows = rounds_of(recap.flush(WALL))
    assert len(rows) == 1 and rows[0]["start_left"] == 10


def test_records_carry_only_codes_numbers_and_the_cut_title():
    recap = FlashRecap()
    feed(recap, [st(prod(left=10)), st(prod(left=9))])
    row = rounds_of(recap.flush(WALL))[0]
    assert set(row) == {"product_id", "title", "round", "mid", "stock_total", "start_left", "end_left", "sold",
                        "restocked", "renewals", "observed_sec", "closing_drop", "end", "opened_at", "closed_at"}


def test_round_records_are_capped_per_session():
    recap = FlashRecap()
    out = []
    mono = 1000.0
    for i in range(ROUNDS_CAP + 5):
        out += recap.note(st(prod(rnd=i + 1, left=10)), mono, WALL)
        mono += 3
    assert len(rounds_of(out)) == ROUNDS_CAP          # 3005 轮开了、3004 轮收了，只写前 3000 条
    assert recap.dropped == 4


def test_link_records_are_capped_per_session_and_the_rest_only_counted():
    recap = FlashRecap()
    out = []
    mono = 1000.0
    for i in range(LINKS_CAP + 20):
        out += recap.note(st(prod(left=10)) if i % 2 == 0 else st(prod(left=10), stale=True), mono, WALL)
        mono += 3
    assert len(links_of(out)) == LINKS_CAP
    assert recap.links_dropped == 20


def test_a_round_reopened_after_an_unknown_timeout_is_midway():
    recap = FlashRecap()
    out = []
    out += recap.note(st(prod(left=10)), 1000.0, WALL)
    out += recap.note(st(prod(state="unknown", left=None)), 1003.0, WALL + 3)
    out += recap.note(st(prod(state="unknown", left=None)), 1003.0 + UNKNOWN_SEC + 5, WALL + 130)
    assert [r["end"] for r in rounds_of(out)] == ["unknown_timeout"]
    out += recap.note(st(prod(left=9)), 1003.0 + UNKNOWN_SEC + 8, WALL + 133)
    reopened = rounds_of(recap.flush(WALL + 200))
    assert len(reopened) == 1 and reopened[0]["mid"] is True and reopened[0]["start_left"] == 9
    # unknown 超时收轮后变成结束状态，很久以后真正完整看到开头的新一轮：不算中途
    recap = FlashRecap()
    out = []
    out += recap.note(st(prod(left=10)), 1000.0, WALL)
    out += recap.note(st(prod(state="unknown", left=None)), 1003.0, WALL + 3)
    out += recap.note(st(prod(state="unknown", left=None)), 1003.0 + UNKNOWN_SEC + 5, WALL + 130)
    out += recap.note(st(prod(state="ended", left=None)), 1003.0 + UNKNOWN_SEC + 8, WALL + 133)
    out += recap.note(st(prod(state="ended", left=None)), 5000.0, WALL + 4000)
    out += recap.note(st(prod(left=7)), 5003.0, WALL + 4003)
    later = rounds_of(recap.flush(WALL + 4100))
    assert len(later) == 1 and later[0]["mid"] is False and later[0]["start_left"] == 7
    # 没超时就回到 live：这一轮接着记，不新开
    recap = FlashRecap()
    out = feed(recap, [st(prod(left=10)), st(prod(state="unknown", left=None)), st(prod(left=8))])
    assert rounds_of(out) == []
    assert rounds_of(recap.flush(WALL))[0]["sold"] == 2


def _long_drop(recap, before, back_steps):
    """before 是断开前那一跳的状态；back_steps 是回来以后的几跳（第一跳在断开超过 GAP_SEC 之后）。返回所有记录。"""
    down = {"conn": "unreachable", "products": []}
    out = []
    out += recap.note(before, 1000.0, WALL)
    out += recap.note(down, 1003.0, WALL + 3)
    mono = 1000.0 + GAP_SEC + 10
    for state in back_steps:
        out += recap.note(state, mono, WALL + (mono - 1000.0))
        mono += 3.0
    return out


def test_renewals_made_during_a_long_link_drop_are_not_lost():
    recap = FlashRecap()
    out = _long_drop(recap, st(prod(left=10, ren=1)), [st(prod(left=6, ren=3))])
    (old,) = rounds_of(out)
    assert old["end"] == "link_gap" and old["renewals"] == 0
    (new,) = rounds_of(recap.flush(WALL + 300))
    assert new["mid"] is True and new["renewals"] == 2


def test_renewals_made_during_a_long_drop_count_into_the_next_round_when_it_comes_back_stopped():
    recap = FlashRecap()
    _long_drop(recap, st(prod(ren=1)), [st(prod(state="stopped", ren=2)), st(prod(rnd=2, ren=2))])
    (new,) = rounds_of(recap.flush(WALL + 300))
    assert new["renewals"] == 1 and new["mid"] is False


def test_a_renewal_count_that_went_down_during_a_long_drop_only_resets():
    recap = FlashRecap()
    _long_drop(recap, st(prod(ren=5)), [st(prod(ren=3)), st(prod(ren=4))])
    (new,) = rounds_of(recap.flush(WALL + 300))
    assert new["renewals"] == 1
