"""R13–R16：英文界面字的写法（标点、Title Case、&、数字和单位）。

规则数据在 tests/i18n_rules.py（R13_CHECKS、TITLE_*、R15_CHECKS、R16_CHECKS、STYLE_EXCEPTIONS），
这里是执行的地方。抽英文臂用的是 tools/i18n_pairs.py 的同一套（pairs_of、iter_elements），
不另写一套正则去抓英文界面字。

都是字样检查，挡不住存心绕的（比如把省略号拆成两个字符、把数字写成英文单词）。
闪购用户脚本（flash/tiktok-flash-sale-autoroll.user.js）的英文自带一张表、不走 L()，这几条检查管不到它，
它由 tests/flash-panel-look.test.mjs 钉着。
Python 与 HTML 的英文臂里变量是 {} 占位符，看得见；JS 的英文臂里变量不在文字里，
所以「要看变量旁边字符」的几条（括号前后的空格、数字和单位）对带变量的 JS 英文臂跳过。

每条检查都带防空转：先断言抽到了现在成立的条数，再断言「没有违例」；
另有小夹具证明每条规则真的会拦、该放的会放（检查器自己坏了，全仓那几条会静默变成什么都没查）。"""
import re

from tests import i18n_rules as rules
from tools import i18n_pairs as P

_FIELD = re.compile(r"\{[^{}]*\}")


# ---- 抽英文臂 -----------------------------------------------------------------------------

def _all_pairs():
    pairs = []
    for path in P.source_files():
        pairs.extend(P.pairs_of(path, P.read(path)))
    return pairs


def _english_arms(pair):
    """[(英文臂, 能不能看变量旁边的字符)]。JS 里带变量的英文臂看不到变量，旁边的字符是拼在一起的。"""
    arms = []
    for i, en in enumerate(pair.ens):
        lost = pair.lang == "js" and bool(pair.fields) and bool(pair.fields[1][i])
        arms.append((en, not lost))
    return arms


def labelled_problems(rule, text, sees_fields=True):
    """[(哪一条检查的说明, 违例说明)]，空表示过。"""
    text = _FIELD.sub("{}", text)
    out = []
    for label, rx, ignore, needs_fields in rules.STYLE_CHECKS[rule]:
        if needs_fields and not sees_fields:
            continue
        probe = ignore.sub("", text) if ignore else text
        m = rx.search(probe)
        if m:
            out.append((label, "{}（{!r}）".format(label, m.group())))
    return out


def text_problems(rule, text, sees_fields=True):
    """一句英文在 R13 / R15 / R16 里的违例说明（列表，空表示过）。"""
    return [msg for _label, msg in labelled_problems(rule, text, sees_fields)]


def style_violations(pairs, rule):
    """[(路径, 行, 中文臂, 哪一条检查, 说明)]，还没扣掉例外登记。"""
    out = []
    for p in pairs:
        if p.problem:
            continue
        for en, sees in _english_arms(p):
            for label, msg in labelled_problems(rule, en, sees):
                out.append((p.path, p.line, p.zh_key, label, "{}：{!r}".format(msg, en[:70])))
    return out


def _unexcused(pairs, rule):
    allowed = rules.STYLE_EXCEPTIONS.get(rule, {})
    return [v for v in style_violations(pairs, rule) if (v[2], v[3]) not in allowed]


def _show(violations):
    return "\n".join("{}:{}  {}".format(v[0], v[1], v[4]) for v in violations)


# ---- Title Case --------------------------------------------------------------------------

def title_case_problems(text):
    """这句按钮/标题字里不该小写开头的词。小词（rules.TITLE_SMALL_WORDS）在中间可以小写，
    括号里的补充说明、{占位符}、@名字、数字、文件名、专有名词（rules.TITLE_KEEP_LOWER）不查。"""
    words = text.split(" ")
    depth, bad = 0, []
    for i, word in enumerate(words):
        before = depth
        depth += word.count("(") - word.count(")")
        if before > 0 or depth > 0 or "(" in word or ")" in word:
            continue
        core = re.sub(r"^[^\w@{]+", "", word)
        if not core or core[0] in "@{" or core[0].isdigit() or "{" in core:
            continue
        bare = core.strip(".,?…:")
        if "." in bare or bare in rules.TITLE_KEEP_LOWER:
            continue                                                  # 文件名（glossary.txt）、专有名词
        for part in core.split("-"):
            part = part.strip(".,?…:")
            if not part or not part[0].isalpha() or part[0].isupper():
                continue
            if part in rules.TITLE_SMALL_WORDS and 0 < i < len(words) - 1:
                continue
            bad.append(part)
    return bad


def _button_and_heading_texts():
    """[(路径, 行, 标签, 英文字)]：HTML 里 button 和 h1–h6 的 data-en。"""
    out = []
    for path in P.source_files():
        if not path.endswith(".html"):
            continue
        for el in P.iter_elements(P.parse_html(P.read(path))):
            if el.tag in rules.TITLE_CASE_TAGS and el.has("data-en"):
                out.append((path, el.line, el.tag, P.collapse(el.get("data-en"))))
    return out


# ---- 全仓 ---------------------------------------------------------------------------------

def test_the_extraction_finds_what_the_style_checks_need():
    # 防空转：抽取坏了，下面几条全仓检查会静默变成「什么都没查、全过」
    pairs = _all_pairs()
    arms = [en for p in pairs if not p.problem for en, _ in _english_arms(p)]
    # 只读扫描的真数：1587 对、1661 个英文臂、230 个 HTML 对、43 个按钮和标题、51 条 UI_NAMES；下限留约一成余量
    assert len(pairs) >= 1430, len(pairs)
    assert len(arms) >= 1490, len(arms)
    assert sum(p.lang == "html" for p in pairs) >= 200
    assert len(_button_and_heading_texts()) >= 35
    assert len(rules.UI_NAMES) >= 40


def test_r13_punctuation_in_english_ui_text():
    violations = _unexcused(_all_pairs(), "R13")
    assert not violations, "R13 标点：\n" + _show(violations)


def test_r14_buttons_and_headings_are_title_case():
    items = _button_and_heading_texts()
    assert len(items) >= 35, len(items)                                 # 防空转
    ended = ["{}:{} <{}> {!r}".format(path, line, tag, text) for path, line, tag, text in items
             if text.rstrip()[-1:] in ("…", ".")]
    assert not ended, "{}：{}".format(rules.R13_NO_END_MARK, "; ".join(ended))
    bad = ["{}:{} <{}> {!r} 里小写开头的词 {}".format(path, line, tag, text, title_case_problems(text))
           for path, line, tag, text in items if title_case_problems(text)]
    bad += ["tests/i18n_rules.py UI_NAMES {!r} -> {!r} 里小写开头的词 {}".format(
                zh, en, title_case_problems(en))
            for zh, en in rules.UI_NAMES.items() if title_case_problems(en)]
    assert not bad, "R14 Title Case：\n" + "\n".join(bad)


def test_r15_ampersand_and_and_or():
    violations = _unexcused(_all_pairs(), "R15")
    assert not violations, "R15 & 和 and/or：\n" + _show(violations)


def test_r16_numbers_and_units():
    violations = _unexcused(_all_pairs(), "R16")
    assert not violations, "R16 数字和单位：\n" + _show(violations)


def test_every_registered_exception_is_still_needed():
    # 例外清单不许过期：登记了却已经没有违例的，说明那句改好了，该把登记删掉
    pairs = _all_pairs()
    for rule, table in rules.STYLE_EXCEPTIONS.items():
        assert rule in rules.STYLE_CHECKS, rule
        hit = {(v[2], v[3]) for v in style_violations(pairs, rule)}
        labels = {c[0] for c in rules.STYLE_CHECKS[rule]}
        for key, reason in table.items():
            assert reason.strip(), "例外要写理由：{!r}".format(key)
            assert key[1] in labels, "{} 没有这一条检查：{!r}".format(rule, key[1])
            assert key in hit, "{} 的例外 {!r} 已经没有违例了，删掉这条登记".format(rule, key)


# ---- 夹具：每条规则真的会拦，该放的会放 ------------------------------------------------------

_BAD = {
    "R13": ["Connecting...", "Connecting …", 'Click "Start"', "Don't stop", "Stopped!",
            "Stopped — see below", "Please wait", "Oops, that failed", "Spanish + English(default)",
            "Spanish + English ( default )", "Error: it failed"],
    "R15": ["Terms & Conditions", "Pick one and/or both"],
    "R16": ["Free 120GB", "Waited 12sec", "Waited {}min", "Progress 82 %", "Waited 5 mins",
            "Downloaded 12000 items"],
}
_GOOD = {
    "R13": ["Connecting…", "Click Start", "Don’t stop", "Stopped. See below.", "Stopped—see below",
            "Spanish + English (default)", "Downloaded {} of {} MB ({:.0f}%)"],
    "R15": ["Open System Settings > Privacy & Security", "Pick one or both"],
    "R16": ["Free 120.0 GB", "Waited 12 sec", "Waited {} min", "Progress 82%", "1,234 items",
            "TikTok didn’t provide a stream URL (code 4003110).", "Since 2026", "Can’t reach 127.0.0.1:9334"],
}


def test_each_rule_catches_its_bad_samples_and_lets_the_good_ones_through():
    for rule, samples in _BAD.items():
        for text in samples:
            assert text_problems(rule, text), "{} 该拦没拦：{!r}".format(rule, text)
    for rule, samples in _GOOD.items():
        for text in samples:
            assert not text_problems(rule, text), "{} 不该拦：{!r} -> {}".format(
                rule, text, text_problems(rule, text))


def test_an_exception_only_releases_the_one_check_it_names():
    # 登记的是（中文臂，哪一条检查）：pip 那句再塞个感叹号，照样报
    zh = '在终端里执行："{}" -m pip install{} "{}"{}'
    en = 'run this in Terminal: "{}" -m pip install{} "{}"{}'
    py = lambda text: P.python_pairs("app/example.py", "x = L({!r}, {!r})\n".format(zh, text))   # noqa: E731
    assert style_violations(py(en), "R13"), "防空转：直引号本来就报"
    assert not _unexcused(py(en), "R13")
    assert [v[3] for v in _unexcused(py(en + "!"), "R13")] == ["不用感叹号"]


def test_js_english_with_variables_skips_the_neighbour_character_checks_only():
    # 带变量的 JS 英文臂里变量没了，「Moved  entries (backup: )」里的双空格和 ( ) 前后是抽取留下的，不是写错
    assert not text_problems("R13", "Moved 1 entry (backup: )", sees_fields=False)
    assert text_problems("R13", "Moved 1 entry (backup: )", sees_fields=True)
    assert text_problems("R13", "Connecting...", sees_fields=False), "不看邻字符的几条照查"
    assert text_problems("R16", "Progress 82 %", sees_fields=True)
    assert not text_problems("R16", "Progress 82 %", sees_fields=False)


def test_pairs_from_source_are_checked_the_same_way_as_the_repo():
    # 走一遍真的抽取（python_pairs / js_pairs / html_pairs）再检查，不是只测正则
    py = P.python_pairs("app/example.py", 'x = L("连接中", "Connecting...")\n')
    js = P.js_pairs("web/example.js", 'const a = L("等待", "Waited " + n + "sec");\n')
    html = P.html_pairs("web/example.html", '<button data-en="Clear history">清空</button>\n')
    assert len(py) == len(js) == len(html) == 1
    assert len(style_violations(py, "R13")) == 1
    assert not style_violations(js, "R16"), "JS 的变量拼在一起看不见，数字和单位这条对它跳过"
    spaced = P.html_pairs("web/example.html", '<p data-en="Waited 12sec">等 12 秒</p>\n')
    assert len(spaced) == 1 and len(style_violations(spaced, "R16")) == 1


def test_title_case_catches_small_and_lower_case_mistakes():
    for text in ("Clear history", "Open transcript", "Copy link", "Turn back On for This Session"):
        assert title_case_problems(text), text
    assert title_case_problems("Clear history") == ["history"]
    assert title_case_problems("Open Brands folder") == ["folder"]
    good = ["Clear History", "Switch to @user", "Jump to Latest", "Turn Back On for This Session",
            "Mark All as Read", "Clear Auto-Added", "Any (default)", "Audio (ffmpeg)", "Delete {n} Items ({size})",
            "Update Now", "Start", "Clear?", "Modules"]
    for text in good:
        assert not title_case_problems(text), "{!r} -> {}".format(text, title_case_problems(text))
    assert title_case_problems("to Start"), "小词放开头要大写"
    assert title_case_problems("Start to"), "小词放结尾要大写"


def test_chinese_punctuation_in_english_is_caught_by_the_existing_r3_rule():
    # R13 说的「英文里不许有中文标点」早由 tools/i18n_pairs.py 的 R3 查（CJK 范围含全角标点和「」），这里只证明它还在
    for en in ("Done，next", "Done。", "Click「Start」", "Done：next", "Done（ok）"):
        pairs = P.python_pairs("app/example.py", "x = L('完成', {!r})\n".format(en))
        assert len(pairs) == 1
        assert [v[2] for v in P.check_pairs(pairs)] == ["R3"], en


# ---- 不在 JS 里按字符数截断再补 …（截断统一交给 CSS 的 text-overflow: ellipsis） -----------------
# 英文句子比中文长 1.5–2 倍、一个英文字符比一个汉字窄得多：按字符数在 JS 里截断，英文会在半截处被砍掉，
# 中文却一点不受影响。要截，就写 CSS（省略号、限制行数），不要在脚本里数字符。

_CUT = r"\.(?:slice|substring|substr)\(\s*0\s*,(?:[^()]|\([^()]*\))*\)"
_DOTS = r"(?:…|\\u2026|\\u\{2026\}|\.\.\.)"
_JS_CUTS_AND_ADDS_ELLIPSIS = re.compile(
    _CUT + r"\s*\+\s*[\"'`]" + _DOTS                      # s.slice(0, n) + "…"，含 "\u2026" 写法
    + r"|`[^`]*\$\{[^}]*" + _CUT + r"[^}]*\}" + _DOTS)      # `${s.slice(0, n)}…`


def _is_comment_line(line):
    return line.lstrip().startswith(("//", "*", "/*"))


def test_no_web_script_cuts_text_by_character_count_and_adds_an_ellipsis():
    scripts = sorted(P.REPO_ROOT.glob("web/*.js"))
    assert len(scripts) >= 15, scripts                                  # 防空转：脚本真的找到了
    bad = ["{}:{}".format(path.name, n) for path in scripts
           for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1)
           if not _is_comment_line(line) and _JS_CUTS_AND_ADDS_ELLIPSIS.search(line)]
    assert not bad, "这些地方在 JS 里按字符数截断再补省略号，改成 CSS 截断：" + ", ".join(bad)


def test_the_ellipsis_cut_check_catches_the_usual_spellings():
    for line in ('x = text.slice(0, 80) + "…";', "x = t.substring(0, 80) + '...';", "x = a.slice(0,n)+`…`;",
                 'x = t.slice(0, 80) + "\\u2026";', "x = t.slice(0, 80) + '\\u{2026}';",
                 'x = t.slice(0, Math.min(n, 80)) + "…";', "x = `${s.slice(0, n)}…`;",
                 "x = `${s.slice(0, Math.min(n, 5))}...`;"):
        assert _JS_CUTS_AND_ADDS_ELLIPSIS.search(line), line
    for line in ('x = text.slice(0, 40);', 'x = a.slice(1, 5) + "…";', 'x = "…" + t.slice(0, 5);',
                 "x = `${s.slice(1, n)}…`;"):
        assert not _JS_CUTS_AND_ADDS_ELLIPSIS.search(line), line
    assert _is_comment_line('  // t.slice(0, 80) + "…"') and not _is_comment_line('x = 1; // y')
