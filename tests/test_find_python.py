"""tools/find_python.sh：有 .venv 时，启动器先用建它的那个解释器。

2026-10-19 Homebrew 升级 yt-dlp 时顺带装上 python@3.15，/opt/homebrew/bin/python3 从 3.14
变成 3.15；启动器按安装位置挑解释器，程序改由 python3.15 启动。系统的「完全磁盘访问权限」
按启动用的解释器路径登记（app/browser_login.fda_targets），python3.15 没有，Safari 的登录态
就读不到了。.venv 本身是 /opt/anaconda3/bin/python3.13 建的，一点没变。

钉住：没有 .venv（新装机）走原来的顺序；pyvenv.cfg 的 executable 优先，再到 home 下的
python<主.次>、python3；这几个都不能用（解释器不在了、次版本变了、低于 3.10、cfg 不记版本、
相对路径）时，用 .venv/bin/python 链到的项目外那个——conda 的 python3 原地升了次版本时
就是它，main.py 的 ensure_env 再用它重建 .venv（app/bootstrap.venv_needs_rebuild）；
那个也不能用（断链、绕圈、--copies 的真文件、低于 3.10）才落回原来的顺序。指回项目自己
（.venv / .app 里的链接、项目外的链接指回项目里）的一律不认；路径里有空格、home 是链接都
照常；/usr/bin 下的垫片（包括链到它的）不确认装过开发者工具绝不执行；两个启动器都把项目根
传进来，并 exec 选中的那个解释器。

用 /bin/bash 真跑（macOS 上就是系统自带的 3.2）；解释器全是假的 sh 脚本：打印一个版本号，
并把自己的路径和参数记进日志。find_installed_python 探测的是本机真实的安装位置，这里换成
只打印 FALLBACK 的假函数——测试不碰本机的任何 Python。

下限是 3.10（用户 10-22 决定 D14，以前是 3.9）：假解释器只会照 ok 参数给退出码，判断不了版本，
所以另外把脚本里每一段探测代码拿出来，用测试进程自己的 Python 冒充 3.9 / 3.10 真跑一遍。"""
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
FINDER = ROOT / "tools" / "find_python.sh"
APP_DIR = "LiveCueDesk.app"
LAUNCHER = ROOT / APP_DIR / "Contents" / "MacOS" / "LiveCueDesk"
START_COMMAND = ROOT / "Start.command"
BASH = "/bin/bash"

pytestmark = pytest.mark.skipif(sys.platform == "win32" or not os.path.exists(BASH),
                                reason="启动器是 macOS 的 bash 脚本")

FALLBACK = "FALLBACK"
# 假解释器的第一行：把 "$0 参数…" 记进日志，参数之间用 \037 隔开（-c 的代码里有空格）
_LOG_SELF = ('{ printf "%s" "$0"; for a in "$@"; do printf "\\037%s" "$a"; done; '
             'printf "\\n"; } >> "$TLT_PROBE_LOG"\n')


class Env:
    """一个临时世界：项目目录、项目外的「已安装的 Python」、记录每次执行的日志。"""

    def __init__(self, tmp_path, project="project"):
        self.tmp = tmp_path
        self.root = tmp_path / project
        self.root.mkdir(parents=True)
        self.bin = tmp_path / "fake-bin"
        self.bin.mkdir()
        self.log = tmp_path / "probes.log"
        self.devdir = None
        # 假的 xcode-select：默认什么都不打印（没装开发者工具）
        xs = self.bin / "xcode-select"
        xs.write_text('#!/bin/sh\n[ -n "$TLT_FAKE_DEVDIR" ] || exit 2\necho "$TLT_FAKE_DEVDIR"\n',
                      encoding="utf-8")
        xs.chmod(0o755)

    def python(self, path, version, ok=True):
        """假解释器：把 "$0 参数…" 记进日志，打印版本号，按 ok 决定退出码。"""
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("#!/bin/sh\n" + _LOG_SELF + "echo %s\nexit %d\n" % (version, 0 if ok else 1),
                        encoding="utf-8")
        path.chmod(0o755)
        return path

    def venv(self, cfg_text, root=None):
        venv = (root or self.root) / ".venv"
        (venv / "bin").mkdir(parents=True, exist_ok=True)
        (venv / "pyvenv.cfg").write_bytes(cfg_text.encode("utf-8"))   # 原样写：要测 CRLF
        return venv

    def venv_links_to(self, target, root=None):
        """像 CPython 的 venv 那样：python → python3 → 目标，python3.13 → python3。"""
        bin_ = (root or self.root) / ".venv" / "bin"
        bin_.mkdir(parents=True, exist_ok=True)
        os.symlink(str(target), str(bin_ / "python3"))
        os.symlink("python3", str(bin_ / "python"))
        os.symlink("python3", str(bin_ / "python3.13"))
        return bin_

    def env(self):
        env = {"PATH": "{}:/usr/bin:/bin".format(self.bin), "HOME": str(self.tmp),
               "TLT_PROBE_LOG": str(self.log)}
        if self.devdir is not None:
            env["TLT_FAKE_DEVDIR"] = str(self.devdir)
        return env

    def find(self, *args, cwd=None):
        """source 真的 find_python.sh，把兜底换成假的，再调 find_python。返回 (退出码, 输出)。"""
        script = ('. "$1"; shift; find_installed_python() { echo ' + FALLBACK + '; }; '
                  'find_python "$@"')
        proc = subprocess.run([BASH, "-c", script, "bash", str(FINDER)] + [str(a) for a in args],
                              env=self.env(), cwd=str(cwd or self.tmp),
                              capture_output=True, timeout=60)
        assert proc.stderr == b"", proc.stderr.decode("utf-8", "replace")
        return proc.returncode, proc.stdout.decode("utf-8").rstrip("\n")

    def probed(self):
        """按顺序被执行过的假解释器路径。"""
        if not self.log.exists():
            return []
        return [line.split("\037")[0] for line in self.log.read_text(encoding="utf-8").splitlines()]


def _cfg(home=None, version="3.13.5", executable=None, key="version"):
    lines = []
    if home is not None:
        lines.append("home = {}".format(home))
    lines.append("include-system-site-packages = false")
    if version is not None:
        lines.append("{} = {}".format(key, version))
    if executable is not None:
        lines.append("executable = {}".format(executable))
    return "\n".join(lines) + "\n"


@pytest.fixture
def w(tmp_path):
    return Env(tmp_path)


# ---- 新装机：行为不变 ---------------------------------------------------------------------

def test_fresh_install_without_a_venv_uses_the_installed_python_order(w):
    assert w.find(w.root) == (0, FALLBACK)
    assert w.probed() == []


def test_a_venv_folder_without_pyvenv_cfg_counts_as_fresh(w):
    (w.root / ".venv" / "bin").mkdir(parents=True)
    assert w.find(w.root) == (0, FALLBACK)


def test_no_python_anywhere_still_fails(w):
    script = '. "$1"; find_installed_python() { return 1; }; find_python "$2"'
    proc = subprocess.run([BASH, "-c", script, "bash", str(FINDER), str(w.root)],
                          env=w.env(), capture_output=True, timeout=60)
    assert proc.returncode == 1 and proc.stdout == b""


# ---- 有 .venv：用建它的那个 ---------------------------------------------------------------

def test_the_venv_creator_wins_over_the_installed_order(w):
    """10-19 的情形：.venv 是 anaconda 的 3.13 建的，Homebrew 的 python3 已经是 3.15。"""
    conda = w.tmp / "anaconda3" / "bin"
    exe = w.python(conda / "python3.13", "3.13")
    w.python(conda / "python3", "3.13")
    w.venv(_cfg(home=conda, executable=exe))
    assert w.find(w.root) == (0, str(exe))
    assert w.probed() == [str(exe)]          # 只跑了它一个，兜底一次也没进


def test_the_probe_asks_for_the_version_and_the_310_floor(w):
    exe = w.python(w.tmp / "py" / "bin" / "python3.13", "3.13")
    w.venv(_cfg(home=exe.parent, executable=exe))
    w.find(w.root)
    args = w.log.read_text(encoding="utf-8").splitlines()[0].split("\037")[1:]
    assert args[0] == "-c"
    assert "sys.version_info[:2]" in args[1] and "(3, 10)" in args[1]


def test_missing_executable_falls_to_home_python_with_the_version(w):
    """Homebrew 的 executable 记的是 Cellar 里带补丁号的真实路径，小版本升级、清理之后就没了；
    home 下的 python3.14 还在。"""
    home = w.tmp / "homebrew" / "bin"
    py314 = w.python(home / "python3.14", "3.14")
    w.python(home / "python3", "3.15")
    w.venv(_cfg(home=home, version="3.14.7",
                executable=w.tmp / "homebrew" / "Cellar" / "python@3.14" / "3.14.7" / "bin" / "python3.14"))
    assert w.find(w.root) == (0, str(py314))


def test_home_python3_is_used_when_it_still_has_the_recorded_version(w):
    home = w.tmp / "py" / "bin"
    py3 = w.python(home / "python3", "3.13")
    w.venv(_cfg(home=home, executable=home / "gone"))
    assert w.find(w.root) == (0, str(py3))
    assert w.probed() == [str(py3)]


def test_home_only_cfg_from_an_older_venv(w):
    """3.9 / 3.10 的 venv 不写 executable，只有 home。"""
    home = w.tmp / "Library" / "Frameworks" / "Python.framework" / "Versions" / "3.10" / "bin"
    py310 = w.python(home / "python3.10", "3.10")
    w.venv(_cfg(home=home, version="3.10.11"))
    assert w.find(w.root) == (0, str(py310))


def test_virtualenv_version_info_key(w):
    exe = w.python(w.tmp / "py" / "bin" / "python3.12", "3.12")
    w.venv(_cfg(home=exe.parent, version="3.12.4.final.0", executable=exe, key="version_info"))
    assert w.find(w.root) == (0, str(exe))


def test_cfg_with_crlf_odd_spacing_and_no_final_newline(w):
    exe = w.python(w.tmp / "py" / "bin" / "python3.13", "3.13")
    w.venv("home=  {}/ \r\n  version   =3.13.5\t\r\nexecutable =   {}  \r".format(exe.parent, exe))
    assert w.find(w.root) == (0, str(exe))


def test_trailing_slash_on_home(w):
    home = w.tmp / "py" / "bin"
    py = w.python(home / "python3.13", "3.13")
    w.venv(_cfg(home=str(home) + "/"))
    assert w.find(w.root) == (0, str(py))


def test_spaces_in_every_path(tmp_path):
    w = Env(tmp_path, project="My Projects/tiktok live translator")
    home = tmp_path / "Application Support" / "py 3.13" / "bin"
    exe = w.python(home / "python3.13", "3.13")
    w.venv(_cfg(home=home, executable=exe))
    assert w.find(w.root) == (0, str(exe))


def test_symlinked_home_keeps_the_path_as_written(w):
    real = w.tmp / "opt" / "python@3.13" / "3.13.5" / "bin"
    w.python(real / "python3.13", "3.13")
    link = w.tmp / "opt" / "current"
    link.symlink_to(real, target_is_directory=True)
    w.venv(_cfg(home=link))
    assert w.find(w.root) == (0, str(link / "python3.13"))


def test_the_root_defaults_to_the_current_directory(w):
    exe = w.python(w.tmp / "py" / "bin" / "python3.13", "3.13")
    w.venv(_cfg(home=exe.parent, executable=exe))
    assert w.find(cwd=w.root) == (0, str(exe))


def test_extra_stdout_lines_before_the_version_are_tolerated(w):
    exe = w.tmp / "py" / "bin" / "python3.13"
    exe.parent.mkdir(parents=True)
    exe.write_text('#!/bin/sh\necho "site hook says hi"\necho 3.13\n', encoding="utf-8")
    exe.chmod(0o755)
    w.venv(_cfg(home=exe.parent, executable=exe))
    assert w.find(w.root) == (0, str(exe))


# ---- 落回原来的顺序 -----------------------------------------------------------------------

def test_creator_gone_falls_back(w):
    gone = w.tmp / "anaconda3" / "bin"
    w.venv(_cfg(home=gone, executable=gone / "python3.13"))
    assert w.find(w.root) == (0, FALLBACK)
    assert w.probed() == []


def test_minor_version_changed_under_the_same_path_falls_back(w):
    """建环境用的路径还在，但上面已经是 3.15 了：那不是建环境的解释器。"""
    home = w.tmp / "homebrew" / "bin"
    py3 = w.python(home / "python3", "3.15")
    w.venv(_cfg(home=home, version="3.14.7", executable=py3))
    assert w.find(w.root) == (0, FALLBACK)
    assert w.probed() == [str(py3), str(py3)]   # executable 一次、home/python3 一次


@pytest.mark.parametrize("version", ["3.8", "3.9"])
def test_python_older_than_310_falls_back(w, version):
    """D14：3.9 建的 .venv 也不再认（探测代码对它退出 1）：跳过它按安装位置找，ensure_env 再用找到的
    那个重建 .venv。以前选中 3.9 的 .venv，换进去就停在 main.py 的版本检查上。"""
    exe = w.python(w.tmp / "py" / "bin" / ("python" + version), version, ok=False)
    w.venv(_cfg(home=exe.parent, version=version + ".18", executable=exe))
    assert w.find(w.root) == (0, FALLBACK)


def test_interpreter_that_fails_to_run_falls_back(w):
    exe = w.python(w.tmp / "py" / "bin" / "python3.13", "3.13", ok=False)
    w.venv(_cfg(home=exe.parent, executable=exe))
    assert w.find(w.root) == (0, FALLBACK)


@pytest.mark.parametrize("version", [None, "", "unknown", "3", "3.x.1"], ids=repr)
def test_cfg_without_a_usable_version_is_not_trusted(w, version):
    exe = w.python(w.tmp / "py" / "bin" / "python3.13", "3.13")
    w.venv(_cfg(home=exe.parent, executable=exe, version=version))
    assert w.find(w.root) == (0, FALLBACK)
    assert w.probed() == []


def test_relative_paths_in_cfg_are_ignored(w):
    """相对路径按当前目录解析，指到哪儿说不准。这里它恰好能解析到项目外一个能用的假解释器。"""
    w.python(w.tmp / "bin" / "python3.13", "3.13")
    w.venv(_cfg(home="bin", executable="bin/python3.13"))
    assert w.find(w.root, cwd=w.tmp) == (0, FALLBACK)
    assert w.probed() == []


def test_a_directory_named_like_the_interpreter_is_not_run(w):
    exe = w.tmp / "py" / "bin" / "python3.13"
    exe.mkdir(parents=True)
    w.venv(_cfg(home=exe.parent, executable=exe))
    assert w.find(w.root) == (0, FALLBACK)


def test_cfg_pointing_at_the_venv_itself_falls_back(w):
    venv = w.venv(_cfg(home=w.root / ".venv" / "bin", executable=w.root / ".venv" / "bin" / "python"))
    w.python(venv / "bin" / "python", "3.13")
    w.python(venv / "bin" / "python3.13", "3.13")
    w.python(venv / "bin" / "python3", "3.13")
    assert w.find(w.root) == (0, FALLBACK)
    assert w.probed() == []                      # .venv 里的一个都没执行


def test_cfg_pointing_at_the_app_bundle_python_falls_back(w):
    macos = w.root / APP_DIR / "Contents" / "MacOS"
    w.python(macos / "python", "3.13")
    w.venv(_cfg(home=macos, executable=macos / "python"))
    assert w.find(w.root) == (0, FALLBACK)
    assert w.probed() == []


def test_a_link_from_outside_into_the_project_is_still_the_project(w):
    venv = w.venv(_cfg())
    w.python(venv / "bin" / "python3.13", "3.13")
    alias = w.tmp / "elsewhere"
    alias.symlink_to(venv / "bin", target_is_directory=True)
    w.venv(_cfg(home=alias, executable=alias / "python3.13"))
    assert w.find(w.root) == (0, FALLBACK)
    assert w.probed() == []


def test_project_reached_through_a_link_is_still_the_project(w):
    venv = w.venv(_cfg())
    w.python(venv / "bin" / "python3.13", "3.13")
    w.venv(_cfg(home=venv / "bin", executable=venv / "bin" / "python3.13"))
    link_root = w.tmp / "project-link"
    link_root.symlink_to(w.root, target_is_directory=True)
    assert w.find(link_root) == (0, FALLBACK)
    assert w.probed() == []


def test_a_neighbour_folder_sharing_the_prefix_is_not_inside(w):
    """项目叫 project、解释器在 project-pythons 里：前缀相同不等于在项目里面。"""
    exe = w.python(w.tmp / "project-pythons" / "bin" / "python3.13", "3.13")
    w.venv(_cfg(home=exe.parent, executable=exe))
    assert w.find(w.root) == (0, str(exe))


def test_an_executable_that_links_back_into_the_project_falls_back(w):
    """executable 本身在项目外，却是指回 .venv 里的一个链接：跑起来的还是项目里那个。"""
    venv = w.venv(_cfg())
    inner = w.python(venv / "bin" / "python3.13", "3.13")
    alias = w.tmp / "elsewhere" / "python3.13"
    alias.parent.mkdir()
    alias.symlink_to(inner)
    w.venv(_cfg(home=alias.parent, executable=alias))
    assert w.find(w.root) == (0, FALLBACK)
    assert w.probed() == []


# ---- 建环境的那个用不了：认 .venv/bin/python 链到的那个 -------------------------------------

def _real(path):
    """输出里的目录是物理路径（临时目录本身可能在一个链接下面）。"""
    path = Path(path)
    return str(Path(os.path.realpath(str(path.parent))) / path.name)


def test_creator_upgraded_in_place_uses_what_the_venv_links_to(w):
    """conda 的 python3 原地从 3.13 升到 3.14、python3.13 被删；.venv/bin/python3 链的是不带
    版本号的 python3，pyvenv.cfg 还写着 3.13（只有重建才会改它）。以前这里落回安装位置的
    顺序——/opt/homebrew/bin/python3，跟着 Homebrew 变的那个，10-19 的事会再来一次。现在用
    .venv 实际在跑的那个；ensure_env 看到次版本对不上，用它重建 .venv，cfg 跟着改写。"""
    conda = w.tmp / "anaconda3" / "bin"
    py3 = w.python(conda / "python3", "3.14")
    w.venv(_cfg(home=conda, executable=conda / "python3.13"))
    w.venv_links_to(py3)
    assert w.find(w.root) == (0, _real(py3))
    # home/python3 比版本没过一次，链接那一步再跑一次；兜底一次也没进
    assert [_real(p) for p in w.probed()] == [_real(py3), _real(py3)]


def test_the_venv_link_keeps_an_unversioned_name(w):
    """不解到 python3.14：重建 .venv 时链回的还是不带版本号的 python3，和原来一样。"""
    conda = w.tmp / "anaconda3" / "bin"
    w.python(conda / "python3.14", "3.14")
    (conda / "python3").symlink_to("python3.14")
    w.venv(_cfg(home=conda, executable=conda / "python3.13"))
    w.venv_links_to(conda / "python3")
    assert w.find(w.root) == (0, _real(conda / "python3"))


def test_a_relative_venv_link_leaving_the_project(w):
    conda = w.tmp / "anaconda3" / "bin"
    py3 = w.python(conda / "python3", "3.14")
    w.venv(_cfg(home=conda, executable=conda / "python3.13"))
    w.venv_links_to(os.path.join("..", "..", "..", "anaconda3", "bin", "python3"))
    assert w.find(w.root) == (0, _real(py3))


def test_the_venv_link_is_used_when_the_cfg_has_no_version(w):
    """cfg 里的路径不比版本就不认；链接不是 cfg 说的，是 .venv 现在实际在跑的。"""
    py3 = w.python(w.tmp / "py" / "bin" / "python3", "3.12")
    w.venv(_cfg(home=py3.parent, executable=py3, version=None))
    w.venv_links_to(py3)
    assert w.find(w.root) == (0, _real(py3))
    assert len(w.probed()) == 1


@pytest.mark.parametrize("version, ok", [("3.9", False), ("3.14", False)], ids=["below-3.10", "fails"])
def test_a_venv_link_that_is_too_old_or_fails_falls_back(w, version, ok):
    py3 = w.python(w.tmp / "py" / "bin" / "python3", version, ok=ok)
    w.venv(_cfg(home=w.tmp / "gone", executable=w.tmp / "gone" / "python3.13"))
    w.venv_links_to(py3)
    assert w.find(w.root) == (0, FALLBACK)


def test_a_dangling_venv_link_falls_back(w):
    """建环境的 Python 被卸掉：.venv 跑不起来，ensure_env 用兜底的那个重建（原来的行为）。"""
    gone = w.tmp / "anaconda3" / "bin"
    w.venv(_cfg(home=gone, executable=gone / "python3.13"))
    w.venv_links_to(gone / "python3")
    assert w.find(w.root) == (0, FALLBACK)
    assert w.probed() == []


def test_a_venv_link_loop_falls_back(w):
    bin_ = w.venv(_cfg(home=w.tmp / "gone")) / "bin"
    os.symlink("python3", str(bin_ / "python"))
    os.symlink("python", str(bin_ / "python3"))
    assert w.find(w.root) == (0, FALLBACK)


def test_a_copied_venv_python_is_not_run(w):
    """--copies 建的 .venv：bin/python 是项目里的真文件，不是建环境的那个。"""
    w.venv(_cfg(home=w.tmp / "gone", executable=w.tmp / "gone" / "python3.13"))
    w.python(w.root / ".venv" / "bin" / "python", "3.13")
    assert w.find(w.root) == (0, FALLBACK)
    assert w.probed() == []


def test_a_venv_link_out_and_back_into_the_project_is_not_run(w):
    venv = w.venv(_cfg(home=w.tmp / "gone", executable=w.tmp / "gone" / "python3.13"))
    inner = w.python(venv / "real" / "python3", "3.13")
    hop = w.tmp / "outside" / "python3"
    hop.parent.mkdir()
    hop.symlink_to(inner)
    w.venv_links_to(hop)
    assert w.find(w.root) == (0, FALLBACK)
    assert w.probed() == []


def test_spaces_in_every_path_on_the_link_route(tmp_path):
    w = Env(tmp_path, project="My Projects/tiktok live translator")
    home = tmp_path / "Application Support" / "conda 3" / "bin"
    py3 = w.python(home / "python3", "3.14")
    w.venv(_cfg(home=home, executable=home / "python3.13"))
    w.venv_links_to(py3)
    assert w.find(w.root) == (0, _real(py3))


# ---- /usr/bin 的垫片 ----------------------------------------------------------------------

@pytest.mark.skipif(not os.path.exists("/usr/bin/python3"), reason="这台机器没有 /usr/bin/python3")
def test_usr_bin_shim_is_not_run_without_developer_tools(w):
    """pyvenv.cfg 指到 /usr/bin 时，没装开发者工具就碰它会弹「安装开发者工具」。
    假的 xcode-select 报一个没有 python3 的目录：/usr/bin/python3 不该被执行，于是落回兜底。"""
    w.devdir = w.tmp / "CommandLineTools"
    w.devdir.mkdir()
    version = "3.9.6"     # macOS 命令行工具的 python3；这里绝不执行垫片去问
    if sys.platform != "darwin":
        # Linux 上 /usr/bin/python3 是真的：记成它的版本，检查要是失效，这里会选中它而变红
        real = subprocess.run(["/usr/bin/python3", "-c", "import sys; print('%d.%d' % sys.version_info[:2])"],
                              capture_output=True, timeout=60)
        if real.returncode == 0:
            version = real.stdout.decode().strip() + ".0"
    w.venv(_cfg(home="/usr/bin", version=version, executable="/usr/bin/python3"))
    assert w.find(w.root) == (0, FALLBACK)


@pytest.mark.skipif(not os.path.exists("/usr/bin/python3"), reason="这台机器没有 /usr/bin/python3")
@pytest.mark.parametrize("route", ["executable", "venv-link"])
def test_links_to_the_usr_bin_shim_are_not_run_without_developer_tools(w, route):
    """链到垫片的路径本身不在 /usr/bin：看链接走到底的那个目录。"""
    w.devdir = w.tmp / "CommandLineTools"
    w.devdir.mkdir()
    alias = w.tmp / "py" / "bin" / "python3"
    alias.parent.mkdir(parents=True)
    alias.symlink_to("/usr/bin/python3")
    if route == "executable":
        version = "3.9.6"
        if sys.platform != "darwin":
            real = subprocess.run(["/usr/bin/python3", "-c", "import sys; print('%d.%d' % sys.version_info[:2])"],
                                  capture_output=True, timeout=60)
            if real.returncode == 0:
                version = real.stdout.decode().strip() + ".0"
        w.venv(_cfg(home=w.tmp / "gone", version=version, executable=alias))
    else:
        w.venv(_cfg(home=w.tmp / "gone", executable=w.tmp / "gone" / "python3.13"))
        w.venv_links_to(alias)
    assert w.find(w.root) == (0, FALLBACK)


# ---- 按安装位置找：3.15 起不挑（2026-12-24，onnxruntime 没有它的安装包）---------------------

PAGE_314 = "https://www.python.org/downloads/latest/python3.14/"


class Machine:
    """一台假电脑：真的 find_python.sh，只把三处安装位置换成临时目录；PATH 里只有它要用的系统命令和
    假的 open / osascript（记下参数，不弹框、不开浏览器）。假 Python 用测试进程自己的 Python 冒充版本、
    真跑探测代码，所以挑谁是脚本自己判断出来的。"""

    def __init__(self, tmp_path):
        self.root = tmp_path / "project"
        self.framework, self.brew, self.local, self.path, self.conda = (
            tmp_path / n for n in ("Versions", "brew", "local", "path", "conda"))
        for d in (self.root, self.framework, self.brew, self.local, self.path, self.conda):
            d.mkdir()
        text = FINDER.read_text(encoding="utf-8")
        for real, fake in (("/Library/Frameworks/Python.framework/Versions", self.framework),
                           ("/opt/homebrew/bin", self.brew), ("/usr/local/bin", self.local)):
            assert real in text
            text = text.replace(real, str(fake))
        self.finder = tmp_path / "find_python.sh"
        self.finder.write_text(text, encoding="utf-8")
        for name in ("ls", "grep", "sort", "readlink"):
            (self.path / name).symlink_to(shutil.which(name))
        self.calls_log = tmp_path / "calls.log"
        for name in ("open", "osascript"):
            fake = self.path / name
            fake.write_text('#!/bin/sh\nprintf "%s\\037" "${0##*/}" "$@" >> "$TLT_CALLS"\n', encoding="utf-8")
            fake.chmod(0o755)

    def python(self, path, version):
        path.parent.mkdir(parents=True, exist_ok=True)
        info = tuple(int(n) for n in version.split(".")) + (0, "final", 0)
        path.write_text("#!/bin/sh\nexec '{}' -I -S -c \"import sys; sys.version_info = {}; exec(sys.argv[1])\" "
                        "\"$2\"\n".format(sys.executable, repr(info).replace('"', "'")), encoding="utf-8")
        path.chmod(0o755)
        return path

    def org(self, version):
        """python.org 安装包装的那种。"""
        return self.python(self.framework / version / "bin" / "python3", version)

    def venv(self, cfg_text, link=None):
        bin_ = self.root / ".venv" / "bin"
        bin_.mkdir(parents=True)
        (self.root / ".venv" / "pyvenv.cfg").write_text(cfg_text, encoding="utf-8")
        if link is not None:
            (bin_ / "python").symlink_to(link)

    def find(self):
        """返回 (退出码, 挑中的路径, stderr)。"""
        env = {"PATH": "{}:{}".format(self.path, self.conda), "TLT_CALLS": str(self.calls_log)}
        proc = subprocess.run([BASH, "-c", '. "$1"; find_python "$2"', "bash", str(self.finder), str(self.root)],
                              env=env, capture_output=True, timeout=120)
        return proc.returncode, proc.stdout.decode("utf-8").rstrip("\n"), proc.stderr.decode("utf-8")

    def calls(self):
        return self.calls_log.read_text(encoding="utf-8").split("\037")[:-1] if self.calls_log.exists() else []


@pytest.fixture
def m(tmp_path):
    return Machine(tmp_path)


def test_without_a_315_the_newest_python_org_install_still_wins(m):
    m.org("3.12")
    newest = m.org("3.14")
    m.python(m.brew / "python3", "3.13")
    assert m.find() == (0, str(newest), "")


def test_a_315_from_python_org_is_passed_over_for_an_older_one(m):
    """python.org 的下载页默认给 3.15：以前「版本最新的优先」正好挑中它，组件装到一半失败。"""
    m.org("3.15")
    usable = m.org("3.13")
    assert m.find() == (0, str(usable), "")
    assert m.calls() == []


def test_homebrew_python3_is_315_but_python314_is_still_there(m):
    """Homebrew 的 python3 换成 3.15 以后，3.14 只剩 python3.14 这一个名字。"""
    m.python(m.brew / "python3", "3.15")
    usable = m.python(m.brew / "python3.14", "3.14")
    m.python(m.brew / "python3.12", "3.12")
    assert m.find() == (0, str(usable), "")


@pytest.mark.parametrize("name", ["python3", "python3.12"])
def test_a_usable_python_on_the_path_is_found_behind_a_315(m, name):
    m.org("3.15")
    usable = m.python(m.conda / name, "3.12")
    assert m.find() == (0, str(usable), "")


def test_only_315_says_install_314_and_hands_out_no_interpreter(m):
    """不返回解释器：返回了，启动器就会拿它去装组件，装到一半失败，还留下一个 3.15 的 .venv。"""
    m.org("3.15")
    m.python(m.brew / "python3", "3.16")
    code, chosen, said = m.find()
    assert (code, chosen) == (3, "")
    assert "需要安装 Python 3.14" in said and PAGE_314 in said and ".venv" not in said
    calls = m.calls()
    assert calls[:3] == ["open", PAGE_314, "osascript"]       # 双击 .app 时没有终端，靠对话框说
    dialog = calls[-1]
    assert "需要安装 Python 3.14" in dialog and "Install Python 3.14" in dialog and ".venv" not in dialog


def test_only_315_with_its_half_installed_venv_also_says_to_delete_it(m):
    """以前装到一半留下的 .venv 是 3.15 建的：装好 3.14 以后程序还会往它里面装，所以要先删。"""
    made_by = m.org("3.15")
    m.venv(_cfg(home=made_by.parent, version="3.15.3", executable=made_by), link=made_by)
    code, chosen, said = m.find()
    assert (code, chosen) == (3, "")
    assert "先删掉程序文件夹里的 .venv 文件夹" in said and "Python 3.15 建的" in said
    assert "先删掉程序文件夹里的 .venv 文件夹" in m.calls()[-1] and "delete the .venv folder" in m.calls()[-1]


def test_a_venv_made_by_315_does_not_pull_315_back_in(m):
    made_by = m.org("3.15")
    usable = m.org("3.14")
    m.venv(_cfg(home=made_by.parent, version="3.15.3", executable=made_by), link=made_by)
    assert m.find() == (0, str(usable), "")


def test_a_venv_whose_python3_became_315_is_rebuilt_with_a_usable_one(m):
    """.venv 链到的 python3 原地升到了 3.15（cfg 还记着 3.13）：拿 3.15 重建必定失败，改用 3.14。"""
    became = m.python(m.brew / "python3", "3.15")
    usable = m.org("3.14")
    m.venv(_cfg(home=m.brew, executable=m.brew / "python3.13"), link=became)
    assert m.find() == (0, str(usable), "")


@pytest.mark.parametrize("version", [None, "3.9"])
def test_no_python_or_only_an_old_one_is_still_plain_not_found(m, version):
    """返回 1，不说话：「需要先安装」那一句由启动器说。"""
    if version:
        m.org(version)
    assert m.find() == (1, "", "")
    assert m.calls() == []


# ---- 文件本身 -----------------------------------------------------------------------------

def test_the_finder_parses_in_system_bash():
    proc = subprocess.run([BASH, "-n", str(FINDER)], capture_output=True, timeout=30)
    assert proc.returncode == 0, proc.stderr.decode("utf-8", "replace")


def test_sourcing_the_finder_runs_nothing(w):
    proc = subprocess.run([BASH, "-c", '. "$1"', "bash", str(FINDER)], env=w.env(),
                          capture_output=True, timeout=30)
    assert (proc.returncode, proc.stdout, proc.stderr) == (0, b"", b"")


# ---- 版本下限（D14） --------------------------------------------------------------------------

_PROBE = re.compile(r"-c '([^']*sys\.version_info[^']*)'")


def _probes():
    return _PROBE.findall(FINDER.read_text(encoding="utf-8"))


def test_every_probe_in_the_finder_uses_the_310_floor():
    """探测只有一段代码（.venv 的解释器和按安装位置的候选都调 _tlt_probe_python），下限是 3.10，和
    app/bootstrap.MIN_PYTHON 同一个数。"""
    from app import bootstrap
    probes = _probes()
    assert len(probes) == 1
    floor = "(3, {})".format(bootstrap.MIN_PYTHON[1])
    for code in probes:
        assert floor in code and "(3, 9)" not in code, code


@pytest.mark.parametrize("fake, ok", [((3, 9, 18), False), ((3, 10, 0), True), ((3, 13, 5), True),
                                      ((3, 14, 11), True), ((3, 15, 0), False), ((3, 16, 0), False)],
                         ids=["3.9", "3.10", "3.13", "3.14", "3.15", "3.16"])
def test_the_probes_refuse_39_and_315_and_accept_what_is_between_when_really_run(fake, ok):
    """假解释器判断不了版本：把每一段探测代码拿出来，用测试进程自己的 Python 冒充这个版本真跑。"""
    for code in _probes():
        wrapper = "import sys; sys.version_info = {!r}\n".format(fake) + code
        proc = subprocess.run([sys.executable, "-c", wrapper], capture_output=True, timeout=60)
        assert (proc.returncode == 0) is ok, (code, proc.returncode, proc.stderr)


def test_start_bat_uses_the_same_floor():
    """Windows 的 Start.bat 不 source 这个文件，自己写着一段探测（上限见 tests/test_python_ceiling.py）。"""
    text = (ROOT / "Start.bat").read_text(encoding="utf-8")
    assert re.findall(r"v<\((\d+),(\d+)\)", text) == [("3", "10")]


def test_no_bash4_only_features():
    """macOS 的 /bin/bash 是 3.2：这些写法在那里是语法错误或行为不同。"""
    text = FINDER.read_text(encoding="utf-8")
    code = "\n".join(line.split("#", 1)[0] if line.lstrip().startswith("#") else line
                     for line in text.splitlines())
    for banned in ("declare -A", "local -A", "mapfile", "readarray", ",,}", "^^}", "${!", "&>>",
                   "|&", "coproc", "local -n", "declare -n"):
        assert banned not in code, banned


# ---- 两个启动器：把项目根传进来，并 exec 选中的那个 -----------------------------------------

def _launcher_project(w):
    """把真的两个启动器和真的 find_python.sh 放进临时项目；.venv 是项目外一个假 python 建的。"""
    macos = w.root / APP_DIR / "Contents" / "MacOS"
    macos.mkdir(parents=True)
    shutil.copy2(LAUNCHER, macos / LAUNCHER.name)
    shutil.copy2(START_COMMAND, w.root / START_COMMAND.name)
    (w.root / "tools").mkdir()
    shutil.copy2(FINDER, w.root / "tools" / FINDER.name)
    (w.root / "main.py").write_text("raise SystemExit('不该跑到这里')\n", encoding="utf-8")
    exe = w.python(w.tmp / "anaconda 3" / "bin" / "python3.13", "3.13")
    w.venv(_cfg(home=exe.parent, executable=exe))
    return exe


def _run(w, script, *args):
    # PATH 里只有假的 osascript / open 和真的 dirname、readlink：万一走到「找不到 Python」
    # 也不弹框（Finder 启动时 PATH 是 /usr/bin:/bin:/usr/sbin:/sbin，这两个都在 /usr/bin）
    launch_bin = w.tmp / "launch-bin"
    launch_bin.mkdir()
    for name in ("osascript", "open"):
        fake = launch_bin / name
        fake.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
        fake.chmod(0o755)
    for name in ("dirname", "readlink"):
        (launch_bin / name).symlink_to(shutil.which(name))
    env = {"PATH": str(launch_bin), "HOME": str(w.tmp), "TLT_PROBE_LOG": str(w.log)}
    proc = subprocess.run([BASH, str(script)] + list(args), env=env, cwd=str(w.tmp),
                          capture_output=True, timeout=60)
    lines = w.log.read_text(encoding="utf-8").splitlines() if w.log.exists() else []
    return proc, [line.split("\037") for line in lines]


def test_the_app_launcher_execs_the_venv_creator(w):
    exe = _launcher_project(w)
    proc, calls = _run(w, w.root / APP_DIR / "Contents" / "MacOS" / LAUNCHER.name)
    assert proc.returncode == 0, proc.stderr.decode("utf-8", "replace")
    assert calls[-1] == [str(exe), "main.py"]
    assert [c[0] for c in calls] == [str(exe), str(exe)]   # 探测一次、exec 一次


def test_start_command_execs_the_venv_creator_with_its_args(w):
    exe = _launcher_project(w)
    proc, calls = _run(w, w.root / START_COMMAND.name, "--demo", "two words")
    assert proc.returncode == 0, proc.stderr.decode("utf-8", "replace")
    assert calls[-1] == [str(exe), "main.py", "--demo", "two words"]


def test_the_app_launcher_follows_the_venv_link_after_an_in_place_upgrade(w):
    """建环境的 python3.13 没了、链到的 python3 已是 3.14：exec 链到的那个，不碰兜底的顺序
    （兜底在这里是真的 find_installed_python，会去探本机的 Python——它要是被调用，exec 的就
    不是假解释器，最后一条断言会红）。"""
    exe = _launcher_project(w)
    exe.unlink()
    py3 = w.python(exe.parent / "python3", "3.14")
    w.venv_links_to(py3)
    proc, calls = _run(w, w.root / APP_DIR / "Contents" / "MacOS" / LAUNCHER.name)
    assert proc.returncode == 0, proc.stderr.decode("utf-8", "replace")
    assert calls[-1] == [_real(py3), "main.py"]


def test_both_launchers_pass_the_project_root():
    # 数的是 find_python 这个函数的调用（后面跟空白）：两个启动器在载入之前都会先打开一次
    # tools/find_python.sh 看读不读得到（tccfix），那一行带着文件名和 $(，但不是调用
    call = re.compile(r"\bfind_python\s")
    for script in (LAUNCHER, START_COMMAND):
        text = script.read_text(encoding="utf-8")
        calls = [line.strip() for line in text.splitlines() if call.search(line) and "$(" in line]
        assert len(calls) == 1, (script.name, calls)
        assert calls[0].startswith('PY="$(find_python "$'), (script.name, calls[0])


# ---- Start.command：崩了自己起来的看护（app/supervisor.py）-----------------------------------

def _supervised_project(w):
    exe = _launcher_project(w)
    (w.root / "app").mkdir()
    (w.root / "app" / "supervisor.py").write_text("X = 1\n", encoding="utf-8")
    return exe


def test_start_command_goes_through_the_supervisor_when_everything_allows_it(w):
    exe = _supervised_project(w)
    proc, calls = _run(w, w.root / START_COMMAND.name, "--browser")
    assert proc.returncode == 0, proc.stderr.decode("utf-8", "replace")
    assert calls[-1] == [str(exe), "-m", "app.supervisor", "--", str(exe), "main.py", "--browser"]
    # 语法探测那一次 -I -c 调用也被假 python 记下了
    assert any(c[1:2] == ["-I"] and c[2:3] == ["-c"] for c in calls[:-1])


def test_start_command_without_arguments_is_supervised(w):
    exe = _supervised_project(w)
    proc, calls = _run(w, w.root / START_COMMAND.name)
    assert calls[-1] == [str(exe), "-m", "app.supervisor", "--", str(exe), "main.py"]


@pytest.mark.parametrize("args", [("--demo",), ("--doctor",), ("-h",), ("--help",),
                                  ("https://example.invalid/@x/live",), ("http://example.invalid/a.flv",),
                                  ("--browser", "--demo")])
def test_start_command_execs_the_original_command_for_these_arguments(w, args):
    exe = _supervised_project(w)
    proc, calls = _run(w, w.root / START_COMMAND.name, *args)
    assert proc.returncode == 0, proc.stderr.decode("utf-8", "replace")
    assert calls[-1] == [str(exe), "main.py"] + list(args)
    assert not any("app.supervisor" in " ".join(c) for c in calls)


def test_start_command_execs_the_original_command_without_the_supervisor_file(w):
    exe = _launcher_project(w)
    proc, calls = _run(w, w.root / START_COMMAND.name)
    assert calls[-1] == [str(exe), "main.py"]


def test_start_command_execs_the_original_command_with_the_marker_file(w):
    exe = _supervised_project(w)
    (w.root / ".no-supervise").write_text("", encoding="utf-8")
    proc, calls = _run(w, w.root / START_COMMAND.name)
    assert calls[-1] == [str(exe), "main.py"]


def test_start_command_execs_the_original_command_with_the_env_switch(w, monkeypatch):
    exe = _supervised_project(w)
    script = w.root / START_COMMAND.name
    launch_bin = w.tmp / "launch-bin-env"
    launch_bin.mkdir()
    for name in ("dirname", "readlink"):
        (launch_bin / name).symlink_to(shutil.which(name))
    env = {"PATH": str(launch_bin), "HOME": str(w.tmp), "TLT_PROBE_LOG": str(w.log), "TLT_SUPERVISE": "0"}
    proc = subprocess.run([BASH, str(script)], env=env, cwd=str(w.tmp), capture_output=True, timeout=60)
    assert proc.returncode == 0, proc.stderr.decode("utf-8", "replace")
    calls = [line.split("\037") for line in w.log.read_text(encoding="utf-8").splitlines()]
    assert calls[-1] == [str(exe), "main.py"]


def test_start_command_does_not_use_the_supervisor_when_it_does_not_parse(w):
    """看护文件不完整（语法探测失败）：不让它挡住启动。假解释器对 -I 探测返回 1。"""
    exe = _supervised_project(w)
    exe.write_text("#!/bin/sh\n" + _LOG_SELF + 'case "$1" in -I) exit 1;; esac\necho 3.13\nexit 0\n',
                   encoding="utf-8")
    proc, calls = _run(w, w.root / START_COMMAND.name)
    assert calls[-1] == [str(exe), "main.py"]
