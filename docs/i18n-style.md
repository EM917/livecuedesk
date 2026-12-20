# LiveCueDesk：英文界面文案规范

英文界面（中/英双语）的术语、大小写、标点和定稿文案，以这份文件为准。改词先改 §1 的术语表，再改代码。

- 写法机制：Python 写 `L("中文", "English")`、复数写 `LN(n, …)`（`app/i18n.py`）；HTML 写 `data-en*` 属性。
  中文原文一字不动，英文写在它旁边。
- 机械检查：`tests/test_i18n_pairs.py`（G2 成对、G3 同中文→同英文）、`tests/test_i18n_coverage.py`（G4 覆盖）、
  `tests/test_i18n_static_html.py`（G5 静态页）。按钮名、禁用词、例外清单这些规则表在 `tests/i18n_rules.py`，
  改表要写理由。本地看全仓的对：`python3 tools/i18n_pairs.py --list`。
- 无损证明：`tools/i18n_strip_check.py`（只加英文的提交）、`tools/i18n_const_check.py`（只收常量的提交）。
- 这份文档里出现的品牌名、账号名（如 Estrella Mar Sur、@demo_lilatrelli、@tiendademo101）都是编的示例，不对应任何真实品牌或账号。

来源：2026-09-28 按 `web/index.html`、`web/*.js`、`web/style.css`、四份界面文字清单、9 张中文界面截图，
以及 `README.md` 里已经在用的英文术语整理。文中的 `文件:行号` 指那一天的代码（584e1ea），之后会漂移，以文字内容为准。

宽度数字的来源：用本机 SF Pro（`/System/Library/Fonts/SFNS.ttf`，按 CSS 实际字号和字重，
带 Apple 小字号 tracking）和 PingFang 量字形宽度，再拿截图校准过（字幕原文一行：截图 275px，
估算 275px；状态胶囊：截图 167，估算 170；品牌标签：截图 142，估算 143）。误差约 ±5px。
估算脚本和截图没有进仓库。

相对最初的文案稿，这一版按实现规格覆盖了八处：§1.5 不用的词、§2.3 换链接确认、§2.6 BLOCKED 的写法与禁用词两级、
§2.8 界面语言那一行、§3 #8 的 file:// 提示、§3 #107–#109 保留 emoji、§4.3 R17 关窗框。另外 §3 #2 与 §4.3 R14 的
`isAlertTitle` 跟着实现改成了与语言无关的写法。

---

## 0. 五条总原则

1. **先说看到了什么，再说能做什么。** 原因只写程序真的观察到的，没观察到就不写。
   这和 CLAUDE.md 第八条是同一条规矩，英文版同样适用。
2. **短。** 按钮 1–3 个词，以动词开头；标签用名词；说明文字一句只讲一件事。
   不写 please、simply、successfully、Oops、Sorry，也不用感叹号。
3. **同一个概念只用一个词。** 第 1 节术语表说了算，改词要先改表。
4. **界面文字会英文化，数据不动。** 这些原样保留：@用户名、品牌名、词表和违禁词内容、
   「字幕译成」下拉（它的选项本来就是各语言的自称）、文件名、HTTP 状态码、模型名、终端输出、审计 JSONL。
5. **不拼句子。** 每一句都是带命名占位符的完整模板（`{streamer}`、`{n}`），
   计数用 ICU plural（one/other），不要写 `"Clear " + noun` 这种拼接。

---

## 1. 术语表

### 1.1 产品与角色

| 中文 | English | 不用 | 理由 |
|---|---|---|---|
| LiveCueDesk | **LiveCueDesk** | TikTok Live Interpreter, Live Translate | `.app` 和 README 已经在用这个名字。「TikTok」永远不改大小写、不翻译 |
| 中控 | **operator** | moderator, admin, controller | README 已经在用。moderator 在 TikTok 语境里是「房管」，意思不一样。界面里主要出现在手机页：*the operator*、*the operator’s computer* |
| 主播 | **streamer** | host, creator, anchor | host 会跟手机同看里的网络主机、IP 地址混在一起；creator 太宽泛；README 已经在用 streamer |
| 观众（TikTok 直播间里的） | **viewers** | audience | 只指 TikTok 直播的观众 |
| 手机同看的在看人数 | **watching**（如 “3 watching”） | viewers, people | 避开和 TikTok 观众撞词。YouTube 式的 “N watching” 单复数同形，不用处理复数 |
| 程序 / 本程序 / 本工具 | **the app** | the program, the tool, the software | 苹果的叫法 |
| 另一份程序 / 这个文件夹里的这一份（同一台电脑上解压了不止一份） | **another copy of the app** / **the one in this folder** | instance, installation, version | 2026-10-29 加（双击打开时窗口开到了另一份上，§3 #10a）。instance 是开发者的词；version 会被读成「另一个版本号」，而两份可以是同一个版本。指已经开着的那一份写 **the running copy** |
| 本机 / 这台电脑 | **this computer** | this Mac, this PC, localhost | 要跨平台，Mac 和 Windows 都能用 |

### 1.2 直播、场次与状态

| 中文 | English | 不用 | 理由 |
|---|---|---|---|
| 直播 / 直播间 | **live stream**（正文），**stream**（短标签） | LIVE room, live room, broadcast | TikTok 品牌写法是全大写的 LIVE，我们不照搬，当普通名词用；room 是中文直译 |
| 直播间地址 / 直播间链接 | **live link** | room URL, live address | 指 `tiktok.com/@x/live` 这种网页链接 |
| 流地址（.flv/.m3u8） | **stream URL** | stream link, stream address | 故意跟 live link 分开：一个是网页，一个是媒体地址。第八条那段文案就靠这两个词讲清楚 |
| 查流地址（重连时再向 TikTok 要一次流地址） | **look up the stream URL**（动词）；名词写 **lookup**（如 Next lookup in 3 min.） | resolve, fetch, request the stream URL | 2026-10-19 加（重连规则 V2）。和「直播流解析 / Stream Lookup」（§1.3，自检行名）是同一件事；正在解析时那句仍是 #111「正在解析直播流地址… / Getting the stream URL…」。「为少向 TikTok 发请求，程序每小时最多查 N 次流地址」说的是程序自己的规矩，英文写 To keep requests to TikTok low, the app looks up the stream URL at most N times an hour，不写 limit reached / rate limit（第八条：不能让人读成 TikTok 限了我们，`EN_LABELS` 也不许 rate limit） |
| 中断（本场第 k 次中断） | **interruption**（如 interruption 7 this session） | disconnect, drop, break | 2026-10-19 加：重连状态行累计这一场断了几次。用 interruption 接住中文「直播流中断」的 interrupted；序数照写阿拉伯数字，不写 7th |
| 本场 / 一场 | **session**（从 Start 到 Stop 的一次监听） | show | stream 指 TikTok 那边的直播，session 指我们这边的一次监听。“Stream ended” 和 “New session” 说的不是同一件事，不能混用 |
| 上一场 | **previous session**；标签写 **Previous** | last stream | |
| 换主播 | **Switch Streamer** | Change Streamer, Switch Room | Switch 更贴近「改听另一个人」，而且短 |
| 最近的直播间 | **Recent Streams** | Recent Rooms, History | |
| 待机 | **Ready** | Idle, Standby | Idle 是工程师用词。首页状态胶囊写 Ready 更像系统的空闲态 |
| 连接中 | **Connecting…** | Loading… | |
| 直播中 | **Live** | Streaming, On Air | |
| 直播已结束 | **Stream ended** | Offline, Finished | |
| 出错了 | **Error** | Something went wrong, Failed | 胶囊里只放一个词，具体内容看横幅 |
| 与本地服务断开 | **lost connection to the local service**；胶囊里写 **Reconnecting…** | backend, server | 用户能理解的层级只到 local service |
| 没有延迟（当前字幕取景框右角，识别没在落后时；整个画面唯一的绿字） | **On time** | No delay, In sync, Live | 2026-12-16 新界面加（设计 N8）。状态字，句首大写 |
| 落后 N 秒（取景框右角，识别落后、已降级时） | **{n} sec behind** | {n}s behind, lagging {n} sec | 2026-12-16 加（设计 N9）：§3 #108「识别开始落后（积压 N 秒）」的短写。sec 是缩写，单复数同形 |
| 另有 N 条（状态行收着时右边，第一条以外还有几条提示） | **{n} more** | +{n}, {n} others | 2026-12-16 加（设计 N12）。展开后同一处写 **Hide / 收起**，只有一条时只有箭头，title 写 **View / 查看**（§1.6 的那一对） |
| 开启 · 词表 N 条（停靠栏违禁词报警那一格的标题行，开着、还没有报警时） | **On · {n} terms** | On · {n} words, enabled | 2026-12-16 加（设计 T2）。不知道条数时只写 **On / 开启**；关着写 **Off / 关闭** |
| N 条报警（同一处有报警时；状态条报警小格上的字） | **{n} alert / {n} alerts** | {n} hits, {n} warnings | 2026-12-16 加（设计 N10）。§2.3 的单复数 |
| 还没有报警（违禁词报警那一格，开着、空着时） | **No alerts yet.** | No alerts, Nothing yet | 2026-12-16 加（设计 N17），和 “No comments to review yet.” 同一种空态写法 |
| 开播后不报警；命中只记入审计。（违禁词报警那一格，报警关着时） | **No alerts during the stream. Matches are still written to the audit log.** | | 2026-12-16 加（设计 N18）：watchSummary 前两句单独成一句 |
| 评论流已连接 · 只用规则（弹幕那一格展开时的标题行：评论流状态 · 留意方式；有没看过的红条时整句换成「N 件需要留意」） | **Connected · Rules only**；另一种常态 **Connected · Rules + Claude** | | 2026-12-16 加（设计 T6）。两半都是已有的词（「评论流已连接」「只用规则 / 规则 + Claude」）。评论流断开时标题行写已有的 **Not connected / 未连接**、黄灯，下面一行照旧写 “Disconnected. Reconnecting…”（设计 N16：「Reconnecting… / 重连中…」只留给和本地服务断开那一种意思） |
| N 件需要留意（弹幕那一格的标题行，展开、收起都写；有没看过的红条、评论流没出错时） | **{n} to review** | {n} items to review（放不下）、{n} flagged | 2026-12-16 加（设计 N11）：§1.6「{n} items to review」的短写，中文同 guard.js 原句 |
| 评论流状态 · 新 N 条（弹幕那一格收起时，收起后新来了几条；没有新的只写状态） | **{state} · {n} new**（如 Connected · 5 new） | {n} unread, +{n} | 2026-12-16 加（设计 T5）。新的那半句是 **{n} new / 新 {n} 条**，单复数同形；有没看过的红条时改写「N 件需要留意」。2026-12-17：手机同看页弹幕那一行收起时同样写（{state} 是手机自己的弹幕状态字，#130 一带：已连接 · 新 3 条 / Connected · 3 new）；手机没有留意，没有「N 件需要留意」那一种；还没收到弹幕状态时只写新的那半句 |
| N 人在看（状态条手机小格上的字，≥1200px） | **{n} watching**；开着没人看写 **On / 开着**，关着写 **Off / 关着** | {n} viewers | 2026-12-16 加（设计 T1 的后半）：§1.1「watching」 |
| 进行中 N / 已停止 N（状态条闪购小格上的字） | **{n} ongoing / {n} stopped** | {n} live, {n} running | 2026-12-16 加（设计 T4）：闪购摘要里已有的两段（flash.js flashSummaryParts） |
| 运行中 · 进行中 N（闪购那一格的标题行，平静时） | **Running · {n} ongoing** | Running ({n} live) | 2026-12-16 加（设计 T3）：「运行中」是 flash.js 的状态词，后半句同小格上的 T4，数是同一个。要处理、暂停、没在运行照旧只写 flash.js 的状态词 |
| 翻译中…（取景框里还在等译文、先放原文时，原文下面那行小字） | **Translating…** | Pending… | 2026-12-16 加：和历史卡片上的占位同一个词；这时大字是灰的原文，译文到了换成白的译文、小字换回原文 |
| 直播中 · 01:12:45（状态条上的已播时长） | **Live · {hh:mm:ss}** | Live for 1h 12m, Elapsed | 2026-12-16 加（设计 R1 第 7 条）：跟在状态词后面，等宽数字；只在直播中显示，主播账号接在后面（「直播中 · 01:12:45 · @账号」） |
| 再点停止（停止按钮武装时） | **Stop?** | Click Again to Stop, Confirm Stop | 2026-12-16 加（设计 R1 第 8 条）：这一场播上过以后，第一下写它，6 秒内再点才停。不用 Click Again to Stop：状态条只给停止留了平时的宽度 |
| 违禁词「{词}」：（状态行里精确命中那一条的标题） | **Banned term “{term}”:** | Banned word, Alert: | 2026-12-16 加（设计 R1 第 2 条）：后面接那句话，译文到了接在括号里。2026-12-16 设计又改：中文界面的引号一律「」（仓库里中文字都用它），英文照旧 “ ” |
| 标为已看（状态行里精确命中那一条的按钮） | **Mark as Seen** | Dismiss, OK, Got It | 2026-12-16 加（设计 R1 第 2 条）：只撤状态行那一条，报警格里的不删，只记在这一页 |
| 新 N 条 · 「{词}」 · {时间}（窗口窄于 860 时状态行里变体、疑似的汇总） | **{n} new · “{term}” · {time}** | {n} new alerts | 2026-12-16 加（设计 T13）：{n} new 单复数同形，同 T5。中文引号同上一行，写「」 |
| 手机连同一个 Wi-Fi，扫下面的二维码，或打开下面的链接。（手机同看面板里的说明句，链接已经写在二维码旁边，这句不再带网址） | **On a phone connected to the same Wi-Fi, scan the QR code or open the link below.** | On. On a phone…（状态字已经写着开着，开头不再重复）, …or open: {url}（网址写了两遍） | 2026-12-16 加（设计，第 10 条），2026-12-17 去掉开头的「已打开。」「On.」（设计 R1 后第 10 条）。后端 NOTE_OPEN（#87）也跟着去掉，只带网址那一点不同 |
| 上一场 · （状态行里换主播以前那一场的精确命中、860 以下汇总那一条的前缀） | **Previous Session ·** | Previous ·, Last stream · | 2026-12-16 加：§1.1「上一场」，同 #52「上一场字幕 / Previous Session」的写法；报警格里那颗小标签照旧是 Previous |
| 停止闪购（闪购那一格里的停止） | **Stop Flash Sale** | Stop | 2026-12-16 起是按钮上看得见的字（设计 R1 第 3 条），以前只是它的 aria-label，按钮上写「停止 / Stop」 |
| 记录与系统（首页「模块」下面那一组列表的标题：启动自检、字幕记录、每场回顾、磁盘空间、界面语言） | **Records and System** | Settings, System, More | 2026-12-17 加（设计 N6，第三步首页）。Title Case 的分组名，也是这一组的 aria-label。首页从这一步起没有「设置 / Settings」这一组了：翻译引擎、违禁词报警、弹幕留意、闪购提醒在上面的模块卡片里 |
| 字幕译成{语言}（首页「字幕」卡片上的第二行） | **Captions in {language}** | Translating to {language}, Target: {language} | 2026-12-17 加（设计 T7）。{语言} 是「字幕译成」下拉里选中那一项的字（各语言的自称，是数据，标 translate="no"），中文不加空格：「字幕译成English」 |
| 已回退（首页「字幕」卡片的状态字，启动时翻译引擎被回退） | **Fallback** | Fell back, Downgraded | 2026-12-17 加（设计 T10 的卡片那一半）：灯和字黄；展开区里那一句照旧是回退原因（engine-note），引擎名那一行不再带「已回退 · 」前缀（整句在 title 里） |
| 等模型 · {引擎名}（设置里「翻译引擎」那一行的摘要前缀：选了本地引擎、模型还没下好、先用着别的引擎） | **Waiting for model · {engine}** | Downloading, Pending, Fallback | 2026-12-18 加（设计定的词）：后端公布引擎信息时带 `pending_engine`（在等哪个引擎的模型），页面见到它写这个前缀，没有才按有没有回退说明写上一行的 **Fallback ·**。这时首页「字幕」卡片照旧绿灯「开启 / On」，不变黄、不写 Fallback；**这句带前缀的整句写在字幕卡片第三行**（次要字色，可折两行；已回退时卡片第三行仍只写不带前缀的引擎名）（模型下好之前翻译并没有坏，只是用着别的引擎）；展开区里那一句说明照旧是 `_pending_engine_text` 的整句，但用普通样式（次要字色、不带三角、不带 warn；已回退的说明才是黄的） |
| 只用规则 · 关注 N 人（首页「弹幕留意」卡片的第二行） | **Rules only · {n} marked** | Rules · {n} followed | 2026-12-17 加（设计 T9）：guardSummary 去掉开头的开关（开关在卡片的灯和状态字上）；用 Claude 复核时写 **Rules + Claude**；关着时只剩关注人数 |
| 闪购提醒：开启 / 闪购提醒：关闭（首页「闪购」卡片的第二行） | **Flash Sale Notices: On / Flash Sale Notices: Off** | Notices on | 2026-12-17 加（设计 T8）：「标签：值」的写法，两种整句各一条，不拼。「闪购提醒」这一组（开关和说明）在闪购卡片的展开区里，组标题照旧写 **Flash Sale Notices** |
| 开着 · N 人在看（首页「手机同看」卡片的状态字） | **On · {n} watching**；没人看写 **On / 开着**，关着写 **Off / 关着** | On · {n} viewers | 2026-12-17 加（设计 T1 整句）：和状态条手机小格、同看面板同一组词（开着 / 关着），{n} watching 不变形 |
| 只能看（首页「手机同看」卡片的第二行） | **View only** | Read-only, Watch only | 2026-12-17 加（设计 N25）：「只能看，不能操作本程序」的短写，同上面「只看模式」那个词 |
| 全部通过 / N 项提醒 / N 项功能未生效 / N 项提醒 · N 项功能未生效（首页取景框右上角的自检结论，设计 R4） | **All passed / {n} warnings / {n} feature isn’t working / {n} warnings · {n} feature isn’t working** | Ready, OK, {n} issues | 2026-12-17 加（设计 R4、R1 新词表那一行）：单复数照 §2.3 自检那两行（1 warning / {n} warnings；1 feature isn’t working / {n} features aren’t working）。还没收到自检结果时写 **Checking… / 自检中…**；有失败时红、只有提醒时黄、全过绿。中文「N 项功能未生效」和「记录与系统 > 启动自检」那一行的摘要是同一个说法（2026-12-18 设计定：不再用「功能用不了」）。按钮的 title 是 **Startup Check / 启动自检** |
| 最近一场（首页播完的小结卡片的标题） | **Latest Session** | Last Stream, Previous Session, Last Session | 2026-12-17 加，2026-12-18 设计改名（原来写「上一场直播 / Last Stream」，那条例外删了）：卡片说的是刚播完的那一场，写 Latest Session，同每场回顾那一行摘要的「最近一场 / Latest session」（§3 #188）；不写 last stream（§1.2「上一场」那一行）。标题后面是 @账号（数据，等宽）和开始–结束 `HH:MM – HH:MM`（同回顾页「开始时间」的写法，只到分），没有收尾记录的只写开始 |
| 时长 · 声音听到 · 断了几次 · 违禁词报警（小结卡片上前四个数的名字） | **Length · Heard · Interruptions · Banned-term alerts** | Duration, Captions heard, Alerts raised | 2026-12-17（设计 R9）：不是新词，就是每场回顾概况的行名（§3 #190），数也是回顾里同一份。断了几次、违禁词报警、闪购续开在卡片上只写数（单位在名字里）；违禁词报警是一个总数，和回顾一样不分档 |
| 闪购续开（小结卡片第五个数的名字） | **Flash Sale renewals** | Renewals, Flash restarts | 2026-12-17 加（设计 R9）：回顾页「闪购」那一行的「续开 {n} 次」单拿出来当一个数，名字写全。续开照 §1.3「续开」那一行写 renew。这一场没有闪购记录时写「—」 |
| 正在整理这一场的概况…（小结卡片在等这一场的回顾，空心灯那一行） | **Putting the summary together…** | Loading…, Summarizing… | 2026-12-17 加（设计 R9）。summary 只用在这一句里说「卡片上的这几个数」；行名照旧是 Session Recap，不叫 Summary。30 秒没等到就收起，不另写出错的话 |
| 打开字幕记录 / 打开每场回顾（小结卡片右上角两个文字按钮） | **Open Transcript / Open Session Recap** | View Transcript, Show Recap | 2026-12-17 加（设计 R9）：点了是展开「记录与系统」里的字幕记录、每场回顾那一行并滚过去，不弹窗。Transcript 照 §1.3「字幕记录」那一行（说一场的那份文件时写单数 transcript）；等回顾的时候「打开每场回顾」不可点 |
| —（小结卡片上回顾里没有的数；没有收尾记录的场次常见） | **—** | 0, N/A, Unknown | 2026-12-17（设计 R9）：两种语言一样，用次要字色。缺数的场次在下面照回顾的说法加一句「这一场没有收尾记录，数字只到最后一次保存的汇总。」（§3 #194 第四句），开始–结束只写开始 |

### 1.3 功能

| 中文 | English | 不用 | 理由 |
|---|---|---|---|
| 手机同看 | **Phone Viewing** | Phone Viewer, Phone view, Mirror to Phone, Screen Share | README 写的是 “Phone viewer”，但界面里 viewer(s) 还要用来指人；用作功能名会和人数打架。Viewing 跟 Screen Mirroring 的构词一样。建议 README 顺手改成 “Phone viewing” |
| 浮窗 | **Floating Window** | Float（状态条小格的简称除外，见下一段的简称）, Mini Player, Pop-out, Overlay, Picture in Picture | 顶栏按钮、窗口标题、页面标题都叫这个。开着的是一个始终在最上面的小窗，放最新一条字幕和最近几条弹幕。Overlay 会被读成盖在直播画面上；Picture in Picture 是苹果的视频画中画；Float 单独做名词不成立。2026-12-16：状态条上那颗小格的简称写 **Float**（只此一处，设计 N2），title、读屏、窗口标题照旧写全称 |
| 主窗口 | **main window**；浮窗结束卡片上的按钮写 **Show Main Window** | main app, control window | 2026-10-26 补进术语表（b3-float-end）：浮窗以外那个大窗口。按钮名 Title Case，动词用 Show（把已经开着的窗口提到最前，不是新开一个） |
| 闪购 | **Flash Sale** | Flash Deal, Lightning Deal, Flash Sale Status | 2026-10-27 补进术语表：顶栏按钮名（按钮打开的是闪购的状态浮层；2026-10-28 起，闪购 0.8.0 及以上时浮层顶部还能开始、停止、继续，见下面「闪购」「开始 / 停止 / 继续」两行）。TikTok Shop 直播里的限时促销就叫 flash sale；Flash Deal 在 TikTok Shop 里指另一种不在直播里的促销，容易混 |
| 闪购（本机另一个程序，原叫闪购助手） | **Flash Sale**（原 Flash Sale Helper） | Flash Sale Assistant, Flash Sale Bot, the helper | 2026-10-27 补进术语表：本机另一个程序，不随本程序分发，本程序读它的状态、能把它打开（0.21.0 起，本程序文件夹里有 `flash/` 时直接拉起它的后台，不经 `.app`；这样拉起的那一个在访达里没有图标）（2026-10-28 起，闪购助手 0.8.0 及以上时还能替人按开始、停止、继续，见下面「开始 / 停止 / 继续」那一行）。它有两个名字（2026-11-05）：闪购助手 0.10.0 起每台 Mac 都装成 `Flash Sale Helper.app`，Info.plist 里的名字也换成了英文，程序坞和访达里显示「Flash Sale Helper」；旧版装的 `闪购助手.app` 只有中文名，显示「闪购助手」（本程序两个都认，见 docs/flash-sale.md §2）。界面上（中文、英文）一律照新名字叫闪购 / **Flash Sale**（LiveCueDesk 改名后，原来的闪购助手 / Flash Sale Helper 不再用作界面上的叫法）；只有打开按钮这一版仍是 **Open Flash Sale Helper**（「打开闪购助手」），按钮和提示第二期一起换。正文里不加 the。浮层标题、按钮的 tooltip 也用它 |
| 专用 Chrome（闪购开的那个 Chrome 窗口） | **the dedicated Chrome** | Chrome profile, automation browser | 闪购接口契约的叫法。只在闪购浮层里出现 |
| 商品后台 | **LIVE Manager** | Seller Center, product backend | TikTok 自己的页面名，照抄（大写 LIVE 也照抄）。中文第一次出现时括号里带上英文原名 |
| 验证码 | **CAPTCHA** | captcha, verification code | 全大写 |
| 续开（闪购停了以后闪购再开一次） | **renew**；次数写 **Renewed once / Renewed {n} times**；关了自动续开写 **Auto-renew off** | restart, relaunch | 闪购面板上的勾选项就叫自动续开 |
| 第 n 轮（循环闪购） | **Round {n}**；两轮之间 **Between rounds** | cycle, loop | |
| 开始 / 停止 / 继续（闪购浮层顶部那一排，替人按下闪购面板上的大按钮） | **Start / Stop / Resume** | Run, Pause, Continue | 2026-10-28 补进术语表（闪购第二步，闪购 0.8.0 起）。闪购面板上是「▶ 开始自动续开」「⏸ 停止」「▶ 继续」，浮层里只写动词。开始、停止同顶栏的开始翻译、停止（`tests/i18n_rules.py` 的 `UI_NAMES` 早就收了「开始」→ Start、「停止」→ Stop）。继续是从暂停里接着跑（确认框里点了取消以后），写 Resume，不写 Continue：Continue 读起来像「接着往下一步」，确认框里的 Continue? 也是另一回事。在途、等生效时按钮上写 Sending… / Starting… / Stopping… / Resuming…（§3 #168） |
| 再点一次开始（闪购「开始」点了第一下以后的武装态） | **Click Again to Start** | Click again to confirm, Start?, Confirm | 用户 10-27 定：和清空字幕、清空弹幕的「再点确认 / Clear?」分开写，那一句仍只对应 Clear?（§3 #24a；G3 同一句中文只许一种英文，不给 `SAME_ZH_DIFFERENT_EN` 开例外）。说清楚再点会发生什么，照 #49 的 Click Again to Clear 写（Title Case，按钮名）；浮层里不挤，不用缩成问号 |
| 控制密钥（闪购的 control-token 文件） | **control key** | token, API key, secret | 2026-10-28 补：闪购放在 ~/Library/Application Support/FlashSaleHelper/ 里的那个文件，本程序每次发开始、停止、继续之前读一遍。token 是上面「密钥」那一行就不用的词；API key 留给翻译引擎。只在读不到它时的那一句里出现（§3 #172） |
| 不续开（闪购说了故意不续开某个商品，契约 `skip`） | **not renewed** | skipped, excluded | 2026-10-28 补（闪购 0.8.2 的 skip；0.9.2 又加了 next_to_pin；0.9.2.1 起有置顶时只报 next_to_pin、不报 slot_1，没有置顶（或看不出有没有、置顶的不在已加载的列表里）时才报 slot_1、no_position，短说明不变，见 docs/flash-sale.md §3；0.9.2.2 起改成只看位置：列表最前面的 N 个报 top_n，不再报 slot_1、next_to_pin）。七种原因的短说明见 §3 #175；认不出的原因代码写「不续开：{code}」/ Not renewed: {code}，代码原样放进 translate="no" |
| 序号（商品卡片左边的序号，契约 `position`） | 写成 **#12**，两种语言一样 | No. 12, Position 12, Card 12 | 2026-10-28 补：浮层每一行标题前。只是卡片上看得到的那个数，不加字；读不到（null）就不写 |
| 开始同看 / 停止同看 | **Start Sharing / Stop Sharing** | Turn On / Turn Off | 动词加对象，两个按钮成对 |
| 本场品牌 | **Brand**（标签、悬停提示），**this stream’s brand**（正文） | Session Brand | 2026-12-16 起状态条和字幕区标题行上只写名字，「品牌 / Brand」是悬停提示（设计稿 title="Brand"）。以前的顶栏标签写 “Brand · Estrella Mar Sur” |
| 不限（默认） | **Any (default)** | None, All brands | None 会被读成「没有品牌」，实际意思是「不限定某一个品牌」 |
| 品牌词表 | **brand glossary** | brand list | |
| 粉丝 / 送过礼 / 订阅（弹幕作者旁的小标签） | **Follower / Gifter / Subscriber** | Fan, Friend, Donor | TikTok 随弹幕发的「和主播的关系」。Fan 太泛（粉丝团另有等级），Friend 不等于互关，Donor 带慈善含义。「互关 / Mutual」2026-10-21 起不显示：中控看到有的标了互关的并不是互关，本机核实不了；带互关标记的只标「粉丝 / Follower」 |
| 词表 / 领域词表（glossary.txt） | **glossary** | dictionary, term list | 帮助翻译用的 |
| 违禁词表（banned_terms.txt） | **banned-term list** | blacklist, banned glossary | 必须和 glossary 分开：list 决定报不报警，glossary 决定怎么翻译 |
| 违禁词 | **banned term** | prohibited word, prohibited term, forbidden word, blacklisted word | README 已经在用。term 也覆盖短语 |
| 违禁词报警 | **Banned-Term Alerts**（卡片名），正文写 **banned-term alerts** | Compliance Alerts, Warnings | |
| 疑似违禁词 | **possible banned term(s)**；面板标题写 **Possible Banned Terms** | suspected violation | 「疑似」是还没人工确认；violation 是法律判断，不该由程序下 |
| 报警 | **alert** | alarm, warning | warning 留给自检的「提醒」这一级。界面上「报警」是唯一的说法，不写「警报」「警示」：2026-10-26（专家审查 V5）以前桌面有「清空警报」「红色警报」、手机有「违禁词警示已关闭」，都改成了「报警」。终端那行 `[警报] …` 是终端前缀（`tests/i18n_rules.py` 的 `TERMINAL_PREFIXES`），终端永远中文、不在统一范围内 |
| 命中 | **match** | hit, trigger | 只说「匹配到了」这件事（「命中时弹出报警 / Show alert on match」），不当分级名（下一行） |
| 分级：精确 / 变体 / 疑似 | **Exact / Variant / Similar** | Fuzzy, Possible；中文不用「命中」 | fuzzy 是算法术语；Possible 会跟面板标题撞。手机和桌面统一成同一套。2026-10-26 以前桌面的 exact 档叫「命中」、手机叫「精确」（专家审查 V5）：「命中」已经留给 match（上一行），所以两边都叫「精确」 |
| 自检 / 启动自检 | **Startup Check** | Self-Test, Self-check, Diagnostics, Health Check | health 已经被「识别落后」那条 health 提示占了。README 写的是 “Startup self-check”，界面用更短的写法 |
| 自检项 | **check** | test, item | |
| 通过 / 提醒 / 未生效 | **passed / warning / isn’t working** | failed（只在读屏的级别说明里用） | 「未生效」强调的是功能没起作用，不是测试没过。isn’t working 是苹果的常用说法 |
| 现在下载（自检「语音识别」一行、首页输入框下面那一行的按钮） | **Download Now**；带大小写 **Download Now (about {n} GB)**；点了以后 **Downloading…** | Download, Prefetch, Get Model | 2026-10-29 加：待机时提前下载识别模型（app/pipeline_asr_fetch.py），只在模型还没下全时出现，连接中、直播中、下载中置灰。Now 说清是现在就下、不等开播；Prefetch 是工程师用词。那一行的说明：「模型还没下载，约 3.1 GB / model not downloaded yet, about 3.1 GB」「正在下载模型 / model downloading」。同一天（launch-2 A）首页输入框下面加了一行「语音模型还没下载（约 3.1 GB）/ The speech model isn’t downloaded yet (about 3.1 GB)」，按钮不带大小（大小在左边那句里），见 §3 #40a |
| 翻译引擎 | **Translation Engine**；短写 **engine** | translator, provider | 提示里指这一行在哪，一律写「在「字幕 > 翻译引擎」里」/ **in Captions > Translation Engine**（2026-12 首页改成模块卡片，替掉原来的「设置 > 翻译引擎」/ Settings > Translation Engine；2026-10-26（专家审查 V5）以前中文有五种：「在「翻译引擎」里」「在「设置 > 翻译引擎」里」「在页面上的「翻译引擎」里」「在页面的「翻译引擎」里」「在「翻译引擎」面板」）。**其它地方同一套写法**：卡片本身只写卡片名，不加「卡片 / card」、不加「首页的」——「在「违禁词报警」里」/ **in Banned-Term Alerts**、「在「弹幕留意」里」/ **in Comment Review**；卡片里的小项写「卡片 > 小项」——「字幕 > 翻译引擎」/ **Captions > Translation Engine**、「闪购 > 闪购提醒」/ **Flash Sale > Flash Sale Notices**、「弹幕留意 > 模型复核」/ **Comment Review > Model review**；「记录与系统」列表里的行写「记录与系统 > 行名」——「记录与系统 > 启动自检」/ **Records and System > Startup Check**、「记录与系统 > 磁盘空间」/ **Records and System > Storage**、「记录与系统 > 界面语言」/ **Records and System > App Language**。首页上没有「设置」分组了，任何句子都不许再写「设置 > …」「Settings > …」「在设置里」（`tests/test_ui_wording.py` 钉着；macOS 的「系统设置」/ System Settings 不在此列）。首页在直播中整块收起，所以**直播中**出现、叫人去换引擎、换模型或填密钥的提示，前面加「点「停止」后」/ **after you click Stop**（英文也可以放进句中：To switch back, click Stop, …；专家审查 U4）。启动自检里那一项（启动自检的「翻译引擎」一行）是另一个东西，照写「见「记录与系统 > 启动自检」里的「翻译引擎」一项」/ the Translation Engine row in Records and System > Startup Check。**文档**（README、docs/*.md）里写界面路径照旧用 →（「字幕 → 翻译引擎」/ Captions → Translation Engine；「记录与系统 → 启动自检」/ Records and System → Startup Check），不跟着界面改成 >：文档里同一种路径还有 macOS 系统设置的多级路径（System Settings → Privacy & Security → Full Disk Access），一直是 →，读者照着点不会走错。界面文字（成对的 L() 和 data-en）一律用 >（2026-10-26 定，b6-wording 第 1 轮审查） |
| 回退（引擎） | **fallback**；正文写 **switched to {engine}** | downgrade | |
| 本地模型 | **local model** | offline model | |
| 免费额度 | **free quota** | free tier | |
| 密钥 | **API key** | token, secret | |
| 工作区 / 工作区 ID（Claude） | **workspace** / **workspace ID** | project, org, space | Anthropic 自己的叫法：新版 Claude Console 里建密钥时可以不选工作区，这种密钥每个请求要带 `wrkspc_` 开头的工作区 ID（`app/translator.py` `WORKSPACE_ENV`，2026-10-29 加）。说这件事照接口原话写「这把密钥没有绑定工作区」/ **this API key isn’t scoped to a workspace**，前面挂上「Anthropic 说」/ **Anthropic says**——是对方说的，不是我们猜的（第八条）。**Claude Console**、Console 上的页面名 **Workspaces** 和默认工作区的名字 **Default** 照写不译，中文也写英文原名（用户照着去 Console 里找的就是这几个字） |
| token（接口的计量单位，只在回顾页「翻译用量」那一行出现） | **tokens**（计数时用复数：60 input and 12 output tokens） | — | 2026-12-01。接口按它计费、回应里报的就是它，中文也写 token，不译成「词元」。和上面「密钥」那一行（密钥不叫 token）不冲突：这里是计量单位，不是凭证。「模型复核」沿用 §1.6 的 **model review** |
| 字幕 | **captions** | subtitles | 苹果 Live Captions、Zoom、Meet 在直播场景都叫 captions；subtitles 偏影视。README 宣传语可以继续说 subtitles，界面统一用 captions |
| 状态条小格的简称：手机 / 浮窗 / 闪购 / 报警 | **Phone / Float / Flash / Alerts** | | 2026-12-16 新界面加（设计 N1–N4）：只用作状态条上那几颗小格的简称（全称在 title 和读屏里：Phone Viewing、Floating Window、Flash Sale、Banned-Term Alerts）。别处一律写全称。Float 见上面「浮窗」那一行。2026-12-17：手机同看页顶栏的报警小格（`#alert-badge`，字 + 灯 + 条数）也写 **报警 / Alerts**（设计 N4），同一颗小格的画法；那一块的标题照旧是「疑似违禁词 / Possible Banned Terms」（#128） |
| 模块（状态条那一排小格、右边停靠栏的读屏名；首页模块卡片那一组的标题） | **Modules** | Features, Panels | 2026-12-16 加（设计 N5）。Title Case 的分组名；2026-12-17 起也是首页那一组卡片看得见的标题（第三步，设计 N5「Home section label」） |
| 字幕（字幕区标题行的模块名） | **Captions** | Subtitles, Transcript | 2026-12-16：字幕区标题行左边那个词，和停靠栏每一格的标题同一种写法 |
| 留意（弹幕那一格里「观众弹幕 / 留意」两项切换的第二项） | **Review** | Flagged, To Review | 2026-12-16 加（设计 N7）：§1.6「弹幕留意 / Comment Review」的短写，挨着 Comments 用。第一项和那一格的标题同写「观众弹幕 / Comments」（§3 #95），不另起一个「弹幕」 |
| 弹幕菜单 / 报警菜单（停靠栏标题行「⋯」按钮的 title、aria-label） | **Comments menu / Alerts menu** | More, Options | 2026-12-16 加（设计 N13、N14）。tooltip，句首大写。清空弹幕、清空报警放在里面 |
| 查看 / 收起（停靠栏每一格标题行的箭头、状态行的箭头） | **View / Hide** | Show / Hide, Expand / Collapse | 2026-12-16（设计 N26）：沿用 §1.6 已有的这一对，不用 Show |
| 字幕字号 | **Caption size** | Font size | |
| 清空字幕 | **Clear**（顶栏按钮），tooltip 写 **Clear caption history** | Clear Captions（放不下，见 §4） | 2026-10-23 专家审查 V3 想把按钮上的字改成 Clear Captions，G10 重量了一次：默认 1000px 窗口里品牌标签被挤到 95px（live-full）、83px（带浮窗按钮）、67 / 55px（下拉补了第五种语言），都低于 100px 的下限，1101px 也有三档低于 120px。所以按钮上仍写 Clear，「字幕」两个字交给 tooltip 说。§4 R1 原来建议的 aria-label “Clear captions” 也没有加：它对应的中文是按钮上的「清空字幕」，这句中文的英文已经是 Clear，同一句中文对应两种英文过不了 G3。换成沿用 title 那一对（清空历史字幕 / Clear caption history）不违反 G3，但和 title 是同一句话，没有多给信息，所以也不加。点第一下之后（两段式确认的武装态）写「再点确认 / Clear?」，见 §3 第 24a 行 |
| 清空弹幕 | **Clear Comments**（弹幕栏按钮），tooltip 写 **Clear comment history** | Clear（和顶栏清空字幕同名） | 2026-10-23 以前英文也只写 Clear、没有 tooltip，和顶栏那颗分不开（专家审查 V3）。弹幕栏里不挤，写全。点第一下之后和顶栏那颗同一句「再点确认 / Clear?」（同一句中文只许一种英文） |
| 重译 | **Retranslate** | Redo, Translate Again | |
| 弹幕 / 观众弹幕 / 评论流 | **comments / Comments**；实在需要时才说 **comment stream** | danmaku, bullet comments, chat | TikTok 英文界面就叫 comments。「弹幕」是中文平台的概念 |
| 开始翻译 | **Start** | Start Translating, Start translating, Go | 和 Stop 成对。十几条后端提示要引用这个按钮，“click Start” 最短（38px，中文是 56px；“Start Translating” 要 123px） |
| 停止 | **Stop** | End, Disconnect | |
| 语音识别 / 识别 | **speech recognition / recognition** | ASR, transcription | 界面上一律不写 ASR（以前只有底部延迟统计行这种技术读数用过，那一行 2026-10-15 删了） |
| 识别门限（切段器判「有没有声音」的音量门槛） | **speech recognition threshold** | silence threshold, gate, VAD | 2026-10-26 补进术语表（#149 之前「已收到 N 秒直播音频，但音量一直低于识别门限」就在用）。gate、VAD 是代码里的词；说 silence 会替人认定低于门限的就是没人说话（背景音乐也可能），只说音量低于门限（第八条） |
| 识别落后 / 积压 | **falling behind / backlog** | lagging, queue | |
| 语音识别不确定（字幕角标） | **Recognition unclear** | Uncertain recognition, Low confidence, Possible error | 「不确定」照「拿不准」译 unclear（§1.6），不用 uncertain；不写 error、wrong——角标只说这一段像是出了大问题，没说识别错了。low confidence 是其中一条规则的读数，不是角标的意思 |
| 检测已降级 | **Detection degraded** | Detection impaired | |
| 人声降噪 / 降噪 | **Noise Reduction** | Voice Isolation, Denoise | Voice Isolation 是苹果麦克风模式的名字，意思是「只留人声」，RNNoise 做不到这么强。合规工具不该夸大 |
| 审计 / 审计日志 | **audit log** | compliance log, record | 和 README 同名。审计文件的内容不翻译 |
| 磁盘空间 | **Storage** | Disk Space, Disk Usage | macOS 系统设置里同一个功能就叫 Storage，而且更短。自检那一行也用 Storage |
| 模型与日志 | **models and logs** | data | |
| 识别音频片段（logs/asr-evidence/，「磁盘空间」里的一行） | **recognition audio clips**；数量写 **{n} clips** | evidence audio, recordings | Recordings 会被读成整场录音，而这里只有零散几秒的片段；evidence 在「违禁词证据」里已经指审计日志，再用会混。按段数（clip）数，不按文件数：一段一个 WAV，索引文件不算 |
| 字幕记录（记录与系统里的一行；一场一个文件，含字幕、译文和观众弹幕） | **Transcripts**（行名）；正文说一场的那份文件时写 **transcript** | Caption History, Recordings, Logs | Recordings 会被读成录音录像；Logs 是审计日志的叫法，而审计日志里没有弹幕内容，字幕记录里有，两者不能混着叫。Caption History 撞「清空字幕」的 tooltip（Clear caption history） |
| 每场回顾（记录与系统里的一行；一场直播过后数出这一场的概况） | **Session Recap**（行名）；一场里的各项写 **Heard**（声音听到）、**Interruptions**（断了几次）、**Captions**、**Comments**、**Banned-term alerts**、**Flash Sale** | Summary, Report, Review, Stats, Analytics | 2026-11-27 补进术语表（每场回顾，T6）。session 同上（一场）。「断了几次」按术语表「中断」写 interruption，不写 drop、break。Summary、Report 会被读成要人去看的报告或提醒，这一行不提醒任何事（CLAUDE.md 第六条）；Stats 同顶栏的统计 |
| 导出最近一场 | **Export Latest Session** | Export Last, Download | session 同上；Latest 不会被读成「最后一条字幕」 |
| 打开文件夹 | **Open Folder** | Show in Finder, Reveal | 要跨平台，访达和资源管理器的叫法不通用。与 Open Brands Folder、Open Rules Folder 同一个构词 |
| 正在用 / 本程序 / 非本程序 | **In use / This app / Not this app** | Other | 「非本程序」的意思是「不一定是别人的」，照字面翻最诚实 |
| 更新 / 一键更新 / 更新说明 | **Update / Update Now / Release Notes** | Upgrade | |
| 设置 | **Settings** | Preferences | |
| 字幕译成（首页「字幕」卡片里、直播中字幕区上方的下拉：字幕译成哪种语言；2026-10-20 以前叫「目标语言」） | **Captions in**（标签、aria-label）；tooltip 写 **Captions are translated into this language. To change the app language, go to Records and System > App Language.**；正文写 **the language captions are translated into**，参数说明里可以简写 **caption language** | Translate to, Target Language, Language | 用户 2026-10-20 把旧标签「目标语言 / Translate to」当成了界面语言，切成 English 等界面变。标签要一眼读得出管的是字幕：标签连着选项读就是 “Captions in English”「字幕译成 English」。只写 Language 会和界面语言（App Language）分不开。中文 tooltip 是「字幕译成这种语言。界面语言在「记录与系统 > 界面语言」里改」。2026-10-29 同一种误会又来了一次（连接中、1000px 窗口里标签被省掉）：英文界面选了中文、中文界面选了 English 时，下拉下面就地弹一次这句 tooltip，外加一颗切换界面的按钮（§2.8、§3 #21a） |
| 主播语言 | **Spoken language** | Source language, Streamer language | 说的是「识别听哪种语言」，普通用户能懂；source 是翻译行业的行话 |
| 界面语言（新加的设置） | **App Language** | Language, Display Language | 必须和顶栏的 Captions in 一眼就能分开 |
| 跟随系统 | **System ({resolved})**，如 “System (English)” | Auto, Default | |
| 二维码 | **QR code** | QR | |
| 局域网地址 | **local network address** | LAN IP, intranet address | |
| 只看模式 | **View only** | Read-only mode | |
| 提示音 | **Sound** | Ringtone, Beep | |
| 演示模式 | **Demo mode** | Test mode | |
| 浏览器登录态 | **Browser Login** | Cookies, Session | |
| 登录（动作）/ 登录（名词）/ 已登录、未登录 | **sign in** / **sign-in** / **signed in、signed-out** | log in, login, logged in | 苹果的说法；browser_login、comment_source、resolver、selfcheck 统一这么写。设置行名 Browser Login 照上一行保留；钥匙串对话框里的 login password 是 macOS 自己的叫法，照抄 |
| 完全磁盘访问权限 | **Full Disk Access** | | 照抄 macOS 里的原名 |
| 登录优先这一步（解析流地址时先只读一个浏览器里的 TikTok 登录，`resolver.LOGIN_LAYER`） | **the app first reads the TikTok sign-in from {browser} only**；后面借登录的几层写 **later steps of the same lookup** | the login-first layer, signed-in step | 2026-10-29 加（「没有读到 TikTok 登录」那条持续提示的头一句，`browser_login.no_login_notice`）。以前头一句是「程序没有读到浏览器里的 TikTok 登录」/ *The app didn’t find a TikTok sign-in in your browsers*：那一步只读 Safari，Chrome 读到了登录、后面几层也借用了它，这句话就说错了。现在只说那一步读了什么、看到了什么，别的浏览器读到了登录就照实接一句「同一次解析里，后面几步借用了 Chrome 里的 TikTok 登录」/ *Later steps of the same lookup used the TikTok sign-in from Chrome.* 自检「浏览器登录态」那一行也用这个说法（login-5，2026-10-29 加）：那一步要读的浏览器被系统拒绝读取、别的浏览器读到了登录时，这一行是「提醒」，列完各浏览器接一句「解析流地址时，登录优先这一步只读 Safari 里的 TikTok 登录，读不了就跳过这一步」/ *When looking up the stream URL, the app first reads the TikTok sign-in from Safari only and skips that step when it can’t read it*（英文不带句号，后面接 *. Only live streams where…*）。只写程序自己怎么走，不写 Chrome 的登录管不管用 |
| 「完全磁盘访问权限」那几步（`browser_login.fda_steps`） | 头一句 **Follow these three steps to turn on Full Disk Access for Python:**，三步各占一行、以 **1. / 2. / 3.** 开头；第 3 步从 .app 启动时写 **Press ⌘Q to quit the app completely, then open it again.** | Go to System Settings > …（一整段） | 2026-10-29 改（新 Mac 上照一整段长文做不下来）。「终端」那几句只在从终端启动时出现：**The app was started from a terminal. Add Terminal the same way: after ⌘⇧G, paste “/System/Applications/Utilities/Terminal.app”.**；第 3 步换成 **Quit the app completely, then start it from a terminal again (for example, with Start.command). If macOS asks to quit and reopen Terminal, do that.** 已在列表里的那一行写 **If it’s already in the list with its switch on and you still see this, select it, click −, and do step 2 again.** 权限范围那句（D6）不动。macOS 上带按钮的写法（`fda_steps(buttons=True)`，持续提示和自检那一行）见下一行 |
| 「完全磁盘访问权限」那几步旁边的按钮：打开完全磁盘访问设置 / 在访达里选中 Python / 在访达里选中终端（`browser_login.FDA_BUTTON_LABELS`，web/app.js `fdaLabel`） | **Open Full Disk Access Settings** / **Show Python in Finder** / **Show Terminal in Finder** | Reveal, Show in Finder（不带对象）, Open Settings, Open Privacy Settings | 2026-10-29 加（用户照着文字做不下来，是我们替他 open 了那一页、open -R 了解释器）。按钮名 Title Case。只在 macOS 上有，所以照 macOS 自己的叫法写 Finder，和上面跨平台的 **Open Folder** 不冲突；Show … in Finder 是访达菜单里的原词，中间放上要选中的东西。带按钮时那几步按按钮写：**1. Click Open Full Disk Access Settings. It opens System Settings > Privacy & Security > Full Disk Access.** / **2. Click Show Python in Finder, drag the selected file into the list on that page, and turn on its switch. File to add:**（两个路径时 **(do this for each path)**、**Files to add:**）/ 从终端启动时另起一行 **The app was started from a terminal. Click Show Terminal in Finder, drag Terminal into the same list, and turn on its switch.** 打开失败的 notice 只写 open 的退出码和自己能做的一步：**Couldn’t open the Full Disk Access page (open returned {rc}). You can open System Settings > Privacy & Security > Full Disk Access yourself.** / **Couldn’t show “{path}” in Finder (open returned {rc}). You can click + under the Full Disk Access list, press ⌘⇧G, paste this path, press Return, and click Open.**；不是 macOS 时硬发过来回 **This button is only for macOS. Nothing was opened on this computer.** |
| 我加好了，再查一次（持续提示和自检「浏览器登录态」那一行上的按钮） | **Check Again** | I’ve Added It, Recheck, Refresh | 2026-10-29 加。按钮名 Title Case。点了让程序当场重看一次（`recheck_browser_login`），结果走 notice：**The app can read {browser} data now and found a TikTok sign-in.** / **macOS still doesn’t allow the app to read {browser} data.** + 第 3 步 + **After it reopens, the Browser Login row in Records and System > Startup Check shows what the app reads now.** / **The app can read {browser} data now, but there’s no TikTok sign-in in it.** + 登录那一步 / **Checked again. {observed}.**。中文的「我加好了」英文不照搬：英文按钮放不下一句话，Check Again 已经说清是再查一次 |
| 文件与文件夹（「系统设置」→「隐私与安全性」里的一项） | **Files & Folders**；每个 app 下面的开关照抄：「“桌面”文件夹」/ **Desktop Folder**、「“文稿”文件夹」/ **Documents Folder**、「“下载”文件夹」/ **Downloads Folder** | Files and Folders, Desktop access | 2026-10-29 加（tccfix）。照抄 macOS 26 系统设置里的原名（SecurityPrivacyExtension 的 FILE_ACCESS_COMBINED、DESKTOP_FOLDER 等几条的 en / zh_CN）。和「完全磁盘访问权限」/ **Full Disk Access** 是同一个列表里的两项 |
| .app 启动器读不了自己文件夹时那个对话框的按钮：打开系统设置 / 先用终端打开 / 关闭 | **Open System Settings** / **Open in Terminal** / **Close** | Open Settings, Use Terminal, Run Start.command | 2026-10-29 加（tccfix）。对话框在 Python 之前弹、读不到界面语言，按钮上的字中英并列，中间是 ` · `：「打开系统设置 · Open System Settings」。打开系统设置只 open「文件与文件夹」那一页（打不开退到「完全磁盘访问权限」那一页），先用终端打开是用「终端」打开同一文件夹里的 Start.command；程序不改任何设置。正文头一句 **macOS didn’t let the app read the folder it’s in ({路径}). Reading a file there returned “{系统原话}”.**，只说看到的，不写为什么。只在系统返回 Operation not permitted 时弹；别的原话（包括 Permission denied）弹不带按钮的那一句 **Couldn’t read a file in the app’s folder ({文件}). The system returned “{系统原话}”.** |
| 应用程序（文件夹） | **Applications** | Applications folder, Apps | 照抄 macOS 里的原名（访达侧栏就叫 Applications）。句子里引用写「拖进「应用程序」」/ **drag it to Applications**，和 Ollama 的安装提示同一个说法；`tests/i18n_rules.py` 的 UI_NAMES 钉着带引号的「应用程序」 |
| 访达 | **Finder** | Files, File Explorer | 照抄 macOS 里的原名。只用在只有 macOS 才有的功能里（闪购：「可以在访达里双击闪购助手」/ Double-click Flash Sale Helper in Finder）；两个系统都有的功能照「打开文件夹」那一行，不提访达 |
| 系统错误号（open 失败时 macOS 给的数，如 -10669） | **system error**；几个号时 **system errors** | error code, OSStatus | 2026-10-29（launch-8）：照实写数，不解释它是什么意思（第八条）。几个号之间中文用「、」，英文用「, 」 |
| 直播流解析 | **Stream Lookup** | Stream Resolution | 「解析」对用户来说就是去找流地址。Resolution 容易被当成分辨率 |
| 音频组件 ffmpeg | **Audio (ffmpeg)** | Audio Component | ffmpeg 全小写，是它的品牌写法 |
| Giveaway（TikTok 后台的功能） | **Giveaway** | 赠品、抽奖 | 2026-11-09 补进术语表（闪购浮层 #182）：两种语言都原样写 Giveaway，指 TikTok 后台的功能；中文不译成「赠品」「抽奖」。英文句子里作普通名词时用小写复数 giveaways |

### 1.4 不翻译、不改写

`TikTok`、`@username`、品牌名（`Estrella Mar Sur`）、`DeepL`、`Claude`、`OpenAI`、`Google`、
`Ollama`、`Hy-MT2 1.8B/7B`、`TranslateGemma`、`MLX Whisper large-v3-turbo`、`faster-whisper`、
`ffmpeg`、`yt-dlp`、`TikTokLive 7.0.2`、`Safari`、`banned_terms.txt`、`glossary.txt`、
`profiles/`、`brands/`、`logs/`、`.flv`、`.m3u8`、`HTTP 429`、`code 4003110`、
「字幕译成」下拉的选项（四种，加上设置里存着别的语言时补出来的那一项）、违禁词和词表内容、报警里的 `msg.term`。

### 1.5 设计过程中出现过、现在不用的词

三份实现方案里与本表冲突的写法一律不用：**prohibited term**（用 banned term）、**Phone view**（用 Phone Viewing）、
**Self-check**（用 Startup Check）、**报警分级**里的 **Possible**（报警分级一律用 Exact / Variant / Similar）、
**Start translating**（按钮就叫 Start）、**Translate to**（顶栏下拉的旧标签，2026-10-20 起叫 Captions in，见 §1）、**Mutual**（「互关」标签的英文，2026-10-21 起不显示，带互关标记的只标 Follower，见 §1.3）。

**Possible 的两处用法，别混：**

- 违禁词报警：面板标题 “Possible Banned Terms”，分级只用 Exact / Variant / Similar，不再往分级里加 Possible。
- 弹幕留意（§1.6）：每个类别名写成 “Possible …”（Possible insult、Possible threat of harm……）。
  理由同「疑似」：程序只看到文字，没人工确认之前不下结论。这是弹幕留意类别名的固定前缀，
  不用在别的地方（Suspected、Likely 都不用：Likely 撞 `EN_CAUSAL`）。

### 1.6 弹幕留意（Comment Review）

2026-10-13 起。功能说明见 `comment_guard/README.md`。界面文字在 `web/guard.js`、`web/index.html`（`#guard-bar`、
`#guard-drawer`、`#guard-card`）和 `app/pipeline_guard.py`；后端只发代码，文案由前端按代码映射。

| 中文 | English | 不用 | 理由 |
|---|---|---|---|
| 弹幕留意 | **Comment Review**；状态写 **Comment Review: …**（弹幕栏胶囊上只有「只用规则」「规则 + Claude」这两种常态，只画 **Comment Review**，整句放进按钮的 title；关闭和所有 warn 照旧写整句） | Moderation, Comment Moderation, Comment Guard | Moderation 暗示程序能处理，而本程序只读：不能删弹幕、不能禁言。Guard 是代码里的名字 |
| 需要留意的弹幕 | **comments to review**；标题写 **Comments to Review**；空态写 “No comments to review yet.” | flagged comments, alerts, warnings | alert 已经是违禁词报警的名字，warning 留给自检的「提醒」；flagged 带判断 |
| 需要留意 n 件（顶部条、浮钮上的数） | 数的是事件：写 **{n} item to review / {n} items to review**，不写 comments | {n} comments to review, events, incidents, flagged | 用户 2026-10-13 决定：一次刷屏算 1 件，不数其中的弹幕条数（多账号同句曾经也算 1 件，2026-10-14 起不再显示，见下）；写成 “60 comments to review” 会把一个事件说成 60 条；events 是代码里的词；incident 已被别处占用。中文量词用「件」，不用「条」（「条」留给数弹幕本身的地方，如抽屉里的「共 12 条」） |
| 拿不准 | **unclear** | uncertain, maybe | maybe 撞 `EN_CAUSAL` |
| 关注名单 | **Marked Viewers** | Watch List, Follow List, Block List | Watch 已被手机同看的在看人数占用；Follow 撞 TikTok 的关注；Block List 撞 `EN_LABELS` |
| 加入关注名单 / 移出关注名单 | **Mark / Unmark** | Follow / Unfollow, Add to List, Watch | 动词对，短。中文按钮写全，不用单独一个「关注」：在中文 TikTok 语境里它就是 follow |
| 模型复核 | **model review**；卡片展开区里的字段标签写 **Model review** | AI review, Auto review | 「AI」不说明做了什么 |
| 模型意见 | **Model: …**（如 “Model: agrees with rules”） | Review: …, AI says | 单独的 “Review: …” 会跟 “Comment Review: …” 挨在一起读不清 |
| 同一人的前一条（随弹幕一起送去复核的上下文） | **the same viewer’s previous comment** | the last message, context, history | 展开区的隐私说明里用；弹幕在界面里一律叫 comment，看直播的人叫 viewer（同 Marked Viewers） |
| 刷屏 | **flooding**；类别名 “Possible flooding” | spam | spam 带判断 |
| 引流 | **redirect**；类别名 “Possible redirect (link)” 等 | promotion, traffic diversion, spam | 说的是「把人引去别处」这个动作 |
| 本场重新启用 | **Turn Back On for This Session** | Re-enable, Restart | |
| 查看 / 收起（顶部条右侧的控件） | **View** / **Hide** | Open, Show, Close, Details | 同一个控件，字写它点了之后会做什么：抽屉收着写「查看 / View」，抽屉开着写「收起 / Hide」（带一个朝上的箭头）。「收起 / Hide」与弹幕栏里收起整列弹幕的按钮同词，那个按钮在另一块区域，不会同时被误会 |
| 弱信号 | **weak signals** | low confidence | 只是线索，还没有定论 |
| 规则 / 规则文件夹 | **rules** / **Open Rules Folder** | lexicon, dictionary | 词表（glossary）是翻译用的，这里是判定规则 |

**类别名**（后端只发代码；中文一律写「疑似……」，英文一律写 “Possible …”，`flood_brigade` 只写观察，不加「疑似」。
`flood_brigade` 和琥珀理由 `brigade` 从 2026-10-14 起后端不再发——多账号同一句几乎都是主播要求的抽奖口令，只在审计里计数；
这两句文案留在表里，只为认得旧数据。账号数或秒数缺失、为 0 时不写这句理由，绝不写「0 个账号，0 秒内同一句」）：

| 代码 | 中文 | English |
|---|---|---|
| `insult` | 疑似辱骂 | Possible insult |
| `threat` | 疑似人身威胁 | Possible threat of harm |
| `sexual` | 疑似涉性言语 | Possible sexual remark |
| `accuse_claim` | 疑似指称假货或骗局 | Possible claim of fakes or scams |
| `accuse_call` | 疑似号召举报或不买 | Possible call to report or not buy |
| `accuse_report` | 疑似扬言举报 | Possible threat to report |
| `flood_user` | 疑似刷屏 | Possible flooding |
| `flood_repeat` | 疑似反复发同一句 | Possible repeated comment |
| `flood_brigade` | 多账号同一句 | Same comment from several accounts |
| `promo_link` | 疑似引流（链接） | Possible redirect (link) |
| `promo_contact` | 疑似引流（联系方式） | Possible redirect (contact info) |
| `promo_pull` | 疑似拉人去别处 | Possible redirect to another stream or shop |
| `promo_scam` | 疑似冒充官方或诈骗信息 | Possible impersonation or scam offer |

**顶部条里的计数写法**（2026-10-13，看了截图后定）：数字紧贴类别名（“Possible flooding 1” / 「疑似刷屏 1」）读不出是计数，
像名字的一部分。类别后面的计数一律写成 **`{类别名} ×{n}`**，两种语言相同：× 前面一个空格、后面紧贴数字，
如 “Possible flooding ×2”、「疑似引流（链接） ×1」。不用括号（类别名自带括号，会变成 “Possible redirect (link) (1)”），
不用冒号（同一行的 “Latest 20:00:00” 是时刻，冒号会混），也不改成复数名词（13 个类别名各配一个复数，术语表跟着膨胀）。
数的仍是事件（用户决定 10）。同一行里另外几段本来就带量词，不动：「需要留意 n 件」/ “n items to review”、「拿不准 n 件」/
“n unclear”、「关注的人发言 n 条」/ “n from marked viewers”（后者数的是发言本身，所以中文用「条」不用「件」）。
同一规矩适用于以后顶部条里任何「名字 + 数」的写法：数字前面要有 × 或量词，不能只靠一个空格。

**琥珀（拿不准）的理由只写观察**（第八条）：「没有问号」「第 2 次」，不写「也可能是提问」。英文同样不用
because / likely / maybe / probably。`pending`（命中的词条还没经业务确认）、`self`（第一人称）两条是规则层后来
加的，同样只写事实。

**英文页的 “Comment Review: …” 状态行**和**模型意见 “Model: …”** 分开写：前者说功能整体处于什么状态，
后者说模型对某一条弹幕的看法。

---

## 2. 风格规则

### 2.1 大小写

要分清两类东西：**给界面元素起的名字**，和**描述性的文字**。

| 元素 | 规则 | 例 |
|---|---|---|
| 窗口标题、产品名 | Title Case | LiveCueDesk |
| 按钮、顶栏按钮、链接式按钮、二段确认的武装态 | Title Case | Start, Stop, Switch Streamer, Copy Link, Click Again to Clear, Clear?, Show All Steps, How to Update, Show Main Window, Update Now, Release Notes |
| 浮层 / 面板标题、分组标题、卡片名、记录与系统的行名、自检项名 | Title Case | Phone Viewing, Recent Streams, Records and System, Startup Check, Noise Reduction |
| 下拉菜单项 | 项名用 Title Case，括号里的补充说明用小写开头 | Spanish + English (default), Local Hy-MT2 7B (more accurate, uses more memory) |
| 控件左边的字段标签 | Sentence case | Spoken language, Brand, Captions in |
| 开关 / 复选框标签 | Sentence case | Show alert on match |
| 状态文字、胶囊、标签、卡片和行上的摘要 | Sentence case | Live, Stream ended, Alerts on, All passed, Off · 53 terms, In use |
| 说明、提示条、横幅、错误、对话框正文、通知正文 | Sentence case，完整句子带句号 | The previous session’s captions are below. |
| 输入框占位文字 | Sentence case，不加句号 | New streamer’s live link or @username |
| tooltip（title）、aria-label | Sentence case；只有一个短语时不加句号，完整句子才加 | Clear caption history |

**Title Case 细则**：实词首字母大写；冠词（a/an/the）、并列连词（and/or/but）、
不超过 4 个字母的介词（to/in/on/of/for/with/from/by/at）小写，除非放在开头或结尾。
带连字符的两部分都大写（Banned-Term Alerts）。专有名词保留原写法（ffmpeg、yt-dlp、iPhone）。
`@username` 保持原样，前面的 to 照规则小写：**Switch to @tiendademo101**。

在正文里提到某个界面元素时，直接写它的 Title Case 名字，不加引号：
**Click Start.**、**Go to Captions > Translation Engine.**
中文原文的「」一律去掉，用大小写区分就够了。

### 2.2 标点

| 规则 | 说明 |
|---|---|
| 省略号只用单字符 `…`（U+2026），前面不加空格 | 进行中的状态：Connecting…、Updating…、Checking… |
| 顶栏按钮不加省略号 | 顶栏相当于 toolbar，苹果的 toolbar 项不带省略号。所以写 **Switch Streamer**，不写 “Switch Streamer…”（省 11px，§4 用得上） |
| 对话框里的推按钮，点了还要再填东西的，加省略号 | 这个程序目前没有这种按钮；以后加了照这条做 |
| 截断统一交给 CSS（`text-overflow: ellipsis`） | 不要在 JS 里按字符数截断再补 “…”（见 §4 R10） |
| 句号 | 完整句子加；按钮、标题、标签、胶囊、占位文字不加。括号里以命令、路径或文件名收尾时，右括号前不加句号：`(Advanced: pip install -r requirements.txt)`，照着复制时句号不会带进命令 |
| 分隔符 ` · `（U+00B7，两边各一个空格） | 沿用中文界面：Live · @demo_estrella、Brand · Estrella、Off · 53 terms |
| 破折号 | 中文的「——」优先拆成两句。实在要保留，用不带空格的 em dash `—`，一句最多一个 |
| 分号 | 不用，拆成两句。唯一例外：冒号后面逐条列 `name: reason` 时，条目之间用 `; ` 分隔（`Chrome: …; Safari: …`） |
| 冒号 | 标签后接值：`Startup Check: Noise Reduction isn’t working.` 冒号后面除非是专有名词或完整句子，否则小写 |
| 引号 | 引用用户内容（比如报警里的违禁词）英文用弯双引号 “term”，中文界面用「词」（2026-12-16 设计定，仓库里中文字都用它）。撇号用弯的 `’`（U+2019），代码和文件名里除外 |
| 括号 | ASCII 括号，前面加空格：`Spanish + English (default)` |
| 感叹号 | 不用 |
| 问号 | 不向用户提问（确认框里的 Continue? 一类除外）。唯一一处当按钮字用的是两段式确认的武装态 **Clear?**（§3 #24a）：问号就是「再点一下」的意思，前面的动词照 Title Case |
| 短状态语和整句同在一处 | 各按各的规矩，不为了整齐硬改：短状态语（胶囊、按钮态的那种，如 **Retranslated**）不加句号，整句加。例：弹幕重译完那条弹幕下面的说明，成了写「已重译 / Retranslated」，结果和原来一样写「重译结果和原来一样 / The retranslation is the same as before.」。前者复用手机重译按钮的同一句（G3：同一句中文只许一种英文，不能为加句号另起一句英文），后者是完整句子（§3 #101a） |
| `&` | 只在照抄苹果系统原名时用（Privacy & Security），其余写 and |
| `/` | 不写 and/or；数量比写成 `2 of 5` |
| 缩略形式 | 用：can’t、isn’t、don’t、won’t。苹果的语气就是这样，而且省宽度 |

中文标点对照：`，`→`,`，`。`→`.`，`；`→拆句，`：`→`:`，`（）`→` ()`，
`「开始翻译」`→`Start`，`——`→拆句或 `—`，`、`→`, `，`…`→`…`。

### 2.3 数字、单位、复数

- 界面上的数字一律写阿拉伯数字。千位用逗号（1,234），小数点用句点，百分号紧贴数字（82%）。
- 数字和单位之间留一个空格：`120.0 GB`、`12 sec`、`3 min`、`1 hr 5 min`。
- 时长有两种写法：
  - 正文空间够的时候写全称：*12 seconds*、*3 minutes*；
  - 摘要、胶囊、进度这类紧凑位置用苹果的缩写：`sec`、`min`、`hr`。
- 范围用 en dash：`2–5 minutes`。
- 第几次：「第 2/5 次」→ `attempt 2 of 5`。
- 模型规格原样写：`1.8B`、`7B`、`large-v3-turbo`。
- **复数**：所有带计数的模板都要有 one 和 other 两种写法，下表列全了。
  中文原文没有单复数变化，直接套一个模板就会出现 “1 items” 这种错。

| 位置 | one | other |
|---|---|---|
| settings-rows.js:17 自检失败 | 1 feature isn’t working | {n} features aren’t working |
| settings-rows.js:18 自检提醒 | Passed · 1 warning | Passed · {n} warnings |
| settings-rows.js:19 全部通过 | （2026-10-15 起不带总数，没有单复数：只写 All passed） | |
| settings-rows.js:49 词表条数 | 1 term | {n} terms |
| pipeline.py:1458 自检提示条 | Startup Check: 1 item isn’t working ({names}) | Startup Check: {n} items aren’t working ({names}) |
| app.js:1719 删除所选 | Delete 1 Item ({size}) | Delete {n} Items ({size}) |
| pipeline_disk.py:90 已删除 | Deleted 1 item and freed {size}. | Deleted {n} items and freed {size}. |
| app.js:1990 / viewer.py:429 换链接确认 | Changing the link disconnects the phones watching now ({n}). They’ll need to scan the new QR code. Continue? | 同左（不变形：`{n}` 由前端在点击时才填，后端选不了单复数） |
| alerts.js:60 报警条数说明 | Showing the latest {n} of {m} alerts this session | （{m} 至少是 2，只需要这一种） |
| app.js:564/589/597 词表迁移 | 1 entry | {n} entries |
| pipeline.py:961 丢段 | 1 audio segment | {n} audio segments |
| pipeline.py:154 已重试 | Retried once. | Retried {n} times. |
| selfcheck.py:434 词表生效 | 1 entry active | {n} entries active |
| guard.js guardAmberText 多账号同一句（2026-10-14 起后端不再发，认旧数据；n 或 s 缺失、小于 1 时整句不写） | Same comment from 1 account in {s} seconds | Same comment from {n} accounts in {s} seconds |
| guard.js guardCountText 事件条数 | 1 comment in {s} seconds / 1 comment | {m} comments in {s} seconds / {m} comments |
| guard.js guardBarSummary、guardFabTitle 顶部条和浮钮（按事件计） | 1 item to review | {n} items to review |
| guard.js guardBarSummary 拿不准、关注的人发言 | {n} unclear / {n} from marked viewers | 同左（不变形；中文是「拿不准 {n} 件」「关注的人发言 {n} 条」） |
| guard.js guardBarSummary 类别计数 | {类别名} ×{n} | 同左（不变形，写法见 §1.6） |
| guard.js guardUnreviewedText 没经过模型复核 | 1 comment wasn’t reviewed by the model this session. | {n} comments weren’t reviewed by the model this session. |
| guard.js guardSummary 关注的人数 | {n} marked | 同左（不变形） |
| guard.js guardRulesText 规则条数和体检警告 | 1 rule active · 1 rule check warning | {n} rules active · {w} rule check warnings |
| guard.js guardLastSeenText 几天前 | 1 day ago | {n} days ago |
| live-ui.js jumpLatestCaptionsText 「回到最新」按钮上的新字幕数 | Jump to Latest · 1 new caption | Jump to Latest · {n} new captions |
| live-ui.js jumpLatestCommentsText 弹幕栏那颗按钮上的新弹幕数 | Jump to Latest · 1 new comment | Jump to Latest · {n} new comments |
| 在看人数（live-ui.js:16、app.js:1869、viewer.py:409） | {n} watching | {n} watching（不变形） |
| 窗口标题（alerts.js:9、window_attention.py:20） | ({n}) Possible Banned Terms · LiveCueDesk | 同左（标签式写法，不变形） |
| flash.js flashResultLine 再试过的停止（§3 K #178） | Tried once. | Tried {n} times.（n 从 2 起，one 用不到） |
| pipeline_flash.py `_flash_open_failure_text` open 失败时的系统错误号（§3 K #165） | Couldn’t open Flash Sale Helper (open returned {rc}, system error {codes}). … | Couldn’t open Flash Sale Helper (open returned {rc}, system errors {codes}). …（{codes} 最多 3 个，用 `, ` 隔开） |

### 2.4 时间与日期

- 时刻统一用 **24 小时制 `HH:MM:SS`**，补零，两种语言都一样，用于字幕、弹幕、报警、场次分隔线和审计里的时间段。
  理由：这些时间要拿去跟审计 JSONL 和终端日志逐秒对照；换成 12 小时制要多 3 个字符的 AM/PM，行宽也跟中文版不一样。
- 日期很少出现，出现时写 `Sep 28, 2026`（月份缩写）。不写 `9/28`，美式和欧式会读反。
- 相对时间写 `just now`、`5 min ago`。底部大字幕的滞后（2026-10-15）只在超过 15 秒才出现，按秒数写：`About 18 sec ago`、
  `About 2 min ago`（一分钟以上）；中文「约 18 秒前」「约 2 分钟前」。15 秒以内这一行不在，所以没有 `Just now`。
  「约」译 About，不用 `~`（那一行有地方）。
- 例外：闪购浮层里的截止时间（`flashCutoffLine`）写 `HH:MM`（不带秒）：它是用户按分钟设的设定值，不是事件时刻，不用拿去对日志。

### 2.5 错误与提示的句式

按这个顺序写，没有的部分就跳过：

1. **发生了什么**：过去时，主语是那个东西，不是用户。
   *TikTok didn’t provide a stream URL for this live stream (code 4003110).*
2. **影响到什么、没影响到什么**：*Captions show the original text. Banned-term alerts aren’t affected.*
3. **程序正在自己做什么**：*Retrying in 20 sec (attempt 2 of 3)…*
4. **你可以做什么**：用祈使句，动词开头。*Click Start to try again.*
5. **技术细节放在最后**：*Details: {err}*

不要这样写：

- 不加 `Error:` 前缀，不写 Oops、Sorry、Please。
- 不怪用户。不写 “You entered an invalid URL”，写 **This isn’t a live link or username.**
- 不把猜测当原因。中文原文里带「可能是 A，或 B」的，英文改写成**让用户去核对的动作**。例如：
  - 原文：「直播流多次中断且自动重连失败——可能直播已结束，或网络不稳。请稍后点「开始翻译」重试。」
  - 译文：**The stream was interrupted several times and couldn’t reconnect. Check that the stream is still live and your network is working, then click Start.**
  - 这一句（和第八条家族里其它几句带猜测的中文）后来中文也照这个改了：「直播流多次中断且自动重连失败。请确认直播还在进行、网络正常，然后点「开始翻译」重试。」
- may 只能用来说「将来可能发生」的事（*Alerts may be delayed*），不能用来解释原因。

### 2.6 第八条（4003110）和「不猜原因」的英文禁用词

4003110 这一族文案包括：`pipeline.browser_only_message`、`resolver.py` 里的各条 `ResolveError`、
`browser_login.py` 的 advice 和 notice、pipeline.py:1683 的重试横幅、index.html:275 的输入帮助、
自检的提示条（`_selfcheck_incident_text`）。

这些文案里只写两件事：「接口没给流地址」，以及用户能做什么。

- 固定说法：**TikTok didn’t provide a stream URL for this live stream (code 4003110).**
- 中文原文有一句「不是网络或限流问题」。英文版**整句删掉**，否定句里出现 rate limit 也不行。
  删掉之后只剩 **Retried {n} times. TikTok doesn’t say why.**，中文是「已自动重试 {} 次，原因 TikTok 不说明」。
- **不写程序没观察到的事。** 这里曾经写过「同一时刻其它直播间正常」/ *Other live streams worked at the
  same time*。那是 2026-09-05 一次人工同分钟配对的结果，程序运行时并不去解析对照房间：本机这边出了
  问题、所有房间都拿不到流地址时，它照样会这么说，把中控引向「只是这个房间的问题」。09-29 复审后
  中英文都删了。要让用户自己做对照，就写成动作（「换一个正在直播的直播间试试」），不写成已经看到的结果。
- `browser_login` 的 BLOCKED 状态（macOS 没给完全磁盘访问权限）**不点名浏览器**。`observed_text` 是按浏览器
  逐条拼的（「Chrome：系统拒绝读取；Safari：系统拒绝读取」），写死 Safari 会让 Chrome 那一条说错：
  - `_OBSERVED[BLOCKED]` 写 **macOS didn’t allow access**，拼出来是 `Chrome: macOS didn’t allow access`；
  - `FDA_OBSERVED` 写 **macOS didn’t allow the app to read browser data.**
  - 不写 blocked。

禁用词分两级，G2 对每一句英文都查，正则在 `tests/i18n_rules.py`：

- **标签词**（`EN_LABELS`）：全仓所有英文都查。它放过产品术语 banned term / Banned-Term List，
  不然自检提示条里的 “Banned-Term List” 会误报：

  ```
  (?i)\b(age|aged|age[- ]restrict\w*|rate[- ]?limit\w*|throttl\w*|ban(s|ned)?\b(?![- ]terms?)|block(ed|ing|s)?|restrict\w*)\b
  ```

- **因果词**（`EN_CAUSAL`）：只查第八条家族，也就是 `resolver.py`、`browser_login.py`、`comment_source.py`、
  `viewer.py`、`viewer_share.py`、`viewer.js`、`viewer.html`、`index.html` 的 `#input-help`，以及 `pipeline.py` 的
  `browser_only_message`、`_resolve_media`、`_confirm_offline`、`_host_wait`、`_run_session`、
  `_selfcheck_incident_text`：

  ```
  (?i)\b(because|due to|caused by|the reason|probably|likely|must be|seems to
  |private|regions?|regional|maybe|perhaps|(?:not|isn[’']t) an? [\w -]*(?:problem|issue))\b
  ```

  第二行是 09-29 复审补的：private / region 对应中文标签词里的「私密」「地区」（只在家族里查，家族以外
  private network 一类照常用）；maybe / perhaps 对应「也许」「或许」；`not a network problem`、
  `isn’t a sign-in issue` 是排除原因的否定句。yt-dlp 自己的原话（放在 Details: 后面的数据，比如
  “This live is private”）不在查的范围里。

- 电脑休眠写 suspended 不在任何一级里，照常用。真有一句必须用到这些词，登记进 `EN_WORD_EXCEPTIONS`，
  写明「中文臂 → 理由」。
- **中文臂**（`ZH_LABELS`、`ZH_CAUSAL`）：同一个第八条家族里，G2 也查中文。标签词是年龄、限流、封禁、私密、
  观看限制、地区、风控、被挡、繁忙这一类；因果词是「可能是」「也可能」「可能 A，或 B」「多半」「因为」「导致」
  「也许」「或许」「恐怕」这一类，还有「不是……问题」这种排除原因的否定句。光「可能」二字不查，说将来可能发生的事（「系统可能弹出确认框」）照常用，跟英文 may 同一个规矩。
  家族以外不查中文：Google 引擎说明里的「会按 IP 限流」是对方写明的规则，不是猜的。

同一族以外，还有两处也顺手避开这些词：

- Google 引擎说明（app.js:2545）原文「会按 IP 限流」→ **Google caps how many requests one IP address can make.**
- HTTP 429 那条提示照实写 **returned HTTP 429**，不加 rate-limited。

### 2.7 可访问性文案

- 图标按钮的 aria-label 就写它的名字：**Close**、**Open Brands Folder**、**Show comments**。
- 读屏专用的级别说明 `（提醒）/（未通过）` → ` (warning)` / ` (failed)`，前面带空格。
- `<html lang>` 要跟着界面语言改成 `en` 或 `zh-CN`。拼写检查、读屏和字体回退都看这个属性（见 §4 R13）。

### 2.8 新加的「界面语言」那一行

| 位置 | 中文界面 | 英文界面 |
|---|---|---|
| 行名 | 界面语言 · Language（带上英文，困在中文界面里的英文用户也找得到） | App Language · 界面语言（2026-10-29 起对称地带上中文，困在英文界面里的中文用户也找得到。带上的那段是名字：`lang` 是它自己的语言、标 translate="no"，按页面语言二选一露出） |
| 行右侧摘要 | 跟随系统 · 中文 / 中文 / English | System · English / 中文 / English |
| 选项 1 | 跟随系统（中文） | System (English) |
| 选项 2 / 3 | 中文 / English | 中文 / English |
| 行下方的说明 | 切换后窗口会刷新一次。手机同看页按各自手机的语言显示。 | The window reloads once after you switch. Phone Viewing pages follow each phone’s language. |
| 「字幕译成」就地提示里的按钮（§3 #21a） | 字：English | 字：中文 |
| 首页的两段切换（§3 #33a） | 字：中文 / English；组名（aria-label）：界面语言 | 字：中文 / English；组名：App Language |

语言名永远用该语言自己的写法（中文 / English）。这样用户就算落进一个看不懂的界面，也能认出自己的语言，切回去。

不写「关窗确认框重启后才换语言」：切换后页面经 JS 桥通知窗口，确认框当场就换（见 §4.3 R17）。

---

## 3. 最显眼的约 100 条

「宽度」一列是 zh→en 的估算像素，只有在宽度敏感的位置才写。†表示这个 key 在 HTML 和 JS 里各写了一份，两边都要改。

### A. 窗口与系统层

| # | 位置 | 中文 | English | 宽度 / 备注 |
|---|---|---|---|---|
| 1 | index.html:6、alerts.js:6、main.py:611/655、window_attention.py:14、alert_notify.py:17、macbrand.py:35 | LiveCueDesk | LiveCueDesk | 这 6 处要一起改，最好提成一个常量 |
| 2 | alerts.js:9、window_attention.py:20 | ({n}) 疑似违禁词 · LiveCueDesk | ({n}) Possible Banned Terms · LiveCueDesk | 标签式写法，不做单复数。`isAlertTitle` 改成与语言无关：取出开头的 `(n) `，再与当前语言的 `alertTitle(n)` 比较 |
| 3 | app.js:545 | 有新版本 · LiveCueDesk | Update Available · LiveCueDesk | |
| 4 | alert_notify.py:18 | 有新的疑似违禁词报警，请查看窗口 | New banned-term alert. Open the window to review it. | 系统通知的正文 |
| 5 | window_close.py:10 | 正在监听直播，关闭窗口会停止违禁词监听。确定关闭？ | Close the window? This stops monitoring the live stream, including banned-term detection. | pywebview 的退出确认框 |
| 6 | window_close.py:11/12 | 关闭 / 取消 | Close / Cancel | |
| 7 | main.py:146/174 | 知道了 / 好 | OK | 原生对话框的按钮 |
| 7a | bootstrap.py LAUNCH_TEXT | 正在启动 LiveCueDesk，窗口准备好后会自己打开。 | Starting LiveCueDesk. The window opens on its own when it’s ready. | 2026-10-29 加：双击 .app 到窗口出来之间的原生提示，等 4 秒才弹（启动快就不弹），窗口开好时由最终进程关掉。按钮照上一行 |
| 8 | index.html:543 | 请不要直接打开这个文件 / 回到解压出来的文件夹，双击…启动程序，字幕界面会自动打开。 | Don’t open this file directly. / Go back to the unzipped folder and double-click TikTok Live Translator.app (Mac) or Start.bat (Windows). The caption window opens automatically. | 这段内联脚本跑得最早，什么都还没加载：中英两段并列，不读 `navigator.language` |
| 9 | viewer.html:6 | 手机同看 · LiveCueDesk | Phone Viewing · LiveCueDesk | |
| 10 | pipeline.py:1799 | 直播合规监听中 | Monitoring a live stream | macOS 电源断言的原因文字，只在 `pmset` 里看得到 |
| 10a | instance.py other_install_text（main.py 双击打开、端口上已有本程序、不是这个文件夹里的这一份时） | 另一份程序（v{ver}，不是这个文件夹里的这一份）已经在运行，这次打开的是它。/ 另一份程序（不是这个文件夹里的这一份）已经在运行，这次打开的是它。/ 程序已经在运行，但它没有说自己是哪个文件夹里的那一份，这次打开的是它。后面都接：要用这个文件夹里的这一份，请先退出正在运行的那一份，再重新打开。 | Another copy of the app (v{ver}, not the one in this folder) is already running, so that copy opened instead. / Another copy of the app (not the one in this folder) is already running, so that copy opened instead. / The app is already running but didn’t report which folder it’s from, so that copy opened instead. + To use the one in this folder, quit the running copy first, then open this one again. | 2026-10-29 加。系统对话框（`_info_dialog`，按钮「知道了 / OK」），照旧打开已有实例，只是说清楚。第三句给加 X-TLT-Install 之前的版本（0.19.0 和更早）：它没说，就照实写没说，不猜它是旧版还是同一份。窗口模式带了 `--url` 时和「这次给的直播间地址没有自动开始」并进同一个框，中间空一行 |

### B. 顶栏

| # | 位置 | 中文 | English | 宽度 / 备注 |
|---|---|---|---|---|
| 11 | index.html:38 | 等待连接… | Starting… | 57 → 55 |
| 12 | app.js:195 idle | 待机 | Ready | 24 → 38 |
| 13 | app.js:195 connecting | 连接中… | Connecting… | |
| 14 | app.js:195 live | 直播中 | Live | |
| 15 | app.js:195 ended、viewer.js STREAM_TEXT.ended | 直播已结束 | Stream ended | 60 → 85 |
| 16 | app.js:195 error | 出错了 | Error | |
| 17 | app.js:195 offline | 与本地服务断开，重连中… | Reconnecting… | 141 → 91。完整说明放在横幅里（见 #75） |
| 18 | app.js:878 | 直播中 · @x / 连接中… · @x | Live · @x / Connecting… · @x | 胶囊整体 170 → 159 / 179 → 211 |
| 19 | app.js:2240 | 报警开 | Alerts on | 52 → 74（含内边距），见 §4 R6 |
| 20 | app.js updateActiveBrandTag | {name}，悬停提示「品牌」 | {name}, title “Brand” | 2026-12-16 起只写名字（以前「品牌 · {name}」143 → 154） |
| 21 | index.html:55–62 | 字幕译成（标签 / aria）；title 见 §1 | Captions in | 2026-10-20 由「目标语言 / Translate to」改名。直播中 ≤1080px 时隐藏，首页一直露出；52 → 68（G10 实测，旧的 Translate to 是 74） |
| 21a | index.html #target-hint、app.js showTargetHint | 正文同 #21 的 title（同一对，不新增句子）；按钮字是那种语言的自称（中文 / English，translate="no"） | 正文同 #21 的 title；按钮字同左 | 2026-10-29 加。英文界面选了中文（简体或繁体）、中文界面选了 English 时，下拉下面弹一次（每页一次，8 秒后自己收起，指针或焦点进去就不再按时收）。按钮在待机、连接中、直播中都给（用户 10-29 定：直播中设置分组藏着，这是那时唯一的入口；切换只让页面重载一次，不停监听），只有 `--ui-lang` 固定时不给。按钮不另写 aria-label：名字就是自称本身，读屏照按钮的 `lang` 念（aria-label 也会跟着 `lang` 被念成另一种语言的声音，英文页上还多一处中文），提示那句由 aria-describedby 接上。同首页的两段切换（#33a） |
| 22 | index.html:68–70 | 字幕字号（title / aria） | Caption size | |
| 23 | index.html:76 | 清空字幕 | **Clear** | 76 → 56。“Clear Captions” 要 114，放不下，见 §4 |
| 24 | index.html:76 title | 清空历史字幕 | Clear caption history | |
| 24a | app.js confirmTwice（#clear-btn、#clear-comments） | 再点确认 | **Clear?** | 两段式确认的武装态，6 秒内再点才清，到点复原（专家审查 V3，做法和时长同 #49 的「再点一次清除」、#120 的一键更新）。按钮复原后的字是「清空字幕 / Clear」「清空弹幕 / Clear Comments」。**英文为什么不照 #49 写 Click Again to Clear**：顶栏只给这颗按钮留了 Clear（57px）的宽度。2026-10-23 在 G10 的直播场景里把按钮换成各候选再量品牌标签（无头 Chrome，场景照 G10 原样）：Click Again to Clear 145px，1000px 的 live-full / live-float / 两个 -extra 剩 65 / 53 / 48 / 48px，1101px 四个也全低于 120；Confirm 74px，live-float-extra@1000 剩 96.5px，低于 100 的下限；**Clear? 64px，最窄的 live-float-extra@1000 还有 106.5px**（平时 Clear 是 113.5），1101、1199px 两档都不低于 120。Clear? 以动词开头，问号就是「再点一下」的意思，弹幕栏那颗也用同一句（同一句中文只许一种英文）。**中文写「再点确认」**（用户 2026-10-23 定，替换起初的「再点一次清空」）：四个字 76px，和平时的「清空字幕」一样宽，武装时顶栏不动。起初那句 102px，武装那 6 秒在三个场景里截状态胶囊：live-float-zh-quiet-extra@1101 约 4.5px（平时不截，G10 断言的是平时），满编的 live-float-zh@1000 和它的 -extra 从平时的约 2.5 / 13px 加到约 12.7 / 22px。换成「再点确认」后真点一下两颗按钮再量（无头 Chrome，G10 的直播场景原样、浮层照场景点开）：中文各档品牌标签和平时一样宽（报警关着的 142px，满编 160 / 143px），G10 断言状态胶囊的那些场景武装时都不截；满编两档武装时仍截约 2.5 / 13px，和平时一样多（§4.2 记的 −4px 那一档，G10 不断言）。英文不跟着改成 Confirm：74px 过不了 live-float-extra@1000 的下限（见上）；真点下去 Clear? 在那一档剩 106.5px。G10 没有武装态的场景，这些数是另量的。**闪购浮层的「开始」不借这一句**：它点第一下以后写「再点一次开始 / Click Again to Start」（#167，用户 10-27 定），「再点确认」仍只对应 Clear?，`tests/i18n_rules.py` 的 `SAME_ZH_DIFFERENT_EN` 不为它开例外 |
| 25 | live-ui.js:13 †index.html:85 | 手机同看 | Phone Viewing | 宽窗口才露出文字（见 §4 R2） |
| 26 | live-ui.js:15 | 手机同看 · 已打开 | Phone Viewing · On | |
| 27 | live-ui.js:16 | 手机同看 · {n} 人 | Phone Viewing · {n} | aria-label 写 “Phone Viewing, {n} watching” |
| 28 | index.html:82 title | 打开/收起手机同看面板 | Show or hide Phone Viewing | |
| 29 | index.html:158 | 换主播 | **Switch Streamer** | 63 → 126（不加省略号） |
| 30 | index.html:157 title | 不停止监听，直接换成另一个主播 | Switch to another streamer without stopping | |
| 31 | index.html:196 | 停止 | Stop | 50 → 55 |
| 32 | index.html:196 title | 停止当前直播间 | Stop monitoring this stream | |

### C. 开始页

| # | 位置 | 中文 | English | 宽度 / 备注 |
|---|---|---|---|---|
| 33 | index.html:298 | 输入 TikTok 直播间地址或 @用户名 | Enter a TikTok Live Link or @username | 232 → 约 330（按字符数估算，未实测），在 600 宽的容器里仍是一行。2026-10-15 并进了原 #34；ⓘ（#35 的按钮）挪到标题右边，同在 `.sp-title` 里居中，不放进 `<h2>`（否则读屏会把「输入说明」念进标题） |
| 33a | index.html #lang-quick | 中文 / English（两颗按钮的字，语言自称）；组名（aria-label）界面语言 | 中文 / English；组名 App Language | 2026-10-29 加（用户：中文用户困在英文界面里认不出设置里的 App Language）。叠在标题区右上角，和图标同一行，不挤动居中的标题：英文标题约 330px，600 宽的一列里两边各只剩约 100px，并排放不下。按钮字是数据（`lang` 各自的语言、translate="no"），不另写 aria-label，读屏用按钮自己的 `lang` 念。只切中文、英文，「跟随系统」只在设置那一行选；按下的是此刻的界面语言，点它什么都不发。G10 的 home-* 场景量它不压图标、不压标题、不出窗口 |
| 34 | （已删）标题下面的说明行 | — | — | 2026-10-15 并进 #33；原来是「粘贴直播间链接，或只输入主播用户名（如 @somebody）」 |
| 35 | index.html:255 title | 输入说明 | About links | |
| 36 | index.html:268 | https://www.tiktok.com/@主播用户名/live | https://www.tiktok.com/@username/live | 占位文字 |
| 37 | index.html:269 | 开始翻译 | **Start** | 96 → 78（含内边距） |
| 38 | index.html:274 | 也可以直接粘贴 .flv / .m3u8 流地址。 | You can also paste a .flv or .m3u8 stream URL. | |
| 39 | index.html:275 | 个别直播间 TikTok 不把流地址给程序。这时把直播间链接和浏览器里的 .flv 地址一起粘进来（中间空格隔开）：前者管弹幕和词表，后者作音频源。 | For some live streams, TikTok doesn’t provide a stream URL to the app. In that case, paste the live link and the .flv URL from your browser together, separated by a space. The link is used for comments and glossaries, and the .flv URL for audio. | 第八条，只写观察和能做的事 |
| 40 | index.html #input-help | 识别模型在第一次点「开始翻译」时下载，字幕要等它下完。还没下载时，输入框下面会出现「现在下载」，开播前点它先下好。 | The speech model downloads the first time you click Start, and captions wait until it finishes. Until it’s downloaded, Download Now appears below the input field. Click it before you go live. | 2026-10-29 改：以前只说「首次识别需下载」，新装机第一次开播时才下 3.1 GB，直播已经开始了。同一天第二次改：首页输入框下面也有了一颗「现在下载」（#40a），这里改指那一颗 |
| 40a | index.html #asr-model-hint、app.js renderAsrHint | 语音模型还没下载（约 3.1 GB）/ 语音模型还没下载（约 484 MB）/ 语音模型还没下载　[现在下载] | The speech model isn’t downloaded yet (about 3.1 GB) / The speech model isn’t downloaded yet (about 484 MB) / The speech model isn’t downloaded yet　[Download Now] | 2026-10-29 加（launch-2 A）：自检那一行只有提醒时折叠，新装机开播前看不到「现在下载」。只在自检「语音识别」一行带 download_asr_model 时出现，下好后自己消失；连接中、直播中整个开始面板藏着。下载中这句不变（确实还没下完），按钮变成灰的 **Downloading…**。大小的写法同自检那一行（about 3.1 GB，不知道多大就不写括号）。白卡片、普通灰底按钮，不用蓝色实心（首屏的蓝只给 Start），不用橙色 |
| 41 | index.html:280 | 主播语言 | Spoken language | 52 → 104 |
| 42 | index.html:285–299 | 西班牙语 + 英语（默认）/ 西班牙语（只有西语）/ 自动检测 / 英语 / 日语 / 韩语 / 葡萄牙语 / 法语 / 德语 / 俄语 / 阿拉伯语 / 泰语 / 越南语 / 印尼语 / 中文 | Spanish + English (default) / Spanish Only / Detect Automatically / English / Japanese / Korean / Portuguese / French / German / Russian / Arabic / Thai / Vietnamese / Indonesian / Chinese | 这是界面文字，要翻。换主播面板 #switch-source-echo 会回显选中项的文字，自然跟着变 |
| 43 | index.html:303 †184 | 本场品牌 | Brand | 52 → 36 |
| 44 | index.html:311 †186、brand.js:98 | 不限（默认） | Any (default) | 三处都要改 |
| 45 | index.html:310 †185 title | 整场只卖这个牌子时选它：加载该品牌的商品词表。混卖别家货时选「不限」。 | If this stream sells only one brand, choose it to load that brand’s product glossary. For mixed brands, choose Any. | |
| 46 | index.html:315 | 打开词表文件夹（aria）/ 打开 brands 文件夹，把品牌词表文件放进去（title） | Open Brands Folder / Open the brands folder to add brand glossary files | |
| 47 | index.html:326–328 | 整场只卖一个牌子时，放入它的商品词表可提高商品名翻译准确率。[打开 brands 文件夹] · 放好后点一下下拉即可，无需重启 | If a stream sells only one brand, add that brand’s product glossary to translate product names more accurately. [Open Brands Folder] · Then click the menu. No restart needed. | |
| 48 | index.html:336 †180 | 最近的直播间 | Recent Streams | |
| 49 | index.html:337、app.js:1634/1641 | 清除记录 / 再点一次清除 | Clear History / Click Again to Clear | |
| 50 | app.js:1599 | 点击开始翻译 @x | Start with @x | chip 的 title |
| 51 | index.html:346 | 设置 | Settings | |
| 52 | index.html:495 | 上一场字幕 | Previous Session | |

### D. 「记录与系统」里的行（原来叫设置分组）

| # | 位置 | 中文 | English | 宽度 / 备注 |
|---|---|---|---|---|
| 53 | index.html:363 / 364 | 启动自检 / 自检中… | Startup Check / Checking… | 56 → 93 |
| 54 | settings-rows.js:17–19 | {n} 项功能未生效 / 通过 · {n} 项提醒 / 全部通过 | {n} features aren’t working / Passed · {n} warnings / All passed | 复数写法见 §2.3；全部通过 2026-10-15 起不带「· {n} 项」（检查项的总数每个版本都在变，对中控没有信息量），失败和提醒照旧 |
| 55 | selfcheck.py:597–607 | 音频组件 ffmpeg / 人声降噪 / 语音识别 / 翻译引擎 / 违禁词表 / 领域词表 / 审计日志 / 直播流解析 / 浏览器登录态 / 观众弹幕 / 磁盘空间 | Audio (ffmpeg) / Noise Reduction / Speech Recognition / Translation Engine / Banned-Term List / Glossary / Audit Log / Stream Lookup / Browser Login / Comments / Storage | 最宽 120px，见 §4 R5。pipeline.py:1513 用中文名做匹配的地方要改成按 id |
| 56 | selfcheck 常见 detail | 实测可用（内置）/ 降噪模型加载失败 / 重启程序后再试 / 已缓存 / 可写入 logs/ / {n} 条 / 剩余 {n} GB | Working (built-in) / Couldn’t load the noise reduction model / Restart the app and try again. / cached / Can write to logs/ / {n} terms / {n} GB available | 截图 3 里那一组 |
| 57 | index.html:384 | 翻译引擎 | Translation Engine | 56 → 119 |
| 58 | index.html:391–398 | 自动（优先本地，没有就用 Google）/ 本地 Hy-MT2 1.8B / 本地 Hy-MT2 7B（更准，更吃内存）/ DeepL API / Claude API / OpenAI 兼容 API / Google 免费接口 / 不翻译，只显示原文 | Automatic (local first, otherwise Google) / Local Hy-MT2 1.8B / Local Hy-MT2 7B (more accurate, uses more memory) / DeepL API / Claude API / OpenAI-Compatible API / Google (free) / Don’t Translate (show original) | |
| 59 | app.js:2539 NOTES | auto / hymt2 / hymt2-7b / deepl / claude / openai / google / none 的说明 | auto: Uses a local model when one is available. When it is not (not installed, not running, or not downloaded yet), caption text is sent to Google. · hymt2: Local model, free. Translation runs on this computer. Good enough for most computers. · hymt2-7b: Local model with more accurate terms. It shares memory with speech recognition and can slow alerts. · deepl: Captions are sent to DeepL. Free usage is what’s shown here; your DeepL plan sets the billing cycle and renewal. · claude: Captions are sent to Anthropic and billed by usage. · openai: Captions are sent to this API’s provider and billed by usage. · google: Captions are sent to Google. Google caps how many requests one IP address can make. · none: Shows the original text without translating. | †index.html:405 也有一份 auto 的说明 |
| 60 | index.html:401、app.js:2606 | 粘贴 API 密钥 / 已填 {tail}（留空则沿用） | Paste API key / Key ending in {tail} saved (leave blank to keep) | 占位文字 |
| 60a | index.html #engine-workspace、app.js syncEngineRow | 工作区 ID（选填，wrkspc_ 开头）；悬停说明「只有建密钥时没选工作区的才要填……」 | Workspace ID (optional, starts with wrkspc_); tooltip “Only needed for an API key that isn’t scoped to a workspace. …” | 占位文字，只在选 Claude 时显示（2026-10-29）。不像 `wrkspc_…` 的不发，提示 “A workspace ID starts with wrkspc_ …”（app.js 和 pipeline.py set_engine 同一句）；这把 400 的横幅和自检那一行见术语表「工作区」 |
| 61 | index.html:402、app.js:2620/2626 | 保存 / 切换中… | Save / Switching… | |
| 62 | settings-rows.js:30/34/37 | 不翻译 / · 免费额度已用 {pct}%（按近期速度约剩 {h} 小时）/ 已回退 · / 等模型 · | No translation / · {pct}% of free quota used (~{h} hr left) / Fallback · / Waiting for model · | 用短写法，见 §4 R11；「等模型 ·」「Waiting for model ·」见 §1 上面那一行（在等模型时代替「已回退 ·」） |
| 63 | index.html:422 | 违禁词报警 | Banned-Term Alerts | 70 → 130 |
| 64 | settings-rows.js:48/49 | 开启 / 关闭 · 词表 {n} 条 / 词表为空 · 检查中… | On / Off · {n} terms / List empty · Checking… | 99 → 86 |
| 65 | index.html:430 | 命中时弹出报警 | Show alert on match | 开关标签，Sentence case |
| 66 | settings-rows.js:51/53/54 | 三种说明 | On: Listens to what the streamer says and alerts on a match right away. Translation speed doesn’t affect alerts. · Off: No alerts during the stream. Matches are still written to the audit log. Turn this on to get alerts. · Empty: The banned-term list is empty, so no alerts will be raised. | |
| 67 | index.html:437 | 编辑项目文件夹里的 banned_terms.txt，一行一个词或短语，保存后点「停止」再「开始翻译」即可生效。精确命中会在窗口顶部显示红色提示，其他命中在违禁词报警面板里。 | Edit banned_terms.txt in the app folder, one word or phrase per line. Save, then click Stop and Start to apply. Exact matches show a red line at the top of the window. Other matches appear in the Banned-Term Alerts panel. | 2026-10-26 以前中文写「红色警报」（专家审查 V5，见 §1.3「报警」）；2026-12-16 新界面改成这两句（精确命中在状态行，其他在停靠栏的违禁词报警那一格） |
| 68 | index.html:455 | 磁盘空间 | Storage | 56 → 52 |
| 69 | app.js:1667 | 剩余 {free} · 本机模型与日志 {total} | {free} available · Models and logs {total} | 238 → 约 250 |
| 70 | app.js:1676、index.html:462 | 正在用 / 本程序 / 非本程序 + 说明 | In use / This app / Not this app · Items marked In use can’t be deleted. Models marked This app download again when needed. Items marked Not this app may be used by other tools, so check before deleting. | 标签和说明里的用词必须逐字一致。「自动重下」只说模型（中文「标『本程序』的模型删了……」、英文 Models marked）：审计日志和识别音频片段也标「本程序」，删了就没了，各自的说明写着 |
| 71 | index.html:463、app.js:1719/1740/1738 | 删除所选 / 删除所选（{n} 项，{size}）/ 删除中… / 确定删除以下内容？删了就没有了。 | Delete Selected / Delete {n} Items ({size}) / Deleting… / Delete these items? This can’t be undone. | |
| 144 | diskspace.py inventory（kind=evidence） | 识别音频片段（{n} 段，不含本场）/ 被标记、命中违禁词、点过重译的段和少量对照段的直播混音，只存在这台电脑上，超过 {mb} MB 或 {d} 天从最旧的删起。删了不影响程序 | Recognition audio clips ({n} clips, not including this session) / Mixed stream audio from flagged segments, banned-term matches, retranslated captions and a few comparison segments. It stays on this computer, and the oldest clips are removed past {mb} MB or {d} days. Deleting them doesn’t affect the app. | 「磁盘空间」列表里的一行，和两行审计日志一样是界面句子（app.js 按 kind 不给它标 translate="no"）。单数写 1 clip。上限的两个数取当前设置（默认 1024 MB、14 天）。只写存了什么、在哪、什么时候删，不写为什么会被标记 |

### E. 换主播浮层

| # | 位置 | 中文 | English | 宽度 / 备注 |
|---|---|---|---|---|
| 72 | index.html:166 | 换主播 | Switch Streamer | 标题 |
| 73 | app.js:2129 | 当前 @x，确认前不会中断 / 确认前不会中断当前监听 | Now monitoring @x. Nothing changes until you confirm. / Monitoring continues until you confirm. | 12px 字号，会折成两行，可以接受 |
| 74 | index.html:174 | 新主播的直播间地址或 @用户名 | New streamer’s live link or @username | 199 → 245 |
| 75 | switch.js:94–103 | 确认换主播 / 换到 @B / 再点一次：改听 @B（停止监听 @A）/ 正在监听的就是 @A | Switch Streamer / Switch to @B / **Click Again to Switch to @B** / Already Monitoring @A | 武装态去掉括号那半句（@A 已经写在上面的副标题里）：415 → 283px。中文版这里本身就会溢出，见 §4 R3 |
| 76 | app.js:2100/2103 | @x（当前）/ 填入 @x，再点一次确认才会换 | @x (current) / Select @x. You’ll still need to confirm. | 换主播浮层里最近直播间 chip 的 title。2026-10-26 以前中文写「填入并武装改听 @x（还要再点一次确认才会真的换）」（专家审查 V5）：「武装」是代码里两段式确认的叫法，不是给中控看的词 |
| 77 | index.html:190 | 沿用：主播语言 {x} | Keeps spoken language: {x} | |
| 78 | app.js:2035 †index.html:193 | 切换期间两个主播都没有字幕，直到 @B / 新主播出现第一句。 | No captions from either streamer until @B starts speaking. / …until the new streamer starts speaking. | |
| 79 | app.js:424/2168 | 认不出这个输入：请粘贴直播间链接，或输入主播的英文用户名（到主播主页复制 @ 后面的部分，中文昵称不行）。 | This isn’t a live link or username. Paste the live link, or enter the streamer’s username, which is the part after @ on their profile. Display names won’t work. | 开始面板里写在输入框下面（#room-input-error，输入框标 aria-invalid）。2026-10-23 以前走状态横幅、胶囊同时变红「Error」，专家审查 U9 改成就地提示。换主播浮层里写在 .switch-error |
| 80 | app.js:2172 | 与本地服务断开，正在重连——稍候再试。 | Lost connection to the local service. Reconnecting… Try again in a moment. | |

### F. 手机同看浮层

| # | 位置 | 中文 | English | 宽度 / 备注 |
|---|---|---|---|---|
| 81 | index.html:100 | 手机同看 | Phone Viewing | 标题，56 → 104 |
| 82 | index.html:103 | 手机连不上时 | If a phone can’t connect | ⓘ 按钮的 title |
| 83 | app.js:1831 †index.html:108 | 开着 / 关着 | On / Off | |
| 84 | index.html:111 | 收起面板 | Close panel (sharing stays on) | aria-label 写 Close |
| 85 | app.js:1844 †index.html:117、viewer.py:406 | 打开后，连着同一个 Wi-Fi 的手机可以扫码看字幕和报警，只能看，不能操作本程序。 | When this is on, phones on the same Wi-Fi can scan to view captions and alerts. They can only view, not control the app. | |
| 86 | index.html:119 | 开始同看 | Start Sharing | |
| 87 | app.js:1866、viewer.py:408 | 手机连同一个 Wi-Fi，扫下面的二维码，或直接打开：{url} | On a phone connected to the same Wi-Fi, scan the QR code or open: {url} | 2026-12-17（设计 R1 后第 10 条）开头的「已打开。」「On.」去掉：状态字已经写着开着。viewer.py 的 NOTE_OPEN 只在桌面同看面板里显示（二维码没能生成时 `#share-note` 写后端这整段；手机页 viewer.js 不读 note），所以和 app.js 那句一起改 |
| 88 | index.html:127–131 | 复制链接 / 换一个链接 / 停止同看 | Copy Link / New Link / Stop Sharing | 79 + 74 放一行，Stop Sharing 另起一行，和中文排法一样 |
| 89 | app.js:1869、viewer.py:409 | 当前 {n} 人在看，最多 {m} 人。 | {n} watching (limit {m}) | 152 → 约 120 |
| 90 | app.js:1868、viewer.py:410 | 这个链接里带着一把钥匙，当密码看待；发给谁，谁就能看到字幕和报警。 | This link contains an access key. Treat it like a password. Anyone who has it can see captions and alerts. | |
| 91 | app.js:1902、viewer.py:421 | 第一次打开时，系统可能弹出…请选允许。 | The first time you turn this on, macOS may ask to allow incoming network connections, or Windows Firewall may ask for access. Choose Allow. | |
| 92 | app.js:1891、viewer.py:420 | 本机地址已从 {old} 变为 {new}，之前发出去的链接需要重新扫码 | This computer’s address changed from {old} to {new}. Phones need to scan the new QR code. | |
| 93 | viewer.py:417 | 端口 {ports} 都没能打开监听，系统返回：{err}。已保持关闭。可以关掉占用这些端口的程序后再打开一次。 | Couldn’t open a port for Phone Viewing (tried {ports}). Details: {err}. Phone Viewing is still off. Quit apps that use those ports, then try again. | `{err}` 可能是系统给的任意语言，放在 Details 后面。`{ports}` 可能只有一个（8766）也可能是一段（8766–8770），所以写成 tried {ports}，不写 ports {ports} |
| 93a | viewer.py NOTE_NO_IP | 已打开，但没读到本机的局域网地址（只读到回环地址），所以没出二维码。程序每分钟重读一次地址：把这台电脑连上手机所在的 Wi-Fi，读到地址后二维码就会出来；想马上重读，点「停止同看」再点「开始同看」。 | On, but the app couldn’t find this computer’s local network address (only the loopback address), so there’s no QR code. The app checks the address again every minute. Connect this computer to the phones’ Wi-Fi, and the QR code appears once the address is found. To check right away, click Stop Sharing, then Start Sharing. | 2026-10-26（专家审查 V5）以前叫中控在手机上手工输入 `http://<本机地址>:{port}/#k=<没显示的钥匙>`：这时载荷里没有口令、页面上也没有地方显示它，照着做做不成。「每分钟」是同看开着时重读地址的间隔（`IP_REFRESH_SEC`，`tests/test_ui_wording.py` 钉着两边一致）；只写看到了什么和能做的事，不猜为什么读不到 |

### G. 直播中的字幕区和弹幕列

| # | 位置 | 中文 | English | 宽度 / 备注 |
|---|---|---|---|---|
| 94 | live-ui.js:30 †index.html:489 | 正在连接 @x… / 正在连接… | Connecting to @x… / Connecting… | 161 → 194 |
| 94a | live-ui.js connectHint / modelDownloadText（字幕区中间的卡片） | 正在下载识别模型… {n}% / 正在下载识别模型… 已下载 {n} MB / 正在下载识别模型… | Downloading speech model… {n}% / Downloading speech model… {n} MB so far / Downloading speech model… | 2026-10-23（专家审查 U7）：首次下载识别模型时，status 带结构化的 progress（kind 为 model_download）才写这一句，不带时照旧是 #94；不看 status 的 detail，所以卡片不重复顶部横幅那整句（横幅里还有模型名、MB 和「仅首次需要」）。没有百分比（模型大小未知，后端只给已下载的 MB）时写「正在下载识别模型… 已下载 {n} MB / Downloading speech model… {n} MB so far」，和横幅那句大小未知时的说法一致；MB 也没有时只写前半句。百分号紧贴数字，数字和 MB 之间留空格（§2.3） |
| 94b | live-ui.js connectHint（字幕区中间的卡片） | 等待第一句字幕… | Waiting for the first caption… | 2026-10-23（专家审查 U8）：直播中、这一场还没出过字幕时写，第一句一到就收起；和浮窗的占位（#137）同一对中英文。直播中点过清空字幕不算「还没出过」 |
| 95 | index.html:501 | 观众弹幕 | Comments | 52 → 70（13px/600）。不用 “Viewer Comments”（119）。2026-10-15 起标题后面不再有条数（列表封顶 100 条，数字一直停在 100） |
| 96 | app.js:1336–1358 | 评论流已连接 / 正在连接评论流… / 评论流断开，重连中… / 未连接 | Connected / Connecting… / Disconnected. Reconnecting… / Not connected | 放在 Comments 标题旁边，上下文已经够了。2026-10-15 起「评论流已连接 / Connected」不再画在标题旁边：`#comment-source` 整个收起，这句话写进 Comments 标题的 title；其余状态照旧 |
| 97 | app.js:1338/1358 | 已连接，等待观众发评论… / 开播后自动连接评论流 | Connected. Waiting for comments… / Comments connect when the stream starts. | 空状态文字 |
| 98 | index.html:504/505 | 收起 / 清空弹幕（title：清空历史弹幕） | Hide / Clear Comments（title：Clear comment history） | 收起的 title 写 “Hide comments to widen captions”。清空弹幕 2026-10-23 前英文只写 Clear、没有 title（专家审查 V3），见 §1.3 |
| 99 | index.html:514 | 弹幕（悬浮入口）/ 展开观众弹幕 | Comments / Show comments | 2026-10-15 起入口上不带条数；未读红点（`#comment-fab-guard`）照旧 |
| 100 | index.html:521 | 回到最新 | Jump to Latest | |
| 101 | app.js:1016/1017/1109 | 重译 / 重译中… / 重译失败 / 用更强的模型重新翻译这一条 | Retranslate / Retranslating… / Couldn’t retranslate / Retranslate with the stronger model | 悬停时才出现的按钮，68+16px |
| 101a | app.js receiveCommentRedo（那条弹幕下面的 .redo-note.done，「弹幕留意」抽屉里那一行也有）；comment_redo.py note_done | 已重译 / 重译结果和原来一样 | Retranslated / The retranslation is the same as before. | 2026-10-26（用户要的）：弹幕重译成了，在那条弹幕下面停几秒。「已重译」和手机重译按钮同一句（G3）；标点见 §2.2「短状态语和整句同在一处」。成了不是提醒，样子是次要文字、没有提醒底色（style.css .redo-note.done）；没重译成的照旧用提醒底色 |
| 102 | app.js:1138/1146 | 翻译中… / 翻译失败 / 翻译已跳过（积压） | Translating… / Translation failed / Skipped (backlog) | |
| 103 | session-divider.js:27 | ── 14:01:29 以下为 @x ── / 以下为新的一场 | ── 14:01:29 Now monitoring @x ── / New session | |
| 104 | index.html:225/227、app.js:1222、live-ui.js:62 | 疑似违禁词 / 清空报警 / 上一场 / 精确·变体·疑似 | Possible Banned Terms / Clear Alerts / Previous / Exact · Variant · Similar | 2026-10-26 以前按钮写「清空警报」、exact 档写「命中」（专家审查 V5，见 §1.3） |
| 105a | live-ui.js captionStateChip / liveBarChip，app.js paintLiveState | （大字幕下面的角标，与历史卡片同一句）翻译失败 / 未翻译（接口拒答） / 未翻译（结果不像译文） / 翻译已跳过（积压） | Translation failed / Not translated (API refusal) / Not translated (the result didn’t look like a translation) / Skipped (backlog) | 2026-10-15 起大字幕也画角标，字取自同一个函数，卡片和大字幕不会分叉。只写看到的结局，不写原因（第八条）。还在等译文（翻译中…）的不画角标：每句都要走几秒，会闪 |
| 105b | live-ui.js captionAgeText，app.js paintLiveLag | 约 {n} 秒前 / 约 {n} 分钟前（悬停：从这一句的声音结束算起，超过 15 秒才显示） | About {n} sec ago / About {n} min ago（hover: Counted from when the audio for this line ended. Shown after 15 sec） | 按 ts − e2e_ms（这一段音频结束的时刻）算，每秒涨一次。**超过 15 秒才出现**：健康的直播里一句上屏时是 2～3 秒，下一句 8～10 秒后来，换句前最老 12 秒上下（2026-10-13～15 的 3216 次换句：p50 10.4、p99 13.0 秒），所以平时这一行不在，它出现就是这一句停得比平常久（主播停了，或者积压了——只写数字，不猜是哪一种）。不到 15 秒、负数、缺 e2e_ms、超过 6 小时不写。不从最早一个词算：那样上屏就是 10 秒上下、一直在 10～18 秒之间转圈，中控没有基线。数字和单位不变形，不用分单复数 |
| 105 | app.js updateAlert | 译文失败（{why}）——请看下面的原话 | Couldn’t translate ({why}). See the original below. | 报警译到本场的目标语言，不一定是中文，中文也只说「译文」。2026-12-16 新界面里主窗口的报警译文在上、原文在下，改成「下面 / below」（设计 C1、C2）；没有原因时英文写 “Couldn’t translate. See the original below.” |
| 105c | viewer.js updateAlert / applyCaptionState | 译文失败（{why}）——请看下面的原话 | Couldn’t translate ({why}). See the original below. | 2026-12-17 手机同看页换新界面：译文在上、原文在下，跟主窗口（#105）一起改成「下面 / below」（设计 C1、C2）；没有原因时英文写 “Couldn’t translate. See the original below.”。手机报警的「译文正在补…」写 Translating…，不提具体语言 |
| 134 | live-ui.js jumpLatestCaptionsText / jumpLatestCommentsText | 回到最新 · {n} 条新字幕 / 回到最新 · {n} 条新弹幕（没有新的就只写「回到最新」） | Jump to Latest · {n} new captions / Jump to Latest · {n} new comments (nothing new: Jump to Latest) | 按钮名 Title Case，条数用 ` · ` 接在后面、小写（同 Passed · 1 warning）；字幕叫 captions，弹幕叫 comments（§1.3）。弹幕栏有自己的一颗，字幕区那颗不数弹幕 |
| 145 | live-ui.js captionAsrChip，app.js renderCaption / paintLiveAsr（卡片 .meta 行、#live-asr） | 语音识别不确定，建议查看原文（悬停：识别出的字数和有声时长对不上。/ 识别置信度偏低。/ 这一段没有拿到识别置信度。/ 识别出的文字有重复。/ 这一段的识别被标记为不确定。+ 原文和译文都照识别结果显示，没有删改。） | Recognition unclear · check the original（hover: The word count didn’t match how long there was sound. / Recognition confidence was low. / No recognition confidence was reported for this segment. / The recognized text repeats. / This segment’s recognition was marked unclear. + The original and translation are shown as recognized, with nothing removed.） | **默认关**（settings.json 的 asr_uncertain_chip）。胶囊 sentence case、不加句号，分隔用 ` · `，后半是祈使句、不写 please（§0、§2.2）。图标是线性三角 #i-warn，不用 ⚠️（桌面界面禁 emoji）。悬停说明按命中的规则逐句写观察，每句都是整句（nan_lp 是没拿到置信度，不写成「偏低」），最后接同一句「照原样显示」；认不出的规则代码用笼统那一句。「有声时长」不写成「说话时长」：切段器量的是能量，背景音乐也算（第八条）。手机页、浮窗、报警面板都不显示 |
| 146 | live-ui.js coverageChip，app.js paintLiveCoverage（#live-cov） | 近 {m} 分钟收到 {p}%（悬停：近 {m} 分钟里实际收到的直播音频占比；本场已中断 {n} 次） | Last {m} min: {p}% received（悬停：Share of stream audio received in the last {m} min. 1 interruption / {n} interruptions this session.） | 2026-10-19：底部大字幕元信息行的角标，只在跨轮覆盖率偏低（#121d 挂着的同一个条件）时出现；数字随 stats 来（coverage_pct、coverage_window_min、coverage_low、breaks），字在页面上成对写。手机页、浮窗不画 |
| 135 | app.js forgetOnServer | 与本地服务断开，只清空了本页——重新连上后这些字幕会回来。（弹幕同） | Lost connection to the local service. Only this page was cleared, and the captions come back once it reconnects. (comments: same) | 点「清空」时服务端收不到的说明，显示在页脚版本号那一行；第八条：只写观察到的（连接断了）和结果，不猜原因 |

### H. 常见的提示条和横幅

| # | 位置 | 中文 | English |
|---|---|---|---|
| 106 | pipeline.py:1456 | 自检：{name} 未生效——{fix} | Startup Check: {name} isn’t working. {fix} ——截图 8：“Startup Check: Noise Reduction isn’t working. Restart the app and try again.”（13px/600 下约 450px，1000 宽的窗口里一行放得下） |
| 107 | pipeline.py:968 | ⚠️ 识别开始落后（积压 {n} 秒），报警会相应延迟 | ⚠️ Speech recognition is falling behind ({n} sec backlog). Alerts will be delayed. |
| 108 | pipeline.py:961/965 | 🔴 检测已降级：识别落后 {n} 秒；… | 🔴 Detection degraded: recognition is {n} sec behind. {k} audio segments older than {m} sec were dropped and weren’t checked for banned terms. |
| 109 | pipeline.py:970 | ✅ 识别已追上，检测恢复正常 | ✅ Speech recognition caught up. Detection is back to normal. |
| 110 | pipeline.py:667/673/784/828 | 已收到指令，正在连接… / 正在切换到 @B：先停止 @A 的监听… / 正在停止… | Connecting… / Switching to @B: stopping @A, then connecting… / Stopping… | 2026-10-15 起停止完成后不再发「已停止。输入直播间地址可重新开始。」（Stopped. Enter a live link to start again.）：状态是空 detail，横幅收起 |
| 111 | pipeline.py:2241/2356/2357 | 正在解析直播流地址… | Getting the stream URL… | 2026-10-15 起收到首帧音频后不再发「已连接直播间，开始实时识别（人声降噪已开启）」（Connected. Transcribing live (noise reduction on).）：状态是空 detail，横幅收起，状态胶囊的「直播中」已经说了。演示模式那句「演示模式：内置台词模拟直播字幕（未连接真实直播）」照旧显示，它要提醒这不是真的 |
| 112 | pipeline.py:2131/2219 | 上一场字幕在下方。 | The previous session’s captions are below. | 2026-10-15 由「直播已结束。可以往下翻看这一场的字幕，或在上方输入新的直播间地址。」缩短；「直播已结束」胶囊已经说了，输入框本来就在上面。「上一场」按 §1.2 写 previous session，跟标题 #52 一致 |
| 113 | pipeline.py browser_only_message | 4003110 整段 | TikTok didn’t provide a stream URL for this live stream (code 4003110). Retried {n} times. TikTok doesn’t say why. Sometimes it works if you click Start again a little later. Sometimes it doesn’t work for the whole stream. {browser advice} To watch now, paste the live link and the .flv URL from your browser together, separated by a space. A .flv URL usually works for about two weeks. You can also open this live stream in your browser to check whether the streamer is live. |
| 114 | pipeline.py `_resolve_media` | TikTok 暂时没有把这个直播间的流地址给程序，{s} 秒后自动重试（第 {i}/{n} 次）…可以先在浏览器里打开这个直播间，看看主播是不是在播。[查流地址时没有读到 {browser} 里的 TikTok 登录，步骤见顶部那条提示。] | TikTok didn’t provide a stream URL for this live stream. Retrying in {s} sec (attempt {i} of {n})… Meanwhile, you can open this live stream in your browser to check whether the streamer is live. [The stream URL lookup couldn’t read the TikTok sign-in from {browser}. The steps are in the notice at the top.] |
| 114a | pipeline.py `_resolve_media` | 正在第 {i}/{n} 次查流地址（每次约 {s} 秒）… | Looking up the stream URL, attempt {i} of {n} (about {s} sec each)… |
| 115 | pipeline.py:2400 | 直播流多次中断且自动重连失败——可能直播已结束，或网络不稳。… | The stream was interrupted several times and couldn’t reconnect. Check that the stream is still live and your network is working, then click Start. |
| 116 | app.js startStream / connect（ws.onclose，断开超过 20 秒） | 与本地服务断开，正在重连——稍候再点「开始翻译」 / 超过 20 秒没有连上本地服务。如果程序已经关闭，请重新打开。Mac 双击「TikTok Live Translator.app」，Windows 双击「Start.bat」。 | Lost connection to the local service. Reconnecting… Click Start again in a moment. / No connection to the app’s local service for over 20 seconds. If the app has quit, reopen it. On Mac, double-click TikTok Live Translator.app. On Windows, double-click Start.bat. |
| 117 | app.js trackTranslateHealth | 连续多条字幕没有译出来，字幕先显示原文（语音识别不受影响）。一直这样的话，点「停止」后可以在「字幕 > 翻译引擎」里换一个引擎。 | The last several captions couldn’t be translated, so captions show the original text. Speech recognition isn’t affected. If this continues, you can choose another engine in Captions > Translation Engine after you click Stop. |
| 118 | pipeline.py:3826 | {engine} 返回 HTTP 429，程序暂停请求 {s} 秒后自动重试… | {engine} returned HTTP 429. Requests are paused for {s} sec, then retried automatically. Captions show the original text meanwhile. Banned-term alerts aren’t affected. |
| 119 | pipeline.py:1946 | {t} 电脑休眠或挂起了约 {d}… | {t} This computer was asleep for about {d}. The app wasn’t running, so that part of the stream wasn’t monitored. During streams, keep the computer plugged in with the lid open. |
| 120 | app.js:530–538、516/524 | 发现新版本 / 一键更新 / 更新说明 / 前往下载新版本 / 再点一次确认更新：更新期间监听暂停，更新完自动恢复 / 更新中… | A new version is available / Update Now / Release Notes / Download New Version / Click Again to Update. Monitoring pauses and resumes afterward. / Updating… |
| 120a | app.js showUpdate | 有新版本 {v}，停止监听后在首页查看 | Version {v} is available. Check the home screen after you stop monitoring. | 2026-10-15 起直播中「有新版本」条不摆；中控在直播中点页脚版本号手动检查、找到新版本时，页脚写这一句作答（其余检查结果「已是最新版本」「检查更新失败」本来就在页脚）。自动检查到的不写，静默提示不写。{v} 沿用 #120 的写法，带 v 前缀；英文不重复 “Update”，因为直播中没有更新入口 |
| 120b | app.js showZipKeepNote（ZIP 安装的更新条，多出来的一行） | 更新时不要直接替换旧文件夹：先把旧文件夹里的 settings.json、banned_terms.txt、glossary.txt，logs/、transcripts/、comment_guard/local/、comment_guard/marked/，以及 profiles/、brands/ 里你自己的 .txt 文件复制到新文件夹。 + 链接「怎么更新」 | Don’t replace the old folder when you update. First copy settings.json, banned_terms.txt, glossary.txt, logs/, transcripts/, comment_guard/local/, comment_guard/marked/ and your own .txt files in profiles/ and brands/ from the old folder into the new one. + link **How to Update** | 2026-10-26 补进术语表（b4-banners，专家审查 I2）。文件名、文件夹名照抄不翻（§1.4）；清单和 README「更新（ZIP 安装）」一节是同一份。链接名 Title Case，指向 README 里那一节 |
| 121 | （已删）底部延迟统计行 | — | — | 2026-10-15 用户觉得是噪音，整行删掉。积压期间的落后和丢段走 health 提示，识别连续出错走 incident；单次识别出错、识别超时次数、积压追上之后的丢段总数只进审计和终端 |
| 121a | pipeline_stream.py `_no_audio_text` | 已 {d}没收到直播音频，这段时间没有经过检测。程序还在自动重试，可以在 TikTok 上看一眼直播是否还在进行。 / 这段时间里有收尾时晚到的音频：已 {d}没有实时收到直播音频，期间只有晚到的 {t}经过了检测。程序还在自动重试，可以在 TikTok 上看一眼直播是否还在进行。 | No stream audio for {d}. Nothing in that time was checked. The app keeps retrying. You can check on TikTok whether the stream is still live. / No stream audio in real time for {d}. Only {t} arrived in that time, late, and it was checked. The app keeps retrying. You can check on TikTok whether the stream is still live. | 2026-10-19：持续提示（incident `session:no_audio`），从本场第一次起 ffmpeg 起算、2 分钟出现、第一帧到了就撤；「本机连不上 www.tiktok.com」那条挂着时不出。{d} 用 `_duration_text`，按墙钟算（合盖多久就说多久）。不写为什么没有音频（第八条）；「重试」不写「重连」，等房间恢复在播时也成立。收尾时 ffmpeg 吐出来的音频（晚到的，送去识别、做了违禁词检测，但不算实时收到）在这段时间里有 1 秒以上时换第二句：不能说「这段时间没有经过检测」；{t} 也用 `_duration_text`。「实时」写 in real time，「晚到」写 late |
| 121b | pipeline_stream.py `_reconnect_text`（V2） | 直播流中断，{d} 秒后自动重连（本场第 {k} 次中断）… / 直播流中断，{d} 秒后用同一个流地址重连（本场第 {k} 次中断）… / 直播流中断，正在重新查流地址（本场第 {k} 次中断）… | The stream was interrupted. Reconnecting in {d} sec (interruption {k} this session)… / The stream was interrupted. Reconnecting to the same stream URL in {d} sec (interruption {k} this session)… / The stream was interrupted. Looking up the stream URL again (interruption {k} this session)… | 2026-10-19 重连规则 V2（`RECONNECT_V2`）的状态行，替换 #115 之前那句「（第 N/M 次）」——新规则下 N/M 不再对应「还剩几次就放弃」。V1（`TLT_RECONNECT_V2=0`）照旧是「直播流中断，{d} 秒后自动重连（第 {n}/{m} 次）…」 |
| 121c | pipeline_stream.py `_reconnect_text`（V2，到了上限） | 直播流中断，{d} 秒后用同一个流地址重连（本场第 {k} 次中断）。为少向 TikTok 发请求，程序每小时最多查 {n} 次流地址，{t}后再查。 / 同一个流地址拉不到数据。为少向 TikTok 发请求，程序每小时最多查 {n} 次流地址，{t}后再查；程序会一直重试。 | The stream was interrupted. Reconnecting to the same stream URL in {d} sec (interruption {k} this session). To keep requests to TikTok low, the app looks up the stream URL at most {n} times an hour. Next lookup in {t}. / The same stream URL isn’t returning data. To keep requests to TikTok low, the app looks up the stream URL at most {n} times an hour. Next lookup in {t}. The app keeps retrying. | 说的是程序自己的规矩（令牌桶，容量 + 每小时补的个数），不是 TikTok 的回应；不写为什么拉不到。{t} 用 `_duration_text`（不会出现「0 分钟」） |
| 121d | pipeline_stream.py `_coverage_text` | 近 {w}只收到 {p}% 的直播音频，缺的部分没有经过检测。本场已中断 {n} 次。 / 窗口里有晚到的音频：近 {w}只实时收到 {p}% 的直播音频，另有晚到的 {t}已检测，其余没有经过检测。本场已中断 {n} 次。 | one: Only {p}% of stream audio arrived in the last {w}. The missing audio wasn’t checked. 1 interruption this session. / other: … {n} interruptions this session. / with late audio: Only {p}% of stream audio arrived in real time in the last {w}. Another {t} arrived late and was checked. The rest wasn’t checked. 1 interruption / {n} interruptions this session. | 2026-10-19：持续提示，沿用 `session:audio_rate` 这个 id（以前每轮从零算的「过去 1 分钟只收到 {s} 秒直播音频…」删了，同一件事界面上只有一条）。跨轮滚动覆盖率低于 70% 连续两次才出现、回到 85% 以上才撤；{w} 是窗口（5 分钟，开场不足 5 分钟按已过的时间），用 `_duration_text`。「本机连不上 www.tiktok.com」或 #121a 挂着时不出。计数用 `LN`。窗口里有 1 秒以上收尾时晚到的音频时换第二句（同 #121a）：{p} 只算实时收到的，晚到的检测过，不能说缺的都没检测 |
| 121e | pipeline.py `_host_wait`（V2，等房间恢复时令牌不够复查） | {status}，为少向 TikTok 发请求，{t}后再复查（已等 {m} 分钟）… | {status}. To keep requests to TikTok low, the app checks again in {t} ({m} min so far)… | 2026-10-19：复查房间状态和查流地址共用一个令牌桶，复查还要给回到在播之后的那次查询留一个；不够时复查间隔拉长，不能再说「每 60 秒复查一次，最多 10 分钟」。说的是程序自己的规矩（同 #121c 的 To keep requests to TikTok low），不写 limit / rate limit。{t} 用 `_duration_text`。V1、令牌够时照旧是「{status}，每 60 秒复查一次，最多 10 分钟（已等 {m} 分钟）…」 |
| 121f | app.js renderStatusBanner / foldIncident（状态横幅、持续提示行尾的按钮） | 显示全部步骤 / 收起 | Show All Steps / Hide | 2026-10-26 补进术语表（b4-banners，专家审查 U10）：超过 3 行（`BANNER_FOLD_LINES`，3 行不折、4 行才折）时默认只露第一行，这颗按钮接在第一行的字后面，展开后写「收起 / Hide」。按钮名 Title Case；「收起 / Hide」和 §1.6 弹幕留意顶部条的同一个词 |
| 121g | pipeline.py `_gated_text`（#149，专家审查 M4；持续提示 `session:gated_audio`） | 近 {d}收到 {n} 秒直播音频，只有 {m} 秒送去了识别，其余的音量一直低于识别门限；程序继续监听 | In the last {d}, {n} sec of stream audio arrived, but only {m} sec was sent to speech recognition. The rest stayed below the speech recognition threshold. Monitoring continues. | 只写数字和看到的事，不说音量为什么低（第八条）。「识别门限」见 §1.3；「程序继续监听」和 quiet 那句（已收到 N 秒直播音频，但音量一直低于识别门限，没有送去识别）同一个结尾。中文的分号在英文里拆句（§2.2） |

#107–#109 的英文保留与中文相同的行首 emoji（⚠️ 🔴 ✅）：桌面提示条由 `live-ui.js` 的 `stripStatusEmoji`
统一去掉，两臂保持一样，G2 按 emoji 的多重集比。

#116、#117 是 2026-10-26 照专家审查 U4 改的：中文原来写「本地程序似乎已经关闭」「翻译服务可能暂时连不上」，猜了原因，
英文却只说观察，两边意思不一样；#117 的英文还叫人去「设置 > 翻译引擎」（现在是「字幕 > 翻译引擎」），而首页在直播中整块收起。现在中英都只写
看到的事（连续几条没译出来、20 秒没连上）和能做的事，#117 写明要先点「停止」。用户 10-22 定 D3「只管翻译失败这一条」：
这两句由 `tests/translate-fail-banner.test.mjs` 单独钉住两臂都不含「可能 / 似乎 / might / may」这类词，自动检查
（`RULE8_FAMILY`）的范围不扩大到整个桌面页。直播中出现、叫人去换引擎、换模型或填密钥的后端提示
（`pipeline.py` `_note_engine_failure` 里 401/403/404、Claude 连续 400/402、本地引擎连续出错的持续提示，以及
`_rejection_fallback` 本场改用本地模型后那句怎么换回来）同样加了「点「停止」后」/ click Stop，见 §1.3「翻译引擎」；
停止后改写的那条只统一了位置的说法。#118 的 429 暂停不叫人换引擎，不在其列。
`tests/test_i18n_pipeline_en.py` 的 `test_every_engine_hint_shown_while_monitoring_says_click_stop_first` 把这几句的中英两臂都过一遍。

### I. 手机同看页（viewer.html / viewer.js）

| # | 中文 | English | 备注 |
|---|---|---|---|
| 122 | 连接中… / 已连接 / 已断开，{n} 秒后重连… | Connecting… / Connected / Reconnecting in {n} sec… | 状态胶囊（见 §4 R4）。新界面（2026-12-17）是顶栏第二行：连接灯 + 这几个字；「连接中…」同时写在取景框里 |
| 123 | 链接已失效 / 请向中控要新的二维码 | Link expired / Ask the operator for a new QR code | 305 → 222px。只用于服务端不认这把口令（关闭码 4401）。2026-12-17 新界面拆成两半（设计 N22、N23）：前半句在顶栏和取景框标题，后半句（该怎么办）是取景框第二行；两半在同一个 role="status" 的框里，读屏连着读，意思同原来的整句「链接已失效，请向中控要新的二维码 / Link expired · Ask for a new QR code」。2026-12-18 第二行英文补齐成 “Ask the operator for a new QR code”（和中文「向中控」对齐，英文第二行放在框里能折行，不挤顶栏） |
| 123a | 手机上没有同看钥匙 / 请重新扫码 | No access key / Scan the QR code again | 2026-10-26 加（#148 / D5 之后）：地址栏和这台手机的存储里都没有口令时（从主屏幕图标打开读不到 Safari 存的那份、电脑换了地址或端口、Safari 清掉了网站数据）。这时链接并没有失效、墙上的二维码照样能用，以前却和 #123 共用「链接已失效」。只写看到的（这台手机上没有）和能做的（重新扫码），不说为什么没有（第八条）。「钥匙 / access key」同 #90。2026-12-17 照 #123 拆成两半；整句中英都不比 #123 的整句长（R4）。2026-12-18 第二行英文补成 “Scan the QR code again”（「again」同 #127 的写法） |
| 124 | 同看人数已满（12 人） / 稍后再试 | Full (12 max) / Try again later | 2026-12-17 照 #123 拆成两半（设计 N19、N24）。原来的整句「同看人数已满（12 人），稍后再试 / Full (12 max) · Try again later」 |
| 125 | 中控已关闭手机同看 / {n} 秒没有新消息 / 状态未知 | Operator stopped sharing / No updates for {n} sec / Status unknown | 「中控已关闭手机同看」新界面整句做取景框标题，没有第二行。「状态未知」只在已连上、真不知道直播状态时露出（连上之后、状态回放到之前）；连接中、重连、被拒时直播状态那一截整个不画（2026-12-17，设计的 phone-connecting） |
| 126 | 未开始 / 连接中 / 直播中 / 已停止 | Not started / Connecting / Live / Stopped | |
| 127 | 已经 {n} 秒没连上。请找中控确认同看是否还开着，或重新扫码 | Not connected for {n} sec. Ask the operator whether sharing is still on, or scan the QR code again. | can’t 不跟一段时长连用 |
| 128 | 疑似违禁词 / 清除已看过的报警 / 只在这台手机上隐藏，中控电脑和记录不受影响 | Possible Banned Terms / Clear Seen / Hides alerts on this phone only. The operator’s computer and records aren’t affected. | |
| 129 | 重译会用更强的模型重新翻这一句，稍等几秒 | Retranslation uses a stronger model and takes a few seconds. | 2026-10-13 改：字幕引擎是 Claude 时重译用的是 Claude Sonnet 5.5，不在中控电脑上 |
| 130 | 最新 / 弹幕 / 只看模式 · 不能操作 / 提示音 | Latest / Comments / View only / Sound | 弹幕那一行收起时：弹幕 + 「已连接 · 新 3 条」（§1 T5 那一行；2026-12-18 起中文状态字写短的「已连接 / 连接中… / 未连接 / 暂时不可用」，「弹幕」两个字只在旁边的标题上，不说两遍）；这台手机自己没连着时状态字写「连接中…」（第一次连）或留空（重连、被拒），不留着断开前的「已连接」 |
| 131 | 页面切到后台或锁屏后，手机可能停掉提示音。 | Sounds may stop when this page is in the background or the phone is locked. | |
| 132 | 演示数据，不是真实直播 / 违禁词报警已关闭（中控开播时未开启） | Demo data, not a real stream / Banned-term alerts are off for this session. | 2026-10-26 以前中文写「违禁词警示已关闭」（专家审查 V5，见 §1.3「报警」） |
| 133 | 识别开始落后，报警会有延迟 / 检测已降级，识别明显落后 | Recognition is falling behind. Alerts will be delayed. / Detection degraded: recognition is far behind. | |

### J. 浮窗（float.html / float.js）

| # | 位置 | 中文 | English | 备注 |
|---|---|---|---|---|
| 136 | float_window.py FLOAT_TITLE | 浮窗 | Floating Window | 原生窗口标题（页面 `<title>` 是 “Floating Window · LiveCueDesk”）。窗口窄，标题栏放得下的只有前半 |
| 137 | float.html #f-empty、float.js floatPlaceholder | 等待第一句字幕… / 连接中… | Waiting for the first caption… / Connecting… | 窗口里还没有字幕时的占位，只写观察到的状态。中控页字幕区中间的卡片用同一句（#94b） |
| 138 | float.html #f-comments | 弹幕 | Comments | aria-label；窗口里没有可见的标题 |
| 139 | float.js floatCommentView | 翻译中… | Translating… | 同 #102 |
| 140 | float_window.py OPEN_FAILED | 无法打开浮窗。 | Couldn’t open the Floating Window. | 一次性提示（notice）。不写原因。正文里提到界面元素用它的 Title Case 名字（§2.1） |
| 141 | float.js（经 live-ui.js liveBarChip） | 翻译失败 / 未翻译（接口拒答） / 未翻译（结果不像译文） / 翻译已跳过（积压） | 同 #105a | 浮窗里最新一条字幕的角标，和中控页底部大字幕是同一个函数；翻译中不画 |
| 142 | index.html #float-btn | 浮窗（悬停：在始终置顶的小窗里看最新字幕和弹幕） | Floating Window（悬停：Show the latest caption and comments in a window that stays on top） | 英文默认只留图标，宽于 1400px 才露文字（英文文字约 110px，放不进 1000px 的顶栏）；图标按钮 28px + 间距 8px。中文在放得下的宽度（1000–1100px、1140–1399px，且「报警开」标签没亮）露出「浮窗」两个字、不带图标，其余窄宽度同英文，见 §4.2 |
| 143 | float.js floatCaptionMeta（#f-conn、#f-lag） | 连接中… / 约 N 秒前、约 N 分钟前 | Connecting… / About N sec ago, About N min ago | 已经有字幕时字幕上面状态行里的过时信号：同 #137 的「连接中…」（状态是连接中、或浮窗页和程序断了线），和中控页底部大字幕的「约 N 秒前」（live-ui.js captionAgeText，超过 15 秒才有）。只写观察 |
| 147 | float.js（结束卡片的标题、说明）、float.html #f-end-back | 直播已结束 / 监听已停止 · 详情见主窗口。 · 回到主窗口 | Stream ended / Monitoring stopped · See the main window for details. · **Show Main Window** | 2026-10-26 补进术语表（b3-float-end，专家审查 U3）：下播或出错时浮窗不再自己关，留一张结束卡片。标题是状态文字（sentence case、不加句号；「直播已结束」同 #15），说明是整句，按钮 Title Case（主窗口见 §1.3）。只写看到的结局，不写为什么停（第八条） |


### K. 闪购浮层（index.html #flash-btn / #flash-panel、flash.js、pipeline_flash.py）

2026-10-27 新加：顶栏「闪购」按钮和浮层，显示本机闪购（另一个程序）的状态。后端只发代码、数字和闪购的原话，
文案全在 `web/flash.js` 按代码映射。只写看到的状态，不写原因（同第八条的规矩，flash.js 不在第八条家族里）。
商品标题标 `translate="no"`，「最近记录」的正文是闪购写的，带 class `i18n-data`、原样显示不翻。认不出的代码原样显示（放进 `translate="no"`）。
2026-10-28 起（第二步，闪购 0.8.0 及以上）浮层顶部多一排「开始」「停止」「继续」，和挪上来的「打开闪购助手」在一起（#167–#174）；
商品行多了 0.8.2 的不续开原因和卡片序号（#175）。指令的结果后端只发代码（`flash_control_result`），句子也在 flash.js。

| # | 位置 | 中文 | English | 备注 |
|---|---|---|---|---|
| 150 | index.html #flash-btn `.btn-label` | 闪购 | Flash Sale | 英文窄于 1600px 只留图标；中文 1000–1399px 只露字（「报警开」亮着时只留图标），1400px 起图标加字，见 §4.2 |
| 151 | index.html #flash-btn title、#flash-panel aria-label 和标题；flash.js flashButtonState | 闪购 · {胶囊} | Flash Sale · {chip} | 按钮的 title 同时写进 aria-label：颜色之外读屏也念得到要不要处理 |
| 152 | flash.js flashChip | 运行中 / 要处理 / 已暂停 / 未开始 / 没在运行 / 正在查看… / 正在开始… / 正在继续… / 正在停止… | Running / Needs attention / Paused / Not started / Not running / Checking… / Starting… / Resuming… / Stopping… | 浮层标题旁的胶囊，顶栏按钮的 title / aria-label 也跟着它（#151）。「未开始」同手机页 #126（Not started）。开始、继续被闪购接受、等生效的那段时间（最多 30 秒）写 #168 的「正在开始…」「正在继续…」，颜色照「未开始」不变：写「未开始」会被读成没开起来、又去点一次（2026-10-28 审查）；要处理的照常先写「要处理」；2026-12-17（设计 R1 后第 3 条）要处理的唯一原因是确认框里点了不批准而暂停时，标题写「已暂停 / Paused」（颜色照旧黄，要不要处理的判断不动；别的原因也在时还是「要处理」）。2026-11-09（0.20.0）：/status 的 stop_pending 为 true 时写「正在停止…」（#183），不写「未开始」「运行中」；浮层关着时到了失败的指令结果、还没打开看过，顶栏按钮也写「要处理」并变橙 |
| 153 | flash.js flashLines（连不上） | 闪购没在运行。 / 127.0.0.1:9334 连不上，每 15 秒再查一次。 | Flash Sale isn’t running. / Can’t connect to 127.0.0.1:9334. Checking again every 15 sec. | 契约：闪购关了接口就连不上。「连不上」只指连接被拒（9334 上没人在听），同 #82 写 can’t connect；连得上却不回话是 #154 的「没有回应」，不能都写 answering。连不上不变色 |
| 154 | 同上（读不出、没有回应、正在查看） | 127.0.0.1:9334 返回的内容读不出来。 / 127.0.0.1:9334 在 2 秒内没有回应。 / 正在查看闪购的状态… | Couldn’t read the response from 127.0.0.1:9334. / 127.0.0.1:9334 didn’t answer within 2 sec. / Checking Flash Sale… | 前两句都变色。「没有回应」是后端 why=no_answer：连得上，2 秒内没回完（闪购卡住、被挂起时就是这样），只写看到的，不说卡住、也不说没在运行（第八条） |
| 155 | 同上（陈旧） | 闪购没有更新状态。 / 上次更新 {HH:MM:SS}。 / 还没有收到过状态。 | Flash Sale hasn’t updated its status. / Last updated at {HH:MM:SS}. / No status has come in yet. | 超过 15 秒没更新。时刻是本机时间（§2.4） |
| 156 | flash.js flashPageText | 专用 Chrome 停在 TikTok 登录页，登录后才能继续。 / 页面上出现了验证码，要人去处理。 / 页面没有回应，或者读取出错。 / 专用 Chrome 里没有打开商品后台（LIVE Manager）。 / 商品后台没在 Buy now 列表上。 / 商品后台正在打开… / 页面状态：{code} | The dedicated Chrome is on the TikTok sign-in page. Sign in to continue. / A CAPTCHA appeared on the page. Someone needs to solve it. / The page isn’t responding, or reading it failed. / LIVE Manager isn’t open in the dedicated Chrome. / LIVE Manager isn’t showing the Buy now list. / LIVE Manager is loading… / Page status: {code} | login_required、captcha、error 七个代码。Buy now 是 TikTok 页面上的标签名，照抄 |
| 157 | flash.js flashPausedText | 闪购开着，但还没开始运行。 / 专用 Chrome 里弹出了确认框，核对后点确定或取消。 / 已暂停：有一项没批准。在闪购的面板上点继续之前，不会自动续开任何闪购。 / 已暂停：有一项没批准。点继续之前，不会自动续开任何闪购。 / 出现验证码，已暂停。 / 连续失败太多次，已暂停。 / 已暂停：{code} | Flash Sale is open but hasn’t started. / A confirmation is waiting in the dedicated Chrome. Check it, then confirm or cancel. / Paused: an approval was declined. No flash sale renews automatically until you resume it from the Flash Sale panel. / Paused: an approval was declined. No flash sale renews automatically until you resume. / Paused for a CAPTCHA. / Paused after too many failures in a row. / Paused: {code} | user_interaction 有两句（2026-10-28 审查）：浮层顶部有「继续」（#167，闪购 0.8.0 起、在运行、这种暂停）时写短的那句，不再叫人去闪购的面板上点——按钮就在上面，点了以后等生效那几秒按钮上还写着「正在继续…」；版本认得出且低于 0.8.0、那一排只剩「打开」时写长的那句。2026-12-17（设计 R1 后第 3 条）两句都改成把后果写出来：暂停时闪购助手的主循环整个不跑，自动续开、重新设置、自动发 Giveaway 都停；例外是人手动点某个商品续开、平台自己排好的循环下一轮，所以写「自动」，不写「所有闪购都停了」 |
| 158 | flash.js flashLines（卡住、未读、认不出的提醒、没有商品） | {n} 个商品停了超过 1 分钟。 / 最近记录里有 {n} 条新的问题。 / 要处理：{code} / 商品列表里还没有商品。 | 1 product has stayed stopped for over 1 min. / {n} products have stayed stopped for over 1 min. · 1 new problem in Recent Activity. / {n} new problems in Recent Activity. · Needs attention: {code} · No products in the list yet. | 「问题」= error 级、或 ❌ 开头的 warn 级记录；打开浮层就记成看过 |
| 159 | flash.js flashStateText | 进行中 / 两轮之间 / 已停止 / 已手动结束 / 待开始 / 暂时看不准 / 没有闪购 | Ongoing / Between rounds / Stopped / Ended manually / Ready to start / Unclear for now / No flash sale | 「已停止」同手机页 #126（Stopped） |
| 160 | flash.js flashProductParts | 还剩 {t} / {t} 后开始下一轮 / 第 {n} 轮 / 库存 {a}/{b} / 库存 {a} / 续开 {n} 次 / 不自动续开 / 等闪购续开 / 停了超过 1 分钟 | {t} left / Next round in {t} / Round {n} / {a} of {b} in stock / {a} in stock / Renewed once, Renewed {n} times / Auto-renew off / Waiting for Flash Sale to renew / Stopped for over 1 min | 倒计时 m:ss，1 小时以上 h:mm:ss，两种语言写法一样。「等闪购续开」的条件和后端算卡住的一样（已停止、允许自动续开为 true、闪购在运行、没暂停），满 60 秒换成「停了超过 1 分钟」 |
| 161 | flash.js flashSummary | 共 {n} 个商品：已停止 {n} · 待开始 {n} · 看不准 {n} · 进行中 {n} · 两轮之间 {n} · 没有闪购 {n} · 已手动结束 {n} · 其他 {n} · 未列出 {n} | 1 product: / {n} products: {n} stopped · {n} ready to start · {n} unclear · {n} ongoing · {n} between rounds · {n} with no flash sale · {n} ended manually · {n} other · {n} not listed | 只列不为 0 的。已停止合成一项放最前，其余同商品的排序。「未列出」只在闪购给的商品超过后端的上限 300 个时出现（后端的 products_total 比商品表长），总数按 products_total 写，各项加起来正好是总数 |
| 162 | flash.js flashMoreText（#flash-more） | 还有 {n} 个 | 1 more / {n} more | 先列 40 个商品，点它全列 |
| 163 | index.html #flash-alerts-title；flash.js flashLevel | 最近记录 · 要处理 / 提醒 / 说明 | Recent Activity · Needs attention / Warning / Info | 级别只是图标的读屏名（八角 / 三角 / ⓘ，形状和颜色一起变） |
| 164 | index.html #flash-open、#flash-desc；flash.js 版本 | 打开闪购助手 / 这里只显示状态。要操作，请到闪购里。 / 版本 {v} | Open Flash Sale Helper / This panel only shows status. Make changes in Flash Sale. / Version {v} | 断线时点「打开」（或开始、停止、继续），#flash-note 里写 #80 那句「与本地服务断开，正在重连——稍候再试。」。2026-10-28 起「打开闪购助手」在浮层顶部那一排的最后（#167），最底下那句随那一排换（#170；2026-11-09 起，发布闸开着而状态连不上、读不出、正在查看时换成 #170 的第三句） |
| 165 | pipeline_flash.py `_flash_open_failure_text`（notice，where=flash） | 没能打开闪购助手（open 返回 {rc}，系统错误号 {codes}）。可以在访达里双击闪购助手，再试一次。 / 没能打开闪购助手（open 返回 {rc}）。可以在访达里双击闪购助手，再试一次。 / 没能打开闪购助手。可以在访达里双击闪购助手，再试一次。 | Couldn’t open Flash Sale Helper (open returned {rc}, system error {codes}). Double-click Flash Sale Helper in Finder to try again. （几个号时 system errors） / Couldn’t open Flash Sale Helper (open returned {rc}). Double-click Flash Sale Helper in Finder to try again. / Couldn’t open Flash Sale Helper. Double-click Flash Sale Helper in Finder to try again. | 后端拼好整句，页面写进浮层里的 #flash-note。2026-10-29（launch-8）起照实写 open 的返回码和它在标准错误里给的系统错误号（Code=-10669、error -10810 这两种写法，最多 3 个，「、」/「, 」隔开），再说能做什么（§2.5 第 4 条）。只写数，不解释、不猜原因（第八条）。第三句是 open 没能执行或 10 秒没返回，没有返回码可写。open 的原文只进终端 |
| 166 | index.html #font-btn（窄于 1400px 且有闪购按钮时的「Aa」） | 字幕字号（title / aria-label） | Caption size | 同 #22；按钮上的字是 Aa，两种语言一样，点开是原来的字号滑块，见 §4.2 |
| 167 | index.html #flash-start / #flash-stop / #flash-resume；flash.js flashControlView | 开始 / 停止 / 继续 / 再点一次开始 | Start / Stop / Resume / Click Again to Start | 2026-10-28（闪购第二步）。浮层顶部一排，最后是「打开闪购助手」（#164）。闪购没在运行（running 不是 true）时出「开始」，在运行时出「停止」，确认框里点了取消的暂停（paused_reason=user_interaction）另出「继续」。「开始」点两下：第一下变「再点一次开始」（用户 10-27 定，不借 #24a 的「再点确认」），6 秒内再点才发，武装后 400 毫秒内的第二下不算（双击一次不该就发出去：开始会刷新专用 Chrome 里的页面），6 秒不点复原；停止、继续点一下就发 |
| 168 | 同上（在途、等生效） | 正在发送… / 正在开始… / 正在停止… / 正在继续… | Sending… / Starting… / Stopping… / Resuming… | 写在按下的那一颗上，按钮禁用。在途（后端的 control.phase=sending）写「正在发送…」；闪购接受了、等它生效（phase=waiting，最多 30 秒）写后三句之一。「正在停止…」同 #110（Stopping…）。开始、继续等生效时，胶囊和顶栏按钮的 title 也写「正在开始…」「正在继续…」（#152） |
| 169 | flash.js flashControlView（#flash-ctl-note；三颗按钮的 aria-describedby 指着它） | 闪购 0.8.0 起才能从这里开始、停止。 / 页面准备好以后才能从这里开始、继续。 / 确认框处理完以后才能从这里停止。 | Start and Stop need Flash Sale 0.8.0 or later. / Start and Resume work here once the page is ready. / Stop works here once the confirmation is handled. | 按钮为什么不在、为什么不能点。第一句：app_version 认得出且低于 0.8.0，这一排只剩「打开闪购助手」（认不出的版本照常出按钮，回来 404 / 405 再说 #172 的「没有控制接口」）。第二句：page 不是 ok、no_list（契约：这时闪购不接开始、继续），而且状态里连 page 都没有；有 page 时照 decisions-step2（用户 10-27 定的「旁边一句说明为什么，照 /status 的 page 文案」）写 #156 的页面句，认不出的代码写「页面状态：{code}」，和下面主句里那句是同一句（2026-10-28 审查前曾一律写第二句，没经用户确认，改回来）。第三句：paused_reason=awaiting_approval（契约：这时回 409 awaiting_approval）。在途、等生效时不写，免得和「正在开始…」打架 |
| 170 | index.html #flash-desc；flash.js renderFlashControls | 这里只能开始、停止和继续，其他操作请到闪购里。 / 这里只显示状态。要操作，请到闪购里。 / 闪购开着以后，这里能开始、停止和继续。 | Only Start, Stop and Resume work here. Do everything else in Flash Sale. / This panel only shows status. Make changes in Flash Sale. / Once Flash Sale is open, you can start, stop and resume here. | 浮层最底下一句。那一排一颗开始、停止、继续都没有时换回第一步那句（#164），不和 #169 的版本句打架：版本太旧、还没有状态、发布闸关着时就是这样。2026-11-09（0.20.0）：发布闸开着、状态连不上、读不出或正在查看（conn 不是 ok）时写第三句，说的是闪购开着以后这里能做什么，不再说「只显示状态」。发布闸关着时第一句换成 #179 |
| 171 | flash.js flashResultLine（#flash-note，闪购 409 回来的代码） | 闪购没有接受：{下列之一} / 闪购没有接受：{code} | Flash Sale declined: {one of below} / Flash Sale declined: {code} | 冒号后面是整句，英文照 §2.2 大写开头。no_page、login_required、captcha 用 #156 的页面句，awaiting_approval 用 #157 的确认框句；loading「页面正在加载，稍等再试。」/ The page is loading. Try again in a moment.；already_running「已经在运行了。」/ It’s already running.；paused「暂停着，要点继续，不是开始。」/ It’s paused. Use Resume, not Start.；not_running「还没开始运行。」/ It hasn’t started yet.；not_paused「没有暂停。」/ It isn’t paused.；busy「正忙，稍等再试。」/ It’s busy. Try again in a moment.；stop_pending「有一个停止还在排队，等它送到页面再开始。」/ A Stop is still queued. Start again once it reaches the page.（闪购 0.9.3 起；0.20.0 起和 #183 是同一句）；superseded「停止没有执行：页面上有人在它之后点了开始。」/ Stop wasn’t carried out: Start was pressed on the page after it.（0.9.3 起，只有停止会收到）；no_response（开始、继续）「页面没有回应，说不准有没有执行。先看状态有没有变，不要马上再点。」/ The page didn’t respond, so it’s unclear whether this ran. Check the status before trying again.；no_response（停止，只有旧版闪购会回）「页面没有回应，这个指令不会补做。」/ The page didn’t respond. This command won’t be carried out later.；error「页面报告出错。」/ The page reported an error.。认不出的代码原样放进 translate="no"。只照契约说这个代码是什么，不猜为什么。别的 HTTP 状态写「没有接受：127.0.0.1:9334 回了 HTTP {n}。」/ Not accepted: 127.0.0.1:9334 replied with HTTP {n}.（9334 上回话的不一定是闪购，不说是它） |
| 172 | 同上（本程序这边的代码，flash_sale.CONTROL_OWN_ERRORS） | 没有发出：刚才没查到闪购的状态。 / 没有发出：读不到闪购的控制密钥。确认它是 0.8.0 以上，重开它以后再试。 / 没有发出：连不上 127.0.0.1:9334。 / 发出了，但 127.0.0.1:9334 在 2 秒内没有回应。看看状态有没有变。 / 发出了，但回话读不出来。看看状态有没有变。 / 这个版本的闪购没有控制接口。 / 没能处理这个指令：本程序出错，详情在终端里。 | Not sent: Flash Sale’s status didn’t come through just now. / Not sent: Couldn’t read Flash Sale’s control key. Make sure it’s 0.8.0 or later, reopen it, then try again. / Not sent: Couldn’t connect to 127.0.0.1:9334. / Sent, but 127.0.0.1:9334 didn’t answer within 2 sec. Check whether the status changes. / Sent, but the reply couldn’t be read. Check whether the status changes. / This version of Flash Sale has no control interface. / Couldn’t handle the command: this app hit an error. Details are in the terminal. | 依次是 no_status、no_token、unreachable、no_answer、bad_reply、no_control（404 / 405）、failed。「没有发出」「发出了」照后端实际走到了哪一步写：连不上是没连上；没回话、回话读不出是连上以后的事，不知道闪购收到没有，就叫人看状态。控制密钥见 §1.3 |
| 173 | 同上（not_seen：已接受，等满 30 秒还没生效） | 30 秒内没看到闪购开始运行。 / 30 秒内没看到闪购停下。 / 30 秒内没看到闪购继续运行。 | Flash Sale didn’t show as running within 30 sec. / Flash Sale didn’t show as stopped within 30 sec. / Flash Sale didn’t show as resumed within 30 sec. | 30 秒是后端 flash_sale.CONTROL_WAIT_SEC（tests/test_flash_sale.py 钉着两边一样）。只写状态里没看到，不说它没执行，更不猜为什么。之后某一份状态显示这个动作生效了，这句自己收掉（浮层开着、关着都一样） |
| 174 | flash.js flashLines（开始、继续被接受、等生效的那段时间） | 正在开始…（闪购在刷新页面） / 正在继续… | Starting… (Flash Sale is reloading the page) / Resuming… | 用户 10-27 定：开始被接受后 30 秒内，页面加载中、出错、不在商品列表、超过 15 秒没更新都不变橙、不出红字，主句写第一句；30 秒后还这样照原规则提醒。继续被接受后同样不变色，主句写「正在继续…」（同 #168）：契约只说 POST /start 会先刷新页面，继续没说，不写「在刷新页面」（不猜） |
| 175 | flash.js flashSkipText、商品行（闪购 0.8.2 的 skip、position） | 1 号位，不续开 / 排在最前面，不续开 / 下一个要置顶，不续开 / 没有库存，不续开 / 续开次数到上限 / 没开自动开始 / 读不到序号，先不处理 / 不续开：{code} · #{n} | Slot 1, not renewed / Top of the list, not renewed / Next to pin, not renewed / Out of stock, not renewed / Renewal limit reached / Auto-start off / Position unread, skipped for now / Not renewed: {code} · #{n} | 依次是 slot_1、top_n、next_to_pin、no_stock、max_renewals、auto_start_off、no_position（top_n 是闪购 0.9.2.2 起的：Buy now 列表从上往下的前 N 个，N 在它面板上设、默认 2，不点 Start、也不重新设置；0.9.2.2 起不再发 slot_1、next_to_pin，那两句留给旧版。用户 10-29 定，文案照 slot_1 的句式。英文不写字母 N：中控读不到面板上设的数，写 Top of the list；next_to_pin 是闪购 0.9.2 起的：置顶商品正下方、下一个要置顶的那个，文案照它的说明写，和 slot_1 同一个句式；其余是闪购会话 10-27 给的。0.9.2.1 改的是哪个商品标哪个代码，见 docs/flash-sale.md §3，每个代码的意思没变），写在那一行细节的最前面；认不出的代码原样。skip 不为 null 的商品不算卡住。#{n} 是卡片序号（position），写在标题前，两种语言一样、不成对；同一档里按它从小到大排 |
| 176 | flash.js flashControlView（停止在后端等着再试，control.phase=retrying） | 正在重试… / 停止还没被接受，30 秒内每 3 秒再试一次。 | Retrying… / Stop hasn’t been accepted yet. Trying again every 3 sec for up to 30 sec. | 2026-10-29（直播助手平台轮廓 §5.5、§9.2 第 7 条，用户同意推荐）。前一句写在「停止」按钮上（同 #168 的写法，按钮禁用），后一句写在 #flash-ctl-note；连不上、读不出时那一排一颗按钮都不出，后一句照样写。「还没被接受」对连不上（没发出去）和闪购回 busy（发出了、被拒）都成立，不说为什么没被接受。30 秒、3 秒是后端 flash_sale.STOP_RETRY_SEC、STOP_RETRY_GAP_SEC（tests/test_flash_sale.py 钉着两边一样） |
| 177 | flash.js flashStopBlockedText（停止被拒在确认框、验证码上，后端不再试） | 闪购没有接受停止：专用 Chrome 里弹着确认框。到那里点确定或取消，再点停止。 / 闪购没有接受停止：专用 Chrome 的页面上有验证码。到那里处理完验证码，再点停止。 | Flash Sale declined Stop: A confirmation is open in the dedicated Chrome. Confirm or cancel it there, then click Stop again. / Flash Sale declined Stop: There’s a CAPTCHA on the page in the dedicated Chrome. Solve it there, then click Stop again. | 2026-10-29（同 #176）：awaiting_approval、captcha 要人去处理，后端不再试，这句告诉人去哪儿点。只对停止；开始、继续被拒在这两种上照旧写 #171 那句。「确定或取消」同 #157 的 confirm or cancel；CAPTCHA 同 #156 |
| 178 | flash.js flashResultLine（再试过的停止，结果带 tries） | 试了 {n} 次，{#171–#173、#177 的那句} | Tried {n} times. {that sentence} | 2026-10-29（同 #176）。n 从 2 起（只试一次的结果不带 tries），写成 LN（英文的 Tried once. 用不到）。接在句子前面：后面那句可能以原样的代码结尾（#171 的 {code}），接在前面才不用补标点。单复数照 §2.3（那张表里也有这一行）。和 §2.3 里 pipeline.py:154 的「已重试」（Retried {n} times.）不是一回事：那边数的是重试，这里数的是一共发了几次 |
| 179 | flash.js renderFlashControls、flashControlView（发布闸关着：flash_sale.START_ENABLED；0.20.0 起出厂开着，改回 False 才会出现） | 这里只能停止，其他操作请到闪购里。 / 闪购 0.8.0 起才能从这里停止。 | Only Stop works here. Do everything else in Flash Sale. / Stop needs Flash Sale 0.8.0 or later. | 2026-10-29（直播助手平台轮廓 §9.2 第 8 条，用户同意推荐）：开始、继续在发布闸后面，闸关着时那一排只剩停止和打开。0.20.0 起闸出厂开着（2026-11-09），这两句只在把闸改回去时出现。前一句替 #170 的第一句（句式照它），后一句替 #169 的第一句（版本认得出且低于 0.8.0 时）。闸开着时是 #169、#170 |
| 180 | flash.js flashOwnErrorText（local_only、not_confirmed，2026-10-29） | 没有发出：本机脚本只能让闪购停止，开始、继续要在本程序里点。 / 没有发出：「开始」要点两下，第二下在第一下之后 0.4 到 6 秒之间才算。请再点两下。 | Not sent: A local script can only stop Flash Sale. Start and Resume have to be clicked in this app. / Not sent: Start needs two clicks, the second 0.4 to 6 sec after the first. Click twice again. | 直播助手平台轮廓 §4.4、§5.6（§9.2 第 6 条，用户同意推荐）。前一句：没带 Origin 的本机进程（curl、本地脚本）发的开始、继续，后端回 local_only；「本机脚本」写 local script，不写 script without an Origin（中控读不懂 Origin）；「本程序」同 #172 的 this app。后一句：两下都到后端，后端没看到对得上的两下（前面没有第一下、编号对不上、太快、太晚）回 not_confirmed；只说规矩和要做什么，不说是哪一种（那在终端里）。0.4、6 是后端 flash_sale.START_GUARD_SEC、START_CONFIRM_SEC（tests/test_flash_sale.py 钉着）。「开始」加引号是按钮名（同 #167）；英文按钮名 Start 不加引号（§2.2） |
| 180a | flash.js flashOwnErrorText（in_flight） | 没有发出：开始或继续还在发送中。等它有了结果，再点一次停止。 | Not sent: Start or Resume is still being sent. Once it has a result, click Stop again. | 开始、继续还在发送中（phase=sending）时来的停止，后端不发、回 in_flight（以前回 busy，页面说成「闪购没有接受：正忙」，不准）。只说没发和要做什么。按钮名不加引号，同 #177 的「再点停止」 |
| 181 | flash.js flashNotFoundNote（#flash-ctl-note） | 没找到闪购助手装在哪，这里打不开它。把它拖进「应用程序」，再关上、打开这个浮层，就会出现「打开闪购助手」。 | Couldn’t find where Flash Sale Helper is installed, so it can’t be opened from here. Drag it to Applications, then close and reopen this panel to get Open Flash Sale Helper. | 2026-10-29（launch-7，用户选 B）：后端两个名字的 .app（Flash Sale Helper.app、闪购助手.app，docs/flash-sale.md §2）都没找到、但启动时 9334 上的 /status 像闪购的回话，照样有「闪购」按钮，状态里 app_found 是 false，这时「打开闪购助手」（#164）不出。这一句只在它又没在运行、读不出（那一排一颗按钮都没有）时写；在运行时用不着打开它，不写；停止在等着再试时写 #176。打开浮层时后端会再找一次（flash_find），所以「再关上、打开」是真的能让按钮出来的那一步。「应用程序」「打开闪购助手」照术语表和 UI_NAMES |
| 182 | flash.js flashGiveawayNote（#flash-ctl-note；「开始」点了第一下、按钮写「再点一次开始」时） | 闪购里开着自动发 Giveaway 的话，会一起开始发。 | If Auto-publish giveaways is on in Flash Sale, giveaways start too. | 2026-11-09（0.20.0，发布闸打开的同一版）。开始以后，闪购里开着的自动发 Giveaway 会跟着运行（闪购 0.10 起，当天第一批要先在它的面板上批准）；/status 里没有这个开关的字段，所以不看数据、每次武装都写。Giveaway 是 TikTok 后台的功能名，中文句里原样写；英文里 Auto-publish giveaways 是闪购里那个开关的名字，句子里作普通名词用小写复数。重试那句（#176）、排队那句（#183）、确认框和页面没准备好那几句（#169）优先 |
| 183 | flash.js flashStopQueuedText（#flash-ctl-note；/status 的 stop_pending 为 true，闪购 0.10 起）、flashChip | 有一个停止还在排队，等它送到页面再开始。 / 正在停止… | A Stop is still queued. Start again once it reaches the page. / Stopping… | 2026-11-09（0.20.0）。前一句和 #171 里 409 stop_pending 的那句是同一句（同一个函数），这时开始、继续不能点。后一句（同 #168）写在胶囊和顶栏按钮的 title 上：running 可能已经报 false，不写「未开始」，主句也不写「还没开始运行」。重试那句（#176）优先 |
| 184 | pipeline_flash.py `_flash_opening_text`、`_flash_opened_text`、`_flash_already_text`、`_flash_unreadable_text`、`_flash_silent_text`、`_flash_launch_failure_text`（notice，where=flash；0.21.0，本程序文件夹里有 `flash/` 时点「打开闪购助手」） | 正在打开闪购助手… / 闪购已打开。 / 闪购已经开着，没有再打开一次。刚退出专用 Chrome 的话，等几秒再点。 / 闪购现在读不到状态，所以没有再打开一次。过几秒再看；一直这样的话，在专用 Chrome 里按 ⌘Q 退出，再点一次。 / 闪购的后台还开着，但没有回应。在专用 Chrome 里按 ⌘Q 退出，等几秒，再点一次「打开闪购助手」。 / 闪购没能打开，字幕和翻译不受影响。可以再点一次「打开闪购助手」；还是打不开的话，先用回退文件夹里的入口单独打开闪购助手。 | Opening Flash Sale… / Flash Sale is open. / Flash Sale is already open. It wasn’t opened again. If you just quit the dedicated Chrome, wait a few seconds, then click again. / Flash Sale’s status can’t be read right now, so it wasn’t opened again. Check again in a few seconds. If it stays this way, press ⌘Q in the dedicated Chrome to quit it, then click again. / Flash Sale’s background process is still open, but it isn’t responding. Press ⌘Q in the dedicated Chrome to quit it, wait a few seconds, then click Open Flash Sale Helper again. / Flash Sale didn’t open. Captions and translation aren’t affected. Click Open Flash Sale Helper to try again. If it still doesn’t open, open Flash Sale Helper on its own from the shortcut in the fallback folder. | 2026-11（0.21.0）。六句按先后：点下去先说「正在打开」，接口有应答后换成「已打开」（只表示后台的接口有应答，专用 Chrome 没弹出来时看系统通知）；点的时候已经有应答（像闪购的回话 / 读不出状态）就不再拉一次；后台还在但等满没有应答，或这一次点击拉起的进程自己以 0 退出而接口一直连不上，说怎么让它退出；找不到运行它要用的程序、起不了、拉起后以非 0 退出（或以前拉起、这次只是在等的那个进程退出了，或记下的那个进程不在了）、起来以后又非 0 退出，统一说这一块没打开、别的不受影响、能做什么。具体是哪一种（没找到 Node、返回码、等了几秒）只进终端。界面文字里不出现 Node、端口号。回退文件夹里的入口是装机时放的可双击文件。没有 `flash/` 的电脑走 `open -a`，失败仍是 #165 |
| 185 | flash.js flashApprovalsLine（浮层，闪购 /status 的 approvals_pending 大于 0；T3） | 闪购里有 {n} 件事在等你批准。请到专用 Chrome 里闪购的面板上点「批准」。 / 闪购里有 99 件以上的事在等你批准。请到专用 Chrome 里闪购的面板上点「批准」。 | 1 item is waiting for your approval. Approve it in the Flash Sale panel in the dedicated Chrome. / {n} items are waiting for your approval. Approve them in the Flash Sale panel in the dedicated Chrome. / 99 or more items are waiting for your approval. Approve them in the Flash Sale panel in the dedicated Chrome. | 2026-11-19。只写看到的件数和该去哪，不写原因，不写别的是否照常；LiveCueDesk 里没有批准按钮 |
| 186 | flash.js flashCutoffLine、flashCutoffDay（浮层最后一行小字，running 为 true 且设了截止时间；T3） | 截止时间：今天 {HH:MM}。 / 截止时间：今晚 {HH:MM}（过了午夜）。 / 截止时间：{Y} 年 {M} 月 {D} 日 {HH:MM}。 | Cutoff: today {HH:MM}. / Cutoff: tonight {HH:MM} (after midnight). / Cutoff: {Mon} {D}, {Y} {HH:MM}. | 2026-11-19。`HH:MM`：设定值，不是事件时刻，§2.4 的例外。不写「到点后」「已过」 |
| 187 | index.html #recap-head、#recap-select（aria-label）（每场回顾，记录与系统里的一行） | 每场回顾 / 选择场次 | Session Recap / Choose a session | 2026-11-27（T6）。行名见术语表。下拉是读屏用的名字，选项本身是日期时间加时长（#190） |
| 188 | recap.js recapSummary（#recap-summary，行右边的小字；config.recap_summary） | 还没有 / 最近一场：听到 {p}%，断了 {n} 次 / 最近一场：听到 {p}% / 最近一场：断了 {n} 次 / 最近一场 | None yet / Latest: heard {p}%, 1 interruption（{n} interruptions） / Latest: heard {p}% / Latest: 1 interruption（{n} interruptions） / Latest session | 2026-11-27。「还没有」同字幕记录那一行（None yet）。只写次数，不写为什么断（第八条）；听到的比例是估的，这一行不加「约」（用户给的写法）。摘要不变色、不提醒 |
| 189 | recap.js recapWhen、recapDuration、recapOptionText（场次下拉、「开始时间」「时长」） | {M} 月 {D} 日 {HH:MM}（不是当年：{Y} 年 {M} 月 {D} 日 {HH:MM}） / {h} 小时 {m} 分 / {h} 小时 / {m} 分 / 不到 1 分 / 时间不明 / （没有收尾记录） | {Mon} {D}, {HH:MM}（{Mon} {D}, {Y} {HH:MM}） / {h} hr {m} min / {h} hr / {m} min / Under 1 min / Time unknown /  (no closing record) | 2026-11-27。月份名取自一张中英成对的表（RECAP_MONTHS，同 #186 的做法）。钟点写 HH:MM（不带秒：场次的起点用来认是哪一场，不拿去对日志，§2.4 的例外，同 #186）。没有 session_end 的场次（崩了、被强杀）列在下拉里时加后缀，只说「没有收尾记录」，不说为什么 |
| 190 | recap.js recapRows（概况的行名） | 开始时间 / 时长 / 声音听到 / 断了几次 / 字幕 / 违禁词报警 / 弹幕 / 闪购 | Started / Length / Heard / Interruptions / Captions / Banned-term alerts / Comments / Flash Sale | 2026-11-27。「开始」单独写是 Start（按钮），所以这里的中文是「开始时间」。字幕、弹幕同字幕记录导出（Captions、Comments），闪购同 #150 |
| 191 | recap.js recapHeardText、recapBreaksText | 约 {p}% / {n} 次 | About {p}% / 1 time（{n} times） | 2026-11-27。估的数带「约」（About）；数出来的次数不带 |
| 192 | recap.js recapSoldText、recapRenewText、recapRoundText、renderRecap（闪购按商品、按轮） | 约卖 {n} 件 / 续开 {n} 次 / 第 {k} 轮：约卖 {n} 件 / 这一轮 / （中途才看到） / 未命名商品 | About {n} sold / Renewed once（Renewed {n} times） / Round {k}: About {n} sold / This round /  (joined midway) / Unnamed product | 2026-11-27。续开照术语表（Renewed once / Renewed {n} times）。库存下降算卖出，是两次查询之间的差，所以写「约」。「中途才看到」：这一轮的开头没看到，只算看到的那一段；英文 joined midway 说的是我们（程序）中途才看到，不是主播中途加入。商品名是数据，不翻 |
| 193 | recap.js renderRecap（没有数据时的一句） | 还没有可以回顾的场次。 / 读不出这一场的记录。 / 这一场没有闪购记录。 | No sessions to review yet. / Couldn’t read this session’s record. / No Flash Sale data in this session. | 2026-11-27。只说看到的，不猜原因（第八条） |
| 194 | recap.js recapNotes（整页最下面的小字，三句；场没有收尾记录时多第四句） | 带「约」的数字是按闪购每 3 秒一次的查询数出来的，两次查询之间的变化看不到。 / 每轮卖多少只有新版本之后的场次才有；中途才看到的那一轮，只算看到的那一段。 / 续开次数照闪购报的数；库存减少算卖出，库存增加算补货，补货不算卖出。 / 这一场没有收尾记录，数字只到最后一次保存的汇总。 | Numbers marked About are counted from Flash Sale checks every 3 sec, so changes between two checks aren’t seen. / Per-round sales are only recorded for sessions after this version. For a round joined midway, only the part that was seen is counted. / Renewals are as reported by Flash Sale. A drop in stock counts as sold. A rise counts as restocked, not sold. / This session has no closing record, so the numbers run only up to the last saved summary. | 2026-11-27。页脚用 renewals，不用 restart（术语表「续开」）。不解释为什么会断流：只有次数 |
| 195 | app.js askRecap、recapNote（点开「每场回顾」时） | 正在读取… / 与本地服务断开，正在重连——稍候再试。 | Loading… / Lost connection to the local service. Reconnecting… Try again in a moment. | 2026-11-27。第二句同 #80（同一句中文只有一种英文，G3） |
| 196 | pipeline_crash.py resume_after_crash、_publish_crash_resumed、_crash_restart_text（崩了自己起来之后界面上说的话；持续提示 session:crash_resumed、session:crash_restart 和接着听时的状态行） | LiveCueDesk 刚才意外退出过，已自动重新打开，正在接着听{}… / LiveCueDesk 刚才意外退出过，已自动重新打开并接着听。中间至少约 {sec} 秒的字幕和违禁词提醒没有。 / ……中间至少约 {sec} 秒的字幕没有。 / LiveCueDesk 刚才意外退出过，已自动重新打开。 / LiveCueDesk 刚才意外退出过，已自动重新打开，这次没有自动接着听。请确认后点「开始翻译」。 / LiveCueDesk 在 {minutes} 分钟里意外退出了不止一次，这次重新打开后没有自动接着听。请确认后点「开始翻译」。 | The app quit unexpectedly and reopened by itself. Resuming monitoring{}… / The app quit unexpectedly and reopened by itself, then resumed monitoring. At least about {sec} seconds of captions and banned-term alerts are missing. / …At least about {sec} seconds of captions are missing. / The app quit unexpectedly and reopened by itself. / The app quit unexpectedly and reopened by itself, but it didn’t resume monitoring on its own. Check, then click Start. / The app quit unexpectedly more than once in {minutes} minutes, so it didn’t resume monitoring on its own. Check, then click Start. | 2026-11-27（T7）。只写观察，不写原因（第八条）：不说为什么崩。缺口只说「至少」约几秒（崩前最后一次心跳到现在，没算上解析流地址和模型热身）；违禁词那半句只在这一场警示开着时才有。两条持续提示都带 ×、手机同看不转发；看护弹框（app/supervisor.py）的中英文在那个文件里并列写着，不走这张表 |
| 197 | recap.js recapCrashText、renderRecap（被崩溃切成几份、按一场算的那一场，概况下面多一行小字） | 这一场中间崩过 {n} 次，约 {sec} 秒没有听到（已算进听到的占比里） / 这一场中间崩过 {n} 次（缺口秒数读不出时） | The app quit unexpectedly once during this session; about {sec} seconds weren’t heard (included in the heard percentage) / The app quit unexpectedly {n} times during this session; about {sec} seconds weren’t heard (included in the heard percentage) / The app quit unexpectedly once during this session（{n} times） | 2026-11-27（T7）。只写观察，不写原因；缺口秒数前面带「约」（它是崩前最后一次心跳到接着听后第一条字幕的差，心跳约 30 秒一次）。缺口已经算进「声音听到」的占比，所以那个占比比没崩时低 |
| 198 | pipeline_probe.py _probe_text、_probe_code_text（每天检查接口那条持续提示 api_probe，带 ×、手机不转发） | 最近一次检查（{time}）里，TikTok 直播间接口没有得到预期的回话（{codes}）。不一定影响你这一场；开播前先点一次「开始翻译」试试。 / 连不上 {host} / 回的不是 JSON / 回话里少了 {key} / 回话的结构和上次不一样（少了 {keys}） / 没在时限内回话 | In the latest check ({time}), TikTok’s live-room service didn’t return the expected reply ({codes}). It may not affect your stream; before going live, click Start once to try it. / Couldn’t connect to {host} / The reply wasn’t JSON / The reply was missing {key} / The reply’s structure differs from last time (missing {keys}) / No reply in time | 2026-11-27（T7）。只写观察，不写原因（第八条）；{time} 是本地 MM-DD HH:MM，{codes} 用顿号/逗号连起来，HTTP 状态码写成 HTTP {n}、认不出的失败（异常类名）原样写，它们是数据。「不一定影响你这一场」是对中控的提醒，不是在说原因 |
| 199 | pipeline_flash_remind.py _flash_remind_text（闪购的四条持续提示 flash:self_stopped、flash:gone、flash:failing、flash:dialog，带 ×、手机不转发） | 闪购在 {time} 自己停了，闪购不会再自动续上。要继续，点顶栏的「闪购」，再点「开始」。 / 闪购没有回应，闪购不会再自动续上。请检查专用 Chrome 和闪购是否还开着。 / 闪购连续失败太多次，已暂停，闪购不会再自动续上。请去专用 Chrome 里看一眼闪购的面板。 / 专用 Chrome 里弹出了确认框，处理之前闪购不会续开。请核对后点确定或取消。 | Flash Sale stopped by itself at {time}, so Flash Sales won’t renew on their own. To continue, open Flash Sale in the top bar and click Start. / Flash Sale isn’t responding, so Flash Sales won’t renew on their own. Check that the dedicated Chrome and Flash Sale are still open. / Flash Sale paused after too many failures in a row, so Flash Sales won’t renew on their own. Check the Flash Sale panel in the dedicated Chrome. / A confirmation is waiting in the dedicated Chrome, and Flash Sales won’t renew until you answer it. Check it, then confirm or cancel. | 2026-11-27。先说对直播的影响（闪购不会再自动续上），再说能做的事；只写看到的，不猜原因（第八条）。{time} 是本地 HH:MM（闪购自己报的停下时刻）。术语照术语表：闪购 = Flash Sale、闪购 = Flash Sale、专用 Chrome = the dedicated Chrome、续开 = renew、开始 = Start。第 4 句同浮层里「专用 Chrome 里弹出了确认框……」（#14x）说的是同一件事，但这是另一句话，不共用 |
| 200 | index.html #flash-remind-card、app.js setFlashRemind（闪购卡片里的「闪购提醒」一小组，#199 那四条提示的总开关） | 闪购提醒 / 闪购不会再自动续上时，在窗口顶部出一条提醒 / 闪购自己停了、没有回应、连续失败太多次已暂停、专用 Chrome 里有确认框在等，这四种情况各出一条。不想看某一条，点它右边的关闭按钮收起；同一件事不会再出，下次再发生时才会再出。手机同看上不显示这些提醒。 / 摘要 开启、关闭 | Flash Sale Notices / Show a notice at the top when flash sales won’t renew on their own / One notice each when Flash Sale stops by itself, isn’t responding, pauses after too many failures in a row, or has a confirmation waiting in the dedicated Chrome. To hide one, click the Close button on its right. It won’t come back for the same event, only when it happens again. These notices don’t appear in Phone Viewing. / On, Off | 2026-12-01。界面上收起是那个关闭按钮（title 和 aria-label 是「关闭」/ Close），不写「知道了」（强复查 F 建议 5）。术语照术语表：闪购 = Flash Sale、闪购 = Flash Sale、专用 Chrome = the dedicated Chrome、续开 / 续上 = renew、手机同看 = Phone Viewing。摘要「开启 / 关闭」同违禁词报警那一行（settings-rows.js watchSummary） |
| 201 | recap.js recapRows、recapUsageText、recapNotes（每场回顾「翻译用量」那一行和它的页脚，只在这一场用过 Claude、正常收尾时有） | 翻译用量 / {名字} 至少 {n} 次，输入至少约 {in}、输出至少约 {out} token / {名字} 至少 {n} 次（用量没报上来） / Claude：用量没报上来 / 名字：Claude Haiku、Claude Sonnet、Claude 其它模型、Claude 模型复核 / 翻译用量只算拿到回应的请求，是这一场的下限，所以写「至少约」；不显示钱，账单请到各接口的后台看。 | Translation usage / {name}: at least 1 call, at least about {in} input and {out} output tokens（at least {n} calls, …） / {name}: at least 1 call (usage not reported)（at least {n} calls (usage not reported)） / Claude: usage not reported / Claude Haiku, Claude Sonnet, Claude (other model), Claude model review / Translation usage counts only requests that got a reply, so it’s a lower bound for this session (“at least about”). No cost is shown. Check each API’s billing page for charges. | 2026-12-01。数都是下限，带「至少」「约」；段与段之间用「 · 」，段序固定。中文数字 1 万起写「X.Y 万」（四舍五入一位），英文千位加逗号（§2.3），两臂都经 recapUsageNum(n, unit)，只差第二个参数（R2 要两臂引用的名字相同）。不写钱、不写「不花钱」。英文不用 provider（术语表「翻译引擎」一行），页脚拆成两句（§2.2） |

### K2. 卖家后台里的闪购面板（用户脚本 flash/tiktok-flash-sale-autoroll.user.js 自己画的那块）

2026-12-17（界面大改第四步）。面板的中文写死在脚本里，英文在脚本自己的英文表（`EN_TEXT` / `EN_PAT`）里，不走本程序的翻译。
照 §2.1 把按钮、分组标题、设置行名改成 Title Case，中文一个字不改。面板标题照旧写 Auto-restart（例外：照旧）。
引用这些名字的整句（说明、提示、日志）这一步不改，所以英文界面里暂时会有「按钮写 Read List、句子里引作 "Read list"」的不一致，留到合并时一起改。

| # | 位置 | 中文 | English（旧 → 新） | 备注 |
|---|---|---|---|---|
| C8 | renderApprovals 问题框标题（`.ask .h`）；英文表里认这句的那条正则 | 要你批准:{名字}（去掉开头的 🙋） | 🙋 Approval needed: {name} → Approval needed: {name} | 彩色 emoji 算第四种颜色，换成样式画的黄灯。日志那句照旧带 🙋（脚本回头读日志认 🙋 开头）。正则带不带 🙋 都认，带的照旧翻成带的 |
| C9 | Giveaway 分区的按钮 | 读取列表 | Read list → Read List | |
| C10 | 商品分区的按钮 | 加载全部商品 | Load all → Load All | |
| C11 | 批准详情里的按钮 | 清空批准 | Clear approvals → Clear Approvals | |
| C12 | 问题框的按钮（批准在左、它在右） | 不批准 | Don't approve → Don’t Approve | 弯撇号（§2.2） |
| C13 | 重新设置用 → 修改 里的按钮 | 临时使用 | Use for now → Use for Now | |
| C14 | 同上 | 保存为默认 | Save as default → Save as Default | |
| C15 | 批准那一栏的按钮 | 今天都批准(共 {n} 项) | Approve all for today ({n}) → Approve All for Today ({n}) | 表里单独的「今天都批准」同改 |
| C16 | 分组标题 | 续开设置 | Restart settings → Restart Settings | |
| C17 | 设置行名 | 重新设置用 | Re-setup values → Re-Setup Values | 带连字符的两部分都大写 |
| C18 | 设置行名 | 截止时间 | Cut-off time → Cut-Off Time | |
| — | 开关旁边的字 | 开 / 关 | On / Off | 字没改：从开关里面（9–10px）挪到开关左边，12px；禁用的开关照旧不写字 |

---

## 4. 布局风险

> **新界面（状态条 + 状态行 + 字幕区 + 停靠栏）起，4.1、4.2、4.4 讲的旧顶栏（`.topbar`、`.brand`、`.controls`、「Aa」、顶栏上的浮窗和闪购按钮）已经没了，那几节只留作历史，数字不再有效；4.3 里讲顶栏余量的几条（R1 一类）同样已废。现行的宽度表和规则在 §4.5，数字都是页面扫描（`tests/test_i18n_dom.py`，场景 `tests/i18n_dom/layout_scenarios.py`）量出来的。**

### 4.1 默认窗口 1000×760，直播中的顶栏逐项宽度（旧顶栏，已废）

场景就是截图 4：直播中，选了品牌，2 台手机在看，报警关（默认）。
顶栏布局规则（style.css:199–389）：

- `.controls` 设了 `flex:none`，不缩也不折行；
- 左边 `.brand` 可以缩：品牌标签先缩（`flex-shrink:2`，最小 48px），再缩状态胶囊（省略号）；
- ≤1100px 时「手机同看」只剩图标加人数；直播中 ≤1080px 时隐藏「字幕译成」四个字（首页一直露出，见 §4.2 最后一条）；≤600px 才允许折行。

| 项 | 中文 px | 英文 px（推荐方案） | 说明 |
|---|---:|---:|---|
| 左右内边距 16+16 | 32 | 32 | |
| `.brand` 和 `.controls` 之间的 gap | 16 | 16 | |
| 状态胶囊（点 + 文字 + 内边距） | 170 | 159 | “Live · @demo_lilatrelli” 比中文还窄 |
| gap | 8 | 8 | |
| 品牌标签（上限 160） | 143 | 154 | “Brand · Estrella Mar Sur” |
| 「字幕译成」下拉 | 144 | 144 | 选项都是各语言的自称，**不受界面语言影响**。这一列是 2026-10-20 以前 13 种时量的，最宽的一项是 “Bahasa Indonesia”。现在只列四种，下拉是 116（G10 实测）；设置里存着四种以外的语言时会补一项，最宽的补出来的仍是 Bahasa Indonesia，回到 144。所以本表按 144 算的是上限。直播中的 G10 两种都量：`live-full@宽度`、`live-float@宽度` 等目标是 en（116），同名加 `-extra` 的目标是 id（144，下拉补了一项并选中它） |
| 字号控件（小 A + 滑块 + 大 A + 左右 margin） | 146 | 146 | 如果英文版隐藏两个 A，这里是 112 |
| 清空字幕 | 76 | **56**（Clear） | “Clear Captions” 要 114 |
| 手机同看（图标 + 人数） | 40 | 40 | 没有文字，不受影响 |
| 换主播（+16 右 margin） | 63+16 | **126**+16（Switch Streamer） | “Switch Streamer…” 要 137；“Change Streamer” 要 131 |
| 停止 | 50 | 55 | |
| controls 内部 5 个 gap | 40 | 40 | |
| **controls 合计** | **575** | **623** | |
| 左侧可用宽度 = 1000 − 48 − controls | 377 | 329 | |
| 左侧需要（胶囊 + 8 + 品牌标签） | 321 | 321 | |
| **余量** | **+56** | **+8** | |

几种方案对比：

| 方案 | controls | 余量 | 结果 |
|---|---:|---:|---|
| Clear + Switch Streamer（推荐） | 623 | +8 | 一行放下，但只剩 8px，和估算误差差不多 |
| 推荐方案 + 英文版在 ≤1100px 隐藏两个 A（纯装饰，`aria-hidden`） | 589 | **+42** | 稳。README 截图建议用这个 |
| Clear Captions + Switch Streamer | 681 | −50 | 品牌标签被压到约 104px，变成 “Brand · Estre…” |
| Clear Captions + Switch Streamer… | 692 | −61 | 同上，更糟 |
| 再打开报警（多一个 “Alerts on” 标签，74+8） | — | 推荐方案 −74；隐藏 A 后 −40 | 品牌标签被压到约 80–114px。中文版同样场景是 −4 |
| 连接中（还没有字幕，Clear 隐藏） | 559 | 胶囊变成 211 后仍有 +20 | 放得下 |

### 4.2 其它宽度区间（旧顶栏，已废）

- **1081–1100px**：标签露出来（当时是 Translate to，+80；现在的 Captions in 窄 6px）。controls 703，左侧可用 330，**刚好放下**（+9）。
- **1101–1199px（英文专属风险）**：「手机同看」按钮露出文字。
  - 宽度从 40 变成 145（“Phone Viewing · 2”）；打开但没人看时（“Phone Viewing · On”）是 154。
  - 1101px 时 controls 808，左侧只剩 245，品牌标签被压到约 78px。
  - 中文版同一宽度 controls 718，余量还有 +14。
  - **建议**：英文版把这条断点从 1100 挪到 1200，可以写成 `html[lang="en"]` 作用域下的规则，
    即 ≤1199px 时只留图标。1200px 时 controls 817，可用 335，放得下。
- **「浮窗」按钮（桌面应用窗口模式的直播中）**：多一颗 28px 的图标按钮，加间距 8px，顶栏多 36px。1000px 时英文版品牌标签只有
  约 25px 余量（G10 的下限 100px），所以按钮露出时 `body.has-float-btn` 把字号滑块从 96px 收到 72px（<1400px），省回 24px；
  英文版文字窄于 1400px 视觉隐藏（读屏照念）。G10 的 `live-float@宽度` 场景用同一组下限量这个真实的顶栏，`live-float-extra@宽度` 再量一遍下拉最宽（144px）的样子。
- **中文版的「浮窗」两个字（用户 2026-10-16 定：「中文尽量显示字」）**：放得下就露字，放不下才退回只有图标；英文版不动。
  - **做法：窄于 1400px 时去掉图标、只留文字。** 图标加文字是 63px（7 + 16 + 4 + 26 + 10），比只有图标的 28px 多 35px，
    默认窗口上只剩 +9px 的余量（见下表「图标 + 字」）；只留字、左右内边距各 10px 是 46px，只多 18px。
    「浮窗」是两个 13px 的汉字，26px（同「换主播」63px = 39 + 24 的量法）。≥1400px 照旧图标加文字。
  - **样式**（`style.css`，`html[lang^="zh"] body:not(.has-alert-tag) #float-btn`，`tests/test_i18n_layout_css.py` 钉住不会漏到英文页）：
    1000–1100px 和 1140–1399px 两段露字；其余宽度、以及「报警开」标签亮着时，仍是只有图标。
    标签在 `.brand` 里、按钮在 `.controls` 里，样式选不到，所以 `updateAlertModeTag` 顺手给 `body` 加 `has-alert-tag`
    （同 `has-float-btn` 的做法，不用 `:has()`）。可访问名称不动：按钮的 `title`、`data-en-title` 和 `.btn-label` 里的文字照旧，
    文字不露出时只是视觉隐藏。
  - **余量**（正数 = 品牌标签还够宽、状态胶囊不被挤；负数时品牌标签和状态胶囊按 2:1 分摊，主播名先被截，
    中文页没有英文页那条 `flex-shrink:1000`，规格要求中文版面不动）。基线是 §4.1 的中文列，品牌标签 143px，报警关，
    有浮窗按钮的三列都已计入字号滑块 96 → 72px（−24）：

    | 窗口宽 | 没有浮窗按钮 | 只有图标（+36 −24） | 图标 + 字（再 +35） | 只有字（再 +18，采用） |
    |---:|---:|---:|---:|---:|
    | 1000 | +56 | +44 | **+9** | **+26** |
    | 1080 | +136 | +124 | +89 | +106 |
    | 1081（「字幕译成」露出，+80） | +57 | +45 | +10 | +27 |
    | 1100 | +76 | +64 | +29 | +46 |
    | 1101（「手机同看」露出文字，+63） | +14 | +2 | −33 | **−16** |
    | 1117 | +30 | +18 | −17 | 0 |
    | 1140 | +53 | +41 | +6 | **+23** |
    | 1399 | +312 | +300 | +265 | +282 |

  - **所以范围是 1000–1100px 和 1140–1399px。** 1000px 是默认窗口，也是 G10 量的最窄一档；更窄的没量过（估算里要到 974px 才降到 0），所以不露字。
    1101–1139px 这一小段「手机同看」刚露出文字（+63px），按钮带字在 1117px 才回到 0，再留一份估算误差（§4.1 说约 8px）加一点，
    所以仍是只有图标；1140px 起 +23px，把握和 1000px 的 +26px 相当。
  - **报警标签亮着就不加字。** 中文「报警开」是 3 × 12 + 16 = 52px，加间距 8px，占 60px：1000px 时只有图标就已经 −16px，
    加字是 −34px。这是这个分支原来就有的情况（浮窗按钮只有图标时，中文 1000px 报警开着是 −16px，主播名最多被截约 6px），
    不是这次引入的；报警目前搁置（默认关），所以这里没有去改版面，只是不让它更糟，**也没有断言它**：
    G10 的 `live-float-zh@1000` 只断言顶栏不溢出、字没露出、品牌标签 ≥100px。
  - **G10**：`live-float-zh-quiet@宽度`（报警关、品牌 “Estrella Mar Sur”，和上表同一个基线）和目标在四种以外、下拉 144px 的 `live-float-zh-quiet-extra@宽度`（上表就是按 144 算的）在 1000、1100、1101、1140、1399、1400px
    量：顶栏不溢出、状态字不被截、品牌标签下限同英文（1000px ≥100，1101–1199px ≥120）、「浮窗」两个字和图标露不露出符合上表、
    只有字的按钮宽度 40–52px。1101–1139px 这一段样式不变、越宽余量越多，最紧的是 1101，所以 1117、1139 不另量。
    `live-float-zh@1000`（和 `live-float-zh-extra@1000`）是满编（报警开、长品牌名）的那一档。**这些宽度只在 CI 的 macOS 跑器上量，
    写这条时没有量过**：1140px（+23）和 1000px（+26）若实测偏窄几个像素，可调的是内边距（10 → 8px，省 4px）和 1140 这个起点。
- **「闪购」按钮和「Aa」（2026-10-27，装了闪购才有，首页和直播中都在）**：多一颗 28px 的图标按钮，加间距 8px，顶栏多 36px。
  按原来的余量（英文 `live-float-extra@1000` 只剩约 13px、中文 `live-float-zh-quiet-extra@1101` 约 +2px）放不下，所以同一个改动里把宽度补回来：
  - **做法（用户定的方案甲）**：有闪购按钮（`body.has-flash-btn`）、窗口窄于 1400px 时，字号控件收成一颗 28px 的「Aa」（`#font-btn`），
    点开的小浮层就是原来的字号控件（`label#font-ctl` 原地改成浮层样式，两个 A 都露出来，滑条 160px）。英文 ≤1199px 字号控件是 72 + 16 = 88px，
    中文是约 107 + 16 = 123px，换成 28px：英文净省约 24px、中文约 59px。首页和 ≤720px 不显示（同原来的字号控件）。宽窗口、没装闪购时一切照旧。
  - **按钮上的字**：中文 1000–1399px 只露「闪购」两个字、不带图标（46px，照「浮窗」的做法；「报警开」标签亮着时不露字），1400px 起图标加字（63px）。
    英文窄于 1600px 只有图标：1400px 起「Aa」退场、字号控件（130px）回到顶栏，Flash Sale 再露出来（按钮约 100px）的话，
    `live-flash@1400` 的品牌标签只剩 82px、`live-flash-extra@1400` 54px；只有图标时是 154 / 126px。
  - **余量**（G10 装置在本机 macOS 实测，无头 Chrome，场景照 G10 原样；正数 = `.brand` 和 `.controls` 之间还空着多少像素，
    负数 = 品牌标签、状态字一共被挤掉多少。`live-float*` 是同一个场景没有闪购按钮的样子，作对照）：

    | 窗口宽 | live-float | live-flash | live-float-extra | live-flash-extra | 说明 |
    |---:|---:|---:|---:|---:|---|
    | 1000 | −18.5（品牌 141.5） | **+5.4**（160） | −46.5（113.5） | −22.6（**137.4**） | G10 下限 100 |
    | 1100 | +7.5 | +31.3 | −20.5（139.5） | +3.3 | |
    | 1101 | +16.5 | +32.3 | −11.5（148.5） | +4.3 | G10 下限 120 |
    | 1199 | +106.5 | +130.3 | +78.5 | +102.3 | |
    | 1200 | −34.5（125.5） | +23.9 | −62.5（97.5） | −4.1（155.9） | |
    | 1400 | — | −6.2（153.8） | — | −34.2（125.8） | 「Aa」退场；英文只有图标。新加的下限 120 |
    | 1600 | — | +122 | — | +94 | 英文露出 Flash Sale |

    | 窗口宽 | live-float-zh-quiet | live-flash-zh-quiet | live-float-zh-quiet-extra | live-flash-zh-quiet-extra |
    |---:|---:|---:|---:|---:|
    | 1000 | +57.4 | +97.7 | +29.4 | +69.7 |
    | 1100 | +99.4 | +139.7 | +71.4 | +111.7 |
    | 1101 | +41.9 | +74.2 | +13.9 | **+46.2** |
    | 1140 | +54.9 | +95.2 | +26.9 | +67.2 |
    | 1399 | +313.9 | +354.2 | +285.9 | +326.2 |
    | 1400 | +273.9 | +202.9 | +245.9 | +174.9 |

    中文满编（报警开、长品牌名）1000px：`live-float-zh` −2.5（状态字被截 2.5px，§4.2「浮窗」那条记的 −4px 那一档）、`live-flash-zh` **+55.8**；
    `-extra` −30.5 对 **+27.8**。首页 `home-flash@1000/860/720` 比 `home-idle` 少 36px，`home-flash-zh@1000` 露字少 54px，最窄的 720px 还空着约 361px。
    中文露字的这一列已经计入「闪购」两个字（比只有图标多 18px）。各档都比没有闪购按钮时宽松，所以「浮窗」两个字的露法（`ZH_FLOAT_SHAPE`）一点没动。
  - **G10**：`live-flash@宽度`、`live-flash-extra@宽度`（进 `LIVE_BASES`，下限一条没放宽，另加 1400、1600 两档，1400、1600 品牌标签 ≥120）、
    `live-flash-zh@1000`、`live-flash-zh-extra@1000`（进 `ZH_FULL_BASES`）、`live-flash-zh-quiet@宽度` 和 `-extra`（进 `ZH_QUIET_BASES`，六档，
    「浮窗」露法同不带闪购的）、`home-flash@宽度`、`home-flash-zh@宽度`（`HOME_WIDTHS`）。另查：闪购按钮露出、「Aa」窄于 1400px 时约 28px、
    字号控件收起，1400px 起反过来；按钮上的字和图标露不露符合上面的规则；闪购写的中文记录落在 `i18n-data` 里、标题在 `translate="no"` 里。
    `live-flash`、`home-flash` 进 `DESKTOP_EN`，扫漏翻。上表是写这条时在本机量的（2026-10-27），CI 的 dom-scan 跑同一组断言。
- **≤860 / ≤720 / ≤600**：两种语言都靠现有断点逐级收起，英文版不会更糟。
  600px 以下本来就允许折行。
- **首页的「字幕译成」标签（用户 2026-10-20）**：首页（`body.home`：待机、已结束、出错）在任何宽度都露出这四个字 / Captions in，
  直播中仍是 ≤1080px 才省掉。起因是用户在默认 1000px 的首页只看到一个写着「中文（简体）」的下拉，把它当成了界面语言。
  首页顶栏只有状态胶囊、标签、下拉、「手机同看」图标（停止后还有「清空字幕」），没有字号滑块、品牌标签和换主播：
  G10 实测标签英文 68px、中文 52px，下拉 116px（补了 Bahasa Indonesia 时 144px），1000 / 860 / 720px 三档都不溢出。
  G10 的 `home-idle@宽度`（英文，目标 en）和 `home-zh@宽度`（中文，目标是四种以外的 id，下拉补了一项并选中它）钉着。

### 4.3 风险清单（按优先级；讲顶栏余量的几条是旧顶栏，已废）

**P1：影响默认窗口或 README 截图**

- **R1 直播顶栏只有 8px 余量。**
  - 清空字幕用 “Clear”（tooltip 写 “Clear caption history”；aria-label 不另写，原因见 §1.3），
    换主播用 “Switch Streamer”，不要加省略号。
  - 英文版在 ≤1100px 隐藏字号控件的两个 A，余量能到 42px。
  - 不要用 “Clear Captions”、“Viewer Comments”、“Start Translating” 这类长写法。
- **R2 1101–1199px 区间品牌标签被压扁。** 手机同看按钮露出文字的断点，英文版改到 1200，见 §4.2。
- **R3 换主播的确认按钮会溢出（中文版已经有这个问题）。**
  - `#switch-confirm` 是 `width:100%`，而 `.btn` 设了 `white-space:nowrap`。浮层内宽只有 388px。
  - 中文武装态「再点一次：改听 @tiendademo101（停止监听 @demo_lilatrelli）」估算 415px，**现在就会溢出**。
  - 英文改成 “Click Again to Switch to @B”，TikTok 用户名最长 24 字符时约 335px，放得下。
  - 建议再加一道 CSS 保险：`#switch-confirm { white-space: normal; height: auto; min-height: 36px; }`，两种语言都受益。
- **R4 手机页的状态胶囊不会缩。**（2026-12-17 新界面：胶囊换成顶栏第二行，独占一行、带省略号；被拒的几种只写前半句，整句在取景框里，见 §4.6）
  - viewer.css 里 `.status-pill` 没设 `min-width:0`，`.conn-text` 是 `nowrap` 而且没有省略号。
  - 如果把 “Link expired. Ask the operator for a new QR code.” 放进胶囊，宽度是 305+32=337px，320px 宽的手机上会横向溢出。
  - 用 #122–#125 的短写法（最长约 222px），并给 `.conn-text` 加上省略号。

**P2：界面能用，但会难看或截断**

- **R5 自检列表的名字列不齐。**
  - `.sc-name` 是 `min-width:96px; flex:none`。英文名最长的是 Speech Recognition 120px、
    Translation Engine 110px、Stream Lookup 90px。
  - 超过 96px 的那几行，右边的 detail 起点会往右跳。
  - 英文版改成 `min-width:128px`（或者整个列表改用 grid）。
- **R6 “Alerts on” 标签。** 74px 且 `flex:none`，一出现就把品牌标签压到大约一半宽。
  - 默认是关的，而且报警目前搁置，所以只列为 P2。
  - 可以改成只有铃铛图标的胶囊（22px），完整文字放进 title 和 aria-label：“Banned-term alerts are on”。
- **R7 离线时的状态胶囊。** 完整写成 “Reconnecting to local service…” 要 185px，会跟品牌标签抢位置。
  胶囊里只写 “Reconnecting…”，完整说明交给横幅（#116）。
- **R8 底部延迟统计行会折行。** 已不适用：2026-10-15 这一行删了。
- **R9 开始页的选项行可能折行。**
  - 英文宽度：`Spoken language` 104 + 下拉 199 + 间距 24 + `Brand` 36 + 品牌下拉 119–220 + 文件夹按钮，合计 552–653px。容器是 600px。
  - 品牌名超过约 18 个字符时，品牌那一组会折到第二行。
  - 折行本身是体面的（`flex-wrap`），不算 bug。中文版不会折行。Estrella Mar Sur 放得下。
- **R10 弹幕状态按字符数截断。**
  - app.js:1342/1353 在 80 个字符处截断再补 “…”。
  - 80 个英文字符的像素宽度不到 80 个汉字的一半，而同样的信息英文要多写 1.5–2 倍。结果英文的后端说明会在一半的地方被截掉。
  - 改成按 CSS 宽度截断（比如限制两行），或者英文版放宽到约 140 个字符。
- **R11 翻译引擎那一行的摘要被截断。**
  - 额度摘要按长写法 “(about 3 hr left at current pace)” 约 395px，加上行名 119px，超过 504px 的可用宽度。
  - 用短写法 “(~{h} hr left)”（#62）。
- **R12 Windows 上的字体。**
  - `body` 的字体栈是 `-apple-system, …, "PingFang SC", "Helvetica Neue", "Hiragino Sans GB", "Microsoft YaHei", …, system-ui`。
  - 在 Windows 上，前面几个都不存在，会先落到 **Microsoft YaHei**，英文就用雅黑自带的拉丁字形渲染：更宽，也不是 Segoe UI 的样子。
  - 英文版给 `html[lang="en"] body` 一个把 `"Segoe UI", system-ui` 放在 CJK 字体前面的字体栈。

**P3：不影响宽度，但要一起改，不然会露馅**

- **R13 `lang` 属性写死了。** `<html lang="zh-CN">` 在 index.html:2 和 viewer.html:2 都是写死的，要随界面语言改。
  它影响读屏的发音，也影响浏览器按什么语言挑字形和标点。
- **R14 窗口标题的正则。** `isAlertTitle` 的正则只认中文标题。标题改成英文后就认不出来，后台报警后标题恢复不了（见 #2）。
  改成与语言无关：取出开头的 `(n) `，再与当前语言的 `alertTitle(n)` 比较；一次页面生命周期里语言不变。
- **R15 file:// 提示。** index.html:537 的内联脚本在 i18n 机制加载之前就执行了，中英两段并列显示，不做语言判断（见 #8）。
- **R16 系统层的名字。** Dock、菜单栏里的程序名来自 Info.plist 的 `CFBundleName`，原来写死的是中文。
  - 已按 spec §8.6 落地（提交 N1）：加了 `en.lproj/InfoPlist.strings` 和 `zh-Hans.lproj/InfoPlist.strings`，
    系统按系统语言显示；访达照旧显示文件名（不设 `LSHasLocalizedDisplayName`）。
  - 09-29 复审补了 `zh-Hant.lproj`（内容同样是简体的「LiveCueDesk」）：只有两份时，繁体中文系统
    （zh-Hant、zh-TW、zh-HK）上 macOS 挑 en，Dock 显示英文名，界面却是中文。
  - 苹果建议 `CFBundleName` 不超过 15 个字符。“LiveCueDesk” 有 22 个字符。
    最初的建议是菜单栏名用 “Live Translator”（刚好 15 个）、`CFBundleDisplayName` 保留全名；
    N1 按 spec §8.6 两个键都用全名，与窗口标题、通知里的程序名一致。菜单栏里放不放得下要真机看。
- **R17 退出确认框的语言。**（最初的结论作废）pywebview ≥6 的 `window.localization` 是窗口自己的一份字典，
  关窗那一刻才读。切换语言后页面经 JS 桥通知窗口，原地更新这份字典，确认框当场就换。
  只有 pywebview 5 没有这份字典，才要重启后生效。设置行下面不用写说明。
- **R18 所有「HTML 初始值 = JS 兜底值」的成对字符串（† 标记的那些），两边要一起改。**
  比如 #25、#44、#59、#78、#83、#85、#94。
  漏改一边的话，页面刚加载、JS 还没接管的那一瞬间会露出另一种语言，README 截图正好可能截到这一刻。
- **R19 这些地方是换行或自适应的，英文变长也不用改 CSS。**
  更新条会换行；报警条目头部会换行；提示条和横幅会换行；
  手机同看浮层是 480 宽（按钮排法和中文一样）；
  Comments 标题栏里，状态会折到第二行，截图 4 的中文版就是这样；
  磁盘删除按钮英文 159px、中文 163px，一样宽；
  悬浮的 “Jump to Latest” 和 “Comments” 也没问题。

### 4.4 落地与实测（提交 L1，2026-09-29）（旧顶栏，已废）

上面 §4.1 的估算按「报警关」算。G10 的 `live-full` 场景是满编（主播 + 报警开 + 品牌 + 2 人在看），
PR #69 的 CI dom-scan（macOS 跑器）截图逐项量出来：状态胶囊 154px（其中 “Live · @demo_lilatrelli” 123）、
“Alerts on” 68、品牌标签上限 160；1101px 时控件区 808（“Phone Viewing · 2” 147，两个 A 连间距 34）。
按比例分摊负空间，五档宽度下主播名都被截（只剩 72–103px），1101px 时品牌标签只剩 58px。

L1 的做法（`style.css`、`viewer.css`，英文专属的一律挂在 `html[lang="en"]` 下，`tests/test_i18n_layout_css.py` 静态钉住）：

| 规则 | 作用范围 | 效果 |
|---|---|---|
| 品牌标签 `flex-shrink: 1000` | 英文 | 品牌标签缩到 48px 之前，主播名不让。报警标签照旧不缩（R6 不做） |
| 收起两个 A：**≤1199px**（R1 原写 ≤1100） | 英文 | 只到 1100 的话，1101px 时品牌标签只分到约 114px |
| 「手机同看」只留图标：1101–1199px（R2） | 英文 | 中文仍在 1100/1101 |
| `#switch-confirm` 可以折行（R3） | 两种语言 | 中文武装态不再溢出；单行时样子不变 |
| `.sc-name` 最小 128px（R5） | 英文 | |
| 字体栈把 Segoe UI 提前（R12）；同看页另加 Roboto | 英文 | macOS 上不变 |
| 同看页胶囊 `min-width:0`、`.conn-text` 省略号（R4） | 两种语言 | 防以后的长文案 |
| 弹幕状态交给 CSS 截断，**最多 6 行**（R10） | 两种语言 | 状态行只有约 175–190px 宽：两行只放得下约 28 个汉字、60 个英文字符，比原来的 80 个字符还少；6 行约等于原来的 80 个汉字，英文约 180 个字符 |

按上面的量法算，英文满编时品牌标签宽度：1000px 约 125、1100/1101px 约 148、1199px 160、1200px 约 106（此时两条英文断点都不生效），
主播名在这五档都完整。860/720px 两档品牌标签缩到 48px 后主播名才开始截，顶栏不溢出。

G10 的手机场景改经 DevTools 协议定视口（`Emulation.setDeviceMetricsOverride`）：macOS 的新无头模式里
`--window-size` 窄不过约 500px，页面按 500 排版、截图只截左边 390px。PR #69 的 `phone-*.png` 右边被裁就是这样来的
（截图底部居中的那行说明左边从 34px 起、右边伸出截图外，按 390 排版的话应当左右对称；底栏右对齐的提示音按钮整颗不见）。
改完以后 `test_phone_status_pill_stays_on_screen` 先核对视口真是 390 宽，再量胶囊。

### 4.5 新界面的版面宽度表（页面扫描量出来的）

**量法**：无头 Chrome 经 DevTools 把视口定死，每个断点两侧各一档——599/600、859/860、959/960、1199/1200——再加网页里其它用窗口宽度写的分界两侧（619/620、659/660、719/720、979/980、999/1000），加默认 1200×800、原来的默认 1000×760 和最小 420×480（高 480；其余 760，1200 那档 800）；中英文都量；各一份「平常数据」（15 字符账号、2 人在看、3 条报警、已停止 1 个、已播 01:15）和「最坏数据」（24 字符账号 `demo_luna_lumaflor_store`、12 人在看、11 条报警、已停止 14、浮窗开着、最长品牌名、下拉补一项 Bahasa Indonesia、报警和闪购都在要处理的状态、已播 38 小时多）。场景名 `strip-base@宽x高`、`strip-worst@宽x高`（中文加 `-zh`）。

**各档的样子**（`style.css`「各档宽度」一节）：

| 宽度 | 品牌 | 小格 | 换主播 | 状态条 |
|---|---|---|---|---|
| ≥1200 | 在状态条（先缩，最小 48px） | 简称 + 灯 + 状态字 | 带字 | 一行 52px |
| 960–1199 | 在字幕区标题行 | 简称 + 灯 + 数字（没有数字的只有灯） | 带字 | 一行 |
| 860–959 | 同上 | 同上 | 只剩图标 | 一行 |
| 600–859 | 同上 | 图标 + 灯 | 只剩图标 | 一行 |
| <600 | 同上 | 图标 + 灯 | 只剩图标 | 两行 88px：状态一行，小格和停止一行 |

**余量**（= 小格左边 − 状态区右边 − 固定间距 8；≥1200 品牌先缩，余量记 0，看品牌那列；<600 两行没有这个量）。单位 px：

| 窗口宽 | 平常·英 余量 | 平常·中 余量 | 最坏·英 余量 | 最坏·中 余量 | 最坏·英 主播名露出 / 全长 | 最坏·中 主播名露出 / 全长 | 小格区宽 英 / 中（最坏） |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 420 | — | — | — | — | 195.7 / 195.7 | 195.7 / 195.7 | 204 / 204 |
| 599 | — | — | — | — | 195.7 / 195.7 | 195.7 / 195.7 | 204 / 204 |
| 600 | 0 | 0 | 0 | 0 | 100 / 195.7 | 90.2 / 195.7 | 182 / 182 |
| 619 | 0 | 0 | 0 | 0 | 119 / 195.7 | 109.2 / 195.7 | 182 / 182 |
| 620 | 0 | 0 | 0 | 0 | 120 / 195.7 | 110.2 / 195.7 | 182 / 182 |
| 659 | 33.7 | 24 | 0 | 0 | 159 / 195.7 | 149.2 / 195.7 | 182 / 182 |
| 660 | 34.7 | 25 | 0 | 0 | 160 / 195.7 | 150.2 / 195.7 | 182 / 182 |
| 719 | 93.7 | 84 | 23.3 | 13.5 | 195.7 / 195.7 | 195.7 / 195.7 | 182 / 182 |
| 720 | 56.7 | 47 | 0 | 0 | 182 / 195.7 | 172.2 / 195.7 | 204 / 204 |
| 859 | 195.7 | 186 | 125.3 | 115.5 | 195.7 / 195.7 | 195.7 / 195.7 | 204 / 204 |
| 860 | 95.9 | 121.5 | 2 | 27.6 | 195.7 / 195.7 | 195.7 / 195.7 | 344.3 / 309 |
| 959 | 194.9 | 220.5 | 101 | 126.6 | 195.7 / 195.7 | 195.7 / 195.7 | 344.3 / 309 |
| 960 | 97.6 | 186.5 | 3.7 | 92.6 | 195.7 / 195.7 | 195.7 / 195.7 | 344.3 / 309 |
| 979 | 116.6 | 205.5 | 22.7 | 111.6 | 195.7 / 195.7 | 195.7 / 195.7 | 344.3 / 309 |
| 980 | 117.6 | 206.5 | 23.7 | 112.6 | 195.7 / 195.7 | 195.7 / 195.7 | 344.3 / 309 |
| 999 | 136.6 | 225.5 | 42.7 | 131.6 | 195.7 / 195.7 | 195.7 / 195.7 | 344.3 / 309 |
| 1000 | 137.6 | 226.5 | 43.7 | 132.6 | 195.7 / 195.7 | 195.7 / 195.7 | 344.3 / 309 |
| 1199 | 336.6 | 425.5 | 242.7 | 331.6 | 195.7 / 195.7 | 195.7 / 195.7 | 344.3 / 309 |
| 1200 | 0 | 85.2 | 0 | 0 | 195.7 / 195.7 | 195.7 / 195.7 | 530.8 / 478.5 |

- 1200 档品牌标签宽：平常 英 118.3 / 中 141；最坏 英 48（缩到最小）/ 中 137.2。最坏数据下 1200 英文主播名被省略号截到 178.8px。
- 主播名「露出的宽度」的下限：600–859 是 **72px**（设计 HANDOFF「600–859: … handle floor 72px」），其余档 120px（v1-decisions §1）。600 档最坏数据英 100 / 中 90.2（直播中的状态词「直播中 / Live」照写，600–719 只收闲处让出 38px，见 style.css 注释），620 档 120 / 110.2，659/660 两档最坏数据英 159–160 / 中 149–150，都在下限之上。
- 1000 档要求余量 ≥40px：平常数据英 137.6、中 226.5；最坏数据英 43.7、中 132.6（在 860–1199 档状态条两边内边距收到 12 之后）。
- 字幕区标题行（<1200 品牌写在这里）：一行和两行的分界在窗口 660 / 1000（860–999 或窄于 660 折两行）；最坏数据主播名等宽 180.6px，一行放得下的下限就在这两处，扫描夹着 619/620、659/660、719/720、979/980、999/1000 两侧量。品牌在标题行里有 64px 的下限（`.stage-brand` 的 `min-width`），最坏数据下 660 档 122.6、1000 档 116.6。

**页面扫描里钉着的规则**（`tests/test_i18n_dom.py`）：

| 规则 | 对象 | 场景 | 宽度 |
|---|---|---|---|
| 整页不横向溢出；状态条高 52（<600 为 88）、不溢出 | `#strip`、文档 | strip-base、strip-worst，中英 | 全部十档 |
| 状态区、小格、换主播和停止彼此不重叠、都在窗口里（<600 两行分开） | `.strip-status`、`.chips`、`.strip-actions` | 同上 | 全部 |
| 余量 ≥ 0；1000 档 ≥ 40px | 同上 | 同上 | 全部；1000 |
| 状态字不被省略号截（只许主播名截，露出 ≥120px，600–859 是 72px；平常数据 ≥860 一点不许截；直播中的状态词写出来、字号不是 0） | `#status-text`、`#status-text [translate=no]` | 同上 | 全部 |
| 停止、换主播、四颗小格在窗口里、点得到（中心点上最上面的就是它） | `#stop-btn`、`#switch-btn`、`#*-btn` | 同上 | 全部 |
| 各档小格的样子（≥1200 简称 + 字、860–1199 简称 + 数字、<860 图标）；换主播 ≥960 带字、更窄只剩图标 | `.chip-name`、`.chip-state`、`.chip-n`、`.i` | 同上 | 全部 |
| 品牌 ≥1200 在状态条（≥48px），更窄在字幕区标题行（露出 ≥64px） | `#active-brand-tag`、`#stage-brand` | 同上 | 全部 |
| 已播时长在状态词后面（最坏数据是两位数小时） | `#status-text .elapsed` | 同上 | 全部 |
| 字幕区标题行不溢出；下拉、字号滑块点得到；「Aa」不露；主播名完整；最坏数据下拉是最宽的样子（≥140px） | `.stage-head`、`#target-lang`、`#font-ctl`、`#stage-handle` | 同上 | 全部 |
| 当前字幕：`#live-bar` 最后一行（原文和角标行）底边 ≤ 字幕区 `#stage` 底边、在窗口里、没被取景框裁掉 | `#live-bar`、`#stage`、`#live-frame` | `bar@…`：短句、超长句、译文晚到、状态行展开、字号最大 | 1000×760、1200×800、720×760、420×480（中文 1000×760、420×480） |
| 往上翻历史再来新句不被拽回（scrollTop 不动、「回到最新」露出）；在底下照样跟 | `#history`、`#jump-latest` | `scroll@…` | 1200×800、1000×760、420×480 |
| 状态行：收着一条、「另有 N 条」；展开后各条不重叠、字不超出自己的框、容器 ≤ 窗口四成、能滚到底；「收起」、每条的 ×、「标为已看」点得到；精确命中排最前；<860 变体汇总一条 | `#conditions`、`.cond`、`#cond-toggle`、`.incident-close`、`.alert-line` | `cond-many@…`、`cond-one@…` | 1200×800、420×480 |
| 停靠栏三格全开、窗口 600 高：弹幕列表 ≥160、报警和闪购内容区 ≥96、整栏滚到底 | `#comment-list`、`#alert-body`、`#flash-panel`、`#dock` / `#app-body` | `dock@…` | 1000、1200、860、720、420 宽 × 600 高 |
| 整列面板：≥860 盖住停靠栏那一列、不盖字幕区；<860 在状态行（没有时状态条）下面整宽，按内容高、最高到 `#app-body-wrap` 的底（直播是窗口底、首页是页脚上沿），放不下时到底并在里面滚，底边发丝线 | `#share-panel`、`#switch-panel`、首页的 `#dock` | `sheet-share/switch/home-flash@…`、`sheet-red-*`、`sheet-home-cond-*` | 1200×800、860、859、720×760、420×480 |
| 窄于 860 状态行有红条时开手机同看 / 换主播：红条整条露在面板上面、点得到；720×760 取景框（连抬头）不被盖；`.body` 滚到底面板不动 | `.alert-line`、`#live-frame`、`.frame-head`、`#app-body` | `sheet-red-share/switch@…` | 720×760、420×480，中英 |
| 面板先开着、红条后来：状态行出现、红条点得到，面板往下让出状态行那么高 | 同上 | `sheet-late-share/switch@…` | 720×760、420×480 |
| 首页窄窗口：闪购、上一场报警的整列面板在状态行（有新版本）下面，不盖它 | 首页的 `#dock`、`#conditions` | `sheet-home-cond-flash/alerts@…` | 859×760、420×480，中英 |
| 当前字幕顶上 24px 渐隐：短句、两行句（大字两行、原文一行）、字号最大的短句，第一行大字离 `#live-bar` 顶边 ≥24px；长句时抬头那一行整个在条子上面；历史上下两头 24px 渐隐，在底下跟着时最新一条的字离历史底边 ≥24px | `#live-bar`、`#live-translated`、`.frame-head`、`#history` | `fade@…` | 1200×800、1000×760、720×760、420×480 |
| 换主播确认按钮武装后（「再点一次：改听 @B（停止监听 @A）」）不被截；平常、最坏（两个 24 字符账号）各一份 | `#switch-confirm` | `sheet-armed-base/worst@…` | 420、599、600、720、859、860、960、1000、1200 |
| 停止点一下变「再点停止」，按钮宽度和旁边的东西一点不挪 | `#stop-btn`、`#stop-armed` | `stop@…` | 1200×800、1000×760、420×480 |
| 断线：第 1 秒起 `body.reconnecting`、满 20 秒 `body.offline`、红的一条、总灯红，按钮置灰 | `body`、`#stop-btn`、`#strip-mark` | `offline@…`（真等 20 秒） | 1200×800、420×480 |

故意改坏网页样式、确认上面每一类规则会红的记录在 `step2-work/丁-做-笔记.md`。

### 4.6 手机同看页（新界面，2026-12-17）

- **320–480 宽一套版面**（设计 v1 的 phone-*，画在 390）。顶栏两行：标志 + 字标 + 报警小格；连接灯 + 连接状态 + 直播状态。
  底栏贴底：只看模式（放不下时折行）、语言、提示音（两颗 44px 高的描边按钮）。中英文、最坏数据（两位数的报警条数、长句、长词）
  都不截字、不互相压；连接状态和直播状态放不下时各自省略号。
- **被拒的几种拆成两半**（#123、#123a、#124）：顶栏只写前半句（最长的是「Operator stopped sharing」，320 宽也放得下），
  整句在取景框里（标题 + 第二行，能折行）。取景框只在连接中、被拒（链接失效、手机上没有钥匙、中控关了同看）、满员、
  直播已结束时用。
- 能点的东西点击区都至少 44×44（重译是文字按钮，字小、点击区照样 44）。
