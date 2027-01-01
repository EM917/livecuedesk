"""「商品清单」的 Pipeline 侧胶水：「每场回顾」里那个按钮、进度和结果。怎么整理、发什么、怎么核对在 app/goods_list.py。

- goods_get：只读本机（有没有以前整理好的、这一场有几句字幕），不外发任何东西；页面点开某一场就会发。
- goods_make：真的把这一场的字幕原文发给 Anthropic。只在用户点了按钮时由页面发出；这里再把一道关：本机页面以外的来源
  （没带 Origin 的本机进程，见 app/server.py CONTROL_SOURCE）不认，手机和浮窗的入站本来就到不了这里。
- 正在直播（含正在连接）时不整理：下播以后才做，不和识别抢这台电脑。开始整理之后又开了播，已经在跑的照跑完：它只在等网络。
  答过「正在直播」的，那一场直播结束时自己再发一次状态：页面不轮询，不然按钮会一直灰着。
- 同一场正在整理时再点一次不会再发一份。一键更新进行中也不发：更新完要重启，发出去的收不回来，钱白花。
- 可能已经计了费的那几种没成功（_MAY_BE_BILLED）记着原因，再打开这一场还是这一句：不然看着像没点过，用户会再点、再付一次钱。
  密钥、余额、限流这些不记：再点不花钱，而且用户改好了再回来，还写着旧的那句就不对了。
- 没存下来的清单，每次打开这一场都再试着存一次。
- 只发代码和数据，句子由 web/goods.js 拼。手机同看、浮窗收不到：goods 不在 app/viewer.py 的 ALLOW、浮窗的 FLOAT_TYPES 里。
- 演示模式不读真实记录，也不外发。
"""
import asyncio

from . import goods_list
from .server import CONTROL_SOURCE

_SHOWN = ("made_at", "parts", "until", "dropped", "more", "items")
_MAY_BE_BILLED = ("refusal", "timeout", "offline", "too_long", "invalid", "internal")


class GoodsMixin:
    def _init_goods(self):
        self._goods_running = {}         # 正在整理的场次 id → {"done", "total"}
        self._goods_waiting = set()      # 回答过「正在直播」的场次：这一场直播一结束就再告诉页面一次，按钮才会亮回来
        self._goods_unsaved = {}         # 整理好了、但没存成硬盘的：场次 id → 清单。已经付过费，程序开着就一直给看
        self._goods_failed = {}          # 上一次没成功的原因：场次 id → error。只记 _MAY_BE_BILLED 那几种，下一次整理开始就忘掉

    async def _publish_goods(self, session_id, error=None):
        """告诉页面这一场的清单现在是什么样。error 是刚才没成功的原因。"""
        reply = {"type": "goods", "asked": session_id, "state": "missing", "lines": None,
                 "error": None, "progress": None, "list": None}
        if not isinstance(session_id, str):
            return
        if self._recap_demo():
            await self.server.broadcast(dict(reply, state="demo"))
            return
        lines, saved = await self._goods_read(session_id)
        if lines is not None:
            reply["lines"] = len(lines)
            unsaved = self._goods_unsaved.get(session_id)
            if unsaved and session_id not in self._goods_running and await self._goods_save(session_id, unsaved):
                if self._goods_unsaved.get(session_id) is unsaved:
                    self._goods_unsaved.pop(session_id)
                saved, unsaved = unsaved, None
                error = None if error and error["code"] == "save" else error
            made = unsaved or saved
            reply["list"] = {key: made.get(key) for key in _SHOWN} if made else None
            progress = self._goods_running.get(session_id)
            if progress is not None:
                reply.update(state="working", progress=dict(progress))
            elif not lines:
                reply["state"] = "empty"
            elif error is not None:
                reply.update(state="failed", error=error)
            elif self._stream_active():
                reply["state"] = "live"
                self._goods_after_live(session_id)
            elif unsaved:                                   # 别的页面打开同一场时也要说：这一份只在程序里
                reply.update(state="failed", error={"code": "save", "http": None})
            elif not self._goods_key():
                reply["state"] = "no_key"
            elif session_id in self._goods_failed:
                reply.update(state="failed", error=self._goods_failed[session_id])
            else:
                reply["state"] = "idle"
        await self.server.broadcast(reply)

    def _goods_after_live(self, session_id):
        task = getattr(self, "_stream_task", None)
        if task is None or session_id in self._goods_waiting:
            return
        self._goods_waiting.add(session_id)

        def ended(_task):
            self._goods_waiting.discard(session_id)
            self._spawn(self._publish_goods(session_id))
        task.add_done_callback(ended)

    async def _goods_read(self, session_id):
        def work():
            try:
                return goods_list.read_lines(session_id), goods_list.load(session_id)
            except Exception as exc:
                print("[警告] 商品清单：这一场的记录没能读出来：{}".format(type(exc).__name__))
                return None, None
        return await asyncio.get_running_loop().run_in_executor(None, work)

    @staticmethod
    async def _goods_save(session_id, made):
        return await asyncio.get_running_loop().run_in_executor(None, goods_list.save, session_id, made)

    @staticmethod
    def _goods_key():
        from .translator import api_key
        return api_key("ANTHROPIC_API_KEY")

    def _request_goods(self, session_id):
        """页面上点了商品清单的「生成」。不等结果。"""
        if CONTROL_SOURCE.get() != "page" or goods_list.path_of(session_id) is None:
            return None
        ready = not self._recap_demo() and not self._stream_active() and self._goods_key()
        updating = ready and self._update_in_progress()
        if ready and not updating and session_id not in self._goods_running:
            self._goods_running[session_id] = {"done": 0, "total": 0}      # 先占住：连点两下只发一份
            self._goods_failed.pop(session_id, None)
            self._spawn(self._make_goods(session_id))
        else:                                                              # 做不了（或已经在做）：把原因告诉页面
            self._spawn(self._publish_goods(session_id, {"code": "updating", "http": None} if updating else None))
        return None

    async def _make_goods(self, session_id):
        from .translator import anthropic_workspace
        error = None
        try:
            lines, old = await self._goods_read(session_id)
            if lines:
                self._goods_running[session_id] = {"done": 0, "total": len(goods_list.chunks(lines)[0])}
                await self._publish_goods(session_id)

                async def progress(done, total):
                    self._goods_running[session_id] = {"done": done, "total": total}
                    await self._publish_goods(session_id)

                made, error = await goods_list.make(session_id, lines, self._goods_key(), anthropic_workspace(),
                                                    progress)
                error = await self._keep_goods(session_id, made, self._goods_unsaved.get(session_id) or old, error)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            print("[警告] 商品清单没能整理出来：{}".format(type(exc).__name__))
            error = {"code": "internal", "http": None}      # 程序自己出错，不是 Claude 答错；页面用兜底那一句
        finally:
            self._goods_running.pop(session_id, None)
        if error is not None and error["code"] in _MAY_BE_BILLED:
            self._goods_failed[session_id] = error
        await self._publish_goods(session_id, error=error)

    async def _keep_goods(self, session_id, made, old, error):
        """存下来，返回要告诉页面的错误。只整理出一部分的，不盖掉以前整理得更全的那一份。"""
        if made is None:
            return error or {"code": "invalid", "http": None}
        if old and goods_list.coverage(old) > goods_list.coverage(made):
            return error
        saved = await self._goods_save(session_id, made)
        print("[信息] 商品清单：{} 段里整理出 {} 段，{} 个商品，{} 处没通过核对没有列".format(
            made["parts"]["total"], made["parts"]["done"], len(made["items"]), made["dropped"]))
        if not saved:
            self._goods_unsaved[session_id] = made
            return {"code": "save", "http": None}
        self._goods_unsaved.pop(session_id, None)
        return error if error is not None and error["code"] in goods_list.FATAL else None
