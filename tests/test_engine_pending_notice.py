"""不在直播时选了本地翻译、模型还没下好：明说下好之前用的是谁（施工单 2，机主 12-18「加提示」）。

以前这条路上界面只有下载进度和下好那一句，translator_note 是空的：原来是 Google 时字幕照旧发给 Google，
却一句没说。现在选的那一刻说一句（终端、notice、translator_note），开播时模型还没下好再说一次。
"""
import asyncio
from types import SimpleNamespace

import pytest

from app import i18n, localmodel, pipeline as pipeline_mod, translator
from app.pipeline import Pipeline
from tests.helpers import poll_until, run

LEAVES_ZH = "字幕文本仍会发到这台电脑以外"
LEAVES_EN = "caption text still leaves this computer"


class StubServer:
    def __init__(self):
        self.config = {}
        self.broadcasts = []
        self.statuses = []

    async def status(self, state, detail="", command=None):
        self.statuses.append((state, detail))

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
    ("google", True), ("deepl", True), ("claude", True),
    ("hymt2", False), ("gemma", False), ("openai", False), (None, False)])
def test_only_off_computer_engines_get_the_leaves_half_sentence(world, before, leaves):
    """2：只有 Google / DeepL / Claude 加「发到这台电脑以外」；本地、OpenAI 兼容接口不加；不翻译写「继续不翻译」。"""
    p = pick(world, before)
    (text,) = p.server.notices()
    assert (LEAVES_ZH in zh(text)) is leaves and (LEAVES_EN in en(text)) is leaves
    if before is None:
        assert "继续不翻译" in zh(text) and "continues without translation" in en(text)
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


def test_start_reminder_does_not_stack_on_deferred_pull_sentence(world):
    """4：直播中选引擎那一支（_pull_deferred 还在、有自己的话）：开播时不再叠一条。"""
    p = reminder(world)
    p._pull_deferred = translator.HYMT2_LARGE
    run(p._remind_engine_pending(object()))
    assert p.server.notices() == []


def test_live_pick_still_says_only_its_own_sentence(world):
    """4：直播中选缺模型的引擎：还是只有那一条「本场继续用…停止后自动下载」，没有新句子叠上去。"""
    w, p = world, world.p
    p.args.translator = "google"
    p.translator = Named("google")

    async def scenario():
        p._stream_task = asyncio.get_running_loop().create_future()
        await p.set_engine("hymt2-7b")
        p._stream_task.cancel()

    run(scenario())
    (text,) = p.server.notices()
    assert "停止后自动下载" in zh(text) and "下好后自动换上" not in zh(text)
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
    assert z == ("本机 Ollama 里还没有 Hy-MT2 7B。下好之前继续用Google 免费接口，字幕文本仍会发到这台电脑以外；"
                 "下好后自动换上。")
    assert e == ("Ollama on this computer doesn’t have Hy-MT2 7B yet. Until the download finishes, the app "
                 "keeps using Google (free), and caption text still leaves this computer. "
                 "It switches automatically when the model is ready.")
    for label in ("年龄", "限流", "封禁", "可能", "似乎"):
        assert label not in z
    for label in ("might", "maybe", "probably", "rate limit", "banned"):
        assert label not in e.lower()


# ---- 补改 2：开播时只许一句话；说句子出错不许带崩选引擎 ----

SAID_ZH = ("本机 Ollama 里还没有 Hy-MT2 7B。本场继续用Google 免费接口，字幕文本仍会发到这台电脑以外；"
           "停止后自动下载。")
SAID_EN = ("Ollama on this computer doesn’t have Hy-MT2 7B yet. This session keeps using Google (free), "
           "and caption text still leaves this computer. It downloads automatically after monitoring stops.")


def live_start(w, before, downloading):
    """开播这一刻：start_stream 起的提醒先跑，_begin_session 备货里的 ensure_local_translator 在直播中再跑。"""
    p = reminder(w, before=before, downloading=downloading)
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
    assert "本场继续用" in z and "停止后自动下载。" in z and "keeps using" in e
    assert (LEAVES_ZH in z) is leaves and (LEAVES_EN in e) is leaves
    if leaves:
        assert z == SAID_ZH and e == SAID_EN
    assert "下好之前" not in z and "下好后自动换上" not in z


def test_start_while_download_runs_says_exactly_the_reminder(world):
    """下载正在跑时开播：只有「下好之前…下好后自动换上」那一句；备货走 in_progress，不再说。"""
    p = live_start(world, "google", downloading=True)
    (text,) = p.server.notices()
    assert zh(text).startswith("本机 Ollama 里还没有 Hy-MT2 7B。下好之前继续用Google 免费接口")
    assert "下好后自动换上" in zh(text) and getattr(p, "_pull_deferred", None) is None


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
        assert zh(out) == "本地翻译模型 Hy-MT2 7B 还没下载，停止后自动下载"
        assert en(out) == ("The local translation model Hy-MT2 7B isn’t downloaded yet. It downloads "
                           "automatically after monitoring stops.")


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
