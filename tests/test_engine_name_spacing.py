"""引擎名、收件人填进中文句子：汉字挨着汉字不留空格，汉字和英文、数字之间留一个（app/i18n.py fit）。

引擎名有两头都是英文的（DeepL），有汉字开头的（本地 Hy-MT2 1.8B），有汉字结尾的（OpenAI 兼容接口）。终端里的
原句不归这里管，照旧。"""
import asyncio
from types import SimpleNamespace

import pytest

from app import comment_redo, i18n
from app.i18n import EN, L, fit
from app.pipeline import Pipeline
from app.translator import ENGINE_LABELS, engine_label


def both(text):
    return str(text), i18n.render(text, EN)


@pytest.mark.parametrize("engine, zh, english", [
    ("openai", "OpenAI 兼容接口不可用，已改用 OpenAI 兼容接口",
     "OpenAI-compatible API unavailable. Using OpenAI-compatible API."),
    ("google", "Google 免费接口不可用，已改用 Google 免费接口", "Google (free) unavailable. Using Google (free)."),
    ("hymt2", "本地 Hy-MT2 1.8B 不可用，已改用本地 Hy-MT2 1.8B",
     "Local Hy-MT2 1.8B unavailable. Using Local Hy-MT2 1.8B."),
    ("auto", "自动不可用，已改用自动", "Automatic unavailable. Using Automatic."),
    ("deepl", "DeepL 不可用，已改用 DeepL", "DeepL unavailable. Using DeepL."),
])
def test_only_the_space_between_two_chinese_characters_goes(engine, zh, english):
    name = engine_label(engine)
    assert both(fit(L("{} 不可用，已改用 {}", "{} unavailable. Using {}."), name, name)) == (zh, english)
    assert both(fit(L("{a} 不可用，已改用 {b}", "{a} unavailable. Using {b}."), a=name, b=name)) == (zh, english)


def test_fit_leaves_the_values_and_the_rest_of_the_template_alone():
    text = fit(L("{} 返回代码 {}：{}", "{} returned code {}: {}"), "接口", 404, "没有 模型 {x}")
    assert both(text) == ("接口返回代码 404：没有 模型 {x}", "接口 returned code 404: 没有 模型 {x}")
    assert both(fit(L("{:.0f} 秒", "{:.0f} sec"), 1.6)) == ("2 秒", "2 sec")


@pytest.mark.parametrize("status, main, code", [
    (401, ("翻译引擎：OpenAI 兼容接口密钥未被接受", "Translation Engine: OpenAI-compatible API key not accepted"),
     ("返回代码 401", "Code 401")),
    (404, ("翻译引擎：OpenAI 兼容接口模型不可用", "Translation Engine: OpenAI-compatible API model unavailable"),
     ("返回代码 404（模型 m）", "Code 404 (model m)")),
])
def test_the_refused_key_banner_for_the_compatible_api(status, main, code):
    got = Pipeline._engine_rejected_text(engine_label("openai"), "openai", status, "m")
    assert (both(got[0]), both(got[1])) == (main, code)


def test_a_failed_model_download_names_the_receiver_without_a_space(monkeypatch):
    from app import localmodel

    async def broken(model, on_progress=None):
        return False, "boom"

    monkeypatch.setattr(localmodel, "pull", broken)
    said = []

    async def note(text, tone=None):
        said.append(text)

    p = Pipeline.__new__(Pipeline)
    p.translator = SimpleNamespace(name="openai")
    p._provision_note = note
    assert asyncio.run(p._pull_model("m")) is False
    assert both(said[-1]) == (
        "翻译模型下载失败，字幕将发送至接口提供方\n技术细节：boom\n当前使用 OpenAI 兼容接口。\n下一场停止后自动重试。",
        "Translation model download failed. Captions are sent to the API provider.\nDetails: boom\n"
        "The OpenAI-compatible API is in use.\nThe app tries again after the next session stops.")


def test_a_refusal_from_the_local_model_reads_as_one_sentence():
    text = comment_redo.failure_text(None, None, ("refusal", None), False, engine=L("本地模型", "The local model"))
    assert both(text) == ("重译失败\n本地模型拒绝翻译本条。", "Couldn’t retranslate\nThe local model declined this one.")


def test_every_engine_name_is_covered_by_the_same_rule():
    """每个引擎名放进句首和句尾都不出现「汉字 空格 汉字」。"""
    cjk = i18n.CJK.pattern
    for name in ENGINE_LABELS:
        for template in ("{} 未配置密钥", "已改用 {}"):
            got = str(fit(L(template, "{}"), engine_label(name)))
            assert not i18n.re.search(cjk + " " + cjk, got), got
