"""记账出任何错都不许丢一句翻译、不许让程序起不来（app/usage_meter.py、translator._note_usage）。
这一批从五个方向钉住：note 抛错、import 坏、顶部不许 import、调用点不在函数外求值、坏过一次不再试。"""
import ast
import builtins
from pathlib import Path

import pytest

from app import comment_review as cr
from app import translator, usage_meter
from app.translator import CachedTranslator, ClaudeTranslator
from tests.helpers import run
from tests.test_claude_translator import RecordingSession, Resp, attach, message, text_block
from tests.test_comment_review import KEY, good, rows
from tests.test_comment_review import message as review_message

ROOT = Path(__file__).resolve().parent.parent
ENTRIES = [{"cid": "a", "masked": cr.mask("es una estafa"), "prev_masked": None, "hint": "", "flags": []},
           {"cid": "b", "masked": cr.mask("hola"), "prev_masked": None, "hint": "", "flags": []}]


def engine(monkeypatch, model=None):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test-key")
    monkeypatch.delenv("CLAUDE_TRANSLATE_MODEL", raising=False)
    return ClaudeTranslator(model=model) if model else ClaudeTranslator()


def translate_once(monkeypatch, model=None):
    tr = engine(monkeypatch, model)
    attach(tr, RecordingSession([Resp(200, message(text_block("你好")))]))
    return run(tr.translate("hola amigos", "zh-CN", source="es"))


def review_once():
    reviewer = cr.ClaudeReviewer(KEY)

    async def post(body):
        return 200, review_message(rows(good("1"), good("2", "friendly"))), None

    reviewer._post = post
    result = run(reviewer.review(ENTRIES))
    return result.outcome, result.valid, sorted((cid, v.label, v.evidence) for cid, v in result.items())


def block_usage_meter_import(monkeypatch):
    """让 `from . import usage_meter`（和 from app import usage_meter）抛 ImportError，返回记尝试次数的列表。
    包 builtins.__import__：from-import 每次都经过它，app 包上已经有 usage_meter 属性也一样。
    只设 sys.modules[...] = None 会假绿（包属性在，from . import 根本不查 sys.modules）。"""
    real = builtins.__import__
    tries = []

    def fake(name, globals=None, locals=None, fromlist=(), level=0):
        if "usage_meter" in (fromlist or ()) or name.endswith("usage_meter"):
            tries.append(name)
            raise ImportError("usage_meter is broken (test)")
        return real(name, globals, locals, fromlist, level)

    monkeypatch.setattr(builtins, "__import__", fake)
    with pytest.raises(ImportError):        # 自检：故障真的注入了，下面的绿才算数
        from app import usage_meter as _probe  # noqa: F401
    tries.clear()
    return tries


def boom_note(monkeypatch):
    calls = []

    def boom(*a, **k):
        calls.append(1)
        raise RuntimeError("note is broken (test)")

    monkeypatch.setattr(usage_meter, "note", boom)
    return calls


def test_a_note_that_raises_never_changes_the_translation(monkeypatch):
    baseline = [translate_once(monkeypatch), translate_once(monkeypatch, ClaudeTranslator.STRONG_MODEL)]
    calls = boom_note(monkeypatch)
    got = []
    for model in (None, ClaudeTranslator.STRONG_MODEL):
        monkeypatch.setattr(translator, "_USAGE_BROKEN", False)
        got.append(translate_once(monkeypatch, model))
    assert got == baseline == ["你好", "你好"]
    assert len(calls) == 2


def test_a_broken_import_never_changes_the_translation(monkeypatch):
    baseline = [translate_once(monkeypatch), translate_once(monkeypatch, ClaudeTranslator.STRONG_MODEL)]
    tries = block_usage_meter_import(monkeypatch)
    got = []
    for model in (None, ClaudeTranslator.STRONG_MODEL):
        monkeypatch.setattr(translator, "_USAGE_BROKEN", False)
        got.append(translate_once(monkeypatch, model))
    assert got == baseline
    assert len(tries) == 2


def test_a_note_that_raises_never_changes_the_comment_review(monkeypatch):
    before = review_once()
    calls = boom_note(monkeypatch)
    monkeypatch.setattr(translator, "_USAGE_BROKEN", False)
    after = review_once()
    assert after == before and before[0] == "ok"
    assert len(calls) == 1


def test_a_broken_import_never_changes_the_comment_review(monkeypatch):
    before = review_once()
    tries = block_usage_meter_import(monkeypatch)
    monkeypatch.setattr(translator, "_USAGE_BROKEN", False)
    after = review_once()
    assert after == before
    assert len(tries) == 1


def _toplevel_imports(tree):
    """不在任何函数里的 Import / ImportFrom 节点。"""
    found = []

    def walk(node, in_func):
        for child in ast.iter_child_nodes(node):
            inside = in_func or isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef))
            if not inside and isinstance(child, (ast.Import, ast.ImportFrom)):
                found.append(child)
            walk(child, inside)

    walk(tree, False)
    return found


def test_nothing_imports_usage_meter_at_module_level_and_global_comes_first():
    files = sorted((ROOT / "app").glob("*.py")) + [ROOT / "main.py"]
    for path in files:
        if path.name == "usage_meter.py":
            continue
        rel = path.relative_to(ROOT).as_posix()
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in _toplevel_imports(tree):
            names = [getattr(node, "module", None) or ""] + [a.name for a in node.names]
            assert not any("usage_meter" in n for n in names), (rel, node.lineno)
    tree = ast.parse((ROOT / "app/translator.py").read_text(encoding="utf-8"))
    (fn,) = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "_note_usage"]
    assert isinstance(fn.body[0], ast.Global) and fn.body[0].names == ["_USAGE_BROKEN"]


def _is_note_usage_call(call):
    if not isinstance(call, ast.Call):
        return False
    f = call.func
    return ((isinstance(f, ast.Name) and f.id == "_note_usage")
            or (isinstance(f, ast.Attribute) and f.attr == "_note_usage"))


def test_note_usage_gets_only_plain_names():
    counts = {}
    for path in sorted((ROOT / "app").glob("*.py")) + [ROOT / "main.py"]:
        rel = path.relative_to(ROOT).as_posix()
        tree = ast.parse(path.read_text(encoding="utf-8"))
        n = 0
        for call in ast.walk(tree):
            if not _is_note_usage_call(call):
                continue
            n += 1
            for arg in list(call.args) + [kw.value for kw in call.keywords]:
                ok = (isinstance(arg, (ast.Name, ast.Constant))
                      or (isinstance(arg, ast.Attribute) and isinstance(arg.value, ast.Name)))
                assert ok, (rel, call.lineno, ast.dump(arg))
        if n:
            counts[rel] = n
    assert counts == {"app/translator.py": 1, "app/comment_review.py": 1}


def test_a_cache_hit_is_not_counted(monkeypatch):
    a = object()
    usage_meter.open_book(a)
    inner = engine(monkeypatch)
    attach(inner, RecordingSession([Resp(200, message(text_block("你好")))]))
    cached = CachedTranslator(inner)
    first = run(cached.translate("hola amigos", "zh-CN", source="es"))
    second = run(cached.translate("hola amigos", "zh-CN", source="es"))
    assert first == second == "你好"
    assert usage_meter.summary(a) == {"claude_haiku": {"calls": 1, "in": 60, "out": 12}}


@pytest.mark.parametrize("status,headers", [(500, {}), (429, {"retry-after": "5"})], ids=["500", "429"])
def test_a_failed_request_is_not_counted(monkeypatch, status, headers):
    a = object()
    usage_meter.open_book(a)
    tr = engine(monkeypatch)
    attach(tr, RecordingSession([Resp(status, {}, headers=headers)]))
    assert run(tr.translate("hola amigos", "zh-CN", source="es")) is None
    assert usage_meter.summary(a) is None


def test_after_a_broken_import_it_stops_trying(monkeypatch):
    tries = block_usage_meter_import(monkeypatch)
    tr = engine(monkeypatch)
    attach(tr, RecordingSession([Resp(200, message(text_block("你好"))), Resp(200, message(text_block("你好")))]))
    first = run(tr.translate("hola amigos", "zh-CN", source="es"))
    second = run(tr.translate("buenas noches", "zh-CN", source="es"))
    assert first == second == "你好"
    assert len(tries) == 1
    assert translator._USAGE_BROKEN is True


def test_after_a_note_that_raises_it_stops_calling(monkeypatch):
    calls = boom_note(monkeypatch)
    tr = engine(monkeypatch)
    attach(tr, RecordingSession([Resp(200, message(text_block("你好"))), Resp(200, message(text_block("你好")))]))
    first = run(tr.translate("hola amigos", "zh-CN", source="es"))
    second = run(tr.translate("buenas noches", "zh-CN", source="es"))
    assert first == second == "你好"
    assert len(calls) == 1
    assert translator._USAGE_BROKEN is True


def test_comment_review_lands_in_its_own_bucket(monkeypatch):
    a = object()
    usage_meter.open_book(a)
    review_once()
    assert usage_meter.summary(a) == {"claude_review": {"calls": 1, "in": 1500, "out": 120}}


@pytest.mark.parametrize("payload", [None, [], "oops", 7], ids=["none", "list", "str", "int"])
def test_a_reply_that_is_not_a_dict_does_not_touch_the_translation(monkeypatch, payload):
    a = object()
    usage_meter.open_book(a)
    tr = engine(monkeypatch)
    attach(tr, RecordingSession([Resp(200, payload)]))
    assert run(tr.translate("hola amigos", "zh-CN", source="es")) is None
    assert tr.last_failure is None          # 没掉进 translate 的 except
    assert translator._USAGE_BROKEN is False
    assert usage_meter.summary(a) == {"claude_haiku": {"calls": 1}}
