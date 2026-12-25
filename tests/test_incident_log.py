"""顶上持续提示改短以后，终端和运行日志里照旧是改之前的原句（app/incident_log.py）：逐字钉着，界面上的字不在这里管。"""
import ast
from pathlib import Path

import pytest

from app import incident_log as log
from app.i18n import L, with_detail
from app.pipeline import Pipeline
from app.server import CaptionServer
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
])
def test_the_terminal_lines_are_the_ones_from_before_the_screen_was_shortened(line, want):
    assert line == want and "\n" not in line


def test_the_terminal_gets_the_log_line_and_the_page_gets_the_short_one(capsys):
    p = Pipeline.__new__(Pipeline)
    p.server = CaptionServer(port=8765)
    shown = with_detail(L("网络：无法连接 TikTok", "Network: Can’t reach TikTok"), L("详情。", "More."))
    run(p._incident("session:network", "error", shown, log=log.network("3 分钟")))
    assert capsys.readouterr().out == "[提示] " + log.network("3 分钟") + "\n"
    assert p.server.config["incidents"]["session:network"]["text"] == shown


# 直播中会挂出来的那些文件：每一条持续提示都要带 log。还没补原句的在这里列着，补一条删一条（只许变少）
_NO_LOG_YET = {"app/pipeline.py": {'"update"', "self.SELFCHECK_INCIDENT", "self.LOGIN_INCIDENT", '"settings-corrupt"',
                                   '"settings-unreadable"', "self.GOOGLE_FALLBACK_INCIDENT"},
               "app/pipeline_crash.py": {"self.CRASH_RESTART_INCIDENT"}, "app/pipeline_stream.py": set()}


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
