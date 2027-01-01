"""新界面（状态条、状态行、字幕区 + 取景框、停靠栏、整列面板）的版面场景。名字是编的（demo / Lumaflor 一类），不含真实的人名、店名、账号。

场景里的 steps（见 fake_ws.js）在页面里依次推消息、点、滚、量：mark 步骤把当时的几何量记下来，终局扫描一并交出，
断言在 tests/test_i18n_dom.py 里。窗口大小（含 420 宽、600 高）经 DevTools 定死。
"""
import copy

from tests.i18n_dom import scenarios as S

# 每个断点两侧各一档，再加默认窗口和最小窗口。1200×800 是默认，1000×760 是原来的默认，420×480 是最小
BREAKS = ((599, 600), (859, 860), (959, 960), (1199, 1200))
# 网页里还有几处用窗口宽度写的分界，也各量两侧：719/720（600–719 收闲处）、659/660 和 999/1000（字幕区标题行两行变一行：
# 窗口窄于 660 或在 860–999 折两行，其余一行；停靠栏 360，所以 1000 时字幕区 640）；619/620、979/980 是这条分界以前的位置，
# 现在两侧都是同一种样子，留着量，免得有人把分界挪回去。状态条和字幕区标题行的规则都按 SIZES + EXTRA_SIZES 量
EXTRA_BREAKS = ((619, 620), (659, 660), (719, 720), (979, 980), (999, 1000))
EXTRA_SIZES = tuple((w, 760) for pair in EXTRA_BREAKS for w in pair if (w, 760) not in S.SIZES)
BAR_SIZES = ((1000, 760), (1200, 800), (720, 760), (420, 480))        # 当前字幕：最怕 1 要查的几档
DOCK_SIZES = ((1000, 600), (1200, 600), (860, 600), (720, 600), (420, 600))
SHEET_SIZES = ((1200, 800), (860, 760), (859, 760), (420, 480))
FAMILIES = ("strip-base", "strip-worst")
SIZES = S.SIZES


def _tag(w, h, lang):
    return "@{}x{}".format(w, h) + ("-zh" if lang == "zh" else "")


def _sized(sc, name, w, h):
    out = copy.deepcopy(sc)
    out["name"], out["size"] = name, [w, h]
    return out


def _live(tmp, lang, variant):
    with S.i18n.use(lang):
        server, live = S._live_server(lang, tmp, variant)
        return S._scenario("tmp", "desktop", lang, S._desktop_messages(server, lang, live))


# ---- 状态条 ------------------------------------------------------------------------------

def strip_scenarios(tmp):
    out = {}
    for family, variant in (("strip-base", "base"), ("strip-worst", "worst")):
        for lang in ("en", "zh"):
            base = _live(tmp, lang, variant)
            for w, h in SIZES + EXTRA_SIZES:
                name = family + _tag(w, h, lang)
                out[name] = _sized(base, name, w, h)
    return out


# ---- 手机同看没开成、没读到地址 -------------------------------------------------------------
# strip-fail：最坏数据加「无法开启 / Couldn’t turn on」（小格上最长的状态字，只有 ≥1200 才写字，所以只量 1200 宽）；
# sheet-share-fail / sheet-share-noip：平常数据，打开手机同看面板量一次，再点开「详情」量一次
SHARE_BAD_SIZE = (1200, 800)
SHARE_BAD_KINDS = {"fail": (S.share_failed, "#share-help-btn"), "noip": (S.share_no_ip, "#share-status-more")}
SHARE_BAD_SEL = ["#share-panel", "#share-lamp", "#share-state", "#share-help-btn", "#share-collapse", "#share-desc", "#share-status", "#share-status-value",
                 "#share-status-more", "#share-status-detail", "#share-toggle", "#share-close", "#share-qr", "#share-link-note", "#share-help",
                 "#share-fail-detail"]


def share_bad_scenarios(tmp):
    out = {}
    w, h = SHARE_BAD_SIZE

    def live(lang, variant, payload):
        with S.i18n.use(lang):
            server, messages = S._live_server(lang, tmp, variant)
            server.config["viewer"] = payload()
            return S._scenario("tmp", "desktop", lang, S._desktop_messages(server, lang, messages))
    for lang in ("en", "zh"):
        name = "strip-fail" + _tag(w, h, lang)
        out[name] = _sized(live(lang, "worst", S.share_failed), name, w, h)
        for kind, (payload, more) in SHARE_BAD_KINDS.items():
            name = "sheet-share-{}".format(kind) + _tag(w, h, lang)
            sc = _sized(live(lang, "base", payload), name, w, h)
            sel = SHEET_SEL + SHARE_BAD_SEL
            sc["steps"] = [{"wait": 300}, {"click": "#share-btn"}, {"wait": 400}, {"mark": "open", "sel": sel},
                           {"click": more}, {"wait": 300}, {"mark": "detail", "sel": sel}]
            sc["scanAt"] = 2000
            out[name] = sc
    return out


def strip_fail_names():
    return ["strip-fail" + _tag(*SHARE_BAD_SIZE, lang) for lang in ("en", "zh")]


def sheet_share_bad_names():
    return ["sheet-share-{}".format(k) + _tag(*SHARE_BAD_SIZE, lang) for lang in ("en", "zh") for k in SHARE_BAD_KINDS]


# ---- 当前字幕（最怕 1） --------------------------------------------------------------------

LONG_ES = ("Les cuento que esta crema lleva tres meses en el mercado y ya la usan miles de personas todos los días, "
           "porque aclara las manchas, hidrata la piel y no deja sensación grasosa; además viene con un descuento "
           "que solo dura esta noche, así que si la quieren, agárrenla ahora antes de que se acabe el inventario. ") * 2
LONG_EN = ("I'll tell you this cream has been on the market for three months and thousands of people already use it "
           "every day, because it fades spots, hydrates the skin and leaves no greasy feel; it also comes with a "
           "discount that only lasts tonight, so if you want it, grab it now before the stock runs out. ") * 2
BAR_SEL = ["#stage", "#live-frame", "#live-bar", "#live-translated", "#live-original", "#live-meta", "#history",
           "#conditions", "#jump-latest"]


def _bar_steps():
    cap = S._caption
    upd = S._caption_update
    mark = lambda name: {"mark": name, "sel": BAR_SEL}           # noqa: E731
    return [
        {"wait": 300}, mark("replay"),
        {"push": [cap(40, "Ok, gracias", src="en", target="en")]}, {"wait": 200}, mark("short"),
        {"push": [cap(41, LONG_ES), upd(41, LONG_EN)]}, {"wait": 300}, mark("long"),
        # 译文晚到：先放原文（等满 4 秒），大字灰、小字「翻译中」；译文到了再换
        {"push": [cap(42, LONG_ES)]}, {"wait": 4400}, mark("late-original"),
        {"push": [upd(42, LONG_EN)]}, {"wait": 300}, mark("late-done"),
        {"click": "#cond-toggle"}, {"wait": 300}, mark("cond-open"),
        {"set": "#font-size", "value": 60}, {"wait": 400}, mark("font-max"),
        {"push": [cap(43, LONG_ES), upd(43, LONG_EN)]}, {"wait": 300}, mark("font-max-long"),
    ]


def bar_scenarios(tmp):
    out = {}
    for lang, sizes in (("en", BAR_SIZES), ("zh", ((1000, 760), (420, 480)))):
        base = _live(tmp, lang, "base")
        for w, h in sizes:
            name = "bar" + _tag(w, h, lang)
            sc = _sized(base, name, w, h)
            sc["steps"] = _bar_steps()
            sc["scanAt"] = 10000
            out[name] = sc
    return out


def _scroll_steps():
    cap = S._caption
    many = [S._caption(100 + i, "Frase número {} de la historia".format(i), src="en", target="en") for i in range(40)]
    mk = lambda name: {"mark": name, "sel": ["#history", "#jump-latest", "#live-bar"]}      # noqa: E731
    return [
        {"wait": 300}, {"push": many}, {"wait": 400}, {"scroll": "#history", "top": "bottom"}, {"wait": 200},
        {"push": [cap(150, "uno", src="en", target="en")]}, {"wait": 300}, mk("follow-before"),
        {"push": [cap(151, "dos", src="en", target="en")]}, {"wait": 300}, mk("follow-after"),
        # 滚到顶的同一刻来一句（scroll 事件还没来）：12-17 查到页面会在这个空档里把人拽回底部，见 tests/scroll-catch-up.test.mjs
        {"scroll": "#history", "top": 0, "pushAfter": [cap(152, "tres", src="en", target="en")]}, {"wait": 300}, mk("up-before"),
        {"push": [cap(153, "cuatro", src="en", target="en")]}, {"wait": 400}, mk("up-after"),
        {"push": [cap(154, "cinco", src="en", target="en")]}, {"wait": 400}, mk("up-after2"),
    ]


def scroll_scenarios(tmp):
    out = {}
    base = _live(tmp, "en", "base")
    for w, h in ((1200, 800), (1000, 760), (420, 480)):
        name = "scroll" + _tag(w, h, "en")
        sc = _sized(base, name, w, h)
        sc["steps"] = _scroll_steps()
        sc["scanAt"] = 4500
        out[name] = sc
    return out


# ---- 状态行（最怕 5） ----------------------------------------------------------------------

COND_SEL = ["#conditions", "#cond-list", "#cond-toggle", "#alert-new", "#comment-panel > .panel-head", "#comment-switch", "#comment-switch .seg", ".cmt-subline"]


def _live_alert(aid, tier, term):
    """页面收到的一条新报警（不带 replay：精确的会在状态行立刻出一条红的；变体、疑似在 <860 汇总成一条黄的）。"""
    return {"type": "alert", "alert_id": aid, "term": term, "tier": tier, "matched": term, "ts": S.NOW + 5,
            "context": "esta crema {} las manchas".format(term), "streamer": S.STREAMER, "session": "s1",
            "ui_clients": 1, "session_total": aid}


def _cond_steps():
    return [
        {"wait": 300}, {"push": [_live_alert(98, "variant", "curan"), _live_alert(99, "exact", "cura")]}, {"wait": 300},
        {"mark": "collapsed", "sel": COND_SEL, "all": [".cond", ".cond-head", ".alert-line"]},
        {"click": "#cond-toggle"}, {"wait": 300},
        {"mark": "open", "sel": COND_SEL, "all": [".cond", ".cond-head", ".incident-close", ".alert-line"],
         "reach": [".incident-close", "#cond-toggle", ".alert-line .cond-act", "#guard-bar-seen", "#guard-bar-main"]},
        {"scroll": "#cond-list", "top": "bottom"}, {"wait": 200},
        {"mark": "open-bottom", "sel": COND_SEL, "all": [".cond", ".incident-close"]},
        {"click": "#cond-toggle"}, {"wait": 300}, {"mark": "closed-again", "sel": COND_SEL, "all": [".cond", ".cond-head"]},
    ]


def _many_conditions(tmp, lang):
    """直播中、状态行里有一堆：时钟间隙、覆盖率、没有声音、识别降级、弹幕留意、精确命中的报警。"""
    with S.i18n.use(lang):
        server, live = S._live_server(lang, tmp, "base")
        S._coverage_notice(server)
        server.config["guard_state"] = dict(S.GUARD_STATE)
        S._feed(server, S._guard_marked() + S._guard_events() + S._guard_comments())
        msgs = S._desktop_messages(server, lang, live)
        return S._scenario("tmp", "desktop", lang, msgs)


def cond_scenarios(tmp):
    out = {}
    one = _live(tmp, "en", "base")
    one["messages"] = [m for m in one["messages"] if m.get("type") not in ("health", "incident")]
    cfg = one["messages"][0]["config"]
    cfg["incidents"] = {}
    cfg["alerts_enabled"] = False
    for lang in ("en", "zh"):
        many = _many_conditions(tmp, lang)
        for w, h in ((1200, 800), (420, 480)):
            name = "cond-many" + _tag(w, h, lang)
            sc = _sized(many, name, w, h)
            sc["steps"] = _cond_steps()
            sc["scanAt"] = 3500
            out[name] = sc
    for w, h in ((1200, 800), (420, 480)):
        name = "cond-one" + _tag(w, h, "en")
        sc = _sized(one, name, w, h)
        sc["steps"] = [{"wait": 300}, {"mark": "collapsed", "sel": COND_SEL, "all": [".cond", ".cond-head"]}]
        out[name] = sc
    return out


# ---- 停靠栏（三格全开，窗口只有 600 高） ----------------------------------------------------

DOCK_SEL = ["#dock", "#app-body", "#alert-panel", "#alert-body", "#flash-cell", "#flash-panel", "#comment-panel",
            "#comment-body", "#comment-list", "#strip", "#conditions"]


def dock_scenarios(tmp):
    out = {}
    for lang in ("en", "zh"):
        with S.i18n.use(lang):
            server, live = S._live_server(lang, tmp, "worst")
            S._feed(server, S._comments())
            msgs = S._desktop_messages(server, lang, live)
        base = S._scenario("tmp", "desktop", lang, msgs, storage={"alertPanelOpen": "1", "flashPanelOpen": "1"})
        for w, h in DOCK_SIZES:
            name = "dock" + _tag(w, h, lang)
            sc = _sized(base, name, w, h)
            sc["steps"] = [
                {"wait": 400}, {"mark": "top", "sel": DOCK_SEL},
                {"scroll": "#dock", "top": "bottom"}, {"scroll": "#app-body", "top": "bottom"}, {"wait": 300},
                {"mark": "bottom", "sel": DOCK_SEL},
            ]
            sc["scanAt"] = 1800
            out[name] = sc
    return out


# 三格全开、闪购在跑（最坏数据：商品多，还有待批准和截止时间）：弹幕列表的顶边要在窗口里，不用滚就看得到弹幕（设计稿：闪购先让）
FULL_SIZES = ((1000, 760), (1200, 800), (1000, 600))


def dockfull_scenarios(tmp):
    out = {}
    for lang in ("en", "zh"):
        with S.i18n.use(lang):
            server, live = S._live_server(lang, tmp, "worst")
            S._feed(server, S._comments())
            flash = server.config["flash_sale"]
            flash["approvals_pending"] = 2
            flash["app_version"] = "0.9.0"
            flash["cutoff_ms"] = int(S.time.time() * 1000) + 3 * 3600 * 1000
            server.config["flash_start_enabled"] = True
            msgs = S._desktop_messages(server, lang, live)
        base = S._scenario("tmp", "desktop", lang, msgs, storage={"alertPanelOpen": "1", "flashPanelOpen": "1"})
        for w, h in FULL_SIZES:
            name = "dockfull" + _tag(w, h, lang)
            sc = _sized(base, name, w, h)
            sc["steps"] = [{"wait": 500}, {"mark": "top", "sel": DOCK_SEL + ["#flash-approve", "#flash-products"], "all": [".flash-row"]}]
            sc["scanAt"] = 2000
            out[name] = sc
    return out


def dockfull_names():
    return ["dockfull" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in FULL_SIZES]


# ---- 整列面板 ------------------------------------------------------------------------------

SHEET_SEL = ["#dock", "#stage", "#strip", "#conditions", "#app-body", "#share-panel", "#switch-panel", "#flash-cell", "#switch-confirm",
             "#app-body-wrap", "#flash-panel", "#alert-panel", "#alert-body", "#live-frame", ".frame-head"]
# 换主播确认按钮武装后（点开面板、再点一个最近直播间）：上面写「确认换到 @B」，带主播名，最长。
# 旧的 test_live_top_bar_fits 在 5 档宽度 × 6 个直播场景量过它不被截；这里每个断点两侧加默认窗口、最小窗口都量，
# 平常数据一份、最坏数据（当前 24 字符账号、要换的那个也是 24 字符）一份
ARMED_SIZES = ((420, 480), (599, 760), (600, 760), (720, 760), (859, 760), (860, 760), (960, 760), (1000, 760), (1200, 800))
ARMED_OTHER = "demo_otra_lumaflor_store"                              # 24 字符，最坏数据里要换去的那个主播
PICK_RECENT = "#switch-recent-list .recent-chip:not([disabled])"


def sheet_scenarios(tmp):
    out = {}
    for lang in ("en", "zh"):
        base = _live(tmp, lang, "base")
        for w, h in SHEET_SIZES:
            for which, click in (("share", "#share-btn"), ("switch", "#switch-btn")):
                name = "sheet-{}".format(which) + _tag(w, h, lang)
                sc = _sized(base, name, w, h)
                sc["steps"] = [{"wait": 300}, {"click": click}, {"wait": 400}, {"mark": "open", "sel": SHEET_SEL}]
                sc["scanAt"] = 1500
                out[name] = sc
        for family, src in (("base", base), ("worst", _live(tmp, lang, "worst"))):
            if family == "worst":                  # 当前主播（最长）不能点；排在最前能点的是另一个同样长的
                config = src["messages"][0]["config"]
                config["recent_rooms"] = [{"streamer": s, "url": S.room_url(s), "at": ""} for s in (S.WORST_HANDLE, ARMED_OTHER) + S.RECENT]
            for w, h in ARMED_SIZES:
                name = "sheet-armed-{}".format(family) + _tag(w, h, lang)
                sc = _sized(src, name, w, h)
                sc["steps"] = [{"wait": 300}, {"click": "#switch-btn"}, {"wait": 400}, {"click": PICK_RECENT}, {"wait": 300},
                               {"mark": "open", "sel": SHEET_SEL, "all": ["#switch-confirm > *", "#switch-confirm .handle"]}]
                sc["scanAt"] = 1800
                out[name] = sc
        # 首页的闪购整列面板第三步起没有了（闪购改成模块卡片，见 home_scenarios.py 的 hm-tile-flash）；首页只剩上一场报警那一个整列面板，在 sheet_narrow_scenarios 里
    return out


# ---- 整列面板在窄窗口里不盖状态行（设计第 11 条） -----------------------------------------------
# 窄于 860 时整列面板从状态行下面开始、按内容高：状态行里的红条（精确命中）一直看得见，720×760 时取景框也看得见；
# 面板开着时来了新的红条，状态行长高、面板往下让；.body 滚的时候面板不跟着走。首页的闪购、上一场报警两个整列面板同样，
# 首页先来一条「有新版本」（普通的一条状态行），面板要在它下面
RED_SIZES = ((720, 760), (420, 480))
HOME_COND_SIZES = ((1200, 800), (859, 760), (420, 480))
UPDATE = {"type": "update_available", "version": "9.9.10", "can_auto": True, "url": "https://example.invalid/rel"}
SHEET_ALL = [".alert-line"]


def _fresh_exact():
    """页面连上以后新来的一条精确命中（不是回放）：状态行里立刻出一条红的（app.js addExactLine）。"""
    return _live_alert(99, "exact", "cura")


def sheet_narrow_scenarios(tmp):
    out = {}
    for lang in ("en", "zh"):
        base = _live(tmp, lang, "base")
        for which, click in (("share", "#share-btn"), ("switch", "#switch-btn")):
            for w, h in RED_SIZES:
                # 红条先在，再点开面板；量完让 .body 滚到底再量一次（面板不该跟着滚走）
                name = "sheet-red-{}".format(which) + _tag(w, h, lang)
                sc = _sized(base, name, w, h)
                sc["steps"] = [{"wait": 300}, {"push": [_fresh_exact()]}, {"wait": 300}, {"click": click}, {"wait": 400},
                               {"mark": "open", "sel": SHEET_SEL, "all": SHEET_ALL},
                               {"scroll": "#app-body", "top": "bottom"}, {"wait": 300},
                               {"mark": "scrolled", "sel": SHEET_SEL, "all": SHEET_ALL}]
                sc["scanAt"] = 2200
                out[name] = sc
        # 面板先开着、红条后来：状态行原来是空的（去掉识别降级、时钟间隙这些：实时消息和 hello 里的 health、incidents），
        # 新来一条精确命中，状态行出现，面板往下让
        if lang == "en":
            quiet = copy.deepcopy(base)
            quiet["messages"] = [m for m in quiet["messages"] if m.get("type") not in ("health", "incident")]
            quiet["messages"][0]["config"]["incidents"] = {}
            quiet["messages"][0]["config"].pop("health", None)
            for which, click in (("share", "#share-btn"), ("switch", "#switch-btn")):
                for w, h in RED_SIZES:
                    name = "sheet-late-{}".format(which) + _tag(w, h, lang)
                    sc = _sized(quiet, name, w, h)
                    sc["steps"] = [{"wait": 300}, {"click": click}, {"wait": 400}, {"mark": "before", "sel": SHEET_SEL, "all": SHEET_ALL},
                                   {"push": [_fresh_exact()]}, {"wait": 400},
                                   {"mark": "open", "sel": SHEET_SEL, "all": SHEET_ALL}]
                    sc["scanAt"] = 2000
                    out[name] = sc
        # 首页：闪购整列面板、上一场报警的整列面板（页面上还有没清的报警时才有报警小格），状态行里先有一条「有新版本」
        with S.i18n.use(lang):
            server = S._server(lang, tmp)
            server.config["flash_sale"] = S.flash_state()
            server.config["alerts_enabled"] = True
            S._feed(server, S._alerts(3))
            home = S._scenario("tmp", "desktop", lang, S._desktop_messages(server, lang))
        for which, click in (("alerts", "#alert-btn"),):
            for w, h in HOME_COND_SIZES:
                name = "sheet-home-cond-{}".format(which) + _tag(w, h, lang)
                sc = _sized(home, name, w, h)
                sc["steps"] = [{"wait": 300}, {"push": [UPDATE]}, {"wait": 200}, {"click": click}, {"wait": 400},
                               {"mark": "open", "sel": SHEET_SEL}]
                sc["scanAt"] = 1800
                out[name] = sc
    return out


def sheet_red_names():
    return ["sheet-red-{}".format(k) + _tag(w, h, lang) for lang in ("en", "zh") for k in ("share", "switch") for w, h in RED_SIZES]


def sheet_late_names():
    return ["sheet-late-{}".format(k) + _tag(w, h, "en") for k in ("share", "switch") for w, h in RED_SIZES]


def sheet_home_cond_names():
    return ["sheet-home-cond-{}".format(k) + _tag(w, h, lang) for lang in ("en", "zh") for k in ("alerts",) for w, h in HOME_COND_SIZES]


# ---- 当前字幕顶上的渐隐（设计第 17 条） -------------------------------------------------------------
# #live-bar 顶上 24px 渐隐：短句、两行的句子（大字两行、原文一行）上面本来空着，第一行大字顶边离条子顶边 ≥24px，不被淡掉；
# 超长句（含字号最大）大字在条内往上滚，抬头那一行（时间 · 语言）整个在条子上面，被淡掉的那一截在抬头下面。
# 两行的句子按窗口宽度挑：大字正好折成两行、原文一行
FADE_SIZES = BAR_SIZES
TWO_LINE = {
    1200: ("Hoy les traigo el sérum de vitamina C que tanto me pidieron",
           "Today I brought you the vitamin C serum you kept asking me for, it is here"),
    1000: ("Hoy les traigo el sérum de vitamina C que tanto me pidieron",
           "Today I brought you the vitamin C serum you kept asking me for"),
    720: ("Hoy les traigo el sérum de vitamina C que me pidieron",
          "Today I brought the vitamin C serum you asked for"),
    420: ("Hoy les traigo el sérum de vitamina C",
          "Today I brought the vitamin C serum"),
}
# 多行的句子（大字三行上下 + 原文两行上下，放得下就不滚）：第一行进渐隐带的已知情形（设计查后第 9 条，量过影响极小，接受），只钉下限
MULTI_ES = "Les cuento que esta crema lleva tres meses en el mercado y ya la usan miles de personas todos los días, porque aclara las manchas"
MULTI_EN = "I'll tell you this cream has been on the market for three months and thousands of people already use it every day, because it fades spots"
FADE_SEL = ["#live-bar", "#live-translated", "#live-original", "#live-meta", "#live-frame", ".frame-head", "#history", "#stage"]


def _fade_steps(w):
    cap, upd = S._caption, S._caption_update
    mark = lambda name: {"mark": name, "sel": FADE_SEL, "all": ["#history .cap > *"]}       # noqa: E731
    two_es, two_en = TWO_LINE[w]
    return [
        {"wait": 300},
        {"push": [cap(40, "Ok, gracias", src="en", target="en")]}, {"wait": 300}, mark("short"),
        {"push": [cap(41, two_es), upd(41, two_en)]}, {"wait": 300}, mark("two"),
        {"push": [cap(45, MULTI_ES), upd(45, MULTI_EN)]}, {"wait": 300}, mark("multi"),
        {"push": [cap(42, LONG_ES), upd(42, LONG_EN)]}, {"wait": 300}, mark("long"),
        {"set": "#font-size", "value": 60}, {"wait": 400},
        {"push": [cap(43, "Ok, gracias", src="en", target="en")]}, {"wait": 300}, mark("font-max-short"),
        {"push": [cap(44, LONG_ES), upd(44, LONG_EN)]}, {"wait": 300}, mark("font-max-long"),
    ]


def fade_scenarios(tmp):
    out = {}
    base = _live(tmp, "en", "base")
    for w, h in FADE_SIZES:
        name = "fade" + _tag(w, h, "en")
        sc = _sized(base, name, w, h)
        sc["steps"] = _fade_steps(w)
        sc["scanAt"] = 3500
        out[name] = sc
    return out


def fade_names():
    return ["fade" + _tag(w, h, "en") for w, h in FADE_SIZES]


# ---- 停止点两次、断线两段（丙） ---------------------------------------------------------------

STOP_SIZES = ((1200, 800), (1000, 760), (420, 480))
STOP_SEL = ["#stop-btn", "#stop-btn .lbl", "#stop-armed", "#switch-btn", ".chips", ".strip-actions", "#strip", "#status-text"]


def stop_scenarios(tmp):
    out = {}
    for lang in ("en", "zh"):
        base = _live(tmp, lang, "base")
        for w, h in STOP_SIZES:
            name = "stop" + _tag(w, h, lang)
            sc = _sized(base, name, w, h)
            sc["steps"] = [{"wait": 300}, {"mark": "idle", "sel": STOP_SEL}, {"click": "#stop-btn"}, {"wait": 200},
                           {"mark": "armed", "sel": STOP_SEL}]
            sc["scanAt"] = 1500
            out[name] = sc
    return out


OFFLINE_SEL = ["#stage-handle", "#status-text .elapsed", '#status-text [translate="no"]', "#strip", "#status-text", "#stop-btn", "#switch-btn", "#share-btn", "#flash-start", "#flash-stop", "#start-btn",
               "#font-size", "#target-lang", "#share-toggle",
               "#strip-mark", ".strip-status", ".chips", ".strip-actions", "#alert-btn", "#flash-btn", "#float-btn", "#conditions"]


def offline_scenarios(tmp):
    """真的和本机后台断开：第 1 秒起 body.reconnecting，满 20 秒 body.offline（红的一条、总灯红）；不重连（steps 的 drop）。"""
    out = {}
    for lang in ("en", "zh"):
        base = _live(tmp, lang, "base")
        for w, h in ((1200, 800), (420, 480)):
            name = "offline" + _tag(w, h, lang)
            sc = _sized(base, name, w, h)
            sc["steps"] = [{"wait": 300}, {"mark": "live", "sel": OFFLINE_SEL, "all": [".cond-head"]}, {"drop": True},
                           {"wait": 1500}, {"mark": "early", "sel": OFFLINE_SEL, "all": [".cond-head"]},
                           {"wait": 19500}, {"mark": "late", "sel": OFFLINE_SEL, "all": [".cond-head"]}]
            sc["scanAt"] = 24000
            out[name] = sc
    return out


# ---- 12-16 设计补的几条（闪购那一格的次序和图标、弹幕时间和星、状态行展开时的 ×） ------------------------------------

DESIGN_FLASH_SIZES = ((1000, 760), (1200, 800), (720, 760))
FLASH_SEL = ["#flash-cell", "#flash-panel", "#flash-approve", "#flash-helper-row", "#flash-cutoff", "#flash-ctl", "#flash-stop",
             "#flash-open", "#flash-open-icon", "#flash-toggle", "#flash-products"]
CMT_SEL = ["#comment-list", ".cmt-item:focus-within .cmt-head > .cmt-time", ".guard-mark-btn:focus"]
# 弹幕格「弹幕 / 留意」分段上下的空隙：标题行、分段整行、分段本身（第 10 条：子行没东西时不占位）
SEG_SEL = ["#comment-panel > .panel-head", "#comment-switch", "#comment-switch .seg", ".cmt-subline"]


def design_scenarios(tmp):
    out = {}
    for lang in ("en", "zh"):
        # 闪购：运行中、有商品停了、等批准、有截止时间；那一格展开
        base = _live(tmp, lang, "base")
        flash = base["messages"][0]["config"]["flash_sale"]
        flash["approvals_pending"] = 2
        flash["app_version"] = "0.9.0"                       # 0.8.0 起才有开始 / 停止那一排（样例里是 0.7.2）
        base["messages"][0]["config"]["flash_start_enabled"] = True
        flash["cutoff_ms"] = int(S.time.time() * 1000) + 3 * 3600 * 1000
        base["storage"] = {"flashPanelOpen": "1"}
        for w, h in DESIGN_FLASH_SIZES:
            name = "design-flash" + _tag(w, h, lang)
            sc = _sized(base, name, w, h)
            sc["steps"] = [{"wait": 500}, {"mark": "rest", "sel": FLASH_SEL, "all": [".flash-row"], "reach": ["#flash-open-icon", "#flash-stop"]}]
            sc["scanAt"] = 2000
            out[name] = sc
    many = _many_conditions(tmp, "en")
    for w, h in ((1200, 800), (420, 480)):
        name = "design-cmt" + _tag(w, h, "en")
        sc = _sized(many, name, w, h)
        sc["steps"] = [{"wait": 500},
                       {"mark": "rest", "sel": CMT_SEL + SEG_SEL, "all": [".cmt-item", ".cmt-head > .cmt-time", ".guard-mark-btn"]},
                       {"focus": ".cmt-item .guard-mark-btn"}, {"wait": 200},
                       {"mark": "focus", "sel": CMT_SEL, "all": [".cmt-item"]}]
        sc["scanAt"] = 2500
        out[name] = sc
    return out


def design_flash_names():
    return ["design-flash" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in DESIGN_FLASH_SIZES]


def design_cmt_names():
    return ["design-cmt" + _tag(w, h, "en") for w, h in ((1200, 800), (420, 480))]


# ---- 展开的「最近记录」限高和渐隐 ----------------------------------------------------------------
ALERTS_SIZES = ((1000, 760), (1000, 800), (1200, 800), (1000, 860), (1280, 900), (1440, 1000), (1000, 1100))
ALERTS_KINDS = ("one", "two", "six", "long")
# 一条正好折成两行的记录，只扫矮窗口（直播中那一格最紧的几档）
ALERTS_WRAP_SIZES = ((1000, 760), (1000, 800))
ALERTS_WRAP_TEXT = {"zh": "❌ 示例商品丙：续开失败，弹窗一直没关", "en": "❌ Sample Item C: renewal failed, the dialog stayed open"}
ALERTS_SEL = ["#flash-panel", "#flash-alerts", "#flash-products"]
ALERTS_ALL = [".flash-alert", ".flash-alert-text", ".flash-row"]


def _alert_rows(kind, lang):
    """一条 / 两条 / 六条没看过的问题，一条长到要折好几行的，或者一条正好折两行的（虚构的商品名）。"""
    now = int(S.time.time() * 1000)
    texts = ["❌ Fictional Item {}: retry failed".format(i) for i in range(6)]
    if kind == "long":
        texts = ["❌ Fictional Item With A Very Long Name That Wraps (Fictional): the round could not be renewed after several tries, "
                 "the dialog stayed open and nothing else was changed (3 times in a row)"]
    if kind == "wrap2":
        texts = [ALERTS_WRAP_TEXT[lang]]
    n = {"one": 1, "two": 2, "six": 6, "long": 1, "wrap2": 1}[kind]
    return [{"at_ms": now - (n - i) * 1000, "level": "error", "text": texts[i]} for i in range(n)]


def flash_alerts_scenarios(tmp):
    out = {}
    for lang in ("en", "zh"):
        base = _live(tmp, lang, "base")
        base["storage"] = {"flashPanelOpen": "1"}
        for kind in ALERTS_KINDS + ("wrap2",):
            flash = S.flash_state_many(14)                     # 商品很多
            flash["app_version"] = "0.9.0"
            flash["approvals_pending"] = 2                     # 有待批准、有截止时间：上面几行最多的样子
            flash["cutoff_ms"] = int(S.time.time() * 1000) + 3 * 3600 * 1000
            flash["alerts"] = _alert_rows(kind, lang)
            flash["attention"] = S.flash_sale.attention(flash)
            base["messages"][0]["config"]["flash_sale"] = flash
            base["messages"][0]["config"]["flash_start_enabled"] = True
            for w, h in ALERTS_WRAP_SIZES if kind == "wrap2" else ALERTS_SIZES:
                name = "alerts-" + kind + _tag(w, h, lang)
                sc = _sized(base, name, w, h)
                sc["steps"] = [{"wait": 500}, {"mark": "rest", "sel": ALERTS_SEL, "all": ALERTS_ALL},
                               {"scroll": "#flash-alerts", "top": "bottom"}, {"wait": 200},
                               {"mark": "end", "sel": ALERTS_SEL, "all": ALERTS_ALL}]
                sc["scanAt"] = 2500
                out[name] = sc
    return out


def flash_alerts_names():
    names = ["alerts-" + kind + _tag(w, h, lang) for lang in ("en", "zh") for kind in ALERTS_KINDS for w, h in ALERTS_SIZES]
    return names + ["alerts-wrap2" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in ALERTS_WRAP_SIZES]


# ---- 第二步收尾 15 条（设计 12-17 看终图提的 13 条加负责人挑的 2 条，甲 0）----------------------------------------------
# 几何那一半的钉子（逻辑和样式文字在 tests/step2-tail.test.mjs）。场景名都以 tail- 开头
TAIL_CMT_SIZES = ((1200, 800), (420, 480))
TAIL_CMT_ALL = [".cmt-item", ".cmt-head", ".cmt-head > .cmt-time", ".cmt-head > .guard-pill", ".guard-line", ".guard-line .guard-pill",
                ".guard-line .guard-note", ".guard-line .guard-sep", ".guard-mark-btn"]
TAIL_REVIEW_ALL = [".guard-ev-row", ".gev-top", ".gev-user", ".gev-time", ".gev-line", ".gev-line .guard-pill", ".gev-note"]
TAIL_CMT_SEL = ["#comment-list", "#comment-panel", ".guard-drawer", ".cmt-item:focus-within .cmt-head > .cmt-time",
                ".cmt-item:focus-within .guard-mark-btn"]


def tail_cmt_scenarios(tmp):
    """带标签的弹幕（弹幕页、留意页）两行：名字 + 时间 / 标签 · 说明；说明是次要字色；留意页底边的圆角；键盘焦点落在「重新翻译」上时星出来。"""
    out = {}
    many = _many_conditions(tmp, "en")
    for w, h in TAIL_CMT_SIZES:
        name = "tail-cmt" + _tag(w, h, "en")
        sc = _sized(many, name, w, h)
        sc["messages"][0]["config"]["engine"]["active"] = "claude"      # 弹幕的「重译」按钮可点（引擎是 Claude），键盘才走得到
        sc["steps"] = [{"wait": 500},
                       {"mark": "rest", "sel": TAIL_CMT_SEL, "all": TAIL_CMT_ALL},
                       {"focus": ".cmt-item .cmt-redo:not(:disabled)"}, {"wait": 200},
                       {"mark": "redo-focus", "sel": TAIL_CMT_SEL, "all": [".cmt-item"]},
                       {"click": "#comment-tab-review"}, {"wait": 400},
                       {"mark": "review", "sel": TAIL_CMT_SEL, "all": TAIL_REVIEW_ALL}]
        sc["scanAt"] = 2500
        out[name] = sc
    return out


def tail_cmt_names():
    return ["tail-cmt" + _tag(w, h, "en") for w, h in TAIL_CMT_SIZES]


def tail_dock_scenarios(tmp):
    """三格全开：评论流连着（子行不露）和断开（子行露出来）各一份；弹幕格的最小高度只在子行露出来时多算那 34px；连着时右栏不超出窗口。"""
    out = {}
    for lang in ("en",):
        with S.i18n.use(lang):
            server, live = S._live_server(lang, tmp, "worst")
            S._feed(server, S._comments())
            flash = server.config["flash_sale"]
            flash["approvals_pending"] = 2
            flash["app_version"] = "0.9.0"
            flash["cutoff_ms"] = int(S.time.time() * 1000) + 3 * 3600 * 1000
            server.config["flash_start_enabled"] = True
            msgs = S._desktop_messages(server, lang, live)
        base = S._scenario("tmp", "desktop", lang, msgs, storage={"alertPanelOpen": "1", "flashPanelOpen": "1"})
        # 「断开」这一份带后端给的说明：没有说明的断开只写在标题行，子行不露
        source_msg = {"connected": {"type": "comment_source", "backend": "connected"},
                      "disconnected": {"type": "comment_source", "backend": "error", "detail": "HTTP 400"}}
        for source in ("connected", "disconnected"):
            for w, h in ((1000, 760), (1200, 800), (1000, 600)):
                name = "tail-dock-{}".format(source) + _tag(w, h, lang)
                sc = _sized(base, name, w, h)
                sc["steps"] = [{"wait": 400}, {"push": [source_msg[source]]}, {"wait": 400},
                               {"mark": "top", "sel": DOCK_SEL + [".cmt-subline", "#comment-source"]}]
                sc["scanAt"] = 1800
                out[name] = sc
    return out


def tail_dock_names():
    return ["tail-dock-{}".format(src) + _tag(w, h, "en") for src in ("connected", "disconnected") for w, h in ((1000, 760), (1200, 800), (1000, 600))]


TAIL_FLASH_SIZES = ((1000, 760), (1200, 800))
TAIL_FLASH_SEL = ["#flash-cell", "#flash-panel", "#flash-approve", "#flash-helper-row", "#flash-detail", "#flash-cutoff", "#flash-ctl", "#flash-stop"]


def tail_flash_scenarios(tmp):
    """闪购那一格里要处理的不止一行：有商品停了、专用 Chrome 停在登录页、确认框点了不批准而暂停，外加待批准和截止时间。
    所有要处理的（待批准、闪购助手、其余几行）都排在截止时间前面，停止那一排在最后（设计 12-17 第 2 条）。"""
    out = {}
    for lang in ("en", "zh"):
        base = _live(tmp, lang, "base")
        flash = base["messages"][0]["config"]["flash_sale"]
        flash.update(approvals_pending=2, app_version="0.9.0", attention=["page", "stuck", "paused"], page="login_required",
                     paused_reason="user_interaction", cutoff_ms=int(S.time.time() * 1000) + 3 * 3600 * 1000)
        base["messages"][0]["config"]["flash_start_enabled"] = True
        base["storage"] = {"flashPanelOpen": "1"}
        for w, h in TAIL_FLASH_SIZES:
            name = "tail-flash" + _tag(w, h, lang)
            sc = _sized(base, name, w, h)
            sc["steps"] = [{"wait": 500}, {"mark": "rest", "sel": TAIL_FLASH_SEL + ["#flash-state"], "all": ["#flash-detail > .ln"]}]
            sc["scanAt"] = 2000
            out[name] = sc
    return out


def tail_flash_names():
    return ["tail-flash" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in TAIL_FLASH_SIZES]


def tail_wrap_scenarios(tmp):
    """420 宽、精确命中的那句话从短到长排了一串：总有一两条正好让「标为已读」整个折到第二行去（第 7 条），它要和上一行左边对齐。"""
    out = {}
    pad = {"en": ("esta crema cura las manchas ", 18, 44), "zh": ("这款霜能治好斑点保湿也不油腻只到今晚所以赶紧抢一份", 6, 24)}
    for lang in ("en", "zh"):
        base = _live(tmp, lang, "base")
        name = "tail-wrap" + _tag(420, 480, lang)
        sc = _sized(base, name, 420, 480)
        text, lo, hi = pad[lang]
        text = (text * 3)
        alerts = [dict(_live_alert(200 + n, "exact", "cura{}".format(n)), context=text[:n]) for n in range(lo, hi, 2)]
        sc["steps"] = [{"wait": 300}, {"push": alerts}, {"wait": 400}, {"click": "#cond-toggle"}, {"wait": 300},
                       {"mark": "rest", "sel": ["#conditions"], "all": [".alert-line", ".alert-line .cond-act"]}]
        sc["scanAt"] = 1500
        out[name] = sc
    return out


def tail_wrap_names():
    return ["tail-wrap" + _tag(420, 480, lang) for lang in ("en", "zh")]


def tail_seen_scenarios(tmp):
    """弹幕留意那一条（状态行里，直播中有新事件时弹出）右边的「全部已读」：画成下划线文字（第 9 条）。同 live-guard，不点开留意页。"""
    out = {}
    for lang in ("en", "zh"):
        sc = S._guard_scenario(tmp, lang, "live-guard", live=True)
        name = "tail-seen" + _tag(1000, 600, lang)
        sc["name"], sc["size"] = name, [1000, 600]
        sc["measure"] = list(sc["measure"]) + ["#guard-bar", "#guard-bar-seen", "#guard-bar-main"]
        out[name] = sc
    return out


def tail_seen_names():
    return ["tail-seen" + _tag(1000, 600, lang) for lang in ("en", "zh")]


def tail_chip_scenarios(tmp):
    """历史里的状态标签（「Translation skipped」）照原文大小写，语言码照旧大写。直播画面的字幕里有一条被积压跳过的。"""
    out = {}
    base = _live(tmp, "en", "base")
    name = "tail-chip@1200x800"
    sc = _sized(base, name, 1200, 800)
    sc["steps"] = [{"wait": 500}, {"mark": "rest", "sel": ["#history"], "all": [".cap .lang-chip", ".cap .state-chip", ".cap .fail-chip"]}]
    sc["scanAt"] = 1500
    out[name] = sc
    return out


# 状态行里精确命中那一条的右边「标为已读」、弹幕留意那一条的「全部已读」：cond-many 里都有（420 宽「标为已读」会折到第二行）。
# 状态行展开超过窗口四成时底部的渐隐也在 cond-many 的 open / open-bottom 里量（COND_SEL 带 #cond-list）


# 状态条：品牌右边、时长和主播名的间距（第 13、14 条）。最坏数据 1200 宽、平常数据，中英；连接中没有时长
TAIL_STRIP_SIZES = ((1200, 800), (1000, 760), (1199, 760), (860, 760), (859, 760), (420, 480))
TAIL_STRIP_SEL = ["#strip", ".strip-status", ".chips", "#status-text", '#status-text [translate="no"]', "#status-text .elapsed",
                  "#active-brand-tag", ".status-pill", "#alert-btn", "#stage-handle"]


def tail_connecting_scenarios(tmp):
    """连接中（没有已播时长）：状态词和主播名之间只有空隙，没有「·」。播到一半重连、第一次连接中各一份。"""
    out = {}
    for lang in ("en", "zh"):
        base = _live(tmp, lang, "base")
        for kind in ("first", "re"):
            for w, h in ((1200, 800), (420, 480)):
                name = "tail-connecting-{}".format(kind) + _tag(w, h, lang)
                sc = _sized(base, name, w, h)
                steps = [{"wait": 400}]
                if kind == "first":      # 这一场没播上过：hello 里就是连接中，没有开播时间
                    config = sc["messages"][0]["config"]
                    config["status"] = {"state": "connecting", "detail": ""}
                    config.pop("session_started_at", None)
                else:                    # 播到一半重连
                    steps += [{"push": [{"type": "status", "state": "connecting", "detail": ""}]}, {"wait": 300}]
                steps += [{"mark": "rest", "sel": TAIL_STRIP_SEL}]
                sc["steps"] = steps
                sc["scanAt"] = 1500
                out[name] = sc
    return out


def tail_connecting_names():
    return ["tail-connecting-{}".format(k) + _tag(w, h, lang) for lang in ("en", "zh") for k in ("first", "re") for w, h in ((1200, 800), (420, 480))]


# 场景名单（测试用；和上面各 *_scenarios 造出来的名字一一对应，tests/test_i18n_dom.py 有一条核对）
def bar_names():
    return ["bar" + _tag(w, h, "en") for w, h in BAR_SIZES] + ["bar" + _tag(w, h, "zh") for w, h in ((1000, 760), (420, 480))]


def scroll_names():
    return ["scroll" + _tag(w, h, "en") for w, h in ((1200, 800), (1000, 760), (420, 480))]


def cond_names():
    return (["cond-many" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in ((1200, 800), (420, 480))]
            + ["cond-one" + _tag(w, h, "en") for w, h in ((1200, 800), (420, 480))])


def dock_names():
    return ["dock" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in DOCK_SIZES]


def stop_names():
    return ["stop" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in STOP_SIZES]


def offline_names():
    return ["offline" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in ((1200, 800), (420, 480))]


def sheet_names():
    return ["sheet-{}".format(k) + _tag(w, h, lang) for lang in ("en", "zh") for k in ("share", "switch") for w, h in SHEET_SIZES]


def armed_names():
    return ["sheet-armed-{}".format(f) + _tag(w, h, lang) for lang in ("en", "zh") for f in ("base", "worst") for w, h in ARMED_SIZES]


def english_names():
    """版面场景里英文页的名字（进「英文页不剩中文」「首帧不闪」的扫描）。"""
    names = ["{}{}".format(f, _tag(w, h, "en")) for f in FAMILIES for w, h in SIZES + EXTRA_SIZES]
    for fn in (bar_names, scroll_names, cond_names, dock_names, dockfull_names, sheet_names, armed_names, stop_names, offline_names, design_cmt_names,
               sheet_red_names, sheet_late_names, sheet_home_cond_names, fade_names, strip_fail_names, sheet_share_bad_names):
        names += [n for n in fn() if not n.endswith("-zh")]
    names += [n for n in design_flash_names() if not n.endswith("-zh")]
    names += [n for n in flash_alerts_names() if not n.endswith("-zh")]
    for fn in (tail_cmt_names, tail_dock_names, tail_connecting_names, tail_flash_names, tail_seen_names, tail_wrap_names):
        names += [n for n in fn() if not n.endswith("-zh")]
    names += ["tail-chip@1200x800"]
    names += ["{}@{}x{}".format(b, w, h) for b in ("home-idle", "home-flash") for w, h in SIZES]
    return tuple(names)


def build(tmp):
    out = {}
    for fn in (strip_scenarios, share_bad_scenarios, bar_scenarios, scroll_scenarios, cond_scenarios, dock_scenarios, dockfull_scenarios, sheet_scenarios, stop_scenarios, offline_scenarios,
               design_scenarios, sheet_narrow_scenarios, fade_scenarios, tail_wrap_scenarios, tail_seen_scenarios, tail_flash_scenarios, tail_cmt_scenarios, tail_dock_scenarios, tail_chip_scenarios,
               tail_connecting_scenarios, flash_alerts_scenarios):
        out.update(fn(tmp))
    return out
