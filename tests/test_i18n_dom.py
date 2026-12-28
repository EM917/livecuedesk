"""G10：英文模式下扫整页 DOM，不许剩下中文（spec §12.3）。无头 Chrome，opt-in。

默认跳过：只有设了 TLT_DOM_SCAN=1、而且找得到 Chrome 才跑——CI 的 dom-scan job（macOS 跑器，
自带 Chrome 和 PingFang / SF Pro，版面余量才可信）。**直播转写进行中的机器上不要设 TLT_DOM_SCAN**：
无头 Chrome 是一整个浏览器进程。这里默认一次只开一个，跑完连同它的辅助进程一起关掉；它只打开
本测试自己起在 127.0.0.1 上的假页面，别的主机名一律解析失败（--host-resolver-rules）。

装置：stdlib 的 ThreadingHTTPServer 端一份 web/ 的副本。桌面页照 inject_lang 注入语言，在
i18n.js 之前插入场景（scenario.js）和 fake_ws.js，在 app.js 之后插入 scan.js；手机页插在
viewer.js 的前后（`?v=` 查询串与 /static/、/v/ 路径照原样）。一个服务器一次只管一个场景：先把「当前场景」交给
服务器，再起 Chrome；--dump-dom 出来的 DOM 里取 #i18n-scan 的 JSON 断言。页面语言由这个服务器
自己注入，不依赖发布闸。防闪探针（i18n_dom/probe.js）另在页面脚本之前和 scan.js 之前各插一次。
手机场景不用 --window-size（macOS 的新无头模式窄不过约 500px），改经 DevTools 协议把视口定成
390 宽，再从页面里取同样的 DOM（run_chrome_cdp）。

TLT_DOM_JOBS=<几> 时同时开几个页面（见 MAX_JOBS）：CI 用 4；本机跑整套也用它，一条命令
    TLT_DOM_SCAN=1 TLT_DOM_JOBS=4 pytest tests/test_i18n_dom.py -q
不设就一个一个来，整套要四十分钟上下。开 Chrome 的跑法不要加 --timeout-method=thread：pytest-timeout 那种方式到点直接退出
进程，收尾一行不跑，开着的 Chrome 会留在机器上。

TLT_DOM_SHOTS=<目录> 时同一批场景各出一张 PNG，英文 README 截图从这里来：桌面另用 --screenshot
再开一次（关掉弹出动画，见 SHOT_FLAGS），手机在同一次页面上经 DevTools 截（2 倍像素）。

文件末尾几条用例不开 Chrome，平时照常跑：场景组得起来、插入点还在、默认确实跳过、到点没结果时
重试一次。页面结构或场景一变普通 CI 就会红，不用等 dom-scan job。收紧闸（Z0）起 dom-scan 整组
严格跑：英文页上剩下中文、顶栏放不下，PR 都是红的。
"""
import asyncio
import base64
import contextlib
import copy
import html as html_lib
import itertools
import json
import os
import queue
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import warnings
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import wait as wait_for_jobs
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import aiohttp
import pytest

from app import i18n
from tests import socket_net
from tests.i18n_dom import home_scenarios as S_HOME
from tests.i18n_dom import layout_scenarios as S_LAYOUT
from tests.i18n_dom import scenarios as S

ROOT = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT / "web"
FIXTURE_DIR = Path(__file__).resolve().parent / "i18n_dom"
FIXTURES = ("fake_ws.js", "scan.js", "probe.js")
CHROME_NAMES = ("google-chrome", "chromium", "chromium-browser",
                "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
CHROME_TIMEOUT_SEC = 60
# 一次 Chrome 到点（CHROME_TIMEOUT_SEC）还没给出结果时，换一个新的配置目录再起一次，最多这么多次。
# 只对「到点没结果」重试（ChromeNoResult）：Chrome 自己退出了没给结果、页面上的任何断言都不重试。
# 依据：PR #68 的 CI（macOS 跑器）里 live-full@1100 的 --dump-dom 起来之后 60 秒一个字节都没往
# stdout 写，stderr 只有每次启动都有的那几行，被杀掉判红；那一轮其余三十多次启动都正常出了结果，
# 同一场景、同一宽度在 PR #69 的 CI 里也正常出了结果（只是版面断言没过，L1 修的就是它）——是偶发，
# 与 1100 这个宽度无关。
# Z0 起整个 dom-scan 严格跑，偶发一次就会让 PR 红；真的每次都卡住的话两次都到点，照样红。
# 重试过的在 pytest 的 warnings 摘要里留一条，连同当时已经端出去的资源，下回好对照。
# 同样重试一次的还有 ChromeGone（经 DevTools 扫到一半，Chrome 那头把调试连接关了）：12-17 整套扫描里
# offline@420x480 碰到过一次，往连接里写下一条命令时 aiohttp 报 ClientConnectionResetError（Cannot write to closing
# transport），那一刻没有 Chrome 的崩溃报告；页面自己崩了只断它那个会话，不会断整条连接，所以这不是页面的问题。
CHROME_RETRIES = 1
# 同时开几个页面（TLT_DOM_JOBS，不设是 1：一个跑完再开下一个）。一个场景的时间大头是照定好的时刻等（scanAt，1.5 到 24.5 秒），
# 不是算：560 多个场景光等就近半小时，一个一个来，CI 的 15 分钟连一半都跑不完。同时开的每一个照旧是自己的 Chrome 进程、
# 自己的新配置目录、自己的假页面服务器，互相看不见，和一个一个来时一样，只是几个一起等。上限 8：再多，抢处理器会让页面里
# 定时的步骤赶不上量的时刻。直播闸和「直播转写进行中的机器上不要设 TLT_DOM_SCAN」照旧
MAX_JOBS = 8
STEPS_LATE_MS = 10000     # 场景的步骤最多晚这么久（scan.js 里 collect 等的上限，两处要一样）
# 桌面、浮窗截图（TLT_DOM_SHOTS）另加的参数。--force-prefers-reduced-motion：浮层弹出有 .16 秒的 popover-in 动画
# （style.css，减少动态效果时关掉），截图可能截在动画半路，整个浮层半透明发灰——闪购「确认开始」那张就截成过这样
# （2026-10-28 审查第 8 条）。关掉动画，截到的就是画好的样子；扫描（--dump-dom）不受影响
SHOT_FLAGS = ("--hide-scrollbars", "--force-prefers-reduced-motion")
TYPES = {".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".png": "image/png", ".json": "application/json"}
EN_SCENARIOS = S.DESKTOP_EN + S.PHONE_EN + S.FLOAT_EN + S_LAYOUT.english_names() + tuple(S_HOME.english_names())
SIZE_IDS = ["{}x{}".format(w, h) for w, h in S.SIZES]
# 状态条和字幕区标题行再加网页里几处分界的两侧（619/620、659/660、719/720、979/980、999/1000，见 layout_scenarios.EXTRA_BREAKS）
STRIP_SIZES = tuple(S.SIZES) + tuple(S_LAYOUT.EXTRA_SIZES)
STRIP_SIZE_IDS = ["{}x{}".format(w, h) for w, h in STRIP_SIZES]


def find_chrome(environ=None):
    """依次找 TLT_CHROME、google-chrome、chromium、chromium-browser、macOS 的 Google Chrome。"""
    env = os.environ if environ is None else environ
    names = ([env["TLT_CHROME"]] if env.get("TLT_CHROME") else []) + list(CHROME_NAMES)
    for name in names:
        found = shutil.which(name)
        if found:
            return found
    return None


def skip_reason(environ=None):
    env = os.environ if environ is None else environ
    if env.get("TLT_DOM_SCAN") != "1":
        return "G10 默认不跑：设 TLT_DOM_SCAN=1 才开无头 Chrome（直播转写进行中的机器上不要设）"
    if find_chrome(env) is None:
        return "设了 TLT_DOM_SCAN=1，但找不到 Chrome（TLT_CHROME、google-chrome、chromium…）"
    return None


def scan_wrongly_skipped(environ=None):
    """在网上（CI 有值）、开了扫描、却要跳过：只会是找不到 Chrome。"""
    env = os.environ if environ is None else environ
    return bool(env.get("CI")) and env.get("TLT_DOM_SCAN") == "1" and skip_reason(env) is not None


def dom_jobs(environ=None):
    """TLT_DOM_JOBS：同时开几个页面，1 到 MAX_JOBS；没设是 1。写错了报错，不悄悄当 1（CI 会慢到超时，还看不出为什么）。"""
    raw = (os.environ if environ is None else environ).get("TLT_DOM_JOBS") or "1"
    if not (raw.isdigit() and 1 <= int(raw) <= MAX_JOBS):
        raise ValueError("TLT_DOM_JOBS 要是 1 到 {} 的整数，现在是 {!r}".format(MAX_JOBS, raw))
    return int(raw)


SKIP = skip_reason()
needs_chrome = pytest.mark.skipif(SKIP is not None, reason=SKIP or "")
# 版面余量只在 macOS 的字体下可信：ubuntu 上 Chrome 回退到 DejaVu / Liberation（spec §12.3 第 7 条）
needs_mac = pytest.mark.skipif(sys.platform != "darwin", reason="版面断言只在 macOS 字体下成立")


# ---- 拼页面 ------------------------------------------------------------------------------

def _script_tag(src):
    return '<script src="{}"></script>'.format(src)


def _only_tag(html, src):
    """页面里 src 那个外部脚本的整个 <script> 标签（带不带 ?v= 都认）。找不到或不止一个就报错：
    插入点悄悄失效的话，扫描会在一个没装替身的页面上空转。"""
    tags = re.findall(r'<script src="{}(?:\?[^"]*)?"></script>'.format(re.escape(src)), html)
    if len(tags) != 1:
        raise AssertionError("页面里 {} 的 <script> 应恰好一个，实际 {} 个".format(src, len(tags)))
    return tags[0]


# 每种页面：(文件, 资源路径前缀, 第一个脚本, 最后一个脚本)。浮窗页（web/float.html）和桌面页走同一个 /static/
PAGE_FILES = {"desktop": ("index.html", "/static/", "i18n.js", "app.js"),
              "float": ("float.html", "/static/", "i18n.js", "float.js"),
              "phone": ("viewer.html", "/v/", "viewer.js", "viewer.js")}


def page_html(scenario, web_dir=WEB_DIR):
    """服务器在 / 上端的页面：注入语言，再在页面脚本前后插入替身。别的字节一个不动。"""
    name, base, first, last = PAGE_FILES[scenario["page"]]
    html = (Path(web_dir) / name).read_text(encoding="utf-8")
    if html.count('<html lang="zh-CN">') != 1:       # inject_lang 靠它；没有就会静默不注入
        raise AssertionError('{} 里 <html lang="zh-CN"> 应恰好一个'.format(name))
    html = i18n.inject_lang(html, scenario["page_lang"], marker=scenario["page"] == "phone")
    before = "".join(_script_tag(base + n) for n in ("probe.js", "scenario.js", "fake_ws.js"))
    after = "".join(_script_tag(base + n) for n in ("probe.js", "scan.js"))
    head = _only_tag(html, base + first)
    html = html.replace(head, before + head, 1)
    tail = _only_tag(html, base + last)
    return html.replace(tail, tail + after, 1)


def scenario_js(scenario):
    """window.__SCENARIO，外加开页前预置的 localStorage（手机上手动选过的语言）。"""
    lines = ["window.__SCENARIO = {};".format(json.dumps(scenario, ensure_ascii=False))]
    for key, value in sorted(scenario.get("storage", {}).items()):
        lines.append("try {{ localStorage.setItem({}, {}); }} catch (e) {{}}".format(
            json.dumps(key), json.dumps(value)))
    return "\n".join(lines) + "\n"


def dump_json(dom, node_id):
    """--dump-dom 里 <script type="application/json" id=…> 的内容（脚本内容序列化时不转义）。"""
    m = re.search(r'<script[^>]*\bid="{}"[^>]*>(.*?)</script>'.format(re.escape(node_id)), dom, re.S)
    return json.loads(m.group(1)) if m else None


# ---- 假页面服务器 --------------------------------------------------------------------------

class _Site(ThreadingHTTPServer):
    daemon_threads = True
    # Chrome 同时开好几条连接取脚本，socketserver 默认的 backlog 只有 5。连接被拒时页面缺一块
    # 照样跑完、扫描结果就是假的，所以放宽，另外还逐个核对资源真的端出去过（_Runner.scan）
    request_queue_size = 64

    def __init__(self, web_dir):
        super().__init__(("127.0.0.1", 0), _Handler)
        self.web_dir = Path(web_dir)
        self.scenario = None
        self.served = []            # (路径, 状态码)：每个场景开页前清空

    def assets(self, html):
        """页面引用的脚本和样式（连 ?v=），每一个都必须真的端出去过。"""
        return set(re.findall(r'<(?:script src|link rel="stylesheet" href)="(/[^"]+)"', html))

    def resolve(self, raw_path):
        path = urlsplit(raw_path).path
        if path == "/":
            return page_html(self.scenario, self.web_dir).encode("utf-8"), TYPES[".html"]
        base = next((b for b in ("/static/", "/v/") if path.startswith(b)), None)
        if base is None:
            return None
        name = path[len(base):]
        if name == "scenario.js":
            return scenario_js(self.scenario).encode("utf-8"), TYPES[".js"]
        if name in FIXTURES:
            return (FIXTURE_DIR / name).read_bytes(), TYPES[".js"]
        if not name or "/" in name or "\\" in name or name.startswith("."):
            return None
        target = self.web_dir / name
        if not target.is_file():
            return None
        return target.read_bytes(), TYPES.get(target.suffix, "application/octet-stream")


class _Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        hit = self.server.resolve(self.path)
        self.server.served.append((self.path, 404 if hit is None else 200))
        if hit is None:
            self.send_error(404)
            return
        body, ctype = hit
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


# ---- Chrome ------------------------------------------------------------------------------

def _kill_group(proc):
    """连同渲染、GPU、网络这些辅助进程一起关：POSIX 上 Chrome 起在自己的进程组里，
    Windows 上按进程树关。"""
    try:
        if os.name == "posix":
            os.killpg(proc.pid, signal.SIGKILL)
        else:
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                           capture_output=True, timeout=10)
    except (OSError, subprocess.SubprocessError):     # 整组都已经退出了
        pass
    if proc.poll() is None:
        proc.kill()


def _drain(stream, into):
    for chunk in iter(lambda: os.read(stream.fileno(), 65536), b""):
        into.extend(chunk)


def dumped(out, err):
    """--dump-dom 的结果齐了：整个 <html>…</html> 已经写出来。"""
    return out.rstrip().endswith(b"</html>")


def shot_written(out, err):
    """--screenshot 的结果齐了：Chrome 在 stderr 上报「N bytes written to file …」。"""
    return b"written to file" in err


def _chrome_argv(chrome, size, lang, profile):
    """两种跑法共用的参数。--use-mock-keychain：macOS 上新建的配置目录不去碰钥匙串，免得跑测试时
    弹出系统对话框。
    --disable-features=MacAppCodeSignClone：macOS 上的 Chrome 每启动一次，就在系统临时目录的 com.google.Chrome.code_sign_clone
    里放一份自己的副本，这里收进程组用的是 SIGKILL，没人删它，攒多了占盘（2026-12-25 在开发机上查到约 4.1 万份、约
    8000 万个文件）。同一天实测：无头模式下用 SIGTERM 收也照样留下，所以让它别建。Chrome 只认最后一个
    --disable-features，要关别的功能就并进这一个。"""
    return [chrome, "--headless=new", "--disable-gpu", "--no-first-run", "--disable-features=MacAppCodeSignClone",
            "--no-default-browser-check", "--disable-extensions",
            "--disable-background-networking", "--disable-sync", "--use-mock-keychain", "--mute-audio",
            "--user-data-dir={}".format(profile),
            "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
            "--lang={}".format("en-US" if lang == "en" else "zh-CN"),
            "--window-size={},{}".format(*size)]


_ALIVE = set()          # 这个进程起的、还没收掉的 Chrome


class _Stop:
    """停测试的状态。普通变量，不用 threading.Event：处理函数里会改它，Event 里头的锁不能重入，两个信号叠在一起会卡死。"""

    asked = False           # 要停了：不许再起新的 Chrome
    starting = False        # 主线程正在起 Chrome：子进程可能已经在了、还没记进 _ALIVE，处理函数这时不抛，等 _chrome 自己收


def _close_all_chrome():
    """不许再起新的，开着的都关掉。先记再关：反过来的话，一关掉，后台排着的场景马上又起一批。"""
    _Stop.asked = True
    for proc in list(_ALIVE):
        _kill_group(proc)


@contextlib.contextmanager
def closing_chrome_when_stopped():
    """测试进程被 SIGTERM / SIGHUP 停掉（工具到点、关了终端）时，默认当场退出，收尾一行都不跑；Chrome 起在自己的进程组里，
    就没人关了，一直开着（开发机上留下过两个，过了好几天才发现）。Ctrl-C（SIGINT）会收尾，可同时开几个页面时要等正在扫的
    扫完，停的一方等不及补一个 SIGKILL，也会留下。with 块里收到这三个信号：不再起新的、把开着的都关掉，再照 Ctrl-C 那条路
    收尾；收尾途中再来的信号不打断它。一上来就是 SIGKILL 的拦不住。
    原来就「忽略」的信号不接（nohup 忽略 SIGHUP，脚本里放后台的忽略 SIGINT）：那是起它的人不想让它停。
    只有主线程装得了信号处理，别处用等于没装。"""
    def stop(signum, frame):
        nonlocal told
        first, told = not told, True          # 不看 _Stop.asked：-x 收尾时它也是真的，那会儿来的信号不能当没来
        _close_all_chrome()
        if first and not _Stop.starting:
            raise KeyboardInterrupt("收到信号 {}".format(signum))

    before, told, _Stop.asked = {}, False, False
    if threading.current_thread() is threading.main_thread():
        for signum in (getattr(signal, name, None) for name in ("SIGTERM", "SIGINT", "SIGHUP")):      # Windows 没有 SIGHUP
            if signum is not None and signal.getsignal(signum) not in (signal.SIG_IGN, None):
                before[signum] = signal.signal(signum, stop)
    try:
        yield
    finally:
        for signum, handler in before.items():
            signal.signal(signum, handler)
        _Stop.asked = False


@contextlib.contextmanager
def _chrome(argv):
    """起一个无头 Chrome，边跑边收它的 stdout / stderr（交出两个一直在长的 bytearray）；
    出了 with 就收掉整个进程组，读线程也收完。"""
    in_main = threading.current_thread() is threading.main_thread()
    stopped = (KeyboardInterrupt if in_main else AssertionError)("测试被停了，不再起 Chrome")
    if _Stop.asked:
        raise stopped
    group = {"start_new_session": True} if os.name == "posix" else {}
    if in_main:
        _Stop.starting = True
    try:
        proc = subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **group)
        _ALIVE.add(proc)
    finally:
        if in_main:
            _Stop.starting = False
    if _Stop.asked:          # 正好在起的这一下要停：处理函数没看见它，自己关
        _kill_group(proc)
        proc.wait()
        _ALIVE.discard(proc)
        raise stopped
    out, err = bytearray(), bytearray()
    readers = [threading.Thread(target=_drain, args=(proc.stdout, out), daemon=True),
               threading.Thread(target=_drain, args=(proc.stderr, err), daemon=True)]
    for reader in readers:
        reader.start()
    try:
        yield proc, out, err
    finally:
        _kill_group(proc)
        proc.wait()
        _ALIVE.discard(proc)
        for reader in readers:
            reader.join(5)
        proc.stdout.close()
        proc.stderr.close()


def _tail(err):
    return bytes(err).decode("utf-8", "replace")[-800:]


class ChromeNoResult(AssertionError):
    """Chrome 到点（CHROME_TIMEOUT_SEC）还没给出结果，已经杀掉整个进程组。_Runner 只对它（含 ChromeGone）重试。"""


class ChromeGone(ChromeNoResult):
    """经 DevTools 扫到一半，调试连接已经在关（Chrome 那头断了），下一条命令写不进去：没有结果。见 CHROME_RETRIES。"""


def run_chrome(chrome, url, size, lang, profile, extra, finished):
    """起一个无头 Chrome，等到 finished(stdout, stderr) 成立（结果齐了）或它自己退出，然后收掉
    整个进程组。不能用 subprocess.run 等它自己退：2026-09-29 本机实测 macOS 上的 Chrome 154
    --dump-dom 把 DOM 写完之后 25 秒还不退出。60 秒还没齐就杀掉整组并判失败。"""
    argv = _chrome_argv(chrome, size, lang, profile) + ["--virtual-time-budget=4000"]
    argv += list(extra) + [url]
    deadline = time.monotonic() + CHROME_TIMEOUT_SEC
    timed_out = False
    with _chrome(argv) as (proc, out, err):
        while not finished(bytes(out), bytes(err)) and proc.poll() is None:
            if time.monotonic() > deadline:
                timed_out = True
                break
            time.sleep(0.1)
    if not finished(bytes(out), bytes(err)):
        if timed_out:
            raise ChromeNoResult("Chrome {} 秒没有给出结果，已杀掉整个进程组：{}\n{}".format(
                CHROME_TIMEOUT_SEC, url, _tail(err)))
        raise AssertionError("Chrome 没给出结果就退出了（退出码 {}）：{}\n{}".format(
            proc.returncode, url, _tail(err)))
    return bytes(out).decode("utf-8", "replace")


# ---- 手机场景：经 DevTools 协议定视口 ---------------------------------------------------------
# --window-size 在 macOS 的新无头模式里窄不过约 500px：要 390 宽，window.innerWidth 仍是 500
# 上下，页面按 500 排版，--screenshot 却只截左边 390px——右边的按钮、折行前的半句话被裁掉，
# 状态胶囊「不出屏」的断言也是拿 500 在量（PR #69 的 dom-shots/phone-*.png 就是这样）。
# Emulation.setDeviceMetricsOverride 直接定 CSS 视口，不受窗口最小宽度限制。

DEVTOOLS_LINE = re.compile(rb"DevTools listening on (ws://\S+)")
PHONE_SCALE = 2          # 手机截图按 2 倍像素出，README 用得上；量出来的 CSS 像素不受影响（桌面按 1 倍）
READY_JS = 'document.getElementById("i18n-scan") ? document.documentElement.outerHTML : ""'


def devtools_url(err, profile):
    """--remote-debugging-port=0 时 Chrome 自己挑端口：stderr 上报「DevTools listening on ws://…」，
    同时写进配置目录的 DevToolsActivePort（端口、路径各一行）。哪个先有用哪个；都还没有就 None。"""
    m = DEVTOOLS_LINE.search(bytes(err))
    if m:
        return m.group(1).decode("ascii", "replace")
    try:
        lines = (Path(profile) / "DevToolsActivePort").read_text(encoding="utf-8").split()
    except OSError:
        return None
    if len(lines) >= 2 and lines[0].isdigit():          # 文件可能还只写了一半
        return "ws://127.0.0.1:{}{}".format(lines[0], lines[1])
    return None


class CDPError(Exception):
    """DevTools 回了 error（方法名、错误体）。"""


class _CDP:
    """最小的 DevTools 协议客户端：一次一条命令，等同 id 的回复；中间来的事件一律略过。"""

    def __init__(self, ws):
        self.ws, self.last = ws, 0

    async def call(self, method, params=None, session=None):
        self.last += 1
        msg = {"id": self.last, "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        try:
            await self.ws.send_str(json.dumps(msg))
        except ConnectionResetError as exc:   # 只接这一种：连接已经在关，写不进去（aiohttp 3.10 起是它的子类 ClientConnectionResetError）
            raise ChromeGone("DevTools 连接已经被 Chrome 那头关了，{} 发不出去：{}".format(method, exc)) from exc
        while True:
            frame = await self.ws.receive()
            if frame.type != aiohttp.WSMsgType.TEXT:
                raise AssertionError("DevTools 连接断了（{}）：{}".format(frame.type, method))
            reply = json.loads(frame.data)
            if reply.get("id") == self.last:
                if "error" in reply:
                    raise CDPError(method, reply["error"])
                return reply.get("result", {})


async def cdp_scan(ws_url, url, size, deadline, shot=False, scale=PHONE_SCALE):
    """新开一个标签页，把 CSS 视口定成 size，打开 url，等 scan.js 写出 #i18n-scan，交回
    (整页 DOM, PNG 字节或 None)。DOM 取的是 documentElement.outerHTML，跟 --dump-dom 一样是
    <html>…</html>。mobile 取 False：移动模式会套用 Chrome 安卓的缩放规则，内容溢出时可能把整页
    缩小、视口跟着变宽，量出来的就不是 390 了；桌面模式下版面实打实 390 宽，溢出的元素照样溢出。
    同看页没有按设备分支的样式或脚本（只有深浅色），两种模式排出来一样。"""
    async with aiohttp.ClientSession() as http:
        async with http.ws_connect(ws_url, max_msg_size=0) as ws:
            cdp = _CDP(ws)
            target = (await cdp.call("Target.createTarget", {"url": "about:blank"}))["targetId"]
            session = (await cdp.call("Target.attachToTarget",
                                      {"targetId": target, "flatten": True}))["sessionId"]
            await cdp.call("Page.enable", session=session)
            await cdp.call("Emulation.setDeviceMetricsOverride", {
                "width": size[0], "height": size[1], "deviceScaleFactor": scale,
                "mobile": False}, session=session)
            await cdp.call("Page.navigate", {"url": url}, session=session)
            while True:
                try:
                    got = await cdp.call("Runtime.evaluate", {
                        "expression": READY_JS, "returnByValue": True}, session=session)
                    dom = got.get("result", {}).get("value")
                except CDPError:          # 导航途中旧的执行上下文没了：下一轮再问
                    dom = None
                if dom:
                    break
                if time.monotonic() > deadline:
                    raise ChromeNoResult("{} 秒内没等到 #i18n-scan：{}".format(CHROME_TIMEOUT_SEC, url))
                await asyncio.sleep(0.1)
            png = None
            if shot:
                data = (await cdp.call("Page.captureScreenshot", {"format": "png"},
                                       session=session))["data"]
                png = base64.b64decode(data)
            return dom, png


def run_chrome_cdp(chrome, url, size, lang, profile, shot=None, scale=PHONE_SCALE):
    """手机场景的跑法：Chrome 开着调试端口起在 about:blank，经 DevTools 定视口、开页面、等扫描。
    交回整页 DOM；shot 是路径时同一次页面顺手截图写进去。60 秒没完就杀掉整组并判失败。
    --hide-scrollbars：滚动条不占版面宽度，390 就是 390。"""
    argv = _chrome_argv(chrome, size, lang, profile) + [
        "--hide-scrollbars", "--remote-debugging-port=0", "about:blank"]
    deadline = time.monotonic() + CHROME_TIMEOUT_SEC
    with _chrome(argv) as (proc, out, err):
        ws_url = devtools_url(err, profile)
        while ws_url is None:
            if proc.poll() is not None:
                raise AssertionError("Chrome 没报出 DevTools 地址就退出了（退出码 {}）：{}\n{}".format(
                    proc.poll(), url, _tail(err)))
            if time.monotonic() > deadline:
                raise ChromeNoResult("Chrome {} 秒没报出 DevTools 地址，已杀掉整个进程组：{}\n{}".format(
                    CHROME_TIMEOUT_SEC, url, _tail(err)))
            time.sleep(0.1)
            ws_url = devtools_url(err, profile)
        # 调试端口是 Chrome 自己挑的、不是本进程绑的：读到以后登记给测试总网（tests/socket_net.py），只在这一次
        # DevTools 会话里放行
        try:
            with socket_net.allowing(urlsplit(ws_url).port):
                dom, png = asyncio.run(asyncio.wait_for(
                    cdp_scan(ws_url, url, size, deadline, shot is not None, scale),
                    timeout=max(1.0, deadline - time.monotonic())))
        except asyncio.TimeoutError:
            raise ChromeNoResult("Chrome {} 秒没有给出结果，已杀掉整个进程组：{}\n{}".format(
                CHROME_TIMEOUT_SEC, url, _tail(err))) from None
        except ChromeGone as exc:             # 带上 Chrome 自己的输出，下回好查它为什么断
            raise ChromeGone("{}：{}\n{}".format(exc, url, _tail(err))) from exc
    if shot is not None:
        Path(shot).write_bytes(png)
    return dom


class _Runner:
    """每个场景只开一次 Chrome（到点没结果时重试一次，见 CHROME_RETRIES），结果缓存给同一模块里的
    各条断言。"""

    def __init__(self, site, chrome, scenarios, tmp, shots=None):
        self.site, self.chrome, self.scenarios, self.tmp = site, chrome, scenarios, tmp
        self.shots = Path(shots) if shots else None
        self._done = {}
        self._dirs = itertools.count()          # 每次起 Chrome 都用一个新的配置目录

    def _launch(self, name, start):
        """start(配置目录) 起一次 Chrome。到点没给出结果（ChromeNoResult）时换一个新配置目录再起，
        最多 CHROME_RETRIES 次（理由见 CHROME_RETRIES）；别的失败原样抛。"""
        for attempt in range(CHROME_RETRIES + 1):
            self.site.served.clear()
            try:
                return start(self.tmp / "profile-{}".format(next(self._dirs)))
            except ChromeNoResult as exc:
                if attempt == CHROME_RETRIES:
                    raise
                served = sorted(path for path, status in self.site.served if status == 200)
                warnings.warn("G10 {}：{}。当时已端出去 {} 个资源：{}。换一个配置目录重试".format(
                    name, str(exc).split("\n", 1)[0], len(served), served), stacklevel=2)

    def _url(self, scenario):
        url = "http://127.0.0.1:{}/".format(self.site.server_address[1])
        return url + ("#k=" + S.FAKE_TOKEN if scenario["page"] == "phone" else "")

    def _shot(self, name):
        if self.shots is None:
            return None
        self.shots.mkdir(parents=True, exist_ok=True)
        return self.shots / "{}.png".format(name)

    def scan(self, name):
        if name not in self._done:
            sc = self.site.scenario = self.scenarios[name]
            url, shot = self._url(sc), self._shot(name)
            if sc["page"] in ("phone", "desktop"):        # 视口经 DevTools 定死：420 宽、600 高这些档才量得准
                scale = PHONE_SCALE if sc["page"] == "phone" else 1
                dom = self._launch(name, lambda profile: run_chrome_cdp(
                    self.chrome, url, sc["size"], sc["lang"], profile, shot, scale))
            else:
                dom = self._launch(name, lambda profile: run_chrome(
                    self.chrome, url, sc["size"], sc["lang"], profile, ["--dump-dom"], dumped))
            ok = {path for path, status in self.site.served if status == 200}
            missing = sorted(self.site.assets(page_html(sc, self.site.web_dir)) - ok)
            if missing:           # 装置自己的问题，不是界面的：页面缺了脚本，结果不可信
                raise AssertionError("{}：这些脚本/样式没有端出去 {}".format(name, missing))
            result = dump_json(dom, "i18n-scan")
            if result is None:
                raise AssertionError("{}：DOM 里没有 #i18n-scan，scan.js 没跑到。开头：{}".format(
                    name, dom[:300]))
            if result.get("waited", 0) >= STEPS_LATE_MS:
                raise AssertionError("{}：场景里的点击和 steps 过了该量的时刻 {} 秒还没做完，断在半路了".format(name, STEPS_LATE_MS // 1000))
            result["probe"] = dump_json(dom, "i18n-probe")
            result["dom"] = dom
            dump_dir = os.environ.get("TLT_DOM_DUMP")      # 调版面规则时看原始数据：每个场景一份 JSON（不含整页 DOM）
            if dump_dir:
                Path(dump_dir).mkdir(parents=True, exist_ok=True)
                (Path(dump_dir) / "{}.json".format(name)).write_text(
                    json.dumps({k: v for k, v in result.items() if k != "dom"}, ensure_ascii=False, indent=1), encoding="utf-8")
            if shot is not None and sc["page"] == "float":
                self._launch(name, lambda profile: run_chrome(
                    self.chrome, url, sc["size"], sc["lang"], profile,
                    list(SHOT_FLAGS) + ["--screenshot={}".format(shot)], shot_written))
            self._done[name] = result
        return self._done[name]


class _Asked(Exception):
    """用例要看的场景（_first_scene 用）。"""


class _Asking:
    """顶替 dom 传给用例：不开页面，只记下它第一个要看哪个场景。"""

    def __init__(self, scenarios):
        self.scenarios = scenarios

    def scan(self, name):
        raise _Asked(name)


def _first_scene(item, scenarios):
    """这条用例第一个要看的场景名；它不看场景、或者问不出来，就是 None。只用来排先后：问错了、漏了，用例自己
    要的时候照样会去开，结果不变。"""
    params = getattr(getattr(item, "callspec", None), "params", {})
    try:
        item.obj(dom=_Asking(scenarios), **params)
    except _Asked as asked:
        return asked.args[0] if asked.args[0] in scenarios else None
    except (Exception, pytest.skip.Exception, pytest.fail.Exception):
        pass
    return None


class _Ahead:
    """TLT_DOM_JOBS 大于 1 时的 dom：几个 _Runner（各有自己的假页面服务器）在后台照用例的先后把场景扫好，用例来要时
    等它那一个扫完。扫的结果、扫出来的错都只有一份，谁来要都一样；没排上的场景来要时现排。"""

    def __init__(self, runners, names=()):
        self.scenarios = runners[0].scenarios
        self._idle = queue.SimpleQueue()
        for runner in runners:
            self._idle.put(runner)
        self._pool = ThreadPoolExecutor(len(runners), thread_name_prefix="dom")
        self._jobs = {}
        for name in names:
            self._submit(name)

    def _submit(self, name):
        if name not in self._jobs:
            self._jobs[name] = self._pool.submit(self._scan, name)
        return self._jobs[name]

    def _scan(self, name):
        runner = self._idle.get()
        try:
            return runner.scan(name)
        finally:
            self._idle.put(runner)

    def scan(self, name):
        return self._submit(name).result()

    def close(self):
        """没轮到的不扫了，正在扫的当场关掉它的 Chrome（-x 提前结束时不用干等），等线程都收完。
        这当中来了停止信号，也先等线程收完再抛：「停了」复原早了，后台正要重试的场景又会起一个新的。"""
        before = _Stop.asked
        try:
            self._pool.shutdown(wait=False, cancel_futures=True)
            _close_all_chrome()
            self._pool.shutdown(wait=True)
        except BaseException:
            _close_all_chrome()
            self._pool.shutdown(wait=True, cancel_futures=True)
            # 3.10 到 3.12 的 Thread.join 被信号打断后，会把还在跑的线程当成已经结束，上一行就不等了：再按任务等一遍。
            # 取消掉的不等，也只等 20 秒：没有线程去认领的，会一直等下去
            wait_for_jobs([job for job in self._jobs.values() if not job.cancelled()], timeout=20)
            raise
        finally:
            _Stop.asked = before


@contextlib.contextmanager
def scanning(tmp, items=()):
    """dom 夹具的全部内容（拆出来，不开 Chrome 的自测好直接用）。items：这次要跑的、用 dom 的用例，拿来预排场景。"""
    web = tmp / "web"
    # TLT_DOM_WEB：量别处的一份 web/（故意改坏网页确认规则会红时用，改在临时拷贝里，工作区的不动）
    shutil.copytree(os.environ.get("TLT_DOM_WEB") or str(WEB_DIR), str(web))
    jobs, scenarios = dom_jobs(), S.build(tmp / "data")
    sites, runners, ahead = [], [], None
    with closing_chrome_when_stopped():
        try:
            for n in range(jobs):
                site = _Site(web)
                sites.append(site)
                threading.Thread(target=site.serve_forever, daemon=True).start()
                own = tmp / "chrome-{}".format(n)
                own.mkdir()
                runners.append(_Runner(site, find_chrome(), scenarios, own, os.environ.get("TLT_DOM_SHOTS")))
            if jobs == 1:
                yield runners[0]
                return
            ahead = _Ahead(runners, [name for name in (_first_scene(item, scenarios) for item in items) if name])
            yield ahead
        finally:
            if ahead is not None:
                ahead.close()
            for site in sites:
                site.shutdown()
                site.server_close()


@pytest.fixture(scope="module")
def dom(request, tmp_path_factory):
    mine = [item for item in request.session.items if item.module is request.module and "dom" in item.fixturenames]
    with scanning(tmp_path_factory.mktemp("i18n_dom"), mine) as runner:
        yield runner


def _listing(found):
    return "\n".join("  {}: {}".format(x.get("at"), x.get("text")) for x in found)


# ---- 断言（开 Chrome） ----------------------------------------------------------------------

@needs_chrome
@pytest.mark.parametrize("name", EN_SCENARIOS)
def test_english_page_has_no_chinese_left(dom, name):
    found = dom.scan(name)["cjk"]
    assert not found, "英文页上还有 {} 处中文：\n{}".format(len(found), _listing(found))


@needs_chrome
@pytest.mark.parametrize("name", S.DESKTOP_EN)
def test_desktop_page_tells_the_window_its_language(dom, name):
    bridge = dom.scan(name)["bridge"]
    assert ["set_window_lang", "en"] in bridge, bridge


@needs_chrome
@pytest.mark.parametrize("name", EN_SCENARIOS)
def test_english_page_never_paints_a_chinese_first_frame(dom, name):
    """页面脚本跑之前 body 必须是隐藏的（防闪规则生效），跑完之后第一时间可见、语言已定。
    phone-local-en 最要紧：服务端给的是中文页，英文是这台手机自己选的。"""
    probe = dom.scan(name)["probe"]
    assert probe is not None, "探针没跑到"
    assert probe["before"] == "hidden", probe
    assert (probe["first"], probe["lang"], probe["done"]) == ("visible", "en", True), probe


@needs_chrome
def test_the_scan_is_not_blind(dom):
    """防空转：同一个 live-full 用中文跑一遍，必须扫得出中文。数据区里的中文——中文品牌名
    （名字，translate="no"）、中文译文和报警上下文的中文译文（正文，class i18n-data，不标
    translate="no"，用户决定 6）——确实画到了页面上，但中英两种页面都不许计入。
    手机不收品牌名，只查另外两样。"""
    zh = dom.scan(S.CONTROL_ZH)
    assert zh["cjk"], "中文页上一处中文都没扫到：扫描本身失灵了"
    for name in (S.CONTROL_ZH, "live-full", "phone-live"):
        result = dom.scan(name)
        wanted = [d for d in S.DATA_ZH if name.startswith("live") or d != S.BRAND_ZH]
        missing = [d for d in wanted if d not in result["dom"]]
        assert not missing, "{}：场景里的中文数据没画到页面上 {}".format(name, missing)
        # 中文页上品牌的悬停提示是「品牌 · 名字」：「品牌」是界面提示，该扫到，所以整条文字对上、位置是 title 属性的这两条放过
        # （只放这一种写法；名字单独被扫到、或夹在别的文字里，照旧算数据被计入）
        brand_title = "品牌 · " + S.BRAND_ZH
        counted = [x for x in result["cjk"] if any(d in x["text"] for d in S.DATA_ZH)
                   and not (x["text"] == brand_title and x["at"].endswith(("#active-brand-tag.active-brand-tag @title",
                                                                           "#stage-brand.stage-brand @title")))]
        assert not counted, "{}：数据区里的中文被计入了：\n{}".format(
            name, _listing(counted))
        # 豁免得对还不够，还要豁免在对的标法上：品牌名是名字，浏览器不许翻；两条译文是正文，
        # 要留给浏览器「翻译此页」，不许标 translate="no"
        for text in wanted:
            holders = _holders(result["dom"], text)
            assert holders, "{}：找不到直接装着「{}」的元素".format(name, text)
            for tag in holders:
                named = 'translate="no"' in tag
                body = "i18n-data" in _classes(tag)
                ok = named and not body if text == S.BRAND_ZH else body and not named
                assert ok, "{}：「{}」的标法不对：{}".format(name, text, tag)


def _tag_title(html, element_id):
    """--dump-dom 里某个元素开标签上的 title（没有就是 None）。"""
    tag = re.search(r'<[a-z]+\b[^>]*\bid="{}"[^>]*>'.format(re.escape(element_id)), html)
    assert tag, "页面里找不到 #{}".format(element_id)
    title = re.search(r'\btitle="([^"]*)"', tag.group(0))
    return html_lib.unescape(title.group(1)) if title else None


@needs_chrome
@pytest.mark.parametrize("scenario, element_id, expected", (
    ("strip-worst@1200x800", "active-brand-tag", "Brand · " + S.WORST_BRAND["en"]),
    ("strip-worst@1000x760", "stage-brand", "Brand · " + S.WORST_BRAND["en"]),
    ("live-full", "active-brand-tag", "Brand · " + S.BRAND_ZH),
    (S.CONTROL_ZH, "active-brand-tag", "品牌 · " + S.BRAND_ZH),
    ("strip-worst@1200x800-zh", "active-brand-tag", "品牌 · " + S.WORST_BRAND["zh"]),
))
def test_the_brand_tooltip_carries_the_whole_name(dom, scenario, element_id, expected):
    """状态条品牌（和字幕区标题行里的那一份）被省略号截断时，悬停提示要能看到全名：英文页「Brand · 名字」、
    中文页「品牌 · 名字」。名字是数据（原样接在标签后面，哪种语言都不翻），所以英文页上带着中文品牌名的这条
    也不算漏翻：scan.js 的 mirrorsData 认「标签（不含中文）· 里面 translate=no 那段」。"""
    result = dom.scan(scenario)
    assert _tag_title(result["dom"], element_id) == expected
    if not scenario.endswith("-zh") and scenario != S.CONTROL_ZH:
        assert not result["cjk"], "英文页「Brand · 名字」被当成漏翻：\n{}".format(_listing(result["cjk"]))


def _holders(html, text):
    """--dump-dom 里直接、只装着这段文字的元素的开标签。"""
    return [m.group(0)[:m.group(0).index(">") + 1] for m in re.finditer(
        r"<([a-z]+)\b[^>]*>{}</\1>".format(re.escape(text)), html)]


def _classes(tag):
    m = re.search(r'\bclass="([^"]*)"', tag)
    return m.group(1).split() if m else []


def _expanded(html, element_id):
    """--dump-dom 里这个元素的开标签上 aria-expanded="true"（属性先后不论）。"""
    tag = re.search(r'<[^>]*\bid="{}"[^>]*>'.format(re.escape(element_id)), html)
    return bool(tag) and 'aria-expanded="true"' in tag.group(0)


@needs_chrome
def test_scenario_clicks_took_effect(dom):
    """点击没点到的话，展开后才有的文字、确认框里的文字就没被扫到，而扫描照样是绿的。
    所以核对：记录与系统各行、最后点的那张模块卡片（卡片一次只开一张：点了 #engine-head 再点 #watch-head，前一张收起，原来两行都要展开）和输入说明确实展开了；磁盘勾了日志项再点删除、同看点了
    换链接，两处都真的弹出了确认框；换主播已经武装（量得到确认按钮）；每场回顾下面的商品清单四种样子都画出来了，各有自己那句。"""
    home = dom.scan("home-idle")["dom"]
    closed = [h for h in ("sc-head", "watch-head", "disk-head", "lang-head",
                          "input-help-btn") if not _expanded(home, h)]
    assert not closed, "home-idle 里这些行没展开：{}".format(closed)
    assert len(dom.scan("home-selfcheck-fail")["confirms"]) == 1, "磁盘删除的确认框没弹出"
    live = dom.scan("live-full")
    assert len(live["confirms"]) == 1, "同看换链接的确认框没弹出"
    confirm = live["measure"]["#switch-confirm"]
    assert confirm and confirm["width"] > 0, "换主播没有武装：{}".format(confirm)
    status = {"idle": "Partly created", "no_key": "No API key", "failed": "Couldn’t create list", "working": "Creating 1 of 4…"}
    assert set(status) == set(S.GOODS_KINDS)
    for kind, sentence in status.items():
        result = dom.scan("home-goods-" + kind)
        goods, got = result["dom"], result["measure"]
        assert _tag(goods, "goods-box") and not _hidden(goods, "goods-box"), "home-goods-{}：商品清单没露出来".format(kind)
        assert got["#goods-make"]["width"] > 0, "home-goods-{}：按钮没画出来".format(kind)
        assert html_lib.unescape(_inner(goods, "goods-status")) == sentence, "home-goods-{}：状态行的字不对".format(kind)
        height = got["#goods-status"]["height"]
        assert (height > 0) == bool(sentence), "home-goods-{}：状态行高 {}，有字才该占地方".format(kind, height)
    listed = dom.scan("home-goods-idle")["dom"]
    for said in ("la crema de luna", "35 pesos"):
        assert _holders(listed, said), "home-goods-idle 的清单里没有「{}」".format(said)


def _hidden(html, element_id):
    """--dump-dom 里这个元素的开标签带 hidden 类。"""
    tag = re.search(r'<[^>]*\bid="{}"[^>]*>'.format(re.escape(element_id)), html)
    return bool(tag) and "hidden" in _classes(tag.group(0))


# 首页输入框下面那一行（#asr-model-hint，2026-10-29 launch-2 A）的文字和按钮；大小来自 app/asr.py MODEL_SIZES_MB
ASR_HINT_TEXT = {"en": ("Not downloaded · 3.1 GB", "Download"),
                 "zh": ("未下载 · 3.1 GB", "下载")}


@needs_chrome
@pytest.mark.parametrize("name", S.ASR_FETCH_HOMES)
def test_home_says_the_speech_model_is_not_downloaded(dom, name):
    """新装机、语音模型还没下载：首页输入框下面那一行出现，句子和按钮都画出来了；自检那一行也带着「下载」。
    英文页的漏翻由 test_english_page_has_no_chinese_left 扫（home-asr-fetch 在 DESKTOP_EN 里）。"""
    result = dom.scan(name)
    html = result["dom"]
    lang = "zh" if name.endswith("-zh") else "en"
    sentence, label = ASR_HINT_TEXT[lang]
    assert not _hidden(html, "asr-model-hint"), "首页那一行没出现"
    assert _holders(html, sentence), "没画出「{}」".format(sentence)
    assert re.search(r'<button[^>]*\bid="asr-model-hint-btn"[^>]*>{}</button>'.format(re.escape(label)), html), \
        "首页按钮不是「{}」".format(label)
    assert "sc-action" in html, "自检「语音识别」一行没带「下载」"


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S.ASR_FETCH_HOMES)
def test_home_model_row_fits_on_one_line(dom, name):
    """这一行在 600px 的开始面板里一行放得下：句子不折行（一行 18px），整行不横向溢出，按钮在这一行里面。"""
    got = dom.scan(name)["measure"]
    row, text, btn = (got[sel] for sel in S.ASR_HINT_MEASURE)
    assert row and row["width"] > 0 and text and btn, "量不到：{} {} {}".format(row, text, btn)
    assert row["scrollWidth"] <= row["clientWidth"] + 1, "这一行横向溢出 {}".format(row)
    assert text["height"] < 30, "句子折成了两行 {}".format(text)
    assert btn["width"] > 0 and btn["right"] <= row["right"], "按钮没在这一行里 {} {}".format(btn, row)


@needs_chrome
def test_guard_scenario_clicks_took_effect(dom):
    """弹幕留意的场景：点击没点到的话，展开后才有的文字就没被扫到而扫描照样绿。弹幕留意卡片展开了；
    直播中状态行里的留意条出现、红条和琥珀和关注的人都画到弹幕栏里、「留意」页在正确的页签；熔断的场景有重新启用按钮。"""
    home = dom.scan("home-guard")["dom"]
    assert _expanded(home, "guard-head"), "设置行没展开"
    assert not _hidden(home, "guard-card") and not _hidden(home, "guard-key-row"), "选了 Claude 且没有密钥：密钥框该出现"
    live = dom.scan("live-guard")
    html = live["dom"]
    assert not _hidden(html, "guard-bar") and not _hidden(html, "comment-switch"), "状态行里的留意条或弹幕格的「弹幕 / 留意」切换没出现"
    assert not _hidden(html, "guard-drawer") and 'aria-selected="true"' in _tag(html, "comment-tab-review"), "「留意」页没展开"
    assert not _hidden(html, "guard-pane-recent") and _hidden(html, "guard-pane-marked")
    for cls in ("guard-alert", "guard-amber", "guard-marked"):
        assert cls in html, "弹幕栏里没有 {} 的行".format(cls)
    for name in ("Possible call to report or not buy", "Possible redirect (link)", "Short, no question mark",
                 "5 accounts in 20 s", "Model: agrees with rules"):
        assert name in html, "页面上没有「{}」".format(name)
    assert _inner(html, "guard-drawer-state") == "Rules only"
    marked = dom.scan("live-guard-marked")["dom"]
    assert _hidden(marked, "guard-pane-recent") and not _hidden(marked, "guard-pane-marked")
    assert "Added automatically · Possible call to report or not buy" in marked and "Added by you" in marked
    tripped = dom.scan("live-guard-tripped")["dom"]
    assert not _hidden(tripped, "guard-reenable") and "Turn Back On for This Session" in tripped
    assert "Speech recognition fell 14 sec behind" in tripped and "Review stopped this session" in tripped


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", ("live-guard", "live-guard-marked", "live-guard-tripped"))
def test_guard_panels_do_not_overflow(dom, name):
    """顶部条永远一行（放不下用省略号，不撑宽）；抽屉和弹幕列不出现横向滚动条。"""
    got = dom.scan(name)["measure"]
    problems = []
    for sel in (".guard-bar", ".guard-drawer", ".comment-list"):
        m = got.get(sel)
        if not m:
            problems.append("{} 量不到：{}".format(sel, m))
        elif m["scrollWidth"] > m["clientWidth"] + 1:
            problems.append("{} 横向溢出 {}".format(sel, m))
    assert not problems, "\n".join(problems)



@needs_chrome
def test_guard_review_page_fills_the_list_area_and_scrolls_inside(dom):
    """「留意」页（原来的顶部抽屉，现在叠在弹幕列表的位置上）：最近、关注名单、熔断三个场景里都正好铺满列表区
    （上下左右和 .cmt-list-wrap 一样），不比弹幕格高；滚的是列表区（.guard-pane），不是整个页；列表区在页里面。"""
    for name in ("live-guard", "live-guard-marked", "live-guard-tripped"):
        got = dom.scan(name)["measure"]
        drawer, pane, wrap = got[".guard-drawer"], got[".guard-pane:not(.hidden)"], got[".cmt-list-wrap"]
        assert _vis(drawer) and _vis(wrap), (name, drawer, wrap)
        assert abs(drawer["height"] - wrap["height"]) < 1 and abs(drawer["top"] - wrap["top"]) < 1, "{}：没有铺满列表区 {} / {}".format(name, drawer, wrap)
        assert drawer["scrollHeight"] <= drawer["clientHeight"] + 1, "{}：整页在滚，应该是列表区在滚 {}".format(name, drawer)
        assert pane["scrollHeight"] > pane["clientHeight"], "{}：场景里的内容应该多到要滚动 {}".format(name, pane)
        assert pane["bottom"] <= drawer["bottom"] + 1 and pane["top"] >= drawer["top"], "{}：列表区跑出了页 {}".format(name, pane)


@needs_chrome
@pytest.mark.parametrize("name", S.GUARD_ZH)
def test_guard_chinese_pages_are_chinese(dom, name):
    """中文对照页：同一批场景，界面是中文（不扫漏翻，只核对确实是中文的守卫界面），顺便出中文截图。"""
    result = dom.scan(name)
    html = result["dom"]
    assert '<html lang="zh-CN"' in html
    expect = {"home-guard-zh": ("弹幕留意", "仅提醒，不会删除弹幕或禁言观众。", "打开规则文件夹"),
              "live-guard-zh": ("疑似号召举报或不买", "短句，无问号", "模型：同意规则", "查看账号"),
              "live-guard-marked-zh": ("自动加入 · 疑似号召举报或不买", "手动加入"),
              "live-guard-tripped-zh": ("本场复核已停止", "语音识别延迟 14 秒。本场仅使用规则。", "本场重新启用")}[name]
    for text in expect:
        assert text in html, "{}：页面上没有「{}」".format(name, text)





@needs_chrome
@needs_mac
@pytest.mark.parametrize("base", S.HOME_BASES)
@pytest.mark.parametrize("size", S.SIZES, ids=SIZE_IDS)
def test_home_strip_and_caption_menu_fit_at_every_width(dom, base, size):
    """待机首页（第三步改过）：同样十档窗口、中英文；整页不横向溢出，状态条不溢出、各块不重叠，状态字不被截；首页状态条上没有手机、闪购两颗小格
    （模块卡片代替了，闪购助手装没装都一样），没有字号控件和「Aa」；「字幕译成」的下拉现在在收着的「字幕」卡片里：首页时它挪进展开区、
    卡片收着就看不见，但元素在、home-zh 的目标是四种以外的 id，下拉补了一项并选中，home-idle 没有补的那一项（卡片展开后下拉露出、点得到，
    归 test_home_tile_area_opens_right_under_its_own_row_at_full_width 管）。
    原来钉什么：状态条上露着「字幕译成」标签和下拉、home-flash 的闪购小格点得到。现在钉什么：它们换到卡片里，状态条上闪购小格不该出现。"""
    w, h = size
    name = "{}@{}x{}".format(base, w, h)
    result = dom.scan(name)
    got, doc = result["measure"], result["doc"]
    problems = []

    def need(ok, what):
        if not ok:
            problems.append(what)

    need((result["viewport"]["width"], result["viewport"]["height"]) == (w, h), "窗口不是 {}×{}：{}".format(w, h, result["viewport"]))
    need(doc["scrollWidth"] <= doc["clientWidth"], "整页横向溢出 {}".format(doc))
    strip, status, chips = got["#strip"], got[".strip-status"], got[".chips"]
    need(_vis(strip) and strip["scrollWidth"] <= strip["clientWidth"], "#strip 溢出 {}".format(strip))
    text = got["#status-text"]
    need(_vis(text) and text["textWidth"] <= text["innerWidth"] + 0.01, "状态字被省略号截了 {}".format(text))
    if w >= 600 and all(_vis(m) for m in (status, chips)):
        need(status["right"] <= chips["left"] + EDGE, "状态区压到了小格 {} / {}".format(status, chips))
    menu = got["#target-lang"]
    need(menu is not None and got[".ctl-text"] is not None, "「字幕译成」的标签和下拉元素在（收着的卡片里）")
    extra = got[S.TARGET_EXTRA_SELECTED]
    if base in ("home-zh", "home-flash-zh"):
        need(extra is not None, "当前目标 {} 不在四种里，下拉该补一项并选中它".format(S.HOME_ZH_TARGET))
    else:
        need(extra is None, "目标在四种之内，下拉不该有补出来的那一项 {}".format(extra))
    need(not _vis(got["#flash-btn"]) and not _vis(got["#share-btn"]), "首页状态条上不该有闪购、手机小格 {} {}".format(got["#flash-btn"], got["#share-btn"]))
    need(not _vis(got["#font-btn"]) and not _vis(got["#font-ctl"]), "首页不该有字号控件和「Aa」{} {}".format(got["#font-btn"], got["#font-ctl"]))
    assert not problems, "\n".join(problems)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", sorted(S.HINTS))
def test_the_caption_menu_hint_offers_the_switch_while_live(dom, name):
    """直播中、窗口模式默认 1000px：在「字幕译成」里选了另一种界面语言，下拉下面弹出就地提示，
    里面有切换界面的按钮（用户 2026-10-29：连接中、直播中也给）。提示在顶栏下面、整个在窗口里；按钮露全、
    在提示里面，字是那种语言的自称、lang 跟着它；顶栏照旧不溢出。"""
    result = dom.scan(name)
    got, html, vw = result["measure"], result["dom"], result["viewport"]["width"]
    problems = []

    def need(ok, what):
        if not ok:
            problems.append(what)

    need(vw == S.HINT_WIDTH, "窗口不是 {}px 宽：{}".format(S.HINT_WIDTH, result["viewport"]))
    hint, btn, bar = got["#target-hint"], got["#target-hint-switch"], got["#strip"]
    menu = got["#target-lang"]
    need(bar and bar["scrollWidth"] <= bar["clientWidth"], "#strip 溢出 {}".format(bar))
    need(hint and hint["width"] > 0, "提示没弹出来 {}".format(hint))
    need(btn and btn["width"] > 0, "直播中提示里该有切换按钮 {}".format(btn))
    if hint and hint["width"] > 0 and btn and btn["width"] > 0:
        need(hint["right"] <= vw and hint["right"] - hint["width"] >= 0, "提示出了窗口 {}".format(hint))
        need(bar and hint["top"] >= bar["bottom"] - 0.5, "提示该在状态条下面 {} / {}".format(hint, bar))
        need(menu and hint["top"] >= menu["bottom"] - 0.5, "提示该贴着下拉的下面 {} / {}".format(hint, menu))
        need(hint["bottom"] <= result["viewport"]["height"], "提示出了窗口底边 {}".format(hint))
        need(btn["right"] <= hint["right"] and btn["right"] - btn["width"] >= hint["right"] - hint["width"]
             and btn["bottom"] <= hint["bottom"], "按钮出了提示 {} / {}".format(btn, hint))
        need(btn["textWidth"] <= btn["innerWidth"] + 0.01, "按钮的字没露全 {}".format(btn))
    want_name, want_lang = ("中文", "zh-CN") if S.HINTS[name][2].startswith("zh") else ("English", "en")
    tag = re.search(r'<button[^>]*\bid="target-hint-switch"[^>]*>([^<]*)</button>', html)
    need(tag and tag.group(1) == want_name and 'lang="{}"'.format(want_lang) in tag.group(0),
         "按钮该写 {}（lang={}）：{}".format(want_name, want_lang, tag.group(0) if tag else None))
    assert not problems, "\n".join(problems)


def _pressed(html, element_id):
    """--dump-dom 里这个元素的开标签上 aria-pressed="true"（属性先后不论）。"""
    tag = re.search(r'<[^>]*\bid="{}"[^>]*>'.format(re.escape(element_id)), html)
    return bool(tag) and 'aria-pressed="true"' in tag.group(0)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("base", S.HOME_BASES)
@pytest.mark.parametrize("size", S.SIZES, ids=SIZE_IDS)
def test_home_language_switch_sits_in_the_title_area_corner(dom, base, size):
    """首页「中文 / English」两段切换（第三步起在状态条最右边，原来在开始面板标题区右上角）：露出来、在窗口里、点得到，两颗都露全，
    不压状态区和小格；按下的是本页的语言。「记录与系统 > 界面语言」那一行的名字和摘要都露全，摘要没被省略号截掉。
    原来钉什么：切换在图标右边、标题上面。现在钉什么：切换在状态条里、不压状态区和小格、窗口里点得到。"""
    name = "{}@{}x{}".format(base, *size)
    result = dom.scan(name)
    got, html, lang = result["measure"], result["dom"], dom.scenarios[name]["lang"]
    problems = []

    def need(ok, what):
        if not ok:
            problems.append(what)

    quick, strip, status, chips = got["#lang-quick"], got["#strip"], got[".strip-status"], got[".chips"]
    need(_vis(quick), "两段切换没露出来 {}".format(quick))
    if _vis(quick):
        need(quick["right"] <= result["viewport"]["width"] + EDGE and quick["left"] >= -EDGE, "两段切换出了窗口 {}".format(quick))
        need(strip and quick["top"] >= strip["top"] - 1 and quick["bottom"] <= strip["bottom"] + 1, "两段切换出了状态条 {} / {}".format(quick, strip))
        for other, label in ((status, "状态区"), (chips, "小格")):
            if _vis(other):
                ox = min(quick["right"], other["right"]) - max(quick["left"], other["left"])
                oy = min(quick["bottom"], other["bottom"]) - max(quick["top"], other["top"])
                need(not (ox > 1 and oy > 1), "两段切换压到了{} {} / {}".format(label, quick, other))
        for code in ("zh", "en"):
            btn = got["#lang-quick-" + code]
            need(_vis(btn) and btn["inView"] and btn["hit"] and btn["textWidth"] <= btn["innerWidth"] + 0.01,
                 "「{}」那颗没露全或点不到 {}".format(code, btn))
    need(_pressed(html, "lang-quick-" + lang) and not _pressed(html, "lang-quick-" + ("en" if lang == "zh" else "zh")),
         "按下的应该是本页的语言 {}".format(lang))
    name_, summary = got["#lang-head .set-name"], got["#lang-summary"]
    need(name_ and name_["width"] > 0 and name_["textWidth"] <= name_["innerWidth"] + 0.01, "行名没露全 {}".format(name_))
    need(summary and summary["textWidth"] <= summary["innerWidth"] + 0.01, "摘要被省略号截了 {}".format(summary))
    assert not problems, "\n".join(problems)


@needs_chrome
def test_flash_panel_keeps_the_helpers_chinese_text_in_the_data_area(dom):
    """闪购助手写的记录正文是中文（数据）：英文页上确实画出来了（浮层收到状态就画，不等打开），带 class i18n-data、
    不标 translate="no"（正文留给浏览器翻译），扫描不许把它算作漏翻。商品标题是名字，在 translate="no" 里。"""
    for name in ("live-flash", "home-flash"):
        result = dom.scan(name)
        html = result["dom"]
        assert S.FLASH_ZH_ALERT in html, "{}：记录正文没画到页面上".format(name)
        assert not [x for x in result["cjk"] if S.FLASH_ZH_ALERT in x["text"]], "{}：数据区里的中文被计入了".format(name)
        holders = _holders(html, S.FLASH_ZH_ALERT)
        assert holders and all("i18n-data" in _classes(t) and 'translate="no"' not in t for t in holders), holders
        titles = _holders(html, "Calm Gel Mask x4 (Fictional)")
        assert titles and all('translate="no"' in t for t in titles), titles


# 闪购浮层顶部那一排（S.FLASH_CTL_KINDS）：种类 -> (露出来的按钮, 能点的按钮)
# 闪购助手在运行（这些种类的状态都是连得上的）时「打开闪购助手」是标题行里的图标 open-icon，文字按钮 open 收起（设计第 5 条）
FLASH_CTL_BUTTONS = ("start", "stop", "resume", "open", "open-icon")
FLASH_CTL_EXPECT = {
    "idle": (("start", "open-icon"), ("start", "open-icon")),
    "armed": (("start", "open-icon"), ("start", "open-icon")),
    "running": (("stop", "open-icon"), ("stop", "open-icon")),
    "paused": (("stop", "resume", "open-icon"), ("stop", "resume", "open-icon")),
    "awaiting": (("stop", "open-icon"), ("open-icon",)),
    "old": (("open-icon",), ("open-icon",)),
    "starting": (("start", "open-icon"), ("open-icon",)),
    "skip": (("stop", "open-icon"), ("stop", "open-icon")),
    "rejected": (("start", "open-icon"), ("start", "open-icon")),
    "gated": (("stop", "open-icon"), ("stop", "open-icon")),
    "queued": (("start", "open-icon"), ("open-icon",)),
    "approve": (("stop", "open-icon"), ("stop", "open-icon")),
    # 闪购助手没在运行（连不上）：标题行图标收起，文字按钮「打开」是唯一入口
    "unreachable": (("open",), ("open",)),
}
# 各种类在页面上必须看得到的字（中文、英文），按元素 id 找；None 的元素要藏着。英文照 web/flash.js 里的写法
FLASH_CTL_TEXT = {
    "idle": {"flash-start": ("开始", "Start"), "flash-ctl-note": None,
             "flash-desc": None},
    "armed": {"flash-start": ("确认开始", "Confirm Start"),
              "flash-ctl-note": ("「自动发布」开启时，Giveaway 将同时开始（提醒）", "Giveaways also start if Auto-Publish is on (warning)")},
    "running": {"flash-stop": ("停止闪购", "Stop Flash Sale")},
    # 「闪购助手」那一行：状态词，后果写在名称下面
    "paused": {"flash-resume": ("继续", "Resume"),
               "flash-helper-value": ("已暂停", "Paused"),
               "flash-helper-sub": ("暂停期间不会自动续开", "No automatic renewals while paused")},
    "awaiting": {"flash-helper-value": ("待确认", "Confirmation needed"),
                 "flash-helper-sub": ("处理前不会自动续开", "No automatic renewals until handled"),
                 "flash-ctl-note": ("处理确认框后，才能从这里停止闪购。", "Stop is available here after the confirmation is handled.")},
    # 版本太旧：另起一行「控制功能　需要更新」（中间夹着只给读屏听的「（提醒）」），最底下那句不再写
    "old": {"flash-ctl-note": None, "flash-detail": ("控制功能（提醒）需要更新", "Controls (warning)Update required"), "flash-desc": None},
    # 胶囊也写「正在开始…」，不写「未开始」
    "starting": {"flash-start": ("正在开始…", "Starting…"), "flash-state": ("正在开始…", "Starting…"), "flash-ctl-note": None,
                 "flash-helper-value": ("正在开始…", "Starting…"),
                 "flash-detail": ("商品后台刷新中", "LIVE ManagerReloading…")},
    "skip": {"flash-helper-value": ("运行中", "Running"), "flash-detail": None},
    "rejected": {"flash-note": ("「开始」未执行（提醒）", "Start not carried out (warning)")},
    # 发布闸关着（把闸改回去时的样子；0.20.0 起出厂开着）：只有停止，最底下那句只说停止
    "gated": {"flash-stop": ("停止闪购", "Stop Flash Sale"), "flash-ctl-note": None,
              "flash-desc": ("此处仅支持停止", "Only Stop is available here")},
    # 停止收下了还在排队（stop_pending）：开始露着但不能点，胶囊和「闪购助手」那一行都不写「未开始」
    "queued": {"flash-start": ("开始", "Start"), "flash-state": ("正在停止…", "Stopping…"),
               "flash-ctl-note": ("「停止」排队中", "Stop queued"),
               "flash-helper-value": ("正在停止…", "Stopping…"), "flash-detail": None},
    # 有批准在等（2 件，用英文「多件」那一支）。截止句是按「现在 + 2 小时」造的，今天还是今晚看钟点，不钉整句
    # 待批准那一行在这一格最上面（#flash-approve），下面几行里不重复。中间夹着只给读屏听的「（提醒）」
    "approve": {"flash-approve": ("待批准（提醒）2 项", "Awaiting approval (warning)2 items"),
                "flash-detail": None},
    "unreachable": {"flash-helper-value": ("未运行", "Not running"), "flash-desc": None},
}
FLASH_SKIP_TEXT = (("不续开：1 号位", "Not renewed: slot 1"), ("不续开：即将置顶", "Not renewed: next to pin"),
                   ("不续开：无库存", "Not renewed: out of stock"),
                   ("不续开：已达续开上限", "Not renewed: renewal limit reached"), ("自动开始已关闭", "Auto-start off"),
                   ("暂不续开：序号未知", "Not renewed for now: position unknown"))


def _tag(html, element_id):
    m = re.search(r'<[^>]*\bid="{}"[^>]*>'.format(re.escape(element_id)), html)
    return m.group(0) if m else ""


def _inner(html, element_id):
    """--dump-dom 里这个元素里面的字（去掉标签）。只用在不嵌套同名标签的元素上（按钮、p）；标准的一行（div 套 div）取到
    的是第一排（名称、状态），到那一排的结束标签为止，详情不算。"""
    m = re.search(r'<([a-z]+)\b[^>]*\bid="{}"[^>]*>(.*?)</\1>'.format(re.escape(element_id)), html, re.S)
    return re.sub(r"<[^>]+>", "", m.group(2)) if m else None


def _flash_ctl_name(kind, lang):
    return "flash-ctl-" + kind + ("-zh" if lang == "zh" else "")


@needs_chrome
@pytest.mark.parametrize("lang", ("en", "zh"))
@pytest.mark.parametrize("kind", S.FLASH_CTL_KINDS)
def test_flash_panel_control_row_shows_what_the_state_says(dom, kind, lang):
    """闪购浮层顶部那一排在真浏览器里：浮层打开了（场景点了 #flash-btn），露出来、能点的按钮照 flash.js flashControlView 的规则，
    文案对（武装态「确认开始」和旁边 Giveaway 那句、过渡「正在开始…」、版本门槛、确认框、409 那一句、停止排队那句、
    最底下那句），开始后的过渡里顶栏按钮
    不变色，skip 的不续开原因和卡片序号画出来了、认不出的原因代码在 translate="no" 里、同一档按序号排。"""
    html = dom.scan(_flash_ctl_name(kind, lang))["dom"]
    problems = []

    def need(ok, what):
        if not ok:
            problems.append(what)

    need(not _hidden(html, "flash-panel"), "浮层没打开")
    want_shown, want_usable = FLASH_CTL_EXPECT[kind]
    for b in FLASH_CTL_BUTTONS:
        tag = _tag(html, "flash-" + b)
        need(tag, "找不到 #flash-{}".format(b))
        shown = "hidden" not in _classes(tag)
        usable = shown and not re.search(r"\sdisabled(=|\s|>)", tag)
        need(shown == (b in want_shown), "#flash-{} 应{}露出：{}".format(b, "" if b in want_shown else "不", tag))
        need(usable == (b in want_usable), "#flash-{} 应{}能点：{}".format(b, "" if b in want_usable else "不", tag))
    for element_id, texts in FLASH_CTL_TEXT[kind].items():
        if texts is None:
            need(_hidden(html, element_id) or not (_inner(html, element_id) or "").strip(),
                 "#{} 应该藏着：{}".format(element_id, _inner(html, element_id)))
            continue
        want = texts[0] if lang == "zh" else texts[1]
        need(not _hidden(html, element_id), "#{} 没露出".format(element_id))
        need(_inner(html, element_id) == want, "#{} 的字不对：{!r}，应为 {!r}".format(element_id, _inner(html, element_id), want))
    if kind == "approve":
        # 截止句单独放在 #flash-cutoff（待批准、闪购助手那一行后面，停止上面），不再混在 #flash-detail 里（设计第 5 条）
        cutoff, detail = _inner(html, "flash-cutoff") or "", _inner(html, "flash-detail") or ""
        marker = "截止时间" if lang == "zh" else "Cut-off time"
        need(cutoff.startswith(marker) and "hidden" not in _classes(_tag(html, "flash-cutoff")), "#flash-cutoff 里没有截止句（{}）：{!r}".format(marker, cutoff))
        need(marker not in detail, "#flash-detail 里不该再有截止句：{!r}".format(detail))
    if kind == "queued":
        need("attn" not in _classes(_tag(html, "flash-btn")), "停止在排队时顶栏按钮不该变色")
    if kind == "starting":
        need("attn" not in _classes(_tag(html, "flash-btn")), "开始后的过渡里顶栏按钮不该变色")
        need("warn" not in _classes(_tag(html, "flash-helper-lamp")), "开始后的过渡里「闪购助手」不该是黄灯")
    if kind == "skip":
        for zh, en in FLASH_SKIP_TEXT:
            need((zh if lang == "zh" else en) in html, "不续开原因没画出来：{}".format(zh if lang == "zh" else en))
        need(re.search(r'<span[^>]*translate="no"[^>]*>brand_new_reason</span>', html), "认不出的原因代码不在 translate=\"no\" 里")
        order = [m.group(1) for m in re.finditer(r'<span class="flash-pos">#(\d+)</span>', html)]
        need(order == ["1", "6", "2", "4", "5", "3", "9"], "卡片序号或排序不对：{}".format(order))
        need("attn" not in _classes(_tag(html, "flash-btn")), "标了不续开的已停止不算卡住，顶栏按钮不该变色")
    assert not problems, "\n".join(problems)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S.FLASH_CTL_SMALL)
def test_flash_open_text_button_fits_in_the_smallest_window(dom, name):
    """420×480：闪购助手没在运行时，文字按钮「打开」（唯一入口）露着、不被截、不出窗口的左右边、不撑出横向滚动；
    图标收起。（窄档整栏在字幕区下面滚，按钮不一定在第一屏里，所以不要求 inView。）"""
    result = dom.scan(name)
    got, view = result["measure"], result["viewport"]
    btn, icon, panel = got["#flash-open"], got["#flash-open-icon"], got["#flash-panel"]
    assert view["width"] == 420 and _vis(panel), (view, panel)
    assert _vis(btn) and not _vis(icon), "文字按钮该露着、图标收起 {} / {}".format(btn, icon)
    assert btn["scrollWidth"] <= btn["clientWidth"] + 1 and btn["textWidth"] <= btn["innerWidth"] + 0.01, "「打开」被截 {}".format(btn)
    assert btn["left"] >= -EDGE and btn["right"] <= view["width"] + EDGE and btn["right"] <= panel["right"] + EDGE, "按钮出了窗口或浮层 {} / {}".format(btn, panel)
    assert result["doc"]["scrollWidth"] <= result["doc"]["clientWidth"] + 1, "整页横向溢出 {}".format(result["doc"])


@needs_chrome
@needs_mac
@pytest.mark.parametrize("lang", ("en", "zh"))
@pytest.mark.parametrize("kind", S.FLASH_CTL_KINDS)
def test_flash_panel_control_row_fits_at_the_default_window(dom, kind, lang):
    """默认窗口 1000px：闪购浮层不出窗口、不横向溢出；顶部那一排（最宽的是英文的 Confirm Start；
    闪购助手没在运行时文字按钮 Open 是唯一入口，unreachable 种类量它）不溢出、按钮都在浮层里、露出来的排在同一行、字不被截；旁边那句、结果那句、闪购助手那一行、商品表不横向溢出。
    顶栏照 test_live_top_bar_fits 的下限（1000px 品牌标签不窄于 100px），一条都不放宽：点开浮层不该挤到顶栏。"""
    result = dom.scan(_flash_ctl_name(kind, lang))
    got, view = result["measure"], result["viewport"]
    problems = []

    def need(ok, what):
        if not ok:
            problems.append(what)

    need(view["width"] == S.FLASH_CTL_SIZE[0], "窗口不是 {}px 宽：{}".format(S.FLASH_CTL_SIZE[0], view))
    panel, row = got["#flash-panel"], got["#flash-ctl"]
    need(panel and panel["width"] > 0, "浮层没打开 {}".format(panel))
    need(panel and panel["right"] <= view["width"] + 0.5, "浮层出了窗口 {}".format(panel))
    need(panel and panel["bottom"] <= view["height"] + 0.5, "闪购那一格的内容区出了窗口底边 {}".format(panel))
    need(panel and panel["scrollWidth"] <= panel["clientWidth"] + 1, "浮层横向溢出 {}".format(panel))
    need(row and row["scrollWidth"] <= row["clientWidth"] + 1, "#flash-ctl 横向溢出 {}".format(row))
    buttons = {b: got["#flash-" + b] for b in FLASH_CTL_BUTTONS if got.get("#flash-" + b) and got["#flash-" + b]["width"] > 0}
    need(set(buttons) == set(FLASH_CTL_EXPECT[kind][0]), "露出来的按钮 {} 不对".format(sorted(buttons)))
    for b, m in buttons.items():
        need(b == "open-icon" or (row and m["right"] <= row["right"] + 0.5), "#flash-{} 出了这一排 {}".format(b, m))
        need(m["scrollWidth"] <= m["clientWidth"] + 1, "#flash-{} 的字被截 {}".format(b, m))
        need(m["inView"] and m["hit"], "#flash-{} 不在窗口里或被别的盖住（点不到）{}".format(b, m))
    # 开始、继续、打开排在「闪购助手」那一行行尾；「停止闪购」单独一排，在它下面
    rest = {b: m for b, m in buttons.items() if b not in ("stop", "open-icon")}
    need(len({round(m["top"]) for m in rest.values()}) <= 1, "这一排没排在同一行：{}".format({b: m["top"] for b, m in rest.items()}))
    name = got["#flash-helper-head > .ln-name"]
    if name and name["width"] > 0:        # 名称一行写得下，开始、继续和它同一行
        need(name["height"] < 30, "「闪购助手」名称折成了两行 {}".format(name))
        for b in ("start", "resume"):
            if b in buttons:
                need(buttons[b]["top"] < name["bottom"] and buttons[b]["bottom"] > name["top"],
                     "#flash-{} 掉到了名称下面 {}".format(b, (name["top"], name["bottom"], buttons[b]["top"])))
    if "stop" in buttons and rest:
        need(buttons["stop"]["top"] >= max(m["bottom"] for m in rest.values()) - 0.5, "「停止闪购」该单独一排、在别的按钮下面：{}".format(
            {b: (m["top"], m["bottom"]) for b, m in buttons.items()}))
    # 待确认时按钮下面那句只给读屏（看得见的在「闪购助手　待确认」的详情里）：整行是 .sr-only 的 1px，不量溢出，改核对它真的藏着；
    # 别的种类这一行不许带 sr-only，照旧量
    note_sr_only = "sr-only" in _classes(_tag(result["dom"], "flash-ctl-note-row"))
    need(note_sr_only == (kind == "awaiting"), "#flash-ctl-note-row {}只给读屏（sr-only）".format("不该" if note_sr_only else "应该"))
    for sel in ("#flash-ctl-note", "#flash-note", "#flash-helper-row", "#flash-products"):
        m = got.get(sel)
        if sel == "#flash-ctl-note" and kind == "awaiting":
            need(m and m["width"] <= 1, "{} 只给读屏，不该占地方 {}".format(sel, m))
            continue
        need(not m or m["width"] == 0 or m["scrollWidth"] <= m["clientWidth"] + 1, "{} 横向溢出 {}".format(sel, m))
    bar, text = got["#strip"], got["#status-text"]
    need(bar and bar["scrollWidth"] <= bar["clientWidth"], "#strip 溢出 {}".format(bar))
    need(text and text["textWidth"] <= text["innerWidth"] + 0.01, "状态字被省略号截了 {}".format(text))
    assert not problems, "\n".join(problems)


def _body_classes(html):
    """--dump-dom 里 <body> 开标签上的类（顺序不论）。"""
    tag = re.search(r"<body\b[^>]*>", html)
    return _classes(tag.group(0)) if tag else []


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S.PHONE_EN)
def test_phone_status_pill_stays_on_screen(dom, name):
    """390 宽：状态胶囊不出屏；#conn-text 可以比自己宽（有省略号），不断言。
    先核对视口真是 390：--window-size 在 macOS 的新无头模式里窄不过约 500px，拿 500 量的话
    这条断言永远是绿的（所以手机场景改走 DevTools 定视口）。"""
    result = dom.scan(name)
    assert result["viewport"]["width"] == S.PHONE[0], result["viewport"]
    pill = result["measure"][".status-pill"]
    assert pill and pill["right"] <= result["viewport"]["width"], (pill, result["viewport"])


@needs_chrome
def test_float_page_keeps_its_chinese_data_in_the_data_areas(dom):
    """浮窗场景故意放了中文昵称（名字，translate="no"）和中文的弹幕译文（正文，class i18n-data）：
    它们确实画到了页面上，英文页的扫描不许把它们算作漏翻。"""
    result = dom.scan("float-live")
    html = result["dom"]
    for text in ("小明", S.CAPTION_ZH):
        assert text in html, "浮窗场景里的中文数据没画到页面上：{}".format(text)
        assert not [x for x in result["cjk"] if text in x["text"]], "数据区里的中文被计入了：{}".format(text)
    for text, named in (("小明", True), (S.CAPTION_ZH, False)):
        for tag in _holders(html, text):
            assert ('translate="no"' in tag) == named and ("i18n-data" in _classes(tag)) != named, tag


def float_kept_comments(messages):
    """浮窗页最后留下的弹幕，照 web/float.js 的 floatReduce：同一个 id 原地换，新的接在后面，只留最后
    FLOAT_COMMENTS_MAX 条；换主播清空（换场之后回放里更早的弹幕要丢掉那一条没有照抄，场景里没有换场）。
    上限从 float.js 里读，改了这里跟着变。"""
    keep = int(re.search(r"var FLOAT_COMMENTS_MAX = (\d+);", (WEB_DIR / "float.js").read_text("utf-8")).group(1))
    kept = []
    for msg in messages:
        if msg["type"] == "session_break":
            kept = []
        elif msg["type"] == "comment":
            ids = [c["id"] for c in kept]
            if msg["id"] in ids:
                kept[ids.index(msg["id"])] = msg
            else:
                kept = (kept + [msg])[-keep:]
    return kept


@needs_chrome
def test_float_page_shows_what_the_scenario_says(dom):
    """核对页面真的画出了红 / 琥珀 / 关注的标记、琥珀行的理由和没译成的角标（扫描绿了也可能只是什么都没画）。

    琥珀的理由（「自述经历」这一行，guard.js 的 guard-note）浮窗照中控页弹幕栏一样显示：琥珀是「不确定」，
    没有这句，中控只看见一个「疑似指称假货或骗局」，分不出是攻击还是顾客在说自己的遭遇。只有一行小字。
    浮窗只留最近 5 条弹幕：场景里「短句，无问号」那条（g3）比它们都早，不在窗口里，也就不该出现
    （以前这里写的正是它，G10 一跑就红）。"""
    html = dom.scan("float-live")["dom"]
    for cls in ("guard-alert", "guard-amber", "guard-marked", "guard-note"):
        assert cls in html, "弹幕里没有 {} 的行".format(cls)
    for text in ("Possible redirect (link)", "Own experience", "Model: no attack found",
                 "Refused by API"):
        assert text in html, "页面上没有「{}」".format(text)
    assert "Short, no question mark" not in html, "比最近 5 条都早的弹幕还留在浮窗里"
    assert "guard-mark-btn" not in html, "浮窗只显示，不该有加入关注名单的按钮"


@needs_chrome
@needs_mac
def test_float_page_fits_its_window(dom):
    """460×330 的默认窗口：不横向溢出，弹幕列表不超出窗口底边（放不下时被裁掉的是最旧的）。"""
    result = dom.scan("float-live")
    got, view = result["measure"], result["viewport"]
    problems = []
    for sel in (".f-root", "#f-caption", "#f-comments"):
        m = got.get(sel)
        if not m:
            problems.append("{} 量不到：{}".format(sel, m))
        elif m["scrollWidth"] > m["clientWidth"] + 1:
            problems.append("{} 横向溢出 {}".format(sel, m))
    comments = got.get("#f-comments")
    if comments and comments["bottom"] > view["height"] + 1:
        problems.append("弹幕列表超出窗口底边 {} > {}".format(comments["bottom"], view["height"]))
    assert not problems, "\n".join(problems)


# ---- 新界面的版面（状态条、字幕区、状态行、停靠栏、整列面板） --------------------------------------
# 每条规则对着页面扫描量出来的几何量断言（tests/i18n_dom/scan.js 的 measure / marks）。阈值写在各条断言旁边。

CHIP_NAMES = {"en": {"alert": "Alerts", "flash": "Flash", "share": "Phone", "float": "Float"},
              "zh": {"alert": "报警", "flash": "闪购", "share": "手机", "float": "浮窗"}}
EDGE = 0.5


def _vis(m):
    return bool(m) and m["width"] > 0 and m["height"] > 0


def _suffix(w, h, lang):
    return "@{}x{}".format(w, h) + ("-zh" if lang == "zh" else "")


HANDLE_FLOOR = 120                  # 主播名露出的下限（px）：v1-decisions §1
HANDLE_FLOOR_600_859 = 72           # 600–859 这一档的下限：设计 HANDOFF「600–859: … handle floor 72px」
BRAND_MIN = 68                      # 状态条里的品牌放得下才露出来的下限（px）：style.css .active-brand-tag 的 flex-basis（左边线 + 10px 内边距 + 约 4 个字符）
STAGE_BRAND_FLOOR = 64              # 字幕区标题行里品牌的下限（px）：style.css .stage-brand 的 min-width
LIVE_WORD = {"en": r"Live\b", "zh": r"直播中"}


def strip_problems(result, w, h, worst, lang):
    """状态条一整套：不溢出、不重叠、点得到、字不被截、各档小格的样子、品牌在哪、余量。交回问题清单。"""
    got, view, doc = result["measure"], result["viewport"], result["doc"]
    problems = []

    def need(ok, what):
        if not ok:
            problems.append(what)

    need((view["width"], view["height"]) == (w, h), "窗口不是 {}×{}：{}".format(w, h, view))
    need(doc["scrollWidth"] <= doc["clientWidth"], "整页横向溢出 {}".format(doc))
    strip = got["#strip"]
    need(_vis(strip) and abs(strip["height"] - (88 if w < 600 else 52)) < EDGE, "状态条高度不对（<600 两行 88，其余 52）{}".format(strip))
    need(strip and strip["scrollWidth"] <= strip["clientWidth"], "#strip 溢出 {}".format(strip))
    status, chips, actions = got[".strip-status"], got[".chips"], got[".strip-actions"]
    for what, m in (("状态区", status), ("小格", chips), ("换主播和停止", actions)):
        need(_vis(m) and m["left"] >= -EDGE and m["right"] <= w + EDGE, "{}出了窗口 {}".format(what, m))
    if all(_vis(m) for m in (status, chips, actions)):
        if w >= 600:           # 一行：左边状态、中间小格、右边两颗，彼此不重叠
            need(status["right"] <= chips["left"] + EDGE, "状态区压到了小格 {} / {}".format(status, chips))
            pill = got[".status-pill"]
            if _vis(pill):      # ≥1200 状态胶囊 flex-shrink: 0，内容可以溢出 .strip-status 的盒子：胶囊本身的右边也不许压到小格
                need(pill["right"] <= chips["left"] + EDGE, "状态胶囊压到了小格 {} / {}".format(pill, chips))
            need(chips["right"] <= actions["left"] + EDGE, "小格压到了换主播和停止 {} / {}".format(chips, actions))
            slack = chips["left"] - status["right"] - 8          # 状态区和小格之间除掉固定间距 8 以后剩的
            need(slack >= -EDGE, "状态区和小格挤在一起了（余量 {:.1f}）".format(slack))
            if w == 1000:    # 默认窗口（最坏数据也一样）：状态条还剩 40px 以上
                need(slack >= 40, "1000 宽时状态条只剩 {:.1f}px，应 ≥40".format(slack))
        else:                  # <600 两行：状态一行；小格和停止一行
            need(status["bottom"] <= chips["top"] + EDGE and status["bottom"] <= actions["top"] + EDGE, "两行没分开 {} / {} / {}".format(status, chips, actions))
            need(chips["right"] <= actions["left"] + EDGE, "小格压到了换主播和停止 {} / {}".format(chips, actions))
    # 状态词和主播名：只有主播名可以被省略号截（完整的在 title 和字幕区标题行里），但状态字不许被截；
    # 主播名露出来的宽度不少于下限（名字本来就比它短的话要全露）：600–859 是 72px（设计 HANDOFF「600–859: … handle floor 72px」），
    # 其余档（<600 状态一行独占、≥860）仍是 120px（v1-decisions §1 的通用数）；平常数据在 ≥860 时一个像素也不许截
    text = got["#status-text"]
    name = got["#status-text [translate=no]"]
    need(_vis(text) and _vis(name), "状态词或主播名没露出 {} / {}".format(text, name))
    floor = HANDLE_FLOOR_600_859 if 600 <= w < 860 else HANDLE_FLOOR
    if _vis(text) and _vis(name):
        cut = text["textWidth"] > text["innerWidth"] + 0.01
        need(name["width"] >= min(name["textWidth"], floor) - EDGE, "主播名露出的宽度 {:.1f}px 不到 {}px（或没露全）{}".format(name["width"], floor, name))
        # 直播中的状态词（「直播中 / Live」）每一档都要写出来、字号不是 0：状态不只靠灯的颜色说（600–719 一度把它收成字号 0，扫描没发现）
        need(re.match(LIVE_WORD[lang], text["text"]) and text["fontSize"] >= 10, "直播中的状态词没写出来或字号太小 {}".format(text))
        if cut and not worst and w >= 860:
            need(False, "平常数据在 ≥860 时状态字被省略号截了 {}".format(text))
    # 已播时长在状态词后面，不压别的
    elapsed = got["#status-text .elapsed"]
    need(_vis(elapsed) and re.search(r"\d\d:\d\d:\d\d", elapsed["text"]), "已播时长没有露出 {}".format(elapsed))
    if worst and elapsed:
        need(re.match(r"·\s*(3[89]|4[0-7]):", elapsed["text"]), "最坏数据的已播时长该是两位数小时（38–47：场景造的是 38 小时，扫描跑得久会往上走，48 起页面不显示） {}".format(elapsed["text"]))
    # 品牌：≥1200 在状态条——放得下约 4 个字符（68px）就露出来、和右边的小格至少隔 8px，放不下就整个不显示（折到第二行被裁掉）；
    # 更窄时写在字幕区标题行（设计 12-17 第 13 条；以前缩到 48px 为止，最坏数据 1200 宽只剩「Lu…」压到报警那一格上）
    tag, stage_brand, slot = got["#active-brand-tag"], got["#stage-brand"], got[".brand-slot"]
    if w >= 1200:
        need(_vis(slot) and _vis(tag), "状态条里的品牌槽或品牌没有盒子 {} / {}".format(slot, tag))
        if _vis(slot) and _vis(tag):
            shown = tag["top"] < slot["bottom"] - EDGE          # 折到第二行的被裁掉
            need(shown == (slot["width"] >= BRAND_MIN - EDGE), "品牌该{}显示：槽宽 {:.1f}px（{}px 以上才放）{} / {}".format(
                "" if slot["width"] >= BRAND_MIN - EDGE else "不", slot["width"], BRAND_MIN, slot, tag))
            if not worst:       # 平常数据（品牌名短）：1200 以上状态条一定放得下，品牌必须露着（只有最坏数据的最长品牌名才可能挤到不显示）
                need(shown and tag["width"] >= BRAND_MIN - EDGE and tag["opacity"] >= 0.99 and tag["visibility"] == "visible",
                     "平常数据在 ≥1200 时品牌该露出来、不窄于 {}px、不透明也不是 visibility:hidden：槽宽 {:.1f}px {} / {}".format(BRAND_MIN, slot["width"], slot, tag))
            if shown:
                need(tag["width"] >= BRAND_MIN - EDGE, "露出来的品牌窄于 {}px {}".format(BRAND_MIN, tag))
                need(chips["left"] - tag["right"] >= 8 - EDGE, "品牌和右边的小格只隔了 {:.1f}px，该 ≥8 {} / {}".format(chips["left"] - tag["right"], tag, chips))
        need(not _vis(stage_brand), "≥1200 时品牌只在状态条，字幕区标题行不该再写 {}".format(stage_brand))
    else:
        need(not _vis(tag), "<1200 时状态条里不该有品牌 {}".format(tag))
        need(_vis(stage_brand), "<1200 时品牌该写在字幕区标题行 {}".format(stage_brand))
        # 字幕区标题行里的品牌：再挤也留 64px（style.css .stage-brand min-width；名字本来就比它短的话全露）。
        # 以前品牌在顶栏时的下限是 1000 档 ≥100、1101–1199 档 ≥120；现在同一行还要写全主播名，取 64
        if _vis(stage_brand):
            need(stage_brand["width"] >= min(stage_brand["scrollWidth"], STAGE_BRAND_FLOOR) - EDGE,
                 "字幕区标题行里的品牌被挤到 {:.1f}px，不到 {}px {}".format(stage_brand["width"], STAGE_BRAND_FLOOR, stage_brand))
    # 换主播：≥960 带字，更窄只剩图标；停止的字一直在
    sw_lbl, sw_icon = got["#switch-btn .lbl"], got["#switch-btn .i"]
    need((_vis(sw_lbl)) == (w >= 960), "换主播的字应{}露出 {}".format("" if w >= 960 else "不", sw_lbl))
    need(_vis(sw_icon) == (w < 960), "换主播的图标应{}露出 {}".format("" if w < 960 else "不", sw_icon))
    for sel in ("#switch-btn", "#stop-btn"):
        m = got[sel]
        need(_vis(m) and m["inView"] and m["hit"], "{} 在窗口里、点得到（不被盖住）{}".format(sel, m))
    stop_lbl = got["#stop-btn .lbl"]
    need(_vis(stop_lbl) and stop_lbl["textWidth"] <= stop_lbl["innerWidth"] + 0.01, "停止的字被截 {}".format(stop_lbl))
    # 小格四颗：在窗口里、点得到、彼此不重叠；各档露什么（≥1200 简称+灯+字；860–1199 简称+灯+数字；<860 图标+灯）
    shown = []
    for chip in S.CHIPS:
        btn = got["#{}-btn".format(chip)]
        need(_vis(btn), "小格 {} 没露出 {}".format(chip, btn))
        if not _vis(btn):
            continue
        shown.append(btn)
        need(btn["inView"] and btn["hit"], "小格 {} 在窗口里、点得到 {}".format(chip, btn))
        name_m, lamp, icon = got["#{}-btn .chip-name".format(chip)], got["#{}-btn .lamp".format(chip)], got["#{}-btn .i".format(chip)]
        state_m = got[S.CHIP_STATE[chip]]
        n_m = got[S.CHIP_N[chip]] if S.CHIP_N[chip] else None
        need(_vis(lamp), "小格 {} 的灯在每一档都要有 {}".format(chip, lamp))
        if w >= 860:
            need(_vis(name_m) and name_m["text"] == CHIP_NAMES[lang][chip], "小格 {} 的简称应是「{}」{}".format(chip, CHIP_NAMES[lang][chip], name_m))
            need(not _vis(icon), "≥860 小格 {} 不画图标 {}".format(chip, icon))
        else:
            need(not _vis(name_m) and _vis(icon), "<860 小格 {} 只有图标和灯 {} / {}".format(chip, name_m, icon))
        need(_vis(state_m) == (w >= 1200), "小格 {} 的状态字应{}露出 {}".format(chip, "" if w >= 1200 else "不", state_m))
        if n_m is not None and n_m["text"]:
            need(_vis(n_m) == (860 <= w < 1200), "小格 {} 的数字应{}露出 {}".format(chip, "" if 860 <= w < 1200 else "不", n_m))
        for m in (state_m, n_m, name_m):
            if _vis(m):
                need(m["textWidth"] <= m["innerWidth"] + 0.01 and m["right"] <= btn["right"] + EDGE, "小格 {} 里的字被截或出了小格 {}".format(chip, m))
    shown.sort(key=lambda m: (m["top"] // 20, m["left"]))
    for a, b in zip(shown, shown[1:]):
        if abs(a["top"] - b["top"]) < 20:
            need(a["right"] <= b["left"] + EDGE, "两颗小格重叠 {} / {}".format(a, b))
    return problems


@needs_chrome
@needs_mac
@pytest.mark.parametrize("family", S_LAYOUT.FAMILIES)
@pytest.mark.parametrize("lang", ("en", "zh"))
@pytest.mark.parametrize("size", STRIP_SIZES, ids=STRIP_SIZE_IDS)
def test_strip_fits_at_every_width(dom, family, lang, size):
    """状态条（取代旧顶栏的宽度规则）：每个断点两侧各一档（599/600、859/860、959/960、1199/1200）加默认 1200×800、
    1000×760 和最小 420×480，中英文都量，平常数据和最坏数据（24 字符账号、两位数人数和条数、最长品牌名、报警和闪购都要处理、
    已播两位数小时）各一份。不溢出、不重叠、停止和换主播点得到、状态字不被截（只许主播名被截，露出 ≥120px；平常数据 ≥860 时一点不许截）、
    1000 宽余量 ≥40px、各档小格的样子、品牌在哪。"""
    w, h = size
    result = dom.scan("{}{}".format(family, _suffix(w, h, lang)))
    problems = strip_problems(result, w, h, family == "strip-worst", lang)
    assert not problems, "\n".join(problems)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.strip_fail_names())
def test_strip_fits_when_phone_viewing_could_not_turn_on(dom, name):
    """手机同看没开成：1200 宽、最坏数据，小格写「无法开启 / Couldn’t turn on」（最长的状态字）、红灯，状态条照样不挤、不截字。
    放不下的话照定稿改成只画红灯、字留给读屏，不许放宽这里的规则。"""
    result, lang = dom.scan(name), "zh" if name.endswith("-zh") else "en"
    got = result["measure"]
    problems = strip_problems(result, *S_LAYOUT.SHARE_BAD_SIZE, True, lang)
    if got[S.CHIP_STATE["share"]]["text"] != SHARE_BAD_TEXT["fail"][lang]:
        problems.append("手机小格没写没开成 {}".format(got[S.CHIP_STATE["share"]]))
    if "fail" not in got["#share-btn"]["cls"].split():
        problems.append("手机小格不是红的 {}".format(got["#share-btn"]))
    assert not problems, "\n".join(problems)


@needs_chrome
@pytest.mark.parametrize("lang", ("en", "zh"))
def test_the_worst_data_scenario_really_is_the_worst_data(dom, lang):
    """最坏数据的场景真的带着那些数：24 个字符的账号、12 人在看、11 条报警、已停止 14、浮窗开着、最长品牌名、
    已播 38 小时以上、目标语言补了一项（下拉最宽）。场景没造对的话上面的宽度断言就是在量平常数据。"""
    result = dom.scan("strip-worst@1200x800" + ("-zh" if lang == "zh" else ""))
    got = result["measure"]
    handle = got["#status-text [translate=no]"]
    assert handle and handle["text"] == "@" + S.WORST_HANDLE and len(S.WORST_HANDLE) == 24, handle
    assert "12" in got[S.CHIP_STATE["share"]]["text"] and "12" in got[S.CHIP_N["share"]]["text"], got["#share-btn"]
    assert "11" in got["#alert-btn"]["text"], got["#alert-btn"]
    assert "14" in got[S.CHIP_STATE["flash"]]["text"], got[S.CHIP_STATE["flash"]]
    assert got[S.CHIP_STATE["float"]]["text"] in ("On", "已开启"), got[S.CHIP_STATE["float"]]
    assert got["#active-brand-tag"]["text"].startswith(S.WORST_BRAND[lang][:20]), got["#active-brand-tag"]
    assert got[S.TARGET_EXTRA_SELECTED] is not None, "目标语言该补了一项"
    assert re.match(r"·\s*(3[89]|4[0-7]):", got["#status-text .elapsed"]["text"]), got["#status-text .elapsed"]


@needs_chrome
@needs_mac
@pytest.mark.parametrize("family", S_LAYOUT.FAMILIES)
@pytest.mark.parametrize("lang", ("en", "zh"))
@pytest.mark.parametrize("size", STRIP_SIZES, ids=STRIP_SIZE_IDS)
def test_stage_head_fits_at_every_width(dom, family, lang, size):
    """字幕区标题行：不横向溢出；「字幕译成」的下拉、字号滑块在窗口里、点得到；「Aa」一直不露（新标题行放得下，滑块一直在）；
    主播名完整写在这里（等宽、不被省略号截）；最坏数据里下拉补了一项（最宽的样子）。"""
    w, h = size
    got = dom.scan("{}{}".format(family, _suffix(w, h, lang)))["measure"]
    head, lang_menu, slider, aa = got[".stage-head"], got["#target-lang"], got["#font-ctl"], got["#font-btn"]
    problems = []

    def need(ok, what):
        if not ok:
            problems.append(what)

    need(_vis(head) and head["scrollWidth"] <= head["clientWidth"], ".stage-head 溢出 {}".format(head))
    for what, m in (("字幕译成的下拉", lang_menu), ("字号滑块", slider)):
        need(_vis(m) and m["inView"] and m["hit"], "{}在窗口里、点得到 {}".format(what, m))
    need(not _vis(aa), "「Aa」不该露出 {}".format(aa))
    handle = got["#stage-handle"]
    need(_vis(handle) and handle["textWidth"] <= handle["innerWidth"] + 0.01, "字幕区标题行里的主播名被截 {}".format(handle))
    if family == "strip-worst":
        need(lang_menu and lang_menu["width"] >= 140, "最坏数据下拉该是最宽的样子（≥140px）{}".format(lang_menu))
    assert not problems, "\n".join(problems)


# ---- 当前字幕（最怕 1：字幕不跟、当前字幕被推出视线、往上翻被拽回） --------------------------------

def _mark(result, name):
    return next(m for m in result["marks"] if m["name"] == name)


def _last_row(one):
    """#live-bar 里最后一行：角标行，没有就原文，再没有就大字。"""
    for sel in ("#live-meta", "#live-original", "#live-translated"):
        m = one.get(sel)
        if _vis(m):
            return sel, m
    return None, None


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", [n for n in S_LAYOUT.bar_names()])
def test_the_current_caption_stays_inside_the_stage(dom, name):
    """短句、超长句、译文晚到（先放原文：大字灰、小字「翻译中…」）、状态行展开、字号最大：#live-bar 最后一行（原文和角标行）
    的底边 ≤ 字幕区 #stage 的底边，也在窗口里，而且没被 #live-bar、取景框自己的下沿裁掉。1000×760、1200×800、720×760、420×480。"""
    result = dom.scan(name)
    vh = result["viewport"]["height"]
    problems = []
    seen = {}
    for mark in result["marks"]:
        one = mark["one"]
        stage, frame, bar = one["#stage"], one["#live-frame"], one["#live-bar"]
        sel, row = _last_row(one)
        seen[mark["name"]] = one
        if not (_vis(stage) and _vis(frame) and _vis(bar) and row):
            problems.append("{}：量不到 {} {} {} {}".format(mark["name"], stage, frame, bar, row))
            continue
        where = "{}：{} {}".format(mark["name"], sel, row)
        if not row["bottom"] <= stage["bottom"] + EDGE:
            problems.append("{} 底边超出字幕区 {}".format(where, stage["bottom"]))
        if not row["bottom"] <= vh + EDGE:
            problems.append("{} 底边超出窗口 {}".format(where, vh))
        if not row["bottom"] <= bar["bottom"] + EDGE and bar["bottom"] > 0:
            problems.append("{} 底边超出 #live-bar（{}）".format(where, bar["bottom"]))
        if not (frame["bottom"] <= stage["bottom"] + EDGE and bar["bottom"] <= frame["bottom"] + EDGE):
            problems.append("{}：取景框或 #live-bar 超出字幕区 {} {} {}".format(mark["name"], stage["bottom"], frame["bottom"], bar["bottom"]))
        if not row["bottom"] >= stage["top"]:
            problems.append("{} 整行都在字幕区上面（句尾被推出视线）".format(where))
    names = [m["name"] for m in result["marks"]]
    assert names == ["replay", "short", "long", "late-original", "late-done", "cond-open", "font-max", "font-max-long"], names
    # 场景真的到过这几种状态（不然上面都是在量别的）
    assert seen["short"]["#live-translated"]["text"].startswith("Ok, gracias")
    assert seen["long"]["#live-translated"]["text"].startswith("I'll tell you")
    assert "pending" in seen["late-original"]["#live-translated"]["cls"] and seen["late-original"]["#live-translated"]["text"].startswith("Les cuento")
    assert "pending" not in seen["late-done"]["#live-translated"]["cls"]
    assert seen["cond-open"]["#conditions"]["height"] > seen["long"]["#conditions"]["height"], "状态行没有展开"
    assert seen["font-max-long"]["#live-translated"]["height"] > seen["cond-open"]["#live-translated"]["height"], "字号没有调到最大"
    assert not problems, "\n".join(problems)


FADE = 24                                               # 渐隐的高度（px）：style.css .live-bar、直播画面 .history
_CLEAR, _INK = r"(?:transparent|rgba\(0, 0, 0, 0\))", r"(?:#000|black|rgb\(0, 0, 0\))"
BAR_FADE = re.compile(r"^linear-gradient\((?:to bottom, )?{0}, {1} 24px\)$".format(_CLEAR, _INK))
HISTORY_FADE = re.compile(r"^linear-gradient\((?:to bottom, )?{0}, {1} 24px, {1} calc\(100% - 24px\), {0}\)$".format(_CLEAR, _INK))


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.fade_names())
def test_the_current_caption_fades_at_the_top_and_short_lines_stay_clear_of_it(dom, name):
    """设计第 17 条：#live-bar 顶上 24px 渐隐（mask-image）。短句、两行的句子（大字两行、原文一行）、字号最大的短句：第一行大字的顶边
    离 #live-bar 顶边 ≥24px，碰不到渐隐；超长句（含字号最大）大字在条内往上滚，取景框的抬头（时间 · 语言那一行）整个在条子上面，
    被淡掉的那一截在抬头下面，抬头后面不出现字。历史 #history 上下两头都是 24px 静态渐隐；在底下跟着最新时，最新一条的字
    碰不到底边那 24px。1200×800、1000×760、720×760、420×480。
    已知并接受（设计查后第 9 条）：大字两行 + 原文两行的句子，第一行大字进渐隐带约 8px（离条子顶约 16px），量过对字影响极小，
    不改样式。为防止比这更糟，另钉一条下限：放得下（条子不滚）的多行句，第一行行框顶离条子顶 ≥14px（条子上内边距）。"""
    result = dom.scan(name)
    marks = {m["name"]: m for m in result["marks"]}
    assert list(marks) == ["short", "two", "multi", "long", "font-max-short", "font-max-long"], list(marks)
    problems = []
    for key, mk in marks.items():
        one = mk["one"]
        bar, big, head, hist = one["#live-bar"], one["#live-translated"], one[".frame-head"], one["#history"]
        if not (_vis(bar) and _vis(big) and _vis(head)):
            problems.append("{}：量不到 {} {} {}".format(key, bar, big, head))
            continue
        if not BAR_FADE.match(bar["mask"]):
            problems.append("{}：#live-bar 顶上没有 24px 渐隐（mask-image 是 {}）".format(key, bar["mask"]))
        if not HISTORY_FADE.match(hist["mask"]):
            problems.append("{}：历史上下两头不是 24px 渐隐（mask-image 是 {}）".format(key, hist["mask"]))
        if key in ("two", "multi") and bar["scrollHeight"] <= bar["clientHeight"] + 1 and big["top"] - bar["top"] < 14 - EDGE:
            problems.append("{}：放得下的多行句第一行行框顶离条子顶只有 {:.1f}px（下限 14px）".format(key, big["top"] - bar["top"]))
        if key in ("short", "two", "font-max-short"):
            if big["top"] - bar["top"] < FADE - EDGE:
                problems.append("{}：第一行大字顶边离条子顶边只有 {:.1f}px，被渐隐淡掉了".format(key, big["top"] - bar["top"]))
        elif key != "multi":
            if not bar["scrollHeight"] > bar["clientHeight"] + 1 or not big["top"] < bar["top"]:
                problems.append("{}：长句没有在条内往上滚（场景没到）{} / {}".format(key, bar, big))
            if head["bottom"] > bar["top"] + EDGE:
                problems.append("{}：抬头那一行压进了条子（大字会滚到它后面）抬头 {} / 条子 {}".format(key, head, bar))
        # 在底下跟着最新（历史够高时）：最新一条的字（时间、译文、原文）离历史底边 ≥24px，不被底边的渐隐碰到
        if hist["clientHeight"] >= 100 and hist["scrollHeight"] - hist["clientHeight"] - hist["scrollTop"] <= 2:
            texts = [m["bottom"] for m in mk["all"]["#history .cap > *"] if _vis(m) and m["bottom"] <= hist["bottom"] + EDGE]
            if not texts:
                problems.append("{}：历史里量不到字".format(key))
            elif hist["bottom"] - max(texts) < FADE - EDGE:
                problems.append("{}：在底下时最新一条的字离历史底边只有 {:.1f}px，被底边的渐隐淡掉了".format(key, hist["bottom"] - max(texts)))
    # 场景真的到过这几种状态：两行的句子是两行大字、一行原文；字号真的调到了最大
    two = marks["two"]["one"]
    lines = two["#live-translated"]["height"] / (two["#live-translated"]["fontSize"] * 1.35)
    assert 1.5 < lines < 2.5, "两行的句子没折成两行大字（{:.2f} 行）".format(lines)
    assert two["#live-original"]["height"] < two["#live-original"]["fontSize"] * 1.4 * 1.5, "两行的句子原文该是一行 {}".format(two["#live-original"])
    multi = marks["multi"]["one"]["#live-translated"]
    assert multi["height"] / (multi["fontSize"] * 1.35) > 1.5, "多行的句子没折成多行大字 {}".format(multi)
    assert marks["font-max-short"]["one"]["#live-translated"]["fontSize"] == 60, "字号没有调到最大"
    assert not problems, "\n".join(problems)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", [n for n in S_LAYOUT.scroll_names()])
def test_scrolling_back_in_history_is_not_pulled_down_and_following_still_follows(dom, name):
    """在底下时来新句照样跟（离底 ≤2px）；往上翻到顶的同一刻来一句、之后再来两句，都不被拽回（scrollTop 不动）、「回到最新」露出来，
    页面确实长高了（新句真的进来了）。"""
    result = dom.scan(name)
    one = lambda n: _mark(result, n)["one"]               # noqa: E731
    hist = lambda n: one(n)["#history"]                    # noqa: E731
    dist = lambda m: m["scrollHeight"] - m["clientHeight"] - m["scrollTop"]      # noqa: E731
    assert hist("follow-before")["scrollHeight"] > hist("follow-before")["clientHeight"] + 100, "历史不够长，没有翻页可言"
    assert dist(hist("follow-before")) <= 2 and dist(hist("follow-after")) <= 2, (hist("follow-before"), hist("follow-after"))
    assert hist("up-before")["scrollTop"] <= 1, hist("up-before")
    assert hist("up-after")["scrollTop"] <= 1 and hist("up-after2")["scrollTop"] <= 1, "往上翻着看时被拽回了底部"
    assert hist("up-after2")["scrollHeight"] > hist("up-before")["scrollHeight"], "新句没有进来"
    assert _vis(one("up-after2")["#jump-latest"]), "往上翻着时「回到最新」该露出来"
    assert not _vis(one("follow-after")["#jump-latest"]), "在底下跟着时不该有「回到最新」"


# ---- 状态行（最怕 5：一条、多条、展开、容器能滚、收起和每条的 × 点得到） ---------------------------

def _heads(m):
    return [x for x in m if x["height"] > 0]


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", [n for n in S_LAYOUT.cond_names() if n.startswith("cond-many")])
def test_conditions_open_close_and_scroll(dom, name):
    """多条提示：收着只露第一条、右边「另有 N 条」；展开后各条互不重叠、容器最高四成窗口、超过时能滚到最后一条；
    「另有 N 条」和每条的 ×（滚到看得见以后）点得到；再点一下收回只剩一条。"""
    result = dom.scan(name)
    vh = result["viewport"]["height"]
    problems = []
    collapsed, opened, bottom, again = (_mark(result, n) for n in ("collapsed", "open", "open-bottom", "closed-again"))
    heads = _heads(collapsed["all"][".cond-head"])
    if len(heads) != 1:
        problems.append("收着时应只露第一条，实际 {} 条".format(len(heads)))
    toggle = collapsed["one"]["#cond-toggle"]
    if not (_vis(toggle) and re.search(r"\d", toggle["text"])):
        problems.append("收着时右边该有「另有 N 条」{}".format(toggle))
    # 精确命中：新来的一条立刻在状态行出一条红的，排在别的前面；行内「标为已读」点得到。<860 变体汇总成一条「N 条新报警」
    lines = _heads(opened["all"][".alert-line"])
    if len(lines) != 1:
        problems.append("精确命中应出一条红的，实际 {}".format(len(lines)))
    elif min(_heads(opened["all"][".cond-head"]), key=lambda m: m["top"])["top"] < lines[0]["top"] - EDGE:
        problems.append("精确命中没排在最前面 {}".format(lines[0]))
    new_line = opened["one"]["#alert-new"]
    narrow = result["viewport"]["width"] < 860
    if _vis(new_line) != narrow:
        problems.append("变体、疑似的「新 N 条」应{}出现（<860 才有）{}".format("" if narrow else "不", new_line))
    open_heads = _heads(opened["all"][".cond-head"])
    if len(open_heads) < 4:
        problems.append("场景里状态行应有 ≥4 条，展开后实际 {}".format(len(open_heads)))
    conds = sorted(_heads(opened["all"][".cond"]), key=lambda m: m["top"])
    for a, b in zip(conds, conds[1:]):
        if b["top"] < a["bottom"] - EDGE:
            problems.append("两条互相重叠 {} / {}".format(a["text"], b["text"]))
    for m in conds:        # 每一条的字都装在自己的框里（框被压扁的话字会叠到下一条上，框的位置却不重叠）
        if m["scrollHeight"] > m["clientHeight"] + 1:
            problems.append("这一条的字比它的框高，叠到别的条上了 {}".format(m))
    box = opened["one"]["#cond-list"]
    if box["height"] > vh * 0.4 + 1:
        problems.append("展开后的状态行高过窗口四成 {} > {}".format(box["height"], vh * 0.4))
    last = bottom["one"]["#cond-list"]
    if last["scrollHeight"] > last["clientHeight"] + 1:
        if last["scrollTop"] + last["clientHeight"] < last["scrollHeight"] - 1.5:
            problems.append("容器没能滚到底 {}".format(last))
        tail = sorted(_heads(bottom["all"][".cond"]), key=lambda m: m["bottom"])[-1]
        if tail["bottom"] > last["bottom"] + 1:
            problems.append("滚到底后最后一条仍在容器外 {} / {}".format(tail, last))
    elif "420x480" in name:
        problems.append("420×480 下状态行该多到要滚，场景没造够 {}".format(last))
    for sel, what in (("#cond-toggle", "「另有 N 条」"), (".incident-close", "条上的 ×"), (".alert-line .cond-act", "「标为已读」")):
        items = opened["reach"][sel]
        if not items:
            problems.append("{} 一个都没有".format(what))
        for m in items:
            if not (_vis(m) and m["inView"] and m["hit"]):
                problems.append("{} 点不到 {}".format(what, m))
    if len(_heads(again["all"][".cond-head"])) != 1:
        problems.append("再点一下该收回只剩一条")
    assert not problems, "\n".join(problems)


@needs_chrome
@pytest.mark.parametrize("name", [n for n in S_LAYOUT.cond_names() if n.startswith("cond-one")])
def test_a_single_condition_shows_without_a_toggle(dom, name):
    """只有一条提示：露出来、不截断，没有「另有 N 条」。"""
    mark = _mark(dom.scan(name), "collapsed")
    heads = _heads(mark["all"][".cond-head"])
    assert len(heads) == 1, heads
    assert heads[0]["scrollHeight"] <= heads[0]["clientHeight"] + 1
    assert not _vis(mark["one"]["#cond-toggle"]) or not re.search(r"\d", mark["one"]["#cond-toggle"]["text"]), mark["one"]["#cond-toggle"]


# ---- 停靠栏（最小高度、整栏能滚到底） -----------------------------------------------------------

@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", [n for n in S_LAYOUT.dock_names()])
def test_dock_keeps_its_minimum_heights_and_scrolls_to_the_end(dom, name):
    """三格全开、窗口只有 600 高：弹幕列表 ≥160、报警和闪购的内容区 ≥96、整栏能滚到底（最后一格的底边、列表底边滚进窗口）。
    ≥860 滚的是 #dock，更窄时是 #app-body。"""
    result = dom.scan(name)
    vh = result["viewport"]["height"]
    top, bottom = _mark(result, "top")["one"], _mark(result, "bottom")["one"]
    problems = []
    for what, m, floor in (("弹幕列表", top["#comment-list"], 160), ("报警内容区", top["#alert-body"], 96), ("闪购内容区", top["#flash-panel"], 96)):
        if not (_vis(m) and m["clientHeight"] >= floor - EDGE):
            problems.append("{}高度 {} 小于 {}".format(what, m and m["clientHeight"], floor))
    w = result["viewport"]["width"]
    scroller = bottom["#dock"] if w >= 860 else bottom["#app-body"]
    if scroller["scrollHeight"] > scroller["clientHeight"] + 1 and scroller["scrollTop"] + scroller["clientHeight"] < scroller["scrollHeight"] - 1.5:
        problems.append("整栏没能滚到底 {}".format(scroller))
    for what, m in (("弹幕格", bottom["#comment-panel"]), ("弹幕列表", bottom["#comment-list"])):
        if not (_vis(m) and m["bottom"] <= vh + EDGE):
            problems.append("滚到底后{}还在窗口外 {}".format(what, m))
    assert not problems, "\n".join(problems)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.dockfull_names())
def test_dock_all_open_keeps_the_comment_list_in_view(dom, name):
    """三格全开、闪购在跑（商品多、有待批准和截止时间）：1000×760、1200×800、1000×600 里弹幕列表的顶边在窗口里，
    不用滚就看得到弹幕（设计稿：闪购那一格最高 45%、先让；以前改成「不让、60%」，三格全开时弹幕被挤出窗口）。
    场景真是三格全开：报警内容区、闪购内容区、待批准都露着，闪购里商品多于一条。"""
    result = dom.scan(name)
    vh = result["viewport"]["height"]
    mk = _mark(result, "top")
    one = mk["one"]
    for sel in ("#alert-body", "#flash-panel", "#flash-approve", "#comment-list"):
        assert _vis(one[sel]), "{}：{} 没露出来".format(name, sel)
    assert len(mk["all"][".flash-row"]) > 1, "场景里闪购的商品该有好几条"
    lst = one["#comment-list"]
    assert lst["top"] >= 0 and lst["top"] + 60 <= vh, "{}：弹幕列表顶边 {}，窗口高 {}，不滚看不到弹幕 {}".format(name, lst["top"], vh, lst)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", [n for n in S_LAYOUT.cond_names() if n.startswith("cond-many")] + S_LAYOUT.design_cmt_names())
def test_comment_segment_has_equal_gaps_above_and_below(dom, name):
    """设计第 10 条：弹幕格「弹幕 / 留意」分段上边的空隙（标题行下沿到分段）和下边的空隙（分段到分段行下沿）差不超过 1px。
    子行（.cmt-subline）里没有可见的东西时不占位，包括留意开着、#guard-state 只靠 display:none 藏着的直播中。"""
    result = dom.scan(name)
    mk = _mark(result, "collapsed" if name.startswith("cond-many") else "rest")
    one = mk["one"]
    head, row, seg = one["#comment-panel > .panel-head"], one["#comment-switch"], one["#comment-switch .seg"]
    assert _vis(head) and _vis(row) and _vis(seg), "{}：场景里该有分段 {}".format(name, (head, row, seg))
    above, below = seg["top"] - head["bottom"], row["bottom"] - seg["bottom"]
    assert abs(above - below) <= 1.01, "{}：分段上边空隙 {}、下边空隙 {} 差超过 1px（子行 {}）".format(name, above, below, one[".cmt-subline"])


# ---- 停止点两次（按钮宽度不变）、断线两段 ------------------------------------------------------------

@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.stop_names())
def test_stop_arms_without_moving_anything(dom, name):
    """直播中点一下停止：变成「确认停止 / Stop?」（data-confirm=1），按钮宽度不变、旁边的小格和换主播一点不挪，状态条不溢出。"""
    result = dom.scan(name)
    idle, armed = _mark(result, "idle")["one"], _mark(result, "armed")["one"]
    assert armed["#stop-btn"]["confirm"] == "1" and not idle["#stop-btn"]["confirm"], (idle["#stop-btn"], armed["#stop-btn"])
    assert _vis(armed["#stop-armed"]) and armed["#stop-armed"]["text"] in ("确认停止", "Stop?"), armed["#stop-armed"]
    assert armed["#stop-armed"]["textWidth"] <= armed["#stop-btn"]["width"] - 8, "武装的字贴边或被截 {} / {}".format(armed["#stop-armed"], armed["#stop-btn"])
    for sel in ("#stop-btn", "#switch-btn", ".chips", ".strip-actions", "#status-text"):
        for key in ("left", "width"):
            assert abs(idle[sel][key] - armed[sel][key]) < EDGE, "{} 的 {} 变了：{} → {}".format(sel, key, idle[sel][key], armed[sel][key])
    assert armed["#stop-btn"]["hit"] and armed["#strip"]["scrollWidth"] <= armed["#strip"]["clientWidth"]


# 断线时都要置灰的几颗（node 里 offline-command-lock.test.mjs / live-stop-offline.test.mjs 钉着全表，这里量真页面上的）：
# 停止、换主播、同看（面板里的开始 / 换链接 / 停止那颗，不是小格）、闪购的开始和停止、浮窗、字号滑块、字幕译成
LOCKED_WHEN_OFFLINE = ("#stop-btn", "#switch-btn", "#share-toggle", "#flash-start", "#flash-stop", "#float-btn", "#font-size", "#target-lang")


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.offline_names())
def test_offline_has_two_stages_and_nothing_overflows(dom, name):
    """和本机后台断开（真等满 20 秒）：连着时没有两个类；第一秒起 body.reconnecting（停止、换主播、闪购的开始停止都点不了）；
    满 20 秒 body.offline、状态行里多出红的一条；两段里状态条都不溢出、不重叠。"""
    result = dom.scan(name)
    live, early, late = (_mark(result, n) for n in ("live", "early", "late"))
    classes = lambda m: set(m["body"].split())                    # noqa: E731
    assert not ({"reconnecting", "offline"} & classes(live)), live["body"]
    for sel in ("#stop-btn", "#switch-btn", "#font-size", "#target-lang"):
        assert live["one"][sel] and not (live["one"][sel]["disabled"] or live["one"][sel]["cmdLock"]), "连着时 {} 不该置灰 {}".format(sel, live["one"][sel])
    assert "reconnecting" in classes(early) and "offline" not in classes(early), early["body"]
    assert "offline" in classes(late) and "reconnecting" not in classes(late), late["body"]
    for stage in (early, late):
        one = stage["one"]
        for sel in LOCKED_WHEN_OFFLINE:
            assert one[sel] and (one[sel]["disabled"] or one[sel]["cmdLock"]), "断线时 {} 该置灰 {}".format(sel, one[sel])
        assert one["#strip"]["scrollWidth"] <= one["#strip"]["clientWidth"], one["#strip"]
        if result["viewport"]["width"] >= 600:
            assert one[".strip-status"]["right"] <= one[".chips"]["left"] + EDGE, one
            assert one[".chips"]["right"] <= one[".strip-actions"]["left"] + EDGE, one
    first = sorted(_heads(late["all"][".cond-head"]), key=lambda m: m["top"])[0]
    gone = r"LiveCueDesk(: Not connected|：未连接)"
    assert "cond-fail" in first["cls"] and re.search(gone, first["text"]), "20 秒后状态行第一条该是红的「LiveCueDesk：未连接」：{}".format(first)
    assert not any(re.search(gone, m["text"]) for m in early["all"][".cond-head"]), "第一段还不该有那一条"
    assert "fail" in late["one"]["#strip-mark"]["cls"], "20 秒后总灯该红 {}".format(late["one"]["#strip-mark"])


# ---- 第二步收尾 15 条（设计 12-17）：几何（逻辑和样式文字在 tests/step2-tail.test.mjs） ----------------------------------------

def _within(inner, outer, slack=1.0):
    return inner["top"] >= outer["top"] - slack and inner["bottom"] <= outer["bottom"] + slack


def _above(heads, line):
    """这一行（.guard-line / .gev-line）上面紧挨着的那个头（离它最近、底边不低于它的顶边）。"""
    cands = [h for h in heads if _vis(h) and h["bottom"] <= line["top"] + 1.0]
    return max(cands, key=lambda h: h["bottom"]) if cands else None


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.tail_cmt_names())
def test_tail_tagged_comments_have_two_lines_and_the_note_is_secondary_text(dom, name):
    """第 1 条：带标签的弹幕（弹幕页）固定两行：第一行只有名字和时间（时间贴右），标签在第二行、从名字同一条左边线起；标签不进头里；
    说明用次要字色（和头同色，不是红、不是黄），标签自己还是红 / 黄。红级和黄级的都有。留意页（第 1 条后半）同样：名字和时间一行（时间贴右），
    标签 · 说明第二行。"""
    result = dom.scan(name)
    rest, review = _mark(result, "rest"), _mark(result, "review")
    items, heads = rest["all"][".cmt-item"], rest["all"][".cmt-head"]
    lines, notes, pills = rest["all"][".guard-line"], rest["all"][".guard-line .guard-note"], rest["all"][".guard-line .guard-pill"]
    problems = []
    assert not rest["all"][".cmt-head > .guard-pill"], "标签不该在头里"
    kinds = {"guard-alert": 0, "guard-amber": 0}
    for line in lines:
        item = next((i for i in items if _within(line, i)), None)
        head = _above(heads, line)
        if not (item and head):
            problems.append("找不到这一行的弹幕或头 {}".format(line))
            continue
        for k in kinds:
            if k in item["cls"].split():
                kinds[k] += 1
        if head["height"] > 24:
            problems.append("头不止一行（名字和时间以外还有别的）{}".format(head))
        pill = next((p for p in pills if _within(p, line)), None)
        if not pill or abs(pill["left"] - head["left"]) > 1.5:
            problems.append("标签没有从名字同一条左边线起 {} / 头 {}".format(pill, head))
        time_ = next((t for t in rest["all"][".cmt-head > .cmt-time"] if _within(t, head)), None)
        if not time_ or time_["bottom"] > line["top"] + 1 or abs(time_["right"] - head["right"]) > 1.5:
            problems.append("时间没在第一行贴右 {} / 头 {}".format(time_, head))
        note = next((n for n in notes if _within(n, line)), None)
        if note:
            if note["color"] != head["color"]:
                problems.append("说明不是次要字色（和头的字色不同）：{} / {}".format(note["color"], head["color"]))
            if pill and pill["color"] == note["color"]:
                problems.append("标签的颜色该和说明不一样（红 / 黄留在标签上）{} / {}".format(pill["color"], note["color"]))
            if note["top"] < line["top"] - 1 or note["bottom"] > line["bottom"] + 1:
                problems.append("说明跑出了第二行 {} / {}".format(note, line))
    assert kinds["guard-alert"] >= 1 and kinds["guard-amber"] >= 1, "场景里红级、黄级的标签都要有：{}".format(kinds)
    assert any(notes), "场景里要有带说明的标签"
    # 留意页
    tops, times, glines = review["all"][".gev-top"], review["all"][".gev-time"], review["all"][".gev-line"]
    users, gnotes, gpills = review["all"][".gev-user"], review["all"][".gev-note"], review["all"][".gev-line .guard-pill"]
    assert tops and len(tops) == len(glines), (len(tops), len(glines))
    for top, gline in zip(tops, glines):
        t = next((m for m in times if _within(m, top)), None)
        u = next((m for m in users if _within(m, top)), None)
        pill = next((p for p in gpills if _within(p, gline)), None)
        if not (t and u and pill):
            problems.append("留意页这一条缺名字、时间或标签 {} {} {}".format(u, t, pill))
            continue
        if not (u["left"] < t["left"] and abs(t["right"] - top["right"]) <= 1.5):
            problems.append("留意页：名字在前、时间贴右 {} / {} / {}".format(u, t, top))
        if gline["top"] < top["bottom"] - 1:
            problems.append("留意页：标签该在第二行 {} / {}".format(gline, top))
        if abs(pill["left"] - top["left"]) > 1.5:
            problems.append("留意页：标签没有从名字同一条左边线起 {} / {}".format(pill, top))
        note = next((n for n in gnotes if _within(n, gline)), None)
        if note and note["color"] != top["color"]:
            problems.append("留意页：说明不是次要字色 {} / {}".format(note["color"], top["color"]))
    assert any(gnotes), "留意页场景里要有带说明的一条"
    assert not problems, "\n".join(problems)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.tail_flash_names())
def test_tail_every_sentence_that_needs_attention_sits_above_the_cutoff_time(dom, name):
    """第 2 条：闪购那一格里要处理的不管几行，都在截止时间上面（待批准、闪购助手、其余几行），截止时间在停止那一排上面；
    其余几行不落到停止按钮下面。标题写「已暂停」（点了不批准而暂停时，不管有没有别的原因；这里还有别的原因，也写「已暂停」）。"""
    one = _mark(dom.scan(name), "rest")["one"]
    approve, helper, detail, cutoff, ctl = (one[k] for k in ("#flash-approve", "#flash-helper-row", "#flash-detail", "#flash-cutoff", "#flash-ctl"))
    for what, m in (("待批准", approve), ("闪购助手那一行", helper), ("其余几行", detail), ("截止时间", cutoff), ("按钮一排", ctl)):
        assert _vis(m), "{}没露出来 {}".format(what, m)
    assert approve["top"] < helper["top"] < detail["top"] < cutoff["top"] < ctl["top"], "次序不对 {}".format(
        [m["top"] for m in (approve, helper, detail, cutoff, ctl)])
    assert detail["bottom"] <= cutoff["top"] + EDGE and helper["bottom"] <= detail["top"] + EDGE, "其余几行压在闪购助手那一行或截止时间上 {} / {} / {}".format(helper, detail, cutoff)
    assert _mark(dom.scan(name), "rest")["all"]["#flash-detail > .ln"], "其余几行该有"
    assert one["#flash-state"]["text"] in ("已暂停", "Paused"), one["#flash-state"]


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.tail_cmt_names())
def test_tail_review_page_follows_the_round_bottom_corners_and_the_star_follows_the_keyboard(dom, name):
    """第 6 条：留意页（.guard-drawer）有自己的底色，底边在弹幕格的底边上，两个底角的圆角和弹幕格一样（不露方角）。
    第 12 条：键盘焦点停在弹幕的「重新翻译」上时，时间藏了、星出来（和鼠标移上去同一个条件）。"""
    result = dom.scan(name)
    review, focus = _mark(result, "review"), _mark(result, "redo-focus")
    drawer, panel = review["one"][".guard-drawer"], review["one"]["#comment-panel"]
    assert _vis(drawer) and _vis(panel), (drawer, panel)
    assert abs(drawer["bottom"] - panel["bottom"]) <= 1.5, "留意页的底边该在弹幕格的底边上 {} / {}".format(drawer, panel)
    assert panel["radBL"] > 0 and drawer["radBL"] == panel["radBL"] and drawer["radBR"] == panel["radBR"], \
        "留意页底角的圆角没跟弹幕格 {} / {}".format((drawer["radBL"], drawer["radBR"]), (panel["radBL"], panel["radBR"]))
    star = focus["one"][".cmt-item:focus-within .guard-mark-btn"]
    time_ = focus["one"][".cmt-item:focus-within .cmt-head > .cmt-time"]
    assert star and time_, "场景里该有一条弹幕的「重新翻译」能拿到焦点 {} / {}".format(star, time_)
    assert time_["visibility"] == "hidden" and star["opacity"] == 1, "键盘焦点在「重新翻译」上：时间该藏、星该出来 {} / {}".format(time_, star)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("w,h", ((1000, 760), (1200, 800), (1000, 600)))
def test_tail_comment_panel_min_height_counts_the_subline_only_when_it_shows(dom, w, h):
    """第 5 条：#comment-panel 的最小高度只在子行露出来时才多算那 34px；评论流连着（子行收起）时少 34px，右栏三格全开不超出窗口
    （1000 / 1200 宽的默认窗口；600 高本来就要滚）。"""
    on = dom.scan("tail-dock-connected@{}x{}".format(w, h))
    off = dom.scan("tail-dock-disconnected@{}x{}".format(w, h))
    a, b = _mark(on, "top")["one"], _mark(off, "top")["one"]
    assert not _vis(a[".cmt-subline"]) and _vis(b[".cmt-subline"]), "连着时子行收起、断开时露出 {} / {}".format(a[".cmt-subline"], b[".cmt-subline"])
    assert abs((b["#comment-panel"]["minH"] - a["#comment-panel"]["minH"]) - 34) <= 0.5, \
        "子行露出来才多算 34px：连着 {} / 断开 {}".format(a["#comment-panel"]["minH"], b["#comment-panel"]["minH"])
    if h >= 760:
        dock = a["#dock"]
        assert dock["scrollHeight"] <= dock["clientHeight"] + 1, "三格全开、评论流连着：右栏超出窗口 {}".format(dock)


@needs_chrome
@needs_mac
def test_tail_state_chip_keeps_its_case_and_language_codes_stay_uppercase(dom):
    """第 8 条：历史里的状态标签（「Translation skipped」）照原文大小写，语言码（ES、EN）照旧大写。"""
    got = _mark(dom.scan("tail-chip@1200x800"), "rest")["all"]
    states = [m for m in got[".cap .state-chip"] if m["text"].startswith("Translation skipped")]
    assert states, "场景里该有一条被积压跳过的字幕 {}".format([m["text"] for m in got[".cap .state-chip"]])
    for m in states:
        assert m["tt"] == "none" and m["text"] == "Translation skipped", m
    codes = [m for m in got[".cap .lang-chip"] if "state-chip" not in m["cls"] and "asr-chip" not in m["cls"]]
    assert codes and all(m["tt"] == "uppercase" for m in codes), codes


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", [n for n in S_LAYOUT.cond_names() if n.startswith("cond-many")])
def test_tail_condition_row_button_is_underlined_text_and_the_open_list_fades(dom, name):
    """第 7、9 条的样子：精确命中那一条行尾的「标为已读」是下划线文字、常规字重、没有框和底色；
    第 11 条：状态行展开、超过窗口四成要滚时底部渐隐 24px，滚到底就没有了。"""
    result = dom.scan(name)
    opened, bottom = _mark(result, "open"), _mark(result, "open-bottom")
    problems = []
    acts = [m for m in opened["reach"][".alert-line .cond-act"] if _vis(m)]
    assert acts, acts
    for m in acts:
        if "underline" not in m["td"] or m["shadow"] != "none" or m["fw"] != "400" or m["bg"] not in ("rgba(0, 0, 0, 0)", "transparent"):
            problems.append("「标为已读」该是下划线文字、常规字重、没有框和底色 {}".format(m))
    lst, lst_bottom = opened["one"]["#cond-list"], bottom["one"]["#cond-list"]
    if lst["scrollHeight"] > lst["clientHeight"] + 1:      # 内容超过四成：真的在滚
        if lst["mask"] == "none" or "24px" not in lst["mask"]:
            problems.append("展开的状态行内容超过四成，底部该有 24px 渐隐 {}".format(lst["mask"]))
        if lst_bottom["scrollTop"] + lst_bottom["clientHeight"] >= lst_bottom["scrollHeight"] - 1 and lst_bottom["mask"] != "none":
            problems.append("滚到底以后渐隐该撤掉 {}".format(lst_bottom["mask"]))
    elif "@420x480" in name:
        problems.append("420×480 展开状态行该多到要滚 {}".format(lst))
    assert not problems, "\n".join(problems)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.tail_wrap_names())
def test_tail_wrapped_mark_as_seen_lines_up_with_the_line_above(dom, name):
    """第 7 条：420 宽时精确命中那一条的「标为已读」折到第二行，左边和上一行对齐（以前多缩 6px：4px 内边距加 2px 外边距）。"""
    one = _mark(dom.scan(name), "rest")
    rows = [m for m in one["all"][".alert-line"] if _vis(m)]
    acts = [m for m in one["all"][".alert-line .cond-act"] if _vis(m)]
    assert rows and acts, (rows, acts)
    # 折到第二行、而且是那一行的第一个东西（左边在内容左边 36px 附近：文字没折过去的才算；文字自己折了两行、按钮跟在后面的不算）
    starts = [(a, r) for a in acts for r in rows if _within(a, r) and a["top"] > r["top"] + 28 and a["left"] < r["left"] + 36 + 20]
    assert starts, "场景里该有「标为已读」整个折到第二行去的一条（不然上面的对齐没量到）{}".format([(a["left"] - r["left"], a["top"] - r["top"]) for a in acts for r in rows if _within(a, r)])
    for a, r in starts:
        assert abs(a["left"] - (r["left"] + 36)) <= 1.0, "折到第二行的「标为已读」没和上一行左边对齐：{} / 行内容左边 {}".format(a["left"], r["left"] + 36)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.tail_seen_names())
def test_tail_all_seen_is_underlined_text_without_a_box(dom, name):
    """第 9 条：弹幕留意那一条右边的「全部已读 / Mark All as Read」画成和「标为已读」一样的下划线文字：下划线、常规字重、没有框和底色；点得到。"""
    seen = dom.scan(name)["measure"]["#guard-bar-seen"]
    assert _vis(seen) and seen["inView"] and seen["hit"], "场景里该有露出来的「全部已读」{}".format(seen)
    assert "underline" in seen["td"] and seen["shadow"] == "none" and seen["fw"] == "400" and seen["bg"] in ("rgba(0, 0, 0, 0)", "transparent"), seen


def _handle_gap(w):
    """已播时长（或状态词）和主播名之间的空隙：1200 以上、860 以下 8px；860–1199 用最坏数据放得下的最大值：量过是 3px
    （1000 宽英文最坏数据的余量 40.7px，再加 1px 就破 40，见 strip_problems 的 1000 宽那条；860 宽英文最坏数据的主播名本来就只露 195/196px）。"""
    return 3 if 860 <= w < 1200 else 8


@needs_chrome
@needs_mac
@pytest.mark.parametrize("family", S_LAYOUT.FAMILIES)
@pytest.mark.parametrize("lang", ("en", "zh"))
@pytest.mark.parametrize("size", STRIP_SIZES, ids=STRIP_SIZE_IDS)
def test_tail_elapsed_time_and_streamer_are_a_gap_apart(dom, family, lang, size):
    """第 14 条前半：已播时长和主播名之间的空隙（每一档、平常和最坏数据、中英）——主播名的左边距和量出来的空隙都是 8px（1200 以上、860 以下），
    860–1199 是最坏数据放得下的最大值 3px；已播时长的「·」只在状态词和时长之间（时长文字以「·」开头，主播名那一段里没有）。"""
    w, h = size
    got = dom.scan("{}{}".format(family, _suffix(w, h, lang)))["measure"]
    elapsed, name = got["#status-text .elapsed"], got["#status-text [translate=no]"]
    assert _vis(elapsed) and _vis(name), (elapsed, name)
    want = _handle_gap(w)
    assert abs(name["marginLeft"] - want) <= 0.01, "{}：主播名的左边距 {} 该是 {}px".format(w, name["marginLeft"], want)
    assert abs((name["left"] - elapsed["right"]) - want) <= 0.5, "{}：时长和主播名之间 {:.1f}px，该是 {}px".format(w, name["left"] - elapsed["right"], want)
    assert elapsed["text"].startswith("·") and "·" not in name["text"], (elapsed["text"], name["text"])


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.tail_connecting_names())
def test_tail_no_dot_before_the_streamer_when_there_is_no_elapsed_time(dom, name):
    """第 14 条后半：没有已播时长（第一次连接中、播到一半重新连接中）时，状态词和主播名之间只留空隙，没有「·」；主播名的左边距是 8px（≥1200、<860）。"""
    got = _mark(dom.scan(name), "rest")["one"]
    text, handle = got["#status-text"], got['#status-text [translate="no"]']
    assert _vis(text) and _vis(handle) and handle["text"].startswith("@"), (text, handle)
    assert "·" not in text["text"], "没有时长时主播名前不该有「·」：{!r}".format(text["text"])
    assert not _vis(got["#status-text .elapsed"]), got["#status-text .elapsed"]
    assert abs(handle["marginLeft"] - 8) <= 0.01, "主播名的左边距该是 8px {}".format(handle)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_HOME.connecting_names())
def test_home_connecting_status_word_and_streamer_are_8px_apart_in_the_mid_width_band(dom, name):
    """860–1199 宽、连接中（第一次连接中、播到一半重连；没有已播时长）：状态词和主播名之间至少 8px（这一档有已播时长时只留 3px，
    没有时长就该是 8px），不挤在一起；也没有「·」。"""
    got = _mark(dom.scan(name), "rest")["one"]
    text, handle = got["#status-text"], got['#status-text [translate="no"]']
    assert _vis(text) and _vis(handle) and handle["text"].startswith("@"), (text, handle)
    assert not _vis(got["#status-text .elapsed"]) and "·" not in text["text"], (text, got["#status-text .elapsed"])
    assert abs(handle["marginLeft"] - 8) <= 0.01, "主播名的左边距该是 8px {}".format(handle)


# ---- 12-16 设计补的几条：几何（逻辑部分在 tests/design-fixes.test.mjs） -------------------------------------------------

@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.offline_names())
def test_design_elapsed_gap_and_kept_streamer_while_offline(dom, name):
    """第 1 条：已播时长和主播名之间真的隔开（主播名的左边在时长右边之外）；
    第 2 条：断线两段里状态条和字幕区标题下面都留着主播名。（第 3 条总灯的黄和红：这个场景里本来就有红的报警，总灯一直红，
    量不出区别，在 tests/design-fixes.test.mjs 里钉。）"""
    result = dom.scan(name)
    live, early, late = (_mark(result, n) for n in ("live", "early", "late"))
    elapsed, handle = live["one"]["#status-text .elapsed"], live["one"]['#status-text [translate="no"]']
    assert _vis(elapsed) and _vis(handle), (elapsed, handle)
    assert handle["left"] - elapsed["right"] >= 8 - EDGE, "已播时长和主播名只隔了 {}px，该是 8px（1200 以上、860 以下）{} / {}".format(handle["left"] - elapsed["right"], elapsed, handle)
    for stage in (early, late):
        one = stage["one"]
        assert _vis(one['#status-text [translate="no"]']) and one['#status-text [translate="no"]']["text"].startswith("@"), "状态条里的主播名没了 {}".format(one)
        assert _vis(one["#stage-handle"]) and one["#stage-handle"]["text"].startswith("@"), "字幕区标题下面的主播名没了 {}".format(one["#stage-handle"])


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.design_flash_names())
def test_design_flash_cell_order_icon_and_a_product_stay_visible(dom, name):
    """第 5 条：待批准、闪购助手那一行、截止时间、停止那一排，自上而下；闪购助手在运行时「打开闪购助手」是标题行里的图标
    （点得到、文字按钮收起）；停止点得到；窗口只有 1000×760 时那一格里至少完整看得到一条商品。"""
    result = dom.scan(name)
    mk = _mark(result, "rest")
    one = mk["one"]
    approve, helper, cutoff, ctl = (one[k] for k in ("#flash-approve", "#flash-helper-row", "#flash-cutoff", "#flash-ctl"))
    for what, m in (("待批准", approve), ("闪购助手那一行", helper), ("截止时间", cutoff), ("按钮一排", ctl)):
        assert _vis(m), "{}没露出来 {}".format(what, m)
    assert approve["top"] < helper["top"] < cutoff["top"] < ctl["top"], "次序不对 {}".format([approve["top"], helper["top"], cutoff["top"], ctl["top"]])
    icon, text_btn, panel = one["#flash-open-icon"], one["#flash-open"], one["#flash-panel"]
    assert _vis(icon) and not _vis(text_btn), "在运行时该是图标、文字按钮收起 {} / {}".format(icon, text_btn)
    assert icon["bottom"] <= panel["top"] + EDGE, "图标该在标题行里（内容区上面）{} / {}".format(icon, panel)
    assert icon["right"] <= one["#flash-toggle"]["left"] + EDGE, "图标在收起箭头左边"
    for sel, what in (("#flash-open-icon", "图标"), ("#flash-stop", "停止闪购")):
        items = mk["reach"][sel]
        assert items and all(_vis(m) and m["inView"] and m["hit"] for m in items), "{}点不到 {}".format(what, items)
    rows = mk["all"][".flash-row"]
    bottom = panel["top"] + panel["clientHeight"]
    seen = [m for m in rows if _vis(m) and m["top"] >= panel["top"] - EDGE and m["bottom"] <= bottom + EDGE]
    if result["viewport"]["width"] >= 860:
        # 1000、1200 两档：整栏不用滚就看得到，所以那条商品还要真的在窗口里、点得到（只在内容区里不够：那一格可能被挤到窗口下面）；
        # 720 是整页滚的窄档，只要滚得过去（上面的 reach）
        seen = [m for m in seen if m["inView"] and m["hit"]]
    assert seen, "{}：那一格里一条完整的商品都看不到（内容区 {} 到 {}，商品 {}）".format(name, panel["top"], bottom, [(m["top"], m["bottom"]) for m in rows])


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.flash_alerts_names())
def test_design_flash_recent_activity_is_capped_and_fades_only_when_cut(dom, name):
    """展开的「最近记录」任何窗口高度都限高（860 高以下 38px，往上随高度放宽、最多 100px），框底渐隐（860 高以下 6px，往上
    16px）只碰得到超出的字，滚到底最后一行完整露出；860 高以下框高固定就是限高；每个窗口大小第一件商品都完整可见、离那一格的
    下边至少 6px。折成两行的那一条（wrap2）：第二行的行框最多有 3px 进渐隐（行框底下是字母出头和空白）。"""
    result = dom.scan(name)
    rest, end = _mark(result, "rest"), _mark(result, "end")
    h = result["viewport"]["height"]
    box, panel = rest["one"]["#flash-alerts"], rest["one"]["#flash-panel"]
    cap = min(100, max(38, 0.45 * h - 349))
    fade = 6 if h < 860 else 16
    if h < 860:
        assert abs(box["height"] - cap) <= EDGE, "矮窗口框高该是 {}，现在 {}".format(cap, box["height"])
    assert _vis(box) and box["height"] <= cap + EDGE, "限高 {}，现在 {}".format(cap, box["height"])
    stops = re.findall(r"\) ([\d.]+)px", box["mask"])     # 页面算出来的两个色标：渐隐从哪开始、到哪全透明
    assert "linear-gradient" in box["mask"] and len(stops) == 2, box["mask"]
    assert abs(float(stops[0]) - (cap - fade)) <= EDGE and abs(float(stops[1]) - cap) <= EDGE, "渐隐段该是 {}px 到 {}px：{}".format(cap - fade, cap, box["mask"])
    rows = rest["all"][".flash-alert"]
    cut = box["scrollHeight"] > box["clientHeight"]
    if not cut:                                   # 没超出：字都在渐隐段上面
        assert rows[-1]["bottom"] <= box["top"] + cap - fade + EDGE, "没超出却有字落在渐隐里 {} / {}".format(rows[-1], box)
    last, after = end["all"][".flash-alert"][-1], end["one"]["#flash-alerts"]
    assert last["bottom"] <= after["top"] + cap - fade + EDGE, "滚到底最后一行没露全 {} / {}".format(last, after)
    if name.startswith("alerts-wrap2"):
        text = rest["all"][".flash-alert-text"][0]
        assert abs(text["height"] - 32) <= EDGE, "这一条该正好折两行 {}".format(text)
        assert text["bottom"] <= box["top"] + cap - fade + 3 + EDGE, "第二行落在渐隐里 {} / {}".format(text, box)
    first = rest["all"][".flash-row"][0]
    margin = panel["top"] + panel["clientHeight"] - first["bottom"]
    assert first["top"] >= panel["top"] - EDGE and margin >= 6, "第一件商品余量只有 {:.1f}px".format(margin)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.design_cmt_names())
def test_design_comment_time_sits_at_the_right_edge_and_the_star_covers_it(dom, name):
    """第 7 条：每条弹幕的时间右端和列表内容的右端（分隔线右端）对齐；键盘走到星上时，星的右端就是时间的右端，时间先藏（visibility）。"""
    result = dom.scan(name)
    rest, focus = _mark(result, "rest"), _mark(result, "focus")
    lst = rest["one"]["#comment-list"]
    edge = lst["left"] + lst["clientWidth"] - 14                     # 列表右内边距 14px：分隔线的右端
    times = [m for m in rest["all"][".cmt-head > .cmt-time"] if _vis(m)]
    assert times, "场景里该有带时间的弹幕"
    for m in times:
        assert abs(m["right"] - edge) <= 1.5, "时间没靠到最右 {} / 右端 {}".format(m, edge)
    assert rest["all"][".guard-mark-btn"], "场景里该有星按钮"
    star, time = focus["one"][".guard-mark-btn:focus"], focus["one"][".cmt-item:focus-within .cmt-head > .cmt-time"]
    assert _vis(star) and _vis(time), (star, time)
    assert abs(star["right"] - time["right"]) <= 1.5, "星没盖在时间的位置 {} / {}".format(star, time)
    assert time["visibility"] == "hidden" and star["opacity"] == 1, "星出来时时间该先藏 {} / {}".format(time, star)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", [n for n in S_LAYOUT.cond_names() if n.startswith("cond-many")])
def test_design_open_conditions_give_the_close_button_its_own_column(dom, name):
    """第 8、12 条：状态行展开时，字一直用到「另有 N 条」那一列的左边为止（右内边距不超过那一列的宽度加一点），
    第一行以外的 × 和「另有 N 条」右边对齐、× 那一列在字的右边（右内边距盖得住它）；第一行带 × 时它在「另有 N 条」左边。"""
    result = dom.scan(name)
    opened = _mark(result, "open")
    toggle = opened["one"]["#cond-toggle"]
    problems = []
    rows = [m for m in opened["all"][".cond"] if _vis(m)]
    for m in rows:
        if m["top"] > toggle["bottom"] and m["padR"] > toggle["width"] + 30:
            problems.append("字没用到「另有 N 条」那一列的左边：右内边距 {} > {} + 30 {}".format(m["padR"], toggle["width"], m["text"]))
    closes = [m for m in opened["all"][".incident-close"] if _vis(m)]
    assert closes, "场景里该有带 × 的条"
    for c in closes:
        row = next(r for r in rows if r["top"] - EDGE <= c["top"] and c["bottom"] <= r["bottom"] + EDGE)
        if row["padR"] < row["right"] - c["left"] - EDGE:
            problems.append("× 压在字上：这一条右内边距 {}，× 左边离条的右边 {}".format(row["padR"], row["right"] - c["left"]))
        if c["top"] > toggle["bottom"]:
            if abs((toggle["right"] - c["right"]) - 3) > 2:
                problems.append("× 没和「另有 N 条」右边对齐：它右 {}，× 右 {}".format(toggle["right"], c["right"]))
        elif c["right"] > toggle["left"] + EDGE:
            problems.append("第一行的 × 该在「另有 N 条」左边 {} / {}".format(c, toggle))
    assert not problems, "\n".join(problems)


# ---- 整列面板 ---------------------------------------------------------------------------------

def _sheet_sel(name):
    """场景名 → 量哪一块：首页的整列面板是 #dock 本身（.home-sheet），直播画面是手机同看 / 换主播。"""
    return "#dock" if "sheet-home" in name else "#share-panel" if "-share" in name else "#switch-panel"


def _narrow_sheet_problems(one, sheet_sel, w, h, home):
    """窄于 860 的整列面板（设计第 11 条）。以前是「状态条下面整宽、一直到窗口底」，盖住状态行（精确命中的红条）和字幕；
    现在：状态行下面整宽（没有状态行时贴着状态条），不盖状态条、状态行；按内容高，最高到 #app-body-wrap 的底（直播画面就是窗口底，
    首页是页脚的上沿），放不下时一直到那里、在里面滚（直播画面是面板自己滚，首页那一列是里面那一格的内容区滚），放得下时不撑到底；
    底边一条发丝线。原来要的整宽、贴着上面那一条、放不下时到底，照旧要。交回问题清单。"""
    sheet, strip, cond, wrap = one[sheet_sel], one["#strip"], one["#conditions"], one["#app-body-wrap"]
    above, what = (cond, "状态行") if _vis(cond) else (strip, "状态条")
    problems = []
    if not (abs(sheet["left"]) <= 1 and abs(sheet["right"] - w) <= 1):
        problems.append("<860 应整宽 {}".format(sheet))
    if abs(sheet["top"] - above["bottom"]) > 1:
        problems.append("<860 应贴在{}下面（不盖它、也不空一截）{} / {}".format(what, sheet, above))
    if not (_vis(wrap) and abs(wrap["top"] - above["bottom"]) <= 1):
        problems.append("#app-body-wrap 的上沿该是{}的下沿 {} / {}".format(what, wrap, above))
        return problems
    limit = wrap["bottom"]
    if not home and abs(limit - h) > 1:
        problems.append("直播画面 #app-body-wrap 该到窗口底 {}".format(wrap))
    if sheet["bottom"] > limit + 1 or sheet["bottom"] > h + EDGE:
        problems.append("面板超出了{}（到 {}）{}".format("页脚上沿" if home else "窗口底", limit, sheet))
    inner = one["#flash-panel" if "sheet-flash" in sheet["cls"] else "#alert-body"] if home else sheet
    full = _vis(inner) and inner["scrollHeight"] > inner["clientHeight"] + 1
    if full and sheet["bottom"] < limit - 1:
        problems.append("内容放不下，面板却没用到底（{}）{}".format(limit, sheet))
    if not full and sheet["bottom"] >= limit - 1:
        problems.append("内容区没在滚（放得下，或者被裁掉了滚不到），面板却撑到了底（该按内容高）{} / 内容 {}".format(sheet, inner))
    if sheet["bdB"] < 1:
        problems.append("面板底边没有发丝线 {}".format(sheet))
    return problems


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.sheet_names() + S_LAYOUT.armed_names() + S_LAYOUT.sheet_red_names() + S_LAYOUT.sheet_home_cond_names()
                         + S_LAYOUT.sheet_share_bad_names())
def test_full_column_sheets_cover_the_dock_and_not_the_stage(dom, name):
    """≥860：整列面板盖住停靠栏那一列（左、上、下贴着它），字幕区不被盖，右边贴窗口；<860：状态行下面整宽、按内容高、最高到窗口底
    （设计第 11 条，见 _narrow_sheet_problems；以前是状态条下面、一直到窗口底，盖住状态行）。
    手机同看、换主播、首页的闪购和上一场报警。面板中心点点得到（不被别的盖住）。"""
    result = dom.scan(name)
    w, h = result["viewport"]["width"], result["viewport"]["height"]
    one = _mark(result, "open")["one"]
    sheet_sel = _sheet_sel(name)
    home = sheet_sel == "#dock"
    sheet, dock, stage = one[sheet_sel], one["#dock"], one["#stage"]
    problems = []
    if not _vis(sheet):
        problems.append("面板没有打开 {}".format(sheet))
    elif w >= 860:
        if not home:
            if not (sheet["left"] <= dock["left"] + 1 and sheet["top"] <= dock["top"] + 1 and sheet["bottom"] >= dock["bottom"] - 1):
                problems.append("没有盖满停靠栏那一列 {} / {}".format(sheet, dock))
            if not _vis(dock) or sheet["left"] < dock["left"] - 1:
                problems.append("面板比停靠栏那一列还宽 {} / {}".format(sheet, dock))
        if not home and not sheet["left"] >= stage["right"] - 1:      # 首页没有停靠栏，字幕区整宽铺着，这一条只管直播画面
            problems.append("盖住了字幕区 {} / {}".format(sheet, stage))
        if abs(sheet["right"] - w) > 1:
            problems.append("右边没贴着窗口 {}".format(sheet))
    else:
        problems += _narrow_sheet_problems(one, sheet_sel, w, h, home)
    if _vis(sheet) and not sheet["hit"]:
        problems.append("面板中心点点不到（被别的盖住）{}".format(sheet))
    assert not problems, "\n".join(problems)


# 没开成写在面板标题行；没读到地址写在「二维码」那一行。后端（app/viewer.py）和页面同字
SHARE_BAD_TEXT = {"fail": {"en": "Couldn’t turn on", "zh": "无法开启"}, "noip": {"en": "Can’t read the network address", "zh": "无法读取网络地址"}}
SHARE_BAD_DETAIL = {"fail": {"en": "Tried 8766–8767.", "zh": "端口 8766–8767 均不可用"},
                    "noip": {"en": "The app couldn’t find this computer’s local network", "zh": "未读取到这台电脑的局域网地址"}}


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.sheet_share_bad_names())
def test_the_share_sheet_says_what_went_wrong_in_one_line_and_keeps_the_rest_in_details(dom, name):
    """手机同看没开成 / 没读到地址：面板里一行短状态、字不被截、和「详情」不重叠；原因平时藏着，点「详情」才露。
    没开成时红灯在标题行、不另起状况行，「开始同看」还点得到；没读到地址时没有二维码和链接，「停止同看」点得到。"""
    result = dom.scan(name)
    lang, kind = "zh" if name.endswith("-zh") else "en", "fail" if "-fail" in name else "noip"
    o, d = _mark(result, "open")["one"], _mark(result, "detail")["one"]
    state, more, detail, act = (("#share-state", "#share-help-btn", "#share-fail-detail", "#share-toggle") if kind == "fail"
                                else ("#share-status-value", "#share-status-more", "#share-status-detail", "#share-close"))
    problems = []

    def need(ok, what):
        if not ok:
            problems.append(what)

    sheet = o["#share-panel"]
    need(_vis(sheet) and sheet["scrollWidth"] <= sheet["clientWidth"], "面板没打开或横向溢出 {}".format(sheet))
    s, b = o[state], o[more]
    need(_vis(s) and s["inView"] and s["text"] == SHARE_BAD_TEXT[kind][lang], "短状态不对 {}".format(s))
    need(_vis(s) and s["scrollWidth"] <= s["clientWidth"] + 1, "短状态被截 {}".format(s))
    need(_vis(b) and b["inView"] and b["hit"], "「详情」点不到 {}".format(b))
    if _vis(s) and _vis(b):
        need(s["right"] <= b["left"] + EDGE or s["bottom"] <= b["top"] + EDGE or b["bottom"] <= s["top"] + EDGE, "短状态压着「详情」 {} / {}".format(s, b))
    need(_vis(o[act]) and o[act]["hit"], "{} 该点得到 {}".format(act, o[act]))
    need(_vis(o["#share-status"]) == (kind == "noip"), "状况行只给没读到地址用 {}".format(o["#share-status"]))
    need(("fail" in o["#share-lamp"]["cls"].split()) == (kind == "fail"), "标题行的灯 {}".format(o["#share-lamp"]))
    need(not _vis(o["#share-qr"]) and not _vis(o["#share-link-note"]), "没有链接时不该有二维码和链接那句")
    need(not _vis(o[detail]), "原因该收在详情里 {}".format(o[detail]))
    need(_vis(d[detail]) and d[detail]["text"].startswith(SHARE_BAD_DETAIL[kind][lang]), "点了「详情」原因没露出 {}".format(d[detail]))
    need(d[more]["expanded"] == "true", "「详情」没说自己展开了 {}".format(d[more]))
    assert not problems, "\n".join(problems)


def _red_lines_problems(mk, sheet):
    """状态行里的红条（精确命中）都露在面板上面：整条在面板上沿以上、中心点点得到。场景里一条都没有也算错（没到要量的状态）。"""
    reds = [m for m in mk["all"][".alert-line"] if _vis(m)]
    if not reds:
        return ["{}：状态行里没有红条（场景没推进去？）".format(mk["name"])]
    return ["{}：红条被面板盖住 {} / 面板 {}".format(mk["name"], r, sheet)
            for r in reds if not (r["hit"] and r["bottom"] <= sheet["top"] + EDGE)]


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.sheet_red_names())
def test_narrow_sheets_leave_the_red_line_and_the_live_frame_in_sight(dom, name):
    """设计第 11 条（施工单「最怕」2：警报来了看不见）：窄于 860、状态行里有一条红的（精确命中）时点开手机同看 / 换主播，
    红条整条露在面板上面、点得到；720×760 时取景框连抬头整个在面板下面、点得到；.body 滚到底以后面板一动不动（不跟着滚走），
    红条照样点得到。720×760、420×480，中英。"""
    result = dom.scan(name)
    w, h = result["viewport"]["width"], result["viewport"]["height"]
    sheet_sel = _sheet_sel(name)
    opened, scrolled = _mark(result, "open"), _mark(result, "scrolled")
    problems = []
    for mk in (opened, scrolled):
        sheet = mk["one"][sheet_sel]
        if not _vis(sheet):
            problems.append("{}：面板没有打开 {}".format(mk["name"], sheet))
            continue
        problems += ["{}：{}".format(mk["name"], p) for p in _narrow_sheet_problems(mk["one"], sheet_sel, w, h, False)]
        problems += _red_lines_problems(mk, sheet)
    o, s = opened["one"], scrolled["one"]
    if (w, h) == (720, 760):
        frame, head, sheet = o["#live-frame"], o[".frame-head"], o[sheet_sel]
        if not (_vis(frame) and frame["hit"] and head["hit"] and sheet["bottom"] <= min(frame["top"], head["top"]) + EDGE):
            problems.append("720×760 时取景框被面板盖住：面板 {} / 取景框 {} / 抬头 {}".format(sheet, frame, head))
    if not s["#app-body"]["scrollTop"] > 50:
        problems.append(".body 没有滚动（场景没到）{}".format(s["#app-body"]))
    if any(abs(s[sheet_sel][k] - o[sheet_sel][k]) > 0.5 for k in ("top", "bottom", "height")):
        problems.append(".body 滚动时面板跟着走了：{} → {}".format(o[sheet_sel], s[sheet_sel]))
    assert not problems, "\n".join(problems)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.sheet_late_names())
def test_a_red_line_that_comes_while_a_narrow_sheet_is_open_pushes_it_down(dom, name):
    """设计第 11 条：窄于 860，面板先开着（状态行原来是空的，面板贴着状态条），再来一条精确命中：状态行出现那条红的，
    整条露在面板上面、点得到；面板往下让了正好状态行那么高，没有盖住它。720×760、420×480。"""
    result = dom.scan(name)
    w, h = result["viewport"]["width"], result["viewport"]["height"]
    sheet_sel = _sheet_sel(name)
    before, after = _mark(result, "before"), _mark(result, "open")
    b, a = before["one"], after["one"]
    assert _vis(b[sheet_sel]) and _vis(a[sheet_sel]), "面板该一直开着 {} / {}".format(b[sheet_sel], a[sheet_sel])
    assert not _vis(b["#conditions"]) and not any(_vis(m) for m in before["all"][".alert-line"]), "场景里状态行原来该是空的 {}".format(b["#conditions"])
    problems = []
    for mk in (before, after):
        problems += ["{}：{}".format(mk["name"], p) for p in _narrow_sheet_problems(mk["one"], sheet_sel, w, h, False)]
    problems += _red_lines_problems(after, a[sheet_sel])
    cond = a["#conditions"]
    if not _vis(cond):
        problems.append("红条来了状态行却没出现 {}".format(cond))
    elif abs((a[sheet_sel]["top"] - b[sheet_sel]["top"]) - cond["height"]) > 1:
        problems.append("面板没有往下让出状态行那么高：{} → {}，状态行高 {}".format(b[sheet_sel]["top"], a[sheet_sel]["top"], cond["height"]))
    assert not problems, "\n".join(problems)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", [n for n in S_LAYOUT.sheet_home_cond_names() if "@1200x800" not in n])
def test_narrow_home_sheets_sit_under_the_conditions_row(dom, name):
    """设计第 11 条：首页窄于 860，状态行里有一条（有新版本）时点开闪购、上一场报警的整列面板：面板在状态行下面，不盖它，
    状态行点得到；按内容高、最高到页脚上沿、底边发丝线（_narrow_sheet_problems）。859×760、420×480，中英。"""
    result = dom.scan(name)
    w, h = result["viewport"]["width"], result["viewport"]["height"]
    one = _mark(result, "open")["one"]
    dock, cond = one["#dock"], one["#conditions"]
    which = "sheet-flash" if "-flash" in name else "sheet-alerts"
    assert _vis(dock) and "home-sheet" in dock["cls"] and which in dock["cls"], "{} 没有打开 {}".format(which, dock)
    assert _vis(cond), "场景里状态行该有一条（有新版本）{}".format(cond)
    problems = _narrow_sheet_problems(one, "#dock", w, h, True)
    if not cond["hit"]:
        problems.append("状态行被盖住了（中心点点不到）{}".format(cond))
    assert not problems, "\n".join(problems)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_LAYOUT.armed_names())
def test_the_armed_switch_confirm_is_not_cut(dom, name):
    """换主播确认按钮武装后（点开换主播面板、再点一个最近直播间）：按钮上写「确认换到 @B」，带主播名，
    是它最长的时候。不被截（scrollWidth ≤ clientWidth+1，文字宽 ≤ 内宽，同旧的那条；面板在 420×480 里可以滚，不要求整颗在窗口里）；最坏数据（两个 24 字符的账号）也一样。
    这是旧 test_live_top_bar_fits 里「#switch-confirm 不被截」那条的新版（5 档宽度 × 6 个场景 → 每个断点两侧 × 平常/最坏 × 中英）。"""
    result = dom.scan(name)
    w = result["viewport"]["width"]
    confirm = _mark(result, "open")["one"]["#switch-confirm"]
    problems = []
    if not _vis(confirm):
        problems.append("确认按钮没有露出（没有武装？）{}".format(confirm))
    else:
        if confirm["scrollWidth"] > confirm["clientWidth"] + 1:
            problems.append("确认按钮被截（scrollWidth {} > clientWidth {}）{}".format(confirm["scrollWidth"], confirm["clientWidth"], confirm))
        if confirm["textWidth"] > confirm["innerWidth"] + 0.01:
            problems.append("确认按钮里的字比内宽还宽 {}".format(confirm))
        if not re.search(r"@\S+", confirm["text"]) or not confirm["confirm"]:
            problems.append("确认按钮没有武装（该写着要换去的主播，且带 data-confirm）{}".format(confirm))
        # 设计查后：按钮是 inline-flex，句子被 .handle 切开时每一段各成一栏（账号被挤成窄窄几行、按钮长高）。
        # 整句外面套一个 span：按钮里只有一个元素子节点；账号不各自成栏（每个账号至多折两行高）
        mk = _mark(result, "open")
        kids = mk["all"]["#switch-confirm > *"]
        if len(kids) != 1:
            problems.append("确认按钮里该只有一个元素子节点（外层 span），实际 {} 个 {}".format(len(kids), kids))
        handles = [m for m in mk["all"]["#switch-confirm .handle"] if _vis(m)]
        if not handles:
            problems.append("确认按钮里该有账号（.handle）")
        # 一个 24 字符的等宽账号最多折成两行；自成一栏时只有 95px 宽、三行高
        line = confirm["fontSize"] * 1.5
        for hmark in handles:
            if hmark["height"] > 2 * line + 2:
                problems.append("账号自成一栏、被挤成好几行（高 {}，一个账号至多折两行）{}".format(hmark["height"], hmark))
    assert not problems, "[{} 宽]\n".format(w) + "\n".join(problems)


# ---- 首页（第三步：取景框、五张模块卡片、记录与系统、小结卡片、页脚） ----------------------------------------
# 场景在 tests/i18n_dom/home_scenarios.py（名字以 hm 开头）。每个场景量三次：top（滚动位置 0）、reach（滚到看得见再量：点得到）、
# bottom（滚到最底）。窗口宽度的分界只有 600、860（卡片 5/3/2 列、小结五个数同样），样式只按宽度，不量任何东西。
# 通用规矩（英文页没汉字、首帧不闪）在文件最前面的两条参数化测试里，这里的名字已并入 EN_SCENARIOS。

HM_GRID = S_HOME.base_names() + S_HOME.tile_names() + S_HOME.row_names() + S_HOME.summary_names() + S_HOME.error_names()
HM_BODY = {"selfcheck": "#sc-list", "transcript": "#transcript-body", "recap": "#recap-body", "disk": "#disk-body", "lang": "#lang-body"}
HM_AREA = {key: area for key, _head, area in S_HOME.TILES}
# 这两张卡片点开时密钥框要露着（场景里选了要密钥的引擎 / 弹幕留意选了 Claude）：在展开区里、点得到
HM_KEYS = {"captions": ("#engine-key", "#engine-save"), "guard": ("#guard-key-row", "#guard-key", "#guard-key-save")}
HM_AREA_WITHIN = {"captions": ("#target-lang",), "flash": ("#flash-panel", "#flash-remind-card"), "share": ("#share-panel",)}


def _cols(w, n):
    """模块卡片、小结的数一排放几个：860 以上五张（只有四张时四张），600–859 三张，600 以下两张。"""
    if w >= 860:
        return 4 if n == 4 else 5
    return 3 if w >= 600 else 2


def _shown(items):
    return [m for m in items if _vis(m)]


def _rows(items, slack=2.0):
    """按 top 分行（差 slack 以内算一行），每行按 left 排。"""
    out = []
    for m in sorted(_shown(items), key=lambda x: (x["top"], x["left"])):
        if out and abs(out[-1][0]["top"] - m["top"]) <= slack:
            out[-1].append(m)
        else:
            out.append([m])
    return [sorted(r, key=lambda x: x["left"]) for r in out]


def _fits_text(m):
    """字不截断：不在框里滚、文字的外框不出元素的框。"""
    return m["scrollWidth"] <= m["clientWidth"] + 1 and m["textRight"] <= m["right"] + 1 and m["textLeft"] >= m["left"] - 1


class _Need:
    def __init__(self):
        self.problems = []

    def __call__(self, ok, what):
        if not ok:
            self.problems.append(what)

    def done(self, name=""):
        assert not self.problems, name + "\n" + "\n".join(self.problems)


def _hm_name(name):
    w, h = (int(x) for x in re.search(r"@(\d+)x(\d+)", name).groups())
    return w, h, name.endswith("-zh")


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", HM_GRID)
def test_home_general_rules(dom, name):
    """首页：十档宽度 × 中英 × 平常 / 最坏数据，卡片展开、行展开、小结、出错说明各场景同一套：窗口是约定的大小；整页不横向溢出，页面自己不滚
    （首页滚的是 #history）；状态条不溢出，字标露出、中英切换点得到，手机、闪购两颗小格首页没有，上一场没清的报警那颗在；
    取景框的东西（标题、输入框、开始、主播语言、品牌）露出、点得到、不出窗口，字不截断；从上到下的次序：小结、取景框、最近直播间、模块、记录与系统、
    上一场字幕、页脚；页脚在窗口最底、不盖住内容、滚到底以后最后一条字幕露得全；每个能点的东西滚到看得见都点得到。"""
    w, h, zh = _hm_name(name)
    result = dom.scan(name)
    top, reach, bottom = (_mark(result, n) for n in ("top", "reach", "bottom"))
    one, al = top["one"], top["all"]
    need = _Need()
    need((result["viewport"]["width"], result["viewport"]["height"]) == (w, h), "窗口不是 {}×{}：{}".format(w, h, result["viewport"]))
    doc = result["doc"]
    need(doc["scrollWidth"] <= doc["clientWidth"], "整页横向溢出 {}".format(doc))
    need(doc["scrollHeight"] <= doc["clientHeight"] + 1 and doc["scrollY"] == 0, "页面自己在滚（首页滚的是 #history）{}".format(doc))
    hist = one["#history"]
    need(_vis(hist) and hist["scrollHeight"] > hist["clientHeight"], "#history 该是滚的那一层、内容比它高 {}".format(hist))
    strip = one["#strip"]
    need(_vis(strip) and strip["scrollWidth"] <= strip["clientWidth"], "#strip 溢出 {}".format(strip))
    mark = one["#strip-wordmark"]
    need(_vis(mark) and mark["inView"] and "LiveCueDesk" in mark["text"], "状态条上首页的字标没露出 {}".format(mark))
    for sel in ("#lang-quick-zh", "#lang-quick-en"):
        m = one[sel]
        need(_vis(m) and m["inView"] and m["hit"] and _fits_text(m), "中英切换 {} 没露全或点不到 {}".format(sel, m))
    for sel in ("#share-btn", "#flash-btn"):
        need(not _vis(one[sel]), "首页状态条上不该有 {}（卡片代替了）{}".format(sel, one[sel]))
    alert = one["#alert-btn"]
    need(_vis(alert) and alert["inView"], "上一场没清的报警那颗小格该留着 {}".format(alert))
    # 取景框
    frame = one["#field-frame"]
    need(_vis(frame) and frame["right"] <= w + EDGE and frame["left"] >= -EDGE, "取景框出了窗口 {}".format(frame))
    title = one[".ff-head h2"]
    need(_vis(title) and _fits_text(title), "标题被截或不见 {}".format(title))
    for sel in ("#input-help-btn", "#room-input", "#start-btn", "#source-lang", "#brand-select"):
        m = one[sel]
        need(_vis(m) and m["left"] >= frame["left"] - EDGE and m["right"] <= frame["right"] + EDGE, "{} 没露出或出了取景框 {} / {}".format(sel, m, frame))
    inp, start = one["#room-input"], one["#start-btn"]
    need(inp and start and inp["right"] <= start["left"] + EDGE and abs(inp["top"] - start["top"]) < 8, "输入框和开始该在同一行、不重叠 {} / {}".format(inp, start))
    need(inp and inp["width"] >= 160, "输入框太窄 {}".format(inp))
    ver = one["#selfcheck-verdict"]
    need(_vis(ver) and _fits_text(one["#selfcheck-verdict-text"]), "自检结论没露全 {} {}".format(ver, one["#selfcheck-verdict-text"]))
    # 次序：小结（有才出）→ 取景框 → 最近直播间 → 模块 → 记录与系统 → 上一场字幕 → 页脚
    seq = [("#last-summary", True), ("#field-frame", False), ("#recent-rooms", False), ("#modules", False), ("#records", False), ("#prev-caps-head", False)]
    prev = None
    for sel, optional in seq:
        m = one[sel]
        if not _vis(m):
            need(optional or sel == "#recent-rooms", "{} 该露出 {}".format(sel, m))
            continue
        if prev:
            need(m["top"] >= prev[1]["bottom"] - 1, "{} 该在 {} 的下面：{} / {}".format(sel, prev[0], m, prev[1]))
        prev = (sel, m)
    caps = _shown(al[".cap"])
    need(len(caps) >= 3, "上一场留下的字幕该在 #history 里 {}".format(len(caps)))
    # 模块卡片：5/3/2 列
    tiles = _shown(al[".tile"])
    n_tiles = 4 if "tile4" in name else 5
    need(len(tiles) == n_tiles, "卡片该是 {} 张，实际 {} 张".format(n_tiles, len(tiles)))
    rows = _rows(al[".tile"])
    cols = _cols(w, n_tiles)
    if rows:
        need(len(rows[0]) == min(cols, n_tiles) and len(rows) == -(-n_tiles // cols), "卡片该 {} 列 {} 行，实际每行 {}".format(cols, -(-n_tiles // cols), [len(r) for r in rows]))
        widths = [m["width"] for r in rows for m in r]
        need(max(widths) - min(widths) <= 1.5, "每张卡片等宽 {}".format(widths))
        tilebox = one["#tiles"]
        need(all(m["left"] >= tilebox["left"] - 1 and m["right"] <= tilebox["right"] + 1 for r in rows for m in r), "卡片出了 #tiles")
    for sel in (".tile .tn", ".tile .tile-state", ".tile .tile-line"):
        for m in _shown(al[sel]):
            need(_fits_text(m), "卡片上的字被截 {} {}".format(sel, m))
    for sel in ("#records .set-name", "#records .set-value", ".recent-chip"):
        for m in _shown(al[sel]):
            need(_fits_text(m), "字被截 {} {}".format(sel, m))
    for m in _shown(al[".sp-opt"]):
        need(m["left"] >= frame["left"] - EDGE and m["right"] <= frame["right"] + EDGE, "主播语言 / 品牌那一组出了取景框 {}".format(m))
    # 点得到：滚到看得见再量
    for sel, items in reach["reach"].items():
        for m in _shown(items):
            if m["disabled"]:
                continue
            need(m["hit"], "{} 滚到看得见还是点不到（被 {} 盖着）{}".format(sel, m["over"], m))
            need(m["left"] >= -EDGE and m["right"] <= w + EDGE, "{} 出了窗口左右 {}".format(sel, m))
    # 页脚、滚到底
    b1, ball = bottom["one"], bottom["all"]
    foot, hist2 = b1[".copyright"], b1["#history"]
    need(_vis(foot) and foot["bottom"] <= h + EDGE and foot["top"] >= hist2["bottom"] - 1, "页脚该在 #history 下面、窗口最底 {} / {}".format(foot, hist2))
    need(abs(hist2["scrollTop"] + hist2["clientHeight"] - hist2["scrollHeight"]) <= 2, "没有滚到最底 {}".format(hist2))
    last = _shown(ball[".cap"])
    need(last and max(m["bottom"] for m in last) <= hist2["bottom"] + 1 and max(m["bottom"] for m in last) <= foot["top"] + 1,
         "滚到底，最后一条上一场字幕该在页脚上面、露得全 {} / {}".format(last[-1] if last else None, foot))
    need(foot["right"] <= w + EDGE and foot["scrollWidth"] <= foot["clientWidth"] + 1, "页脚溢出 {}".format(foot))
    need.done(name)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", [n for n in HM_GRID if n.startswith("hm-base") or n.startswith("hm-worst")])
def test_home_selfcheck_verdict_sits_in_the_top_right_corner_of_the_frame(dom, name):
    """自检结论在取景框右上角、点得到：右边贴着取景框的右边线、在取景框最上面一行；不压住标题和「？」；点它滚到「启动自检」那一行不在这里测（node 里钉着）。
    平常数据一行；最坏数据（自检失败 + 提醒）字最长，折行也不出框、不被挤掉。"""
    w, h, zh = _hm_name(name)
    result = dom.scan(name)
    one = _mark(result, "top")["one"]
    frame, ver, title, help_ = one["#field-frame"], one["#selfcheck-verdict"], one[".ff-head h2"], one["#input-help-btn"]
    need = _Need()
    need(_vis(ver) and ver["inView"] and ver["hit"], "自检结论没露出或点不到 {}".format(ver))
    need(frame["right"] - ver["right"] <= 4 and ver["right"] <= frame["right"] + EDGE, "自检结论该贴着取景框的右边 {} / {}".format(ver, frame))
    need(ver["top"] - frame["top"] <= 48 and ver["top"] >= frame["top"], "自检结论该在取景框最上面 {} / {}".format(ver, frame))
    need(ver["left"] >= frame["left"] + 0.3 * frame["width"] - 1 or w < 600, "自检结论太靠左（该在右半边）{} / {}".format(ver, frame))
    for other, label in ((title, "标题"), (help_, "「？」")):
        overlap_x = min(ver["right"], other["right"]) - max(ver["left"], other["left"])
        overlap_y = min(ver["bottom"], other["bottom"]) - max(ver["top"], other["top"])
        need(not (overlap_x > 1 and overlap_y > 1), "自检结论压住了{} {} / {}".format(label, ver, other))
    need.done(name)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_HOME.tile_names())
def test_home_tile_area_opens_right_under_its_own_row_at_full_width(dom, name):
    """卡片点开：只有一块展开区露着、就是这张卡片的；它在这张卡片所在那一行的正下方（同一行别的卡片在它上面、后面几行在它下面）、
    和卡片网格一样宽；展开区里的东西不横向溢出；字幕卡片里有「字幕译成」下拉、闪购里有闪购面板和「停止时提醒」、手机同看里有同看面板
    （挪过来的四样东西只有一份，在对的地方，点得到）。"""
    w, h, zh = _hm_name(name)
    key = re.match(r"hm-tile4?-(\w+)-", name).group(1)
    result = dom.scan(name)
    top, reach = _mark(result, "top"), _mark(result, "reach")
    one, al = top["one"], top["all"]
    need = _Need()
    areas = _shown(al[".tile-area"])
    need(len(areas) == 1, "展开区该恰好一块露着，实际 {} 块".format(len(areas)))
    want = one[HM_AREA[key]]
    need(_vis(want), "该露着的是 {}：{}".format(HM_AREA[key], want))
    if not (areas and _vis(want)):
        need.done(name)
    area, tilebox = want, one["#tiles"]
    tiles = _shown(al[".tile"])
    sel = [t for t in tiles if "sel" in t["cls"].split()]
    need(len(sel) == 1, "选中的卡片该恰好一张 {}".format([t["cls"] for t in tiles]))
    if sel:
        sel = sel[0]
        same = [t for t in tiles if abs(t["top"] - sel["top"]) <= 2]
        row_bottom = max(t["bottom"] for t in same)
        need(abs(area["top"] - row_bottom) <= 6, "展开区该紧贴在这一行卡片的下面：区顶 {}，这一行的底 {}".format(area["top"], row_bottom))
        for t in tiles:
            if abs(t["top"] - sel["top"]) <= 2:
                continue
            if t["top"] < sel["top"]:
                need(t["bottom"] <= area["top"], "前面几行的卡片该在展开区上面 {}".format(t))
            else:
                need(t["top"] >= area["bottom"] - 1, "后面几行的卡片该在展开区下面 {} / {}".format(t, area))
        idx = sorted(tiles, key=lambda t: (t["top"], t["left"])).index(sel)
        need(idx == [k for k, _h, _a in S_HOME.TILES if k != "flash" or "tile4" not in name].index(key), "选中的不是点的那一张 {}".format(idx))
    need(abs(area["left"] - tilebox["left"]) <= 1.5 and abs(area["right"] - tilebox["right"]) <= 1.5, "展开区该和卡片网格一样宽 {} / {}".format(area, tilebox))
    need(area["scrollWidth"] <= area["clientWidth"] + 1, "展开区里横向溢出 {}".format(area))
    need(area["bottom"] > area["top"] + 20, "展开区是空的 {}".format(area))
    if key == "captions":     # 「字幕译成」那几个字：搬进展开区时只搬了下拉也不行——标签要露着、字不截、右边不超出展开区
        label = one[".ctl-text"]
        need(_vis(label) and _fits_text(label) and label["width"] > 20, "「字幕译成」标签没露出、被截或太窄 {}".format(label))
        need(_vis(label) and label["opacity"] >= 0.99 and label["visibility"] == "visible",
             "「字幕译成」标签透明或不可见（opacity {} / visibility {}）{}".format((label or {}).get("opacity"), (label or {}).get("visibility"), label))
        need(_vis(label) and label["left"] >= area["left"] - 1 and label["right"] <= area["right"] + 1 and label["top"] >= area["top"] - 1,
             "「字幕译成」标签出了展开区 {} / {}".format(label, area))
        title, engine = one["#engine-title"], one["#engine-select"]     # 「翻译引擎」小标题：露着、字不截、在引擎下拉上面
        need(_vis(title) and _fits_text(title) and title["width"] > 20, "「翻译引擎」小标题没露出、被截或太窄 {}".format(title))
        need(_vis(title) and title["opacity"] >= 0.99 and title["visibility"] == "visible",
             "「翻译引擎」小标题透明或不可见（opacity {} / visibility {}）{}".format((title or {}).get("opacity"), (title or {}).get("visibility"), title))
        need(_vis(title) and _vis(engine) and title["bottom"] <= engine["top"] + 1, "「翻译引擎」小标题该在引擎下拉上面 {} / {}".format(title, engine))
        need(_vis(title) and title["left"] >= area["left"] - 1 and title["right"] <= area["right"] + 1 and title["top"] >= area["top"] - 1,
             "「翻译引擎」小标题出了展开区 {} / {}".format(title, area))
    for sel_id in HM_AREA_WITHIN.get(key, ()):
        m = one[sel_id]
        need(_vis(m) and m["left"] >= area["left"] - 1 and m["right"] <= area["right"] + 1 and m["top"] >= area["top"] - 1,
             "{} 该在这块展开区里 {} / {}".format(sel_id, m, area))
    for sel_id in HM_AREA_WITHIN.get(key, ())[:1]:
        for m in _shown(reach["reach"].get(sel_id, [])):
            need(m["hit"], "{} 滚到看得见点不到 {}".format(sel_id, m))
    for sel_id in HM_KEYS.get(key, ()):
        m = one[sel_id]
        need(_vis(m) and m["left"] >= area["left"] - 1 and m["right"] <= area["right"] + 1 and m["top"] >= area["top"] - 1,
             "{} 该露在这块展开区里（场景数据没把密钥框露出来，或被藏了）{} / {}".format(sel_id, m, area))
        if sel_id == "#guard-key-row":       # 行本身只看露着；点得到量的是里面的输入框和保存
            continue
        shown = _shown(reach["reach"].get(sel_id, []))
        need(shown, "{} 滚到看得见量不到".format(sel_id))
        for r in shown:
            need(r["hit"] and r["left"] >= -EDGE and r["right"] <= w + EDGE, "{} 滚到看得见点不到（被 {} 盖着）{}".format(sel_id, r["over"], r))
        if sel_id.endswith("-save"):
            need(all(_fits_text(r) for r in shown), "{} 字被截 {}".format(sel_id, shown))
    need.done(name)


# 四样会在直播和首页之间来回挪的东西，挪到哪个父元素里、排在哪个兄弟前面（app.js MOVABLES）。scan.js 的 out.movables 带每样的
# parent / next / prev（id，没有 id 的写 class 或标签名；没有这个兄弟是 ""）。node 测试的假页面没有静态的树，
# 这一条路只有真浏览器走得到
MOVED_LIVE = {"#target-lang-wrap": ("stage-head", "font-btn"), "#clear-btn": ("stage-head", ""),
              "#flash-panel": ("flash-cell", ""), "#share-panel": ("app-body", "switch-panel")}
MOVED_HOME = {"#target-lang-wrap": ("engine-body", None), "#clear-btn": ("prev-caps-head", ""),
              "#flash-panel": ("flash-area", "flash-remind-card"), "#share-panel": ("share-area", "")}


def _moved_problems(result, want, first=("#target-lang-wrap",)):
    problems = []
    for sel, (parent, nxt) in want.items():
        m = result["movables"][sel]
        if m is None:
            problems.append("{} 不在页面里".format(sel))
            continue
        if m["parent"] != parent:
            problems.append("{} 该在 #{} 里，实际在 {}".format(sel, parent, m["parent"]))
        if nxt is None:                        # 该是父元素里的第一个
            if m["prev"] != "":
                problems.append("{} 该是 #{} 里的第一个，前面还有 {}".format(sel, parent, m["prev"]))
        elif m["next"] != nxt:
            problems.append("{} 的下一个兄弟该是 {}，实际是 {!r}".format(sel, nxt or "（没有，排在最后）", m["next"]))
    return problems


@needs_chrome
@needs_mac
@pytest.mark.parametrize("lang", ("en", "zh"))
def test_moved_things_sit_before_the_right_sibling_while_live_and_on_the_home_page(dom, lang):
    """直播时：「字幕译成」在标题行里、下一个是字号按钮，清空按钮是标题行最后一个，闪购面板是闪购那一格里的最后一个，
    手机同看面板在整列里、下一个是换主播面板。首页时：「字幕译成」是字幕卡片展开区里的第一个，清空按钮在「上一场字幕」标题行里，
    闪购面板在闪购展开区里、下一个是「停止时提醒」，手机同看面板在手机同看展开区里。
    原来没有测试管排在哪个兄弟前面：把 app.js 里四处的兄弟都改成放到最后，node 测试一条不红。"""
    live = dom.scan("strip-base" + _suffix(1200, 800, lang))
    home = dom.scan("hm-base" + _suffix(1200, 800, lang))
    problems = ["直播：" + p for p in _moved_problems(live, MOVED_LIVE)] + ["首页：" + p for p in _moved_problems(home, MOVED_HOME)]
    assert not problems, "\n".join(problems)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_HOME.row_names())
def test_home_record_row_opens_in_place(dom, name):
    """「记录与系统」每一行：点开就地展开——内容在这一行的下面、别的行在它后面、宽度不超出这一栏、不横向溢出；行名和摘要字不截断。"""
    w, h, zh = _hm_name(name)
    key = re.match(r"hm-row-(\w+)-", name).group(1)
    result = dom.scan(name)
    one, al = _mark(result, "top")["one"], _mark(result, "top")["all"]
    need = _Need()
    body, recs = one[HM_BODY[key]], one["#records"]
    heads = _shown(al["#records .set-row"])
    need(len(heads) == 5, "该有五行 {}".format(len(heads)))
    need(_vis(body), "{} 没展开 {}".format(HM_BODY[key], body))
    if _vis(body) and len(heads) == 5:
        order = [k for k, _h in S_HOME.ROWS]
        head = heads[order.index(key)]
        need(body["top"] >= head["bottom"] - 1 and body["top"] - head["bottom"] <= 40, "内容该在这一行的下面 {} / {}".format(body, head))
        for later in heads[order.index(key) + 1:]:
            need(later["top"] >= body["bottom"] - 1, "后面的行该在内容下面 {} / {}".format(later, body))
        need(body["left"] >= recs["left"] - 1 and body["right"] <= recs["right"] + 1, "内容出了这一栏 {} / {}".format(body, recs))
        need(body["scrollWidth"] <= body["clientWidth"] + 1, "内容横向溢出 {}".format(body))
    need.done(name)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_HOME.summary_names())
def test_home_summary_card_shows_the_five_figures_in_all_three_states(dom, name):
    """播完的小结卡片三种样子：等（空心灯 + 正在整理这一场的概况…，没有数，「打开每场回顾」点不了）、齐（五个数、头一行写开始–结束）、缺（缺的写「—」、
    不写结束时间、多一句说明）；五个数 860 以上一排五个、600–859 三个（没有闪购记录、只有四个数时两个一排）、600 以下两个；字不截断；两个按钮点得到；卡片在取景框上面；账号是这一场的。"""
    w, h, zh = _hm_name(name)
    kind = re.match(r"hm-sum-(\w+)-", name).group(1)
    result = dom.scan(name)
    one, al = _mark(result, "top")["one"], _mark(result, "top")["all"]
    reach = _mark(result, "reach")["reach"]
    need = _Need()
    card = one["#last-summary"]
    need(_vis(card) and card["right"] <= w + EDGE, "小结卡片没出来或出了窗口 {}".format(card))
    if not _vis(card):
        need.done(name)
    frame = one["#field-frame"]
    need(card["bottom"] <= frame["top"] + 1, "小结卡片该在取景框上面 {} / {}".format(card, frame))
    need(_vis(one["#sum-title"]) and _fits_text(one["#sum-title"]), "小结标题 {}".format(one["#sum-title"]))
    handle = one["#sum-handle"]
    need(_vis(handle) and handle["text"].startswith("@") and _fits_text(handle), "账号该是 @ 开头、露全 {}".format(handle))
    for m in _shown(al[".sum-acts .btn"]):
        need(_fits_text(m), "按钮的字被截 {}".format(m))
    for sel in ("#sum-open-transcript", "#sum-open-recap"):
        for m in _shown(reach.get(sel, [])):
            need(m["left"] >= -EDGE and m["right"] <= w + EDGE and (m["disabled"] or m["hit"]), "{} 出了窗口或点不到 {}".format(sel, m))
    figs = _shown(al["#sum-figs .fig"])
    if kind == "wait":
        need(_vis(one["#sum-wait"]) and not _vis(one["#sum-figs"]), "等的样子：只有等待那一行，没有数 {} {}".format(one["#sum-wait"], one["#sum-figs"]))
        need(one["#sum-open-recap"]["disabled"], "等的时候「打开每场回顾」点不了")
        need(not _vis(one["#sum-when"]), "等的时候头一行不写时间 {}".format(one["#sum-when"]))
        need(_fits_text(one["#sum-wait"]), "等待那一行被截 {}".format(one["#sum-wait"]))
    else:
        need(not _vis(one["#sum-wait"]) and _vis(one["#sum-figs"]), "该有五个数、没有等待那一行")
        count = 5 if kind == "full" else 4          # 没有闪购记录的场次不出「闪购续开」那一格
        need(len(figs) == count, "该有 {} 个数 {}".format(count, len(figs)))
        rows = _rows(al["#sum-figs .fig"])
        if rows:
            per_row = 2 if count == 4 and 600 <= w < 860 else min(_cols(w, 5), count)   # 只有四个数时，600–859 按 2×2 排
            need(len(rows[0]) == per_row, "该一排 {} 个，实际每行 {}".format(per_row, [len(r) for r in rows]))
        for sel in ("#sum-figs .k", "#sum-figs .v"):
            for m in _shown(al[sel]):
                need(_fits_text(m), "{} 被截 {}".format(sel, m))
        values = [m["text"] for m in _shown(al["#sum-figs .v"])]
        need(len(values) == count and all(values), "每个数都该有字 {}".format(values))
        when = one["#sum-when"]
        if kind == "full":
            need("\u2014" not in "".join(values), "齐的不该有「—」{}".format(values))
            need(_vis(when) and ("\u2013" in when["text"] or "-" in when["text"]), "齐的头一行该写 开始–结束 {}".format(when))
            need(not _vis(one["#sum-note"]), "齐的不该有说明 {}".format(one["#sum-note"]))
        else:
            need(values[0] == "\u2014", "缺的：时长写「—」{}".format(values))
            need(not _vis(when) or "\u2013" not in when["text"], "缺的不写结束时间 {}".format(when))
            need(_vis(one["#sum-note"]) and _fits_text(one["#sum-note"]), "缺的该多一句说明 {}".format(one["#sum-note"]))
    need.done(name)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_HOME.error_names())
def test_home_long_error_text_unfolds_without_hiding_the_start_button(dom, name):
    """出错的长说明（4003110 那句）展开「详情」：横幅在窗口里、不横向溢出、按钮点得到；展开以后输入框和开始照样露出、点得到、没被横幅盖住。"""
    w, h, zh = _hm_name(name)
    result = dom.scan(name)
    one = _mark(result, "top")["one"]
    reach = _mark(result, "reach")["reach"]
    need = _Need()
    banner, more = one["#status-banner"], one[".banner-more"]
    need(_vis(banner) and banner["right"] <= w + EDGE and banner["left"] >= -EDGE, "横幅没露出或出了窗口 {}".format(banner))
    need(banner["scrollWidth"] <= banner["clientWidth"] + 1, "横幅横向溢出 {}".format(banner))
    need(_vis(more) and _fits_text(more), "「详情」按钮 {}".format(more))
    need(more and more["expanded"] == "true", "没展开 {}".format(more))
    for m in _shown(reach.get(".banner-more", [])):
        need(m["hit"], "展开 / 收起的按钮点不到 {}".format(m))
    for sel in ("#start-btn", "#room-input"):
        for m in _shown(reach[sel] if sel in reach else []):
            need(m["hit"], "{} 被盖住了 {}".format(sel, m))
    cond, hist = one["#conditions"], one["#history"]
    need(_vis(cond) and cond["bottom"] <= hist["top"] + 1, "状态行压住了首页 {} / {}".format(cond, hist))
    need(cond["height"] <= 0.4 * h + 70, "状态行最高占窗口四成，再多在里面滚（展开的长说明别把整页撑高）{}".format(cond))
    need.done(name)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_HOME.details_names())
def test_home_details_all_unfolded(dom, name):
    """详情全部点开（自检新旧两种行、两条持续提示、状态横幅）：每颗 .dtl-btn 都真的展开了、字不截断、滚到看得见点得到；
    详情块露出来、不横向溢出；标准的一行圆点和名称同一列、右边对齐，每行至少 32px。"""
    result = dom.scan(name)
    got, reach = _mark(result, "open"), _mark(result, "reach")["reach"][".dtl-btn"]
    need = _Need()
    buttons, bodies = _shown(got["all"][".dtl-btn"]), _shown(got["all"][".dtl-body"])
    need(len(buttons) >= 7, "至少七颗：自检四行、两条提示、状态横幅，现在 {}".format(len(buttons)))
    need(len(bodies) == len(buttons), "详情块 {} 个、按钮 {} 颗".format(len(bodies), len(buttons)))
    for m in buttons:
        # 按种类分，不按有没有字分：带字的按钮丢了字也要红；只有箭头的按钮（没有 dtl-word）没有文字外框
        fits = _fits_text(m) if "dtl-word" in m["cls"].split() else m["scrollWidth"] <= m["clientWidth"] + 1
        need(m["expanded"] == "true" and fits, "没展开或字截断了 {}".format(m))
        need(m["width"] >= 24 and m["height"] >= 24, "点得到的地方小于 24×24 {}".format(m))
    for m in _shown(reach):
        need(m["hit"], "点不到 {}".format(m))
    for m in bodies + _shown(got["all"][".ln-value"]):
        need(m["scrollWidth"] <= m["clientWidth"] + 1, "横向溢出 {}".format(m))
    lines, heads = _shown(got["all"][".ln"]), _shown(got["all"][".ln-head"])
    need(len(lines) == 5 and len({(round(m["left"]), round(m["right"])) for m in heads}) == 1, "五行该左右对齐 {}".format(heads))
    need(all(m["height"] >= 32 for m in lines), "一行不到 32px {}".format(lines))
    need.done(name)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_HOME.dots_names())
def test_home_captions_card_third_line_breaks_only_at_the_dot(dom, name):
    """「字幕」卡片第三行按「·」分段：放得下一整行的段不从中间折开；五张卡片等高，里面不横向溢出。"""
    got = _mark(dom.scan(name), "top")["all"]
    tiles, lines, parts = _shown(got[".tile"]), _shown(got[".tile .tile-line"]), _shown(got[".tile .dot-part"])
    need = _Need()
    need(len(tiles) == 5 and max(m["height"] for m in tiles) - min(m["height"] for m in tiles) <= 1, "五张卡片该等高 {}".format([m["height"] for m in tiles]))
    for m in tiles + lines + parts:
        need(m["scrollWidth"] <= m["clientWidth"] + 1, "横向溢出 {}".format(m))
    need(parts, "第三行没分段")
    full = max(m["width"] for m in lines)
    for m in parts:                      # 只有比一整行还宽的那一段（英文「Local model not downloaded」）才在自己里面换行
        need(m["height"] <= 1.5 * m["lh"] or m["width"] >= full - 1, "放得下的一段自己折行了 {}".format(m))
    need.done(name)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_HOME.zipnote_names())
def test_home_zip_update_details_button_stays_on_the_right(dom, name):
    got = _mark(dom.scan(name), "top")["one"]
    head, btn = got[".update-zip-note .ln-head"], got[".update-zip-note .dtl-btn"]
    assert _vis(head) and _vis(btn), (head, btn)
    assert abs(head["right"] - btn["right"]) <= 1, "「详情」没靠右 {} / {}".format(btn, head)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_HOME.badurl_names())
def test_home_unrecognized_address_shows_its_hint_under_the_input(dom, name):
    """输入框里填认不出的字、点开始：输入框下面的就地提示（#room-input-error）露出、在取景框里、字不截断、没盖住开始按钮，点开始 / 输入框照样点得到。"""
    w, h, zh = _hm_name(name)
    result = dom.scan(name)
    mk = _mark(result, "bad")
    one, reach = mk["one"], mk["reach"]
    need = _Need()
    err, frame, start, field = one["#room-input-error"], one["#field-frame"], one["#start-btn"], one["#room-input"]
    need(_vis(err) and "hidden" not in err["cls"].split() and err["text"], "输错地址的提示没露出 {}".format(err))
    need(_vis(err) and err["opacity"] >= 0.99 and err["visibility"] == "visible", "输错地址的提示透明或不可见（opacity {} / visibility {}）{}".format((err or {}).get("opacity"), (err or {}).get("visibility"), err))
    need(_vis(frame) and _vis(start) and _vis(field), "取景框 / 开始 / 输入框没露出 {} {} {}".format(frame, start, field))
    if _vis(err) and _vis(frame):
        need(err["left"] >= frame["left"] - 1 and err["right"] <= frame["right"] + 1 and err["top"] >= frame["top"] - 1 and err["bottom"] <= frame["bottom"] + 1,
             "提示出了取景框 {} / {}".format(err, frame))
        need(_fits_text(err), "提示的字被截断 {}".format(err))
        need(err["scrollHeight"] <= err["clientHeight"] + 1, "提示里的字被藏了一截 {}".format(err))
        if _vis(start):
            apart = err["right"] <= start["left"] + 1 or err["left"] >= start["right"] - 1 or err["bottom"] <= start["top"] + 1 or err["top"] >= start["bottom"] - 1
            need(apart, "提示盖住了开始按钮 {} / {}".format(err, start))
    for sel in ("#room-input-error", "#start-btn"):
        for m in _shown(reach.get(sel, [])):
            need(m["hit"], "{} 点不到（被 {} 盖着）{}".format(sel, m["over"], m))
    need.done(name)


@needs_chrome
@needs_mac
@pytest.mark.parametrize("name", S_HOME.offline_names())
def test_home_offline_has_two_stages_and_stays_clickable(dom, name):
    """和本机后台断开（真等满 20 秒）：连着时没有两个类；第一秒起 body.reconnecting（自检结论的下划线去掉）；满 20 秒 body.offline：自检结论、
    每张卡片的状态字写成「—」（字号 0 + 伪元素），灯是虚线圈，「记录与系统 > 启动自检」那一行的摘要同样；两段里「开始」点不了（断线）、
    卡片和自检结论照样点得到；状态条、整页不溢出。"""
    w, h, zh = _hm_name(name)
    result = dom.scan(name)
    live, early, late = (_mark(result, n) for n in ("live", "early", "late"))
    classes = lambda m: set(m["body"].split())                    # noqa: E731
    need = _Need()
    need(not ({"reconnecting", "offline"} & classes(live)), "连着时不该有断线的类 {}".format(live["body"]))
    need("reconnecting" in classes(early) and "offline" not in classes(early), "第一段：只有 reconnecting {}".format(early["body"]))
    need("offline" in classes(late) and "reconnecting" not in classes(late), "第二段：只有 offline {}".format(late["body"]))
    vtext = lambda m: m["one"]["#selfcheck-verdict-text"]         # noqa: E731
    need(vtext(live)["fontSize"] > 0 and vtext(live)["td"] != "none", "连着时自检结论带下划线、有字 {}".format(vtext(live)))
    need(vtext(early)["fontSize"] > 0 and vtext(early)["td"] == "none", "第一段：自检结论去掉下划线、字还在 {}".format(vtext(early)))
    need(vtext(late)["fontSize"] == 0, "第二段：自检结论的字换成「—」（字号 0 + 伪元素）{}".format(vtext(late)))
    need(live["one"]["#selfcheck-verdict-lamp"]["bs"] != "dashed" and late["one"]["#selfcheck-verdict-lamp"]["bs"] == "dashed",
         "第二段自检结论的灯该是虚线圈 {} / {}".format(live["one"]["#selfcheck-verdict-lamp"]["bs"], late["one"]["#selfcheck-verdict-lamp"]["bs"]))
    states = lambda m: _shown(m["all"][".tile .tile-state"])      # noqa: E731
    need(len(states(live)) == 5 and all(s["fontSize"] > 0 for s in states(live)), "连着时五张卡片都有状态字 {}".format(states(live)))
    need(len(states(late)) == 5 and all(s["fontSize"] == 0 for s in states(late)), "第二段卡片的状态字都写成「—」{}".format(states(late)))
    need(all(m["bs"] == "dashed" for m in _shown(late["all"][".tile .lamp"])) and len(_shown(late["all"][".tile .lamp"])) == 5,
         "第二段卡片的灯都是虚线圈 {}".format(late["all"][".tile .lamp"]))
    need(late["one"]["#sc-summary"]["fontSize"] == 0, "第二段「启动自检」那一行的摘要写「—」{}".format(late["one"]["#sc-summary"]))
    for stage, label in ((early, "第一段"), (late, "第二段")):
        o = stage["one"]
        need(o["#start-btn"]["disabled"], "{}「开始」该点不了 {}".format(label, o["#start-btn"]))
        need(o["#strip"]["scrollWidth"] <= o["#strip"]["clientWidth"], "{}状态条溢出 {}".format(label, o["#strip"]))
        ver = o["#selfcheck-verdict"]
        need(_vis(ver) and ver["inView"] and ver["hit"] and not ver["disabled"] and not ver["cmdLock"], "{}自检结论该照样点得到 {}".format(label, ver))
        for t in _shown(stage["all"][".tile"]):
            if t["inView"]:
                need(t["hit"] and not t["disabled"] and not t["cmdLock"], "{}卡片该照样点得到 {}".format(label, t))
    need.done(name)


# ---- 不开 Chrome 的用例（平时照常跑） --------------------------------------------------------

def test_the_scan_is_opt_in():
    """没设 TLT_DOM_SCAN=1 就不开 Chrome：直播转写进行中的机器上跑全套测试也不会起浏览器。"""
    assert skip_reason({}) is not None
    assert skip_reason({"TLT_DOM_SCAN": "0"}) is not None


def _fake_exe(path):
    path.write_text("", encoding="utf-8")
    path.chmod(0o755)
    return path


def test_find_chrome_prefers_tlt_chrome(tmp_path, monkeypatch):
    fake = _fake_exe(tmp_path / "fake-chrome.exe")
    fallback = _fake_exe(tmp_path / "fake-fallback.exe")
    # 候选名单换成 tmp 里的一个真文件：结果与跑测试那台机器装没装 Chrome 无关
    monkeypatch.setattr(sys.modules[__name__], "CHROME_NAMES", (str(fallback),))
    assert Path(find_chrome({"TLT_CHROME": str(fake)})) == fake
    # TLT_CHROME 指向不存在的文件：跳过它，接着找名单里的下一个
    assert Path(find_chrome({"TLT_CHROME": str(tmp_path / "missing")})) == fallback
    assert Path(find_chrome({})) == fallback
    monkeypatch.setattr(sys.modules[__name__], "CHROME_NAMES", ())
    assert find_chrome({"TLT_CHROME": str(tmp_path / "missing")}) is None
    assert find_chrome({}) is None


def test_scenarios_carry_real_backend_text_and_the_chinese_data(tmp_path):
    built = S.build(tmp_path)
    assert set(EN_SCENARIOS + (S.CONTROL_ZH,)) <= set(built)
    for name, sc in built.items():
        assert sc["page"] in PAGE_FILES and sc["size"][0] > 0, name
        assert json.loads(json.dumps(sc)) == sc, name        # scenario.js 里原样可用
        if sc["page"] == "desktop":
            hello = sc["messages"][0]
            assert hello["type"] == "hello", name
            # 语言行要露出来（spec §3.4）；本页和服务端语言一致，页面不会自己重载
            assert hello["config"]["ui_lang"] == sc["lang"], name
            assert hello["config"]["ui_lang_available"] is True, name
    live = built["live-full"]["messages"]
    history = [m["type"] for m in live if m["type"] in ("caption", "session_break")]
    # 场次分隔线要画出来：它前面得已经有字幕卡片（web/session-divider.js）
    assert history.index("session_break") > 0 and history[0] == "caption"
    config = live[0]["config"]
    assert config["incidents"]["session:clock_gap"]["text"]            # _check_clock_gap
    assert config["viewer"]["on"] and config["viewer"]["note"]         # share_note
    assert config["active_brand"]["name"] == S.BRAND_ZH
    assert [m["level"] for m in live if m["type"] == "health"] == ["lagging", "ok", "degraded"]
    whys = {m["alert_id"]: m["why"] for m in live if m["type"] == "alert_update"}
    assert sorted(whys) == [2, 3] and whys[2] and whys[3] and whys[2] != whys[3]   # _translate_alert
    assert any(m.get("translated") == S.CAPTION_ZH for m in live if m["type"] == "caption")
    fail = built["home-selfcheck-fail"]["messages"][0]["config"]
    assert fail["selfcheck"]["summary"]["fail"] >= 1 and fail["incidents"]["selfcheck"]["text"]
    assert fail["engine"]["note"] and fail["update_check"]["note"]
    assert {i["kind"] for i in fail["disk"]["items"]} >= {"hf", "ollama", "logs"}
    assert built["error-4003110"]["messages"][0]["config"]["status"]["detail"]
    phone = built["phone-live"]["messages"]
    assert phone[0]["type"] == "viewer_hello" and phone[-1] == {"type": "status", "state": "ended"}
    for msg in phone:                       # 每条后端文字都带派生的英文字段
        if msg["type"] == "incident":
            assert "text_en" in msg
        if msg["type"] == "alert":
            assert "why_en" in msg
    assert built["phone-local-en"]["page_lang"] == "zh"
    assert built["phone-local-en"]["storage"] == {"tlt.viewer.lang": "en"}


def test_bad_session_scenarios_carry_the_stream_notices(tmp_path):
    """不开 Chrome：坏场次的两个场景确实带着生产代码写的提示（覆盖率、无声、时钟跳变）、V2 到了上限那句
    重连状态，和让底部角标出现的 stats 数字。"""
    built = S.build(tmp_path)
    bad = built["live-bad"]["messages"]
    incidents = bad[0]["config"]["incidents"]
    assert incidents["session:audio_rate"]["text"].startswith(
        "Stream audio: 30% received · Rest not checked for banned terms\nMeasured over the last 5 min.")
    assert incidents["session:clock_gap"]["text"]
    stats = [m for m in bad if m["type"] == "stats"]
    assert stats and stats[-1]["coverage_low"] is True and stats[-1]["coverage_pct"] == 31
    quiet = built["reconnect-no-audio"]["messages"][0]["config"]
    assert quiet["incidents"]["session:no_audio"]["text"].startswith(
        "Stream audio: Nothing received for 5 min · Not checked for banned terms\n")
    assert quiet["status"]["detail"] == ("Live stream: Interrupted. Reconnecting in 8 sec…\n"
                                         "Looking up the stream URL again in 2 min.\nInterruption 7 this session.")


def test_guard_scenarios_carry_the_data_the_page_needs(tmp_path):
    """不开 Chrome：弹幕留意的场景确实带着守卫的状态、事件、名单、带标记的弹幕，和实时的那两条（时刻在页面真实
    时钟之后，顶部条才会弹出）；英文和中文对照页是同一批数据。"""
    built = S.build(tmp_path)
    assert set(S.GUARD_NAMES + S.GUARD_ZH) <= set(built)
    live = built["live-guard"]["messages"]
    config = live[0]["config"]
    assert config["guard_state"]["status"] == "rules" and config["guard_state"]["streamer"] == S.STREAMER
    assert len(config["guard_events"]) == 5 and len(config["guard_marked"]) == 3
    assert all(len(m["uid"]) == 19 for m in live if m["type"] == "comment" and m.get("uid"))
    replayed = [m for m in live if m["type"] == "comment" and m.get("replay")]
    assert {m["guard"]["lvl"] for m in replayed if "guard" in m} == {"alert", "amber"}
    fresh = [m for m in live if m["type"] in ("guard_event", "comment") and not m.get("replay")]
    assert fresh and all((m.get("ev") or m)["ts"] > S.NOW + 5 * 365 * 86400 for m in fresh)
    assert built["home-guard"]["messages"][0]["config"]["guard_state"]["status"] == "no_sdk"
    assert built["live-guard-tripped"]["messages"][0]["config"]["guard_state"]["status"] == "tripped"
    for name in S.GUARD_NAMES:
        assert built[name + "-zh"]["lang"] == "zh" and built[name]["lang"] == "en"
        assert built[name + "-zh"]["clicks"] == built[name]["clicks"]
        assert built[name + "-zh"]["messages"][0]["config"].get("guard_events") == \
            built[name]["messages"][0]["config"].get("guard_events")


def test_the_layout_scenarios_exist_with_the_sizes_and_worst_data_they_claim(tmp_path):
    """不开 Chrome：新界面的版面场景名单和造出来的一致；每个断点两侧各一档（599/600、859/860、959/960、1199/1200）加默认 1200×800、
    1000×760、最小 420×480，中英文各一份，平常数据、最坏数据各一份；最坏数据真的是最坏的（24 字符账号、12 人、11 条报警、已停止 14、
    浮窗开着、目标语言补一项、已播两位数小时）；最坏数据和平常数据只差这几处。"""
    built = S.build(tmp_path)
    widths = {w for w, _ in S.SIZES}
    for pair in S_LAYOUT.BREAKS:
        assert set(pair) <= widths, pair
    strip_widths = {w for w, _ in STRIP_SIZES}
    for pair in S_LAYOUT.BREAKS + S_LAYOUT.EXTRA_BREAKS:           # 网页里每处用窗口宽度写的分界，两侧都量（619/620、659/660、719/720、979/980、999/1000 也在）
        assert set(pair) <= strip_widths, pair
    for edge in (619, 620, 659, 660, 719, 720, 979, 980, 999, 1000):
        assert edge in strip_widths, edge
    assert {(1200, 800), (1000, 760), (420, 480)} <= set(S.SIZES)
    names = set()
    for fn in (S_LAYOUT.bar_names, S_LAYOUT.scroll_names, S_LAYOUT.cond_names, S_LAYOUT.dock_names, S_LAYOUT.dockfull_names, S_LAYOUT.sheet_names,
               S_LAYOUT.armed_names, S_LAYOUT.stop_names, S_LAYOUT.offline_names, S_LAYOUT.sheet_red_names, S_LAYOUT.sheet_late_names,
               S_LAYOUT.sheet_home_cond_names, S_LAYOUT.fade_names, S_LAYOUT.tail_cmt_names, S_LAYOUT.tail_dock_names,
               S_LAYOUT.tail_connecting_names, S_LAYOUT.tail_flash_names, S_LAYOUT.tail_seen_names, S_LAYOUT.tail_wrap_names,
               S_LAYOUT.strip_fail_names, S_LAYOUT.sheet_share_bad_names):
        names |= set(fn())
    # 手机同看没开成、没读到地址：载荷是后端真的会发的那种，字和扫描里要的一样
    for name in S_LAYOUT.strip_fail_names() + S_LAYOUT.sheet_share_bad_names():
        state, lang = built[name]["messages"][0]["config"]["viewer"], built[name]["lang"]
        kind = "noip" if "-noip" in name else "fail"
        assert state["on"] is (kind == "noip") and state["url"] is None and built[name]["size"] == list(S_LAYOUT.SHARE_BAD_SIZE), name
        assert state["note"] == SHARE_BAD_TEXT[kind][lang] and state["note_detail"].startswith(SHARE_BAD_DETAIL[kind][lang]), (name, state)
    names.add("tail-chip@1200x800")
    for family in S_LAYOUT.FAMILIES:
        for lang in ("en", "zh"):
            for w, h in STRIP_SIZES:
                name = family + "@{}x{}".format(w, h) + ("-zh" if lang == "zh" else "")
                names.add(name)
                assert built[name]["size"] == [w, h] and built[name]["lang"] == lang, name
    assert names <= set(built), sorted(names - set(built))
    assert set(S_LAYOUT.english_names()) <= set(built)
    worst, base = built["strip-worst@1200x800"], built["strip-base@1200x800"]
    config = worst["messages"][0]["config"]
    assert len(S.WORST_HANDLE) == 24 and config["room_url"].endswith("@{}/live".format(S.WORST_HANDLE))
    assert config["alerts_session"]["total"] == 11
    if "viewers" in config["viewer"]:
        assert config["viewer"]["viewers"] == 12
    assert config["float_window"]["open"] is True and config["target_lang"] == S.EXTRA_TARGET
    assert sum(1 for p in config["flash_sale"]["products"] if p["state"] == "stopped") == 14
    assert time.time() - config["session_started_at"] > 36 * 3600
    assert base["messages"][0]["config"]["target_lang"] != S.EXTRA_TARGET
    assert sum(1 for m in worst["messages"] if m["type"] == "alert") == 11


def test_the_float_button_scenario_differs_from_live_full_only_by_the_config_key(tmp_path):
    built = S.build(tmp_path)
    full, float_ = built["live-full"], built["live-float"]
    assert full["messages"][0]["config"].get("float_window") is None
    assert float_["messages"][0]["config"]["float_window"] == {"available": True, "open": False}
    stripped = json.loads(json.dumps(float_))
    del stripped["messages"][0]["config"]["float_window"]
    stripped["name"] = full["name"]
    assert stripped == full


def test_the_flash_scenarios_differ_from_their_base_only_by_the_config_key_and_the_first_click(tmp_path):
    """不开 Chrome：每个带闪购按钮的场景和它的底本只差 hello 里的 config.flash_sale 和打头的那一下 #flash-btn。
    flash_sale 是生产代码（flash_sale.StatusTracker）从契约样例 tests/fixtures/flash_sale/running.json 规整出来、
    计满 60 秒后的样子：有卡住的商品（后端排在最前）、有没看过的 ❌ 记录，按钮是变色的样子；倒计时的时刻在「现在」之后。
    每档宽度都有。"""
    built = S.build(tmp_path)
    pairs = {"live-flash": "live-float", "home-flash": "home-idle", "home-flash-zh": "home-zh"}
    now_ms = time.time() * 1000
    for name, base in pairs.items():
        sc = built[name]
        state = sc["messages"][0]["config"]["flash_sale"]
        assert state["conn"] == "ok" and state["attention"] == ["stuck"] and state["stuck_count"] == 1
        assert state["products"][0]["stuck"] is True and state["products"][0]["state"] == "stopped"
        assert any(a["level"] == "warn" and a["text"].startswith("❌") for a in state["alerts"])
        assert any(a["text"] == S.FLASH_ZH_ALERT for a in state["alerts"])
        live = [p for p in state["products"] if p["state"] == "live"]
        assert live and all(p["ends_ms"] > now_ms for p in live)
        assert sc["clicks"][0] == "#flash-btn"
        stripped = json.loads(json.dumps(sc))
        del stripped["messages"][0]["config"]["flash_sale"]
        stripped["name"] = base
        stripped["clicks"] = stripped["clicks"][1:]
        assert stripped == built[base], name
        assert "flash_sale" not in built[base]["messages"][0]["config"]
    assert set(S.DESKTOP_MEASURE) >= {"#flash-btn", "#flash-btn .chip-name", "#font-btn", "#font-ctl"}
    for base in ("home-flash", "home-flash-zh"):
        for width, height in S.SIZES:
            assert built["{}@{}x{}".format(base, width, height)]["size"] == [width, height]
    assert "live-flash" in S.DESKTOP_EN and "home-flash" in S.DESKTOP_EN


def test_the_flash_control_scenarios_differ_from_live_float_only_where_they_say(tmp_path):
    """不开 Chrome：flash-ctl-* 和它的底本（英文 live-float、中文满编 live-float-zh）只差 hello 里的 config.flash_sale、
    点击（只点开闪购浮层，armed 再点一下「开始」）、窗口（默认 1000px）、要量的元素，rejected 另在最后多一条
    flash_control_result。config.flash_sale 是 StatusTracker 规整的、attention 是 flash_sale.attention 算的；各种类的
    状态确实是它说的样子（queued 和 idle 只差 stop_pending）；每个种类在 FLASH_CTL_EXPECT / FLASH_CTL_TEXT 里都有预期；
    英文的几份都进了 G10 的扫描。
    gated 以外 hello 里都带开闸的 flash_start_enabled: true，gated 没有（闸关着的样子）。"""
    from app import flash_sale

    built = S.build(tmp_path)
    assert set(FLASH_CTL_EXPECT) == set(FLASH_CTL_TEXT) == set(S.FLASH_CTL_KINDS)
    assert set(S.FLASH_CTL_NAMES) <= set(S.DESKTOP_EN) and set(S.FLASH_CTL_NAMES) <= set(EN_SCENARIOS)
    states = {}
    for kind in S.FLASH_CTL_KINDS:
        for lang, base in (("en", "live-float"), ("zh", "live-float-zh")):
            sc = built[_flash_ctl_name(kind, lang)]
            assert sc["lang"] == lang and sc["page"] == "desktop"
            assert sc["size"] == list(S.FLASH_CTL_SIZE) and sc["size"][0] == 1000
            assert sc["clicks"] == ["#flash-btn"] + (["#flash-start"] if kind == "armed" else [])
            assert set(S.FLASH_CTL_MEASURE) <= set(sc["measure"]) and set(S.DESKTOP_MEASURE) <= set(sc["measure"])
            state = sc["messages"][0]["config"]["flash_sale"]
            assert state["conn"] == ("unreachable" if kind == "unreachable" else "ok") and state["attention"] == flash_sale.attention(state), kind
            assert not [a for a in state["alerts"] if a["level"] == "error" or a["text"].startswith("❌")], kind
            assert kind == "unreachable" and state["alerts"] == [] or any(a["text"] == S.FLASH_ZH_ALERT for a in state["alerts"]), kind
            states.setdefault(kind, state)
            assert state == states[kind], "{}：两种语言的状态不一样".format(kind)
            stripped = json.loads(json.dumps(sc))
            del stripped["messages"][0]["config"]["flash_sale"]
            gate = stripped["messages"][0]["config"].pop("flash_start_enabled", None)
            assert gate is (None if kind == "gated" else True), kind
            if kind == "rejected":
                assert stripped["messages"].pop() == S.FLASH_CTL_REJECT
            for key in ("name", "clicks", "size", "measure"):
                stripped[key] = built[base][key]
            assert stripped == built[base], kind
    assert states["unreachable"]["products"] == [] and states["unreachable"].get("app_found") is not False
    versions = {kind: states[kind]["app_version"] for kind in S.FLASH_CTL_KINDS if kind != "unreachable"}
    assert versions.pop("old") == S.FLASH_CTL_OLD_VERSION and set(versions.values()) == {S.FLASH_CTL_VERSION}
    for kind in ("idle", "armed", "rejected", "old", "queued"):
        assert (states[kind]["running"], states[kind]["paused_reason"]) == (False, "not_started"), kind
    # queued 和 idle 只差 stop_pending（闪购助手 0.10 起的键；样例里没有它，规整后是 None）
    assert states["queued"]["stop_pending"] is True and states["queued"]["attention"] == []
    assert {kind for kind in S.FLASH_CTL_KINDS if states[kind]["stop_pending"] is not None} == {"queued"}
    for key in ("running", "paused_reason", "page", "control", "attention", "app_version", "stale"):
        assert states["queued"][key] == states["idle"][key], "queued 和 idle 只差 stop_pending：" + key
    assert states["running"]["running"] is True and states["running"]["paused_reason"] is None
    for key in ("running", "paused_reason", "page", "control", "attention", "app_version", "stale"):
        assert states["gated"][key] == states["running"][key], "gated 和 running 只差发布闸：" + key
    assert states["paused"]["paused_reason"] == "user_interaction"
    assert states["awaiting"]["paused_reason"] == "awaiting_approval"
    starting = states["starting"]
    assert starting["control"] == {"action": "start", "phase": "waiting"} and flash_sale.starting(starting)
    assert starting["page"] == "error" and starting["stale"] is True and starting["running"] is False
    assert starting["attention"] == [], "开始后的过渡：页面出错、陈旧都不算要人处理"
    assert flash_sale.attention(dict(starting, control=None)) == ["stale", "page"], "过渡一过就该提醒"
    skip = states["skip"]
    assert skip["attention"] == [] and not any(p["stuck"] for p in skip["products"])
    assert {p["skip"] for p in skip["products"]} == {None, "slot_1", "next_to_pin", "no_stock", "max_renewals",
                                                     "auto_start_off", "no_position", "brand_new_reason"}
    assert [p["position"] for p in skip["products"]] == [1, 6, None, 2, 4, None, 5, 3, 9], "后端排好的顺序"
    for kind in set(S.FLASH_CTL_KINDS) - {"skip"}:
        assert all(p["position"] is None and p["skip"] is None for p in states[kind]["products"]), kind


def test_screenshots_turn_off_the_popover_animation(tmp_path, monkeypatch):
    """不开 Chrome：截图（TLT_DOM_SHOTS）那一次 Chrome 带 --force-prefers-reduced-motion，浮层不会截在弹出动画半路、
    半透明发灰（审查第 8 条：「确认清空」那张截图就是这样）；扫描那一次不带。"""
    site = _Site(WEB_DIR)
    sc = {"page": "float", "page_lang": "en", "lang": "en", "size": [460, 330]}
    calls = []

    def fake_run(chrome, url, size, lang, profile, extra, finished):
        calls.append(list(extra))
        site.served.extend((path, 200) for path in site.assets(page_html(sc)))
        return SCAN_DOM

    monkeypatch.setattr(sys.modules[__name__], "run_chrome", fake_run)
    try:
        runner = _Runner(site, "chrome", {"x": sc}, tmp_path, shots=tmp_path / "shots")
        runner.scan("x")
    finally:
        site.server_close()
    assert len(calls) == 2
    assert calls[0] == ["--dump-dom"]
    assert "--force-prefers-reduced-motion" in calls[1] and "--hide-scrollbars" in calls[1]
    assert calls[1][-1] == "--screenshot={}".format(tmp_path / "shots" / "x.png")


def test_the_home_scenarios_carry_a_target_inside_and_one_outside_the_four(tmp_path):
    """不开 Chrome：首页顶栏那条 G10 的两个基础场景。home-idle 是英文页、目标 en（四种之一）；home-zh 是中文页、
    目标 id（四种以外，web/live-ui.js targetLangExtra 要补的那种）。每档宽度都有，补出来的那一项量得到。"""
    built = S.build(tmp_path)
    four = ("zh-CN", "zh-TW", "en", "es")
    idle, zh = built["home-idle"], built["home-zh"]
    assert (idle["lang"], zh["lang"]) == ("en", "zh")
    assert idle["messages"][0]["config"]["target_lang"] in four
    assert zh["messages"][0]["config"]["target_lang"] == S.HOME_ZH_TARGET
    assert S.HOME_ZH_TARGET not in four
    assert zh["messages"][0]["config"]["status"]["state"] == "idle"
    for base in ("home-idle", "home-zh"):
        for width, height in S.SIZES:
            sc = built["{}@{}x{}".format(base, width, height)]
            assert sc["size"] == [width, height] and S.TARGET_EXTRA_SELECTED in sc["measure"]


def test_the_hint_scenarios_differ_from_their_base_only_by_size_target_and_the_one_pick(tmp_path):
    """不开 Chrome：「字幕译成」就地提示的两个场景就是窗口模式的直播中场景，只改了窗口宽、当前目标，
    点击换成在下拉里选另一种界面语言那一步；英文那个进扫描。"""
    built = S.build(tmp_path)
    assert set(S.DESKTOP_MEASURE) >= set(S.HINT_MEASURE)
    assert "live-hint" in S.DESKTOP_EN and "live-hint-zh" not in S.DESKTOP_EN
    for name, (base, target, pick) in S.HINTS.items():
        sc = copy.deepcopy(built[name])
        assert sc["clicks"] == [{"select": "#target-lang", "value": pick}]
        assert sc["size"] == [S.HINT_WIDTH, built[base]["size"][1]]
        assert sc["messages"][0]["config"]["target_lang"] == target != pick
        assert sc["messages"][0]["config"]["status"]["state"] == "live"
        assert sc["messages"][0]["config"]["ui_lang_available"] is True
        assert sc["messages"][0]["config"]["ui_lang_locked"] is False
        sc["messages"][0]["config"]["target_lang"] = built[base]["messages"][0]["config"]["target_lang"]
        for key in ("name", "size", "clicks"):
            sc[key] = built[base][key]
        assert sc == built[base], name


def test_the_home_scenarios_show_the_language_switch(tmp_path):
    """不开 Chrome：首页的场景都带着界面语言行的几个键（ui_lang_available 为 true、没被 --ui-lang 固定），
    页面才会露出两段切换给 G10 量；按下的语言就是场景页面的语言。"""
    built = S.build(tmp_path)
    assert set(S.DESKTOP_MEASURE) >= set(S.HOME_LANG_MEASURE)
    for base in S.HOME_BASES:
        for width, height in S.SIZES:
            sc = built["{}@{}x{}".format(base, width, height)]
            config = sc["messages"][0]["config"]
            assert config["ui_lang_available"] is True and config["ui_lang_locked"] is False, sc["name"]
            assert config["ui_lang"] == sc["lang"], sc["name"]




def test_float_scenario_is_what_the_float_connection_really_receives(tmp_path):
    """不开 Chrome：浮窗场景的消息是 /ws?role=float 真的会收到的那些——hello 只带浮窗用得上的键，回放里没有报警，
    类型都在 FLOAT_TYPES 里；数据里有红 / 琥珀 / 关注的弹幕、中文昵称和没译成的最新字幕。"""
    from app.server import FLOAT_CONFIG_KEYS, FLOAT_TYPES
    sc = S.build(tmp_path)["float-live"]
    assert sc["page"] == "float" and sc["lang"] == "en" and sc["size"] == list(S.FLOAT)
    msgs = sc["messages"]
    assert msgs[0]["type"] == "hello" and set(msgs[0]["config"]) <= set(FLOAT_CONFIG_KEYS)
    assert msgs[0]["config"]["caption_size"] == 40 and msgs[0]["config"]["guard_marked"]
    assert {m["type"] for m in msgs[1:]} <= set(FLOAT_TYPES)
    assert not [m for m in msgs if m["type"].startswith("alert")]
    assert {m["guard"]["lvl"] for m in msgs if m["type"] == "comment" and "guard" in m} == {"alert", "amber"}
    assert any(m.get("user") == "小明" for m in msgs if m["type"] == "comment")
    assert msgs[-1]["translate_state"] == "failed" and msgs[-1]["refused"] is True
    assert [m["restore"] for m in msgs if m["type"] == "caption" and m.get("restore")]   # 回放的最后一条带 restore
    assert sc["measure"] == list(S.FLOAT_MEASURE)
    # test_float_page_shows_what_the_scenario_says 找的字要真的在浮窗留下的那几条里：琥珀行带理由（grievance，
    # 外加模型意见），「短句，无问号」（maybe_question）那条已经被挤出去了
    kept = float_kept_comments(msgs)
    guards = [m["guard"] for m in kept if m.get("guard")]
    assert {(g["lvl"], g["amb"], g["rv"]) for g in guards if g["lvl"] == "amber"} >= {("amber", "grievance", "neutral")}
    assert "maybe_question" not in {g["amb"] for g in guards}
    assert "maybe_question" in {m["guard"]["amb"] for m in msgs if m["type"] == "comment" and m.get("guard")}
    assert {g["cats"][0] for g in guards if g["lvl"] == "alert"} >= {"promo_link"}
    assert any(m.get("user") == "小明" for m in kept)


def test_float_kept_comments_follows_the_page_rules():
    def c(cid, **extra):
        return dict({"type": "comment", "id": cid}, **extra)
    msgs = [c(i) for i in "abcdef"] + [c("c", text="again"), {"type": "comment_update", "id": "d"}]
    assert [m["id"] for m in float_kept_comments(msgs)] == list("bcdef")
    assert float_kept_comments(msgs)[1]["text"] == "again"
    assert [m["id"] for m in float_kept_comments(msgs + [{"type": "session_break"}, c("g")])] == ["g"]


@pytest.mark.parametrize("page, lang, html_tag", [
    ("desktop", "en", '<html lang="en">'),
    ("desktop", "zh", '<html lang="zh-CN">'),
    ("float", "en", '<html lang="en">'),
    ("float", "zh", '<html lang="zh-CN">'),
    ("phone", "en", '<html lang="en" data-i18n="on">'),
    ("phone", "zh", '<html lang="zh-CN" data-i18n="on">'),
])
def test_page_gets_the_fixtures_around_its_own_scripts(page, lang, html_tag):
    name, base, first_js, last_js = PAGE_FILES[page]
    html = page_html({"page": page, "page_lang": lang})
    original = (WEB_DIR / name).read_text(encoding="utf-8")
    assert html.count(html_tag) == 1
    for tag in re.findall(r'<script src="[^"]+"></script>', original):
        assert html.count(tag) == 1, tag                   # 原来的脚本（连 ?v=）一个不少
    first = _only_tag(original, base + first_js)
    last = _only_tag(original, base + last_js)
    fixtures = "".join(_script_tag(base + n) for n in ("probe.js", "scenario.js", "fake_ws.js"))
    assert fixtures + first in html
    assert last + _script_tag(base + "probe.js") + _script_tag(base + "scan.js") in html
    stripped = html
    for n in ("probe.js", "scenario.js", "fake_ws.js", "scan.js"):
        stripped = stripped.replace(_script_tag(base + n), "")
    assert stripped == i18n.inject_lang(original, lang, marker=page == "phone")   # 别的字节不动；只有手机页带 data-i18n


def test_page_refuses_to_serve_without_its_anchor(tmp_path):
    """插入点没了（脚本改名、合并）要当场报错，不能端出一个没装替身、扫描空转的页面。"""
    html = (WEB_DIR / "index.html").read_text(encoding="utf-8")
    (tmp_path / "index.html").write_text(html.replace("/static/i18n.js", "/static/lang.js"),
                                         encoding="utf-8")
    with pytest.raises(AssertionError, match="i18n.js"):
        page_html({"page": "desktop", "page_lang": "en"}, tmp_path)


def test_site_serves_fixtures_the_scenario_and_web_files_only(tmp_path):
    web = tmp_path / "web"
    (web / "sub").mkdir(parents=True)
    shutil.copy(str(WEB_DIR / "viewer.css"), str(web / "viewer.css"))
    # 这几份文件都真的存在：拦下它们的只能是路径检查本身，而不是「文件不在」
    (tmp_path / "secret.txt").write_text("x", encoding="utf-8")
    (web / "sub" / "x.js").write_text("x", encoding="utf-8")
    (web / ".hidden").write_text("x", encoding="utf-8")
    site = _Site(web)
    try:
        site.scenario = {"page": "phone", "page_lang": "en", "storage": {"tlt.viewer.lang": "en"}}
        body, ctype = site.resolve("/v/scenario.js?v=1")
        assert body.startswith(b"window.__SCENARIO = {") and b'localStorage.setItem("tlt.viewer.lang"' in body
        assert site.resolve("/v/scan.js")[0] == (FIXTURE_DIR / "scan.js").read_bytes()
        assert site.resolve("/v/viewer.css?v=6")[1].startswith("text/css")
        for bad in ("/v/../secret.txt", "/v/sub/x.js", "/v/.hidden", "/v/", "/elsewhere",
                    "/v/missing.js"):
            assert site.resolve(bad) is None, bad
    finally:
        site.server_close()


SCAN_DOM = '<html><body><script type="application/json" id="i18n-scan">{"cjk": []}</script></body></html>'


def _runner_with(monkeypatch, tmp_path, outcomes):
    """_Runner 接一个不开 Chrome 的 run_chrome：按 outcomes 依次抛出或交回 DOM（交回前把页面引用的
    资源都记成端出去过）。交回 (runner, 每次拿到的配置目录, site)。"""
    site = _Site(WEB_DIR)
    sc = {"page": "float", "page_lang": "en", "lang": "en", "size": [460, 330]}
    profiles, script = [], iter(outcomes)

    def fake_run(chrome, url, size, lang, profile, extra, finished):
        profiles.append(profile)
        site.served.append(("/static/app.js", 200))
        outcome = next(script)
        if isinstance(outcome, Exception):
            raise outcome
        site.served.extend((path, 200) for path in site.assets(page_html(sc)))
        return outcome

    monkeypatch.setattr(sys.modules[__name__], "run_chrome", fake_run)
    return _Runner(site, "chrome", {"x": sc}, tmp_path), profiles, site


def test_a_chrome_that_gives_no_result_in_time_is_retried_once(tmp_path, monkeypatch):
    """PR #68 那种偶发：第一次到点没结果，换一个新配置目录再起一次就好了。重试留一条 warning，
    带着当时已经端出去的资源。"""
    runner, profiles, site = _runner_with(monkeypatch, tmp_path, [
        ChromeNoResult("Chrome 60 秒没有给出结果，已杀掉整个进程组：http://x/\nstderr"), SCAN_DOM])
    try:
        with pytest.warns(UserWarning, match=r"G10 x：Chrome 60 秒没有给出结果.*1 个资源.*重试"):
            assert runner.scan("x")["cjk"] == []
        assert len(profiles) == 2 and profiles[0] != profiles[1]
    finally:
        site.server_close()


def test_a_chrome_that_drops_the_devtools_connection_is_retried_once(tmp_path, monkeypatch):
    """12-17 那种偶发：扫到一半 Chrome 那头把调试连接关了（ChromeGone），换一个新配置目录再起一次。"""
    runner, profiles, site = _runner_with(monkeypatch, tmp_path, [
        ChromeGone("DevTools 连接已经被 Chrome 那头关了，Runtime.evaluate 发不出去：Cannot write to closing transport"), SCAN_DOM])
    try:
        with pytest.warns(UserWarning, match=r"G10 x：DevTools 连接已经被 Chrome 那头关了.*重试"):
            assert runner.scan("x")["cjk"] == []
        assert len(profiles) == 2 and profiles[0] != profiles[1]
    finally:
        site.server_close()


def test_only_a_closing_devtools_connection_turns_into_chrome_gone():
    """_CDP.call 只把「连接已经在关、写不进去」变成 ChromeGone；别的错原样抛。"""
    class _WS:
        def __init__(self, exc):
            self.exc = exc

        async def send_str(self, data):
            raise self.exc

    closing = getattr(aiohttp, "ClientConnectionResetError", ConnectionResetError)("Cannot write to closing transport")
    with pytest.raises(ChromeGone, match="Runtime.evaluate 发不出去"):
        asyncio.run(_CDP(_WS(closing)).call("Runtime.evaluate"))
    other = aiohttp.ClientPayloadError("别的毛病")
    with pytest.raises(aiohttp.ClientPayloadError):
        asyncio.run(_CDP(_WS(other)).call("Runtime.evaluate"))


@pytest.mark.parametrize("outcomes,raised", [
    ([ChromeNoResult("到点 1"), ChromeNoResult("到点 2")], ChromeNoResult),   # 每次都卡：照样红
    ([ChromeGone("断 1"), ChromeGone("断 2")], ChromeGone),                   # 每次都断：照样红
    ([AssertionError("Chrome 没给出结果就退出了（退出码 1）")], AssertionError),  # 自己退出：不重试
])
def test_only_one_retry_and_only_for_no_result_in_time(tmp_path, monkeypatch, outcomes, raised):
    runner, profiles, site = _runner_with(monkeypatch, tmp_path, outcomes)
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            with pytest.raises(raised) as caught:
                runner.scan("x")
        assert type(caught.value) is raised and len(profiles) == len(outcomes)
    finally:
        site.server_close()


def test_dom_jobs_is_one_unless_asked_and_refuses_nonsense():
    assert dom_jobs({}) == 1 and dom_jobs({"TLT_DOM_JOBS": ""}) == 1
    assert dom_jobs({"TLT_DOM_JOBS": "4"}) == 4
    for bad in ("0", "-1", "four", "2.5", str(MAX_JOBS + 1)):
        with pytest.raises(ValueError, match="TLT_DOM_JOBS"):
            dom_jobs({"TLT_DOM_JOBS": bad})


class _FakeRunner:
    """不开 Chrome 的 _Runner：记下谁扫了哪个场景；同一个 _Runner 同时被两个场景用就报错（它的服务器一次只管一个场景）。"""

    scenarios = {name: {} for name in ("a", "b", "bad", "c", "late")}

    def __init__(self, together):
        self.together, self.busy, self.scanned = together, threading.Lock(), []

    def scan(self, name):
        assert self.busy.acquire(blocking=False), "同一个 _Runner 同时在扫两个场景"
        try:
            self.scanned.append(name)
            if name in ("a", "b"):
                self.together.wait(10)            # 两个场景真的在同时扫，才过得了这一关
            if name == "bad":
                raise AssertionError("扫坏了")
            return {"name": name}
        finally:
            self.busy.release()


def test_scenes_scanned_side_by_side_keep_their_own_result_and_each_is_scanned_once():
    """同时开几个页面时：每个场景只扫一次，谁来要都拿到它自己那一份；扫出来的错也一样，后来的人不会换来一次重扫的机会；
    没排上的场景来要时现扫。"""
    together = threading.Barrier(2)
    runners = [_FakeRunner(together), _FakeRunner(together)]
    ahead = _Ahead(runners, ["a", "b", "bad", "c", "a"])
    try:
        for _ in range(2):
            assert [ahead.scan(name)["name"] for name in ("c", "b", "a", "late")] == ["c", "b", "a", "late"]
            with pytest.raises(AssertionError, match="扫坏了"):
                ahead.scan("bad")
    finally:
        ahead.close()
    assert sorted(runners[0].scanned + runners[1].scanned) == ["a", "b", "bad", "c", "late"]


def test_first_scene_asks_the_test_itself(request):
    """预排靠用例自己说第一个要看哪个场景：名字直接是参数的、要拿参数拼出来的，都问得出；不看场景的是 None。
    问不出只是排得晚，但要是一条都问不出，同时开几个页面就成了一个一个来。"""
    class _Item:
        def __init__(self, func, **params):
            self.obj, self.callspec = func, type("Spec", (), {"params": params})

    known = {name: {} for name in ("live-full", "strip-worst@420x480-zh")}
    assert _first_scene(_Item(test_english_page_has_no_chinese_left, name="live-full"), known) == "live-full"
    assert _first_scene(_Item(test_strip_fits_at_every_width, family="strip-worst", lang="zh", size=(420, 480)), known) == "strip-worst@420x480-zh"
    assert _first_scene(_Item(test_english_page_has_no_chinese_left, name="没有这个场景"), known) is None
    assert _first_scene(_Item(lambda dom: pytest.skip("不看")), known) is None
    assert _first_scene(_Item(test_the_scan_is_opt_in), known) is None


def _ci_job(text, name):
    """ci.yml 里某个 job 的正文，去掉注释行。到下一个两格缩进的行、或者文件结尾为止；两格缩进的注释不算，
    它后面可能还是这个 job 的内容。"""
    job = re.search(r"^  {}:\n(.*?)(?=^  [^\s#]|\Z)".format(re.escape(name)), text, re.S | re.M)
    assert job, "ci.yml 里没有 {} 这个 job".format(name)
    return "\n".join(line for line in job.group(1).splitlines() if not line.lstrip().startswith("#"))


def test_ci_scans_the_whole_file_several_pages_at_a_time():
    """CI 的 dom-scan：跑的是这个文件的全部用例（不挑、不许失败了还算过、不会因为别的 job 没过就跳过），在 macOS 上跑（别的
    系统上版面那几十条会整组跳过），任务名就叫 dom-scan（公开仓库的规则按这个名字等它，改名或拆成几格，PR 会一直卡着），
    并且同时开几个页面（一个一个来跑不完）。"""
    text = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    code = _ci_job(text, "dom-scan")
    commands = re.findall(r"^\s*run: (pytest .*)$", code, re.M)
    # 命令后面只许多出不挑用例的 --durations
    assert len(commands) == 1 and re.fullmatch(r"pytest tests/test_i18n_dom\.py -q( --durations=\d+)?", commands[0]), commands
    assert "PYTEST_ADDOPTS" not in text          # 从环境变量里塞 -k 也算挑
    assert re.search(r"^    runs-on: macos-", code, re.M)
    assert re.search(r'^      TLT_DOM_SCAN: "1"$', code, re.M)
    assert dom_jobs(dict(re.findall(r'^      (TLT_DOM_JOBS): "(.*)"$', code, re.M))) > 1
    assert not re.search(r"^    (name|if|needs|strategy|continue-on-error):", code, re.M)
    step = [part for part in re.split(r"^      - ", code, flags=re.M) if "pytest tests/" in part]
    assert len(step) == 1 and not re.search(r"\b(if|continue-on-error):", step[0]), step
    # 本机压在慢核上实测要 20 分钟，留一倍
    assert int(re.search(r"^    timeout-minutes: (\d+)$", code, re.M).group(1)) >= 40


def test_the_ci_job_reader_also_reads_the_last_job():
    text = "jobs:\n  a:\n    x: 1\n  # 夹在当中的说明\n    needs: b\n\n  # b 的说明\n  b:\n    # 注释\n    y: 2\n"
    assert _ci_job(text, "a").split("\n") == ["    x: 1", "    needs: b", ""] and _ci_job(text, "b") == "    y: 2"


def test_ci_never_skips_the_scan_for_want_of_a_chrome(monkeypatch):
    """网上设了 TLT_DOM_SCAN=1 却找不到 Chrome：要开页面的会整组跳过，必需检查照样是绿的。所以这里判失败。"""
    monkeypatch.setattr(sys.modules[__name__], "CHROME_NAMES", ())
    on_ci = {"CI": "true", "TLT_DOM_SCAN": "1", "TLT_CHROME": "/nonexistent/chrome-for-test"}
    assert scan_wrongly_skipped(on_ci)
    assert not scan_wrongly_skipped({"CI": "true"}) and not scan_wrongly_skipped(dict(on_ci, CI=""))       # 没开扫描的几格、本机：照旧跳过
    monkeypatch.undo()
    assert not scan_wrongly_skipped(), "{}；镜像换了 Chrome 的位置就改 ci.yml 的 TLT_CHROME".format(skip_reason())


def test_a_scene_whose_steps_never_finish_is_red(tmp_path, monkeypatch):
    """场景的步骤断在半路（scan.js 等满了还没做完）：判失败，不拿半截的页面去量。只晚了一点的照常。
    等的上限 scan.js 和这里各写了一份，要一样；fake_ws.js 一开始是「没做完」，做完才放下。"""
    stuck, late = (SCAN_DOM.replace('"cjk": []', '"cjk": [], "waited": {}'.format(ms)) for ms in (STEPS_LATE_MS, 40))
    for i, (outcome, red) in enumerate(((stuck, True), (late, False))):
        folder = tmp_path / str(i)
        folder.mkdir()
        runner, _profiles, site = _runner_with(monkeypatch, folder, [outcome])
        try:
            if red:
                with pytest.raises(AssertionError, match="断在半路"):
                    runner.scan("x")
            else:
                assert runner.scan("x")["waited"] == 40
        finally:
            site.server_close()
    scan, fake = ((FIXTURE_DIR / name).read_text(encoding="utf-8") for name in ("scan.js", "fake_ws.js"))
    assert ".busy && waited < {})".format(STEPS_LATE_MS) in scan and "waited: waited" in scan
    assert "busy: true" in fake and fake.count("rec.busy = false") == 1


posix_signals = pytest.mark.skipif(os.name != "posix", reason="Windows 上 SIGTERM 就是直接结束进程，拦不住；也没有进程组")
SLEEPER = [sys.executable, "-c", "import time; time.sleep(120)"]          # 顶替 Chrome：自己成组、只会睡


def _gone(pids, seconds=5):
    """这些进程在限定时间里都没了（收尸要一点点时间）；交回还在的。"""
    left, deadline = set(pids), time.monotonic() + seconds
    while left and time.monotonic() < deadline:
        for pid in list(left):
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                left.discard(pid)
        time.sleep(0.05)
    return left


@posix_signals
@pytest.mark.parametrize("name", ("SIGTERM", "SIGINT", "SIGHUP"))
def test_stopping_the_run_closes_chrome_first(name):
    """另起一个 python，两个线程一个接一个地开「Chrome」。发停止信号，半秒后补 SIGKILL（停测试的工具常这么干）：它开过的
    一个都不能留在机器上，包括头一批被关掉以后后台想接着开的。"""
    script = (
        "import signal, sys, time\n"
        "from concurrent.futures import ThreadPoolExecutor\n"
        "from tests.test_i18n_dom import SLEEPER, _chrome, closing_chrome_when_stopped\n"
        "signal.signal(signal.SIGINT, signal.default_int_handler)\n"          # 在后台跑测试时，子进程一出生就忽略 SIGINT
        "signal.signal(signal.SIGHUP, signal.SIG_DFL)\n"
        "def scan(_):\n"
        "    with _chrome(SLEEPER) as (proc, out, err):\n"
        "        sys.stdout.write(str(proc.pid) + '\\n'); sys.stdout.flush()\n"
        "        proc.wait()\n"
        "with closing_chrome_when_stopped():\n"
        "    pool = ThreadPoolExecutor(2)\n"
        "    jobs = [pool.submit(scan, n) for n in range(200)]\n"
        "    try:\n"
        "        time.sleep(120)\n"
        "    finally:\n"
        "        time.sleep(5)\n")                          # pytest 收到以后也要忙一阵才轮到夹具收尾
    run = subprocess.Popen([sys.executable, "-c", script], cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    opened = []
    try:
        opened = [int(run.stdout.readline()) for _ in range(2)]
        for pid in opened:
            os.kill(pid, 0)                                # 防空转：真的开着
        run.send_signal(getattr(signal, name))
        time.sleep(0.5)
        run.kill()
        run.wait(20)
        opened += [int(line) for line in run.stdout]
        left = _gone(opened)
        assert not left, "停了以后还开着 {} 个（一共开过 {} 个）".format(len(left), len(opened))
    finally:
        run.kill()
        run.wait()
        run.stdout.close()
        for pid in opened:
            with contextlib.suppress(OSError):
                os.killpg(pid, signal.SIGKILL)


@posix_signals
@pytest.mark.parametrize("in_main", (True, False), ids=("one-by-one", "side-by-side"))
def test_a_stop_that_lands_while_chrome_is_starting_still_closes_it(monkeypatch, in_main):
    """停止信号正好落在起 Chrome 的那几毫秒：子进程已经在了，_chrome 还没记下它。一个一个跑时起它的是主线程（处理函数就在
    这里头跑），同时开几个时是工作线程；两种都要把它关掉。"""
    real, started = subprocess.Popen, []

    def popen(argv, **kwargs):
        proc = real(argv, **kwargs)
        started.append(proc)
        if argv is SLEEPER:
            if in_main:
                os.kill(os.getpid(), signal.SIGTERM)
                time.sleep(0.05)                           # 处理函数在这里头跑完
            else:
                _close_all_chrome()                        # 处理函数在主线程里做的就是这个
        return proc

    def start():
        with _chrome(SLEEPER):
            pytest.fail("被停了还接着扫")

    caught = []

    def in_thread():
        try:
            start()
        except AssertionError as exc:
            caught.append(str(exc))

    try:
        with closing_chrome_when_stopped():
            assert signal.getsignal(signal.SIGTERM) not in (signal.SIG_DFL, signal.SIG_IGN)       # 没装上就别往自己身上发
            monkeypatch.setattr(subprocess, "Popen", popen)
            if in_main:
                for _ in range(2):                         # 第二次：已经停了，根本不去起（下面数只起过一个）
                    with pytest.raises(KeyboardInterrupt, match="被停了"):
                        start()
            else:
                thread = threading.Thread(target=in_thread)
                thread.start()
                thread.join(20)
                assert caught == ["测试被停了，不再起 Chrome"]
        assert len(started) == 1 and started[0].poll() is not None and not _ALIVE
        assert not _Stop.asked and not _Stop.starting       # 出来以后复原，后面的测试文件照样能开
    finally:
        for proc in started:
            if proc.poll() is None:
                os.killpg(proc.pid, signal.SIGKILL)


@posix_signals
def test_closing_early_does_not_wait_for_the_pages_still_being_scanned():
    """-x 提前结束：排着的不扫了，正在扫的当场关掉，不等它自己扫完（最长的一个页面要 25 秒）。"""
    up = threading.Event()

    class _Slow:
        scenarios = {"a": {}, "b": {}}

        def scan(self, name):
            with _chrome(SLEEPER) as (proc, out, err):
                up.set()
                proc.wait()
            return {}

    ahead = _Ahead([_Slow()], ["a", "b"])
    try:
        assert up.wait(20)
        procs = list(_ALIVE)
        began = time.monotonic()
    finally:
        ahead.close()
    assert time.monotonic() - began < 10
    assert len(procs) == 1 and procs[0].poll() is not None and not _ALIVE and not _Stop.asked


@posix_signals
def test_a_stop_during_the_cleanup_is_not_swallowed():
    """-x 收尾时「不再起新的」已经记上了；这时来的停止信号仍要把整轮停下，不能当成已经停过。"""
    with closing_chrome_when_stopped():
        assert signal.getsignal(signal.SIGTERM) not in (signal.SIG_DFL, signal.SIG_IGN)
        _close_all_chrome()
        with pytest.raises(KeyboardInterrupt, match="收到信号"):
            os.kill(os.getpid(), signal.SIGTERM)
            time.sleep(1)
        os.kill(os.getpid(), signal.SIGTERM)          # 第二个：正在收尾，不再打断
        time.sleep(0.05)


@posix_signals
@pytest.mark.parametrize("moment", ("closing", "waiting"))
def test_a_stop_while_close_is_waiting_does_not_let_a_new_chrome_start(monkeypatch, moment):
    """-x 收尾时停止信号落在 _Ahead.close() 里头：正在关 Chrome 的那一下（closing），或者等线程收完的那一下（waiting）。
    整轮照样停下，而且要等线程都收完才把「停了」复原：早了的话，后台那个场景照例换配置目录重试，又起一个，就没人关了。"""
    up, done, again = threading.Event(), threading.Event(), []

    class _Retrying:
        scenarios = {"a": {}}

        def scan(self, name):
            try:
                with _chrome(SLEEPER) as (proc, out, err):
                    up.set()
                    proc.wait()                            # close() 把它关了
                if moment == "waiting":
                    time.sleep(0.2)                        # 让主线程走到等线程那一步
                    os.kill(os.getpid(), signal.SIGTERM)
                time.sleep(0.5)
                with _chrome(SLEEPER):
                    again.append(name)
            finally:
                done.set()

    real = _kill_group

    def kill_then_stop(proc):
        real(proc)
        if threading.current_thread() is threading.main_thread():
            monkeypatch.setattr(sys.modules[__name__], "_kill_group", real)
            os.kill(os.getpid(), signal.SIGTERM)
            time.sleep(0.05)

    with closing_chrome_when_stopped():
        assert signal.getsignal(signal.SIGTERM) not in (signal.SIG_DFL, signal.SIG_IGN)
        ahead = _Ahead([_Retrying()], ["a"])
        assert up.wait(20)
        if moment == "closing":
            monkeypatch.setattr(sys.modules[__name__], "_kill_group", kill_then_stop)
        with pytest.raises(KeyboardInterrupt, match="收到信号"):
            ahead.close()
        waited = done.is_set()
    assert done.wait(20)
    assert not again, "停了以后又起了一个 Chrome"
    assert waited and not _ALIVE and not _Stop.asked


def scanning_takes_over_the_stop_signals(open_it):
    """open_it() 是一个夹具的内容（上下文管理器）。进去以后 SIGTERM、SIGINT 的处理函数换过，出来还原。test_i18n_dom_surfaces.py 也用。"""
    outside = {signum: signal.getsignal(signum) for signum in (signal.SIGTERM, signal.SIGINT)}

    def mine(signum, frame):
        raise AssertionError("测试期间不该收到信号")

    try:
        for signum in outside:                             # 在后台跑测试时 SIGINT 是「忽略」，先换成自己的才看得出变没变
            signal.signal(signum, mine)
        with open_it():
            inside = {signum: signal.getsignal(signum) for signum in outside}
        assert mine not in inside.values(), "夹具没套 closing_chrome_when_stopped：{}".format(inside)
        assert all(signal.getsignal(signum) is mine for signum in outside), "出来以后没还原"
    finally:
        for signum, handler in outside.items():
            signal.signal(signum, handler)


@pytest.mark.parametrize("jobs", ("1", "3"))
def test_the_dom_fixture_closes_chrome_when_stopped(tmp_path, monkeypatch, jobs):
    monkeypatch.setenv("TLT_DOM_JOBS", jobs)
    scanning_takes_over_the_stop_signals(lambda: scanning(tmp_path))


@pytest.mark.skipif(not hasattr(signal, "SIGHUP"), reason="Windows 没有 SIGHUP")
def test_a_signal_that_was_ignored_stays_ignored():
    """nohup 起的：SIGHUP 原来是「忽略」，关掉终端要照跑到底，不能被接过来当成停止。"""
    before = signal.signal(signal.SIGHUP, signal.SIG_IGN)
    try:
        with closing_chrome_when_stopped():
            assert signal.getsignal(signal.SIGHUP) is signal.SIG_IGN
            assert signal.getsignal(signal.SIGTERM) is not signal.SIG_DFL       # 防空转：别的照接
        assert signal.getsignal(signal.SIGHUP) is signal.SIG_IGN
    finally:
        signal.signal(signal.SIGHUP, before)


def test_dump_json_reads_the_scan_node():
    dom = ('<html><body><p>x</p><script type="application/json" id="i18n-scan">'
           '{"cjk": [{"at": "p", "text": "中文"}]}</script></body></html>')
    assert dump_json(dom, "i18n-scan") == {"cjk": [{"at": "p", "text": "中文"}]}
    assert dump_json(dom, "i18n-probe") is None


def test_devtools_url_comes_from_stderr_or_the_port_file(tmp_path):
    line = b"\nDevTools listening on ws://127.0.0.1:53111/devtools/browser/ab-12\nother\n"
    assert devtools_url(bytearray(line), tmp_path) == "ws://127.0.0.1:53111/devtools/browser/ab-12"
    assert devtools_url(b"", tmp_path) is None                         # 两样都还没有
    port_file = tmp_path / "DevToolsActivePort"
    port_file.write_text("53112\n", encoding="utf-8")                  # 只写了一半
    assert devtools_url(b"", tmp_path) is None
    port_file.write_text("53112\n/devtools/browser/cd-34\n", encoding="utf-8")
    assert devtools_url(b"", tmp_path) == "ws://127.0.0.1:53112/devtools/browser/cd-34"


def test_phone_scan_sets_the_viewport_over_devtools():
    """不开 Chrome：对着一个假的 DevTools 端点跑 cdp_scan，核对对话本身。开标签页、挂上会话，
    页面级命令都带那个 sessionId；先定视口（390×844，桌面模式）再导航；中途插进来的事件跳过；
    导航途中「执行上下文没了」的报错不算失败，接着问，直到 #i18n-scan 出来才交回 DOM；截图解码。"""
    from aiohttp import web
    from aiohttp.test_utils import TestServer

    dom = '<html><body><script type="application/json" id="i18n-scan">{}</script></body></html>'
    calls = []

    async def devtools(request):
        ws = web.WebSocketResponse(max_msg_size=0)
        await ws.prepare(request)
        polls = 0
        async for frame in ws:
            msg = json.loads(frame.data)
            calls.append(msg)
            await ws.send_str(json.dumps({"method": "Page.frameNavigated", "params": {}}))
            reply = {"id": msg["id"], "result": {}}
            method = msg["method"]
            if method == "Target.createTarget":
                reply["result"] = {"targetId": "T1"}
            elif method == "Target.attachToTarget":
                reply["result"] = {"sessionId": "S1"}
            elif method == "Runtime.evaluate":
                polls += 1
                if polls == 1:
                    reply = {"id": msg["id"], "error": {"code": -32000,
                                                        "message": "Execution context was destroyed."}}
                else:
                    reply["result"] = {"result": {"type": "string", "value": dom if polls == 3 else ""}}
            elif method == "Page.captureScreenshot":
                reply["result"] = {"data": base64.b64encode(b"\x89PNG fake").decode("ascii")}
            if "sessionId" in msg:
                reply["sessionId"] = msg["sessionId"]
            await ws.send_str(json.dumps(reply))
        return ws

    async def go():
        app = web.Application()
        app.router.add_get("/devtools/browser/x", devtools)
        server = TestServer(app)
        await server.start_server()
        try:
            ws_url = str(server.make_url("/devtools/browser/x")).replace("http://", "ws://", 1)
            return await cdp_scan(ws_url, "http://127.0.0.1:9/#k=" + S.FAKE_TOKEN, S.PHONE,
                                  time.monotonic() + 20, shot=True)
        finally:
            await server.close()

    got, png = asyncio.run(go())
    assert got == dom and png == b"\x89PNG fake"
    methods = [c["method"] for c in calls]
    assert methods == ["Target.createTarget", "Target.attachToTarget", "Page.enable",
                       "Emulation.setDeviceMetricsOverride", "Page.navigate",
                       "Runtime.evaluate", "Runtime.evaluate", "Runtime.evaluate",
                       "Page.captureScreenshot"], methods
    assert calls[1]["params"] == {"targetId": "T1", "flatten": True}
    assert [c.get("sessionId") for c in calls] == [None, None] + ["S1"] * 7
    metrics = calls[3]["params"]
    assert (metrics["width"], metrics["height"], metrics["mobile"]) == (390, 844, False)
    assert calls[4]["params"] == {"url": "http://127.0.0.1:9/#k=" + S.FAKE_TOKEN}
