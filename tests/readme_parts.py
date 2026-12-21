"""两份 README：README.md 是英文，README.zh-CN.md 是中文，各管各的，结构一一对应（见 tests/test_readme_pair.py）。

读 README 的测试用这里的 `readme_text()` 取其中一种语言的那份；`scan_page` 按 GitHub 的规则从一份
Markdown 里数出标题 id、片段链接和标题。
"""
import re
import unicodedata
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
README = {"en": "README.md", "zh": "README.zh-CN.md"}

_HEADING = re.compile(r"^(#{1,6}) +(.*?) *#*$")
_EXPLICIT_ID = re.compile(r'<a\s+(?:id|name)="([^"]+)"')
_FRAGMENT_LINK = re.compile(r"\]\(#([^)\s]+)\)")


def readme_text(lang="en"):
    """lang 是 "en" 或 "zh"：那一种语言的整份 README。"""
    return (REPO / README[lang]).read_text(encoding="utf-8")


def github_slug(heading):
    """GitHub 给标题生成的锚点：小写，去掉标点和符号，空格变连字符。"""
    heading = re.sub(r"`([^`]*)`", r"\1", heading)
    heading = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading)
    heading = heading.replace("**", "").replace("*", "")
    out = []
    for ch in heading.lower():
        if ch in " -":
            out.append("-")
        elif unicodedata.category(ch)[0] in "LMN" or unicodedata.category(ch) == "Pc":
            out.append(ch)
    return "".join(out)


def scan_page(text):
    """[(id, 行号, 种类)]、[(链接目标, 行号)]、[(级别, 标题, 行号)]，都按文档顺序。

    id 的规则照 GitHub：标题的 id 是 github_slug，重复的依次加 -1、-2；显式写的
    `<a id="x">` 原样；片段链接跳到第一个同 id 的元素。"""
    ids, links, headings, seen, fence = [], [], [], {}, False
    for number, line in enumerate(text.splitlines(), 1):
        if line.lstrip().startswith("```"):
            fence = not fence
            continue
        if fence:
            continue
        match = _HEADING.match(line)
        if match:
            base = github_slug(match.group(2))
            count = seen.get(base, 0)
            seen[base] = count + 1
            ids.append((base if count == 0 else "%s-%d" % (base, count), number, "heading"))
            headings.append((len(match.group(1)), match.group(2), number))
        ids += [(m.group(1), number, "anchor") for m in _EXPLICIT_ID.finditer(line)]
        links += [(m.group(1), number) for m in _FRAGMENT_LINK.finditer(line)]
    return ids, links, headings


def first_line_with_id(ids, target):
    for found, number, _kind in ids:
        if found == target:
            return number
    return None
