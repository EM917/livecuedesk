"""tools/prepush_realnames.py：推送前扫真名的钩子。

用真的 git：临时目录里一个当「GitHub」的裸仓库和一份克隆，名单是虚构的（zorbaflux、
Acme Fictional Shop、虚构小铺都是编的，不是任何真实主播、品牌或店铺）。git 的全局、系统配置
隔开，签名、钩子、autocrlf 不会混进来。不连网。"""
import io
import os
import select
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

try:                                    # Windows 没有 pty，用到它的用例同时是 sh_only
    import pty
except ImportError:
    pty = None

from tools import prepush_realnames as pr

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "tools" / "prepush_realnames.py"
ZERO = "0" * 40
PUBLIC_URL = "https://github.com/EM917/tiktok-live-translator.git"
PRIVATE_URL = "https://github.com/someone/example-repo-private.git"
NAMES = "# 虚构名单\n\nZorbaflux\nacme fictional shop\n虚构小铺\nx\n"

sh_only = pytest.mark.skipif(sys.platform == "win32",
                             reason="钩子走 sh；逻辑由上面直接喂 stdin 的用例在各平台覆盖")

pytestmark = pytest.mark.skipif(shutil.which("git") is None, reason="需要 git")


def _git(cwd, *args):
    r = subprocess.run(["git", *args], cwd=str(cwd), capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    assert r.returncode == 0, (args, r.stdout, r.stderr)
    return r.stdout.strip()


def _commit(repo, rel, text, message="change"):
    path = repo / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    _git(repo, "add", "-A")
    _git(repo, "commit", "-q", "-m", message)
    return _git(repo, "rev-parse", "HEAD")


@pytest.fixture
def world(monkeypatch, tmp_path):
    """origin（裸仓库，main 上已有一个提交）+ dev（克隆，当前目录）+ 虚构名单。"""
    empty = tmp_path / "gitconfig"
    empty.write_text("", encoding="utf-8")
    for key, value in {"GIT_CONFIG_GLOBAL": str(empty), "GIT_CONFIG_NOSYSTEM": "1",
                       "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
                       "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}.items():
        monkeypatch.setenv(key, value)
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", pr.ENV_VAR):
        monkeypatch.delenv(key, raising=False)
    # 路径以 EM917/tiktok-live-translator.git 结尾：脚本按地址认公开仓库，本地裸仓库借这个名字冒充
    origin, dev = tmp_path / "EM917" / "tiktok-live-translator.git", tmp_path / "dev"
    _git(tmp_path, "init", "-q", "--bare", "-b", "main", str(origin))
    # 克隆用正斜杠的写法：git 把给的本地路径原样记成远端地址，Windows 的反斜杠写法过不了
    # PUBLIC_REMOTE 按「/em917/」认公开仓库的正则，origin 就不算公开、main 上的提交被多扫一遍
    _git(tmp_path, "clone", "-q", origin.as_posix(), str(dev))
    _commit(dev, "README.md", "hello\n", "start")
    _git(dev, "push", "-q", "origin", "main")
    names = tmp_path / "names.txt"
    names.write_text(NAMES, encoding="utf-8")
    monkeypatch.chdir(dev)
    return {"dev": dev, "origin": origin, "names": names}


def _hook(world, *updates, names=True, url=PUBLIC_URL):
    """像 git 那样调钩子：参数是远端名和地址，stdin 是 ref 更新。返回 (退出码, 输出)。
    默认当作往公开仓库推（地址只用来判断松紧，不联网；提交都在本地临时仓库里）。"""
    argv = ["origin", url]
    if names:
        argv += ["--names", str(world["names"])]
    stdin = io.StringIO("".join("{} {} {} {}\n".format(*u) for u in updates))
    err = io.StringIO()
    old, sys.stderr = sys.stderr, err
    try:
        code = pr.main(argv, stdin=stdin)
    finally:
        sys.stderr = old
    return code, err.getvalue()


def _new_branch(world, branch="feature"):
    sha = _git(world["dev"], "rev-parse", "HEAD")
    return ("refs/heads/" + branch, sha, "refs/heads/" + branch, ZERO)


def _no_plain_names(out):
    folded = out.casefold()
    for name in ("zorbaflux", "acme fictional shop", "虚构小铺"):
        assert name not in folded, "输出里出现了名单原文"


# ---- 名单与打码 --------------------------------------------------------------------------------

def test_load_names_skips_comments_blanks_short_entries_and_folds_case(tmp_path):
    p = tmp_path / "n.txt"
    p.write_text("﻿# 注释\n\nZorbaflux\nzorbaflux\n  Acme Fictional Shop  \nx\n", encoding="utf-8")
    assert pr.load_names(str(p)) == ["zorbaflux", "acme fictional shop"]
    assert pr.load_names(str(tmp_path / "missing.txt")) is None


def test_mask_text_hides_the_whole_word():
    names = ["zorbaflux", "zorba"]
    assert pr.mask_text("profiles/ZorbaFlux.txt", names) == "profiles/<*>.txt"


def test_separators_inside_a_name_are_interchangeable():
    """名单写空格或连字符，代码里的标识符、文件名写下划线、点或连在一起，照样命中。"""
    names = ["acme fictional shop"]
    for text in ("ACME_FICTIONAL_SHOP = 1", "acme-fictional-shop", "class AcmeFictionalShop:",
                 "acme.fictional shop"):
        assert pr.find_names(text, names) == names, text
    assert pr.find_names("acme fictional", names) == []
    assert pr.mask_text("profiles/Acme_Fictional_Shop.txt", names) == "profiles/<*>.txt"
    # 名单里连着两个分隔符、或者两头带分隔符的条目，原样和换了写法的都认
    assert pr.find_names("zorba._flux", ["zorba._flux"]) == ["zorba._flux"]
    assert pr.find_names("@ZorbaFlux", ["zorba._flux"]) == ["zorba._flux"]
    assert pr.find_names("by zorbaflux today", [".zorbaflux_"]) == [".zorbaflux_"]


def test_spellings_of_one_name_collapse_and_one_spot_counts_once(tmp_path):
    p = tmp_path / "n.txt"
    p.write_text("Acme-Fictional-Shop\nacme fictional shop\n.zorbaflux\nzorbaflux\nzorba\n--\n",
                 encoding="utf-8")
    names = pr.load_names(str(p))
    assert names == ["acme-fictional-shop", ".zorbaflux", "zorba"]       # 打码照名单原样：.10
    assert pr.find_names("zorbaflux sells at AcmeFictionalShop", names) == [
        "acme-fictional-shop", ".zorbaflux"]
    assert pr.find_names("zorba alone", names) == ["zorba"]
    assert pr.find_names("anything", ["--"]) == []


def test_combined_diff_only_flags_lines_the_merge_itself_wrote():
    patch = ("diff --cc f.txt\nindex a,b..c\n--- a/f.txt\n+++ b/f.txt\n"
             "@@@ -4,0 -3,1 +4,2 @@@\n+ zorbaflux from one side\n++zorbaflux written in the merge\n")
    assert pr.scan_patch(patch, ["zorbaflux"]) == [("f.txt", 5, "zorbaflux")]


def test_header_lines_inside_a_hunk_are_content():
    """新增的一行正好以 "++ " 开头时，diff 里是 "+++ ..."：那是内容，不是文件头。"""
    patch = ("diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n@@ -1,0 +1,2 @@\n"
             "+first\n+++ zorbaflux\n")
    assert pr.scan_patch(patch, ["zorbaflux"]) == [("f.txt", 2, "zorbaflux")]


def test_quoted_paths_are_unquoted():
    assert pr._unquote('"b/tab\\tname \\"q\\".txt"') == 'b/tab\tname "q".txt'
    assert pr._unquote('"b/\\344\\275\\240.txt"') == "b/你.txt"
    assert pr._unquote("b/plain name.txt") == "b/plain name.txt"


# ---- 当钩子跑 ----------------------------------------------------------------------------------

def test_name_in_added_line_message_and_path_blocks_the_push(world):
    dev = world["dev"]
    _commit(dev, "tests/fixture.py", "HOST = 'ZorbaFlux'\n")
    _commit(dev, "docs/x.md", "nothing here\n", "Mention acme fictional shop in the docs")
    _commit(dev, "profiles/zorbaflux.txt", "chile => 辣椒\n")
    _commit(dev, "notes.md", "第一行\n来自虚构小铺的货\n")
    _commit(dev, "app/shops.py", "\nACME_FICTIONAL_SHOP = 3\n")
    code, out = _hook(world, _new_branch(world))
    assert code == 1
    assert "第 1 个提交" in out and "文件 tests/fixture.py  命中 1 处" in out
    assert "第 2 个提交" in out and "提交说明  命中 1 处" in out
    assert "新文件路径 profiles/<*>.txt  命中 1 处" in out
    assert "文件 notes.md  命中 1 处" in out
    assert "文件 app/shops.py  命中 1 处" in out
    assert "命中 5 处，这次不推" in out
    _no_plain_names(out)
    for frag in ("z9", "a19", "虚4", "zorba", "虚构"):
        assert frag not in out.casefold(), "输出里不该有命中词的任何片段：" + frag


def test_several_hits_in_one_file_are_counted_together(world):
    _commit(world["dev"], "f.py", "A = 'zorbaflux'\nB = 1\nC = 'ZORBAFLUX'\n")
    code, out = _hook(world, _new_branch(world))
    assert code == 1 and "文件 f.py  命中 2 处" in out, out


def test_clean_push_passes(world):
    _commit(world["dev"], "app.py", "print('hola')\n")
    code, out = _hook(world, _new_branch(world))
    assert code == 0
    assert "1 个提交，没有命中" in out


def test_public_push_without_a_list_is_refused(world, monkeypatch):
    """没设名单、名单文件不存在、名单为空：往公开仓库推一律拒绝，说明里中英成对。"""
    _commit(world["dev"], "fixture.py", "HOST = 'zorbaflux'\n")
    code, out = _hook(world, _new_branch(world), names=False)
    assert code == 3 and "拒绝推送" in out and "Push refused" in out and "没设 TLT_REALNAMES" in out
    monkeypatch.setenv(pr.ENV_VAR, str(world["names"].parent / "nope.txt"))
    code, out = _hook(world, _new_branch(world), names=False)
    assert code == 3 and "不存在" in out and "does not exist" in out
    empty = world["names"].parent / "empty.txt"
    empty.write_text("# 只有注释\n", encoding="utf-8")
    monkeypatch.setenv(pr.ENV_VAR, str(empty))
    code, out = _hook(world, _new_branch(world), names=False)
    assert code == 3 and "是空的" in out and "is empty" in out


def test_ssh_and_slash_variants_of_the_public_url_count_as_public():
    for url in (PUBLIC_URL, "https://github.com/EM917/tiktok-live-translator",
                "git@github.com:EM917/tiktok-live-translator.git",
                "https://github.com/em917/Tiktok-Live-Translator.git/", ""):
        assert pr.is_public_remote(url), url
    for url in (PRIVATE_URL, "/some/local/backup.git", "https://github.com/someone/else.git"):
        assert not pr.is_public_remote(url), url


def test_private_remote_passes_with_a_note_even_without_a_list_or_with_a_name(world):
    _commit(world["dev"], "fixture.py", "HOST = 'zorbaflux'\n")
    for names in (False, True):
        code, out = _hook(world, _new_branch(world), names=names, url=PRIVATE_URL)
        assert code == 0 and "不是公开仓库" in out and "not scanned" in out, out


def _hook_with_confirm(world, confirm, *updates, names=True):
    """同 _hook，但把「终端确认」换成假的（进程内测不了真终端；真终端的路径见后面的 pty 测试）。"""
    argv = ["origin", PUBLIC_URL] + (["--names", str(world["names"])] if names else [])
    stdin = io.StringIO("".join("{} {} {} {}\n".format(*u) for u in updates))
    err = io.StringIO()
    old, sys.stderr = sys.stderr, err
    try:
        code = pr.main(argv, stdin=stdin, confirm=confirm)
    finally:
        sys.stderr = old
    return code, err.getvalue()


def test_escape_hatch_needs_the_exact_value_a_terminal_and_only_applies_to_that_run(world, monkeypatch):
    _commit(world["dev"], "fixture.py", "HOST = 'zorbaflux'\n")
    yes, no = (lambda: (True, "")), (lambda: (False, "no tty"))
    monkeypatch.setenv(pr.SKIP_VAR, "yes")
    assert _hook(world, _new_branch(world), names=False)[0] == 3
    assert _hook(world, _new_branch(world))[0] == 1
    monkeypatch.setenv(pr.SKIP_VAR, pr.SKIP_VALUE)
    code, out = _hook_with_confirm(world, yes, _new_branch(world), names=False)
    assert code == 0 and "只这一次" in out and "this push only" in out
    # 值对了但终端确认没过：按没写处理，照旧要名单 / 照旧扫
    code, out = _hook_with_confirm(world, no, _new_branch(world), names=False)
    assert code == 3 and "no tty" in out
    assert _hook_with_confirm(world, no, _new_branch(world))[0] == 1
    monkeypatch.delenv(pr.SKIP_VAR)
    assert _hook_with_confirm(world, yes, _new_branch(world), names=False)[0] == 3


def _pty_run(argv, env, stdin_text, answer, cwd):
    """在一个真的伪终端里跑命令（它有控制终端 /dev/tty），标准输入换成管道传 ref 行，像 git 钩子那样。
    看到提示就把 answer 敲进去（None 就不敲）。返回 (退出码, 终端上的全部输出)。"""
    pid, fd = pty.fork()
    if pid == 0:
        try:
            os.chdir(str(cwd))
            os.execvpe("/bin/sh", ["/bin/sh", "-c", 'printf "%s" "$TLT_TEST_STDIN" | "$@"', "sh"] + list(argv),
                       {**env, "TLT_TEST_STDIN": stdin_text})
        finally:
            os._exit(127)
    out, sent = b"", answer is None
    while True:
        ready, _, _ = select.select([fd], [], [], 20)
        if not ready:
            break
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            break
        if not chunk:
            break
        out += chunk
        if not sent and pr.CONFIRM_WORD.encode() in out:
            os.write(fd, (answer + "\n").encode())
            sent = True
    _, status = os.waitpid(pid, 0)
    os.close(fd)
    return os.waitstatus_to_exitcode(status), out.decode("utf-8", "replace")


def _script_env(world, **extra):
    env = {k: v for k, v in os.environ.items() if k != pr.ENV_VAR}
    env.pop(pr.SKIP_VAR, None)
    env.update(extra)
    return env


@sh_only
def test_escape_hatch_works_in_a_real_terminal_with_the_right_word_only(world):
    _commit(world["dev"], "fixture.py", "HOST = 'zorbaflux'\n")
    stdin = _stdin_for(world)
    cmd = [sys.executable, "-I", str(SCRIPT), "origin", PUBLIC_URL]      # 没名单：不用逃生口就是 3
    env = _script_env(world, **{pr.SKIP_VAR: pr.SKIP_VALUE})
    code, out = _pty_run(cmd, env, stdin, pr.CONFIRM_WORD, world["dev"])
    assert code == 0 and "只这一次" in out, out
    code, out = _pty_run(cmd, env, stdin, "nope", world["dev"])
    assert code == 3 and "确认词不对" in out, out
    code, out = _pty_run(cmd, _script_env(world), stdin, None, world["dev"])        # 没写逃生口
    assert code == 3, out


@sh_only
def test_escape_hatch_is_void_without_a_terminal(world):
    """没有控制终端（代理、脚本、CI）：就算值写对了、标准输入里塞了确认词，也无效。"""
    _commit(world["dev"], "fixture.py", "HOST = 'zorbaflux'\n")
    stdin = _stdin_for(world) + pr.CONFIRM_WORD + "\n"
    env = _script_env(world, **{pr.SKIP_VAR: pr.SKIP_VALUE})
    r = subprocess.run([sys.executable, "-I", str(SCRIPT), "origin", PUBLIC_URL], cwd=str(world["dev"]),
                       env=env, input=stdin, capture_output=True, text=True, encoding="utf-8",
                       errors="replace", start_new_session=True)       # 新会话：没有控制终端
    assert r.returncode == 3 and "没有真终端" in r.stderr and "no real terminal" in r.stderr, r.stderr


def test_confirm_skip_refuses_a_path_that_is_not_a_terminal(tmp_path):
    plain = tmp_path / "not-a-tty"
    plain.write_text(pr.CONFIRM_WORD + "\n", encoding="utf-8")
    ok, why = pr.confirm_skip(str(plain))
    assert not ok and "没有真终端" in why
    assert pr.confirm_skip(str(tmp_path / "missing"))[0] is False


def test_confirm_skip_still_refuses_where_os_has_no_o_noctty(tmp_path, monkeypatch):
    """Windows 的 os 里没有 O_NOCTTY：不能抛「没有这个属性」，要照常按「没有真终端」拒绝。"""
    monkeypatch.delattr(os, "O_NOCTTY", raising=False)
    plain = tmp_path / "not-a-tty"
    plain.write_text(pr.CONFIRM_WORD + "\n", encoding="utf-8")
    ok, why = pr.confirm_skip(str(plain))
    assert not ok and "没有真终端" in why
    assert pr.confirm_skip(str(tmp_path / "missing"))[0] is False


def test_removing_a_name_is_not_a_hit(world):
    dev = world["dev"]
    _commit(dev, "old.py", "HOST = 'zorbaflux'\nOTHER = 1\n")
    _git(dev, "push", "-q", "origin", "main")                  # 名单出现之前就公开了的
    _commit(dev, "old.py", "HOST = 'fictional'\nOTHER = 1\n", "Replace the host name")
    code, out = _hook(world, _new_branch(world))
    assert code == 0, out


def test_only_commits_the_remote_lacks_are_scanned(world):
    dev = world["dev"]
    first = _commit(dev, "a.py", "HOST = 'zorbaflux'\n")
    _git(dev, "push", "-q", "--no-verify", "origin", "HEAD:refs/heads/feature")
    _commit(dev, "b.py", "print('nada')\n")
    head = _git(dev, "rev-parse", "HEAD")
    code, out = _hook(world, ("refs/heads/feature", head, "refs/heads/feature", first))
    assert code == 0 and "1 个提交" in out, out


def test_merging_main_does_not_rescan_main(world):
    dev = world["dev"]
    _git(dev, "checkout", "-q", "-b", "feature")
    _commit(dev, "feature.py", "x = 1\n")
    _git(dev, "push", "-q", "origin", "feature")
    _git(dev, "checkout", "-q", "main")
    _commit(dev, "main.py", "HOST = 'zorbaflux'\n")            # 已经在远端 main 上了
    _git(dev, "push", "-q", "origin", "main")
    _git(dev, "checkout", "-q", "feature")
    old = _git(dev, "rev-parse", "HEAD")
    _git(dev, "merge", "-q", "--no-edit", "main")
    head = _git(dev, "rev-parse", "HEAD")
    code, out = _hook(world, ("refs/heads/feature", head, "refs/heads/feature", old))
    assert code == 0, out


def test_a_rebase_onto_main_and_force_push_does_not_rescan_main(world):
    dev = world["dev"]
    _git(dev, "checkout", "-q", "-b", "feature")
    _commit(dev, "feature.py", "x = 1\n")
    _git(dev, "push", "-q", "origin", "feature")
    old = _git(dev, "rev-parse", "HEAD")
    _git(dev, "checkout", "-q", "main")
    _commit(dev, "main.py", "HOST = 'zorbaflux'\n")
    _git(dev, "push", "-q", "origin", "main")
    _git(dev, "checkout", "-q", "feature")
    _git(dev, "rebase", "-q", "main")
    head = _git(dev, "rev-parse", "HEAD")
    code, out = _hook(world, ("refs/heads/feature", head, "refs/heads/feature", old))
    assert code == 0 and "1 个提交" in out, out


def test_pushing_by_address_after_the_private_backup_is_still_scanned(world):
    """先推到私有备份，再用地址（git 把地址当远端名传进来）推公开仓库：备份上已有的提交不算已公开。"""
    dev = world["dev"]
    private = world["origin"].parent / "example-repo-private.git"
    _git(dev, "init", "-q", "--bare", "-b", "main", str(private))
    _git(dev, "remote", "add", "backup", str(private))
    _commit(dev, "fixture.py", "HOST = 'zorbaflux'\n")
    _git(dev, "push", "-q", "--no-verify", "backup", "HEAD:refs/heads/feature")
    update = _new_branch(world)
    for remote in ("origin", PUBLIC_URL):
        err, old = io.StringIO(), sys.stderr
        sys.stderr = err
        try:
            code = pr.main([remote, PUBLIC_URL, "--names", str(world["names"])],
                           stdin=io.StringIO("{} {} {} {}\n".format(*update)))
        finally:
            sys.stderr = old
        assert code == 1 and "文件 fixture.py  命中 1 处" in err.getvalue(), (remote, err.getvalue())


def test_branch_and_tag_names_are_scanned_but_never_printed(world):
    _commit(world["dev"], "ok.py", "x = 1\n")
    sha = _git(world["dev"], "rev-parse", "HEAD")
    code, out = _hook(world, ("refs/heads/zorbaflux-test", sha, "refs/heads/zorbaflux-test", ZERO))
    assert code == 1 and "分支名/标签名" in out and "命中 1 处" in out, out
    _no_plain_names(out)
    code, out = _hook(world, ("refs/heads/ok", sha, "refs/tags/Acme_Fictional_Shop", ZERO))
    assert code == 1 and "分支名/标签名" in out, out


def test_hit_report_is_bilingual_and_does_not_hand_out_the_escape_hatch(world):
    _commit(world["dev"], "fixture.py", "HOST = 'zorbaflux'\n")
    code, out = _hook(world, _new_branch(world))
    assert code == 1 and "Matched words are not printed" in out and "docs/prepush-realnames.md" in out
    assert pr.SKIP_VAR not in out and pr.SKIP_VALUE not in out, "命中时不递出逃生口的写法"


def test_mask_text_follows_casefold_for_letters_that_change_length():
    """名单里写 strasse，路径是 Straße：命中了，打码也要换得掉，不能把原词打印出来。"""
    names = ["strasse"]
    assert pr.find_names("d/Straße.txt", names) == names
    assert pr.mask_text("d/Straße.txt", names) == "d/<*>.txt"
    assert pr.mask_text("ZORBAFLUX and zorbaflux", ["zorbaflux"]) == "<*> and <*>"


def test_deleting_a_remote_branch_scans_nothing(world):
    code, out = _hook(world, ("(delete)", ZERO, "refs/heads/feature", "a" * 40))
    assert code == 0, out


def test_annotated_tag_message_is_scanned(world):
    dev = world["dev"]
    _git(dev, "tag", "-a", "v9", "-m", "Release for Zorbaflux")
    tag = _git(dev, "rev-parse", "v9")
    code, out = _hook(world, ("refs/tags/v9", tag, "refs/tags/v9", ZERO))
    assert code == 1 and "推送的引用 (" in out and "标签说明  命中 1 处" in out
    _no_plain_names(out)


def test_unreadable_commit_refuses_the_push(world):
    code, out = _hook(world, ("refs/heads/feature", "b" * 40, "refs/heads/feature", ZERO))
    assert code == 2 and "扫的时候出错" in out and "Real-name scan failed" in out


def test_range_mode_scans_without_stdin(world):
    _commit(world["dev"], "fixture.py", "HOST = 'zorbaflux'\n")
    err = io.StringIO()
    old, sys.stderr = sys.stderr, err
    try:
        code = pr.main(["--names", str(world["names"]), "--range", "origin/main..HEAD"])
    finally:
        sys.stderr = old
    assert code == 1 and "文件 fixture.py  命中 1 处" in err.getvalue()


# ---- 装钩子（--install）和钩子本身 --------------------------------------------------------------


def _install(world, monkeypatch, tmp_path):
    """用 --install 装到临时仓库；脚本拷进临时的「仓库外」目录。返回 (钩子路径, 仓库外目录)。"""
    dev_home = tmp_path / "tlt-dev-home"
    monkeypatch.setenv(pr.DEV_DIR_VAR, str(dev_home))
    assert pr.main(["--install", "--repo", str(world["dev"])]) == 0
    return world["dev"] / ".git" / "hooks" / "pre-push", dev_home


def _run_hook(hook, world, url, stdin_text, env_extra=None, path=None):
    env = {k: v for k, v in os.environ.items()}
    env.pop(pr.ENV_VAR, None)
    env.update(env_extra or {})
    if path is not None:
        env["PATH"] = path
    return subprocess.run(["/bin/sh", str(hook), "origin", url], cwd=str(world["dev"]), env=env,
                          input=stdin_text, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", start_new_session=True)   # 脱离控制终端，免得在真终端跑测试时卡在确认词


def _stdin_for(world):
    return "{} {} {} {}\n".format(*_new_branch(world))


@sh_only
def test_install_puts_hook_and_script_outside_the_repo_and_creates_no_list(world, monkeypatch,
                                                                         tmp_path):
    hook, dev_home = _install(world, monkeypatch, tmp_path)
    assert hook.stat().st_mode & 0o111
    assert (dev_home / "pre-push.py").read_text(encoding="utf-8") == SCRIPT.read_text(
        encoding="utf-8")
    assert not (dev_home / "realnames.txt").exists(), "名单要人自己放，安装不建"
    assert pr.HOOK_MARKER in hook.read_text(encoding="utf-8")
    assert _git(world["dev"], "status", "--porcelain") == "", "安装不往仓库里放东西"
    assert pr.main(["--install", "--repo", str(world["dev"])]) == 0       # 重装也行
    # 原来别人写的钩子改名留着，不直接覆盖
    hook.write_text("#!/bin/sh\necho mine\n", encoding="utf-8")
    assert pr.main(["--install", "--repo", str(world["dev"])]) == 0
    assert pr.HOOK_MARKER in hook.read_text(encoding="utf-8")
    assert [p for p in hook.parent.glob("pre-push.old-*")]


@sh_only
def test_installed_hook_refuses_public_push_without_list_and_lets_private_through(
        world, monkeypatch, tmp_path):
    hook, _dev = _install(world, monkeypatch, tmp_path)
    _commit(world["dev"], "fixture.py", "HOST = 'zorbaflux'\n")
    stdin = _stdin_for(world)
    r = _run_hook(hook, world, PUBLIC_URL, stdin)
    assert r.returncode == 3 and "Push refused" in r.stderr, r.stderr
    r = _run_hook(hook, world, PRIVATE_URL, stdin)
    assert r.returncode == 0 and "没扫真名" in r.stderr, r.stderr
    r = _run_hook(hook, world, PUBLIC_URL, stdin, {pr.SKIP_VAR: pr.SKIP_VALUE})
    assert r.returncode == 3, "非终端下逃生口无效：" + r.stderr


@sh_only
def test_installed_hook_blocks_a_hit_without_printing_the_word(world, monkeypatch, tmp_path):
    hook, _dev = _install(world, monkeypatch, tmp_path)
    _commit(world["dev"], "fixture.py", "HOST = 'zorbaflux'\n")
    r = _run_hook(hook, world, PUBLIC_URL, _stdin_for(world), {pr.ENV_VAR: str(world["names"])})
    assert r.returncode == 1 and "文件 fixture.py  命中 1 处" in r.stderr, r.stderr
    _no_plain_names(r.stderr)


@sh_only
def test_installed_hook_really_stops_git_push(world, monkeypatch, tmp_path):
    """真的 git push：本地裸仓库放在 .../EM917/tiktok-live-translator.git 这个路径下冒充公开地址
    （git 把改写后的地址交给钩子，所以不能用 insteadOf；不联网），没名单被拦，远端没有这个分支。"""
    hook, _dev = _install(world, monkeypatch, tmp_path)
    fake_public = world["origin"]                    # 夹具里的 origin 就在 .../EM917/tiktok-live-translator.git
    _commit(world["dev"], "fixture.py", "x = 1\n")
    r = subprocess.run(["git", "push", "origin", "HEAD:refs/heads/feature"], cwd=str(world["dev"]),
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    assert r.returncode != 0 and "Push refused" in r.stderr, r.stderr
    assert _git(fake_public, "branch", "--list", "feature") == ""


@sh_only
def test_hook_refuses_public_push_when_script_is_missing(world, monkeypatch, tmp_path):
    hook, dev_home = _install(world, monkeypatch, tmp_path)
    (dev_home / "pre-push.py").unlink()
    stdin = _stdin_for(world)
    r = _run_hook(hook, world, PUBLIC_URL, stdin)
    assert r.returncode == 1 and "找不到" in r.stderr and "Push refused" in r.stderr, r.stderr
    r = _run_hook(hook, world, PRIVATE_URL, stdin)
    assert r.returncode == 0, r.stderr
    r = _run_hook(hook, world, PUBLIC_URL, stdin, {pr.SKIP_VAR: pr.SKIP_VALUE})
    assert r.returncode == 1 and "没有真终端" in r.stderr and "/dev/tty" not in r.stderr, \
        "非终端下逃生口无效，且要说明真实原因：" + r.stderr
    # 真终端里敲对确认词才放行（钩子自己的 shell 逻辑）；敲错不放行
    env = _script_env(world, **{pr.SKIP_VAR: pr.SKIP_VALUE})
    code, out = _pty_run(["/bin/sh", str(hook), "origin", PUBLIC_URL], env, stdin, pr.CONFIRM_WORD,
                         world["dev"])
    assert code == 0 and "只这一次" in out, out
    code, out = _pty_run(["/bin/sh", str(hook), "origin", PUBLIC_URL], env, stdin, "nope", world["dev"])
    assert code == 1 and "确认词不对" in out, out


@sh_only
def test_hook_refuses_public_push_when_no_python_is_found(world, monkeypatch, tmp_path):
    hook, _dev = _install(world, monkeypatch, tmp_path)
    bare = tmp_path / "bare-bin"
    bare.mkdir()
    for tool in ("git", "awk"):                      # 钩子要用的非 Python 工具（awk 认公开地址）；PATH 里不放 python3
        (bare / tool).symlink_to(shutil.which(tool))
    env = {"TLT_SYSTEM_PYTHON": str(tmp_path / "no-such-python")}
    stdin = _stdin_for(world)
    r = _run_hook(hook, world, PUBLIC_URL, stdin, env, path=str(bare))
    assert r.returncode == 1 and "找不到可用的 Python" in r.stderr and "no usable Python" in r.stderr
    r = _run_hook(hook, world, PRIVATE_URL, stdin, env, path=str(bare))
    assert r.returncode == 0 and "没扫真名" in r.stderr, r.stderr
    r = _run_hook(hook, world, PUBLIC_URL, stdin, {**env, pr.SKIP_VAR: pr.SKIP_VALUE},
                  path=str(bare))
    assert r.returncode == 1 and "没有真终端" in r.stderr and "/dev/tty" not in r.stderr, \
        "非终端下逃生口无效，且要说明真实原因：" + r.stderr


@sh_only
def test_hook_prefers_the_repo_venv_python(world, monkeypatch, tmp_path):
    hook, _dev = _install(world, monkeypatch, tmp_path)
    venv_py = world["dev"] / ".venv" / "bin" / "python"
    venv_py.parent.mkdir(parents=True)
    venv_py.write_text("#!/bin/sh\necho used-the-venv-python >&2\nexit 0\n", encoding="utf-8")
    venv_py.chmod(0o755)
    r = _run_hook(hook, world, PUBLIC_URL, _stdin_for(world))
    assert r.returncode == 0 and "used-the-venv-python" in r.stderr, r.stderr


def test_deleting_a_public_branch_or_tag_needs_no_list(world):
    """只删远端分支 / 标签：没有新内容要查，有没有名单都放行。"""
    for ref in ("refs/heads/feature", "refs/tags/v1"):
        update = ("(delete)", ZERO, ref, "a" * 40)
        for names in (False, True):
            code, out = _hook(world, update, names=names)
            assert code == 0 and "只删远端" in out, out
    two = [("(delete)", ZERO, "refs/heads/a", "a" * 40), ("(delete)", ZERO, "refs/tags/b", "b" * 40)]
    assert _hook(world, *two, names=False)[0] == 0


def test_deleting_a_branch_together_with_new_content_still_needs_a_list(world):
    _commit(world["dev"], "fixture.py", "x = 1\n")
    delete = ("(delete)", ZERO, "refs/heads/old", "a" * 40)
    code, out = _hook(world, delete, _new_branch(world), names=False)
    assert code == 3 and "Push refused" in out
    code, out = _hook(world, delete, _new_branch(world))
    assert code == 0 and "1 个提交，没有命中" in out
    _commit(world["dev"], "fixture2.py", "HOST = 'zorbaflux'\n")
    assert _hook(world, delete, _new_branch(world))[0] == 1


def test_a_push_with_no_ref_lines_is_not_treated_as_a_pure_delete(world):
    assert _hook(world, names=False)[0] == 3


# ---- 整树检查和深查（--tree / --deep）-----------------------------------------------------------
# 全部用 tmp_path 里新建的小仓库、假名单、假词典、假 git 配置，不读这台电脑上的真名单、真词典、真配置。
# 会被拦的邮箱、路径、链接、手机号在这里用字符串拼出来，不写成整串。

FAKE_WORD = "zorblaxfictional"
FAKE_WORD2 = "quillmossdemo"
FORBIDDEN = (FAKE_WORD, FAKE_WORD2, "blorptastic", "qblorp", "quentin", "jdoe99", "fakeuser9", "alice")
FAKE_DICT = "banana\napple\nOlivier\nSmithfield\nsmithfield\n"


class Mini:
    """tmp 里的一个小 git 仓库 + 假名单 + 假词典 + 空的放行表。"""

    def __init__(self, tmp_path, capsys):
        self.repo = tmp_path / "mini"
        self.capsys = capsys
        self.cands = tmp_path / "cands.txt"
        self.dictp = tmp_path / "dict.txt"
        self.allow = tmp_path / "allow.txt"
        self.cands.write_text(FAKE_WORD + "\n", encoding="utf-8")
        self.dictp.write_text(FAKE_DICT, encoding="utf-8")
        _git(tmp_path, "init", "-q", "-b", "main", str(self.repo))

    def commit(self, rel, text, message="change", binary=False):
        path = self.repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        if binary:
            path.write_bytes(text)
        else:
            path.write_text(text, encoding="utf-8")
        _git(self.repo, "add", "--", rel)
        _git(self.repo, "commit", "-q", "-m", message)
        return _git(self.repo, "rev-parse", "HEAD")

    def run(self, *extra, deep=True, tree=True, base=True):
        argv = []
        if tree:
            argv += ["--tree"]
        if deep:
            argv += ["--deep"]
        if base:
            argv += ["--candidates", str(self.cands), "--dict", str(self.dictp), "--allow", str(self.allow)]
        self.capsys.readouterr()
        code = pr.main(argv + list(extra))
        cap = self.capsys.readouterr()
        text = cap.out + cap.err
        for word in FORBIDDEN:
            assert word not in text.casefold(), "输出里出现了原词"
        return code, cap.out, cap.err


@pytest.fixture
def mini(monkeypatch, tmp_path, capsys):
    gconf = tmp_path / "gitconfig"
    gconf.write_text("", encoding="utf-8")
    for key, value in {"GIT_CONFIG_GLOBAL": str(gconf), "GIT_CONFIG_NOSYSTEM": "1",
                       "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
                       "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid",
                       "TLT_DEV_DIR": str(tmp_path / "devdir")}.items():
        monkeypatch.setenv(key, value)
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", pr.ENV_VAR, pr.ALLOW_ENV):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(pr, "current_login", lambda: "")
    m = Mini(tmp_path, capsys)
    m.gconf = gconf
    monkeypatch.chdir(m.repo)
    return m


def test_tree_reports_file_and_line_for_a_candidate_word(mini):
    mini.commit("a.txt", "clean\nhere is {} ok\n".format(FAKE_WORD))
    code, out_, _err = mini.run()
    assert code == 1
    assert "a.txt:2  名单  z*16" in out_
    assert "命中 1 条" in out_.splitlines()[-1]


def test_tree_reports_a_name_in_a_file_name(mini):
    mini.commit("docs/{}.txt".format(FAKE_WORD), "nothing here\n")
    code, out_, _ = mini.run()
    assert code == 1
    assert "docs/<*>.txt  路径  z*16" in out_


def test_tree_clean_exits_zero_and_last_line_counts(mini):
    mini.commit("a.txt", "fine\n")
    code, out_, _ = mini.run()
    assert code == 0
    assert out_.splitlines()[-1] == "扫了 1 个文件（0 个看不了内容），命中 0 条，放行 0 条"


def test_names_list_from_env_is_used_as_is_without_filters(mini, monkeypatch, tmp_path):
    """TLT_REALNAMES 那份是人挑过的：太短、词典里有的都不去掉。"""
    names = tmp_path / "names.txt"
    names.write_text("apple\nabc\n", encoding="utf-8")
    monkeypatch.setenv(pr.ENV_VAR, str(names))
    mini.commit("a.txt", "an apple and abc\n")
    code, out_, _ = mini.run()
    assert code == 1
    assert out_.count("a.txt:1  名单") == 2


def test_dictionary_filter_only_trusts_lowercase_entries(mini):
    mini.cands.write_text("banana\nSmithfield\nOlivier\n{}\n".format(FAKE_WORD), encoding="utf-8")
    mini.commit("a.txt", "banana smithfield olivier\n{}\n".format(FAKE_WORD))
    code, out_, _ = mini.run()
    assert code == 1
    # banana、smithfield（词典里有全小写）去掉；olivier 词典里只有大写开头 → 照报；假词照报
    assert "a.txt:1  名单  o*7" in out_
    assert "a.txt:2  名单  z*16" in out_
    assert "b*6" not in out_ and "s*10" not in out_
    assert "词典去掉 2" in out_


def test_missing_dictionary_still_reports_and_says_so(mini, tmp_path):
    mini.cands.write_text("banana\n", encoding="utf-8")
    mini.dictp = tmp_path / "no-such-dict.txt"
    mini.commit("a.txt", "banana\n")
    code, out_, _ = mini.run("--dict", str(mini.dictp))
    assert code == 1
    assert "没有词典，这一道没做" in out_


def test_short_words_filter_keeps_four_letters_and_two_chinese_characters(mini):
    mini.cands.write_text("abc\nabcd\n虚构\n甲\n", encoding="utf-8")
    mini.commit("a.txt", "abc abcd 虚构 甲\n")
    code, out_, _ = mini.run()
    assert code == 1
    assert "名单  a*4" in out_ and "名单  **" in out_          # 两个字的名字整个打成星号
    assert "a*3" not in out_ and "甲*1" not in out_ and "甲" not in out_ and "虚" not in out_


def _var_lines(n, word=FAKE_WORD):
    return "".join("{} = {}\n".format(word, i) for i in range(n))


def test_variable_name_filter_counts_only_code_positions(mini):
    mini.commit("m.py", _var_lines(20))
    code, out_, _ = mini.run()
    assert code == 0                                     # 当变量名出现 20 行：去掉
    assert "变量名那一道去掉：z*16  出现 20 行" in out_


def test_variable_name_filter_below_the_limit_still_reports(mini):
    mini.commit("m.py", _var_lines(19))
    code, out_, _ = mini.run()
    assert code == 1
    assert "变量名那一道去掉" not in out_
    assert out_.count("m.py:") == 19


def test_words_only_in_strings_and_comments_do_not_count_as_variables(mini):
    body = "".join('print("{}")\n'.format(FAKE_WORD) for _ in range(15))
    body += "".join("# {}\n".format(FAKE_WORD) for _ in range(15))
    mini.commit("m.py", body)
    code, out_, _ = mini.run()
    assert code == 1
    assert out_.count("m.py:") == 30
    assert "变量名那一道去掉" not in out_


def test_variable_name_filter_for_js_and_shell_ignores_strings_and_comments(mini):
    js = "".join("const {} = {};\n".format(FAKE_WORD, i) for i in range(20))
    mini.commit("a.mjs", js)
    code, out_, _ = mini.run()
    assert code == 0 and "出现 20 行" in out_
    js2 = "".join("// {} 'x'\nconst s = \"{}\";\n".format(FAKE_WORD, FAKE_WORD) for _ in range(15))
    sh = "".join("# {}\necho '{}'\n".format(FAKE_WORD, FAKE_WORD) for _ in range(15))
    mini.commit("a.mjs", js2)
    mini.commit("b.sh", sh)
    code, out_, _ = mini.run()
    assert code == 1
    assert "变量名那一道去掉" not in out_


def _set_self(mini, name="Quentin Blorptastic", email="qblorp" + "@" + "mailhost.io"):
    mini.gconf.write_text("[user]\n\tname = {}\n\temail = {}\n".format(name, email), encoding="utf-8")


def test_self_allow_hides_own_name_and_email_and_can_be_turned_off(mini):
    _set_self(mini)
    mini.cands.write_text("quentinblorptastic\nblorptastic\nqblorp\n{}\n".format(FAKE_WORD2), encoding="utf-8")
    mail = "qblorp" + "@" + "mailhost.io"
    mini.commit("a.txt", "Quentin Blorptastic\nblorptastic\nqblorp\nwrite {}\n{}\n".format(mail, FAKE_WORD2))
    code, out_, _ = mini.run()
    assert code == 1
    assert "a.txt:5  名单" in out_                       # 别的名字照报
    assert out_.count("a.txt:") == 1
    assert "本人放行 5 处" in out_
    code, out_, _ = mini.run("--no-self-allow")
    assert code == 1
    assert out_.count("a.txt:") == 6                       # 名字、一段、邮箱前段、邮箱（名单+形状）、别的名字
    assert "本人放行 0 处" in out_


def test_self_identity_takes_whole_name_parts_of_four_or_more_letters_email_and_account(mini):
    _set_self(mini, name="Jo Blorptastic", email="j.doe" + "@" + "mailhost.io")
    _git(mini.repo, "remote", "add", "origin", "https://github.com/" + "acctname77" + "/something.git")
    bares, email = pr.self_identity()
    assert "jo" not in bares                               # 短于 4 个字的段不放行
    assert {"joblorptastic", "blorptastic", "jdoe@mailhostio", "jdoe", "acctname77"} <= bares
    assert email == "j.doe" + "@" + "mailhost.io"


def test_self_allow_needs_exact_equality_not_containment(mini):
    _set_self(mini)
    mini.cands.write_text("blorptasticfan\n", encoding="utf-8")
    mini.commit("a.txt", "blorptasticfan\n")
    code, _out, _ = mini.run()
    assert code == 1


def test_self_allow_skips_the_hand_picked_list(mini, monkeypatch, tmp_path):
    _set_self(mini)
    names = tmp_path / "names.txt"
    names.write_text("blorptastic\n", encoding="utf-8")
    monkeypatch.setenv(pr.ENV_VAR, str(names))
    mini.commit("a.txt", "blorptastic\n")
    code, out_, _ = mini.run()
    assert code == 1 and "本人放行 0 处" in out_


# 每类形状：(类别, 会被拦的一行, 放行的一行, 会被拦的那一截（输出里一个字都不许出现，含后半截）)
def _shape_cases():
    users = "/Us" + "ers/"
    return [
        ("账号链接", "see https://www.tiktok" + ".com/@" + "real_streamer_1 now", "see https://www.tiktok" + ".com/@demo_usuario_01",
         ("real_streamer_1", "streamer_1")),
        ("@账号", "ping @" + "somehandle please", "ping @demo_anfitriona please", ("somehandle", "handle")),
        ("邮箱", "mail " + "carol" + "@" + "mailhost.io", "mail someone" + "@" + "example.com", ("carol", "mailhost")),
        ("手机号", "call " + "+" + "442079460123", "call +" + "1" * 10, ("442079460123", "79460123")),
        ("手机号", "call " + "138" + "00138000", "call 13900000000", ("138" + "00138000", "00138000")),
        ("本机路径", "cd " + users + "jdoe99/proj", "cd " + users + "x/proj", ("jdoe99",)),
        ("本机路径", "cd " + "C:\\" + "Us" + "ers\\jdoe99\\proj", "cd C:\\" + "Us" + "ers\\<name>\\proj", ("jdoe99",)),
        ("私有链接", "see https://acme." + "fei" + "shu" + ".cn/docx/abc", "see the docs", ("acme.", "docx/abc", "shu.cn")),
        ("私有链接", "https://github.com/someone/" + "flash-sale" + "-helper", "https://github.com/someone/other",
         ("flash-sale", "sale-helper")),
        ("长编号", "id 20261203" + "123456789", "id 1" + "0" * 14 + "1", ("20261203" + "123456789", "123456789")),
    ]


@pytest.mark.parametrize("cat,bad,good,secrets", _shape_cases())
def test_each_shape_has_one_block_and_one_pass(mini, cat, bad, good, secrets):
    mini.commit("a.txt", bad + "\n")
    code, out_, err = mini.run()
    assert code == 1
    assert "a.txt:1  {}  ".format(cat) in out_
    for frag in secrets:                      # 会被拦的那一截：输出（含后半截）里一个字都不许有
        assert frag.casefold() not in (out_ + err).casefold(), "输出里出现了被拦的原样（" + cat + "）"
    mini.commit("a.txt", good + "\n")
    code, out_, _ = mini.run()
    assert code == 0, out_


def test_shapes_off_without_deep(mini, monkeypatch, tmp_path):
    names = tmp_path / "names.txt"
    names.write_text(FAKE_WORD + "\n", encoding="utf-8")
    monkeypatch.setenv(pr.ENV_VAR, str(names))
    mini.commit("a.txt", "mail " + "carol" + "@" + "mailhost.io\n")
    code, out_, _ = mini.run(deep=False, base=False)
    assert code == 0


def test_account_allowance_is_by_whole_name_and_prefix_not_containment(mini):
    mini.commit("a.txt", "https://www.tiktok" + ".com/@" + "my_test_streamer\n")
    code, out_, _ = mini.run()
    assert code == 1 and "账号链接" in out_
    mini.commit("a.txt", "https://www.tiktok" + ".com/@test_streamer\nping @zzfoo\n")
    code, out_, _ = mini.run()
    assert code == 0, out_
    mini.commit("a.txt", "ping @" + "demo_anfitriona_extra_real\n")
    code, _o, _ = mini.run()
    assert code == 0                                       # 以 demo_ 开头的整段放行（这是规定）


def test_at_sign_exclusions_decorators_scopes_and_email_parts(mini):
    mini.commit("a.py", "@property\ndef f(): pass\n    @staticmethod\nimport x  # npm @types/node\nuser" + "@" + "example.com\n")
    code, out_, _ = mini.run()
    assert code == 0, out_


def test_current_login_is_never_allowed(mini, monkeypatch):
    users = "/Us" + "ers/"
    mini.commit("a.txt", "cd " + users + "fakeuser9/x\ncd " + users + "user/x\n")
    monkeypatch.setattr(pr, "current_login", lambda: "fakeuser9")
    code, out_, _ = mini.run()
    assert code == 1
    assert "a.txt:1  本机路径" in out_ and "a.txt:2" not in out_
    monkeypatch.setattr(pr, "current_login", lambda: "user")
    code, out_, _ = mini.run()
    assert "a.txt:2  本机路径" in out_ and "a.txt:1" in out_


def test_binary_files_only_have_their_path_checked(mini):
    mini.commit("img.bin", b"\0\1\2" + FAKE_WORD.encode() + b"\0", binary=True)
    code, out_, _ = mini.run()
    assert code == 0
    assert "（1 个看不了内容）" in out_.splitlines()[-1]
    mini.commit("{}.bin".format(FAKE_WORD), b"\0\1", binary=True)
    code, out_, _ = mini.run()
    assert code == 1 and "<*>.bin  路径" in out_


def test_allow_table_needs_file_line_category_and_mask_to_all_match(mini):
    mini.commit("a.txt", "x\n{}\n".format(FAKE_WORD))
    row = "a.txt\t2\t名单\tz*16\t误报的理由"
    for bad in ("b.txt\t2\t名单\tz*16\tr", "a.txt\t3\t名单\tz*16\tr", "a.txt\t2\t邮箱\tz*16\tr",
                "a.txt\t2\t名单\tz*15\tr", "# " + row):
        mini.allow.write_text(bad + "\n", encoding="utf-8")
        code, _o, _ = mini.run()
        assert code == 1, bad
    mini.allow.write_text("# 注释\n" + row + "\n", encoding="utf-8")
    code, out_, _ = mini.run()
    assert code == 0
    assert out_.splitlines()[-1].endswith("命中 0 条，放行 1 条")


def test_allow_table_row_stops_working_when_the_line_moves(mini):
    mini.commit("a.txt", "x\n{}\n".format(FAKE_WORD))
    mini.allow.write_text("a.txt\t2\t名单\tz*16\tr\n", encoding="utf-8")
    assert mini.run()[0] == 0
    mini.commit("a.txt", "new first line\nx\n{}\n".format(FAKE_WORD))
    assert mini.run()[0] == 1


def test_allow_table_for_path_hits_uses_the_word_path_as_line(mini):
    path = "docs/{}.txt".format(FAKE_WORD)
    mini.commit(path, "fine\n")
    mini.allow.write_text("{}\t路径\t路径\tz*16\tr\n".format(path), encoding="utf-8")
    assert mini.run()[0] == 0


def test_allow_table_path_comes_from_env_when_no_flag(mini, monkeypatch, tmp_path):
    mini.commit("a.txt", "x\n{}\n".format(FAKE_WORD))
    other = tmp_path / "other-allow.txt"
    other.write_text("a.txt\t2\t名单\tz*16\tr\n", encoding="utf-8")
    monkeypatch.setenv(pr.ALLOW_ENV, str(other))
    code, _o, _ = mini.run("--candidates", str(mini.cands), "--dict", str(mini.dictp), base=False)
    assert code == 0


def test_deep_without_any_list_exits_two(mini):
    mini.commit("a.txt", "fine\n")
    mini.cands = mini.cands.parent / "missing-cands.txt"
    code, _o, err = mini.run()
    assert code == 2
    assert "这次不算查过" in err


def test_deep_alone_needs_tree_or_range(mini):
    code, _o, err = mini.run(tree=False)
    assert code == 2 and "--tree" in err


def test_bad_revision_exits_two(mini):
    mini.commit("a.txt", "fine\n")
    code, _o, err = mini.run("--tree", "nope-not-a-commit", tree=False)
    assert code == 2
    assert "出错" in err


def test_tree_can_scan_an_older_commit(mini):
    first = mini.commit("a.txt", "{}\n".format(FAKE_WORD))
    mini.commit("a.txt", "clean\n")
    assert mini.run("--tree", first, tree=False)[0] == 1
    assert mini.run()[0] == 0


def test_range_and_deep_work_together_and_read_the_allow_table(mini):
    mini.commit("a.txt", "start\n")
    mini.commit("a.txt", "start\nmore {}\n".format(FAKE_WORD), message="note about {}".format(FAKE_WORD))
    code, out_, _ = mini.run("--range", "HEAD~1..HEAD", tree=False)
    assert code == 1
    assert "提交说明  名单  z*16" in out_
    assert "a.txt:2  名单  z*16" in out_
    assert out_.splitlines()[-1].startswith("扫了 1 个提交，命中 2 条")
    short = _git(mini.repo, "rev-parse", "HEAD")[:7]
    mini.allow.write_text("提交说明\t{}\t名单\tz*16\tr\na.txt\t2\t名单\tz*16\tr\n".format(short), encoding="utf-8")
    code, out_, _ = mini.run("--range", "HEAD~1..HEAD", tree=False)
    assert code == 0
    assert out_.splitlines()[-1] == "扫了 1 个提交，命中 0 条，放行 2 条"


def test_old_range_behavior_is_unchanged_without_deep_or_tree(world):
    sha = _commit(world["dev"], "f.txt", "has zorbaflux here\n")
    code = pr.main(["--range", sha + "~1.." + sha, "--names", str(world["names"])])
    assert code == 1


def test_old_behaviour_still_treats_the_old_repo_address_as_public():
    url = "https://github.com/EM917/" + "tiktok-live" + "-translator.git"
    assert pr.is_public_remote(url)
    assert not pr.is_public_remote(url.replace(".git", "-private.git"))
    assert "em917/" + "tiktok-live" + "-translator)" in pr.HOOK_TEXT


def test_the_script_itself_does_not_read_personal_settings_or_app_data():
    text = SCRIPT.read_text(encoding="utf-8")
    for needle in ("settings" + ".json", "glossary" + ".txt", "banned_" + "terms", "Flash" + "SaleHelper", "brands/", "profiles/"):
        assert needle not in text


# ---- 06 第 2 遍：路径打码、斜杠后的 @账号、提交说明放行认提交、读不出内容 --------------------------------

SECOND_WORD = "zanderquixoticxx"        # 和 FAKE_WORD 一样长（16）、首字母一样，打码一样（z*16）


def _out_all(out_, err):
    return (out_ + err).casefold()


def test_path_masking_covers_the_word_itself_for_account_link_at_account_and_local_path(mini):
    users = "/Us" + "ers/"
    cases = [                                   # (放进目录或文件名的路径, 类别, 不许出现的整词和后半截)
        ("tiktok" + ".com/@" + "qwertyuiopasdfg/f.txt", "账号链接", ("qwertyuiopasdfg", "uiopasdfg")),
        ("dir/@" + "somehandle.txt", "@账号", ("somehandle", "handle.txt")),
        ("docs" + users + "jdoe99/f.txt", "本机路径", ("jdoe99",)),
        ("docs/C:\\" + "Us" + "ers\\jdoe99\\f.txt", "本机路径", ("jdoe99",)),
    ]
    for rel, cat, frags in cases:
        if sys.platform == "win32" and "\\" in rel:   # 文件名里带反斜杠和冒号：只有 POSIX 才建得出这样的文件，Windows 上建不了
            continue
        mini.commit(rel, "fine\n")
        code, out_, err = mini.run()
        assert code == 1, rel
        assert "  路径  " in out_, out_
        for frag in frags:
            assert frag not in _out_all(out_, err), "路径那一段里露出了原词（" + cat + "）"
        assert "<*>" in out_, out_


def test_redact_replaces_exactly_the_word_for_each_shape(mini):
    sc = pr.Scanner([FAKE_WORD], True, (), "", "", ())
    users = "/Us" + "ers/"
    assert sc.redact("a" + users + "jdoe99/b") == "a" + users + "<*>/b"
    assert sc.redact("t" + "iktok.com/@" + "qwertyuiopasdfg/b") == "t" + "iktok.com/@<*>/b"
    assert sc.redact("d/@" + "somehandle.txt") == "d/@<*>"
    assert sc.redact("d/" + FAKE_WORD + "/b") == "d/<*>/b"


def test_slash_before_at_account_is_still_blocked(mini):
    mini.commit("a.html", '<a href="/@' + 'qzxwvuhandle">x</a>\n')
    code, out_, _ = mini.run()
    assert code == 1 and "a.html:1  @账号" in out_, out_
    assert "qzxwvuhandle" not in out_


def test_account_link_reports_once_not_twice(mini):
    mini.commit("a.txt", "see https://www.tiktok" + ".com/@" + "real_streamer_1 now\n")
    code, out_, _ = mini.run()
    assert code == 1
    assert out_.count("a.txt:1") == 1 and "账号链接" in out_ and "@账号" not in out_, out_


def test_at_scope_package_after_a_slash_is_still_not_reported(mini):
    mini.commit("a.txt", "import x  # npm @types/node and dir/@scope/pkg\n")
    code, out_, _ = mini.run()
    assert code == 0, out_


def test_a_file_name_starting_with_at_account_is_reported_as_a_path_hit(mini):
    mini.commit("dir/@" + "somehandle.txt", "fine\n")
    code, out_, err = mini.run()
    assert code == 1 and "  路径  " in out_, out_
    assert "somehandle" not in _out_all(out_, err)


def test_commit_message_allow_row_is_per_commit(mini):
    mini.cands.write_text(FAKE_WORD + "\n" + SECOND_WORD + "\n", encoding="utf-8")
    mini.commit("a.txt", "base\n")
    first = mini.commit("a.txt", "one\n", message="note " + FAKE_WORD)
    second = mini.commit("a.txt", "two\n", message="note " + SECOND_WORD)
    mini.allow.write_text("提交说明\t{}\t名单\tz*16\tr\n".format(first[:7]), encoding="utf-8")
    code, out_, err = mini.run("--range", "HEAD~2..HEAD", tree=False)
    assert code == 1
    assert "[{}] 提交说明".format(second[:7]) in out_ and "[{}] 提交说明".format(first[:7]) not in out_, out_
    assert out_.splitlines()[-1] == "扫了 2 个提交，命中 1 条，放行 1 条"
    assert SECOND_WORD not in _out_all(out_, err)
    mini.allow.write_text("提交说明\t{}\t名单\tz*16\tr\n".format(first[:7]) +
                          "提交说明\t{}\t名单\tz*16\tr\n".format(second[:7]), encoding="utf-8")
    code, out_, _ = mini.run("--range", "HEAD~2..HEAD", tree=False)
    assert code == 0
    mini.allow.write_text("提交说明\t说明\t名单\tz*16\tr\n", encoding="utf-8")   # 老写法（行号写「说明」）不再放行
    assert mini.run("--range", "HEAD~2..HEAD", tree=False)[0] == 1


def test_unreadable_object_exits_two_instead_of_scanning_zero(mini, tmp_path):
    mini.commit("a.txt", "fine\n")
    mini.commit("{}.txt".format(FAKE_WORD), "has {}\n".format(FAKE_WORD))
    oid = _git(mini.repo, "rev-parse", "HEAD:{}.txt".format(FAKE_WORD))
    obj = mini.repo / ".git" / "objects" / oid[:2] / oid[2:]
    assert obj.exists()
    moved = tmp_path / "moved-away"
    obj.rename(moved)
    names = tmp_path / "names.txt"
    names.write_text(FAKE_WORD + "\n", encoding="utf-8")
    for extra, deep in (((), True), (("--names", str(names)), False)):
        code, out_, err = mini.run(*extra, deep=deep, base=deep)
        assert code == 2, (deep, out_, err)
        assert "读不出内容" in err and "这次不算查过" in err, err
        assert "命中 0 条" not in out_


# ---- 小补单一：公开词过滤、打码别露太多、相对链接里的账号 ----------------------------------------

def test_public_word_candidates_are_dropped_and_only_the_count_is_reported(mini):
    mini.cands.write_text("tiktok\n  Chrome  \nYOUTUBE.COM\n{}\n".format(FAKE_WORD), encoding="utf-8")
    mini.commit("a.txt", "tiktok chrome youtube.com\n{}\n".format(FAKE_WORD))
    code, out_, _ = mini.run()
    assert code == 1
    assert out_.count("a.txt:") == 1 and "a.txt:2  名单  z*16" in out_, out_
    assert "名单里有 3 条被公开词过滤去掉。" in out_.splitlines()
    for word in ("tiktok", "chrome", "youtube"):
        assert word not in out_.casefold().replace("tiktok shop", ""), word


def test_public_filter_needs_the_whole_entry_not_a_part_of_it(mini):
    mini.cands.write_text("tiktokfan99\nchromebookx\nmy tiktok shop\n", encoding="utf-8")
    mini.commit("a.txt", "tiktokfan99\nchromebookx\nmy tiktok shop\n")
    code, out_, _ = mini.run()
    assert code == 1
    assert out_.count("a.txt:") == 3, out_                 # 只是包含、只是开头一样：都照拦
    assert "名单里有 0 条被公开词过滤去掉。" in out_.splitlines()


def test_no_public_filter_switch_gives_back_the_old_behavior(mini):
    mini.cands.write_text("tiktok\nchrome\n{}\n".format(FAKE_WORD), encoding="utf-8")
    mini.commit("a.txt", "tiktok\nchrome\n{}\n".format(FAKE_WORD))
    code, out_, _ = mini.run("--no-public-filter")
    assert code == 1 and out_.count("a.txt:") == 3, out_
    assert "公开词" not in out_
    assert "候选名单 3 条：词典去掉 0、太短去掉 0、变量名去掉 0，剩 3 条；人工名单 0 条。" in out_


def test_public_filter_does_not_touch_the_hand_picked_list_or_the_plain_tree_mode(mini, monkeypatch, tmp_path):
    names = tmp_path / "names.txt"
    names.write_text("tiktok\n", encoding="utf-8")
    monkeypatch.setenv(pr.ENV_VAR, str(names))
    mini.commit("a.txt", "tiktok\n")
    code, out_, _ = mini.run(deep=False, base=False)
    assert code == 1 and "a.txt:1  名单  t*6" in out_, out_


def test_public_word_table_is_lowercase_trimmed_and_has_no_person_like_entries():
    assert all(w == w.strip().casefold() and w for w in pr.PUBLIC_WORDS)
    assert "tiktok" in pr.PUBLIC_WORDS and "chrome" in pr.PUBLIC_WORDS
    # 像人名、昵称、星座、小名的词不放进公开词表；以及这棵树别处从没提过的公司名、平台名也不放
    for w in ("claude", "gemini", "阿里", "mac", "amazon", "opera", "ipad", "temu", "alibaba", "twitter",
              "douyin", "shopee", "百度", "讯飞", "apple", "brave", "edge", "whisper"):
        assert w not in pr.PUBLIC_WORDS, w


@pytest.mark.parametrize("word,masked", [
    ("甲", "*"), ("虚构", "**"), ("张三丰", "***"), ("ab", "**"), ("abc", "***"),
    ("abcd", "a*4"), ("虚构小铺", "虚*4"), ("zorblaxfictional", "z*16"), ("", "*0")])
def test_mask_stars_everything_up_to_three_characters(word, masked):
    assert pr.mask(word) == masked


def test_short_names_are_masked_in_the_real_output_too(mini):
    mini.cands.write_text("虚构\n", encoding="utf-8")
    mini.commit("a.txt", "x 虚构 y\n")
    code, out_, err = mini.run("--no-public-filter")
    assert code == 1 and "a.txt:1  名单  **" in out_, out_
    assert "虚" not in out_ + err


def test_relative_account_pages_are_reported_but_package_scopes_are_not(mini):
    bad = ['<a href="/@' + 'qzxwvuhandle/video/123">x</a>', "go /@" + "qzxwvuhandle/live", "go /@" + "qzxwvuhandle/live?x=1",
           "u = '/@" + "qzxwvuhandle/live'", "go /@" + "qzxwvuhandle/video"]
    for i, line in enumerate(bad):
        mini.commit("a.html", line + "\n", message="m{}".format(i))
        code, out_, err = mini.run()
        assert code == 1 and "a.html:1  @账号" in out_, (line, out_)
        assert "qzxwvuhandle" not in (out_ + err), line
    tail = ["[x](/@" + "qzxwvuhandle/video)", "see `/@" + "qzxwvuhandle/live` here", "<a href=/@" + "qzxwvuhandle/video>x</a>",
            "a /@" + "qzxwvuhandle/live, b", "a /@" + "qzxwvuhandle/live."]
    for i, line in enumerate(tail):
        mini.commit("a.html", line + "\n", message="t{}".format(i))
        code, out_, err = mini.run()
        assert code == 1 and "a.html:1  @账号" in out_, (line, out_)
        assert "qzxwvuhandle" not in (out_ + err), line
    mini.commit("a.html", "import x  # /@scope/video.js, /@scope/live-server, /@scope/video-player\n", message="pkg2")
    code, out_, _ = mini.run()
    assert code == 0, out_
    mini.commit("a.html", "import x  # @types/node, dir/@scope/pkg, /@scope/videos and /@scope/liveness\n")
    code, out_, _ = mini.run()
    assert code == 0, out_


# ---- 认公开仓库：地址先规整再认，拿不准按公开算 ------------------------------------------------
_ACCOUNT = "EM917"
_OLD = "tiktok-live" + "-translator"
_NEW = "livecue" + "desk"

# 绕过去的写法：原来的正则只认规整的地址，这些都被判成「不是公开仓库」，其实指向同一个仓库
_BYPASS_URLS = {
    "斜杠加点 /./": f"https://github.com/{_ACCOUNT}/./{_OLD}.git",
    "x/../ 退一级": f"https://github.com/{_ACCOUNT}/x/../{_OLD}.git",
    "先进别处再退回账号": f"https://github.com/other/../{_ACCOUNT}/{_OLD}",
    "结尾两个斜杠": f"https://github.com/{_ACCOUNT}/{_OLD}.git//",
    "账号前后多斜杠": f"https://github.com//{_ACCOUNT}//{_OLD}",
    "百分号转义的仓库名": f"https://github.com/{_ACCOUNT}/%74iktok-live-translator.git",
    "百分号转义的斜杠": f"https://github.com/{_ACCOUNT}%2F{_OLD}.git",
    "百分号转义的点和斜杠": f"https://github.com/{_ACCOUNT}/%2e/{_OLD}",
    "转义两层": f"https://github.com/{_ACCOUNT}%252f{_OLD}",
    "scp 写法里的 /./": f"git@github.com:{_ACCOUNT}/./{_NEW}.git",
    "scp 写法里的 x/../": f"git@github.com:{_ACCOUNT}/x/../{_NEW}",
    "scp 写法账号前绕一圈": f"git@github.com:x/../{_ACCOUNT}/{_NEW}.git",
    "反斜杠": f"https://github.com\\{_ACCOUNT}\\{_NEW}.git",
    "名字后面再跟 /..": f"https://github.com/{_ACCOUNT}/{_OLD}.git/..",
    "名字后面跟 /. 和斜杠": f"https://github.com/{_ACCOUNT}/{_OLD}.git/.//",
}

# 正常写法：一直都认，不能认坏
_NORMAL_URLS = [
    f"https://github.com/{_ACCOUNT}/{_OLD}", f"https://github.com/{_ACCOUNT}/{_OLD}.git",
    f"https://github.com/{_ACCOUNT}/{_OLD}/", f"https://github.com/{_ACCOUNT}/{_OLD}.git/",
    f"https://www.github.com/{_ACCOUNT}/{_OLD}.git", f"http://github.com/{_ACCOUNT}/{_OLD}",
    f"git@github.com:{_ACCOUNT}/{_OLD}.git", f"git@github.com:{_ACCOUNT}/{_OLD}",
    f"ssh://git@github.com/{_ACCOUNT}/{_OLD}.git", f"ssh://git@github.com:22/{_ACCOUNT}/{_OLD}.git",
    f"ssh://git@ssh.github.com:443/{_ACCOUNT}/{_OLD}.git", f"git://github.com/{_ACCOUNT}/{_OLD}.git",
    f"https://someuser:secret@github.com/{_ACCOUNT}/{_OLD}.git",
    f"https://github.com/{_ACCOUNT.lower()}/{_OLD}.git", f"https://GitHub.COM/{_ACCOUNT}/{_OLD.upper()}.GIT",
    f"https://github.com/{_ACCOUNT}/{_NEW}", f"https://github.com/{_ACCOUNT}/{_NEW}.git/",
    f"git@github.com:{_ACCOUNT}/{_NEW}.git", f"ssh://git@github.com/{_ACCOUNT}/{_NEW}",
    f"https://github.com/{_ACCOUNT}/{_NEW.title()}.git",
]

# 不算公开：别的账号、别的仓库名（含名字只是以那两个名字开头的）、普通本机路径
_NOT_PUBLIC_URLS = [
    f"https://github.com/{_ACCOUNT}/{_OLD}-private.git", f"https://github.com/{_ACCOUNT}/{_OLD}-private",
    f"git@github.com:{_ACCOUNT}/{_OLD}-private.git", f"https://github.com/{_ACCOUNT}/{_NEW}-private.git",
    f"https://github.com/{_ACCOUNT}/{_OLD}2", f"https://github.com/{_ACCOUNT}/{_OLD}_backup",
    f"https://github.com/{_ACCOUNT}/{_OLD}.bak", f"https://github.com/{_ACCOUNT}/{_NEW}.git.bak",
    f"https://github.com/{_ACCOUNT}/{_OLD}%2dprivate.git",
    f"https://github.com/{_ACCOUNT}-other/{_OLD}.git", f"https://github.com/other{_ACCOUNT}/{_OLD}.git",
    f"https://github.com/someone/{_OLD}.git", f"https://github.com/{_ACCOUNT}/other-repo.git",
    f"https://github.com/{_ACCOUNT}/other-repo/{_OLD[:4]}",
    "https://github.com/someone/example-repo-private.git", "https://github.com/someone/else.git",
    "/some/local/backup.git", "/Users/someone/Desktop/project/repo", "../sibling/repo.git",
    "file:///tmp/backup.git", "C:\\Users\\someone\\backup.git",
]


@pytest.mark.parametrize("why", sorted(_BYPASS_URLS))
def test_oddly_written_addresses_of_the_public_repo_still_count_as_public(why):
    assert pr.is_public_remote(_BYPASS_URLS[why]), (why, _BYPASS_URLS[why])


@pytest.mark.parametrize("url", _NORMAL_URLS)
def test_normal_spellings_of_the_public_addresses_count_as_public(url):
    assert pr.is_public_remote(url), url


@pytest.mark.parametrize("url", _NOT_PUBLIC_URLS)
def test_other_accounts_other_repos_and_local_paths_are_not_public(url):
    assert not pr.is_public_remote(url), url


def test_blank_address_still_counts_as_public():
    assert pr.is_public_remote("") and pr.is_public_remote("  \n") and pr.is_public_remote(None)


def test_public_remote_names_only_trust_plainly_written_addresses(tmp_path, monkeypatch):
    """哪些远端分支算「已经公开、这次不再扫」：只认规整写法。方向和 is_public_remote 相反——
    那边认宽了只是多扫，这边认宽了会少扫。"""
    repo = tmp_path / "r"
    _git(tmp_path, "init", "-q", str(repo))
    plain = {"p1": f"https://github.com/{_ACCOUNT}/{_OLD}.git",
             "p2": f"git@github.com:{_ACCOUNT}/{_NEW}",
             "p3": f"https://github.com/{_ACCOUNT.upper()}/{_NEW}.git/"}
    odd = {"o1": f"https://github.com/{_ACCOUNT}/x/../{_OLD}.git//",
           "o2": f"https://github.com/{_ACCOUNT}/./{_NEW}.git",
           "o3": f"https://github.com/{_ACCOUNT}/{_OLD}+old.git",
           "o4": f"https://github.com/{_ACCOUNT}/{_OLD}(backup).git",
           "o5": f"https://github.com/{_ACCOUNT}/{_OLD}.git/../other.git",
           "o6": f"https://github.com/{_ACCOUNT}%2F{_NEW}.git",
           "o7": f"https://github.com/{_ACCOUNT}/{_OLD}-private.git"}
    for name, url in {**plain, **odd}.items():
        _git(repo, "remote", "add", name, url)
    assert sorted(pr._public_remote_names(cwd=str(repo))) == sorted(plain)
    for name, url in odd.items():
        if name != "o7":                                   # 往这些地址推仍然按公开算（要扫），只是不拿它们当「已公开」
            assert pr.is_public_remote(url), url
    # 一个远端的抓取地址规整、推送地址古怪：也不算
    _git(repo, "remote", "set-url", "--push", "p1", odd["o3"])
    assert "p1" not in pr._public_remote_names(cwd=str(repo))


@pytest.mark.parametrize("tail", ["+old.git", "(backup).git"])
def test_a_backup_remote_that_only_looks_like_the_public_repo_is_not_already_public(world, tail):
    """备份远端的地址只是「长得像」公开仓库（名字后面多了几个字）：先推到它、再往公开仓库推，
    备份上已有的提交不算已公开，照样要扫、照样拦。"""
    dev = world["dev"]
    backup = world["origin"].parent / ("tiktok-live-translator" + tail)
    _git(dev, "init", "-q", "--bare", "-b", "main", str(backup))
    _git(dev, "remote", "add", "backup", backup.as_posix())
    _commit(dev, "fixture.py", "HOST = 'zorbaflux'\n")
    _git(dev, "push", "-q", "--no-verify", "backup", "HEAD:refs/heads/feature")
    assert _git(dev, "rev-parse", "refs/remotes/backup/feature") == _git(dev, "rev-parse", "HEAD")
    code, out = _hook(world, _new_branch(world))
    assert code == 1 and "文件 fixture.py  命中 1 处" in out, out


def test_hook_marker_is_bumped_because_the_hook_text_changed():
    assert pr.HOOK_MARKER.endswith(" v4")
    assert pr.HOOK_MARKER in pr.HOOK_TEXT


def _hook_is_public(urls):
    """钩子里的 is_public 函数，用 /bin/sh 对每个地址跑一遍，返回 {地址: 是否公开}。"""
    text = pr.HOOK_TEXT
    func = text[text.index("is_public() {"):text.index('if [ ! -f "$SCRIPT" ] && is_public')]
    script = func + '\nwhile IFS= read -r u; do if is_public "$u"; then echo 1; else echo 0; fi; done\n'
    run = subprocess.run(["/bin/sh", "-c", script], input="\n".join(urls) + "\n", capture_output=True,
                         text=True, encoding="utf-8", timeout=60)
    assert run.returncode == 0, run.stderr
    verdicts = run.stdout.split()
    assert len(verdicts) == len(urls), (verdicts, run.stderr)
    return {u: v == "1" for u, v in zip(urls, verdicts)}


@pytest.mark.skipif(sys.platform == "win32", reason="Windows 上没有 /bin/sh，钩子本来就走 Git 自带的 sh，这里不跑")
def test_hook_shell_and_python_agree_on_every_address():
    odd = [
        f"https://github.com/{_ACCOUNT}/%7a/%2E%2e/{_OLD}", f"https://github.com/{_ACCOUNT}/%00{_OLD}",
        f"https://github.com/{_ACCOUNT}/%zz{_OLD}", f"https://github.com/%{_ACCOUNT}/{_OLD}",
        f"https://github.com/{_ACCOUNT}/{_OLD}%2f..%2f..", f"https://github.com/{_ACCOUNT}/..",
        f"/{_ACCOUNT}/{_NEW}", f"{_ACCOUNT}/{_NEW}", f"x{_ACCOUNT}/{_NEW}", f"  https://github.com/{_ACCOUNT}/{_NEW}  ",
        "../../..", ".", "/", "://",
    ]
    urls = list(dict.fromkeys(list(_BYPASS_URLS.values()) + _NORMAL_URLS + _NOT_PUBLIC_URLS + odd))
    hook = _hook_is_public(urls)
    for url in urls:
        assert hook[url] == pr.is_public_remote(url), url
    # 光看一致还不够：钩子这边也要把三类地址分对
    assert all(hook[u] for u in _BYPASS_URLS.values()) and all(hook[u] for u in _NORMAL_URLS)
    assert not any(hook[u] for u in _NOT_PUBLIC_URLS)


@pytest.mark.skipif(sys.platform == "win32", reason="Windows 上没有 /bin/sh，钩子本来就走 Git 自带的 sh，这里不跑")
def test_hook_shell_treats_blank_address_as_public():
    text = pr.HOOK_TEXT
    func = text[text.index("is_public() {"):text.index('if [ ! -f "$SCRIPT" ] && is_public')]
    run = subprocess.run(["/bin/sh", "-c", func + '\nis_public "$1" && echo 1 || echo 0', "sh", ""],
                         capture_output=True, text=True, timeout=30)
    assert run.stdout.strip() == "1"
