"""直播中界面的图标与浮层结构（web/index.html + web/app.js + web/live-ui.js）。

图标集中在 index.html 顶部的 .icon-sprite 里，静态 DOM 与 app.js 动态生成的都用
<use href="#i-…"> 引用：引用了不存在的 symbol 不会报错，只会画出一块空白——跟
getElementById 拿到 null 一样静默（见 tests/test_dom_id_refs.py 的起因）。
"""
import re

import pytest

from app import viewer as viewer_mod

WEB_DIR = viewer_mod.WEB_DIR
HTML = (WEB_DIR / "index.html").read_text(encoding="utf-8")
APP = (WEB_DIR / "app.js").read_text(encoding="utf-8")
LIVE_UI = (WEB_DIR / "live-ui.js").read_text(encoding="utf-8")

SYMBOLS = set(re.findall(r'<symbol id="i-([a-z-]+)"', HTML))


def strip_html_comments(text):
    return re.sub(r"<!--.*?-->", "", text, flags=re.S)


def strip_js_comments(text):
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    return re.sub(r"(?m)^\s*//.*$|\s//\s.*$", "", text)


def test_the_sprite_is_really_there():
    assert len(SYMBOLS) >= 8, SYMBOLS


def test_every_use_in_html_points_to_a_symbol():
    used = set(re.findall(r'<use href="#i-([a-z-]+)"', HTML))
    assert used, "index.html 里没有找到任何 <use href>，检查正则"
    assert not sorted(used - SYMBOLS)


# 「正则真的抓到了名字」的下限：挑新界面里还画得出来的几颗。以前挑的是 warn / octagon / info / arrow-clockwise，
# 可直播画面换新布局后状态行那几条开头的图标（setIconText 写的 octagon / info / warn / arrow-clockwise）都被样式藏了
# （.conditions .incident > .i 那一组 display:none，级别改由左边的灯说），字幕旁的「语音识别不确定」三角也藏了
# （.cap .asr-chip > .i、.live-state > .i）。还画着的：两颗「回到最新」的 arrow-down、状态行可关的那几条的 xmark、
# 字幕卡片展开区里翻译引擎说明前的 warn
VISIBLE_ICONS = [
    (r'setIconText\(jumpBtn, "arrow-down"', "arrow-down"),
    (r'setIconText\(commentJump, "arrow-down"', "arrow-down"),
    (r'closeBtn\.appendChild\(iconEl\("xmark"\)\)', "xmark"),
    (r'setIconText\(engineNote, "warn"', "warn"),
]


def test_every_icon_name_in_js_points_to_a_symbol():
    names = set(re.findall(r'(?:iconEl|setIconText)\([^"\n]*"([a-z-]+)"', APP))
    names |= set(re.findall(r'return "([a-z-]+)";', LIVE_UI.split("function barIconFor")[1].split("function ")[0]))
    assert {name for _, name in VISIBLE_ICONS} <= names, names
    # 正则真的抓到了 live-ui.js 的 barIconFor 里返回的名字（这两颗在 app.js 里没有，只来自那一处；抓空的话这条要红）
    assert {"octagon", "info"} <= names, names
    for call, name in VISIBLE_ICONS:
        assert re.search(call, strip_js_comments(APP)), "app.js 里找不到画 {} 的那一处：{}".format(name, call)
    assert not sorted(names - SYMBOLS)


def test_the_icons_picked_above_are_not_hidden_by_the_stylesheet():
    """上面那几颗确实画得出来：样式表里没有把它们所在的位置的 .i 藏掉（藏图标的那几条都写成 … > .i { display: none; } /
    … .i { display: none; }）；对照：状态行那几条开头的图标、字幕旁的三角是藏着的。"""
    css = re.sub(r"/\*.*?\*/", "", (WEB_DIR / "style.css").read_text(encoding="utf-8"), flags=re.S)
    hidden = set()
    for sels, body in re.findall(r"([^{}]+)\{([^{}]*)\}", css):
        if re.search(r"(^|;)\s*display:\s*none\s*(;|$)", body.strip()):
            hidden |= {" ".join(sel.split()) for sel in sels.split(",") if re.search(r"\.i$", sel.strip())}
    for host in (".jump-latest", ".incident-close", ".engine-note"):
        assert not [sel for sel in hidden if host in sel], "{} 里的图标被藏了：{}".format(host, sorted(hidden))
    for gone in (".conditions .incident > .i", ".conditions .health-bar > .i", ".conditions .status-banner > .i",
                 ".conditions #update-text > .i", ".cap .asr-chip > .i", ".live-state > .i"):
        assert gone in hidden, "{} 不再藏了：上面挑的下限要重新挑".format(gone)


# emoji（含 ⚠ ✅ ❌ 所在的杂项符号区）与以前当图标用的 × ↓ ↻：Windows 上 emoji 换成
# Segoe 画风，跟线性图标并排是两套语言。不拦排版用的 →（迁移词表确认框里的
# 「条目 → profiles/x.txt」是文字，不是图标）和 ⌘（「按 ⌘C」是键名）
BANNED_GLYPHS = re.compile("[\U0001F300-\U0001FAFF☀-➿×↓↻]")


@pytest.mark.parametrize("name,text,strip", [
    ("index.html", HTML, strip_html_comments),
    ("app.js", APP, strip_js_comments),
    ("live-ui.js", LIVE_UI, strip_js_comments),
], ids=["index.html", "app.js", "live-ui.js"])
def test_no_emoji_or_symbol_glyphs_in_desktop_ui(name, text, strip):
    body = strip(text)
    if name == "live-ui.js":
        # STATUS_EMOJI_PREFIX 本身就是用来去掉后端文字里这些字符的
        body = body.replace(body[body.index("var STATUS_EMOJI_PREFIX"):body.index("function stripStatusEmoji")], "")
    found = sorted(set(BANNED_GLYPHS.findall(body)))
    assert not found, "{} 里还有 emoji/符号: {}".format(name, found)


def ancestors_of(html):
    """id -> 它头上的祖先的 id 列表（带 id 的才算；<!-- --> 先去掉）。"""
    from html.parser import HTMLParser
    void = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}

    class P(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.stack, self.out = [], {}

        def handle_starttag(self, tag, attrs):
            attrs = dict(attrs)
            if attrs.get("id"):
                self.out[attrs["id"]] = [i for _, i in self.stack if i]
            if tag not in void:
                self.stack.append((tag, attrs.get("id") or (("." + attrs["class"].split()[0]) if attrs.get("class") else None)))

        def handle_endtag(self, tag):
            for k in range(len(self.stack) - 1, -1, -1):
                if self.stack[k][0] == tag:
                    del self.stack[k:]
                    return
    parser = P()
    parser.feed(html)
    return parser.out


def tab_order_between(trigger, panel):
    t = HTML.index('id="{}"'.format(trigger))
    p = HTML.index('id="{}"'.format(panel))
    return t, p, strip_html_comments(HTML[t:p])


# 以前：三个浮层和字号滑块都挂在顶栏 <header> 里、紧跟在触发按钮后面（top:100% 才是顶栏底边，不推字幕区；Tab 顺序：
# 按钮 → 浮层内容 → 下一个顶栏按钮；挪回 <header> 外面就又变成把字幕区往下推的横带，designer.md #11）。
# 直播画面换新布局后没有「浮层紧跟按钮」这回事了，同一件事分成三种做法，各钉各的：
#   手机同看、换主播：整列面板（.sheet.popover，CSS 是 position:absolute 盖在右边那一列，不占流、不推字幕区），
#     触发按钮在状态条 header#strip 里，面板是 #app-body 里最后挂的整列，aria-controls 连着；
#   闪购：停靠栏里 #flash-cell 的内容区，触发（标题行的箭头 #flash-toggle，状态条上的小格 #flash-btn 也连着它）在同一格里
#     紧跟在前面，中间只隔这一格自己的关闭键；
#   字号：不再是浮层，滑块就在字幕区标题行里（「Aa」#font-btn 一直不露，见下面最后一条）。
@pytest.mark.parametrize("panel,trigger", [("share-panel", "share-btn"), ("switch-panel", "switch-btn")])
def test_sheets_live_in_the_app_body_and_their_trigger_in_the_strip(panel, trigger):
    out = ancestors_of(HTML)
    assert "strip" in out[trigger], "触发按钮要在状态条里"
    assert "app-body" in out[panel] and "strip" not in out[panel] and "dock" not in out[panel], "整列面板挂在 #app-body 下，不在状态条也不在停靠栏里"
    assert HTML.index('id="{}"'.format(trigger)) < HTML.index('id="{}"'.format(panel))
    assert re.search(r'id="{}"[^>]*class="[^"]*\bsheet\b'.format(panel), HTML), "整列面板要带 .sheet（样式表据此贴满右列、不推字幕区）"
    assert 'aria-controls="{}"'.format(panel) in HTML[HTML.rindex("<button", 0, HTML.index('id="{}"'.format(trigger))):
                                                      HTML.index('id="{}"'.format(trigger)) + 500]


def test_the_flash_panel_follows_its_toggle_in_the_same_cell():
    out = ancestors_of(HTML)
    assert "strip" in out["flash-btn"]
    assert "flash-cell" in out["flash-panel"] and "flash-cell" in out["flash-toggle"] and "dock" in out["flash-cell"]
    t, p, between = tab_order_between("flash-toggle", "flash-panel")
    assert t < p
    # 原来钉「箭头和内容区之间只隔这一格自己的关闭键 #flash-close」：第三步起首页的整列面板没了，#flash-close 删了，
    # 现在钉更紧的一条：中间一颗按钮都没有，页面里也没有 #flash-close
    assert between.count("<button") == 0 and 'id="flash-close"' not in HTML, "标题行的箭头和内容区之间不再隔着按钮"
    assert 'aria-controls="flash-panel"' in HTML[HTML.rindex("<button", 0, t):t + 400]
    assert 'aria-controls="flash-panel"' in HTML[HTML.rindex("<button", 0, HTML.index('id="flash-btn"')):HTML.index('id="flash-btn"') + 500]


# 以前钉的是「Aa」（#font-btn）→ 滑块的 Tab 顺序和 aria-controls；可新界面里 #font-btn 永远 display:none，没人点得到。
# 现在钉看得见的那一样：滑块本身在字幕区标题行（.stage-head）里，排在「字幕译成」（.ctl-wrap）后面、「清空字幕」前面，
# 中间不夹别的看得见的按钮；#font-btn 在样式里一直不露（元素留不留由网页作者定）
def test_the_font_slider_sits_in_the_stage_head_between_target_lang_and_clear():
    out = ancestors_of(HTML)
    # 第三步起标题行有了 id（stage-head），「字幕译成」那一组也有了 id（target-lang-wrap，首页时整组挪进字幕卡片展开区，静态位置不变）
    assert "stage-head" in out["font-ctl"] and "stage" in out["font-ctl"], out["font-ctl"]
    assert "target-lang-wrap" not in out["font-ctl"], "滑块不在「字幕译成」那一组里面，在它后面"
    assert "stage-head" in out["target-lang"] and "target-lang-wrap" in out["target-lang"], out["target-lang"]
    assert "stage-head" in out["clear-btn"], out["clear-btn"]
    html = strip_html_comments(HTML)
    wrap = html.index('<span id="target-lang-wrap" class="ctl-wrap">')
    wrap_end = html.index("</span>", html.index('id="target-hint"'))   # .ctl-wrap 收尾：#target-hint 那个 div 后面的 </span>
    ctl = html.index('id="font-ctl"')
    clear = html.index('id="clear-btn"')
    assert wrap < wrap_end < ctl < clear
    between = html[wrap_end:ctl] + html[html.index("</label>", ctl):clear]
    buttons = re.findall(r'<button id="([a-z-]+)"', between)
    assert buttons == ["font-btn"], "「字幕译成」、滑块、「清空字幕」之间只该有那颗不露的「Aa」：{}".format(buttons)
    css = re.sub(r"/\*.*?\*/", "", (WEB_DIR / "style.css").read_text(encoding="utf-8"), flags=re.S)
    assert re.search(r"(?m)^#font-btn \{ display: none; \}", css), "#font-btn 一直不露"
    for sels, body in re.findall(r"([^{}]+)\{([^{}]*)\}", css):
        if any(re.search(r"#font-btn\b", sel) for sel in sels.split(",")):
            shown = [v.strip() for v in re.findall(r"(?:^|;)\s*display:\s*([^;]+)", body) if v.strip() != "none"]
            assert not shown, "有规则把 #font-btn 露出来了：{} {{{}}}".format(sels.strip(), body)
