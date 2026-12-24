"""译文里的数字和原文对不对得上（translator.looks_fabricated 用）。

按数值比，不按写法比。先把两边写法不同的数改成一样的（9块9 → 9.9元、七点差一刻 → 6:45），再各自认出每个数
可能的值，带单位的折成分钟、厘米、克、毫升。认得的写法：数字连同千分位、小数和万 / mil / พัน 这类单位；英语、西语、
葡语的数词；汉字数；几折、几个半、几点几分、买几送几、日期、电话号码。

判成「对不上」的：

  * 原文的数译文里没有，译文又多出一个原文没有的（35 → 53），或者把另一个数说了两遍；
  * 原文的数都在，译文又多写了一个（350 → 350 and you get 40% off）。译成中文时只管多出来的价钱和折扣
    （「360 度」「8 合 1」这类多写的数很常见），和原文说成单词、译文里换成了别的那个数；
  * 数没变，意思变了：钱说成百分比，减 30% 说成三折，6 个月说成 6 年，买一送一说成买二送一；
  * 一个半只剩一个，62.90 只剩 62；
  * 译成英语、西语时，原文的数一个都不在了；
  * 原文没有数，译文里冒出价钱或百分比。

拿不准的一律放过：1.500 不知道是一千五还是一点五；原文里有这里认不出的数字词（deux、두、двадцать）时，多出来的数
多半就是它。译文漏了一个数、又没多出别的，也不判，意译时常见。两个数对调（原价和现价）看不出来。
tests/test_unseen_pairs.py 里留着例子。
"""
import re
import unicodedata

# 数字后面跟着的单位：值 = 数字 × 倍数。只收「主播语言」菜单里那些语言的常见写法
# 别的语言的（法、德、印尼、越、俄、阿）：跟在数字后面认得，单独说出来只知道那里有个数
_FOREIGN_SCALES = {
    "mille": 1000, "millionen": 10 ** 6, "tausend": 1000, "ratus": 100, "ribu": 1000, "ribuan": 1000, "rb": 1000,
    "juta": 10 ** 6, "jutaan": 10 ** 6, "jt": 10 ** 6, "tram": 100, "nghin": 1000, "ngan": 1000, "trieu": 10 ** 6,
    "тысяч": 1000, "тысячи": 1000, "тысяча": 1000, "тыс": 1000, "миллион": 10 ** 6, "миллиона": 10 ** 6,
    "миллионов": 10 ** 6, "млн": 10 ** 6, "الف": 1000, "الاف": 1000, "مليون": 10 ** 6, "ملايين": 10 ** 6,
}
_SCALES = {
    "hundred": 100, "thousand": 1000, "thousands": 1000, "k": 1000, "million": 10 ** 6, "millions": 10 ** 6,
    "billion": 10 ** 9, "bn": 10 ** 9, "mil": 1000, "millon": 10 ** 6, "millones": 10 ** 6, "milhao": 10 ** 6,
    "milhoes": 10 ** 6, **_FOREIGN_SCALES,
}
# 也可能是别的意思的，两种都留着：1.5M de seguidores 是一百五十万，5 m de tela 是五米；20 lucas、two grand 是几千
_MAYBE_SCALES = {"m": 10 ** 6, "tr": 10 ** 6, "к": 1000, "luca": 1000, "lucas": 1000, "grand": 1000}
_CARATS = {8, 9, 10, 14, 18, 21, 22, 24}      # 14k 可能是 14K 金
_DOZEN = {"docena", "docenas", "dozen", "dozens", "duzia", "duzias", "douzaine", "douzaines", "dutzend"}
_CJK_UNITS = {"十": 10, "百": 100, "千": 1000, "万": 10 ** 4, "萬": 10 ** 4, "億": 10 ** 8, "亿": 10 ** 8,  # i18n: data
              "십": 10, "백": 100, "천": 1000, "만": 10 ** 4, "억": 10 ** 8}
# 数字后面一段一段加起来的单位：3万5千、2ร้อย99
_STACKED = {**_CJK_UNITS, "ร้อย": 100, "พัน": 1000, "หมื่น": 10 ** 4, "แสน": 10 ** 5, "ล้าน": 10 ** 6}
_CJK_DIGITS = {"〇": 0, "零": 0, "一": 1, "二": 2, "两": 2, "兩": 2, "三": 3, "四": 4, "五": 5, "六": 6,  # i18n: data
               "七": 7, "八": 8, "九": 9}  # i18n: data

_EN_UNITS = {"zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
             "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
             "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19,
             "eleventh": 11, "twelfth": 12, "thirteenth": 13, "fourteenth": 14, "fifteenth": 15,
             "sixteenth": 16, "seventeenth": 17, "eighteenth": 18, "nineteenth": 19, "twentieth": 20,
             "thirtieth": 30}
_EN_ORDINALS = {"first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6, "seventh": 7, "eighth": 8,
                "ninth": 9}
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
# 葡语有一半的数词和西语同形（cinco、mil），只认西语那几个会把 trinta e cinco 读成 5
_PT_UNITS = {"zero": 0, "um": 1, "uma": 1, "dois": 2, "duas": 2, "tres": 3, "quatro": 4, "cinco": 5, "seis": 6,
             "sete": 7, "oito": 8, "nove": 9, "dez": 10, "onze": 11, "doze": 12, "treze": 13, "catorze": 14,
             "quatorze": 14, "quinze": 15, "dezesseis": 16, "dezasseis": 16, "dezessete": 17, "dezassete": 17,
             "dezoito": 18, "dezenove": 19, "dezanove": 19}
_PT_TENS = {"vinte": 20, "trinta": 30, "quarenta": 40, "cinquenta": 50, "sessenta": 60, "setenta": 70,
            "oitenta": 80, "noventa": 90}
_PT_HUNDREDS = {"cem": 100, "cento": 100, **{stem + end: n * 100 for n, stem in enumerate(
    ("duzent", "trezent", "quatrocent", "quinhent", "seiscent", "setecent", "oitocent", "novecent"), 2)
    for end in ("os", "as")}}
# 语言 → (个位和十几, 几十, 几百, 千以上, 连接词)
_NUMBER_WORDS = {
    "en": (_EN_UNITS, _EN_TENS, {}, {"thousand": 1000, "million": 10 ** 6, "billion": 10 ** 9}, "and"),
    "es": (_ES_UNITS, _ES_TENS, _ES_HUNDREDS, {"mil": 1000, "millon": 10 ** 6, "millones": 10 ** 6}, "y"),
    "pt": (_PT_UNITS, _PT_TENS, _PT_HUNDREDS, {"mil": 1000, "milhao": 10 ** 6, "milhoes": 10 ** 6}, "e"),
}

# 百分之几。后面接着数的是一百多，不是百分比：西语 dos por ciento veinte 是两件 120，葡语 duas por cento e nove 是两件 109。
# 西语只看 10 以上、后面不是时间和件数的（50 por ciento dos días、40 por ciento veinte minutos 是百分比），
# 葡语不看 um（vinte por cento e um brinde 是八折加一件赠品）
_POR_CIENTO = (r"por\s?cien(?!to (?:" + "|".join([w for w, v in _ES_UNITS.items() if v >= 10] + list(_ES_TENS))
               + r")\b(?!(?: y \w+)? (?:segund|minut|hor|dia|seman|pieza|caja)))|"
               r"por cento(?! e (?:" + "|".join([w for w, v in _PT_UNITS.items() if v > 1] + list(_PT_TENS)) + r")\b)")

# 能代替某个数、但自己不算「多出来的数」的词：序数、both、half、月份……只在译文里没有多出别的数时才认
_LOOSE = {
    "en": {"a": 1, "an": 1, "none": 0, "no": 0, "zero": 0, "free": 0, "each": 1, "every": 1, "per": 1, "single": 1, "first": 1, "once": 1, "another": 1, "both": 2, "pair": 2, "couple": 2,
           "twice": 2, "double": 2, "second": 2, "triple": 3, "third": 3, "fourth": 4, "fifth": 5,
           "sixth": 6, "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10, "dozen": 12, "noon": 12,
           "midnight": 12, "twenties": 20, "thirties": 30, "forties": 40, "fifties": 50, "sixties": 60,
           "seventies": 70, "eighties": 80, "nineties": 90},
    "es": {"nada": 0, "ningun": 0, "ninguna": 0, "ninguno": 0, "sin": 0, "gratis": 0, "cada": 1, "primer": 1, "primero": 1, "primera": 1, "par": 2, "ambos": 2, "ambas": 2, "doble": 2, "segundo": 2,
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
_HALF = {"en": ("half",), "es": ("medio", "media", "mitad"), "pt": ("meio", "meia", "metade")}
_HALF_VALUES = (0.5, 50)
# 分母写成单词：1/3 → a third
_PARTS = {"en": {2: ("half", "halves"), 3: ("third", "thirds"), 4: ("quarter", "quarters", "fourth", "fourths"),
                 5: ("fifth", "fifths"), 8: ("eighth", "eighths"), 10: ("tenth", "tenths")},
          "es": {2: ("medio", "media", "mitad"), 3: ("tercio", "tercios", "tercera"),
                 4: ("cuarto", "cuartos", "cuarta"), 5: ("quinto", "quintos", "quinta"),
                 8: ("octavo", "octavos"), 10: ("decimo", "decimos")}}

# 原文里这里认不出的数字词（法、德、意、印尼、越、俄、阿、日、韩、泰，和西语的约数）。认得出来的数先抹掉再找它们。
# 找到了就不判「译文多写了一个数」：多出来的那个多半就是它。漏认几个词会把译对的价钱标错，认错几个只是少判
_FOREIGN_WORDS = re.compile(
    r"\b(?:deux|trois|quatre|cinq|sept|huit|neuf|dix|douze|treize|seize|vingts?|"  # i18n: data
    r"trente|quarante|cinquante|soixante|cent|moitie|"
    r"zwei|drei|vier|funf|sechs|sieben|acht|neun|zehn|elf|zwolf|\w+zehn|\w+zig|\w*drei(?:ss|ß)ig|\w*hundert|\w*tausend|"
    r"halb\w*|halfte|due|quattro|cinque|(?<!nao )(?<!eu )(?<!ja )sei(?! (?:que|se|la|quanto|quando|onde|como|qual|nao|o)\b)|otto|dieci|venti|trenta|quaranta|cinquanta|sessanta|settanta|ottanta|novanta|meta(?= prezzo)|dua|tiga|empat|lima|enam|tujuh|delapan|"
    r"sembilan|sepuluh|puluh|belas|se(?:ratus|ribu|juta|tengah)|hai|bon|sau|bay|tam|chin|muoi|nua|" + "|".join(_FOREIGN_SCALES) + r")\b")
_OTHER_NUMBER_WORDS = re.compile(
    r"\b(?:\w+(?:entita|eintita|entitantos|entinha|intinha)|veintitantos|y pico)\b|"  # i18n: data
    r"\b(?:два|две|три|четыре|пять|шесть|семь|восемь|девять|десят\w*|\w+надцат\w*|двадцать|тридцать|сорок|"
    r"\w+десят|девяносто|сто|двести|триста|четыреста|\w+сот|тысяч\w*|миллион\w*|полтор\w*|половин\w*|полцены)\b|"
    r"\b(?:iki|uc|dort|bes|alt[ıi]|yedi|sekiz|dokuz|yirmi|otuz|k[ıi]rk|elli|altm[ıi]s|yetmis|seksen|doksan|yuz)\b|"
    r"اثن|ثلاث|اربع|خمس|ستة|ستين|سبع|ثمان|تسع|عشر|مية|ماية|نصف|\bالف\b|مليون|"      # مئة 的 ئ 归一成 ي
    r"ひと|ふた|みっ|よっ|いつ|むっ|なな|やっ|とお|"
    r"하나|한\s|두\s|둘|세\s|셋|네\s|넷|다섯|여섯|일곱|여덟|아홉|열|스물|서른|마흔|쉰|[이삼사오육칠팔구]십|[이삼사오육칠팔구]?[백천만]|"
    r"สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ร้อย|พัน(?!ธ)|หมื่น|แสน|ล้าน|ครึ่ง")
# 英语、西语原文里碰巧同形的（due today、lima de uñas）不算。用没去重音的原文查：越南语的 thế 归一以后也是 the
_ENGLISH = re.compile(r"\b(?:the|is|it's|are|you|we|this|these|they|have|has|only|each)\b", re.I)
_SPANISH = re.compile(r"\b(?:el|los|las|está|están|cuesta|hoy|muy)\b", re.I)

# 计量单位：数字后面跟着的折成分钟、厘米、克、毫升。15 días 和 two weeks、10 kilos 和 20斤、1.65 和 165 厘米是同一个量
_UNITS = [(kind, size, re.compile(r"^[\s-]?(?:(?:" + latin + r")\b|" + dense + r")")) for kind, size, latin, dense in (
    ("time", 1 / 60.0, r"segundos?|segundi(?:t|nh)os?|seconds?|secs?", "秒钟|秒鐘|秒|초|วินาที"),  # i18n: data
    ("time", 1, r"min|mins|minutos?|minuti(?:t|nh)os?|minutes?|minuten|minuti|menit|phut|минут\w*", "分钟|分鐘|分間|分|분|นาที|دقيقة|دقائق"),  # i18n: data
    ("time", 60, r"h|hs|hrs?|horas?|hor(?:it|inh)as?|hours?|heures?|stunden?|jam|gio|tieng|час\w*", "[个個]?(?:小时|小時|钟头|鐘頭)|時間|시간|ชั่วโมง|ساعة|ساعات"),  # i18n: data
    ("time", 1440, r"dias?|days?|jours?|tagen?|tag|giorni|hari|ngay|дн\w+|день", "天|日間|日|일|วัน|يوم|ايام"),  # i18n: data
    ("time", 10080, r"semanas?|weeks?|semaines?|wochen?|minggu|tuan|недел\w+", "周(?![年边邊])|週(?!年)|[个個]?(?:星期|礼拜|禮拜)|주|สัปดาห์|اسبوع|اسابيع"),  # i18n: data
    ("time", 43200, r"mes|meses|months?|mois|monate?n?|mesi|bulan|thang(?! \d)|месяц\w*", "个月|個月|か月|ヶ月|カ月|개월|เดือน|شهر|اشهر"),  # i18n: data
    ("time", 518400, r"anos?|years?|ans|annees?|jahre?n?|anni|tahun|год\w*|лет", "年|년|ปี|سنة|سنوات"),  # i18n: data
    ("length", 0.1, r"mm|milimetros?|millimet(?:er|re)s?", "毫米|ミリ(?!グ|リ)"),  # i18n: data
    ("length", 1, r"cms?|centimetros?|centimet(?:er|re)s?|zentimeter|см", "厘米|公分|センチ|센티"),  # i18n: data
    ("length", 100, r"m|mts?|metros?|met(?:er|re)s?|метр\w*", "米(?![饭飯粉线線酒色白])|メートル|미터|เมตร"),  # i18n: data
    ("length", 2.54, r"inch(?:es)?|pulgadas?|polegadas?|zoll", "英寸|英吋|インチ|인치"),  # i18n: data
    ("length", 30.48, r"feet|foot|ft|pies?", "英尺|英呎|フィート|'(?=\\d)"),  # i18n: data
    ("weight", 0.001, r"mg|miligramos?|milligram(?:s|mes?|m)?", "毫克|ミリグラム|밀리그램"),  # i18n: data
    ("weight", 1, r"g|grs?|gramos?|grams?|gramas?|grammes?|gramm|грам\w*", "克(?!拉|朗|罗|羅)|グラム|그램|กรัม"),  # i18n: data
    ("weight", 50, "liang", "両"),                 # 六两的两，_tidy 里换成了「両」
    ("weight", 500, "pfund", "市?斤"),  # i18n: data
    ("weight", 1000, r"kilos?|kilitos?|kgs?|kilogram(?:os?|s|m)?|quil(?:inh)?os?|ky|кг|кило\w*", "公斤|千克|キロ(?!メ)|[킬키]로(?!미)|กิโล|กก"),  # i18n: data
    ("weight", 453.6, r"lbs?|pounds?|libras?", "磅|ポンド|파운드"),  # i18n: data
    ("weight", 28.35, r"oz|ounces?|onzas?", "盎司|オンス|온스"),  # i18n: data
    ("volume", 29.57, r"oz|ounces?|onzas?", "盎司|オンス|온스"),  # i18n: data
    ("volume", 1, r"ml|mililitros?|millilit(?:er|re)s?", "毫升|ミリ(?!グ|メ)|밀리리터"),  # i18n: data
    ("volume", 1000, r"l|lts?|litros?|lit(?:er|re)s?|lit|литр\w*", "公?升(?![级級])|リットル|리터|ลิตร"),  # i18n: data
)]
_ENGLISH_SIZES = {2.54, 30.48, 453.6, 28.35, 29.57}
_HALF_THEN_UNIT = re.compile(r"^\s?([个個])\s?半|^ and a half(?= )")      # 一个半小时、two and a half inches  # i18n: data
_THEN_THE_REST = re.compile(r"^ ?(?:(?:y|e|and|con|et|und|,) )?$")                       # 1 hora y 30 minutos
# 零头没带单位时，后面到此为止才算：2 metros 50 pesos、5 metros con 20% 的后一个数是另一回事
_REST_ENDS = re.compile(r"^ ?(?:de (?:alto|altura|ancho|largo|estatura|fondo|comprimento|largura)\b|(?:y|e|and|tall)\b|"
                        r"(?:a|hasta) (?:\d+|un) ?(?:metros?|m)\b|[,;:!?)\"]|\.(?!\d)|$)")
# 报身高的话里省了单位：mido 1.65、身高165
_HEIGHT_BEFORE = re.compile(r"(?:\bmid[oe]|\b(?:altura|estatura)|\btinggi(?: \w+)?|\bcao|身高|身長|키가?|สูง)[\s:]?(?:(?:de|es|como|unos) |[是为為約约は]\s?)?$")  # i18n: data
_FEET_BEFORE = re.compile(r"\b(?:i'm|i am|he's|she's|you're) (?:like |about |only )?$")          # I'm five six
_WEIGHT_BEFORE = re.compile(r"(?:\bpeso|\bberat(?: \w+)?|\bnang|หนัก|몸무게|체중)[\s:]?$")
_HEIGHT_AFTER = re.compile(r"^ de (?:alto|altura|estatura)\b")
# 没写数字的量：half an hour、medio litro、tres cuartos de hora、半斤；a week（只在译文里找）
_PARTS_OF_UNIT = [(re.compile(pattern), share) for pattern, share in (
    (r"\b(?:half(?: an?)?|medi[oa]|mei[oa])(?= )|半(?=[个個]?[^\W\d_])", 0.5),  # i18n: data
    (r"(?<!tres )\bcuarto de(?= )|(?<!three )\bquarter(?: of an?)?(?= )", 0.25),
    (r"\btres cuartos de(?= )|\bthree quarters? of an?(?= )", 0.75))]
_BARE_DURATIONS = {
    "en": [(re.compile(r"\b(?:an?|one|per|every|each|the|this|next|whole|full)[ -]?(?:\w+ )?" + word + r"\b(?! and a half)"), size)
           for word, size in (("hour", 60), ("day", 1440), ("week", 10080), ("month", 43200), ("year", 518400))]
    + [(re.compile(r"\bfortnight\b"), 2 * 10080)],
    "es": [(re.compile(r"\bquincena\b"), 2 * 10080)],
}

_NUMBER = re.compile(r"\d+(?:[.,]\d+)*")
_TIME = re.compile(r"(?<!\d)(\d{1,2}):([0-5]\d)(?!\d)")
_FRACTION = re.compile(r"(?<![\d/])(\d{1,2})\s?[/⁄]\s?(\d{1,2})(?![\d/])")
# 3x2 = 买 2 送 1：译文写成 Buy 2, get 1 free 时，那个 1 不是多出来的
_SPACED = re.compile(r"(?<![\d.,])\d{1,3}(?: \d{3}){2,}(?![\d.,]| \d)|"
                     r"(?<![\d.,])\d{1,3}(?: \d{3})+(?:[.,]\d{1,2})?(?![\d.,]*\d)(?=\s?(?:€|\$|£|euros?|pesos?|руб|reais|zl|kr|chf|"
                     r"franken|francs?|dolares|dollars?|円|원|元))")      # i18n: data
_DEAL = re.compile(r"(?<!\d)(\d{1,2})\s?[x×]\s?(\d{1,2})(?!\d)")
_FRACTION_JA = re.compile(r"(\d{1,2})分の(\d{1,2})")  # i18n: data
_AFTER = re.compile(r"[\s-]?([^\W\d_]+)", re.UNICODE)
_STACKED_UNIT = "(?:" + "|".join(_STACKED) + ")(?!ธ)"             # พันธุ์（品种）不是一千
_CJK_UNIT_AFTER = re.compile(r"\s?[多来來余餘几幾]?((?:" + _STACKED_UNIT + ")+)")  # i18n: data
_NEXT_PART = re.compile(r"\s?(\d{1,3}(?:,\d{3})+(?!\d)|\d+)")           # 3만 9,900 的后一段
_CJK_RUN = re.compile(r"[〇零一二两兩三四五六七八九十百千万萬億亿]+")  # i18n: data
_WORD = re.compile(r"[^\W\d_]+", re.UNICODE)
_CLOCK_WORD = re.compile(r"\bmidnight\b|\bnoon\b|\bmedianoche\b|\bmediodia\b|\b[ap]\.?\s?m\b|o'?clock|\btarde\b|\bnoche\b|\bmanana\b|\bmadrugada\b|"
                         r"\bevening\b|\bafternoon\b|\b(?:to)?night\b|\bmorning\b")
# 这个数是不是钟点：a las 20、20h、20 Uhr、20時。「15 piezas esta noche」的 15 不是
_CLOCK_BEFORE = re.compile(r"(?:\b(?:a|hasta|desde|sobre|son|(?:partir|antes|despues) de) las?|\bat|\bum|\bas|\ba|\balle|\bpukul|\bjam|\bluc)\s*$")
_CLOCK_AFTER = re.compile(r"^\s?(?:(?:h|hs|hrs?|uhr|gio|o'clock)\b|時|时|点|點|시(?!간))")  # i18n: data
_THINGS = (r"piezas?|pza?s?|pcs|pieces?|unidades?|cajas?|frascos?|botes?|bolsas?|pares|personas?|people|"
           r"pecas?|caixas?|potes?|pacotes?|pessoas?")
_THINGS_AFTER = re.compile(r"^\s?(?:" + _THINGS + r")\b")               # hasta las 14 cajas 不是下午两点
_CLOCK_RANGE = re.compile(r"\b(?:de|entre) las? (\d{1,2})(?:[.:]\d\d)?(?: [^\d,.;]{1,25})? [ay] las? (\d{1,2})(?!\d)")   # entre las 9 y las 18
# 下午和晚上的钟点：8 de la noche、7 pm、晚上8点。加 12 是同一个时刻
_PM_AFTER = re.compile(r"^(?::\d\d)?\s?(?:h|hs|horas?)?\s?(?:y (?:media|cuarto)\s)?"
                       r"(?:p\.?\s?m\b|(?:de|da|en|por|a) la (?:tarde|noche)|da (?:tarde|noite)|du soir|"
                       r"de l'apres|(?:in the |this )(?:evening|afternoon)|at night|tonight|uhr abends|abends)")
_AM_AFTER = re.compile(r"^(?::\d\d)?\s?(?:a\.?\s?m\b|(?:de|por|en) la (?:manana|madrugada)|(?:in the |this )morning)")
_PM_BEFORE = re.compile(r"(?:晚上|今晚|傍晚|下午|夜|夕方|午後|오후|저녁|밤)\s?$")  # i18n: data
# 一个半：2 horas y media、two and a half、2个半、2時間半、两米半。「半价」不是
_UNIT_HALF = re.compile(r"^\s?(?:[个個年天分斤米升码碼块塊元磅寸尺杯克]|英[寸尺]|公[斤里升]|[个個]?(?:小时|小時)|時間|시간|개|미터|리터|킬로|ชั่วโมง|กิโล)\s?"  # i18n: data
                        r"(?:半(?![价價])|반(?!값)|ครึ่ง)")  # i18n: data
_HALF_AFTER = re.compile(r"^\s*(?:[^\W\d_]+\s+)?(?:y\s+medi[ao]|and\s+(?:a\s+)?half|e\s+mei[ao]|et\s+demie?|e\s+mezz[ao]|"
                         r"с\s+половиной|ruoi|setengah(?! harga)|و\s?نصف)\b|^\s?(?:半(?![价價])|반(?!값)|ครึ่ง)|" + _UNIT_HALF.pattern)  # i18n: data
# 「2 mil pesos y media docena」「2 mil y medio kilo」的一半是另一样东西
_HALF_OF_ELSE = re.compile(r"^\s+(?:(?:de\s+)?(?:docena|duzia|kilo|quilo|litro|metro|hora|libra|taza|xicara|cuchar\w*|colher|"
                           r"pastilla|tableta|mes|ano|dia|siglo|semana)|an?|of)\b")
_HALF_UNIT_AFTER = re.compile(r"^\s+(?:y\s+medio|and\s+a\s+half|e\s+meio|ruoi)\b")
# 没写「一」的一个半：hora y media、an hour and a half。认出来的数已经抹成空格，前面有空格的是「两小时半」
_ONE_AND_A_HALF = re.compile(r"(?<!  )(?:\ban?(?= [^\W\d_]+ and a half\b)|\b(?=(?:hora|metro|kilo|quilo|litro|ano|mes|semana) (?:y|e) me[di]i?[ao]\b))")
_OFF = re.compile(r"\boff\b|\b(?:save|ahorr\w+)(?: \w+){0,2} \d|\bdiscount|\bdes(?:cue|co)nto|\brebaj|(?:%|cient[oa]|cento) menos\b|\brabatt|\breduc|\bremise|скидк|\bdiskon|"
                  r"\bgiam\b|\bscont|ลด|خصم|할인|세일|引き|オフ|"  # i18n: data
                  r"\bbai?x?[jx]\w+ (?:el |un |o |uns )?[\w.,]+\s?(?:%|por ?cien|por cento)|"      # le bajo el 30%；baja al 70% 是付七成
                  r"(?:优惠|優惠|便宜|[减減省])[了掉]?\s?(?:百分之|[\d.]+\s?%)|(?:%|百分之[^\W\d_]+?)\s?的?(?:优惠|優惠|折扣)")  # i18n: data
# 两个数之间只隔着这些时，可以合成一个：35 con 50 = 35.50，2 mil 500 = 2500，1 500 = 1500
# 中间夹着币种也算：12 dólares con 75 centavos
_CURRENCY = (r"(?:(?:dolares|dolar|pesitos|pesos?|euros?|euritos?|dollars?|bucks?|reais|real|soles|usd|mxn|eur|baht|rupiah|"
             r"rublos?|rubles?|lira|руб\w*)(?!\w)|"
             r"[$€£¥₩₽₺฿]|đ(?!\w)|元|块|塊|円|원|บาท|バーツ|ドル|ユーロ|ペソ|ウォン|달러|페소|美元|欧元|比索)")  # i18n: data
_JOINER = re.compile(r"^\s*(?:" + _CURRENCY + r"\s*)?(?:con|com|y|and|point|punto|coma|comma|virgula|with|e|et|und)?\s*[$€£]?\s*$")
_MONEY_AFTER = re.compile(r"^\s?" + _CURRENCY)
# 促销的说法统一成（拿几件，付几件）：3x2、buy 2 get 1 free、lleva 3 y paga 2、买2送1、2+1
_BUY_BEFORE = re.compile(r"(?:\bbuy|\bbeli|\bmua|\bcompr\w*|\bpag\w+|\bpay(?: for)?|买|買|购|購)\W*$")  # i18n: data
_GET_BETWEEN = re.compile(r"\bget\b|\btake\b|\bl?lev\w+|\btang\b|\bgratis\b|\bregal\w+|送|贈|증정")  # i18n: data
_PAY_BETWEEN = re.compile(r"\bpag\w+|\bpay\b|\bprice of\b|\bprecio de\b|^\s*for\s*$|^\s*por\s*$|付")  # i18n: data
_FREE_AFTER = re.compile(r"\bfree\b|\bgratis\b|\bregalo\b|送|무료")  # i18n: data
_LONGEST_NUMBER = 30                 # 再长的一串数字不是数量，截短了比（全长转成浮点会溢出）


class _Mention:
    """文字里的一处数字。values 是它可能的几个值（1.500 既可能是 1500 也可能是 1.5）。"""

    __slots__ = ("values", "start", "end", "digits", "off", "scale", "half")

    def __init__(self, values, start, end, digits="", off=None, scale=1):
        self.off = off                # 折扣（8 折、2 割引）写成「减百分之几」时该是几
        self.scale = scale            # 后面带的单位：120 mil 是 1000
        self.half = set()             # 说的是「几个半」时，带上半的值
        self.values = {float(v) for v in values}
        self.start, self.end, self.digits = start, end, digits


def _fold(text):
    """全角转半角、去重音、转小写。逐字去重音后长度会变，所以后面的位置都是在这份文字上算的。"""
    # 2½ 直接规整会变成 21⁄2：先在中间加个空格
    text = re.sub(r"(\d)([\u00bc-\u00be\u2150-\u215e])", r"\1 \2", str(text or ""))
    # 阿拉伯文的千分号、小数点换成一样长的西文写法
    text = unicodedata.normalize("NFKC", text).replace("’", "'").replace("٬", ",").replace("٫", ".")
    text = re.sub(r"(?i)\b(\d{1,3})tr(\d)\b", r"\1.\2tr", text)          # 越南语弹幕 1tr5 = 1.5 triệu。9k9 不改：5K8 是型号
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
    for unit in re.findall(_STACKED_UNIT, units[:_LONGEST_NUMBER]):
        size *= _STACKED[unit]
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
    for m in _FRACTION_JA.finditer(text):
        if int(m.group(1)):
            taken.append(m.span())
            found.append(_Mention({int(m.group(2)) / int(m.group(1))}, m.start(), m.end(), "fraction"))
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
        end, off, scale = m.end(), None, 1
        unit = _CJK_UNIT_AFTER.match(text, end)
        if unit:
            # 3万5千、3만 9천、1万2000：一段一段加起来
            total, last = max(values) * _unit_size(unit.group(1)), _unit_size(unit.group(1))
            end, step, before, scale = unit.end(), 0, 0, last
            while True:
                more = _NEXT_PART.match(text, end)
                part = int(more.group(1).replace(",", "")) if more and len(more.group(1)) < 10 else last
                if part >= last:
                    break
                unit = _CJK_UNIT_AFTER.match(text, more.end())
                step = _unit_size(unit.group(1)) if unit else 1
                if part * step >= last:
                    break
                before = last
                total, last, end = total + part * step, step, (unit or more).end()
                if step == 1:
                    break
            values = {total}
            if step == 1 and before >= 100 and part < 10:
                # 1万2、3千8：省了最后一个单位，是 12000、3800
                values.add(total - part + part * before // 10)
        else:
            after = _AFTER.match(text, end)
            word = after.group(1) if after else ""
            word = re.sub(r"(?<=[a-z])[\u3400-\u9fff].*", "", word)          # 2k单、87.3k了
            scale = _SCALES.get(word, 1)
            if scale > 1:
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
            elif word[:1] in ("折", "割") and word[:2] != "折扣" and not re.match(r"\s?折[\d" + _ZH_DIGIT + "]", text[end:]):  # i18n: data
                # 8 折 = 80% = 减 20%；2 割引 = 减 20%
                share = max(values) * (10 if max(values) < 10 else 1)
                if word[0] == "折":  # i18n: data
                    off = 100 - share
                elif word[1:2] == "引":  # i18n: data
                    off = share
                values = values | {share, 100 - share}
        found.append(_Mention(values, m.start(), end, m.group(), off, scale))
        pos = max(pos, end)
    found.sort(key=lambda x: x.start)
    return found


def _word_mentions(text, lang):
    """写成单词的数（en / es / pt）。twenty-five、treinta y cinco、two thousand five hundred 合成一个；
    接不下去的另起一个（nineteen ninety-nine 是 19 和 99）。"""
    units, tens, hundreds, bigger, glue = _NUMBER_WORDS[lang]
    found = []
    state = None                      # [已定的部分, 这一节, 开始, 结束, 上一个词的大小]

    def close():
        nonlocal state
        if state is not None:
            # 译文卡在 hundred 上重复几百遍的，封了顶再转浮点
            rest = state[1] * 1000 if state[0] and state[0] % 10 ** 6 == 0 and 100 <= state[1] < 1000 else state[1]
            found.append(_Mention({min(state[0] + n, 10 ** _LONGEST_NUMBER) for n in (state[1], rest)}, state[2], state[3],   # un millón doscientos
                                  scale=bigger.get(_WORD.findall(text[state[2]:state[3]])[-1], 1)))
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
        if re.match(_POR_CIENTO, text[max(0, m.start() - 4):]) and w in ("ciento", "cento"):
            close()                       # noventa por ciento 里没有 100
            continue
        if w in units:
            value, size = units[w], (1 if units[w] < 10 else 10)
        elif lang == "en" and w in _EN_ORDINALS and state is not None and state[4] == 10 and (
                w != "second" or text[m.start() - 1] == "-"):
            value, size = _EN_ORDINALS[w], 1                    # the twenty-third
        elif w in tens:
            value, size = tens[w], 10
        elif w in hundreds:
            value, size = hundreds[w], 100
        elif lang == "en" and w == "hundred":
            if state is None:
                state = [0, 100, m.start(), m.end(), 100]
            else:
                state[1] = min((state[1] or 1) * 100, 10 ** _LONGEST_NUMBER)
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
    r"千万(?=[别不要记得注小])|(?<![一二两兩三四五六七八九])百八十|(?<![一二两兩三四五六七八九十])[万萬]一(?![十百千])|(?<![点點一二三四五])十分(?!之|钟|鐘)|百搭|百合|百货|百貨|千层|千層|三明治|三角|二手|二维码|四处|四周(?![内之后後到左就发發送])|"   # i18n: data
    r"四季|五官|五金|七夕|黑五|八卦|万能|萬能|万圣|萬聖|万事|萬事|乱七八糟|星期[一二三四五六]|周[一二三四五六]|礼拜[一二三四五六]|"
    r"一(?=[起样樣直定般些下旦切致边邊会會])|统一|第一次|"  # i18n: data
    r"(?<!十)(?<!午)(?<!凌晨)(?<!晚上)一[点點](?!钟|鐘|半|[一二三四五六七八九〇零]|\d)|一[点點](?=[都也儿兒])")  # 便宜一点；十一点、下午一点是钟点
_MEASURE = "(?!包[邮郵]|只[限要有剩能需是])[个個件瓶包盒条條支双雙斤片只隻袋套份米克人天号號张張组組罐箱]"  # i18n: data
_ANOTHER_THING = re.compile(r"^\s?(?:" + _MEASURE + r"|小时|小時|[天年周週次层層倍斤克寸码碼岁歲位种種款色档檔送合x×%~-]|公斤|星期|礼拜|禮拜)")  # i18n: data
_ZH_CLOCK = re.compile(r"[点點]|[上下中]午|晚|早|凌晨|半夜")  # i18n: data
_ZH_DIGIT = "〇零一二两兩三四五六七八九"  # i18n: data
_ZH_NUMBER = re.compile(
    r"(?:百分之)?(?:(?P<den>[" + _ZH_DIGIT + r"十百]+)分之)?(?P<int>[" + _ZH_DIGIT + r"十百千万萬億亿]+(?:[多來来余餘几幾][百千万萬億亿]+)?)"  # i18n: data
    r"(?:[点點](?P<dec>[" + _ZH_DIGIT + r"]+)(?![十百千万分刻]))?(?P<cut>\s?折(?![扣\d" + _ZH_DIGIT + "]))?")  # i18n: data
# 译文用这些字代替原文的数：(怎么写, 是几, 只有原文那个数是百分比时才认)。「3双」的双、「全部」的全不是原文的 2 和 100
_ZH_WORDS = [(re.compile(pattern), value, percent) for pattern, value, percent in (
    (r"(?<![\d二两兩三四五六七八九十百千万几幾多这這那每哪])[双雙]|(?<=[一成每])[对對]|[俩倆]", 2, False), (r"仨", 3, False),  # i18n: data
    (r"每|各(?!位)", 1, False), (r"一刻", 15, False), (r"三刻", 45, False), (r"[点點]半|半[个個]?(?:小时|小時|钟头|鐘頭)", 30, False),  # i18n: data
    (r"半打", 6, False), (r"(?<=[一每整论論按成])打(?![开開折電电扮算包])", 12, False), (r"半", 0.5, False), (r"半", 50, True),  # i18n: data
    (r"没有|沒有|免费|免費|零", 0, False), (r"都|全|纯|純|绝对|絕對|百分百|十足", 100, True))]  # i18n: data

def _zh_digits(run):
    return int("".join(str(_CJK_DIGITS[c]) for c in run))  # i18n: data


def _written_cjk(run):
    """九九 → 99，九十九 → 99。"""
    return _zh_digits(run) if all(c in _CJK_DIGITS for c in run) else _cjk_number(run)


def _zh_mentions(text, digits):
    """用汉字写的数：二十五、一千二、三点五、三分之一、百分之五十、八五折。digits 是已经认出来的数字，不重复认。"""
    taken = [(m.start, m.end) for m in digits] + [m.span() for m in _ZH_NOT_NUMBER.finditer(text)]
    found = []
    for m in _ZH_NUMBER.finditer(text):
        if any(a < m.end() and m.start() < b for a, b in taken):
            continue
        run, off = re.sub(r"[多來来余餘几幾]", "", m.group("int")), None  # i18n: data
        if max(len(run), len(m.group("dec") or "")) > _LONGEST_NUMBER:
            continue                       # 译文卡在一个字上重复，不是数
        values, plain = {_written_cjk(run)}, all(c in _CJK_DIGITS for c in run)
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
        found.append(_Mention(values, m.start() if m.group("den") else m.start("int"), m.end(), "", off))      # 百分之五十 从「五十」算起，前面才看得出是百分比  # i18n: data
    return found


_DISCOUNT = re.compile(_OFF.pattern + r"|desc|rebaj|ofert|promo|barat|especial|cupon|precio|mitad|medio|menos|gratis|sale\b|deal|half|"
                       r"metade|moitie|\bhalb|полцен|\bnua\b|cheap|liquid|remat|ahorr|di[sz]kon|potongan|remise|solde|折|割|半[額価额价]|반값|セール|%")  # i18n: data
_ZH_MONTH = re.compile(r"(\d{1,2}|十[一二]?|[一二三四五六七八九])月(?!份?内|子|饼)")  # i18n: data
_ZH_DAY = re.compile(r"月(\d{1,2}|[一二三四五六七八九十]{1,3})[日号號]")  # i18n: data
_ZH_WEEKDAY = re.compile(r"(?:周|星期|礼拜|週|禮拜)([一二三四五六日天])")  # i18n: data
_WEEKDAYS = {"lunes": "一", "martes": "二", "miercoles": "三", "jueves": "四", "viernes": "五", "sabado": "六",  # i18n: data
             "domingo": "日", "segunda-feira": "一", "terca-feira": "二", "quarta-feira": "三", "quinta-feira": "四",  # i18n: data
             "sexta-feira": "五", "monday": "一", "tuesday": "二", "wednesday": "三", "thursday": "四", "friday": "五",  # i18n: data
             "saturday": "六", "sunday": "日"}  # i18n: data


def _tidy(source, translated):
    """比之前先把写法理顺：中文逗号隔开的是两个数（9，9），「32 .30」是一个数，一刻是 15 分。"""
    source = re.sub(r"(?<=\d) \.(?=\d)", ".", str(source or ""))
    source = re.sub(r"(?i)\b(?:un mill[oó]n|mil) (?:de )?gracias\b", "gracias", source)      # 万分感谢
    source = re.sub(r"(?i)\bcouple (?:of )?(?=(?:hundred|thousand|million|grand)\b)", "two ", source)
    # 一位一位念号码时的 0 和 6：eight oh two three、três meia nove dois
    source = re.sub(r"(?i)\boh(?= (?:one|two|three|four|five|six|seven|eight|nine)\b)", "zero", source)
    source = re.sub(r"(?i)(?<!\be )\bmeia(?= (?:zero|um|dois|tr[eê]s|quatro|cinco|seis|sete|oito|nove)\b)", "seis", source)
    out = re.sub(r"(?<=\d)[，、](?=\d)", "， ", str(translated or ""))  # i18n: data
    out = re.sub(r"(\d+)\. (\d\d)(?!\d)", lambda m: "{}.{}".format(*m.groups())
                 if "{}.{}".format(*m.groups()) in source else m.group(), out)
    # 两万一个、两万三一条：后面的「一个」不是数的零头
    source, out = (re.sub(r"(?<=[百千万萬])(?=一(?:" + _MEASURE + r"|小时|小時|[位次晚场場]))|(?<=[百千万萬][二三四五六七八九])(?=[一两兩]"  # i18n: data
                          + _MEASURE + ")", " ", x) for x in (source, out))
    source, out = (re.sub(r"(?<=[\d" + _ZH_DIGIT + r"十])\s?[两兩](?![\d]|(?!一" + _MEASURE + ")[" + _ZH_DIGIT + r"十百千万萬下句口步]|(?!一)" + _ANOTHER_THING.pattern[1:] + ")", "両", x)
                   for x in (source, out))                                        # 六两、两斤四两  # i18n: data
    # 「一半」不是一个半；「没出一毛钱」「一分钱都不要」不是价钱
    source = re.sub(r"(?<![\d" + _ZH_DIGIT + r"十])一(?=半)", "", source)  # i18n: data
    source, out = (re.sub(r"(?<=[没沒])([^\s,，。!！?？]{0,6})一[毛分](?=[钱錢])|一[毛分](?=[钱錢][都也])",  # i18n: data
                          lambda m: m.group(1) or "", x) for x in (source, out))
    return tuple(re.sub(r"(?<=[点點])\s?([一三])刻", lambda m: "15分" if m.group(1) == "一" else "45分", x) for x in (source, out))  # i18n: data


_COUNT = r"(\d{1,2}|[a-z]+|[一二两兩三四五六七八九十]{1,3})"  # i18n: data
# 差几分几点：(几点在第几组, 几分在第几组)。英语的 ten to eight 前后都像钟点才算，ten to twelve dollars 是区间
_MINUTES_TO = [(re.compile(pattern), hour, minute) for pattern, hour, minute in (
    (r"(?<=\blas )" + _COUNT + " menos " + _COUNT + r"\b", 1, 2), (r"\b" + _COUNT + r" gio kem (\d{1,2}|[a-z]+(?: lam)?)\b", 1, 2),
    (r"\b(?:un )?" + _COUNT + r"(?: min(?:uto)?s?)? (?:para las?|pras?|para as) " + _COUNT + r"\b(?! prim| ult)", 2, 1),
    (r"\b(?:a )?(quarter) (?:to|of|till) " + _COUNT + r"\b", 2, 1), (r"\b" + _COUNT + r" minutes (?:to|till) " + _COUNT + r"\b", 2, 1),
    (r"(?<=\b(?:at|'s|by) )" + _COUNT + " to " + _COUNT + r"(?= ?(?:$|[.,;:!?]|tonight|tomorrow|sharp|in the|[ap]\.?m))", 2, 1),
    (r"(?:差|[还還]有)(15|一刻|" + _COUNT[1:-1] + r")\s?分?[钟鐘]?\s?[到就]*" + _COUNT + r"\s?[点點]", 2, 1),  # i18n: data
    (_COUNT + r"\s?[点點]\s?差\s?(15|一刻|" + _COUNT[1:-1] + r")\s?分?", 1, 2))]  # i18n: data
# 一边写了 9:30，另一边的「八点半」「las ocho y media」也写成冒号的再比
_HALF_PAST = re.compile(r"(?<=\blas )" + _COUNT + r" y media\b|(?<=\bas )" + _COUNT + r" e meia\b|" + _COUNT[:-1] + r")\s?[点點]半(?![个個]?[小钟鐘])")  # i18n: data
_MINUTES_PAST = re.compile(r"\b(?:a )?(half|quarter) (?:past|after) " + _COUNT + r"\b|(?<=\blas )" + _COUNT + r" y (cuarto)\b")


def _clock_words(text, other=""):
    """差几分几点、half past seven、las 6 y cuarto 改写成几点几分，两边都按 7:45、7:30 比。other 是另一边。"""
    def count(word):
        if word in ("cuarto", "quarter", "一刻"):  # i18n: data
            return 15
        if word.isdigit():
            return int(word)
        if word[0] in _CJK_DIGITS or word[0] in _CJK_UNITS:
            return _cjk_number(word)
        return next((table[word] for units, tens, *_rest in _NUMBER_WORDS.values() for table in (units, tens) if word in table), 0)

    for pattern, hour, minute in _MINUTES_TO:
        def swap(m, hour=hour, minute=minute):
            h, less = count(m.group(hour)), count(m.group(minute))
            return "{}:{}".format((h - 1) or 12, 60 - less) if 1 <= h <= 24 and less in (5, 10, 15, 20, 25) else m.group()
        text = pattern.sub(swap, text)

    def past(m):
        hour = count(m.group(2) or m.group(3))
        return "{}:{}".format(hour, 30 if m.group(1) == "half" else 15) if 1 <= hour <= 24 else m.group()
    text = _MINUTES_PAST.sub(past, text)

    def half(m):
        hour = count(m.group(1) or m.group(2) or m.group(3))
        # 另一边是 8:00 的不改：「半」丢了，后面另有一条管
        return "{}:30".format(hour) if 1 <= hour <= 24 and (hour % 12, 0) not in _times(other) else m.group()
    if _TIME.search(other):
        text = _HALF_PAST.sub(half, text)
    return re.sub(r"(?<=\d,)(?=\d{1,2}:\d)", " ", text)            # 价格7.30，七点半开始：别连成 7.30,7 一个数  # i18n: data


_ZH_WHOLE = r"(?<!\d)(?<!\d[.,])(?<![" + _ZH_DIGIT + r"十百千万萬亿億])(\d+|[" + _ZH_DIGIT + r"十百千]+)"  # i18n: data
_ZH_ONE = r"[\d" + _ZH_DIGIT + "]"
# 后面不是这些才算说完了：三块五块、5块3点、99块5分钟、五块三十
_ZH_ENDS = r"(?![\d十百千万萬.:]|(?!一" + _MEASURE + ")[" + _ZH_DIGIT + r"]|\s?[块塊元毛角米点點折時时号號月分直起样樣定般些下旦切致边邊会會])"  # i18n: data
_ZH_SPOKEN = re.compile(
    _ZH_WHOLE + r"\s?(?:([块塊元])\s?(?:[零〇]?(" + _ZH_ONE + r")\s?[毛角](?![巾衣])(?:\s?(" + _ZH_ONE + r")(?!\d)(?:分(?![钟鐘]))?)?|"  # i18n: data
    r"([零〇]?" + _ZH_ONE + "|" + _ZH_ONE + r"{2})(?:分(?![钟鐘]))?" + _ZH_ENDS + r")|(米)([零〇]?" + _ZH_ONE + "|" + _ZH_ONE + "{2})" + _ZH_ENDS + ")")  # i18n: data
_ZH_DIME = re.compile(r"(?<![\d.十块塊元" + _ZH_DIGIT + "])(" + _ZH_ONE + r")\s?[毛角](?![巾衣函形裤褲眼星色落度恋戀梅铁鐵区區绒絨线線])(?:(" + _ZH_ONE + r")(?!\s?" + _MEASURE + ")分?" + _ZH_ENDS + ")?")  # i18n: data


def _spoken_decimals(text, other):
    """中文口语里的小数写回小数：9块9毛9 → 9.99元、三十五块五 → 35.5元、一米六五 → 1.65米、五毛 → 0.5元。

    「9块9毛3件」的 3 是件数；「9块9毛9只限今天」的 9 是分。看另一边（other）有没有 9.99、9 con 99。"""
    def digits(run):
        return "".join(str(_CJK_DIGITS.get(c, c)) for c in run or "")  # i18n: data

    def swap(m):
        whole, unit, dime, cent, tail, metre, rest = m.groups()
        if len(whole) > _LONGEST_NUMBER:
            return m.group()
        number = str(int(whole) if whole.isdigit() else _written_cjk(whole))
        last = cent or tail or rest
        if tail and len(tail) == 1 and text[m.end() - 1] == "分":  # i18n: data
            last = tail = "0" + tail                                   # 5块5分
        counted = last and _ANOTHER_THING.match(text[m.end():]) and not re.search(
            r"(?<!\d)" + number + r"\D{1,20}" + digits(dime) + digits(last) + r"0?(?!\d)", other)
        if counted:
            return number + "." + digits(dime) + unit + last if cent else m.group()
        return number + "." + digits(dime) + digits(last) + (unit or metre)
    text = _ZH_SPOKEN.sub(swap, text)
    return _ZH_DIME.sub(lambda m: "0." + digits(m.group(1)) + digits(m.group(2)) + "元", text)  # i18n: data


def _zh_other_date(src, out, everything):
    """3 de marzo → 5月3日、jueves → 周二、15 de mayo → 五月五号：两边都写了月份（星期、几号），一个也对不上。"""
    named = {v for lang in ("en", "es") for w, v in _MONTHS[lang].items()
             if re.search(r"\b" + w + (r" \d" if w in ("may", "march") else r"\b"), src)}
    told = {int(x) if x.isdigit() else _cjk_number(x) for x in _ZH_MONTH.findall(out)}
    dates = {float(x) if x.isdigit() else float(_cjk_number(x)) for x in _ZH_DAY.findall(out)}
    values = {v for m in everything for v in m.values}
    if named and (told and not named & told or dates and values and not dates & values):
        return True
    days = {v for w, v in _WEEKDAYS.items() if re.search(r"\b" + w + r"s?\b", src)}
    shown = {x.replace("天", "日") for x in _ZH_WEEKDAY.findall(out)}  # i18n: data
    return bool(days and shown and not days & shown)


def _other_unit(src, out, everything, offered, here, there):
    """6 meses → 六年、55 kilos → 55斤：数没变，单位换了。hora y media → 半个小时：两边说的都是时长，一个也对不上。"""
    told = {amount for _used, _values, amounts in there for amount in amounts}
    for m in everything:
        if not m.digits and max(m.values) < 2:
            continue                       # un segundo → 等一分钟 多半是意译
        span = {amount for used, _values, amounts in here if any(m is x for x in used) for amount in amounts}
        twins = [_amounts(o, out) for o in offered if _same(o.values, m.values)]
        if span and twins and all(twins) and not _same_amount(span, told):
            return True
    # 一天以上的不比：新的一天、第二天、有一年多半不是时长
    def only(readings, kind):
        found = [(used, x) for used, _v, amounts in readings for x in amounts if x[0] == kind and (kind != "time" or 1 < x[1] < 1440)]
        return {x for _used, x in found} if len({used for used, _x in found if len(used) < 2}) == 1 else set()
    pairs = [(only(here, kind), only(there, kind)) for kind in ("time", "length", "weight", "volume")]
    return any(a and b and not _same_amount(a, b) for a, b in pairs)


def _written_apart(needed, src, offered):
    """识别把一个数拆开写（6 18、19, 99、4 4 4），译文拼成了一个（618、19.99、4.44）：拼得上的那几处原文和译文。"""
    used, told, group = [], [], []
    for m in needed + [None]:
        if m is not None and m.digits.isdigit() and (not group or re.match(r"^[\s,.]{1,3}$", src[group[-1].end:m.start])):
            group.append(m)
            continue
        runs = {"".join(g.digits for g in group[i:j]): group[i:j]  # i18n: data
                for i in range(len(group)) for j in range(i + 2, min(i + 12, len(group)) + 1)}
        for o in offered:
            parts = runs.get(re.sub(r"\D", "", o.digits or str(int(max(o.values)))))
            if parts:
                used += parts
                told.append(o)
        group = [m] if m is not None and m.digits.isdigit() else []
    return used, told


def _joined(a, b, text):
    """紧挨着的两个数合成一个时的可能值：35 con 50、2 mil 500、1 500、7 1/2。"""
    between = text[a.end:b.start]
    if re.match(r"^ (?:de cada|out of(?: every)?) $", between):
        return {100.0 * x / y for x in a.values for y in b.values if y}       # nine out of ten → 90%
    if not _JOINER.match(between):
        return set()
    out = set()
    for x in a.values:
        for y in b.values:
            if x != int(x) or b.off is not None:
                continue
            if not a.digits and not b.digits and 10 <= x <= 99 and 10 <= y <= 99 and not between.strip(" -"):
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
            if 0 < y < 10 and re.match(r"^ (?:y )?$", between):
                out.add(x + y / 10.0)         # 52 y 8 → 52块8毛；报警的原文去掉了标点，1.5 horas 是 1 5 horas
            if len(b.digits) == 3 and x < 1000:
                out.add(x * 1000 + y)
            if len(b.digits) == 3 and x >= 10 ** 6 and x % 10 ** 6 == 0:
                out.add(x + y * 1000)         # 越南语省了 nghìn：1 triệu 490
            if any(x >= size and x % size == 0 and y < size for size in (1000, 10 ** 6)):
                out.add(x + y)                # 2 mil 500、1 millón 200 mil
    return out


def _same(values, others):
    return any(abs(v - o) < 0.005 for v in values for o in others)


# ---- 一句话里每个数占的位置（商品清单核对价格用） ----
#
# 这里宁可多连：两个数挨着就当成一个，切开了就不显示那条价格。少显示一条，好过显示半截价格。

_POINT = re.compile(r"^\s*(?:con|com|punto|point|coma|comma|virgula)\s*$")
_E = re.compile(r"^\se\s$")                              # 葡、意：39 e 90
_CENTS_AFTER = re.compile(r"^\s?(?:(?:centavos?|cents?|centimos?|centimes?|centesimi)\b|美分|セント|센트)")  # i18n: data
_MONEY_AND = re.compile(r"^\s?" + _CURRENCY + r"\s*(?:con|com|y|and|with|e|et|und)?\s*$")
_YUAN = re.compile(r"^\s?(?:块钱|块|塊|元)\s?$")                                       # i18n: data
_COUNTED = re.compile(r"^\s?" + _MEASURE)
_SEPARATED = re.compile(r"^[/:.,\-–]$")                 # 15/08/2026、8:30、55-1234、100-150
_TIGHT_HALF = re.compile(r"^(?:\s?" + _CURRENCY + r")?\s+(?:y\s+medi[ao]|e\s+mei[ao]|and\s+a\s+half)\b(?!" + _HALF_OF_ELSE.pattern[1:] + r")|"
                         r"^\s?[半반](?![价價額额값])")    # dos pesos y medio；dos pesos y medio kilo 是两样东西  # i18n: data
# 韩语的数词只在「원」（韩元）前面认：이、만、일 在别处多半是别的词
_KO_WON = re.compile(r"(?<![\uac00-\ud7af])[일이삼사오육칠팔구십백천만억]+(?:\s[일이삼사오육칠팔구십백천만억]+)*(?=\s?원)")
_PERCENT_AFTER = re.compile(r"\s*(?:%(?!\d)|٪(?!\d)|" + _POR_CIENTO + r"|percent|per cent|pour ?cent|prozent|per cento|"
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
    r"mes|meses|months?|semanas?|weeks?|dias?|days?|horas?|hours?|minutos?|minutes?|anos?|years?|vezes|parcelas|quilos?|gramas?)\b|"
    r"(?:de|en) la (?:manana|tarde|noche)\b|[ap]\.?\s?m\b|[个個件瓶盒条條支双雙斤片只隻袋套天号號点點时時月]|克(?![朗郎])|人(?!民)|日(?![元圆圓币幣]))")  # i18n: data
_NOT_MONEY_BEFORE = re.compile(
    r"\b(?:tallas?|size|tamanhos?|numero|codigo|code|restam|sobraram|me quedan|nos quedan|a las|" + "|".join(sorted(_MONTHS["en"])) + r")\s$")


# 一包几个：el paquete de 3 a 200 pesos 是三件装卖 200。复数和 los de 20 a 40 多半真是区间，不收
_PACK_OF = re.compile(r"\b(?:paquete|pack|caja|combo|kit|set|juego|lote|bolsa|caixa|pacote|confezione|pacco|lot|coffret) (?:de|da) $")


def _is_range(text, a, b, low, high):
    """区间（只看往上走的：de 50 a 35 是降价），和 dos por uno、2x1 这种促销。"""
    between = text[a[1]:b[0]]
    if low > high and low <= 10 and re.match(r"^\s?(?:x|×|por|for)\s?$", between):
        return re.match(r"^\s?[x×]", between) is not None or not _MONEY_AFTER.match(text[b[1]:])      # 10 por 5 dólares 是价钱
    if low <= 24 and high >= low * 2 and re.match(r"^ [aà] $", between) and _PACK_OF.search(text[:a[0]]):
        return False
    return low < high and (_RANGE_ALONE.match(between) is not None or
                           _RANGE_BETWEEN.match(between) is not None and _RANGE_BEFORE.search(text[:a[0]]) is not None)


def _one_number(text, a, b, cur, lang):
    """两处数字（位置 a、b，cur 是后一处）是不是同一个数分两截说的，或者连在一起的一串（电话、日期、时间、区间）。"""
    between, after = text[a[1]:b[0]], text[b[1]:]
    counted = max(cur.values) < 100 and _COUNTED.match(after) is not None              # 99一件、99块3件
    if not between.strip(" '"):
        # 1 299、1'299、nineteen ninety-nine、55 1234 5678。una 350 pesos 的 una 不是数的一部分
        one = text[a[0]:a[1]] in ("un", "una", "uno", "one", "um", "uma")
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
    西语、英语、葡语以外的话里碰巧认出来的数字词不准：意语 trentacinque 认不出，due 会当成别的。"""
    digits = _digit_mentions(text)
    for m in digits:
        if m.digits == "fraction" and re.search(r"[$€£¥₩]\s?$", text[:m.start]):
            m.end = m.start + re.match(r"\d+", text[m.start:]).end()        # $10/2pcs：10 块钱两件，不是二分之十
    found = list(digits)
    spelled = []
    for words in ("pt",) if lang == "pt" else ("en", "es"):
        spelled += [m for m in _word_mentions(text, words)
                    if not any(d.start <= m.start < d.end for d in digits)]
    found += spelled
    unsure = [] if lang in ("en", "es", "pt") else spelled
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


_DOZEN_HALF = re.compile(r"\b(?:docenas?|dozen|duzias?) (?:y media|and a half|e meia)\b")


def _with_halves(mentions, text):
    """后面跟着「一个半」的，多给一个 +0.5 的值。「两米半」只能是 2.5，una docena y media 是 18。"""
    for m in mentions:
        after = text[m.end:]
        if _DOZEN_HALF.match(after.lstrip()):
            m.values |= {min(m.values) * 12 + 6}
            continue
        half = _HALF_AFTER.match(after) if m.digits != "fraction" else None
        if not half:
            continue
        more = {v + 0.5 for v in m.values if v == int(v)}
        for scale in (_AFTER.match(after, half.end()), _AFTER.match(after)):      # one and a half million、dos lucas y media
            word = scale.group(1) if scale else ""
            more |= {v * _SCALES.get(word, _MAYBE_SCALES.get(word, 1)) for v in more}
        whole = _HALF_OF_ELSE.match(after[half.end():]) is None
        unit = _SCALES.get((_WORD.findall(text[m.start:m.end]) or [""])[-1], 0) if whole and _HALF_UNIT_AFTER.match(after) else 0
        more |= {v + unit / 2.0 for v in m.values if unit > 1 and v >= unit and v % unit == 0}
        if whole:
            m.half = more
        m.values = more if more and _UNIT_HALF.match(after) else m.values | more
    return mentions


# 报警的原文去掉了标点，7.30 是 7 30
_DOTTED = re.compile(r"(?<![\d.,:])(?<!\d )([01]?\d|2[0-4])[. ]([0-5]\d)(?![\d%]|[.,: ]\d)")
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


def _height(values, text, start, end):
    """mido 1.65、身高165：省了单位的身高，折成厘米。"""
    if not (_HEIGHT_BEFORE.search(text[max(0, start - 30):start]) or _HEIGHT_AFTER.match(text[end:])):
        return set()
    return {("length", v * 100 if v < 3 else v, 1) for v in values if 1.2 <= v <= 2.3 or 120 <= v <= 230}


def _amounts(m, text, unit_at=None):
    """带单位的数折成分钟、厘米、克、毫升：{(哪一类, 多少, 单位多大)}。unit_at：单位写在后一个数后面（45 a 55 kilos）。"""
    after, found = text[unit_at or m.end:][:40], set()
    half = _HALF_THEN_UNIT.match(after)
    if half:
        after = (half.group(1) or "") + after[half.end():]
    for kind, size, pattern in _UNITS:
        if pattern.match(after):
            found |= {(kind, v * size, size) for v in m.half or m.values if size < 518400 or v < 200}       # 2027年 不是时长  # i18n: data
            if size == 10080:                     # 西语里 8 días 是一周、15 días 是两周；四周也说成一个月
                found |= {(kind, n, 0) for v in m.values for n in (v * 10800, v * size + 1440)}
    if not found and _WEIGHT_BEFORE.search(text[max(0, m.start - 20):m.start]):
        return {("weight", v * 1000, 1000) for v in m.values if 35 <= v <= 150}                    # peso 80
    return found or _height(m.values, text, m.start, m.end)


def _part_amounts(text):
    """没写数字的量：medio litro、half an hour、半斤。"""
    return [((), set(), {(kind, size * share, size)}) for part, share in _PARTS_OF_UNIT for m in part.finditer(text)
            for kind, size, pattern in _UNITS if pattern.match(text[m.end():m.end() + 20])]


def _joined_amounts(a, b, text):
    """两截合起来的一个量：1 hora y 30 minutos 是 90 分钟，1 metro 60 是 160 厘米，5 foot 4 是 163 厘米。"""
    found = set()
    if text[a.end:b.start] == " " and _FEET_BEFORE.search(text[max(0, a.start - 15):a.start]):
        found = {("length", x * 30.48 + y * 2.54, 2.54) for x in a.values for y in b.values if 4 <= x <= 6 and y < 12}
    for kind, size, pattern in _UNITS:
        unit = pattern.match(text[a.end:])
        if not unit or not _THEN_THE_REST.match(text[a.end + unit.end():b.start]):
            continue
        rest = {(v, s) for k, v, s in _amounts(b, text) if k == kind}
        if not rest and (_REST_ENDS.match(text[b.end:]) or size == 30.48):
            if b.digits == "fraction":                                             # 2 horas 1/2
                rest = {(v * size, size) for v in b.values}
            elif size == 60:                                                       # 1 hora y 30
                rest = {(v, 1) for v in b.values if 10 <= v < 60}
            elif size == 100:                                                      # 1 metro 60
                rest = {(v, 1) for v in b.values}
            elif size == 1000 and kind == "weight":                                # un kilo doscientos
                rest = {(v, 1) for v in b.values if 100 <= v < 1000}
            elif size == 30.48:
                rest = {(v * 2.54, 2.54) for v in b.values if v < 12}
        found |= {(kind, x * size + v, s) for x in a.values for v, s in rest if v < size}
    return found


def _same_amount(some, others):
    """同一类的两个量是不是一样多。单位一样、或者都是公制的，一点不差才算；时间和英制换算差 2% 以内算。
    磅和公斤、斤、克放宽到一成：口头上两磅就是一公斤，有些地方的 libra 就是一斤。"""
    def slack(kind, a, b):
        return 0 if a == b else 0.1 if 453.6 in (a, b) and not {a, b} <= _ENGLISH_SIZES else 0.02 if kind == "time" or {a, b} & _ENGLISH_SIZES else 0
    return any(kind == other and abs(v - w) <= max(v, w) * slack(kind, a, b) + min(a, b) * 0.005
               for kind, v, a in some for other, w, b in others)


def _readings(mentions, text):
    """每一处数，和挨着能合成一个的两处：[(用到的几处, 是几, 折成多少分钟、厘米、克)]。"""
    found = [((m,), m.values, _amounts(m, text)) for m in mentions]
    for a, b in zip(mentions, mentions[1:]):
        values = _joined(a, b, text)
        if _RANGE_LINK.match(text[a.end:b.start]) or text[a.end:b.start] == " " and max(b.values) == max(a.values) + 1:     # cuatro cinco horitas
            found.append(((a,), a.values, _amounts(a, text, b.end)))
        amounts = _joined_amounts(a, b, text) or _amounts(_Mention(values, a.start, b.end), text)
        if values or amounts:
            found.append(((a, b), values, amounts))
    for m in mentions:
        if re.search(r"\ba (?:dollar|buck) (?:and )?$", text[max(0, m.start - 15):m.start]):      # a dollar fifty
            found.append(((m, m), {1 + v / 100.0 for v in m.values}, set()))
    return found


def _another_way(here, there):
    """两边换了写法、其实一样多的：（原文里的几处，译文里的几处），后面不用再比。

    35 con 50 → 35块5、15 días → 两周、mido 1 60 → 一米六、10 kilos → 20斤。单个的数按值比留给后面。"""
    done, told = [], []
    for used, values, amounts in here:
        for others, values_there, amounts_there in there:
            if len(used) == len(others) == 1 and _same(values, values_there):
                continue
            if _same_amount(amounts, amounts_there) or len(used) + len(others) > 2 and _same(values, values_there):
                done += used
                told += others
    return done, told


_LONG_NUMBER = re.compile(r"\d(?:[ ()-]{0,3}\d){6,}|\d+(?:\.\d+){2,}")


def _regrouped(src, needed, out, offered):
    """电话、单号重新分组：55 1234 5678 → 55-12-34-56-78。返回两边落在同一个号码里的那几处。"""
    def runs(text):
        return {re.sub(r"\D", "", m.group()): m.span() for m in _LONG_NUMBER.finditer(text)
                if not re.fullmatch(r"\d{1,3}(?:\.\d{3})+", m.group())}
    a, b = runs(src), runs(out)
    both = [(a[n], b[n]) for n in a if n in b and len(n) >= 7]
    return ([m for m in needed if any(x <= m.start < y for (x, y), _there in both)],
            [m for m in offered if any(x <= m.start < y for _here, (x, y) in both)])


# 区间里前一个数省了单位：80 a 120 mil、5到8折
_RANGE_LINK = re.compile(r"^\s?(?:(?:a|o|y|to|or|and|e|ou|đen|sampai|bis|oder|до|или)\s|到|至|から|에서\s?|[-–~、]|或)\s?$")  # i18n: data


def _share_unit(mentions, text):
    for a, b in zip(mentions, mentions[1:]):
        if a.scale == 1 and a.off is None and (b.scale > 1 or b.off is not None) and _RANGE_LINK.match(text[a.end:b.start]):
            if b.off is None:
                a.values |= {v * b.scale for v in a.values if v * b.scale < max(b.values)}
            elif 0 < max(a.values) < 100:
                share = max(a.values) * (10 if max(a.values) < 10 else 1)
                a.off, a.values = 100 - share, a.values | {share, 100 - share}
    return mentions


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


def _same_hour(m, src, o, out):
    """8 de la noche → 20点、12 de la noche → 零点。原文说了上午的不能变成下午。"""
    return (all(_is_clock(x, text) or _is_pm(x, text) for x, text in ((m, src), (o, out)))
            and _same({v % 12 for v in m.values if v <= 24}, {v % 12 for v in o.values if v <= 24})
            and not (_AM_AFTER.match(src[m.end:]) and 12 < max(o.values) < 24))


def _fraction_kept(m, text, have, words, lang):
    """1/2、15/09 这种写法，译文换了说法还在不在：half、a third、three quarters；September 15。"""
    top, bottom = (int(x) for x in re.findall(r"\d+", text[m.start:m.end]))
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


_ANY_PERCENT = re.compile(r"%|٪|percent|per cent|por cien|por cento|pour cent|prozent|persen|phan tram|процент|[折割成半点點]|百分|퍼센트|프로|パーセント")  # i18n: data


def _is_percent(text, m):
    return m.off is not None or _PERCENT_AFTER.match(text[m.end:]) is not None or _PERCENT_BEFORE.search(text[:m.start]) is not None


def _is_money(text, m):
    return _MONEY_AFTER.match(text[m.end:]) is not None or re.search(r"[$€£¥₩]\s?$", text[:m.start]) is not None


def _is_cents(text, m):
    return _CENTS_AFTER.match(text[m.end:]) is not None


def _is_dose(text, m):
    return any(kind == "weight" for kind, _v, _size in _amounts(m, text))


def _changed_kind(src, everything, out, offered):
    """同一个数，原文说的是钱、译文说成百分比，或者反过来；99 分说成 99 元，20% 说成 20 毫克。只在两边都写明了的时候判。"""
    for said, told in ((_is_money, _is_percent), (_is_percent, _is_money), (_is_cents, _is_money), (_is_percent, _is_dose)):
        for m in everything:
            twins = [o for o in everything if _same(o.values, m.values)]
            same = [o for o in offered if _same(o.values, m.values)]
            if same and all(said(src, o) for o in twins) and all(told(out, o) for o in same):
                return True
            if said is _is_percent and same and all(said(src, o) for o in twins) and not _ANY_PERCENT.search(out) \
                    and not re.match(r"\s?por cien\b", src[m.end:]):          # a tres por cien 是三个一百块
                return True               # 含 10% 烟酰胺 → 含 10 烟酰胺
    return False


def _extra_numbers(offered, explained):
    """译文里原文解释不了的数。写成单词的 1 不算：this one、una 多半不是数量。"""
    return [m for m in offered if not _same(m.values, explained) and (m.values != {1.0} or m.digits)]


def _explained_by(src, needed, src_words, here, out):
    """原文里能解释译文多出来的数的一切：数字、数字词、合成的数、促销的差、docena / mitad / cuarto 这类词。"""
    explained = [v for _used, values, _amounts in here for v in values]
    explained += [n for a, b in _DEAL.findall(src) if int(a) for n in (abs(int(a) - int(b)), 100 - 100.0 * int(b) / int(a))]
    words = set(_WORD.findall(src))
    for lang in _HALF:
        explained += [float(v) for table in (_LOOSE, _MONTHS) for w, v in table.get(lang, {}).items() if w in words]
        if any(w in words for w in _HALF[lang]):
            explained += [0.5, 50.0, 30.0]
    # 一位一位念的号码：treinta y dos cero cinco → 3205
    for i, first in enumerate(src_words):
        if i and src_words[i - 1].values == {0.0} and not src[src_words[i - 1].end:first.start].strip(" -"):
            continue                      # oh eight one five 不是 815
        run, last = str(int(max(first.values))), first
        for m in src_words[i + 1:i + 12]:
            if src[last.end:m.start].strip(" -"):
                break
            run, last = run + str(int(max(m.values))), m
            if run[0] != "0" or run in out:
                explained.append(float(run))
    if re.search(r"\bmedio millon\b|\bhalf a million\b", src):
        explained += [500.0, 500000.0]
    if re.search(r"\bmedia docena\b|\bhalf a dozen\b|\bmeia duzia\b", src):
        explained.append(6.0)
    if re.search(r"半|반", src):  # i18n: data
        explained += [0.5, 50.0, 30.0]
    if words & {"cuarto", "quarter"}:
        explained += [25.0, 0.25]
    if words & {"par", "pareja"}:
        explained.append(2.0)
    for m in src_words:
        if re.match(r"\s(?:docenas?|dozens?|duzias?)\b", src[m.end:]):
            explained += [12 * v for v in m.values]
    if _DOZEN_HALF.search(src):
        explained.append(18.0)
    return explained


def _in_other_words(m, values, src, out):
    """译文没写数字，用「一双」「半价」「全」这类字说了。"""
    return any(_same(values, {float(v)}) and (_is_percent(src, m) or not percent) and p.search(out) for p, v, percent in _ZH_WORDS)


# 再长、数再多的不是一句话，是译文卡住了在重复（9块99块99块9…）：两两比下去要好几分钟
_LONGEST_LINE, _MOST_NUMBERS = 3000, 40
# 说的是「付百分之几」：pagas el 80%、80% of the price、30%の価格
_PAY_SHARE = re.compile(
    r"\b(?:pag\w+|cobr\w+|pay\w*|al|at|bayar|zahl\w*|kost\w*|cuesta\w*|costs?)\s(?:\w+\s){0,2}[\w.,]+\s?(?:%|por ?cien|por cento|percent|prozent|persen)|"
    r"(?:%|por ?ciento|por cento|percent|prozent|persen)\s(?:del?|do|du|of|des|dari|от)\s(?:\w+\s){0,2}(?:precio|price|preco|prix|preis|harga|valor|цен)|"
    r"(?:%|割|パーセント|퍼센트)の?\s?(?:価格|値段|お値段|가격|값)|定価の|原[价價]的?\s?(?:百分之|[\d.]+\s?%)")  # i18n: data
# 光说「al 70%」，七折和减七成都有人这么说；baja al 70%、al 70% del precio 才一定是七折
_AT_SHARE = re.compile(r"(?<!baja )(?<!bajan )(?<!bajo )(?<!bajaron )\b(?:al|at) [\d.,]+\s?(?:%|por ?cien|por cento|percent)(?!\w* (?:del?|of|do) (?:\w+ )?(?:precio|price|preco))")
_NOT_A_PRICE = re.compile(r"[^\W\d]+[块塊][^\W\d_钱錢]")            # 三块瓷砖、这块布  # i18n: data
_SPEND = re.compile(r"[满滿]\s?$")  # i18n: data
_THEN_MINUS = re.compile(r"^\s?" + _CURRENCY + r"?\s?[，,]?\s?[就立可再]?[减減]\s?$")  # i18n: data
_ANY_HALF = re.compile(r"半|반|half|quarter|\bmedi|\bmei[ao]|\bmezz|\bdemi|[355五三多几幾余餘来來刻]|\bthirty\b|\btreinta\b|\by pico")  # i18n: data


def _whole_only(m, src, units):
    """1.500、2,000：千位还是小数。一位小数点后写三位的只有重量、长度，和英语、中文里的点。"""
    if len(m.values) < 2 or not re.match(r"^[1-9]\d{0,2}[.,]\d{3}$", m.digits) or m.scale > 1 or _amounts(m, src):
        return False
    return _is_money(src, m) or "," in m.digits or units


def _blank(text, mentions):
    """把已经认出来的数抹成空格，位置不变。"""
    for m in mentions:
        text = text[:m.start] + " " * (m.end - m.start) + text[m.end:]
    return text


def _one_and_a_half(text):
    return [_Mention({1}, m.start(), m.end()) for m in _ONE_AND_A_HALF.finditer(text)]


def _said_in_words(src, needed):
    """原文里不用数字写的数：英语、西语、葡语的单词，汉字。几种语言都认得的取最长的那个（trinta e cinco 不是 cinco）。"""
    rest, found = _blank(src, needed), []
    every = [m for lang in _NUMBER_WORDS for m in _word_mentions(rest, lang)] + _zh_mentions(rest, [])
    for m in sorted(every, key=lambda m: (m.start, -m.end)):
        if not found or m.start >= found[-1].end:
            after = _AFTER.match(src, m.end)
            word = after.group(1) if after else ""
            scale = 1000 if word == "k" else _MAYBE_SCALES.get(word, 1)              # cien lucas、two grand
            m.values |= {v * scale for v in m.values}
            found.append(m)
    return found


def numbers_mismatch(source, translated, target):
    """译文里的数和原文对不上：True。原文里写成数字的、用西语英语葡语中文说成单词的，都算原文的数；
    译成中文、英语、西语时，译文里说成单词的也认。译成别的语言只认数字，译文里一个数字都没有就不下结论。"""
    lang = str(target or "").split("-")[0].lower()
    zh, known = lang == "zh", lang if lang in _LOOSE else None
    source, translated = _tidy(str(source or "")[:_LONGEST_LINE], str(translated or "")[:_LONGEST_LINE])
    src, out = _fold(source), _fold(translated)
    src, out = _clock_words(src, out), _clock_words(out, src)
    src, out = _spoken_decimals(src, out), _spoken_decimals(out, src)
    src = _dots_to_colons(src, _times(out))
    times, prices = _times(src), {(int(m.group(1)) % 12, int(m.group(2))) for m in _DOTTED.finditer(src)}
    out = _dots_to_colons(out, times, sure=times - prices)
    if zh and _TIME.search(src):
        out = re.sub(r"(?<=[点點])[零〇]([" + _ZH_DIGIT + r"])(?!分)", lambda m: "{}分".format(_CJK_DIGITS[m.group(1)]), out)  # i18n: data

    needed = _digit_mentions(src)[:_MOST_NUMBERS]
    dot_groups = not _ENGLISH.search(source) and re.search(r"[a-z]{2}", src) is not None
    for m in needed:
        if _whole_only(m, src, dot_groups):
            m.values = {max(m.values)}    # 2.000 pesos 是两千，不是 2.000
    src_words = _said_in_words(src, needed)[:_MOST_NUMBERS]
    left = _blank(src, needed + src_words)
    src_words += _one_and_a_half(left)
    everything = sorted(needed + src_words, key=lambda m: m.start)
    unknown = _OTHER_NUMBER_WORDS.search(left) is not None or _FOREIGN_WORDS.search(left) is not None \
        and not (_ENGLISH.search(source) or _SPANISH.search(source))

    offered = _digit_mentions(out)
    if known:
        offered += _word_mentions(_blank(out, offered), known)
        offered += _one_and_a_half(_blank(out, offered))
    if zh:
        offered += _zh_mentions(out, offered)
    offered = sorted(offered, key=lambda m: m.start)[:_MOST_NUMBERS]
    for mentions, text in ((everything, src), (offered, out)):
        _share_unit(_with_halves(mentions, text), text)

    # 「减多少」和「付多少」：30% off 是七折，译成三折就反了
    cut = any(m.off is not None for m in offered)
    pays = _PAY_SHARE.search(src) is not None and not _OFF.search(src)
    for m in offered:
        if m.off is not None:
            m.values = m.values - {float(m.off)} | {100.0 - m.off} if pays else {float(m.off)}
    if cut or _OFF.search(out):
        for m in everything:
            if m.off is not None:
                m.values = {float(m.off)}
    for here, there, mentions in ((src, out, offered), (out, src, everything)):
        if _OFF.search(here) and _PAY_SHARE.search(there) and not _OFF.search(there):
            for m in mentions:
                if m.off is None and _is_percent(there, m):
                    m.values = {100 - v for v in m.values} | (m.values if _AT_SHARE.search(there) else set())      # 30% off = pay 70%
    if _changed_kind(src, everything, out, offered):
        return True                       # 30 dólares → 30% off、25% → 25 pesos
    for mentions, text in ((everything, src), (offered, out)):
        for m in mentions:
            if _is_cents(text, m):
                m.values |= {v / 100.0 for v in m.values}           # 99 centavos = $0.99

    here, there = _readings(everything, src) + _part_amounts(src), _readings(offered, out) + _part_amounts(out)
    explained = _explained_by(src, needed, src_words, here, out)
    have = [v for m in offered for v in m.values]
    out_deals, promised = _deals(out, offered), _deals(src, everything)
    if promised and out_deals and not {d[0] for d in promised} & {d[0] for d in out_deals}:
        return True                       # 促销变了：1+1 → buy one get three free、dos por uno → buy two get one free
    if zh and (_zh_other_date(src, out, everything) or any(                          # 满 100 减 500 不成立
            max(a.values) < max(b.values) and _SPEND.search(out[:a.start]) and _THEN_MINUS.match(out[a.end:b.start])
            for a, b in zip(offered, offered[1:]))):
        return True
    if _other_unit(src, out, everything, offered, here, there):
        return True

    there += [((), set(), {("time", size, 0), ("time", size + 1440 * (size == 10080), 0)})          # en 8 días → in a week
              for pattern, size in _BARE_DURATIONS.get(known, ()) if pattern.search(out)]
    # done、told：换了写法、其实对得上的那几处，原文的和译文的
    done, told = _another_way(here, there)
    for used, others in [_regrouped(src, needed, out, offered), _written_apart(needed, src, offered)] + [
            ([a, b], [c, d]) for deal, a, b in promised for other, c, d in out_deals if deal == other]:
        done += used
        told += others
    # siete y media → 7点：半没了
    if not _ANY_HALF.search(out) and any(m.half and m not in done and _same(m.values - m.half, have) and not _same(m.half, have) for m in everything):
        return True
    for m in everything:
        for o in offered:
            if not _same(m.values, o.values) and _same_hour(m, src, o, out):
                done.append(m)
                told.append(o)
    done, told = {id(m) for m in done}, {id(m) for m in told}

    # 单词写的数没对上：quinientos → 5,000 里的 500
    spoken = [m.values for m in src_words if id(m) not in done and max(m.values) >= 2 and not _same(m.values, have)
              and not (zh and _in_other_words(m, m.values, src, out))]
    if re.search(r"(?<!media )(?<!medias )\bdocenas?\b|(?<!half a )\bdozen\b", src) and not _same({12.0}, have):
        spoken.append({12.0})
    if not needed:
        if promised and out_deals:
            return False
        if zh and not unknown and not _DISCOUNT.search(src) and not src_words and any(m.off is not None for m in offered):
            return True               # 原文既没有数也没说打折，译文里冒出「五折」
        # 原文一个数字都没有，只判三种：写成单词的数不见了、又冒出一个别的数（quinientos → 5,000、三点 → two）；
        # 凭空冒出来的百分比、价钱（Está en rebaja → 70% off）
        extra = [m for m in _extra_numbers(offered, explained) if m.digits != "clock" and id(m) not in told]
        if not unknown and spoken and any(m.digits or max(m.values) >= 2 for m in extra) and not _TIME.search(out):
            return True
        return not unknown and any((m.digits or zh) and (
            _is_percent(out, m) and not re.search(r"cient|percent|折|割|할|成", src) and not (zh and _same(m.values, (100,)))  # 💯 → 100%  # i18n: data
            or _is_money(out, m) and not _NOT_A_PRICE.match(out[m.start:])) for m in extra)

    # 号码中间夹着逗号的：所有数字连起来一位不差
    in_src = re.sub(r"\D", "", src)
    if len(in_src) >= 7 and in_src == re.sub(r"\D", "", out):
        return False

    out_words = set(_WORD.findall(out))
    out_clock = _CLOCK_WORD.search(out) is not None or zh and _ZH_CLOCK.search(out) is not None
    # 1,500 可以读成 1.5，但 $1.50 不是它：两位小数的是钱
    have_long = [v for m in offered if not re.match(r"^\d+[.,]\d\d$", m.digits) for v in m.values]
    thousands = [v for m in needed for v in m.values if v and v % 1000 == 0]

    missing = []
    for i, m in enumerate(needed):
        values = set(m.values)
        if m.digits == "clock" or (out_clock and _is_clock(m, src)):
            values |= {v - 12 for v in m.values if 12 < v < 24} | {12.0 for v in m.values if v in (0, 24)}
            values |= {v + 12 for v in m.values if m.digits == "clock" and 0 < v < 12}
        if _is_pm(m, src):
            values |= {v + 12 for v in m.values if 0 < v < 12}
        if zh and _is_percent(src, m):
            values |= {v / 100.0 for v in m.values}                 # 25% → 四分之一
        if zh and not _is_money(src, m):
            # vamos por 500 mil likes, que llegue a 700
            values |= {v * 1000 for v in m.values if any(n / 10 <= v * 1000 <= n * 10 for n in thousands)}
        if zh and re.search(r"\bano\b|\bnaci|\byear|\bborn\b|\d'?s\b|\d\s?[年년]", src + out):  # i18n: data
            values |= {v % 100 for v in m.values if 1900 <= v < 2100} | {v + 1900 for v in m.values if 30 <= v < 100}
        explained.extend(values)
        if id(m) in done or _same(values, have_long if len(m.values) > 1 and re.match(r"^\d+[.,]\d{3}$", m.digits) else have):
            continue
        if m.digits == "fraction" and _fraction_kept(m, src, have, out_words, known):
            explained.extend(float(x) for x in re.findall(r"\d+", src[m.start:m.end]))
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
        missing.append((m, values))

    extra = [m for m in _extra_numbers(offered, explained) if id(m) not in told]
    if zh and missing and not re.search(r"\b(?:una?|one|an?|1) (?:dolar|peso|euro|dollar|buck)", src) \
            and not any(1 in m.values for m in needed):
        extra += [m for m in offered if m.digits == "1" and _is_money(out, m)]     # por un kit de 10 dólares → 1美元
    if not missing and zh:
        # Talla treinta y cinco, 2 por 300 pesos → 53码。una, dos, tres veces 这种小数目常是虚的，多出来的也是小数目才算
        if not unknown and any(max(m.values) >= 2 and (max(said) >= 10 or max(m.values) < 10) for said in spoken for m in extra):
            return True
        # 原文的数都在：只管凭空多出来的价钱和折扣。360度、8合1、10月23日这类多写的数很常见，不管
        return not unknown and any(m.off is not None or _is_money(out, m)
                                   or _is_percent(out, m) and not _same(m.values, (100,)) for m in extra)
    if not missing:
        # 原文的数都在：只看译文用数字多写出来的
        return any(m.digits for m in extra) and not unknown
    if zh:
        missing = [(m, values) for m, values in missing if not _in_other_words(m, values, src, out)]
        if not missing:
            return False
    if extra:
        return True
    # 漏了一个，又把别的数多说了一遍：Antes 500, ahora 300 → was 500, now 500
    for m in offered:
        if id(m) not in told and max(m.values) > (1 if m.digits else 9):
            if sum(1 for o in offered if _same(o.values, m.values)) > max(
                    1, sum(1 for o in everything if _same(o.values, m.values))):
                return True
    if known:
        loose = {float(v) for w, v in _LOOSE[known].items() if w in out_words}
        if any(w in out_words for w in _HALF[known]):
            loose |= {float(v) for v in _HALF_VALUES}
        return sum(1 for _m, values in missing if not _same(values, loose)) == len(needed)
    return False
