"""每天问一次 TikTok 接口的探针（app/api_probe.py）：对面是本机临时端口上的假服务器，永远不发真请求。

测试里两个接口地址（resolver._ROOM_API、resolver._WEBCAST_API 的默认值）指的是 *.tiktok.com；这里把地址传成本机假服务器的。
「不向非 *.tiktok.com 的主机发请求」断言的是 resolver 里这两个默认值的主机，和 run_probe 默认参数取到的主机，不是运行时拦截
（_probe_get 里不加主机白名单：每个 HTTP 用例都要把地址指到 127.0.0.1）。pytest 下地址主机不是本机时不发请求的保险只在
run_probe 入口。"""
import asyncio
import json
import re
import sys

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer

from app import api_probe, resolver

ROOM_OK = {"statusCode": 0, "data": {"user": {"roomId": "0"}}}
WEBCAST_OK = {"status_code": 0, "data": {"status": 4}}


class Fake:
    """一台假的 TikTok：两条路径，各自按剧本回；记下收到的每个请求。"""

    def __init__(self, room=(200, ROOM_OK), webcast=(200, WEBCAST_OK)):
        self.script = {"/api-live/user/room/": room, "/webcast/room/info/": webcast}
        self.seen = []

    async def handle(self, request):
        self.seen.append({"path": request.path, "query": dict(request.query), "headers": dict(request.headers)})
        status, body = self.script[request.path]
        if body == "SLOW":
            await asyncio.sleep(3)
        if isinstance(body, (dict, list)):
            return web.Response(status=status, text=json.dumps(body), content_type="application/json")
        return web.Response(status=status, text=str(body))


def probe(fake, monkeypatch, reachable=None, baseline=None, **kw):
    """起假服务器、跑一次 run_probe，返回结果。"""
    async def scenario():
        app = web.Application()
        app.router.add_get("/api-live/user/room/", fake.handle)
        app.router.add_get("/webcast/room/info/", fake.handle)
        server = TestServer(app, host="127.0.0.1")
        await server.start_server()
        try:
            base = "http://127.0.0.1:{}".format(server.port)
            return await api_probe.run_probe(room_api=base + "/api-live/user/room/?aid=1&uniqueId={user}",
                                             webcast_api=base + "/webcast/room/info/?aid=1&room_id={room}",
                                             baseline=baseline, **kw)
        finally:
            await server.close()

    async def both_reachable(host, port=443, timeout=3.0):
        return True, ""

    monkeypatch.setattr(resolver, "tiktok_reachable", reachable or both_reachable)
    return asyncio.run(scenario())


# ---- 通过 --------------------------------------------------------------------------------

def test_a_normal_run_sends_two_get_requests_without_cookie_and_records_the_baseline(monkeypatch):
    fake = Fake()
    out = probe(fake, monkeypatch)
    assert out["ok"] is True and out["failed"] == [] and out["requests"] == 2
    assert out["checks"] == {"tcp": "ok", "room_api": "ok", "webcast_api": "ok"}
    assert out["baseline"] == {"room_api": ["data", "statusCode"], "webcast_api": ["data", "status_code"]}
    assert [r["path"] for r in fake.seen] == ["/api-live/user/room/", "/webcast/room/info/"]
    assert all("Cookie" not in r["headers"] and "cookie" not in {k.lower() for k in r["headers"]} for r in fake.seen)
    assert fake.seen[1]["query"]["room_id"] == "1"
    assert re.fullmatch(r"[a-z0-9]{24}", fake.seen[0]["query"]["uniqueId"])


def test_the_unique_id_differs_every_run(monkeypatch):
    ids = set()
    for _ in range(3):
        fake = Fake()
        probe(fake, monkeypatch)
        ids.add(fake.seen[0]["query"]["uniqueId"])
    assert len(ids) == 3 and all(re.fullmatch(r"[a-z0-9]{24}", i) for i in ids)


def test_the_status_code_values_do_not_matter_only_the_shape(monkeypatch):
    out = probe(Fake(room=(200, {"statusCode": 19002}), webcast=(200, {"status_code": 30003})), monkeypatch)
    assert out["ok"] is True


# ---- 失败 --------------------------------------------------------------------------------

@pytest.mark.parametrize("room,webcast,expected", [
    ((500, "oops"), (200, WEBCAST_OK), ["http=500"]),
    ((200, ROOM_OK), (502, "bad"), ["http=502"]),
    ((200, "<html>not json</html>"), (200, WEBCAST_OK), ["not_json"]),
    ((200, [1, 2]), (200, WEBCAST_OK), ["not_json"]),
    ((200, {"data": {}}), (200, WEBCAST_OK), ["no_key:statusCode"]),
    ((200, ROOM_OK), (200, {"data": {}}), ["no_key:status_code"]),
    ((404, "x"), (500, "y"), ["http=404", "http=500"]),
])
def test_failure_codes(monkeypatch, room, webcast, expected):
    fake = Fake(room=room, webcast=webcast)
    out = probe(fake, monkeypatch)
    assert out["ok"] is False and out["failed"] == expected and out["hold"] is False
    assert out["requests"] == 2 == len(fake.seen)          # 非 403/429：两个都问到
    assert out["baseline"] is None


def test_a_slow_reply_is_a_timeout(monkeypatch):
    monkeypatch.setattr(resolver, "HTTP_TIMEOUT_SEC", 0.3)
    out = probe(Fake(room=(200, "SLOW")), monkeypatch)
    assert out["ok"] is False and out["failed"][0] == "timeout"


def test_a_refused_connection_is_reported_by_the_exception_name(monkeypatch):
    async def scenario():
        return await api_probe.run_probe(room_api="http://127.0.0.1:9/a?u={user}",
                                         webcast_api="http://127.0.0.1:9/b?r={room}")

    async def reachable(host, port=443, timeout=3.0):
        return True, ""

    monkeypatch.setattr(resolver, "tiktok_reachable", reachable)
    out = asyncio.run(scenario())
    assert out["ok"] is False and out["failed"] == ["ClientConnectorError", "ClientConnectorError"]


# ---- 403 / 429：立刻停 --------------------------------------------------------------------------

@pytest.mark.parametrize("code", [403, 429])
def test_a_room_api_hold_status_stops_before_the_second_request(monkeypatch, code):
    fake = Fake(room=(code, "no"))
    out = probe(fake, monkeypatch)
    assert out["hold"] is True and out["ok"] is None and out["requests"] == 1 and len(fake.seen) == 1
    assert out["failed"] == ["http={}".format(code)]


@pytest.mark.parametrize("code", [403, 429])
def test_a_webcast_api_hold_status_also_holds(monkeypatch, code):
    fake = Fake(webcast=(code, "no"))
    out = probe(fake, monkeypatch)
    assert out["hold"] is True and out["ok"] is None and out["requests"] == 2
    assert out["checks"]["room_api"] == "ok" and out["checks"]["webcast_api"] == "http={}".format(code)


# ---- 基线 --------------------------------------------------------------------------------

def test_a_missing_baseline_key_is_a_shape_change_but_new_keys_are_fine(monkeypatch):
    base = {"room_api": ["data", "statusCode"], "webcast_api": ["data", "status_code"]}
    out = probe(Fake(room=(200, {"statusCode": 0})), monkeypatch, baseline=base)         # 少了 data
    assert out["ok"] is False and out["failed"] == ["shape_changed:data"]
    out = probe(Fake(room=(200, dict(ROOM_OK, extra=1)), webcast=(200, dict(WEBCAST_OK, extra=2))),
                monkeypatch, baseline=base)                                              # 多出新键不算
    assert out["ok"] is True and out["baseline"] is None                                 # 基线已有，不再覆盖


# ---- TCP 三种结果 ------------------------------------------------------------------------------

def _reach(down):
    async def reachable(host, port=443, timeout=3.0):
        return (False, "timeout") if host in down else (True, "")
    return reachable


def test_both_hosts_unreachable_is_offline_and_sends_nothing(monkeypatch):
    fake = Fake()
    out = probe(fake, monkeypatch, reachable=_reach({"www.tiktok.com", "webcast.tiktok.com"}))
    assert out["offline"] is True and out["ok"] is None and out["requests"] == 0 and fake.seen == []


def test_one_unreachable_host_is_a_failure_without_any_http(monkeypatch):
    fake = Fake()
    out = probe(fake, monkeypatch, reachable=_reach({"webcast.tiktok.com"}))
    assert out["ok"] is False and out["failed"] == ["tcp_fail:webcast.tiktok.com"]
    assert out["requests"] == 0 and fake.seen == [] and out["offline"] is False


def test_the_reachability_tuple_is_never_used_as_a_boolean(monkeypatch):
    """(False, "timeout") 这个元组是真值：写成 if await tiktok_reachable(...) 会永远当成连得上。"""
    out = probe(Fake(), monkeypatch, reachable=_reach({"www.tiktok.com"}))
    assert out["failed"] == ["tcp_fail:www.tiktok.com"]


def test_tcp_probes_use_the_two_tiktok_hosts(monkeypatch):
    asked = []

    async def reachable(host, port=443, timeout=3.0):
        asked.append((host, port))
        return True, ""

    probe(Fake(), monkeypatch, reachable=reachable)
    assert asked == [("www.tiktok.com", 443), ("webcast.tiktok.com", 443)]


# ---- 不许项 -------------------------------------------------------------------------------------

def test_in_pytest_a_non_local_address_sends_nothing(monkeypatch):
    called = []

    async def reachable(host, port=443, timeout=3.0):
        called.append(host)
        return True, ""

    monkeypatch.setattr(resolver, "tiktok_reachable", reachable)
    out = asyncio.run(api_probe.run_probe())              # 默认地址是 *.tiktok.com
    assert out["checks"] == {"all": "not_probed_in_tests"} and out["ok"] is None and out["requests"] == 0
    assert called == []


def test_the_default_addresses_are_tiktok_hosts_only():
    from urllib.parse import urlsplit
    hosts = {urlsplit(resolver._ROOM_API).hostname, urlsplit(resolver._WEBCAST_API).hostname}
    assert hosts == set(api_probe.TCP_HOSTS)
    assert all(h.endswith(".tiktok.com") for h in hosts)


def test_the_probe_never_reads_a_login_or_touches_the_anonymous_clock(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("探针不许碰浏览器登录")

    async def aboom(*a, **k):
        raise AssertionError("探针不许碰浏览器登录")

    monkeypatch.setattr(resolver, "_read_login", boom)
    monkeypatch.setattr(resolver, "_cookie_header_with_budget", aboom)
    monkeypatch.setattr(resolver, "_login_with_budget", aboom)
    monkeypatch.setitem(resolver._ANON, "last", 123.0)
    before = set(sys.modules)
    out = probe(Fake(), monkeypatch)
    assert out["ok"] is True
    assert resolver._ANON["last"] == 123.0
    assert not [m for m in set(sys.modules) - before if m.endswith("browser_login")]


def test_the_source_never_imports_browser_login_and_has_no_dotted_baseline_key():
    from pathlib import Path
    root = Path(__file__).resolve().parent.parent / "app"
    text = (root / "api_probe.py").read_text(encoding="utf-8")
    code = text.replace("不 import browser_login", "")
    assert "import browser_login" not in code and "from .browser_login" not in code and "from . import browser_login" not in code
    assert "_get_json" not in text.replace("不用 _get_json", "")
    for name in ("api_probe.py", "pipeline_probe.py"):
        assert "api_probe.baseline" not in (root / name).read_text(encoding="utf-8")


def test_the_result_carries_no_response_body_or_unique_id(monkeypatch):
    fake = Fake()
    out = probe(fake, monkeypatch)
    blob = json.dumps(out)
    assert fake.seen[0]["query"]["uniqueId"] not in blob and "roomId" not in blob


# ---- 两次请求之间再看一眼是不是忙了 --------------------------------------------------------------

def test_busy_between_the_two_requests_abandons_the_run_after_the_first(monkeypatch):
    fake = Fake()
    out = probe(fake, monkeypatch, busy=lambda: True)
    assert out["aborted"] is True and out["ok"] is None and out["failed"] == []
    assert out["requests"] == 1 and [r["path"] for r in fake.seen] == ["/api-live/user/room/"]
    assert out["baseline"] is None


def test_busy_is_asked_only_between_the_requests_and_not_busy_changes_nothing(monkeypatch):
    asked = []
    fake = Fake()
    out = probe(fake, monkeypatch, busy=lambda: asked.append(1) or False)
    assert len(asked) == 1                              # 第一个请求之前不问（起跑时的空闲检查在调用方）
    assert out["aborted"] is False and out["ok"] is True and out["requests"] == 2


def test_busy_is_also_honoured_when_the_first_request_failed(monkeypatch):
    fake = Fake(room=(500, "no"))
    out = probe(fake, monkeypatch, busy=lambda: True)
    assert out["aborted"] is True and out["failed"] == [] and len(fake.seen) == 1


def test_without_a_busy_function_the_run_is_unchanged(monkeypatch):
    out = probe(Fake(), monkeypatch)
    assert out["aborted"] is False and out["requests"] == 2
