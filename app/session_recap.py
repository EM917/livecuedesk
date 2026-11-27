"""每场回顾的「算」：从一场的审计文件（logs/session-*.jsonl）里数出这一场的概况，给设置里「每场回顾」那一行用
（app/pipeline_recap.py 接线，web/recap.js 画）。

只读审计，不写任何东西；返回值里只有数字、代码、时间和截到 30 字的商品名，没有字幕原文、译文、弹幕、主播名、房间地址。
顶部只 import 标准库：要用目录时才在函数里 `from . import audit`（取 audit.LOG_DIR，测试把它指到临时目录）。

怎么数（每个「约」都是因为输入本来就是估的）：
- 起止、多长：session_start 的 started_at 到 session_end 的 ended_at；没有 session_end（崩了、被强杀）就到最后一条
  stream_summary 的时间，complete=false；
- 听到约百分之几：audio_sec ÷ heard_span_sec（第一帧直播音频起算，0.22.0 起 session_end 和 stream_summary 才带）；
  更早的场次没有 heard_span_sec，退回 monitored_sec（从开场起算，含加载模型，所以偏低），basis 写 monitored；
- 断了几次：session_end 里的 breaks（没有 session_end 就取最后一条 stream_summary 的）。每一轮拉流结束算一次，所以
  这一场自己收尾（下播、你点停止、关窗口……见 END_FROM_OUTSIDE）时最后那一轮不算断，减一。
  另有 _breaks_by_stream_break：数 stream_break 记录、同样规则，只给测试和字段对拍，两种数法必须一致；
- 字幕：有文字的 segment 条数；违禁词提醒：alert 条数；弹幕：session_end 的 comments_received（没有就是 None）；
  segment 逐条数完就丢，不留文字；
- 闪购：flash_round 记录（app/flash_recap.py 写的）。按商品、按轮；mid=true 的轮是「中途才看到」，每轮卖多少只算看到的那一段。
  0.22.0 之前的场次没有这些记录，flash.has_rounds=false，页面不写数。
"""
import json
import os
import re
from datetime import datetime

VERSION = 1
ID_RE = re.compile(r"session-\d{8}-\d{6}(?:-\d{1,2})?")
LIST_LIMIT = 30
MIN_SESSION_SEC = 30                    # 短于这么久的场（开了马上停、没拿到流）不列
TAIL_START_BYTES = 64 * 1024
TAIL_MAX_BYTES = 8 * 1024 * 1024
MAX_PRODUCTS = 100
MAX_ROUNDS_PER_PRODUCT = 50
# 这一场是被外面结束的（下播、点停止、关窗口、收到退出信号、换场、更新）：最后那一轮拉流是被它结束的，不算「断了」
END_FROM_OUTSIDE = ("offline", "user_stop", "stopped", "window_closed", "signal", "new_session", "update", "cancelled")


# ---- 读文件 ----

def _dir(directory=None):
    if directory is not None:
        return directory
    from . import audit
    return audit.LOG_DIR


def _loads(line):
    try:
        rec = json.loads(line)
    except (ValueError, UnicodeDecodeError):
        return None
    return rec if isinstance(rec, dict) else None


def _read_head(path):
    """第一行（整条 session_start）。读不出、第一行不是 session_start 返回 None。"""
    try:
        with open(path, "rb") as fh:
            line = fh.readline(1024 * 1024)
    except OSError:
        return None
    rec = _loads(line)
    return rec if rec is not None and rec.get("type") == "session_start" else None


STAT_KEYS = ("audio_sec", "heard_span_sec", "monitored_sec", "breaks")


def _lacks_stats(end):
    """session_end 里没有听到、断了几次要用的字段（没带结束原因的收尾不并拉流汇总）：audio_sec、breaks 缺一，
    或者 heard_span_sec、monitored_sec 一个都没有。"""
    return (_num(end.get("audio_sec")) is None or _int(end.get("breaks")) is None
            or (_num(end.get("heard_span_sec")) is None and _num(end.get("monitored_sec")) is None))


def _tail_done(found):
    end = found["session_end"]
    if end is None:
        # session_end 一定是最后一条：往回读已经找到 stream_summary 还没见到它，就是没收尾，别再翻
        return found["stream_summary"] is not None
    return found["stream_summary"] is not None or not _lacks_stats(end)


def _stats(end, summary):
    """听到、断了几次用的数：先 session_end，它缺的那一项再用最后一条 stream_summary 的（逐项补）。都没有返回 None。"""
    if end is None:
        return summary
    if summary is None:
        return end
    out = {}
    for key in STAT_KEYS:
        value = end.get(key)
        if _num(value) is None:
            value = summary.get(key)
        if _num(value) is not None:
            out[key] = value
    return out


def _tail_records(path):
    """从文件尾往前找最后一条 session_end 和最后一条 stream_summary：{"session_end": rec 或 None, "stream_summary": …}。
    先读最后 64 KB，找不齐再翻倍，最多 8 MB。session_end 的听到、断了几次字段不全时，继续往前找 stream_summary 来补。"""
    found = {"session_end": None, "stream_summary": None}
    try:
        size = os.path.getsize(path)
        window = TAIL_START_BYTES
        with open(path, "rb") as fh:
            while True:
                start = max(0, size - window)
                fh.seek(start)
                data = fh.read(size - start)
                lines = data.split(b"\n")
                if start > 0:
                    lines = lines[1:]          # 第一行多半被截了半截
                for line in reversed(lines):
                    for kind in ("session_end", "stream_summary"):
                        if found[kind] is None and (b'"type": "%s"' % kind.encode()) in line:
                            rec = _loads(line)
                            if rec is not None and rec.get("type") == kind:
                                found[kind] = rec
                    if _tail_done(found):
                        break
                if _tail_done(found) or start == 0 or window >= TAIL_MAX_BYTES:
                    return found
                window *= 2
    except OSError:
        return found


def _when(value):
    try:
        return datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None


def _num(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _int(value):
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


# ---- 算 ----

def _heard(summary):
    """{"audio_sec", "span_sec", "pct", "basis"}：pct 是 0–100 的整数，算不出是 None。summary 是 session_end 或 stream_summary。"""
    audio = _num(summary.get("audio_sec")) if summary else None
    span = _num(summary.get("heard_span_sec")) if summary else None
    basis = "heard"
    if not span:
        span = _num(summary.get("monitored_sec")) if summary else None
        basis = "monitored"
    pct = None
    if audio is not None and span and span > 0:
        pct = int(round(max(0.0, min(1.0, audio / span)) * 100))
    return {"audio_sec": None if audio is None else round(audio, 1),
            "span_sec": None if not span else round(span, 1), "pct": pct, "basis": basis}


def _breaks(summary, end_reason):
    n = _int(summary.get("breaks")) if summary else None
    if n is None:
        return None
    if end_reason in END_FROM_OUTSIDE and n > 0:
        n -= 1
    return n


def _breaks_by_stream_break(records, end_reason):
    """数 stream_break 记录、同样的减一规则。records 是整场的记录（或只有 type 的轻量 dict），只给测试对拍。"""
    n = sum(1 for rec in records if isinstance(rec, dict) and rec.get("type") == "stream_break")
    if end_reason in END_FROM_OUTSIDE and n > 0:
        n -= 1
    return n


def _duration(head, end, summary):
    start = _when(head.get("started_at")) if head else None
    stop = _when(end.get("ended_at")) if end else None
    if stop is None and summary:
        stop = _when(summary.get("at"))
    if start is None or stop is None:
        return None
    return max(0, int(round((stop - start).total_seconds())))


def _id_of(path):
    name = os.path.basename(str(path))
    return name[:-len(".jsonl")] if name.endswith(".jsonl") else name


def _sort_key(name):
    m = re.fullmatch(r"session-(\d{8}-\d{6})(?:-(\d{1,2}))?\.jsonl", name)
    return (m.group(1), int(m.group(2) or 1)) if m else None


def list_recaps(limit=LIST_LIMIT, exclude=None, directory=None):
    """最近的场次（新的在前，最多 limit 场）：[{"id", "started_at", "duration_sec", "complete", "heard_pct", "breaks"}]。
    跳过只有头的、短于 MIN_SESSION_SEC 的；exclude 是不要列的场次 id（或文件名、路径）的集合，传正在进行的这一场。"""
    folder = _dir(directory)
    skip = {_id_of(item) for item in (exclude or ())}
    try:
        names = [n for n in os.listdir(str(folder)) if _sort_key(n) is not None]
    except OSError:
        return []
    names.sort(key=_sort_key, reverse=True)
    rows = []
    for name in names:
        if len(rows) >= limit:
            break
        sid = name[:-len(".jsonl")]
        if sid in skip:
            continue
        path = os.path.join(str(folder), name)
        head = _read_head(path)
        if head is None:
            continue
        tail = _tail_records(path)
        end, summary = tail["session_end"], tail["stream_summary"]
        stats = _stats(end, summary)
        if stats is None:
            continue                        # 只有头：什么都没听到
        duration = _duration(head, end, summary)
        if duration is not None and duration < MIN_SESSION_SEC:
            continue
        reason = end.get("reason") if end else None
        rows.append({"id": sid, "started_at": head.get("started_at"), "duration_sec": duration,
                     "complete": end is not None, "heard_pct": _heard(stats)["pct"],
                     "breaks": _breaks(stats, reason)})
    return rows


def recap_of(session_id, directory=None):
    """一场的概况（字典，见文件头）。id 必须整个符合场次文件名；文件不存在或读不出返回 None。"""
    if not isinstance(session_id, str) or ID_RE.fullmatch(session_id) is None:
        return None
    path = os.path.join(str(_dir(directory)), session_id + ".jsonl")
    head = _read_head(path)             # session_start 的 type 排在附带键后面，不能靠行首认，单独读第一行
    if head is None:
        return None
    end = summary = None
    captions = alerts = 0
    breaks_seen = 0
    rounds, link_changes = [], 0
    dropped = 0
    try:
        with open(path, "rb") as fh:
            for line in fh:
                if b'"type": "' not in line[:20]:
                    continue
                if line.startswith(b'{"type": "segment"'):
                    rec = _loads(line)
                    if rec is not None and rec.get("text"):
                        captions += 1
                    continue                    # 文字到这里为止：不留
                if line.startswith(b'{"type": "alert"'):
                    alerts += 1
                    continue
                if line.startswith(b'{"type": "stream_break"'):
                    breaks_seen += 1
                    continue
                if line.startswith(b'{"type": "flash_link"'):
                    link_changes += 1
                    continue
                if not (line.startswith(b'{"type": "flash_round"') or line.startswith(b'{"type": "session_end"')
                        or line.startswith(b'{"type": "stream_summary"')):
                    continue
                rec = _loads(line)
                if rec is None:
                    continue
                kind = rec.get("type")
                if kind == "session_end":
                    end = rec
                elif kind == "stream_summary":
                    summary = rec
                elif kind == "flash_round":
                    if len(rounds) < MAX_PRODUCTS * MAX_ROUNDS_PER_PRODUCT:
                        rounds.append(rec)
                    else:
                        dropped += 1
    except OSError:
        return None
    stats = _stats(end, summary)
    reason = end.get("reason") if end else None
    comments = _int(end.get("comments_received")) if end else None
    out = {"v": VERSION, "id": session_id, "started_at": head.get("started_at"),
           "ended_at": end.get("ended_at") if end else None,
           "duration_sec": _duration(head, end, summary), "complete": end is not None,
           "end_reason": reason if isinstance(reason, str) else None,
           "heard": _heard(stats), "breaks": _breaks(stats, reason),
           "captions": captions, "alerts": alerts, "comments": comments,
           "flash": _flash(rounds, link_changes, dropped)}
    return out


def _flash(rounds, link_changes, dropped):
    products = {}
    order = []
    for rec in rounds:
        pid = rec.get("product_id")
        if not isinstance(pid, str):
            continue
        item = products.get(pid)
        if item is None:
            if len(products) >= MAX_PRODUCTS:
                continue
            item = products[pid] = {"title": None, "sold": 0, "renewals": 0, "rounds": []}
            order.append(pid)
        title = rec.get("title")
        if isinstance(title, str) and title:
            item["title"] = title[:30]
        sold = _int(rec.get("sold")) or 0
        renewals = _int(rec.get("renewals")) or 0
        item["sold"] += sold
        item["renewals"] += renewals
        if len(item["rounds"]) < MAX_ROUNDS_PER_PRODUCT:
            item["rounds"].append({
                "round": _int(rec.get("round")), "sold": sold, "renewals": renewals,
                "restocked": _int(rec.get("restocked")) or 0, "mid": rec.get("mid") is True,
                "observed_sec": _num(rec.get("observed_sec")), "end": rec.get("end") if isinstance(rec.get("end"), str) else None,
                "stock_total": _int(rec.get("stock_total")), "opened_at": rec.get("opened_at")})
    listed = [products[pid] for pid in order]
    return {"has_rounds": bool(rounds), "rounds": len(rounds),
            "sold": sum(p["sold"] for p in listed), "renewals": sum(p["renewals"] for p in listed),
            "products": listed, "link_changes": link_changes, "dropped": dropped}
