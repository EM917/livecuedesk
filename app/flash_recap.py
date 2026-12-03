"""闪购回顾的记账：把闪购助手每一跳的状态（app/flash_sale.py StatusTracker 交出的那份 dict）折成「一轮一条」
的记录，给 app/pipeline_flash_recap.py 写进这一场的审计（flash_round、flash_link，见 app/audit.py）。

纯逻辑：不 import post_control、不读密钥、不做 IO、不打印；时间由调用方传（单调时钟 mono 管计时，墙钟 wall
只用来写开始、结束的时刻）。不碰闪购助手，也不替人按任何按钮。

怎么记（每个数都是「看到的」，库存的升降是两次查询之间的差，所以带「约」）：
- 连接：状态里 conn 不是 ok、或 stale 为真，当作没读到。首次和每次变化各出一条 flash_link（ok / stale / down / bad）。
  断开超过 GAP_SEC 秒回来：先把所有没收的轮收掉（end=link_gap），表清空，每个商品从头算起，和一场刚开始一样：
  回来第一眼看到它正在 live，这一轮的开头没看到，按「中途才看到」（mid=True：卖了多少只算看到的这一段）；
  第一眼看到它停着（stopped、between_rounds 这类已知的非 live 状态），之后新开的那一轮是从头看到的，不算中途。
  不超过的接着记。续开的基线不清：断开那段里的续开，回来以后照差值算进新开的那一轮；
- 续开：每个商品每一跳先算 renewals 的差值，变大才算续开、变小只重置基线；续开记在它换出来的那一轮上
  （轮号变了时记在新的一轮，不记在刚收的旧轮上）；
- 一轮：商品 state 是 live 时累计。库存（stock_left）降了算卖出、涨了算补货；轮号（round）变了就收旧开新
  （end=round_changed）；state 变成别的已知状态（stopped、between_rounds……）的那一跳，这一跳里最后一段下降
  还要算（closing_drop，闪购收尾前最后几件常常卖在这一跳）再收（end=left_live）；
- unknown：只暂停，不累计也不收；连着超过 UNKNOWN_SEC 秒才收（end=unknown_timeout）；
- 商品不在列表里：连续 ABSENT_TICKS 跳都不在才收（end=gone），一次抖动不收；
- 每一跳最多往 observed_sec 加 OBSERVE_CAP_SEC 秒（查询之间隔得再久也只算看到的这一小段）；
- 商品名（title）只截 TITLE_CAP 个字，只进本机的审计记录；
- flush：这一场要关了，把还开着的轮收掉（end=session_end）。可以反复调，第二次起什么都不交；调过以后 note 也什么都不交。
"""
from datetime import datetime

TITLE_CAP = 30
GAP_SEC = 120.0
UNKNOWN_SEC = 120.0
OBSERVE_CAP_SEC = 15.0
ABSENT_TICKS = 2
LINKS_CAP = 500           # 一场最多记这么多条 flash_link：连接在 ok / stale 间来回跳也不会一直写，超了只数（links_dropped）
ROUNDS_CAP = 3000          # 一场最多记这么多条 flash_round：再多就不记了（dropped 数着），审计文件不能被它撑大

LIVE = "live"
UNKNOWN = "unknown"


def _int(value):
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _iso(wall):
    try:
        return datetime.fromtimestamp(float(wall)).isoformat(timespec="seconds")
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def _title(value):
    if not isinstance(value, str):
        return None
    cleaned = "".join(ch for ch in value if ch >= " " and ch != "\x7f")
    return cleaned[:TITLE_CAP] or None


def link_of(state):
    """这一跳的连接状态：ok / stale（连上了但闪购助手的更新时间不动了）/ down（连不上）/ bad（回话读不懂）。"""
    conn = state.get("conn") if isinstance(state, dict) else None
    if conn == "ok":
        return "stale" if state.get("stale") is True else "ok"
    if conn == "bad_response":
        return "bad"
    return "down"


class FlashRecap:
    def __init__(self):
        self.dropped = 0              # 超过 ROUNDS_CAP 没记的轮数
        self.links_dropped = 0        # 超过 LINKS_CAP 没记的连接变化数
        self._links_written = 0
        self._link = None             # 最近一次交出去的连接状态
        self._last_mono = None        # 上一跳的单调时钟
        self._good_mono = None        # 最近一次连接好（ok）的那一跳
        self._bad = False             # 现在是不是在连接不好的那一段里
        self._meta = {}               # 商品号 -> {"ren", "absent", "unk", "pending", "seen"}
        self._rounds = {}             # 商品号 -> 还开着的一轮
        self._written = 0
        self._flushed = False
        self._ren_carry = {}          # 断开超时回来的那一跳用：清表前各商品的续开基线，只为了续开不丢
        self._gap_tick = False        # 这一跳是断开超时后回来的第一跳：这一跳里新建的商品记录 mid 先带上它（第一眼停着的会被清掉，见 _product）

    # ---- 对外 ----

    def note(self, state, mono, wall):
        """这一跳的状态。返回要写的记录 [(类型, 字段 dict)]，类型是 "flash_link" 或 "flash_round"。只读 state 里用到的字段。"""
        if self._flushed or not isinstance(state, dict):
            return []
        out = []
        dt = 0.0 if self._last_mono is None else max(0.0, mono - self._last_mono)
        self._last_mono = mono
        link = link_of(state)
        if link != self._link:
            if self._links_written < LINKS_CAP:
                self._links_written += 1
                out.append(("flash_link", {"state": link, "prev": self._link}))
            else:
                self.links_dropped += 1
            self._link = link
        if link != "ok":
            self._bad = True
            return out
        if self._bad:
            self._bad = False
            if self._good_mono is not None and mono - self._good_mono > GAP_SEC:
                out.extend(self._close_all("link_gap", wall))
                self._ren_carry = {pid: m["ren"] for pid, m in self._meta.items() if m["ren"] is not None}
                self._meta.clear()          # 全表重来，和一场刚开始一样：回来第一眼就是 live 的那一轮算中途，第一眼停着的下一轮不算（见 _product）
                self._gap_tick = True
        self._good_mono = mono
        seen = set()
        for product in state.get("products") or []:
            pid = product.get("id") if isinstance(product, dict) else None
            if not isinstance(pid, str) or not pid or pid in seen:
                continue
            seen.add(pid)
            self._product(pid, product, mono, wall, dt, out)
        self._gap_tick = False
        self._ren_carry = {}
        for pid in list(self._meta):
            if pid in seen:
                continue
            meta = self._meta[pid]
            meta["absent"] += 1
            if meta["absent"] >= ABSENT_TICKS:
                cur = self._rounds.get(pid)
                if cur is not None:
                    out.append(self._close(pid, "gone", wall))
                del self._meta[pid]
        return [item for item in out if item is not None]

    def flush(self, wall):
        """这一场要关了：收掉还开着的轮。幂等。"""
        if self._flushed:
            return []
        self._flushed = True
        return self._close_all("session_end", wall)

    # ---- 内部 ----

    def _product(self, pid, product, mono, wall, dt, out):
        status = product.get("state")
        left = _int(product.get("stock_left"))
        rnd = _int(product.get("round"))
        ren = _int(product.get("renewals"))
        meta = self._meta.get(pid)
        first = meta is None
        if first:
            meta = self._meta[pid] = {"ren": self._ren_carry.get(pid), "absent": 0, "unk": None, "pending": 0, "seen": False,
                                      "mid": self._gap_tick}
        meta["absent"] = 0
        delta = 0
        if ren is not None:
            if meta["ren"] is not None and ren > meta["ren"]:
                delta = ren - meta["ren"]
            meta["ren"] = ren             # 变小只重置
        cur = self._rounds.get(pid)
        if status == UNKNOWN:
            meta["pending"] += delta
            if meta["unk"] is None:
                meta["unk"] = mono
            elif cur is not None and mono - meta["unk"] > UNKNOWN_SEC:
                out.append(self._close(pid, "unknown_timeout", wall))
                meta["mid"] = True        # 收了轮之后回到 live：新开的这一轮开头没看到，按中途才看到
            return
        meta["unk"] = None
        if status == LIVE:
            if cur is not None and rnd is not None and cur["round"] is not None and rnd != cur["round"]:
                out.append(self._close(pid, "round_changed", wall))
                cur = None
            if cur is None:
                cur = self._open(pid, product, rnd, left, wall, mid=(not meta["seen"]) or meta["mid"],
                                 renewals=delta + meta["pending"])
                meta["pending"] = 0
                meta["mid"] = False
            else:
                cur["renewals"] += delta + meta["pending"]     # unknown 那几跳里记下的续开，回到 live 这一轮还开着就并进来
                meta["pending"] = 0
                cur["observed"] += min(OBSERVE_CAP_SEC, dt)
                self._stock(cur, left)
                title = _title(product.get("title"))
                if title:
                    cur["title"] = title
            meta["seen"] = True
            return
        meta["seen"] = True
        meta["mid"] = False               # 已知的非 live 状态：之前留下的「中途」标记（unknown 超时、断开超时回来的那一跳）作废，之后完整看到的新一轮不算中途
        meta["pending"] += delta
        if cur is not None:
            before = cur["sold"]
            cur["observed"] += min(OBSERVE_CAP_SEC, dt)
            if left is not None and cur["last_left"] is not None and left < cur["last_left"]:
                cur["sold"] += cur["last_left"] - left
                cur["last_left"] = left
            cur["closing_drop"] = cur["sold"] - before
            out.append(self._close(pid, "left_live", wall))

    def _open(self, pid, product, rnd, left, wall, mid, renewals):
        cur = {"round": rnd, "title": _title(product.get("title")), "mid": bool(mid),
               "total": _int(product.get("stock_total")), "start_left": left, "last_left": left,
               "sold": 0, "restocked": 0, "renewals": renewals, "observed": 0.0,
               "closing_drop": 0, "opened_wall": wall}
        self._rounds[pid] = cur
        return cur

    @staticmethod
    def _stock(cur, left):
        if left is None:
            return
        last = cur["last_left"]
        if last is not None:
            if last > left:
                cur["sold"] += last - left
            elif left > last:
                cur["restocked"] += left - last
        cur["last_left"] = left

    def _close(self, pid, why, wall):
        cur = self._rounds.pop(pid, None)
        if cur is None:
            return None
        if self._written >= ROUNDS_CAP:
            self.dropped += 1
            return None
        self._written += 1
        return ("flash_round", {
            "product_id": pid, "title": cur["title"], "round": cur["round"], "mid": cur["mid"],
            "stock_total": cur["total"], "start_left": cur["start_left"], "end_left": cur["last_left"],
            "sold": cur["sold"], "restocked": cur["restocked"], "renewals": cur["renewals"],
            "observed_sec": round(cur["observed"], 1), "closing_drop": cur["closing_drop"],
            "end": why, "opened_at": _iso(cur["opened_wall"]), "closed_at": _iso(wall)})

    def _close_all(self, why, wall):
        out = []
        for pid in list(self._rounds):
            item = self._close(pid, why, wall)
            if item is not None:
                out.append(item)
        return out
