"""对外的文字不说过头话。

给用户看的文字（README、非维护者文档、页面 HTML、界面里 L()/LN()/data-en* 的字）里，不许出现
「保证不出事」「官方站台」这一类说不起的话：这个程序碰的是别人的平台，平台会不会封、官方认不认，我们说了不算
（对外只写做出来的、不写没人能担保的结果）。

只禁整句式的过头话，不禁单字：「官方」「安全」单独出现很正常（「TikTok 的接口是非官方的」「安全退出」）。
词表放在 BANNED_CLAIMS，每项写一句理由；要加词，先加一条理由。写了否定的（「没有官方认可」「not officially
supported」）不算命中。

「不写效果、成交量、准确率数字」这条没做成检查（docs/engine-benchmarks*.md 里本来就有测出来的数字，机械分不出
哪些该写），留给人判断。
"""
import re
from pathlib import Path

from tools import i18n_pairs as P

ROOT = Path(__file__).resolve().parent.parent

# 维护者文档不在范围内（写给智能体和维护者看的，里面会引用这些词当反例）
MAINTAINER_DOCS = {
    "CLAUDE.md",
    "docs/flash-status-contract.md",
    "docs/session-recap.md",
    "docs/prepush-realnames.md",
    "comment_guard/README.md",
    "docs/architecture/README.md",
}

_NEG_ZH = r"(?<!没有)(?<!无)(?<!非)(?<!不是)(?<!并非)"
_NEG_EN = r"(?<!not )(?<!un)(?<!never )(?<!no )"

# (正则, 理由)。正则在「已把弯引号换成直引号、空白合成一个空格」的文字上匹配，忽略大小写。
BANNED_CLAIMS = [
    (r"不会被?封(?:号|禁|掉)?", "替平台担保账号不会被封：被不被封是平台说了算，我们无从保证"),
    (r"不会(?:让你)?被(?:封|禁|限流|处罚)", "同上，换个说法也是担保账号安全"),
    (r"零风险|无风险|没有风险|毫无风险", "任何动手的自动化都有风险，「没有风险」说不起"),
    (r"绝对安全|百分之百安全|100 ?% ?安全", "「绝对安全」是没人能兑现的担保"),
    (_NEG_ZH + r"官方(?:认可|认证|合作|授权|批准|背书|推荐|支持的?工具)", "暗示 TikTok 官方认可或合作：没有这回事"),
    (r"won'?t (?:get )?(?:you |your account )?(?:banned|suspended|flagged)", "英文版的「不会被封」"),
    (r"will not (?:get )?(?:you |your account )?(?:banned|suspended|flagged)", "同上，不缩写的写法"),
    (r"(?:can'?t|cannot|never) (?:get )?(?:you |your account )?banned", "同上，「永远不会被封」的变体"),
    (r"zero[- ]risk|no[- ]risk|risk[- ]free|without (?:any )?risk", "英文版的「零风险」"),
    (r"100 ?% (?:safe|secure|risk[- ]free)|(?:completely|totally|absolutely|perfectly|entirely) (?:safe|secure)", "英文版的「绝对安全」"),
    (_NEG_EN + r"officially (?:supported|endorsed|approved|sanctioned|certified|recognized|partnered)", "暗示 TikTok 官方认可：没有这回事"),
    (_NEG_EN + r"official (?:partner|partnership|endorsement|approval|integration|tool)\b", "同上，名词写法"),
    (r"(?:endorsed|approved|certified|sanctioned) by tiktok", "同上，被动写法"),
]
_COMPILED = [(re.compile(rx, re.I), why) for rx, why in BANNED_CLAIMS]


def _norm(text):
    text = text.replace("’", "'").replace("‘", "'")
    return re.sub(r"\s+", " ", text)


def _hits(text):
    """返回 [(命中的原文, 理由)]。"""
    text = _norm(text)
    out = []
    for rx, why in _COMPILED:
        for m in rx.finditer(text):
            out.append((m.group(0), why))
    return out


def _doc_files():
    docs = ["README.md", "README.zh-CN.md"]
    docs += sorted(p.relative_to(ROOT).as_posix() for p in (ROOT / "docs").rglob("*.md")
                   if p.relative_to(ROOT).as_posix() not in MAINTAINER_DOCS)
    return docs


def _html_files():
    return sorted(p.relative_to(ROOT).as_posix() for p in (ROOT / "web").glob("*.html"))


def _visible_html(src):
    """页面 HTML 去掉注释、脚本、样式（脚本里的界面字由 L() 那一路查）。"""
    src = re.sub(r"<!--.*?-->", "", src, flags=re.S)
    return re.sub(r"<(script|style)\b.*?</\1>", "", src, flags=re.S | re.I)


def test_词表自己认得出过头话_也放过否定句():
    for bad in ["本工具不会被封号", "Zero risk to your account", "We won’t get you banned", "官方认可的工具",
                "an officially supported tool", "100% safe", "绝对安全", "completely safe to use", "官方合作"]:
        assert _hits(bad), "该命中却没命中：" + bad
    for ok in ["TikTok 的接口是非官方的，可能会变", "没有官方认可", "not officially supported", "安全退出", "unofficial",
               "官方文档", "an official TikTok page", "风险自负"]:
        assert not _hits(ok), "不该命中却命中了：{} -> {}".format(ok, _hits(ok))


def test_README_和对外文档_页面_不说过头话():
    docs = _doc_files()
    htmls = _html_files()
    assert {"README.md", "README.zh-CN.md", "docs/faq.md", "docs/install.md", "docs/install.zh-CN.md",
            "docs/architecture/mermaid.md"} <= set(docs) and "web/index.html" in htmls, "没找到该扫的文件，检查本身坏了"
    bad = []
    for rel in docs:
        text = (ROOT / rel).read_text(encoding="utf-8")
        for hit, why in _hits(text):
            bad.append("{} 「{}」：{}".format(rel, hit, why))
    for rel in htmls:
        text = _visible_html((ROOT / rel).read_text(encoding="utf-8"))
        for hit, why in _hits(text):
            bad.append("{} 「{}」：{}".format(rel, hit, why))
    assert not bad, "对外文字里有说不起的话：\n" + "\n".join(bad)


def test_界面里_L_LN_和_data_en_的字不说过头话():
    pairs = []
    for path in P.source_files():
        pairs.extend(P.pairs_of(path, P.read(path)))
    assert len(pairs) > 500, "界面字抽出来太少（{}），检查本身坏了".format(len(pairs))
    bad = []
    for p in pairs:
        for text in [p.zh] + list(p.ens):
            for hit, why in _hits(text):
                bad.append("{}:{} 「{}」：{}".format(p.path, p.line, hit, why))
    assert not bad, "界面文字里有说不起的话：\n" + "\n".join(bad)
