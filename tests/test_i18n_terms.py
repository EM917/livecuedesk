"""术语表 tests/i18n_terms.tsv 的三道检查：格式、和代码对得上、英文界面里没有「不许用」的写法。

这份表是英文界面用词的源头（改词先改它，再改代码）。四列：zh（中文词）、En（英文定论）、
avoid（不许用的英文写法，多个用 " | " 隔开）、why（一句理由）。

- 格式：表头、四列、zh 不重复、En 不空、why 不超过 40 个字。
- 对得上代码：每行的 En 在 web/*.js、web/*.html、app/*.py、main.py 里至少出现一次（整词、不分大小写），
  防止表和代码各改各的。En 里的 {…} 是占位符，" · " 是拼起来的分隔：把它们切开，每一段文字都要在代码里出现
  （代码里这些句子是一段一段拼出来的）。找不到的在 NOT_IN_CODE 里逐条写理由，表里多出已经找得到的也报错。
- 不许用：英文界面字（L()/LN() 的英文臂、data-en*，抽法用 tools/i18n_pairs.py 现成的；标成数据的区域不查，
  认法同 tests/i18n_rules.py 的 R7）里不许出现 avoid 写法。这是字样检查，挡不住存心绕的。
  avoid 只收不会在别处正常出现的写法，所以这一列比「不用」的完整清单短。

按钮名中→英的那张表（tests/i18n_rules.py 的 UI_NAMES，R6）照旧在原处；这里只核对两边都有的中文词，英文要一致。
"""
import re
from pathlib import Path

from tests import i18n_rules as rules
from tools import i18n_pairs as P

ROOT = P.REPO_ROOT
TSV = ROOT / "tests" / "i18n_terms.tsv"
HEADER = ["zh", "En", "avoid", "why"]
CODE_PATTERNS = rules.PAIR_SOURCES            # web/*.js、web/*.html、app/*.py、main.py
WHY_MAX = 40

# 表里的 En 在代码里整词找不到的几行：zh -> 理由。每条都要说清为什么，不许整类放过。
NOT_IN_CODE = {
    "查流地址": "动词原形 look up 在代码里只以 looks up、Looking up 的变形出现，整词对不上；用法已落在代码里",
    "评论流": "表里写的是「实在需要时才说」，代码里目前没有用到 comment stream 这个词组",
    "文件与文件夹": "macOS 系统设置里的原名；程序的句子只指到 Full Disk Access 那一页，没有写到这一项",
    "先用终端打开": "这个按钮在 .app 启动器里，不在上面搜的几类文件里",
    "序号": "写法是 # 加数字，没有字母可搜",
}

# 英文界面字里允许出现 avoid 写法的地方：(zh, avoid 写法) -> 理由。现在一条都没有。
AVOID_EXCEPTIONS = {}


# ---- 读表 ---------------------------------------------------------------------------------

def load_terms(path=TSV):
    """返回 (表头, [(行号, [zh, En, avoid, why])])。# 开头和空行不算。"""
    header, rows = None, []
    for n, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        cells = line.split("\t")
        if header is None:
            header = cells
        else:
            rows.append((n, cells))
    return header, rows


def _terms():
    return [dict(line=n, zh=c[0], en=c[1], avoid=[a for a in c[2].split(" | ") if a], why=c[3])
            for n, c in load_terms()[1]]


def _word(text):
    """整词：两边不能是字母。不分大小写。"""
    return re.compile(r"(?<![A-Za-z])" + re.escape(text) + r"(?![A-Za-z])", re.I)


def _fragments(en):
    """En 里要在代码里找的文字段：按 {…} 和 " · " 切开，只留带字母的。"""
    return [x.strip() for x in re.split(r"\{[^{}]*\}| · ", en) if re.search(r"[A-Za-z]", x)]


# ---- 格式 ---------------------------------------------------------------------------------

def test_the_terms_file_has_four_columns_and_well_formed_rows():
    header, rows = load_terms()
    assert header == HEADER, header
    assert len(rows) >= 100, len(rows)            # 防空转：表读空了，下面的逐行检查就什么都没查
    problems = []
    for n, cells in rows:
        if len(cells) != 4:
            problems.append("第 {} 行有 {} 列，要 4 列".format(n, len(cells)))
            continue
        zh, en, avoid, why = cells
        if not zh.strip():
            problems.append("第 {} 行 zh 是空的".format(n))
        if not en.strip():
            problems.append("第 {} 行（{}）En 是空的".format(n, zh))
        if P.CJK.search(en) or any(P.CJK.search(a) for a in avoid.split(" | ")):
            problems.append("第 {} 行（{}）En 或 avoid 里有中文：avoid 只写英文写法".format(n, zh))
        if not why.strip() or len(why) > WHY_MAX:
            problems.append("第 {} 行（{}）why 要一句话、不超过 {} 个字（现在 {} 个）".format(n, zh, WHY_MAX, len(why)))
        if re.search(r"docs/|§", why):
            problems.append("第 {} 行（{}）why 在指文档：那些文档不在仓库里".format(n, zh))
        if avoid.strip() != avoid or any(not a.strip() for a in avoid.split(" | ") if avoid):
            problems.append("第 {} 行（{}）avoid 里有空项或多余空格".format(n, zh))
    assert not problems, "\n".join(problems)


def test_the_zh_column_has_no_repeats():
    seen, repeats = {}, []
    for t in _terms():
        if t["zh"] in seen:
            repeats.append("第 {} 行和第 {} 行 zh 都是「{}」".format(seen[t["zh"]], t["line"], t["zh"]))
        seen[t["zh"]] = t["line"]
    assert len(seen) >= 100, len(seen)
    assert not repeats, "\n".join(repeats)


def test_an_avoid_form_is_never_a_canonical_term_itself():
    """某行的 avoid 不能就是它自己或别行的 En（不分大小写）：否则一边要求写、一边禁止写。"""
    terms = _terms()
    canonical = {t["en"].lower(): t["zh"] for t in terms}
    clashes = [(t["zh"], a, canonical[a.lower()]) for t in terms for a in t["avoid"] if a.lower() in canonical]
    assert sum(len(t["avoid"]) for t in terms) >= 100       # 防空转：avoid 列读空了
    assert not clashes, clashes


# ---- 对得上代码 ---------------------------------------------------------------------------

def _code_text():
    parts = [(ROOT / p).read_text(encoding="utf-8") for p in P.source_files(ROOT, CODE_PATTERNS)]
    # JS 源码里的撇号写成 ’：还原成字面的 ’ 再比
    return "\n".join(parts).replace("\\u2019", "’")


def test_every_english_term_in_the_file_is_used_in_the_code():
    code = _code_text()
    assert _word("Flash Sale").search(code) and _word("Startup Check").search(code), "没读到代码，检查本身坏了"
    missing, checked = [], 0
    for t in _terms():
        if t["zh"] in NOT_IN_CODE:
            continue
        frags = _fragments(t["en"])
        checked += 1
        absent = [f for f in frags if not _word(f).search(code)]
        if not frags or absent:
            missing.append("第 {} 行 {} → {}：代码里找不到 {}".format(t["line"], t["zh"], t["en"], absent or "（没有可搜的字）"))
    assert checked >= 100, checked
    assert not missing, "\n".join(missing)


def test_the_not_in_code_list_has_no_stale_entries():
    code = _code_text()
    by_zh = {t["zh"]: t for t in _terms()}
    stale = []
    for zh, why in NOT_IN_CODE.items():
        assert why.strip()
        t = by_zh.get(zh)
        if t is None:
            stale.append("{}：表里已经没有这个词，从 NOT_IN_CODE 里删掉".format(zh))
            continue
        frags = _fragments(t["en"])
        if frags and all(_word(f).search(code) for f in frags):
            stale.append("{} → {}：现在代码里找得到了，从 NOT_IN_CODE 里删掉".format(zh, t["en"]))
    assert not stale, "\n".join(stale)


def test_terms_that_also_sit_in_the_button_name_table_agree_with_it():
    """UI_NAMES（R6）里的中文词，表里也有的，英文要一致（不分大小写）：两张表不能各说各的。"""
    by_zh = {t["zh"]: t["en"] for t in _terms()}
    both = sorted(set(rules.UI_NAMES) & set(by_zh))
    assert len(both) >= 20, both               # 防空转：现在两边都有的有二三十个
    differ = [(zh, rules.UI_NAMES[zh], by_zh[zh]) for zh in both
              if rules.UI_NAMES[zh].lower() != by_zh[zh].lower()]
    assert not differ, differ


# ---- 英文界面里没有「不许用」的写法 -------------------------------------------------------

def _html_english(path, src):
    """HTML 里的英文界面字：data-en、data-en-html、data-en-title 一类。数据区（R7）里的不算：
    元素自己或祖先标了 translate="no" / class i18n-data，里面的文字和子孙的属性都跳过；
    元素自己的 title / aria-label / placeholder / alt 照查（自己是数据区也查）。"""
    out = []
    for el in P.iter_elements(P.parse_html(src)):
        ancestor_data, node = False, el.parent
        while isinstance(node, P.Node):
            ancestor_data = ancestor_data or P.is_data_region(node)
            node = node.parent
        inside_data = ancestor_data or P.is_data_region(el)
        if el.has("data-en-html"):
            if not inside_data:
                out.append((path, el.line, P.collapse(P.text_content(P.parse_html(el.get("data-en-html") or "")))))
        elif el.has("data-en") and not inside_data:
            out.append((path, el.line, P.collapse(el.get("data-en"))))
        for attr in P.I18N_ATTRS:
            if el.has("data-en-" + attr) and not ancestor_data:
                out.append((path, el.line, P.collapse(el.get("data-en-" + attr))))
    return out


def english_ui_strings(path, src):
    """一个文件里的英文界面字：[(文件, 行, 英文)]。Python 和 JS 用 tools/i18n_pairs.py 抽的 L()/LN() 英文臂。"""
    if path.endswith(".html"):
        return _html_english(path, src)
    return [(path, p.line, en) for p in P.pairs_of(path, src) for en in p.ens]


def _all_english():
    out = []
    for path in P.source_files(ROOT, CODE_PATTERNS):
        out.extend(english_ui_strings(path, P.read(path, ROOT)))
    return out


def test_no_avoid_form_appears_in_the_english_ui_text():
    strings = _all_english()
    assert len(strings) >= 1000, len(strings)            # 防空转：抽到的英文界面字比这少，说明抽取坏了
    terms = _terms()
    forms = [(t["zh"], a) for t in terms for a in t["avoid"]]
    assert len(forms) >= 100, len(forms)
    hits = []
    for zh, form in forms:
        rx = _word(form)
        for path, line, en in strings:
            if rx.search(en) and (zh, form) not in AVOID_EXCEPTIONS:
                hits.append("{}:{} 「{}」的 avoid 写法 “{}”：{!r}".format(path, line, zh, form, en[:80]))
    assert not hits, "\n".join(hits)


def test_the_avoid_exceptions_are_still_needed():
    strings = _all_english()
    stale = []
    for (zh, form), why in AVOID_EXCEPTIONS.items():
        assert why.strip()
        rx = _word(form)
        if not any(rx.search(en) for _, _, en in strings):
            stale.append("({!r}, {!r}) 已经不出现了，从 AVOID_EXCEPTIONS 里删掉".format(zh, form))
    assert not stale, "\n".join(stale)


def test_the_avoid_matcher_and_the_extractor_work_on_fixtures():
    """检查器自己坏了（正则写错、数据区没跳过）时，上面那条会静默变成「什么都没查到」，所以两头都要钉。"""
    rx = _word("Phone view")
    assert rx.search("Open the phone view page")           # 不分大小写
    assert not rx.search("Phone Viewing is on")            # 整词：Viewing 不算
    assert not rx.search("Phone Viewer")                   # 另一个词（它在 Phone Viewing 那行的 avoid 里单独列着）
    assert _word("Phone Viewer").search("Turn on Phone Viewer.")
    html = ('<button data-en="Switch Room">换</button>'
            '<span translate="no"><i data-en="Switch Room">x</i><b title="t" data-en-title="Switch Room"></b></span>'
            '<span class="i18n-data" data-en="Switch Room" data-en-title="Switch Room" title="题">y</span>')
    got = [en for _, _, en in english_ui_strings("web/x.html", html)]
    # 普通元素的 data-en 要算；数据区里的文字和子孙属性不算；数据区元素自己的 title 英文照算
    assert got == ["Switch Room", "Switch Room"], got
    py = 'x = L("换主播", "Switch Room")\n'
    assert [en for _, _, en in english_ui_strings("app/x.py", py)] == ["Switch Room"]
    js = 'el.textContent = L("换主播", "Switch Room");\n'
    assert [en for _, _, en in english_ui_strings("web/x.js", js)] == ["Switch Room"]
    # 上面三种夹具都带着 avoid 写法：真去匹配，能抓到
    assert any(_word("Switch Room").search(en) for _, _, en in english_ui_strings("web/x.html", html))
