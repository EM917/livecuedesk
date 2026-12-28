"""界面用词统一（专家审查 V5，2026-10-26；术语见 `tests/i18n_terms.tsv`）。

这几道是 grep 闸，但只查**界面字段**：全仓的中英对（tools/i18n_pairs.py 抽出来的，Python 的 L()/LN()、
JS 的 L()/LN()、HTML 的 data-en*），不做全文替换。终端那行 print("[警报] …")（app/pipeline.py）不是对，
是终端前缀——终端永远中文、不在统一范围内；它和钉着它的测试（tests/i18n_rules.py 的 TERMINAL_PREFIXES、
tests/test_alert_mode.py、tests/test_stdio_encoding.py）照旧，最后一条用例确认它还在。
"""
import re
from pathlib import Path

from app import i18n
from app import viewer
from tests import i18n_rules as rules
from tools import i18n_pairs as P


def _all_pairs():
    pairs = []
    for path in P.source_files():
        pairs.extend(P.pairs_of(path, P.read(path)))
    return pairs


PAIRS = _all_pairs()


def _where(p):
    return "{}:{} {!r}".format(p.path, p.line, p.zh)


def test_the_check_actually_sees_the_ui_pairs():
    # 抽对坏了（0 个对）时下面几条会静默变绿：先确认看得到几处已知的界面字段
    zh = {p.zh for p in PAIRS}
    assert len(PAIRS) > 1000
    assert "违禁词报警" in zh and "清空报警" in zh and "精确" in zh


def test_alert_has_one_word_on_the_ui():
    # 界面上「报警」是唯一的说法：以前桌面有「清空警报」「红色警报」，手机有「违禁词警示已关闭」
    bad = [_where(p) for p in PAIRS if re.search("警示|警报", p.zh)]
    assert not bad, "\n".join(bad)


def test_no_arming_jargon_on_the_ui():
    # 「武装」是代码里两段式确认的叫法（web/switch.js），不是给中控看的词
    bad = [_where(p) for p in PAIRS if "武装" in p.zh]
    assert not bad, "\n".join(bad)


def test_the_translation_engine_row_is_named_one_way():
    # 提示里指「翻译引擎」这一行在哪，一律写「在「字幕 > 翻译引擎」里」（英文 Captions > Translation Engine；
    # 2026-12 首页改成模块卡片，原来的「设置 > 翻译引擎」随「设置」分组一起没了）。
    # 以前另有「在「翻译引擎」里」「在页面上的「翻译引擎」里」「在页面的「翻译引擎」里」「在「翻译引擎」面板」四种。
    # 唯一的例外是启动自检里的那一项：「见「记录与系统 > 启动自检」里的「翻译引擎」一项」（新写法是「中的」）说的是自检列表的一行，
    # 不是字幕卡片里那一项
    bad = []
    for p in PAIRS:
        for m in re.finditer("「翻译引擎」", p.zh):
            if not p.zh[:m.start()].endswith(("「记录与系统 > 启动自检」里的", "「记录与系统 > 启动自检」中的")):
                bad.append(_where(p))
        if re.search("在页面上?的「|「翻译引擎」面板", p.zh):
            bad.append(_where(p))
    assert not bad, "\n".join(bad)
    unified = [p for p in PAIRS if "「字幕 > 翻译引擎」" in p.zh]
    assert len(unified) >= 15, len(unified)
    for p in unified:
        assert all("Captions > Translation Engine" in en for en in p.ens), _where(p)


# ---- 旧路径不许回来：首页没有「设置」分组了 -------------------------------------------------------------
# 界面和后端的字里不许再指到「设置 > …」「Settings > …」「在设置里」。写法要窄，只拦指路的搭配；
# 放过的（都是别的东西，不是首页那个分组）：
#   · 系统设置 / System Settings（macOS 自己的，含「系统设置 > 隐私与安全性」「System Settings > Privacy…」）
#   · 「打开完全磁盘访问设置」/ Open Full Disk Access Settings 这类按钮名（后面不跟 > ，本来就不命中）
#   · settings.json、「设置键」「设置文件」这类配置词（后面不跟 > ，不命中）
OLD_SETTINGS_PATH = re.compile(
    r"(?<!系统)设置 ?[>›→]"                 # 设置 > X
    r"|「设置」里|「设置」分组|设置分组|设置行"   # 「设置」里 / 设置分组 / 设置行
    r"|在设置里|设置的「"                    # 在设置里 / 设置的「弹幕留意」
    r"|(?<!System )Settings ?[>›→]"         # Settings > X
    r"|\bin Settings\b|\bunder Settings\b|Settings (?:group|row|list|section)\b"
    r"|(?<!系统)到设置里|(?<!系统)设置中(?! · 剩余 )|(?<!系统)设置页|打开设置(?!窗口)"      # 到设置里 / 设置中 / 设置页 / 打开设置（「打开设置窗口」是 TikTok 页面的窗口，放过；「设置中 · 剩余 N」是闪购面板的状态，正在设轮次，也放过）
    r"|(?<!System )Settings (?:page|tab|menu|panel)\b|(?<!System )Settings ?-{1,2}>"   # Settings page / tab / menu / panel、Settings ->
)


def test_old_settings_paths_do_not_come_back_in_the_ui_and_backend_text():
    bad = []
    for p in PAIRS:
        for text in [p.zh] + list(p.ens):
            if OLD_SETTINGS_PATH.search(text):
                bad.append(_where(p))
                break
    assert not bad, "\n".join(bad)


# PAIRS 看不到的几处（不是 L() 对）：终端提示、命令行帮助、.app 启动脚本、出图工具的提示。
# 整个文件按行扫，连注释一起（这几个文件里的注释也不该再写旧路径）。
# 闪购面板的用户脚本和启动器也扫（只读它们的字：闪购助手自己的「设置窗口」「重新设置」「settings.json」不带这些搭配）
_EXTRA_TEXT_FILES = ("app/hwdetect.py", "main.py", "tools/readme_shots.py",
                     "LiveCueDesk.app/Contents/MacOS/LiveCueDesk",
                     "flash/launcher.mjs", "flash/tiktok-flash-sale-autoroll.user.js")


def test_old_settings_paths_do_not_come_back_in_the_terminal_and_tool_text():
    bad = []
    for path in _EXTRA_TEXT_FILES:
        for n, line in enumerate(P.read(path).splitlines(), 1):
            if OLD_SETTINGS_PATH.search(line):
                bad.append("{}:{} {}".format(path, n, line.strip()[:80]))
    assert not bad, "\n".join(bad)


# ---- 改名前的启动文件名不许回到给人看的地方（0.31.1 起叫 LiveCueDesk.app） -----------------------------
# 只查给人看的：界面中英对、网页文件、启动文件和脚本、说明文档。不查的几处是故意留着旧字样的：
#   · 日志目录 ~/Library/Logs/TikTokLiveTranslator：改了就对不上已有的日志（runlog，faq 里也这么写）
#   · docs/development.md：专门解释旧文件夹里为什么留着一条链接
#   · setup.sh 里藏旧文件夹那一行、.gitignore、.gitattributes、app/macbundle.py 的旧名常量：认的就是旧文件夹
#   · app/、tests/ 里的注释和测试样例，程序标识（全小写带横线，下面的写法本来就不命中）
_OLD_APP_NAME = re.compile(r"TikTok Live Translator|TikTokLiveTranslator")
_KEPT = ("Library/Logs/TikTokLiveTranslator", 'chflags hidden "TikTok Live Translator.app"')


def _old_name_in(text):
    """空白和换行并成一个空格、去掉故意留着的几处以后，还有没有旧名。有就交回匹配。"""
    text = " ".join(text.split())
    for kept in _KEPT:
        text = text.replace(kept, "")
    return _OLD_APP_NAME.search(text)


def _files_people_read():
    root = Path(__file__).resolve().parent.parent
    found = [p for pattern in ("README*.md", "docs/**/*.md", "web/*.js", "web/*.html", "LiveCueDesk.app/**/*",
                               "tools/*.sh", "*.command", "*.bat", "*.sh", "*.ps1", ".github/**/*.yml")
             for p in root.glob(pattern)]
    return root, [p for p in found if p.is_file() and not p.is_symlink() and p.suffix != ".icns"
                  and p.relative_to(root).as_posix() != "docs/development.md"
                  and not p.relative_to(root).as_posix().startswith(("LiveCueDesk.app/Contents/lib/",))]


def test_the_earlier_app_name_is_gone_from_what_people_read():
    root, files = _files_people_read()
    assert len(files) > 40
    bad = [_where(p) for p in PAIRS if any(_old_name_in(t) for t in [p.zh] + list(p.ens))]
    for path in files:
        name = path.relative_to(root).as_posix()
        text = path.read_text(encoding="utf-8", errors="replace")
        for n, line in enumerate(text.splitlines(), 1):
            if _old_name_in(line):
                bad.append("{}:{} {}".format(name, n, line.strip()[:80]))
        # 名字被换行断成两截时逐行看不见：整份的空白和换行并成一个空格再查一遍
        hit = _old_name_in(text)
        if hit:
            bad.append("{}（并掉换行后）{}".format(name, hit.string[max(0, hit.start() - 40):hit.end() + 40]))
    assert not bad, "\n".join(bad)


def test_the_old_name_is_found_across_a_line_break():
    assert _old_name_in("find TikTok Live\nTranslator and") and _old_name_in("TikTok  Live \r\n  Translator")
    assert not _old_name_in('log in ~/Library/Logs/TikTokLiveTranslator, chflags hidden "TikTok Live Translator.app"')


def test_the_old_path_pattern_catches_what_it_should_and_lets_system_settings_through():
    for hit in ("在「设置 > 翻译引擎」里", "「设置 › 启动自检」", "打开「设置」里的开关", "在设置里关掉",
                "Open Settings > Storage.", "go to Settings > App Language", "turn it off in Settings",
                "Enter a key under Settings", "the Settings row", "到设置里关掉", "在设置中打开", "去设置页看", "先打开设置再选",
                "the Settings page", "the Settings tab", "from the Settings menu", "the Settings panel", "Settings -> Storage"):
        assert OLD_SETTINGS_PATH.search(hit), hit
    for ok in ("「系统设置」→「隐私与安全性」", "系统设置 > 隐私与安全性", "System Settings > Privacy & Security",
               "Click Open System Settings.", "Open Full Disk Access Settings", "点「打开完全磁盘访问设置」",
               "settings.json", "改了设置键 ui_lang", "在「字幕 > 翻译引擎」里", "Captions > Translation Engine",
               "Records and System > Startup Check", "in Comment Review",
               "设置里留下的 ui_lang", "settings.json 里的 ui_lang", "点 ⚡ 打开设置窗口看过", "System Settings page", "系统设置中允许",
               "设置中 · 剩余 3"):
        assert not OLD_SETTINGS_PATH.search(ok), ok


def test_the_exact_tier_is_called_jingque_on_both_pages():
    # 分级：精确 / 变体 / 疑似（术语见 `tests/i18n_terms.tsv`：精确、变体、疑似（分级））。「命中」留给 match，不当分级名
    tiers = [p for p in PAIRS if p.ens == ["Exact"]]
    assert {p.path for p in tiers} >= {"web/live-ui.js", "web/viewer.js"}
    assert {p.zh for p in tiers} == {"精确"}, [_where(p) for p in tiers]
    assert not [_where(p) for p in PAIRS if p.zh == "命中"]


def test_no_lan_address_note_only_says_what_was_seen_and_what_to_do():
    # 以前叫中控在手机上手工输入 http://<本机地址>:{port}/#k=<没显示的钥匙>：这时载荷里没有口令，照着做做不成
    zh, en = i18n.render(viewer.NOTE_NO_IP, i18n.ZH), i18n.render(viewer.NOTE_NO_IP, i18n.EN)
    for text in (zh, en, str(viewer.NOTE_NO_IP_DETAIL), viewer.NOTE_NO_IP_DETAIL.en):
        assert "#k=" not in text and "<" not in text and "{" not in text, text
    assert zh == "无法读取网络地址"
    assert en == "Can’t read the network address"
    detail = viewer.share_note_detail(True, port=8766, url=None)
    assert i18n.render(detail, i18n.ZH) == (
        "未读取到这台电脑的局域网地址，无法生成二维码。\n"
        "1. 将电脑连接到手机所用的 Wi-Fi，约 1 分钟后自动重新读取。\n"
        "2. 需要立即读取时，点「停止同看」，再点「开始同看」。")
    assert i18n.render(detail, i18n.EN) == (
        "The app couldn’t find this computer’s local network address, so there’s no QR code.\n"
        "1. Connect the computer to the phone’s Wi-Fi. The app checks again in about a minute.\n"
        "2. To check now, click Stop Sharing, then Start Sharing.")
    # 「约 1 分钟」说的是同看开着时重读地址的间隔（app/viewer_share.py _viewer_ip_watch）
    assert viewer.IP_REFRESH_SEC == 60
    assert viewer.share_note(True, port=8766, url=None) == zh


def test_the_terminal_alert_line_is_left_alone():
    assert "[警报]" in rules.TERMINAL_PREFIXES
    assert 'print("[警报] ' in P.read("app/pipeline.py")
