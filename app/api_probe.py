"""每天问一次 TikTok 直播间接口的「探针」：接口还回不回话、回话的样子（顶层有哪些键）变没变。

问的是「接口还活着、回话的样子没变」，不是「某个房间现在在不在播」，所以不需要任何房间，也不需要他的登录。
每次运行最多 2 个 HTTP 请求（两个接口各一个 GET）加 2 次 TCP 建连，串行，不并发。

它发现不了的（别夸大）：某个房间 TikTok 不给流地址；流地址里各档位的结构变了（_pick_stream 吃的那一层）；
data.user.roomId、data.user.status 这类深一层的字段（程序真正依赖的，探针只看回话顶上那一层的键）；直播页里的字段；
弹幕那条路；yt-dlp 坏了。

绝对不许：读任何浏览器的 cookie（不 import browser_login，不调 _cookie_header_with_budget、_login_with_budget、_read_login）；
请求头里带 Cookie；碰 resolver._ANON（不用 _get_json，它会记「上一次匿名请求时刻」）；碰弹幕那条路；
向非 TikTok 的主机发请求；把结果发给任何服务器（结果只写本机，由 app/pipeline_probe.py 写）。
pytest 里（PYTEST_CURRENT_TEST）两个接口地址的主机不是本机时一个请求也不发（run_probe 入口的保险）；
_probe_get 自己不加主机白名单——测试要把两个地址指到本机的假服务器。

本文件不产出界面文字，只返回 ASCII 失败代码；中文说明由 app/pipeline_probe.py 拼。
基线（两个回话的顶层键名集合）存进设置键 api_probe 的 baseline 字段，由 pipeline_probe 读写；这里只拿它来比。
"""
import asyncio
import json
import os
import secrets
import string
import time
from urllib.parse import urlsplit

import aiohttp

from . import resolver
from .nethttp import read_all

TCP_HOSTS = ("www.tiktok.com", "webcast.tiktok.com")
TCP_PORT = 443
TCP_TIMEOUT_SEC = 3.0
LOCAL_HOSTS = ("127.0.0.1", "localhost")      # pytest 里只有这两个主机的地址才真的发请求
BODY_LIMIT = 1024 * 1024
HOLD_STATUSES = (403, 429)                    # 回这两个：立刻停，不再发后面的请求
ROOM_KEY = "statusCode"                       # 房间接口回话顶层必须有的键（取值不管）
WEBCAST_KEY = "status_code"
UNIQUE_ID_LEN = 24
NOT_PROBED_IN_TESTS = "not_probed_in_tests"


def random_unique_id():
    """每次随机的 24 位小写字母数字：不是任何真实账号，不能写死（写死的名字有一天可能真有人注册）。"""
    alphabet = string.ascii_lowercase + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(UNIQUE_ID_LEN))


def _host_of(url):
    try:
        return urlsplit(str(url)).hostname
    except ValueError:
        return None


def _only_local(*urls):
    return all(_host_of(u) in LOCAL_HOSTS for u in urls)


def _result():
    return {"ok": None, "checks": {}, "failed": [], "requests": 0, "offline": False, "hold": False,
            "baseline": None, "ms": 0, "aborted": False}


async def _probe_get(session, url):
    """GET 一次，返回 (状态码或 None, 解析出的 JSON 对象或 None, 失败代码或 None)。

    请求头用 resolver._BROWSER_HEADERS 的副本，没有 Cookie；不跟重定向（跟到别的主机就违反了不向非 TikTok 主机发请求）；
    不碰 resolver._ANON。失败代码只写观察：http=<码>、not_json、timeout、<异常类名>。"""
    headers = dict(resolver._BROWSER_HEADERS)
    try:
        async with session.get(url, headers=headers, allow_redirects=False) as resp:
            status = resp.status
            if status != 200:
                return status, None, "http={}".format(status)
            raw = await read_all(resp, BODY_LIMIT)
    except asyncio.TimeoutError:
        return None, None, "timeout"
    except Exception as exc:
        return None, None, type(exc).__name__
    if not raw:
        return 200, None, "not_json"
    try:
        data = json.loads(raw.decode("utf-8", errors="replace"))
    except ValueError:
        return 200, None, "not_json"
    if not isinstance(data, dict):
        return 200, None, "not_json"
    return 200, data, None


def _judge(name, key, data, baseline_keys):
    """拿到一个 JSON 对象之后：顶层要有 key；基线里的键不能缺（多出来的新键不算失败）。返回失败代码或 None。"""
    if key not in data:
        return "no_key:{}".format(key)
    if isinstance(baseline_keys, (list, tuple)):
        missing = [k for k in baseline_keys if isinstance(k, str) and k not in data]
        if missing:
            return "shape_changed:{}".format(",".join(sorted(missing)))
    return None


async def run_probe(room_api=None, webcast_api=None, baseline=None, busy=None):
    """跑一次探针。返回 dict：
      ok        True 通过 / False 失败 / None 没有结论（本机没网、pytest 里不探）
      checks    {检查名: "ok" 或失败代码}，检查名是 tcp、room_api、webcast_api（或 all）
      failed    失败代码列表（只有 ASCII）
      requests  这一次发出的 HTTP 请求数（0、1、2）；「带请求的运行」= 至少发出过 1 个
      offline   两个主机 TCP 都连不上（本机没网）：不发 HTTP、不算失败
      hold      任一个请求回了 403 或 429：立刻停，不再发后面的
      baseline  第一次通过时拿到的 {"room_api": [键…], "webcast_api": [键…]}，其余时候是 None
      ms        用了多少毫秒
      aborted   两次请求之间 busy() 说忙了（用户点了开始、正在解析）：放弃这一次，不再发后面的，调用方不计数、不记状态
    两个地址默认取 resolver._ROOM_API、resolver._WEBCAST_API（测试里传本机假服务器的地址）；baseline 是设置键 api_probe
    里已存的基线（没有就是 None）。busy 是个不带参数的函数（可以没有）：发第二个请求之前问一次，返回真就放弃。"""
    t0 = time.monotonic()
    result = _result()
    room_api = resolver._ROOM_API if room_api is None else room_api
    webcast_api = resolver._WEBCAST_API if webcast_api is None else webcast_api

    def done():
        result["ms"] = int((time.monotonic() - t0) * 1000)
        return result

    if os.environ.get("PYTEST_CURRENT_TEST") and not _only_local(room_api, webcast_api):
        result["checks"]["all"] = NOT_PROBED_IN_TESTS
        return done()

    # 1. TCP：只 DNS + 建连，不发 HTTP。resolver.tiktok_reachable 返回 (ok, why) 元组，不是布尔
    unreachable = []
    for host in TCP_HOSTS:
        ok, _why = await resolver.tiktok_reachable(host, TCP_PORT, TCP_TIMEOUT_SEC)
        if not ok:
            unreachable.append(host)
    if len(unreachable) == len(TCP_HOSTS):
        result["offline"] = True
        result["checks"]["tcp"] = "offline"
        return done()
    if unreachable:
        code = "tcp_fail:{}".format(unreachable[0])
        result["ok"] = False
        result["checks"]["tcp"] = code
        result["failed"].append(code)
        return done()
    result["checks"]["tcp"] = "ok"

    # 2. 两个接口各一个 GET
    base = baseline if isinstance(baseline, dict) else {}
    seen = {}
    plan = (("room_api", room_api.format(user=random_unique_id()), ROOM_KEY),
            ("webcast_api", webcast_api.format(room=1), WEBCAST_KEY))
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=resolver.HTTP_TIMEOUT_SEC)) as session:
        for index, (name, url, key) in enumerate(plan):
            if index > 0 and busy is not None and busy():      # 第二个请求之前再看一眼：忙了就放弃这一次
                result["aborted"] = True
                result["ok"] = None
                result["failed"] = []
                return done()
            result["requests"] += 1
            status, data, code = await _probe_get(session, url)
            if status in HOLD_STATUSES:
                result["hold"] = True
                result["ok"] = None
                result["checks"][name] = code
                result["failed"].append(code)
                return done()
            if code is None:
                code = _judge(name, key, data, base.get(name))
            if code is None:
                result["checks"][name] = "ok"
                seen[name] = sorted(str(k) for k in data)
            else:
                result["checks"][name] = code
                result["failed"].append(code)
    result["ok"] = not result["failed"]
    if result["ok"] and not (isinstance(base.get("room_api"), list) and isinstance(base.get("webcast_api"), list)):
        result["baseline"] = {"room_api": seen["room_api"], "webcast_api": seen["webcast_api"]}
    return done()
