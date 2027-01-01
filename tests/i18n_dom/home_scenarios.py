"""新首页（第三步：取景框、五张模块卡片和展开区、记录与系统、播完的小结卡片、页脚）的版面场景。名字是编的（demo / Lumaflor 一类），
不含真实的人名、店名、账号。写法同 layout_scenarios.py：场景里的 steps（见 fake_ws.js）在页面里依次推消息、点、滚、量，
断言在 tests/test_i18n_dom_home.py。窗口大小经 DevTools 定死。

场景名都以 hm 开头（home-new）：
  hm-{base|worst}@WxH[-zh]                  首页平常数据 / 最坏数据（24 字符账号、两位数、最长品牌、长引擎名、自检失败 + 提醒），十档宽度
  hm-tile-<卡片>-{base|worst}@WxH[-zh]      每张卡片点开（五张）；hm-tile4-… 是没有闪购时的四张
  hm-row-<行>-{base|worst}@WxH[-zh]         「记录与系统」每一行点开
  hm-sum-{wait|full|part}-{base|worst}@…    播完的小结卡片三种样子：等、齐、缺
  hm-error@WxH[-zh]                          4003110 那句出错长说明，展开「详情」
  hm-details@WxH[-zh]                        详情全部点开：自检新旧两种行、持续提示、状态横幅
  hm-offline@WxH[-zh]                        和后台断开：前 20 秒、超过 20 秒（真等）
"""
import time

from app.translator import engine_label
from tests.i18n_dom import scenarios as S
from tests.i18n_dom.layout_scenarios import TAIL_STRIP_SEL, _live, _sized, _tag

SIZES = S.SIZES
# 卡片：key → (卡片按钮, 展开区)。顺序就是页面上的次序（设计 R5）
TILES = (("captions", "#engine-head", "#engine-body"), ("guard", "#guard-head", "#guard-body"),
         ("watch", "#watch-head", "#watch-body"), ("flash", "#flash-tile", "#flash-area"),
         ("share", "#share-tile", "#share-area"))
ROWS = (("selfcheck", "#sc-head"), ("transcript", "#transcript-head"), ("recap", "#recap-head"),
        ("disk", "#disk-head"), ("lang", "#lang-head"))
# 这两张卡片点开时把密钥框露出来（点得到的扫描才有东西可量）：字幕卡片选要密钥的引擎；弹幕留意卡片选 Claude、没存密钥
TILE_KEYS = {"captions": "engine", "guard": "guard"}
SUMS = ("wait", "full", "part")

# 卡片点开：每张 × 十档（平常，英）；最坏数据和中文只量几档（卡片宽度、折行在这几档各是一种样子）
TILE_SIZES = {("base", "en"): SIZES, ("worst", "en"): ((420, 480), (600, 760), (860, 760), (1000, 760), (1200, 800)),
              ("base", "zh"): ((420, 480), (860, 760), (1000, 760))}
TILE4_SIZES = ((420, 480), (600, 760), (860, 760), (1200, 800))
ROW_SIZES = {("base", "en"): ((420, 480), (600, 760), (860, 760), (1000, 760), (1200, 800)),
             ("base", "zh"): ((420, 480), (1000, 760)), ("worst", "en"): ((420, 480),)}
SUM_SIZES = {("base", "en"): ((420, 480), (599, 760), (600, 760), (859, 760), (860, 760), (1000, 760), (1200, 800)),
             ("base", "zh"): ((420, 480), (1000, 760)), ("worst", "en"): ((420, 480), (1200, 800))}
ERROR_SIZES = ((420, 480), (600, 760), (1000, 760), (1200, 800))
BADURL_SIZES = ((420, 480), (1200, 800))
OFFLINE_SIZES = ((1200, 800), (420, 480))
CONNECTING_SIZES = ((1000, 760),)

# 页面上量的东西。top：首页最上面（滚动位置 0）；reach：滚到看得见再量（点得到）；bottom：滚到最底
TOP_ONE = ["#strip", ".strip-status", "#strip-wordmark", ".chips", "#lang-quick", "#lang-quick-zh", "#lang-quick-en", "#share-btn", "#flash-btn",
           "#alert-btn", "#history", "#start-panel", "#field-frame", ".ff-head", ".ff-head h2", "#input-help-btn", "#selfcheck-verdict",
           "#selfcheck-verdict-text", "#selfcheck-verdict-lamp", "#room-input", "#start-btn", "#source-lang", "#brand-select", "#recent-rooms",
           "#modules", "#tiles", "#last-summary", "#sum-title", "#sum-handle", "#sum-when", "#sum-wait", "#sum-figs", "#sum-note",
           "#sum-open-transcript", "#sum-open-recap", "#records", "#prev-caps-head", "#clear-btn", ".copyright", "#room-input-error",
           "#status-banner", ".banner-more", "#sc-summary", "#target-lang", "#target-lang-wrap", "#flash-panel", "#share-panel",
           "#engine-body", "#guard-body", "#watch-body", "#flash-area", "#share-area", "#sc-list", "#transcript-body", "#recap-body", "#disk-body",
           "#lang-body", "#engine-key", "#engine-save", "#guard-key-row", "#guard-key", "#guard-key-save", "#conditions", "#app-body", "#stage", "#flash-remind-card",
           ".ctl-text", "#engine-title", "#engine-select"]
TOP_ALL = [".tile", ".tile .tn", ".tile .tile-state", ".tile .tile-line", ".tile-area", "#records .set-row", "#records .set-name", "#records .set-value",
           ".recent-chip", ".sp-opt", "#sum-figs .fig", "#sum-figs .k", "#sum-figs .v", ".sum-acts .btn", ".cap"]
REACH = ["#start-btn", "#selfcheck-verdict", "#lang-quick-zh", "#lang-quick-en", ".tile", "#records .set-row", ".recent-chip", "#clear-btn",
         "#sum-open-transcript", "#sum-open-recap", ".banner-more", "#target-lang", "#flash-panel", "#share-panel",
         "#engine-key", "#engine-save", "#guard-key", "#guard-key-save"]
BOTTOM_ONE = ["#history", ".copyright", "#prev-caps-head", "#records", "#tiles"]
BOTTOM_ALL = [".cap"]


def _top_steps(extra=(), settle=300):
    """开页 → 做 extra → 量最上面 → 滚到看得见再量 → 滚到最底再量"""
    return ([{"wait": 300}] + list(extra) + [{"wait": settle}, {"scroll": "#history", "top": 0}, {"wait": 150},
            {"mark": "top", "sel": TOP_ONE, "all": TOP_ALL},
            {"mark": "reach", "sel": [], "reach": REACH},
            {"scroll": "#history", "top": "bottom"}, {"wait": 250},
            {"mark": "bottom", "sel": BOTTOM_ONE, "all": BOTTOM_ALL}])


def _home_server(tmp, lang, family, flash=True, keys=None):
    """待机的首页：装了闪购助手（五张卡片）、弹幕留意有、上一场留下的字幕和三条没清的报警都在。
    keys："engine" 选要密钥的翻译引擎（Claude，没存密钥，露出 #engine-key、#engine-save）、"guard" 弹幕留意选 Claude（没存密钥，露出 #guard-key-row）。
    worst：24 字符账号、12 个关注的人、11 条报警、14 个已停止、最长品牌名、下拉最宽的目标语言、自检失败 + 提醒（结论最长）、长引擎名。"""
    worst = family == "worst"
    with S.i18n.use(lang):
        server = S._server(lang, tmp, selfcheck_fail=worst, free_gb=4 if worst else 120)
        guard = dict(S.GUARD_STATE, n_marked=12 if worst else 3)
        server.config.update(guard_state=guard, alerts_enabled=True, transcripts={"count": 12 if worst else 3})
        if flash:
            server.config["flash_sale"] = S.flash_state_many(S.WORST_STOPPED) if worst else S.flash_state()
        if worst:
            brand_name = S.WORST_BRAND[lang]
            server.config.update(
                room_url=S.room_url(S.WORST_HANDLE), brands={S.WORST_HANDLE: S.BRAND_ID}, target_lang=S.EXTRA_TARGET,
                brand_options=[{"id": S.BRAND_ID, "name": brand_name}, {"id": "xyz", "name": "Xyz Beauty"}],
                recent_rooms=[{"streamer": s, "url": S.room_url(s), "at": ""} for s in (S.WORST_HANDLE,) + S.RECENT],
                engine=dict(S._engine(), active="hymt2-7b", active_label=S.engine_label("hymt2-7b")))
        if keys == "engine":
            server.config["engine"] = dict(server.config.get("engine") or S._engine(), engine="claude")
        if keys == "guard":
            server.config["guard_state"] = dict(server.config["guard_state"], backend="claude")
        S._feed(server, S._guard_marked() + (S._guard_marked_more() if worst else []))
        S._feed(server, S._captions() + S._alerts(S.WORST_ALERTS if worst else 3))
        return server


def _scenario(tmp, lang, family, name, w, h, steps, scan_at=2600, flash=True, replies=None, extra=None, keys=None):
    server = _home_server(tmp, lang, family, flash, keys)
    with S.i18n.use(lang):
        msgs = S._desktop_messages(server, lang, extra or ())
        rep = dict(S._disk_reply(server, lang), recap_get=S._recap_reply(), goods_get=S._goods_reply("idle"))
        rep.update(replies or {})
        sc = S._scenario(name, "desktop", lang, msgs, replies=rep)
    sc = _sized(sc, name, w, h)
    sc["measure"] = []
    sc["steps"] = steps
    sc["scanAt"] = scan_at
    return sc


def _each(table):
    for (family, lang), sizes in table.items():
        for w, h in sizes:
            yield family, lang, w, h


# ---- 「字幕」卡片第三行按「·」分段 ----------------------------------------------------------------
DOTS_SIZES = ((1000, 760), (1200, 800), (1440, 900))


def dots_scenarios(tmp):
    """翻译引擎正常（长引擎名）和本地模型没下好（先用 Google）两种。"""
    out = {}
    for state in ("ready", "waiting"):
        for lang in ("en", "zh"):
            with S.i18n.use(lang):
                server = _home_server(tmp, lang, "base")
                engine = dict(server.config.get("engine") or S._engine(), active="google", active_label=engine_label("google"))
                if state == "waiting":
                    engine.update(engine="hymt2-7b", pending_engine="hymt2-7b",
                                  note=S.i18n.L("本地翻译模型下载中，暂用 Google", "Downloading the local model. Using Google for now."))
                server.config["engine"] = engine
                msgs = S._desktop_messages(server, lang, ())
                base = S._scenario("tmp", "desktop", lang, msgs)
            for w, h in DOTS_SIZES:
                name = "hm-dots-" + state + _tag(w, h, lang)
                sc = _sized(base, name, w, h)
                sc["measure"] = []
                # 有提示时字幕卡片会自己选中：点一下收起来，量没选中的样子
                close = [{"click": "#engine-head"}] if state == "waiting" else []
                sc["steps"] = [{"wait": 400}] + close + [{"wait": 300}, {"mark": "top", "sel": [], "all": [".tile", ".tile .tile-line", ".tile .dot-part"]}]
                sc["scanAt"] = 2000
                out[name] = sc
    return out


def dots_names():
    return ["hm-dots-" + state + _tag(w, h, lang) for state in ("ready", "waiting") for lang in ("en", "zh") for w, h in DOTS_SIZES]


# ---- ZIP 安装的更新条 ----------------------------------------------------------------------
def zipnote_scenarios(tmp):
    """420 宽：「直接替换旧文件夹会丢失设置和记录」后面的「详情」放不下、换到下一行。"""
    out = {}
    update = {"type": "update_available", "version": "9.9.10", "can_auto": False, "url": "https://example.invalid/rel"}
    for lang in ("en", "zh"):
        name = "hm-zipnote" + _tag(420, 480, lang)
        steps = [{"wait": 400}, {"clickAll": "#cond-toggle"}, {"wait": 300},
                 {"mark": "top", "sel": [".update-zip-note .ln-head", ".update-zip-note .dtl-btn"], "all": []}]
        out[name] = _scenario(tmp, lang, "base", name, 420, 480, steps, scan_at=2000, extra=[update])
    return out


def zipnote_names():
    return ["hm-zipnote" + _tag(420, 480, lang) for lang in ("en", "zh")]


# ---- 首页本身 ------------------------------------------------------------------------------

def home_scenarios(tmp):
    out = {}
    for family in ("base", "worst"):
        for lang in ("en", "zh"):
            base = _scenario(tmp, lang, family, "tmp", 1200, 800, _top_steps())
            for w, h in SIZES:
                name = "hm-{}".format(family) + _tag(w, h, lang)
                out[name] = _sized(base, name, w, h)
    return out


def tile_scenarios(tmp):
    out = {}
    for (family, lang), sizes in TILE_SIZES.items():
        for key, head, _area in TILES:
            base = _scenario(tmp, lang, family, "tmp", 1200, 800, _top_steps([{"click": head}]), scan_at=3200,
                             keys=TILE_KEYS.get(key))
            for w, h in sizes:
                name = "hm-tile-{}-{}".format(key, family) + _tag(w, h, lang)
                out[name] = _sized(base, name, w, h)
    for key, head, _area in TILES:
        if key == "flash":
            continue
        base = _scenario(tmp, "en", "base", "tmp", 1200, 800, _top_steps([{"click": head}]), scan_at=3200, flash=False,
                         keys=TILE_KEYS.get(key))
        for w, h in TILE4_SIZES:
            name = "hm-tile4-{}-base".format(key) + _tag(w, h, "en")
            out[name] = _sized(base, name, w, h)
    return out


def row_scenarios(tmp):
    out = {}
    for (family, lang), sizes in ROW_SIZES.items():
        for key, head in ROWS:
            # 最坏数据的自检是失败的：那一行自己就展开了，再点就收起来
            clicks = [] if (key == "selfcheck" and family == "worst") else [{"click": head}]
            base = _scenario(tmp, lang, family, "tmp", 1200, 800, _top_steps(clicks), scan_at=3200)
            for w, h in sizes:
                name = "hm-row-{}-{}".format(key, family) + _tag(w, h, lang)
                out[name] = _sized(base, name, w, h)
    return out


# ---- 播完的小结卡片：等、齐、缺 --------------------------------------------------------------------

def _local_iso(sec):
    t = time.localtime(sec)
    return "{:04d}-{:02d}-{:02d}T{:02d}:{:02d}:{:02d}".format(t.tm_year, t.tm_mon, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec)


def _summary_parts(kind, family):
    """这一场从首页开起来、播上过、停了回到首页：连接中 → session_break → 直播中 → 停止。时刻用建场景时的真时钟（页面按本地墙钟比）。
    wait：摘要还没到（卡片等着）；full：摘要和回顾都到了（五个数）；part：回顾里没有收尾记录（缺的写「—」）。"""
    t0 = time.time()
    started = t0 + 1
    summary_id = "session-demo-{}".format(int(t0))
    handle = S.WORST_HANDLE if family == "worst" else S.STREAMER
    steps = [{"push": [{"type": "status", "state": "connecting", "detail": ""},
                       {"type": "config", "room_url": S.room_url(handle), "session_started_at": None},
                       {"type": "session_break", "ts": t0, "streamer": handle},
                       {"type": "status", "state": "live", "detail": ""},
                       {"type": "config", "session_started_at": t0 + 5}]},
             {"wait": 400},
             {"push": [{"type": "status", "state": "idle", "detail": ""}]}, {"wait": 400}]
    replies = {}
    if kind != "wait":
        complete = kind == "full"
        recap = {"v": 1, "id": summary_id, "started_at": _local_iso(started),
                 "ended_at": _local_iso(started + 4320) if complete else None, "duration_sec": 4320 if complete else None,
                 "complete": complete, "end_reason": "user_stop" if complete else None,
                 "heard": {"audio_sec": 4100.0, "span_sec": 4300.0, "pct": 96, "basis": "heard"}, "breaks": 12 if family == "worst" else 2,
                 "captions": 410, "alerts": 11 if family == "worst" else 3, "comments": 1200,
                 "flash": {"has_rounds": complete, "rounds": 2, "sold": 11, "renewals": 14 if family == "worst" else 6, "link_changes": 1,
                           "dropped": 0, "products": []}}
        steps += [{"push": [{"type": "config", "recap_summary": {"id": summary_id, "started_at": recap["started_at"], "duration_sec": recap["duration_sec"],
                                                                  "complete": complete, "heard_pct": 96, "breaks": recap["breaks"]}}]},
                  {"wait": 500}]
        replies["recap_get"] = {"type": "recap", "asked": summary_id, "list": [], "recap": recap}
    return steps, replies


def summary_scenarios(tmp):
    out = {}
    for (family, lang), sizes in SUM_SIZES.items():
        for kind in SUMS:
            steps, replies = _summary_parts(kind, family)
            base = _scenario(tmp, lang, family, "tmp", 1200, 800, _top_steps(steps), scan_at=4200, replies=replies)
            # 假页面里的账号要和 session_break 一致（回顾里没有主播名，卡片用 session_break 的）；hello 里先放一条旧摘要，
            # 这一场的才算新的
            base["messages"][0]["config"]["recap_summary"] = {"id": "session-demo-old", "started_at": _local_iso(time.time() - 7200),
                                                                "duration_sec": 3000, "complete": True, "heard_pct": 90, "breaks": 1}
            for w, h in sizes:
                name = "hm-sum-{}-{}".format(kind, family) + _tag(w, h, lang)
                out[name] = _sized(base, name, w, h)
    return out


# ---- 出错的长说明、断线 -----------------------------------------------------------------------

def error_scenarios(tmp):
    from app import browser_login
    from app.pipeline import browser_only_message
    out = {}
    for lang in ("en", "zh"):
        with S.i18n.use(lang):
            msg = browser_only_message(3, login={"safari": browser_login.BLOCKED, "chrome": browser_login.NOT_LOGGED_IN})
        base = _scenario(tmp, lang, "base", "tmp", 1200, 800,
                         _top_steps([{"push": [S.i18n.render({"type": "status", "state": "error", "detail": msg}, lang)]}, {"wait": 300}, {"click": ".banner-more"}]),
                         scan_at=3400)
        for w, h in ERROR_SIZES:
            name = "hm-error" + _tag(w, h, lang)
            out[name] = _sized(base, name, w, h)
    return out


DETAILS_SIZES = ((420, 760), (860, 760), (1200, 800))


def details_scenarios(tmp):
    """详情层（web/detail.js）全部点开再量：自检行、两条持续提示、状态横幅。"""
    from app import browser_login, selfcheck
    from app.pipeline import browser_only_message
    L, names = S.i18n.L, selfcheck.NAMES
    login = {"safari": browser_login.BLOCKED, "chrome": browser_login.NOT_LOGGED_IN}
    steps = [L("1. 打开系统设置。", "1. Open System Settings."), L("2. 重新打开程序。", "2. Reopen the app.")]
    checks = [selfcheck._check(names["ffmpeg"], selfcheck.OK, "ffmpeg 7.1", state=L("可用", "Available")),
              selfcheck._check(names["asr"], selfcheck.OK, "mlx", state="mlx-whisper large-v3-turbo", more=steps),
              selfcheck._check(names["glossary"], selfcheck.OK, "0", state=L("未配置", "Not set up"), dot="off", more=steps,
                               more_label=L("添加", "Add"), note=L("只影响译文。", "Only affects translations.")),
              selfcheck._check(names["browser_login"], selfcheck.WARN, "x", state=L("未授权", "No access"), more=steps,
                               more_label=L("授权", "Allow")),
              selfcheck._check(names["audit"], selfcheck.FAIL, L("写不进去。", "Can’t write."), state=L("无法写入", "Can’t write"),
                               more=steps)]
    out = {}
    for lang in ("en", "zh"):
        with S.i18n.use(lang):
            msgs = [{"type": "selfcheck", "checks": checks, "summary": selfcheck.summarize(checks)},
                    {"type": "incident", "id": "login-unreadable", "level": "warn", "ts": 2, "since": 2, "recheck": True,
                     "text": L("\n", "\n").join([L("无法读取登录信息", "Can’t read the sign-in")] + steps)},
                    {"type": "incident", "id": "session:audit-write", "level": "error", "ts": 1, "since": 1,
                     "text": L("\n", "\n").join([L("无法写入审计日志", "Can’t write the audit log")] + steps)},
                    {"type": "status", "state": "error", "detail": browser_only_message(3, login=login)}]
            pushed = [S.i18n.render(m, lang) for m in msgs]
        base = _scenario(tmp, lang, "base", "tmp", 1200, 800,
                         [{"wait": 300}, {"push": pushed}, {"wait": 200}, {"click": "#cond-toggle"}, {"clickAll": ".dtl-btn"}, {"wait": 300},
                          {"mark": "open", "sel": ["#conditions", "#sc-list"], "all": [".dtl-btn", ".dtl-body", ".ln", ".ln-head", ".ln-value"]},
                          {"mark": "reach", "reach": [".dtl-btn"]}], scan_at=3000)
        for w, h in DETAILS_SIZES:
            name = "hm-details" + _tag(w, h, lang)
            out[name] = _sized(base, name, w, h)
    return out


BADURL_SEL = ["#field-frame", "#room-input", "#room-input-error", "#start-btn", "#strip", "#history"]


def badurl_scenarios(tmp):
    """输入框填认不出的字、点开始：就地提示（#room-input-error）露出，不动全局状态。"""
    out = {}
    for lang in ("en", "zh"):
        base = _scenario(tmp, lang, "base", "tmp", 1200, 800,
                         [{"wait": 300}, {"set": "#room-input", "value": "not a live room"}, {"wait": 100}, {"click": "#start-btn"}, {"wait": 400},
                          {"mark": "bad", "sel": BADURL_SEL, "reach": ["#room-input-error", "#start-btn"]}], scan_at=1800)
        for w, h in BADURL_SIZES:
            name = "hm-badurl" + _tag(w, h, lang)
            out[name] = _sized(base, name, w, h)
    return out


OFFLINE_SEL = ["#strip", ".strip-status", "#strip-wordmark", "#selfcheck-verdict", "#selfcheck-verdict-text", "#selfcheck-verdict-lamp", "#start-btn",
               "#room-input", "#sc-summary", "#field-frame", "#lang-quick"]
OFFLINE_ALL = [".tile", ".tile .tile-state", ".tile .lamp"]


def offline_scenarios(tmp):
    """真的和本机后台断开：第 1 秒起 body.reconnecting（文字变淡），满 20 秒 body.offline（灯画成虚线、状态字写「—」）；不重连。"""
    out = {}
    for lang in ("en", "zh"):
        base = _scenario(tmp, lang, "base", "tmp", 1200, 800,
                         [{"wait": 400}, {"mark": "live", "sel": OFFLINE_SEL, "all": OFFLINE_ALL}, {"drop": True},
                          {"wait": 1500}, {"mark": "early", "sel": OFFLINE_SEL, "all": OFFLINE_ALL},
                          {"wait": 19500}, {"mark": "late", "sel": OFFLINE_SEL, "all": OFFLINE_ALL}], scan_at=24500)
        for w, h in OFFLINE_SIZES:
            name = "hm-offline" + _tag(w, h, lang)
            out[name] = _sized(base, name, w, h)
    return out


def connecting_scenarios(tmp):
    """860–1199 宽、连接中（没有已播时长：第一次连接中、播到一半重连各一份）：状态词和主播名之间要留 8px。"""
    out = {}
    for lang in ("en", "zh"):
        base = _live(tmp, lang, "base")
        for kind in ("first", "re"):
            for w, h in CONNECTING_SIZES:
                name = "hm-connecting-{}".format(kind) + _tag(w, h, lang)
                sc = _sized(base, name, w, h)
                steps = [{"wait": 400}]
                if kind == "first":
                    config = sc["messages"][0]["config"]
                    config["status"] = {"state": "connecting", "detail": ""}
                    config.pop("session_started_at", None)
                else:
                    steps += [{"push": [{"type": "status", "state": "connecting", "detail": ""}]}, {"wait": 300}]
                steps += [{"mark": "rest", "sel": TAIL_STRIP_SEL}]
                sc["steps"] = steps
                sc["scanAt"] = 1500
                out[name] = sc
    return out


# ---- 名字表（测试和英文页扫描用） -------------------------------------------------------------------

def base_names():
    return ["hm-{}".format(f) + _tag(w, h, lang) for f in ("base", "worst") for lang in ("en", "zh") for w, h in SIZES]


def tile_names():
    return (["hm-tile-{}-{}".format(k, f) + _tag(w, h, lang) for (f, lang), sizes in TILE_SIZES.items() for k, _h, _a in TILES for w, h in sizes]
            + ["hm-tile4-{}-base".format(k) + _tag(w, h, "en") for k, _h, _a in TILES if k != "flash" for w, h in TILE4_SIZES])


def row_names():
    return ["hm-row-{}-{}".format(k, f) + _tag(w, h, lang) for (f, lang), sizes in ROW_SIZES.items() for k, _h in ROWS for w, h in sizes]


def summary_names():
    return ["hm-sum-{}-{}".format(k, f) + _tag(w, h, lang) for (f, lang), sizes in SUM_SIZES.items() for k in SUMS for w, h in sizes]


def error_names():
    return ["hm-error" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in ERROR_SIZES]


def details_names():
    return ["hm-details" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in DETAILS_SIZES]


def badurl_names():
    return ["hm-badurl" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in BADURL_SIZES]


def offline_names():
    return ["hm-offline" + _tag(w, h, lang) for lang in ("en", "zh") for w, h in OFFLINE_SIZES]


def connecting_names():
    return ["hm-connecting-{}".format(k) + _tag(w, h, lang) for lang in ("en", "zh") for k in ("first", "re") for w, h in CONNECTING_SIZES]


def all_names():
    return base_names() + tile_names() + row_names() + summary_names() + error_names() + details_names() + badurl_names() + offline_names() + connecting_names() + dots_names() + zipnote_names()


def english_names():
    return [n for n in all_names() if not n.endswith("-zh")]


def build(tmp):
    out = {}
    for fn in (home_scenarios, tile_scenarios, row_scenarios, summary_scenarios, error_scenarios, details_scenarios, badurl_scenarios, offline_scenarios, connecting_scenarios, dots_scenarios, zipnote_scenarios):
        out.update(fn(tmp))
    return out
