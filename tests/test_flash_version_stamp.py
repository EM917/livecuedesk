"""闪购页面脚本的两处版本号 = 仓库根目录 VERSION（tools/stamp_flash_version.py）。

第 1 条读真仓库、只读，钉住「相等」；其余都在 tmp_path 里拷的假仓库上做，不碰真文件。
"""
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
TOOL = ROOT / "tools" / "stamp_flash_version.py"
REL = "flash/tiktok-flash-sale-autoroll.user.js"

FAKE_JS = (
    "// ==UserScript==\n"
    "// @name         假页面脚本\n"
    "// @version      {v}\n"
    "// ==/UserScript==\n"
    "(function () {{\n"
    "  'use strict';\n"
    "  const VERSION = '{v}';\n"
    "  const OTHER = '{v}-not-this';   // 别的字符串里带号不许动\n"
    "  console.log(VERSION, OTHER);\n"
    "}})();\n"
)


def clean_git_env():
    """起 git 用的环境：去掉从 git 钩子里带下来的 GIT_DIR 等，免得写进真仓库。"""
    env = {k: v for k, v in os.environ.items() if k not in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE")}
    env.update(GIT_CONFIG_GLOBAL="/dev/null", GIT_CONFIG_SYSTEM="/dev/null",
               GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.com",
               GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@example.com")
    return env


def run(root, *args):
    p = subprocess.run([sys.executable, "-I", str(TOOL), "--root", str(root), *args],
                       capture_output=True, text=True, timeout=60, env=clean_git_env())
    return p.returncode, p.stdout, p.stderr


def make_repo(tmp_path, version="0.24.0", js_version="0.11.8", js=None):
    (tmp_path / "flash").mkdir(parents=True, exist_ok=True)
    (tmp_path / "VERSION").write_text(version + "\n", encoding="utf-8")
    (tmp_path / REL).write_bytes((js if js is not None else FAKE_JS.format(v=js_version)).encode("utf-8"))
    return tmp_path


def js_bytes(root):
    return (Path(root) / REL).read_bytes()


def test_real_repo_versions_equal_VERSION():
    """钉住：真仓库里页面脚本两处 = VERSION。"""
    code, out, err = run(ROOT, "--check")
    assert code == 0, (out, err)
    assert out.startswith("ok ")


def test_stamp_changes_only_the_two_numbers(tmp_path):
    root = make_repo(tmp_path)
    before = js_bytes(root).decode("utf-8")
    code, out, _ = run(root)
    assert code == 0 and out.strip() == "stamped 0.11.8 -> 0.24.0"
    after = js_bytes(root).decode("utf-8")
    expect = before.replace("// @version      0.11.8", "// @version      0.24.0") \
                   .replace("const VERSION = '0.11.8';", "const VERSION = '0.24.0';")
    assert after == expect
    assert "// @version      0.24.0\n" in after            # 对齐空格还在
    assert "'0.11.8-not-this'" in after                     # 别处的字符串没动
    assert run(root, "--check")[0] == 0
    assert not [p for p in (root / "flash").iterdir() if p.name != Path(REL).name]   # 没留临时文件


def test_check_mismatch_exit_1(tmp_path):
    root = make_repo(tmp_path)
    before = js_bytes(root)
    code, out, _ = run(root, "--check")
    assert code == 1 and "0.11.8" in out and "0.24.0" in out
    assert js_bytes(root) == before


def test_check_when_only_one_spot_differs(tmp_path):
    root = make_repo(tmp_path, version="0.24.0", js_version="0.24.0")
    p = root / REL
    p.write_text(p.read_text(encoding="utf-8").replace("const VERSION = '0.24.0';", "const VERSION = '0.23.0';"),
                 encoding="utf-8")
    assert run(root, "--check")[0] == 1
    # 反过来：只有 @version 一处不等
    p.write_text(FAKE_JS.format(v="0.24.0").replace("// @version      0.24.0", "// @version      0.23.0"),
                 encoding="utf-8")
    assert run(root, "--check")[0] == 1


def test_refuse_to_go_down(tmp_path):
    root = make_repo(tmp_path, version="0.11.0", js_version="0.11.8")
    before = js_bytes(root)
    code, _, err = run(root)
    assert code == 2 and err
    assert js_bytes(root) == before


def test_refuse_below_0_10_0(tmp_path):
    root = make_repo(tmp_path, version="0.9.9", js_version="0.9.0")
    before = js_bytes(root)
    assert run(root)[0] == 2
    assert js_bytes(root) == before


def test_two_const_lines_exit_2(tmp_path):
    js = FAKE_JS.format(v="0.11.8") + "  const VERSION = '0.11.8';\n"
    root = make_repo(tmp_path, js=js)
    before = js_bytes(root)
    code, _, err = run(root)
    assert code == 2 and "2" in err
    assert js_bytes(root) == before
    assert run(root, "--check")[0] == 2


def test_zero_header_lines_exit_2(tmp_path):
    js = FAKE_JS.format(v="0.11.8").replace("// @version      0.11.8\n", "")
    root = make_repo(tmp_path, js=js)
    before = js_bytes(root)
    assert run(root)[0] == 2
    assert js_bytes(root) == before


@pytest.mark.parametrize("bad", ["0.24", "v0.24.0", "0.24.0.1", "abc", "", "0.24.x"])
def test_bad_VERSION_exit_2(tmp_path, bad):
    root = make_repo(tmp_path)
    (root / "VERSION").write_text(bad + "\n", encoding="utf-8")
    before = js_bytes(root)
    assert run(root)[0] == 2
    assert run(root, "--check")[0] == 2
    assert js_bytes(root) == before


def test_missing_files_exit_2(tmp_path):
    assert run(tmp_path, "--check")[0] == 2
    assert run(tmp_path)[0] == 2


def test_same_version_does_not_write(tmp_path):
    root = make_repo(tmp_path, version="0.24.0", js_version="0.24.0")
    p = root / REL
    os.utime(p, (1_000_000_000, 1_000_000_000))
    before = js_bytes(root)
    code, out, _ = run(root)
    assert code == 0 and out.strip() == "already 0.24.0"
    assert js_bytes(root) == before
    assert p.stat().st_mtime == 1_000_000_000


def git(root, *args):
    env = clean_git_env()
    subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True, env=env, timeout=60)


def test_git_ref_reads_the_ref_not_the_worktree(tmp_path):
    root = make_repo(tmp_path, version="0.24.0", js_version="0.24.0")
    git(root, "init", "-q")
    git(root, "-c", "core.hooksPath=/dev/null", "add", "VERSION", REL)
    git(root, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "a")
    git(root, "tag", "a")
    # b：两处不等于 VERSION
    make_repo(root, version="0.24.0", js_version="0.11.8")
    git(root, "-c", "core.hooksPath=/dev/null", "add", "VERSION", REL)
    git(root, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "b")
    git(root, "tag", "b")
    # 工作区改成相反的样子：现在工作区 = 对的，标签 b = 不对；标签 a 对
    make_repo(root, version="0.24.0", js_version="0.24.0")
    assert run(root, "--check")[0] == 0
    assert run(root, "--check", "--git-ref", "a")[0] == 0
    assert run(root, "--check", "--git-ref", "b")[0] == 1
    assert run(root, "--check", "--git-ref", "no-such-tag")[0] == 2
    before = js_bytes(root)
    assert run(root, "--git-ref", "b")[0] == 2          # 不带 --check 的 --git-ref 不许盖
    assert js_bytes(root) == before
    # 反过来：工作区不对，标签 a 仍然对
    make_repo(root, version="0.24.0", js_version="0.11.8")
    assert run(root, "--check")[0] == 1
    assert run(root, "--check", "--git-ref", "a")[0] == 0
