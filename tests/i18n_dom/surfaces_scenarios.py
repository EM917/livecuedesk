"""页面扫描的新场景：手机同看页（web/viewer.html）和浮窗（web/float.html）。名字是编的（demo 那一套），不含真实的人名、店名、账号。

放在新文件里，不动 scenarios.py / layout_scenarios.py：第三步也在往那两份里加场景，以后好合。这里只借它们的数据和造消息的函数。
断言在 tests/test_i18n_dom_surfaces.py。场景比公共的多几个键：
  kind          场景是哪一种（断言按它查该出现什么）
  scheme        浮窗、手机页量的时候让系统是浅色还是深色（DevTools 的 prefers-color-scheme）
  no_key        手机页开页时地址里不带 #k=（没有钥匙）
  pre_js        开页前先跑的脚本，接在 scenario.js 后面（断不开的连接、拨快时钟、浮窗字幕的时间、JS 桥）
  measure / measureAll / colors / vars / cutExempt   交给 scan.js 和 surf_probe.js 量什么
时间：浏览器里是真时间（手机页、浮窗都经 DevTools 开页，不用 --virtual-time-budget）。「重连超过 60 秒」靠 pre_js 把 Date.now 拨快 70 秒，
浮窗字幕的「约 N 秒前」靠消息里的 ts_rel（相对「开页那一刻」的秒数，pre_js 换成真的 ts）。
"""
import copy

from app import i18n
from app.float_window import DEFAULT_SIZE, MIN_SIZE
from app.server import CaptionServer
from tests.i18n_dom import layout_scenarios as L
from tests.i18n_dom import scenarios as S

# ---- 手机页 -------------------------------------------------------------------------------
PHONE_SIZES = ((320, 640), (390, 844), (480, 900))
SCHEMES = ("light", "dark")
LANGS = ("en", "zh")
# 平常和最坏之外的几种：每种断开的样子、直播已结束
PHONE_DATA_KINDS = ("live", "worst")
PHONE_STATE_KINDS = ("connecting", "reconnecting", "reconnecting-long", "denied", "nokey", "full", "off", "ended")
PHONE_KINDS = PHONE_DATA_KINDS + PHONE_STATE_KINDS
# 字幕多到超出一屏的直播中（平常数据）：整页不竖着滚，字幕区自己滚、贴在底，往上翻以后再来一句不被拽回
MANY_KIND = "many"
# 取景框只在这几种：顶上那个（连接中、被拒三种、满员）和字幕末尾那个（直播已结束）
STATE_FRAME_KINDS = ("connecting", "denied", "nokey", "full", "off")
END_FRAME_KINDS = ("ended",)
# 报警小格的几种颜色（390 宽，各一份）：有精确 → 红；没精确有变体 → 黄；只有相似 → 中性；精确的在本机取消了、剩变体 → 黄
TONE_KINDS = ("tone-variant", "tone-fuzzy", "tone-dismissed")
TONE_EXPECT = {"live": "fail", "worst": "fail", "tone-variant": "warn", "tone-fuzzy": "", "tone-dismissed": "warn"}
# 横屏（补改）：844×390，视口比一屏内容还矮，整页会竖着滚，字幕区、弹幕行、底栏不许被顶出视口（手机页跟随验收 二）
LANDSCAPE_KIND = "landscape"
LANDSCAPE_SIZE = (844, 390)
# 手机收到了不该收到的东西（带着主窗口才有的字段）：页面也不许画出来
RAW_KIND = "raw"

PHONE_BUTTONS = ["#comment-toggle", "#ring-toggle", "#lang-toggle", ".cap-retranslate", ".alert-dismiss", "#alert-clear-seen", "#jump-latest"]
PHONE_MEASURE = (
    "#top-bar", ".id-row", ".wordmark", "#page-mark", "#alert-badge", "#alert-badge .chip-name", "#alert-count", ".status-pill", "#conn-dot",
    "#conn-text", "#stream-text", "#stale-line", "#health-line", "#alert-mode-line", "#demo-banner", "#alert-section", "#alert-list",
    "#state-frame", "#state-title", "#state-next", ".retranslate-hint", "#caption-section", "#end-frame", "#end-title",
    "#comment-section", "#comment-toggle", "#comment-lamp", "#comment-state", "#bottom-bar", ".bar-row", ".ro-note",
    "#lang-toggle", "#ring-toggle", ".ring-note")
PHONE_ALL = [".cap-item", ".cap-meta", ".cap-retranslate", ".alert-item", ".alert-kind", ".alert-dismiss", ".incident"]
PHONE_COLORS = [
    {"key": "badge-border", "sel": "#alert-badge", "prop": "borderTopColor"},
    {"key": "badge-lamp", "sel": "#alert-badge .lamp", "prop": "backgroundColor"},
    {"key": "badge-lamp-ring", "sel": "#alert-badge .lamp", "prop": "boxShadow"},
    {"key": "badge-count", "sel": "#alert-count", "prop": "color"},
    {"key": "mark-lamp-fill", "sel": "#page-mark .mark-lamp", "prop": "fill"},
    {"key": "conn-dot", "sel": "#conn-dot", "prop": "backgroundColor"},
    {"key": "conn-text", "sel": "#conn-text", "prop": "color"},
    {"key": "kind-exact", "sel": ".alert-item.tier-exact .alert-kind", "prop": "borderTopColor"},
    {"key": "kind-variant", "sel": ".alert-item.tier-variant .alert-kind", "prop": "borderTopColor"},
    {"key": "kind-fuzzy", "sel": ".alert-item.tier-fuzzy .alert-kind", "prop": "borderTopColor"},
]
PHONE_VARS = ["--critical", "--attention", "--on", "--line-control", "--text", "--text-2", "--bg", "--surface"]

# 手机页上断开的每种状态该写什么（英文页 / 中文页）：conn = 顶栏第二行 #conn-text，frame = 取景框标题，next = 第二行
PHONE_TEXT = {
    "connecting": {"en": {"conn": "Connecting…", "frame": "Connecting…", "next": None}, "zh": {"conn": "连接中…", "frame": "连接中…", "next": None}},
    "reconnecting": {"en": {"conn": "Reconnecting in", "frame": None, "next": None}, "zh": {"conn": "已断开，", "frame": None, "next": None}},
    "reconnecting-long": {"en": {"conn": "Not connected for", "frame": None, "next": None, "line": "Ask the operator whether sharing is still on"},
                          "zh": {"conn": "未连接", "frame": None, "next": None, "line": "请找中控确认同看是否还开着"}},
    "denied": {"en": {"conn": "Link expired", "frame": "Link expired", "next": "Ask the operator for a new QR code"},
               "zh": {"conn": "链接已失效", "frame": "链接已失效", "next": "请向中控要新的二维码"}},
    "nokey": {"en": {"conn": "No access key", "frame": "No access key", "next": "Scan the QR code again"},
              "zh": {"conn": "手机上没有同看钥匙", "frame": "手机上没有同看钥匙", "next": "请重新扫码"}},
    "full": {"en": {"conn": "Full (12 max)", "frame": "Full (12 max)", "next": "Try again later"},
             "zh": {"conn": "同看人数已满（12 人）", "frame": "同看人数已满（12 人）", "next": "稍后再试"}},
    "off": {"en": {"conn": "Operator stopped sharing", "frame": "Operator stopped sharing", "next": None},
            "zh": {"conn": "中控已关闭手机同看", "frame": "中控已关闭手机同看", "next": None}},
    "ended": {"en": {"conn": "Connected", "frame": None, "next": None, "end": "Stream ended"},
              "zh": {"conn": "已连接", "frame": None, "next": None, "end": "直播已结束"}},
}
# 连接灯 #conn-dot 的类：被拒、满员、关了同看红，重连黄，连上绿
PHONE_DOT = {"connecting": "connecting", "reconnecting": "reconnecting", "reconnecting-long": "reconnecting", "denied": "denied",
             "nokey": "nokey", "full": "full", "off": "off", "ended": "connected"}

WORST_USER = "demo_cliente_lumaflor_01"          # 24 字符的观众账号（虚构）；弹幕里照实显示，主播的房间账号（S.WORST_HANDLE）不给手机
# 主窗口才有的东西：手机页的 DOM 里一个都不许有（数据里的字串，场景里特地放了）
FORBIDDEN_TEXT = (S.STREAMER, S.WORST_HANDLE, "rival_demo", "7234567890123456789", "Calm Gel Mask", "Fictional Extra",
                  "Possible redirect", "Describes the viewer", "192.168.1.23", S.FAKE_TOKEN)
FORBIDDEN_CLASS = ("guard-", "f-cmt", "flash-", "cmt-guard")

# ---- 浮窗 ---------------------------------------------------------------------------------
FLOAT_SIZES = (tuple(DEFAULT_SIZE), tuple(MIN_SIZE))
FLOAT_KINDS = ("live", "live-worst", "waiting", "connecting", "lag", "reconnecting", "ended", "error")
# 取景框的角绿：有当前字幕、不在连接中、没有「约 N 秒前」
FLOAT_HEALTHY = {"live": True, "live-worst": True, "waiting": False, "connecting": False, "lag": False, "reconnecting": False,
                 "ended": False, "error": False}
FLOAT_TEXT = {
    "en": {"conn": "Connecting…", "lag": "About", "empty": "Waiting for the first caption…", "ended": "Stream ended",
           "error": "Monitoring stopped", "back": "Show Main Window"},
    "zh": {"conn": "连接中…", "lag": "约", "empty": "等待第一句字幕…", "ended": "直播已结束", "error": "监听已停止", "back": "回到主窗口"},
}
FLOAT_MEASURE = (".f-root", "#f-frame", "#f-time", "#f-empty", "#f-caption", "#f-meta", "#f-conn", "#f-chip", "#f-lag", "#f-big", "#f-small",
                 "#f-comments", "#f-end", "#f-end-title", "#f-end-note", "#f-end-back")
FLOAT_ALL = [".f-cmt", ".f-tick"]
FLOAT_COLORS = [
    {"key": "tick-tl", "sel": ".f-tick.tl", "prop": "borderTopColor"},
    {"key": "tick-bl", "sel": ".f-tick.bl", "prop": "borderBottomColor"},
    {"key": "tick-br", "sel": ".f-tick.br", "prop": "borderBottomColor"},
    {"key": "conn", "sel": "#f-conn", "prop": "color"},
]
FLOAT_VARS = ["--f-on", "--f-dim", "--f-amber-ink", "--f-fg"]
# 字幕块（#f-caption）本来就从下面裁（先裁原文，再裁译文的结尾），弹幕列表放不下时最旧的从上面滑出去：这两块「被裁」是设计，不算字被截断
FLOAT_EXEMPT = ["#f-caption", "#f-comments"]

# ---- 小工具 -------------------------------------------------------------------------------

_BRIDGE_JS = "window.pywebview = { api: { focus_main: function () { return Promise.resolve(null); } } };"
_SKEW_JS = ("(function () { var real = Date.now.bind(Date), skew = 0; Date.now = function () { return real() + skew; };"
            " setTimeout(function () { skew = 70000; }, 900); })();")
# 连接一直停在「连接中」：fake_ws.js 随后给 window.WebSocket 赋值时被这个 setter 吞掉
_NEVER_OPEN_JS = ("(function () { function Never() { this.readyState = 0; } Never.prototype.send = function () {};"
                  " Never.prototype.close = function () {}; Never.CONNECTING = 0; Never.OPEN = 1; Never.CLOSING = 2; Never.CLOSED = 3;"
                  " Object.defineProperty(window, 'WebSocket', { configurable: true, get: function () { return Never; }, set: function () {} }); })();")
_REL_TS_JS = ("(function () { var S = window.__SCENARIO || {}, now = Date.now() / 1000;"
              " (S.messages || []).forEach(function (m) { if (typeof m.ts_rel === 'number') { m.ts = now + m.ts_rel; delete m.ts_rel; } }); })();")


def _scenario(name, page, kind, lang, size, messages, **extra):
    sc = S._scenario(name, page, lang, messages, page_lang=extra.pop("page_lang", None), close=extra.pop("close", None),
                     clicks=extra.pop("clicks", ()), storage=extra.pop("storage", None))
    sc["size"] = list(size)
    sc["kind"] = kind
    sc.update(extra)
    return sc


def _size_tag(w, h=None):
    return "@{}".format(w) if h is None else "@{}x{}".format(w, h)


# ---- 手机页的消息 ---------------------------------------------------------------------------

def _alert(aid, tier, term, context):
    return {"type": "alert", "alert_id": aid, "term": term, "tier": tier, "matched": term, "ts": S.NOW - 90 + aid * 10,
            "context": context, "streamer": S.STREAMER, "session": "s1", "ui_clients": 1, "session_total": aid}


def _comment(cid, user, text, translated=None, **extra):
    return dict({"type": "comment", "id": cid, "user": user, "text": text, "ts": S.FUTURE, "translated": translated,
                 "state": "ok" if translated else "pending"}, **extra)


def _phone_data(tmp, variant):
    """手机页收到的消息（照 ViewerHub 的入册：replay_snapshot，再接逐条 filter_payload）。variant：
    base = 平常（三档报警各一条、几条字幕和弹幕；没有持续提示和识别落后）；
    worst = 最坏（11 条报警含一条译文失败的长词、长句、一个连着写的长词、演示数据、报警关着、持续提示两条、识别落后、
    24 字符的账号发的弹幕 12 条在收起期间到的，所以「新 12 条」是两位数）。"""
    with i18n.use("en"):
        server, live = S._live_server("en", tmp / ("phone-" + variant), variant if variant == "worst" else None)
        extra = []
        if variant == "worst":
            extra = [
                S._caption(60, L.LONG_ES, ts=S.NOW - 20), S._caption_update(60, L.LONG_EN),
                S._caption(61, "Palabra_larguisima_sin_espacios_" * 4, ts=S.NOW - 15),
                S._caption_update(61, "Very_long_word_without_any_spaces_" * 4),
                dict(S._caption(62, "Demo: bienvenidas al live", ts=S.NOW - 10), demo=True),
                S._caption_update(62, "Demo: welcome to the live"),
                _alert(98, "exact", "garantizado_cura_definitiva_sin_efectos_secundarios", "esta crema es garantizado cura definitiva " * 3),
                {"type": "alert_update", "alert_id": 98, "context_zh": None, "failed": True, "why": "Translation failed"},
                {"type": "incident", "id": "disk", "level": "warn", "text": "Disk space is low: 3 GB left. Recording may stop soon.", "ts": S.NOW},
                {"type": "incident", "id": "login", "level": "error", "text": "Could not read the TikTok login on this computer.", "ts": S.NOW},
                {"type": "health", "level": "lagging"},
                {"type": "alert_mode", "on": False},
            ]
            extra += [_comment("w{}".format(i), WORST_USER, "Comentario número {} con un texto bastante largo para ver cómo se parte".format(i),
                               "Comment number {} with a fairly long text to see how it wraps".format(i)) for i in range(12)]
        messages = S._phone_messages(server, live + extra)
        if variant == "base":
            messages = [m for m in messages if m.get("type") not in ("health", "incident")]
        return messages


def _phone_raw(tmp):
    """同一场直播，但把不给手机的东西也原样塞给页面（主播名、弹幕留意的字段、闪购、同看地址）：页面只认白名单里的字段和类型，
    什么都不许画出来。（真连接里这些早在 app/viewer.py 的 ALLOW / DENY 被拦下，这里量的是页面自己不去读它们。）"""
    with i18n.use("en"):
        server, live = S._live_server("en", tmp / "phone-raw", "worst")
        messages = S._phone_messages(server, live)
        leaks = [
            i18n.render({"type": "hello", "config": dict(server.config, flash_sale=S.flash_state())}, "en"),
            {"type": "flash_sale", "state": S.flash_state()},
            {"type": "viewer", "url": "http://192.168.1.23:8766/#k=" + S.FAKE_TOKEN, "n": 2},
            {"type": "guard_event", "ev": {"id": "x", "sample": {"user": "rival_demo", "text": "Possible redirect (link)"}}},
            {"type": "guard_mark", "key": S.GUARD_UID, "entry": {"nick": "rival_demo", "handle": "rival_demo"}},
        ]
        # 弹幕的作者名手机照实显示（ALLOW 里有 user），所以换成和 handle 不同的名字，handle 和 uid 才算「不给手机的字」
        guard = [dict(m, replay=True, user="viewer_" + str(m["id"])) for m in S._guard_comments() if m["type"] == "comment"]
        alerts = [dict(m, streamer=S.STREAMER) for m in messages if m.get("type") == "alert"]
        return messages[:1] + leaks + guard + alerts + messages[1:]


def _only_tiers(messages, tiers):
    """手机页消息里只留这几档的报警（和它们的 alert_update）。"""
    keep = {m["alert_id"] for m in messages if m.get("type") == "alert" and m.get("tier") in tiers}
    return [m for m in messages if m.get("type") not in ("alert", "alert_update") or m.get("alert_id") in keep]


def _tail_steps(drop=False):
    """量几次：先等页面稳住（需要的话先断开），再记一次顶上的样子、整页滚到底记一次。
    全在 scan.js 的 2500ms 之前做完（断开在 ~0.45s，拨快时钟在 0.9s，记录从 1.4s 起）。"""
    sel = ["html"] + list(PHONE_MEASURE)      # html：整页滚没滚（scrollHeight / clientHeight / scrollWidth）
    steps = [{"wait": 300}]
    if drop:
        steps += [{"drop": True}]
    # 断开的那几种多等一会儿：断开太久那一句（提示行）出现会让字幕区矮一截，viewer.js 的 2 秒补滚（setInterval 2000）
    # 之后字幕区才重新贴底；量之前要等它走过一次，所以这几种的收尾（scanAt / probeAt）也往后挪
    steps += [{"wait": 2300 if drop else 1000}, {"mark": "top", "sel": sel, "all": PHONE_ALL},
              {"scroll": "html", "top": "bottom"}, {"wait": 150}, {"mark": "bottom", "sel": sel, "all": PHONE_ALL}]
    return steps


def _many_captions(first=100, n=40):
    out = []
    for i in range(n):
        out += [S._caption(first + i, "Esta es la frase número {} del directo de hoy, bastante larga para que ocupe dos líneas".format(i),
                           ts=S.NOW - 600 + i * 10),
                S._caption_update(first + i, "This is sentence number {} of today's live, long enough to take two lines".format(i))]
    return out


def _many_steps():
    sel = ["html"] + list(PHONE_MEASURE)
    fresh = [S._caption(900, "Una frase nueva que llega mientras miran arriba", ts=S.FUTURE),
             S._caption_update(900, "A new sentence arriving while they look at the older ones")]
    return [{"wait": 600}, {"mark": "top", "sel": sel, "all": [".cap-item"]},
            {"scroll": "#caption-section", "top": 0, "pushAfter": fresh}, {"wait": 400},
            {"mark": "afterpush", "sel": sel, "all": [".cap-item"]}, {"mark": "bottom", "sel": sel, "all": PHONE_ALL}]


def phone_scenarios(tmp):
    base = _phone_data(tmp, "base")
    worst = _phone_data(tmp, "worst")
    ended = {"type": "status", "state": "ended", "detail": S.LIVE_ENDED_NOTE}
    denied = [{"type": "viewer_denied", "reason": "token"}]
    full = [{"type": "viewer_denied", "reason": "full"}]
    off = [{"type": "viewer_denied", "reason": "off"}]
    out = {}

    def add(kind, w, h, lang, scheme, messages, **extra):
        name = "ph-{}{}-{}-{}".format(kind, _size_tag(w), lang, scheme)
        extra.setdefault("measure", list(PHONE_MEASURE))
        sc = _scenario(name, "phone", kind, lang, (w, h), messages, scheme=scheme, measureAll=PHONE_ALL, colors=PHONE_COLORS,
                       vars=PHONE_VARS, cutExempt=[], reach=PHONE_BUTTONS, **extra)
        if kind.startswith("reconnecting"):
            sc["scanAt"], sc["probeAt"] = 3600, 3300
        out[name] = sc

    for (w, h) in PHONE_SIZES:
        for lang in LANGS:
            for scheme in SCHEMES:
                add("live", w, h, lang, scheme, base, steps=_tail_steps())
                add("worst", w, h, lang, scheme, worst, steps=_tail_steps())
                add("connecting", w, h, lang, scheme, [], pre_js=_NEVER_OPEN_JS, steps=_tail_steps())
                add("reconnecting", w, h, lang, scheme, base, steps=_tail_steps(drop=True))
                add("reconnecting-long", w, h, lang, scheme, base, pre_js=_SKEW_JS, steps=_tail_steps(drop=True))
                add("denied", w, h, lang, scheme, denied, close={"code": 4401}, steps=_tail_steps())
                add("nokey", w, h, lang, scheme, [], no_key=True, steps=_tail_steps())
                add("full", w, h, lang, scheme, full, close={"code": 4429}, steps=_tail_steps())
                add("off", w, h, lang, scheme, off, close={"code": 4403}, steps=_tail_steps())
                add("ended", w, h, lang, scheme, base + [ended], steps=_tail_steps())
    # 横屏 844×390 × 中英 × 浅深：平常数据；整页滚、字幕区至少 160px、底栏贴底、整页滚到底后弹幕行在底栏上面
    for lang in LANGS:
        for scheme in SCHEMES:
            add(LANDSCAPE_KIND, LANDSCAPE_SIZE[0], LANDSCAPE_SIZE[1], lang, scheme, base, steps=_tail_steps())
    # 字幕多到超出一屏：320/390/480 × 中英（浅色）
    for (w, h) in PHONE_SIZES:
        for lang in LANGS:
            # 报警不放：报警多了整页往下长本来就是设计（320×640 的小屏上三条报警 + 提示行就超过一屏），这条规矩只管字幕多的时候
            add(MANY_KIND, w, h, lang, "light", _only_tiers(base, ()) + _many_captions(), steps=_many_steps())
    # 报警小格的颜色（只在 390 宽量，中英各一份，浅色深色各一份）
    w, h = PHONE_SIZES[1]
    for lang, scheme in (("en", "light"), ("zh", "dark")):
        add("tone-variant", w, h, lang, scheme, _only_tiers(base, ("variant", "fuzzy")), steps=_tail_steps())
        add("tone-fuzzy", w, h, lang, scheme, _only_tiers(base, ("fuzzy",)), steps=_tail_steps())
        # 精确的那条在本机点掉（「取消这条报警」）：小格按剩下的算，只剩变体 → 黄
        add("tone-dismissed", w, h, lang, scheme, _only_tiers(base, ("exact", "variant")),
            clicks=[".alert-item.tier-exact .alert-dismiss"], steps=_tail_steps())
        add(RAW_KIND, w, h, lang, scheme, _phone_raw(tmp), steps=_tail_steps())
    return out


# ---- 浮窗的消息 ----------------------------------------------------------------------------

def _float_messages(lang, kind, tmp):
    """/ws?role=float 真的会收到的东西：hello（只带浮窗用得上的键）、回放、再接几条实时的。字幕的时间用 ts_rel（开页那一刻起的秒数）。"""
    with i18n.use(lang):
        server = CaptionServer(port=8765)
        server.config.update(caption_size=40, target_lang="en", guard_state=dict(S.GUARD_STATE))
        S._feed(server, [{"type": "status", "state": "live", "detail": ""}])
        if kind == "live":
            comments = [_comment("n{}".format(i), user, text, tr) for i, (user, text, tr) in enumerate((
                ("maria_g", "¿Cuánto cuesta la crema?", "How much is the cream?"),
                ("lupita88", "Ya compré dos", "I already bought two"),
                ("ana.rz", "¿Envían a Monterrey?", "Do you ship to Monterrey?")))]
            for c in comments:
                c["ts"] = S.NOW - 100
            S._feed(server, comments)
        else:
            S._feed(server, S._captions() + S._guard_marked() + S._guard_comments())
        hello = [{"type": "hello", "config": server._float_config(server.config)}] + server.replay_messages("float")
        if kind == "waiting":
            hello = [m for m in hello if m.get("type") not in ("caption", "caption_update", "session_break")]
        live = []
        if kind == "live":
            live = [dict(S._caption(70, "Hola chicas, bienvenidas al live de hoy"), ts_rel=0.0),
                    S._caption_update(70, "Hi girls, welcome to today's live")]
        elif kind != "waiting":
            rel = {"live-worst": 0.0, "connecting": -3.0, "lag": -45.0, "reconnecting": -45.0, "ended": 0.0, "error": 0.0}[kind]
            # 长原文 + 没译成（角标「没译成」红灯）；弹幕里再来一条 24 字符账号的
            live = [{"type": "comment", "id": "gw", "user": WORST_USER, "text": "Comentario muy largo " * 6, "ts": S.NOW - 5,
                     "translated": "A very long comment " * 6, "state": "ok"},
                    dict(S._caption(71, L.LONG_ES), ts_rel=rel), S._caption_update(71, None, state="failed", refused=True)]
        status = {"connecting": "connecting", "reconnecting": "connecting", "ended": "ended", "error": "error"}.get(kind)
        if status:
            live.append({"type": "status", "state": status, "detail": ""})
        return [i18n.render(m, lang) for m in hello + live]


def float_scenarios(tmp):
    out = {}

    def add(kind, size, lang, scheme, name=None):
        w, h = size
        messages = _float_messages(lang, kind, tmp)
        name = name or "fl-{}{}-{}".format(kind, _size_tag(w, h), lang)
        pre = _REL_TS_JS + (_BRIDGE_JS if kind in ("ended", "error") else "")
        out[name] = _scenario(name, "float", kind, lang, size, messages, scheme=scheme, pre_js=pre, measure=list(FLOAT_MEASURE),
                              measureAll=FLOAT_ALL, colors=FLOAT_COLORS, vars=FLOAT_VARS, cutExempt=FLOAT_EXEMPT, reach=["#f-end-back"])

    # 浮窗固定深色：系统是浅色时照样深底（量的时候让系统是浅色，最不利的一边）
    for size in FLOAT_SIZES:
        for lang in LANGS:
            for kind in FLOAT_KINDS:
                add(kind, size, lang, "light")
    # 系统是深色的对照：看起来必须和浅色那份一样
    add("live", FLOAT_SIZES[0], "en", "dark", name="fl-live@{}x{}-en-dark".format(*FLOAT_SIZES[0]))
    add("live-worst", FLOAT_SIZES[1], "zh", "dark", name="fl-live-worst@{}x{}-zh-dark".format(*FLOAT_SIZES[1]))
    return out


def build(tmp):
    """全部场景：{名字: 场景}。tmp 是一个空的临时目录。"""
    from pathlib import Path
    tmp = Path(tmp)
    out = phone_scenarios(tmp)
    out.update(float_scenarios(tmp))
    return out


def english_names(scenarios):
    return [n for n, sc in scenarios.items() if sc["lang"] == "en"]


def with_pre_js(scenario, js):
    """测试用：给场景换一段开页前的脚本（故意改坏时用）。"""
    out = copy.deepcopy(scenario)
    out["pre_js"] = js
    return out
