# Project rules for agents · 给 agent 的项目规则

This file holds the rules for the coding agents that work in this repository. Each rule was added after something
went wrong. The Chinese text below is the one to follow. This paragraph only tells English readers what it covers:
syncing with `main` before work, keeping moves and edits in separate commits, running no models in bulk during a live
stream, running a paired test before saying one engine is better, leaving the banned-term list to people, what the
product is, closing only your own audit, reporting a missing stream address without guessing why, and what automated
browsers may open.

这个仓库几乎全由 agent 会话写成，常有几个会话同时在改。下面每条都是出过事才定的。能用测试、钩子钉住的已经钉住了，这里只留机器查不出来的。条号被代码注释引用（「CLAUDE.md 第N条」），不要改号。

## 一、动手之前：同步

开工先 `git fetch origin main`，确认 `git rev-list --count HEAD..origin/main` 是 0。重写或重构整个文件之前，先看 `git log --oneline -3 origin/main -- <文件>`。worktree 会悄悄变旧。在旧版本上整份重写，会抹掉别人刚加的内容，CI 和 diff 都看不出来。

## 二、大改动拆成两个提交

纯搬移一个，内容改动一个。搬移那个用 `tools/verify_pure_move.py` 逐行验证无损，别靠眼睛看。

## 三、直播转写进行中，禁跑任何模型批量生成

批量生成叠在直播的语音识别上，丢过音频（识别从 1 秒掉到 40 秒一段）。这是合规监听工具，丢音频就是漏报警。引擎批测一次只留一个模型，跑前跑后都用 `keep_alive: 0` 卸载。生成脚本开头先过直播闸（`tools/livecheck.py`，只有它答 `idle` 才跑）。

## 四、引擎对比：不做配对检验就别下结论

出过一次只看百分比差就建议换引擎的事，补做检验后发现并不显著。

- 同源语料用 McNemar 配对检验。切片级的发现要做多重比较校正。
- `p>0.05` 是「没测出差异」，不是「等价」。要说等价，得看置信区间。
- 跨轮的绝对数字不可比，换一批评委会漂。只信轮内配对。
- 比引擎前，词表钉写的条目要逐条人工剔除，别用子串匹配自动豁免。

## 五、违禁词表：只发现，不修改

`banned_terms.txt` 决定什么会报警，改它是业务判断，不是 agent 的判断。离线审计只产出候选，交人确认后才入表。入表前跑 `tools/collision_audit.py --term`，改完跑 `tools/replay_alerts.py`。

## 六、这个产品是什么

LiveCueDesk：看懂一场听不懂的外语直播，事后能核对主播说了什么；目前只接 TikTok 直播。现在有直播翻译和合规监听、闪购（`flash/`，接口见 `docs/flash-status-contract.md`）、手机同看三样。对外只写做出来的。翻译、闪购只叫功能名（单独打包的 Flash Sale Helper 程序这一期还叫这个名字）。代码里的 `tlt`、`fsa` 是旧名缩写，别为了改名去改。

- 监听是第一位的。两个 KPI：违禁词召回（漏报比误报贵得多）和检测延迟。检测跑在识别原文上，不等译文。音频绝不静默丢弃，宁可晚报，不可不报。翻译质量再好也不影响召回。
- 报警收在首页一张默认收着、不自己展开的「违禁词报警」卡片里（`tests/home-controls.test.mjs` 的 row 40 钉着）。报警的功能、词表、测试都不许删。把它挪回显眼位置这类方向变化，要用户拍板。
- 会动手的自动化（点网页的）在本程序里单独起后台，和主窗口用本机接口说话（闪购就是这样接的）。对观众做承诺的动作，比如价格、库存、抽奖、对外发言，只能人点一下才做，或者人批准一次后在批准的范围内自动做，每个动作留记录。对外说明里要把它做的事说全，哪些要人批准写清楚。
- 真实的品牌、店铺、主播、观众的名字和数据不进仓库，测试、截图、日志、笔记里像真人的也不行。推送前钩子 `tools/prepush_realnames.py` 会扫。
- 改名、挪功能这类方向变化，都要用户拍板。

## 七、别信「看起来没问题」

- 会话收尾只关自己的 audit（`my_audit`）。晚死的旧任务关掉新会话的 audit，合规证据会静默丢失。

## 八、拿不到流地址：只报观察，不猜原因

同一个拒绝码 4003110 被先后猜成三种原因，三个全错。

- 第一步永远零请求：`python3 tools/diagnose_room.py @房间 --history-only`。用户说「之前能用」，指哪个房间，以日志为准。
- 要对照，就让目标房间和一个当时能用的房间在同一分钟打同一个接口。对照也坏，才是本机的问题。网页报错和接口返回不是同一层。
- 4003110 是通用拒绝码。任何地方都只写「接口不给流地址」加上能做的事，不写原因，英文也一样。测试钉着这条（`tests/i18n_rules.py`）。例外要逐条写理由，不许为了让测试变绿放宽正则。
- 弹幕通不等于能拿到流地址。对同一个房间的请求要省，绝不开浏览器。改口时说清哪句错了、为什么。

## 九、页面扫描、自动化浏览器和闪购接口

- 开无头 Chrome 的页面扫描（`TLT_DOM_SCAN=1`）之前，先过直播闸：`python3 -I tools/livecheck.py | grep -qx idle || { echo GATE-SKIP; exit 0; };`。打出 GATE-SKIP 就不开，交给 PR 的 CI。闸坏了不等于放行。
- agent 的自动化浏览器（无头 Chrome、浏览器工具、截图脚本）只开演示模式、单独端口起的那一份，不开 8765–8774 上真在跑的 LiveCueDesk：真实页面上它能点两下「开始」。
- 9333、9334 是闪购助手的接口，控制接口会真的停掉直播里的闪购。agent 只许通过 `tools/livecheck.py` 读 `GET /status`，别的请求一律不发。也不许按端口、按进程名批量杀进程（8765–8774 上是用户正在直播的程序）。仓库带的钩子 `tools/agent_guard.py` 会拦这两类，但它只管 Claude Code。
