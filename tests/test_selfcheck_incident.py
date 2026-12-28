"""自检失败要变成顶部持续提示（incident），直播中也能看见。

设置面板里那份自检明细（#start-panel 里的红行）只有待机时看得到——直播开始后
整块面板被隐藏，中控这时候恰恰最需要知道识别、降噪这类核心能力是不是真的在
工作。产品意见 #2、设计意见 #1 末条都是这个缺口：钉住「出现即报、清零即撤、
只对 fail 报、直播中会跟着刷新」这四件事。
"""
from types import SimpleNamespace

import pytest

from app import audit, i18n, selfcheck
from app.pipeline import Pipeline
from app.server import CaptionServer
from tests.helpers import run


def _bare_pipeline():
    p = Pipeline.__new__(Pipeline)
    p.server = CaptionServer(port=8765)
    return p


def _checks(*levels_and_names):
    """快速拼一份自检结果：[(level, name, fix), ...]。"""
    return [selfcheck._check(name, level, "详情：" + name, fix)
            for level, name, fix in levels_and_names]


@pytest.mark.i18n_fixture
def test_incident_appears_when_a_check_fails():
    p = _bare_pipeline()
    checks = _checks(("ok", "音频组件", ""),
                     ("fail", "人声降噪", "删除模型后重新开始，程序会重新下载"))
    run(p._publish_selfcheck(checks))
    incident = p.server.config["incidents"][p.SELFCHECK_INCIDENT]
    assert incident["level"] == "error"
    assert incident["text"] == (
        "人声降噪不可用\n详情：人声降噪\n删除模型后重新开始，程序会重新下载\n"
        "停止监听后，可在「记录与系统 > 启动自检」中查看。")


@pytest.mark.i18n_fixture
def test_incident_text_states_the_fact_and_the_fix_not_a_guessed_cause():
    """文案只写观察和能做的事：名字 + fix，不出现「因为/原因是」这类猜测。"""
    p = _bare_pipeline()
    checks = _checks(("fail", "语音识别", "确认网络和磁盘空间后点「开始翻译」重试"))
    run(p._publish_selfcheck(checks))
    text = p.server.config["incidents"][p.SELFCHECK_INCIDENT]["text"]
    assert text.startswith("语音识别不可用\n")
    assert "确认网络和磁盘空间后点「开始翻译」重试" in text
    for guess in ("年龄", "限流", "封禁", "因为"):
        assert guess not in text


@pytest.mark.i18n_fixture
def test_incident_reports_count_and_names_when_several_checks_fail():
    p = _bare_pipeline()
    checks = _checks(("fail", "人声降噪", "修法A"),
                     ("ok", "音频组件", ""),
                     ("fail", "语音识别", "修法B"))
    run(p._publish_selfcheck(checks))
    text = p.server.config["incidents"][p.SELFCHECK_INCIDENT]["text"]
    assert text == "人声降噪、语音识别不可用\n停止监听后，可在「记录与系统 > 启动自检」中查看。"


@pytest.mark.i18n_fixture
def test_three_or_more_failures_put_the_count_first_and_the_names_in_the_details():
    """三项以上主行写数、名字在详情里；两项的名字在主行。"""
    checks = _checks(("fail", "人声降噪", "修法A"), ("fail", "语音识别", "修法B"), ("fail", "审计日志", ""))
    assert Pipeline._selfcheck_incident_text(checks).split("\n") == [
        "启动自检：3 项异常", "人声降噪、语音识别、审计日志", "停止监听后，可在「记录与系统 > 启动自检」中查看。"]


SEE = ("停止监听后，可在「记录与系统 > 启动自检」中查看。",
       "After you click Stop, see Records and System > Startup Check.")


def _unchecked_row():
    """没查完的一行：状态词用生产代码那一份。"""
    return selfcheck._check(selfcheck.NAMES["asr"], selfcheck.FAIL, "没查完", state=selfcheck.CHECK_FAILED,
                            more=[i18n.L("检查未完成。", "The check didn’t finish.")])


def _broken_row():
    return selfcheck._check(selfcheck.NAMES["denoise"], selfcheck.FAIL, "坏了", state=i18n.L("无法加载", "Can’t load"),
                            more=[i18n.L("修法", "Fix")])


def _both(rows):
    text = Pipeline._selfcheck_incident_text(rows)
    return i18n.render(text, i18n.ZH).split("\n"), i18n.render(text, i18n.EN).split("\n")


@pytest.mark.i18n_fixture
def test_a_check_that_did_not_finish_says_check_failed_not_unavailable():
    """没查完，好坏都不知道：主行写「检查失败」，不写「不可用」。"""
    assert _both([_unchecked_row()]) == (
        ["语音识别检查失败", "检查未完成。", SEE[0]],
        ["Speech Recognition check failed", "The check didn’t finish.", SEE[1]])


@pytest.mark.i18n_fixture
def test_two_failures_with_one_unfinished_check_put_the_count_first():
    """两项里有一项是检查失败：主行写数，名字和各自的状态在详情里；没有状态词的那行写不可用。两项都不可用才把名字写在主行。"""
    assert _both([_broken_row(), _unchecked_row()]) == (
        ["启动自检：2 项异常", "人声降噪：无法加载", "语音识别：检查失败", SEE[0]],
        ["Startup Check: 2 issues", "Noise Reduction: Can’t load", "Speech Recognition: Check failed", SEE[1]])
    plain = selfcheck._check(selfcheck.NAMES["denoise"], selfcheck.FAIL, "坏了")
    assert _both([_unchecked_row(), plain]) == (
        ["启动自检：2 项异常", "语音识别：检查失败", "人声降噪：不可用", SEE[0]],
        ["Startup Check: 2 issues", "Speech Recognition: Check failed", "Noise Reduction: Unavailable", SEE[1]])
    audit_row = selfcheck._check(selfcheck.NAMES["audit"], selfcheck.FAIL, "写不进去")
    assert _both([_broken_row(), audit_row]) == (["人声降噪、审计日志不可用", SEE[0]],
                                                 ["Noise Reduction, Audit Log unavailable", SEE[1]])


@pytest.mark.i18n_fixture
def test_the_banner_carries_the_whole_details_whatever_the_button_says():
    """单项不能用时整段 more 都接上（直播中首页藏着，步骤只有这里看得到），那一行有没有按钮字都一样。"""
    row = selfcheck._check("审计日志", "fail", "写不进去", state="无法写入",
                           more=["部分记录将丢失。", "1. 第一步", "2. 第二步"], more_label="授权")
    assert Pipeline._selfcheck_incident_text([row]).split("\n") == [
        "审计日志不可用", "部分记录将丢失。", "1. 第一步", "2. 第二步", "停止监听后，可在「记录与系统 > 启动自检」中查看。"]
    row = selfcheck._check("审计日志", "fail", "写不进去", "旧办法", state="无法写入", more=["部分记录将丢失。", "检查磁盘。"])
    assert Pipeline._selfcheck_incident_text([row]).split("\n") == [
        "审计日志不可用", "部分记录将丢失。", "检查磁盘。", "停止监听后，可在「记录与系统 > 启动自检」中查看。"]


@pytest.mark.i18n_fixture
@pytest.mark.parametrize("shown, lines", [
    (dict(more=["部分记录将丢失。", "1. 第一步"], more_label="授权"), ["部分记录将丢失。", "1. 第一步"]),
    (dict(more=["部分记录将丢失。"]), ["部分记录将丢失。"]),
    (dict(note="部分记录将丢失"), ["部分记录将丢失", "办法"]),
    (dict(), ["办法"]),
])
def test_a_row_with_a_state_never_shows_the_audit_sentence(shown, lines):
    """detail 是审计记的原句：带状态词的行，不管给没给详情和按钮字，顶上提示里都不出现它。"""
    row = selfcheck._check("审计日志", "fail", "写不进去，有没有漏报事后查不了。", "办法", state="无法写入", **shown)
    assert Pipeline._selfcheck_incident_text([row]).split("\n") == [
        "审计日志不可用", *lines, "停止监听后，可在「记录与系统 > 启动自检」中查看。"]


def _banner(row):
    """真实的一行自检 → 顶上提示的中英各行。"""
    assert row["level"] == selfcheck.FAIL
    text = Pipeline._selfcheck_incident_text([row])
    return i18n.render(text, i18n.ZH).split("\n"), i18n.render(text, i18n.EN).split("\n")


def test_the_banner_for_an_empty_banned_term_list_keeps_the_steps():
    """真实的那一行（按钮字「添加」）：直播中也要看得到在哪个文件里加词。"""
    row = run(selfcheck.check_watchlist(SimpleNamespace(enabled=False)))
    assert _banner(row) == (
        ["违禁词表不可用", "词表为空时，不会报警。", "1. 打开程序文件夹中的 banned_terms.txt。",
         "2. 每行填写一个词或短语，保存。", "3. 点「开始翻译」生效。",
         "停止监听后，可在「记录与系统 > 启动自检」中查看。"],
        ["Banned-Term List unavailable", "There are no alerts while the list is empty.",
         "1. Open banned_terms.txt in the app folder.", "2. Enter one word or phrase per line, then save.",
         "3. Click Start to apply.", "After you click Stop, see Records and System > Startup Check."])


@pytest.mark.parametrize("windows", [False, True])
def test_the_banner_for_an_unwritable_audit_log_keeps_the_steps(windows, monkeypatch, tmp_path):
    """真实的那一行（没有按钮字）：和违禁词表空着那一行同一种接法，整段详情都在。"""
    blocker = tmp_path / "not-a-dir"
    blocker.write_text("x", encoding="utf-8")
    monkeypatch.setattr(audit, "LOG_DIR", blocker / "logs")
    with monkeypatch.context() as mp:
        coro = selfcheck.check_audit()
        # check_audit 里只有 os.name 决定走哪一臂；换整个 os 的替身，免得 pathlib 跟着变
        mp.setattr(selfcheck, "os", SimpleNamespace(name="nt" if windows else "posix"))
        row = run(coro)
    zh, en = _banner(row)
    if windows:
        fix_zh = ["将程序文件夹移出「文档」和「桌面」，或在「受控文件夹访问」中允许 python。"]
        fix_en = ["Move the app folder out of Documents and Desktop, or allow python in Controlled folder access."]
    else:
        command = selfcheck._audit_fix(False)
        fix_zh, fix_en = ["在「终端」中运行以下命令：", command], ["Run this command in Terminal:", command]
    # 错误类型因系统而异（FileNotFoundError / NotADirectoryError），从那一行里取
    tech = i18n.render(row["more"], i18n.ZH).split("\n")[-1]
    assert tech.startswith("技术细节：")
    assert zh == ["审计日志不可用", "写入恢复前，漏报无法事后核查。", *fix_zh, tech,
                  "停止监听后，可在「记录与系统 > 启动自检」中查看。"]
    assert en == ["Audit Log unavailable", "Until it can write again, missed alerts can’t be checked afterward.",
                  *fix_en, tech.replace("技术细节：", "Details: "),
                  "After you click Stop, see Records and System > Startup Check."]


@pytest.mark.i18n_fixture
def test_warn_alone_does_not_raise_an_incident():
    """warn 是「能用但有取舍」（免费翻译接口限流、商品词表没配……），不该占顶栏。"""
    p = _bare_pipeline()
    checks = _checks(("ok", "音频组件", ""),
                     ("warn", "商品词表", "编辑 glossary.txt"))
    run(p._publish_selfcheck(checks))
    assert p.SELFCHECK_INCIDENT not in p.server.config.get("incidents", {})


@pytest.mark.i18n_fixture
def test_incident_is_withdrawn_once_every_failure_clears():
    p = _bare_pipeline()
    run(p._publish_selfcheck(_checks(("fail", "人声降噪", "修法"))))
    assert p.SELFCHECK_INCIDENT in p.server.config["incidents"]
    run(p._publish_selfcheck(_checks(("ok", "人声降噪", ""))))
    assert p.SELFCHECK_INCIDENT not in p.server.config["incidents"]


@pytest.mark.i18n_fixture
def test_the_terminal_keeps_the_original_startup_check_sentences(capsys):
    """终端：改名的行用原来的名字，办法是原来那句；页面上是新的短句。"""
    p = _bare_pipeline()
    p.detector = SimpleNamespace(source_path="/x/words.txt")
    row = selfcheck._check(selfcheck.NAMES["ffmpeg"], selfcheck.FAIL, "找不到 ffmpeg，收不到直播声音。", state="未安装",
                           more=["缺少 ffmpeg，无法接收直播声音。"])
    run(p._publish_selfcheck([row]))
    assert "[提示] 自检：音频组件 ffmpeg 未生效——重开程序，会自动补装。\n" in capsys.readouterr().out
    words = selfcheck._check(selfcheck.NAMES["watchlist"], selfcheck.FAIL, "词表里的词都匹配不上，不会报警。", state="无可用词条")
    run(p._publish_selfcheck([words]))
    assert "[提示] 自检：违禁词表 未生效——按提示改好 words.txt 后点「停止」再「开始翻译」\n" in capsys.readouterr().out
    run(p._publish_selfcheck([row, words]))
    assert "[提示] 自检：2 项未生效（音频组件 ffmpeg、违禁词表）\n" in capsys.readouterr().out


@pytest.mark.i18n_fixture
def test_incident_does_not_repeat_when_the_same_failure_is_republished():
    """同样的失败重新发布（比如直播中语音识别每轮都刷新一次）不该重复起一条新提示。

    不能靠 since 没变来判断：CaptionServer 收到 incident 广播时本来就把 since
    焐住不动（"since": prev["since"] if prev else now，见 app/server.py），不管
    _sync_selfcheck_incident 是真的跳过了重发、还是内容不变也照样广播了一遍，
    since 这个字段都不会变——拿它当断言测不出去重 guard 有没有被删掉。改成直接
    数 _incident 被调用几次，才是钉住「内容没变就不重发」这件事本身。"""
    p = _bare_pipeline()
    calls = []
    original_incident = p._incident

    async def spy(key, level, text="", log=None):
        if key == p.SELFCHECK_INCIDENT:
            calls.append((level, text))
        await original_incident(key, level, text, log=log)

    p._incident = spy
    run(p._publish_selfcheck(_checks(("fail", "人声降噪", "修法"))))
    run(p._publish_selfcheck(_checks(("fail", "人声降噪", "修法"))))
    assert len(calls) == 1


@pytest.mark.i18n_fixture
def test_incident_key_is_not_session_scoped_so_it_survives_a_new_session():
    """自检状态跟哪一场直播无关：下一场开始时的 _clear_session_incidents 不该把它带走，
    否则会在新场次的第一刻假装「没问题」，等下一轮自检跑完才重新报，中间有个空窗。"""
    p = _bare_pipeline()
    run(p._publish_selfcheck(_checks(("fail", "人声降噪", "修法"))))
    run(p._clear_session_incidents())
    assert p.SELFCHECK_INCIDENT in p.server.config["incidents"]


# ---- 直播中自检会变化，要跟着刷新（_refresh_asr_check） -------------------------

def _asr_check_world(monkeypatch):
    async def fake_check_asr(args, state=None):
        state = state or {}
        if state.get("load_error"):
            return selfcheck._check("语音识别", selfcheck.FAIL,
                                    "识别模型没能加载，本场不会识别",
                                    "确认网络和磁盘空间后点「开始翻译」重试")
        return selfcheck._check("语音识别", selfcheck.OK, "ct2 + small")
    monkeypatch.setattr(selfcheck, "check_asr", fake_check_asr)


@pytest.mark.i18n_fixture
def test_incident_follows_a_live_asr_load_failure_and_its_recovery(monkeypatch):
    _asr_check_world(monkeypatch)
    p = _bare_pipeline()
    p.args = SimpleNamespace(backend="auto", model=None, device="auto")
    p._asr_load_error = None
    p._asr_fallback = None
    p.server.config["selfcheck"] = {
        "checks": [selfcheck._check("语音识别", selfcheck.OK, "ct2 + small"),
                  selfcheck._check("音频组件", selfcheck.OK, "实测可用")],
        "summary": {"total": 2, "ok": 2, "warn": 0, "fail": 0}}

    # 开播时模型加载失败：_refresh_asr_check 只重查这一行，顶栏要跟着挂出来
    p._asr_load_error = {"backend": "ct2", "model": "small", "device": "cpu",
                         "error": "Unable to open file 'model.bin'"}
    run(p._refresh_asr_check())
    incident = p.server.config["incidents"][p.SELFCHECK_INCIDENT]
    assert incident["level"] == "error" and "语音识别" in incident["text"]

    # 「停止/开始」之后模型加载恢复：这一行转绿，顶栏要跟着撤
    p._asr_load_error = None
    run(p._refresh_asr_check())
    assert p.SELFCHECK_INCIDENT not in p.server.config["incidents"]


@pytest.mark.i18n_fixture
def test_incident_survives_a_session_boundary_across_asr_refresh(monkeypatch):
    """跨场景组合：session 开始清掉的是 "session:" 前缀的提示，自检这条不在其中。"""
    _asr_check_world(monkeypatch)
    p = _bare_pipeline()
    p.args = SimpleNamespace(backend="auto", model=None, device="auto")
    p._asr_load_error = {"backend": "ct2", "model": "small", "device": "cpu",
                         "error": "boom"}
    p._asr_fallback = None
    p.server.config["selfcheck"] = {
        "checks": [selfcheck._check("语音识别", selfcheck.OK, "ct2 + small")],
        "summary": {"total": 1, "ok": 1, "warn": 0, "fail": 0}}
    run(p._refresh_asr_check())
    assert p.SELFCHECK_INCIDENT in p.server.config["incidents"]
    run(p._clear_session_incidents())
    assert p.SELFCHECK_INCIDENT in p.server.config["incidents"]
