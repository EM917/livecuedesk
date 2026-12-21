"""「自动」翻译引擎的数据去向，文档里不能只拿「装没装 / 能不能用」当条件。

代码里 auto 只在几个时刻（启动、重新选「自动」、程序自己拉起 Ollama 或自己下完模型之后）
查一次本机 Ollama 里有没有它认的那两个模型；查到用本机，查不到（没装、没在运行、没下载、
只装了 7B、查的那一下超时）就把字幕文本发给 Google。

检查按「单位」做：表格取命中的那一行，正文取命中的那一句（不取整张表、整段）。
「查不到 / not found」和 Google 必须在这同一个单位里；这些单位里不许有「一定、总是、绝不、always、never」
这类包不住的话（唯一放行的是说明「不会自动选 7B」的 never picks / never selected）。字样检查，挡不住存心绕的。
"""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent

# (文件, 语言, 定位用的正则：命中的那一行 / 那一句就是要查的单位)
# README 缩短以后，首页只剩引擎表那一行；「自动先查谁」「查不到走 Google」的句子搬进了翻译引擎文档的「字幕文本发到哪」一节
SPOTS = [
    ("README.md", "en", r"^\| Automatic \(default\)"),
    ("README.zh-CN.md", "zh", r"^\| 自动（默认）"),
    ("docs/translation-engines.md", "en", r"^Automatic checks whether Ollama"),
    ("docs/translation-engines.md", "en", r"If it finds none"),
    ("docs/translation-engines.zh-CN.md", "zh", r"^「自动」先查本机 Ollama"),
    ("docs/translation-engines.zh-CN.md", "zh", r"把字幕文本发给 Google"),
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

# 包不住的话：「查不到」「超时」「只装了 7B」都会走 Google，所以不能写成一定、总是留在本机
ABSOLUTE = re.compile(r"一定|总是|绝不|\balways\b|\bguaranteed\b|\bnever\b(?! (?:picks|selected)\b)", re.I)

# 隐私段要写全（现在在翻译引擎文档的「字幕文本发到哪」一节里）：每一项 = (锚点那一句, 这一句里还必须有的（几样都要）, 这一句里不许有的或 None)
# TranslateGemma 设置里选不到，只能命令行 --translator gemma 选：不许写成在设置里选
PRIVACY_PARTS = {
    "en": [
        (r"^It looks when the app starts", (r"pick Automatic again",), None),
        (r'pick "Local Hy-MT2 1\.8B" or "Local Hy-MT2 7B"', (r"does not switch to Google",),
         r"Settings\b[^;:]*TranslateGemma|TranslateGemma[^;:]*\bSettings\b"
         r"|TranslateGemma[^;:]*Translation Engine|Translation Engine[^;:]*TranslateGemma"),
        # 改选了本机还没有模型的本地引擎：模型下好之前仍用原来的引擎；直播中改选的，停止后才下载
        (r"^\(If you pick a local engine whose model",
         (r"not on this computer yet", r"while Ollama is running", r"previous engine",
          r"until the model has downloaded"), None),
        (r"^If the previous engine is Google", (r"still go to Google", r"until the switch"), None),
        (r"^If you pick it during a live stream", (r"after you stop",), None),
        # 查不到走 Google 那一句：几种查不到的情形和「自己启动不会再查」都要写全
        (r"If it finds none", (r"only the 7B", r"timed out", r"does not look again"), None),
    ],
    "zh": [
        (r"「自动」会在本机 Ollama 里查", (r"程序启动.*重新选「自动」",), None),
        (r"自己选「本地 Hy-MT2 1\.8B」或「本地 Hy-MT2 7B」", (r"不会自己改走 Google",),
         r"设置里[^；;]*TranslateGemma|TranslateGemma[^；;]*翻译引擎|翻译引擎[^；;]*TranslateGemma"),
        (r"^（改选一个本机还没有模型", (r"Ollama 正在运行", r"模型下好之前", r"原来的引擎"), None),
        (r"原来用的是 Google 的话", (r"仍会发给 Google", r"换上之前"), None),
        (r"直播中改选的", (r"停止后",), None),
        (r"把字幕文本发给 Google", (r"只装了 7B", r"查超时", r"不会再查"), None),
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
    m = ABSOLUTE.search(u)
    assert not m, "{}：用了包不住的话「{}」：{}".format(rel, m.group(0), u[:120])


def _check_privacy(text, rel, lang):
    for anchor, need, forbid in PRIVACY_PARTS[lang]:
        u = _unit(text, anchor)
        assert u is not None, "{}：隐私段定位不到（{}）".format(rel, anchor)
        for n in need:
            assert re.search(n, u), "{}：隐私段这一句缺了（{}）：{}".format(rel, n, u[:120])
        m = ABSOLUTE.search(u)
        assert not m, "{}：隐私段这一句用了包不住的话「{}」：{}".format(rel, m.group(0), u[:120])
        if forbid:
            assert not re.search(forbid, u), \
                "{}：隐私段把 TranslateGemma 写成设置里能选的（{}）：{}".format(rel, forbid, u[:120])


@pytest.mark.parametrize("rel,lang,pattern", SPOTS)
def test_自动引擎说明写到查不到就走Google(rel, lang, pattern):
    _check((ROOT / rel).read_text(encoding="utf-8"), rel, lang, pattern)


@pytest.mark.parametrize("rel,lang", [("docs/translation-engines.md", "en"), ("docs/translation-engines.zh-CN.md", "zh")])
def test_隐私段写全了何时查和怎样保证不出本机(rel, lang):
    _check_privacy((ROOT / rel).read_text(encoding="utf-8"), rel, lang)


# ---- 下面用自己造的句子，不依赖文档原文 ----
GOOD_EN = "| Auto | On your computer if it finds a local model; if not, on Google's servers |"
GOOD_ZH = "| 自动 | 查到本地模型就在本机；查不到就走 Google 的服务器 |"


def test_检查本身_合格的句子过():
    _check(GOOD_EN, "x", "en", r"^\| Auto")
    _check(GOOD_ZH, "x", "zh", r"^\| 自动")


@pytest.mark.parametrize("lang,pattern,bad,why", [
    # 写了查到 / 查不到、也提了 Google，红在禁词那一句（match 指到「过头」）
    ("en", r"^\| Auto", "| Auto | On your computer if it finds a local model that can be used; else on Google |", "过头"),
    ("en", r"^\| Auto", "| Auto | On your computer if found; else Google (still downloading) |", "过头"),
    ("en", r"^\| Auto", "| Auto | If it finds the model it is local if installed, otherwise Google |", "过头"),
    ("zh", r"^\| 自动", "| 自动 | 查不到时走 Google；本地模型能用时在本机 |", "过头"),
    ("zh", r"^\| 自动", "| 自动 | 查不到就走 Google（没下载好）|", "过头"),
    ("zh", r"^\| 自动", "| 自动 | 查不到时走 Google；没装就走 Google 的服务器 |", "过头"),
    # 包不住的话
    ("en", r"^\| Auto", "| Auto | Always on your computer if it finds a model; Google otherwise |", "包不住"),
    ("en", r"^\| Auto", "| Auto | On your computer if it finds a model; it never uses Google otherwise |", "包不住"),
    ("zh", r"^\| 自动", "| 自动 | 查到就一定在本机；查不到就走 Google |", "包不住"),
    ("zh", r"^\| 自动", "| 自动 | 总是在本机；查不到才走 Google |", "包不住"),
    # 没写查不到：红在「没写查不到」那一句
    ("en", r"^\| Auto", "| Auto | On your computer, or on Google's servers |", "没写「查不到"),
    ("zh", r"^\| 自动", "| 自动 | 在本机，或者走 Google 的服务器 |", "没写「查不到"),
])
def test_检查本身_故意违反的句子会红(lang, pattern, bad, why):
    with pytest.raises(AssertionError, match=why):
        _check(bad, "x", lang, pattern)


def test_检查本身_说明不会自动选7B的never放行():
    _check("| Auto | It finds a local model, else Google. It never picks the 7B |", "x", "en", r"^\| Auto")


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


def test_检查本身_中文同一段里别的句子写了查不到不算():
    zh = "「自动」会把字幕发到 Google。查不到的话再说。"
    with pytest.raises(AssertionError, match="没写「查不到"):
        _check(zh, "x", "zh", r"^「自动」")


PRIVACY_EN = (
    "Automatic looks for X. It looks when the app starts, when you pick Automatic again. "
    "If it finds none (only the 7B model installed, or the lookup timed out), it sends caption text to Google, "
    "and it does not look again if you start Ollama yourself. "
    'To keep it local, pick "Local Hy-MT2 1.8B" or "Local Hy-MT2 7B" in Settings yourself: '
    "the app does not switch to Google on its own. "
    "From the command line, `--translator gemma` picks TranslateGemma. "
    "(If you pick a local engine whose model is not on this computer yet while Ollama is running, the app keeps using the previous engine "
    "until the model has downloaded, then switches. If you pick it during a live stream, the download starts "
    "after you stop. If the previous engine is Google, captions still go to Google until the switch.)")
PRIVACY_ZH = (
    "「自动」会在本机 Ollama 里查，查的时刻是程序启动、你重新选「自动」之后。"
    "查不到（只装了 7B，或这一下查超时了）就把字幕文本发给 Google，而且你自己启动 Ollama，它不会再查。"
    "想保证字幕不出本机，就在设置里自己选「本地 Hy-MT2 1.8B」或「本地 Hy-MT2 7B」，"
    "不会自己改走 Google；命令行可用 `--translator gemma` 选 TranslateGemma。"
    "（改选一个本机还没有模型的本地引擎、而 Ollama 正在运行时，模型下好之前一直用原来的引擎，下好才换上；"
    "直播中改选的，停止后才开始下载。原来用的是 Google 的话，换上之前字幕仍会发给 Google。）")


def test_检查本身_隐私段合格的句子过():
    _check_privacy(PRIVACY_EN, "x", "en")
    _check_privacy(PRIVACY_ZH, "x", "zh")


@pytest.mark.parametrize("lang,full,drop", [
    # 缺了保证不出本机的那句 / 缺了何时查
    ("en", PRIVACY_EN, "when you pick Automatic again"),
    ("en", PRIVACY_EN, "the app does not switch to Google on its own"),
    # 查不到那一句要写全：只装了 7B、超时、自己启动不会再查
    ("en", PRIVACY_EN, "only the 7B model installed, or "),
    ("en", PRIVACY_EN, "timed out"),
    ("en", PRIVACY_EN, "does not look again"),
    # 改选了还没有模型的本地引擎：下好之前用原来的引擎；直播中改选的停止后才下载
    ("en", PRIVACY_EN, "until the model has downloaded"),
    ("en", PRIVACY_EN, "after you stop"),
    ("en", PRIVACY_EN, "not on this computer yet"),
    ("en", PRIVACY_EN, "using the previous engine"),
    ("en", PRIVACY_EN, "while Ollama is running"),
    ("en", PRIVACY_EN, "until the switch"),
    ("en", PRIVACY_EN, "captions still go to Google until the switch"),
    ("zh", PRIVACY_ZH, "程序启动、你重新选「自动」"),
    ("zh", PRIVACY_ZH, "不会自己改走 Google"),
    ("zh", PRIVACY_ZH, "只装了 7B，或"),
    ("zh", PRIVACY_ZH, "查超时"),
    ("zh", PRIVACY_ZH, "不会再查"),
    ("zh", PRIVACY_ZH, "停止后"),
    ("zh", PRIVACY_ZH, "模型下好之前"),
    ("zh", PRIVACY_ZH, "Ollama 正在运行"),
    ("zh", PRIVACY_ZH, "换上之前"),
    ("zh", PRIVACY_ZH, "字幕仍会发给 Google"),
])
def test_检查本身_隐私段缺了一处会红(lang, full, drop):
    assert drop in full                                  # 防空转：要删的字样真在好句子里
    with pytest.raises(AssertionError, match="缺了"):
        _check_privacy(full.replace(drop, "…", 1), "x", lang)


@pytest.mark.parametrize("lang,full,old,new", [
    ("en", PRIVACY_EN, "pick Automatic again", "pick Automatic again, always"),
    ("zh", PRIVACY_ZH, "查的时刻是", "查的时刻一定是"),
])
def test_检查本身_隐私段里有包不住的话会红(lang, full, old, new):
    assert old in full                                   # 防空转：要改的字样真在好句子里
    _check_privacy(full, "x", lang)                      # 防空转：没改之前是过的
    with pytest.raises(AssertionError, match="包不住"):
        _check_privacy(full.replace(old, new, 1), "x", lang)


def test_检查本身_隐私段把TranslateGemma写成设置里能选的会红():
    with pytest.raises(AssertionError, match="TranslateGemma"):
        _check_privacy(PRIVACY_EN.replace('7B" in Settings', '7B" or TranslateGemma in Settings'), "x", "en")
    with pytest.raises(AssertionError, match="TranslateGemma"):
        _check_privacy(PRIVACY_ZH.replace("或「本地 Hy-MT2 7B」，", "或「本地 Hy-MT2 7B」、TranslateGemma，"), "x", "zh")


def test_检查本身_隐私段把TranslateGemma写成翻译引擎菜单里能选的也会红():
    # 引擎菜单现在叫「Captions → Translation Engine」「字幕 → 翻译引擎」，不再叫 Settings / 设置：同一个错写法换了菜单名也要拦住
    en = PRIVACY_EN.replace("in Settings yourself", "in Captions → Translation Engine yourself")
    zh = PRIVACY_ZH.replace("就在设置里自己选", "就在「字幕 → 翻译引擎」里自己选")
    assert en != PRIVACY_EN and zh != PRIVACY_ZH            # 防空转
    _check_privacy(en, "x", "en")                            # 没改之前是过的
    _check_privacy(zh, "x", "zh")
    with pytest.raises(AssertionError, match="TranslateGemma"):
        _check_privacy(en.replace('7B" in Captions', '7B" or TranslateGemma in Captions'), "x", "en")
    with pytest.raises(AssertionError, match="TranslateGemma"):
        _check_privacy(zh.replace("或「本地 Hy-MT2 7B」，", "或「本地 Hy-MT2 7B」、TranslateGemma，"), "x", "zh")
