"""app/action_log.py：本机动作记录。只写临时目录；不连网、不起进程、不读闪购助手的任何东西。"""
import json
import os
import re
import stat
import sys

import pytest

from app import action_log
from app.action_log import ActionLog, new_command_id

FAKE_KEY = "7e57" * 16
FAKE_TITLE = "Fictional Product Alpha"


def make(tmp_path, now=1_800_000_000.0):
    clock = {"now": now}
    log = ActionLog(now=lambda: clock["now"], directory=tmp_path / "rec")
    return log, clock


def rows(tmp_path):
    out = []
    for path in sorted((tmp_path / "rec").glob("actions-*.jsonl")):
        out += [json.loads(line) for line in path.read_text(encoding="ascii").splitlines()]
    return out


def test_nothing_is_created_by_building_the_log(tmp_path):
    make(tmp_path)
    assert not (tmp_path / "rec").exists()


def test_a_row_is_still_written_where_os_has_no_fchmod(tmp_path, monkeypatch):
    """Windows 上 Python 3.13 以前 os 里没有 fchmod：不能因此一行都写不进去。"""
    monkeypatch.delattr(os, "fchmod", raising=False)
    log, _ = make(tmp_path)
    assert log.write("request", cmd="tlt-20270115-080000-0a1b", action="stop", origin="page", rejected=False,
                     with_id=True, app_version="0.11.3")
    assert len(rows(tmp_path)) == 1 and log.write_failures == 0


def test_a_row_is_one_json_line_in_a_day_file_with_mode_600(tmp_path):
    log, _ = make(tmp_path)
    assert log.write("request", cmd="tlt-20270115-080000-0a1b", action="stop", origin="page", rejected=False,
                     with_id=True, app_version="0.11.3")
    (path,) = list((tmp_path / "rec").iterdir())
    assert re.fullmatch(r"actions-[0-9]{8}\.jsonl", path.name)
    if sys.platform != "win32":                 # Windows 没有 POSIX 权限位：stat 恒报 0o666，只在 macOS/Linux 上钉 600
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
    (row,) = rows(tmp_path)
    assert row["kind"] == "request" and row["cmd"] == "tlt-20270115-080000-0a1b" and row["action"] == "stop"
    assert row["with_id"] is True and row["app_version"] == "0.11.3" and row["rejected"] is False


def test_each_kind_has_a_fixed_key_set_and_unknown_keys_are_dropped(tmp_path):
    log, _ = make(tmp_path)
    for kind in ("request", "result", "seen", "observed", "gap", "capped"):
        log.write(kind, secret=FAKE_KEY, title=FAKE_TITLE)
    for row in rows(tmp_path):
        assert set(row) == {"t", "kind"} | set(action_log._SPECS[row["kind"]])
    text = "".join(p.read_text() for p in (tmp_path / "rec").iterdir())
    assert FAKE_KEY not in text and FAKE_TITLE not in text


def test_values_outside_the_whitelist_become_other_or_null(tmp_path):
    log, _ = make(tmp_path)
    log.write("request", cmd="x y\n", action="reboot", origin=FAKE_TITLE, app_version="0.11.3; rm", session="evil",
              prev_cmd="a" * 65, arm_gap_ms=-1, with_id="yes")
    log.write("result", cmd="tlt-1", action="stop", ok=True, error=FAKE_TITLE, detail=FAKE_KEY, tries=1000)
    log.write("result", cmd="tlt-2", action="stop", ok=False, error="http_503", detail="schema", tries=3)
    a, b, c = rows(tmp_path)
    assert a["cmd"] is None and a["action"] == "other" and a["origin"] == "other" and a["app_version"] is None
    assert a["session"] is None and a["prev_cmd"] is None and a["arm_gap_ms"] is None and a["with_id"] is None
    assert b["error"] == "other" and b["detail"] == "other" and b["tries"] is None
    assert c["error"] == "http_503" and c["detail"] == "schema" and c["tries"] == 3


@pytest.mark.parametrize("by, kept", [("tlt", "tlt"), ("panel", "panel"), ("auto", "auto"), ("launcher", "launcher"),
                                      ("unknown", "unknown"), (None, None), ("someone123", "other"), ("page", "other"),
                                      ("Tlt", "other"), ("my-tool", "other"), (FAKE_TITLE, "other"), (7, "other")])
def test_who_stopped_is_one_of_the_known_names_or_other(by, kept):
    """强复查 D 建议 4：last_stop 的 by 只记闪购助手会报的那几种；全小写的别的名字（比如一个账号名）也记 other。
    how 照旧只看格式。"""
    row = ActionLog.build("observed", {"what": "stop_reported", "by": by, "how": "boot_guard"}, "2026-12-03T10:00:00.000")
    assert row["by"] == kept and row["how"] == "boot_guard"


def test_regexes_do_not_accept_a_trailing_newline_or_unicode_digits(tmp_path):
    log, _ = make(tmp_path)
    log.write("request", cmd="tlt-20270115-080000-0a1b\n", app_version="0.11.3\n")
    log.write("request", cmd="tlt-١٢", app_version="٠.١")
    for row in rows(tmp_path):
        assert row["cmd"] is None and row["app_version"] is None


def test_no_chinese_string_literal_in_the_module():
    import ast
    import pathlib
    tree = ast.parse(pathlib.Path(action_log.__file__).read_text(encoding="utf-8"))
    docstrings = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.FunctionDef, ast.ClassDef)) and ast.get_docstring(node, clean=False):
            docstrings.add(id(node.body[0].value))
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in docstrings:
            assert not re.search("[一-鿿]", node.value), node.value


def broken_dir(tmp_path):
    """写不进去的目录：它的上一级是个普通文件，mkdir 必失败（不靠权限位，root 也一样）。"""
    (tmp_path / "afile").write_text("x")
    return tmp_path / "afile" / "rec"


def test_the_module_does_not_print(capsys, tmp_path):
    log, _ = make(tmp_path)
    log.write("request", action="stop")
    log._fixed_dir = broken_dir(tmp_path)
    log.write("request", action="stop")
    assert capsys.readouterr().out == ""


def test_a_new_day_is_a_new_file(tmp_path):
    log, clock = make(tmp_path)
    log.write("seen", action="stop", event="done")
    clock["now"] += 86400 * 2
    log.write("seen", action="stop", event="done")
    assert len(list((tmp_path / "rec").glob("actions-*.jsonl"))) == 2


def test_directory_comes_from_the_env_var_then_the_session_log_dir(tmp_path, monkeypatch):
    from app import audit
    assert action_log._directory() == tmp_path / "logs"      # conftest 换过的会话日志目录
    monkeypatch.setattr(audit, "LOG_DIR", tmp_path / "other")
    assert action_log._directory() == tmp_path / "other"      # 现取，不是构造时定的
    monkeypatch.setenv("TLT_ACTION_LOG_DIR", str(tmp_path / "env"))
    assert action_log._directory() == tmp_path / "env"
    log = ActionLog(now=lambda: 1_800_000_000.0)
    assert log.write("seen", action="stop", event="done")
    assert list((tmp_path / "env").glob("actions-*.jsonl"))


def test_command_ids_have_the_fixed_shape_and_retry_on_a_clash():
    seq = iter([0x0A1B, 0x0A1B, 0x0A1B, 0x00FF])
    cmd = new_command_id(1_800_000_000.0, lambda: next(seq), taken={"x"})
    assert re.fullmatch(r"tlt-[0-9]{8}-[0-9]{6}-[0-9a-f]{4}", cmd) and cmd.endswith("-0a1b")
    taken = {cmd}
    again = new_command_id(1_800_000_000.0, lambda: next(seq), taken=taken)
    assert again.endswith("-00ff") and again not in taken
    always = [new_command_id(1_800_000_000.0, lambda: 7, taken={cmd[:-4] + "0007"}) for _ in range(1)]
    assert always[0].endswith("-0007")      # 5 次都撞：用最后一次，不死循环


def test_write_failure_is_swallowed_counted_and_a_gap_row_follows(tmp_path):
    log, clock = make(tmp_path)
    log.write("seen", action="stop", event="done")
    good = log._fixed_dir
    log._fixed_dir = broken_dir(tmp_path)
    assert log.write("seen", action="stop", event="done") is False
    assert log.write("seen", action="stop", event="done") is False
    assert log.write_failures == 2 and log.pop_notice() == "write_failed" and log.pop_notice() is None
    log._fixed_dir = good
    assert log.write("seen", action="resume", event="done")
    got = rows(tmp_path)
    assert [r["kind"] for r in got] == ["seen", "gap", "seen"]
    assert got[1]["lost"] == 2 and got[1]["since"]
    assert log.write("seen", action="resume", event="done")
    assert [r["kind"] for r in rows(tmp_path)].count("gap") == 1


def test_the_file_is_capped_once_and_stop_still_gets_the_reserve(tmp_path, monkeypatch):
    monkeypatch.setattr(action_log, "MAX_FILE_BYTES", 2000)
    monkeypatch.setattr(action_log, "STOP_RESERVE", 600)
    log, _ = make(tmp_path)
    for _ in range(40):
        log.write("seen", action="start", event="done")
    assert log.dropped > 0 and log.pop_notice() == "capped"
    path = next((tmp_path / "rec").iterdir())
    size = path.stat().st_size
    assert size < 2000 + 600
    assert [r["kind"] for r in rows(tmp_path)].count("capped") == 1
    assert log.write("seen", action="stop", event="done")       # 停止的那一小块余量
    for _ in range(40):
        log.write("seen", action="stop", event="done")
    assert path.stat().st_size < 2000 + 600 + 400
    assert [r["kind"] for r in rows(tmp_path)].count("capped") == 2     # 停止那一档也只说一次


def test_rejected_start_budget_is_separate_and_stop_never_uses_it(tmp_path, monkeypatch):
    monkeypatch.setattr(action_log, "REJECTED_BUDGET", 600)
    log, _ = make(tmp_path)
    for _ in range(20):
        log.write("request", action="start", rejected=True, reason="gate_closed")
    for _ in range(20):
        log.write("request", action="stop", rejected=True, reason="no_status")
    got = rows(tmp_path)
    assert sum(1 for r in got if r["kind"] == "request" and r["action"] == "start") < 20
    assert sum(1 for r in got if r["kind"] == "request" and r["action"] == "stop") == 20
    assert [r["which"] for r in got if r["kind"] == "capped"] == ["rejected"]
    # 没被拒的开始照常写
    assert log.write("request", action="start", rejected=False)


def test_observed_rows_have_their_own_budget(tmp_path, monkeypatch):
    monkeypatch.setattr(action_log, "OBSERVED_BUDGET", 500)
    log, _ = make(tmp_path)
    for _ in range(30):
        log.write("observed", what="running", value=True, source="unknown")
    assert 0 < sum(1 for r in rows(tmp_path) if r["kind"] == "observed") < 30
    assert [r["which"] for r in rows(tmp_path) if r["kind"] == "capped"] == ["observed"]
    assert log.write("request", action="stop", rejected=False)


def test_the_disk_cleanup_does_not_list_or_delete_the_action_files(tmp_path):
    from app import diskspace
    log, _ = make(tmp_path)
    log.write("seen", action="stop", event="done")
    assert list((tmp_path / "rec").glob("actions-*.jsonl"))     # 防空转：记录文件真的写出来了
    found = diskspace._log_files(tmp_path / "rec", None)
    assert found == []


def test_a_short_write_gets_a_newline_so_the_next_row_starts_clean(tmp_path, monkeypatch):
    log, _ = make(tmp_path)
    assert log.write("seen", action="stop", event="done")
    real = os.write
    calls = {"n": 0}

    def short(fd, data):
        calls["n"] += 1
        if calls["n"] == 1:
            return real(fd, data[:10])   # 只写进去一部分
        return real(fd, data)

    monkeypatch.setattr(action_log.os, "write", short)
    assert log.write("seen", action="stop", event="done") is False
    monkeypatch.setattr(action_log.os, "write", real)
    assert log.write("seen", action="resume", event="done")
    (path,) = list((tmp_path / "rec").glob("actions-*.jsonl"))
    lines = path.read_text(encoding="ascii").split("\n")
    assert lines[-1] == ""
    good = []
    for line in lines[:-1]:
        try:
            good.append(json.loads(line))
        except ValueError:
            pass                          # 半行本身读不出来没关系
    assert any(r.get("action") == "resume" for r in good)
    assert not any(ln and not ln.startswith("{") for ln in lines)
    assert lines[1].startswith("{") and "\n" not in lines[1]
