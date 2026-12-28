"""英文专属的版面规则只作用在英文页上（spec §11、提交 L1：挂在 html[lang="en"] 下，中文版面不动）。

最容易犯的错是选择器列表只给第一项加了前缀：
    html[lang="en"] .ctl-font .a-small, .ctl-font .a-large { display: none; }
第二项对中文页一样生效。中文页上多半看不出来，G10 也只在英文页上量版面，所以这里静态查：
一个选择器列表只要有一项带 html[lang="en"]，每一项都必须以它开头。
"""
import re
from pathlib import Path

import pytest

WEB_DIR = Path(__file__).resolve().parent.parent / "web"
EN = 'html[lang="en"]'


def selector_lists(css):
    """每条样式规则的选择器列表（@media 里面的也算；@ 规则自己的前导不算）。"""
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    out = []
    for prelude in re.findall(r"([^{}]+)\{", css):
        prelude = prelude.strip()
        if prelude and not prelude.startswith("@"):
            out.append([part.strip() for part in prelude.split(",")])
    return out


def test_selector_lists_are_read_inside_media_queries_too():
    css = """/* x, y { } */
    a, b { color: red; }
    @media (max-width: 1199px) {
      html[lang="en"] .p,
      .q { display: none; }
    }
    @keyframes k { to { opacity: 1; } }"""
    assert selector_lists(css) == [["a", "b"], ['html[lang="en"] .p', ".q"], ["to"]]


@pytest.mark.parametrize("name", ["style.css", "viewer.css"])
def test_english_only_rules_never_reach_the_chinese_page(name):
    lists = selector_lists((WEB_DIR / name).read_text(encoding="utf-8"))
    english = [sel for sel in lists if any(EN in part for part in sel)]
    assert english, "{} 里一条英文专属的规则都没找到，检查解析".format(name)
    leaked = [sel for sel in english if not all(part.startswith(EN) for part in sel)]
    assert not leaked, "{}：这些选择器列表里有一项没带 {} 前缀，会连中文页一起改：{}".format(
        name, EN, leaked)


# L1 落下的英文专属规则（spec §11 第 1、2、4、7 条，外加「品牌标签先让」）。删掉任何一条，
# 英文顶栏在 G10 的五档宽度上就又放不下了——而 G10 只在 CI 的 macOS 跑器上跑
# 直播画面换新布局后，顶栏的几条英文专属规则没有对应物了（品牌先缩、小格按宽度换样子、换主播只剩图标，现在对两种语言一视同仁，
# 见下面 NEW_LAYOUT_RULES）；还在的英文专属规则（正文字体、首帧先藏、中文页专属块、换主播列表的名字宽度）照旧钉着
L1_RULES = {
    "style.css": [
        'html[lang="en"] body',
        'html[lang="en"]:not(.i18n-done) body',
        'html[lang="en"] .zh-page-only',
    ],
    "viewer.css": ['html[lang="en"] body'],
}

# 原来靠英文专属规则挤进顶栏的那几件事，现在由不分语言的规则做：品牌比主播名先缩、小格各档宽度的样子（简称 + 灯 + 字 /
# 数字 / 只有图标）、换主播窄了只剩图标。删掉任何一条，状态条在 1200 / 960 / 860 这几档上就又放不下了。
# 具体宽度和数值在 tests/live-bar.test.mjs、float-button.test.mjs、flash-button.test.mjs 里钉住
NEW_LAYOUT_RULES = [
    ".active-brand-tag",
    ".active-brand-tag:not(.hidden)",
    ".chip-state",
    ".chip-n",
    ".chip-name",
    ".chip .i",
    "#switch-btn .lbl",
    "#switch-btn .i",
]


@pytest.mark.parametrize("name", sorted(L1_RULES))
def test_the_english_layout_rules_are_there(name):
    selectors = {part for sel in selector_lists((WEB_DIR / name).read_text(encoding="utf-8"))
                 for part in sel}
    missing = [s for s in L1_RULES[name] if s not in selectors]
    assert not missing, "{} 里少了这些英文版面规则：{}".format(name, missing)


# 中文专属的规则（以前是顶栏「浮窗」两个字）挂在 html[lang^="zh"] 下，
# 同样的陷阱：选择器列表只给第一项加前缀，第二项就连英文页一起改了。写法和上面英文那条一样。
# 换新布局后小格（含浮窗、闪购）按宽度换样子，两种语言走同一套规则，style.css 里已经没有中文专属的规则了；
# 解析和检查本身仍然钉着（下面先用一段现成的样式表验一遍），再加一条：以后谁再写中文专属规则，每一项都得带前缀
ZH = 'html[lang^="zh"]'


def test_chinese_only_rules_never_reach_the_english_page_parser_check():
    css = """a { color: red; }
    html[lang^="zh"] .p, .q { display: none; }
    html[lang^="zh"] .r { display: none; }"""
    chinese = [sel for sel in selector_lists(css) if any(ZH in part for part in sel)]
    assert chinese == [['html[lang^="zh"] .p', ".q"], ['html[lang^="zh"] .r']]
    assert [sel for sel in chinese if not all(part.startswith(ZH) for part in sel)] == [['html[lang^="zh"] .p', ".q"]]


def test_chinese_only_rules_never_reach_the_english_page():
    lists = selector_lists((WEB_DIR / "style.css").read_text(encoding="utf-8"))
    chinese = [sel for sel in lists if any(ZH in part for part in sel)]
    leaked = [sel for sel in chinese if not all(part.startswith(ZH) for part in sel)]
    assert not leaked, "这些选择器列表里有一项没带 {} 前缀，会连英文页一起改：{}".format(ZH, leaked)


def rules_with_media(css):
    """[(外面包着的 @ 规则前导或 "", [选择器…], {属性: 值})]：只认这份样式表的写法（规则不嵌套，@media 里面是普通规则）。"""
    text = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    out, stack, prelude, i = [], [], "", 0
    while i < len(text):
        ch = text[i]
        if ch == "{":
            head = " ".join(prelude.split())
            prelude = ""
            if head.startswith("@"):
                stack.append(head)
                i += 1
                continue
            end = text.index("}", i)
            decl = {}
            for part in text[i + 1:end].split(";"):
                if ":" in part:
                    key, value = part.split(":", 1)
                    decl[key.strip()] = " ".join(value.split())
            out.append((" ".join(stack), [p.strip() for p in head.split(",")], decl))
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


def test_rules_with_media_reads_the_media_condition_of_each_rule():
    css = """/* @media (x) { .z { a: b } } */
    .a { display: none; }
    @media (max-width: 959.98px) {
      .b, .c { display: block; }
      .d { display: none; }
    }
    .e { color: red; }"""
    assert rules_with_media(css) == [
        ("", [".a"], {"display": "none"}),
        ("@media (max-width: 959.98px)", [".b", ".c"], {"display": "block"}),
        ("@media (max-width: 959.98px)", [".d"], {"display": "none"}),
        ("", [".e"], {"color": "red"}),
    ]


# 换主播窄了只剩图标：真正起作用的是窄于 960px 那一档里的两条（图标露出、字藏起来），平时图标藏着。
# 只查选择器名出没出现（上一条）的话，把这两条挪出 @media、换了声明、或换了断点都照样过——这里三样一起钉
SWITCH_BTN_RULES = [
    ("", "#switch-btn .i", {"display": "none"}),
    ("@media (max-width: 959.98px)", "#switch-btn .i", {"display": "block"}),
    ("@media (max-width: 959.98px)", "#switch-btn .lbl", {"display": "none"}),
]


@pytest.mark.parametrize("at,selector,want", SWITCH_BTN_RULES)
def test_the_switch_button_drops_its_label_below_960(at, selector, want):
    rules = rules_with_media((WEB_DIR / "style.css").read_text(encoding="utf-8"))
    merged = {}
    for rule_at, sels, decl in rules:
        if rule_at == at and selector in sels:
            merged.update(decl)
    for key, value in want.items():
        assert merged.get(key) == value, "{} {} 的 {} 是 {}，要 {}".format(at or "（顶层）", selector, key, merged.get(key), value)
    # 顶层不许把字藏掉（不然宽窗口也只剩图标）；字只在那一档藏
    top_lbl = {}
    for rule_at, sels, decl in rules:
        if rule_at == "" and "#switch-btn .lbl" in sels:
            top_lbl.update(decl)
    assert top_lbl.get("display") != "none", "宽窗口里换主播的字不该被藏"


def test_the_chip_label_rules_do_not_depend_on_the_page_language():
    """原来中文页的「浮窗」「闪购」两个字要靠中文专属规则露出来（删掉就又只剩图标）。现在小格各档宽度的样子不分语言：
    这些规则都在，而且没有哪一条是只给某一种语言的（挂 html[lang…] 的）。换主播那两条的断点和声明见上一条。"""
    lists = selector_lists((WEB_DIR / "style.css").read_text(encoding="utf-8"))
    selectors = {part for sel in lists for part in sel}
    missing = [s for s in NEW_LAYOUT_RULES if s not in selectors]
    assert not missing, "style.css 里少了这些不分语言的版面规则：{}".format(missing)
    chip_rules = [sel for sel in lists if any(("chip" in part or "#float-btn" in part or "#flash-btn" in part
                                                or "#switch-btn" in part or "active-brand-tag" in part) for part in sel)]
    assert chip_rules
    # 唯一的例外：只有英文那句「No usable terms」长到放不下，中文照常写
    english_only = [['html[lang="en"] #alert-btn.no-terms .chip-state']]
    assert [sel for sel in chip_rules if any("html[lang" in part for part in sel)] == english_only, "小格、品牌、换主播的规则不该只给一种语言"


def test_app_js_still_sets_the_alert_tag_body_class_style_no_longer_uses_it():
    """样式已不用，只钉 JS 行为。以前：样式表选不到兄弟的兄弟（标签在 .brand、按钮在 .controls），has-alert-tag 只能由脚本
    给 body 加；脚本里没人加，:not(.has-alert-tag) 就永远成立，报警标签亮着时「浮窗」两个字照样挤进已经满的顶栏。
    直播画面换成状态条以后，style.css 里已经没有规则用 has-alert-tag（报警开着看得见的是报警小格 #alert-btn.lit 的绿灯，
    样式是 .chip.lit .lamp）；app.js 照旧切这个类，这里只钉脚本还在切。要不要连脚本一起删，由网页作者定。"""
    js = (WEB_DIR / "app.js").read_text(encoding="utf-8")
    assert re.search(r'document\.body\.classList\.toggle\("has-alert-tag",\s*!!show\)', js)


# 窄处、长英文下量出来会挤坏的几处：版面要开真页面看，这里只钉规则还在、挂在哪一档。(外面的 @ 规则, 选择器, 声明)
FIT_RULES = [
    ('', '#flash-helper-head', {'flex-wrap': 'nowrap'}),
    ('', '.update-zip-note .ln-head > .dtl-btn', {'margin-left': 'auto'}),
    ('', '.cmt-item.redoing .cmt-head > .cmt-time', {'visibility': 'hidden'}),
    ('', '.cmt-item.redo-failed .cmt-head > .cmt-time', {'visibility': 'hidden'}),
    ('', '#flash-alerts', {'max-height': 'var(--flash-alerts-h)', 'overflow-y': 'auto', 'padding-bottom': 'var(--flash-alerts-fade)',
                           '--flash-alerts-h': 'clamp(38px, calc(45vh - 349px), 100px)', '--flash-alerts-fade': '16px'}),
    ('@media (max-height: 859.98px)', '#flash-cell #flash-alerts', {'--flash-alerts-fade': '6px', 'min-height': 'var(--flash-alerts-h)'}),
    ('@media (max-height: 859.98px)', '#flash-cell #flash-panel .ln', {'padding': '1px 0'}),
    ('', '#flash-helper-head > .ln-name', {'flex-shrink': '0'}),
    ('@media (min-width: 1200px) and (max-width: 1279.98px)', 'html[lang="en"] #alert-btn.no-terms .chip-state', {'display': 'none'}),
    ('', '.ln-value:empty', {'flex-basis': '0'}),
    ('', '.ln-name', {'max-width': 'calc(100% - var(--lamp) - 8px)'}),
    ('', '.conditions.open .banner-rest .fix-command', {'margin-right': '0'}),
    ('', '.share-head', {'gap': '6px'}),
    ('', '.share-head-right', {'gap': '6px'}),
    ('', '.switch-head', {'gap': '10px'}),
    ('', '.share-state', {'white-space': 'nowrap'}),
    ('@media (min-width: 860px)', '.summary .figs:has(> #sum-fig-renewals.hidden)', {'grid-template-columns': 'repeat(4, minmax(0, 1fr))'}),
    ('@media (min-width: 600px) and (max-width: 859.98px)', '.summary .figs:has(> #sum-fig-renewals.hidden)', {'grid-template-columns': 'repeat(2, minmax(0, 1fr))'}),
    ('@media (max-width: 599.98px)', '.guard-bar-view', {'font-size': '0'}),
    ('@media (max-width: 599.98px)', '.guard-bar-view::after', {'font-size': 'var(--fs-callout)'}),
    ('', '.engine-note-text', {'flex': '1 1 auto'}),
    ('', '.flash-remind-row', {'gap': '12px'}),
    ('', '.ln-plain > .ln-head > .lamp', {'visibility': 'hidden'}),
    # 这两处里有只给读屏的绝对定位字：自己不定位，它会把外层撑出一大段空白
    ('', '.alert-item', {'position': 'relative'}),
    ('', '.gev-redo-note', {'position': 'relative'}),
]   # 窄处版面规则完


def test_the_no_terms_class_is_set_by_app_js_and_used_by_style_css():
    """右栏「无可用词条」在窄一点的英文窗口里收起，靠脚本加的类和样式里用它的规则：少一头就不收了。"""
    app = (WEB_DIR / "app.js").read_text(encoding="utf-8")
    assert re.search(r'alertBtn\.classList\.toggle\("no-terms",', app), "app.js 没有给 #alert-btn 加 no-terms"
    rules = rules_with_media((WEB_DIR / "style.css").read_text(encoding="utf-8"))
    used = [sel for _, sels, _ in rules for sel in sels if "#alert-btn.no-terms" in sel]
    assert used, "style.css 里没有用到 #alert-btn.no-terms 的规则"


def test_the_narrow_layout_rules_are_there():
    rules = rules_with_media((WEB_DIR / "style.css").read_text(encoding="utf-8"))
    for at, selector, want in FIT_RULES:
        merged = {}
        for rule_at, sels, decl in rules:
            if rule_at == at and selector in sels:
                merged.update(decl)
        got = {key: merged.get(key) for key in want}
        assert got == want, "{} {}".format(at or "（顶层）", selector)
