"""违禁词检测：业务上漏报代价远高于误报，所以这些用例全部围绕召回展开。"""
from pathlib import Path

import pytest

from app.detector import (
    TIER_EXACT,
    TIER_FUZZY,
    TIER_VARIANT,
    BannedTermDetector,
    load_fuzzy_policy,
    load_terms,
    normalize,
)

ROOT = Path(__file__).resolve().parent.parent


def det(terms, **kw):
    kw.setdefault("cooldown_sec", 0)      # 测试里不需要防刷屏冷却
    return BannedTermDetector(terms, **kw)


def terms_of(hits):
    return sorted(h["term"] for h in hits)


# ---- 归一化：西语 ASR 的重音/大小写/标点都不稳定 ----

def test_normalize_strips_accents_case_punctuation():
    assert normalize("¡Está PROHIBIDO!") == "esta prohibido"
    assert normalize("Cúrate  ya...") == "curate ya"


def test_empty_word_list_is_disabled():
    d = det([])
    assert d.enabled is False
    assert d.scan("cualquier cosa") == []


# ---- 一级：精确命中 ----

def test_exact_hit():
    d = det(["cura el cancer"])
    hits = d.scan("Este producto cura el cáncer, garantizado.", ts=100)
    assert terms_of(hits) == ["cura el cancer"]
    assert hits[0]["tier"] == TIER_EXACT


def test_accented_input_still_hits_unaccented_term():
    d = det(["prohibido"])
    assert d.scan("Está prohíbido decir eso", ts=100)


# ---- 二级：形态变体（单复数、阴阳性、指小词）----

def test_plural_variant():
    d = det(["medicamento"])
    hits = d.scan("vendemos medicamentos sin receta", ts=100)
    assert hits and hits[0]["tier"] == TIER_VARIANT


def test_gender_variant():
    d = det(["garantizado"])
    hits = d.scan("es una cura garantizada", ts=100)
    assert hits and hits[0]["tier"] == TIER_VARIANT


@pytest.mark.parametrize("term, said", [
    # 词尾补回 o / a
    ("kilo", "baje un kilito"),
    ("kilo", "baje unos kilitos"),
    ("gotas", "estas gotitas son buenas"),
    ("crema", "esta cremita es nueva"),
    ("grasa", "se va la grasita"),
    ("pastilla", "una pastillita al dia"),              # 以前只靠疑似那一级碰巧命中
    ("bajar kilos", "te ayuda a bajar kilitos"),
    ("quitar los antojos", "sirve para quitar los antojitos"),
    # 原词以 e 结尾
    ("aceite", "este aceitito natural"),
    ("parche", "ponte el parchito"),
    # 拼写跟着变：c → qu、g → gu、z → c
    ("poco", "falta poquito"),
    ("flaca", "vas a quedar flaquita"),
    ("barriga", "adios a la barriguita"),
    ("panza", "se baja la pancita"),
    ("agua", "con agüita tibia"),                       # gua 结尾的不丢 u
    # -cito / -ecito
    ("corazon", "cuida tu corazoncito"),
    ("cupon", "usen los cuponcitos"),
    ("vientre", "vientrecito plano"),
    ("cuerpo", "ese cuerpecito"),
    ("cabeza", "dolor de cabecita"),
    ("pan", "un panecito"),
    # 原词以辅音结尾，一直就能命中
    ("papel", "un papelito"),
])
def test_diminutive_variant(term, said):
    hits = det([term]).scan(said, ts=100)
    assert hits and hits[0]["tier"] == TIER_VARIANT


@pytest.mark.parametrize("term, said", [
    ("bono", "que bonito esta"),
    ("bono", "unas bolsas bonitas"),
    ("favor", "es mi favorito"),
    ("señora", "hola señorita"),
    ("señor", "hola señorita"),
    ("visa", "gracias por la visita"),
    ("mosca", "me pico un mosquito"),
    ("feliz", "te felicito amiga"),
    ("capaz", "ella te capacita"),
    ("transa", "el paquete va en transito"),
    ("marcha", "la flor se marchita"),
    ("cura", "traigan una curita"),                     # 创可贴
    ("curo", "traigan unas curitas"),
])
def test_ito_ita_words_that_are_not_diminutives(term, said):
    """以 ito/ita 结尾、但不是指小词的常用词：去掉词尾再补字母，会拼成另一个真词。"""
    assert det([term]).scan(said, ts=100) == []


def test_diminutive_in_the_list_does_not_match_the_plain_word():
    """只有一个方向：词表写 gotas，说 gotitas 要报；词表专门写了 gotitas，说 gotas 不报。"""
    d = det(["gotitas"])
    assert d.scan("pon unas gotas", ts=100) == []
    assert d.scan("pon una gotita", ts=200)


def test_bases_ending_in_io_or_ia_are_not_guessed():
    """copita 是 copa 的指小词，不是 copia。两个词只差一个字母，疑似那一级照旧会报，这里关掉它只看变体级。"""
    assert det(["copia"], min_fuzzy_len=99).scan("una copita de vino", ts=100) == []
    assert det(["copa"], min_fuzzy_len=99).scan("una copita de vino", ts=100)


def test_short_stems_are_left_alone():
    """去掉 ito/ita 后不到三个字母的不还原：quita、grito、evita 这些都是别的词。"""
    for term, said in (("eva", "esto evita el calor"), ("exo", "fue un exito"), ("oca", "se quita facil")):
        assert det([term]).scan(said, ts=100) == [], said


def test_everyday_speech_does_not_hit_the_shipped_list():
    """出厂词表不能因为还原指小词，被日常话误中。"""
    d = det(load_terms(ROOT / "banned_terms.example.txt"),
            fuzzy_policy=load_fuzzy_policy(ROOT / "banned_fuzzy_policy.txt"))
    for said in ("que bonito y que bonita esta la bolsita",
                 "necesito que me digan si lo necesitan",
                 "yo permito las preguntas señorita",
                 "este es mi color favorito y mi favorita",
                 "no me grites que grito yo tambien",
                 "hay un mosquito aqui",
                 "gracias por la visita las visitas son bienvenidas",
                 "ahorita les pongo el carrito un ratito",
                 "un poquito de agüita en el vasito",
                 "tomate un cafecito calientito",
                 "esas gotitas van en la cajita",
                 "las curitas estan en la cajita",
                 "la cremita huele suavecito",
                 "el paquetito llega rapidito",
                 "el apetito y el credito no son gratuitos"):
        d.reset_state()
        assert d.scan(said, ts=100) == [], said


# ---- 三级：模糊（ASR 听错一两个字母）----

def test_fuzzy_hit_on_asr_typo():
    d = det(["garantizado"])
    hits = d.scan("esto es garantisado totalmente", ts=100)
    assert hits and hits[0]["tier"] in (TIER_VARIANT, TIER_FUZZY)


def test_short_terms_do_not_fuzzy_match():
    # 短词模糊匹配会让误报爆炸——4 个字母的词只做精确/变体
    d = det(["cura"])
    assert d.scan("la curva de la calle", ts=100) == []


# ---- 跨片段：短语被切在两段之间仍要命中（这是切短片段后的常见情况）----

def test_phrase_split_across_segments_still_hits():
    d = det(["sin receta medica"], window_sec=12)
    assert d.scan("vendemos medicamento sin", ts=100) == []
    hits = d.scan("receta medica para todos", ts=101)
    assert terms_of(hits) == ["sin receta medica"]


def test_window_expires_by_time_not_by_segment_count():
    d = det(["sin receta medica"], window_sec=5)
    d.scan("vendemos medicamento sin", ts=100)
    hits = d.scan("receta medica", ts=120)      # 20 秒后，前半句早已滑出窗口
    assert hits == []


# ---- 冷却：同一个词不刷屏，但不同词各自独立 ----

def test_cooldown_suppresses_repeat():
    d = BannedTermDetector(["prohibido"], cooldown_sec=30)
    assert d.scan("prohibido", ts=100)
    assert d.scan("prohibido otra vez", ts=110) == []     # 冷却中
    assert d.scan("prohibido de nuevo", ts=140)           # 冷却过后再报


# ---- 电脑时间往回拨（改时间、联网对时）：ts 变小了，冷却和窗口不能一直停在原来那一刻 ----

def test_clock_set_back_does_not_leave_a_term_cooling_down():
    for term in ("prohibido", "re:prohibid[oa]"):
        d = BannedTermDetector([term], cooldown_sec=30)
        assert d.scan("prohibido", ts=100000)
        assert terms_of(d.scan("prohibido otra vez", ts=96410)) == [term]      # 拨回一小时，照样报
        assert d.scan("prohibido otra vez", ts=96420) == []                    # 冷却从新的时间重新算
        assert terms_of(d.scan("prohibido de nuevo", ts=96445)) == [term]


def test_old_hit_does_not_cool_down_again_when_the_clock_catches_up():
    d = BannedTermDetector(["prohibido"], cooldown_sec=30)
    assert d.scan("prohibido", ts=100000)
    d.scan("hola a todos", ts=96400)                      # 拨回一小时，这一小时里没再说过
    assert terms_of(d.scan("prohibido", ts=100005)) == ["prohibido"]


def test_clock_set_back_does_not_freeze_the_window():
    d = det(["sin receta medica"], window_sec=12)
    d.scan("vendemos medicamento sin", ts=100000)
    d.scan("hola", ts=96400)
    hits = d.scan("sin receta medica", ts=96420)          # 前面那句是 20 秒以前的，早该滑出窗口
    assert hits[0]["context"] == "sin receta medica"


def test_phrase_split_by_the_clock_change_still_hits():
    d = det(["sin receta medica"], window_sec=12)
    d.scan("vendemos medicamento sin", ts=100000)
    assert terms_of(d.scan("receta medica para todos", ts=96400)) == ["sin receta medica"]


def test_multiple_terms_reported_independently():
    d = det(["prohibido", "garantizado"])
    hits = d.scan("esto es prohibido y garantizado", ts=100)
    assert terms_of(hits) == ["garantizado", "prohibido"]


def test_hit_carries_context_for_review():
    d = det(["prohibido"])
    hits = d.scan("el vendedor dijo que esta prohibido hacerlo", ts=100)
    assert "prohibido" in hits[0]["context"]


def test_exact_tier_does_not_substring_match():
    # "cura" 不该命中 "curación"——短词子串匹配会让误报爆炸
    d = det(["cura"])
    assert d.scan("la curacion natural del cuerpo", ts=100) == []
    assert d.scan("esto cura todo", ts=200)          # 整词出现才命中


def test_enye_is_not_folded_into_n():
    """ñ 是西语独立字母，不能并成 n——año（年）↔ ano（粗俗词）这类碰撞
    会让高频口语反复误报，几轮下来中控就不信报警了。"""
    assert normalize("año") == "año"
    assert normalize("ano") == "ano"
    assert normalize("niño") == "niño"
    # 其它重音照常抹平（ASR 的重音很不稳定）
    assert normalize("está sí") == "esta si"
    assert normalize("pingüino") == "pinguino"

    d = det(["ano"])
    assert d.scan("hace un año que vendo esto", ts=100) == []   # 不再误报
    assert d.scan("dijo la palabra ano", ts=200)                # 真出现才报


# ---- 正则条目：平台指南里的真实违规是「换个数字就是新句子」的模式 ----

def test_regex_entries_catch_numeric_weight_claims():
    """真实违规案例：「Pasé de 97 kilos a 82」——数字组合列不完，只能用模式。"""
    d = det([r"re:de \d+\s*kilos?\s*(a|hasta)\s*\d+"])
    hits = d.scan("pase de 97 kilos a 82 santo cielo", ts=100)
    assert hits and hits[0]["matched"] == "de 97 kilos a 82"


def test_regex_and_plain_terms_coexist():
    d = det(["quemagrasas", r"re:baj[eéoó]\s*\d+\s*kilos?"])
    assert d.count == 2
    assert len(d.terms) == 1 and len(d.patterns) == 1
    assert d.scan("esto es un quemagrasas", ts=100)
    d.reset_state()
    assert d.scan("mi cliente bajo 10 kilos", ts=200)


def test_invalid_regex_is_skipped_not_fatal():
    """词表是用户手写的，一个坏正则不能让整个检测挂掉。"""
    d = det(["re:[unclosed", "quemagrasas"])
    assert d.count == 1                      # 坏的被跳过，好的仍然生效
    assert d.scan("un quemagrasas natural", ts=100)


def test_safe_phrases_from_the_guide_do_not_alarm():
    """指南里明确列为「可以说」的表述不能误报——误报多了中控就不信报警了。"""
    d = det(["bajar de peso", "quemagrasas", r"re:baj[eéoó]\s*\d+\s*kilos?"])
    for safe in ("Te mantiene lleno por 4 horas",
                 "Contiene probioticos que apoyan la digestion",
                 "Fibra para saciedad",
                 "Algunos usuarios reportan sentirse mas ligeros"):
        d.reset_state()
        assert d.scan(safe, ts=100) == [], safe
