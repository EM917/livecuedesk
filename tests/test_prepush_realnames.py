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
    _git(tmp_path, "clone", "-q", str(origin), str(dev))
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
    for tool in ("git", "tr"):                       # 钩子要用的非 Python 工具；PATH 里不放 python3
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
