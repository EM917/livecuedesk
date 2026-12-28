# i18n: done
"""「每场回顾」的 Pipeline 侧胶水：「记录与系统」里「每场回顾」那一行右边的一行小字（最近一场的摘要），和点开以后的整页数据。

数据怎么算在 app/session_recap.py（读审计文件，只读）；这里只管接线：
- 摘要（config.recap_summary）：启动时、每一场收尾以后各推一次。配置里有它，hello 整份带上；
- 整页（{"type": "recap"}）：页面发 recap_get（可带 id；不带就是最近一场）才算、才发，不主动推；
- 都放进线程里读文件（审计文件可能几十 MB），不占事件循环；出错只在终端说一次，不挡任何别的事；
- 手机同看、浮窗收不到：recap 不在 app/viewer.py 的 ALLOW 里（默认拒绝）；浮窗只收 FLOAT_TYPES；
  config 里的 recap_summary 不在 FLOAT_CONFIG_KEYS 里，手机收不到 config；
- 演示模式（--demo）不读真实记录：main.py 不调启动那一次；摘要和整页这里也先看一眼 args.demo（_recap_demo），
  是演示就直接回空。录屏、截图里不会出现真实场次和商品名。
"""
import asyncio

from . import session_recap

SUMMARY_KEY = "recap_summary"


def _summary_of(row):
    if not isinstance(row, dict):
        return None
    return {"id": row.get("id"), "started_at": row.get("started_at"), "duration_sec": row.get("duration_sec"),
            "complete": row.get("complete") is True, "heard_pct": row.get("heard_pct"), "breaks": row.get("breaks")}


class RecapMixin:
    def _init_recap(self):
        self._recap_task = None          # 正在算摘要的后台任务
        self._recap_dirty = False        # 算的时候又来了一次：算完再来一遍
        self._recap_warned = False
        self.server.config[SUMMARY_KEY] = None

    def _recap_excluded(self):
        """正在进行的这一场不列：它的审计文件还在写。"""
        audit = getattr(self, "audit", None)
        path = getattr(audit, "path", None) if audit is not None else None
        return [path] if path else []

    def _recap_demo(self):
        """演示模式（--demo，拿来截图、录屏）：回顾一律当没有，不读真实记录（里面有真实商品名和销售数字）。
        半成品实例（Pipeline.__new__，没有 args）不是演示。只认 True：MagicMock 一类替身的属性不算。"""
        return getattr(getattr(self, "args", None), "demo", False) is True

    def _recap_warn(self, exc):
        if self._recap_warned:
            return
        self._recap_warned = True
        print("[警告] 每场回顾没能读出来（直播不受影响）：{}".format(type(exc).__name__))

    async def _publish_recap_summary(self):
        """算最近一场的摘要，变了才推（config 广播 {"recap_summary": …}）。出什么错都不抛。演示模式什么都不读、不推。"""
        if self._recap_demo():
            return
        try:
            loop = asyncio.get_running_loop()
            exclude = self._recap_excluded()
            rows = await loop.run_in_executor(None, lambda: session_recap.list_recaps(limit=1, exclude=exclude))
            info = _summary_of(rows[0]) if rows else None
            if info == self.server.config.get(SUMMARY_KEY):
                return
            self.server.config[SUMMARY_KEY] = info
            await self.server.broadcast({"type": "config", SUMMARY_KEY: info})
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self._recap_warn(exc)

    def _kick_recap_summary(self):
        """一场收尾（关了审计）以后调：在后台重算摘要。已经有一个在算就记一笔，它算完再来一遍。不等结果、不抛。"""
        try:
            task = getattr(self, "_recap_task", None)
            if task is not None and not task.done():
                self._recap_dirty = True
                return
            if not hasattr(self, "_bg_tasks"):
                return
            self._recap_task = self._spawn(self._recap_summary_loop())
        except Exception as exc:
            self._recap_warn(exc)

    async def _recap_summary_loop(self):
        while True:
            self._recap_dirty = False
            await self._publish_recap_summary()
            if not self._recap_dirty:
                return

    async def _publish_recap(self, session_id=None):
        """点开「每场回顾」或翻到某一场：算那一场（不带 id 就是最近一场）连同最近 30 场的列表，发给页面。
        回包带 asked（请求时的 id，没带是 "latest"），页面据此丢掉迟到的旧回包。读不出的 id 回 recap: None。"""
        asked = session_id if isinstance(session_id, str) and session_id else "latest"
        reply = {"type": "recap", "asked": asked, "list": [], "recap": None}
        if self._recap_demo():
            await self.server.broadcast(reply)      # 演示模式：回空的，不读文件（页面写「还没有」）
            return
        try:
            loop = asyncio.get_running_loop()
            exclude = self._recap_excluded()

            def work():
                rows = session_recap.list_recaps(exclude=exclude)
                target = (rows[0]["id"] if rows else None) if asked == "latest" else asked
                if not target:
                    return rows, None, None
                try:
                    return rows, session_recap.recap_of(target), None
                except Exception as exc:        # 这一场读坏了：列表照发，页面写「读不出这一场的记录」
                    return rows, None, exc

            rows, recap, bad = await loop.run_in_executor(None, work)
            reply["list"] = rows
            reply["recap"] = recap
            if bad is not None:
                self._recap_warn(bad)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self._recap_warn(exc)
        await self.server.broadcast(reply)
