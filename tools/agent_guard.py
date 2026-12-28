"""Claude Code 的 PreToolUse 钩子：把 CLAUDE.md 第九条那两条只靠文字的规矩变成真的拦截。

只拦两类：
  1. 批量杀进程（按端口或按进程名）：pkill、killall、fuser -k；kill 的参数来自 $(lsof…) / $(pgrep…) /
     反引号；lsof / pgrep 的结果接 xargs kill；lsof -t 和 kill 串在同一条命令里。
     原因：开发机上同时开着机主直播用的程序（8765–8774），按端口或按名字杀会杀到它。
     自己记下的 PID（kill 12345、kill -0 12345、kill %1）照常放行。
  2. 连闪购助手的 9333 / 9334：命令里有这两个端口号、同时有联网的东西（curl、nc、python 的 urlopen
     / socket、node 的 fetch 等）；WebFetch 的地址指向这两个端口。
     原因：9334 的控制接口会真的停掉直播里的闪购。唯一例外是 python3 -I tools/livecheck.py（只读 GET /status），
     它的命令里本来就没有端口号，所以不用特判。

用法：.claude/settings.json 里按 Bash、WebFetch、Monitor 和所有 mcp__ 工具注册。stdin 读 Claude Code 给的 JSON，
不按工具名分，按字段走：tool_input 里有 command 就查命令，有 url 或 ws.url 就查地址；
要拦就往 stderr 打一句中文理由并以退出码 2 退出，放行退出 0。

取舍：读不出 JSON、字段缺了、工具没有 command / url 字段一律放行（退出码 0）——钩子自己出问题时，
宁可漏拦也不能把正常使用卡死。

不管什么：
  - 只管 Claude Code 里带 command / url 字段的工具；人在终端里敲的命令、别的智能体、别的软件都不归它。
  - 它看的是命令文本：把命令拼出来再执行（变量拼接、base64、脚本文件里写好再跑）能绕过去。
    命令里的引号串、带引号定界符的 heredoc 正文会先去掉再认命令（免得 grep "pkill|killall" 误伤），
    但 sh -c、bash、eval、watch 这类再执行字符串的写法不去。所以它是兜底，不是沙箱；规矩本身还要靠 CLAUDE.md 和人。

命令太长（超过 10 万字符）时只看开头和结尾各 5 万字符，免得正则拖慢每次工具调用。

只用标准库和仓库里的 app/stdio.py（也只用标准库），Python 3.10 能跑，python3 -I 下也能跑。
"""
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))   # -I 下仓库根不在 sys.path 里

from app.stdio import harden_stdio                     # noqa: E402

# 这个钩子只往 stderr.buffer 写 UTF-8 字节，本来不怕重定向；照 tools/ 的规矩仍先装护栏（tests/test_stdio_encoding.py）
harden_stdio()

# 命令位置：行首、或 ; & | ( ` $( 换行 引号 之后，中间可以夹 sudo、环境变量赋值、xargs、if / while 这类前缀
_PREFIX = (
    r"(?:sudo|command|exec|nohup|time|then|do|else|env|if|elif|while|until|!|\{|bunx"
    r"|xargs(?:\s+-\S+)*|timeout(?:\s+-\S+)*\s+\S+|watch(?:\s+-\S+(?:\s+\d+)?)*|npx(?:\s+-\S+)*)"
)
_CMDPOS = (
    r"(?:^|[;&|\n(`\"']|\$\()\s*(?:\w+=\S*\s+)*(?:" + _PREFIX + r"\s+)*(?:\S*/)?"
)

_KILL_BY_NAME = re.compile(_CMDPOS + r"(?:pkill|killall|kill-port|fkill)(?![\w-])")
_FUSER_K = re.compile(_CMDPOS + r"fuser\b[^;&|\n]*\s-\w*k")
_KILL_CMD = re.compile(_CMDPOS + r"kill(?![\w-])")
_FINDERS = r"(?:lsof|pgrep|pidof|ps|fuser|netstat|ss)"
# kill 的参数里出现 $(查进程的命令) 或反引号包的查进程命令（出现在分隔符之前）
_KILL_SUBST = re.compile(
    _CMDPOS + r"kill(?![\w-])[^;&\n|]*(?:\$\(|`)\s*(?:\S*/)?" + _FINDERS + r"(?![\w-])"
)
_FIND_XARGS_KILL = re.compile(
    r"(?<![\w-])" + _FINDERS + r"(?![\w-])[^\n]*\|\s*xargs(?:\s+(?:-\S+|\{\}|%|\d+))*\s+"
    r"(?:sudo\s+|(?:ba|z)?sh\s+-c\s+['\"]?)?(?:\S*/)?kill(?![\w-])"
)
# 「查进程」的几种写法：lsof -t、pgrep / pidof、命令替换里的查进程命令、查进程接 while read
_FINDER_PARTS = [
    re.compile(_CMDPOS + r"lsof\b[^;&|\n]*\s-\w*t"),
    re.compile(_CMDPOS + r"(?:pgrep|pidof)(?![\w-])"),
    re.compile(r"(?:\$\(|`|<\()\s*(?:\S*/)?" + _FINDERS + r"(?![\w-])"),
    re.compile(r"(?<![\w-])" + _FINDERS + r"(?![\w-])[^\n]*\|\s*while\s+read\b"),
]

_PORT = re.compile(r"(?<![\d.])933[34](?!\d|\.\w)")
_NET_CMD = re.compile(
    _CMDPOS + r"(?:curl|wget|nc|ncat|netcat|telnet|http|https|xh|websocat|wscat)(?![\w.-])"
)
_OPEN_CMD = re.compile(_CMDPOS + r"open(?![\w-])")
_URL_SCHEME = re.compile(r"(?:https?|wss?)://")
_DEV_TCP = re.compile(r"/dev/(?:tcp|udp)/")
_PY_CMD = re.compile(_CMDPOS + r"python[\d.]*(?![\w-])")
_PY_NET = re.compile(
    r"\b(?:urlopen|urllib|socket|requests|aiohttp|httpx|http\.client|websockets?"
    r"|connect_over_cdp|playwright|pyppeteer|pychrome)\b"
)
_NODE_CMD = re.compile(_CMDPOS + r"(?:node(?:js)?|bun|deno)(?![\w-])")
_NODE_NET = re.compile(
    r"\bfetch\s*\(|https?\.(?:request|get)\b|WebSocket|net\.(?:connect|Socket)|createConnection"
    r"|require\(\s*['\"](?:node:)?(?:https?|net|ws)['\"]\s*\)|from\s+['\"](?:node:)?(?:https?|net|ws)['\"]"
    r"|puppeteer|playwright|chrome-remote-interface|connectOverCDP"
)

# 这几种写法会再执行一段字符串，引号里的东西要原样看，不能去掉
_SHELL_EVAL = re.compile(_CMDPOS + r"(?:(?:ba|z)?sh|eval|watch)(?![\w-])")
# 带引号定界符的 heredoc：正文不是命令，整段去掉
_HEREDOC = re.compile(
    r"(<<-?[ \t]*(['\"])(\w+)\2[^\n]*)\n.*?(?:\n[ \t]*\3[ \t]*(?=\n|$)|\Z)", re.S
)
# 单引号串、双引号串（双引号里有 $( 或反引号的要原样留着，里面可能是真命令）
_QUOTED = re.compile(r"""'[^']*'|"(?:\\.|[^"\\])*\"""")

_MAX_LEN = 50000

_MSG_KILL = (
    "拦下：批量杀进程（按端口或按进程名）会杀到机主正在直播用的程序。"
    "只许 kill 自己启动时记下的 PID（比如 kill 12345）。"
)
_MSG_PORT = (
    "拦下：不许连闪购助手的 9333 / 9334（9334 的控制接口会真的停掉直播里的闪购）。"
    "要看状态只用 python3 -I tools/livecheck.py（只读 GET /status）。"
)


def _blank_quoted(m):
    text = m.group(0)
    if text[0] == '"' and ("$(" in text or "`" in text):
        return text
    return '""'


def _skeleton(cmd):
    """去掉 heredoc 正文和引号串，剩下的才拿来认命令。"""
    if _SHELL_EVAL.search(cmd):
        return cmd
    cmd = _HEREDOC.sub(r"\1", cmd)
    return _QUOTED.sub(_blank_quoted, cmd)


def _kills_what_was_found(sk):
    """查进程的那段出现在某个 kill 之前：结果有可能交给了这个 kill。"""
    kills = [m.start() for m in _KILL_CMD.finditer(sk)]
    if not kills:
        return False
    last_kill = max(kills)
    for pat in _FINDER_PARTS:
        m = pat.search(sk)
        if m and m.start() < last_kill:
            return True
    return False


def _reaches_port(raw, sk):
    if not _PORT.search(raw):
        return False
    if _NET_CMD.search(sk) or _DEV_TCP.search(raw):
        return True
    if _OPEN_CMD.search(sk) and _URL_SCHEME.search(raw):
        return True
    if _PY_CMD.search(sk) and _PY_NET.search(raw):
        return True
    return bool(_NODE_CMD.search(sk) and _NODE_NET.search(raw))


def check_command(cmd):
    """返回拦下的理由；放行返回 None。"""
    if len(cmd) > 2 * _MAX_LEN:
        cmd = cmd[:_MAX_LEN] + "\n" + cmd[-_MAX_LEN:]
    sk = _skeleton(cmd)
    if (
        _KILL_BY_NAME.search(sk)
        or _FUSER_K.search(sk)
        or _KILL_SUBST.search(sk)
        or _FIND_XARGS_KILL.search(sk)
        or _kills_what_was_found(sk)
    ):
        return _MSG_KILL
    if _reaches_port(cmd, sk):
        return _MSG_PORT
    return None


def check_url(url):
    url = url.strip()
    if "://" not in url:
        url = "http://" + url
    try:
        port = urlparse(url).port
    except ValueError:
        port = None
    if port in (9333, 9334):
        return _MSG_PORT
    return None


def decide(payload):
    if not isinstance(payload, dict):
        return None
    args = payload.get("tool_input")
    if not isinstance(args, dict):
        return None
    reason = None
    if isinstance(args.get("command"), str):
        reason = check_command(args["command"])
    if not reason and isinstance(args.get("url"), str):
        reason = check_url(args["url"])
    ws = args.get("ws")
    if not reason and isinstance(ws, dict) and isinstance(ws.get("url"), str):
        reason = check_url(ws["url"])
    return reason


def main():
    try:
        payload = json.loads(sys.stdin.buffer.read().decode("utf-8", errors="replace"))
    except Exception:  # 读不了 JSON：放行，见文件头的取舍
        return 0
    try:
        reason = decide(payload)
    except Exception:  # 自己出错也放行
        return 0
    if reason:
        sys.stderr.buffer.write((reason + "\n").encode("utf-8"))
        sys.stderr.buffer.flush()
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
