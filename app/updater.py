# i18n: done
"""自动更新：启动时检查 GitHub 最新 release，UI 一键更新（git 安装）并自动重启。

安全边界：只做 fast-forward，且要求工作区干净——绝不覆盖用户的本地改动；
ZIP 下载（无 .git）的安装只提示去下载页，不尝试自动更新。

一键更新的顺序（见 Updater._apply_inner）：先 `git fetch --tags --force` 取新版本（只动网络，监听
照常），确认能快进了才暂停监听；先按新版本的清单装依赖，装好了才合并代码并重启。
任何一步失败，工作区还是旧代码，监听在当前版本上恢复。

更新到的是提示里那个 release 的标签（专家审查 S3），不是跟踪分支的末端：以前提示来自
releases/latest，合并的却是 @{u}，落后的安装会把 main 上还没发版的提交一并装上。标签必须在
跟踪的分支上（主线）、并且能快进，否则不更新。代价：经一键更新拿不到还没发版的提交。
"""
import asyncio
import importlib.machinery
import importlib.metadata
import importlib.util
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from .bootstrap import (MLX_GIVEUP, OPTIONAL_DISTS, clear_mlx_giveup, filter_requirements,
                        is_apple_silicon, managed_env, mlx_retry_due, new_log_path,
                        read_mlx_giveup, record_requirements_failure,
                        recorded_requirements_digest, requirements_digest,
                        skipped_for_this_machine, write_mlx_giveup, write_requirements_stamp)
from .i18n import L
from .macbundle import pip_python
from .settings import load_settings, save_setting

ROOT = Path(__file__).resolve().parent.parent
# 距上次提示不足这么久，就只静默刷新版本信息，不再弹醒目提示
QUIET_NOTICE_SEC = 6 * 3600

# 弹幕组件 TikTokLive 的最低版本。2026-09-14 同房间、同分钟、只换版本的配对实测：
# Euler 签名服务把连接派到备用推流线路时，7.0.0 把回传的路由参数原样拼进握手
# 地址，握手 HTTP 400；7.0.1（2026-09-10，上游 PR #377）做了编码，连上并收到评论。
TIKTOKLIVE_MIN = (7, 0, 1)
TIKTOKLIVE_SPEC = "TikTokLive>=7.0.1,<8"
# 弹幕连接被拒时找补丁版本的冷却：pip 要去问 PyPI，拒绝又往往连着来
TIKTOKLIVE_FRESHEN_COOLDOWN_SEC = 6 * 3600
# 更新检查失败（断网、PyPI 不通、pip 出错）后多久可以再试：失败不进六小时冷却，
# 否则网络一分钟后就恢复了，修复版本却要再等六小时才拿得到
TIKTOKLIVE_FRESHEN_RETRY_SEC = 600


_import_cache_lock = threading.Lock()


def _refresh_import_caches():
    """pip 刚改完环境时，让包元数据的查找重新扫目录。尽力而为，出什么事都不抛。

    标准库的这个刷新函数会遍历并删改全局的 sys.path_importer_cache；两个线程同时调用时，后到的
    那个去删一条已经被删掉的相对路径条目，抛 KeyError。2026-09-17 Windows CI 实测到的就是
    KeyError: '.'，调用栈在 _begin_session → tiktoklive_version()——放在真实程序里，等于这一场
    开播以「内部错误」失败。锁管住我们自己的并发调用，try 管住别人的。"""
    with _import_cache_lock:
        try:
            importlib.invalidate_caches()
        except Exception:
            pass


def tiktoklive_version():
    """已安装的 TikTokLive 版本号；没装返回 None。只读包元数据、不 import 这个库
    （它要求 Python 3.10+，主进程不碰它，见 comment_source.py 模块说明）。"""
    _refresh_import_caches()        # pip 刚装完/升完，元数据查找的路径缓存可能是旧的
    try:
        return importlib.metadata.version("TikTokLive")
    except Exception:
        return None


def tiktoklive_outdated(version):
    """低于 TIKTOKLIVE_MIN 算过旧。认不出的版本号不算过旧——宁可不升，也不因为
    一个怪版本号反复拉 pip。"""
    if not version:
        return False
    m = re.match(r"(\d+)\.(\d+)(?:\.(\d+))?", str(version))
    if not m:
        return False
    return tuple(int(x or 0) for x in m.groups()) < TIKTOKLIVE_MIN


def _version_tuple(version):
    m = re.match(r"(\d+)\.(\d+)(?:\.(\d+))?", str(version or ""))
    return tuple(int(x or 0) for x in m.groups()) if m else None


def _packaging_version():
    """packaging 的 Version 类（pytest、pip 都带它）；拿不到返回 None。"""
    try:
        from packaging.version import Version
        return Version
    except Exception:
        try:
            from pip._vendor.packaging.version import Version
            return Version
        except Exception:
            return None


def _not_newer(candidate, installed):
    Version = _packaging_version()
    if Version is not None:
        try:
            return Version(candidate) <= Version(installed)
        except Exception:
            pass
    return (_version_tuple(candidate) or ()) <= (_version_tuple(installed) or ())


async def _reap(proc):
    """kill 之后必须再 wait 一次去 reap，否则残留僵尸进程。"""
    try:
        proc.kill()
    except Exception:
        pass
    try:
        await proc.wait()
    except Exception:
        pass


def _open_pip_log(log_path, args):
    if not log_path:
        return None
    try:
        fh = open(str(log_path), "ab")
        fh.write("$ pip install {}  ({})\n".format(
            " ".join(str(a) for a in args),               # i18n: terminal（pip 日志文件）
            datetime.now().isoformat(timespec="seconds")).encode("utf-8"))
        fh.flush()        # 子进程接着往同一个文件追加，先把这行落下去
        return fh
    except OSError:
        return None


def _close_pip_log(fh, outcome):
    if fh is None:
        return
    try:
        fh.write("[pip 结束：{}]\n".format(outcome).encode("utf-8"))   # i18n: terminal（pip 日志文件）
        fh.close()
    except (OSError, ValueError):
        pass


async def _call_announce(announce):
    try:
        await announce()
    except Exception:
        pass


def _setting_float(key):
    try:
        return float(load_settings().get(key) or 0)
    except (TypeError, ValueError):
        return 0.0


# 一键更新各步的时限。fetch 在监听照常进行时跑，卡住也只是这次不更新；合并和 pip
# 跑在监听暂停之后，必须有上限，超时就在当前版本上把监听恢复起来
FETCH_TIMEOUT_SEC = 90
GIT_LOCAL_TIMEOUT_SEC = 120
# 暂停监听之后装新依赖的总时限（整份清单装不上时，只装非可选组件的那次也算在里面）
UPDATE_PIP_TIMEOUT_SEC = 600
# 空闲时后台补装 mlx-whisper：要下 torch 等几百 MB；一开始监听就撤
MLX_RETRY_TIMEOUT_SEC = 1800
PIP_ABORT_POLL_SEC = 2.0
PIP_ABORTED = "aborted"
PIP_SKIPPED = "skipped"
# 点「更新」时 pip 锁被占着，先等这么久：后台的 mlx-whisper 安装每 PIP_ABORT_POLL_SEC
# 秒看一次有没有在更新，看到就自己撤。等不到的（yt-dlp 保鲜这类不会撤的）这次就不更新
UPDATE_LOCK_WAIT_SEC = 2 * PIP_ABORT_POLL_SEC + 1
MLX_READY_TEXT = L("GPU 加速已安装，下播后重新打开程序生效\n"
                   "重新打开后首次开始时，可能需要下载约 3 GB 的模型。",
                   "GPU acceleration installed. Reopen the app after the stream.\n"
                   "The first time you start after that, about 3 GB may need to download.")
# 同一条在终端和运行日志（app/runlog.py）里的那一句：界面改短以前的原句，一个字不动。下面各处的 log 同理
MLX_READY_LOG = "GPU 加速装好了，下播后重开程序生效。第一次开始时可能要先下载约 3 GB。"   # i18n: terminal
RESTART_FAILED_LOG = "新版本已装好，但自动重启失败。退出程序再打开就是新版本"   # i18n: terminal

# 更新没成、更新完成的说明：第一行是主行，换行以后都是详情（web/app.js drawStatusBanner；页脚只画主行，整段在悬停里）
_NL = L("\n", "\n")
UPDATE_FAILED = L("更新失败", "Update failed")
NO_AUTO_UPDATE = L("无法自动更新", "Can’t update automatically")
FLASH_RUNNING = L("未更新，闪购助手运行中", "Not updated. Flash Sale Helper is running.")
# 新版本已经装好、只是没能自己重新打开：不说成更新失败，每条出口主行都是这一句
UPDATED_REOPEN = L("已更新，重新打开程序后生效", "Updated. Reopen the app to finish.")
REOPEN_AFTER_STREAM = L("建议下播后重新打开程序。", "Reopen the app after the stream.")


def _quit_flash_steps(first):
    """闪购开着、这次更新要换它的文件：先说是哪种情形，再写怎么退。"""
    return _NL.join([
        first,
        L("1. 在专用 Chrome 中按 ⌘Q 退出（窗口已关闭时，先点程序坞中的图标）",
          "1. Press ⌘Q in the dedicated Chrome (if its windows are closed, click its Dock icon first)"),
        L("2. 等待约 15 秒。", "2. Wait about 15 seconds."),
        L("3. 再次更新。", "3. Update again.")])


def _live_note(main, reason, again):
    """直播中的一次性提示（页脚）：主行一句，原因在悬停里。主行没写监听没断的，最后补这句；主行写过的不再写。
    again：停止后再点更新有用（ZIP 安装、没有 git 时没用，不写这半句；主行又写过监听没断的，只留原因）。"""
    if "监听未中断" not in str(main):   # i18n: data（主行说过的，后面不说第二遍）
        tail = (L("监听未中断，停止后可再次更新。", "Monitoring continues. You can update again after you stop.")
                if again else L("监听未中断。", "Monitoring continues."))
    else:
        tail = L("停止后可再次更新。", "You can update again after you stop.") if again else None
    ended = str(reason).endswith("。")   # i18n: data（只看句末有没有句号）
    if tail is None:
        return _NL.join([main, reason if ended else L("{}。", "{}.").format(reason)])
    if ended:
        return _NL.join([main, reason, tail])
    return _NL.join([main, reason + L("。", ". ") + tail])


def _mlx_on_disk():
    """mlx_whisper 在不在环境里：按 sys.path 找，不看 sys.modules（下面钉的那个 None），
    也不 import。"""
    _refresh_import_caches()
    try:
        return importlib.machinery.PathFinder.find_spec("mlx_whisper") is not None
    except (ImportError, ValueError):
        return False


def _keep_mlx_out_of_this_process():
    """让这个进程往后 import mlx_whisper 一律失败（sys.modules 里放 None，import 抛
    ModuleNotFoundError）。已经真的 import 过的不动。

    为什么：hwdetect.detect() 每次点「开始」都 import 一次 mlx_whisper。后台装好之后不钉住，
    同一个进程里的下一次开始就会换成 mlx + large-v3——在开播那一刻下载几 GB 的模型，而且
    旧的 CPU 模型在新模型载完之前还占着内存。钉住以后识别方式到重开程序才变，给中控的
    「重开程序生效」才是真话。自检的「语音识别」一行走同一个 import，看到的也一致。"""
    if sys.modules.get("mlx_whisper") is None:
        sys.modules["mlx_whisper"] = None


# 带 curl-cffi 扩展：让 pip 按 yt-dlp 自己声明的范围装配 curl_cffi（与 requirements.txt 一致）
YTDLP_SPEC = "yt-dlp[curl-cffi]"
# 后台自动升级只装 PyPI 上发布满这么久的版本（专家审查 I5；用户 2026-10-22 定 D9「只装发布满 7 天的
# 版本」）：刚发布就出问题的版本一般几天内会被撤回或修掉。代价：TikTok 那边变了、要靠新版本修的时候，
# 最多晚一周拿到
COMPONENT_MIN_AGE_SEC = 7 * 86400
# 定期检查 yt-dlp 的间隔。以前是「距上次升级满 7 天就 pip -U 装当天最新的」；现在只装发布满 7 天的
# 版本，要是还隔 7 天才查一次，一个新版本最晚要 14 天才装上。查一次只是读一份 JSON，所以改成每天查
YTDLP_CHECK_INTERVAL_SEC = 86400
PYPI_JSON_URL = "https://pypi.org/pypi/{}/json"
PYPI_TIMEOUT_SEC = 20


def _parse_upload_time(value):
    """PyPI 的 upload_time_iso_8601（"2026-10-21T21:54:50.808170Z"）→ 时间戳；认不出返回 None。"""
    try:
        text = str(value).strip()
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        stamp = datetime.fromisoformat(text)
        if stamp.tzinfo is None:          # 老字段 upload_time 不带时区，PyPI 用的是 UTC
            stamp = stamp.replace(tzinfo=timezone.utc)
        return stamp.timestamp()
    except (TypeError, ValueError, OverflowError):
        return None


def eligible_release(releases, installed, now, min_age=COMPONENT_MIN_AGE_SEC, accept=None):
    """PyPI JSON 的 releases（版本号 → 文件列表）里，可以自动装的最新版本；没有返回 None。

    可以装：正式版（不是预发布、开发版）、有没被撤回的文件、最早的那个文件上传满 min_age 秒、比 installed
    新。accept(版本号) 可选，再按版本号筛（比如只要 7.x）。installed 为 None 时不比新旧。"""
    Version = _packaging_version()
    best = None
    for version, files in (releases or {}).items():
        if not isinstance(files, list):
            continue
        live = [f for f in files if isinstance(f, dict) and not f.get("yanked")]
        if not live:
            continue
        times = [t for t in (_parse_upload_time(f.get("upload_time_iso_8601") or f.get("upload_time"))
                             for f in live) if t is not None]
        if not times or now - min(times) < min_age:
            continue
        if Version is not None:
            try:
                key = Version(version)
            except Exception:
                continue
            if key.is_prerelease or key.is_devrelease:
                continue
        else:
            if not re.fullmatch(r"\d+(\.\d+)*(\.post\d+)?", str(version)):
                continue
            key = _version_tuple(version) or ()
        if accept is not None and not accept(version):
            continue
        if installed and _not_newer(version, installed):
            continue
        if best is None or key > best[0]:
            best = (key, version)
    return best[1] if best else None


# 连续这么多天没能连上更新服务器，就在页脚版本号旁边提一句（不进自检、不进横幅）
UPDATE_CHECK_STALE_DAYS = 14


def component_version(dist):
    """已安装组件的版本号（只读包元数据，不 import）；没装返回 None。"""
    _refresh_import_caches()
    for name in dict.fromkeys((dist, dist.replace("-", "_"), dist.replace("_", "-"))):
        try:
            return importlib.metadata.version(name)
        except Exception:
            continue
    return None


def update_check_ok_iso(settings=None):
    """最近一次成功连上更新服务器的时间（ISO），从没成功过返回 None。"""
    settings = load_settings() if settings is None else settings
    try:
        ts = float(settings.get("update_check_ok_at") or 0)
    except (TypeError, ValueError):
        ts = 0
    if ts <= 0:
        return None
    try:
        return datetime.fromtimestamp(ts).isoformat(timespec="seconds")
    except (OverflowError, OSError, ValueError):
        return None


def update_check_note(settings=None):
    """这一串连续失败跨了 UPDATE_CHECK_STALE_DAYS 天以上时，返回（页脚版本号后面的那句，悬停里最近一次的
    原因）；否则 None。

    天数只算真实记录到的：从这一串里第一次失败（since）到最近一次失败（at）。不从上次
    成功算起，也不算到此刻——程序可能半个月没打开、一次都没检查，那段时间不能说成
    「连不上」；中间成功过一次，错误记录就被清掉（_record_check）。不进自检面板——连不上
    GitHub 的网络上它会一直黄着，把中控训练成无视 WARN。"""
    settings = load_settings() if settings is None else settings
    err = settings.get("update_check_error")
    if not isinstance(err, dict):
        return None
    try:
        since = float(err.get("since") or 0)
        at = float(err.get("at") or 0)
    except (TypeError, ValueError):
        return None
    if since <= 0 or at <= since:
        return None
    days = int((at - since) // 86400)
    if days < UPDATE_CHECK_STALE_DAYS:
        return None
    return (L("无法检查更新（{} 天）", "Couldn’t check for updates ({} days)").format(days),
            L("最近一次：{}", "Last result: {}").format(
                _ui_check_error(err.get("status_or_exc")) or L("未知", "unknown")))


# 检查更新失败时记进 settings 的原因：「HTTP 状态码」、异常类名（数据，原样上界面），或者程序自己
# 写的「超时」。settings 里存的一个字不改，只在显示时换说法
_CHECK_ERROR_LABEL = {"超时": L("超时", "timed out")}   # i18n: data（键是 settings 里存的值）


def _ui_check_error(value):
    """settings 里的检查失败原因 → 界面上的说法：「HTTP 503」写成「代码 503」，「超时」有英文，别的原样。"""
    if not isinstance(value, str):
        return value
    if value.startswith("HTTP "):
        return L("代码 {}", "code {}").format(value[len("HTTP "):])
    return _CHECK_ERROR_LABEL.get(value, value)


def _git_tail(err):
    lines = [ln.strip() for ln in (err or "").strip().splitlines() if ln.strip()]
    return " / ".join(lines[-2:])                         # i18n: data（git 的原话）


def _log_label(path):
    """给中控看的日志位置：项目目录下的相对路径。"""
    if not path:
        return ""
    try:
        return Path(path).resolve().relative_to(ROOT.resolve()).as_posix()
    except (ValueError, OSError):
        return str(path)


# ---- 手动更新命令（I11） --------------------------------------------------------------------
#
# 一键更新失败时给中控一条能原样粘贴的命令。以前 Windows 上也给 `cd "…" && git pull`：Windows
# PowerShell 5.1（Windows 10/11 自带的那个）不认 &&（7 才有），粘进去直接报语法错误。Windows 上
# 改成 PowerShell 的写法，文案也写明粘进 PowerShell：Start.bat 开的黑窗口是命令提示符（cmd），
# PowerShell 的写法在那里跑不了。

def _on_windows():
    """按 os.name 判断，和 selfcheck._pip_line 一致。测试换替身用。"""
    return os.name == "nt"


def _ps_quote(text):
    """放进 PowerShell 双引号字符串：反引号和 $ 在那里有特殊含义（转义、变量），前面各加一个反引号。"""
    return str(text).replace("`", "``").replace("$", "`$")


def _git_steps(tag):
    """取新版本的那几步：知道 release 标签就取标签、快进到它（S3，和一键更新同一个目标）；不知道才
    退回 git pull。标签只含 [A-Za-z0-9._-]（_release_tag 验过），放进 shell 和 PowerShell 都不用转义。

    fetch 带 --force（同 FETCH_ARGS）：上游挪过一个标签（同名标签打到了别的提交）时，不带它的
    `git fetch --tags` 会以「would clobber existing tag」整个失败，而且不会自己好。"""
    if tag:
        return ["git fetch --tags --force", "git merge --ff-only {}".format(tag)]   # 和 FETCH_ARGS 一致
    return ["git pull --ff-only"]


def powershell_command(path, discard=False, pip=False, python=None, tag=None):
    """Windows 上的手动更新命令。每一步写成 `if ($?) { … }`：上一步成功才跑，和 && 一样遇错即停，
    Windows PowerShell 5.1 和 PowerShell 7 都认。cd 是 PowerShell 里 Set-Location 的内置别名；
    以带引号的路径开头的一句会被当成字符串表达式，跑程序前面要加 &（同 selfcheck._pip_line）。"""
    steps = ["git checkout -- ."] if discard else []
    steps += _git_steps(tag)
    if pip:
        steps.append('& "{}" -m pip install -r requirements.txt -c constraints.txt'.format(
            _ps_quote(python or sys.executable)))
    return 'cd "{}"; '.format(_ps_quote(path)) + "; ".join(  # i18n: data（PowerShell 命令）
        "if ($?) {{ {} }}".format(step) for step in steps)


REPO = "EM917/livecuedesk"
# 查新版按顺序试这些仓库：前一个回 404 才试下一个。改仓库名时把新名字放在最前面、旧名字留着
# （改名前新地址是 404，改名后新地址直接通），REPO 始终是 REPOS[0]。别的错误不往下试。
REPOS = (REPO, "EM917/tiktok-live-translator")
_API_LATEST_FMT = "https://api.github.com/repos/{}/releases/latest"
_RELEASES_FMT = "https://github.com/{}/releases/latest"
API_LATEST = _API_LATEST_FMT.format(REPO)
RELEASES_URL = _RELEASES_FMT.format(REPO)
# release 的 tag_name 要拼进 git 的引用名和给中控粘贴的命令：只认这些字符（S3）
_TAG_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
# 一键更新和手动命令取新版本用的同一条 git fetch（S3）。--force：上游挪过任何一个标签（重新发版、把同名
# 标签打到别的提交）时，本地已有旧标签的安装跑不带它的 `git fetch --tags` 会返回 1（! [rejected] …
# would clobber existing tag），一键更新卡在「没能从 GitHub 取到新版本」，手动命令也一样，而且不会自己好
# （第 1 轮审查用 git 2.54 实测）。跟踪分支的默认取法本来就带 +，--force 多出来的只是标签可以被改写
FETCH_ARGS = ("fetch", "--tags", "--force")


def release_tag(version):
    """GitHub 给的 tag_name 能不能直接当 git 标签名用：能就原样返回，不能返回 None。"""
    tag = str(version or "")
    if not _TAG_RE.fullmatch(tag) or ".." in tag or tag.endswith(".lock"):
        return None
    return tag


def local_version():
    try:
        return (ROOT / "VERSION").read_text(encoding="utf-8").strip()
    except OSError:
        return "0.0.0"


def _parse(version):
    version = version.strip().lstrip("vV")
    parts = []
    for piece in version.split(".")[:3]:
        digits = "".join(ch for ch in piece if ch.isdigit())   # i18n: data
        parts.append(int(digits) if digits else 0)
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts)


# ---- 闪购的文件（flash/）：这次更新要换它时的保护（改名准备第 2 步 07） -------------------------------
# 闪购助手在跑的时候不换它的文件；合并之前先用 node --check 看一遍变了的脚本。要读的常量和函数都在
# app/flash_sale.py 里（STATUS_URL、find_node），这里只在调用的那一刻去取（tests/conftest.py 会把它们换掉）
FLASH_DIR = "flash"
FLASH_SCRIPT_SUFFIXES = (".mjs", ".js")
FLASH_STATUS_TIMEOUT_SEC = 2
FLASH_PS_TIMEOUT_SEC = 5
NODE_CHECK_TIMEOUT_SEC = 20
# 闪购页面脚本里的两处版本号（由仓库根目录的 VERSION 盖进去，见 tools/stamp_flash_version.py）。
# 这两条正则要和盖号工具里的一字不差（tests/test_updater_flash_guard.py 有一条钉住）；不从 tools/ 里 import
FLASH_USERSCRIPT = FLASH_DIR + "/tiktok-flash-sale-autoroll.user.js"
FLASH_HEADER_RE = re.compile(r"^(// @version\s+)(\S+)\s*$", re.M)
FLASH_CONST_RE = re.compile(r"^(\s*const VERSION = ')([^']+)(';)", re.M)
FLASH_PLAIN_VERSION_RE = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+")


def _blank_flash_versions(text):
    """把页面脚本里那两处版本号都抹成同一个占位。两处里任何一处不是正好一个、或号不是「数字.数字.数字」 → None（调用方当作「换了」）。"""
    spans = []
    for regex in (FLASH_HEADER_RE, FLASH_CONST_RE):
        found = list(regex.finditer(text))
        if len(found) != 1:
            return None
        if not FLASH_PLAIN_VERSION_RE.fullmatch(found[0].group(2)):
            return None                           # 号不是「数字.数字.数字」（带反斜杠、引号之类的怪样子）：当作换了
        spans.append(found[0].span(2))            # 只换号本身那一段，别的字节（行尾空白、空行……）原样留着
    (s1, e1), (s2, e2) = sorted(spans)
    if s2 < e1:
        return None
    return text[:s1] + "0.0.0" + text[e1:s2] + "0.0.0" + text[e2:]


def _on_macos():
    """测试换替身用。"""
    return sys.platform == "darwin"


async def _flash_status_answers():
    """问一次闪购助手的状态口（flash_sale.STATUS_URL）：收到任何 HTTP 回答（不管状态码）= True；连不上（连接被拒、
    连接阶段超时）= False；别的错误（读超时、半路断开、回的不是 HTTP……）= True：宁可多挡。"""
    import aiohttp
    from . import flash_sale

    connect_timeout = getattr(aiohttp, "ConnectionTimeoutError", None)
    timeouts = aiohttp.ClientTimeout(total=FLASH_STATUS_TIMEOUT_SEC * 2, connect=FLASH_STATUS_TIMEOUT_SEC,
                                     sock_read=FLASH_STATUS_TIMEOUT_SEC)
    try:
        async with aiohttp.ClientSession(timeout=timeouts) as session:
            async with session.get(flash_sale.STATUS_URL, allow_redirects=False):
                return True
    except asyncio.CancelledError:
        raise
    except aiohttp.ClientConnectorError:
        return False
    except Exception as exc:
        if connect_timeout is not None and isinstance(exc, connect_timeout):
            return False
        return True


async def _flash_process_running():
    """只在 macOS 上：看进程表里有没有这份程序文件夹里的 flash/launcher.mjs 在跑。ps 起不来、出错、超时 = 在跑（宁可多挡）。"""
    if not _on_macos():
        return False
    needle = str(ROOT / FLASH_DIR / "launcher.mjs")
    try:
        proc = await asyncio.create_subprocess_exec(
            "/bin/ps", "-ww", "-ax", "-o", "command=",
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL)
    except Exception:
        return True
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=FLASH_PS_TIMEOUT_SEC)
    except asyncio.CancelledError:
        await _reap(proc)
        raise
    except Exception:
        await _reap(proc)
        return True
    if proc.returncode != 0:
        return True
    return any(needle in line for line in out.decode(errors="replace").splitlines())


async def _flash_running():
    """闪购在不在跑：状态口有回答，或（macOS）进程表里有这份文件夹的 launcher.mjs。两项有一项就算在跑。测试换成假的。"""
    if await _flash_status_answers():
        return True
    return await _flash_process_running()


def _run_node_check(node, path):
    """node --check <path>：语法过了返回 True；没过、超时（NODE_CHECK_TIMEOUT_SEC）、起不来都返回 False。
    会阻塞：调用方放进后台线程。测试换成假的、只记下被查的路径。"""
    try:
        done = subprocess.run([str(node), "--check", str(path)], stdin=subprocess.DEVNULL,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                              timeout=NODE_CHECK_TIMEOUT_SEC)
    except (OSError, subprocess.SubprocessError):
        return False
    return done.returncode == 0


def _check_scripts_with_node(node, scripts):
    """scripts：[(仓库里的路径, 文件内容)]。每个文件写进临时目录、**保留原来的文件名**（.mjs 就还是 .mjs：node 按后缀
    决定怎么读，存成别的后缀会把 ESM 当成别的脚本读，一定报错）；同名的两个文件各放一个子目录。
    交回第一个没过的路径，全过交回 None。会阻塞：放进后台线程。"""
    try:
        tmp = tempfile.mkdtemp(prefix="tlt-flash-check-")
    except OSError:
        return scripts[0][0] if scripts else None      # 临时目录建不了：当成没通过检查（宁可多挡）
    try:
        used = set()
        for index, (path, content) in enumerate(scripts):
            name = path.rsplit("/", 1)[-1]
            try:
                folder = Path(tmp)
                if name in used:
                    folder = folder / str(index)
                    folder.mkdir()
                used.add(name)
                target = folder / name
                target.write_text(content, encoding="utf-8", newline="")
            except OSError:
                return path                            # 文件写不进：当成这个没通过检查
            if not _run_node_check(node, target):
                return path
        return None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


class Updater:
    def __init__(self, server):
        self.server = server
        self.latest = None
        self._contained_tag = None           # 一键更新时确认过当前代码已经包含的标签（_already_current）
        self._applying = False
        self._freshening = False
        self._freshen_attempted_at = 0.0     # 失败也要冷却，别反复拉起注定失败的 pip
        self._tiktoklive_freshen_task = None     # 在途的更新检查：并发的调用方跟着等同一次结果
        self._tiktoklive_announces = []          # 在途检查要通知的调用方（跟着等的也算）
        self._tiktoklive_checking = False        # 在途检查是否已经到了「真的去查」那一步
        self._tiktoklive_freshen_failed_at = 0.0
        self._pip_tasks = set()                  # 在跑的 pip 任务，保引用防 GC
        # freshen 与一键更新共用：pip 不能并发写环境。惰性初始化——
        # 3.9 的 asyncio.Lock() 构造时就要绑事件循环
        self._pip_lock = None
        # 管线提供的钩子（main.py 调 attach_pipeline 接上）：此刻有没有在监听、
        # 把组件升级写进当前这场审计、持续提示
        self._stream_active = None
        self._on_component_updated = None
        self._incident = None

    def attach_pipeline(self, pipeline):
        """main.py 在两者都建好后调用。后台装组件不能压在直播上，组件升级要进这场的审计。"""
        self._stream_active = getattr(pipeline, "_stream_active", None)
        self._on_component_updated = getattr(pipeline, "note_component_updated", None)
        self._incident = getattr(pipeline, "_incident", None)

    def _get_pip_lock(self):
        if self._pip_lock is None:
            self._pip_lock = asyncio.Lock()
        return self._pip_lock

    def _cooldown_since(self, key):
        """记在 settings.json 里的冷却（key 存的是开始的时刻）从什么时候算起：文件里记的和这个进程里记的，
        取晚的那个。只认文件的话，设置文件读不出来时（save_setting 不写、load_settings 读到空）每次都读到 0，
        冷却形同虚设：没装上的 TikTokLive 会在每场开播时拉一次 pip，更新提示每次启动都醒目弹一次。"""
        mine = self.__dict__.get("_cooldowns", {}).get(key, 0.0)
        return max(_setting_float(key), mine)

    def _start_cooldown(self, key, now):
        self.__dict__.setdefault("_cooldowns", {})[key] = now
        save_setting(key, now)

    async def watch(self, first_delay=2.0, interval=6 * 3600):
        """启动后检查一次，之后每 6 小时复查——常开不关的用户也能及时看到新版本。"""
        await self._publish_check_health()     # 很久没连上更新服务器的话，页面一打开就能看到
        await self.check_and_notify(delay=first_delay)
        await self.freshen_ytdlp(reason="periodic")   # 顺带保鲜最易腐坏的组件
        await self.retry_mlx_install()
        while True:
            await asyncio.sleep(interval)
            if self.latest is None:      # 已经提示过就不再重复打扰
                await self.check_and_notify(delay=0)
            await self.freshen_ytdlp(reason="periodic")
            await self.retry_mlx_install()

    async def _notice(self, text):
        """一次性提示（手动检查更新的结果等）。刻意不走 status 通道：status 会
        切换整个 UI 状态机并被持久化进 config——直播中点一下「检查更新」就会把
        页面打回「待机」、停止按钮消失，而管线其实还在跑。"""
        await self.server.broadcast({"type": "notice", "text": text})

    async def freshen_ytdlp(self, reason="periodic", now=None):
        """后台升级 yt-dlp。它的 TikTok 提取器是全项目最易腐坏的一环，而常规
        更新通道（跟随本项目发版的 pip install -r）不会主动升它——老安装会
        在某天集体拉流失败。两个触发源：

          periodic          —— 启动/每 6 小时检查时，距上次查过满 YTDLP_CHECK_INTERVAL_SEC 就查；
          resolve-failures  —— 连续解析失败（非「没开播」类）时，6 小时冷却。失败是在拉流任务里发现的，
                               管线等那个任务结束、再排一次开始/停止共用的那把锁才调这里
                               （Pipeline._freshen_ytdlp_after_stream）：直接调必然是 busy，这条路就成了
                               死代码（第 1 轮审查实测）；不排那把锁，换主播时会赶在新的一场建好之前
                               看到「不在监听」（第 2 轮审查实测）。

        两条规矩（专家审查 I5；用户 2026-10-22 定 D6、D9）：
          * 在监听、或一键更新进行中，不升（_busy_for_background_pip）。以前不看：直播中照样拉 pip 改
            正在用的环境，跑 pip 的还是拿着完全磁盘访问权限的那个解释器。重连循环里也算在监听：它还在
            一次次起 yt-dlp 解析。跳过的这次不记时间，下一次检查（每 6 小时）再看；
          * 只装 PyPI 上发布满 COMPONENT_MIN_AGE_SEC、比已装的新的那一版，用 ==版本号 装（以前是
            pip install -U，装当天最新的）。查不到 PyPI 上的版本列表就这次不装。

        yt-dlp 是每次解析都新起的子进程（resolver.py 用 -m yt_dlp），升级完
        下一次点「开始翻译」就生效，无需重启本程序。返回这次的结果（测试用）：running / busy / recent /
        attempted / index-failed / no-update / pip-failed / unchanged / installed。"""
        if self._freshening:
            return "running"
        # 先看「刚查过」、再看忙不忙：长时间监听时每 6 小时一次的定期检查，一天之内查过的就安静地跳过，
        # 不在终端每 6 小时打一行「正在监听…跳过」（#145 审查）。满一天没查、又一直在监听时照旧打这一行：
        # 那时它说的是「该查了、但一直在忙」
        min_age = 6 * 3600 if reason == "resolve-failures" else YTDLP_CHECK_INTERVAL_SEC
        last = load_settings().get("ytdlp_updated_at") or 0
        try:
            last = float(last)
        except (TypeError, ValueError):
            last = 0
        now = time.time() if now is None else now
        if now - last < min_age:
            return "recent"
        if self._busy_for_background_pip():
            print("[信息] 正在监听或一键更新，yt-dlp 自动更新这次跳过（{}）".format(reason))
            return "busy"
        if now - self._freshen_attempted_at < 600:   # 上次尝试（含失败）10 分钟内不重试
            return "attempted"
        self._freshening = True
        self._freshen_attempted_at = now
        try:
            installed = component_version("yt-dlp")
            releases, why = await self._pypi_releases("yt-dlp")
            if releases is None:
                print("[警告] yt-dlp 自动更新：没拿到 PyPI 上的版本列表（{}），这次不装".format(why))
                return "index-failed"
            pick = eligible_release(releases, installed, now)
            if pick is None:
                save_setting("ytdlp_updated_at", time.time())
                print("[信息] yt-dlp {} 已是发布满 {} 天的版本里最新的（{}）".format(
                    installed, COMPONENT_MIN_AGE_SEC // 86400, reason))
                return "no-update"
            async with self._get_pip_lock():
                # 等锁的这段时间里开始了监听或一键更新：不装。拿到锁之后再读「升级前」的版本：等锁期间
                # 别的 pip（一键更新）可能已经改过
                if self._busy_for_background_pip():
                    print("[信息] 正在监听或一键更新，yt-dlp 自动更新这次跳过（{}）".format(reason))
                    return "busy"
                before = {name: component_version(name) for name in ("yt-dlp", "curl_cffi")}
                # 不用 sys.executable：在 .app 壳里时那是 Contents/MacOS/python，脚本会写进 .app、
                # 旧版不卸（macbundle.pip_python）
                proc = await asyncio.create_subprocess_exec(
                    pip_python(ROOT), "-m", "pip", "install",
                    "--disable-pip-version-check", "{}=={}".format(YTDLP_SPEC, pick),
                    stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
                    # 我们按 UTF-8 解它的输出，就得让它按 UTF-8 写（与 bootstrap.run_logged
                    # 一致）：Windows 默认 ANSI 代码页，非 ASCII 路径会解成 U+FFFD
                    env=dict(os.environ, PYTHONIOENCODING="utf-8"),
                )
                try:
                    out, _ = await asyncio.wait_for(proc.communicate(), timeout=600)
                except asyncio.TimeoutError:
                    await _reap(proc)    # pip 卡死不能拖垮 watch 循环；kill 之后 reap，不留僵尸
                    print("[警告] yt-dlp 自动更新超时，已放弃本次尝试")
                    return "pip-failed"
            _refresh_import_caches()
            if proc.returncode != 0:
                # pip 的最后一行原话（数据），不替它下结论
                lines = [ln.strip() for ln in (out or b"").decode("utf-8", errors="replace").splitlines()
                         if ln.strip()]
                print("[警告] yt-dlp 自动更新失败（pip 返回 {}）{}".format(
                    proc.returncode, "：" + lines[-1][:160] if lines else ""))
                return "pip-failed"
            save_setting("ytdlp_updated_at", time.time())
            for name, was in before.items():
                self._note_component_update(name, was, component_version(name), reason)
            after = component_version("yt-dlp")
            if after == before["yt-dlp"]:
                return "unchanged"
            print("[信息] 已自动更新 yt-dlp 到 {}（{}）".format(after, reason))
            # 只有在没有活跃直播时才广播提示——绝不能把 live/connecting
            # 状态顶掉，误导用户去重启一条正常工作的管线
            current = (self.server.config.get("status") or {}).get("state")
            if reason == "resolve-failures" and current in (None, "idle", "error"):
                await self.server.status(
                    "idle", L("直播解析组件已更新，可重试\nyt-dlp {}",
                              "Stream lookup component updated. Try again.\nyt-dlp {}").format(after),
                    tone="ok")
            return "installed"
        except Exception as exc:
            print("[警告] yt-dlp 自动更新异常: {}".format(exc))
            return "pip-failed"
        finally:
            self._freshening = False

    async def _pypi_releases(self, dist):
        """问 PyPI 的 JSON 接口要这个组件的全部版本（含每个文件的上传时间、有没有被撤回）。
        返回 (releases, None)；没拿到返回 (None, 看到的情况)——只记看到的（HTTP 状态码、超时、异常类名），
        不替它下结论。"""
        try:
            import aiohttp

            async with aiohttp.ClientSession(
                    timeout=aiohttp.ClientTimeout(total=PYPI_TIMEOUT_SEC)) as session:
                async with session.get(PYPI_JSON_URL.format(dist),
                                       headers={"Accept": "application/json"}) as resp:
                    if resp.status != 200:
                        return None, "HTTP {}".format(resp.status)
                    data = await resp.json(content_type=None)
        except asyncio.TimeoutError:
            return None, "{} 秒内没有返回".format(PYPI_TIMEOUT_SEC)   # i18n: terminal
        except Exception as exc:
            return None, type(exc).__name__
        if not isinstance(data, dict):
            return None, "返回的内容里没有版本列表"                      # i18n: terminal
        releases = data.get("releases")
        if isinstance(releases, dict):
            return releases, None
        # PyPI 的文档已经把 releases 标成弃用（第 2 轮审查）。哪天真去掉了，退一步用 info.version + urls（只有
        # 最新那一版的文件，同样带上传时间和撤回标记）：最新版发布满 7 天照常装，没满就这次不装——少了「装次新的
        # 那一版」这一档，不会因此装上没满 7 天的版本
        info, urls = data.get("info"), data.get("urls")
        version = info.get("version") if isinstance(info, dict) else None
        if isinstance(version, str) and version and isinstance(urls, list):
            return {version: urls}, None
        return None, "返回的内容里没有版本列表"                          # i18n: terminal

    async def _pip_install(self, args, label, timeout=600, log_path=None, abort_if=None, skip_if=None):
        """跑一次 `pip install <args>`，返回退出码；超时或异常返回 None；abort_if 叫停时
        返回 PIP_ABORTED。log_path 给了就把 pip 的输出写进去（默认丢弃）；abort_if 每
        PIP_ABORT_POLL_SEC 秒问一次，返回真就 kill 掉 pip（后台装大组件时一开始监听就撤）。
        skip_if 只在拿到 pip 锁之后、pip 开始之前问一次，返回真就不开始、返回 PIP_SKIPPED；pip 跑起来
        以后不再问，也就不会因为它 kill 掉 pip（freshen_tiktoklive 用它做第二道忙碌闸）。

        pip 跑在独立任务里，从拿锁到 pip 退出都持有 pip 锁；调用方被取消（中控点停止、
        换房间、一键更新会先停直播）只结束「等」，不结束 pip，也不放锁。以前锁随调用方
        的取消一起释放，pip 却还在写环境：一键更新的 pip 紧接着拿到锁并发写同一个 venv，
        随后 execv 重启（2026-09-15 审查实测复现）。"""
        task = asyncio.ensure_future(
            self._pip_install_locked(args, label, timeout, log_path, abort_if, skip_if))
        self._pip_tasks.add(task)
        task.add_done_callback(self._pip_tasks.discard)
        return await asyncio.shield(task)

    async def _pip_install_locked(self, args, label, timeout, log_path=None, abort_if=None, skip_if=None):
        """与 freshen_ytdlp、一键更新共用 pip 锁（pip 不能并发写环境）。超时 kill 之后
        必须再 wait 一次去 reap，否则残留僵尸进程。"""
        async with self._get_pip_lock():
            if skip_if is not None and skip_if():
                return PIP_SKIPPED       # 等锁的这段时间里情况变了：不开始，也不算失败
            if abort_if is not None and abort_if():
                return PIP_ABORTED       # 等锁的这段时间里情况变了：不开始
            log = _open_pip_log(log_path, args)
            outcome = "异常"                        # i18n: terminal（写进 pip 日志文件）
            try:
                proc = await asyncio.create_subprocess_exec(
                    pip_python(ROOT), "-m", "pip", "install",    # 同 freshen_ytdlp：不用壳里的 python
                    "--disable-pip-version-check", *args,
                    stdout=log if log is not None else asyncio.subprocess.DEVNULL,
                    stderr=(asyncio.subprocess.STDOUT if log is not None
                            else asyncio.subprocess.DEVNULL),
                )
                try:
                    if abort_if is None:
                        await asyncio.wait_for(proc.wait(), timeout=timeout)
                    elif await self._wait_or_abort(proc, timeout, abort_if):
                        outcome = "被叫停"          # i18n: terminal
                        print("[信息] {}：已停下".format(label))
                        return PIP_ABORTED
                except asyncio.TimeoutError:
                    await _reap(proc)
                    outcome = "超时"                # i18n: terminal
                    print("[警告] {}超时，已放弃本次尝试".format(label))
                    return None
                outcome = "返回 {}".format(proc.returncode)   # i18n: terminal
            except Exception as exc:
                print("[警告] {}异常: {}".format(label, exc))
                return None
            finally:
                _close_pip_log(log, outcome)
        _refresh_import_caches()   # pip 刚改完环境，find_spec/元数据的路径缓存可能是旧的
        return proc.returncode

    @staticmethod
    async def _wait_or_abort(proc, timeout, abort_if):
        """等 pip 结束，每 PIP_ABORT_POLL_SEC 秒问一次 abort_if。被叫停返回 True（pip 已 kill
        并 reap）；总时长用完抛 TimeoutError。按轮数计时，测试换掉 wait_for 就不用真等。"""
        rounds = max(1, int(math.ceil(float(timeout) / PIP_ABORT_POLL_SEC)))
        for _ in range(rounds):
            try:
                await asyncio.wait_for(proc.wait(), timeout=PIP_ABORT_POLL_SEC)
                return False
            except asyncio.TimeoutError:
                try:
                    stop = abort_if()
                except Exception:
                    stop = True
                if stop:
                    await _reap(proc)
                    return True
        raise asyncio.TimeoutError()

    def _busy_for_background_pip(self):
        """后台装大组件之前和装的过程中反复问：在监听、或在一键更新，就不装。
        判断不了（管线钩子没接上、钩子自己出错）按「在忙」算。"""
        if getattr(self, "_applying", False):
            return True
        active = getattr(self, "_stream_active", None)
        if active is None:
            return True
        try:
            return bool(active())
        except Exception:
            return True

    async def _persistent_note(self, key, level, text, log=None):
        hook = getattr(self, "_incident", None)
        if hook is not None:
            await hook(key, level, text, log=log)
        else:
            await self._notice(text)

    def _note_component_update(self, name, before, after, reason):
        """组件版本真的变了：打一行，并交给管线写进当前这场的审计（有的话）。"""
        if not after or after == before:
            return
        print("[信息] 组件 {} 已从 {} 更新到 {}（{}）".format(name, before, after, reason))
        hook = getattr(self, "_on_component_updated", None)
        if hook is None:
            return
        try:
            hook(name, before, after, reason)
        except Exception as exc:
            print("[警告] 组件更新没能写进审计: {}".format(exc))

    async def retry_mlx_install(self, now=None):
        """首次安装时没装上 mlx-whisper（留了放弃记号）的 Apple Silicon 机器：没在监听时，
        距上次失败满 24 小时就在后台再装一次。返回结果字符串（测试用）。

        不在启动时（ensure_env）重试：torch 等要下几百 MB，会在中控正要开播时把启动挡住
        几分钟。一开始监听（或点了一键更新）就 kill 掉 pip：CPU 识别本来只是勉强跟得上，
        再压一个安装上去就会积压丢段。已装的 numpy 钉在当前版本——这个进程正用着它。"""
        if not is_apple_silicon():
            return "not-applicable"
        marker = ROOT / ".venv" / MLX_GIVEUP
        info = read_mlx_giveup(marker)
        if info is None:
            return "no-marker"
        if _mlx_on_disk():
            clear_mlx_giveup(marker)          # 已经装上了（比如手动装过），记号过时
            return "present"
        if not mlx_retry_due(info, now=now):
            return "cooldown"
        if self._busy_for_background_pip():
            return "busy"
        # 装之前就钉住：这个进程往后不 import 它，识别方式到重开程序才变（见函数说明）
        _keep_mlx_out_of_this_process()
        args = ["mlx-whisper"]
        numpy_version = component_version("numpy")
        if numpy_version:
            args.append("numpy=={}".format(numpy_version))
        code = await self._pip_install(
            args, "GPU 加速组件 mlx-whisper 后台安装", timeout=MLX_RETRY_TIMEOUT_SEC,   # i18n: terminal
            log_path=new_log_path(ROOT, "mlx-retry"), abort_if=self._busy_for_background_pip)
        if code == PIP_ABORTED:
            print("[信息] 开始监听或更新了，GPU 加速组件的后台安装已停下，下次空闲时再试")
            return "aborted"
        if code == 0 and _mlx_on_disk():
            clear_mlx_giveup(marker)
            await self._persistent_note("mlx-ready", "info", MLX_READY_TEXT, log=MLX_READY_LOG)
            return "installed"
        write_mlx_giveup(marker, code if isinstance(code, int) else None,   # i18n: data（只写不读）
                         "后台安装没成功" + ("（超时）" if code is None else ""))
        print("[警告] GPU 加速组件 mlx-whisper 后台安装没成功（pip 返回 {}），"
              "24 小时后空闲时再试".format(code))
        return "failed"

    async def _tiktoklive_index_versions(self, now=None):
        """问包索引（PyPI 的 JSON 接口）：可以自动装的 7.x 里最新的那个 TikTokLive。返回 (queried, latest)。

        latest 只从发布满 COMPONENT_MIN_AGE_SEC 的正式版里挑（专家审查 I5；用户 2026-10-22 定 D9「只装发布满
        7 天的版本」），没有就是 None；比不比已装的新由调用方判断。以前问的是 pip index，只有版本号、没有
        发布时间，挑出来的是当天最新的。

        必须先问索引再决定：索引连不上时 `pip install -U` 会退回已装的版本并返回 0，看起来和「已是最新」
        一模一样（2026-09-15 复查实测：重试 5 次后退出码 0）。queried=False 表示这次没问到（原因不猜，看到的
        原话记在 self._index_query_detail 里）。"""
        releases, why = await self._pypi_releases("TikTokLive")
        if releases is None:
            self._index_query_detail = "PyPI 的版本列表没拿到（{}）".format(why)   # i18n: terminal
            return False, None
        self._index_query_detail = ""
        return True, eligible_release(
            releases, None, time.time() if now is None else now,
            accept=lambda v: (_version_tuple(v) or (0,))[0] == TIKTOKLIVE_MIN[0])

    async def ensure_tiktoklive(self, reason="startup"):
        """按需安装弹幕组件 TikTokLive（可选依赖，仅 comment_worker.py 子进程用）。

        仿 freshen_ytdlp：装过/装不了就别反复折腾 pip。与 freshen_ytdlp 不同的是
        这里的「一小时内不重试」持久化进 settings.json——弹幕来源的供给回调
        (`CommentSource.on_provision`) 可能在同一场直播里被反复触发（每次
        `worker_available()` 仍为假），不能靠内存里的时间戳，重启后又能立刻
        重试是好事，但同一次运行内不该每次都拉一次 pip。内存里也记一份
        （_cooldown_since）：设置文件读不出来、记不进去时，同一次运行内照样一小时一次。

        已经装了、但低于 TIKTOKLIVE_MIN 的也在这里升。2026-09-14 实录：这里以前
        只看「装没装」，老安装一直停在 7.0.0；评论服务改走备用线路后每次连接都是
        HTTP 400，而修好它的 7.0.1 四天前就已发布。升级失败不改变返回值：旧版本
        仍然装着，签名服务给的是 TikTok 真实地址时它照样能连。

        Python < 3.10 直接放弃——TikTokLive 7.x 要求 3.10+。本程序最低版本已经是 3.10
        （D14，main.py 在 3.9 上不往下跑），这一句只是兜底；装不上不影响主链路（弹幕来源据此转成
        `unavailable` 状态，见 comment_source.py 的 _supervise）。
        """
        if sys.version_info < (3, 10):
            return False
        if importlib.util.find_spec("TikTokLive") is not None:
            current = tiktoklive_version()
            if tiktoklive_outdated(current):
                await self._upgrade_outdated_tiktoklive(current, reason)
            return True
        now = time.time()
        if now - self._cooldown_since("tiktoklive_install_attempted_at") < 3600:
            return False
        self._start_cooldown("tiktoklive_install_attempted_at", now)
        code = await self._pip_install(
            [TIKTOKLIVE_SPEC], "弹幕组件 TikTokLive 安装（{}）".format(reason))   # i18n: terminal
        if code is None:
            return False
        if code == 0 and importlib.util.find_spec("TikTokLive") is not None:
            print("[信息] 已安装弹幕组件 TikTokLive（{}）".format(reason))
            return True
        print("[警告] 弹幕组件 TikTokLive 安装失败（pip 返回 {}，{}）".format(code, reason))
        return False

    async def _upgrade_outdated_tiktoklive(self, current, reason):
        """把低于最低版本的 TikTokLive 升上去。一小时冷却持久化，理由同安装。"""
        now = time.time()
        if now - self._cooldown_since("tiktoklive_upgrade_attempted_at") < 3600:
            print("[信息] 弹幕组件 TikTokLive {} 低于最低版本；一小时内已试过升级，这次跳过（{}）"
                  .format(current, reason))
            return False
        self._start_cooldown("tiktoklive_upgrade_attempted_at", now)
        need = ".".join(str(x) for x in TIKTOKLIVE_MIN)   # i18n: data
        print("[信息] 弹幕组件 TikTokLive {} 低于 {}，后台升级中（{}）".format(current, need, reason))
        code = await self._pip_install(
            [TIKTOKLIVE_SPEC], "弹幕组件 TikTokLive 升级（{}）".format(reason))   # i18n: terminal
        after = tiktoklive_version()
        if code == 0 and after and not tiktoklive_outdated(after):
            print("[信息] 弹幕组件 TikTokLive 已从 {} 升级到 {}".format(current, after))
            return True
        print("[警告] 弹幕组件 TikTokLive 没能升级（pip 返回 {}，当前 {}），先继续用现有版本"
              .format(code, after))
        return False

    async def freshen_tiktoklive(self, reason="comment-rejected", announce=None):
        """弹幕连接被服务端拒绝时，看 TikTokLive 有没有补丁版本，有就升。

        和「解析连续失败就升 yt-dlp」是同一个思路：对接的接口一变，修复通常先出现
        在上游的补丁版本里（2026-09-10 的 7.0.1 就是），而老安装从来不会自己去拿。
        只在 7.x 之内升（TIKTOKLIVE_SPEC 限定 <8），依赖只在必要时才动。

        并发的调用方跟着等同一次检查（不重复拉 pip，也不会在检查还没完时误判
        「没有更新」）。announce 是可选的协程函数：只有真的去查时才调用；跟着等的
        调用方也会被通知，它的面板同样说「正在检查」。

        只装 PyPI 上发布满 7 天、比已装的新的 7.x，用 ==版本号 装（D9，判据在 eligible_release）；在监听或
        一键更新进行中不查、不装（D6，_busy_for_background_pip：开头看一次；拿到 pip 锁之后、pip 开始之前
        再看一次，和 freshen_ytdlp 一样）。

        返回 {"outcome": ..., "before": ..., "after": ...}，outcome 取值：
          upgraded / no-update / pip-failed / cooldown / recently-failed / busy /
          not-installed / unsupported。"""
        task = self._tiktoklive_freshen_task
        if task is None or task.done():
            self._tiktoklive_announces = [announce] if announce is not None else []
            self._tiktoklive_checking = False
            task = asyncio.ensure_future(self._freshen_tiktoklive(reason))
            self._tiktoklive_freshen_task = task
        elif announce is not None:
            if self._tiktoklive_checking:
                await _call_announce(announce)          # 已经在查了：马上告诉这位
            else:
                self._tiktoklive_announces.append(announce)   # 还没到那一步：到时一起通知
        return await asyncio.shield(task)

    async def _freshen_tiktoklive(self, reason):
        if sys.version_info < (3, 10):
            return {"outcome": "unsupported"}
        before = tiktoklive_version()
        if before is None:
            return {"outcome": "not-installed"}
        now = time.time()
        # 冷却只记「检查成功完成」的那一次；失败走下面的短重试间隔
        if now - _setting_float("tiktoklive_freshen_at") < TIKTOKLIVE_FRESHEN_COOLDOWN_SEC:
            return {"outcome": "cooldown", "before": before}
        if now - self._tiktoklive_freshen_failed_at < TIKTOKLIVE_FRESHEN_RETRY_SEC:
            return {"outcome": "recently-failed", "before": before}
        # 在监听或一键更新进行中不升（专家审查 I5；用户 D6）。弹幕连接被拒多半就发生在直播中：这次只说明、不查，
        # 不记冷却
        if self._busy_for_background_pip():
            print("[信息] 正在监听或一键更新，弹幕组件 TikTokLive 的更新检查这次跳过（{}）".format(reason))
            return {"outcome": "busy", "before": before}
        try:
            self._tiktoklive_checking = True
            for a in list(self._tiktoklive_announces):
                await _call_announce(a)
            reachable, latest = await self._tiktoklive_index_versions()
            if not reachable:
                self._tiktoklive_freshen_failed_at = time.time()
                # 只记看到的（HTTP 状态码、超时、异常类名），不替它下「连不上」的结论
                print("[警告] 弹幕组件 TikTokLive 更新检查没成功：{}（当前 {}），{} 分钟后可再试（{}）"
                      .format(getattr(self, "_index_query_detail", "") or "PyPI 的版本列表没拿到",
                              before, TIKTOKLIVE_FRESHEN_RETRY_SEC // 60, reason))
                return {"outcome": "pip-failed", "before": before, "after": before,
                        "code": "index-query-failed"}
            # 发布满 7 天的 7.x 里没有比已装的新的：不跑 pip
            if latest is None or _not_newer(latest, before):
                save_setting("tiktoklive_freshen_at", time.time())
                print("[信息] 弹幕组件 TikTokLive {} 已是可用的最新版本（发布满 {} 天的 7.x 里最新：{}，{}）"
                      .format(before, COMPONENT_MIN_AGE_SEC // 86400, latest or "无", reason))
                return {"outcome": "no-update", "before": before, "after": before}
            # 第二道忙碌闸在拿到 pip 锁之后再看（和 freshen_ytdlp 一样）：问 PyPI、排队等锁的这段时间里开始了
            # 监听或一键更新，就不装。在锁外面看的话，看完到 pip 开始之间还隔着等锁。不记冷却、不算失败，下次再看
            code = await self._pip_install(
                ["--upgrade-strategy", "only-if-needed", "TikTokLive=={}".format(latest)],
                "弹幕组件 TikTokLive 更新检查（{}）".format(reason),   # i18n: terminal
                skip_if=self._busy_for_background_pip)
            if code == PIP_SKIPPED:
                print("[信息] 正在监听或一键更新，弹幕组件 TikTokLive {} 这次不装（{}）".format(latest, reason))
                return {"outcome": "busy", "before": before}
            after = tiktoklive_version()
            if code != 0:
                self._tiktoklive_freshen_failed_at = time.time()
                print("[警告] 弹幕组件 TikTokLive 更新检查没成功（pip 返回 {}，当前 {}），{} 分钟后可再试（{}）"
                      .format(code, after, TIKTOKLIVE_FRESHEN_RETRY_SEC // 60, reason))
                return {"outcome": "pip-failed", "before": before, "after": after, "code": code}
            save_setting("tiktoklive_freshen_at", time.time())
            if after and after != before:
                print("[信息] 已自动更新弹幕组件 TikTokLive：{} 更新到 {}（{}）".format(before, after, reason))
                return {"outcome": "upgraded", "before": before, "after": after}
            print("[信息] 弹幕组件 TikTokLive {} 已是可用的最新版本（{}）".format(after, reason))
            return {"outcome": "no-update", "before": before, "after": after}
        finally:
            self._tiktoklive_checking = False

    async def check_and_notify(self, delay=2.0, manual=False):
        """检查一次最新版本；网络失败/限流一律无声跳过（手动检查时会回报结果）。"""
        if delay:
            await asyncio.sleep(delay)
        try:
            import aiohttp

            async with aiohttp.ClientSession(
                timeout=aiohttp.ClientTimeout(total=8)
            ) as session:
                # 按 REPOS 的顺序问：回 404 且后面还有才试下一个；别的状态码、网络异常都不往下试
                for index, repo in enumerate(REPOS):
                    async with session.get(
                        _API_LATEST_FMT.format(repo), headers={"Accept": "application/vnd.github+json"}
                    ) as resp:
                        if resp.status == 404 and index + 1 < len(REPOS):
                            continue
                        if resp.status != 200:
                            await self._record_check("HTTP {}".format(resp.status))
                            if manual:
                                await self._notice(
                                    L("无法检查更新（代码 {}）", "Couldn’t check for updates (code {})")
                                    .format(resp.status))
                            return
                        data = await resp.json()
                        releases_url = _RELEASES_FMT.format(repo)
                        break
        except Exception as exc:
            await self._record_check(   # i18n: data（记进 settings；页脚上经 _ui_check_error 换说法）
                "超时" if isinstance(exc, asyncio.TimeoutError) else type(exc).__name__)
            if manual:
                await self._notice(L("无法连接 GitHub", "Couldn’t reach GitHub"))
            return
        await self._record_check(None)
        tag = str(data.get("tag_name") or "")
        # 一键更新时已经确认当前代码包含这个标签（_already_current）：按「已是最新」答。标签那个提交里的 VERSION
        # 比标签名旧时，光按版本号比会一直以为有新版本，每 6 小时把同一个提示再弹一次，点了又说「已是最新」
        # （第 2 轮审查）。只记在这个进程里：重启之后最多再走一遍
        contained = bool(tag) and tag == getattr(self, "_contained_tag", None)
        if not tag or contained or _parse(tag) <= _parse(local_version()):
            if manual:
                await self._notice(L("已是最新版本 v{}", "v{} is the latest version.")
                                   .format(tag.lstrip("vV") if contained else local_version()))
            return
        self.latest = {
            "version": tag,
            "notes": (data.get("body") or "")[:500],
            "url": data.get("html_url") or releases_url,
            "can_auto": (ROOT / ".git").exists(),
        }
        # 提示降噪。这个项目的更新提示是**真实的打扰**——它会在直播中控的
        # 界面上弹出来。连续发几个 patch 的日子（真实发生过：一天 12 个 release，
        # 全部来自实盘暴露的问题），不降噪就是把用户轰一遍。
        #
        # 规则：短时间内已经提示过就只静默刷新版本信息，让「更新」按钮
        # 保持可用，但不再弹醒目提示。手动点「检查更新」永远给回应——
        # 那是用户主动问的。
        quiet = False
        if not manual:
            quiet = (time.time() - self._cooldown_since("update_notice_at")) < QUIET_NOTICE_SEC
            if not quiet:
                self._start_cooldown("update_notice_at", time.time())

        payload = dict(self.latest)
        payload["type"] = "update_available"
        payload["quiet"] = quiet
        self.server.config["update"] = self.latest
        await self.server.broadcast(payload)
        if not quiet:
            print("[信息] 发现新版本 {}（当前 v{}）——可在页面上一键更新".format(
                tag, local_version()))

    async def _record_check(self, error):
        """记下这次检查更新的结果（手动、自动都记）。成功：记时间、清掉错误；失败：记
        {at, since, status_or_exc}，since 是这一串连续失败里第一次的时间。以前失败一律
        无声，settings 里也没有成功时间，一台机器几个月连不上更新服务器也没人知道。"""
        try:
            now = time.time()
            if error is None:
                save_setting("update_check_ok_at", now)
                if load_settings().get("update_check_error") is not None:
                    save_setting("update_check_error", None)
            else:
                prev = load_settings().get("update_check_error")
                since = prev.get("since") if isinstance(prev, dict) else None
                save_setting("update_check_error", {"at": now, "since": since or now,
                                                    "status_or_exc": str(error)[:80]})
            await self._publish_check_health()
        except Exception as exc:
            print("[警告] 记录更新检查结果失败: {}".format(exc))

    async def _publish_check_health(self):
        """页脚版本号旁边那句「无法检查更新（N 天）」，原因（detail）进悬停。存进 config（刷新页面还在），
        没变化就不广播。"""
        server = self.server
        config = getattr(server, "config", None)
        if server is None or not isinstance(config, dict):
            return
        note = update_check_note()
        value = {"note": note[0], "detail": note[1]} if note else None
        if config.get("update_check") == value:
            return
        await server.broadcast({"type": "config", "update_check": value})

    async def _git(self, *args, timeout=GIT_LOCAL_TIMEOUT_SEC):
        """跑一条 git，返回 (退出码, stdout, stderr)；起不来返回 (None, "", 原因)，超时
        返回 (None, "", "timeout")。

        GIT_TERMINAL_PROMPT=0：要凭据时直接失败，不在 Start.command 的终端里等人输入；
        http.lowSpeedLimit/lowSpeedTime：连着但 30 秒里每秒不到 1 KB 就放弃。以前
        `git pull` 没有任何时限：网络卡住时监听早已停下，界面还显示「直播中」。"""
        env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never")
        try:
            proc = await asyncio.create_subprocess_exec(
                "git", "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=30", *args,
                cwd=str(ROOT), env=env,
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            )
        except Exception as exc:
            return None, "", str(exc)                    # i18n: data（系统报错原话）
        try:
            out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        except asyncio.TimeoutError:
            await _reap(proc)
            return None, "", "timeout"
        return proc.returncode, out.decode(errors="replace"), err.decode(errors="replace")

    async def apply(self, live=None, pause=None, resume=None, before_restart=None):
        """一键更新，成功后原地重启进程。

        管线传入的钩子（见 Pipeline._apply_update），都可以不传：
          live()                       此刻有没有在监听；
          await pause(from_v, to_v)    新版本取下来、确认能快进之后才调：停监听，返回
                                       恢复监听要用的信息（没在监听返回 None）；
          await resume(token, reason, log=…)  停了监听之后更新没成：在当前版本上恢复监听并说明（log 是只给
                                       终端的原句）；新版本已装好、只是没能重新打开时多带 main=主行那一句；
          before_restart(token, to_v, commits={"from": 更新前的提交, "to": 更新到的提交})
                                       重启前留下「重启后接着监听」的记号；commits 一并记进记号（I6：
                                       事后看得出这次重启是从哪个提交换到哪个）。返回是否留了。"""
        if self.latest is None or self._applying:
            return   # 重复点击「更新」不能并发跑两次 git/pip
        self._applying = True
        try:
            await self._apply_inner(live=live, pause=pause, resume=resume,
                                    before_restart=before_restart)
        finally:
            self._applying = False

    def _manual_command(self, discard=False, pip=False):
        """一条可以原样粘进终端的完整命令，路径是这台机器上的真实路径。

        不写成「请自行 git pull」——那句话假设用户知道项目在哪、知道要先 cd。
        真实案例里，一台机器就因为这句话卡在旧版本上，而它需要的正是能修好
        这个判断的那次更新。

        Windows 上按 PowerShell 写（I11，见 powershell_command）。

        取新版本的那一步和一键更新同一个目标（S3）：提示里那个 release 的标签，
        `git fetch --tags --force && git merge --ff-only vX.Y.Z`；不写 git pull——那会把跟踪分支上还没发版
        的提交一起拉下来。还不知道是哪个版本（没检查到新版本）时才退回 git pull。"""
        path = str(ROOT)
        tag = self._release_tag()
        if _on_windows():
            return powershell_command(path, discard=discard, pip=pip, python=pip_python(ROOT), tag=tag)
        steps = ["git checkout -- ."] if discard else []
        steps += _git_steps(tag)
        if pip and not discard:
            # -c constraints.txt（I4）：装的是测试过的那一套版本。取到新版本之后工作区就是新版本，
            # 它的 constraints.txt 已经在那里。解释器和程序自己跑 pip 用的同一个（macbundle.pip_python）
            steps.append('"{}" -m pip install -r requirements.txt -c constraints.txt'.format(
                pip_python(ROOT)))
        return 'cd "{}" && '.format(path) + " && ".join(steps)   # i18n: data（shell 命令）

    def _release_tag(self):
        """提示里那个 release 的标签（self.latest["version"]），认不出返回 None。"""
        return release_tag((getattr(self, "latest", None) or {}).get("version"))

    async def precheck(self, live=False):
        """「能不能更」与「更」分开：调用方先问这个，通过了才停直播管线。
        以前是先停管线再查工作区，被脏文件挡住时直播已经没人听了，界面上
        只剩一句「本次没有自动更新」。这里的每条失败出口都自带可照做的命令。

        live：此刻在监听。那时不能走 status——它会把界面打回待机、停止按钮消失，而监听
        还在跑（2026-09-15 审查实测）；只发一次性提示，命令等停播后再点时给。"""
        if self.latest is None:
            return False
        if not self.latest.get("can_auto"):
            await self._refuse(
                NO_AUTO_UPDATE,
                [L("当前为 ZIP 安装。新版本下载地址：{}",
                   "This copy was installed from a ZIP file. Download the new version: {}").format(
                    self.latest["url"])],
                None, live, L("当前为 ZIP 安装", "This copy was installed from a ZIP file"),
                again=False, log="当前是 ZIP 安装，程序没法自己更新")   # i18n: terminal
            return False
        # --untracked-files=no 是关键：未跟踪的文件 git pull 根本不会动它，
        # 拿它们挡住更新纯属误伤。真实案例：用户目录里多了一个 .run.log 和两个
        # 词表备份，自动更新就此彻底罢工，而给出的提示是「请自行处理后 git pull」
        # ——对一个不会用终端的人来说这是个死胡同。
        # 万一某个未跟踪文件真的和新版本里的文件重名，下面的 git merge 会自己
        # 报错，那时再把 git 的原话转述给用户。
        code, out, _ = await self._git("status", "--porcelain", "--untracked-files=no")
        if code != 0:
            await self._refuse(
                NO_AUTO_UPDATE,
                [L("未找到 git。可任选一种方式：", "git wasn’t found. Do one of the following:"),
                 L("1. 从 GitHub 下载新版本 ZIP。", "1. Download the new version’s ZIP file from GitHub."),
                 L("2. 安装 git 后，在「终端」中运行以下命令（Windows 为 PowerShell）",
                   "2. Install git, then run this command in Terminal (PowerShell on Windows)")],
                self._manual_command(), live, L("未找到 git", "git wasn’t found"),
                again=False, log="这台电脑上找不到 git，程序没法自己更新")   # i18n: terminal
            return False
        if out.strip():
            # porcelain 是「两位状态 + 空格 + 文件名」，而未暂存修改的第一位
            # 就是空格——所以只能逐行去尾部空白，绝不能对整段 strip()，
            # 否则第一行会被削掉行首空格，文件名跟着少一个字母（app/ → pp/）。
            files = [ln[3:].rstrip() for ln in out.splitlines()[:4] if len(ln) > 3]
            names = L("、", ", ").join(files) or L("（若干文件）", "(several files)")
            changed = L("已修改的文件：{}", "Changed files: {}").format(names)
            # 命令画在详情最后一行（web/app.js drawStatusBanner）：「永久放弃」那句要紧挨着它
            await self._refuse(
                L("未更新，程序文件已修改", "Not updated. App files were changed."),
                [changed,
                 L("更新会覆盖这些修改。如需放弃修改并更新，在「终端」中运行以下命令（Windows 为 PowerShell）。",
                   "Updating would overwrite these changes. To discard them and update, run this command in "
                   "Terminal (PowerShell on Windows)."),
                 L("此命令会永久放弃上述修改。", "This command permanently discards the changes above.")],
                self._manual_command(discard=True), live, changed,
                log="本次没有自动更新：这几个程序文件被改过——{}".format(names))   # i18n: terminal
            return False
        return True

    async def _refuse(self, main, detail, command, live, live_reason, log, again=True):
        """预检没过的出口。没在监听：状态行一句主行，详情里写怎么办，加一条能照做的命令（只是没更新，程序本身
        好好的，所以是 idle 不是 error）。在监听：一次性提示，说清监听没有中断；again=False（ZIP 安装、没有 git）：
        停止后再点也更新不了，不写「停止后可再次更新」。log：只给终端的原句（中文）。"""
        if not live:
            await self.server.status("idle", _NL.join([main] + detail), command=command, tone="attn")
            return
        print("[警告] 一键更新没有开始：{}".format(log))
        await self.server.broadcast({"type": "update_aborted"})
        await self._notice(_live_note(main, live_reason, again))

    async def _not_updated(self, reason, live, command=True, download=True, main=None, *, log):
        """还没停监听时的失败出口。直播中只发一次性提示——监听照常，不能把界面状态打回
        待机；没在监听时照旧给状态和一条能照做的命令（更新器不能把自己锁死）。
        command=False：手动命令也不会有变化（远端没有新提交），或者照做反而有害（标签不在主线上）的情形，
        给下载页。download=False：连下载页也不给（等一等、照上面的话做就行，去下载反而是错路，比如闪购在跑时），
        详情里只写 reason。main：主行不是「更新失败」时给，说清是哪一种没更新。log：只给终端的原句（中文）。"""
        if command:
            print("[警告] 一键更新没完成：{}（手动更新：{}）".format(log, self._manual_command()))
        else:          # 给下载页的情形，终端里也不给那条命令（标签不在主线上时照做有害）
            print("[警告] 一键更新没完成：{}".format(log))
        await self.server.broadcast({"type": "update_aborted"})
        if live:
            # 带 main 的几种，原因里已经写了什么时候再更新
            await self._notice(_live_note(
                main or L("更新失败，监听未中断", "Update failed. Monitoring continues."), reason,
                command and main is None))
            return
        lines = [main or UPDATE_FAILED, reason]
        if command:
            lines.append(self._manual_line(also=main is not None))
        elif download:
            lines.append(L("也可从 GitHub 下载新版本：{}",
                           "You can also download the new version from GitHub: {}").format(
                (self.latest or {}).get("url") or RELEASES_URL))
        await self.server.status("idle", _NL.join(lines), tone="attn",
                                 command=self._manual_command() if command else None)

    @staticmethod
    def _manual_line(also=False):
        """手动命令前面的那一行（命令紧跟在它下面）。"""
        if also:
            return L("也可在「终端」中运行以下命令手动更新（Windows 为 PowerShell）：",
                     "To update manually, run this command in Terminal (PowerShell on Windows):")
        return L("可在「终端」中运行以下命令手动更新（Windows 为 PowerShell）：",
                 "To update manually, run this command in Terminal (PowerShell on Windows):")

    async def _already_current(self, tag):
        """当前代码已经包含提示里那个 release（S3）：按「已是最新」处理——不暂停监听、不重启，这次的
        更新提示收起来（刷新页面不再出现；之后的定时检查照常，只是不再为这同一个标签弹提示）。"""
        print("[信息] 当前代码已经包含 {}，这次不更新".format(tag))
        self._contained_tag = tag      # 之后的定时检查不再为这个标签弹提示（check_and_notify）
        self.latest = None
        config = getattr(self.server, "config", None)
        if isinstance(config, dict):
            config.pop("update", None)
        await self.server.broadcast({"type": "update_aborted"})
        await self._notice(L("已是最新版本 v{}", "v{} is the latest version.").format(tag.lstrip("vV")))

    async def _update_failed(self, reason, token, resume, command, live=False, main=None, again=True,
                             *, log):
        """装依赖或合并失败的出口。工作区还是旧代码：停了的监听交给管线在当前版本上恢复
        （中控期间自己点过开始/停止的，管线照他的意思来）；没停过监听、此刻却在监听的
        只发一次性提示；都不是的给状态和手动命令。main、log 同 _not_updated；
        again=False：原因里已经写了什么时候再更新。"""
        print("[警告] " + log)
        await self.server.broadcast({"type": "update_aborted"})
        if token is not None and resume is not None:
            await resume(token, reason, log=log)
            return
        if live:
            await self._notice(_live_note(
                main or L("更新失败，监听未中断", "Update failed. Monitoring continues."), reason,
                again and command is not None))
            return
        lines = [main or UPDATE_FAILED, reason]
        if command is not None:   # 没有手动命令可给（闪购在跑：手动合并同样会换掉它的文件）：只说原因
            lines.append(self._manual_line())
        await self.server.status("idle", _NL.join(lines), command=command, tone="attn")

    def _requirements_to_install(self, requirements, constraints=None):
        """一键更新要不要按新版本的清单跑 pip：要的话返回交给 pip -r 的清单内容，不用返回 None。

        不用装：清单是空的；或者本项目 .venv 里上次装成功的正是这一份（指纹对得上）。大多数
        更新不改清单，这时暂停监听只为合并和重启，不必再等 pip 去问软件包服务器。
        要装时去掉这台机器留了放弃记号的组件（mlx-whisper，见 bootstrap.skipped_for_this_machine）。
        constraints 是新版本的 constraints.txt（I4，没有为 None）：指纹连它一起比，锁的版本变了也要装。"""
        if not requirements.strip():
            return None
        if managed_env(ROOT) and \
                recorded_requirements_digest(ROOT) == requirements_digest(requirements, constraints):
            return None
        return filter_requirements(requirements, skipped_for_this_machine(ROOT))

    async def _pip_requirements(self, content, log_path, timeout, label, constraints=None):
        """把清单内容写成临时文件交给 `pip install -r`，返回退出码（超时或写不了文件返回 None）。

        constraints 是新版本的 constraints.txt 内容（I4）：同样写成临时文件、带 -c 交给 pip——要装的是
        新版本测试过的那一套，工作区里那份还是旧版本的。None（新版本里没有这个文件）就不带。"""
        tmps = []
        try:
            args = []
            for flag, text, prefix in (("-r", content, "tlt-requirements-"),
                                       ("-c", constraints, "tlt-constraints-")):
                if text is None:
                    continue
                fd, tmp = tempfile.mkstemp(prefix=prefix, suffix=".txt")
                tmps.append(tmp)
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    fh.write(text)
                args += [flag, tmp]
            return await self._pip_install(args, label, timeout=timeout, log_path=log_path)
        except OSError as exc:
            print("[警告] 写临时组件清单失败: {}".format(exc))
            return None
        finally:
            for tmp in tmps:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass

    async def _install_new_requirements(self, wanted, log_path, constraints=None):
        """合并之前按新版本的清单装依赖（清单来自 `git show`）。返回 (退出码, 整份清单那次的
        退出码)；第二项只在「整份没装上、只装必需组件成功或失败」时不是 None。

        整份清单装不上（pip 返回非 0，不是超时）时再只装去掉可选组件（OPTIONAL_DISTS）的那部分：
        mlx-whisper、TikTokLive、pywebview 装不上程序照样能跑，不能因为它们让每次更新都
        白暂停一场监听、最后还不更新（2026-09-15 审查）。两次共用 UPDATE_PIP_TIMEOUT_SEC。
        两次都带新版本的 constraints.txt（I4）。"""
        deadline = time.monotonic() + UPDATE_PIP_TIMEOUT_SEC
        code = await self._pip_requirements(wanted, log_path, UPDATE_PIP_TIMEOUT_SEC,
                                            "新版本依赖安装", constraints)          # i18n: terminal
        if code in (0, None):
            return code, None
        core = filter_requirements(wanted, OPTIONAL_DISTS)
        if core == wanted:
            return code, None
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return None, code
        print("[信息] 新版本的完整组件清单没装上（pip 返回 {}），改为只装必需的组件…".format(code))
        core_code = await self._pip_requirements(core, log_path, remaining, "新版本必需组件安装",   # i18n: terminal
                                                 constraints)
        return core_code, code

    @staticmethod
    def _record_installed_requirements(requirements, wanted, full_code, constraints=None):
        """合并成功后记下新清单装到了哪一步，启动时据此决定要不要再跑 pip -r
        （bootstrap.requirements_pending）。只记本项目自己的 .venv。指纹连新版本的 constraints.txt
        一起算（I4），和合并之后工作区里 requirements_file_digest 算出来的是同一个。"""
        if wanted is None or not managed_env(ROOT):
            return
        digest = requirements_digest(requirements, constraints)
        if full_code is None:
            write_requirements_stamp(ROOT, digest)
        else:
            # 只装上了必需的组件：记成「这份清单装失败过」，启动时 24 小时内不为它重跑 pip
            record_requirements_failure(ROOT, digest, full_code)

    @staticmethod
    def _arm_update_guard(head, target, from_version, to_version):
        """execv 之前留下启动检查的记号（专家审查 I6，规则见 app/update_guard.py）：新版本启动了两次、
        两次字幕界面都没连上，第三次打开就退回 head。读不到更新前的提交号、记号写不进去：照常重启，只是没有这层保险。"""
        if not head:
            print("[警告] 读不到更新前的提交号：这次更新之后新版本起不来时，不会自动退回")
            return
        try:
            from . import update_guard
            armed = update_guard.arm(head, target, from_version, to_version)
        except Exception as exc:
            print("[警告] 没能留下一键更新的启动检查记号（{}）：新版本起不来时，不会自动退回".format(exc))
            return
        if armed is False:
            print("[警告] 一键更新的启动检查记号没写进设置文件：新版本起不来时，不会自动退回")

    async def _wait_for_pip_lock(self):
        """pip 锁被占着时等一会儿（UPDATE_LOCK_WAIT_SEC）：后台的 mlx-whisper 安装看到
        _applying 就自己撤。等到了返回 True（锁马上还回去，后面装依赖时再拿）。"""
        lock = self._get_pip_lock()
        if not lock.locked():
            return True
        try:
            await asyncio.wait_for(lock.acquire(), timeout=UPDATE_LOCK_WAIT_SEC)
        except asyncio.TimeoutError:
            return False
        lock.release()
        return True

    async def _flash_files_changed(self, target):
        """这次更新会不会换闪购的文件（flash/）：交回变了的路径；空 = 不换。git 出错当成会换（宁可多挡）：把新版本
        flash/ 下所有 .mjs、.js 都当成变了的（格式和正常时一样，后面的 node --check 都查一遍）；连清单都读不出来
        才交回 ["flash/"]（不是脚本，后面不会拿它去 node --check）。"""
        code, out, _ = await self._git("diff", "--name-only", "-z", "HEAD", target, "--", FLASH_DIR + "/")
        if code != 0:
            code, listing, _ = await self._git("ls-tree", "-r", "--name-only", "-z", target, "--", FLASH_DIR + "/")
            scripts = [name for name in listing.split("\0") if name.endswith(FLASH_SCRIPT_SUFFIXES)] if code == 0 else []
            return scripts or [FLASH_DIR + "/"]
        changed = [name for name in out.split("\0") if name]
        # 变了的只有页面脚本这一个，而且两处版本号抹成同一个占位后新旧两版逐字节一样 = 只是升了版本号，不算换闪购的文件
        if changed == [FLASH_USERSCRIPT] and await self._userscript_only_version_changed(target):
            return []
        return changed

    async def _userscript_only_version_changed(self, target):
        """页面脚本新旧两版只差那两处版本号吗？读不到、不是 UTF-8、某处版本号不是正好一个、抹完还有不同 → False
        （宁可多挡）。用的是 _flash_files_changed 同一套 git 子进程（同样的超时）。"""
        code, raw, _ = await self._git("diff", "--raw", "--no-renames", "-z", "HEAD", target, "--", FLASH_USERSCRIPT)
        fields = raw.split("\0")[0].split() if code == 0 else []
        if len(fields) < 5 or not fields[0].startswith(":"):
            return False
        old_mode, new_mode = fields[0].lstrip(":"), fields[1]
        if old_mode != new_mode or old_mode not in ("100644", "100755"):     # 权限变了、不是普通文件：当作换了
            return False
        texts = []
        for rev in ("HEAD", target):
            code, content, _ = await self._git("cat-file", "blob", rev + ":" + FLASH_USERSCRIPT)
            if code != 0 or "\ufffd" in content:        # _git 按 errors="replace" 解码：出现替换字符 = 不是干净的 UTF-8
                return False
            texts.append(content)
        old, new = (_blank_flash_versions(t) for t in texts)
        return old is not None and old == new

    async def _flash_script_failure(self, target, changed):
        """合并之前，对新版本里变了的闪购脚本（.mjs / .js）跑 node --check。→ 没通过的那个文件的路径；都通过、或者没有脚本
        要查、或者没找到 Node（外面没装 Node 的人本来就用不了闪购）→ None。find_node 交回 (None, 原因)：missing、no_version、
        too_old 都按没找到办（太旧的 node 不拿来查）。find_node 会起子进程、最坏十几秒，node --check 一个文件最多
        NODE_CHECK_TIMEOUT_SEC 秒：都放在后台线程里，不卡事件循环。"""
        wanted = [path for path in changed if path.endswith(FLASH_SCRIPT_SUFFIXES)]
        if not wanted:
            return None
        from . import flash_sale
        node, _why = await asyncio.to_thread(flash_sale.find_node)
        if not node:
            print("[信息] 没找到 Node，这次没检查闪购脚本的语法")
            return None
        # 先问新版本里 flash/ 下每个文件的内容编号，再按编号取内容（cat-file blob）：命令行里不带文件名。
        # （git show <标签>:<路径> 也行，但测试总网（tests/socket_net.py）会拦下任何命令行里带 launcher.mjs 的子进程）
        code, listing, _ = await self._git("ls-tree", "-r", "-z", target, "--", FLASH_DIR + "/")
        if code != 0:
            return wanted[0]                 # 读不了新版本里有什么：当没通过（宁可多挡）
        blobs = {}
        for entry in listing.split("\0"):
            meta, _tab, name = entry.partition("\t")
            fields = meta.split()
            if name and len(fields) == 3 and fields[1] == "blob":
                blobs[name] = fields[2]
        scripts = []
        for path in wanted:
            if path not in blobs:            # 新版本把这个文件删了：没有东西可查
                continue
            code, content, _ = await self._git("cat-file", "blob", blobs[path])
            if code != 0:
                return path
            scripts.append((path, content))
        if not scripts:
            return None
        return await asyncio.to_thread(_check_scripts_with_node, node, scripts)

    async def _apply_inner(self, live=None, pause=None, resume=None, before_restart=None):
        def is_live():
            try:
                return bool(live()) if live is not None else False
            except Exception:
                return False

        if not await self.precheck(live=is_live()):
            return

        await self.server.broadcast({"type": "updating"})
        from_version = local_version()

        # 1. 取新版本：只动网络和 .git，工作区不变，监听照常。--tags：要合并的是 release 的标签（S3），
        # 默认的 fetch 只带回跟踪分支能到达的标签。--force：见 FETCH_ARGS
        code, _, err = await self._git(*FETCH_ARGS, timeout=FETCH_TIMEOUT_SEC)
        if code != 0:
            why = (L("{} 秒内未完成下载", "download didn’t finish in {} sec").format(FETCH_TIMEOUT_SEC)
                   if err == "timeout" else _git_tail(err) or L("git 返回 {}", "git returned {}").format(code))
            await self._not_updated(L("无法从 GitHub 获取新版本（{}）",
                                      "Couldn’t get the new version from GitHub ({})").format(why),
                                    is_live(), log="没能从 GitHub 取到新版本（{}）".format(   # i18n: terminal
                                        "{} 秒内没下载完".format(FETCH_TIMEOUT_SEC)   # i18n: terminal
                                        if err == "timeout" else why))
            return
        # 目标是提示里那个 release 的标签（专家审查 S3）。以前合并的是跟踪分支的末端（@{u}）：落后的
        # 安装会把 main 上还没发版的提交一起装上，而提示说的是那个 release。解析成提交号，后面几步都认
        # 这一个提交（本地实测：分离 HEAD 时 FETCH_HEAD 全是 not-for-merge，靠不住）
        tag = self._release_tag()
        if tag is None:
            await self._not_updated(L("无法识别新版本标签（{}）",
                                      "Couldn’t recognize the new version’s tag ({})").format(
                (self.latest or {}).get("version") or "?"), is_live(), command=False,
                log="认不出新版本的标签（{}）".format((self.latest or {}).get("version") or "?"))   # i18n: terminal
            return
        code, target, err = await self._git("rev-parse", "--verify",
                                            "refs/tags/{}^{{commit}}".format(tag))
        target = target.strip()
        if code != 0 or not target:
            await self._not_updated(L("下载内容中没有标签 {}（{}）",
                                      "The download doesn’t include the tag {} ({})").format(
                tag, _git_tail(err) or L("git 返回 {}", "git returned {}").format(code)), is_live(),
                log="取下来的版本里没有标签 {}（{}）".format(   # i18n: terminal
                    tag, _git_tail(err) or "git 返回 {}".format(code)))   # i18n: terminal
            return
        # 标签要在这份安装跟踪的远端分支（主线）上，才更新到它
        code, upstream, err = await self._git("rev-parse", "--verify", "@{u}")
        upstream = upstream.strip()
        if code != 0 or not upstream:
            await self._not_updated(L("未找到此安装跟踪的远端分支（{}）",
                                      "Couldn’t find the remote branch this copy tracks ({})").format(
                _git_tail(err) or L("git 返回 {}", "git returned {}").format(code)), is_live(),
                log="找不到这份安装跟踪的远端分支（{}）".format(   # i18n: terminal
                    _git_tail(err) or "git 返回 {}".format(code)))   # i18n: terminal
            return
        # 跟踪的分支上没有新东西：合并什么也不会变，不能为此暂停监听、重启一遍——重启后检查更新
        # 又会提示同一个版本
        code, head, _ = await self._git("rev-parse", "HEAD")
        head = head.strip() if code == 0 else ""
        if head and head == upstream:
            await self._not_updated(L("远端分支没有更新的提交",
                                      "The remote branch has nothing newer"),
                                    is_live(), command=False,
                                    log="这份安装跟踪的远端分支上没有比当前更新的提交")   # i18n: terminal
            return
        # 当前代码已经包含这个标签（比如跟踪分支上发版之后的提交已经在本地）：已是最新，不重启（S3）
        code, _, _ = await self._git("merge-base", "--is-ancestor", target, "HEAD")
        if code == 0:
            await self._already_current(tag)
            return
        # 标签不在主线上（打在别的分支上）：不更新到它。不给 merge 命令、给下载页（command=False）：照着
        # `git merge --ff-only 标签` 做，这份安装就离开了主线，以后的一键更新、手动命令都没法再快进（第 1 轮
        # 审查）。查不了（git 出错）时手动命令照旧是正路
        code, _, err = await self._git("merge-base", "--is-ancestor", target, upstream)
        if code != 0:
            await self._not_updated(
                L("版本 {} 不在此安装跟踪的分支上",
                  "Version {} isn’t on the branch this copy tracks").format(tag) if code == 1 else
                L("无法确认版本 {} 是否在此安装跟踪的分支上（{}）",
                  "Couldn’t confirm that version {} is on the branch this copy tracks ({})").format(
                      tag, _git_tail(err) or L("git 返回 {}", "git returned {}").format(code)),
                is_live(), command=code != 1,
                log="版本 {} 不在这份安装跟踪的远端分支上".format(tag) if code == 1 else   # i18n: terminal
                "查不了版本 {} 在不在这份安装跟踪的远端分支上（{}）".format(   # i18n: terminal
                    tag, _git_tail(err) or "git 返回 {}".format(code)))   # i18n: terminal
            return
        # 下面读版本号、清单用的都是标签那个提交：上面刚确认过它在跟踪的远端分支上
        code, version_text, err = await self._git("show", "{}:VERSION".format(target))
        to_version = version_text.strip()
        if code != 0 or not to_version:
            await self._not_updated(L("无法读取远端版本号（{}）",
                                      "Couldn’t read the remote version number ({})")
                                    .format(_git_tail(err) or L("git 返回 {}", "git returned {}").format(code)),
                                    is_live(), log="读不到远端分支上的版本号（{}）".format(   # i18n: terminal
                                        _git_tail(err) or "git 返回 {}".format(code)))   # i18n: terminal
            return
        if _parse(to_version) <= _parse(from_version):
            await self._not_updated(
                L("远端版本为 v{}，不高于当前的 v{}",
                  "The remote version is v{}, not newer than the current v{}").format(
                    to_version.lstrip("vV"), from_version), is_live(), command=False,
                log="这份安装跟踪的远端分支上是 v{}，不比当前的 v{} 新".format(   # i18n: terminal
                    to_version.lstrip("vV"), from_version))
            return
        code, requirements, err = await self._git("show", "{}:requirements.txt".format(target))
        if code != 0:
            await self._not_updated(L("无法读取新版本的组件清单（{}）",
                                      "Couldn’t read the new version’s component list ({})").format(
                _git_tail(err) or L("git 返回 {}", "git returned {}").format(code)), is_live(),
                log="读不到新版本的组件清单（{}）".format(   # i18n: terminal
                    _git_tail(err) or "git 返回 {}".format(code)))   # i18n: terminal
            return
        # 新版本的版本锁（I4）。读不到（新版本里没有这个文件，或者 git 出错）就照以前那样只按清单装：
        # 合并之后工作区里有了它，指纹对不上，下次启动会带着它补装一次
        code, constraints, _ = await self._git("show", "{}:constraints.txt".format(target))
        if code != 0:
            constraints = None
        code, _, err = await self._git("merge-base", "--is-ancestor", "HEAD", target)
        if code != 0:
            await self._not_updated(L("本地代码无法快进到新版本（{}）",
                                      "The local code can’t fast-forward to the new version ({})")
                                    .format(_git_tail(err) or L("git 返回 {}", "git returned {}").format(code)),
                                    is_live(), log="本地代码没法直接快进到新版本（{}）".format(   # i18n: terminal
                                        _git_tail(err) or "git 返回 {}".format(code)))   # i18n: terminal
            return
        if not await self._wait_for_pip_lock():
            print("[警告] 后台在装别的组件，等了 {} 秒还没装完".format(int(UPDATE_LOCK_WAIT_SEC)))
            await self._not_updated(
                L("安装完成后可再次更新。", "You can update again when it finishes."), is_live(),
                main=L("未更新，正在安装其他组件", "Not updated. Another component is installing."),
                log="后台正在安装别的组件，等它装完再点「一键更新」")   # i18n: terminal
            return

        # 这次更新换不换闪购的文件。不换（空）：下面和闪购有关的几步整段跳过，更新过程和以前逐字一样。
        # 换：闪购在跑就不更新（不给手动命令：他照着命令在闪购跑的时候手动合并，一样会换掉它的文件）；
        # 新脚本没通过 node --check 也不更新。都在停监听、装组件之前，白等的那几分钟不要
        flash_changed = await self._flash_files_changed(target)
        if flash_changed:
            if await _flash_running():
                await self._not_updated(
                    _quit_flash_steps(L("此次更新包含闪购助手的文件，需先退出闪购助手。",
                                        "This update includes Flash Sale Helper files, so quit it first.")),
                    is_live(), command=False, download=False, main=FLASH_RUNNING,
                    log="闪购开着。在专用 Chrome 里按 ⌘Q 退出，等十几秒，再点「一键更新」"   # i18n: terminal
                        "（窗口都关了就先点它的 Dock 图标）")   # i18n: terminal
                return
            bad_script = await self._flash_script_failure(target, flash_changed)
            if bad_script:
                await self._not_updated(
                    L("新版本的闪购脚本未通过检查（{}）",
                      "A Flash Sale script in the new version failed a check ({})").format(bad_script),
                    is_live(), command=False,
                    log="新版本里闪购的脚本没通过检查（{}）".format(bad_script))   # i18n: terminal
                return

        # 2. 确认能更新了，才停监听。要不要先装组件现在就定下来：暂停时告诉中控要等多久
        wanted = self._requirements_to_install(requirements, constraints)
        pip_minutes = int(math.ceil(UPDATE_PIP_TIMEOUT_SEC / 60.0)) if wanted is not None else None
        token = await pause(from_version, to_version, pip_minutes) if pause is not None else None
        if token is None and wanted is not None and not is_live():
            await self.server.status("connecting", L("正在安装组件…", "Installing components…"),
                                     tone="info")

        # 3. 先按新版本的清单装依赖，装好了才合并：新代码绝不在缺依赖的环境里落地。
        # 以前是先 pull 再装、不看 pip 的退出码，装失败也照样重启进新代码
        full_code = None
        if wanted is not None:
            log_path = new_log_path(ROOT, "update")
            code, full_code = await self._install_new_requirements(wanted, log_path, constraints)
            if code != 0:
                print("[警告] 新版本需要的组件没装上（pip 返回 {}），详情见 {}".format(
                    "超时" if code is None else code, _log_label(log_path) if log_path else "-"))
                text = L("新版本的组件安装失败，仍为 v{}",
                         "The new version’s components didn’t install. Still on v{}").format(
                    from_version)
                await self._update_failed(text, token, resume, self._manual_command(pip=True), is_live(),
                                          log="新版本的组件没装上，还在用 v{}".format(from_version))   # i18n: terminal
                return
        # 装组件那几分钟里闪购助手起来了：这次会换它的文件，不能在它跑着的时候合并。没有手动命令可给（command=None）
        if flash_changed and await _flash_running():
            await self._update_failed(
                _quit_flash_steps(L("更新期间闪购助手已打开，未安装 v{}。",
                                    "Flash Sale Helper opened during the update, so v{} wasn’t installed.").format(
                    to_version.lstrip("vV"))), token, resume, None, is_live(), main=FLASH_RUNNING,
                log="更新到一半闪购开了，所以没换成 v{}。在专用 Chrome 里按 ⌘Q 退出，等十几秒，再点「一键更新」"   # i18n: terminal
                    "（窗口都关了就先点它的 Dock 图标）".format(to_version.lstrip("vV")))   # i18n: terminal
            return
        # 装组件那几分钟里中控又开始了监听：不能在他正听着的时候合并、重启
        if is_live():
            await self._update_failed(
                L("更新期间开始了监听，未安装 v{}。停止后可再次更新。",
                  "Monitoring started during the update, so v{} wasn’t installed. You can update again "
                  "after you stop.").format(
                    to_version.lstrip("vV")), token, resume, self._manual_command(), True,
                main=L("未更新，监听已开始", "Not updated. Monitoring started."), again=False,
                log="更新时又开始了监听，没更新到 v{}。下播后再点「一键更新」".format(   # i18n: terminal
                    to_version.lstrip("vV")))
            return

        exec_error = None
        # 合并到重启之间不许别的 pip 插进来改环境：execv 不能在另一个 pip 半途时重启进程
        async with self._get_pip_lock():
            code, _, err = await self._git("merge", "--ff-only", target)
            if code == 0:
                self._record_installed_requirements(requirements, wanted, full_code, constraints)
                # 「重启后接着监听」的记号带上更新前后的提交号（I6）：先留它，下面的启动检查记号要抄一份
                resuming = bool(token is not None and before_restart is not None
                                and before_restart(token, to_version,
                                                   commits={"from": head or None, "to": target}))
                lines = [L("更新完成，正在重新打开…", "Update complete. Reopening…")]
                if resuming:
                    lines.append(L("重新打开后自动恢复监听。", "Monitoring resumes after the app reopens."))
                if flash_changed:
                    lines.append(L("闪购助手的新版本在下次打开时生效。",
                                   "The new Flash Sale Helper takes effect the next time you open it."))
                await self.server.status("connecting" if resuming else "idle", _NL.join(lines), tone="ok")
                self._arm_update_guard(head, target, from_version, to_version)
                print("[信息] 已更新到最新版本，重启进程…")
                await asyncio.sleep(0.6)
                try:
                    from .relaunch import exec_args
                    os.execv(sys.executable, exec_args(
                        [sys.executable, str(ROOT / "main.py")] + sys.argv[1:]))
                except Exception as exc:
                    exec_error = exc
        if code != 0:
            text = L("无法合并新版本的代码（{}），仍为 v{}",
                     "Couldn’t merge the new version’s code ({}). Still on v{}").format(
                _git_tail(err) or L("git 返回 {}", "git returned {}").format(code), from_version)
            await self._update_failed(
                text, token, resume, self._manual_command(), is_live(),
                log="新版本的代码没能合并（{}），继续使用当前版本 v{}".format(   # i18n: terminal
                    _git_tail(err) or "git 返回 {}".format(code), from_version))   # i18n: terminal
            return
        if exec_error is None:
            return          # 真的 execv 不会回到这里
        # execv 失败（极少见）：代码已经是新的，这个进程还是旧的——不能让用户以为更新丢了
        print("[警告] 更新后自动重启失败：{}".format(exec_error))
        print("[警告] " + RESTART_FAILED_LOG)
        await self.server.broadcast({"type": "update_aborted"})
        if token is not None and resume is not None:
            await resume(token, None, main=UPDATED_REOPEN, log=RESTART_FAILED_LOG)
        elif is_live():
            await self._notice(_NL.join([UPDATED_REOPEN, REOPEN_AFTER_STREAM]))
        else:
            await self.server.status("idle", UPDATED_REOPEN, tone="attn")
