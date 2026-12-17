"""「自动」翻译引擎的数据去向，文档里不能只拿「装没装本地模型」当条件。

代码里 auto 是看本地 Ollama 里能不能用：没装、没在运行、模型没下载好，都会落到
Google（字幕文本发给 Google）。这里只查文档讲到这一层没有，不逐句比对。
每一处用关键词定位；定位不到就红并说是哪个文件，免得改了结构就悄悄放过。
"""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent

# (文件, 语言, 定位用的正则：命中的那一行所在的段落/表格行就是要查的)
SPOTS = [
    ("README.md", "en", r"^\| Automatic \(default\)"),
    ("README.md", "en", r"Automatic stays on your computer"),
    ("README.md", "zh", r"^\| 自动（默认）"),
    ("README.md", "zh", r"「自动」在"),
    ("docs/translation-engines.md", "en", r"^\| `auto` \(default\)"),
    ("docs/translation-engines.zh-CN.md", "zh", r"^\| `auto`（默认）"),
    ("docs/faq.md", "en", r"which `auto` uses"),
    ("docs/faq.zh-CN.md", "zh", r"`auto` 用的就是它"),
]

# 说到「用不了」这一层的说法（任一即可），和 Google 一起出现
UNUSABLE = {
    "en": re.compile(r"not running|isn't running|still downloading|not downloaded", re.I),
    "zh": re.compile(r"没在运行|没有运行|未运行|没下载好|没有下载好|还没下载"),
}
# 只拿装没装当条件的旧说法
OLD = re.compile(
    r"installed, otherwise|none installed|no local model is installed"
    r"|没装就走|没装本地模型时|一个本地模型都没装")


def _paragraph(text, pattern):
    """命中 pattern 的那一行所在的段落（空行分隔）；没命中返回 None。"""
    for para in re.split(r"\n\s*\n", text):
        if any(re.search(pattern, ln) for ln in para.splitlines()):
            return para
    return None


def _check(text, rel, lang, pattern):
    para = _paragraph(text, pattern)
    assert para is not None, "{}：定位不到「自动」引擎那一处（{}）".format(rel, pattern)
    flat = " ".join(para.split())
    assert "Google" in flat, "{}：这一处没提 Google：{}".format(rel, flat[:120])
    assert UNUSABLE[lang].search(flat), \
        "{}：没写到「本地模型没在运行 / 没下载好也走 Google」：{}".format(rel, flat[:120])
    assert not OLD.search(flat), "{}：还是只拿装没装当条件的旧说法：{}".format(rel, flat[:120])


@pytest.mark.parametrize("rel,lang,pattern", SPOTS)
def test_自动引擎说明写到本地模型用不了也走Google(rel, lang, pattern):
    _check((ROOT / rel).read_text(encoding="utf-8"), rel, lang, pattern)


def test_故意写回旧说法会红():
    text = (ROOT / "README.md").read_text(encoding="utf-8")
    bad = text.replace("本地模型能用时在本机；用不了（没装、没在运行或没下载好）时走 Google 的服务器",
                       "装了本地模型就在本机，没装就走 Google 的服务器")
    assert bad != text
    with pytest.raises(AssertionError):
        _check(bad, "README.md", "zh", r"^\| 自动（默认）")
