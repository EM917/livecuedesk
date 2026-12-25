"""DeepL 额度用完、改发 Google：除了页脚那条一闪而过的 notice，还要挂一条持续提示。

专家审查 U2（2026-10-21，10-22 补核部分成立，范围收窄到这一类）：notice 写进页脚 11px 的淡灰小字，
6 秒后消失、后一条顶掉前一条，直播中设置组又是隐藏的。别的几种走页脚的提示数据还在本机，
这一种是字幕开始发给另一家服务——不能只闪 6 秒。

后端这一步：挂一条 engine:google-fallback（warn，文字沿用那句 notice）。不带 session: 前缀，
跨场保留；中控成功换了引擎、或者翻译器已经不是 Google 时撤。改用本地引擎那一支照旧只发 notice。
页脚 notice 的排队和停留时间在前端那一批（b4-banners）做。
"""
import asyncio
import time
from types import SimpleNamespace

import pytest

from app import i18n
from app import pipeline as pipeline_mod
from app.pipeline import Pipeline
from app.server import CaptionServer
from app.translator import ENGINE_LABELS, BaseTranslator, engine_label, terminal_label
from app.viewer import filter_payload

KEY = Pipeline.GOOGLE_FALLBACK_INCIDENT


class RecordingServer(CaptionServer):
    def __init__(self):
        super().__init__(port=0)
        self.messages = []

    async def broadcast(self, msg):
        self.messages.append(msg)
        await super().broadcast(msg)

    def incidents(self, key):
        return [m for m in self.messages if m.get("type") == "incident" and m.get("id") == key]


class Engine:
    def __init__(self, name):
        self.name = name
        self.last_error = None
        self.cooldown_until = 0.0
        self.quota_exhausted = name == "deepl"
        self.closed = False

    async def translate(self, *a, **k):
        return None

    async def close(self):
        self.closed = True


@pytest.fixture
def pl(monkeypatch, tmp_path):
    from app import settings
    monkeypatch.setattr(settings, "SETTINGS_FILE", tmp_path / "settings.json")
    terms = tmp_path / "banned_terms.txt"
    terms.write_text("", encoding="utf-8")
    monkeypatch.setattr(pipeline_mod, "TERMS_FILE", terms)
    args = SimpleNamespace(
        cookies=None, target="zh-CN", translator="none", source="es", source_requested="es",
        beam=5, context=False, asr_temperature=None, glossary=None, backend="auto", model=None,
        device="auto", compute_type="auto", denoise="off", banned_terms=None, comments=False,
        cookies_browser="none", translator_note=None)
    p = Pipeline(args, RecordingServer())
    p.args.translator = "deepl"                 # 中控选的是 DeepL（构造时不建真的 DeepL 引擎）

    async def noop(*a, **k):
        return None

    p.run_selfcheck = noop
    p.ensure_local_translator = noop
    return p


def shown(p):
    return (p.server.config.get("incidents") or {}).get(KEY)


def fall_back_to(monkeypatch, p, name):
    monkeypatch.setattr(pipeline_mod, "create_translator", lambda engine: Engine(name))
    p.translator = old = Engine("deepl")
    return asyncio.run(p._quota_fallback(old))


def test_falling_back_to_google_hangs_a_lasting_notice(monkeypatch, pl):
    new = fall_back_to(monkeypatch, pl, "google")
    assert new.name == "google" and pl.translator is new
    item = shown(pl)
    assert item is not None and item["level"] == "warn"
    # 主行就说清字幕开始发给 Google（不能只在详情里）
    assert item["text"].split("\n")[0] == "DeepL 额度已用完，字幕将发送至 Google"
    assert i18n.render(item["text"], i18n.EN).split("\n")[0] == "DeepL quota used up. Captions are sent to Google."
    notices = [m for m in pl.server.messages if m.get("type") == "notice"]
    assert len(notices) == 1 and notices[0]["text"] == item["text"]   # 文字就是那句 notice
    assert not KEY.startswith("session:")


def test_falling_back_to_a_local_engine_only_sends_the_notice(monkeypatch, pl):
    fall_back_to(monkeypatch, pl, "hymt2")
    assert shown(pl) is None
    assert pl.server.incidents(KEY) == []
    assert [m["type"] for m in pl.server.messages].count("notice") == 1


def test_the_terminal_keeps_the_original_quota_sentences(monkeypatch, pl, capsys):
    """终端和运行日志：界面改短以前的原句，一行打完。Google 那一支 print 一次、持续提示再打一次，和以前一样。"""
    capsys.readouterr()
    fall_back_to(monkeypatch, pl, "google")
    said = ("DeepL 免费额度已用完，且本机没有可用的本地模型，已自动改用 Google 免费接口继续翻译——注意：字幕文本会发送给 Google。"
            "在 DeepL 升级/续费后重选 DeepL 即可回来。")
    assert capsys.readouterr().out == "[警告] {0}\n[提示] {0}\n".format(said)
    fall_back_to(monkeypatch, pl, "hymt2")
    assert capsys.readouterr().out.startswith(
        "[警告] DeepL 免费额度已用完，本场已自动改用本地引擎（hymt2）继续翻译。在 DeepL 升级/续费后重选 DeepL 即可回来。\n")


@pytest.mark.parametrize("status, back", [(401, "重新填写密钥"), (404, "换好模型")])
def test_the_terminal_keeps_the_original_sentence_when_a_key_is_refused(monkeypatch, pl, capsys, status, back):
    """远程引擎被拒、改用本机模型：页脚是新的分行短句，终端是原来那一行。"""
    monkeypatch.setattr(pipeline_mod, "create_translator", lambda engine: Engine("hymt2"))
    pl.translator = old = Engine("claude")
    capsys.readouterr()
    what = "Claude 返回 HTTP {}".format(status)
    asyncio.run(pl._rejection_fallback(old, what, status))
    assert capsys.readouterr().out == (
        "[警告] {}，本场已改用本地 Hy-MT2 1.8B继续翻译。点「停止」后在「字幕 > 翻译引擎」里{}、重选 Claude 即可回来。\n"
    ).format(what, back)
    (notice,) = [m["text"] for m in pl.server.messages if m.get("type") == "notice"]
    assert notice.split("\n")[0] == "Claude 不可用，已改用本地 Hy-MT2 1.8B"


def _compatible_api(status, cooldown=0.0):
    engine = Engine("openai")
    engine.model, engine.last_error = "gpt-x", (status, "")
    engine.cooldown_until = time.monotonic() + cooldown if cooldown else 0.0
    return engine


def _failure_lines(monkeypatch, p, capsys, engine, local=None):
    monkeypatch.setattr(pipeline_mod, "create_translator", lambda name: local)
    p.translator = engine
    capsys.readouterr()
    asyncio.run(p._note_engine_failure(engine))
    return capsys.readouterr().out


def test_the_terminal_keeps_the_old_name_of_the_compatible_api(monkeypatch, pl, capsys):
    """界面上叫「OpenAI 兼容接口」，终端和运行日志里照旧叫 OpenAI。"""
    assert _failure_lines(monkeypatch, pl, capsys, _compatible_api(429, cooldown=30)) == (
        "[警告] OpenAI 返回 HTTP 429，程序暂停请求 30 秒后自动重试；这期间字幕先显示原文，违禁词报警不受影响\n")
    assert _failure_lines(monkeypatch, pl, capsys, _compatible_api(401)) == (
        "[警告] OpenAI 返回 HTTP 401\n"
        "[提示] OpenAI 返回 HTTP 401，字幕先显示原文（违禁词报警不受影响），程序每 {} 秒再试一次；点「停止」后可以在"
        "「字幕 > 翻译引擎」里重新填写密钥，或换一个引擎\n").format(BaseTranslator.REJECT_COOLDOWN_SEC)
    assert shown(pl) is None
    (banner,) = [m["text"] for m in pl.server.incidents(Pipeline.ENGINE_INCIDENT)]
    assert banner.split("\n")[0].startswith("翻译引擎：OpenAI 兼容接口密钥未被接受")
    assert _failure_lines(monkeypatch, pl, capsys, _compatible_api(404), local=Engine("hymt2")) == (
        "[警告] OpenAI 返回 HTTP 404（模型 gpt-x）\n"
        "[警告] OpenAI 返回 HTTP 404（模型 gpt-x），本场已改用本地 Hy-MT2 1.8B继续翻译。点「停止」后在「字幕 > 翻译引擎」里"
        "换好模型、重选 OpenAI 即可回来。\n")
    notice = [m["text"] for m in pl.server.messages if m.get("type") == "notice"][-1]
    assert notice.split("\n")[0] == "OpenAI 兼容接口不可用，已改用本地 Hy-MT2 1.8B"


def test_the_terminal_name_is_the_same_for_a_single_caption(pl, capsys):
    engine = _compatible_api(200)
    capsys.readouterr()
    pl._note_reply(engine, 7, ("像在回话", "x"))
    pl._note_reply_retry(engine, 7, {"rejected": [("像在回话", "x")], "steps": []})
    pl._note_failure_kind(engine, {"kind": "http", "status": 503})
    asyncio.run(pl._note_refusal(engine, 7, None))
    assert capsys.readouterr().out == (
        "[警告] OpenAI 回来的不是第 7 条字幕的译文（像在回话），这一条显示原文\n"
        "[警告] OpenAI 回来的不是第 7 条字幕的译文（像在回话），没有重试，这一条显示原文\n"
        "[警告] OpenAI 返回 HTTP 503（模型 gpt-x），这一句显示原文；同一种情况这一场不再打印\n"
        "[警告] OpenAI 没有翻译第 7 条字幕（stop_reason=refusal，类别 未给出），这一条显示原文\n")


def test_only_the_compatible_api_has_another_name_in_the_terminal():
    assert {n for n in [*ENGINE_LABELS, None] if terminal_label(n) != engine_label(n)} == {"openai"}
    assert terminal_label("openai") == "OpenAI"


def test_it_survives_into_the_next_session(monkeypatch, pl):
    """下一场开始时只清 session: 开头的提示；下一场还在用 Google，这一条留着。"""
    fall_back_to(monkeypatch, pl, "google")
    asyncio.run(pl._clear_session_incidents())
    assert shown(pl) is not None


def test_switching_engines_in_settings_clears_it(monkeypatch, pl):
    fall_back_to(monkeypatch, pl, "google")
    monkeypatch.setattr(pipeline_mod, "create_translator", lambda engine: Engine(engine))
    asyncio.run(pl.set_engine("deepl"))
    assert pl.translator.name == "deepl"
    assert shown(pl) is None
    assert pl.server.incidents(KEY)[-1]["level"] == "clear"


def test_choosing_google_by_hand_also_clears_it(monkeypatch, pl):
    """中控自己在「字幕 → 翻译引擎」里选了 Google：那是他知情的选择，不再挂着「已自动改用」。"""
    fall_back_to(monkeypatch, pl, "google")
    monkeypatch.setattr(pipeline_mod, "create_translator", lambda engine: Engine(engine))
    asyncio.run(pl.set_engine("google"))
    assert shown(pl) is None


def test_it_clears_once_the_translator_is_no_longer_google(monkeypatch, pl):
    """别的路径换掉了翻译器（比如后来装好了本地模型）：引擎一公布就撤。"""
    fall_back_to(monkeypatch, pl, "google")
    pl.translator = Engine("hymt2")
    asyncio.run(pl._publish_engine())
    assert shown(pl) is None


def test_it_stays_while_google_is_still_translating(monkeypatch, pl):
    """选了一个还没下载的本地模型：本场继续用 Google（见 _keep_engine_until_model），提示留着。"""
    fall_back_to(monkeypatch, pl, "google")
    monkeypatch.setattr(Pipeline, "_stream_active", lambda self: True)
    asyncio.run(pl._keep_engine_until_model("hymt2-7b", "hy-mt2-7b"))
    assert pl.translator.name == "google"
    assert shown(pl) is not None


def test_the_phone_gets_it_too(monkeypatch, pl):
    fall_back_to(monkeypatch, pl, "google")
    (msg,) = [m for m in pl.server.incidents(KEY) if m["level"] != "clear"]
    out = filter_payload(msg)
    assert out is not None and out["id"] == KEY and out["level"] == "warn"
    assert "Google" in out["text"]


def test_no_cause_labels_in_the_notice(monkeypatch, pl):
    """第八条：只写观察到的事和能做的事（中英两边）。"""
    fall_back_to(monkeypatch, pl, "google")
    text = shown(pl)["text"]
    for label in ("年龄", "限流", "封禁", "可能", "似乎"):
        assert label not in text
    english = i18n.render(text, i18n.EN)
    for label in ("might", "maybe", "probably", "rate limit", "banned"):
        assert label not in english.lower()


def test_auto_to_google_main_line_says_where_captions_go_and_the_rest_is_detail():
    """「自动」中途改走 Google：第一行（主行，不点开、页脚和手机上看得到的那一行）说清字幕发给 Google；怎么换回来、
    怎么一直留在本机在后面几行。notice、incident、字幕卡片用的是同一段。"""
    from app.pipeline_engine import AUTO_GOOGLE_NOTE, AUTO_GOOGLE_NOTICE
    assert AUTO_GOOGLE_NOTICE is AUTO_GOOGLE_NOTE
    assert i18n.render(AUTO_GOOGLE_NOTE, i18n.ZH).split("\n") == [
        "已改用 Google，字幕将发送至 Google", "本地翻译模型当前不可用。", "恢复本地翻译：", "1. 点「停止」。",
        "2. 在「字幕 > 翻译引擎」中选「自动」，点「保存」。",
        "始终在本机翻译：选「本地 Hy-MT2 1.8B」或「本地 Hy-MT2 7B」。"]
    assert i18n.render(AUTO_GOOGLE_NOTE, i18n.EN).split("\n") == [
        "Switched to Google. Captions are now sent to Google.", "The local translation model isn’t available.",
        "To go back to local translation:", "1. Click Stop.",
        "2. In Captions > Translation Engine, choose Automatic and click Save.",
        "To always translate on this computer, choose Local Hy-MT2 1.8B or Local Hy-MT2 7B."]


def test_auto_to_google_text_is_a_pair_and_names_no_cause():
    """同一段：中英都在，不带原因标签。"""
    from app.pipeline_engine import AUTO_GOOGLE_NOTE as note
    zh, en = i18n.render(note, i18n.ZH), i18n.render(note, i18n.EN)
    assert zh != en
    for label in ("年龄", "限流", "封禁", "可能", "似乎"):
        assert label not in zh
    for label in ("might", "maybe", "probably", "rate limit", "banned"):
        assert label not in en.lower()
