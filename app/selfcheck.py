# i18n: done
"""启动自检：确认每项能力**真的在工作**，而不是「配置看起来对」。

这个模块的存在理由是一次真实事故：RNNoise 降噪从来没跑起来过。模型文件
存在、代码路径也走到了，但文件是残缺的（下载时短读），于是每次启动都
静默降级为「本次不降噪」——只在一行日志里说了句「下载失败或校验未过」，
而那行日志没人看。工具带着「已经在降噪」的假象跑了很久。

由此定下三条原则：

  1. **实测，不查配置**。降噪不是看文件在不在，而是真的用 0.1 秒静音跑一遍
     arnndn；翻译不是看有没有配引擎，而是真的 ping 一次。
  2. **静默降级必须变成可见状态**。每一项都有明确的 ok / warn / fail，
     并且推到界面上，而不是只 print。
  3. **区分「主动关掉」和「悄悄坏了」**。用户显式 --denoise off 是 ok；
     模型坏了导致降不了噪是 fail。两者绝不能显示成同一个样子。
"""
import asyncio
import os
import shutil
from pathlib import Path

from .i18n import L, LN, bimap, fit, of

ROOT = Path(__file__).resolve().parent.parent

OK, WARN, FAIL = "ok", "warn", "fail"

# 每一行自检的名字，按稳定 id 查：界面用的都是这里的值；审计和终端里有三行仍记改名前的（app/audit.py selfcheck_name）。直播中只重查识别
# 那一行时，pipeline 也按 NAMES["asr"] 在整轮结果里认出它（L() 的结果按中文比较相等，
# 测试里 _check("语音识别", …) 造的行照样认得出）。
# 不能用（FAIL）的行，原来的「能做的事」在 app/selfcheck_log.py FIXES（顶上那条提示的终端原句要用）：加一种、改 detail 要对着改
# 自检的 name / detail / fix 都写成 L()：终端和审计拿中文，界面在发出去的那一刻换英文
NAMES = {"ffmpeg": L("音频组件", "Audio"), "denoise": L("人声降噪", "Noise Reduction"),
         "asr": L("语音识别", "Speech Recognition"),
         "translator": L("翻译引擎", "Translation Engine"),
         "watchlist": L("违禁词表", "Banned-Term List"), "glossary": L("商品词表", "Glossary"),
         "audit": L("审计日志", "Audit Log"), "resolver": L("直播流解析", "Stream Lookup"),
         "browser_login": L("浏览器登录", "Browser Login"),
         "comments": L("观众弹幕", "Comments"), "comment_guard": L("弹幕留意", "Comment Review"),
         "disk": L("磁盘空间", "Storage")}


# 自检行上可以点的那一下：值是页面要发回来的控制指令（handle_control 的 mtype），页面据此画按钮
ACTION_DOWNLOAD_ASR = "download_asr_model"


def _check(name, level, detail, fix="", action=None, size_mb=None, busy=False, state=None,
           note=None, more=None, more_label=None, dot=None):
    """一行自检。action 是这一行上能点的那一下（目前只有 ACTION_DOWNLOAD_ASR：待机时提前下载识别模型，
    见 app/pipeline_asr_fetch.py）；带 action 时一起带上 size_mb（按钮上写多大，不知道是 None）和
    busy（正在做，按钮置灰）。没有 action 的行不带这三个键。审计只记 name / level / detail，页面不显示 detail。

    下面五个只管界面怎么显示（web/app.js selfcheckLine 画成标准的一行），不影响等级、计数和审计。每一行都要给 state，
    别的没给就不带那个键：
    state       主行右边的状态词或数值，不成句（「未配置」「剩余 4.0 GB」）
    note        名称下方的次要色小字，一句
    more        点开才有的详情。一行一条的列表，或者自己用换行分好的一段；没给就用 fix。fda 按整行比对
    more_label  展开按钮上的字（「授权」「添加」）；没给就只画箭头
    dot         圆点颜色，只有 "off"（灰，没开）；别的跟着 level 走"""
    if dot not in (None, "off"):
        raise ValueError("dot 只能是 None 或 off：{!r}".format(dot))  # i18n: terminal
    row = {"name": name, "level": level, "detail": detail, "fix": fix}
    if action:
        row.update(action=action, size_mb=size_mb, busy=bool(busy))
    if isinstance(more, (list, tuple)):
        more = L("\n", "\n").join(more)
    shown = {"state": state, "note": note, "more": more, "more_label": more_label, "dot": dot}
    row.update((key, value) for key, value in shown.items() if value)
    return row


async def _to_thread(fn, *args):
    return await asyncio.get_running_loop().run_in_executor(None, fn, *args)


def _importable(name):
    import importlib
    try:
        importlib.import_module(name)
        return True
    except Exception:
        return False


def _ffmpeg_runs(exe):
    """真的执行一次 ffmpeg -version。

    只解析出路径是不够的：macOS 上 imageio-ffmpeg 带的静态二进制会被 Gatekeeper
    隔离，下载不全或丢了可执行位也一样——文件在，一跑就失败。那种情况下如果
    这里报绿，锅会甩到降噪头上（降噪探测真的会跑 ffmpeg，于是它变红），
    用户按提示去删降噪模型，永远修不好。"""
    import subprocess
    try:
        r = subprocess.run([exe, "-version"], stdout=subprocess.PIPE,
                           stderr=subprocess.STDOUT, timeout=15)
        return r.returncode == 0
    except Exception:
        return False


async def check_ffmpeg():
    from .ffmpeg_bin import ffmpeg_source, find_ffmpeg
    exe = find_ffmpeg()
    if exe is None:
        return _check(NAMES["ffmpeg"], FAIL,
                      L("找不到 ffmpeg，收不到直播声音。",
                        "Couldn’t find ffmpeg, so the app can’t get the stream’s audio."),
                      state=L("未安装", "Not installed"),
                      more=[L("缺少 ffmpeg，无法接收直播声音。",
                              "ffmpeg is missing, so the app can’t receive stream audio."),
                            L("重新打开程序，缺少的组件会自动安装。",
                              "Reopen the app to install the missing component automatically.")])
    if not await _to_thread(_ffmpeg_runs, exe):
        return _check(NAMES["ffmpeg"], FAIL,
                      L("ffmpeg 跑不起来，收不到直播声音。",
                        "ffmpeg won’t run, so the app can’t get the stream’s audio."),
                      state=L("不可用", "Unavailable"),
                      more=[L("ffmpeg 无法运行，无法接收直播声音。",
                              "ffmpeg can’t run, so the app can’t receive stream audio."),
                            L("1. macOS 提示「无法验证开发者」时，在「系统设置 > 隐私与安全性」中允许打开。",
                              "1. If macOS says the developer can’t be verified, allow it in System Settings > "
                              "Privacy & Security."),
                            L("2. 仍不可用时，在「终端」中运行 brew install ffmpeg。",
                              "2. If it’s still unavailable, run brew install ffmpeg in Terminal.")])
    return _check(NAMES["ffmpeg"], OK, L("实测可用（{}）", "Working ({})").format(ffmpeg_source()), state="ffmpeg")


_MUSIC_AFFECTS = L("背景音乐会影响识别。", "Background music can affect recognition.")


async def check_denoise(args, state=None):
    """降噪是对抗背景音乐的第一道防线，必须实测能初始化。

    state 是管线这一次下载模型的结果（Pipeline._denoise_check_state）：下载下来的文件和固定版本的
    sha256 对不上时（专家审查 I5），文件没有保存，这一行是 FAIL——不能还说「尚未下载、开播时自动下载」，
    那会让人以为开播时就好了。"""
    from .pipeline import DENOISE_MODEL, _arnndn_probe
    if getattr(args, "denoise", "auto") == "off":
        return _check(NAMES["denoise"], OK,
                      L("已按 --denoise off 主动关闭", "Turned off with --denoise off"),
                      state=L("已关闭", "Off"), dot="off",
                      more=[L("由启动参数 --denoise off 关闭。", "Turned off by the --denoise off launch option.")])
    if not DENOISE_MODEL.exists():
        if (state or {}).get("checksum_mismatch"):
            return _check(NAMES["denoise"], FAIL,
                          L("降噪没装好，背景音乐会影响识别。",
                            "Noise reduction isn’t installed, so background music can affect recognition."),
                          state=L("下载失败", "Download failed"),
                          more=[L("下载的文件未通过校验，未保存。",
                                  "The downloaded file didn’t pass verification and wasn’t saved."),
                                _MUSIC_AFFECTS,
                                L("下次点「开始翻译」时自动重新下载。",
                                  "The app downloads it again the next time you click Start."),
                                L("问题持续时，将此情况反馈给开发者。",
                                  "If this continues, report it to the developer.")])
        return _check(NAMES["denoise"], WARN,
                      L("降噪还没下载，第一次点「开始翻译」时会自动下。",
                        "Noise reduction isn’t downloaded yet. It downloads the first time you click Start."),
                      state=L("未下载", "Not downloaded"),
                      more=[L("首次点「开始翻译」时自动下载。",
                              "It downloads automatically the first time you click Start.")])
    if await _to_thread(_arnndn_probe, str(DENOISE_MODEL)):
        size = DENOISE_MODEL.stat().st_size // 1024
        return _check(NAMES["denoise"], OK,
                      L("实测可用（模型 {} KB）", "Working (model {} KB)").format(size),
                      state=L("可用", "Available"))
    return _check(NAMES["denoise"], FAIL,
                  L("降噪用不了，背景音乐会影响识别。",
                    "Noise reduction won’t run, so background music can affect recognition."),
                  state=L("不可用", "Unavailable"),
                  more=[_MUSIC_AFFECTS,
                        L("1. 删除程序文件夹中的 models/bd.rnnn。", "1. Delete models/bd.rnnn in the app folder."),
                        L("2. 点「开始翻译」，程序会重新下载。", "2. Click Start. The app downloads it again.")])


# app/asr.py 的 Transcriber 在模型放掉之后又被调 transcribe 时抛的 RuntimeError 原文。那一行在
# 识别路径上（spec §0.3 不变量 3），不改成 L()；连续出错改用 CPU 后，它经 pipeline 的
# fallback["error"] 进到「语音识别」行的 Details: 后面，在这里换成双语，英文界面才不露中文。
# tests/test_i18n_selfcheck_en.py 钉着 asr.py 抛的正是这句
_ASR_RELEASED = L("识别模型已释放", "The speech model had already been unloaded")


# 识别组件没装（两种后端同一句）
_ASR_MISSING = L("语音识别的组件没装好，听不了直播。",
                 "The speech recognition component isn’t installed, so the app can’t monitor streams.")
# 「语音识别」几种行的详情里同样的几句
_ASR_REINSTALL = [L("1. 重新打开程序，缺少的组件会自动安装。",
                    "1. Reopen the app to install the missing component automatically."),
                  L("2. 问题持续时，将此情况反馈给开发者。", "2. If this continues, report it to the developer.")]
_ASR_HALF_SPEED = L("识别速度慢一倍以上，长时间监听时报警可能延后。",
                    "Recognition is more than twice as slow, and alerts may be delayed in long sessions.")
_ASR_LATE_CAPTIONS = L("开播时模型未下载完，字幕会延后出现。",
                       "If the model isn’t downloaded when you go live, captions start late.")
_NO_GPU = L("未使用 GPU", "Not using GPU")
_TECH_DETAILS = L("技术细节：{}", "Details: {}")
# 没查完的那一行的状态词；顶上提示认它（pipeline._selfcheck_incident_text）：没查完不写成「不可用」
CHECK_FAILED = L("检查失败", "Check failed")


def _asr_missing():
    return _check(NAMES["asr"], FAIL, _ASR_MISSING, state=L("未安装", "Not installed"),
                  more=[L("缺少语音识别组件，无法监听直播。",
                          "The speech recognition component is missing, so the app can’t monitor streams.")]
                  + _ASR_REINSTALL)


def _asr_error(error):
    """识别出错的原文，放在 Details: 后面。别的识别库抛的英文原文照样当数据显示；只有 asr.py
    自己那句中文换成双语（L() 按中文比较相等，所以和普通 str 比得上）。"""
    return _ASR_RELEASED if error == _ASR_RELEASED else error


async def check_asr(args, state=None):
    """state 是管线实际加载的结果（Pipeline._asr_check_state）：加载失败、出错后改用了
    CPU——这些比按配置推一遍更可信，所以先看它。"""
    state = state or {}
    fallback = state.get("fallback")
    if fallback:
        error = _asr_error(fallback.get("error"))
        return _check(NAMES["asr"], WARN,
                      L("语音识别换成了慢的方式，报警可能会晚。技术细节：{}",
                        "Speech recognition switched to a slower mode, so alerts may be late. Details: {}")
                      .format(error or L("无错误详情", "not available")),
                      state=L("已改用 CPU", "Switched to CPU"),
                      more=[L("识别速度较慢，报警可能延后。", "Recognition is slower, so alerts may be delayed."),
                            L("1. 直播结束后重新打开程序。", "1. Reopen the app after the stream."),
                            _ASR_REINSTALL[1]] + ([_TECH_DETAILS.format(error)] if error else []))
    load_error = state.get("load_error")
    if load_error:
        return _check(NAMES["asr"], FAIL,
                      L("语音模型没加载成，这场没有字幕和违禁词报警。",
                        "The speech model didn’t load, so there are no captions or banned-term alerts this "
                        "session."),
                      state=L("模型加载失败", "Model didn’t load"),
                      more=[L("本场没有字幕和违禁词报警。",
                              "There are no captions or banned-term alerts this session."),
                            L("1. 检查网络连接和磁盘空间。", "1. Check your network connection and storage."),
                            L("2. 点「开始翻译」重试。", "2. Click Start to try again."),
                            L("3. 仍不可用时，重新打开程序。", "3. If it’s still unavailable, reopen the app.")])
    try:
        from .asr import asr_plan
        # 和开播时（_run_session）、待机提前下载（pipeline_asr_fetch）用同一份推导：device 必须一起传，
        # recommend 把 backend/model/device/compute_type 当成一组互相牵连的值重算。少传 device，自检算出的
        # 就不是待会儿真正要加载的那套配置——报「ct2 + large-v3」而管线加载的是别的，等于白检。
        rec = asr_plan(args)
    except Exception as exc:
        return _check(NAMES["asr"], FAIL,
                      L("硬件探测失败：{}", "Couldn’t detect the hardware: {}").format(of(exc)),
                      state=CHECK_FAILED,
                      more=[L("无法读取本机硬件信息，无法确认语音识别是否可用。",
                              "Couldn’t read this computer’s hardware information, so the app can’t tell whether "
                              "speech recognition works."),
                            _TECH_DETAILS.format(of(exc))])
    model = rec["model"]
    # 这几个库第一次 import 要几百毫秒到一秒，放线程里做——run_selfcheck 特意
    # 挂在后台就是为了不挡住界面，在协程里同步 import 等于白挂
    if rec["backend"] == "mlx":
        if not await _to_thread(_importable, "mlx_whisper"):
            return _asr_missing()
    elif not await _to_thread(_importable, "faster_whisper"):
        return _asr_missing()
    cached = _model_cached(model, rec["backend"])
    fetching = bool(state.get("fetching"))
    size_mb = _model_size_mb(model)
    size = _size_text(size_mb)
    detail = L("{} + {}（{}）", "{} + {} ({})").format(rec["backend"], model, L("模型已下载", "model downloaded"))

    # Apple Silicon 却在用 CPU 后端 = 这台机器的能力只发挥了一小部分。
    # 实测（hwdetect）CPU 跑 turbo 的 RTF 是 0.99——勉强跟得上，跑久了必然积压，
    # 而且只能用较小的模型。以前这里只如实报「ct2 + large-v3-turbo」，不说
    # 「你本可以快一倍」，用户看不出有什么不对。一台 M4 就这样一直跑在慢路径上。
    try:
        from .hwdetect import detect
        info = detect()
    except Exception:
        info = {}
    if info.get("apple_silicon") and rec["backend"] != "mlx":
        # 首次安装没装上 mlx-whisper 时留了放弃记号，重开程序不会补装——那时不能再说
        # 「重新打开会自动安装」，要说哪天没装上、程序接下来会做什么、中控能做什么
        from .bootstrap import mlx_giveup_note
        note = mlx_giveup_note(ROOT)
        steps = _ASR_REINSTALL if note is None else [
            note,
            L("手动安装：直播结束后，在「终端」中运行以下命令，再重新打开程序。",
              "To install it manually, run this command in Terminal after the stream, then reopen the app."),
            _pip_line("mlx-whisper", upgrade=False)]
        return _check(NAMES["asr"], WARN,
                      L("语音识别没用上这台 Mac 的 GPU，慢一倍多，播久了报警可能会晚。",
                        "Speech recognition isn’t using this Mac’s GPU. It’s more than twice as slow, and "
                        "alerts may be late in long sessions."),
                      state=_NO_GPU, more=[_ASR_HALF_SPEED] + steps)
    if info.get("rosetta"):
        # I10：Apple 芯片上跑着 Intel 版 Python（经 Rosetta 转译）。这时 platform.machine() 报
        # x86_64，上面那句「有 GPU 加速能力」认不出来，以前这一行照样报绿，识别却一直在 CPU 上跑。
        # 重开程序补装没用（mlx-whisper 没有 Intel 版），能做的只有换一个原生的 Python
        return _check(NAMES["asr"], WARN,
                      L("Python 装成了 Intel 版，语音识别很慢，播久了报警可能会晚。",
                        "This Python is the Intel version, so speech recognition is slow and alerts may be "
                        "late in long sessions."),
                      state=_NO_GPU,
                      more=[L("当前 Python 为 Intel 版，识别速度较慢，长时间监听时报警可能延后。",
                              "The current Python is the Intel version, so recognition is slow and alerts may be "
                              "delayed in long sessions."),
                            python_switch_steps()])
    if cached:
        backend = "mlx-whisper" if rec["backend"] == "mlx" else "faster-whisper"
        return _check(NAMES["asr"], OK, detail, state="{} {}".format(backend, model))
    # 待机时就能下：这一行带一个「下载」（web/app.js renderSelfcheck 画按钮，点了发 download_asr_model）。
    # 上面两种 WARN（Apple 芯片却在用 CPU、Rosetta）不带：那时要做的是换后端 / 换 Python，换了之后要的是
    # 另一个模型，现在下的用不上
    # 主行写多大不带「约」，详情里带（2026-10-29 新装机：large-v3 约 3.1 GB，第一次点开始才下，直播已经开始了）
    short = _size_text(size_mb, about=False)
    more = [_ASR_LATE_CAPTIONS]
    if fetching:
        detail = (L("正在下载语音模型（{}）", "Downloading the speech model ({})").format(size) if size
                  else L("正在下载语音模型", "Downloading the speech model"))
        state = (L("下载中 · {}", "Downloading… {}").format(short) if short
                 else L("下载中", "Downloading…"))
    else:
        detail = (L("语音模型还没下载（{}）", "The speech model isn’t downloaded yet ({})").format(size) if size
                  else L("语音模型还没下载", "The speech model isn’t downloaded yet"))
        state = (L("未下载 · {}", "Not downloaded · {}").format(short) if short
                 else L("未下载", "Not downloaded"))
        if size:
            more.append(L("下载大小{}。", "The download is {}.").format(size))
    return _check(NAMES["asr"], WARN, detail, action=ACTION_DOWNLOAD_ASR, size_mb=size_mb, busy=fetching,
                  state=state, more=more)


def _model_size_mb(model):
    """识别模型的大致下载体积（MB，app/asr.py MODEL_SIZES_MB）；不在表里（直接给的 HF 仓库名）是 None。"""
    from .asr import MODEL_SIZES_MB
    return MODEL_SIZES_MB.get(model)


def _size_text(size_mb, about=True):
    """「约 3.1 GB」「约 484 MB」；不知道多大是 None。about=False 不带「约」（状态里写的那种，和首页那一行同一种写法）。"""
    if not size_mb:
        return None
    if not about:
        return "{:.1f} GB".format(size_mb / 1000) if size_mb >= 1000 else "{} MB".format(size_mb)
    if size_mb >= 1000:
        return L("约 {:.1f} GB", "about {:.1f} GB").format(size_mb / 1000)
    return L("约 {} MB", "about {} MB").format(size_mb)


def _hub_dirs():
    """HuggingFace 缓存目录。三个环境变量都要认，顺序与 huggingface_hub 一致。"""
    for var in ("HF_HUB_CACHE", "HUGGINGFACE_HUB_CACHE"):
        val = os.environ.get(var)
        if val:
            return Path(val)
    hf = os.environ.get("HF_HOME")
    return Path(hf) / "hub" if hf else Path.home() / ".cache" / "huggingface" / "hub"


# faster-whisper 的短名→仓库映射：turbo 不在 Systran 名下，猜前缀会查错目录，
# 模型明明下全了自检却一直 WARN「模型还没下载」
_CT2_REPOS = {"large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
              "turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
              "distil-large-v3": "Systran/faster-distil-whisper-large-v3"}


def _ct2_repo(model):
    try:
        from faster_whisper.utils import _MODELS
        if model in _MODELS:
            return _MODELS[model]
    except Exception:
        pass
    return _CT2_REPOS.get(model, "Systran/faster-whisper-" + model)


def _model_cached(model, backend):
    """模型是否真的下全了。

    这里踩过三个坑，都会让界面报绿而第一次开播卡在下载上：
      * 子串匹配：`"large-v3" in "…large-v3-turbo"` 为真，turbo 的缓存会冒充
        large-v3；
      * 后端不分：ct2 的 Systran 仓库和 MLX 的 mlx-community 仓库是两个 3GB
        的不同东西，名字里都含 large-v3；
      * 下了一半：HF 一开始传就建好目录结构，得看 snapshots 里有没有落成的
        文件、以及还有没有 .incomplete 残留。
    所以按后端解析出**确切的仓库名**，再验完整性。"""
    from .asr import _MLX_REPOS
    if backend == "mlx":
        repo = _MLX_REPOS.get(model, model)
    else:
        repo = model if "/" in model else _ct2_repo(model)
    target = "models--" + repo.replace("/", "--")
    hub = _hub_dirs()
    entry = hub / target
    if not entry.is_dir():
        return False
    try:
        blobs = entry / "blobs"
        if blobs.is_dir() and any(b.name.endswith(".incomplete") for b in blobs.iterdir()):
            return False        # 还在下载中
        snaps = entry / "snapshots"
        if not snaps.is_dir():
            return False
        return any(any(rev.iterdir()) for rev in snaps.iterdir() if rev.is_dir())
    except OSError:
        return False


async def _ollama_down_hint():
    """Ollama 不通时这一行的 (状态, [详情])：装了就说程序会自己打开，没装就给安装步骤。以前一律写「打开 Ollama」——
    brew 装的机器上根本没有可以「打开」的东西。"""
    from . import localmodel
    if await _to_thread(localmodel.is_installed):
        return (L("Ollama 未运行", "Ollama not running"),
                [L("程序会自动打开 Ollama。", "The app opens Ollama automatically."),
                 L("仍未运行时，手动打开 Ollama，然后在「字幕 > 翻译引擎」中点「保存」。",
                   "If it still isn’t running, open Ollama yourself, then click Save in Captions > Translation "
                   "Engine.")])
    hint, _url = localmodel.install_hint()
    return L("Ollama 未安装", "Ollama not installed"), [hint]


def _ollama_down(label, hint):
    """选了本机引擎、Ollama 没在运行的那一行。hint 是 _ollama_down_hint 给的 (状态, [详情])。"""
    state, steps = hint
    return _check(NAMES["translator"], FAIL,
                  L("{} 用不了，Ollama 没在运行。", "{} isn’t available. Ollama isn’t running.").format(label),
                  state=state, more=[L("{} 需要 Ollama。", "{} needs Ollama.").format(label)] + steps)


def _translator_off():
    return _check(NAMES["translator"], OK,
                  L("已按 --translator none 主动关闭", "Turned off with --translator none"),
                  state=L("已关闭", "Off"), dot="off",
                  more=[L("由启动参数 --translator none 关闭。",
                          "Turned off by the --translator none launch option.")])


def _paid_state(engine):
    from .translator import engine_label
    return L("{} · 付费 API", "{} · Paid API").format(engine_label(engine))


def _switched_to_google(args):
    """正在用 Google 时：是不是程序换过来的（不是用户选的）。只决定界面上写「已改用 Google」还是引擎名。
    算换的：选的是要密钥的引擎，在用的却是 Google（DeepL 额度用完，设置仍是 deepl）；选的是「自动」而且留着说明
    （中途从本地模型改走 Google，或启动时上次选的引擎没有密钥、回落到「自动」）。
    不算：一开始就选「自动」、本机没有本地模型；选了本地引擎、模型还没下好，先接着用原来的 Google。"""
    from .translator import ENGINE_KEY_ENV

    name = getattr(args, "translator", "auto")
    return name in ENGINE_KEY_ENV or (name == "auto" and bool(getattr(args, "translator_note", None)))


async def check_translator(args, translator=None):
    """报的必须是**管线真正在用的那个引擎**，不是这里重新推导一遍。

    踩过的坑：这里曾经自己复制了一份 auto 的选择逻辑。后来默认档从 7B 改回
    1.8B，只改了 create_translator，这份副本没跟上——于是程序实际用着 1.8B，
    面板却写着「本地 Hy-MT2 7B」。自检报错东西，比不自检更糟：它会让人相信
    一个错误的事实。所以现在直接问已经建好的对象。
    """
    name = getattr(args, "translator", "auto")
    if name == "none" or (translator is None and name == "none"):
        return _translator_off()

    if translator is not None:
        from .translator import model_listed

        engine = getattr(translator, "name", "?")
        model = getattr(getattr(translator, "inner", translator), "model", "")
        if engine in ("hymt2", "hymt2-7b"):
            tier = "7B" if "7B" in model else "1.8B"
            names = await _to_thread(_ollama_tags)
            if names is None:
                return _ollama_down(L("本地 Hy-MT2 {}", "Local Hy-MT2 {}").format(tier), await _ollama_down_hint())
            # Ollama 在跑不等于能翻：模型不在，每句 /api/generate 都回 404。以前这里
            # 只 ping /api/tags，切到本机没有的 7B 之后这一行照样是绿的
            if model and not model_listed(model, names):
                return _model_missing(L("本地 Hy-MT2 {}", "Local Hy-MT2 {}").format(tier), model)
            note = (L("、术语最准，但更吃内存", ", most accurate on terms, uses more memory")
                    if tier == "7B" else "")
            return _check(NAMES["translator"], OK,
                          L("本地 Hy-MT2 {}（离线、无限流{}）",
                            "Local Hy-MT2 {} (offline, unlimited{})").format(tier, note),
                          state=L("本地 Hy-MT2 {}", "Local Hy-MT2 {}").format(tier))
        if engine == "gemma":
            names = await _to_thread(_ollama_tags)
            if names is None:
                return _ollama_down(L("本地 TranslateGemma", "Local TranslateGemma"), await _ollama_down_hint())
            if model and not model_listed(model, names):
                return _model_missing(L("本地 TranslateGemma", "Local TranslateGemma"), model)
            return _check(NAMES["translator"], OK,
                          L("本地 TranslateGemma（离线、无限流）",
                            "Local TranslateGemma (offline, unlimited)"),
                          state=L("本地 TranslateGemma", "Local TranslateGemma"))
        if engine == "google":
            from . import localmodel
            # 装好 Ollama 之后模型是程序自己拉的，不用再让用户敲 ollama pull
            hint, _url = localmodel.install_hint()
            # 数据去向变了，不点开也要看得见；用户自己选的 Google 只写引擎名
            switched = _switched_to_google(args)
            return _check(NAMES["translator"], WARN,
                          L("在用 Google 免费翻译，播久了可能整段翻不出来。违禁词报警照常。",
                            "Using free Google translation. In long sessions, whole stretches may go "
                            "untranslated. Banned-term alerts still work."),
                          state=(L("已改用 Google", "Switched to Google") if switched
                                 else L("Google 免费接口", "Google (free)")),
                          note=(L("字幕正发送至 Google", "Captions are now sent to Google") if switched
                                else None),
                          more=[L("字幕将发送至 Google。", "Captions are sent to Google."),
                                L("长时间监听时，部分字幕可能无法翻译。违禁词报警不受影响。",
                                  "In long sessions, some captions may go untranslated. Banned-term alerts still "
                                  "work."),
                                L("改用本机翻译：", "To translate on this computer:"), hint])
        if engine == "deepl":
            return await _check_deepl(args, translator)
        key = {"claude": "ANTHROPIC_API_KEY", "openai": "OPENAI_API_KEY"}.get(engine)
        if key:
            return await _check_paid_api(engine, key, translator)
        return _check(NAMES["translator"], OK, L("{}（付费 API）", "{} (paid API)").format(engine),
                      state=_paid_state(engine))

    # 没有引擎对象（还没建，或翻译被关掉）——只能就配置说话，不假装知道更多
    if name == "none":
        return _translator_off()
    return _check(NAMES["translator"], WARN,
                  L("翻译引擎尚未初始化", "The translation engine hasn’t started yet."),
                  state=L("未就绪", "Not ready"),
                  more=[L("点「开始翻译」后重新检查。", "It’s checked again after you click Start.")])


def _model_missing(label, model):
    return _check(NAMES["translator"], FAIL,
                  L("{} 的模型 {} 还没下好，字幕先显示原文，违禁词报警照常。",
                    "{} needs the model {}, which isn’t downloaded yet. Captions show the original text. "
                    "Banned-term alerts still work.").format(label, model),
                  state=L("模型未下载", "Model not downloaded"),
                  more=[L("{} 需要模型 {}。下载完成前，字幕显示原文，违禁词报警不受影响。",
                          "{} needs the model {}. Until it’s downloaded, captions show the original text. "
                          "Banned-term alerts still work.").format(label, model),
                        L("未监听时自动下载，进度显示在首页。",
                          "It downloads automatically when you’re not monitoring, with progress on the home "
                          "screen."),
                        L("也可在「字幕 > 翻译引擎」中选择其他引擎。",
                          "You can also choose another engine in Captions > Translation Engine.")])


# 验证 Claude 密钥时接口回 400、原话是「这把密钥没绑工作区，请求里要带工作区 ID」（translator.workspace_missing）。
# 只说接口说了什么和能做的两件事；工作区 ID 只有「字幕 > 翻译引擎」选 Claude 时有框可填
WORKSPACE_MISSING_TEXT = L("这把 Claude 密钥没绑工作区，翻译用不了。",
                           "This Claude API key isn’t tied to a workspace, so it can’t translate.")
# 二选一，不分先后，所以用圆点不用 1、2
WORKSPACE_FIX_ENGINE = L("此 Claude 密钥未绑定工作区，无法翻译。违禁词报警不受影响。选择以下任一方法：\n"
                         "• 在 Claude Console 中新建密钥并选择工作区（例如 Default），然后填入「字幕 > 翻译引擎」。\n"
                         "• 在「字幕 > 翻译引擎」中填写工作区 ID。ID 以 wrkspc_ 开头，位于 Console 的 Workspaces 页面。",
                         "This Claude API key isn’t tied to a workspace, so it can’t translate. Banned-term alerts "
                         "still work. Do one of these:\n"
                         "• In the Claude Console, create a key with a workspace selected (for example, "
                         "Default), then enter it in Captions > Translation Engine.\n"
                         "• Enter the workspace ID in Captions > Translation Engine. It starts with wrkspc_ and "
                         "is on the Workspaces page in the Console.")


def _key_rejected(label, status, shown=None):
    """密钥没通过（401 / 403）：付费接口和 DeepL 同一行。label 进审计的原句，shown 是界面上的引擎名（不给就同一个）。"""
    return _check(NAMES["translator"], FAIL,
                  L("{} 不认这把密钥（代码 {}）。", "{} didn’t accept this API key (code {}).").format(label, status),
                  state=L("密钥未被接受", "API key not accepted"),
                  more=[fit(L("{} 未接受此密钥（代码 {}）。", "{} didn’t accept this API key (code {})."),
                            shown or label, status),
                        L("在「字幕 > 翻译引擎」中重新填写密钥。",
                          "Enter the key again in Captions > Translation Engine.")])


_CANT_CONNECT = L("无法连接", "Can’t connect")


def _in_sentence(engine, first=False):
    """引擎名放进整句里：兼容接口的英文前面加冠词（first 是句首，用大写的 The），中文和别的引擎同 engine_label。
    标题、状态行、「No OpenAI-compatible API key」这类不是整句，不走这里。"""
    from .translator import engine_label
    if engine != "openai":
        return engine_label(engine)
    name = L("{}", "the {}").format(engine_label(engine))
    return bimap(lambda text: text[:1].upper() + text[1:], name) if first else name      # 中文是 OpenAI 开头，不受影响


async def _check_paid_api(engine, key, translator):
    """Claude / OpenAI。

    密钥可以来自环境变量，也可以是界面里填的（settings.json）。以前这里只看环境
    变量：界面填了密钥、翻译明明在工作，这一行却一直红着「需要先设置环境变量」，
    教会中控无视红条。

    有密钥时再真问一次接口（列模型，不花 token，最多等 5 秒）：密钥被拒、模型下线，
    这一行要在开播前变红，而不是等整场字幕都翻不出来。"""
    from .translator import api_key, key_label

    label = {"claude": "Claude", "openai": "OpenAI"}.get(engine, engine)     # 审计、终端的原句里用
    shown, whose = _in_sentence(engine), key_label(engine)                   # 详情里用：和主行、设置下拉里同一个叫法
    if not api_key(key):
        return _check(NAMES["translator"], FAIL,
                      L("{} 还没有密钥。", "No API key for {} yet.").format(label),
                      state=L("未配置密钥", "No API key"),
                      more=[fit(L("在「字幕 > 翻译引擎」中填写 {} 的 API 密钥。",
                                  "Enter the {} API key in Captions > Translation Engine."), whose),
                            L("没有密钥时，选择「自动」。", "If you don’t have a key, choose Automatic.")])
    inner = getattr(translator, "inner", translator)
    probe = getattr(inner, "probe_key", None)
    if probe is None:
        return _check(NAMES["translator"], OK, L("{}（付费 API）", "{} (paid API)").format(label),
                      state=_paid_state(engine))
    try:
        status = await asyncio.wait_for(probe(), timeout=5)
    except Exception as exc:
        return _check(NAMES["translator"], WARN,
                      L("{} 这次没连上（{}）。", "Couldn’t reach {} this time ({}).").format(
                          label, type(exc).__name__),
                      state=_CANT_CONNECT,
                      more=[fit(L("无法连接 {}。连接恢复前，字幕显示原文，违禁词报警不受影响。",
                                  "Couldn’t connect to {}. Until it connects, captions show the original text. "
                                  "Banned-term alerts still work."), shown),
                            L("检查网络连接。", "Check your network connection."),
                            _TECH_DETAILS.format(type(exc).__name__)])
    if status in (401, 403):
        return _key_rejected(label, status, _in_sentence(engine, first=True))
    if status == 400 and getattr(inner, "probe_workspace_missing", False):
        return _check(NAMES["translator"], FAIL, WORKSPACE_MISSING_TEXT,
                      state=L("未绑定工作区", "No workspace"), more=WORKSPACE_FIX_ENGINE)
    if status == 404 and getattr(inner, "PROBE_CHECKS_MODEL", False):
        model = getattr(inner, "model", None) or getattr(inner, "MODEL", "?")
        return _check(NAMES["translator"], FAIL,
                      L("{} 里没有模型 {}（代码 404）。", "{} doesn’t have the model {} (code 404).").format(
                          label, model),
                      state=L("模型不可用", "Model unavailable"),
                      more=[fit(L("{} 没有模型 {}（代码 404）。", "{} doesn’t have the model {} (code 404)."),
                                _in_sentence(engine, first=True), model),
                            L("在「字幕 > 翻译引擎」中选择其他引擎。",
                              "Choose another engine in Captions > Translation Engine.")])
    if status != 200:
        return _check(NAMES["translator"], WARN,
                      L("没能确认 {} 的密钥（代码 {}）。", "Couldn’t check the {} API key (code {}).").format(
                          label, status),
                      state=L("密钥未验证", "API key not verified"),
                      more=[fit(L("无法验证 {} 的密钥（代码 {}）。", "Couldn’t verify the {} API key (code {})."),
                                whose, status)])
    return _check(NAMES["translator"], OK,
                  L("{}（付费 API，密钥已验证）", "{} (paid API, key verified)").format(label),
                  state=_paid_state(engine))


async def _check_deepl(args, translator):
    """DeepL 的成败几乎全系于原生术语表，所以这里真的去把表建出来。

    实测同一批 60 句：不挂术语表词表遵从率 26.5%，挂上 91.8%。表建不起来
    时 DeepL 照样会返回通顺的中文——商品名全是直译，屏幕上看不出异常。
    这正是自检要防的那类静默退化，只看配置没有用，必须实际建一次。

    探针用 `--source` 指定的语言，没指定就按西语：glossary.txt 是一份西语
    商品词表，而且免费版只有一个术语表槽位——与其等第一句字幕来认领（万一
    那句被判成英语，槽位就被占错了），不如在这里定死。
    """
    from .glossary import load as load_glossary

    inner = getattr(translator, "inner", translator)
    target = getattr(args, "target", "zh-CN")
    source = (getattr(args, "source", None) or "es").lower()
    if not hasattr(inner, "_ensure_glossary"):
        return _check(NAMES["translator"], OK, L("DeepL（付费 API）", "DeepL (paid API)"), state="DeepL")
    # 先问一次用量：DeepL 最轻的鉴权请求。密钥被拒（401/403）时下面建术语表同样
    # 失败，而那条路只会报「术语表没建起来」——等于把一把被拒的密钥说成「已就绪」
    try:
        status, _usage = await inner._api("GET", "/v2/usage")
    except Exception:
        status = None          # 连不上或回应读不懂：交给下面建术语表那一步去报
    if status in (401, 403):
        return _key_rejected("DeepL", status)
    if target not in inner._GLOSSARY_TARGET:
        return _check(NAMES["translator"], WARN,
                      L("DeepL 能用，但译成 {} 时用不了它的词表，商品名可能翻不准。",
                        "DeepL works, but its glossary isn’t used for {}, so product names may be less "
                        "accurate.").format(target),
                      state=L("DeepL · 未使用词表", "DeepL · No glossary"),
                      more=[L("译为 {} 时，DeepL 不使用词表，商品名可能不准确。",
                              "DeepL doesn’t use its glossary for {}, so product names may be less accurate.").format(
                                  target)])
    try:
        gid = await inner._ensure_glossary(source, target)
    except Exception as exc:
        return _check(NAMES["translator"], FAIL,
                      L("DeepL 连不上（{}）。", "Couldn’t connect to DeepL ({}).").format(of(exc)),
                      state=_CANT_CONNECT,
                      more=[L("无法连接 DeepL。", "Couldn’t connect to DeepL."),
                            L("检查 API 密钥和网络连接，或在「字幕 > 翻译引擎」中选择本地 Hy-MT2。",
                              "Check the API key and your network connection, or choose Local Hy-MT2 in Captions > "
                              "Translation Engine."),
                            _TECH_DETAILS.format(of(exc))])
    if not gid:
        return _check(NAMES["translator"], WARN,
                      L("DeepL 能用，但词表没用上，商品名可能翻不准。",
                        "DeepL works, but its glossary isn’t in use, so product names may be less accurate."),
                      state=L("DeepL · 未使用词表", "DeepL · No glossary"),
                      more=[L("DeepL 未使用词表，商品名可能不准确。",
                              "DeepL isn’t using its glossary, so product names may be less accurate."),
                            L("词表创建失败时，2 分钟后自动重试。",
                              "If the glossary couldn’t be created, the app tries again in 2 minutes.")])
    n = len(inner.glossary_tsv(load_glossary().entries).splitlines())
    # 英文单数那一臂不带条数，所以用显式下标取后两个参数
    return _check(NAMES["translator"], OK,
                  LN(n, "DeepL + 原生术语表（{} 条，{}→{}）",
                     "DeepL + native glossary (1 entry, {1}→{2})",
                     "DeepL + native glossary ({} entries, {}→{})").format(n, source, target),
                  state="DeepL")


def _ollama_tags():
    """Ollama /api/tags 里的模型名列表；连不上返回 None。同步 urllib，放线程池里调。"""
    from .translator import _ollama_models_or_none

    return _ollama_models_or_none()


# 违禁词表一条能用的都没有（空表、词都匹配不上）时的状态词，和首页违禁词卡片同一个
_NO_TERMS = L("无可用词条", "No usable terms")
# 两张词表是空的时，展开步骤的按钮
_ADD = L("添加", "Add")


async def check_watchlist(detector):
    """违禁词表为空 = 这个工具的核心功能没有生效。

    「N 条已生效」只数真能匹配上的：行尾带注释、正则里写了重音或标点的条目能加载，
    却永远匹配不上（检测跑在去掉重音和标点的文本上）——以前它们照样算进「已生效」。"""
    name = NAMES["watchlist"]
    fname = Path(getattr(detector, "source_path", None) or "banned_terms.txt").name
    read_error = getattr(detector, "read_error", None)
    if detector is None or not detector.enabled:
        if read_error:
            return _check(name, FAIL,
                          L("{} 读不出来（{}），不会报警。",
                            "Couldn’t read {} ({}), so there won’t be any alerts.").format(fname, read_error),
                          state=L("无法读取", "Can’t read"),
                          more=[L("无法读取 {}，违禁词报警不可用。",
                                  "Couldn’t read {}, so there won’t be any alerts.").format(fname),
                                L("1. 确认该文件可以正常打开。", "1. Check that the file opens."),
                                L("2. 点「停止」，再点「开始翻译」。", "2. Click Stop, then click Start."),
                                _TECH_DETAILS.format(read_error)])
        return _check(name, FAIL,
                      L("违禁词表是空的，不会报警。",
                        "The banned-term list is empty, so there won’t be any alerts."),
                      state=_NO_TERMS, more_label=_ADD,
                      more=[L("词表为空时，不会报警。", "There are no alerts while the list is empty."),
                            L("1. 打开程序文件夹中的 banned_terms.txt。", "1. Open banned_terms.txt in the app folder."),
                            L("2. 每行填写一个词或短语，保存。", "2. Enter one word or phrase per line, then save."),
                            L("3. 点「开始翻译」生效。", "3. Click Start to apply.")])
    warnings = list(getattr(detector, "load_warnings", None) or [])
    effective = getattr(detector, "effective_count", detector.count)
    # 每条 note 的英文都不带句末句号（与中文一样），由下面的 L("；", ". ").join 接成几句，进 detail（审计记的是它）。
    # shown 是同样几条在详情层里的说法（词表体检的用 ui_text），一条一行
    notes = []
    shown = []
    if getattr(detector, "decode_error", None):
        skipped = list(getattr(detector, "skipped_lines", None) or [])
        # 英文单数那一臂不说条数（「其余 1 条」写成 The other entry），所以用显式下标
        notes.append(LN(effective, "{} 不是 UTF-8 编码，{}，其余 {} 条照常生效——请用 UTF-8 另存",
                        "{0} isn’t UTF-8 encoded. {1}. The other entry is active. Save it as UTF-8",
                        "{} isn’t UTF-8 encoded. {}. The other {} entries are active. Save it as "
                        "UTF-8").format(
            fname,
            LN(len(skipped), "第 {} 行读不出已跳过", "Line {} couldn’t be read and was skipped",
               "Lines {} couldn’t be read and were skipped").format(
                L("、", ", ").join(str(n) for n in skipped[:10])
                + (L("等 {} 行", " and more ({} lines in all)").format(len(skipped))
                   if len(skipped) > 10 else ""))
            if skipped else L("读不出的只有注释行", "Only comment lines couldn’t be read"),
            effective))
        shown.append(_not_utf8_line(fname, skipped, effective))
    notes += [w["text"] for w in warnings[:5]]
    shown += [w["ui_text"] for w in warnings[:5]]
    if len(warnings) > 5:
        notes.append(LN(len(warnings) - 5, "另有 {} 条同类问题", "1 more similar issue",
                        "{} more similar issues").format(len(warnings) - 5))
        shown.append(LN(len(warnings) - 5, "另有 {} 条类似问题。", "1 more similar issue.",
                        "{} more similar issues.").format(len(warnings) - 5))
    shown.append(L("修改 {} 后，点「停止」，再点「开始翻译」。",
                   "Edit {}, then click Stop, then click Start.").format(fname))
    if effective <= 0:
        return _check(name, FAIL,
                      L("词表里的词都匹配不上，不会报警。",
                        "None of the listed terms can match, so there won’t be any alerts.")
                      + (L("", " ") + L("；", ". ").join(notes) if notes else ""),
                      state=_NO_TERMS,
                      more=[L("所有词条都无法匹配，不会报警。",
                              "None of the terms can match, so there won’t be any alerts.")] + shown)
    if notes:
        return _check(name, WARN,
                      LN(effective, "{} 条已生效；", "1 entry active. ",
                         "{} entries active. ").format(effective) + L("；", ". ").join(notes),
                      state=LN(effective, "{} 个词条 · 需检查", "1 term · Needs checking",
                               "{} terms · Needs checking").format(effective),
                      more=shown)
    return _check(name, OK,
                  LN(detector.count, "{} 条已生效", "1 entry active",
                     "{} entries active").format(detector.count),
                  state=LN(detector.count, "{} 个词条", "1 term", "{} terms").format(detector.count))


def _not_utf8_line(fname, skipped, effective):
    """违禁词表不是 UTF-8 时详情里的那一行：跳过了哪几行（超过 10 个只列前 10 个和总数）、还有多少条有效、怎么存。"""
    if skipped:
        numbers = L("、", ", ").join(str(n) for n in skipped[:10])
        if len(skipped) > 10:
            numbers += L(" 等 {}", " and more ({} lines in all)").format(len(skipped))
        lost = LN(len(skipped), "已跳过第 {} 行", "Line {} was skipped.", "Lines {} were skipped.").format(numbers)
        left = LN(effective, "其余 {} 个词条有效。", "The other term is active.",
                  "The other {} terms are active.").format(effective)
    else:
        lost = L("仅注释行无法读取", "Only comment lines couldn’t be read.")
        left = LN(effective, "{} 个词条有效。", "The only term is active.", "All {} terms are active.").format(effective)
    return L("{} 不是 UTF-8 编码，{}，{}将文件另存为 UTF-8。",
             "{} isn’t UTF-8 encoded. {} {} Save the file as UTF-8.").format(fname, lost, left)


async def check_glossary(glossary):
    if glossary is None or not glossary.enabled:
        return _check(NAMES["glossary"], WARN,
                      L("还没有商品词表，商品名和行话可能翻错。",
                        "No glossary yet, so product names and slang may be mistranslated."),
                      state=L("未配置", "Not set up"), more_label=_ADD,
                      more=[L("没有词表时，商品名和行业用语可能翻译不准确。",
                              "Without a glossary, product names and slang may be translated inaccurately."),
                            L("在程序文件夹中的 glossary.txt 中添加条目。",
                              "Add entries to glossary.txt in the app folder.")])
    return _check(NAMES["glossary"], OK,
                  LN(len(glossary.entries), "{} 条已生效", "1 entry active",
                     "{} entries active").format(len(glossary.entries)),
                  state=LN(len(glossary.entries), "{} 个条目", "1 entry", "{} entries").format(len(glossary.entries)))


async def check_audit():
    from .audit import LOG_DIR
    try:
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        probe = LOG_DIR / ".write_probe"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
        return _check(NAMES["audit"], OK, L("能正常写入", "Can write to the log"),
                      state=L("可用", "Available"))
    except OSError as exc:
        # FAIL 而不是 WARN：写不进去就是整场没有证据——报警照常上屏，审计里一条没有。
        # WARN 时界面只显示「1 项提醒」且不自动展开，等于没说
        windows = os.name == "nt"
        steps = [_audit_fix(windows)]
        if not windows:
            steps.insert(0, L("在「终端」中运行以下命令：", "Run this command in Terminal:"))
        return _check(NAMES["audit"], FAIL,
                      L("写不进去（{}），有没有漏报事后查不了。",
                        "Can’t write to the log ({}), so missed alerts can’t be checked afterward.").format(of(exc)),
                      state=L("无法写入", "Can’t write"),
                      more=[L("写入恢复前，漏报无法事后核查。",
                              "Until it can write again, missed alerts can’t be checked afterward.")]
                      + steps + [_TECH_DETAILS.format(of(exc))])


def _audit_fix(windows):
    """logs/ 写不进去时能照做的一步。目录归属不对（比如用 sudo 跑过安装或程序）时
    chown 能修；logs/ 还没建出来时要改的是它的上一级。"""
    if windows:
        return L("将程序文件夹移出「文档」和「桌面」，或在「受控文件夹访问」中允许 python。",
                 "Move the app folder out of Documents and Desktop, or allow python in "
                 "Controlled folder access.")
    import shlex

    from .audit import LOG_DIR
    target = LOG_DIR if LOG_DIR.exists() else LOG_DIR.parent
    return 'sudo chown -R "$(whoami)" {}'.format(shlex.quote(str(target)))


_SIGN_IN = L("在 Safari 或 Chrome 中登录 TikTok。", "Sign in to TikTok in Safari or Chrome.")


async def check_resolver():
    """能不能拿到直播流地址。TikTok 对未登录请求会把在播房间报成未开播。"""
    if not await _to_thread(_importable, "yt_dlp"):     # yt-dlp 导入很重
        return _check(NAMES["resolver"], FAIL,
                      L("缺一个查流地址的组件（yt-dlp）。",
                        "A component for looking up stream URLs (yt-dlp) is missing."),
                      state=L("未安装", "Not installed"),
                      more=[L("缺少 yt-dlp，无法获取流地址。",
                              "yt-dlp is missing, so the app can’t look up stream URLs."),
                            L("重新打开程序，缺少的组件会自动安装。",
                              "Reopen the app to install the missing component automatically.")])
    from .resolver import _installed_browsers
    browsers = await _to_thread(_installed_browsers)
    if browsers:
        return _check(NAMES["resolver"], OK,
                      L("能查流地址。读登录的顺序：{}", "Working. Sign-ins are read in this order: {}")
                      .format(L(" / ", " / ").join(browsers)),
                      state=L("可用", "Available"))
    return _check(NAMES["resolver"], WARN,
                  L("没找到能读 TikTok 登录的浏览器，有的直播间在播，可能显示没开播。",
                    "No browser to read a TikTok sign-in from was found. Some live streams may show as not "
                    "live."),
                  state=L("部分可用", "Partly available"),
                  more=[L("未找到可读取 TikTok 登录的浏览器，部分正在直播的直播间可能显示为未开播。",
                          "No browser to read a TikTok sign-in from was found. Some live streams may show as not "
                          "live."),
                        _SIGN_IN])


async def check_browser_login(cookies_browser="auto"):
    """有的直播间 TikTok 只把流地址给登录了的观众，那时程序要借浏览器里的 TikTok 登录。
    这一行只看两件事：各浏览器的 cookie 库**读不读得到**、里面有没有登录 cookie 的**名字**。

    绝不解密、绝不调 yt-dlp 的读取函数：解密 Chrome 的 cookie 值要向钥匙串要密钥，
    启动自检会因此弹对话框。2026-09-17 实测 macOS 27 上两个浏览器都是系统拒绝读取，
    而当时界面上没有任何一行说这件事。

    cookies_browser 是命令行的 --cookies-browser（run_all 照 args 给）：登录优先那一步读哪个浏览器由它和设置里的
    cookies_browser_only 定，这一行按同一个规矩判（_browser_login_row 的 first）。"""
    return (await browser_login_state(cookies_browser))[1]


async def browser_login_state(cookies_browser="auto"):
    """(各浏览器的观察 {浏览器: 代码}, 自检「浏览器登录」那一行)。启动自检和「重新检查」
    （pipeline._recheck_browser_login）共用：只用 browser_login.probe，不解密、不碰钥匙串（读 Safari 实测 0.0 秒）。
    不是 macOS 时观察为空，那一行是「本机不适用」。cookies_browser 同 check_browser_login。"""
    import sys

    from . import browser_login as bl

    if sys.platform != "darwin":
        return {}, _check(NAMES["browser_login"], OK,
                          L("这一项只检查 macOS 上的浏览器数据读取权限，本机不适用",
                            "This check only covers reading browser data on macOS. It doesn’t apply "
                            "to this computer."),
                          state=L("不适用", "Not applicable"), dot="off")
    from .resolver import _installed_browsers, _login_first_browsers
    browsers = await _to_thread(_installed_browsers)
    first = await _to_thread(_login_first_browsers, cookies_browser)
    observed = {}
    for browser in browsers:
        observed[browser] = await _to_thread(bl.probe, browser)
    # 走到这里一定是 macOS：带「完全磁盘访问权限」那几步时，那几步旁边画按钮（_browser_login_row 的 buttons）
    return observed, _browser_login_row(observed, first, buttons=bl.fda_buttons_here())


_LOGIN_IMPACT = L("仅影响需要登录才能观看的直播间。", "This only affects streams that need a sign-in.")


def _browser_login_row(observed, first=("safari",), buttons=False):
    """{浏览器: 代码} → 自检的一行。大多数直播间不登录也能解析，所以借不到只是 WARN。

    first 是登录优先那一步要读的浏览器（resolver._login_first_browsers：没点名时只有 Safari，点了名就是那一个，
    --cookies-browser none 时为空）。默认值是没点名时的样子，测试和别处直接拿观察造行时用。

    带「完全磁盘访问权限」那几步时多一个 recheck=True：页面在那几步下面画「重新检查」（web/app.js
    selfcheckSteps），点了发 recheck_browser_login。两种情况带这几步：
      * 有浏览器被系统拒绝读取、又没有哪个读到登录；
      * 别的浏览器读到了登录，登录优先那一步要读的却被系统拒绝读取（login-5，用户 2026-10-29 选 A）。以前这时
        这一行是「通过」、不带步骤：新 Mac 授权之前就是「Safari：系统拒绝读取；Chrome：读到了 TikTok 登录」，
        登录优先那一步每次解析都跳过，中控点「开始翻译」之前看不到任何授权提示，要等第一次解析完窗口顶部才挂出那条
        带步骤的提示。现在是「提醒」（摘要「1 项提醒」；提醒不自己展开，web/app.js nextAutoOpen）。这种情况
        步骤只按被拒的那一步给（「在 Chrome（或 Safari）里登录」不相干），之后和第一种走同一段：按钮之类挂在这一行
        上的东西两种情况都带。detail 只说读不到被拒的那个、别的哪个浏览器里的登录读到了，不说
        Chrome 的登录对哪类直播间管不管用（第八条：那天授权前后两段不是同一分钟配对）。
    审计只记名字、等级和详情（audit.selfcheck），recheck 不进审计。

    buttons=True（browser_login_state，只在 macOS 上走到）：那几步按按钮写（browser_login.fda_steps(buttons=True)），
    这一行再多一个 fda（{按钮: 那一行}，browser_login.fda_button_lines），页面把「打开系统设置」「在访达中显示
    Python」（从终端启动时还有「在访达中显示终端」）接在对应的那一行后面。fda 同样不进审计。"""
    from . import browser_login as bl

    name = NAMES["browser_login"]
    if not observed:
        return _check(name, WARN,
                      L("没找到能读 TikTok 登录的浏览器。只有要登录才能看的直播间用得到。",
                        "No browser to read a TikTok sign-in from was found. Only streams that need a sign-in "
                        "use this."),
                      state=L("未找到浏览器", "No browser found"), more=[_LOGIN_IMPACT, _SIGN_IN])
    if all(code == bl.NOT_READ for code in observed.values()):
        return _check(name, OK,
                      L("这次运行没有读取浏览器数据（测试环境或 TLT_NO_BROWSER）",
                        "Browser data wasn’t read this run (test environment or TLT_NO_BROWSER)"),
                      state=L("未检查", "Not checked"), dot="off")

    def names(browsers):
        return L("、", ", ").join(bl.label(b) for b in browsers)

    more = [bl.observed_text(observed, ui=True), _LOGIN_IMPACT]
    refused = {b: observed[b] for b in first if observed.get(b) == bl.BLOCKED}
    if refused and bl.OK in observed.values():
        # 下面只按被拒的那一步判等级、给步骤（login-5）
        detail = L("读不到 {}，系统没给权限。{} 里的登录读到了。只有要登录才能看的直播间用得到。",
                   "Can’t read {}. macOS hasn’t given the app access. Found a sign-in in {}. Only streams that "
                   "need a sign-in use this.").format(
                       names(refused), names(b for b, c in observed.items() if c == bl.OK))
        observed = refused
    elif any(code == bl.OK for code in observed.values()):
        return _check(name, OK, bl.observed_text(observed),
                      state=names(b for b, c in observed.items() if c == bl.OK))
    elif bl.BLOCKED in observed.values():
        blocked_names = names(b for b, c in observed.items() if c == bl.BLOCKED)
        others = {b: c for b, c in observed.items() if c not in (bl.BLOCKED, bl.NOT_READ)}
        if others:
            detail = L("读不到 {}，系统没给权限。{}。只有要登录才能看的直播间用得到。",
                       "Can’t read {}. macOS hasn’t given the app access. {}. Only streams that need a sign-in "
                       "use this.").format(blocked_names, bl.observed_text(others))
        elif len(observed) > 1:
            detail = L("{} 都读不到，系统没给权限。只有要登录才能看的直播间用得到。",
                       "Can’t read {}. macOS hasn’t given the app access. Only streams that need a sign-in use "
                       "this.").format(blocked_names)
        else:
            detail = L("读不到 {}，系统没给权限。只有要登录才能看的直播间用得到。",
                       "Can’t read {}. macOS hasn’t given the app access. Only streams that need a sign-in use "
                       "this.").format(blocked_names)
    else:
        detail = L("{}。只有要登录才能看的直播间用得到。",
                   "{}. Only streams that need a sign-in use this.").format(bl.observed_text(observed))
    blocked = bl.BLOCKED in observed.values()
    codes = set(observed.values())
    signed_out = codes & {bl.NOT_LOGGED_IN, bl.NO_TIKTOK, bl.NO_DATA}
    if not blocked and bl.READABLE in codes and not signed_out:
        # 看不出登没登录：叫人去看一下。只加在这一行，不进 steps_list
        more.append(L("打开 {}，确认已登录 TikTok。", "Open {} and check that you’re signed in to TikTok.").format(
            names(b for b, c in observed.items() if c == bl.READABLE)))
    more += bl.steps_list(observed, buttons=buttons and blocked, sign_in=_SIGN_IN, scope=False)
    if blocked:
        more.insert(0, bl.FDA_SCOPE)        # 详情第一行：点按钮之前先看到权限的范围
    # 状态词只取一个，先说没读成的，再说没登录的；只用来选字，等级和步骤不看它
    if blocked:
        state = L("未授权", "No access")
    elif codes & {bl.CANNOT_DECRYPT, bl.KEYCHAIN_WAIT} or any(str(c).startswith("error:") for c in codes):
        state = L("无法读取", "Can’t read")
    elif signed_out:
        state = L("未找到登录", "No sign-in found")
    else:
        state = L("无法确认", "Unknown")
    row = _check(name, WARN, detail, state=state, more=more, more_label=L("授权", "Allow") if blocked else None)
    if blocked:
        row["recheck"] = True
        if buttons:
            row["fda"] = bl.fda_button_lines()
    return row


def python_switch_steps(darwin=None):
    """换一个 Python 的照做步骤（I10）：Rosetta 转译的 Python 只能用 CPU 识别时给这一段。
    Python 低于 3.10（本程序最低版本，D14）那一行不用它，用 bootstrap.python_upgrade_steps：
    那时启动器已经不认旧版本建的 .venv，不用删（见那边的说明）。

    为什么要删 .venv：启动器（tools/find_python.sh）有 .venv 时只认建它的那个解释器，新装的
    Python 不删 .venv 永远轮不到；没有 .venv 时按安装位置挑，python.org 装的排在最前面，所以写明
    从 python.org 装。重装组件约 1.4 GB（INSTALL_NEED_GB 里「运行环境」那一份）。
    macOS 的「完全磁盘访问权限」按解释器文件登记（browser_login.fda_targets）：换了 Python，新的
    那个不在列表里，TikTok 要求登录才给流地址的直播间就拿不到流——要提醒重新授权一次（审查小问题）。
    步骤指向「浏览器登录」那一行：login-5 之后那一行在登录优先那一步被系统拒绝读取时带路径和步骤。"""
    import sys
    darwin = sys.platform == "darwin" if darwin is None else darwin
    steps = L("1. 从 python.org 安装 Python 3.10 或更高版本。\n"
              "2. 退出 LiveCueDesk，删除程序文件夹中的 .venv 文件夹。\n"
              "3. 重新打开程序，组件会自动重新安装（约 1.4 GB，需要联网）。",
              "1. Install Python 3.10 or later from python.org.\n"
              "2. Quit LiveCueDesk and delete the .venv folder in the app folder.\n"
              "3. Reopen the app. It reinstalls its components (about 1.4 GB, needs an internet connection).")
    if darwin:
        steps += L("\n4. 为新的 Python 重新授予「完全磁盘访问权限」，步骤见「浏览器登录」一行。",
                   "\n4. Turn on Full Disk Access again for the new Python. The steps are in the Browser Login "
                   "row.")
    return steps


def _pip_line(spec, upgrade=True):
    """手动安装的那一行命令。Windows 默认终端是 PowerShell：以带引号的路径开头的一行
    会被当成表达式报错，前面必须加 &。

    项目根有 constraints.txt 时末尾带 -c 和它的绝对路径（I4）：手动装的也是测试过的那一套版本，
    和程序自己装的一样（命令在哪个目录里粘贴都能跑）。解释器也和程序自己跑 pip 的一样：在 .app
    壳里时抄 .venv/bin/python，不抄壳里那个（macbundle.pip_python）。"""
    from .bootstrap import CONSTRAINTS
    from .macbundle import pip_python
    pinned = ROOT / CONSTRAINTS
    pin = ' -c "{}"'.format(pinned) if pinned.is_file() else ""  # i18n: data（命令行参数）
    # 路径里可能有中文：填进成对的模板，当数据
    return L("{}\"{}\" -m pip install{} \"{}\"{}", "{}\"{}\" -m pip install{} \"{}\"{}").format(
        "& " if os.name == "nt" else "", pip_python(ROOT), " -U" if upgrade else "", spec, pin)


async def check_comments(args):
    """观众弹幕组件 TikTokLive：装没装、版本够不够。只读包元数据，不连 TikTok。

    2026-09-14 弹幕连接每次 HTTP 400，原因是组件停在 7.0.0；那时自检里完全
    没有弹幕这一行，版本过旧这件事在界面上看不见。"""
    import sys

    from .updater import TIKTOKLIVE_MIN, tiktoklive_outdated, tiktoklive_version

    name = NAMES["comments"]
    if getattr(args, "comments", True) is False:
        return _check(name, OK, L("已按 --no-comments 关闭", "Turned off with --no-comments"),
                      state=L("已关闭", "Off"), dot="off",
                      more=[L("由启动参数 --no-comments 关闭。", "Turned off by the --no-comments launch option.")])
    if sys.version_info < (3, 10):
        # I10 + D14：本程序最低版本提到了 3.10（用户 10-22 决定），3.9 上 main.py 在版本检查那里就停下、
        # 弹出「太旧」（bootstrap.refuse_old_python），正常走不到这里。这一行留着兜底：说的不是
        # 「弹幕不可用」，而是整个程序需要升级 Python；照做的步骤用那边的同一段
        # （bootstrap.python_upgrade_steps，不用删 .venv），不用 python_switch_steps（要人删 .venv）
        from .bootstrap import python_upgrade_steps
        return _check(name, WARN,
                      L("这个版本的程序需要 Python 3.10 或更新的版本（当前 {}.{}），需要升级",
                        "This version of the app needs Python 3.10 or later (current: {}.{}). "
                        "Python needs an upgrade.")
                      .format(sys.version_info[0], sys.version_info[1]),
                      state=L("需要更新 Python", "Python update required"),
                      more=[L("程序需要 Python 3.10 或更高版本，当前为 {}.{}。",
                              "The app needs Python 3.10 or later. The current version is {}.{}.").format(
                                  sys.version_info[0], sys.version_info[1]),
                            python_upgrade_steps(inline=True)])
    from .updater import TIKTOKLIVE_SPEC
    terminal = L(" PowerShell ", "PowerShell") if os.name == "nt" else L("「终端」", "Terminal")
    version = await _to_thread(tiktoklive_version)
    if version is None:
        # 只写事实和真实的规则：安装有一小时冷却，这一行不知道此刻有没有在装
        return _check(name, WARN,
                      L("弹幕组件还没装上，看不到弹幕。字幕和违禁词报警照常。",
                        "The comments component isn’t installed yet, so comments won’t show. Captions and "
                        "banned-term alerts still work."),
                      state=L("未安装", "Not installed"),
                      more=[L("缺少弹幕组件，无法显示弹幕。字幕和违禁词报警不受影响。",
                              "The comments component is missing, so comments won’t show. Captions and banned-term "
                              "alerts still work."),
                            L("程序启动和开始监听时自动尝试安装，每小时最多一次。",
                              "The app tries to install it at launch and when you click Start, at most once an "
                              "hour."),
                            L("手动安装：退出程序，在{}中运行以下命令。",
                              "To install it manually, quit the app and run this command in {}.").format(terminal),
                            _pip_line(TIKTOKLIVE_SPEC, upgrade=False)])
    if tiktoklive_outdated(version):
        need = ".".join(str(x) for x in TIKTOKLIVE_MIN)  # i18n: data（版本号）
        # 只写观察到的事实和能做的事：升级此刻是否在跑、下次何时试，这一行都不知道，别说
        return _check(name, WARN,
                      L("弹幕组件太旧（{}，要 {} 以上），有时会连不上弹幕。",
                        "The comments component is out of date ({}, needs {} or later), so comments sometimes "
                        "can’t connect.").format(version, need),
                      state=L("需要更新", "Update required"),
                      more=[L("弹幕组件当前为 {}，需要 {} 或更高版本。弹幕有时可能无法连接。",
                              "The comments component is version {} and needs {} or later. Comments sometimes can’t "
                              "connect.").format(version, need),
                            L("程序启动时自动尝试更新，每小时最多一次。",
                              "The app tries to update it at each launch, at most once an hour."),
                            L("手动更新：退出程序，在{}中运行以下命令。",
                              "To update it manually, quit the app and run this command in {}.").format(terminal),
                            _pip_line(TIKTOKLIVE_SPEC, upgrade=True)])
    return _check(name, OK, L("弹幕组件 TikTokLive {}", "TikTokLive {}").format(version),
                  state="TikTokLive {}".format(version))


async def check_comment_guard(guard):
    """弹幕留意：规则条数和体检警告；选了 Claude 复核就再问一次接口（列模型，不花 token，最多等 5 秒）。

    **这一行最高只到 OK（info 级）**：弹幕留意是次要功能，不能让「启动自检」因为它
    变成要自己展开的状态。复核有问题（没密钥、密钥被拒、连不上）写在这一行的字里，复核先退回只用规则，
    规则照常。只写观察到的事和能做的事。"""
    name = NAMES["comment_guard"]
    state = guard.state()
    if state["status"] == "env_off":
        return _check(name, OK, L("已被环境变量 TLT_COMMENT_GUARD 关闭",
                                  "Turned off by the TLT_COMMENT_GUARD environment variable"),
                      state=L("已关闭", "Off"), dot="off",
                      more=[L("由环境变量 TLT_COMMENT_GUARD 关闭。",
                              "Turned off by the TLT_COMMENT_GUARD environment variable.")])
    if not state["enabled"]:
        return _check(name, OK, L("已关闭", "Off"), state=L("已关闭", "Off"), dot="off")
    notes = []
    issues = []       # 规则有警告时详情里的那一行，放最后
    shown = L("已开启", "On")
    rules = state.get("rules")
    if rules:
        notes.append(LN(rules["count"], "规则 {} 条已生效", "1 rule active", "{} rules active").format(
            rules["count"]))
        shown = LN(rules["count"], "已开启 · 规则 {} 条", "On · 1 rule", "On · {} rules").format(rules["count"])
        if rules["warnings"]:
            notes.append(LN(rules["warnings"], "{} 条体检警告", "1 rule check warning",
                            "{} rule check warnings").format(rules["warnings"]))
            issues.append(LN(rules["warnings"], "规则检查发现 {} 个问题。", "1 issue found in the rules.",
                             "{} issues found in the rules.").format(rules["warnings"]))
    more = []
    if state["backend"] != "claude":
        notes.append(L("不用模型复核", "No model review"))
    else:
        text, shown, more = await _comment_review_note(guard.reviewer)
        notes.append(text)
    return _check(name, OK, L("；", ". ").join(notes), state=shown, more=more + issues)


async def _comment_review_note(reviewer):
    """选了 Claude 复核时：这一行里关于复核的那一句（进 detail，审计记的是它）、主行的状态词、详情的各行
    （为什么没在用、能做的事；复核可用时是空的）。"""
    use_rules = L("只用规则", "Rules only")
    unavailable = L("仅规则 · 复核不可用", "Rules only · Review unavailable")
    if reviewer is None:
        return (L("选了 Claude 复核，但还没有 Claude 密钥，", "Claude review is selected, but there is no Claude API "
                  "key yet. ") + use_rules,
                L("仅规则 · 未配置密钥", "Rules only · No API key"),
                [L("未配置 Claude 密钥，Claude 复核未启用。",
                   "There’s no Claude API key, so Claude review isn’t in use."),
                 L("在「弹幕留意」中填写密钥，或将「模型复核」设为「仅规则」。",
                   "Enter a key in Comment Review, or set Model review to Rules only.")])
    if getattr(reviewer, "prompt", True) is None:
        # 密钥是有的，读不到的是复核提示词：不能说「没有密钥」，也不用去探针（反正不会送）
        return (L("选了 Claude 复核，但读不到复核提示词文件，", "Claude review is selected, but the review prompt "
                  "file couldn’t be read. ") + use_rules, unavailable,
                [L("无法读取复核提示词文件，Claude 复核未启用。",
                   "Couldn’t read the review prompt file, so Claude review isn’t in use."),
                 L("重新安装或更新程序，或将「模型复核」设为「仅规则」。",
                   "Reinstall or update the app, or set Model review to Rules only.")])
    model = "Claude Haiku 5.5" if reviewer.model == "claude-haiku-5-5" else reviewer.model
    try:
        status = await asyncio.wait_for(reviewer.probe_key(), timeout=5)
    except Exception as exc:
        return (L("这次没连上 Claude（{}），先", "Couldn’t reach Claude this time ({}). ").format(type(exc).__name__)
                + use_rules, unavailable,
                [L("无法连接 Claude，Claude 复核未启用。",
                   "Couldn’t connect to Claude, so Claude review isn’t in use."),
                 _TECH_DETAILS.format(type(exc).__name__)])
    if status in (401, 403):
        return (L("Claude 不认这把密钥（代码 {}），", "Claude didn’t accept this API key (code {}). ").format(status)
                + use_rules,
                L("仅规则 · 密钥未被接受", "Rules only · API key not accepted"),
                [L("Claude 未接受此密钥（代码 {}），Claude 复核未启用。",
                   "Claude didn’t accept this API key (code {}), so Claude review isn’t in use.").format(status),
                 L("在「弹幕留意」中重新填写密钥。", "Enter the key again in Comment Review.")])
    if status == 400 and getattr(reviewer, "probe_workspace_missing", False):
        # 二选一，不分先后，所以用圆点不用 1、2（同 WORKSPACE_FIX_ENGINE）
        return (L("这把 Claude 密钥没绑工作区，", "This Claude API key isn’t tied to a workspace. ") + use_rules,
                unavailable,
                [L("此 Claude 密钥未绑定工作区，Claude 复核未启用。选择以下任一方法：",
                   "This Claude API key isn’t tied to a workspace, so Claude review isn’t in use. Do one of these:"),
                 L("• 在 Claude Console 中新建密钥并选择工作区（例如 Default），然后填入「弹幕留意」。",
                   "• In the Claude Console, create a key with a workspace selected (for example, Default), then "
                   "enter it in Comment Review."),
                 L("• 在「字幕 > 翻译引擎」中选择 Claude，填写工作区 ID。ID 以 wrkspc_ 开头，位于 Console 的 "
                   "Workspaces 页面。",
                   "• Choose Claude in Captions > Translation Engine and enter the workspace ID. It starts with "
                   "wrkspc_ and is on the Workspaces page in the Console.")])
    if status == 404:
        return (L("Claude 里没有模型 {}（代码 404），", "Claude doesn’t have the model {} (code 404). ")
                .format(model) + use_rules, unavailable,
                [L("Claude 没有模型 {}（代码 404），Claude 复核未启用。",
                   "Claude doesn’t have the model {} (code 404), so Claude review isn’t in use.").format(model)])
    if status != 200:
        return (L("没能确认 Claude 的密钥（代码 {}），", "Couldn’t check the Claude API key (code {}). ")
                .format(status) + use_rules, unavailable,
                [L("无法验证 Claude 的密钥（代码 {}），Claude 复核未启用。",
                   "Couldn’t verify the Claude API key (code {}), so Claude review isn’t in use.").format(status)])
    return (L("{} 复核可用（密钥已验证）", "{} review is available (key verified)").format(model),
            L("已开启 · Claude 复核", "On · Claude review"), [])


# 一次完整安装的实测占用（见 docs/hardware.zh-CN.md「磁盘空间」）：
#   运行环境 1.4 GB + 语音模型 large-v3 2.9 GB + 翻译模型 1.8B 1.1 GB ≈ 6 GB
# 门槛按这个来，别让用户下到一半才发现放不下。
INSTALL_NEED_GB = 6
_DISK_USAGE = L("占用情况见「记录与系统 > 磁盘空间」。",
                "To see what’s using space, go to Records and System > Storage.")


async def check_disk():
    try:
        free = shutil.disk_usage(ROOT).free / 1024 ** 3
    except OSError:
        return _check(NAMES["disk"], WARN,
                      L("无法读取磁盘剩余空间", "Couldn’t check available storage."),
                      state=L("无法读取", "Can’t read"))
    if free < 3:
        return _check(NAMES["disk"], FAIL,
                      L("只剩 {:.1f} GB，装全要约 {} GB。",
                        "Only {:.1f} GB available. A full install needs about {} GB.").format(
                          free, INSTALL_NEED_GB),
                      state=L("剩余 {:.1f} GB", "{:.1f} GB left").format(free),
                      more=[L("完整安装约需 {} GB。", "A full install needs about {} GB.").format(INSTALL_NEED_GB),
                            L("清理磁盘空间后，重新打开程序。", "Free up space, then reopen the app."),
                            _DISK_USAGE])
    if free < INSTALL_NEED_GB:
        return _check(NAMES["disk"], WARN,
                      L("只剩 {:.1f} GB，装全要约 {} GB，模型可能下不全。",
                        "Only {:.1f} GB available. A full install needs about {} GB, so models may not finish "
                        "downloading.").format(free, INSTALL_NEED_GB),
                      state=L("剩余 {:.1f} GB", "{:.1f} GB left").format(free),
                      more=[L("完整安装约需 {} GB，模型可能无法下载完整。",
                              "A full install needs about {} GB, so models may not finish downloading.").format(
                                  INSTALL_NEED_GB),
                            L("清理磁盘空间。", "Free up space."), _DISK_USAGE])
    left = L("剩余 {:.0f} GB", "{:.0f} GB left").format(free)
    return _check(NAMES["disk"], OK, left, state=left)


async def run_all(args, detector=None, glossary=None, translator=None, asr_state=None, guard=None,
                  denoise_state=None):
    """跑完所有自检。任一项抛异常都不影响其余项——自检自己绝不能拖垮启动。

    探测崩了算 **FAIL，不是 WARN**：崩了意味着这项能力压根没被验证过，和
    「验过了，有点小问题」是两回事。之前记成 WARN，界面上就会出现「✅ 自检
    通过，1 项提醒」而那一项其实是没检成——这正是本模块要消灭的那种「看起来
    没事」。名字也必须带上，否则只剩一个「自检项」，用户不知道是哪块没验。"""
    probes = [
        (NAMES["ffmpeg"], check_ffmpeg()),
        (NAMES["denoise"], check_denoise(args, denoise_state) if denoise_state else check_denoise(args)),
        (NAMES["asr"], check_asr(args, asr_state)),
        (NAMES["translator"], check_translator(args, translator)),
        (NAMES["watchlist"], check_watchlist(detector)),
        (NAMES["glossary"], check_glossary(glossary)),
        (NAMES["audit"], check_audit()),
        (NAMES["resolver"], check_resolver()),
        (NAMES["browser_login"], check_browser_login(getattr(args, "cookies_browser", "auto"))),
        (NAMES["comments"], check_comments(args)),
        (NAMES["disk"], check_disk()),
    ]
    if guard is not None:
        probes.insert(-1, (NAMES["comment_guard"], check_comment_guard(guard)))
    results = await asyncio.gather(*(c for _, c in probes), return_exceptions=True)
    checks = []
    for (name, _), r in zip(probes, results):
        if isinstance(r, BaseException):
            checks.append(_check(name, FAIL,
                                 L("这一项没能检查完（{}）——它是好是坏都不知道",
                                   "This check didn’t finish ({}), so the app can’t tell "
                                   "whether this part works.").format(of(r)),
                                 state=CHECK_FAILED,
                                 more=[L("检查未完成，无法确认此项是否可用。其他功能不受影响。",
                                         "The check didn’t finish, so the app can’t tell whether this part works. "
                                         "Other features aren’t affected."),
                                       L("将以下信息反馈给开发者。", "Send the details below to the developer."),
                                       _TECH_DETAILS.format(of(r) or type(r).__name__)]))
        else:
            checks.append(r)
    return checks


def summarize(checks):
    fails = sum(1 for c in checks if c["level"] == FAIL)
    warns = sum(1 for c in checks if c["level"] == WARN)
    return {"total": len(checks), "fail": fails, "warn": warns,
            "ok": len(checks) - fails - warns}
