# i18n: done
"""顶上持续提示在终端和运行日志（app/runlog.py）里的那一句：界面改短以前的原句，一个字不动。

界面上的字在各处的 L() 里，改短、分行都不影响这里；Pipeline._incident 的 log 参数收这里交出的句子。这里只有中文，
不上界面。传进来的数和时长照界面那边算好的给（L() 的结果按中文那一臂拼）。
"""

_NO_ERROR = "没有拿到错误信息"  # i18n: terminal


def clock_gap(span, duration, diverged, count):
    if diverged:
        text = "{} 电脑休眠或挂起了约 {}，程序没有运行，这段时间的直播没有监听。直播期间请接电源、不要合盖"  # i18n: terminal
    else:
        text = "{} 程序约 {}没有运行，这段时间的直播没有监听。直播期间请接电源、不要让电脑休眠"  # i18n: terminal
    text = text.format(span, duration)
    return "本场第 {} 次：{}".format(count, text) if count > 1 else text  # i18n: terminal


def quiet_audio(sec):
    return "已收到 {:.0f} 秒直播音频，但音量一直低于识别门限，没有送去识别；程序继续监听".format(sec)  # i18n: terminal


def gated_audio(duration, audio_sec, sent_sec):
    return ("近 {}收到 {:.0f} 秒直播音频，只有 {:.0f} 秒送去了识别，其余的音量一直低于识别门限；"  # i18n: terminal
            "程序继续监听").format(duration, audio_sec, sent_sec)  # i18n: terminal


def network(duration):
    return "本机连不上 www.tiktok.com，已 {}没有监听，网络恢复后自动重连".format(duration)  # i18n: terminal


def no_audio(duration, tail=None):
    """tail：期间晚到、检测过的时长；没有是 None。"""
    if tail is not None:
        return ("已 {}没有实时收到直播音频，期间只有晚到的 {}经过了检测。程序还在自动重试，"  # i18n: terminal
                "可以在 TikTok 上看一眼直播是否还在进行。").format(duration, tail)  # i18n: terminal
    return ("已 {}没收到直播音频，这段时间没有经过检测。程序还在自动重试，"  # i18n: terminal
            "可以在 TikTok 上看一眼直播是否还在进行。").format(duration)  # i18n: terminal


def coverage(duration, pct, breaks, tail=None):
    if tail is not None:
        return ("近 {0}只实时收到 {1}% 的直播音频，另有晚到的 {3}已检测，其余没有经过检测。"  # i18n: terminal
                "本场已中断 {2} 次。").format(duration, pct, breaks, tail)  # i18n: terminal
    return "近 {}只收到 {}% 的直播音频，缺的部分没有经过检测。本场已中断 {} 次。".format(duration, pct, breaks)  # i18n: terminal


def asr_load_fallback(backend, model, target):
    return ("识别模型（{}/{}）没能加载，已改用 CPU 识别（{}），较慢，可能积压。"  # i18n: terminal
            "关闭程序重新打开会重新尝试原来的识别模型").format(backend, model, target)  # i18n: terminal


def asr_gpu_fallback(target):
    return ("GPU 识别连续出错，已改用 CPU 识别（{}），较慢，可能积压。"  # i18n: terminal
            "关闭程序重新打开会重新尝试 GPU 识别").format(target)  # i18n: terminal


def audit_open(error):
    return ("本场审计日志没能创建（{}）——报警会显示，但不会留下任何证据"  # i18n: terminal
            "（见「记录与系统 > 启动自检」里的「审计日志」一行）").format(error or _NO_ERROR)  # i18n: terminal


def audit_failing(error):
    return ("审计日志写不进去（{}）——报警照常显示，但这段时间没有留下证据。"  # i18n: terminal
            "程序会继续重试，报警记录先留在内存里，能写入后补写").format(error or _NO_ERROR)  # i18n: terminal


def audit_recovered(gap):
    gap = gap or {}
    return ("审计日志在 {} 到 {} 之间写不进去：{} 条记录没有留下，{} 条（会话头/报警）"  # i18n: terminal
            "已补写。现在已恢复写入，日志里的 audit_gap 记录标出了这一段").format(  # i18n: terminal
                str(gap.get("from") or "")[11:19] or "?", str(gap.get("to") or "")[11:19] or "?",
                gap.get("lost_records", "?"), gap.get("retained_records", "?"))


def audit_unwritten(info):
    return ("审计日志从 {} 起写不进去，到这场监听结束也没有恢复（{}）：{} 条记录没有留下，"  # i18n: terminal
            "{} 条会话头/报警/会话尾没能补写。这段时间的报警只显示在了界面上").format(  # i18n: terminal
                str(info.get("since") or "")[11:19] or "?", info.get("error") or _NO_ERROR,
                info.get("lost", "?"), info.get("retained", "?"))


def audit_moved(path):
    return ("本场审计文件已不在原来的位置（{}）——之后的记录写进的是被移走的那个文件，它若已被删除，"  # i18n: terminal
            "这些记录会丢失。点「停止」再「开始翻译」会新建审计文件").format(path)  # i18n: terminal


def disk_low(free_gb):
    return "磁盘剩余 {:.1f} GB，满了以后审计日志会写不进去——请腾出磁盘空间".format(free_gb)  # i18n: terminal


def _engine_step(status):
    return "换一个引擎" if status == 404 else "重新填写密钥，或换一个引擎"  # i18n: terminal


def engine_rejected(what, status, retry_sec):
    return ("{}，字幕先显示原文（违禁词报警不受影响），程序每 {} 秒再试一次；"  # i18n: terminal
            "点「停止」后可以在「字幕 > 翻译引擎」里{}").format(what, retry_sec, _engine_step(status))  # i18n: terminal


def engine_settled(what, status):
    return ("{}，之后的字幕只显示了原文（违禁词报警不受影响）。下一场开始后会再试；"  # i18n: terminal
            "可以在「字幕 > 翻译引擎」里{}").format(what, _engine_step(status))  # i18n: terminal


def engine_no_workspace(label, status):
    return ("{} 返回 HTTP {}：Anthropic 说这把密钥没有绑定工作区，请求里要带工作区 ID。"  # i18n: terminal
            "字幕先显示原文（违禁词报警不受影响）。点「停止」后，可以在 Claude Console "  # i18n: terminal
            "新建一把选了工作区（例如 Default）的密钥、在「字幕 > 翻译引擎」里重新填写；"  # i18n: terminal
            "或者在「字幕 > 翻译引擎」里填上工作区 ID（wrkspc_ 开头，Console 的 "  # i18n: terminal
            "Workspaces 页面上有）").format(label, status)  # i18n: terminal


def engine_error(what):
    return "{}。字幕先显示原文（违禁词报警不受影响）；点「停止」后可以在「字幕 > 翻译引擎」里换一个引擎".format(what)  # i18n: terminal


def engine_no_output(label, streak, status, said):
    return ("{} 连续 {} 次没有译文，Ollama 返回 HTTP {}{}。字幕先显示原文"  # i18n: terminal
            "（违禁词报警不受影响）；点「停止」后可以在「字幕 > 翻译引擎」里换一个引擎").format(  # i18n: terminal
                label, streak, status, "：" + str(said) if said else "")  # i18n: terminal


def crash_resumed(sec, alerts_enabled):
    missing = "字幕和违禁词报警" if alerts_enabled else "字幕"  # i18n: terminal
    return "LiveCueDesk 刚才意外退出，已经接着听了。中间至少 {} 秒没有{}。".format(sec, missing)  # i18n: terminal


def crash_not_resumed(reason, minutes):
    """意外退出后重新打开、没有接着听。reason 同 pipeline_crash._crash_restart_text。"""
    if reason == "not_first_crash":
        return "LiveCueDesk {} 分钟里意外退出了不止一次，现在没在监听。要继续就点「开始翻译」。".format(minutes)  # i18n: terminal
    if reason in ("no_marker", "pid_mismatch"):
        return "LiveCueDesk 刚才意外退出过，已自动重新打开。"  # i18n: terminal
    return "LiveCueDesk 刚才意外退出，已经重新打开，现在没在监听。要继续就点「开始翻译」。"  # i18n: terminal


UPDATE_CRASHED = "更新过程中程序出错（{}）"  # i18n: terminal
TERMS_CHANGED = "违禁词表已修改，点「停止」再「开始翻译」后生效"  # i18n: terminal


def misplaced_terms(count, owner, variant, zh):
    return ("glossary.txt 里有 {} 条「{}」的专属词条（如 {} => {}），在其他主播的直播里会凭空冒出别家商品——"  # i18n: terminal
            "建议把它们移到 profiles/{}.txt").format(count, owner, variant, zh, owner)  # i18n: terminal


def settings_corrupt(backup):
    return "设置文件损坏，已备份为 {}；翻译引擎和密钥需要重新填写".format(backup)  # i18n: terminal


def settings_unreadable(path, why):
    return ("读不出设置文件 {}：{}。为了不盖掉里面原有的设置，在它能读出来之前，"  # i18n: terminal
            "改的设置都不会保存").format(path, why)  # i18n: terminal


def probe_failed(when, codes):
    return ("{} 检查时，TikTok 没有正常回应（{}）。不一定影响你这一场，"  # i18n: terminal
            "开播前先点一次「开始翻译」试试。").format(when, "、".join(str(c) for c in codes))  # i18n: terminal


AUTO_GOOGLE = ("本地翻译模型现在用不了，「自动」已改用 Google 免费接口继续翻译——注意：字幕文本会发送给 Google。"  # i18n: terminal
               "要换回本地模型，点「停止」后到「字幕 > 翻译引擎」。")  # i18n: terminal
QUOTA_GOOGLE = ("DeepL 免费额度已用完，且本机没有可用的本地模型，已自动改用 Google 免费接口继续翻译——"  # i18n: terminal
                "注意：字幕文本会发送给 Google。在 DeepL 升级/续费后重选 DeepL 即可回来。")  # i18n: terminal


def quota_local(engine):
    return "DeepL 免费额度已用完，本场已自动改用本地引擎（{}）继续翻译。在 DeepL 升级/续费后重选 DeepL 即可回来。".format(engine)  # i18n: terminal


def engine_replaced(what, new, old, status):
    """远程引擎被拒、本场改用本机的 new；old 是原来那个引擎的名字。"""
    back = "换好模型" if status == 404 else "重新填写密钥"  # i18n: terminal
    return "{}，本场已改用{}继续翻译。点「停止」后在「字幕 > 翻译引擎」里{}、重选 {} 即可回来。".format(what, new, back, old)  # i18n: terminal


# 在用的引擎会把字幕发给谁；不在这里的不外发（名单同 pipeline_engine._sent_half）
_SENT_TO = {"google": "字幕仍会发给 Google", "deepl": "字幕仍会发给 DeepL", "claude": "字幕仍会发给 Anthropic",  # i18n: terminal
            "openai": "字幕仍会发给这个接口的提供方"}  # i18n: terminal


def engine_pending(model, engine, name, live):
    """选了本地引擎、模型还没下好。engine 是在用引擎的代号（没有是 None），name 是它在终端里的名字
    （translator.terminal_label）；live 同 pipeline_engine._pending_engine_text。"""
    first = "这场先" if live else "先"  # i18n: terminal
    use = "{}用「{}」".format(first, name) if engine else first + "不翻译"  # i18n: terminal
    sent = "，" + _SENT_TO[engine] if engine in _SENT_TO else ""  # i18n: terminal
    return "{} 还没下好，{}{}。{}".format(model, use, sent, "停止后自动下载。" if live else "下好自动换上。")  # i18n: terminal


def no_key(engine):
    """建引擎时发现没填密钥（命令行点名了引擎）。"""
    return "还没有填 {} 密钥——在「字幕 > 翻译引擎」里填一次即可".format(engine)  # i18n: terminal


def no_key_fallback(engine, auto):
    """启动时：上次选的引擎没有密钥，先用「自动」。"""
    return ("上次选的翻译引擎 {} 还没有密钥，本次先用「{}」（没有本地模型时会用 Google）。"  # i18n: terminal
            "在「字幕 > 翻译引擎」里重新填一次密钥即可。").format(engine, auto)  # i18n: terminal
