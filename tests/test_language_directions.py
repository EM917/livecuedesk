"""看的不是西语直播、译成的不是中文时，这些规则也要对（2026-12-23）。

以前这几样都只按「西语 → 中文」写，别的方向也照用：
  * 词表的译法是中文，译成英语时照样兜底替换（Take the moringa with water → Take the 辣木 with water）；
  * 热词句、俚语提示词写的是西语，看日语直播时也带；
  * 数字只看有没有数字符号（2 → two 判成编造，2 → 3 反而放过），长度按中文比西语短算（日译英全判成编造）。

西译中的行为一样都不许变：那一头由 tests/test_subtitle_replies.py、tests/test_claude_subtitle_slang.py 等
原有测试钉着，这里的每一组也各带一条西译中的对照。例句都是自己写的，不是真实直播的内容；没有用这些语言的
真实片段试过，这里只证明规则，不证明译得好。
"""
import asyncio
import json
from types import SimpleNamespace

import pytest

import app.audio
import app.pipeline
from app import asr_risk, glossary, i18n
from app.asr import _FilterMixin
from app.audit import AuditLog
from app.comments import CommentTranslator, implausible_reason, needs_translation
from app.number_match import numbers_mismatch
from app.room_language import WARMUP, WINDOW, RoomLanguage, spanish_in_setting
from app.translator import (MAX_PREDICT, MAX_PREDICT_DENSE, CachedTranslator, ClaudeTranslator,
                            looks_fabricated, looks_like_reply, predict_cap, text_weight, too_long)
from tests.helpers import run
from tests.test_asr_key import (PCM, UNO, asr_configs, ct2, make_pipeline,   # noqa: F401  （PCM 没用到；ct2 是夹具）
                                one_session, profiles)
from tests.test_asr_signals_pipeline import LOUD, stream_round
from tests.test_asr_signals_pipeline import make_pipeline as signals_pipeline
from tests.test_asr_signals_pipeline import result as asr_result
from tests.test_asr_signals_pipeline import rows as audit_rows
from tests.test_claude_comments import Sibling, items, reply
from tests.test_claude_translator import RecordingSession, Resp, attach, message, text_block
from tests.test_resilience_translation import Fast, Strong, bare_pipeline, job

CJK = i18n.CJK
WORDS = glossary.Glossary(glossary.parse("la moringa | moringa => 辣木\nel carrito => 小黄车\n"))


# ---------------------------------------------------------------------------
# 1. 词表只在译成中文时用
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("target, used", [
    ("zh-CN", True), ("zh-TW", True), ("zh", True), (None, True), ("", True),
    ("en", False), ("es", False), ("ja", False), ("ko", False)])
def test_the_glossary_is_for_chinese_only(target, used):
    assert (glossary.for_target(WORDS, target) is WORDS) is used
    assert glossary.for_target(None, target) is None


class Echo(Fast):
    """记下每次收到的词表提示，回一句留着原词的译文。"""

    def __init__(self, out, name="hymt2", model=None):
        super().__init__(name, model=model, out=out)
        self.hints, self.targets = [], []

    async def translate(self, text, target, source="auto", glossary=None):
        self.hints.append(glossary)
        self.targets.append(target)
        return self.out


def english(seq, text, lang="es"):
    return dict(job(seq, text), target="en", lang=lang)


def published(p):
    return [m for m in p.server.of("caption_update") if m.get("translated")][-1]["translated"]


def test_an_english_caption_never_gets_glossary_chinese(tmp_path):
    p = bare_pipeline(tmp_path, Echo("Take the moringa with water"))
    p.glossary = WORDS
    run(p._translate_and_update(english(1, "Tómate la moringa con agua")))
    assert published(p) == "Take the moringa with water"
    assert p.translator.hints == [None]


def test_a_chinese_caption_still_gets_the_hint_and_the_fix_up(tmp_path):
    p = bare_pipeline(tmp_path, Echo("用水送服moringa"))
    p.glossary = WORDS
    run(p._translate_and_update(job(1, "Tómate la moringa con agua")))
    assert published(p) == "用水送服辣木"
    assert [tuple(h) for h in p.translator.hints[0]] == [("la moringa", "辣木")]


def test_the_engine_that_takes_over_mid_caption_keeps_chinese_out_of_english(tmp_path):
    """额度用完、换另一个引擎补这一句：补的这一句也过同一道。"""
    class Exhausted(Echo):
        quota_exhausted = True

        async def translate(self, text, target, source="auto", glossary=None):
            self.hints.append(glossary)
            return None

    local = Echo("Take the moringa with water")
    p = bare_pipeline(tmp_path, Exhausted("", name="deepl"), engine="deepl")
    p.glossary = WORDS

    async def fallback(tr):
        return local
    p._quota_fallback = fallback
    run(p._translate_and_update(english(1, "Tómate la moringa con agua")))
    assert published(p) == "Take the moringa with water"
    assert p.translator.hints == [None] and local.hints == [None]


def retranslate(p, item, strong):
    p._recent, p._strong_inflight, p._strong = {item["id"]: item}, set(), strong
    run(p.retranslate(item["id"]))


def test_a_retranslation_uses_the_language_of_that_caption_not_the_current_setting(tmp_path):
    """中途把「字幕译成」从英语改成中文，再点重译一条旧的英文字幕：译回来的还是英文，词表也不许插中文。"""
    strong = Echo("Take the moringa with water", model="x")
    p = bare_pipeline(tmp_path, Fast("hymt2"))
    p.glossary, p.target = WORDS, "zh-CN"
    retranslate(p, english(7, "Tómate la moringa con agua"), strong)
    assert published(p) == "Take the moringa with water"
    assert strong.hints == [None] and strong.targets == ["en"]
    # 反过来：现在设的是英语，重译一条旧的中文字幕，词表照用
    strong = Echo("用水送服moringa", model="x")
    p = bare_pipeline(tmp_path, Fast("hymt2"))
    p.glossary, p.target = WORDS, "en"
    retranslate(p, job(8, "Tómate la moringa con agua"), strong)
    assert published(p) == "用水送服辣木"


@pytest.mark.parametrize("strong_out", ["Take the moringa with water", None])
def test_an_english_alert_context_never_gets_glossary_chinese(tmp_path, strong_out):
    """strong_out 是 None：强模型没给译文，改用常驻引擎再译一次，那一次也不许插中文。"""
    strong, fast = Echo(strong_out, model="x"), Echo("Take the moringa with water")

    async def go():
        p = bare_pipeline(tmp_path, fast)
        p.glossary, p.target, p._strong = WORDS, "en", strong
        await p._translate_alert([1], "Tómate la moringa con agua", "es")
        return p

    p = run(go())
    assert p.server.of("alert_update")[-1]["context_zh"] == "Take the moringa with water"
    assert set(strong.hints + fast.hints) == {None}


def comment_translator(engine, target, words=WORDS, room=None, factory=None):
    sent = []

    async def broadcast(msg):
        sent.append(msg)

    ct = CommentTranslator(broadcast=broadcast, translator=lambda: engine, target=lambda: target,
                           glossary=lambda: words, room=(lambda: room) if room else None,
                           claude_factory=factory)
    ct.BATCH_WINDOW_SEC = 0.01
    return ct, sent


def comment_updates(ct, sent, *texts):
    async def go():
        await ct.accept(items(*texts))
        for _ in range(200):
            if len([m for m in sent if m["type"] == "comment_update"]) >= len(texts):
                break
            await asyncio.sleep(0.01)
    run(go())
    return {m["id"]: m["translated"] for m in sent if m["type"] == "comment_update"}


@pytest.mark.parametrize("target, out, shown", [
    ("en", "Set the moringa aside for me", "Set the moringa aside for me"),
    ("zh-CN", "moringa给我留一份", "辣木给我留一份")])
def test_comments_use_the_glossary_only_when_translating_into_chinese(target, out, shown):
    engine = Echo(out)
    ct, sent = comment_translator(engine, target)
    assert comment_updates(ct, sent, "apártame la moringa") == {"c0": shown}
    assert (engine.hints[0] is None) is (target == "en")


# ---------------------------------------------------------------------------
# 2. 西语热词只给说西语的直播
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("source, fixed", [
    ("es", True), ("es,en", True), ("en,es", True), ("es-MX", True),
    ("en", False), ("ja", False), ("ko,ja", False), ("auto", None), ("", None), (None, None)])
def test_what_the_streamer_language_setting_says_about_spanish(source, fixed):
    assert spanish_in_setting(source) is fixed


@pytest.mark.parametrize("source", ["es", "es,en"])
def test_a_spanish_room_never_changes_whatever_is_heard(source):
    """西语和默认的 es,en：识别带不带热词、用哪版提示词，整场不看听到什么。"""
    room = RoomLanguage(source)
    for _ in range(WINDOW * 2):
        room.note("en")
    assert room.hotwords and room.spanish_prompts and not room.follows_audio


def test_a_room_in_another_language_takes_neither():
    room = RoomLanguage("ja")
    for _ in range(WINDOW):
        room.note("es")
    assert not room.hotwords and not room.spanish_prompts and not room.follows_audio


def test_automatic_detection_keeps_the_hotwords_until_it_is_sure_and_takes_them_back():
    room = RoomLanguage("auto")
    assert room.hotwords and not room.spanish_prompts
    for _ in range(WARMUP - 1):
        room.note("ja")
    assert room.hotwords                       # 还没听够：漏报比多带一句提示贵，先留着
    room.note("ja")
    assert not room.hotwords and not room.spanish_prompts
    room.note("es")
    assert room.hotwords and room.spanish_prompts          # 改说西语：马上带上
    for _ in range(WINDOW):
        room.note("ja")
    assert not room.hotwords


@pytest.mark.parametrize("gap", [10, 20, 40])
def test_automatic_detection_keeps_the_hotwords_for_a_streamer_who_rarely_says_a_line_in_spanish(gap):
    """每说几十段英语才夹一段西语：那一段也要带着热词听。漏报比多带一句提示贵。"""
    room = RoomLanguage("auto")
    room.note("es")
    for i in range(1, 400):
        assert room.hotwords
        room.note("es" if i % gap == 0 else "en")


def test_automatic_detection_does_not_count_filtered_hallucinations_as_another_language():
    """开场放音乐，识别出一串「Thank you for watching!」又全被过滤掉：这不是「主播在说英语」。"""
    room = RoomLanguage("auto")
    for _ in range(WINDOW):
        room.note("en", shown=False, heard=True)
        room.note("en", shown=False, heard=False)
    assert room.hotwords
    for _ in range(WARMUP):
        room.note("en")
    assert not room.hotwords
    room.note("es", shown=False, heard=False)          # 一个字都没有的段，标签不算数
    assert not room.hotwords
    room.note("es", shown=False, heard=True)           # 西语有字就算，哪怕没上屏
    assert room.hotwords


def test_a_bilingual_streamer_keeps_the_hotwords_through_a_long_stretch_of_english():
    room = RoomLanguage("auto")
    for _ in range(20):
        room.note("es")
    for _ in range(30):
        room.note("en")
        assert room.hotwords


@pytest.mark.usefixtures("v1_reconnect")      # 同 tests/test_asr_key.py：重新解析一次就收尾
@pytest.mark.parametrize("source, carried", [("es", True), ("es,en", True), ("auto", True),
                                             ("ja", False), ("en", False)])
def test_the_session_hands_the_recognizer_hotwords_only_when_spanish_is_possible(
        monkeypatch, tmp_path, ct2, source, carried):         # noqa: F811
    """走一整场，看真正交给 faster-whisper 的 initial_prompt，和审计里记的提示词指纹。"""
    one, _two = profiles()
    p, _server = make_pipeline(monkeypatch, tmp_path)
    p.args.source = source
    seen, audits = [], []
    one_session(monkeypatch, p, UNO, seen, audits)
    assert ct2["prompts"] == [one if carried else None]
    assert [r["prompt_sha16"] for r in asr_configs(audits)] == [
        asr_risk.prompt_sha16(one if carried else None)]


class Listener:
    """假识别器：按安排好的语言一段一段地回，记下每段开始时身上带着什么热词。语言后面带「?」的是听出了字、
    又被当成幻觉过滤掉的一段；重听的那一遍和上一遍同一种语言。"""
    backend, model_size = "mlx", "large-v3"

    def __init__(self, languages, hotwords):
        self.languages, self.hotwords, self.seen = list(languages), hotwords, []
        self.pcm, self.now = None, None

    def transcribe(self, pcm):
        self.seen.append(self.hotwords)
        if pcm is not self.pcm:
            self.pcm, self.now = pcm, self.languages.pop(0)
        r = asr_result("" if self.now.endswith("?") else "hola")
        r.raw_text, r.language = "hola", self.now.rstrip("?")
        return r


def listen(monkeypatch, tmp_path, source, languages):
    from app.pipeline import _ASRSlot
    p, _server = signals_pipeline(monkeypatch, tmp_path)
    p.args.source = source
    p.room_language = RoomLanguage(source)
    p.audit = AuditLog(room_url=UNO, log_dir=tmp_path / "logs")
    ear = Listener(languages, "Productos: uno.")

    class PacedSource:
        """一段一段地放：等上一段识别完再放下一段。一口气全放完的话，60 秒的音频缓冲会丢掉前面的。"""

        def __init__(self, media, denoise_model=None):
            pass

        async def frames(self):
            for n in range(len(languages)):
                for _ in range(90):                     # 9 秒，到长度上限硬切成一段
                    yield LOUD
                while len(languages) - len(ear.languages) < n:
                    await asyncio.sleep(0.001)

        def stderr_tail(self):
            return ""

        async def stop(self):
            pass

    monkeypatch.setattr(app.audio, "FFmpegAudioSource", PacedSource)
    slot = _ASRSlot(ear, config={"hotwords": "Productos: uno."}, audit=p.audit)
    stream_round(p, slot, p._new_session_state(p.audit))
    p.audit.close()
    return ear.seen, [r["on"] for r in audit_rows(p.audit.path, "asr_hotwords")]


def test_automatic_detection_drops_and_restores_the_hotwords_between_segments(monkeypatch, tmp_path):
    langs = ["ja"] * (WARMUP + 2) + ["es"] * 2
    seen, switches = listen(monkeypatch, tmp_path, "auto", langs)
    on, off = "Productos: uno.", None
    # 第一段西语先是没带着热词听的，马上带上重听一遍：每一段西语都有带着热词的那一份
    assert seen == [on] * WARMUP + [off] * 3 + [on] * 2
    assert switches == [False, True]           # 审计里看得出哪一段起没带热词


def test_what_was_filtered_out_counts_only_when_it_is_spanish(monkeypatch, tmp_path):
    """开场放音乐时听出来的「日语」多半是幻觉，被过滤掉的不算听到了别的语言；西语哪怕被过滤掉，有字就算听到。"""
    on, off = "Productos: uno.", None
    seen, switches = listen(monkeypatch, tmp_path, "auto", ["ja?"] * (WARMUP + 3))
    assert seen == [on] * (WARMUP + 3) and switches == []
    (tmp_path / "2").mkdir()
    seen, switches = listen(monkeypatch, tmp_path / "2", "auto", ["ja"] * (WARMUP + 1) + ["es?", "ja"])
    assert seen == [on] * WARMUP + [off] * 2 + [on] * 2 and switches == [False, True]


class TwoEars:
    """热词拿掉以后听到西语的那一段：第一遍、第二遍各回什么由用例定。"""
    backend, model_size = "mlx", "large-v3"

    def __init__(self, first, again):
        self.hotwords, self.answers, self.restored = None, [first, again], []

    def filter_state(self):
        return "before"

    def restore_filter_state(self, state):
        self.restored.append(state)

    def transcribe(self, pcm):
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        r = asr_result(answer[0])
        r.raw_text, r.language = answer[1], "es"
        return r


@pytest.mark.parametrize("again, used", [
    (("la moringa cura", "la moringa cura"), "la moringa cura"),    # 平常：用带热词的那一遍
    (("", ""), "la morena cura"),                                   # 第二遍什么都没听出来
    (("", "la moringa cura"), "la morena cura"),                    # 第二遍被过滤掉了
    (RuntimeError("boom"), "la morena cura")])                      # 第二遍出错
def test_hearing_a_segment_again_never_loses_what_was_heard(monkeypatch, tmp_path, again, used):
    from app.pipeline import _ASRSlot
    ear = TwoEars(("la morena cura", "la morena cura"), again)

    async def go():
        loop = asyncio.get_running_loop()
        first = ear.transcribe(b"")
        return await app.pipeline.Pipeline._hear_again(_ASRSlot(ear), b"", first, "before", None, loop)
    assert run(go()).text == used
    assert ear.restored == ["before"]          # 不退回去，同一段听两遍会被当成「连着两段同一种文字」放行


def test_the_filter_state_survives_a_round_trip():
    ear = _FilterMixin()
    ear._context, ear._script_history, ear._script_pending = "hola", ["latin"], "han"
    state = ear.filter_state()
    ear._context, ear._script_pending = "otra cosa", None
    ear._script_history.append("kana")
    ear.restore_filter_state(state)
    assert (ear._context, ear._script_history, ear._script_pending) == ("hola", ["latin"], "han")


def test_changing_streamers_clears_the_recognizer_even_when_neither_gets_hotwords():
    """日语直播两场热词都是 None：光比热词认不出换了主播，上一位的话会留到下一位的头几段。"""
    ear = _FilterMixin()
    ear.hotwords, ear._context = None, ""
    ear.set_hotwords(None, "Productos: uno.")
    ear._context, ear._script_history = "上一位的话", ["kana"]
    ear.set_hotwords(None, "Productos: uno.")            # 同一位停了再开：留着
    assert ear._context == "上一位的话"
    ear.set_hotwords(None, "Productos: dos.")
    assert ear._context == "" and ear._script_history == []


@pytest.mark.usefixtures("v1_reconnect")
def test_the_session_tells_the_recognizer_whose_words_these_are(monkeypatch, tmp_path, ct2):    # noqa: F811
    one, _two = profiles()
    p, _server = make_pipeline(monkeypatch, tmp_path)
    p.args.source = "ja"
    told = []
    monkeypatch.setattr(_FilterMixin, "set_hotwords", lambda self, words, whose=None: told.append((words, whose)))
    one_session(monkeypatch, p, UNO, [])
    assert told == [(None, one)]


@pytest.mark.parametrize("source", ["es", "es,en"])
def test_a_spanish_session_never_touches_the_hotwords_mid_stream(monkeypatch, tmp_path, source):
    seen, switches = listen(monkeypatch, tmp_path, source, ["en"] * (WARMUP + 3))
    assert seen == ["Productos: uno."] * (WARMUP + 3) and switches == []


@pytest.mark.usefixtures("v1_reconnect")      # 同 tests/test_asr_key.py：重新解析一次就收尾
def test_the_next_session_forgets_what_the_last_one_heard(monkeypatch, tmp_path, ct2):   # noqa: F811
    one, _two = profiles()
    p, _server = make_pipeline(monkeypatch, tmp_path)
    p.args.source = "auto"
    seen = []
    one_session(monkeypatch, p, UNO, seen)
    for _ in range(WARMUP):
        p.room_language.note("ja")
    assert not p.room_language.hotwords
    one_session(monkeypatch, p, UNO, seen)
    assert ct2["prompts"] == [one, one]


# ---------------------------------------------------------------------------
# 3. 墨西哥西语的提示词只给说西语的直播
# ---------------------------------------------------------------------------

def is_mexican(body):
    system = body["system"]
    text = system if isinstance(system, str) else "".join(block["text"] for block in system)
    return "墨西哥" in text or "Mexican" in text


@pytest.fixture
def claude(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test-key")
    monkeypatch.delenv("CLAUDE_TRANSLATE_MODEL", raising=False)
    return SimpleNamespace(subtitle=ClaudeTranslator(),
                           comment=ClaudeTranslator(model=ClaudeTranslator.COMMENT_MODEL, role="comment"))


@pytest.mark.parametrize("room, source, spanish", [
    ("es", "es", True), ("es,en", "en", True), ("es,en", "auto", True), ("es", "ja", True),
    ("ja", "ja", False), ("ja", "auto", False), ("en", "en", False), ("auto", "ja", False),
    ("auto", "es", True), ("auto", "auto", True), (None, "auto", True), (None, "es", True), (None, "ja", False)])
def test_which_prompt_a_room_gets(claude, room, source, spanish):
    for engine in (claude.subtitle, claude.comment):
        engine.room = RoomLanguage("es")
        in_spanish = engine._body("hola", "zh-CN", source="es")
        assert is_mexican(in_spanish)
        engine.room = RoomLanguage(room) if room else None
        body = engine._body("hola", "zh-CN", source=source)
        assert is_mexican(body) is spanish
        assert (body == in_spanish) is spanish       # 说西语的直播：请求体和以前一字不差


@pytest.mark.parametrize("source, lang, mexican", [("ja", "ja", False), ("es,en", "en", True),
                                                   ("es", "es", True), ("auto", "ja", False)])
def test_the_caption_request_follows_the_room(monkeypatch, tmp_path, claude, source, lang, mexican):
    """从管线走到真正发出去的请求体。标成英语的一句在 es,en 的直播里照旧用原来的提示词。"""
    session = RecordingSession([Resp(200, message(text_block("你好")))])
    attach(claude.subtitle, session)
    p = bare_pipeline(tmp_path, CachedTranslator(claude.subtitle), engine="claude")
    p.args.source = source
    run(p._translate_and_update(dict(job(1, "hello friends"), lang=lang)))
    assert is_mexican(session.posts[-1]["body"]) is mexican


def test_comments_drop_the_mexican_prompt_once_the_stream_is_clearly_in_another_language(claude):
    engine = claude.comment
    engine.room = RoomLanguage("auto")
    assert is_mexican(engine._body("hola", "zh-CN", source="auto"))        # 还没听出来：和以前一样
    for _ in range(WARMUP):
        engine.room.note("ja")
    assert not is_mexican(engine._body("hola", "zh-CN", source="auto"))


def test_every_strong_request_in_a_spanish_room_keeps_its_prompt(tmp_path, claude):
    """es,en 的直播里标成英语的一句（约四分之一其实是西语）：重译、报警上下文、报警改用常驻引擎，
    三条路发出去的都还是原来那版提示词。"""
    def engine(*answers, **kwargs):
        made = ClaudeTranslator(**kwargs)
        made.session_log = RecordingSession([Resp(200, message(text_block(a))) for a in answers])
        attach(made, made.session_log)
        return made

    def bodies(made):
        return [post["body"] for post in made.session_log.posts]

    strong = engine("你好朋友们", model=ClaudeTranslator.STRONG_MODEL, role="strong")
    p = bare_pipeline(tmp_path, Fast("hymt2"))
    p.args.source = "es,en"
    retranslate(p, dict(english(7, "hello friends", lang="en"), target="zh-CN"), strong)
    assert [is_mexican(b) for b in bodies(strong)] == [True]

    strong = engine("", model=ClaudeTranslator.STRONG_MODEL, role="strong")
    fast = engine("你好朋友们")
    p = bare_pipeline(tmp_path, fast, engine="claude")
    p.args.source, p.target, p._strong = "es,en", "zh-CN", strong
    run(p._translate_alert([1], "hello friends", "en"))
    assert [is_mexican(b) for b in bodies(strong) + bodies(fast)] == [True, True]


@pytest.mark.parametrize("source, mexican", [("ja", False), ("es,en", True)])
def test_the_comment_request_follows_the_room(monkeypatch, claude, source, mexican):
    session = RecordingSession([])
    attach(claude.subtitle, session)
    sibling = Sibling([reply("你好呀朋友")])
    ct, sent = comment_translator(CachedTranslator(claude.subtitle), "zh-CN", words=None,
                                  room=RoomLanguage(source), factory=sibling)
    assert comment_updates(ct, sent, "hello friends") == {"c0": "你好呀朋友"}
    assert is_mexican(sibling.made[0].session_log.posts[-1]["body"]) is mexican


def test_the_pipeline_hands_its_room_to_the_comment_translator(monkeypatch, tmp_path):
    p, _server = signals_pipeline(monkeypatch, tmp_path)
    p.room_language = RoomLanguage("ja")
    assert p.comments._room() is p.room_language


# ---------------------------------------------------------------------------
# 4. 数字和长度
# ---------------------------------------------------------------------------

GOOD_NUMBERS = [
    ("Te llevas 2 por el precio de una", "You get two for the price of one", "en"),
    ("Quedan 12 piezas nada más", "There are only twelve left", "en"),
    ("Está en $1,500 pesos", "It's 1500 pesos", "en"),
    ("Cuesta 35 con 50", "It costs $35.50", "en"),
    ("Hoy es 2x1", "Buy one, get one free today", "en"),
    ("Promoción 3x2", "Buy 2, get 1 free", "en"),
    ("Tengo 25 en rojo", "I have twenty-five in red", "en"),
    ("20 mil pesos", "20,000 pesos", "en"),
    ("empezamos a las 20:30", "we start at 8:30 p.m.", "en"),
    ("La mitad, 50% de descuento", "Half off, half price", "en"),
    ("1個三千円です", "3,000 yen each", "en"),
    ("今日は3万5千円", "Today it's 35,000 yen", "en"),
    ("全场8折", "20% off everything", "en"),
    ("全场8折", "Everything is at 80% of the price", "en"),
    ("全场85折", "15% de descuento en todo", "es"),
    ("2割引です", "20% off", "en"),
    ("오늘만 2만원", "20,000 won, today only", "en"),
    ("I have 2 left", "Me quedan dos", "es"),
    ("残り3個です", "Quedan tres", "es"),
    ("I have 2 left", "あと二つです", "ja"),
]
WRONG_NUMBERS = [
    ("Te llevas 2 por el precio de una", "You get three for the price of one", "en"),
    ("Te llevas 2 por el precio de una", "You get 3 for the price of one", "en"),
    ("Cuesta 35 pesos", "It costs 53 pesos", "en"),
    ("Cuesta 35 pesos", "It costs a lot of money", "en"),
    ("Quedan 12 piezas", "There are twenty left", "en"),
    ("1個3000円です", "300 yen each", "en"),
    ("今日は3万5千円", "Today it's 3,500 yen", "en"),
    ("全场8折", "80% off everything", "en"),
    ("2割引です", "80% off", "en"),
    ("오늘만 2만원", "2,000 won, today only", "en"),
    ("I have 2 left", "Me quedan tres", "es"),
]


@pytest.mark.parametrize("source, out, target", GOOD_NUMBERS)
def test_a_number_written_another_way_is_not_made_up(source, out, target):
    assert not numbers_mismatch(source, out, target)
    assert not looks_fabricated(source, out, target)


@pytest.mark.parametrize("source, out, target", WRONG_NUMBERS)
def test_a_changed_number_is_still_caught(source, out, target):
    assert looks_fabricated(source, out, target)


GOOD_LENGTHS = [
    ("今日ご注文の方にはサンプルをお付けします",
     "Everyone who orders today gets a free sample included with their package.", "en"),
    ("今天下单的都送小样，数量有限，先到先得",
     "Everyone who orders today gets a free sample. Quantities are limited, first come, first served.", "en"),
    ("오늘 주문하시면 샘플을 같이 보내 드려요",
     "If you order today, we'll send you a free sample along with it.", "en"),
    ("Se lo mandamos mañana.", "We'll send it to you tomorrow, my friend.", "en"),
    ("We'll send it to you tomorrow", "Se lo enviaremos mañana mismo a su casa", "es"),
]


@pytest.mark.parametrize("source, out, target", GOOD_LENGTHS)
def test_a_translation_out_of_a_dense_script_may_be_much_longer(source, out, target):
    assert not looks_fabricated(source, out, target)


@pytest.mark.parametrize("source", ["今日ご注文の方にはサンプルをお付けします",
                                    "Hoy les mando una muestra gratis a todas"])
def test_padding_is_still_caught_in_every_direction(source):
    made_up = ("I'd be happy to help! It sounds like the host is offering a sample. If you share more of the "
               "stream, I can explain the offer, compare prices, and suggest which bundle is best for you.")
    assert looks_fabricated(source, made_up, "en")


# 前半句译对、后面多一整句编的：长度还在余量里，靠句子数认出来
@pytest.mark.parametrize("source, out, target", [
    ("Sigan dando el micrófono.", "Keep passing the mic. I'm a teacher, from Beijing.", "en"),
    ("Hoy es el último día", "Today is the last day. Thank you for your time!", "en"),
    ("Compren la crema azul", "Buy the blue cream. It cures acne in one night!", "en"),
    ("今天下单送小样", "Order today for a free sample. It also helps you lose weight.", "en"),
    ("お肌が弱い方でも使えます", "Even sensitive skin can use it. It has been approved by doctors.", "en"),
    ("민감성 피부도 쓰세요", "Sensitive skin can use it too. Clinically proven!", "en"),
    ("The blue one is back", "El azul ya volvió. Cura el dolor de espalda.", "es")])
def test_an_added_sentence_is_caught_even_when_it_is_short(source, out, target):
    assert looks_fabricated(source, out, target)


@pytest.mark.parametrize("source, out, target", [
    ("Pásenle, pásenle", "Come on in! Come on in, everybody!", "en"),
    ("Ya casi nos vamos", "We're just about to wrap up the live", "en"),
    ("DM me if you want it", "Envíame un mensaje directo si lo quieres", "es"),
    ("Free shipping today only", "Kostenloser Versand nur heute für alle Bestellungen", "de"),
    ("敏感肌也可以放心用", "Even if you have sensitive skin, you can use it without worrying", "en"),
    ("بكم هذا؟ أريد واحدة", "How much is this? I'd like to get one", "en"),
    ("บำรุงผิวให้ชุ่มชื้นตลอดวัน", "It nourishes your skin and keeps it moisturized all day long", "en"),
    ("Empezamos hoy por la noche", "We start tonight at 8 p.m. on the dot, see you", "en")])
def test_a_wordier_translation_with_nothing_added_passes(source, out, target):
    assert not too_long(source, out, target)


def test_the_length_limits_are_where_they_say():
    """余量 20 字、汉字算 4：量一量刚好在线上和刚过线的，这两个数改松了要红。"""
    assert not too_long("a" * 20, "b" * 50, "en") and too_long("a" * 20, "b" * 51, "en")
    assert not too_long("字" * 10, "b" * 80, "en") and too_long("字" * 10, "b" * 81, "en")
    assert not too_long("あ" * 10, "b" * 50, "en") and too_long("あ" * 10, "b" * 51, "en")


def test_the_chinese_rules_have_not_moved():
    """译成中文：「一个数字都没有」和长度两条仍是老样子。数字改错了以前不拦，2026-12-23 起拦（对照句在
    test_zh_numbers.py）。"""
    source = "Te llevas 2 por el precio de una"
    assert looks_fabricated(source, "买一件的价拿3件")
    assert not looks_fabricated(source, "买一件的价拿2件")
    assert looks_fabricated(source, "特别划算")
    assert looks_fabricated("Hoy les mando una muestra", "今天" * 20)
    assert not looks_fabricated("Hoy les mando una muestra", "今天" * 18)
    for zh in ("zh-CN", "zh-TW"):
        assert looks_fabricated(source, "特别划算", zh)


def test_a_number_written_in_traditional_characters_is_still_there():
    """繁体的「兩」「萬」以前不算数字：译对的「兩盒」会被当成把数字弄丢了，译文不显示。"""
    for source, out in (("Llévate 2 cajas", "帶走兩盒"), ("Ya somos 10000 en vivo", "已經有一萬人在看"), ("Quedan 0", "庫存零")):
        assert not looks_fabricated(source, out, "zh-TW"), out
    assert looks_fabricated("Llévate 2 cajas", "帶走盒子", "zh-TW")


def test_an_arabic_question_mark_does_not_count_when_translating_into_chinese():
    """译成中文的判据和以前一字不差：阿拉伯文问号以前不算，现在也不算。"""
    assert looks_fabricated("¿Sí? ¿Lo quieres?", "نعم؟ هل تريده؟", "zh-CN")


def test_an_arabic_question_mark_counts():
    assert not looks_fabricated("¿Sí? ¿Lo quieres?", "نعم؟ هل تريده؟", "ar")
    assert looks_fabricated("هل تريده؟ كم السعر؟", "Yes, sure.", "en")


def test_the_generation_cap_follows_the_script_and_spanish_is_unchanged():
    spanish = "Hoy les mando una muestra gratis a todas las que compren " * 3
    assert text_weight(spanish) == len(spanish)
    assert predict_cap(spanish) == int(len(spanish) * 0.8)
    assert predict_cap("a" * 1000) == MAX_PREDICT == 200
    japanese = "今日ご注文の方にはサンプルをお付けします" * 3
    assert predict_cap(japanese) > len(japanese) * 0.8 * 1.5
    assert predict_cap("字" * 1000) == MAX_PREDICT_DENSE


@pytest.mark.parametrize("source, out", [("翻訳してください", "Please translate it"),
                                         ("번역해 주세요", "Please translate this")])
def test_a_streamer_talking_about_translating_is_not_a_reply(source, out):
    assert not looks_like_reply(source, out, "en")


# ---- 弹幕 ------------------------------------------------------------------------------------

@pytest.mark.parametrize("text, target, wanted", [
    ("この商品いくら", "zh-CN", True), ("이 商品 얼마예요", "zh-CN", True),
    ("这个多少钱", "zh-CN", False), ("这个多少钱", "en", True), ("cuánto cuesta", "zh-CN", True)])
def test_which_comments_need_translating(text, target, wanted):
    assert needs_translation(text, target) is wanted


# 观众的话被当成在跟模型聊天：回来的是回答，不是译文
@pytest.mark.parametrize("target, text, out", [
    ("en", "hola cómo estás", "I'm doing great, thank you! And you?"),
    ("en", "hola como estan todas", "Hello! We're all doing well, how are you?"),
    ("en", "buenas noches bella", "Good night! Sleep well and sweet dreams!"),
    ("en", "se puede con diabetes", "It's best to ask your doctor before taking it."),
    ("en", "sirve para la gastritis", "Yes, it can help, but ask your doctor first."),
    ("en", "cuánto cuesta el envío", "Shipping is usually free on orders over that."),
    ("en", "tienen en talla grande", "Yes, we do! What size are you looking for?"),
    ("en", "precio?", "I'm not sure, could you tell me which product?"),
    ("en", "ese cual", "Could you be more specific about which one?"),
    ("en", "ajá", "I'm not sure I understand. Can you say more?"),
    ("en", "cómo lo pido", "You can order it by tapping the yellow cart."),
    ("en", "me ayudas por favor", "Of course! What do you need help with today?"),
    ("en", "la quiero ya", "Great choice! Tap the cart to order it now."),
    ("en", "hola", "Could you please provide more information?"),
    ("en", "y eso", "Sure, please share the details you'd like."),
    ("es", "is it safe for kids", "Consulta primero con el pediatra, por favor."),
    ("es", "how much is shipping", "El envío suele ser gratis en compras grandes."),
    ("en", "가격이 얼마예요", "I'd need to check the listing, but it's usually affordable!"),
    ("en", "これはいくらですか", "Prices vary, so please check the product page for details."),
    ("en", "这个孕妇能吃吗", "Pregnant women should always consult a doctor before taking it."),
    ("en", "lindo", "So pretty! Welcome to the live, my friend.")])       # 只有「多出一整句」这一条认得出
def test_an_answer_to_a_comment_is_not_shown_as_its_translation(target, text, out):
    assert implausible_reason(text, out, target) in ("reply_meta", "reply_fabricated", "reply_too_long")


@pytest.mark.parametrize("target, text, out", [
    ("en", "mándame un mensaje porfa", "Please send me a message"),
    ("en", "me puedes mandar mensaje", "Can you send me a message?"),
    ("en", "me das un comentario bonito", "Can you give me a nice comment?"),
    ("en", "comparte el mensaje con todas", "Please share the message with everyone"),
    ("en", "no sé qué significa eso", "I'm not sure what that means"),
    ("en", "no entiendo el contexto amiga", "I don't get the context, girl"),
    ("en", "me das más información", "Could you please provide more information?"),
    ("en", "sí claro que lo quiero", "Yes, of course I want it"),
    ("en", "siii la quiero", "Yes, I want it"),
    ("en", "mi doctora me lo recomendó", "My doctor recommended it to me"),
    ("en", "yo estoy bien gracias a dios", "I'm doing well, thank God"),
    ("en", "cuánto cuesta el envío", "How much is shipping"),
    ("en", "cómo lo pido", "How do I order it"),
    ("en", "hola hermosa cuanto cuesta el rosa", "Hi beautiful! How much is the pink one?"),
    ("en", "これはいくらですか", "How much is this"),
    ("en", "メッセージ送ってください", "Please send me a message"),
    ("en", "메시지 좀 보내주세요", "Please send me a message"),
    ("en", "这个孕妇能吃吗", "Can pregnant women take this?"),
    ("es", "how much is shipping", "Cuánto cuesta el envío"),
    ("es", "send me a text please", "Mándame un mensaje, por favor")])
def test_an_everyday_comment_is_not_taken_for_an_answer(target, text, out):
    assert implausible_reason(text, out, target) is None


@pytest.mark.parametrize("source, out, target, reason", [
    ("¿Podrías mostrar el azul?", "Could you show the blue one?", "en", None),
    ("no sé si me queda", "I'm not sure it fits me", "en", None),
    ("quiero 2", "I want two", "en", None),
    ("quiero 2", "I want three", "en", "reply_numbers"),
    ("這個可以寄到加拿大嗎我想買兩個送朋友", "Can you ship this to Canada? I want to buy two as gifts for friends", "en",
     None),
    ("hola", "Could you please provide the comment you want me to look at?", "en", "reply_meta"),
    ("jaja sí", "I'm not sure what this comment means", "en", "reply_meta"),
    ("Sii todo", "请提供更多上下文", "zh-CN", "reply_meta")])
def test_comment_checks_follow_the_target_language(source, out, target, reason):
    assert implausible_reason(source, out, target) == reason


# ---------------------------------------------------------------------------
# 5. 识别风险：不用空格分词的语言数不出「每秒几个词」
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("text, flagged", [
    ("今日は特別に二つで三千円です", False), ("วันนี้ลดราคาพิเศษสองชิ้น", False),
    ("今天买一送一", False), ("hola", True), ("오늘은 특별히", True)])
def test_few_words_skips_languages_written_without_spaces(text, flagged):
    segment = SimpleNamespace(text=text, raw_text=text, language="x",
                              signals={"lp": -0.2, "nsp": 0.01, "cr": 1.2, "tok": 9, "t": 0.0})
    risk = asr_risk.assess(segment, 9000, {"cut": "max", "frames": 90, "speech_frames": 80},
                           "mlx", "large-v3")
    assert ("few_words" in risk.flags) is flagged
    assert (risk.audit["wpvs"] is None) is (not flagged)
    json.dumps(risk.audit, allow_nan=False)


# ---------------------------------------------------------------------------
# 6. 目标语言真的传到了每一条判断里
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("out, kept", [("You get two for the price of one", True),
                                       ("You get three for the price of one", False)])
def test_a_retranslation_into_english_is_judged_as_english(tmp_path, out, kept):
    p = bare_pipeline(tmp_path, Fast("hymt2"))
    retranslate(p, english(7, "Te llevas 2 por el precio de una"), Strong(result=out, model="x"))
    shown = [m for m in p.server.of("caption_update") if m.get("translated")]
    assert bool(shown) is kept


@pytest.mark.parametrize("out, kept", [("You get two for the price of one", True),
                                       ("You get three for the price of one", False)])
def test_an_alert_context_in_english_is_judged_as_english(tmp_path, out, kept):
    async def go():
        p = bare_pipeline(tmp_path, Fast("hymt2", out="From the other engine"))
        p.target, p._strong = "en", Strong(result=out, model="x")
        await p._translate_alert([1], "Te llevas 2 por el precio de una", "es")
        return p

    got = run(go()).server.of("alert_update")[-1]["context_zh"]
    assert got == (out if kept else "From the other engine")


@pytest.mark.parametrize("out, kept", [("只剩两箱了", True), ("只剩3箱了", False)])
def test_a_retranslation_into_chinese_with_a_changed_number_is_dropped(tmp_path, out, kept):
    p = bare_pipeline(tmp_path, Fast("hymt2"))
    retranslate(p, dict(english(7, "Quedan 2 cajas"), target="zh-CN"), Strong(result=out, model="x"))
    shown = [m["translated"] for m in p.server.of("caption_update") if m.get("translated")]
    assert shown == ([out] if kept else [])


@pytest.mark.parametrize("out, kept", [("只剩两箱了", True), ("只剩3箱了", False)])
def test_an_alert_context_in_chinese_with_a_changed_number_goes_to_the_other_engine(tmp_path, out, kept):
    """数字对不上的那一版不用，换常驻引擎再译一次；第二次的不再检查，照样显示。"""
    async def go():
        p = bare_pipeline(tmp_path, Fast("hymt2", out="常驻引擎说只剩5箱"))
        p.target, p._strong = "zh-CN", Strong(result=out, model="x")
        await p._translate_alert([1], "Quedan 2 cajas", "es")
        return p

    got = run(go()).server.of("alert_update")[-1]["context_zh"]
    assert got == (out if kept else "常驻引擎说只剩5箱")


@pytest.mark.parametrize("target, out, shown", [
    ("en", "Set the moringa aside for me", "Set the moringa aside for me"),
    ("zh-CN", "moringa给我留一份", "辣木给我留一份")])
def test_a_comment_retranslation_uses_the_glossary_only_for_chinese(target, out, shown):
    ct, _sent = comment_translator(Echo(out), target)
    got, _why, _code = run(ct._redo_translate(Echo(out, model="x"), "apártame la moringa", None))
    assert got == shown


def test_a_short_comment_in_a_dense_script_may_grow_more_than_four_times():
    out = "How much is this one, and can you ship it to my place in Canada?"
    assert len(out) > max(60, len("這個多少錢能寄加拿大嗎") * 4)
    assert implausible_reason("這個多少錢能寄加拿大嗎", out, "en") is None


def test_the_language_of_the_line_reaches_the_request(claude):
    """不知道是什么房间时（离线工具直接调），写明是日语的一句用不提西语的提示词，没写的照旧。"""
    session = RecordingSession([Resp(200, message(text_block("你好"))) for _ in range(2)])
    attach(claude.subtitle, session)
    run(claude.subtitle.translate("こんにちは", "zh-CN", source="ja"))
    run(claude.subtitle.translate("hola amigos", "zh-CN"))
    assert [is_mexican(post["body"]) for post in session.posts] == [False, True]


def test_a_pipeline_without_the_setting_counts_as_the_default_language(tmp_path, claude):
    """没有 args.source 的半成品按程序的默认语言（settings.DEFAULT_SOURCE_LANG，es,en）算，请求和以前一样。"""
    p = bare_pipeline(tmp_path, CachedTranslator(claude.subtitle), engine="claude")
    assert not hasattr(p.args, "source")
    p._in_room(p.translator)
    assert claude.subtitle.room.spanish_prompts and claude.subtitle.room.hotwords


def test_an_alert_keeps_the_language_it_started_with(tmp_path):
    """等强模型的时候中控把「字幕译成」从中文改成英语：常驻引擎补译要么全按中文、要么全按英语，
    不能收到「译成英语」加一份中文词表。"""
    p = bare_pipeline(tmp_path, Fast("hymt2", out="喝水时配辣木"))
    p.target, p.glossary = "zh-CN", WORDS
    asked = []

    class Slow(Fast):
        async def translate(self, text, target, source="auto", glossary=None):
            asked.append((self.name, target, bool(glossary)))
            p.target = "en"
            return self.out
    p.translator = Slow("hymt2", out="喝水时配辣木")
    p._strong = Slow("strong", out=None, model="big")
    run(p._translate_alert([1], "Tómate la moringa con agua", "es"))
    assert asked == [("strong", "zh-CN", True), ("hymt2", "zh-CN", True)]
