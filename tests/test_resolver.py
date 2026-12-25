"""resolver：错误归类（kind + 中文话术）、媒体地址安检（SSRF 防线）、页面挖流。"""
import asyncio
import sys
import types

import pytest

from app import i18n, resolver
from app.resolver import (
    ResolveError,
    _check_media_url,
    _classify_ytdlp_error,
    _extract_stream_urls,
    _ytdlp_ui,
)


# ---- 错误归类：kind 决定断流重连是否收手，话术决定用户下一步动作 ----

@pytest.mark.parametrize("err,kind,expect", [
    # TikTok 对未登录请求也返回这条，所以文案不能断言「主播下播了」，
    # 要说清不代表下播，并给出浏览器里能看时的办法
    ("ERROR: [tiktok:live] user: The channel is not currently live",
     "offline", "浏览器里看得到的话"),
    ("ERROR: Unable to find room ID", "not_found", "没找到这个直播间"),
    ("ERROR: HTTP Error 404: Not Found", "not_found", "没找到这个直播间"),
    ("ERROR: Unsupported URL: https://x", "not_found", "没找到这个直播间"),
    ("ERROR: This video is private. Log in to access", "login", "要登录才能看"),
    ("ERROR: Use --cookies to provide authentication", "login", "要登录才能看"),
    ("urlopen error timed out", "network", "连不上 TikTok"),
    ("[Errno 8] nodename nor servname provided, or not known",
     "network", "连不上 TikTok"),
    ("getaddrinfo failed", "network", "连不上 TikTok"),
    ("Temporary failure in name resolution", "network", "连不上 TikTok"),
    ("something totally unexpected", "unknown", "连不上这个直播间"),
])
def test_classify_ytdlp_error(err, kind, expect):
    got_kind, message = _classify_ytdlp_error(err)
    assert got_kind == kind
    assert expect in message


_WORDS = {
    "offline": ("ERROR: The channel is not currently live",
                "连不上这个直播间，但不代表下播了。核对一下用户名，过会儿再点「开始翻译」。\n"
                "浏览器里看得到的话，把直播间链接和浏览器里的 .flv 地址一起粘进来，中间空一格。",
                "Couldn’t connect to this live stream, but that doesn’t mean it has ended. Check the "
                "username, then click Start again in a little while.\n"
                "If you can see it in your browser, paste the live link and the .flv URL from your browser "
                "together, separated by a space."),
    "not_found": ("ERROR: Unable to find room ID",
                  "没找到这个直播间。核对一下用户名，或在直播间里点「分享 → 复制链接」，再粘进来。",
                  "Couldn’t find this live stream. Check the username, or in the live stream, click "
                  "Share > Copy link and paste it here."),
    "login": ("ERROR: Log in to access",
              "没能打开这个直播间，收到的回复说要登录才能看。在浏览器里登录 TikTok 再试，已经登录了就换一个直播间。",
              "Couldn’t open this live stream. The reply said it needs a sign-in to watch. Sign in to "
              "TikTok in your browser and try again. If you’re already signed in, try another live stream."),
    "network": ("urlopen error timed out",
                "连不上 TikTok。看看网络，再试一次。",
                "Couldn’t reach TikTok. Check your network, then try again."),
    "unknown": ("something totally unexpected",
                "连不上这个直播间。看看主播在不在播、网络通不通、链接对不对，再试一次。",
                "Couldn’t connect to this live stream. Check that the streamer is live, your network is "
                "working, and the link is correct, then try again."),
}


@pytest.mark.parametrize("kind", sorted(_WORDS))
def test_each_kind_of_lookup_error_is_pinned_word_for_word(kind):
    err, zh, english = _WORDS[kind]
    got_kind, message = _classify_ytdlp_error(err)
    assert got_kind == kind
    said_zh, said_en = i18n.text(message, i18n.ZH), i18n.text(message, i18n.EN)
    if kind in ("login", "network", "unknown"):          # 后面照旧接技术细节
        said_zh, zh_detail = said_zh.split("\n技术细节：", 1)
        said_en, en_detail = said_en.split("\nDetails: ", 1)
        assert zh_detail == en_detail == err
    assert said_zh == zh and said_en == english


# 界面上显示的那一份（ResolveError.ui）：第一行主行，换行后是详情。上面那份进审计和终端，字不动
_SHOWN = {
    "offline": ("无法连接直播间\n直播不一定已结束。核对用户名，稍后重试。\n"
                "浏览器中可以观看时，将直播间链接与 .flv 地址一起粘贴，以空格分隔。",
                "Can’t connect to live stream\nThe stream may still be live. Check the username and try again "
                "later.\nIf it plays in your browser, paste the live link and the .flv URL together, separated "
                "by a space."),
    "not_found": ("未找到直播间\n核对用户名，或在直播间中选择「分享 > 复制链接」后重新粘贴。",
                  "Live stream not found\nCheck the username, or click Share > Copy link in the live stream and "
                  "paste it again."),
    "login": ("TikTok 返回需要登录\n在浏览器中登录 TikTok 后重试。已登录时，尝试其他直播间。",
              "TikTok’s reply asks for a sign-in\nSign in to TikTok in your browser and try again. If you’re "
              "already signed in, try another live stream."),
    "network": ("无法连接 TikTok\n检查网络连接后重试。",
                "Can’t reach TikTok\nCheck your network connection and try again."),
    "unknown": ("无法连接直播间\n检查直播状态、网络连接和直播间链接后重试。",
                "Can’t connect to live stream\nCheck that the streamer is live, your network is working and the "
                "link is correct, then try again."),
}


@pytest.mark.parametrize("kind", sorted(_SHOWN))
def test_each_kind_of_lookup_error_on_screen_is_pinned_word_for_word(kind):
    err = _WORDS[kind][0]
    zh, english = _SHOWN[kind]
    if kind in ("login", "network", "unknown"):          # 和原句一样，后面接技术细节
        zh, english = zh + "\n技术细节：" + err, english + "\nDetails: " + err
    shown = _ytdlp_ui(kind, err)
    assert i18n.text(shown, i18n.ZH) == zh and i18n.text(shown, i18n.EN) == english


def _both(text):
    return i18n.text(text, i18n.ZH), i18n.text(text, i18n.EN)


def test_a_lookup_that_times_out_on_screen_is_pinned_word_for_word(monkeypatch):
    class Hung:
        returncode = None

        async def communicate(self):
            await asyncio.sleep(60)

        def kill(self):
            self.returncode = -9

        async def wait(self):
            return self.returncode

    async def spawn(*_a, **_k):
        return Hung()

    monkeypatch.setattr(resolver.asyncio, "create_subprocess_exec", spawn)
    monkeypatch.setattr(resolver, "_stamp_anon", lambda: None)
    with pytest.raises(ResolveError) as exc:
        asyncio.run(resolver._run_ytdlp("https://www.tiktok.com/@x/live", timeout=0.01))
    assert exc.value.kind == "network"
    assert _both(resolver.ui_text(exc.value)) == (
        "获取流地址超时\n确认本机可以打开 tiktok.com，然后重试。",
        "Stream URL lookup timed out\nCheck that this computer can open tiktok.com, then try again.")
    assert str(exc.value) == "解析直播流超时（请确认这台电脑能打开 tiktok.com，然后重试）"      # 审计、终端照旧


@pytest.mark.parametrize("module,kind,shown,recorded", [
    (None, "internal",
     ("yt-dlp 未安装\n重新打开程序后将自动安装。\n手动安装：pip install -r requirements.txt",
      "yt-dlp not installed\nReopen the app to install it automatically.\n"
      "To install it by hand: pip install -r requirements.txt"),
     "组件 yt-dlp 缺失：请关闭程序后重新打开，会自动补装。（进阶：pip install -r requirements.txt）"),
    (types.ModuleType("yt_dlp"), "unknown",
     ("未获取到流地址\nyt-dlp 未返回流地址。", "No stream URL found\nyt-dlp didn’t return a stream URL."),
     "yt-dlp 没有返回流地址"),
], ids=["not-installed", "no-output"])
def test_no_ytdlp_or_no_output_on_screen_is_pinned_word_for_word(monkeypatch, module, kind, shown, recorded):
    async def nothing(_url, **_k):
        return None, False

    async def silent(_url, **_k):
        return 0, "", ""

    monkeypatch.setitem(sys.modules, "yt_dlp", module)          # None = import 不到
    monkeypatch.setattr(resolver, "_resolve_via_api", nothing)
    monkeypatch.setattr(resolver, "_resolve_via_webkit", nothing)
    monkeypatch.setattr(resolver, "_run_ytdlp", silent)
    # 没有输出时现在会先转去直播页兜底，走不到最后那道防线；让前面那一关放行，才量得到它的字
    monkeypatch.setattr(resolver, "_first_url", lambda _out: "x")
    with pytest.raises(ResolveError) as exc:
        asyncio.run(resolver.resolve_stream_url("https://www.tiktok.com/@x/live", cookies_browser="none"))
    assert exc.value.kind == kind
    assert _both(resolver.ui_text(exc.value)) == shown
    assert str(exc.value) == recorded                            # 审计、终端照旧


def test_the_network_message_says_only_that_tiktok_was_unreachable():
    """复审（rule8-and-copy）：这一支只要报错里带 connection / timed out 就触发，对端关了连接也算，
    看不出是不是本机网络差、是不是暂时的。中文以前比英文多说了「网络连接不畅，暂时……」，
    现在和英文说同一件事（CLAUDE.md 第八条）。"""
    kind, message = _classify_ytdlp_error("ERROR: Remote end closed connection without response")
    assert kind == "network"
    assert message.startswith("连不上 TikTok。看看网络，再试一次。")
    assert "不畅" not in message and "暂时" not in message
    assert i18n.text(message, i18n.EN).startswith(
        "Couldn’t reach TikTok. Check your network, then try again.")


def test_classify_keeps_technical_detail_for_ambiguous_kinds():
    _, message = _classify_ytdlp_error("first line\nlast line of stderr")
    assert "last line of stderr" in message      # 兜底分支保留最后一行供排障


def test_resolve_error_kind_defaults_to_unknown():
    assert ResolveError("x").kind == "unknown"
    assert ResolveError("x", kind="offline").kind == "offline"


# ---- 媒体地址安检：派生地址（不可信）必须挡内网，用户输入（可信）放行 ----

def _check(url, trusted):
    return asyncio.run(_check_media_url(url, trusted=trusted))


def test_check_media_url_rejects_bad_schemes():
    with pytest.raises(ResolveError):
        _check("rtmp://example.com/live", trusted=False)
    with pytest.raises(ResolveError):
        _check("file:///etc/passwd", trusted=False)   # file 仅可信输入允许


def test_check_media_url_trusted_allows_file_and_local():
    # 用户自己输入的地址：本地文件、本机推流都是合理用法，不构成提权
    assert _check("file:///tmp/a.flv", trusted=True) == "file:///tmp/a.flv"
    assert _check("http://127.0.0.1:9000/live.flv", trusted=True)


@pytest.mark.parametrize("host", [
    "127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.1.1", "[::1]", "0.0.0.0",
])
def test_check_media_url_untrusted_blocks_private_literal_ips(host):
    # 字面 IP 走 ipaddress 分支，不发 DNS——CI 无网络也能测
    with pytest.raises(ResolveError):
        _check("http://{}/steal".format(host), trusted=False)


def test_check_media_url_untrusted_allows_public_https():
    url = "https://93.184.216.34/live.flv"          # 公网字面 IP，无需 DNS
    assert _check(url, trusted=False) == url


# ---- 页面挖流（yt-dlp 失效时的兜底通道）：转义还原 + 三级优先级 ----

def test_extract_prefers_pure_audio_stream():
    html = (
        '{"flv":"https:\\/\\/pull.example.com\\/live\\/a.flv?x=1\\u0026y=2",'
        '"ao":"https:\\/\\/pull.example.com\\/live\\/a.flv?only_audio=1\\u0026z=3"}'
    )
    got = _extract_stream_urls(html)
    assert got == "https://pull.example.com/live/a.flv?only_audio=1&z=3"


def test_extract_falls_back_to_flv_then_any():
    # 注意：_PAGE_URL_RE 要求主机+路径至少 10 个字符（过滤碎片误匹配）
    html_flv = ('{"a":"https:\\/\\/pull.example.com\\/live\\/s.m3u8",'
                '"b":"https:\\/\\/pull.example.com\\/live\\/s.flv"}')
    assert _extract_stream_urls(html_flv) == "https://pull.example.com/live/s.flv"
    html_m3u8 = '{"a":"https:\\/\\/pull.example.com\\/live\\/s.m3u8"}'
    assert _extract_stream_urls(html_m3u8) == "https://pull.example.com/live/s.m3u8"


def test_extract_returns_none_when_no_stream():
    assert _extract_stream_urls("<html>no streams here</html>") is None


def test_offline_message_does_not_claim_streamer_is_offline():
    """实测：同一时刻 6 个在播房间里 5 个被 yt-dlp 判为「未开播」。
    文案断言「主播没在播」会把用户引到错误方向。"""
    _, message = _classify_ytdlp_error("The channel is not currently live")
    assert "不代表下播" in message
    assert not message.startswith("主播现在没有开播")


# ---- 借用浏览器登录态：TikTok 对未登录请求把在播房间报成「未开播」 ----

def test_browser_order_prefers_remembered(monkeypatch, tmp_path):
    import sys as _sys
    from app import resolver, settings
    monkeypatch.setattr(_sys, "platform", "linux")       # macOS 的顺序见下一条
    monkeypatch.setattr(settings, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setattr(resolver, "_installed_browsers",
                        lambda: ("chrome", "safari", "firefox"))
    assert resolver._browser_order("auto")[0] == "chrome"
    settings.save_setting("cookies_browser", "firefox")
    order = resolver._browser_order("auto")
    assert order[0] == "firefox"                 # 上次成功的排最前
    assert set(order) == {"chrome", "safari", "firefox"}


def test_safari_stays_ahead_of_the_remembered_browser_on_macos(monkeypatch, tmp_path):
    """macOS 上读 Safari 不花时间，读到登录就不再读别的：记住的浏览器排在它后面。"""
    import sys as _sys
    from app import resolver, settings
    monkeypatch.setattr(_sys, "platform", "darwin")
    monkeypatch.setattr(settings, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setattr(resolver, "_installed_browsers",
                        lambda: ("safari", "chrome", "firefox"))
    settings.save_setting("cookies_browser", "firefox")
    assert resolver._browser_order("auto") == ("safari", "firefox", "chrome")


def test_explicit_browser_preference_wins(monkeypatch, tmp_path):
    from app import resolver, settings
    monkeypatch.setattr(settings, "SETTINGS_FILE", tmp_path / "settings.json")
    assert resolver._browser_order("safari") == ("safari",)


def test_safari_tried_first_on_macos(monkeypatch):
    """2026-09-17 起 Safari 排最前：实测读它 0.0 秒、不碰钥匙串，没授权时立刻
    PermissionError（不会卡住）；读 Chrome 约 5 秒还要向钥匙串要密钥。"""
    import sys as _sys
    from pathlib import Path
    from app import resolver
    with monkeypatch.context() as m:       # 只在这一次调用期间改，别碰到 pytest 自己的收尾
        m.setattr(_sys, "platform", "darwin")
        m.setattr(Path, "exists", lambda self: True)           # 假装六个浏览器都装了
        order = resolver._installed_browsers()
    assert order[0] == "safari" and set(order) == set(resolver.BROWSER_CANDIDATES)


def test_browser_attempt_timeout_is_short():
    """单个浏览器读不到 cookie 应快速失败换下一个，不能拖垮整体解析。"""
    from app.resolver import BROWSER_ATTEMPT_TIMEOUT
    assert BROWSER_ATTEMPT_TIMEOUT <= 25
