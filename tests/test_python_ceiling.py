"""能用的 Python 是 3.10 到 3.14：四个安装入口（tools/find_python.sh、Start.bat、setup.sh、setup.ps1）说同一个数。

2026-12-24：python.org 的下载页默认给 3.15，语音识别要的 onnxruntime 没有它的安装包，也没有源码包。以前几个入口
只查下限、优先挑最新的，只装了 3.15 的人会装到一半才失败。find_python.sh 自己怎么挑，在 tests/test_find_python.py。

不真的装任何东西：探测代码用测试进程自己的 Python 冒充版本真跑；setup.sh 只跑「[1/5] 检查 Python」那一段；
Start.bat 在 Windows 上原样跑，程序换成一个只记下自己被跑过的假的，不打开浏览器。"""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
ENTRIES = ("tools/find_python.sh", "Start.bat", "setup.sh", "setup.ps1")
PAGE_314 = "https://www.python.org/downloads/latest/python3.14/"
BASH = "/bin/bash"
# 探测代码：引号里从 import sys 到行尾那个引号（Start.bat 写在 set "TLT_PROBE=…" 里）
_PROBE = re.compile(r"""(import sys; [^"'\n]*version_info(?:[^'\n]*?else 0\)))""")


def _read(name):
    return (ROOT / name).read_bytes().decode("utf-8").replace("\r\n", "\n")


# ---- 四处同一个数 --------------------------------------------------------------------------

@pytest.mark.parametrize("name", ENTRIES)
def test_every_entry_has_one_probe_with_the_same_range(name):
    probes = _PROBE.findall(_read(name))
    assert len(probes) == 1, probes
    for version, code in (((3, 9, 18), 1), ((3, 10, 0), 0), ((3, 14, 11), 0), ((3, 15, 0), 3), ((3, 16, 1), 3)):
        proc = subprocess.run([sys.executable, "-c", "import sys; sys.version_info = {!r}\n".format(version)
                               + probes[0]], capture_output=True, timeout=60)
        assert proc.returncode == code, (name, version, proc.stderr)


def test_the_ceiling_is_the_one_the_locked_versions_cover():
    """constraints.txt 锁的版本到 3.14 为止（python_version < "3.15"）。那边往上提时，四个入口跟着提。"""
    assert set(re.findall(r'python_version < "([\d.]+)"', _read("constraints.txt"))) == {"3.15"}
    # find_python.sh 里认「.venv 是 3.15 建的」那一处也是同一个数
    assert re.findall(r"-ge (\d+) \]", _read("tools/find_python.sh")) == ["15"]


@pytest.mark.parametrize("name", ENTRIES)
def test_every_entry_sends_people_to_the_314_page(name):
    """默认的下载页给的是 3.15，照着装还是用不了。"""
    links = re.findall(r"https://www\.python\.org/downloads/[\w./-]*", _read(name))
    assert links and set(links) == {PAGE_314}


# ---- setup.sh：检查 Python 那一段原样跑 ----------------------------------------------------

needs_bash = pytest.mark.skipif(sys.platform == "win32" or not os.path.exists(BASH),
                                reason="setup.sh 只在 macOS / Linux 上用")


def _check_python(tmp_path, versions):
    """versions：PATH 上的名字 → 冒充的版本。返回 (退出码, 输出)。"""
    bin_ = tmp_path / "bin"
    bin_.mkdir()
    for name, version in versions.items():
        info = tuple(int(n) for n in version.split("."))
        fake = bin_ / name
        fake.write_text("#!/bin/sh\n[ \"$1\" != --version ] || {{ echo 'Python {}'; exit 0; }}\n"
                        "exec '{}' -I -S -c 'import sys; sys.version_info = {}; exec(sys.argv[1])' \"$2\"\n"
                        .format(version, sys.executable, info), encoding="utf-8")
        fake.chmod(0o755)
    text = _read("setup.sh")
    block = text[text.index('echo "==> [1/5]'):text.index('echo "==> [2/5]')]
    proc = subprocess.run([BASH, "-c", "set -e\n" + block + '\necho "PY=$PY"\n'], env={"PATH": str(bin_)},
                          capture_output=True, timeout=120)
    assert proc.stderr == b"", proc.stderr.decode("utf-8", "replace")
    return proc.returncode, proc.stdout.decode("utf-8")


@needs_bash
def test_setup_sh_keeps_using_python3_when_it_is_usable(tmp_path):
    code, out = _check_python(tmp_path, {"python3": "3.12.4", "python3.14": "3.14.11"})
    assert code == 0 and out.endswith("PY={}/python3\n".format(tmp_path / "bin")) and "跳过" not in out


@needs_bash
@pytest.mark.parametrize("version", ["3.15.3", "3.9.6"])
def test_setup_sh_looks_past_an_unusable_python3(tmp_path, version):
    code, out = _check_python(tmp_path, {"python3": version, "python3.13": "3.13.5"})
    assert code == 0 and out.endswith("PY={}/python3.13\n".format(tmp_path / "bin"))
    assert "Python {}）".format(version) in out          # 说清楚跳过了哪一个


@needs_bash
@pytest.mark.parametrize("versions", [{"python3": "3.15.3"}, {}], ids=["only-3.15", "none"])
def test_setup_sh_stops_before_installing_and_says_which_python(tmp_path, versions):
    code, out = _check_python(tmp_path, versions)
    assert code == 1 and "请装 Python 3.14" in out and PAGE_314 in out and "PY=" not in out


# ---- 装完之后的说明：和默认的翻译模型一致 --------------------------------------------------

@pytest.mark.parametrize("name", ["setup.sh", "setup.ps1"])
def test_the_setup_scripts_do_not_ask_for_a_model_by_hand(name):
    """以前叫人 ollama pull translategemma:4b，而默认用的是 Hy-MT2，程序启动后自己会下；也不和谷歌比质量。"""
    text = _read(name)
    assert "ollama pull" not in text and "translategemma" not in text and "质量" not in text


def test_setup_sh_says_the_app_downloads_the_translation_model():
    assert "（可选）本地翻译：装好 Ollama 并打开一次，程序启动后会自动下载翻译模型。" in _read("setup.sh")


# ---- Start.bat：在 Windows 上原样跑 --------------------------------------------------------

needs_windows = pytest.mark.skipif(sys.platform != "win32", reason="Start.bat 要 cmd.exe 才能跑")


def _start_bat(tmp_path, version_expr="sys.version_info"):
    """跑 Start.bat 的副本。只改两处：探测看到的版本换成 version_expr；打开浏览器那一行去掉。
    返回 (退出码, 输出, 假程序被跑时记下的 [解释器的 sys.prefix, 参数…] 或 None)。"""
    text = _read("Start.bat")
    for old, new in (("v=sys.version_info;", "v={};".format(version_expr)), ("\nstart https", "\nREM start https")):
        assert text.count(old) == 1, old
        text = text.replace(old, new)
    (tmp_path / "Start.bat").write_bytes(text.replace("\n", "\r\n").encode("utf-8"))
    (tmp_path / "main.py").write_text("import json, sys\njson.dump([sys.prefix] + sys.argv[1:], open('ran.json', 'w'))\n",
                                      encoding="utf-8")
    env = dict(os.environ, PATH=os.path.dirname(sys.executable) + os.pathsep + os.environ["PATH"])
    proc = subprocess.run(["cmd", "/d", "/c", "Start.bat", "--demo"], cwd=str(tmp_path), env=env,
                          stdin=subprocess.DEVNULL, capture_output=True, timeout=300)
    ran = tmp_path / "ran.json"
    if not ran.exists():
        return proc.returncode, proc.stdout, None
    return proc.returncode, proc.stdout, json.loads(ran.read_text())


@needs_windows
def test_start_bat_runs_the_program_with_a_usable_python(tmp_path):
    code, out, ran = _start_bat(tmp_path)
    assert code == 0 and ran is not None and ran[1:] == ["--demo"], out


@needs_windows
def test_start_bat_with_only_315_stops_and_says_install_314(tmp_path):
    code, out, ran = _start_bat(tmp_path, "(3,15,3)")
    assert code == 1 and ran is None, out
    # 只比 ASCII：没有控制台时 chcp 可能不生效，中文按什么编码写出来说不准
    assert b"3.15" in out and PAGE_314.encode() in out and b".venv" not in out


@needs_windows
def test_start_bat_with_no_usable_python_at_all_also_points_to_314(tmp_path):
    code, out, ran = _start_bat(tmp_path, "(3,9,6)")
    assert code == 1 and ran is None and PAGE_314.encode() in out and b"3.15" not in out


@needs_windows
def test_start_bat_still_opens_an_installed_venv_when_only_315_is_around(tmp_path):
    """建 .venv 的 Python 不在 py 列表和 PATH 里：装好的程序照样能开，不因为多了 3.15 就拦下。"""
    subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(tmp_path / ".venv")], check=True, timeout=120)
    code, out, ran = _start_bat(tmp_path, "((3,13,0) if '.venv' in sys.prefix else (3,15,3))")
    assert code == 0 and ran is not None and ".venv" in ran[0], out


def test_start_bat_asks_the_py_launcher_for_every_usable_version():
    """py -3 只给最新的那个：装了 3.15 时要按版本号逐个问，才找得到旁边的 3.13、3.14。"""
    versions = re.search(r"for %%v in \(([^)]*)\)", _read("Start.bat")).group(1).split()
    assert set(versions) == {"3", "3.14", "3.13", "3.12", "3.11", "3.10"}
