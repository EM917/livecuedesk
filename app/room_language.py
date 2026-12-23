"""这一场直播说不说西语。西语热词、墨西哥西语提示词用不用，都只在这里定。

词表的热词句（glossary.asr_prompt）是一句西语，Claude 字幕和弹幕的俚语提示词写着「主播多讲墨西哥西语」。
以前每一场都带，看日语、韩语直播时也带。现在按「主播语言」这一项定：

  * 设置里有西语（es，或默认的 es,en）：和以前一字不差，整场都带。标成英语的段也带：本机 es,en 旧场次里
    标成英语的 2,610 段，约 27% 其实大半是西语，按单段的标签定会漏掉它们；
  * 设置里是别的语言（ja、en、ko,ja …）：都不带；
  * 自动识别：开场时不知道是哪种语言，看识别出来的语言定，两样的偏向不一样：
      - 热词先带着，听满 WARMUP 段还几乎没有西语才拿掉，之后西语多起来就再带上。热词影响识别原文，
        违禁词检测跑在原文上，漏报比误报贵，所以拿不准时留着；
      - 提示词等真听到西语才用。它只影响译文，拿不准时用不提西语的那一版。
    识别语言的判断不看热词（两个后端都是先判语言、再带着提示词解码），所以带着热词听也不会把别的语言
    越听越像西语。

WARMUP / WINDOW / MIN_SHARE 是拿本机 14 场 es,en 旧场次回放定的（2026-12-23，只读日志，没跑模型）：把每段
重转之前判的语言当成自动识别会给的标签，25,810 段西语里没有一段会落在「热词拿掉了」的时候。窗口取 8 段、
占比不设下限时有 31 段（双语主播连着说十几段英语之后）。没有别的语言的旧场次可以回放，那一头没测过。
"""
from collections import deque

from .asr import _parse_language_spec

WARMUP = 12          # 有字的段听满这么多，才可能拿掉热词
WINDOW = 60          # 只看最近这么多段：换了主播、换了语言，几分钟内跟上
MIN_SHARE = 0.05     # 窗口里西语至少占这么多才算「说西语」，偶尔一段误判不算


def spanish_in_setting(source):
    """「主播语言」这一项里有没有西语：True / False；自动识别是 None。
    解析和识别器用同一个函数：写错的语言码、只剩一个有效码的列表，两边结论一样。"""
    forced, allowed, _primary = _parse_language_spec(source)
    if allowed:
        return "es" in allowed
    code = str(forced or "auto").strip().lower()
    return None if code == "auto" else code.split("-")[0] == "es"


class RoomLanguage:
    """一场一个。自动识别时每识别出一段有字的就 note() 一次；设置里写明语言的，note() 什么都不改。"""

    def __init__(self, source=None):
        self.fixed = spanish_in_setting(source)
        self._recent = deque(maxlen=WINDOW)

    @property
    def follows_audio(self):
        """要不要边听边定（自动识别）。"""
        return self.fixed is None

    def note(self, language):
        if self.fixed is None and language:
            self._recent.append(str(language).lower().split("-")[0] == "es")

    def _heard_spanish(self):
        return sum(self._recent) >= max(1, MIN_SHARE * len(self._recent))

    @property
    def hotwords(self):
        """西语热词句这一刻带不带。"""
        if self.fixed is not None:
            return self.fixed
        return len(self._recent) < WARMUP or self._heard_spanish()

    @property
    def spanish_prompts(self):
        """墨西哥西语那一版提示词这一刻用不用。"""
        if self.fixed is not None:
            return self.fixed
        return self._heard_spanish()
