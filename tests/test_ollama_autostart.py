"""选了本地引擎、Ollama 装了没跑：程序要自己把它起起来，并把自检刷绿。
实录（2026-09-10）：brew 装的 Ollama + 引擎选 hymt2，自检一直红着「Ollama 没在运行」，
每句翻译 0.8 毫秒失败——两处原因：显式引擎被当成「别自作主张」直接跳过；
双击 .app 启动时 PATH 里没有 /opt/homebrew/bin，which 找不到 ollama。"""
import asyncio
import sys
from types import SimpleNamespace

import pytest

from app import i18n, localmodel, pipeline as pipeline_mod, translator
from app.pipeline import Pipeline
from tests.helpers import run


class StubServer:
    def __init__(self):
        self.config = {}
        self.statuses = []
        self.broadcasts = []

    async def status(self, state, detail="", command=None):
        self.statuses.append((state, detail))

    async def broadcast(self, msg):
        self.broadcasts.append(msg)


@pytest.fixture
def world(monkeypatch, tmp_path):
    from app import settings
    monkeypatch.setattr(settings, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setenv("HF_HOME", str(tmp_path))
    args = SimpleNamespace(cookies=None, target="zh-CN", translator="none", source=None,
                           beam=5, context=False, asr_temperature=None, glossary=None,
                           backend="auto", model=None, device="auto", compute_type="auto",
                           denoise="off")
    p = Pipeline(args, StubServer())
    calls = {"start": 0, "pull": [], "selfcheck": 0, "create": [], "publish": 0}
    state = {"running": False, "installed": True, "has_small": True, "has_large": False,
             "has_gemma": False}

    async def is_running(timeout=2):
        return state["running"]

    async def start(timeout=25):
        calls["start"] += 1
        state["running"] = True
        return True

    async def pull(model, on_progress=None):
        calls["pull"].append(model)
        return True

    async def run_selfcheck():
        calls["selfcheck"] += 1

    async def publish_engine():
        calls["publish"] += 1

    monkeypatch.setattr(localmodel, "is_running", is_running)
    monkeypatch.setattr(localmodel, "is_installed", lambda: state["installed"])
    monkeypatch.setattr(localmodel, "start", start)
    monkeypatch.setattr(localmodel, "pull", pull)
    # /api/tags 按生成时真正用的名字列出已有模型：要不要下载按名字精确判断
    monkeypatch.setattr(translator, "_ollama_models_or_none", lambda: [
        m for m, key in ((translator.HYMT2_SMALL, "has_small"),
                         (translator.HYMT2_LARGE, "has_large"),
                         ("translategemma:4b", "has_gemma")) if state[key]])
    monkeypatch.setattr(pipeline_mod, "create_translator",
                        lambda name: calls["create"].append(name) or object())
    monkeypatch.setattr(p, "run_selfcheck", run_selfcheck)
    monkeypatch.setattr(p, "_publish_engine", publish_engine)
    return p, calls, state


def test_explicit_local_engine_starts_ollama_and_rechecks(world):
    p, calls, state = world
    p.args.translator = "hymt2"
    before = p.translator
    run(p.ensure_local_translator())
    assert calls["start"] == 1                 # 以前这里直接 return，Ollama 永远起不来
    assert calls["pull"] == []                 # 模型已经有了
    assert calls["selfcheck"] == 1             # 红条要刷掉
    assert p.translator is before              # 显式引擎的对象不动，Ollama 起来就能用


def test_auto_engine_switches_off_google_once_ollama_is_up(world):
    p, calls, state = world
    p.args.translator = "auto"
    run(p.ensure_local_translator())
    assert calls["start"] == 1
    assert calls["create"] == ["auto"]          # 启动时落到 Google 的要换回本地
    assert calls["publish"] == 1 and calls["selfcheck"] == 1


class Named:
    """只有引擎名的翻译器；wrapped=True 时像 CachedTranslator 那样把名字放在 inner 上（外层没有 name）。"""

    def __init__(self, name, wrapped=False):
        if wrapped:
            self.inner = SimpleNamespace(name=name)
        else:
            self.name = name


def rebuild_auto(monkeypatch, world, before, after, wrapped=False):
    """「自动」+ 正在用 before、服务被重新拉起后重选出 after；返回提示相关的各处记录。"""
    p, calls, state = world
    p.args.translator = "auto"
    p.args.translator_note = None
    p.translator = Named(before, wrapped)
    new = Named(after)
    monkeypatch.setattr(pipeline_mod, "create_translator",
                        lambda name: calls["create"].append(name) or new)
    run(p.ensure_local_translator())
    assert p.translator is new                      # 不管提不提示，翻译器都换好了
    assert calls["publish"] == 1 and calls["selfcheck"] == 1
    sent = p.server.broadcasts
    return (p, [m for m in sent if m.get("type") == "notice"],
            [m for m in sent if m.get("type") == "incident"])


def test_auto_going_from_local_to_google_says_so(monkeypatch, world):
    """本地模型中途用不了、「自动」改走 Google：字幕开始发给 Google，要明说（同 DeepL 额度用完那一支）。"""
    p, notices, incidents = rebuild_auto(monkeypatch, world, "hymt2", "google")
    assert len(notices) == 1 and "发送给 Google" in notices[0]["text"]
    assert "Captions are now sent to Google" in i18n.render(notices[0]["text"], i18n.EN)
    (inc,) = incidents
    assert inc["id"] == Pipeline.GOOGLE_FALLBACK_INCIDENT and inc["level"] == "warn"
    assert inc["text"] == notices[0]["text"] == p.args.translator_note


def test_auto_going_from_wrapped_local_to_google_says_so(monkeypatch, world):
    """翻译器外面套着缓存层（name 只在 inner 上）也认得出之前是本地。"""
    _, notices, incidents = rebuild_auto(monkeypatch, world, "gemma", "google", wrapped=True)
    assert len(notices) == 1 and len(incidents) == 1


@pytest.mark.parametrize("before, after", [("hymt2", "hymt2"), ("google", "google"),
                                           ("google", "hymt2")])
def test_auto_only_speaks_when_local_became_google(monkeypatch, world, before, after):
    """之前是 Google（开播时就落在 Google，或改回本地）、或本地换本地：不发、不挂、不写说明。"""
    p, notices, incidents = rebuild_auto(monkeypatch, world, before, after)
    assert notices == [] and incidents == [] and p.args.translator_note is None


def test_auto_going_back_to_local_takes_the_google_notice_down(monkeypatch, world):
    """原来挂着「改发 Google」：重选出本地时 _publish_engine 末尾会撤（这里用真的 _publish_engine）。"""
    p, calls, state = world
    key = Pipeline.GOOGLE_FALLBACK_INCIDENT
    p.args.translator = "auto"
    p.translator = Named("google")
    p.server.config["incidents"] = {key: {"id": key, "level": "warn", "text": "x"}}
    monkeypatch.setattr(pipeline_mod, "create_translator", lambda name: Named("hymt2"))
    monkeypatch.delattr(p, "_publish_engine")       # 去掉 world 里的桩，走真的
    run(p.ensure_local_translator())
    assert p.translator.name == "hymt2"
    assert [m for m in p.server.broadcasts if m.get("type") == "notice"] == []
    clears = [m for m in p.server.broadcasts
              if m.get("type") == "incident" and m["id"] == key]
    assert [m["level"] for m in clears] == ["clear"]


def test_a_failing_notice_does_not_stop_the_engine_switch(monkeypatch, world):
    """发 notice、挂提示条这几步抛错：翻译器照样换成新的，_publish_engine 照样走到。"""
    p, calls, state = world

    async def broken(*a, **k):
        raise RuntimeError("boom")

    p.args.translator = "auto"
    p.translator = Named("hymt2")
    new = Named("google")
    monkeypatch.setattr(pipeline_mod, "create_translator", lambda name: new)
    monkeypatch.setattr(p.server, "broadcast", broken)
    monkeypatch.setattr(p, "_incident", broken)
    run(p.ensure_local_translator())
    assert p.translator is new
    assert calls["publish"] == 1 and calls["selfcheck"] == 1


def test_explicit_engine_pulls_the_model_it_needs(world):
    p, calls, state = world
    p.args.translator = "hymt2-7b"
    state["running"] = True
    run(p.ensure_local_translator())
    assert calls["start"] == 0
    assert calls["pull"] == [translator.HYMT2_LARGE]
    assert calls["create"] == []               # 显式引擎不重建
    assert calls["selfcheck"] == 1


def test_cloud_engines_never_touch_ollama(world):
    p, calls, state = world
    p.args.translator = "deepl"
    run(p.ensure_local_translator())
    assert calls["start"] == 0 and calls["pull"] == [] and calls["selfcheck"] == 0


def test_nothing_to_do_when_ollama_is_up_and_the_model_is_there(world):
    p, calls, state = world
    p.args.translator = "hymt2"
    state["running"] = True
    run(p.ensure_local_translator())
    assert calls["start"] == 0 and calls["pull"] == [] and calls["selfcheck"] == 0


def test_provisioning_waits_for_the_startup_selfcheck_before_rechecking(world):
    """启动自检和备模型并行跑；重查必须排在它后面，否则先出的绿结果会被后到的红结果盖掉。"""
    p, calls, state = world
    p.args.translator = "hymt2"
    order = []

    async def slow_startup_check():
        await asyncio.sleep(0.05)
        order.append("startup")

    async def recheck():
        order.append("recheck")

    async def scenario():
        p._selfcheck_task = asyncio.ensure_future(slow_startup_check())
        p.run_selfcheck = recheck
        await p.ensure_local_translator()

    run(scenario())
    assert order == ["startup", "recheck"]


def test_find_binary_looks_past_a_gui_launch_path(tmp_path, monkeypatch):
    """双击 .app 启动时 PATH 只有 /usr/bin:/bin，brew 装的 ollama 不在里面。"""
    import shutil as _sh
    monkeypatch.setattr(_sh, "which", lambda name: None)
    monkeypatch.setattr(sys, "platform", "darwin")
    brew = tmp_path / "opt" / "homebrew" / "bin"
    brew.mkdir(parents=True)
    (brew / "ollama").write_text("x")
    monkeypatch.setattr(localmodel, "_KNOWN_BIN_DIRS", {"darwin": (str(brew),)})
    monkeypatch.setattr(localmodel, "_MAC_APP_DIRS", ())
    assert localmodel.find_binary() == str(brew / "ollama")
    assert localmodel.is_installed() is True


# ---- 开播 / 翻译失败时的自愈 ----

def test_heal_starts_provisioning_once_when_ollama_is_down(world):
    p, calls, state = world
    p.args.translator = "hymt2"
    p.translator = SimpleNamespace(name="hymt2")
    kicked = []

    async def provision_then_check():
        kicked.append(1)

    p._provision_then_check = provision_then_check

    async def scenario():
        await p._heal_local_engine()
        await p._heal_local_engine()          # 冷却期内不重复
        await asyncio.sleep(0)
        await p._provision_task

    run(scenario())
    assert kicked == [1]
    notices = [m for m in p.server.broadcasts if m.get("type") == "notice"]
    assert notices and "正在自动启动" in notices[0]["text"]


def test_heal_does_nothing_when_ollama_is_up_or_engine_is_cloud(world):
    p, calls, state = world
    p.args.translator = "hymt2"
    p.translator = SimpleNamespace(name="hymt2")
    state["running"] = True
    run(p._heal_local_engine())
    assert p._provision_task is None
    state["running"] = False
    p.args.translator = "deepl"
    p.translator = SimpleNamespace(name="deepl")
    run(p._heal_local_engine())
    assert p._provision_task is None and p.server.broadcasts == []


def test_a_failed_translation_kicks_the_heal(world):
    p, calls, state = world
    healed = []

    async def heal():
        healed.append(1)

    async def translate(text, target, source="auto", glossary=None):
        return None                            # Ollama 不通时就是这样：立刻 None

    p._heal_local_engine = heal
    p.translator = SimpleNamespace(name="hymt2", translate=translate)

    async def scenario():
        await p._translate_and_update({"id": 1, "text": "hola", "lang": "es",
                                       "target": "zh-CN", "audio_end_ts": 0.0})
        await asyncio.sleep(0)

    run(scenario())
    assert healed == [1]


def test_starting_a_stream_kicks_the_heal(world, monkeypatch):
    p, calls, state = world
    healed = []

    async def heal():
        healed.append(1)

    async def run_stream(url):
        return None

    p._heal_local_engine = heal
    monkeypatch.setattr(p, "_run_stream", run_stream)

    async def scenario():
        await p.start_stream("https://www.tiktok.com/@x/live")
        await asyncio.sleep(0)

    run(scenario())
    assert healed == [1]
