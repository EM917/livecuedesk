"""本机动作记录：同传替人按下闪购助手的开始、停止、继续，每一次在这台电脑上留一笔带编号的记录。
界面上看不到，不进审计、不进 session 日志、不进手机同看；给人事后对「那一下到底是谁按的、闪购助手收没收到、
后来页面有没有变」用。接线在 app/pipeline_flash.py。
logs/ 在 .gitignore 里。一键更新用的几条 git 命令（fetch、merge/pull --ff-only，丢改动时 checkout -- .）都不碰未跟踪的
logs/（手动重装不在此列）；
tests/test_flash_protection.py 钉着这两件。

文件：`<目录>/actions-YYYYMMDD.jsonl`，一天一个、权限 600、只追加、一行一条 JSON。目录每次写的时候才取（不在构造时
取，也不在构造时建目录、写文件）：环境变量 TLT_ACTION_LOG_DIR 优先，没设就是会话日志所在的那个 logs/ 目录
（见 _directory）。磁盘清理（app/diskspace.py）只认 session-*.jsonl，这个文件不列、不删。

一行的种类（kind）和键集合是固定的（_SPECS）：每个键过一道白名单函数，编号、版本、代码只收符合写死格式的，其余记
other 或 null。任何自由文本（商品标题、记录正文、控制密钥、主播名、异常消息）都没有地方放，所以也泄露不出去。
种类：request（发出或被拒的一条指令）、result（它的结果）、seen（等生效那一段里看到生效、或没看到）、
observed（轮询看到 running、暂停原因或闪购助手自己报的上一次停止有变化）、gap（之前写失败过，补一行丢了几条）、
capped（封顶了，只写一次）。

封顶（单位字节）：
- 一个文件最多 MAX_FILE_BYTES；停止是安全的方向，另留 STOP_RESERVE 的余量只给停止的行用；
- 被拒的开始、继续（rejected 为真、动作不是停止的 request、result）合起来另有 REJECTED_BUDGET 的预算，停止永远不占它；
- observed 另有 OBSERVED_BUDGET 的预算。
预算按进程内计，重启后从文件现有大小重新算文件封顶、预算归零（文件封顶是硬的，预算只是防刷）。

写失败一律吞掉（实时链路不能被日志拖住）：计数，下一次能写时先补一行 gap；这里不 print，要提示的事放进
pop_notice() 交给调用方（返回代码，不返回文字，终端上怎么说由调用方定）。
"""
import json
import os
import re
import time
from datetime import datetime
from pathlib import Path

ENV_DIR = "TLT_ACTION_LOG_DIR"
FILE_PREFIX = "actions-"
MAX_FILE_BYTES = 1024 * 1024
STOP_RESERVE = 64 * 1024
REJECTED_BUDGET = 200 * 1024
OBSERVED_BUDGET = 100 * 1024
MAX_LINE_BYTES = 2048

KINDS = ("request", "result", "seen", "observed", "gap", "capped")
ID_PATTERN = re.compile(r"[A-Za-z0-9._:-]{1,64}")
_CODE = re.compile(r"[a-z][a-z0-9_]{0,39}")
_HTTP = re.compile(r"http_[0-9]{3}")
_VERSION = re.compile(r"[0-9]{1,4}(?:\.[0-9]{1,4}){0,3}")
_SESSION = re.compile(r"session-[0-9]{8}-[0-9]{6}(?:-[0-9]{1,3})?")
_ISO = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|[+-][0-9]{2}:[0-9]{2})?")

_ACTIONS = ("start", "stop", "resume")
_ORIGINS = ("page", "local")
_LIVE = ("live", "idle")
_ERRORS = ("no_status", "no_token", "unreachable", "no_answer", "bad_reply", "no_control", "failed", "not_seen",
           "local_only", "not_confirmed", "busy", "loading", "no_response", "awaiting_approval", "captcha",
           "not_running", "paused", "gate_closed", "dropped")
_REASONS = ("gate_closed", "local_only", "not_confirmed", "no_status", "no_step", "no_arm", "other_arm", "too_soon",
            "too_late", "schema", "page", "not_ok")
_DETAILS = ("schema", "page", "not_ok", "bad_response", "unreachable", "missing", "symlink", "not_file", "too_long",
            "format", "unreadable", "no_home", "retry_no_id", "no_arm", "no_step", "other_arm", "too_soon", "too_late")
_EVENTS = ("done", "not_seen")
_WHAT = ("running", "paused", "stop_reported")
_SOURCES = ("tlt_command", "unknown")
_BY = ("tlt", "panel", "auto", "launcher", "unknown")   # 闪购助手 last_stop.by 会报的几种（unknown = 发停止的没写来源）；别的程序自己起的名字不进文件，记 other
_CAPPED = ("file", "stop", "rejected", "observed")


def _enum(values):
    def clean(value):
        if value is None:
            return None
        if isinstance(value, str) and value in values:
            return value
        return "other"
    return clean


def _flag(value):
    return value if isinstance(value, bool) else None


def _count(limit):
    def clean(value):
        if isinstance(value, bool) or not isinstance(value, int) or value < 0 or value > limit:
            return None
        return value
    return clean


def _match(pattern):
    def clean(value):
        if isinstance(value, str) and pattern.fullmatch(value):
            return value
        return None
    return clean


def _error(value):
    if value is None:
        return None
    if isinstance(value, str) and (value in _ERRORS or _HTTP.fullmatch(value)):
        return value
    return "other"


def _code(value):
    """闪购助手自己报的代码（paused_reason、how）：只收小写字母数字下划线，别的当 other。"""
    if value is None:
        return None
    if isinstance(value, str) and _CODE.fullmatch(value):
        return value
    return "other"


def _value(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    return _code(value)


_ID = _match(ID_PATTERN)
_COMMON = {"cmd": _ID, "session": _match(_SESSION), "live": _enum(_LIVE)}
_SPECS = {
    "request": dict(_COMMON, action=_enum(_ACTIONS), origin=_enum(_ORIGINS), rejected=_flag,
                    reason=_enum(_REASONS), app_version=_match(_VERSION), with_id=_flag,
                    arm_gap_ms=_count(86400000), prev_cmd=_ID),
    "result": dict(_COMMON, action=_enum(_ACTIONS), ok=_flag, error=_error, detail=_enum(_DETAILS),
                   tries=_count(99), rejected=_flag, prev_cmd=_ID),
    "seen": dict(_COMMON, action=_enum(_ACTIONS), event=_enum(_EVENTS)),
    "observed": dict(_COMMON, what=_enum(_WHAT), value=_value, source=_enum(_SOURCES), matched_id=_ID,
                     echo=_flag, how=_code, by=_enum(_BY), reported_id=_ID, reported_at=_match(_ISO)),
    "gap": {"lost": _count(10 ** 9), "since": _match(_ISO)},
    "capped": {"which": _enum(_CAPPED), "bytes": _count(10 ** 9)},
}


def _directory():
    """记录放哪：TLT_ACTION_LOG_DIR 优先，没设就读会话日志目录。每次调用时现取（测试夹具会换后者）。
    会话日志目录那个名字只许出现在这个文件里。"""
    override = os.environ.get(ENV_DIR)
    if override:
        return Path(override)
    from . import audit as _sessions
    return Path(_sessions.LOG_DIR)


def _stamp(epoch):
    return datetime.fromtimestamp(epoch).isoformat(timespec="milliseconds")


def new_command_id(now, rand, taken=()):
    """指令编号：tlt-YYYYMMDD-HHMMSS-<4 位十六进制>。now 是秒数（time.time 那种），rand 是不带参数、返回整数的函数。
    同一秒里撞上已有的（taken）就重抽，最多 5 次；5 次都撞就用最后一次的（几乎不可能：同一秒要连发 65536 个）。"""
    when = datetime.fromtimestamp(now).strftime("%Y%m%d-%H%M%S")
    cmd = None
    for _ in range(5):
        cmd = "tlt-{}-{:04x}".format(when, int(rand()) & 0xFFFF)
        if cmd not in taken:
            break
    return cmd


def session_name(pipeline):
    """这一场的名字（会话日志文件名去掉后缀）；没有、读不出、格式不对都是 None。每一层容许 None，整体兜住。"""
    try:
        path = getattr(getattr(pipeline, "audit", None), "path", None)
        stem = Path(path).stem if path is not None else None
        return stem if stem and _SESSION.fullmatch(stem) else None
    except Exception:
        return None


def live_state(pipeline):
    """"live"（有一场在监听）、"idle"，读不出是 None。"""
    try:
        return "live" if getattr(pipeline, "audit", None) is not None else "idle"
    except Exception:
        return None


class ActionLog:
    def __init__(self, now=None, directory=None):
        self._now = now if now is not None else time.time
        self._fixed_dir = directory          # 测试直接指定；缺省每次写时现取 _directory()
        self._day = None
        self._used = {"rejected": 0, "observed": 0}
        self._capped_said = set()
        self._lost = 0
        self._lost_since = None
        self.write_failures = 0
        self.dropped = 0
        self._notices = []

    def pop_notice(self):
        """下一条要告诉人的事（代码）：write_failed、capped；没有是 None。调用方决定终端上怎么说。"""
        return self._notices.pop(0) if self._notices else None

    def _notice(self, code):
        if code not in self._notices:
            self._notices.append(code)

    @staticmethod
    def build(kind, fields, stamp):
        """一行的内容：t、kind 加这个种类的全部键（缺的是 None），每个值过白名单。不认识的键丢掉。"""
        spec = _SPECS[kind]
        row = {"t": stamp, "kind": kind}
        for key, clean in spec.items():
            try:
                row[key] = clean(fields.get(key))
            except Exception:
                row[key] = None
        return row

    def write(self, kind, **fields):
        """写一行，True = 写进去了。永不抛。kind 不认识当 False。"""
        try:
            return self._write(kind, fields)
        except Exception:
            self._lose()
            return False

    def _lose(self):
        self.write_failures += 1
        self._lost += 1
        if self._lost_since is None:
            self._lost_since = _stamp(self._now())
        self._notice("write_failed")

    def _budget_of(self, kind, row):
        if kind == "observed":
            return "observed"
        if kind in ("request", "result") and row.get("rejected") is True and row.get("action") != "stop":
            return "rejected"
        return None

    def _write(self, kind, fields):
        if kind not in _SPECS:
            return False
        now = self._now()
        row = self.build(kind, fields, _stamp(now))
        day = datetime.fromtimestamp(now).strftime("%Y%m%d")
        if day != self._day:
            self._day, self._used, self._capped_said = day, {"rejected": 0, "observed": 0}, set()
        path = Path(self._fixed_dir if self._fixed_dir is not None else _directory()) / (FILE_PREFIX + day + ".jsonl")
        budget = self._budget_of(kind, row)
        is_stop = row.get("action") == "stop"
        fd = self._open(path)
        try:
            size = os.fstat(fd).st_size
            limit = MAX_FILE_BYTES + (STOP_RESERVE if is_stop else 0)
            if kind not in ("gap", "capped") and size >= limit:
                return self._drop(fd, "stop" if is_stop else "file", size, now)
            if budget is not None:
                cap = REJECTED_BUDGET if budget == "rejected" else OBSERVED_BUDGET
                if self._used[budget] >= cap:
                    return self._drop(fd, budget, size, now)
            if self._lost:
                gap = self.build("gap", {"lost": self._lost, "since": self._lost_since}, _stamp(now))
                self._append(fd, gap)
                self._lost, self._lost_since = 0, None
            line = self._append(fd, row)
            if budget is not None:
                self._used[budget] += line
            return True
        finally:
            os.close(fd)

    def _drop(self, fd, which, size, now):
        self.dropped += 1
        if which not in self._capped_said:
            self._capped_said.add(which)
            self._append(fd, self.build("capped", {"which": which, "bytes": size}, _stamp(now)))
            self._notice("capped")
        return False

    @staticmethod
    def _append(fd, row):
        data = (json.dumps(row, ensure_ascii=True, separators=(",", ":"), sort_keys=False) + "\n").encode("ascii")
        if len(data) > MAX_LINE_BYTES:
            raise ValueError("line too long")
        written = os.write(fd, data)
        if written != len(data):
            try:
                os.write(fd, b"\n")   # 短写留下的半行补一个换行，下一行才不会接在它后面
            except OSError:
                pass
            raise OSError("short write")
        return len(data)

    @staticmethod
    def _open(path):
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        flags = os.O_WRONLY | os.O_APPEND | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
        fd = os.open(path, flags, 0o600)
        try:
            os.fchmod(fd, 0o600)
        except (OSError, AttributeError):   # Windows 上 Python 3.13 以前没有 os.fchmod：没有它也照常写
            pass
        return fd
