# 首页的「闪购」卡片和顶栏的小格：给维护者的说明

中控电脑上有闪购部分（本程序文件夹里的 `flash/`，单独装的 `.app` 也还认）时，控制页首页多一张「闪购」卡片（直播时是顶栏上的一颗小格），点开是它的面板（首页在卡片那一排正下方展开，直播中是一整列面板）：
闪购开没开、要不要人处理、每个商品的状态、最近的记录，外加「打开闪购助手」。闪购 0.8.0 起浮层里还能「开始」「停止」「继续」（§9）。

本程序做的只有三件：读闪购的状态、替人按那三个大按钮、把闪购的后台拉起来。不新建闪购、不改价、不加商品、不批准、不续开；
第一次的确认框照旧在专用 Chrome 里点。本程序自己不碰 TikTok。

对外的说明在 README「闪购」一节、`docs/flash-sale-console.md`、`docs/flash-sale-guide.md`；这一份是给维护者的。英文写法看 `docs/i18n-style.md` §1.3、§3 K。
接口本身（字段、代码表、控制的条件）以 `docs/flash-status-contract.md` 为准，这里不再抄。

## 1. 数据流

```
闪购  GET http://127.0.0.1:9334/status
   ▼
app/pipeline_flash.py  FlashSaleMixin._flash_watch
   │  app/flash_sale.py：fetch_status → StatusTracker.update
   │  叠上控制指令的进度 control（§9），和上次发布的比，没变就不发
   ▼
server.config["flash_sale"] / server.broadcast({"type": "flash_sale", …})
   ▼
web/app.js（接线、未读、开合） → web/flash.js（文案、排序、渲染）

「打开闪购助手」 → open_flash_helper → Pipeline.handle_control（§8）
打开浮层         → flash_find → 再找一次闪购在哪（§2）
「开始」「停止」「继续」 → flash_control → 读控制密钥 → POST 9334/<action> → flash_control_result（§9）
```

轮询节奏的数字看 `app/flash_sale.py` 顶部的常量。页面**不直连** 9334：闪购不回任何 CORS 头，所以由后端取、再推给页面。

每场回顾的记账（`app/pipeline_flash_recap.py`）只多一行 `_flash_recap_note`，商品名只进本机的审计文件；算法和字段见 `docs/session-recap.md`。
`pipeline_flash.py`、`flash_sale.py` 里不出现审计，语法树测试（`tests/test_pipeline_flash.py`）钉着。

## 2. 有没有这个按钮

找法的顺序和规则在 `app/flash_sale.py`（`launcher_dir`、`find_launcher`、`app_candidates`、`configured_app`），测试在
`tests/test_flash_sale.py`、`tests/test_flash_find.py`、`tests/test_flash_launch.py`。要记住的几条：

- 先看本程序文件夹里有没有 `flash/launcher.mjs`，再看 `.app`（两个名字都认，新名字在前）。位置写死，不收页面传来的路径。按完整路径判断和打开，不按 bundle id 打开（它不进公开仓库），不跑 mdfind。
- 都没找到、但 9334 上有像闪购的回话（`flash_sale.status_refusal`）：照样接上，能看能停，只是没有「打开闪购助手」（状态里 `app_found` 是 `false`）。
- 打开浮层时发 `flash_find`，装好、挪位置、改设置都不用重启。启动时什么都没找到、9334 上也没有的，没有按钮就没有浮层，要重启。
- 演示模式（`--demo`）不接闪购：9334 上是真实店铺的真实商品，不能进截图，更不能被演示时的一次点击停掉（`tests/test_pipeline_flash.py` 读 `main.py` 的语法树钉着）。看按钮和浮层用 G10 的 `live-flash*` / `home-flash*` 场景。
- 没装时 `server.config` 里**没有** `flash_sale` 这个键，页面就不画按钮。不在 `Pipeline.__init__` 里检测：测试大量构造 Pipeline，开发机上可能真装着闪购，结果会和 CI 不一样，轮询还会真的去连本机 9334。
- 按钮首页和直播中都显示（用户 10-27 定）：开播前就看得到闪购开没开、要不要登录。

## 3. 闪购的接口（契约摘要）

字段、代码表、`skip`、`checked`、`stop_pending`、控制的条件都在 `docs/flash-status-contract.md`。本程序这边的规矩：

- 连不上（连接被拒）= 闪购没在运行。连得上却不回话不算：闪购卡住时内核照样完成握手，那正是要人去看的时候，见 §4 的 `why`。
- 9334 上回话的不一定是闪购（本机任何进程都能占这个端口），所以后端读体限 1 MiB、宽容解析：不认识的键丢掉（`shop`、`page_version` 也丢），类型不对的当 null，字符串截长、去掉控制字符。认不出的代码原样显示，不给通用文案。
- 旧版闪购没有的键（`skip`、`position`、`checked`、`stop_pending`、`approvals_pending` 等）一律当 null，不补默认值。
- 「不自动续开」那句话看 `checked`；卡住、等续开和排序只认 `enabled`（§6）。

## 4. 推给页面的状态

形状见 `tests/fixtures/flash_sale/message-running.json` 和 `flash_sale.StatusTracker`；`test_flash_sale.py::test_the_node_fixture_is_what_the_tracker_sends` 钉着两边一样。所有键永远都在。要点：

- `conn`：`checking`、`ok`、`unreachable`（连接被拒或连接阶段超时）、`bad_response`（有东西，但没拿到能用的回话，原因在 `why`）。不是 `ok` 时商品和记录全清空，不留旧数据。
- `why` 只有 `no_answer`（连上了但 2 秒内没回话）页面单独说一句，其余都是「返回的内容读不出来」。
- 不下发 `updated_at` 本身：它每 2 秒变一次，下发了去重就失效；只在陈旧时下发换算好的 `updated_ms`。
- `products[]` 最多 300 个、后端已排好序（§6）；`products_total` 比它长时页面写「未列出 n」，不静默丢掉。
- `control`：控制指令的进度，null 或 `{action, phase}`，`phase` 是 `sending`、`waiting`、`retrying`（只有停止）。不带时刻：等多久由后端判，页面不自己计时。
- `title` 和 `alerts[].text` 是**数据**：页面一律 `textContent`，绝不 `innerHTML`（`tests/flash.test.mjs` 里有检查钉着）；商品标题标 `translate="no"`；终端日志不打印它们。
- 时间都是 epoch 毫秒；倒计时由页面拿 `ends_ms` / `next_ms` 用本机时钟自己每秒倒数。

## 5. 轮询节奏与陈旧

- 连续两次没查到才发布：一次抖动不该清空浮层、把按钮染橙、把快满 60 秒的卡住计时清零；真的退出了也只晚 3 秒说。
- 每一跳单独兜异常（一个 `except` 包住整个循环的话，出一次错轮询就永久停了），同一种异常终端只打一行。
- 陈旧：同一个 `updated_at` 在**单调时钟**上停了超过 15 秒。不拿 `time.time()` 去减：合盖睡眠时单调时钟不走、墙钟照走，醒来第一跳闪购多半还没刷新，墙钟一减会白白变一次色。代价是刚连上时要先看满 15 秒。
- `parse_iso` 自己拆 ISO 8601，不用 `datetime.fromisoformat`：CI 最低是 Python 3.10，它不认结尾的 `Z`。

## 6. 卡住（stuck）与商品排序

- 卡住：`state=stopped`、`enabled=true`、`skip=null`，闪购 `running=true`、`paused_reason=null`，连续 60 秒。60 秒来自闪购会话的实测（续开 2–5 秒，循环重设 8–15 秒，商品多时 30–40 秒）；一停就变色的话，每次正常续开按钮都会闪一下橙色。`skip` 不为 null 是闪购说了故意不续开，停多久都不算卡住。`checked` 不参与。
- 商品暂时不在列表里时**不清零，接着计**：0.8.0 起每翻完一轮刷新一次 Buy now，列表先变短再补回，按「不在表里就清零」，排在后面的商品永远攒不满 60 秒。
- 前端 `flashWaitingRenewal`、`flashRank`、`flashSortProducts` 和后端 `stuck_candidate`、`_rank`、`product_sort_key` 一字不差，两边吃同一张表 `tests/fixtures/flash_sale/shared-rules.json`。**改规则先改表。**
- 排序（要人看的在前）：卡住的 stopped → pending → unknown → live → between_rounds → 没卡住的 stopped → no_sale → ended_by_user → 认不出的；同档按 `position` 从小到大，null 在最后。
- 「不自动续开」（`flashAutoRenewOff`，只有前端有这条规则）：`checked` 是 false 就写，是 true 就不写，读不出才退回看 `enabled`。`skip` 不为 null 时那一行最前面写闪购说的原因（`flashSkipText`），认不出的写「不续开：」加原样的代码。
- 浮层先列 40 个，其余收进「还有 N 个」；点开后焦点要是在按钮上就挪到商品列表，键盘和读屏的人不会掉回页面开头。

## 7. 什么时候变色

按钮变橙色并带橙点（形状和颜色一起变，非文字元素对比度 3:1 以上），`title` / `aria-label` 写「闪购 · 要处理」。后端 `flash_sale.attention()` 算 1–5，顺序同下，表在 `shared-rules.json` 的 `attention`：

1. `stale`；2. `page`（login_required、captcha、error，或 no_list 且 running）；3. `paused`（paused_reason 不是 null 也不是 not_started）；4. `stuck`；5. `bad_response`（连得上但 2 秒内没回完也算：闪购卡住时就是这样，按「漏报代价大」归到变色这一边）；
6. 未读的问题记录（前端算）：level=error，或 warn 且正文以 ❌ 开头，和 localStorage 的 `flashSeen` 比。打开浮层即记成已看，但浮层开着期间照**打开前**的画，不然让按钮变色的那一条一打开就不见了；
7. 浮层关着时到的失败指令结果（前端记的，连不上时也算），打开浮层即清（§9.6）。

不变色：连不上（闪购没开）、正在查看、not_started、loading、no_page、`enabled=false` 的 stopped、`skip` 不为 null 的 stopped、ended_by_user、no_sale、unknown。批准和截止时间不进 `attention`，浮层里只写一句（`flashApprovalsLine`、`flashCutoffLine`），LiveCueDesk 里没有批准按钮。

**开始以后的过渡**（用户 10-27 定）：「开始」「继续」被接受、等生效的那段（`control.phase=waiting`，最多 30 秒），第 1 条不算，第 2 条里 page 是 loading、error、no_list 的也不算：`POST /start` 先刷新页面，`/status` 会短暂报这些。这时主句写「正在开始…（闪购在刷新页面）」，按钮不变橙，免得刚点完开始看到红字又去点停止。
只看 `running` 变 true 不够：刷新完 `running` 先变 true，列表回来之前 page 还是 no_list，这时收掉就马上变橙；所以要等页面稳下来（`flash_sale.control_settled`）或等满 30 秒才收。
login_required、captcha、暂停、卡住、读不出这段时间照常变色；停止没有这个过渡。前端 `flashStarting`、`flashNeedsAttention`、`flashLines`、`flashChip`、`flashButtonState` 照同一条规矩，胶囊和按钮 title 这段时间写「正在开始…」不写「未开始」（否则像没开起来、又去点一次）。
继续被接受后同样不变色，但主句写「正在继续…」，不写「在刷新页面」：契约只说 `POST /start` 会先刷新页面，继续没说（不猜，CLAUDE.md 第八条）。要给继续也写「在刷新页面」需要用户确认，目前还没问。

浮层顶部第一句写最要紧的一条（stale → page → paused → stuck → bad_response → 认不出的提醒代码 → 未读记录），只写看到的状态，不写原因（CLAUDE.md 第八条）。

## 8. 「打开闪购助手」

在浮层顶部那一排的最后（§9.6）。页面只发 `{"type": "open_flash_helper"}`，不带参数，页面发什么都进不了 argv。测试：`tests/test_flash_launch.py`、`tests/test_flash_launch_pipeline.py`、`tests/test_pipeline_flash.py`。

- 没有 `flash/` 时：argv 写死成 `open -a <检测到的完整路径>`（`flash_sale.open_argv`），不经 shell；失败只写返回码和系统给的错误号，不解释、不猜原因（CLAUDE.md 第八条）。
- 有 `flash/` 时内置拉起（`_flash_launch_run`，0.21.0 起）：先读 `/status`（连不上隔 1 秒再读一次），有应答就不拉；找 Node（`flash_sale.find_node`，主版本不低于 22）；起 `node flash/launcher.mjs`，argv 写死（`flash_sale.launch_argv`），放进新会话，标准输入输出错误不接回本程序，环境里 `FSA_` 开头的变量全部去掉；之后每秒读 `/status`，最多 `LAUNCH_WAIT_SEC` 秒。任何时候最多一个后台（`logs/flash-launcher.json` 记着进程号和路径）。
- **只拉起**：不结束它、不重启它、不守着它；本程序退出、重启、崩溃、一键更新都不动它；轮询发现连不上也不自动再拉（人在专用 Chrome 里按 ⌘Q 就是要它退出），只有人点那一下才拉。不读、不写闪购数据目录里的文件。拉起整段放后台任务，任何异常都吞掉，不影响字幕和翻译。
- 只收控制页发的（同开始、继续，§9.4）：有 `flash/` 时没带 Origin 的本机进程发来的一律不收。演示模式不拉起（§2）；测试里一律不真的拉起（§12）。
- `handle_control` 立刻返回，`open`、拉起都放后台跑，不挡同一页面后面的「停止」；上一次还没返回时连点只跑一次。
- 结果句子的文案和页面表现看 `web/flash.js`、`app/i18n.py`；这几句不跟着状态收，浮层关着时到的那句留在 `#flash-note` 里，顶栏按钮不变色。句子里不出现 Node、端口，不猜原因；具体原因只进终端。

## 9. 开始、停止、继续（闪购 0.8.0 起）

等于替人按下闪购面板上的那个大按钮：`POST /start`（「▶ 开始自动续开」，先刷新页面）、`POST /stop`、`POST /resume`（确认框点了取消、`paused_reason=user_interaction` 之后的「▶ 继续」）。第一次的确认框照旧弹在专用 Chrome 里等人点。

§9.1–§9.5 写后端（`app/flash_sale.py` 的控制部分、`app/pipeline_flash.py` 的 `_flash_control*`），§9.6 写页面。这一块涉及钱和直播，测试钉得最密，改之前先看测试：`tests/test_pipeline_flash.py`、`tests/test_flash_sale_control.py`、`tests/flash-control*.test.mjs`。

**发布闸**（`flash_sale.START_ENABLED`，0.20.0 起出厂 `True`）：开始、继续会让闪购对观众做事，所以留着当回退，改回 `False` 就回到只有停止。**停止不受闸管**（停是安全的方向）。关着时后端不发开始、继续（不读密钥、不回结果给页面，只在本机动作记录里写一对被拒的行，`error=gate_closed`），页面不画这两颗；页面靠 hello 里的 `flash_start_enabled`（只有 `true` 算开闸）知道，浮窗不收、手机收不到。
测试钉着出厂是开的（`test_the_start_gate_ships_open`）；改回去要同时改它。测闸要显式 monkeypatch。

### 9.1 消息

- 页面 → 后端：`flash_control`，`action` 是 `start` / `stop` / `resume`。开始点两下、两条都发（`step: arm` / `step: fire` 和同一个编号）。只读 `action`、`step`、`id`，别的一概不看（地址、请求头、请求体都写死）；不在白名单 `flash_sale.CONTROL_ACTIONS` 里的什么都不做、不回结果。没装闪购、演示模式同样什么都不做。
- 后端 → 控制页：`flash_control_result`（`action`、`ok`、`error`，停止再试过的带 `tries`），广播给所有控制页；`i18n.DATA_ONLY`、手机 DENY、浮窗不收。只带代码，文案在前端。
- `error` 是后端自己的代码（`flash_sale.CONTROL_OWN_ERRORS`，每个代码的意思写在那张表上面的注释里）、`http_<状态码>`，或闪购 409 给的代码（原样，清洗过；认不出的原样交给页面显示，不猜原因）。
- 0.9.3 起停止在页面刷新、脚本没装好时也收下（回 `queued`），之后照常等 `/status` 的 `running` 为 false 且 `stop_pending` 不是 true。

### 9.2 发送

每一条都有测试钉着（见上面三个文件和 `tests/test_flash_sale.py`）。规矩和理由：

- **开始、继续：发之前看状态**（`StatusTracker.control_refusal()`）：最近一次查 `/status` 必须连上并读懂了，`schema` 是 1，`page` 是契约里的代码（`PAGE_CODES`）。不是就不读密钥、不发（`no_status`）。9334 上回话的不一定是闪购，`{}` 也算「读懂了」，页面照样画；密钥只给刚刚还在好好回 `/status`、样子也对得上契约的那个。代价：闪购以后改了 `schema`、加了 `page` 代码，开始、继续会一直 `no_status`，直到这里跟上。
- **停止：当场读一次就发，没被接受的再试**（`_flash_stop_run`；用户 10-29 同意）。停止是出事时最要发得出去的那一个，上一条挡它的几种情况都不该挡：读失败后隔 15 秒才再读、闪购加了新的 `page` 代码、页面正在刷新。所以不看上一次轮询，发之前当场读一次（`stop_precheck`，连得上、`schema` 是 1 就发，认不出的 `page` 不挡）；没被接受的（`STOP_RETRY_CODES`）隔 `STOP_RETRY_GAP_SEC` 再试，到 `STOP_RETRY_SEC` 为止，每一次都重新读 `/status`、重新读密钥。`awaiting_approval`、`captcha`、`not_running`、`no_token`、`failed` 不再试（要人去处理）。别的指令（开始、继续）一律不自动重发。
- **开始点两下，两下都到后端**（`_flash_take_arm`；用户 10-29 同意）：页面第一下发 `arm` 带新编号，第二下发 `fire` 带同一个编号，离 `arm` `START_GUARD_SEC` 以上、`START_CONFIRM_SEC` 以内才往下走；不是这样的一律不转发（`not_confirmed`，终端带是哪一种）。编号只用来把两下对上，不是口令。继续、停止点一下就发。
- **本机脚本只能停**（`app/server.py CONTROL_SOURCE`）：没带 Origin 的本机进程发的开始、继续一律不读密钥、不发（`local_only`），停止照发。
- **在途时**（`phase=sending`）新的指令不发：同一页面连点、另一个控制页同时点，都只发第一个。只有在途的是开始、继续、新来的是停止时，给控制页回一条 `error=in_flight`，本机动作记录写一对被拒的行；这个停止不发、不排队，要等在途那一条回来以后再点。停止在等着再试（`retrying`）时不算在途。
- **密钥**：`~/Library/Application Support/FlashSaleHelper/control-token`，每次发之前读一遍（`flash_sale.read_control_token`：`O_NOFOLLOW`、`O_NONBLOCK`、`fstat` 确认是普通文件、最多读 1025 字节、必须正好 64 位十六进制）。读不到就不发（`no_token`，终端只带原因代码，不带文件内容）。不查 600 权限位：读的一方查它不能让密钥更安全。
- **请求**（`flash_sale.post_control`）：地址写死 `CONTROL_BASE`，`Authorization: Bearer`，请求体 `{"source":"tlt"}`（闪购 ≥ 0.10.0 时多带 `request_id`，`control_body`）；不带 `Origin`、`Sec-Fetch-*`、`Cookie`；**不跟随重定向**（307、308 跟过去会带着密钥再 POST 一次）；`trust_env=False`（设了 `HTTP_PROXY` 的机器上，带密钥的请求不能交给代理）；连接 2 秒、读 2 秒，总共最多 4 秒。aiohttp 的异常在 `post_control` 里全部换成代码，一个都不往外抛。
- **发布**：发出去的同时把 `phase=sending` 发布出去，不等广播再发：广播最坏被卡住的页面拖 2 秒，「停止」不该跟着晚。轮询和控制两条路的发布在一把锁里排队（`_flash_refresh`）。
- **没接受、没发出、出错**：`control` 换回发之前的那一份。
- **退出时不取消在途的请求**：`stop_flash_watch` 只停轮询。POST 最多 4 秒，让它发完，尤其是「停止」：半路取消了不知道闪购收没收到。

### 9.3 接受以后：等它生效

- `control` 换成 `waiting`，`CONTROL_WAIT_SEC` 秒里每 3 秒查一次 `/status`；契约说接口马上返回、不等页面做完，开始后真实页面一般 5–15 秒 `running` 才变 true。
- 每一跳看指令生效没有（`flash_sale.control_done`，前端 `flashControlDone` 一字不差，`shared-rules.json` 的 `control_done`）：start、resume 是 `running=true` 且 `paused_reason` 不是 `user_interaction`；stop 是 `running=false` 且 `stop_pending` 不是 true。只认 `conn=ok` 的状态。
- 生效：终端一行，不另发结果（状态自己会变）；停止这时收掉 `control`，开始、继续要等页面也稳下来（`control_settled`，§7）。
- 等满：`control` 收掉，一直没看到生效的另发 `not_seen`，只写看到的，不猜原因。看到过生效、只是页面一直没稳下来的不再报。
- 开始的请求没等到回话（`no_answer`、`bad_reply`）时按钮马上放回来；重复开始靠闪购自己挡（`busy`、`already_running`）。开始、继续被回 `no_response` 时浮层写「说不准有没有执行，先看状态有没有变，不要马上再点」；停止的 `no_response`（只有旧版闪购会回）写「这个指令不会补做」。
- 指令还在途时跑了一跳轮询：不拿这一跳判生效。

### 9.4 谁能发、安全边界

- 能发 `flash_control` 的：本机控制页（Origin 是本机同端口的页面），以及没带 Origin 的本机进程（curl、本地脚本：`_classify_origin` 把它们也当控制面）——后者只能发停止（§9.2）。手机同看发不进来（`app/viewer.py` 的 `_handle_inbound` 只认 retranslate）；浮窗页的入站一律丢弃；别的网页过不了 Origin 检查。
- 「本机脚本只能停」和「开始两下都到后端」**防的是误触**（自己的截图脚本、测试工具），**不是安全边界**：非浏览器进程想带什么 Origin 就带什么；同一用户的进程本来就读得到密钥。自动化浏览器打开真实的 8765 会带本机 Origin，技术上能点两下开始，只能靠规矩（CLAUDE.md 第九条：自动化浏览器只开演示模式、单独端口）。
- 所以闪购控制的**安全边界是「连得上本机 127.0.0.1 的控制端口」，不是密钥文件的 600 权限**。多出来的只是连得上回环、却读不到这个用户 `~/Library` 的进程（别的 macOS 账户、带网络权限的沙盒应用）。单用户的中控电脑上可以接受：没带 Origin 的连接本来就能发 `disk_delete`、`apply_update`，比开始、停止危险。没做「没带 Origin 的连接丢掉 `flash_control`」：停止要让本机脚本也发得出去，而且这道检查挡不住真想绕过的进程。
- 契约本身的限制：有进程占了 9334、又照着契约回 `/status`，就拿得到密钥（本机回环上的明文 HTTP，客户端没法认证服务端）。「发之前看状态」挡得住碰巧占着 9334 的别的服务，挡不住存心冒充的进程。
- 密钥只在 `_flash_control_run` 的一个局部变量里待到交给 `post_control`：不打印、不广播、不进 config、不写审计。aiohttp 的 `ClientResponseError` 的 repr 里带着请求头（也就带着 `Authorization`），所以 `post_control` 把 aiohttp 的异常全部换成代码。测试：`test_the_token_never_reaches_the_terminal_the_pages_or_the_config`、`test_a_client_response_error_carrying_the_token_never_leaves_post_control`。

### 9.5 终端

每个指令一行中文，等生效的结果再一行；不打印密钥、商品标题。具体的句子看 `app/pipeline_flash.py`，两种界面语言下逐字节相同由 `tests/test_pipeline_flash.py` 钉着。
闪购那边也会把每个控制指令（包括被拒绝的）记一条 info 级的 alert，浮层的「最近记录」里看得到。

### 9.6 页面：浮层顶部那一排

`web/index.html` 的 `#flash-ctl`：`#flash-start`、`#flash-stop`、`#flash-resume`、`#flash-open`，下面是 `#flash-ctl-note`（按钮为什么不在、为什么不能点，三颗按钮的 `aria-describedby` 指着它）、`#flash-note`（指令的结果、断线、open 的进度，`aria-live`）。
哪颗出现、能不能点是纯函数 `flash.js flashControlView`，每条规则都有 `tests/flash-control.test.mjs`、`flash-control.en.test.mjs` 钉着。原则：

- 连不上、读不出、版本低于 0.8.0 时只有「打开」；`awaiting_approval` 时停止不能点（契约：这时回 409）；在途时三颗都不能点。
- **停止永远尽量能点**（停是安全的方向）：等开始生效时开始、继续不能点（闪购这时回 busy），停止照样能点；停止在等着再试时点开始、继续：只在这一下真发得出去时，后端才把还没发的重试作废；发不了（比如 `no_status`、发布闸关着），重试照旧接着试（`test_starting_while_stop_waits_to_retry_cancels_the_retries`、`test_a_refused_start_while_stop_waits_to_retry_keeps_the_retries`、`test_the_start_gate_closed_leaves_a_stop_retry_alone`）。这时再点停止：已经在试，什么都不做。
- `stop_pending` 为 true 时开始、继续不能点，胶囊写「正在停止…」，不写「未开始」「运行中」。
- 旁边那句写 `flashPageText` 的页面状态（用户 10-27 定「旁边一句说明为什么，照 /status 的 page 文案」）；要换成通用的，改 `flashNotReadyNote` 一处并请用户拍板。
- 「开始」点两下（`flashStartClick` + `app.js`）：第一下变成「再点一次开始」，`FLASH_START_CONFIRM_MS` 内再点才发，`FLASH_START_GUARD_MS` 内的第二下不算——鼠标双击一次就发出开始的话，专用 Chrome 里的页面会被刷新。后端照同样的边再判一次。关上浮层、重连、「开始」不在了，武装都作废；第一下没发出去（断线）就不武装。武装着时旁边写「闪购里开着自动发 Giveaway 的话，会一起开始发。」（不看数据，每次都写）。只改这一颗，清空字幕那套 `confirmTwice` 不动。
- **开始、停止换键后的 1.5 秒**（`FLASH_STOP_FRESH_MS`）：这两颗在同一个位置上。「开始」换成「停止」后 1.5 秒内「停止」上的点击不算，免得点开始的手指顺势点到刚换出来的停止，刚开就停；反过来同理。
- **在途**：点出去马上把这一排禁用，不等后端把 `phase=sending` 发回来；`control.phase` 成了 sending / retrying、收到任何一条 `flash_control_result`、重连的 hello 时放开。
- **结果**（`flashResultLine`，写进 `#flash-note`）：接受了不写（状态自己会变）；没接受写「没有接受：」加这个代码的意思；`http_<状态码>` 写「127.0.0.1:9334 回了 HTTP {n}」（9334 上回话的不一定是闪购）。停止被拒在确认框、验证码上要写清去哪儿点（`flashStopBlockedText`）。只写看到的，不猜为什么。
- 过时的结果自己收掉：某一份状态让 `flashControlDone` 说这个动作已经生效，就收掉那句，浮层开着、关着都一样。
- 焦点：按下的那颗变成不能点或藏起来时，焦点挪到 `#flash-ctl` 本身。
- 浮层关着时到了失败的指令结果（含 `not_seen`），顶栏按钮变橙；打开浮层就算看过，橙色收掉，`#flash-note` 里那句留到关浮层才清。
- 版本只认两到四段数字开头的（`0.8`、`0.9.2.1` 认得，`v0.8.0`、`0.8.x` 认不出），认不出的照常出按钮，回来 404 / 405 就是 `no_control`（`flashVersionOlder`）。
- 发布闸关着时那一排没有开始、继续，最底下那句写「这里只能停止…」，确认框取消后的暂停主句用长的那句（`flashLines` 的 `gated`）。
- 版面：这一排 `flex-wrap: wrap`，不横向撑出浮层（440px）；G10 的 `flash-ctl-*` 场景量过。

## 11. 隔离

- **手机同看**：`flash_sale`、`flash_control_result` 不在 `app/viewer.py` 的 ALLOW 里，另外显式写进 DENY；手机发不进 `flash_control`、`open_flash_helper`、`flash_find`。
- **浮窗**：两种消息都不在 `app/server.py` 的 `FLOAT_TYPES` / `FLOAT_CONFIG_KEYS` 里；浮窗页的入站一律丢弃；`float.html` 不加载 flash.js。
- **报警（CLAUDE.md 第六条）**：闪购的提醒走这颗按钮的颜色和这个浮层，不借 status、「疑似违禁词」面板，也不挪报警的位置；只有 §15 那四类另在顶部持续提示里出条。不发系统通知。
- **直播闸**（`tools/livecheck.py`）：9334 上有人应答就不算 idle。本程序关了以后闪购和专用 Chrome 还开着，这时测试、无头 Chrome 一律不跑。
- **审计、session 日志**：闪购的指令一条都不写；唯一的例外是监听中的「每场回顾」记账（见 §1）。另写一份本机动作记录（§14）。终端只在状态跳变时打一行中文，不打印商品标题、记录正文和控制密钥。

## 12. 测试

**绝不连真的 127.0.0.1:9334**（开发机上闪购可能正开着；一个真的 `POST /stop` 会停掉直播里正在续开的闪购），**绝不读真的控制密钥**，也不真的执行 `open`、不真的找 Node、不真的起后台。

- `tests/conftest.py` 有两层 autouse 夹具，把 `flash_sale` 的 `app_candidates`、`STATUS_URL`、`CONTROL_BASE`、`control_token_path`、`launcher_dir`、`find_node`、`launch_record_path` 都换成没人听、不存在的东西；真的起进程的 `spawn_launcher` 在 pytest 里不注入就拒绝，`tests/socket_net.py` 另拦命令行里有 `launcher.mjs` 的进程。默认值都在调用时才取，这张网才兜得住。钉着它的测试：`test_flash_sale_control.py` 末尾两条、`test_flash_launch.py::test_tests_never_see_a_real_launcher_node_or_record`、`test_pipeline_flash.py::test_a_pipeline_built_in_tests_points_at_no_real_port_and_no_real_token`。钉的时候也不真的去读、去连，断言失败时才不会把真密钥印到终端上。
- 要测「发出去了」：`tests/test_flash_sale_control.py` 在本机临时端口起假闪购，照契约逐条检查请求；密钥是 `tmp_path` 里的假文件，它的任何一截都不许出现在终端、广播、config 里。要测「连上了」：`tests/test_flash_sale_http.py`。
- 后端和前端各有一份必须一字不差的规则，两边吃同一张表 `tests/fixtures/flash_sale/shared-rules.json`：`test_flash_sale.py` 测后端，node 测试测 `web/flash.js`。改规则先改表。
- 夹具：`tests/fixtures/flash_sale/{idle,running,awaiting}.json` 是契约的虚构样例原样（标题都带「(Fictional)」，店铺是 `example_shop`）。
- 前端：`tests/flash*.test.mjs`、`popover.test.mjs`；G10（`TLT_DOM_SCAN=1 pytest tests/test_i18n_dom.py`）的 `live-flash*`、`home-flash*`、`flash-ctl-*` 场景。截图带 `--force-prefers-reduced-motion`：浮层弹出动画半路截下来是半透明的。直播转写进行中不开 Chrome。

## 13. 不做的事

- 除了拉起后台（§8）和开始、停止、继续（§9），不控制闪购：不结束、不重启、不守着；浮层里没有批准、续开、新建闪购、改价、加商品这类按钮。
- 只显示有批准在等和截止时间，不替人批准。
- 不显示在手机同看页和浮窗里。不翻译商品标题和记录正文；不显示 `shop`、`page_version`。
- 仓库里（代码、测试、注释、文档）不出现真实的品牌、店铺、主播名，测试只用契约里的虚构样例。

## 14. 动作记录（0.21.3）

每次点开始、停止、继续，电脑上记一笔带编号的记录，给人事后查「那一下是谁按的、闪购收没收到、后来页面有没有变」。界面上看不到；不进审计、不进 session 日志、不进手机同看。
文件、编号、行的种类、封顶、写失败怎么办，都写在 `app/action_log.py` 开头的说明里。要记住的规矩：

- **没有放自由文本的地方**：每个键过白名单函数，所以商品标题、控制密钥、主播名、异常消息都进不来；文件里不放中文字符串。
- 写失败一律吞掉、计数，不挡指令（实时链路不能被日志拖住）；停止是安全的方向，封顶时另留余量只给停止的行，被拒的开始、继续另有预算，停止永远不占。
- 不碰闪购的 `control.log`、`click.log`、数据目录和密钥；密钥只进 `post_control`。
- `request_id` 同时放进发给闪购 ≥ 0.10.0 的请求体，所以闪购自己的记录里也有它（§9.2）。停止收到 400、403 后不带编号重发时 `detail` 是 `retry_no_id`，它只说明又不带编号发了一次，不说明编号有问题：结果还是 `http_403` 时，查密钥、来源、Content-Type。
- 磁盘清理只认 `session-*.jsonl`，这个文件不列、不删。升级时是否保留没核实：`updater.py` 里没有 `logs` 的名单，更新靠 `git pull`，已跟踪以外的文件不动。

## 15. 顶部提示：四类会让闪购停摆的事

中控多半盯着字幕和弹幕，不会去看顶栏「闪购」按钮的颜色。下面四类事，在最顶上现有的持续提示（`Pipeline._incident`）里各出一条。代码在 `app/pipeline_flash_remind.py`（开头有各类事凭哪个字段认的说明），测试在 `tests/test_pipeline_flash_remind.py`（`tests/conftest.py` 默认把这个功能关掉，那个文件里 `FLASH_REMIND_ON = True` 才打开）。只读轮询交出的状态，不多连闪购任何口、不发任何指令。

| 提示 id | 事 | 多久才出条 |
|---|---|---|
| `flash:self_stopped` | 闪购自己停了（`last_stop.by` 是 `auto`） | 马上 |
| `flash:gone` | 没有回应（之前在运行，连着连不上或读不出） | 30 秒 |
| `flash:failing` | 连着没执行成（`paused_reason=error`） | 马上 |
| `flash:dialog` | 专用 Chrome 里有确认框在等 | 连着 10 秒 |

- 「自己停了」只认 `by=auto`：主播在面板上点的停止（`panel`）、LiveCueDesk 发的停止（`tlt`）、认不出是谁的都不出条；刚打开时就在那里的旧停止只当基线。闪购不报 `last_stop` 的版本没有这一类。
- 每天都有的「等你批准」和截止时间不出条；验证码、登录页、卡住、陈旧也不在这四类里，只让顶栏按钮变色。
- 同一件事只一条（固定 id，不属于哪一场）；事情没了自己撤；点 × 收起以后同一回事不再挂。手机同看不显示（`PRIVATE_INCIDENT_IDS`）。
- **总开关**：「闪购 → 闪购提醒」（在闪购卡片的展开区里），设置键 `flash_remind_enabled`（出厂开）；环境变量 `TLT_FLASH_REMIND=0` 也能关。关着时什么都不算，已挂的当场撤掉。
- LiveCueDesk 没在听时（下播了、还没开播）闪购退掉不算「没有回应」，连着没在听满 30 秒才当成下播：这时已挂的撤掉；不满 30 秒（点停止再开始、换直播间的那十来秒）一概不撤不清。所以「没有回应」「自己停了」只在正在翻译时提醒，「确认框」「连续失败」什么时候都提醒。
- 「没有回应」挂出那一刻，「确认框」「连续失败」先撤下（那时已经说不准了）。
- 文字先说对直播的影响，再说能做的事，不猜原因。
