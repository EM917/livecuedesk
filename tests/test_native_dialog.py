"""app/native_dialog.py：启动期对话框（安装提示、缺组件、致命错误）的命令组装。

以前命令直接拼在 main.py 的 _info_dialog / _fail_alert 里，而 main.py 测不了（import 就
execv），所以对话框长什么样从来没有测试。组装挪进 app/native_dialog.py 之后，这里钉两件事：

1. 中文模式下拼出来的东西与搬家前逐字节相同。下面的 _before_* 是搬家前（f57639e）main.py 里
   _esc_osa、_info_dialog、_fail_alert 那几处的原样抄写，**不许跟着新代码改**——它们就是基准
   （唯一改过的是说明类的按钮字：12-24 文案定稿把「知道了」统一成「好」）；
2. main.py 真的在用它，参数也没变：读语法树，不 import。
"""
import ast
from pathlib import Path

import pytest

from app import i18n, native_dialog
from app.i18n import L

REPO = Path(__file__).resolve().parent.parent


# ---- 搬家前 main.py 的原样 ------------------------------------------------------------------

def _before_esc_osa(text):
    return text.replace("\\", "\\\\").replace('"', '\\"')


def _before_info_argv(message):
    return ["osascript", "-e",
            'display dialog "{}" with title "LiveCueDesk" buttons {{"好"}} '
            'default button 1 with icon note giving up after 600'.format(_before_esc_osa(message))]


def _before_fail_argv(message):
    return ["osascript", "-e",
            'display dialog "{}" with title "LiveCueDesk" buttons {{"好"}} '
            'default button 1 with icon caution'.format(_before_esc_osa(message))]


def _before_messagebox(message):
    return message, "LiveCueDesk"           # MessageBoxW(None, message, APP_NAME, 0x30)


MESSAGES = [
    "首次运行：正在自动安装运行组件（约需 2–5 分钟，取决于网速）。\n完成后会自动打开窗口。",
    "无法启动本地服务：端口 8765–8774 全部被占用（[Errno 48] Address already in use）。\n"
    "请关闭占用这些端口的程序后重新打开。",
    'C:\\Users\\Zhang San\\.venv 里有 "双引号"、已经转义过的 \\" 和结尾的反斜杠\\',
    "程序已经开着，直播间没有自动开始。\n在那个窗口里贴上地址。",
    "⚠️ niño 🎉 {} {0} %s",
    "",
]


@pytest.fixture(autouse=True)
def _chinese(monkeypatch):
    """中文界面、没有一次性覆盖：闸关着时、以及开闸后老装机在生产里的样子。"""
    monkeypatch.setitem(i18n._state, "lang", i18n.ZH)
    monkeypatch.setitem(i18n._state, "override", None)


def _all_plain_str(values):
    return all(type(v) is str for v in values)


@pytest.mark.parametrize("message", MESSAGES)
def test_info_dialog_argv_is_byte_identical_to_before(message):
    argv = native_dialog.osascript_argv(message, button=native_dialog.INFO_BUTTON,
                                        icon="note", giving_up=600)
    assert argv == _before_info_argv(message)
    assert _all_plain_str(argv)


@pytest.mark.parametrize("message", MESSAGES)
def test_fail_alert_argv_is_byte_identical_to_before(message):
    argv = native_dialog.osascript_argv(message, button=native_dialog.FAIL_BUTTON, icon="caution")
    assert argv == _before_fail_argv(message)
    assert _all_plain_str(argv)


@pytest.mark.parametrize("message", MESSAGES)
def test_windows_messagebox_args_are_unchanged(message):
    args = native_dialog.messagebox_args(message)
    assert args == _before_messagebox(message)
    assert _all_plain_str(args)


def test_a_bilingual_message_reaches_the_os_as_the_same_plain_chinese():
    """print 取中文、对话框也是这句中文；交给系统的是普通 str，不是 str 子类。"""
    message = MESSAGES[2]
    bi = L(message, 'English with "quotes" and a backslash\\')
    info = native_dialog.osascript_argv(bi, button=native_dialog.INFO_BUTTON, icon="note", giving_up=600)
    fail = native_dialog.osascript_argv(bi, button=native_dialog.FAIL_BUTTON, icon="caution")
    box = native_dialog.messagebox_args(bi)
    assert info == _before_info_argv(message) and _all_plain_str(info)
    assert fail == _before_fail_argv(message) and _all_plain_str(fail)
    assert box == _before_messagebox(message) and _all_plain_str(box)


def test_esc_osa_escapes_backslashes_before_quotes():
    assert native_dialog.esc_osa('a\\"b') == 'a\\\\\\"b'
    assert native_dialog.esc_osa("无需转义") == "无需转义"


# ---- main.py 的接线（不 import，读语法树） -----------------------------------------------

def _main_function(name):
    tree = ast.parse((REPO / "main.py").read_text(encoding="utf-8"))
    return next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == name)


def _dotted(node):
    """a.b.c 这种名字链还原成字符串；别的表达式返回 None。"""
    parts = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if not isinstance(node, ast.Name):
        return None
    return ".".join([node.id] + parts[::-1])


def _calls(func, dotted):
    """func 里所有调用名以 dotted 结尾的调用（ctypes.windll.user32.MessageBoxW 认 user32.MessageBoxW）。"""
    return [n for n in ast.walk(func) if isinstance(n, ast.Call)
            and ("." + (_dotted(n.func) or "")).endswith("." + dotted)]


def _shape(call):
    """(位置参数, {关键字: 值})：字面量取值，名字链取字符串。"""
    def value(node):
        try:
            return ast.literal_eval(node)
        except ValueError:
            return _dotted(node) or ast.dump(node)
    return [value(a) for a in call.args], {k.arg: value(k.value) for k in call.keywords}


def test_main_info_dialog_uses_the_note_dialog_that_gives_up_after_ten_minutes():
    (call,) = _calls(_main_function("_info_dialog"), "native_dialog.osascript_argv")
    assert _shape(call) == (["message"], {"button": "native_dialog.INFO_BUTTON",
                                          "icon": "note", "giving_up": 600})


def test_main_fail_alert_uses_the_caution_dialog_and_the_messagebox_args():
    func = _main_function("_fail_alert")
    (call,) = _calls(func, "native_dialog.osascript_argv")
    assert _shape(call) == (["message"], {"button": "native_dialog.FAIL_BUTTON",
                                          "icon": "caution"})          # 不自己消失
    (box,) = _calls(func, "native_dialog.messagebox_args")
    assert _shape(box) == (["message"], {})
    # text, title = native_dialog.messagebox_args(message)
    # MessageBoxW(None, text, title, 0x30)：正文、标题按这个顺序原样交给系统
    (assign,) = [n for n in ast.walk(func) if isinstance(n, ast.Assign) and n.value is box]
    names = [_dotted(e) for e in assign.targets[0].elts]
    (native,) = _calls(func, "user32.MessageBoxW")
    args, kwargs = _shape(native)
    assert (args, kwargs) == ([None] + names + [0x30], {})               # 0x30：MB_ICONWARNING


def test_main_no_longer_builds_its_own_dialog_scripts():
    src = (REPO / "main.py").read_text(encoding="utf-8")
    strings = [n.value for n in ast.walk(ast.parse(src))
               if isinstance(n, ast.Constant) and isinstance(n.value, str)]
    assert not [s for s in strings if "display dialog" in s]
    assert "_esc_osa" not in src


# ---- 英文（M11）------------------------------------------------------------------------------

def test_english_dialogs_have_an_english_title_and_button_and_escape_the_text():
    bi = L("无法启动本地服务", 'Couldn’t start "the local service" at C:\\x\\')
    body = 'Couldn’t start \\"the local service\\" at C:\\\\x\\\\'
    info = native_dialog.osascript_argv(bi, button=native_dialog.INFO_BUTTON, icon="note",
                                        giving_up=600, lang="en")
    assert info == ["osascript", "-e",
                    'display dialog "{}" with title "LiveCueDesk" buttons {{"OK"}} '
                    'default button 1 with icon note giving up after 600'.format(body)]
    fail = native_dialog.osascript_argv(bi, button=native_dialog.FAIL_BUTTON, icon="caution",
                                        lang="en")
    assert fail == ["osascript", "-e",
                    'display dialog "{}" with title "LiveCueDesk" buttons {{"OK"}} '
                    'default button 1 with icon caution'.format(body)]
    box = native_dialog.messagebox_args(bi, lang="en")
    assert box == (bi.en, "LiveCueDesk")
    for values in (info, fail, box):
        assert _all_plain_str(values) and not i18n.CJK.search("".join(values))
    with i18n.use("en"):                      # 缺省是当前界面语言
        assert native_dialog.osascript_argv(bi, button=native_dialog.FAIL_BUTTON,
                                            icon="caution") == fail


def test_the_buttons_are_bilingual_and_still_chinese_by_default():
    assert (native_dialog.INFO_BUTTON, native_dialog.FAIL_BUTTON) == ("好", "好")
    assert (i18n.text(native_dialog.INFO_BUTTON, "en"), i18n.text(native_dialog.FAIL_BUTTON, "en")) \
        == ("OK", "OK")


# ---- 自举期对话框的文字（app/bootstrap.py，M11）----------------------------------------------
# 12-24 定稿：第一行标题、空一行、正文。中英都整段写死；返回码、完整路径、系统原话在终端细节那一份里

INSTALLING_ZH = "\n\n约 2–5 分钟，完成后自动打开窗口。\n安装期间请勿再次打开程序。"
INSTALLING_EN = ("\n\nThis takes about 2–5 minutes. The window opens when it’s done.\n"
                 "Don’t open the app again during installation.")
FAILED_ZH = "组件安装失败\n\n检查网络连接后重新打开，将继续安装。"
FAILED_EN = "Component installation failed\n\nCheck your network, then reopen the app to continue."
LOGGED_ZH = "\n安装记录保存在程序文件夹的 logs 中。"
LOGGED_EN = "\nThe log is in the logs folder in the app folder."


def _english(text):
    rendered = i18n.text(text, "en")
    assert not i18n.CJK.search(rendered), rendered
    return rendered


def test_install_dialog_texts_are_pinned_in_both_languages():
    from app import bootstrap

    cases = [
        (bootstrap.install_dialog_text("3.13", "3.13", True, requirements_only=True),
         "正在更新组件\n\n通常不到 1 分钟，完成后自动打开窗口。\n安装期间请勿再次打开程序。",
         "Updating components\n\nThis usually takes less than a minute. The window opens when it’s done.\n"
         "Don’t open the app again during installation."),
        (bootstrap.install_dialog_text("3.12", "3.13", venv_existed=True),
         "正在重新安装组件\n\nPython 版本已从 3.12 变为 3.13。\n"
         "约 2–5 分钟，完成后自动打开窗口，请勿再次打开程序。",
         "Reinstalling components\n\nPython changed from 3.12 to 3.13.\n"
         "This takes about 2–5 minutes. The window opens when it’s done, so don’t open the app again."),
        (bootstrap.install_dialog_text("3.13", "3.13", venv_existed=True),
         "正在安装缺少的组件" + INSTALLING_ZH, "Installing missing components" + INSTALLING_EN),
        (bootstrap.install_dialog_text(None, "3.13"),
         "正在安装组件" + INSTALLING_ZH, "Installing components" + INSTALLING_EN),
    ]
    for text, zh, en in cases:
        assert text == zh
        assert _english(text) == en


def test_pip_failure_texts_are_pinned_in_both_languages(monkeypatch):
    from app import bootstrap

    monkeypatch.setattr(bootstrap, "_free_gb", lambda root: 3.5)
    log = "/tmp/logs/bootstrap-20260929-101010.log"
    send_zh = "\n如仍失败，将程序文件夹 logs 中最新的 bootstrap 日志发送给开发者。"
    send_en = ("\nIf it keeps happening, send the newest bootstrap log from the logs folder in the app "
               "folder to the developer.")
    cases = [        # 参数、弹框中英全文、有记录文件时多出来的一行（中、英）、没有记录文件时细节里的代码
        (("OSError: [Errno 28] No space left on device", 1, "3.13", "/"),
         "磁盘空间不足\n\n组件安装未完成，剩余 3.5 GB。组件约需 1.4 GB，语音和翻译模型另需约 4 GB。\n"
         "释放空间后重新打开，将继续安装。",
         "Not enough storage\n\nInstallation didn’t finish. 3.5 GB available. Components need about 1.4 GB, "
         "plus about 4 GB for the speech and translation models.\n"
         "Free up some space, then reopen the app to continue.", "", "", None),
        (("ERROR: No matching distribution found for numpy", 1, "3.14", None),
         "没有适用于 Python 3.14 的组件\n\n1. 安装 Python 3.12 或 3.13，删除程序文件夹中的 .venv。\n"
         "2. 使用新的 Python 运行一次 main.py（例如 python3.13 main.py）。",
         "No components for Python 3.14\n\n1. Install Python 3.12 or 3.13, then delete the .venv folder in "
         "the app folder.\n2. Run main.py once with the new Python (for example, python3.13 main.py).",
         "", "", None),
        (("NewConnectionError: Failed to establish a new connection", 1, "3.13", None),
         "无法连接下载服务器\n\n组件安装未完成。\n检查网络连接后重新打开，将继续安装。",
         "Couldn’t reach the download server\n\nComponents aren’t fully installed.\n"
         "Check your network, then reopen the app to continue.", "", "", None),
        (("ERROR: No matching distribution found for numpy", 1, "3.13", None),
         "组件安装失败\n\n部分安装包未找到。重新打开将重试。",
         "Component installation failed\n\nSome packages weren’t found. Reopen the app to retry.",
         send_zh, send_en, 1),
        (("ERROR: something new", 2, "3.13", None), FAILED_ZH, FAILED_EN, LOGGED_ZH, LOGGED_EN, 2),
    ]
    for (tail, code, version, root), zh, en, more_zh, more_en, unlogged_code in cases:
        text, detail = bootstrap.pip_failure_text(tail, code, log, version, root)
        assert text == zh + more_zh and _english(text) == en + more_en
        assert detail == "详细记录：{}".format(log) and _english(detail) == "Log file: {}".format(log)
        bare, bare_detail = bootstrap.pip_failure_text(tail, code, None, version, root)
        assert bare == zh and _english(bare) == en          # 没有记录文件：不提 logs
        if unlogged_code is None:
            assert bare_detail is None
        else:
            assert bare_detail == "技术细节：代码 {}".format(unlogged_code)
            assert _english(bare_detail) == "Details: code {}".format(unlogged_code)
    monkeypatch.setattr(bootstrap, "_free_gb", lambda root: None)
    no_disk_number, _ = bootstrap.pip_failure_text("No space left on device", 1, None, "3.13", "/")
    assert no_disk_number == ("磁盘空间不足\n\n组件安装未完成。组件约需 1.4 GB，语音和翻译模型另需约 4 GB。\n"
                              "释放空间后重新打开，将继续安装。")
    assert _english(no_disk_number) == (
        "Not enough storage\n\nInstallation didn’t finish. Components need about 1.4 GB, plus about 4 GB "
        "for the speech and translation models.\nFree up some space, then reopen the app to continue.")


def test_other_install_failures_read_in_both_languages(tmp_path):
    from app import bootstrap

    unlogged, detail = bootstrap.failure_text(RuntimeError("boom"))
    assert unlogged == FAILED_ZH and _english(unlogged) == FAILED_EN
    assert detail == "技术细节：boom" and _english(detail) == "Details: boom"
    logged, detail = bootstrap.failure_text(RuntimeError("boom"), root=tmp_path)
    assert logged == FAILED_ZH + LOGGED_ZH and _english(logged) == FAILED_EN + LOGGED_EN
    assert detail.startswith("详细记录：") and _english(detail).startswith("Log file: ")
    failed = bootstrap.PipFailed(3, "ERROR: something new")
    assert str(failed) == "pip 返回 3"
    assert i18n.text(i18n.of(failed), "en") == "pip returned 3"
    assert bootstrap.failure_text(failed, python_version="3.13") == (FAILED_ZH, "技术细节：代码 3")


def test_main_fail_alert_prints_the_detail_but_keeps_it_out_of_the_dialog():
    """返回码、完整路径、系统原话只打印：detail 只进 print，不进 osascript / MessageBoxW 的参数。"""
    func = _main_function("_fail_alert")
    assert [a.arg for a in func.args.args] == ["message", "detail", "log"]
    used = [n for n in ast.walk(func) if isinstance(n, ast.Name) and n.id == "detail"]
    printed = [a for call in _calls(func, "print") for a in ast.walk(call)
               if isinstance(a, ast.Name) and a.id == "detail"]
    assert len(printed) == 1 and len(used) == 2          # 一处 if detail、一处 print(detail)


def test_install_failures_carry_the_original_lines_for_the_terminal(monkeypatch, tmp_path):
    """弹框是短句，终端是界面改短以前的原句（app/dialog_log.py）加下一行的细节：每一类各对上一条。"""
    from app import bootstrap, dialog_log

    monkeypatch.setattr(bootstrap, "_free_gb", lambda root: 2.34)
    cases = [("No space left on device", "/x", dialog_log.disk_full(2.34)),
             ("No space left on device", None, dialog_log.disk_full()),
             ("ERROR: No matching distribution found", None, dialog_log.package_not_found(True)),
             ("Max retries exceeded", None, dialog_log.server_unreachable()),
             ("something new", None, dialog_log.INSTALL_FAILED)]
    for tail, root, want in cases:
        assert bootstrap.pip_failure_text(tail, 1, "/l/b.log", "3.13", root).log == want
    assert bootstrap.pip_failure_text("requires a different Python", 1, None, "3.9").log \
        == dialog_log.no_packages("3.9", ("3.12", "3.13"))
    assert bootstrap.pip_failure_text("No matching distribution found", 1).log == dialog_log.package_not_found(False)
    for marked in (True, False):
        assert bootstrap.failure_text(bootstrap.PipMissing(marked=marked)).log == dialog_log.pip_missing(marked)
    assert bootstrap.failure_text(RuntimeError("boom")).log == dialog_log.INSTALL_FAILED
