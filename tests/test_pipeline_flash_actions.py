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
    assert tap(p, clock, "start") is None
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
