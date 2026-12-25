# i18n: done
"""借用浏览器里现成的 TikTok 登录：读得到就拼 Cookie 头，读不到就说清楚是哪一种读不到。

2026-09-17 实测（macOS 27，房间 @demo_anfitriona 在播）：五层解析全部没拿到地址，
两个借登录的层记下的都是「no_cookie」。用同一个库单独量出来的却是两回事：
Chrome 是 FileNotFoundError（系统不让列它的数据目录，yt-dlp 于是找不到 cookie 库），
Safari 是 PermissionError。日志写「没有 cookie」，实际是「系统拒绝读取」——中控
照着日志去登录 TikTok 是白忙。所以这里把「读不到」分开记。

同一天复查又量出三件事，都是「话说得和看到的不一样」：
  * 钥匙串不给「Chrome Safe Storage」的密钥时，yt-dlp 把解不开的 cookie 一条条丢掉、交回
    一个没有 tiktok.com 条目的 jar——这里于是说「里面没有 tiktok.com 的 cookie，去登录」，
    而同一个库里 sessionid 的名字明明在。现在读取前后各看一眼名字，对不上就记 cannot_decrypt。
  * Chrome 有好几个个人资料时，yt-dlp（不给 profile）和自检都只看最近写过的那个 Cookies
    文件，结论随 mtime 翻来翻去。现在每个个人资料都看，读取时把有登录的那个目录交给 yt-dlp。
  * 「完全磁盘访问权限」里该加的不是这个 .app：见 fda_targets()。

两条铁律：
  * cookie 的**值**只拼进发给 TikTok 的 Cookie 头，绝不进日志、print、审计、异常文本。
    这里对外给出的只有代码（ASCII 短词）和 cookie 的**名字**。
  * probe() 供启动自检用：只看读不读得到、有没有登录 cookie 的名字，绝不解密——
    解密 Chrome 的 cookie 值要向钥匙串要「Chrome Safe Storage」，启动时会弹对话框。
"""
import os
import sqlite3
import struct
import sys
from collections import namedtuple
from pathlib import Path

from .i18n import L

# TikTok 登录后才有的 cookie 名字
LOGIN_COOKIE_NAMES = ("sessionid", "sessionid_ss", "sid_tt", "sid_guard")

# 进审计 resolve 记录的代码：短、ASCII、别改名
OK = "ok"                              # 读到了 TikTok 登录
BLOCKED = "blocked_by_system"          # 系统拒绝读取（PermissionError，或数据目录在却不让列）
NO_DATA = "no_browser_data"            # 没装，或没有 cookie 库
NO_TIKTOK = "no_tiktok_cookie"         # 读得到，里面没有 tiktok.com 的 cookie
NOT_LOGGED_IN = "not_logged_in"        # 有 tiktok.com 的 cookie，但没有登录 cookie
CANNOT_DECRYPT = "cannot_decrypt"      # 库里有 tiktok.com 的 cookie 名字，解密后的结果里却没有它们
KEYCHAIN_WAIT = "keychain_wait"        # 读取在预算内没有返回（resolver.BROWSER_ATTEMPT_TIMEOUT）
READABLE = "readable"                  # 只有 probe() 会给：读得到，但没能看出有没有登录
NOT_READ = "not_read"                  # 测试环境 / TLT_NO_BROWSER：没有去读

LoginRead = namedtuple("LoginRead", "header code")

LABELS = {"chrome": "Chrome", "safari": "Safari", "firefox": "Firefox",
          "edge": "Edge", "brave": "Brave", "chromium": "Chromium"}

_CHROMIUM_DIRS = {"chrome": "Google/Chrome", "edge": "Microsoft Edge",
                  "brave": "BraveSoftware/Brave-Browser", "chromium": "Chromium"}
# 钥匙串里放 cookie 密钥的那一项（yt-dlp 向 security 命令要的就是它），对话框上写的也是这个名字
_KEYCHAIN_ITEMS = {"chrome": "Chrome Safe Storage", "edge": "Microsoft Edge Safe Storage",
                   "brave": "Brave Safe Storage", "chromium": "Chromium Safe Storage"}
_SAFARI_FILES = ("Library/Cookies/Cookies.binarycookies",
                 "Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies")


def _guarded():
    """测试里绝不碰真实的浏览器数据（PYTEST_CURRENT_TEST），TLT_NO_BROWSER 同理。"""
    return bool(os.environ.get("PYTEST_CURRENT_TEST") or os.environ.get("TLT_NO_BROWSER"))


def _home():
    """浏览器数据所在的用户目录；不该读的时候返回 None。测试要验证分类逻辑就
    monkeypatch 这个函数指到临时目录。"""
    return None if _guarded() else os.path.expanduser("~")


def _load_extractor():
    """yt-dlp 的 cookie 读取函数（**会解密**，Chrome 上会向钥匙串要密钥）。不该读的
    时候返回 None。测试 monkeypatch 这个函数换成假的。"""
    if _guarded():
        return None
    from yt_dlp.cookies import extract_cookies_from_browser
    return extract_cookies_from_browser


def error_code(exc):
    """归不了类的异常只留类名：异常文本不往外带（里面是什么我们管不了）。"""
    return "error:" + type(exc).__name__


# ---- 数据目录 ----------------------------------------------------------

def _under(home, relative):
    """home 下的相对路径，按本机的分隔符拼。常量里的相对路径用 / 写；直接整串交给
    os.path.join 在 Windows 上会拼出正反斜杠混用的路径，和 pathlib 给的规范路径做字符串
    比较就对不上（2026-09-17 Windows CI：9 个用例因此失败）。"""
    return os.path.join(home, *relative.split("/"))


def store_dirs(browser):
    """这个浏览器放 cookie 的目录（macOS）。其它平台返回空：「目录在却不让列」是
    macOS 隐私保护的表现，别的平台没有这一类。"""
    home = _home()
    if home is None or sys.platform != "darwin":
        return ()
    if browser == "safari":
        return tuple(os.path.dirname(_under(home, f)) for f in _SAFARI_FILES)
    if browser == "firefox":
        return (_under(home, "Library/Application Support/Firefox/Profiles"),)
    sub = _CHROMIUM_DIRS.get(browser)
    return (_under(home, "Library/Application Support/" + sub),) if sub else ()


def _listing_refused(path):
    """目录在，但系统不让列。macOS 27 上 Chrome 就是这个样子：os.walk 把列目录的
    错误吞掉，yt-dlp 看到的是「找不到 cookie 库」。"""
    try:
        os.listdir(path)
    except PermissionError:
        return True
    except OSError:
        return False
    return False


def _missing_store_code(browser):
    if any(_listing_refused(d) for d in store_dirs(browser)):
        return BLOCKED
    return NO_DATA


def classify_exception(browser, exc):
    """读 cookie 时抛出的异常 → 代码。只看类型、errno 和一句固定的系统原话，
    不把异常文本带出去。"""
    import errno

    if (isinstance(exc, PermissionError)
            or getattr(exc, "errno", None) in (errno.EPERM, errno.EACCES)
            or "operation not permitted" in str(exc).lower()):
        return BLOCKED
    if isinstance(exc, FileNotFoundError):
        return _missing_store_code(browser)
    return error_code(exc)


def classify_stderr(browser, text):
    """`yt-dlp --cookies-from-browser` 子进程的 stderr → 代码；stderr 说的不是读
    cookie 的事就返回 None（这一层不知道登录状态，不硬给一个）。"""
    for line in (text or "").splitlines():
        low = line.lower()
        if "cookie" not in low:
            continue
        if "operation not permitted" in low or "permission denied" in low:
            return BLOCKED
        if "could not find" in low and "cookies database" in low:
            return _missing_store_code(browser)
    return None


# ---- 读取（会解密）：解析流地址时用 ---------------------------------------

def _is_tiktok(domain):
    return bool(domain) and "tiktok.com" in domain


def read_login(browser):
    """读这个浏览器的 TikTok cookie，返回 LoginRead(header, code)。

    header：拼好的 Cookie 头（只发给 TikTok），读不到为 None。有 tiktok.com 的 cookie
    但没有登录 cookie 时 header 照旧给出（和以前一样带上去），code 记 not_logged_in。

    读之前先只看一眼名字（_names_view，不解密）：哪个个人资料里有 TikTok 登录就让读取函数
    读哪个；读完再对一下——库里有名字、解密后的结果里没有，是「值没能解开」，不是「没有 cookie」。"""
    try:
        extractor = _load_extractor()
    except Exception as exc:
        return LoginRead(None, error_code(exc))
    if extractor is None:
        return LoginRead(None, NOT_READ)
    seen_code, profile = _names_view(browser)
    try:
        # profile 是个人资料目录的完整路径（yt-dlp 认路径）；没看出来就不给，它自己取最新的库
        jar = extractor(browser, profile=profile) if profile else extractor(browser)
        pairs, names = [], set()
        for c in jar:
            if _is_tiktok(c.domain):
                pairs.append("{}={}".format(c.name, c.value))
                names.add(c.name)
    except Exception as exc:
        return LoginRead(None, classify_exception(browser, exc))
    header = "; ".join(pairs) or None            # i18n: data（Cookie 头，只发给 TikTok）
    if any(n in names for n in LOGIN_COOKIE_NAMES):
        return LoginRead(header, OK)
    # Chromium 系的 cookie 值是加密的，密钥在钥匙串里；拿不到密钥时 yt-dlp 不报错，只是把
    # 解不开的条目丢掉。库里看得到登录 cookie 的名字（或者看得到 tiktok.com 的名字而解密后
    # 一条都没有）——说的就不能是「没有 cookie」「没登录」。解出来的那部分照旧带上去。
    if browser in _KEYCHAIN_ITEMS and (seen_code == OK
                                       or (seen_code == NOT_LOGGED_IN and not pairs)):
        return LoginRead(header, CANNOT_DECRYPT)
    return LoginRead(header, NOT_LOGGED_IN if pairs else NO_TIKTOK)


# ---- 探测（不解密）：启动自检用 -------------------------------------------

def _names_code(names):
    if names is None:
        return READABLE
    if not names:
        return NO_TIKTOK
    return OK if any(n in names for n in LOGIN_COOKIE_NAMES) else NOT_LOGGED_IN


def _newest(paths):
    best, best_m = None, None
    for p in paths:
        try:
            m = os.stat(p).st_mtime
        except OSError:
            continue
        if best is None or m > best_m:
            best, best_m = p, m
    return best


def _sqlite_names(path, sql):
    """只读 + immutable 打开（不加锁、不建 -wal/-journal，浏览器开着也能读），只查名字。
    immutable 不看 WAL：刚登录、还没落进主库的 cookie 这里看不到。"""
    uri = Path(path).as_uri() + "?mode=ro&immutable=1"
    conn = sqlite3.connect(uri, uri=True)
    try:
        return {str(row[0]) for row in conn.execute(sql)}
    finally:
        conn.close()


_CHROMIUM_SQL = "SELECT DISTINCT name FROM cookies WHERE host_key LIKE '%tiktok.com'"
_FIREFOX_SQL = "SELECT DISTINCT name FROM moz_cookies WHERE host LIKE '%tiktok.com'"
_RANK = {OK: 3, NOT_LOGGED_IN: 2, NO_TIKTOK: 1}


def _sqlite_store(browser):
    """cookie 放在 SQLite 里的浏览器：(根目录, 每个个人资料里库的相对位置, 只查名字的 SQL)。
    Safari（不是 SQLite）、没有数据目录、不该读的时候返回 None。"""
    dirs = store_dirs(browser)
    if not dirs or browser == "safari" or not os.path.isdir(dirs[0]):
        return None
    if browser == "firefox":
        return dirs[0], ("cookies.sqlite",), _FIREFOX_SQL
    return dirs[0], (os.path.join("Network", "Cookies"), "Cookies"), _CHROMIUM_SQL


def _scan_profiles(root, relative_candidates, sql):
    """根目录下**每个**个人资料各看一遍名字 → [(代码, 库的 mtime, 个人资料目录)]。

    以前和 yt-dlp 一样只看最新的那个库：登录在「Profile 1」、最后落盘的是「Default」时，
    结论是「没有 cookie」，两个文件的 mtime 一换又变成「读到了登录」。
    某个库看不成（损坏、读不了）不挡别的；一个都没看成，把第一个异常交给调用方归类。"""
    views, first_error = [], None
    for entry in sorted(os.listdir(root)):      # 列不了：PermissionError 交给调用方归类
        profile = os.path.join(root, entry)
        db = _newest([p for p in (os.path.join(profile, rel) for rel in relative_candidates)
                      if os.path.isfile(p)])
        if db is None:
            continue
        try:
            with open(db, "rb") as f:           # 先确认文件本身让不让读（只读 16 字节文件头）
                f.read(16)
            views.append((_names_code(_sqlite_names(db, sql)), os.stat(db).st_mtime, profile))
        except Exception as exc:
            if first_error is None:
                first_error = exc
    if not views and first_error is not None:
        raise first_error
    return views


def _best(views):
    """有登录的 > 有 tiktok.com 的 > 什么都没有的；同一档里取库最近写过的那个。"""
    return max(views, key=lambda v: (_RANK.get(v[0], 0), v[1]))


def _probe_sqlite(root, relative_candidates, sql):
    views = _scan_profiles(root, relative_candidates, sql)
    return _best(views)[0] if views else NO_DATA


def _names_view(browser):
    """(只看名字得到的代码, 该让读取函数读的个人资料目录)。不解密、不碰钥匙串、绝不抛异常：
    看不成就是 (None, None)，读取照旧进行，读不到的原因由读取函数自己的异常去归类。
    目录只在里面看得到 tiktok.com 的名字时给出——都没有，就和以前一样让 yt-dlp 取最新的库。"""
    try:
        store = _sqlite_store(browser)
        views = _scan_profiles(*store) if store else []
    except Exception:
        return None, None
    if not views:
        return None, None
    code, _mtime, profile = _best(views)
    return code, (profile if _RANK.get(code, 0) >= _RANK[NOT_LOGGED_IN] else None)


def login_profile(browser):
    """里面看得到 TikTok cookie 名字的那个个人资料目录，没有（或看不成）为 None。
    `yt-dlp --cookies-from-browser` 那一层用它，和 read_login() 读同一个个人资料。"""
    return _names_view(browser)[1]


def _safari_names(data):
    """Cookies.binarycookies 里 tiktok.com 的 cookie 名字。这个文件不加密，不碰钥匙串。
    格式读不懂返回 None（只能说「读得到」）。"""
    def cstr(buf, start):
        end = buf.index(b"\x00", start)
        return buf[start:end].decode("utf-8", "replace")

    try:
        if data[:4] != b"cook":
            return None
        pages = struct.unpack(">I", data[4:8])[0]
        sizes = struct.unpack(">{}I".format(pages), data[8:8 + 4 * pages])
        names, cursor = set(), 8 + 4 * pages
        for size in sizes:
            page = data[cursor:cursor + size]
            cursor += size
            count = struct.unpack("<I", page[4:8])[0]
            for off in struct.unpack("<{}I".format(count), page[8:8 + 4 * count]):
                length = struct.unpack("<I", page[off:off + 4])[0]
                rec = page[off:off + length]
                domain_off, name_off = struct.unpack("<II", rec[16:24])
                if _is_tiktok(cstr(rec, domain_off)):
                    names.add(cstr(rec, name_off))
        return names
    except (struct.error, ValueError, IndexError):
        return None


def _probe_safari(home):
    files = [_under(home, f) for f in _SAFARI_FILES]
    present = [f for f in files if os.path.isfile(f)]
    if not present:
        return _missing_store_code("safari")
    with open(present[0], "rb") as f:
        data = f.read()
    return _names_code(_safari_names(data))


def probe(browser):
    """这个浏览器的 cookie 库读不读得到、里面有没有 TikTok 登录 cookie 的**名字**。
    不解密、不调 yt-dlp 的读取函数、不碰钥匙串。返回代码。"""
    home = _home()
    if home is None:
        return NOT_READ
    try:
        if browser == "safari":
            return _probe_safari(home)
        store = _sqlite_store(browser)
        return _probe_sqlite(*store) if store else NO_DATA
    except Exception as exc:
        return classify_exception(browser, exc)


# ---- 给中控看的话：只写观察和能照做的一步 ----------------------------------

def fda_targets(environ=None, executable=None):
    """「完全磁盘访问权限」里要加的文件：解释器的真实路径，启动用的那个在前、现在跑的在后。

    以前的步骤写的是「加入 TikTok Live Translator」。2026-09-17 本机 TCC 日志量到的是另一回事：
    .app 的 CFBundleExecutable 是 bash 脚本，exec 进 python，main.py 再 execv 进 .venv、
    execve 进 .app 里的 python 链接——系统从头到尾没登记过这个 bundle（9 小时的 TCC 日志里
    bundle id 和 .app 的路径出现 0 次），登记的是解释器文件的**路径**：
        AUTHREQ_SUBJECT: subject=/opt/homebrew/Cellar/python@3.14/…/bin/python3.14   （启动用的）
        binary_path=/opt/anaconda3/bin/python3.13                                     （现在跑的）
        TCCDEvent type=Modify, service=kTCCServiceSystemPolicyAllFiles, identifier_type=Path
    那两条按路径登记的开关打开之后的第一场，日志里才不再有 Operation not permitted。
    两个路径里系统到底认哪一个还没有单独量过，所以两个都列；路径每次现算——
    建 .venv 的那个 Python 升级、被卸掉，或重建 .venv 之后它会变。启动器有 .venv 时先用
    建它的那个解释器（tools/find_python.sh），装上、升级别的 Python 不再把启动用的换掉
    （2026-10-19 Homebrew 顺带装上 python@3.15 之后，启动用的从 3.14 变成了 3.15，而 3.15 不在
    这项权限的列表里）。"""
    from .macbundle import LAUNCH_PYTHON_ENV

    env = os.environ if environ is None else environ
    targets = []
    for path in (env.get(LAUNCH_PYTHON_ENV), executable or sys.executable):
        if not path:
            continue
        real = os.path.realpath(path)
        if real not in targets:
            targets.append(real)
    return targets


# 「终端」这个 app 的位置（macOS 10.15 起在 /System 下）。从终端启动时第 2 步要把它也加进去
TERMINAL_APP = "/System/Applications/Utilities/Terminal.app"


def started_from_terminal(environ=None):
    """本程序是不是从终端里启动的（双击 Start.command、在终端里运行 python3 main.py）。

    2026-10-29：中控从「聚焦搜索」点 .app 启动，「完全磁盘访问权限」那几步却照样写着「用 Start.command 启动的话
    把「终端」也加进去」，照着做不下来。终端会给在它里面跑的程序设 TERM（「终端」和 iTerm2 还设 TERM_PROGRAM），
    环境变量跟着 exec 一路带到最终进程；从访达、程序坞、聚焦搜索打开 .app 时，系统给的环境里没有这两个。
    只看环境变量、不看 isatty：`| tee` 这类重定向下 stdout 不是终端，程序照样是从终端启动的。"""
    env = os.environ if environ is None else environ
    return bool(env.get("TERM_PROGRAM") or env.get("TERM"))


def quit_step(terminal=None):
    """「完全退出程序再打开」那一步，按启动方式写。terminal 为 None 时按 started_from_terminal()。"""
    terminal = started_from_terminal() if terminal is None else terminal
    if terminal:
        return L("退出 LiveCueDesk，再从终端重新打开（例如 Start.command）。系统提示重新打开「终端」时，按提示操作。",
                 "Quit LiveCueDesk, then start it from a terminal again (for example, with "
                 "Start.command). If macOS asks to reopen Terminal, do that.")
    return L("按 ⌘Q 退出 LiveCueDesk，然后重新打开。", "Press ⌘Q to quit LiveCueDesk, then open it again.")


# ---- 「完全磁盘访问权限」那几步旁边的按钮 -----------------------------------------------------------
#
# 2026-10-29 新 Mac 上，用户照着黄条的文字做不下来：是我们替他执行了
#   open "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
#   open -R <解释器的真实路径>
# 他把访达里选中的那个文件拖进列表才成功。这几个按钮做的就是这两条命令（从终端启动时再加一条显示「终端」），
# 只打开系统界面，程序绝不自己改系统设置。页面发来的指令只有类型（app/pipeline.py _open_fda），argv 全在这里写死，
# 不收页面传来的任何路径或参数。只在 macOS 上有（fda_buttons_here）。
FDA_SETTINGS_URL = "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
FDA_OPEN_SETTINGS = "open_fda_settings"
FDA_REVEAL_PYTHON = "reveal_python"
FDA_REVEAL_TERMINAL = "reveal_terminal"
FDA_OPEN_TYPES = (FDA_OPEN_SETTINGS, FDA_REVEAL_PYTHON, FDA_REVEAL_TERMINAL)
# 按钮上的字（web/app.js fdaLabel 同一套）。第 2 步和「终端」那一句按这个名字叫人去点（fda_steps(buttons=True)）
FDA_BUTTON_LABELS = {
    "settings": L("打开系统设置", "Open System Settings"),
    "python": L("在访达中显示", "Show Python in Finder"),
    "terminal": L("在访达中显示终端", "Show Terminal in Finder"),
}
# 这台电脑不是 macOS，指令硬发过来时回的那一句：什么都不执行
FDA_NOT_HERE = L("仅适用于 macOS", "macOS only")


def fda_buttons_here(platform=None):
    """这几个按钮只在 macOS 上有：别的平台没有「完全磁盘访问权限」这一页，也没有访达。"""
    return (sys.platform if platform is None else platform) == "darwin"


def fda_open_argvs(kind, targets=None):
    """按钮对应的 open 命令，每条一个 argv；认不出的 kind 是空列表。

    reveal_python 选中的是 fda_targets() 里的每个路径：和那几步里列的、黄条上写的是同一份，sys.executable 解析
    符号链接以后的那个一定在里面（另一个是启动用的解释器，和它不同时才多一条）。每个路径单独一条 open -R，
    一条没成不挡另一条。"""
    if kind == FDA_OPEN_SETTINGS:
        return [["open", FDA_SETTINGS_URL]]
    if kind == FDA_REVEAL_PYTHON:
        targets = fda_targets() if targets is None else list(targets)
        return [["open", "-R", path] for path in targets]
    if kind == FDA_REVEAL_TERMINAL:
        return [["open", "-R", TERMINAL_APP]]
    return []


def fda_open_failed(kind, rc=None, target=None):
    """按钮的 open 没成时那一句 notice：第一行说没成，换行后是自己能做的一步（页脚只画第一行，整段在悬停里；
    第八条：不猜为什么）。open 的退出码不上界面（终端那一行本来就有，pipeline._fda_exec_one）。target 是这一条 open -R 选中的路径。"""
    if kind == FDA_OPEN_SETTINGS:
        return L("无法打开系统设置\n手动前往「系统设置 > 隐私与安全性 > 完全磁盘访问权限」。",
                 "Couldn’t open System Settings\n"
                 "Go to System Settings > Privacy & Security > Full Disk Access.")
    return L("无法在访达中显示文件\n"
             "在「完全磁盘访问权限」列表下方点「+」，按 ⌘⇧G，粘贴 {} 并回车，然后点「打开」。",
             "Couldn’t show the file in Finder\n"
             "Click + under the Full Disk Access list, press ⌘⇧G, paste {}, press Return, and click "
             "Open.").format(target or "")


def fda_button_lines(targets=None, terminal=None):
    """带按钮的那几步（fda_steps(buttons=True)）里，每个按钮跟在哪一行后面：{"settings"|"python"|"terminal": 那一行}。
    「终端」那一个只在从终端启动时有。页面只拿这几行整行比对（web/app.js drawFdaLines，同 pathOfLine），不从文字里猜。"""
    return _fda_lines(targets, terminal, True)[1]


# 权限范围那一句。详情层里写在最前面：点按钮之前先看到
FDA_SCOPE = L("此权限授予 Python，由它运行的其他脚本也可读取受保护的数据。不再使用时可关闭。",
              "This access applies to Python, so other scripts it runs can also read protected data. Turn it "
              "off when no longer needed.")


def fda_steps(targets=None, terminal=None, buttons=False, scope=True):
    """系统拒绝读取时能照做的几步，一行一件事：权限范围、编号的三步、一行补充（不带按钮时三步前面多一行
    「为 Python 打开…」）。界面上都收在详情层里。

    2026-10-29 新 Mac 上，中控照着以前那一整段长文（系统设置路径、+、⌘⇧G、粘贴、回车、打开、开关、列表里叫
    python3.x、已在列表要先删再加、Start.command 要加「终端」、完全退出重开、权限范围）做不下来。现在：
      * 权限范围在最前面（D6，用户 10-22 按推荐「维持授权，把范围讲清楚」；2026-12-24 从最后一行挪到第一行：
        点按钮之前先看到）；
      * 三步各占一行、带编号：打开那一页；加 Python（路径在下面，每个路径单独一行）；完全退出再打开；
      * 「终端」那几句只对从终端启动的人说（started_from_terminal；terminal 显式给的话按给的）：从 .app 启动时
        系统登记的是解释器的路径（fda_targets 的说明），「终端」不相干；
      * 最后一行：列表里已经有它、开关也开着还是这样，删掉再做一次第 2 步（专家审查 I8；只写看得到的和能做的，
        不写为什么，「解释器换了文件，系统按指纹认它」没实测过）。

    路径行照旧整行就是「路径」（专家审查 I8）：解析失败的横幅里这几行由页面换成可复制的代码行（status.paths，
    app/pipeline.py _fda_paths；web/app.js 只按那个结构化字段认路径行，不从文字里猜），自检那一行和终端里照文字分行
    显示。

    buttons=True（持续提示和自检「浏览器登录」那一行，页面在 macOS 上画按钮，见 fda_button_lines）：第 1 步后面跟着
    「打开系统设置」，第 2 步叫人点「在访达中显示」、把选中的文件拖进列表（2026-10-29 用户就是这样做成的），从终端启动时
    「终端」那一句单独一行、叫人点「在访达中显示终端」。⌘⇧G 手动粘贴挪进 README / docs/faq 当备用，按钮打开失败时那一句
    notice 里也给（fda_open_failed）。buttons=False（解析失败的横幅，那里没有按钮）照旧是 ⌘⇧G 的写法。

    scope=False：不带权限范围那一句。自检那一行和顶上的提示在步骤前面还有别的行，它们自己把 FDA_SCOPE 放到
    详情第一行；解析失败那段话（代码 4003110）照旧跟在浏览器登录情况后面，用默认的 True。"""
    lines = _fda_lines(targets, terminal, buttons)[0]
    return L("\n", "\n").join(([FDA_SCOPE] if scope else []) + lines)


def _fda_lines(targets, terminal, buttons):
    """(fda_steps 的各行（不含权限范围那一句）, {按钮: 它跟在后面的那一行})。不带按钮时第二项是空的。"""
    targets = fda_targets() if targets is None else list(targets)
    terminal = started_from_terminal() if terminal is None else terminal
    names = L("、", ", ").join(os.path.basename(t) for t in targets)
    paths = L("\n", "\n").join(L("「{}」", "“{}”").format(t) for t in targets)
    each = L("（每个文件重复一次）", " (repeat for each file)") if len(targets) > 1 else ""
    named = L("在列表中显示为 {}。", "In the list it’s called {}.").format(names)
    open_page = L("1. 打开「系统设置 > 隐私与安全性 > 完全磁盘访问权限」。",
                  "1. Open System Settings > Privacy & Security > Full Disk Access.")
    lines, anchors = [], {}
    if buttons:
        anchors["settings"] = open_page
        anchors["python"] = L("2. 点「{}」，将选中的 Python 文件拖入列表，并打开开关{}。",
                              "2. Click {}, drag the selected file into the list, and turn on its "
                              "switch{}.").format(FDA_BUTTON_LABELS["python"], each)
        lines += [open_page, anchors["python"], paths, named]
        if terminal:
            anchors["terminal"] = L("同时点「{}」，将选中的「终端」拖入列表，并打开开关。",
                                    "Also click {}, drag the selected Terminal app into the list, and turn on "
                                    "its switch.").format(FDA_BUTTON_LABELS["terminal"])
            lines.append(anchors["terminal"])
    else:
        lines += [
            L("为 Python 打开「完全磁盘访问权限」：", "Turn on Full Disk Access for Python:"),
            open_page,
            L("2. 点「+」，按 ⌘⇧G，粘贴以下路径并回车，点「打开」，然后打开开关{}：",
              "2. Click +, press ⌘⇧G, paste the path below, press Return, click Open, and turn on its "
              "switch{}:").format(each),
            paths,
            named,
        ]
        if terminal:
            lines.append(L("「终端」以相同方式添加，路径为「{}」。",
                           "Add Terminal the same way. Its path is “{}”.").format(TERMINAL_APP))
    lines += [
        L("3. ", "3. ") + quit_step(terminal),
        L("开关已打开但仍无法读取时，在列表中选中该项，点「−」移除，再重复第 2 步。",
          "If the switch is on and access still fails, select the item in the list, click −, and repeat "
          "step 2."),
    ]
    return lines, anchors


def decrypt_steps(browsers):
    """cookie 的值没能解开时能照做的三步，一步一行：钥匙串里那一项的名字按浏览器给（要人输密码，得让他对得上）。"""
    items = L("、", ", ").join(L("「{}」", "“{}”").format(_KEYCHAIN_ITEMS[b]) for b in browsers
                              if b in _KEYCHAIN_ITEMS)
    return L("1. 点「开始翻译」。\n"
             "2. 出现请求访问{}的「钥匙串」对话框时，输入电脑密码。\n"
             "3. 点「始终允许」。",
             "1. Click Start.\n"
             "2. If a keychain dialog asks for access to {}, enter this computer’s password.\n"
             "3. Click Always Allow.").format(
                 items or L("浏览器的 Safe Storage", "the browser’s Safe Storage"))


LOGIN_STEPS = L("在 Safari 或 Chrome 中登录 TikTok 后重试。", "Sign in to TikTok in Safari or Chrome, then try again.")
KEYCHAIN_STEPS = L("如出现「钥匙串」对话框，点「始终允许」后重试。",
                   "If a keychain dialog is on screen, click Always Allow, then try again.")

# 每条拼在「Chrome：」后面，英文小写开头（冒号后接的不是完整句子）。
# BLOCKED 不点名谁拒绝了谁：observed_text 按浏览器逐条拼，写死浏览器名会让另一条说错。
# 这一张拼进自检的 detail，审计和终端记的是它，字不动；界面上显示的用下面的 _OBSERVED_UI
_OBSERVED = {
    OK: L("读到了 TikTok 登录", "found a TikTok sign-in"),
    BLOCKED: L("系统没给权限", "macOS hasn’t given access"),
    NO_DATA: L("没找到它的数据", "no data found"),
    NO_TIKTOK: L("没有 TikTok 的数据", "no TikTok data found"),
    NOT_LOGGED_IN: L("没看到 TikTok 登录", "no TikTok sign-in found"),
    CANNOT_DECRYPT: L("登录没能解开", "couldn’t unlock the sign-in"),
    KEYCHAIN_WAIT: L("没读完", "reading didn’t finish in time"),
    READABLE: L("看不出有没有登录 TikTok", "couldn’t tell whether you’re signed in to TikTok"),
    NOT_READ: L("未读取", "not read"),
}

# 同一批观察在界面上的说法（describe、observed_text 的 ui=True）：详情层、顶上提示、重新检查后的那一句
_OBSERVED_UI = {
    OK: L("已找到 TikTok 登录", "TikTok sign-in found"),
    BLOCKED: L("未获授权", "no access"),
    NO_DATA: L("未找到浏览器数据", "no browser data found"),
    NO_TIKTOK: L("没有 TikTok 数据", "no TikTok data found"),
    NOT_LOGGED_IN: L("未找到 TikTok 登录", "no TikTok sign-in found"),
    CANNOT_DECRYPT: L("无法解密登录信息", "couldn’t unlock the sign-in"),
    KEYCHAIN_WAIT: L("读取未完成", "reading didn’t finish"),
    READABLE: L("无法确认是否已登录 TikTok", "couldn’t tell whether you’re signed in to TikTok"),
    NOT_READ: L("未读取", "not read"),
}


def label(browser):
    return LABELS.get(browser, str(browser))


def describe(code, ui=False):
    code = str(code)
    if code.startswith("error:"):
        return L("读取出错（{}）", "error while reading ({})").format(code[len("error:"):])
    return (_OBSERVED_UI if ui else _OBSERVED).get(code, L("读取结果 {}", "read result {}").format(code))


def observed_text(login, ui=False):
    """{浏览器: 代码} → 「Chrome：系统没给权限；Safari：系统没给权限」；ui=True 用界面上的说法。"""
    return L("；", "; ").join(L("{}：{}", "{}: {}").format(label(b), describe(c, ui))
                             for b, c in (login or {}).items())


def steps_list(login, buttons=False, sign_in=LOGIN_STEPS, scope=True):
    """和这些观察对应的、能照做的步骤，一项一件事（可能不止一项，一项里可能分了行）。buttons、scope 原样交给 fda_steps
    （自检那一行在 macOS 上画按钮时为真）；sign_in 是「去登录」那一步的说法（自检那一行没有「重试」可点）。"""
    login = login or {}
    codes = set(login.values())
    steps = []
    if BLOCKED in codes:
        steps.append(fda_steps(buttons=buttons, scope=scope))
    if codes & {NOT_LOGGED_IN, NO_TIKTOK, NO_DATA}:
        steps.append(sign_in)
    if CANNOT_DECRYPT in codes:
        steps.append(decrypt_steps([b for b, c in login.items() if c == CANNOT_DECRYPT]))
    if KEYCHAIN_WAIT in codes:
        steps.append(KEYCHAIN_STEPS)
    if not steps and any(str(c).startswith("error:") for c in codes):
        steps.append(L("问题持续时，将此情况反馈给开发者。", "If this continues, report it to the developer."))
    return steps


def steps_text(login, lines=False):
    """steps_list 接成一段。lines=True（解析失败那段话 browser_only_advice）：有哪一步分了行（「完全磁盘访问权限」、
    解密那几步）时每一步另起一行，不接在别的步骤后面（审查第 1 轮）。"""
    steps = steps_list(login)
    if lines and any("\n" in step for step in steps):
        return L("\n", "\n").join(steps)
    return L("", " ").join(steps)            # 中文句子直接相连，英文句子之间要空格


# 读得到（或者还没有 cookie 库）、只是里面没有可用的登录：能照做的一步是去登录
_SIGN_IN_STEPS = L("在 {} 中登录 TikTok。", "Sign in to TikTok in {}.")
_SIGN_IN_RETRY = L("在 {} 中登录 TikTok 后重试。", "Sign in to TikTok in {}, then try again.")
_SIGN_IN_CODES = (NOT_LOGGED_IN, NO_TIKTOK, NO_DATA, READABLE)


def no_login_notice(login, seen=None, buttons=False):
    """登录优先那一步（resolver.LOGIN_LAYER）没读到可用的 TikTok 登录时，挂在界面顶部的那条持续提示（不挡开播，
    那一步读到登录就撤）。写三件事：读不到哪个浏览器、为什么看得出；这意味着哪类直播间可能连不上；能照做的步骤。

    login 是那一步的观察 {浏览器: 代码}：没点名浏览器时只有 Safari（resolver._login_first_browsers）。seen 是同一次
    解析里各层的观察合在一起（pipeline._login_seen），只用来照实补一句「这次用了 Chrome 里的登录」。

    第一行是主行（页面上一直露着），换行后都是详情（web/app.js foldIncident 收在按钮后面，手机同看只收第一行）。
    系统拒绝读取时：主行只说读不到哪个浏览器，详情依次是权限范围、影响、别的浏览器读到了登录（有才有）、授权那几步。别的几种：
    第一种观察做主行，它能做的一步、其余观察（各带自己能做的一步）、别的浏览器读到了登录（有才有）、影响都在详情里。
    不指向自检那一行：步骤就在这条提示里。

    buttons=True（pipeline._sync_login_incident 在 macOS 上给）：那几步按页面上的按钮写（fda_steps(buttons=True)），
    这条提示同时带 fda_button_lines，页面把按钮接在对应的那一行后面。"""
    login = {b: c for b, c in (login or {}).items() if c != NOT_READ}
    codes = set(login.values())
    borrowed = _borrowed_later(login, seen)
    if BLOCKED in codes:
        lines = [L("无法读取 {} 登录信息", "Can’t read {} sign-in").format(
                     L("、", ", ").join(label(b) for b, c in login.items() if c == BLOCKED)),
                 FDA_SCOPE, _NO_LOGIN_IMPACT]
        if borrowed:
            lines.append(borrowed)
        lines.append(fda_steps(buttons=buttons, scope=False))
        if KEYCHAIN_WAIT in codes:
            lines.append(KEYCHAIN_STEPS)
        return L("\n", "\n").join(lines)
    lines = _observed_heads(login)
    if borrowed:
        lines.append(borrowed)
    lines.append(_NO_LOGIN_IMPACT)
    return L("\n", "\n").join(lines)


def _observed_heads(login):
    """没被拒的那几种，一行一条：每种观察一句（同一种的几个浏览器并在一句里），后面跟着它能照做的一步。"""
    if not login:
        return [L("未找到可用的浏览器", "No supported browser found"), LOGIN_STEPS]
    groups = {}
    for browser, code in login.items():
        groups.setdefault(NOT_LOGGED_IN if code == NO_TIKTOK else code, []).append(browser)
    lines = []
    for code, browsers in groups.items():
        names = L("、", ", ").join(label(b) for b in browsers)
        if code == NOT_LOGGED_IN:
            head, step = L("{} 中未找到 TikTok 登录", "No TikTok sign-in found in {}"), _SIGN_IN_RETRY
        elif code == NO_DATA:
            head, step = L("未找到 {} 登录信息", "No sign-in data in {}"), _SIGN_IN_RETRY
        elif code == READABLE:
            head = L("无法确认 {} 登录状态", "Can’t confirm {} sign-in")
            step = L("未登录时，在 {} 中登录 TikTok。", "If you aren’t signed in, sign in to TikTok in {}.")
        elif code == CANNOT_DECRYPT:
            head, step = L("无法解密 {} 登录信息", "Can’t decrypt {} sign-in"), decrypt_steps(browsers)
        elif code == KEYCHAIN_WAIT:
            head, step = L("读取 {} 登录信息超时", "Reading {} sign-in timed out"), KEYCHAIN_STEPS
        else:
            code = str(code)
            lines += [L("读取 {} 登录信息失败", "Reading {} sign-in failed").format(names),
                      L("技术细节：{}", "Details: {}").format(
                          code[len("error:"):] if code.startswith("error:") else code)]
            continue
        lines += [head.format(names), step.format(names)]
    return lines


def _borrowed_later(login, seen):
    """同一次解析里，登录优先那一步以外的浏览器读到了登录（后面几步借用了它）：照实说一句。没有就是空串。"""
    others = [b for b, c in (seen or {}).items() if c == OK and b not in login]
    if not others:
        return ""
    return L("本次使用了 {} 中的 TikTok 登录信息。", "This time, the TikTok sign-in from {} was used.").format(
        L("、", ", ").join(label(b) for b in others))


_NO_LOGIN_IMPACT = L("需要登录的直播间可能无法连接，其他直播间不受影响。",
                     "Streams that need a sign-in may not connect. Other streams work as usual.")


def recheck_notice(first, terminal=None):
    """「重新检查」（pipeline._recheck_browser_login）之后的那一句 notice：登录优先那一步要读的浏览器
    （first，{浏览器: probe 的代码}）现在读不读得到。第一行写看到的，换行后是能做的一步（页脚只画第一行，整段在悬停里）。

    2026-10-29 新 Mac 上，中控照着做完以后，在点「开始翻译」之前没有任何地方告诉他成没成：程序只在启动、开场的
    整轮自检和下一次解析时才重新看权限，自检那一行在 Chrome 读到登录时本来就是「通过」，开没开权限看起来一样。
    要不要重开进程，由这里当场看到的结果说：系统仍然拒绝读取，就叫人按 ⌘Q 完全退出再打开。"""
    if not first:
        return L("未找到可用的浏览器", "No supported browser found")
    names = L("、", ", ").join(label(b) for b in first)
    codes = set(first.values())
    if codes == {OK}:
        return L("已找到 {} 的 TikTok 登录", "TikTok sign-in found in {}").format(names)
    if BLOCKED in codes:
        blocked = L("、", ", ").join(label(b) for b, c in first.items() if c == BLOCKED)
        return (L("仍无法读取 {} 登录信息，需要重新打开程序\n", "Still can’t read {} sign-in. Reopen the app.\n").format(blocked)
                + quit_step(terminal))
    if codes <= {NOT_LOGGED_IN, NO_TIKTOK}:
        # 读得到、里面看得出没有登录 cookie。READABLE（看不出登没登录）、NO_DATA（没找到 cookie 库）不能这么说
        return (L("{} 中未找到 TikTok 登录", "No TikTok sign-in found in {}").format(names) + L("\n", "\n")
                + _SIGN_IN_RETRY.format(names))
    seen = L("已重新检查：{}", "Checked again: {}").format(observed_text(first, ui=True))
    if codes <= set(_SIGN_IN_CODES):
        return seen + L("\n", "\n") + _SIGN_IN_STEPS.format(names)
    return seen


def browser_only_advice(login):
    """解析以 kind=browser_only 收场时，附在固定话术后面的那一段：两个借登录的层
    看到了什么、对应能做什么。没有观察（没试浏览器）返回空串。"""
    return lookup_advice(login)


def fda_needed(login, first=None):
    """解析以 kind=browser_only 收场的那段话里带不带「完全磁盘访问权限」那几步。pipeline._fda_paths 按同一个判断
    决定状态里带不带要加的路径：话里有那一步，页面才有地方放可复制的路径行。

    系统拒绝读取（BLOCKED）了某个浏览器、又一个登录都没借到：带（一直如此）。借到了别的浏览器的登录（OK）：只在
    登录优先那一步要读的浏览器（first，resolver._login_first_browsers）被拒时带。2026-10-29 新 Mac 上那三次解析：
    登录优先那一层三次都没读到 Safari（系统拒绝读取），后面几层借到了 Chrome 的登录，话里却只说「已借用 Chrome 的
    登录再试」，Safari 没读到这件事一个字没有；Safari 有了权限之后，同一房间第一层 791 毫秒就拿到了（一次观察，
    不写成原因）。被拒的只是后面几层才读的浏览器、登录优先那一步读到了：不带，那几步帮不上这一步。first 不知道
    （None）时只要有被拒的就带。"""
    login = {b: c for b, c in (login or {}).items() if c != NOT_READ}
    blocked = [b for b, c in login.items() if c == BLOCKED]
    if not blocked:
        return False
    if OK not in login.values() or first is None:
        return True
    return any(b in first for b in blocked)


_BORROWED = L("已使用 {} 中的 TikTok 登录信息重试，仍未获取流地址。",
              "Tried again with the TikTok sign-in from {}. Still no stream URL.")
_LOOKED = L("浏览器登录信息：{}", "Browser sign-ins: {}")


def lookup_advice(login, first=None):
    """browser_only_advice 的那一段，多知道一件事：first 是登录优先那一步要读的浏览器
    （resolver._login_first_browsers，见 fda_needed），pipeline.browser_only_message 收场时给；不知道是 None。
    借到了别的浏览器的登录、而 first 里的浏览器被系统拒绝读取时，照样留着它的观察和完全磁盘访问权限那几步。

    这一段都是详情：一行一件事，前后都换行，pipeline.browser_only_message 的第一句单独做主行，后面的「粘 .flv」
    另起一行（那是另一件事）。那一句的英文开头带一个空格，横幅按行画时每行去掉首尾空白（web/app.js foldLines）。"""
    login = {b: c for b, c in (login or {}).items() if c != NOT_READ}
    if not login:
        return ""
    borrowed = [b for b, c in login.items() if c == OK]
    lines = []
    if borrowed:
        lines.append(_BORROWED.format(L("、", ", ").join(label(b) for b in borrowed)))
        # 借到了，可登录优先那一步要读的浏览器被系统拒绝读取：照实留着它的观察和完全磁盘访问权限那几步。
        # 只写看到的，不写「所以」
        login = {b: c for b, c in login.items() if c == BLOCKED} if fda_needed(login, first) else {}
    if login:
        lines.append(_LOOKED.format(observed_text(login, ui=True)))
        steps = steps_text(login, lines=True)
        if steps:
            lines.append(steps)
    return L("\n", "\n") + L("\n", "\n").join(lines) + L("\n", "\n")
