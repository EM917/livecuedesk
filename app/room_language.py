"""这一场直播说不说西语。西语热词、墨西哥西语提示词用不用，都只在这里定。

词表的热词句（glossary.asr_prompt）是一句西语，Claude 字幕和弹幕的俚语提示词写着「主播多讲墨西哥西语」。
以前每一场都带，看日语、韩语直播时也带。现在按「主播语言」这一项定：

  * 设置里有西语（es，或默认的 es,en）：和以前一字不差，整场都带。标成英语的段也带：本机 es,en 旧场次里
    标成英语的 2,610 段，约 27% 其实大半是西语，按单段的标签定会漏掉它们；
  * 设置里是别的语言（ja、en、ko,ja …）：都不带；
  * 自动识别：开场时不知道是哪种语言，看识别出来的语言定：
      - 热词先带着，听满 WARMUP 段上了屏的字幕、最近 WINDOW 段里一段西语都没有，才拿掉。热词影响识别原文，
        违禁词检测跑在原文上，漏报比误报贵，所以拿不准时留着：被过滤掉的幻觉不算「听到了别的语言」，
        西语只要有字就算听到；
      - 拿掉以后又听到西语，马上带上，并且把这一段带着热词重听一遍（Pipeline._hear_again）。所以标成西语的
        段，不管开场放了多久音乐、说了多久英语，都是带着热词听出来的，和以前一样。代价是那一段多识别一次；
      - 提示词等真听到西语才用（弹幕不写语言，没听出来之前照旧用）。它只影响译文。
    识别语言的判断不看热词（两个后端都是先判语言、再带着提示词解码），所以带着热词听也不会把别的语言
    越听越像西语。

剩下没管到的：自动识别、热词已经拿掉时，说的是西语、却被标成别的语言的段。以前的 es,en 场次里有这种段，
那里热词一直带着，不受影响。WARMUP / WINDOW 用本机 14 场 es,en 旧场次回放过（2026-12-23，只读日志，没跑模型）；
没有别的语言的旧场次可以回放，那一头没测过。
"""
from collections import deque

from .asr import _parse_language_spec

WARMUP = 12          # 上了屏的段听满这么多，才可能拿掉热词
WINDOW = 60          # 只看最近这么多段：换了主播、换了语言，几分钟内跟上


def is_spanish(language):
    return str(language or "").lower().split("-")[0] == "es"


def spanish_in_setting(source):
    """「主播语言」这一项里有没有西语：True / False；自动识别是 None。
    解析和识别器用同一个函数：写错的语言码、只剩一个有效码的列表，两边结论一样。"""
    forced, allowed, _primary = _parse_language_spec(source)
    if allowed:
        return "es" in allowed
    code = str(forced or "auto").strip().lower()
    return None if code == "auto" else code.split("-")[0] == "es"


class RoomLanguage:
    """一场一个。自动识别时每识别完一段就 note() 一次；设置里写明语言的，note() 什么都不改。"""

    def __init__(self, source=None):
        self.fixed = spanish_in_setting(source)
        self._recent = deque(maxlen=WINDOW)

    @property
    def follows_audio(self):
        """要不要边听边定（自动识别）。"""
        return self.fixed is None

    def note(self, language, shown=True, heard=True):
        """shown：这一段有字幕上屏；heard：有字，哪怕后来被当成幻觉过滤掉。西语有字就算，别的语言上了屏才算。"""
        if self.fixed is not None or not language:
            return
        if is_spanish(language):
            if heard or shown:
                self._recent.append(True)
        elif shown:
            self._recent.append(False)

    @property
    def hotwords(self):
        """西语热词句这一刻带不带。"""
        if self.fixed is not None:
            return self.fixed
        return len(self._recent) < WARMUP or any(self._recent)

    @property
    def maybe_spanish(self):
        """还可能说西语：没听出来之前算可能。弹幕不写语言，看这个。"""
        return self.hotwords

    @property
    def spanish_prompts(self):
        """墨西哥西语那一版提示词这一刻用不用。"""
        if self.fixed is not None:
            return self.fixed
        return any(self._recent)
