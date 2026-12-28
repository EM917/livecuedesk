"""借浏览器里的 TikTok 登录：读不到时要分清是哪一种读不到。

2026-09-17 实测（macOS 27）：Chrome 和 Safari 都是**系统拒绝读取**，两个借登录的层
记下的却都是「no_cookie」。这里每个用例都用假的读取函数、临时目录里自己建的库，
不读真实浏览器数据、不解密、不连网。

SENTINEL 是假 cookie 的值：它只许出现在发给 TikTok 的 Cookie 头里，任何 why、print、
审计记录、异常文本里出现都算泄漏。
"""
import asyncio
import json
import os
import re
import sqlite3
import struct
import sys
import time
import types
from pathlib import Path
from types import SimpleNamespace

import pytest

from app import browser_login as bl
from app import i18n
from app import pipeline as pipeline_mod
from app import resolver, selfcheck
from app.i18n import CJK
from app.pipeline import Pipeline, browser_only_message
from tests.helpers import run
from tests.i18n_rules import EN_CAUSAL, EN_LABELS, ZH_CAUSAL

SENTINEL = "S3NTINEL-c00kie-VALUE-9f2e"
GUESSED_LABELS = ("年龄", "限流", "封禁", "多半")


class FakeCookie:
    def __init__(self, domain, name, value=SENTINEL):
        self.domain, self.name, self.value = domain, name, value


def _mac_home(monkeypatch, tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(bl, "_home", lambda: str(home))
    return home


def test_store_paths_use_the_native_separator(monkeypatch, tmp_path):
    """常量里的相对路径用 / 写，拼出来必须全是本机分隔符：Windows 上混用分隔符的路径
    和 pathlib 的规范路径做字符串比较对不上，模拟「拒绝列目录」的用例会整片失效。"""
    home = _mac_home(monkeypatch, tmp_path)
    expected = {
        "chrome": [home / "Library" / "Application Support" / "Google" / "Chrome"],
        "brave": [home / "Library" / "Application Support" / "BraveSoftware" / "Brave-Browser"],
        "firefox": [home / "Library" / "Application Support" / "Firefox" / "Profiles"],
        "safari": [home / "Library" / "Cookies",
                   home / "Library" / "Containers" / "com.apple.Safari" / "Data" / "Library" / "Cookies"],
    }
    for browser, dirs in expected.items():
        assert list(bl.store_dirs(browser)) == [str(d) for d in dirs]
    assert bl._under("C:\\home" if os.sep == "\\" else "/home", "a/b c/d") == os.path.join(
        "C:\\home" if os.sep == "\\" else "/home", "a", "b c", "d")


def _chrome_dir(home):
    d = home / "Library" / "Application Support" / "Google" / "Chrome"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _refuse_listing(monkeypatch, refused):
    real = os.listdir

    def listdir(path="."):
        if str(path) == str(refused):
            raise PermissionError(1, "Operation not permitted", str(path))
        return real(path)

    monkeypatch.setattr(os, "listdir", listdir)


class _Calls(list):
    """假读取函数被叫到的浏览器，按顺序；profiles 是每次收到的 profile= 参数。"""

    def __init__(self):
        super().__init__()
        self.profiles = []


def _extractor(monkeypatch, behaviour):
    """behaviour：{浏览器: 异常实例 或 cookie 列表}。"""
    calls = _Calls()

    def extract(browser, profile=None):
        calls.append(browser)
        calls.profiles.append(profile)
        got = behaviour[browser]
        if isinstance(got, BaseException):
            raise got
        return got

    monkeypatch.setattr(bl, "_load_extractor", lambda: extract)
    return calls


def _chrome_not_found():
    # yt-dlp 2026.08.19 的原话：它列不了目录，于是「找不到 cookie 库」
    return FileNotFoundError('could not find chrome cookies database in '
                             '"/Users/x/Library/Application Support/Google/Chrome"')


def _safari_denied():
    return PermissionError(1, "Operation not permitted",
                           "/Users/x/Library/Containers/com.apple.Safari/Data/Library/"
                           "Cookies/Cookies.binarycookies")


# ---- 一个代码一条 --------------------------------------------------------

def test_safari_permission_error_is_blocked_by_system(monkeypatch, tmp_path):
    _mac_home(monkeypatch, tmp_path)
    _extractor(monkeypatch, {"safari": _safari_denied()})
    assert bl.read_login("safari") == bl.LoginRead(None, "blocked_by_system")


def test_macos27_chrome_shape_is_blocked_by_system(monkeypatch, tmp_path):
    """读取函数说「找不到 cookie 库」，而数据目录明明在、只是系统不让列——
    这是系统拒绝，不是没装、更不是没有 cookie。"""
    home = _mac_home(monkeypatch, tmp_path)
    _refuse_listing(monkeypatch, _chrome_dir(home))
    _extractor(monkeypatch, {"chrome": _chrome_not_found()})
    assert bl.read_login("chrome") == bl.LoginRead(None, "blocked_by_system")


def test_missing_store_is_no_browser_data(monkeypatch, tmp_path):
    home = _mac_home(monkeypatch, tmp_path)
    _extractor(monkeypatch, {"chrome": _chrome_not_found()})
    assert bl.read_login("chrome").code == "no_browser_data"      # 目录不存在
    _chrome_dir(home)
    assert bl.read_login("chrome").code == "no_browser_data"      # 目录在、列得了、没有库


def test_readable_store_without_tiktok_is_no_tiktok_cookie(monkeypatch, tmp_path):
    _mac_home(monkeypatch, tmp_path)
    _extractor(monkeypatch, {"chrome": [FakeCookie(".example.com", "sessionid")]})
    assert bl.read_login("chrome") == bl.LoginRead(None, "no_tiktok_cookie")


def test_tiktok_cookies_without_login_names_is_not_logged_in(monkeypatch, tmp_path):
    """没登录时 tiktok.com 的 cookie 照旧带上去（以前就是这样），只是代码说清楚没登录。"""
    _mac_home(monkeypatch, tmp_path)
    _extractor(monkeypatch, {"chrome": [FakeCookie(".tiktok.com", "ttwid", "w"),
                                        FakeCookie(".tiktok.com", "msToken", "m")]})
    assert bl.read_login("chrome") == bl.LoginRead("ttwid=w; msToken=m", "not_logged_in")


@pytest.mark.parametrize("name", bl.LOGIN_COOKIE_NAMES)
def test_login_cookie_builds_the_same_header_as_before(monkeypatch, tmp_path, name):
    _mac_home(monkeypatch, tmp_path)
    _extractor(monkeypatch, {"chrome": [FakeCookie(".tiktok.com", "ttwid", "w"),
                                        FakeCookie(".other.com", "x", "y"),
                                        FakeCookie("www.tiktok.com", name, "v")]})
    assert bl.read_login("chrome") == bl.LoginRead("ttwid=w; {}=v".format(name), "ok")


def test_anything_else_keeps_only_the_exception_class(monkeypatch, tmp_path):
    _mac_home(monkeypatch, tmp_path)
    _extractor(monkeypatch, {"chrome": RuntimeError("decrypt failed near " + SENTINEL)})
    got = bl.read_login("chrome")
    assert got == bl.LoginRead(None, "error:RuntimeError")
    assert SENTINEL not in repr(got)


def test_read_that_outlives_the_budget_is_keychain_wait(monkeypatch):
    monkeypatch.setattr(resolver, "BROWSER_ATTEMPT_TIMEOUT", 0.05)

    def slow(browser):
        time.sleep(0.4)
        return bl.LoginRead("sessionid=" + SENTINEL, "ok")

    monkeypatch.setattr(resolver, "_read_login", slow)

    async def go():
        note = resolver._fresh_note()
        seen_token = resolver._LOGIN_OBS.set({})
        try:
            header = await resolver._cookie_header_with_budget("chrome")
            return header, note, dict(resolver._LOGIN_OBS.get())
        finally:
            resolver._LOGIN_OBS.reset(seen_token)

    header, note, seen = asyncio.run(go())
    assert header is None
    assert note["why"] == ["chrome: keychain_wait"]
    assert seen == {"chrome": "keychain_wait"}


def test_nothing_real_is_read_under_pytest():
    """不 monkeypatch 的话，测试里既不调读取函数，也不去找真实的用户目录。"""
    assert bl._load_extractor() is None and bl._home() is None
    assert bl.read_login("chrome") == bl.LoginRead(None, "not_read")
    assert bl.probe("chrome") == "not_read" and bl.probe("safari") == "not_read"


@pytest.mark.parametrize("stderr,expected", [
    ("ERROR: [Errno 1] Operation not permitted: '/Users/x/Library/Containers/"
     "com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies'", "blocked_by_system"),
    ("ERROR: [tiktok:live] x: The channel is not currently live", None),
    ("", None),
])
def test_ytdlp_stderr_classification(monkeypatch, tmp_path, stderr, expected):
    _mac_home(monkeypatch, tmp_path)
    assert bl.classify_stderr("safari", stderr) == expected


def test_ytdlp_stderr_could_not_find_database_checks_the_directory(monkeypatch, tmp_path):
    home = _mac_home(monkeypatch, tmp_path)
    line = 'ERROR: could not find chrome cookies database in "{}"'.format(home)
    assert bl.classify_stderr("chrome", line) == "no_browser_data"
    _refuse_listing(monkeypatch, _chrome_dir(home))
    assert bl.classify_stderr("chrome", line) == "blocked_by_system"


# ---- 整条解析：代码进 trace、进 ResolveError.login，值哪里都不进 -------------

_GATED = {"status_code": 4003110, "data": {"prompts": ""}}


class _FakeResponse:
    status, charset = 200, "utf-8"

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


def _wire_resolver(monkeypatch, ytdlp_stderr):
    """真的 _resolve_via_api / _resolve_from_page / _cookie_header_with_budget，
    假的网络：接口一直回 4003110，直播页不带流地址。返回发给 TikTok 的 Cookie 头列表。"""
    sent = []

    class FakeSession:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        def get(self, url, headers=None, **kwargs):
            sent.append((headers or {}).get("Cookie"))
            return _FakeResponse()

    async def room_status(_session, _user):
        return "123", 2

    async def get_json(_session, _url, limit=None, headers=None):
        sent.append((headers or {}).get("Cookie"))
        return _GATED

    async def read_all(_resp, _limit):
        return b"<html>no stream address in this page</html>"

    async def ytdlp(_url, cookies=None, browser=None, timeout=None):
        return 1, "", ytdlp_stderr.get(browser, "ERROR: The channel is not currently live")

    import aiohttp

    from app import nethttp
    monkeypatch.setattr(aiohttp, "ClientSession", FakeSession)
    monkeypatch.setattr(nethttp, "read_all", read_all)
    monkeypatch.setitem(sys.modules, "yt_dlp", types.ModuleType("yt_dlp"))
    monkeypatch.setattr(resolver, "_room_status", room_status)
    monkeypatch.setattr(resolver, "_get_json", get_json)
    monkeypatch.setattr(resolver, "_webkit_available", lambda: False)
    monkeypatch.setattr(resolver, "_run_ytdlp", ytdlp)
    monkeypatch.setattr(resolver, "_browser_order", lambda pref: ("chrome", "safari"))
    monkeypatch.setattr(resolver, "_remember_browser", lambda browser: None)
    return sent


def _resolve_and_fail(trace):
    with pytest.raises(resolver.ResolveError) as exc:
        run(resolver.resolve_stream_url("https://www.tiktok.com/@x/live", trace=trace))
    return exc.value


def test_macos27_run_records_blocked_by_system_in_both_login_layers(monkeypatch, tmp_path,
                                                                     capsys):
    """2026-09-17 那次的原样重放：Chrome 找不到库 + 目录不让列，Safari PermissionError。"""
    home = _mac_home(monkeypatch, tmp_path)
    _refuse_listing(monkeypatch, _chrome_dir(home))
    _extractor(monkeypatch, {"chrome": _chrome_not_found(), "safari": _safari_denied()})
    _wire_resolver(monkeypatch, {
        "chrome": 'ERROR: could not find chrome cookies database in "{}"'.format(home),
        "safari": "ERROR: [Errno 1] Operation not permitted: '/Users/x/Library/Containers/"
                  "com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies'"})
    trace = []
    err = _resolve_and_fail(trace)
    assert err.kind == "browser_only"
    assert err.login == {"chrome": "blocked_by_system", "safari": "blocked_by_system"}
    why = {r["layer"]: r.get("why", "") for r in trace}
    for layer in ("官方接口", "yt-dlp借cookie", "直播页兜底"):
        assert "chrome: blocked_by_system" in why[layer], (layer, why)
        assert "safari: blocked_by_system" in why[layer], (layer, why)
    assert "no_cookie" not in json.dumps(trace, ensure_ascii=False)
    assert "no_cookie" not in capsys.readouterr().out


def test_borrowed_login_is_sent_to_tiktok_and_nowhere_else(monkeypatch, tmp_path, capsys):
    _mac_home(monkeypatch, tmp_path)
    jar = [FakeCookie(".tiktok.com", "sessionid"), FakeCookie(".tiktok.com", "ttwid")]
    _extractor(monkeypatch, {"chrome": jar, "safari": RuntimeError("bad " + SENTINEL)})
    sent = _wire_resolver(monkeypatch, {})
    trace = []
    err = _resolve_and_fail(trace)
    # 登录照旧带给了 TikTok（接口层和直播页层各一次）……
    header = "sessionid={0}; ttwid={0}".format(SENTINEL)
    assert sent.count(header) == 2
    # ……而且只到 TikTok：代码、why、异常、终端输出里都没有值
    assert err.kind == "browser_only"
    assert err.login == {"chrome": "ok", "safari": "error:RuntimeError"}
    everything = "\n".join([json.dumps(trace, ensure_ascii=False), str(err), repr(err),
                            repr(err.login), json.dumps(err.login)])
    captured = capsys.readouterr()
    assert SENTINEL not in everything
    assert SENTINEL not in captured.out and SENTINEL not in captured.err
    assert "chrome: ok" in [r for r in trace if r["layer"] == "直播页兜底"][0]["why"]


def test_page_layer_note_carries_the_code(monkeypatch, tmp_path):
    _mac_home(monkeypatch, tmp_path)
    _extractor(monkeypatch, {"safari": _safari_denied()})

    async def go():
        note = resolver._fresh_note()
        got = await resolver._resolve_from_page("https://www.tiktok.com/@x/live",
                                                browser="safari")
        return got, note

    got, note = asyncio.run(go())
    assert got == (None, False)
    assert note["why"] == ["safari: blocked_by_system"]


# ---- 以 browser_only 收场时给中控的话 -------------------------------------

_FIXED_FACTS = ("代码 4003110", "已尝试 3 次，TikTok 未说明原因")
_PASTE = "将直播间链接和 .flv 地址一起粘贴"


def _advice(message):
    """固定话术之间新接上的那一段：接在代码那句后面、「稍后可重新点」那一行之前。"""
    return message.split("TikTok 未说明原因。", 1)[1].split("\n稍后可重新点", 1)[0]


@pytest.mark.parametrize("login,must_have,must_not_have", [
    ({"chrome": "blocked_by_system", "safari": "blocked_by_system"},
     ["浏览器登录信息：Chrome：未获授权；Safari：未获授权", bl.fda_steps()],
     [bl.LOGIN_STEPS]),
    ({"chrome": "not_logged_in"}, ["Chrome：未找到 TikTok 登录", bl.LOGIN_STEPS],
     ["完全磁盘访问权限"]),
    ({"chrome": "no_tiktok_cookie"}, ["没有 TikTok 数据", bl.LOGIN_STEPS],
     ["完全磁盘访问权限"]),
    ({"chrome": "blocked_by_system", "safari": "not_logged_in"},
     [bl.fda_steps(), bl.LOGIN_STEPS], []),
    # 2026-10-29 那一场：借到了 Chrome 的登录，可登录优先那一步要读的 Safari 被系统拒绝读取。以前这里只说借了
    # Chrome、钉着「不带完全磁盘访问权限」；现在留着 Safari 的观察和那几步（browser_login.fda_needed）
    ({"chrome": "ok", "safari": "blocked_by_system"},
     ["已使用 Chrome 中的 TikTok 登录信息重试，仍未获取流地址。", "Safari：未获授权",
      bl.fda_steps()],
     [bl.LOGIN_STEPS]),
    ({"chrome": "keychain_wait"}, ["Chrome：读取未完成", bl.KEYCHAIN_STEPS], []),
    ({"chrome": "error:RuntimeError"}, ["Chrome：读取出错（RuntimeError）"], []),
])
def test_browser_only_message_matches_what_was_observed(login, must_have, must_not_have):
    message = browser_only_message(3, login)
    for fact in _FIXED_FACTS + (_PASTE,):
        assert fact in message
    # 程序运行时不解析对照房间：没做过的同分钟配对不能写成观察（CLAUDE.md 第八条）
    assert "其它直播间" not in message and "其他直播间" not in message
    for text in must_have:
        assert text in message, text
    for text in must_not_have:
        assert text not in message, text
    assert not any(word in _advice(message) for word in GUESSED_LABELS)


def test_browser_only_message_without_observations_is_the_old_text():
    assert _advice(browser_only_message(3, None)) == ""
    assert _advice(browser_only_message(3, {"chrome": "not_read"})) == ""


# ---- 同一段话的英文（spec §12.1 G11）：一样只写观察和能照做的事 --------------------

# 固定话术里的三件事实。那几句写在 pipeline.browser_only_message 里（M5a 给它写英文），
# 中间接上的 advice 是 browser_login 的（本文件管）。中英文都只写这次真看到的，不写「不是 X 问题」
# （否定句里也不许出现原因标签），也不写程序没做过的对照（CLAUDE.md 第八条；禁用词在 tests/i18n_rules.py 的 EN_LABELS、EN_CAUSAL）
_FIXED_FACTS_EN = ("code 4003110", "Tried 3 times", "TikTok doesn’t say why")
_FDA_PATHS = ["/opt/homebrew/bin/python3.14", "/opt/anaconda3/bin/python3.13"]
# 句号（或右括号）后面紧跟着下一句的大写字母 = 两句英文粘在了一起（中文句子不用空格，
# 英文要）。macOS 开头的那句是小写开头，单独列出来
_GLUED = re.compile(r"\.(?=[A-Z]|macOS\b)|\)(?=[A-Za-z])")


def _assert_plain_english(text, where):
    assert not CJK.search(text), (where, text)
    assert not EN_LABELS.search(text), (where, EN_LABELS.search(text).group(), text)
    assert not EN_CAUSAL.search(text), (where, EN_CAUSAL.search(text).group(), text)
    assert "  " not in text and not _GLUED.search(text), (where, text)


@pytest.mark.parametrize("login,must_have", [
    ({"chrome": "blocked_by_system", "safari": "blocked_by_system"},
     ["Browser sign-ins: Chrome: no access; Safari: no access\n",
      "Turn on Full Disk Access for Python:\n1. Open System Settings > Privacy & Security > Full Disk Access.",
      # 每个路径单独一行（专家审查 I8）
      "(repeat for each file):\n“/opt/homebrew/bin/python3.14”\n“/opt/anaconda3/bin/python3.13”\n"]),
    ({"chrome": "not_logged_in"},
     ["Chrome: no TikTok sign-in found", "Sign in to TikTok in Safari or Chrome, then try again."]),
    ({"chrome": "no_tiktok_cookie"}, ["Chrome: no TikTok data found"]),
    ({"chrome": "blocked_by_system", "safari": "not_logged_in"},
     # 授权那几步之后另起一行（审查第 1 轮）：接在它后面读起来像是在接着讲权限
     ["Full Disk Access", "and repeat step 2.\nSign in to TikTok in Safari or Chrome, then try again.\n"]),
    ({"chrome": "ok", "safari": "blocked_by_system"},
     ["\nTried again with the TikTok sign-in from Chrome. Still no stream URL.\n"
      "Browser sign-ins: Safari: no access\n"
      "This access applies to Python, so other scripts it runs can also read protected data. Turn it off when "
      "no longer needed.\n"
      "Turn on Full Disk Access for Python:\n",
      "(repeat for each file):\n“/opt/homebrew/bin/python3.14”\n“/opt/anaconda3/bin/python3.13”\n"]),
    ({"chrome": "keychain_wait"},
     ["Chrome: reading didn’t finish\n", "If a keychain dialog is on screen, click Always Allow"]),
    ({"chrome": "cannot_decrypt", "edge": "cannot_decrypt"},
     ["access to “Chrome Safe Storage”, “Microsoft Edge Safe Storage”"]),
    ({"chrome": "error:RuntimeError"},
     ["Chrome: error while reading (RuntimeError)", "If this continues, report it to the developer."]),
    # 能读、看不出登没登录：没有对应的步骤，只有观察那一行
    ({"chrome": "readable"},
     ["\nBrowser sign-ins: Chrome: couldn’t tell whether you’re signed in to TikTok\n"]),
    ({"chrome": "readable", "safari": "readable"},
     ["Chrome: couldn’t tell whether you’re signed in to TikTok; Safari: couldn’t tell"]),
])
def test_browser_only_advice_in_english(monkeypatch, login, must_have):
    """browser_login 这一段自己的英文：没有中文、没有贴标签和猜原因的词、句子之间有空格。
    一行一件事，前后都换行、不带空格：4003110 那句要单独成为横幅的第一行，横幅只露它、其余都在详情里（专家审查
    U10）；后面接的「稍后可重新点」是另一件事，也单独一行（审查第 1 轮）。"""
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: list(_FDA_PATHS))
    advice = i18n.render(bl.browser_only_advice(login), "en")
    assert advice.startswith("\n") and advice[1] not in " \n", advice
    assert advice.endswith("\n") and advice[-2] not in " \n", advice
    assert " \n" not in advice and "\n " not in advice and "\n\n" not in advice, advice
    _assert_plain_english(advice.strip(), login)
    for text in must_have:
        assert text in advice, (text, advice)
    assert str(bl.browser_only_advice(login)).rstrip("\n") == _advice(browser_only_message(3, login))


def test_browser_only_message_in_english_keeps_the_fixed_facts(monkeypatch):
    """整句（pipeline 的固定话术 + 这里的 advice）在英文里同样带着三件事实，没有中文、没有
    贴标签和猜原因的词、句子之间恰好一个空格。"""
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: list(_FDA_PATHS))
    for login in (None, {"chrome": "blocked_by_system", "safari": "blocked_by_system"},
                  {"chrome": "ok"}, {"safari": "not_logged_in"}, {"chrome": "readable"},
                  {"chrome": "readable", "safari": "readable"}):
        message = i18n.render(browser_only_message(3, login), "en")
        for fact in _FIXED_FACTS_EN:
            assert fact in message, (fact, message)
        assert "rate limit" not in message.lower()
        _assert_plain_english(message, login)


class _StubServer:
    def __init__(self):
        self.config, self.messages = {}, []

    async def status(self, state, detail="", tone=None):
        self.messages.append(detail)

    async def broadcast(self, msg):
        self.messages.append(msg)


class _StubAudit:
    def __init__(self):
        self.records = []

    def resolve(self, record):
        self.records.append(record)


def test_pipeline_passes_the_observation_through_not_the_text(monkeypatch, tmp_path):
    """resolver 把观察挂在 ResolveError.login 上；pipeline 只看它，不解析错误文本。"""
    from app import settings
    monkeypatch.setattr(settings, "SETTINGS_FILE", tmp_path / "settings.json")
    terms = tmp_path / "banned_terms.txt"
    terms.write_text("", encoding="utf-8")
    monkeypatch.setattr(pipeline_mod, "TERMS_FILE", terms)
    args = SimpleNamespace(
        cookies=None, target="zh-CN", translator="none", source="es", beam=5, context=False,
        asr_temperature=None, glossary=None, backend="auto", model=None, device="auto",
        compute_type="auto", denoise="off", banned_terms=None)
    p = Pipeline(args, _StubServer())
    p.BROWSER_ONLY_RETRY_SEC = 0.01
    p.audit = _StubAudit()
    login = {"chrome": "blocked_by_system", "safari": "blocked_by_system"}

    async def gated(url, cookies=None, cookies_browser="auto", trace=None):
        raise resolver.ResolveError("4003110", kind="browser_only", login=login)

    monkeypatch.setattr(resolver, "resolve_stream_url", gated)
    with pytest.raises(resolver.ResolveError) as exc:
        asyncio.run(p._resolve_media("https://www.tiktok.com/@x/live"))
    assert exc.value.kind == "browser_only" and exc.value.login == login
    shown = resolver.ui_text(exc.value)
    assert bl.fda_steps() in shown and _PASTE in shown
    assert bl.LOGIN_STEPS not in shown
    assert str(exc.value).startswith("TikTok 不把这个直播间的流地址给程序（代码 4003110）。已自动重试 3 次，")   # 终端记的原句
    assert [r.get("login") for r in p.audit.records] == [login] * 3


# ---- 自检「浏览器登录态」：不解密，只看读不读得到 + 登录 cookie 的名字 ---------

def _chrome_db(home, rows, profile="Default"):
    net = _chrome_dir(home) / profile / "Network"
    net.mkdir(parents=True)
    conn = sqlite3.connect(str(net / "Cookies"))
    conn.execute("CREATE TABLE cookies (host_key TEXT, name TEXT, encrypted_value BLOB)")
    conn.executemany("INSERT INTO cookies VALUES (?, ?, ?)",
                     [(host, name, SENTINEL.encode()) for host, name in rows])
    conn.commit()
    conn.close()
    return net / "Cookies"


def _binarycookies(cookies):
    """按 Safari 的 Cookies.binarycookies 格式拼一个文件（一页）。"""
    records = []
    for domain, name in cookies:
        blob, offsets, pos = b"", [], 56
        for text in (domain, name, "/", SENTINEL):
            raw = text.encode() + b"\x00"
            offsets.append(pos)
            blob += raw
            pos += len(raw)
        records.append(struct.pack("<IIII", pos, 0, 0, 0) + struct.pack("<IIII", *offsets)
                       + b"\x00" * 8 + struct.pack("<dd", 0.0, 0.0) + blob)
    count = len(records)
    start = 8 + 4 * count + 4
    offsets = [start + sum(len(r) for r in records[:i]) for i in range(count)]
    page = (b"\x00\x00\x01\x00" + struct.pack("<I", count)
            + struct.pack("<{}I".format(count), *offsets) + b"\x00" * 4 + b"".join(records))
    return b"cook" + struct.pack(">II", 1, len(page)) + page + b"\x00" * 8


def _safari_file(home, cookies):
    folder = home / "Library" / "Containers" / "com.apple.Safari" / "Data" / "Library" / "Cookies"
    folder.mkdir(parents=True)
    path = folder / "Cookies.binarycookies"
    path.write_bytes(_binarycookies(cookies))
    return path


def _selfcheck_env(monkeypatch, tmp_path, browsers=("chrome", "safari")):
    home = _mac_home(monkeypatch, tmp_path)
    monkeypatch.setattr(resolver, "_installed_browsers", lambda: tuple(browsers))
    decrypting_calls = []

    def must_not_decrypt():
        decrypting_calls.append("load")
        raise AssertionError("自检不许碰会解密的读取函数")

    monkeypatch.setattr(bl, "_load_extractor", must_not_decrypt)
    return home, decrypting_calls


def _row_text(row):
    return row["detail"] + row["state"] + row.get("more", "")


def _assert_plain(row, decrypting_calls):
    assert row["name"] == "浏览器登录"
    assert not any(word in _row_text(row) for word in GUESSED_LABELS)
    assert SENTINEL not in json.dumps(row, ensure_ascii=False)
    assert decrypting_calls == []


def test_selfcheck_row_when_the_system_refuses(monkeypatch, tmp_path):
    home, calls = _selfcheck_env(monkeypatch, tmp_path)
    _refuse_listing(monkeypatch, _chrome_dir(home))
    denied = _safari_file(home, [(".tiktok.com", "sessionid")])
    real_open = open

    def guarded_open(path, *a, **k):
        if str(path) == str(denied):
            raise PermissionError(1, "Operation not permitted", str(path))
        return real_open(path, *a, **k)

    monkeypatch.setattr(bl, "open", guarded_open, raising=False)
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: [
        "/opt/homebrew/Cellar/python@3.14/3.14.7/bin/python3.14", "/opt/anaconda3/bin/python3.13"])
    monkeypatch.delenv("TERM", raising=False)          # 从 .app 启动：系统给的环境里没有这两个
    monkeypatch.delenv("TERM_PROGRAM", raising=False)
    row = run(selfcheck.check_browser_login())
    assert row["level"] == "warn"
    # 权限范围、编号的三步、路径各占一行，最后是「移除再重复第 2 步」（专家审查 I8、S2；2026-10-29 缩成三步）；
    # 自检那一行按换行显示（.dtl-body pre-line），收在「授权」后面。macOS 上第 2 步按它旁边的按钮写
    # （「在访达中显示」），fda 记着按钮跟在哪两行后面
    assert row["detail"] == "Chrome、Safari 都读不到，系统没给权限。只有要登录才能看的直播间用得到。"
    assert (row["state"], row["more_label"]) == ("未授权", "授权")
    assert row["more"] == (
        "此权限授予 Python，由它运行的其他脚本也可读取受保护的数据。不再使用时可关闭。\n"
        "Chrome：未获授权；Safari：未获授权\n仅影响需要登录才能观看的直播间。\n"
        "1. 打开「系统设置 > 隐私与安全性 > 完全磁盘访问权限」。\n"
        "2. 点「在访达中显示」，将选中的 Python 文件拖入列表，并打开开关（每个文件重复一次）。\n"
        "「/opt/homebrew/Cellar/python@3.14/3.14.7/bin/python3.14」\n"
        "「/opt/anaconda3/bin/python3.13」\n在列表中显示为 python3.14、python3.13。\n"
        "3. 按 ⌘Q 退出 LiveCueDesk，然后重新打开。\n"
        "开关已打开但仍无法读取时，在列表中选中该项，点「−」移除，再重复第 2 步。")
    assert row["fda"] == {
        "settings": "1. 打开「系统设置 > 隐私与安全性 > 完全磁盘访问权限」。",
        "python": "2. 点「在访达中显示」，将选中的 Python 文件拖入列表，并打开开关（每个文件重复一次）。"}
    _assert_plain(row, calls)


def test_selfcheck_row_when_readable_but_not_logged_in(monkeypatch, tmp_path):
    home, calls = _selfcheck_env(monkeypatch, tmp_path)
    _chrome_db(home, [(".tiktok.com", "ttwid"), (".example.com", "sessionid")])
    _safari_file(home, [(".example.com", "sessionid")])
    row = run(selfcheck.check_browser_login())
    assert row["level"] == "warn"
    assert "Chrome：没看到 TikTok 登录" in row["detail"]
    assert "Safari：没有 TikTok 的数据" in row["detail"]
    assert row["state"] == "未找到登录" and "more_label" not in row
    assert row["more"].split("\n") == [
        "Chrome：未找到 TikTok 登录；Safari：没有 TikTok 数据", "仅影响需要登录才能观看的直播间。", "在 Safari 或 Chrome 中登录 TikTok。"]
    _assert_plain(row, calls)


def test_selfcheck_row_is_ok_when_one_browser_shows_a_login(monkeypatch, tmp_path):
    home, calls = _selfcheck_env(monkeypatch, tmp_path)
    _refuse_listing(monkeypatch, _chrome_dir(home))
    _safari_file(home, [(".example.com", "a"), (".tiktok.com", "sid_guard")])
    row = run(selfcheck.check_browser_login())
    assert row["level"] == "ok"
    assert row["detail"] == "Chrome：系统没给权限；Safari：读到了 TikTok 登录"
    assert row["state"] == "Safari" and "more" not in row          # 只列读到登录的浏览器
    _assert_plain(row, calls)


def _refuse_safari(monkeypatch, home):
    """Safari 的 cookie 文件在，读它时系统拒绝（PermissionError，和没有「完全磁盘访问权限」时一样）。"""
    denied = _safari_file(home, [(".tiktok.com", "sessionid")])
    real_open = open

    def guarded_open(path, *a, **k):
        if str(path) == str(denied):
            raise PermissionError(1, "Operation not permitted", str(path))
        return real_open(path, *a, **k)

    monkeypatch.setattr(bl, "open", guarded_open, raising=False)


def _first_step_refused(monkeypatch, tmp_path):
    """2026-10-29 新 Mac 授权之前的样子：Chrome 里读到了 TikTok 登录，Safari 被系统拒绝读取。"""
    home, calls = _selfcheck_env(monkeypatch, tmp_path)
    _chrome_db(home, [(".tiktok.com", "ttwid"), (".tiktok.com", "sessionid")])
    _refuse_safari(monkeypatch, home)
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: ["/opt/demo/bin/python3.13"])
    monkeypatch.delenv("TERM", raising=False)          # 从 .app 启动
    monkeypatch.delenv("TERM_PROGRAM", raising=False)
    return calls


def test_selfcheck_row_warns_when_the_first_step_cannot_read_safari(monkeypatch, tmp_path):
    """login-5（用户 2026-10-29 选 A）：登录优先那一步没点名浏览器时只读 Safari（resolver._login_first_browsers），
    Safari 被系统拒绝读取时每次解析都跳过这一步。以前这一行只要 Chrome 读到了登录就是「通过」、不带步骤，中控点
    「开始翻译」之前看不到任何授权提示，要等第一次解析完顶部才挂出那条带步骤的提示。现在这一行是「提醒」（摘要
    「1 项提醒」），带「完全磁盘访问权限」那三步和「重新检查」。只写看到的和程序自己怎么走，
    不说 Chrome 的登录管不管用（第八条：那天授权前后不是同一分钟配对）。"""
    calls = _first_step_refused(monkeypatch, tmp_path)
    row = run(selfcheck.check_browser_login())
    assert row["level"] == "warn"
    assert row["detail"] == "读不到 Safari，系统没给权限。Chrome 里的登录读到了。只有要登录才能看的直播间用得到。"
    assert (row["state"], row["more_label"]) == ("未授权", "授权")
    # 能照做的只有授权那几步：Chrome 已经读到登录，「在 Chrome（或 Safari）里登录」不相干。
    # 这里是 macOS（browser_login_state 传 buttons=bl.fda_buttons_here()），那几步按按钮写、带 fda（#165）
    assert row["more"] == ("此权限授予 Python，由它运行的其他脚本也可读取受保护的数据。不再使用时可关闭。\n"
                           "Chrome：已找到 TikTok 登录；Safari：未获授权\n仅影响需要登录才能观看的直播间。\n"
                           + bl.fda_steps(buttons=True, scope=False))
    assert "在 Safari 或 Chrome 中登录" not in row["more"]
    assert row["recheck"] is True
    assert row["fda"] == bl.fda_button_lines()
    assert selfcheck.summarize([row]) == {"total": 1, "fail": 0, "warn": 1, "ok": 0}
    _assert_plain(row, calls)
    en = i18n.render(row, i18n.EN)
    assert en["detail"] == ("Can’t read Safari. macOS hasn’t given the app access. Found a sign-in in Chrome. "
                            "Only streams that need a sign-in use this.")
    assert (en["state"], en["more_label"]) == ("No access", "Allow")
    assert en["more"].startswith("This access applies to Python, so other scripts it runs can also read protected data. "
                                 "Turn it off when no longer needed.\n"
                                 "Chrome: TikTok sign-in found; Safari: no access\n"
                                 "This only affects streams that need a sign-in.\n1. Open System Settings")
    for pattern, arm in ((EN_LABELS, en["detail"]), (EN_CAUSAL, en["detail"]), (ZH_CAUSAL, row["detail"])):
        assert not pattern.search(arm), (pattern.search(arm).group(), arm)


def test_the_steps_skip_the_sign_in_line_when_another_browser_has_one():
    """Safari 被拒、Chrome 读到登录、Firefox 读得到没登录：步骤仍然只有授权那几步。叫人「在 Chrome（或 Safari）里
    登录」是给一个登录都没读到的时候的。"""
    row = selfcheck._browser_login_row({"safari": bl.BLOCKED, "chrome": bl.OK, "firefox": bl.NOT_LOGGED_IN})
    assert row["level"] == "warn" and row["recheck"] is True
    assert row["more"].startswith(bl.FDA_SCOPE + "\nSafari：未获授权；")
    assert row["more"].endswith("\n仅影响需要登录才能观看的直播间。\n" + bl.fda_steps(scope=False))
    # 只说被拒的那个和读到了登录的那个
    assert row["detail"] == "读不到 safari，系统没给权限。chrome 里的登录读到了。只有要登录才能看的直播间用得到。".replace(
        "safari", bl.label("safari")).replace("chrome", bl.label("chrome"))


@pytest.mark.parametrize("named", ["setting", "flag"])
def test_a_named_browser_is_the_only_one_the_first_step_reads(monkeypatch, tmp_path, named):
    """中控点名了 Chrome（设置里的 cookies_browser_only，或 --cookies-browser chrome）：解析只读 Chrome，Safari 一次都
    不碰（resolver._browser_order），Safari 读不读得到不影响这一行。"""
    from app import settings
    _first_step_refused(monkeypatch, tmp_path)
    monkeypatch.setattr(settings, "SETTINGS_FILE", tmp_path / "settings.json")
    if named == "setting":
        settings.save_setting("cookies_browser_only", "chrome")
        row = run(selfcheck.check_browser_login())
    else:
        row = run(selfcheck.check_browser_login("chrome"))
    assert row["level"] == "ok" and "recheck" not in row
    assert row["detail"] == "Chrome：读到了 TikTok 登录；Safari：系统没给权限"


def test_without_the_first_step_a_refused_safari_is_not_a_warning(monkeypatch, tmp_path):
    """--cookies-browser none：解析不借任何浏览器的登录，也就没有登录优先那一步。"""
    _first_step_refused(monkeypatch, tmp_path)
    row = run(selfcheck.check_browser_login("none"))
    assert row["level"] == "ok" and "recheck" not in row


def test_run_all_hands_the_cookies_browser_flag_to_the_row(monkeypatch):
    """启动、开场那两轮自检用的是命令行的 --cookies-browser：和解析时登录优先那一步看的是同一个。"""
    seen = []

    async def quick(*a, **k):
        return selfcheck._check("x", "ok", "fine")

    async def login_row(cookies_browser="auto"):
        seen.append(cookies_browser)
        return selfcheck._check(selfcheck.NAMES["browser_login"], "ok", "fine")

    for name in ("check_ffmpeg", "check_denoise", "check_asr", "check_translator", "check_watchlist",
                 "check_glossary", "check_audit", "check_resolver", "check_comments", "check_disk"):
        monkeypatch.setattr(selfcheck, name, quick)
    monkeypatch.setattr(selfcheck, "check_browser_login", login_row)
    run(selfcheck.run_all(SimpleNamespace(cookies_browser="chrome")))
    run(selfcheck.run_all(SimpleNamespace()))                     # 老的替身 args 不带这个属性
    assert seen == ["chrome", "auto"]


def test_selfcheck_chrome_login_is_read_from_names_only(monkeypatch, tmp_path):
    """库是只读 + immutable 打开的：查完名字，文件旁边不许多出 -wal/-journal。"""
    home, calls = _selfcheck_env(monkeypatch, tmp_path, browsers=("chrome",))
    _chrome_db(home, [(".tiktok.com", "ttwid")], profile="Default")
    time.sleep(0.02)
    newest = _chrome_db(home, [(".tiktok.com", "sessionid_ss")], profile="Profile 1")
    os.utime(str(newest), (time.time() + 60, time.time() + 60))
    row = run(selfcheck.check_browser_login())
    assert row["level"] == "ok" and row["detail"] == "Chrome：读到了 TikTok 登录"
    assert sorted(p.name for p in newest.parent.iterdir()) == ["Cookies"]
    _assert_plain(row, calls)


def test_selfcheck_row_without_browser_data(monkeypatch, tmp_path):
    _home_dir, calls = _selfcheck_env(monkeypatch, tmp_path)
    row = run(selfcheck.check_browser_login())
    assert row["level"] == "warn"
    assert "Chrome：没找到它的数据；Safari：没找到它的数据" in row["detail"]
    assert row["state"] == "未找到登录"
    assert row["more"] == ("Chrome：未找到浏览器数据；Safari：未找到浏览器数据\n仅影响需要登录才能观看的直播间。\n"
                           "在 Safari 或 Chrome 中登录 TikTok。")
    _assert_plain(row, calls)


def test_selfcheck_row_does_not_apply_off_macos(monkeypatch, tmp_path):
    _home_dir, calls = _selfcheck_env(monkeypatch, tmp_path)
    monkeypatch.setattr(sys, "platform", "win32")
    row = run(selfcheck.check_browser_login())
    assert row["level"] == "ok" and "不适用" in row["detail"]
    _assert_plain(row, calls)


def test_selfcheck_unparseable_safari_file_is_only_readable(monkeypatch, tmp_path):
    home, calls = _selfcheck_env(monkeypatch, tmp_path, browsers=("safari",))
    _safari_file(home, []).write_bytes(b"not a cookie file " + SENTINEL.encode())
    row = run(selfcheck.check_browser_login())
    assert row["level"] == "warn"
    assert "Safari：看不出有没有登录 TikTok" in row["detail"]
    assert row["state"] == "无法确认"
    assert row["more"] == ("Safari：无法确认是否已登录 TikTok\n仅影响需要登录才能观看的直播间。\n打开 Safari，确认已登录 TikTok。")
    _assert_plain(row, calls)


def test_run_all_lists_the_row_and_reads_nothing_under_pytest(monkeypatch):
    monkeypatch.setattr(resolver, "_installed_browsers", lambda: ("chrome", "safari"))
    args = SimpleNamespace(denoise="off", backend="auto", model=None, translator="none",
                           device="auto", comments=False)
    rows = [c for c in run(selfcheck.run_all(args, None, None)) if c["name"] == "浏览器登录"]
    assert len(rows) == 1 and rows[0]["level"] == "ok"


# ---- 钥匙串没给密钥：名字在、值没出来，不能说成「没有 cookie」 -------------------
#
# yt-dlp 拿不到「Chrome Safe Storage」的密钥时（中控在钥匙串对话框上点了「拒绝」、钥匙串
# 锁着、security 命令退出码非 0），解不开的 v10 cookie 被它一条条丢掉，交回来的是一个
# 没有 tiktok.com 条目的 jar。以前这里于是说「能读取，里面没有 tiktok.com 的 cookie，去登录」
# ——同一个库里明明有 sessionid，自检那一行也写着「读到了 TikTok 登录」。

def test_names_in_the_store_but_nothing_decrypted_is_cannot_decrypt(monkeypatch, tmp_path):
    home = _mac_home(monkeypatch, tmp_path)
    _chrome_db(home, [(".tiktok.com", "sessionid"), (".tiktok.com", "sid_tt"),
                      (".tiktok.com", "ttwid")])
    _extractor(monkeypatch, {"chrome": [FakeCookie(".example.com", "plain", "p")]})
    assert bl.read_login("chrome") == bl.LoginRead(None, "cannot_decrypt")
    assert bl.probe("chrome") == "ok"          # 只看名字的自检和它不再互相矛盾

    message = browser_only_message(3, {"chrome": "cannot_decrypt"})
    assert "Chrome：无法解密登录信息" in message
    assert "「Chrome Safe Storage」" in message and "始终允许" in message
    assert "没有 TikTok 数据" not in message and "没有 TikTok 的数据" not in message
    assert bl.LOGIN_STEPS not in message and "完全磁盘访问权限" not in message
    assert not any(word in _advice(message) for word in GUESSED_LABELS)


def test_login_name_in_the_store_missing_from_the_jar_is_cannot_decrypt(monkeypatch, tmp_path):
    """解出来一部分（没加密的那几条）：照旧带给 TikTok，但代码不能说成「没登录」。"""
    home = _mac_home(monkeypatch, tmp_path)
    _chrome_db(home, [(".tiktok.com", "sessionid"), (".tiktok.com", "ttwid")])
    _extractor(monkeypatch, {"chrome": [FakeCookie(".tiktok.com", "ttwid", "w")]})
    assert bl.read_login("chrome") == bl.LoginRead("ttwid=w", "cannot_decrypt")


def test_tiktok_names_without_login_and_an_empty_jar_is_cannot_decrypt(monkeypatch, tmp_path):
    home = _mac_home(monkeypatch, tmp_path)
    _chrome_db(home, [(".tiktok.com", "ttwid"), (".tiktok.com", "msToken")])
    _extractor(monkeypatch, {"chrome": []})
    assert bl.read_login("chrome") == bl.LoginRead(None, "cannot_decrypt")


def test_cannot_decrypt_needs_the_names_to_be_there(monkeypatch, tmp_path):
    """库里确实没有 tiktok.com 的名字、或者确实只有没登录的那几条：原来的代码不变。"""
    home = _mac_home(monkeypatch, tmp_path)
    _chrome_db(home, [(".example.com", "sessionid")])
    _extractor(monkeypatch, {"chrome": []})
    assert bl.read_login("chrome") == bl.LoginRead(None, "no_tiktok_cookie")
    _chrome_db(home, [(".tiktok.com", "ttwid")], profile="Profile 1")
    _extractor(monkeypatch, {"chrome": [FakeCookie(".tiktok.com", "ttwid", "w")]})
    assert bl.read_login("chrome") == bl.LoginRead("ttwid=w", "not_logged_in")


def test_cannot_decrypt_is_only_said_about_chromium_family(monkeypatch, tmp_path):
    """Safari 的 cookie 值不加密：名字在、jar 里没有，不是「没能解开」，不换说法。"""
    home = _mac_home(monkeypatch, tmp_path)
    _safari_file(home, [(".tiktok.com", "sessionid")])
    _extractor(monkeypatch, {"safari": []})
    assert bl.read_login("safari") == bl.LoginRead(None, "no_tiktok_cookie")


def test_cannot_decrypt_names_each_browsers_own_keychain_item():
    text = bl.steps_text({"chrome": "cannot_decrypt", "brave": "cannot_decrypt"})
    assert "「Chrome Safe Storage」" in text and "「Brave Safe Storage」" in text


def test_cannot_decrypt_reaches_the_trace_and_the_resolve_error(monkeypatch, tmp_path):
    home = _mac_home(monkeypatch, tmp_path)
    _chrome_db(home, [(".tiktok.com", "sessionid")])
    _extractor(monkeypatch, {"chrome": [], "safari": _safari_denied()})
    _wire_resolver(monkeypatch, {})
    trace = []
    err = _resolve_and_fail(trace)
    assert err.login == {"chrome": "cannot_decrypt", "safari": "blocked_by_system"}
    assert "chrome: cannot_decrypt" in [r for r in trace if r["layer"] == "直播页兜底"][0]["why"]
    assert SENTINEL not in json.dumps(trace, ensure_ascii=False) + str(err)


# ---- 好几个 Chrome 个人资料：登录不一定在最近写过的那个里 ------------------------
#
# yt-dlp 不给 profile 时只看 Chrome 目录下最新的那个 Cookies 文件，自检以前也一样。
# 中控在「Profile 1」里登录了 TikTok、而「Default」最后落了盘，结论就是「没有 cookie、去登录」；
# 两个文件的 mtime 一换，结论又变回「读到了登录」。

def _two_profiles(home, newest):
    """Default 里没有 TikTok，Profile 1 里有登录；newest 指定哪个库的 mtime 更新。"""
    plain = _chrome_db(home, [(".example.com", "sessionid")], profile="Default")
    login = _chrome_db(home, [(".tiktok.com", "sessionid"), (".tiktok.com", "ttwid")],
                       profile="Profile 1")
    now = time.time()
    for path in (plain, login):
        stamp = now if path.parent.parent.name == newest else now - 3600
        os.utime(str(path), (stamp, stamp))
    return login.parent.parent


@pytest.mark.parametrize("newest", ["Default", "Profile 1"])
def test_probe_finds_the_login_in_any_profile(monkeypatch, tmp_path, newest):
    home, calls = _selfcheck_env(monkeypatch, tmp_path, browsers=("chrome",))
    _two_profiles(home, newest)
    assert bl.probe("chrome") == "ok"
    row = run(selfcheck.check_browser_login())
    assert row["level"] == "ok" and row["detail"] == "Chrome：读到了 TikTok 登录"
    _assert_plain(row, calls)


@pytest.mark.parametrize("newest", ["Default", "Profile 1"])
def test_read_login_reads_the_profile_that_holds_the_login(monkeypatch, tmp_path, newest):
    home = _mac_home(monkeypatch, tmp_path)
    profile_dir = _two_profiles(home, newest)
    calls = _extractor(monkeypatch, {"chrome": [FakeCookie(".tiktok.com", "sessionid", "v")]})
    assert bl.read_login("chrome") == bl.LoginRead("sessionid=v", "ok")
    assert calls == ["chrome"] and calls.profiles == [str(profile_dir)]


def test_read_login_leaves_the_profile_to_ytdlp_when_no_profile_shows_tiktok(monkeypatch,
                                                                            tmp_path):
    home = _mac_home(monkeypatch, tmp_path)
    _chrome_db(home, [(".example.com", "a")], profile="Default")
    calls = _extractor(monkeypatch, {"chrome": []})
    assert bl.read_login("chrome").code == "no_tiktok_cookie"
    assert calls.profiles == [None]


def test_among_profiles_with_a_login_the_most_recently_written_wins(monkeypatch, tmp_path):
    home = _mac_home(monkeypatch, tmp_path)
    old = _chrome_db(home, [(".tiktok.com", "sessionid")], profile="Default")
    new = _chrome_db(home, [(".tiktok.com", "sid_tt")], profile="Profile 2")
    now = time.time()
    os.utime(str(old), (now - 3600, now - 3600))
    os.utime(str(new), (now, now))
    assert bl.login_profile("chrome") == str(new.parent.parent)


def test_one_unreadable_profile_does_not_hide_the_login_in_another(monkeypatch, tmp_path):
    home, calls = _selfcheck_env(monkeypatch, tmp_path, browsers=("chrome",))
    broken = _chrome_db(home, [(".tiktok.com", "ttwid")], profile="Default")
    broken.write_bytes(b"this is not a sqlite file " + SENTINEL.encode())
    _chrome_db(home, [(".tiktok.com", "sessionid")], profile="Profile 1")
    assert bl.probe("chrome") == "ok"
    broken_only = tmp_path / "second"
    broken_only.mkdir()
    monkeypatch.setattr(bl, "_home", lambda: str(broken_only))
    lone = _chrome_db(broken_only, [(".tiktok.com", "sessionid")])
    lone.write_bytes(b"this is not a sqlite file")
    assert bl.probe("chrome") == "error:DatabaseError"


def test_ytdlp_subprocess_layer_is_given_the_same_profile(monkeypatch, tmp_path):
    home = _mac_home(monkeypatch, tmp_path)
    profile_dir = _two_profiles(home, "Default")
    _extractor(monkeypatch, {"chrome": [FakeCookie(".tiktok.com", "sessionid")],
                             "safari": _safari_denied()})
    _wire_resolver(monkeypatch, {})
    seen = []

    async def ytdlp(_url, cookies=None, browser=None, timeout=None, profile=None):
        seen.append((browser, profile))
        return 1, "", "ERROR: The channel is not currently live"

    monkeypatch.setattr(resolver, "_run_ytdlp", ytdlp)
    _resolve_and_fail([])
    assert ("chrome", str(profile_dir)) in seen
    # 与 login-first 合并之后：某个浏览器读到了登录，后面的层就只借它，不再去读别的浏览器。
    # 这里 Safari 被系统拒绝、Chrome 有登录，所以 yt-dlp 不再带着 Safari 多跑一次
    assert ("safari", None) not in seen


def test_ytdlp_command_line_carries_the_profile(monkeypatch):
    captured = {}

    class Proc:
        returncode = 0

        async def communicate(self):
            return b"https://pull.example/stream.flv\n", b""

    async def create(*cmd, **kwargs):
        captured["cmd"] = list(cmd)
        return Proc()

    monkeypatch.setattr(asyncio, "create_subprocess_exec", create)
    run(resolver._run_ytdlp("https://www.tiktok.com/@x/live", browser="chrome",
                            profile="/Users/x/Library/Application Support/Google/Chrome/Profile 1"))
    at = captured["cmd"].index("--cookies-from-browser")
    assert captured["cmd"][at + 1] == (
        "chrome:/Users/x/Library/Application Support/Google/Chrome/Profile 1")
    run(resolver._run_ytdlp("https://www.tiktok.com/@x/live", browser="safari"))
    at = captured["cmd"].index("--cookies-from-browser")
    assert captured["cmd"][at + 1] == "safari"


# ---- 「完全磁盘访问权限」要加的是哪一项 ----------------------------------------
#
# 2026-09-17 本机 TCC 日志：.app 的 CFBundleExecutable 是 bash 脚本，exec 进 python、main.py
# 再 exec 进 .venv 的 python，系统从头到尾没见过这个 bundle——登记的是解释器文件的**路径**
# （identifier_type=Path，subject=/opt/homebrew/…/python3.14）。照着「加入 TikTok Live
# Translator」去做，加进去的是一条对不上的 bundle 记录，自检那一行不会变。

REPO = Path(__file__).resolve().parents[1]


def test_fda_targets_are_the_interpreter_files_the_system_sees(tmp_path):
    real_launch = tmp_path / "Cellar" / "python3.14"
    real_venv = tmp_path / "anaconda" / "python3.13"
    for f in (real_launch, real_venv):
        f.parent.mkdir(parents=True)
        f.write_text("", encoding="utf-8")
    bundle_python = tmp_path / "LiveCueDesk.app" / "Contents" / "MacOS" / "python"
    bundle_python.parent.mkdir(parents=True)
    os.symlink(str(real_venv), str(bundle_python))
    got = bl.fda_targets(environ={"TLT_LAUNCH_PYTHON": str(real_launch)},
                         executable=str(bundle_python))
    assert got == [os.path.realpath(str(real_launch)), os.path.realpath(str(real_venv))]
    # 启动用的和现在跑的是同一个文件：只列一次；没记下启动用的：只列现在跑的
    assert bl.fda_targets(environ={"TLT_LAUNCH_PYTHON": str(real_venv)},
                          executable=str(bundle_python)) == [os.path.realpath(str(real_venv))]
    assert bl.fda_targets(environ={}, executable=str(bundle_python)) == [
        os.path.realpath(str(real_venv))]


def test_fda_steps_name_the_interpreter_paths_not_the_bundle():
    paths = ["/opt/homebrew/Cellar/python@3.14/3.14.7/Frameworks/Python.framework/"
             "Versions/3.14/bin/python3.14", "/opt/anaconda3/bin/python3.13"]
    text = bl.fda_steps(paths, terminal=False)
    for path in paths:
        assert "「{}」".format(path) in text
    assert "python3.14、python3.13" in text and "⌘⇧G" in text
    assert "完全磁盘访问权限" in text and "按 ⌘Q 退出 LiveCueDesk，然后重新打开。" in text
    assert "TikTok Live Translator" not in text
    # 第 3 步的「退出 LiveCueDesk」之外，哪一行都不许叫人把 LiveCueDesk 加进列表
    assert "LiveCueDesk" not in str(text).replace(str(bl.quit_step(False)), "")
    assert not any(word in text for word in GUESSED_LABELS)


_ZH_STEPS = ["为 Python 打开「完全磁盘访问权限」：", "1. 打开「系统设置 > 隐私与安全性 > 完全磁盘访问权限」。",
             "2. 点「+」，按 ⌘⇧G，粘贴以下路径并回车，点「打开」，然后打开开关（每个文件重复一次）："]
_EN_STEPS = ["Turn on Full Disk Access for Python:",
             "1. Open System Settings > Privacy & Security > Full Disk Access.",
             "2. Click +, press ⌘⇧G, paste the path below, press Return, click Open, and turn on its switch "
             "(repeat for each file):"]


@pytest.mark.parametrize("terminal", [False, True], ids=["app", "terminal"])
@pytest.mark.parametrize("lang", ["zh", "en"])
def test_fda_steps_are_three_numbered_steps(lang, terminal):
    """2026-10-29：以前是一整段长文（系统设置路径、+、⌘⇧G、粘贴、回车、打开、开关、列表里的名字、删掉再加、
    Start.command 要加「终端」、完全退出重开、权限范围），新 Mac 上照着做不下来。现在权限范围在最前（D6），
    头一句、编号的三步各占一行，路径单独一行；最后一行是「移除再重复第 2 步」。"""
    lines = i18n.render(bl.fda_steps(_SPACED, terminal=terminal), lang).split("\n")
    want = _ZH_STEPS if lang == "zh" else _EN_STEPS
    assert lines[0] == (_ZH_SCOPE if lang == "zh" else _EN_SCOPE)
    assert lines[1:4] == want, lines
    assert [path_line(line, _SPACED) for line in lines[4:6]] == _SPACED
    assert lines[6] == ("在列表中显示为 python3.14、python3.13。" if lang == "zh"
                        else "In the list it’s called python3.14, python3.13."), lines[6]
    if terminal:                       # 「终端」那一句单独一行
        assert bl.TERMINAL_APP in lines.pop(7), lines
    assert lines[7].startswith("3. "), lines[7]
    assert lines[8] == (_ZH_REMOVE if lang == "zh" else _EN_REMOVE)
    assert len(lines) == 9, lines
    assert [line[:3] for line in lines if line[:1].isdigit()] == ["1. ", "2. ", "3. "]
    if lang == "en":
        _assert_plain_english("\n".join(lines), terminal)


@pytest.mark.parametrize("lang", ["zh", "en"])
def test_terminal_is_only_mentioned_to_those_who_started_from_a_terminal(lang):
    """2026-10-29 中控从「聚焦搜索」点 .app 启动，步骤里照样写着「用 Start.command 启动的话把「终端」也加进去」。
    「终端」那几句只对从终端启动的人说：第 2 步多一句加「终端」，第 3 步说从终端再启动、系统要「终端」退出并重新
    打开时照做。从 .app 启动时第 3 步是 ⌘Q 再打开。"""
    app_text = i18n.render(bl.fda_steps(_SPACED, terminal=False), lang)
    term_text = i18n.render(bl.fda_steps(_SPACED, terminal=True), lang)
    for word in ("终端", "Terminal", "Start.command", bl.TERMINAL_APP):
        assert word not in app_text, word
    assert bl.TERMINAL_APP in term_text and "Start.command" in term_text
    if lang == "zh":
        assert "3. 按 ⌘Q 退出 LiveCueDesk，然后重新打开。" in app_text.split("\n")
        assert "「终端」以相同方式添加，路径为「{}」。".format(bl.TERMINAL_APP) in term_text.split("\n")
        assert ("3. 退出 LiveCueDesk，再从终端重新打开（例如 Start.command）。系统提示重新打开「终端」时，按提示操作。"
                in term_text.split("\n"))
    else:
        assert "3. Press ⌘Q to quit LiveCueDesk, then open it again." in app_text.split("\n")
        assert "Add Terminal the same way. Its path is “{}”.".format(bl.TERMINAL_APP) in term_text.split("\n")
        assert ("3. Quit LiveCueDesk, then start it from a terminal again (for example, with Start.command). "
                "If macOS asks to reopen Terminal, do that.") in term_text.split("\n")
    # 「终端」的路径夹在句子里，不单独成行：页面只把 status.paths 里的解释器路径换成可复制的代码行
    assert not any(path_line(line, [bl.TERMINAL_APP]) for line in term_text.split("\n"))


def test_started_from_terminal_reads_the_environment(monkeypatch):
    """终端会给里面跑的程序设 TERM（「终端」、iTerm2 还设 TERM_PROGRAM），跟着 exec 一路带到最终进程；从访达、
    程序坞、聚焦搜索打开 .app 时系统给的环境里没有这两个。"""
    assert bl.started_from_terminal({}) is False
    assert bl.started_from_terminal({"TERM": "xterm-256color"}) is True
    assert bl.started_from_terminal({"TERM_PROGRAM": "Apple_Terminal"}) is True
    assert bl.started_from_terminal({"TERM": "", "PATH": "/usr/bin"}) is False
    monkeypatch.delenv("TERM", raising=False)
    monkeypatch.delenv("TERM_PROGRAM", raising=False)
    assert "Start.command" not in bl.fda_steps(_SPACED)              # 不给 terminal 就看本进程的环境
    monkeypatch.setenv("TERM_PROGRAM", "Apple_Terminal")
    assert "Start.command" in bl.fda_steps(_SPACED)


def test_blocked_message_and_selfcheck_row_use_the_runtime_paths(monkeypatch, tmp_path):
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: ["/opt/x/bin/python3.12"])
    message = browser_only_message(3, {"chrome": "blocked_by_system"})
    assert "「/opt/x/bin/python3.12」" in message and "TikTok Live Translator" not in message
    assert "LiveCueDesk" not in str(message).replace(str(bl.quit_step()), "")
    row = selfcheck._browser_login_row({"chrome": "blocked_by_system"})
    assert "「/opt/x/bin/python3.12」" in row["more"] and "TikTok Live Translator" not in row["more"]
    assert "LiveCueDesk" not in str(row["more"]).replace(str(bl.quit_step()), "")


# ---- 专家审查 I8、S2、U10：步骤分行、路径单独一行、删掉再加、权限范围、4003110 那句单独在第一行 ----

_SPACED = ["/opt/homebrew/bin/python3.14", "/Users/demo user/miniconda3/bin/python3.13"]
_ZH_REMOVE = "开关已打开但仍无法读取时，在列表中选中该项，点「−」移除，再重复第 2 步。"
_EN_REMOVE = ("If the switch is on and access still fails, select the item in the list, click −, and repeat "
              "step 2.")
_ZH_SCOPE = "此权限授予 Python，由它运行的其他脚本也可读取受保护的数据。不再使用时可关闭。"
_EN_SCOPE = ("This access applies to Python, so other scripts it runs can also read protected data. Turn it off "
             "when no longer needed.")


@pytest.mark.parametrize("lang,quote", [("zh", "「{}」"), ("en", "“{}”")])
def test_fda_steps_put_each_path_on_a_line_of_its_own(lang, quote):
    """「粘贴下面的路径」：路径真的在下面，一行一个，整行就是它（带空格的也是一整行），不再夹在句末。
    页面按 status.paths 把这几行换成可复制的代码行，认的就是「整行是这条路径（或带引号的它）」。"""
    lines = i18n.render(bl.fda_steps(_SPACED), lang).split("\n")
    for path in _SPACED:
        assert quote.format(path) in lines, (path, lines)
    first = next(i for i, line in enumerate(lines) if path_line(line, _SPACED))
    assert lines[first - 1].endswith("：" if lang == "zh" else ":"), lines[first - 1]
    assert [path_line(line, _SPACED) for line in lines[first:first + 2]] == _SPACED
    assert not any(path in line and not path_line(line, _SPACED) for line in lines for path in _SPACED)


def path_line(line, paths):
    """这一行是哪条路径（整行就是它、或者用「」“”括起来的它）；不是就返回 None。和 web/app.js pathOfLine 同一条规则。"""
    for path in paths:
        if line in (path, "「{}」".format(path), "“{}”".format(path)):
            return path
    return None


def test_fda_steps_say_to_remove_and_add_again_and_what_the_permission_covers():
    """I8：列表里已经有、开着，系统仍然拒绝读取——删掉再加一次。S2（D6「维持授权，把范围讲清楚」）：权限给的是
    Python 解释器，用它跑的任何脚本都能读受保护的数据；不需要时在同一个列表里关掉。只写看得到的和能做的：
    不写「解释器被换了文件」这类没实测过的原因，也不贴原因标签（CLAUDE.md 第八条）。"""
    text = bl.fda_steps(_SPACED)
    zh, en = str(text), i18n.render(text, "en")
    assert _ZH_REMOVE in zh and _ZH_SCOPE in zh
    assert _EN_REMOVE in en and _EN_SCOPE in en
    assert zh.startswith(_ZH_SCOPE + "\n") and en.startswith(_EN_SCOPE + "\n"), "权限范围那句单独成第一行，在步骤之前"
    assert zh.endswith("\n" + _ZH_REMOVE) and en.endswith("\n" + _EN_REMOVE)
    assert not any(word in zh for word in GUESSED_LABELS)
    assert not ZH_CAUSAL.search(zh), ZH_CAUSAL.search(zh)
    _assert_plain_english(en, "fda_steps")
    words = [line for line in (zh + "\n" + en).split("\n") if not path_line(line, _SPACED)]
    for word in ("conda", "cdhash", "指纹", "fingerprint", "失效"):     # 没实测过的「为什么」一句不写
        assert not any(word in line for line in words), word


@pytest.mark.parametrize("login", [
    {"chrome": "blocked_by_system", "safari": "blocked_by_system"},
    {"safari": "blocked_by_system", "chrome": "not_logged_in"},      # 专家量的那种：中文 5 行、英文 7 行
    {"chrome": "blocked_by_system", "safari": "keychain_wait"},
    {"safari": "blocked_by_system", "chrome": "ok"},                 # 2026-10-29：借到了 Chrome，Safari 被拒
])
@pytest.mark.parametrize("lang", ["zh", "en"])
def test_blocked_message_keeps_the_main_line_and_the_4003110_sentence_on_lines_of_their_own(
        monkeypatch, login, lang):
    """U10：横幅只露第一行（web/app.js renderStatusBanner），第一行正好是「TikTok 未提供流地址」；带 4003110 的
    那句第八条的说明单独是第二行，后面是观察、几步和路径。"""
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: list(_SPACED))
    lines = i18n.render(browser_only_message(3, login), lang).split("\n")
    lead = i18n.render(browser_only_message(3, None), lang)
    assert lines[:2] == lead.split("\n")[:2], (lines[:2], lead)
    assert lines[0] == ("直播流：TikTok 未提供流地址" if lang == "zh"
                        else "Live stream: TikTok didn’t provide a stream URL")
    assert "4003110" in lines[1]
    assert len(lines) > 3, lines
    assert all(line and line == line.strip() for line in lines), lines
    for path in _SPACED:
        assert sum(1 for line in lines if path_line(line, [path])) == 1, (path, lines)


@pytest.mark.parametrize("login,lines", [
    (None, 5), ({"chrome": "not_read"}, 5), ({"chrome": "not_logged_in"}, 7), ({"chrome": "no_tiktok_cookie"}, 7),
    ({"chrome": "ok"}, 6), ({"chrome": "keychain_wait"}, 7), ({"chrome": "readable"}, 6),
    ({"chrome": "cannot_decrypt"}, 9), ({"chrome": "error:RuntimeError"}, 7),
])
def test_messages_without_the_full_disk_access_steps_keep_one_thing_per_line(login, lines):
    """没有「完全磁盘访问权限」那几步的变体（没登录、借到登录仍不给、钥匙串……）：主行单独是第一行，代码那句是第二行，
    观察和步骤各占一行（解密那几步是三行），接在代码那句后面；最后三行是「稍后可重新点」、粘 .flv、在浏览器里看。
    没去读浏览器的只有主行、代码那句和最后三行。"""
    message = browser_only_message(3, login)
    lead = browser_only_message(3, None)
    advice = bl.browser_only_advice(login)
    for lang in ("zh", "en"):
        got, plain = (i18n.render(m, lang).split("\n") for m in (message, lead))
        assert len(plain) == 5 and "4003110" in plain[1], plain
        assert len(got) == lines, got
        assert got[:2] == plain[:2] and got[-3:] == plain[-3:], got
        assert got[2:-3] == [line for line in i18n.render(advice, lang).split("\n") if line], got


def test_the_paths_on_their_own_lines_are_the_paths_the_status_carries(monkeypatch):
    """status.paths（pipeline._fda_paths）和文字里单独成行的路径是同一份：页面靠一字不差地比对，把那几行
    换成可复制的代码行，不会一条画两遍、也不会漏一条。"""
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: list(_SPACED))
    login = {"safari": "blocked_by_system", "chrome": "not_logged_in"}
    exc = resolver.ResolveError(browser_only_message(3, login), kind="browser_only", login=login)
    paths = pipeline_mod._fda_paths(exc)
    assert paths == _SPACED
    for lang in ("zh", "en"):
        lines = i18n.render(browser_only_message(3, login), lang).split("\n")
        assert [path_line(line, paths) for line in lines if path_line(line, paths)] == paths


# ---- 审查第 1 轮：授权那几步后面不接别的事 -------------------------------------------------------------

_LOGIN = {"zh": "在 Safari 或 Chrome 中登录 TikTok 后重试。",
          "en": "Sign in to TikTok in Safari or Chrome, then try again."}
_LATER = {"zh": "稍后可重新点", "en": "Click Start again later."}


@pytest.mark.parametrize("login,after_steps", [
    ({"safari": "blocked_by_system", "chrome": "not_logged_in"}, "login"),   # 专家量的那种
    ({"chrome": "blocked_by_system", "safari": "blocked_by_system"}, "later"),
    ({"chrome": "blocked_by_system", "safari": "keychain_wait"}, "keychain"),
])
@pytest.mark.parametrize("lang", ["zh", "en"])
def test_each_step_after_the_permission_steps_starts_a_line(monkeypatch, login, after_steps, lang):
    """展开后的 4003110 横幅：授权那几步各占一行；「在 Chrome 中登录」「钥匙串」和 pipeline 接在后面的「稍后可重新点」
    各自另起一行，不接在授权那几步后面（接在后面读起来像是在接着讲权限）。自检那一行每一步都另起一行
    （selfcheck._browser_login_row）；steps_text 默认接成一段。"""
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: list(_SPACED))
    last = _ZH_REMOVE if lang == "zh" else _EN_REMOVE
    lines = [line.strip() for line in i18n.render(browser_only_message(3, login), lang).split("\n")]
    at = lines.index(last)
    nxt = {"login": _LOGIN[lang], "keychain": i18n.render(bl.KEYCHAIN_STEPS, lang)}.get(after_steps)
    if nxt is None:
        assert lines[at + 1].startswith(_LATER[lang]), lines[at:]
    else:
        assert lines[at + 1] == nxt, lines[at:]
        assert lines[at + 2].startswith(_LATER[lang]) and at + 5 == len(lines), lines[at:]
    steps = i18n.render(bl.steps_text(login, lines=True), lang).split("\n")
    assert last in steps
    assert steps[-1] == (nxt or last), steps
    assert i18n.render(bl.steps_text(login), lang).endswith(last + (("" if lang == "zh" else " ") + nxt if nxt else ""))


_ZH_HEAD = "无法读取 Safari 登录信息"
_EN_HEAD = "Can’t read Safari sign-in"
_ZH_IMPACT = "需要登录的直播间可能无法连接，其他直播间不受影响。"
_EN_IMPACT = "Streams that need a sign-in may not connect. Other streams work as usual."


@pytest.mark.parametrize("login", [
    {"safari": "blocked_by_system"},
    {"safari": "blocked_by_system", "chrome": "keychain_wait"},
])
@pytest.mark.parametrize("lang", ["zh", "en"])
def test_no_login_notice_with_the_fda_steps_is_split_into_lines(monkeypatch, login, lang):
    """「读不到 TikTok 登录」那条持续提示带完全磁盘访问权限那几步时：第一行只说读不到哪个浏览器（页面
    折叠时只露这一行，web/app.js foldIncident）；第二行（详情第一行）是权限范围，第三行是影响哪类直播间；下面是那几步，
    原样连在一起，钥匙串那一步在它后面另起一行。不指向自检「浏览器登录」那一行：步骤就在这条提示里。"""
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: list(_SPACED))
    text = bl.no_login_notice(login)
    rendered = i18n.render(text, lang)
    lines = rendered.split("\n")
    steps = i18n.render(bl.fda_steps(scope=False), lang).split("\n")
    assert lines[0] == (_ZH_HEAD if lang == "zh" else _EN_HEAD), lines[0]
    scope = _ZH_SCOPE if lang == "zh" else _EN_SCOPE
    assert lines[1] == scope, lines[1]
    assert lines[2] == (_ZH_IMPACT if lang == "zh" else _EN_IMPACT), lines[2]
    tail = [i18n.render(bl.KEYCHAIN_STEPS, lang)] if "keychain_wait" in login.values() else []
    assert lines[3:] == steps + tail, lines
    assert lines.count(scope) == 1, lines
    # 解析失败那段话（代码 4003110）里的步骤照旧自己带着这一句，写在步骤前面
    assert i18n.render(bl.fda_steps(), lang).split("\n") == [scope] + steps
    for gone in ("自检", "浏览器登录", "Startup Check", "Browser Login", "自动消失", "disappears"):
        assert gone not in rendered, gone
    assert all(line == line.strip() and line for line in lines), lines
    if lang == "en":
        _assert_plain_english(rendered, login)
    else:
        assert not ZH_CAUSAL.search(str(text))


_KEYCHAIN = {"zh": "如出现「钥匙串」对话框，点「始终允许」后重试。",
             "en": "If a keychain dialog is on screen, click Always Allow, then try again."}


@pytest.mark.parametrize("login,zh,en", [
    ({"safari": "not_logged_in"}, ["Safari 中未找到 TikTok 登录", "在 Safari 中登录 TikTok 后重试。"],
     ["No TikTok sign-in found in Safari", "Sign in to TikTok in Safari, then try again."]),
    ({"safari": "no_tiktok_cookie"}, ["Safari 中未找到 TikTok 登录", "在 Safari 中登录 TikTok 后重试。"],
     ["No TikTok sign-in found in Safari", "Sign in to TikTok in Safari, then try again."]),
    ({"safari": "no_browser_data"}, ["未找到 Safari 登录信息", "在 Safari 中登录 TikTok 后重试。"],
     ["No sign-in data in Safari", "Sign in to TikTok in Safari, then try again."]),
    ({"chrome": "readable"}, ["无法确认 Chrome 登录状态", "未登录时，在 Chrome 中登录 TikTok。"],
     ["Can’t confirm Chrome sign-in", "If you aren’t signed in, sign in to TikTok in Chrome."]),
    ({"chrome": "keychain_wait"}, ["读取 Chrome 登录信息超时", _KEYCHAIN["zh"]],
     ["Reading Chrome sign-in timed out", _KEYCHAIN["en"]]),
    ({"chrome": "cannot_decrypt"},
     ["无法解密 Chrome 登录信息", "1. 点「开始翻译」。",
      "2. 出现请求访问「Chrome Safe Storage」的「钥匙串」对话框时，输入电脑密码。", "3. 点「始终允许」。"],
     ["Can’t decrypt Chrome sign-in", "1. Click Start.",
      "2. If a keychain dialog asks for access to “Chrome Safe Storage”, enter this computer’s password.",
      "3. Click Always Allow."]),
    ({"chrome": "error:OSError"}, ["读取 Chrome 登录信息失败", "技术细节：OSError"],
     ["Reading Chrome sign-in failed", "Details: OSError"]),
    ({}, ["未找到可用的浏览器", "在 Safari 或 Chrome 中登录 TikTok 后重试。"],
     ["No supported browser found", "Sign in to TikTok in Safari or Chrome, then try again."]),
    # 不止一种观察：第一种做主行，其余的和各自的步骤都在后面
    ({"chrome": "no_tiktok_cookie", "safari": "keychain_wait"},
     ["Chrome 中未找到 TikTok 登录", "在 Chrome 中登录 TikTok 后重试。", "读取 Safari 登录信息超时", _KEYCHAIN["zh"]],
     ["No TikTok sign-in found in Chrome", "Sign in to TikTok in Chrome, then try again.",
      "Reading Safari sign-in timed out", _KEYCHAIN["en"]]),
])
def test_no_login_notice_without_the_fda_steps_says_one_thing_per_line(login, zh, en):
    """没有完全磁盘访问权限那几步的那几种：第一行（页面上一直露着的主行）是看到的，能照做的一步、影响各占一行。"""
    text = bl.no_login_notice(login)
    assert str(text).split("\n") == zh + [_ZH_IMPACT], str(text)
    assert i18n.render(text, "en").split("\n") == en + [_EN_IMPACT], i18n.render(text, "en")


@pytest.mark.parametrize("lang", ["zh", "en"])
def test_no_login_notice_says_what_later_steps_borrowed(monkeypatch, lang):
    """同一次解析里别的浏览器读到了登录（后面几步借用了它）：照实接一句。只说读到了登录的；登录优先那一步自己的
    浏览器不重复说；没有就不说。"""
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: ["/opt/x/bin/python3.13"])
    login = {"safari": bl.BLOCKED}
    seen = {"safari": bl.BLOCKED, "chrome": bl.OK, "edge": bl.NOT_LOGGED_IN}
    lines = i18n.render(bl.no_login_notice(login, seen), lang).split("\n")
    borrowed = ("本次使用了 Chrome 中的 TikTok 登录信息。" if lang == "zh"
                else "This time, the TikTok sign-in from Chrome was used.")
    assert lines[:4] == [_ZH_HEAD if lang == "zh" else _EN_HEAD, _ZH_SCOPE if lang == "zh" else _EN_SCOPE,
                         _ZH_IMPACT if lang == "zh" else _EN_IMPACT, borrowed], lines
    first = "\n".join(lines)
    assert "Edge" not in first
    assert borrowed not in i18n.render(bl.no_login_notice(login, {"safari": bl.BLOCKED}), lang)
    assert i18n.render(bl.no_login_notice(login, None), lang) == i18n.render(bl.no_login_notice(login), lang)
    readable = i18n.render(bl.no_login_notice({"safari": bl.NOT_LOGGED_IN}, {"chrome": bl.OK}), lang)
    assert readable.split("\n") == (
        ["Safari 中未找到 TikTok 登录", "在 Safari 中登录 TikTok 后重试。", borrowed, _ZH_IMPACT]
        if lang == "zh" else
        ["No TikTok sign-in found in Safari", "Sign in to TikTok in Safari, then try again.", borrowed, _EN_IMPACT])
    # 看到了什么、办法、这次用了谁的、影响
    waited = i18n.render(bl.no_login_notice({"chrome": bl.KEYCHAIN_WAIT}, {"edge": bl.OK}), lang)
    assert waited.split("\n") == (
        ["读取 Chrome 登录信息超时", _KEYCHAIN["zh"], "本次使用了 Edge 中的 TikTok 登录信息。", _ZH_IMPACT]
        if lang == "zh" else
        ["Reading Chrome sign-in timed out", _KEYCHAIN["en"], "This time, the TikTok sign-in from Edge was used.",
         _EN_IMPACT])
    if lang == "en":
        _assert_plain_english(first, seen)


def test_launch_python_is_remembered_once_and_survives_the_execs():
    from app import macbundle

    env = {}
    assert macbundle.remember_launch_python(env, "/opt/homebrew/bin/python3") == env[
        "TLT_LAUNCH_PYTHON"]
    first = env["TLT_LAUNCH_PYTHON"]
    assert first == os.path.realpath("/opt/homebrew/bin/python3")
    # execv 进 .venv、再 execve 进 .app 之后 main.py 从头再跑：不许被后来的解释器盖掉
    macbundle.remember_launch_python(env, "/somewhere/.venv/bin/python")
    assert env["TLT_LAUNCH_PYTHON"] == first


def test_main_remembers_the_launch_python_before_anything_execs():
    """main.py 测不了（import 就 execv）：读语法树，确认这一句在模块级、排在 ensure_env() 之前。"""
    import ast

    tree = ast.parse((REPO / "main.py").read_text(encoding="utf-8"))

    def first_top_level_call(name):
        for node in tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                continue
            for sub in ast.walk(node):
                if (isinstance(sub, ast.Call) and isinstance(sub.func, ast.Name)
                        and sub.func.id == name):
                    return node.lineno
        return None

    remember = first_top_level_call("remember_launch_python")
    ensure = first_top_level_call("ensure_env")
    assert remember is not None and ensure is not None and remember < ensure


def test_bundle_relaunch_passes_the_launch_python_along(tmp_path, monkeypatch):
    from app import macbundle

    monkeypatch.setenv("TLT_LAUNCH_PYTHON", "/opt/homebrew/bin/python3.14")
    monkeypatch.setattr(macbundle, "should_relaunch", lambda root, argv: True)
    monkeypatch.setattr(macbundle, "ensure_bundle_shell", lambda root: tmp_path / "python")
    seen = {}
    macbundle.relaunch_inside_bundle(tmp_path, argv=["main.py"],
                                     execve=lambda path, argv, env: seen.update(env))
    assert seen["TLT_LAUNCH_PYTHON"] == "/opt/homebrew/bin/python3.14"


def _doc_text(name):
    return (REPO / name).read_text(encoding="utf-8")


# 完全磁盘访问怎么加：完整的步骤只在 FAQ 文档里（README 缩短时，这一大段搬进了 docs/faq*.md）；
# 两份 README 里不许再出现「加 LiveCueDesk」这种说法，FAQ 里还要有 cannot_decrypt 和 ⌘⇧G 的手动备用步骤
@pytest.mark.parametrize("name", ["docs/faq.md", "docs/faq.zh-CN.md", "README.md", "README.zh-CN.md"])
def test_readme_does_not_tell_the_operator_to_add_the_bundle(name):
    text = _doc_text(name)
    assert 'add "LiveCueDesk"' not in text
    assert "加入「LiveCueDesk」" not in text
    if name.startswith("docs/faq"):
        assert "cannot_decrypt" in text and "⌘⇧G" in text
