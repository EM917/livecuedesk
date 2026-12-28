# i18n: done
"""每天问一次 TikTok 直播间接口（Pipeline 的一块）：什么时候问、问到不对劲怎么告诉他、怎么撤。

探针本身（发什么请求、判什么）在 app/api_probe.py；这里管「什么时候醒、什么时候不发、一次运行之后怎么记状态、
提示挂不挂」。设置键 api_probe 里存状态：
  {"next_at": 秒, "streak": 连续失败次数, "ok": 布尔, "failed": ["http=500", ...], "at": 上次尝试时刻,
   "baseline": {"room_api": [键…], "webcast_api": [键…]}, "hold_until": 秒, "dismissed_on": "YYYY-MM-DD",
   "runs": {"day": "YYYY-MM-DD", "n": 次数}}
读改写一律用 settings.update_setting("api_probe", …)，不用 save_setting 整项覆盖。

什么时候不发请求（醒来什么都不做、不改状态）：开关关着（设置键 api_probe_enabled 为假，或环境变量 TLT_API_PROBE=0）；
--demo；还在 hold_until 之前（403/429 之后 24 小时）；还没到 next_at；正在监听、重连、一键更新；刚解析过流地址
（60 秒内，resolver._ANON["last"] 是 resolver._monotonic() 的值，不是 time.time()）；今天（本地日历日）带请求的运行已经 3 次。
「带请求的运行」= 这一次运行至少发出过 1 个 HTTP 请求（只做了 TCP 的不算）。每次运行最多 2 个请求：最坏一天 6 个，
平常（通过时）一天 2 个。

提示（持续提示 api_probe，不带 session:：跨场保留）：连续 2 次失败、空闲、今天没点过 × 才挂；挂和撤只在 _probe_incident 里。
撤法三条：下一次探针通过；本机成功拿到一次流地址（_resolve_media 里调 _probe_resolve_ok，同时把 streak 清 0）；
点 ×：当天不再挂（dismissed_on），隔天再挂。带 ×、手机不转发（app/viewer.PRIVATE_INCIDENT_IDS）。
只写观察，不猜原因（CLAUDE.md 第八条）。结果只写本机：settings.json 的 api_probe 和 logs/api-probe.jsonl
（每次运行一行 {ts, ok, checks, requests, ms}，90 天以前的启动时修剪；不记响应内容、不记 uniqueId）。
"""
import asyncio
import json
import os
import random
import time
from pathlib import Path

from . import api_probe, incident_log
from .i18n import L
from .settings import load_settings, update_setting

ROOT = Path(__file__).resolve().parent.parent

# ---- 常量（时间都是秒）-------------------------------------------------------------------
FIRST_DELAY_SEC = 90          # 启动后等这么久才第一次判断
JITTER_MAX_SEC = 300          # 再加 0 到这么久的随机抖动，只用在启动后的第一次（规划负责人 11-27 定：1800 → 300）
OK_INTERVAL_SEC = 20 * 3600   # 通过之后隔多久再问
RETRY_AFTER_FAIL_SEC = 1800   # 第一次失败之后隔多久重试 1 次
HOLD_SEC = 24 * 3600          # 回 403 / 429 之后这么久不再问
RUNS_PER_DAY_MAX = 3          # 一天（本地日历日）最多几次带请求的运行
WAKE_MAX_SEC = 6 * 3600       # 循环最长睡这么久
MIN_WAKE_SEC = 60
RECENT_ANON_GAP_SEC = 60      # 刚解析过流地址的这么久之内不发
OFFLINE_RETRY_SEC = 600       # 本机没网（两个主机都连不上）之后隔多久再试
LOG_KEEP_DAYS = 90

PROBE_INCIDENT = "api_probe"
SWITCH_ENV = "TLT_API_PROBE"
SWITCH_KEY = "api_probe_enabled"
SETTING_KEY = "api_probe"


def probe_log_path():
    """logs/api-probe.jsonl；每次现算，tests/conftest.py 换成临时目录。"""
    return ROOT / "logs" / "api-probe.jsonl"


def _day(now):
    return time.strftime("%Y-%m-%d", time.localtime(now))


def _num(value, default=0.0):
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else default


class ApiProbeMixin:
    # ---- 状态 ------------------------------------------------------------------------------

    @staticmethod
    def _probe_load():
        """设置键 api_probe 读出来，缺的项补默认值，类型不对的丢掉。"""
        raw = load_settings().get(SETTING_KEY)
        raw = raw if isinstance(raw, dict) else {}
        runs = raw.get("runs") if isinstance(raw.get("runs"), dict) else {}
        return {
            "next_at": _num(raw.get("next_at")), "hold_until": _num(raw.get("hold_until")),
            "streak": int(_num(raw.get("streak"))), "ok": raw.get("ok") if isinstance(raw.get("ok"), bool) else None,
            "failed": [c for c in raw.get("failed", []) if isinstance(c, str)]
            if isinstance(raw.get("failed"), list) else [],
            "at": _num(raw.get("at"), None) if raw.get("at") is not None else None,
            "baseline": raw.get("baseline") if isinstance(raw.get("baseline"), dict) else None,
            "dismissed_on": raw.get("dismissed_on") if isinstance(raw.get("dismissed_on"), str) else None,
            "runs": {"day": runs.get("day") if isinstance(runs.get("day"), str) else None,
                     "n": int(_num(runs.get("n")))},
        }

    @staticmethod
    def _probe_update(**changes):
        """把几项改进设置键 api_probe（读改写在同一把锁里，不动别的项）。"""
        return update_setting(SETTING_KEY, lambda cur: dict(cur if isinstance(cur, dict) else {}, **changes))

    def _probe_enabled(self):
        if str(os.environ.get(SWITCH_ENV, "")).strip() == "0":
            return False
        if getattr(getattr(self, "args", None), "demo", False):
            return False
        settings = load_settings()
        return not (SWITCH_KEY in settings and not settings[SWITCH_KEY])

    @staticmethod
    def _probe_recently_resolved():
        """刚解析过流地址：_ANON["last"] 是 resolver._monotonic() 的值（monotonic 时刻），不能拿 time.time() 比。"""
        from . import resolver
        last = resolver._ANON.get("last")
        return last is not None and resolver._monotonic() - last < RECENT_ANON_GAP_SEC

    def _probe_busy(self):
        """正在监听、重连、一键更新：不发（也不挂提示）。"""
        return bool(self._stream_active() or self._update_in_progress())

    def _probe_may_run(self, state, now):
        if not self._probe_enabled():
            return False
        if now < state["hold_until"] or now < state["next_at"]:
            return False
        # 设置文件写不进时 hold_until / next_at / runs 都存不下（强复查 C 建议 1）：内存里另记一份，不靠设置文件
        mem = getattr(self, "_probe_mem", None)           # (上次真跑完的时刻, 那天, 那天带请求的次数)
        if mem and (now - mem[0] < OFFLINE_RETRY_SEC or (mem[1] == _day(now) and mem[2] >= RUNS_PER_DAY_MAX)):
            return False
        if self._probe_busy() or self._probe_recently_resolved():
            return False
        runs = state["runs"]
        return not (runs["day"] == _day(now) and runs["n"] >= RUNS_PER_DAY_MAX)

    # ---- 提示 ------------------------------------------------------------------------------

    @staticmethod
    def _probe_code_text(code):
        """一个失败代码一句观察（只写看到的）。认不出的代码（异常类名）原样写，它是数据。"""
        if code.startswith("tcp_fail:"):
            return L("连不上 {host}", "Couldn’t connect to {host}").format(host=code.split(":", 1)[1])
        if code.startswith("http="):
            return "HTTP " + code.split("=", 1)[1]
        if code == "not_json":
            return L("回的不是 JSON", "The reply wasn’t JSON")
        if code.startswith("no_key:"):
            return L("回话里少了 {key}", "The reply was missing {key}").format(key=code.split(":", 1)[1])
        if code.startswith("shape_changed:"):
            return L("回话的结构和上次不一样（少了 {keys}）",
                     "The reply’s structure differs from last time (missing {keys})").format(
                         keys=code.split(":", 1)[1])
        if code == "timeout":
            return L("没在时限内回话", "No reply in time")
        return code

    def _probe_seen(self, state):
        """(检查时间, [每个失败代码一句观察])：界面和终端那两句共用。"""
        at = state["at"] if state["at"] is not None else time.time()
        return (time.strftime("%m-%d %H:%M", time.localtime(at)),
                [self._probe_code_text(c) for c in state["failed"] or ["?"]])

    def _probe_text(self, state):
        when, codes = self._probe_seen(state)
        return L("TikTok 接口检查未通过\n检查时间：{time}。结果：{codes}\n"
                 "不一定影响直播。建议开播前点「开始翻译」测试一次。",
                 "TikTok check didn’t pass\nChecked at {time}. Result: {codes}\n"
                 "It may not affect your stream. Click Start once to test before you go live.").format(
            time=when, codes=L("、", ", ").join(codes))

    async def _probe_incident(self, text, log=None):
        """挂（给文字）或撤（None）api_probe 这一条提示——全程序唯一挂撤它的地方。log 是只给终端和运行日志的原句。"""
        if text is None:
            if self._incident_shown(PROBE_INCIDENT) is not None:
                await self._incident(PROBE_INCIDENT, "clear")
            return
        await self._incident(PROBE_INCIDENT, "warn", text, log=log)

    async def _probe_maybe_show(self, state, now):
        """每次醒来都判（不依赖这次有没有发请求）：连续 2 次失败、空闲、今天没点过 ×、还没挂着，就挂。
        这样「监听中不探，结束监听回到空闲后一次醒来就补挂」。"""
        if (state["streak"] >= 2 and self._probe_enabled() and not self._stream_active()
                and state["dismissed_on"] != _day(now) and self._incident_shown(PROBE_INCIDENT) is None):
            await self._probe_incident(self._probe_text(state), log=incident_log.probe_failed(*self._probe_seen(state)))

    def _probe_dismiss_today(self):
        """中控点了 ×：当天不再挂，隔天会再挂。"""
        self._probe_update(dismissed_on=_day(time.time()))

    async def _probe_resolve_ok(self):
        """本机成功拿到一次流地址（_resolve_media 走了真正的解析）：撤掉提示，把连续失败清 0。不抛。"""
        try:
            if self._probe_load()["streak"]:
                self._probe_update(streak=0)
            await self._probe_incident(None)
        except Exception as exc:
            print("[警告] 接口探针：撤提示时出错（{}）".format(type(exc).__name__))

    # ---- 日志 ------------------------------------------------------------------------------

    @staticmethod
    def _probe_log(result, now):
        """每次运行一行；不记响应内容、不记 uniqueId。写不了就算了。"""
        line = {"ts": int(now), "ok": result.get("ok"), "checks": result.get("checks"),
                "requests": result.get("requests"), "ms": result.get("ms")}
        try:
            path = probe_log_path()
            path.parent.mkdir(parents=True, exist_ok=True)
            with open(str(path), "a", encoding="utf-8") as fh:
                fh.write(json.dumps(line, ensure_ascii=False) + "\n")
        except OSError:
            pass

    @staticmethod
    def _probe_trim_log(now):
        """启动时把 LOG_KEEP_DAYS 天以前的行去掉。出错就留着。"""
        path = probe_log_path()
        try:
            with open(str(path), "r", encoding="utf-8") as fh:
                lines = fh.read().splitlines()
        except OSError:
            return
        cutoff = now - LOG_KEEP_DAYS * 86400
        keep = []
        for line in lines:
            try:
                ts = json.loads(line).get("ts")
            except (ValueError, AttributeError):
                continue
            if isinstance(ts, (int, float)) and ts >= cutoff:
                keep.append(line)
        if len(keep) == len(lines):
            return
        try:
            tmp = path.with_name(path.name + ".tmp")
            tmp.write_text("".join(line + "\n" for line in keep), encoding="utf-8")  # i18n: data
            os.replace(str(tmp), str(path))
        except OSError:
            pass

    # ---- 一次运行之后记状态（B2 的状态表）-------------------------------------------------------

    def _probe_changes(self, state, result, now):
        """按结果走状态表，返回要改进设置键 api_probe 的那几项（空 dict = 什么都不改）。"""
        changes = {}
        counted = result["requests"] >= 1       # 带请求的运行：至少发出过 1 个 HTTP 请求
        if counted:
            runs = state["runs"]
            today = _day(now)
            changes["runs"] = {"day": today, "n": (runs["n"] if runs["day"] == today else 0) + 1}
        if result["offline"]:                   # 本机没网：不计失败、不挂不撤，10 分钟后再试
            changes["next_at"] = now + OFFLINE_RETRY_SEC
        elif result["hold"]:                    # 任一请求回 403/429：24 小时内不再问；连续失败不变，不挂不撤
            changes.update(hold_until=now + HOLD_SEC, next_at=now + HOLD_SEC, at=now)
        elif result["ok"] is True:
            changes.update(streak=0, ok=True, failed=[], at=now, next_at=now + OK_INTERVAL_SEC)
            if result["baseline"] is not None:
                changes["baseline"] = result["baseline"]
        elif result["ok"] is False:
            streak = state["streak"] + 1
            changes.update(streak=streak, ok=False, failed=list(result["failed"]), at=now,
                           next_at=now + (RETRY_AFTER_FAIL_SEC if streak == 1 else OK_INTERVAL_SEC))
        return changes

    async def _probe_tick(self, now=None):
        """醒来一次：先判提示挂不挂，再判能不能发、发、记状态。返回这次的探针结果，没发返回 None。"""
        now = time.time() if now is None else now
        state = self._probe_load()
        await self._probe_maybe_show(state, now)
        if not self._probe_may_run(state, now):
            return None
        result = await api_probe.run_probe(baseline=state["baseline"], busy=self._probe_busy)
        if result.get("aborted"):               # 两次请求之间忙了（用户点了开始）：放弃这一次，不记日志、不计数、不改状态
            print("[信息] 接口探针：中途发现忙了，这一次放弃")
            return result
        mem = getattr(self, "_probe_mem", None)
        before = mem[2] if mem and mem[1] == _day(now) else 0
        self._probe_mem = (now, _day(now), RUNS_PER_DAY_MAX if result["hold"] else before + (1 if result["requests"] >= 1 else 0))
        self._probe_log(result, now)
        changes = self._probe_changes(state, result, now)
        if changes:
            self._probe_update(**changes)
        if result["offline"]:
            print("[信息] 接口探针：本机连不上 TikTok，稍后再试")
        elif result["hold"]:
            print("[警告] 接口探针：{}，24 小时内不再问".format(",".join(result["failed"])))
        elif result["ok"] is True:
            print("[信息] 接口探针：通过")
            await self._probe_incident(None)
        elif result["ok"] is False:
            print("[警告] 接口探针：{}".format(",".join(result["failed"])))
            await self._probe_maybe_show(self._probe_load(), now)
        return result

    def _probe_next_wake(self, now=None):
        now = time.time() if now is None else now
        state = self._probe_load()
        wait = max(state["next_at"], state["hold_until"]) - now
        return min(WAKE_MAX_SEC, max(MIN_WAKE_SEC, wait))

    async def api_probe_watch(self):
        """后台循环（main.py 起，--demo 不起）：启动后等 FIRST_DELAY_SEC 再加一点抖动，之后每次醒来 _probe_tick。
        任何异常只在终端打一行，循环不退。"""
        try:
            self._probe_trim_log(time.time())
        except Exception:
            pass
        delay = FIRST_DELAY_SEC + random.uniform(0, JITTER_MAX_SEC)
        while True:
            await asyncio.sleep(delay)
            try:
                await self._probe_tick()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                print("[警告] 接口探针出错：{}".format(type(exc).__name__))
            try:
                delay = self._probe_next_wake()
            except Exception:
                delay = MIN_WAKE_SEC
