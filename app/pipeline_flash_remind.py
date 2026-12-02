# i18n: done
"""闪购助手的四类事，在同传最顶上现有的持续提示里各出一条（Pipeline 的一块）。

为什么要有：闪购助手出了会让闪购停摆的事，中控多半正盯着字幕和弹幕，不会去看顶栏「闪购」按钮的颜色。
这里不新造提示通道：照 app/pipeline_probe.py、app/pipeline_crash.py 的办法，走现成的 Pipeline._incident
（存进 server.config["incidents"]，晚连上的页面也看得到），页面怎么画、× 怎么收都是现成的。

四类事，各凭 /status 里的哪个字段认（flash_sale.normalize 交出的那份，同传不为这里多连闪购助手任何口）：
- flash:self_stopped 闪购助手自己停了：last_stop.by 是 auto、how 不是 idle/six（那两个是正常收场），
  而且这一条是我们亲眼看到出现的（比基线新），此刻 running 不是 true，同传此刻在听一场。主播在面板上点的停止（by=panel）、同传发的停止（by=tlt）、认不出是谁停的
  （by 缺或是别的字符串）一律不出条。注意：闪购助手要自己报 last_stop 才有这一类；还没报的版本里它一直是 null，
  这一类就不会出条；
- flash:gone 闪购助手没了或连不上：连着没应答（连不上、或连上了读不出）满 GONE_HOLD_SEC 秒，而且没应答之前最后
  一次好好读到的状态是 running 为 true、没有停止在排队。没在运行的时候它退出不算（那时没有会停摆的闪购）；
- flash:failing 连着没执行成：paused_reason 是 error（闪购助手面板上「连续失败太多次，已暂停」）；
- flash:dialog 有弹窗要他处理：paused_reason 是 awaiting_approval（专用 Chrome 里弹着确认框），
  连着满 DIALOG_HOLD_SEC 秒才出（刚弹出来、人马上点掉的不打扰）。
面板上每天都有的「等你批准」（approvals_pending）、截止时间（cutoff_ms）不出条，只留在闪购面板里。
验证码（paused_reason 或 page 是 captcha）、登录页、卡住（商品该续开却没续开）、陈旧：不在这四类里，只留在
顶栏按钮和面板里（验证码、登录页要不要加，等主播说）。

同一件事只一条（固定 id，不带 session: ——闪购助手的事不属于哪一场，跨场保留）；事情没了自己撤；点 × 收起
（Pipeline.DISMISSABLE_INCIDENTS），收起以后同一回事不再挂，没了又来了才重新挂。手机同看不转发
（app/viewer.PRIVATE_INCIDENT_IDS）。

总开关：设置里「闪购提醒」一行（web/index.html #flash-remind-card），存设置键 flash_remind_enabled（缺省为真，出厂开）；
环境变量 TLT_FLASH_REMIND=0 也能关。关着时什么都不算，已挂的撤掉，再打开等于刚启动。
同传没在听时闪购助手退掉不算「没有回应」：连着没在听满 30 秒才算下播（才撤下已挂的、才清记号，不留到下一场），那时「确认框」「连续失败」也撤；不满 30 秒（点停止再开始、换直播间）不撤；「没有回应」挂出那一刻，界面上的「确认框」「连续失败」先撤下。

只读：这里只读轮询交出的状态 dict，不发任何请求、不读密钥、不发控制指令、不改状态。整个包在 try/except 里，
出错只在终端说一次，不挡轮询（app/pipeline_flash.py 的 _flash_tick 里 _flash_observe 之后调 _flash_remind）。
文字只写观察和能做的事，不猜原因（CLAUDE.md 第八条）。
新属性一律 getattr 读：很多测试用 Pipeline.__new__ 造半成品实例，没走过 __init__。
"""
import os
import time

from . import flash_sale
from .i18n import L
from .settings import load_settings

SWITCH_ENV = "TLT_FLASH_REMIND"
SWITCH_KEY = "flash_remind_enabled"

STOPPED_INCIDENT = "flash:self_stopped"
GONE_INCIDENT = "flash:gone"
FAILING_INCIDENT = "flash:failing"
DIALOG_INCIDENT = "flash:dialog"
REMIND_INCIDENTS = (STOPPED_INCIDENT, GONE_INCIDENT, FAILING_INCIDENT, DIALOG_INCIDENT)

# 这一类要连着成立多少秒才出条（单调时钟 _flash_mono）。没应答时轮询退到 15 秒一次，所以 30 秒是看到两三回
GONE_HOLD_SEC = 30
DIALOG_HOLD_SEC = 10
_HOLD_SEC = {STOPPED_INCIDENT: 0, GONE_INCIDENT: GONE_HOLD_SEC, FAILING_INCIDENT: 0, DIALOG_INCIDENT: DIALOG_HOLD_SEC}

_WARNED = "flash_remind_warned"
_NO_STOP = (None, None)            # ls_base 的哨兵：读到过 last_stop 为 null
_NORMAL_HOW = ("idle", "six")      # 闪购助手正常收场（下播后没商品了、到点）的停法，也是 by=auto


def remind_enabled():
    """环境变量 TLT_FLASH_REMIND=0 关；设置键 flash_remind_enabled 为假关；其余（包括没有这个键）都是开。"""
    if str(os.environ.get(SWITCH_ENV, "")).strip() == "0":
        return False
    try:
        settings = load_settings()
    except Exception:
        return True
    return not (SWITCH_KEY in settings and not settings[SWITCH_KEY])


class FlashRemindMixin:
    def _flash_remind_state(self):
        st = getattr(self, "_flash_remind_st", None)
        if st is None:
            st = self._flash_remind_st = {
                "since": {},          # 提示 id → 从哪一刻起一直成立（单调时钟）
                "raised": {},         # 提示 id → 这一回事已经挂过了（点 × 收起以后据此不再挂）
                "was_running": False,  # 最近一次好好读到的状态：running 为 true 且没有停止在排队
                "page_ok": False,     # 上一跳 page 是 ok（读 last_stop 要连着两跳）
                "ls_base": None,      # last_stop 的基线 (at 秒, (how, by, request_id))；None = 还没读到过，(None, None) = 读到过、没有记录
                "idle_from": None,    # 连不上时同传从哪一刻起一直没在听（单调时钟）；None = 在听
                "stop": None,         # 正在说的那一回「自己停了」：{"at": 秒, "seen_off": 布尔}
            }
        return st

    async def _flash_remind(self, base):
        """_flash_tick 里每一跳调一次。base 是 StatusTracker 刚交出来的状态。不抛。"""
        try:
            if not remind_enabled():
                # 关着：什么都不算（强复查 F 建议 3）。已挂的撤掉、状态丢掉；再打开等于同传刚启动，
                # 第一次读到的停止只当基线，关着期间的事不补出
                await self._flash_remind_off()
                return
            st = self._flash_remind_state()
            conds = self._flash_remind_conditions(st, base)
            mono = self._flash_mono()
            for key in REMIND_INCIDENTS:
                await self._flash_remind_apply(st, key, conds.get(key), mono)
        except Exception as exc:
            warned = getattr(self, "_flash_logged", None)
            if isinstance(warned, set):
                if _WARNED in warned:
                    return
                warned.add(_WARNED)
            print("[警告] 闪购助手提醒：出错（{}），不影响闪购面板".format(type(exc).__name__))

    async def _flash_remind_off(self):
        """关着时（每一跳）和设置里刚关掉那一刻调：已挂的四条撤掉，状态丢掉。"""
        self._flash_remind_st = None
        for key in REMIND_INCIDENTS:
            if self._incident_shown(key) is not None:
                await self._incident(key, "clear")

    async def _set_flash_remind(self, value):
        """设置里「闪购提醒」扳了（web/index.html #flash-remind-card）：存设置；关掉了就当场撤下挂着的（不等下一跳，
        连不上时轮询 15 秒才一跳）；把生效的值广播给所有桌面页面。不是布尔就不理。不碰轮询，出错由 server 那层兜住。"""
        if not isinstance(value, bool):
            return None
        self._save_setting(SWITCH_KEY, value)
        on = remind_enabled()
        if not on:
            await self._flash_remind_off()
        self.server.config[SWITCH_KEY] = on
        return await self.server.broadcast({"type": "config", SWITCH_KEY: on})

    # ---- 认 ---------------------------------------------------------------------------------

    def _flash_remind_conditions(self, st, base):
        """这一跳四类事各成不成立：True / False / None（这一跳看不准，保持原样）。"""
        conds = dict.fromkeys(REMIND_INCIDENTS)
        conn = base.get("conn")
        if conn in ("unreachable", "bad_response"):
            # 没应答（StatusTracker 已经连着两跳没查到才交这一份）：弹窗、连续失败这一跳读不到，保持原样（None），
            # 不当成「没了」——不然 raised 会被擦掉，连上后同一件事又挂一次，点过 × 的又弹出来。
            # 它们靠读到的状态才撤；没应答这件事已经由 flash:gone 在说。
            # 「自己停了」是已经发生的事，保持；「没了」看没应答之前它是不是在运行
            st["page_ok"] = False
            if self._flash_remind_listening():
                st["idle_from"] = None
                conds[GONE_INCIDENT] = bool(st["was_running"])
                return conds
            # 同传没在听（下播了、还没开播）：连着没在听满 GONE_HOLD_SEC 秒才当成下播了——才把 was_running 清掉，
            # 才让「没有回应」不成立（已挂的撤掉）、让界面上的「确认框」「连续失败」也撤掉（下播时先停同传、再退闪购助手，
            # 不然它们挂到下次闪购助手打开）；不留到下一场（强复查 F 建议 1）。
            # 不满这个时间（点停止再开始、换直播间的十来秒）一概不清不撤：直播中闪购助手没了，这条是他知道的唯一信号，
            # 不能因为同传自己闪了一下就丢。没挂出来的「没有回应」这段时间也保持原样（None，不新挂，已攒的秒数和点过 × 的记号都不动）
            mono = self._flash_mono()
            if st.get("idle_from") is None:
                st["idle_from"] = mono
            if mono - st["idle_from"] >= GONE_HOLD_SEC:
                st["was_running"] = False
                conds[GONE_INCIDENT] = False
                conds[FAILING_INCIDENT] = conds[DIALOG_INCIDENT] = False
            else:
                conds[GONE_INCIDENT] = None
            return conds
        tracker = getattr(self, "_flash_tracker", None)
        if conn != "ok" or tracker is None or not tracker.last_ok():
            return conds          # 连上之后第一次没查到：交回的是上一份，这一跳不算
        conds[GONE_INCIDENT] = False
        st["idle_from"] = None
        st["was_running"] = base.get("running") is True and base.get("stop_pending") is not True
        if base.get("stale"):
            st["page_ok"] = False
            return conds          # 连得上但很久没更新：里面的值是旧的，不据此挂也不据此撤
        paused = base.get("paused_reason")
        conds[DIALOG_INCIDENT] = paused == "awaiting_approval"
        conds[FAILING_INCIDENT] = paused == "error"
        conds[STOPPED_INCIDENT] = self._flash_remind_stopped(st, base)
        if conds[STOPPED_INCIDENT] is not False and not self._flash_remind_listening():
            # 同传此刻没在听（正常下播以后）：不出，已挂的撤掉，这一回也不再留着
            st["stop"] = None
            conds[STOPPED_INCIDENT] = False
        return conds

    def _flash_remind_listening(self):
        """同传此刻在不在听一场（_stream_active）。拿不到或出错就当在听：宁可多说一回，不漏掉真异常。"""
        fn = getattr(self, "_stream_active", None)
        if not callable(fn):
            return True
        try:
            return bool(fn())
        except Exception:
            return True

    @staticmethod
    def _flash_remind_stopped(st, base):
        """「自己停了」：last_stop 要这一跳和上一跳 page 都是 ok、stop_pending 不是 true 才读（同 _flash_observe：
        停止还在排队、页面在加载或没列表时那一项可能是旧的）；第一次读到的当基线，不出条；
        at 变大、或 at 一样而 (how, by, request_id) 变了才算新的一回；新的一回里 by 是 auto 才说，别的（panel、tlt、
        认不出）都不说，并把之前那一回收起。说了以后看到 running 先不是 true、之后又变回 true，就是人重新开始了，收起。"""
        page_ok = base.get("page") == "ok"
        readable = page_ok and st["page_ok"] and base.get("stop_pending") is not True
        st["page_ok"] = page_ok
        running = base.get("running")
        last = base.get("last_stop")
        if readable and last is None and st["ls_base"] is None:
            st["ls_base"] = _NO_STOP          # 读到过、什么都没有：之后第一次出现的 last_stop 算新的一回
        if readable and isinstance(last, dict):
            at = flash_sale.parse_iso(last.get("at"))
            key = (last.get("how"), last.get("by"), last.get("request_id"))
            old = st["ls_base"]
            if at is not None:
                if old is None:
                    st["ls_base"] = (at, key)
                elif old[0] is None or at > old[0] or (at == old[0] and key != old[1]):
                    st["ls_base"] = (at, key)
                    st["since"].pop(STOPPED_INCIDENT, None)
                    st["raised"].pop(STOPPED_INCIDENT, None)
                    # 正常下播（how 是 idle、six）也是 by=auto，不算自己停了；认不出的 how 照出（那才是真异常）
                    auto = last.get("by") == "auto" and last.get("how") not in _NORMAL_HOW
                    st["stop"] = {"at": at, "seen_off": False} if auto else None
        ep = st["stop"]
        if ep is None:
            return False
        if running is not True:
            ep["seen_off"] = True
        elif ep["seen_off"]:
            st["stop"] = None
            return False
        return ep["seen_off"]

    # ---- 挂和撤 -----------------------------------------------------------------------------

    async def _flash_remind_apply(self, st, key, cond, mono):
        if cond is None:
            return
        since, raised = st["since"], st["raised"]
        if not cond:
            since.pop(key, None)
            raised.pop(key, None)
            if self._incident_shown(key) is not None:
                await self._incident(key, "clear")
            return
        started = since.setdefault(key, mono)
        if raised.get(key) or mono - started < _HOLD_SEC[key]:
            return
        raised[key] = True
        await self._incident(key, "warn", self._flash_remind_text(key, st))
        if key == GONE_INCIDENT:
            # 闪购助手没了：「确认框」「连续失败」那两句已经说不准了，先从界面撤下（强复查 F 建议 2）。
            # 还在界面上的 = 没点过 ×：撤下并擦掉 raised，再连上、事情还在就马上再出；点过 × 的不在界面上，不进这里，不再出
            for other in (FAILING_INCIDENT, DIALOG_INCIDENT):
                if self._incident_shown(other) is not None:
                    raised.pop(other, None)
                    await self._incident(other, "clear")

    @staticmethod
    def _flash_remind_text(key, st):
        """每条一句：先说对直播的影响，再说能做的事。只写看到的，不猜原因。"""
        if key == STOPPED_INCIDENT:
            at = (st.get("stop") or {}).get("at")
            when = time.strftime("%H:%M", time.localtime(at)) if at is not None else "--:--"
            return L("闪购助手在 {time} 自己停了，闪购不会再自动续上。要继续，点顶栏的「闪购」，再点「开始」。",
                     "Flash Sale Helper stopped by itself at {time}, so Flash Sales won’t renew on their own. "
                     "To continue, open Flash Sale in the top bar and click Start.").format(time=when)
        if key == GONE_INCIDENT:
            return L("闪购助手没有回应，闪购不会再自动续上。请检查专用 Chrome 和闪购助手是否还开着。",
                     "Flash Sale Helper isn’t responding, so Flash Sales won’t renew on their own. "
                     "Check that the dedicated Chrome and Flash Sale Helper are still open.")
        if key == FAILING_INCIDENT:
            return L("闪购助手连续失败太多次，已暂停，闪购不会再自动续上。请去专用 Chrome 里看一眼闪购助手的面板。",
                     "Flash Sale Helper paused after too many failures in a row, so Flash Sales won’t renew "
                     "on their own. Check the Flash Sale Helper panel in the dedicated Chrome.")
        return L("专用 Chrome 里弹出了确认框，处理之前闪购不会续开。请核对后点确定或取消。",
                 "A confirmation is waiting in the dedicated Chrome, and Flash Sales won’t renew until you "
                 "answer it. Check it, then confirm or cancel.")
