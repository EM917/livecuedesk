"""测试总网（tests/conftest.py 的 _glossary_net）对 pytest 清理旧临时目录的豁免只开一道窄缝，这里钉住宽窄。

背景：pytest 清以前留下的临时目录（_pytest/pathlib.py 的 rm_rf / maybe_delete_a_numbered_dir → shutil.rmtree）
用「目录句柄 + 相对名字」os.open 旧用例造在里面的 banned_terms.txt；审计事件里看不到句柄，总网按仓库根拼，
曾时有时无地误报成「碰了真实词表」。豁免要同时满足：open、相对路径、只读、栈里有 shutil 的 rmtree、
栈里有 pytest 清旧目录那几层；少一样照旧算命中。
最后那张参数表直接把假事件喂给钩子、用文件名和函数名伪造调用栈：字样检查，挡不住存心绕的，只钉判定本身。
试网用的文件名（前缀是 banned_terms.txt，但仓库里没有）都不存在：读不到真实内容，也不在仓库里留下东西。"""
import os
import shutil
import sys

import pytest
from _pytest import pathlib as pytest_pathlib

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ABSENT = "banned_terms.txt-cleanup-probe-absent"


def _conftest():
    for mod in list(sys.modules.values()):
        if getattr(mod, "_is_pytest_old_dir_cleanup", None) is not None and hasattr(mod, "_glossary_net"):
            return mod
    raise AssertionError("找不到 tests/conftest.py")


@pytest.fixture
def probe(monkeypatch, glossary_net):
    """包一层豁免判定，记下每次被问到的 (事件, 名字, 答案)；只有已判成命中的事件才会问到。"""
    mod = _conftest()
    real = mod._is_pytest_old_dir_cleanup
    asked = []

    def spy(event, args):
        answer = real(event, args)
        asked.append((event, args[0], answer))
        return answer

    monkeypatch.setattr(mod, "_is_pytest_old_dir_cleanup", spy)
    return asked, glossary_net


def _frame(filename, func_name, inner):
    """造一层文件名、函数名都指定的调用栈，里面调 inner()。"""
    ns = {}
    exec(compile("def {}(f):\n    return f()\n".format(func_name), filename, "exec"), ns)
    return lambda: ns[func_name](inner)


@pytest.mark.skipif(not shutil.rmtree.avoids_symlink_attacks,
                    reason="这个系统的 rmtree 不走按目录句柄 os.open 那条路（Windows）")
@pytest.mark.parametrize("cleaner", ["rm_rf", "maybe_delete_a_numbered_dir"])
def test_a_pytest_cleanup_opening_an_old_banned_terms_entry_is_not_a_hit(cleaner, tmp_path, probe, monkeypatch):
    """真调 pytest 的清理函数，删一个里面有 banned_terms.txt 条目（目录；rmtree 按句柄去 os.open 它）的目录。"""
    asked, hits = probe
    monkeypatch.chdir(REPO)
    old = tmp_path / "old-run"
    (old / "run" / "banned_terms.txt").mkdir(parents=True)
    (old / "run" / "banned_terms.txt" / "x").write_text("x")
    getattr(pytest_pathlib, cleaner)(old)
    assert not old.exists()                                              # 防空转：清理真的跑了
    seen = [a for a in asked if a[1] == "banned_terms.txt"]
    assert seen and all(answer is True for _e, _n, answer in seen)       # 钩子真的被问到过、且被豁免
    assert hits == []


def test_reading_the_real_banned_terms_with_a_relative_name_from_the_repo_root_is_a_hit(probe, monkeypatch):
    asked, hits = probe
    monkeypatch.chdir(REPO)
    assert not os.path.exists(ABSENT)
    with pytest.raises(OSError):
        open(ABSENT, "rb")
    assert asked == [("open", ABSENT, False)]                            # 防空转：真的被问到、答案是不豁免
    assert [(e, rel) for _t, e, rel in hits] == [("open", ABSENT)]


@pytest.mark.skipif(not shutil.rmtree.avoids_symlink_attacks,
                    reason="这个系统的 rmtree 不走按目录句柄 os.open 那条路（Windows）")
def test_a_test_calling_shutil_rmtree_itself_on_a_same_named_entry_is_still_a_hit(tmp_path, probe, monkeypatch):
    """不经 pytest 的清理函数：栈里有 shutil 的 rmtree、没有 pytest 清旧目录那几层。"""
    asked, hits = probe
    monkeypatch.chdir(REPO)
    (tmp_path / "mine" / "banned_terms.txt").mkdir(parents=True)
    shutil.rmtree(tmp_path / "mine")
    assert not (tmp_path / "mine").exists()                              # 防空转：真的删了
    assert ("open", "banned_terms.txt", False) in asked                  # 钩子被问到、答案是不豁免
    assert [(e, rel) for _t, e, rel in hits] == [("open", "banned_terms.txt")]


@pytest.mark.parametrize("stack, name, flags, exempt", [
    ("both", ABSENT, os.O_RDONLY, True),                                 # 四样齐全：唯一豁免的
    ("pytest_only", ABSENT, os.O_RDONLY, False),                         # 缺 shutil 的 rmtree
    ("shutil_only", ABSENT, os.O_RDONLY, False),                         # 缺 pytest 清旧目录
    ("both", ABSENT, os.O_RDWR, False),                                  # 带写
    ("both", ABSENT, os.O_WRONLY, False),
    ("both", ABSENT, os.O_RDONLY | os.O_CREAT, False),                   # 带建
    ("both", ABSENT, os.O_RDONLY | os.O_TRUNC, False),                   # 带截断
    ("both", os.path.join(REPO, ABSENT), os.O_RDONLY, False),            # 绝对路径
])
def test_the_exemption_needs_every_one_of_its_conditions(stack, name, flags, exempt, probe, monkeypatch):
    """直接把 os.open 形状的假 open 事件 (路径, None, flags) 喂给钩子；不真的打开任何东西。"""
    asked, hits = probe
    monkeypatch.chdir(REPO)
    net = _conftest()._glossary_net
    inner = lambda: net("open", (name, None, flags))                     # noqa: E731
    if stack in ("both", "shutil_only"):
        inner = _frame(shutil.__file__, "rmtree", inner)
    if stack in ("both", "pytest_only"):
        inner = _frame(pytest_pathlib.__file__, "rm_rf", inner)
    inner()
    assert [(e, n) for e, n, _a in asked] == [("open", name)]            # 防空转：被判成命中、真的问到了
    assert (hits == []) is exempt
    assert not os.path.exists(os.path.join(REPO, ABSENT))


def test_a_directory_handle_style_name_inside_the_net_is_never_exempt_for_other_events(probe, monkeypatch):
    """只豁免 open：改名照旧算命中。

    喂一个 os.rename 事件 (源, 目标, -1, -1)：参数个数和 open 一样多，目标名里没有 w/a/x/+，
    栈里两层也都造齐。这样如果判定函数不再先看「是不是 open」，它会把这条当成只读的相对路径而豁免，这条就红；
    （以前喂只有两个参数的 os.remove，判定函数取第三个参数会抛错，被当成命中，改坏了也照样绿。）"""
    asked, hits = probe
    monkeypatch.chdir(REPO)
    net = _conftest()._glossary_net
    inner = _frame(shutil.__file__, "rmtree", _frame(pytest_pathlib.__file__, "rm_rf",
                                                      lambda: net("os.rename", (ABSENT, "b", -1, -1))))
    inner()
    assert [(e, n) for e, n, _a in asked] == [("os.rename", ABSENT)]    # 防空转：被判成命中、真的问到了
    assert [(e, rel) for _t, e, rel in hits] == [("os.rename", ABSENT)]
