"""两份 README（README.md 英文、README.zh-CN.md 中文）各管各的，结构一一对应，顶上互相链接，谁也不落下一节。

以前中英文挤在 README.md 一页里，靠一串显式锚点互相跳转，那时这里钉的是「整页没有重复的 id、链接落在该落的那一半」。
现在是两份文件，同样的事换成：
- 两份的标题层级、每一节的形状（表格行数、列表项数、引用块数、图、指向细文档的链接、外链）一一对应，
  谁多出一节、谁落下一节、谁少一行表，都会红；
- 顶上互相链接；
- 每份自己的页内链接都落得到自己的标题上，没有重复的 id；
- 两份里的相对链接、图、跳到别的文档的锚点都真有（也查 docs/ 下全部文档，含新建的安装文档）；
- 英文那份只用英文的图，中文那份只用中文的图；
- 旧的写法不许回来：README.md#zh、#en-…、#zh-… 这类一页两种语言时代的锚点，「中文版只剩跳转页」的说法。
"""
import re
from urllib.parse import unquote

import pytest

from tests.readme_parts import REPO, first_line_with_id, readme_text, scan_page

SCANNED_DIRS = ["docs", "comment_guard", "brands", "app", "tools", "web", "flash", ".github"]
SCANNED_SUFFIXES = {".md", ".py", ".js", ".mjs", ".html", ".yml", ".sh"}
# 一页两种语言时代的写法：README.md#zh、README.md#en-…、github.com/…/livecuedesk#zh-…
OLD_ANCHOR = re.compile(r"README(?:\.md)?#(?:en|zh)(?![A-Za-z0-9])|livecuedesk/?#(?:en|zh)(?![A-Za-z0-9])")
OLD_STUB_WORDS = ["中文说明现在和英文说明放在同一页", "只留给旧书签", "README.md 里的中文部分"]

_FENCE = re.compile(r"^\s*```")
_MD_LINK = re.compile(r"\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
_HTML_LINK = re.compile(r'(?:src|href)="([^"]+)"')
_EXTERNAL = re.compile(r"^(?:https?:|mailto:)")


def _strip_fences(text):
    out, fence = [], False
    for line in text.splitlines():
        if _FENCE.match(line):
            fence = not fence
            continue
        if not fence:
            out.append(line)
    return "\n".join(out)


def _targets(text):
    body = _strip_fences(text)
    return [m.group(1) for m in _MD_LINK.finditer(body)] + [m.group(1) for m in _HTML_LINK.finditer(body)]


def _norm_target(target, lang):
    """两种语言的链接放在一起比：去掉锚点和 .zh-CN，图按语言折成同一个名字。"""
    path = target.split("#", 1)[0]
    path = path.replace(".zh-CN", "").replace("/%s/" % lang, "/L/").replace(".%s." % lang, ".L.")
    return path


def _sections(lang):
    """[(标题, 形状)]：第 0 个是第一个二级标题之前的开头部分；形状只看结构，不看字。"""
    text = readme_text(lang)
    chunks, cur = [], ["", []]
    fence = False
    for line in text.splitlines():
        if _FENCE.match(line):
            fence = not fence
        if not fence and line.startswith("## "):
            chunks.append(cur)
            cur = [line[3:], []]
            continue
        cur[1].append(line)
    chunks.append(cur)
    out = []
    for title, lines in chunks:
        body = "\n".join(lines)
        targets = _targets(body)
        shape = {
            "table_rows": sum(1 for ln in lines if ln.startswith("|")),
            "bullets": sum(1 for ln in lines if re.match(r"^- ", ln)),
            "steps": sum(1 for ln in lines if re.match(r"^\d+\. ", ln)),
            "quotes": sum(1 for ln in lines if ln.startswith(">")),
            "h3": sum(1 for ln in lines if ln.startswith("### ")),
            "images": sorted(_norm_target(t, lang) for t in re.findall(r'<img [^>]*src="([^"]+)"', body)),
            "doc_links": sorted(_norm_target(t, lang) for t in targets
                                if not _EXTERNAL.match(t) and not t.startswith("#")),
            "external": sorted(t for t in targets if _EXTERNAL.match(t)),
        }
        out.append((title, shape))
    return out


def test_the_two_readmes_have_the_same_sections():
    en, zh = _sections("en"), _sections("zh")
    assert len(en) > 10 and len(zh) > 10, "没读到该有的小节，检查本身坏了"
    assert len(en) == len(zh), (
        "两份 README 的二级标题个数要一样。英文：%s；中文：%s" % ([t for t, _s in en[1:]], [t for t, _s in zh[1:]]))
    for number, ((et, es), (zt, zs)) in enumerate(zip(en, zh)):
        for key in es:
            assert es[key] == zs[key], "第 %d 节（%s / %s）的「%s」两边对不上：\n英文 %s\n中文 %s" % (
                number, et or "开头", zt or "开头", key, es[key], zs[key])


def test_the_two_readmes_have_the_same_heading_levels():
    def levels(lang):
        return [len(m.group(1)) for m in re.finditer(r"^(#{1,6}) ", _strip_fences(readme_text(lang)), re.M)]
    assert levels("en") == levels("zh")
    # 项目名是居中的 <h1>（Markdown 的 # 标题不能居中）：每份只该有一个，且名字一样
    h1 = [re.findall(r"<h1[^>]*>(.*?)</h1>", readme_text(lang)) for lang in ("en", "zh")]
    assert h1[0] == h1[1] and len(h1[0]) == 1, h1


def test_the_readmes_link_to_each_other_at_the_top():
    en, zh = readme_text("en"), readme_text("zh")
    assert '<p align="center">English | <a href="README.zh-CN.md">中文</a></p>' in en
    assert '<p align="center"><a href="README.md">English</a> | 中文</p>' in zh
    # 要在第一个二级标题之前（读的人一打开就看得到）
    assert en.index("README.zh-CN.md") < en.index("\n## ")
    assert zh.index('href="README.md"') < zh.index("\n## ")


@pytest.mark.parametrize("lang", ["en", "zh"])
def test_no_id_is_used_twice_on_the_page(lang):
    ids, _links, _headings = scan_page(readme_text(lang))
    seen, dup = {}, {}
    for found, number, _kind in ids:
        if found in seen:
            dup.setdefault(found, [seen[found]]).append(number)
        seen.setdefault(found, number)
    assert dup == {}, "整页重名的 id（行号）：%s" % dup


@pytest.mark.parametrize("lang", ["en", "zh"])
def test_every_in_page_link_lands_on_a_heading_of_its_own_page(lang):
    ids, links, _headings = scan_page(readme_text(lang))
    assert links, "页内链接一条都没读到，检查本身坏了"
    missing = [(number, target) for target, number in links
               if first_line_with_id(ids, unquote(target)) is None and first_line_with_id(ids, target) is None]
    assert missing == [], "找不到目标的页内链接（行号, 目标）：%s" % missing


@pytest.mark.parametrize("lang", ["en", "zh"])
def test_each_readme_uses_only_its_own_languages_pictures(lang):
    text = readme_text(lang)
    other = "zh" if lang == "en" else "en"
    srcs = re.findall(r'<img [^>]*src="([^"]+)"', text)
    assert "assets/icon-1024.png" in srcs
    for name in ("home", "live", "phone"):
        assert "assets/screenshots/%s/%s.png" % (lang, name) in srcs, name
    assert "assets/demo.%s.gif" % lang in srcs
    wrong = [s for s in srcs if "/%s/" % other in s or ".%s." % other in s]
    assert wrong == [], "%s 里用了另一种语言的图：%s" % (lang, wrong)


def test_the_chinese_readme_is_a_full_page_not_a_pointer():
    zh = readme_text("zh")
    assert len(zh.splitlines()) > 100
    for words in OLD_STUB_WORDS:
        assert words not in zh, words


def _scanned_files():
    files = [REPO / "README.md", REPO / "README.zh-CN.md", REPO / "main.py"]
    for name in SCANNED_DIRS:
        base = REPO / name
        if base.is_dir():
            files += [p for p in base.rglob("*") if p.is_file() and p.suffix in SCANNED_SUFFIXES]
    return files


def test_nothing_points_at_the_one_page_anchors_or_calls_the_chinese_readme_a_stub():
    stale = []
    for path in _scanned_files():
        text = path.read_text(encoding="utf-8", errors="replace")
        # 架构图的网页版里嵌着第三方库的说明文字，不是我们的引用
        if path.suffix == ".html" and "architecture" in path.parts:
            continue
        if OLD_ANCHOR.search(text) or any(w in text for w in OLD_STUB_WORDS):
            stale.append(str(path.relative_to(REPO)))
    assert stale == [], "这些文件还在用一页两种语言时代的写法（README.md#zh、#en-…、中文版是跳转页）：%s" % stale


# ---- 链接都指得到：两份 README 和 docs/ 下全部文档 -------------------------------------------------------
def _md_files():
    return [REPO / "README.md", REPO / "README.zh-CN.md"] + sorted((REPO / "docs").rglob("*.md"))


_ID_CACHE = {}


def _ids_of(path):
    if path not in _ID_CACHE:
        _ID_CACHE[path] = {i for i, _n, _k in scan_page(path.read_text(encoding="utf-8"))[0]}
    return _ID_CACHE[path]


def link_problems(path):
    """[(文件里写的目标, 毛病)]：相对链接和图的文件不在、指到别的 Markdown 文档的锚点不在。"""
    text = path.read_text(encoding="utf-8")
    problems = []
    for target in _targets(text):
        if not target or _EXTERNAL.match(target):
            continue
        base, _, frag = target.partition("#")
        dest = path if base == "" else (path.parent / unquote(base)).resolve()
        if not dest.exists():
            problems.append((target, "文件不存在"))
            continue
        if frag and dest.is_file() and dest.suffix == ".md":
            ids = _ids_of(dest)
            wanted = unquote(frag)
            if wanted not in ids and wanted.lower() not in {i.lower() for i in ids}:
                problems.append((target, "锚点不在 %s 里" % dest.name))
    return problems


@pytest.mark.parametrize("path", _md_files(), ids=lambda p: str(p.relative_to(REPO)))
def test_every_relative_link_and_picture_exists(path):
    assert link_problems(path) == []


def test_the_link_check_catches_a_broken_link_and_a_broken_anchor(tmp_path):
    (tmp_path / "other.md").write_text("# Title\n\n<a id=\"here\"></a>\n\n## A heading\n", encoding="utf-8")
    page = tmp_path / "page.md"
    page.write_text("[ok](other.md#a-heading) [ok2](other.md#here) [gone](nope.md) [bad](other.md#nowhere) "
                    "![img](missing.png) [ext](https://example.com/x) [dots](docs/…)", encoding="utf-8")
    got = dict(link_problems(page))
    assert set(got) == {"nope.md", "other.md#nowhere", "missing.png", "docs/…"}
    assert "锚点" in got["other.md#nowhere"]


# ---- 搬走的内容要真在新位置：README 缩短时挪进细文档的那些 -----------------------------------------------
MOVED = [
    # (文件, 一定要在里面的一句)
    ("docs/install.md", "From a terminal"), ("docs/install.md", "Updating a zip install"),
    ("docs/install.md", 'id="updating-zip"'), ("docs/install.md", "click Download below"),
    ("docs/install.md", "administrator rights"), ("docs/install.md", "--browser"),
    ("docs/install.zh-CN.md", "从命令行启动"), ("docs/install.zh-CN.md", 'id="zh-updating-zip"'),
    ("docs/install.zh-CN.md", "点首页输入框下面的「下载」"), ("docs/install.zh-CN.md", "管理员权限"), ("docs/install.zh-CN.md", "--browser"),
    ("docs/faq.md", "Update Now does not start or finish"), ("docs/faq.md", "cannot_decrypt"),
    ("docs/faq.md", "WeChat"), ("docs/faq.md", "Known limits"), ("docs/faq.md", "rnnoise-models"),
    ("docs/faq.md", "pasted on its own"), ("docs/faq.md", "Euler Stream"),
    ("docs/faq.zh-CN.md", "「一键更新」启动不了"), ("docs/faq.zh-CN.md", "cannot_decrypt"),
    ("docs/faq.zh-CN.md", "微信"), ("docs/faq.zh-CN.md", "已知限制"), ("docs/faq.zh-CN.md", "rnnoise-models"),
    ("docs/faq.zh-CN.md", "只粘贴流地址"), ("docs/faq.zh-CN.md", "Euler Stream"),
    ("docs/flash-sale-guide.md", "FlashSaleHelper/"), ("docs/flash-sale-guide.md", "300 times"),
    ("docs/flash-sale-guide.md", "remote debugging port"),
    ("docs/flash-sale-guide.zh-CN.md", "FlashSaleHelper/"), ("docs/flash-sale-guide.zh-CN.md", "300 次"),
    ("docs/flash-sale-guide.zh-CN.md", "远程调试端口"),
    ("docs/translation-engines.md", "If it finds none"), ("docs/translation-engines.md", "tuned and tested"),
    ("docs/translation-engines.zh-CN.md", "查不到"), ("docs/translation-engines.zh-CN.md", "主要按西语直播译成中文调过"),
    ("docs/comment-review.md", "up to 8"), ("docs/comment-review.zh-CN.md", "8 条"),
    ("docs/architecture/mermaid.md", "assets/audio-chain.en.svg"), ("docs/architecture/mermaid.md", "Startup Check"),
    ("docs/architecture/mermaid.zh-CN.md", "assets/audio-chain.zh.svg"), ("docs/architecture/mermaid.zh-CN.md", "启动自检"),
    ("docs/development.md", "`fsa`"), ("docs/development.md", "run_checks.sh"),
]


@pytest.mark.parametrize("rel,phrase", MOVED, ids=lambda v: v if isinstance(v, str) and len(v) < 40 else None)
def test_what_moved_out_of_the_readme_is_in_its_new_place(rel, phrase):
    assert phrase in (REPO / rel).read_text(encoding="utf-8")


# 英文版和中文版成对：docs/ 下每份文档都有另一种语言的那份，除了这几份是有意只有一种语言的
ONE_LANGUAGE_ONLY = {"development.md", "flash-status-contract.md", "prepush-realnames.md", "session-recap.md"}


def test_every_doc_has_its_other_language_twin():
    names = {p.name for p in (REPO / "docs").glob("*.md")}
    zh = {n for n in names if n.endswith(".zh-CN.md")}
    en = {n for n in names if not n.endswith(".zh-CN.md")}
    twins_of_zh = {n.replace(".zh-CN.md", ".md") for n in zh}
    assert en - ONE_LANGUAGE_ONLY == twins_of_zh, (
        "没有中文版的英文文档：%s；没有英文版的中文文档：%s" % (sorted(en - ONE_LANGUAGE_ONLY - twins_of_zh), sorted(twins_of_zh - en)))
