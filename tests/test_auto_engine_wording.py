"""「自动」翻译引擎的数据去向，文档里不能只拿「装没装 / 能不能用」当条件。

代码里 auto 只在几个时刻（启动、重新选「自动」、程序自己拉起 Ollama 或自己下完模型之后）
查一次本机 Ollama 里有没有它认的那两个模型；查到用本机，查不到（没装、没在运行、没下载、
只装了 7B、查的那一下超时）就把字幕文本发给 Google。

检查按「单位」做：表格取命中的那一行，正文取命中的那一句（不取整张表、整段）。
「查不到 / not found」和 Google 必须在这同一个单位里。字样检查，挡不住存心绕的。
"""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent

# (文件, 语言, 定位用的正则：命中的那一行 / 那一句就是要查的单位)
SPOTS = [
    ("README.md", "en", r"^\| Automatic \(default\)"),
    ("README.md", "en", r"^Automatic checks whether Ollama"),
    ("README.md", "en", r"If it finds none"),
    ("README.md", "zh", r"^\| 自动（默认）"),
    ("README.md", "zh", r"^「自动」先查本机 Ollama"),
    ("README.md", "zh", r"把字幕文本发给 Google"),
    ("docs/translation-engines.md", "en", r"^\| `auto` \(default\)"),
    ("docs/translation-engines.zh-CN.md", "zh", r"^\| `auto`（默认）"),
    ("docs/faq.md", "en", r"which `auto` uses"),
    ("docs/faq.zh-CN.md", "zh", r"`auto` 查不到"),
]

FOUND = {  # 「查不到」这一层，必须和锚点在同一个单位里
    "en": re.compile(r"\bfinds?\b|\bfound\b", re.I),
    "zh": re.compile(r"查不到|没查到"),
}
# 过了头的 / 只拿装没装当条件的旧说法：单位里不许出现
BANNED = re.compile(
    r"usable|can be used|still downloading|installed, otherwise|none installed"
    r"|no local model is installed|能用|用不了|没下载好|没装就走|没装本地模型时|一个本地模型都没装"
    r"|没装就用", re.I)

# 隐私段要写全：每一项 = (锚点那一句, 这一句里还必须有的, 这一句里不许有的或 None)
# TranslateGemma 设置里选不到，只能命令行 --translator gemma 选：不许写成在设置里选
PRIVACY_PARTS = {
    "en": [
        (r"^It looks when the app starts", r"pick Automatic again", None),
        (r'pick "Local Hy-MT2 1\.8B" or "Local Hy-MT2 7B"', r"does not switch to Google",
         r"Settings\b[^;:]*TranslateGemma|TranslateGemma[^;:]*\bSettings\b"),
    ],
    "zh": [
        (r"「自动」会在本机 Ollama 里查", r"程序启动.*重新选「自动」", None),
        (r"自己选「本地 Hy-MT2 1\.8B」或「本地 Hy-MT2 7B」", r"不会自己改走 Google",
         r"设置里[^；;]*TranslateGemma"),
    ],
}


def _units(text):
    """表格行各算一个单位；其余按段落拍平后再按句号切成句子。"""
    out = []
    for para in re.split(r"\n\s*\n", text):
        buf = []
        for ln in para.splitlines():
            if ln.startswith("|"):
                out.append(ln.strip())
            else:
                buf.append(ln.strip())
        flat = " ".join(buf)
        out += [s.strip() for s in re.split(r"(?<=[.!?])\s+|(?<=[。！？])", flat) if s.strip()]
    return out


def _unit(text, pattern):
    for u in _units(text):
        if re.search(pattern, u):
            return u
    return None


def _check(text, rel, lang, pattern):
    u = _unit(text, pattern)
    assert u is not None, "{}：定位不到「自动」引擎那一处（{}）".format(rel, pattern)
    assert "Google" in u, "{}：这一处没提 Google：{}".format(rel, u[:120])
    assert FOUND[lang].search(u), \
        "{}：这一句没写「查不到本地模型就走 Google」：{}".format(rel, u[:120])
    m = BANNED.search(u)
    assert not m, "{}：还留着过头 / 旧说法「{}」：{}".format(rel, m.group(0), u[:120])


def _check_privacy(text, rel, lang):
    for anchor, need, forbid in PRIVACY_PARTS[lang]:
        u = _unit(text, anchor)
        assert u is not None, "{}：隐私段定位不到（{}）".format(rel, anchor)
        assert re.search(need, u), "{}：隐私段这一句缺了（{}）：{}".format(rel, need, u[:120])
        if forbid:
            assert not re.search(forbid, u), \
                "{}：隐私段把 TranslateGemma 写成设置里能选的（{}）：{}".format(rel, forbid, u[:120])


@pytest.mark.parametrize("rel,lang,pattern", SPOTS)
def test_自动引擎说明写到查不到就走Google(rel, lang, pattern):
    _check((ROOT / rel).read_text(encoding="utf-8"), rel, lang, pattern)


@pytest.mark.parametrize("rel,lang", [("README.md", "en"), ("README.md", "zh")])
def test_隐私段写全了何时查和怎样保证不出本机(rel, lang):
    _check_privacy((ROOT / rel).read_text(encoding="utf-8"), rel, lang)


# ---- 下面用自己造的句子，不依赖文档原文 ----
GOOD_EN = "| Auto | On your computer if it finds a local model; if not, on Google's servers |"
GOOD_ZH = "| 自动 | 查到本地模型就在本机；查不到就走 Google 的服务器 |"


def test_检查本身_合格的句子过():
    _check(GOOD_EN, "x", "en", r"^\| Auto")
    _check(GOOD_ZH, "x", "zh", r"^\| 自动")


@pytest.mark.parametrize("lang,pattern,bad", [
    ("en", r"^\| Auto", "| Auto | On your computer when a local model can be used; else on Google |"),
    ("en", r"^\| Auto", "| Auto | On your computer if found; else Google (still downloading) |"),
    ("en", r"^\| Auto", "| Auto | Local if installed, otherwise Google |"),
    ("en", r"^\| Auto", "| Auto | On your computer, or on Google's servers |"),       # 没写查不到
    ("zh", r"^\| 自动", "| 自动 | 本地模型能用时在本机；用不了时走 Google |"),
    ("zh", r"^\| 自动", "| 自动 | 查不到就走 Google（没下载好）|"),
    ("zh", r"^\| 自动", "| 自动 | 没装就走 Google 的服务器 |"),
    ("zh", r"^\| 自动", "| 自动 | 在本机，或者走 Google 的服务器 |"),                  # 没写查不到
])
def test_检查本身_故意违反的句子会红(lang, pattern, bad):
    with pytest.raises(AssertionError):
        _check(bad, "x", lang, pattern)


def test_检查本身_查不到写在别的行不算():
    # 「自动」那一行没写查不到，隔壁一行写了：整张表都有，但锚点那一行不行
    en = GOOD_EN.replace("if it finds a local model; if not, ", "") + \
        "\n| Other | not found, Google |"
    with pytest.raises(AssertionError):
        _check(en, "x", "en", r"^\| Auto")
    zh = "「自动」会走 Google。\n\n另一段：查不到本地模型就换。"
    with pytest.raises(AssertionError):
        _check(zh, "x", "zh", r"^「自动」")


def test_检查本身_同一段里别的句子写了查不到不算():
    en = "Automatic sends caption text to Google. If it finds none, ask us."
    with pytest.raises(AssertionError):
        _check(en, "x", "en", r"^Automatic sends")


def test_检查本身_隐私段缺了保证不出本机的那句会红():
    good = ("Automatic looks for X. It looks when the app starts, when you pick Automatic again. "
            'To keep it local, pick "Local Hy-MT2 1.8B" or "Local Hy-MT2 7B" in Settings yourself: '
            "the app does not switch to Google on its own. "
            "From the command line, `--translator gemma` picks TranslateGemma.")
    _check_privacy(good, "x", "en")
    bad = "Automatic looks for X. It looks when the app starts, when you pick Automatic again."
    with pytest.raises(AssertionError):
        _check_privacy(bad, "x", "en")
    bad2 = good.replace("when you pick Automatic again", "sometimes")
    with pytest.raises(AssertionError):
        _check_privacy(bad2, "x", "en")
    # TranslateGemma 写成设置里能选的：要红（中英各一）
    with pytest.raises(AssertionError):
        _check_privacy(good.replace('7B" in Settings', '7B" or TranslateGemma in Settings'), "x", "en")
    zh_good = ("「自动」会在本机 Ollama 里查，查的时刻是程序启动、你重新选「自动」之后。"
               "想保证字幕不出本机，就在设置里自己选「本地 Hy-MT2 1.8B」或「本地 Hy-MT2 7B」，"
               "不会自己改走 Google；命令行可用 `--translator gemma` 选 TranslateGemma。")
    _check_privacy(zh_good, "x", "zh")
    with pytest.raises(AssertionError):
        _check_privacy(zh_good.replace("在设置里自己选", "在设置里自己选 TranslateGemma、"), "x", "zh")
    zh_bad = "「自动」会在本机 Ollama 里查模型，查的时刻是程序启动、你重新选「自动」之后。"
    with pytest.raises(AssertionError):
        _check_privacy(zh_bad, "x", "zh")
