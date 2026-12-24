"""页面扫描：手机同看页（web/viewer.html）和浮窗（web/float.html）的新界面。无头 Chrome，opt-in，同 tests/test_i18n_dom.py：
只有设了 TLT_DOM_SCAN=1、找得到 Chrome 才跑；直播转写进行中的机器上不要设。

和 test_i18n_dom.py 的差别：
- 手机页和浮窗都经 DevTools 定视口（浮窗最小 260×140，--window-size 窄不过约 500px，所以不用它），并且让系统是浅色还是深色
  （Emulation.setEmulatedMedia）。开页后量几次（scan.js 的 mark 步骤），再由 tests/i18n_dom/surf_probe.js 量几样 scan.js 不量的
  （在转的东西、被截断的字、页面上的 id 和控件、颜色）。
- 场景在 tests/i18n_dom/surfaces_scenarios.py（一份新文件，不动公共的场景表）；这里借 test_i18n_dom.py 的装置（假页面服务器、Chrome
  起停、DevTools 客户端），自己的只有加探针的那几行和带色彩模式的开页。
- 场景一共约 160 个，每个开一次 Chrome（约 4 秒）。TLT_DOM_SHOTS=<目录> 时各存一张 PNG（2 倍像素）。
文件末尾几条不开 Chrome，平时照常跑。
"""
import asyncio
import base64
import contextlib
import os
import re
import shutil
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

import aiohttp
import pytest

from tests import socket_net
from tests.i18n_dom import scenarios as S
from tests.i18n_dom import surfaces_scenarios as SS
from tests.test_i18n_dom import (CHROME_TIMEOUT_SEC, FIXTURE_DIR, READY_JS, STEPS_LATE_MS, WEB_DIR, TYPES, ChromeGone, ChromeNoResult, _chrome,
                                 _chrome_argv, _classes, _CDP, _holders, _listing, _Runner, _Site, closing_chrome_when_stopped, devtools_url, dump_json,
                                 find_chrome, needs_chrome, needs_mac, page_html, scanning_takes_over_the_stop_signals, skip_reason)

SCALE = 2
PROBE_NAME = "surf_probe.js"
PROBE_BASE = {"phone": "/v/", "float": "/static/"}


def surface_page_html(scenario, web_dir=WEB_DIR):
    """page_html（探针、场景、替身、scan.js 都插好）再在 scan.js 前面插 surf_probe.js。"""
    html = page_html(scenario, web_dir)
    base = PROBE_BASE[scenario["page"]]
    scan = '<script src="{}scan.js"></script>'.format(base)
    if html.count(scan) != 1:
        raise AssertionError("页面里 {} 应恰好一个".format(scan))
    return html.replace(scan, '<script src="{}{}"></script>'.format(base, PROBE_NAME) + scan, 1)


class _SurfSite(_Site):
    """多端两样：页面里多一个探针脚本；scenario.js 后面接场景自己的 pre_js。"""

    def resolve(self, raw_path):
        path = urlsplit(raw_path).path
        sc = self.scenario
        if path == "/":
            return surface_page_html(sc, self.web_dir).encode("utf-8"), TYPES[".html"]
        if path.rsplit("/", 1)[-1] == PROBE_NAME and path.startswith(("/v/", "/static/")):
            return (FIXTURE_DIR / PROBE_NAME).read_bytes(), TYPES[".js"]
        hit = super().resolve(raw_path)
        if hit and path.rsplit("/", 1)[-1] == "scenario.js" and sc.get("pre_js"):
            return hit[0] + ("\n" + sc["pre_js"] + "\n").encode("utf-8"), hit[1]
        return hit


async def cdp_scan_scheme(ws_url, url, size, deadline, scheme, shot):
    """同 test_i18n_dom.cdp_scan，多一步：开页前把系统的明暗定成 scheme（prefers-color-scheme）。交回 (整页 DOM, PNG 或 None)。"""
    async with aiohttp.ClientSession() as http:
        async with http.ws_connect(ws_url, max_msg_size=0) as ws:
            cdp = _CDP(ws)
            target = (await cdp.call("Target.createTarget", {"url": "about:blank"}))["targetId"]
            session = (await cdp.call("Target.attachToTarget", {"targetId": target, "flatten": True}))["sessionId"]
            await cdp.call("Page.enable", session=session)
            await cdp.call("Emulation.setDeviceMetricsOverride", {
                "width": size[0], "height": size[1], "deviceScaleFactor": SCALE, "mobile": False}, session=session)
            if scheme:
                await cdp.call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": scheme}]},
                               session=session)
            await cdp.call("Page.navigate", {"url": url}, session=session)
            while True:
                try:
                    got = await cdp.call("Runtime.evaluate", {"expression": READY_JS, "returnByValue": True}, session=session)
                    dom = got.get("result", {}).get("value")
                except Exception as exc:          # 导航途中旧的执行上下文没了：下一轮再问（CDPError）
                    if exc.__class__.__name__ != "CDPError":
                        raise
                    dom = None
                if dom:
                    break
                if time.monotonic() > deadline:
                    raise ChromeNoResult("{} 秒内没等到 #i18n-scan：{}".format(CHROME_TIMEOUT_SEC, url))
                await asyncio.sleep(0.1)
            png = None
            if shot:
                data = (await cdp.call("Page.captureScreenshot", {"format": "png"}, session=session))["data"]
                png = base64.b64decode(data)
            return dom, png


def run_surface_chrome(chrome, url, size, lang, profile, scheme, shot):
    """同 test_i18n_dom.run_chrome_cdp，换成带明暗的开页。60 秒没完就杀掉整组并判失败。"""
    argv = _chrome_argv(chrome, size, lang, profile) + ["--hide-scrollbars", "--remote-debugging-port=0", "about:blank"]
    deadline = time.monotonic() + CHROME_TIMEOUT_SEC
    with _chrome(argv) as (proc, out, err):
        ws_url = devtools_url(err, profile)
        while ws_url is None:
            if proc.poll() is not None:
                raise AssertionError("Chrome 没报出 DevTools 地址就退出了（退出码 {}）：{}".format(proc.poll(), url))
            if time.monotonic() > deadline:
                raise ChromeNoResult("Chrome {} 秒没报出 DevTools 地址：{}".format(CHROME_TIMEOUT_SEC, url))
            time.sleep(0.1)
            ws_url = devtools_url(err, profile)
        try:
            with socket_net.allowing(urlsplit(ws_url).port):
                dom, png = asyncio.run(asyncio.wait_for(
                    cdp_scan_scheme(ws_url, url, size, deadline, scheme, shot is not None),
                    timeout=max(1.0, deadline - time.monotonic())))
        except asyncio.TimeoutError:
            raise ChromeNoResult("Chrome {} 秒没有给出结果：{}".format(CHROME_TIMEOUT_SEC, url)) from None
        except ChromeGone as exc:
            raise ChromeGone("{}：{}".format(exc, url)) from exc
    if shot is not None:
        Path(shot).write_bytes(png)
    return dom


class _SurfRunner(_Runner):
    def _url(self, scenario):
        url = "http://127.0.0.1:{}/".format(self.site.server_address[1])
        return url + ("#k=" + S.FAKE_TOKEN if scenario["page"] == "phone" and not scenario.get("no_key") else "")

    def scan(self, name):
        if name not in self._done:
            sc = self.site.scenario = self.scenarios[name]
            url, shot = self._url(sc), self._shot(name)
            dom = self._launch(name, lambda profile: run_surface_chrome(
                self.chrome, url, sc["size"], sc["lang"], profile, sc.get("scheme"), shot))
            ok = {path for path, status in self.site.served if status == 200}
            wanted = self.site.assets(surface_page_html(sc, self.site.web_dir))
            missing = sorted(wanted - ok)
            if missing:           # 装置自己的问题，不是界面的
                raise AssertionError("{}：这些脚本/样式没有端出去 {}".format(name, missing))
            result = dump_json(dom, "i18n-scan")
            if result is None:
                raise AssertionError("{}：DOM 里没有 #i18n-scan，scan.js 没跑到。开头：{}".format(name, dom[:300]))
            if result.get("waited", 0) >= STEPS_LATE_MS:
                raise AssertionError("{}：场景里的 steps 过了该量的时刻还没做完，断在半路了".format(name))
            result["probe"] = dump_json(dom, "i18n-probe")
            result["surf"] = dump_json(dom, "surf-probe")
            if result["surf"] is None:
                raise AssertionError("{}：DOM 里没有 #surf-probe，探针没跑到".format(name))
            result["dom"] = dom
            self._done[name] = result
        return self._done[name]


@contextlib.contextmanager
def surf_scanning(tmp):
    """surf 夹具的全部内容（拆出来，不开 Chrome 的自测好直接用）。"""
    web = tmp / "web"
    # TLT_DOM_WEB：量别处的一份 web/（故意改坏网页确认规则会红时用，改在临时拷贝里，工作区的不动）
    shutil.copytree(os.environ.get("TLT_DOM_WEB") or str(WEB_DIR), str(web))
    site = _SurfSite(web)
    thread = threading.Thread(target=site.serve_forever, daemon=True)
    thread.start()
    try:
        with closing_chrome_when_stopped():
            yield _SurfRunner(site, find_chrome(), SS.build(tmp / "data"), tmp, os.environ.get("TLT_DOM_SHOTS"))
    finally:
        site.shutdown()
        site.server_close()


@pytest.fixture(scope="module")
def surf(tmp_path_factory):
    with surf_scanning(tmp_path_factory.mktemp("i18n_dom_surfaces")) as runner:
        yield runner


# 场景名单（不开 Chrome 就能列出来；Chrome 那几条的参数化用它）。这里也造一遍，造的时间不长（不开浏览器）
_BUILT = None


def _built():
    global _BUILT
    if _BUILT is None:
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            _BUILT = SS.build(Path(tmp))
    return _BUILT


def names(page=None, kinds=None, lang=None):
    """TLT_SURF_ONLY=<正则>：只跑名字对得上的场景（调试用；不设就是全部）。"""
    only = os.environ.get("TLT_SURF_ONLY")
    out = []
    for name, sc in _built().items():
        if only and not re.search(only, name):
            continue
        if page and sc["page"] != page:
            continue
        if kinds and sc["kind"] not in kinds:
            continue
        if lang and sc["lang"] != lang:
            continue
        out.append(name)
    return out


ALL = names()
PHONE = names("phone")
FLOAT = names("float")
EN = names(lang="en")
# 手机页里有字幕卡片和报警卡片的几种：平常、最坏、被拒之外的（断开后列表照留）、直播已结束、报警小格那几种
PHONE_WITH_CARDS = names("phone", ("live", "worst", "reconnecting", "reconnecting-long", "ended", SS.LANDSCAPE_KIND) + SS.TONE_KINDS)
PHONE_STATES = names("phone", SS.PHONE_STATE_KINDS)


def _vis(m):
    return bool(m) and m["width"] > 0 and m["height"] > 0


def _mark(got, name):
    marks = [m for m in got["marks"] if m["name"] == name]
    assert marks, "{}：没有记到 {} 这一次量的结果（场景的 steps 没走完？）".format(got.get("viewport"), name)
    return marks[0]


def _rgb(text):
    nums = re.findall(r"[\d.]+", text or "")
    return [float(n) for n in nums[:3]]


def _lum(text):
    def lin(c):
        c /= 255.0
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = _rgb(text)
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)


# ---- 通用规矩（手机页、浮窗都要）---------------------------------------------------------------

@needs_chrome
@pytest.mark.parametrize("name", EN)
def test_english_surface_has_no_chinese_left(surf, name):
    found = surf.scan(name)["cjk"]
    assert not found, "英文页上还有 {} 处中文：\n{}".format(len(found), _listing(found))


@needs_chrome
@pytest.mark.parametrize("name", EN)
def test_english_surface_never_paints_a_chinese_first_frame(surf, name):
    """页面脚本跑之前 body 必须是隐藏的（防闪规则生效），跑完之后第一时间可见、语言已定、i18n-done 已加。"""
    probe = surf.scan(name)["probe"]
    assert probe is not None, "探针没跑到"
    assert probe["before"] == "hidden", probe
    assert (probe["first"], probe["lang"], probe["done"]) == ("visible", "en", True), probe


@needs_chrome
@pytest.mark.parametrize("name", ALL)
def test_surface_viewport_is_exactly_the_window(surf, name):
    """视口要真是场景说的那么大：量出来的版面才作数（--window-size 在 macOS 的新无头模式里窄不过约 500px）。"""
    got = surf.scan(name)
    assert [got["viewport"]["width"], got["viewport"]["height"]] == surf.scenarios[name]["size"], got["viewport"]


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", ALL)
def test_surface_has_no_sideways_overflow_and_no_cut_text(surf, name):
    """不横向溢出（整页、body 都不比视口宽）、字不被省略号截断、不被 overflow 裁掉、不出屏。
    浮窗的字幕块（从下面裁）和弹幕列表（最旧的从上面滑出）是设计，场景里的 cutExempt 放过这两块。"""
    got = surf.scan(name)
    problems = []
    doc = got["doc"]
    if doc["scrollWidth"] > doc["clientWidth"] or doc["bodyScrollWidth"] > doc["clientWidth"]:
        problems.append("整页横向溢出 {}".format(doc))
    for key in ("cut", "offscreen"):
        problems += ["{} {}".format(key, x) for x in got["surf"][key]]
    assert not problems, "\n".join(problems)


@needs_chrome
@pytest.mark.parametrize("name", ALL)
def test_surface_has_nothing_that_spins(surf, name):
    """没有一直转、一直闪的东西：样式表里没有无限次的动画，页面上此刻也没有在跑的动画（首帧防闪那一下 1.5 秒前就完了）。"""
    s = surf.scan(name)["surf"]
    assert not s["infinite"], s["infinite"]
    running = [a for a in s["anims"] if a["state"] == "running" or a["iterations"] == "infinite"]
    assert not running, running


@needs_chrome
@pytest.mark.parametrize("name", PHONE)
def test_phone_buttons_can_be_pressed(surf, name):
    """能点的东西滚到视口正中以后，中心点上最上面的就是它自己（没被顶栏、底栏、别的东西盖住）。"""
    reach = surf.scan(name)["surf"]["reach"]
    problems = ["{} 被 {} 盖住 {}".format(m["sel"], m["over"], m["text"]) for m in reach if not m["hit"]]
    assert not problems, "\n".join(problems)


@needs_chrome
@pytest.mark.parametrize("name", FLOAT)
def test_float_end_button_can_be_pressed(surf, name):
    got, kind = surf.scan(name), surf.scenarios[name]["kind"]
    reach = got["surf"]["reach"]
    assert len(reach) == (1 if kind in ("ended", "error") else 0), reach
    for m in reach:
        assert m["hit"] and m["h"] >= 30, m


# ---- 手机页 ---------------------------------------------------------------------------------

@needs_chrome
@pytest.mark.parametrize("name", PHONE_WITH_CARDS)
def test_phone_retranslate_target_is_at_least_44_by_44(surf, name):
    """「重译」可点区域不小于 44×44（按钮自己的盒子，不算负外边距）；别的能点的小东西（取消这条、隐藏当前）同一门槛。"""
    marks = _mark(surf.scan(name), "top")["all"]
    retr = [m for m in marks[".cap-retranslate"] if _vis(m)]
    assert retr, "没有可见的「重译」按钮：场景里应该有字幕卡片"
    problems = []
    for sel in (".cap-retranslate", ".alert-dismiss"):
        for m in marks[sel]:
            if _vis(m) and (m["width"] < 43.99 or m["height"] < 43.99):
                problems.append("{} {}×{}".format(sel, m["width"], m["height"]))
    assert not problems, "\n".join(problems)


@needs_chrome
@pytest.mark.parametrize("name", names("phone", (SS.MANY_KIND,)))
def test_phone_live_caption_list_is_the_scroller_and_keeps_following(surf, name):
    """直播中字幕多到超出一屏：整页不竖着滚（documentElement 的 scrollHeight 不超过 clientHeight），字幕区自己是滚动容器、
    贴在最底、最新一句整句在视口里；往上翻字幕区以后再来一句，位置不被拽回（离屏验量到过：字幕区被内容撑到几千像素高，
    跟随设的 scrollTop 没处可滚，直播中不再自动跟到最新一句）。"""
    got = surf.scan(name)
    view = got["viewport"]["height"]
    top = _mark(got, "top")
    html, sec = top["one"]["html"], top["one"]["#caption-section"]
    assert html["scrollHeight"] <= html["clientHeight"] + 1, "整页在竖着滚：{} > {}".format(html["scrollHeight"], html["clientHeight"])
    assert sec["scrollHeight"] > sec["clientHeight"] + 1, "字幕区不是滚动容器：内容高 {}，自己高 {}".format(sec["scrollHeight"], sec["clientHeight"])
    assert sec["clientHeight"] >= 160 - 1 and sec["bottom"] <= view + 1, sec
    assert sec["scrollTop"] >= sec["scrollHeight"] - sec["clientHeight"] - 2, "字幕区没有贴在最底：scrollTop {}".format(sec["scrollTop"])
    last = [m for m in top["all"][".cap-item"] if _vis(m)][-1]
    assert last["top"] >= sec["top"] - 1 and last["bottom"] <= sec["bottom"] + 1 and last["bottom"] <= top["one"]["#bottom-bar"]["top"] + 1, \
        "最新一句不在视口里 {} / {}".format(last, sec)
    after = _mark(got, "afterpush")["one"]["#caption-section"]
    assert after["scrollTop"] <= 5, "往上翻以后来了一句，被拽回了：scrollTop {}".format(after["scrollTop"])


# 断开太久的提示行（reconnecting-long）出现，字幕区矮了一截，viewer.js 的跟随（FOLLOW_SLACK = 120px 容差）认为「还算在底部」不补滚，
# 最后一句最多有 120px 在字幕区的下沿外面，直到下一条消息来（断着的时候不会有）。这是 f250f21 就有的跟随规矩，不在样子这一步范围。
# 查过：不是探针滚出来的（场景的探针在量之后才动，把探针里的滚动整段去掉，红的照旧、数字一样），是这个容差。
# 所以这几个场景不再整条放过（以前是 xfail 不严格，底栏贴底、整宽、字幕区不压底栏这几条断言也跟着不查了）：别的断言照查，
# 只有「最后一句整句在底栏上面」这一条对它放到容差的上限
FOLLOW_SLACK_PX = 120
CAP_ITEM_PAD_BOTTOM_PX = 12   # viewer.css .cap-item 的下内边距；改了那边，这里跟着改


@needs_chrome
@pytest.mark.parametrize("name", PHONE_WITH_CARDS)
def test_phone_bottom_bar_sticks_to_the_bottom_and_covers_nothing(surf, name):
    """底栏贴着视口下边（页面短时在最下面，页面长时 sticky 贴着）；整页滚到底以后最后一句字幕整句在底栏上面。"""
    got = surf.scan(name)
    view = got["viewport"]["height"]
    for label in ("top", "bottom"):
        bar = _mark(got, label)["one"]["#bottom-bar"]
        assert _vis(bar) and abs(bar["bottom"] - view) <= 1.0, (label, bar["bottom"], view)
        assert bar["left"] <= 0.5 and bar["right"] >= got["viewport"]["width"] - 0.5, (label, bar["left"], bar["right"])
    bottom = _mark(got, "bottom")
    bar = bottom["one"]["#bottom-bar"]
    items = [m for m in bottom["all"][".cap-item"] if _vis(m)]
    assert items, "没有字幕卡片"
    last = items[-1]
    section = bottom["one"]["#caption-section"]
    assert section["bottom"] <= bar["top"] + 1.0, (section["bottom"], bar["top"])
    # 拿字幕区的下沿比，不拿底栏顶：两者中间还隔着「弹幕」那一行（390 宽约 53px），拿底栏比会多放过一截。
    # 断开太久那一种：提示行出现、字幕区变矮、跟随容差内不补滚，最多漏出一个容差（见上面 FOLLOW_SLACK_PX）；别的状态一分都不许
    # 量的是卡片底，卡片底下还有 12px 内边距（viewer.css .cap-item），字在它上面：卡片底超出字幕区下沿不到 12px，字整句还在里面。
    # （报警区刚出现、字幕区矮了几 px 时会这样：在跟随容差里，不补滚，只吃掉卡片的内边距。）
    slack = CAP_ITEM_PAD_BOTTOM_PX + (FOLLOW_SLACK_PX if surf.scenarios[name]["kind"] == "reconnecting-long" else 0)
    assert last["bottom"] <= section["bottom"] + 1.0 + slack, \
        "最后一句在字幕区外面：卡片底 {} > 字幕区底 {}（允许 {}）".format(last["bottom"], section["bottom"], slack)


@needs_chrome
# 320×640 放不下，整页滚动接受（设计），收集时就不收，免得和「没 Chrome 跳过」混在一起
@pytest.mark.parametrize("name", [n for n in names("phone", ("live", "reconnecting-long")) if _built()[n]["size"][0] >= 390])
def test_phone_normal_data_fits_one_screen_on_a_normal_phone(surf, name):
    """补改必 2：平常的数据（三条报警，断开太久时再加一条常驻提示）在 390×844、480×900 上一屏放得下：整页不竖着滚、
    「弹幕」那一行整行在视口里（不被贴底的底栏压住）、字幕区不矮于 160px。320×640 放不下，整页滚动接受（设计）。"""
    got = surf.scan(name)
    top = _mark(got, "top")["one"]
    view = got["viewport"]["height"]
    html, sec, toggle, bar = top["html"], top["#caption-section"], top["#comment-toggle"], top["#bottom-bar"]
    assert html["scrollHeight"] <= html["clientHeight"] + 1, "整页在竖着滚：{} > {}".format(html["scrollHeight"], html["clientHeight"])
    assert _vis(toggle) and toggle["bottom"] <= bar["top"] + 1 and toggle["bottom"] <= view + 1, ("弹幕行被压住", toggle, bar)
    assert sec["clientHeight"] >= 160 - 1, "字幕区只剩 {}px".format(sec["clientHeight"])
    # 报警列表的上限真的跟屏高走：min(40vh, max(144px, 视口高 − 640px))（390×844 时 204，480×900 时 260）。
    # 浏览器里 clamp / dvh 没生效、回到 40vh，这里就红
    alert = top["#alert-list"]
    cap = min(0.4 * view, max(144.0, view - 640.0))
    assert _vis(alert) and alert["clientHeight"] <= cap + 1, "报警列表高 {}，上限该是 {}".format(alert["clientHeight"], cap)


@needs_chrome
@pytest.mark.parametrize("name", names("phone", (SS.LANDSCAPE_KIND,)))
def test_phone_landscape_keeps_bar_sticky_caption_area_and_comment_row_reachable(surf, name):
    """补改：横屏 844×390 比一屏内容矮，整页会竖着滚（接受），但底栏一直贴在视口下边、字幕区不矮于 160px、
    整页滚到底以后「弹幕」那一行整行在底栏上面（滚得到），页面没有横向滚动。"""
    got = surf.scan(name)
    view, vw = got["viewport"]["height"], got["viewport"]["width"]
    assert (vw, view) == SS.LANDSCAPE_SIZE, (vw, view)
    for label in ("top", "bottom"):
        one = _mark(got, label)["one"]
        bar = one["#bottom-bar"]
        assert _vis(bar) and abs(bar["bottom"] - view) <= 1.0, (label, "底栏没贴在视口下边", bar["bottom"], view)
        assert one["#caption-section"]["clientHeight"] >= 160 - 1, (label, one["#caption-section"])
        assert one["html"]["scrollWidth"] <= one["html"]["clientWidth"] + 1, (label, "横向滚动", one["html"])
    one = _mark(got, "bottom")["one"]
    toggle, bar = one["#comment-toggle"], one["#bottom-bar"]
    assert _vis(toggle) and toggle["bottom"] <= bar["top"] + 1 and toggle["top"] >= -0.5, ("滚到底以后弹幕行不在底栏上面", toggle, bar)


@needs_chrome
@pytest.mark.parametrize("name", PHONE)
def test_phone_frame_shows_only_when_designed(surf, name):
    """取景框只在连接中、被拒（链接失效 / 没有钥匙 / 中控关了同看）、满员，和直播已结束时出现；别的状态都不出现。"""
    got, kind = surf.scan(name), surf.scenarios[name]["kind"]
    top = _mark(got, "top")["one"]
    state_frame = _vis(top["#state-frame"])
    end_frame = _vis(_mark(got, "bottom")["one"]["#end-frame"])
    assert state_frame == (kind in SS.STATE_FRAME_KINDS), (kind, "顶上的框", top["#state-frame"])
    assert end_frame == (kind in SS.END_FRAME_KINDS), (kind, "字幕末尾的框", end_frame)
    # 框的 DOM 个数也只有这两个（没人悄悄多画一个）
    framed = [c for c in re.findall(r'class="([^"]*)"', got["dom"].split("<body", 1)[1]) if "frame" in c.split()]
    assert len(framed) == 2, "取景框的节点个数变了：{}".format(framed)


@needs_chrome
@pytest.mark.parametrize("name", PHONE_STATES)
def test_phone_every_disconnected_state_can_be_read(surf, name):
    """断开的每一种：字都写对、都在视口里看得见（顶栏第二行、取景框的标题和第二行、断开太久那一句）；灯和标志的颜色对；
    不写「状态未知」（连接中、被拒、重连都不知道直播状态，那一截整个不画）。"""
    got, sc = surf.scan(name), surf.scenarios[name]
    kind, lang = sc["kind"], sc["lang"]
    want = SS.PHONE_TEXT[kind][lang]
    top = _mark(got, "top")["one"]
    conn = top["#conn-text"]
    assert _vis(conn) and conn["inView"], conn
    if "{n}" in want["conn"]:        # 带倒计时的那句：整句比对，只有秒数随便
        assert re.fullmatch(re.escape(want["conn"]).replace(re.escape("{n}"), r"\d+"), conn["text"]), (conn["text"], want)
    else:
        assert conn["text"].startswith(want["conn"]), (conn["text"], want)
    assert conn["scrollWidth"] <= conn["clientWidth"], "顶栏第二行被省略号截了 {}".format(conn)
    assert not _vis(top["#stream-text"]) or kind == "ended", "断开时顶栏不该写直播状态：{}".format(top["#stream-text"])
    if want["frame"]:
        title = top["#state-title"]
        assert _vis(title) and title["inView"] and title["text"] == want["frame"], (title, want)
        nxt = top["#state-next"]
        if want["next"]:
            assert _vis(nxt) and nxt["inView"] and nxt["text"] == want["next"], (nxt, want)
        else:
            assert not _vis(nxt), nxt
    if want.get("end"):
        end = _mark(got, "bottom")["one"]["#end-title"]
        assert _vis(end) and end["inView"] and end["text"] == want["end"], (end, want)
    line = top["#stale-line"]
    if want.get("line"):
        assert _vis(line) and line["inView"] and want["line"] in line["text"], line
    else:
        assert not _vis(line), line
    # 灯和字的颜色（计算后的值）：被拒红、重连黄、连上绿；标志的圆点：被拒红，连着又在直播绿，别的空心
    colors, v = got["surf"]["colors"], got["surf"]["vars"]
    dot = SS.PHONE_DOT[kind]
    assert 'id="conn-dot" class="dot {}"'.format(dot) in got["dom"], dot
    want_dot = {"denied": "--critical", "nokey": "--critical", "full": "--critical", "off": "--critical",
                "reconnecting": "--attention", "reconnecting-long": "--attention", "connected": "--on"}.get(dot)
    if want_dot:
        assert colors["conn-dot"] == v[want_dot], (colors["conn-dot"], v[want_dot])
    if kind in ("denied", "nokey", "full", "off"):
        assert colors["mark-lamp-fill"] == v["--critical"], colors["mark-lamp-fill"]
    else:
        assert colors["mark-lamp-fill"] in ("none", "rgba(0, 0, 0, 0)"), colors["mark-lamp-fill"]


@needs_chrome
@pytest.mark.parametrize("name", names("phone", ("live", "worst", "raw") + SS.TONE_KINDS))
def test_phone_alert_badge_colour_follows_the_heaviest_alert_left(surf, name):
    """顶上报警小格：这台手机还列着的报警里最重的那一档——有精确红，没精确有变体黄，只有相似中性（灯空心）。
    卡片上的分级小标签同色：精确红、变体黄、相似中性。"""
    got, kind = surf.scan(name), surf.scenarios[name]["kind"]
    tone = SS.TONE_EXPECT.get(kind, "fail")
    c, v = got["surf"]["colors"], got["surf"]["vars"]
    count = _mark(got, "top")["one"]["#alert-count"]
    assert count["text"] != "0", "场景里该有报警：{}".format(count)
    want = {"fail": "--critical", "warn": "--attention", "": "--line-control"}[tone]
    assert c["badge-border"] == v[want], (tone, c["badge-border"], v[want])
    if tone:
        assert c["badge-lamp"] == v[want] and c["badge-count"] == v[want], (tone, c)
    else:
        assert c["badge-lamp"] == "rgba(0, 0, 0, 0)" and c["badge-count"] == v["--text"], c    # 空心灯 + 正文色的数字
        assert c["badge-lamp-ring"] != "none", "中性的灯应该是空心圈"
    kinds = {"kind-exact": "--critical", "kind-variant": "--attention", "kind-fuzzy": "--line-control"}
    present = {k: c[k] for k in kinds if c[k]}
    for key, var in kinds.items():
        if c[key] is not None:
            assert c[key] == v[var], (key, c[key], v[var])
    if kind in ("live", "worst"):
        assert set(present) == set(kinds), "场景里三档报警都该在：{}".format(present)


@needs_chrome
@pytest.mark.parametrize("name", PHONE)
def test_phone_shows_nothing_only_the_main_window_has(surf, name):
    """手机页上只有手机页自己的东西：页面里的 id 都是 viewer.html 里写着的（外加扫描自己加的两个）；能点的东西只有那几种
    （弹幕那一行、提示音、语言、重译、取消这条、隐藏当前、回到最新），没有输入框、下拉、链接；主播名、关注名单、闪购商品、
    同看地址和钥匙这些字一个都不出现，类名里也没有主窗口弹幕留意、闪购的那些。"""
    got = surf.scan(name)
    html = (WEB_DIR / "viewer.html").read_text("utf-8")
    allowed_ids = set(re.findall(r'\bid="([^"]+)"', html)) | {"i18n-scan", "i18n-probe", "surf-probe"}
    extra_ids = sorted(set(got["surf"]["ids"]) - allowed_ids)
    assert not extra_ids, "页面上多出主窗口才有的 id：{}".format(extra_ids)
    allowed_btn = {"comment-toggle", "ring-toggle", "lang-toggle", "jump-latest", "alert-clear-seen"}
    allowed_cls = {"cap-retranslate", "alert-dismiss"}
    bad = [c for c in got["surf"]["controls"]
           if not (c["tag"] == "button" and (c["id"] in allowed_btn or set(c["cls"].split()) & allowed_cls))]
    assert not bad, "页面上多出不该有的控件：{}".format(bad)
    body = got["dom"].split("<body", 1)[1]
    leaked = [t for t in SS.FORBIDDEN_TEXT if t in body]
    assert not leaked, "页面上出现了不给手机看的字：{}".format(leaked)
    classes = set(re.findall(r'class="([^"]*)"', body))
    badcls = sorted(c for c in classes for part in c.split() if part.startswith(SS.FORBIDDEN_CLASS))
    assert not badcls, "页面上出现了主窗口的类名：{}".format(badcls)


@needs_chrome
@pytest.mark.parametrize("name", names("phone", ("worst",)))
def test_phone_comment_row_counts_the_new_ones_while_folded(surf, name):
    """弹幕收起时那一行写「弹幕状态 · 新 N 条」（T5）：最坏数据里收起期间来了 12 条（两位数），字不被截断。"""
    got, lang = surf.scan(name), surf.scenarios[name]["lang"]
    # 页面比视口高时这一行在整页的最下面：看整页滚到底那一次
    one = _mark(got, "bottom")["one"]
    assert re.search(r"· 12 new$" if lang == "en" else r"· 新 12 条$", one["#comment-state"]["text"]), one["#comment-state"]["text"]
    toggle = one["#comment-toggle"]
    assert toggle["scrollWidth"] <= toggle["clientWidth"] + 1 and toggle["inView"], toggle


@needs_chrome
@pytest.mark.parametrize("name", PHONE)
def test_phone_top_bar_items_do_not_press_on_each_other(surf, name):
    """顶栏里的字标和报警小格、连接状态和直播状态不互相压（框不相交）。"""
    top = _mark(surf.scan(name), "top")["one"]
    pairs = (("#alert-badge", ".wordmark"), ("#alert-badge", "#page-mark"), (".wordmark", "#page-mark"), ("#conn-text", "#stream-text"))
    problems = []
    for a, b in pairs:
        ra, rb = top.get(a), top.get(b)
        if _vis(ra) and _vis(rb) and min(ra["right"], rb["right"]) - max(ra["left"], rb["left"]) > 0.5 \
                and min(ra["bottom"], rb["bottom"]) - max(ra["top"], rb["top"]) > 0.5:
            problems.append("{} 压着 {}：{} / {}".format(a, b, ra, rb))
    assert not problems, "\n".join(problems)


# ---- 浮窗 -----------------------------------------------------------------------------------

@needs_chrome
@pytest.mark.parametrize("name", FLOAT)
def test_float_is_always_dark(surf, name):
    """浮窗固定深色：系统是浅色（场景里让它浅）时底照样是深的，字照样是浅的；页面自己只有一套深色。"""
    got = surf.scan(name)
    body = got["surf"]["body"]
    assert _lum(body["bg"]) < 0.05 and _lum(body["color"]) > 0.6, body
    assert body["scheme"] == "dark", body
    assert "prefers-color-scheme" not in (WEB_DIR / "float.css").read_text("utf-8")


@needs_chrome
@pytest.mark.parametrize("name", FLOAT)
def test_float_frame_corners_are_green_only_when_the_caption_is_current(surf, name):
    """框角：有当前字幕、不在连接中、没有「N 秒前」→ 绿；否则中性。量的是计算后的颜色，不只看类名。"""
    got, kind = surf.scan(name), surf.scenarios[name]["kind"]
    m = got["measure"]["#f-frame"]
    c, v = got["surf"]["colors"], got["surf"]["vars"]
    healthy = SS.FLOAT_HEALTHY[kind]
    assert _vis(m), "框（字幕、占位或结束卡片的外面）该画出来：{}".format(m)
    assert ("healthy" in m["cls"].split()) == healthy, (kind, m["cls"])
    for key in ("tick-tl", "tick-bl", "tick-br"):
        assert c[key] == v["--f-on" if healthy else "--f-dim"], (kind, key, c[key])


@needs_chrome
@pytest.mark.parametrize("name", FLOAT)
def test_float_status_row_end_card_and_placeholder(surf, name):
    """等第一句 / 连接中 / N 秒前 / 结束卡片：该写的字都写了、看得见；不该有的不在。"""
    got, sc = surf.scan(name), surf.scenarios[name]
    kind, lang = sc["kind"], sc["lang"]
    t, m = SS.FLOAT_TEXT[lang], got["measure"]
    conn, lag, empty, end = m["#f-conn"], m["#f-lag"], m["#f-empty"], m["#f-end"]
    has_caption = kind not in ("waiting", "ended", "error")
    assert _vis(m["#f-caption"]) == has_caption, (kind, m["#f-caption"])
    if has_caption:
        assert _vis(m["#f-time"]) and re.fullmatch(r"\d\d:\d\d:\d\d", m["#f-time"]["text"]), m["#f-time"]
    assert _vis(empty) == (kind == "waiting"), (kind, empty)
    if kind == "waiting":
        assert empty["text"] == t["empty"] and empty["inView"], empty
    assert _vis(conn) == (kind in ("connecting", "reconnecting")), (kind, conn)
    if _vis(conn):
        assert conn["text"] == t["conn"] and conn["inView"] and conn["scrollWidth"] <= conn["clientWidth"] + 1, conn
    assert _vis(lag) == (kind in ("lag", "reconnecting")), (kind, lag)
    if _vis(lag):
        assert re.fullmatch(t["lag"], lag["text"]) and lag["inView"], lag
    assert _vis(end) == (kind in ("ended", "error")), (kind, end)
    if _vis(end):
        assert m["#f-end-title"]["text"] == t["ended" if kind == "ended" else "error"], m["#f-end-title"]
        back = m["#f-end-back"]
        assert _vis(back) and back["text"] == t["back"] and back["inView"] and back["hit"], back
        assert not _vis(m["#f-comments"]) and not _vis(m["#f-caption"]), "结束卡片露着时字幕和弹幕都该收起"
    else:
        assert not _vis(m["#f-end-back"])


@needs_chrome
@pytest.mark.parametrize("name", FLOAT)
def test_float_clock_label_only_belongs_to_a_caption(surf, name):
    """框上边线上的时间是当前这一句字幕的：没有字幕块（等第一句、结束卡片）时不该有。"""
    got = surf.scan(name)
    shown = _vis(got["measure"]["#f-time"])
    assert shown == _vis(got["measure"]["#f-caption"]), (surf.scenarios[name]["kind"], got["measure"]["#f-time"]["text"])


@needs_chrome
@pytest.mark.parametrize("name", FLOAT)
def test_float_first_line_of_the_caption_can_always_be_read(surf, name):
    """有字幕时，译文（或没译成时的原文）的第一整行在字幕块里面：状态行再长，也不能把字幕正文整个挤出可见区。"""
    got = surf.scan(name)
    cap, big = got["measure"]["#f-caption"], got["measure"]["#f-big"]
    if not _vis(cap):
        return
    line = big["fontSize"] * 1.35
    assert _vis(big) and big["top"] + line <= cap["bottom"] + 0.5, \
        "字幕正文的第一行在字幕块外面：正文顶 {} + 一行 {} > 字幕块底 {}（状态行占了 {}）".format(
            big["top"], round(line, 1), cap["bottom"], round(big["top"] - cap["top"], 1))


@needs_chrome
@pytest.mark.parametrize("name", FLOAT)
def test_float_pieces_stay_inside_the_window_and_apart(surf, name):
    """状态行（时间、角标、连接中、N 秒前）在字幕块里面、在窗口里，互相不压；弹幕列表不超出窗口底边；框的角在窗口里。"""
    got = surf.scan(name)
    m, view = got["measure"], got["viewport"]
    problems = []
    cap = m["#f-caption"]
    if _vis(cap):
        for sel in ("#f-meta", "#f-conn", "#f-chip", "#f-lag", "#f-big"):
            x = m[sel]
            if _vis(x) and (x["left"] < -0.5 or x["right"] > view["width"] + 0.5):
                problems.append("{} 出了窗口左右 {}".format(sel, x))
        meta = m["#f-meta"]
        if _vis(meta) and (meta["top"] < cap["top"] - 0.5 or meta["bottom"] > cap["bottom"] + 0.5):
            problems.append("状态行被字幕块裁了 {} / {}".format(meta, cap))
        a, b = m["#f-time"], m["#f-meta"]
        if _vis(a) and _vis(b) and a["bottom"] > b["top"] + 0.5 and a["right"] > b["left"] and a["left"] < b["right"]:
            problems.append("时间压着状态行 {} / {}".format(a, b))
        big = m["#f-big"]
        if _vis(a) and _vis(big) and a["bottom"] > big["top"] + 0.5:
            problems.append("时间压着译文 {} / {}".format(a, big))
        chips = [x for x in (m["#f-conn"], m["#f-chip"], m["#f-lag"]) if _vis(x)]
        for i, x in enumerate(chips):
            for y in chips[i + 1:]:
                if min(x["right"], y["right"]) - max(x["left"], y["left"]) > 0.5 and min(x["bottom"], y["bottom"]) - max(x["top"], y["top"]) > 0.5:
                    problems.append("状态行里两样互相压着 {} / {}".format(x, y))
    comments = m["#f-comments"]
    if _vis(comments) and comments["bottom"] > view["height"] + 1:
        problems.append("弹幕列表超出窗口底边 {} > {}".format(comments["bottom"], view["height"]))
    root = m[".f-root"]
    if root["scrollWidth"] > root["clientWidth"] + 1:
        problems.append(".f-root 横向溢出 {}".format(root))
    for tick in got["all"][".f-tick"]:
        if _vis(tick) and (tick["left"] < -0.5 or tick["right"] > view["width"] + 0.5 or tick["bottom"] > view["height"] + 0.5):
            problems.append("框角出了窗口 {}".format(tick))
    assert not problems, "\n".join(problems)


# ---- 不开 Chrome 的几条 -----------------------------------------------------------------------

def test_the_scenario_set_covers_what_the_task_lists():
    built = _built()
    phone = {(sc["kind"], sc["size"][0], sc["lang"], sc["scheme"]) for sc in built.values() if sc["page"] == "phone"}
    for kind in SS.PHONE_KINDS:
        for (w, _h) in SS.PHONE_SIZES:
            for lang in SS.LANGS:
                for scheme in SS.SCHEMES:
                    assert (kind, w, lang, scheme) in phone, (kind, w, lang, scheme)
    assert sorted({k[1] for k in phone}) == [320, 390, 480, SS.LANDSCAPE_SIZE[0]]   # 竖屏三档 + 横屏一档（只有 landscape 这一种）
    for kind in SS.TONE_KINDS + (SS.RAW_KIND, SS.LANDSCAPE_KIND):
        assert {k[2] for k in phone if k[0] == kind} == {"en", "zh"}
    assert {k[1] for k in phone if k[0] == SS.LANDSCAPE_KIND} == {SS.LANDSCAPE_SIZE[0]}
    flt = {(sc["kind"], tuple(sc["size"]), sc["lang"]) for sc in built.values() if sc["page"] == "float"}
    for kind in SS.FLOAT_KINDS:
        for size in SS.FLOAT_SIZES:
            for lang in SS.LANGS:
                assert (kind, size, lang) in flt, (kind, size, lang)
    assert (460, 330) in SS.FLOAT_SIZES and (260, 140) in SS.FLOAT_SIZES
    assert len(built) == len(set(built))
    assert set(SS.PHONE_TEXT) == set(SS.PHONE_STATE_KINDS) and set(SS.PHONE_DOT) == set(SS.PHONE_STATE_KINDS)
    assert set(SS.FLOAT_HEALTHY) == set(SS.FLOAT_KINDS)


def test_the_expected_words_are_the_ones_the_pages_really_have():
    """期望的字不是凭空写的：手机页的状态字、取景框第二行在 viewer.js 里、浮窗的在 float.js / live-ui.js 里，改了字这里先红，不用等扫描。"""
    viewer_js = (WEB_DIR / "viewer.js").read_text("utf-8")
    for kind, per in SS.PHONE_TEXT.items():
        for lang, want in per.items():
            for key in ("conn", "frame", "next", "line", "end"):
                text = want.get(key)
                if text:
                    assert text in viewer_js or text.rstrip("，") in viewer_js, (kind, lang, key, text)
    float_js = (WEB_DIR / "float.js").read_text("utf-8") + (WEB_DIR / "live-ui.js").read_text("utf-8")
    html = (WEB_DIR / "float.html").read_text("utf-8")
    # 「N 秒前 / N 分钟前」是拼出来的，期望值是一条正则：拿 live-ui.js 里真的那两句各填一个数，都要整句对上
    ago = re.findall(r'L\((?:sec|min) \+ "([^"]+)", (?:sec|min) \+ "([^"]+)"\)', float_js)
    assert len(ago) == 2, ago
    for lang, words in SS.FLOAT_TEXT.items():
        for key, text in words.items():
            if key == "lag":
                assert all(re.fullmatch(text, "20" + pair[lang == "en"]) for pair in ago), (lang, text, ago)
            else:
                assert text in float_js or text in html, (lang, key, text)


def test_the_probe_goes_in_front_of_scan_js_on_both_pages():
    for name in ("ph-live@390-en-light", "fl-live@460x330-en"):
        sc = _built()[name]
        html = surface_page_html(sc)
        base = PROBE_BASE[sc["page"]]
        probe, scan = ('<script src="{}{}"></script>'.format(base, PROBE_NAME)), '<script src="{}scan.js"></script>'.format(base)
        assert html.count(probe) == 1 and html.index(probe) < html.index(scan)


def test_special_scenarios_carry_their_scripts():
    built = _built()
    assert "WebSocket" in built["ph-connecting@320-en-light"]["pre_js"]                     # 连接一直停在「连接中」
    assert "70000" in built["ph-reconnecting-long@320-en-light"]["pre_js"]                  # 拨快时钟：超过 60 秒
    assert not built["ph-reconnecting@320-en-light"].get("pre_js")                           # 60 秒内：不拨
    assert built["ph-nokey@320-en-light"]["no_key"] is True
    assert "pywebview" in built["fl-ended@460x330-en"]["pre_js"] and "pywebview" not in built["fl-live@460x330-en"]["pre_js"]
    assert all(sc["scheme"] == "light" for n, sc in built.items() if n.startswith("fl-") and not n.endswith("-dark"))


def test_the_surface_scan_skips_by_default():
    assert skip_reason({}) is not None
    assert skip_reason({"TLT_DOM_SCAN": "1", "TLT_CHROME": "/nonexistent/chrome-for-test"}) is not None or find_chrome() is not None
    assert _classes('<div class="a b">') == ["a", "b"] and _holders("<b>x</b>", "x")


def test_the_surf_fixture_closes_chrome_when_stopped(tmp_path):
    scanning_takes_over_the_stop_signals(lambda: surf_scanning(tmp_path))
