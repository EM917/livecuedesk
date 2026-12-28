"""每场回顾的「算」：从一场的审计文件（logs/session-*.jsonl）里数出这一场的概况，给「记录与系统」里「每场回顾」那一行用
（app/pipeline_recap.py 接线，web/recap.js 画）。

只读审计，不写任何东西；返回值里只有数字、代码、时间和截到 30 字的商品名，没有字幕原文、译文、弹幕、主播名、房间地址。
顶部只 import 标准库：要用目录时才在函数里 `from . import audit`（取 audit.LOG_DIR，测试把它指到临时目录）。

怎么数（每个「约」都是因为输入本来就是估的）：
- 起止、多长：session_start 的 started_at 到 session_end 的 ended_at；没有 session_end（崩了、被强杀）就到最后一条
  stream_summary 的时间，complete=false；崩了以后补写的 session_end（recovered=true）也算没收尾；
- 听到约百分之几：audio_sec ÷ heard_span_sec（第一帧直播音频起算，0.22.0 起 session_end 和 stream_summary 才带）；
  更早的场次没有 heard_span_sec，退回 monitored_sec（从开场起算，含加载模型，所以偏低），basis 写 monitored；
- 断了几次：session_end 里的 breaks（没有 session_end 就取最后一条 stream_summary 的）。每一轮拉流结束算一次，所以
  这一场自己收尾（下播、你点停止、关窗口……见 END_FROM_OUTSIDE）时最后那一轮不算断，减一。
  另有 _breaks_by_stream_break：数 stream_break 记录、同样规则，只给测试和字段对拍，两种数法必须一致；
- 字幕：有文字的 segment 条数；违禁词报警：alert 条数；弹幕：session_end 的 comments_received（没有就是 None）；
  segment 逐条数完就丢，不留文字；
- 闪购：flash_round 记录（app/flash_recap.py 写的）。按商品、按轮；mid=true 的轮是「中途才看到」，每轮卖多少只算看到的那一段。
  0.22.0 之前的场次没有这些记录，flash.has_rounds=false，页面不写数；
- 被崩溃切开的一场（崩了自己起来，app/pipeline_crash.py：新一份审计、旧的补 session_end(unclean_exit)，靠 session_start 的
  resumed_from 串联，不合并、不续写）：这里按「一场」看，最多串 MAX_CHAIN 份，每个接缝算一次缺口秒数
  （崩前最后一次心跳 crash_last_beat_at，到后一份第一条 segment 的 at），缺口计入分母、不计入听到，返回里多一个 crash。
- 翻译用量：只取这一场自己的 session_end 里的 api_usage（app/usage_meter.py 记的 Claude 四类次数和 token）；崩过、串起来的场次不取。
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
# 翻译用量（session_end.api_usage，app/usage_meter.py 记）：只认这几类、每类只认这几个字段
USAGE_KINDS = ("claude_haiku", "claude_sonnet", "claude_other", "claude_review")
USAGE_FIELDS = ("calls", "in", "out")
USAGE_MAX = 10 ** 12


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


def _closed(end):
    """这一场有没有自己的收尾记录：有 session_end、而且不是崩了以后下次启动补写的（audit_recover 补的带 recovered=true）。"""
    return end is not None and end.get("recovered") is not True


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
    try:
        sec = (stop - start).total_seconds()
    except (TypeError, OverflowError):      # 一个带时区、一个不带：算不出
        return None
    if sec < 0:
        return None                         # 系统时间往回调过：时长不明。不当 0，当 0 会被「短于 30 秒不列」藏掉
    return int(round(sec))


def _id_of(path):
    name = os.path.basename(str(path))
    return name[:-len(".jsonl")] if name.endswith(".jsonl") else name


def _sort_key(name):
    m = re.fullmatch(r"session-(\d{8}-\d{6})(?:-(\d{1,2}))?\.jsonl", name)
    return (m.group(1), int(m.group(2) or 1)) if m else None


MAX_CHAIN = 4                           # 崩溃切开的几份最多串这么多份（再多的不串，各算各的）
SEAM_LOOKAHEAD = 3                      # 顺着往后找「接着听的那一份」时，只看排在后面的这么几份文件


def _name_of(ref):
    """resumed_from 里记的上一场审计文件名（带不带 .jsonl 都认）；不是场次文件名返回 None。"""
    if not isinstance(ref, str) or not ref:
        return None
    name = os.path.basename(ref)
    if not name.endswith(".jsonl"):
        name += ".jsonl"
    return name if _sort_key(name) is not None else None


def _resumed_from(head):
    """这一份是崩溃后接着听的那一场，返回它接在哪份审计（文件名）后面；不是返回 None。"""
    if not head or head.get("resumed_after") != "crash":
        return None
    return _name_of(head.get("resumed_from"))


def _first_segment_at(path):
    """这一份里第一条 segment 记录的 at（ISO 字符串，毫秒）；找不到返回 None。逐行读到第一条为止，有行数上限。"""
    try:
        with open(path, "rb") as fh:
            for count, line in enumerate(fh):
                if count > 5000:
                    break
                if line.startswith(b'{"type": "segment"'):
                    rec = _loads(line)
                    return rec.get("at") if rec is not None else None
    except OSError:
        return None
    return None


def _seam_gap(head, path, first_at=None):
    """崩溃接缝的缺口秒数：崩前最后一次心跳（后一份 session_start 的 crash_last_beat_at，整数 epoch 秒）到后一份第一条
    segment 的 at（没有 segment 就取它自己 session_start 的 started_at；都是 ISO 本地时间字符串，先转成 epoch 秒）。
    小于 0 按 0；crash_last_beat_at 缺失或不是整数、时间解析失败，这个接缝按 0 算。"""
    beat = head.get("crash_last_beat_at") if head else None
    if not isinstance(beat, int) or isinstance(beat, bool):
        return 0.0
    at = first_at if first_at is not None else _first_segment_at(path)
    when = _when(at if at is not None else head.get("started_at"))
    if when is None:
        return 0.0
    try:
        return max(0.0, when.timestamp() - beat)
    except (OverflowError, OSError, ValueError):
        return 0.0


def _heard_merged(stats_list, gap_sec):
    """崩溃串起来的几份合起来听到多少：听到的秒数各份相加，分母是各份的跨度相加再加上缺口（缺口没听到，所以占比诚实地变低）。"""
    audio = span = 0.0
    basis = "heard"
    seen = False
    for stats in stats_list:
        if not stats:
            continue
        a = _num(stats.get("audio_sec"))
        s = _num(stats.get("heard_span_sec"))
        kind = "heard"
        if not s:
            s = _num(stats.get("monitored_sec"))
            kind = "monitored"
        if a is None or not s or s <= 0:
            continue
        audio += a
        span += s
        seen = True
        if kind == "monitored":
            basis = "monitored"
    if not seen:
        return {"audio_sec": None, "span_sec": None, "pct": None, "basis": basis}
    span += gap_sec
    pct = int(round(max(0.0, min(1.0, audio / span)) * 100)) if span > 0 else None
    return {"audio_sec": round(audio, 1), "span_sec": round(span, 1), "pct": pct, "basis": basis}


def _sum_or_none(values):
    nums = [v for v in values if v is not None]
    return sum(nums) if nums else None


def _chain_row(chain):
    """一串（一份或崩溃切开的几份）合成列表里的一行；不该列（只有头、太短）返回 None。chain 是 [(文件名, 路径, session_start)]，
    老的在前。只有一份时和以前逐字节相同。"""
    tails = [_tail_records(path) for _, path, _ in chain]
    stats_list = [_stats(t["session_end"], t["stream_summary"]) for t in tails]
    if all(st is None for st in stats_list):
        return None                         # 只有头：什么都没听到
    durations = [_duration(h, t["session_end"], t["stream_summary"]) for (_, _, h), t in zip(chain, tails)]
    duration = _sum_or_none(durations)
    if duration is not None and duration < MIN_SESSION_SEC:
        return None
    first_head = chain[0][2]
    last_end = tails[-1]["session_end"]
    row = {"id": chain[0][0][:-len(".jsonl")], "started_at": first_head.get("started_at"),
           "duration_sec": duration, "complete": _closed(last_end)}
    if len(chain) == 1:
        reason = last_end.get("reason") if last_end else None
        row["heard_pct"] = _heard(stats_list[0])["pct"]
        row["breaks"] = _breaks(stats_list[0], reason)
        return row
    gap = sum(_seam_gap(h, path) for _, path, h in chain[1:])
    breaks = _sum_or_none([_breaks(st, (t["session_end"] or {}).get("reason") if t["session_end"] else None)
                           for st, t in zip(stats_list, tails)])
    row["heard_pct"] = _heard_merged(stats_list, gap)["pct"]
    row["breaks"] = breaks
    row["crash"] = {"n": len(chain) - 1, "gap_sec": int(round(gap))}
    return row


def list_recaps(limit=LIST_LIMIT, exclude=None, directory=None):
    """最近的场次（新的在前，最多 limit 场）：[{"id", "started_at", "duration_sec", "complete", "heard_pct", "breaks"}]。
    跳过只有头的、短于 MIN_SESSION_SEC 的；exclude 是不要列的场次 id（或文件名、路径）的集合，传正在进行的这一场。

    被崩溃切成几份的一场（后一份的 session_start 里 resumed_after == "crash"、resumed_from 指向前一份，而前一份文件还在）
    合成一行：id 和 started_at 取最早那份，时长各份相加，结束原因取最后一份；最多串 MAX_CHAIN 份。这一行多一个
    crash: {n 接缝数, gap_sec 缺口秒数}。"""
    folder = _dir(directory)
    skip = {_id_of(item) for item in (exclude or ())}
    try:
        names = [n for n in os.listdir(str(folder)) if _sort_key(n) is not None]
    except OSError:
        return []
    names.sort(key=_sort_key, reverse=True)
    present = set(names)
    consumed = set()                        # 已经并进后面某一行的老份，别再单列
    rows = []
    for name in names:
        if len(rows) >= limit:
            break
        sid = name[:-len(".jsonl")]
        if sid in skip or name in consumed:
            continue
        try:
            path = os.path.join(str(folder), name)
            head = _read_head(path)
            if head is None:
                continue
            chain = [(name, path, head)]
            while len(chain) < MAX_CHAIN:
                prev = _resumed_from(chain[0][2])
                if prev is None or prev not in present or prev == chain[0][0]:
                    break
                prev_path = os.path.join(str(folder), prev)
                prev_head = _read_head(prev_path)
                if prev_head is None:
                    break
                chain.insert(0, (prev, prev_path, prev_head))
            row = _chain_row(chain)
        except Exception:
            continue                        # 这一份（或它串的前几份）读坏了：跳过，不连累整张表
        consumed.update(item[0] for item in chain[:-1])
        if row is not None:
            rows.append(row)
    return rows


def _forward_chain(folder, session_id):
    """从这一场往后找接着听的那几份：[(文件名, 路径, session_start)]，第一项是它自己。最多 MAX_CHAIN 份。
    接着听的那一份文件名一定排在崩掉的那份后面、而且就是紧接着的几份之一（程序崩了的时候没有别的场在跑）。"""
    name = session_id + ".jsonl"
    path = os.path.join(str(folder), name)
    head = _read_head(path)
    if head is None:
        return []
    chain = [(name, path, head)]
    try:
        names = sorted((n for n in os.listdir(str(folder)) if _sort_key(n) is not None), key=_sort_key)
        at = names.index(name)
    except (OSError, ValueError):
        return chain
    while len(chain) < MAX_CHAIN:
        found = None
        for cand in names[at + 1: at + 1 + SEAM_LOOKAHEAD]:
            cand_path = os.path.join(str(folder), cand)
            cand_head = _read_head(cand_path)
            if cand_head is not None and _resumed_from(cand_head) == chain[-1][0]:
                found = (cand, cand_path, cand_head)
                break
        if found is None:
            break
        chain.append(found)
        at = names.index(found[0])
    return chain


def chain_paths(session_id, directory=None):
    """这一场的审计文件（被崩溃切开的按先后几份），一份都没有返回 []。商品清单（app/goods_list.py）按它读字幕；
    这里仍然只交路径，不读文字。"""
    if not isinstance(session_id, str) or ID_RE.fullmatch(session_id) is None:
        return []
    return [path for _name, path, _head in _forward_chain(_dir(directory), session_id)]


def _scan(path):
    """读一份审计（整份，逐行）：数字幕、提醒、断线记录、闪购记录，找 session_end 和最后一条 stream_summary。
    返回 dict；读不出返回 None。文字数完就丢，不留。"""
    scan = {"end": None, "summary": None, "captions": 0, "alerts": 0, "breaks_seen": 0, "rounds": [],
            "link_changes": 0, "dropped": 0, "first_segment_at": None, "seen_segment": False}
    try:
        with open(path, "rb") as fh:
            for line in fh:
                if b'"type": "' not in line[:20]:
                    continue
                if line.startswith(b'{"type": "segment"'):
                    rec = _loads(line)
                    if rec is not None and not scan["seen_segment"]:
                        scan["seen_segment"] = True
                        scan["first_segment_at"] = rec.get("at")
                    if rec is not None and rec.get("text"):
                        scan["captions"] += 1
                    continue                    # 文字到这里为止：不留
                if line.startswith(b'{"type": "alert"'):
                    scan["alerts"] += 1
                    continue
                if line.startswith(b'{"type": "stream_break"'):
                    scan["breaks_seen"] += 1
                    continue
                if line.startswith(b'{"type": "flash_link"'):
                    scan["link_changes"] += 1
                    continue
                if not (line.startswith(b'{"type": "flash_round"') or line.startswith(b'{"type": "session_end"')
                        or line.startswith(b'{"type": "stream_summary"')):
                    continue
                rec = _loads(line)
                if rec is None:
                    continue
                kind = rec.get("type")
                if kind == "session_end":
                    scan["end"] = rec
                elif kind == "stream_summary":
                    scan["summary"] = rec
                elif kind == "flash_round":
                    if len(scan["rounds"]) < MAX_PRODUCTS * MAX_ROUNDS_PER_PRODUCT:
                        scan["rounds"].append(rec)
                    else:
                        scan["dropped"] += 1
    except OSError:
        return None
    return scan


def recap_of(session_id, directory=None):
    """一场的概况（字典，见文件头）。id 必须整个符合场次文件名；文件不存在或读不出返回 None。

    被崩溃切开的几份（见 list_recaps）从这个 id 起顺着往后串，分别算再合：字幕、提醒、弹幕、闪购轮次各份相加；
    每个接缝算一次「崩溃缺口」（_seam_gap），计入分母、不计入听到，所以听到的占比诚实地变低；多一个
    crash: {n, gap_sec}（没有崩溃就没有这个键）。"""
    if not isinstance(session_id, str) or ID_RE.fullmatch(session_id) is None:
        return None
    folder = _dir(directory)
    chain = _forward_chain(folder, session_id)     # session_start 的 type 排在附带键后面，不能靠行首认，单独读第一行
    if not chain:
        return None
    parts = []
    for name, path, head in chain:
        scan = _scan(path)
        if scan is None:
            if not parts:
                return None                     # 第一份就读不出
            break                               # 后面的读不出：就串到这里
        parts.append((name, path, head, scan))
    first_head, last_scan = parts[0][2], parts[-1][3]
    end = last_scan["end"]
    reason = end.get("reason") if end else None
    stats_list = [_stats(p[3]["end"], p[3]["summary"]) for p in parts]
    gap = 0.0
    for _name, path, head, scan in parts[1:]:
        gap += _seam_gap(head, path, first_at=scan["first_segment_at"])
    if len(parts) == 1:
        heard = _heard(stats_list[0])
        breaks = _breaks(stats_list[0], reason)
        duration = _duration(first_head, end, last_scan["summary"])
        comments = _int(end.get("comments_received")) if end else None
    else:
        heard = _heard_merged(stats_list, gap)
        breaks = _sum_or_none([_breaks(st, (p[3]["end"] or {}).get("reason") if p[3]["end"] else None)
                               for st, p in zip(stats_list, parts)])
        duration = _sum_or_none([_duration(p[2], p[3]["end"], p[3]["summary"]) for p in parts])
        comments = _sum_or_none([_int(p[3]["end"].get("comments_received")) if p[3]["end"] else None
                                 for p in parts])
    rounds = [rec for p in parts for rec in p[3]["rounds"]]
    out = {"v": VERSION, "id": session_id, "started_at": first_head.get("started_at"),
           "ended_at": end.get("ended_at") if end else None,
           "duration_sec": duration, "complete": _closed(end),
           "end_reason": reason if isinstance(reason, str) else None,
           "heard": heard, "breaks": breaks,
           "captions": sum(p[3]["captions"] for p in parts), "alerts": sum(p[3]["alerts"] for p in parts),
           "comments": comments,
           "flash": _flash(rounds, sum(p[3]["link_changes"] for p in parts),
                           sum(p[3]["dropped"] for p in parts))}
    out["api_usage"] = _usage(end) if len(parts) == 1 else None
    if len(parts) > 1:
        out["crash"] = {"n": len(parts) - 1, "gap_sec": int(round(gap))}
    return out


def _usage(end):
    """这一场自己的 session_end 里的翻译用量。只认 USAGE_KINDS 里的几类、每类只认 USAGE_FIELDS；值是 int、不是 bool、
    0 到 10**12 才留；calls 不合格或为 0 的整类丢掉。一类可以只剩 calls（这一类没拿到合格的用量，页面写「用量没报上来」）。
    什么都不剩返回 None。不读 stream_summary 里的（第一版没有）。"""
    raw = end.get("api_usage") if isinstance(end, dict) else None
    if not isinstance(raw, dict):
        return None
    out = {}
    for kind in USAGE_KINDS:
        bucket = raw.get(kind)
        if not isinstance(bucket, dict):
            continue
        kept = {}
        for field in USAGE_FIELDS:
            value = bucket.get(field)
            if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= USAGE_MAX:
                kept[field] = value
        if kept.get("calls"):
            out[kind] = kept
    return out or None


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
