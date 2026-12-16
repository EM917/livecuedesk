# i18n: done
"""崩了自己起来之后的事（Pipeline 的一块）：直播中记号 logs/live-now.json、崩后接着听、重启后界面上说什么。

背景：看护（app/supervisor.py）在程序崩溃后重新起一个进程，并通过环境变量告诉它「这是崩溃重启、窗口内第几次、
上一个进程的进程号」（app/crash_exit.take_restart_note）。崩溃时来不及写记号，所以直播中一直保持一个记号并
定时刷新（每 LIVE_BEAT_EVERY_TICKS 跳统计循环一次），正常结束时删掉；启动时读到它、四道关都过了，就接着听同一个房间。

记号的写、心跳、删、读四处都整个包在 except Exception 里，失败只在终端打一次中文警告：它们挂在开场和停止、收尾
这几条路上，抛出来会把开场截断或把收尾拦腰斩断（审计关了、字幕记录没关、状态没发）。新属性一律 getattr 读：
很多测试用 Pipeline.__new__ 造半成品实例，没走过 __init__。

绝不：调闪购助手的任何东西（_open_flash_helper、_flash_launch_run、_flash_control、_flash_arm_start、
flash_sale.spawn_launcher）；开手机同看；发 notice（它不存、不回放，这时页面还没连上，用户看不到）。
提示只走 _incident（存进 server.config["incidents"]，晚连上的页面也看得到），都带 ×、手机不转发。
"""
import json
import os
import time
from pathlib import Path

from . import crash_exit
from .i18n import L
from .settings import _create_private


# 终端警告里的动词（只拼进以 [警告] 开头的终端行，不上界面）
_MARKER_VERBS = {"write": "写不了", "read": "读不了", "remove": "删不了"}  # i18n: terminal


class CrashResumeMixin:
    # 两条提示（都以 session: 开头，下一场开始时自动清；都带 ×，手机不转发：app/viewer.PRIVATE_INCIDENT_IDS）
    CRASH_RESUMED_INCIDENT = "session:crash_resumed"
    CRASH_RESTART_INCIDENT = "session:crash_restart"

    # 接着听的标记比「最后一次心跳」新鲜多久算数：超过 LIVE_BEAT_MAX_AGE_SEC 再加这么久还没开起来，就当没接着听
    RESUME_FRESH_SLACK_SEC = 300

    @classmethod
    def _crash_resume_is_fresh(cls, info):
        """开场时用：接着听的标记（_crash_resume）还新鲜吗。没有标记、心跳不是整数、或心跳距现在太久都是否。"""
        try:
            beat = (info or {}).get("beat")
            if not (isinstance(beat, int) and not isinstance(beat, bool)):
                return False
            return int(time.time()) - beat <= crash_exit.LIVE_BEAT_MAX_AGE_SEC + cls.RESUME_FRESH_SLACK_SEC
        except Exception:
            return False

    def _clear_unused_crash_resume(self):
        """接着听的 start 走完了还没被开场用掉（_update_session_extras 会把它们清掉）：两个属性都清。不抛。
        只有当前这条管线任务自己走到这里才清（旧任务晚到的收尾不许碰新一场刚设下的）。"""
        try:
            import asyncio
            task = getattr(self, "_stream_task", None)
            if task is not None and asyncio.current_task() is not task:
                return
            if getattr(self, "_resume_reason", None) == "crash":
                self._resume_reason = None
            self._crash_resume = None
        except Exception:
            pass

    # ---- 记号文件的读写删（都不许外抛）----------------------------------------------------------

    def _live_marker_warn(self, what, exc):
        """终端只打一次：记号写不了/读不了/删不了（what 是 write、read、remove），崩后就不会自动接着听（直播本身不受影响）。"""
        if getattr(self, "_live_marker_warned", False):
            return
        try:
            self._live_marker_warned = True
        except Exception:
            pass
        print("[警告] 直播中记号{}：{}，崩后不会自动接着听".format(_MARKER_VERBS.get(what, what), type(exc).__name__))

    @staticmethod
    def _audit_name(audit):
        """这份审计的文件名；审计是 None、没有 path（建不起来）就是 None。"""
        path = getattr(audit, "path", None)
        return Path(str(path)).name if path else None

    @staticmethod
    def _write_json_atomic(path, data):
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".tmp-{}".format(os.getpid()))
        try:
            # 照 settings 的做法从建出来那一刻起就是 0600（_create_private：先删残留、O_EXCL 新建）：记号里有直播间地址，
            # 手贴过流地址时还有带签名的流地址。换上去的就是这个 0600 文件，以前留下的 0644 记号随之被替掉
            fd = _create_private(tmp)
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(data, fh)
            os.replace(str(tmp), str(path))
        except BaseException:
            try:
                os.remove(str(tmp))
            except OSError:
                pass
            raise

    def _write_live_marker(self):
        """开一场时写记号（_begin_session 里，字幕记录打开之后）。演示模式不写；审计建不起来就不写。"""
        self._live_beat_n = 0
        try:
            if getattr(getattr(self, "args", None), "demo", False):
                return
            audit_file = self._audit_name(getattr(self, "audit", None))
            if audit_file is None:
                return
            config = getattr(getattr(self, "server", None), "config", None) or {}
            now = int(time.time())
            marker = {"pid": os.getpid(), "url": config.get("room_url"),
                      "media": getattr(self, "_media_override", None), "brand": getattr(self, "brand", None),
                      "audit_file": audit_file, "started_at": now, "beat": now}
            # 可选的键：这一场的开播时间（页面上的已播时长、「播上过没有」用）。崩后恢复的这一场一开始就带着；
            # 新的一场第一次到直播中时由 _note_live_marker_started 补上。崩后恢复时读到就算同一场
            if config.get("session_started_at"):
                marker["session_started_at"] = config["session_started_at"]
            self._write_json_atomic(crash_exit.live_marker_path(), marker)
            self._live_marker = dict(marker)
        except Exception as exc:
            self._live_marker_warn("write", exc)

    def _note_live_marker_started(self, started):
        """这一场第一次到直播中（Pipeline._mark_session_live）：把开播时间补进直播中记号并马上写一次（每场一次）。不抛"""
        try:
            marker = getattr(self, "_live_marker", None)
            if marker is None:
                return
            marker["session_started_at"] = started
            self._write_json_atomic(crash_exit.live_marker_path(), marker)
        except Exception as exc:
            self._live_marker_warn("write", exc)

    def _beat_live_marker(self):
        """统计循环每一跳调一次：每 LIVE_BEAT_EVERY_TICKS 跳才真的刷新一次 beat。只刷新这一场自己的记号。"""
        try:
            marker = getattr(self, "_live_marker", None)
            if marker is None:
                return
            self._live_beat_n = getattr(self, "_live_beat_n", 0) + 1
            if self._live_beat_n < crash_exit.LIVE_BEAT_EVERY_TICKS:
                return
            self._live_beat_n = 0
            if self._audit_name(getattr(self, "audit", None)) != marker.get("audit_file"):
                return
            marker["beat"] = int(time.time())
            self._write_json_atomic(crash_exit.live_marker_path(), marker)
        except Exception as exc:
            self._live_marker_warn("write", exc)

    def _drop_live_marker(self, audit):
        """这一场的审计关了：记号里的 audit_file 等于这份审计的文件名才删（晚到的旧收尾不许碰下一场刚写的记号）。
        挂在 _stop_locked 和 _end_session 两条路上、紧跟 _close_audit：绝不外抛，否则会把收尾截断。"""
        try:
            name = self._audit_name(audit)
            if name is None:
                return
            marker = getattr(self, "_live_marker", None)
            if marker is not None and marker.get("audit_file") == name:
                self._live_marker = None
            path = crash_exit.live_marker_path()
            try:
                with open(str(path), "r", encoding="utf-8") as fh:
                    record = json.load(fh)
            except FileNotFoundError:
                return
            except ValueError:
                return                        # 半截文件：不是我们这一场写的，留给启动时的读（读到即删）
            if isinstance(record, dict) and record.get("audit_file") == name:
                os.remove(str(path))
        except Exception as exc:
            self._live_marker_warn("remove", exc)

    def discard_live_marker(self):
        """启动时一键更新的记号优先：走了更新就把崩溃记号删掉，不再评估。不抛。"""
        try:
            os.remove(str(crash_exit.live_marker_path()))
        except FileNotFoundError:
            pass
        except Exception as exc:
            self._live_marker_warn("remove", exc)

    def _take_live_marker(self):
        """读记号并立刻删掉（读到即删，不管接不接）。返回 dict；没有、读不出来、不是 JSON 对象都是 None。不抛。"""
        path = crash_exit.live_marker_path()
        marker = None
        try:
            with open(str(path), "r", encoding="utf-8") as fh:
                data = json.load(fh)
            marker = data if isinstance(data, dict) else None
        except FileNotFoundError:
            return None
        except Exception as exc:
            self._live_marker_warn("read", exc)
        try:
            os.remove(str(path))
        except FileNotFoundError:
            pass
        except Exception as exc:
            self._live_marker_warn("remove", exc)
        return marker

    # ---- 启动时：接着听，还是只开界面 ---------------------------------------------------------------

    @staticmethod
    def _is_int(value):
        return isinstance(value, int) and not isinstance(value, bool)

    def _crash_resume_verdict(self, note, marker, now):
        """逐条判，第一条不满足就停：返回 (reason 代码, None)，全过返回 (None, 需要的几项)。
        顺序：not_first_crash、no_marker、pid_mismatch、stale_beat、short_run、bad_url。"""
        restart_no = note.get("restart_no")
        if not (self._is_int(restart_no) and restart_no == 1):
            return "not_first_crash", None
        if marker is None:
            return "no_marker", None
        prev_pid, pid = note.get("prev_pid"), marker.get("pid")
        if not (self._is_int(prev_pid) and self._is_int(pid) and prev_pid == pid):
            return "pid_mismatch", None
        beat, started = marker.get("beat"), marker.get("started_at")
        if not (self._is_int(beat) and -60 <= now - beat <= crash_exit.LIVE_BEAT_MAX_AGE_SEC):
            return "stale_beat", None
        if not (self._is_int(started) and beat - started >= crash_exit.RESUME_MIN_RAN_SEC):
            return "short_run", None
        url = marker.get("url")
        if not (isinstance(url, str) and url.startswith(("http://", "https://"))):
            return "bad_url", None
        return None, {"url": url, "beat": beat}

    def _crash_restart_text(self, reason):
        """没接着听时界面上说的那句（A5 的第 3、4、5 行）：只写观察，不写原因。"""
        if reason == "not_first_crash":
            return L("LiveCueDesk 在 {minutes} 分钟里意外退出了不止一次，这次重新打开后没有自动接着听。请确认后点「开始翻译」。",
                     "LiveCueDesk quit unexpectedly more than once in {minutes} minutes, so it didn’t resume "
                     "monitoring on its own. Check, then click Start.").format(
                         minutes=crash_exit.RESTART_WINDOW_SEC // 60)
        if reason in ("no_marker", "pid_mismatch"):
            return L("LiveCueDesk 刚才意外退出过，已自动重新打开。",
                     "LiveCueDesk quit unexpectedly and reopened by itself.")
        return L("LiveCueDesk 刚才意外退出过，已自动重新打开，这次没有自动接着听。请确认后点「开始翻译」。",
                 "LiveCueDesk quit unexpectedly and reopened by itself, but it didn’t resume monitoring on "
                 "its own. Check, then click Start.")

    async def resume_after_crash(self, note):
        """启动时调用（main.py，没给直播间地址、也不是一键更新重启时）：看护在崩溃后重启了我们，崩之前正在听、
        而且四道关都过了，就接着听同一个房间。返回是否已接着听。

        note 是 crash_exit.take_restart_note 的结果。note 是 None（普通启动、环境变量缺）、--demo、带了直播间地址：
        静默返回 False，不读不删记号、不弹任何提示、不打终端行。其余先读记号并立即删（读到的拿在内存里用），
        再逐条判（_crash_resume_verdict）；没接着听的各条按 A5 弹一条提示。
        接着听时 session:crash_resumed 那条黄条不在这里发（_run_stream_inner 开头会清掉 session: 开头的提示），
        只把 self._crash_resume 记下来，由 _begin_session 在开场后发（_publish_crash_resumed）。"""
        args = getattr(self, "args", None)
        if note is None or getattr(args, "demo", False) or getattr(args, "url", None):
            return False
        marker = self._take_live_marker()
        now = int(time.time())
        reason, info = self._crash_resume_verdict(note, marker, now)
        if reason is not None:
            print("[警告] 崩溃重启：没有自动接着听（{}）".format(reason))
            await self._incident(self.CRASH_RESTART_INCIDENT, "warn", self._crash_restart_text(reason))
            return False
        from .provenance import streamer_of
        url, beat = info["url"], info["beat"]
        streamer = streamer_of(url)
        self._resume_reason = "crash"
        brand = marker.get("brand")
        self.brand = brand if isinstance(brand, str) and brand else None
        self.server.config["active_brand"] = self._active_brand_info()
        audit_file = marker.get("audit_file")
        self._crash_resume = {"from_audit": audit_file if isinstance(audit_file, str) else None, "beat": beat}
        # 记号里带着开播时间就算同一场（已播时长接着走、停止照样两下）；没有（老记号、还没播上过）当新的一场
        self._restore_started_at = self._valid_started_at(marker.get("session_started_at"), now)
        print("[信息] 崩溃后接着监听：{}，心跳距现在 {} 秒".format(streamer or "?", max(0, now - beat)))
        await self.server.status(
            "connecting", L("LiveCueDesk 刚才意外退出过，已自动重新打开，正在接着听{}…",
                            "LiveCueDesk quit unexpectedly and reopened by itself. Resuming monitoring{}…")
            .format(" @" + streamer if streamer else ""))
        media = marker.get("media")
        await self.start_stream(url, media=media if isinstance(media, str) and media else None)
        return True

    async def _publish_crash_resumed(self, alerts_enabled):
        """接着听之后留下的那条黄条：在 _begin_session 里、这一场的违禁词警示状态定下之后发，一次。
        缺口只说「至少」约几秒（崩前最后一次心跳到现在，没算上解析流地址和模型热身）；
        违禁词那半句只在这一场警示开着时才说（关着时说「违禁词提醒没有」是错话）。不抛。"""
        try:
            info = getattr(self, "_crash_resume", None)
            if not info:
                return
            self._crash_resume = None
            sec = max(0, int(time.time()) - int(info["beat"]))
            if alerts_enabled:
                text = L("LiveCueDesk 刚才意外退出过，已自动重新打开并接着听。中间至少约 {sec} 秒的字幕和违禁词提醒没有。",
                         "LiveCueDesk quit unexpectedly and reopened by itself, then resumed monitoring. At least "
                         "about {sec} seconds of captions and banned-term alerts are missing.")
            else:
                text = L("LiveCueDesk 刚才意外退出过，已自动重新打开并接着听。中间至少约 {sec} 秒的字幕没有。",
                         "LiveCueDesk quit unexpectedly and reopened by itself, then resumed monitoring. At least "
                         "about {sec} seconds of captions are missing.")
            await self._incident(self.CRASH_RESUMED_INCIDENT, "warn", text.format(sec=sec))
        except Exception as exc:
            print("[警告] 崩溃接着听的提示没发出去：{}".format(type(exc).__name__))
