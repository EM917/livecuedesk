# comment_guard/: rules and word lists for Comment Review · 弹幕留意的规则与词表

Comment Review marks viewer comments that may need attention, such as insults, scam claims and spam. It only reads:
it never deletes a comment or blocks anyone. This folder holds the default word lists (`defaults/`) and notes for
maintainers. The rules are in `app/comment_guard.py`. All examples are made up. The full notes are in Chinese.

这个目录放「弹幕留意」（Comment Review）规则层用的词表和说明。规则代码在 `app/comment_guard.py`，
这里只说机制。**示例一律用虚构内容**（虚构主播 `luna_demo`、虚构品牌 Marca Ejemplo）；真实的主播词表、
品牌词表、竞品名单、关注名单都是个人数据，只放本机，不进仓库（`.gitignore` 已忽略 `local/`、`marked/` 等）。
用户视角的说明在 `docs/comment-review.zh-CN.md`，界面细节看 `web/guard.js` 和 `tests/guard*.test.mjs`。

## 目录

```
comment_guard/
  README.md              本文件（入库）
  defaults/              入库，程序直接读，不复制（学 banned_fuzzy_policy.txt：复制出来的副本收不到升级）
    insult.txt           辱骂 / 威胁 / 涉性言语
    accuse.txt           说假货、骗子；号召举报或不买；扬言举报
    promo.txt            引流 / 冒充官方
    interact.txt         互动词、国家名、正向词簇、正向表情（刷屏豁免）
    cues.txt             负面线索（只决定送不送模型）
    thresholds.txt       阈值（数字以这个文件为准）
    prompt-v1.txt        模型复核的提示词（英文数据；改了升版本号，哈希写进审计）
  local/                 gitignored，用户自己编辑；目录不存在也行，程序不主动生成（「弹幕留意」里「规则」那一行点「打开」才建）
  marked/<主播小写>.json  gitignored：关注名单
  bench/                 gitignored：本地模型实测记录（本地模型没有排期）
  retained/              gitignored：可选留存（后续 PR）
```

## 接线、开关和关注名单

接线在 `app/pipeline_guard.py`，关注名单的存储在 `app/comment_marks.py`，文件格式、上限、过期、写盘失败怎么办看
它的头注释和 `tests/test_comment_marks.py`。

- **开关**：`settings.json` 的 `comment_guard`（`enabled` 缺省开，`backend` 只有 `none` / `claude`）。
  直播中不改，下一场生效。**应急总开关**：环境变量 `TLT_COMMENT_GUARD=off`（也认 `0` `false` `no`），
  不管设置里写什么都整体关掉，弹幕照常显示（`tests/test_comment_guard_pipeline.py` 钉着）。
- **直播里出任何错都放行**：`observe` 同步、纯 CPU、自带预算，出错原样放行弹幕；名单写盘失败不丢脏标记，
  坏文件改名成 `.bak-<时间>`、读不到时不覆盖，都按空名单继续。
- **审计只记计数**：弹幕原文、昵称、账号一律不进审计（`tests/test_audit_guard.py` 的
  `test_nothing_from_the_comments_reaches_the_audit_file`）。
- **多账号同一句只数、不报**（用户 2026-10-14 决定）：不同账号发同一句话，几乎都是主播要求的抽奖口令（giveaway），
  所以没有琥珀、没有顶部条的数、没有抽屉事件；引擎照常数，记在 `session_end.comment_guard.chorus`。
  同一条弹幕被别的规则命中（红条档词条、链接电话、单人刷屏）时照旧按那条规则标。
  口令里只带语气线索的弹幕，口令成形后不再送模型复核，免得一场抽奖口令占满复核额度。
- **只在中控电脑上**：标红、顶部条、关注名单、模型意见都不发手机同看，也不放首页；
  `tests/test_viewer_filter.py` 的 `test_the_three_guard_message_types_are_known_and_never_allowed` 钉着。
  程序对 TikTok 只读：不删弹幕、不禁言、不拉黑。不改 `banned_terms.txt`、`app/detector.py`。

## 模型复核（Claude Haiku 5.5）

代码在 `app/comment_review.py`，提示词在 `defaults/prompt-v1.txt`（英文、固定不变；改了要升版本号，
哈希写进 `session_start.comment_guard.prompt_hash`）。在首页「弹幕留意」卡片里选，默认不用模型。送审范围、限频数字、请求参数、
审计字段名都以 `app/comment_review.py` 的常量和 `tests/test_comment_review.py` 为准。

- **只送规则筛出来的灰区**；明确的红条、刷屏、链接和电话、主播本人、房管、可信名单里的人都不送。
- **打码后才出本机**：电话、链接、邮箱、`@账号` 换占位；**不发**昵称、uid、handle、主播名、时间戳
  （`tests/test_comment_review_mask.py`、`test_the_request_never_carries_nicknames_ids_handles_or_the_streamer`）。
  打码之后还认得出联系方式的，不送。
- **合并只加不减**：模型能把琥珀升红、把 note / 线索升成琥珀，**不能撤红、不能降级**，升出来的红条不自动加入
  关注名单；命中还没确认的词条（`pending`）和第一人称自指（`self`）的琥珀只写意见、不升红，
  没确认的词条不被模型绕过（`test_a_red_is_never_demoted_or_withdrawn_and_is_not_even_sent`、
  `test_pending_ambers_get_an_opinion_but_the_model_cannot_open_an_unconfirmed_entry`）。
  界面只显示类别名和从原文截出的证据，模型自己写的句子不上界面。
- **直播里模型出问题只退回规则**：识别积压 >= 10 秒暂停送审、满 30 秒恢复；没密钥、密钥被拒、被限流、连不上、
  请求被拒、提示词读不到时都只用规则，规则永远照常。收尾时还没问完的记成「未复核」。
- **花钱**：密钥和翻译引擎共用；单次 8 秒时限；评估脚本 `tools/guard_review_eval.py` 打真接口，直播转写进行中
  拒绝运行（`tests/test_guard_review_eval.py`），花费有硬上限（默认 $0.10），**不主张准确率**。
  用法看脚本头注释。

## 词表格式

沿用 `banned_terms.txt` 的写法，再加一样：

- 一行一个词或短语；`re:` 开头是正则；空行忽略。**注释只能整行写**，行尾的 `#` 会连同词条一起去匹配，自检会报。
- `[段名]` 一行切换后面条目的档位。`[` 开头的行一律是段头，绝不当词条；认不出报 `unknown_section`，缺 `]` 报
  `bad_section`，这一行和**后面的词条**都丢掉。
  红条档的段名后面可以加 `:pending`（`[threat:pending]`）：这一段的词条还没经用户确认，命中只出琥珀。
  `:pending` 只允许加在红条档的段名上，加在别的段上报 `pending_not_red_tier`。
- 词条加载时统一折叠（`fold()`，看 `app/comment_guard.py`）：大小写、重音、拉长、拆字、leet、同形字、不可见字符
  都会被抹平，`re:` 条目跑在**折叠后**的文本上（无重音、无标点、ñ 写 n、小写），要按这个形式写。
- `re:` 条目只能写在交给检测器匹配的段和 `promo` 的 `ask` 段。能匹配空串或任何弹幕的报 `matches_empty`，丢掉，
  免得每条弹幕都成了红条。同一词条写在多个段里取最严的档。
- promo 段的 `re:` 里写 `zzat` 表示「同句有 @账号」：折叠会把 `@` 变成字母 `a`，所以规则层在折叠文本末尾补一个标记词。
- 红条档里带 `re:` 的词条多是**收窄过的写法**（词条后面接正常说法就不算，用 `(?!\s+…)` 或 `(?<!…)`），
  正反例钉在 `tests/test_comment_guard_lexicon.py`。agent 新写、还没确认的候选词条用
  `# 候选（agent 新写，待确认）` 标出来。
- `insult` 的 `slur` 是单独一段，确认后可以和 `strong` 分开开关。`mojado / mojada` 在西语里首先是「湿的」，
  所以只认前面或后面带辱骂词的写法。

三层档位（红条档、线索档、豁免档）的段名和单独命中的结果看 `app/comment_guard.py` 的段常量和词表文件头；
哪些红条档段已确认以 `tests/comment_guard_confirmed.py` 的 `RED_CONFIRMED` 为准。
匹配的取舍：模糊匹配（编辑距离）全关，因为打字的错误是漏字、换位、拉长，不是听错字母，而且 5–7 个字母的词撞车严重；
变体档（单复数、阴阳性）只对 `insult/strong` 和 `accuse/assert` 开，免得 perro 被当成 perra。
`target`、`assert-frame`、否认式、问句、`@账号` 引流和电话的判定细节都是代码加测试（`tests/test_comment_guard_rules.py`、
`tests/test_comment_guard_lexicon.py`）里的行为，宁可多报一个可见的；顾客报自己账号（`mi ig @x para el sorteo`）
会和引流写法分不开、也出红条（结构信号，不自动加人），要不要为抽奖、账号问题单独放行由用户定。

## 确认红条档词条

红条档的词条是业务判断：**agent 只产出候选，用户逐条确认**。出厂词表里每个红条档的段都写成
`[段名:pending]`，命中只出琥珀（`amb == "pending"`），不标红、不自动加入关注名单。
同一条弹幕里既有已确认命中又有待确认命中时，按已确认的出红条。

用户确认一条（或一段）的流程：

1. 先跑碰撞计数，看每条词条在主播口播里撞了多少句：
   `nice -n 19 python3 tools/guard_collision.py --logs ~/tiktok-live-translator/logs --section insult/threat`
   （纯 CPU、只读；**直播转写进行中会拒绝运行**；语料为空会报错退出。
   `--logs` 不写时，仓库自己的 `logs/` 不存在就退到 `~/tiktok-live-translator/logs`。）
   新增或收窄一条词条之前，还要拿一批虚构的「顾客正常说法」过一遍，确认没有新增任何可见（红或琥珀）的误报；
   碰撞的删掉或收窄，并在 `tests/test_comment_guard_lexicon.py` 里钉一条正常说法和一条恶意说法。
2. 把确认过的词条从 `defaults/*.txt` 里的 `[段名:pending]` 挪到**同一个文件里**不带 `:pending` 的同名 `[段名]`
   （没有就新建一段）。整段确认就把段名的 `:pending` 去掉。
3. **同一个提交里**改测试，**只有两处**：
   - `tests/comment_guard_confirmed.py` 的 `RED_CONFIRMED` 加上这一段（`(文件, 段名)`，例如 `("insult", "threat")`）。
     读出厂词表的测试都由它驱动，不需要再改别的期望。
   - `tests/fixtures/comment_guard/` 里的夹具是出厂词表去掉 `:pending` 之后的快照
     （`test_fixture_lexicon_equals_the_defaults_without_pending` 钉着，红了就是两份漂移了）。整段确认夹具不用动；
     逐条挪过去的话，重新生成一遍：
     ```
     for f in insult accuse promo interact cues thresholds; do
       { head -1 tests/fixtures/comment_guard/$f.txt
         sed -E 's/^\[([a-z0-9-]+):pending\]$/[\1]/' comment_guard/defaults/$f.txt; } > /tmp/$f.fx
       mv /tmp/$f.fx tests/fixtures/comment_guard/$f.txt
     done
     ```

`thresholds.txt` 里的 `accumulate_red` 同样算红条档开关（写成 `accumulate_red: off`）：默认累计只出琥珀，
改成 `on` 等于打开一档红条，须用户确认。

## 本机叠加：`local/`

`local/` 整个 gitignored。目录不存在也行。agent 不碰这里。

| 文件 | 内容 |
|---|---|
| `insult.txt` `accuse.txt` `promo.txt` | 同名同格式：普通行 = 追加到所在的 `[段]`；`-词条` = 关掉一条默认（按折叠形式匹配，以后版本里同名词条仍保持关掉） |
| `exempt.txt` | 本机豁免短语（行业词、主播口头禅）。可用 `[insult]` `[accuse]` `[promo]` 分段，不分段就三类都适用 |
| `competitors.txt` | 竞品店名、账号、品牌（引流类用）。默认空；仓库里不放任何具体竞品 |
| `mine.txt` | 自己的号码、链接、账号、邮箱，永不算引流。号码按子串比；账号是精确匹配（`marcaejemplo` 不盖 `@marcaejemplo_oficial`）；域名按 host 比（见下），自家域名下的邮箱（`soporte@marcaejemplo.com`）同样不算；条目可以带账号主页路径（`tiktok.com/@marcaejemplo`，盖住 `…/@marcaejemplo/video/…`，不盖 `…/@marcaejemplo2`） |
| `exempt_domains.txt` | 无害的域名（物流官网等），命中的链接不算引流。按 host 比：host 等于条目或以 `.条目` 结尾，条目带路径时路径还要以它开头；`tienda-marcaejemplo.com`、`marcaejemplo.com.evil.shop`、`marcaejemplo.com.mx`、`marcaejemplo.com.éxito.shop`（带重音的标签也算标签）不被 `marcaejemplo.com` 盖住；host 后面直接粘着表情或标点（`www.marcaejemplo.com😍`）不影响，粘着第二个链接（`…com,https://evil.com`）则不放过 |
| `thresholds.txt` | `key: value`，覆盖 `defaults/thresholds.txt` |
| `trusted/<主播>.txt` | 该主播本人、房管、助理的 uid，一行一个，永不提醒。`judge()` 的 `user` 或 `keys` 里任一个命中就算（不分大小写） |

示例（虚构）：`local/accuse.txt`

```
# 追加一条本场主播的口头禅，别被当成指称
[exempt-phrases]
pestanas ejemplo
# 关掉一条默认
-reportar
```

`defaults/` 也认 `exempt_domains.txt`（可选，目前没有）：TikTok Shop 商品链接的写法不凭记忆写，等用户贴一条自家
店里的商品链接核对之后，再把写法放进 `defaults/exempt_domains.txt`，这样顾客转发商品链接不会被当成引流。

## 阈值和判定结果

阈值的默认值、含义和范围以 `defaults/thresholds.txt` 为准（越界报 `bad_threshold`、保留默认）。两条要记着：
多账号同句的 `brigade_*` 只影响 `chorus` 计数，不上界面；`CostBudget` 要传单调时钟。

`CommentGuard.judge()` 的返回形状看它的文档字符串和 `tests/comment_guard_confirmed.py` 的 `assert_pending`。
几条易错的：

- `lvl` 里 **alert** 是红条，**amber** 是规则自己拿不准的（含 `amb == "pending"`），**note** 不上界面，**lead** 只决定送不送模型。
- 自动加入关注名单只认 `lvl == "alert"` 且 `tier == "red"` 且没有不确定标记（`auto_markable(result)`）；
  账号键还要稳定：`uid_src` 不是 `id` / `id_str` / `sec_uid` 时返回 False，**显式传 `None` 也是 False**。
  链接、电话组合、刷屏都是 `tier == "struct"`，永远不自动加人。
- `flood_brigade` 和 `amb == "brigade"` 是 2026-10-14 之前的多账号同句：现在判定不再产生，只留在 `web/guard.js` 里认旧数据。
- 刷屏必须传真实时间戳：`judge(..., ts=...)` 的 `ts` 是必填、有限的 int / float，否则在改任何状态之前抛错。
- 主播自己的账号按 `handle` 比，**不按昵称比**（任何人都能把昵称改成主播名）。

## 词表体检

`load_rules()` 的 `Rules.warnings` 是一组只含代码的字典，自检里报告；种类看 `app/comment_guard.py`，最多留 50 条。
`Rules.hash` 是生效词条、阈值和本机叠加里会改判定的几份的指纹，审计里用它还原「当时用的是哪份词表」；`trusted/` 不进。
