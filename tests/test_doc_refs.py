"""文档里的引用要指得到。

写「CLAUDE.md 第八条」「docs/session-recap.md §8」「`app/xxx.py`」的人，是在指一个真实存在的地方。
文档改了标题、文件挪了位置而引用没跟着改，读的人（和智能体）就会被带到一个不存在的地方。
这几条只查「指得到」，不查引用说得对不对。

范围：git 跟踪的全部文本文件（不含本文件自己：里面要写例子）。
已经断了的先登记在 KNOWN_BROKEN（每项写哪个文件、断的是什么）让测试变绿；修好一处就把那项删掉，
表里多出已经不断的项，测试也会红（防止表越攒越长）。
"""
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SELF = "tests/test_doc_refs.py"

# 维护者文档：里面用反引号写的仓库路径也要存在
MAINTAINER_DOCS = [
    "CLAUDE.md",
    "docs/flash-status-contract.md",
    "docs/session-recap.md",
    "docs/prepush-realnames.md",
    "comment_guard/README.md",
    "docs/architecture/README.md",
]

# 能被「某份文档 §x」指到的文档（简称 -> 仓库路径）。别的 spec / 规格 / 轮廓不在仓库里，不查。
DOC_STEMS = {
    "session-recap": "docs/session-recap.md",
    "flash-status-contract": "docs/flash-status-contract.md",
}

# 已经删掉的三份维护者文档（简称 -> 原路径）。它们的要点已经搬进测试和代码注释：术语在 tests/i18n_terms.tsv，
# 写法规则在 tests/i18n_rules.py，闪购的约定在 web/flash.js、app/flash_sale.py 和各自的测试里。
# 还有谁写「i18n-style §2.6」这种指到它们的引用，就是漏改，下面的节号检查会报出来。
GONE_DOC_STEMS = {
    "i18n-style": "docs/i18n-style.md",
    "flash-sale": "docs/flash-sale.md",
    "i18n": "docs/i18n.md",
}

# 已经断了的引用：{检查种类: {(文件, 断的是什么): 理由}}。「断的是什么」和测试失败时打印的一致。
# 后面删字的人修一处删一项。
KNOWN_BROKEN = {
    "claude-md": {},
    "section": {},
    "md-path": {
        ("tests/test_prepush_realnames.py", "docs/x.md 文件不存在"):
            "不是真引用：推送前真名检查的测试里拿 docs/x.md 当示例路径，文件本来就不该存在",
        ("tests/test_agent_guard.py", "docs/flash.md 文件不存在"):
            "不是真引用：钩子测试里「写文件时带 9334 也放行」的示例命令用的路径",
        ("tests/test_agent_guard.py", "docs/ports-9333.md 文件不存在"):
            "不是真引用：钩子测试里「只是读写文件、不联网也放行」的示例命令用的路径",
    },
    "backtick": {},
}

PATH_ROOTS = ("app", "tests", "tools", "web", "flash", "docs", "benchmarks", "brands", "comment_guard")
CN_DIGITS = "零一二三四五六七八九十"


def _tracked_text_files():
    out = subprocess.run(
        ["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True
    ).stdout.decode("utf-8")
    files = {}
    for rel in out.split("\0"):
        if not rel or rel == SELF:
            continue
        p = ROOT / rel
        if not p.is_file():
            continue
        try:
            files[rel] = p.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue  # 图片、字体这类二进制
    return files


FILES = _tracked_text_files()


def _cn_to_int(s):
    """一、八、十二 -> 数字；认不出返回 None。"""
    if not s or any(c not in CN_DIGITS for c in s):
        return None
    if s == "十":
        return 10
    if s.startswith("十"):
        return 10 + CN_DIGITS.index(s[1])
    if "十" in s:
        a, _, b = s.partition("十")
        return CN_DIGITS.index(a) * 10 + (CN_DIGITS.index(b) if b else 0)
    return CN_DIGITS.index(s) if len(s) == 1 else None


def _claude_md_numbers():
    return {
        _cn_to_int(m.group(1))
        for m in re.finditer(r"^## ([零一二三四五六七八九十]+)、", FILES["CLAUDE.md"], re.M)
    }


def _section_ids(doc):
    """文档里的小节标题编号：`## 2.` -> '2'，`### 2.6 xxx` -> '2.6'。"""
    return {
        m.group(1)
        for m in re.finditer(r"^#{2,4} (\d+(?:\.\d+)*)\.?(?=\s)", FILES[doc], re.M)
    }


def _line_of(text, pos):
    return text.count("\n", 0, pos) + 1


def _add(broken, rel, token, text, pos):
    broken.setdefault((rel, token), []).append(_line_of(text, pos))


def _report(broken, kind):
    """broken: {(文件, 断的是什么): [行号]}。已登记的放过；登记了却不再断的也要报（防表越攒越长）。"""
    known = KNOWN_BROKEN[kind]
    new = sorted(k for k in broken if k not in known)
    stale = sorted(k for k in known if k not in broken)
    msg = []
    if new:
        msg.append("新断的引用（改对，或者登记进 KNOWN_BROKEN 并写明理由）：")
        msg += ["  {}（第 {} 行）：{}".format(f, "、".join(map(str, broken[(f, w)])), w) for f, w in new]
    if stale:
        msg.append("KNOWN_BROKEN[{!r}] 里这些已经不断了，把它们删掉：".format(kind))
        msg += ["  {}：{}".format(f, w) for f, w in stale]
    assert not msg, "\n".join(msg)


def test_CLAUDE_md_第N条_都有对应标题():
    nums = _claude_md_numbers()
    assert {1, 2, 3} <= nums, "没读到根 CLAUDE.md 的「## 一、」标题，检查本身坏了"
    broken = {}
    for rel, text in FILES.items():
        for m in re.finditer(r"CLAUDE\.md\s*第\s*([零一二三四五六七八九十]+)\s*条", text):
            if _cn_to_int(m.group(1)) not in nums:
                _add(broken, rel, "CLAUDE.md 第{}条：根 CLAUDE.md 没有这个标题".format(m.group(1)), text, m.start())
        for m in re.finditer(r"CLAUDE\.md\s*§\s*(\d+)", text):
            if int(m.group(1)) not in nums:
                _add(broken, rel, "CLAUDE.md §{}：根 CLAUDE.md 没有第 {} 个标题".format(m.group(1), m.group(1)), text, m.start())
    _report(broken, "claude-md")


_DOC_REF = re.compile(
    r"(?<![\w-])(?P<stem>i18n-style|flash-sale|session-recap|flash-status-contract|i18n)"
    r"(?:\.md)?\s*§\s*(?P<first>\d+(?:\.\d+)?)"
    # 同一份文档后面接着的「、§3 F」「–§2.4」
    r"(?P<more>(?:[^\S\n]*(?:第\s*\d+\s*[行条]|#\d+[a-z]?(?:[–-]#\d+)?|[A-Z]\d*)?[^\S\n]*[、，,–][^\S\n]*§\s*\d+(?:\.\d+)?)*)"
)


def test_某份文档的_节号_都有对应小节标题():
    sections = {stem: _section_ids(path) for stem, path in DOC_STEMS.items()}
    assert {"1", "8"} <= sections["session-recap"], "没读到小节标题，检查本身坏了"
    broken = {}
    for rel, text in FILES.items():
        for m in _DOC_REF.finditer(text):
            stem = m.group("stem")
            nums = [m.group("first")] + re.findall(r"§\s*(\d+(?:\.\d+)?)", m.group("more"))
            for n in nums:
                if stem in GONE_DOC_STEMS:
                    _add(broken, rel, "{} §{}：{} 已经删了，引用要改成指向测试或代码".format(stem, n, GONE_DOC_STEMS[stem]), text, m.start())
                elif n not in sections[stem]:
                    _add(broken, rel, "{} §{}：{} 里没有这个小节标题".format(stem, n, DOC_STEMS[stem]), text, m.start())
    _report(broken, "section")


def test_指向已删文档的引用写法会被节号检查认出来():
    """上面那条对 GONE_DOC_STEMS 的分支只有真有人写了这种引用才会触发；这里用造出来的句子证明正则认得它们，
    简称表里留着的文档则不在 GONE 里。"""
    for text in ("见 i18n-style §2.6", "docs/flash-sale.md §9.4", "docs/i18n.md §3", "i18n §1"):
        m = _DOC_REF.search(text)
        assert m and m.group("stem") in GONE_DOC_STEMS, text
    m = _DOC_REF.search("docs/session-recap.md §8")
    assert m and m.group("stem") in DOC_STEMS and m.group("stem") not in GONE_DOC_STEMS


_MD_PATH = re.compile(r"(?<![\w./~-])((?:" + "|".join(PATH_ROOTS) + r")/[\w./-]*[\w-]\.md)\b")


def test_提到的仓库内_md_路径都存在():
    broken = {}
    for rel, text in FILES.items():
        for m in _MD_PATH.finditer(text):
            if not (ROOT / m.group(1)).is_file():
                _add(broken, rel, "{} 文件不存在".format(m.group(1)), text, m.start())
    _report(broken, "md-path")


_BACKTICK = re.compile(r"`([^`\n]+)`")
_SKIP_CHARS = set("*<{…")


def _path_of_backtick(content):
    """反引号里的第一段若是仓库路径就返回它（去掉 :行号、::名字、#锚点、结尾标点），否则 None。"""
    if any(c in content for c in _SKIP_CHARS):
        return None
    token = content.split()[0] if content.split() else ""
    token = re.split(r"[:#(]", token, maxsplit=1)[0].rstrip(",;.。，；、）)")
    if not token.startswith(tuple(r + "/" for r in PATH_ROOTS)):
        return None
    if not re.fullmatch(r"[\w./-]+", token):
        return None
    return token


def test_维护者文档里反引号写的仓库路径都存在():
    broken = {}
    for rel in MAINTAINER_DOCS:
        text = FILES[rel]
        for m in _BACKTICK.finditer(text):
            path = _path_of_backtick(m.group(1))
            if path and not (ROOT / path).exists():
                _add(broken, rel, "`{}` 路径不存在".format(path), text, m.start())
    _report(broken, "backtick")
