"""README 的加粗在 GitHub 上真的是加粗，不是两颗字面的星号。

CommonMark 的规则：`**` 能不能开始加粗、能不能结束加粗，看它两边的字符。中文里最常见的坑是
把 `**` 放在「」外面：「点**「换主播」**可以」里，前一个 `**` 左边是汉字、右边是「，不能开始；
后一个左边是」、右边是汉字，不能结束——GitHub 于是原样显示星号，还把两对之间的文字加粗了。
写成「点「**换主播**」可以」就对了（2026-09-29 用 GitHub 自己的渲染器核对过两种写法）。

这里按规范的 left/right-flanking 定义逐个检查 `**`：同一段里按出现顺序一开一合配对，
开的那个必须能开、合的那个必须能合。不引入 Markdown 库，规则本身只有几行。"""
import re
import unicodedata
from pathlib import Path

import pytest

from tests.readme_parts import readme_part

REPO = Path(__file__).resolve().parent.parent
# README.md 是一页两种语言（英文在前，从 <a id="zh"> 起是中文）；"README.md#en" / "README.md#zh" 各取一半
DOCS = ["README.md#en", "README.md#zh", "docs/engine-benchmarks.md",
        "docs/engine-benchmarks.zh-CN.md",
        # 从 README 搬出来的长节：同样的文字，同样要在 GitHub 上真的是加粗
        "docs/hardware.md", "docs/hardware.zh-CN.md",
        "docs/command-line.md", "docs/command-line.zh-CN.md",
        "docs/interface-language.md", "docs/interface-language.zh-CN.md",
        "docs/translation-engines.md", "docs/translation-engines.zh-CN.md",
        "docs/fault-tolerance.md", "docs/fault-tolerance.zh-CN.md",
        "docs/banned-terms.md", "docs/banned-terms.zh-CN.md",
        "docs/comment-review.md", "docs/comment-review.zh-CN.md",
        "docs/faq.md", "docs/faq.zh-CN.md",
        "docs/architecture/mermaid.md", "docs/architecture/mermaid.zh-CN.md"]

_CODE_SPAN = re.compile(r"(`+)(.+?)\1")
_BLOCK_START = re.compile(r"^\s*(?:[-*+] |\d+\. |#{1,6} |\||>)")


def _is_space(ch):
    return ch is None or ch.isspace()


def _is_punct(ch):
    return ch is not None and unicodedata.category(ch)[0] in "PS"


def _can_open(before, after):
    """left-flanking：后面不是空白，且（后面不是标点，或前面是空白/标点）。"""
    return not _is_space(after) and (
        not _is_punct(after) or _is_space(before) or _is_punct(before))


def _can_close(before, after):
    """right-flanking：前面不是空白，且（前面不是标点，或后面是空白/标点）。"""
    return not _is_space(before) and (
        not _is_punct(before) or _is_space(after) or _is_punct(after))


def _blocks(text):
    """(起始行号, 文本) 的段落：空行、围栏代码块、列表项/标题/表格行/引用各自断开。"""
    blocks, cur, start, fence = [], [], 0, False
    for number, line in enumerate(text.splitlines(), 1):
        if line.lstrip().startswith("```"):
            fence = not fence
            if cur:
                blocks.append((start, "\n".join(cur)))
            cur = []
            continue
        if fence:
            continue
        if not line.strip() or _BLOCK_START.match(line):
            if cur:
                blocks.append((start, "\n".join(cur)))
            cur = []
            if not line.strip():
                continue
        if not cur:
            start = number
        cur.append(line)
    if cur:
        blocks.append((start, "\n".join(cur)))
    return blocks


def bad_bold(text):
    """[(行号, 附近的文字)]：按 CommonMark 规则开不了或合不上的 `**`。"""
    out = []
    for start, block in _blocks(text):
        # 行内代码里的星号不算；反引号本身留着，它是 `**` 旁边真实的字符
        block = _CODE_SPAN.sub(lambda m: m.group(1) + "x" * len(m.group(2)) + m.group(1),
                               block)
        runs = [m.start() for m in re.finditer(r"(?<!\*)\*\*(?!\*)", block)]
        for i, pos in enumerate(runs):
            before = block[pos - 1] if pos else None
            after = block[pos + 2] if pos + 2 < len(block) else None
            ok = _can_open(before, after) if i % 2 == 0 else _can_close(before, after)
            if not ok:
                line = start + block.count("\n", 0, pos)
                out.append((line, block[max(0, pos - 12):pos + 14].replace("\n", " ")))
    return out


def _read(name):
    if name.startswith("README.md#"):
        return readme_part(name.split("#", 1)[1])
    return (REPO / name).read_text(encoding="utf-8")


@pytest.mark.parametrize("name", DOCS)
def test_bold_markers_render_as_bold(name):
    assert bad_bold(_read(name)) == []


@pytest.mark.parametrize("sample, bad", [
    ("直播中点**「换主播」**可以改听另一个主播。", True),       # 2026-09-29 审查抓到的写法
    ("直播中点「**换主播**」可以改听另一个主播。", False),
    ("开关在**「违禁词报警」**一行。", True),
    ("**违禁词报警默认是关的。** 开关在首页。", False),
    ("<a id=\"x\"></a>**Can colleagues watch?** Yes.", False),
    ("Click **Phone Viewing** in the top bar.", False),
    ("`a**b` is code, not bold.", False),
])
def test_the_check_knows_the_cjk_bracket_trap(sample, bad):
    assert bool(bad_bold(sample)) is bad


# ---- 旧路径不许回来：首页没有「设置」分组了（界面和后端的字另有一条，见 tests/test_ui_wording.py） ----------------
# README、docs、维护者说明里指路到「设置 → …」「Settings → …」「在设置里」「设置分组」都是旧首页的写法。
# 写法要窄，只拦指路的搭配；放过的（都是别的东西，不是首页那个分组）：
#   · 系统设置 / System Settings（macOS 自己的，含「系统设置 → 隐私与安全性」「System Settings → Privacy & Security」）
#   · settings.json、「设置键」「设置文件」「设置里留下的 ui_lang」这类配置词（后面不跟箭头，本来就不命中；
#     「设置里」单独不拦，只拦「在设置里」「设置里「X」」这种指路）
#   · 闪购助手自己的「续开设置」「重新设置」、TikTok 页面的「设置窗口」（不带箭头，不命中）
_OLD_PATH_DOCS = re.compile(
    r"(?<!系统)设置 ?[→>›]|(?<!System )Settings ?[→>›]"
    r"|「设置」分组|「设置」里|设置分组|设置行|在设置里|设置里「|设置的「"
    r"|\bin Settings\b|\bunder Settings\b|\bUnder Settings\b|Settings (?:group|row|list|section)\b"
    r"|Settings (?:is|are) hidden"
    r"|(?<!系统)到设置里|(?<!系统)设置中|(?<!系统)设置页|打开设置(?!窗口)"      # 「到设置里」「设置中」「设置页」「打开设置」（「打开设置窗口」是闪购助手说的 TikTok 页面窗口，放过）
    r"|(?<!System )Settings (?:page|tab|menu|panel)\b|(?<!System )Settings ?-{1,2}>")      # Settings page / tab / menu / panel、Settings ->
# docs/i18n-style.md 是写给维护者的用词表，里面要引用旧写法本身（「替掉原来的『设置 > 翻译引擎』」、
# 旧版本的句子编号）；这一份不扫，规则本身见 `tests/i18n_terms.tsv`：翻译引擎
_OLD_PATH_SKIP = {"docs/i18n-style.md"}


def _old_path_files():
    # 闪购面板的用户脚本和启动器也扫（只读它们的字；闪购助手自己的「设置窗口」「重新设置」「settings.json」不带这些搭配，不命中）
    files = ["README.md#en", "README.md#zh", "CLAUDE.md", "comment_guard/README.md",
             "flash/launcher.mjs", "flash/tiktok-flash-sale-autoroll.user.js"]
    files += sorted(str(p.relative_to(REPO)) for p in (REPO / "docs").rglob("*.md")
                    if str(p.relative_to(REPO)) not in _OLD_PATH_SKIP)
    return files


@pytest.mark.parametrize("name", _old_path_files())
def test_old_settings_paths_do_not_come_back_in_the_docs(name):
    text = _read(name)
    bad = ["{}: {}".format(text.count("\n", 0, m.start()) + 1,
                           text[max(0, m.start() - 20):m.end() + 20].replace("\n", " "))
           for m in _OLD_PATH_DOCS.finditer(text)]
    assert not bad, "\n".join(bad)


@pytest.mark.parametrize("hit", ["在「设置 → 翻译引擎」里", "「设置 > 磁盘空间」里能看到", "在设置里关掉开关", "收进了「设置」分组",
                                 "Open Settings → Startup Check.", "choose another engine in Settings → Translation Engine",
                                 "(Settings is hidden during a session)", "under Settings you can",
                                 "到设置里关掉它", "在设置中打开", "去设置页看", "先打开设置再选语言", "the Settings page", "open the Settings tab",
                                 "from the Settings menu", "the Settings panel", "Settings -> Storage", "Settings --> Storage"])
def test_the_old_path_pattern_in_docs_catches_the_old_wording(hit):
    assert _OLD_PATH_DOCS.search(hit), hit


@pytest.mark.parametrize("ok", ["System Settings → Privacy & Security → Full Disk Access", "「系统设置 → 隐私与安全性」",
                                "点「打开完全磁盘访问设置」", "saved in `settings.json`", "设置里留下的 `ui_lang` 没有影响",
                                "在「记录与系统 → 启动自检」里", "Records and System → Storage", "「字幕 → 翻译引擎」",
                                "在「续开设置」里设截止时间", "in Comment Review",
                                "设置里留下的 ui_lang", "设置里存着的目标语言是 en", "settings.json 里的 ui_lang", "点 ⚡ 打开设置窗口看过",
                                "System Settings page", "「系统设置」页", "系统设置中允许", "Settings (the macOS app) opens"])
def test_the_old_path_pattern_in_docs_lets_system_and_config_words_through(ok):
    assert not _OLD_PATH_DOCS.search(ok), ok
