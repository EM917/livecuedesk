# i18n: done
"""启动自检在终端和运行日志（app/runlog.py）里的说法：界面改短以前的原句，一个字不动（分工同 app/incident_log.py）。

「[自检]」那一行的说明（detail）本来就是原句，这里只管两样：改了名字的三行照旧用原来的名字（和审计同一份，
app/audit.py selfcheck_name）；顶上「自检有几项不能用」那条的原句。那句带着「能做的事」，自检那一行现在只留了界面上的
说法（more），所以按行名和 detail 认出是哪一种、配回原来那句。"""
import os
import sys

from .audit import selfcheck_name

_REOPEN = "重开程序，会自动补装。"  # i18n: terminal
_REENTER_KEY = "在「字幕 > 翻译引擎」里重填密钥。"  # i18n: terminal
OLLAMA_OPENS = "程序会自动打开 Ollama。一直没好，就自己打开它，再在「字幕 > 翻译引擎」里点一次「保存」。"  # i18n: terminal
_WORKSPACE = ("两个办法选一个：\n"  # i18n: terminal
              "1. 去 Claude Console 新建一把选了工作区（比如 Default）的密钥，填进「字幕 > 翻译引擎」里。\n"  # i18n: terminal
              "2. 把工作区 ID 填进「字幕 > 翻译引擎」里。ID 是 wrkspc_ 开头，在 Console 的 Workspaces 页面上。")  # i18n: terminal

# (行名, detail 里认得出是哪一种的那几个字, 原来的办法)。只收「不能用」（FAIL）的行：只有它们上顶上那条提示。
# 办法是 None 的在 _fix 里现拼
FIXES = (
    ("音频组件", "找不到 ffmpeg", _REOPEN),  # i18n: terminal
    ("音频组件", "ffmpeg 跑不起来", "macOS 提示「无法验证开发者」的话，在「系统设置」→「隐私与安全性」里放行。"  # i18n: terminal
                                    "还不行就用 brew install ffmpeg 装一个。"),  # i18n: terminal
    ("人声降噪", "降噪没装好", "下次点「开始翻译」会再下一次。还是这样就反馈给开发者。"),  # i18n: terminal
    ("人声降噪", "降噪用不了", "删掉程序文件夹里的 models/bd.rnnn，再点「开始翻译」，会重新下载。"),  # i18n: terminal
    ("语音识别", "语音模型没加载成", "看看网络和磁盘空间，再点「开始翻译」。还不行就重开程序。"),  # i18n: terminal
    ("语音识别", "语音识别的组件没装好", "重开程序，会自动补装。一直这样就反馈给开发者。"),  # i18n: terminal
    ("翻译引擎", "用不了，Ollama 没在运行", None),  # i18n: terminal
    ("翻译引擎", "还没下好，字幕先显示原文", "模型没在直播时会自动下载，进度在首页。不想等，就在「字幕 > 翻译引擎」里换一个引擎。"),  # i18n: terminal
    ("翻译引擎", "还没有密钥", "在「字幕 > 翻译引擎」里填密钥。没有密钥就选「自动」。"),  # i18n: terminal
    ("翻译引擎", "不认这把密钥", _REENTER_KEY),  # i18n: terminal
    ("翻译引擎", "密钥没绑工作区", _WORKSPACE),  # i18n: terminal
    ("翻译引擎", "里没有模型", "在「字幕 > 翻译引擎」里换一个引擎。"),  # i18n: terminal
    ("翻译引擎", "DeepL 连不上", "检查密钥和网络，或者换成本地 Hy-MT2。"),  # i18n: terminal
    ("违禁词表", "词表里的词都匹配不上", None),  # i18n: terminal
    ("违禁词表", "违禁词表是空的", "在程序文件夹里的 banned_terms.txt 里加词，一行一个，再点「开始翻译」。"),  # i18n: terminal
    ("违禁词表", "读不出来（", "看看这个文件打不打得开，再点「停止」再「开始翻译」。"),  # i18n: terminal
    ("审计日志", "写不进去（", None),  # i18n: terminal
    ("直播流解析", "缺一个查流地址的组件", _REOPEN),  # i18n: terminal
    ("磁盘空间", "只剩 ", "腾点空间再重开。程序占了多少在「记录与系统 > 磁盘空间」里看。"),  # i18n: terminal
    (None, "这一项没能检查完（", "把这条信息反馈给开发者；这不影响其它功能"),  # i18n: terminal
)


def install_hint():
    if sys.platform == "darwin":
        return ("1. 去 ollama.com 下载 Ollama（约 179 MB）。\n2. 拖进「应用程序」，打开一次。\n"  # i18n: terminal
                "3. 重开 LiveCueDesk，翻译模型会自动下载。")  # i18n: terminal
    if sys.platform == "win32":
        return ("1. 去 ollama.com 下载并装好 Ollama（约 1.5 GB，要管理员权限）。\n"  # i18n: terminal
                "2. 重开 LiveCueDesk，翻译模型会自动下载。")  # i18n: terminal
    return "1. 照 ollama.com 上的说明装好 Ollama。\n2. 重开 LiveCueDesk，翻译模型会自动下载。"  # i18n: terminal


def _audit_steps():
    from .selfcheck import _audit_fix
    if os.name == "nt":
        return "把程序文件夹移出「文档」和「桌面」，或者在「受控文件夹访问」里允许 python。"  # i18n: terminal
    return "在「终端」里运行这条命令：\n" + _audit_fix(False)  # i18n: terminal


def _fix(check, terms_file):
    name, detail = check.get("name"), str(check.get("detail") or "")
    for row, mark, fix in FIXES:
        if row not in (None, name) or mark not in detail:
            continue
        if fix is not None:
            return fix
        if row == "审计日志":  # i18n: terminal
            return _audit_steps()
        if row == "违禁词表":  # i18n: terminal
            return "按提示改好 {} 后点「停止」再「开始翻译」".format(terms_file)  # i18n: terminal
        return OLLAMA_OPENS if check.get("state") == "Ollama 未运行" else install_hint()  # i18n: terminal
    return check.get("fix")


def incident(fails, terms_file="banned_terms.txt"):
    """顶上那条提示。terms_file 是这一场用的违禁词表的文件名（只写文件名）。"""
    if len(fails) == 1:
        c = fails[0]
        return "自检：{} 未生效——{}".format(selfcheck_name(c.get("name")), _fix(c, terms_file) or c.get("detail"))  # i18n: terminal
    return "自检：{} 项未生效（{}）".format(len(fails), "、".join(str(selfcheck_name(c.get("name"))) for c in fails))  # i18n: terminal
