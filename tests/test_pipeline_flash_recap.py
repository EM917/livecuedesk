"""闪购回顾的接线（app/pipeline_flash_recap.py）：监听中每一跳闪购轮询把状态交给 FlashRecap，记录写进这一场自己的审计，
关审计之前由 AuditLog.pre_close 收尾。不碰真的 9334：状态直接喂给 _flash_recap_note。"""
import inspect
import json

import pytest

from app.audit import AuditLog
from app.pipeline import Pipeline
from app.pipeline_flash import FlashSaleMixin
from app.pipeline_flash_recap import FlashRecapMixin

TITLE = "Fictional Calm Gel Mask"


def prod(left, rnd=1, state="live", pid="p1"):
    return {"id": pid, "title": TITLE, "state": state, "round": rnd, "stock_left": left, "stock_total": 20,
            "renewals": 0}


def state(*products, conn="ok", stale=False):
    return {"conn": conn, "stale": stale, "products": list(products)}


class Clock:
    def __init__(self):
        self.mono, self.wall = 1000.0, 1_800_000_000.0

    def tick(self, sec=3.0):
        self.mono += sec
        self.wall += sec


def make(tmp_path):
    """半成品管线（同别的测试的 Pipeline.__new__ 写法）：只有记账要用到的几个属性。"""
    p = Pipeline.__new__(Pipeline)
    clock = Clock()
    p._flash_mono = lambda: clock.mono
    p._flash_now = lambda: clock.wall
    audit = AuditLog(room_url="", log_dir=tmp_path)
    p.audit = audit
    p._session_state = {"audit": audit}
    return p, audit, clock


def rows(audit):
    return [json.loads(line) for line in audit.path.read_text(encoding="utf-8").splitlines()]


def test_the_mixin_is_on_the_pipeline_and_the_tick_calls_it_after_observe_and_before_the_control_check():
    assert issubclass(Pipeline, FlashRecapMixin)
    src = inspect.getsource(FlashSaleMixin._flash_tick)
    order = [src.index(name) for name in ("_flash_observe(base)", "_flash_recap_note(base)", "_flash_check_control(base)")]
    assert order == sorted(order)
    assert src.count("_flash_recap_note") == 1


def test_a_session_writes_link_rows_while_listening_and_round_rows_before_session_end(tmp_path):
    p, audit, clock = make(tmp_path)
    for left in (10, 8, 5):
        p._flash_recap_note(state(prod(left)))
        clock.tick()
    audit.close(reason="user_stop")
    out = rows(audit)
    kinds = [r["type"] for r in out]
    assert kinds[-3:] == ["flash_link", "flash_round", "session_end"] or kinds[-2:] == ["flash_round", "session_end"]
    assert kinds.count("flash_link") == 1 and kinds.count("flash_round") == 1
    rnd = next(r for r in out if r["type"] == "flash_round")
    assert rnd["sold"] == 5 and rnd["end"] == "session_end" and rnd["title"] == TITLE


def test_no_flash_rows_when_the_switch_is_off(tmp_path, monkeypatch):
    monkeypatch.setenv("TLT_FLASH_RECAP", "0")
    p, audit, clock = make(tmp_path)
    p._flash_recap_note(state(prod(10)))
    audit.close(reason="user_stop")
    assert not [r for r in rows(audit) if r["type"].startswith("flash_")]


def test_nothing_is_written_when_not_listening_or_not_this_sessions_audit_or_ending(tmp_path):
    p, audit, clock = make(tmp_path)
    p._session_state = None
    p._flash_recap_note(state(prod(10)))
    p._session_state = {"audit": audit, "ending": ("user_stop", {})}
    p._flash_recap_note(state(prod(10)))
    p._session_state = {"audit": audit}
    p.audit = None                                    # 这一场的审计已经不是当前审计（换场了）
    p._flash_recap_note(state(prod(10)))
    p._session_state = {"audit": None}
    p.audit = audit
    p._flash_recap_note(state(prod(10)))
    audit.close(reason="user_stop")
    assert not [r for r in rows(audit) if r["type"].startswith("flash_")]


def test_an_old_sessions_close_only_flushes_its_own_rounds(tmp_path):
    p, old, clock = make(tmp_path / "a")
    p._flash_recap_note(state(prod(10)))
    old_sess = p._session_state
    new = AuditLog(room_url="", log_dir=tmp_path / "b")
    p.audit = new
    p._session_state = {"audit": new}
    clock.tick()
    p._flash_recap_note(state(prod(7, pid="p2")))
    old.close(reason="user_stop")                     # 晚死的旧任务关自己的审计
    assert [r["product_id"] for r in rows(old) if r["type"] == "flash_round"] == ["p1"]
    assert "flash_recap" in old_sess
    assert not [r for r in rows(new) if r["type"] == "flash_round"]
    new.close(reason="user_stop")
    assert [r["product_id"] for r in rows(new) if r["type"] == "flash_round"] == ["p2"]


def test_a_failure_inside_the_recap_is_said_once_without_the_title_and_never_raised(tmp_path, monkeypatch, capsys):
    from app import flash_recap

    def boom(self, *a, **k):
        raise ValueError(TITLE)
    monkeypatch.setattr(flash_recap.FlashRecap, "note", boom)
    p, audit, clock = make(tmp_path)
    for _ in range(3):
        p._flash_recap_note(state(prod(10)))
    out = capsys.readouterr().out
    assert out.count("闪购回顾记账出错") == 1
    assert TITLE not in out
    audit.close(reason="user_stop")
    assert rows(audit)[-1]["type"] == "session_end"


def test_the_terminal_stays_silent_in_normal_operation(tmp_path, capsys):
    p, audit, clock = make(tmp_path)
    for left in (10, 9):
        p._flash_recap_note(state(prod(left)))
        clock.tick()
    audit.close(reason="user_stop")
    assert capsys.readouterr().out == ""
