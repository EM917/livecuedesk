"""文字对比度（专家审查 V1、V2）：直接读 web/style.css 和 web/viewer.css 的令牌，按 WCAG 2.x 的相对亮度公式算。

- V1：出错的持续提示条、检测降级条是白字红底。深色模式下以前直接用 --fail #ff6961（那是给红字用的亮红），
  白字只有 2.82:1；改成专门的 --fail-bar（深色 #b3000f，7.18:1），浅色仍是 #d70015，外观不变。
- V2：手机页的正文（断线时的「状态未知」、隐藏报警的说明、时间戳、「翻译中…」、弹幕原文、「仅查看」、提示音说明）
  以前用 --label-3（只给占位符/装饰的那一档，浅色约 2:1、深色约 3:1），改成 --label-2。
  手机页换成新界面（设计 v1）以后令牌跟着设计改名：--label-2 → --text-2，--label-3 → --text-3（只给禁用态），
  红底白字的两条（V1）没有了，换成 --surface 底、正文色字、开头一颗灯的提示行。门槛不降。

半透明的字色先按 alpha 叠到它实际所在的底色上再算（底色也从样式表里读：顶栏、底栏、报警卡片各有各的底）。
不起浏览器、不 import main.py。真页面上的计算色在 PR 的无头 Chrome 对照里量过。
"""
import re
from pathlib import Path

import pytest

WEB_DIR = Path(__file__).resolve().parent.parent / "web"
DARK = "prefers-color-scheme: dark"


# ---- 样式表 -----------------------------------------------------------------------------------

def parse_rules(css):
    """[(选择器列表, {属性: 值}, 外面包着的 @ 规则前导)]。只认这两份样式表用到的写法：规则不嵌套，
    @media 里面是普通规则；@keyframes 整块跳过。"""
    text = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    out, stack, prelude, i = [], [], "", 0
    while i < len(text):
        ch = text[i]
        if ch == "{":
            head = " ".join(prelude.split())
            prelude = ""
            if head.startswith("@keyframes"):
                depth, i = 1, i + 1
                while depth:
                    depth += {"{": 1, "}": -1}.get(text[i], 0)
                    i += 1
                continue
            if head.startswith("@"):
                stack.append(head)
                i += 1
                continue
            end = text.index("}", i)
            decls = {}
            for part in text[i + 1:end].split(";"):
                if ":" in part:
                    key, value = part.split(":", 1)
                    decls[key.strip()] = " ".join(value.split())
            out.append(([s.strip() for s in head.split(",")], decls, " ".join(stack)))
            i = end + 1
            continue
        if ch == "}":
            if stack:
                stack.pop()
            prelude = ""
        else:
            prelude += ch
        i += 1
    return out


def read(name):
    return (WEB_DIR / name).read_text(encoding="utf-8")


RULES = {name: parse_rules(read(name)) for name in ("style.css", "viewer.css")}


def decls(sheet, selector):
    """顶层（不在 @media 里）选择器列表里含这一项的规则，声明合起来（后写的盖先写的）。"""
    merged = {}
    for sels, body, at in RULES[sheet]:
        if not at and selector in sels:
            merged.update(body)
    return merged


def tokens(sheet, dark):
    """:root 里的令牌；深色时再用 @media (prefers-color-scheme: dark) 里的 :root 盖一遍。"""
    out = {}
    for sels, body, at in RULES[sheet]:
        if sels == [":root"] and (not at or (dark and DARK in at)):
            out.update({k: v for k, v in body.items() if k.startswith("--")})
    return out


# ---- 颜色 ---------------------------------------------------------------------------------------

def resolve(value, toks):
    """把 var(--x) 换成令牌的值（令牌里还套着 var 的接着换）。"""
    for _ in range(10):
        m = re.fullmatch(r"var\((--[\w-]+)\)", value.strip())
        if not m:
            return value.strip()
        value = toks[m.group(1)]
    raise AssertionError("var() 套得太深：" + value)


def color(value, toks, behind=None):
    """(r, g, b)：#rgb / #rrggbb / rgb() / rgba()（按 alpha 叠在 behind 上）/
    color-mix(in srgb, X N%, Y)（这份样式表里 Y 都是不透明的）。"""
    value = resolve(value, toks)
    if value in ("#fff", "white"):
        value = "#ffffff"
    m = re.fullmatch(r"#([0-9a-fA-F]{6})", value)
    if m:
        return tuple(int(m.group(1)[k:k + 2], 16) for k in (0, 2, 4))
    m = re.fullmatch(r"rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)", value)
    if m:
        rgb = tuple(float(m.group(k)) for k in (1, 2, 3))
        alpha = float(m.group(4)) if m.group(4) is not None else 1.0
        if alpha < 1:
            assert behind is not None, "半透明的颜色要给底色：" + value
            return over(rgb, alpha, behind)
        return rgb
    m = re.fullmatch(r"color-mix\(in srgb,\s*(var\(--[\w-]+\)|#[0-9a-fA-F]{6})\s+([\d.]+)%,\s*(var\(--[\w-]+\)|#[0-9a-fA-F]{6})\)",
                     value)
    if m:
        a, b = color(m.group(1), toks), color(m.group(3), toks)
        return over(a, float(m.group(2)) / 100, b)
    raise AssertionError("认不出的颜色：" + value)


def over(fg, alpha, bg):
    return tuple(fg[k] * alpha + bg[k] * (1 - alpha) for k in range(3))


def luminance(rgb):
    def channel(v):
        v /= 255
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = (channel(v) for v in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def ratio(a, b):
    hi, lo = sorted((luminance(a), luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def background(sheet, selector, toks):
    rule = decls(sheet, selector)
    value = rule.get("background-color") or rule.get("background")
    assert value, "{} 的 {} 没有背景".format(sheet, selector)
    return color(value, toks, behind=color(decls(sheet, "body")["background"], toks))


def test_wcag_formula_and_parser_on_known_values():
    """公式本身：黑白 21:1；审查报告里的几个数（白字配 #d70015 是 5.38、配 #ff6961 是 2.82）照算得出来。"""
    assert ratio((0, 0, 0), (255, 255, 255)) == pytest.approx(21.0)
    assert round(ratio((255, 255, 255), (0xd7, 0x00, 0x15)), 2) == 5.38
    assert round(ratio((255, 255, 255), (0xff, 0x69, 0x61)), 2) == 2.82
    assert round(ratio((255, 255, 255), (0xb3, 0x00, 0x0f)), 2) == 7.18
    rules = parse_rules("/* a { } */ .a, .b { color: red; margin: 0 } @media (x) { .c { top: 1px } }"
                        " @keyframes k { from { top: 0 } to { top: 1px } } .d { left: 0 }")
    assert [(sels, at) for sels, _, at in rules] == [([".a", ".b"], ""), ([".c"], "@media (x)"), ([".d"], "")]
    # 两份样式表都读得出深浅两套令牌（不然下面全是空转）。手机页换新界面后用设计的令牌名（--critical 是红）
    assert tokens("viewer.css", False)["--critical"] == "#c6281d"
    assert tokens("viewer.css", True)["--critical"] == "#ff5d52"
    # 桌面样式表换了新配色（设计稿 v1）：--fail 是旧名字，指到 --critical，深浅两套的值是设计的
    assert tokens("style.css", False)["--critical"] == "#c6281d" and tokens("style.css", True)["--critical"] == "#ff5d52"
    assert color("var(--fail)", tokens("style.css", False)) == (0xc6, 0x28, 0x1d)
    assert color("var(--fail)", tokens("style.css", True)) == (0xff, 0x5d, 0x52)


# ---- V1：白字红底的整条提示 ---------------------------------------------------------------------

# 手机页（viewer.css）原来的两条红底白字条（出错的持续提示、检测降级）换成了新界面的提示行（设计 v1 phone-live）：
# 底是 --surface，字是正文色 --text（中性的说明是 --text-2），开头一颗灯带含义色（出错、降级 --critical，要人处理 --attention）。
# 原来钉「白字配 --fail-bar ≥ 4.5:1」，现在钉：提示行自己不带彩色底、字是正文色且在 --surface 上 ≥ 4.5:1，
# 灯按 4.5:1 钉（设计只要求 3:1，同桌面那一节）。
PHONE_NOTES = [".note", ".health-line", ".incident-list .incident"]
# （含义色的元素，它的颜色在哪个属性上）
PHONE_NOTE_LAMPS = [(".incident-list .incident.error::before", "background"), (".health-line.degraded .lamp", "background"),
                    (".incident-list .incident.warn::before", "background"), (".health-line.lagging .lamp", "background"),
                    (".stale-line.warn::before", "background")]


@pytest.mark.parametrize("selector", PHONE_NOTES)
@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_phone_note_rows_text_reaches_4_5_to_1_on_surface(selector, dark):
    toks = tokens("viewer.css", dark)
    rule = decls("viewer.css", selector)
    assert rule["background"] == "var(--surface)", "{} 不再有彩色底".format(selector)
    assert rule["color"] == "var(--text)"
    bg = color(rule["background"], toks)
    got = ratio(color(rule["color"], toks), bg)
    assert got >= 4.5, "{}（{}）只有 {:.2f}:1".format(selector, "深色" if dark else "浅色", got)


@pytest.mark.parametrize("selector,prop", PHONE_NOTE_LAMPS)
@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_phone_note_lamps_reach_4_5_to_1_on_surface(selector, prop, dark):
    toks = tokens("viewer.css", dark)
    value = decls("viewer.css", selector)[prop]
    assert value in ("var(--critical)", "var(--attention)"), value
    got = ratio(color(value, toks), color("var(--surface)", toks))
    assert got >= 4.5, "{}（{}）只有 {:.2f}:1".format(selector, "深色" if dark else "浅色", got)


def test_phone_has_no_white_text_on_coloured_bars_left():
    """V1 那件事的根：白字配彩色底。新界面的手机页不着底色（设计规矩），一条白字的规则都不该有。"""
    for sels, body, _ in RULES["viewer.css"]:
        assert body.get("color") not in ("#fff", "#ffffff", "white"), ", ".join(sels)


@pytest.mark.parametrize("sheet", ["style.css", "viewer.css"])
def test_no_white_text_sits_on_the_red_text_token(sheet):
    """以后新加的白字红底也别再落到 --fail 上：两份样式表里任何 color 是白色的规则，背景都不能是 --fail。"""
    for sels, body, _ in RULES[sheet]:
        if body.get("color") in ("#fff", "#ffffff", "white"):
            bg = body.get("background") or body.get("background-color") or ""
            assert "var(--fail)" not in bg, "{} {} 白字配 --fail（深色下 2.82:1）".format(sheet, ", ".join(sels))


# ---- 桌面主窗口的状态行（界面换新配色，设计稿 v1；直播画面换新布局后搬了家） ----------------------------------------------
# 以前 .incident.error、.health-bar.degraded 是白字红底（钉着白字配 --fail-bar ≥ 4.5:1）；黄条、蓝条也是整条彩色底。
# 现在提示条、出错条都是 --surface 底、正文 --text，开头的图标用含义色（出错 --critical、要人处理 --attention、说明中性）。
# 直播画面换新布局后：这几根条子都排进状态行 .conditions（底 --surface），每一条是 .cond（正文 --text、自己不带底色）；
# 开头的图标不再画，含义色改由左边的灯（.cond-head::before）和冒号前的标题（.cond-title，只剩违禁词命中那几条）带。
# 门槛不降：正文 4.5:1，灯和标题（原来的图标）在这里也按 4.5:1 钉（设计只要求 3:1）。

STATE_ROWS = [".update-bar", ".status-banner", ".health-bar", ".incident"]
# （含义色的元素，它落在哪一层的底上）：灯画在 .cond-head 上、标题在 .cond 里，底都是 .conditions 的 --surface
STATE_ROW_ICONS = [(".cond-head.cond-fail::before", ".conditions"), (".cond-head.cond-attn::before", ".conditions"),
                   (".cond-fail .cond-title", ".conditions"), (".cond-attn .cond-title", ".conditions"),
                   (".cond-head::before", ".conditions")]


@pytest.mark.parametrize("selector", STATE_ROWS)
@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_desktop_state_rows_text_reaches_4_5_to_1_on_surface(selector, dark):
    """原来每根条子自己写 --surface 底和 --text 字；现在底在 .conditions、字在 .cond，条子自己不许再带底色和字色（不然就绕过了这两层）。"""
    toks = tokens("style.css", dark)
    own = decls("style.css", selector)
    assert not any(k in own for k in ("background", "background-color", "color")), "{} 自己带了底色或字色：{}".format(selector, own)
    rule = decls("style.css", ".cond")
    assert rule["background"] == "transparent", ".cond 不再有彩色底"
    assert decls("style.css", ".conditions")["background"] == "var(--surface)", "{} 不再有彩色底".format(selector)
    bg = color(decls("style.css", ".conditions")["background"], toks)
    got = ratio(color(rule["color"], toks), bg)
    assert got >= 4.5, "{}（{}）只有 {:.2f}:1".format(selector, "深色" if dark else "浅色", got)
    assert resolve(rule["color"], toks) == resolve("var(--text)", toks)


@pytest.mark.parametrize("selector,row", STATE_ROW_ICONS)
@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_desktop_state_rows_icons_reach_4_5_to_1_on_surface(selector, row, dark):
    toks = tokens("style.css", dark)
    bg = color(decls("style.css", row)["background"], toks)
    rule = decls("style.css", selector)
    # 灯的实心是 background，标题是 color；中性的灯（.cond-head::before）只有描边（--text-2）
    value = rule.get("color") or rule.get("background") or re.search(r"var\(--[\w-]+\)", rule["box-shadow"]).group(0)
    got = ratio(color(value, toks), bg)
    assert got >= 4.5, "{}（{}）只有 {:.2f}:1".format(selector, "深色" if dark else "浅色", got)


@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_desktop_error_status_banner_text_reaches_4_5_to_1_on_surface(dark):
    """出错的状态横幅整行字曾是 --critical、底 --surface。后来只有冒号前的标题（.cond-fail .cond-title）是 --critical，
    落在 .conditions 的 --surface 上（违禁词那几条现在还是）；横幅、持续提示、识别延迟、更新、迁移、弹幕留意的标题现在也是正文的字，只靠左边的灯，
    所以跟着 .cond 的 --text 走（上面 test_desktop_state_rows_text_… 钉着对比度）。"""
    toks = tokens("style.css", dark)
    bg = color(decls("style.css", ".conditions")["background"], toks)
    rule = decls("style.css", ".cond-fail .cond-title")
    assert rule["color"] == "var(--critical)" and "background" not in rule
    got = ratio(color(rule["color"], toks), bg)
    assert got >= 4.5, "{} 只有 {:.2f}:1".format("深色" if dark else "浅色", got)
    for sel in (".incident .cond-title", ".status-banner .cond-title", ".health-bar .cond-title",
                ".update-bar .cond-title", ".guard-bar .cond-title"):
        assert decls("style.css", sel) == {"font-weight": "inherit", "color": "inherit"}, sel
    for sel in (".alert-line .cond-title", ".alert-new .cond-title"):       # 违禁词命中那几条没有自己的规则：照旧加粗上色
        assert not [1 for sels, _, _ in RULES["style.css"] if sel in sels], sel


@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_desktop_settings_row_hover_keeps_critical_text_and_attention_icon_readable(dark):
    """「记录与系统」里各行悬停、按下的底单独用淡的（--row-hover/--row-press）：自检失败那行的红字在上面仍 ≥4.5:1，黄图标 ≥3:1。"""
    toks = tokens("style.css", dark)
    for bgname in ("--row-hover", "--row-press"):
        for fg, floor in (("--critical", 4.5), ("--text-2", 4.5), ("--attention", 3)):   # 黄的只是图标（3:1）
            got = ratio(color("var(" + fg + ")", toks), color("var(" + bgname + ")", toks))
            assert got >= floor, "{} 在 {} 上只有 {:.2f}:1（{}）".format(fg, bgname, got, "深色" if dark else "浅色")


@pytest.mark.parametrize("selector", [".incident.error", ".incident.info", ".health-bar.degraded"])
def test_desktop_state_row_variants_do_not_bring_back_a_coloured_fill(selector):
    """红底白字、黄底、蓝底的整条已经去掉：这几个变体自己不带 background / color，只有图标换含义色。"""
    rule = decls("style.css", selector)
    assert not any(k in rule for k in ("background", "background-color", "color")), rule


# ---- 新控件的几个固定对比度（界面换新配色，设计稿 v1）：门槛照旧，文字 4.5:1，灯和控件边 3:1 -----------------

@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_desktop_control_edge_lamps_and_focus_ring_reach_3_to_1_on_every_surface(dark):
    toks = tokens("style.css", dark)
    for fg in ("--line-control", "--on", "--attention", "--critical"):
        for bgname in ("--bg", "--surface", "--raised"):
            got = ratio(color("var(" + fg + ")", toks), color("var(" + bgname + ")", toks))
            assert got >= 3, "{} 在 {} 上只有 {:.2f}:1（{}）".format(fg, bgname, got, "深色" if dark else "浅色")


@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_desktop_text_tokens_reach_4_5_to_1_on_every_surface(dark):
    toks = tokens("style.css", dark)
    for fg in ("--text", "--text-2", "--text-3", "--attention", "--critical"):
        for bgname in ("--bg", "--surface", "--raised"):
            got = ratio(color("var(" + fg + ")", toks), color("var(" + bgname + ")", toks))
            assert got >= 4.5, "{} 在 {} 上只有 {:.2f}:1（{}）".format(fg, bgname, got, "深色" if dark else "浅色")


@pytest.mark.parametrize("fg,bg", [("--ink-text", "--ink"), ("--on-ink", "--on")])
@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_desktop_solid_buttons_reach_4_5_to_1(fg, bg, dark):
    """实心按钮：ink（停止、浮层里的主动作）和 go（首页的开始翻译）上的字。"""
    toks = tokens("style.css", dark)
    got = ratio(color("var(" + fg + ")", toks), color("var(" + bg + ")", toks))
    assert got >= 4.5, "{} 配 {} 只有 {:.2f}:1".format(fg, bg, got)
    rules = {"--ink-text": ".btn.primary", "--on-ink": "#start-btn"}
    rule = decls("style.css", rules[fg])
    assert rule["color"] == "var(" + fg + ")" and rule["background-color"] == "var(" + bg + ")"


# ---- V2：手机页的正文不用 --label-3（新界面：次要字色是 --text-2，--text-3 只给禁用态） ------------------------

# (承载正文的选择器, 它所在的那一块的选择器——背景从那里读)。新界面里报警卡片不再有自己的底（落在页面底色上），
# 提示音说明挪进了底栏（--surface 底）；断线时的「状态未知」整个不画了（.stream-text.stale 是 display:none），
# 改钉连着时的直播状态那一截
V2_TEXT = [
    (".stream-text", ".top-bar"),              # 直播状态（直播中、直播已结束；连上了还不知道时的「状态未知」）
    (".alert-local-note", "body"),             # 「仅在此手机上隐藏……」
    (".alert-zh.pending", "body"),             # 报警卡片里的「翻译中…」
    (".cap-meta", ".caption-section"),         # 字幕的时间和语言码
    (".cap-trans.pending", ".caption-section"),
    (".cap-trans.skipped", ".caption-section"),  # 翻译因积压被跳过（F4，同桌面的灰角标，不用提醒色）
    (".cmt-zh.pending", "body"),
    (".cmt-orig", "body"),                     # 弹幕西语原文
    (".ro-note", ".bottom-bar"),               # 「仅查看」
    (".ring-note", ".bottom-bar"),             # 提示音说明（在底栏里）
]
# --text-3 还能用的地方：禁用态（以前 --label-3 还给装饰的分隔点用，新界面的分隔点用 --text-2）。
# 报警卡片右上角的 ×（.alert-dismiss）是能点的图形控件，用 --text-2，下面那条按 3:1 钉着
LABEL3_ALLOWED = {".cap-retranslate:disabled"}


@pytest.mark.parametrize("selector,_", V2_TEXT)
def test_phone_body_text_uses_label_2(selector, _):
    assert decls("viewer.css", selector).get("color") == "var(--text-2)", selector


def test_phone_label_3_is_left_only_for_decoration_icons_and_disabled():
    used = {sel for sels, body, at in RULES["viewer.css"] for sel in sels
            if not sel.startswith(":root") and any("var(--text-3)" in v or "var(--label-3)" in v for v in body.values())}
    assert used <= LABEL3_ALLOWED, "这些选择器还在用 --text-3：{}".format(sorted(used - LABEL3_ALLOWED))


@pytest.mark.parametrize("selector,block", V2_TEXT)
@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_phone_body_text_reaches_4_5_to_1_on_its_own_background(selector, block, dark):
    toks = tokens("viewer.css", dark)
    bg = background("viewer.css", block, toks)
    fg = color(decls("viewer.css", selector)["color"], toks, behind=bg)
    got = ratio(fg, bg)
    assert got >= 4.5, "{}（{}，底色 {}）只有 {:.2f}:1".format(selector, "深色" if dark else "浅色", block, got)


@pytest.mark.parametrize("dark,want", [(False, 7.0), (True, 8.66)], ids=["light", "dark"])
def test_phone_alert_dismiss_icon_reaches_3_to_1_on_the_alert_card(dark, want):
    """报警卡片右上角的 ×（.alert-dismiss）是能点的图形控件，WCAG 1.4.11 要 3:1。以前用 --label-3：浅色卡片底上
    1.91:1、深色 2.94:1（b2-contrast 第 2 轮审查记下）；#148 改成 --label-2（4.76 / 6.16）。新界面：卡片不再有自己的
    浅红底，落在页面底色 --bg 上，× 是 --text-2（7.0 / 8.66）。"""
    toks = tokens("viewer.css", dark)
    assert decls("viewer.css", ".alert-dismiss")["color"] == "var(--text-2)"
    assert not any(k in decls("viewer.css", ".alert-item") for k in ("background", "background-color")), "卡片不着底色"
    bg = color(decls("viewer.css", "body")["background"], toks)
    got = ratio(color("var(--text-2)", toks, behind=bg), bg)
    assert got >= 3, "{} × 只有 {:.2f}:1".format("深色" if dark else "浅色", got)
    assert round(got, 2) == want


def test_phone_label_2_on_the_page_background_matches_the_review_numbers():
    """审查报告给的数：页面底色上浅色 5.16:1、深色 6.59:1（以前 --label-3 是 1.96:1 / 3.00:1）。新界面的 --text-2
    不低于这两个数（7.0 / 8.66）；--text-3 只给禁用态，也过 4.5:1。"""
    for dark, want in ((False, 5.16), (True, 6.59)):
        toks = tokens("viewer.css", dark)
        bg = color(decls("viewer.css", "body")["background"], toks)
        assert round(ratio(color("var(--text-2)", toks, behind=bg), bg), 2) >= want
        assert ratio(color("var(--text-3)", toks, behind=bg), bg) >= 4.5


# 新界面的手机页（设计 v1）：门槛同桌面那两条，文字 4.5:1，灯和控件边 3:1，深浅两套、三种底都核
@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_phone_text_tokens_reach_4_5_to_1_on_every_surface(dark):
    toks = tokens("viewer.css", dark)
    for fg in ("--text", "--text-2", "--text-3", "--attention", "--critical"):
        for bgname in ("--bg", "--surface", "--raised"):
            got = ratio(color("var(" + fg + ")", toks), color("var(" + bgname + ")", toks))
            assert got >= 4.5, "{} 在 {} 上只有 {:.2f}:1（{}）".format(fg, bgname, got, "深色" if dark else "浅色")


@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_phone_control_edges_and_lamps_reach_3_to_1_on_every_surface(dark):
    toks = tokens("viewer.css", dark)
    for fg in ("--line-control", "--on", "--attention", "--critical", "--text-2"):
        for bgname in ("--bg", "--surface", "--raised"):
            got = ratio(color("var(" + fg + ")", toks), color("var(" + bgname + ")", toks))
            assert got >= 3, "{} 在 {} 上只有 {:.2f}:1（{}）".format(fg, bgname, got, "深色" if dark else "浅色")


# ---- 顶栏「闪购」按钮的提醒态与浮层里的黄字（变色规则见 web/flash.js flashButtonState；后端那一半在 app/flash_sale.py attention()） -------------------------------------------
# 界面换新配色后：按钮要人处理时不再有黄底，字回 --text，右上角的 7px 小圆点用 --attention（形状和颜色一起变）；
# 已停止的药丸是 --attention 字配浮层底。文字 4.5:1，小圆点 3:1（WCAG 1.4.11）

# 顶栏换成状态条后闪购按钮是一颗小格（index.html：class="chip flash-btn"，不再带 .btn），字色看 .chip 系列的规则，
# 不再看 .btn：小格本身 --text、简称 .chip-name 是 --text-2、要人处理时状态字和数（.chip-state / .chip-n）变 --attention。
# 小格透明，落在状态条底 --bar-bg 上；指上去时小格自己的底是 --surface，两种底都核
FLASH_CHIP_TEXT = [(".chip", "var(--text)"), (".chip-name", "var(--text-2)"),
                   ("#flash-btn.attn .chip-state", "var(--attention)"), ("#flash-btn.attn .chip-n", "var(--attention)")]


def test_flash_button_is_a_chip_not_a_btn():
    html = read("index.html")
    m = re.search(r'<button id="flash-btn" class="([^"]*)"', html)
    assert m, "index.html 里找不到 #flash-btn"
    classes = m.group(1).split()
    assert "chip" in classes and "btn" not in classes, classes
    tag = html[m.start():html.index("</button>", m.start())]
    for cls in ("chip-name", "chip-state", "chip-n"):
        assert 'class="{}'.format(cls) in tag, "小格里少了 ." + cls


@pytest.mark.parametrize("selector,want", FLASH_CHIP_TEXT)
@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_flash_button_attention_state_keeps_plain_text_on_the_bar(selector, want, dark):
    toks = tokens("style.css", dark)
    rule = decls("style.css", "#flash-btn.attn")
    assert not rule.get("background") and not rule.get("background-color"), "要人处理时不再有黄底"
    assert decls("style.css", ".chip")["background"] == "transparent"
    assert decls("style.css", ".strip")["background"] == "var(--bar-bg)"
    assert decls("style.css", ".chip:hover")["background-color"] == "var(--surface)"
    ink = decls("style.css", selector).get("color")
    assert ink == want, "{} 的字色是 {}".format(selector, ink)
    for bgname in ("--bar-bg", "--surface"):
        bg = color("var(" + bgname + ")", toks)
        got = ratio(color(ink, toks, behind=bg), bg)
        assert got >= 4.5, "{} 在 {} 上（{}）只有 {:.2f}:1".format(selector, bgname, "深色" if dark else "浅色", got)


# 闪购那一格的标题行（.panel-head）里，状态字真正生效的是 .panel-head .flash-state[data-tone="attn"]（压过顶层那条），
# 落在这一格（.panel）的底 --surface 上。内容区里要处理的几行是标准的一行（.ln），只有圆点是黄的，字不上色（圆点的 3:1 在上面核过）。
# 浮层时代的两种底（--raised、--card）照旧一起核
@pytest.mark.parametrize("selector", [".panel-head .flash-state[data-tone=\"attn\"]"])
@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
def test_flash_panel_attention_text_reaches_4_5_to_1_on_the_popover(selector, dark):
    toks = tokens("style.css", dark)
    html = read("index.html")
    cell = html[html.index('<section id="flash-cell"'):]
    head = cell[cell.index('<div class="panel-head">'):cell.index("</div>")]
    assert 'id="flash-state" class="flash-state' in head, "#flash-state 在闪购那一格的标题行里"
    assert 'class="panel ' in html[html.index('<section id="flash-cell"'):html.index('<section id="flash-cell"') + 80]
    panel = decls("style.css", ".panel")["background"]
    assert panel == "var(--surface)"
    ink = decls("style.css", selector).get("color")
    assert ink == "var(--attention)", "{} 的字色是 {}".format(selector, ink)
    for bg in (color(panel, toks), color("var(--card)", toks), color("var(--raised)", toks)):
        got = ratio(color(ink, toks, behind=bg), bg)
        assert got >= 4.5, "{}（{}）只有 {:.2f}:1".format(selector, "深色" if dark else "浅色", got)


@pytest.mark.parametrize("dark,want", [(False, 5.1), (True, 10.61)], ids=["light", "dark"])
def test_flash_button_attention_dot_reaches_3_to_1_on_the_bar(dark, want):
    """原来右上角的 7px 小圆点（#flash-btn.attn::after）是颜色以外的那道提示（形状和颜色一起变）：非文字元素要 3:1
    （WCAG 1.4.11），落在顶栏底 --bar-bg 上。顶栏换成状态条后闪购是一颗小格（.chip），小圆点没了，同一件事由小格里的灯
    （#flash-btn.attn .lamp：实心灯 + 描边，和没事时的空心圈形状不同）来做，灯是透明小格的一部分，直接落在状态条底 --bar-bg 上。
    门槛和具体比值都不变：≥3，浅色 5.1、深色 10.61。"""
    toks = tokens("style.css", dark)
    dot = decls("style.css", "#flash-btn.attn .lamp")
    assert dot["background"] == "var(--attention)"
    assert decls("style.css", ".chip")["background"] == "transparent"
    assert decls("style.css", ".strip")["background"] == "var(--bar-bg)"
    bar = color("var(--bar-bg)", toks)
    got = ratio(color(dot["background"], toks, behind=bar), bar)
    assert got >= 3, "{} 只有 {:.2f}:1".format("深色" if dark else "浅色", got)
    assert round(got, 2) == want
