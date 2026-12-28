# i18n: done
"""认出端口上跑的是不是本程序：双击第二次时复用已有实例，而不是再起一个后端（main.py）。

以前的指纹是页面开头有没有「直播同传」——那是界面上的中文字，界面换成英文、或者标题改了名，
第二次双击就认不出自己，会再起一个后端。现在 web/index.html 在 <meta charset> 后面紧跟一个
与界面语言无关的 <meta name="tlt-app">。旧字样照认：升级时可能还有一个旧版本的实例在跑，
它的页面上没有这个 meta。

认出来是本程序，还要分清是不是「这一份」（2026-10-29）：那天双击 0.19.0 两次，窗口都被开到了另一份
副本上（另一个文件夹、跑的是分支代码），那一份一关，同一个程序再开就是 0.19.0 自己的后端，界面换了一种
语言，看起来像「界面自己变了」；两份的 VERSION 都写 0.19.0，页脚也分不出来。新用户下了新版、旧版还开着时，
双击新版同样会落到旧版上。现在首页响应带两个头（app/server.py _index）：X-TLT-Install 是安装位置的
短哈希（不露路径），X-TLT-Version 是 VERSION 文件里的版本号。main.py 照旧打开已有实例，不是同一份时
弹一个说明框（other_install_text）。

只依赖标准库：main.py 在自举期（还在系统 Python 里）就 import 它。
"""
import hashlib
import os
import re
import tempfile
import unicodedata
from collections import namedtuple
from pathlib import Path

from . import filelock
from .i18n import L

PROBE_BYTES = 4096        # main.py 只读页面开头这么多字节；meta 必须落在里面
META = '<meta name="tlt-app" content="tiktok-live-translator">'
MARKER = 'name="tlt-app"'
LEGACY_MARKER = "直播同传"  # i18n: data

INSTALL_HEADER = "X-TLT-Install"
VERSION_HEADER = "X-TLT-Version"
# 这一份自己的界面方式（0.30.1）：window 原生窗口、browser 浏览器、none 是 --no-open。双击第二次时，窗口模式的
# 那一份靠它知道「对方已经开着窗口」，就不再开第二个窗口（start_decision）
UI_HEADER = "X-TLT-UI"
UI_WINDOW, UI_BROWSER, UI_NONE = "window", "browser", "none"
UI_VALUES = (UI_WINDOW, UI_BROWSER, UI_NONE)
# 版本号的样子：VERSION 文件里写的是 0.19.0 这种；预发布、构建号带 - + 也认。别的（带空格、引号、换行、
# 太长）一律当没有：它要进响应头，也要进对话框
_VERSION = re.compile(r"[0-9A-Za-z][0-9A-Za-z.+-]{0,31}")

# main.py _existing_instance_url 认出来的已有实例。same：True 是这个文件夹里的这一份，False 是另一份，
# None 是它没说（加这两个头之前的版本，0.19.0 和更早）。version：对方的版本号，没说或不像版本号时为 None。
# 非空元组，永远为真：ensure_env、defer_install 那几处只拿它当「端口上有没有本程序」用。
# ui：它自己的界面方式（X-TLT-UI），没说（0.30.0 和更早）或不认识时为 None
Found = namedtuple("Found", "url same version ui")
Found.__new__.__defaults__ = (None,)


def looks_like_us(html):
    """html：页面开头（已解码）。新旧两种指纹认任一个。"""
    text = html or ""
    return MARKER in text or LEGACY_MARKER in text


def install_id(root):
    """安装位置（程序文件夹）的短哈希，12 位十六进制。不露路径。

    按真实路径算：从软链接、带 .. 的路径进来都是同一份。再统一成小写：macOS 默认的卷不分大小写，
    从终端敲成小写起的那一份和从访达双击起的是同一个文件夹。真有两个只差大小写的文件夹（分大小写的卷上），
    算成同一份的后果只是不弹框、照旧打开已有实例，不会说错话。
    Unicode 的两种写法同理：macOS 的卷也不分组合形式（NFC，é 一个字符）和分解形式（NFD，e 加附加符号），
    从终端敲的路径和访达给的路径可能各是一种，所以先统一成 NFC 再小写。"""
    key = unicodedata.normalize("NFC", os.path.normcase(os.path.realpath(str(root)))).casefold()
    digest = hashlib.sha256(b"tlt-install\0" + key.encode("utf-8", "surrogateescape"))
    return digest.hexdigest()[:12]


def clean_version(value):
    """像版本号就返回它（去掉开头的 v），否则 None。"""
    text = str(value or "").strip()
    if text[:1] in ("v", "V"):
        text = text[1:]
    return text if _VERSION.fullmatch(text) else None


def install_headers(root, ui=None):
    """首页响应要带的头（app/server.py）：安装位置的短哈希，加上 VERSION 里的版本号（读不到、不像版本号就不带），
    以及这一份的界面方式 X-TLT-UI（ui 是 UI_VALUES 里的一个；不是就不带）。"""
    headers = {INSTALL_HEADER: install_id(root)}
    if ui in UI_VALUES:
        headers[UI_HEADER] = ui
    try:
        version = clean_version((Path(root) / "VERSION").read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError):
        version = None
    if version:
        headers[VERSION_HEADER] = version
    return headers


def same_install(headers, root):
    """端口上那个实例是不是 root 这一份。headers 是它首页的响应头（urllib 的 resp.headers，键不分大小写；
    dict 也行）。True / False；它没带 X-TLT-Install（加这个头之前的版本）时为 None：不知道，不算「不同」。"""
    got = headers.get(INSTALL_HEADER) if headers is not None else None
    if not got:
        return None
    return str(got).strip() == install_id(root)


def peer_version(headers):
    """它报的版本号（X-TLT-Version），不像版本号就当没有。"""
    return clean_version(headers.get(VERSION_HEADER)) if headers is not None else None


def peer_ui(headers):
    """它报的界面方式（X-TLT-UI）：window / browser / none，没带或不认识就当没有（None）。"""
    got = headers.get(UI_HEADER) if headers is not None else None
    got = str(got).strip().lower() if got else None
    return got if got in UI_VALUES else None


# ---- 同一个安装目录同一时间只许一个后端（0.30.1） ------------------------------------------------------

OPEN_EXISTING = "open_existing"      # 连到已有的那一份，开窗口或浏览器标签页（0.30.0 的做法，一个字没改）
ALREADY_RUNNING = "already_running"  # 对方已经开着窗口：这次不开第二个，打一句话、退出码 0
START = "start"                      # 没有别人：自己起后端
WAIT = "wait"                        # 另一份正在启动（锁被它拿着、端口还没听上）：等它


def start_decision(mode, existing, lock_ok, plain=True):
    """双击打开时「开不开窗口、起不起后端」的决定（main.py 照它办，单测直接测它）。

    mode：这次的启动方式，UI_WINDOW 或 UI_BROWSER。existing：端口探测的结果（Found 或 None）。
    lock_ok：没认出别人时，拿没拿到单实例锁（认出别人时不用问，传什么都行）。
    plain：是不是「正常启动」。带网址、演示模式、--no-open 的启动传 False：一律照 0.30.0 的做法。

    认出了别人：窗口模式、同一个安装目录、对方也开着窗口 -> ALREADY_RUNNING；其余（对方是浏览器或 none、
    没带 X-TLT-UI 的老版本、不是同一个安装目录、这次是浏览器模式）-> OPEN_EXISTING。
    没认出别人：拿到锁 -> START；没拿到 -> WAIT。不是正常启动的不拿锁，永远 START。"""
    if existing:
        if (plain and mode == UI_WINDOW and getattr(existing, "same", None) is True
                and getattr(existing, "ui", None) == UI_WINDOW):
            return ALREADY_RUNNING
        return OPEN_EXISTING
    if not plain:
        return START
    return START if lock_ok else WAIT


# 这两句只打在终端里（main.py 打中文那一臂），不上界面
ALREADY_RUNNING_TEXT = L(
    "[信息] LiveCueDesk 已经开着了，点程序坞里的 LiveCueDesk 图标回去。这个终端窗口可以关掉。",
    "[Info] LiveCueDesk is already open. Click its Dock icon to go back to it. You can close this Terminal window.")
STARTING_TEXT = L(
    "[信息] 另一份 LiveCueDesk 已经在启动了，等几秒窗口就会出来。这个终端窗口可以关掉。",
    "[Info] Another copy of LiveCueDesk is already starting. Its window will appear in a few seconds. "
    "You can close this Terminal window.")
WAIT_SECONDS = 15        # 另一份正在启动时最多等它多久
WAIT_STEP = 0.5          # 每隔多久再探测一次

_LOCK = {"fd": None}


def lock_path(root):
    """单实例锁文件放在系统临时目录、按安装目录区分：不在程序文件夹里多留一个文件。"""
    return Path(tempfile.gettempdir()) / "tlt-instance-{}.lock".format(install_id(root))


def take_instance_lock(root, path=None):
    """拿这个安装目录的单实例锁，拿到（或拿不了）返回 True，别的进程拿着返回 False。一直拿着：进程退出或崩溃时
    系统自动放掉（看护重启、一键更新 execv 之后马上能再拿到：描述符不可继承，execv 会把它关掉）。

    拿锁这一步自己出任何错（没有 fcntl、目录写不了、文件系统不支持）一律当作拿到了：绝不能出现
    「明明没有别的在跑，却起不来」。Windows 没有 fcntl，直接当作拿到。"""
    if os.name == "nt" or _LOCK["fd"] is not None:
        return True
    try:
        held, fd = filelock.try_lock(path if path is not None else lock_path(root))
    except Exception:
        return True
    if held:
        return False
    _LOCK["fd"] = fd
    return True


_USE_THIS_ONE = L("要使用此文件夹中的版本，退出正在运行的版本后重新打开。",
                  "To use the one in this folder, quit the open copy, then open this one again.")
ALREADY_OPEN_TITLE = L("LiveCueDesk 已在运行\n\n", "LiveCueDesk is already open\n\n")


def other_install_text(found, link_note=None):
    """双击打开、端口上已经有本程序时：不是这一份就返回说明框的文字（成对文案），是这一份或没找到返回 None。
    写法是标题、空一行、正文；link_note（带着直播间链接启动、链接没有自动开始）给了就放在最后一行「怎么换」前面。

    只写观察到的：它说了自己不是这一份（还有它的版本号），或者它没说自己是哪一份。它为什么开着、是哪个
    版本更新，都不猜。没说是哪一份的（加这个头之前的版本），它报的版本号也不拿来用。"""
    if found is None or found.same is True:
        return None
    other = L("已打开另一份 LiveCueDesk\n\n", "Another copy of LiveCueDesk opened\n\n")
    if found.same is False and found.version:
        head = other + L("正在运行的是其他文件夹中的 v{ver}。",
                         "v{ver} from a different folder was already open.").format(ver=found.version)
    elif found.same is False:
        head = other + L("正在运行的是其他文件夹中的版本。", "A copy from a different folder was already open.")
    else:
        head = ALREADY_OPEN_TITLE + L("已打开正在运行的版本，无法确认其所在文件夹。",
                                      "The open copy didn’t say which folder it’s from.")
    if link_note is not None:
        head = head + "\n" + link_note
    return head + "\n" + _USE_THIS_ONE
