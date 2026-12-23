"""闪购控制「钱」那一组的后端保护：开始、继续这条路（_flash_control_run）补齐停止那条路
已有的用例，再钉几件只在注释里写着的事。

和 test_pipeline_flash.py 一样：POST 换成记账的假的（或本机临时端口上的假闪购助手），密钥是假值，绝不碰真的 9334；
要看「有没有往网上发」的地方，aiohttp 的 ClientSession 整个换成只记账、一律回「连不上」的替身，一个字节都不出本机。
"""
import ast
import asyncio
import copy
import json
import re
import stat
import sys
from pathlib import Path

import aiohttp
import pytest

from app import action_log
from app import flash_sale as fs
from app.action_log import ActionLog
from tests.test_flash_sale_control import fake_helper, post_to, replying
from tests.test_flash_sale_http import fetch_from, json_handler
from tests.test_pipeline_flash import (ACCEPTED, FAKE_TOKEN, LEAKS, NAMES, FakePost, FakeToken, apoll,
                                       control_pipeline, controls, held_pipeline, out_lines, paused_doc, poll, press,
                                       results, sample, tap)

ROOT = Path(__file__).resolve().parent.parent
BASE = "http://127.0.0.1:9"          # tests/conftest.py 换上的没人听的控制地址：Pipeline 构造时取到的就是它
CMD_RE = re.compile(r"tlt-[0-9]{8}-[0-9]{6}-[0-9a-f]{4}")
MIB = 1024 * 1024
ACTIONS = ("start", "stop", "resume")


@pytest.fixture(autouse=True)
def start_gate_open(monkeypatch):
    monkeypatch.setattr(fs, "START_ENABLED", True)


@pytest.fixture(autouse=True)
def record_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("TLT_ACTION_LOG_DIR", str(tmp_path / "rec"))


def status_for(action, version="0.11.3"):
    """发这个动作之前轮询该读到的那一份 /status（0.11.3：请求体里带编号）。"""
    doc = copy.deepcopy(paused_doc("user_interaction") if action == "resume" else sample("idle"))
    doc["app_version"] = version
    return doc


def record_text(tmp_path):
    """本机动作记录的全部文字（没有记录文件就是空串）。"""
    return "".join(path.read_text(encoding="ascii") for path in sorted((tmp_path / "rec").glob("actions-*.jsonl")))


def record_rows(tmp_path):
    return [json.loads(line) for line in record_text(tmp_path).splitlines()]


# ---- 一个只记账的 ClientSession --------------------------------------------------------------------

class _Refuse:
    async def __aenter__(self):
        raise ConnectionRefusedError("spy")

    async def __aexit__(self, *exc):
        return False


class NetSpy:
    """替掉 aiohttp.ClientSession：记下每一次 (方法, 地址) 和每个 session 的超时设置，一律回「连不上」。
    ClientSession 上除 get、post 以外的任何别的发请求的办法（put、request……）一碰就记下、抛 AttributeError。"""

    def __init__(self):
        self.calls = []
        self.timeouts = []
        self.other = []
        spy = self

        class Session:
            def __init__(self, *args, **kwargs):
                spy.timeouts.append(kwargs.get("timeout"))

            async def __aenter__(self):
                return self

            async def __aexit__(self, *exc):
                return False

            def get(self, url, **kwargs):
                spy.calls.append(("GET", url))
                return _Refuse()

            def post(self, url, **kwargs):
                spy.calls.append(("POST", url))
                return _Refuse()

            def __getattr__(self, name):
                spy.other.append(name)
                raise AttributeError(name)

        self.session = Session


@pytest.fixture
def net_spy(monkeypatch):
    spy = NetSpy()
    monkeypatch.setattr(aiohttp, "ClientSession", spy.session)
    return spy


# ---- 后端：能往闪购控制地址发请求的路只有开始、停止、继续 -----------------------------------------

def _scan(source):
    """一份源码里「真的在用」的名字和字符串常量（不算注释、文档串）：(名字集合, 字符串列表, 调用 → 所在函数)。"""
    tree = ast.parse(source)
    docstrings = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            first = node.body[0] if node.body else None
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant) and isinstance(first.value.value, str):
                docstrings.add(id(first.value))
    names, strings, calls = set(), [], []

    def walk(node, func):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            func = node.name
            names.add(node.name)
        if isinstance(node, ast.Name):
            names.add(node.id)
        elif isinstance(node, ast.Attribute):
            names.add(node.attr)
        elif isinstance(node, ast.alias):
            names.add(node.name.split(".")[-1])
        elif isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in docstrings:
            strings.append(node.value)
        elif isinstance(node, ast.Call):
            callee = node.func.attr if isinstance(node.func, ast.Attribute) else getattr(node.func, "id", None)
            first = node.args[0] if node.args else None
            arg = first.value if isinstance(first, ast.Constant) else getattr(first, "id", None)
            calls.append((callee, func, arg))
        for child in ast.iter_child_nodes(node):
            walk(child, func)

    walk(tree, None)
    return names, strings, calls


def _app_sources():
    paths = sorted((ROOT / "app").rglob("*.py")) + [ROOT / "main.py"]
    return {path.relative_to(ROOT).as_posix(): path.read_text(encoding="utf-8") for path in paths}


CONTROL_NAMES = ("post_control", "control_url", "CONTROL_BASE", "_flash_post", "_flash_ctl_base")
# 谁可以在代码里提到它们：flash_sale.py 定义前三个，pipeline_flash.py 用（_flash_post、_flash_ctl_base 是 Pipeline 上存着它们的属性）
ALLOWED = {"app/flash_sale.py": {"post_control", "control_url", "CONTROL_BASE"},
           "app/pipeline_flash.py": {"post_control", "CONTROL_BASE", "_flash_post", "_flash_ctl_base"}}


def test_only_the_flash_modules_can_reach_the_control_address_and_only_with_three_actions():
    """字样检查，挡不住存心绕的（比如拼字符串、动态 getattr）；「发出去的只有三条路」的行为那一半在下一条。
    app/ 和 main.py 里：控制地址（post_control、control_url、CONTROL_BASE，以及 Pipeline 上存着它们的 _flash_post、
    _flash_ctl_base）只有 flash_sale.py 和 pipeline_flash.py 在代码里用；代码里的字符串常量只有 flash_sale.py 提到 9334；
    flash_sale.py 里只有 post_control 一个函数发 POST；pipeline_flash.py 里调 _flash_post 的只有停止（写死 "stop"）
    和 _flash_control_run（开始、继续，动作是 _flash_control 白名单过后传进来的）。"""
    sources = _app_sources()
    assert "app/pipeline_flash.py" in sources and "main.py" in sources and len(sources) > 40
    seen_in = {}
    for rel, source in sources.items():
        names, strings, calls = _scan(source)
        mentioned = {name for name in CONTROL_NAMES if name in names}
        assert mentioned <= ALLOWED.get(rel, set()), (rel, sorted(mentioned - ALLOWED.get(rel, set())))
        seen_in[rel] = mentioned
        if rel != "app/flash_sale.py":
            assert not any("9334" in text for text in strings), rel
    # 防空转：这几个文件真的提到了它们（不然上面的断言对着空集合恒成立）
    assert seen_in["app/flash_sale.py"] == ALLOWED["app/flash_sale.py"]
    assert seen_in["app/pipeline_flash.py"] == ALLOWED["app/pipeline_flash.py"]
    _, _, sale_calls = _scan(sources["app/flash_sale.py"])
    assert {func for callee, func, _ in sale_calls if callee == "post"} == {"post_control"}
    _, _, flash_calls = _scan(sources["app/pipeline_flash.py"])
    assert {(func, arg) for callee, func, arg in flash_calls if callee == "_flash_post"} == {
        ("_flash_stop_attempt", "stop"), ("_flash_control_run", "action")}


def _int_constants(source):
    """一份源码里所有的整数常量（ast 的 Constant，不含布尔）。"""
    return {node.value for node in ast.walk(ast.parse(source))
            if isinstance(node, ast.Constant) and type(node.value) is int}


def test_no_module_writes_the_helpers_port_as_a_number():
    """字样检查：app/ 下所有 .py 和 main.py（连 flash_sale.py 也算）里不许有整数常量 9333、9334（闪购助手的两个本机端口）。
    只查字符串查不到 `HELPER_PORT = 9334` 再拼成 f-string 地址的写法，这条挡的就是这种。"""
    assert _int_constants("PORT = 9334\nx = f'http://127.0.0.1:{PORT}/approve'") == {9334}      # 防空转：这把扫描找得到
    sources = _app_sources()
    assert any("9334" in text for text in _scan(sources["app/flash_sale.py"])[1])                # 防空转：flash_sale.py 里确实提到它
    for rel, source in sources.items():
        assert not {9333, 9334} & _int_constants(source), rel


SESSION_REQUEST_METHODS = {"get", "post", "put", "patch", "delete", "head", "options", "request", "ws_connect"}


def _session_requests(source):
    """字样检查：一份源码里「发请求」的写法，返回 {(所在函数, 方法名)}。认两种：aiohttp.ClientSession(...) 绑出来的名字
    （`as session` 或 `session = ...`）上调 get、post、put、patch、delete、head、options、request、ws_connect；
    以及直接的 aiohttp.request(...)（记成方法名 aiohttp.request）。"""
    tree = ast.parse(source)
    found = set()

    def is_session_call(node):
        func = node.func if isinstance(node, ast.Call) else None
        return ((isinstance(func, ast.Attribute) and func.attr == "ClientSession")
                or (isinstance(func, ast.Name) and func.id == "ClientSession"))      # 含 from aiohttp import ClientSession

    def walk(node, func, sessions):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            func, sessions = node.name, set()
        if isinstance(node, (ast.With, ast.AsyncWith)):
            for item in node.items:
                if is_session_call(item.context_expr) and isinstance(item.optional_vars, ast.Name):
                    sessions.add(item.optional_vars.id)
        elif isinstance(node, ast.Assign) and is_session_call(node.value):
            sessions.update(t.id for t in node.targets if isinstance(t, ast.Name))
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            owner = node.func.value
            if isinstance(owner, ast.Name) and owner.id in sessions and node.func.attr in SESSION_REQUEST_METHODS:
                found.add((func, node.func.attr))
            elif is_session_call(owner) and node.func.attr in SESSION_REQUEST_METHODS:
                found.add((func, node.func.attr))
            elif isinstance(owner, ast.Name) and owner.id == "aiohttp" and node.func.attr == "request":
                found.add((func, "aiohttp.request"))
        for child in ast.iter_child_nodes(node):
            walk(child, func, sessions)

    walk(tree, None, set())
    return found


def test_flash_sale_sends_requests_only_from_fetch_status_and_post_control():
    """字样检查，挡不住存心绕的（比如拿 STATUS_URL 改写成别的地址）：app/flash_sale.py 里发网络请求的写法不管叫
    post、request、put、patch、delete、ws_connect 还是 get，也不管是会话上的还是 aiohttp.request，只有两处：
    fetch_status 的 GET 和 post_control 的 POST。新加一个函数用 session.request("POST", CONTROL_BASE + ...) 发请求，这条就红。"""
    probe = ("import aiohttp\n"
             "async def a(u):\n    async with aiohttp.ClientSession() as s:\n        s.request('POST', u)\n"
             "async def b(u):\n    s = aiohttp.ClientSession()\n    s.put(u)\n    aiohttp.request('GET', u)\n"
             "async def c(u, d):\n    d.get(u)\n"
             "async def e(u):\n    async with ClientSession() as t:\n        t.delete(u)\n")
    assert _session_requests(probe) == {("a", "request"), ("b", "put"), ("b", "aiohttp.request"), ("e", "delete")}   # 防空转：这把扫描认得出
    sources = _app_sources()
    assert _session_requests(sources["app/flash_sale.py"]) == {("fetch_status", "get"), ("post_control", "post")}


def test_pipeline_flash_sends_no_requests_of_its_own():
    """字样检查：app/pipeline_flash.py 手里拿着闪购控制地址（`_flash_ctl_base`），它只许把地址交给 `_flash_post`
    （也就是 flash_sale.post_control）去发，自己不许发请求：不能拿它拼上 "/approve" 之类再用 aiohttp 会话或
    aiohttp.request 发出去。这条只认 aiohttp 会话和 aiohttp.request；用 urllib 之类别的库发、用别处传进来的会话发，
    由紧跟着的 test_pipeline_flash_hands_the_control_address_only_to_flash_post（看「地址去哪了」）挡。两条都是字样检查，
    挡不住 `getattr(self, "_flash_ctl_base")` 这种拿字符串取的。「调 `_flash_post` 的只有停止和开始/继续」由
    test_only_the_flash_modules_can_reach_the_control_address_and_only_with_three_actions 钉着。"""
    via_session = ("import aiohttp\n"
                   "class Pipeline:\n"
                   "    async def sneaky(self):\n"
                   "        async with aiohttp.ClientSession() as s:\n"
                   "            await s.post(self._flash_ctl_base + '/approve')\n")
    via_request = ("import aiohttp\n"
                   "class Pipeline:\n"
                   "    async def sneaky(self):\n"
                   "        await aiohttp.request('POST', self._flash_ctl_base + '/approve')\n")
    assert _session_requests(via_session) == {("sneaky", "post")}                    # 防空转：这把扫描认得出会话上的 POST
    assert _session_requests(via_request) == {("sneaky", "aiohttp.request")}         # 防空转：也认得出 aiohttp.request
    assert _session_requests(_app_sources()["app/pipeline_flash.py"]) == set()


FLASH_ADDRESS_NAMES = ("_flash_ctl_base", "CONTROL_BASE")


def _control_address_scan(source):
    """字样检查：pipeline_flash.py 里「闪购控制地址」（`_flash_ctl_base`、`CONTROL_BASE`）出现的每个地方。
    只放行两类：`_init_flash_sale` 里那句 `self._flash_ctl_base = flash_sale.CONTROL_BASE`；以及 `self._flash_post(...)`
    的参数本身就是 `self._flash_ctl_base`（位置参数、关键字参数都行；拼成 `self._flash_ctl_base + "/x"` 的不行）。
    认三种写法：属性（self._flash_ctl_base、flash_sale.CONTROL_BASE）、名字（`from … import CONTROL_BASE` 之后直接用，
    含 `as` 别名）、import 语句里的名字本身（import 算违规）。所在函数是语法树里最近的 def，在最外层记 MODULE_LEVEL。
    返回 (总出现次数, 违规 [(名字, 所在函数, 行号)] 排序列表, 放行的赋值句数, 放行的 _flash_post 参数个数)。"""
    tree = ast.parse(source)
    names = set(FLASH_ADDRESS_NAMES)
    for node in ast.walk(tree):
        if isinstance(node, ast.alias) and node.name in FLASH_ADDRESS_NAMES and node.asname:
            names.add(node.asname)

    def is_self_attr(node, attr):
        return isinstance(node, ast.Attribute) and node.attr == attr and isinstance(node.value, ast.Name) \
            and node.value.id == "self"

    allowed, assigns, post_args = set(), [0], [0]
    seen = []                                           # [(节点id, 名字, 所在函数, 行号)]

    def walk(node, func):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            func = node.name
        if isinstance(node, ast.Assign) and func == "_init_flash_sale" and len(node.targets) == 1 \
                and is_self_attr(node.targets[0], "_flash_ctl_base") \
                and isinstance(node.value, ast.Attribute) and node.value.attr == "CONTROL_BASE" \
                and isinstance(node.value.value, ast.Name) and node.value.value.id == "flash_sale":
            allowed.update((id(node.targets[0]), id(node.value)))
            assigns[0] += 1
        elif isinstance(node, ast.Call) and is_self_attr(node.func, "_flash_post"):
            for arg in list(node.args) + [kw.value for kw in node.keywords]:
                if is_self_attr(arg, "_flash_ctl_base"):
                    allowed.add(id(arg))
                    post_args[0] += 1
        if isinstance(node, ast.Attribute) and node.attr in names:
            seen.append((id(node), node.attr, func, node.lineno))
        elif isinstance(node, ast.Name) and node.id in names:
            seen.append((id(node), node.id, func, node.lineno))
        elif isinstance(node, ast.alias) and node.name in FLASH_ADDRESS_NAMES:
            seen.append((id(node), node.name, func, node.lineno if hasattr(node, "lineno") else 0))
        elif isinstance(node, ast.alias) and node.asname in names:
            seen.append((id(node), node.asname, func, node.lineno if hasattr(node, "lineno") else 0))
        for child in ast.iter_child_nodes(node):
            walk(child, func if func else MODULE_LEVEL)

    walk(tree, MODULE_LEVEL)
    stray = sorted((name, func, line) for nid, name, func, line in seen if nid not in allowed)
    return len(seen), stray, assigns[0], post_args[0]


def _stray_control_address(source):
    """返回 (控制地址总出现次数, 不在放行处的违规 [(名字, 所在函数, 行号)] 排序列表)。放行规则见 _control_address_scan。"""
    total, stray, _, _ = _control_address_scan(source)
    return total, stray


LEGIT_PIPELINE = ("class Pipeline:\n"
                  "    def _init_flash_sale(self):\n"
                  "        self._flash_ctl_base = flash_sale.CONTROL_BASE\n"
                  "    async def stop(self, t):\n"
                  "        return await self._flash_post('stop', t, self._flash_ctl_base)\n"
                  "    async def go(self, t):\n"
                  "        return await self._flash_post('go', t, base=self._flash_ctl_base)\n")


def test_pipeline_flash_hands_the_control_address_only_to_flash_post():
    """字样检查：app/pipeline_flash.py 拿着闪购控制地址（`_flash_ctl_base`，来自 flash_sale.CONTROL_BASE），
    只许交给 `_flash_post` 去发。这条不看「用什么发」，看「地址去哪了」：这两个名字只许出现在 `_init_flash_sale`
    里那句赋值，和 `self._flash_post(...)` 的参数本身；存到别的属性、传给别的函数、拼上 "/approve" 再发、
    别处重新赋值、`from … import CONTROL_BASE` 直接引入，不管用 aiohttp、urllib 还是别处传来的会话发，都红。
    和上一条一样是字样检查，挡不住 `getattr(self, "_flash_ctl_base")` 这种拿字符串取的。"""
    total, stray, assigns, post_args = _control_address_scan(LEGIT_PIPELINE)
    assert (total, stray, assigns, post_args) == (4, [], 1, 2)      # 防空转：合法写法认得出、不误报

    base = LEGIT_PIPELINE.count("\n")
    ADDR = "self._flash_ctl_base"
    cases = {                                                         # 名字：(追加的方法体, [(违规名字, 体内第几行)])
        "q1": (["async with aiohttp.ClientSession() as s:", f"    await s.post({ADDR} + '/approve')"],
               [("_flash_ctl_base", 2)]),
        "q2": ([f"await aiohttp.request('POST', {ADDR} + '/approve')"], [("_flash_ctl_base", 1)]),
        "q3": ([f"urlopen(Request({ADDR} + '/approve', method='POST'))"], [("_flash_ctl_base", 1)]),
        "q4": ([f"await self.some_session.post({ADDR} + '/approve')"], [("_flash_ctl_base", 1)]),
        "q5": (["from aiohttp import ClientSession", "async with ClientSession() as s:",
                f"    await s.post({ADDR} + '/approve')"], [("_flash_ctl_base", 3)]),
        "q6": (["s = aiohttp.ClientSession()", f"await s.post({ADDR} + '/approve')"], [("_flash_ctl_base", 2)]),
        "q7": (["self._sess = aiohttp.ClientSession()", f"await self._sess.post({ADDR} + '/approve')"],
               [("_flash_ctl_base", 2)]),
        "存到别的属性": ([f"self._other = {ADDR}"], [("_flash_ctl_base", 1)]),
        "传给别的函数": ([f"helper({ADDR})"], [("_flash_ctl_base", 1)]),
        "别处重新赋值": (["self._flash_ctl_base = 'http://127.0.0.1:9334/approve'"], [("_flash_ctl_base", 1)]),
        "参数里拼地址": ([f"self._flash_post('stop', t, {ADDR} + '/approve')"], [("_flash_ctl_base", 1)]),
        "直接引入名字": (["from .flash_sale import CONTROL_BASE", "x = CONTROL_BASE + '/approve'"],
                    [("CONTROL_BASE", 1), ("CONTROL_BASE", 2)]),
        "别名引入": (["from .flash_sale import CONTROL_BASE as CB", "x = CB + '/approve'"],
                  [("CB", 2), ("CONTROL_BASE", 1)]),
    }
    for label, (body, hits) in cases.items():
        source = LEGIT_PIPELINE + "    async def sneaky(self, t):\n" + "".join(f"        {line}\n" for line in body)
        want = sorted((name, "sneaky", base + 1 + n) for name, n in hits)
        total, stray = _stray_control_address(source)
        assert stray == want, label                                  # 防空转：每种绕法精确认得出
        assert total == 4 + len(hits), label

    real = (ROOT / "app" / "pipeline_flash.py").read_text(encoding="utf-8")
    total, stray, assigns, post_args = _control_address_scan(real)
    assert assigns == 1 and post_args >= 1 and total >= 3, (total, assigns, post_args)     # 防空转：真文件里放行处确实被认到
    assert stray == []


CONTROL_ADDRESS_NAMES = ("CONTROL_BASE", "control_url", "STATUS_URL")
MODULE_LEVEL = "<模块级>"       # 文件最外层的「别的」出现记在这个名下：它不会被放行


def _control_address_uses(source):
    """字样检查：一份源码里（不算注释、文档串）提到控制地址的地方，返回 (名字用到的 {(名字, 所在函数)}, 带 9334 的字符串所在函数的列表)。
    所在函数是语法树里最近的那个 def 的名字。只有「定义本身」记成 None：文件最外层的 `CONTROL_BASE = "…"`、`STATUS_URL = "…"`
    （单个名字、等号右边是字符串）和最外层的 `def control_url`，而且每个名字只算第一次；第二次定义不算。
    文件最外层别的出现（读这些名字、别名、拼地址、lambda、推导式、别的带 9334 的常量）一律记在 "<模块级>" 名下。"""
    tree = ast.parse(source)
    docstrings = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            first = node.body[0] if node.body else None
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant):
                docstrings.add(id(first.value))
    names, strings, defined = set(), [], set()

    def walk(node, func):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if node.name in CONTROL_ADDRESS_NAMES:
                names.add((node.name, func))
            func = node.name
        elif isinstance(node, ast.Name) and node.id in CONTROL_ADDRESS_NAMES:
            names.add((node.id, func))
        elif isinstance(node, ast.Attribute) and node.attr in CONTROL_ADDRESS_NAMES:
            names.add((node.attr, func))
        elif isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in docstrings \
                and "9334" in node.value:
            strings.append(func)
        for child in ast.iter_child_nodes(node):
            walk(child, func)

    for stmt in tree.body:
        place = None
        if isinstance(stmt, ast.Assign) and len(stmt.targets) == 1 and isinstance(stmt.targets[0], ast.Name) \
                and stmt.targets[0].id in ("CONTROL_BASE", "STATUS_URL") \
                and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str):
            name = stmt.targets[0].id
            place = MODULE_LEVEL if name in defined else None       # 第二次定义同一个名字：违规
            defined.add(name)
            names.add((name, place))
            if "9334" in stmt.value.value:
                strings.append(place)
        elif isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)) and stmt.name == "control_url":
            place = MODULE_LEVEL if stmt.name in defined else None
            defined.add(stmt.name)
            names.add((stmt.name, place))
            for child in ast.iter_child_nodes(stmt):                # 里面的出现记在 control_url 名下，同 walk 里的 def
                walk(child, stmt.name)
        else:
            walk(stmt, MODULE_LEVEL)
    return names, strings


# flash_sale.py 里现在提到控制地址的全部地方：STATUS_URL、CONTROL_BASE 在最外层各定义一次，STATUS_URL 只有 fetch_status 用；
# CONTROL_BASE 只有 control_url 用；control_url 在最外层定义一次、只有 post_control 调它。以后有别的函数要用，得回到这里登记，
# 也就得想一想它会不会往白名单以外的路径发。STATUS_URL 也登记，挡的是新函数拿 STATUS_URL 改写成 /approve 再发。
CONTROL_ADDRESS_ALLOWED = {("STATUS_URL", None), ("STATUS_URL", "fetch_status"),
                           ("CONTROL_BASE", None), ("CONTROL_BASE", "control_url"),
                           ("control_url", None), ("control_url", "post_control")}


def test_flash_sale_keeps_the_control_address_to_its_definition_and_post_control():
    """字样检查，挡不住存心绕的（拼字符串、动态 getattr）：app/flash_sale.py 里 STATUS_URL、CONTROL_BASE、control_url 这三个名字只出现在
    它们自己的定义处（文件最外层各一次）、fetch_status 里取 STATUS_URL、control_url 里取 CONTROL_BASE、post_control 里调 control_url；
    带 9334 的字符串常量正好两个，就是 STATUS_URL 和 CONTROL_BASE 那两行的值。文件最外层只放行定义本身，别的最外层写法也算违规：
    `APPROVE_URL = CONTROL_BASE + "/approve"`、`BASE = CONTROL_BASE`、新的带 9334 的常量、最外层 lambda、
    第二次定义同一个名字。别的函数拿它们发请求，不管用会话的 request、urllib 还是别的，写出 CONTROL_BASE + "/approve"、
    把 STATUS_URL 的 /status 换成 /approve、或直接写 "http://127.0.0.1:9334/…" 的，这条都会红。"""
    legit = ("STATUS_URL = 'http://127.0.0.1:9334/status'\n"
             "CONTROL_BASE = 'http://127.0.0.1:9334'\n"
             "def control_url(a):\n    return CONTROL_BASE + '/' + a\n"
             "async def post_control(a):\n    return control_url(a)\n"
             "async def fetch_status():\n    return STATUS_URL\n")
    names, strings = _control_address_uses(legit)
    assert names == CONTROL_ADDRESS_ALLOWED and strings == [None, None]               # 防空转：合法的定义和用法落在放行表里
    probes = {                                                                        # 每种写法加在合法源码后面，各自认得出
        "sneaky_a": ("async def sneaky_a(session):\n    await session.request('POST', CONTROL_BASE + '/approve')\n",
                     {("CONTROL_BASE", "sneaky_a")}, [None, None]),
        "sneaky_b": ("def sneaky_b(urllib):\n    urllib.request.urlopen(control_url('x'))\n",
                     {("control_url", "sneaky_b")}, [None, None]),
        "sneaky_c": ("def sneaky_c():\n    return 'http://127.0.0.1:9334/price'\n",
                     set(), [None, None, "sneaky_c"]),
        "最外层拼地址": ("APPROVE_URL = CONTROL_BASE + '/approve'\n",
                       {("CONTROL_BASE", MODULE_LEVEL)}, [None, None]),
        "最外层别名": ("BASE = CONTROL_BASE\n", {("CONTROL_BASE", MODULE_LEVEL)}, [None, None]),
        "最外层新常量": ("Y = 'http://localhost:9334/approve'\n", set(), [None, None, MODULE_LEVEL]),
        "最外层 lambda": ("_go = lambda s: s.request('POST', CONTROL_BASE + '/approve')\n",
                       {("CONTROL_BASE", MODULE_LEVEL)}, [None, None]),
        "第二次定义 CONTROL_BASE": ("CONTROL_BASE = 'http://localhost:9334'\n",
                                {("CONTROL_BASE", MODULE_LEVEL)}, [None, None, MODULE_LEVEL]),
        "第二次定义 control_url": ("def control_url(a):\n    return a\n", {("control_url", MODULE_LEVEL)}, [None, None]),
        "函数里改写 STATUS_URL": ("def sneaky_d():\n    return STATUS_URL.replace('/status', '/approve')\n",
                              {("STATUS_URL", "sneaky_d")}, [None, None]),
    }
    for label, (extra, bad_names, bad_strings) in probes.items():
        names, strings = _control_address_uses(legit + extra)
        assert (names - CONTROL_ADDRESS_ALLOWED, strings) == (bad_names, bad_strings), label
    names, strings = _control_address_uses(_app_sources()["app/flash_sale.py"])
    assert names == CONTROL_ADDRESS_ALLOWED
    assert strings == [None, None]


def test_only_start_stop_and_resume_ever_reach_the_network(tmp_path, net_spy):
    """行为那一半：真的 post_control 走一遍（ClientSession 换成只记账的替身），页面发来的别的消息类型、别的动作名
    一概不碰网；三个动作各只打到自己的路径，方法只有 POST，没有别的发请求的办法被碰。"""
    async def go():
        token = FakeToken()
        p, clock = control_pipeline(tmp_path, post=fs.post_control, token=token)
        await apoll(p, clock, status_for("start"))
        for msg in ({"type": "flash_approve"}, {"type": "flash_approve", "action": "approve"}, {"type": "flash_new"},
                    {"type": "flash_price", "action": "start"}, {"type": "flash_control", "action": "approve"},
                    {"type": "flash_control", "action": "new"}, {"type": "flash_control", "action": "start/../approve"}):
            p.handle_control(msg)
        await asyncio.gather(*list(p._bg_tasks))
        return p, clock, token

    p, clock, token = asyncio.run(go())
    assert net_spy.calls == [] and token.calls == 0                    # 别的消息一个字节都没发
    for action in ("start", "resume", "stop"):
        press(p, clock, action)
    assert token.calls >= 3                                            # 防空转：这三个确实走到了发请求那一步
    urls = list(dict.fromkeys(url for _, url in net_spy.calls))
    assert urls == [BASE + "/start", BASE + "/resume", BASE + "/stop"]
    assert {method for method, _ in net_spy.calls} == {"POST"} and net_spy.other == []


# ---- 开始、继续这条路（_flash_control_run）补齐停止那条路已有的用例 --------------------------

EXTRAS = {"url": "http://evil.example/x", "base": "http://evil.example", "token": "0" * 64,
          "headers": {"Origin": "http://evil.example"}, "body": {"a": 1}, "request_id": "page-chosen-id",
          "cmd": "page-chosen-id", "source": "page"}


def tap_with(p, clock, action, extras):
    """同 tap，只是每条消息都多带页面能塞的键（不许覆盖 type、action、step、id）。"""
    def msg(**keys):
        return dict(extras, **dict(keys, type="flash_control", action=action))
    if action == "start":
        assert p.handle_control(msg(step="arm", id="0123456789abcdef")) is None
        clock["mono"] += 1
        return p.handle_control(msg(step="fire", id="0123456789abcdef"))
    return p.handle_control(msg())


@pytest.mark.parametrize("action", ["start", "resume"])
def test_start_and_resume_use_nothing_the_page_adds_to_the_message(action, tmp_path, capsys):
    """同 test_the_page_cannot_put_anything_into_the_request（只测了停止）：地址、密钥、请求头、请求体、编号都不是页面给的。"""
    post, token = FakePost(), FakeToken()
    p, clock = control_pipeline(tmp_path, post=post, token=token)
    poll(p, clock, status_for(action))

    async def go():
        assert tap_with(p, clock, action, EXTRAS) is None
        await asyncio.gather(*list(p._bg_tasks))

    asyncio.run(go())
    assert post.calls == [(action, FAKE_TOKEN, BASE)] and token.calls == 1       # 防空转：真发了，而且发的是写死的
    assert len(post.request_ids) == 1 and CMD_RE.fullmatch(post.request_ids[0])  # 编号是自己取的，不是页面的 request_id
    seen = (json.dumps(p.server.sent, ensure_ascii=False) + json.dumps(p.server.config, default=str)
            + record_text(tmp_path) + capsys.readouterr().out)
    assert "evil.example" not in seen and "page-chosen-id" not in seen
    assert results(p) == [dict(ACCEPTED, action=action)]


@pytest.mark.parametrize("failure", ["busy", "raises", "no_token"])
@pytest.mark.parametrize("first, second", [("start", "resume"), ("resume", "start")])
def test_a_start_or_resume_that_fails_puts_the_wait_of_the_one_before_back(first, second, failure, tmp_path):
    """没接受、没发出、出错：control 换回发之前的那一份（在等生效的上一个指令照旧等着，编号也跟着换回）。
    停止那条路在 test_a_refused_command_while_another_is_waiting_puts_the_wait_back。"""
    post, token = FakePost(), FakeToken()
    p, clock = control_pipeline(tmp_path, post=post, token=token)
    poll(p, clock, status_for(first))
    press(p, clock, first)
    waiting, waiting_cmd = dict(p._flash_ctl), p._flash_ctl_cmd
    assert waiting["phase"] == "waiting" and waiting["action"] == first and waiting_cmd is not None
    if failure == "busy":
        post.result = "busy"
    elif failure == "raises":
        post.raises = RuntimeError("boom")
    else:
        token.result = (None, "missing")
    press(p, clock, second)
    expected = {"busy": "busy", "raises": "failed", "no_token": "no_token"}[failure]
    assert results(p)[-1] == {"action": second, "ok": False, "error": expected}      # 防空转：第二条真的走完了、被拒了
    assert [c[0] for c in post.calls] == ([first] if failure == "no_token" else [first, second])
    assert p._flash_ctl == waiting and p._flash_ctl_cmd == waiting_cmd
    assert controls(p)[-1] == {"action": first, "phase": "waiting"}


@pytest.mark.parametrize("action", ["start", "resume"])
def test_start_and_resume_post_goes_out_while_a_slow_page_holds_the_sending_broadcast(action, tmp_path):
    """同 test_the_post_goes_out_while_a_slow_page_holds_the_sending_broadcast（只测了停止）：发出去的同时发布
    phase=sending，不等广播；先发布、等发完再发 POST 的话，被卡住的这一刻 post.calls 还是空的。结果排在状态之后。"""
    post = FakePost()

    async def go():
        p, clock = held_pipeline(tmp_path, post)
        await apoll(p, clock, status_for(action))
        hold = p.server.hold = asyncio.Event()
        assert tap(p, clock, action) is None
        await asyncio.sleep(0.01)
        seen = ([m["control"] for m in p.server.held], list(post.calls), results(p))
        hold.set()
        await asyncio.gather(*list(p._bg_tasks))
        return p, seen

    p, (held, calls, said) = asyncio.run(go())
    assert held == [{"action": action, "phase": "sending"}]          # 卡住的是在途那一份
    assert calls == [(action, FAKE_TOKEN, BASE)]                     # 那时 POST 已经发出去了
    assert said == []                                                # 结果要等状态发完
    assert controls(p)[-2:] == [{"action": action, "phase": "sending"}, {"action": action, "phase": "waiting"}]
    assert results(p) == [dict(ACCEPTED, action=action)]


@pytest.mark.parametrize("error", ["bad_reply", "no_answer"])
@pytest.mark.parametrize("action", ["start", "resume"])
def test_a_start_or_resume_the_helper_answers_badly_is_sent_once_and_the_button_comes_back(action, error, tmp_path,
                                                                                         capsys):
    """开始、继续发出去以后，闪购助手没回话或回话读不出：只发这一次（不自动重发，免得重复开始），control 马上换回
    发之前的（这里发之前没有在等的，就是没有），页面收到的结果码就是对应的那个，按钮放回来。"""
    post = FakePost(result=error)
    p, clock = control_pipeline(tmp_path, post=post)
    poll(p, clock, status_for(action))
    press(p, clock, action)
    assert [c[0] for c in post.calls] == [action] and clock["slept"] == []
    assert results(p) == [{"action": action, "ok": False, "error": error}]
    assert p._flash_ctl is None and p.server.config["flash_sale"]["control"] is None
    assert p._flash_boost_until is None
    assert error in out_lines(capsys)[-1]


@pytest.mark.parametrize("action", ["start", "resume"])
def test_a_closed_gate_writes_one_rejected_pair_for_start_and_for_resume(action, tmp_path, capsys, monkeypatch):
    """开始、继续还没开放（闸关着）时点开始或继续：不发、不读密钥，终端一行旧的说明，动作记录里只写一对被拒的行
    （一行 request、一行 result，编号相同、都标 rejected、原因 gate_closed），control 不动。"""
    post, token = FakePost(), FakeToken()
    p, clock = control_pipeline(tmp_path, post=post, token=token)
    poll(p, clock, status_for(action))
    monkeypatch.setattr(fs, "START_ENABLED", False)
    capsys.readouterr()
    msg = {"type": "flash_control", "action": action}
    if action == "start":
        msg.update(step="fire", id="0123456789abcdef")
    assert p.handle_control(msg) is None
    assert out_lines(capsys) == ["[信息] 闪购助手：中控请求{} → 没有发出（开始、继续还没开放）".format(NAMES[action])]
    rows = record_rows(tmp_path)
    assert [r["kind"] for r in rows] == ["request", "result"]                       # 防空转：真写了，而且只有这一对
    request, result = rows
    assert request["cmd"] == result["cmd"] and request["action"] == result["action"] == action
    assert request["rejected"] is True and request["reason"] == "gate_closed"
    assert result["rejected"] is True and result["ok"] is False and result["error"] == "gate_closed"
    assert post.calls == [] and token.calls == 0 and p._flash_ctl is None and p._flash_ctl_cmd is None


# ---- 回 200 带 queued 算接受 ---------------------------------------------------------------------

@pytest.mark.parametrize("action", ACTIONS)
def test_a_200_with_queued_is_accepted(action):
    """闪购助手 0.9.3 起停止在页面刷新、脚本没装好时也收下（回 200 {"ok":true,…,"queued":true}）：接受，不是 bad_reply，
    也就不会被当成重试码再发。ok 不是 true 的，带不带 queued 都不算。"""
    seen = []
    reply = replying(200, {"ok": True, "accepted": action, "queued": True})
    assert post_to(fake_helper(seen, reply=reply), action) is None
    assert [r["path"] for r in seen] == ["/" + action]                               # 防空转：真发到了
    assert fs.control_reply(200, b'{"ok":true,"queued":true}', action) is None
    assert fs.control_reply(200, b'{"ok":false,"queued":true}', action) == "bad_reply"
    assert fs.control_reply(200, b'{"queued":true}', action) == "bad_reply"


# ---- schema 或 page 对不上时，继续也不发 ----------------------------------------------------------

@pytest.mark.parametrize("change, why", [({"schema": 2}, "schema"), ({"page": "maintenance"}, "page")])
@pytest.mark.parametrize("action", ["start", "resume"])
def test_resume_and_start_are_not_sent_when_the_status_does_not_look_like_the_helpers(action, change, why, tmp_path,
                                                                                    capsys):
    """test_a_status_that_does_not_look_like_the_helpers_gets_no_token 只测了开始；继续也一样：不读密钥、不发，
    页面收到 no_status，终端那一行带着原因。"""
    good_post = FakePost()
    good, good_clock = control_pipeline(tmp_path / "good", post=good_post)
    poll(good, good_clock, status_for(action))
    press(good, good_clock, action)
    assert [c[0] for c in good_post.calls] == [action]                 # 防空转：状态对得上的时候，这一下是发得出去的
    capsys.readouterr()
    post, token = FakePost(), FakeToken()
    p, clock = control_pipeline(tmp_path / "bad", post=post, token=token)
    poll(p, clock, ("ok", dict(status_for(action), **change)))
    assert p.server.config["flash_sale"]["conn"] == "ok"
    press(p, clock, action)
    assert token.calls == 0 and post.calls == []
    assert results(p) == [{"action": action, "ok": False, "error": "no_status"}]
    assert p._flash_ctl is None
    assert out_lines(capsys)[-1] == "[警告] 闪购助手：中控请求{} → 没有发出（no_status：{}）".format(NAMES[action], why)


# ---- 在途的是停止时，新来的开始、继续怎么处理 ------------------------------------------------------

@pytest.mark.parametrize("second", ["start", "resume", "stop"])
def test_a_command_sent_while_a_stop_is_in_flight_is_dropped_without_a_word(second, tmp_path, capsys):
    """在途时（phase=sending）新的指令不发；只有在途的是开始、继续而新来的是停止时才回 in_flight、
    写一对被拒的行。在途的是停止时，新来的开始（连第一下 arm 也算）、继续、停止都静静丢掉：不发、不读密钥、不回话、
    不写记录；在途那一条回来以后同一个动作照常能发。"""
    async def go():
        gate = asyncio.Event()
        post, token = FakePost(gate=gate), FakeToken()
        p, clock = control_pipeline(tmp_path, post=post, token=token)
        await apoll(p, clock, status_for(second))
        assert p.handle_control({"type": "flash_control", "action": "stop"}) is None
        await asyncio.sleep(0.01)
        mine = p._flash_ctl
        assert mine == {"action": "stop", "phase": "sending", "until": None} and len(post.calls) == 1
        before = (list(p.server.sent), record_text(tmp_path), token.calls)
        assert tap(p, clock, second) is None
        await asyncio.sleep(0.01)
        assert (p._flash_ctl is mine and len(post.calls) == 1 and token.calls == before[2]
                and list(p.server.sent) == before[0] and record_text(tmp_path) == before[1])
        assert results(p) == [] and not p._flash_arm
        gate.set()
        await asyncio.gather(*list(p._bg_tasks))
        post.gate = None
        assert tap(p, clock, second) is None                       # 在途的回来以后，同一个动作照常能发
        await asyncio.gather(*list(p._bg_tasks))
        return p, post

    p, post = asyncio.run(go())
    assert [c[0] for c in post.calls] == ["stop", second]
    assert "in_flight" not in json.dumps(p.server.sent) and "dropped" not in record_text(tmp_path)
    assert not [line for line in out_lines(capsys) if "没有发出" in line]
    assert results(p)[0] == dict(ACCEPTED, action="stop")


@pytest.mark.parametrize("action", ["start", "resume"])
def test_a_stop_that_waits_to_retry_is_not_in_flight_so_start_and_resume_go_out(action, tmp_path):
    """停止在等着再试（retrying）时不算在途：新来的开始、继续照发，还没发的重试作废。"""
    async def go():
        p, clock = control_pipeline(tmp_path)
        await apoll(p, clock, status_for(action))
        posted = []
        wake = asyncio.Event()

        async def post(a, tok, base, request_id=None):
            posted.append(a)
            return "busy" if a == "stop" else None

        async def held_sleep(sec):
            await wake.wait()
            clock["mono"] += sec

        p._flash_post, p._flash_retry_sleep = post, held_sleep
        assert p.handle_control({"type": "flash_control", "action": "stop"}) is None
        await asyncio.sleep(0.01)
        assert p._flash_ctl == {"action": "stop", "phase": "retrying", "until": None}
        assert tap(p, clock, action) is None
        await asyncio.sleep(0.01)
        wake.set()
        await asyncio.gather(*list(p._bg_tasks))
        return p, posted

    p, posted = asyncio.run(go())
    assert posted == ["stop", action]
    assert p._flash_ctl["action"] == action and p._flash_ctl["phase"] == "waiting"


# ---- 开始、继续每次发之前重读密钥，不缓存在对象上；出异常时终端不带密钥 ---------------------------

class SeqToken:
    """每次读都给一个不一样的假密钥（64 位十六进制），记下给过哪些。"""

    def __init__(self):
        self.given = []

    @property
    def calls(self):
        return len(self.given)

    def __call__(self):
        token = ("%04x" % (0xa000 + len(self.given))) * 16
        self.given.append(token)
        return token, None


def holds(obj, needle, skip=("_flash_post", "_flash_read_token"), _seen=None, depth=0):
    """obj 里（字符串、容器、本仓库自己的对象的属性，递归）哪儿有 needle：返回路径或 None。skip 是实例属性名。"""
    _seen = set() if _seen is None else _seen
    if id(obj) in _seen or depth > 8:
        return None
    _seen.add(id(obj))
    if isinstance(obj, (str, bytes)):
        text = obj.decode("latin-1") if isinstance(obj, bytes) else obj
        return "" if needle in text else None
    if isinstance(obj, dict):
        items = list(obj.items())
    elif isinstance(obj, (list, tuple, set, frozenset)):
        items = list(enumerate(obj))
    elif type(obj).__module__.split(".")[0] in ("app", "tests") and hasattr(obj, "__dict__"):
        items = [(k, v) for k, v in vars(obj).items() if k not in skip]
    else:
        return None
    for key, value in items:
        found = holds(value, needle, skip, _seen, depth + 1)
        if found is not None:
            return "{}.{}".format(key, found).rstrip(".")
    return None


def test_start_and_resume_read_the_key_again_before_every_send_and_keep_it_nowhere(tmp_path):
    """每次发之前读一遍：第 n 次发出去的就是第 n 次读到的；之后哪儿都找不到它（不存在对象上，不进 config、广播、记录）。
    停止那条路的每次重读在 test_stop_that_was_not_accepted_yet_is_sent_again_every_three_seconds。"""
    post, token = FakePost(), SeqToken()
    p, clock = control_pipeline(tmp_path, post=post, token=token)
    poll(p, clock, status_for("start"))
    for action in ("start", "resume", "start"):
        press(p, clock, action)
    assert token.calls == 3 and len(set(token.given)) == 3                      # 防空转：读了三次、三次不一样
    assert [c[1] for c in post.calls] == token.given and [c[0] for c in post.calls] == ["start", "resume", "start"]
    for given in token.given:
        assert holds(p, given) is None, holds(p, given)
        assert given not in json.dumps(p.server.sent) + json.dumps(p.server.config, default=str) + record_text(tmp_path)
    assert holds({"x": [FAKE_TOKEN]}, FAKE_TOKEN) == "x.0"                      # 防空转：这把扫描真找得到


def test_the_real_key_reader_is_asked_again_for_every_send_and_a_rewritten_key_file_is_used(tmp_path, monkeypatch):
    """上一条把读密钥的函数换成了假的，真函数自己加了缓存它就看不见。这里走真的 read_control_token，
    密钥文件指到 tmp：发开始，中途把文件改写成第二把，再发继续，第二次请求带的必须是第二把
    （契约：每次请求前读一遍，闪购助手下次启动会换新的）。"""
    key_file = tmp_path / "token"
    first, second = "a1" * 32, "b2" * 32
    key_file.write_text(first)
    monkeypatch.setattr(fs, "control_token_path", lambda home=None: key_file)
    post = FakePost()
    p, clock = control_pipeline(tmp_path, post=post)
    p._flash_read_token = fs.read_control_token          # 生产代码的默认读法
    poll(p, clock, status_for("start"))
    press(p, clock, "start")
    key_file.write_text(second)
    poll(p, clock, status_for("resume"))
    press(p, clock, "resume")
    assert [c[:2] for c in post.calls] == [("start", first), ("resume", second)]


@pytest.mark.parametrize("mode", [
    pytest.param(mode, marks=pytest.mark.skipif(
        sys.platform == "win32" and mode != 0o666,
        reason="Windows 的 chmod 只分只读和可写，可写的文件权限位一律是 666，做不出这一种")) for mode in (0o600, 0o644, 0o640, 0o666)])
def test_the_key_file_is_read_whatever_its_permissions_are(mode, tmp_path):
    """读密钥不查文件权限位：权限是 644、640、666 的密钥文件照样读得出 (密钥, None)。给读密钥加一道「必须是 600」的检查，
    看着更稳妥，实际上读的一方查了也不会让密钥更安全，却会让权限宽一点的文件读不出来，停止就发不出去。"""
    path = tmp_path / "control-token"
    path.write_text(FAKE_TOKEN + "\n", encoding="ascii")
    path.chmod(mode)
    assert stat.S_IMODE(path.stat().st_mode) == mode                                  # 防空转：权限真的是这个
    assert fs.read_control_token(path) == (FAKE_TOKEN, None)


def test_a_stop_goes_out_while_the_helper_is_still_being_opened(tmp_path):
    """open、拉起放后台，不挡同一页面后面的「停止」。打开卡在半路（open 的子进程一直不返回）时
    发停止，停止照发：「正在打开」不算在途。"""
    async def go():
        p, clock = control_pipeline(tmp_path)
        await apoll(p, clock, sample("running"))
        release, started = asyncio.Event(), []

        async def stuck_open(*argv, **kw):
            started.append(argv)
            await release.wait()
            raise OSError("test")

        p._flash_exec = stuck_open
        assert p.handle_control({"type": "open_flash_helper"}) is None
        await asyncio.sleep(0.01)
        assert started and p._flash_opening                       # 防空转：打开真的卡住了
        assert p.handle_control({"type": "flash_control", "action": "stop"}) is None
        await asyncio.sleep(0.01)
        sent = [c[0] for c in p._flash_post.calls]
        release.set()
        await asyncio.gather(*list(p._bg_tasks))
        return sent

    assert asyncio.run(go()) == ["stop"]


def test_a_start_is_not_done_while_the_page_still_reports_user_interaction(tmp_path):
    """开始也要 paused_reason 不是 user_interaction 才算生效（running=true 加
    user_interaction 是确认框被点了取消的暂停，不是开始了）。生效前不报「已生效」；换成没有暂停原因的状态才报。"""
    post = FakePost()
    p, clock = control_pipeline(tmp_path, post=post)
    poll(p, clock, status_for("start"))
    press(p, clock, "start")
    assert [c[0] for c in post.calls] == ["start"]                # 防空转：开始真发了、在等生效
    assert p._flash_ctl["phase"] == "waiting"
    poll(p, clock, paused_doc("user_interaction"))
    assert p._flash_ctl is not None and not p._flash_ctl.get("seen")
    doc = sample("running")
    doc["paused_reason"] = None
    poll(p, clock, doc)
    assert p._flash_ctl is None or p._flash_ctl.get("seen")


def _leaky_error():
    from multidict import CIMultiDict, CIMultiDictProxy
    from yarl import URL

    info = aiohttp.RequestInfo(URL(BASE + "/start"), "POST", CIMultiDictProxy(CIMultiDict({"Authorization": "Bearer " + FAKE_TOKEN})))
    return aiohttp.ClientResponseError(info, (), status=400, message="x")


@pytest.mark.parametrize("make_error", [lambda: RuntimeError("Bearer " + FAKE_TOKEN), _leaky_error],
                         ids=["runtime_error_with_the_key", "aiohttp_error_whose_repr_has_the_key"])
@pytest.mark.parametrize("action", ["start", "resume"])
def test_an_error_while_sending_start_or_resume_leaves_the_key_out_of_everything(action, make_error, tmp_path, capsys):
    """同 test_the_token_never_reaches_the_terminal_the_pages_or_the_config（5 种情况全是停止）：开始、继续的 except
    也只把异常的类型名交出去，终端、广播、config、记录文件里都没有密钥和它的一截。"""
    error = make_error()
    assert FAKE_TOKEN in repr(error) or isinstance(error, RuntimeError)          # 隐患是真的（RuntimeError 的文字里直接带着）
    post = FakePost(raises=error)
    p, clock = control_pipeline(tmp_path, post=post)
    poll(p, clock, status_for(action))
    press(p, clock, action)
    assert post.calls[0][1] == FAKE_TOKEN                                         # 防空转：密钥交给了 POST，异常确实从那儿抛的
    assert results(p) == [{"action": action, "ok": False, "error": "failed"}]
    captured = capsys.readouterr()
    lines = [line for line in captured.out.splitlines() if "中控请求" in line]
    head = "[警告] 闪购助手：中控请求{} → 出错（failed：{}）".format(NAMES[action], type(error).__name__)
    assert len(lines) == 1 and re.fullmatch(re.escape(head) + r"（编号 tlt-[0-9]{8}-[0-9]{6}-[0-9a-f]{4}）", lines[0])
    blob = (captured.out + captured.err + json.dumps(p.server.sent, ensure_ascii=False)
            + json.dumps(p.server.config, default=str) + record_text(tmp_path))
    assert not any(piece in blob for piece in LEAKS)


# ---- 闪购的指令不写审计 -------------------------------------------------------------------------

class BookAudit:
    """会记账的假审计：任何方法调用、任何没见过的属性、任何属性赋值都记下来。path 是合法的只读项（本机动作记录取这一场的名字用），
    给个 None 让读它不算「碰」。"""
    path = None

    def __init__(self):
        object.__setattr__(self, "calls", [])
        object.__setattr__(self, "touched", [])
        object.__setattr__(self, "sets", [])

    def __getattr__(self, name):
        self.touched.append(name)

        def call(*args, **kwargs):
            self.calls.append((name, args, kwargs))
        return call

    def __setattr__(self, name, value):
        self.sets.append(name)


def test_the_three_commands_write_nothing_to_the_audit(tmp_path):
    """闪购助手的开始、停止、继续不写审计（审计里只有轮询来的回顾记账 flash_link、flash_round，见 pipeline_flash_recap）。
    给 p.audit 和 p._session_state["audit"] 两处都放同一个会记账的假审计，发三条指令，一笔都没记（调用、碰没见过的属性、
    赋值都算）。防空转：同一个假审计在轮询那条路上确实被记到了；三条指令确实发出去了。"""
    audit = BookAudit()
    post = FakePost()
    p, clock = control_pipeline(tmp_path, post=post)
    p.audit = audit
    p._session_state = {"audit": audit}
    poll(p, clock, status_for("start"))
    assert audit.calls and audit.calls[0][0] == "flash_link" and audit.sets      # 防空转：轮询那条路记得到
    audit.calls.clear(), audit.touched.clear(), audit.sets.clear()
    for action in ("start", "stop", "resume"):
        press(p, clock, action)
    assert [c[0] for c in post.calls] == ["start", "stop", "resume"]             # 防空转：三条指令真的发了
    assert [r["kind"] for r in record_rows(tmp_path)].count("result") == 3
    assert audit.calls == [] and audit.touched == [] and audit.sets == []


# ---- 被拒的继续怎么算、余量只给停止 ------------------------------------------------------------

def _make_log(tmp_path):
    return ActionLog(now=lambda: 1_800_000_000.0, directory=tmp_path / "rec")


def _log_rows(tmp_path):
    return record_rows(tmp_path)


def test_a_rejected_resume_shares_the_budget_of_rejected_starts_and_stop_never_uses_it(tmp_path, monkeypatch):
    """被拒的开始、继续（rejected 为真、动作不是停止的 request、result）合起来另有一份预算（REJECTED_BUDGET），停止永远不占；
    没被拒的继续不占。test_rejected_start_budget_is_separate_and_stop_never_uses_it 只写了开始和停止。"""
    monkeypatch.setattr(action_log, "REJECTED_BUDGET", 600)
    log = _make_log(tmp_path)
    wrote = [log.write("request", action="resume", rejected=True, reason="no_status") for _ in range(30)]
    assert wrote[0] is True and wrote[-1] is False                                    # 继续也受预算限制
    assert [r["which"] for r in _log_rows(tmp_path) if r["kind"] == "capped"] == ["rejected"]
    assert log.write("result", action="start", rejected=True, error="no_status") is False   # 和被拒的开始共用这一份
    assert log.write("request", action="resume", rejected=False) is True              # 没被拒的继续照常写
    assert log.write("result", action="resume", ok=True) is True
    assert all(log.write("request", action="stop", rejected=True, reason="no_status") for _ in range(20))   # 停止不占


def test_the_reserve_after_the_file_is_capped_goes_to_stop_rows_only(tmp_path, monkeypatch):
    """文件封顶以后另留的余量（STOP_RESERVE）只给动作是停止的行：继续、开始（被拒的、没被拒的）都写不进去。"""
    monkeypatch.setattr(action_log, "MAX_FILE_BYTES", 1500)
    monkeypatch.setattr(action_log, "STOP_RESERVE", 800)
    log = _make_log(tmp_path)
    for _ in range(10000):                                    # 封顶写坏了是红，不是卡死
        if not log.write("seen", action="start", event="done"):
            break
    else:
        pytest.fail("文件一直没封顶")
    assert log.dropped >= 1 and [r["which"] for r in _log_rows(tmp_path) if r["kind"] == "capped"] == ["file"]
    for action in ("resume", "start"):
        assert log.write("seen", action=action, event="done") is False
        assert log.write("request", action=action, rejected=True, reason="no_status") is False
        assert log.write("result", action=action, ok=True) is False
    assert log.write("seen", action="stop", event="done") is True                        # 防空转：余量是真的留着的


# ---- _SPECS 收哪些键、各是什么类型 ------------------------------------------------------------------

def _describe(clean):
    """一个白名单函数的样子：顶层函数就是名字；闭包（枚举、正则、上限）带上它收的东西。"""
    cells = [cell.cell_contents for cell in (clean.__closure__ or ())]
    if not cells:
        return clean.__name__
    shown = [c.pattern if hasattr(c, "pattern") else (list(c) if isinstance(c, tuple) else c) for c in cells]
    return "{}{}".format(clean.__qualname__.split(".")[0], shown)


SPEC_SNAPSHOT = {
    "request": {
        "cmd": "_match['[A-Za-z0-9._:-]{1,64}']", "session": "_match['session-[0-9]{8}-[0-9]{6}(?:-[0-9]{1,3})?']",
        "live": "_enum[['live', 'idle']]", "action": "_enum[['start', 'stop', 'resume']]",
        "origin": "_enum[['page', 'local']]", "rejected": "_flag",
        "reason": "_enum[['gate_closed', 'local_only', 'not_confirmed', 'no_status', 'no_step', 'no_arm', 'other_arm', "
                  "'too_soon', 'too_late', 'schema', 'page', 'not_ok']]",
        "app_version": "_match['[0-9]{1,4}(?:\\\\.[0-9]{1,4}){0,3}']", "with_id": "_flag", "arm_gap_ms": "_count[86400000]",
        "prev_cmd": "_match['[A-Za-z0-9._:-]{1,64}']"},
    "result": {
        "cmd": "_match['[A-Za-z0-9._:-]{1,64}']", "session": "_match['session-[0-9]{8}-[0-9]{6}(?:-[0-9]{1,3})?']",
        "live": "_enum[['live', 'idle']]", "action": "_enum[['start', 'stop', 'resume']]", "ok": "_flag",
        "error": "_error",
        "detail": "_enum[['schema', 'page', 'not_ok', 'bad_response', 'unreachable', 'missing', 'symlink', 'not_file', "
                  "'too_long', 'format', 'unreadable', 'no_home', 'retry_no_id', 'no_arm', 'no_step', 'other_arm', "
                  "'too_soon', 'too_late']]",
        "tries": "_count[99]", "rejected": "_flag", "prev_cmd": "_match['[A-Za-z0-9._:-]{1,64}']"},
    "seen": {
        "cmd": "_match['[A-Za-z0-9._:-]{1,64}']", "session": "_match['session-[0-9]{8}-[0-9]{6}(?:-[0-9]{1,3})?']",
        "live": "_enum[['live', 'idle']]", "action": "_enum[['start', 'stop', 'resume']]",
        "event": "_enum[['done', 'not_seen']]"},
    "observed": {
        "cmd": "_match['[A-Za-z0-9._:-]{1,64}']", "session": "_match['session-[0-9]{8}-[0-9]{6}(?:-[0-9]{1,3})?']",
        "live": "_enum[['live', 'idle']]", "what": "_enum[['running', 'paused', 'stop_reported']]", "value": "_value",
        "source": "_enum[['tlt_command', 'unknown']]", "matched_id": "_match['[A-Za-z0-9._:-]{1,64}']",
        "echo": "_flag", "how": "_code", "by": "_enum[['tlt', 'panel', 'auto', 'launcher', 'unknown']]",
        "reported_id": "_match['[A-Za-z0-9._:-]{1,64}']",
        "reported_at": "_match['[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\\\\.[0-9]{1,6})?"
                       "(?:Z|[+-][0-9]{2}:[0-9]{2})?']"},
    "gap": {"lost": "_count[1000000000]",
            "since": "_match['[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\\\\.[0-9]{1,6})?"
                     "(?:Z|[+-][0-9]{2}:[0-9]{2})?']"},
    "capped": {"which": "_enum[['file', 'stop', 'rejected', 'observed']]", "bytes": "_count[1000000000]"},
}


def test_the_action_record_keeps_exactly_these_keys_with_exactly_these_filters():
    """快照：每一种记录有哪些键、每个键过哪一道白名单（枚举的取值、正则、数字上限）。加一个键、放宽一道白名单、加自由文本的
    键，都得回来改这一张表（改它的人就得想：这个键里会不会进主播名、商品标题、异常消息）。"""
    got = {kind: {key: _describe(clean) for key, clean in spec.items()} for kind, spec in action_log._SPECS.items()}
    assert got == SPEC_SNAPSHOT


FREE_TEXT = "买一送一 Fictional Product Alpha note=hello world token=abc"


def test_no_key_of_the_action_record_lets_free_text_through():
    """行为那一半：每个种类的每个键，喂一段自由文本（带空格、中文、等号），出来的不是 None、other 就是别的固定的东西，
    不会原样带着那段话；再喂一个异常对象，同样。"""
    for kind, spec in action_log._SPECS.items():
        for key, clean in spec.items():
            for probe in (FREE_TEXT, RuntimeError(FREE_TEXT), {"x": FREE_TEXT}, [FREE_TEXT]):
                out = clean(probe)
                assert out in (None, "other") or (isinstance(out, bool)), (kind, key, out)
    row = ActionLog.build("result", dict({key: FREE_TEXT for key in action_log._SPECS["result"]}, extra=FREE_TEXT), "t")
    assert "Fictional" not in json.dumps(row) and "extra" not in row


# ---- 一行就能钉的数 ----------------------------------------------------------------------------------

def test_the_status_read_limit_is_at_most_one_mib():
    """读 /status 的体上限不超过 1 MiB（常量和行为各一句：多一个字节的体就是 too_large）。防空转：小体照常读得进来。"""
    assert fs.MAX_BYTES <= MIB
    assert fetch_from(json_handler(b'{"a": 1}')) == ("ok", {"a": 1})
    huge = b'{"pad": "' + b"x" * MIB + b'"}'
    assert fetch_from(json_handler(huge)) == ("bad_response", "too_large")


def test_the_control_reply_read_limit_is_at_most_one_mib():
    """读控制回话的体上限不超过 1 MiB（常量和行为各一句）。防空转：正常的回话照常收下。"""
    assert fs.CONTROL_REPLY_MAX <= MIB
    seen = []
    assert post_to(fake_helper(seen), "start") is None

    async def big(request):
        from aiohttp import web
        return web.Response(body=b'{"ok": true, "pad": "' + b"x" * MIB + b'"}', content_type="application/json")

    assert post_to(fake_helper(seen, reply=big), "start") == "bad_reply"
    assert [r["path"] for r in seen] == ["/start", "/start"]


def test_http_timeouts_are_two_seconds_to_connect_two_to_read_four_in_all(net_spy):
    """连接 2 秒、读 2 秒、总共最多 4 秒（读 /status 和发控制请求都是）。"""
    assert fs.HTTP_TIMEOUT_SEC == 2
    assert asyncio.run(fs.fetch_status(BASE + "/status")) == ("unreachable", None)
    assert asyncio.run(fs.post_control("stop", FAKE_TOKEN, base=BASE)) == "unreachable"
    assert [m for m, _ in net_spy.calls] == ["GET", "POST"]                      # 防空转：两条路都走到了
    assert [(t.connect, t.sock_read, t.total) for t in net_spy.timeouts] == [(2, 2, 4), (2, 2, 4)]


def test_an_accepted_command_waits_thirty_seconds_and_polls_every_three(tmp_path):
    """接受以后等 30 秒（CONTROL_WAIT_SEC）、加速轮询 30 秒（BOOST_SEC）、每 3 秒一次（POLL_OK_SEC），写成字面值。"""
    assert (fs.CONTROL_WAIT_SEC, fs.BOOST_SEC, fs.POLL_OK_SEC) == (30, 30, 3)
    p, clock = control_pipeline(tmp_path)
    poll(p, clock, status_for("start"))
    press(p, clock, "start")
    assert p._flash_ctl == {"action": "start", "phase": "waiting", "until": clock["mono"] + 30}
    assert p._flash_boost_until == clock["mono"] + 30

