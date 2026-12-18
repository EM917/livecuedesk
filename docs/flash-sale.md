# 首页的「闪购」卡片和顶栏的小格：给维护者的说明

2026-10-27 加的。中控电脑上如果有闪购部分（本程序文件夹里的 `flash/`，随本程序一起分发；单独装的 `.app` 也还认），控制页首页多一张「闪购」卡片（直播时是顶栏上的一颗小格），
点开是它的面板（首页在卡片那一排正下方展开，直播中是一整列面板）：闪购开没开、要不要人处理、每个商品的闪购状态、最近的记录，外加「打开闪购助手」。
第一步（PR #155）只读。第二步起，闪购 0.8.0 及以上时，浮层里还能「开始」「停止」「继续」（§9）：等于替人按下
闪购面板上的那个大按钮，不新建闪购、不改价、不加商品、不批准、不续开，第一次的确认框照旧在专用 Chrome 里点。
0.21.0（2026-11）起，有 `flash/` 的电脑上不用再单独打开闪购助手：点「打开闪购助手」时，本程序自己把它的后台拉起来（§8），后台再去开专用 Chrome。它仍是另一个进程：本程序退出、重启、崩溃、一键更新，它和专用 Chrome 都照常。
本程序自己不碰 TikTok：只和闪购在本机的接口打交道（读状态、发这三个指令），再就是把它打开（有 `flash/` 时拉起它的后台，没有时 `open -a` 那个 `.app`）。打开专用 Chrome、进 TikTok 页面的是闪购的后台。

对外的说明在 README「闪购」一节、`docs/flash-sale-console.md`、`docs/flash-sale-guide.md`（各有中文版）；这一份是给维护者的。英文怎么写看 `docs/i18n-style.md` §1.3（术语）、§3 K（文案表）、
§4.2（顶栏宽度和「Aa」）。

## 1. 数据流

```
闪购  GET http://127.0.0.1:9334/status
   │  后端每 3 秒取一次；连不上或读不出时 15 秒（连上以后第一次没查到先照旧，3 秒后再查）；
   │  点「打开」成功后、开始 / 停止 / 继续被接受后，30 秒内一律 3 秒，并马上查一次（§5）
   ▼
app/pipeline_flash.py  FlashSaleMixin._flash_watch
   │  app/flash_sale.py：fetch_status → StatusTracker.update（normalize、判陈旧、计卡住、排序、算 attention）
   │  叠上控制指令的进度 control（§9），和上次发布的比，没变就不发
   ▼
server.config["flash_sale"] = 新 dict                hello 整份带上，重连自动补发
server.broadcast({"type": "flash_sale", …})          i18n.DATA_ONLY；手机 DENY；浮窗不收
   ▼
web/app.js（接线、未读、开合） → web/flash.js（文案、排序、渲染） → #flash-btn 的颜色、#flash-panel 的内容
   ▲
「打开闪购助手」 → {"type": "open_flash_helper"} → Pipeline.handle_control
   → 有 flash/：先读 /status，连不上就隔 1 秒再读一次，两次都连不上才拉起后台（§8）
   → 没有 flash/：直接 open -a <完整路径>，不读 /status（同 0.20.0）
打开浮层          → {"type": "flash_find"} → 再找一次（flash/ 和 .app，只看文件系统），找到的变了才发布（状态里的 app_found，§2）
「开始」「停止」「继续」 → {"type": "flash_control", "action": …} → Pipeline.handle_control
   → 读控制密钥 → POST http://127.0.0.1:9334/<action> → {"type": "flash_control_result", …} 广播给控制页（§9）
```

页面**不直连** 9334：闪购的 CORS 只放 `http://127.0.0.1:8765` 和 `http://localhost:8765`，本程序的控制端口
可能漂到 8766–8774，跨域会失败。所以由后端去取，再推给页面。

**每场回顾的记账**（0.22.0）：`_flash_tick` 里 `_flash_observe` 之后只多一行 `self._flash_recap_note(base)`，
把这一跳的状态交给 `app/pipeline_flash_recap.py`（`FlashRecapMixin`）。它只在监听中记：用 `app/flash_recap.py` 的 `FlashRecap`
把状态折成「一个商品一轮一条」，写进**这一场自己的审计**（`flash_round`、`flash_link`），关审计前由 `AuditLog.pre_close` 把没收的轮收掉。
`pipeline_flash.py`、`flash_sale.py` 里仍不出现审计（语法树测试钉着）；推给页面的状态逐字节不变；终端不打印商品标题；
手机同看、浮窗收不到。商品名（截 30 字）只进本机的审计文件。算法和字段见 `docs/session-recap.md`。

## 2. 有没有这个按钮

- 0.21.0（2026-11）起多认一处，排在最前：本程序文件夹里的 `flash/`（`flash_sale.launcher_dir`、`find_launcher`）。它在仓库里，从仓库装的文件夹里都有。里面有入口文件 `launcher.mjs` 才算；只看在不在，不读内容。有它：有按钮、起轮询（启动时不读那一次 `/status`，也不打「没找到」那一行），「打开闪购助手」走内置拉起（§8）。没有它：下面的照旧，行为和 0.20.0 一样。位置写死，不读 `settings.json`，也不收页面传来的路径。控制端口不在 8765–8774 的那一份（开发副本）不认它，终端一行。
- 两个名字（2026-11-05）：闪购 0.10.0 起每台 Mac 都装成 `Flash Sale Helper.app`（带空格），旧版装的 `闪购助手.app`
  下一次安装时挪走（0.10.0 只改了 Info.plist 里的名字，0.11 沿用新名字）。还没装 0.10.0 的机器上只有旧名字，所以两个都认、
  新名字在前（`flash_sale.APP_NAMES`）。数据目录、控制密钥、9334、`/status` 的字段和记录正文都没变。
- 找程序（直播助手平台轮廓 §7.2 第 2 步，2026-10-29）按先后看五处：`settings.json` 里本机指定的位置
  （`{"flash_sale": {"app_path": "…/Flash Sale Helper.app"}}`，旧名字也认，`flash_sale.configured_app`）、
  `/Applications/Flash Sale Helper.app`、`~/Applications/Flash Sale Helper.app`、`/Applications/闪购助手.app`、
  `~/Applications/闪购助手.app`（`flash_sale.app_candidates`：先新名字、再旧名字，同一个名字先 `/Applications`）。
  第一个是文件夹的就用它：两个名字都装着时认新名字那一份，哪怕它在 `~/Applications`、旧的在 `/Applications`。
  不跑 mdfind；不是 macOS 一律当没装。按**完整路径**判断和打开，检测到的和打开的是同一个东西；不按 bundle id 打开
  （它不进公开仓库）。
  - 指定的位置只认完整路径（可以用 `~`）、最后一截正好是 `Flash Sale Helper.app` 或 `闪购助手.app` 的（两边规整成 NFC 再比，
    大小写要一样；「Flash Sale Helper 2.app」「闪购助手 2.app」「flash sale helper.app」不认）；不存在、不是文件夹、
    不是完整路径、名字不对、不是字符串的，跳过，终端各一行（同一种只打一次），接着看另外四处。
  - 这一步只读这个键，不写。「选一下它在哪」（pywebview 的文件对话框）在第 6 步首页「工具」行里。
  - 都没找到：终端一行，说两个名字都没找到、按先后列出看过哪几处、指定位置写在哪个键里（双击 `.app` 启动时终端输出进运行日志）。
- 启动时判一次：`main.py` 在第一次 hello 之前 `await pipeline.attach_flash_sale()`。
- **都没找到、但闪购正开着**（launch-7，用户 10-29 选 B）：`flash/` 和 `.app` 都没找到时，当场读一次 9334 的 `/status`
  （最多 4 秒；没人在听时立刻连不上），回话像闪购的（读懂了、`schema` 是 1、`page` 是契约里的代码，`flash_sale.status_refusal`，
  和开始、继续发之前的那三条一样）就照样接上：有按钮、能看能停，只是没有「打开闪购助手」。推给页面的状态里
  `app_found` 是 `false`（找到了是 `true`；状态里没有这个键时页面当找到了）。这时闪购又没在运行、读不出的话，那一排一颗按钮
  都没有，旁边写一句「把它拖进「应用程序」，再关上、打开这个浮层……」（`docs/i18n-style.md` #181）。回话不像闪购的
  （schema、page 对不上）终端一行，不接。
- **打开浮层时再找一次**：页面打开闪购浮层时发 `{"type": "flash_find"}`（不带参数，带了也不看），后端把 `flash/` 和上面五处再找一遍
  （只看文件系统，不连 9334），找到的变了才发布（终端一行「找到了 …」或「没找到 …」；`flash/` 来了、走了另有一行「找到了它的后台 …」「本程序文件夹里它的后台不在了（…）」，`flash/` 在的时候 `.app` 没了不打）。装进「应用程序」、挪了位置、改了
  `settings.json`，都不用重启。没有按钮就没有浮层：启动时 `flash/` 和 `.app` 都没找到、9334 上也没有它的，要等第 6 步首页「工具」行的「重新找」，
  现在还是要重启。手机发不进 `flash_find`（入站只认 retranslate），浮窗页的入站一律丢弃。
- 演示模式（`--demo`）不接：不查 9334、不画按钮、不拉起后台，`flash_control` 指令也什么都不做。演示模式是拿来截图、
  录屏验界面的，9334 上是真实店铺的真实商品，不能进截图，更不能被演示时的一次点击停掉
  （`tests/test_pipeline_flash.py` 读 main.py 的语法树钉着这个 `if not args.demo`）。要看按钮和浮层的样子，
  用 G10 的 `live-flash*` / `home-flash*` 场景（状态由 `StatusTracker` 从契约的虚构样例生成）。
- 没装（没有 `flash/`、没找到 `.app`、9334 上也没有像它的回话）：`server.config` 里**没有** `flash_sale` 这个键，页面就不画按钮（同浮窗的 `float_window`）。
- 装了：先同步写一份 `conn: "checking"` 的空状态（第一次 hello 就带着，按钮不会晚一拍冒出来），再起轮询。
- 不在 `Pipeline.__init__` 里检测：测试大量构造 Pipeline，开发机上可能真装着闪购，放在那里本机和 CI 的结果
  就会不一样，轮询还会真的去连本机的 9334。
- 按钮首页和直播中都显示（用户 10-27 定）：开播前就看得到闪购开没开、要不要登录，也能在首页点「打开」。
- settings 只读 `flash_sale` 这个键里的 `app_path`（上面），没有开关。第 11 步迁到 `tools` 键（直播助手平台轮廓 §5.8）。

## 3. 闪购的接口（契约摘要）

闪购那边定的格式，这里只记本程序用到的部分：

- `GET http://127.0.0.1:9334/status`，只监听本机。`Host` 必须是 `127.0.0.1:9334` 或 `localhost:9334`，否则 403
  （防 DNS 重绑定）；aiohttp 默认发的就是前者。`/status` 只认 GET、HEAD。0.8.0 起另有控制接口
  `POST /start`、`/stop`、`/resume`（防冒充条件、返回码见 §9）；0.8.0 以前除 `/status` 以外的路径一律 404。
- 闪购和它开的专用 Chrome 同生共死：Chrome 一关它就退出，接口就连不上。**连不上（连接被拒）= 闪购没在运行**。
  连得上却不回话不算：闪购卡住（死锁、被挂起、HTTP 线程堵住）时内核照样完成握手，我们这边只看到读超时，
  那正是要人去看的时候，见 §4 的 `why`。
- `updated_at`：最后一次成功判断出状态的时刻（UTC，`Z` 结尾），后台每 2 秒刷新一次；`page=error` 时不刷新；
  还没判断过时为 null。
- `stop_pending`（0.10 起，布尔）：有一个停止已经收下（控制接口回的 `queued`）、还没送到页面。这时开始和继续回 409 `stop_pending`，
  `running` 可能已经报 false。要确认停止真的完成，看 `running` 为 false 并且 `stop_pending` 不是 true（§9.3）。0.9.3 及以前没有这个键，
  本程序当 null（契约：当作 false）。同是 0.10 起的 `approvals_pending`、`cutoff_at` 本程序读，见 §4。
- 代码表（认不出的代码原样显示，不给通用文案）：
  - `page`：ok、no_page、login_required、loading、no_list、captcha、error；
  - `paused_reason`：null（正常运行）、not_started、awaiting_approval、captcha、user_interaction、error；
  - 商品 `state`：live、between_rounds、stopped、ended_by_user、pending、no_sale、unknown；
  - 商品 `skip`（0.8.2 起）：null 表示闪购会续开；不为 null 是「故意不续开」的原因：slot_1（1 号位）、
    no_stock（没有库存）、max_renewals（续开次数到上限）、auto_start_off（没开自动开始）、no_position（读不到序号），
    0.9.2 起还有 next_to_pin（置顶商品下面的第一个商品，按列表顺序，也就是下一个要置顶的那个），0.9.2.2 起还有
    top_n（Buy now 列表从上往下的前 N 个，N 在闪购面板上设、默认 2：不点 Start，也不重新设置）。`enabled=false` 的商品
    不标 skip，只看 enabled（「不自动续开」那句话 0.10.0 起看 `checked`，见下面的商品 `checked`）。本程序不分版本：skip 不为 null 就不算卡住（§6），那一行写闪购给的原因，七句短说明
    各个版本都对。哪个商品标 slot_1、next_to_pin、no_position、top_n，各版本不一样：
    - 0.9.2：1 号位一直留着（slot_1），有置顶时 next_to_pin 那个也留，两个代码会同时出现；next_to_pin 那个同时又是
      1 号位时报 slot_1。读不到序号的报 no_position；
    - 0.9.2.1 起：有置顶时只留 next_to_pin 那一个，1 号位和置顶的商品本身照常处理，也不看序号（不会因为读不到序号报
      no_position）；没有置顶、看不出有没有置顶、或者置顶的商品不在已加载的列表里时，才按 1 号位留（slot_1），读不到
      序号的报 no_position；
    - 0.9.2.2 起：不再看哪个商品置顶、有没有置顶，只看位置：列表从上往下显示的前 N 个报 top_n（置顶的商品显示在
      最上面时就是第 1 个），不点 Start、也不重新设置；slot_1、next_to_pin 不再出现（用户 10-29 定）；
  - `alerts[].level`：error（报警）、warn（失败、跳过、暂停、等确认）、info。
- 商品 `position`（0.8.2 起）：卡片左边的序号（整数），取最后一次在屏幕上看到这张卡片时的值；从没出现过、读不到时为 null。
  0.8.2 以前没有 `skip`、`position` 这两个键，都当 null。
- 商品 `checked`（0.10.0 起，布尔）：面板上的勾现在画成什么样。取消勾选是 false，没动过、还没闪购是 true，没运行时已停的也是 true；
  运行中已停、又从没进过名单的也是 false，所以 false 不一定是主播取消的。`enabled` 为 false 时，`checked` 为 true 是还没进名单但允许进，
  为 false 是闪购不会去动它，这两种 false 里「不自动续开」都成立。0.9.x 没有这个键，
  也不补默认值，本程序当 null（读不出、不是布尔同样当 null）。`enabled` 的含义不变，但 0.10.0 起它不再等于面板上的勾：
  主播没动过、还没闪购（或没运行时已停）的商品，面板上打勾、有闪购时自动加入，`enabled` 却是 false；主播真取消勾选的也是 false。
  所以「不自动续开」那句话看 `checked`，卡住、等续开和排序照旧只认 `enabled`（§6）。
- `alerts` 最多 20 条，最早的在前。页面上跑的还是旧脚本时它一直是空数组，这是正常的，不能当成出错。
- 一场最多 300 个商品（实际见过 103 个）。0.8.0 起每翻完一轮刷新一次 Buy now 列表，列表先变短再补回
  （102 个先变 30 个），排在后面的商品会暂时不在 `/status` 里（§6 的卡住计时因此不随它清零）。

9334 上回话的不一定是闪购（本机任何进程都能占这个端口），所以后端读体限 1 MiB、宽容解析：
不认识的键丢掉（`shop`、`page_version` 也丢），类型不对的当 null，字符串截长、去掉控制字符。

## 4. 推给页面的状态

`hello.config.flash_sale` 和 `{"type": "flash_sale", …}` 同形（后者多一个 `type`）。所有键永远都在：

| 键 | 含义 |
|---|---|
| `conn` | `checking` 启动后还没查到；`ok` 连上并读懂了；`unreachable` 连不上（连接被拒，或连接阶段就超时：9334 上没人在听；Windows 上连本机没人听的端口要重试约 2 秒才被拒，所以连接和读分开计时）；`bad_response` 9334 上有东西，但没拿到能用的回话（原因见 `why`）。不是 `ok` 时商品和记录全部清空，不留旧数据。连上以后第一次没查到不发布（§5） |
| `why` | 只在 `bad_response` 时有，其余为 null：`no_answer`（连上了，但 2 秒内没回话，或者没回话就断开、被重置；总时长上限 4 秒）、`cut_off`（回到一半断开）、`http`（回的不是 HTTP）、`http_<状态码>`（非 200，302 也不跟）、`too_large`（超过 1 MiB）、`json`（不是 JSON）、`not_object`（JSON 但不是对象）。页面只给 `no_answer` 单独一句「127.0.0.1:9334 在 2 秒内没有回应。」，其余都是「返回的内容读不出来」 |
| `stale` | 只在 `conn=ok` 时可能为 true，见 §5 |
| `updated_ms` | 只在 `stale` 为 true、且 `updated_at` 认得出时是 epoch 毫秒（页面写「上次更新 HH:MM:SS」），其余为 null。不下发 `updated_at` 本身：它每 2 秒变一次，下发了去重就失效 |
| `app_version`、`page`、`running`、`paused_reason` | 照接口，清洗过 |
| `stop_pending` | 照接口（闪购 0.10 起）：true / false；旧版没有这个键、不是布尔时为 null。为 true 时页面不让点开始、继续，旁边写「有一个停止还在排队，等它送到页面再开始。」，胶囊写「正在停止…」（§9.6） |
| `approvals_pending` | 闪购 0.10 起：还在等人批准的件数。整数，负数、非整数、布尔为 null，大于 99 封成 99；0 保持 0；旧版没有这个键为 null。0 和 null 页面都不显示；大于 0 时浮层写一句（§7），99 写「99 件以上」 |
| `cutoff_ms` | 闪购 0.10 起的 `cutoff_at`（带时区的 ISO 字符串）转成的 epoch 毫秒；没设、旧版没有、不是字符串、认不出为 null。页面只在 `running` 为 true 时写一句「截止时间：今天 23:30。」（§7） |
| `last_stop` | 闪购上一次停下的记录，恰好四个键 `at`（原样的 ISO 字符串，必须以 `Z` 或 `±HH:MM` 结尾，不做 strip）、`how`、`by`、`request_id`（后两个缺失时为 null）。任何一项不合格，整个是 null；旧版没有也是 null。0.21.3 的页面不显示它 |
| `products[]` | `{id, title, state, round, ends_ms, next_ms, stock_left, stock_total, renewals, enabled, checked, position, skip, stuck}`，最多 300 个，**后端已排好序**（§6）。`position`、`skip` 照接口（0.8.2 以前都是 null），`skip` 认不出的代码原样（清洗后）；`checked` 照接口（0.10.0 起有，0.9.x 是 null，不补默认值，§3） |
| `products_total` | 闪购给了多少个商品（含超出 300 被截掉的）。比 `products` 长时页面在摘要末尾写「未列出 n」，不静默丢掉 |
| `alerts[]` | `{at_ms, level, text}`，最后 20 条，最早的在前 |
| `attention` | 要人处理的原因代码，已按浮层主句的优先级排好，见 §7。空表 = 不变色 |
| `stuck_count` | 卡住的商品数 |
| `control` | 控制指令的进度（§9）：null，或 `{action, phase}`。`action` 是 start / stop / resume；`phase` 是 `sending`（在途，按钮禁用）、`waiting`（闪购已接受，等它生效；开始、继续生效以后还要等页面稳下来，§9.3；最多 30 秒），或 `retrying`（只有停止：没被接受，隔 3 秒再试，§9.2）。不带时刻：等多久由后端判，页面不自己计时 |

`title` 和 `alerts[].text` 是**数据**：页面一律 `textContent`，绝不 `innerHTML`；商品标题标 `translate="no"`，
记录正文带 class `i18n-data`（留给浏览器翻译，界面本身不翻）。终端日志不打印它们。

时间都是 epoch 毫秒。闪购和本程序在同一台机器上、用同一个系统时钟，倒计时由页面拿 `ends_ms` / `next_ms`
用本机时钟自己每秒倒数，后端不推倒计时。

## 5. 轮询节奏与陈旧

- 连上：每 3 秒；连不上或读不出：每 15 秒；点「打开闪购助手」以后（有 `flash/`：后台拉起来了、或发现它已经开着；没有：`open` 返回 0）30 秒内一律 3 秒，并马上查一次。
  开始、停止、继续的指令被闪购接受之后同样：30 秒内一律 3 秒（这期间闪购连不上了也是 3 秒），并马上查一次，
  每一跳看指令生效了没有（§9.3）。
- **连续两次没查到才发布**：连上以后第一次没查到（连不上、读不出、没回话），`StatusTracker` 交回上一份状态，
  陈旧和卡住的计时都留着，调用方看到的还是 `ok`，3 秒后再查；连续第二次才发布空状态、计时清零、退到 15 秒。
  一次抖动（偶尔一次超时、事件循环卡了一下）不至于清空浮层、把按钮染橙 15 秒、把快满 60 秒的卡住计时清零
  （否则 60 秒该报的卡住要推迟到两分多钟）；真的退出了也只晚 3 秒说。还没连上过、或上一次也没查到时照实发布。
- 每一跳单独兜异常（一个 `except` 包住整个循环，出一次错轮询就永久停了），同一种异常终端只打一行。
  连不上、读不出（原因变了也算）只在跳变时打一行。
- 陈旧（`stale`）：**同一个 `updated_at` 在单调时钟上停了超过 15 秒**（null、认不出的都当同一个「没有」）。
  不拿 `time.time()` 去减 `updated_at`：合盖睡眠时单调时钟不走（macOS 上 `time.monotonic` 是 `mach_absolute_time`）、
  墙钟照走，醒来第一跳闪购多半还没刷新，墙钟一减就是睡了多久，会白白变一次色；墙钟往前往后调也不受影响。
  代价是刚连上时要先看满 15 秒才判得出陈旧（哪怕它早就停了）。`updated_ms` 照旧下发 `updated_at` 的墙钟时刻，给页面写「上次更新」。
  `page=error` 时闪购不刷新 `updated_at`，15 秒后自然变成陈旧（开始、继续被接受后等生效的那 30 秒里不变色，§7）。
- `parse_iso` 自己拆 ISO 8601，不用 `datetime.fromisoformat`：CI 最低是 Python 3.10，它不认结尾的 `Z`。

## 6. 卡住（stuck）与商品排序

- **卡住**：商品 `state=stopped`、`enabled=true`、`skip=null`，且闪购 `running=true`、`paused_reason=null`，
  **连续 60 秒**都这样。`skip` 不为 null 是闪购说了故意不续开（1 号位、没库存……），停多久都不算卡住。
  `checked`（0.10.0 起，§3）不参与，只认 `enabled`：`checked=true`、`enabled=false` 的商品停着不算卡住。
  后端按 `product_id` 用单调时钟记起点。60 秒来自闪购会话的实测：续开在屏幕上 2–5 秒，循环闪购重设 8–15 秒，
  商品多、卡片不在可视区时 30–40 秒；0.8.1 起停了以后改走 ⚡ 重设，回到进行中要 10–20 秒，中间短暂是 pending。
  一停就变色的话，每次正常续开按钮都会闪一下橙色。
- **什么时候清零**：看到它不再满足条件（state 不是 stopped、enabled 不是 true、skip 不为 null）；全局条件不满足
  （running 不是 true、paused_reason 不是 null），这时不在列表里的也一起清；连续两次没查到（§5）。
  **商品暂时不在列表里时不清零，接着计**：0.8.0 起每翻完一轮刷新一次 Buy now，列表先变短再补回，按以前「不在表里就清零」
  的做法，排在后面的商品每轮都被清一次，真卡住的永远攒不满 60 秒。10 分钟都没再出现的从表里丢掉（隔了这么久才回来的
  从头计），表最多记 600 个，多了先丢最久没出现的。没有 id 的永远不算。
- 浮层里条件满足、还没满 60 秒的商品写「等闪购续开」，满了写「停了超过 1 分钟」。前端的条件
  （`flash.js flashWaitingRenewal`）和后端的 `flash_sale.stuck_candidate` 一字不差：`enabled` 只认 true，`skip` 只认 null
  （没有这个键也算 null），`checked` 不看。两边吃同一张表 `tests/fixtures/flash_sale/shared-rules.json`（`waiting_renewal`）。
- 那一行细节的最后写不写「不自动续开」（`flash.js flashAutoRenewOff`，只有前端有这条规则，后端只把 `checked` 规整后传下去）：
  - `checked` 是 false：写，哪怕 `enabled` 是 true，面板上的勾为准；
  - `checked` 是 true：不写，哪怕 `enabled` 是 false（0.10.0 起没动过、还没闪购的商品就是这样）；
  - 没有或读不出（null、不是布尔）：退回老规则，`enabled` 是 false 才写。0.9.x 没有这个键，显示一字不变。

  这句和「等闪购续开」各看各的键。`checked=false`、`enabled=true` 的商品停着时两句都会写；照 0.10.0 的定义，主播取消勾选时
  `enabled` 也是 false，正常不会有这个组合。
- `skip` 不为 null 的商品，那一行细节的最前面写闪购说的原因（`flash.js flashSkipText`，前五句的文案是闪购会话给的，
  next_to_pin 那句照它 0.9.2 的说明写，top_n 那句照 slot_1 的句式写；0.9.2.1 改的是哪个商品标哪个代码（§3），
  每个代码的意思没变）：
  slot_1「1 号位，不续开」、top_n「排在最前面，不续开」、next_to_pin「下一个要置顶，不续开」、no_stock「没有库存，不续开」、max_renewals「续开次数到上限」、
  auto_start_off「没开自动开始」、no_position「读不到序号，先不处理」；认不出的写「不续开：」加原样的代码（`translate="no"`）。`position` 写成标题前的
  「#12」（`.flash-pos`，在会被省略号截掉的标题外面，两种语言一样）；null 就不写。英文见 `docs/i18n-style.md` §3 K #175。
- **排序**（要人看的在前）：卡住的 stopped → pending → unknown → live → between_rounds →
  没卡住的 stopped（还在续开计时里、`enabled=false`、故意不续开，`checked` 不参与）→ no_sale → ended_by_user → 认不出的。**同一档里**按
  `position`（卡片序号）从小到大，null 排在最后，再相同保持闪购给的顺序（稳定排序）。后端 `flash_sale._rank` 和
  前端 `flash.js flashRank` 是同一张档位表；档内的规则后端在 `flash_sale.product_sort_key`，前端在 `flashSortProducts`，
  两边吃 `shared-rules.json` 的 `sort`。前端再排一次是稳定排序，对后端排好的结果没有影响。
- 浮层先列 40 个，其余收进「还有 N 个」，点开全列（浮层本身可滚动）。点开后按钮自己藏起来，焦点要是在它身上就挪到
  商品列表（`#flash-products` 带 `tabindex="-1"`，不滚动），键盘和读屏的人不会掉回页面开头。

## 7. 什么时候变色

按钮变橙色并带一个 7px 的橙点（形状和颜色一起变；点用 `--orange-ink`，叠在按钮的橙底上浅色 4.64:1、深色 4.98:1，
过非文字元素的 3:1），`title` / `aria-label` 跟着写「闪购 · 要处理」。任一成立：

1. `stale`：连得上，但超过 15 秒没更新；
2. `page`：page 是 login_required、captcha、error；或 page 是 no_list 且 running 为 true；
3. `paused`：paused_reason 不是 null 也不是 not_started（awaiting_approval、captcha、user_interaction、error、认不出的都算）；
4. `stuck`：有商品卡住（§6）；
5. `bad_response`：9334 上有东西，但没拿到能用的回话——读不出，或者连得上、2 秒内没回完（`why=no_answer`，
   闪购卡住时就是这样。用户定的规则里只写了「连不上不变色」「回了但读不出变色」，连得上不回话是按「漏报代价大」
   归到变色这一边的）；
6. 未读的问题记录（前端算，不在 `attention` 里）：level=error，或 level=warn 且正文以 ❌ 开头，按 `(at_ms, text)`
   和「已看过」比。打开浮层即记成已看（按钮马上恢复原色），存 localStorage 的 `flashSeen`（读写都包 try/catch，
   存不了时只在这一页记着）。浮层开着期间照**打开前**的「已看过」画：打开那一刻没看过的问题记录照样加粗列着（比最后 5 条早
   的也列），主句照样写「有 n 条新的问题」，关上再开才收起——不然让按钮变色的那一条一打开就从浮层里不见了。
   浮层开着时新来的问题记录照样算没看过（按钮再变色），下次打开才记。
7. 浮层关着时到的失败指令结果（前端记的，不在 `attention` 里；连不上时也算）：还没打开看过就变色，打开浮层即清，见 §9.6。

不变色：连不上（连接被拒，闪购没开）、正在查看、not_started、loading、no_page、`enabled=false` 的 stopped（不管 `checked` 是什么）、
`skip` 不为 null 的 stopped、ended_by_user、no_sale、unknown。（这些状态下，浮层关着时到了失败的指令结果仍会变色，见第 7 条。）

**开始以后的过渡**（用户 10-27 定）：「开始」或「继续」被闪购接受、还在等它生效的那段时间（`control` 是
`{action: start 或 resume, phase: waiting}`，最多 30 秒，见 §9.3），第 1 条不算，第 2 条里 page 是 loading、error、
no_list 的也不算：POST /start 先刷新页面，刷新期间 `/status` 会短暂报 loading、error（这时 `updated_at` 不刷新，
15 秒后还会变陈旧），列表回来之前是 no_list。这段时间浮层主句写「正在开始…（闪购在刷新页面）」，按钮不变橙、
不出红字，免得刚点完开始看到红字又去点停止。生效了而且页面稳下来了（连上了、不陈旧、page 不是 loading、error、no_list）、
或者等满 30 秒（`control` 收掉了），照上面的原规则。只看 `running` 变 true 不够：刷新完闪购自己接着运行，`running`
先变 true，列表回来之前 page 是 no_list——这时就收掉的话，no_list 加 `running=true` 马上变橙，这段过渡对开始等于没有
（2026-10-28 审查）。
`stale`、`page` 两个字段照旧是看到的样子，只是不进 `attention`。login_required、captcha、暂停、卡住、读不出这段时间
照常变色；停止没有这个过渡；还在途（`phase=sending`）也不算。后端 `flash_sale.starting()` / `attention()` 和前端
吃同一张表 `shared-rules.json` 的 `attention`。

前端那一半（`flash.js`）：`flashStarting` 是后端 `starting()` 的抄本；`stale` 照实是 true，所以 `flashNeedsAttention`
和 `flashLines` 自己也得照同一条规矩——过渡里不拿 `stale` 变色、不写陈旧那两句，page 是 loading、error、no_list 的那句
不写（不是写成灰字：主句已经说了在刷新），「闪购开着，但还没开始运行。」也不写；要处理的照常排在前面，过渡那一句
跟在后面。浮层标题旁的胶囊和顶栏按钮的 `title` / `aria-label`（`flashChip`、`flashButtonState`）这段时间也不写
「未开始」，写和按钮上同一句「正在开始…」（继续是「正在继续…」），颜色照「未开始」不变——按钮上写着正在开始、胶囊却写未开始，
很容易读成「没开起来」又去点一次，这正是这段过渡要免的（2026-10-28 审查）；要处理的照常先写「要处理」。
继续被接受后同样不变色，但主句写「正在继续…」，不写「在刷新页面」：契约只说 `POST /start` 会先刷新页面，继续没说（不猜，
第八条）。**这一处有意和第二轮任务原文不同**：原文（`flash-control-followups.js` 的 TASK 第 2 条）写的是「开始或继续被接受后
30 秒内……主句写『正在开始…（闪购在刷新页面）』」；用户 10-27 拍板的那个问题只问了点「开始」以后这几秒怎么显示。
要照原文给继续也写「在刷新页面」，需要用户确认（目前还没问）。30 秒的边由后端定：页面没有计时，`control` 一收掉就照原规则画。

1–5 由后端 `flash_sale.attention()` 算，`attention` 表按上面的顺序排好。浮层顶部第一句写最要紧的那条
（stale → page → paused → stuck → bad_response → 认不出的提醒代码 → 未读记录），后面跟着只是说明现状的句子
（商品后台正在打开、还没开始运行……）。只写看到的状态，不写原因（同 CLAUDE.md 第八条的规矩）。

批准不进 `attention`，顶栏按钮不因批准变色；浮层里只写一句（`flashApprovalsLine`：闪购里有 N 件事在等你批准，请到专用 Chrome 里闪购的面板上点「批准」），排在未读问题之后。截止时间也不进 `attention`：`running` 为 true 且 `cutoff_ms` 有值时，浮层最后多一行小字（`flashCutoffLine`，只写设定的钟点，不写「到点后」「已过」；只有这一行时不当大号主句）。两句都只显示，LiveCueDesk 里没有批准按钮。

## 8. 「打开闪购助手」

- 2026-10-28 起在浮层顶部那一排的最后（§9.6），不再在最底下：42 个商品时用户在最底下找不到它。连不上、版本太旧时
  这一排只剩它一颗。
- 页面发 `{"type": "open_flash_helper"}`，不带参数（带了也不看）。没有 `flash/` 时：argv 写死成 `open -a <检测到的完整路径>`
  （`flash_sale.open_argv`），页面发什么都进不了 argv。完整路径是 argv 里的一个元素，交给 `create_subprocess_exec`、
  不经 shell：`Flash Sale Helper.app` 里的空格原样留着，不拆、不转义。
- **内置拉起（0.21.0 起，有 `flash/` 时）**，`_flash_launch_run`：
  - 先读 `/status`；连不上就隔 1 秒再读一次，两次都连不上才往下走（连接阶段超时也算连不上，不一定是没人在听）。
  - 有应答就不拉，只把轮询加快：回话像闪购的（§2 的 `status_refusal`），`#flash-note` 写「闪购已经开着，没有再打开一次。刚退出专用 Chrome 的话，等几秒再点。」；有东西应答但读不出状态，写「闪购现在读不到状态，所以没有再打开一次。过几秒再看；一直这样的话，在专用 Chrome 里按 ⌘Q 退出，再点一次。」。具体是哪一种原因只进终端。
  - 确定往下走时先发一句「正在打开闪购助手…」，结果出来后换成结果那一句。
  - 这次运行里自己拉起的那个进程还在，或上次记下的进程号（`logs/flash-launcher.json`，本程序自己的文件，里面还有 launcher 的完整路径）所对应进程的命令行里还有这条路径：也不再拉，只等它应答。没有路径这一项的旧记录退回按文件名 `launcher.mjs` 判。任何时候最多一个后台。
  - 找 Node（`flash_sale.find_node`）：PATH 里的 `node`、`/usr/local/bin`、`/opt/homebrew/bin`、`~/.volta/bin`，都没有再跑一次登录 shell 的 `command -v node`；主版本不低于 22。放在线程里跑，最坏要十几秒。找完、起进程之前再读一次 `/status`，这期间有了应答就不拉。
  - 起 `node flash/launcher.mjs`：argv 写死在后端（`flash_sale.launch_argv`），只有 Node 和 launcher 的完整路径，页面发什么都进不了 argv，不经 shell。放进新的会话；标准输入、输出、错误都不接回本程序；环境里 `FSA_` 开头的变量全部去掉；不指定工作目录。
  - 之后每秒读一次 `/status`，最多 40 秒（`LAUNCH_WAIT_SEC`，要大于后台自己最长约 25 秒的启动等待）。有人应答就算起来了，换成「闪购已打开。」，并让轮询马上查一次、之后 30 秒每 3 秒查。看的是接口有没有应答，不看退出码。「起来了」只表示后台的接口有应答；专用 Chrome 没弹出来时，看系统通知。
  - 起来以后再看一会儿：自己拉起的那个进程再看约 35 秒（不挡下一次点击）。它以非 0 退出、而且接口又连不上，补发下面「没能打开」那一句。
  - 没等到应答（等满 40 秒，或自己拉起的进程先退出了）：后台还在（自己拉起的进程还活着，或记下的进程号还是它），写「闪购的后台还开着，但没有回应。在专用 Chrome 里按 ⌘Q 退出，等几秒，再点一次「打开闪购助手」。」；这一次点击拉起的进程以 0 退出、接口却一直连不上，也写这一句（这时再点一次、用回退入口多半还是同样的结果）；后台不在了（以非 0 退出，以前拉起、这次只是在等的那个进程退出了，或记下的那个进程不在了）、找不到 Node、版本低、起不了，写「闪购没能打开，字幕和翻译不受影响。可以再点一次「打开闪购助手」；还是打不开的话，先用回退文件夹里的入口单独打开闪购助手。」。这些句子里不出现 Node、端口，不猜原因（CLAUDE.md 第八条）；具体哪一种（没找到 Node、返回码、等了几秒）只进终端。文案表见 `docs/i18n-style.md` #184。
  - 本程序只拉起：不结束它、不重启它、不守着它。本程序退出、重启、崩溃、一键更新都不动它；轮询发现连不上也不自动再拉（人在专用 Chrome 里按 ⌘Q 就是要它退出）。只有人点那一下才拉。进程号只用来看它还在不在：轮询每一跳对自己拉起的进程 `poll()` 一次，已经退出就把引用清掉。不读、不写闪购数据目录里的文件。拉起整段放后台任务，任何异常都吞掉，不影响字幕和翻译。
  - 只收控制页发的（同开始、继续，§9.4）：有 `flash/` 时，没带 Origin 的本机进程发来的一律不收，终端一行；没有 `flash/` 时照旧 `open -a`。演示模式不拉起（§2）；测试里一律不真的拉起（§12）。
  - 拉起还在进行时控制页再点一次：不再拉，只把已经说过的「正在打开闪购助手…」再发一遍（页面每点一次都先清掉 `#flash-note`，不补的话要一直空到结果出来）。
  - 这几句在页面上的表现（这一版前端没改）：每一句同时进页脚的排队提示，每句至少停 10 秒、一句接一句（同一句不重复排），所以后台两三秒就起来时，页脚还会把「正在打开闪购助手…」写满 10 秒才换成结果。这几句不跟着状态收：浮层关着时到的那一句留在 `#flash-note` 里、顶栏按钮不变色，下次打开浮层才看到。进度句不进页脚、状态变了就收、关着时到的失败让按钮变色，留给后面的步骤。
- `handle_control` 立刻返回，`open`、内置拉起都放后台跑：不挡同一页面后面的「停止」。上一次还没返回时，连点只跑一次。
- 没有 `flash/`（`open -a`）时，成功（返回 0）：不发任何提示，状态自己会从「没在运行」变成别的。
- 没有 `flash/`（`open -a`）时，失败：终端一行，再发 `{"type": "notice", "where": "flash", "text": …}`，页面写进浮层里的 `#flash-note`（全局提示照样排队）。
  2026-10-29（launch-8）起 open 的标准错误接成管道读回来：句子里照实写返回码和系统给的错误号（`Code=-10669`、
  `error -10810` 这两种写法，`flash_sale.open_error_codes`，最多 3 个），再说能做什么——「可以在访达里双击闪购助手，再试一次。」
  （`docs/i18n-style.md` #165）。只写数，不解释那个号、不猜原因（CLAUDE.md 第八条）。open 没能执行、10 秒没返回时没有返回码，
  只写「没能打开闪购助手。」加那半句。标准错误整理成一行（去掉控制字符，最多 300 个字）另进终端。
- `flash/` 和 `.app` 都没找到（状态里 `app_found` 是 `false`，§2）时不画这颗按钮；本机脚本硬发 `open_flash_helper` 也什么都不做。
- 和本地服务断开时按钮置灰；点了没发出去，`#flash-note` 写「与本地服务断开，正在重连——稍候再试。」，不装作点成了。
- 本机控制页能发；有 `flash/` 时，没带 Origin 的本机进程发来的一律不收，没有 `flash/` 时照旧 `open -a`（见 §9.4）。手机入站只认 retranslate，浮窗页的入站一律丢弃。

## 9. 开始、停止、继续（闪购 0.8.0 起）

2026-10-27 第二步。等于替人按下闪购面板上的那个大按钮，不新建闪购、不改价、不加商品；第一次遇到的确认框
照旧弹在专用 Chrome 里，等人去点（这时 `paused_reason=awaiting_approval`，浮层主句本来就会说）。

| 指令 | 闪购的接口 | 等于面板上的 |
|---|---|---|
| start | `POST /start` | 「▶ 开始自动续开」：先刷新页面，刷新完自动开始运行，原来就停着的商品依次续开 |
| stop | `POST /stop` | 「⏸ 停止」 |
| resume | `POST /resume` | 暂停（确认框里点了取消，`paused_reason=user_interaction`）后的「▶ 继续」 |

§9.1–§9.5 写后端（`app/flash_sale.py` 的控制部分、`app/pipeline_flash.py` 的 `_flash_control*`），§9.6 写页面
（`web/index.html` 的 `#flash-ctl`、`web/flash.js` 的 `flashControlView` 等、`web/app.js` 的接线）。

**发布闸**（`flash_sale.START_ENABLED`，0.20.0 起出厂 `True`；先例 `i18n.I18N_ENABLED`）：开始、继续会让闪购对观众做事。
2026-10-29 定的是等直播助手平台轮廓第 3 步（动作记录、指令来源、两步确认）都合进来再打开（轮廓 §9.2 第 8 条），所以面板进 main 以后闸一直关着。
2026-11-09 第 1 步打开，随 0.20.0 发出：指令来源、两步确认、停止再试已经在（§9.2），动作记录当时还没做。0.21.3 起有了（§14）：
每个指令留下终端一行（§9.5；双击 `.app` 启动时进运行日志）、本机一笔带编号的记录（`logs/actions-日期.jsonl`）和闪购自己记的那一条
（浮层「最近记录」里看得到）。这些指令本身仍不进审计和 session 日志（§11）；监听中的闪购状态另有一份「每场回顾」的记账会写进审计（见 §1 末尾和 `docs/session-recap.md`）。
闸留着当回退：改回 `False` 就回到只有停止。
- 关着时：后端收到开始、继续不发给闪购（终端一行「没有发出（开始、继续还没开放）」，不读密钥、不回结果给页面），
  只在本机动作记录里写一对被拒的 request / result（`rejected=true`，result 的 `error=gate_closed`，§14），也不让停止的重试
  作废；页面不画「开始」「继续」（§9.6）。**停止不受闸管**（停是安全的方向）。
- 页面怎么知道：装了闪购时，hello 的 config 里和 `flash_sale` 一起带 `flash_start_enabled`（布尔）。只有 `true` 算开闸，
  没有这个键、别的值都当关着。浮窗不收（不在 `FLOAT_CONFIG_KEYS` 里），手机收不到 config。
- 回退：把 `START_ENABLED` 改回 `False`，同时改 `tests/test_pipeline_flash.py::test_the_start_gate_ships_open`（它钉着出厂是开的）。
  测闸某一边的语义要显式 monkeypatch 它：`tests/test_pipeline_flash.py` 有一个 autouse 夹具把它打开（那个文件测的是开闸以后
  开始、继续怎么走），闸关着的几条在用例里显式关上；node 测试的整页接线同理，hello 里显式带 `flash_start_enabled: true`。

### 9.1 消息

- 页面 → 后端：`{"type": "flash_control", "action": "stop" | "resume"}`；开始点两下、两条都发（§9.2「开始点两下」）：
  `{"type": "flash_control", "action": "start", "step": "arm", "id": 编号}`，再 `{…, "step": "fire", "id": 同一个编号}`。
  只读 `action`，开始另读 `step`、`id`，别的键一概不看（地址、请求头、请求体都写死）；不在白名单 `flash_sale.CONTROL_ACTIONS`
  里的（大小写不同、带路径、带参数、不是字符串）什么都不做、不回结果。没装闪购、演示模式（不接闪购）时同样什么都不做。
- 后端 → 控制页：`{"type": "flash_control_result", "action", "ok", "error"}`，广播给所有控制页（`handle_control`
  不知道是哪个连接发的）。`i18n.DATA_ONLY`；手机 DENY；浮窗不收。只带代码，文案在前端。停止再试过的（§9.2「停止」）
  另带 `tries`：一共试了几次，2 起；只试了一次的不带这个键。
  `ok=true` 时 `error` 为 null：闪购接受了（200）。`ok=false` 时 `error` 是下面三种之一：
  - 后端自己的代码（`flash_sale.CONTROL_OWN_ERRORS`）：

    | 代码 | 意思 |
    |---|---|
    | `no_status` | 开始、继续：最近一次查 `/status` 不是连上并读懂了，或者读懂了却不像闪购的回话；停止：发之前当场读的那一次没读懂，或者 `schema` 不是 1。都没读密钥、没发（§9.2） |
    | `no_token` | 控制密钥读不出：没发 |
    | `unreachable` | 连不上 9334（连接被拒，或连接阶段就超时） |
    | `no_answer` | 连上了，2 秒内没回完，或者没回话就断开 |
    | `bad_reply` | 回话读不出：回的不是 HTTP、回到一半断开、超过 4 KB，或者 200 却不是 `{"ok":true}` |
    | `no_control` | 404 / 405：这个版本的闪购没有控制接口（0.8.0 以前只有 `/status`） |
    | `failed` | 后端自己出错（终端有异常的类型名） |
    | `not_seen` | 已接受，但 30 秒内没看到生效（§9.3）。接受之后另发的第二条，同一个 `action` |
    | `local_only` | 开始、继续来自没带 Origin 的本机进程：本机脚本只能停（§9.4）。没发 |
    | `not_confirmed` | 开始没有对得上的两下：没带 `step`、前面没有 `arm`、编号对不上、离 `arm` 不到 0.4 秒或满 6 秒（§9.2）。没发 |
    | `in_flight` | 停止来的时候开始、继续还在发送中：这个停止没发（§9.2「在途时」）。等那一条有了结果再点停止 |

  - `http_<状态码>`：403（防冒充的条件没过，例如密钥对不上）、3xx（不跟随）、5xx 等；409 但读不出代码也是 `http_409`；
  - 其余都是闪购 409 给的代码，原样（同 `/status` 的代码字段清洗）。契约里有 no_page、login_required、loading、
    captcha、awaiting_approval、already_running、paused、not_running、not_paused、busy、no_response、error，
    0.9.3 起还有 stop_pending（有一个停止已经收下、还在排队送到页面，只有开始和继续会收到）和 superseded
    （停止刚收下时页面里有人点了开始，以开始为准，只有停止会收到，极少）；认不出的原样交给页面显示，不猜原因。
  - 0.9.3 起停止在页面刷新、脚本没装好时也收下，回 `200 {"ok":true,"accepted":"stop","queued":true}`；
    `queued` 不认识也照成功处理，之后照常等 `/status` 的 running 变成 false、而且 `stop_pending` 不是 true（0.10 起，§3；旧版没有这个键，只看 running）。请求体写错回 400（`http_400`）。
- 状态里的 `control`（§4）是指令的进度：`{action, phase: "sending"}` 在途，`{action, phase: "waiting"}` 已接受、等生效，
  `{action: "stop", phase: "retrying"}` 停止没被接受、等着隔 3 秒再试（§9.2「停止」）。页面靠它禁用按钮、写「正在开始…」
  「正在重试…」，重连的页面从 hello 里也拿得到；不带时刻，等多久由后端判。

### 9.2 发送

- **开始、继续：发之前看状态**（`StatusTracker.control_refusal()`）：最近一次查 `/status` 必须连上并读懂了（`last_ok()`），而且
  `schema` 是 1、`page` 是契约里的七个代码之一（`flash_sale.PAGE_CODES`）。「连上以后第一次没查到」时发布的照旧是上一份
  ok 状态、页面上按钮还在，但这时也不算。不是就不读密钥、不发，`error=no_status`；后两种终端另带原因（`schema`、`page`）。
  9334 上回话的不一定是闪购：`normalize` 收任何 JSON 对象，`{"status":"ok"}` 甚至 `{}` 都算「连上并读懂了」，
  页面照样画；密钥只给刚刚还在好好回 `/status`、回话的样子也对得上契约的那个。在等生效的上一个指令照旧等着。
  代价：闪购以后改了 `schema`、加了 `page` 代码，开始、继续会一直 `no_status`，直到这里跟上（终端那一行带着原因，
  schema 不是 1 另有一行）。
- **停止：当场读一次就发，没被接受的再试**（`_flash_stop_run`；直播助手平台轮廓 §5.5、§9.2 第 7 条，用户 10-29 同意）。
  停止是出事时最要发得出去的那一个，上一条挡它的几种情况都不该挡：读失败一次以后要隔 15 秒才再读，这 15 秒里会一律
  `no_status`；闪购以后加一个新的 `page` 代码，旧版本程序就永远停不了它；页面正在刷新，闪购自己也拒。所以：
  - 不看上一次轮询读得怎么样。发之前当场读一次 `/status`（`flash_sale.stop_precheck`）：连得上、`schema` 是 1 就读密钥、
    发。认不出的 `page` 代码只影响显示，不挡停止。`schema` 不是 1 的不发、不再试（`no_status`，终端带 `schema`）。
  - 再试（`flash_sale.STOP_RETRY_CODES`）：连不上（当场读 `/status` 连不上也算）、当场读的 `/status` 没读懂、发出了没回话
    （`no_answer`）、闪购回 `busy`、`loading`、`no_response`：隔 3 秒（`STOP_RETRY_GAP_SEC`；闪购两次指令之间要隔
    2 秒）再试，直到收到别的结果，或者从第一次算起再试一次就要超过 30 秒（`STOP_RETRY_SEC`）。都连不上时是第 0、3……30 秒，
    一共 11 次。每一次都重新读 `/status`、重新读密钥。等着再试的那几秒，`control` 是 `{stop, retrying}`。
  - 不再试：`awaiting_approval`、`captcha`（要人去专用 Chrome 里处理，页面那句说去哪儿点，§9.6）、`not_running`、别的拒绝、
    `no_token`、`failed`。接受了照常等生效（§9.3）。结果只发一条，再试过的带 `tries`。
  - 等着再试时点了开始、继续：先照常查这一下能不能发（最近一次 `/status` 要连上并读懂了，不然是 `no_status`）。能发，
    还没发的重试这时才作废（终端一行），停止不另发结果；发不了，重试不作废、照旧接着试（0.21.3 起；以前是先作废再查，
    查出来发不了时两边都没发出去）。这时再点停止：已经在试，什么都不做。
  - 别的指令（开始、继续）一律不自动重发。
- **开始点两下，两下都到后端**（`_flash_take_arm`；直播助手平台轮廓 §4.4、§9.2 第 6 条，用户 10-29 同意）。以前「点两下」
  只做在页面里，后端只收到一条 `start`，分不出是人点了两下，还是一个脚本发了一条。现在页面第一下发 `step=arm` 带一个新编号
  （`flash.js flashNewArmId`，16 位十六进制），后端只记下编号和此刻（单调时钟）、不回话；第二下发 `step=fire` 带同一个编号，
  离 `arm` 0.4 秒（`flash_sale.START_GUARD_SEC`）以上、6 秒（`START_CONFIRM_SEC`）以内才往下走（再看上一条「发之前看状态」）。
  不是这样的一律不转发，结果 `not_confirmed`，终端带是哪一种：`no_step`（只发了一条，旧页面、脚本）、`no_arm`（前面没有 `arm`，
  或已经用掉、被停止清掉了；编号不是 1–64 个字母、数字、`_`、`-` 的 `arm` 不记）、`other_arm`（编号不是最近那次 `arm` 的：
  别的控制页又点了第一下，就换成那一个）、`too_soon`（双击一次）、`too_late`。`arm` 只用一次，对不对得上都用掉；停止也把它清掉。
  编号由页面生成，只用来把两下对上，不是口令（同一用户的进程想发什么就发什么，§9.4）。继续、停止点一下就发。
- **本机脚本只能停**（`app/server.py CONTROL_SOURCE`；轮廓 §5.6、§9.2 第 6 条）：`_ws` 处理每一条控制消息时记下是哪种连接
  （带本机同端口 Origin 的页面是 `page`，没带 Origin 的本机进程是 `local`），处理完复原。开始、继续来自 `local` 的：不读密钥、
  不发，结果 `local_only`（`arm`、`fire` 都一样，也碰不掉控制页刚点的第一下）。停止照发（安全的方向）。不改 `on_control` 的
  签名：直接调 `handle_control` 的测试和老写法拿到缺省的 `page`，按控制页算。
- **在途时**（`phase=sending`）新的指令不发：同一页面连点、另一个控制页同时点，都只发第一个。一般也不回结果；
  只有在途的是开始、继续，新来的是停止时（0.21.3 起）：终端打一行「没有发出（开始还在发送中），稍等再点一次停止」，
  给控制页回一条 `error=in_flight` 的结果（0.21.3 到 0.24.0 回的是 `busy`，页面会说成是闪购拒的），本机动作记录写一对被拒的行（result 的 `error=dropped`，§14）。这个停止不发、
  不排队，要停得等在途那一条回来以后再点。页面按 `control.phase` 把按钮禁用。停止在等着再试（`phase=retrying`）时
  不算在途，见上一条。
- **密钥**：`~/Library/Application Support/FlashSaleHelper/control-token`，每次发之前读一遍（`flash_sale.read_control_token`，
  契约：删掉文件后闪购下次启动会换一个新的）。`O_NOFOLLOW` 打开（文件本身是符号链接就不读）、`O_NONBLOCK`
  （管道、设备文件打开时不卡住事件循环），`fstat` 确认是普通文件，最多读 1025 字节（读满就是太长），按 ASCII 解码、
  去掉首尾空白和换行后必须正好 64 位十六进制。读不到就不发，`error=no_token`，终端带原因代码（missing、symlink、
  not_file、unreadable、too_long、format、no_home），不带文件内容。不查 600 权限位：读的一方查它不能让密钥更安全。
- **请求**（`flash_sale.post_control`）：地址写死 `http://127.0.0.1:9334/<action>`（`CONTROL_BASE`），Host 是
  `127.0.0.1:9334`（aiohttp 默认），`Authorization: Bearer <密钥>`，`Content-Type: application/json`，请求体
  `{"source":"tlt"}`（0.21.3 起，闪购版本 ≥ 0.10.0 时是 `{"source":"tlt","request_id":"tlt-日期-时间-4位十六进制"}`，
  编号合 `[A-Za-z0-9._:-]{1,64}`；没有编号或不合规时逐字节还是前一种，`flash_sale.control_body`）；
  不带 `Origin`、`Sec-Fetch-*`、`Cookie`（`DummyCookieJar`）；不跟随重定向（307、308 跟过去会带着
  密钥再 POST 一次）；`trust_env=False`（不读环境变量里的代理：设了 `HTTP_PROXY` 的机器上，带密钥的请求不能交给代理）；
  连接 2 秒、读 2 秒，总时长最多 4 秒；每次一个短命 session。
- **回话**：200 且 `{"ok":true}`（带了 `accepted` 就得是这个动作）→ 接受；409 → 闪购给的代码；404 / 405 →
  `no_control`；其余见 §9.1 的表。aiohttp 的异常在 `post_control` 里全部换成代码，一个都不往外抛（§9.4）。
- **发布**：发出去的同时把 `phase=sending` 发布出去（别的控制页也禁用按钮），不等广播再发：广播最坏被卡住的页面拖 2 秒，
  「停止」不该跟着晚。轮询和控制两条路的发布在一把锁里排队（`_flash_refresh`），锁里才合成状态，所以页面不会停在旧的进度上。
- **没接受、没发出、出错**：`control` 换回发之前的那一份。例如开始在等生效时点了停止、被闪购拒了（busy），开始照旧等着。
- **退出时不取消在途的请求**：`stop_flash_watch` 只停轮询。POST 最多 4 秒，让它发完——尤其是「停止」，半路取消了不知道
  闪购收到没有。停止的重试也不取消。进程等不等得到它看收尾的时限；结果广播不到也没关系（页面已经关了）。

### 9.3 接受以后：等它生效

- `control` 换成 `{action, phase: "waiting"}`，30 秒（`flash_sale.CONTROL_WAIT_SEC`）里每 3 秒查一次 `/status`，
  并马上查一次（§5）。契约：接口马上返回，不等页面做完；开始后真实页面一般 5–15 秒 `running` 才变 true，
  超过 30 秒还不是就当这次没成功。
- 每一跳查完、发布之前看指令生效没有（`flash_sale.control_done`）：start、resume 是 `running=true` 且 `paused_reason`
  不是 user_interaction；stop 是 `running=false` 而且 `stop_pending` 不是 true（闪购 0.10 起有这个键：停止收下了、还没送到页面时是 true，这时 `running` 可能已经报 false；旧版没有，当 null，照旧只看 running）；只认 `conn=ok` 的状态（连不上、读不出时看不到，不算）。前端
  `flashControlDone` 一字不差（`shared-rules.json` 的 `control_done`），生效了页面就收掉浮层里那句结果。停止一直排着（比如页面没打开）时等满 30 秒照旧发 `not_seen`，按钮旁边排队那句一直在；送到以后两句都自己收掉。
- 第一次看到生效：终端一行「已生效」，不另发结果（状态自己会变）。停止这时就收掉 `control`；开始、继续要等页面也稳下来
  （`flash_sale.control_settled`：连上了、不陈旧、page 不是 loading、error、no_list，§7「开始以后的过渡」）才收，在那之前
  照旧是 `waiting`。状态已经显示生效，所以按钮那边照「`running` 为 true」那一行画（停止能点，§9.6），主句照旧是过渡那一句。
- 等满 30 秒：`control` 收掉。一直没看到生效的另发一条 `{ok: false, error: "not_seen"}`，终端一行，只写看到的，不猜原因；
  看到过生效、只是页面一直没稳下来的不再报，之后照原规则变色。
- 停止一直排着（比如页面没打开）时，30 秒后照旧写「30 秒内没看到闪购停下」，旁边排队那句一直留着；可以到专用 Chrome 的
  闪购面板上处理（面板上点开始会让这次停止作废）。几个标签页里有一个没送到时，LiveCueDesk 可能先报一次「30 秒内没看到停下」再自己收掉。
- 开始的请求没等到回话（`no_answer`、`bad_reply`）时开始键马上放回来；重复开始靠闪购自己挡（开始后 20 秒内回 `busy`，已在运行回
  `already_running`）。开始、继续被回 `no_response` 时浮层写「页面没有回应，说不准有没有执行。先看状态有没有变，不要马上再点。」；
  停止被回 `no_response`（只有旧版闪购会回）仍写「页面没有回应，这个指令不会补做。」。
- 指令还在途时正好跑了一跳轮询：不拿这一跳判生效（在途的开始碰上 `running=true` 也不提前收掉），回来以后照常进入等生效。
- 开始、继续在等生效时的变色规则（页面刷新那几秒不变色）见 §7「开始以后的过渡」。

### 9.4 谁能发、安全边界

- 能发 `flash_control` 的：本机控制页（Origin 是本机同端口的页面），以及**没带 Origin 的本机进程**（curl、本地脚本：
  `app/server.py` 的 `_classify_origin` 把它们也当控制面）——后者只能发停止，开始、继续回 `local_only`（§9.2「本机脚本只能停」）。
  手机同看发不进来（`app/viewer.py` 的 `_handle_inbound` 只认 retranslate）；浮窗页的入站一律丢弃；别的网页过不了 Origin 检查。
- 「本机脚本只能停」和「开始两下都到后端」**防的是误触**（自己的截图脚本、测试工具、别的小程序只发一条消息），**不是安全
  边界**：非浏览器进程想带什么 Origin 就带什么，想发两条就发两条；同一用户的进程本来就读得到密钥。自动化浏览器打开真实的
  8765 会带本机 Origin，技术上能点两下开始，只能靠规矩（项目 CLAUDE.md：自动化浏览器只开演示模式、单独端口）。
- 所以闪购控制的**安全边界是「连得上本机 127.0.0.1 的控制端口」，不是密钥文件的 600 权限**。同一用户的进程本来就能
  直接读那个文件、自己去 POST 9334，借这条路不多得什么；多出来的只是连得上回环、却读不到这个用户 `~/Library` 的进程
  （别的 macOS 账户、带网络权限的沙盒应用）。单用户的中控电脑上可以接受：没带 Origin 的连接本来就能发 `disk_delete`、
  `apply_update`，比开始、停止危险。没做「没带 Origin 的连接丢掉 `flash_control`」：停止要让本机脚本也发得出去（安全的方向），
  而且非浏览器进程想带什么 Origin 就带什么，这道检查挡不住真想绕过的进程。
- 契约本身的限制：有进程占了 9334、又照着契约回 `/status`，就拿得到密钥（本机回环上的明文 HTTP，客户端没法认证
  服务端）。这里能做的是 §9.2 的「发之前看状态」：连上并读懂了、`schema` 是 1、`page` 是契约里的代码才发。这挡得住
  碰巧占着 9334、回了个 JSON 对象的别的服务（只要是对象就算「读懂了」），挡不住存心冒充的进程——它照着契约回就是了。
  碰上那种服务，人点按钮本来也发不出去（页面只在 page 是 ok / no_list 时让开始能点，停止、继续只在 `running`、
  `paused_reason` 这么说时才出现）；这一条挡的是上面说的那些连得上本机控制端口、直接发 `flash_control` 的进程。
- 密钥只在 `_flash_control_run` 的一个局部变量里待到交给 `post_control`：不打印、不广播、不进 config、不写审计。
  aiohttp 的 `ClientResponseError` 的 repr 里带着请求头（也就带着 `Authorization`），所以 `post_control` 把 aiohttp 的
  异常全部换成代码；后端自己出错时终端只打异常的类型名。

### 9.5 终端

每个指令一行中文，等生效的结果再一行。不打印密钥、商品标题：

```
[信息] 闪购助手：中控请求开始 → 已接受
[警告] 闪购助手：中控请求停止 → 没有接受（not_running）        409 的代码、no_control、http_<状态码>
[警告] 闪购助手：中控请求开始 → 没有发出（no_status）
[警告] 闪购助手：中控请求停止 → 没有发出（no_status：schema）   另有 page：回话不像闪购助手的（§9.2）
[警告] 闪购助手：中控请求开始 → 没有发出（no_token：missing）
[警告] 闪购助手：中控请求停止 → 连不上（unreachable）           另有「没有回话（no_answer）」「回话读不出（bad_reply）」
[警告] 闪购助手：中控请求停止 → 出错（failed：RuntimeError）
[信息] 闪购助手：中控请求开始 → 已生效
[警告] 闪购助手：中控请求开始 → 30 秒内没看到生效
[警告] 闪购助手：中控请求停止 → 没有接受（busy），30 秒内每 3 秒再试      停止第一次没被接受、接下来再试（§9.2）
[信息] 闪购助手：中控请求停止 → 已接受（第 3 次）
[警告] 闪购助手：中控请求停止 → 连不上（unreachable），一共试了 11 次
[信息] 闪购助手：中控请求开始，停止的重试作废
[警告] 闪购助手：中控请求停止 → 没有发出（开始还在发送中），稍等再点一次停止
[警告] 闪购助手：中控请求开始 → 没有发出（not_confirmed：too_late）  另有 no_step、no_arm、other_arm、too_soon（§9.2）
[警告] 闪购助手：中控请求继续 → 没有发出（local_only）
[信息] 闪购助手：中控请求开始 → 没有发出（开始、继续还没开放）       发布闸关着（§9 开头）
```

停止再试的中间几次不另打行：第一次没被接受打一行，最后的结果打一行。

0.21.3 起，**这一次请求体里真带了 `request_id` 的**行（已接受、没有接受、连不上……、已生效、没看到生效）末尾多一个编号：

```
[信息] 闪购助手：中控请求停止 → 已接受（编号 tlt-20261127-101530-3fa9）
```

没带编号的（闪购低于 0.10.0、停止收到 400 或 403 后不带编号重发的那一次）、发布闸关着、重试作废、被拒的（`local_only`、
`not_confirmed`、`no_status`）整行同 0.21.2，不加后缀。

闪购那边也会把每个控制指令（包括被拒绝的）记一条 info 级的 alert（例如「🖥 中控请求开始」），浮层的「最近记录」里
看得到。

### 9.6 页面：浮层顶部那一排

`web/index.html` 的 `#flash-ctl`（`tabindex="-1"`）紧跟在浮层标题行下面：`#flash-start`「开始」、`#flash-stop`「停止」、
`#flash-resume`「继续」、`#flash-open`「打开闪购助手」（从最底下挪上来的，§8）。下面依次是 `#flash-ctl-note`（按钮为什么
不在、为什么不能点；三颗按钮的 `aria-describedby` 指着它）、`#flash-note`（指令的结果、断线、open 没打开、内置拉起的进度和结果，`aria-live`），
再往下才是主句、商品表、最近记录。英文和用词见 `docs/i18n-style.md` §1.3、§3 K #167–#175。

**显示什么、能不能点**（`flash.js flashControlView`，纯函数，decisions-step2 的规则）：

| 状态 | 那一排 | 旁边那句（`#flash-ctl-note`） |
|---|---|---|
| 连不上、读不出、正在查看 | 只有「打开」 | 不写 |
| `app_version` 认得出且低于 0.8.0 | 只有「打开」 | 闪购 0.8.0 起才能从这里开始、停止。 |
| `running` 不是 true | 开始、打开；page 不是 ok / no_list 时开始不能点 | page 不是 ok / no_list 时写 page 那句（`flashNotReadyNote`，见表下） |
| `running` 为 true | 停止、打开 | 不写 |
| 再加 `paused_reason=user_interaction` | 停止、继续、打开；page 不是 ok / no_list 时继续不能点 | 同上 |
| `paused_reason=awaiting_approval` | 停止（不能点）、打开 | 确认框处理完以后才能从这里停止。（契约：这时回 409 awaiting_approval） |
| 在途（本页刚点的，或 `control.phase=sending`） | 三颗都不能点，按下的那颗写「正在发送…」 | 不写 |
| 等生效（`control.phase=waiting`，状态还没显示生效） | 按下的那颗写「正在开始…」「正在停止…」「正在继续…」、不能点；开始、继续不能点（闪购这时回 busy），停止照样能点（停是安全的方向） | 不写（免得和「正在开始…」打架） |
| 停止等着再试（`control.phase=retrying`） | 停止写「正在重试…」、不能点（后端已经在试）；开始、继续照常（点了，后端把还没发的重试作废） | 停止还没被接受，30 秒内每 3 秒再试一次。（连不上、读不出时那一排一颗按钮都不出，这句照样写） |
| `stop_pending` 为 true（闪购 0.10 起：停止收下了、还没送到页面） | 开始、继续不能点；停止照上面的规则；胶囊写「正在停止…」，不写「未开始」「运行中」；主句不写「还没开始运行」 | 有一个停止还在排队，等它送到页面再开始。（和 409 `stop_pending` 被拒时的那句是同一句，同一个函数 `flashStopQueuedText`；重试那句优先） |
| 「开始」点了第一下（武装着） | 开始写「再点一次开始」 | 闪购里开着自动发 Giveaway 的话，会一起开始发。（`flashGiveawayNote`；不看数据，每次都写；排在重试、排队、确认框、页面没准备好那几句之后） |
| 和本地服务断开 | 三颗都不能点（「打开」本来就禁用） | 不写 |
| 发布闸关着（hello 的 `flash_start_enabled` 不是 true；0.20.0 起出厂是开的，把闸改回去才是这样） | 开始、继续不出；停止照上面的规则 | 版本那句换成「闪购 0.8.0 起才能从这里停止。」；其余照上面 |

- **页面没准备好时旁边那句**（`flashNotReadyNote`）：照 decisions-step2（用户 10-27 定的「旁边一句说明为什么，照 /status
  的 page 文案」）写 `flashPageText` 的那句，例如「专用 Chrome 停在 TikTok 登录页，登录后才能继续。」——和下面主句里那句是
  同一句，主句管变不变色、排第几，这里管按钮为什么不能点（读屏念按钮时经 `aria-describedby` 一起念到）；认不出的代码写
  「页面状态：」加原样的代码；状态里连 page 都没有时写「页面准备好以后才能从这里开始、继续。」。2026-10-28 审查以前这里
  一律写那句通用的，理由是不和主句重复，但没经用户确认，所以照 decisions-step2 改回来；要换回通用的那句，改
  `flashNotReadyNote` 一处，并请用户拍板后记在这里。
- **确认框里点了取消的暂停**：那一排出「继续」时，主句写「已暂停：有一项没批准。点继续之前，不会自动续开任何闪购。」（2026-12-17 起把后果写出来，标题写「已暂停」，颜色照旧黄），不再叫人「要在闪购的面板上点
  继续」——按钮就在上面；点了以后等生效那几秒，主句下面跟一句「正在继续…」。版本认得出且低于 0.8.0、只剩「打开」时照旧写
  长的那句（`flashPausedText` 的 `resumeHere`，2026-10-28 审查）。
- **版本**：只认两到四段数字开头、后面不再接数字或点的（`0.8`、`0.8.0-rc1`、`0.9.2.1` 认得；`v0.8.0`、`0.8.x`、
  五段的认不出）。四段都比，没写的段当 0（`flash.js flashVersionOlder`）：`0.9.2.1` 比 `0.9.2` 新，`0.8.0.0` 就是 0.8.0，
  `0.7.9.9` 仍比 0.8.0 旧。原先只认两三段，四段的一律当认不出；闪购的说明里出现了 0.9.2.1，四段是它真会发的，
  所以改成认得：0.8.0 及以上的四段版本原先也照常出按钮（认不出），现在是比出来的，结果一样；0.8.0 以下的四段版本原先
  照常出按钮、点了才说没有控制接口，现在和两三段的一样只留「打开」。认不出的照常出按钮，
  回来 404 / 405 就是 `no_control`「这个版本的闪购没有控制接口。」。不记住这个结果去藏按钮：再点一次就再说一次。
- **最底下那句**（`#flash-desc`，`renderFlashControls`）：三颗里有一颗露着就写「这里只能开始、停止和继续，其他操作请到
  闪购里。」（发布闸关着时写「这里只能停止，其他操作请到闪购里。」），一颗都没有时换回第一步那句「这里只显示状态。
  要操作，请到闪购里。」，不和版本那句打架。发布闸开着、状态连不上、读不出或正在查看（`conn` 不是 ok）时，那一排也一颗都没有，
  这时写「闪购开着以后，这里能开始、停止和继续。」；闸关着、版本太旧、还没有状态时照旧。
- **发布闸关着时的主句**：没有「继续」按钮，确认框里点了取消的暂停照旧写长的那句「……在闪购的面板上点继续之前，不会自动续开任何闪购。」
  （`flashLines` 的第三个参数、`renderFlashPanel` 的 `gated`）。
- **「开始」点两下**（`flash.js flashStartClick` + `app.js`）：第一下把字换成「再点一次开始」，6 秒（`FLASH_START_CONFIRM_MS`）
  内再点才发，到点复原；武装后 400 毫秒（`FLASH_START_GUARD_MS`）内的第二下不算——鼠标双击一次就发出开始的话，专用 Chrome
  里的页面会被刷新。定时器被节流没跑也按时刻算（满 6 秒的那一下当作重新点第一下）。关上浮层、重连的 hello、「开始」不在了
  或不能点了，武装都作废。两下都发给后端（§9.2「开始点两下」）：第一下发 `step=arm` 和新编号（把上一句结果收掉），第二下发
  `step=fire` 和同一个编号，后端照同样的 400 毫秒、6 秒再判一次；后端判不过（比如第一下在路上被事件循环耽误了）回
  `not_confirmed`，那句话叫人再点两下。第一下没发出去（断线）就不武装，写断线那一句：不然第二下的 `fire` 后端没见过 `arm`。
  只改这一颗：清空字幕、清空弹幕那套（`confirmTwice`，「再点确认 / Clear?」）不动。停止、继续点一下就发。武装着的时候按钮旁边（`#flash-ctl-note`）写「闪购里开着自动发 Giveaway 的话，会一起开始发。」（2026-11-09，0.20.0）：开始以后，闪购里开着的自动发 Giveaway 会跟着运行（闪购 0.10 起，当天第一批要先在它的面板上批准），`/status` 里没有这个开关的字段，所以不看数据、每次武装都写。
- **发什么**：停止、继续只发 `{"type": "flash_control", "action": …}`；开始见上一条。没发出去（断线）就不装作发出去了：
  `#flash-note` 写「与本地服务断开，正在重连——稍候再试。」，不进在途。
- **在途**：点出去马上把这一排禁用（本页记一个 `flashPending`），不等后端把 `phase=sending` 发回来。放开的时机：状态里
  `control.phase` 成了 sending 或 retrying（之后由状态说了算）、收到任何一条 `flash_control_result`（广播给所有控制页，别的页点的也算）、
  重连的 hello。后端在途时收到的第二个指令直接丢、一般不回话（§9.2；在途的是开始、继续时来的停止例外，回一条 `in_flight`），页面不能一直等它；后端还没处理到这个指令时推来的那份
  状态（`control` 还是 null）不放开。
- **结果**（`flash.js flashResultLine`，写进 `#flash-note`）：接受了（`ok: true`）不写，把上一句收掉——状态自己会变，按钮上
  有「正在开始…」。没接受：闪购 409 的代码写「闪购没有接受：」加契约里这个代码的意思（no_page、login_required、
  captcha 用页面那几句，awaiting_approval 用确认框那句，其余各一句；认不出的原样放进 `translate="no"`）；`http_<状态码>`
  写「没有接受：127.0.0.1:9334 回了 HTTP {n}。」（9334 上回话的不一定是闪购）；本程序这边的代码照后端走到了哪一步写
  「没有发出：…」「发出了，但…看看状态有没有变。」；`not_seen` 按动作写「30 秒内没看到闪购开始运行 / 停下 / 继续运行。」。
  停止被拒在确认框、验证码上（后端不再试）写清去哪儿点：「闪购没有接受停止：专用 Chrome 里弹着确认框。到那里点确定或
  取消，再点停止。」「……专用 Chrome 的页面上有验证码。到那里处理完验证码，再点停止。」（`flashStopBlockedText`；开始、继续
  照旧是上面那几句）。再试过的停止（结果带 `tries`）句子前面加「试了 n 次，」。只写看到的，不猜为什么。
- **停止在等着再试**：状态里的 `control.phase=retrying` 也放开本页记着的在途（同 sending：之后由状态说了算）。
- **过时的结果自己收掉**（审查第 3 条）：`#flash-note` 记着那句是哪个动作的结果；之后某一份状态让 `flashControlDone`（后端
  `control_done` 的抄本，`shared-rules.json` 的 `control_done`）说这个动作已经生效，就收掉——浮层开着、关着都一样。最典型的
  是浮层关着时到的 `not_seen`，之后闪购开始运行了，下次打开浮层不会再看到那句旧话。断线、open 没打开、内置拉起的那几句（§8）不是哪个动作
  的结果，不跟着状态收（关上浮层照旧都收）。
- **焦点**（审查第 5 条）：按下的那颗变成不能点（正在发送…）或藏起来（开始运行了，开始换成停止）时，焦点挪到 `#flash-ctl`
  本身（`focus({preventScroll: true})`，`:focus-visible` 才画焦点环），键盘和读屏的人不会掉出浮层、掉回页面开头。只看重画前
  焦点在不在那三颗上：鼠标点的（焦点在别处）不去动。
- **停止还在排队时的胶囊**（`stop_pending` 严格为 true）：胶囊和顶栏按钮的 title / aria-label 写「正在停止…」，不写「未开始」「运行中」
  （要处理的照常优先）；这时开始、继续露着但不能点（旁边写排队那句，见上表），主句也不写「闪购开着，但还没开始运行。」，别的暂停原因照常写。
- **浮层关着时到的失败结果**：浮层关着时到了 `ok` 为假的指令结果（含 30 秒后的 `not_seen`），顶栏「闪购」按钮变橙，
  title / aria-label 写「闪购 · 要处理」；打开浮层就算看过，橙色收掉，`#flash-note` 里那句失败说明还在，关上浮层时才清。
  那句结果被收掉时（之后的状态显示已生效、又来一条接受了的结果、发新指令）橙色一起清；重连的 hello 带着状态时不清；
  hello 里没有闪购这个键时，结果、橙色记号一起作废。
- **开始、停止换键后的 1.5 秒**（`FLASH_STOP_FRESH_MS`，`flash.js flashStopTooSoon`）：这两颗在同一个位置上，一颗藏起来、另一颗
  顶上来。「开始」换成「停止」（开始生效了）后的 1.5 秒内，「停止」上的点击不算（不发指令、按钮不禁用、字不变），免得「开始」
  点下去的手指顺势点到刚换出来的「停止」，刚开就停。反过来「停止」换成「开始」（停止生效了）后的 1.5 秒内，「开始」上的点击
  也不算（不武装、不发 `arm`），免得连点停止的人接下来两下把开始发出去，刚停就开。只看真的换键：上一次画的时候那个位置上
  露着另一颗，才记时刻（`app.js paintFlashControls`）。一直露着的、页面拿到第一份状态时就露着的、连不上（读不出、正在查看）
  以后又连上的、hello 里没有闪购这个键以后再出现的都不挡；发布闸关着时那个位置上从来没有「开始」，停止照旧点一下就发。
- **开始后的过渡**：等生效时顶栏按钮不变色，主句「正在开始…（闪购在刷新页面）」，胶囊和顶栏按钮的 title 写「正在开始…」
  （不写「未开始」），见 §7。
- **版面**：这一排 `flex-wrap: wrap`，放不下折行，不横向撑出浮层（浮层 440px）。G10 的 `flash-ctl-*` 场景在默认 1000px 窗口
  量：浮层和这一排不溢出、露出来的按钮在同一行、字不被截，顶栏的下限照旧（§12）。

## 10. 顶栏宽度：「Aa」

多一颗按钮要 36px，原来的顶栏余量放不下。用户定的方案甲：有闪购按钮（`body.has-flash-btn`）、窗口窄于 1400px 时，
字号滑块收成一颗 28px 的「Aa」（`#font-btn`），点开的小浮层就是原来的字号控件（`label#font-ctl` 原地改成浮层样式）。
宽窗口、没装闪购时一切照旧。按钮上的字：中文 1000–1399px 只露「闪购」两个字，1400px 起图标加字；英文 1600px 起才露
Flash Sale。实测余量和 G10 场景在 `docs/i18n-style.md` §4.2。

## 11. 隔离

- **手机同看**：`flash_sale`、`flash_control_result` 不在 `app/viewer.py` 的 ALLOW 里，另外显式写进 DENY；
  `replay_snapshot` 只挑固定几个键。手机发不进 `flash_control`、`open_flash_helper`、`flash_find`（入站只认 retranslate）。
- **浮窗**：两种消息都不在 `app/server.py` 的 `FLOAT_TYPES` / `FLOAT_CONFIG_KEYS` 里；浮窗页的入站一律丢弃；
  `float.html` 不加载 flash.js。
- **报警（CLAUDE.md 第六条）**：闪购的提醒走这颗按钮的颜色和这个浮层，不借 status、「疑似违禁词」面板，也不挪报警的位置；
  只有 §15 那四类会让闪购停摆的事，另在顶部现有的持续提示里各出一条。不发系统通知。控制的结果只进这个浮层；浮层关着时到的失败结果另让这颗按钮变色（§9.6）。
- **直播闸**（`tools/livecheck.py`，0.21.0）：9334 上有人应答就不算 idle（以前只认 `running` 是 true）。本程序关了以后闪购和专用 Chrome 还开着，这时测试、无头 Chrome 一律不跑。
- **审计、session 日志**：闪购的指令一条都不写；唯一的例外是监听中的「每场回顾」记账（`app/pipeline_flash_recap.py`，只读轮询交出的状态，写 `flash_round`、`flash_link`，见 `docs/session-recap.md`；`TLT_FLASH_RECAP=0` 关掉）。另写一份本机动作记录（`app/action_log.py`，§14）。终端只在状态跳变时打一行中文（已连上、连不上、读不出、schema 不是 1、
  轮询出错、执行 open、拉起后台），控制指令每个一行、等生效的结果一行（§9.5），不打印商品标题、记录正文和控制密钥。

## 12. 测试

**绝不连真的 127.0.0.1:9334**（开发机上闪购可能正开着，返回的是真实商品；一个真的 `POST /stop` 会停掉直播里
正在续开的闪购），**绝不读真的控制密钥**，也不真的执行 `open`，不真的找 Node、不真的起后台，更不会开出专用 Chrome。

- `tests/conftest.py` 有两层 autouse 夹具，换的是同几样：`flash_sale.app_candidates` 指到不存在的路径、`flash_sale.STATUS_URL`
  指到 `http://127.0.0.1:9/status`、`flash_sale.CONTROL_BASE` 指到 `http://127.0.0.1:9`（没人听的端口），
  `flash_sale.control_token_path` 换成返回一个不存在的路径。会话级那一层比任何模块级夹具都先搭好，同是会话级的也排在
  点名要的那些前面（在那里造的 Pipeline 构造时就取控制地址）；函数级那一层让自己换过这几样的用例结束后退回来。不放进 `pytest_configure`：那样导入测试
  模块之前就换了，`test_flash_sale_control.py` 留的真函数 `REAL_CONTROL_TOKEN_PATH` 就拿不到。任何测试都看不到本机真装的
  闪购、连不到真的 9334、读不到真的密钥。`fetch_status`、`post_control`、`read_control_token` 的默认值都在调用时才取，
  这张网才兜得住。`test_flash_sale_control.py` 末尾两条钉着它（一条从模块级夹具里看会话级那一层），
  `test_pipeline_flash.py::test_a_pipeline_built_in_tests_points_at_no_real_port_and_no_real_token` 钉 Pipeline 这一层。
  钉的时候也不真的去读、去连：`open` 换成只记路径、`tmp_path` 以外一概不打开的替身，POST、GET 换成只记地址、马上抛异常的
  替身——缺省值要是被改成导入时就取，CI 上没有真的密钥文件和 9334，照样是绿的；开发机上则会真的读到密钥，断言失败时还会
  把它印在终端上。
- 0.21.0 起另换三样：`flash_sale.launcher_dir` 指到不存在的路径、`flash_sale.find_node` 换成什么都找不到、`flash_sale.launch_record_path` 指到不存在的路径。`tests/test_flash_launch.py::test_tests_never_see_a_real_launcher_node_or_record` 钉新换的三样；真的起进程的 `flash_sale.spawn_launcher` 在 pytest 里不注入就拒绝；测试总网另有一条进程线（`tests/socket_net.py`）：命令行里有 `launcher.mjs` 的一律拦下，只放行 `allowing_launcher(path)` 登记过的临时文件（Windows 上审计事件给的是整条命令行字符串，只做包含判断，放行不了）。
- 要测「发出去了」：`tests/test_flash_sale_control.py` 在本机临时端口起一个假闪购，照契约「控制」一节逐条检查
  （Host、不带 Origin / Sec-Fetch-*、Bearer 密钥、Content-Type、请求体），任一条不满足回 403、什么都不做——所以
  200 回来了就说明我们发的请求每一条都满足；另有一组对照证明它真的会拦。密钥是 `tmp_path` 里的假文件（`7e57` 重复
  16 次），它的任何一截都不许出现在终端、广播、config 里。409 各代码、404 / 405、超时、重定向不跟随、
  不读环境变量里的代理（本机临时端口上只记账的假代理）都在这里。
- `tests/test_pipeline_flash.py` 的控制部分换掉 `_flash_post`、`_flash_read_token`（假 POST、假密钥）和停止两次尝试之间的
  `_flash_retry_sleep`（拨钟，不真的睡），钉住 no_status、停止当场读 `/status`、停止再试（哪些代码再试、3 秒一次、30 秒为止、
  重试中点开始作废、开始和继续不重发）、发布闸、开始的两下（0.4 秒、6 秒两条边，对不上的每一种）、本机脚本只能停（另有一条
  走真的 `_ws`：没带 Origin 的连接和带本机 Origin 的页面）、在途、等生效、30 秒的两条边、过渡不变色、退出不取消、
  终端两种界面语言下逐字节相同。用例里开始一律用 `tap` / `press` 点两下（arm、单调时钟拨 1 秒、fire）；最后一条整条链走真的
  `read_control_token` + `post_control` + 上面那个假闪购。`RecordingServer` 没有连着的页面，广播从不让出事件循环，
  所以另有两条用 `HeldServer`（卡住一条 `flash_sale` 广播，像慢页面那样）钉住 §9.2 的两件事：在途那一份的广播还卡着时
  POST 已经发出去了；轮询和控制同时发布时，页面最后收到的、config 里的都是最新的控制进度。
- 后端和前端各有一份、必须一字不差的规则（卡住的条件、排序、`control_done`、开始后的过渡），两边吃同一张表
  `tests/fixtures/flash_sale/shared-rules.json`：`test_flash_sale.py` 测后端，node 测试测 `web/flash.js`。改规则先改表。
- 要测「装了」：`attach_flash_sale(platform="darwin", candidates=(tmp 目录,))`。
- 要测有 `flash/`：`monkeypatch.setattr(flash_sale, "launcher_dir", lambda: tmp_path / "flash")`、在里面放一个 `launcher.mjs`、`p.server.port = 8765`、`p._flash_platform = "darwin"`，再换掉 `_flash_find_node`、`_flash_start_launcher`、`_flash_recorded`、`_flash_write_record`、`_flash_launch_sleep`（`tests/test_flash_launch_pipeline.py`）。
- 要测「连上了」：`tests/test_flash_sale_http.py` 用 `aiohttp.test_utils.TestServer` 在本机临时端口起假的 `/status`，
  照契约检查 `Host`（不对就回 403）；连得上不回话、回到一半断开、回的不是 HTTP 这几种用本机临时端口上的裸 TCP 对端
  （或只 `listen()` 不 `accept()` 的套接字）测。`tests/test_pipeline_flash.py` 换掉 `_flash_fetch`、`_flash_exec`、
  `_flash_mono`、`_flash_sleep`，不起真的网络和子进程。
- 夹具：`tests/fixtures/flash_sale/{idle,running,awaiting}.json` 是契约的虚构样例原样（标题都是「(Fictional)」，
  店铺是 `example_shop`）；`message-running.json` 是推给页面的形状，前端的 node 测试用它。
  `test_flash_sale.py::test_the_node_fixture_is_what_the_tracker_sends` 钉着它就是 `StatusTracker` 对 running.json
  计满 60 秒后的输出（只差商品顺序），两边谁改了形状都会红。
- 前端：`tests/flash.test.mjs`、`flash.en.test.mjs`（纯函数 + 假 DOM 渲染）、`flash-button.test.mjs`（整页接线）、
  `popover.test.mjs`（顶栏浮层登记表）。顶部那一排：`tests/flash-control.test.mjs`、`flash-control.en.test.mjs`
  （`flashControlView` 的每条规则、两次点击的 400 毫秒和 6 秒两条边、结果的每一句、不续开原因和序号；`shared-rules.json`
  的四节逐条跑前端那一半；过渡 30 秒的边从页面这一边看：等生效时不变色、`control` 收掉以后照原规则）、
  `flash-control-button.test.mjs`（真跑 `app.js`：在途的放开时机、过时结果收掉、焦点、断线、最底下那句、HTML 结构）。
  批准句和截止句（0.21.3）：后端 `test_flash_sale.py` 钉 `approvals_pending`、`cutoff_at`、`last_stop` 三个键的规整（小整数或 null、无时区和尾部换行、连两次读不到才退回 null、`last_stop` 只留四个键），`test_pipeline_flash.py` 钉三个键推到页面和广播；前端 `flash.test.mjs`、`flash.en.test.mjs` 各 10 条 T3 用例（1、2、99 件，0 和缺失不出现，今天、今晚、别的日子，顺序，只显示不加按钮）。
  `test_flash_sale.py::test_the_panel_ranks_orders_and_quotes_numbers_like_the_backend` 另钉着页面写死的「30 秒」、
  停止再试的 `FLASH_STOP_RETRY_SEC`、`FLASH_STOP_RETRY_GAP_SEC` 和 `FLASH_ACTIONS`、`FLASH_OWN_ERRORS`、`FLASH_QUIET_PAGES`
  三张表与后端一样。
- G10（`TLT_DOM_SCAN=1 pytest tests/test_i18n_dom.py`）：`live-flash*`、`live-flash-zh*`、`home-flash*` 场景，
  `config.flash_sale` 由 `flash_sale.StatusTracker` 从 running.json 生成。顶部那一排另有 `flash-ctl-<种类>`（英文，进扫描）
  和 `flash-ctl-<种类>-zh`：idle、approve（有批准在等、设了截止；批准句钉在主句上，截止句只查 `#flash-detail` 里有「截止时间：」/ `Cutoff:`）、armed（点了一下开始）、queued（停止还在排队，`stop_pending: true`）、running、paused、awaiting、old（0.7.3）、starting（开始被接受、
  页面出错且陈旧）、skip（五种原因、一个认不出的代码、序号）、rejected（409 busy）、gated（在运行、发布闸关着：只有停止），
  除了 gated，hello 里都带开闸的 `flash_start_enabled: true`；默认 1000px 窗口，查哪几颗露出、能不能点、
  文案，量浮层和这一排不溢出、在同一行，顶栏下限不放宽。截图（`TLT_DOM_SHOTS`）带 `--force-prefers-reduced-motion`
  （`SHOT_FLAGS`）：浮层弹出动画半路截下来是半透明的（审查第 8 条）。直播转写进行中不开 Chrome。

## 13. 不做的事

- 除了拉起它的后台（§8）和开始、停止、继续（§9），不控制闪购：不结束它、不重启它、不守着它；浮层里没有批准、续开、新建闪购、改价、加商品这类按钮；
  第一次的确认框照旧在专用 Chrome 里点。
- 只显示有批准在等和截止时间，不替人批准（没有批准按钮，不新增消息类型）。
- 不显示在手机同看页和浮窗里。
- 不翻译商品标题和记录正文；不显示 `shop`、`page_version`。
- 不用 mdfind 找程序，不按 bundle id 打开。内置拉起按写死的文件夹找，不找 .app。
- 仓库里（代码、测试、注释、文档）不出现真实的品牌、店铺、主播名，测试只用契约里的虚构样例。

## 14. 动作记录（0.21.3）

每次点开始、停止、继续，电脑上记一笔带编号的记录。界面上看不到；不进审计、不进 session 日志、不进手机同看。给人事后查
「那一下是谁按的、闪购收没收到、后来页面有没有变」。

- **文件**：`logs/actions-YYYYMMDD.jsonl`（目录取法：环境变量 `TLT_ACTION_LOG_DIR` 优先，没设就是会话日志所在的 `logs/`，
  测试夹具会换）。一天一个、权限 600、只追加、一行一条 JSON。构造时不建目录、不写文件，写的时候才取目录。磁盘清理只认
  `session-*.jsonl`，这个文件不列、不删。升级时是否保留没核实：`updater.py` 里没有 `logs` 的名单，更新靠 `git pull`，已跟踪以外的文件不动。
- **编号**：`tlt-YYYYMMDD-HHMMSS-<4 位十六进制>`（`action_log.new_command_id`，同一秒撞上已有的重抽，最多 5 次）。每条被处理的指令
  一个编号：写 `request` 行、设 `_flash_ctl_cmd`；它的结果、等生效的结果都挂在这个编号下。闪购 ≥ 0.10.0 时请求体带同一个
  编号（§9.2），所以闪购自己的记录里也有它。第一下 arm、被丢掉的（在途中再点、停止在等重试时再点停止）什么都不写；例外是开始、继续在途时来的停止：写一对被拒的
  request / result（request 没有 `reason`，`prev_cmd` 是在途的那一条；result 的 `error=dropped`）。
- **行的种类**（键集合固定，值只收白名单：编号、版本、代码按写死的格式 `fullmatch`，其余记 `other` 或 null，没有放自由文本的地方，
  所以商品标题、控制密钥、主播名都进不来；文件里不放中文字符串）：
  - `request`：发出或被拒的一条指令（动作、来源 page 或 local、是否被拒和原因、闪购版本、请求体有没有带编号、开始两下的间隔毫秒、
    发它之前还在等的那条指令 `prev_cmd`）；
  - `result`：它的结果（成功与否、错误代码、`detail`、一共试了几次）；停止收到 400、403 后不带编号重发时 `detail` 是 `retry_no_id`（`retry_no_id` 只说明又不带编号发了一次，不说明编号有问题：结果还是 `http_403` 时，查密钥、来源、Content-Type）；
  - `seen`：等生效那一段里看到生效（`done`）或等满没看到（`not_seen`），写在**当时等着的那条指令**名下：新指令没被接受、旧进度换回来时
    写在旧的名下，新指令被接受顶替了旧的就写在新的名下；
  - `observed`：每一跳轮询看到 `running`、暂停原因变了，或闪购自己报的上一次停止（`last_stop`）变了。`source` 只有 `tlt_command`
    和 `unknown`：指令在等生效、方向对得上（停止 ↔ running 变 false，开始、继续 ↔ 变 true，暂停原因只有继续时变成没有）算
    `tlt_command` 并带 `matched_id`，同一跳生效也算；指令收掉进度后 60 秒内（含第 60 秒）方向对得上的也算；没被接受的指令不认领任何变化；
    拿不准一律 `unknown`。`last_stop` 要这一跳和上一跳都是真读到的、`page` 都是 `ok`、`stop_pending` 不是 true 才读，第一次只当基线，
    `at` 变大或同一个 `at` 下 `(how, by, request_id)` 变了才写 `stop_reported`；回显只记是不是我们最近 4 条发出去的指令的编号（被拒的没发出去，不算），别人的编号不记；`by` 只记 tlt、panel、auto、launcher、unknown（unknown 是闪购对没写来源的请求报的），别的记 other（别的程序自己起的名字不进文件）；`how` 照格式收；
  - `gap`：之前写失败过，下一次写成功时先补一行（丢了几条、从什么时候起）；
  - `capped`：封顶了，每一档只写一次。
- **封顶**：一个文件最多 1 MB（停止另有 64 KB 余量只给停止的行）；被拒的开始、继续合起来另有 200 KB 预算（停止永远不占）；`observed` 另有 100 KB。
- **写失败**：一律吞掉、计数，不挡指令；记录自己不打印，要说的事（写不进去、写满了）由 `pipeline_flash.py` 在终端各说一次。
- **不碰**：不读闪购的 `control.log`、`click.log`、数据目录和密钥；密钥只进 `post_control`，记录里没有它的位置。

## 15. 顶部提示：四类会让闪购停摆的事

中控多半盯着字幕和弹幕，不会去看顶栏「闪购」按钮的颜色。下面四类事，在 LiveCueDesk 最顶上现有的持续提示（`Pipeline._incident`，
和「接口检查」「崩后重启」同一个通道）里各出一条。代码在 `app/pipeline_flash_remind.py`，`_flash_tick` 里每一跳调一次，
只读轮询交出的状态，不多连闪购任何口、不发任何指令。页面、× 的画法都是现成的，只在 `web/app.js` 的
`DISMISSABLE_INCIDENTS` 里加了四个 id。

| 提示 id | 事 | 凭哪个字段认 | 多久才出条 |
|---|---|---|---|
| `flash:self_stopped` | 闪购自己停了 | `last_stop.by` 是 `auto`，而且这一条是我们亲眼看到出现的（比基线新），此刻 `running` 不是 true | 马上 |
| `flash:gone` | 没有回应（没了或连不上） | `conn` 是 unreachable 或 bad_response，连着满 30 秒；没应答之前最后一次读到的状态 `running` 是 true、没有 `stop_pending` | 30 秒 |
| `flash:failing` | 连着没执行成 | `paused_reason` 是 `error` | 马上 |
| `flash:dialog` | 专用 Chrome 里有确认框在等 | `paused_reason` 是 `awaiting_approval` | 连着 10 秒 |

- **自己停了** 只认 `by=auto`。主播在面板上点的停止（`panel`）、LiveCueDesk 发的停止（`tlt`）、认不出是谁（`by` 缺、别的字符串、`launcher`）
  都不出条。`last_stop` 要连着两跳 `page` 是 `ok`、`stop_pending` 不是 true 才读，第一次读到的当基线，所以 LiveCueDesk 刚打开时就在那里的旧停止
  不出条。闪购要自己报 `last_stop` 才有这一类；不报的版本里它一直是 null，这一类就不出条。
- **每天都有的「等你批准」**（`approvals_pending`）和截止时间（`cutoff_ms`）不出条，只留在闪购面板里。验证码、登录页、卡住、
  陈旧、`user_interaction` 也不在这四类里，只让顶栏按钮变色。
- **同一件事只一条**（固定 id，不带 `session:`：不属于哪一场，换场不清）；事情没了自己撤（再次读到 `running`、暂停原因没了、
  又有回应、新的停止不是 auto）；点 × 收起以后，同一回事不再挂，没了又来了才重新挂。
- **手机同看不显示**：四个 id 都在 `app/viewer.py` 的 `PRIVATE_INCIDENT_IDS` 里。
- **总开关**：「闪购 → 闪购提醒」（`web/index.html` 的 `#flash-remind-card`，在闪购卡片的展开区里），存设置键 `flash_remind_enabled`
  （缺省为真，出厂开）；环境变量 `TLT_FLASH_REMIND=0` 也能关（测试用）。关着时什么都不算：已挂的当场撤掉，状态丢掉，
  再打开等于 LiveCueDesk 刚启动（第一次读到的停止只当基线）。首页在直播中隐藏；直播中不想看哪一条，点它右边的关闭按钮。
- **LiveCueDesk 没在听时**（下播了、还没开播）闪购退掉不算「没有回应」，连着没在听满 30 秒才当成下播了：这时已挂的撤掉、「确认框」「连续失败」也撤掉、记号清掉，不留到下一场；
  不满 30 秒（点停止再开始、换直播间的那十来秒）一概不撤不清，没挂的也不新挂。所以「没有回应」「自己停了」只在 LiveCueDesk 正在翻译的时候提醒，
  「确认框」「连续失败」什么时候都提醒。
- **「没有回应」挂出那一刻**，界面上还挂着的「确认框」「连续失败」先撤下（那时已经说不准了）；
  再连上、事情还在就马上再出；点过 × 的不再出。
- 文字中英成对，登记在 `docs/i18n-style.md` 的 #199；先说对直播的影响，再说能做的事，不猜原因。
- 测试：`tests/test_pipeline_flash_remind.py`（`tests/conftest.py` 默认把这个功能关掉，免得别的闪购用例多出一条提示；那个文件里写了
  `FLASH_REMIND_ON = True` 才打开）。
