# 每场回顾：给维护者的说明

0.22.0 加的。「记录与系统」里的「每场回顾」（Session Recap）：收着，点开一页，说这一场声音接收的比例、中断几次、
字幕/违禁词报警/弹幕/闪购各多少、翻译用量，顶上下拉翻最近 30 场。不弹窗、不响；
一场播完回到首页时，首页最上面出一张小结卡片（同一份回顾，带「打开每场回顾」），再开一场就收起。
主行只写名称和数。声音接收的比例、售出件数是估的，「估算」和怎么数的写在那一行的详情里（点行尾的箭头），
翻译用量的分项也在详情里。没有闪购记录的场次，整页不出现闪购的字。不对断流原因做任何解释（CLAUDE.md 第八条）。

英文的句子全在 `web/recap.js`（按数字拼，中英成对）；术语见 `tests/i18n_terms.tsv`：每场回顾。

## 1. 数据从哪来

数据流：闪购 `/status` 每 3 秒 → `app/pipeline_flash.py` 的 `_flash_tick` → `app/pipeline_flash_recap.py`
（`FlashRecapMixin`，只读、只在监听中）→ `app/flash_recap.py` 的 `FlashRecap` → 这一场审计文件里的
`flash_link`、`flash_round` 记录 → `app/session_recap.py`（只读审计文件）→ `app/pipeline_recap.py` → `web/recap.js`。
不新建任何文件。记录的字段、各种阈值和上限以 `app/flash_recap.py`、`app/session_recap.py` 为准。

- 记账放在 `pipeline_flash_recap.py`，是因为 `pipeline_flash.py`、`flash_sale.py` 里不许出现 audit、incident
  （`tests/test_pipeline_flash.py` 用语法树钉着），那边只多一行调用。
- `app/flash_recap.py` 只做纯逻辑，不碰控制、不读密钥、不做 IO、不打印（`tests/test_flash_recap_pure.py` 钉着）。
- 接线只认这一场自己的会话状态和审计：晚死的旧任务只收自己的轮（CLAUDE.md 第七条 `my_audit` 的道理）。
- 断开超过 120 秒回来，先把没收的轮全收掉再从头算；回来第一眼就在 `live` 的商品，开头没看到，记 `mid=true`。
- `TLT_FLASH_RECAP=0` 整个关掉；出错只在终端说一次，不挡轮询、不挡关审计。

## 2. 审计里多了什么（隐私）

只有代码、数字、时间和截到 30 字的商品名。商品名只进本机的审计文件，终端、推给页面的闪购状态、手机同看里都没有
（`tests/test_pipeline_flash_recap.py` 的 `test_the_terminal_stays_silent_in_normal_operation`、
`test_a_failure_inside_the_recap_is_said_once_without_the_title_and_never_raised`）。
`recap_of` 的返回值里没有字幕原文、译文、弹幕、主播名、房间地址（`tests/test_session_recap.py`、
`tests/test_pipeline_recap.py` 的 `test_the_reply_has_no_caption_text`）。

## 3. 怎么算

- 声音接收 = `audio_sec` ÷ `heard_span_sec`；更早的场次退回 `monitored_sec`（含加载模型，偏低）。
- 中断：每一轮拉流结束算一次，被外面结束的（`END_FROM_OUTSIDE`）最后那一轮不算；
  `reconnect_exhausted`、`internal_error` 和没有收尾记录的不减。
- 没有 `session_end`（崩了、被强杀）的场次 `complete=false`，数字只到最后一条 `stream_summary`。

## 4. 怎么推、怎么看

- 手机同看、浮窗收不到：`recap` 不在 `app/viewer.py` 的 `ALLOW` 里，`recap_summary` 不在 `FLOAT_CONFIG_KEYS`
  （`tests/test_pipeline_recap.py` 的 `test_phone_viewing_and_the_float_window_never_get_recap`）。
- 点行头不走 `bindRow`：每次展开都回到最近一场，永不自动展开（`tests/recap-row.test.mjs`）。

## 8. 翻译用量（只记 Claude）

回顾页多一行「翻译用量」：主行写这一场用了 Claude 多少次、一共多少 token，
详情里分四类写次数、输入、输出。有的类没报 token 数时，合计只含报了的那几类，那一类在详情里写「未返回 token 数」。
**不显示钱**：单价会变，写死的价目表过期了就是错的钱；账单到各接口的后台看。

- **为什么详情里写「实际用量可能更高」**：只记拿到回应的请求；超时、取消、连不上的对方可能也计费，没记。
  上一场已经开了新账之后才回来的旧场调用记进下一场；两场之间的（比如在「字幕 → 翻译引擎」里试翻译）记进上一本，
  那一场已收尾，不出现在任何回顾里。
- **什么时候不画这一行**：只用本机模型的场次和 0.22.x 以前的老场次页面分不出来，所以都不画，也不写「不花钱」。
- **记账坏了**：记账整段 try，只在函数里 import `usage_meter`，所以怎么出错译文都不变
  （`tests/test_usage_isolation.py`）。出过一次错，`translator._USAGE_BROKEN` 置位，这次运行里不再记，
  直到重启。某一场突然没有这一行，先看是不是这个。
