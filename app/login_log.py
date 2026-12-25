# i18n: done
"""「没有读到 TikTok 登录」的持续提示、TikTok 不给流地址（代码 4003110）收场那段话，在终端和运行日志（app/runlog.py）
里的那一份：界面改短以前的原句，一个字不动（分工同 app/incident_log.py）。界面上的字在 app/browser_login.py 和
pipeline.browser_only_message，怎么改都不影响这里。

原句里带「完全磁盘访问权限」那几步的本来就分行打（路径单独一行好复制），照旧分行；别的都是一行。
看到了什么（observed_text）、带不带那几步（fda_needed）仍问 browser_login：那两样没有改过。"""
import os

from . import browser_login as bl

_LOGIN_STEPS = "在 Safari 或 Chrome 里登录一次 TikTok。"  # i18n: terminal
_KEYCHAIN_STEPS = "屏幕上有「钥匙串」框的话，点「始终允许」再试。"  # i18n: terminal
_IMPACT = "要登录才能看的直播间可能连不上，别的照常。"  # i18n: terminal


def _names(browsers):
    return "、".join(str(bl.label(b)) for b in browsers)  # i18n: terminal


def _fda_steps(buttons):
    targets = bl.fda_targets()
    terminal = bl.started_from_terminal()
    each = "（每个都做一遍）" if len(targets) > 1 else ""  # i18n: terminal
    named = "列表里它叫 {}。".format("、".join(os.path.basename(t) for t in targets))  # i18n: terminal
    paths = ["「{}」".format(t) for t in targets]  # i18n: terminal
    if buttons:
        lines = ["1. 点「打开完全磁盘访问设置」。",  # i18n: terminal
                 "2. 点「在访达里选中 Python」，把选中的文件拖进列表，打开它的开关{}。".format(each)] + paths + [named]  # i18n: terminal
        if terminal:
            lines.append("你是从终端启动的，还要点「在访达里选中终端」，把「终端」也拖进列表，打开开关。")  # i18n: terminal
    else:
        if terminal:
            named += "「终端」也这样加，路径是「{}」。".format(bl.TERMINAL_APP)  # i18n: terminal
        lines = ["给 Python 打开「完全磁盘访问权限」：",  # i18n: terminal
                 "1. 打开「系统设置」→「隐私与安全性」→「完全磁盘访问权限」。",  # i18n: terminal
                 "2. 点「+」，按 ⌘⇧G，粘贴下面的路径，回车，点「打开」，再打开它的开关{}：".format(each)] + paths + [named]  # i18n: terminal
    lines += ["3. 退出 LiveCueDesk，再从终端打开（比如双击 Start.command）。系统要重开「终端」就照做。" if terminal  # i18n: terminal
              else "3. 按 ⌘Q 退出 LiveCueDesk，再打开。",  # i18n: terminal
              "加过了、开关也开着还不行，就在列表里选中它，点「−」删掉，重做第 2 步。",  # i18n: terminal
              "这个权限给的是 Python，用它跑的别的脚本也能读这台电脑上受保护的数据。不用了就把开关关掉。"]  # i18n: terminal
    return "\n".join(lines)  # i18n: terminal


def _decrypt_steps(browsers):
    items = "、".join("「{}」".format(bl._KEYCHAIN_ITEMS[b]) for b in browsers if b in bl._KEYCHAIN_ITEMS)  # i18n: terminal
    return "再点一次「开始翻译」，弹出「钥匙串」框（要访问{}）时，输入这台电脑的密码，点「始终允许」。".format(  # i18n: terminal
        items or "浏览器的 Safe Storage")  # i18n: terminal


def _steps(login):
    """解析失败那段话里的步骤：有哪一步分了行，每一步都另起一行；都没分行就接成一句。"""
    codes = set(login.values())
    steps = []
    if bl.BLOCKED in codes:
        steps.append(_fda_steps(False))
    if codes & {bl.NOT_LOGGED_IN, bl.NO_TIKTOK, bl.NO_DATA}:
        steps.append(_LOGIN_STEPS)
    if bl.CANNOT_DECRYPT in codes:
        steps.append(_decrypt_steps([b for b, c in login.items() if c == bl.CANNOT_DECRYPT]))
    if bl.KEYCHAIN_WAIT in codes:
        steps.append(_KEYCHAIN_STEPS)
    if not steps and any(str(c).startswith("error:") for c in codes):
        steps.append("一直这样就反馈给开发者。")  # i18n: terminal
    return ("\n" if any("\n" in step for step in steps) else "").join(steps)  # i18n: terminal


def _heads(login):
    if not login:
        return "没找到能读登录的浏览器。"  # i18n: terminal
    groups = {}
    for browser, code in login.items():
        groups.setdefault(bl.NOT_LOGGED_IN if code == bl.NO_TIKTOK else code, []).append(browser)
    said = {bl.NOT_LOGGED_IN: "{} 里没有 TikTok 登录，去登录一下。",  # i18n: terminal
            bl.NO_DATA: "没找到 {} 的登录数据，去那里登录一下 TikTok。",  # i18n: terminal
            bl.READABLE: "看不出 {} 里有没有登录 TikTok，没登录就去登录一下。",  # i18n: terminal
            bl.CANNOT_DECRYPT: "{} 里的 TikTok 登录没能解开。",  # i18n: terminal
            bl.KEYCHAIN_WAIT: "读 {} 里的 TikTok 登录，没等到结果。"}  # i18n: terminal
    heads = []
    for code, browsers in groups.items():
        if code in said:
            heads.append(said[code].format(_names(browsers)))
        else:
            code = str(code)
            heads.append("读 {} 里的 TikTok 登录时出错（{}）。".format(  # i18n: terminal
                _names(browsers), code[len("error:"):] if code.startswith("error:") else code))
    return "".join(heads)  # i18n: terminal


def no_login(login, seen=None, buttons=False):
    """挂在顶上的「没有读到 TikTok 登录」。参数同 browser_login.no_login_notice。"""
    login = {b: c for b, c in (login or {}).items() if c != bl.NOT_READ}
    codes = set(login.values())
    others = [b for b, c in (seen or {}).items() if c == bl.OK and b not in login]
    borrowed = "这次用了 {} 里的 TikTok 登录。".format(_names(others)) if others else ""  # i18n: terminal
    if bl.BLOCKED in codes:
        lines = ["读不到 {} 里的 TikTok 登录，系统没给权限。".format(  # i18n: terminal
            _names(b for b, c in login.items() if c == bl.BLOCKED)), _IMPACT]
        if borrowed:
            lines.append(borrowed)
        lines.append(_fda_steps(buttons))
        if bl.KEYCHAIN_WAIT in codes:
            lines.append(_KEYCHAIN_STEPS)
        return "\n".join(lines)  # i18n: terminal
    text = _heads(login) + borrowed + _IMPACT
    if bl.CANNOT_DECRYPT in codes:
        text += _decrypt_steps([b for b, c in login.items() if c == bl.CANNOT_DECRYPT])
    if bl.KEYCHAIN_WAIT in codes:
        text += _KEYCHAIN_STEPS
    return text


def _advice(login, first):
    login = {b: c for b, c in (login or {}).items() if c != bl.NOT_READ}
    if not login:
        return ""
    seen = "借用浏览器里的 TikTok 登录时观察到——{}。"  # i18n: terminal
    borrowed = [b for b, c in login.items() if c == bl.OK]
    if borrowed:
        head = "已借用 {} 里的 TikTok 登录再试，TikTok 仍然没有给出流地址。".format(_names(borrowed))  # i18n: terminal
        if not bl.fda_needed(login, first):
            return head
        login = {b: c for b, c in login.items() if c == bl.BLOCKED}
        return "\n" + head + seen.format(bl.observed_text(login)) + "\n" + _steps(login) + "\n"
    steps = _steps(login)
    if "\n" not in steps:
        return seen.format(bl.observed_text(login)) + steps
    return "\n" + seen.format(bl.observed_text(login)) + "\n" + steps + "\n"


def browser_only(retries, login=None, first=None):
    """TikTok 不给流地址、重试完收场的那段话。参数同 pipeline.browser_only_message。"""
    return ("TikTok 不把这个直播间的流地址给程序（代码 4003110）。已自动重试 {} 次，原因 TikTok 不说明；"  # i18n: terminal
            "有时过一会儿再点「开始翻译」就好，有时整场都不给。").format(retries) + _advice(login, first) + (  # i18n: terminal
        "想现在就看：把直播间链接和浏览器里的 .flv 地址一起粘进来（中间空格隔开），一次约两周有效。"  # i18n: terminal
        "也可以在浏览器里打开这个直播间，看看主播是不是在播。")  # i18n: terminal
