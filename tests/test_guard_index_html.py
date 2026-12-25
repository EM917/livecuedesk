"""弹幕留意在 web/index.html 里的初始状态（首页上弹幕留意只有一张默认收起的模块卡片，开关和模型复核在它的展开区里；顶部条、抽屉不在首页）。

JS 在 hello 之后才会切换 hidden，所以接线测试（用真的 index.html 搭假 DOM、再推消息）看不到「还没连上」
和「连不上」那一刻页面是什么样。这里直接读静态 HTML：顶部条、抽屉、弹幕格（留意方式写在它的标题行）、重新启用、
「弹幕 / 留意」切换一开始都是 hidden；卡片的展开区默认收起；首页（#start-panel）里和弹幕留意有关的东西只有这一张卡片。

纯静态：不起浏览器、不 import main.py。
"""
import re
from html.parser import HTMLParser
from pathlib import Path

import pytest

INDEX = Path(__file__).resolve().parent.parent / "web" / "index.html"
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}

# 直播中才出现的：待机页面和连不上的页面上都不能有它们
# （弹幕栏收起按钮 #comment-fab 和它上面的留意小标 #comment-fab-guard 没了；新界面里弹幕格标题行下面
#  「弹幕 / 留意」两页的切换条 #comment-switch 是同一类东西——只有留意开着、直播中才露出来——换它顶这一位。
#  状态胶囊 #guard-state 也不露了（style.css `#guard-state { display: none !important; }`），留意方式写在弹幕格标题行：
#  换成整个弹幕格 #comment-panel 顶它那一位——直播中才露出来（app.js refreshCommentPanel：hidden = !streamActive））
LIVE_ONLY = ("guard-bar", "guard-drawer", "comment-panel", "guard-reenable-cap", "comment-switch")
# 其余带 hidden 起步的：按状态才露出来
STARTS_HIDDEN = LIVE_ONLY + ("guard-body", "guard-reenable", "guard-drawer-more", "guard-drawer-detail", "guard-key-row", "guard-privacy", "guard-status", "guard-auto-row",
                             "guard-pane-marked")


class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.by_id = {}                 # id -> (classes, attrs, 祖先的 id 列表)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if attrs.get("id"):
            self.by_id[attrs["id"]] = (set((attrs.get("class") or "").split()), attrs,
                                       [a for _, a in self.stack if a])
        if tag not in VOID:
            self.stack.append((tag, attrs.get("id")))

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                return


def page():
    parser = Page()
    parser.feed(INDEX.read_text(encoding="utf-8"))
    return parser


def test_the_live_only_pieces_and_the_conditional_ones_start_hidden():
    by_id = page().by_id
    for ident in STARTS_HIDDEN:
        assert ident in by_id, ident
        assert "hidden" in by_id[ident][0], ident + " 一开始必须是 hidden"


def test_the_settings_row_body_starts_collapsed():
    by_id = page().by_id
    assert by_id["guard-head"][1].get("aria-expanded") == "false"
    assert "hidden" in by_id["guard-body"][0]


def test_nothing_live_only_sits_under_the_start_panel():
    by_id = page().by_id
    for ident in LIVE_ONLY:
        assert "start-panel" not in by_id[ident][2], ident + " 不能放进开始面板"


def test_in_the_start_panel_only_the_settings_row_carries_comment_review_ids():
    parser = page()
    inside = [ident for ident, (_, _, ancestors) in parser.by_id.items()
              if ident.startswith("guard-") and "start-panel" in ancestors]
    assert inside, "设置行应该在开始面板的设置分组里"
    assert all(ident == "guard-card" or "guard-card" in parser.by_id[ident][2] for ident in inside), inside


def test_the_privacy_line_tells_the_operator_about_everything_that_leaves_the_machine():
    """选 Claude 之前操作员看得到的只有这一块。主行一直露着：发给谁、按用量计费；「详情」里逐样写清：除了需要复核的
    那条弹幕，送去复核的还有同一个人 2 分钟内的前一条（同样打码），昵称和账号不发。漏了一样，同意就是在不知情的情况下给的。"""
    text = INDEX.read_text(encoding="utf-8")
    block = re.search(r'<div id="guard-privacy" class="hidden">(.*?)<div id="guard-privacy-detail" class="dtl-body hidden">(.*?)</div>',
                      text, re.S)
    assert block, "找不到 #guard-privacy 和它的详情"
    main = re.findall(r'<span[^>]*data-en="([^"]*)"[^>]*>(.*?)</span>', block.group(1), re.S)
    assert main == [("Some comments are sent to Anthropic, billed by usage", "部分弹幕将发送至 Anthropic，按用量计费")]
    assert re.findall(r'<p data-en="([^"]*)">(.*?)</p>', block.group(2), re.S) == [
        ("Sent: comments that need review and the same viewer’s previous comment.", "发送内容：需要复核的弹幕，以及同一人的前一条。"),
        ("Numbers, links and @handles are masked first.", "号码、链接和 @账号打码后发送。"),
        ("Names and accounts aren’t sent.", "昵称和账号不发送。")]


# 三块写死在页面里的详情，中英逐字。脚本不碰它们的字（web/app.js 只接开合），所以直接对静态页面
FIXED_DETAILS = {
    "guard-detail": [
        ("标出疑似辱骂、威胁、刷屏和引流的弹幕。", "Highlights possible insults, threats, flooding and redirects."),
        ("仅提醒，不会删除弹幕或禁言观众。", "Comment Review only points out comments. It can’t delete them or mute viewers."),
        ("弱信号以浅色标记。", "Weak signals are shown in a lighter color."),
        ("仅按 @账号匹配的观众，更改账号后不再匹配。", "Viewers matched by @handle only no longer match if they change it."),
    ],
    "watch-list-detail": [
        ("词表文件：程序文件夹中的 banned_terms.txt，每行一个词或短语。",
         "File: banned_terms.txt in the app folder, one word or phrase per line."),
        ("修改后，下次点「开始翻译」时生效。", "Changes apply the next time you click Start."),
        ("精确命中显示在窗口顶部，其他命中显示在「违禁词报警」面板。",
         "Exact matches appear at the top of the window. Other matches appear in the Banned-Term Alerts panel."),
        ("报警关闭时，命中仍会记录。", "Matches are still logged when alerts are off."),
    ],
    "brand-hint-detail": [
        ("品牌词表用于提高商品名的翻译准确率，适用于整场只售一个品牌的直播。混合销售时选「不限」。",
         "A brand glossary improves product name translation when a stream sells one brand. For mixed brands, choose Any."),
        ("1. 点「添加」，打开 brands 文件夹。", "1. Click Add to open the brands folder."),
        ("2. 放入品牌词表文件。", "2. Put the brand glossary file in it."),
        ("3. 在「本场品牌」中选择该品牌，无需重新打开程序。", "3. Choose the brand in Brand. No need to reopen the app."),
    ],
}


@pytest.mark.parametrize("ident", sorted(FIXED_DETAILS))
def test_the_fixed_details_say_exactly_this_in_both_languages(ident):
    text = INDEX.read_text(encoding="utf-8")
    block = re.search(r'<div id="{}" class="dtl-body hidden">(.*?)</div>'.format(ident), text, re.S)
    assert block, "找不到 #{}（一开始要收着）".format(ident)
    assert [(zh, en) for en, zh in re.findall(r'<p data-en="([^"]*)">(.*?)</p>', block.group(1), re.S)] == FIXED_DETAILS[ident]
    assert block.group(1).count("<p") == len(FIXED_DETAILS[ident]), "有一行没带英文"
