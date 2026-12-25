"""自检报的必须是管线真正在用的引擎。

真实故障：默认档从 7B 改回 1.8B 时，只改了 create_translator，而 check_translator
里自己复制的那份 auto 选择逻辑没跟上。结果程序实际跑着 1.8B，面板却写「本地
Hy-MT2 7B」。自检报错东西比不自检更糟——它会让人相信一个错误的事实。
"""
from types import SimpleNamespace

import pytest

from app import i18n, selfcheck
from app.pipeline_engine import AUTO_GOOGLE_NOTE
from app.translator import restore_engine
from tests.helpers import run


class FakeInner:
    def __init__(self, model):
        self.model = model


class FakeTranslator:
    def __init__(self, name, model=""):
        self.name = name
        self.inner = FakeInner(model)


def check(engine_name, model="", configured="auto", reachable=True, monkeypatch=None):
    if monkeypatch is not None:
        # 自检现在一次问 /api/tags 拿模型列表：连不上是 None，连上了要列出在用的模型
        monkeypatch.setattr(selfcheck, "_ollama_tags",
                            lambda: [model] if reachable else None)
    return run(selfcheck.check_translator(
        SimpleNamespace(translator=configured),
        FakeTranslator(engine_name, model)))


def test_reports_the_tier_the_pipeline_actually_built(monkeypatch):
    """auto 选了 1.8B 就必须说 1.8B，不能自己再推导一遍。"""
    c = check("hymt2", "hf.co/tencent/Hy-MT2-1.8B-GGUF:Q4_K_M", monkeypatch=monkeypatch)
    assert "1.8B" in c["detail"] and "7B" not in c["detail"]
    assert c["level"] == "ok"


def test_reports_7b_when_7b_is_what_is_running(monkeypatch):
    c = check("hymt2-7b", "hf.co/tencent/Hy-MT2-7B-GGUF:Q4_K_M", monkeypatch=monkeypatch)
    assert "7B" in c["detail"]
    assert c["level"] == "ok"


def test_local_engine_with_ollama_down_is_a_failure(monkeypatch):
    """配了本地引擎但 Ollama 没开——这正是「配置看着对，其实不工作」。"""
    c = check("hymt2", "…1.8B…", reachable=False, monkeypatch=monkeypatch)
    assert c["level"] == "fail"
    assert c["more"]


def test_google_is_a_warning_with_a_way_out(monkeypatch):
    """退回网络翻译要给出路，但那条出路里不该再有 ollama pull。

    模型现在由程序自己通过 Ollama 的 HTTP 接口拉取——用户装完 Ollama 就完事了。
    提示里再出现一行要敲的命令，等于把不会用终端的人重新挡在门外。
    """
    c = check("google", monkeypatch=monkeypatch)
    assert c["level"] == "warn"
    assert "ollama.com" in c["more"]
    assert "ollama pull" not in c["more"]
    assert "违禁词报警照常" in c["detail"]      # 别让人以为报警也废了
    assert "违禁词报警不受影响" in c["more"]


def google_row(configured, note=None):
    return run(selfcheck.check_translator(
        SimpleNamespace(translator=configured, translator_note=note), FakeTranslator("google")))


NO_KEY_NOTE = restore_engine(None, "deepl", key_lookup=lambda env: "")[1]


@pytest.mark.parametrize("configured, note", [
    ("deepl", "DeepL 额度已用完，字幕将发送至 Google"),     # 额度用完：设置仍是 deepl
    ("auto", AUTO_GOOGLE_NOTE),                             # 「自动」中途改走
    ("auto", NO_KEY_NOTE),                                  # 启动时上次选的引擎没有密钥
])
def test_google_picked_by_the_app_says_where_captions_go(configured, note):
    """程序换到 Google：字幕去向变了，不点开也看得见。等级、审计记的那句、详情和自己选的一样。"""
    assert note
    row, own = google_row(configured, note), google_row("google")
    en = i18n.render(row, i18n.EN)
    assert (row["state"], en["state"]) == ("已改用 Google", "Switched to Google")
    assert (row["note"], en["note"]) == ("字幕正发送至 Google", "Captions are now sent to Google")
    assert {k: v for k, v in row.items() if k not in ("state", "note")} \
        == {k: v for k, v in own.items() if k != "state"}


@pytest.mark.parametrize("configured, note", [
    ("google", None),
    ("auto", None),                                         # 一开始就没有本地模型，不是中途换的
    ("hymt2-7b", "本地 Hy-MT2 7B 还没下好"),                # 等模型时接着用原来的 Google
])
def test_google_that_was_not_switched_to_shows_only_its_name(configured, note):
    row = google_row(configured, note)
    assert (row["state"], i18n.render(row, i18n.EN)["state"]) == ("Google 免费接口", "Google (free)")
    assert "note" not in row


def test_no_translator_object_does_not_guess():
    """引擎还没建起来时，只说「还没初始化」，不能假装知道是哪一个。"""
    c = run(selfcheck.check_translator(SimpleNamespace(translator="auto"), None))
    assert c["level"] == "warn"
    assert "尚未初始化" in c["detail"]


def test_translation_off_on_purpose_is_ok():
    c = run(selfcheck.check_translator(SimpleNamespace(translator="none"), None))
    assert c["level"] == "ok"
