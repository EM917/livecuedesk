# 每场回顾：给维护者的说明

0.22.0 加的。「记录与系统」里多一行「每场回顾」（Session Recap）：平时收着，右边一行小字「最近一场：听到 96%，断了 2 次」；点开是一页，
说这一场几点开始、多长，声音听到约百分之几、断了几次，字幕、违禁词提醒、弹幕各多少，闪购续开几次、约卖几件（按商品、按轮都能看），用过 Claude 翻译、正常收尾的场次多一行翻译用量（只写至少约多少次、多少 token，不写钱），
顶上的下拉可以翻最近 30 场。不弹窗、不响、不变色（CLAUDE.md 第六条）；只有一场播完回到首页时，首页最上面会出一张小结卡片（时长、听到的比例、断了几次、违禁词提醒、闪购续开五个数，和这一页同一份回顾，带「打开每场回顾」），再开一场就收起。估的数都写「约」。

英文怎么写看 `docs/i18n-style.md` 术语表的「每场回顾」和 §3 的 #187–#195、#201。

## 1. 数据从哪来

```
闪购 /status ──每 3 秒── app/pipeline_flash.py _flash_tick
                                 │  _flash_observe（T4 的动作记录）之后只多一行 self._flash_recap_note(base)
                                 ▼
                 app/pipeline_flash_recap.py FlashRecapMixin（只读 base，只在监听中）
                                 │  app/flash_recap.py FlashRecap：一个商品一轮一条
                                 ▼
          这一场的审计文件 logs/session-*.jsonl 里多 flash_link、flash_round 两种记录
                                 │  （关审计之前由 AuditLog.pre_close 把没收的轮收掉）
                                 ▼
 app/session_recap.py（只读审计文件：list_recaps、recap_of）← app/pipeline_recap.py RecapMixin
                                 │  config.recap_summary（启动时、每场收尾后）；{"type":"recap"}（页面发 recap_get 才算）
                                 ▼
                 web/recap.js（文案、渲染）← web/app.js（点开、下拉、丢迟到的回包）
```

这一行**不新建任何文件**：数据都在审计文件里。`actions-*.jsonl`（T4 的动作记录）不匹配 `session-*.jsonl`，列场次不会混；
这里也不读它。

## 2. 审计里多了什么

只有代码、数字、时间和截到 30 字的商品名（商品名只进本机的审计文件；终端、推给页面的闪购状态、手机同看里都没有）。

- `flash_link`：和闪购的连接，首次和每次变化各一条。`state`：`ok`、`stale`（连上了但闪购的更新时间不动了）、
  `down`（连不上）、`bad`（回话读不懂）；`prev` 是上一个状态。
- `flash_round`：一个商品的一轮收了，一条。`product_id`、`title`、`round`（轮号）、`mid`（中途才看到这一轮的开头）、
  `stock_total`、`start_left`、`end_left`、`sold`（约卖）、`restocked`（补货）、`renewals`（这一轮里续开几次）、
  `observed_sec`（看到了多久）、`closing_drop`（离开 live 那一跳里最后一段下降）、`end`（为什么收：
  `round_changed`、`left_live`、`unknown_timeout`、`gone`、`link_gap`、`session_end`）、`opened_at`、`closed_at`。
- 拉流汇总（`session_end` 和每 5 分钟的 `stream_summary`）多一个 `heard_span_sec`（排在 `monitored_sec` 后面）：从第一帧
  直播音频到现在多久。听到的比例 = `audio_sec` ÷ `heard_span_sec`。别的键一个没动。
- `session_end` 多一个 `api_usage`（只有用过 Claude 翻译的场次才有）：`{"claude_haiku": {"calls", "in", "out"}, "claude_sonnet": …, "claude_other": …, "claude_review": …}`，
  只有数字；一类没拿到合格的用量时只有 `calls`。没有远程调用（只用本机模型、什么都没翻）就不带这个键，session_end 和以前逐字节一样。见 §8。

## 3. 怎么记（`app/flash_recap.py`）

纯逻辑，不 import `post_control`、不读密钥、不做 IO、不打印。每个数都是看到的，库存的升降是两次查询之间的差，所以带「约」。

- 连接不是 `ok`（或 `stale` 为真）当作没读到，不累计。断开超过 120 秒回来：先把所有没收的轮收掉（`link_gap`），表清空，
  每个商品从头算起，和一场刚开始一样：回来第一眼就在 `live` 的，这一轮的开头没看到，按「中途才看到」（`mid=true`）；
  第一眼停着（`stopped`、`between_rounds` 这类已知的非 `live` 状态）的，之后新开的那一轮是从头看到的，不算中途。不超过的接着记。续开的基线不清：断开那段里的续开，回来以后照差值算进新开的那一轮。
- 续开：每个商品每一跳先算 `renewals` 的差值，变大才算续开，变小只重置基线。续开记在它换出来的那一轮上（轮号变了记在新的一轮）。
- 一轮：商品 `state` 是 `live` 时累计；库存降了算卖出、涨了算补货；轮号变了就收旧开新；`state` 变成别的已知状态那一跳，
  这一跳里最后一段下降也算（`closing_drop`），再收（`left_live`）。
- `unknown` 只暂停、不累计，连着超过 120 秒才收。收了以后如果这个商品又回到 `live`，新开的那一轮也算 `mid=true`（开头没看到）；要是它先变成别的已知状态（下架、结束），这个标记就作废，之后完整看到开头的新一轮不算中途。商品不在列表里，连续 2 跳才收（一次抖动不收）。
- 每一跳最多往 `observed_sec` 加 15 秒。一场最多 3000 条 `flash_round`，再多不记（`dropped` 数着）。`flash_link` 一场最多 500 条，再多不记，只在内存里数（`links_dropped`，不写审计也不上页面），所以超了以后回顾里的连接变化条数会比真实少。
- 第一次看到就在 `live` 的商品（比如一场刚开始时，或断开超时回来时），第一轮 `mid=true`：只算看到的那一段。
- `TLT_FLASH_RECAP=0` 整个关掉（审计里就没有 `flash_*`）。出错只在终端说一次（「[警告] 闪购回顾记账出错…」，只有异常种类），不挡轮询、不挡关审计。

接线只认这一场自己的会话状态（`sess["flash_recap"]`）和这一场自己的审计，不是当前审计、这一场已经在收尾的都不记：晚死的旧任务只会收自己的轮
（CLAUDE.md 第七条 `my_audit` 的道理）。`pre_close` 不看 `reason`，文件开着才跑，只跑一次，出错不挡 `session_end`。

`pipeline_flash.py`、`flash_sale.py` 里仍然不许出现 audit、incident（`tests/test_pipeline_flash.py` 读语法树钉着）：所以记账放在
`pipeline_flash_recap.py`，`pipeline_flash.py` 只多那一行调用。

## 4. 怎么算（`app/session_recap.py`）

只读审计文件。顶部只 import 标准库；要用目录时才 `from . import audit`（取 `audit.LOG_DIR`，测试把它指到临时目录）。

- `list_recaps(limit=30, exclude=None)`：最近的场次，新的在前（同一秒的 `-2` 排在后面）。只读每个文件的第一行和最后 64 KB
  （找不到 `session_end` 再翻倍，最多 8 MB）。跳过只有头的、短于 30 秒的；`exclude` 传正在进行的这一场。
- `recap_of(id)`：id 必须整个符合 `session-YYYYMMDD-HHMMSS(-n)`，不然直接返回 `None`（路径进不来）。整个文件读一遍，
  `segment` 只数有文字的条数就丢，不留文字；`alert`、`stream_break`、`flash_link` 只数条数。返回值里只有数字、代码、时间和商品名，
  没有字幕原文、译文、弹幕、主播名、房间地址。
- **听到约百分之几**：`audio_sec` ÷ `heard_span_sec`；更早的场次没有 `heard_span_sec`，退回 `monitored_sec`（从开场起算，
  含加载模型，所以偏低），`heard.basis` 写 `monitored`。
- **断了几次**：`session_end` 的 `breaks`（没有 `session_end` 就取最后一条 `stream_summary` 的）。每一轮拉流结束算一次，
  所以这一场被外面结束的（`END_FROM_OUTSIDE`：`offline`、`user_stop`、`stopped`、`window_closed`、`signal`、`new_session`、`update`、`cancelled`）
  最后那一轮不算断，减一；`reconnect_exhausted`、`internal_error` 和没有收尾记录的不减。`_breaks_by_stream_break` 数 `stream_break`
  记录、同一条规则，只给测试对拍，两种数法必须一致。
- 没有 `session_end`（崩了、被强杀），或者只有崩了以后下次启动补写的那条（`recovered=true`）的场次 `complete=false`，数字只到最后一条 `stream_summary`（补写的那条不带统计），补写过收尾的场次时长按补写记录里的 `ended_at` 算（没有 `session_end` 的才取最后一条 `stream_summary` 的时间）；下拉里加「没有收尾记录」。
- 闪购：`flash_round` 按商品号汇总（最多 100 个商品、每个商品最多 50 轮）。没有这些记录的场次（0.22.0 之前）`flash.has_rounds=false`，页面写「这一场没有闪购记录」。

## 5. 怎么推、怎么看

- `config.recap_summary`：`{id, started_at, duration_sec, complete, heard_pct, breaks}` 或 `null`。启动时（`main.py` 放到后台线程里算，
  不等它、不堵启动，演示模式不调；演示模式下摘要和整页也都直接回空，不读审计）和每场收尾后（`_stop_locked`、`_end_session` 各一处，放在 `if closed_transcript:` 外面，
  字幕记录关没关成都更新）算一次，变了才广播；hello 整份带上。
- `{"type": "recap", "asked", "list", "recap"}`：页面发 `recap_get`（可带 `id`，不带就是最近一场）才算、才发；`asked` 是请求时的 id
  （没带写 `"latest"`），页面据此丢掉迟到的旧回包。读文件放在线程里。
- 手机同看、浮窗收不到：`recap` 不在 `app/viewer.py` 的 `ALLOW` 里（默认拒绝），浮窗只收 `FLOAT_TYPES`；`recap_summary` 不在
  `FLOAT_CONFIG_KEYS`，手机收不到 `config`。`i18n.DATA_ONLY` 登记了 `recap`。
- 页面：`#recap-card`（`web/index.html`）、`web/recap.js`、`web/app.js` 的接线、`web/style.css` 的 `.recap-*`。**点行头不走 `bindRow`**：
  先读这一刻是不是收着，再 `setRowOpen`，再发不带 id 的 `recap_get` 并把 `wantedRecapId` 置回 `"latest"`——所以每次展开都回到最近一场。
  永不自动展开。

## 6. 不做的事

不做顶部提示条，不放首页，不加界面开关，不自动弹出。不对断流原因做任何解释（第八条）：页脚只讲数字怎么数。
违禁词、识别、翻译、重连规则、`StatusTracker` 的判断、`_flash_publish`、`_flash_control*`、`app/audit_recover.py` 一行没动。（翻译用量那一行例外：Claude 拿到回应之后多一次记账调用，见 §8；请求和译文一个字没变。）
演练评估器（T2 甲）读本文件格式的那一块没做，等 T2 甲并进来以后单独做。

## 7. 测试

`tests/test_flash_recap.py`（纯逻辑）、`test_audit_flash_records.py`（记录、`pre_close`、`heard_span_sec`）、`test_pipeline_flash_recap.py`
（接线）、`test_session_recap.py`（九种场次）、`test_pipeline_recap.py`（摘要、`recap_get`、手机和浮窗收不到、收尾重算）、
`recap.test.mjs`、`recap.en.test.mjs`（文案和渲染）、`recap-row.test.mjs`（整页接线）；G10 的 `home-idle` 场景点开这一行扫英文页。翻译用量：`test_usage_meter.py`（账本）、`test_usage_isolation.py`（记账出错不影响译文、不许顶部 import、坏过一次不再试）、`test_session_end_paths.py`（收尾带数、开场不挡）、`test_session_recap.py`（取数）、`recap.test.mjs`、`recap.en.test.mjs`（文字）。

## 8. 翻译用量（只记 Claude）

回顾页在「弹幕」之后、「闪购」之前多一行「翻译用量」（Translation usage）：这一场 Claude 用了至少多少次、输入输出至少约多少 token。
分四类各写一段：字幕和弹幕翻译用的 Haiku、重译和报警上下文用的 Sonnet、换过模型时的「其它模型」、弹幕复核（「模型复核」，单列，不管它用哪个模型）。
token 是接口算钱的单位，回应里报的就是它。**不显示钱**：单价会变，写死的价目表过期了就是错的钱；账单到各接口的后台看。

- **怎么记**：`app/translator.py` 的 `_note_usage`，在 Claude 字幕翻译拿到 200 回应之后（`ClaudeTranslator.translate`）和弹幕复核拿到回应之后
  （`ClaudeReviewer.review`）各调一次，读回应里的 `usage`；账本是 `app/usage_meter.py`，按这一场的 audit 分本、只留最近两本，
  开场时（`_new_session_state`）开账，收尾时（`_session_end_extras`）拷出来写进 `session_end.api_usage`。输入 = 基础 + 缓存读 + 缓存写。
- **为什么写「至少约」**：只记拿到回应的请求；超时、取消、连不上的对方可能也计费，没记。上一场已经开了新账之后才回来的旧场调用记进下一场；
  程序刚起来、还没开过一场时的翻译不记；两场之间的（比如在「字幕 → 翻译引擎」里试翻译）记进上一本，那一场已经收尾，所以不出现在任何回顾里。
- **什么时候不画这一行**：只用本机模型的场次、0.22.x 以前的老场次（都没有 `api_usage`，页面分不出这两种，所以都不画，也不写「不花钱」）；
  没有收尾记录的、崩了补写 `unclean_exit` 的；被崩溃切开、按一场算的（第一版不在 `stream_summary` 里带累计）。
- **Claude 没报用量时**：回应里没有合格的 `input_tokens`、`output_tokens` 时只算次数。所有类都没有 → 整段写「Claude：用量没报上来」，不写数字；
  部分没有 → 那一类写「至少 N 次（用量没报上来）」。一类要输入、输出两个数都在才算有用量。
- **数字写法**：中文 1 万以下写整数，1 万起写「X.Y 万」，四舍五入到一位小数；英文千位加逗号。
- **记账坏了怎么办**：记账整段 try，只在函数里 import `usage_meter`，参数只传现成的变量，所以它怎么出错译文都不变。出过一次错，
  `translator._USAGE_BROKEN` 置位，这次运行里之后都不再记（也不再读那个文件），直到重启程序。某一场突然没有这一行，先看是不是这个。
- **没做的**（以后再说）：DeepL 的字符数、「字幕 → 翻译引擎」里 DeepL 那一行「快用完了」、OpenAI 兼容接口的记账、显示钱、本月合计、用超前提醒。
