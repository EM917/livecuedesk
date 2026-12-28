"""界面改短以后，终端和运行日志里照旧是改之前的原句（app/incident_log.py、login_log.py、selfcheck_log.py、dialog_log.py）：
逐字钉着，界面上的字不在这里管。各处真打出来的那一行，在各自的测试里另外抓输出对（terminal 字样的那几条）。"""
import ast
import os
import re
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

from app import browser_login as bl
from app import dialog_log, login_log, selfcheck, selfcheck_log
from app import incident_log as log
from app.i18n import L, with_detail
from app.pipeline import Pipeline
from app.server import CaptionServer
from app.translator import terminal_label
from tests.helpers import run

ROOT = Path(__file__).resolve().parent.parent


@pytest.mark.parametrize("line, want", [
    (log.clock_gap("20:10–20:33", L("23 分钟", "23 min"), True, 1),
     "20:10–20:33 电脑休眠或挂起了约 23 分钟，程序没有运行，这段时间的直播没有监听。直播期间请接电源、不要合盖"),
    (log.clock_gap("20:10–20:33", "23 分钟", False, 2),
     "本场第 2 次：20:10–20:33 程序约 23 分钟没有运行，这段时间的直播没有监听。直播期间请接电源、不要让电脑休眠"),
    (log.quiet_audio(61.2), "已收到 61 秒直播音频，但音量一直低于识别门限，没有送去识别；程序继续监听"),
    (log.gated_audio("5 分钟", 300.0, 42.0),
     "近 5 分钟收到 300 秒直播音频，只有 42 秒送去了识别，其余的音量一直低于识别门限；程序继续监听"),
    (log.network("3 分钟"), "本机连不上 www.tiktok.com，已 3 分钟没有监听，网络恢复后自动重连"),
    (log.no_audio("3 分钟"), "已 3 分钟没收到直播音频，这段时间没有经过检测。程序还在自动重试，可以在 TikTok 上看一眼直播是否还在进行。"),
    (log.no_audio("3 分钟", "20 秒"),
     "已 3 分钟没有实时收到直播音频，期间只有晚到的 20 秒经过了检测。程序还在自动重试，可以在 TikTok 上看一眼直播是否还在进行。"),
    (log.coverage("5 分钟", 60, 4), "近 5 分钟只收到 60% 的直播音频，缺的部分没有经过检测。本场已中断 4 次。"),
    (log.coverage("5 分钟", 60, 4, "20 秒"),
     "近 5 分钟只实时收到 60% 的直播音频，另有晚到的 20 秒已检测，其余没有经过检测。本场已中断 4 次。"),
    (log.asr_load_fallback("mlx", "turbo", "ct2/turbo/cpu"),
     "识别模型（mlx/turbo）没能加载，已改用 CPU 识别（ct2/turbo/cpu），较慢，可能积压。关闭程序重新打开会重新尝试原来的识别模型"),
    (log.asr_gpu_fallback("ct2/turbo/cpu"),
     "GPU 识别连续出错，已改用 CPU 识别（ct2/turbo/cpu），较慢，可能积压。关闭程序重新打开会重新尝试 GPU 识别"),
    (log.audit_open(None),
     "本场审计日志没能创建（没有拿到错误信息）——报警会显示，但不会留下任何证据（见「记录与系统 > 启动自检」里的「审计日志」一行）"),
    (log.audit_failing("OSError: x"),
     "审计日志写不进去（OSError: x）——报警照常显示，但这段时间没有留下证据。程序会继续重试，报警记录先留在内存里，能写入后补写"),
    (log.audit_recovered({"from": "2026-12-24T20:10:11", "to": "2026-12-24T20:12:13", "lost_records": 3, "retained_records": 2}),
     "审计日志在 20:10:11 到 20:12:13 之间写不进去：3 条记录没有留下，2 条（会话头/报警）已补写。现在已恢复写入，"
     "日志里的 audit_gap 记录标出了这一段"),
    (log.audit_unwritten({"since": "2026-12-24T20:10:11", "error": "OSError: x", "lost": 3, "retained": 2}),
     "审计日志从 20:10:11 起写不进去，到这场监听结束也没有恢复（OSError: x）：3 条记录没有留下，2 条会话头/报警/会话尾没能补写。"
     "这段时间的报警只显示在了界面上"),
    (log.audit_moved("/a/b.jsonl"),
     "本场审计文件已不在原来的位置（/a/b.jsonl）——之后的记录写进的是被移走的那个文件，它若已被删除，这些记录会丢失。"
     "点「停止」再「开始翻译」会新建审计文件"),
    (log.disk_low(1.25), "磁盘剩余 1.2 GB，满了以后审计日志会写不进去——请腾出磁盘空间"),
    (log.engine_rejected("Claude 返回 HTTP 401", 401, 60),
     "Claude 返回 HTTP 401，字幕先显示原文（违禁词报警不受影响），程序每 60 秒再试一次；点「停止」后可以在「字幕 > 翻译引擎」里"
     "重新填写密钥，或换一个引擎"),
    (log.engine_settled("Claude 返回 HTTP 404（模型 m）", 404),
     "Claude 返回 HTTP 404（模型 m），之后的字幕只显示了原文（违禁词报警不受影响）。下一场开始后会再试；"
     "可以在「字幕 > 翻译引擎」里换一个引擎"),
    (log.engine_error("Claude 返回 HTTP 400（模型 m）：x"),
     "Claude 返回 HTTP 400（模型 m）：x。字幕先显示原文（违禁词报警不受影响）；点「停止」后可以在「字幕 > 翻译引擎」里换一个引擎"),
    (log.engine_no_output("Gemma", 3, 500, ""),
     "Gemma 连续 3 次没有译文，Ollama 返回 HTTP 500。字幕先显示原文（违禁词报警不受影响）；点「停止」后可以在「字幕 > 翻译引擎」里"
     "换一个引擎"),
    (log.crash_resumed(12, True), "LiveCueDesk 刚才意外退出，已经接着听了。中间至少 12 秒没有字幕和违禁词报警。"),
    (log.crash_resumed(12, False), "LiveCueDesk 刚才意外退出，已经接着听了。中间至少 12 秒没有字幕。"),
    (log.crash_not_resumed("not_first_crash", 10), "LiveCueDesk 10 分钟里意外退出了不止一次，现在没在监听。要继续就点「开始翻译」。"),
    (log.crash_not_resumed("no_marker", 10), "LiveCueDesk 刚才意外退出过，已自动重新打开。"),
    (log.crash_not_resumed("pid_mismatch", 10), "LiveCueDesk 刚才意外退出过，已自动重新打开。"),
    (log.crash_not_resumed("stale_beat", 10), "LiveCueDesk 刚才意外退出，已经重新打开，现在没在监听。要继续就点「开始翻译」。"),
    (log.UPDATE_CRASHED.format("KeyError"), "更新过程中程序出错（KeyError）"),
    (log.TERMS_CHANGED, "违禁词表已修改，点「停止」再「开始翻译」后生效"),
    (log.misplaced_terms(2, "brisa", "la toalla", "示例毛巾"),
     "glossary.txt 里有 2 条「brisa」的专属词条（如 la toalla => 示例毛巾），在其他主播的直播里会凭空冒出别家商品——"
     "建议把它们移到 profiles/brisa.txt"),
    (log.settings_corrupt("settings.json.bad-1"), "设置文件损坏，已备份为 settings.json.bad-1；翻译引擎和密钥需要重新填写"),
    (log.settings_unreadable("/a/settings.json", "Permission denied"),
     "读不出设置文件 /a/settings.json：Permission denied。为了不盖掉里面原有的设置，在它能读出来之前，改的设置都不会保存"),
    (log.probe_failed("12-24 20:10", ["HTTP 502", L("没在时限内回话", "No reply in time")]),
     "12-24 20:10 检查时，TikTok 没有正常回应（HTTP 502、没在时限内回话）。不一定影响你这一场，开播前先点一次「开始翻译」试试。"),
    (log.AUTO_GOOGLE, "本地翻译模型现在用不了，「自动」已改用 Google 免费接口继续翻译——注意：字幕文本会发送给 Google。"
                      "要换回本地模型，点「停止」后到「字幕 > 翻译引擎」。"),
    (log.QUOTA_GOOGLE, "DeepL 免费额度已用完，且本机没有可用的本地模型，已自动改用 Google 免费接口继续翻译——注意：字幕文本会发送给 "
                       "Google。在 DeepL 升级/续费后重选 DeepL 即可回来。"),
    (log.quota_local("hymt2"), "DeepL 免费额度已用完，本场已自动改用本地引擎（hymt2）继续翻译。在 DeepL 升级/续费后重选 DeepL 即可回来。"),
    (log.engine_replaced("Claude 返回 HTTP 401", "本地 Hy-MT2 1.8B", "Claude", 401),
     "Claude 返回 HTTP 401，本场已改用本地 Hy-MT2 1.8B继续翻译。点「停止」后在「字幕 > 翻译引擎」里重新填写密钥、重选 Claude 即可回来。"),
    (log.engine_replaced("Claude 返回 HTTP 404（模型 m）", "本地 TranslateGemma", "Claude", 404),
     "Claude 返回 HTTP 404（模型 m），本场已改用本地 TranslateGemma继续翻译。点「停止」后在「字幕 > 翻译引擎」里换好模型、"
     "重选 Claude 即可回来。"),
    (log.engine_no_workspace("Claude", 400),
     "Claude 返回 HTTP 400：Anthropic 说这把密钥没有绑定工作区，请求里要带工作区 ID。字幕先显示原文（违禁词报警不受影响）。"
     "点「停止」后，可以在 Claude Console 新建一把选了工作区（例如 Default）的密钥、在「字幕 > 翻译引擎」里重新填写；"
     "或者在「字幕 > 翻译引擎」里填上工作区 ID（wrkspc_ 开头，Console 的 Workspaces 页面上有）"),
    (log.engine_pending("Hy-MT2 7B", "google", "Google 免费接口", False),
     "Hy-MT2 7B 还没下好，先用「Google 免费接口」，字幕仍会发给 Google。下好自动换上。"),
    (log.engine_pending("Hy-MT2 7B", "deepl", "DeepL", True), "Hy-MT2 7B 还没下好，这场先用「DeepL」，字幕仍会发给 DeepL。停止后自动下载。"),
    (log.engine_pending("Hy-MT2 7B", "claude", "Claude", False),
     "Hy-MT2 7B 还没下好，先用「Claude」，字幕仍会发给 Anthropic。下好自动换上。"),
    (log.engine_pending("Hy-MT2 7B", "openai", terminal_label("openai"), True),
     "Hy-MT2 7B 还没下好，这场先用「OpenAI」，字幕仍会发给这个接口的提供方。停止后自动下载。"),
    (log.engine_pending("Hy-MT2 7B", "gemma", "本地 TranslateGemma", False), "Hy-MT2 7B 还没下好，先用「本地 TranslateGemma」。下好自动换上。"),
    (log.engine_pending("Hy-MT2 7B", "gemma", "本地 TranslateGemma", True), "Hy-MT2 7B 还没下好，这场先用「本地 TranslateGemma」。停止后自动下载。"),
    (log.engine_pending("Hy-MT2 7B", None, "", False), "Hy-MT2 7B 还没下好，先不翻译。下好自动换上。"),
    (log.engine_pending("Hy-MT2 7B", None, "", True), "Hy-MT2 7B 还没下好，这场先不翻译。停止后自动下载。"),
    (log.no_key("DeepL"), "还没有填 DeepL 密钥——在「字幕 > 翻译引擎」里填一次即可"),
    (log.no_key_fallback(terminal_label("openai"), terminal_label("auto")),
     "上次选的翻译引擎 OpenAI 还没有密钥，本次先用「自动」（没有本地模型时会用 Google）。在「字幕 > 翻译引擎」里重新填一次密钥即可。"),
    (log.no_key_fallback("DeepL", "自动"),
     "上次选的翻译引擎 DeepL 还没有密钥，本次先用「自动」（没有本地模型时会用 Google）。在「字幕 > 翻译引擎」里重新填一次密钥即可。"),
    (login_log.browser_only(3),
     "TikTok 不把这个直播间的流地址给程序（代码 4003110）。已自动重试 3 次，原因 TikTok 不说明；有时过一会儿再点「开始翻译」就好，"
     "有时整场都不给。想现在就看：把直播间链接和浏览器里的 .flv 地址一起粘进来（中间空格隔开），一次约两周有效。"
     "也可以在浏览器里打开这个直播间，看看主播是不是在播。"),
    (login_log.no_login({}), "没找到能读登录的浏览器。要登录才能看的直播间可能连不上，别的照常。"),
    (login_log.no_login({"safari": bl.NOT_LOGGED_IN}, {"chrome": bl.OK}),
     "Safari 里没有 TikTok 登录，去登录一下。这次用了 Chrome 里的 TikTok 登录。要登录才能看的直播间可能连不上，别的照常。"),
    (login_log.no_login({"safari": bl.NO_DATA}), "没找到 Safari 的登录数据，去那里登录一下 TikTok。要登录才能看的直播间可能连不上，别的照常。"),
    (login_log.no_login({"safari": bl.READABLE}),
     "看不出 Safari 里有没有登录 TikTok，没登录就去登录一下。要登录才能看的直播间可能连不上，别的照常。"),
    (login_log.no_login({"chrome": bl.CANNOT_DECRYPT}),
     "Chrome 里的 TikTok 登录没能解开。要登录才能看的直播间可能连不上，别的照常。再点一次「开始翻译」，弹出「钥匙串」框"
     "（要访问「Chrome Safe Storage」）时，输入这台电脑的密码，点「始终允许」。"),
    (login_log.no_login({"chrome": bl.KEYCHAIN_WAIT}),
     "读 Chrome 里的 TikTok 登录，没等到结果。要登录才能看的直播间可能连不上，别的照常。屏幕上有「钥匙串」框的话，点「始终允许」再试。"),
    (login_log.no_login({"safari": "error:Boom"}), "读 Safari 里的 TikTok 登录时出错（Boom）。要登录才能看的直播间可能连不上，别的照常。"),
    (dialog_log.INSTALL_BUSY, "另一份 LiveCueDesk 还在装组件，等它装完再打开。"),
    (dialog_log.FFMPEG_MISSING, "找不到 ffmpeg，重开程序会自动补装。"),
    (dialog_log.ASR_MISSING, "语音识别的组件没装好，重开程序会自动补装。"),
    (dialog_log.REOPEN_BY_HAND, "已退回更新前的版本，但没能自动重开。请再打开一次 LiveCueDesk。"),
    (dialog_log.backend_crashed("boom"), "后台服务异常退出：boom"),
    (dialog_log.rolled_back("1.0.0", "v1.1.0"), "新版 v1.1.0 开了两次，字幕界面都没连上，已退回 v1.0.0，马上重新打开。"),
])
def test_the_terminal_lines_are_the_ones_from_before_the_screen_was_shortened(line, want):
    assert line == want and "\n" not in line


_FAILED = "组件没装完。\n看看网络，再打开程序，会接着装。"
_WAIT = "\n装好窗口会自己打开，先别再点开程序。"
_SPACE = "\n组件约 1.4 GB，语音和翻译模型另要约 4 GB。腾点空间再打开，会接着装。"
_THIS_ONE = "\n要用这个文件夹里的这份，先退出它，再打开一次。"


def _found(same, version=None):
    return SimpleNamespace(same=same, version=version)


@pytest.mark.parametrize("text, want", [
    (dialog_log.installing(), "第一次用，正在装组件，大约 2–5 分钟。" + _WAIT),
    (dialog_log.installing("3.12", "3.13", True), "Python 从 3.12 换成了 3.13，正在重装组件，大约 2–5 分钟。" + _WAIT),
    (dialog_log.installing("3.13", "3.13", True), "缺了些组件，正在补装，大约 2–5 分钟。" + _WAIT),
    (dialog_log.installing("3.13", "3.13", True, True), "组件有更新，正在补装，一般不到一分钟。" + _WAIT),
    (dialog_log.REBUILD_BLOCKED, "程序还开着，这次没装组件。\n先退出它，再打开。"),
    (dialog_log.INSTALL_FAILED, _FAILED),
    (dialog_log.PARTS_MISSING, "组件没装全，程序打不开。\n看看网络，再打开程序，会接着装。"),
    (dialog_log.pip_missing(True), "缺少安装工具 pip，补装没成功。\n下次打开程序会自动重装组件，约 1.4 GB，要联网。"),
    (dialog_log.pip_missing(False),
     "缺少安装工具 pip，补装没成功。\n删掉程序文件夹里的 .venv，再打开程序，组件会重装，约 1.4 GB，要联网。"),
    (dialog_log.disk_full(2.34), "磁盘空间不够，组件没装完，现在剩 2.3 GB。" + _SPACE),
    (dialog_log.disk_full(), "磁盘空间不够，组件没装完。" + _SPACE),
    (dialog_log.no_packages("3.9", ("3.12", "3.13")),
     "没找到适合 Python 3.9 的安装包。\n装 Python 3.12 或 3.13，删掉程序文件夹里的 .venv，再用新装的 Python 运行一次 main.py"
     "（例如 python3.13 main.py）。"),
    (dialog_log.server_unreachable(), "组件没装完，连不上下载服务器。\n看看网络，再打开程序，会接着装。"),
    (dialog_log.package_not_found(True), "组件没装完，有的安装包没找到。\n再打开程序会重试，还不行就把下面的记录发给开发者。"),
    (dialog_log.package_not_found(False), "组件没装完，有的安装包没找到。\n再打开程序会重试。"),
    (dialog_log.ports_taken(8765, 8774), "启动不了，端口 8765–8774 都被占了。\n关掉占用它们的程序再打开。"),
    (dialog_log.other_install(_found(False, "0.19.0")), "打开的是另一个文件夹里的 v0.19.0，它本来就开着。" + _THIS_ONE),
    (dialog_log.other_install(_found(False)), "打开的是另一个文件夹里的那份，它本来就开着。" + _THIS_ONE),
    (dialog_log.other_install(_found(None), link_not_started=True),
     "程序已经开着，打开的是那一份，看不出是不是这个文件夹里的。" + _THIS_ONE
     + "\n\n程序已经开着，直播间没有自动开始。\n在那个窗口里贴上地址，点「开始翻译」。"),
    (dialog_log.other_install(_found(True, "1.0"), link_not_started=True),
     "程序已经开着，直播间没有自动开始。\n在那个窗口里贴上地址，点「开始翻译」。"),
    (dialog_log.other_install(_found(True, "1.0")), None),
])
def test_the_dialog_lines_in_the_terminal_are_the_ones_from_before(text, want):
    """对话框的原句本来就分行，照旧分行。"""
    assert text == want


@pytest.mark.parametrize("terminal", [False, True])
@pytest.mark.parametrize("buttons", [False, True])
def test_the_full_disk_access_steps_in_the_terminal_are_the_ones_from_before(monkeypatch, terminal, buttons):
    monkeypatch.setattr(bl, "fda_targets", lambda *a, **k: ["/x/python3.13", "/y/python3"])
    monkeypatch.setattr(bl, "started_from_terminal", lambda *a, **k: terminal)
    named = "列表里它叫 python3.13、python3。"
    paths = ["「/x/python3.13」", "「/y/python3」"]
    if buttons:
        steps = ["1. 点「打开完全磁盘访问设置」。",
                 "2. 点「在访达里选中 Python」，把选中的文件拖进列表，打开它的开关（每个都做一遍）。"] + paths + [named]
        steps += ["你是从终端启动的，还要点「在访达里选中终端」，把「终端」也拖进列表，打开开关。"] if terminal else []
    else:
        steps = ["给 Python 打开「完全磁盘访问权限」：", "1. 打开「系统设置」→「隐私与安全性」→「完全磁盘访问权限」。",
                 "2. 点「+」，按 ⌘⇧G，粘贴下面的路径，回车，点「打开」，再打开它的开关（每个都做一遍）："] + paths + [
                 named + ("「终端」也这样加，路径是「{}」。".format(bl.TERMINAL_APP) if terminal else "")]
    steps += ["3. 退出 LiveCueDesk，再从终端打开（比如双击 Start.command）。系统要重开「终端」就照做。" if terminal
              else "3. 按 ⌘Q 退出 LiveCueDesk，再打开。",
              "加过了、开关也开着还不行，就在列表里选中它，点「−」删掉，重做第 2 步。",
              "这个权限给的是 Python，用它跑的别的脚本也能读这台电脑上受保护的数据。不用了就把开关关掉。"]
    login = {"safari": bl.BLOCKED, "chrome": bl.KEYCHAIN_WAIT}
    assert login_log.no_login(login, {"edge": bl.OK}, buttons=buttons).split("\n") == [
        "读不到 Safari 里的 TikTok 登录，系统没给权限。", "要登录才能看的直播间可能连不上，别的照常。",
        "这次用了 Edge 里的 TikTok 登录。"] + steps + ["屏幕上有「钥匙串」框的话，点「始终允许」再试。"]
    if buttons:
        return
    head = ("TikTok 不把这个直播间的流地址给程序（代码 4003110）。已自动重试 3 次，原因 TikTok 不说明；"
            "有时过一会儿再点「开始翻译」就好，有时整场都不给。")
    tail = ("想现在就看：把直播间链接和浏览器里的 .flv 地址一起粘进来（中间空格隔开），一次约两周有效。"
            "也可以在浏览器里打开这个直播间，看看主播是不是在播。")
    assert login_log.browser_only(3, {"safari": bl.BLOCKED, "chrome": bl.OK}, ("safari",)).split("\n") == [
        head, "已借用 Chrome 里的 TikTok 登录再试，TikTok 仍然没有给出流地址。借用浏览器里的 TikTok 登录时观察到——"
              "Safari：系统没给权限。"] + steps + [tail]
    assert login_log.browser_only(3, {"safari": bl.BLOCKED, "chrome": bl.NOT_LOGGED_IN}).split("\n") == [
        head, "借用浏览器里的 TikTok 登录时观察到——Safari：系统没给权限；Chrome：没看到 TikTok 登录。"] + steps + [
        "在 Safari 或 Chrome 里登录一次 TikTok。", tail]


def _row(name, detail, **kw):
    return selfcheck._check(selfcheck.NAMES[name], selfcheck.FAIL, detail, **kw)


_REOPEN = "重开程序，会自动补装。"


@pytest.mark.parametrize("name, detail, fix", [
    ("ffmpeg", "找不到 ffmpeg，收不到直播声音。", _REOPEN),
    ("ffmpeg", "ffmpeg 跑不起来，收不到直播声音。",
     "macOS 提示「无法验证开发者」的话，在「系统设置」→「隐私与安全性」里放行。还不行就用 brew install ffmpeg 装一个。"),
    ("denoise", "降噪没装好，背景音乐会影响识别。", "下次点「开始翻译」会再下一次。还是这样就反馈给开发者。"),
    ("denoise", "降噪用不了，背景音乐会影响识别。", "删掉程序文件夹里的 models/bd.rnnn，再点「开始翻译」，会重新下载。"),
    ("asr", "语音模型没加载成，这场没有字幕和违禁词报警。", "看看网络和磁盘空间，再点「开始翻译」。还不行就重开程序。"),
    ("asr", selfcheck._ASR_MISSING, "重开程序，会自动补装。一直这样就反馈给开发者。"),
    ("asr", "硬件探测失败：boom", "硬件探测失败：boom"),                       # 原来就没有办法，写的是看到的
    ("translator", "本地 Hy-MT2 7B 的模型 m 还没下好，字幕先显示原文，违禁词报警照常。",
     "模型没在直播时会自动下载，进度在首页。不想等，就在「字幕 > 翻译引擎」里换一个引擎。"),
    ("translator", "Claude 还没有密钥。", "在「字幕 > 翻译引擎」里填密钥。没有密钥就选「自动」。"),
    ("translator", "Claude 不认这把密钥（代码 401）。", "在「字幕 > 翻译引擎」里重填密钥。"),
    ("translator", selfcheck.WORKSPACE_MISSING_TEXT,
     "两个办法选一个：\n1. 去 Claude Console 新建一把选了工作区（比如 Default）的密钥，填进「字幕 > 翻译引擎」里。\n"
     "2. 把工作区 ID 填进「字幕 > 翻译引擎」里。ID 是 wrkspc_ 开头，在 Console 的 Workspaces 页面上。"),
    ("translator", "Claude 里没有模型 m（代码 404）。", "在「字幕 > 翻译引擎」里换一个引擎。"),
    ("translator", "DeepL 连不上（boom）。", "检查密钥和网络，或者换成本地 Hy-MT2。"),
    ("watchlist", "terms.txt 读不出来（boom），不会报警。", "看看这个文件打不打得开，再点「停止」再「开始翻译」。"),
    ("watchlist", "违禁词表是空的，不会报警。", "在程序文件夹里的 banned_terms.txt 里加词，一行一个，再点「开始翻译」。"),
    ("watchlist", "词表里的词都匹配不上，不会报警。第 1 行「é」匹配不上：x", "按提示改好 terms.txt 后点「停止」再「开始翻译」"),
    ("resolver", "缺一个查流地址的组件（yt-dlp）。", _REOPEN),
    ("disk", "只剩 2.0 GB，装全要约 6 GB。", "腾点空间再重开。程序占了多少在「记录与系统 > 磁盘空间」里看。"),
    ("comments", "这一项没能检查完（boom）——它是好是坏都不知道", "把这条信息反馈给开发者；这不影响其它功能"),
])
def test_the_startup_check_notice_in_the_terminal_keeps_the_old_fix(name, detail, fix):
    old = {"ffmpeg": "音频组件 ffmpeg"}.get(name, str(selfcheck.NAMES[name]))
    assert selfcheck_log.incident([_row(name, detail, state="x", more=["界面上的说法"])], "terms.txt") \
        == "自检：{} 未生效——{}".format(old, fix)


@pytest.mark.parametrize("platform, state, fix", [
    ("darwin", "Ollama 未运行", "程序会自动打开 Ollama。一直没好，就自己打开它，再在「字幕 > 翻译引擎」里点一次「保存」。"),
    ("darwin", "Ollama 未安装",
     "1. 去 ollama.com 下载 Ollama（约 179 MB）。\n2. 拖进「应用程序」，打开一次。\n3. 重开 LiveCueDesk，翻译模型会自动下载。"),
    ("win32", "Ollama 未安装",
     "1. 去 ollama.com 下载并装好 Ollama（约 1.5 GB，要管理员权限）。\n2. 重开 LiveCueDesk，翻译模型会自动下载。"),
    ("linux", "Ollama 未安装", "1. 照 ollama.com 上的说明装好 Ollama。\n2. 重开 LiveCueDesk，翻译模型会自动下载。"),
])
def test_the_ollama_fix_in_the_terminal_follows_what_the_check_saw(monkeypatch, platform, state, fix):
    row = selfcheck._ollama_down("本地 Hy-MT2 7B", (state, ["界面上的说法"]))
    monkeypatch.setattr(sys, "platform", platform)
    assert selfcheck_log.incident([row]) == "自检：翻译引擎 未生效——" + fix


def test_the_audit_log_fix_in_the_terminal_is_the_command_or_the_windows_advice(monkeypatch):
    row = _row("audit", "写不进去（boom），有没有漏报事后查不了。")
    if os.name != "nt":
        assert selfcheck_log.incident([row]) == ("自检：审计日志 未生效——在「终端」里运行这条命令：\n"
                                                 + selfcheck._audit_fix(False))
    monkeypatch.setattr(selfcheck_log, "os", SimpleNamespace(name="nt"))
    assert selfcheck_log.incident([row]) == ("自检：审计日志 未生效——把程序文件夹移出「文档」和「桌面」，"
                                             "或者在「受控文件夹访问」里允许 python。")


def test_several_broken_checks_are_listed_by_their_old_names():
    rows = [_row("ffmpeg", "x"), _row("glossary", "x"), _row("browser_login", "x"), _row("asr", "x")]
    assert selfcheck_log.incident(rows) == "自检：4 项未生效（音频组件 ffmpeg、领域词表、浏览器登录态、语音识别）"


def test_every_failing_check_has_its_old_fix():
    """app/selfcheck.py 里每一处「不能用」的行，selfcheck_log.FIXES 都认得出；没有办法的只有硬件探测那一行。"""
    tree = ast.parse((ROOT / "app/selfcheck.py").read_text(encoding="utf-8"))
    details = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and getattr(node.func, "id", "") == "_check" \
                and isinstance(node.args[1], ast.Name) and node.args[1].id == "FAIL":
            arg = node.args[2]
            details.append(str(getattr(selfcheck, arg.id)) if isinstance(arg, ast.Name) else
                           "".join(n.value for n in ast.walk(arg) if isinstance(n, ast.Constant) and isinstance(n.value, str)
                                   and re.search("[一-鿿]", n.value)))
    assert len(details) >= 18
    missed = [d for d in details if not any(mark in d for _name, mark, _fix in selfcheck_log.FIXES)]
    assert missed == ["硬件探测失败：{}"]
    assert {name for name, _mark, _fix in selfcheck_log.FIXES if name} <= {str(n) for n in selfcheck.NAMES.values()}


def _main_function(name):
    tree = ast.parse((ROOT / "main.py").read_text(encoding="utf-8"))
    return tree, next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == name)


def test_main_prints_the_original_line_and_shows_the_short_one(monkeypatch, capsys):
    """main.py 不能 import（一 import 就装环境）：把两个函数抠出来跑。CI 环境下只打印、不弹框。"""
    monkeypatch.setenv("CI", "1")
    space = {"os": os, "sys": sys, "_close_launch_dialog": lambda: None}
    for name in ("_info_dialog", "_fail_alert"):
        exec(compile(ast.Module(body=[_main_function(name)[1]], type_ignores=[]), "main.py", "exec"), space)
    space["_info_dialog"]("新字", log=dialog_log.installing())
    space["_info_dialog"]("没改过的字")
    space["_fail_alert"]("新字", "详细记录：/l/b.log", log=dialog_log.INSTALL_FAILED)
    space["_fail_alert"]("没改过的字")
    assert capsys.readouterr().out == (
        "第一次用，正在装组件，大约 2–5 分钟。\n装好窗口会自己打开，先别再点开程序。\n没改过的字\n"
        "⚠️ 组件没装完。\n看看网络，再打开程序，会接着装。\n详细记录：/l/b.log\n⚠️ 没改过的字\n")


def test_every_dialog_in_main_hands_the_terminal_its_own_line():
    tree, first_run = _main_function("_first_run_dialog")
    calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call)
             and getattr(n.func, "id", "") in ("_info_dialog", "_fail_alert")]
    assert len(calls) >= 12
    assert not [n.lineno for n in calls if not any(k.arg == "log" for k in n.keywords)]
    assert [a.arg for a in first_run.args.args] == ["text", "log"]
    shown = [n for n in ast.walk(tree) if isinstance(n, ast.Call) and getattr(n.func, "id", "") == "_first_run_dialog"]
    assert shown and all(len(n.args) == 2 for n in shown)


def _calls(node, name):
    return [n for n in ast.walk(node) if isinstance(n, ast.Call)
            and name in (getattr(n.func, "id", ""), getattr(n.func, "attr", ""))]


def test_main_prints_the_old_lines_for_missing_parts():
    """缺组件、不带链接启动时逐条直接 print：said 里只收 dialog_log 的原句，打印的就是 said，不是给弹框的 missing。"""
    _tree, main = _main_function("main")
    said = [n for n in _calls(main, "append") if getattr(n.func.value, "id", "") == "said"]
    assert [ast.unparse(n.args[0]) for n in said] == ["dialog_log.FFMPEG_MISSING", "dialog_log.ASR_MISSING"]
    shown = [n for n in _calls(main, "append") if getattr(n.func.value, "id", "") == "missing"]
    loops = [n for n in ast.walk(main) if isinstance(n, ast.For) and _calls(n, "print")
             and getattr(n.iter, "id", "") in ("said", "missing")]
    assert len(shown) >= len(said) and [n.iter.id for n in loops] == ["said"]
    (printed,) = _calls(loops[0], "print")
    assert ast.unparse(printed.args[0]) == "'⚠️ ' + " + loops[0].target.id


def test_main_prints_the_old_line_when_the_saved_engine_has_no_key():
    """上次选的引擎没有密钥：终端打 no_key_fallback（名字用终端的叫法），新短句 warn 只交给界面。"""
    _tree, main = _main_function("main")
    (guard,) = [n for n in ast.walk(main) if isinstance(n, ast.If) and getattr(n.test, "id", "") == "warn"]
    (printed,) = _calls(guard, "print")
    prefix, line = printed.args[0].left, printed.args[0].right
    assert prefix.value == "[警告] " and line.func.id == "no_key_fallback"
    assert [n.func.id for n in line.args] == ["terminal_label", "terminal_label"]
    everywhere = [n for p in _calls(main, "print") for n in ast.walk(p) if getattr(n, "id", "") == "warn"]
    assert everywhere == []


def test_the_terminal_gets_the_log_line_and_the_page_gets_the_short_one(capsys):
    p = Pipeline.__new__(Pipeline)
    p.server = CaptionServer(port=8765)
    shown = with_detail(L("网络：无法连接 TikTok", "Network: Can’t reach TikTok"), L("详情。", "More."))
    run(p._incident("session:network", "error", shown, log=log.network("3 分钟")))
    assert capsys.readouterr().out == "[提示] " + log.network("3 分钟") + "\n"
    assert p.server.config["incidents"]["session:network"]["text"] == shown


# 直播中会挂出来的那些文件：每一条持续提示都要带 log。还没补原句的在这里列着，补一条删一条（只许变少，现在是空的）
_NO_LOG_YET = {"app/pipeline.py": set(), "app/pipeline_crash.py": set(), "app/pipeline_stream.py": set(),
               "app/pipeline_probe.py": set(), "app/pipeline_engine.py": set(),
               "app/pipeline_flash_remind.py": set()}


@pytest.mark.parametrize("path", sorted(_NO_LOG_YET))
def test_every_live_page_notice_carries_its_terminal_line(path):
    source = (ROOT / path).read_text(encoding="utf-8")
    missing = set()
    for node in ast.walk(ast.parse(source)):
        if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "_incident"):
            continue
        cleared = isinstance(node.args[1], ast.Constant) and node.args[1].value == "clear"
        if not cleared and not any(k.arg == "log" for k in node.keywords):
            missing.add(ast.get_source_segment(source, node.args[0]).replace("'", '"'))
    assert missing == _NO_LOG_YET[path]


def test_every_updater_notice_carries_its_terminal_line():
    """更新器挂持续提示走的是 _persistent_note：除了撤掉，都要带 log。"""
    tree = ast.parse((ROOT / "app/updater.py").read_text(encoding="utf-8"))
    calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call) and getattr(n.func, "attr", "") == "_persistent_note"]
    raised = [n for n in calls if not (isinstance(n.args[1], ast.Constant) and n.args[1].value == "clear")]
    assert raised and all(any(k.arg == "log" for k in n.keywords) for n in raised)


def test_the_probe_notice_is_always_raised_with_its_terminal_line():
    """接口检查那条绕了一层 _probe_incident：挂的时候（不是撤）也要带 log。"""
    tree = ast.parse((ROOT / "app/pipeline_probe.py").read_text(encoding="utf-8"))
    calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call) and getattr(n.func, "attr", "") == "_probe_incident"]
    raised = [n for n in calls if not (isinstance(n.args[0], ast.Constant) and n.args[0].value is None)]
    assert raised and all(any(k.arg == "log" for k in n.keywords) for n in raised)
