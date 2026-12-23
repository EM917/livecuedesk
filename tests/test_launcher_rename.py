"""自带启动文件改名成 LiveCueDesk.app（0.31.1）以后的过渡。

钉住：认文件夹名的几处用同一个常量；老版本「立即更新」后的那一次重启（解释器还在旧文件夹里）换进新壳；
换不成就留在旧壳、只打警告；自动退回时收拾两个启动文件、解释器路径没了改用 .venv 的；旧文件夹在访达里藏起来；仓库里旧
文件夹只剩一条链接、打包不带它。全用临时目录和替身，不起程序、不真的 exec。"""
import ast
import io
import os
import plistlib
import shutil
import stat
import subprocess
import sys
import tarfile
import types
from pathlib import Path

import pytest

from app import bootstrap, i18n, macbrand, macbundle, relaunch, update_guard

ROOT = Path(__file__).resolve().parent.parent
OLD = "TikTok Live Translator.app"
LINK = OLD + "/Contents/MacOS/python"
TARGET = "../../../.venv/bin/python"
posix_only = pytest.mark.skipif(sys.platform == "win32", reason="符号链接语义不同；功能仅 macOS 生效")


def test_every_place_uses_the_same_folder_names():
    assert macbundle.APP_DIR_NAME == "LiveCueDesk.app" and macbundle.OLD_APP_DIR_NAME == OLD
    assert bootstrap.APP_DIR_NAME is macbundle.APP_DIR_NAME
    assert bootstrap.OLD_APP_DIR_NAME is macbundle.OLD_APP_DIR_NAME
    assert macbrand.APP_DIR_NAME is macbundle.APP_DIR_NAME
    for module in (bootstrap, macbrand):          # 不再各写一份字符串
        tree = ast.parse(Path(module.__file__).read_text(encoding="utf-8"))
        literals = [n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str)]
        assert not [s for s in literals if s.startswith(("LiveCueDesk.app", OLD))], module.__name__


@pytest.mark.parametrize("name", [macbundle.APP_DIR_NAME, OLD])
def test_both_shells_count_as_the_projects_own_environment(tmp_path, name):
    contents = tmp_path / name / "Contents"
    (tmp_path / ".venv" / "bin").mkdir(parents=True)
    (tmp_path / ".venv" / "bin" / "python").write_text("")
    contents.mkdir(parents=True)
    assert bootstrap.managed_env(tmp_path, prefix=contents)
    assert macbundle.pip_python(tmp_path, prefix=contents, executable="x") == str(tmp_path / ".venv" / "bin" / "python")


# ---- 从旧壳换进新壳 ----

def _venv(root):
    v = root / ".venv"
    (v / "bin").mkdir(parents=True)
    (v / "bin" / "python").write_text("#!/bin/sh\n")
    (v / "lib").mkdir()
    (v / "pyvenv.cfg").write_text("home = /opt/x/bin\nversion = 3.13.5\n")


def _old_python(root):
    return str(root / OLD / "Contents" / "MacOS" / "python")


@pytest.fixture
def mac(monkeypatch):
    """假装在 macOS 上、不在 pytest 里，环境里带着老版本传过来的防循环记号。返回改解释器路径的函数。"""
    monkeypatch.setenv(macbundle.ENV_GUARD, "1")
    monkeypatch.delenv(macbundle.MOVED_ENV, raising=False)
    monkeypatch.setattr(macbundle.sys, "platform", "darwin")

    def use(exe):
        # pytest 在用例开跑时才放这个变量，在夹具里删没有用，要在用例里删
        monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
        monkeypatch.setattr(macbundle.sys, "executable", str(exe))

    return use


def _no_exec(*args):
    raise AssertionError("不该换进程：{}".format(args[0]))


@posix_only
def test_from_the_old_shell_it_moves_into_the_new_one(tmp_path, mac, capsys):
    _venv(tmp_path)
    # 旧壳里那条链接真的建出来：链接走到底在 .venv 里，认旧壳看的必须是被调用的路径
    (tmp_path / OLD / "Contents" / "MacOS").mkdir(parents=True)
    os.symlink(TARGET, _old_python(tmp_path))
    assert os.path.realpath(_old_python(tmp_path)) == os.path.realpath(tmp_path / ".venv" / "bin" / "python")
    mac(_old_python(tmp_path))
    contents = tmp_path / macbundle.APP_DIR_NAME / "Contents"
    calls = []

    def execve(path, argv, env):
        # 换之前新壳里启动时生成的东西已经在了
        assert (contents / "pyvenv.cfg").is_file() and (contents / "lib").is_symlink()
        assert Path(path).is_symlink()
        calls.append((path, argv, env))

    assert macbundle.relaunch_inside_bundle(tmp_path, ["main.py", "--port", "8799"], execve=execve)
    (path, argv, env), = calls
    assert path == str(contents / "MacOS" / "python")
    assert argv == [path, str(tmp_path / "main.py"), "--port", "8799"]
    assert env[macbundle.ENV_GUARD] == "1" and env[macbundle.MOVED_ENV] == str(os.getpid())
    assert capsys.readouterr().out == ""


def test_it_does_not_move_twice(tmp_path):
    """换过一次（记号是本进程号）以后解释器还像在旧壳里：不再换，免得死循环。别的进程留下的记号不算。"""
    def moves(marker):
        return macbundle.should_relaunch(tmp_path, ["main.py"], environ={macbundle.MOVED_ENV: marker},
                                         platform="darwin", executable=_old_python(tmp_path))

    assert not moves(str(os.getpid()))
    assert moves("1")


@pytest.mark.parametrize("where", ["new-shell", "outside"])
def test_elsewhere_the_guard_still_holds(tmp_path, mac, monkeypatch, where):
    mac(tmp_path / macbundle.APP_DIR_NAME / "Contents" / "MacOS" / "python" if where == "new-shell"
        else "/opt/x/bin/python3")
    monkeypatch.setenv(macbundle.MOVED_ENV, "123")
    assert macbundle.relaunch_inside_bundle(tmp_path, ["main.py"], execve=_no_exec) is False
    assert macbundle.MOVED_ENV not in os.environ            # 记号不往后传


def test_other_platforms_and_windowless_runs_stay_put(tmp_path):
    old = _old_python(tmp_path)
    for platform in ("linux", "win32"):
        assert not macbundle.should_relaunch(tmp_path, ["main.py"], environ={}, platform=platform, executable=old)
    assert not macbundle.should_relaunch(tmp_path, ["main.py", "--browser"], environ={}, platform="darwin",
                                         executable=old)


@posix_only
@pytest.mark.parametrize("broken", ["no-venv", "bad-cfg", "exec"])
def test_any_failure_stays_in_the_old_shell_with_a_warning(tmp_path, mac, capsys, broken):
    if broken != "no-venv":
        _venv(tmp_path)
    if broken == "bad-cfg":
        (tmp_path / ".venv" / "pyvenv.cfg").write_bytes(b"\xff\xfe\xff")
    mac(_old_python(tmp_path))

    def execve(*args):
        if broken != "exec":
            _no_exec(*args)
        raise OSError("exec 被拒")

    assert macbundle.relaunch_inside_bundle(tmp_path, ["main.py"], execve=execve) is False
    out = capsys.readouterr().out
    assert out.startswith("[警告] ") and "仍在旧文件夹里运行" in out
    assert macbundle.MOVED_ENV not in os.environ


def test_main_moves_and_hides_before_anything_else():
    """三条启动路（双击 .app、Start.command、更新后重启）都从 main.py 进 main()，它头一件事就是这两步。"""
    tree = ast.parse((ROOT / "main.py").read_text(encoding="utf-8"))
    main = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "main")
    first = main.body[0]
    assert isinstance(first, ast.If)
    called = [n.value.func.id for n in first.body if isinstance(n, ast.Expr)]
    assert called == ["relaunch_inside_bundle", "hide_old_bundle"]


# ---- 自动退回后的重启 ----

def test_restart_python_keeps_an_existing_interpreter_and_falls_back_to_the_venv(tmp_path):
    gone = str(tmp_path / macbundle.APP_DIR_NAME / "Contents" / "MacOS" / "python")
    assert macbundle.restart_python(tmp_path, gone, os_name="posix") == gone     # 两个都不在：原样交回
    venv = tmp_path / ".venv" / "bin" / "python"
    venv.parent.mkdir(parents=True)
    venv.write_text("")
    assert macbundle.restart_python(tmp_path, gone, os_name="posix") == str(venv)
    here = tmp_path / "python-here"
    here.write_text("")
    assert macbundle.restart_python(tmp_path, str(here), os_name="posix") == str(here)


def test_the_rollback_restart_uses_the_venv_python_when_its_own_path_is_gone(tmp_path, monkeypatch):
    """跑 main.py 里真的 _check_update_guard：退回以后解释器路径没了，重启用 .venv 的。"""
    venv = tmp_path / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    venv.parent.mkdir(parents=True)
    venv.write_text("")
    gone = str(tmp_path / "gone" / "python")
    calls = []
    monkeypatch.setattr(update_guard, "on_boot",
                        lambda *a, **k: types.SimpleNamespace(rolled_back=True, message=None))
    monkeypatch.setattr(update_guard, "release_lock", lambda: None)
    monkeypatch.setattr(relaunch, "replace_process", lambda argv: calls.append((argv[0], argv)))
    monkeypatch.setattr(os, "execv", lambda path, argv: calls.append((path, argv)))
    monkeypatch.setattr(sys, "executable", gone)
    monkeypatch.setattr(sys, "argv", ["main.py"])
    monkeypatch.setenv(macbundle.ENV_GUARD, "1")
    tree = ast.parse((ROOT / "main.py").read_text(encoding="utf-8"))
    func = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "_check_update_guard")
    space = {"ROOT": tmp_path, "os": os, "sys": sys, "L": i18n.L, "tidy_after_rollback": macbundle.tidy_after_rollback,
             "_info_dialog": _no_exec, "_fail_alert": _no_exec}
    exec(compile(ast.Module(body=[func], type_ignores=[]), "main.py", "exec"), space)
    space["_check_update_guard"]()
    assert calls[0][0] == str(venv)
    assert calls[0][1][1] == str(tmp_path / "main.py")
    assert macbundle.ENV_GUARD not in os.environ            # 换了解释器：旧代码自己进它的壳


# ---- 退回以后的收拾 ----

def _old_app(root):
    contents = root / OLD / "Contents"
    (contents / "MacOS").mkdir(parents=True)
    (contents / "Info.plist").write_text("x")
    return root / OLD


def _leftover_shell(root):
    """退回以后新文件夹的样子：跟踪的文件没了，启动时生成的还在。返回 Contents。"""
    _venv(root)
    (root / ".venv" / "lib" / "keep.py").write_text("")
    assert macbundle.ensure_bundle_shell(root)
    contents = root / macbundle.APP_DIR_NAME / "Contents"
    (contents / "Resources" / "en.lproj").mkdir(parents=True)        # 空目录
    return contents


def _tidy(root, **kw):
    kw.setdefault("executable", str(root / macbundle.APP_DIR_NAME / "Contents" / "MacOS" / "python"))
    kw.setdefault("environ", {macbundle.ENV_GUARD: "1"})
    kw.setdefault("os_name", "posix")
    return macbundle.tidy_after_rollback(root, **kw)


@pytest.mark.skipif(sys.platform != "darwin", reason="用系统自己的隐藏标记")
def test_after_a_rollback_the_old_app_shows_in_finder_again(tmp_path, capsys):
    old = _old_app(tmp_path)
    assert macbundle.hide_old_bundle(tmp_path)
    _tidy(tmp_path)
    assert not os.lstat(old).st_flags & stat.UF_HIDDEN
    assert capsys.readouterr().out == ""


def test_unhiding_needs_the_old_info_plist_and_a_mac(tmp_path):
    calls = []

    def chflags(path, flags, **kw):
        calls.append((path, flags, kw))

    hidden = _info(flags=0x40 | stat.UF_HIDDEN)
    (tmp_path / OLD).mkdir()
    _tidy(tmp_path, platform="darwin", chflags=chflags, lstat=hidden)       # 只剩一条链接的旧文件夹：照旧藏着
    plist = tmp_path / OLD / "Contents" / "Info.plist"
    plist.parent.mkdir()
    plist.write_text("x")
    for platform in ("linux", "win32"):
        _tidy(tmp_path, platform=platform, chflags=chflags, lstat=hidden)
    assert calls == []
    _tidy(tmp_path, platform="darwin", chflags=chflags, lstat=hidden)
    assert calls == [(tmp_path / OLD, 0x40, {"follow_symlinks": False})]


@posix_only
def test_after_a_rollback_the_generated_shell_is_removed(tmp_path, capsys):
    _leftover_shell(tmp_path)
    env = {macbundle.ENV_GUARD: "1", "OTHER": "2"}
    python = _tidy(tmp_path, environ=env)
    assert not (tmp_path / macbundle.APP_DIR_NAME).exists()
    assert (tmp_path / ".venv" / "lib" / "keep.py").is_file() and (tmp_path / ".venv" / "pyvenv.cfg").is_file()
    assert python == str(tmp_path / ".venv" / "bin" / "python")       # 原来那条链接清掉了才挑的
    assert env == {"OTHER": "2"}
    assert capsys.readouterr().out == ""


@posix_only
def test_a_shell_that_still_has_its_info_plist_is_left_alone(tmp_path):
    contents = _leftover_shell(tmp_path)
    (contents / "Info.plist").write_text("x")
    before = sorted(tmp_path.joinpath(macbundle.APP_DIR_NAME).rglob("*"))
    env = {macbundle.ENV_GUARD: "1"}
    python = _tidy(tmp_path, environ=env)
    assert sorted(tmp_path.joinpath(macbundle.APP_DIR_NAME).rglob("*")) == before
    assert python == str(contents / "MacOS" / "python") and env == {macbundle.ENV_GUARD: "1"}     # 没换解释器


@posix_only
def test_files_it_did_not_generate_stay_with_their_folders(tmp_path):
    contents = _leftover_shell(tmp_path)
    (contents / "MacOS" / "mine.txt").write_text("x")
    (contents / "lib").unlink()
    (contents / "lib").symlink_to("somewhere-else")          # 同名但指向别处：不是启动时生成的
    _tidy(tmp_path)
    assert sorted(p.relative_to(contents).as_posix() for p in contents.rglob("*")) == [
        "MacOS", "MacOS/mine.txt", "lib"]


@posix_only
def test_a_tidy_that_fails_only_warns(tmp_path, monkeypatch, capsys):
    def refuse(*a, **k):
        raise PermissionError("不让动")

    _leftover_shell(tmp_path)
    _old_app(tmp_path)
    monkeypatch.setattr(Path, "unlink", refuse)
    monkeypatch.setattr(os, "rmdir", refuse)
    env = {macbundle.ENV_GUARD: "1"}
    python = _tidy(tmp_path, environ=env, platform="darwin", chflags=refuse,
                   lstat=_info(flags=stat.UF_HIDDEN))
    assert python == str(tmp_path / macbundle.APP_DIR_NAME / "Contents" / "MacOS" / "python")
    lines = capsys.readouterr().out.splitlines()
    assert all(line.startswith("[警告] ") for line in lines)
    for part in ("取消旧启动文件", "生成的 python", "生成的 lib", "生成的 pyvenv.cfg", "空目录"):
        assert any(part in line for line in lines), part


# ---- 藏旧文件夹 ----

def _info(mode=stat.S_IFDIR, flags=0):
    return lambda path: types.SimpleNamespace(st_mode=mode, st_flags=flags)


def test_the_old_folder_is_hidden_once_without_following_links(tmp_path):
    calls = []

    def chflags(path, flags, **kw):
        calls.append((path, flags, kw))

    assert macbundle.hide_old_bundle(tmp_path, platform="darwin", chflags=chflags, lstat=_info(flags=0x40))
    assert calls == [(tmp_path / OLD, 0x40 | stat.UF_HIDDEN, {"follow_symlinks": False})]
    del calls[:]
    for lstat in (_info(flags=stat.UF_HIDDEN), _info(mode=stat.S_IFLNK)):
        assert not macbundle.hide_old_bundle(tmp_path, platform="darwin", chflags=chflags, lstat=lstat)
    assert not macbundle.hide_old_bundle(tmp_path, platform="darwin", chflags=chflags)       # 文件夹不存在
    for platform in ("linux", "win32"):
        assert not macbundle.hide_old_bundle(tmp_path, platform=platform, chflags=chflags, lstat=_info())
    assert calls == []


def test_a_folder_that_cannot_be_hidden_only_warns(tmp_path, capsys):
    def chflags(*a, **k):
        raise PermissionError("不让设")

    (tmp_path / OLD).mkdir()
    assert macbundle.hide_old_bundle(tmp_path, platform="darwin", chflags=chflags) is False
    assert capsys.readouterr().out.startswith("[警告] ")


@pytest.mark.skipif(sys.platform != "darwin", reason="用系统自己的隐藏标记")
def test_the_real_hidden_flag_is_set_and_nothing_inside_changes(tmp_path):
    macos = tmp_path / OLD / "Contents" / "MacOS"
    macos.mkdir(parents=True)
    (macos / "python").symlink_to(TARGET)
    assert macbundle.hide_old_bundle(tmp_path)
    assert os.lstat(tmp_path / OLD).st_flags & stat.UF_HIDDEN
    assert not os.lstat(macos / "python").st_flags & stat.UF_HIDDEN
    assert os.readlink(macos / "python") == TARGET
    assert not macbundle.hide_old_bundle(tmp_path)


def test_setup_sh_hides_it_too_and_ignores_failure():
    line, = [x for x in (ROOT / "setup.sh").read_text(encoding="utf-8").splitlines() if "chflags" in x
             and not x.startswith("#")]
    assert line == '[ "$(uname)" != Darwin ] || chflags hidden "{}" 2>/dev/null || true'.format(OLD)


# ---- 仓库里跟踪的东西和打包 ----

def _git(*args):
    git = shutil.which("git")
    if git is None or not (ROOT / ".git").exists():
        pytest.skip("不是 git 检出")
    return subprocess.run([git, *args], cwd=ROOT, capture_output=True, timeout=60, check=True).stdout


def test_only_the_one_link_is_tracked_under_the_old_name():
    entry, = [x for x in _git("ls-files", "-s", "-z", "--", OLD).decode("utf-8").split("\0") if x]
    meta, path = entry.split("\t")
    mode, blob = meta.split()[:2]
    assert (mode, path) == ("120000", LINK)
    assert _git("cat-file", "blob", blob).decode("utf-8") == TARGET
    if sys.platform != "win32":
        assert os.readlink(ROOT / LINK) == TARGET


def test_the_launcher_script_is_tracked_as_executable():
    entry = _git("ls-files", "-s", "--", "LiveCueDesk.app/Contents/MacOS/LiveCueDesk").decode("utf-8")
    assert entry.split()[0] == "100755"                       # 丢了执行位，双击打不开


def test_the_app_identifier_matches_the_info_plist():
    plist = plistlib.loads((ROOT / "LiveCueDesk.app" / "Contents" / "Info.plist").read_bytes())
    assert i18n.BUNDLE_ID == plist["CFBundleIdentifier"]


def test_the_archive_has_the_new_folder_and_not_the_old_one():
    tree = _git("write-tree").decode("ascii").strip()
    names = tarfile.open(fileobj=io.BytesIO(_git("archive", "--format=tar", tree))).getnames()
    assert "LiveCueDesk.app/Contents/MacOS/LiveCueDesk" in names
    assert "LiveCueDesk.app/Contents/MacOS/python" in names
    assert not [n for n in names if n.startswith(OLD)]


def test_packaging_and_ignore_rules_follow_the_new_name():
    release = (ROOT / "release.sh").read_text(encoding="utf-8")
    assert '--prefix="LiveCueDesk/"' in release
    ignore = (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
    for folder in (macbundle.APP_DIR_NAME, OLD):
        for leaf in ("pyvenv.cfg", "lib"):
            assert "{}/Contents/{}".format(folder, leaf) in ignore
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert 'bash -n "LiveCueDesk.app/Contents/MacOS/LiveCueDesk"' in ci
