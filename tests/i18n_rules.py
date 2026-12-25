"""英文界面几道机械检查用的规则表（G2–G5 与无损证明），只放数据，不放逻辑。

检查逻辑在 tools/i18n_pairs.py（抽对、G2 成对、G3 同中文→同英文、G4 覆盖、G5 静态页）
和 tools/i18n_strip_check.py（剥回中文与基点比）；R13–R16（标点、Title Case、&、数字和单位）
在 tests/test_i18n_style_rules.py，抽英文臂用的是同一套 tools/i18n_pairs.py。术语（中文词 → 英文词、
不许用的写法）在 tests/i18n_terms.tsv。

改这里任何一张表都要写理由：例外清单每一项都是「中文臂 → 为什么可以」，
不许为了让检查变绿而放宽正则。

写英文界面字的几句判断（写不成检查，机器查不到，改字时自己对一遍；能查的都在下面的表里）：
- 先说看到了什么，再说能做什么。原因只写程序真的观察到的，没观察到的不写（CLAUDE.md 第八条，英文同样适用）。
  不只是原因：程序没观察到的事也不写（比如「同一时刻其它直播间正常」）；要用户自己对照，就写成动作（「换一个正在直播的直播间试试」）。
  中文里「可能是 A，或 B」这种猜原因的，英文改写成让用户去核对的动作；may 只用来说将来可能发生的事，不用来解释原因。
- 语气要平：不怪用户（写 “This isn’t a live link or username.”，不写 “You entered an invalid URL”），
  不替用户下结论，不写 Oops / Sorry / please，不用感叹号（后几样 R13 查字样）。
- 错误和提示按这个顺序，没有的部分就跳过：发生了什么（主语是那个东西，不是用户）→ 影响到什么、没影响到什么
  → 程序正在自己做什么 → 你可以做什么（祈使句，动词开头）→ 技术细节放最后（Details: …）。不加 Error: 前缀。
- 一个概念只用一个词；整句写成一个带命名占位符的模板，不拼接，计数用 LN()；数据（@用户名、品牌名、词表内容、
  文件名、HTTP 状态码、模型名、终端输出）原样保留，不翻译。
- 没写成检查的标点和句式（靠自己对）：顶栏按钮不加省略号（写 Switch Streamer，不写 Switch Streamer…）；
  不用分号（冒号后逐条列「名字：原因」时才用 “; ”）；冒号后面除非专有名词或整句，否则小写；说明和提示整句带句号；
  范围用 en dash（2–5 minutes）；按钮 1–3 个词、动词开头。
- 图标按钮的 aria-label 就写它的名字（Close、Show comments）；读屏用的级别说明写成 “ (warning)” / “ (issue)”。"""
import re

# ---- 抽对范围 ----------------------------------------------------------------------------
# 生产代码里可能上界面的文件。tests/ 不在内：测试里故意写坏的对是夹具；
# tools/ 只在终端里跑（CLI 不英文化）。
PAIR_SOURCES = ("main.py", "app/*.py", "web/*.js", "web/*.html")

# ---- R8：不翻的中文 -----------------------------------------------------------------------
# 以这些标签开头的串是终端输出，自动豁免
TERMINAL_PREFIXES = ("[信息]", "[警告]", "[错误]", "[解析]", "[自检]", "[提示]", "[初始化]",
                     "[时钟]", "[网络]", "[磁盘]", "[同看]", "[弹幕]", "[健康]", "[警报]", "[严重]")
# 行尾注记 `# i18n: <tag>`（JS 写 `// i18n: <tag>`）：这一行的中文不上界面
NOTE_TAGS = ("terminal", "audit", "data", "os")
# 文件头注记：整个文件没有界面文字（comment_worker.py、qr.py 一类）
FILE_TAG = "file=terminal"
# R9 迁移完成的标记；G4/G5 只对带它的文件生效
DONE_TAG = "done"

# ---- G4 全量（spec §12.1 G4，Z0 起） -------------------------------------------------------
# 抽对范围（PAIR_SOURCES）里的文件分两类，tests/test_i18n_coverage.py 与 tools/i18n_pairs.py
# 的 check_full_coverage 钉着：
# - UI_FILES：会产出界面（含系统对话框、通知、窗口标题）文字的文件，以及迁移时逐句核对过、只剩
#   R8 注记的文件（hwdetect、power）。必须写 `i18n: done`，写了 done 的也必须在这里——两边一一对应；
# - 其余文件不产出界面文字。G4 照样按同一套规则扫它们的中文字面量，扫出来的每一处都得在
#   NON_UI_CHINESE 里按全文登记理由，否则失败。新的界面中文写进了清单外的文件，这里就红。
# 新加一个界面文件：写好 L()、标 done、加进这里。
UI_FILES = (
    "main.py",
    "app/alert_notify.py", "app/audio.py", "app/audit.py", "app/bootstrap.py",
    "app/browser_login.py", "app/comment_redo.py", "app/comment_source.py", "app/comments.py",
    "app/detector.py",
    "app/diskspace.py", "app/ffmpeg_bin.py", "app/float_window.py", "app/hwdetect.py",
    "app/incident_log.py", "app/instance.py", "app/localmodel.py",
    "app/dialog_log.py", "app/login_log.py", "app/selfcheck_log.py",
    "app/macbrand.py", "app/native_dialog.py", "app/pipeline.py", "app/pipeline_disk.py",
    "app/pipeline_engine.py", "app/pipeline_flash.py", "app/pipeline_float.py", "app/pipeline_guard.py",
    "app/pipeline_asr_fetch.py", "app/pipeline_crash.py", "app/pipeline_flash_recap.py", "app/pipeline_probe.py",
    "app/pipeline_flash_remind.py",
    "app/pipeline_recap.py", "app/pipeline_stream.py",
    "app/pipeline_transcript.py", "app/power.py",
    "app/resolver.py", "app/selfcheck.py",
    "app/transcript_export.py",
    "app/translator.py", "app/update_guard.py", "app/updater.py", "app/viewer.py",
    "app/viewer_share.py",
    "app/window_attention.py", "app/window_close.py", "app/window_lang.py",
    "web/alerts.js", "web/app.js", "web/brand.js", "web/detail.js", "web/flash.js", "web/float.js", "web/goods.js",
    "web/guard.js", "web/i18n.js", "web/live-ui.js", "web/recap.js",
    "web/session-divider.js", "web/settings-rows.js", "web/switch.js", "web/viewer.js",
    "web/float.html", "web/index.html", "web/viewer.html",
)

# UI_FILES 以外的文件里确实有、又不上界面的中文字面量：路径 → {理由: (字面量全文, …)}。
# 按全文登记，不按行号（行号会漂）；登记了的字面量从文件里没了也算失败（清单不许过期）。
# 这几处不在行尾写 `# i18n: data` 一类注记，是因为 spec §0.3 不变量 3「识别、BannedTermDetector
# .scan、词表、幻听黑名单一行不动」——注记也是改那一行；其余几个文件为了一致也登记在这里。
NON_UI_CHINESE = {
    "app/asr.py": {
        "幻听黑名单：Whisper 在没人说话时常编出来的片尾套话，按原文比对后丢弃，是数据": (
            "字幕由amara.org社区提供", "请不吝点赞订阅转发打赏支持明镜与点点栏目", "谢谢观看", "请订阅",
            "ご視聴ありがとうございました", "チャンネル登録お願いします"),
        "正则里的全角标点：给识别结果切句、比对前去标点，是数据": (
            "[^\\w\\s.!?！？。]", "[\\s.!?！？。]", "[.!?！？。]+"),
        "_parse_cache_mb 的来源名，只拼进以 [警告] 开头的终端行": ("环境变量 ", "settings.json 的 "),
        "transcribe 在模型放掉之后又被调用时抛的错。异常原文进终端和审计 asr_failed（中文，照旧）；"
        "连续出错改用 CPU 后它进到自检「语音识别」行的 Details: 后面，由 selfcheck._asr_error 换成"
        "双语，英文界面不露中文。它在识别路径上（不变量 3），这里不改成 L()": ("识别模型已释放",),
    },
    "app/flash_sale.py": {
        "闪购助手旧版的 .app 文件名（0.10.0 起是 Flash Sale Helper.app，两个都认）：拼成 /Applications、"
        "~/Applications 下的程序路径，用来判断装没装、交给 open -a 打开，也用来认 settings.json 里指定的位置，"
        "是程序路径，不上界面（界面上的名字在前端按术语表写）": ("闪购助手.app",),
    },
    "app/glossary.py": {
        "把全局 glossary.txt 里的主播词条迁进 profiles/ 下该主播的词表时，写进那个文件的注释行："
        "文件内容，界面不显示": (
            "\n# 从 glossary.txt 迁移（{}）\n",),
        "认词表译法里括注的正则（全角、半角、方头括号），只用来判断一条词条带不带括注，是数据": (
            "[（(【\\[]",),
    },
    "app/i18n.py": {
        "CJK 字符范围的正则本身（界面语言的判定工具，数据）": (
            "[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]",),
    },
    "web/conditions.js": {
        "状态行拆标题用的全角标点（冒号、句号、叹号、问号）：splitTitle 在已经画好的提示文字里找第一个冒号或句末标点，"
        "把前面一段包成加粗标题，只是比对用的数据，不显示": ("：", "。", "！", "？"),
    },
    "app/provenance.py": {
        "训练侧工具（tools/ 下的 mine、annotate、bench_live 等）读冻结评测清单失败时的说明："
        "strict 时 SystemExit 打到终端，否则拼进以 [警告] 开头的终端行": (
            "eval_holdout.json {}——训练侧管线拒绝在没有冻结清单的情况下运行", "读取失败（{}）",
            "schema 不合法（缺 dev_eval / sealed_test 两层）", "schema 不合法（{}.{} 必须是对象）",
            "schema 不合法（{}.streamers 的哈希写法必须是 sha256:<64 位小写十六进制>）"),
    },
    "app/qr.py": {
        "二维码编码器的参数校验与 `python -m app.qr` 的命令行帮助：app/viewer_share.py 生成二维码时"
        "整段接住异常，只往终端打一行 [警告]，界面上只是不显示二维码": (
            "这个实现只支持纠错等级 L", "data 必须是 bytes（字节模式的输入约束）",
            "版本范围必须落在 2-6 之内，且 min_version<=max_version", "--scale 必须是正整数",
            "生成一个二维码矩阵，可选写出 PBM 图片供人工核对", "要编码的文本，按 UTF-8 转成字节",
            "把结果写成一张 PBM(P1) 图片", "每个模块放大到多少像素（默认 8）",
            "数据长度 {} 字节超过版本 {}-{} 等级 L 的容量上限 {} 字节", "数据超过版本 {} 等级 L 的容量",
            "数据放置与容量不匹配（放入 {}，应为 {}）——这是编码器内部错误，不是输入问题"),
    },
    "app/supervisor.py": {
        "崩了自己起来的看护：到限停手时弹的系统对话框，中文一段、英文一段并列（DIALOG_TITLE、DIALOG_ZH_*，"
        "英文那几段在同一处写着）。看护在 Python 刚起来时就跑，读不到界面语言设置，也不能 import app.i18n；"
        "其余中文都是 [信息]/[警告] 开头的终端行和日志行": (
            "LiveCueDesk 多次意外退出", "{minutes} 分钟内退出 {count} 次，已停止自动重新打开。",
            "重新打开后仍意外退出时，将程序文件夹 logs 中最新的 supervisor 日志发送给开发者。"),
    },
}

# ---- R7：数据区 ----------------------------------------------------------------------------
# 页面上的数据有两种标法（用户决定 6，2026-09-29，改了 spec §6）。G4/G5 和 G10 的 scan.js
# 对两种都豁免子树里的文字与子孙的属性，元素自己的 title/aria-label/placeholder/alt 照查：
# - 名字（主播名、观众名、品牌名、违禁词条、模型名、链接和地址）标 translate="no"，浏览器的
#   「翻译此页」也不去改它们；
# - 正文（字幕、弹幕、报警原话及其译文）要留给浏览器翻译，不标 translate，只带这个 class。
# 改名要连 web/app.js、web/viewer.js、web/index.html、tests/i18n_dom/scan.js 一起改，
# tests/test_i18n_static_html.py 钉着它们一致。
DATA_TEXT_CLASS = "i18n-data"

# ---- R6：句子里引用的按钮与界面元素名 ----------------------------------------------------
# 中文臂里写了「X」、X 在表里，英文臂就必须以整词出现 UI_NAMES[X]（英文里不加引号）。
# 只收英文名已经定死的（术语见 tests/i18n_terms.tsv）；有歧义的（「关闭」：Off / Close）不收。
UI_NAMES = {
    "开始翻译": "Start",
    "开始": "Start",
    "停止": "Stop",
    "换主播": "Switch Streamer",
    "更新": "Update",
    "更新说明": "Release Notes",
    "重译": "Retranslate",
    "不限": "Any",
    # 「设置」→ Settings 一项去掉：首页的「设置」分组没了（模块卡片 + 「记录与系统」），
    # 句子里也不许再写它（tests/test_ui_wording.py 的旧路径那几条钉着）
    "翻译引擎": "Translation Engine",
    "启动自检": "Startup Check",
    "音频组件": "Audio",
    "人声降噪": "Noise Reduction",
    "语音识别": "Speech Recognition",
    "违禁词表": "Banned-Term List",
    "商品词表": "Glossary",
    "审计日志": "Audit Log",
    "直播流解析": "Stream Lookup",
    "浏览器登录": "Browser Login",
    "观众弹幕": "Comments",
    "磁盘空间": "Storage",
    "违禁词报警": "Banned-Term Alerts",
    "手机同看": "Phone Viewing",
    "开始同看": "Start Sharing",
    "停止同看": "Stop Sharing",
    "复制链接": "Copy Link",
    "更换链接": "New Link",
    "清空字幕": "Clear",
    # 弹幕栏那颗 2026-10-23 起英文是 Clear Comments（专家审查 V3），和顶栏的 Clear 分开；句子里引用它要写全
    "清空弹幕": "Clear Comments",
    "下载": "Download",
    "清空报警": "Clear Alerts",
    "隐藏当前": "Hide Current",
    "回到最新": "Jump to Latest",
    "保存": "Save",
    "最近的直播间": "Recent Streams",
    "最近直播间": "Recent Streams",
    "本场品牌": "Brand",
    "打开词表文件夹": "Open Brands Folder",
    "添加": "Add",
    "打开闪购助手": "Open Flash Sale Helper",
    # 「完全磁盘访问权限」那几步旁边的按钮（browser_login.FDA_BUTTON_LABELS，只在 macOS 上有）
    "打开系统设置": "Open System Settings",
    "在访达中显示": "Show Python in Finder",
    "在访达中显示终端": "Show Terminal in Finder",
    # macOS 自己的界面：照抄苹果的英文原名
    "系统设置": "System Settings",
    "隐私与安全性": "Privacy & Security",
    "完全磁盘访问权限": "Full Disk Access",
    "允许": "Allow",
    "始终允许": "Always Allow",
    "应用程序": "Applications",
}

# 产品名映射：中文臂含前者，英文臂必须含后者
PRODUCT_NAME = ("LiveCueDesk", "LiveCueDesk")

# ---- 禁用词两级（CLAUDE.md 第八条）：下面两条正则就是规则本身 ------------------------------
# 第一级「标签词」：全仓英文臂都查。放过产品术语 banned term / Banned-Term List。
EN_LABELS = re.compile(
    r"(?i)\b(age|aged|age[- ]restrict\w*|rate[- ]?limit\w*|throttl\w*"
    r"|ban(s|ned)?\b(?![- ]terms?)|block(ed|ing|s)?|restrict\w*)\b")
# 第二级「因果词」：只查第八条家族（拿不到流地址、登录、弹幕、手机同看这几路的文案）。
# 后两行是 09-29 复审补的：private / region 与中文 ZH_LABELS 的「私密」「地区」对应（只在家族里查，
# 家族以外 private network 一类照常用）；maybe / perhaps 与「也许」「或许」对应；
# 「not a network problem」「isn’t a … issue」是排除原因的否定句，否定句里也不许点原因的名
EN_CAUSAL = re.compile(
    r"(?i)\b(because|due to|caused by|the reason|probably|likely|must be|seems to"
    r"|private|regions?|regional|maybe|perhaps"
    r"|(?:not|isn[’']t) an? [\w -]*(?:problem|issue))\b")

# 第八条家族的中文臂也查这两级（只查家族：家族以外「Google 会按 IP 限流」是对方写明的规则，照常用）。
# 光「可能」二字不查：说将来可能发生的事（「系统可能弹出确认框」「读到登录之前可能解析不出」）照常用，
# 和英文 may 同一个规矩；查的是把猜测当原因的几种说法，包括「可能 A，或 B」这种列候选原因的句式。
# 「限制」二字也不单查：「（安全限制）」说的是程序自己拒绝了本机地址，是观察。
ZH_LABELS = re.compile(r"年龄|限流|封禁|封号|私密|观看限制|地区|风控|被挡|被墙|拦截|繁忙")
# 「不是……问题」是排除原因的否定句（W2 删掉的「不是网络或限流问题」就是这种），和英文一样拦
ZH_CAUSAL = re.compile(r"可能是|也可能|可能已|可能[^。；]*，或|多半|八成|应该是|大概是|估计是"
                       r"|似乎|好像|看起来是|因为|由于|导致|原因是"
                       r"|也许|或许|恐怕|不是[^。；]*问题")

# 第八条家族：值为 "*" 表示整个文件；元组里是函数名（Python）或 "#元素 id"（HTML，含子孙）
RULE8_FAMILY = {
    "app/resolver.py": "*",
    "app/browser_login.py": "*",
    "app/comment_source.py": "*",
    "app/viewer.py": "*",
    "app/viewer_share.py": "*",
    "app/pipeline_guard.py": "*",
    "web/guard.js": "*",
    "web/viewer.js": "*",
    "web/viewer.html": "*",
    "web/index.html": ("#input-help", "#guard-bar", "#guard-drawer", "#guard-card"),
    "app/pipeline.py": ("browser_only_message", "_resolve_media", "_first_layer_refused_note",
                        "_confirm_offline", "_host_wait", "_run_session", "_selfcheck_incident_text"),
}

# 禁用词例外：中文臂 → 理由。命中这里的对不查两级禁用词。
# （电脑休眠写 suspended 不需要登记：suspend 不在任何一级里。）
EN_WORD_EXCEPTIONS = {}

# ---- G3：同一句中文只许有一种英文 -------------------------------------------------------
# 中文臂 → 理由。同一句中文在不同位置确实该译成不同英文时才登记。
SAME_ZH_DIFFERENT_EN = {
    "直播间链接或 @用户名": "首页输入框上方的标题读作 Live Link or @username（Title Case，是标题）；换主播面板输入框里的占位字读作 "
                            "Live link or @username（句首大写）",
    "已关闭": "状态词读作 Off；自检「观众弹幕留意」那一行的整句读作 Turned off（审计和终端记的是它，不跟着界面换）",
    "关闭": "状态读作 Off（设置行摘要、同看开关），窗口按钮读作 Close（关窗确认框）",
    "浮窗": "全称读作 Floating Window；状态条上那颗小格的简称读作 Float（只此一处，tests/float-button.test.mjs 钉着）。"
            "中文的简称和全称本来就是同一个词",
    "闪购": "全称读作 Flash Sale；状态条上那颗小格的简称读作 Flash（只此一处，tests/flash-button.test.mjs 钉着）。"
            "中文的简称和全称本来就是同一个词",
    "违禁词报警": "功能名和按钮、标题读作 Banned-Term Alerts（Title Case）；首页小结卡片和每场回顾里的行名读作 "
                  "Banned-term alerts（句首大写，和同一排的 Length / Audio received / Interruptions 一个写法，"
                  "tests/recap.en.test.mjs 钉着）。中文是同一个词，只有英文的大小写写法不同（2026-12-18 设计把行名的中文"
                  "从「违禁词提醒」改成「违禁词报警」，英文不动）",
    "最近一场": "首页小结卡片的标题读作 Latest Session（Title Case，是标题）；字幕记录里导出那一行的行名读作 "
                "Latest session（句首大写，是行名，tests/test_transcript_ui.py 钉着）。中文是同一个词，"
                "只有英文的大小写写法不同（2026-12-18 设计把卡片标题的中文从「上一场直播」改成「最近一场」）",
    "；": "把几条完整的句子连起来时读作 '. '（自检行的 notes、弹幕被拒后的更新检查结果），"
          "照拆句的规矩（英文不用分号）；只有在冒号或括号后面逐条列「名字：原因」时读作 '; '"
          "（浏览器登录的观察、没过安全校验的解析层），"
          "改成句号会让后面几条脱离冒号，读不出还是同一张清单",
    "没有可用的翻译引擎": "报警没译出来的原因有两份：手机页把它拼进括号里，读作小写开头的片段；电脑页面悬停里是句首，读作大写开头"
                        "（app/pipeline.py _translate_alert 的 why 和 reason）",
    "翻译超时或出错": "同上，why 和 reason 两份只差句首大小写",
}

# ---- R13–R16：英文界面字的写法（tests/test_i18n_style_rules.py 执行） ---------------------------
# 都是字样检查，挡不住存心绕的；查的是 tools/i18n_pairs.py 抽出来的每一个英文臂（Python 的 L()/LN()、
# JS 的 L()/LN()、HTML 的 data-en*）。格式字段 {…} 先统一成 {}。第四个值 True 的检查要看「变量旁边的字符」，
# JS 里变量不在抽出来的字里（相邻的字被拼在一起），所以带变量的 JS 英文臂跳过这一类。
# 每一项：(说明, 命中就报的正则, 先从文字里去掉的正则或 None, 带变量的 JS 英文臂要不要跳过)。
# 中文标点、中文字不许进英文臂，早就由 tools/i18n_pairs.py 的 R3 查（CJK 范围含全角和 「」），不在这里重复。

# R13 标点：省略号用单字符 …（前面不加空格）；用弯引号和弯撇号（命令行原样的地方登记）；不用感叹号；
# 破折号不带空格；括号前面有空格、括号里侧没有；不写 please / simply / successfully / Oops / Sorry。
R13_QUOTES = "引号和撇号要用弯的（“ ” ’）"
R13_NO_END_MARK = "按钮和标题不以 … 或 . 结尾"
R15_AMP = "& 只在 Privacy & Security 里用，其余写 and"
R13_CHECKS = (
    ("三个点要写成单字符 …", re.compile(r"\.\.\."), None, False),
    ("省略号前面不加空格", re.compile(r"\s…"), None, False),
    (R13_QUOTES, re.compile(r"[\"']"), None, False),
    ("不用感叹号", re.compile(r"!"), None, False),
    ("破折号 — 两边不加空格", re.compile(r"\s—|—\s"), None, False),
    ("不写 please / simply / successfully / Oops / Sorry",
     re.compile(r"(?i)\b(?:please|simply|successfully|oops|sorry)\b"), None, False),
    ("括号前面要有空格", re.compile(r"[\w}]\("), None, True),
    ("括号里侧不加空格", re.compile(r"\( | \)"), None, True),
    ("不加 Error: 前缀", re.compile(r"^\s*Error:"), None, False),
)

# R14 按钮和标题要 Title Case，且不以 … 或 . 结尾（实词首字母大写；小词在中间可以小写；括号里的补充说明小写开头；
# 专有名词保留原写法）。只查认得出的地方：这几种 HTML 元素的 data-en，以及上面 UI_NAMES 的英文值。
# JS 里拼出来的按钮字认不出，不查。
TITLE_CASE_TAGS = ("button", "h1", "h2", "h3", "h4", "h5", "h6")
TITLE_SMALL_WORDS = frozenset({"a", "an", "the", "and", "or", "but", "to", "in", "on", "of", "for",
                               "with", "from", "by", "at", "as"})
TITLE_KEEP_LOWER = frozenset({"ffmpeg", "yt-dlp", "iPhone", "iOS", "macOS"})

# R15 &：只在照抄苹果系统原名时用（Privacy & Security），其余写 and；不写 and/or。
R15_CHECKS = (
    (R15_AMP, re.compile(r"&"), re.compile(r"Privacy & Security"), False),
    ("不写 and/or", re.compile(r"(?i)\band/or\b|\bor/and\b"), None, False),
)

# R16 数字和单位：数字和单位之间留一个空格（120.0 GB、12 sec），百分号紧贴数字（82%）；
# 单位缩写只用 sec / min / hr，不加 s；四位以上的数字要有千位逗号（1,234）。
# 错误码（code 4003110）、年份、端口（前面是冒号）不是数量，不查。
R16_CHECKS = (
    ("数字和单位之间要有空格", re.compile(
        r"[\d}](?:GB|MB|KB|TB|ms|secs?|mins?|hrs?|seconds?|minutes?|hours?)\b"), None, True),
    ("百分号紧贴数字，前面不留空格", re.compile(r"[\d}] %"), None, True),
    ("单位缩写不加 s（sec、min、hr）", re.compile(r"[\d}] ?(?:secs|mins|hrs)\b"), None, True),
    ("四位以上的数字要有千位逗号", re.compile(r"(?<![\w.,:#{-])\d{4,}(?![\w,])"),
     re.compile(r"\bcode \d+|\b(?:19|20)\d\d\b"), False),
)

STYLE_CHECKS = {"R13": R13_CHECKS, "R15": R15_CHECKS, "R16": R16_CHECKS}

# R13、R15、R16 的例外：规则号 → {(中文臂 Pair.zh_key, 哪一条检查的说明): 理由}。只放行登记的那一条检查，
# 同一句的别的检查照查。例外必须还在被用到（过期的登记会让测试红）。
_PIP_LINE = '{}"{}" -m pip install{} "{}"{}'      # 命令那一行，两种终端同一个模板（app/selfcheck.py _pip_line）
STYLE_EXCEPTIONS = {
    "R13": {
        (_PIP_LINE, R13_QUOTES):
            "整句是一条要用户原样复制的命令行，直引号是命令本身的写法，改成弯引号会让命令跑不起来",
        ('"生成中 " + done + "/" + total', "省略号前面不加空格"):
            "JS 里拼的「Creating 1 of 4…」：抽出来的字里看不到数，成了「of …」；上屏时省略号紧跟着数字",
    },
    "R15": {},
}

# ---- R2：英文可以少引用中文里的变量（只限 JS，逐条登记） ------------------------------------
# JS 的对按两臂引用的变量比（tools/i18n_pairs.py 的 R2）。英文有意省掉中文里的某个变量时登记在这里：
# 中文臂的字面文字（变量处为空，即 Pair.zh）→ 理由。登记了的对，英文臂的变量只要是中文臂的子集就算过；
# 英文多出中文里没有的变量照样报。
R2_EN_OMITS = {}

# ---- 中文多一个量词、英文只写数的（只限 JS，逐条登记） ----------------------------------------
# 上界面的字，英文那一边只有一个数、没有字，写不成一对 L()：直接看 UI_LANG 取哪一种，行尾照旧写 i18n: data。
# 路径 → {那一句代码: 理由}。那一句改了、行尾没了注记，登记就过期（tests/test_i18n_coverage.py）。
JS_ZH_UNIT_ONLY = {
    "web/recap.js": {
        'return UI_LANG === "en" ? String(n) : n + " 次";':
            "每场回顾里「中断」「意外退出」两行的次数：中文「2 次」，英文行名是 Interruptions / Unexpected quits，"
            "后面只写数字 2，再写 2 times 是多余的字（tests/recap.test.mjs、recap.en.test.mjs 两边各钉着）",
    },
}

# ---- R12：中文恒等函数 ------------------------------------------------------------------
# 只在英文一路改东西、中文一路原样返回的函数。strip-check 把 f(x, …) 剥成 x。
# 值是「模块:属性」，tests/test_i18n_strip_check.py 逐个证明中文模式下 str(f(x)) == x。
ZH_IDENTITY_CALLS = {
    "render": "app.i18n:render",
    "i18n.render": "app.i18n:render",
    "i18n.text": "app.i18n:text",
    "_ui_layer": "app.resolver:_ui_layer",
    "_ui_reason": "app.resolver:_ui_reason",
    "_ui_check_error": "app.updater:_ui_check_error",
}

# ---- strip-check 认的几种等价写法（tools/i18n_strip_check.py） ----------------------------
# 剥回中文之后仍有差别时才用；用到哪条，结果表的「剥掉」一列就列出哪条，证明里看得见。
#
# 1. 新版在它自己的模块里定义了 ZH_IDENTITY_CALLS 登记的函数（如 resolver._ui_layer）：
#    调用处已经剥成 x，所以定义本身、以及只有这些函数读的模块级常量（如 resolver.LAYER_LABEL），
#    在基点里没有时从新版里去掉再比。基点里已经有了就照常比，改动照样拦得住。
# 2. "…".format(…, str(x), …) 当作 "…".format(…, x, …)：对应的占位符没有格式规格、没有
#    !r/!s/!a 时，str.format 调的是 format(x, "")，对异常和内置类型就是 str(x)。
#    of(exc) 剥出来正是 str(exc)，所以 L(…).format(of(exc)) 能与基点的 "…".format(exc) 对上。
# 3. 这些函数第一步就是 str() 它们的第一个参数：f(str(x), …) 当作 f(x, …)。
#    函数名 → 理由。x 为 None 时两者不同，理由里要写清用处为什么不会是 None。
STR_FIRST_CALLS = {
    "strip_query": "app/redact.py 的 strip_query 先 str(text) 再清洗；只有 text 为 None 时不同"
                   "（返回空串，而 str(None) 是 \"None\"）。用处 audit.clean_error 的 exc 是"
                   " except 子句里接到的异常，不会是 None",
}
# 4. spec §2.3 的 node 守卫：web/*.js 顶上这一行只给 node 测试取 L/LN，浏览器里 L 早已定义，
#    整行不执行。新版恰好多出一行、与这里逐字节相同，而基点没有时，从新版里去掉再比。
JS_NODE_GUARD = ('if (typeof L === "undefined") { var I18N_ = require("./i18n.js"); '
                 'var L = I18N_.L, LN = I18N_.LN, APP_NAME = I18N_.APP_NAME; }')
# 5. 已登记的中文可见修正（spec §0.3：只有 §13 标成「中文可见修正」的提交可以改中文）。
#    路径 → {模块级字典常量: {新增的键: 理由}}。只在基点的这个字典里还没有这个键时，
#    从新版里去掉再比；基点已经有了就照常比。
STRIP_KNOWN_ADDITIONS = {
    "app/window_close.py": {"CLOSE_LOCALIZATION": {
        "global.ok": "M11（spec §8.2）：cocoa 下 JS confirm() 的确认键取 global.ok，以前缺这一项，"
                     "中文界面上是 pywebview 自带的「OK」配我们的「取消」；补上「好」是 §13 登记的"
                     "中文可见修正",
    }},
}

# ---- R11 ④：切片直接当这些调用的实参（或 status/broadcast 的字典值）会丢英文 ----------------
SLICE_SINKS = ("status", "broadcast", "_incident", "_check", "_notice", "_fail_alert",
               "_info_dialog")
SLICE_SINK_PREFIXES = ("_publish_",)
# status/broadcast 的实参里，字典字面量的值也算
SLICE_DICT_SINKS = ("status", "broadcast")
# R11 的四种写法出现在这些调用的实参里不算违例（终端与审计本来就是中文）
R11_EXEMPT_CALLS = ("print",)
R11_EXEMPT_RECEIVERS = ("audit",)
# R11 ① 的逐处豁免：路径 → {(所在函数的限定名, 分隔符): 理由}。只给不能写行尾注记的地方用——
# spec §0.3 不变量 3：识别、BannedTermDetector.scan、词表一行不动，行尾注记也是改这一行。
# 登记的那处 join 从文件里没了也算失败（tests/test_i18n_coverage.py）。
R11_JOIN_EXEMPT = {
    "app/detector.py": {
        ("normalize", ""): "拼回去掉组合附加符之后的 ASR 原文字符（归一化），结果只拿去匹配违禁词，"
                           "不上界面，也不会是 L() 的结果。normalize 在冻结的检测路径上",
        ("BannedTermDetector.scan", " "): "把时间窗里归一化过的几段 ASR 原文接成一段再匹配，结果"
                                          "不上界面。scan 在冻结的检测路径上",
    },
}
