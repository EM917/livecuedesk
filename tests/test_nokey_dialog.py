"""命令行指定了要密钥的引擎、又没有密钥：启动弹框整段中英逐字钉住。

外壳在 main.py，第一句是 app/translator.py 抛出来的，两头拼起来才是弹框上的字。
main.py 不能 import（一 import 就换解释器），从语法树里取出接 RuntimeError 的那一段来跑。"""
import ast
from pathlib import Path
from types import SimpleNamespace

import pytest

from app import i18n, translator
from app.i18n import L, of, render

MAIN = Path(__file__).resolve().parent.parent / "main.py"


def _handler():
    """main.py 里「建管线」那个 try 接 RuntimeError 的一段。"""
    found = [h for t in ast.walk(ast.parse(MAIN.read_text(encoding="utf-8"))) if isinstance(t, ast.Try)
             and any(isinstance(n, ast.Call) and getattr(n.func, "id", None) == "Pipeline"
                     for s in t.body for n in ast.walk(s))
             for h in t.handlers if getattr(h.type, "id", None) == "RuntimeError"]
    assert len(found) == 1
    return found[0]


def _dialog(engine, exc):
    said, codes, logged = [], [], []

    def fail_alert(message, detail=None, log=None):
        said.append(message)
        logged.append(log)

    scope = {"exc": exc, "args": SimpleNamespace(translator=engine), "state": {}, "L": L, "of": of,
             "_fail_alert": fail_alert, "sys": SimpleNamespace(exit=codes.append)}
    exec(compile(ast.Module(body=_handler().body, type_ignores=[]), str(MAIN), "exec"), scope)
    assert codes == [1] and scope["state"] == {"failed": True} and len(said) == 1
    return said[0], logged


@pytest.mark.parametrize("engine,cls,zh,english", [
    ("deepl", translator.DeepLTranslator, "未配置 DeepL 密钥。", "No DeepL API key."),
    ("claude", translator.ClaudeTranslator, "未配置 Claude 密钥。", "No Claude API key."),
    ("openai", translator.OpenAITranslator, "未配置接口密钥。", "No OpenAI-compatible API key.")])
def test_the_missing_key_dialog_reads_whole_in_both_languages(monkeypatch, engine, cls, zh, english):
    monkeypatch.setattr(translator, "api_key", lambda name: None)
    with pytest.raises(RuntimeError) as info:
        cls()
    text, logged = _dialog(engine, info.value)
    # 终端照旧打改短以前的原句
    assert logged == ["还没有填 {} 密钥——在「字幕 > 翻译引擎」里填一次即可".format(
        {"deepl": "DeepL", "claude": "Claude", "openai": "OpenAI"}[engine])]
    assert str(text) == ("无法启动\n\n" + zh +
                         "\n去掉 --translator 参数后重新启动，在「字幕 > 翻译引擎」中填写。")
    assert render(text, i18n.EN) == ("Can’t start\n\n" + english +
                        "\nStart again without --translator, then enter the key in Captions > Translation Engine.")
