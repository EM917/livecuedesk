# i18n: done
"""启动时的系统对话框在终端和运行日志（app/runlog.py）里的那一份：界面改短以前的原句，一个字不动（分工同
app/incident_log.py）。弹框上的字在 app/bootstrap.py、app/instance.py、app/update_guard.py 和 main.py。

main.py 的 _info_dialog、_fail_alert 收这里交出的句子当 log。原句里本来就有的换行照旧（终端里一直是分行打的）。
_fail_alert 的 detail（详细记录、技术细节、系统返回）原来就接在下一行，由它自己打，这里不带。

只用标准库、兼容 Python 3.9：自举阶段（.venv 没装好时）就要用。"""

_WAIT = "装好窗口会自己打开，先别再点开程序。"  # i18n: terminal
_RESUMES = "看看网络，再打开程序，会接着装。"  # i18n: terminal
INSTALL_BUSY = "另一份 LiveCueDesk 还在装组件，等它装完再打开。"  # i18n: terminal
REBUILD_BLOCKED = "程序还开着，这次没装组件。\n先退出它，再打开。"  # i18n: terminal
INSTALL_FAILED = "组件没装完。\n" + _RESUMES  # i18n: terminal
PARTS_MISSING = "组件没装全，程序打不开。\n" + _RESUMES  # i18n: terminal
FFMPEG_MISSING = "找不到 ffmpeg，重开程序会自动补装。"  # i18n: terminal
ASR_MISSING = "语音识别的组件没装好，重开程序会自动补装。"  # i18n: terminal
REOPEN_BY_HAND = "已退回更新前的版本，但没能自动重开。请再打开一次 LiveCueDesk。"  # i18n: terminal
LINK_NOT_STARTED = "程序已经开着，直播间没有自动开始。\n在那个窗口里贴上地址，点「开始翻译」。"  # i18n: terminal


def installing(recorded=None, actual=None, venv_existed=False, requirements_only=False):
    """参数同 bootstrap.install_dialog_text。"""
    if requirements_only:
        head = "组件有更新，正在补装，一般不到一分钟。\n"  # i18n: terminal
    elif recorded and actual and recorded != actual:
        head = "Python 从 {} 换成了 {}，正在重装组件，大约 2–5 分钟。\n".format(recorded, actual)  # i18n: terminal
    elif venv_existed:
        head = "缺了些组件，正在补装，大约 2–5 分钟。\n"  # i18n: terminal
    else:
        head = "第一次用，正在装组件，大约 2–5 分钟。\n"  # i18n: terminal
    return head + _WAIT


def pip_missing(marked):
    return "缺少安装工具 pip，补装没成功。\n" + (  # i18n: terminal
        "下次打开程序会自动重装组件，约 1.4 GB，要联网。" if marked else  # i18n: terminal
        "删掉程序文件夹里的 .venv，再打开程序，组件会重装，约 1.4 GB，要联网。")  # i18n: terminal


def disk_full(free_gb=None):
    left = "" if free_gb is None else "，现在剩 {:.1f} GB".format(free_gb)  # i18n: terminal
    return ("磁盘空间不够，组件没装完{}。\n"  # i18n: terminal
            "组件约 1.4 GB，语音和翻译模型另要约 4 GB。腾点空间再打开，会接着装。").format(left)  # i18n: terminal


def no_packages(python_version, supported):
    return ("没找到适合 Python {} 的安装包。\n装 Python {}，删掉程序文件夹里的 .venv，再用新装的 Python 运行一次 main.py"  # i18n: terminal
            "（例如 python3.13 main.py）。").format(python_version, " 或 ".join(supported))  # i18n: terminal


def server_unreachable():
    return "组件没装完，连不上下载服务器。\n" + _RESUMES  # i18n: terminal


def package_not_found(logged):
    return "组件没装完，有的安装包没找到。\n再打开程序会重试" + (  # i18n: terminal
        "，还不行就把下面的记录发给开发者。" if logged else "。")  # i18n: terminal


def ports_taken(first, last):
    return "启动不了，端口 {}–{} 都被占了。\n关掉占用它们的程序再打开。".format(first, last)  # i18n: terminal


def backend_crashed(exc):
    return "后台服务异常退出：{}".format(exc)  # i18n: terminal


def rolled_back(from_version, to_version):
    return "新版 v{} 开了两次，字幕界面都没连上，已退回 v{}，马上重新打开。".format(  # i18n: terminal
        str(to_version or "?").lstrip("vV"), str(from_version or "?").lstrip("vV"))


def other_install(found, link_not_started=False):
    """端口上已经有本程序时说的话，参数 found 同 instance.other_install_text；link_not_started：带着直播间链接启动、
    链接没有自动开始。两件事都没有是 None。"""
    notes = []
    if found is not None and found.same is not True:
        if found.same is False and found.version:
            first = "打开的是另一个文件夹里的 v{}，它本来就开着。".format(found.version)  # i18n: terminal
        elif found.same is False:
            first = "打开的是另一个文件夹里的那份，它本来就开着。"  # i18n: terminal
        else:
            first = "程序已经开着，打开的是那一份，看不出是不是这个文件夹里的。"  # i18n: terminal
        notes.append(first + "\n要用这个文件夹里的这份，先退出它，再打开一次。")  # i18n: terminal
    if link_not_started:
        notes.append(LINK_NOT_STARTED)
    return "\n\n".join(notes) or None  # i18n: terminal
