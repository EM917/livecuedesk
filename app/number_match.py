"""译文里的数字和原文对不对得上（translator.looks_fabricated 用，目标语言不是中文时）。

以前只看「译文里有没有数字符号」：2 正确译成 two 会被判成编造，2 错译成 3 反而放过。这里按数值比：
认得英语、西语写成单词的数字，认得千分位、小数、万 / 만 / mil 这类单位，认得 24 小时制和「8 折」。

只问一件事：原文用数字写出来的数，译文里还在不在。原文里写成单词的数不要求（uno、一 多半不是数量），只拿来
解释译文里多出来的数。判成「对不上」的是两种：

  * 原文的数在译文里一个都没有；
  * 原文有数没对上，译文里又多出一个原文没有的数（2 变 3、35 变 53）。

原文有几个数、译文漏了其中一个，又没有多出别的数的，不判：以前就不判，意译时常见（2x1 → buy one, get one free）。

目标是中文时不走这里，照旧用 translator.py 里原来那条规则（西译中的结果不许变）。
"""
import re
import unicodedata

# 数字后面跟着的单位：值 = 数字 × 倍数。只收「主播语言」菜单里那些语言的常见写法
_SCALES = {
    # 英语、西语、葡语、法语、德语、印尼语、越南语
    "hundred": 100, "thousand": 1000, "thousands": 1000, "k": 1000, "million": 10 ** 6, "millions": 10 ** 6,
    "billion": 10 ** 9, "mil": 1000, "millon": 10 ** 6, "millones": 10 ** 6, "milhao": 10 ** 6,
    "milhoes": 10 ** 6, "mille": 1000, "millionen": 10 ** 6, "tausend": 1000, "ratus": 100, "ribu": 1000,
    "juta": 10 ** 6, "tram": 100, "nghin": 1000, "ngan": 1000, "trieu": 10 ** 6,
    # 俄语、阿拉伯语、泰语
    "тысяч": 1000, "тысячи": 1000, "тысяча": 1000, "тыс": 1000, "миллион": 10 ** 6, "миллиона": 10 ** 6,
    "миллионов": 10 ** 6, "млн": 10 ** 6, "الف": 1000, "الاف": 1000, "مليون": 10 ** 6, "ملايين": 10 ** 6,
    "ร้อย": 100, "พัน": 1000, "หมื่น": 10 ** 4, "แสน": 10 ** 5, "ล้าน": 10 ** 6,
}
_DOZEN = {"docena", "docenas", "dozen", "dozens", "duzia", "duzias", "douzaine", "douzaines", "dutzend"}
_CJK_UNITS = {"十": 10, "百": 100, "千": 1000, "万": 10 ** 4, "萬": 10 ** 4, "億": 10 ** 8, "亿": 10 ** 8,  # i18n: data
              "십": 10, "백": 100, "천": 1000, "만": 10 ** 4, "억": 10 ** 8}
_CJK_DIGITS = {"〇": 0, "零": 0, "一": 1, "二": 2, "两": 2, "兩": 2, "三": 3, "四": 4, "五": 5, "六": 6,  # i18n: data
               "七": 7, "八": 8, "九": 9}  # i18n: data

_EN_UNITS = {"zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
             "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
             "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19}
_EN_TENS = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80,
            "ninety": 90}
_ES_UNITS = {"cero": 0, "un": 1, "uno": 1, "una": 1, "dos": 2, "tres": 3, "cuatro": 4, "cinco": 5, "seis": 6,
             "siete": 7, "ocho": 8, "nueve": 9, "diez": 10, "once": 11, "doce": 12, "trece": 13, "catorce": 14,
             "quince": 15, "dieciseis": 16, "diecisiete": 17, "dieciocho": 18, "diecinueve": 19, "veinte": 20,
             "veintiun": 21, "veintiuno": 21, "veintiuna": 21, "veintidos": 22, "veintitres": 23,
             "veinticuatro": 24, "veinticinco": 25, "veintiseis": 26, "veintisiete": 27, "veintiocho": 28,
             "veintinueve": 29}
_ES_TENS = {"treinta": 30, "cuarenta": 40, "cincuenta": 50, "sesenta": 60, "setenta": 70, "ochenta": 80,
            "noventa": 90}
_ES_HUNDREDS = {"cien": 100, "ciento": 100, "doscientos": 200, "doscientas": 200, "trescientos": 300,
                "trescientas": 300, "cuatrocientos": 400, "cuatrocientas": 400, "quinientos": 500,
                "quinientas": 500, "seiscientos": 600, "seiscientas": 600, "setecientos": 700,
                "setecientas": 700, "ochocientos": 800, "ochocientas": 800, "novecientos": 900,
                "novecientas": 900}

# 能代替某个数、但自己不算「多出来的数」的词：序数、both、half、月份……只在译文里没有多出别的数时才认
_LOOSE = {
    "en": {"a": 1, "an": 1, "each": 1, "every": 1, "per": 1, "single": 1, "first": 1, "once": 1, "another": 1, "both": 2, "pair": 2, "couple": 2,
           "twice": 2, "double": 2, "second": 2, "triple": 3, "third": 3, "fourth": 4, "quarter": 15, "fifth": 5,
           "sixth": 6, "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10, "dozen": 12, "noon": 12,
           "midnight": 12, "january": 1, "february": 2, "march": 3, "april": 4, "may": 5, "june": 6, "july": 7,
           "august": 8, "september": 9, "october": 10, "november": 11, "december": 12},
    "es": {"cada": 1, "primer": 1, "primero": 1, "primera": 1, "par": 2, "ambos": 2, "ambas": 2, "doble": 2, "segundo": 2,
           "segunda": 2, "triple": 3, "tercer": 3, "tercero": 3, "tercera": 3, "cuarto": 4, "cuarta": 4,
           "quinto": 5, "quinta": 5, "sexto": 6, "sexta": 6, "septimo": 7, "octavo": 8, "noveno": 9,
           "decimo": 10, "docena": 12, "mediodia": 12, "medianoche": 12, "enero": 1, "febrero": 2, "marzo": 3,
           "abril": 4, "mayo": 5, "junio": 6, "julio": 7, "agosto": 8, "septiembre": 9, "octubre": 10,
           "noviembre": 11, "diciembre": 12},
}
# half 一个词能代替好几个数：一半、50%、30 分钟
_HALF = {"en": ("half",), "es": ("medio", "media", "mitad")}
_HALF_VALUES = (0.5, 50, 30)

_NUMBER = re.compile(r"\d+(?:[.,]\d+)*")
_TIME = re.compile(r"(?<!\d)(\d{1,2}):([0-5]\d)(?!\d)")
_FRACTION = re.compile(r"(?<![\d/])(\d{1,2})\s?[/⁄]\s?(\d{1,2})(?![\d/])")
# 3x2 = 买 2 送 1：译文写成 Buy 2, get 1 free 时，那个 1 不是多出来的
_DEAL = re.compile(r"(?<!\d)(\d{1,2})\s?[x×]\s?(\d{1,2})(?!\d)")
_AFTER = re.compile(r"[\s-]?([^\W\d_]+)", re.UNICODE)
_CJK_UNIT_AFTER = re.compile(r"\s?([十百千万萬億亿십백천만억])")  # i18n: data
_CJK_RUN = re.compile(r"[〇零一二两兩三四五六七八九十百千万萬億亿]+")  # i18n: data
_WORD = re.compile(r"[^\W\d_]+", re.UNICODE)
_CLOCK_WORD = re.compile(r"\b[ap]\.?\s?m\b|o'?clock|\btarde\b|\bnoche\b|\bmanana\b|\bmadrugada\b|"
                         r"\bevening\b|\bafternoon\b|\bnight\b|\bmorning\b")
_OFF = re.compile(r"\boff\b|\bdiscount|\bdescuento|\brebaja|\bmenos\b")
# 两个数之间只隔着这些时，可以合成一个：35 con 50 = 35.50，2 mil 500 = 2500，1 500 = 1500
_JOINER = re.compile(r"^\s*(?:con|y|and|point|punto|coma|comma|with)?\s*$")


class _Mention:
    """文字里的一处数字。values 是它可能的几个值（1.500 既可能是 1500 也可能是 1.5）。"""

    __slots__ = ("values", "start", "end", "digits", "off")

    def __init__(self, values, start, end, digits="", off=None):
        self.off = off                # 折扣（8 折、2 割引）写成「减百分之几」时该是几
        self.values = {float(v) for v in values}
        self.start, self.end, self.digits = start, end, digits


def _fold(text):
    """全角转半角、去重音、转小写。逐字去重音后长度会变，所以后面的位置都是在这份文字上算的。"""
    text = unicodedata.normalize("NFKC", str(text or "")).replace("’", "'")
    out = []
    for ch in text.lower():
        # 只去拉丁和阿拉伯字母上的符号；韩文、泰文、假名拆开会变成别的字
        if ch < "\u0370" or "\u0600" <= ch <= "\u06ff":
            ch = "".join(c for c in unicodedata.normalize("NFD", ch) if not unicodedata.combining(c))  # i18n: data
        out.append(ch)
    return "".join(out)  # i18n: data


def _plain_values(token):
    """一串数字和分隔符的可能值；看着像用逗号隔开的几个数时返回 None。"""
    parts = re.split(r"[.,]", token)
    seps = re.findall(r"[.,]", token)
    if not seps:
        return {int(token)}
    grouped = all(len(p) == 3 for p in parts[1:]) and len(parts[0]) <= 3
    if len(set(seps)) == 1:
        if grouped and len(seps) > 1:
            return {int("".join(parts))}  # i18n: data
        if len(seps) == 1:
            decimal = float(parts[0] + "." + parts[1])
            return {int(parts[0] + parts[1]), decimal} if grouped else {decimal}
        return None
    if seps[-1] in seps[:-1]:
        return None
    return {float("".join(parts[:-1]) + "." + parts[-1])}  # i18n: data


def _cjk_number(run):
    """二十五 → 25，三千 → 3000，一万二 不管（读成 10002，只用来解释多出来的数，不碍事）。"""
    total = section = digit = 0
    for ch in run:
        if ch in _CJK_DIGITS:
            digit = _CJK_DIGITS[ch]
            continue
        unit = _CJK_UNITS[ch]
        if unit >= 10 ** 4:
            total = (total + section + digit or 1) * unit
            section = 0
        else:
            section += (digit or 1) * unit
        digit = 0
    return total + section + digit


def _digit_mentions(text):
    """用数字写出来的数，按出现的顺序。"""
    found, taken = [], []
    for m in _TIME.finditer(text):
        taken.append(m.span())
        hour, minute = int(m.group(1)), int(m.group(2))
        found.append(_Mention({hour}, m.start(), m.start(2) - 1, "clock"))
        if minute:
            found.append(_Mention({minute}, m.start(2), m.end()))
    for m in _FRACTION.finditer(text):
        if int(m.group(2)) and not any(a <= m.start() < b for a, b in taken):
            taken.append(m.span())
            found.append(_Mention({int(m.group(1)) / int(m.group(2))}, m.start(), m.end(), "fraction"))
    pos = 0
    while True:
        m = _NUMBER.search(text, pos)
        if m is None:
            break
        pos = m.end()
        if any(a <= m.start() < b for a, b in taken):
            continue
        values = _plain_values(m.group())
        if values is None:
            for part in re.finditer(r"\d+", m.group()):
                found.append(_Mention({int(part.group())}, m.start() + part.start(), m.start() + part.end(),
                                      part.group()))
            continue
        end, off = m.end(), None
        unit = _CJK_UNIT_AFTER.match(text, end)
        if unit:
            # 3万5千、3만 9천、1万2000：一段一段加起来
            total, last = max(values) * _CJK_UNITS[unit.group(1)], _CJK_UNITS[unit.group(1)]
            end = unit.end()
            while True:
                more = re.compile(r"\s?(\d+)").match(text, end)
                if not more or int(more.group(1)) >= last:
                    break
                unit = _CJK_UNIT_AFTER.match(text, more.end())
                step = _CJK_UNITS[unit.group(1)] if unit else 1
                if int(more.group(1)) * step >= last:
                    break
                total, last, end = total + int(more.group(1)) * step, step, (unit or more).end()
                if step == 1:
                    break
            values = {total}
        else:
            after = _AFTER.match(text, end)
            word = after.group(1) if after else ""
            scale = _SCALES.get(word)
            if scale is None:
                # 泰语不分词：5พันบาท 的单位后面直接跟着别的字
                scale = next((v for w, v in _SCALES.items() if w > "\u0e00" and w < "\u0e7f"
                              and word.startswith(w)), None)
            if scale:
                values = {v * scale for v in values}
                end = after.end()
            elif word in _DOZEN:
                values = values | {v * 12 for v in values}
            elif word[:1] in ("折", "割"):  # i18n: data
                # 8 折 = 80% = 减 20%；2 割引 = 减 20%
                share = max(values) * (10 if max(values) < 10 else 1)
                if word[0] == "折":  # i18n: data
                    off = 100 - share
                elif word[1:2] == "引":  # i18n: data
                    off = share
                values = values | {share, 100 - share}
        found.append(_Mention(values, m.start(), end, m.group(), off))
        pos = max(pos, end)
    found.sort(key=lambda x: x.start)
    return found


def _word_mentions(text, lang):
    """写成单词的数（en / es）。twenty-five、treinta y cinco、two thousand five hundred 合成一个；
    接不下去的另起一个（nineteen ninety-nine 是 19 和 99）。"""
    units = _EN_UNITS if lang == "en" else _ES_UNITS
    tens = _EN_TENS if lang == "en" else _ES_TENS
    hundreds = {} if lang == "en" else _ES_HUNDREDS
    bigger = ({"thousand": 1000, "million": 10 ** 6, "billion": 10 ** 9} if lang == "en"
              else {"mil": 1000, "millon": 10 ** 6, "millones": 10 ** 6})
    glue = "and" if lang == "en" else "y"
    found = []
    state = None                      # [已定的部分, 这一节, 开始, 结束, 上一个词的大小]

    def close():
        nonlocal state
        if state is not None:
            found.append(_Mention({state[0] + state[1]}, state[2], state[3]))
        state = None

    words = list(_WORD.finditer(text))
    for i, m in enumerate(words):
        w = m.group()
        if state is not None and not re.match(r"^[\s-]*$", text[state[3]:m.start()]):
            between = text[state[3]:m.start()].strip()
            if between != glue:
                close()
        if w == glue and state is not None:
            following = words[i + 1].group() if i + 1 < len(words) else ""
            if following in units or following in tens or following in hundreds:
                continue              # 真接上了没有，由下一个词看中间隔着什么
            close()
            continue
        if w in units:
            value, size = units[w], (1 if units[w] < 10 else 10)
        elif w in tens:
            value, size = tens[w], 10
        elif w in hundreds:
            value, size = hundreds[w], 100
        elif lang == "en" and w == "hundred":
            if state is None:
                state = [0, 100, m.start(), m.end(), 100]
            else:
                state[1] = (state[1] or 1) * 100
                state[3], state[4] = m.end(), 100
            continue
        elif w in bigger:
            if state is None:
                state = [bigger[w], 0, m.start(), m.end(), 1000]
            else:
                state[0] += (state[1] or 1) * bigger[w]
                state[1], state[3], state[4] = 0, m.end(), 1000
            continue
        else:
            close()
            continue
        # 接得上：上一个词比这一个大一级（twenty five、hundred twenty），否则另起一个数
        joins = state is not None and (state[4] > size or (state[4] == 10 and size == 1)) \
            and not (state[4] == 10 and state[1] % 10)
        if joins:
            state[1] += value
            state[3], state[4] = m.end(), size
        else:
            close()
            state = [0, value, m.start(), m.end(), size]
    close()
    return found


def _joined(a, b, text):
    """紧挨着的两个数合成一个时的可能值：35 con 50、2 mil 500、1 500。"""
    if not _JOINER.match(text[a.end:b.start]):
        return set()
    out = set()
    for x in a.values:
        for y in b.values:
            if x != int(x) or y != int(y):
                continue
            if 0 < y < 100:
                out.add(x + y / 100.0)
            if len(b.digits) == 3 and x < 1000:
                out.add(x * 1000 + y)
            if x >= 1000 and x % 1000 == 0 and y < 1000:
                out.add(x + y)
    return out


def _same(values, others):
    return any(abs(v - o) < 0.005 for v in values for o in others)


# 两个数靠这些连成一个数：35 con 50 = 35.50。「35 y 40」是两个价，不算
_POINT = re.compile(r"^\s*(?:con|punto|point|coma|comma)\s*$")


def _numeral_spans(text):
    """文字里每一个完整的数占的位置：数字连同它的单位（35 mil）、写成单词的（treinta y cinco）、汉字数（三千五百），
    「35 con 50」「2 mil 500」这种分两截说的合成一个。"""
    digits = _digit_mentions(text)
    found = list(digits)
    for lang in ("en", "es"):
        found += [m for m in _word_mentions(text, lang)
                  if not any(d.start <= m.start < d.end for d in digits)]
    found.sort(key=lambda m: (m.start, -m.end))
    spans = []
    last = None
    for m in found:
        between = text[last.end:m.start] if last is not None and m.start >= last.end else None
        thousands = (between is not None and not between.strip() and len(last.values) == 1
                     and max(last.values) >= 1000 and max(last.values) % 1000 == 0 and max(m.values) < 1000)
        if between is not None and (_POINT.match(between) or thousands):
            spans[-1] = (spans[-1][0], m.end)
        else:
            spans.append((m.start, m.end))
        last = m
    spans += [m.span() for m in _CJK_RUN.finditer(text)
              if not any(a <= m.start() < b for a, b in spans)]
    return spans


def amount_in(line, start, end):
    """line[start:end]（从一句话里摘出来的一段）里的数是不是完整的。

      * "whole"：里面至少有一个数，而且没有切断旁边的数；
      * "cut"：切断了一个数（「35 mil pesos」只取「35」，「1.350」只取「350」，「treinta y cinco」只取「treinta」）；
      * "percent"：数是完整的，但有一个是百分比或折扣；
      * "none"：里面认不出数（「baratísimo」，或者用这里不认得的语言写成单词的数）。"""
    before, inside, after = _fold(line[:start]), _fold(line[start:end]), _fold(line[end:])
    text = before + inside + after  # i18n: data
    a, b = len(before), len(before) + len(inside)
    verdict = "none"
    for x, y in _numeral_spans(text):
        if y <= a or x >= b:
            continue
        if x < a or y > b:
            return "cut"
        verdict = "whole" if verdict == "none" else verdict
        if re.match(r"\s*(?:%|por\s?ciento|percent|per cent|折|割|パーセント|퍼센트|프로)", text[y:]):  # i18n: data
            verdict = "percent"
    return verdict


def numbers_mismatch(source, translated, target):
    """原文用数字写的数，译文对不上：True。目标语言的数字词认不全时（不是 en / es）只比数字符号，
    译文里一个数字都没有就不下结论。"""
    src, out = _fold(source), _fold(translated)
    needed = _digit_mentions(src)
    if not needed:
        return False
    lang = str(target or "").split("-")[0].lower()
    known = lang if lang in _LOOSE else None

    offered = _digit_mentions(out)
    if known:
        digits_at = [(m.start, m.end) for m in offered]
        offered += [m for m in _word_mentions(out, known)
                    if not any(a <= m.start < b for a, b in digits_at)]
        offered.sort(key=lambda m: m.start)
    have = [v for m in offered for v in m.values]
    pairs = list(zip(offered, offered[1:]))
    joined_out = [(a, b, _joined(a, b, out)) for a, b in pairs]
    afternoon = _CLOCK_WORD.search(out) is not None

    missing, used = [], []
    for i, m in enumerate(needed):
        values = set(m.values)
        if m.off is not None and _OFF.search(out):
            values = {float(m.off)}       # 说的是「减多少」：8 折只能是 20% off，80% off 就译反了
        if afternoon or m.digits == "clock":
            values |= {v - 12 for v in m.values if 12 < v < 24} | {12.0 for v in m.values if v == 0}
            values |= {v + 12 for v in m.values if m.digits == "clock" and 0 < v < 12}
        if _same(values, have):
            used.extend(values)
            continue
        hit = next(((a, b) for a, b, vals in joined_out if _same(values, vals)), None)
        if hit:
            used.extend(hit[0].values | hit[1].values)
            continue
        # 原文自己是拆开写的：35 con 50 → 35.50
        near = set()
        if i + 1 < len(needed):
            near |= _joined(m, needed[i + 1], src)
        if i:
            near |= _joined(needed[i - 1], m, src)
        if near and _same(near, have):
            used.extend(near)
            continue
        if m.digits == "fraction":
            parts = [float(x) for x in re.findall(r"\d+", src[m.start:m.end])]
            if all(_same({p}, have) for p in parts):
                used.extend(parts)
                continue
            values |= set(parts)
        missing.append(values)
    if not missing:
        return False

    # 译文里多出来、原文又解释不了的数。写成单词的 1 不算：this one、una 多半不是数量
    explained = list(used) + [v for m in needed for v in m.values]
    for lang_words in ("en", "es"):
        explained += [v for m in _word_mentions(src, lang_words) for v in m.values]
    explained += [float(_cjk_number(run)) for run in _CJK_RUN.findall(src)]
    explained += [float(abs(int(a) - int(b))) for a, b in _DEAL.findall(src)]
    extra = [m for m in offered if not _same(m.values, explained)
             and (m.values != {1.0} or m.digits)]
    if extra:
        return True
    if known:
        words = set(_WORD.findall(out))
        loose = {float(v) for w, v in _LOOSE[known].items() if w in words}
        if any(w in words for w in _HALF[known]):
            loose |= {float(v) for v in _HALF_VALUES}
        missing = [values for values in missing if not _same(values, loose)]
        return len(missing) == len(needed)
    return False
