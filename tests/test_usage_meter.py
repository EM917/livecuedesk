"""翻译用量的账本（app/usage_meter.py）：各类分别累加、坏数据只算次数、只留最近两本；
分类（Haiku、Sonnet、其它模型、模型复核）经 translator._note_usage。账本和「坏过一次」开关由 conftest 每个用例清空。
audit 在这里一律用 object() 当替身（账本只按 is 认）。"""
import pytest

from app import translator, usage_meter
from app.translator import ClaudeTranslator


def test_each_kind_adds_up_on_its_own():
    a = object()
    usage_meter.open_book(a)
    usage_meter.note("claude_haiku", {"input_tokens": 100, "output_tokens": 20})
    usage_meter.note("claude_haiku", {"input_tokens": 50, "output_tokens": 5,
                                      "cache_read_input_tokens": 7, "cache_creation_input_tokens": 3})
    usage_meter.note("claude_sonnet", {"input_tokens": 900, "output_tokens": 80})
    usage_meter.note("claude_other", {"input_tokens": 1, "output_tokens": 1})
    usage_meter.note("claude_review", {"input_tokens": 1500, "output_tokens": 120,
                                       "cache_read_input_tokens": 1100, "cache_creation_input_tokens": 0})
    assert usage_meter.summary(a) == {
        "claude_haiku": {"calls": 2, "in": 160, "out": 25},
        "claude_sonnet": {"calls": 1, "in": 900, "out": 80},
        "claude_other": {"calls": 1, "in": 1, "out": 1},
        "claude_review": {"calls": 1, "in": 2600, "out": 120}}


def test_bad_usage_counts_the_call_but_adds_no_tokens():
    a = object()
    usage_meter.open_book(a)
    bad = [None, "usage", [],
           {"input_tokens": True, "output_tokens": 1},
           {"input_tokens": -5, "output_tokens": 1},
           {"input_tokens": "100", "output_tokens": 1},
           {"input_tokens": 1.5, "output_tokens": 1},
           {"input_tokens": 10, "output_tokens": None},
           {"input_tokens": None, "output_tokens": 10},
           {"input_tokens": 10},
           {"output_tokens": 10}]
    for usage in bad:
        usage_meter.note("claude_haiku", usage)
    assert usage_meter.summary(a) == {"claude_haiku": {"calls": 11}}


def test_bad_cache_fields_count_as_zero():
    a = object()
    usage_meter.open_book(a)
    usage_meter.note("claude_sonnet", {"input_tokens": 10, "output_tokens": 2,
                                       "cache_read_input_tokens": "9", "cache_creation_input_tokens": -1})
    usage_meter.note("claude_sonnet", {"input_tokens": 10, "output_tokens": 2,
                                       "cache_read_input_tokens": True, "cache_creation_input_tokens": 2.5})
    assert usage_meter.summary(a) == {"claude_sonnet": {"calls": 2, "in": 20, "out": 4}}


def test_nothing_is_counted_before_any_book_is_open():
    usage_meter.note("claude_haiku", {"input_tokens": 1, "output_tokens": 1})
    assert usage_meter.summary(object()) is None
    usage_meter.open_book(None)
    assert usage_meter._books == []
    assert usage_meter.summary(None) is None


def test_opening_the_same_session_again_keeps_its_numbers():
    a = object()
    usage_meter.open_book(a)
    usage_meter.note("claude_haiku", {"input_tokens": 1, "output_tokens": 1})
    usage_meter.open_book(a)
    assert usage_meter.summary(a)["claude_haiku"]["calls"] == 1
    assert len(usage_meter._books) == 1


def test_only_the_latest_two_books_are_kept():
    a, b, c = object(), object(), object()
    usage_meter.open_book(a)
    for _ in range(3):
        usage_meter.note("claude_haiku", {"input_tokens": 1, "output_tokens": 1})
    usage_meter.open_book(b)
    usage_meter.note("claude_haiku", {"input_tokens": 1, "output_tokens": 1})
    assert usage_meter.summary(a)["claude_haiku"]["calls"] == 3
    assert usage_meter.summary(b)["claude_haiku"]["calls"] == 1
    usage_meter.open_book(c)
    assert usage_meter.summary(a) is None
    assert usage_meter.summary(b)["claude_haiku"]["calls"] == 1


def test_a_session_with_nothing_counted_has_no_summary():
    a = object()
    usage_meter.open_book(a)
    assert usage_meter.summary(a) is None
    usage_meter.note("google", {"input_tokens": 1, "output_tokens": 1})
    usage_meter.note("deepl", {"input_tokens": 1, "output_tokens": 1})
    assert usage_meter.summary(a) is None


def test_a_copy_that_trips_over_a_changing_dict_gives_none():
    class Shifty(dict):
        def items(self):
            raise RuntimeError("dictionary changed size during iteration")

    a = object()
    usage_meter.open_book(a)
    usage_meter.note("claude_haiku", {"input_tokens": 1, "output_tokens": 1})
    usage_meter._books[-1][1] = Shifty()
    assert usage_meter.summary(a) is None


def test_kinds_come_from_engine_and_model_and_the_model_name_is_not_kept():
    a = object()
    usage_meter.open_book(a)
    u = {"input_tokens": 10, "output_tokens": 1}
    translator._note_usage("claude", ClaudeTranslator.STRONG_MODEL, {"usage": u})
    translator._note_usage("claude", ClaudeTranslator.DEFAULT_MODEL, {"usage": u})
    translator._note_usage("claude", ClaudeTranslator.COMMENT_MODEL, {"usage": u})
    translator._note_usage("claude", "claude-x-test", {"usage": u})
    translator._note_usage("claude_review", "claude-x-test", {"usage": u})
    translator._note_usage("claude_review", ClaudeTranslator.DEFAULT_MODEL, {"usage": u})
    translator._note_usage("google", None, {"usage": u})
    got = usage_meter.summary(a)
    assert got == {"claude_sonnet": {"calls": 1, "in": 10, "out": 1},
                   "claude_haiku": {"calls": 2, "in": 20, "out": 2},
                   "claude_other": {"calls": 1, "in": 10, "out": 1},
                   "claude_review": {"calls": 2, "in": 20, "out": 2}}
    assert "claude-x-test" not in repr(got)
    assert translator._USAGE_BROKEN is False


def test_a_book_that_is_not_the_latest_is_still_found_and_not_reopened():
    a, b, c = object(), object(), object()
    usage_meter.open_book(a)
    usage_meter.note("claude_haiku", {"input_tokens": 1, "output_tokens": 1})
    usage_meter.note("claude_haiku", {"input_tokens": 1, "output_tokens": 1})
    usage_meter.open_book(b)
    usage_meter.note("claude_haiku", {"input_tokens": 1, "output_tokens": 1})
    usage_meter.open_book(a)
    assert usage_meter.summary(a)["claude_haiku"]["calls"] == 2
    assert usage_meter.summary(b)["claude_haiku"]["calls"] == 1
    usage_meter.open_book(c)
    assert usage_meter.summary(a) is None
    assert usage_meter.summary(b)["claude_haiku"]["calls"] == 1


@pytest.mark.parametrize("data", [None, [], "text"], ids=["none", "list", "str"])
def test_a_reply_that_is_not_a_dict_still_counts_the_call(data):
    a = object()
    usage_meter.open_book(a)
    translator._note_usage("claude", ClaudeTranslator.DEFAULT_MODEL, data)
    assert usage_meter.summary(a) == {"claude_haiku": {"calls": 1}}
    assert translator._USAGE_BROKEN is False
