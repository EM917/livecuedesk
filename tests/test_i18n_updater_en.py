"""一键更新、检查更新、组件提示的英文（spec §12.1 G7/G8，提交 M8）。

真的 Updater（git、pip、execv、GitHub 都换成替身，见 tests/test_resilience_update.py），把每一条
出口走一遍，看交给界面的状态行和一次性提示在英文下是不是干净的英文：没有中文、没有贴标签的词、
两句之间有空格，按钮名写成 Update / Start、终端写成 Terminal。中文那一路由原有测试钉着
（它们一条没改），这里另外钉住终端输出与界面语言无关。

I11（2026-10-21 专家审查）：Windows 上手动更新命令按 PowerShell 写（Windows PowerShell 5.1 不认 &&），
配着它的那句话说粘进 PowerShell（Start.bat 开的是命令提示符）。上面这些 Terminal 的断言是 macOS
那一路：fixture 把平台钉成非 Windows，Windows 跑器上也照样成立；Windows 那一路在文件末尾。
"""
import functools
import re

import pytest

from app import i18n
from app import settings as settings_mod
from app import updater as updater_mod
from app.i18n import CJK, Bi
from app.updater import Updater
from tests.helpers import run
from tests.i18n_rules import EN_LABELS
from tests.test_resilience_update import TARGET, RecordingServer, fake_github, make_updater

# 句号（或右括号）后面紧跟着下一句的大写字母 = 两句英文粘在了一起
_GLUED = re.compile(r"\.(?=[A-Z])|\)(?=[A-Za-z])")


@pytest.fixture
def isolated(monkeypatch, tmp_path):
    """同 tests/test_resilience_update.py 的 isolated：设置文件和项目目录都在临时目录里。"""
    monkeypatch.setattr(settings_mod, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setattr(updater_mod, "ROOT", tmp_path)
    # 下面的 Terminal 断言是 macOS 那一路（I11）：Windows 跑器上也按这一路测，Windows 的在文件末尾
    monkeypatch.setattr(updater_mod, "_on_windows", lambda: False)
    return tmp_path


def assert_clean_english(text, where):
    assert isinstance(text, str) and not isinstance(text, Bi), (where, type(text))
    assert text.strip() and not CJK.search(text), (where, text)
    hit = EN_LABELS.search(text)
    assert hit is None, (where, hit and hit.group(), text)
    assert "  " not in text and not _GLUED.search(text), (where, text)


def ui_texts(server):
    """状态行和一次性提示，按发出的顺序，渲染成英文。"""
    out = []
    for msg in server.sent:
        if msg.get("type") == "status" and msg.get("detail"):
            out.append(("status", i18n.render(msg["detail"], "en")))
        elif msg.get("type") == "notice":
            out.append(("notice", i18n.render(msg["text"], "en")))
    return out


def last_english(server, kind):
    texts = [t for k, t in ui_texts(server) if k == kind]
    assert texts, kind
    for text in texts:
        assert_clean_english(text, kind)
    return texts[-1]


# ---- 没在监听：状态行 ------------------------------------------------------------------------

@pytest.mark.parametrize("overrides,pip_code,expect", [
    ({}, None, "The new version’s components didn’t install. Still on v1.0.0"),
    ({}, 1, "The new version’s components didn’t install. Still on v1.0.0"),
    ({"fetch": (None, "", "timeout")}, 0,
     "Update failed\nCouldn’t get the new version from GitHub (download didn’t finish in 90 sec)\n"
     "To update manually, run this command in Terminal (PowerShell on Windows):"),
    ({"rev-parse": (1, "", "fatal: no upstream configured for branch 'main'")}, 0,
     "Update failed\nCouldn’t find the remote branch this copy tracks (fatal: no "
     "upstream configured for branch 'main')\n"),
    ({"rev-parse:HEAD": (0, TARGET + "\n", "")}, 0,
     "Update failed\nThe remote branch has nothing newer\n"
     "You can also download the new version from GitHub: http://x"),
    ({"show:VERSION": (0, "1.0.0\n", "")}, 0,
     "\nThe remote version is v1.0.0, not newer than the current v1.0.0\n"),
    ({"show:VERSION": (1, "", "")}, 0,
     "\nCouldn’t read the remote version number (git returned 1)\n"),
    ({"show:requirements.txt": (1, "", "")}, 0,
     "\nCouldn’t read the new version’s component list (git returned 1)\n"),
    ({"merge-base": (1, "", "")}, 0,
     "\nThe local code can’t fast-forward to the new version (git returned 1)\n"),
    ({"merge": (1, "", "fatal: Not possible to fast-forward, aborting.")}, 0,
     "Update failed\nCouldn’t merge the new version’s code (fatal: Not possible to fast-forward, aborting.). "
     "Still on v1.0.0\nTo update manually, run this command in Terminal (PowerShell on Windows):"),
    ({}, 0, "Update complete. Reopening…"),
])
def test_idle_update_outcomes_in_english(monkeypatch, isolated, overrides, pip_code, expect):
    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(monkeypatch, server, events, git_overrides=overrides,
                                   pip_code=pip_code)
    run(u.apply())
    assert expect in last_english(server, "status")
    assert server.of_type("status")[-1]["tone"] == ("ok" if expect.startswith("Update complete") else "attn")


def test_the_precheck_refusals_in_english(monkeypatch, isolated):
    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(monkeypatch, server, events)
    u.latest = {"can_auto": False, "url": "http://x"}
    run(u.apply())
    assert last_english(server, "status") == (
        "Can’t update automatically\nThis copy was installed from a ZIP file. Download the new version: http://x")
    assert server.statuses()[-1][1] == "无法自动更新\n当前为 ZIP 安装。新版本下载地址：http://x"
    assert server.of_type("status")[-1]["tone"] == "attn"

    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(monkeypatch, server, events,
                                   git_overrides={"status": (127, "", "not found")})
    run(u.apply())
    assert last_english(server, "status") == (
        "Can’t update automatically\ngit wasn’t found. Do one of the following:\n"
        "1. Download the new version’s ZIP file from GitHub.\n"
        "2. Install git, then run this command in Terminal (PowerShell on Windows)")
    assert server.statuses()[-1][1] == (
        "无法自动更新\n未找到 git。可任选一种方式：\n1. 从 GitHub 下载新版本 ZIP。\n"
        "2. 安装 git 后，在「终端」中运行以下命令（Windows 为 PowerShell）")
    assert server.of_type("status")[-1]["tone"] == "attn"

    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(
        monkeypatch, server, events,
        git_overrides={"status": (0, " M app/pipeline.py\n M web/app.js\n", "")})
    run(u.apply())
    assert last_english(server, "status") == (
        "Not updated. App files were changed.\nChanged files: app/pipeline.py, web/app.js\n"
        "Updating would overwrite these changes. To discard them and update, run this command in "
        "Terminal (PowerShell on Windows).\nThis command permanently discards the changes above.")


def test_restart_failure_in_english(monkeypatch, isolated, capsys):
    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(monkeypatch, server, events)

    def broken_execv(exe, argv):
        raise OSError("exec format error")

    monkeypatch.setattr(updater_mod.os, "execv", broken_execv)
    run(u.apply())
    assert last_english(server, "status") == "Updated. Reopen the app to finish."
    assert server.statuses()[-1][1] == "已更新，重新打开程序后生效"
    assert server.of_type("status")[-1]["tone"] == "attn"
    out = capsys.readouterr().out
    assert "exec format error" in out                          # 出错原话只打终端
    assert "[警告] 新版本已装好，但自动重启失败。退出程序再打开就是新版本" in out.splitlines()


# ---- 在监听：一次性提示，监听照常 --------------------------------------------------------------

def _live():
    return True


@pytest.mark.parametrize("overrides,expect", [
    ({"status": (0, " M app/pipeline.py\n", "")},
     "Not updated. App files were changed.\nChanged files: app/pipeline.py. Monitoring continues. "
     "You can update again after you stop."),
    ({"fetch": (None, "", "timeout")},
     "Update failed. Monitoring continues.\nCouldn’t get the new version from GitHub (download didn’t "
     "finish in 90 sec). Monitoring continues. You can update again after you stop."),
    ({"rev-parse:HEAD": (0, TARGET + "\n", "")},
     "Update failed. Monitoring continues.\nThe remote branch has nothing newer. Monitoring continues."),
    ({}, "Not updated. Monitoring started.\nMonitoring started during the update, so v9.9.9 wasn’t installed. "
         "You can update again after you stop.\nMonitoring continues."),
])
def test_live_update_notices_in_english(monkeypatch, isolated, overrides, expect):
    server, events = RecordingServer(), []
    u, _pip, execs = make_updater(monkeypatch, server, events, git_overrides=overrides)
    run(u.apply(live=_live))
    assert last_english(server, "notice") == expect
    assert execs == []


@pytest.mark.parametrize("overrides,can_auto,zh,english", [
    ({}, False, "当前为 ZIP 安装", "This copy was installed from a ZIP file"),
    ({"status": (127, "", "not found")}, True, "未找到 git", "git wasn’t found")])
def test_a_copy_that_cannot_update_itself_is_not_told_to_try_again(monkeypatch, isolated, overrides, can_auto,
                                                                 zh, english):
    """直播中点更新，ZIP 安装或没有 git：停止后再点也更新不了，悬停最后只写监听没断。"""
    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(monkeypatch, server, events, git_overrides=overrides)
    u.latest = dict(u.latest, can_auto=can_auto)
    run(u.apply(live=_live))
    assert last_english(server, "notice") == (
        "Can’t update automatically\n" + english + ". Monitoring continues.")
    assert str(server.of_type("notice")[-1]["text"]) == "无法自动更新\n" + zh + "。监听未中断。"
    assert server.statuses() == []


def test_waiting_for_the_pip_lock_in_english(monkeypatch, isolated, capsys):
    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(monkeypatch, server, events)

    async def go():
        lock = u._get_pip_lock()
        await lock.acquire()
        monkeypatch.setattr(updater_mod, "UPDATE_LOCK_WAIT_SEC", 0.01)
        try:
            await u.apply(live=_live)
        finally:
            lock.release()

    run(go())
    assert last_english(server, "notice") == (
        "Not updated. Another component is installing.\nYou can update again when it finishes.\n"
        "Monitoring continues.")
    out = capsys.readouterr().out
    assert "等了 0 秒还没装完" in out                          # 等了多久只打终端
    assert ("[警告] 一键更新没完成：后台正在安装别的组件，等它装完再点「一键更新」（手动更新：{}）"
            .format(u._manual_command())) in out.splitlines()


# ---- 检查更新、页脚、GPU 组件 ------------------------------------------------------------------

@pytest.mark.parametrize("kwargs,expect", [
    ({"status": 403}, "Couldn’t check for updates (code 403)"),
    ({"exc": OSError("unreachable")}, "Couldn’t reach GitHub"),
    ({"status": 200}, "v1.0.0 is the latest version."),
])
def test_manual_update_check_in_english(monkeypatch, isolated, kwargs, expect):
    monkeypatch.setattr(updater_mod, "local_version", lambda: "1.0.0")
    server = RecordingServer()
    fake_github(monkeypatch, **kwargs)
    run(Updater(server).check_and_notify(delay=0, manual=True))
    assert last_english(server, "notice") == expect


@pytest.mark.parametrize("stored,zh,en", [
    ("HTTP 403", "代码 403", "code 403"),
    ("超时", "超时", "timed out"),
    ("ClientConnectorError", "ClientConnectorError", "ClientConnectorError"),
    (None, "未知", "unknown"),
])
def test_footer_note_in_english(stored, zh, en):
    now, day = 1_800_000_000.0, 86400
    note, detail = updater_mod.update_check_note(
        {"update_check_error": {"at": now, "since": now - 15 * day, "status_or_exc": stored}})
    assert (note, detail) == ("无法检查更新（15 天）", "最近一次：{}".format(zh))
    texts = i18n.render(note, "en"), i18n.render(detail, "en")
    assert texts == ("Couldn’t check for updates (15 days)", "Last result: {}".format(en))
    for text in texts:
        assert_clean_english(text, stored)


def test_footer_note_reads_the_stored_reason_as_data(isolated):
    """settings 里存的原因只是数据：读回来的值不管是什么类型都不能让页脚出错。"""
    assert updater_mod._ui_check_error("超时") == "超时"
    assert updater_mod._ui_check_error(["x"]) == ["x"] and updater_mod._ui_check_error(None) is None
    now, day = 1_800_000_000.0, 86400
    note, detail = updater_mod.update_check_note(
        {"update_check_error": {"at": now, "since": now - 15 * day, "status_or_exc": ["x"]}})
    assert (note, detail) == ("无法检查更新（15 天）", "最近一次：['x']")


def test_the_gpu_component_note_in_english():
    text = i18n.render(updater_mod.MLX_READY_TEXT, "en")
    assert_clean_english(text, "MLX_READY_TEXT")
    assert text == ("GPU acceleration installed. Reopen the app after the stream.\n"
                    "The first time you start after that, about 3 GB may need to download.")


# ---- 终端与界面语言无关 ------------------------------------------------------------------------

@pytest.mark.parametrize("overrides,pip_code", [({}, None), ({"merge": (1, "", "fatal: x")}, 0)])
def test_the_terminal_says_the_same_in_both_languages(monkeypatch, isolated, capsys, overrides,
                                                      pip_code):
    """「终端、日志、审计永远是中文」：同一次失败的更新在中文、英文界面下各跑一遍，终端输出
    逐字节相同，界面上一个是中文、一个是英文。"""
    # 日志文件名带「时分秒」（bootstrap.new_log_path）：两遍之间若正好跨过一秒，终端里
    # 引用的日志名就不同（PR #74 的 Windows 跑器上 220550 对 220551），比的就不是语言了。
    # 时间钉死，两遍拿到同一个文件名
    fixed_log_path = functools.partial(updater_mod.new_log_path, now=1_800_000_000.0)
    monkeypatch.setattr(updater_mod, "new_log_path", fixed_log_path)
    got = {}
    for lang in (i18n.ZH, i18n.EN):
        settings_mod.save_setting("update_notice_at", 0)
        capsys.readouterr()
        server, events = RecordingServer(), []
        u, _pip, _execs = make_updater(monkeypatch, server, events, git_overrides=overrides,
                                       pip_code=pip_code)
        with i18n.use(lang):
            run(u.apply())
        got[lang] = (capsys.readouterr().out, server.statuses()[-1][1])
    assert got[i18n.ZH][0] == got[i18n.EN][0] and "[警告]" in got[i18n.ZH][0]
    assert got[i18n.ZH][1] == got[i18n.EN][1]                 # 缓存里存的都是同一个 Bi
    assert CJK.search(i18n.render(got[i18n.ZH][1], "zh"))
    assert not CJK.search(i18n.render(got[i18n.EN][1], "en"))


_GIT_1 = (1, "", "")
_FATAL = (1, "", "fatal: x")


@pytest.mark.parametrize("overrides,pip_code,manual,line", [
    ({"fetch": (None, "", "timeout")}, 0, True, "一键更新没完成：没能从 GitHub 取到新版本（90 秒内没下载完）"),
    ({"fetch": _FATAL}, 0, True, "一键更新没完成：没能从 GitHub 取到新版本（fatal: x）"),
    ({"fetch": _GIT_1}, 0, True, "一键更新没完成：没能从 GitHub 取到新版本（git 返回 1）"),
    ({"rev-parse:tag": _GIT_1}, 0, True, "一键更新没完成：取下来的版本里没有标签 v9.9.9（git 返回 1）"),
    ({"rev-parse": _FATAL}, 0, True, "一键更新没完成：找不到这份安装跟踪的远端分支（fatal: x）"),
    ({"rev-parse:HEAD": (0, TARGET + "\n", "")}, 0, False,
     "一键更新没完成：这份安装跟踪的远端分支上没有比当前更新的提交"),
    ({"merge-base:mainline": _GIT_1}, 0, False, "一键更新没完成：版本 v9.9.9 不在这份安装跟踪的远端分支上"),
    ({"merge-base:mainline": (128, "", "fatal: x")}, 0, True,
     "一键更新没完成：查不了版本 v9.9.9 在不在这份安装跟踪的远端分支上（fatal: x）"),
    ({"show:VERSION": _GIT_1}, 0, True, "一键更新没完成：读不到远端分支上的版本号（git 返回 1）"),
    ({"show:VERSION": (0, "1.0.0\n", "")}, 0, False,
     "一键更新没完成：这份安装跟踪的远端分支上是 v1.0.0，不比当前的 v1.0.0 新"),
    ({"show:requirements.txt": _GIT_1}, 0, True, "一键更新没完成：读不到新版本的组件清单（git 返回 1）"),
    ({"merge-base": _GIT_1}, 0, True, "一键更新没完成：本地代码没法直接快进到新版本（git 返回 1）"),
    ({}, 1, None, "新版本的组件没装上，还在用 v1.0.0"),
    ({"merge": _FATAL}, 0, None, "新版本的代码没能合并（fatal: x），继续使用当前版本 v1.0.0"),
])
def test_the_terminal_keeps_the_full_sentences(monkeypatch, isolated, capsys, overrides, pip_code, manual, line):
    """界面上的原因改短了，终端和运行日志（app/runlog.py）里照旧是改短以前的整句，一行一条。
    manual：这一条后面照旧接手动命令 / 不接；None 是没有括号那半截的出口。"""
    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(monkeypatch, server, events, git_overrides=overrides, pip_code=pip_code)
    run(u.apply())
    tail = "（手动更新：{}）".format(u._manual_command()) if manual else ""
    assert "[警告] " + line + tail in capsys.readouterr().out.splitlines()


def test_an_unrecognized_tag_keeps_its_full_sentence_in_the_terminal(monkeypatch, isolated, capsys):
    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(monkeypatch, server, events)
    u.latest = dict(u.latest, version="not a tag")
    run(u.apply())
    assert "[警告] 一键更新没完成：认不出新版本的标签（not a tag）" in capsys.readouterr().out.splitlines()


@pytest.mark.parametrize("overrides,can_auto,line", [
    ({}, False, "一键更新没有开始：当前是 ZIP 安装，程序没法自己更新"),
    ({"status": (127, "", "not found")}, True, "一键更新没有开始：这台电脑上找不到 git，程序没法自己更新"),
    ({"status": (0, " M app/pipeline.py\n M web/app.js\n", "")}, True,
     "一键更新没有开始：本次没有自动更新：这几个程序文件被改过——app/pipeline.py、web/app.js"),
    ({}, True, "更新时又开始了监听，没更新到 v9.9.9。下播后再点「一键更新」"),
])
def test_the_terminal_keeps_the_full_sentences_while_monitoring(monkeypatch, isolated, capsys, overrides,
                                                                can_auto, line):
    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(monkeypatch, server, events, git_overrides=overrides)
    u.latest = dict(u.latest, can_auto=can_auto)
    run(u.apply(live=_live))
    assert "[警告] " + line in capsys.readouterr().out.splitlines()


# ---- I11：Windows 上的手动命令按 PowerShell 写 --------------------------------------------------

def test_the_powershell_command_chains_steps_without_double_ampersands():
    """Windows PowerShell 5.1 不认 &&：每一步写成 if ($?) { … }，上一步成功才跑。"""
    cmd = updater_mod.powershell_command(r"C:\Users\Zhang San\tlt")
    assert cmd == r'cd "C:\Users\Zhang San\tlt"; if ($?) { git pull --ff-only }'
    discard = updater_mod.powershell_command(r"C:\x", discard=True)
    assert discard == r'cd "C:\x"; if ($?) { git checkout -- . }; if ($?) { git pull --ff-only }'
    pip = updater_mod.powershell_command(r"C:\x", pip=True, python=r"C:\x\.venv\Scripts\python.exe")
    # -c constraints.txt：I4（b3-deps）起手动补装也按测试过的那一套版本装
    assert pip == (r'cd "C:\x"; if ($?) { git pull --ff-only }; if ($?) { & '
                   r'"C:\x\.venv\Scripts\python.exe" -m pip install -r requirements.txt '
                   r'-c constraints.txt }')
    assert all("&&" not in c for c in (cmd, discard, pip))


def test_powershell_specials_in_paths_are_escaped():
    """双引号字符串里 $ 会被当成变量、反引号是转义符：路径里有它们时前面各加一个反引号。"""
    cmd = updater_mod.powershell_command(r"C:\Users\a$b`c\tlt", pip=True, python=r"C:\p$\python.exe")
    assert cmd.startswith(r'cd "C:\Users\a`$b``c\tlt"; ')
    assert r'& "C:\p`$\python.exe" -m pip' in cmd


def test_the_manual_command_follows_the_platform(monkeypatch, isolated):
    u = Updater(RecordingServer())
    assert u._manual_command() == 'cd "{}" && git pull --ff-only'.format(isolated)   # macOS 照旧
    monkeypatch.setattr(updater_mod, "_on_windows", lambda: True)
    for kwargs in ({}, {"discard": True}, {"pip": True}):
        command = u._manual_command(**kwargs)
        assert "&&" not in command and command.startswith('cd "{}"; if ($?) {{'.format(isolated))
    assert "git checkout -- ." in u._manual_command(discard=True)
    assert "-m pip install -r requirements.txt" in u._manual_command(pip=True)


@pytest.mark.parametrize("overrides,pip_code,zh_says", [
    ({"fetch": (None, "", "timeout")}, 0, "\n可在「终端」中运行以下命令手动更新（Windows 为 PowerShell）："),
    ({"merge": (1, "", "fatal: x")}, 0, "\n可在「终端」中运行以下命令手动更新（Windows 为 PowerShell）："),
    ({}, None, "\n可在「终端」中运行以下命令手动更新（Windows 为 PowerShell）："),
    ({"status": (127, "", "not found")}, 0, "\n2. 安装 git 后，在「终端」中运行以下命令（Windows 为 PowerShell）"),
    ({"status": (0, " M app/pipeline.py\n", "")}, 0, "在「终端」中运行以下命令（Windows 为 PowerShell）。"),
])
def test_windows_failures_name_powershell_and_give_its_command(monkeypatch, isolated, overrides, pip_code,
                                                      zh_says):
    monkeypatch.setattr(updater_mod, "_on_windows", lambda: True)
    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(monkeypatch, server, events, git_overrides=overrides,
                                   pip_code=pip_code)
    run(u.apply())
    state, detail, command = server.statuses()[-1]
    assert state == "idle" and command and "&&" not in command and "if ($?)" in command
    english = last_english(server, "status")
    assert "(PowerShell on Windows)" in english
    assert zh_says in i18n.render(detail, "zh")


def test_macos_failures_name_terminal_and_give_its_command(isolated, monkeypatch):
    """两个平台同一句话（「终端」，Windows 为 PowerShell），命令各给各的。"""
    server, events = RecordingServer(), []
    u, _pip, _execs = make_updater(monkeypatch, server, events,
                                   git_overrides={"fetch": (None, "", "timeout")})
    run(u.apply())
    state, detail, command = server.statuses()[-1]
    assert "&&" in command
    assert i18n.render(detail, "zh").endswith(
        "\n可在「终端」中运行以下命令手动更新（Windows 为 PowerShell）：")
