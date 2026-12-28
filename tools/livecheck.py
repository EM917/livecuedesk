"""直播闸：直播或同传程序开着时，测试、Chrome、批量任务一律不跑。

用法（写在同一条命令里，在仓库根目录）：
    python3 -I tools/livecheck.py | grep -qx idle || { echo GATE-SKIP; exit 0; };

只有明确打出 idle 才往下跑：脚本不在、python3 起不来时什么都不打，照样 GATE-SKIP（闸坏了不等于放行）。
打印一行并用退出码表示：
    live stream ...  退出码 0：闪购助手开着（9334 上有人应答，不管闪购在不在续开；问不了也按开着算），
                     或者同传程序在拉直播流
    app main ...     退出码 0：同传程序（main.py）开着
    idle             退出码 1：可以跑
只读：查进程表和闪购助手的 GET /status，不发控制请求，不读密钥。这一次 GET 是 agent 碰 9333、9334 的
唯一例外（CLAUDE.md 第九条）；测试里连 9334 会被测试总网拦下（tests/socket_net.py）。
-I 下也能跑：除了仓库里的 app/stdio.py，只用标准库。
"""
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))          # 仓库根不在 sys.path 里（-I 连脚本所在的 tools/ 也不放）

from app.stdio import harden_stdio                     # noqa: E402

# 重定向、接管道时（Windows 上默认编码是 ANSI 代码页 + strict），中文那一行不该让闸自己崩掉：见 app/stdio.py
harden_stdio()

STATUS_URL = "http://127.0.0.1:9334/status"

# 同传程序文件夹的名字：命令行里有 main.py、并且有这里任何一个名字，就算同传开着。
# 改仓库名以后，新下载的文件夹叫新名字；旧名字留着（已经装好的那几份文件夹不改名）。
# 只许字母（大小写都行）、数字、横线、空格：直接当 pgrep 的式子用，不转义，这几种字在式子里没有特别意思。
# pgrep 分大小写，表里怎么写就怎么认。
# 「LiveCueDesk」是发布包解出来的文件夹名（release.sh 的 --prefix）。
INSTALL_DIR_NAMES = ("tiktok-live-translator", "livecuedesk", "LiveCueDesk")


def running(pattern):
    return subprocess.run(["pgrep", "-f", pattern], capture_output=True).returncode == 0


def helper_probe():
    """问 9334 一次（不走代理）。只有连接被拒（没人在听）才返回 None；别的都算有：回了什么都算应答（闪购没在
    续开、回的不是 JSON、回了错误状态都算），连上了不回话或问的时候出了别的异常，算「问不了」，同样不放行。
    返回打在闸那一行里的说明。0.21.0 起同传关了以后闪购助手和专用 Chrome 还开着，人可能正在播。"""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(STATUS_URL, timeout=2) as r:
            r.read(1)
        return "9334 上有应答"
    except urllib.error.HTTPError:
        return "9334 上有应答"
    except urllib.error.URLError as exc:
        if isinstance(exc.reason, ConnectionRefusedError):
            return None
        return "9334 问不了（{}）".format(type(exc.reason).__name__)
    except Exception as exc:
        return "9334 问不了（{}）".format(type(exc).__name__)


def verdict():
    """(打印的那一行, 退出码)。先查拉流、再问闪购助手、最后查同传程序，哪个先中就停。"""
    if running("tiktokcdn"):
        return "live stream: 同传程序在拉直播流", 0
    seen = helper_probe()
    if seen is not None:
        return "live stream: " + seen, 0
    if running(r"main\.py") and any(running(name) for name in INSTALL_DIR_NAMES):
        return "app main: 同传程序开着", 0
    return "idle", 1


def main():
    line, code = verdict()
    print(line)
    return code


if __name__ == "__main__":
    raise SystemExit(main())
