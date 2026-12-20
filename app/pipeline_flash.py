# i18n: done
"""顶栏「闪购」：查看本机闪购助手的状态，推给控制页；点「打开闪购助手」时拉起它的后台（本程序文件夹里有 flash/，
0.21.0 起）或执行 open -a（没有 flash/）；闪购助手 0.8.0 起，
浮层里的「开始」「停止」「继续」由这里替人按下闪购助手面板上的那个大按钮（POST /start、/stop、/resume）。

只在 macOS 上才有：main.py 在第一次 hello 之前调 attach_flash_sale，接上了才往 server.config 里写 flash_sale
这个键、起轮询；接不上就连这个键都没有，页面据此不画按钮（同浮窗的 float_window）。接得上的有三种：
- 本程序文件夹里有 flash/launcher.mjs（flash_sale.find_launcher，0.21.0）：在仓库里，随仓库装进来。点「打开闪购助手」
  时本程序自己把它拉起来（_flash_launch_run）；它仍是另一个进程，本程序退出、重启、崩溃都不动它；
- 找到了闪购助手的 .app（flash_sale.find_app：settings.json 的 flash_sale.app_path 指定的位置优先，再看 /Applications、
  ~/Applications，先新名字 Flash Sale Helper.app、再旧名字 闪购助手.app，见 flash_sale.APP_NAMES；直播助手平台轮廓
  §7.2 第 2 步）；
- 没找到，但启动时当场读一次 9334 的 /status，回话像闪购助手的（flash_sale.status_refusal，launch-7 用户选 B）：
  照样有按钮、能看能停，只是没有「打开闪购助手」。推给页面的状态里 app_found 说是哪一种。
没找到时终端一行（双击 .app 启动时进运行日志）。打开浮层时页面发 flash_find，这里再找一次（只看文件系统），
装完、挪完不用重启；没有按钮就没有浮层，那种情况要等第 6 步首页「工具」行的「重新找」。
不在 Pipeline.__init__ 里检测：测试大量构造 Pipeline，开发机上可能真装着闪购助手，放在那里本机和 CI 的结果
就会不一样，轮询还会真的去连本机的 9334。
演示模式（--demo）不调 attach_flash_sale：不查、不发、不拉起，flash_control 指令也什么都不做。

隔离：
- 手机同看收不到：flash_sale、flash_control_result 不在 app/viewer.py 的 ALLOW 里，另外显式写进 DENY；
  replay_snapshot 只挑固定几个键。手机也发不进 flash_control（_handle_inbound 只认 retranslate）；
- 浮窗收不到：不在 app/server.py 的 FLOAT_TYPES / FLOAT_CONFIG_KEYS 里；浮窗页的入站一律丢弃；
- 不借报警、incident、status、顶部提示条来提醒（tests/test_pipeline_flash.py 读语法树钉着）：提醒只是顶栏按钮自己变色。唯一的例外是四类会让闪购停摆的事
  （自己停了、没有回应、连续失败暂停、确认框在等），由 app/pipeline_flash_remind.py 另在顶部持续提示里各出一条，这个文件只多一行调用；
- 不碰 TikTok。控制只替人按开始、停止、继续，再就是拉起它的后台（开专用 Chrome、进 TikTok 页面的是那个后台，不是本程序）：
  不批准、不续开、不新建闪购、不改价、不加商品，第一次的确认框照旧在专用 Chrome 里点。
不写审计、不写 session 日志；另写本机动作记录（app/action_log.py：开始、停止、继续每按一次留一笔带编号的记录，
界面上看不到，写失败只计数、不挡指令）。settings 只读 flash_sale 这个键里本机指定的位置，不写（写是第 6 步「选一下它在哪」）。
每场回顾的记账例外（app/pipeline_flash_recap.py）：监听中每一跳把这里交出的状态原样交给它，由它往本场的记录里写一轮一条；
这个文件只多一行调用，不改状态、不发布、不碰密钥，推给页面的内容不变。
终端只在状态跳变、找没找到、发控制指令、open 没打开、拉起后台时打一行（中文），不打印商品标题、记录正文，也绝不打印控制密钥。

内置拉起（0.21.0，_open_flash_helper 走 flash/ 那条路）的几条底线：
- 只在人点「打开闪购助手」那一下拉起。启动、轮询、打开闪购面板时再找（_flash_find）都不拉起；轮询发现连不上、
  或自己拉起的后台退出了，也不自动再拉（人在专用 Chrome 里按 ⌘Q 就是要它退出）；
- 任何时候最多一份后台：点了以后先当场读 /status（连不上要隔 1 秒再读一次，两次都连不上才往下走），有应答就不拉；
  这次运行里拉起的那个进程还在、或上次记下的进程号还是它，也不拉，只等它应答；起进程之前再读一次；
- 只拉起、绝不结束它：这个文件里对那个进程只调 poll（看它还在不在、回收它）。本程序退出时只停轮询（stop_flash_watch）；
- 拉起放后台任务，出什么错都只影响闪购：字幕、翻译那条链路不经过这里；
- 控制端口不在 8765–8774 的那一份（开发副本）不认 flash/，行为同没有 flash/ 时。

控制（_flash_control）谁能发：本机控制页，以及没带 Origin 的本机进程（curl、本地脚本；app/server.py 把它们
也当控制面）。后者只能发停止：开始、继续回 local_only（app/server.py CONTROL_SOURCE，直播助手平台轮廓 §5.6）。
内置拉起（_open_flash_helper 走 flash/ 那条路）也只收控制页发的。
「开始」还要点两下、两下都到后端（step=arm、step=fire，见 _flash_take_arm）。这两条防的是误触和「只发一条消息的
脚本」，不是安全边界：所以闪购控制的安全边界仍是「连得上本机 127.0.0.1 的控制端口」，不是密钥文件的 600 权限。同一用户的
进程本来就能直接读那个文件、自己去 POST 9334，借这条路不多得什么；多出来的只是连得上回环、却读不到这个用户
~/Library 的进程（别的账户、带网络权限的沙盒应用），在单用户的中控电脑上可以接受（没带 Origin 的连接现在
本来就能发 disk_delete、apply_update，这两个比开始、停止危险）。剩下一个契约本身的限制：有进程占了 9334、照着契约回 /status，
就拿得到密钥（本机回环上的明文 HTTP，客户端没法认证服务端）。这里能做的是看过 /status 的回话像闪购助手才读密钥、
才发（不然 no_status）：开始、继续看最近一次轮询（连上并读懂了、schema 是 1、page 是契约里的代码，见
StatusTracker.control_refusal）；停止不看上一次读得怎么样，发之前当场读一次，连得上、schema 是 1 就发（见
flash_sale.stop_precheck、_flash_stop_run：停止在出事时也要发得出去）。挡得住碰巧在 9334 上回 JSON 的别的服务，
挡不住存心冒充的进程。
"""
import asyncio
import random
import sys
import time
from urllib.parse import urlsplit

from . import action_log
from . import flash_sale
from . import settings as _settings
from .i18n import L, LN
from .server import CONTROL_SOURCE

# 终端行里的动作名（终端永远是中文）
_CTL_NAMES = {"start": "开始", "stop": "停止", "resume": "继续"}   # i18n: terminal
# 闪购助手没有接受以外的几种结果在终端怎么说（页面拿到的是同一个代码，文案在 web/flash.js）
_CTL_OUTCOMES = {"no_status": "没有发出", "no_token": "没有发出", "unreachable": "连不上",
                 "no_answer": "没有回话", "bad_reply": "回话读不出", "failed": "出错",
                 "local_only": "没有发出", "not_confirmed": "没有发出"}   # i18n: terminal
_CTL_REFUSED = "没有接受"   # i18n: terminal
# settings.json 里指定的位置用不了（flash_sale.configured_app 的原因代码）：终端一行，同一种只打一次。
# wrong_name 那一句写的是 flash_sale.APP_NAMES 的两个名字（新名字在前）
_CFG_PROBLEMS = {
    "bad_value": "[警告] 闪购助手：settings.json 的 flash_sale.app_path 不是一个路径，没用它",
    "not_absolute": "[警告] 闪购助手：settings.json 的 flash_sale.app_path 不是完整路径，没用它",
    "wrong_name": "[警告] 闪购助手：settings.json 的 flash_sale.app_path 指的不是 {}，也不是 {}，没用它".format(
        *flash_sale.APP_NAMES),
}
# 内置拉起（0.21.0）没找到能用的 Node 时终端怎么说（flash_sale.find_node 的原因代码）。只进终端：浮层里那一句不带这些词
_NODE_PROBLEMS = {"missing": "没找到 Node", "too_old": "Node 的版本低于 22", "no_version": "读不出 Node 的版本"}   # i18n: terminal
# 后台的接口第一次有应答以后，再看这次拉起的那个进程这么久（秒，每 flash_sale.LAUNCH_POLL_SEC 秒 poll 一次）：
# 这段时间里它以非 0 退出、接口又连不上了，补一句「没能打开」（见 _flash_watch_started）
_LAUNCH_WATCH_SEC = 35
# 动作记录里 running、暂停原因的变化，在我们按的那条指令收掉进度之后这么久（秒）里，方向对得上的还算是它造成的
_OBSERVE_WINDOW_SEC = 60


class FlashSaleMixin:
    def _init_flash_sale(self):
        # 有没有闪购按钮（整个功能在不在）：本程序文件夹里有 flash/launcher.mjs，或找到了 .app，或者启动时 9334 上的
        # /status 像闪购助手的回话（launch-7 B）
        self._flash_on = False
        self._flash_app = None          # 找到的 .app 路径；None = 没找到，这时没有「打开闪购助手」（状态里 app_found=false）
        self._flash_launcher = None     # flash/launcher.mjs 的路径（0.21.0）；None = 没有，这时照旧 open -a 那个 .app
        self._flash_platform = None     # attach 时定下的平台、候选位置：打开浮层时再找（_flash_find）用同一组
        self._flash_candidates = None
        self._flash_settings = None     # 读 settings 的函数；None = 调用那一刻取 settings.load_settings（测试换文件）
        self._flash_task = None         # 轮询任务
        self._flash_base = None         # StatusTracker 最近交出来的状态（还没叠上控制指令的进度）
        self._flash_last = None         # 上次发布的 dict：没变就不广播（一次广播最坏被卡死的页面拖 2 秒）
        self._flash_conn_prev = None    # 上一次的 conn：终端行只在跳变时打
        self._flash_why_prev = None     # 上一次 bad_response 的原因：原因变了也算跳变
        self._flash_tracker = flash_sale.StatusTracker()
        self._flash_boost_until = None  # 点「打开」open 返回 0（或拉起了后台）、或控制指令被接受之后快查到哪一刻（单调时钟）
        self._flash_wake_ev = None      # 唤醒轮询；首次使用时才建（Python 3.9 构造 Event 就绑事件循环）
        self._flash_pub_lock = None     # (事件循环, asyncio.Lock)：轮询和控制两条路发布状态时排队，见 _flash_refresh
        self._flash_opening = False     # 防连点：上一次 open 还没返回、或上一次拉起还在等它应答
        # 控制指令的进度：None，或 {"action", "phase", "until"}。phase 是 sending（在途）、waiting（已接受、
        # 等它生效，until 是等到哪一刻，单调时钟），或 retrying（只有停止：上一次没被接受，隔 3 秒再试，见
        # _flash_stop_run）；waiting 时看到过生效、还在等页面稳下来，另带 "seen": True（见 _flash_check_control）。
        # 发布时只带 action 和 phase（见 _flash_compose）
        self._flash_ctl = None
        self._flash_logged = set()      # 已经打过的异常种类、schema：同一种只打一次
        # 「开始」的第一下（{"id", "at"}，at 是单调时钟）：控制页发 step=arm 时记下，step=fire 来时取走（只用一次），
        # 停止也把它清掉。见 _flash_take_arm
        self._flash_arm = None
        # 可注入（同 _brand_dir_opener）：测试换成假的，绝不碰本机真的 9334、绝不读本机真的控制密钥，
        # 也不真的执行 open。地址和密钥位置取的是此刻模块里的值（tests/conftest.py 已换掉）
        self._flash_fetch = flash_sale.fetch_status
        self._flash_url = flash_sale.STATUS_URL
        self._flash_post = flash_sale.post_control
        self._flash_ctl_base = flash_sale.CONTROL_BASE
        self._flash_read_token = flash_sale.read_control_token
        self._flash_exec = None         # None = asyncio.create_subprocess_exec（调用时取）
        # 内置拉起（0.21.0）可注入的几样：None = 调用那一刻取 flash_sale 里的（tests/conftest.py 已把它们换成找不到）。
        # 测试绝不真的找 Node、真的起后台
        self._flash_find_node = None
        self._flash_start_launcher = None
        self._flash_recorded = None
        self._flash_write_record = None
        self._flash_launch_sleep = asyncio.sleep   # 等后台应答时两次读 /status 之间的等待（测试换成拨钟的假 sleep）
        self._flash_proc = None         # 这次运行里拉起的后台（Popen）：留着引用好回收它，也用来看它还在不在。绝不结束它
        self._flash_launch_said = None  # 这一次拉起已经写进浮层的进度句（「正在打开…」）；拉起结束就清掉。见 _open_flash_helper
        self._flash_mono = time.monotonic   # 陈旧、卡住、等生效都按单调时钟计（合盖睡眠时它不走，见 StatusTracker）
        self._flash_retry_sleep = asyncio.sleep   # 停止两次尝试之间的等待（测试换成拨钟的假 sleep）
        # 本机动作记录（app/action_log.py，§14）。记录的时间和编号的随机数可注入（测试钉死，不然终端、记录逐字节比不了）
        self._flash_now = time.time
        self._flash_rand = lambda: random.getrandbits(16)
        self._flash_actions = action_log.ActionLog(now=lambda: self._flash_now())
        self._flash_cmds = []           # 最近 4 条发出去的指令 [{"cmd": 编号, "carried": 请求体里真带了 request_id 吗}]，最近的在后；被拒的不在这里
        self._flash_refused_ids = []    # 最近 4 条被拒的（没发出去的）指令编号：只用来让新编号不和它们撞，不算「我们的指令」
        self._flash_ctl_cmd = None      # 此刻 self._flash_ctl 是哪条指令的（None = 没有进度）；不放进 self._flash_ctl 本身
        self._flash_closed = None       # 最近一条被接受的指令在哪一刻收掉了进度 {"cmd", "at"（单调时钟）}，observed 对号用
        self._flash_arm_gap = None      # 最近一次 fire 离它的 arm 多少毫秒（_flash_take_arm 顺手存的）
        self._flash_obs_prev = None     # 上一跳 _flash_observe 记下的 {fresh, page, running, paused}
        self._flash_prev_page = None
        self._flash_ls = None           # last_stop 的基线 {"key": …}；None = 还没读到过

    # ---- 启动、停止 ----

    async def attach_flash_sale(self, platform=None, candidates=None):
        """main.py 在第一次 hello 之前调。不是 macOS 什么都不做。找到了 .app，或者没找到、但当场读的一次 /status 像闪购助手的
        回话（launch-7 B），才写 config 键、起轮询。没找到时终端一行。任何异常都吞掉，不挡启动。
        没找到时的那一次 /status 最多 4 秒（fetch_status：连接 2 秒、读 2 秒）；没人在听时立刻连不上。
        0.21.0 起本程序文件夹里有 flash/launcher.mjs 也算装了，这时不读那一次 /status、也不打「没找到」那一行。
        这里只看文件在不在：绝不在启动时拉起它的后台（只有人点「打开闪购助手」才拉起）。"""
        try:
            platform = sys.platform if platform is None else platform
            if platform != "darwin":
                return
            self._flash_platform, self._flash_candidates = platform, candidates
            launcher = self._flash_locate_launcher()
            app, looked = self._flash_locate()
            if launcher is None and app is None:
                self._flash_log_missing(looked)
                kind, value = await self._flash_fetch(self._flash_url)
                refusal = flash_sale.status_refusal(kind, value)
                if refusal is not None:
                    if refusal != "not_ok":
                        print("[信息] 闪购助手：{} 的 /status 不像闪购助手的回话（{}），不显示闪购按钮".format(
                            self._flash_where(), refusal))
                    return
            self._flash_app = app
            self._flash_launcher = launcher
            self._flash_on = True
            self._flash_base = flash_sale.empty_state("checking")
            state = self._flash_compose()
            self._flash_last = state
            self._flash_conn_prev = "checking"
            # 发布闸（flash_sale.START_ENABLED）：页面据此画不画「开始」「继续」。和 flash_sale 一起，接上了才有
            self.server.config["flash_start_enabled"] = flash_sale.START_ENABLED is True
            self.server.config["flash_sale"] = state
            if launcher is not None:
                print("[信息] 闪购助手：本程序文件夹里有它的后台（{}），开始查看 {} 的状态".format(
                    launcher, self._flash_where()))
            elif app is not None:
                print("[信息] 闪购助手：已装，开始查看 {} 的状态".format(self._flash_where()))
            else:
                print("[信息] 闪购助手：没找到程序，但 {} 的 /status 像闪购助手的回话，开始查看它的状态（没有「打开闪购助手」）"
                      .format(self._flash_where()))
            self._start_flash_watch()
        except Exception as exc:
            print("[警告] 闪购助手：启动时出错（{}），这一次不显示闪购按钮".format(type(exc).__name__))
            self._flash_on = False
            self._flash_app = None
            self._flash_launcher = None
            self.server.config.pop("flash_sale", None)
            self.server.config.pop("flash_start_enabled", None)

    # ---- 找程序 ----

    def _flash_locate_launcher(self):
        """本程序文件夹里有没有闪购助手的后台（flash/launcher.mjs，只看文件在不在）→ 路径或 None。控制端口不在
        8765–8774 的那一份（开发副本）一律当没有：终端一行，行为和没有 flash/ 时一样。"""
        try:
            found = flash_sale.find_launcher(platform=self._flash_platform)
        except Exception:
            return None
        if found is None:
            return None
        port = getattr(self.server, "port", None)
        if not flash_sale.launch_port_ok(port):
            self._flash_log_once("launch:port",
                                 "[信息] 闪购助手：控制端口 {} 不在 8765–8774 里，这一份不拉起它的后台".format(port))
            return None
        return found

    def _flash_locate(self):
        """找一次 .app（只看文件系统）→ (路径或 None, 按先后看过的位置)。settings.json 里指定的位置优先，用不了的跳过
        （终端一行，同一种只打一次）；再看候选位置。启动时（attach_flash_sale）和打开浮层时（_flash_find）各调一次。
        settings.json 读不出、坏了都当没指定（load_settings 自己备份坏文件、交回空的）。"""
        saved = (self._flash_settings or _settings.load_settings)()
        configured, problem = flash_sale.configured_app(saved)
        if problem is not None:
            self._flash_log_once("cfg:" + problem, _CFG_PROBLEMS[problem])
        looked = flash_sale.app_search_paths(candidates=self._flash_candidates, configured=configured)
        app = flash_sale.find_app(platform=self._flash_platform, candidates=self._flash_candidates,
                                  configured=configured)
        if configured is not None and app != configured:
            self._flash_log_once("cfg:missing:{}".format(configured),
                                 "[警告] 闪购助手：settings.json 的 flash_sale.app_path 指的 {} 不存在（或不是文件夹），没用它"
                                 .format(configured))
        return app, looked

    def _flash_log_missing(self, looked):
        """没找到 .app：终端一行（双击 .app 启动时进运行日志），说两个名字都找过（flash_sale.APP_NAMES，新名字在前），
        列出按先后看过哪几处、本机指定位置写在哪个键里。"""
        print("[信息] 闪购助手：没找到 {} 或 {}（找过 {}）。装在别处的话，可以把完整路径写进 settings.json 的 "
              "flash_sale.app_path".format(*flash_sale.APP_NAMES, "、".join(str(p) for p in looked)))

    def _flash_find(self):
        """控制页打开闪购浮层时发的 flash_find（handle_control 调，同步）：再找一次 .app，装完、挪完、改了 settings.json
        都不用重启。不带参数（带了也不看）：找的位置只来自 settings.json 和写死的候选位置。只看文件系统，不连 9334。
        没有闪购按钮时什么都不做（没有按钮就打不开浮层）。找到的和上次一样：什么都不做、不打印；不一样：终端一行（找到了
        哪一个，或者和启动时同一句「没找到」），交回发布的协程（状态里的 app_found 变了才真的广播）。
        0.21.0 起连本程序文件夹里的 flash/launcher.mjs 一起再看一次（只看文件在不在，不拉起）：它来了、走了各一行；
        它在的时候 .app 没了不打「没找到」（「打开闪购助手」照样有）。flash/ 前后都没有时，打印和 0.20.0 一样。"""
        if not self._flash_on:
            return None
        found, looked = self._flash_locate()
        launcher = self._flash_locate_launcher()
        if found == self._flash_app and launcher == self._flash_launcher:
            return None
        if launcher != self._flash_launcher:
            if launcher is None:
                print("[信息] 闪购助手：本程序文件夹里它的后台不在了（{}）".format(self._flash_launcher))
            else:
                print("[信息] 闪购助手：找到了它的后台 {}".format(launcher))
        if found != self._flash_app:
            if found is not None:
                print("[信息] 闪购助手：找到了 {}".format(found))
            elif launcher is None:
                self._flash_log_missing(looked)
        self._flash_app, self._flash_launcher = found, launcher
        return self._flash_refresh()

    def _start_flash_watch(self):
        if self._flash_task is not None:
            return
        self._flash_task = self._spawn(self._flash_watch())

    def stop_flash_watch(self):
        """退出时（main.py 的收尾、关窗口的 close_session）调；也给测试用。可重入，绝不抛。
        只停轮询。在途的控制请求（_flash_control_run）不取消，让它发完：POST 最多 4 秒（连接 2 秒、读 2 秒）。
        尤其是「停止」：半路取消了，不知道闪购助手收到没有，还不如让它发完；停止的重试（_flash_stop_run）也不取消。
        进程等不等得到它看收尾的时限，结果广播不到页面也没关系（页面已经关了）。"""
        task = getattr(self, "_flash_task", None)
        self._flash_task = None
        if task is not None:
            task.cancel()

    # ---- 轮询 ----

    async def _flash_watch(self):
        """第一次不等，直接查。每一跳单独兜异常：一个 except 包住整个循环，出一次错轮询就永久停了
        （app/viewer_share.py _viewer_ip_watch 是反例，app/pipeline.py _stats_loop 那段注释讲了教训）。"""
        while True:
            try:
                await self._flash_tick()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self._flash_log_once("tick:" + type(exc).__name__,
                                     "[警告] 闪购助手：查状态出错（{}），下一次照常".format(type(exc).__name__))
            await self._flash_sleep(self._flash_interval())

    async def _flash_tick(self):
        self._flash_reap()
        kind, value = await self._flash_fetch(self._flash_url)
        base = self._flash_base = self._flash_tracker.update(kind, value, self._flash_mono())
        try:
            self._flash_observe(base)           # 只记账，出什么错都不挡这一跳
        except Exception:
            pass
        self._flash_recap_note(base)            # 每场回顾的记账（app/pipeline_flash_recap.py）：自己兜异常，只读 base
        await self._flash_remind(base)          # 四类事在顶部提示里各出一条（app/pipeline_flash_remind.py）：自己兜异常，只读 base
        owner = self._flash_ctl_cmd             # 等生效的是哪条指令：check_control 收掉进度之前取
        owner_action = (self._flash_ctl or {}).get("action")
        event = self._flash_check_control(base)
        if self._flash_ctl is None and owner is not None:
            self._flash_ctl_cmd = None
            self._flash_closed = {"cmd": owner, "action": owner_action, "at": self._flash_mono()}
        await self._flash_refresh()
        self._flash_log_transition(base)
        if event is not None:
            await self._flash_control_event(*event, cmd=owner)

    def _flash_reap(self):
        """每一跳轮询顺手做：这次运行里拉起的后台要是已经退出，poll 一次把它回收掉（不然它在进程表里一直留着一行），
        并把引用清掉；还在就留着。只 poll，绝不结束它。出什么错都不挡这一跳。"""
        proc = self._flash_proc
        if proc is None:
            return
        try:
            if proc.poll() is not None:
                self._flash_proc = None
        except Exception:
            pass

    def _flash_interval(self):
        boost = self._flash_boost_until
        if boost is not None and self._flash_mono() < boost:
            return flash_sale.POLL_OK_SEC
        return flash_sale.POLL_OK_SEC if self._flash_conn_prev == "ok" else flash_sale.POLL_DOWN_SEC

    def _flash_wake_event(self):
        if self._flash_wake_ev is None:
            self._flash_wake_ev = asyncio.Event()
        return self._flash_wake_ev

    async def _flash_sleep(self, sec):
        """睡 sec 秒，或者被 _flash_wake 叫醒（点了「打开」open 返回 0 或拉起了后台、控制指令被接受）。"""
        ev = self._flash_wake_event()
        try:
            await asyncio.wait_for(ev.wait(), sec)
        except asyncio.TimeoutError:
            pass
        finally:
            ev.clear()

    def _flash_wake(self):
        self._flash_wake_event().set()

    # ---- 轮询看到的变化（动作记录的 observed 行） ----

    def _flash_attribute(self, what, value):
        """这一处变化是不是我们刚按的那条指令造成的 → ("tlt_command", 编号) 或 ("unknown", None)。拿不准一律 unknown。
        - 指令在等生效（phase=waiting，这一跳 check_control 还没收掉它：同一跳生效也算）：方向对得上才算；
        - 指令的进度刚收掉不到 OBSERVE_WINDOW_SEC 秒（含刚好 60 秒）：同样看方向。停止被接受但还在排队，过一会儿才送到页面，
          就是这种；隔了更久、没被接受的、还在发送或重试的，都不算。
        方向：停止 ↔ running 变 false；开始、继续 ↔ running 变 true；暂停原因只有继续、而且变成没有暂停时才算。"""
        ctl = self._flash_ctl
        if ctl is not None and ctl.get("phase") == "waiting" and self._flash_ctl_cmd is not None:
            cmd, action = self._flash_ctl_cmd, ctl.get("action")
        else:
            closed = self._flash_closed
            if closed is None or self._flash_mono() - closed["at"] > _OBSERVE_WINDOW_SEC:
                return "unknown", None
            cmd, action = closed["cmd"], closed.get("action")
        if what == "running":
            fits = (action == "stop" and value is False) or (action in ("start", "resume") and value is True)
        else:
            fits = action == "resume" and value is None
        return ("tlt_command", cmd) if fits else ("unknown", None)

    def _flash_observe(self, base):
        """每一跳查完先调（_flash_tick）：把 running、暂停原因的变化、闪购助手自己报的上一次停止（last_stop）写进动作记录
        的 observed 行。只记账：不改状态、不发布、不打印。
        - 只拿「这一跳真的读到了」的值（StatusTracker.last_ok：连上之后第一次没查到时交回的是上一份，不算）；上一次读到的值在
          _flash_obs_prev，第一次只当基线、不写；
        - running、paused_reason 变了写一行，source 只有 tlt_command 和 unknown（见 _flash_attribute）；
        - last_stop 要这一跳和上一跳都是真读到的、page 都是 ok、stop_pending 不是 true 才读（停止还在排队、页面在加载或没列表时
          那一项可能是旧的）；第一次读到的当基线；at 变大、或 at 一样而 (how, by, request_id) 变了才写 stop_reported。
          request_id 是我们最近 4 条发出去的指令的编号之一（被拒的不算），source 记 tlt_command、matched_id 记它；回显只记是不是，不记别人的编号。"""
        fresh = self._flash_tracker.last_ok() and base.get("conn") == "ok"
        page = base.get("page")
        prev, prev_page = self._flash_obs_prev, self._flash_prev_page
        self._flash_prev_page = page if fresh else None
        if not fresh:
            if prev is not None:
                self._flash_obs_prev = dict(prev, fresh=False)
            return
        ours = {item["cmd"] for item in self._flash_cmds}
        last = base.get("last_stop") if isinstance(base.get("last_stop"), dict) else None
        echo = bool(last and last.get("request_id") in ours)
        running, paused = base.get("running"), base.get("paused_reason")
        if prev is not None:
            if isinstance(running, bool) and isinstance(prev.get("running"), bool) and running != prev["running"]:
                source, matched = self._flash_attribute("running", running)
                self._flash_record("observed", what="running", value=running, source=source, matched_id=matched, echo=echo)
            if paused != prev.get("paused"):
                source, matched = self._flash_attribute("paused", paused)
                self._flash_record("observed", what="paused", value="none" if paused is None else paused,
                                   source=source, matched_id=matched, echo=echo)
        readable = (prev is not None and prev.get("fresh") and page == "ok" and prev_page == "ok"
                    and base.get("stop_pending") is not True)
        if readable:
            self._flash_read_last_stop(last, ours)
        self._flash_obs_prev = {"fresh": True, "running": running, "paused": paused}

    def _flash_read_last_stop(self, last, ours):
        key = None
        at = None
        if last is not None:
            at = flash_sale.parse_iso(last.get("at"))
            key = (last.get("how"), last.get("by"), last.get("request_id"))
        old = self._flash_ls
        if old is None:                      # 第一次读到：只当基线
            self._flash_ls = {"at": at, "key": key}
            return
        if last is None or at is None:
            return
        newer = old["at"] is None or at > old["at"]
        same_time_changed = old["at"] is not None and at == old["at"] and key != old["key"]
        if not (newer or same_time_changed):
            return
        self._flash_ls = {"at": at, "key": key}
        rid = last.get("request_id")
        mine = rid in ours
        self._flash_record("observed", what="stop_reported", value=None, source="tlt_command" if mine else "unknown",
                           matched_id=rid if mine else None, echo=mine, how=last.get("how"), by=last.get("by"),
                           reported_id=rid if mine else None, reported_at=last.get("at"))

    # ---- 发布 ----

    def _flash_compose(self):
        """最近一次查到的状态叠上此刻控制指令的进度：control 换成 {"action", "phase"}（不带 until：它不变，
        但下发了也没用，页面不自己计时），attention 跟着重算（开始、继续被接受后等生效的那 30 秒里，有几种情况
        不算要人处理，见 flash_sale.attention）；再带上 app_found（找没找到 flash/ 里的后台或 .app）。每次一个新 dict，
        不原地改 base。"""
        base = self._flash_base
        if base is None:
            return None
        ctl = self._flash_ctl
        shown = None if ctl is None else {"action": ctl["action"], "phase": ctl["phase"]}
        # 找没找到（flash/ 里的后台或 .app）：false 时页面不画「打开闪购助手」（launch-7 B）。每一份都带，hello 和广播一样
        state = dict(base, control=shown,
                     app_found=self._flash_app is not None or self._flash_launcher is not None)
        if base.get("control") != shown:
            state["attention"] = flash_sale.attention(state)
        return state

    def _flash_lock(self):
        loop = asyncio.get_running_loop()
        held = self._flash_pub_lock
        if held is None or held[0] is not loop:
            held = self._flash_pub_lock = (loop, asyncio.Lock())
        return held[1]

    async def _flash_refresh(self):
        """把此刻的状态（_flash_compose）发出去，没变就不发。轮询和控制两条路都走这里，在一把锁里排队：
        合成和广播之间有 await，不排队的话先合成的那份可能后到页面——页面停在旧的控制进度上，之后合成出来的
        又和「上次发的」相等，不会再发。在锁里才合成，所以排在后面的那一次发的一定是最新的。"""
        async with self._flash_lock():
            state = self._flash_compose()
            if state is None:
                return False
            return await self._flash_publish(state)

    async def _flash_publish(self, state):
        """和上次发布的比，没变就不发。不下发 updated_at（它每 2 秒变一次，下发了去重就失效），
        所以只有真正的变化才广播。先写 config（hello 整份带上，重连自动补发），再广播；每次一个新 dict，
        不原地改：hello 和缓存共用这个对象。"""
        if state == self._flash_last:
            return False
        self.server.config["flash_sale"] = state
        self._flash_last = None         # 广播半路出错：下一跳再发一次
        await self.server.broadcast(dict(state, type="flash_sale"))
        self._flash_last = state
        return True

    # ---- 终端 ----

    def _flash_where(self):
        try:
            return urlsplit(self._flash_url).netloc or str(self._flash_url)
        except (TypeError, ValueError):
            return str(self._flash_url)

    def _flash_log_once(self, key, line):
        if key in self._flash_logged:
            return
        self._flash_logged.add(key)
        print(line)

    def _flash_log_transition(self, state):
        conn = state.get("conn")
        prev, self._flash_conn_prev = self._flash_conn_prev, conn
        why = self._flash_tracker.why if conn == "bad_response" else None
        prev_why, self._flash_why_prev = self._flash_why_prev, why
        if conn == "ok":
            if prev != "ok":
                print("[信息] 闪购助手：已连上 {}（版本 {}）".format(
                    self._flash_where(), state.get("app_version") or "?"))
            schema = self._flash_tracker.schema
            if schema != 1:
                self._flash_log_once("schema:{}".format(schema),
                                     "[信息] 闪购助手：/status 的 schema 是 {}，按 1 尽量读".format(schema))
        elif conn == "unreachable":
            if prev != "unreachable":
                print("[信息] 闪购助手：连不上 {}，之后每 {} 秒查一次".format(
                    self._flash_where(), self._flash_interval()))
        elif conn == "bad_response":
            # 进入读不出、或原因变了才打一行（同连不上：一直这样就不刷屏）。no_answer 是连得上、没回话：
            # 只写看到的，不说它卡住了
            if prev != "bad_response" or prev_why != why:
                what = "没有回话" if why == "no_answer" else "返回的内容读不出"   # i18n: terminal
                print("[警告] 闪购助手：{} {}（{}）".format(self._flash_url, what, why))

    def _flash_log_control(self, action, error, detail=None, tries=1, retrying=False, cmd=None):
        """终端一行中文：「闪购助手：中控请求开始 → 已接受 / 没有接受（代码）」，没发出、连不上、没回话另有说法。
        停止再试过的（tries > 1）末尾带「第 n 次」「一共试了 n 次」；retrying：停止第一次没被接受、接下来要再试。
        不打密钥、不打商品标题：detail 只会是读密钥的原因代码、没发的原因（schema、page，或停止当场读 /status 时的
        原因代码，见 _flash_control、flash_sale.stop_precheck），或者异常的类型名。
        cmd 只在这一次请求体真带了 request_id 时才传（调用方判断）：行尾多一个「（编号 …）」。闸关、重试作废、
        被拒的行不传，整行同 0.21.2。"""
        name = _CTL_NAMES.get(action, action)
        tail = "" if cmd is None else "（编号 {}）".format(cmd)   # i18n: terminal
        if error is None:
            more = "" if tries <= 1 else "（第 {} 次）".format(tries)   # i18n: terminal
            print("[信息] 闪购助手：中控请求{} → 已接受{}{}".format(name, more, tail))
            return
        code = error if detail is None else "{}：{}".format(error, detail)   # i18n: terminal
        if retrying:
            more = "，{} 秒内每 {} 秒再试".format(flash_sale.STOP_RETRY_SEC, flash_sale.STOP_RETRY_GAP_SEC)   # i18n: terminal
        else:
            more = "" if tries <= 1 else "，一共试了 {} 次".format(tries)   # i18n: terminal
        print("[警告] 闪购助手：中控请求{} → {}（{}）{}{}".format(name, _CTL_OUTCOMES.get(error, _CTL_REFUSED), code, more, tail))

    # ---- 本机动作记录（app/action_log.py，§14） ----

    def _flash_record(self, kind, **fields):
        """写一行动作记录，加上这一场的名字和直播状态。任何出错都吞掉：记录挡不了指令。写失败、写满了各在终端说一次。"""
        try:
            log = self._flash_actions
            log.write(kind, session=action_log.session_name(self), live=action_log.live_state(self), **fields)
            while True:
                notice = log.pop_notice()
                if notice is None:
                    break
                if notice == "write_failed":
                    self._flash_log_once("actions:write_failed", "[警告] 闪购助手：动作记录写不进去，之后写得进去时补一行说明")
                elif notice == "capped":
                    self._flash_log_once("actions:capped", "[警告] 闪购助手：动作记录今天写满了，后面的不再记（停止留了余量）")
        except Exception:
            pass

    def _flash_begin(self, action, rejected=False, reason=None, prev_cmd=None, with_id=False):
        """一条指令开始：取一个编号、记进最近几条、写 request 行 → 编号。rejected 的（没发、不会发）with_id 恒为 False。
        编号取不出（不该发生）就返回 None：后面所有记录的位置都容许 None。"""
        try:
            taken = {item["cmd"] for item in self._flash_cmds} | set(self._flash_refused_ids)
            cmd = action_log.new_command_id(self._flash_now(), self._flash_rand, taken)
            if rejected:
                self._flash_refused_ids = (self._flash_refused_ids + [cmd])[-4:]
            else:
                self._flash_cmds = (self._flash_cmds + [{"cmd": cmd, "carried": False}])[-4:]
            base = self._flash_base or {}
            self._flash_record("request", cmd=cmd, action=action, origin="page" if CONTROL_SOURCE.get() == "page" else "local",
                               rejected=rejected, reason=reason, app_version=base.get("app_version"),
                               with_id=bool(with_id) and not rejected, arm_gap_ms=self._flash_arm_gap if action == "start" else None,
                               prev_cmd=prev_cmd)
            return cmd
        except Exception:
            return None

    def _flash_use_id(self, version=None):
        """这次的请求体要不要带编号：闪购助手版本 ≥ 0.10.0。version 缺省取最近一次轮询读到的。"""
        if version is None:
            version = (self._flash_base or {}).get("app_version")
        return flash_sale.supports_request_id(version)

    def _flash_mark_carried(self, cmd, carried):
        for item in self._flash_cmds:
            if item["cmd"] == cmd:
                item["carried"] = bool(carried)

    def _flash_carried(self, cmd):
        """这条指令的请求体真带了 request_id 吗（终端行的编号后缀只在这时加）→ 编号或 None。"""
        for item in self._flash_cmds:
            if item["cmd"] == cmd and item["carried"]:
                return cmd
        return None

    def _flash_note_result(self, cmd, action, error, detail=None, tries=1, rejected=False, prev_cmd=None):
        self._flash_record("result", cmd=cmd, action=action, ok=error is None, error=error, detail=detail,
                           tries=tries, rejected=rejected, prev_cmd=prev_cmd)

    # ---- 「打开闪购助手」 ----

    def _open_flash_helper(self):
        """控制页的 open_flash_helper 指令（handle_control 调，同步）。没装、或上一次还没返回就什么都不做。
        放后台跑，不在这里 await：免得挡住同一页面后面的「停止」（同 retranslate、apply_update）。
        手机同看发不进来（app/viewer.py _handle_inbound 只认 retranslate），浮窗页的入站一律丢弃。
        0.21.0 起本程序文件夹里有 flash/ 时走 _flash_launch_run（内置拉起），没有时照旧 open -a；内置拉起只收控制页
        发的（同开始、继续）：没带 Origin 的本机进程发来的不拉起，终端一行。消息里别的键一概不看。
        拉起还在进行时控制页再点一次：不再拉，只把已经说过的进度句再发一遍。页面每点一次都先清掉浮层里那一句
        （web/app.js），不补的话要一直空到结果出来，看起来像没点上。"""
        if self._flash_opening:
            if self._flash_launch_said is not None and CONTROL_SOURCE.get() == "page":
                self._spawn(self._flash_say_again())
            return None
        launcher = self._flash_launcher
        if launcher is not None:
            if CONTROL_SOURCE.get() != "page":
                print("[信息] 闪购助手：没带 Origin 的本机进程发来的「打开」不拉起后台，要在控制页上点")
                return None
            self._flash_opening = True
            self._spawn(self._flash_launch_run(launcher))
            return None
        if self._flash_app is None:
            return None
        self._flash_opening = True
        self._spawn(self._flash_open_run())
        return None

    async def _flash_open_run(self):
        """open -a <完整路径>，看返回码。0：之后 BOOST_SEC 秒里每 3 秒查一次，并马上查一次（状态自己会变，
        不发提示）。非 0、超时、出错：终端一行，再发一条 notice（where=flash，页面写在闪购浮层里）。
        open 的标准错误接成管道读回来（launch-8）：里面系统给的错误号（flash_sale.open_error_codes，例如 -10669）和返回码
        一起照实写给人，再说能做什么；标准错误整理成一行进终端。只写观察到的事，不猜原因、不解释那个号（CLAUDE.md 第八条）。"""
        rc = None
        codes = ()
        try:
            argv = flash_sale.open_argv(self._flash_app)
            print("[信息] 闪购助手：执行 open -a {}".format(self._flash_app))
            run = self._flash_exec or asyncio.create_subprocess_exec
            err = b""
            try:
                proc = await run(*argv, stdout=asyncio.subprocess.DEVNULL,
                                 stderr=asyncio.subprocess.PIPE)
                _out, err = await asyncio.wait_for(proc.communicate(), flash_sale.OPEN_TIMEOUT_SEC)
                rc = proc.returncode
            except asyncio.CancelledError:
                raise
            except asyncio.TimeoutError:
                print("[警告] 闪购助手：open 等了 {} 秒还没返回".format(flash_sale.OPEN_TIMEOUT_SEC))
            except Exception as exc:
                print("[警告] 闪购助手：open 没能执行（{}）".format(type(exc).__name__))
            if rc == 0:
                self._flash_boost_until = self._flash_mono() + flash_sale.BOOST_SEC
                self._flash_wake()
                return
            if rc is not None:
                output = flash_sale.open_output_text(err)
                # 号从整段里找：进终端的那一行最多 OPEN_OUTPUT_SHOW 个字，截掉的后半段里也可能有
                codes = flash_sale.open_error_codes((err or b"").decode("utf-8", "replace"))
                print("[警告] 闪购助手：open 返回 {}，没有打开{}".format(
                    rc, "（系统错误号 {}）".format("、".join(str(c) for c in codes)) if codes else ""))
                if output:
                    print("[警告] 闪购助手：open 的输出：{}".format(output))
            await self.server.broadcast({"type": "notice", "where": "flash",
                                         "text": self._flash_open_failure_text(rc, codes)})
        finally:
            self._flash_opening = False

    @staticmethod
    def _flash_open_failure_text(rc, codes):
        """「打开闪购助手」没打开时浮层里那一句（launch-8）：发生了什么（open 的返回码、系统给的错误号，照实写），
        再说能做什么（到访达里双击它）。rc 是 None：open 没能执行或者没返回，没有返回码可写。不解释错误号、不猜原因。"""
        if rc is None:
            return L("没能打开闪购助手。可以在访达里双击闪购助手，再试一次。",
                     "Couldn’t open Flash Sale Helper. Double-click Flash Sale Helper in Finder to try again.")
        if not codes:
            return L("没能打开闪购助手（open 返回 {}）。可以在访达里双击闪购助手，再试一次。",
                     "Couldn’t open Flash Sale Helper (open returned {}). "
                     "Double-click Flash Sale Helper in Finder to try again.").format(rc)
        return LN(len(codes), "没能打开闪购助手（open 返回 {}，系统错误号 {}）。可以在访达里双击闪购助手，再试一次。",
                  "Couldn’t open Flash Sale Helper (open returned {}, system error {}). "
                  "Double-click Flash Sale Helper in Finder to try again.",
                  "Couldn’t open Flash Sale Helper (open returned {}, system errors {}). "
                  "Double-click Flash Sale Helper in Finder to try again.").format(
                      rc, L("、", ", ").join(str(c) for c in codes))

    # ---- 内置拉起（0.21.0）：本程序文件夹里有 flash/ 时，「打开闪购助手」走这里 ----

    def _flash_speed_up(self):
        """接下来 BOOST_SEC 秒里每 3 秒查一次，并马上查一次（同 open 返回 0、控制指令被接受之后）。"""
        self._flash_boost_until = self._flash_mono() + flash_sale.BOOST_SEC
        self._flash_wake()

    async def _flash_say(self, text):
        """写进闪购浮层的那一句（notice，where=flash）。浮层里后到的一句换掉前一句；页脚照样一句一句排队
        （每句至少停 10 秒，同一句不重复排，见 web/app.js queueNotice）。广播出错不往外抛。"""
        try:
            await self.server.broadcast({"type": "notice", "where": "flash", "text": text})
        except Exception as exc:
            self._flash_log_once("say:" + type(exc).__name__,
                                 "[警告] 闪购助手：发提示出错（{}）".format(type(exc).__name__))

    async def _flash_say_again(self):
        """拉起还在进行时再点一次：把已经说过的进度句再发一遍。到真正要发的这一刻再看一次：结果已经要出来了
        （_flash_launch_said 清掉了）就什么都不发，免得它排到结果后面、浮层里最后留下的成了进度句。"""
        said = self._flash_launch_said
        if said is not None:
            await self._flash_say(said)

    async def _flash_launch_run(self, launcher):
        """内置拉起：放后台跑（_open_flash_helper 起的任务）。结果那一句发成 notice（where=flash）；任何异常都吞掉，
        只影响闪购。说完结果就放开防连点；后台起来以后还要再看它一会儿（_flash_watch_started），那一段不挡下一次点击。"""
        started = None
        try:
            try:
                text, started = await self._flash_launch_try(launcher)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                print("[警告] 闪购助手：拉起后台时出错（{}）".format(type(exc).__name__))
                text = self._flash_launch_failure_text()
            self._flash_launch_said = None      # 结果要出来了：这之后再点不再补进度句，免得它排到结果后面
            await self._flash_say(text)
        finally:
            self._flash_opening = False
            self._flash_launch_said = None
        if started is not None:
            try:
                await self._flash_watch_started(started)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                print("[警告] 闪购助手：后台起来以后再看它时出错（{}）".format(type(exc).__name__))

    async def _flash_launch_try(self, launcher):
        """→ (写进浮层的那一句, 起来以后还要再看一会儿的进程或 None)。先后：
        1. 当场读一次 /status。连不上不一定是没人在听（连接阶段超时也算连不上，见 flash_sale.fetch_status）：隔
           LAUNCH_POLL_SEC 秒再读一次，两次都连不上才往下走。有应答就不拉（_flash_answered）；
        2. 往下走先说一句「正在打开闪购助手…」（找 Node、等应答加起来最坏几十秒，不能一直没动静）；
        3. 这次运行里拉起的那个进程还在、或上次记下的进程号还是它（flash_sale.recorded_launcher）：不再拉，只等它应答；
        4. 否则找 Node（flash_sale.find_node，最坏十几秒，放线程里跑），起进程之前再读一次 /status（这期间有了应答
           就不拉），然后拉起、记下进程号。读完到起进程之间没有 await：同一时刻不会有第二个任务走到这里（_flash_opening）；
        5. 等它应答（_flash_wait_up）。有应答：「闪购助手已打开。」，进程交回去再看一会儿。没等到：后台还在，说「还开着，
           但没有回应」；这一次点击拉起的进程自己以 0 退出了，也说这一句（按 ⌘Q 再点）；别的情况（以非 0 退出、以前拉起
           这次只是在等的那个退出了、记下的进程不在了）说「没能打开」。
        哪一种技术原因只进终端；浮层里的句子不带 Node、端口这类词。"""
        where = self._flash_where()
        kind, value = await self._flash_fetch(self._flash_url)
        if kind == "unreachable":
            await self._flash_launch_sleep(flash_sale.LAUNCH_POLL_SEC)
            kind, value = await self._flash_fetch(self._flash_url)
        if kind != "unreachable":
            return self._flash_answered(kind, value, where), None
        self._flash_launch_said = self._flash_opening_text()
        await self._flash_say(self._flash_launch_said)
        loop = asyncio.get_running_loop()
        recorded = self._flash_recorded or flash_sale.recorded_launcher
        proc = self._flash_proc
        fresh = False       # 这一次点击自己拉起的（True），还是以前拉起、这次只是等它应答的
        if proc is not None and proc.poll() is None:
            pid = proc.pid
        else:
            self._flash_proc = proc = None
            pid = await loop.run_in_executor(None, recorded)
        if pid is not None:
            print("[信息] 闪购助手：上次拉起的后台（进程号 {}）还在，不再拉一次，等 {} 应答".format(pid, where))
        else:
            node, why = await loop.run_in_executor(None, self._flash_find_node or flash_sale.find_node)
            if node is None:
                print("[警告] 闪购助手：没有拉起后台：{}".format(_NODE_PROBLEMS.get(why, why)))
                return self._flash_launch_failure_text(), None
            kind, value = await self._flash_fetch(self._flash_url)
            if kind != "unreachable":
                return self._flash_answered(kind, value, where), None
            argv = flash_sale.launch_argv(node, launcher)
            print("[信息] 闪购助手：拉起后台 {}".format(" ".join(argv)))
            proc = (self._flash_start_launcher or flash_sale.spawn_launcher)(argv, flash_sale.launch_env())
            self._flash_proc = proc
            fresh = True
            pid = proc.pid
            try:
                wrote = bool((self._flash_write_record or flash_sale.write_launch_record)(pid, launcher))
            except Exception:
                wrote = False
            print("[信息] 闪购助手：后台已拉起，进程号 {}{}".format(pid, "" if wrote else "（没能记下进程号）"))
        self._flash_speed_up()
        if await self._flash_wait_up(proc, where):
            self._flash_speed_up()
            return self._flash_opened_text(), proc
        if proc is not None:
            rc = proc.poll()
            alive = rc is None
        else:
            rc = None
            alive = (await loop.run_in_executor(None, recorded)) is not None
        if alive:
            print("[警告] 闪购助手：后台（进程号 {}）还在，但 {} 一直连不上".format(pid, where))
            return self._flash_silent_text(), None
        if rc == 0 and fresh:
            # 这一次点击刚拉起的进程自己以 0 退出而接口一直连不上：再点一次、回退入口多半还是同样的结果，所以说的是
            # 按 ⌘Q 那一句。以前拉起、这次只是在等的那个退出了（比如人刚照那一句按了 ⌘Q）：说「没能打开」，再点一次会重新拉
            print("[警告] 闪购助手：拉起的后台（进程号 {}）是自己以返回码 0 退出的，{} 一直连不上".format(pid, where))
            return self._flash_silent_text(), None
        return self._flash_launch_failure_text(), None

    def _flash_answered(self, kind, value, where):
        """点了「打开闪购助手」、读 /status 有应答时（不拉起）→ 写进浮层的那一句：像闪购助手的回话（flash_sale.status_refusal）
        说「已经开着」，读不出说「读不到状态」。顺手让轮询快查一阵，浮层里的状态跟得上。"""
        self._flash_speed_up()
        refusal = flash_sale.status_refusal(kind, value)
        if refusal is None:
            print("[信息] 闪购助手：{} 上已经有闪购助手在应答，不再拉起".format(where))
            return self._flash_already_text()
        detail = value if kind == "bad_response" and isinstance(value, str) else refusal
        print("[警告] 闪购助手：{} 上有东西在应答，但读不出闪购助手的状态（{}），没有拉起".format(where, detail))
        return self._flash_unreadable_text()

    async def _flash_wait_up(self, proc, where):
        """每 LAUNCH_POLL_SEC 秒读一次 /status，最多 LAUNCH_WAIT_SEC 秒。有应答 → True：看的是接口有没有应答，不看
        这个进程的退出码（它退出了、接口却有应答，也算起来了）。它退出了而接口还是连不上、或者到点了 → False，终端一行。
        proc 是这次运行里拉起的那个进程（只 poll）；None = 只有记下的进程号，没有进程对象可看，等到点为止。"""
        deadline = self._flash_mono() + flash_sale.LAUNCH_WAIT_SEC
        while True:
            await self._flash_launch_sleep(flash_sale.LAUNCH_POLL_SEC)
            rc = None if proc is None else proc.poll()
            kind, _value = await self._flash_fetch(self._flash_url)
            if kind != "unreachable":
                return True
            if rc is not None:
                print("[警告] 闪购助手：后台退出了（返回码 {}），{} 还是连不上".format(rc, where))
                return False
            if self._flash_mono() >= deadline:
                print("[警告] 闪购助手：等了 {} 秒，{} 还是连不上".format(flash_sale.LAUNCH_WAIT_SEC, where))
                return False

    async def _flash_watch_started(self, proc):
        """起来以后再看一会儿：接口第一次有应答后的 _LAUNCH_WATCH_SEC 秒里，每 LAUNCH_POLL_SEC 秒 poll 一次这次运行里
        拉起的那个进程（只 poll）。它以非 0 退出、接口又连不上了：终端一行，浮层里补一句「没能打开」（正好又有一次
        拉起在进行时不补：那一次自己会说结果）。它还在、返回码是 0、或者退出了但接口还有应答，都不说话。
        这期间又拉起了新的一个：不再看这一个。"""
        where = self._flash_where()
        deadline = self._flash_mono() + _LAUNCH_WATCH_SEC
        while self._flash_mono() < deadline:
            await self._flash_launch_sleep(flash_sale.LAUNCH_POLL_SEC)
            if self._flash_proc is not None and self._flash_proc is not proc:
                return
            rc = proc.poll()
            if rc is None:
                continue
            if self._flash_proc is proc:
                self._flash_proc = None
            if rc != 0:
                kind, _value = await self._flash_fetch(self._flash_url)
                if kind == "unreachable":
                    print("[警告] 闪购助手：后台起来以后又退出了（返回码 {}），{} 又连不上了".format(rc, where))
                    if not self._flash_opening:
                        await self._flash_say(self._flash_launch_failure_text())
            return

    # 内置拉起写进浮层的几句。一律叫「闪购助手」（和面板现有的叫法一致），不带 Node、端口号这类词；只写看到的和
    # 人能做的，哪一种技术原因只进终端

    @staticmethod
    def _flash_opening_text():
        """确定要往下走（拉起，或等已经拉起的那个应答）时先说的一句；结果出来以后被结果那一句换掉。"""
        return L("正在打开闪购…", "Opening Flash Sale…")

    @staticmethod
    def _flash_opened_text():
        """接口有应答了。只说到这一步：专用 Chrome 的窗口出没出来，这里看不到。"""
        return L("闪购已打开。", "Flash Sale is open.")

    @staticmethod
    def _flash_already_text():
        """点的时候接口有应答、像闪购助手的回话：没有再拉一份。"""
        return L("闪购已经开着，没有再打开一次。刚退出专用 Chrome 的话，等几秒再点。",
                 "Flash Sale is already open. It wasn’t opened again. "
                 "If you just quit the dedicated Chrome, wait a few seconds, then click again.")

    @staticmethod
    def _flash_unreadable_text():
        """点的时候接口有应答、但读不出闪购助手的状态：没有再拉一份。"""
        return L("闪购现在读不到状态，所以没有再打开一次。过几秒再看；一直这样的话，在专用 Chrome 里按 ⌘Q 退出，再点一次。",
                 "Flash Sale’s status can’t be read right now, so it wasn’t opened again. "
                 "Check again in a few seconds. If it stays this way, press ⌘Q in the dedicated Chrome "
                 "to quit it, then click again.")

    @staticmethod
    def _flash_silent_text():
        """后台还在（这次运行里拉起的进程还在，或记下的进程号还是它），但等到点接口也没有应答。再点一次也不会再拉
        一份，所以说的是怎么让它退出。这一次点击拉起的进程自己以 0 退出、接口却一直连不上时也说这一句：那时再点一次、
        用回退入口多半还是同样的结果，能做的同样是在专用 Chrome 里按 ⌘Q。"""
        return L("闪购的后台还开着，但没有回应。在专用 Chrome 里按 ⌘Q 退出，等几秒，再点一次「打开闪购助手」。",
                 "Flash Sale’s background process is still open, but it isn’t responding. "
                 "Press ⌘Q in the dedicated Chrome to quit it, wait a few seconds, "
                 "then click Open Flash Sale Helper again.")

    @staticmethod
    def _flash_launch_failure_text():
        """没找到运行它要用的程序、起进程出错、拉起以后没起来（或起来以后又退出了）。"""
        return L("闪购没能打开，字幕和翻译不受影响。可以再点一次「打开闪购助手」；还是打不开的话，"
                 "先用回退文件夹里的入口单独打开闪购助手。",
                 "Flash Sale didn’t open. Captions and translation aren’t affected. "
                 "Click Open Flash Sale Helper to try again. If it still doesn’t open, "
                 "open Flash Sale Helper on its own from the shortcut in the fallback folder.")

    # ---- 开始、停止、继续 ----

    def _flash_control(self, msg):
        """控制页的 flash_control 指令（handle_control 调，同步，立刻返回）：{"type": "flash_control",
        "action": "start" | "stop" | "resume"}，别的键一概不看。谁能发、安全边界在哪，见文件头。
        - 没装（演示模式也是这样）、动作不在白名单里：什么都不做（页面上本来没有这样的按钮）；
        - 开始、继续，发布闸关着（flash_sale.START_ENABLED）：什么都不做，终端一行（页面上这时没有这两颗按钮）。
          停止不受闸管；
        - 开始、继续来自没带 Origin 的本机进程（CONTROL_SOURCE 是 local）：不发，结果 error=local_only。停止照发；
        - 上一个指令还在途（phase=sending）：不发。页面那边按钮是禁用的（发布的状态里 control.phase 是
          sending），连点、两个控制页同时点，都只发一个。在途的是开始、继续而这一下是停止时，不静静丢掉：终端一行、
          动作记录一对被拒的行、给控制页回一条 error=in_flight（_flash_drop_stop）；别的照旧什么都不做；
        - 开始：{"step": "arm", "id": 编号} 只记下第一下（_flash_take_arm），不回话；要等同一个编号的 {"step": "fire"}
          在 START_GUARD_SEC 到 START_CONFIRM_SEC 秒之间到，才往下走。不是这样的（没带 step、没有 arm、编号对不上、
          太快、太晚）不发，结果 error=not_confirmed，终端带是哪一种。继续点一下就发；
        - 停止：不看上一次轮询读得怎么样，放后台当场读一次 /status 再发，没被接受的按 flash_sale.STOP_RETRY_CODES
          再试（_flash_stop_run）。已经在等着再试（phase=retrying）时再点停止：什么都不做；
        - 开始、继续：最近一次 /status 不是连上并读懂了（连不上、读不出、上一跳没查到、还没查过），或者读懂了却不像闪购助手的
          回话（schema 不是 1、page 不是契约里的代码，见 StatusTracker.control_refusal）：不读密钥、不发，结果
          error=no_status，终端在后一种时另带原因（schema、page）。在等生效的上一个指令照旧等着，正在等着再试的停止也照旧
          接着试（这一下没发出去，不能连停止一起没了）。查过能发，而停止正在等着再试（phase=retrying）：那些还没发的重试
          这时才作废（直播助手平台轮廓 §5.5：你又点了开始）；
        - 其余放后台发（_flash_control_run），不在这里 await：不挡同一页面后面的消息。"""
        if not self._flash_on:
            return None
        action = msg.get("action")
        if not isinstance(action, str) or action not in flash_sale.CONTROL_ACTIONS:
            return None
        if action != "stop" and flash_sale.START_ENABLED is not True:
            print("[信息] 闪购助手：中控请求{} → 没有发出（开始、继续还没开放）".format(_CTL_NAMES[action]))
            cmd = self._flash_begin(action, rejected=True, reason="gate_closed")
            self._flash_note_result(cmd, action, "gate_closed", rejected=True)
            return None
        if action != "stop" and CONTROL_SOURCE.get() != "page":
            cmd = self._flash_begin(action, rejected=True, reason="local_only")
            self._spawn(self._flash_control_refused(action, "local_only", cmd=cmd))
            return None
        ctl = self._flash_ctl
        if ctl is not None and ctl["phase"] == "sending":
            if action == "stop" and ctl["action"] != "stop":
                self._flash_drop_stop(ctl["action"])
            return None
        if action == "start":
            if msg.get("step") == "arm":
                self._flash_arm_start(msg.get("id"))
                return None
            problem = self._flash_take_arm(msg)
            if problem is not None:
                cmd = self._flash_begin(action, rejected=True, reason=problem)
                self._spawn(self._flash_control_refused(action, "not_confirmed", problem, cmd=cmd))
                return None
        if action == "stop":
            self._flash_arm = None          # 停下了：之前点的第一下作废
            if ctl is not None and ctl["phase"] == "retrying":
                return None
            prev_cmd = self._flash_ctl_cmd
            cmd = self._flash_begin(action, prev_cmd=prev_cmd, with_id=self._flash_use_id())
            self._flash_ctl = {"action": "stop", "phase": "sending", "until": None}
            self._flash_ctl_cmd = cmd
            self._spawn(self._flash_stop_run(ctl, cmd, prev_cmd))
            return None
        refusal = self._flash_tracker.control_refusal()
        if refusal is not None:
            # 这一下发不出去：停止要是正在等着再试，不作废，让它接着试（不然两边都没发出去）
            detail = None if refusal == "not_ok" else refusal
            cmd = self._flash_begin(action, rejected=True, reason="no_status")
            self._spawn(self._flash_control_refused(action, "no_status", detail, cmd=cmd))
            return None
        if ctl is not None and ctl["phase"] == "retrying":
            # 这一下真要发出去了，停止还在等着再试：作废。_flash_stop_run 醒来看到进度换了人，就不再发
            print("[信息] 闪购助手：中控请求{}，停止的重试作废".format(_CTL_NAMES.get(action, action)))
            self._flash_ctl = ctl = None
            self._flash_ctl_cmd = None
        prev_cmd = self._flash_ctl_cmd
        use_id = self._flash_use_id()
        cmd = self._flash_begin(action, prev_cmd=prev_cmd, with_id=use_id)
        self._flash_ctl = {"action": action, "phase": "sending", "until": None}
        self._flash_ctl_cmd = cmd
        self._spawn(self._flash_control_run(action, ctl, cmd, prev_cmd, use_id))
        return None

    def _flash_arm_start(self, arm_id):
        """「开始」的第一下：记下编号和此刻（单调时钟）。编号不是 1–64 个字母、数字、_、- 的不记（之后的 fire 就是 no_arm）。
        再点一次第一下（这一页或别的控制页）就换成新的这一个。"""
        if isinstance(arm_id, str) and flash_sale.ARM_ID.fullmatch(arm_id):
            self._flash_arm = {"id": arm_id, "at": self._flash_mono()}

    def _flash_take_arm(self, msg):
        """「开始」的第二下（step=fire）对不对得上第一下：None = 对得上；否则是原因（终端用）：no_step（没带 step=fire，
        比如旧页面、脚本只发一条）、no_arm（前面没有 arm，或已经用掉、被停止清掉了）、other_arm（编号不是最近那次 arm 的）、
        too_soon（离 arm 不到 START_GUARD_SEC 秒：双击一次）、too_late（满 START_CONFIRM_SEC 秒）。
        不管对不对得上，arm 都用掉了（只认一次）：要开始就再点两下。"""
        arm, self._flash_arm = self._flash_arm, None
        self._flash_arm_gap = None
        if msg.get("step") != "fire":
            return "no_step"
        if arm is None:
            return "no_arm"
        if msg.get("id") != arm["id"]:
            return "other_arm"
        gap = self._flash_mono() - arm["at"]
        self._flash_arm_gap = int(max(0.0, gap) * 1000)
        if gap < flash_sale.START_GUARD_SEC:
            return "too_soon"
        if gap >= flash_sale.START_CONFIRM_SEC:
            return "too_late"
        return None

    async def _flash_control_refused(self, action, error, detail=None, cmd=None):
        self._flash_log_control(action, error, detail)
        self._flash_note_result(cmd, action, error, detail, rejected=True)
        try:
            await self._flash_refresh()   # 停止的重试刚作废时，页面上的「正在重试…」要收掉；别的时候状态没变，不发
        except Exception:
            pass
        await self._flash_send_result(action, error)

    def _flash_drop_stop(self, busy_action):
        """开始、继续还在发送中（phase=sending）时收到的停止：照旧不发（在途时只发第一个），但不静静丢掉：
        终端一行；本机动作记录写一对被拒的 request / result（result 的 error=dropped，同 _flash_stop_run 里被顶掉的停止，
        prev_cmd 是在途的那一条）；给控制页回一条 error=in_flight（页面写「没有发出：开始或继续还在发送中……」）。
        不碰进度（_flash_ctl、_flash_ctl_cmd 还是在途那一条的），不读密钥、不发 POST：停止不会因此多发一次。"""
        print("[警告] 闪购助手：中控请求停止 → 没有发出（{}还在发送中），稍等再点一次停止".format(
            _CTL_NAMES.get(busy_action, busy_action)))
        prev_cmd = self._flash_ctl_cmd
        cmd = self._flash_begin("stop", rejected=True, prev_cmd=prev_cmd)
        self._flash_note_result(cmd, "stop", "dropped", rejected=True, prev_cmd=prev_cmd)
        self._spawn(self._flash_send_result("stop", "in_flight"))

    async def _flash_stop_run(self, prev, cmd=None, prev_cmd=None):
        """停止（_flash_control 已经把进度记成在途）：当场读一次 /status、读密钥、发 POST /stop（_flash_stop_attempt），
        没被接受、而且是「过一会儿就能收」的那几种（flash_sale.stop_should_retry：连不上、发出了没回话、闪购助手回
        busy、loading、no_response；当场读 /status 连不上、没读懂也算），隔 STOP_RETRY_GAP_SEC 秒再试，直到收到别的结果，
        或者从第一次算起再试一次就要超过 STOP_RETRY_SEC 秒。awaiting_approval、captcha 这类要人去专用 Chrome 里处理的，
        不再试（页面那句告诉人去哪儿点）。
        等着再试的那几秒，进度是 {"action": "stop", "phase": "retrying"}（页面写「正在重试…」）；这时有人点了开始、继续，
        _flash_control 把进度换掉，这里醒来看到换了人就不再发、不发结果（作废那一行终端已经打过）。每一次尝试都重新读
        /status 和密钥。接受了以后和别的指令一样等生效（phase=waiting）；最后只发一条结果，再试过的带 tries（试了几次）。
        退出时不取消（同 _flash_control_run）；真被取消了（事件循环收摊），进度还是这里的就换回发之前的那一份。"""
        started = self._flash_mono()
        tries = 0
        mine = self._flash_ctl
        finished = False
        try:
            while True:
                tries += 1
                attempt = asyncio.ensure_future(self._flash_stop_attempt(cmd))
                try:
                    await self._flash_refresh()   # 同 _flash_control_run：先发出去，再把 phase=sending 发布出去
                except Exception:
                    pass
                error, detail, retry, carried = await attempt
                if self._flash_ctl is not mine:
                    finished = True
                    self._flash_note_result(cmd, "stop", "dropped", tries=tries, prev_cmd=prev_cmd)
                    return                        # 在途时进度不会换人（_flash_control 都丢掉）；保险
                spent = self._flash_mono() - started
                if error is None or not retry or spent + flash_sale.STOP_RETRY_GAP_SEC > flash_sale.STOP_RETRY_SEC:
                    break
                mine = self._flash_ctl = {"action": "stop", "phase": "retrying", "until": None}
                if tries == 1:
                    self._flash_log_control("stop", error, detail, retrying=True, cmd=cmd if carried else None)
                try:
                    await self._flash_refresh()
                except Exception:
                    pass
                await self._flash_retry_sleep(flash_sale.STOP_RETRY_GAP_SEC)
                if self._flash_ctl is not mine:
                    finished = True
                    self._flash_note_result(cmd, "stop", "dropped", tries=tries, prev_cmd=prev_cmd)
                    return                        # 作废了：点了开始、继续（补一行 dropped 的结果，记录里不留没有结果的停止）
                mine = self._flash_ctl = {"action": "stop", "phase": "sending", "until": None}
            finished = True
        finally:
            if not finished and self._flash_ctl is mine:
                self._flash_ctl = prev
                self._flash_ctl_cmd = prev_cmd
        if error is None:
            self._flash_ctl = {"action": "stop", "phase": "waiting",
                               "until": self._flash_mono() + flash_sale.CONTROL_WAIT_SEC}
        else:
            self._flash_ctl = prev
            self._flash_ctl_cmd = prev_cmd
        self._flash_log_control("stop", error, detail, tries=tries, cmd=cmd if carried else None)
        self._flash_note_result(cmd, "stop", error, detail, tries=tries, prev_cmd=prev_cmd)
        if error is None:
            self._flash_boost_until = self._flash_mono() + flash_sale.BOOST_SEC
            self._flash_wake()
        try:
            await self._flash_refresh()
        except Exception:
            pass
        await self._flash_send_result("stop", error, tries)

    async def _flash_stop_attempt(self, cmd=None):
        """停止的一次尝试 → (error, detail, 要不要再试, 请求体里带了编号吗)。error 为 None 是接受了。当场读一次 /status
        （flash_sale.stop_precheck：连得上、schema 是 1 才往下走），再读密钥、发 POST /stop。密钥只在这里的一个
        局部变量里待到交给 _flash_post（同 _flash_control_run）。后端自己出错：failed，不再试。
        带不带编号看这一次当场读到的回话里的 app_version（先 normalize）：≥ 0.10.0 才带。带了编号却收到 http_400、
        http_403：同一次尝试里马上不带编号再发一次（闪购助手 0.10 起编号不对回 400；403 是密钥、来源、Content-Type 没过，
        不带编号多半照样 403。多发的一次没有害处，留着：停止的发法不改），不睡、不算一次再试，detail 记
        retry_no_id。没发出去的（当场读不了、读不到密钥）第四个值是 False。"""
        try:
            kind, value = await self._flash_fetch(self._flash_url)
            pre = flash_sale.stop_precheck(kind, value)
            if pre is not None:
                return pre + (False,)
            version = None
            try:
                norm = flash_sale.normalize(value)
                version = norm["app_version"] if norm is not None else None
            except Exception:
                version = None
            token, why = self._flash_read_token()
            if token is None:
                return "no_token", why, False, False
            carried = cmd is not None and flash_sale.supports_request_id(version)
            self._flash_mark_carried(cmd, carried)
            if carried:
                error = await self._flash_post("stop", token, self._flash_ctl_base, request_id=cmd)
                if error in ("http_400", "http_403"):
                    self._flash_mark_carried(cmd, False)
                    error = await self._flash_post("stop", token, self._flash_ctl_base)
                    token = None
                    return error, "retry_no_id", flash_sale.stop_should_retry(error), False
                token = None
                return error, None, flash_sale.stop_should_retry(error), True
            post = self._flash_post("stop", token, self._flash_ctl_base)
            token = None
            error = await post
            return error, None, flash_sale.stop_should_retry(error), False
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            return "failed", type(exc).__name__, False, False

    async def _flash_control_run(self, action, prev, cmd=None, prev_cmd=None, use_id=False):
        """开始、继续（停止走 _flash_stop_run）：读密钥 → 发 POST → 收结果，结果用 flash_control_result 广播给控制页。
        不自动重发（只有停止再试；tests/test_pipeline_flash.py::test_start_and_resume_are_never_sent_again 钉着）。
        - 读不到密钥：不发，error=no_token（终端带原因代码，例如 missing）；
        - 发出去以后同时把 phase=sending 发布出去（别的控制页也把按钮禁用），不等广播再发：广播最坏被卡住的页面
          拖 2 秒，「停止」不该跟着晚；
        - 接受了（200）：phase 换成 waiting，CONTROL_WAIT_SEC 秒里每 3 秒查一次 /status、每一跳看它生效没有、
          开始和继续还看页面稳下来没有（_flash_check_control），并马上查一次；
        - 没接受、没发出、出错：控制进度换回发之前的那一份（在等生效的上一个指令照旧等着）。开始的请求没等到回话
          （no_answer、bad_reply）时按钮马上放回来，不重发；重复开始靠闪购自己挡（busy、already_running）。
          前一半由 tests/test_flash_guard_money.py::test_a_start_or_resume_the_helper_answers_badly_is_sent_once_and_the_button_comes_back 钉着，
          后一半是闪购那边的行为，这里没有东西能钉；
        密钥只在这里的一个局部变量里待到交给 _flash_post：不打印、不广播、不进 config；出错时终端只打异常的
        类型名（aiohttp 的 ClientResponseError 的 repr 里带着 Authorization）。退出时不取消，见 stop_flash_watch。"""
        sending = self._flash_ctl
        error, detail, finished = None, None, False
        try:
            token, why = self._flash_read_token()
            if token is None:
                error, detail = "no_token", why
            else:
                request_id = cmd if (use_id and cmd is not None) else None
                self._flash_mark_carried(cmd, request_id is not None)
                if request_id is None:
                    post = asyncio.ensure_future(self._flash_post(action, token, self._flash_ctl_base))
                else:
                    post = asyncio.ensure_future(self._flash_post(action, token, self._flash_ctl_base, request_id=request_id))
                token = None
                try:
                    await self._flash_refresh()
                except Exception:
                    pass                  # 发布失败不挡指令：下一跳轮询会再发
                error = await post
            finished = True
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            error, detail, finished = "failed", type(exc).__name__, True
        finally:
            if self._flash_ctl is sending:
                if finished and error is None:
                    self._flash_ctl = {"action": action, "phase": "waiting",
                                       "until": self._flash_mono() + flash_sale.CONTROL_WAIT_SEC}
                else:
                    self._flash_ctl = prev
                    self._flash_ctl_cmd = prev_cmd
        self._flash_log_control(action, error, detail, cmd=self._flash_carried(cmd))
        self._flash_note_result(cmd, action, error, detail, prev_cmd=prev_cmd)
        if error is None:
            self._flash_boost_until = self._flash_mono() + flash_sale.BOOST_SEC
            self._flash_wake()
        try:
            await self._flash_refresh()
        except Exception:
            pass
        await self._flash_send_result(action, error)

    def _flash_check_control(self, base):
        """每一跳查完、发布之前调，看等生效的那个指令：
        - 第一次看到它生效（flash_sale.control_done）：返回 ("done", 动作)，记下 seen（之后不再报）；
        - 生效过了、页面也稳下来了（flash_sale.control_settled）：收掉。开始、继续生效的时候页面多半还在刷新
          （running 先变 true，列表回来之前是 no_list）：这时不收，phase 照旧是 waiting，安静窗口接着算
          （flash_sale.attention）；停止生效就收；
        - 等满了 CONTROL_WAIT_SEC：收掉。一直没看到生效的返回 ("not_seen", 动作)，看到过的不再报。
        返回 None、("done", 动作) 或 ("not_seen", 动作)，由调用方打终端行、发结果。
        指令还在途（phase=sending）时不碰：它还没有「等到哪一刻」，回来以后自己定接下来是什么。"""
        ctl = self._flash_ctl
        if ctl is None or ctl["phase"] != "waiting":
            return None
        action, event = ctl["action"], None
        if not ctl.get("seen") and flash_sale.control_done(action, base):
            ctl = self._flash_ctl = dict(ctl, seen=True)
            event = "done", action
        if ctl.get("seen") and flash_sale.control_settled(action, base):
            self._flash_ctl = None
        elif self._flash_mono() >= ctl["until"]:
            self._flash_ctl = None
            if not ctl.get("seen"):
                event = "not_seen", action
        return event

    async def _flash_control_event(self, kind, action, cmd=None):
        name = _CTL_NAMES.get(action, action)
        self._flash_record("seen", cmd=cmd, action=action, event=kind)
        carried = self._flash_carried(cmd)
        tail = "" if carried is None else "（编号 {}）".format(carried)   # i18n: terminal
        if kind == "done":
            print("[信息] 闪购助手：中控请求{} → 已生效{}".format(name, tail))
            return
        # 只写看到的：这么久没看到它生效，不猜为什么（第八条）
        print("[警告] 闪购助手：中控请求{} → {} 秒内没看到生效{}".format(name, flash_sale.CONTROL_WAIT_SEC, tail))
        await self._flash_send_result(action, "not_seen")

    async def _flash_send_result(self, action, error, tries=1):
        """{type: flash_control_result, action, ok, error} 广播给控制页（手机 DENY、浮窗不收）。只带代码，
        文案在前端；error 见 flash_sale.CONTROL_OWN_ERRORS。停止再试过的另带 tries（一共试了几次，2 起），页面据此
        补一句。广播出错不往外抛。"""
        msg = {"type": "flash_control_result", "action": action, "ok": error is None, "error": error}
        if tries > 1:
            msg["tries"] = tries
        try:
            await self.server.broadcast(msg)
        except Exception as exc:
            self._flash_log_once("result:" + type(exc).__name__,
                                 "[警告] 闪购助手：发控制结果出错（{}）".format(type(exc).__name__))
