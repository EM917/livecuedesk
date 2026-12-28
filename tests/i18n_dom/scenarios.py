"""G10 的场景（spec §12.3）：在 i18n.use(lang) 下用真实函数组装页面会收到的消息。

界面上会出现的后端文字一律由生产代码生成：browser_only_message、share_note（经
ViewerHub.state）、自检行与自检提示条（_publish_selfcheck）、_announce_health 三档、
_check_clock_gap、_translate_alert 的 why、engine_label / restore_engine、update_check_note、
diskspace.inventory；闪购助手的状态（config.flash_sale）也走 flash_sale.StatusTracker。这里不手写任何一句
要上界面的中文或英文——迁移到哪一句，扫描就跟到哪一句。

数据字段（字幕原文、弹幕、词条、主播名）用西语或 ASCII。DATA_ZH 是故意放进去的中文数据
（一条译成简体中文的字幕、一个中文品牌名、一条报警上下文的中文译文），它们必须落在数据区里：
品牌名是名字，在 translate="no" 里；两条译文是正文，在 class i18n-data 里（用户决定 6：正文
留给浏览器翻译，不标 translate="no"）。英文页上它们不许被报出来，中文对照页上也不许——
用来证明两种豁免确实生效。
品牌是虚构的（主播和品牌词表属于本机数据，不进仓库），名字故意取长：顶栏品牌标签的自然宽度
要顶到 160px 的上限，量出来的宽度才反映「被挤了多少」（版面断言的下限是 100 / 120px）。

消息顺序照真实连接：桌面照 app/server.py 的 _ws（hello 整份 config → 报警回放 → 字幕回放 →
弹幕回放），再接不进缓存的实时消息；手机照 app/viewer.py 的 replay_snapshot，再接逐条
filter_payload 的实时消息。

生产方法（Pipeline._announce_health 这类）在一个替身 Pipeline 上跑，它要广播的消息先由
_Relay 记下，再由本文件调真的 CaptionServer.broadcast 进缓存。这一步的调用方在 tests/ 下，
G9 运行时网按夹具跳过，场景不会被算进「漏写 L()」的清单。
"""
import asyncio
import atexit
import copy
import json
import time
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from app import browser_login, diskspace, flash_sale, i18n, qr, selfcheck, viewer
from app.pipeline import Pipeline, browser_only_message
from app.server import CaptionServer, replay_payloads
from app.telemetry import Telemetry
from app.translator import engine_label, mask_key, restore_engine
from app.updater import RELEASES_URL, update_check_note

FAKE_TOKEN = "fake-token-not-a-real-secret-0000000000"   # viewer.js 只认片段里的 #k=
# 主播名是虚构的。web/style.css 量版面写的也是这个名字。字符数相同不等于同宽：
# 它是按「画出来的宽度」挑的，用系统字体估算（没起浏览器），12px 常规字重下 "Live · @名字" 和当初量版面用的
# 那个名字相差不到 1px（约 123px），11–20px、常规到粗体各档也在 1px 内。余量数字照这个估算沿用，没有逐像素重量过；
# 页面扫描（--steps dom）跑过才算坐实，扫描红了先看这两处名字的宽度
STREAMER = "demo_lilatrelli"
RECENT = (STREAMER, "demo_cosas01", "demo_ropa01", "demo_moda01")
BRAND_ID = "acme"
BRAND_ZH = "艾可美天然护肤旗舰店"              # 中文品牌名（数据，虚构）
CAPTION_ZH = "这款面霜一周就能淡化色斑"        # target_lang=zh-CN 的一条译文（数据）
CONTEXT_ZH = "这款面霜能治好色斑"              # 报警上下文的中文译文（数据）
DATA_ZH = (BRAND_ZH, CAPTION_ZH, CONTEXT_ZH)

NOW = datetime(2026, 9, 28, 20, 0, 0).timestamp()   # 固定时刻：日志文件的新旧、时钟间隙都按它算
# 弹幕留意的页面用浏览器的真实时钟判断「新事件」（hello 里回放的不算新）：实时消息的时刻放到很远的将来，
# 顶部条才会在场景里弹出来
FUTURE = NOW + 10 * 365 * 86400
DESKTOP = (1280, 860)
PHONE = (390, 844)
FLOAT = (460, 330)                             # 浮窗的默认大小（app/float_window.py DEFAULT_SIZE）
# 窗口大小：每个断点（600、860、960、1200）两侧各一档，加默认的 1200×800、原来的默认 1000×760 和最小的 420×480（宽、高）。
# 版面场景（tests/i18n_dom/layout_scenarios.py）都按这几档量，中英文各一份；名字加「@宽x高」
SIZES = ((420, 480), (599, 760), (600, 760), (859, 760), (860, 760), (959, 760), (960, 760), (1000, 760), (1199, 760), (1200, 800))
# 「字幕译成」下拉最宽的样子：当前目标是四种以外、名字最长的 Bahasa Indonesia，下拉补了一项并选中它（约 144px；
# 只有四种时约 116px）。最坏数据的场景用它（字幕区标题行最宽的样子，layout_scenarios.py）；
# 首页的 home-zh 也用它
EXTRA_TARGET = "id"
# 首页的标签「字幕译成」在字幕区标题行里（新界面）；首页的四个基础场景按 SIZES 各量一遍
HOME_ZH_TARGET = EXTRA_TARGET
# 下拉里补出来的那一项（web/app.js showTargetLang 标 data-extra）而且是选中的：量得到（不是 null）就说明
# 浏览器里真的补了这一项、显示的就是它，而不是静默落到第一项「中文（简体）」
TARGET_EXTRA_SELECTED = "#target-lang option[data-extra]:checked"
HOME_BASES = ("home-idle", "home-zh", "home-flash", "home-flash-zh")
# 首页标题区右上角的「中文 / English」两段切换（用户 2026-10-29）和它旁边的图标、标题，以及界面语言那一行的名字和摘要
HOME_LANG_MEASURE = ("#lang-quick", "#lang-quick-zh", "#lang-quick-en", ".sp-glyph", ".sp-title",
                     "#lang-head .set-name", "#lang-summary")
# 「字幕译成」下面的就地提示和里面的切换按钮（用户 2026-10-29：直播中也给按钮）
HINT_MEASURE = ("#target-hint", "#target-hint-switch")
# 新界面（状态条 + 状态行 + 字幕区 + 停靠栏）要量的元素。小格四颗：每颗量自己、简称、灯、状态字、数字、图标
CHIPS = ("alert", "flash", "share", "float")
CHIP_STATE = {"alert": "#alert-mode-tag", "flash": "#flash-chip-state", "share": "#share-chip-state", "float": "#float-chip-state"}
CHIP_N = {"alert": "#alert-chip-n", "flash": "#flash-chip-n", "share": "#share-btn-count", "float": None}
CHIP_MEASURE = tuple(sel for c in CHIPS for sel in (
    "#{}-btn".format(c), "#{}-btn .chip-name".format(c), "#{}-btn .lamp".format(c), "#{}-btn .i".format(c),
    CHIP_STATE[c]) + ((CHIP_N[c],) if CHIP_N[c] else ()))
STRIP_MEASURE = ("#strip", ".strip-status", ".status-pill", "#status-text", "#status-text [translate=no]", "#active-brand-tag",
                 "#strip-mark", ".chips", "#switch-btn", "#switch-btn .lbl", "#switch-btn .i", "#stop-btn", "#stop-btn .lbl",
                 ".strip-actions", "#status-text .elapsed", ".brand-slot") + CHIP_MEASURE
LAYOUT_MEASURE = ("#conditions", "#cond-list", "#cond-toggle", "#app-body", "#stage", ".stage-head", "#stage-brand", "#stage-handle",
                  ".history-wrap", "#history", "#live-frame", "#live-bar", "#live-translated", "#live-original", "#live-meta",
                  "#live-frame-tag", "#live-frame-corner", "#dock", ".dock-share", "#alert-panel", "#alert-body", "#flash-cell",
                  "#flash-panel", "#comment-panel", "#comment-body", "#comment-list", "#share-panel", "#switch-panel")
DESKTOP_MEASURE = (STRIP_MEASURE + LAYOUT_MEASURE + (".ctl-text", "#target-lang", TARGET_EXTRA_SELECTED, "#font-btn", "#font-ctl",
                   "#switch-confirm") + HOME_LANG_MEASURE + HINT_MEASURE)
GUARD_MEASURE = (".guard-bar", ".guard-bar-text", ".guard-drawer", ".guard-panes", ".guard-pane:not(.hidden)", ".comment-list",
                 ".cmt-list-wrap", "#comment-head-state", "#comment-switch")
PHONE_MEASURE = (".status-pill", "#conn-text")
FLOAT_MEASURE = (".f-root", "#f-caption", "#f-comments")

# 弹幕留意（Comment Review）的四个场景，英文页进 G10 的扫描，中文页（-zh）只为核对中文界面和出截图。
# 弹幕留意卡片展开、直播中抽屉的「最近」页签、抽屉的「关注名单」页签、熔断后的胶囊与「本场重新启用」
GUARD_NAMES = ("home-guard", "live-guard", "live-guard-marked", "live-guard-tripped")
GUARD_ZH = tuple(n + "-zh" for n in GUARD_NAMES)
# 闪购浮层顶部那一排（开始、停止、继续、打开闪购助手；闪购助手 0.8.0 起，接口见 docs/flash-status-contract.md「控制」）的几种样子，
# 英文页进 G10 的扫描，中文页（-zh）核对中文、出截图；两种都在默认窗口 1000px 量浮层和这一排（flash_ctl_state、
# flash_ctl_scenario）。idle 没在运行（出开始）、armed 点了一下开始（「确认开始」）、running 在运行（出停止）、
# paused 确认框里点了取消的暂停（停止加继续）、awaiting 弹着确认框（停止不能点）、old 闪购助手 0.7.3（只剩打开）、
# starting 开始被接受、页面刷新中（不变色、「正在开始…」）、skip 带 0.8.2 的不续开原因和卡片序号、rejected 闪购助手
# 回了 409 busy（浮层里那一句）、gated 在运行但发布闸关着（只有停止，最底下那句只说停止；把闸改回 False 时的样子）、
# queued 停止收下了还在排队（照 idle 只改一个键 stop_pending: true，闪购助手 0.10 起的 /status 才有它：开始不能点、
# 胶囊「正在停止…」、按钮旁写排队那句、「闪购助手」那一行不写「未开始」）、approve 在运行、有 2 件批准在等、设了两小时后的截止时间
# （最上面一行是待批准，停止上面一行是截止时间；只显示，没有批准按钮）、unreachable 闪购助手没在运行（连不上，conn 不是 ok：状态清空，
# 只有文字按钮「打开」露着；找得到闪购助手装在哪，app_found 不是 false）。另有 420×480 的一份（FLASH_CTL_SMALL，只量这颗按钮）。
# 除了 gated，hello 里都带 flash_start_enabled: true（开闸以后的样子，FLASH_CTL_OPEN）
FLASH_CTL_KINDS = ("idle", "armed", "running", "paused", "awaiting", "old", "starting", "skip", "rejected", "gated", "queued", "approve", "unreachable")
FLASH_CTL_OPEN = {"flash_start_enabled": True}
FLASH_CTL_NAMES = tuple("flash-ctl-" + k for k in FLASH_CTL_KINDS)
FLASH_CTL_ZH = tuple(n + "-zh" for n in FLASH_CTL_NAMES)
FLASH_CTL_SMALL = tuple("flash-ctl-unreachable@420x480" + suffix for suffix in ("", "-zh"))   # 最小窗口里的「打开」
FLASH_CTL_SIZE = (1000, 760)              # 默认窗口 1000×760
FLASH_CTL_MEASURE = ("#flash-panel", "#flash-ctl", "#flash-helper-head > .ln-name", "#flash-start", "#flash-stop", "#flash-resume", "#flash-open", "#flash-open-icon",
                     "#flash-ctl-note", "#flash-note", "#flash-helper-row", "#flash-products")
# 直播中在「字幕译成」里选了另一种界面语言（英文页选简体中文、中文页选 English）：下拉下面弹出就地提示，
# 带切换界面的按钮。窗口模式（带浮窗按钮）默认的 1000px 宽；英文页进扫描，中文页只量。键是场景名，值是
# (基础场景, 页面上当前的目标, 选哪一项)
HINT_WIDTH = 1000
HINTS = {"live-hint": ("live-float", "en", "zh-CN"), "live-hint-zh": ("live-float-zh", "zh-CN", "en")}
# 首页点开「每场回顾」以后，下面「商品清单」（web/goods.js）的几种样子：idle 已经有整理好的清单（各句都画出来）、no_key 没填密钥、
# failed 没成功但有以前的清单、working 正在整理。英文页进 G10 的扫描；清单里的中文译文是数据，要落在数据区里
GOODS_KINDS = ("idle", "no_key", "failed", "working")
GOODS_NAMES = tuple("home-goods-" + k for k in GOODS_KINDS)
DESKTOP_EN = ("home-idle", "home-selfcheck-fail", "live-full", "live-float", "connecting", "offline",
              "error-4003110", "live-bad", "reconnect-no-audio", "live-flash", "home-flash",
              "home-asr-fetch", "live-hint") + GUARD_NAMES + FLASH_CTL_NAMES + GOODS_NAMES
# 新装机、语音模型还没下载的首页（输入框下面那一行 #asr-model-hint 和自检里的「下载」）：英文那份进上面的扫描，
# 两份都量这一行放不放得下（tests/test_i18n_dom.py）
ASR_FETCH_HOMES = ("home-asr-fetch", "home-asr-fetch-zh")
ASR_HINT_MEASURE = ("#asr-model-hint", "#asr-model-hint-text", "#asr-model-hint-btn")
PHONE_EN = ("phone-live", "phone-denied", "phone-full", "phone-local-en")
FLOAT_EN = ("float-live",)           # 浮窗页（web/float.html）：直播中，有红 / 琥珀 / 关注的弹幕，最新一条字幕没译成
CONTROL_ZH = "live-full-zh"


def room_url(streamer):
    return "https://www.tiktok.com/@{}/live".format(streamer)


# ---- 让生产方法跑起来 --------------------------------------------------------------------

_LOOPS = []


def _run(coro):
    """跑完一个协程，交回结果。和 asyncio.run 一样收掉它留下的任务，只是事件循环大家共用一个：build() 一次要跑一千多个
    协程，整套测试 build() 十几次。Windows 上每建一个事件循环都要拿本机回环连接拼一对 socket；一个测试文件里建到
    一万五千个上下，新建的就卡在 accept 上不回来（多半是本机临时端口周转不过来，没在 Windows 上直接看到）。"""
    if not _LOOPS:
        _LOOPS.append(asyncio.new_event_loop())
        atexit.register(_LOOPS[0].close)
    loop = _LOOPS[0]
    try:
        return loop.run_until_complete(coro)
    finally:
        left = asyncio.all_tasks(loop)
        for task in left:
            task.cancel()
        if left:
            loop.run_until_complete(asyncio.gather(*left, return_exceptions=True))


class _Relay:
    """生产方法眼里的 server：config 就是真 CaptionServer 的那一份，broadcast 只记下来。"""

    def __init__(self, server):
        self.config = server.config
        self.sent = []

    async def broadcast(self, msg):
        self.sent.append(msg)


def _feed(server, msgs):
    """交给真的 CaptionServer.broadcast：字幕进 history、报警进 alerts、提示条进 config……"""
    async def go():
        for msg in msgs:
            await server.broadcast(msg)
    _run(go())


def _produce(server, steps, **attrs):
    """在替身 Pipeline 上跑 steps(p)（一个协程函数），它广播的消息进 server，并原样交回。
    替身同 tests/test_selfcheck_incident.py 的 _bare_pipeline：只有用得到的属性。"""
    relay = _Relay(server)
    p = Pipeline.__new__(Pipeline)
    p.server, p.audit, p.telemetry, p.translator = relay, None, Telemetry(), None
    for key, value in attrs.items():
        setattr(p, key, value)
    _run(steps(p))
    _feed(server, relay.sent)
    return relay.sent


# ---- 后端文字（全部来自生产代码） ---------------------------------------------------------

def _checks(fail, free_gb, asr=None):
    """自检各行。名字查 NAMES；词表、商品词表、浏览器登录、磁盘四行直接调真实的检查函数，
    其余几行的 detail 是版本号、模型名这类 ASCII 数据。asr 给了就用它当「语音识别」那一行（_asr_missing_row）。"""
    names, ok = selfcheck.NAMES, selfcheck.OK
    detector = None if fail else SimpleNamespace(
        enabled=True, count=53, effective_count=53, load_warnings=[], source_path="banned_terms.txt")
    with mock.patch.object(selfcheck.shutil, "disk_usage",
                           return_value=SimpleNamespace(free=free_gb * 1024 ** 3)):
        disk = _run(selfcheck.check_disk())
    return [selfcheck._check(names["ffmpeg"], ok, "ffmpeg 7.1"),
            selfcheck._check(names["denoise"], ok, "rnnoise"),
            asr or selfcheck._check(names["asr"], ok, "mlx-whisper large-v3-turbo"),
            selfcheck._check(names["translator"], ok, engine_label("hymt2")),
            _run(selfcheck.check_watchlist(detector)),
            _run(selfcheck.check_glossary(None)),
            selfcheck._browser_login_row({}),
            selfcheck._check(names["comments"], ok, "TikTokLive 7.0.2"),
            disk]


def _asr_missing_row():
    """「语音识别」一行，模型还没下载（带「下载」：action / size_mb / busy）。真的跑 selfcheck.check_asr，
    只替掉硬件推导和缓存查询（同 tests/test_i18n_selfcheck_en.py 的 _asr），文字全部来自生产代码。"""
    from app import hwdetect
    args = SimpleNamespace(backend="auto", model=None, device="auto", compute_type="auto")
    with mock.patch.object(hwdetect, "recommend", return_value={"backend": "mlx", "model": "large-v3"}), \
            mock.patch.object(hwdetect, "detect", return_value={"apple_silicon": True}), \
            mock.patch.object(selfcheck, "_importable", return_value=True), \
            mock.patch.object(selfcheck, "_model_cached", return_value=False):
        row = _run(selfcheck.check_asr(args))
    assert row.get("action") == selfcheck.ACTION_DOWNLOAD_ASR, row
    return row


def _engine(note=None):
    """形状同 Pipeline._publish_engine。"""
    return {"engine": "auto", "usage": None, "active": "hymt2",
            "active_label": engine_label("hymt2"), "note": note,
            "keys": {env: mask_key("") for env in Pipeline.ENGINE_KEY_ENV.values()}}


def _inventory(tmp):
    """真的盘点：临时目录里造一个模型目录、一新一旧两份审计日志，外加一个 Ollama 模型。"""
    hub = tmp / "hub" / "models--mlx-community--whisper-large-v3-turbo"
    hub.mkdir(parents=True, exist_ok=True)
    (hub / "weights.bin").write_bytes(b"\0" * 2048)
    logs = tmp / "logs"
    logs.mkdir(exist_ok=True)
    for stem in ("session-20260801-100000", "session-20260927-100000"):
        (logs / (stem + ".jsonl")).write_text("{}\n", encoding="utf-8")
    # 识别音频片段（app/asr_evidence.py）：一场的证据目录，英文页上那一行也要扫到
    clips = logs / "asr-evidence" / "session-20260927-100000"
    clips.mkdir(parents=True, exist_ok=True)
    (clips / "seq-000050.wav").write_bytes(b"\0" * 4096)
    (clips / "index.jsonl").write_text("{}\n", encoding="utf-8")
    ollama = [{"name": "hf.co/tencent/Hy-MT2-7B-GGUF:Q4_K_M", "size": 4509715660}]
    return diskspace.inventory(hf_dir=tmp / "hub", ollama_models=ollama, log_dir=logs,
                               active_asr=("mlx", "large-v3-turbo"),
                               now=datetime.fromtimestamp(NOW))


def _share_on(viewers):
    """同看打开、有人在看时 ViewerHub.state() 的载荷：note 是真的 share_note。
    hub 不真的监听端口，只把「在跑」和人数设进去。"""
    hub = viewer.ViewerHub(None, ports=[8766, 8767], token=FAKE_TOKEN)
    hub._running = True
    hub._viewers = [object()] * viewers
    ip = "192.168.1.23"
    url = hub.url(ip)
    return hub.state(ip_info={"ip": ip, "all": [ip, "10.0.0.8"], "ambiguous": True},
                     qr_rows=qr.rows(qr.encode(url.encode("utf-8"))),
                     ip_changed=("192.168.1.20", ip))


def share_failed():
    """点了「开始同看」没开成（端口都被占着）时的载荷：真的 off_state，系统原话照旧是英文。"""
    return viewer.off_state(port=8766, error="[Errno 48] Address already in use", ports=[8766, 8767])


def share_no_ip():
    """同看开着、没读到局域网地址时的载荷：真的 ViewerHub.state()，没有链接也没有二维码。"""
    hub = viewer.ViewerHub(None, ports=[8766, 8767], token=FAKE_TOKEN)
    hub._running = True
    return hub.state()


def _health(server, dropped):
    """_announce_health 三档：先落后、再追上、最后降级（界面上留下的是降级那一句）。"""
    tel = Telemetry()
    tel.audio_segments_dropped = dropped

    async def steps(p):
        await p._announce_health("lagging", 14.0)
        await p._announce_health("ok", 0.0)
        await p._announce_health("degraded", 75.0)
    return _produce(server, steps, telemetry=tel)


def _clock_gap(server):
    """_check_clock_gap：墙钟走了 30 分钟、单调时钟没走（合盖休眠）。"""
    audit = SimpleNamespace(clock_gap=lambda *a, **k: None)
    sess = {"audit": audit, "clock": (NOW - 1805, 100.0)}

    async def steps(p):
        await p._check_clock_gap(5, now=(NOW, 105.0))
    return _produce(server, steps, audit=audit, _session_state=sess)


def _alert_whys(server, context):
    """_translate_alert 两条「先不翻译」的真实 why：识别积压、强模型被另一条报警占着。
    交回这两条 alert_update：它们也要作为实时消息再发一次——桌面和手机画回放的报警时
    都不看 failed / why（只画「翻译中」），why 只有经 alert_update 才上界面。"""
    backlog = Telemetry()
    backlog.set_backlog(40.0)
    return (_produce(server, lambda p: p._translate_alert([2], context, "es"), telemetry=backlog)
            + _produce(server, lambda p: p._translate_alert([3], context, "es"),
                       _alert_strong_busy=True))


def _stats():
    """服务端照常每 10 秒推一次的统计（真 Telemetry 的 snapshot，各项计数都不为零）。页面 2026-10-15 起
    不再画延迟统计行，留着它是为了确认页面收到这条消息也不出漏翻的中文、不报错。"""
    tel = Telemetry()
    for asr_ms, e2e_ms, seg_ms in ((1100, 2300, 1800), (1300, 2700, 2100), (900, 2000, 1600)):
        tel.record_asr(asr_ms, e2e_ms, seg_ms)
        tel.record_translation(800)
        tel.record_caption_wait(seg_ms + e2e_ms + 800)
    tel.set_backlog(12.0)
    tel.audio_segments_dropped, tel.asr_overruns, tel.translation_jobs_dropped = 3, 1, 2
    tel.asr_queue_depth, tel.translation_queue_depth = 2, 5
    return dict(tel.snapshot(), type="stats")


# ---- 数据（西语 / ASCII，外加 DATA_ZH） ---------------------------------------------------

def _caption(cid, original, src="es", target="en", ts=None):
    """形状同 Pipeline 的 caption 广播：先是「翻译中」，译文由 caption_update 补上。"""
    ts = NOW - 300 + cid * 20 if ts is None else ts
    return {"type": "caption", "id": cid, "ts": ts, "original": original,
            "translated": None, "translate_state": "pending" if src != target else "skipped",
            "src_lang": src, "target_lang": target, "asr_ms": 1100, "e2e_ms": 2300}


def _caption_update(cid, translated, state="ok", target="en", **extra):
    return dict({"type": "caption_update", "id": cid, "translated": translated,
                 "translate_state": state, "target_lang": target, "translate_ms": 800,
                 "quality": 1 if translated else 0}, **extra)


def _captions():
    """上一场留下的一条字幕，再是场次分隔线和这一场各种状态的字幕。桌面只在前面已经有字幕
    卡片时才画分隔线（web/session-divider.js），所以上一场那条不能省。"""
    return [
        _caption(1, "Gracias a todas, nos vemos el lunes", ts=NOW - 3600),
        _caption_update(1, "Thanks everyone, see you on Monday"),
        {"type": "session_break", "ts": NOW - 320, "streamer": STREAMER},
        _caption(2, "Hola chicas, bienvenidas al live de hoy"),
        _caption_update(2, "Hi girls, welcome to today's live", strong=True, strong_state="ok"),
        _caption(3, "Esta crema aclara las manchas en una semana", target="zh-CN"),
        _caption_update(3, CAPTION_ZH, target="zh-CN"),
        _caption(4, "¿Ya vieron el nuevo sérum?"),
        _caption_update(4, "Have you seen the new serum?", strong_state="pending"),
        _caption(5, "Tenemos envío gratis hoy"),
        _caption_update(5, None, state="failed"),
        _caption(6, "Nos vemos mañana a la misma hora"),
        _caption_update(6, None, state="dropped"),
        _caption(7, "Thank you so much for watching", src="en"),
        _caption(8, "Les dejo el enlace abajo"),
        _caption_update(8, "I'll leave you the link below", strong_state="failed"),
        # 「语音识别不确定」角标（默认关；开着时服务端才带 asr_flag）：英文页上卡片里的那句也要扫到
        dict(_caption(10, "Y ya"), asr_flag=["few_words"]),
        _caption_update(10, "And that's it"),
        # 「数字可能不对」角标：原文和译文里的数字对不上时服务端带 numbers_off
        _caption(11, "Quedan 2 cajas"),
        _caption_update(11, "3 boxes left", numbers_off=True),
        _caption(9, "Ahorita les enseño el precio"),   # 停在「翻译中」
    ]


def _comments():
    def comment(cid, user, text):
        return {"type": "comment", "id": cid, "user": user, "text": text, "ts": NOW - 200,
                "translated": None, "state": "pending"}
    return [
        comment("c1", "maria_g", "¿Cuánto cuesta la crema?"),
        {"type": "comment_update", "id": "c1", "translated": "How much is the cream?", "state": "ok"},
        comment("c2", "lupita88", "Ya compré dos"),
        {"type": "comment_update", "id": "c2", "translated": None, "state": "failed"},
        comment("c3", "ana.rz", "¿Envían a Monterrey?"),
        {"type": "comment_source", "backend": "connected", "detail": ""},
    ]


def _alerts(n=3):
    """三档报警（n 大于 3 时按精确、变体、疑似的次序往后补，最坏数据用）。形状同 Pipeline：detector 的命中 + _alert_stamp + _count_alert。"""
    def alert(aid, tier, term, context):
        return {"type": "alert", "alert_id": aid, "term": term, "tier": tier, "matched": term,
                "ts": NOW - 90 + aid * 10, "context": context, "streamer": STREAMER,
                "session": "s1", "ui_clients": 1, "session_total": aid}
    out = [
        alert(1, "exact", "cura", "esta crema cura las manchas en una semana"),
        {"type": "alert_update", "alert_id": 1, "context_zh": CONTEXT_ZH, "failed": False, "why": ""},
        alert(2, "variant", "curan", "estas vitaminas curan todo"),
        alert(3, "fuzzy", "kura", "la crema kura rápido"),
    ]
    tiers = ("exact", "variant", "fuzzy")
    for aid in range(4, n + 1):
        tier = tiers[aid % 3]
        out.append(alert(aid, tier, "cura" + "n" * (aid % 4), "frase de ejemplo número {} que menciona la cura".format(aid)))
    return out


# ---- 组装 --------------------------------------------------------------------------------

def _server(lang, tmp, *, selfcheck_fail=False, free_gb=120, asr=None):
    """待机时的真 CaptionServer：Pipeline.__init__ 与 main.py 放进 config 的那些键。"""
    server = CaptionServer(port=8765)
    server.config.update({
        "version": "9.9.9", "target_lang": "en", "source_lang": "es",
        "room_url": room_url(STREAMER), "alerts_enabled": False,
        "recent_rooms": [{"streamer": s, "url": room_url(s), "at": ""} for s in RECENT],
        "brands": {STREAMER: BRAND_ID},
        "brand_options": [{"id": BRAND_ID, "name": BRAND_ZH}, {"id": "xyz", "name": "Xyz Beauty"}],
        "active_brand": None, "watchlist": {"count": 53, "glossary": 0},
        "engine": _engine(), "disk": {"items": _inventory(tmp), "free": 128 * 1024 ** 3},
        "viewer": viewer.off_state(port=8766, ports=[8766, 8767]),
    })
    server.config.update(i18n.config_info())
    # 场景是一台没带 --ui-lang、系统语言就是界面语言的机器。i18n.use() 按一次性覆盖实现，
    # config_info 会说「被启动参数锁定」「系统语言检测不到」——那是开发和截图时的另一种状态
    server.config.update(ui_lang_setting="system", ui_lang_system=lang, ui_lang_locked=False)
    _produce(server, lambda p: p._publish_selfcheck(_checks(selfcheck_fail, free_gb, asr)))
    return server


def _desktop_messages(server, lang, live=()):
    """照 CaptionServer._ws 的顺序，再接实时消息；按 lang 渲染，冻成普通 JSON 数据。"""
    out = [{"type": "hello", "config": server.config}]
    out += [dict(alert, replay=True) for alert in server.alerts]
    out += replay_payloads(server.history)
    out += [dict(comment, replay=True) for comment in server.comments]
    out += list(live)
    return [i18n.render(msg, lang) for msg in out]


def _phone_messages(server, live=()):
    """照 ViewerHub 的入册：replay_snapshot，再接逐条 filter_payload。要在 i18n.use 里调，
    *_en 派生字段只在 enabled() 时才有。"""
    out = viewer.replay_snapshot(server, viewers=2, share_since=NOW - 900)
    out += [p for p in (viewer.filter_payload(m) for m in live) if p is not None]
    return out


def _plain(data):
    """Bi 与元组冻成普通 JSON 数据：之后改 server 也不会影响已经组好的场景。"""
    return json.loads(json.dumps(data, ensure_ascii=False))


def _scenario(name, page, lang, messages, *, page_lang=None, replies=None, close=None,
              clicks=(), storage=None):
    """一个场景（spec §12.3 第 2 条的形状）。另有两个键：page_lang 是服务器往 <html> 里注入的
    语言（手机本机选了英文、服务端给中文页时两者不同），storage 是开页前预置的 localStorage。"""
    size = {"desktop": DESKTOP, "phone": PHONE, "float": FLOAT}[page]
    measure = {"desktop": DESKTOP_MEASURE, "phone": PHONE_MEASURE, "float": FLOAT_MEASURE}[page]
    return {"name": name, "page": page, "size": list(size),
            "lang": lang, "page_lang": page_lang or lang, "messages": _plain(messages),
            "replies": _plain(replies or {}), "close": close, "clicks": list(clicks),
            "measure": list(measure),
            "storage": dict(storage or {})}


def _disk_reply(server, lang):
    return {"disk_inventory": i18n.render(dict(server.config["disk"], type="disk"), lang)}


def _recap_reply():
    """点开「每场回顾」（#recap-head）时后端回的 recap（web/recap.js 按它画整页）：一场收尾了的、带闪购的概况（虚构的商品名）。
    形状同 app/session_recap.py recap_of；数字是手写的样例，只为让页面把各行和它们的详情都画出来给扫描看。"""
    rounds = [{"round": 1, "sold": 4, "renewals": 1, "restocked": 0, "mid": True, "observed_sec": 240.0,
               "end": "round_changed", "stock_total": 20, "opened_at": "2026-09-28T19:10:00"},
              {"round": 2, "sold": 7, "renewals": 0, "restocked": 2, "mid": False, "observed_sec": 600.0,
               "end": "left_live", "stock_total": 20, "opened_at": "2026-09-28T19:20:00"}]
    recap = {"v": 1, "id": "session-20260928-190000", "started_at": "2026-09-28T19:00:00",
             "ended_at": "2026-09-28T20:00:00", "duration_sec": 3600, "complete": True, "end_reason": "user_stop",
             "heard": {"audio_sec": 3400.0, "span_sec": 3540.0, "pct": 96, "basis": "heard"}, "breaks": 2,
             "captions": 410, "alerts": 0, "comments": 1200,
             "api_usage": {"claude_haiku": {"calls": 412, "in": 52345, "out": 9999},
                           "claude_review": {"calls": 25, "in": 37500, "out": 3000}},
             "flash": {"has_rounds": True, "rounds": 2, "sold": 11, "renewals": 1, "link_changes": 1, "dropped": 0,
                       "products": [{"title": "Calm Gel Mask (Fictional)", "sold": 11, "renewals": 1, "rounds": rounds}]}}
    return {"type": "recap", "asked": "latest", "recap": recap,
            "list": [{"id": recap["id"], "started_at": recap["started_at"], "duration_sec": 3600, "complete": True,
                      "heard_pct": 96, "breaks": 2},
                     {"id": "session-20260927-190000", "started_at": "2026-09-27T19:00:00", "duration_sec": 5400,
                      "complete": False, "heard_pct": None, "breaks": None}]}


def _goods_reply(kind):
    """「商品清单」的回包（app/pipeline_goods.py 发的形状），跟着 _recap_reply 那一场。后端只发代码、数字和从记录里抄的话，
    句子由 web/goods.js 写。商品和原话是虚构的；zh 是当时的译文（数据）。idle 那一份把清单上下的每一句都带出来。"""
    def said(at, quote, **extra):
        return dict({"at": "2026-09-28T" + at, "quote": quote, "line": quote + " mis amores", "zh": CAPTION_ZH}, **extra)
    made = {"made_at": "2026-09-28T20:30:05", "parts": {"done": 3, "total": 4}, "until": "2026-09-28T19:58:41",
            "dropped": 3, "more": 2, "items": [
                said("19:10:07", "miren la crema de luna", name="la crema de luna", more=4,
                     prices=[said("19:10:31", "se las dejo en 35 pesos", price="35 pesos")],
                     offers=[said("19:11:02", "si llevan dos el envío va gratis")],
                     claims=[said("19:12:44", "con pepino y sábila, " + "muy muy suavecita " * 12)]),
                {"name": "el jabón de avena", "at": "2026-09-28T19:20:00", "quote": "el jabón de avena", "line": "el jabón de avena",
                 "zh": None, "more": 0, "prices": [], "offers": [], "claims": []}]}
    reply = {"type": "goods", "asked": "session-20260928-190000", "state": kind, "lines": 1843, "error": None, "progress": None,
             "list": None if kind == "no_key" else made}
    if kind == "failed":
        reply["error"] = {"code": "rate_limited", "http": 429}
    if kind == "working":
        reply["progress"] = {"done": 1, "total": 4}
    return reply


def _home_goods(tmp, kind):
    with i18n.use("en"):
        server = _server("en", tmp)
        sc = _scenario("home-goods-" + kind, "desktop", "en", _desktop_messages(server, "en"),
                       replies=dict(_disk_reply(server, "en"), recap_get=_recap_reply(), goods_get=_goods_reply(kind)),
                       clicks=["#recap-head"])
        sc["measure"] += ["#goods-make", "#goods-status"]
        return sc


def _home_idle(tmp):
    with i18n.use("en"):
        server = _server("en", tmp)
        return _scenario("home-idle", "desktop", "en", _desktop_messages(server, "en"),
                         replies=dict(_disk_reply(server, "en"), recap_get=_recap_reply()),
                         clicks=["#sc-head", "#engine-head", "#watch-head", "#disk-head",
                                 "#lang-head", "#input-help-btn", "#recap-head"])


def _home_zh(tmp):
    """中文首页，待机。只为量顶栏（「字幕译成」标签露着、下拉补了一项 Bahasa Indonesia），不扫漏翻。"""
    with i18n.use("zh"):
        server = _server("zh", tmp)
        server.config["target_lang"] = HOME_ZH_TARGET
        return _scenario("home-zh", "desktop", "zh", _desktop_messages(server, "zh"))


def _home_asr_fetch(tmp, lang):
    """新装机：语音模型还没下载。首页输入框下面那一行（#asr-model-hint）出现，自检「语音识别」一行带着「下载」
    （自检这一行不点开：扫描连藏着的元素也扫）。中文那份只量版面、出截图，不扫漏翻。"""
    with i18n.use(lang):
        server = _server(lang, tmp, asr=_asr_missing_row())
        name = "home-asr-fetch" + ("" if lang == "en" else "-" + lang)
        sc = _scenario(name, "desktop", lang, _desktop_messages(server, lang))
        sc["measure"] += list(ASR_HINT_MEASURE)
        return sc


def _home_selfcheck_fail(tmp):
    """fail + warn（自检失败时整块自动展开，不再点）+ 自检提示条 + 引擎回退 + 有更新 +
    连不上更新服务器 + 磁盘展开、勾选日志项、点删除（确认框被替身记下）。"""
    with i18n.use("en"):
        server = _server("en", tmp, selfcheck_fail=True, free_gb=4)
        _, note = restore_engine(None, "deepl", key_lookup=lambda env: "")
        stale, reason = update_check_note({"update_check_error": {
            "since": NOW - 20 * 86400, "at": NOW, "status_or_exc": "HTTP 503"}})
        server.config.update(engine=_engine(note), update_check={"note": stale, "detail": reason},
                             update={"version": "v9.9.10", "notes": "", "url": RELEASES_URL,
                                     "can_auto": True})
        return _scenario("home-selfcheck-fail", "desktop", "en", _desktop_messages(server, "en"),
                         replies=_disk_reply(server, "en"),
                         clicks=["#engine-head", "#watch-head", "#disk-head",
                                 '#disk-list input[value="logs:old"]', "#disk-delete"])


# 最坏数据（新界面的状态条最挤的样子）：24 个字符的账号、两位数的人数和条数、最长的品牌名、报警和闪购都在要处理的状态、
# 浮窗开着、目标语言是下拉最宽的那一种、已播时长两位数小时。账号、品牌是虚构的
WORST_HANDLE = "demo_luna_lumaflor_store"
WORST_BRAND = {"en": "Lumaflor Botanical Skincare Flagship Store Official Authorized Dealer",
               "zh": "艾可美天然护肤旗舰店官方授权全国连锁母婴专营店"}
WORST_VIEWERS = 12
WORST_ALERTS = 11
WORST_STOPPED = 14
WORST_HOURS = 38
BASE_SECONDS = 4521                    # 平常数据：已播 01:15:21


def flash_state_many(n_stopped):
    """flash_state() 的状态里再补商品，凑成 n_stopped 个「已停止」（小格上写「已停止 14」），别的不动。"""
    state = flash_state()
    stopped = [p for p in state["products"] if p["state"] == "stopped"]
    have = len(stopped)
    for i in range(n_stopped - have):
        clone = copy.deepcopy(stopped[0])
        for key in ("id", "product_id"):
            if key in clone:
                clone[key] = "{}-x{:02d}".format(clone[key], i)
        clone["title"] = "Fictional Extra {:02d}".format(i)
        state["products"].append(clone)
    state["products_total"] = len(state["products"])
    state["stuck_count"] = n_stopped
    return state


def _live_server(lang, tmp, variant=None):
    """直播中：主播 + 品牌 + 报警开 + 2 人在看 + 各种状态的字幕 + 场次分隔线 + 弹幕 +
    三档报警带 why + 时钟间隙提示条。返回 (server, 不进缓存的实时消息)。
    variant："base" = 新界面的平常数据（已播时长、浮窗、闪购都有）；"worst" = 最坏数据（WORST_*）；None = 原来的 live-full。"""
    worst = variant == "worst"
    server = _server(lang, tmp)
    brand = {"id": BRAND_ID, "name": WORST_BRAND[lang] if worst else BRAND_ZH}
    server.config.update(alerts_enabled=True, active_brand=brand,
                         alerts_session={"session": "s1", "streamer": STREAMER, "total": WORST_ALERTS if worst else 3},
                         viewer=_share_on(WORST_VIEWERS if worst else 2))
    if variant:
        server.config["session_started_at"] = time.time() - (WORST_HOURS * 3600 + 3725 if worst else BASE_SECONDS)
        server.config["float_window"] = {"available": True, "open": worst}
        server.config["flash_sale"] = flash_state_many(WORST_STOPPED) if worst else flash_state()
    if worst:
        server.config.update(room_url=room_url(WORST_HANDLE), brands={WORST_HANDLE: BRAND_ID}, target_lang=EXTRA_TARGET)
    _feed(server, [{"type": "status", "state": "live", "detail": ""}])
    _feed(server, _captions() + _comments() + _alerts(WORST_ALERTS if worst else 3))
    whys = _alert_whys(server, "estas vitaminas curan todo")
    _clock_gap(server)
    live = whys + _health(server, dropped=3) + [_stats()]
    return server, live


def _bad_session(mono_now, *, audio_until=None):
    """拉流断断续续的那一场的观察状态（app/stream_watch.py）：开播 5 分钟，只有头一段有声，断了 7 次。"""
    from app.stream_watch import StreamWatch

    watch = StreamWatch(60.0, mono=lambda: mono_now, wall=lambda: NOW)
    watch.first_spawn = (mono_now - 300.0, NOW - 300.0)
    if audio_until is not None:
        t = mono_now - 300.0
        while t < audio_until:
            watch.note_audio(1.0, t, NOW - (mono_now - t))
            t += 1.0
        watch.cov_start = mono_now - 300.0
    return {"watch": watch, "audit": None, "break_no": 7}


def _coverage_notice(server):
    """_check_coverage：近 5 分钟只收到三成，连续两次低于报警线 → session:audio_rate。"""
    sess = _bad_session(2000.0, audio_until=1790.0)

    async def steps(p):
        await p._check_coverage(sess, 1995.0)
        await p._check_coverage(sess, 2000.0)
    return _produce(server, steps)


def _live_bad(tmp):
    """断断续续的一场：直播中、有字幕，页面顶部是时钟跳变和覆盖率两条持续提示，底部大字幕的元信息行
    挂着覆盖率角标（stats 里的数字，字在 web/live-ui.js）。"""
    with i18n.use("en"):
        server = _server("en", tmp)
        _feed(server, [{"type": "status", "state": "live", "detail": ""}])
        _feed(server, _captions())
        _clock_gap(server)
        _coverage_notice(server)
        stats = dict(_stats(), coverage_pct=31, coverage_window_min=5, coverage_low=True, breaks=7)
        live = [_caption(30, "Les dejo el enlace abajo", ts=NOW - 5), _caption_update(30, None, state="failed"),
                stats]
        return _scenario("live-bad", "desktop", "en", _desktop_messages(server, "en", live))


def _reconnect_no_audio(tmp):
    """重连中：V2 查询次数到了上限、改用原来的流地址那一句状态（_reconnect_text），加上
    「已 N 分钟没收到直播音频」（_check_no_audio）。"""
    from app.reconnect_policy import Plan, V2Policy

    with i18n.use("en"):
        server = _server("en", tmp)
        sess = _bad_session(2000.0)
        sess["policy"] = V2Policy(False, clock=lambda: 2000.0)
        holder = {}

        async def steps(p):
            await p._check_no_audio(sess, 2000.0, NOW)
            holder["text"] = p._reconnect_text(sess, sess["policy"],
                                               Plan(8, "reuse_failed_capped", next_lookup_sec=140.0))
        _produce(server, steps)
        _feed(server, [{"type": "status", "state": "connecting", "detail": holder["text"]}])
        return _scenario("reconnect-no-audio", "desktop", "en", _desktop_messages(server, "en"))


def _live_full(tmp, lang):
    with i18n.use(lang):
        server, live = _live_server(lang, tmp)
        name = "live-full" if lang == "en" else CONTROL_ZH
        return _scenario(name, "desktop", lang, _desktop_messages(server, lang, live),
                         clicks=["#share-btn", "#share-rotate", "#switch-btn",
                                 "#switch-recent-list .recent-chip:not([disabled])"])


def _status_only(tmp, name, state, detail="", close=None):
    with i18n.use("en"):
        server = _server("en", tmp)
        _feed(server, [{"type": "status", "state": state, "detail": detail}])
        return _scenario(name, "desktop", "en", _desktop_messages(server, "en"), close=close)


# ---- 弹幕留意（Comment Review） -----------------------------------------------------------
# 后端只发代码（类别、琥珀理由、模型意见、状态），界面文字由 web/guard.js 按代码写，所以这里没有任何
# 要上界面的中文或英文，只有数据：昵称、账号（19 位，超过 2^53）、西语弹幕。形状同 app/pipeline_guard.py。

GUARD_UID = "7234567890123456789"
GUARD_STATE = {"enabled": True, "backend": "none", "status": "rules", "since": NOW, "trip": None,
               "rules": {"count": 510, "warnings": 2}, "n_marked": 3, "unreviewed": 0, "weak": False,
               "streamer": STREAMER}


def _guard_comments():
    """弹幕栏里的几种行：普通、红条（带模型给的证据）、琥珀（各种理由）、关注的人、多账号同句
    （后者是旧数据的形状：后端 2026-10-14 起不再发，页面还要认得它，所以场景留着）。"""
    def comment(cid, user, text, uid, handle, guard=None, offset=0):
        msg = {"type": "comment", "id": cid, "user": user, "text": text, "ts": NOW - 200 + offset,
               "translated": None, "state": "pending", "uid": uid, "uid_ok": True, "handle": handle}
        if guard:
            msg["guard"] = guard
        return msg

    def red(cat, ev, why, **extra):
        return dict({"lvl": "alert", "amb": None, "cats": [cat], "sub": cat, "tier": "red", "src": "rule",
                     "rv": None, "ev": ev, "why": why}, **extra)

    def amber(cat, amb, ev, **extra):
        return dict({"lvl": "amber", "amb": amb, "cats": [cat], "sub": "assert", "tier": "red", "src": "rule",
                     "rv": None, "ev": ev, "why": []}, **extra)

    return [
        comment("g1", "maria_g", "¿Cuánto cuesta el sérum?", "7100000000000000011", "maria_g"),
        {"type": "comment_update", "id": "g1", "translated": "How much is the serum?", "state": "ok"},
        comment("g2", "rival_demo", "no compren, es una estafa, denuncien este live", GUARD_UID, "rival_demo",
                red("accuse_call", "g-ev1", ["accuse/call:no compren"], evidence="no compren", rv="agree"), 20),
        {"type": "comment_update", "id": "g2", "translated": "Don't buy, it's a scam, report this live", "state": "ok"},
        comment("g3", "lupita88", "es falso", "7100000000000000013", "lupita88",
                amber("accuse_claim", "maybe_question", "g-ev2"), 40),
        {"type": "comment_update", "id": "g3", "translated": "It's fake", "state": "ok"},
        comment("g4", "pedro_demo", "mira https://ejemplo.example.com/pedro", "7100000000000000014", "pedro_demo",
                red("promo_link", "g-ev3", ["promo/link"]), 60),
        comment("g5", "sofia_ventas", "me llegó roto y nadie contesta", "7100000000000000015", "sofia_ventas",
                amber("accuse_claim", "grievance", "g-ev4", rv="neutral"), 80),
        comment("g6", "rival_demo", "ya les dije lo que pienso", GUARD_UID, "rival_demo", None, 100),
        {"type": "comment_update", "id": "g6", "translated": "I already told you what I think", "state": "ok"},
        comment("g7", "cuenta_e", "quiero uno ya mismo luna", "7100000000000000025", "cuenta_e",
                amber("flood_brigade", "brigade", "g-ev5"), 120),
    ]


def _guard_events():
    """聚合后的事件（config.guard_events 里的样子）：红条、琥珀的几种理由、多账号同句。"""
    def ev(eid, cat, lvl, ts, sample_cid, user, text, uid, **extra):
        return dict({"type": "guard_event", "ev": dict({
            "id": eid, "kind": "comment", "cat": cat, "lvl": lvl, "amb": None, "n": 1, "accounts": [],
            "window_sec": 60, "first_ts": ts, "ts": ts, "rv": None,
            "sample": {"cid": sample_cid, "user": user, "text": text, "uid": uid, "uid_src": "id", "handle": user}},
            **extra)})
    accounts = [{"user": "cuenta_" + c, "uid": "71000000000000000" + str(i)} for i, c in enumerate("abcde")]
    return [
        ev("g-ev1", "accuse_call", "alert", NOW - 180, "g2", "rival_demo", "no compren, es una estafa, denuncien este live",
           GUARD_UID, rv="agree"),
        ev("g-ev2", "accuse_claim", "amber", NOW - 160, "g3", "lupita88", "es falso", "7100000000000000013",
           amb="maybe_question"),
        ev("g-ev3", "promo_link", "alert", NOW - 140, "g4", "pedro_demo", "mira https://ejemplo.example.com/pedro",
           "7100000000000000014"),
        ev("g-ev4", "accuse_claim", "amber", NOW - 120, "g5", "sofia_ventas", "me llegó roto y nadie contesta",
           "7100000000000000015", amb="grievance", rv="neutral"),
        ev("g-ev5", "flood_brigade", "amber", NOW - 100, "g7", "cuenta_e", "quiero uno ya mismo luna",
           "7100000000000000025", kind="brigade", amb="brigade", n=5, window_sec=20, accounts=accounts),
    ]


def _guard_marked():
    """关注名单：一个自动加入的、一个手动加入的、一个只有 handle 的。"""
    def entry(keys, nick, handle, by, cat, seen):
        return {"type": "guard_mark", "key": keys[0], "entry": {
            "keys": keys, "nick": nick, "handle": handle, "aka": [], "by": by, "cat": cat,
            "first": NOW - 86400, "last_seen": seen, "hits": 3}}
    return [
        entry([GUARD_UID, "s:MS4wLjAB", "h:rival_demo"], "rival_demo", "rival_demo", "auto", "accuse_call", NOW - 90),
        entry(["7100000000000000013"], "lupita88", "lupita88", "manual", None, NOW - 3 * 86400),
        entry(["h:tienda_rival"], "Tienda Rival", "tienda_rival", "manual", None, NOW - 7200),
    ]


def _guard_marked_more():
    """live-guard-marked 里再多几个手动加入的：关注名单要多到在 1000×600 的列表区里滚（弹幕格上面的子行不占位以后，列表区高了 8px，
    只有那三个刚好放得下，「内容应该多到要滚动」就不成立了）。"""
    return [{"type": "guard_mark", "key": "h:extra_demo_{}".format(i), "entry": {
        "keys": ["h:extra_demo_{}".format(i)], "nick": "Extra Demo {}".format(i), "handle": "extra_demo_{}".format(i), "aka": [], "by": "manual",
        "cat": None, "first": NOW - 86400, "last_seen": NOW - 3600 * (i + 2), "hits": 1}} for i in range(1, 4)]


def _guard_scenario(tmp, lang, name, *, live, state=None, clicks=()):
    """live=False：待机的首页（弹幕留意卡片展开）；live=True：直播中，弹幕栏有几种标记、顶部条弹出。
    guard_* 的缓存经真的 CaptionServer.broadcast 进 config 和弹幕缓存，同真实连接的 hello 一致。"""
    with i18n.use(lang):
        server = _server(lang, tmp)
        server.config["guard_state"] = dict(GUARD_STATE, **(state or {}))
        if not live:
            _feed(server, _guard_marked())
            sc_name = name + ("" if lang == "en" else "-zh")
            return _scenario(sc_name, "desktop", lang, _desktop_messages(server, lang), clicks=clicks,
                             replies=_disk_reply(server, lang))
        server.config.update(alerts_enabled=True, alerts_session={"session": "s1", "streamer": STREAMER, "total": 0})
        _feed(server, [{"type": "status", "state": "live", "detail": ""}])
        _feed(server, _captions() + _guard_marked() + (_guard_marked_more() if name == "live-guard-marked" else []) + _guard_events() + _guard_comments())
        # 实时消息（不进缓存）：一条新事件和一条关注的人的发言，时刻在页面的真实时钟之后，顶部条才会弹出
        fresh = [
            {"type": "guard_event", "ev": {"id": "g-ev6", "kind": "flood", "cat": "flood_user", "lvl": "alert", "amb": None,
                                          "n": 7, "accounts": [], "window_sec": 10, "first_ts": FUTURE, "ts": FUTURE,
                                          "rv": None, "sample": {"cid": "g8", "user": "spam_demo", "text": "oferta oferta oferta",
                                                                 "uid": "7100000000000000031", "uid_src": "id",
                                                                 "handle": "spam_demo"}}},
            {"type": "comment", "id": "g8", "user": "rival_demo", "text": "otra vez yo", "ts": FUTURE, "translated": None,
             "state": "pending", "uid": GUARD_UID, "uid_ok": True, "handle": "rival_demo"},
            {"type": "comment_update", "id": "g8", "translated": "Me again", "state": "ok"},
        ]
        sc_name = name + ("" if lang == "en" else "-zh")
        sc = _scenario(sc_name, "desktop", lang, _desktop_messages(server, lang, fresh), clicks=clicks)
        sc["measure"] = list(DESKTOP_MEASURE + GUARD_MEASURE)
        sc["size"] = [1000, 600]        # 矮窗口：「留意」页里的名单、事件多到要在列表区里滚
        return sc


def _guard_scenarios(tmp):
    out = []
    for lang in ("en", "zh"):
        out.append(_guard_scenario(tmp, lang, "home-guard", live=False, clicks=["#guard-head"],
                                   state={"backend": "claude", "status": "no_sdk"}))
        out.append(_guard_scenario(tmp, lang, "live-guard", live=True, clicks=["#comment-tab-review"]))
        out.append(_guard_scenario(tmp, lang, "live-guard-marked", live=True, clicks=["#comment-tab-review", "#guard-tab-marked"]))
        out.append(_guard_scenario(tmp, lang, "live-guard-tripped", live=True, clicks=["#comment-tab-review"],
                                   state={"backend": "claude", "status": "tripped", "lag_sec": 14, "unreviewed": 6}))
    return out


def _phone(tmp):
    """手机四个场景。phone-live：每条后端文字都带 text_en / why_en，最后一条 status 是 ended。"""
    with i18n.use("en"):
        server, live = _live_server("en", tmp)
        ended = {"type": "status", "state": "ended", "detail": ""}
        messages = _phone_messages(server, live + [ended])
    denied = [{"type": "viewer_denied", "reason": "token"}]
    full = [{"type": "viewer_denied", "reason": "full"}]
    return [
        _scenario("phone-live", "phone", "en", messages),
        _scenario("phone-denied", "phone", "en", denied, close={"code": 4401}),
        _scenario("phone-full", "phone", "en", full, close={"code": 4429}),
        # 服务端按 Accept-Language 给的是中文页，这台手机自己选过英文：页面必须是英文，首帧不闪中文
        _scenario("phone-local-en", "phone", "en", messages, page_lang="zh",
                  storage={"tlt.viewer.lang": "en"}),
    ]


def _float(tmp):
    """浮窗页：消息照真实连接的样子——/ws?role=float 的 hello（只带浮窗用得上的键）、短回放（最后几条字幕和弹幕，
    没有报警）、再接不进缓存的实时消息：一条中文昵称、中文译文的弹幕（数据，必须落在数据区里），
    和最后一条没译成的字幕（角标才会画出来）。回放由真的 CaptionServer.replay_messages("float") 给出。"""
    with i18n.use("en"):
        server = CaptionServer(port=8765)
        server.config.update(caption_size=40, target_lang="en", guard_state=dict(GUARD_STATE))
        _feed(server, [{"type": "status", "state": "live", "detail": ""}])
        _feed(server, _captions() + _guard_marked() + _guard_comments() + _alerts())
        live = [
            {"type": "comment", "id": "gz", "user": "小明", "text": "Ya compré dos", "ts": NOW - 100,
             "translated": None, "state": "pending"},
            {"type": "comment_update", "id": "gz", "translated": CAPTION_ZH, "state": "ok"},
            _caption(20, "Nos vemos mañana a la misma hora", ts=NOW - 90),
            _caption_update(20, None, state="failed", refused=True),
        ]
        out = [{"type": "hello", "config": server._float_config(server.config)}]
        out += server.replay_messages("float")
        out += live
        return _scenario("float-live", "float", "en", [i18n.render(m, "en") for m in out])


def with_float_button(scenario, name):
    """同一个直播中场景，加上桌面应用窗口模式才有的 config.float_window：顶栏多出「浮窗」按钮。
    live-full 不带它——浏览器模式和 README 截图里没有这颗按钮；窗口模式的顶栏宽度另外用这个场景量。"""
    out = copy.deepcopy(scenario)
    out["name"] = name
    out["messages"][0]["config"]["float_window"] = {"available": True, "open": False}
    return out


# 闪购助手的状态（hello 的 config.flash_sale）：接口契约的虚构样例 running（tests/fixtures/flash_sale/running.json，
# 闪购助手 /status 原样的回话）经生产代码 flash_sale.StatusTracker 规整成推给页面的形状——同一个 tracker 先在单调时钟
# 0 秒、再在 STUCK_SEC 秒各喂一次，已停止的那个商品就成了卡住的（attention 是 stuck），和直播中真实的样子一样。
# 后端只发代码、数字和闪购助手的原话，没有要上界面的文字，文案由页面的 flash.js 按代码写。
# 样例里有一个卡住的商品和一条没看过的 ❌ 记录：按钮是变色的那个样子（橙点绝对定位、不占宽度）。记录正文里有中文
# （闪购助手写的），落在 class i18n-data 里；商品标题是英文。时间整体平移到页面打开时的「现在」之后，倒计时看起来才像真的
FLASH_FIXTURE = Path(__file__).resolve().parent.parent / "fixtures" / "flash_sale" / "running.json"
FLASH_ZH_ALERT = "📦 Calm Gel Mask x4 (Fictional): 1 个规格库存不足 5,按可用库存填"   # 样例里一条带中文的记录正文（数据）


def flash_state(now_ms=None):
    return _flash_tracked(json.loads(FLASH_FIXTURE.read_text(encoding="utf-8")), now_ms)


def _flash_tracked(doc, now_ms=None, stale=False):
    """doc（闪购助手 /status 原样的回话）经 flash_sale.StatusTracker 规整：0 秒、60 秒各喂一次。stale：updated_at 停在
    60 秒那一刻，再过 STALE_SEC 多一秒又喂一次，就成了陈旧（page=error 时闪购助手不刷新 updated_at，契约）。"""
    updated = flash_sale.parse_iso(doc["updated_at"])
    tracker = flash_sale.StatusTracker()
    tracker.update("ok", copy.deepcopy(doc), 0.0)
    # 60 秒后闪购助手早已刷新过 updated_at（每 2 秒一次）：照样盖一个新时刻，不然同一个值停了 60 秒就成了陈旧
    later = copy.deepcopy(doc)
    later["updated_at"] = datetime.fromtimestamp(updated + flash_sale.STUCK_SEC, timezone.utc).strftime(
        "%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
    state = tracker.update("ok", later, float(flash_sale.STUCK_SEC))
    if stale:
        state = tracker.update("ok", copy.deepcopy(later), float(flash_sale.STUCK_SEC + flash_sale.STALE_SEC + 1))
    shift = int(now_ms if now_ms is not None else time.time() * 1000) + 10 * 60 * 1000 - int(round(updated * 1000))
    for product in state["products"]:
        for key in ("ends_ms", "next_ms"):
            if product[key] is not None:
                product[key] += shift
    for alert in state["alerts"]:
        alert["at_ms"] += shift
    if state["updated_ms"] is not None:
        state["updated_ms"] += shift
    return state


# flash-ctl-* 的闪购助手：带控制接口的版本（契约「控制(0.8.0 起)」），而且报得出 next_to_pin（0.9.2 起）；
# old 那一份是 0.8.0 以前的
FLASH_CTL_VERSION = "0.9.2"
FLASH_CTL_OLD_VERSION = "0.7.3"
# skip 那一份：商品 product_id 的末两位 → (卡片序号, 不续开的原因, 换成的 state)。契约 0.8.2 的五个原因代码、0.9.2 的
# next_to_pin（1 号位正下方那个）各一个，外加一个认不出的（页面原样显示）；两个没有序号（同一档里排最后）。
# 已停止的那个标了 no_stock，就不算卡住。slot_1 和 next_to_pin 同时出现是 0.9.2 的样子（有置顶时两个都留）；0.9.2.1 起
# 有置顶时不再报 slot_1（那个样子在 tests/fixtures/flash_sale/shared-rules.json 的 waiting_renewal 里，这里不加）
FLASH_CTL_SKIP = {
    "04": (1, "slot_1", None), "01": (2, "next_to_pin", None), "03": (3, "no_stock", None),
    "08": (4, "max_renewals", None),
    "02": (5, None, None), "06": (6, "auto_start_off", "pending"), "07": (None, "no_position", None),
    "09": (None, None, None), "05": (9, "brand_new_reason", None),
}
# rejected 那一份：hello 之后到的一条结果（闪购助手 409 busy：刚点了开始不到 20 秒，契约）
FLASH_CTL_REJECT = {"type": "flash_control_result", "action": "start", "ok": False, "error": "busy"}


def flash_ctl_state(kind, now_ms=None):
    """flash-ctl-<kind> 的 config.flash_sale：契约样例 running.json 改几个闪购助手会报的代码（版本、running、
    paused_reason、stop_pending、page、商品的 position / skip），经 StatusTracker 规整；控制进度照 app/pipeline_flash.py
    _flash_compose 叠上去，attention 用 flash_sale.attention 重算。不手写界面上的任何一句。gated 的状态同 running
    （差别只在 hello 里没有开闸那个键，见 flash_ctl_scenario）；queued 的状态同 idle，只多一个 stop_pending: true"""
    if kind == "unreachable":
        return flash_sale.empty_state("unreachable")      # 连不上：商品和记录清空（生产代码的形状），文字按钮「打开」露出
    doc = json.loads(FLASH_FIXTURE.read_text(encoding="utf-8"))
    doc["app_version"] = FLASH_CTL_OLD_VERSION if kind == "old" else FLASH_CTL_VERSION
    # 样例里那条 ❌ 记录是「没看过的问题记录」：它会让标题行变成「需处理」（打开浮层那一刻的还算新的），
    # 这几份要看的是那几行本身，去掉它（带中文的那条数据记录留着，照样查数据区）
    doc["alerts"] = [a for a in doc["alerts"] if a["level"] != "error" and not a["text"].lstrip().startswith("❌")]
    control = None
    if kind in ("idle", "armed", "rejected", "old", "queued"):
        doc.update(running=False, paused_reason="not_started")
        if kind == "queued":
            doc["stop_pending"] = True      # 闪购助手收下了停止、还没送到页面（/status 的这个键 0.10 起才有）
    elif kind == "paused":
        doc["paused_reason"] = "user_interaction"
    elif kind == "awaiting":
        doc["paused_reason"] = "awaiting_approval"
    elif kind == "approve":
        doc["approvals_pending"] = 2
        # 截止：现在往后 2 小时（本机时区、到秒），不手写日期
        doc["cutoff_at"] = datetime.fromtimestamp(
            (now_ms if now_ms is not None else time.time() * 1000) / 1000 + 2 * 3600).astimezone().isoformat(timespec="seconds")
        # 样例里已停、已勾选、没有 skip 的那个商品会被算成「卡住」，会多出「已停止的商品」一行；标成用户自己结束的就不会
        for product in doc["products"]:
            if product["state"] == "stopped":
                product["state"] = "ended_by_user"
    elif kind == "starting":
        # 开始被接受以后闪购助手先刷新页面：这时 page=error、updated_at 停下（15 秒后陈旧）、还没开始运行
        doc.update(running=False, paused_reason=None, page="error")
        control = {"action": "start", "phase": "waiting"}
    elif kind == "skip":
        for product in doc["products"]:
            position, skip, state = FLASH_CTL_SKIP[product["product_id"][-2:]]
            product.update(position=position, skip=skip)
            if state:
                product["state"] = state
    state = _flash_tracked(doc, now_ms, stale=kind == "starting")
    if control is not None:
        state = dict(state, control=control)
        state["attention"] = flash_sale.attention(state)
    return state


def flash_ctl_scenario(base, kind, state):
    """同一个直播中场景（英文 live-float、中文满编 live-float-zh），hello 里换上 flash-ctl-<kind> 的 config.flash_sale
    （gated 以外再加开闸的 flash_start_enabled: true），
    只点开闪购浮层（armed 再点一下「开始」），窗口是默认的 1000px，另量浮层和顶部那一排。rejected 在回放之后多一条
    flash_control_result。名字：flash-ctl-<kind>，中文页加 -zh"""
    out = copy.deepcopy(base)
    out["name"] = "flash-ctl-" + kind + ("-zh" if base["lang"] == "zh" else "")
    out["messages"][0]["config"]["flash_sale"] = copy.deepcopy(state)
    if kind != "gated":
        out["messages"][0]["config"].update(FLASH_CTL_OPEN)
    if kind == "rejected":
        out["messages"].append(dict(FLASH_CTL_REJECT))
    out["clicks"] = ["#flash-btn"] + (["#flash-start"] if kind == "armed" else [])
    out["size"] = list(FLASH_CTL_SIZE)
    out["measure"] = list(DESKTOP_MEASURE + FLASH_CTL_MEASURE)
    return out


def with_flash_button(scenario, name, state):
    """同一个场景，hello 里加上装了闪购助手才有的 config.flash_sale：顶栏多出「闪购」按钮。
    点击先点开闪购浮层（浮层里的字收到消息就画好了，扫描照样扫得到），再照原场景的顺序点；
    直播中的场景最后停在换主播面板开着（#switch-confirm 要量），闪购浮层被互斥关掉。"""
    out = copy.deepcopy(scenario)
    out["name"] = name
    out["messages"][0]["config"]["flash_sale"] = copy.deepcopy(state)
    out["clicks"] = ["#flash-btn"] + list(scenario["clicks"])
    return out


def with_target_hint(scenario, name, target, pick):
    """同一个直播中场景，窗口 HINT_WIDTH 宽，当前目标换成 target；开页后只做一件事：在「字幕译成」里选 pick
    （另一种界面语言）。原场景的点击（同看、换主播）不做：那几个浮层和这个提示互斥，开着别的就量不到它。
    提示 8 秒后才自己收起，扫描在约 2.5 秒时取，还开着。"""
    out = copy.deepcopy(scenario)
    out["name"] = name
    out["size"] = [HINT_WIDTH, scenario["size"][1]]
    out["messages"][0]["config"]["target_lang"] = target
    out["clicks"] = [{"select": "#target-lang", "value": pick}]
    return out


def resized(scenario, width, height=None):
    """同一个场景换一个窗口大小：live-full@1100 这样命名。"""
    out = copy.deepcopy(scenario)
    out["name"] = "{}@{}x{}".format(scenario["name"], width, height or scenario["size"][1])
    out["size"] = [width, height or scenario["size"][1]]
    return out


def build(tmp):
    """全部场景：{名字: 场景}。tmp 是一个空的临时目录（磁盘盘点要在里面造文件）。"""
    tmp = Path(tmp)
    scenarios = [_home_idle(tmp), _home_zh(tmp), _home_selfcheck_fail(tmp), _live_full(tmp, "en"),
                 _home_asr_fetch(tmp, "en"), _home_asr_fetch(tmp, "zh"),
                 _status_only(tmp, "connecting", "connecting"),
                 # 先收到 hello，随即断开：离线横幅。页面每次重连都会再走一遍
                 _status_only(tmp, "offline", "idle", close={"code": 1006}),
                 _status_only(tmp, "error-4003110", "error", browser_only_message(3, login={
                     "safari": browser_login.BLOCKED, "chrome": browser_login.NOT_LOGGED_IN})),
                 _live_full(tmp, "zh"), _live_bad(tmp), _reconnect_no_audio(tmp)]
    scenarios += _guard_scenarios(tmp) + _phone(tmp) + [_float(tmp)]
    scenarios += [_home_goods(tmp, kind) for kind in GOODS_KINDS]
    out = {sc["name"]: sc for sc in scenarios}
    flash = flash_state()
    out["live-float"] = with_float_button(out["live-full"], "live-float")
    out["live-flash"] = with_flash_button(out["live-float"], "live-flash", flash)
    out["home-flash"] = with_flash_button(out["home-idle"], "home-flash", flash)
    out["home-flash-zh"] = with_flash_button(out["home-zh"], "home-flash-zh", flash)
    for base in HOME_BASES:
        for width, height in SIZES:
            sc = resized(out[base], width, height)
            out[sc["name"]] = sc
    out["live-float-zh"] = with_float_button(out[CONTROL_ZH], "live-float-zh")
    # 闪购浮层顶部那一排：英文页和中文满编的直播画面各一份
    for kind in FLASH_CTL_KINDS:
        state = flash_ctl_state(kind)
        for base in ("live-float", "live-float-zh"):
            sc = flash_ctl_scenario(out[base], kind, state)
            out[sc["name"]] = sc
            if kind == "unreachable":
                small = copy.deepcopy(sc)
                small["name"] = "flash-ctl-unreachable@420x480" + ("-zh" if base.endswith("-zh") else "")
                small["size"] = [420, 480]
                out[small["name"]] = small
    for name, (base, target, pick) in HINTS.items():
        out[name] = with_target_hint(out[base], name, target, pick)
    from tests.i18n_dom import home_scenarios, layout_scenarios
    out.update(layout_scenarios.build(tmp))
    out.update(home_scenarios.build(tmp))
    return out
