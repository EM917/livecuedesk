"""字幕引擎是 Claude 时，界面上几处说法要跟着实际行为走（2026-10-13）：
  * 手机「重译」的说明（12-24 起在电脑面板「手机同看」的详情里，手机页不再写）不说「中控电脑上的大模型」——
    Claude 引擎下重译是 Sonnet 5.5，不在中控电脑上；
  * 选 Claude 引擎时的说明要把「弹幕和重译也发给 Anthropic」说清楚；
  * 重译按钮的悬停提示不写「最准」：Sonnet 5.5 这一档没有测过准确率（CLAUDE.md 第四条），
    docs/engine-benchmarks.zh-CN.md 也只允许说「更好读」。

G2 只查「每句中文有没有挂着英文」，不查文案对不对，改回旧文案不会红；node 的英文页测试只
钉英文那一臂。这里把中英两臂都从源码里取出来钉死。
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def source(name):
    return (ROOT / "web" / name).read_text(encoding="utf-8")


def pair_after(js, anchor):
    """anchor 之后第一个 L("中文", "English") 的两臂。"""
    m = re.search(re.escape(anchor) + r'\s*L\(\s*"([^"]*)"\s*,\s*"([^"]*)"\s*\)', js)
    assert m, "app.js 里找不到 " + anchor
    return m.group(1), m.group(2)


def test_the_phone_retranslate_note_sits_in_the_phone_viewing_details_word_for_word():
    html = source("index.html")
    start = html.index('<div id="share-help" class="dtl-body hidden">')
    lines = re.findall(r'<p data-en="([^"]*)">([^<]*)</p>', html[start:html.index("手机无法打开时：", start)])
    note = [(zh, en) for en, zh in lines if "retranslate a caption with" in en or "Anthropic" in en]
    assert note == [
        ("手机端可重译单条字幕，使用更强的模型，需数秒。",
         "Phones can retranslate a caption with a stronger model. It takes a few seconds."),
        ("翻译引擎为 Claude 时，原文将发送至 Anthropic，按用量计费。",
         "With the Claude engine, the caption is sent to Anthropic and billed by usage.")]
    for old in ("中控电脑上的大模型", "operator’s computer", "larger model"):
        assert old not in " ".join(zh + en for zh, en in note)
    assert "retranslate-hint" not in source("viewer.html") + source("viewer.css")   # 手机页那一行整行去掉了


def test_the_phone_ring_hint_reads_word_for_word_in_both_languages():
    m = re.search(r'<p class="ring-note"\s+data-en="([^"]*)">([^<]*)</p>', source("viewer.html"))
    assert m, "viewer.html 里找不到提示音小字"
    assert (m.group(2), m.group(1)) == (
        "锁屏或切换 App 后可能无提示音",
        "Sound may stop when the phone locks or you switch apps.")


def test_the_claude_engine_note_says_comments_and_retranslation_go_to_anthropic():
    zh, en = pair_after(source("app.js"), "claude: { main:")
    assert zh == "字幕和弹幕将发送至 Anthropic，按用量计费"
    assert en == "Captions and comments are sent to Anthropic, billed by usage"
    # 重译也发、也计费：详情第一行
    claude = source("app.js").split("claude: { main:")[1]
    assert pair_after(claude, "detail: [") == (
        "重译请求同样发送至 Anthropic 并计费。", "Retranslation requests are also sent to Anthropic and billed.")


def test_the_retranslate_tooltip_does_not_claim_the_most_accurate_model():
    zh, en = pair_after(source("app.js"), "redo.title =")
    assert (zh, en) == ("用更强的模型重新翻译这一条", "Retranslate with the stronger model")
    for claim in ("最强模型", "最准", "most accurate"):
        assert claim not in zh + en
    # 术语表（tests/i18n_terms.tsv）是改词的源头：改词先改它，这里再核对。
    # 「重译」那一行的英文定论是这句 tooltip 的开头，它的 avoid 写法（Redo、Translate Again）不许出现
    rows = [line.split("\t") for line in (ROOT / "tests" / "i18n_terms.tsv").read_text(encoding="utf-8").splitlines()
            if line.startswith("重译\t")]
    assert len(rows) == 1, rows
    _zh, term, avoid, _why = rows[0]
    assert term == "Retranslate" and avoid, rows[0]
    assert en.startswith(term)
    assert not [a for a in avoid.split(" | ") if a.lower() in en.lower()]
