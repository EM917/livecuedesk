"""main.py 里崩了自己起来的接线：退出码 70 的包装、各条「他要退」的路径留记号、重启后读环境变量、接着听的顺序。
读 main.py 的语法树，不 import 它（导入时会 execv）。"""
import ast
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent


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


def test_main_wraps_main_so_an_uncaught_exception_exits_70_but_import_errors_stay_1():
    tree = _tree("main.py")
    wrapper = _function(tree, "_run_main")
    outer = [n for n in wrapper.body if isinstance(n, ast.Try)][0]
    handlers = outer.handlers
    passthrough = handlers[0]
    names = {ast.unparse(e) for e in passthrough.type.elts}
    assert names == {"SystemExit", "KeyboardInterrupt", "ImportError"}
    assert any(isinstance(s, ast.Raise) for s in passthrough.body)          # 放过：原样往外抛，退出码还是 1 / 0
    assert ast.unparse(handlers[-1].type) == "BaseException"
    exits = _calls(handlers[-1], "os._exit")
    assert [ast.unparse(c.args[0]) for c in exits] == ["crash_exit.EXIT_CRASH"]
    assert "flush_evidence" in ast.unparse(handlers[-1])
    # __main__ 块调的是这个包装
    main_block = [n for n in tree.body if isinstance(n, ast.If) and "__main__" in ast.unparse(n.test)][0]
    assert [ast.unparse(c) for c in _calls(main_block, "_run_main")] == ["_run_main()"]


def test_backend_exits_1_for_startup_failure_and_import_error_and_70_for_other_exceptions():
    backend = _function(_tree("main.py"), "backend")
    handlers = [h for t in ast.walk(backend) if isinstance(t, ast.Try) for h in t.handlers]
    by_type = {ast.unparse(h.type): h for h in handlers}
    system_exit = by_type["SystemExit"]
    assert [ast.unparse(c.args[0]) for c in _calls(system_exit, "os._exit")] == ["1"]
    other = by_type["Exception"]
    arg = ast.unparse(_calls(other, "os._exit")[0].args[0])
    assert arg == "1 if isinstance(exc, ImportError) else crash_exit.EXIT_CRASH"


@pytest.mark.parametrize("name", ["_exit_again", "_exit_stuck", "_shutdown_on_signal"])
def test_every_quit_path_in_main_leaves_the_quit_intent(name):
    func = _function(_tree("main.py"), name)
    assert len(_calls(func, "crash_exit.mark_quit_intent")) == 1


def test_the_keyboard_interrupt_branch_leaves_the_quit_intent():
    main = _function(_tree("main.py"), "main")
    handler = [h for t in ast.walk(main) if isinstance(t, ast.Try) for h in t.handlers
               if h.type is not None and ast.unparse(h.type) == "KeyboardInterrupt"][0]
    assert len(_calls(handler, "crash_exit.mark_quit_intent")) == 1


def test_the_restart_note_is_read_before_the_crash_handlers_and_hung_on_args():
    main = _function(_tree("main.py"), "main")
    text = ast.unparse(main)
    assert text.index("crash_exit.take_restart_note(os.environ)") < text.index("crash_exit.install_crash_handlers()")
    assert "args.restart_note = restart_note" in text


def test_recover_unclosed_audits_passes_quiet_sec_only_for_a_crash_restart(monkeypatch):
    main_async = _function(_tree("main.py"), "main_async")
    text = ast.unparse(main_async)
    assert "_recover_unclosed_audits(args.port, quiet_sec=5 if getattr(args, 'restart_note', None) else None)" in text
    recover = _function(_tree("main.py"), "_recover_unclosed_audits")
    assert "**extra" in ast.unparse(recover) and "extra = {} if quiet_sec is None else" in ast.unparse(recover)


def test_the_resume_chain_prefers_the_update_marker_and_discards_the_crash_marker_then():
    main_async = _function(_tree("main.py"), "main_async")
    text = ast.unparse(main_async)
    a = text.index("pipeline.resume_after_update()")
    b = text.index("pipeline.discard_live_marker()")
    c = text.index("pipeline.resume_after_crash(")
    assert a < b < c


def test_a_normal_start_deletes_the_leftover_live_marker_after_the_resume_chain():
    # 直播中记号里有直播间地址和带签名的流地址：没人接着听的那条路（普通启动）要把它删掉，不留到下一场
    main_async = _function(_tree("main.py"), "main_async")
    text = ast.unparse(main_async)
    last = text.rindex("pipeline.discard_live_marker()")
    assert last > text.index("pipeline.resume_after_crash(")
    assert last < text.index("Enter a live link to start.")


def test_discarding_the_live_marker_removes_the_file_and_tolerates_a_missing_one(tmp_path, monkeypatch):
    from app import crash_exit
    from tests.test_resilience_stream import make_pipeline
    p, _server = make_pipeline(monkeypatch, tmp_path)
    marker = tmp_path / "live-now.json"
    monkeypatch.setattr(crash_exit, "live_marker_path", lambda: marker)
    marker.write_text('{"url": "https://example.invalid/live"}', encoding="utf-8")
    p.discard_live_marker()
    assert not marker.exists()
    p.discard_live_marker()              # 已经没有了也不抛
    assert not marker.exists()


def test_a_failing_crash_resume_only_warns_and_falls_back_to_open_only(capsys):
    """崩后接着听那一步自己抛了：终端一行警告、返回 False（调用处照只开界面走），程序不因此退出（强复查 C 建议 2）。
    取消照旧往外抛；没出错时原样交回结果。调用处确实经过这一层。"""
    import asyncio

    func = _function(_tree("main.py"), "_resume_or_open_only")
    namespace = {"asyncio": asyncio}
    exec(compile(ast.Module(body=[func], type_ignores=[]), "main.py", "exec"), namespace)
    guarded = namespace["_resume_or_open_only"]

    async def boom():
        raise RuntimeError("x")

    async def fine():
        return True

    async def cancelled():
        raise asyncio.CancelledError()

    assert asyncio.run(guarded(boom())) is False
    where = "test_crash_wiring.py:{}".format(boom.__code__.co_firstlineno + 1)     # boom 里 raise 那一行
    assert "[警告] 崩溃后接着听这一步出错（RuntimeError @ {}），这次只打开界面".format(where) in capsys.readouterr().out
    assert asyncio.run(guarded(fine())) is True
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(guarded(cancelled()))
    text = ast.unparse(_function(_tree("main.py"), "main_async"))
    assert "await _resume_or_open_only(pipeline.resume_after_crash(" in text
