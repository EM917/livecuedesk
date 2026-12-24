"""译文里的数字和原文对不对得上（translator.looks_fabricated 用）。

以前只看「译文里有没有数字符号」：2 正确译成 two 会被判成编造，2 错译成 3 反而放过。这里按数值比：
认得英语、西语写成单词的数字，认得千分位、小数、万 / 만 / mil 这类单位，认得 24 小时制和「8 折」。

先问：原文用数字写出来的数，译文里还在不在。原文里写成单词的数不要求（uno、一 多半不是数量），只拿来
解释译文里多出来的数。判成「对不上」的是这几种：

  * 原文的数在译文里一个都没有；
  * 原文有数没对上，译文里又多出一个原文没有的数（2 变 3、35 变 53），或者把另一个数说了两遍
    （Antes 500, ahora 300 → was 500, now 500）；
  * 原文的数都对上了，译文里又用数字多写了一个（350 → 350 and you get 40% off）。原文里有这里认不出的
    数字词（deux、두、vinte）时不判这一种：多出来的多半就是它；
  * 同一个数，钱说成了百分比，或者反过来（30 dólares → 30% off）；促销变了（dos por uno → buy two get one free）；
    价格的零头没了（62 con 90 → 62）；原文没有数，译文里冒出价钱或百分比。

判不出来的：英语、西语、汉字以外写成单词的数改错了（soixante-quinze → 65），只认得出那里有数字词，不知道是几；
两个数对调（原价和现价）。tests/test_unseen_pairs.py 里留着例子。

原文有几个数、译文漏了其中一个，又没有多出别的数的，不判：以前就不判，意译时常见。

同一个数换了写法的要认得出：12 / 24 小时制（8 de la noche → 20h）、元和分（12 dólares con 75 centavos →
$12.75）、一个半（2 horas y media → 2.5）、时长换单位（15 días → two weeks）、促销（buy 2 get 1 free → 3x2）、
日期（15/09 → September 15）、电话号码重新分组。

译成中文时多认几样：汉字写的数（两百多万、三点半）、几折（30% de descuento 是七折，译成三折是译反了）、
「月」和「星期几」。原文的数都在、只是译文多写了一个的，中文只管价钱和折扣：「360 度」「8 合 1」这类多写的数很常见。
"""
import re
import unicodedata

# 数字后面跟着的单位：值 = 数字 × 倍数。只收「主播语言」菜单里那些语言的常见写法
_SCALES = {
    # 英语、西语、葡语、法语、德语、印尼语、越南语
    "hundred": 100, "thousand": 1000, "thousands": 1000, "k": 1000, "million": 10 ** 6, "millions": 10 ** 6,
    "billion": 10 ** 9, "mil": 1000, "millon": 10 ** 6, "millones": 10 ** 6, "milhao": 10 ** 6,
    "milhoes": 10 ** 6, "mille": 1000, "millionen": 10 ** 6, "tausend": 1000, "ratus": 100, "ribu": 1000,
    "bn": 10 ** 9, "juta": 10 ** 6, "tram": 100, "nghin": 1000, "ngan": 1000, "trieu": 10 ** 6,
    # 俄语、阿拉伯语、泰语
    "тысяч": 1000, "тысячи": 1000, "тысяча": 1000, "тыс": 1000, "миллион": 10 ** 6, "миллиона": 10 ** 6,
    "миллионов": 10 ** 6, "млн": 10 ** 6, "الف": 1000, "الاف": 1000, "مليون": 10 ** 6, "ملايين": 10 ** 6,
    "ร้อย": 100, "พัน": 1000, "หมื่น": 10 ** 4, "แสน": 10 ** 5, "ล้าน": 10 ** 6,
}
# 单写一个 m：1.5M de seguidores 是一百五十万，5 m de tela 是五米，两种都留着
_MAYBE_SCALES = {"m": 10 ** 6}
_CARATS = {8, 9, 10, 14, 18, 21, 22, 24}      # 14k 可能是 14K 金
_DOZEN = {"docena", "docenas", "dozen", "dozens", "duzia", "duzias", "douzaine", "douzaines", "dutzend"}
_CJK_UNITS = {"十": 10, "百": 100, "千": 1000, "万": 10 ** 4, "萬": 10 ** 4, "億": 10 ** 8, "亿": 10 ** 8,  # i18n: data
              "십": 10, "백": 100, "천": 1000, "만": 10 ** 4, "억": 10 ** 8}
_CJK_DIGITS = {"〇": 0, "零": 0, "一": 1, "二": 2, "两": 2, "兩": 2, "三": 3, "四": 4, "五": 5, "六": 6,  # i18n: data
               "七": 7, "八": 8, "九": 9}  # i18n: data

_EN_UNITS = {"zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
             "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
             "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19,
             "eleventh": 11, "twelfth": 12, "thirteenth": 13, "fourteenth": 14, "fifteenth": 15,
             "sixteenth": 16, "seventeenth": 17, "eighteenth": 18, "nineteenth": 19, "twentieth": 20,
             "thirtieth": 30}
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
    "en": {"a": 1, "an": 1, "none": 0, "no": 0, "zero": 0, "each": 1, "every": 1, "per": 1, "single": 1, "first": 1, "once": 1, "another": 1, "both": 2, "pair": 2, "couple": 2,
           "twice": 2, "double": 2, "second": 2, "triple": 3, "third": 3, "fourth": 4, "quarter": 15, "fifth": 5,
           "sixth": 6, "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10, "dozen": 12, "noon": 12,
           "midnight": 12, "twenties": 20, "thirties": 30, "forties": 40, "fifties": 50, "sixties": 60,
           "seventies": 70, "eighties": 80, "nineties": 90},
    "es": {"nada": 0, "ningun": 0, "ninguna": 0, "ninguno": 0, "sin": 0, "cada": 1, "primer": 1, "primero": 1, "primera": 1, "par": 2, "ambos": 2, "ambas": 2, "doble": 2, "segundo": 2,
           "segunda": 2, "triple": 3, "tercer": 3, "tercero": 3, "tercera": 3, "cuarto": 4, "cuarta": 4,
           "quinto": 5, "quinta": 5, "sexto": 6, "sexta": 6, "septimo": 7, "octavo": 8, "noveno": 9,
           "decimo": 10, "undecimo": 11, "duodecimo": 12, "vigesimo": 20, "trigesimo": 30, "docena": 12,
           "mediodia": 12, "medianoche": 12},
}
# 月份只在日期里（15/09、9月）代替数字：may 还是「可以」，单独一个 5 不能靠它对上
_MONTHS = {
    "en": {"january": 1, "february": 2, "march": 3, "april": 4, "may": 5, "june": 6, "july": 7, "august": 8,
           "september": 9, "october": 10, "november": 11, "december": 12},
    "es": {"enero": 1, "febrero": 2, "marzo": 3, "abril": 4, "mayo": 5, "junio": 6, "julio": 7, "agosto": 8,
           "septiembre": 9, "setiembre": 9, "octubre": 10, "noviembre": 11, "diciembre": 12},
}
# 100% 常译成一个词：100% recomendado → Highly recommended
_WHOLE = {"en": {"all", "totally", "completely", "fully", "entirely", "absolutely", "highly", "pure", "every",
                 "really", "definitely"},
          "es": {"todo", "toda", "totalmente", "completamente", "puro", "pura", "absolutamente", "muy"}}
# half：一半、50%
_HALF = {"en": ("half",), "es": ("medio", "media", "mitad")}
_HALF_VALUES = (0.5, 50)
# 分母写成单词：1/3 → a third
_PARTS = {"en": {2: ("half", "halves"), 3: ("third", "thirds"), 4: ("quarter", "quarters", "fourth", "fourths"),
                 5: ("fifth", "fifths"), 8: ("eighth", "eighths"), 10: ("tenth", "tenths")},
          "es": {2: ("medio", "media", "mitad"), 3: ("tercio", "tercios", "tercera"),
                 4: ("cuarto", "cuartos", "cuarta"), 5: ("quinto", "quintos", "quinta"),
                 8: ("octavo", "octavos"), 10: ("decimo", "decimos")}}

# 原文里这里认不出的数字词（法、葡、德、意、印尼、越、俄、阿、日、韩、泰，和西语的约数）。只用来决定
# 「译文多写了一个数」这一条判不判，漏认几个词只是少判，认错几个词也只是少判
_OTHER_NUMBER_WORDS = re.compile(
    r"\b(?:deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingts?|"  # i18n: data
    r"trente|quarante|cinquante|soixante|cents?|dois|duas|sete|oito|nove|dez|catorze|dezesseis|dezessete|"
    r"dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|oitenta|cem|cento|duzentos|quinhentos|"
    r"zwei|drei|vier|funf|sechs|sieben|acht|neun|zehn|elf|zwolf|\w+zehn|\w+zig|\w*drei(?:ss|ß)ig|\w*hundert|"
    r"due|quattro|cinque|sei|otto|dieci|venti|cinquanta|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|"
    r"sepuluh|puluh|belas|seratus|seribu|hai|bon|sau|bay|tam|chin|muoi|tram|"
    r"\w+(?:entita|eintita|entitantos)|veintitantos|(?:un )?ciento y pico)\b|"
    r"\b(?:два|две|три|четыре|пять|шесть|семь|восемь|девять|десят\w*|\w+надцат\w*|двадцать|тридцать|сорок|"
    r"\w+десят|девяносто|сто|двести|триста|четыреста|\w+сот|тысяч\w*|полтор\w*|половин\w*)\b|"
    r"\b(?:iki|uc|dort|bes|alt[ıi]|yedi|sekiz|dokuz|yirmi|otuz|k[ıi]rk|elli|altm[ıi]s|yetmis|seksen|doksan|yuz)\b|"
    r"اثن|ثلاث|اربع|خمس|ستة|سبع|ثمان|تسع|عشر|مية|ماية|"      # مئة 的 ئ 归一成 ي
    r"ひと|ふた|みっ|よっ|いつ|むっ|なな|やっ|とお|"
    r"하나|한\s|두\s|둘|세\s|셋|네\s|넷|다섯|여섯|일곱|여덟|아홉|열|스물|서른|마흔|쉰|[이삼사오육칠팔구]십|[이삼사오육칠팔구]?[백천만]|"
    r"สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ")

# 时长：数字后面跟着的单位折成分钟。15 días 和 two weeks、12 meses 和 a year 是同一段时间
_DURATIONS = [(minutes, re.compile(r"^[\s-]?(?:(?:" + latin + r")\b|" + dense + r")")) for minutes, latin, dense in (
    (1 / 60.0, r"segundos?|segunditos?|seconds?|secs?", "秒钟|秒鐘|秒"),  # i18n: data
    (1, r"min|mins|minutos?|minutitos?|minutes?|minuten|minuti|menit|phut|минут\w*", "分钟|分鐘|分間|分|분|นาที|دقيقة|دقائق"),  # i18n: data
    (60, r"h|hs|hrs?|horas?|horitas?|hours?|heures?|stunden?|jam|gio|час\w*", "[个個]?(?:小时|小時|钟头|鐘頭)|時間|시간|ชั่วโมง|ساعة|ساعات"),  # i18n: data
    (1440, r"dias?|days?|jours?|tagen?|tag|giorni|hari|ngay|дн\w+|день", "天|日間|日|일|วัน|يوم|ايام"),  # i18n: data
    (10080, r"semanas?|weeks?|semaines?|wochen?|minggu|tuan|недел\w+", "周|週間|週|[个個]?(?:星期|礼拜|禮拜)|주|สัปดาห์|اسبوع|اسابيع"),  # i18n: data
    (43200, r"mes|meses|months?|mois|monate?n?|mesi|bulan|thang|месяц\w*", "个月|個月|か月|ヶ月|カ月|개월|เดือน|شهر|اشهر"),  # i18n: data
    (518400, r"anos?|years?|ans|annees?|jahre?n?|anni|tahun|год\w*|лет", "年|년|ปี|سنة|سنوات"),  # i18n: data
)]
_AND_A_HALF_UNITS = re.compile(r"^\s?[个個]半(?=小时|小時|钟头|鐘頭|月|星期|礼拜|禮拜)")      # 一个半小时、两个半月  # i18n: data
_THEN_THE_REST = re.compile(r"^ ?(?:(?:y|e|and|con|et|und|,) )?$")                       # 1 hora y 30 minutos
_METRES_BETWEEN = re.compile(r"^ ?(?:metros?|m) (?:con |y )?$")                          # 1 metro 60 = 一米六
# 零头后面到此为止才算：2 metros 50 pesos、5 metros con 20% 的后一个数是另一回事
_REST_ENDS = re.compile(r"^ ?(?:cm\b|centimetros?\b|de (?:alto|altura|ancho|largo|estatura|fondo)\b|y\b|"
                        r"(?:a|hasta) (?:\d+|un) ?(?:metros?|m)\b|[,;:!?)]|\.(?!\d)|$)")
# 没写数字的时长：a week、half an hour（只在译文里找）
_BARE_DURATIONS = {
    "en": ((re.compile(r"\bhalf (?:an )?hour|\bhalf hour"), 30), (re.compile(r"\bquarter (?:of an )?hour"), 15),
           (re.compile(r"\b(?:an?|one|per|every|each|the|this|next|whole|full) ?(?:\w+ )?hour\b(?! and a half)"), 60),
           (re.compile(r"\b(?:an?|one|per|every|each|the|whole|full) ?(?:\w+ )?day\b"), 1440),
           (re.compile(r"\b(?:an?|one|per|every|each|the|next|whole|full) ?(?:\w+ )?week\b"), 10080),
           (re.compile(r"\bfortnight\b"), 2 * 10080),
           (re.compile(r"\b(?:an?|one|per|every|each|the|next|whole|full) ?(?:\w+ )?month\b"), 43200),
           (re.compile(r"\b(?:an?|one|per|every|each|the|whole|full)[ -]?(?:\w+ )?year\b"), 518400)),
    "es": ((re.compile(r"\bmedia hora\b"), 30), (re.compile(r"\bcuarto de hora\b"), 15),
           (re.compile(r"\bquincena\b"), 2 * 10080)),
}

_NUMBER = re.compile(r"\d+(?:[.,]\d+)*")
_TIME = re.compile(r"(?<!\d)(\d{1,2}):([0-5]\d)(?!\d)")
_FRACTION = re.compile(r"(?<![\d/])(\d{1,2})\s?[/⁄]\s?(\d{1,2})(?![\d/])")
# 3x2 = 买 2 送 1：译文写成 Buy 2, get 1 free 时，那个 1 不是多出来的
_SPACED = re.compile(r"(?<![\d.,])\d{1,3}(?: \d{3})+(?:[.,]\d{1,2})?(?![\d.,]*\d)(?=\s?(?:€|\$|£|euros?|pesos?|руб|reais|zl|kr|chf|"
                     r"franken|francs?|dolares|dollars?|円|원|元))")      # i18n: data
_DEAL = re.compile(r"(?<!\d)(\d{1,2})\s?[x×]\s?(\d{1,2})(?!\d)")
_AFTER = re.compile(r"[\s-]?([^\W\d_]+)", re.UNICODE)
_CJK_UNIT_AFTER = re.compile(r"\s?[多来來余餘几幾]?([十百千万萬億亿십백천만억]+)")  # i18n: data
_CJK_RUN = re.compile(r"[〇零一二两兩三四五六七八九十百千万萬億亿]+")  # i18n: data
_WORD = re.compile(r"[^\W\d_]+", re.UNICODE)
_CLOCK_WORD = re.compile(r"\b[ap]\.?\s?m\b|o'?clock|\btarde\b|\bnoche\b|\bmanana\b|\bmadrugada\b|"
                         r"\bevening\b|\bafternoon\b|\b(?:to)?night\b|\bmorning\b")
# 这个数是不是钟点：a las 20、20h、20 Uhr、20時。「15 piezas esta noche」的 15 不是
_CLOCK_BEFORE = re.compile(r"(?:\b(?:a|hasta|desde|sobre|son|(?:partir|antes|despues) de) las?|\bat|\bum|\bas|\ba|\balle|\bpukul|\bjam|\bluc)\s*$")
_CLOCK_AFTER = re.compile(r"^\s?(?:(?:h|hs|hrs?|uhr|gio)\b|時|时|点|點|시(?!간))")  # i18n: data
_THINGS = r"piezas?|pza?s?|pcs|pieces?|unidades|cajas?|frascos?|botes?|bolsas?|pares|personas?|people"
_THINGS_AFTER = re.compile(r"^\s?(?:" + _THINGS + r")\b")               # hasta las 14 cajas 不是下午两点
_CLOCK_RANGE = re.compile(r"\b(?:de|entre) las? (\d{1,2})(?:[.:]\d\d)?(?: [^\d,.;]{1,25})? [ay] las? (\d{1,2})(?!\d)")   # entre las 9 y las 18
# 下午和晚上的钟点：8 de la noche、7 pm、晚上8点。加 12 是同一个时刻
_PM_AFTER = re.compile(r"^(?::\d\d)?\s?(?:h|hs|horas?)?\s?(?:y (?:media|cuarto)\s)?"
                       r"(?:p\.?\s?m\b|(?:de|da|en|por|a) la (?:tarde|noche)|da (?:tarde|noite)|du soir|"
                       r"de l'apres|(?:in the |this )(?:evening|afternoon)|at night|tonight|uhr abends|abends)")
_PM_BEFORE = re.compile(r"(?:晚上|今晚|傍晚|下午|夜|夕方|午後|오후|저녁|밤)\s?$")  # i18n: data
# 一个半：2 horas y media、two and a half、2个半、2時間半
_HALF_AFTER = re.compile(r"^\s*(?:[^\W\d_]+\s+)?(?:y\s+medi[ao]|and\s+(?:a\s+)?half)\b|"
                         r"^\s?(?:个|個|小时|小時|時間|시간|公斤|斤|年|개)?\s?(?:半|반)")  # i18n: data
# 6 millones y medio = 650 万。「2 mil pesos y media docena」「2 mil y medio kilo」的一半是另一样东西
_HALF_UNIT_AFTER = re.compile(r"^\s+(?:y\s+medio|and\s+a\s+half)\b(?!\s+(?:kilo|litro|metro|ano|mes|dia|siglo|dozen|hour|an\b))")
_AN_X_AND_A_HALF = re.compile(r"\ban? [^\W\d_]+ and a half\b")
_OFF = re.compile(r"\boff\b|\bdiscount|\bdescuento|\brebaja|\bmenos\b")
# 两个数之间只隔着这些时，可以合成一个：35 con 50 = 35.50，2 mil 500 = 2500，1 500 = 1500
# 中间夹着币种也算：12 dólares con 75 centavos
_CURRENCY = (r"(?:(?:dolares|dolar|pesitos|pesos?|euros?|dollars?|bucks?|reais|real|soles|usd|mxn|eur|baht|rupiah|"
             r"rublos?|rubles?|lira|руб\w*)(?!\w)|"
             r"[$€£¥₩₽₺฿đ]|元|块|塊|円|원|บาท|バーツ|ドル|ユーロ|ペソ|ウォン|달러|페소|美元|欧元|比索)")  # i18n: data
_JOINER = re.compile(r"^\s*(?:" + _CURRENCY + r"\s*)?(?:con|y|and|point|punto|coma|comma|with|e|et|und)?\s*[$€£]?\s*$")
_MONEY_AFTER = re.compile(r"^\s?" + _CURRENCY)
# 促销的说法统一成（拿几件，付几件）：3x2、buy 2 get 1 free、lleva 3 y paga 2、买2送1、2+1
_BUY_BEFORE = re.compile(r"(?:\bbuy|\bcompr\w*|\bpag\w+|\bpay(?: for)?|买|買|购|購)\W*$")  # i18n: data
_GET_BETWEEN = re.compile(r"\bget\b|\btake\b|\bllev\w+|\bregal\w+|送|贈|증정")  # i18n: data
_PAY_BETWEEN = re.compile(r"\bpag\w+|\bpay\b|\bprice of\b|\bprecio de\b|^\s*for\s*$|^\s*por\s*$|付")  # i18n: data
_FREE_AFTER = re.compile(r"\bfree\b|\bgratis\b|\bregalo\b|送|무료")  # i18n: data
_LONGEST_NUMBER = 30                 # 再长的一串数字不是数量，截短了比（全长转成浮点会溢出）


class _Mention:
    """文字里的一处数字。values 是它可能的几个值（1.500 既可能是 1500 也可能是 1.5）。"""

    __slots__ = ("values", "start", "end", "digits", "off")

    def __init__(self, values, start, end, digits="", off=None):
        self.off = off                # 折扣（8 折、2 割引）写成「减百分之几」时该是几
        self.values = {float(v) for v in values}
        self.start, self.end, self.digits = start, end, digits


def _fold(text):
    """全角转半角、去重音、转小写。逐字去重音后长度会变，所以后面的位置都是在这份文字上算的。"""
    # 2½ 直接规整会变成 21⁄2：先在中间加个空格
    text = re.sub(r"(\d)([\u00bc-\u00be\u2150-\u215e])", r"\1 \2", str(text or ""))
    # 阿拉伯文的千分号、小数点换成一样长的西文写法
    text = unicodedata.normalize("NFKC", text).replace("’", "'").replace("٬", ",").replace("٫", ".")
    out = []
    for ch in text.lower():
        # 只去拉丁（连同越南文那一段）和阿拉伯字母上的符号；韩文、泰文、假名拆开会变成别的字
        if ch < "\u0370" or "\u1e00" <= ch <= "\u1eff" or "\u0600" <= ch <= "\u06ff":
            ch = "".join(c for c in unicodedata.normalize("NFD", ch) if not unicodedata.combining(c))  # i18n: data
        out.append(ch)
    return "".join(out)  # i18n: data


def _plain_values(token):
    """一串数字和分隔符的可能值；看着像用逗号隔开的几个数时返回 None。"""
    if len(token) > _LONGEST_NUMBER:
        return {int(re.sub(r"\D", "", token)[:_LONGEST_NUMBER])}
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


def _unit_size(units):
    """百万、千万、백만：几个单位连着写，乘起来。"""
    size = 1
    for ch in units[:_LONGEST_NUMBER]:
        size *= _CJK_UNITS[ch]
    return size


def _cjk_number(run):
    """二十五 → 25，三千 → 3000，一万二 → 12000。"""
    total = section = digit = 0
    last = 1
    run = run[:_LONGEST_NUMBER]            # 卡在一个「万」字上重复几百遍的，不是数
    for i, ch in enumerate(run):
        if ch in _CJK_DIGITS:
            digit = _CJK_DIGITS[ch]
            if i == len(run) - 1 and last >= 100 and run[i - 1] in _CJK_UNITS:
                digit *= last // 10       # 省了最后一个单位
            continue
        unit = last = _CJK_UNITS[ch]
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
    for m in _SPACED.finditer(text):
        if len(m.group()) <= _LONGEST_NUMBER:
            taken.append(m.span())
            found.append(_Mention({float(m.group().replace(" ", "").replace(",", "."))}, m.start(), m.end(),
                                  m.group().replace(" ", "")))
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
            total, last = max(values) * _unit_size(unit.group(1)), _unit_size(unit.group(1))
            end, step, before = unit.end(), 0, 0
            while True:
                more = re.compile(r"\s?(\d+)").match(text, end)
                if not more or len(more.group(1)) > 9 or int(more.group(1)) >= last:
                    break
                unit = _CJK_UNIT_AFTER.match(text, more.end())
                step = _unit_size(unit.group(1)) if unit else 1
                if int(more.group(1)) * step >= last:
                    break
                before = last
                total, last, end = total + int(more.group(1)) * step, step, (unit or more).end()
                if step == 1:
                    break
            values = {total}
            if step == 1 and before >= 100 and int(more.group(1)) < 10:
                # 1万2、3千8：省了最后一个单位，是 12000、3800
                values.add(total - int(more.group(1)) + int(more.group(1)) * before // 10)
        else:
            after = _AFTER.match(text, end)
            word = after.group(1) if after else ""
            word = re.sub(r"(?<=[a-z])[\u3400-\u9fff].*", "", word)          # 2k单、87.3k了
            scale = _SCALES.get(word)
            if scale is None:
                # 泰语不分词：5พันบาท 的单位后面直接跟着别的字
                scale = next((v for w, v in _SCALES.items() if w > "\u0e00" and w < "\u0e7f"
                              and word.startswith(w)), None)
            if scale:
                raw = values
                values = {v * scale for v in values}
                if word == "k":
                    values |= {v for v in raw if v in _CARATS}
                    if re.search(r"[a-z]$", text[:m.start()]) or text[after.start(1) + 1:after.start(1) + 2].isdigit():
                        values |= raw               # F7K、F7 K4 是型号，不是七千
                end = after.start(1) + len(word)
            elif word in _MAYBE_SCALES:
                values = values | {v * _MAYBE_SCALES[word] for v in values}
            elif word in _DOZEN:
                values = values | {v * 12 for v in values}
            elif word[:1] == "成" and max(values) <= 10:  # i18n: data
                values = values | {v * 10 for v in values}                # 6成 = 60%
            elif word[:1] in ("折", "割") and word[:2] != "折扣":  # i18n: data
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


# 译文是中文时，汉字写的数。前面这些词里的数字不是数量：千万别、万一、十分好、百搭、三明治、周三、一起
_ZH_NOT_NUMBER = re.compile(
    r"千万(?=[别不要记得注小])|万一|十分(?!之|钟|鐘)|百搭|百合|百货|百貨|千层|千層|三明治|三角|二手|二维码|四处|四周|"   # i18n: data
    r"四季|五官|五金|七夕|八卦|万能|萬能|万圣|萬聖|万事|萬事|乱七八糟|星期[一二三四五六]|周[一二三四五六]|礼拜[一二三四五六]|"
    r"一(?=[起样樣直定般些点點下旦切致边邊会會])|统一|第一次|一点(?!钟|鐘|半|[一二三四五六七八九〇零]|\d)")
_MEASURE = "(?!包[邮郵])[个個件瓶包盒条條支双雙斤片只隻袋套份米克人天号號张張组組罐箱]"  # i18n: data
_ZH_CLOCK = re.compile(r"[点點]|[上下中]午|晚|早|凌晨|半夜")  # i18n: data
_ZH_DIGIT = "〇零一二两兩三四五六七八九"  # i18n: data
_ZH_NUMBER = re.compile(
    r"(?P<pct>百分之)?(?:(?P<den>[" + _ZH_DIGIT + r"十百]+)分之)?(?P<int>[" + _ZH_DIGIT + r"十百千万萬億亿]+(?:[多來来余餘几幾][百千万萬億亿]+)?)"  # i18n: data
    r"(?:[点點](?P<dec>[" + _ZH_DIGIT + r"]+)(?![十百千万分刻]))?(?P<cut>\s?折)?")  # i18n: data
_ZH_WORDS = ((re.compile(r"一?[对對双雙]|[俩倆]"), 2), (re.compile(r"仨"), 3), (re.compile(r"一刻"), 15), (re.compile(r"三刻"), 45),  # i18n: data
             (re.compile(r"[点點]半"), 30), (re.compile(r"半[个個]?(?:小时|小時|钟头)"), 30), (re.compile(r"半打"), 6),  # i18n: data
             (re.compile(r"一?打(?=[^开開折电電扮算包])"), 12), (re.compile(r"半|对半|對半|一半"), 0.5),  # i18n: data
             (re.compile(r"半|对半|對半|一半"), 50), (re.compile(r"没有|沒有|免费|免費|零"), 0),  # i18n: data
             (re.compile(r"都|全|纯|純|完全|绝对|絕對|百分百|十足"), 100))  # i18n: data


def _zh_digits(run):
    return int("".join(str(_CJK_DIGITS[c]) for c in run))  # i18n: data


def _zh_mentions(text, digits):
    """译文里用汉字写的数：二十五、一千二、三点五、三分之一、百分之五十、八五折。digits 是已经认出来的数字，不重复认。"""
    taken = [(m.start, m.end) for m in digits] + [m.span() for m in _ZH_NOT_NUMBER.finditer(text)]
    found = []
    for m in _ZH_NUMBER.finditer(text):
        if any(a < m.end() and m.start() < b for a, b in taken):
            continue
        run, off = re.sub(r"[多來来余餘几幾]", "", m.group("int")), None  # i18n: data
        if max(len(run), len(m.group("dec") or "")) > _LONGEST_NUMBER:
            continue                       # 译文卡在一个字上重复，不是数
        plain = all(c in _CJK_DIGITS for c in run)
        values = {_zh_digits(run) if plain else _cjk_number(run)}
        if plain and len(run) > 1 and not m.group("cut"):
            values |= {_CJK_DIGITS[c] for c in run}                 # 两三个、三五天
        if m.group("dec"):
            values = {v + _zh_digits(m.group("dec")) / 10.0 ** len(m.group("dec")) for v in values}
        if m.group("den"):
            bottom = _cjk_number(m.group("den"))
            values = {v / float(bottom) for v in values} if bottom else values
        if m.group("cut"):
            share = max(values) * (10 if max(values) < 10 else 1)
            off, values = 100 - share, values | {share, 100 - share}
        elif re.match(r"\s?成(?![为為功了份分])", text[m.end():]) and max(values) <= 10:  # i18n: data
            values = {v * 10 for v in values}                       # 六成 = 60%
        found.append(_Mention(values, m.start(), m.end(), "", off))
    return found


_DISCOUNT = re.compile(r"desc|rebaj|ofert|promo|barat|especial|cupon|precio|mitad|medio|menos|gratis|sale\b|deal|off\b|half|"
                       r"cheap|discount|liquid|remat|ahorr|折|%")  # i18n: data
_ZH_MONTH = re.compile(r"(\d{1,2}|十[一二]?|[一二三四五六七八九])月(?!份?内|子|饼)")  # i18n: data
_ZH_WEEKDAY = re.compile(r"(?:周|星期|礼拜|週|禮拜)([一二三四五六日天])")  # i18n: data
_WEEKDAYS = {"lunes": "一", "martes": "二", "miercoles": "三", "jueves": "四", "viernes": "五", "sabado": "六",  # i18n: data
             "domingo": "日", "monday": "一", "tuesday": "二", "wednesday": "三", "thursday": "四", "friday": "五",  # i18n: data
             "saturday": "六", "sunday": "日"}  # i18n: data


def _zh_tidy(source, translated):
    """比之前先把写法理顺：中文逗号隔开的是两个数（9，9），9块9毛9 是 9.99，「32 .30」是一个数。"""
    source = re.sub(r"(?<=\d) \.(?=\d)", ".", str(source or ""))
    source = re.sub(r"(?i)\b(?:un mill[oó]n|mil) (?:de )?gracias\b", "gracias", source)      # 万分感谢
    out = re.sub(r"(?<=\d)[，、](?=\d)", "， ", str(translated or ""))  # i18n: data

    def cents(m):
        """9块9毛3件 的 3 是件数，不是分；原文就有 9.99（或者 9 con 99）时，「9块9毛9只限今天」的 9 还是分。"""
        whole, dime, cent = m.group(1), m.group(2), m.group(3) or ""
        counted = cent and _COUNTED.match(out[m.end():]) and not re.search(r"(?<!\d)" + whole + r"\D{1,20}" + dime + cent, source)
        return whole + "." + dime + ("元" + cent if counted else cent + "元")  # i18n: data
    out = re.sub(r"(\d+)\s?[块塊元]\s?(\d)\s?[毛角](?:\s?(\d)(?!\d)分?)?", cents, out)  # i18n: data
    out = re.sub(r"(?<![\d.])(\d)\s?[毛角](?!巾|衣)", r"0.\1元", out)  # i18n: data
    out = re.sub(r"(\d+)\. (\d\d)(?!\d)", lambda m: "{}.{}".format(*m.groups())
                 if "{}.{}".format(*m.groups()) in source else m.group(), out)
    out = re.sub(r"(?<=[点點])\s?([一三])刻", lambda m: "15分" if m.group(1) == "一" else "45分", out)  # i18n: data

    def as_written(m):
        """九块九毛九 → 9.99元、1米65 → 1.65米：换成原文那个写法，一字不差才换。"""
        whole, unit, dime, cent = m.group(1), m.group(2), m.group(3) or "0", m.group(4) or ""
        if len(whole) > _LONGEST_NUMBER:
            return m.group()
        whole = str(int(whole) if whole.isdigit() else _cjk_number(whole))
        tail = "".join(str(_CJK_DIGITS[c] if c in _CJK_DIGITS else int(c)) for c in dime + cent)
        return whole + "." + tail + unit if re.search(r"(?<![\d.,])" + whole + "[.,]" + tail + r"0?(?!\d)", source) else m.group()
    n = r"[\d" + _ZH_DIGIT + "]"
    out = re.sub(r"(\d+|[" + _ZH_DIGIT + r"十百]+)([块塊元])(?:(" + n + r")[毛角]|[零〇])(" + n + r"?)分?", as_written, out)  # i18n: data
    out = re.sub(r"(\d|[" + _ZH_DIGIT + r"])(米)(" + n + ")(" + n + r")(?![\d" + _ZH_DIGIT + r"十百千万.])", as_written, out)  # i18n: data
    return source, out


def _zh_other_date(src, out):
    """3 de marzo → 5月3日、jueves → 周二：两边都写了月份（星期），一个也对不上。"""
    named = {v for lang in ("en", "es") for w, v in _MONTHS[lang].items()
             if w not in ("may", "march") and re.search(r"\b" + w + r"\b", src)}
    told = {int(x) if x.isdigit() else _cjk_number(x) for x in _ZH_MONTH.findall(out)}
    if named and told and not named & told:
        return True
    days = {v for w, v in _WEEKDAYS.items() if re.search(r"\b" + w + r"s?\b", src)}
    shown = {x.replace("天", "日") for x in _ZH_WEEKDAY.findall(out)}  # i18n: data
    return bool(days and shown and not days & shown)


def _zh_other_length(src, out, needed, offered):
    """6 meses → 六年：数没变，时间单位换了。同一个数在两边都只当时长用时才判。"""
    for m, following in zip(needed, needed[1:] + [None]):
        span = _minutes(m, src) | _joined_minutes(m, following, src)      # 译文可能只说了前一半，60 也算
        twins = [o for o in offered if _same(o.values, m.values)]
        if span and twins and all(_minutes(o, out) and not _same_time(span, _minutes(o, out)) for o in twins) \
                and not any(_same_time(span, _minutes(o, out)) for o in offered):
            return True
    return False


def _zh_written_apart(needed, src, offered):
    """识别把一个数拆开写（6 18、19, 99、4 4 4），译文拼成了一个（618、19.99、4.44）：拼得上的那几个原文数和译文数。"""
    used, told = [], []
    group = []
    for m in needed + [None]:
        if m is not None and m.digits.isdigit() and (
                not group or re.match(r"^[\s,.]{1,3}$", src[group[-1].end:m.start])):
            group.append(m)
            continue
        run = "".join(g.digits for g in group) if len(group) > 1 else ""  # i18n: data
        for o in offered:
            text = o.digits if o.digits else str(int(max(o.values)))
            shown = re.sub(r"\D", "", text)
            if len(shown) > 1 and shown in run and not any(g.digits == shown for g in group):
                used += group
                told.append(o)
        group = [m] if m is not None and m.digits.isdigit() else []
    return used, told


def _joined(a, b, text):
    """紧挨着的两个数合成一个时的可能值：35 con 50、2 mil 500、1 500、7 1/2。"""
    between = text[a.end:b.start]
    if not _JOINER.match(between):
        return set()
    out = set()
    for x in a.values:
        for y in b.values:
            if x != int(x):
                continue
            if not a.digits and not b.digits and 10 <= x <= 99 and 10 <= y <= 99:
                out.add(x * 100 + y)          # nineteen ninety-eight
            if b.digits == "fraction":
                if y < 1:
                    out.add(x + y)
                continue
            if y != int(y):
                if re.match(r"^\d{3}[.,]\d\d?$", b.digits) and x < 1000 and a.digits:
                    out.add(x * 1000 + y)     # 1 250,50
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


# ---- 一句话里每个数占的位置（商品清单核对价格用） ----
#
# 这里宁可多连：两个数挨着就当成一个，切开了就不显示那条价格。少显示一条，好过显示半截价格。

_POINT = re.compile(r"^\s*(?:con|punto|point|coma|comma)\s*$")
_E = re.compile(r"^\se\s$")                              # 葡、意：39 e 90
_CENTS_AFTER = re.compile(r"^\s?(?:centavos?|cents?|centimos?|centimes?|centesimi)\b")
_MONEY_AND = re.compile(r"^\s?" + _CURRENCY + r"\s*(?:con|y|and|with|e|et|und)?\s*$")
_YUAN = re.compile(r"^\s?(?:块钱|块|塊|元)\s?$")                                       # i18n: data
_COUNTED = re.compile(r"^\s?" + _MEASURE)
_SEPARATED = re.compile(r"^[/:.,\-–]$")                 # 15/08/2026、8:30、55-1234、100-150
_TIGHT_HALF = re.compile(r"^\s+(?:y\s+medi[ao]|and\s+a\s+half)\b|^\s?[半반](?![价價額额값])")    # i18n: data
# 韩语的数词只在「원」（韩元）前面认：이、만、일 在别处多半是别的词
_KO_WON = re.compile(r"(?<![\uac00-\ud7af])[일이삼사오육칠팔구십백천만억]+(?:\s[일이삼사오육칠팔구십백천만억]+)*(?=\s?원)")
_PERCENT_AFTER = re.compile(r"\s*(?:%(?!\d)|٪(?!\d)|por\s?cien|percent|per cent|por cento|pour ?cent|prozent|per cento|"
                            r"persen|phan tram|процент|في المية|بالمية|เปอร์เซ็นต์|折|割|パーセント|퍼센트|프로)")  # i18n: data
_PERCENT_BEFORE = re.compile(r"(?:(?<!\d)(?<!\d\s)[%٪]|\byuzde|百分之|百分の)\s?$")      # 土耳其语 %50；「50% 35 pesos」里的 35 不是百分比  # i18n: data
# 2 euros 50 la pièce：没有连接词，后面也没有接着数东西的，是零头
_PRICE_ENDS = re.compile(r"^\s*(?:$|[,.;!?¡¿、。，！？]|(?:la|le|el|each|cada|pour|por|per|a|the|for|today|hoy|pro|je|das|al|il|lo|o)\b)")  # i18n: data
# cada uno cincuenta pesos、this one fifty dollars：这个 uno / one 是「一个」，不是 1.50 的 1
_ONE_OF_THEM = re.compile(r"\b(?:cada|each|this|that|every|another|otro|otra)\s$")


# 一段区间：de 100 a 150、between 30 and 40、五十到八十。只取一头的不是价格
_RANGE_BEFORE = re.compile(r"\b(?:de|desde|entre|from|between|von|zwischen|da|tra|dari|antara|от|между)\s[$€£¥₩]?$")
_RANGE_BETWEEN = re.compile(r"^(?:\s?" + _CURRENCY + r")?(?:\s(?:a|y|e|et|and|to|und|bis|hasta|ate|sampai|до|и)\s[$€£¥₩]?|"
                            r"\s?(?:到|至|から|~|〜|에서)\s?)$")                          # i18n: data
_RANGE_ALONE = re.compile(r"^(?:\s?" + _CURRENCY + r")?(?:\sto\s[$€£¥₩]?|\s?(?:到|至|から|~|〜|에서)\s?)$")    # i18n: data
# 不是价格的数：日期、时间、件数、尺码、分期的期数。后面直接跟着币种的不查
_NOT_MONEY_AFTER = re.compile(
    r"^\s?(?:(?:de )?(?:" + "|".join(sorted(set(_MONTHS["en"]) | set(_MONTHS["es"]))) + r"|maggio|giugno|luglio|janeiro|maio)\b|"
    r"(?:mil(?:es)?\s)?(?:" + _THINGS + r"|ml|"
    r"mililitros?|milliliters?|gramos?|grams?|gr?|kg|kilos?|litros?|liters?|cm|metros?|meters?|"
    r"mes|meses|months?|semanas?|weeks?|dias?|days?|horas?|hours?|minutos?|minutes?|anos?|years?)\b|"
    r"(?:de|en) la (?:manana|tarde|noche)\b|[ap]\.?\s?m\b|[个個件瓶盒条條支双雙斤片只隻袋套克人天号號点點时時月日])")  # i18n: data
_NOT_MONEY_BEFORE = re.compile(
    r"\b(?:tallas?|size|numero|codigo|code|me quedan|nos quedan|a las|" + "|".join(sorted(_MONTHS["en"])) + r")\s$")


def _is_range(text, a, b, low, high):
    """区间（只看往上走的：de 50 a 35 是降价），和 dos por uno、2x1 这种促销。"""
    between = text[a[1]:b[0]]
    if low > high and low <= 10 and re.match(r"^\s?(?:x|×|por|for)\s?$", between):
        return True
    return low < high and (_RANGE_ALONE.match(between) is not None or
                           _RANGE_BETWEEN.match(between) is not None and _RANGE_BEFORE.search(text[:a[0]]) is not None)


def _one_number(text, a, b, cur, lang):
    """两处数字（位置 a、b，cur 是后一处）是不是同一个数分两截说的，或者连在一起的一串（电话、日期、时间、区间）。"""
    between, after = text[a[1]:b[0]], text[b[1]:]
    counted = max(cur.values) < 100 and _COUNTED.match(after) is not None              # 99一件、99块3件
    if not between.strip(" '"):
        # 1 299、1'299、nineteen ninety-nine、55 1234 5678。una 350 pesos 的 una 不是数的一部分
        one = text[a[0]:a[1]] in ("un", "una", "uno", "one")
        return not (counted or one and (cur.digits or _ONE_OF_THEM.search(text[:a[0]])))
    if _SEPARATED.match(between):
        return not (between == "/" and re.search(r"[$€£¥₩]\s?$", text[:a[0]]))      # $10/2pcs 是两回事
    if counted or _PERCENT_AFTER.match(after):                                       # a 35 con 50% de descuento
        return False
    if _YUAN.match(between):
        return max(cur.values) < 100
    cents = _CENTS_AFTER.match(after) is not None
    small = cents or 10 <= max(cur.values) < 100
    if _POINT.match(between) or lang in ("pt", "it") and _E.match(between):
        return small
    if _MONEY_AND.match(between):
        return small and (" " in between.strip() or cents or _PRICE_ENDS.match(after) is not None)
    return False


def _numeral_spans(text, lang):
    """文字里每一个完整的数占的位置和它认不认得准 [起, 止, 准]：数字连同它的单位（35 mil）、写成单词的（treinta y cinco）、汉字数（三千五百）、
    「원」前面的韩语数词。分两截说的合成一个：35 con 50、35 pesos con 50 centavos、2 mil 500、99块9。
    西语、英语以外的话里碰巧认出来的数字词不准：葡语 trinta e cinco 只认得出 cinco。"""
    digits = _digit_mentions(text)
    for m in digits:
        if m.digits == "fraction" and re.search(r"[$€£¥₩]\s?$", text[:m.start]):
            m.end = m.start + re.match(r"\d+", text[m.start:]).end()        # $10/2pcs：10 块钱两件，不是二分之十
    found = list(digits)
    spelled = []
    for words in ("en", "es"):
        spelled += [m for m in _word_mentions(text, words)
                    if not any(d.start <= m.start < d.end for d in digits)]
    found += spelled
    unsure = [] if lang in ("en", "es") else spelled
    for pattern in (_CJK_RUN, _KO_WON):
        found += [_Mention({_cjk_number(m.group()) if pattern is _CJK_RUN else 10 ** 4}, m.start(), m.end())
                  for m in pattern.finditer(text) if not any(d.start < m.end() and m.start() < d.end for d in digits)]
    found.sort(key=lambda m: (m.start, -m.end))
    spans, last = [], None
    for m in found:
        half = _TIGHT_HALF.match(text[m.end:])
        span = [m.start, m.end + (half.end() if half else 0), not any(m is w for w in unsure)]
        if spans and (span[0] < spans[-1][1] or _one_number(text, spans[-1], span, m, lang)
                      or _is_range(text, spans[-1], span, max(last.values), max(m.values))):
            spans[-1] = [spans[-1][0], max(spans[-1][1], span[1]), spans[-1][2] and span[2]]
        else:
            spans.append(span)
        last = m
    return spans


def amount_in(line, start, end, lang=""):
    """line[start:end]（从一句话里摘出来的一段）里的数是不是完整的。lang 是这句话的语言。

      * "whole"：里面至少有一个数，而且没有切断旁边的数；
      * "cut"：切断了一个数（「35 mil pesos」只取「35」，「1.350」只取「350」，「treinta y cinco」只取「treinta」）；
      * "other"：数是完整的，但有一个不是价钱：百分比、折扣、日期、时间、件数、尺码；
      * "none"：里面认不出数（「baratísimo」，或者用这里不认得的语言写成单词的数）。"""
    before, inside, after = _fold(line[:start]), _fold(line[start:end]), _fold(line[end:])
    text = before + inside + after  # i18n: data
    a, b = len(before), len(before) + len(inside)
    verdict = "none"
    for x, y, sure in _numeral_spans(text, str(lang or "").split("-")[0].lower()):
        if y <= a or x >= b:
            continue
        if x < a or y > b:
            return "cut"
        if not sure:
            continue
        verdict = "whole" if verdict == "none" else verdict
        priced = _MONEY_AFTER.match(text[y:]) or re.search(r"[$€£¥₩]\s?$", text[:x])
        if (_PERCENT_AFTER.match(text[y:]) or _PERCENT_BEFORE.search(text[:x]) or not priced and
                (_NOT_MONEY_AFTER.match(text[y:]) or _NOT_MONEY_BEFORE.search(text[:x]) or _TIME.match(text[x:]))):
            verdict = "other"
    return verdict


def _with_halves(mentions, text):
    """后面跟着「一个半」的，多给一个 +0.5 的值。"""
    for m in mentions:
        half = _HALF_AFTER.match(text[m.end:]) if m.digits != "fraction" else None
        if half:
            more = {v + 0.5 for v in m.values if v == int(v)}
            scale = _AFTER.match(text, m.end + half.end())      # one and a half million
            unit = _SCALES.get((_WORD.findall(text[m.start:m.end]) or [""])[-1], 0) \
                if _HALF_UNIT_AFTER.match(text[m.end:]) else 0
            m.values |= more | {v * _SCALES.get(scale.group(1) if scale else "", 1) for v in more}
            m.values |= {v + unit / 2.0 for v in m.values if unit > 1 and v >= unit and v % unit == 0}
    return mentions


_DOTTED = re.compile(r"(?<![\d.,:])([01]?\d|2[0-4])\.([0-5]\d)(?![\d%]|[.,:]\d)")
_SPOKEN_TIME = re.compile(
    r"(\d{1,2}|[一二两兩三四五六七八九十]{1,3})\s?[点點時时시]\s?"  # i18n: data
    r"(?:(半|반)|[零〇]?(\d{1,2})\s?[分분]|(\d{2})(?!\d)|[零〇]([一二三四五六七八九])|([一二三四五六七八九十]{2,3})|"  # i18n: data
    r"(?![\d零〇一二三四五六七八九十间間간]))")                    # 8点：整点  # i18n: data
_HOUR_PM = re.compile(r"(?<![\d:.,])(\d{1,2})(?:\s?(?:to|and|[-–])\s?(\d{1,2}))?\s?(?:[ap]\.?\s?m\b|o'?clock)")     # from 8 to 10 p.m.
# 7.30 像不像钟点：前面有 a las、at、um，后面有 pm、Uhr、de la noche，或者两个连着说（de 7.30 a 8.00）。
# 「a 12.50」「en 2.30」多半是价钱，不算
_DOTTED_CLOCK_BEFORE = re.compile(r"(?:\blas?|\bat|\bum|(?<!\blow )(?<!\blittle )(?<!\bmuch )\bas|\balle|\bpukul|\bjam|\bluc|\buntil|\btill)\s*$")
_DOTTED_CLOCK_AFTER = re.compile(r"^\s?(?:[ap]\.?\s?m\b|(?:de|en|por) la (?:manana|madrugada)|(?:in the |this )morning)")
# 句子里提到价钱、或者一头是整数（De 10 a 8.50）的区间，两头得是整点、一刻、半点才当时间：8.50 到 6.50 是价钱
_PRICE_TALK = re.compile(r"\b(?:re)?baja|\bprecio|\bcuesta|\bvale[ns]?\b|\bcada\b|\beach\b|\bprice|\bcosts?\b|\bdropp?|\bapiece\b|\boff\b|\bdescuento")
_ON_THE_QUARTER = re.compile(r"\d+(?:\.(?:00|15|30|45))?")
# 贴着区间的价钱说法，是整点半点也当价钱：baja de 8.50 a 6.50、between 7.30 and 8.50 each。「Cada día de 8.30 a 9.30」「Vale, de 8.30 a 9.30」说的是时间
_PRICE_BEFORE = re.compile(r"\b(?:(?:re)?baj\w+|precios?|cuestan?|vale[ns]?|prices?|costs?|drop\w*)(?: (?:hoy|ahora|today|now))?"
                           r"(?: (?:va|van|pasa|paso|es|son|esta|estan|goes|went|is|are))?\s*$")
_PRICE_AFTER = re.compile(r"^\s?(?:each\b(?! \w)|apiece\b|cada un[oa]\b)")
_DOTTED_RANGE = re.compile(r"\b(?:de|entre|desde|from|between|von)\s+(\d{1,2}(?:\.\d\d)?)\s?(?:a|y|to|and|bis|hasta(?: las)?|-)\s?(\d{1,2}(?:\.\d\d)?)(?!\d|[.,]\d)")


def _times(text):
    """用冒号写的、或者说成几点几分的钟点：{(几点，按 12 小时算, 几分)}。"""
    found = {(int(m.group(1)) % 12, int(m.group(2))) for m in _TIME.finditer(text)}
    for m in _SPOKEN_TIME.finditer(text):
        hour, half, *minutes = m.groups()
        minute = 30 if half else next((n for n in minutes if n), 0)
        hour, minute = (n if isinstance(n, int) else int(n) if n.isdigit() else _cjk_number(n) for n in (hour, minute))
        found.add((hour % 12, minute))
    return found | {(int(hour) % 12, 0) for m in _HOUR_PM.finditer(text) for hour in m.groups() if hour}


def _dots_to_colons(text, times, sure=()):
    """另一边写成 7:30 的那个钟点，这边写的是 7.30：改成冒号再比。跟着钱的不改（$7.30 不是七点半）；
    也得看着像钟点：「Está a 12.50」译成 12点50分 是译错了。sure 里的那几个不用看。"""
    loose = not _PRICE_TALK.search(text)
    ranged = {m.start(g) for m in _DOTTED_RANGE.finditer(text) for g in (1, 2)
              if loose and "." in m.group(1) and "." in m.group(2) or all(_ON_THE_QUARTER.fullmatch(x) for x in m.groups())
              if not (_MONEY_AFTER.match(text[m.end():]) or _PRICE_AFTER.match(text[m.end():])
                      or _PRICE_BEFORE.search(text[max(0, m.start() - 30):m.start()]))} if times else ()

    def swap(m):
        before, after = text[max(0, m.start() - 12):m.start()], text[m.end():m.end() + 30]
        when = (int(m.group(1)) % 12, int(m.group(2)))
        if when not in times \
                or _MONEY_AFTER.match(after) or re.search(r"[$€£¥₩]\s?$", before):
            return m.group()
        looks = (when in sure or m.start() in ranged or _DOTTED_CLOCK_BEFORE.search(before) or _PM_BEFORE.search(before)
                 or _DOTTED_CLOCK_AFTER.match(after) or _CLOCK_AFTER.match(after)
                 or _PM_AFTER.match(after) and not after.lstrip().startswith("tonight"))      # Only 7.30 tonight 是价钱
        return m.group(1) + ":" + m.group(2) if looks else m.group()
    return _DOTTED.sub(swap, text) if times else text


def _minutes(m, text):
    """这个数后面跟着时间单位时，这段时间是多少分钟；不是时长就是空集。"""
    after, values = text[m.end:], m.values
    half = _AND_A_HALF_UNITS.match(after)
    if half:                                      # 一个半小时是 90 分钟，不再算它也可能是 60
        after, values = "个" + after[half.end():], {v for v in values if v != int(v)}  # i18n: data
    for size, pattern in _DURATIONS:
        if pattern.match(after):
            out = {v * size for v in values}
            if size == 10080:                     # 西语里 8 días 是一周、15 días 是两周；四周也说成一个月
                out |= {v * size + 1440 for v in values} | {v * 10800 for v in values}
            return out
    return set()


def _joined_minutes(m, following, text):
    """这个数和后一个数合起来的一段时间：1 hora y 30 minutos 是 90 分钟。不是这种写法就是空集。"""
    span = _minutes(m, text)
    if not span or following is None:
        return set()
    size, unit = next(((size, unit) for size, unit in ((s, p.match(text[m.end:])) for s, p in _DURATIONS) if unit),
                      (0, None))
    if unit is None or not _THEN_THE_REST.match(text[m.end + unit.end():following.start]):
        return set()                              # 1个半小时：半已经算进去了，后面的数是另一回事
    rest = _minutes(following, text)
    if not rest and _REST_ENDS.match(text[following.end:]):
        if following.digits == "fraction":                                        # 2 horas 1/2
            rest = {v * size for v in following.values}
        elif size == 60:                                                          # 1 hora y 30
            rest = {v for v in following.values if 10 <= v < 60}
    return {a + b for a in span for b in rest if b < size}


def _metres(before, m, text):
    """1 metro 60、un metro 60 合成 1.6：m 是零头，before 是它前面那个数。"""
    if max(m.values) >= 100 or not _REST_ENDS.match(text[m.end:]):
        return set()
    if before is not None and _METRES_BETWEEN.match(text[before.end:m.start]):
        whole = before.values
    elif re.search(r"\bun metro (?:con |y )?$", text[:m.start]):
        whole = {1.0}
    else:
        return set()
    return {v + x / 100.0 for v in whole for x in m.values}


def _same_time(some, others):
    return any(a and abs(a - b) <= 0.02 * max(a, b) for a in some for b in others)


def _deals(text, mentions):
    """促销的说法：[(拿几件, 付几件, 用到的两个数)]。"""
    found = []
    mentions = sorted(mentions, key=lambda m: m.start)
    for a, b in zip(mentions, mentions[1:]):
        x, y = max(a.values), max(b.values)
        between = text[a.end:b.start]
        if x != int(x) or y != int(y) or not (0 < x <= 20 and 0 < y <= 20) or len(between) > 40:
            continue
        before, after = text[max(0, a.start - 12):a.start], text[b.end:b.end + 20]
        if x > y and re.match(r"^\s?[x×]\s?$", between):
            deal = (x, y)
        elif re.match(r"^\s?\+\s?$", between):
            deal = (x + y, x)
        elif _BUY_BEFORE.search(before) and _GET_BETWEEN.search(between):
            given = _FREE_AFTER.search(after) or re.search(r"[送贈]", between)     # 买一送二 是拿三件  # i18n: data
            deal = (y, x) if y > x and not given else (x + y, x)
        elif _BUY_BEFORE.search(before) and _PAY_BETWEEN.search(between) and y > x:
            deal = (y, x)
        elif x > y and _PAY_BETWEEN.search(between):
            deal = (x, y)
        else:
            continue
        found.append((deal, a, b))
    return found


def _is_clock(m, text):
    return (m.digits == "clock"
            or _CLOCK_BEFORE.search(text[:m.start]) is not None and not _THINGS_AFTER.match(text[m.end:])
            or _CLOCK_AFTER.match(text[m.end:]) is not None
            or any(m.start in (r.start(1), r.start(2)) for r in _CLOCK_RANGE.finditer(text)))


def _is_pm(m, text):
    return _PM_AFTER.match(text[m.end:]) is not None or _PM_BEFORE.search(text[:m.start]) is not None


def _fraction_kept(m, text, have, words, lang):
    """1/2、15/09 这种写法，译文换了说法还在不在：half、a third、three quarters；September 15。"""
    top, bottom = (int(x) for x in re.findall(r"\d+", text[m.start:m.end]))
    if _same({top}, have) and _same({bottom}, have):
        return True
    if (top, bottom) == (24, 7):
        return not have or _same({24}, have)
    if any(w in words for w in _PARTS.get(lang, {}).get(bottom, ())) and (top == 1 or _same({top}, have)):
        return True
    # 日期：一个是日、一个是月。目标语言的月份名认不出时，有一个数还在就不判
    if min(top, bottom) <= 12 and max(top, bottom) <= 31 and top != 1:
        months = {float(v) for w, v in _MONTHS.get(lang, {}).items() if w in words}
        for day, month in ((top, bottom), (bottom, top)):
            if _same({day}, have) and month <= 12 and (lang is None or month in months):
                return True
    return False


def _is_percent(text, m):
    return m.off is not None or _PERCENT_AFTER.match(text[m.end:]) is not None or _PERCENT_BEFORE.search(text[:m.start]) is not None


def _is_money(text, m):
    return _MONEY_AFTER.match(text[m.end:]) is not None or re.search(r"[$€£¥₩]\s?$", text[:m.start]) is not None


def _changed_kind(src, everything, out, offered):
    """同一个数，原文说的是钱、译文说成百分比，或者反过来。只在两边都写明了的时候判。"""
    for said, told in ((_is_money, _is_percent), (_is_percent, _is_money)):
        for m in everything:
            twins = [o for o in everything if _same(o.values, m.values)]
            same = [o for o in offered if _same(o.values, m.values)]
            if same and all(said(src, o) for o in twins) and all(told(out, o) for o in same):
                return True
    return False


def _cjk_deal_numbers(src):
    """买四送一 里写成汉字的数。"""
    return [_Mention({_cjk_number(m.group())}, m.start(), m.end()) for m in _CJK_RUN.finditer(src)
            if _BUY_BEFORE.search(src[:m.start()]) or re.search(r"[送付贈]\s?$", src[:m.start()])]  # i18n: data


def _extra_numbers(offered, explained, src):
    """译文里原文解释不了的数。写成单词的 1 不算：this one、una 多半不是数量。"""
    phone = re.sub(r"\D", "", src)
    return [m for m in offered if not _same(m.values, explained)
            and (m.values != {1.0} or m.digits)
            and not (len(phone) >= 7 and len(m.digits) >= 2 and m.digits.isdigit() and m.digits in phone)]


def _cjk_shares(src):
    """八折、七五折：付原价的百分之几。"""
    out = []
    for run in re.findall(r"([一二两兩三四五六七八九]{1,2})\s?折", src):  # i18n: data
        share = float("".join(str(_CJK_DIGITS[c]) for c in run))  # i18n: data
        out.append(share * 10 if share < 10 else share)
    return out


def _explained_by(src, needed, src_words):
    """原文里能解释译文多出来的数的一切：数字、数字词、汉字数、促销的差、docena / mitad / cuarto 这类词、时长换单位。"""
    explained = [v for m in needed + src_words for v in m.values]
    explained += [float(_cjk_number(run)) for run in _CJK_RUN.findall(src)]
    explained += [float(abs(int(a) - int(b))) for a, b in _DEAL.findall(src)]
    words = set(_WORD.findall(src))
    for lang in ("en", "es"):
        explained += [float(v) for w, v in _LOOSE[lang].items() if w in words]
        explained += [float(v) for w, v in _MONTHS[lang].items() if w in words]
        if any(w in words for w in _HALF[lang]):
            explained += [0.5, 50.0, 30.0]
    for a, b in zip(src_words, src_words[1:]):
        explained += _joined(a, b, src)                       # sesenta y nueve noventa → 69.90
    explained += [v + 12 for m in needed + src_words if _is_pm(m, src) for v in m.values if v < 12]
    explained += [100.0 * int(a) / int(b) for a, b in re.findall(r"(\d{1,2}) (?:de cada|out of) (\d{1,3})\b", src) if int(b)]
    ratio = [(max(a.values), max(b.values)) for a, b in zip(src_words, src_words[1:])
             if re.match(r"^\s(?:de cada|out of(?: every)?)\s$", src[a.end:b.start])]
    explained += [100.0 * a / b for a, b in ratio if b]       # nine out of ten → 90%
    if re.search(r"\bmedio millon\b|\bhalf a million\b", src):
        explained += [500.0, 500000.0]
    if re.search(r"\bmedia docena\b|\bhalf a dozen\b|\bmeia duzia\b", src):
        explained.append(6.0)
    for share in _cjk_shares(src):
        explained += [share, 100 - share]                     # 八折 → 20% off
    for whole, part in re.findall(r"([〇一二两兩三四五六七八九十百]+)[米块塊元]([一二三四五六七八九]{1,2})", src):  # i18n: data
        digits = "".join(str(_CJK_DIGITS[c]) for c in part)  # i18n: data
        explained.append(_cjk_number(whole) + int(digits) / 10.0 ** len(digits))       # 一米六五、九块九
    if re.search(r"半|반", src):  # i18n: data
        explained += [0.5, 50.0, 30.0]
    if words & {"cuarto", "quarter"}:
        explained += [15.0, 45.0, 25.0, 0.25]
    if words & {"par", "pareja"}:
        explained.append(2.0)
    for m in src_words + needed:
        if _CENTS_AFTER.match(src[m.end:]):
            explained += [v / 100.0 for v in m.values]        # cincuenta centavos → 5毛
    for m in src_words:
        if re.match(r"\s(?:docenas?|dozens?)\b", src[m.end:]):
            explained += [12 * v for v in m.values]
        if re.match(r"\sy medio\b", src[m.end:]) and max(m.values) >= 1000:
            explained += [1.5 * v for v in m.values]          # un millón y medio
    return explained


def _said_minus(src, mentions):
    """las 6 menos 15 → 五点四十五。返回 [(两个数, 钟点, 分钟)]。"""
    out = []
    for a, b in zip(mentions, mentions[1:]):
        if re.match(r"^ menos $", src[a.end:b.start]) and re.search(r"\blas? $", src[:a.start]) and max(b.values) < 60:
            out.append(((a, b), (max(a.values) - 1) or 12.0, 60 - max(b.values)))
    return out


def numbers_mismatch(source, translated, target):
    """原文用数字写的数，译文对不上：True。目标语言的数字词认不全时（不是 en / es）只比数字符号，
    译文里一个数字都没有就不下结论。"""
    lang = str(target or "").split("-")[0].lower()
    if lang == "zh":
        source, translated = _zh_tidy(source, translated)
    src, out = _fold(source), _fold(translated)
    src = _dots_to_colons(src, _times(out))
    times, prices = _times(src), {(int(m.group(1)) % 12, int(m.group(2))) for m in _DOTTED.finditer(src)}
    out = _dots_to_colons(out, times, sure=times - prices)
    if lang == "zh" and _TIME.search(src):
        out = re.sub(r"(?<=[点點])[零〇]([" + _ZH_DIGIT + r"])(?!分)", lambda m: "{}分".format(_CJK_DIGITS[m.group(1)]), out)  # i18n: data
    needed = _with_halves(_digit_mentions(src), src)
    known = lang if lang in _LOOSE else None

    offered = _digit_mentions(out)
    if known:
        digits_at = [(m.start, m.end) for m in offered]
        offered += [m for m in _word_mentions(out, known)
                    if not any(a <= m.start < b for a, b in digits_at)]
        if known == "en":
            offered += [_Mention({1.5}, m.start(), m.start() + 2) for m in _AN_X_AND_A_HALF.finditer(out)]
        offered.sort(key=lambda m: m.start)
    if lang == "zh":
        offered = sorted(offered + _zh_mentions(out, offered), key=lambda m: m.start)
    _with_halves(offered, out)
    if _OFF.search(src):
        for m in offered:
            if m.off is not None:
                m.values = {float(m.off)}         # 20% off → 2 折 是译反了

    src_words = _with_halves([m for lang_words in ("en", "es") for m in _word_mentions(src, lang_words)
                              if not any(d.start <= m.start < d.end for d in needed)], src)
    explained = _explained_by(src, needed, src_words)
    have = [v for m in offered for v in m.values]
    everything = sorted(needed + src_words, key=lambda m: (m.start, -m.end))
    unknown = _OTHER_NUMBER_WORDS.search(src) is not None
    if _changed_kind(src, everything, out, offered):
        return True                       # 30 dólares → 30% off、25% → 25 pesos
    out_deals = _deals(out, offered)
    promised = _deals(src, everything + _cjk_deal_numbers(src))
    if _OFF.search(out):
        for share in _cjk_shares(src):
            if share != 50 and _same({share}, have) and not _same({100 - share}, have):
                return True               # 七折是 30% off，译成 70% off 就反了
    if promised and out_deals and not {d[0] for d in promised} & {d[0] for d in out_deals}:
        return True                       # 促销变了：1+1 → buy one get three free、dos por uno → buy two get one free
    if not needed:
        if promised and out_deals:
            return False
        if lang == "zh" and (_zh_other_date(src, out) or not _DISCOUNT.search(src) and not src_words
                             and any(m.off is not None for m in offered)):
            return True               # 原文既没有数也没说打折，译文里冒出「五折」
        # 原文一个数字都没有，只判三种：写成单词的数不见了、又冒出一个别的数（quinientos → 5,000、三点 → two）；
        # 凭空冒出来的百分比、价钱（Está en rebaja → 70% off）
        lengths = [(m, _minutes(m, src)) for m in src_words]
        told = [(m, _minutes(m, out)) for m in offered]
        extra = [m for m in _extra_numbers(offered, explained, src) if m.digits != "clock"
                 and not any(_same_time(t, span) for o, t in told if o is m for _w, span in lengths)]
        spoken = [m.values for m, span in lengths if not any(_same_time(span, t) for _o, t in told)] + [{float(_cjk_number(run))} for run in _CJK_RUN.findall(src)]
        if re.search(r"(?<!media )(?<!medias )\bdocenas?\b|(?<!half a )\bdozen\b", src):
            spoken.append({12.0})
        if (not unknown and any(max(v) >= 2 and not _same(v, have) for v in spoken)
                and any(m.digits or max(m.values) >= 2 for m in extra) and not _TIME.search(out)):
            return True
        return not unknown and any(m.digits and (_is_percent(out, m) and not re.search(r"cient|percent|折|割|할|成", src)  # i18n: data
                                                 and not (lang == "zh" and _same(m.values, (100,)))     # 💯 → 100%
                                                 or _is_money(out, m)) for m in extra)

    # 电话、单号重新分组：所有数字连起来一位不差
    in_src, in_out = re.sub(r"\D", "", src), re.sub(r"\D", "", out)
    if len(in_src) >= 7 and in_src == in_out:
        return False

    out_words = set(_WORD.findall(out))
    joined_out = [(a, b, _joined(a, b, out)) for a, b in zip(offered, offered[1:])]
    if lang == "zh":
        # 99块9 是 99.9，不是 99.09；一米六是 1.6
        joined_out += [(a, b, {v + w / 10.0 for v in a.values for w in b.values if 0 < w < 10})
                       for a, b in zip(offered, offered[1:]) if re.match(r"^\s?(?:块钱|块|塊|元|米)\s?$", out[a.end:b.start])]  # i18n: data
    out_clock = _CLOCK_WORD.search(out) is not None or lang == "zh" and _ZH_CLOCK.search(out) is not None
    # 1,500 可以读成 1.5，但 $1.50 不是它：两位小数的是钱
    have_long = [v for m in offered if not re.match(r"^\d+[.,]\d\d$", m.digits) for v in m.values]
    out_minutes = [(m, _minutes(m, out)) for m in offered]
    bare_minutes = [size for pattern, size in _BARE_DURATIONS.get(known, ()) if pattern.search(out)]
    if 10080 in bare_minutes:
        bare_minutes.append(10080 + 1440)
    in_deals = []
    for deal, a, b in promised:
        for other, c, d in out_deals:
            if other == deal:
                in_deals += [a, b]
                explained += list(c.values | d.values)

    apart = []
    for a, b in zip(needed, needed[1:]):          # 1 hora y 30 minutos → 90分钟、1.5小时
        span = _joined_minutes(a, b, src)
        told = [o for o, others in out_minutes if _same_time(span, others)]
        if told and not (_same(a.values, have) and _same(b.values, have)):
            apart += [a, b]
            explained += [v for o in told for v in o.values]
    if lang == "zh":
        pieces, whole = _zh_written_apart(needed, src, offered)
        apart += pieces
        explained += [v for o in whole for v in o.values]
        for pair, hour, minute in _said_minus(src, needed):
            if _same({hour}, have) and _same({minute}, have):
                apart += pair
                explained += [hour, minute]
        if _zh_other_date(src, out) or _zh_other_length(src, out, needed, offered):
            return True

    missing, heights = [], []
    for i, m in enumerate(needed):
        values = set(m.values)
        if m.off is not None and _OFF.search(out):
            values = {float(m.off)}       # 说的是「减多少」：8 折只能是 20% off，80% off 就译反了
        if len(values) > 1 and re.match(r"^\d+[.,]\d{3}$", m.digits) \
                and (_MONEY_AFTER.match(src[m.end:]) or re.search(r"[$€£¥₩]\s?$", src[:m.start])):
            values = {max(values)}        # 2.000 pesos 是两千，不是 2.000
        if m.digits == "clock" or (out_clock and _is_clock(m, src)):
            values |= {v - 12 for v in m.values if 12 < v < 24} | {12.0 for v in m.values if v == 0}
            values |= {v + 12 for v in m.values if m.digits == "clock" and 0 < v < 12}
        if _is_pm(m, src):
            values |= {v + 12 for v in m.values if 0 < v < 12}
        if lang == "zh" and _is_percent(src, m):
            values |= {v / 100.0 for v in m.values}                 # 25% → 四分之一
        if lang == "zh" and any(v % 1000 == 0 for n in needed for v in n.values if v):
            values |= {v * 1000 for v in m.values if v < 1000}      # vamos por 500 mil likes, que llegue a 700
        if lang == "zh" and re.search(r"\bano\b|\bnaci|\byear|\bborn\b|'s\b|\d0s\b", src):
            values |= {v % 100 for v in m.values if 1900 <= v < 2100} | {v + 1900 for v in m.values if 30 <= v < 100}
        explained.extend(values)
        if any(m is d for d in in_deals + apart):
            continue
        if _same(values, have_long if len(m.values) > 1 and re.match(r"^\d+[.,]\d{3}$", m.digits) else have):
            continue
        hit = next(((a, b) for a, b, vals in joined_out if _same(values, vals)), None)
        if hit:
            explained.extend(hit[0].values | hit[1].values)
            continue
        # 原文自己是拆开写的：35 con 50 → 35.50、mil 500 → 1500
        near = set()
        if i + 1 < len(needed):
            near |= _joined(m, needed[i + 1], src)
        if i:
            near |= _joined(needed[i - 1], m, src)
        if lang == "zh" and i and re.match(r"^ y $", src[needed[i - 1].end:m.start]) and max(values) < 10:
            near |= {v + x / 10.0 for v in needed[i - 1].values for x in m.values}      # 52 y 8 → 52块8毛
        tall = _metres(needed[i - 1] if i else None, m, src)
        hit = next(((a, b) for a, b, vals in joined_out if b.end - b.start == 1 and _same(tall, vals)), None)
        if hit:                                    # 1 metro 60 → 一米六（一米六五 不是）
            heights += hit                         # 只算这两处：一米六，有六个抽屉 的后一个六还要解释
            continue
        near |= tall
        for w in src_words:
            if w.end <= m.start and not src[w.end:m.start].strip():
                near |= {v + x for v in w.values for x in m.values if v >= 1000 and v % 1000 == 0 and x < 1000}
        if near and _same(near, have):
            explained.extend(near)
            continue
        # 15 días → two weeks、30 minutos → half an hour
        span = _minutes(m, src)
        if span:
            told = next((o for o, others in out_minutes if _same_time(span, others)), None)
            if told is not None or _same_time(span, bare_minutes):
                explained.extend(told.values if told is not None else ())
                continue
        if m.digits == "fraction" and _fraction_kept(m, src, have, out_words, known):
            parts = [float(x) for x in re.findall(r"\d+", src[m.start:m.end])]
            explained.extend(parts)
            continue
        if len(m.digits) >= 7 and m.digits.isdigit() and m.digits in in_out:
            continue
        month_after = re.match(r"\s?(?:月|월)", src[m.end:])  # i18n: data
        if month_after and known and _same(values, [float(v) for w, v in _MONTHS[known].items() if w in out_words]):
            continue
        if known and values & {25.0} and re.match(r"\s?(?:%|por ?ciento|percent)", src[m.end:]) \
                and out_words & {"quarter", "cuarto", "cuarta"}:
            continue
        if known and values & {6.0} and re.search(r"\bhalf (?:a )?dozen\b|\bmedia docena\b", out):
            continue
        if known and values & {100.0} and re.match(r"\s?%", src[m.end:]) and out_words & _WHOLE[known]:
            continue
        if i and _POINT.match(src[needed[i - 1].end:m.start]) and 10 <= max(values) < 100 \
                and not _PERCENT_AFTER.match(src[m.end:]) and _same(needed[i - 1].values, have):
            return True                   # 62 con 90 → 62：零头没了
        missing.append(values)

    extra = _extra_numbers([o for o in offered if not any(o is h for h in heights)], explained, src)
    if lang == "zh" and missing and not re.search(r"\b(?:una?|one|an?|1) (?:dolar|peso|euro|dollar|buck)", src) \
            and not any(1 in m.values for m in needed):
        extra += [m for m in offered if m.digits == "1" and _is_money(out, m)]     # por un kit de 10 dólares → 1美元
    if not missing and lang == "zh":
        # 原文的数都在：只管凭空多出来的价钱和折扣。360度、8合1、10月23日这类多写的数很常见，不管
        return not unknown and any(m.off is not None or _is_money(out, m)
                                   or _is_percent(out, m) and not _same(m.values, (100,)) for m in extra)
    if not missing:
        # 原文的数都在：只看译文用数字多写出来的
        return any(m.digits for m in extra) and not unknown
    if lang == "zh":
        missing = [values for values in missing
                   if not any(_same(values, {float(v)}) and p.search(out) for p, v in _ZH_WORDS)]
        if not missing:
            return False
    if extra:
        return True
    # 漏了一个，又把别的数多说了一遍：Antes 500, ahora 300 → was 500, now 500
    for m in offered:
        if m.digits and max(m.values) > 1:
            told = sum(1 for o in offered if _same(o.values, m.values))
            if told > max(1, sum(1 for o in everything if _same(o.values, m.values))):
                return True
    if known:
        loose = {float(v) for w, v in _LOOSE[known].items() if w in out_words}
        if any(w in out_words for w in _HALF[known]):
            loose |= {float(v) for v in _HALF_VALUES}
        missing = [values for values in missing if not _same(values, loose)]
        return len(missing) == len(needed)
    return False
