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


def test_every_icon_name_in_js_points_to_a_symbol():
    names = set(re.findall(r'(?:iconEl|setIconText)\([^"\n]*"([a-z-]+)"', APP))
    names |= set(re.findall(r'return "([a-z-]+)";', LIVE_UI.split("function barIconFor")[1].split("function ")[0]))
    assert {"warn", "octagon", "info", "arrow-clockwise"} <= names, names
    assert not sorted(names - SYMBOLS)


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
#   字号：不再是浮层，滑块就在字幕区标题行里，紧跟着「Aa」。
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
    assert between.count("<button") == 1 and 'id="flash-close"' in between, "标题行的箭头和内容区之间只隔这一格自己的关闭键"
    assert 'aria-controls="flash-panel"' in HTML[HTML.rindex("<button", 0, t):t + 400]
    assert 'aria-controls="flash-panel"' in HTML[HTML.rindex("<button", 0, HTML.index('id="flash-btn"')):HTML.index('id="flash-btn"') + 500]


def test_the_font_slider_follows_the_font_button_in_the_stage_head():
    out = ancestors_of(HTML)
    assert "stage" in out["font-btn"] and "stage" in out["font-ctl"]
    t, p, between = tab_order_between("font-btn", "font-ctl")
    assert t < p
    assert between.count("<button") == 0, "触发按钮和字号滑块之间不该夹别的按钮"
    assert 'aria-controls="font-ctl"' in HTML[HTML.rindex("<button", 0, t):t + 400]
