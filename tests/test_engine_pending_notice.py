"""不在直播时选了本地翻译、模型还没下好：明说下好之前用的是谁（施工单 2，机主 12-18「加提示」）。

以前这条路上界面只有下载进度和下好那一句，translator_note 是空的：原来是 Google 时字幕照旧发给 Google，
却一句没说。现在选的那一刻说一句（终端、notice、translator_note），开播时模型还没下好再说一次。
"""
import asyncio
from types import SimpleNamespace

import pytest

from app import i18n, localmodel, pipeline as pipeline_mod, pipeline_engine, translator, viewer as viewer_mod
from app.pipeline import Pipeline
from tests.helpers import poll_until, run

LEAVES_ZH = "字幕仍发送至"
LEAVES_EN = "Captions still sent to"


class StubServer:
    def __init__(self):
        self.config = {}
        self.broadcasts = []
        self.statuses = []

    async def status(self, state, detail="", command=None, tone=None):
        self.statuses.append((state, detail, tone))

    async def broadcast(self, msg):
        self.broadcasts.append(msg)

    def notices(self):
        return [m["text"] for m in self.broadcasts if m.get("type") == "notice"]


class Named:
    def __init__(self, name):
        self.name = name
        self.closed = False

    async def close(self):
        self.closed = True


@pytest.fixture
def world(monkeypatch, tmp_path):
    from app import settings
    monkeypatch.setattr(settings, "SETTINGS_FILE", tmp_path / "settings.json")
    terms = tmp_path / "banned_terms.txt"
    terms.write_text("", encoding="utf-8")
    monkeypatch.setattr(pipeline_mod, "TERMS_FILE", terms)
    monkeypatch.setenv("HF_HOME", str(tmp_path))
    args = SimpleNamespace(cookies=None, target="zh-CN", translator="none", source=None,
                           beam=5, context=False, asr_temperature=None, glossary=None,
                           backend="auto", model=None, device="auto", compute_type="auto",
                           denoise="off", translator_note=None)
    p = Pipeline(args, StubServer())
    w = SimpleNamespace(p=p, pulls=[], created=[], gate=None, large=False, pull_ok=True)

    async def is_running(timeout=2):
        return True

    async def pull(model, on_progress=None):
        w.pulls.append(model)
        if w.gate is not None:
            await w.gate.wait()
        if w.pull_ok:
            w.large = True
            return True, None
        return False, "boom"

    async def noop(*a, **k):
        return None

    new = Named("hymt2-7b")
    w.new = new

    def create(name):
        w.created.append(name)
        return new if name == "hymt2-7b" else Named(name)

    monkeypatch.setattr(localmodel, "is_running", is_running)
    monkeypatch.setattr(localmodel, "pull", pull)
    monkeypatch.setattr(translator, "_ollama_models_or_none",
                        lambda: [translator.HYMT2_SMALL] + ([translator.HYMT2_LARGE] if w.large else []))
    monkeypatch.setattr(pipeline_mod, "create_translator", create)
    monkeypatch.setattr(p, "run_selfcheck", noop)
    return w


async def drain(p):
    while True:
        pending = [t for t in list(p._bg_tasks) if not t.done()]
        if not pending:
            return
        await asyncio.gather(*pending, return_exceptions=True)


def pick(w, before, engine="hymt2-7b", pull_ok=False):
    """原来在用 before（引擎名或 None=不翻译），不在直播，选 engine；下载失败收场（note 留着）。"""
    p = w.p
    w.pull_ok = pull_ok
    p.args.translator = before or "none"
    p.translator = Named(before) if before else None

    async def scenario():
        await p.set_engine(engine)
        await drain(p)

    run(scenario())
    return p


def zh(text):
    return i18n.render(text, i18n.ZH)


def en(text):
    return i18n.render(text, i18n.EN)


def test_idle_pick_from_google_says_who_translates_until_download_finishes(world):
    """1：原来是 Google、缺模型：一条 notice、translator_note 同一句、发给页面的 note 也是它、翻译器没换、下载起了。"""
    w, p = world, world.p
    w.gate = None
    p.args.translator = "google"
    old = p.translator = Named("google")

    async def scenario():
        w.gate = asyncio.Event()
        await p.set_engine("hymt2-7b")
        await poll_until(lambda: w.pulls, 2, "下载没有起")
        seen = {"translator": p.translator, "notices": list(p.server.notices()),
                "note": p.args.translator_note, "page": dict(p.server.config["engine"]),
                "pending": p._engine_pending}
        w.gate.set()
        await drain(p)
        return seen

    seen = run(scenario())
    assert w.pulls == [translator.HYMT2_LARGE]                 # 真走到了「缺模型」这条路、下载照旧起了
    assert seen["pending"] == "hymt2-7b" and seen["translator"] is old
    (text,) = seen["notices"]
    assert seen["note"] == text and seen["page"]["note"] == text
    assert "Google 免费接口" in zh(text) and "Hy-MT2 7B" in zh(text) and LEAVES_ZH in zh(text)
    assert "Google (free)" in en(text) and "Hy-MT2 7B" in en(text) and LEAVES_EN in en(text)
    assert "正在下载" not in zh(text) and "downloading" not in en(text).lower()
    # 下好以后换上、说明清掉
    assert p.translator is w.new and p.args.translator_note is None and p._engine_pending is None
    assert p.server.config["engine"]["note"] is None


@pytest.mark.parametrize("before, leaves", [
    ("google", True), ("deepl", True), ("claude", True), ("openai", True),
    ("hymt2", False), ("gemma", False), (None, False)])
def test_only_off_computer_engines_get_the_leaves_half_sentence(world, before, leaves):
    """2：Google / DeepL / Claude / OpenAI 兼容接口加外发半句；本地引擎不加；不翻译写「仅显示原文」。"""
    p = pick(world, before)
    (text,) = p.server.notices()
    assert (LEAVES_ZH in zh(text)) is leaves and (LEAVES_EN in en(text)) is leaves
    if before is None:
        assert "仅显示原文" in zh(text) and "Original text only" in en(text)
    else:
        assert zh(translator.engine_label(before)) in zh(text)
        assert en(translator.engine_label(before)) in en(text)
    assert p.args.translator_note == text                      # 下载失败以后也还成立、还留着


def test_note_is_cleared_when_user_picks_another_engine_midway(world):
    """3：下载途中用户又选了别的引擎：说明清掉、不再等；下好以后也不会把旧的换上。"""
    w, p = world, world.p
    p.args.translator = "google"
    p.translator = Named("google")

    async def scenario():
        w.gate = asyncio.Event()
        await p.set_engine("hymt2-7b")
        await poll_until(lambda: w.pulls, 2, "下载没有起")
        assert p.args.translator_note
        await p.set_engine("deepl")
        mid = (p.args.translator_note, p._engine_pending)
        w.gate.set()
        await drain(p)
        return mid

    mid = run(scenario())
    assert mid == (None, None)
    assert p.args.translator == "deepl" and p.translator.name == "deepl"
    assert p.server.config["engine"]["note"] is None


def reminder(w, pending="hymt2-7b", before="google", downloading=True):
    p = w.p
    p._pulls_running().clear()
    if downloading:                                            # 这个模型的下载正在跑
        p._pulls_running().add(translator.HYMT2_LARGE)
    p.args.translator = pending
    p._engine_pending = pending
    p.translator = Named(before)
    return p


def test_start_reminds_once_per_session_and_only_while_waiting(world):
    """4：没换上就开播：这一场说一次，同一场再触发不重复，下一场再说；没在等就不说。"""
    p = reminder(world)
    one, two = object(), object()

    async def scenario():
        await p._remind_engine_pending(one)
        await p._remind_engine_pending(one)
        first = list(p.server.notices())
        await p._remind_engine_pending(two)
        return first, list(p.server.notices())

    first, both = run(scenario())
    assert len(first) == 1 and len(both) == 2 and first[0] == both[1]
    assert "Hy-MT2 7B" in zh(first[0]) and "Google 免费接口" in zh(first[0]) and LEAVES_ZH in zh(first[0])

    q = reminder(world)
    q._engine_pending = None                                   # 没有在等的引擎
    q.server.broadcasts.clear()
    run(q._remind_engine_pending(object()))
    assert q.server.notices() == []


def test_start_reminder_speaks_even_when_a_pull_is_deferred_but_download_runs(world):
    """3：_pull_deferred 还留着、下载正在跑（直播中又选过一次、停止时下载没完）：开播提醒照说，不因它沉默。"""
    p = reminder(world)
    p._pull_deferred = translator.HYMT2_LARGE
    run(p._remind_engine_pending(object()))
    assert len(p.server.notices()) == 1


def test_live_pick_still_says_only_its_own_sentence(world):
    """4：直播中选缺模型的引擎：还是只有那一条「本场使用…点「停止」后自动下载」，没有新句子叠上去。"""
    w, p = world, world.p
    p.args.translator = "google"
    p.translator = Named("google")

    async def scenario():
        p._stream_task = asyncio.get_running_loop().create_future()
        await p.set_engine("hymt2-7b")
        p._stream_task.cancel()

    run(scenario())
    (text,) = p.server.notices()
    assert "点「停止」后自动下载" in zh(text) and "下载完成后" not in zh(text)
    assert p.args.translator_note == text and w.pulls == []


def test_start_stream_reminds_when_engine_is_still_waiting(world, monkeypatch):
    """4：从 start_stream 走进来真的会说（接线）；没在等的时候不说。"""
    w, p = world, world.p

    async def idle_stream(url):
        await asyncio.sleep(0.05)

    async def noop(*a, **k):
        return None

    monkeypatch.setattr(p, "_run_stream", idle_stream)
    monkeypatch.setattr(p, "_heal_local_engine", noop)
    monkeypatch.setattr(p, "_hold_sleep_guard", lambda task: None)

    async def go(waiting):
        reminder(w)
        p._engine_pending = "hymt2-7b" if waiting else None
        p.server.broadcasts.clear()
        await p.start_stream("https://www.tiktok.com/@x/live")
        await drain(p)
        p._stream_task.cancel()
        return p.server.notices()

    assert len(run(go(True))) == 1
    assert run(go(False)) == []


def test_sentence_is_a_pair_in_both_languages_and_has_no_cause_labels(world):
    """5：中英两种界面语言各走一遍，句子成对，不带原因标签。"""
    p = pick(world, "google")
    (text,) = p.server.notices()
    z, e = zh(text), en(text)
    assert z != e
    assert z == "Hy-MT2 7B 未下载，字幕仍发送至 Google\n当前使用「Google 免费接口」。下载完成后自动切换。"
    assert e == ("Hy-MT2 7B not downloaded. Captions still sent to Google.\n"
                 "Google (free) is in use. The app switches when the download finishes.")
    for label in ("年龄", "限流", "封禁", "可能", "似乎"):
        assert label not in z
    for label in ("might", "maybe", "probably", "rate limit", "banned"):
        assert label not in e.lower()


# ---- 补改 2：开播时只许一句话；说句子出错不许带崩选引擎 ----

SAID_ZH = "Hy-MT2 7B 未下载，字幕仍发送至 Google\n本场使用「Google 免费接口」。\n点「停止」后自动下载。"
SAID_EN = ("Hy-MT2 7B not downloaded. Captions still sent to Google.\nGoogle (free) is used for this session.\n"
           "The model downloads after you click Stop.")


def live_start(w, before, downloading, deferred=False):
    """开播这一刻：start_stream 起的提醒先跑，_begin_session 备货里的 ensure_local_translator 在直播中再跑。"""
    p = reminder(w, before=before, downloading=downloading)
    if deferred:
        p._pull_deferred = translator.HYMT2_LARGE
    p.server.broadcasts.clear()

    async def scenario():
        p._stream_task = asyncio.get_running_loop().create_future()
        await p._remind_engine_pending(p._stream_task)
        await p.ensure_local_translator()
        p._stream_task.cancel()

    run(scenario())
    return p


@pytest.mark.parametrize("before, leaves", [("google", True), ("hymt2", False)])
def test_start_after_failed_download_says_exactly_one_sentence(world, before, leaves):
    """下载失败过再开播：只有 _defer_pull 那一句（带「本场继续用谁」），不叠提醒。"""
    p = live_start(world, before, downloading=False)
    (text,) = p.server.notices()
    assert p._pull_deferred == translator.HYMT2_LARGE
    z, e = zh(text), en(text)
    engine = {"google": ("「Google 免费接口」", "Google (free)"), "hymt2": ("本地 Hy-MT2 1.8B", "Local Hy-MT2 1.8B")}[before]
    assert engine[0] in z and z.endswith("点「停止」后自动下载。") and engine[1] in e
    assert (LEAVES_ZH in z) is leaves and (LEAVES_EN in e) is leaves
    if leaves:
        assert z == SAID_ZH and e == SAID_EN
    assert "下载完成后" not in z


def test_start_while_download_runs_says_exactly_the_reminder(world):
    """下载正在跑时开播：只有「当前使用…下载完成后自动切换」那一句；备货走 in_progress，不再说。"""
    p = live_start(world, "google", downloading=True)
    (text,) = p.server.notices()
    assert zh(text).startswith("Hy-MT2 7B 未下载，字幕仍发送至 Google\n当前使用「Google 免费接口」。")
    assert "下载完成后自动切换" in zh(text) and getattr(p, "_pull_deferred", None) is None


def test_the_terminal_keeps_the_original_pending_sentences(world, capsys):
    """四个地方（选的那一刻、开播提醒、直播中推迟下载、直播中选）打到终端的都是界面改短以前的那一行。"""
    a = "[信息] Hy-MT2 7B 还没下好，先用「Google 免费接口」，字幕仍会发给 Google。下好自动换上。\n"
    b = "[信息] Hy-MT2 7B 还没下好，这场先用「Google 免费接口」，字幕仍会发给 Google。停止后自动下载。\n"
    pick(world, "google")
    assert a in capsys.readouterr().out
    live_start(world, "google", downloading=True)
    assert a in capsys.readouterr().out
    live_start(world, "google", downloading=False)
    out = capsys.readouterr().out
    assert b in out and "未下载" not in out
    p = world.p
    p._engine_pending = None

    async def scenario():
        p._stream_task = asyncio.get_running_loop().create_future()
        await p.set_engine("hymt2-7b")
        p._stream_task.cancel()

    run(scenario())
    assert b in capsys.readouterr().out


def test_the_terminal_keeps_the_old_name_of_the_compatible_api(world, capsys):
    pick(world, "openai")
    assert ("[信息] Hy-MT2 7B 还没下好，先用「OpenAI」，字幕仍会发给这个接口的提供方。下好自动换上。\n"
            in capsys.readouterr().out)


def test_defer_pull_without_waiting_engine_keeps_the_old_sentence(world):
    """没有在等的引擎（或在等的不是这个模型）：_defer_pull 的字和改动前逐字一样。"""
    p = world.p
    p.translator = Named("google")
    for waiting in (None, "gemma"):
        p._engine_pending = waiting
        p._pull_deferred = None
        p.server.broadcasts.clear()
        run(p._defer_pull(translator.HYMT2_LARGE))
        (text,) = [m["text"] for m in p.server.broadcasts if m.get("type") == "notice"] or [None]
        status = p.server.statuses
        out = text or status[-1][1]
        assert zh(out) == "翻译模型未下载\nHy-MT2 7B 将在停止后自动下载。"
        assert status[-1][2] == "attn"                             # 灯是黄的
        assert en(out) == ("Translation model not downloaded\nHy-MT2 7B downloads automatically "
                           "after monitoring stops.")


def test_a_failing_sentence_does_not_break_picking_an_engine(world, monkeypatch):
    """_pending_engine_text 抛异常：选引擎照样走完（不往外抛）、下载照样起、引擎信息照样公布。"""
    w, p = world, world.p
    p.args.translator = "google"
    p.translator = Named("google")

    def boom(model):
        raise RuntimeError("坏了")

    monkeypatch.setattr(p, "_pending_engine_text", boom)

    async def scenario():
        await p.set_engine("hymt2-7b")
        await drain(p)

    run(scenario())
    assert w.pulls == [translator.HYMT2_LARGE]
    assert p.server.config["engine"] is not None and p.args.translator == "hymt2-7b"


def test_a_failing_reminder_does_not_raise(world, monkeypatch):
    p = reminder(world)

    def boom(model):
        raise RuntimeError("坏了")

    monkeypatch.setattr(p, "_pending_engine_text", boom)
    run(p._remind_engine_pending(object()))


# ---- 施工单 3：六句文案定稿（期望值手抄自定稿原文，不用产品代码拼）----

# 外发那半句：引擎 → (中, 英)。收件人和界面上引擎说明里写的是同一个
SENT = {
    "google": ("字幕仍发送至 Google", "Captions still sent to Google"),
    "deepl": ("字幕仍发送至 DeepL", "Captions still sent to DeepL"),
    "claude": ("字幕仍发送至 Anthropic", "Captions still sent to Anthropic"),
    "openai": ("字幕仍发送至接口提供方", "Captions still sent to the API provider"),
}
# 引擎显示名（中, 英）
LABEL = {
    "google": ("Google 免费接口", "Google (free)"), "deepl": ("DeepL", "DeepL"),
    "claude": ("Claude", "Claude"), "openai": ("OpenAI 兼容接口", "OpenAI-compatible API"),
    "hymt2": ("本地 Hy-MT2 1.8B", "Local Hy-MT2 1.8B"), "gemma": ("本地 TranslateGemma", "Local TranslateGemma"),
}


def led(before, english):
    """放在英文整句开头的引擎名：兼容接口带 The。"""
    return "The " + english if before == "openai" else english


def want_a(before):
    """A：下载在跑 / 失败过，选了 Hy-MT2 7B 之前用的是 before（None = 不翻译）。"""
    if before is None:
        return ("Hy-MT2 7B 未下载，仅显示原文\n下载完成后自动开始翻译。",
                "Hy-MT2 7B not downloaded. Original text only.\nTranslation starts when the download finishes.")
    lz, le = LABEL[before]
    if before in SENT:
        sz, se = SENT[before]
        return ("Hy-MT2 7B 未下载，%s\n当前使用「%s」。下载完成后自动切换。" % (sz, lz),
                "Hy-MT2 7B not downloaded. %s.\n%s is in use. The app switches when the download finishes." % (se, led(before, le)))
    return ("Hy-MT2 7B 未下载，当前使用%s\n下载完成后自动切换。" % lz,
            "Hy-MT2 7B not downloaded. Using %s.\nThe app switches when the download finishes." % le)


def want_b(before):
    """B：直播中，要等停止才下载。"""
    if before is None:
        return ("Hy-MT2 7B 未下载，仅显示原文\n点「停止」后自动下载。",
                "Hy-MT2 7B not downloaded. Original text only.\nThe model downloads after you click Stop.")
    lz, le = LABEL[before]
    if before in SENT:
        sz, se = SENT[before]
        return ("Hy-MT2 7B 未下载，%s\n本场使用「%s」。\n点「停止」后自动下载。" % (sz, lz),
                "Hy-MT2 7B not downloaded. %s.\n%s is used for this session.\n"
                "The model downloads after you click Stop." % (se, led(before, le)))
    return ("Hy-MT2 7B 未下载，当前使用%s\n点「停止」后自动下载。" % lz,
            "Hy-MT2 7B not downloaded. Using %s.\nThe model downloads after you click Stop." % le)


BEFORES = ["google", "deepl", "claude", "openai", "hymt2", "gemma", None]


@pytest.mark.parametrize("before", BEFORES)
def test_sentence_a_exact_words_in_both_languages(world, before):
    """A 的七种情况（四种外发引擎、本地引擎、不翻译）：中英整句逐字比，字幕卡片里那行和弹出的是同一句。"""
    p = pick(world, before)
    (text,) = p.server.notices()
    wz, we = want_a(before)
    assert zh(text) == wz and en(text) == we
    assert p.args.translator_note == text and zh(p.server.config["engine"]["note"]) == wz


@pytest.mark.parametrize("before", BEFORES)
def test_sentence_b_exact_words_for_a_pick_made_during_the_stream(world, before):
    """B（直播中选了缺模型的引擎，原来是 _keep_engine_until_model 那一支）：逐字比；弹的和字幕卡片里留的是同一句；
    别的行为不变（不下载、推迟下载、翻译器没换）。"""
    w, p = world, world.p
    p.args.translator = before or "none"
    old = p.translator = Named(before) if before else None

    async def scenario():
        p._stream_task = asyncio.get_running_loop().create_future()
        await p.set_engine("hymt2-7b")
        p._stream_task.cancel()

    run(scenario())
    (text,) = p.server.notices()
    wz, we = want_b(before)
    assert zh(text) == wz and en(text) == we
    assert p.args.translator_note == text
    assert p._pull_deferred == translator.HYMT2_LARGE and p._engine_pending == "hymt2-7b"
    assert p.translator is old and w.pulls == []


@pytest.mark.parametrize("before", ["google", "deepl", "claude", "openai", "hymt2", None])
def test_sentence_b_exact_words_when_start_finds_the_model_missing(world, before):
    """B（下载失败过再开播，走 _defer_pull）：同一句话、同样逐字。"""
    p = live_start(world, before, downloading=False)
    (text,) = p.server.notices()
    wz, we = want_b(before)
    assert zh(text) == wz and en(text) == we


@pytest.mark.parametrize("before", ["google", "openai", "gemma", None])
def test_sentence_a_exact_words_when_start_finds_the_download_running(world, before):
    """A（下载在跑时开播再说一次）：和选的那一刻同一句。"""
    p = live_start(world, before, downloading=True)
    (text,) = p.server.notices()
    wz, we = want_a(before)
    assert zh(text) == wz and en(text) == we


def failed_status(w, before):
    """原来是 before，选 7B 下载失败：返回 _pull_model 失败那一句（最后一条 status）。
    「正在准备翻译模型…」和失败那一句的灯都是黄的，不管原来用的是谁。"""
    p = pick(w, before)
    (preparing,) = [s for s in p.server.statuses if zh(s[1]).startswith("正在准备翻译模型…")]
    assert preparing[2] == "attn"
    assert p.server.statuses[-1][2] == "attn"
    return p.server.statuses[-1][1]


def test_download_failure_sentence_says_who_gets_the_captions(world):
    text = failed_status(world, "google")
    assert zh(text) == "翻译模型下载失败，字幕将发送至 Google\n技术细节：boom\n当前使用 Google 免费接口。\n下一场停止后自动重试。"
    assert en(text) == ("Translation model download failed. Captions are sent to Google.\nDetails: boom\n"
                        "Google (free) is in use.\nThe app tries again after the next session stops.")


def test_download_failure_sentence_with_a_local_engine_names_no_receiver(world):
    text = failed_status(world, "gemma")
    label = translator.engine_label("gemma")
    assert zh(text) == "翻译模型下载失败\n技术细节：boom\n当前使用本地 TranslateGemma。\n下一场停止后自动重试。"
    assert en(text) == ("Translation model download failed\nDetails: boom\n{} is in use.\n"
                        "The app tries again after the next session stops.").format(en(label))


def test_the_receiver_in_the_main_line_covers_the_same_engines_as_the_sent_half():
    P = pipeline_engine.EngineProvisionMixin
    for name in ("google", "deepl", "claude", "openai", "hymt2", "hymt2-7b", "gemma", "auto", "none", None):
        assert (P._sent_to(name) is None) == (P._sent_half(name) is None), name
    assert [zh(P._sent_to(n)) for n in ("google", "deepl", "claude", "openai")] == [
        "Google", "DeepL", "Anthropic", "接口提供方"]
    assert en(P._sent_to("openai")) == "the API provider"


def test_download_failure_sentence_without_translation(world):
    text = failed_status(world, None)
    assert zh(text) == "翻译模型下载失败，仅显示原文\n技术细节：boom\n当前仅显示原文。\n下一场停止后自动重试。"
    assert en(text) == ("Translation model download failed. Original text only.\nDetails: boom\n"
                        "Captions show the original text.\nThe app tries again after the next session stops.")


def test_sent_half_list_matches_the_engines_the_page_counts_as_sending_out():
    """名单对齐：后端有外发半句的引擎 = 界面（web/app.js）算作外发的引擎（KEY_ENV 的键加 google）；
    ENGINE_LABELS 里每个不是本地、不是「自动」的引擎都有半句，本地引擎都没有。新加远程引擎忘了加半句这条要红。"""
    import re
    from pathlib import Path

    src = (Path(__file__).resolve().parent.parent / "web" / "app.js").read_text(encoding="utf-8")
    block = re.search(r"var KEY_ENV = \{(.*?)\};", src, re.S).group(1)
    page = set(re.findall(r"([A-Za-z][\w-]*)\s*:", block)) | {"google"}
    assert {"deepl", "claude", "openai", "google"} <= page
    backend = {e for e in translator.ENGINE_LABELS if Pipeline._sent_half(e) is not None}
    assert backend == page
    for engine in translator.ENGINE_LABELS:
        local = translator.local_engine_model(engine) is not None
        if engine == "auto":
            continue
        assert (Pipeline._sent_half(engine) is None) is local, engine


def test_every_sentence_is_built_when_spoken_not_at_import(world):
    """L(...) 在说话那一刻才取：说出来的是中英一起带着的一个对象（不是模块顶上存死的一种语言）。"""
    p = pick(world, "deepl")
    (text,) = p.server.notices()
    assert zh(text) != en(text)
    assert hasattr(text, "en")                                   # 中英两句一起带着


# ---- 施工单 4 ----

def auto_world(w, monkeypatch):
    """启动时是「自动」、正落在 Google、本机一个本地模型都没有；每个模型有自己的下载闸门。"""
    p = w.p
    w.have = set()
    w.gates = {}
    w.pulls = []

    async def pull(model, on_progress=None):
        w.pulls.append(model)
        gate = w.gates.setdefault(model, asyncio.Event())
        await gate.wait()
        w.have.add(model)
        return True, None

    def create(name):
        w.created.append(name)
        if name == "auto":
            return Named("hymt2") if w.have else Named("google")
        return Named(name)

    monkeypatch.setattr(localmodel, "pull", pull)
    monkeypatch.setattr(translator, "_ollama_models_or_none", lambda: sorted(w.have))
    monkeypatch.setattr(pipeline_mod, "create_translator", create)
    p.args.translator = "auto"
    p.translator = Named("google")
    return p


def test_pick_small_model_while_auto_downloads_it_leaves_no_stale_note(world, monkeypatch):
    """1：「自动」正在下 1.8B，途中用户选「本地 1.8B」：下好后翻译器就是用户选的那个、在等的清空、
    「字幕 → 翻译引擎」里和页面上那句「下好之前继续用…」都没有了；也不走「自动」那一支重建。"""
    w = world
    p = auto_world(w, monkeypatch)

    async def scenario():
        p._spawn(p.ensure_local_translator())                  # 启动时那次备货：自动缺 1.8B，开始下载
        await poll_until(lambda: w.pulls, 2, "下载没有起")
        await p.set_engine("hymt2")                            # 下载途中选了「本地 1.8B」
        mid = (p._engine_pending, bool(p.args.translator_note))
        w.gates[translator.HYMT2_SMALL].set()
        await drain(p)
        return mid

    mid = run(scenario())
    assert mid == ("hymt2", True)                              # 途中确实在等、说明确实写了
    assert w.pulls == [translator.HYMT2_SMALL]                 # 没有起第二个下载
    assert p.translator.name == "hymt2" and "auto" not in w.created
    assert p._engine_pending is None and p.args.translator_note is None
    assert p.server.config["engine"]["note"] is None
    assert p.args.translator == "hymt2"


def test_pick_large_model_while_auto_downloads_small_does_not_swap_in_the_large(world, monkeypatch):
    """1：途中选的是 7B：下好的是 1.8B、在等的是 7B，不许把 7B 换上；「还没有 Hy-MT2 7B」那句照旧在；
    7B 自己下好以后才换上。"""
    w = world
    p = auto_world(w, monkeypatch)

    async def scenario():
        p._spawn(p.ensure_local_translator())
        await poll_until(lambda: w.pulls, 2, "下载没有起")
        await p.set_engine("hymt2-7b")
        await poll_until(lambda: len(w.pulls) == 2, 2, "7B 的下载没有起")
        note = p.args.translator_note
        w.gates[translator.HYMT2_SMALL].set()                  # 1.8B 先下好
        await poll_until(lambda: translator.HYMT2_SMALL in w.have, 2, "1.8B 没下好")
        for _ in range(20):
            await asyncio.sleep(0)
        mid = (p._engine_pending, p.args.translator_note, "hymt2-7b" in w.created, p.translator.name)
        w.gates[translator.HYMT2_LARGE].set()
        await drain(p)
        return note, mid

    note, mid = run(scenario())
    assert "Hy-MT2 7B 未下载" in zh(note)
    assert mid[0] == "hymt2-7b" and mid[1] is note and mid[2] is False and mid[3] != "hymt2-7b"
    assert mid[3] == "google"          # 1.8B 下好了也没换上：手上用的还是原来的 Google（不是「自动」建出来的本地 1.8B）
    assert p.translator.name == "hymt2-7b" and p._engine_pending is None and p.args.translator_note is None


def test_pick_other_engine_while_auto_downloads_keeps_the_picked_engine(world, monkeypatch):
    """2：「自动」下载途中用户改选 DeepL（已成功换上）：下好以后不许被「自动」建出来的本地模型顶掉。"""
    w = world
    p = auto_world(w, monkeypatch)

    async def scenario():
        p._spawn(p.ensure_local_translator())
        await poll_until(lambda: w.pulls, 2, "下载没有起")
        await p.set_engine("deepl")
        assert p.translator.name == "deepl"
        w.gates[translator.HYMT2_SMALL].set()
        await drain(p)

    run(scenario())
    assert p.translator.name == "deepl" and p.args.translator == "deepl"
    assert "auto" not in w.created


def test_switch_back_to_auto_while_downloading_rebuilds_local_when_done(world, monkeypatch):
    """2：途中改选 DeepL 又改回「自动」：下好后按「现在是自动」重建成本地。"""
    w = world
    p = auto_world(w, monkeypatch)

    async def scenario():
        p._spawn(p.ensure_local_translator())
        await poll_until(lambda: w.pulls, 2, "下载没有起")
        await p.set_engine("deepl")
        await p.set_engine("auto")
        w.gates[translator.HYMT2_SMALL].set()
        await drain(p)

    run(scenario())
    assert p.args.translator == "auto" and p.translator.name == "hymt2"
    assert w.created.count("auto") == 2                        # 改回自动时一次、下好重建一次


def test_remind_start_after_deferred_leftover_says_exactly_one_sentence(world):
    """3：不在直播时选了 7B 下载在跑 → 开播 → 直播中又选一次（_pull_deferred 设上）→ 停止，下载还在跑 →
    下一场开播：_pull_deferred 还留着，开播时正好一句「下好之前…」，备货走 in_progress 不再说。"""
    p = live_start(world, "google", downloading=True, deferred=True)
    (text,) = p.server.notices()
    wz, we = want_a("google")
    assert zh(text) == wz and en(text) == we


def test_defer_pull_during_update_says_the_old_sentence_word_for_word(world, monkeypatch):
    """4：一键更新进行中、在等的正是这个模型：_defer_pull 说的仍是「…更新结束后自动下载」，不换成「用的是谁」那句。"""
    p = world.p
    p.translator = Named("google")
    p._engine_pending = "hymt2-7b"
    monkeypatch.setattr(p, "_update_in_progress", lambda: True)
    run(p._defer_pull(translator.HYMT2_LARGE))
    out = ([m["text"] for m in p.server.broadcasts if m.get("type") == "notice"] or [p.server.statuses[-1][1]])[-1]
    assert zh(out) == "翻译模型未下载\nHy-MT2 7B 将在更新结束后自动下载。"
    assert en(out) == ("Translation model not downloaded\nHy-MT2 7B downloads automatically "
                       "after the update finishes.")


def test_defer_pull_when_the_model_in_use_vanished_keeps_the_old_sentence(world):
    """4：正在用的本地模型中途被删掉：args.translator 是 hymt2-7b、可没有在等的引擎（_engine_pending 空）：
    仍说这一句，不说「本场继续用」。"""
    p = world.p
    p.args.translator = "hymt2-7b"
    p.translator = Named("hymt2-7b")
    p._engine_pending = None
    run(p._defer_pull(translator.HYMT2_LARGE))
    out = ([m["text"] for m in p.server.broadcasts if m.get("type") == "notice"] or [p.server.statuses[-1][1]])[-1]
    assert zh(out) == "翻译模型未下载\nHy-MT2 7B 将在停止后自动下载。"
    assert p.server.statuses[-1][2] == "attn"                      # 灯是黄的
    assert en(out) == ("Translation model not downloaded\nHy-MT2 7B downloads automatically "
                       "after monitoring stops.")


@pytest.mark.parametrize("how", ["deferred_live", "download_running"])
def test_ollama_started_by_this_call_does_not_swap_in_a_model_that_is_still_missing(world, monkeypatch, how):
    """补改：这次调用把 Ollama 拉起来了（started），可在等的 7B 没下好（直播中被推迟 / 另一个下载正在跑）：
    不许把还没有模型的 7B 换上；在等的记号和那句话照旧。"""
    p = world.p
    state = {"up": False}

    async def is_running(timeout=2):
        return state["up"]

    async def start():
        state["up"] = True
        return True

    monkeypatch.setattr(localmodel, "is_running", is_running)
    monkeypatch.setattr(localmodel, "is_installed", lambda: True)
    monkeypatch.setattr(localmodel, "start", start)
    p.args.translator = "hymt2-7b"
    p.translator = Named("google")
    p._engine_pending = "hymt2-7b"

    async def scenario():
        if how == "deferred_live":
            p._stream_task = asyncio.get_running_loop().create_future()
        else:
            p._pulling = {translator.HYMT2_LARGE}
        await p.ensure_local_translator()
        if how == "deferred_live":
            p._stream_task.cancel()

    run(scenario())
    assert p.translator.name == "google" and world.created == []
    assert p._engine_pending == "hymt2-7b"
    # 那句话：推迟那一种（直播中）说 B「本场继续用…停止后自动下载」，一句；下载已经在跑的那一种这次调用不再说话（在跑的那条自己的进度不算：这里没有起它）
    if how == "deferred_live":
        (text,) = p.server.notices()
        wz, we = want_b("google")
        assert zh(text) == wz and en(text) == we
    else:
        assert p.server.notices() == [] and p.server.statuses == []     # 没在直播时这类话走 status，两路都没有


# ---- 合并后小改（2b 第 1、2 条）----

BRACE_MODEL = "x{y}z"


@pytest.mark.parametrize("before", ["google", None])
@pytest.mark.parametrize("live", [False, True])
def test_a_model_name_with_braces_does_not_make_the_sentence_raise(world, before, live):
    """模型名带花括号（只能是环境变量改出来的）：以前英文里的 {{model}} 要 format 第二遍，名字里的 {y}
    会抛 KeyError。现在只 format 一次：不抛，模型名原样出现在中英两句里，英文说了两遍。"""
    p = world.p
    p.translator = Named(before) if before else None
    raised, text = None, None
    try:
        text = p._pending_engine_text(BRACE_MODEL, live=live)
    except Exception as exc:                       # 以前这里是 KeyError: 'y'
        raised = exc
    assert raised is None, "模型名带花括号时这句话抛了 {!r}".format(raised)
    assert BRACE_MODEL in zh(text) and zh(text).count(BRACE_MODEL) == 1
    assert en(text).count(BRACE_MODEL) == 1
    assert "{model}" not in zh(text) and "{model}" not in en(text)


def test_the_ordinary_sentences_are_unchanged_by_the_single_format(world):
    """松紧不变：普通模型名时中英原文照旧（Hy-MT2 7B 在中英文里各出现一次）。"""
    p = world.p
    p.translator = Named("google")
    text = p._pending_engine_text(translator.HYMT2_LARGE)
    assert zh(text) == "Hy-MT2 7B 未下载，字幕仍发送至 Google\n当前使用「Google 免费接口」。下载完成后自动切换。"
    assert en(text).count("Hy-MT2 7B") == 1


def test_published_engine_says_which_engine_it_waits_for(world):
    """2b 第 1 条：_publish_engine 发的那份多一个 pending_engine：等模型时是引擎名，下好换上、
    选了别的引擎之后回到 None；发出去的这份里还是只有这一个新键，其余原样。"""
    w, p = world, world.p
    p.args.translator = "google"
    p.translator = Named("google")
    seen = {}

    async def scenario():
        await p._publish_engine()
        seen["idle"] = dict(p.server.config["engine"])
        w.gate = asyncio.Event()
        await p.set_engine("hymt2-7b")
        await poll_until(lambda: w.pulls, 2, "下载没有起")
        seen["waiting"] = dict(p.server.config["engine"])
        seen["msg"] = [m for m in p.server.broadcasts if m.get("type") == "engine"][-1]
        w.gate.set()
        await drain(p)
        seen["done"] = dict(p.server.config["engine"])

    run(scenario())
    assert seen["idle"]["pending_engine"] is None
    assert seen["waiting"]["pending_engine"] == "hymt2-7b" and seen["msg"]["pending_engine"] == "hymt2-7b"
    assert seen["waiting"]["note"]                                    # 说明照旧在
    assert seen["done"]["pending_engine"] is None and seen["done"]["note"] is None
    assert set(seen["waiting"]) == set(seen["idle"])                  # 键的集合没有别的变化


def test_the_pending_engine_never_reaches_the_phone_page_or_the_float_window():
    """手机同看页：engine 不在 viewer 的 ALLOW 里（默认拒绝），带不带 pending_engine 都不发；
    浮窗：广播只转发 FLOAT_TYPES、hello / config 只留 FLOAT_CONFIG_KEYS，里面没有 engine。"""
    from app import server as server_mod
    msg = {"type": "engine", "engine": "hymt2-7b", "pending_engine": "hymt2-7b", "note": "x"}
    assert viewer_mod.filter_payload(msg) is None
    assert "engine" not in viewer_mod.ALLOW
    assert "engine" not in server_mod.FLOAT_TYPES
    assert "engine" not in server_mod.FLOAT_CONFIG_KEYS and "pending_engine" not in server_mod.FLOAT_CONFIG_KEYS
    assert all("pending" not in k for allowed in viewer_mod.ALLOW.values() for k in allowed)
