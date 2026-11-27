"""app/crash_exit.py：退出码、「我要退」记号、看护重启后读环境变量、崩溃栈文件的清理；以及 main.py、
window_close.py 里这些东西接上的地方（读源码的语法树，不 import main——它导入时会 execv）。"""
import ast
import json
import os
import threading
from pathlib import Path

import pytest

from app import crash_exit, supervisor

ROOT = Path(__file__).resolve().parent.parent


# ---- 常量和看护的是同一份 -----------------------------------------------------------------------

def test_exit_code_and_window_agree_with_the_supervisor():
    assert crash_exit.EXIT_CRASH == 70 == supervisor.EXIT_CRASH
    assert crash_exit.RESTART_WINDOW_SEC == supervisor.WINDOW_SEC


def test_the_named_constants_have_the_values_the_spec_gave():
    assert (crash_exit.LIVE_BEAT_EVERY_TICKS, crash_exit.LIVE_BEAT_MAX_AGE_SEC,
            crash_exit.RESUME_MIN_RAN_SEC, crash_exit.RESTART_WINDOW_SEC) == (3, 120, 60, 600)


def test_the_quit_intent_file_is_the_same_file_for_both_sides():
    assert crash_exit.quit_intent_path() == supervisor.quit_intent_path()
    assert supervisor.QUIT_INTENT_NAME == crash_exit.quit_intent_path().name
    assert supervisor.RESTART_ENV_KEYS == crash_exit.RESTART_ENV_KEYS


def test_paths_are_computed_each_time(monkeypatch, tmp_path):
    monkeypatch.setattr(crash_exit, "logs_dir", lambda: tmp_path / "x")
    assert crash_exit.live_marker_path() == tmp_path / "x" / "live-now.json"
    assert crash_exit.quit_intent_path() == tmp_path / "x" / "quit-intent.json"
    assert crash_exit.crash_dir() == tmp_path / "x"


# ---- take_restart_note ---------------------------------------------------------------------------

def test_take_restart_note_returns_ints_and_removes_all_five_variables():
    env = {"TLT_CRASH_RESTART": "1", "TLT_RESTART_NO": "2", "TLT_PREV_PID": "123", "TLT_PREV_EXIT": "-11",
           "TLT_PREV_RAN_SEC": "97", "KEEP": "x"}
    note = crash_exit.take_restart_note(env)
    assert note == {"restart_no": 2, "prev_pid": 123, "prev_exit": -11, "prev_ran_sec": 97}
    assert all(type(v) is int for v in note.values())
    assert env == {"KEEP": "x"}


def test_take_restart_note_is_none_without_the_flag_but_still_clears_the_rest():
    env = {"TLT_RESTART_NO": "2", "TLT_PREV_PID": "1"}
    assert crash_exit.take_restart_note(env) is None
    assert env == {}
    assert crash_exit.take_restart_note({}) is None
    assert crash_exit.take_restart_note({"TLT_CRASH_RESTART": "0"}) is None


def test_values_that_are_not_integers_become_none():
    env = {"TLT_CRASH_RESTART": "1", "TLT_RESTART_NO": "two", "TLT_PREV_PID": "1.5", "TLT_PREV_EXIT": "",
           "TLT_PREV_RAN_SEC": " 42 "}
    assert crash_exit.take_restart_note(env) == {"restart_no": None, "prev_pid": None, "prev_exit": None,
                                                  "prev_ran_sec": 42}


def test_take_restart_note_clears_the_real_environment(monkeypatch):
    monkeypatch.setenv("TLT_CRASH_RESTART", "1")
    monkeypatch.setenv("TLT_RESTART_NO", "1")
    note = crash_exit.take_restart_note()
    assert note["restart_no"] == 1
    assert not any(k in os.environ for k in crash_exit.RESTART_ENV_KEYS)
    assert crash_exit.take_restart_note() is None       # 读过一次就没了：之后的 execv 不会再被当成崩溃重启


# ---- mark_quit_intent ----------------------------------------------------------------------------

def test_mark_quit_intent_writes_pid_and_time():
    assert crash_exit.mark_quit_intent() is True
    record = json.loads(crash_exit.quit_intent_path().read_text(encoding="utf-8"))
    assert record["pid"] == os.getpid() and isinstance(record["at"], float)


def test_mark_quit_intent_never_raises(monkeypatch, tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("x", encoding="utf-8")
    monkeypatch.setattr(crash_exit, "logs_dir", lambda: blocker / "logs")      # 上一级是文件：建不了目录
    assert crash_exit.mark_quit_intent() is False


# ---- 崩溃栈文件的清理 -----------------------------------------------------------------------------

def _touch(directory, name, text="", mtime=None):
    path = directory / name
    path.write_text(text, encoding="utf-8")
    if mtime is not None:
        os.utime(str(path), (mtime, mtime))
    return path


def test_cleanup_removes_empty_files_of_dead_processes_and_keeps_live_ones(tmp_path):
    dead = _touch(tmp_path, "crash-20261120-100000-111.txt")
    alive = _touch(tmp_path, "crash-20261120-100000-222.txt")
    full = _touch(tmp_path, "crash-20261120-100000-333.txt", "Fatal Python error")
    crash_exit.cleanup_crash_files(tmp_path, alive=lambda pid: pid == 222)
    assert not dead.exists() and alive.exists() and full.exists()


def test_cleanup_keeps_only_the_newest_ten_non_empty_files(tmp_path):
    files = [_touch(tmp_path, "crash-20261120-1000{:02d}-{}.txt".format(i, 1000 + i), "stack", mtime=1000 + i)
             for i in range(13)]
    crash_exit.cleanup_crash_files(tmp_path, alive=lambda pid: True)
    left = sorted(p.name for p in tmp_path.glob("crash-*.txt"))
    assert len(left) == 10
    assert files[0].name not in left and files[2].name not in left and files[3].name in left


def test_cleanup_ignores_a_missing_directory(tmp_path):
    crash_exit.cleanup_crash_files(tmp_path / "nope")


def test_install_crash_handlers_writes_the_file_and_does_not_block_startup(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(crash_exit.faulthandler, "enable", lambda **kw: calls.append(kw))
    monkeypatch.setattr(threading, "excepthook", threading.excepthook)       # 退出时还原
    monkeypatch.setitem(crash_exit._STATE, "file", None)
    path = crash_exit.install_crash_handlers()
    assert path is not None and path.parent == crash_exit.crash_dir() and path.name.startswith("crash-")
    assert calls and calls[0]["all_threads"] is True
    crash_exit._STATE["file"].close()


def test_install_crash_handlers_does_not_raise_when_the_file_cannot_be_opened(monkeypatch, tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("x", encoding="utf-8")
    monkeypatch.setattr(crash_exit, "logs_dir", lambda: blocker / "logs")
    monkeypatch.setattr(crash_exit.faulthandler, "enable", lambda **kw: pytest.fail("不该开"))
    monkeypatch.setattr(threading, "excepthook", threading.excepthook)
    assert crash_exit.install_crash_handlers() is None


# ---- window_close.py 接线（读语法树）------------------------------------------------------------------------

def _tree(path):
    return ast.parse((ROOT / path).read_text(encoding="utf-8"))


def _function(tree, name):
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name:
            return node
    raise AssertionError(name)


def _calls(node, dotted):
    found = []
    for sub in ast.walk(node):
        if isinstance(sub, ast.Call):
            f = sub.func
            text = ast.unparse(f)
            if text == dotted:
                found.append(sub)
    return found


def test_closing_the_window_leaves_the_quit_intent_before_finishing():
    run = _function(_tree("app/window_close.py"), "_run")
    first = run.body[0]
    assert "crash_exit.mark_quit_intent" in ast.unparse(first)


def test_window_close_calls_it_even_in_the_fake_exit_path(monkeypatch):
    from app.window_close import FinishOnce

    exits = []
    FinishOnce(lambda **kw: None, exit_fn=exits.append).finish()
    assert exits == [0] and crash_exit.quit_intent_path().exists()
