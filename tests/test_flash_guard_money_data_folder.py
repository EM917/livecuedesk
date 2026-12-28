"""点开始时不碰闪购自己的数据目录。停止、继续的同类检查在 test_flash_protection.py；开始那条路单独放在这里
（那份文件会反过来引用 test_flash_guard_money.py，放进去会循环引用）。POST 是记账的假的，密钥是假值，不连真的 9334。
"""
import pytest

from app import action_log, audit
from app import flash_sale as fs
from tests.test_flash_guard_money import status_for
from tests.test_flash_protection import _helper_data_folder, _snapshot, _watch_reads
from tests.test_pipeline_flash import FAKE_TOKEN, FakePost, control_pipeline, poll, press, results


@pytest.fixture(autouse=True)
def start_gate_open(monkeypatch):
    monkeypatch.setattr(fs, "START_ENABLED", True)



@pytest.mark.parametrize("default_record_folder", [False, True], ids=["record_dir_env", "default_record_dir"])
def test_sending_start_leaves_the_helpers_data_folder_as_it_was(default_record_folder, tmp_path, monkeypatch):
    """点开始：只读闪购数据目录里的密钥这一个文件，目录里一样东西也不新建、不改（停止、继续的同类检查在
    test_flash_protection.py，这里把开始也走上）。默认记录目录那一支把动作记录的默认目录换到 tmp，防止有人把它改成闪购的数据目录。"""
    folder = _helper_data_folder(tmp_path, monkeypatch)
    if default_record_folder:
        recorded_in = tmp_path / "default-rec"
        monkeypatch.delenv(action_log.ENV_DIR, raising=False)
        monkeypatch.setattr(audit, "LOG_DIR", recorded_in)
        assert action_log._directory() == recorded_in                          # 防空转：确实走了默认那一支
    else:
        recorded_in = tmp_path / "rec"
        monkeypatch.setenv("TLT_ACTION_LOG_DIR", str(recorded_in))
    before = _snapshot(folder)
    reads = _watch_reads(monkeypatch, folder)
    post = FakePost()
    p, clock = control_pipeline(tmp_path / "p", post=post)
    p._flash_read_token = fs.read_control_token                                 # 生产代码的默认读法
    poll(p, clock, status_for("start"))
    press(p, clock, "start")
    assert [c[:2] for c in post.calls] == [("start", FAKE_TOKEN)]               # 防空转：开始真发了，密钥是从那个文件读的
    assert [r["error"] for r in results(p)] == [None]
    assert list(recorded_in.glob("actions-*.jsonl"))                           # 防空转：动作记录写在自己的目录里
    seen = list(reads)                                                          # 先记下：下面拍快照自己也要读文件
    assert _snapshot(folder) == before
    assert seen and set(seen) == {"control-token"}, seen
