"""每场回顾的接线（app/pipeline_recap.py）：「记录与系统」里那一行的摘要、recap_get 的整页回包、收尾时重算、手机和浮窗收不到。
审计文件写在 conftest 换过的临时 LOG_DIR 里（手写的 JSONL，内容虚构）。"""
import asyncio
import inspect
import json
import threading
from types import SimpleNamespace

from app import audit, i18n, viewer
from app.pipeline import Pipeline
from app.server import FLOAT_CONFIG_KEYS, FLOAT_TYPES, CaptionServer

STATS = dict(breaks=3, audio_sec=6800.0, monitored_sec=7300.0, heard_span_sec=7200.0, comments_received=5)


class RecordingServer(CaptionServer):
    def __init__(self):
        super().__init__(port=0)
        self.sent = []

    async def broadcast(self, msg):
        self.sent.append(msg)
        return await super().broadcast(msg)

    def of_type(self, mtype):
        return [m for m in self.sent if m.get("type") == mtype]


def make():
    p = Pipeline.__new__(Pipeline)
    p.server = RecordingServer()
    p._bg_tasks = set()
    p.audit = None
    p._init_recap()
    return p


def ask(p, msg):
    """发一条 recap_get：控制消息不交回协程（服务端不等它），回包在后台任务里，这里等它们跑完。"""
    async def go():
        assert p.handle_control(msg) is None
        await asyncio.gather(*list(p._bg_tasks))
    asyncio.run(go())


def write_session(name, day, caption="Esta crema quita las manchas"):
    folder = audit.LOG_DIR
    folder.mkdir(parents=True, exist_ok=True)
    started, ended = "2026-11-%02dT20:00:00" % day, "2026-11-%02dT22:00:00" % day
    records = [dict({"streamer": "fictional"}, type="session_start", started_at=started),
               {"type": "segment", "seq": 1, "text": caption, "hits": []},
               dict({"type": "session_end", "ended_at": ended, "reason": "user_stop"}, **STATS)]
    path = folder / (name + ".jsonl")
    path.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in records) + "\n", encoding="utf-8")
    return path


def test_the_summary_is_published_once_and_only_when_it_changes():
    write_session("session-20261125-200000", 25)
    p = make()
    assert p.server.config["recap_summary"] is None
    asyncio.run(p._publish_recap_summary())
    info = p.server.config["recap_summary"]
    assert info == {"id": "session-20261125-200000", "started_at": "2026-11-25T20:00:00", "duration_sec": 7200,
                    "complete": True, "heard_pct": 94, "breaks": 2}
    sent = [m for m in p.server.sent if m.get("type") == "config" and "recap_summary" in m]
    assert len(sent) == 1 and sent[0]["recap_summary"] == info
    asyncio.run(p._publish_recap_summary())
    assert len([m for m in p.server.sent if "recap_summary" in m]) == 1


def test_no_sessions_means_no_summary_and_no_broadcast():
    p = make()
    asyncio.run(p._publish_recap_summary())
    assert p.server.config["recap_summary"] is None and p.server.sent == []


def test_the_session_in_progress_is_not_listed():
    write_session("session-20261124-200000", 24)
    live = write_session("session-20261125-200000", 25)
    p = make()
    p.audit = SimpleNamespace(path=live)
    asyncio.run(p._publish_recap_summary())
    assert p.server.config["recap_summary"]["id"] == "session-20261124-200000"


def test_recap_get_without_an_id_answers_with_the_latest_session_and_the_list():
    write_session("session-20261124-200000", 24)
    write_session("session-20261125-200000", 25)
    p = make()
    ask(p, {"type": "recap_get"})
    (reply,) = p.server.of_type("recap")
    assert reply["asked"] == "latest" and reply["recap"]["id"] == "session-20261125-200000"
    assert [r["id"] for r in reply["list"]] == ["session-20261125-200000", "session-20261124-200000"]


def test_recap_get_with_an_id_answers_for_that_session_and_echoes_what_was_asked():
    write_session("session-20261124-200000", 24)
    write_session("session-20261125-200000", 25)
    p = make()
    ask(p, {"type": "recap_get", "id": "session-20261124-200000"})
    (reply,) = p.server.of_type("recap")
    assert reply["asked"] == "session-20261124-200000" and reply["recap"]["id"] == "session-20261124-200000"
    assert len(reply["list"]) == 2


def test_an_unknown_or_malformed_id_gets_no_recap_but_still_the_list():
    write_session("session-20261125-200000", 25)
    p = make()
    for bad in ("session-20990101-000000", "../../etc/passwd"):
        ask(p, {"type": "recap_get", "id": bad})
    for reply in p.server.of_type("recap"):
        assert reply["recap"] is None and len(reply["list"]) == 1
    assert p.server.of_type("recap")[0]["asked"] == "session-20990101-000000"
    ask(p, {"type": "recap_get", "id": 7})     # 不是字符串的 id 当成没带：回最近一场
    last = p.server.of_type("recap")[-1]
    assert last["asked"] == "latest" and last["recap"]["id"] == "session-20261125-200000"


def test_the_reply_has_no_caption_text():
    write_session("session-20261125-200000", 25, caption="Texto secreto de la locutora")
    p = make()
    ask(p, {"type": "recap_get"})
    asyncio.run(p._publish_recap_summary())
    assert "Texto secreto" not in json.dumps(p.server.sent, ensure_ascii=False)


def test_no_sessions_gives_an_empty_reply_not_an_error():
    p = make()
    ask(p, {"type": "recap_get"})
    (reply,) = p.server.of_type("recap")
    assert reply["list"] == [] and reply["recap"] is None


def test_a_read_failure_is_said_once_and_still_answers(monkeypatch, capsys):
    from app import session_recap

    def boom(*a, **k):
        raise OSError("disk")
    monkeypatch.setattr(session_recap, "list_recaps", boom)
    p = make()
    ask(p, {"type": "recap_get"})
    ask(p, {"type": "recap_get"})
    asyncio.run(p._publish_recap_summary())
    assert capsys.readouterr().out.count("每场回顾没能读出来") == 1
    assert all(r["recap"] is None and r["list"] == [] for r in p.server.of_type("recap"))


def test_kick_recomputes_in_the_background_and_a_second_kick_while_running_reruns_once():
    write_session("session-20261124-200000", 24)
    p = make()

    async def go():
        p._kick_recap_summary()
        p._kick_recap_summary()                       # 还在算：只记一笔
        assert p._recap_dirty is True
        await asyncio.gather(*list(p._bg_tasks))
        write_session("session-20261125-200000", 25)
        p._kick_recap_summary()
        await asyncio.gather(*list(p._bg_tasks))
    asyncio.run(go())
    assert p.server.config["recap_summary"]["id"] == "session-20261125-200000"


def test_kick_on_a_half_built_pipeline_never_raises():
    p = Pipeline.__new__(Pipeline)
    p._kick_recap_summary()


def test_both_ways_of_closing_a_session_kick_the_summary_outside_the_transcript_branch():
    for fn in (Pipeline._stop_locked, Pipeline._end_session):
        lines = inspect.getsource(fn).splitlines()
        assert sum(line.count("_kick_recap_summary()") for line in lines) == 1
        kick = next(i for i, line in enumerate(lines) if "_kick_recap_summary()" in line)
        branch = max(i for i, line in enumerate(lines[:kick]) if line.strip() == "if closed_transcript:")

        def indent(line):
            return len(line) - len(line.lstrip())
        ended = [line for line in lines[branch + 1:kick + 1]
                 if line.strip() and not line.strip().startswith("#") and indent(line) <= indent(lines[branch])]
        assert ended, fn.__name__            # kick 之前 if closed_transcript 的缩进块已经结束：它不在块里面


def test_phone_viewing_and_the_float_window_never_get_recap():
    assert "recap" in i18n.DATA_ONLY and "recap" not in viewer.ALLOW
    assert viewer.filter_payload({"type": "recap", "recap": {"id": "x"}, "list": []}) is None
    assert "recap" not in FLOAT_TYPES and "recap_summary" not in FLOAT_CONFIG_KEYS
    assert "recap" not in i18n.UI_FIELDS


def _startup_flash_block():
    """main.py 的 main_async 里那段「不是演示模式才接闪购、才算回顾摘要」的真代码（读语法树取出来，不 import main——
    它导入时会 execv）。返回一个 async 函数 run(args, pipeline)：真的把那几行跑一遍。"""
    import ast
    from pathlib import Path

    src = (Path(__file__).resolve().parent.parent / "main.py").read_text(encoding="utf-8")
    fn = next(n for n in ast.parse(src).body if isinstance(n, ast.AsyncFunctionDef) and n.name == "main_async")
    node = next(n for n in ast.walk(fn)
                if isinstance(n, ast.If) and ast.unparse(n.test) == "not args.demo"
                and "attach_flash_sale" in ast.unparse(n))
    wrapper = ast.parse("async def run(args, pipeline):\n    pass\n")
    wrapper.body[0].body = [node]
    ast.fix_missing_locations(wrapper)
    scope = {}
    exec(compile(wrapper, "main.py:startup-flash-block", "exec"), scope)
    return scope["run"]


def test_startup_does_not_wait_for_the_summary_even_if_it_hangs():
    """审计文件多、摘要算得慢（这里让它永远算不完）时，启动这一段必须照样很快走完；摘要在后台任务里（真调了、没等）。"""
    run_block = _startup_flash_block()
    p = make()
    calls = []

    async def attach():
        calls.append("attach")

    async def hang():
        calls.append("summary-started")
        await asyncio.Event().wait()

    p.attach_flash_sale = attach
    p._publish_recap_summary = hang

    async def go():
        await asyncio.wait_for(run_block(SimpleNamespace(demo=False), p), timeout=2)   # 等了摘要就会在这里超时、红
        await asyncio.sleep(0)                                                          # 让后台任务跑起来
        started = list(calls)
        pending = [t for t in p._bg_tasks if not t.done()]
        for t in pending:
            t.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        return started, len(pending)

    started, pending = asyncio.run(go())
    assert started == ["attach", "summary-started"] and pending == 1


def test_demo_mode_does_not_ask_for_the_summary():
    run_block = _startup_flash_block()
    p = make()
    calls = []

    async def attach():
        calls.append("attach")

    async def summary():
        calls.append("summary")

    p.attach_flash_sale = attach
    p._publish_recap_summary = summary

    async def go():
        await run_block(SimpleNamespace(demo=True), p)
        await asyncio.sleep(0)
        await asyncio.gather(*list(p._bg_tasks))
    asyncio.run(go())
    assert calls == [] and p.server.config["recap_summary"] is None


def test_demo_mode_reads_no_real_record_for_the_page_or_the_summary(monkeypatch):
    """--demo（拿来截图、录屏）：点开回顾、翻到某一场、算摘要，都不读审计，回的都是空的（强复查 E 必改 1）。"""
    from app import session_recap

    write_session("session-20261125-200000", 25)
    calls = []
    real_list = session_recap.list_recaps
    monkeypatch.setattr(session_recap, "list_recaps", lambda *a, **k: calls.append("list") or real_list(*a, **k))
    monkeypatch.setattr(session_recap, "recap_of", lambda *a, **k: calls.append("recap") or None)
    p = make()
    p.args = SimpleNamespace(demo=True)
    ask(p, {"type": "recap_get"})
    ask(p, {"type": "recap_get", "id": "session-20261125-200000"})
    asyncio.run(p._publish_recap_summary())
    assert calls == []
    replies = p.server.of_type("recap")
    assert [r["asked"] for r in replies] == ["latest", "session-20261125-200000"]
    assert all(r["list"] == [] and r["recap"] is None for r in replies)
    assert p.server.config["recap_summary"] is None
    assert [m for m in p.server.sent if m.get("type") == "config"] == []
    p.args.demo = False                       # 不是演示：照常读
    ask(p, {"type": "recap_get"})
    assert "list" in calls and len(p.server.of_type("recap")[-1]["list"]) == 1


def test_recap_get_returns_at_once_and_answers_later(monkeypatch):
    from app import session_recap

    gate = threading.Event()
    real_list = session_recap.list_recaps

    def slow(*a, **k):
        gate.wait(10)
        return real_list(*a, **k)
    monkeypatch.setattr(session_recap, "list_recaps", slow)
    write_session("session-20261125-200000", 25)
    p = make()

    async def go():
        try:
            assert p.handle_control({"type": "recap_get"}) is None
            assert len(p._bg_tasks) == 1 and not next(iter(p._bg_tasks)).done()
            assert p.server.of_type("recap") == []
        finally:
            gate.set()
        await asyncio.gather(*list(p._bg_tasks))
    asyncio.run(go())
    (reply,) = p.server.of_type("recap")
    assert reply["asked"] == "latest"


def test_a_session_that_fails_to_read_still_sends_the_list(monkeypatch, capsys):
    from app import session_recap

    write_session("session-20261125-200000", 25)

    def boom(*a, **k):
        raise RuntimeError("bad file")
    monkeypatch.setattr(session_recap, "recap_of", boom)
    p = make()
    ask(p, {"type": "recap_get"})
    (reply,) = p.server.of_type("recap")
    assert len(reply["list"]) == 1 and reply["recap"] is None
    assert capsys.readouterr().out.count("每场回顾没能读出来") == 1
