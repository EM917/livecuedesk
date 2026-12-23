"""「商品清单」的 Pipeline 侧胶水：「每场回顾」里那个按钮、进度和结果。怎么整理、发什么、怎么核对在 app/goods_list.py。

- goods_get：只读本机（有没有以前整理好的、这一场有几句字幕），不外发任何东西；页面点开某一场就会发。
- goods_make：真的把这一场的字幕原文发给 Anthropic。只在用户点了按钮时由页面发出；这里再把一道关：本机页面以外的来源
  （没带 Origin 的本机进程，见 app/server.py CONTROL_SOURCE）不认，手机和浮窗的入站本来就到不了这里。
- 正在直播（含正在连接）时不整理：下播以后才做，不和识别抢这台电脑。开始整理之后又开了播，已经在跑的照跑完：它只在等网络。
- 同一场正在整理时再点一次不会再发一份。
- 只发代码和数据，句子由 web/goods.js 拼。手机同看、浮窗收不到：goods 不在 app/viewer.py 的 ALLOW、浮窗的 FLOAT_TYPES 里。
- 演示模式不读真实记录，也不外发。
"""
import asyncio

from . import goods_list
from .server import CONTROL_SOURCE

_SHOWN = ("made_at", "parts", "until", "dropped", "more", "items")


class GoodsMixin:
    def _init_goods(self):
        self._goods_running = {}         # 正在整理的场次 id → {"done", "total"}

    async def _publish_goods(self, session_id, error=None, fresh=None):
        """告诉页面这一场的清单现在是什么样。error 是刚才没成功的原因；fresh 是刚整理好、但没存成硬盘的那一份。"""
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
            made = fresh or saved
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
            elif not self._goods_key():
                reply["state"] = "no_key"
            else:
                reply["state"] = "idle"
        await self.server.broadcast(reply)

    async def _goods_read(self, session_id):
        def work():
            try:
                return goods_list.read_lines(session_id), goods_list.load(session_id)
            except Exception as exc:
                print("[警告] 商品清单：这一场的记录没能读出来：{}".format(type(exc).__name__))
                return None, None
        return await asyncio.get_running_loop().run_in_executor(None, work)

    @staticmethod
    def _goods_key():
        from .translator import api_key
        return api_key("ANTHROPIC_API_KEY")

    def _request_goods(self, session_id):
        """页面上点了「整理商品清单」。不等结果。"""
        if CONTROL_SOURCE.get() != "page" or goods_list.path_of(session_id) is None:
            return None
        ready = not self._recap_demo() and not self._stream_active() and self._goods_key()
        if ready and session_id not in self._goods_running:
            self._goods_running[session_id] = {"done": 0, "total": 0}      # 先占住：连点两下只发一份
            self._spawn(self._make_goods(session_id))
        else:
            self._spawn(self._publish_goods(session_id))                   # 做不了（或已经在做）：把原因告诉页面
        return None

    async def _make_goods(self, session_id):
        from .translator import anthropic_workspace
        error = fresh = None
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
                error = await self._keep_goods(session_id, made, old, error)
                fresh = made if error is not None and error["code"] == "save" else None
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            print("[警告] 商品清单没能整理出来：{}".format(type(exc).__name__))
            error = {"code": "internal", "http": None}      # 程序自己出错，不是 Claude 答错；页面用兜底那一句
        finally:
            self._goods_running.pop(session_id, None)
        await self._publish_goods(session_id, error=error, fresh=fresh)

    async def _keep_goods(self, session_id, made, old, error):
        """存下来，返回要告诉页面的错误。只整理出一部分的，不盖掉以前整场都整理好的那一份。"""
        if made is None:
            return error or {"code": "invalid", "http": None}
        partial = made["parts"]["done"] < made["parts"]["total"]
        if partial and old and old["parts"]["done"] >= old["parts"]["total"]:
            return error
        saved = await asyncio.get_running_loop().run_in_executor(None, goods_list.save, session_id, made)
        print("[信息] 商品清单：{} 段里整理出 {} 段，{} 个商品，{} 处和记录对不上没有列".format(
            made["parts"]["total"], made["parts"]["done"], len(made["items"]), made["dropped"]))
        if not saved:
            return {"code": "save", "http": None}
        return error if error is not None and error["code"] in goods_list.FATAL else None
