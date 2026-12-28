"""一键更新对闪购文件（flash/）的保护，和查新版的地址表（改名准备第 2 步，07）。

四件事：
1. 这次更新会换掉闪购的文件、闪购又在跑 → 不更新（不给手动命令）；装组件那几分钟里闪购起来了 → 合并前再挡一次。
2. 更新成功、换了闪购的文件 → 「更新完成」后面多一句「下次打开闪购时生效」。
3. 合并之前，对新版本里变了的闪购脚本跑 node --check，不过就不更新。临时文件保留原来的文件名。
4. 查新版按地址表依次试：前一个回 404 才试下一个。

用真的 git（临时目录里一个当「GitHub」的裸仓库、一份发版的克隆、一份当用户安装的克隆，做法同
tests/test_updater_tag.py）。「闪购在不在跑」「node --check」「找 node」都换成替身：不连 9333–9338、
8765–8774，不起 node 以外的进程；只有第 12 条起真的 node，它只读一个本地文件。
"""
import asyncio
import os
import shutil
import subprocess
from pathlib import Path

import aiohttp
import pytest

from app import flash_sale, i18n
from app import settings as settings_mod
from app import updater as updater_mod
from app.updater import Updater
from tests.helpers import run
from tests.socket_net import allowing_launcher
from tests.test_i18n_updater_en import assert_clean_english
from tests.test_resilience_update import RecordingServer

pytestmark = pytest.mark.skipif(shutil.which("git") is None, reason="需要 git")

LAUNCHER = "flash/launcher.mjs"
USERSCRIPT = "flash/tiktok-flash-sale-autoroll.user.js"
RESTART = "更新完成，正在重新打开…"
RESUMES = "\n重新打开后自动恢复监听。"
FLASH_NOTE = "\n闪购助手的新版本在下次打开时生效。"
MAIN = "未更新，闪购助手运行中"
MAIN_EN = "Not updated. Flash Sale Helper is running."
STEPS = "\n1. 在专用 Chrome 中按 ⌘Q 退出（窗口已关闭时，先点程序坞中的图标）\n2. 等待约 15 秒。\n3. 再次更新。"
STEPS_EN = ("\n1. Press ⌘Q in the dedicated Chrome (if its windows are closed, click its Dock icon first)"
            "\n2. Wait about 15 seconds.\n3. Update again.")
BLOCKED = "此次更新包含闪购助手的文件，需先退出闪购助手。" + STEPS
BLOCKED_EN = "This update includes Flash Sale Helper files, so quit it first." + STEPS_EN
# 终端和运行日志里照旧写界面改短以前的原句
BLOCKED_LOG = "闪购开着。在专用 Chrome 里按 ⌘Q 退出，等十几秒，再点「一键更新」（窗口都关了就先点它的 Dock 图标）"
LATE_BLOCKED_LOG = ("更新到一半闪购开了，所以没换成 v1.1.0。在专用 Chrome 里按 ⌘Q 退出，等十几秒，再点「一键更新」"
                    "（窗口都关了就先点它的 Dock 图标）")
LATE_BLOCKED = "更新期间闪购助手已打开，未安装 v1.1.0。" + STEPS
LATE_BLOCKED_EN = "Flash Sale Helper opened during the update, so v1.1.0 wasn’t installed." + STEPS_EN


def _git(cwd, *args):
    r = subprocess.run(["git", *args], cwd=str(cwd), capture_output=True, text=True)
    assert r.returncode == 0, (args, r.stdout, r.stderr)
    return r.stdout.strip()


def _commit(repo, files, version=None, exec_bit=None):
    for name, text in files.items():
        path = repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    if version is not None:
        (repo / "VERSION").write_text(version + "\n", encoding="utf-8")
    _git(repo, "add", "-A")
    if exec_bit:                                 # 造权限变化用 update-index（CI 有 Windows 那一格，不用 chmod）
        _git(repo, "update-index", "--chmod=+x", exec_bit)
    _git(repo, "commit", "-q", "-m", "c")
    return _git(repo, "rev-parse", "HEAD")


@pytest.fixture
def make_world(monkeypatch, tmp_path):
    """（userscript=(旧, 新)：v1.0.0、v1.1.0 里页面脚本的内容；launcher_changes：v1.1.0 里 launcher.mjs 也变。）
    origin（裸仓库）+ dev（发版的人）+ install（用户的安装，停在 v1.0.0）。v1.0.0 里已经有 flash/ 两个文件；
    v1.1.0 换不换它们看 flash 参数。"""
    empty = tmp_path / "gitconfig"
    empty.write_text("", encoding="utf-8")
    for key, value in {"GIT_CONFIG_GLOBAL": str(empty), "GIT_CONFIG_NOSYSTEM": "1",
                       "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
                       "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}.items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(settings_mod, "SETTINGS_FILE", tmp_path / "settings.json")
    execs = []
    monkeypatch.setattr(updater_mod.os, "execv", lambda exe, argv: execs.append(list(argv)))
    real_sleep = updater_mod.asyncio.sleep
    monkeypatch.setattr(updater_mod.asyncio, "sleep", lambda *_a, **_k: real_sleep(0))
    monkeypatch.setattr(updater_mod, "managed_env", lambda root: False)

    def make(flash=True, deleted=False, userscript=None, launcher_changes=False, exec_bit=False):
        origin, dev, install = tmp_path / "origin.git", tmp_path / "dev", tmp_path / "install"
        _git(tmp_path, "init", "-q", "--bare", "-b", "main", str(origin))
        _git(tmp_path, "clone", "-q", str(origin), str(dev))
        c = {"v1.0.0": _commit(dev, {"requirements.txt": "aiohttp>=3.9\n",
                                     LAUNCHER: "export const v = 1;\n",
                                     USERSCRIPT: userscript[0] if userscript else
                                     "// ==UserScript==\nconsole.log(1);\n"}, "1.0.0")}
        _git(dev, "tag", "v1.0.0")
        if userscript:
            files = {USERSCRIPT: userscript[1]}
            if launcher_changes:
                files[LAUNCHER] = "export const v = 2;\n"
            c["v1.1.0"] = _commit(dev, files, "1.1.0", exec_bit=USERSCRIPT if exec_bit else None)
        elif flash and deleted:
            (dev / USERSCRIPT).unlink()
            c["v1.1.0"] = _commit(dev, {LAUNCHER: "export const v = 2;\n"}, "1.1.0")
        elif flash:
            c["v1.1.0"] = _commit(dev, {LAUNCHER: "export const v = 2;\n",
                                        USERSCRIPT: "// ==UserScript==\nconsole.log(2);\n"}, "1.1.0")
        else:
            c["v1.1.0"] = _commit(dev, {"feature.txt": "x"}, "1.1.0")
        _git(dev, "tag", "-a", "v1.1.0", "-m", "release 1.1.0")
        _git(dev, "push", "-q", "origin", "main", "--tags")
        _git(tmp_path, "clone", "-q", str(origin), str(install))
        _git(install, "reset", "-q", "--hard", c["v1.0.0"])
        _git(install, "tag", "-d", "v1.1.0")
        monkeypatch.setattr(updater_mod, "ROOT", install)
        monkeypatch.setattr(updater_mod, "local_version",
                            lambda: (install / "VERSION").read_text(encoding="utf-8").strip())
        return {"install": install, "dev": dev, "commits": c, "execs": execs, "tmp": tmp_path}

    return make


class Fakes:
    """闪购在不在跑、找 node、node --check 的替身，记下被问了几次、查了哪些路径。"""

    def __init__(self, monkeypatch, running=False, node=("/fake/node", None), fail=()):
        self.running_calls = 0
        self.node_calls = 0
        self.checked = []
        self.running = running            # 布尔，或按调用顺序依次返回的列表
        self.fail = tuple(fail)

        async def fake_running():
            self.running_calls += 1
            if isinstance(self.running, list):
                return self.running[min(self.running_calls, len(self.running)) - 1]
            return self.running

        def fake_find_node(*_a, **_k):
            self.node_calls += 1
            return node

        def fake_check(node_path, path):
            self.checked.append(str(path))
            return not str(path).endswith(self.fail) if self.fail else True

        monkeypatch.setattr(updater_mod, "_flash_running", fake_running)
        monkeypatch.setattr(flash_sale, "find_node", fake_find_node)
        monkeypatch.setattr(updater_mod, "_run_node_check", fake_check)


def _updater(version="v1.1.0"):
    server = RecordingServer()
    u = Updater(server)
    u.latest = {"version": version, "can_auto": True, "url": "http://x/releases/latest"}
    pips = []

    async def fake_pip(args, label, timeout=600, log_path=None, abort_if=None):
        pips.append(list(args))
        return 0

    u._pip_install = fake_pip
    return u, server, pips


def _hooks(events):
    """管线交给更新器的钩子的替身：暂停（交回记号）、恢复、重启前记号。"""
    async def pause(from_version, to_version, pip_minutes):
        events.append(("pause", to_version))
        return "token"

    async def resume(token, text, log=None):
        events.append(("resume", str(text), log))

    def before_restart(token, to_version, commits=None):
        events.append(("before_restart", to_version))
        return True

    return {"pause": pause, "resume": resume, "before_restart": before_restart}


# ---- 1. 会换闪购的文件、闪购在跑 → 不更新 ----------------------------------------------------------

def test_flash_running_and_files_change_means_no_update(make_world, monkeypatch, capsys):
    w = make_world(flash=True)
    fakes = Fakes(monkeypatch, running=True)
    u, server, pips = _updater()
    events = []

    run(u.apply(**_hooks(events)))

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]       # 没合并
    assert w["execs"] == [] and pips == [] and events == []                        # 没停监听、没装组件、没重启
    assert server.of_type("update_aborted")
    state, detail, command = server.statuses()[-1]
    assert state == "idle" and command is None                                      # 不给手动命令
    assert detail == MAIN + "\n" + BLOCKED                              # 不接「到 GitHub 下载」那半句
    assert "[警告] 一键更新没完成：" + BLOCKED_LOG in capsys.readouterr().out.splitlines()
    assert fakes.node_calls == 0                                                    # 在跑就不用查脚本了


def test_the_block_while_monitoring_keeps_monitoring_and_gives_no_retry_hint(make_world, monkeypatch):
    w = make_world(flash=True)
    Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()

    run(u.apply(live=lambda: True, **_hooks([])))

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]
    assert server.of_type("notice")[-1]["text"] == MAIN + "\n" + BLOCKED + "\n监听未中断。"
    assert not [s for s in server.statuses() if s[0] == "idle"]


def test_the_block_text_is_clean_english(make_world, monkeypatch):
    make_world(flash=True)
    Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()

    run(u.apply())

    detail = i18n.render(server.statuses()[-1][1], "en")
    assert detail == MAIN_EN + "\n" + BLOCKED_EN
    assert_clean_english(detail, "flash block")


# ---- 2. 更新成功后的提示 ---------------------------------------------------------------------------

def test_flash_files_change_and_not_running_merges_and_says_when_it_takes_effect(make_world, monkeypatch):
    w = make_world(flash=True)
    fakes = Fakes(monkeypatch, running=False)
    u, server, _pips = _updater()
    events = []

    run(u.apply(**_hooks(events)))

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.1.0"]
    assert w["execs"]
    assert server.statuses()[-1][1] == RESTART + RESUMES + FLASH_NOTE
    assert fakes.running_calls == 2                  # 停监听之前一次、合并之前一次
    assert sorted(Path(p).name for p in fakes.checked) == ["launcher.mjs", "tiktok-flash-sale-autoroll.user.js"]
    en = i18n.render(server.statuses()[-1][1], "en")
    assert en == ("Update complete. Reopening…\nMonitoring resumes after the app reopens.\n"
                  "The new Flash Sale Helper takes effect the next time you open it.")
    assert_clean_english(en, "flash note")


def test_without_monitoring_the_flash_sentence_follows_the_restart_sentence(make_world, monkeypatch):
    make_world(flash=True)
    Fakes(monkeypatch, running=False)
    u, server, _pips = _updater()

    run(u.apply())

    assert server.statuses()[-1][1] == RESTART + FLASH_NOTE


# ---- 3. 不换闪购文件：和改之前逐字一样 ---------------------------------------------------------------

def test_no_flash_change_and_flash_running_updates_exactly_as_before(make_world, monkeypatch):
    w = make_world(flash=False)
    fakes = Fakes(monkeypatch, running=True)          # 闪购在跑，但这次更新不碰它
    u, server, _pips = _updater()
    events = []

    run(u.apply(**_hooks(events)))

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.1.0"] and w["execs"]
    assert fakes.running_calls == 0 and fakes.node_calls == 0 and fakes.checked == []   # 一次都没问
    # 改之前的字符串，写死：状态行、广播的类型和顺序、钩子被叫的顺序
    assert server.statuses() == [("connecting", RESTART + RESUMES, None)]
    assert [m["type"] for m in server.sent if m["type"] in ("updating", "update_aborted", "notice")] == ["updating"]
    assert events == [("pause", "1.1.0"), ("before_restart", "1.1.0")]
    en = i18n.render(server.statuses()[-1][1], "en")
    assert en == "Update complete. Reopening…\nMonitoring resumes after the app reopens."


def test_no_flash_change_without_monitoring_says_the_old_sentence_only(make_world, monkeypatch):
    make_world(flash=False)
    Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()

    run(u.apply())

    assert server.statuses() == [("connecting", "正在安装组件…", None),
                                 ("idle", "更新完成，正在重新打开…", None)]


# ---- 4. 装组件期间闪购起来了 -------------------------------------------------------------------------

def test_flash_starting_during_the_update_blocks_the_merge(make_world, monkeypatch):
    w = make_world(flash=True)
    fakes = Fakes(monkeypatch, running=[False, True])
    u, server, pips = _updater()
    events = []

    run(u.apply(**_hooks(events)))

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"] and w["execs"] == []
    assert fakes.running_calls == 2
    assert events == [("pause", "1.1.0"), ("resume", LATE_BLOCKED, LATE_BLOCKED_LOG)]               # 走 _update_failed：监听交回管线
    assert server.of_type("update_aborted")


def test_late_block_without_a_resume_hook_gives_the_reason_but_no_manual_command(make_world, monkeypatch, capsys):
    w = make_world(flash=True)
    Fakes(monkeypatch, running=[False, True])
    u, server, _pips = _updater()

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]
    state, detail, command = server.statuses()[-1]
    assert (state, detail, command) == ("idle", MAIN + "\n" + LATE_BLOCKED, None)     # 不给手动命令
    assert i18n.render(detail, "en") == MAIN_EN + "\n" + LATE_BLOCKED_EN
    assert "[警告] " + LATE_BLOCKED_LOG in capsys.readouterr().out.splitlines()


def test_late_block_while_monitoring_only_notices(make_world, monkeypatch):
    make_world(flash=True)
    Fakes(monkeypatch, running=[False, True])
    u, server, _pips = _updater()

    run(u.apply(live=lambda: True))

    assert server.of_type("notice")[-1]["text"] == MAIN + "\n" + LATE_BLOCKED + "\n监听未中断。"


# ---- 5. 脚本检查不过 ---------------------------------------------------------------------------------

def test_a_script_that_fails_node_check_stops_the_update_and_names_the_file(make_world, monkeypatch, capsys):
    w = make_world(flash=True)
    fakes = Fakes(monkeypatch, running=False, fail=("launcher.mjs",))
    u, server, pips = _updater()
    events = []

    run(u.apply(**_hooks(events)))

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]
    assert w["execs"] == [] and pips == [] and events == []                        # 停监听之前就挡住
    state, detail, command = server.statuses()[-1]
    assert command is None and "新版本的闪购脚本未通过检查（flash/launcher.mjs）" in detail
    assert detail.endswith("\n也可从 GitHub 下载新版本：http://x/releases/latest")     # 这一处照旧接下载页
    assert fakes.running_calls == 1
    en = i18n.render(detail, "en")
    assert "A Flash Sale script in the new version failed a check (flash/launcher.mjs)" in en
    assert_clean_english(en, "script check")
    assert "[警告] 一键更新没完成：新版本里闪购的脚本没通过检查（flash/launcher.mjs）" in capsys.readouterr().out.splitlines()


# ---- 6. 找不到 node、太旧、读不出版本 → 都当没找到，照常合并 -----------------------------------------------

@pytest.mark.parametrize("found", [(None, "missing"), (None, "too_old"), (None, "no_version")])
def test_no_usable_node_skips_the_syntax_check_and_still_updates(make_world, monkeypatch, capsys, found):
    w = make_world(flash=True)
    fakes = Fakes(monkeypatch, running=False, node=found)
    u, server, _pips = _updater()

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.1.0"] and w["execs"]
    assert fakes.checked == [] and fakes.node_calls == 1
    assert "[信息] 没找到 Node，这次没检查闪购脚本的语法" in capsys.readouterr().out
    assert server.statuses()[-1][1] == RESTART + FLASH_NOTE


def test_find_node_runs_off_the_event_loop(make_world, monkeypatch):
    """find_node 会起子进程、最坏十几秒：必须在后台线程里，不在事件循环的线程里。"""
    import threading

    make_world(flash=True)
    Fakes(monkeypatch, running=False)
    seen = {}

    def find_node(*_a, **_k):
        seen["thread"] = threading.current_thread()
        return None, "missing"

    monkeypatch.setattr(flash_sale, "find_node", find_node)
    u, _server, _pips = _updater()

    run(u.apply())

    assert seen["thread"] is not threading.main_thread()


# ---- 7. git diff 出错 → 当成会换 ---------------------------------------------------------------------

def _diff_fails(u):
    real = u._git

    async def git(*args, **kw):
        if args and args[0] == "diff":
            return 1, "", "fatal: boom"
        return await real(*args, **kw)

    u._git = git


def test_a_failing_git_diff_counts_as_flash_files_changing(make_world, monkeypatch):
    w = make_world(flash=False)
    fakes = Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()
    _diff_fails(u)

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]
    assert server.statuses()[-1][1] == MAIN + "\n" + BLOCKED
    assert fakes.running_calls == 1


def test_a_failing_git_diff_with_flash_idle_still_updates(make_world, monkeypatch):
    w = make_world(flash=False)
    fakes = Fakes(monkeypatch, running=False)
    u, server, _pips = _updater()
    _diff_fails(u)

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.1.0"]
    # git diff 出错：新版本 flash/ 下所有 .mjs、.js 都拿去 node --check（以前整段跳过）
    assert sorted(Path(p).name for p in fakes.checked) == ["launcher.mjs", "tiktok-flash-sale-autoroll.user.js"]
    assert server.statuses()[-1][1] == RESTART + FLASH_NOTE


def test_a_failing_git_diff_still_checks_the_new_scripts_and_a_bad_one_blocks(make_world, monkeypatch):
    w = make_world(flash=False)
    fakes = Fakes(monkeypatch, running=False, fail=("launcher.mjs",))
    u, server, _pips = _updater()
    _diff_fails(u)

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]       # 没合并
    state, detail, command = server.statuses()[-1]
    assert command is None and "新版本的闪购脚本未通过检查（flash/launcher.mjs）" in detail
    assert fakes.node_calls == 1


def test_files_changed_after_a_failing_diff_lists_the_new_scripts_in_the_normal_format(make_world, monkeypatch):
    w = make_world(flash=False)
    u, _server, _pips = _updater()
    _diff_fails(u)

    changed = run(u._flash_files_changed(w["commits"]["v1.1.0"]))

    assert sorted(changed) == [LAUNCHER, USERSCRIPT]                                # 和正常时一样是仓库里的路径


def test_files_changed_after_failing_diff_and_failing_listing_still_blocks(make_world):
    w = make_world(flash=False)
    u, _server, _pips = _updater()
    real = u._git

    async def git(*args, **kw):
        if args and args[0] in ("diff", "ls-tree"):
            return 1, "", "fatal: boom"
        return await real(*args, **kw)

    u._git = git

    assert run(u._flash_files_changed(w["commits"]["v1.1.0"])) == ["flash/"]        # 连清单都读不出来：照旧宁可多挡


# ---- 10. 临时文件保留原名 ----------------------------------------------------------------------------

def test_the_checked_copies_keep_their_file_names(make_world, monkeypatch):
    make_world(flash=True)
    fakes = Fakes(monkeypatch, running=False)
    u, _server, _pips = _updater()

    run(u.apply())

    names = sorted(Path(p).name for p in fakes.checked)
    assert names == ["launcher.mjs", "tiktok-flash-sale-autoroll.user.js"]
    assert any(p.endswith("launcher.mjs") for p in fakes.checked)
    assert any(p.endswith("tiktok-flash-sale-autoroll.user.js") for p in fakes.checked)


def test_same_named_files_in_different_folders_get_their_own_folders(monkeypatch):
    seen = []
    monkeypatch.setattr(updater_mod, "_run_node_check", lambda node, path: seen.append(Path(path)) or True)

    assert updater_mod._check_scripts_with_node("/fake/node", [("flash/a/x.mjs", "1"), ("flash/b/x.mjs", "2")]) is None

    assert [p.name for p in seen] == ["x.mjs", "x.mjs"] and seen[0].parent != seen[1].parent


def test_a_temp_dir_that_cannot_be_made_counts_as_a_failed_check(monkeypatch):
    def boom(*a, **k):
        raise OSError("disk full")

    monkeypatch.setattr(updater_mod.tempfile, "mkdtemp", boom)
    monkeypatch.setattr(updater_mod, "_run_node_check", lambda node, path: pytest.fail("不该查"))

    assert updater_mod._check_scripts_with_node("/fake/node", [("flash/a.mjs", "1"), ("flash/b.mjs", "2")]) == "flash/a.mjs"


def test_a_file_that_cannot_be_written_counts_as_a_failed_check(monkeypatch):
    real_write = Path.write_text

    def write(self, *a, **k):
        if self.name == "b.mjs":
            raise OSError("read-only")
        return real_write(self, *a, **k)

    monkeypatch.setattr(Path, "write_text", write)
    monkeypatch.setattr(updater_mod, "_run_node_check", lambda node, path: True)

    assert updater_mod._check_scripts_with_node("/fake/node", [("flash/a.mjs", "1"), ("flash/b.mjs", "2")]) == "flash/b.mjs"


def test_a_temp_dir_failure_in_apply_gives_the_failed_check_exit_and_leaves_the_status_idle(make_world, monkeypatch):
    w = make_world(flash=True)
    Fakes(monkeypatch, running=False)
    monkeypatch.setattr(updater_mod.tempfile, "mkdtemp", lambda *a, **k: (_ for _ in ()).throw(OSError("no space")))
    u, server, _pips = _updater()

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]       # 没合并
    assert server.of_type("update_aborted")                                        # 界面不再挂在「更新中」
    state, detail, command = server.statuses()[-1]
    assert state == "idle" and command is None and "未通过检查（" in detail


def test_a_deleted_script_is_not_checked_and_does_not_block(make_world, monkeypatch):
    w = make_world(flash=True, deleted=True)
    fakes = Fakes(monkeypatch, running=False)
    u, _server, _pips = _updater()

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.1.0"]
    assert [Path(p).name for p in fakes.checked] == ["launcher.mjs"]


# ---- 12. 真的 node（只调「合并前查新脚本」本身）------------------------------------------------------

def _find_real_node():
    """按总表第五节的顺序找第一个主版本不低于 22 的 node。找不到交回 None（那一条就跳过）。"""
    candidates = [shutil.which("node"), "/usr/local/bin/node", "/opt/homebrew/bin/node",
                  str(Path.home() / ".volta" / "bin" / "node"),
                  str(Path.home() / ".local" / "node" / "bin" / "node")]
    for item in candidates:
        if not item or not os.path.isfile(item) or not os.access(item, os.X_OK):
            continue
        try:
            done = subprocess.run([item, "--version"], stdin=subprocess.DEVNULL, capture_output=True, timeout=10)
            major = int(done.stdout.decode().strip().lstrip("v").split(".")[0])
        except (OSError, ValueError, subprocess.SubprocessError):
            continue
        if major >= 22:
            return item
    return None


@pytest.mark.skipif(os.name == "nt", reason="Windows 上审计事件给的是整条命令行字符串，allowing_launcher 放行不了")
def test_real_node_passes_the_real_launcher_and_rejects_a_broken_one(monkeypatch, tmp_path):
    node = _find_real_node()
    if node is None:
        pytest.skip("找不到 22 以上的 node：这一条要真的 node 才能跑")
    real = Path(__file__).resolve().parent.parent / "flash" / "launcher.mjs"
    text = real.read_text(encoding="utf-8")
    repo = tmp_path / "repo"
    repo.mkdir()
    for key, value in {"GIT_CONFIG_GLOBAL": str(tmp_path / "gc"), "GIT_CONFIG_NOSYSTEM": "1",
                       "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
                       "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}.items():
        monkeypatch.setenv(key, value)
    (tmp_path / "gc").write_text("", encoding="utf-8")
    _git(repo, "init", "-q", "-b", "main")
    good = _commit(repo, {LAUNCHER: text})
    broken = _commit(repo, {LAUNCHER: text + "\n}}} 这一行故意写坏 (\n"})
    monkeypatch.setattr(updater_mod, "ROOT", repo)
    monkeypatch.setattr(flash_sale, "find_node", lambda *a, **k: (node, None))   # 总网把它换成「找不到」，这里交回自己找到的
    real_check = updater_mod._run_node_check

    def check(node_path, path):
        # 总网拦下命令行里带 launcher.mjs 的子进程；这里起的是 node --check（只读语法、不运行它），登记放行这一个临时文件
        with allowing_launcher(path):
            return real_check(node_path, path)

    monkeypatch.setattr(updater_mod, "_run_node_check", check)
    u = Updater(RecordingServer())

    assert run(u._flash_script_failure(good, [LAUNCHER])) is None                 # 真的那份要过
    assert run(u._flash_script_failure(broken, [LAUNCHER])) == LAUNCHER           # 写坏的要不过


# ---- 「闪购在不在跑」本身 ---------------------------------------------------------------------------

class _Refused(aiohttp.ClientConnectorError):
    def __init__(self):                       # 不用连接信息：只要它是「连不上」这一类
        pass


def _fake_session(monkeypatch, outcome):
    """aiohttp.ClientSession 的替身：outcome 是要抛的异常，或 None（给出一个 HTTP 回答，状态码 503）。"""
    asked = []

    class Resp:
        status = 503

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

    class Session:
        def __init__(self, *a, **k):
            pass

        def get(self, url, **k):
            asked.append(url)
            if outcome is not None:
                raise outcome
            return Resp()

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

    monkeypatch.setattr(aiohttp, "ClientSession", Session)
    return asked


@pytest.mark.parametrize("outcome,expected", [
    (None, True),                                    # 回了 HTTP（哪怕是 503）= 在跑
    (_Refused(), False),                             # 连不上 = 这一项算不在跑
    (asyncio.TimeoutError(), True),                  # 读超时：卡住的闪购助手也是在跑，宁可多挡
    (aiohttp.ServerDisconnectedError(), True),
    (RuntimeError("anything else"), True),           # 别的错误 = 在跑
])
def test_status_port_decides_running_and_unknown_errors_count_as_running(monkeypatch, outcome, expected):
    asked = _fake_session(monkeypatch, outcome)

    assert run(updater_mod._flash_status_answers()) is expected
    assert asked == [flash_sale.STATUS_URL]


def test_a_connect_timeout_counts_as_not_running(monkeypatch):
    timeout_cls = getattr(aiohttp, "ConnectionTimeoutError", None)
    if timeout_cls is None:
        pytest.skip("这版 aiohttp 没有 ConnectionTimeoutError")
    _fake_session(monkeypatch, timeout_cls())

    assert run(updater_mod._flash_status_answers()) is False


def _fake_ps(monkeypatch, lines=None, error=None, returncode=0):
    monkeypatch.setattr(updater_mod, "_on_macos", lambda: True)
    asked = []

    class Proc:
        def __init__(self):
            self.returncode = returncode

        async def communicate(self):
            return ("\n".join(lines or []) + "\n").encode(), b""

        def kill(self):
            pass

        async def wait(self):
            return self.returncode

    async def fake_exec(*argv, **kw):
        asked.append(argv)
        if error is not None:
            raise error
        return Proc()

    monkeypatch.setattr(updater_mod.asyncio, "create_subprocess_exec", fake_exec)
    return asked


def test_process_table_finds_this_folders_launcher(monkeypatch, tmp_path):
    monkeypatch.setattr(updater_mod, "ROOT", tmp_path)
    mine = "/x/node {}".format(tmp_path / "flash" / "launcher.mjs")
    asked = _fake_ps(monkeypatch, ["/bin/zsh -l", mine])
    assert run(updater_mod._flash_process_running()) is True
    assert asked == [("/bin/ps", "-ww", "-ax", "-o", "command=")]
    _fake_ps(monkeypatch, ["/bin/zsh -l", "/x/node /somewhere/else/flash/launcher.mjs"])
    assert run(updater_mod._flash_process_running()) is False


def test_process_table_trouble_counts_as_running_and_other_systems_are_not_asked(monkeypatch, tmp_path):
    monkeypatch.setattr(updater_mod, "ROOT", tmp_path)
    _fake_ps(monkeypatch, error=OSError("no ps"))
    assert run(updater_mod._flash_process_running()) is True
    _fake_ps(monkeypatch, [], returncode=1)
    assert run(updater_mod._flash_process_running()) is True
    asked = _fake_ps(monkeypatch, [])
    monkeypatch.setattr(updater_mod, "_on_macos", lambda: False)
    assert run(updater_mod._flash_process_running()) is False and asked == []


def test_either_signal_means_running(monkeypatch):
    async def answers(value):
        return value

    for status, process, expected in [(True, False, True), (False, True, True), (False, False, False)]:
        monkeypatch.setattr(updater_mod, "_flash_status_answers", lambda s=status: answers(s))
        monkeypatch.setattr(updater_mod, "_flash_process_running", lambda p=process: answers(p))
        assert run(updater_mod._flash_running()) is expected


# ---- 8、9. 查新版的地址表 ----------------------------------------------------------------------------

def _github(monkeypatch, plan):
    """GitHub 的替身：plan 是 {地址: (状态码, 回话)}，回话是 dict（200 时）或要抛的异常。返回记下的 (地址, 请求头) 列表。"""
    asked = []

    class Resp:
        def __init__(self, status, body):
            self.status, self._body = status, body

        async def json(self):
            return self._body

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

    class Session:
        def get(self, url, headers=None, **k):
            asked.append((url, headers))
            status, body = plan[url]
            if isinstance(body, Exception):
                raise body
            return Resp(status, body)

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

    monkeypatch.setattr(aiohttp, "ClientSession", lambda *a, **k: Session())
    return asked


def _api(repo):
    return "https://api.github.com/repos/{}/releases/latest".format(repo)


@pytest.fixture
def checker(monkeypatch, tmp_path):
    monkeypatch.setattr(settings_mod, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setattr(updater_mod, "local_version", lambda: "1.0.0")
    monkeypatch.setattr(updater_mod, "ROOT", tmp_path)
    monkeypatch.setattr(updater_mod, "REPOS", ("acme/zz-new-repo", "acme/old"))
    server = RecordingServer()
    return Updater(server), server


def _check_error():
    return settings_mod.load_settings().get("update_check_error")


def test_table_first_404_asks_the_next_and_uses_its_answer(monkeypatch, checker):
    u, server = checker
    asked = _github(monkeypatch, {_api("acme/zz-new-repo"): (404, {}),
                                  _api("acme/old"): (200, {"tag_name": "v1.2.0", "body": "n"})})

    run(u.check_and_notify(delay=0))

    assert [a[0] for a in asked] == [_api("acme/zz-new-repo"), _api("acme/old")]
    assert all(a[1] == {"Accept": "application/vnd.github+json"} for a in asked)
    assert u.latest["version"] == "v1.2.0"
    assert u.latest["url"] == "https://github.com/acme/old/releases/latest"       # 退回的是这个仓库的 releases 页
    assert _check_error() is None


def test_table_first_200_asks_only_one(monkeypatch, checker):
    u, _server = checker
    asked = _github(monkeypatch, {_api("acme/zz-new-repo"): (200, {"tag_name": "v1.2.0", "html_url": "http://h/x"}),
                                  _api("acme/old"): (500, {})})

    run(u.check_and_notify(delay=0))

    assert [a[0] for a in asked] == [_api("acme/zz-new-repo")]
    assert u.latest["url"] == "http://h/x"


def test_table_first_500_does_not_fall_through(monkeypatch, checker):
    u, server = checker
    asked = _github(monkeypatch, {_api("acme/zz-new-repo"): (500, {}),
                                  _api("acme/old"): (200, {"tag_name": "v1.2.0"})})

    run(u.check_and_notify(delay=0, manual=True))

    assert [a[0] for a in asked] == [_api("acme/zz-new-repo")]
    assert u.latest is None and _check_error()["status_or_exc"] == "HTTP 500"
    assert server.of_type("notice")[-1]["text"] == "无法检查更新（代码 500）"


def test_table_network_error_does_not_fall_through(monkeypatch, checker):
    u, server = checker
    asked = _github(monkeypatch, {_api("acme/zz-new-repo"): (0, aiohttp.ClientError("down")),
                                  _api("acme/old"): (200, {"tag_name": "v1.2.0"})})

    run(u.check_and_notify(delay=0, manual=True))

    assert len(asked) == 1 and u.latest is None
    assert _check_error()["status_or_exc"] == "ClientError"
    assert server.of_type("notice")[-1]["text"] == "无法连接 GitHub"


def test_table_all_404_records_the_404(monkeypatch, checker):
    u, server = checker
    asked = _github(monkeypatch, {_api("acme/zz-new-repo"): (404, {}), _api("acme/old"): (404, {})})

    run(u.check_and_notify(delay=0, manual=True))

    assert len(asked) == 2 and u.latest is None
    assert _check_error()["status_or_exc"] == "HTTP 404"
    assert server.of_type("notice")[-1]["text"] == "无法检查更新（代码 404）"


# 新地址还不存在（回 404）的那段日子：先新后旧要安静——手动点「检查更新」说清楚，自动检查一句提示都不出

NEW, OLD = "acme/zz-new-repo", "acme/old"


def _notices(server):
    return [n["text"] for n in server.of_type("notice")]


@pytest.mark.parametrize("manual", [True, False])
def test_new_address_404_and_old_one_has_an_older_release_is_quiet(monkeypatch, checker, manual):
    u, server = checker
    asked = _github(monkeypatch, {_api(NEW): (404, {}), _api(OLD): (200, {"tag_name": "v0.19.0"})})

    run(u.check_and_notify(delay=0, manual=manual))

    assert [a[0] for a in asked] == [_api(NEW), _api(OLD)]
    assert u.latest is None and not server.of_type("update_available")            # 不弹「有新版」
    assert _check_error() is None                                                   # 页脚记录 = 成功（_record_check(None)）
    assert _notices(server) == (["已是最新版本 v1.0.0"] if manual else [])


def test_new_address_404_and_old_one_has_a_newer_release_gives_the_old_release_page(monkeypatch, checker):
    u, server = checker
    _github(monkeypatch, {_api(NEW): (404, {}), _api(OLD): (200, {"tag_name": "v1.2.0", "body": "n"})})   # 没有 html_url

    run(u.check_and_notify(delay=0, manual=True))

    sent = server.of_type("update_available")
    assert len(sent) == 1 and sent[0]["version"] == "v1.2.0"
    assert sent[0]["url"] == "https://github.com/{}/releases/latest".format(OLD)  # 旧地址那边的发布页
    assert sent[0]["quiet"] is False and _check_error() is None


@pytest.mark.parametrize("manual", [True, False])
def test_new_address_200_and_not_newer_never_asks_the_old_one(monkeypatch, checker, manual):
    u, server = checker
    asked = _github(monkeypatch, {_api(NEW): (200, {"tag_name": "v0.9.0"}), _api(OLD): (500, {})})

    run(u.check_and_notify(delay=0, manual=manual))

    assert [a[0] for a in asked] == [_api(NEW)]                                     # 旧地址一次都没问
    assert u.latest is None and not server.of_type("update_available") and _check_error() is None
    assert _notices(server) == (["已是最新版本 v1.0.0"] if manual else [])


@pytest.mark.parametrize("status", [500, 404])
def test_automatic_check_failures_show_nothing_but_are_recorded(monkeypatch, checker, status):
    """自动检查：新地址 500（不往下试），或新旧都 404——一句提示都不出，页脚记录里记下 HTTP 状态码。"""
    u, server = checker
    plan = {_api(NEW): (status, {}), _api(OLD): (404, {})}
    asked = _github(monkeypatch, plan)

    run(u.check_and_notify(delay=0, manual=False))

    assert len(asked) == (1 if status == 500 else 2)
    assert u.latest is None and _notices(server) == [] and not server.of_type("update_available")
    assert _check_error()["status_or_exc"] == "HTTP {}".format(status)


def test_the_shipped_table_has_the_new_address_first_then_the_old_one_and_the_request_is_unchanged(
        monkeypatch, tmp_path):
    """表里是两个：新名字在前、旧名字在后，账号一样；第一个回 200 时请求的地址、请求头、次数和记下的结果都和改之前一样。"""
    monkeypatch.setattr(settings_mod, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setattr(updater_mod, "local_version", lambda: "1.0.0")
    repos = updater_mod.REPOS
    assert len(repos) == 2 and repos[0] == updater_mod.REPO
    assert updater_mod.REPO.endswith("/livecuedesk") and repos[1].endswith("/tiktok-live-translator")
    assert repos[0].rsplit("/", 1)[0] == repos[1].rsplit("/", 1)[0]               # 账号一样（不在测试里写账号名）
    server = RecordingServer()
    u = Updater(server)
    asked = _github(monkeypatch, {updater_mod.API_LATEST: (200, {"tag_name": "v1.2.0"})})

    run(u.check_and_notify(delay=0))

    assert asked == [(updater_mod.API_LATEST, {"Accept": "application/vnd.github+json"})]
    assert u.latest["url"] == updater_mod.RELEASES_URL                              # html_url 缺时退回 releases 页
    assert _check_error() is None
    asked.clear()
    _github(monkeypatch, {updater_mod.API_LATEST: (404, {}), _api(repos[1]): (404, {})})    # 两个都 404 才算 404
    run(u.check_and_notify(delay=0))
    assert _check_error()["status_or_exc"] == "HTTP 404"


# ---- 11. 页面脚本只有两处版本号变了 = 不算换闪购的文件（07b） -------------------------------------------

def _script(old_ver, new_ver=None, extra="", consts=1):
    """假的页面脚本：第 4 行的 // @version、const VERSION 各 consts 处（new_ver 缺省同 old_ver），extra 接在后面。"""
    new_ver = new_ver or old_ver
    const = "".join("  const VERSION = '%s';\n" % new_ver for _ in range(consts))
    return "// ==UserScript==\n// @name x\n// @namespace y\n// @version %s\n// ==/UserScript==\n%s%s" % (
        new_ver, const, extra)


def _bump_world(make_world, new, launcher_changes=False, old=None, exec_bit=False):
    return make_world(userscript=(old if old is not None else _script("1.0.0", extra="run();\n"), new),
                      launcher_changes=launcher_changes, exec_bit=exec_bit)


def test_only_the_two_version_spots_changed_and_flash_running_does_not_block(make_world, monkeypatch):
    w = _bump_world(make_world, _script("1.1.0", extra="run();\n"))
    fakes = Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()

    run(u.apply(**_hooks([])))

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.1.0"] and w["execs"]
    assert fakes.running_calls == 0 and fakes.node_calls == 0 and fakes.checked == []   # 走的是「不换闪购文件」那条路
    assert FLASH_NOTE not in server.statuses()[-1][1]
    assert server.statuses() == [("connecting", RESTART + RESUMES, None)]


def test_a_version_bump_plus_one_more_byte_elsewhere_blocks(make_world, monkeypatch):
    w = _bump_world(make_world, _script("1.1.0", extra="run();\n "))
    Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]
    assert server.statuses()[-1][1] == MAIN + "\n" + BLOCKED


def test_a_change_other_than_the_version_spots_blocks(make_world, monkeypatch):
    w = _bump_world(make_world, _script("1.0.0", extra="run2();\n"))      # 版本号没动，别处变了
    Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]
    assert server.statuses()[-1][1] == MAIN + "\n" + BLOCKED


def test_version_bump_with_launcher_also_changed_blocks(make_world, monkeypatch):
    w = _bump_world(make_world, _script("1.1.0", extra="run();\n"), launcher_changes=True)
    Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]
    assert server.statuses()[-1][1] == MAIN + "\n" + BLOCKED


def test_two_const_version_spots_in_the_new_version_block(make_world, monkeypatch):
    # 新旧两版都有两处 const VERSION；第二处两版一样，只有第一处升了号：抹掉第一处以后两版逐字节一样，
    # 只有「正好各一处」这条检查能把它挡下
    second = "  const VERSION = '9.9.9';\nrun();\n"
    w = _bump_world(make_world, _script("1.1.0", extra=second), old=_script("1.0.0", extra=second))
    Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]
    assert server.statuses()[-1][1] == MAIN + "\n" + BLOCKED


def test_failing_to_read_the_new_version_blocks(make_world, monkeypatch):
    w = _bump_world(make_world, _script("1.1.0", extra="run();\n"))
    Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()
    real = u._git

    async def git(*args, **kw):
        if args and args[0] == "cat-file" and args[-1].endswith(":" + USERSCRIPT) and not args[-1].startswith("HEAD:"):
            return 128, "", "fatal: boom"
        return await real(*args, **kw)

    u._git = git

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]
    assert server.statuses()[-1][1] == MAIN + "\n" + BLOCKED


def test_a_version_only_script_still_gets_the_old_treatment_when_not_utf8(make_world, monkeypatch):
    bad = _script("1.0.0", extra="run();\n") + "\ufffd\n"        # 内容里本来就有替换字符：当成读不干净
    w = _bump_world(make_world, bad.replace("1.0.0", "1.1.0"), old=bad)
    Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]


def _blocked_case(make_world, monkeypatch, new, exec_bit=False):
    w = _bump_world(make_world, new, exec_bit=exec_bit)
    Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]
    assert server.statuses()[-1][1] == MAIN + "\n" + BLOCKED


def test_a_version_bump_plus_a_trailing_space_after_the_header_version_blocks(make_world, monkeypatch):
    new = _script("1.1.0", extra="run();\n").replace("// @version 1.1.0\n", "// @version 1.1.0 \n")
    assert new != _script("1.1.0", extra="run();\n")
    _blocked_case(make_world, monkeypatch, new)


def test_a_version_bump_plus_an_extra_blank_line_after_the_header_version_blocks(make_world, monkeypatch):
    new = _script("1.1.0", extra="run();\n").replace("// @version 1.1.0\n", "// @version 1.1.0\n\n")
    assert new != _script("1.1.0", extra="run();\n")
    _blocked_case(make_world, monkeypatch, new)


def test_a_version_bump_plus_a_permission_change_blocks(make_world, monkeypatch):
    _blocked_case(make_world, monkeypatch, _script("1.1.0", extra="run();\n"), exec_bit=True)


def test_the_version_spot_patterns_match_the_stamping_tool():
    import re
    source = (Path(__file__).resolve().parent.parent / "tools" / "stamp_flash_version.py").read_text(encoding="utf-8")
    for name, regex in (("HEADER_RE", updater_mod.FLASH_HEADER_RE), ("CONST_RE", updater_mod.FLASH_CONST_RE)):
        found = re.findall(r'^%s = re\.compile\(r"(.*)", re\.M\)$' % name, source, re.M)
        assert found == [regex.pattern]
        assert regex.flags & re.M
    script = re.findall(r'^SCRIPT_REL = "(.*)"$', source, re.M)
    assert script == [updater_mod.FLASH_USERSCRIPT]


def test_two_header_version_spots_in_the_new_version_block(make_world, monkeypatch):
    # 新旧两版都多带一行 // @version 9.9.9；只有第一处升了号：抹完两版一样，只有「正好各一处」能挡下
    second = "run();\n// @version 9.9.9\n"
    w = _bump_world(make_world, _script("1.1.0", extra=second), old=_script("1.0.0", extra=second))
    Fakes(monkeypatch, running=True)
    u, server, _pips = _updater()

    run(u.apply())

    assert _git(w["install"], "rev-parse", "HEAD") == w["commits"]["v1.0.0"]
    assert server.statuses()[-1][1] == MAIN + "\n" + BLOCKED


def test_a_version_written_in_a_odd_shape_counts_as_changed(make_world, monkeypatch):
    # 新版 const VERSION 里的号写成 1.1.0\（带反斜杠），别处一字不差：号不是「数字.数字.数字」，当作换了
    good = _script("1.1.0", extra="run();\n")
    new = good.replace("const VERSION = '1.1.0';", "const VERSION = '1.1.0\\';")
    assert new != good
    _blocked_case(make_world, monkeypatch, new)
