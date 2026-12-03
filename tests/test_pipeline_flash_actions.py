"""闪购控制的本机动作记录接线（app/pipeline_flash.py 写 app/action_log.py，docs/flash-sale.md §14）。

和 test_pipeline_flash.py 一样：POST 换成记账的假的（或本机临时端口上的假闪购助手），密钥是假值，绝不碰真的 9334。
记录写进 tmp_path 里的 rec/（环境变量 TLT_ACTION_LOG_DIR）。时间和编号的随机数钉死，编号才逐字节可比。
"""
import asyncio
import copy
import itertools
import json
import re
import time

import pytest

from app import flash_sale as fs
from app.server import CONTROL_SOURCE
from tests.test_flash_sale_control import fake_helper, serving
from tests.test_pipeline_flash import (ACCEPTED, ARM_ID, FAKE_TOKEN, FakePost, FakeToken, control_pipeline, out_lines,
                                       poll, press, results, sample, tap)

NOW = 1_800_000_000.0
CMD_RE = re.compile(r"tlt-[0-9]{8}-[0-9]{6}-[0-9a-f]{4}")


@pytest.fixture(autouse=True)
def start_gate_open(monkeypatch):
    monkeypatch.setattr(fs, "START_ENABLED", True)


@pytest.fixture(autouse=True)
def record_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("TLT_ACTION_LOG_DIR", str(tmp_path / "rec"))


def doc(name="running", version="0.11.3", **changes):
    value = copy.deepcopy(sample(name))
    value["app_version"] = version
    value.update(changes)
    return value


def build(tmp_path, post=None, version="0.11.3", first="running"):
    p, clock = control_pipeline(tmp_path, post=post)
    p._flash_now = lambda: NOW
    counter = itertools.count(0x1000)
    p._flash_rand = lambda: next(counter)
    poll(p, clock, doc(first, version))
    return p, clock


def rows(tmp_path):
    out = []
    for path in sorted((tmp_path / "rec").glob("actions-*.jsonl")):
        out += [json.loads(line) for line in path.read_text(encoding="ascii").splitlines()]
    return out


def of(tmp_path, kind):
    return [r for r in rows(tmp_path) if r["kind"] == kind]


# ---- 停止、开始、继续：编号、请求体、记录 -----------------------------------------------------------

def test_stop_on_a_new_helper_sends_the_id_and_writes_request_and_result(tmp_path, capsys):
    post = FakePost()
    p, clock = build(tmp_path, post)
    capsys.readouterr()
    press(p, clock, "stop")
    (cmd,) = post.request_ids
    assert CMD_RE.fullmatch(cmd) and cmd.startswith("tlt-20270115-")
    (req,) = of(tmp_path, "request")
    (res,) = of(tmp_path, "result")
    assert req["cmd"] == res["cmd"] == cmd and req["action"] == res["action"] == "stop"
    assert req["with_id"] is True and req["rejected"] is False and req["origin"] == "page"
    assert req["app_version"] == "0.11.3" and req["prev_cmd"] is None
    assert res["ok"] is True and res["error"] is None and res["tries"] == 1 and res["rejected"] is False
    assert out_lines(capsys) == ["[信息] 闪购助手：中控请求停止 → 已接受（编号 {}）".format(cmd)]
    assert results(p) == [dict(ACCEPTED, action="stop")]


@pytest.mark.parametrize("version", ["0.9.9", "0.7.2", "0.9.2.1"])
def test_an_old_helper_gets_the_old_request_and_the_terminal_line_is_unchanged(tmp_path, capsys, version):
    post = FakePost()
    p, clock = build(tmp_path, post, version=version)
    capsys.readouterr()
    press(p, clock, "stop")
    assert post.request_ids == [None] and post.calls == [("stop", FAKE_TOKEN, p._flash_ctl_base)]
    assert out_lines(capsys) == ["[信息] 闪购助手：中控请求停止 → 已接受"]
    (req,) = of(tmp_path, "request")
    assert req["with_id"] is False and CMD_RE.fullmatch(req["cmd"])
    assert of(tmp_path, "result")[0]["cmd"] == req["cmd"]


@pytest.mark.parametrize("action", ["start", "resume"])
def test_start_and_resume_carry_the_id_on_a_new_helper(tmp_path, capsys, action):
    post = FakePost()
    p, clock = build(tmp_path, post, first="idle")
    capsys.readouterr()
    press(p, clock, action)
    (cmd,) = post.request_ids
    assert CMD_RE.fullmatch(cmd)
    (req,) = of(tmp_path, "request")
    assert req["action"] == action and req["cmd"] == cmd and req["with_id"] is True
    if action == "start":
        assert req["arm_gap_ms"] == 1000
    assert out_lines(capsys) == ["[信息] 闪购助手：中控请求{} → 已接受（编号 {}）".format("开始" if action == "start" else "继续", cmd)]


def test_two_commands_in_the_same_second_get_different_ids(tmp_path):
    post = FakePost()
    p, clock = build(tmp_path, post)
    draws = iter([0x00AA, 0x00AA, 0x00BB])      # 第二条第一次抽到的和第一条一样：重抽
    p._flash_rand = lambda: next(draws)
    press(p, clock, "stop")
    press(p, clock, "stop")
    assert [i[-5:] for i in post.request_ids] == ["-00aa", "-00bb"]


def test_stop_falls_back_to_the_old_body_at_once_on_400_or_403_without_sleeping(tmp_path, capsys):
    for code in ("http_400", "http_403"):
        answers = []

        async def post(action, tok, base, request_id=None, answers=answers, code=code):
            answers.append(request_id)
            return code if request_id is not None else None

        p, clock = build(tmp_path / code, post)
        before = len(of(tmp_path, "result"))
        capsys.readouterr()
        press(p, clock, "stop")
        assert len(answers) == 2 and answers[0] is not None and answers[1] is None
        assert clock["slept"] == []                                    # 没有 3 秒等待，也不算一次再试
        assert results(p) == [dict(ACCEPTED, action="stop")]           # 没带 tries
        assert out_lines(capsys) == ["[信息] 闪购助手：中控请求停止 → 已接受"]   # 这一次请求体没带编号：不加后缀
        res = of(tmp_path, "result")[-1]
        assert len(of(tmp_path, "result")) == before + 1
        assert res["ok"] is True and res["detail"] == "retry_no_id" and res["tries"] == 1


def test_start_is_not_resent_without_the_id_after_a_403(tmp_path):
    seen = []

    async def post(action, tok, base, request_id=None):
        seen.append((action, request_id))
        return "http_403"

    p, clock = build(tmp_path, post, first="idle")
    press(p, clock, "start")
    assert len(seen) == 1 and seen[0][1] is not None
    assert results(p)[0]["error"] == "http_403"
    (res,) = of(tmp_path, "result")
    assert res["error"] == "http_403" and res["ok"] is False and res["detail"] is None


def test_the_stop_version_comes_from_the_status_read_right_then(tmp_path):
    """上一跳轮询读到的是老版本，当场读的这一次是新版本：带编号（取当场读到的原始回话，先 normalize）。"""
    post = FakePost()
    p, clock = build(tmp_path, post, version="0.9.9")

    async def fetch(url):
        return "ok", doc("running", "0.11.3")

    p._flash_fetch = fetch
    press(p, clock, "stop")
    assert post.request_ids[0] is not None
    (req,) = of(tmp_path, "request")
    assert req["with_id"] is False      # 点的那一刻只看得到上一跳；记录里这一项是「点的时候的预计」


def test_a_stop_that_never_got_sent_has_no_id_and_no_suffix(tmp_path, capsys):
    post = FakePost()
    p, clock = build(tmp_path, post)

    async def fetch(url):
        return "unreachable", None

    p._flash_fetch = fetch
    capsys.readouterr()
    press(p, clock, "stop")
    assert post.calls == []
    assert all("编号" not in line for line in out_lines(capsys))
    assert of(tmp_path, "result")[-1]["ok"] is False


# ---- 被拒的指令也留一对 ------------------------------------------------------------------------------

def pair(tmp_path):
    (req,) = of(tmp_path, "request")
    (res,) = of(tmp_path, "result")
    assert req["cmd"] == res["cmd"] and req["rejected"] is True and res["rejected"] is True
    return req, res


def test_gate_closed_writes_a_rejected_pair_and_the_terminal_line_is_old(tmp_path, capsys, monkeypatch):
    post = FakePost()
    p, clock = build(tmp_path, post, first="idle")
    monkeypatch.setattr(fs, "START_ENABLED", False)
    capsys.readouterr()
    assert p.handle_control({"type": "flash_control", "action": "start", "step": "fire", "id": ARM_ID}) is None
    assert out_lines(capsys) == ["[信息] 闪购助手：中控请求开始 → 没有发出（开始、继续还没开放）"]
    req, res = pair(tmp_path)
    assert req["reason"] == "gate_closed" and req["with_id"] is False and res["error"] == "gate_closed" and res["ok"] is False
    assert post.calls == [] and p._flash_ctl is None and p._flash_ctl_cmd is None


def test_local_only_not_confirmed_and_no_status_each_write_a_rejected_pair(tmp_path):
    post = FakePost()
    p, clock = build(tmp_path, post, first="idle")

    async def go(msg):
        assert p.handle_control(msg) is None
        await asyncio.gather(*list(p._bg_tasks))

    source = CONTROL_SOURCE.set("local")
    try:
        asyncio.run(go({"type": "flash_control", "action": "resume"}))
    finally:
        CONTROL_SOURCE.reset(source)
    asyncio.run(go({"type": "flash_control", "action": "start", "step": "fire", "id": ARM_ID}))
    got = rows(tmp_path)
    reqs = [r for r in got if r["kind"] == "request"]
    ress = [r for r in got if r["kind"] == "result"]
    assert [r["reason"] for r in reqs] == ["local_only", "no_arm"]
    assert [r["origin"] for r in reqs] == ["local", "page"]
    assert [(r["error"], r["detail"]) for r in ress] == [("local_only", None), ("not_confirmed", "no_arm")]
    assert all(r["rejected"] is True for r in reqs + ress) and post.calls == []


def test_no_status_writes_a_rejected_pair_with_the_reason(tmp_path, capsys):
    post = FakePost()
    p, clock = control_pipeline(tmp_path, post=post)        # 还没查过 /status
    p._flash_now = lambda: NOW
    press(p, clock, "start")
    req, res = pair(tmp_path)
    assert req["reason"] == "no_status" and res["error"] == "no_status" and post.calls == []


def test_only_the_confirmed_second_tap_of_start_is_recorded(tmp_path):
    p, clock = build(tmp_path, FakePost(), first="idle")
    assert p.handle_control({"type": "flash_control", "action": "start", "step": "arm", "id": ARM_ID}) is None
    assert rows(tmp_path) == []                                # 第一下什么都不写
    press(p, clock, "stop")
    assert of(tmp_path, "request")[0]["action"] == "stop"


def test_a_command_dropped_while_another_is_in_flight_writes_nothing(tmp_path):
    p, clock = build(tmp_path, FakePost())

    async def go():
        held = asyncio.Event()
        p._flash_post = FakePost(gate=held)
        assert p.handle_control({"type": "flash_control", "action": "stop"}) is None
        await asyncio.sleep(0.01)
        assert p.handle_control({"type": "flash_control", "action": "stop"}) is None
        held.set()
        await asyncio.gather(*list(p._bg_tasks))

    asyncio.run(go())
    assert len(of(tmp_path, "request")) == 1 and len(of(tmp_path, "result")) == 1


def test_a_stop_dropped_while_start_is_in_flight_writes_a_rejected_pair_with_dropped(tmp_path):
    """开始在途时来的停止：记录里一对被拒的 request / result，result 的 error=dropped，prev_cmd 是在途的开始。"""
    p, clock = build(tmp_path, FakePost(), first="idle")

    async def go():
        held = asyncio.Event()
        p._flash_post = FakePost(gate=held)
        assert tap(p, clock, "start") is None
        await asyncio.sleep(0.01)
        assert p.handle_control({"type": "flash_control", "action": "stop"}) is None
        held.set()
        await asyncio.gather(*list(p._bg_tasks))

    asyncio.run(go())
    start_req = [r for r in of(tmp_path, "request") if r["action"] == "start"]
    stop_req = [r for r in of(tmp_path, "request") if r["action"] == "stop"]
    stop_res = [r for r in of(tmp_path, "result") if r["action"] == "stop"]
    assert len(start_req) == 1 and len(stop_req) == 1 and len(stop_res) == 1
    assert stop_req[0]["rejected"] is True and stop_req[0]["reason"] is None
    assert stop_req[0]["prev_cmd"] == start_req[0]["cmd"]
    assert stop_res[0]["cmd"] == stop_req[0]["cmd"] and stop_res[0]["error"] == "dropped"
    assert stop_res[0]["rejected"] is True and stop_res[0]["ok"] is False


# ---- seen 写在各自名下 -------------------------------------------------------------------------------

def test_seen_goes_under_the_old_command_when_a_new_one_is_not_accepted(tmp_path, capsys):
    async def post(action, tok, base, request_id=None):
        return None if action == "stop" else "busy"

    p, clock = build(tmp_path, post)
    press(p, clock, "stop")
    (a,) = [r["cmd"] for r in of(tmp_path, "request")]
    press(p, clock, "start")                                    # 新指令没被接受：旧的进度换回来
    assert p._flash_ctl["action"] == "stop" and p._flash_ctl["phase"] == "waiting" and p._flash_ctl_cmd == a
    b_req = of(tmp_path, "request")[1]
    assert b_req["prev_cmd"] == a and of(tmp_path, "result")[1]["prev_cmd"] == a
    capsys.readouterr()
    poll(p, clock, doc("idle"))
    (seen,) = of(tmp_path, "seen")
    assert seen["cmd"] == a and seen["action"] == "stop" and seen["event"] == "done"
    assert out_lines(capsys) == ["[信息] 闪购助手：中控请求停止 → 已生效（编号 {}）".format(a)]
    assert p._flash_ctl is None and p._flash_ctl_cmd is None


def test_seen_goes_under_the_new_command_when_it_took_the_place_of_the_old(tmp_path):
    p, clock = build(tmp_path, FakePost())
    press(p, clock, "stop")
    a = of(tmp_path, "request")[0]["cmd"]
    poll(p, clock, doc("idle", running=False, paused_reason="not_started", stop_pending=True))   # 停止还在排队：没生效
    assert of(tmp_path, "seen") == []
    press(p, clock, "start")
    b = of(tmp_path, "request")[1]["cmd"]
    assert b != a and p._flash_ctl_cmd == b
    poll(p, clock, doc("running"))
    (seen,) = of(tmp_path, "seen")
    assert seen["cmd"] == b and seen["action"] == "start"


def test_not_seen_after_the_wait_runs_out(tmp_path, capsys):
    p, clock = build(tmp_path, FakePost())
    press(p, clock, "stop")
    a = of(tmp_path, "request")[0]["cmd"]
    clock["mono"] += fs.CONTROL_WAIT_SEC + 1
    capsys.readouterr()
    poll(p, clock, doc("running"))
    (seen,) = of(tmp_path, "seen")
    assert seen["cmd"] == a and seen["event"] == "not_seen"
    assert out_lines(capsys)[0] == "[警告] 闪购助手：中控请求停止 → {} 秒内没看到生效（编号 {}）".format(fs.CONTROL_WAIT_SEC, a)


# ---- 真的 control_reply、post_control ----------------------------------------------------------------

def test_the_fallback_through_the_real_post_control_has_no_three_second_wait(tmp_path):
    seen = []
    p, clock = build(tmp_path, FakePost())
    p._flash_post = fs.post_control
    p._flash_read_token = FakeToken((FAKE_TOKEN, None))
    t0 = time.monotonic()

    async def body(base):
        p._flash_ctl_base = base
        assert tap(p, clock, "stop") is None
        await asyncio.gather(*list(p._bg_tasks))

    asyncio.run(serving(fake_helper(seen), body))               # modern=False：老的闪购助手，不认带编号的请求体
    assert time.monotonic() - t0 < 2.5 and clock["slept"] == []
    assert [r["body"] for r in seen] == [
        ('{"source":"tlt","request_id":"%s"}' % of(tmp_path, "request")[0]["cmd"]).encode(), fs.CONTROL_BODY]
    assert [r["problems"] for r in seen] == [[5], []]
    assert results(p) == [dict(ACCEPTED, action="stop")]
    assert of(tmp_path, "result")[0]["detail"] == "retry_no_id"


def test_a_modern_helper_sees_the_same_id_the_record_has(tmp_path):
    seen = []
    p, clock = build(tmp_path, FakePost())
    p._flash_post = fs.post_control
    p._flash_read_token = FakeToken((FAKE_TOKEN, None))

    async def body(base):
        p._flash_ctl_base = base
        assert tap(p, clock, "stop") is None
        await asyncio.gather(*list(p._bg_tasks))

    asyncio.run(serving(fake_helper(seen, modern=True), body))
    (req,) = seen
    assert req["request_id"] == of(tmp_path, "request")[0]["cmd"] == of(tmp_path, "result")[0]["cmd"]
    assert req["problems"] == []


def test_the_record_file_never_holds_the_key_or_a_product_title(tmp_path):
    p, clock = build(tmp_path, FakePost())
    press(p, clock, "stop")
    press(p, clock, "start")
    text = "".join(f.read_text() for f in (tmp_path / "rec").iterdir())
    assert text and FAKE_TOKEN not in text and "7e577e57" not in text
    for product in doc("running")["products"]:
        assert product["title"] not in text
    assert "Fictional" not in text


# ---- 写不进去也不挡指令 ------------------------------------------------------------------------------

def test_a_record_that_cannot_be_written_does_not_stop_the_command_and_is_said_once(tmp_path, monkeypatch, capsys):
    (tmp_path / "afile").write_text("x")
    monkeypatch.setenv("TLT_ACTION_LOG_DIR", str(tmp_path / "afile" / "rec"))
    post = FakePost()
    p, clock = build(tmp_path, post)
    capsys.readouterr()
    press(p, clock, "stop")
    assert len(post.calls) == 1 and results(p) == [dict(ACCEPTED, action="stop")]
    press(p, clock, "stop")
    lines = out_lines(capsys)
    assert sum(1 for line in lines if "动作记录写不进去" in line) == 1
    assert all("afile" not in line for line in lines)


def test_refused_clicks_do_not_push_a_sent_command_out_of_the_recent_four(tmp_path, capsys):
    """强复查 D 建议 6：停止发出去、在等生效，再来 4 下被拒的点击（开始没带 step：no_step），它的编号还在最近几条里：
    「已生效」那一行照样带编号，闪购助手报回来的 last_stop 带它的编号也认得出；被拒的编号没发出去过，报回来也不认。"""
    post = FakePost()
    p, clock = build(tmp_path, post)
    press(p, clock, "stop")
    (a,) = [r["cmd"] for r in of(tmp_path, "request")]

    async def refuse():
        for _ in range(4):
            assert p.handle_control({"type": "flash_control", "action": "start"}) is None
        await asyncio.gather(*list(p._bg_tasks))
    asyncio.run(refuse())
    refused = of(tmp_path, "request")[1:]
    assert [r["reason"] for r in refused] == ["no_step"] * 4 and all(r["rejected"] is True for r in refused)
    assert len({a} | {r["cmd"] for r in refused}) == 5              # 五个编号各不相同
    assert post.request_ids == [a]                                  # 发出去的只有那一条停止，编号没变
    assert p._flash_ctl["action"] == "stop" and p._flash_ctl["phase"] == "waiting" and p._flash_ctl_cmd == a
    capsys.readouterr()
    poll(p, clock, doc("idle"))                                     # 这一跳没有 last_stop：基线是「没有」
    assert out_lines(capsys) == ["[信息] 闪购助手：中控请求停止 → 已生效（编号 {}）".format(a)]
    clock["mono"] += 3
    ticks(p, clock, doc("idle", last_stop=stop_record(at="2026-11-19T10:05:00.000Z", by="tlt", how="control", rid=a)))
    (row,) = observed(tmp_path, "stop_reported")
    assert row["source"] == "tlt_command" and row["matched_id"] == a and row["echo"] is True and row["reported_id"] == a
    ticks(p, clock, doc("idle", last_stop=stop_record(at="2026-11-19T10:06:00.000Z", by="tlt", how="control",
                                                      rid=refused[0]["cmd"])))
    late = observed(tmp_path, "stop_reported")[-1]                  # 被拒的编号没发出去过：就算有人报回来也不认
    assert late["source"] == "unknown" and late["echo"] is False and late["matched_id"] is None


# ---- observed：轮询看到的变化 ------------------------------------------------------------------------

def observed(tmp_path, what=None):
    return [r for r in of(tmp_path, "observed") if what is None or r["what"] == what]


def stop_record(at="2026-11-19T10:00:00.000Z", by="page", how="user", rid=None):
    return {"at": at, "how": how, "by": by, "request_id": rid}


def test_a_change_the_command_just_caused_is_matched_in_the_same_tick(tmp_path):
    p, clock = build(tmp_path, FakePost())
    press(p, clock, "stop")
    a = of(tmp_path, "request")[0]["cmd"]
    poll(p, clock, doc("idle"))
    (row,) = observed(tmp_path, "running")
    assert row["value"] == "false" and row["source"] == "tlt_command" and row["matched_id"] == a
    assert of(tmp_path, "seen")[0]["cmd"] == a
    kinds = [r["kind"] for r in rows(tmp_path)]
    assert kinds.index("observed") < kinds.index("seen")          # 先记变化，再记「看到生效」


def test_a_change_nobody_asked_for_is_unknown(tmp_path):
    p, clock = build(tmp_path, FakePost())
    poll(p, clock, doc("idle"))
    (row,) = observed(tmp_path, "running")
    assert row["source"] == "unknown" and row["matched_id"] is None and row["value"] == "false"


def test_the_first_reading_is_only_a_baseline(tmp_path):
    p, clock = build(tmp_path, FakePost())
    assert observed(tmp_path) == []
    poll(p, clock, doc("running"))
    assert observed(tmp_path) == []


@pytest.mark.parametrize("later, source", [(60, "tlt_command"), (61, "unknown"), (7200, "unknown")])
def test_a_late_change_counts_as_ours_only_within_60_seconds_of_the_command_closing(tmp_path, later, source):
    p, clock = build(tmp_path, FakePost())
    press(p, clock, "stop")
    a = of(tmp_path, "request")[0]["cmd"]
    clock["mono"] += fs.CONTROL_WAIT_SEC + 1
    poll(p, clock, doc("running"))                               # 等满了没看到生效：进度收掉
    assert of(tmp_path, "seen")[0]["event"] == "not_seen" and p._flash_ctl is None
    clock["mono"] += later
    poll(p, clock, doc("idle"))
    (row,) = observed(tmp_path, "running")
    assert row["source"] == source and row["matched_id"] == (a if source == "tlt_command" else None)


def test_a_change_in_the_wrong_direction_is_not_ours(tmp_path):
    p, clock = build(tmp_path, FakePost(), first="idle")
    press(p, clock, "stop")
    poll(p, clock, doc("running"))                               # 我们要停，它却开始运行了
    (row,) = observed(tmp_path, "running")
    assert row["value"] == "true" and row["source"] == "unknown"


def test_a_command_that_was_not_accepted_claims_nothing(tmp_path):
    async def post(action, tok, base, request_id=None):
        return "busy"

    p, clock = build(tmp_path, post, first="idle")
    press(p, clock, "start")
    assert p._flash_ctl is None and p._flash_ctl_cmd is None and p._flash_closed is None
    poll(p, clock, doc("running"))
    assert observed(tmp_path, "running")[0]["source"] == "unknown"


def test_a_connection_gap_hides_nothing_but_is_not_a_reading(tmp_path):
    p, clock = build(tmp_path, FakePost())
    poll(p, clock, ("unreachable", None))                        # 第一次没查到：交回上一份，不算新读到的
    assert observed(tmp_path) == []
    poll(p, clock, doc("idle"))
    assert len(observed(tmp_path, "running")) == 1


# ---- last_stop ---------------------------------------------------------------------------------------

def ticks(p, clock, *docs):
    for item in docs:
        poll(p, clock, item)
        clock["mono"] += 3


def test_last_stop_first_value_is_a_baseline_and_only_a_newer_one_is_written(tmp_path):
    p, clock = build(tmp_path, FakePost())
    base = stop_record()
    ticks(p, clock, doc("running", last_stop=base))
    assert observed(tmp_path, "stop_reported") == []             # 第一次读到的是基线
    ticks(p, clock, doc("running", last_stop=base))
    assert observed(tmp_path, "stop_reported") == []             # 没变
    newer = stop_record(at="2026-11-19T10:05:00.000Z", by="panel")
    ticks(p, clock, doc("running", last_stop=newer))
    (row,) = observed(tmp_path, "stop_reported")
    assert row["how"] == "user" and row["by"] == "panel" and row["reported_at"] == "2026-11-19T10:05:00.000Z"
    assert row["source"] == "unknown" and row["echo"] is False and row["reported_id"] is None and row["matched_id"] is None
    ticks(p, clock, doc("running", last_stop=newer))
    assert len(observed(tmp_path, "stop_reported")) == 1
    older = stop_record(at="2026-11-19T09:00:00.000Z", by="page")
    ticks(p, clock, doc("running", last_stop=older))
    assert len(observed(tmp_path, "stop_reported")) == 1         # at 变小：不写


def test_a_stop_reported_after_a_baseline_of_nothing_is_written(tmp_path):
    p, clock = build(tmp_path, FakePost())
    ticks(p, clock, doc("running", last_stop=None), doc("running", last_stop=None))
    assert observed(tmp_path, "stop_reported") == []
    ticks(p, clock, doc("running", last_stop=stop_record()))
    assert len(observed(tmp_path, "stop_reported")) == 1


def test_last_stop_with_the_same_time_but_another_how_by_or_id_is_written_again(tmp_path):
    p, clock = build(tmp_path, FakePost())
    base = stop_record()
    ticks(p, clock, doc("running", last_stop=base), doc("running", last_stop=base))
    changed = dict(base, by="other_source")
    ticks(p, clock, doc("running", last_stop=changed))
    assert len(observed(tmp_path, "stop_reported")) == 1
    ticks(p, clock, doc("running", last_stop=dict(changed, how="timer")))
    assert len(observed(tmp_path, "stop_reported")) == 2


def test_a_last_stop_that_carries_our_id_is_matched_and_a_strangers_id_is_not_recorded(tmp_path):
    p, clock = build(tmp_path, FakePost())
    press(p, clock, "stop")
    a = of(tmp_path, "request")[0]["cmd"]
    base = stop_record()
    ticks(p, clock, doc("running", last_stop=base), doc("running", last_stop=base))
    ticks(p, clock, doc("running", last_stop=stop_record(at="2026-11-19T10:05:00.000Z", rid=a)))
    ticks(p, clock, doc("running", last_stop=stop_record(at="2026-11-19T10:06:00.000Z", rid="stranger-77")))
    mine, theirs = observed(tmp_path, "stop_reported")
    assert mine["source"] == "tlt_command" and mine["matched_id"] == a and mine["reported_id"] == a and mine["echo"] is True
    assert theirs["source"] == "unknown" and theirs["reported_id"] is None and theirs["echo"] is False
    assert "stranger-77" not in "".join(f.read_text() for f in (tmp_path / "rec").iterdir())


def test_last_stop_is_not_read_on_the_tick_after_a_page_that_was_not_ok(tmp_path):
    p, clock = build(tmp_path, FakePost())
    base = stop_record()
    newer = stop_record(at="2026-11-19T10:05:00.000Z")
    ticks(p, clock, doc("running", last_stop=base), doc("running", last_stop=base))
    ticks(p, clock, doc("running", page="no_list", last_stop=newer))      # 这一跳 page 不是 ok：不读
    ticks(p, clock, doc("running", last_stop=newer))                       # 上一跳 page 不是 ok：还是不读
    assert observed(tmp_path, "stop_reported") == []
    ticks(p, clock, doc("running", last_stop=newer))
    assert len(observed(tmp_path, "stop_reported")) == 1


def test_last_stop_is_not_read_while_a_stop_is_still_queued(tmp_path):
    p, clock = build(tmp_path, FakePost())
    base = stop_record()
    newer = stop_record(at="2026-11-19T10:05:00.000Z")
    ticks(p, clock, doc("running", last_stop=base), doc("running", last_stop=base))
    ticks(p, clock, doc("running", stop_pending=True, last_stop=newer))
    assert observed(tmp_path, "stop_reported") == []
    ticks(p, clock, doc("running", stop_pending=False, last_stop=newer))
    assert len(observed(tmp_path, "stop_reported")) == 1


def test_last_stop_is_not_read_right_after_a_tick_that_was_not_freshly_read(tmp_path):
    p, clock = build(tmp_path, FakePost())
    base = stop_record()
    newer = stop_record(at="2026-11-19T10:05:00.000Z")
    ticks(p, clock, doc("running", last_stop=base), doc("running", last_stop=base))
    ticks(p, clock, ("unreachable", None))
    ticks(p, clock, doc("running", last_stop=newer))
    assert observed(tmp_path, "stop_reported") == []
    ticks(p, clock, doc("running", last_stop=newer))
    assert len(observed(tmp_path, "stop_reported")) == 1


def test_observe_failing_does_not_stop_the_tick(tmp_path):
    p, clock = build(tmp_path, FakePost())

    def boom(base):
        raise RuntimeError("x")

    p._flash_observe = boom
    poll(p, clock, doc("idle"))
    assert p.server.config["flash_sale"]["running"] is False


def test_the_flash_modules_do_not_import_the_session_log():
    import ast
    import pathlib
    root = pathlib.Path(__file__).resolve().parent.parent / "app"
    for name in ("pipeline_flash.py", "flash_sale.py"):
        tree = ast.parse((root / name).read_text(encoding="utf-8"))
        words = {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)} | \
                {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
        assert not {"audit", "incident"} & words, name
        text = (root / name).read_text(encoding="utf-8")
        assert "import audit" not in text and "from . import audit" not in text


def test_a_stop_dropped_while_it_waits_to_retry_still_gets_a_dropped_result_row(tmp_path):
    """停止在等重试时被开始顶掉：记录里那条停止的 request 要有配对的 result（error=dropped），不能只剩 request。"""
    p, clock = build(tmp_path, FakePost(), first="idle")

    async def go():
        wake = asyncio.Event()

        async def busy(a, tok, base, request_id=None):
            return "busy" if a == "stop" else None

        async def held_sleep(sec):
            await wake.wait()
            clock["mono"] += sec

        p._flash_post = busy
        p._flash_retry_sleep = held_sleep
        assert p.handle_control({"type": "flash_control", "action": "stop"}) is None
        await asyncio.sleep(0.01)
        assert p._flash_ctl["phase"] == "retrying"
        assert tap(p, clock, "start") is None
        await asyncio.sleep(0.01)
        wake.set()
        await asyncio.gather(*list(p._bg_tasks))

    asyncio.run(go())
    stop_req = [r for r in of(tmp_path, "request") if r["action"] == "stop"]
    stop_res = [r for r in of(tmp_path, "result") if r["action"] == "stop"]
    assert len(stop_req) == 1 and len(stop_res) == 1
    assert stop_res[0]["cmd"] == stop_req[0]["cmd"]
    assert stop_res[0]["ok"] is False and stop_res[0]["error"] == "dropped"
