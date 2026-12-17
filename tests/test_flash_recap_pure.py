"""app/flash_recap.py 是纯逻辑（模块说明里写明了）：不碰密钥、不做 IO、不打印、不发控制指令。

它折的是闪购助手的状态，和「替人按按钮」只隔着一次 import（post_control）。这条按源码查，免得以后顺手 import 进来一个会动手的东西。
新的 import 要加，先想清楚它是不是纯的，再把名字加进 ALLOWED_IMPORTS。
"""
import ast
from pathlib import Path

SRC = Path(__file__).resolve().parent.parent / "app" / "flash_recap.py"
ALLOWED_IMPORTS = {"datetime", "math", "collections", "typing", "dataclasses", "__future__"}
FORBIDDEN_CALLS = {"print", "open", "input", "exec", "eval", "__import__", "getenv", "system", "popen"}
FORBIDDEN_NAMES = {"environ", "post_control", "subprocess", "socket", "urllib", "requests", "aiohttp", "asyncio"}


def _tree():
    return ast.parse(SRC.read_text(encoding="utf-8"))


def test_flash_recap_只引入纯逻辑的模块():
    imported = set()
    for node in ast.walk(_tree()):
        if isinstance(node, ast.Import):
            imported |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom):
            imported.add((node.module or "").split(".")[0] if node.level == 0 else "." * node.level)
    assert "datetime" in imported, "没读到 import，检查本身坏了"
    extra = imported - ALLOWED_IMPORTS
    assert not extra, "app/flash_recap.py 引入了不在白名单里的模块 {}：它要保持纯逻辑（不 import post_control、不做 IO）".format(sorted(extra))


def test_flash_recap_不打印_不开文件_不读环境变量_不碰控制():
    bad = []
    for node in ast.walk(_tree()):
        if isinstance(node, ast.Call):
            f = node.func
            name = f.id if isinstance(f, ast.Name) else f.attr if isinstance(f, ast.Attribute) else ""
            if name in FORBIDDEN_CALLS:
                bad.append("第 {} 行调用 {}()".format(node.lineno, name))
        if isinstance(node, ast.Name) and node.id in FORBIDDEN_NAMES:
            bad.append("第 {} 行用到 {}".format(node.lineno, node.id))
        if isinstance(node, ast.Attribute) and node.attr in FORBIDDEN_NAMES:
            bad.append("第 {} 行用到 .{}".format(node.lineno, node.attr))
    assert not bad, "app/flash_recap.py 要保持纯逻辑，但：\n" + "\n".join(bad)
