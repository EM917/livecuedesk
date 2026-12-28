"""启动自检的英文（spec §12.1 G7 / G8，迁移提交 M6）。

自检每一行的 name / detail / fix 都写成 L()：终端、审计拿中文，桌面页在发出去的那一刻换成英文。
这里把 app/selfcheck.py 能产出的每一种行都真的跑出来（环境用替身造，数据全是 ASCII），断言：

- G7：英文界面上这些行没有中文，也没有没填上的 {占位符}；英文模板写坏会当场抛（NET=strict），
  不会悄悄退回中文；
- 拼接出来的长句（安装命令接在说明后面、违禁词表的几条提示接成一段、单复数）英文语序对，整句钉住；
- G8：同一批行经 Pipeline.run_selfcheck 发出，审计 JSONL 与终端输出在中英两种界面下逐字节相同。

只断言本模块自己的句子（spec §12.1 G7「每个 M 只断言自己拥有的句子」）。别的模块拼进来的文字——
bootstrap.mlx_giveup_note、localmodel.install_hint、ffmpeg_bin.ffmpeg_source、browser_login 的
LOGIN_STEPS / observed_text / steps_list、detector 的 load_warnings——这里都换成 ASCII 替身：
它们的英文归各自的迁移提交，跨模块组合留给收紧闸的提交（Z0）。
"""
import re
import sys
from types import SimpleNamespace

import pytest

from app import i18n, selfcheck
from app.i18n import CJK, L
from tests.helpers import run
from tests.test_i18n_backend_en import assert_language_independent, run_in_both_languages

PY = "/opt/py/bin/python3"
# 别的模块交进来的文字：替身，全 ASCII，结尾不带句号（与它们的中文一样）
NOTE = "GPU acceleration didn't install on 2026-09-01"            # bootstrap.mlx_giveup_note
HINT = "Install Ollama from ollama.com, then reopen the app."      # localmodel.install_hint
WARNING = "Line 7 'foo # x' can't match: put the comment on its own line"   # detector.load_warnings 的 text
WARNING_UI = "Line 7 'foo # x' never matches: the note needs its own line"                 # 同一条的 ui_text
OBSERVED = "Chrome: no TikTok sign-in"                               # browser_login.observed_text

ENGLISH_NAMES = {"Audio", "Noise Reduction", "Speech Recognition", "Translation Engine",
                 "Banned-Term List", "Glossary", "Audit Log", "Stream Lookup", "Browser Login",
                 "Comments", "Comment Review", "Storage"}
UNFILLED = re.compile(r"\{[^{}]*\}")


def _now(coro):
    """跑一个在第一次 await 之前就 return 的协程（不开事件循环）。用在要临时改 sys.platform /
    sys.version_info 的分支上：只在这一步里改，不让事件循环在改过的环境里跑。"""
    try:
        coro.send(None)
    except StopIteration as stop:
        return stop.value
    coro.close()
    raise AssertionError("协程在返回之前 await 了")


class Engine:
    """管线建好的翻译引擎替身：自检只看 name 和 inner 上的几个属性。"""

    def __init__(self, name, **inner):
        self.name = name
        self.inner = SimpleNamespace(**inner)


class Detector:
    """违禁词表检测器替身：check_watchlist 只看这几个属性。"""

    def __init__(self, count=3, effective=None, warnings=(), decode_error=None, skipped=(),
                 read_error=None, enabled=True):
        self.count, self.enabled, self.read_error = count, enabled, read_error
        self.effective_count = count if effective is None else effective
        self.load_warnings = [{"text": w, "ui_text": WARNING_UI} for w in warnings]
        self.decode_error, self.skipped_lines = decode_error, list(skipped)
        self.source_path = "/data/banned_terms.txt"


class Unwritable:
    """logs/ 建不出来：mkdir 抛 OSError（不靠真实文件系统，报错文字在任何系统上都是 ASCII）。"""
    parent = "/data/app"

    def mkdir(self, **kwargs):
        raise OSError(30, "Read-only file system")

    def exists(self):
        return False

    def __truediv__(self, other):
        return self


# ---- 每一种行都跑出来 -------------------------------------------------------------------------

def _ffmpeg(mp, tmp_path):
    from app import ffmpeg_bin
    mp.setattr(ffmpeg_bin, "ffmpeg_source", lambda: "bundled")
    mp.setattr(ffmpeg_bin, "find_ffmpeg", lambda: None)
    rows = [run(selfcheck.check_ffmpeg())]
    mp.setattr(ffmpeg_bin, "find_ffmpeg", lambda: "/fake/ffmpeg")
    for runs in (False, True):
        mp.setattr(selfcheck, "_ffmpeg_runs", lambda exe, runs=runs: runs)
        rows.append(run(selfcheck.check_ffmpeg()))
    return rows


def _denoise(mp, tmp_path):
    from app import pipeline
    model = tmp_path / "bd.rnnn"
    mp.setattr(pipeline, "DENOISE_MODEL", model)
    rows = [run(selfcheck.check_denoise(SimpleNamespace(denoise="off"))),
            run(selfcheck.check_denoise(SimpleNamespace(denoise="auto")))]       # 模型还没下载
    model.write_bytes(b"x" * 2048)
    for works in (True, False):
        mp.setattr(pipeline, "_arnndn_probe", lambda path, works=works: works)
        rows.append(run(selfcheck.check_denoise(SimpleNamespace(denoise="auto"))))
    return rows


def _asr(mp, tmp_path):
    from app import bootstrap, hwdetect
    args = SimpleNamespace(backend="auto", model=None, device="auto")
    rows = []
    # 最后一个是 app/asr.py 自己抛的中文（识别路径上，不改成 L()），由 selfcheck 换成双语
    for error in ("RuntimeError: boom", None, "识别模型已释放"):
        rows.append(run(selfcheck.check_asr(args, {"fallback": {
            "from": "mlx", "to": "ct2 (cpu)", "error": error}})))
        rows.append(run(selfcheck.check_asr(args, {"load_error": {
            "backend": "mlx", "model": "large-v3-turbo", "error": error}})))

    def no_hardware(**kwargs):
        raise RuntimeError("sysctl failed")

    mp.setattr(hwdetect, "recommend", no_hardware)
    rows.append(run(selfcheck.check_asr(args)))
    backend = {"name": "mlx"}
    mp.setattr(hwdetect, "recommend",
               lambda **kwargs: {"backend": backend["name"], "model": "large-v3-turbo"})
    mp.setattr(selfcheck, "_importable", lambda name: False)
    for name in ("mlx", "ct2"):                     # 加速组件 / faster-whisper 没装上
        backend["name"] = name
        rows.append(run(selfcheck.check_asr(args)))
    mp.setattr(selfcheck, "_importable", lambda name: True)
    note = {"text": None}
    mp.setattr(bootstrap, "mlx_giveup_note", lambda root: note["text"])
    for apple in (False, True):                     # 苹果芯片却在用 CPU：另一句
        mp.setattr(hwdetect, "detect", lambda apple=apple: {"apple_silicon": apple})
        for cached in (True, False):
            mp.setattr(selfcheck, "_model_cached", lambda m, b, cached=cached: cached)
            rows.append(run(selfcheck.check_asr(args)))
    note["text"] = NOTE                             # 装 GPU 组件放弃过：给手动安装的命令
    rows.append(run(selfcheck.check_asr(args)))
    # I10：Apple 芯片上跑着 Intel 版 Python（Rosetta）：apple_silicon 为假，单独一句加换 Python 的步骤。
    # Rosetta 只出现在 macOS 上：步骤固定按 macOS 拼（带「完全磁盘访问权限」那句），跑测试的是
    # Linux/Windows 跑器也一样；不拼「Windows 上的 Rosetta」这种现实里没有的组合（审查小问题）
    mp.setattr(hwdetect, "detect", lambda: {"apple_silicon": False, "rosetta": True})
    with mp.context() as on_macos:
        on_macos.setattr(selfcheck, "python_switch_steps",
                         lambda real=selfcheck.python_switch_steps: real(True))
        rows.append(run(selfcheck.check_asr(args)))
    return rows


def _translator(mp, tmp_path):
    from app import localmodel
    from app import translator as tr
    mp.setattr(localmodel, "install_hint", lambda: (HINT, "https://ollama.com/download"))
    auto = SimpleNamespace(translator="auto")
    rows = [run(selfcheck.check_translator(SimpleNamespace(translator="none"), None)),
            run(selfcheck.check_translator(auto, None))]                       # 引擎还没建
    for engine, model in (("hymt2", "hy-mt2-1.8b"), ("hymt2-7b", "hy-mt2-7B"),
                          ("gemma", "translategemma")):
        mp.setattr(selfcheck, "_ollama_tags", lambda: None)                  # Ollama 没在跑
        for installed in (True, False):
            mp.setattr(localmodel, "is_installed", lambda installed=installed: installed)
            rows.append(run(selfcheck.check_translator(auto, Engine(engine, model=model))))
        mp.setattr(selfcheck, "_ollama_tags", lambda: ["other-model"])
        for listed in (False, True):                                        # 模型不在 / 在
            mp.setattr(tr, "model_listed", lambda m, names, listed=listed: listed)
            rows.append(run(selfcheck.check_translator(auto, Engine(engine, model=model))))
    rows.append(run(selfcheck.check_translator(auto, Engine("google"))))
    rows.append(run(selfcheck.check_translator(auto, Engine("custom-api"))))

    mp.setattr(tr, "api_key", lambda key: None)
    rows.append(run(selfcheck.check_translator(auto, Engine("claude", model="claude-x"))))
    mp.setattr(tr, "api_key", lambda key: "sk-test")
    rows.append(run(selfcheck.check_translator(auto, Engine("openai", model="gpt-x"))))

    async def unreachable():
        raise TimeoutError()

    rows.append(run(selfcheck.check_translator(
        auto, Engine("claude", model="claude-x", probe_key=unreachable))))
    for status in (401, 404, 500, 200):
        async def probe(status=status):
            return status

        rows.append(run(selfcheck.check_translator(auto, Engine(
            "claude", model="claude-x", probe_key=probe, PROBE_CHECKS_MODEL=True))))
    return rows


def _deepl_engine(usage=200, gid="g1", tsv="a\tb", fails=False):
    async def api(method, path):
        return usage, {}

    async def ensure(source, target):
        if fails:
            raise OSError("connection reset")
        return gid

    return Engine("deepl", _api=api, _ensure_glossary=ensure, _GLOSSARY_TARGET={"zh-CN": "zh"},
                  glossary_tsv=lambda entries: tsv)


def _deepl(mp, tmp_path):
    from app import glossary
    mp.setattr(glossary, "load", lambda *a, **k: SimpleNamespace(entries=[]))
    args = SimpleNamespace(translator="deepl", target="zh-CN", source="es")
    return [run(selfcheck._check_deepl(args, Engine("deepl"))),     # 不建术语表的引擎
            run(selfcheck._check_deepl(args, _deepl_engine(usage=403))),
            run(selfcheck._check_deepl(SimpleNamespace(target="en", source="es"), _deepl_engine())),
            run(selfcheck._check_deepl(args, _deepl_engine(fails=True))),
            run(selfcheck._check_deepl(args, _deepl_engine(gid=None))),
            run(selfcheck._check_deepl(args, _deepl_engine(tsv="a\tb"))),
            run(selfcheck._check_deepl(args, _deepl_engine(tsv="a\tb\nc\td")))]


def _watchlist(mp, tmp_path):
    rows = [run(selfcheck.check_watchlist(None)),
            run(selfcheck.check_watchlist(Detector(enabled=False, read_error="PermissionError"))),
            run(selfcheck.check_watchlist(Detector(enabled=False)))]
    for effective in (0, 1, 5):
        for skipped in ((), (3,), (3, 5), tuple(range(1, 13))):
            for warnings in ((), [WARNING] * 6, [WARNING] * 7):
                rows.append(run(selfcheck.check_watchlist(Detector(
                    count=6, effective=effective, decode_error="bad byte", skipped=skipped,
                    warnings=warnings))))
    rows.append(run(selfcheck.check_watchlist(Detector(count=6, effective=5, warnings=[WARNING]))))
    rows += [run(selfcheck.check_watchlist(Detector(count=n))) for n in (1, 2)]
    return rows


def _glossary(mp, tmp_path):
    return [run(selfcheck.check_glossary(None)),
            run(selfcheck.check_glossary(SimpleNamespace(enabled=False, entries=[]))),
            run(selfcheck.check_glossary(SimpleNamespace(enabled=True, entries=["a"]))),
            run(selfcheck.check_glossary(SimpleNamespace(enabled=True, entries=["a", "b"])))]


def _audit(mp, tmp_path):
    from app import audit
    mp.setattr(audit, "LOG_DIR", tmp_path / "logs")
    rows = [run(selfcheck.check_audit())]
    mp.setattr(audit, "LOG_DIR", Unwritable())
    rows.append(run(selfcheck.check_audit()))
    for windows in (False, True):                   # 两个平台的修法各一句
        rows.append(selfcheck._check(selfcheck.NAMES["audit"], selfcheck.FAIL, "-", state="-",
                                     more=[selfcheck._audit_fix(windows)]))
    return rows


def _resolver(mp, tmp_path):
    from app import resolver
    mp.setattr(selfcheck, "_importable", lambda name: False)
    rows = [run(selfcheck.check_resolver())]
    mp.setattr(selfcheck, "_importable", lambda name: True)
    for browsers in (["Chrome", "Safari"], []):
        mp.setattr(resolver, "_installed_browsers", lambda browsers=browsers: browsers)
        rows.append(run(selfcheck.check_resolver()))
    return rows


def _browser_login(mp, tmp_path):
    from app import browser_login as bl
    mp.setattr(bl, "LOGIN_STEPS", "Sign in to TikTok in Chrome, then try again.")
    mp.setattr(bl, "observed_text", lambda observed, ui=False: OBSERVED)
    mp.setattr(bl, "steps_list", lambda observed, **_kw: ["Sign in to TikTok in Chrome."])
    rows = [selfcheck._browser_login_row({}),
            selfcheck._browser_login_row({"Chrome": bl.NOT_READ}),
            selfcheck._browser_login_row({"Chrome": bl.OK, "Safari": bl.BLOCKED}),
            selfcheck._browser_login_row({"Chrome": bl.BLOCKED}),
            # 没被拒、也没读到登录：detail 是逐个浏览器的观察接上「只有要登录才能看的直播间用得到」
            selfcheck._browser_login_row({"Chrome": bl.NOT_LOGGED_IN}),
            # 登录优先那一步要读的 Safari 被系统拒绝读取、Chrome 读到了登录（login-5）：detail 说读不到哪个、哪个读到了
            selfcheck._browser_login_row({"chrome": bl.OK, "safari": bl.BLOCKED}),
            # macOS 上带「完全磁盘访问权限」那几步时多一个 fda（那几步旁边的按钮跟在哪几行后面），也得是英文
            selfcheck._browser_login_row({"Chrome": bl.BLOCKED}, buttons=True)]
    with mp.context() as other_os:
        coro = selfcheck.check_browser_login()
        other_os.setattr(sys, "platform", "linux")
        rows.append(_now(coro))
    return rows


def _comments_on(mp, python, args):
    """按 python 这个版本跑一次观众弹幕那一行。CI 里有 3.9 的跑器，真版本号会让这一行永远停在
    「需要 3.10」那一句；版本号只在这一步里改，而且不开事件循环（_to_thread 换成直接调用）。"""
    with mp.context() as other_python:
        coro = selfcheck.check_comments(args)
        other_python.setattr(sys, "version_info", python)
        return _now(coro)


def _comments(mp, tmp_path):
    from app import updater

    async def direct(fn, *args):
        return fn(*args)

    mp.setattr(selfcheck, "_to_thread", direct)
    args = SimpleNamespace(comments=True)
    rows = [_comments_on(mp, (3, 13, 0), SimpleNamespace(comments=False)),
            _comments_on(mp, (3, 9, 18), args)]
    mp.setattr(updater, "tiktoklive_version", lambda: None)
    rows.append(_comments_on(mp, (3, 13, 0), args))
    mp.setattr(updater, "tiktoklive_version", lambda: "7.0.0")
    mp.setattr(updater, "tiktoklive_outdated", lambda version: True)
    rows.append(_comments_on(mp, (3, 13, 0), args))
    mp.setattr(updater, "tiktoklive_outdated", lambda version: False)
    rows.append(_comments_on(mp, (3, 13, 0), args))
    for os_name in ("posix", "nt"):                 # 手动安装命令：终端 / PowerShell 各一句
        with mp.context() as other_os:              # 只包住这个纯字符串函数，别的都不在改过的 os.name 下跑
            other_os.setattr(selfcheck.os, "name", os_name)
            command = selfcheck._pip_line("TikTokLive", upgrade=os_name == "nt")
        rows.append(selfcheck._check(selfcheck.NAMES["comments"], selfcheck.WARN, "-", state="-", more=[command]))
    return rows


def _disk(mp, tmp_path):
    def usage(free_gb):
        def fake(path):
            if free_gb is None:
                raise OSError("statvfs failed")
            return SimpleNamespace(total=0, used=0, free=free_gb * 1024 ** 3)
        return fake

    rows = []
    for free in (None, 2.5, 4.2, 120):
        mp.setattr(selfcheck.shutil, "disk_usage", usage(free))
        rows.append(run(selfcheck.check_disk()))
    return rows


def _crashed(mp, tmp_path):
    """每一项探测都崩了：run_all 用 NAMES 里的名字各记一行 FAIL（顺带把 11 个名字都走一遍）。"""
    async def boom(*args, **kwargs):
        raise RuntimeError("probe exploded")

    for name in ("check_ffmpeg", "check_denoise", "check_asr", "check_translator",
                 "check_watchlist", "check_glossary", "check_audit", "check_resolver",
                 "check_browser_login", "check_comments", "check_disk"):
        mp.setattr(selfcheck, name, boom)
    return run(selfcheck.run_all(SimpleNamespace()))


SCENARIOS = {"ffmpeg": _ffmpeg, "denoise": _denoise, "asr": _asr, "translator": _translator,
             "deepl": _deepl, "watchlist": _watchlist, "glossary": _glossary, "audit": _audit,
             "resolver": _resolver, "browser_login": _browser_login, "comments": _comments,
             "disk": _disk, "crashed": _crashed}


def _rows(name, monkeypatch, tmp_path):
    """跑一个场景，交出它产出的自检行。替身只在场景里生效，出来就还原。"""
    tmp = tmp_path / name
    tmp.mkdir(parents=True, exist_ok=True)
    with monkeypatch.context() as mp:
        mp.setattr(sys, "executable", PY)
        return SCENARIOS[name](mp, tmp)


def _english(row):
    return i18n.render(row, i18n.EN)


# ---- G7：英文界面上没有中文 --------------------------------------------------------------------

@pytest.mark.parametrize("scenario", sorted(SCENARIOS))
def test_every_selfcheck_row_reads_as_english(scenario, monkeypatch, tmp_path):
    monkeypatch.setattr(i18n, "NET", "strict")      # 英文模板写坏（占位符对不上）当场抛，不退回中文
    rows = _rows(scenario, monkeypatch, tmp_path)
    assert rows
    for row in rows:
        en = _english(row)
        assert en["name"] in ENGLISH_NAMES, (scenario, en["name"])
        for key in ("detail", "fix"):
            assert not CJK.search(en[key]), (scenario, key, en[key])
            assert not UNFILLED.search(en[key]), (scenario, key, en[key])
            assert "  " not in en[key].strip(), (scenario, key, en[key])    # 拼接处没有多空格
        # 两种行多带键，别的行、别的情况都只有这四个键：
        # - recheck：「浏览器登录」那一行带「完全磁盘访问权限」那几步时多出来的布尔键（页面画「重新检查」），
        #   不是文字，英文界面上不用换。fda：同一行在 macOS 上多出来的 {按钮: 那一行}，只跟着 recheck 出现，
        #   那几行是文字，也得是英文
        # - action / size_mb / busy：「语音识别」一行模型还没下全时多带「下载」那一下（app/selfcheck.py _check）
        # - state / note / more / more_label：标准的一行显示用的字（web/detail.js statusLine），给了的都得是英文；
        #   dot 是圆点颜色，不是文字
        for key in ("state", "note", "more", "more_label"):
            if key in row:
                assert en[key] and not CJK.search(en[key]) and not UNFILLED.search(en[key]), (scenario, key, en[key])
        assert en.get("dot") in (None, "off"), (scenario, en["dot"])
        extra = set(en) - {"name", "level", "detail", "fix", "state", "note", "more", "more_label", "dot"}
        assert extra in (set(), {"recheck"}, {"recheck", "fda"}, {"action", "size_mb", "busy"}) \
            and en["level"] == row["level"]
        if "recheck" in extra:
            assert en["recheck"] is True and scenario == "browser_login"
        elif extra:
            assert en["action"] == selfcheck.ACTION_DOWNLOAD_ASR and en["name"] == "Speech Recognition"
            assert en["level"] == selfcheck.WARN
        for line in (en.get("fda") or {}).values():
            assert isinstance(line, str) and line and not CJK.search(line), (scenario, line)


def test_the_twelve_row_names_follow_the_glossary():
    """12 行的英文名与术语文件 tests/i18n_terms.tsv（含「弹幕留意」那一行）一字不差。"""
    assert {i18n.text(n, i18n.EN) for n in selfcheck.NAMES.values()} == ENGLISH_NAMES
    assert selfcheck.NAMES["asr"] == "语音识别"        # 中文照旧：pipeline 按它认出识别那一行


# ---- 拼出来的长句：整句钉住 --------------------------------------------------------------------

def _one(scenario, monkeypatch, tmp_path, pick):
    return next(r for r in _rows(scenario, monkeypatch, tmp_path) if pick(r))


def _pip(monkeypatch, spec, upgrade):
    """这台机器上 _pip_line 给的那一行（Windows 跑器上前面带 &）。"""
    with monkeypatch.context() as mp:
        mp.setattr(sys, "executable", PY)
        return selfcheck._pip_line(spec, upgrade=upgrade)


def test_the_pip_command_is_a_line_of_its_own(monkeypatch, tmp_path):
    lines = [i18n.text(r["more"], i18n.EN) for r in _rows("comments", monkeypatch, tmp_path) if "more" in r]
    # I4（b3-deps）：末尾带 -c 和 constraints.txt 的绝对路径，手动装的也是测试过的那一套版本
    pin = ' -c "{}"'.format(selfcheck.ROOT / "constraints.txt")
    assert '"/opt/py/bin/python3" -m pip install "TikTokLive"' + pin in lines
    assert '& "/opt/py/bin/python3" -m pip install -U "TikTokLive"' + pin in lines


def test_manual_install_command_follows_the_note_in_english_order(monkeypatch, tmp_path):
    row = _one("asr", monkeypatch, tmp_path, lambda r: NOTE in r.get("more", ""))
    with monkeypatch.context() as mp:
        mp.setattr(sys, "executable", PY)
        cmd = selfcheck._pip_line("mlx-whisper", upgrade=False)
    assert str(cmd).endswith(' -m pip install "mlx-whisper" -c "{}"'.format(selfcheck.ROOT / "constraints.txt"))
    assert i18n.text(row["more"], i18n.EN).split("\n") == [
        "Recognition is more than twice as slow, and alerts may be delayed in long sessions.", NOTE,
        "To install it manually, run this command in Terminal after the stream, then reopen the app.",
        i18n.text(cmd, i18n.EN)]
    assert row["more"].split("\n") == [
        "识别速度慢一倍以上，长时间监听时报警可能延后。", NOTE,
        "手动安装：直播结束后，在「终端」中运行以下命令，再重新打开程序。", cmd]
    assert (row["state"], i18n.text(row["state"], i18n.EN)) == ("未使用 GPU", "Not using GPU")
    assert i18n.text(row["detail"], i18n.EN) == (
        "Speech recognition isn’t using this Mac’s GPU. It’s more than twice as slow, and alerts may be late "
        "in long sessions.")
    assert "more_label" not in row


def test_comments_install_and_update_commands(monkeypatch, tmp_path):
    from app.updater import TIKTOKLIVE_SPEC
    rows = _rows("comments", monkeypatch, tmp_path)
    shell = "PowerShell" if selfcheck.os.name == "nt" else "Terminal"
    more = [i18n.text(r["more"], i18n.EN).split("\n") for r in rows if "more" in r]
    assert ["The comments component is missing, so comments won’t show. Captions and banned-term alerts still work.",
            "The app tries to install it at launch and when you click Start, at most once an hour.",
            "To install it manually, quit the app and run this command in " + shell + ".",
            _pip(monkeypatch, TIKTOKLIVE_SPEC, upgrade=False)] in more
    assert ["The comments component is version 7.0.0 and needs 7.0.1 or later. Comments sometimes can’t connect.",
            "The app tries to update it at each launch, at most once an hour.",
            "To update it manually, quit the app and run this command in " + shell + ".",
            _pip(monkeypatch, TIKTOKLIVE_SPEC, upgrade=True)] in more
    shell_zh = " PowerShell " if selfcheck.os.name == "nt" else "「终端」"
    more_zh = [i18n.text(r["more"], i18n.ZH).split("\n") for r in rows if "more" in r]
    assert ["缺少弹幕组件，无法显示弹幕。字幕和违禁词报警不受影响。",
            "程序启动和开始监听时自动尝试安装，每小时最多一次。",
            "手动安装：退出程序，在" + shell_zh + "中运行以下命令。",
            _pip(monkeypatch, TIKTOKLIVE_SPEC, upgrade=False)] in more_zh
    assert ["弹幕组件当前为 7.0.0，需要 7.0.1 或更高版本。弹幕有时可能无法连接。",
            "程序启动时自动尝试更新，每小时最多一次。",
            "手动更新：退出程序，在" + shell_zh + "中运行以下命令。",
            _pip(monkeypatch, TIKTOKLIVE_SPEC, upgrade=True)] in more_zh
    # D14（b3-deps）：最低版本提到 3.10 之后，3.9 那一行说的是整个程序需要升级，不再只是弹幕不可用
    assert "This version of the app needs Python 3.10 or later (current: 3.9). Python needs an " \
           "upgrade." in [i18n.text(r["detail"], i18n.EN) for r in rows]
    outdated = next(r for r in rows if "7.0.0" in r["detail"])
    assert i18n.text(outdated["detail"], i18n.EN) == (
        "The comments component is out of date (7.0.0, needs 7.0.1 or later), so comments sometimes can’t "
        "connect.")


# I10：换 Python 的照做步骤。macOS 上多一步：给新的 Python 重新授「完全磁盘访问权限」
SWITCH_ZH = ("1. 从 python.org 安装 Python 3.10 或更高版本。\n2. 退出 LiveCueDesk，删除程序文件夹中的 .venv 文件夹。\n"
             "3. 重新打开程序，组件会自动重新安装（约 1.4 GB，需要联网）。")
SWITCH_EN = ("1. Install Python 3.10 or later from python.org.\n2. Quit LiveCueDesk and delete the .venv folder in "
             "the app folder.\n3. Reopen the app. It reinstalls its components (about 1.4 GB, needs an internet "
             "connection).")
FDA_ZH = "\n4. 为新的 Python 重新授予「完全磁盘访问权限」，步骤见「浏览器登录」一行。"
FDA_EN = "\n4. Turn on Full Disk Access again for the new Python. The steps are in the Browser Login row."


@pytest.mark.parametrize("darwin", [True, False], ids=["macos", "windows"])
def test_python_switch_steps_read_in_both_languages(darwin):
    steps = selfcheck.python_switch_steps(darwin)
    assert steps == SWITCH_ZH + (FDA_ZH if darwin else "")
    assert i18n.text(steps, i18n.EN) == SWITCH_EN + (FDA_EN if darwin else "")


def test_the_python_39_comments_row_says_how_to_switch(monkeypatch, tmp_path):
    """I10：3.9 上弹幕那一行以前只说「不可用」。现在给照做的步骤：从 python.org 装新版、重开，
    约 1.4 GB；macOS 上再提醒给新的 Python 重新授「完全磁盘访问权限」。

    D14（b3-deps）：最低版本提到 3.10 之后改成「需要升级」——3.9 上整个程序都不往下跑，不再说
    「字幕和违禁词报警不受影响」。步骤和升级提示是同一段（bootstrap.python_upgrade_steps）：
    不叫人删 .venv（第 2 轮审查：以前给的是 python_switch_steps，要删 .venv，和升级提示对不上），
    这一行的详情用分成编号几行的 inline 版。"""
    from app import bootstrap
    rows = _rows("comments", monkeypatch, tmp_path)
    row = next(r for r in rows if "3.9" in r["detail"])
    steps = bootstrap.python_upgrade_steps(inline=True)
    assert row["detail"] == "这个版本的程序需要 Python 3.10 或更新的版本（当前 3.9），需要升级"
    assert (row["state"], i18n.text(row["state"], i18n.EN)) == ("需要更新 Python", "Python update required")
    assert row["more"] == "程序需要 Python 3.10 或更高版本，当前为 3.9。\n" + steps
    assert i18n.text(row["more"], i18n.EN) == (
        "The app needs Python 3.10 or later. The current version is 3.9.\n" + i18n.text(steps, i18n.EN))
    assert ".venv" not in row["more"] and ".venv" not in i18n.text(row["more"], i18n.EN)
    assert row["level"] == selfcheck.WARN


def test_a_rosetta_python_gets_its_own_asr_row(monkeypatch, tmp_path):
    """I10：Apple 芯片上跑着 Intel 版 Python 时，以前「语音识别」一行照样是绿的。

    不说「较小的模型」（审查小问题）：--model 显式指定时模型不一定小，用的是哪个，括号里的
    detail 写着。夹具里的模型是 large-v3-turbo，以前拼出来就是「较小的模型（ct2 + large-v3-turbo…）」。"""
    rows = [r for r in _rows("asr", monkeypatch, tmp_path) if "Intel" in r["detail"]]
    assert len(rows) == 1
    row = rows[0]
    assert row["level"] == selfcheck.WARN
    assert row["detail"] == "Python 装成了 Intel 版，语音识别很慢，播久了报警可能会晚。"
    english = i18n.text(row["detail"], i18n.EN)
    assert english == ("This Python is the Intel version, so speech recognition is slow and alerts may be late in "
                       "long sessions.")
    assert "较小" not in row["detail"] and "smaller" not in english
    # Rosetta 只在 macOS 上：步骤带「完全磁盘访问权限」那一步
    assert row["more"] == "当前 Python 为 Intel 版，识别速度较慢，长时间监听时报警可能延后。\n" + SWITCH_ZH + FDA_ZH
    assert i18n.text(row["more"], i18n.EN) == (
        "The current Python is the Intel version, so recognition is slow and alerts may be delayed in long "
        "sessions.\n" + SWITCH_EN + FDA_EN)
    assert (row["state"], i18n.text(row["state"], i18n.EN)) == ("未使用 GPU", "Not using GPU")


def test_the_low_disk_row_points_to_the_storage_row_in_both_languages(monkeypatch):
    """剩不到 3 GB 的失败行：中文、英文两句都要把人引到「记录与系统」里的「磁盘空间」（英文叫 Storage）那一行。
    以前只有英文那句指了。"""
    monkeypatch.setattr(selfcheck.shutil, "disk_usage",
                        lambda path: SimpleNamespace(total=0, used=0, free=2.5 * 1024 ** 3))
    row = run(selfcheck.check_disk())
    assert row["level"] == selfcheck.FAIL
    assert "「记录与系统 > 磁盘空间」" in row["more"]
    assert "Records and System > Storage" in i18n.text(row["more"], i18n.EN)
    assert not CJK.search(i18n.text(row["more"], i18n.EN))


def test_the_released_model_error_from_asr_reads_as_english():
    """复审（english-e2e）：Transcriber 在模型放掉之后又被调 transcribe 时抛
    RuntimeError("识别模型已释放")。那一行在识别路径上（spec §0.3 不变量 3）不改；连续出错改用
    CPU 后它经 fallback["error"] 进到「语音识别」行的 Details:，英文界面上以前就露这句中文。
    中文照旧：终端、审计拿到的还是原来那句。"""
    from app import asr
    released = object.__new__(asr.Transcriber)          # 不加载模型：只要 release() 之后的状态
    released.model = None
    with pytest.raises(RuntimeError) as caught:
        released.transcribe(b"")
    error = str(caught.value)                              # pipeline 记进 fallback 的就是这个原文
    assert error == selfcheck._ASR_RELEASED

    args = SimpleNamespace(backend="auto", model=None, device="auto")
    row = run(selfcheck.check_asr(args, {"fallback": {"from": "mlx", "to": "ct2 (cpu)",
                                                       "error": error}}))
    assert row["detail"] == "语音识别换成了慢的方式，报警可能会晚。技术细节：识别模型已释放"
    assert i18n.text(row["detail"], i18n.EN) == (
        "Speech recognition switched to a slower mode, so alerts may be late. Details: The speech model had "
        "already been unloaded")
    assert row["more"].split("\n")[-1] == "技术细节：识别模型已释放"
    assert i18n.text(row["more"], i18n.EN).split("\n")[-1] == "Details: The speech model had already been unloaded"
    row = run(selfcheck.check_asr(args, {"load_error": {"backend": "mlx", "model": "turbo",
                                                         "error": error}}))
    # 加载失败那一行不带错误原话了（同一刻的横幅和审计里有）
    assert not CJK.search(i18n.text(row["detail"], i18n.EN))
    assert row["detail"] == "语音模型没加载成，这场没有字幕和违禁词报警。"


def test_banned_term_notes_join_into_sentences(monkeypatch):
    detector = Detector(count=12, effective=10, decode_error="bad byte", skipped=(3, 5),
                        warnings=[WARNING] * 6)
    row = run(selfcheck.check_watchlist(detector))
    assert i18n.text(row["detail"], i18n.EN) == (
        "10 entries active. banned_terms.txt isn’t UTF-8 encoded. Lines 3, 5 couldn’t be read and "
        "were skipped. The other 10 entries are active. Save it as UTF-8. " + ". ".join(
            [WARNING] * 5) + ". 1 more similar issue")
    assert row["detail"] == ("10 条已生效；banned_terms.txt 不是 UTF-8 编码，第 3、5 行读不出已跳过，"
                             "其余 10 条照常生效——请用 UTF-8 另存；" + "；".join([WARNING] * 5)
                             + "；另有 1 条同类问题")
    # 详情里逐条各占一行，不用「；」接
    assert (row["state"], _english(row)["state"]) == ("10 个词条 · 需检查", "10 terms · Needs checking")
    assert row["more"].split("\n") == (
        ["banned_terms.txt 不是 UTF-8 编码，已跳过第 3、5 行，其余 10 个词条有效。将文件另存为 UTF-8。"] + [WARNING_UI] * 5
        + ["另有 1 条类似问题。", "修改 banned_terms.txt 后，点「停止」，再点「开始翻译」。"])
    assert _english(row)["more"].split("\n") == (
        ["banned_terms.txt isn’t UTF-8 encoded. Lines 3, 5 were skipped. The other 10 terms are active. Save the file as "
         "UTF-8."] + [WARNING_UI] * 5
        + ["1 more similar issue.", "Edit banned_terms.txt, then click Stop, then click Start."])


@pytest.mark.parametrize("detector, expected", [
    (Detector(count=1), "1 entry active"),
    (Detector(count=2), "2 entries active"),
    (Detector(count=3, effective=1, decode_error="x", skipped=(4,)),
     "1 entry active. banned_terms.txt isn’t UTF-8 encoded. Line 4 couldn’t be read and was "
     "skipped. The other entry is active. Save it as UTF-8"),
    (Detector(count=13, effective=0, decode_error="x", skipped=range(1, 13)),
     "None of the listed terms can match, so there won’t be any alerts. "
     "banned_terms.txt isn’t UTF-8 encoded. Lines 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 and more (12 "
     "lines in all) couldn’t be read and were skipped. The other 0 entries are active. Save it "
     "as UTF-8"),
    (Detector(count=3, effective=2, decode_error="x"),
     "2 entries active. banned_terms.txt isn’t UTF-8 encoded. Only comment lines couldn’t be "
     "read. The other 2 entries are active. Save it as UTF-8"),
])
def test_banned_term_counts_use_english_plurals(detector, expected):
    row = run(selfcheck.check_watchlist(detector))
    assert i18n.text(row["detail"], i18n.EN) == expected


_NOT_UTF8 = "banned_terms.txt isn’t UTF-8 encoded. "
_EDIT_EN = "\nEdit banned_terms.txt, then click Stop, then click Start."


@pytest.mark.parametrize("detector, state, more", [
    (Detector(count=1), "1 term", None),
    (Detector(count=2), "2 terms", None),
    (Detector(count=3, effective=1, decode_error="x", skipped=(4,)), "1 term · Needs checking",
     _NOT_UTF8 + "Line 4 was skipped. The other term is active. Save the file as UTF-8." + _EDIT_EN),
    (Detector(count=13, effective=0, decode_error="x", skipped=range(1, 13)), "No usable terms",
     "None of the terms can match, so there won’t be any alerts.\n" + _NOT_UTF8
     + "Lines 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 and more (12 lines in all) were skipped. The other 0 terms are active. Save "
     "the file as UTF-8." + _EDIT_EN),
    (Detector(count=3, effective=2, decode_error="x"), "2 terms · Needs checking",
     _NOT_UTF8 + "Only comment lines couldn’t be read. All 2 terms are active. Save the file as UTF-8." + _EDIT_EN),
    (Detector(count=3, effective=1, decode_error="x"), "1 term · Needs checking",
     _NOT_UTF8 + "Only comment lines couldn’t be read. The only term is active. Save the file as UTF-8." + _EDIT_EN),
])
def test_banned_term_state_and_details_use_english_plurals(detector, state, more):
    row = _english(run(selfcheck.check_watchlist(detector)))
    assert (row["state"], row.get("more")) == (state, more)


def test_the_lines_left_out_of_the_banned_term_details_are_counted():
    row = run(selfcheck.check_watchlist(Detector(count=13, effective=1, decode_error="x", skipped=range(1, 13))))
    assert row["more"].split("\n")[0] == ("banned_terms.txt 不是 UTF-8 编码，已跳过第 1、2、3、4、5、6、7、8、9、10 等 12 行，"
                                          "其余 1 个词条有效。将文件另存为 UTF-8。")


@pytest.mark.parametrize("tsv, expected", [
    ("a\tb", "DeepL + native glossary (1 entry, es→zh-CN)"),
    ("a\tb\nc\td", "DeepL + native glossary (2 entries, es→zh-CN)"),
])
def test_deepl_glossary_size_uses_english_plurals(tsv, expected, monkeypatch):
    from app import glossary
    monkeypatch.setattr(glossary, "load", lambda *a, **k: SimpleNamespace(entries=[]))
    monkeypatch.setattr(i18n, "NET", "strict")
    args = SimpleNamespace(translator="deepl", target="zh-CN", source="es")
    row = run(selfcheck._check_deepl(args, _deepl_engine(tsv=tsv)))
    assert i18n.text(row["detail"], i18n.EN) == expected


def test_browser_login_scope_reads_after_any_observation(monkeypatch, tmp_path):
    rows = _rows("browser_login", monkeypatch, tmp_path)
    scope = ". Only streams that need a sign-in use this."
    details = [i18n.text(r["detail"], i18n.EN) for r in rows]
    assert OBSERVED + scope in details
    assert "No browser to read a TikTok sign-in from was found. Only streams that need a sign-in use this." in details
    # 「登录」这个动作全仓只用 sign in / sign-in（术语见 `tests/i18n_terms.tsv`：登录（动作））
    assert not [d for d in details if "log in" in d.lower() or "login" in d.lower()], details


def test_an_unfinished_check_says_so_and_keeps_the_error_english(monkeypatch, tmp_path):
    rows = _rows("crashed", monkeypatch, tmp_path)
    assert {i18n.text(r["detail"], i18n.EN) for r in rows} == {
        "This check didn’t finish (probe exploded), so the app can’t tell whether this part works."}

    async def boom(*args, **kwargs):
        raise RuntimeError(L("探测炸了", "The probe crashed"))

    monkeypatch.setattr(selfcheck, "check_disk", boom)
    rows = run(selfcheck.run_all(SimpleNamespace()))
    disk = next(r for r in rows if r["name"] == selfcheck.NAMES["disk"])
    assert str(disk["detail"]) == "这一项没能检查完（探测炸了）——它是好是坏都不知道"
    assert i18n.text(disk["detail"], i18n.EN) == (
        "This check didn’t finish (The probe crashed), so the app can’t tell whether this part "
        "works.")
    assert (disk["state"], _english(disk)["state"]) == ("检查失败", "Check failed")
    assert disk["more"].split("\n") == ["检查未完成，无法确认此项是否可用。其他功能不受影响。", "将以下信息反馈给开发者。",
                                        "技术细节：探测炸了"]
    assert _english(disk)["more"].split("\n") == [
        "The check didn’t finish, so the app can’t tell whether this part works. Other features aren’t affected.",
        "Send the details below to the developer.", "Details: The probe crashed"]


MODEL_LOAD_MORE_EN = ("There are no captions or banned-term alerts this session.\n1. Check your network connection and "
                      "storage.\n2. Click Start to try again.\n3. If it’s still unavailable, reopen the app.")


def test_a_failed_model_load_reads_like_the_banner(monkeypatch, tmp_path):
    """同一次加载失败，横幅（pipeline）和自检「Speech Recognition」一行同时出现：说法要一样。"""
    rows = _rows("asr", monkeypatch, tmp_path)
    failed = [r for r in rows if str(r["detail"]).startswith("语音模型没加载成")]
    assert failed
    for row in failed:
        assert i18n.text(row["detail"], i18n.EN) == (
            "The speech model didn’t load, so there are no captions or banned-term alerts this session.")
        assert i18n.text(row["more"], i18n.EN) == MODEL_LOAD_MORE_EN


def test_stream_lookup_rows_say_sign_in(monkeypatch, tmp_path):
    rows = _rows("resolver", monkeypatch, tmp_path)
    texts = [i18n.text(r[k], i18n.EN) for r in rows for k in ("detail", "state", "more") if r.get(k)]
    assert "Working. Sign-ins are read in this order: Chrome / Safari" in texts
    assert [t for t in texts if t.endswith("\nSign in to TikTok in Safari or Chrome.")]
    assert not [t for t in texts if "log in" in t.lower() or "login" in t.lower()], texts


# ---- 定稿的句子逐字认（按分支一行一条） ---------------------------------------------------------

_HYMT = "本地 Hy-MT2 1.8B"
_HYMT_EN = "Local Hy-MT2 1.8B"

# (场景, 中, 英)：审计和终端记的那句 detail 不变；界面上的状态和详情在下面 STATE_ROWS 逐字认
FINAL_ROWS = [
    ("ffmpeg", "找不到 ffmpeg，收不到直播声音。",
     "Couldn’t find ffmpeg, so the app can’t get the stream’s audio."),
    ("ffmpeg", "ffmpeg 跑不起来，收不到直播声音。", "ffmpeg won’t run, so the app can’t get the stream’s audio."),
    ("denoise", "降噪还没下载，第一次点「开始翻译」时会自动下。",
     "Noise reduction isn’t downloaded yet. It downloads the first time you click Start."),
    ("denoise", "降噪用不了，背景音乐会影响识别。", "Noise reduction won’t run, so background music can affect recognition."),
    ("asr", "语音识别的组件没装好，听不了直播。",
     "The speech recognition component isn’t installed, so the app can’t monitor streams."),
    ("translator", "在用 Google 免费翻译，播久了可能整段翻不出来。违禁词报警照常。",
     "Using free Google translation. In long sessions, whole stretches may go untranslated. Banned-term alerts "
     "still work."),
    ("translator", _HYMT + " 用不了，Ollama 没在运行。", _HYMT_EN + " isn’t available. Ollama isn’t running."),
    ("translator", _HYMT + " 的模型 hy-mt2-1.8b 还没下好，字幕先显示原文，违禁词报警照常。",
     _HYMT_EN + " needs the model hy-mt2-1.8b, which isn’t downloaded yet. Captions show the original text. "
     "Banned-term alerts still work."),
    ("translator", "Claude 还没有密钥。", "No API key for Claude yet."),
    ("deepl", "DeepL 能用，但译成 en 时用不了它的词表，商品名可能翻不准。",
     "DeepL works, but its glossary isn’t used for en, so product names may be less accurate."),
    ("deepl", "DeepL 连不上（connection reset）。", "Couldn’t connect to DeepL (connection reset)."),
    ("deepl", "DeepL 能用，但词表没用上，商品名可能翻不准。",
     "DeepL works, but its glossary isn’t in use, so product names may be less accurate."),
    ("disk", "只剩 2.5 GB，装全要约 6 GB。", "Only 2.5 GB available. A full install needs about 6 GB."),
    ("disk", "只剩 4.2 GB，装全要约 6 GB，模型可能下不全。",
     "Only 4.2 GB available. A full install needs about 6 GB, so models may not finish downloading."),
    ("watchlist", "违禁词表是空的，不会报警。", "The banned-term list is empty, so there won’t be any alerts."),
    ("watchlist", "banned_terms.txt 读不出来（PermissionError），不会报警。",
     "Couldn’t read banned_terms.txt (PermissionError), so there won’t be any alerts."),
    ("glossary", "还没有商品词表，商品名和行话可能翻错。", "No glossary yet, so product names and slang may be mistranslated."),
    ("resolver", "缺一个查流地址的组件（yt-dlp）。", "A component for looking up stream URLs (yt-dlp) is missing."),
    ("resolver", "没找到能读 TikTok 登录的浏览器，有的直播间在播，可能显示没开播。",
     "No browser to read a TikTok sign-in from was found. Some live streams may show as not live."),
]


@pytest.mark.parametrize("scenario, zh, en", FINAL_ROWS)
def test_the_audited_sentence_of_each_row_is_unchanged(scenario, zh, en, monkeypatch, tmp_path):
    rows = [r for r in _rows(scenario, monkeypatch, tmp_path) if r["detail"] == zh]
    assert rows, zh
    for row in rows:
        assert _english(row)["detail"] == en


# (场景, detail 开头, 等级, 圆点, 状态中, 状态英, [详情中], [详情英])：标准的一行，圆点、状态、详情逐字认。带按钮字的只有 ROW_BUTTONS 那几行
_LATER_ZH = "2. 问题持续时，将此情况反馈给开发者。"
_LATER_EN = "2. If this continues, report it to the developer."
_REOPEN_ZH = "1. 重新打开程序，缺少的组件会自动安装。"
_REOPEN_EN = "1. Reopen the app to install the missing component automatically."
STATE_ROWS = [
    ("ffmpeg", "找不到 ffmpeg", "fail", None, "未安装", "Not installed",
     ["缺少 ffmpeg，无法接收直播声音。", "重新打开程序，缺少的组件会自动安装。"],
     ["ffmpeg is missing, so the app can’t receive stream audio.",
      "Reopen the app to install the missing component automatically."]),
    ("ffmpeg", "ffmpeg 跑不起来", "fail", None, "不可用", "Unavailable",
     ["ffmpeg 无法运行，无法接收直播声音。", "1. macOS 提示「无法验证开发者」时，在「系统设置 > 隐私与安全性」中允许打开。",
      "2. 仍不可用时，在「终端」中运行 brew install ffmpeg。"],
     ["ffmpeg can’t run, so the app can’t receive stream audio.",
      "1. If macOS says the developer can’t be verified, allow it in System Settings > Privacy & Security.",
      "2. If it’s still unavailable, run brew install ffmpeg in Terminal."]),
    ("ffmpeg", "实测可用", "ok", None, "ffmpeg", "ffmpeg", None, None),
    ("denoise", "已按 --denoise off", "ok", "off", "已关闭", "Off", ["由启动参数 --denoise off 关闭。"],
     ["Turned off by the --denoise off launch option."]),
    ("denoise", "降噪还没下载", "warn", None, "未下载", "Not downloaded", ["首次点「开始翻译」时自动下载。"],
     ["It downloads automatically the first time you click Start."]),
    ("denoise", "实测可用", "ok", None, "可用", "Available", None, None),
    ("denoise", "降噪用不了", "fail", None, "不可用", "Unavailable",
     ["背景音乐会影响识别。", "1. 删除程序文件夹中的 models/bd.rnnn。", "2. 点「开始翻译」，程序会重新下载。"],
     ["Background music can affect recognition.", "1. Delete models/bd.rnnn in the app folder.",
      "2. Click Start. The app downloads it again."]),
    ("asr", "语音识别换成了慢的方式，报警可能会晚。技术细节：RuntimeError: boom", "warn", None, "已改用 CPU",
     "Switched to CPU",
     ["识别速度较慢，报警可能延后。", "1. 直播结束后重新打开程序。", _LATER_ZH, "技术细节：RuntimeError: boom"],
     ["Recognition is slower, so alerts may be delayed.", "1. Reopen the app after the stream.", _LATER_EN,
      "Details: RuntimeError: boom"]),
    ("asr", "语音识别换成了慢的方式，报警可能会晚。技术细节：无错误详情", "warn", None, "已改用 CPU", "Switched to CPU",
     ["识别速度较慢，报警可能延后。", "1. 直播结束后重新打开程序。", _LATER_ZH],      # 没有错误详情：不画技术细节那一行
     ["Recognition is slower, so alerts may be delayed.", "1. Reopen the app after the stream.", _LATER_EN]),
    ("asr", "语音模型没加载成", "fail", None, "模型加载失败", "Model didn’t load",
     ["本场没有字幕和违禁词报警。", "1. 检查网络连接和磁盘空间。", "2. 点「开始翻译」重试。", "3. 仍不可用时，重新打开程序。"],
     ["There are no captions or banned-term alerts this session.", "1. Check your network connection and storage.",
      "2. Click Start to try again.", "3. If it’s still unavailable, reopen the app."]),
    ("asr", "硬件探测失败", "fail", None, "检查失败", "Check failed",
     ["无法读取本机硬件信息，无法确认语音识别是否可用。", "技术细节：sysctl failed"],
     ["Couldn’t read this computer’s hardware information, so the app can’t tell whether speech recognition works.",
      "Details: sysctl failed"]),
    ("asr", "语音识别的组件没装好", "fail", None, "未安装", "Not installed",
     ["缺少语音识别组件，无法监听直播。", _REOPEN_ZH, _LATER_ZH],
     ["The speech recognition component is missing, so the app can’t monitor streams.", _REOPEN_EN, _LATER_EN]),
    ("asr", "ct2 + ", "ok", None, "faster-whisper large-v3-turbo", "faster-whisper large-v3-turbo", None, None),
    ("translator", "已按 --translator none", "ok", "off", "已关闭", "Off", ["由启动参数 --translator none 关闭。"],
     ["Turned off by the --translator none launch option."]),
    ("translator", "翻译引擎尚未初始化", "warn", None, "未就绪", "Not ready", ["点「开始翻译」后重新检查。"],
     ["It’s checked again after you click Start."]),
    ("translator", _HYMT + " 用不了", "fail", None, "Ollama 未运行", "Ollama not running",
     [_HYMT + " 需要 Ollama。", "程序会自动打开 Ollama。",
      "仍未运行时，手动打开 Ollama，然后在「字幕 > 翻译引擎」中点「保存」。"],
     [_HYMT_EN + " needs Ollama.", "The app opens Ollama automatically.",
      "If it still isn’t running, open Ollama yourself, then click Save in Captions > Translation Engine."]),
    ("translator", _HYMT + " 用不了", "fail", None, "Ollama 未安装", "Ollama not installed",
     [_HYMT + " 需要 Ollama。", HINT], [_HYMT_EN + " needs Ollama.", HINT]),
    ("translator", _HYMT + " 的模型", "fail", None, "模型未下载", "Model not downloaded",
     [_HYMT + " 需要模型 hy-mt2-1.8b。下载完成前，字幕显示原文，违禁词报警不受影响。", "未监听时自动下载，进度显示在首页。",
      "也可在「字幕 > 翻译引擎」中选择其他引擎。"],
     [_HYMT_EN + " needs the model hy-mt2-1.8b. Until it’s downloaded, captions show the original text. Banned-term "
      "alerts still work.",
      "It downloads automatically when you’re not monitoring, with progress on the home screen.",
      "You can also choose another engine in Captions > Translation Engine."]),
    ("translator", _HYMT + "（离线", "ok", None, _HYMT, _HYMT_EN, None, None),
    ("translator", "本地 Hy-MT2 7B（离线", "ok", None, "本地 Hy-MT2 7B", "Local Hy-MT2 7B", None, None),
    ("translator", "本地 TranslateGemma（离线", "ok", None, "本地 TranslateGemma", "Local TranslateGemma", None, None),
    ("translator", "在用 Google 免费翻译", "warn", None, "Google 免费接口", "Google (free)",
     ["字幕将发送至 Google。", "长时间监听时，部分字幕可能无法翻译。违禁词报警不受影响。", "改用本机翻译：", HINT],
     ["Captions are sent to Google.",
      "In long sessions, some captions may go untranslated. Banned-term alerts still work.",
      "To translate on this computer:", HINT]),
    ("translator", "OpenAI（付费 API）", "ok", None, "OpenAI 兼容接口 · 付费 API", "OpenAI-compatible API · Paid API", None, None),
    ("translator", "Claude（付费 API，密钥已验证）", "ok", None, "Claude · 付费 API", "Claude · Paid API", None, None),
    ("translator", "Claude 还没有密钥", "fail", None, "未配置密钥", "No API key",
     ["在「字幕 > 翻译引擎」中填写 Claude 的 API 密钥。", "没有密钥时，选择「自动」。"],
     ["Enter the Claude API key in Captions > Translation Engine.", "If you don’t have a key, choose Automatic."]),
    ("translator", "Claude 这次没连上", "warn", None, "无法连接", "Can’t connect",
     ["无法连接 Claude。连接恢复前，字幕显示原文，违禁词报警不受影响。", "检查网络连接。", "技术细节：TimeoutError"],
     ["Couldn’t connect to Claude. Until it connects, captions show the original text. Banned-term alerts still work.",
      "Check your network connection.", "Details: TimeoutError"]),
    ("translator", "Claude 不认这把密钥", "fail", None, "密钥未被接受", "API key not accepted",
     ["Claude 未接受此密钥（代码 401）。", "在「字幕 > 翻译引擎」中重新填写密钥。"],
     ["Claude didn’t accept this API key (code 401).", "Enter the key again in Captions > Translation Engine."]),
    ("translator", "Claude 里没有模型", "fail", None, "模型不可用", "Model unavailable",
     ["Claude 没有模型 claude-x（代码 404）。", "在「字幕 > 翻译引擎」中选择其他引擎。"],
     ["Claude doesn’t have the model claude-x (code 404).", "Choose another engine in Captions > Translation Engine."]),
    ("translator", "没能确认 Claude 的密钥", "warn", None, "密钥未验证", "API key not verified",
     ["无法验证 Claude 的密钥（代码 500）。"], ["Couldn’t verify the Claude API key (code 500)."]),
    ("deepl", "DeepL 不认这把密钥", "fail", None, "密钥未被接受", "API key not accepted",
     ["DeepL 未接受此密钥（代码 403）。", "在「字幕 > 翻译引擎」中重新填写密钥。"],
     ["DeepL didn’t accept this API key (code 403).", "Enter the key again in Captions > Translation Engine."]),
    ("deepl", "DeepL 能用，但译成", "warn", None, "DeepL · 未使用词表", "DeepL · No glossary",
     ["译为 en 时，DeepL 不使用词表，商品名可能不准确。"],
     ["DeepL doesn’t use its glossary for en, so product names may be less accurate."]),
    ("deepl", "DeepL 连不上", "fail", None, "无法连接", "Can’t connect",
     ["无法连接 DeepL。", "检查 API 密钥和网络连接，或在「字幕 > 翻译引擎」中选择本地 Hy-MT2。",
      "技术细节：connection reset"],
     ["Couldn’t connect to DeepL.",
      "Check the API key and your network connection, or choose Local Hy-MT2 in Captions > Translation Engine.",
      "Details: connection reset"]),
    ("deepl", "DeepL 能用，但词表没用上", "warn", None, "DeepL · 未使用词表", "DeepL · No glossary",
     ["DeepL 未使用词表，商品名可能不准确。", "词表创建失败时，2 分钟后自动重试。"],
     ["DeepL isn’t using its glossary, so product names may be less accurate.",
      "If the glossary couldn’t be created, the app tries again in 2 minutes."]),
    ("deepl", "DeepL（付费 API）", "ok", None, "DeepL", "DeepL", None, None),
    ("deepl", "DeepL + 原生术语表", "ok", None, "DeepL", "DeepL", None, None),
    ("watchlist", "banned_terms.txt 读不出来", "fail", None, "无法读取", "Can’t read",
     ["无法读取 banned_terms.txt，违禁词报警不可用。", "1. 确认该文件可以正常打开。", "2. 点「停止」，再点「开始翻译」。",
      "技术细节：PermissionError"],
     ["Couldn’t read banned_terms.txt, so there won’t be any alerts.", "1. Check that the file opens.",
      "2. Click Stop, then click Start.", "Details: PermissionError"]),
    ("watchlist", "违禁词表是空的", "fail", None, "无可用词条", "No usable terms",
     ["词表为空时，不会报警。", "1. 打开程序文件夹中的 banned_terms.txt。", "2. 每行填写一个词或短语，保存。",
      "3. 点「开始翻译」生效。"],
     ["There are no alerts while the list is empty.", "1. Open banned_terms.txt in the app folder.",
      "2. Enter one word or phrase per line, then save.", "3. Click Start to apply."]),
    ("watchlist", "2 条已生效", "ok", None, "2 个词条", "2 terms", None, None),
    ("glossary", "还没有商品词表", "warn", None, "未配置", "Not set up",
     ["没有词表时，商品名和行业用语可能翻译不准确。", "在程序文件夹中的 glossary.txt 中添加条目。"],
     ["Without a glossary, product names and slang may be translated inaccurately.",
      "Add entries to glossary.txt in the app folder."]),
    ("glossary", "1 条已生效", "ok", None, "1 个条目", "1 entry", None, None),
    ("glossary", "2 条已生效", "ok", None, "2 个条目", "2 entries", None, None),
    ("audit", "能正常写入", "ok", None, "可用", "Available", None, None),
    ("resolver", "缺一个查流地址的组件", "fail", None, "未安装", "Not installed",
     ["缺少 yt-dlp，无法获取流地址。", "重新打开程序，缺少的组件会自动安装。"],
     ["yt-dlp is missing, so the app can’t look up stream URLs.",
      "Reopen the app to install the missing component automatically."]),
    ("resolver", "能查流地址", "ok", None, "可用", "Available", None, None),
    ("resolver", "没找到能读 TikTok 登录的浏览器", "warn", None, "部分可用", "Partly available",
     ["未找到可读取 TikTok 登录的浏览器，部分正在直播的直播间可能显示为未开播。", "在 Safari 或 Chrome 中登录 TikTok。"],
     ["No browser to read a TikTok sign-in from was found. Some live streams may show as not live.",
      "Sign in to TikTok in Safari or Chrome."]),
    ("browser_login", "这一项只检查 macOS", "ok", "off", "不适用", "Not applicable", None, None),
    ("browser_login", "没找到能读 TikTok 登录的浏览器", "warn", None, "未找到浏览器", "No browser found",
     ["仅影响需要登录才能观看的直播间。", "在 Safari 或 Chrome 中登录 TikTok。"],
     ["This only affects streams that need a sign-in.", "Sign in to TikTok in Safari or Chrome."]),
    ("browser_login", "这次运行没有读取浏览器数据", "ok", "off", "未检查", "Not checked", None, None),
    ("comments", "已按 --no-comments", "ok", "off", "已关闭", "Off", ["由启动参数 --no-comments 关闭。"],
     ["Turned off by the --no-comments launch option."]),
    ("comments", "弹幕组件 TikTokLive", "ok", None, "TikTokLive 7.0.0", "TikTokLive 7.0.0", None, None),
    ("disk", "无法读取磁盘剩余空间", "warn", None, "无法读取", "Can’t read", None, None),
    ("disk", "只剩 2.5 GB", "fail", None, "剩余 2.5 GB", "2.5 GB left",
     ["完整安装约需 6 GB。", "清理磁盘空间后，重新打开程序。", "占用情况见「记录与系统 > 磁盘空间」。"],
     ["A full install needs about 6 GB.", "Free up space, then reopen the app.",
      "To see what’s using space, go to Records and System > Storage."]),
    ("disk", "只剩 4.2 GB", "warn", None, "剩余 4.2 GB", "4.2 GB left",
     ["完整安装约需 6 GB，模型可能无法下载完整。", "清理磁盘空间。", "占用情况见「记录与系统 > 磁盘空间」。"],
     ["A full install needs about 6 GB, so models may not finish downloading.", "Free up space.",
      "To see what’s using space, go to Records and System > Storage."]),
    ("disk", "剩余 120 GB", "ok", None, "剩余 120 GB", "120 GB left", None, None),
]
ROW_BUTTONS = {"违禁词表是空的": ("添加", "Add"), "还没有商品词表": ("添加", "Add")}


@pytest.mark.parametrize("scenario, detail, level, dot, zh, en, zh_more, en_more", STATE_ROWS)
def test_state_and_details_of_each_row(scenario, detail, level, dot, zh, en, zh_more, en_more, monkeypatch, tmp_path):
    rows = [r for r in _rows(scenario, monkeypatch, tmp_path)
            if str(r["detail"]).startswith(detail) and r.get("state") == zh]
    assert rows, (detail, zh)
    for row in rows:
        english = _english(row)
        assert (row["level"], row.get("dot"), english["state"]) == (level, dot, en)
        assert (row["more"].split("\n") if "more" in row else None) == zh_more
        assert (english["more"].split("\n") if "more" in row else None) == en_more
        assert row["fix"] == ""
        assert (row.get("more_label"), english.get("more_label")) == ROW_BUTTONS.get(detail, (None, None))


_LOGIN_ZH = "仅影响需要登录才能观看的直播间。"
_LOGIN_EN = "This only affects streams that need a sign-in."


@pytest.mark.parametrize("observed, zh, en, zh_more, en_more", [
    ({"safari": "not_logged_in", "chrome": "readable"}, "未找到登录", "No sign-in found",
     ["Safari：未找到 TikTok 登录；Chrome：无法确认是否已登录 TikTok", _LOGIN_ZH, "在 Safari 或 Chrome 中登录 TikTok。"],
     ["Safari: no TikTok sign-in found; Chrome: couldn’t tell whether you’re signed in to TikTok", _LOGIN_EN,
      "Sign in to TikTok in Safari or Chrome."]),
    ({"safari": "not_logged_in", "chrome": "cannot_decrypt"}, "无法读取", "Can’t read",
     ["Safari：未找到 TikTok 登录；Chrome：无法解密登录信息", _LOGIN_ZH, "在 Safari 或 Chrome 中登录 TikTok。",
      "1. 点「开始翻译」。", "2. 出现请求访问「Chrome Safe Storage」的「钥匙串」对话框时，输入电脑密码。", "3. 点「始终允许」。"],
     ["Safari: no TikTok sign-in found; Chrome: couldn’t unlock the sign-in", _LOGIN_EN,
      "Sign in to TikTok in Safari or Chrome.", "1. Click Start.",
      "2. If a keychain dialog asks for access to “Chrome Safe Storage”, enter this computer’s password.",
      "3. Click Always Allow."]),
    ({"chrome": "keychain_wait"}, "无法读取", "Can’t read",
     ["Chrome：读取未完成", _LOGIN_ZH, "如出现「钥匙串」对话框，点「始终允许」后重试。"],
     ["Chrome: reading didn’t finish", _LOGIN_EN, "If a keychain dialog is on screen, click Always Allow, then try again."]),
    ({"chrome": "error:RuntimeError"}, "无法读取", "Can’t read",
     ["Chrome：读取出错（RuntimeError）", _LOGIN_ZH, "问题持续时，将此情况反馈给开发者。"],
     ["Chrome: error while reading (RuntimeError)", _LOGIN_EN, "If this continues, report it to the developer."]),
    ({"safari": "readable", "chrome": "error:OSError"}, "无法读取", "Can’t read",      # 一个看不出、一个出错：两行都给
     ["Safari：无法确认是否已登录 TikTok；Chrome：读取出错（OSError）", _LOGIN_ZH, "打开 Safari，确认已登录 TikTok。",
      "问题持续时，将此情况反馈给开发者。"],
     ["Safari: couldn’t tell whether you’re signed in to TikTok; Chrome: error while reading (OSError)", _LOGIN_EN,
      "Open Safari and check that you’re signed in to TikTok.",
      "If this continues, report it to the developer."]),
    ({"chrome": "readable"}, "无法确认", "Unknown",
     ["Chrome：无法确认是否已登录 TikTok", _LOGIN_ZH, "打开 Chrome，确认已登录 TikTok。"],
     ["Chrome: couldn’t tell whether you’re signed in to TikTok", _LOGIN_EN,
      "Open Chrome and check that you’re signed in to TikTok."]),
    ({"safari": "ok", "chrome": "ok", "firefox": "blocked_by_system"}, "Safari、Chrome", "Safari, Chrome", None, None),
])
def test_the_browser_login_row_picks_one_state(observed, zh, en, zh_more, en_more):
    """没读成的在前、没登录的其次、都没有才是「无法确认」；等级不看这个词。"""
    row = selfcheck._browser_login_row(observed)
    english = _english(row)
    assert (row["state"], english["state"], row["level"]) == (zh, en, "ok" if zh_more is None else "warn")
    assert (row["more"].split("\n") if "more" in row else None) == zh_more
    assert (english["more"].split("\n") if "more" in row else None) == en_more
    assert "more_label" not in row


_KEEP_ZH = "。连接恢复前，字幕显示原文，违禁词报警不受影响。"
_KEEP_EN = ". Until it connects, captions show the original text. Banned-term alerts still work."


@pytest.mark.parametrize("key, status, detail, zh_more, en_more", [
    (None, None, "OpenAI 还没有密钥。",
     ["在「字幕 > 翻译引擎」中填写 OpenAI 兼容接口的 API 密钥。", "没有密钥时，选择「自动」。"],
     ["Enter the OpenAI-compatible API key in Captions > Translation Engine.",
      "If you don’t have a key, choose Automatic."]),
    ("k", OSError(), "OpenAI 这次没连上（OSError）。",
     ["无法连接 OpenAI 兼容接口" + _KEEP_ZH, "检查网络连接。", "技术细节：OSError"],
     ["Couldn’t connect to the OpenAI-compatible API" + _KEEP_EN, "Check your network connection.", "Details: OSError"]),
    ("k", 401, "OpenAI 不认这把密钥（代码 401）。",
     ["OpenAI 兼容接口未接受此密钥（代码 401）。", "在「字幕 > 翻译引擎」中重新填写密钥。"],
     ["The OpenAI-compatible API didn’t accept this API key (code 401).",
      "Enter the key again in Captions > Translation Engine."]),
    ("k", 404, "OpenAI 里没有模型 gpt-x（代码 404）。",
     ["OpenAI 兼容接口没有模型 gpt-x（代码 404）。", "在「字幕 > 翻译引擎」中选择其他引擎。"],
     ["The OpenAI-compatible API doesn’t have the model gpt-x (code 404).",
      "Choose another engine in Captions > Translation Engine."]),
    ("k", 500, "没能确认 OpenAI 的密钥（代码 500）。",
     ["无法验证 OpenAI 兼容接口的密钥（代码 500）。"], ["Couldn’t verify the OpenAI-compatible API key (code 500)."]),
])
def test_the_openai_row_uses_the_name_on_screen(monkeypatch, key, status, detail, zh_more, en_more):
    """选了 OpenAI 兼容接口：点开的详情和主行、设置下拉里同一个叫法；审计和终端记的 detail 还是原句。"""
    from app import translator
    monkeypatch.setattr(translator, "api_key", lambda name: key)

    class Compatible:
        PROBE_CHECKS_MODEL = True
        model = "gpt-x"

        async def probe_key(self):
            if isinstance(status, Exception):
                raise status
            return status

    row = run(selfcheck._check_paid_api("openai", "OPENAI_API_KEY", Compatible()))
    assert str(row["detail"]) == detail
    assert row["more"].split("\n") == zh_more
    assert _english(row)["more"].split("\n") == en_more


@pytest.mark.parametrize("scenario", sorted(SCENARIOS))
def test_every_row_has_a_state(scenario, monkeypatch, tmp_path):
    """漏写 state 时页面会把整句 detail 露到主行。"""
    assert not [str(r["detail"]) for r in _rows(scenario, monkeypatch, tmp_path) if not r.get("state")]


def test_final_wording_of_rows_the_scenarios_do_not_make(monkeypatch, tmp_path):
    from app import pipeline

    monkeypatch.setattr(pipeline, "DENOISE_MODEL", tmp_path / "missing.rnnn")
    row = run(selfcheck.check_denoise(SimpleNamespace(denoise="auto"), {"checksum_mismatch": True}))
    assert (row["detail"], row["state"], row["more"]) == (
        "降噪没装好，背景音乐会影响识别。", "下载失败",
        "下载的文件未通过校验，未保存。\n背景音乐会影响识别。\n下次点「开始翻译」时自动重新下载。\n"
        "问题持续时，将此情况反馈给开发者。")
    assert (_english(row)["detail"], _english(row)["state"], _english(row)["more"]) == (
        "Noise reduction isn’t installed, so background music can affect recognition.", "Download failed",
        "The downloaded file didn’t pass verification and wasn’t saved.\nBackground music can affect recognition.\n"
        "The app downloads it again the next time you click Start.\nIf this continues, report it to the developer.")

    row = run(selfcheck.check_watchlist(Detector(count=6, effective=0, warnings=[WARNING])))
    assert row["detail"] == "词表里的词都匹配不上，不会报警。" + WARNING
    assert _english(row)["detail"] == "None of the listed terms can match, so there won’t be any alerts. " + WARNING

    # 全匹配不上、又没有逐条说明：主行到句号为止，末尾不带空格
    row = run(selfcheck.check_watchlist(Detector(count=6, effective=0)))
    assert row["detail"] == "词表里的词都匹配不上，不会报警。"
    assert row["state"] == "无可用词条"
    assert row["more"] == "所有词条都无法匹配，不会报警。\n修改 banned_terms.txt 后，点「停止」，再点「开始翻译」。"
    assert _english(row)["detail"] == "None of the listed terms can match, so there won’t be any alerts."


def test_final_wording_of_the_comments_main_lines(monkeypatch, tmp_path):
    rows = _rows("comments", monkeypatch, tmp_path)
    pairs = {(str(r["detail"]), _english(r)["detail"], r["state"], _english(r)["state"]) for r in rows}
    assert ("弹幕组件还没装上，看不到弹幕。字幕和违禁词报警照常。",
            "The comments component isn’t installed yet, so comments won’t show. Captions and banned-term alerts "
            "still work.", "未安装", "Not installed") in pairs
    assert ("弹幕组件太旧（7.0.0，要 7.0.1 以上），有时会连不上弹幕。",
            "The comments component is out of date (7.0.0, needs 7.0.1 or later), so comments sometimes can’t "
            "connect.", "需要更新", "Update required") in pairs


def test_final_wording_of_the_audit_log_command_line(monkeypatch, tmp_path):
    """Mac / Linux 上写不进去：命令前面那一行。Windows 跑器上也按 posix 的那一臂认。"""
    from app import audit

    monkeypatch.setattr(audit, "LOG_DIR", Unwritable())
    with monkeypatch.context() as mp:
        coro = selfcheck.check_audit()
        mp.setattr(selfcheck.os, "name", "posix")
        row = _now(coro)
    zh, en = row["more"].split("\n"), _english(row)["more"].split("\n")
    assert zh[:2] == ["写入恢复前，漏报无法事后核查。", "在「终端」中运行以下命令："]
    assert en[:2] == ["Until it can write again, missed alerts can’t be checked afterward.", "Run this command in Terminal:"]
    assert zh[2] == en[2] and zh[2].startswith("sudo chown ")
    assert len(zh) == len(en) == 4 and zh[3].startswith("技术细节：") and en[3].startswith("Details: ")
    assert (row["state"], _english(row)["state"]) == ("无法写入", "Can’t write") and "more_label" not in row


@pytest.mark.parametrize("first, zh, en", [
    ({}, "未找到可用的浏览器", "No supported browser found"),
    ({"safari": "error:x"}, "已重新检查：Safari：读取出错（x）", "Checked again: Safari: error while reading (x)"),
    ({"safari": "no_browser_data"}, "已重新检查：Safari：未找到浏览器数据\n在 Safari 中登录 TikTok。",
     "Checked again: Safari: no browser data found\nSign in to TikTok in Safari."),
])
def test_final_wording_of_the_check_again_notice(first, zh, en):
    from app import browser_login as bl

    notice = bl.recheck_notice(first, terminal=False)
    assert notice == zh
    assert i18n.text(notice, i18n.EN) == en


# ---- G8：审计和终端与界面语言无关 ---------------------------------------------------------------

def test_selfcheck_audit_and_terminal_do_not_depend_on_the_ui_language(monkeypatch, tmp_path,
                                                                        capsys):
    rows = [r for name in sorted(SCENARIOS) for r in _rows(name, monkeypatch, tmp_path)]

    async def fake_run_all(*args, **kwargs):
        return rows

    monkeypatch.setattr(selfcheck, "run_all", fake_run_all)

    async def scenario(p):
        p.args, p.detector, p.glossary, p.translator = SimpleNamespace(), None, None, None
        await p.run_selfcheck()

    results = run_in_both_languages(scenario, tmp_path / "g8", capsys)
    assert_language_independent(results)
    zh_audit, zh_out, zh_got = results[i18n.ZH]
    # 终端和审计确实写了这些行（中文），不是两边都空
    assert "[自检] ❌ 音频组件 ffmpeg：找不到 ffmpeg，收不到直播声音。" in zh_out
    assert '"name": "语音识别"' in "\n".join(zh_audit)
    # 本机页面：中文那次是中文，英文那次是英文
    _, _, en_got = results[i18n.EN]
    zh_rows = next(m for m in zh_got if m["type"] == "selfcheck")["checks"]
    en_rows = next(m for m in en_got if m["type"] == "selfcheck")["checks"]
    assert len(en_rows) == len(zh_rows) == len(rows)
    assert {c["name"] for c in en_rows} <= ENGLISH_NAMES
    assert not [c for c in en_rows for k in ("name", "detail", "state", "more") if CJK.search(c.get(k, ""))]
    assert zh_rows[0]["name"] == rows[0]["name"] and CJK.search(zh_rows[0]["name"])
