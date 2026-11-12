"""「没有读到 TikTok 登录」那条持续提示（login-unreadable）可以点 × 关掉（2026-11-11 用户决定）。

起因：Safari 被系统拒绝读取，中控不打算给 Python 开「完全磁盘访问权限」，那条黄条从开场一直挂到下播，关不掉。
现在：
  - 中控点 × → 页面发 dismiss_incident → 服务端撤掉（所有页面、手机同看一起收起，刷新也不再冒出来）；
  - 这次运行里，之后的解析在登录优先那一层看到同样的观察（哪个浏览器、什么结果）：不再挂；
  - 三种情况照常再挂：这次解析以 TikTok 不给流地址收场（等待那句正指着顶部这条提示；同一轮查流地址里只强挂
    一次，中控在重试的间隙关掉的不再弹回来）；观察变了；读到过登录以后又读不到（解析读到、重查读到都算）；
  - 「我加好了，再查一次」不会把关掉的那一条带回来；重查改写过的那一条被关掉，记的是改写后的那种观察；
  - 只记在内存里：程序重开后照常挂一次。那几步在自检「浏览器登录态」那一行里还看得到。
时钟跳变那一条的 × 在 tests/test_clock_gap_dismiss.py；页面那一半在 tests/incident-dismiss.test.mjs。
全部用替身：假的 probe、假的解析记录，不读真实浏览器数据、不联网。主播名是虚构的。
"""
import asyncio

import pytest

from app import browser_login as bl
from app import resolver
from app.pipeline import Pipeline
from app.resolver import ResolveError
from tests.helpers import run
from tests.test_browser_login_recheck import FakeProbe, incident_messages, notices, raise_blocked_notice, wire
from tests.test_login_first import API_FLV, INCIDENT

ROOM = "https://www.tiktok.com/@ficticia_cierre/live"
REAL_SLEEP = asyncio.sleep
BLOCKED = {"safari": bl.BLOCKED}
NO_SIGN_IN = {"safari": bl.NOT_LOGGED_IN}


def first_layer(login, browser=None):
    """一次解析里登录优先那一层的记录：browser 有名字 = 读到了可用的登录。"""
    return [{"layer": resolver.LOGIN_LAYER, "outcome": "ok" if browser else "no_login", "browser": browser,
             "login": dict(login)}]


def blocked(monkeypatch, tmp_path, probe=None):
    """Safari 被系统拒绝读取、那条提示已经挂着的 Pipeline。"""
    p, server = wire(monkeypatch, tmp_path, probe or FakeProbe({"safari": bl.BLOCKED, "chrome": bl.OK}))
    return p, server, raise_blocked_notice(p)


def close(p, shown):
    """中控点了 ×：页面带着它看到的那一条的 ts。"""
    return run(p.handle_control({"type": "dismiss_incident", "id": INCIDENT, "ts": shown["ts"]}))


def shown(p):
    return p._incident_shown(INCIDENT)


def test_the_close_button_takes_the_banner_down_for_every_page(monkeypatch, tmp_path, capsys):
    p, server, seen = blocked(monkeypatch, tmp_path)
    assert INCIDENT == "login-unreadable" and INCIDENT in Pipeline.DISMISSABLE_INCIDENTS
    assert close(p, seen) is True
    assert shown(p) is None and INCIDENT not in server.config["incidents"]
    last = incident_messages(server)[-1]
    assert last["level"] == "clear" and last["id"] == INCIDENT
    assert "[提示] 中控关掉了提示：login-unreadable" in capsys.readouterr().out
    # 已经收起了再点一次（两个页面同时点了 ×，后到的那条）：什么也不做
    assert close(p, seen) is False


def test_the_same_observation_does_not_bring_it_back(monkeypatch, tmp_path):
    """关掉以后：拿到了流地址的解析、别的原因失败的解析（主播没在播……），看到的还是同样的观察，都不再挂。
    同一次解析里后面几层借到了谁的登录不算观察变了。"""
    p, server, seen = blocked(monkeypatch, tmp_path)
    close(p, seen)
    sent = len(server.messages)
    for _ in range(3):
        run(p._sync_login_incident(first_layer(BLOCKED)))
        run(p._sync_login_incident(first_layer(BLOCKED), {"safari": bl.BLOCKED, "chrome": bl.OK}))
        run(p._sync_login_incident(first_layer(BLOCKED), {"safari": bl.BLOCKED, "chrome": bl.NOT_LOGGED_IN}))
    assert shown(p) is None and server.messages[sent:] == []


def test_a_lookup_tiktok_refused_brings_it_back_and_it_can_be_closed_again(monkeypatch, tmp_path):
    p, server, seen = blocked(monkeypatch, tmp_path)
    close(p, seen)
    run(p._sync_login_incident(first_layer(BLOCKED), dict(BLOCKED), needed=True))
    again = shown(p)
    assert again and again["level"] == "warn" and again["recheck"] is True
    # 挂回来以后照常留着：下一次拿到了流地址也不自己收
    run(p._sync_login_incident(first_layer(BLOCKED)))
    assert shown(p)
    assert close(p, shown(p)) is True
    run(p._sync_login_incident(first_layer(BLOCKED)))
    assert shown(p) is None


def test_a_different_observation_brings_it_back(monkeypatch, tmp_path):
    """关掉的是「Safari 被系统拒绝读取」；之后变成读得到、里面没有登录（比如开了权限）：那是新的一句，照常挂。
    记的只是最后关掉的那一种：再变回去也照常挂。"""
    p, server, seen = blocked(monkeypatch, tmp_path)
    close(p, seen)
    run(p._sync_login_incident(first_layer(NO_SIGN_IN)))
    now = shown(p)
    assert now and "recheck" not in now
    close(p, now)
    run(p._sync_login_incident(first_layer(NO_SIGN_IN)))
    assert shown(p) is None
    run(p._sync_login_incident(first_layer(BLOCKED)))
    assert shown(p) and shown(p)["recheck"] is True


def test_reading_the_login_once_makes_the_next_refusal_a_new_one(monkeypatch, tmp_path):
    p, server, seen = blocked(monkeypatch, tmp_path)
    close(p, seen)
    run(p._sync_login_incident(first_layer({"safari": bl.OK}, browser="safari")))
    assert shown(p) is None
    run(p._sync_login_incident(first_layer(BLOCKED)))
    assert shown(p) and shown(p)["recheck"] is True


def test_checking_again_does_not_bring_a_closed_banner_back(monkeypatch, tmp_path):
    """「我加好了，再查一次」（自检那一行上还有这个按钮）：结果照样说一句，关掉的那一条不回来。"""
    probe = FakeProbe({"safari": bl.BLOCKED, "chrome": bl.OK}, {"safari": bl.NOT_LOGGED_IN, "chrome": bl.OK})
    p, server, seen = blocked(monkeypatch, tmp_path, probe)
    close(p, seen)
    run(p._recheck_browser_login())                 # 还是系统拒绝读取
    probe.next_round()
    run(p._recheck_browser_login())                 # 读得到了，里面没有登录
    assert shown(p) is None
    assert notices(server) == [bl.recheck_notice(BLOCKED), bl.recheck_notice(NO_SIGN_IN)]


def test_closing_a_banner_the_recheck_rewrote_remembers_what_it_said_then(monkeypatch, tmp_path):
    """挂着的是「系统拒绝读取」，重查看到读得到、没有登录，那一条改写成叫人去登录的那种；这时点 ×，
    之后的解析看到「没有登录」不再挂。"""
    p, server, _seen = blocked(monkeypatch, tmp_path, FakeProbe({"safari": bl.NOT_LOGGED_IN, "chrome": bl.OK}))
    run(p._recheck_browser_login())
    now = shown(p)
    assert now and "recheck" not in now
    assert close(p, now) is True
    run(p._sync_login_incident(first_layer(NO_SIGN_IN)))
    assert shown(p) is None
    run(p._sync_login_incident(first_layer(BLOCKED)))
    assert shown(p)


def test_closing_what_the_page_saw_does_not_hide_a_rewritten_banner(monkeypatch, tmp_path):
    """页面带的是它看到的那一条的 ts：这期间那一条换了内容，就不收——新的那句中控还没看到。"""
    p, server, seen = blocked(monkeypatch, tmp_path)

    async def scenario():
        await REAL_SLEEP(0.05)                       # Windows 的 time.time() 一格约 16 毫秒：两次的 ts 要分得开
        await p._sync_login_incident(first_layer(NO_SIGN_IN))
        return await p.handle_control({"type": "dismiss_incident", "id": INCIDENT, "ts": seen["ts"]})

    assert run(scenario()) is False
    assert shown(p) and shown(p)["ts"] != seen["ts"]


def test_a_close_that_arrives_while_the_banner_is_still_going_out_is_remembered(monkeypatch, tmp_path):
    """那一条在广播一开始就进了服务端的记录，页面这时已经能点 ×：广播还没发完（别的页面卡着）时到的 ×，也记得住。"""
    p, server = wire(monkeypatch, tmp_path, FakeProbe({"safari": bl.BLOCKED, "chrome": bl.OK}))
    real, once = server.broadcast, []

    async def broadcast(msg):
        await real(msg)
        if msg.get("id") == INCIDENT and msg.get("level") == "warn" and not once:
            once.append(1)
            assert await p.handle_control({"type": "dismiss_incident", "id": INCIDENT, "ts": msg["ts"]}) is True

    monkeypatch.setattr(server, "broadcast", broadcast)
    run(p._sync_login_incident(first_layer(BLOCKED)))
    assert once and shown(p) is None
    run(p._sync_login_incident(first_layer(BLOCKED)))
    assert shown(p) is None


def test_a_banner_that_came_back_is_not_still_counted_as_closed(monkeypatch, tmp_path):
    """关掉 → TikTok 不给流地址又挂出（没有再关）→ 之后登录优先那一层读到了登录、撤掉 → 再往后又是同样的观察：
    照常挂。挂回来的那一条中控没有关过，之前那次关闭不再算数。"""
    p, server, seen = blocked(monkeypatch, tmp_path)
    close(p, seen)
    run(p._sync_login_incident(first_layer(BLOCKED), dict(BLOCKED), needed=True))
    assert shown(p)
    assert p._login_dismissed is None
    run(p._sync_login_incident(first_layer({"safari": bl.OK}, browser="safari")))
    assert shown(p) is None
    run(p._sync_login_incident(first_layer(BLOCKED)))
    assert shown(p) and shown(p)["recheck"] is True


def test_checking_again_and_finding_the_sign_in_makes_the_next_refusal_a_new_one(monkeypatch, tmp_path):
    """关掉以后去开了权限，「我加好了，再查一次」读到了登录；之后又被系统拒绝读取：那是新的一回事，照常挂。"""
    p, server, seen = blocked(monkeypatch, tmp_path, FakeProbe({"safari": bl.OK, "chrome": bl.OK}))
    close(p, seen)
    run(p._recheck_browser_login())
    assert shown(p) is None
    run(p._sync_login_incident(first_layer(BLOCKED)))
    assert shown(p) and shown(p)["recheck"] is True


def test_a_lookup_that_gets_the_stream_url_does_not_bring_it_back(monkeypatch, tmp_path):
    """走真的 _resolve_media：拿到了流地址，登录优先那一层还是同样的观察——关掉的那一条不回来，重连时也一样。"""
    p, server, seen = blocked(monkeypatch, tmp_path)

    async def found(url, cookies=None, cookies_browser="auto", trace=None):
        if trace is not None:
            trace.append({"layer": resolver.LOGIN_LAYER, "outcome": "no_login", "ms": 3, "login": dict(BLOCKED)})
        return API_FLV

    monkeypatch.setattr(resolver, "resolve_stream_url", found)
    close(p, seen)
    sent = len(incident_messages(server))
    assert asyncio.run(p._resolve_media(ROOM)) == API_FLV
    assert asyncio.run(p._resolve_media(ROOM, reconnect=1)) == API_FLV
    assert shown(p) is None and len(incident_messages(server)) == sent


def test_closing_it_between_the_retries_keeps_it_closed_for_the_rest_of_that_lookup(monkeypatch, tmp_path):
    """TikTok 不给流地址、自动重试的那一轮：第一次失败把关掉过的那一条挂回来；中控在重试的间隙又点了 ×，
    后面几次尝试不再把它弹回来。下一轮查流地址（重连）又是 TikTok 不给：照常再挂一次。"""
    p, server, seen = blocked(monkeypatch, tmp_path)
    p.BROWSER_ONLY_RETRY_SEC = 0.0
    monkeypatch.setattr(resolver, "_login_first_browsers", lambda cookies_browser: ("safari",))
    calls = []

    async def fail(url, cookies=None, cookies_browser="auto", trace=None):
        calls.append(url)
        if len(calls) == 2:                          # 第二次尝试开始前：第一次失败挂回来的那一条，中控点了 ×
            assert await p.handle_control({"type": "dismiss_incident", "id": INCIDENT,
                                           "ts": shown(p)["ts"]}) is True
        if trace is not None:
            trace.append({"layer": resolver.LOGIN_LAYER, "outcome": "no_login", "ms": 3, "login": dict(BLOCKED)})
        raise ResolveError("refused", kind="browser_only", login=dict(BLOCKED))

    monkeypatch.setattr(resolver, "resolve_stream_url", fail)
    close(p, seen)
    with pytest.raises(ResolveError):
        asyncio.run(p._resolve_media(ROOM))
    assert len(calls) == Pipeline.BROWSER_ONLY_RETRIES and shown(p) is None
    with pytest.raises(ResolveError):
        asyncio.run(p._resolve_media(ROOM, reconnect=1))
    assert shown(p)


@pytest.mark.parametrize("kind,back", [("browser_only", True), ("offline", False)])
def test_only_the_lookup_tiktok_refused_lifts_the_dismissal(kind, back, monkeypatch, tmp_path):
    """走真的 _resolve_media：TikTok 不给流地址（browser_only）的那种失败，等待那句会说「步骤见顶部那条提示」，
    关掉过也重新挂出；别的失败（主播没在播）不挂。"""
    p, server, seen = blocked(monkeypatch, tmp_path)
    p.BROWSER_ONLY_RETRY_SEC = 0.0
    monkeypatch.setattr(resolver, "_login_first_browsers", lambda cookies_browser: ("safari",))

    async def fail(url, cookies=None, cookies_browser="auto", trace=None):
        if trace is not None:
            trace.append({"layer": resolver.LOGIN_LAYER, "outcome": "no_login", "ms": 3, "login": dict(BLOCKED)})
        raise ResolveError("refused", kind=kind, login=dict(BLOCKED))

    monkeypatch.setattr(resolver, "resolve_stream_url", fail)
    close(p, seen)
    with pytest.raises(ResolveError):
        asyncio.run(p._resolve_media(ROOM))
    assert bool(shown(p)) is back
    waits = [str(m.get("detail") or "") for m in server.messages if m.get("type") == "status"]
    assert any("步骤见顶部那条提示" in w for w in waits) is back
