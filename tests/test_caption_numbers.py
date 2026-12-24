"""主字幕的译文数字对不上时，发译文的消息带 numbers_off=True，页面在旁边写「数字可能不对，看原文」。

译文照常上屏、照常进审计，一个字不改；每次发译文都带真或假，重译出来的那一版对得上时提示才撤得掉。
哪些算对不上由 app/number_match.py 定（tests/test_zh_numbers.py、tests/test_language_directions.py）；
页面怎么画在 tests/numbers-chip.test.mjs。例句是编的。
"""
import pytest

from app import pipeline as pipeline_mod
from app import viewer
from app.server import CaptionServer
from tests.helpers import run
from tests.test_claude_strong import retranslate_pipeline
from tests.test_resilience_translation import Fast, Strong, bare_pipeline, job, rows

TWO = "Quedan 2 cajas nada más"


def fast_update(tmp_path, source, out, target="zh-CN"):
    async def scenario():
        p = bare_pipeline(tmp_path, Fast("hymt2", out=out))
        await p._translate_and_update(dict(job(1, source), target=target))
        return p
    p = run(scenario())
    return p, p.server.of("caption_update")[-1]


@pytest.mark.parametrize("source, out, target, off", [
    (TWO, "只剩3箱了", "zh-CN", True),
    (TWO, "只剩两箱了", "zh-CN", False),
    ("Tiene 70% de descuento", "现在打七折", "zh-CN", True),
    ("Tiene 70% de descuento", "现在打三折", "zh-CN", False),
    (TWO, "Only 3 boxes left", "en", True),
    (TWO, "Only two boxes left", "en", False),
    (TWO, "Only three boxes left", "en", True),
    ("Hola chicas", "姐妹们好", "zh-CN", False),
])
def test_the_translation_is_shown_as_is_and_marked(tmp_path, source, out, target, off):
    p, update = fast_update(tmp_path, source, out, target)
    assert update["translated"] == out and update["translate_state"] == "ok"
    assert update["numbers_off"] is off
    (record,) = rows(p.audit, "translation")
    assert record["translated"] == out and record["ok"] is True


def test_a_caption_without_a_translation_carries_no_mark(tmp_path):
    _p, update = fast_update(tmp_path, TWO, None)
    assert update["translate_state"] == "failed" and "numbers_off" not in update


def test_a_broken_check_never_holds_back_the_caption(tmp_path, monkeypatch):
    def boom(*_args):
        raise ValueError("x")
    monkeypatch.setattr(pipeline_mod, "numbers_mismatch", boom)
    _p, update = fast_update(tmp_path, TWO, "只剩3箱了")
    assert update["translated"] == "只剩3箱了" and update["numbers_off"] is False


def test_the_fallback_engine_is_checked_too(tmp_path):
    class Exhausted(Fast):
        quota_exhausted = True

    async def scenario():
        p = bare_pipeline(tmp_path, Exhausted("deepl", out=None), engine="deepl")

        async def fallback(_tr):
            return Fast("hymt2", out="只剩3箱了")
        p._quota_fallback = fallback
        await p._translate_and_update(job(1, TWO))
        return p
    update = run(scenario()).server.of("caption_update")[-1]
    assert update["translated"] == "只剩3箱了" and update["numbers_off"] is True


def test_a_retranslation_that_matches_takes_the_mark_back(tmp_path):
    """重译成功：消息里明写 False，页面和回放历史里那条的 True 都被盖掉。"""
    p = retranslate_pipeline(tmp_path, Fast("hymt2"), strong=Strong(result="只剩两箱了"), quality=1)
    p._recent = {7: job(7, TWO)}
    run(p.retranslate(7))
    update = [m for m in p.server.of("caption_update") if m.get("translated")][-1]
    assert update["strong_state"] == "ok" and update["numbers_off"] is False

    server = CaptionServer(port=0)
    run(server.broadcast({"type": "caption", "id": 7, "original": TWO, "translated": None}))
    run(server.broadcast({"type": "caption_update", "id": 7, "translated": "只剩3箱了", "numbers_off": True}))
    run(server.broadcast({"type": "caption_update", "id": 7, "strong_state": "pending"}))
    assert server.history[-1]["numbers_off"] is True
    run(server.broadcast(update))
    assert server.history[-1]["numbers_off"] is False


def test_a_glossary_that_changes_the_number_marks_the_retranslation(tmp_path):
    """强模型自己译错数字的那一版会被丢掉；词表是之后才替换的，替换把数字改了也要标出来。"""
    class Words:
        def apply(self, _source, out):
            return out.replace("两箱", "3箱")

    p = retranslate_pipeline(tmp_path, Fast("hymt2"), strong=Strong(result="只剩两箱了"), quality=1)
    p._recent = {7: job(7, TWO)}
    p._prepared = lambda text, target: (text, None, Words())
    run(p.retranslate(7))
    update = [m for m in p.server.of("caption_update") if m.get("translated")][-1]
    assert update["translated"] == "只剩3箱了" and update["numbers_off"] is True


def test_phones_do_not_get_the_mark():
    assert "numbers_off" not in viewer.ALLOW["caption"]
    assert "numbers_off" not in viewer.ALLOW["caption_update"]
