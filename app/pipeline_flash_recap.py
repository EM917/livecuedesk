# i18n: done
"""闪购回顾的 Pipeline 侧胶水：监听中，每一跳闪购轮询查完以后，把状态交给 FlashRecap（app/flash_recap.py）记账，
记出来的 flash_link、flash_round 写进这一场自己的审计；这一场的审计要关了，由 AuditLog.pre_close 把还没收的轮收掉。

为什么单独放一个文件：app/pipeline_flash.py 和 app/flash_sale.py 不许碰审计（tests/test_pipeline_flash.py 读语法树钉着）。
这里只读轮询交出的状态（_flash_tick 里 _flash_observe 之后调 _flash_recap_note，只传一份 dict），不碰 post_control、
不读密钥、不改状态、不广播；闪购面板收到的推送和以前逐字节相同。

几条底线：
- 只在监听中记：没有这一场的会话状态、这一场的审计不是当前审计、这一场已经在收尾，都不记；
- TLT_FLASH_RECAP=0 整个关掉（审计里就没有 flash_*）；
- 整个包 try/except，出错只在终端说一次（中文，不打印商品名），不挡轮询，也不挡关审计；
- 商品名只进审计（本机文件），不进终端、不进推给页面的任何消息；
- 状态挂在 sess["flash_recap"]（这一场自己的会话状态），所以换场、晚到的旧任务不会串到下一场。
"""
import os
import time

from .flash_recap import FlashRecap

ENV_OFF = "TLT_FLASH_RECAP"
_WARNED = "flash_recap_warned"


def recap_enabled():
    return os.environ.get(ENV_OFF, "").strip() != "0"


class FlashRecapMixin:
    def _flash_recap_note(self, base):
        """_flash_tick 里每一跳调一次。base 是 StatusTracker 刚交出来的状态。"""
        if not recap_enabled():
            return
        sess = None
        try:
            sess = getattr(self, "_session_state", None)
            if not isinstance(sess, dict) or sess.get("ending"):
                return
            audit = sess.get("audit")
            if audit is None or getattr(self, "audit", None) is not audit:
                return
            recap = sess.get("flash_recap")
            if recap is None:
                recap = sess["flash_recap"] = FlashRecap()
                audit.pre_close = lambda: self._flash_recap_flush(audit, sess)
            mono = self._flash_mono()
            wall = getattr(self, "_flash_now", time.time)()
            self._flash_recap_write(audit, recap.note(base, mono, wall))
        except Exception as exc:
            self._flash_recap_warn(sess, exc)

    def _flash_recap_flush(self, audit, sess):
        """AuditLog.pre_close：关审计之前把没收的轮写进来。只收这一场自己的（sess 是闭包里绑的那一份）。"""
        try:
            recap = sess.get("flash_recap") if isinstance(sess, dict) else None
            if recap is None:
                return
            wall = getattr(self, "_flash_now", time.time)()
            self._flash_recap_write(audit, recap.flush(wall))
        except Exception as exc:
            self._flash_recap_warn(sess, exc)

    @staticmethod
    def _flash_recap_write(audit, records):
        for kind, fields in records:
            if kind == "flash_round":
                audit.flash_round(**fields)
            elif kind == "flash_link":
                audit.flash_link(fields.get("state"), **{k: v for k, v in fields.items() if k != "state"})

    @staticmethod
    def _flash_recap_warn(sess, exc):
        """出错只说一次、只说异常种类。"""
        if isinstance(sess, dict):
            if sess.get(_WARNED):
                return
            sess[_WARNED] = True
        print("[警告] 闪购回顾记账出错（直播和闪购不受影响）：{}".format(type(exc).__name__))
