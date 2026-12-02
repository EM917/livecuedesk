"""每场翻译用量的账本（只记 Claude）：每拿到一次 Claude 的 200 回应记一笔，收尾时拷出这一场的数写进 session_end.api_usage，
回顾页「翻译用量」那一行用（app/session_recap.py 取、web/recap.js 画；docs/session-recap.md §8）。

翻译路径上的保险不在这里，在调用点：translator._note_usage 整段 try、只在 try 里 import 本模块、出过一次错就不再试
（translator._USAGE_BROKEN）。这里本身也只做字典加法：不读写文件、不 await、不打印、不用锁、不 import 任何东西、
字符串里不写中文（tests/i18n_rules.py 的 PAIR_SOURCES 扫 app/*.py）。

账本按 audit 对象分本，最多留最近两本（_books，最后一本是「当前这本」）：
- open_book(audit)：开场时调（pipeline._new_session_state）。两本里任何一本就是它（is）→ 什么都不做，不挪位置；
  否则追加一本空账，只留最后两本。所以新一场开账时上一本还在，旧场晚收尾按自己的 audit 还取得到；
  隔了两场才收尾的取不到，那一场就不带这个键（回顾页不画这一行，不会画错数）。
- note(kind, usage)：记进当前这本。没有当前这本（程序起来后还没开过一场）不记。
- summary(audit)：收尾时调（pipeline._session_end_extras），拷出那一本里有数的桶；没有、全空、拷的时候出错 → None。

一个桶是 {"calls": n} 或 {"calls": n, "in": n, "out": n}：in、out 要么一起加、要么都不加（input_tokens、output_tokens
两个都合格才加），所以页面能按「两个字段都在才算有用量」来写。in 含缓存读、缓存写两项（缺或不合格当 0）。

已知口径：只记拿到回应的请求，是下限（页面写「至少约」）；上一场已开新账之后才回来的旧场调用记进新一场；
开场前的不记；两场之间的记进上一本，那一场的 session_end 已经写完，等于不出现在任何回顾里。
"""

KINDS = ("claude_haiku", "claude_sonnet", "claude_other", "claude_review")
_BOOK_LIMIT = 2

_books = []          # [[audit, {kind: {"calls": n, "in": n, "out": n}}], …]；最后一项是当前这本


def _tokens(value):
    """合格的 token 数：int、不是 bool、不小于 0。不合格返回 None。"""
    if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
        return value
    return None


def open_book(audit):
    if audit is None:
        return
    for book in _books:
        if book[0] is audit:
            return                  # 同一场再调（pipeline 三处入口），或旧场晚到又走了一次开场：不挪、不清
    _books.append([audit, {}])
    del _books[:-_BOOK_LIMIT]


def note(kind, usage=None):
    if kind not in KINDS or not _books:
        return
    buckets = _books[-1][1]
    bucket = buckets.get(kind)
    if bucket is None:
        bucket = buckets[kind] = {"calls": 0}
    bucket["calls"] += 1
    if not isinstance(usage, dict):
        return
    base, out = _tokens(usage.get("input_tokens")), _tokens(usage.get("output_tokens"))
    if base is None or out is None:
        return                      # 两个里有一个不合格：in、out 一个都不加（这一次的 calls 照算）
    read = _tokens(usage.get("cache_read_input_tokens")) or 0
    write = _tokens(usage.get("cache_creation_input_tokens")) or 0
    bucket["in"] = bucket.get("in", 0) + base + read + write
    bucket["out"] = bucket.get("out", 0) + out


def summary(audit):
    # 整段 try：信号处理那条路径可能在一次加法中途进来做收尾（audit.py:1145-1166），拷的时候撞上「字典在遍历时被改」
    # 就当这一场没有数，session_end 照写
    try:
        for book in _books:
            if book[0] is audit:
                kept = {}
                for kind, bucket in book[1].items():
                    nums = {k: v for k, v in bucket.items() if isinstance(v, int)}
                    if nums.get("calls"):
                        kept[kind] = nums
                return kept or None
        return None
    except Exception:
        return None


def _reset():
    """只给测试用（tests/conftest.py 每个用例前后调）：清空账本。"""
    del _books[:]
