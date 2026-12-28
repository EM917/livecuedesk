"""README 里两类「说了就要算数」的话，各有测试守着：数据发给谁、闪购做什么和不做什么。

别的测试管结构（test_readme_pair）、过头话（test_public_claims）、「自动」那一句（test_auto_engine_wording）。
这里补的是：
- 引擎表「字幕文本发给谁」那一列，按格钉住；表的行数和界面里的引擎菜单对得上（多一个引擎、README 没写，会红）；
  OpenAI 兼容接口的默认地址还是 api.openai.com（README 写的是「OpenAI，或你指定的服务器」）；
- 表下面「去向变了，程序会提示」的三条；
- 闪购「不会做的」五条逐条钉关键词，数字（最前面不动的 2 个、早上 6 点、16 小时）和脚本里的常量绑着；
- 弹幕留意「未确认的词只标黄」和「只标记，不删除、不禁言」。
"""
import ast
import re

import pytest

from tests.readme_parts import REPO, readme_text

LANGS = ["en", "zh"]
# README 表里的顺序，也是界面引擎菜单里的顺序（gemma 不在菜单里，README 里也没有）
ENGINE_ORDER = ["auto", "hymt2", "hymt2-7b", "deepl", "claude", "openai", "google", "none"]
ENGINE_HEADING = {"en": "Translation engines and where caption text goes", "zh": "翻译引擎和字幕文本的去向"}
REVIEW_HEADING = {"en": "Comment Review", "zh": "弹幕留意"}
WONT_MARK = {"en": "What it won't do:", "zh": "它不会做的："}
UPDATES_MARK = {"en": "The app tells you when this changes:", "zh": "去向变了，程序会提示："}

USERSCRIPT = REPO / "flash" / "tiktok-flash-sale-autoroll.user.js"


def _section(lang, heading):
    lines = readme_text(lang).splitlines()
    start = next(i for i, ln in enumerate(lines) if ln == "## " + heading)
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith("## ")), len(lines))
    return lines[start + 1:end]


def _engine_rows(lang):
    rows = [[c.strip() for c in ln.strip().strip("|").split("|")]
            for ln in _section(lang, ENGINE_HEADING[lang]) if ln.startswith("|")]
    return rows[2:]  # 去掉表头和分隔线


def _bullets_after(lang, mark):
    """某一行之后连续的「- 」列表项（遇到空行为止）。"""
    lines = readme_text(lang).splitlines()
    start = lines.index(mark)
    out = []
    for ln in lines[start + 1:]:
        if ln.startswith("- "):
            out.append(ln[2:])
        elif out:
            break
    return out


def _has_all(text, words, where):
    missing = [w for w in words if w not in text]
    assert missing == [], "%s 里缺了 %s。原文：%s" % (where, missing, text)


# ---------- 引擎表 ----------

def _menu_engines():
    html = (REPO / "web" / "index.html").read_text(encoding="utf-8")
    select = re.search(r'<select id="engine-select".*?</select>', html, re.S).group(0)
    return re.findall(r'<option value="([^"]+)"', select)


def _translator_choices():
    tree = ast.parse((REPO / "app" / "translator.py").read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", "") == "TRANSLATOR_CHOICES" for t in node.targets):
            return list(ast.literal_eval(node.value))
    raise AssertionError("找不到 TRANSLATOR_CHOICES，检查本身坏了")


def test_引擎表的行和程序里的引擎清单对得上():
    menu = _menu_engines()
    assert menu == ENGINE_ORDER, "界面引擎菜单变了，README 表要跟着改（并改这里的顺序）：%s" % menu
    # 程序里的清单只比菜单多一个不在菜单里的 gemma
    assert set(_translator_choices()) == set(ENGINE_ORDER) | {"gemma"}, \
        "TRANSLATOR_CHOICES 多了或少了引擎：%s" % _translator_choices()
    for lang in LANGS:
        assert len(_engine_rows(lang)) == len(menu) == 8, "%s 的引擎表行数和引擎菜单对不上" % lang


def test_OpenAI兼容接口的默认地址还是openai官方():
    src = (REPO / "app" / "translator.py").read_text(encoding="utf-8")
    assert re.search(r'os\.environ\.get\("OPENAI_BASE_URL",\s*"https://api\.openai\.com/', src), \
        "OPENAI_BASE_URL 的默认地址不再是 api.openai.com：README 写的「OpenAI，或你指定的服务器」要跟着改"


# 每个引擎「发给谁」那格必须含的词（逐字）和必须整格等于的词
DEST = {
    "en": {
        "auto": dict(has=["Nowhere", "local model", "Google", "without one"]),
        "hymt2": dict(eq="Nowhere"), "hymt2-7b": dict(eq="Nowhere"), "none": dict(eq="Nowhere"),
        "deepl": dict(has=["DeepL", "glossary", "Simplified Chinese"]), "google": dict(eq="Google"),
        "claude": dict(has=["Anthropic", "viewer comments", "Retranslate", "glossary"]),
        "openai": dict(has=["OpenAI", "the server you set"]),
    },
    "zh": {
        "auto": dict(has=["有本地模型时不发", "没有时发给 Google"]),
        "hymt2": dict(eq="不发"), "hymt2-7b": dict(eq="不发"), "none": dict(eq="不发"),
        "deepl": dict(has=["DeepL", "简体中文", "词表"]), "google": dict(eq="Google"),
        "claude": dict(has=["Anthropic", "观众弹幕", "重译", "词条"]),
        "openai": dict(has=["OpenAI", "你指定的服务器"]),
    },
}


@pytest.mark.parametrize("lang", LANGS)
@pytest.mark.parametrize("engine", ENGINE_ORDER)
def test_引擎表_字幕文本发给谁(lang, engine):
    row = _engine_rows(lang)[ENGINE_ORDER.index(engine)]
    assert len(row) == 4, row
    want = DEST[lang][engine]
    dest = row[2]
    if "eq" in want:
        assert dest == want["eq"], "%s 的「发给谁」应是「%s」，现在是「%s」" % (engine, want["eq"], dest)
    else:
        _has_all(dest, want["has"], "%s 的「发给谁」" % engine)
    if engine in ("claude", "openai"):
        # 发给谁，不能写成别人
        assert "Google" not in dest and "DeepL" not in dest, dest
    if engine == "deepl":
        assert "Google" not in dest and "Anthropic" not in dest and "OpenAI" not in dest, dest


@pytest.mark.parametrize("lang", LANGS)
def test_引擎表_每个引擎是不是要密钥和在哪运行(lang):
    rows = _engine_rows(lang)
    needs = {"deepl", "claude", "openai"}
    yes = "Yes" if lang == "en" else "需要"
    no = "No" if lang == "en" else "不需要"
    for engine, row in zip(ENGINE_ORDER, rows):
        assert row[3] == (yes if engine in needs else no), (engine, row)
    # 自己设的服务器：靠环境变量，「在哪运行」那格要写出来
    assert "`OPENAI_BASE_URL`" in rows[ENGINE_ORDER.index("openai")][1]


# ---------- 表下面「去向变了，程序会提示」 ----------

UPDATES = {
    "en": [["Automatic", "local model", "Google", "notice", "top of the window", "choose an engine again"],
           ["local engine", "not downloaded", "keeps using", "download finishes"],
           ["DeepL", "quota", "local model", "Without one", "Google", "top of the window"]],
    "zh": [["自动", "本地模型", "Google", "顶部", "提示", "重新选择引擎"],
           ["本地引擎", "还没下好", "下好之前", "继续用"],
           ["DeepL", "额度", "本地模型", "没有本地模型", "Google", "顶部"]],
}


@pytest.mark.parametrize("lang", LANGS)
def test_去向变了程序会提示_三条都在(lang):
    bullets = _bullets_after(lang, UPDATES_MARK[lang])
    assert len(bullets) == 3, bullets
    for number, (text, words) in enumerate(zip(bullets, UPDATES[lang]), 1):
        _has_all(text, words, "第 %d 条" % number)
    # DeepL 那条：先本地，没有本地才 Google（顺序别写反）
    third = bullets[2]
    local, google = ("local model", "Google") if lang == "en" else ("本地模型", "Google")
    assert third.index(local) < third.index(google), third


# ---------- 闪购 ----------

def _js_const(pattern):
    m = re.search(pattern, USERSCRIPT.read_text(encoding="utf-8"))
    assert m, "闪购脚本里找不到 %r，检查本身坏了" % pattern
    return int(m.group(1))


WONT = {
    "en": [["change or type prices"],
           ["add products", "first products in the list", "unticked"],
           ["other pop-ups", "captchas", "pauses and waits for you"],
           ["before you approve", "waits for your approval", "no approval"],
           ["cut-off time", "06:00", "16 hours", "signed-in account changes"]],
    "zh": [["不改价格", "不输入价格"],
           ["不添加商品", "最前面的商品", "取消勾选"],
           ["不点别的弹窗", "不过验证码", "会暂停等你"],
           ["没批准的不做", "先在它的面板上批准", "不用批准"],
           ["截止时间", "早上 6 点", "16 小时", "登录账号变了"]],
}


@pytest.mark.parametrize("lang", LANGS)
def test_闪购不会做的_五条逐条都在(lang):
    bullets = _bullets_after(lang, WONT_MARK[lang])
    assert len(bullets) == 5, bullets
    for number, (text, words) in enumerate(zip(bullets, WONT[lang]), 1):
        _has_all(text, words, "「不会做的」第 %d 条" % number)


@pytest.mark.parametrize("lang", LANGS)
def test_闪购不会做的_数字和脚本里的常量一致(lang):
    bullets = _bullets_after(lang, WONT_MARK[lang])
    top_n = _js_const(r"\btopN:\s*(\d+)\s*,")
    hours = _js_const(r"\brunMaxHours:\s*(\d+)\s*,")
    six = _js_const(r"nextSixAm = at => \{[^}]*setHours\((\d+),\s*0,\s*0,\s*0\)")
    assert "stopAtSix: true," in USERSCRIPT.read_text(encoding="utf-8")
    if lang == "en":
        assert re.search(r"\(%d by default\)" % top_n, bullets[1]), (top_n, bullets[1])
        assert re.search(r"after %d hours" % hours, bullets[4]), (hours, bullets[4])
        assert "%02d:00" % six in bullets[4], (six, bullets[4])
    else:
        assert re.search(r"默认前 %d 个" % top_n, bullets[1]), (top_n, bullets[1])
        assert re.search(r"运行满 %d 小时" % hours, bullets[4]), (hours, bullets[4])
        assert "早上 %d 点" % six in bullets[4], (six, bullets[4])


@pytest.mark.parametrize("lang", LANGS)
def test_闪购_平台规则提醒和中控只能开关继续(lang):
    text = readme_text(lang)
    if lang == "en":
        assert "> Platform rules may not allow automated actions. Check them before you use this module. You use it at your own risk." in text
        assert "From LiveCueDesk you can only open the module and Start, Stop or Resume it. Approving is done on the module's own panel." in text
    else:
        assert "> 平台规则不一定允许自动操作。使用前请自行确认，风险自负。" in text
        assert "LiveCueDesk 这边只能打开闪购助手，以及开始、停止、继续；批准只能在闪购面板上做。" in text


# ---------- 弹幕留意 ----------

@pytest.mark.parametrize("lang", LANGS)
def test_弹幕留意_未确认的词只标黄_只标记不删除不禁言(lang):
    body = "\n".join(_section(lang, REVIEW_HEADING[lang]))
    if lang == "en":
        assert "A word from the shipped lists that you have not confirmed yet gets a yellow bar even on a clear match." in body
        assert "It only marks. It cannot delete comments or mute anyone." in body
    else:
        assert "自带词表里还没经你确认的词，命中了也只标黄。" in body
        assert "只标记，不删除弹幕、不禁言。" in body
