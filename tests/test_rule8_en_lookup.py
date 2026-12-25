"""CLAUDE.md 第八条的英文闸：拿不到流地址、借浏览器登录、弹幕连接这几路（spec §12.1 G11）。

这几路的失败对程序来说是不透明的：接口不给、握手被拒、读不到登录，原因对方都不说。中英文都按
第八条只写观察和能做的事：以前中文里残留过「可能是 A，也可能是 B」这类猜测，英文从一开始就写成
要核对的几件事，中文后来也照样改了（第八条家族的中文臂由 G2 的 ZH_LABELS / ZH_CAUSAL 查，
见最后一节）。

禁用词两级（tests/i18n_rules.py）：EN_LABELS 贴标签的词（age、rate limit、ban、block、
restrict……）、EN_CAUSAL 猜原因的句式（because、probably、likely……）。

三种查法：
- 源码：resolver.py / browser_login.py / comment_source.py / comments.py 里每一个 L() 对的
  英文臂；resolver.py 里每个 ResolveError 的第一个参数都得是 L() 对（或已经是双语的变量）。
- 运行：真的走一遍 resolver 的错误分类、安全校验、整条解析链收尾，以及 comment_source 的
  各个状态，在英文下渲染，看交到界面上的是不是干净的英文。
- 审计：同一条弹幕状态分别在中文、英文界面下发出，审计记录逐字节相同（终端、审计永远是中文）。

pipeline.browser_only_message 的固定话术在 tests/test_rule8_en.py；它接上这里 advice 的每一个分支
之后的整句，在那个文件的最后一节（跨模块组合）和 tests/test_browser_login.py（_FIXED_FACTS_EN）。
"""
import ast
import asyncio
import json
import re
import socket
import sys
import types

import pytest

from app import browser_login as bl
from app import i18n
from app import resolver
from app.audit import AuditLog
from app.i18n import CJK, L, Bi
from app.pipeline import Pipeline
from app.server import CaptionServer
from tests.helpers import run
from tests.i18n_rules import EN_CAUSAL, EN_LABELS, RULE8_FAMILY, ZH_CAUSAL, ZH_LABELS
from tests.test_comment_safeguard import (BLOCKED_200, REJECTED_400, FakeProc, _run_until,
                                          jline, make_source, make_stale, wait_until)
from tools import i18n_pairs as P

FILES = ("app/resolver.py", "app/browser_login.py", "app/comment_source.py", "app/comments.py")
# 句号（或右括号）后面紧跟着下一句的大写字母 = 两句英文粘在了一起
_GLUED = re.compile(r"\.(?=[A-Z]|macOS\b)|\)(?=[A-Za-z])")


def assert_clean_english(text, where):
    assert isinstance(text, str) and not isinstance(text, Bi), (where, type(text))
    assert text.strip(), where
    assert not CJK.search(text), (where, text)
    hit = EN_LABELS.search(text) or EN_CAUSAL.search(text)
    assert hit is None, (where, hit and hit.group(), text)
    assert "  " not in text.strip() and not _GLUED.search(text), (where, text)


def en(value):
    return i18n.render(value, "en")


# ---- 源码 -------------------------------------------------------------------------------

@pytest.mark.parametrize("path", FILES)
def test_every_english_arm_in_the_file_only_states_observations(path):
    pairs = P.pairs_of(path, P.read(path))
    assert pairs, path
    for pair in pairs:
        assert pair.problem is None, (path, pair.line, pair.problem)
        for arm in pair.ens:
            if not arm.strip():               # L("", " ") 这类分隔符
                continue
            assert not CJK.search(arm), (path, pair.line, arm)
            hit = EN_LABELS.search(arm) or EN_CAUSAL.search(arm)
            assert hit is None, (path, pair.line, hit and hit.group(), arm)


def test_every_resolve_error_in_the_resolver_is_raised_with_a_pair():
    """新加的 ResolveError 直接写中文字面量，英文界面上那句就露中文：这里拦下来。
    变量（message）和 of(exc) 放行——它们的来路本身也是 L() 对，由上面那条查。"""
    tree = ast.parse(P.read("app/resolver.py"))
    raised = [node for node in ast.walk(tree) if isinstance(node, ast.Call)
              and isinstance(node.func, ast.Name) and node.func.id == "ResolveError"]
    assert len(raised) >= 12
    for call in raised:
        first = call.args[0]
        base = first.func.value if (isinstance(first, ast.Call)
                                   and isinstance(first.func, ast.Attribute)
                                   and first.func.attr == "format") else first
        ok = (isinstance(base, ast.Call) and isinstance(base.func, ast.Name)
              and base.func.id in ("L", "LN", "of")) or isinstance(base, ast.Name)
        assert ok, (call.lineno, ast.unparse(first))


def test_layer_labels_keep_the_audit_values_and_say_them_in_english():
    """审计 trace 里的层名一个字不变；拼进界面句子的是同一句中文、另挂英文标签。"""
    for layer, label in resolver.LAYER_LABEL.items():
        assert str(label) == layer and isinstance(label, Bi)
        assert_clean_english(label.en, layer)
    assert resolver._ui_layer("WebKit") == "WebKit"
    assert resolver._ui_layer(resolver.LOGIN_LAYER).en == "live page (signed in)"


# ---- resolver：运行起来交到界面上的英文 ----------------------------------------------------

@pytest.mark.parametrize("stderr,kind", [
    ("ERROR: [tiktok:live] x: The channel is not currently live", "offline"),
    ("ERROR: Unable to find room for @x", "not_found"),
    ("ERROR: This live is private. Log in to watch", "login"),
    ("ERROR: <urlopen error [Errno 8] nodename nor servname provided>", "network"),
    ("ERROR: something nobody has seen before", "unknown"),
])
def test_ytdlp_errors_are_explained_in_english_without_guessing(stderr, kind):
    got_kind, message = resolver._classify_ytdlp_error(stderr)
    assert got_kind == kind
    text = en(message)
    # Details: 后面是 yt-dlp 的原话（数据，比如 "This live is private"），不按我们的措辞查禁用词
    assert_clean_english(text.split("\nDetails: ", 1)[0], kind)
    assert not CJK.search(text), text
    if kind in ("login", "network", "unknown"):                # 这三种把 yt-dlp 的原话放在最后
        assert text.endswith("\nDetails: " + stderr), text
    assert str(message) == resolver._classify_ytdlp_error(stderr)[1]


def test_unknown_ytdlp_error_turns_the_guess_into_checks():
    """不猜是「主播没在播」还是「网络问题」：中英文都只列要核对的三件事。"""
    _, message = resolver._classify_ytdlp_error("ERROR: ???")
    assert "看看主播在不在播、网络通不通、链接对不对" in message
    assert "可能" not in message
    text = en(message)
    assert "Check that the streamer is live, your network is working, and the link is correct" in text
    assert "may" not in text.split("\n")[0]


@pytest.mark.parametrize("url,expect", [
    ("ftp://example.com/a.flv", "Unsupported URL scheme: ftp."),
    ("//example.com/a.flv", "Unsupported URL scheme: (empty)."),
    ("http://127.0.0.1/a.flv", "Refused a stream URL on this computer or the local network"),
])
def test_media_url_checks_fail_in_english(url, expect):
    with pytest.raises(resolver.ResolveError) as exc:
        run(resolver._check_media_url(url))
    text = en(i18n.of(exc.value))
    assert text.startswith(expect), text
    assert_clean_english(text, url)
    assert CJK.search(str(exc.value))                         # 中文（终端、审计）照旧


@pytest.mark.parametrize("url, zh_ui, en_ui, zh_brief, en_brief", [
    ("ftp://example.com/a.flv",
     "不支持此流地址\n地址类型为 ftp，仅支持 http 和 https。",
     "Unsupported stream URL\nThe URL type is ftp. Only http and https are supported.",
     "地址类型为 ftp，不支持", "URL type ftp isn’t supported"),
    ("//example.com/a.flv",
     "不支持此流地址\n地址缺少 http:// 或 https://。",
     "Unsupported stream URL\nThe URL is missing http:// or https://.",
     "地址缺少 http:// 或 https://", "URL is missing http:// or https://"),
    ("http://127.0.0.1/a.flv",
     "未连接本机或局域网流地址\n出于安全考虑，程序不连接自动获取的本机或局域网地址。\n手动粘贴的流地址不受影响。",
     "Local stream URL not connected\nFor safety, the app doesn’t connect to local addresses it finds "
     "automatically.\nStream URLs you paste yourself aren’t affected.",
     "指向本机或局域网，出于安全考虑未连接", "on this computer or local network, not connected for safety"),
    ("http://cdn.example/a.flv",
     "无法解析流地址域名\n找不到域名 cdn.example。\n检查网络连接和 DNS 设置后重试。",
     "Can’t find stream host\nCouldn’t find the host cdn.example.\nCheck your network connection and DNS "
     "settings, then try again.",
     "找不到域名 cdn.example", "couldn’t find the host cdn.example"),
])
def test_media_url_checks_carry_a_short_text_for_the_page(monkeypatch, url, zh_ui, en_ui, zh_brief, en_brief):
    """界面用 ui（第一行主行、换行后是详情）和 brief；str(exc) 是审计和终端记的原句，上一个用例钉着。"""
    def no_dns(*_a, **_k):
        raise socket.gaierror("no such host")

    monkeypatch.setattr(socket, "getaddrinfo", no_dns)
    with pytest.raises(resolver.ResolveError) as exc:
        run(resolver._check_media_url(url))
    assert (str(exc.value.ui), en(exc.value.ui)) == (zh_ui, en_ui)
    assert (str(exc.value.brief), en(exc.value.brief)) == (zh_brief, en_brief)


def _fake_yt_dlp_module(monkeypatch):
    monkeypatch.setitem(sys.modules, "yt_dlp", types.ModuleType("yt_dlp"))


def test_the_end_of_the_lookup_chain_names_the_layers_in_english(monkeypatch, capsys):
    """所有层都没拿到：接口层内部出错、直播页兜底给的地址指向本机（没过安全校验）。
    收尾那句话要带上没过安全校验那件事——中文写审计里的层名，英文写标签，句子之间有空格。
    某一层内部出错不再写进界面句子，留在终端和审计 trace 里。"""
    _fake_yt_dlp_module(monkeypatch)

    async def api_crashes(_url, cookies_browser="auto"):
        raise TypeError("boom")

    async def no_webkit(_url, timeout=None):
        return None, False

    async def ytdlp(_url, cookies=None, browser=None, timeout=45):
        return 1, "", "ERROR: [tiktok:live] x: The channel is not currently live"

    async def page_points_home(_url, browser=None):
        return "http://127.0.0.1:9/live.flv", False

    monkeypatch.setattr(resolver, "_resolve_via_api", api_crashes)
    monkeypatch.setattr(resolver, "_resolve_via_webkit", no_webkit)
    monkeypatch.setattr(resolver, "_run_ytdlp", ytdlp)
    monkeypatch.setattr(resolver, "_resolve_from_page", page_points_home)
    trace = []
    with pytest.raises(resolver.ResolveError) as exc:
        run(resolver.resolve_stream_url("https://www.tiktok.com/@x/live",
                                        cookies_browser="none", trace=trace))
    zh = str(exc.value)
    assert "（另有拿到的地址没过安全校验：直播页兜底：拒绝访问内网/本机地址的流媒体地址（安全限制））" in zh
    assert "内部出错" not in zh
    assert "[警告] 解析路径 官方接口 内部出错，已跳过: boom" in capsys.readouterr().out
    assert trace[0]["layer"] == "官方接口" and "TypeError" in str(trace[0])
    assert [r["layer"] for r in trace] == ["官方接口", "WebKit", "yt-dlp匿名", "直播页兜底"]
    text = en(i18n.of(exc.value))
    assert_clean_english(text, "chain end")
    assert text.startswith("Couldn’t connect to this live stream, but that doesn’t mean it has ended.")
    # 先让人核对用户名（10-26 一场用户名少打了一个字母），中英两边都要有
    assert "Check the username" in text and "核对一下用户名" in zh
    assert ("(Other stream URLs were found but failed the safety check: live page fallback: "
            "Refused a stream URL on this computer or the local network (safety check))") in text
    assert "internal error" not in text
    # 界面那一份：清单单独成行，不说「没过安全校验」（清单里也有域名找不到的）
    assert str(exc.value.ui).endswith("\n部分流地址不可用：\n直播页兜底：指向本机或局域网，出于安全考虑未连接")
    assert "安全校验" not in exc.value.ui
    assert en(exc.value.ui).endswith("\nSome stream URLs can’t be used:\nlive page fallback: on this computer "
                                     "or local network, not connected for safety")
    assert_clean_english(en(exc.value.ui), "chain end ui")
    # 界面上显示的是另一份（ResolveError.ui）：第一行主行，拿到但不能用的地址列在最后，每个一行；审计和终端照旧是上面那份
    shown = resolver.ui_text(exc.value)
    assert str(shown).split("\n")[:3] == [
        "无法连接直播间", "直播不一定已结束。核对用户名，稍后重试。",
        "浏览器中可以观看时，将直播间链接与 .flv 地址一起粘贴，以空格分隔。"]
    assert str(shown).split("\n")[3:] == [
        "部分流地址不可用：", "直播页兜底：指向本机或局域网，出于安全考虑未连接"]
    shown = en(shown)
    assert_clean_english(shown, "chain end, on screen")
    assert shown.split("\n")[:3] == [
        "Can’t connect to live stream", "The stream may still be live. Check the username and try again later.",
        "If it plays in your browser, paste the live link and the .flv URL together, separated by a space."]
    assert shown.split("\n")[3:] == [
        "Some stream URLs can’t be used:",
        "live page fallback: on this computer or local network, not connected for safety"]


def test_the_page_list_of_unusable_urls_adds_the_dns_line_once():
    dns = resolver.ResolveError("x", kind="network", brief=L("找不到域名 {}", "couldn’t find the host {}")
                                .format("cdn.example"))
    old = resolver.ResolveError(L("原句", "Plain reason."))      # 没给 brief 的退回原句
    listed = resolver._rejected_list([(resolver._ui_layer("官方接口"), dns), ("WebKit", old),
                                      (resolver._ui_layer("直播页兜底"), dns)])
    assert str(listed) == ("部分流地址不可用：\n官方接口：找不到域名 cdn.example\nWebKit：原句\n"
                           "直播页兜底：找不到域名 cdn.example\n检查网络连接和 DNS 设置后重试。")
    assert en(listed) == ("Some stream URLs can’t be used:\nofficial API: couldn’t find the host cdn.example\n"
                          "WebKit: Plain reason\nlive page fallback: couldn’t find the host cdn.example\n"
                          "Check your network connection and DNS settings, then try again.")


def test_the_page_list_names_the_same_source_and_reason_only_once(monkeypatch):
    """直播页兜底借登录、匿名各抓一遍，拿到同一个地址：界面清单只出一行，审计和终端那一句照旧记两次。"""
    _fake_yt_dlp_module(monkeypatch)

    async def no_api(_url, cookies_browser="auto"):
        return None, False

    async def no_webkit(_url, timeout=None):
        return None, False

    async def ytdlp(_url, cookies=None, browser=None, timeout=45):
        return 1, "", "ERROR: [tiktok:live] x: The channel is not currently live"

    async def page_points_home(_url, browser=None):
        return "http://127.0.0.1:9/live.flv", False

    monkeypatch.setattr(resolver, "_resolve_via_api", no_api)
    monkeypatch.setattr(resolver, "_resolve_via_webkit", no_webkit)
    monkeypatch.setattr(resolver, "_run_ytdlp", ytdlp)
    monkeypatch.setattr(resolver, "_resolve_from_page", page_points_home)
    monkeypatch.setattr(resolver, "_page_attempts", lambda _browsers: iter(["chrome", None]))
    with pytest.raises(resolver.ResolveError) as exc:
        run(resolver.resolve_stream_url("https://www.tiktok.com/@x/live", cookies_browser="none"))
    row, row_en = ("直播页兜底：指向本机或局域网，出于安全考虑未连接",
                   "live page fallback: on this computer or local network, not connected for safety")
    assert str(exc.value.ui).endswith("\n部分流地址不可用：\n" + row) and str(exc.value.ui).count(row) == 1
    assert en(exc.value.ui).endswith("\nSome stream URLs can’t be used:\n" + row_en)
    assert en(exc.value.ui).count(row_en) == 1
    assert str(exc.value).count("直播页兜底：") == 2

    # 同一来源、原因不同的各留一行，先后不变
    def dns(host):
        return resolver.ResolveError("x", kind="network", brief=L("找不到域名 {}", "couldn’t find the host {}")
                                     .format(host))

    layer = resolver._ui_layer("直播页兜底")
    listed = resolver._rejected_list([(layer, dns("b.example")), (layer, dns("a.example")),
                                      (layer, dns("b.example"))])
    assert str(listed) == ("部分流地址不可用：\n直播页兜底：找不到域名 b.example\n"
                           "直播页兜底：找不到域名 a.example\n检查网络连接和 DNS 设置后重试。")


def test_rejected_layer_reasons_drop_their_full_stop_in_the_list():
    """「层名：原因」清单里的原因是完整句子：英文去掉句末句号，免得和「; 」、右括号叠在一起。
    中文就是原来的 str(exc)。"""
    dns = resolver.ResolveError(L("流媒体域名解析失败：{}（检查网络 / DNS）",
                                  "Couldn’t resolve the stream host {}. Check your network and "
                                  "DNS.").format("cdn.example"), kind="network")
    local = resolver.ResolveError(L("拒绝访问内网/本机地址的流媒体地址（安全限制）",
                                    "Refused a stream URL on this computer or the local network "
                                    "(safety check)."))
    for exc in (dns, local, RuntimeError("plain text.")):
        assert str(resolver._ui_reason(exc)) == str(exc)
    listed = L("；", "; ").join(L("{}：{}", "{}: {}").format(resolver._ui_layer(layer),
                                                          resolver._ui_reason(exc))
                               for layer, exc in (("官方接口", local), ("直播页兜底", dns)))
    assert str(listed) == ("官方接口：拒绝访问内网/本机地址的流媒体地址（安全限制）；"
                           "直播页兜底：流媒体域名解析失败：cdn.example（检查网络 / DNS）")
    assert en(listed) == ("official API: Refused a stream URL on this computer or the local "
                          "network (safety check); live page fallback: Couldn’t resolve the "
                          "stream host cdn.example. Check your network and DNS")


def test_the_api_refusal_says_the_code_in_english(monkeypatch):
    """接口一直回 4003110、借来的登录也没用：只说「没给」和代码，不说为什么。"""
    async def gated_status(_session, _user):
        return "123", 2

    async def gated_json(_session, _url, limit=None, headers=None):
        return {"status_code": 4003110, "data": {"prompts": ""}}

    monkeypatch.setattr(resolver, "_room_status", gated_status)
    monkeypatch.setattr(resolver, "_get_json", gated_json)
    monkeypatch.setattr(resolver, "_browser_order", lambda pref: ("chrome",))
    monkeypatch.setattr(resolver, "_read_login", lambda browser: bl.LoginRead(None, bl.NO_TIKTOK))
    with pytest.raises(resolver.ResolveError) as exc:
        run(resolver._resolve_via_api("https://www.tiktok.com/@x/live"))
    assert exc.value.kind == "browser_only"
    assert str(exc.value) == "TikTok 没有把这个直播间的流地址给程序（代码 4003110）"
    text = en(i18n.of(exc.value))
    assert text == "TikTok didn’t provide a stream URL for this live stream (code 4003110)."
    assert_clean_english(text, "4003110")


# ---- browser_login：每一种观察、每一种步骤 -------------------------------------------------

_CODES = (bl.OK, bl.BLOCKED, bl.NO_DATA, bl.NO_TIKTOK, bl.NOT_LOGGED_IN, bl.CANNOT_DECRYPT,
          bl.KEYCHAIN_WAIT, bl.READABLE, bl.NOT_READ, "error:RuntimeError", "something_new")


@pytest.mark.parametrize("code", _CODES)
def test_every_observation_reads_as_plain_english(code):
    text = en(bl.observed_text({"chrome": code}))
    assert text.startswith("Chrome: ") and text[len("Chrome: ")].islower(), text
    assert_clean_english(text, code)
    shown = en(bl.observed_text({"chrome": code}, ui=True))        # 界面上的说法是另一张表
    assert shown.startswith("Chrome: "), shown
    if code == bl.OK:
        assert shown == "Chrome: TikTok sign-in found"        # 以 TikTok 开头，大写是对的
    else:
        assert shown[len("Chrome: ")].islower(), shown
    assert_clean_english(shown, code)


def test_the_words_on_screen_leave_the_audited_ones_alone():
    """自检的 detail（审计、终端记的）用 _OBSERVED，界面上用 _OBSERVED_UI：每种观察两张表都要有。"""
    assert set(bl._OBSERVED) == set(bl._OBSERVED_UI)
    assert str(bl.observed_text({"safari": bl.BLOCKED, "chrome": bl.NOT_LOGGED_IN})) == (
        "Safari：系统没给权限；Chrome：没看到 TikTok 登录")
    assert str(bl.observed_text({"safari": bl.BLOCKED, "chrome": bl.NOT_LOGGED_IN}, ui=True)) == (
        "Safari：未获授权；Chrome：未找到 TikTok 登录")


def test_blocked_names_no_browser_in_english():
    """spec §10 覆盖 7：observed_text 按浏览器逐条拼，BLOCKED 的说法里不点名浏览器。"""
    text = en(bl.observed_text({"chrome": bl.BLOCKED, "safari": bl.BLOCKED}))
    assert text == "Chrome: macOS hasn’t given access; Safari: macOS hasn’t given access"


@pytest.mark.parametrize("targets", [["/opt/anaconda3/bin/python3.13"],
                                     ["/opt/homebrew/bin/python3.14", "/opt/anaconda3/bin/python3.13"]])
def test_full_disk_access_steps_in_english(targets):
    text = en(bl.fda_steps(targets))
    assert_clean_english(text, targets)
    assert text.startswith("This access applies to Python, so other scripts it runs can also read protected data. Turn "
                           "it off when no longer needed.\nTurn on Full Disk Access for Python:\n"
                           "1. Open System Settings > Privacy & Security > Full Disk Access.\n2. Click +, ")
    for t in targets:
        assert "“{}”".format(t) in text
    assert ("(repeat for each file)" in text) == (len(targets) > 1)


@pytest.mark.parametrize("login", [
    {"chrome": bl.BLOCKED, "safari": bl.BLOCKED},
    {"safari": bl.NOT_LOGGED_IN},
    {"chrome": bl.KEYCHAIN_WAIT, "safari": bl.BLOCKED},
    {"chrome": bl.CANNOT_DECRYPT, "brave": bl.CANNOT_DECRYPT},
    {"chrome": "error:OSError"},
    {"chrome": bl.READABLE},
    {},
])
def test_steps_and_the_no_login_notice_in_english(monkeypatch, login):
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: ["/opt/anaconda3/bin/python3.13"])
    steps = en(bl.steps_text(login))
    if steps:
        assert_clean_english(steps, login)
    notice = en(bl.no_login_notice(login))
    assert_clean_english(notice, login)
    impact = "Streams that need a sign-in may not connect. Other streams work as usual."
    assert "didn’t find a TikTok sign-in in your browsers" not in notice
    assert "disappears" not in notice and impact in notice
    # 不再指向自检那一行：步骤就在这条提示里，直播中首页隐藏着、那一行看不见
    assert "Browser Login" not in notice and "Startup Check" not in notice
    if bl.BLOCKED in login.values():
        lines = notice.split("\n")
        blocked = ", ".join(bl.label(b) for b, c in login.items() if c == bl.BLOCKED)
        assert lines[0] == "Can’t read {} sign-in".format(blocked), lines
        assert lines[1:3] == [en(bl.FDA_SCOPE), impact]


# ---- comment_source：面板上每一种状态说明 ---------------------------------------------------

def _english_details(ui_log):
    return [(state, en(ui)) for state, ui, _tone in ui_log if ui]


def _assert_details_clean(ui_log):
    got = _english_details(ui_log)
    assert got
    for state, text in got:
        assert_clean_english(text, state)
    return [text for _, text in got]


@pytest.mark.parametrize("outcome,expect", [
    ("no-update", "The comments component is up to date."),
    ("pip-failed", "Couldn’t check for a comments component update."),
    ("cooldown", "Already checked for updates in the last few hours."),
    ("recently-failed", "A recent update check failed."),
    ("busy", "The comments component isn’t updated during monitoring."),
])
def test_a_refused_comments_connection_in_english(monkeypatch, outcome, expect):
    stale, _asked = make_stale(outcome, announce_first=outcome != "cooldown")
    cs, state_log, _raw, _calls = make_source(
        monkeypatch, [FakeProc([REJECTED_400], returncode=8)], on_stale=stale)
    assert _run_until(cs, lambda: any("分钟后自动重试" in d for _, d in state_log)) is True
    texts = _assert_details_clean(cs.ui_log)
    assert ("Couldn’t connect. Retrying in 1 min.\nThe comment service refused the connection "
            "(code 400).\n" + expect) in texts, texts


def test_an_upgrade_after_a_blocked_connection_in_english(monkeypatch):
    stale, _asked = make_stale("upgraded", before="7.0.1", after="7.0.2")
    cs, state_log, _raw, calls = make_source(
        monkeypatch, [FakeProc([BLOCKED_200], returncode=7)], on_stale=stale)
    assert _run_until(cs, lambda: len(calls) >= 2, limit=100) is True
    texts = _assert_details_clean(cs.ui_log)
    assert "Checking for updates…\nTikTok didn’t accept the comments connection." in texts
    # 中文和英文说同一件事：不写「暂时」，看不出会拒多久（复审 rule8-and-copy）
    assert "TikTok 没有接受评论连接，正在检查弹幕组件有没有更新…" in [d for _, d in state_log]
    assert "正在检查更新…\nTikTok 未接受评论连接。" in [str(ui) for _, ui, _tone in cs.ui_log]
    assert "Reconnecting…\nComments component updated from 7.0.1 to 7.0.2." in texts


@pytest.mark.parametrize("lines,returncode,expect", [
    ([], 3, "Streamer not live"),
    ([], 4, "Couldn’t connect. Retrying.\nThe comment signing service returned an error. The app retries "
            "automatically."),
    ([], 6, "Streamer not found"),
    ([], 5, "TikTok sign-in required\n1. Sign in to TikTok in your browser.\n2. Click Stop, then click Start."),
])
def test_other_comment_states_in_english(monkeypatch, lines, returncode, expect):
    cs, state_log, _raw, _calls = make_source(monkeypatch, [FakeProc(lines, returncode=returncode)])
    assert _run_until(cs, lambda: any(en(ui) == expect for _, ui, _tone in cs.ui_log), limit=100) is True
    _assert_details_clean(cs.ui_log)


def test_a_comments_connection_error_ends_without_the_raw_text(monkeypatch):
    """专家审查 U5：子进程报 error 后退出，等 _supervise 处理完这次退出（已经起了下一个子进程），
    这时面板停着的那句、以及之前发过的每一句，中英两臂都没有原文；原文只经 raw 走。

    以前这条放在上面的参数表里：只要「出现过」那句英文就算过，剩下只查中文和禁用词。把 _supervise
    换回「说明（原文）」的写法它照样绿——面板最后停在带括号原文的那句，而括号里的英文异常既不是
    中文、也不在禁用词里。"""
    raw = "RuntimeError: boom"
    err = jline({"event": "status", "state": "error", "detail": raw})
    cs, state_log, raw_log, calls = make_source(monkeypatch, [FakeProc([err], returncode=1)])
    shown = []

    async def scenario():
        cs.start("abc")
        ok = await wait_until(lambda: len(calls) >= 2, limit=100)
        shown.extend(cs.ui_log)           # 下一个子进程已经起了：这时的最后一句就是这次掉线后面板停着的话
        await cs.stop()
        return ok

    assert run(scenario()) is True
    assert shown, state_log
    final_state, final_detail, _tone = shown[-1]
    assert final_state == "error"
    assert final_detail == "连接失败，稍后重试"
    assert en(final_detail) == "Couldn’t connect. Retrying."
    assert {d for s, d in state_log if s == "error"} == {"评论连接出错，稍后自动重试"}      # 审计里照旧
    for _state, detail, _t in shown:
        for lang in (i18n.ZH, i18n.EN):
            text = str(i18n.render(detail, lang))
            assert "RuntimeError" not in text and "boom" not in text, (lang, text)
    _assert_details_clean(shown)
    assert [r for _s, _d, r in raw_log] == [raw]


def test_a_comment_state_reaches_the_page_in_english_and_the_audit_in_chinese(tmp_path):
    """G8：同一条弹幕状态在中文、英文界面下各发一次，审计记录（去掉时刻）逐字节相同；
    本机页面那边中文就是中文、英文就是英文。"""
    from app import comment_source as cs_mod

    detail = "{}{}，{} 分钟后自动重试".format(
        "评论服务拒绝了连接{}".format(cs_mod._http_note(400)),
        "；" + cs_mod._FRESHEN_NOTES["no-update"], 5)
    ui = i18n.with_detail(
        L("连接失败，{} 分钟后重试", "Couldn’t connect. Retrying in {} min.").format(5),
        L("评论服务拒绝了连接{}。", "The comment service refused the connection{}.").format(
            cs_mod._code_note(400)),
        cs_mod._FRESHEN_UI["no-update"])

    class FakeClient:
        def __init__(self):
            self.got = []

        async def send_json(self, msg):
            self.got.append(msg)

    audits, pages = {}, {}
    for lang in (i18n.ZH, i18n.EN):
        with i18n.use(lang):
            p = Pipeline.__new__(Pipeline)
            p.server = CaptionServer(port=0)
            client = FakeClient()
            p.server.clients.add(client)
            p.server._transports[client] = None
            p.audit = AuditLog(room_url="https://www.tiktok.com/@demo/live", log_dir=tmp_path / lang)
            asyncio.run(p._publish_comment_source("error", detail, raw="http_status=400", ui=ui))
            p.audit.close(reason="user_stop")
        rows = [json.loads(line) for line in p.audit.path.read_text(encoding="utf-8").splitlines()]
        audits[lang] = [{k: v for k, v in r.items() if k not in ("at", "ts", "started_at",
                                                                 "ended_at")}
                        for r in rows if r["type"] == "comment_source"]
        pages[lang] = [m["detail"] for m in client.got if m.get("type") == "comment_source"]
    assert audits[i18n.ZH] == audits[i18n.EN]
    assert audits[i18n.ZH][0]["detail"] == ("评论服务拒绝了连接（HTTP 400）；弹幕组件已是可用的"
                                            "最新版本，5 分钟后自动重试")
    assert pages[i18n.ZH] == ["连接失败，5 分钟后重试\n评论服务拒绝了连接（代码 400）。\n弹幕组件已是最新版本。"]
    assert pages[i18n.EN] == ["Couldn’t connect. Retrying in 5 min.\nThe comment service refused the "
                              "connection (code 400).\nThe comments component is up to date."]


def test_comment_hints_about_the_engine_in_english():
    from app import comments as comments_mod

    hint = comments_mod.ORIGINAL_ONLY_HINT
    assert_clean_english(en(hint), str(hint))
    assert "original text" in en(hint)


# ---- 第八条家族的中文 ------------------------------------------------------------------------

def test_the_chinese_of_the_whole_rule8_family_names_no_cause():
    """这一族的中文跟英文一样只写观察和能做的事：不出现年龄、限流、封禁、私密、观看限制、地区这类
    标签，也不出现「可能是 A，也可能是 B」「多半」这类猜原因的说法（ZH_LABELS / ZH_CAUSAL；
    G2 的全仓检查查的是同一条，这里按家族逐个文件列出来，红了一眼看得出是哪一句）。"""
    seen = 0
    for path in RULE8_FAMILY:
        for pair in P.pairs_of(path, P.read(path)):
            if not P.in_rule8_family(path, pair.scope):
                continue
            seen += 1
            hit = ZH_LABELS.search(pair.zh) or ZH_CAUSAL.search(pair.zh)
            assert hit is None, (path, pair.line, hit.group(), pair.zh)
    assert seen >= 150                  # 家族认人的规则坏了（一句都没扫到）也要红
