// i18n: done
/* LiveCueDesk main window: receives captions over a WebSocket, draws the history and the large caption at the
   bottom, and starts and stops a session.
   Interface text is written as L("Chinese", "English") or LN(n, …) (web/i18n.js, terms in
   `tests/i18n_terms.tsv`). Data never goes through L. */
(function () {
  // 浏览器把 127.0.0.1 的站点数据整个禁掉（隐私开关/企业策略）时，localStorage
  // 一碰就抛 SecurityError——不兜住的话整个初始化脚本在第一行就断掉，页面停在
  // 「启动中」且没有任何报错。这些值只是本地偏好，真正要紧的都在 settings.json
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 忽略 */ } }
  "use strict";

  // index.html 顶部 .icon-sprite 里的 <symbol>：动态生成的图标也走 <use href>，
  // 路径只在 HTML 里存一份。createElementNS：普通 createElement 造出来的 <svg>
  // 不在 SVG 命名空间里，浏览器不会画
  var SVG_NS = "http://www.w3.org/2000/svg";
  function iconEl(name) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "i");
    svg.setAttribute("aria-hidden", "true");
    var use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", "#i-" + name);
    svg.appendChild(use);
    return svg;
  }
  // 图标 + 一段文字：文字仍按数据写（textContent），不拼 HTML
  function setIconText(el, name, text) {
    if (!el) return;
    el.textContent = "";
    el.appendChild(iconEl(name));
    var span = document.createElement("span");
    span.textContent = text;
    el.appendChild(span);
  }

  // 数据不进 L()（spec §4.1 R7），承载数据的节点分两类标（用户决定 6，改了 spec §6）：
  // - 名字：主播名、观众名、品牌名、违禁词条、模型名，标 translate="no"。浏览器自带的「翻译此页」
  //   不去改名字，英文界面的检查（G5/G10）也跳过它们。
  // - 正文：字幕原文和译文、弹幕正文和译文、报警原话和译文，不标 translate——用浏览器翻译看页面的
  //   人读的就是这些，不能把这条退路堵上。只加 class "i18n-data"，英文界面的检查按它豁免，不算漏翻。
  //   同一个节点有时放正文、有时放「翻译中」这类界面提示的，class 跟着当下的内容加上或去掉，
  //   界面提示照样要查（写法同 viewer.js）
  function markName(el) {
    el.setAttribute("translate", "no");
  }
  function markBody(el, isData) {
    el.classList.toggle("i18n-data", isData);
  }
  // 一段名字：句子里夹着主播名、词条时，把名字那一截单独包起来
  function nameSpan(text) {
    var span = document.createElement("span");
    markName(span);
    span.textContent = text;
    return span;
  }
  // 换主播面板里的主播账号用等宽字（设计第 13 条，style.css .handle）；昵称、句子里别的字照旧
  function handleSpan(text) {
    var span = nameSpan(text);
    span.className = "handle";
    return span;
  }
  // 一句话里夹着 @账号（handles 是一个或几个账号，不带 @）：把账号那一截包成 .handle，整句的字（textContent）不变
  function setTextWithHandle(el, text, handles) {
    var list = (Array.isArray(handles) ? handles : [handles]).filter(Boolean)
      .sort(function (x, y) { return String(y).length - String(x).length; })   // 长的在前：@ab 不抢 @abc 的头
      .map(function (h) { return "@" + String(h).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); });
    el.textContent = "";
    if (!list.length) { el.textContent = text; return; }
    var parts = text.split(new RegExp("(" + list.join("|") + ")", "i"));
    parts.forEach(function (part, i) {
      if (!part) return;
      if (i % 2) el.appendChild(handleSpan(part));
      else el.appendChild(document.createTextNode(part));
    });
  }

  var historyEl = document.getElementById("history");
  var startPanel = document.getElementById("start-panel");
  var roomInput = document.getElementById("room-input");
  var sourceSel = document.getElementById("source-lang");
  var brandSel = document.getElementById("brand-select");
  var brandsDirBtn = document.getElementById("brands-dir-btn");
  var brandEmptyHint = document.getElementById("brand-empty-hint");
  var startBtn = document.getElementById("start-btn");
  var roomInputError = document.getElementById("room-input-error");
  var asrHint = document.getElementById("asr-model-hint");          // 语音模型还没下载时的一行（renderAsrHint）
  var asrHintState = document.getElementById("asr-model-hint-state");
  var asrHintBtn = document.getElementById("asr-model-hint-btn");
  var recentRooms = document.getElementById("recent-rooms");
  var recentList = document.getElementById("recent-list");
  var recentClear = document.getElementById("recent-clear");
  var stopBtn = document.getElementById("stop-btn");
  var statusDot = document.getElementById("status-dot");
  var statusText = document.getElementById("status-text");
  // 状态胶囊本体：setStatus 把状态写进它的 data-state，CSS 用属性选择器
  // 派生底色/文字色，不依赖 :has()（Safari 15.4 以下不支持，见 style.css）
  var statusPill = document.querySelector(".status-pill");
  var statusBanner = document.getElementById("status-banner");
  var liveBar = document.getElementById("live-bar");
  var jumpBtn = document.getElementById("jump-latest");
  var commentJump = document.getElementById("comment-jump");
  var engineSelect = document.getElementById("engine-select");
  var engineKey = document.getElementById("engine-key");
  var engineWorkspaceRow = document.getElementById("engine-workspace-row");
  var engineWorkspace = document.getElementById("engine-workspace");
  var engineSave = document.getElementById("engine-save");
  var engineActive = document.getElementById("engine-active");
  var engineNote = document.getElementById("engine-note");
  var engineNoteLamp = document.getElementById("engine-note-lamp");
  var engineNoteSr = document.getElementById("engine-note-sr");
  var engineMore = document.getElementById("engine-more");
  var engineDetail = document.getElementById("engine-detail");
  var liveTranslated = document.getElementById("live-translated");
  var liveOriginal = document.getElementById("live-original");
  var liveMeta = document.getElementById("live-meta");     // 大字幕下面一小行：翻译状态角标 + 「N 秒前」
  var liveState = document.getElementById("live-state");
  var liveAsr = document.getElementById("live-asr");       // 「识别存疑」角标（默认关）
  var liveNum = document.getElementById("live-num");       // 「数字存疑」角标
  var liveLag = document.getElementById("live-lag");
  var connectHintEl = document.getElementById("connect-hint");
  var connectHintText = document.getElementById("connect-hint-text");
  var targetSel = document.getElementById("target-lang");
  // 「字幕译成」下面的就地提示（index.html #target-hint，见 showTargetHint）
  var targetHint = document.getElementById("target-hint");
  var targetHintText = document.getElementById("target-hint-text");
  var targetHintSwitch = document.getElementById("target-hint-switch");
  var fontSlider = document.getElementById("font-size");
  var clearBtn = document.getElementById("clear-btn");
  var prevCapsTitle = document.getElementById("prev-caps-title");
  var migrateBar = document.getElementById("migrate-bar");
  var migrateText = document.getElementById("migrate-text");
  var migrateBtn = document.getElementById("migrate-btn");
  var updateBar = document.getElementById("update-bar");
  var updateText = document.getElementById("update-text");
  var updateBtn = document.getElementById("update-btn");
  var updateLink = document.getElementById("update-link");
  var versionEl = document.getElementById("app-version");
  var alertPanel = document.getElementById("alert-panel");
  var alertList = document.getElementById("alert-list");
  var alertCount = document.getElementById("alert-count");
  var clearAlertsBtn = document.getElementById("clear-alerts");
  var commentPanel = document.getElementById("comment-panel");
  var commentList = document.getElementById("comment-list");
  var toggleCommentsBtn = document.getElementById("toggle-comments");
  var clearCommentsBtn = document.getElementById("clear-comments");
  var commentEmpty = document.getElementById("comment-empty");
  var commentSource = document.getElementById("comment-source");
  var commentTitleEl = document.getElementById("comment-title-text");
  // 弹幕留意（Comment Review，web/guard.js）：顶部条 + 抽屉 + 弹幕栏状态胶囊 + 首页的弹幕留意卡片。
  // 规则 / 文案 / 渲染在 guard.js，这里只接线：收消息、存状态、把回调传进去
  var guardBar = document.getElementById("guard-bar");
  var guardBarMain = document.getElementById("guard-bar-main");
  var guardBarText = document.getElementById("guard-bar-text");
  var guardBarSeen = document.getElementById("guard-bar-seen");
  var guardBarView = document.getElementById("guard-bar-view");
  var guardDrawer = document.getElementById("guard-drawer");
  var guardDrawerState = document.getElementById("guard-drawer-state");
  var guardReenableBtn = document.getElementById("guard-reenable");
  var guardReenableCap = document.getElementById("guard-reenable-cap");
  var guardDrawerClose = document.getElementById("guard-drawer-close");
  var guardTabRecent = document.getElementById("guard-tab-recent");
  var guardTabMarked = document.getElementById("guard-tab-marked");
  var guardTabMarkedN = document.getElementById("guard-tab-marked-n");
  var guardPaneRecent = document.getElementById("guard-pane-recent");
  var guardPaneMarked = document.getElementById("guard-pane-marked");
  var guardEventsEl = document.getElementById("guard-events");
  var guardMarkedEl = document.getElementById("guard-marked");
  var guardStateBtn = document.getElementById("guard-state");
  var guardStateTextEl = document.getElementById("guard-state-text");
  var guardCard = document.getElementById("guard-card");
  var guardHead = document.getElementById("guard-head");
  var guardBodyEl = document.getElementById("guard-body");
  var guardSummaryEl = document.getElementById("guard-summary");
  var guardToggle = document.getElementById("guard-toggle");
  var guardBackendSel = document.getElementById("guard-backend");
  var guardKeyRow = document.getElementById("guard-key-row");
  var guardKeyInput = document.getElementById("guard-key");
  var guardKeySave = document.getElementById("guard-key-save");
  var guardStatusEl = document.getElementById("guard-status");
  var guardPrivacy = document.getElementById("guard-privacy");
  var guardWeak = document.getElementById("guard-weak");
  var guardMarkedHeading = document.getElementById("guard-marked-heading");
  var guardMarkedList = document.getElementById("guard-marked-list");
  var guardAutoRow = document.getElementById("guard-auto-row");
  var guardAutoN = document.getElementById("guard-auto-n");
  var guardClearAuto = document.getElementById("guard-clear-auto");
  var guardDirBtn = document.getElementById("guard-dir-btn");
  var guardRulesEl = document.getElementById("guard-rules");
  var guardRulesLamp = document.getElementById("guard-rules-lamp");
  var guardRulesSr = document.getElementById("guard-rules-sr");
  var backendState = "idle";   // 后端 TikTokLive 抓取协程的状态：idle/connecting/connected/disconnected/error/unavailable
  var backendDetail = "";      // 后端给的说明：第一行是主行，换行以后是详情
  var backendTone = null;      // 后端另给的圆点颜色（""＝灰、"warn"＝黄）；null＝照 backendState 画
  var streamActive = false;    // 直播中/连接中：这时面板即使空着也要显示
  // 违禁词警示：默认关闭（负责人明确要求，见 CLAUDE.md），实际值以后端 hello/
  // alert_mode 广播为准；本地只在用户没点过开关、也还没收到后端值之前用这个默认。
  var alertsEnabled = false;
  var watchlistCount = null;   // 最近一次 renderWatchlist 报的词表条数（还没报过是 null），watchSummary（settings-rows.js）据此算灯和字
  // Object.create(null)：commentById 的键直接取自服务端转发的弹幕 id（最终来自
  // TikTok 页面上任意脚本可控的 viewer_comments.items[].id），普通字面量 {} 遇到
  // "__proto__" 这个键时会触发 Object.prototype 的存取器而不是新增普通键，
  // 用无原型对象从根上避免这种协议层面就能触发的原型链篡改。
  var commentById = Object.create(null);
  // 弹幕重译（app/comment_redo.py）：当前生效的字幕引擎是不是 Claude——只有 Claude 能重译弹幕，
  // 其它引擎下按钮是灰的。值来自 engine 消息的 active（renderEngine）；还没收到时按不是处理
  var commentRedoEngine = "";
  var commentRedoTimers = Object.create(null);   // 弹幕 id -> 说明的收起计时器
  // 弹幕的译文和重译状态按 id 另记一份（不靠弹幕栏的 DOM）：弹幕栏只留最近 100 条，「需要留意」抽屉里的
  // 事件可能更早；抽屉也要在译文、重译结果到了的时候跟着重画（2026-10-15：抽屉里的弹幕一直没有译文）
  var commentTr = Object.create(null), commentTrOrder = [], commentTrSeq = 0;
  var COMMENT_TR_KEEP = 500;
  // 服务端只留最近 200 条弹幕的原文（app/comment_redo.py 的 ORIGINAL_KEEP）：更早的弹幕不再给「重译」
  var COMMENT_REDO_KEEP = 200;
  var commentRedoState = Object.create(null);    // 弹幕 id -> "pending" | "failed"
  var commentRedoNotes = Object.create(null);    // 弹幕 id -> 正在显示的重译说明
  var commentRedoTones = Object.create(null);    // 弹幕 id -> 那句说明的圆点颜色（没给就没有圆点）
  var commentRedoStateTimers = Object.create(null), commentRedoNoteTimers = Object.create(null);
  // 能点「重译」的状态：译好了的，和没译出来的（失败、积压跳过）。
  // 已是目标语言（same）、引擎不翻弹幕（skipped）的没有可重译的
  var COMMENT_REDO_STATES = { ok: true, failed: true, dropped: true };
  var healthBar = document.getElementById("health-bar");
  var shareLiveNote = document.getElementById("share-live-note");
  var incidentBar = document.getElementById("incident-bar");
  var watchState = document.getElementById("watch-state");
  var watchListLamp = document.getElementById("watch-list-lamp");
  var watchListSr = document.getElementById("watch-list-sr");
  var watchListValue = document.getElementById("watch-list-value");
  var alertsToggle = document.getElementById("alerts-toggle");
  var alertModeTag = document.getElementById("alert-mode-tag");
  var activeBrandTag = document.getElementById("active-brand-tag");
  var fixCmd = document.getElementById("fix-command");
  var fixCmdText = document.getElementById("fix-command-text");
  var fixCmdCopy = document.getElementById("fix-command-copy");
  var scBox = document.getElementById("selfcheck");
  var scHead = document.getElementById("sc-head");
  var scIcon = document.getElementById("sc-icon");
  var scSummary = document.getElementById("sc-summary");
  var scList = document.getElementById("sc-list");
  var diskHead = document.getElementById("disk-head");
  var diskSummary = document.getElementById("disk-summary");
  var diskBody = document.getElementById("disk-body");
  var diskList = document.getElementById("disk-list");
  var diskTotal = document.getElementById("disk-total");
  var diskTotalSize = document.getElementById("disk-total-size");
  var diskDelete = document.getElementById("disk-delete");
  // 「记录与系统」里新增的可展开行（自检、磁盘沿用原来的 #sc-head / #disk-head）
  var engineHead = document.getElementById("engine-head");
  var engineBody = document.getElementById("engine-body");
  var watchHead = document.getElementById("watch-head");
  var watchBody = document.getElementById("watch-body");
  var watchMode = document.getElementById("watch-mode");
  var inputHelpBtn = document.getElementById("input-help-btn");
  var inputHelp = document.getElementById("input-help");
  // 界面语言行（spec §3.4）：config 里没有 ui_lang_available（发布闸关着、又没有
  // --ui-lang 一次性覆盖）时整行一直隐藏，这几个元素什么都不改
  var langCard = document.getElementById("lang-card");
  var langHead = document.getElementById("lang-head");
  var langBody = document.getElementById("lang-body");
  var langSummaryEl = document.getElementById("lang-summary");
  var uiLangSelect = document.getElementById("ui-lang-select");
  var uiLangSystemOpt = document.getElementById("ui-lang-system");
  // 待机首页标题区右上角的「中文 / English」两段切换（用户 2026-10-29，见 renderLangQuick）
  var langQuick = document.getElementById("lang-quick");
  var langQuickBtns = { zh: document.getElementById("lang-quick-zh"), en: document.getElementById("lang-quick-en") };
  // 字幕记录行：默认收起、永不自动展开（tests/test_transcript_ui.py 钉着收起）
  var transcriptHead = document.getElementById("transcript-head");
  var transcriptBody = document.getElementById("transcript-body");
  var transcriptSummaryEl = document.getElementById("transcript-summary");
  var transcriptMore = document.getElementById("transcript-more");
  var transcriptLine = document.getElementById("transcript-line");
  var transcriptLamp = document.getElementById("transcript-lamp");
  var transcriptStatusEl = document.getElementById("transcript-status");
  var transcriptStatusMore = document.getElementById("transcript-status-more");
  var transcriptDetail = document.getElementById("transcript-detail");
  var transcriptExportBtn = document.getElementById("transcript-export");
  var transcriptDirBtn = document.getElementById("transcript-dir-btn");
  var recapHead = document.getElementById("recap-head");
  var recapBody = document.getElementById("recap-body");
  var recapSummaryEl = document.getElementById("recap-summary");
  var recapSelect = document.getElementById("recap-select");
  var recapView = document.getElementById("recap-view");
  // 回顾下面的「商品清单」（web/goods.js）
  var goodsBox = document.getElementById("goods-box");
  var goodsSends = document.getElementById("goods-sends");
  var goodsMake = document.getElementById("goods-make");
  var goodsMore = document.getElementById("goods-more");
  var goodsLamp = document.getElementById("goods-lamp");
  var goodsStatus = document.getElementById("goods-status");
  var goodsNote = document.getElementById("goods-note");
  var goodsSteps = document.getElementById("goods-steps");
  var goodsStepsBody = document.getElementById("goods-steps-body");
  var goodsError = document.getElementById("goods-error");
  var goodsErrorBody = document.getElementById("goods-error-body");
  var goodsView = document.getElementById("goods-view");
  // 「停止时提醒」（app/pipeline_flash_remind.py 的总开关）：第三步起是闪购卡片展开区里常显的一小组（#flash-remind-card）
  var flashRemindToggle = document.getElementById("flash-remind-toggle");
  var flashRemindSummaryEl = document.getElementById("flash-remind-summary");   // 第三步起在闪购卡片上：「停止时提醒：已开启」（设计 T8）
  // ---- 首页（第三步）：取景框右上角的自检结论、模块卡片、上一场字幕的标题行 ----
  // 卡片和它的展开区：字幕 = #engine-head / #engine-body，弹幕留意 = #guard-head / #guard-body，违禁词报警 = #watch-head / #watch-body
  // （以前是设置分组里的行头和行身，现在是卡片和展开区，id 照旧），闪购 = #flash-tile / #flash-area，手机同看 = #share-tile / #share-area。
  // 外面那层 .tile-card 只管这一张在不在（#guard-card、#flash-tile-card 会整张藏起来）
  var scVerdict = document.getElementById("selfcheck-verdict");
  var scVerdictText = document.getElementById("selfcheck-verdict-text");
  var scVerdictLamp = document.getElementById("selfcheck-verdict-lamp");
  var tilesEl = document.getElementById("tiles");
  var engineCard = document.getElementById("engine-card");
  var engineTileLamp = document.getElementById("engine-tile-lamp");
  var engineTileState = document.getElementById("engine-tile-state");
  var captionsTileLang = document.getElementById("captions-tile-lang");
  var watchCard = document.getElementById("watch-card");
  var watchTileLamp = document.getElementById("watch-tile-lamp");
  var guardTileLamp = document.getElementById("guard-tile-lamp");
  var guardTileState = document.getElementById("guard-tile-state");
  var flashTileCard = document.getElementById("flash-tile-card");
  var flashTile = document.getElementById("flash-tile");
  var flashTileLamp = document.getElementById("flash-tile-lamp");
  var flashTileState = document.getElementById("flash-tile-state");
  var flashArea = document.getElementById("flash-area");
  var flashRemindCard = document.getElementById("flash-remind-card");
  var shareTileCard = document.getElementById("share-tile-card");
  var shareTile = document.getElementById("share-tile");
  var shareTileLamp = document.getElementById("share-tile-lamp");
  var shareTileState = document.getElementById("share-tile-state");
  var shareArea = document.getElementById("share-area");
  var prevCapsHead = document.getElementById("prev-caps-head");
  // 卡片上那一行灯和状态字：tone 是 "on"（绿）/ "warn"（黄）/ "fail"（红）/ ""（空心）。卡片本身带同名的类，样式据此给状态字上色。
  // text 为 null 时不碰字（字由别处写，例如违禁词报警的 #watch-mode）
  function paintTile(tile, lamp, stateEl, tone, text) {
    if (lamp) lamp.className = "lamp" + (tone ? " " + tone : "");
    if (tile) {
      tile.classList.toggle("warn", tone === "warn");
      tile.classList.toggle("fail", tone === "fail");
    }
    if (stateEl && text != null && stateEl.textContent !== text) stateEl.textContent = text;
  }
  var wantedRecapId = "latest";    // 页面等的是哪一场的回包："latest" 或场次 id；回包带 asked，对不上的是迟到的旧回包，丢掉
  var wantedGoodsId = null;        // 商品清单跟着的那一场（正画着回顾的场次 id），没有是 null；goods 回包的 asked 对不上就丢
  var goodsNow = null;             // 这一场最近一次的 goods 回包
  var goodsBusy = false;           // 点了整理、回包还没到
  var goodsUnsent = false;         // 断开时点了整理，没发出去
  // 播完的小结卡片（#last-summary，#start-panel 最上面；逻辑见下面「播完的小结卡片」）。sumTrack 是本页正在跟的那一场，没有是 null；
  // 卡片自己等的回包是 sumTrack.asked，和上面「每场回顾」那一行的 wantedRecapId 各认各的
  var sumCard = document.getElementById("last-summary");
  var sumHandleEl = document.getElementById("sum-handle");
  var sumWhenEl = document.getElementById("sum-when");
  var sumWaitEl = document.getElementById("sum-wait");
  var sumFigsEl = document.getElementById("sum-figs");
  var sumNoteEl = document.getElementById("sum-note");
  var sumOpenTranscript = document.getElementById("sum-open-transcript");
  var sumOpenRecap = document.getElementById("sum-open-recap");
  var sumTrack = null;
  var sumLastId = null;            // 最近一次收到的 config.recap_summary 的 id（hello 或广播；没有场次是 null）
  var sumDemoSeen = false;         // 这条连接上（最近一次 hello 之后）见过演示字幕（demo: true）：后端是演示模式

  // ---- 详情层（web/detail.js） ----
  // 全页只有这一份：哪几条展开着按键记在里面，整块重画也不丢
  var details = createDetails(document);

  // ---- 状态行：几根提示条统一成一张清单（web/conditions.js） ----
  // 今天的几根条（更新、迁移旧词表、状态横幅连同可复制命令、每一条持续提示、识别延迟、弹幕留意）都放在 #conditions 里。
  // 每一根什么时候出现、消失，照旧由原来那段代码定（它们照旧切自己的 .hidden）；切完马上到清单里登记或撤掉
  // （conds.toggle，条件就是刚切的那个）。renderConditions 只在清单变了时画：按清单的次序给每一块写 order 和几个类
  // （外观见 style.css「状态行」），不挪节点、不跟字幕走。条目的身体就是原来的元素（字、按钮、折叠、可复制命令、关闭照旧）
  var conds = createConditions();
  var condsEl = document.getElementById("conditions");
  var condToggle = document.getElementById("cond-toggle");
  var condToggleText = document.getElementById("cond-toggle-text");
  var condsOpen = false;           // 展开与否是页面上的一个状态：清单变了不自动收、也不自动开
  var condMarked = [];             // 上一次画时打过类的节点
  var COND_CLASSES = ["cond", "cond-head", "cond-sep", "cond-first", "cond-rest", "cond-fail", "cond-attn", "cond-info"];
  function condNodes(item) {
    var d = item.data || {};
    return [d.node].concat(d.extra ? [d.extra] : []).filter(function (n) { return !!n; });
  }
  function renderConditions() {
    if (!condsEl) return;
    condMarked.forEach(function (n) {
      COND_CLASSES.forEach(function (c) { n.classList.remove(c); });
      n.style.order = "";
    });
    condMarked = [];
    var all = conds.list();
    all.forEach(function (it, i) {
      condNodes(it).forEach(function (n, k) {
        n.classList.add("cond", "cond-" + it.level, i === 0 ? "cond-first" : "cond-rest");
        if (k === 0) n.classList.add("cond-head");
        if (k === 0 && i > 0) n.classList.add("cond-sep");
        n.style.order = String(i + 1);
        condMarked.push(n);
      });
    });
    condsEl.classList.toggle("empty", !all.length);
    // 只有一条、又没有收着的详情（状态横幅、持续提示行尾的「详情」「授权」）时，右边不要箭头：展开也看不到更多
    var folded = all.length === 1 && condNodes(all[0]).some(function (n) { return !!n.querySelector(".banner-more"); });
    var showToggle = all.length > 1 || folded;
    condsEl.classList.toggle("has-toggle", showToggle);
    if (condToggle) condToggle.classList.toggle("hidden", !showToggle);
    paintCondToggle();
    paintMasterLamp();
  }
  // 「另有 N 条 ▾」：展开以后字不变，只有箭头转向，开没开由 aria-expanded 说。只有一条（带「详情」或「授权」）时脚本留着它，
  // 样式不画（`.conditions:not(.has-label):not(.open)`，那一条自己带展开开关）；展开着变回只剩一条也一样，再来一条时仍是展开的
  function paintCondToggle() {
    if (!condToggle) return;
    var n = conds.more();
    condsEl.classList.toggle("open", condsOpen && n > 0);
    condToggle.setAttribute("aria-expanded", condsOpen ? "true" : "false");
    var label = n ? LN(n, "另有 " + n + " 条", n + " more", n + " more") : "";
    condsEl.classList.toggle("has-label", !!label);
    if (condToggleText.textContent !== label) condToggleText.textContent = label;
    var name = label || L("查看", "View");
    condToggle.title = name;
    condToggle.setAttribute("aria-label", name);
  }
  if (condToggle) condToggle.addEventListener("click", function () {
    condsOpen = !condsOpen;
    paintCondToggle();
  });
  conds.onChange(renderConditions);
  // 一根条照它此刻的 .hidden 登记或撤掉（条件就是原来那段代码刚切的那个）
  function mirrorCond(id, el, level, extra) {
    if (!el) return;
    conds.toggle(id, !el.classList.contains("hidden"), level, extra ? { node: el, extra: extra } : { node: el });
  }
  // 冒号前那段（没有冒号就是第一句）包成 <b class="cond-title">：字符串本身不拆、不改，只把画出来的第一段文字分两截
  // （web/conditions.js splitTitle）。出问题、要留意的标题用状态色，普通提示的不上色；
  // 持续提示、状态横幅、识别延迟、更新、迁移、弹幕留意的标题照样分出来，但不加粗也不上色，级别只看左边的灯（style.css）；
  // 只有违禁词命中那几条照旧醒目
  function boldTitle(el) {
    if (!el) return;
    var kids = el.childNodes;
    for (var i = 0; i < kids.length; i++) {
      var n = kids[i];
      if (n.nodeType === 3 && n.nodeValue.trim()) {
        var parts = splitTitle(n.nodeValue);
        var b = document.createElement("b");
        b.className = "cond-title";
        b.textContent = parts.title;
        el.insertBefore(b, n);
        if (parts.rest) n.nodeValue = parts.rest;
        else el.removeChild(n);
        return;
      }
    }
  }

  // 可折叠的行（「记录与系统」里的行）：展开状态记在行的 aria-expanded 上（CSS 据此转箭头），内容区
  // 照旧靠 .hidden 收放。输入说明、界面语言、字幕记录、手机同看说明没有额外的开合时机，直接
  // bindRow 挂点击；自检、磁盘各自在展开时还要多做一件事（自检失败自动展开、
  // 磁盘展开时才向服务端要盘点），改成自己接管点击、调用 setRowOpen——收放
  // 本身仍是同一个函数，只是不是每一行都经过 bindRow（engineer.md #8）
  function setRowOpen(row, body, open) {
    if (!row || !body) return;
    body.classList.toggle("hidden", !open);
    row.setAttribute("aria-expanded", open ? "true" : "false");
  }
  function bindRow(row, body) {
    if (!row || !body) return;
    row.addEventListener("click", function () {
      setRowOpen(row, body, body.classList.contains("hidden"));
    });
  }
  // 翻译引擎、违禁词报警、弹幕留意第三步起是首页的模块卡片（一次开一张），开合见下面「首页的模块卡片」（selectTile）；
  // 「停止时提醒」那一组在闪购卡片的展开区里常显，不再开合
  bindRow(inputHelpBtn, inputHelp);
  bindRow(langHead, langBody);
  bindRow(transcriptHead, transcriptBody);
  // 每场回顾（#recap-card）不用 bindRow：展开时还要向后端要整页数据。先读这一刻是不是收着的，再改开合，
  // 再发 recap_get（不带 id = 最近一场）。每次展开都回到最近一场（选过某一场、收起、再展开也一样）；永不自动展开

  // 手机同看卡片（#share-card）：只在打开期间监听 0.0.0.0，控制面本身始终只在
  // 127.0.0.1；这张卡片只发/收 viewer_share / viewer_rotate，看不到任何观众数据
  //
  // 卡片以前挂在 #start-panel 下面，直播开始后整块面板被隐藏，中控恰恰是在
  // 直播中才想扫码给同事看，却找不到入口。现在卡片单独放进 #share-panel：
  // 直播中由状态条的 #share-btn 开关（整列面板）；首页（第三步起）整个 #share-panel 挪进模块卡片「手机同看」的展开区，
  // 跟着卡片开合（placeMovables）。待机、直播都看得到。
  var shareBtn = document.getElementById("share-btn");
  var shareBtnText = document.getElementById("share-btn-text");
  var shareBtnCount = document.getElementById("share-btn-count");
  var sharePanel = document.getElementById("share-panel");
  var shareHelpBtn = document.getElementById("share-help-btn");
  var shareHelp = document.getElementById("share-help");
  var shareToggle = document.getElementById("share-toggle");
  var shareState = document.getElementById("share-state");
  var shareDesc = document.getElementById("share-desc");
  var shareBody = document.getElementById("share-body");
  var shareQr = document.getElementById("share-qr");
  var shareUrl = document.getElementById("share-url");
  var shareCopy = document.getElementById("share-copy");
  var shareRotate = document.getElementById("share-rotate");
  var shareClose = document.getElementById("share-close");
  var shareCollapse = document.getElementById("share-collapse");
  var shareCount = document.getElementById("share-count");
  var shareAddrChanged = document.getElementById("share-addr-changed");
  var shareLamp = document.getElementById("share-lamp");
  var shareStatus = document.getElementById("share-status");
  var shareStatusValue = document.getElementById("share-status-value");
  var shareLinkNote = document.getElementById("share-link-note");
  var shareFailDetail = document.getElementById("share-fail-detail");
  var shareIpList = document.getElementById("share-ip-list");
  // 标题行的「详情」：能看到什么、链接当密码保管、手机无法打开时的五步；没开成时原因排在最上面。
  // 状况行（没读到地址、二维码没画出来）另有自己的一份，字由后端给
  details.attach({ key: "share:help", btn: shareHelpBtn, body: shareHelp });
  details.attach({ key: "share:note", btn: document.getElementById("share-status-more"),
                   body: document.getElementById("share-status-detail") });

  // 浮窗（app/float_window.py）：顶栏 #float-btn 开关一个始终在最上面的小窗。只有桌面应用窗口模式才有
  // （config.float_window.available），而且只在监听中/连接中露出，和 #switch-btn 同一处切换（setStatus）；
  // 监听结束服务端会把浮窗关掉，按钮的点亮状态以服务端回执（config.float_window.open）为准
  var floatBtn = document.getElementById("float-btn");
  var floatChipState = document.getElementById("float-chip-state");
  var floatAvailable = false;      // config.float_window.available
  var floatOpen = false;           // config.float_window.open
  var floatPending = false;        // 点过了、还没等到服务端回执：按钮暂时禁用
  var floatPendingTimer = null;

  function updateFloatBtn() {
    if (!floatBtn) return;
    var st = floatButtonState(floatAvailable, streamActive, floatOpen, floatPending);
    floatBtn.classList.toggle("hidden", st.hidden);
    floatBtn.classList.toggle("on", st.on);
    floatBtn.setAttribute("aria-pressed", st.pressed ? "true" : "false");
    if (floatChipState) floatChipState.textContent = st.on ? L("已开启", "On") : L("已关闭", "Off");   // 小格上的状态字（≥1200px）
    floatBtn.disabled = st.disabled;
    // 顶栏多了一个按钮：样式表据此把字号滑块收窄一点（style.css 的 has-float-btn）
    document.body.classList.toggle("has-float-btn", !st.hidden);
  }

  // hello 里整份换（没有这个键 = 这个服务端不提供浮窗），config 广播里只在带这个键时换
  function applyFloatConfig(cfg) {
    var ok = cfg && typeof cfg === "object";
    floatAvailable = ok && !!cfg.available;
    floatOpen = ok && !!cfg.open;
    floatPending = false;
    if (floatPendingTimer) { clearTimeout(floatPendingTimer); floatPendingTimer = null; }
    updateFloatBtn();
  }

  if (floatBtn) {
    floatBtn.addEventListener("click", function () {
      if (floatPending) return;
      // 没发出去（断线）就不装作点成了：状态等重连后的 hello 来说
      if (!send({ type: "float_window", on: !floatOpen })) return;
      floatPending = true;
      floatPendingTimer = setTimeout(function () {
        floatPending = false;
        floatPendingTimer = null;
        updateFloatBtn();
      }, 4000);
      updateFloatBtn();
    });
  }

  // 换主播：直播中不停止监听、直接改听另一个主播。面板照 #share-panel 挂在
  // #start-panel/#history 之外，跟直播状态无关地独立开关——但按钮本身（顶栏
  // #switch-btn）只在直播中/连接中才露出，和 #stop-btn 同一处切换（见 setStatus）。
  var switchBtn = document.getElementById("switch-btn");
  var switchPanel = document.getElementById("switch-panel");
  var switchClose = document.getElementById("switch-close");
  var switchSub = document.getElementById("switch-sub");
  var switchInput = document.getElementById("switch-input");
  var switchRecent = document.getElementById("switch-recent");
  var switchRecentList = document.getElementById("switch-recent-list");
  var switchBrandSel = document.getElementById("switch-brand-select");
  var switchSourceEcho = document.getElementById("switch-source-echo");
  var switchError = document.getElementById("switch-error");
  var switchConfirmBtn = document.getElementById("switch-confirm");

  // 页面生命周期里语言不变（换语言整页重载），加载时求值一次就够
  var STATUS_TEXT = {
    idle: L("待机", "Ready"),
    connecting: L("连接中", "Connecting…"),
    live: L("直播中", "Live"),
    ended: L("直播已结束", "Stream ended"),
    error: L("出错", "Error"),
    offline: L("重新连接中", "Reconnecting…"),   // 完整说明在横幅里
  };

  var ws = null;
  var retries = 0;
  // 页面最多留几张字幕卡片、几条弹幕。服务端 hello 回放的深度取同一个数（app/server.py 的 HISTORY_MAX /
  // COMMENTS_MAX），刷新或重连后看到的就是刷新前能往上翻的那些。tests/test_server_clear.py 读这两行
  // 比对，改一边不改另一边测试会红；弹幕栏的裁剪也都用 maxComments，别再写裸数字
  var maxHistory = 300;
  var maxComments = 100;
  var currentVersion = "";
  var startWatchdog = null;
  var pendingStart = null;   // 已发出但服务器还没回执的「开始」指令（重连后补发）
  var updateCheckNote = "";  // 很久没连上更新服务器时版本号后面那句话（文字由服务端给）
  var updateCheckDetail = "";  // 最近一次没查到的原因（同上），接在版本号的悬停提示后面
  var updateConfirmTimer = null;
  var recentClearConfirmTimer = null;
  var liveBarId = null;      // 底部大字幕当前显示的是哪一条（译文回来要就地替换）
  // 底部大字幕的待译停留（专家审查 U1，用户 10-22 定的「等译文到了再一起换」）：新的一句先不上大字幕，
  // 大字幕停在上一句；译文到了、或者确定不会有译文了，再整句一起换上。以前每句先放西语、约 0.9 秒后跳成中文，
  // 中控盯着的那一行每小时闪约 475 次。等满 LIVE_HOLD_MS 还没结果就照以前的样子先放原文（Claude 下 p99 约 3.9 秒）
  var LIVE_HOLD_MS = 4000;
  var liveHold = null;       // { msg, at, until, timer }：在等译文的那一句；null 是没有在等
  // 字幕先出原文、译文后补，所以要能按 id 找回已渲染的那张卡片
  var cardsById = {};
  // 布局意义上的「直播中」，供 viewTransition 判断迁移方向；null＝页面刚加载，
  // 还没收到过任何状态——不能当成「已经在待机」，否则首次到达就是 idle 时会被
  // 误判成「没有变化」，进首页该做的动作（大字幕/弹幕面板归位）就漏了
  var homeActive = null;
  var statusState = "";      // 最近一条 status 的 state（setStatus 记下）：换主播时 config 先到，胶囊据此重画（F5）
  // 最近一条 status 带的结构化进度（专家审查 U7）：首次下载识别模型时后端带 {kind:"model_download", pct}，
  // 字幕区中间的卡片据此写下载进度（web/live-ui.js connectHint）。不带就是 null，卡片照旧写「正在连接」
  var statusProgress = null;
  // 这一场有没有出过字幕（专家审查 U8）：直播中还没出过时，字幕区中间写「等待字幕」。
  // 新的一场（session_break，实时和回放都算）、重连的 hello（回放会按顺序重新走一遍）时归零，来一条字幕置真。
  // 不按「#history 里有没有本场的 .cap」现算：直播中点了「清空字幕」之后页面上一条也没有，
  // 那时写「等待字幕」不对——这一场早就出过字幕了，只是被清掉了
  var sessionCaptionSeen = false;
  // 回放里的场次分隔线在弹幕栏里的位置（专家审查 F1）。服务端先回放字幕（分隔线夹在字幕中间），最后才回放
  // 弹幕；分隔线要是在字幕阶段就插进弹幕栏，就跑到所有回放弹幕的最前面，上一位主播的弹幕被标成
  // 「· @新主播」。所以回放的分隔线先记在这里，回放弹幕时插到第一条 ts 不早于它的弹幕前面（弹幕的 ts 是本机
  // 收到的时间，和分隔线同一个钟）；回放之后的第一条实时消息到了，剩下的（换场之后还没有弹幕）补在末尾
  var pendingCommentBreaks = [];

  // ---- 设置 ----
  // 字幕字号。服务端（settings.json）是正本：localStorage 按「协议+主机+端口」隔离，端口一漂移
  // （8765 被占用时程序自动改用下一个）调好的字号就没了。所以这里只做两件事：
  //   1. 页面一加载先用 localStorage 里的值画出来（hello 到之前不闪成默认字号）；
  //   2. 之后以服务端为准：hello/config 带来的 caption_size 覆盖它，服务端没记过而本机记着
  //      就交给服务端存起来（旧版本只存在这里的字号这样不丢）。
  // 只有用户显式调过字号才覆盖 CSS 默认值（否则会压掉移动端媒体查询的 26px）
  var savedFont = captionSizeFromConfig(lsGet("subFontSize"));
  if (savedFont != null) {
    fontSlider.value = savedFont;
    applyFont(savedFont);
  } else {
    var cssSize = parseInt(getComputedStyle(document.documentElement)
      .getPropertyValue("--sub-size"), 10);
    if (cssSize) fontSlider.value = cssSize;
    paintSliderFill(cssSize);   // 没调过字号：滑块的填色照样按它现在的值画（以前漏了，轨道按默认的一半画，和圆钮对不上）
  }

  // 主播语言的 <select> 只认表里已有的 value（单个语言码，或默认那一种列表组合
  // "es,en"）：回填的值缺失、或是表里没有的旧值/脏数据，都退回默认组合，不能让
  // select 卡在没有任何选项被选中的空白态
  function selectSourceLang(value) {
    var v = value ? String(value) : "";
    for (var i = 0; i < sourceSel.options.length; i++) {
      if (sourceSel.options[i].value === v) { sourceSel.value = v; return; }
    }
    sourceSel.value = "es,en";
  }

  // localStorage 里的 "auto" 不回填：老版本默认就是 auto，它大概率是历史
  // 默认值而非用户的选择——现在默认是西语+英语。真选过自动检测的用户，其选择
  // 存在服务端（settings.json），随 config 消息回填，不经这里
  var savedSource = lsGet("sourceLang");
  if (savedSource && savedSource !== "auto") selectSourceLang(savedSource);
  // savedRoom 先读出来，回填挪到下面（brandState 声明之后）——回填要顺带
  // 同步 brandState.streamer（brandStateSyncStreamer，只记主播不清 touched），
  // 这是页面加载不是中控操作，不能套用 brandStateAfterRoomInput 那条规则
  var savedRoom = lsGet("roomUrl");
  // 服务端记住的主播语言随 config 到达后回填（localStorage 按端口隔离，
  // 端口漂移就丢了）；但本页里用户已亲手改过的选择不能被盖掉
  var sourceTouched = false;
  sourceSel.addEventListener("change", function () { sourceTouched = true; });

  // 品牌词表下拉：只认表里已有的 value，回填的值缺失/脏数据退回「不限」——
  // 不能让 select 卡在空白态。selectEl 是形参而不是硬编码 brandSel，是因为
  // 换主播面板（#switch-brand-select）要用同一套回填规则，不能只有开始面板那份
  function selectBrand(selectEl, value) {
    if (!selectEl) return;
    var v = value ? String(value) : "";
    for (var i = 0; i < selectEl.options.length; i++) {
      if (selectEl.options[i].value === v) { selectEl.value = v; return; }
    }
    selectEl.value = "";
  }

  // 下拉框的选项由 config.brand_options 动态生成（brands/ 文件夹里的文件
  // 决定有哪些可选），不写死在页面里；选项列表本身、以及重建后该保留哪个
  // 选中值，是 web/brand.js 里的纯函数（buildBrandOptionList /
  // resolveSelectedBrand），这里只管 DOM——textContent 赋值，不拼 HTML，
  // 显示名是用户自己写的文件内容，不能当成 HTML 解析。返回 opts 供调用方
  // （目前只有开始面板要用它判断「有没有可选品牌」）做进一步判断
  function renderBrandOptionsInto(selectEl, brandOptions) {
    if (!selectEl) return null;
    var opts = buildBrandOptionList(brandOptions);
    var kept = resolveSelectedBrand(selectEl.value, opts);
    while (selectEl.firstChild) selectEl.removeChild(selectEl.firstChild);
    for (var i = 0; i < opts.length; i++) {
      var opt = document.createElement("option");
      opt.value = opts[i].value;
      opt.textContent = opts[i].label;
      if (opts[i].value) markName(opt);   // 品牌名是名字；value 为空的「不限」是界面文字
      selectEl.appendChild(opt);
    }
    selectEl.value = kept;
    return opts;
  }

  // 开始面板和换主播面板的品牌下拉是同一份数据（config.brand_options），
  // 两个 <select> 一起重建，保持永远同步——不然换主播面板打开时可能还是
  // 上一次没刷新过的旧选项列表
  function renderBrandOptions(brandOptions) {
    var opts = renderBrandOptionsInto(brandSel, brandOptions);
    renderBrandOptionsInto(switchBrandSel, brandOptions);
    if (!opts) return;
    // opts 里固定带着「不限」一项：长度 1 就是除它之外一个可选品牌都没有
    if (brandEmptyHint) brandEmptyHint.classList.toggle("hidden", opts.length > 1);
  }

  // 按主播记住的品牌映射（hello/config 里的 config.brands），及「换到这个主播
  // 之后用户有没有手动改过下拉」——规则见 web/brand.js：换了主播（输入框或
  // 最近直播间 chip）时，没手动改过就按记住的值刷新；改过之后，只要主播没换就
  // 不再替用户做主（同一个主播的地址改写不算换，见 brandStateAfterRoomInput）
  var brandsMap = {};
  var brandState = { streamer: "", touched: false };
  function applyDefaultBrand() {
    if (!brandSel || brandState.touched) return;
    selectBrand(brandSel, defaultBrandFor(streamerFromInput(roomInput.value), brandsMap));
  }
  function onRoomInputChanged() {
    clearRoomInputError();     // 中控在改了：上一次「认不出」的提示不再说的是现在这一串
    brandState = brandStateAfterRoomInput(brandState, streamerFromInput(roomInput.value));
    applyDefaultBrand();
  }
  // 获得焦点/按下鼠标时先让后端重新扫一遍 brands 文件夹：用户刚放进去的
  // 词表不用重启程序就能在下拉里出现。两个事件都挂是为了尽量在选项真正
  // 展开之前把新列表发过来，键盘/触屏只触发 focus，鼠标点击两个都会触发。
  // 开始面板和换主播面板的品牌下拉共用同一个刷新请求
  var requestBrandRefresh = function () { send({ type: "refresh_brands" }); };
  if (brandSel) {
    brandSel.addEventListener("change", function () { brandState.touched = true; });
    brandSel.addEventListener("focus", requestBrandRefresh);
    brandSel.addEventListener("mousedown", requestBrandRefresh);
  }

  // 换主播面板自己的一份「按主播记住的品牌」跟踪状态，规则和开始面板的
  // brandState 完全一样（见 web/brand.js），只是主播名来自 #switch-input
  // 而不是 #room-input——两个面板认的是两个不同的主播（@A 正在听的，@B 要换成的）
  var switchBrandState = { streamer: "", touched: false };
  function applySwitchDefaultBrand() {
    if (!switchBrandSel || switchBrandState.touched) return;
    selectBrand(switchBrandSel, defaultBrandFor(switchBrandState.streamer, brandsMap));
  }
  if (switchBrandSel) {
    switchBrandSel.addEventListener("change", function () { switchBrandState.touched = true; });
    switchBrandSel.addEventListener("focus", requestBrandRefresh);
    switchBrandSel.addEventListener("mousedown", requestBrandRefresh);
  }
  function openBrandsDir() { send({ type: "open_brands_dir" }); }
  if (brandsDirBtn) brandsDirBtn.addEventListener("click", openBrandsDir);
  // 「品牌词表 未配置」那一行的「添加」：同一个消息，跟旁边的文件夹图标按钮是两个入口、一个动作（pm.md #6）
  var brandHintOpenBtn = document.getElementById("brand-hint-open");
  if (brandHintOpenBtn) brandHintOpenBtn.addEventListener("click", openBrandsDir);
  // savedRoom 的回填放在这里（brandState 已声明）：同步记一下主播名，
  // 不清 touched（此刻必然是 false，页面刚加载还没人碰过下拉，写这行只是
  // 让「回填不清 touched」这条规则从一开始就一致，不是这里真的需要保留什么）
  if (savedRoom) {
    roomInput.value = savedRoom;
    brandState = brandStateSyncStreamer(brandState, streamerFromInput(savedRoom));
  }
  roomInput.addEventListener("input", onRoomInputChanged);

  // 本页里用户拖过滑块：之后服务端广播来的字号不再覆盖他手上的（其它窗口的改动也一样，以这一页为准）
  var captionSizeTouched = false;
  // 松手时没能发给服务端（连接断着）的字号；重连后的 hello 里补发，免得被服务端的旧值盖回去
  var captionSizeUnsent = null;

  fontSlider.addEventListener("input", function () {
    var size = parseInt(fontSlider.value, 10);
    captionSizeTouched = true;
    applyFont(size);
    lsSet("subFontSize", String(size));
  });
  // 拖动中只改本页的显示；松手（change）才存进服务端，免得一次拖动写几十次 settings.json
  fontSlider.addEventListener("change", function () {
    var size = captionSizeFromConfig(fontSlider.value);
    if (size == null) return;
    captionSizeTouched = true;
    applyFont(size);
    lsSet("subFontSize", String(size));
    captionSizeUnsent = send({ type: "set_caption_size", value: size }) ? null : size;
  });

  // 服务端说的字号（hello 的 config.caption_size，或另一个窗口调整后的 config 广播）
  function adoptCaptionSize(value) {
    var size = captionSizeFromConfig(value);
    if (size == null || captionSizeTouched) return;
    fontSlider.value = size;
    applyFont(size);
    lsSet("subFontSize", String(size));
  }

  // hello 里调：重连时先补发没发出去的；服务端有记录就以它为准；服务端没记过而本机记着，交给它存
  function syncCaptionSize(config) {
    if (captionSizeUnsent != null) {
      captionSizeUnsent = send({ type: "set_caption_size", value: captionSizeUnsent }) ? null : captionSizeUnsent;
      return;
    }
    if (captionSizeFromConfig(config.caption_size) != null) {
      adoptCaptionSize(config.caption_size);
      return;
    }
    var local = captionSizeFromConfig(lsGet("subFontSize"));
    if (local != null) send({ type: "set_caption_size", value: local });
  }

  // 目标语言以服务端为准（跟随 --target 启动参数），UI 切换即时生效但不做本地持久化
  targetSel.addEventListener("change", function () {
    send({ type: "set_target", value: targetSel.value });
    paintCaptionsTile();
    // 选的是另一种界面语言（英文界面选了中文、中文界面选了 English）：多半是把它当成了界面语言，就地说一声
    showTargetHint(captionsLangHint(UI_LANG, targetSel.value));
  });

  // ---- 「字幕译成」下面的就地提示（2026-10-29，live-ui.js captionsLangHint） ----
  // 正文只说界面语言没变，外加一颗按钮，字是那种界面语言的自称（settings-rows.js langName）。
  // 每页只弹一次；TARGET_HINT_MS 后自己收起，不一直盖着字幕区顶上。指针移进来、或焦点进到里面，就不再按时收起
  // （要点按钮的人不会被它躲开），点外面、Esc 照旧收（顶栏浮层那张登记表，见下面 registerPopover）。
  // 界面语言这一行不存在时（闸关着、又没有 --ui-lang 一次性覆盖）不弹：那句话指向的地方不存在。
  // 按钮在待机、连接中、直播中都给（用户 2026-10-29 定，lang-4 选 A）：连接中、直播中首页整块隐藏，
  // 这颗按钮是这时切界面语言唯一的入口，顶栏不另加按钮。切换只让页面重载一次，监听不停（app/pipeline.py
  // _set_ui_lang 的注释）。只有界面语言被启动参数固定时不给，只说那句话
  var TARGET_HINT_MS = 8000;
  var targetHintShown = false;
  var targetHintTimer = null;
  var targetHintLang = null;     // 按钮要切到的界面语言（zh / en）；没弹过时为 null
  function targetHintCanSwitch() { return !!targetHintLang && !langLocked; }
  function syncTargetHintSwitch() {
    if (targetHintSwitch) targetHintSwitch.classList.toggle("hidden", !targetHintCanSwitch());
  }
  function stopTargetHintTimer() {
    if (targetHintTimer) clearTimeout(targetHintTimer);
    targetHintTimer = null;
  }
  function closeTargetHint() {
    stopTargetHintTimer();
    hidePopover(targetHint);
  }
  function showTargetHint(lang) {
    if (!targetHint || !targetHintText || !targetHintSwitch) return;
    if (targetHintShown || !lang || !langAvailable) return;
    targetHintShown = true;
    targetHintLang = lang;
    targetHintText.textContent = L("字幕语言已更改，界面语言未更改", "Caption language changed. App language not changed.");
    // 按钮的名字就是语言自称本身（同首页的两段切换 #lang-quick），读屏照按钮的 lang 用那种语言的声音念；
    // 不另写 aria-label——它也会跟着 lang 被念成另一种语言的声音，英文页上还会多一处中文。提示那句话
    // 由 index.html 上的 aria-describedby 接上
    targetHintSwitch.textContent = langName(lang);
    targetHintSwitch.setAttribute("lang", lang === "en" ? "en" : "zh-CN");
    syncTargetHintSwitch();
    // 不传 trigger：下拉不是开合这个浮层的按钮，不给它挂 aria-expanded（位置仍按登记的下拉算）
    showPopover(targetHint);
    targetHintTimer = setTimeout(closeTargetHint, TARGET_HINT_MS);
  }
  if (targetHint) {
    targetHint.addEventListener("pointerenter", stopTargetHintTimer);
    targetHint.addEventListener("focusin", stopTargetHintTimer);
  }
  // 断线时改界面语言：没改成。三处入口（字幕语言浮层、首页两段切换、「界面语言」下拉）同一句
  function langNotSaved() {
    setStatus({ state: "offline",
                detail: L("程序未连接，更改未保存\n正在重新连接，稍后可重试。",
                          "App not connected. Change not saved.\nReconnecting. Try again in a moment.") });
  }
  if (targetHintSwitch) {
    // 和「记录与系统」里「界面语言」那一行的下拉发同一条 set_ui_lang：服务端存设置、广播新语言，本页见到不一样就重载（reloadForLang）
    targetHintSwitch.addEventListener("click", function () {
      if (!targetHintCanSwitch()) return;
      var value = targetHintLang;
      closeTargetHint();
      if (send({ type: "set_ui_lang", value: value })) return;
      langNotSaved();
    });
  }

  // 「字幕译成」下拉显示服务端说的当前目标（hello 和 config 广播）。下拉只列四种（index.html）；
  // 当前目标不在里面时（settings.json 里存着以前选的日语、--target ja 启动）照 targetLangExtra
  // （live-ui.js）补一项、标 data-extra，选中它——直接写 value 的话，没有这一项的下拉会显示成空白或
  // 第一项，看着像在出简体中文。换回四种之一以后，补的那项撤掉：下拉里只有四种加「此刻正在用的那一种」
  function showTargetLang(code) {
    var value = code == null ? "" : String(code);
    if (!value) return;
    var opts = [];
    for (var i = 0; i < targetSel.options.length; i++) opts.push(targetSel.options[i]);
    var present = false;
    opts.forEach(function (opt) {
      if (opt.value === value) present = true;
      else if (opt.getAttribute("data-extra") !== null) targetSel.removeChild(opt);
    });
    var extra = targetLangExtra(value);
    if (extra && !present) {
      var added = document.createElement("option");
      added.value = extra.value;
      added.textContent = extra.text;
      added.setAttribute("data-extra", "1");
      targetSel.appendChild(added);
    }
    targetSel.value = value;
    paintCaptionsTile();
  }

  // 「甲 · 乙」这样的一行：以「·」为界分段，一段是一个整块，放不下就在「·」后面换行，不从词中间断开（「·」跟着前一段）。
  // textContent 和原来那一串一样
  function paintDotParts(el, text) {
    el.textContent = "";
    String(text).split(" · ").forEach(function (part, i, all) {
      if (i) el.appendChild(document.createTextNode(" "));
      var span = document.createElement("span");
      span.className = "dot-part";
      span.textContent = i < all.length - 1 ? part + " ·" : part;
      el.appendChild(span);
    });
  }

  // 首页「字幕」卡片上的「译成 {语言}」（设计 T7）：语言名就是下拉里选中那一项的字（各语言的自称，是数据，标 translate="no"）
  function paintCaptionsTile() {
    if (!captionsTileLang || !targetSel) return;
    var opt = targetSel.options ? targetSel.options[targetSel.selectedIndex] : null;
    var name = opt && opt.textContent ? String(opt.textContent).trim() : "";
    if (!name) name = targetSel.value || "";
    captionsTileLang.textContent = "";
    if (!name) return;
    var parts = L("译成 {lang}", "Captions in {lang}").split("{lang}");
    if (parts[0]) captionsTileLang.appendChild(document.createTextNode(parts[0]));
    captionsTileLang.appendChild(nameSpan(name));
    if (parts[1]) captionsTileLang.appendChild(document.createTextNode(parts[1]));
  }
  paintCaptionsTile();

  // 「清空字幕」按钮本身，以及停止后停留在待机首页的「上一场字幕」小标题，
  // 都只在 #history 里确实还有 .cap 时才该出现（pm.md #8、designer.md #6）。
  // 两处判断条件不同（前者不看是不是首页，后者只在首页才显示），抽成一个
  // 函数只是不想让「有没有字幕」这个判断在多处各写一份、改一个漏一个
  function syncCaptionDependentUi() {
    var hasCaps = !!historyEl.querySelector(".cap");
    if (clearBtn) clearBtn.classList.toggle("hidden", !hasCaps);
    if (prevCapsTitle) prevCapsTitle.classList.toggle("hidden", streamActive || !hasCaps);
    // 标题行的外层（首页时「清空字幕」挪在它右边）同一个条件
    if (prevCapsHead) prevCapsHead.classList.toggle("hidden", streamActive || !hasCaps);
  }

  // 只清这一页的字幕：点「清空」、hello 重建前的清场、别的页面点了清空后的同步，都走这里
  function clearCaptionsView() {
    // 分隔条（.session-sep，换主播时插的「── HH:MM:SS · @B ──」）跟着
    // 字幕一起清掉，不然重连回放前清场时，旧分隔条会越攒越多
    var caps = historyEl.querySelectorAll(".cap, .session-sep");
    for (var i = 0; i < caps.length; i++) caps[i].remove();
    cardsById = {};              // 卡片没了，id 映射也要清，否则一直涨
    hideLiveBar();
    captionsBelow = 0;           // 没有字幕了，「N 条」也就没有意义
    syncCaptionDependentUi();
    updateJumpButton();
  }

  // 让服务端也忘掉那一类：以前只删页面上的节点，缓存原样留着，刷新或重连后 hello 又把这些行
  // 放了回来——「清空」只在没刷新之前成立。连接断着时服务端收不到，只清了本页：说一声，
  // 别装作已经清掉了（重新连上后 hello 会把缓存里的放回来）
  function forgetOnServer(kind) {
    if (send({ type: "clear_history", kind: kind })) return;
    showVersionNote(L("仅清空本页，连接后恢复", "Cleared here only. Items return after reconnecting."), 8000);
  }

  // 「清空字幕」「清空弹幕」两段式确认（专家审查 V3），做法同首页「最近的直播间」那颗「清空」（resetRecentClear 那一对）：
  // 第一次点只把按钮改成「确认清空」，CLEAR_CONFIRM_MS 内再点才真的清，到点自动复原。
  // 以前一点就清：清的不只是这一页，服务端缓存一起清（forgetOnServer），浮窗跟着清，刷新、重连后也拿不回，
  // 没有撤销；而这两颗按钮直播中一直摆在中控手边。不用 window.confirm——应用窗口（pywebview）里它可能弹不出来。
  // 窗口 6 秒，和首页那颗「清空」、更新条「更新」的确认一样长。
  // 英文武装态写 Clear?，不写长句：顶栏只给这颗按钮留了 Clear 的宽度。
  // 中文武装态写「确认清空」：四个字和「清空字幕」一样宽，武装时顶栏不变；
  // 更早写过一句更长的，多 26px，中文直播顶栏武装那 6 秒会截状态胶囊
  var CLEAR_CONFIRM_MS = 6000;
  // opts（停止按钮用，清空的两颗不传，和以前逐字相同）：
  //   face       写字的那一块。不传就是按钮本身（整个换字）；停止按钮传 #stop-armed，小方块和平时的字留在按钮里
  //   armedText  武装时的字，不传是「确认清空 / Clear?」
  //   armedLabel 武装时把同一句写进 aria-label（停止按钮的 #stop-armed 对读屏藏着），复原时去掉
  //   when       每一下点之前问一次「这一下要不要确认」，答「不要」就直接 run（停止：这一场还没播上过）
  // 返回 { reset }：别处要让武装作废（回首页、换主播、断线）时调
  function confirmTwice(btn, idleText, run, opts) {
    opts = opts || {};
    var face = opts.face || btn;
    var armedText = opts.armedText || L("确认清空", "Clear?");
    var timer = null;
    function reset() {
      if (timer) clearTimeout(timer);
      timer = null;
      delete btn.dataset.confirm;
      face.textContent = idleText;
      if (opts.armedLabel) btn.removeAttribute("aria-label");
    }
    btn.addEventListener("click", function () {
      if (opts.when && !opts.when()) {
        reset();
        run();
        return;
      }
      if (btn.dataset.confirm !== "1") {
        btn.dataset.confirm = "1";
        face.textContent = armedText;
        if (opts.armedLabel) btn.setAttribute("aria-label", armedText);
        timer = setTimeout(reset, CLEAR_CONFIRM_MS);
        return;
      }
      reset();
      run();
    });
    return { reset: reset };
  }

  confirmTwice(clearBtn, L("清空字幕", "Clear"), function () {
    clearCaptionsView();
    // 直播中点的：和弹幕栏一样，清空之后从最新处接着跟（首页状态不碰，见 following 的说明）
    if (streamActive) following = true;
    forgetOnServer("captions");
  });

  // 地址输入归一化在 normalize.js（独立成文件以便单元测试），
  // 此处使用其暴露的全局函数 normalizeRoomInput

  // 服务端回填直播间地址时保住输入框里的直连地址（房间链接 + .flv/.m3u8 那种
  // 双地址用法）：开始那一刻 config 广播只带房间链接，整个覆盖掉的话，接口
  // 不给流地址的房间在「停止→开始」时就没有直连地址可用了
  var MEDIA_RE = /https?:\/\/[^\s]+?\.(?:flv|m3u8)(?:\?[^\s]*)?/i;
  function fillRoomInput(roomUrl) {
    var m = roomInput.value.match(MEDIA_RE);
    roomInput.value = m ? roomUrl + " " + m[0] : roomUrl;
    // 服务端广播的回填（如换主播成功后台推来的新 room_url），不是中控在敲
    // 键盘——只记主播名，不清 touched（brandStateSyncStreamer，同页面加载/
    // hello 那两处，见 web/brand.js）
    brandState = brandStateSyncStreamer(brandState, streamerFromInput(roomInput.value));
  }

  // 从原始输入解析房间地址（+ 可选的直连媒体地址）。开始面板和换主播面板要
  // 各自校验一遍同样格式的输入，抽出来是不想让同一套 MEDIA_RE/normalizeRoomInput
  // 拼接逻辑在两处各写一份、改一个漏一个。error 只有两种："empty"（原始输入是
  // 空串，调用方通常直接聚焦输入框，不算错误）和 "unrecognized"（认不出，要提示）
  function parseRoomInput(raw) {
    raw = (raw || "").trim();
    if (!raw) return { error: "empty" };
    // 允许一次粘两个地址：直播间链接 + 浏览器里拿到的 .flv/.m3u8 直连地址。
    // 房间链接决定弹幕、词表和审计归属，直连地址只作音频源——只贴直连地址
    // 也能用，但那样没有主播身份，弹幕就出不来。
    var mediaMatch = raw.match(MEDIA_RE);
    var media = mediaMatch ? mediaMatch[0] : null;
    var roomPart = media ? raw.replace(media, " ").trim() : raw;
    var url = normalizeRoomInput(roomPart || raw);
    if (media && !url) { url = media; media = null; }   // 只给了直连地址
    if (!url) return { error: "unrecognized" };
    return { url: url, media: media };
  }

  // 认不出输入时的两行：主行，和下面次要色的小字
  var UNRECOGNIZED_INPUT_MSG = L("无法识别链接或用户名", "Link or username not recognized");
  var UNRECOGNIZED_INPUT_NOTE = L("@用户名见主播主页，昵称不可用。",
                                  "The @username is on the streamer’s profile. Display names don’t work.");

  // 把这两行写进 el（开始面板的 #room-input-error、换主播面板的 #switch-error 共用）
  function putUnrecognizedInput(el) {
    el.textContent = "";
    [["lamp fail", ""], ["field-error-main", UNRECOGNIZED_INPUT_MSG], ["field-error-note", UNRECOGNIZED_INPUT_NOTE]]
      .forEach(function (part) {
        var span = document.createElement("span");
        span.className = part[0];
        if (part[1]) span.textContent = part[1]; else span.setAttribute("aria-hidden", "true");
        el.appendChild(span);
      });
    el.classList.remove("hidden");
  }

  // 组装一条「开始」指令的 payload。开始面板和换主播面板字段完全一致，
  // 只是 source/alerts 恒取开始面板当前的值、brand 各取各自下拉的值（见调用处）
  function buildStartPayload(url, media, source, alerts, brand) {
    return { type: "start", url: url, source: source, media: media || undefined,
             alerts: !!alerts, brand: brand || "" };
  }

  // 发送「开始」指令并接管 pendingStart/看门狗——开始面板和换主播面板共用，
  // 抽出来是不想让「指令必须确认送达」这条规则（见 armStartWatchdog 的注释）
  // 在两处各实现一遍
  function sendStartCommand(payload) {
    // 「开始」指令必须确认送达：半死连接上 send 会无声进黑洞（readyState 还是
    // OPEN），随后自动重连成功、页面若无其事地回到待机——用户点了却毫无反应。
    // 服务器收到 start 后会立刻回执 connecting 状态；在那之前指令算「在途」，
    // 重连后的 hello 里补发一次，超时仍无回执才提示用户手点。
    pendingStart = { payload: payload, retried: false };
    send(pendingStart.payload);
    armStartWatchdog();
  }

  // 输错地址的就地提示（专家审查 U9）：一次输入错误不是程序出错，不动全局状态。以前走
  // setStatus({state:"error"})：状态胶囊变红「出错」、顶部挂红横幅，开始面板还摆着，看着像整个程序坏了。
  // 现在只在输入框下面说一句、给输入框标 aria-invalid；再输入、或者下一次认得出的开始，就清掉
  function showRoomInputError() {
    if (!roomInputError) return;
    putUnrecognizedInput(roomInputError);
    roomInput.setAttribute("aria-invalid", "true");
    roomInput.setAttribute("aria-describedby", "room-input-error");
  }
  function clearRoomInputError() {
    if (!roomInputError) return;
    roomInputError.textContent = "";
    roomInputError.classList.add("hidden");
    roomInput.removeAttribute("aria-invalid");
    roomInput.removeAttribute("aria-describedby");
  }

  function startStream() {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setStatus({ state: "offline", tone: offlineGone() ? "fail" : "attn",   // 断开超过 20 秒：横幅保持红
                  detail: L("程序未连接，无法开始", "App not connected. Can’t start.") });
      return;
    }
    var parsed = parseRoomInput(roomInput.value);
    if (parsed.error === "empty") { roomInput.focus(); return; }
    if (parsed.error) {
      showRoomInputError();
      roomInput.focus();
      return;
    }
    // 最近直播间的 chip 是在背后填好地址再开始的，不经过 input 事件：认得出的这一次也要清掉上一次的提示
    clearRoomInputError();
    roomInput.value = parsed.media ? parsed.url + " " + parsed.media : parsed.url;
    lsSet("roomUrl", parsed.url);
    lsSet("sourceLang", sourceSel.value);
    sendStartCommand(buildStartPayload(parsed.url, parsed.media, sourceSel.value,
      alertsToggle && alertsToggle.checked, brandSel ? brandSel.value : ""));
    // 发出 start 之后清掉 touched：三个入口（开始按钮、回车、chip）都走这个
    // 函数，一处清零就够了。下一次不管是刷新默认值还是点 chip，都要重新按
    // 「有没有改过」判断（brandStateAfterStart，见 web/brand.js）
    brandState = brandStateAfterStart(brandState);
  }

  function armStartWatchdog() {
    if (startWatchdog) clearTimeout(startWatchdog);
    startWatchdog = setTimeout(function () {
      if (!pendingStart) return;                     // 服务器已接管
      if (!pendingStart.retried && ws && ws.readyState === WebSocket.OPEN) {
        pendingStart.retried = true;                 // 连接还在（或已重连好）：补发一次
        send(pendingStart.payload);
        armStartWatchdog();
        return;
      }
      pendingStart = null;
      try { ws.close(); } catch (e) { /* noop */ }   // 强制换一条新连接
      stickyOfflineDetail = L("开始失败，可重试", "Couldn’t start. Try again.");
      setStatus({ state: "offline", detail: stickyOfflineDetail, tone: "fail" });
    }, 8000);
  }

  startBtn.addEventListener("click", startStream);
  roomInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") startStream();
  });
  // 用户手动扳这个开关：立刻更新描述文案和顶栏标签的预览，不用等下一次开播
  if (alertsToggle) {
    alertsToggle.addEventListener("change", function () {
      setAlertsEnabled(alertsToggle.checked);
    });
  }
  // ---- 停止点两次（今天 → 现在） ----
  // 今天：点一下就发 stop。现在：这一场播上过以后（sessionWentLive，和「连接中」画中性还是黄是同一个判断），第一下只武装——
  // #stop-armed 写「确认停止 / Stop?」叠在平时那份上面（平时的小方块和字藏起来但还撑着宽度，按钮不变宽、旁边不挪），
  // 红字红边、不填底（style.css #stop-btn[data-confirm="1"]），6 秒内（CLEAR_CONFIRM_MS，同清空）再点才发 stop，过时复原。
  // 播到一半断流重连（状态也是「连接中」）照样两下；只有一开始还没播上的「连接中」点一下就取消（when 答「不要」，画法不变）。
  // 为什么：直播中「停止」一直摆在手边，点错一下就断了整场（机主选的）。武装在回首页、换主播、断线时作废（stopConfirm.reset）
  var stopArmed = document.getElementById("stop-armed");
  var stopConfirm = confirmTwice(stopBtn, "", function () {
    pendingStart = null;                             // 在途的「开始」随之作废
    if (startWatchdog) clearTimeout(startWatchdog);
    send({ type: "stop" });
  }, { face: stopArmed || stopBtn, armedText: L("确认停止", "Stop?"), armedLabel: true,
       when: function () { return sessionWentLive(); } });

  // 更新条的主行：平时写有哪个新版本；等第二次点的那几秒写更新时监听会怎样（灯转黄，条在状态行里的次序不动）
  var updateVersion = "";
  function paintUpdateText() {
    var armed = updateBtn.dataset.confirm === "1";
    updateBar.classList.toggle("armed", armed);
    // 暂停多久要看这次要不要装新组件，页面不知道：不许诺时长，服务端的状态行会说
    setIconText(updateText, "arrow-clockwise", armed
      ? L("更新时暂停监听，完成后恢复", "Monitoring pauses, then resumes after the update")
      : L("新版本 " + updateVersion, "Version " + updateVersion + " available"));
    boldTitle(updateText.lastChild);
  }
  function disarmUpdate() {
    if (updateBtn.dataset.confirm !== "1") return;
    delete updateBtn.dataset.confirm;
    paintUpdateText();
  }

  function resetUpdateBtn() {
    if (updateConfirmTimer) clearTimeout(updateConfirmTimer);
    updateConfirmTimer = null;
    disarmUpdate();
    updateBtn.disabled = false;
    updateBtn.textContent = L("更新", "Update");
    updateRunning = false;          // 按钮回到可点：这次更新不在进行了（条要不要摆由 syncNoticeBars 定）
  }

  updateBtn.addEventListener("click", function () {
    // 监听中点的要再点一次确认：更新会暂停监听，而这个按钮直播中一直摆在中控眼前。
    // 不用 window.confirm——应用窗口（pywebview）里它可能根本弹不出来
    if (streamActive && updateBtn.dataset.confirm !== "1") {
      updateBtn.dataset.confirm = "1";
      updateBtn.textContent = L("确认更新", "Confirm Update");
      paintUpdateText();
      updateConfirmTimer = setTimeout(resetUpdateBtn, 6000);
      return;
    }
    if (updateConfirmTimer) clearTimeout(updateConfirmTimer);
    updateConfirmTimer = null;
    disarmUpdate();
    updateBtn.disabled = true;
    updateBtn.textContent = L("更新中", "Updating…");
    updateRunning = true;
    send({ type: "apply_update" });
  });

  // 「有新版本」条和「迁移旧词表」条：都是可以晚点做的事，不是问题。直播中不摆（中控在看字幕，
  // 不该被它们占一行），回到首页（enterHomeLayout）再露出来；页脚版本号照旧能点来手动检查更新。
  // 唯一的例外是更新已经在进行（服务端回过 updating）：按钮上的「更新中」是这次更新唯一的进度，
  // 监听又恰恰是更新暂停的，这时收起会让中控以为什么都没发生
  var updateOffered = false;      // 服务端说有新版本（showUpdate 收到过）
  var updateRunning = false;      // 点了「更新」、服务端回了 updating，还没结束
  // 点页脚版本号手动检查的那一刻。直播中条不摆，而这是中控自己问的，必须有回应：
  // 这个窗口内到的、条被收起的「有新版本」改在页脚写一句（「已是最新」「检查失败」本来就在页脚）
  var manualCheckAt = 0;
  var MANUAL_CHECK_WINDOW_MS = 12000;   // 服务端请求 GitHub 最多等 8 秒
  var migrateOffered = false;     // 词表里有旧模板遗留的条目

  function syncNoticeBars() {
    updateBar.classList.toggle("hidden", !updateOffered || (streamActive && !updateRunning));
    if (migrateBar) migrateBar.classList.toggle("hidden", !migrateOffered || streamActive);
    mirrorCond("update", updateBar, "info");      // 状态行：普通的一条
    mirrorCond("migrate", migrateBar, "info");
  }

  // ZIP 安装的更新条上多一行：直接替换旧文件夹会丢东西（专家审查 I2；用户 10-22 选「先补说明，挪数据另外排期」）。
  // 设置、词表、审计日志（合规证据）、字幕记录都放在程序文件夹里。怎么换收在「详情」里；要复制哪些文件的清单只在
  // docs/install.md「Updating a zip install」一节写一份（tests/banner.test.mjs 查那一节列全了），这里给链接
  var INSTALL_DOC_URL = "https://github.com/EM917/livecuedesk/blob/main/docs/";
  var zipKeepNote = null;

  function showZipKeepNote(on) {
    if (!on) {
      if (zipKeepNote) zipKeepNote.classList.add("hidden");
      return;
    }
    if (!zipKeepNote) {
      zipKeepNote = document.createElement("div");
      zipKeepNote.className = "update-zip-note";
      var name = L("直接替换旧文件夹会丢失设置和记录", "Replacing the old folder loses settings and records");
      var steps = document.createElement("div");
      [L("1. 下载并解压新版本。", "1. Download and unzip the new version."),
       L("2. 将旧文件夹中的设置、词表、字幕记录、审计日志、关注名单和弹幕规则复制到新文件夹。",
         "2. Copy settings, word lists, transcripts, audit logs, marked viewers and comment rules from the old " +
         "folder to the new one."),
       L("3. 打开新文件夹中的 LiveCueDesk。", "3. Open LiveCueDesk in the new folder.")].forEach(function (t) {
        var p = document.createElement("p");
        p.textContent = t;
        steps.appendChild(p);
      });
      var last = document.createElement("p");
      var link = document.createElement("a");
      link.href = INSTALL_DOC_URL + (UI_LANG === "en" ? "install.md#updating-zip" : "install.zh-CN.md#zh-updating-zip");
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = L("安装说明", "Install Guide");
      last.appendChild(document.createTextNode(L("文件清单：", "File list: ")));
      last.appendChild(link);
      steps.appendChild(last);
      zipKeepNote.appendChild(statusLine(document, {
        tone: "warn", sr: SC_LEVEL_SR_TEXT.warn, name: name, body: steps,
        more: details.attach({ key: "update:zip", name: name, word: L("详情", "Details"), body: steps }),
      }));
      updateBar.appendChild(zipKeepNote);
    }
    zipKeepNote.classList.remove("hidden");
  }

  function showUpdate(info) {
    if (!info || !info.version) return;
    updateVersion = info.version;
    paintUpdateText();
    if (info.can_auto) {
      updateBtn.classList.remove("hidden");
      updateLink.textContent = L("更新说明", "Release Notes");
      updateLink.className = "";
      updateLink.removeAttribute("aria-label");
    } else {
      // ZIP 安装无法自动更新——别摆一个点了必失败的按钮，直接给下载入口
      updateBtn.classList.add("hidden");
      updateLink.textContent = L("下载", "Download");
      updateLink.setAttribute("aria-label", L("下载：新版本", "Download: New version"));
      updateLink.className = "btn primary";
    }
    showZipKeepNote(!info.can_auto);
    updateLink.href = info.url || "#";
    updateOffered = true;
    syncNoticeBars();       // 直播中先不摆，回到首页时再露出来（见 syncNoticeBars）
    if (!info.quiet && streamActive && !updateRunning && manualCheckAt
        && Date.now() - manualCheckAt < MANUAL_CHECK_WINDOW_MS) {
      manualCheckAt = 0;
      showVersionNote(L("新版本 " + info.version + "，停止后可更新",
                        "Version " + info.version + " available. Stop to update."), 8000);
    }
    // 静默模式：短时间内已经提示过了。按钮照常可用，但不再改标题——
    // 标题会闪在任务栏/标签页上，连续几个 patch 的日子那是纯粹的骚扰。
    if (!info.quiet) document.title = L("有新版本 · LiveCueDesk", "Update Available · LiveCueDesk");
    updateBar.classList.toggle("quiet", !!info.quiet);
  }

  // 点底部版本号即可手动检查更新
  versionEl.addEventListener("click", function () {
    if (!send({ type: "check_update" })) {
      showVersionNote(L("未连接", "Not connected"), 3000);
      return;
    }
    manualCheckAt = Date.now();
    // 「检查中…」的恢复定时器要能被随后到达的结果提示接管，
    // 否则结果刚显示就被这个定时器抹回版本号。它是占位：结果（不管是页面自己写的还是服务端的 notice）
    // 一到就直接换掉它，不排在它后面等 8 秒
    showVersionNote(L("正在检查更新…", "Checking for updates…"), 8000, { placeholder: true });
  });

  // 「迁移旧词表」：扫描 → 展示 → 用户确认 → 服务端备份并迁移。
  // 只迁移整条与旧官方模板一致的行，用户自己写的内容绝不动。
  function handleMigration(msg) {
    if (msg.stage === "available") {
      migrateText.textContent = LN(msg.count, msg.count + " 个条目属于其他主播",
        "1 entry belongs to another streamer", msg.count + " entries belong to other streamers");
      boldTitle(migrateText);
      migrateOffered = true;
      syncNoticeBars();
    } else if (msg.stage === "plan") {
      if (!msg.entries || !msg.entries.length) {
        showVersionNote(L("没有可自动迁移的条目\n已修改的条目需手动移至 profiles/。",
                          "No entries to move automatically\nMove edited entries to profiles/ by hand."), 8000);
        migrateBtn.disabled = false;
        return;
      }
      var lines = msg.entries.map(function (e) {
        return e.display + "  → profiles/" + e.streamer + ".txt";
      });
      var ok = window.confirm(LN(lines.length,
        "迁移 " + lines.length + " 个条目？\n\n" + lines.join("\n") +
        "\n\n迁移前将备份 glossary.txt。自行添加或修改的条目不会迁移。",
        "Move 1 entry?\n\n" + lines.join("\n") +
        "\n\nglossary.txt is backed up first. Entries you added or edited aren’t moved.",
        "Move " + lines.length + " entries?\n\n" + lines.join("\n") +
        "\n\nglossary.txt is backed up first. Entries you added or edited aren’t moved."));
      if (ok) {
        send({ type: "migrate_glossary", confirm: true });
      } else {
        migrateBtn.disabled = false;
      }
    } else if (msg.stage === "done") {
      // 页脚只露第一行，备份在哪、没迁成的还在哪在悬停里（putFooterNote）
      var backup = msg.result ? L("备份：" + msg.result.backup + "。", "Backup: " + msg.result.backup + ".") : "";
      var kept = L("无法写入 profiles/ 文件夹，未迁移的条目仍在 glossary.txt 中。",
                   " Couldn’t write to the profiles/ folder. Entries that weren’t moved are still in glossary.txt.");
      migrateBtn.disabled = false;
      if (msg.result && msg.result.total) {
        migrateOffered = false;
        syncNoticeBars();
        var note = msg.result.failed
          ? L("已迁移 " + msg.result.total + " 个，" + msg.result.failed + " 个失败",
              msg.result.total + " moved, " + msg.result.failed + " failed")
          : LN(msg.result.total, "已迁移 " + msg.result.total + " 个条目", "1 entry moved",
               msg.result.total + " entries moved");
        showVersionNote(note + "\n" + backup + (msg.result.failed ? kept : ""), 10000);
      } else if (msg.result && msg.result.failed) {
        showVersionNote(L("迁移失败", "Couldn’t move entries") + "\n" + backup + kept, 10000);
      } else {
        showVersionNote(L("没有需要迁移的条目", "Nothing to move"), 6000);
      }
    }
  }

  // 「迁移」旁边的「详情」：字固定，写在 index.html 里，这里只接开合
  var migrateMore = document.getElementById("migrate-more");
  var migrateDetail = document.getElementById("migrate-detail");
  if (migrateMore && migrateDetail) details.attach({ key: "migrate", btn: migrateMore, body: migrateDetail });

  if (migrateBtn) {
    migrateBtn.addEventListener("click", function () {
      migrateBtn.disabled = true;
      send({ type: "migrate_glossary" });
    });
  }

  // ---- 页脚版本号旁的一句话（专家审查 U2；用户 10-22 选「先做小改动」） ----
  // 以前每条都是 showVersionNote(text, 6000)：后一条直接顶掉前一条，6 秒就没，11px 的 --label-3 淡灰，
  // 页脚又固定一行高，DeepL 改发 Google 那句约 100 字，1000 宽时折出的第二行落在窗口外。现在分两种来路：
  //   * 页面对一次点击的回应（showVersionNote：「正在检查更新…」「未连接」「弹幕已不在列表中」
  //     这类）：点了就要马上看到，照旧立刻显示，停多久由调用方给。顶掉的若是一条服务端提示，那条放回队首，
  //     之后完整再显示一遍，不丢；
  //   * 服务端发来的提示（queueNotice：notice 消息，以及找不到那条字幕 / 弹幕时退回页脚的重译说明）：排队，
  //     一条显示完再显示下一条，不再互相顶掉；每条按字数停 10–12 秒（noticeMs）。
  // 「正在检查更新…」这种占位（placeholder）谁来都直接换掉、不放回队列：结果一到就该看到结果。
  // 显示提示时页脚可以长高、长句换行（style.css .copyright.noting），字用 --label-2；版权那行字本身不动
  // （10-15 用户选过不动），提示只写在版本号这个 span 里。顶部已经挂着同一句持续提示时（改发 Google 那条，
  // 后端 notice 和持续提示各发一次）页脚不再重复这一句，见 incidentSaying。
  var NOTICE_MIN_MS = 10000;
  var NOTICE_MAX_MS = 12000;
  var NOTICE_QUEUE_MAX = 5;      // 排着的超过这么多条，最旧的那条已经过时：丢掉
  var footerNote = null;         // 正在显示的那条：{ text, ms, server, placeholder }
  var footerQueue = [];          // 排着的服务端提示
  var footerTimer = null;
  var copyrightEl = versionEl ? versionEl.parentNode : null;

  // 停多久：10 秒起，每 50 个字多 1 秒，最多 12 秒，只取整秒。汉字和全角标点按两个字算：同样的意思，中文的字数
  // 约是英文字母数的一半，不加权的话改发 Google 那句中文（约 100 字）比英文（约 240 个字母）少停一秒
  function noticeMs(text) {
    var s = String(text);
    var wide = (s.match(/[\u3000-\u9fff\uff00-\uffef]/g) || []).length;
    return Math.min(NOTICE_MAX_MS, NOTICE_MIN_MS + 1000 * Math.floor((s.length + wide) / 50));
  }

  function showVersionNote(text, ms, opts) {
    var preempted = footerNote && footerNote.server ? footerNote : null;
    putFooterNote({ text: String(text), ms: ms, server: false, placeholder: !!(opts && opts.placeholder) });
    if (preempted) footerQueue.unshift(preempted);
  }

  function queueNotice(text) {
    text = String(text == null ? "" : text);
    if (!text || incidentSaying(text)) return;
    if (footerNote && footerNote.server && footerNote.text === text) return;
    for (var i = 0; i < footerQueue.length; i++) if (footerQueue[i].text === text) return;
    var note = { text: text, ms: noticeMs(text), server: true, placeholder: false };
    if (!footerNote || footerNote.placeholder) {
      putFooterNote(note);
      return;
    }
    footerQueue.push(note);
    if (footerQueue.length > NOTICE_QUEUE_MAX) footerQueue.shift();
  }

  function putFooterNote(note) {
    if (footerTimer) clearTimeout(footerTimer);
    footerNote = note;
    // 分隔的「 · 」单独一层：首页接在版权后面照旧露着；直播画面里页脚只露这句提示（版权不显示），那层藏起来（style.css）。
    // 拼起来的字和原来逐字相同
    versionEl.textContent = "";
    var sep = document.createElement("span");
    sep.className = "foot-sep";
    sep.textContent = " · ";
    versionEl.appendChild(sep);
    versionEl.appendChild(document.createTextNode(mainLine(note.text)));   // 页脚没有展开的地方：只画主行，整段在 title 里
    versionEl.classList.add("noting");
    // 直播画面里页脚只露两行、长句末尾省略：整句也放进 title（设计第 13 条），平时的「检查更新」到点后换回来
    versionEl.title = note.text;
    if (copyrightEl && copyrightEl.classList) copyrightEl.classList.add("noting");
    footerTimer = setTimeout(endFooterNote, note.ms);
  }

  // 到点（或被顶部的同一句持续提示接过去）：换下一条，没有了就回到版本号
  function endFooterNote() {
    if (footerTimer) clearTimeout(footerTimer);
    footerTimer = null;
    footerNote = null;
    while (footerQueue.length) {
      var next = footerQueue.shift();
      if (!incidentSaying(next.text)) {
        putFooterNote(next);
        return;
      }
    }
    restoreVersion();
  }

  function restoreVersion() {
    versionEl.classList.remove("noting");
    // 提示用过的 title 换回来（和 index.html 里那一对同一句）；很多天没查到更新时，最近一次的原因接在后面
    versionEl.title = L("检查更新", "Check for Updates") + (updateCheckNote && updateCheckDetail ? "\n" + updateCheckDetail : "");
    if (copyrightEl && copyrightEl.classList) copyrightEl.classList.remove("noting");
    if (currentVersion) {
      versionEl.textContent = " · v" + currentVersion + (updateCheckNote ? " · " + updateCheckNote : "");
    }
  }

  // 页脚长高（显示一句提示、长句换行）不用再量：新界面里页脚是整页那一列的最后一项，上面的字幕区、停靠栏自己让出高度
  // （以前大字幕条是 fixed 的，按页脚的实测高度 --foot-h 挪，见 #143 审查）。列表变矮时正贴底看的人怎么不被落下，见下面「列表自己变矮」那两个 ResizeObserver

  // 连续很多天没连上更新服务器：只在页脚版本号旁边安静地提一句，不进自检、不进横幅
  function renderUpdateCheck(info) {
    updateCheckNote = info && info.note ? String(info.note) : "";
    updateCheckDetail = info && info.detail ? String(info.detail) : "";
    if (!footerNote) restoreVersion();   // 正在显示的提示到点后会带上它
  }

  // 滑块一个值带三处：底部大字幕的字号（--sub-size），历史卡片和弹幕栏的比例（--cap-scale）
  // 滑块的填色（设计画法：填过的一段绿、空的一段灰）跟着值走：写一个百分比变量，不量任何东西。值认不出就不写（样式表按一半画）
  function paintSliderFill(size) {
    if (!fontSlider || !fontSlider.style || typeof fontSlider.style.setProperty !== "function") return;
    var lo = Number(fontSlider.getAttribute("min")) || 20, hi = Number(fontSlider.getAttribute("max")) || 60;
    var pct = (Number(size) - lo) / (hi - lo) * 100;
    if (!isFinite(pct)) return;
    fontSlider.style.setProperty("--slider-fill", Math.max(0, Math.min(100, pct)) + "%");
  }
  function applyFont(size) {
    var vars = captionSizeVars(size);
    Object.keys(vars).forEach(function (name) {
      document.documentElement.style.setProperty(name, vars[name]);
    });
    paintSliderFill(size);
    // 每条字幕、弹幕跟着变高变矮，列表的盒子却不一定变（ResizeObserver 不回调）：正跟随的两栏再贴一次底（两个函数自己看跟随状态）
    resync();
    resyncComments();
  }

  // ---- WebSocket ----
  var offlineSince = 0;
  var stickyOfflineDetail = "";   // 看门狗留下的行动指引，重连成功前不许被空 detail 抹掉
  // 断开超过这么久（今天就有的那条线：onclose 里的那句「LiveCueDesk：未连接」）算第二段（body.offline）
  var OFFLINE_GONE_MS = 20000;
  var lostAt = 0;                 // 这次断开的时刻（毫秒）；hello 里交给 alertReplayAfter 后清零
  var alertReplayAfter = null;    // 这条连接上回放的精确命中，ts（秒）晚于它的算断着时来的；刷新后的第一条 hello 是 null
  function offlineGone() { return !!offlineSince && Date.now() - offlineSince > OFFLINE_GONE_MS; }

  function connect() {
    ws = new WebSocket("ws://" + location.host + "/ws");

    ws.onopen = function () { retries = 0; offlineSince = 0; stickyOfflineDetail = ""; };

    ws.onclose = function () {
      // 断开 20 秒还连不回来：说看到了什么（20 秒没连上）和程序关了的话怎么办，而不是永远「重新连接中」。
      // 中文以前写「本地程序似乎已经关闭」，替中控认定了原因，英文却只说观察（专家审查 U4）：两边对齐成英文的意思
      if (!offlineSince) offlineSince = Date.now();
      if (!lostAt) lostAt = Date.now();   // 断开的那一刻（连回来以后判断回放里哪些精确命中是断着时来的）
      var gone = offlineGone();
      setStatus({
        state: "offline",
        tone: !gone && stickyOfflineDetail ? "fail" : "",
        // 第一行是主行，换行以后是详情（web/detail.js）
        detail: gone
          ? L("LiveCueDesk：未连接\n超过 20 秒未连接到程序，正在继续尝试。\n" +
              "程序已退出时，重新打开 LiveCueDesk.app（Mac）或 Start.bat（Windows）。",
              "LiveCueDesk: Not connected\nNo connection to the app for over 20 seconds. Still trying to reconnect.\n" +
              "If the app has quit, open LiveCueDesk.app (Mac) or Start.bat (Windows).")
          : stickyOfflineDetail,
      });
      var delay = Math.min(5000, 700 * Math.pow(2, retries++));
      setTimeout(connect, delay);
    };

    ws.onerror = function () {
      try { ws.close(); } catch (e) { /* noop */ }
    };

    ws.onmessage = function (evt) {
      var msg;
      try { msg = JSON.parse(evt.data); } catch (e) { return; }
      catchUpScrolls();     // 见 catchUpScrolls：消息里来的字幕、分隔线会贴底
      handle(msg);
    };
  }

  // 返回是否真的发出去了——连接断开时调用方需要告诉用户，而不是静默失败
  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

  function handle(msg) {
    // 回放结束（这是回放之后的第一条实时消息）：还没插进弹幕栏的分隔线补在末尾（F1）
    if (pendingCommentBreaks.length && msg.type !== "hello" && !msg.replay) flushCommentBreaks();
    switch (msg.type) {
      case "hello":
        // 重连成功：上一条连接上可能丢了「开始」指令，在这条新连接上补发
        if (pendingStart && !pendingStart.retried) {
          pendingStart.retried = true;
          send(pendingStart.payload);
          armStartWatchdog();
        }
        // 服务端换了一套页面文件（一键更新重启之后旧标签页重连上来，F8）：重新载入，跑新的 JS。这一条 hello
        // 不再往下画——页面马上就换掉了
        if (reloadForBuild(msg.config)) break;
        // 下面十几步重画里哪一步抛了，也要让 setStatus 跑到：断线时置灰的停止、换主播靠它放开（复查第 1 轮该改 3）
        var helloStatusDone = false;
        // 断开期间来的精确命中：回放里 ts 晚于断开那一刻的照样进状态行（noteAlertForConditions）。页面刚打开的第一条 hello
        // 没有断开的时刻，回放的一律不登记（不让旧报警重新弹红）
        alertReplayAfter = lostAt ? lostAt / 1000 : null;
        sumDemoSeen = false;        // 演示模式看的是这条连接上的字幕（接下来的回放会再带上 demo: true），见「播完的小结卡片」
        lostAt = 0;
        try {
        // 重连时服务器会重发历史（含警报），先清掉本地已有的，避免重复
        alertList.innerHTML = "";
        alertCount.textContent = "0";
        paintAlertHead();
        // 当前场次先于回放的报警到：回放进来的每一条都要据此判断是不是上一场的
        setAlertSession(msg.config && msg.config.alerts_session);
        // 弹幕同理：服务器会重放最近的评论，先清掉本地已有的
        commentList.innerHTML = "";
        commentById = Object.create(null);
        commentMeta = Object.create(null);
        pendingCommentBreaks = [];
        resetCommentRedo();         // 断线期间那次重译的结果收不到了：「重译中」不能一直挂着
        commentFollowing = true;   // 回放重建整个列表：从最新处开始看
        commentsNewWhileCollapsed = 0;
        commentsBelow = 0;
        commentPanel.classList.add("hidden");
        // 失败连击也归零——回放的陈旧字幕不该累积成新警告
        failStreak = 0;
        transBannerOn = false;
        clearCaptionsView();
        // 这一场出没出过字幕，交给接下来的回放重算（场次分隔线归零、字幕置真，见 sessionCaptionSeen 的说明）。
        // 回放里带着这一场的分隔线时，这一行和分隔线那次归零是重复的保险；只有回放里没有分隔线时它说了算：
        // 服务端的字幕缓存被清空过（app/server.py clear_history 连分隔线一起清）。这时重连后的页面和刷新后的
        // 一样，只按回放判断，不沿用断线前的（tests/ui-states.test.mjs 钉着）
        sessionCaptionSeen = false;
        if (msg.config) {
          syncCaptionSize(msg.config);
          if (msg.config.comment_backend) {
            backendState = msg.config.comment_backend;
            backendTone = msg.config.comment_tone == null ? null : msg.config.comment_tone;
          }
          if (msg.config.comment_detail != null) backendDetail = msg.config.comment_detail;
          // 弹幕留意：状态、事件、关注名单以服务端为准，整份换掉；回放里带来的事件不算新事件
          applyGuardConfig(msg.config, true);
          if (msg.config.watchlist) renderWatchlist(msg.config.watchlist);
          // 违禁词警示开关：hello 每次都带真实值（默认关闭），不猜测、不沿用上一场
          setAlertsEnabled(!!msg.config.alerts_enabled);
          // 「停止时提醒」的开关：老后端不带这个键就不动
          if ("flash_remind_enabled" in msg.config) setFlashRemind(!!msg.config.flash_remind_enabled);
          if (msg.config.disk) renderDisk(msg.config.disk);
          if (msg.config.recent_rooms) renderRecentRooms(msg.config.recent_rooms);
          // room_url 必须先回填，applyDefaultBrand() 才能读到这一场真正的主播名——
          // 顺序反了的话，私密窗口/换设备等 roomInput 本来是空的场景会先按空
          // 主播算出「不限」，room_url 填进来后却没有再刷新一遍（踩过的坑）
          if (msg.config.room_url && !roomInput.value) {
            roomInput.value = msg.config.room_url;
            // 同 fillRoomInput：程序自己回填的，不清 touched，只记主播名
            brandState = brandStateSyncStreamer(brandState, streamerFromInput(msg.config.room_url));
          } else if (msg.config.room_url && msg.config.status && isListening(msg.config.status.state)
                     && streamerFromInput(roomInput.value) !== streamerFromInput(msg.config.room_url)) {
            // 断线期间换了主播（在别的窗口换的，或这一页没收到那条 config）：输入框里还是上一位，下面的
            // setStatus 会把胶囊画成「直播中 · @上一位」（F5 的重连那一半）。连接中 / 直播中开始面板是
            // 收着的，输入框里不会有中控正在敲的字，按服务端的回填
            fillRoomInput(msg.config.room_url);
          }
          // brand_options 要先于 brands 处理：下拉框的选项得先建好，
          // applyDefaultBrand() 才有值可选
          if (msg.config.brand_options) renderBrandOptions(msg.config.brand_options);
          if (msg.config.brands) { brandsMap = msg.config.brands; applyDefaultBrand(); }
          // 本场品牌标签：hello 每次都带真实值（默认没有），同 alerts_enabled，
          // 不沿用上一次连接看到的值
          setActiveBrand(msg.config.active_brand || null);
          if (msg.config.selfcheck) renderSelfcheck(msg.config.selfcheck);
          if (msg.config.engine) renderEngine(msg.config.engine);
          if (msg.config.viewer) renderShare(msg.config.viewer);
          applyFloatConfig(msg.config.float_window);
          // 闪购按钮：同 float_window，没有这个键 = 没装闪购助手，按钮藏起来。重连后的这一份为准：本页记着的
          // 在途、武装都作废
          applyFlashGate(msg.config.flash_start_enabled);
          applyFlashConfig(msg.config.flash_sale, true);
          // 持续提示以服务端为准：重连时整份重放，先清掉本地的
          incidents = Object.create(null);
          if (msg.config.incidents) {
            Object.keys(msg.config.incidents).forEach(function (k) {
              renderIncident(msg.config.incidents[k]);
            });
          }
          drawIncidents();
          // 这一场的开播时间（已播时长、「播上过没有」都用它）：hello 每次都带真实值，没有这个键就是没有。先于 setStatus，
          // 断流重连途中刷新的页面第一眼就画成「播上过」的样子
          sessionStartedAt = null;
          sessionLiveSeen = false;    // 「播上过没有」完全听后端：有开播时间就算（下面 setStatus 收到 live 时照旧置上）
          setSessionStartedAt(msg.config.session_started_at);
          helloStatusDone = true;
          if (msg.config.status) setStatus(msg.config.status);
          // 识别延迟那条提示同样以服务端为准（专家审查 F3）：先收起，再按 config.health 画。以前 hello 不碰它，
          // 断线期间那条「已追上」没收到的页面，一直挂着旧的「语音识别：延迟 N 秒」到这一场停止。放在 setStatus
          // 之后：renderHealth 只在这一场还在进行时才揭开它
          healthBar.classList.add("hidden");
          syncHealthCond();
          if (msg.config.health) renderHealth(msg.config.health);
          else details.forget("health");
          if (msg.config.target_lang) showTargetLang(msg.config.target_lang);
          if (msg.config.source_lang && !sourceTouched) selectSourceLang(msg.config.source_lang);
          if (msg.config.glossary_migration) {
            handleMigration({ stage: "available",
                              count: msg.config.glossary_migration.count });
          }
          var check = msg.config.update_check;
          updateCheckNote = check && check.note ? String(check.note) : "";
          updateCheckDetail = check && check.detail ? String(check.detail) : "";
          if (msg.config.version) {
            currentVersion = msg.config.version;
            if (!footerNote) restoreVersion();   // 正在显示的提示不因重连被抹掉，到点后带上版本号
          }
          // 重连/刷新时回放的提示从来不是「新」提示：不许再改标题打扰直播中的中控
          if (msg.config.update) showUpdate(Object.assign({}, msg.config.update, { quiet: true }));
          else {
            updateOffered = false;
            resetUpdateBtn();
            syncNoticeBars();
          }
          // 界面语言：闸关着时 config 里没有这几个键，行保持隐藏、不比对、不重载
          renderLang(msg.config);
          reloadForLang(msg.config);
          renderTranscripts(msg.config.transcripts);
          renderRecapSummary(msg.config.recap_summary);
          recheckGoods();
          summaryHeard(msg.config.recap_summary, true);   // 播完的小结卡片：断开期间推来的摘要在这里补上（重连前要过的回包可能丢了，再要一次）
        }
        } finally {
          if (!helloStatusDone && msg.config && msg.config.status) setStatus(msg.config.status);
        }
        break;
      case "update_available":
        showUpdate(msg);
        break;
      case "updating":
        updateBtn.disabled = true;
        updateBtn.textContent = L("更新中", "Updating…");
        updateRunning = true;
        syncNoticeBars();       // 直播中收起着的条，更新一开始就要露出来
        break;
      // 这次没更新成（原因另有提示/状态说明）：按钮恢复，可以再试
      case "update_aborted":
        resetUpdateBtn();
        syncNoticeBars();       // 直播中没更新成：监听没断，条跟着收起
        break;
      case "status":
        // connecting/live/error 任一状态到达即视为服务器已接管「开始」指令
        if (pendingStart && (msg.state === "connecting" || msg.state === "live"
                             || msg.state === "error")) {
          pendingStart = null;
          if (startWatchdog) clearTimeout(startWatchdog);
        }
        // homeActive === false：明确知道刚才是待机（null 是页面刚加载还不知道，offline 不改它）
        if (homeActive === false && (msg.state === "connecting" || msg.state === "live")) guardNewSession();
        setStatus(msg);
        break;
      // 一次性提示（如手动检查更新的结果）：只改版本号处的文案，
      // 不碰状态机——直播中收到它不该影响「停止」按钮等 UI
      case "notice":
        if (msg.text) queueNotice(msg.text);      // 排队、按字数停 10–12 秒（专家审查 U2，见 queueNotice）
        // 字幕记录行的按钮（导出、打开文件夹）：同一句话也写在按钮下面，页脚常常不在视野里
        if (msg.text && msg.where === "transcripts") showTranscriptStatus(msg.text, msg.tone);
        // 「打开闪购助手」没打开、内置拉起的进度和结果：写在闪购浮层里，点的人正看着那儿
        // 第一行是主行，换行以后是详情；tone 是圆点的颜色（同 web/detail.js，没有这个键就不画圆点）
        if (msg.text && msg.where === "flash") {
          var said = String(msg.text).split("\n");
          showFlashNote({ text: said[0], tone: msg.tone, detail: said.slice(1) });
        }
        break;
      // 点「重译」没有开始或没成功：话显示在被点的那条字幕旁边（不是页脚那一行）
      case "retranslate_note":
        showRedoNote(msg.id, msg.text, msg.tone);
        break;
      case "config":
        // 另一个窗口调了字幕字号（或本页松手后服务端的回执）：本页没动过滑块就跟上
        if (msg.caption_size != null) adoptCaptionSize(msg.caption_size);
        if (msg.target_lang) showTargetLang(msg.target_lang);
        if (msg.source_lang && !sourceTouched) selectSourceLang(msg.source_lang);
        // 同一条 config 广播里 room_url 和 brands 一起到达时，room_url 要先填
        // 进输入框——换了主播的第二个页面靠它才能刷新出正确的默认品牌，
        // 顺序反了就会用上一个主播的房间算出错的默认值（踩过的坑，同 hello 分支）。
        // brand_options 同理要先于 brands：refresh_brands 的回执也走这条分支，
        // 选项要先建好，applyDefaultBrand() 才有值可选
        if (msg.room_url) {
          fillRoomInput(msg.room_url);
          // 换主播（专家审查 F5）：这条 config 是停完上一位之后才到的，新一场的第一条 status 还要再等开场
          // 那几步。胶囊和「正在连接 @…」的主播名都取自输入框，以前要等那条 status 才改过来，这几秒里
          // 胶囊写着「连接中 · @上一位」，横幅却已经是「正在切换至 @新的…」。现在输入框一换就按最近
          // 一条 status 的状态重画这两处；横幅的字是服务端写的，不动
          if (isListening(statusState)) {
            paintStatusText(statusState);
            syncConnectHint(statusState);
          }
        }
        if (msg.brand_options) renderBrandOptions(msg.brand_options);
        if (msg.brands) { brandsMap = msg.brands; applyDefaultBrand(); }
        // start_stream 开播时、真正停止后都会广播这个字段（后者是显式 null）；
        // 用 "in" 而不是真值判断，是因为 set_target 等别的 config 广播不带这个
        // 键，不该被当成「清空品牌」处理
        if ("active_brand" in msg) setActiveBrand(msg.active_brand);
        // 开播时间：这一场第一次到直播中时后端推一次，开新的一场、换主播时推 null
        if ("session_started_at" in msg) setSessionStartedAt(msg.session_started_at);
        if (msg.alerts_session) setAlertSession(msg.alerts_session);
        if ("flash_remind_enabled" in msg) setFlashRemind(!!msg.flash_remind_enabled);
        // 弹幕留意：开场时事件表清空、名单换成这个主播的，状态变化时只带 guard_state。不带这些键的广播不动它
        if ("guard_state" in msg || "guard_events" in msg || "guard_marked" in msg) applyGuardConfig(msg, false);
        if ("update_check" in msg) renderUpdateCheck(msg.update_check);
        // 在「记录与系统」里换了界面语言（app/pipeline.py _set_ui_lang 广播语言那几个键）：刷新这一行，
        // 本页语言和新的不一样就重载。别的 config 广播（set_target 等）不带这些键，不动这一行
        if ("ui_lang_available" in msg) {
          renderLang(msg);
          reloadForLang(msg);
        }
        // 新的一场开始时后端推一次已经存了几场（字幕记录行的摘要）
        if ("transcripts" in msg) renderTranscripts(msg.transcripts);
        // 每一场收尾后后端重算一次最近一场的摘要（每场回顾行的小字）
        if ("recap_summary" in msg) {
          renderRecapSummary(msg.recap_summary);
          summaryHeard(msg.recap_summary, false);   // 播完的小结卡片等的就是这一条（不轮询）
        }
        // 浮窗开了 / 关了（含监听结束时服务端替我们关掉）：按钮跟着变
        if ("float_window" in msg) applyFloatConfig(msg.float_window);
        break;
      case "glossary_migration":
        handleMigration(msg);
        break;
      case "caption":
        if (msg.demo === true) summaryDemo();   // 演示的字幕都带 demo: true：这一场不出小结卡片
        renderCaption(msg);
        break;
      case "caption_update":
        updateCaption(msg);
        break;
      case "session_break":
        // 新的一场开始：上一场的识别延迟提示作废（专家审查 F3）。换主播走 quiet 停止、不发 idle，新一场的
        // 统计循环又从 ok 数起、等级不变就不广播，不在这里收起，它会一直挂到下一次等级变化。
        // 回放里的分隔线是历史，不碰：此刻的状态由 hello 的 config.health 定
        if (!msg.replay) {
          healthBar.classList.add("hidden");
          details.forget("health");
          syncHealthCond();
          sessionLiveSeen = false;      // 换主播：新的一场，总灯的「断流重连」从头算
          if (stopConfirm) stopConfirm.reset();   // 停止的武装是对上一场的，作废
          markAlertConditionsPrevious();          // 状态行里上一场的报警：留着、标「上一场」
          summaryOnBreak(msg);                    // 小结卡片：换主播是新的一场，换之前那段的摘要作废
        }
        renderSessionBreak(msg);
        break;
      // 服务端清掉了一类缓存（这一页或别的本机页面点了「清空」）：这一页也跟着清。
      // 这一页自己点的那次会收到回声，再清一遍是空操作
      case "history_cleared":
        if (msg.kind === "captions") clearCaptionsView();
        else if (msg.kind === "comments") clearCommentsView();
        break;
      case "alert_update":
        updateAlert(msg);
        break;
      case "alert":
        renderAlert(msg);
        break;
      case "comment":
        renderComment(msg);
        break;
      case "comment_update":
        updateComment(msg);
        break;
      // 点弹幕的「重译」：进行中 / 成了 / 没成的状态，和显示在那条弹幕下面的说明
      case "comment_redo":
        receiveCommentRedo(msg);
        break;
      // 弹幕留意：复核结果 / 刷屏升级后补的标注、聚合后的事件、关注名单的增删（都只发本机页面）
      case "comment_guard":
        updateCommentGuard(msg);
        break;
      case "guard_event":
        receiveGuardEvent(msg);
        break;
      case "guard_mark":
        receiveGuardMark(msg);
        break;
      case "comment_source":
        if (msg.backend) {
          backendState = msg.backend;
          backendDetail = msg.detail || "";
          backendTone = msg.tone == null ? null : msg.tone;
        }
        refreshCommentPanel();
        break;
      // stats（每 10 秒一次的延迟统计）页面不再显示：2026-10-15 用户嫌底部那行数字是噪音，删掉了。
      // 积压期间的落后和丢段由 health 提示条说（积压 ≥10 秒才出现，追上就收起）；识别连续出错
      // ASR_FAILURES_BEFORE_RECOVERY 次走 incident。单次识别出错、识别超时次数、积压追上之后的
      // 丢段总数，界面上不再有痕迹，只在审计（asr_failed / asr_overrun / audio_dropped 三种记录）和终端里
      case "incident":
        renderIncident(msg);
        break;
      // stats 本身不画（见上面）；只取跨轮覆盖率的数字，偏低时在底部大字幕元信息行挂一个角标
      case "stats":
        paintLiveCoverage(msg);
        break;
      case "health":
        renderHealth(msg);
        break;
      case "watchlist":
        renderWatchlist(msg);
        break;
      // 违禁词警示开关的状态广播：会话开始时发一次，中途改变时再发一次
      case "alert_mode":
        setAlertsEnabled(!!msg.on);
        break;
      case "recent_rooms":
        renderRecentRooms(msg.entries);
        break;
      case "disk":
        renderDisk(msg);
        break;
      case "engine":
        renderEngine(msg);
        break;
      case "selfcheck":
        renderSelfcheck(msg);
        break;
      case "viewer":
        renderShare(msg);
        break;
      // 点开「每场回顾」或翻到某一场的回包（只在页面要过才有；asked 对不上的是迟到的旧回包）
      case "recap":
        applySummaryRecap(msg);   // 小结卡片要的（asked 是它自己的 id）；每场回顾那一行照旧只认自己的 wantedRecapId
        applyRecap(msg);
        break;
      // 「每场回顾」里的商品清单：现在能不能整理、进度、整理好的清单（asked 是哪一场，不是正画着的那一场就丢）
      case "goods":
        applyGoods(msg);
        break;
      // 闪购助手的状态变了（形状同 hello 的 config.flash_sale）
      case "flash_sale":
        applyFlashConfig(msg);
        break;
      // 开始、停止、继续的结果（只有代码，句子在 flash.js）：写进闪购浮层里那一句
      case "flash_control_result":
        applyFlashResult(msg);
        break;
    }
  }

  // ---- 渲染 ----
  // 连接中 / 直播中：有一位「正在听的主播」
  function isListening(state) {
    return state === "connecting" || state === "live";
  }

  // 连接中/直播中额外带上正在听谁：「连接中 · @A」「直播中 · @A」。主播名和
  // 顶栏「换主播」面板认的是同一个来源（config.room_url，经 streamerFromInput
  // 提取），取不到（房间链接还没回填、或本来就是纯直连地址没有主播身份）就
  // 不带这半句。连接中也要带：点错了要等连上才看得出来，而失败的连接中位
  // 要等约 28 秒，这段时间里主播名是唯一能核对「点没点对」的线索（pm.md #5）。
  // 单独成函数：换主播时 config 先于新一场的 status 到，只重画这几个字（F5）
  // 字幕区标题行第二行写同一个主播名（完整的，等宽）：状态条上放不下时那里是省略号，完整的在它的 title 和这里
  var stageHandle = document.getElementById("stage-handle");
  // 已播时长（设计 R1 第 7 条，今天没有）：状态词后面「 · 01:12:45」，等宽数字（style.css .elapsed）。一个节点，
  // paintStatusText 每次把它接回状态词后面；paintElapsed 每秒只改它的字（不量任何东西）。没有字时整个页面上的字和以前逐字相同
  var elapsedEl = document.createElement("span");
  elapsedEl.className = "elapsed hidden";
  // 主播账号前面的分隔：永远只是一个空格（flex 里不渲染，空隙靠主播名的左边距，style.css .status-text [translate="no"]）。
  // 「·」只放在状态词和已播时长之间（「直播中 · 01:12:45 @账号」）；连接中、重新连接中没有时长，状态词和主播名之间只留空隙（设计 12-17 第 14 条）
  var handleSep = document.createTextNode(" ");
  // 断线（和本机后台断开，state=offline）时留着最后听的那个主播名（设计第 2 条）：只在听着时记，停了、回首页（别的非听的状态）照旧清
  var keptStreamer = "";
  function paintStatusText(state) {
    var label = STATUS_TEXT[state] || state;
    var liveStreamer = isListening(state) ? streamerFromInput(roomInput.value) : "";
    if (isListening(state)) keptStreamer = liveStreamer;
    else if (state !== "offline") keptStreamer = "";
    else liveStreamer = keptStreamer;
    statusText.textContent = label;
    if (elapsedEl) statusText.appendChild(elapsedEl);
    if (liveStreamer) statusText.appendChild(handleSep);
    if (liveStreamer) {
      var name = nameSpan("@" + liveStreamer);   // 主播名
      name.title = "@" + liveStreamer;
      statusText.appendChild(name);
    }
    if (stageHandle) {
      stageHandle.textContent = "";
      if (liveStreamer) stageHandle.appendChild(nameSpan("@" + liveStreamer));   // 主播名
      stageHandle.classList.toggle("hidden", !liveStreamer);
    }
  }

  function setStatus(msg) {
    var state = msg.state || "idle";
    statusState = state;
    // 断线两段的类和按钮的锁：一进来就按新状态切一次（后面哪一步出错，连回来也不会一直灰着），末尾再切一次
    // （中间有自己规矩的按钮重画过，锁着时要再压回去）
    syncOfflinePhase(state);
    if (state === "live") sessionLiveSeen = true;
    // 小结卡片另记一份「这一场播上过」：hello 会把 sessionLiveSeen 清掉（听后端的开播时间），断开期间停了的那一场回首页时还要认得
    if (state === "live" && sumTrack && !sumTrack.home) sumTrack.live = true;
    // 只记最近一条的：下载完、开始识别后的那条 status 不带它，卡片就回到「正在连接」/ 收起
    statusProgress = msg.progress && typeof msg.progress === "object" ? msg.progress : null;
    statusDot.className = "dot " + state;
    if (statusPill) {
      statusPill.dataset.state = state;
      // 「连接中」按这一场播上过没有分颜色（今天一律黄）：第一次连是中性（空心灯、白字），播到一半重连是黄（style.css .relive）
      statusPill.classList.toggle("relive", state === "connecting" && sessionWentLive());
    }
    paintStatusText(state);

    // 更新失败/被拒绝后恢复「更新」按钮，允许再试
    if (state === "error" || state === "idle") resetUpdateBtn();

    // offline（本地连接断线重连中）不代表直播本身发生了变化：布局（开始面板/
    // 停止按钮/弹幕面板/大字幕的显示状态）原样不动，viewTransition 对这个状态
    // 直接把 active 原样传回来，下面几行也就什么都不会改——只有状态点和状态
    // 文字（上面已经写完）该刷新。重连后 hello 带回真实状态会再算一次。
    // 小结卡片只跟本页看着从首页开起来的那一场：页面刚加载（homeActive 是 null）就在连接中、直播中的不算（刷新后不补出）
    var fromHome = homeActive === false;
    var transition = viewTransition(homeActive, state);
    homeActive = transition.active;
    var active = transition.active;
    startPanel.classList.toggle("hidden", active);
    // 首页（开始面板可见）用分组灰底，直播中回到白底读字幕（style.css body.home）
    document.body.classList.toggle("home", !active);
    stopBtn.classList.toggle("hidden", !active);
    // 换主播按钮和停止按钮同一处切换：只在直播中/连接中有意义，待机/已结束/
    // 出错/离线时没有「正在监听的主播」可换
    if (switchBtn) switchBtn.classList.toggle("hidden", !active);
    // 程序未连接期间「打开闪购助手」和开始、停止、继续点了也发不出去：先禁用，重连后的 hello 再带回真实状态
    if (flashOpenBtn) flashOpenBtn.disabled = state === "offline";
    if (flashOpenIcon) flashOpenIcon.disabled = state === "offline";
    if (flashOpenHome) flashOpenHome.disabled = state === "offline";
    paintFlashControls();
    startBtn.disabled = state === "connecting" || state === "offline";   // 断开时首页的「开始」也点不了（今天只看连接中）
    syncAsrFetchBtn();      // 自检「语音识别」一行的「下载」：连接中、直播中置灰
    streamActive = active;
    updateFloatBtn();       // 浮窗按钮跟换主播同一条显示规则
    updateAlertModeTag();   // 报警小格和那一格只在连接中/直播中露出，别的状态下退回隐藏
    updateActiveBrandTag(); // 本场品牌标签同一个显示条件，见该函数注释
    syncFlashShown();       // 闪购那一格：直播中按它自己的开合，首页按闪购卡片选中没有
    syncHomeSheet();        // 首页报警整列面板和报警小格的 aria-expanded（首页看整列面板，直播中看那一格）
    syncCaptionDependentUi(); // 「上一场字幕」标题只在首页才显示，随 streamActive 变化
    syncConnectHint(state);
    refreshCommentPanel();
    syncGuardLive();    // 顶部条 / 抽屉 / 状态胶囊只在直播中出现
    // 「停止」之后桌面页面留残留（大字幕压住开始面板、回到最新按钮悬空、
    // 上一场弹幕还挂着）：这两步把「直播中才有意义」的 UI 收掉/摆好，
    // 只在活跃↔非活跃真正切换的那一刻各触发一次
    if (transition.enterHome) enterHomeLayout();
    if (transition.exitHome) {
      summaryLeaveHome(fromHome);   // 再开一场：收起上一场的小结卡片，开始跟这一场
      exitHomeLayout();
    }

    // 附带的命令：程序自己已经帮不上忙时，至少让用户有一条能照做的路
    // （横幅有字时收在它的详情最后，见 drawStatusBanner）
    if (fixCmd) {
      if (msg.command) fixCmdText.textContent = msg.command;
      fixCmd.classList.toggle("hidden", !msg.command);
    }

    var detail = String(msg.detail || "");
    statusDetail = detail;
    // detail 为空只收起横幅，不改写里面的字（tests/notice-trim.test.mjs 钉着）
    if (detail) {
      renderStatusBanner(detail, msg.paths, !!msg.command);
      // 状态行里这一条的级别（今天：出错是出问题，别的都是普通）。现在多两种：断开超过 20 秒那句是出问题（红，总灯跟着红）；
      // 播上过以后又回到连接中（断流重连）那句是要留意（黄灯）
      // 带 tone 的（后端 app/server.py status，或页面自己发的断线提示）听它的：灯和排在第几条用同一个显示颜色，总灯只看有没有红。ok 是普通的
      // 一条、灯画绿（paintBannerTone）。同色里照原来的级别排（data.was）：主播未在直播画黄，状态仍是出错，排在别的黄提示前面
      bannerWas = statusBannerLevel(state);
      var bannerLevel = msg.tone === "ok" ? "info" : msg.tone || bannerWas;
      statusBanner.classList.toggle("info", bannerLevel === "info");
      statusBanner.classList.toggle("attn", bannerLevel === "attn");
      paintBannerTone(msg.tone);
    } else details.forget("status");   // 横幅收起了：下次挂出来是收着的。只是让给持续提示的不忘
    bannerCoveredBy = detail ? incidentSaying(detail) : null;
    statusBanner.classList.toggle("hidden", !detail || !!bannerCoveredBy);
    syncStatusCond();
    paintMasterLamp();
    paintFrameCorner();
    paintElapsed();
    syncOfflinePhase(state);
    // 停止的武装：回首页、断线时作废（换主播在 session_break 里）
    if ((state === "offline" || !active) && stopConfirm) stopConfirm.reset();
  }

  // 只在「直播中」显示；连接中（含断流重连）、断开时藏起来。开播时间是后端给的（config.session_started_at，这一场第一次到
  // 直播中时记下）；没有、算出来是负数或超过 48 小时就不显示。两位小时 HH:MM:SS（48 小时封顶，不会有三位）
  var ELAPSED_MAX_SEC = 48 * 3600;
  function elapsedText() {
    if (statusState !== "live" || sessionStartedAt == null) return "";
    var sec = Math.floor(Date.now() / 1000 - Number(sessionStartedAt));
    if (!isFinite(sec) || sec < 0 || sec > ELAPSED_MAX_SEC) return "";
    return pad(Math.floor(sec / 3600)) + ":" + pad(Math.floor(sec / 60) % 60) + ":" + pad(sec % 60);
  }
  // 分隔的「 · 」和状态词同一种字体，只有数字等宽（.elapsed-time）。显示着时每秒只改数字那一小段的字
  var elapsedTime = null;
  function paintElapsed() {
    if (!elapsedEl) return;
    var text = elapsedText();
    // 空格在 flex 容器里不渲染：已播时长和主播名之间的空隙靠主播名的左边距（style.css .status-text.has-elapsed），不靠空格
    if (statusText && statusText.classList) statusText.classList.toggle("has-elapsed", !!text);
    if (!text) {
      if (elapsedTime) elapsedEl.textContent = "";
      elapsedTime = null;
      elapsedEl.classList.add("hidden");
      return;
    }
    if (!elapsedTime) {
      elapsedEl.textContent = " · ";
      elapsedTime = document.createElement("span");
      elapsedTime.className = "elapsed-time";
      elapsedEl.appendChild(elapsedTime);
    }
    if (elapsedTime.textContent !== text) elapsedTime.textContent = text;
    elapsedEl.classList.remove("hidden");
  }
  // 只重画已播时长。连接中的颜色、总灯、取景框右角不在这里重画：config 和 status 两条消息之间（这一场第一次到直播中时
  // 后端先发 config、再发 live）会把第一次连接中画成黄的、闪一下；它们跟着紧接着的那条 status 一起画（复查第 1 轮该改 4）
  function setSessionStartedAt(value) {
    var n = Number(value);
    sessionStartedAt = value != null && isFinite(n) && n > 0 ? n : null;
    paintElapsed();
  }
  setInterval(paintElapsed, 1000);

  // 横幅自己那颗灯：ok 绿 / info 灰 / attn 黄 / fail 红，不给就按级别画（style.css .status-banner.tone-*）
  function paintBannerTone(tone) {
    ["ok", "info", "attn", "fail"].forEach(function (t) { statusBanner.classList.toggle("tone-" + t, tone === t); });
  }

  function statusBannerLevel(state) {
    if (state === "error") return "fail";
    if (state === "offline" && offlineGone()) return "fail";
    if (state === "connecting" && sessionWentLive()) return "attn";
    return "info";
  }

  // ---- 程序未连接的两段（今天 → 现在） ----
  // 今天：状态胶囊写「重新连接中」，20 秒后横幅换成「LiveCueDesk：未连接」；按钮只有闪购那几颗置灰。
  // 现在（设计 R1 第 12 条，用同一条 20 秒的线 offlineGone）：
  //   第一段 body.reconnecting（断开起前 20 秒）：状态词和灯黄，各处的数变淡（style.css，换色不用透明度），会发指令的按钮置灰；
  //   第二段 body.offline（超过 20 秒）：横幅那句是出问题的一条（statusBannerLevel，总灯跟着红），各模块的灯变「不知道」
  //   （虚线圈），数写「—」（只是样式：元素里的字、title、aria-label 照旧），按钮照旧置灰。
  // 连回来（hello 里的 setStatus 带回真实状态）：两个类都去掉，按钮按各自的规矩重画——样式全在这两个类上，去掉就干净
  function syncOfflinePhase(state) {
    var lost = state === "offline";
    document.body.classList.toggle("reconnecting", lost && !offlineGone());
    document.body.classList.toggle("offline", lost && offlineGone());
    syncCommandLock();
  }

  // 断开期间点了也发不出去的按钮：从断开第一秒起置灰（disabled），连回来恢复。闪购的开始、停止、继续、「打开闪购助手」、首页的
  // 「开始」、自检的「下载」今天就按断线置灰（各自的函数里看 statusState），不在这张表里。清空字幕、弹幕、报警只清本页，
  // 不算。表里的按钮：断开时还能点的就置灰、记一个 data-cmd-lock；连回来只把自己置灰的那几颗放开，有自己规矩的再按自己的规矩画一遍
  var COMMAND_LOCK = [
    ["stop-btn"], ["switch-btn"], ["switch-confirm", function () { renderSwitchButton(); }],
    ["float-btn", function () { updateFloatBtn(); }],
    ["update-btn"], ["migrate-btn"],
    ["share-toggle"], ["share-rotate"], ["share-close"],
    ["guard-bar-seen"], ["target-hint-switch"],
    ["recent-clear"], ["transcript-export"], ["transcript-dir-btn"], ["brands-dir-btn"],
    ["guard-key-save"], ["guard-clear-auto"], ["guard-dir-btn"],
    // 终查后加的一批：点了会发指令、发不出去就静默丢掉（或只在连回来时补发）的。字号滑块、字幕译成、界面语言（设置下拉、
    // 「中文 / English」两段、字幕译成下面那条提示里的切换）、翻译引擎的选择和保存、弹幕留意的开关和模式、停止时提醒、品牌下拉
    // （点开时会发刷新）、打开 brands 文件夹；有自己置灰规矩的（留意的开关、本场重新启用两颗、磁盘删除）放开时按各自的规矩重画
    ["font-size"], ["target-lang"], ["lang-quick-zh"], ["lang-quick-en"], ["ui-lang-select"],
    ["engine-select"], ["engine-save"], ["brand-select"], ["brand-hint-open"],
    ["guard-toggle", function () { syncGuardSettings(); }], ["guard-backend"], ["guard-weak"], ["flash-remind-toggle"],
    ["guard-reenable", function () { drawGuardDrawer(); }], ["guard-reenable-cap", function () { drawGuardCapsule(); }],
    ["disk-delete", function () { if (diskItems) syncDiskButton(); }],
    ["goods-make", function () { paintGoodsButton(); }],      // 能不能点看这一场的状态（正在整理、正在直播时不能点）
  ];
  // 动态画出来的那几类（没有 id，每次重画都是新元素）：每条字幕的「重译」、弹幕的「重译」和星标、留意里每条的加入关注名单 / 忽略 / 重译、
  // 关注名单里的「移出」、持续提示的 × 和「重新检查」/ 完全磁盘访问那几颗、自检行里同样两种、最近直播间的小块。
  // 画完（或断开时）对它们所在的容器扫一遍：断开时还能点的置灰并打记号，连回来只放开自己置灰的
  var COMMAND_LOCK_SEL = ".redo, .cmt-redo, .guard-mark-btn, .gev-mark, .gev-dismiss, .gev-redo, .gmk-un, "
    + ".incident-close, .incident-recheck, .incident-fda, .sc-recheck, .sc-fda, .recent-chip";
  function commandLockRoots() {
    return [historyEl, commentList, guardEventsEl, guardMarkedEl, incidentBar, scList, recentList];
  }
  function commandsLocked() { return statusState === "offline"; }
  // 刚画出来的一块里（卡片、一条弹幕、整个容器），断开着就把这几类置灰
  function lockCommandsIn(root) {
    if (!root || !root.querySelectorAll || !commandsLocked()) return;
    var list = root.querySelectorAll(COMMAND_LOCK_SEL);
    for (var i = 0; i < list.length; i++) {
      if (!list[i].disabled) {
        list[i].disabled = true;
        list[i].dataset.cmdLock = "1";
      }
    }
  }
  function syncCommandLock() {
    var locked = commandsLocked();
    (COMMAND_LOCK || []).forEach(function (entry) {
      var el = document.getElementById(entry[0]);
      if (!el) return;
      if (locked) {
        if (!el.disabled) {
          el.disabled = true;
          el.dataset.cmdLock = "1";
        }
      } else {
        if (el.dataset.cmdLock === "1") {
          delete el.dataset.cmdLock;
          el.disabled = false;
        }
        // 有自己规矩的（换主播确认、浮窗）放开时不管有没有记号都按自己的规矩再画一遍：断着时本来就灰（没打记号），
        // 断着时又在换主播框里敲了人，连回来不重画的话「确认」会一直灰着（复查第 1 轮该改 1）
        // 回调抛了也不能让后面的按钮留在灰着的状态：每个各自兜住
        if (entry[1]) { try { entry[1](); } catch (e) { /* 照旧往下放开别的 */ } }
      }
    });
    commandLockRoots().forEach(function (root) {
      if (!root || !root.querySelectorAll) return;
      if (locked) {
        lockCommandsIn(root);
      } else {
        var held = root.querySelectorAll('[data-cmd-lock="1"]');
        for (var i = 0; i < held.length; i++) {
          delete held[i].dataset.cmdLock;
          held[i].disabled = false;
        }
      }
    });
    if (!locked) syncAllCommentRedo();       // 弹幕的「重译」自己按状态置灰（看引擎和是否在翻），放开后按各自的规矩再算一遍
    // 手机同看面板里选地址的那几颗（动态的，没有 id）：跟着锁置灰、放开
    if (shareIpList) shareIpList.querySelectorAll(".share-ip-btn").forEach(function (b) { b.disabled = locked; });
  }

  // 标志上的总灯（只是显示规则，读现有的状态和状态行）：状态行里有出问题的一条时红（首页也红）；直播中绿；
  // 这一场已经到过直播中、又回到连接中（断流重连）、或和本机后台断开的前 20 秒（设计第 3 条）时黄；断开超过 20 秒走状态行的红；别的（待机、第一次连接中、已结束……）空心
  var stripMark = document.getElementById("strip-mark");
  var sessionLiveSeen = false;     // 这一场到过「直播中」：回首页、开新的一场、换主播（session_break）时清掉
  var sessionStartedAt = null;     // 后端 config.session_started_at（秒）：这一场第一次到「直播中」的墙上时间，换主播、停了是 null
  // 「这一场播上过没有」——只写这一处：停止要不要点两下（stopConfirm）、「连接中」画中性还是黄（状态词和灯、总灯、状态行、
  // 取景框右角）都问它。页面上看到过「直播中」，或者后端说这一场有开播时间（断流重连途中刷新了页面、看不出到过直播中时靠它）
  function sessionWentLive() { return sessionLiveSeen || sessionStartedAt != null; }
  function paintMasterLamp() {
    if (!stripMark) return;
    var tone = conds.worst() === "fail" ? "fail"
      : statusState === "live" ? "on"
      : (statusState === "connecting" || (statusState === "offline" && !offlineGone())) && sessionWentLive() ? "warn" : "idle";
    stripMark.setAttribute("class", "mark " + tone);
  }

  // 当前字幕取景框的右角：直播中时照识别延迟消息写（health 的 level 和 backlog_sec）——落后黄灯「延迟 N 秒」、
  // 降级红灯「延迟 N 秒」（没有积压的红灯是识别连续出错，写「识别出错」）；没收到过或已追上是绿灯「无延迟」（整个画面唯一的绿字），这时四个角也是绿的。
  // 连接中、首页不写。判断只看识别延迟那一条此刻露没露、是哪一级（renderHealth 和收起它的几处），不另造
  var frameCorner = document.getElementById("live-frame-corner");
  var frameCornerText = document.getElementById("live-frame-corner-text");
  function paintFrameCorner() {
    if (!frameCorner) return;
    // 播上过以后断流重连：右角黄灯写「连接中」（今天这时不写）。第一次连接中照旧不写
    var relive = statusState === "connecting" && sessionWentLive();
    var show = statusState === "live" || relive;
    var behind = !healthBar.classList.contains("hidden");
    var tone = !show ? "" : relive ? "warn" : !behind ? "on" : healthBar.classList.contains("degraded") ? "fail" : "warn";
    frameCorner.classList.toggle("hidden", !show);
    frameCorner.classList.toggle("on", tone === "on");
    frameCorner.classList.toggle("warn", tone === "warn");
    frameCorner.classList.toggle("fail", tone === "fail");
    var text = !show ? "" : relive ? STATUS_TEXT.connecting : tone === "on" ? L("无延迟", "On time")
      : tone === "fail" && !healthBehindSec ? L("识别出错", "Recognition error")
      : LN(healthBehindSec, "延迟 " + healthBehindSec + " 秒", healthBehindSec + " sec behind", healthBehindSec + " sec behind");
    if (frameCornerText && frameCornerText.textContent !== text) frameCornerText.textContent = text;
    if (liveFrame) liveFrame.classList.toggle("healthy", tone === "on");
  }

  // 取景框抬头左边：大字幕上这一句的「时间 · 语言」（这一句自己带的 ts、src_lang，写字，不量任何东西）
  var frameTag = document.getElementById("live-frame-tag");
  function paintFrameTag(msg) {
    if (!frameTag) return;
    var text = "";
    if (msg) {
      var ts = new Date((msg.ts || Date.now() / 1000) * 1000);
      text = pad(ts.getHours()) + ":" + pad(ts.getMinutes()) + ":" + pad(ts.getSeconds());
      if (msg.src_lang) text += " · " + msg.src_lang;
    }
    if (frameTag.textContent !== text) frameTag.textContent = text;
  }

  // 状态行里的「状态横幅」那一条：出错的（没有 .info）是出问题的一条，.info 是普通的一条。横幅的显示照旧由上面
  // 几段代码切 .hidden，这里照着登记。可复制命令在横幅的详情里；还没画进去（那条状态没有字）时自己算一条
  var bannerWas = "fail";      // 横幅这一条照状态定的级别；显示颜色（tone）和它不一样时，同色里照它排（web/conditions.js）
  function syncStatusCond() {
    var banner = !statusBanner.classList.contains("hidden");
    var cmd = !!fixCmd && !fixCmd.classList.contains("hidden") && !fixCmd.classList.contains("banner-path");
    var level = !banner ? "fail" : statusBanner.classList.contains("attn") ? "attn"
      : statusBanner.classList.contains("info") ? "info" : "fail";
    conds.toggle("status", banner || cmd, level, banner ? { node: statusBanner, was: bannerWas } : { node: fixCmd });
  }

  // ---- 状态横幅（专家审查 U10、I8、U6） ----
  // detail 按 \n 分成几行画，每行一个块：
  //   * status 带 paths（「完全磁盘访问权限」那一步要加的解释器路径，app/pipeline.py _fda_paths）时，每条路径
  //     画成一行可复制的代码行，样式和复制的做法同 #fix-command。哪些是路径只看 paths 这个结构化字段，不从文字里
  //     认（「以 / 开头、不含空格」认不准：conda、用户目录下的路径可能带空格）。文字里正好是某条路径的那一行
  //     （pathOfLine）换成代码行，同一个路径不出现两遍；文字里没有的路径接在最后。没有 paths 就全是文字；
  //   * 提示类文字的约定：第一行（BANNER_FOLD_LINES）是主行，一直露着；换行以后都是详情，收在行尾的「详情」后面
  //     （web/detail.js）。状态横幅、持续提示、页脚、手机同看（app/viewer.py main_line）都照这个约定。解析失败时那句
  //     「接口不给流地址」的说明（第八条）就是第一行——app/browser_login.py browser_only_advice 带多行步骤时
  //     另起一行接在它后面。只有一行的没有按钮。
  // 和某条正在显示的持续提示一字不差时（断网时 app/pipeline.py _wait_for_network 把同一句既挂持续提示、又发
  // status），横幅收起、状态胶囊照常；那条持续提示撤掉后横幅再露出来（U6）。
  var BANNER_FOLD_LINES = 1;
  function foldLines(text) {
    return String(text).split("\n").map(function (s) { return s.trim(); }).filter(function (s) { return s; });
  }
  function mainLine(text) {
    return text.indexOf("\n") < 0 ? text : (foldLines(text)[0] || "");
  }
  var statusDetail = "";         // 当前这条 status 的 detail（空串 = 横幅收着）
  var bannerCoveredBy = null;    // 和横幅说同一句话的那条持续提示的 id
  // 横幅里现在画着的是不是 status 的字。横幅是共用的：「连续多条字幕翻译失败」那句（trackTranslateHealth）
  // 整段换掉里面的字，翻译恢复后横幅收起、字却留着。syncBannerCover 只在这里为真时才放出横幅，否则持续提示
  // 一变（哪怕撤的是一条不存在的 id），就会把那句已经过时的翻译失败重新露出来
  var bannerHoldsStatus = false;

  function renderStatusBanner(detail, paths, command) {
    details.keepFocus(function () { drawStatusBanner(detail, paths, command); });
  }

  // command：这条状态带可复制的命令（#fix-command），画在详情最后一行
  function drawStatusBanner(detail, paths, command) {
    bannerHoldsStatus = true;
    var pathList = (Array.isArray(paths) ? paths : []).map(String).filter(function (p) { return p; });
    var lines = foldLines(detail);
    var drawn = {};
    var head = null;
    var rest = document.createElement("div");
    rest.className = "banner-rest";
    statusBanner.textContent = "";
    lines.forEach(function (line, i) {
      var el;
      var path = pathOfLine(line, pathList);
      if (path !== null && !drawn[path]) {
        drawn[path] = true;
        el = bannerPathRow(path);
      } else {
        el = document.createElement("div");
        el.className = "banner-line";
        el.textContent = line;
        if (i === 0) {
          boldTitle(el);   // 状态行里这一条的标题：第一行冒号前那段（或第一句）
          head = el;
        }
      }
      (i < BANNER_FOLD_LINES ? statusBanner : rest).appendChild(el);
    });
    pathList.forEach(function (path) {
      if (drawn[path]) return;
      drawn[path] = true;
      rest.appendChild(bannerPathRow(path));
    });
    if (command && fixCmd) {
      fixCmd.classList.add("banner-path");
      rest.appendChild(fixCmd);
    }
    if (!rest.firstChild) {
      details.forget("status");
      return;
    }
    // 按钮接在主行的字后面。主行换了一件事才收起；只是数字变了（第几次、几分钟）、同一句重发，展开的照旧展开着
    (head || statusBanner).appendChild(details.attach({
      key: "status", name: lines[0], word: L("详情", "Details"), body: rest, cls: "banner-more",
      sig: String(lines[0] || "").replace(/\d+/g, ""),
    }));
    statusBanner.appendChild(rest);
  }

  // 这一行是不是 paths 里的某条路径：整行就是它，或者是用「」/“”括起来的它（app/browser_login.py fda_steps
  // 的写法，自检那一行里手动选中时有个边界）。只拿结构化的 paths 来比，比不上就是普通文字
  function pathOfLine(line, pathList) {
    for (var i = 0; i < pathList.length; i++) {
      var p = pathList[i];
      if (line === p || line === "「" + p + "」" || line === "“" + p + "”") return p;   // i18n: data（只用来比对，不上界面）
    }
    return null;
  }

  // 一条路径一行：路径本身（整条可选中）+「复制」，复制做法同 #fix-command（copyCode）
  function bannerPathRow(path) {
    var row = document.createElement("div");
    row.className = "fix-command banner-path";
    var code = document.createElement("code");
    code.setAttribute("translate", "no");
    code.textContent = path;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn small";
    btn.textContent = L("复制", "Copy");
    btn.addEventListener("click", function () { copyCode(code, btn); });
    row.appendChild(code);
    row.appendChild(btn);
    return row;
  }

  // 持续提示里有没有一条和这句话一字不差（去掉开头的状态 emoji 和首尾空白再比）：有就返回它的 id
  function noteKey(text) {
    return stripStatusEmoji(text).trim();
  }

  function incidentSaying(text) {
    var key = noteKey(text);
    if (!key || !incidents) return null;
    for (var id in incidents) {
      if (noteKey(incidents[id].text) === key) return id;
    }
    return null;
  }

  // 持续提示变了之后：横幅那句话还有没有哪条持续提示在说（U6）。原来那条还在（只是文字随时长变了，断网那条
  // 每次重试都更新「已 N 分钟没有监听」，紧跟着的 status 又是同一句新话）就继续收着，等下一条 status 再比；
  // 它撤掉了才重新比一遍，没有一样的就把横幅放出来。「连续多条翻译失败」那句占着横幅时不动它；那句已经收起、
  // 横幅里留着的还是它（下一条 status 还没来重画）时也不动它：放出来就是一句过时的话（bannerHoldsStatus）
  function syncBannerCover() {
    if (!bannerCoveredBy || !incidents[bannerCoveredBy]) {
      bannerCoveredBy = statusDetail ? incidentSaying(statusDetail) : null;
    }
    if (transBannerOn || !bannerHoldsStatus) return;
    statusBanner.classList.toggle("hidden", !statusDetail || !!bannerCoveredBy);
    syncStatusCond();
  }

  // 连接中：当前字幕的取景框里写转圈 + 「正在连接 @xxx…」；首次下载识别模型时写下载进度；直播中这一场还没出过
  // 字幕时写「等待字幕」（显示规则见 web/live-ui.js connectHint）。已有字幕时（.inline）挪到 #history 末尾
  // 当一行，并跟到底部——停止后再开、换主播时历史还在。显示、隐藏的判断不动，只是放在哪儿
  var liveFrame = document.getElementById("live-frame");
  function syncConnectHint(state) {
    if (!connectHintEl) return;
    var hint = connectHint(state, streamerFromInput(roomInput.value),
                           !!historyEl.querySelector(".cap"), statusProgress, !sessionCaptionSeen);
    if (!hint) return;
    connectHintEl.classList.toggle("hidden", !hint.show);
    connectHintEl.classList.toggle("inline", hint.inline);
    if (!hint.show) return;
    connectHintText.textContent = hint.text;
    if (hint.inline) {
      if (connectHintEl !== historyEl.lastElementChild) historyEl.appendChild(connectHintEl);
      stickToBottom(false);
    } else if (liveFrame && connectHintEl.parentNode !== liveFrame) {
      liveFrame.insertBefore(connectHintEl, liveBar);
    }
  }

  // 翻译连续失败时给一条全局解释——每条字幕角落的小标签太容易被忽略，
  // 用户面对满屏外文会以为整个程序坏了
  var failStreak = 0;
  var transBannerOn = false;

  function translateFailText() {
    return [
      L("字幕翻译：连续失败 · 违禁词报警不受影响", "Caption translation: Keeps failing · Banned-term alerts not affected"),
      L("字幕显示原文，语音识别不受影响。", "Captions show the original text. Speech recognition isn’t affected."),
      L("持续失败时：", "If this continues:"),
      L("1. 点「停止」。", "1. Click Stop."),
      L("2. 在「字幕 > 翻译引擎」中更换引擎。", "2. Choose another engine in Captions > Translation Engine."),
    ].join("\n");
  }

  function trackTranslateHealth(msg) {
    if (msg.translate_state === "failed") {
      // 拒答（refused）是接口正常回了话、只是不译这一句：不算进连续失败，否则主播反复说
      // 同类宣称时，几条拒答就会顶出下面那句「翻译失败」横幅。也不清零——它不说明翻译通了
      // 回来的不是译文（not_translation，模型在回话）同理：接口是通的
      if (msg.refused || msg.not_translation) return;
      failStreak++;
      // >= 且每条都重刷：状态横幅是共用的，中途被别的 status 覆盖后，
      // 只要翻译还在持续失败，警告就要顶回来
      if (failStreak >= 4) {
        transBannerOn = true;
        // 只写看到的事和能做的事（专家审查 U4）：中文以前写「翻译服务可能暂时连不上」，猜了原因，英文却没猜；
        // 英文原来叫人直接去换引擎，可首页在直播中整块收起，所以详情里写明先点「停止」（用户 10-22 定 D2）。
        // 两臂不含「可能 / 似乎 / might」由 tests/translate-fail-banner.test.mjs 钉着（D3：只管这一条）
        renderStatusBanner(translateFailText());
        bannerHoldsStatus = false;           // 横幅里不再是 status 的字，见 bannerHoldsStatus
        statusBanner.classList.remove("hidden");
        statusBanner.classList.remove("info");
        statusBanner.classList.remove("attn");
        bannerWas = "fail";
        paintBannerTone(null);
        syncStatusCond();
      }
    } else if (msg.translate_state === "ok") {
      failStreak = 0;
      if (transBannerOn) {
        transBannerOn = false;
        // 横幅里还是翻译失败那句：收起。中途来过一条带 detail 的 status、横幅里已经换成它的字（那句 status 还是
        // 当下的）：照 status 的规则显示，不跟着翻译恢复一起收掉——否则之后持续提示一变又把它放出来，忽隐忽现
        if (bannerHoldsStatus) syncBannerCover();
        else { statusBanner.classList.add("hidden"); details.forget("status"); }
        syncStatusCond();
      }
    }
  }

  function renderCaption(msg) {
    if (!msg.replay) trackTranslateHealth(msg);

    var card = document.createElement("div");
    card.className = "cap";
    card.dataset.id = msg.id;

    var meta = document.createElement("div");
    meta.className = "meta";
    var ts = new Date((msg.ts || Date.now() / 1000) * 1000);
    var timeSpan = document.createElement("span");
    timeSpan.textContent = pad(ts.getHours()) + ":" + pad(ts.getMinutes()) + ":" + pad(ts.getSeconds());
    meta.appendChild(timeSpan);
    if (msg.src_lang) {
      var chip = document.createElement("span");
      chip.className = "lang-chip";
      chip.textContent = msg.src_lang;
      meta.appendChild(chip);
    }
    var stateChip = document.createElement("span");
    stateChip.className = "lang-chip state-chip";
    meta.appendChild(stateChip);
    // 「识别存疑」角标：服务端只在开关打开、这一段命中识别风险规则时才带 asr_flag（web/live-ui.js
    // captionAsrChip）。只在 caption 消息里有，caption_update 不带，所以只在建卡片时画一次；
    // 重连回放的 caption 里还留着这个键，角标跟着回来
    var asrChip = captionAsrChip(msg);
    if (asrChip.text) {
      var asrEl = document.createElement("span");
      asrEl.className = "lang-chip asr-chip";
      setIconText(asrEl, "warn", asrChip.text);
      asrEl.title = asrChip.title;
      meta.appendChild(asrEl);
    }
    // 「数字存疑」角标：跟着译文走，applyTranslation 每次换译文时重画
    var numChip = document.createElement("span");
    numChip.className = "num-chip hidden";
    meta.appendChild(numChip);
    card.appendChild(meta);

    // 原文永远先显示（不等翻译）；译文回来前译文行留空
    var orig = document.createElement("div");
    orig.className = "orig";
    markBody(orig, true);
    orig.textContent = msg.original || "";
    card.appendChild(orig);

    var trans = document.createElement("div");
    trans.className = "trans";
    card.appendChild(trans);

    // 「重译」：用最强的模型重来一次（字幕引擎是 Claude 时是 Claude Sonnet 5.5，否则是本机最强的
    // 本地模型）。按条触发而不是开一个时段，
    // 是因为值得动用强模型的是具体某句话，而那只有看着的人知道是哪一句。
    var redo = document.createElement("button");
    redo.className = "redo";
    redo.type = "button";
    // 「更强」不写成「最准」：Claude 引擎下的 Sonnet 5.5 档位没有测过准确率，测出来之前不说它更准
    // （docs/engine-benchmarks.zh-CN.md：只能说读起来更顺，不能说更准）
    redo.title = L("使用更强的模型重新翻译", "Retranslate with the stronger model");
    redo.textContent = L("重译", "Retranslate");
    redo.addEventListener("click", function () {
      send({ type: "retranslate", id: msg.id });
    });
    card.appendChild(redo);
    lockCommandsIn(card);

    historyEl.appendChild(card);
    cardsById[msg.id] = card;
    syncCaptionDependentUi();

    var caps = historyEl.querySelectorAll(".cap");
    while (caps.length > maxHistory) {
      delete cardsById[caps[0].dataset.id];
      caps[0].remove();
      caps = historyEl.querySelectorAll(".cap");
    }

    applyTranslation(card, msg);
    // 翻上去看的时候，新字幕不会把视野拉走，但按钮上要数出下面攒了多少没看的（回放的不算）。
    // 在 stickToBottom 之前数：贴底跟随时它会把计数归零
    if (!msg.replay && streamActive && !following) captionsBelow++;
    // 这一场出过字幕了：「等待字幕」收起（专家审查 U8）。中间那张卡片还露着的时候（连接中）
    // 重新摆一次：卡片是追加在 #history 里的，新字幕又追加在它后面——页面重连时 hello 的 status 先到、
    // 回放的字幕后到，「正在连接」被顶到回放字幕的上面、滚出视野。重摆会把它挪回末尾、改成一行并跟到底部。
    // 卡片收着时不用管：它下次露出来时 syncConnectHint 自己会挪到末尾
    sessionCaptionSeen = true;
    if (connectHintEl && !connectHintEl.classList.contains("hidden")) syncConnectHint(statusState);
    // force 只在「重连时回放、且当前确实处于直播中」才为 true：那是唯一
    // 该无视用户滚动状态、强制跳到最新的场景。待机时收到的回放（刚停止/刚
    // 打开就是上一场留下的历史）不该跟着强制滚到底——否则 enterHomeLayout
    // 刚把 #history 归位到顶部，这里又把它拽回底部，开始面板重新被盖住
    // （这正是「长场次停止后看不到输入框」那个既有问题的成因）。
    stickToBottom(msg.replay && streamActive);

    // 底部大字幕：回放历史时不逐条更新（避免闪一串旧字幕），最后一条带
    // restore 标记，用它把大字幕恢复成断线前的样子——但只在当前确实处于
    // 直播中才恢复；待机时回放只用来恢复上面的历史卡片，大字幕留隐藏，
    // 不然停止后大字幕会跟着回放重新冒出来，压住开始面板下半部。
    // 实时到达、还在翻译的一句先不上（待译停留，见 holdLiveBar）；回放里带 restore 的那一句照旧直接画——
    // 那是断线前已经在屏幕上的样子，再等一次反而让大字幕在重连后空着
    if ((!msg.replay || msg.restore) && streamActive) {
      if (!msg.replay && liveHoldWanted(msg)) holdLiveBar(msg);
      else showOnLiveBar(msg, Date.now());
    }
  }

  // ---- 底部大字幕：换上一句 / 待译停留 ----
  // 一句话上大字幕只走 showOnLiveBar：大字放译文（没有译文时放原文），小字放原文（没有译文时收起）。
  // receivedAt 是这一句到达页面的时刻：等过译文的那一句按到达时算「N 秒前」，不按换上去的时刻
  function showOnLiveBar(msg, receivedAt) {
    cancelLiveHold();
    liveBar.classList.remove("hidden");
    // 还在等译文、先放原文时：大字灰（别把原文当成译文读），下面小字写「翻译中」（界面文字，不是字幕）；译文到了再换
    var waiting = !msg.translated && msg.translate_state === "pending";
    liveTranslated.textContent = msg.translated || msg.original || "";
    liveTranslated.classList.toggle("pending", waiting);
    markBody(liveOriginal, !waiting);
    liveOriginal.textContent = msg.translated ? (msg.original || "") : waiting ? L("翻译中", "Translating…") : "";
    liveOriginal.classList.toggle("hidden", !msg.translated && !waiting);
    liveBarId = msg.id;
    markOnAir(msg.id);
    paintFrameTag(msg);
    paintLiveState(msg);
    paintLiveAsr(msg);
    liveAudioEndAt = captionAudioEndAt(msg, receivedAt);
    paintLiveLag();
  }

  // 正在取景框里的那一句：它在历史里的那张卡片加 .on-air，直播画面里藏起来（设计稿的历史不含当前句，style.css）。
  // 只加减一个类，不动跟随（滚动、「回到最新」、新来几条的数都照旧）；取景框收起（回首页、清空、换场）就去掉。
  // 字幕记录、导出是后端写的，不读页面
  var onAirCard = null;
  function markOnAir(id) {
    if (onAirCard) onAirCard.classList.remove("on-air");
    onAirCard = id != null ? (cardsById[id] || null) : null;
    if (onAirCard) onAirCard.classList.add("on-air");
  }

  // 只有「明确在翻译中、还没有译文」的一句才等。skipped（同语言、不用翻译）、一到就带着结局的、
  // 老版本服务端不带 translate_state 的，都直接上
  function liveHoldWanted(msg) {
    return msg.translate_state === "pending" && !msg.translated;
  }

  // 新的一句在翻译：大字幕停在上一句（第一句之前就还空着）。等待中又来一句就改等新的那句——
  // 前一句从头到尾不上大字幕（约 0.7% 的句子，译文比下一句原文还晚到），它在上面的字幕记录里照常有。
  // 等满 LIVE_HOLD_MS 还没结局：照以前的样子先放原文，译文到了再由 updateCaption 就地换成译文。
  // 改等新句时截止时刻沿用这一轮最早那次（until），不重新数 4 秒：句子一直比译文来得快时（识别积压后
  // 一串句子集中到达，间隔不到 4 秒、译文又都慢于间隔），每来一句就重数的话大字幕会一直停在旧句。
  // 这样大字幕停在旧句最多 LIVE_HOLD_MS，到点时放的是还在等的那一句（最新的）
  function holdLiveBar(msg) {
    var now = Date.now();
    var until = liveHold ? liveHold.until : now + LIVE_HOLD_MS;
    cancelLiveHold();
    var hold = { msg: msg, at: now, until: until, timer: null };
    hold.timer = setTimeout(function () {
      if (liveHold !== hold) return;
      liveHold = null;
      if (streamActive) showOnLiveBar(hold.msg, hold.at);
    }, Math.min(LIVE_HOLD_MS, Math.max(0, until - now)));
    liveHold = hold;
  }

  function cancelLiveHold() {
    if (!liveHold) return;
    clearTimeout(liveHold.timer);
    liveHold = null;
  }

  // ---- 底部大字幕下面的一小行：翻译状态角标 + 「N 秒前」 ----
  // 大字幕没译成（译失败、被拒答、结果不像译文、因积压被跳过）时显示的是原文。
  // 以前这时什么说明都没有，大字号的西语看着像程序没在翻译；现在和历史卡片同款的角标写在下面
  // （字从 web/live-ui.js 的同一个函数来），原文照旧留在大字幕上。还在等译文的不画角标（见 liveBarChip）。
  // 「N 秒前」：这一句的声音结束到现在，数字每秒涨一次，大字幕上的这一句停多久它就老多久。
  // 只在超过 CAPTION_LAG_SHOW_SEC 秒（web/live-ui.js）才出现：健康的直播里一句话换下一句的间隔不到那么久，
  // 它一出现就说明这一句比平常停得久（主播停了，或者积压了）；这里只写数字，不猜是哪一种。
  var liveAudioEndAt = null;   // 大字幕这一句音频结束的时刻（毫秒，本机时钟）；不知道是 null
  liveLag.title = L("自本句声音结束起计算。", "Counted from the end of this line’s audio.");

  function syncLiveMeta() {
    var any = !liveState.classList.contains("hidden") || !liveLag.classList.contains("hidden")
      || (liveAsr && !liveAsr.classList.contains("hidden"))
      || (liveNum && !liveNum.classList.contains("hidden"))
      || (liveCov && !liveCov.classList.contains("hidden"));
    liveMeta.classList.toggle("hidden", !any);
  }

  // 覆盖率角标跟着 stats 走（每 10 秒），不跟着某一句字幕：近几分钟收到的直播音频偏低时才出现
  var liveCov = document.getElementById("live-cov");
  function paintLiveCoverage(stats) {
    if (!liveCov) return;
    var chip = coverageChip(stats);
    if (chip.text) {
      setIconText(liveCov, "warn", chip.text);
      liveCov.title = chip.title;
    } else {
      liveCov.textContent = "";
      liveCov.removeAttribute("title");
    }
    liveCov.classList.toggle("hidden", !chip.text);
    syncLiveMeta();
  }

  // 「识别存疑」角标跟着大字幕上的这一句走：换句时重画，caption_update 不动它（那类消息不带 asr_flag）
  function paintLiveAsr(msg) {
    if (!liveAsr) return;
    var chip = captionAsrChip(msg);
    if (chip.text) {
      setIconText(liveAsr, "warn", chip.text);
      liveAsr.title = chip.title;
    } else {
      liveAsr.textContent = "";
      liveAsr.removeAttribute("title");
    }
    liveAsr.classList.toggle("hidden", !chip.text);
    syncLiveMeta();
  }

  function paintLiveState(msg) {
    var chip = liveBarChip(msg);
    liveState.textContent = chip.text;
    if (chip.title) liveState.title = chip.title;
    else liveState.removeAttribute("title");
    liveState.classList.toggle("hidden", !chip.text);
    liveState.classList.toggle("fail", chip.fail);
    paintNumbersChip(liveNum, msg);
    syncLiveMeta();
  }

  function paintLiveLag() {
    var text = liveBarId == null || liveAudioEndAt == null ? "" : captionAgeText(Date.now() - liveAudioEndAt);
    liveLag.textContent = text;
    liveLag.classList.toggle("hidden", !text);
    syncLiveMeta();
  }
  setInterval(function () {
    if (liveBarId != null && !document.hidden) paintLiveLag();
  }, 1000);

  // 收起大字幕：场次分隔、清空字幕、回到首页都走这里，角标和滞后数一起清掉，不留给下一句。
  // 在等译文的那一句也一起忘掉：不然计时器到点会把收起的大字幕重新放出来
  function hideLiveBar() {
    cancelLiveHold();
    liveBar.classList.add("hidden");
    liveTranslated.classList.remove("pending");
    markOnAir(null);
    paintFrameTag(null);
    liveBarId = null;
    liveAudioEndAt = null;
    liveState.textContent = "";
    liveState.removeAttribute("title");
    liveState.classList.add("hidden");
    if (liveAsr) {
      liveAsr.textContent = "";
      liveAsr.removeAttribute("title");
      liveAsr.classList.add("hidden");
    }
    paintNumbersChip(liveNum, null);
    liveLag.textContent = "";
    liveLag.classList.add("hidden");
    if (liveCov) {
      liveCov.textContent = "";
      liveCov.removeAttribute("title");
      liveCov.classList.add("hidden");
    }
    liveMeta.classList.add("hidden");
  }

  // 大字幕条不再量高度：新界面里它在取景框里正常排（不盖在字幕区和弹幕栏上），两栏底部不用按它留白
  // （以前的 syncLiveBarHeight / --live-bar-h）。来一句字幕不量任何几何量：不然几个小时下来每一句都要重排一次整页。

  // 点「重译」没有开始或没成功时，服务端发 retranslate_note：显示在被点的那条字幕旁边几秒。
  // 以前这些话走 notice，落在页脚版本号那一行（6 秒、小字），中控点完像是什么都没发生。
  // 文字由服务端给（中英两句已按界面语言换好，只写观察到的事实和能做的事，不猜原因）。
  // 卡片已经不在页面上（清空了字幕、被挤出 300 条）时才退回页脚那一行：话不能丢。
  var REDO_NOTE_MS = 7000;
  var redoNoteTimers = {};

  function clearRedoNote(card) {
    var id = card.dataset.id;
    if (redoNoteTimers[id]) {
      clearTimeout(redoNoteTimers[id]);
      delete redoNoteTimers[id];
    }
    var old = card.querySelector(".redo-note");
    if (old) old.remove();
  }

  // 重译说明就地一行小字：只画主行，换行以后的详情放悬停（字幕、弹幕同一个写法）。
  // tone 是后端给的圆点颜色："warn" 黄、"fail" 红、"" 灰；没给就不画圆点（「重译中」「已重译」）
  function redoNoteText(el, text, tone) {
    var lines = foldLines(text);
    el.textContent = lines[0] || "";
    guardNoteLamp(document, el, tone);
    if (lines.length > 1) {
      el.title = lines.slice(1).join("\n");
      appendSrText(el, el.title);
    }
  }

  function showRedoNote(id, text, tone) {
    if (!text) return;
    var card = cardsById[id];
    if (!card) {
      queueNotice(text);          // 服务端说的话：和 notice 一样排队，不顶掉别的提示
      return;
    }
    clearRedoNote(card);
    var note = document.createElement("div");
    note.className = "redo-note";
    note.setAttribute("role", "status");
    redoNoteText(note, text, tone);
    card.appendChild(note);
    redoNoteTimers[id] = setTimeout(function () { clearRedoNote(card); }, REDO_NOTE_MS);
    // 译文行下面多了一行：正在贴底看的人得跟着再贴一次
    stickToBottom(false);
  }

  // 译文后补：原地更新那张卡片，不新增一条
  function updateCaption(msg) {
    var card = cardsById[msg.id];
    if (card) applyTranslation(card, msg);
    if (liveHold && liveHold.msg.id === msg.id) {
      // 在等的那一句有了结局：译文到了，或者确定不会有译文了（failed / dropped / skipped）——
      // 整句一起换上；没译成的照旧原文大字 + 角标。只带 strong_state 的重译进度消息不是结局，接着等
      if (msg.translated || (msg.translate_state && msg.translate_state !== "pending")) {
        showOnLiveBar(Object.assign({}, liveHold.msg, msg), liveHold.at);
      }
      trackTranslateHealth(msg);
      return;
    }
    if (liveBarId === msg.id && msg.translated) {
      // 小字永远是西语原文（从卡片取）。以前拿当前大字顶上去：第二次译文
      // （重译）到来时大字已经是中文，顶栏就变成两行中文，原文不见了
      var origEl = card ? card.querySelector(".orig") : null;
      // 先放原文、小字写着「翻译中」的那一句：小字换回原文（卡片上的），大字不再是灰的
      var wasWaiting = liveTranslated.classList.contains("pending");
      liveOriginal.textContent = origEl ? origEl.textContent : wasWaiting ? "" : liveOriginal.textContent;
      markBody(liveOriginal, true);
      liveOriginal.classList.toggle("hidden", !liveOriginal.textContent);
      liveTranslated.textContent = msg.translated;
      liveTranslated.classList.remove("pending");
    } else if (liveBarId === msg.id && msg.translate_state && msg.translate_state !== "pending"
               && liveTranslated.classList.contains("pending")) {
      // 确定不会有译文了（失败、跳过……）：大字照旧是原文，不再是灰的；「翻译中」收起，角标说结局
      liveTranslated.classList.remove("pending");
      liveOriginal.textContent = "";
      markBody(liveOriginal, true);
      liveOriginal.classList.add("hidden");
    }
    // 角标跟着这一句的翻译状态走。只带 strong_state 的重译进度消息不动它——和 applyTranslation
    // 对卡片的处理一致（那类消息不带 translate_state，没有话可说）
    if (liveBarId === msg.id && (msg.translated || msg.translate_state)) paintLiveState(msg);
    trackTranslateHealth(msg);
  }

  // 换主播（或程序重启后的每一场）广播的场次分隔：约定见前后端约定文档——
  // 每场都发，前端只在页面里已经有字幕卡片时才画分隔线，所以程序启动后的
  // 第一场不会多出一条线（那时 #history 里还没有任何 .cap）。回放（重连）时
  // 同样调用这个函数，走的是和实时一样的路径，不需要额外的「回放」分支：
  // hello 处理会先用 clearCaptionsView() 清场（只清本页，不告诉服务端），之后回放按原始顺序重新触发
  // caption/session_break，历史上的场次边界就这样被原样重建一遍。
  function renderSessionBreak(msg) {
    // 新的一场还没出过字幕（专家审查 U8）。放在下面「没有字幕就不画线」的提前返回之前：
    // 直播中点了「清空字幕」再开下一场（停止再开、换主播），页面上一条 .cap 也没有、这里提前返回，
    // 而上一场留下的「出过」还是真；不在这里归零，新一场就不写「等待字幕」（tests/ui-states.test.mjs 钉着）
    sessionCaptionSeen = false;
    var caps = historyEl.querySelectorAll(".cap");
    // 要不要画、画什么字是纯逻辑，抽到 web/session-divider.js 里单独测
    // （见该文件顶部注释）：app.js 这个大 IIFE 顶层就摸 DOM，整份没法被
    // node:test require
    if (!shouldRenderSessionDivider(caps.length)) return;
    for (var i = 0; i < caps.length; i++) caps[i].classList.add("prev-session");
    insertSessionDivider(historyEl, msg);
    // 底部大字幕清空，等新一场第一条字幕自己把它揭开（同 enterHomeLayout
    // 的道理：不主动显示，交给下一条真实字幕）
    hideLiveBar();
    // 弹幕栏：实时的分隔线就插在末尾（这一刻之前的弹幕都是上一场的）。回放的先记下，等弹幕回放按 ts
    // 插到对的位置（见 pendingCommentBreaks 的说明，专家审查 F1）
    if (msg.replay) pendingCommentBreaks.push(msg);
    else {
      insertSessionDivider(commentList, msg);
      refreshCommentPanel();    // 分隔线之后这一场还没有弹幕：空态那句露出来（U8）
    }
    // 状态取 setStatus 记下的 statusState（和胶囊的 data-state 是同一个值，config 那一支也用它），
    // 不依赖胶囊元素在不在
    syncConnectHint(statusState);
    stickToBottom(false);
  }

  function insertSessionDivider(container, msg) {
    var sep = document.createElement("div");
    sep.className = "session-sep";
    sep.textContent = sessionDividerText(msg);
    container.appendChild(sep);
  }

  // 把记下的回放分隔线插进弹幕栏末尾。beforeTs 给了就只插 ts 不晚于它的（下一条弹幕要追加在它们后面）；
  // 没给就全插（回放结束）。分隔线按发生顺序记的，遇到第一条还不到时候的就停：ts 不是数的那条也停在
  // 那里，等回放结束补在末尾——不知道它在哪就不猜
  function flushCommentBreaks(beforeTs) {
    var all = beforeTs === undefined;
    var added = false;
    while (pendingCommentBreaks.length) {
      var ts = pendingCommentBreaks[0].ts;
      if (!all && !(typeof ts === "number" && ts <= beforeTs)) break;
      insertSessionDivider(commentList, pendingCommentBreaks.shift());
      added = true;
    }
    // 回放结束补在末尾的那条：跟随中就让它露出来（回放的弹幕已经贴过底，这一条是后加的）
    if (all && added && commentFollowing) commentsToBottomNow();
    // 补在末尾的分隔线之后没有弹幕：这一场还是空的，空态那句要露出来（U8）
    if (added) refreshCommentPanel();
  }

  function applyTranslation(card, msg) {
    // 重译有自己的状态位，绝不能走普通翻译那条 pending 分支——
    // 那会把正在阅读的译文换成「翻译中」，而强模型若返回空（约 2% 会），
    // 服务端不会再广播，页面就永远停在那里，好译文也没了。
    if (msg.strong_state) {
      var redoBtn = card.querySelector(".redo");
      // 又点了一次、或者这次成了：上一次的说明不再适用
      if (msg.strong_state === "pending" || msg.strong_state === "ok") clearRedoNote(card);
      card.classList.toggle("redoing", msg.strong_state === "pending");
      if (redoBtn) {
        redoBtn.disabled = msg.strong_state === "pending";
        redoBtn.textContent = msg.strong_state === "pending" ? L("重译中", "Retranslating…")
          : (msg.strong_state === "failed" ? L("重译失败", "Couldn’t retranslate") : L("重译", "Retranslate"));
        if (msg.strong_state === "failed") {
          setTimeout(function () { redoBtn.textContent = L("重译", "Retranslate"); }, 4000);
        }
      }
      // 只带状态位、没有译文和等级的消息到此为止，不动屏幕上的内容
      if (!msg.translated && !msg.quality) return;
    }

    // 二次把关：服务端已经不会广播低等级结果，这里再挡一次，
    // 顺便让「强模型重译」的标记跟着**实际在屏幕上的那一版**走。
    // 只加不减的话，快译覆盖强译后标记还留着，界面就会撒谎——
    // 而这个标记存在的全部意义就是让人分辨自己看的是哪一版。
    if (msg.quality) {
      var have = Number(card.dataset.quality || 0);
      if (msg.translated && msg.quality < have) return;
      if (msg.translated) {
        card.dataset.quality = msg.quality;
        card.classList.toggle("strong", msg.quality >= 2);
      }
    }
    var trans = card.querySelector(".trans");
    var stateChip = card.querySelector(".state-chip");
    var state = msg.translate_state;
    markBody(trans, !!msg.translated);   // 译文是正文；「翻译中」是界面提示
    if (msg.translated) {
      trans.textContent = msg.translated;
      trans.classList.remove("pending");
    } else if (state === "pending") {
      trans.textContent = L("翻译中", "Translating…");
      trans.classList.add("pending");
    } else {
      trans.textContent = "";
      trans.classList.remove("pending");
    }
    if (!stateChip) return;
    // 角标的字在 web/live-ui.js：底部大字幕画的是同一个函数的结果
    var chip = captionStateChip(msg);
    stateChip.classList.toggle("fail-chip", chip.fail);
    stateChip.textContent = chip.text;
    if (chip.title) stateChip.title = chip.title;
    else stateChip.removeAttribute("title");
    paintNumbersChip(card.querySelector(".num-chip"), msg);
  }

  // 「数字存疑」角标，卡片和大字幕同一句（web/live-ui.js captionNumbersChip）。跟着屏幕上的那一版译文走：
  // 重译出来的数字对得上，角标就收起
  function paintNumbersChip(el, msg) {
    if (!el) return;
    var chip = captionNumbersChip(msg);
    el.textContent = chip.text;
    if (chip.text) el.title = chip.title;
    else el.removeAttribute("title");
    el.classList.toggle("hidden", !chip.text);
  }

  // ---- 违禁词警报 ----
  // 警报是这个工具的核心产出，绝不自动消失：中控没看到就等于漏报。
  var alertNote = document.getElementById("alert-note");
  var alertSession = null;   // 当前场次 { session, streamer, total }，服务端在 config 里给
  var sessionTotal = 0;      // 本场报警总数（面板只留最近 50 条）
  var attention = { unseen: 0, restoreTo: null };   // 窗口在后台时标题上的提醒
  // 桌面窗口（pywebview）的原生标题不跟 document.title：条数经 JS 桥另外告诉窗口
  // （app/window_attention.py）。浏览器里没有 window.pywebview，这几行什么都不做
  var windowBridge = { sent: 0, seq: 0 };
  var windowPage = Math.random().toString(36).slice(2);

  function renderAlert(msg) {
    var item = document.createElement("div");
    item.className = "alert-item tier-" + (msg.tier || "exact");

    var head = document.createElement("div");
    head.className = "alert-head";
    var ts = new Date((msg.ts || Date.now() / 1000) * 1000);
    // 带上主播：换过房间后，面板上的旧报警不能被当成眼前这个主播说的
    // 分级：文字胶囊（颜色由 CSS 按 .alert-item.tier-* 给），不再是 🔴🟠🟡 前缀
    var tierTag = document.createElement("span");
    tierTag.className = "alert-tier";
    tierTag.textContent = alertTierText(msg.tier);
    head.appendChild(tierTag);
    // 词条和主播名是名字，各包一层 translate="no"。外面再套一个 span：.alert-head 是 flex，
    // 原来这一整段文字是一个匿名 flex 项，拆成几个直接子节点会多出几道 gap
    // 三段各包一层（词、主播、时间），样式按段上（词加粗、主播和时间常规灰、时间靠右等宽）；拼起来的字和原来逐字相同
    var headText = document.createElement("span");
    headText.className = "alert-headtext";
    // 英文引用用户内容用弯双引号（tests/i18n_rules.py 的 R13）
    var termEl = document.createElement("span");
    termEl.className = "alert-term";
    termEl.appendChild(document.createTextNode(L("「", "“")));
    termEl.appendChild(nameSpan(String(msg.term)));   // 与原来的字符串拼接逐字相同
    termEl.appendChild(document.createTextNode(L("」", "”")));
    headText.appendChild(termEl);
    var timeEl = document.createElement("span");
    timeEl.className = "alert-time";
    timeEl.textContent = " " + pad(ts.getHours()) + ":" + pad(ts.getMinutes()) + ":" + pad(ts.getSeconds());
    headText.appendChild(timeEl);
    if (msg.streamer) {
      var whoEl = document.createElement("span");
      whoEl.className = "alert-who";
      whoEl.appendChild(document.createTextNode(" "));
      whoEl.appendChild(nameSpan("@" + msg.streamer));
      headText.appendChild(whoEl);
    }
    head.appendChild(headText);
    item.appendChild(head);
    item.dataset.session = msg.session || "";
    markAlertItem(item);

    var ctx = document.createElement("div");
    ctx.className = "alert-ctx";
    markBody(ctx, true);
    ctx.textContent = msg.context || "";
    item.appendChild(ctx);

    // 中文一行。报警是最需要人工复核的地方，只给西语原话等于让人没法判断。
    // 译文是后到的（要跑一次强模型），先占位，回来再填。
    var zh = document.createElement("div");
    zh.className = "alert-zh";
    markBody(zh, !!msg.context_zh);
    zh.textContent = msg.context_zh || L("翻译中", "Translating…");
    if (!msg.context_zh) zh.classList.add("pending");
    item.appendChild(zh);
    if (msg.alert_id) item.dataset.alertId = msg.alert_id;

    alertList.insertBefore(item, alertList.firstChild);
    while (alertList.children.length > ALERT_PANEL_CAP) {
      alertList.removeChild(alertList.lastChild);
    }
    alertCount.textContent = alertList.children.length;
    paintAlertHead();
    if (!msg.replay && alertSession && msg.session === alertSession.session) {
      sessionTotal = Math.max(sessionTotal, msg.session_total || 0);
    }
    drawAlertNote();
    noteAlertForConditions(msg);      // 精确命中进状态行；860 以下变体、疑似汇总成一条（见 noteAlertForConditions）
    // 窗口被别的软件盖住时，标题是任务栏/Dock/标签页上唯一看得到的地方。
    // 回放的报警不改标题（noteAlert 里挡掉）：那是补发的历史，不是新情况
    attention = noteAlert(attention, msg, pageActive(), document.title);
    if (attention.title) document.title = attention.title;
    syncWindowAttention(false);
  }

  function markAlertItem(item) {
    var other = isOtherSession({ session: item.dataset.session },
                               alertSession && alertSession.session);
    item.classList.toggle("prev-session", other);
    var head = item.querySelector(".alert-head");
    var tag = item.querySelector(".alert-prev");
    if (other && !tag && head) {
      tag = document.createElement("span");
      tag.className = "alert-prev";
      tag.textContent = L("上一场", "Previous");
      head.insertBefore(tag, head.firstChild);
    } else if (!other && tag) {
      tag.parentNode.removeChild(tag);
    }
  }

  // 换场（或重连拿到当前场次）：旧报警标成「上一场」，不删——上一场可能是断线结束的，
  // 那几条报警中控可能还没处理
  function setAlertSession(info) {
    alertSession = info || null;
    sessionTotal = alertSession ? (alertSession.total || 0) : 0;
    for (var i = 0; i < alertList.children.length; i++) markAlertItem(alertList.children[i]);
    drawAlertNote();
  }

  function drawAlertNote() {
    if (!alertNote) return;
    var current = alertSession && alertSession.session;
    var shown = 0;
    for (var i = 0; i < alertList.children.length; i++) {
      var s = alertList.children[i].dataset.session;
      if (!current || !s || s === current) shown++;
    }
    var text = sessionNote(sessionTotal, shown);
    alertNote.textContent = text;
    alertNote.classList.toggle("hidden", !text);
  }

  function pageActive() {
    return !document.hidden && (typeof document.hasFocus !== "function" || document.hasFocus());
  }

  function clearAttention() {
    if (!attention.unseen || !pageActive()) return;
    attention = noteActive(attention, document.title);
    if (attention.title) document.title = attention.title;
    syncWindowAttention(false);
  }

  function syncWindowAttention(force) {
    var api = window.pywebview && window.pywebview.api;
    if (!api || typeof api.set_attention !== "function") return;
    var next = windowAttentionUpdate(windowBridge, attention.unseen, force);
    windowBridge = { sent: next.sent, seq: next.seq };
    if (next.send === null) return;
    try {
      var pending = api.set_attention(next.send, windowPage, next.seq);
      if (pending && typeof pending.catch === "function") pending.catch(function () {});
    } catch (e) { /* 桥出错不影响报警面板本身 */ }
  }

  document.addEventListener("visibilitychange", clearAttention);
  window.addEventListener("focus", clearAttention);
  document.addEventListener("pointerdown", clearAttention);
  document.addEventListener("keydown", clearAttention);
  // 兜底：窗口本来就在前台、没有再触发 focus 时，也要把标题换回来
  setInterval(clearAttention, 2000);
  // 页面告诉窗口自己是什么语言（app/window_lang.py，spec §8.1）：原生标题、后台报警时的
  // 标题、关窗确认框跟着换。双击第二次时窗口开在另一个进程里，收不到语言切换，只有页面
  // 知道自己此刻是什么语言。闸关着时这里总是 "zh"，窗口那边什么都不动
  function syncWindowLang() {
    var api = window.pywebview && window.pywebview.api;
    if (!api || typeof api.set_window_lang !== "function") return;
    try {
      var pending = api.set_window_lang(UI_LANG);
      if (pending && typeof pending.catch === "function") pending.catch(function () {});
    } catch (e) { /* 桥出错不影响页面本身 */ }
  }

  // 页面刚加载（含刷新）时照发一次：上一个页面留在窗口标题上的提醒要清掉。
  // 先告诉语言再同步条数：标题按新语言的基底加上条数
  window.addEventListener("pywebviewready", function () { syncWindowLang(); syncWindowAttention(true); });
  if (window.pywebview && window.pywebview.api) { syncWindowLang(); syncWindowAttention(true); }

  function updateAlert(msg) {
    updateExactLine(msg);             // 状态行里那一条的译文跟着补上（报警格里那一条不在了也照样补）
    var item = alertList.querySelector('[data-alert-id="' + msg.alert_id + '"]');
    if (!item) return;
    var zh = item.querySelector(".alert-zh");
    if (!zh) return;
    zh.classList.remove("pending");
    markBody(zh, !!msg.context_zh);
    if (msg.context_zh) {
      zh.textContent = msg.context_zh;
      zh.classList.remove("failed");
      zh.removeAttribute("title");
      return;
    }
    // 译不出来要说出来。以前这里把整行清空，中控看到一片空白，比停在
    // 「翻译中」还糟——上面那行西语原话才是他真正要看的东西。
    // 主动跳过的（识别积压、强模型占用）写「翻译已跳过」，认服务端给的 skipped，不认字。原话就在下一行，
    // 原因放悬停：reason 是服务端渲染好的界面文字（why 是审计和手机页用的那一份）
    zh.textContent = msg.skipped ? L("翻译已跳过", "Translation skipped") : L("翻译失败", "Translation failed");
    zh.title = msg.reason ? L(msg.reason + "。以原话为准。", msg.reason + ". Refer to the original.")
                          : L("以原话为准。", "Refer to the original.");
    zh.classList.add("failed");
    appendSrText(zh, zh.title);
  }

  // 只给读屏的一段字：悬停里的原因键盘和读屏拿不到，在这里补一份，看得见的样子不变
  function appendSrText(el, text) {
    var sr = document.createElement("span");
    sr.className = "sr-only";
    sr.textContent = L("：", ": ") + text;
    el.appendChild(sr);
  }

  clearAlertsBtn.addEventListener("click", function () {
    clearAlertConditions();           // 「清空报警」也撤掉状态行里的精确命中和汇总那一条
    alertList.innerHTML = "";
    alertCount.textContent = "0";
    paintAlertHead();
    drawAlertNote();
    closePanelMenus();
  });

  // ---- 观众弹幕 ----
  // 弹幕只翻译、只显示，不进报警链路；面板折叠状态与警报面板无关，单独记忆。
  if (lsGet("commentPanelCollapsed") === "1") {
    commentPanel.classList.add("collapsed");
    commentPanel.classList.remove("open");
  }
  setPanelChevron(toggleCommentsBtn, !commentPanel.classList.contains("collapsed"));

  // ---- 停靠栏每一格的开合（报警、闪购、弹幕） ----
  // 第一次用弹幕展开、报警和闪购收起；之后记住他上次的开合（localStorage）。任何一格都不会自己展开或收起：
  // 只有点标题行的箭头、点状态条上的小格（只展开不收起）、点状态行里弹幕留意那一条的「查看」
  // 箭头的悬停和读屏名一直是那一格的名字（写在 index.html 里），展开没展开只由 aria-expanded 说
  function setPanelChevron(btn, open) {
    if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  // 点小格展开那一格以后滚到看得见（窄于 860px 时停靠栏在字幕区下面，要整页滚过去）
  function revealPanel(panel) {
    if (panel && typeof panel.scrollIntoView === "function") panel.scrollIntoView({ block: "nearest" });
  }

  // 弹幕栏里这一场有没有弹幕（专家审查 U8）：从末尾往前看，到最近一条场次分隔线为止。
  // 以前用列表的 children.length 判断空不空：第二场起列表里留着上一场的弹幕、或者只剩那条分隔线，
  // 空态那句（「暂无弹幕」「弹幕未连接」）就再也不出现，要刷新页面才看得到。
  // 分隔线和上一场的弹幕都不算这一场的
  function sessionHasComments() {
    var kids = commentList.children;
    for (var i = kids.length - 1; i >= 0; i--) {
      if (kids[i].classList.contains("session-sep")) return false;
      if (kids[i].classList.contains("cmt-item")) return true;
    }
    return false;
  }

  // 面板什么时候露面、空着的时候说什么。直播中面板必须在——否则中控分不清
  // 「今天没人发弹幕」和「弹幕压根没连上」，而后者是要去处理的。
  // show 只看 streamActive，不再是「有内容也算」：待机页面（含刚停止那一刻）
  // 不该显示上一场的弹幕面板/小入口，但列表内容本身不清空，下一场开始时
  // streamActive 一变回 true，原样恢复显示。
  details.attach({ key: "comment-source", btn: document.getElementById("comment-source-more"),
                   body: document.getElementById("comment-source-detail") });
  function refreshCommentPanel() {
    var has = sessionHasComments();
    var show = streamActive;
    commentPanel.classList.toggle("hidden", !show);
    commentEmpty.classList.toggle("hidden", has);
    scheduleGuardBar();       // 标题行（展开、收起都写）的「N 件需要留意」跟状态行那一条同一份数，同一个节流
    updateCommentJump();      // 面板收起/展开、直播起止都会改变这颗按钮该不该露面

    // 标题旁的小字状态 + 空态文案：中控要能一眼分清「没人发弹幕」和
    // 「抓取本身出了问题」，两者处理方式完全不同（前者等，后者去修）。
    // 后端说明的第一行原样写进去，太长由 CSS 截成最多 6 行（style.css .cmt-source）：以前在这里按
    // 80 个字符截，英文只截得出半句话（spec §11 第 6 条）。换行以后的是详情，收在「详情」后面（web/detail.js）
    var title, cls = "cmt-source", emptyText, headTip = "";
    commentHeadWarnText = false;     // 只有「重新连接中」这一种：标题行那句用黄字（设计第 4 条）
    commentHeadFault = false;
    // 小字状态在标题行下面的子行里（#comment-source），英文不再重复「弹幕」这个主语。
    // 标题行另写一个短的状态词配灯（commentHeadWord / commentHeadTone，paintCommentHead 画）：断开时写「重新连接中」配黄灯，
    // 子行不再重复。空白区只有连上了才写「暂无弹幕」，别的都写「弹幕未连接」：没连上不能读成没人发
    var notConnected = L("弹幕未连接", "Comments not connected");
    if (backendState === "connected") {
      // 连上是常态，不占一行：整个小字元素收起（圆点是绝对定位在它里面的，只清文字会留下一颗孤零零的点），
      // 这句话挪进标题的 title。其余状态（连接中、断开、出错、带原因的）照旧写在子行里
      title = "";
      cls += " on hidden";
      headTip = L("已连接", "Connected");
      emptyText = L("暂无弹幕", "No comments");
      commentHeadWord = headTip;
      commentHeadTone = "on";
    } else if (backendState === "connecting") {
      // 带说明的连接中（读浏览器登录信息、组件刚更新完正在重连）要让中控看得见
      title = backendDetail || "";
      if (!title) cls += " hidden";      // 没有说明：标题行已经写「连接中」，子行不重复
      emptyText = notConnected;
      commentHeadWord = L("连接中", "Connecting…");
      commentHeadTone = "warn";
    } else if (backendState === "disconnected" || backendState === "silent_restart") {
      // silent_restart：连着但久没动静，程序正要重连。带着说明时子行露出来（多久没收到）
      title = backendState === "silent_restart" ? backendDetail || "" : "";
      cls += " warn disc";
      if (!title) cls += " hidden";
      commentHeadWarnText = true;
      emptyText = notConnected;
      commentHeadWord = L("重新连接中", "Reconnecting…");
      commentHeadTone = "warn";
    } else if (backendState === "error" || backendState === "unavailable"
               || (backendState && backendState !== "idle" && backendDetail)) {
      // 后端还会发 offline / not_found / login_required / blocked 之类带原因的
      // 状态：没有专门分支的一律把 detail 原样给中控看，别显示成「未连接」
      // 让人以为弹幕功能没启动
      // 不是出错的（粘的是流地址、启动参数关了、主播未在直播、正在安装组件）后端另给圆点颜色
      title = backendDetail || "";
      commentHeadTone = backendTone === null ? "fail" : backendTone;
      if (commentHeadTone) cls += " " + commentHeadTone;
      emptyText = notConnected;
      commentHeadWord = L("未连接", "Not connected");
      commentHeadFault = true;
    } else {
      title = L("未连接", "Not connected");
      // 没有原因、也不在重连：标题行已经写「未连接」，下面那行不再重复（只在有原因或在重连时出现）
      cls += " hidden";
      emptyText = notConnected;
      commentHeadWord = title;
      commentHeadTone = "";
    }

    var lines = foldLines(title);
    commentSource.textContent = lines[0] || "";
    commentSource.className = cls;
    details.fill("comment-source", cls.indexOf("hidden") >= 0 ? [] : lines.slice(1),
                 String(lines[0] || "").replace(/\d+/g, ""));
    syncCmtSubline();
    if (commentTitleEl) {
      if (headTip) commentTitleEl.title = headTip;
      else commentTitleEl.removeAttribute("title");
    }
    if (!has) commentEmpty.textContent = emptyText;
    paintCommentHead();
  }

  // 弹幕格的标题行：灯 + 一行状态字。没有没看过的红条时，展开写「弹幕连接状态 · 留意方式」（如「已连接 · 仅规则」），收起写「弹幕连接状态 · N 条新弹幕」
  // （收起后新来几条，没有就只写状态）；有没看过的红条时展开、收起都整句换成「N 件需要留意」（黄字）。灯只说弹幕连没连上：连上绿、连接中和断开黄、出错红（后端另给了颜色的照它画）、没连空心。
  // 留意方式写 guard.js guardStateHead 的短句（仅规则、规则 + Claude、复核已暂停……），放不下省略号；title 里是同一句加原因
  var commentHeadState = document.getElementById("comment-head-state");
  var commentLamp = document.getElementById("comment-lamp");
  var commentHeadWord = L("未连接", "Not connected");
  var commentHeadTone = "";
  var commentHeadWarnText = false;
  var commentHeadFault = false;          // 弹幕没连上、后端给了原因：标题行以它为准，不换成「N 件需要留意」
  var commentsNewWhileCollapsed = 0;     // 弹幕格收着期间新来了几条（renderComment 数，展开、清空、重连时清零）
  function paintCommentHead() {
    if (!commentHeadState) return;
    var collapsed = commentPanel.classList.contains("collapsed");
    // 有没看过的留意（红级）时，展开和收起都写「N 件需要留意」、灯和字黄（设计第 14 条）；弹幕没连上、有原因时仍以它为准
    var review = guardRedUnseen > 0 && !commentHeadFault;
    // 没连上时只写「未连接」
    var mode = guardState && guardState.status && streamActive && !review && !collapsed && commentHeadTone === "on"
      ? guardStateHead(guardState) : "";
    var n = commentsNewWhileCollapsed;
    var text = review ? LN(guardRedUnseen, guardRedUnseen + " 件需要留意", "1 to review", guardRedUnseen + " to review")
      : collapsed ? (n ? L(commentHeadWord + " · " + n + " 条新弹幕", commentHeadWord + " · " + n + " new") : commentHeadWord)
      : (mode ? commentHeadWord + " · " + mode : commentHeadWord);
    if (commentHeadState.textContent !== text) commentHeadState.textContent = text;
    commentHeadState.title = [text].concat(mode ? guardStateDetail(guardState) : []).join("\n");
    commentHeadState.classList.toggle("is-warn", review || commentHeadWarnText);
    if (commentLamp) commentLamp.className = "lamp" + (review ? " warn" : commentHeadTone ? " " + commentHeadTone : "");
    // 「弹幕 / 留意」里「留意」带数字：同一个数（没看过的红级留意）
    if (commentTabReviewN) commentTabReviewN.textContent = guardRedUnseen > 0 ? String(guardRedUnseen) : "";
  }

  // 弹幕作者和主播的关系：TikTok 随每条弹幕发的标记（app/comment_source.py _REL_FLAGS）。
  // 「互关」不显示（2026-10-21 用户定）：中控看到有的标了互关的观众其实不是互关，这个标记本机核实不了。
  // 带 mutual 的只标「粉丝」（互关里观众那一侧一定关注了主播），和 follower 并成一个。
  // 抓取端照旧收 mutual（字段统计、审计都不动），只是页面不画。只在电脑上显示，手机页收不到这个字段
  var REL_LABELS = {
    follower: [L("粉丝", "Follower"), L("已关注主播", "Follows the streamer")],
    gifter: [L("送礼", "Gifter"), L("送过礼物", "Has sent the streamer a gift")],
    subscriber: [L("订阅", "Subscriber"), L("已订阅主播", "Subscribes to the streamer")],
  };
  function relTags(rel) {
    if (!Array.isArray(rel)) return [];
    var tags = [];
    rel.forEach(function (t) {
      if (t === "mutual") t = "follower";
      if (REL_LABELS.hasOwnProperty(t) && tags.indexOf(t) < 0) tags.push(t);
    });
    return tags.map(function (t) {
      var chip = document.createElement("span");
      chip.className = "cmt-rel cmt-rel-" + t;
      chip.textContent = REL_LABELS[t][0];
      chip.title = REL_LABELS[t][1];
      return chip;
    });
  }

  function renderComment(msg) {
    var item = document.createElement("div");
    item.className = "cmt-item";
    item.dataset.cmtId = msg.id;

    var head = document.createElement("div");
    head.className = "cmt-head";
    var ts = new Date((msg.ts || Date.now() / 1000) * 1000);
    head.appendChild(nameSpan(msg.user || ""));   // 观众名（昵称，普通字体、不加 @）
    relTags(msg.rel).forEach(function (tag) { head.appendChild(tag); });
    var timeEl = document.createElement("span");   // 时间：靠右、等宽（style.css .cmt-time），字照旧
    timeEl.className = "cmt-time";
    timeEl.textContent = " " + pad(ts.getHours()) + ":" + pad(ts.getMinutes()) + ":" + pad(ts.getSeconds());
    head.appendChild(timeEl);
    item.appendChild(head);

    // 译文行：pending 时占位提示，same/skipped 时直接就是原文本身（不会再更新）
    var zh = document.createElement("div");
    zh.className = "cmt-zh";
    markBody(zh, msg.state !== "pending");
    if (msg.state === "pending") {
      zh.textContent = L("翻译中", "Translating…");
      zh.classList.add("pending");
    } else {
      zh.textContent = msg.translated || msg.text || "";
    }
    item.appendChild(zh);

    // 原文行：跟译文重复时（same/skipped）没必要再显示一遍
    var orig = document.createElement("div");
    orig.className = "cmt-orig";
    markBody(orig, true);
    orig.textContent = msg.text || "";
    if (msg.state === "same" || msg.state === "skipped") orig.classList.add("hidden");
    item.appendChild(orig);

    // 正序：新的追加在底部，和字幕列表同一个方向，从上往下读就是时间顺序。回放时先把发生在这条之前的
    // 换场分隔线插进去（F1）
    if (pendingCommentBreaks.length && typeof msg.ts === "number") flushCommentBreaks(msg.ts);
    commentList.appendChild(item);
    commentById[msg.id] = item;
    noteCommentTr(msg.id, msg.state, msg.translated);
    if (msg.replay) guardCommentChanged(msg.id);   // 重连回放：抽屉里的这一行补上译文
    syncCommentRedo(item);
    noteCommentGuard(msg, item);
    // 满 maxComments 条（100）从顶部删最旧的。用户正往上翻着看时，眼前那条不能跟着跑：
    // 删之前记下第一条可见弹幕的位置，删完量它实际移动了多少再补回来。
    // 不按「删掉多高」去减——Chromium 自带滚动锚定会先补一次，再减就补过头
    // （实测每删一条视野往上窜一条）；WebKit 不一定锚定。量实际位移两边都对。
    var anchor = null, anchorTop = 0;
    var excess = commentList.children.length - maxComments;
    if (excess > 0 && !commentFollowing && isMeasurable(commentList)) {
      var listTop = commentList.getBoundingClientRect().top;
      for (var i = excess; i < commentList.children.length; i++) {
        var rect = commentList.children[i].getBoundingClientRect();
        if (rect.bottom > listTop) { anchor = commentList.children[i]; anchorTop = rect.top; break; }
      }
    }
    while (commentList.children.length > maxComments) {
      var oldest = commentList.firstChild;
      delete commentById[oldest.dataset.cmtId];
      delete commentMeta[oldest.dataset.cmtId];
      commentList.removeChild(oldest);
    }
    if (anchor) {
      var drift = anchor.getBoundingClientRect().top - anchorTop;
      if (Math.abs(drift) >= 1) commentList.scrollTop += drift;
    }
    // 往上翻着看时，新弹幕不会把视野拉走：数着，「回到最新」按钮上显示（回放的不算）
    if (!msg.replay && streamActive && !commentFollowing) commentsBelow++;
    // 弹幕格收着时另数一份（只给标题行的「新 N 条」用，展开时清零；不碰跟随、不存）
    if (!msg.replay && streamActive && commentPanel.classList.contains("collapsed")) commentsNewWhileCollapsed++;
    refreshCommentPanel();
    if (commentFollowing) commentsToBottomNow();
    updateCommentJump();
  }

  function updateComment(msg) {
    noteCommentTr(msg.id, msg.state, msg.translated);
    guardCommentChanged(msg.id);     // 抽屉里有这条：译文到了就重画（弹幕栏里已经没有它也一样）
    var item = commentById[msg.id];
    if (!item) return;
    var zh = item.querySelector(".cmt-zh");
    var orig = item.querySelector(".cmt-orig");
    if (!zh) return;
    zh.classList.remove("pending");
    markBody(zh, true);   // 下面两路放的都是正文：译文，或者原文本身
    if (msg.state === "ok") {
      zh.textContent = msg.translated || "";
      zh.classList.remove("failed");
      if (orig) orig.classList.remove("hidden");     // 先失败、重译成了：原文行回来
      syncCommentRedo(item);
      return;
    }
    // failed/dropped：译不出来就显示原文本身——不显示「失败」字样，
    // 原文就是内容，中控照样看得懂观众在说什么
    zh.textContent = orig ? orig.textContent : "";
    zh.classList.add("failed");
    if (orig) orig.classList.add("hidden");
    syncCommentRedo(item);
  }

  // ---- 弹幕重译 ----
  // 译好了的、和没译出来的弹幕，悬停时右上角出一个「重译」（「弹幕留意」抽屉里那一行也有）：服务端用 Claude Sonnet 5.5 再译一次
  // （app/comments.py retranslate）。只有字幕引擎是 Claude 时才能点——别的引擎下按钮是灰的，
  // 悬停说明为什么：弹幕重译从不去叫本地的 7B。手机页没有这个按钮。
  // 译好了的、和没译出来的（失败、积压跳过）都能重译；状态（进行中 / 失败）按 id 记在 commentRedoState，
  // 按钮的样子由 commentRedoView 现算，弹幕栏和「弹幕留意」抽屉共用：引擎变了、状态变了都走同一处。
  var COMMENT_REDO_NOTE_MS = 7000;

  function noteCommentTr(id, state, translated) {
    if (!id) return;
    var seq;
    if (!(id in commentTr)) {
      commentTrOrder.push(id);
      if (commentTrOrder.length > COMMENT_TR_KEEP) delete commentTr[commentTrOrder.shift()];
      seq = ++commentTrSeq;
    } else {
      seq = commentTr[id].seq;
    }
    commentTr[id] = { state: state || "", text: translated || "", seq: seq };
  }

  // 「重译」按钮的样子：弹幕栏和抽屉共用。没有可重译的返回 null
  function commentRedoView(id) {
    var t = id ? commentTr[id] : null;
    if (!t || !COMMENT_REDO_STATES[t.state]) return null;
    if (commentTrSeq - t.seq >= COMMENT_REDO_KEEP) return null;     // 服务端已经不记得它的原文
    var usable = commentRedoEngine === "claude";
    var busy = commentRedoState[id] === "pending";
    return {
      disabled: busy || !usable,
      text: busy ? L("重译中", "Retranslating…")
        : (commentRedoState[id] === "failed" ? L("重译失败", "Couldn’t retranslate") : L("重译", "Retranslate")),
      title: usable ? L("使用更强的模型重新翻译", "Retranslate with the stronger model")
                    : L("需要 Claude 引擎", "Requires the Claude engine"),
      note: foldLines(commentRedoNotes[id] || "")[0] || "",          // 抽屉里那一行也只画主行，详情放悬停
      noteTitle: foldLines(commentRedoNotes[id] || "").slice(1).join("\n"),
      noteTone: commentRedoTones[id]
    };
  }

  function sendCommentRedo(id) {
    if (id) send({ type: "retranslate_comment", id: id });
  }

  function resetCommentRedo() {
    Object.keys(commentRedoStateTimers).forEach(function (id) { clearTimeout(commentRedoStateTimers[id]); });
    Object.keys(commentRedoNoteTimers).forEach(function (id) { clearTimeout(commentRedoNoteTimers[id]); });
    commentRedoState = Object.create(null);
    commentRedoNotes = Object.create(null);
    commentRedoStateTimers = Object.create(null);
    commentRedoNoteTimers = Object.create(null);
  }

  function syncCommentRedo(item) {
    var btn = item.querySelector(".cmt-redo");
    var view = commentRedoView(item.dataset.cmtId);
    if (!view) {          // 已是目标语言、还在翻、引擎不翻弹幕：没有可重译的
      if (btn) btn.remove();
      return;
    }
    if (!btn) {
      btn = document.createElement("button");
      btn.className = "cmt-redo";
      btn.type = "button";
      btn.addEventListener("click", function () { sendCommentRedo(item.dataset.cmtId); });
      item.appendChild(btn);
    }
    btn.disabled = view.disabled || commandsLocked();
    btn.textContent = view.text;
    btn.title = view.title;
  }

  function syncAllCommentRedo() {
    var items = commentList.querySelectorAll(".cmt-item");
    for (var i = 0; i < items.length; i++) syncCommentRedo(items[i]);
  }

  function clearCommentRedoNote(item, id) {
    if (commentRedoTimers[id]) {
      clearTimeout(commentRedoTimers[id]);
      delete commentRedoTimers[id];
    }
    var old = item.querySelector(".redo-note");
    if (old) old.remove();
  }

  // 重译成了，服务端也说一句（app/comment_redo.py note_done，2026-10-26 用户要的）：「已重译」或「已重译，
  // 结果相同」（带 same）。和没成的说明走同一套：画在那条弹幕下面、抽屉那一行也有，COMMENT_REDO_NOTE_MS 后收起
  function receiveCommentRedo(msg) {
    var item = commentById[msg.id];
    var done = msg.redo_state === "ok";
    if (msg.redo_state) {
      var pending = msg.redo_state === "pending";
      var failed = msg.redo_state === "failed";
      if (pending || failed) commentRedoState[msg.id] = msg.redo_state;
      else delete commentRedoState[msg.id];
      // 又点了一次、或这次成了：上一次的说明不再适用
      if (pending || msg.redo_state === "ok") delete commentRedoNotes[msg.id];
      clearTimeout(commentRedoStateTimers[msg.id]);
      delete commentRedoStateTimers[msg.id];
      if (failed) {
        commentRedoStateTimers[msg.id] = setTimeout(function () {
          delete commentRedoStateTimers[msg.id];
          if (commentRedoState[msg.id] === "failed") delete commentRedoState[msg.id];
          var now = commentById[msg.id];           // 到点时再取：期间可能重连重画过
          if (now) { now.classList.remove("redo-failed"); syncCommentRedo(now); }
          guardCommentChanged(msg.id);
        }, 4000);
      }
      if (item) {
        item.classList.toggle("redoing", pending);
        item.classList.toggle("redo-failed", failed);
        if (pending || msg.redo_state === "ok") clearCommentRedoNote(item, msg.id);
        syncCommentRedo(item);
      }
    }
    if (msg.text) {
      // 抽屉里那一行也显示这句说明，几秒后收起
      commentRedoNotes[msg.id] = msg.text;
      commentRedoTones[msg.id] = msg.tone;
      clearTimeout(commentRedoNoteTimers[msg.id]);
      commentRedoNoteTimers[msg.id] = setTimeout(function () {
        delete commentRedoNoteTimers[msg.id];
        delete commentRedoNotes[msg.id];
        guardCommentChanged(msg.id);
      }, COMMENT_REDO_NOTE_MS);
    }
    guardCommentChanged(msg.id);
    if (!msg.text) return;
    // 那条弹幕已经不在页面上了（清空了、被挤出 100 条）：话退回页脚那一行，不能丢——
    // 抽屉里正显示着这一行的话就不用了，说明已经在那里。成了的那句不退回页脚：新译文已经换进留存和
    // 抽屉，页脚上一句不知道指哪条弹幕的「已重译」没有用，还要在页脚排队、把别的提示往后挤
    if (!item) {
      if (!done && !guardDrawerShows(msg.id)) queueNotice(msg.text);
      return;
    }
    clearCommentRedoNote(item, msg.id);
    var note = document.createElement("div");
    // .redo-note 是提醒的底色（给没重译成的说明用）；成了不是提醒，多一个 done 类，样子在 style.css 的
    // .redo-note.done（#146 时先内联在这里，挪进样式表后页面上看起来一样）
    note.className = done ? "redo-note done" : "redo-note";
    note.setAttribute("role", "status");
    redoNoteText(note, msg.text, msg.tone);
    item.appendChild(note);
    commentRedoTimers[msg.id] = setTimeout(function () {
      delete commentRedoTimers[msg.id];
      note.remove();
    }, COMMENT_REDO_NOTE_MS);
    if (commentFollowing) commentsToBottomNow();       // 多了一行：贴底看的人跟着再贴一次
  }

  // ---- 弹幕跟随 ----
  // 和字幕同一套规则（见 follow.js）：停在底部就跟着最新走；用户自己往上翻
  // 就不打扰，翻回底部再恢复跟随。面板收起或页面不可见时几何量全是 0，
  // 这时沿用原来的意图，等重新可见再补滚。
  var commentFollowing = true;
  var lastCommentInput = 0;
  ["wheel", "touchstart", "touchmove", "keydown", "mousedown"].forEach(
    function (name) {
      commentList.addEventListener(name, function () {
        lastCommentInput = Date.now();
      }, { passive: true });
    });

  // 页面最后一次看到的弹幕列表位置：scroll 事件里记，自己滚完也记（用处见 catchUpScrolls）
  var commentSeenTop = 0;
  function commentScrolled() {
    commentFollowing = nextFollowing(commentList, commentFollowing,
                                     Date.now() - lastCommentInput < 700);
    commentSeenTop = commentList.scrollTop;
    if (commentFollowing) commentsBelow = 0;
    updateCommentJump();
  }
  commentList.addEventListener("scroll", commentScrolled, { passive: true });

  // 弹幕栏自己滚（和字幕区各管各的），所以自己也要有一个「回到最新」：往上翻着看时，按钮贴在
  // 弹幕列表下沿居中，写着翻上去之后又来了几条
  var commentsBelow = 0;
  var commentJumpLabel = jumpLatestCommentsText(0);   // 与 index.html 里的静态文字相同，没变就不重写
  function updateCommentJump() {
    if (!commentJump) return;
    var show = streamActive && !commentPanel.classList.contains("collapsed")
      && isMeasurable(commentList) && !atBottom(commentList);
    commentJump.classList.toggle("hidden", !show);
    var label = jumpLatestCommentsText(commentsBelow);
    if (label !== commentJumpLabel) {
      commentJumpLabel = label;
      setIconText(commentJump, "arrow-down", label);
    }
  }

  if (commentJump) {
    commentJump.addEventListener("click", function () {
      commentFollowing = true;          // 点了就是要看最新，恢复跟随
      commentsToBottomNow();
      updateCommentJump();
    });
  }

  // 瞬时滚到底：理由同字幕的 scrollToBottomNow（平滑动画追不上连续追加）
  function commentsToBottomNow() {
    commentsBelow = 0;         // 只在跟随着（或刚点了「回到最新」）时才会滚到底：没有没看的了
    var prev = commentList.style.scrollBehavior;
    commentList.style.scrollBehavior = "auto";
    commentList.scrollTop = commentList.scrollHeight;
    commentList.style.scrollBehavior = prev;
    commentSeenTop = commentList.scrollTop;
  }

  function resyncComments() {
    if (document.hidden || !commentFollowing) return;
    requestAnimationFrame(function () { if (commentFollowing) commentsToBottomNow(); });  // 理由同 resync
  }

  // 标题行的箭头：收起到只剩标题行 / 展开（以前是「收起整列 + 字幕区右上角的浮钮」）。记在 commentPanelCollapsed 里
  function setCommentsOpen(open) {
    commentPanel.classList.toggle("collapsed", !open);
    commentPanel.classList.toggle("open", open);
    lsSet("commentPanelCollapsed", open ? "0" : "1");
    setPanelChevron(toggleCommentsBtn, open);
    if (open) commentsNewWhileCollapsed = 0;
    // 收起整格时「留意」那一页也一起收：不然状态行那一条的箭头还朝上，点第一下看不出反应
    if (!open && guardDrawerOpen) {
      guardDrawerOpen = false;
      drawGuardDrawer();
      drawGuardCapsule();
    }
    refreshCommentPanel();
    if (open) resyncComments();   // 收起期间来的弹幕没法滚动，展开时补到最新
  }
  toggleCommentsBtn.addEventListener("click", function () {
    setCommentsOpen(commentPanel.classList.contains("collapsed"));
  });

  window.addEventListener("resize", refreshCommentPanel);

  // 只清这一页的弹幕：点「清空」、别的页面点了清空后的同步，都走这里
  function clearCommentsView() {
    commentList.innerHTML = "";
    pendingCommentBreaks = [];   // 弹幕清空了，还没插进去的分隔线也不再有位置
    commentById = Object.create(null);
    commentMeta = Object.create(null);
    commentFollowing = true;
    commentsBelow = 0;
    commentsNewWhileCollapsed = 0;
    refreshCommentPanel();    // 直播中清空后面板留着，只是回到空态
    updateCommentJump();
  }

  // 两段式确认同「清空字幕」（confirmTwice，专家审查 V3）
  confirmTwice(clearCommentsBtn, L("清空弹幕", "Clear Comments"), function () {
    clearCommentsView();
    forgetOnServer("comments");   // 服务端缓存也清，刷新后不会又回来
    closePanelMenus();
  });

  // ---- 弹幕留意（Comment Review，web/guard.js；spec §7） ----
  // 规则判定随 comment 消息的 guard 字段到；复核结果经 comment_guard 补；事件聚合成 guard_event；关注名单经
  // guard_mark 增删。状态都存在这里，文案、匹配、渲染在 guard.js。守卫的东西在直播中出现在顶部条、抽屉和弹幕栏里，首页上只有
  // 一张默认收起的卡片；直播中首页整块隐藏，所以直播中要用的（看名单、移出、重新启用）都在抽屉里。
  // 手机同看页上没有这些（用户决定 8）：后端不发，手机页也不加载 guard.js。
  var GUARD_SEEN_KEY = "guardSeenTs";
  var REENABLE_WAIT_NOTE = L("识别跟上直播满 60 秒后可用", "Available after speech recognition has kept up for 60 sec");
  var GUARD_BAR_GAP_MS = 1000;                 // 顶部条每秒最多重画 1 次：冲场时只是数字在变
  var guardState = null;                       // config.guard_state；老后端没有，整个功能就不出现
  var guardEvents = Object.create(null);       // 事件 id -> 事件（config.guard_events + guard_event）
  var guardMarked = Object.create(null);       // 主键 -> 条目（config.guard_marked + guard_mark）
  var guardMarkIdx = Object.create(null);      // 名单里任一键 -> 主键，按弹幕现算高亮用
  var guardTab = "recent";
  var guardDrawerOpen = false;
  var guardSeenTs = Number(lsGet(GUARD_SEEN_KEY)) || 0;   // 「已看」：晚于它的事件才算未读。存 localStorage，读写都兜住了
  var commentMeta = Object.create(null);       // 弹幕 id -> 账号字段和判定：关注名单或设置变了，按它重画标记
  var markedSpoke = [];                        // 关注的人本场发言的时刻（秒）：顶部条的「关注的人发言 n」
  var guardBarTimer = null, guardBarAt = 0;
  var guardRedPrev = 0;                        // 上一次画顶部条时的红级数（drawGuardBar：从 0 变成大于 0 才算新来的红级，排到状态行黄条最前）
  var guardRedUnseen = 0;                      // 未读红条数（drawGuardBar 记下）：弹幕格标题行（展开、收起都写）写「N 件需要留意」
  var guardPressing = false, guardDrawerDirty = false;     // 鼠标按着时不重画抽屉，免得点击落空

  function guardCtx() {
    return {
      state: guardState, marked: guardMarked, index: guardMarkIdx, events: guardEvents, now: Date.now() / 1000,
      onMark: function (who, on) { send(guardMarkMessage(who, on)); },
      onUnmark: function (key) { send({ type: "guard_mark", key: key, on: false }); },
      onLocate: guardLocate, onDismiss: guardDismiss, translationOf: guardTranslationOf,
      redoOf: commentRedoView, onRedo: sendCommentRedo, details: details
    };
  }

  // 一条弹幕的译文或重译状态变了：抽屉开着、而且「最近」里有这一条，就重画
  function guardCommentChanged(cid) {
    if (guardDrawerShows(cid)) drawGuardDrawer();
  }

  function guardDrawerShows(cid) {
    if (!cid || !guardDrawerOpen || guardTab !== "recent") return false;
    for (var id in guardEvents) {
      var ev = guardEvents[id];
      if (ev && !ev.dismissed && ev.sample && ev.sample.cid === cid) return true;
    }
    return false;
  }

  // 收到一条弹幕：记下账号字段和判定，画标记；关注的人发言了就记一笔（回放里的不算）
  function noteCommentGuard(msg, item) {
    commentMeta[msg.id] = { uid: msg.uid, uid_ok: msg.uid_ok, sec: msg.sec, handle: msg.handle,
                            user: msg.user, guard: msg.guard };
    var view = guardDecorateComment(document, item, commentMeta[msg.id], guardCtx());
    lockCommandsIn(item);
    if (view && view.marked && !msg.replay) {
      markedSpoke.push(msg.ts || Date.now() / 1000);
      if (markedSpoke.length > 200) markedSpoke.splice(0, markedSpoke.length - 200);
      scheduleGuardBar();
    }
  }

  function decorateComment(id, ctx) {
    var item = commentById[id], meta = commentMeta[id];
    if (item && meta) {
      guardDecorateComment(document, item, meta, ctx || guardCtx());
      lockCommandsIn(item);
    }
  }

  function decorateAllComments() {
    var ctx = guardCtx();
    Object.keys(commentMeta).forEach(function (id) { decorateComment(id, ctx); });
  }

  function updateCommentGuard(msg) {
    var meta = commentMeta[msg.id];
    if (!meta) return;
    meta.guard = msg.guard && typeof msg.guard === "object" ? msg.guard : null;
    decorateComment(msg.id);
  }

  // hello / config：整份换掉本地的。回放不算已看：哪些看过由 guardSeenTs 定（存在 localStorage 里，刷新也在），
  // 只有中控点了「已看」才往前推（例外见下面 hello 那几行）
  function applyGuardConfig(cfg, hello) {
    if (!cfg) return;
    var stateChanged = false;
    if ("guard_state" in cfg) {
      guardState = cfg.guard_state && typeof cfg.guard_state === "object" ? cfg.guard_state : null;
      stateChanged = true;
    }
    if ("guard_events" in cfg) {
      guardEvents = Object.create(null);
      var evs = cfg.guard_events && typeof cfg.guard_events === "object" ? cfg.guard_events : {};
      Object.keys(evs).forEach(function (k) { if (evs[k] && evs[k].id) guardEvents[evs[k].id] = evs[k]; });
      // 事件表是按场整份换的（开场清空 / hello 重放）：「关注的人本场发言」跟着归零，
      // 不然上一场的数会带到下一场（换主播时则是挂在新主播的名单上）
      markedSpoke = [];
    }
    if ("guard_marked" in cfg) {
      guardMarked = Object.create(null);
      var mk = cfg.guard_marked && typeof cfg.guard_marked === "object" ? cfg.guard_marked : {};
      Object.keys(mk).forEach(function (k) { if (mk[k] && typeof mk[k] === "object") guardMarked[k] = mk[k]; });
      guardMarkIdx = guardMarkIndex(guardMarked);
    }
    // 以前每次 hello 都在这里 markGuardSeen()（专家审查 F2）：页面任何一次重连——瞬断、手动刷新、切换界面
    // 语言的重载——都把未读全标成已看，顶部条和浮钮红点一起消失；断线期间新到的红色事件只随回放到达，
    // 从头到尾一次都没亮过。现在只剩一种情况会标：这台浏览器从没记过「已看」（guardSeenTs 是 0：第一次打开
    // 页面）。刚打开页面不为这一场早先的事件弹顶部条，这条约定 tests/app.en.test.mjs 钉着；标过一次之后
    // 时刻就存下了，之后的重连、刷新都不再标。localStorage 用不了的话每次刷新都是「第一次」，断线期间的
    // 事件仍可能被这样标掉——只剩这一种
    if (hello) {
      markedSpoke = [];      // 回放的弹幕不重新计「关注的人本场发言」
      if (!guardSeenTs) markGuardSeen();
    }
    if (stateChanged || "guard_marked" in cfg) decorateAllComments();
    drawGuardAll();
  }

  // 一场新的开始（待机 -> 连接中/直播中）：上一场的事件和「关注的人发言」不再显示。后端的重置
  // config（事件表清空）要等模型和审计就绪才到，这之前「连接中…」不该露出上一场的未读红条。
  // 只在 status 消息里调：hello 是整份重放，那里的事件正是要显示的
  function guardNewSession() {
    guardEvents = Object.create(null);
    markedSpoke = [];
  }

  function receiveGuardEvent(msg) {
    var ev = msg.ev;
    if (!ev || typeof ev !== "object" || !ev.id) return;
    if (ev.dismissed) delete guardEvents[ev.id]; else guardEvents[ev.id] = ev;
    drawGuardDrawer();
    scheduleGuardBar();
  }

  function receiveGuardMark(msg) {
    if (!msg.key) return;
    if (msg.entry && typeof msg.entry === "object") guardMarked[msg.key] = msg.entry;
    else delete guardMarked[msg.key];
    guardMarkIdx = guardMarkIndex(guardMarked);
    decorateAllComments();
    drawGuardDrawer();
    syncGuardSettings();
  }

  function markGuardSeen() {
    guardSeenTs = Math.max(guardSeenTs, Date.now() / 1000);
    lsSet(GUARD_SEEN_KEY, String(guardSeenTs));
  }

  // ---- 画：顶部条（节流）、浮钮红点、胶囊、抽屉、弹幕留意卡片 ----
  function scheduleGuardBar() {
    var wait = GUARD_BAR_GAP_MS - (Date.now() - guardBarAt);
    if (wait <= 0) { drawGuardBar(); return; }
    if (guardBarTimer) return;
    guardBarTimer = setTimeout(function () { guardBarTimer = null; drawGuardBar(); }, wait);
  }

  function drawGuardBar() {
    guardBarAt = Date.now();
    if (!guardBar) return;
    var sum = guardBarSummary(guardEvents, guardSeenTs, { markedTs: markedSpoke });
    var show = streamActive && !!guardState && !!guardState.enabled && sum.show;
    guardBar.classList.toggle("hidden", !show);
    if (show) {
      guardBarText.textContent = sum.text;
      boldTitle(guardBarText);
      guardBarMain.title = sum.full;             // 条上只写最重的一类和件数，其余计数、类别、时间在悬停里
      guardBar.classList.toggle("has-red", sum.red > 0);
    }
    // 状态行：留意那一条一律是「要留意」（黄），总灯不因它变红（设计第 14 条；以前有红级的是 fail）。
    // 红色只留在「留意」列表里那一条自己的标签和左边线上（guard.js 的 alert 级）；分级、出现和消失的时机不变，只改画法
    // 没看过的红级从 0 变成大于 0（新来的红级）：先撤掉再登记，排到黄条最前面（级别照旧 attn，只是次序）；之后红级的数字增减不再挪位置
    var redNow = show ? sum.red : 0;
    if (redNow > 0 && guardRedPrev === 0) conds.remove("guard");
    guardRedPrev = redNow;
    mirrorCond("guard", guardBar, "attn");
    // 弹幕格标题行（展开、收起都写）写有几件要留意（只数红条，琥珀不算；以前是弹幕列浮钮上的红点数）
    guardRedUnseen = streamActive && !!guardState && !!guardState.enabled ? sum.red : 0;
    paintCommentHead();
  }

  /* 弹幕格的子行（#comment-source 那句、「本场重新启用」）露出来时，给面板加 has-subline：
     style.css 的最小高度只在这时才把子行那 34px 算进去（设计 12-17 第 5 条）。只管样子，不改任何状态判断 */
  function syncCmtSubline() {
    var shown = !commentSource.classList.contains("hidden")
      || !!(guardReenableCap && !guardReenableCap.classList.contains("hidden"));
    commentPanel.classList.toggle("has-subline", shown);
  }

  function drawGuardCapsule() {
    var cap = guardCapsule(guardState);
    var show = streamActive && !!cap;
    if (guardStateBtn) guardStateBtn.classList.toggle("hidden", !show);
    if (guardReenableCap && !show) guardReenableCap.classList.add("hidden");
    syncCmtSubline();
    if (!show || !guardStateBtn) return;
    guardStateTextEl.textContent = cap.label;     // 常态只画「弹幕留意」，短句在 title 里
    guardStateBtn.className = "guard-state " + cap.tone;
    guardStateBtn.title = cap.unreviewed ? cap.title + "\n" + cap.unreviewed : cap.title;
    // 读屏读到的名字以看得见的字开头，再接短句（键盘用户看不到 title）
    if (cap.text && cap.text !== cap.label) guardStateBtn.setAttribute("aria-label", cap.text);
    else guardStateBtn.removeAttribute("aria-label");
    guardStateBtn.setAttribute("aria-expanded", guardDrawerOpen ? "true" : "false");
    // 熔断后胶囊下面也有「本场重新启用」：不必先打开抽屉
    if (guardReenableCap) {
      guardReenableCap.classList.toggle("hidden", !cap.reenable);
      var capWait = !!(cap.reenable && !cap.reenableOk);
      guardReenableCap.disabled = capWait || commandsLocked();
      guardReenableCap.title = capWait ? REENABLE_WAIT_NOTE : "";
    }
    syncCmtSubline();
  }

  function guardFocusedButton() {
    var el = document.activeElement;
    if (!el || !guardEventsEl || !guardEventsEl.contains || !guardEventsEl.contains(el)) return null;
    var row = el.closest ? el.closest(".guard-ev-row") : null;
    var btns = row ? Array.prototype.slice.call(row.querySelectorAll("button")) : [];
    var at = btns.indexOf(el);
    return row && at >= 0 ? { ev: row.getAttribute("data-ev"), at: at } : null;
  }

  function guardRestoreFocus(focusAt) {
    var rows = guardEventsEl.querySelectorAll(".guard-ev-row");
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].getAttribute("data-ev") !== focusAt.ev) continue;
      var btn = rows[i].querySelectorAll("button")[focusAt.at];
      if (btn && btn.focus) btn.focus();
      return;
    }
  }

  function guardTranslationOf(cid) {
    var t = cid ? commentTr[cid] : null;
    return t && t.state === "ok" ? t.text : "";
  }

  // 「留意」那一页（原来的抽屉，整块挪进弹幕格）：开着时弹幕列表让位（#comment-panel.review），标题行下的两项切换跟着走。
  // 开不开照旧只看 guardDrawerOpen（点状态行那一条的「查看」、点「留意」打开；点「弹幕」、再点「查看」那一条收起）
  var commentSwitch = document.getElementById("comment-switch");
  var commentTabList = document.getElementById("comment-tab-list");
  var commentTabReview = document.getElementById("comment-tab-review");
  var commentTabReviewN = document.getElementById("comment-tab-review-n");
  var guardDrawerMore = document.getElementById("guard-drawer-more");
  if (guardDrawerMore) details.attach({ key: "guard-drawer", btn: guardDrawerMore, body: document.getElementById("guard-drawer-detail") });
  function drawGuardDrawer() {
    if (!guardDrawer) return;
    var open = guardDrawerOpen && streamActive && !!guardState;
    var why = guardState ? guardStateDetail(guardState) : [];
    // 恢复正常、停止监听后忘掉展开（这一页没开着也算）：下次再出状况是收着的
    if (!why.length || !streamActive) details.forget("guard-drawer");
    guardDrawer.classList.toggle("hidden", !open);
    commentPanel.classList.toggle("review", open);
    if (commentSwitch) commentSwitch.classList.toggle("hidden", !(streamActive && !!guardState));
    if (commentTabList) {
      commentTabList.classList.toggle("on", !open);
      commentTabList.setAttribute("aria-selected", open ? "false" : "true");
    }
    if (commentTabReview) {
      commentTabReview.classList.toggle("on", open);
      commentTabReview.setAttribute("aria-selected", open ? "true" : "false");
    }
    if (guardBarMain) guardBarMain.setAttribute("aria-expanded", open ? "true" : "false");
    if (guardStateBtn) guardStateBtn.setAttribute("aria-expanded", open ? "true" : "false");
    // 条右侧的「查看」：字由 guard.js 给，抽屉开没开看箭头的朝向（aria-expanded）
    if (guardBarView) guardBarView.textContent = guardBarViewText(open);
    if (!open) return;
    if (guardPressing) { guardDrawerDirty = true; return; }
    guardDrawerDirty = false;
    var cap = guardCapsule(guardState);
    guardDrawerState.textContent = cap ? cap.text : "";
    guardDrawerState.title = cap ? [cap.text].concat(why).join("\n") : "";
    details.fill("guard-drawer", why, guardState.status);
    if (cap && cap.unreviewed) {
      var extra = document.createElement("span");
      extra.className = "gds-extra";
      extra.textContent = cap.unreviewed;
      guardDrawerState.appendChild(extra);
    }
    guardReenableBtn.classList.toggle("hidden", !(cap && cap.reenable));
    var drawerWait = !!(cap && cap.reenable && !cap.reenableOk);
    guardReenableBtn.disabled = drawerWait || commandsLocked();
    guardReenableBtn.title = drawerWait ? REENABLE_WAIT_NOTE : "";
    var recent = guardTab === "recent";
    guardTabRecent.classList.toggle("on", recent);
    guardTabMarked.classList.toggle("on", !recent);
    guardTabRecent.setAttribute("aria-selected", recent ? "true" : "false");
    guardTabMarked.setAttribute("aria-selected", recent ? "false" : "true");
    guardPaneRecent.classList.toggle("hidden", !recent);
    guardPaneMarked.classList.toggle("hidden", recent);
    var nMarked = Object.keys(guardMarked).length;
    guardTabMarkedN.textContent = nMarked ? String(nMarked) : "";
    var ctx = guardCtx();
    // 重画会重建每一行：键盘焦点在抽屉里的某个按钮上时，记下它在哪一行、是哪个按钮，画完放回去
    var focusAt = guardFocusedButton();
    if (recent) guardRenderEvents(document, guardEventsEl, guardEvents, ctx);
    else guardRenderMarked(document, guardMarkedEl, guardMarked, ctx);
    lockCommandsIn(recent ? guardEventsEl : guardMarkedEl);
    if (focusAt) guardRestoreFocus(focusAt);
  }

  // 展开区「模型复核」那一行（guard.js guardStateRow 说画不画、写什么）。字没变就不重画：选着的字、键盘焦点不被打断
  var guardStatusDrawn = "";
  function drawGuardStatus(st) {
    var row = guardStateRow(st), drawn = JSON.stringify(row);
    if (drawn === guardStatusDrawn) return;
    guardStatusDrawn = drawn;
    guardStatusEl.classList.toggle("hidden", !row);
    if (!row || !row.detail.length) details.forget("set:guard-status");   // 恢复正常：下次再出状况是收着的
    details.keepFocus(function () {
      guardStatusEl.textContent = "";
      if (!row) return;
      var body = null, more = null;
      if (row.detail.length) {
        body = document.createElement("div");
        body.textContent = row.detail.join("\n");
        more = details.attach({ key: "set:guard-status", name: row.name, word: L("详情", "Details"), body: body, sig: st.status });
      }
      guardStatusEl.appendChild(statusLine(document, { tone: row.tone, name: row.name, sr: SC_LEVEL_SR_TEXT[row.tone],
                                                      value: row.value, more: more, body: body }));
    });
  }

  function syncGuardSettings() {
    if (!guardCard) return;
    var st = guardState;
    var wasShown = !guardCard.classList.contains("hidden");
    guardCard.classList.toggle("hidden", !st);         // 老后端没有这个功能：整张卡片不出现
    if (wasShown !== !!st) syncTiles();                // 卡片多了、少了一张：重排第几张（正开着它时悄悄收起）
    if (!st) return;
    var nMarked = Object.keys(guardMarked).length;
    // 卡片上：开关的「已开启 / 已关闭」、下面「仅规则 · 关注 N 人」（设计 T9）
    paintTile(guardHead, guardTileLamp, guardTileState, st.enabled ? "on" : "", st.enabled ? L("已开启", "On") : L("已关闭", "Off"));
    guardSummaryEl.textContent = guardTileDetail(st, nMarked);
    guardToggle.checked = !!st.enabled;
    guardToggle.disabled = st.status === "env_off" || commandsLocked();     // 应急开关关着：设置里改不动
    guardBackendSel.value = st.backend === "claude" ? "claude" : "none";
    guardWeak.checked = !!st.weak;
    drawGuardStatus(st);
    syncGuardKeyRow();
    guardFillHeading(document, guardMarkedHeading, st.streamer || "");
    guardRenderMarked(document, guardMarkedList, guardMarked, guardCtx());
    var nAuto = Object.keys(guardMarked).filter(function (k) { return guardMarked[k].by === "auto"; }).length;
    guardAutoRow.classList.toggle("hidden", !nAuto);
    guardAutoN.textContent = LN(nAuto, nAuto + " 人", "1 viewer", nAuto + " viewers");
    var rulesTone = guardRulesTone(st);
    guardRulesLamp.className = "lamp" + (rulesTone ? " " + rulesTone : "");
    guardRulesSr.textContent = SC_LEVEL_SR_TEXT[rulesTone] || "";
    guardRulesEl.textContent = guardRulesText(st);
  }

  // 选了 Claude、而翻译引擎那边还没有 Claude 密钥：显示密钥框。写进同一个密钥，不切换翻译引擎
  function syncGuardKeyRow() {
    var claude = guardBackendSel.value === "claude";
    guardKeyRow.classList.toggle("hidden", !(claude && !(engineKeys && engineKeys.ANTHROPIC_API_KEY)));
    // 「部分弹幕将发送至 Anthropic」（连同它的详情）：复核根本发不出去的状态不说——prompt_missing（读不到提示词）；
    // no_review 是老版本后端发的（现在的后端没有密钥时发 no_key，那时这句话照说：填了密钥就会发）
    var nothingSent = guardState && (guardState.status === "no_review" || guardState.status === "prompt_missing");
    guardPrivacy.classList.toggle("hidden", !claude || !!nothingSent);
  }

  function syncGuardLive() {
    if (!streamActive) guardDrawerOpen = false;
    drawGuardBar();
    drawGuardCapsule();
    drawGuardDrawer();
  }

  function drawGuardAll() {
    drawGuardBar();
    drawGuardCapsule();
    drawGuardDrawer();
    syncGuardSettings();
  }

  // ---- 抽屉里的动作 ----
  function guardLocate(ev) {
    var cid = ev && ev.sample ? ev.sample.cid : null;
    var item = cid ? commentById[cid] : null;
    if (!item) {      // 弹幕列表只留最近 100 条：这一条已经滚出去了
      showVersionNote(L("弹幕已不在列表中", "Comment no longer in the list"), 4000);
      return;
    }
    if (commentPanel.classList.contains("collapsed")) setCommentsOpen(true);   // 面板收起着就先展开
    // 「留意」那一页开着时弹幕列表是让位的：切回列表才定位得到（以前抽屉在上、列表在右，两样同时看得见）
    if (guardDrawerOpen) {
      guardDrawerOpen = false;
      drawGuardDrawer();
      drawGuardCapsule();
    }
    commentFollowing = false;       // 不然自动跟随下一条弹幕来时又把视野拉回底部
    var delta = item.getBoundingClientRect().top - commentList.getBoundingClientRect().top
                - commentList.clientHeight / 2;
    commentList.scrollTop += delta;
    item.classList.add("guard-flash");
    setTimeout(function () { item.classList.remove("guard-flash"); }, 1600);
  }

  function guardDismiss(ev) {
    send({ type: "guard_dismiss", ev_id: ev.id });
    delete guardEvents[ev.id];
    drawGuardDrawer();
    scheduleGuardBar();
  }

  // 打开「留意」：弹幕格收着就先展开（这是点出来的，不是自己展开），滚到看得见
  function openGuardDrawer(tab) {
    if (tab) guardTab = tab;
    guardDrawerOpen = !(guardDrawerOpen && !tab);      // 同一个入口再点一次收起；指明页签（点胶囊 / 条）就只展开
    if (guardDrawerOpen && commentPanel.classList.contains("collapsed")) setCommentsOpen(true);
    drawGuardDrawer();
    drawGuardCapsule();
    if (guardDrawerOpen) revealPanel(commentPanel);
  }
  // 弹幕格里「弹幕 / 留意」两项切换
  function showCommentList() {
    if (!guardDrawerOpen) return;
    guardDrawerOpen = false;
    drawGuardDrawer();
    drawGuardCapsule();
    resyncComments();         // 列表让位期间来的弹幕没法滚动，回来时补到最新
  }
  if (commentTabList) commentTabList.addEventListener("click", showCommentList);
  if (commentTabReview) commentTabReview.addEventListener("click", function () {
    if (!guardDrawerOpen) openGuardDrawer();
  });

  if (guardBarMain) guardBarMain.addEventListener("click", function () { openGuardDrawer(); });
  if (guardStateBtn) guardStateBtn.addEventListener("click", function () { openGuardDrawer(); });
  if (guardDrawerClose) guardDrawerClose.addEventListener("click", function () {
    guardDrawerOpen = false;
    drawGuardDrawer();
    drawGuardCapsule();
  });
  if (guardBarSeen) guardBarSeen.addEventListener("click", function () {
    markedSpoke = [];
    markGuardSeen();
    drawGuardBar();
  });
  [[guardTabRecent, "recent"], [guardTabMarked, "marked"]].forEach(function (pair) {
    if (pair[0]) pair[0].addEventListener("click", function () { guardTab = pair[1]; drawGuardDrawer(); });
  });
  [guardReenableBtn, guardReenableCap].forEach(function (btn) {
    if (btn) btn.addEventListener("click", function () { send({ type: "guard_reenable" }); });
  });
  if (guardDrawer) {
    guardDrawer.addEventListener("mousedown", function () { guardPressing = true; });
    window.addEventListener("mouseup", function () {
      guardPressing = false;
      if (guardDrawerDirty) drawGuardDrawer();
    });
  }

  // ---- 弹幕留意卡片展开区里的控件（直播中首页是隐藏的，这些只在待机时用） ----
  if (guardToggle) guardToggle.addEventListener("change", function () {
    send({ type: "guard_set", enabled: guardToggle.checked });
  });
  if (guardBackendSel) guardBackendSel.addEventListener("change", function () {
    syncGuardKeyRow();
    send({ type: "guard_set", backend: guardBackendSel.value });
  });
  if (guardWeak) guardWeak.addEventListener("change", function () {
    send({ type: "guard_set", weak: guardWeak.checked });
  });
  // 「停止时提醒」的开关：值以服务端为准（hello 的 config.flash_remind_enabled、之后的 config 广播）。扳了就发
  // set_flash_remind，服务端存设置、关掉时当场撤下挂着的那几条、再把生效的值广播回来；发不出去（断线）就扳回去
  function setFlashRemind(on) {
    if (flashRemindToggle) flashRemindToggle.checked = !!on;
    // 闪购卡片上的第二行（设计 T8）
    if (flashRemindSummaryEl) {
      flashRemindSummaryEl.textContent = on ? L("停止时提醒：已开启", "Notify when stopped: On") : L("停止时提醒：已关闭", "Notify when stopped: Off");
    }
  }
  var flashRemindMore = document.getElementById("flash-remind-more");
  if (flashRemindMore) details.attach({ key: "flash:remind", btn: flashRemindMore, body: document.getElementById("flash-remind-detail") });
  if (flashRemindToggle) flashRemindToggle.addEventListener("change", function () {
    if (!send({ type: "set_flash_remind", value: flashRemindToggle.checked })) setFlashRemind(!flashRemindToggle.checked);
  });
  if (guardKeySave) guardKeySave.addEventListener("click", function () {
    var key = (guardKeyInput.value || "").trim();
    if (!key) return;
    send({ type: "guard_set", backend: "claude", key: key });
    guardKeyInput.value = "";
  });
  if (guardClearAuto) guardClearAuto.addEventListener("click", function () { send({ type: "guard_clear_auto" }); });
  if (guardDirBtn) guardDirBtn.addEventListener("click", function () { send({ type: "open_guard_dir" }); });

  // 识别延迟时必须让中控看见——假装一切正常比晚几秒报警危险得多
  // 持续提示（电脑休眠过、审计日志写不进去、识别改用 CPU……）：按 id 覆盖，level=clear 去掉。
  // 和 health（识别积压，会被「已追上」覆盖）、notice（几秒后消失）不同：这类状况中控必须
  // 看到，刷新页面也还在（服务端放在 hello 的 config.incidents 里）。
  var incidents = Object.create(null);
  // 带 × 的持续提示：时钟跳变那一条（2026-10-21 用户决定：一场合盖几十次，那条黄条一直挂着关不掉）和
  // 读不到 TikTok 登录那一条（login-unreadable，2026-11-11 用户决定：不打算开那项权限时，它一直挂着关不掉）。
  // 跟服务端 Pipeline.DISMISSABLE_INCIDENTS 是同一份（tests/test_clock_gap_dismiss.py 比对）；别的提示照旧
  // 只由程序自己撤。点 × 是让服务端撤：所有页面、手机同看一起收起，刷新也不再冒出来。时钟：又跳一次服务端会
  // 重新挂出（「本场第 N 次」接着数），10 分钟没再跳服务端也会自己收起。登录：这次运行里同样的观察不再挂出，
  // TikTok 不给流地址、观察变了、程序重开时服务端照常再挂
  var DISMISSABLE_INCIDENTS = ["session:clock_gap", "login-unreadable", "session:crash_resumed", "session:crash_restart", "api_probe",
                                "flash:self_stopped", "flash:gone", "flash:failing", "flash:dialog"];

  // 闪购那四条：句尾一颗「查看」，打开闪购那一格，原因和怎么恢复都在那里的对应行里
  var FLASH_INCIDENTS = ["flash:self_stopped", "flash:gone", "flash:failing", "flash:dialog"];

  function renderIncident(msg) {
    if (!msg || !msg.id) return;
    if (msg.level === "clear") {
      delete incidents[msg.id];
    } else {
      incidents[msg.id] = { level: msg.level || "warn", text: msg.text || "",
                            since: msg.since || msg.ts || 0, ts: msg.ts, recheck: !!msg.recheck,
                            fda: msg.fda || null };
    }
    drawIncidents();
  }

  // 「重新检查」（app/pipeline.py _recheck_browser_login）：「读不到 TikTok 登录」那条在系统没给权限时带
  // recheck，自检「浏览器登录」那一行带「完全磁盘访问权限」那几步时也带（app/selfcheck.py _browser_login_row）。
  // 2026-10-29 新 Mac 上，中控照着做完以后，点「开始翻译」之前没有任何地方告诉他成没成。点了让后端当场重看一次，
  // 结果走 notice；页面上有这个按钮时，从系统设置切回窗口（先离开、再回来）也自动发一次，两次之间至少隔
  // RECHECK_GAP_MS。自动发的带 auto：结果和上一次一样，后端就不再发 notice
  var RECHECK_GAP_MS = 5000;
  var lastRecheckAt = -Infinity;
  var scRecheckShown = false;          // 自检那一行此刻带不带这个按钮（renderSelfcheck 记下）
  var leftWithRecheck = false;         // 按钮在页面上时离开过窗口：回来时自动重查一次

  function sendRecheck(auto) {
    var msg = { type: "recheck_browser_login" };
    if (auto) msg.auto = true;
    if (!send(msg)) return false;
    lastRecheckAt = Date.now();
    return true;
  }

  function recheckButton(cls) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = cls;
    btn.textContent = L("重新检查", "Check Again");
    btn.addEventListener("click", function () { sendRecheck(false); });
    return btn;
  }

  // line 是那条提示的主行：几颗「查看」同屏时读屏靠它分清
  function flashViewButton(line) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn small incident-view";
    btn.textContent = L("查看", "View");
    btn.setAttribute("aria-label", L("查看 " + line, "View " + line));
    btn.addEventListener("click", function () { openFlashPanel(); });
    return btn;
  }

  function recheckOnPage() {
    for (var k in incidents) if (incidents[k].recheck) return true;
    return scRecheckShown;
  }

  function leaveWindow() {
    if (recheckOnPage()) leftWithRecheck = true;
  }

  function backToWindow() {
    if (!leftWithRecheck || !recheckOnPage()) return;
    if (Date.now() - lastRecheckAt < RECHECK_GAP_MS) return;
    if (sendRecheck(true)) leftWithRecheck = false;
  }

  // 「完全磁盘访问权限」那几步旁边的按钮（app/browser_login.py fda_button_lines、fda_open_argvs；app/pipeline.py
  // _open_fda）。2026-10-29 用户照着黄条的文字做不下来，是我们替他打开了那一页、在访达里选中了解释器，他拖进去才
  // 成功。读不到 TikTok 登录那条和自检「浏览器登录」那一行带 fda（{settings|python|terminal: 那一步的那一行
  // 字}）时，按钮接在那一行后面：哪一行只按 fda 给的字整行比对（同 pathOfLine），不从文字里猜；比不上的接在最后，
  // 不丢。fda 只在 macOS 上带，「终端」那一个只在从终端启动时带；表外的键不画。点了只发类型，不带任何路径或参数：
  // argv 在后端写死。按钮名和后端第 2 步、「终端」那一步里叫人去点的名字是同一套（browser_login.FDA_BUTTON_LABELS）
  var FDA_BUTTONS = [
    { key: "settings", type: "open_fda_settings" },
    { key: "python", type: "reveal_python" },
    { key: "terminal", type: "reveal_terminal" },
  ];

  function fdaLabel(key) {
    if (key === "settings") return L("打开系统设置", "Open System Settings");
    if (key === "python") return L("在访达中显示", "Show Python in Finder");
    return L("在访达中显示终端", "Show Terminal in Finder");
  }

  function fdaButton(item, cls) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = cls;
    btn.textContent = fdaLabel(item.key);
    if (item.key === "python") btn.setAttribute("aria-label", L("在访达中显示 Python", "Show Python in Finder"));
    btn.addEventListener("click", function () { send({ type: item.type }); });
    return btn;
  }

  // fda 里认得的那几项（按 FDA_BUTTONS 的顺序）：[{key, type, line}]。fda 不是对象、或一项都不认得时是空的
  function fdaItems(fda) {
    if (!fda || typeof fda !== "object") return [];
    return FDA_BUTTONS.filter(function (b) { return typeof fda[b.key] === "string" && fda[b.key].trim(); })
                      .map(function (b) { return { key: b.key, type: b.type, line: fda[b.key].trim() }; });
  }

  // 把几行字一行一行画进 el（el 是 pre-line：行之间是换行），fda 给了的那一行后面接上它的按钮。
  // 没有 fda 时和整段 textContent 一字不差
  function drawFdaLines(el, lines, fda, cls) {
    var items = fdaItems(fda);
    var placed = {};
    lines.forEach(function (line, i) {
      el.appendChild(document.createTextNode((i > 0 ? "\n" : "") + line));
      items.forEach(function (item) {
        if (placed[item.key] || item.line !== line.trim()) return;
        placed[item.key] = true;
        el.appendChild(fdaButton(item, cls));
      });
    });
    items.forEach(function (item) {
      if (!placed[item.key]) el.appendChild(fdaButton(item, cls));
    });
  }

  window.addEventListener("blur", leaveWindow);
  window.addEventListener("focus", backToWindow);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") leaveWindow();
    else backToWindow();
  });

  // 带上看到的那一条的 ts：这期间又跳了一次的话服务端不收，新的那次中控还没看到。
  // 发出去了才先在本页收起（等服务端的 clear 回来也是同样的结果）；连接断着时发不出去，
  // 就不收——不然这一页看着关掉了，服务端那条还在，重连后又冒出来
  function dismissIncident(id) {
    var item = incidents[id];
    if (!item) return;
    if (!send({ type: "dismiss_incident", id: id, ts: item.ts })) return;
    delete incidents[id];
    drawIncidents();
  }

  // 持续提示照同一个约定（BANNER_FOLD_LINES）：第一行是主行，换行以后都是详情，默认收着——「读不到 TikTok 登录」带完全
  // 磁盘访问权限那几步的那种，读到登录之前一直挂在顶部、直播中也在，全展开 1000 宽下八九行（审查第 1 轮）。持续提示每变
  // 一条整排重画：展开与否按 id 记，重画、文字变了（分钟数每次都变）都保留，撤掉了才忘记（drawIncidents 里的 forget）。
  // 那几步旁边的按钮跟在 fda 给的那几行后面（drawFdaLines）；「重新检查」在详情最后，没有详情的接在主行后面
  function foldIncident(span, id, item, text) {
    var lines = foldLines(text);
    var steps = lines.slice(BANNER_FOLD_LINES);
    var recheck = item.recheck ? recheckButton("incident-recheck") : null;
    if (!steps.length) {
      if (fdaItems(item.fda).length) {
        span.textContent = "";
        drawFdaLines(span, lines, item.fda, "incident-fda");
      }
      if (recheck) span.appendChild(recheck);
      return;
    }
    var rest = document.createElement("div");
    rest.className = "incident-rest";
    drawFdaLines(rest, steps, item.fda, "incident-fda");
    if (recheck) rest.appendChild(recheck);
    span.textContent = lines[0];
    // 带 recheck 的是授权步骤，按钮写「授权」
    span.appendChild(details.attach({ key: "inc:" + id, name: lines[0], body: rest, cls: "banner-more",
                                      word: item.recheck ? L("授权", "Allow") : L("详情", "Details") }));
    span.appendChild(rest);
  }

  function drawIncidents() {
    if (incidentBar) details.keepFocus(redrawIncidents);
    syncHealthCond();      // 说同一件事的健康提示让给持续提示，那条撤掉了再放出来
  }

  function redrawIncidents() {
    details.forget("inc:", Object.keys(incidents).filter(function (k) {
      return foldLines(incidents[k].text).length > BANNER_FOLD_LINES;
    }).map(function (k) { return "inc:" + k; }));
    incidentBar.innerHTML = "";
    var rows = Object.create(null);
    var keys = Object.keys(incidents).sort(function (a, b) {
      return (incidents[a].since || 0) - (incidents[b].since || 0);
    });
    keys.forEach(function (k) {
      var row = document.createElement("div");
      var level = incidents[k].level;
      row.className = "incident " + (level === "error" ? "error" : (level === "info" ? "info" : "warn"));
      // 当数据，不当 HTML；开头自带的 🔴⚠️ 换成按级别画的图标
      var text = stripStatusEmoji(incidents[k].text);
      setIconText(row, barIconFor(level), text);
      if (k === "mlx-ready") row.classList.add("tone-ok");   // GPU 加速装好了：普通的一条，灯画绿
      foldIncident(row.lastChild, k, incidents[k], text);
      boldTitle(row.lastChild);     // 状态行里这一条的标题：冒号前那段（或第一句）
      if (FLASH_INCIDENTS.indexOf(k) !== -1) row.lastChild.appendChild(flashViewButton(foldLines(text)[0]));
      if (DISMISSABLE_INCIDENTS.indexOf(k) !== -1) {
        row.classList.add("dismissible");
        var closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "incident-close";
        closeBtn.title = L("关闭", "Close");
        closeBtn.setAttribute("aria-label", L("关闭", "Close"));
        closeBtn.appendChild(iconEl("xmark"));
        closeBtn.addEventListener("click", function () { dismissIncident(k); });
        row.appendChild(closeBtn);
      }
      incidentBar.appendChild(row);
      rows[k] = row;
    });
    lockCommandsIn(incidentBar);
    incidentBar.classList.toggle("hidden", keys.length === 0);
    // 状态行：每一条持续提示各算一条（id 是 "incident:" + key）。整组重画：已经不在的撤掉，还在的换成新画的这一块
    // （不算新的一条，次序不变）。级别照它自己的：error 出问题、info 普通、其余要留意
    conds.removePrefix("incident:", keys.map(function (k) { return "incident:" + k; }));
    keys.forEach(function (k) {
      var lv = incidents[k].level;
      // 「电脑休眠了约 N 分钟」说的是过去的事：状态行里算普通的一条（排在要留意的后面）。只改它在状态行里的级别和次序，
      // 出现、消失、能不能关照旧
      if (k === "session:clock_gap") lv = "info";
      conds.set("incident:" + k, lv === "error" ? "fail" : lv === "info" ? "info" : "attn", { node: rows[k] });
    });
    // 同一句话只说一遍：状态横幅（U6）和页脚正在显示的服务端提示（改发 Google 时后端 notice 和持续提示各发
    // 一次，U2）跟顶部这几条一字不差时让给顶部
    syncBannerCover();
    if (footerNote && footerNote.server && incidentSaying(footerNote.text)) endFooterNote();
  }

  function renderHealth(msg) {
    // 识别延迟（两级）只对正在进行的这一场成立；停止或出错回到首页后，
    // 晚到的一条不该再把它揭开
    if (msg.level === "ok" || !streamActive) {
      healthBar.classList.add("hidden");
      details.forget("health");
      syncHealthCond();
      return;
    }
    details.keepFocus(function () { drawHealth(msg.level, stripStatusEmoji(msg.text || "")); });
    healthBar.classList.remove("hidden");
    healthBar.classList.toggle("degraded", msg.level === "degraded");
    healthBehindSec = Math.round(Number(msg.backlog_sec) || 0);
    syncHealthCond();
  }

  // 照同一个约定（BANNER_FOLD_LINES）：第一行是主行，换行以后都是详情
  function drawHealth(level, text) {
    var lines = foldLines(text);
    healthMain = lines[0] || "";
    setIconText(healthBar, barIconFor(level), healthMain);
    var span = healthBar.lastChild;
    if (lines.length > BANNER_FOLD_LINES) {
      var rest = document.createElement("div");
      rest.className = "incident-rest";
      rest.textContent = lines.slice(BANNER_FOLD_LINES).join("\n");
      span.appendChild(details.attach({ key: "health", name: healthMain, word: L("详情", "Details"),
                                        body: rest, cls: "banner-more", sig: healthMain.replace(/\d+/g, "") }));
      span.appendChild(rest);
    } else {
      details.forget("health");
    }
    boldTitle(span);
  }

  // 有没有哪条持续提示的主行和这一行一字不差（识别连续出错、改用 CPU 时后端两种都发）
  function incidentMainIs(main) {
    return !!main && Object.keys(incidents).some(function (k) {
      return mainLine(stripStatusEmoji(incidents[k].text)) === main;
    });
  }

  // 状态行里「语音识别：延迟 N 秒」那一条：落后（lagging）要留意，降级（degraded）出问题。显示、隐藏照旧由上面和收起它的几处切 .hidden；
  // 取景框右角的「无延迟 / 延迟 N 秒」跟着同一份（paintFrameCorner）
  // 某条持续提示的主行和它一字不差时，状态行里只留那一条：#health-bar 没有 .cond，样式不画它
  // （style.css `.cond-list > .health-bar:not(.cond)`）；它的 .hidden 不动，右角照旧看它
  var healthBehindSec = 0;
  var healthMain = "";
  function syncHealthCond() {
    if (incidentMainIs(healthMain)) conds.remove("health");
    else mirrorCond("health", healthBar, healthBar.classList.contains("degraded") ? "fail" : "attn");
    paintFrameCorner();
  }

  // 首页的违禁词监控状态。词表默认为空，用户不看到这个就不知道要去配
  // 「最近直播间」：按用户要求只显示主播名字，不铺一长串地址。点一下就把
  // 地址填进输入框并开始——中控启动后不必每次重新粘。空列表整块隐藏。
  // 存一份供换主播面板的最近直播间列表复用（renderSwitchRecentList）——
  // 两个面板显示同一份数据，但点击行为完全不同（这里直接开始，那边只武装）
  var recentRoomsEntries = [];

  function renderRecentRooms(entries) {
    recentRoomsEntries = Array.isArray(entries) ? entries : [];
    if (recentRooms && recentList) {
      recentList.innerHTML = "";
      if (!recentRoomsEntries.length) {
        recentRooms.classList.add("hidden");
      } else {
        recentRoomsEntries.forEach(function (e) {
          if (!e || !e.streamer || !e.url) return;
          var chip = document.createElement("button");
          chip.className = "recent-chip handle";    // 账号用等宽字（.handle，同换主播面板里的最近直播间）
          chip.type = "button";
          markName(chip);                           // 整个 chip 只有主播名；title 仍要双语（R7：自己的属性不豁免）
          chip.textContent = "@" + e.streamer;      // textContent：主播名当数据，不当 HTML
          chip.title = L("开始翻译 @" + e.streamer, "Start with @" + e.streamer);
          chip.addEventListener("click", function () {
            roomInput.value = e.url;                // 地址在背后填好，界面上只见主播名
            // 「下拉显示什么就发什么」：本页手动改过品牌下拉就沿用当前值，
            // 不管点的是哪个主播的 chip；没改过才按这个主播记住的品牌刷新
            // （brandForChipClick，见 web/brand.js）。这里不再走
            // onRoomInputChanged/brandStateAfterRoomInput——那条规则是给
            // 「敲键盘改地址」用的，chip 点击是另一套规则。主播名过
            // streamerFromInput 而不是直接用 e.streamer：后者是 URL 里的原始
            // 大小写（provenance.streamer_of 不转小写），brandState.streamer
            // 要和「手打输入」那条路径存的值大小写一致，否则点完 chip 再手打
            // 同一个主播会被误判成「换了主播」
            var decision = brandForChipClick(brandState, streamerFromInput(e.url),
              brandSel ? brandSel.value : "", brandsMap);
            brandState = decision.state;
            if (brandSel) selectBrand(brandSel, decision.brand);
            startStream();
          });
          recentList.appendChild(chip);
        });
        lockCommandsIn(recentList);
        recentRooms.classList.remove("hidden");
      }
    }
    renderSwitchRecentList();
  }

  // 两段式确认，做法同更新条的「更新」（resetUpdateBtn/updateBtn 那一对）：
  // 第一次点只改文案、6 秒后自动复位，第二次点在窗口内才真的发送。这份列表
  // 是「一键开始」的唯一数据来源，误触清空的代价不小，原来一点就清、连按钮
  // 本身还是最显眼的系统蓝，是最容易被误触的地方之一（pm.md #5）
  function resetRecentClear() {
    if (recentClearConfirmTimer) clearTimeout(recentClearConfirmTimer);
    recentClearConfirmTimer = null;
    if (recentClear) {
      delete recentClear.dataset.confirm;
      recentClear.textContent = L("清空", "Clear History");
    }
  }
  if (recentClear) {
    recentClear.addEventListener("click", function () {
      if (recentClear.dataset.confirm !== "1") {
        recentClear.dataset.confirm = "1";
        recentClear.textContent = L("确认清空", "Clear?");
        recentClearConfirmTimer = setTimeout(resetRecentClear, 6000);
        return;
      }
      resetRecentClear();
      send({ type: "clear_recent_rooms" });     // 服务端清空并广播空列表回来
    });
  }

  // 磁盘空间卡：展开时才向服务端要盘点（要 walk 几十 GB 的缓存目录），
  // 勾选后「删除」先弹确认，列出每一项和体积——删的是几 GB 的模型和
  // 合规证据，没有回头路
  var diskItems = [];

  function humanSize(n) {
    if (n == null) return "";
    if (n >= 1024 * 1024 * 1024) return (n / 1073741824).toFixed(1) + " GB";
    if (n >= 1024 * 1024) return (n / 1048576).toFixed(0) + " MB";
    return Math.max(1, Math.round(n / 1024)) + " KB";
  }

  function renderDisk(info) {
    if (!diskList || !info) return;
    diskItems = Array.isArray(info.items) ? info.items : [];
    var total = 0;
    diskItems.forEach(function (it) { total += it.size || 0; });
    var models = humanSize(total);
    // 合计在展开后的第一行；读不到剩余量时才写进这一行的摘要
    diskSummary.textContent = info.free != null ? L("剩余 " + humanSize(info.free), humanSize(info.free) + " left")
      : L("模型与日志 " + models, "Models and logs " + models);
    diskSummary.title = diskSummary.textContent;   // 摘要被截断时补全文，见 designer.md #6
    diskTotal.classList.toggle("hidden", !diskItems.length);
    diskTotalSize.textContent = models;
    if (!diskItems.length) {
      diskNote(L("暂无可管理的项目", "No items"));
      syncDiskButton();
      return;
    }
    details.keepFocus(function () {
      diskList.innerHTML = "";
      diskItems.forEach(function (it) { diskList.appendChild(diskRow(it)); });
    });
    syncDiskButton();
  }
  // 列表的位置只写一句：计算中、没有东西
  function diskNote(text) {
    diskList.innerHTML = "";
    diskList.appendChild(statusLine(document, { tone: "", name: text }));
  }
  // 一项：勾选框、名称、大小（正在用的多一个标签），下面一句小字；整块是 <label>，点哪都勾得上。
  // 审计日志和识别音频片段（it.detail）行尾有箭头，放在 <label> 外面，点它不勾选
  function diskRow(it) {
    var row = document.createElement("div");
    row.className = "disk-item role-" + it.role;
    var pick = document.createElement("label");
    pick.className = "disk-pick";
    var box = document.createElement("input");
    box.type = "checkbox";
    box.value = it.id;
    box.disabled = it.role === "in_use";
    box.addEventListener("change", syncDiskButton);
    pick.appendChild(box);
    function put(cls, text) {
      var el = document.createElement("span");
      el.className = cls;
      el.textContent = text;                       // textContent：模型名当数据，不当 HTML
      pick.appendChild(el);
      return el;
    }
    var name = put("disk-name", it.label);
    // 模型（hf/ollama）的标签是模型名，按名字标；日志两项（kind=logs）和识别音频片段（kind=evidence）
    // 的标签是后端写的界面句子，要能换成英文——按 kind 分，不加新字段（spec §6、§17 第 6 条）
    if (it.kind !== "logs" && it.kind !== "evidence") markName(name);
    if (it.role === "in_use") put("disk-role", L("使用中", "In use"));
    put("disk-size", humanSize(it.size));
    put("disk-note", it.note || "");
    row.appendChild(pick);
    if (it.detail && it.detail.length) {
      var body = document.createElement("div");
      row.appendChild(details.attach({ key: "disk:" + it.id, name: it.label, body: body }));
      details.fill("disk:" + it.id, it.detail);
      row.appendChild(body);
    }
    return row;
  }

  function diskSelected() {
    var out = [];
    diskList.querySelectorAll("input[type=checkbox]:checked").forEach(function (b) {
      out.push(b.value);
    });
    return out;
  }

  function syncDiskButton() {
    if (!diskDelete) return;
    var ids = diskSelected();
    var bytes = 0;
    diskItems.forEach(function (it) { if (ids.indexOf(it.id) !== -1) bytes += it.size || 0; });
    diskDelete.disabled = ids.length === 0 || commandsLocked();
    diskDelete.textContent = ids.length
      ? L("删除 " + humanSize(bytes), "Delete " + humanSize(bytes)) : L("删除", "Delete");
  }

  if (diskHead) {
    diskHead.addEventListener("click", function () {
      var open = diskBody.classList.contains("hidden");
      setRowOpen(diskHead, diskBody, open);
      if (open) {
        diskTotal.classList.add("hidden");
        diskNote(L("计算中", "Calculating…"));
        send({ type: "disk_inventory" });
      }
    });
  }
  if (diskDelete) {
    diskDelete.addEventListener("click", function () {
      var ids = diskSelected();
      if (!ids.length) return;
      var bytes = 0;
      var lines = diskItems.filter(function (it) { return ids.indexOf(it.id) !== -1; })
        .map(function (it) {
          bytes += it.size || 0;
          var parts = [it.label].concat(it.count ? [it.count] : [], [humanSize(it.size)]);   // 几个文件、含不含本场：删之前要看到
          return "· " + parts.join(L("，", ", "));
        });
      var size = humanSize(bytes);
      if (!window.confirm(LN(lines.length, "删除 " + lines.length + " 项（" + size + "）？\n此操作无法撤销。\n\n",
                             "Delete 1 item (" + size + ")?\nThis can’t be undone.\n\n",
                             "Delete " + lines.length + " items (" + size + ")?\nThis can’t be undone.\n\n") +
                          lines.join("\n"))) return;
      diskDelete.disabled = true;
      diskDelete.textContent = L("删除中", "Deleting…");
      send({ type: "disk_delete", ids: ids });
    });
  }

  // ---- 手机同看卡片（#share-card）----
  // 状态 1/2/3/6/7 的文案是这里用结构化字段（url/viewers/ips/ambiguous）拼出来的；
  // 状态 4/5/8（没读到局域网地址 / 端口被占用，带原始报错 / 二维码生成失败）用的是
  // server.viewer.note（短状态）和 note_detail（详情，一行一条）——那几句话依赖后端才知道的事实
  // （真实的 OSError 文本、qr.encode 是否抛了异常），前端原样显示，不二次改写、不重新猜一遍原因（规则八）。
  var shareOn = false;        // 上一次渲染出来的开关状态，用来判定「刚打开」（A8 一次性提示）
  var shareLastIp = null;     // 上一次渲染用的局域网地址，用来判定「地址变了」（A9）
  var shareLastUrl = null;    // url 变了（如换了链接）就重置用户手选的候选地址
  var shareSelectedIp = null; // 多地址时（A10）用户点选的那个，默认跟 state.ip 一致
  var lastShareState = null;

  // 把 state.url 里的 host 换成另一个候选地址，端口和 #k=token 原样保留——
  // 手机同看不下发裸 token，只下发拼好的完整 URL，多地址靠字符串替换而不是重新拼接
  function buildViewerUrl(url, ip) {
    if (!url || !ip) return url || "";
    return url.replace(/^(https?:\/\/)[^/:#?]+(:\d+)?/, function (m, proto, port) {
      return proto + ip + (port || "");
    });
  }

  function fallbackCopyText(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) { /* 复制失败不影响同看本身 */ }
    document.body.removeChild(ta);
  }
  function copyShareUrl(text) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () { fallbackCopyText(text); });
    } else {
      fallbackCopyText(text);
    }
  }

  // 本机有多个网络地址（A10）：列出全部候选，点了就用那个地址重画二维码/URL
  function drawShareIpList(ips, activeIp) {
    if (!shareIpList) return;
    shareIpList.innerHTML = "";
    ips.forEach(function (ip) {
      var li = document.createElement("li");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "share-ip-btn" + (ip === activeIp ? " active" : "");
      btn.textContent = ip;            // 地址当数据，不当 HTML
      btn.disabled = commandsLocked(); // 和本机后台断开时点了也发不出去（断线两段）
      btn.addEventListener("click", function () {
        shareSelectedIp = ip;
        if (lastShareState) renderShare(lastShareState);   // 先改文字，给个即时反馈
        // 二维码是服务端按 ip 生成的矩阵，光改前端的 URL 文本对不上——真正把
        // 二维码换成这个地址的，要让后端用它重新 qr.encode 一遍（app/pipeline.py
        // 的 _pick_viewer_ip），下一条 viewer 广播回来才是文字与二维码一致的那份
        send({ type: "viewer_pick_ip", ip: ip });
      });
      li.appendChild(btn);
      shareIpList.appendChild(li);
    });
  }

  // 顶栏按钮只反映「同看是否打开」这一件事，跟面板本身是否展开无关——
  // 中控可能收起面板但没关同看，这时按钮要接着显示「已开启」
  // 有人在看时写人数（shareButtonText，web/live-ui.js）；文字写进 #share-btn-text，
  // 不再整段覆盖按钮（按钮里还有图标和窄窗口用的人数）
  // 小格上的状态字（窗口 1200px 起露出）：已关闭 / 已开启 / N 人观看 / 无法开启（failed：刚才点了开始、没开成）；人数（860–1199px 露出）照旧是 #share-btn-count
  var shareChipState = document.getElementById("share-chip-state");
  function updateShareBtn(on, viewers, failed) {
    if (!shareBtn) return;
    var label = shareButtonText(on, viewers, failed);
    if (shareBtnText) shareBtnText.textContent = label.text;
    if (shareBtnCount) {
      shareBtnCount.textContent = label.count;
      shareBtnCount.classList.toggle("hidden", !label.count);
    }
    shareBtn.classList.toggle("on", on);
    shareBtn.classList.toggle("fail", !!failed);
    var off = failed ? L("无法开启", "Couldn’t turn on") : L("已关闭", "Off");
    var n = Math.floor(Number(viewers));
    if (shareChipState) {
      shareChipState.textContent = !on ? off : n > 0 ? L(n + " 人观看", n + " watching") : L("已开启", "On");
    }
    // 首页「手机同看」卡片：已开启 · N 人观看（设计 T1；没人看时只写已开启）/ 已关闭 / 无法开启，和小格、面板同一组词
    paintTile(shareTile, shareTileLamp, shareTileState, on ? "on" : failed ? "fail" : "",
              !on ? off : n > 0 ? L("已开启 · " + n + " 人观看", "On · " + n + " watching") : L("已开启", "On"));
  }
  updateShareBtn(false, 0);   // 页面刚加载：小格上先写「已关闭」，收到同看的状态再改


  // 手机同看开着时：谁能看到、外出时停止这一句常驻在面板顶部，也写进顶栏按钮的悬停说明。走的是明文 http，
  // 同一个 Wi-Fi 里的人都有可能看到字幕和弹幕。每次启动都是关的，要手动打开（app/viewer_share.py）。
  // 文字没变就不重写 DOM，读屏软件不会重复念
  function updateShareNote(on) {
    var sentence = L(
      "同一 Wi-Fi 内的人可能看到，外出时建议停止",
      "May be visible on this Wi-Fi. Stop sharing when away.");
    var btnTitle = on ? sentence : L("手机同看", "Phone Viewing");
    if (shareBtn && shareBtn.title !== btnTitle) shareBtn.title = btnTitle;
    if (!shareLiveNote) return;
    var want = on ? sentence : "";
    if (shareLiveNote.textContent !== want) shareLiveNote.textContent = want;
    shareLiveNote.classList.toggle("hidden", !on);
  }

  // 状况行：灯 + 二维码 + 短状态 +「详情」。kind 是哪一种（"ip" 没读到地址、"qr" 二维码没画出来），空串 = 没事，收掉
  function paintShareStatus(kind, text, detail) {
    if (!shareStatus) return;
    shareStatus.classList.toggle("hidden", !kind);
    shareStatusValue.textContent = kind ? text : "";
    details.fill("share:note", kind && detail ? String(detail).split("\n") : [], kind);
  }

  // 没开成的原因：详情最上面几行，平时没有
  function paintShareFail(detail) {
    if (!shareFailDetail) return;
    shareFailDetail.classList.toggle("hidden", !detail);
    shareFailDetail.textContent = detail || "";
  }

  function renderShare(state) {
    if (!shareToggle || !state) return;
    lastShareState = state;
    var on = !!state.on;
    var justOpened = on && !shareOn;
    var failed = !on && !!state.note_detail;   // 关着而带着详情：刚才点了开始、没开成（app/viewer.py off_state）
    updateShareBtn(on, state.viewers, failed);
    updateShareNote(on);

    // 和顶栏按钮、首页卡片（updateShareBtn）同一组词，别再各写各的（pm.md #3）。字没变就不重写，读屏不重复念
    var stateText = on ? L("已开启", "On") : failed ? L("无法开启", "Couldn’t turn on") : L("已关闭", "Off");
    if (shareState.textContent !== stateText) shareState.textContent = stateText;
    shareState.className = "share-state " + (on ? "on" : failed ? "fail" : "off");
    if (shareLamp) shareLamp.className = "lamp" + (on ? " on" : failed ? " fail" : "");
    paintShareFail(failed ? state.note_detail : "");
    shareDesc.classList.toggle("hidden", on);     // 开着以后由 #share-live-note 那一行接替
    shareToggle.classList.toggle("hidden", on);   // 打开后靠卡片里的「关闭」按钮，不重复放一个

    if (state.url !== shareLastUrl) {
      shareSelectedIp = null;   // 链接变了（换了链接/重新打开）：候选地址的手选状态失效
      shareLastUrl = state.url;
    }

    if (!on) {
      shareBody.classList.add("hidden");
      // 没开成（状态 5：端口被占）时 note 是「无法开启」，已经写在标题行和卡片上，这一行照旧写未开启的说明
      shareDesc.textContent = (!failed && state.note) ||
        L("手机仅可查看，需连接同一 Wi-Fi", "View only for phones on the same Wi-Fi");
      paintShareStatus("");
      shareLastIp = null;
      shareOn = false;
      return;
    }

    shareBody.classList.remove("hidden");

    if (!state.ip) {
      // 状态 4：没读到局域网地址，没有二维码
      paintShareStatus("ip", state.note || L("无法读取网络地址", "Can’t read the network address"), state.note_detail);
      if (shareLinkNote) shareLinkNote.classList.add("hidden");
      shareUrl.textContent = "";
      shareQr.classList.add("hidden");
      shareIpList.classList.add("hidden");
      shareCount.textContent = "";
    } else {
      var activeIp = shareSelectedIp || state.ip;
      var url = buildViewerUrl(state.url, activeIp) || state.url || "";
      var n = state.viewers || 0;
      var max = state.max_viewers || 12;
      shareUrl.textContent = url;      // 大号可选中：用户可以直接长按复制，不必点按钮
      if (shareLinkNote) shareLinkNote.classList.remove("hidden");   // 「持有链接即可查看，请勿转发」：有链接就一直在
      shareCount.textContent = L("观看人数　" + n + " / " + max, "Watching: " + n + " of " + max);

      var ok = (typeof renderQR === "function") && renderQR(shareQr, state.qr_rows, 220);
      shareQr.classList.toggle("hidden", !ok);
      // 状态 8：二维码没能生成。只有后端也说没生成（qr_rows 是空的）时 note 才是这一句
      if (ok) paintShareStatus("");
      else paintShareStatus("qr", (!state.qr_rows && state.note) || L("无法生成", "Couldn’t create"), state.note_detail);

      if (state.ambiguous && Array.isArray(state.ips) && state.ips.length > 1) {
        shareIpList.classList.remove("hidden");
        drawShareIpList(state.ips, activeIp);
      } else {
        shareIpList.classList.add("hidden");
      }
    }

    // A9：地址变了。只在「已经打开着」的连续期间比较，刚打开的这一次不算「变了」
    if (shareLastIp && state.ip && state.ip !== shareLastIp) {
      shareAddrChanged.textContent = L("链接已变更，手机需重新扫码", "Link changed. Phones need to scan the new QR code.");
      shareAddrChanged.classList.remove("hidden");
    } else {
      shareAddrChanged.classList.add("hidden");
    }
    if (state.ip) shareLastIp = state.ip;

    // A8：系统可能弹出的网络权限确认框写在「详情」里（#share-help，开没开都能展开）。
    // 从关到开的这一刻照旧把面板滚回顶上
    if (justOpened && sharePanel) sharePanel.scrollTop = 0;
    shareOn = on;
  }

  // ---- 顶栏浮层的共用开合 ----
  // 浮层互斥（打开一个就关掉其余所有）；位置按触发按钮右边缘算（popoverRight）；aria-expanded 跟着走。
  // 关闭的途径：按钮再点一次、×、Esc、点浮层外。不在窗口失焦（blur/focusout）时
  // 关——中控要切到浏览器复制新主播的地址再回来粘，浮层得还在
  function isPopoverOpen(panel) { return !!panel && !panel.classList.contains("hidden"); }
  // 登记表：每一项 {panel, trigger, close, isOpen}。互斥、窗口缩放时重新定位、点外面关、Esc 都遍历这张表，
  // 加一个浮层只在这里登记一行，不再到四处去补硬编码。close 存函数本身：closeSwitchPanel 还要清定时器。
  // isOpen 缺省就是看 .hidden。登记的顺序就是 Esc 的先后（同一时刻只会开着一个，顺序只是兜底）
  var popovers = [];
  function registerPopover(panel, trigger, close, isOpen) {
    if (!panel) return;
    popovers.push({ panel: panel, trigger: trigger, close: close,
                    isOpen: isOpen || function () { return isPopoverOpen(panel); } });
  }
  // 整列面板（.sheet：换主播、手机同看；.dock：首页上一场报警那一列）和贴着控件的浮层（.pop-anchored：「字幕译成」下面的提示；
  // .menu：面板的「⋯」菜单）位置由样式定，不按按钮算
  function placePopover(entry) {
    if (!entry.isOpen() || !entry.trigger) return;
    var cls = entry.panel.classList;
    if (cls.contains("sheet") || cls.contains("pop-anchored") || cls.contains("menu") || cls.contains("dock")) return;
    var r = entry.trigger.getBoundingClientRect();
    entry.panel.style.right = popoverRight(r.right, window.innerWidth, entry.panel.offsetWidth, 12) + "px";
  }
  function popoverEntry(panel) {
    for (var i = 0; i < popovers.length; i++) if (popovers[i].panel === panel) return popovers[i];
    return null;
  }
  // 关掉 panel 以外的所有浮层
  function closeOtherPopovers(panel) {
    popovers.forEach(function (p) {
      if (p.panel === panel) return;
      // 包着这个面板的浮层（首页整列报警面板里的「⋯」菜单）不能被它自己的菜单关掉
      if (panel && p.panel && p.panel.contains(panel)) return;
      p.close();
    });
  }
  function showPopover(panel, trigger) {
    closeOtherPopovers(panel);
    panel.classList.remove("hidden");
    if (trigger) trigger.setAttribute("aria-expanded", "true");
    var entry = popoverEntry(panel);
    if (entry) placePopover(entry);
  }
  function hidePopover(panel, trigger) {
    if (!panel) return;
    panel.classList.add("hidden");
    if (trigger) trigger.setAttribute("aria-expanded", "false");
  }
  window.addEventListener("resize", function () {
    popovers.forEach(placePopover);
  });
  // 捕获阶段：浮层里的按钮自己的 click 照常触发；点在触发按钮上不算「外面」，
  // 交给按钮自己的切换（否则这里先关、按钮的 click 又打开）
  document.addEventListener("pointerdown", function (e) {
    var t = e.target;
    popovers.forEach(function (p) {
      if (p.isOpen() && !p.panel.contains(t) && !(p.trigger && p.trigger.contains(t))) p.close();
    });
  }, true);

  // 停靠栏标题行的「⋯」菜单（报警菜单：清空报警；弹幕菜单：清空弹幕）：贴着按钮往下开，开合登记在这张表里
  // （点外面、Esc、互斥）。菜单里点完那一下（清空）就收起
  var panelMenus = [];
  function bindPanelMenu(btn, menu) {
    if (!btn || !menu) return;
    function close() { hidePopover(menu, btn); }
    btn.addEventListener("click", function () {
      if (isPopoverOpen(menu)) close(); else showPopover(menu, btn);
    });
    registerPopover(menu, btn, close);
    panelMenus.push(close);
  }
  function closePanelMenus() { panelMenus.forEach(function (close) { close(); }); }
  bindPanelMenu(document.getElementById("alert-menu-btn"), document.getElementById("alert-menu"));
  bindPanelMenu(document.getElementById("comment-menu-btn"), document.getElementById("comment-menu"));

  // 打开时焦点挪进面板本身（tabindex="-1"，不滚动，不画焦点框）：整列面板在 DOM 里排在停靠栏后面，离 #share-btn 很远，
  // 不挪的话键盘用户要 Tab 过整个字幕区和停靠栏才进得去。挪到面板本身而不是某个按钮：鼠标点开的人不会看到一圈焦点环。
  // Esc 关掉时焦点照旧回到 #share-btn（浮层登记表）
  function openSharePanel() {
    if (!sharePanel) return;
    // 首页没有手机小格（样式藏着）：万一点到，等于选中「手机同看」卡片（面板这时在卡片的展开区里，不是浮层）
    if (homePlaced) {
      if (tileSel !== "share") setTileSel("share");
      return;
    }
    showPopover(sharePanel, shareBtn);
    focusPanel(sharePanel);
  }
  function focusPanel(panel) {
    if (panel && typeof panel.focus === "function") panel.focus({ preventScroll: true });
  }
  // 顶栏按钮只管面板的展开/收起，不碰同看开关本身——同看是否广播局域网端口
  // 完全由卡片里的「打开/关闭」决定，两件事故意分开，收起面板不应该顺手断掉正在看的手机
  if (shareBtn && sharePanel) {
    shareBtn.addEventListener("click", function () {
      if (sharePanelSheetOpen()) closeSharePanel(); else openSharePanel();
    });
  }
  if (shareToggle) {
    shareToggle.addEventListener("click", function () {
      send({ type: "viewer_share", on: true });
    });
  }
  if (shareClose) {
    shareClose.addEventListener("click", function () {
      send({ type: "viewer_share", on: false });
      // 浮层也一起收起：点「停止同看」的人是要结束同看（首页时面板在卡片的展开区里，不收卡片，见 closeSharePanel）
      closeSharePanel();
    });
  }
  // 卡片右上角的 ×：只收起面板，不发 viewer_share——跟上面「停止同看」故意
  // 是两个控件，别把两件事并回一个按钮（pm.md #3；closeSharePanel 给 Esc 复用）。
  // 首页时面板是「手机同看」卡片展开区里的普通一块，不是浮层：没有「收起面板」这回事（Esc、点外面、开别的浮层、
  // 「停止同看」都走到这里，一概不收；卡片自己开合），× 也藏着（placeMovables）
  function closeSharePanel() {
    if (homePlaced) return;
    hidePopover(sharePanel, shareBtn);
  }
  // 直播中那张整列面板开着（首页时它在展开区里，不算浮层开着）
  function sharePanelSheetOpen() { return !homePlaced && isPopoverOpen(sharePanel); }
  if (shareCollapse) {
    shareCollapse.addEventListener("click", closeSharePanel);
  }
  if (shareCopy) {
    shareCopy.addEventListener("click", function () {
      copyShareUrl(shareUrl.textContent);
    });
  }
  if (shareRotate) {
    shareRotate.addEventListener("click", function () {
      var n = (lastShareState && lastShareState.viewers) || 0;
      // 状态 6：换链接确认——发出去的旧链接立刻失效，在看的手机全部断开重扫。
      // 文案来自服务端 viewer 载荷的 rotate_confirm（唯一出处是 app/viewer.py
      // 的 NOTE_ROTATE_CONFIRM），这里只补上当下人数，不再自己存一份重复文案。
      // 兜底与后端 NOTE_ROTATE_CONFIRM 同一句；英文用不变形的句式：{n} 到这里才填，后端选不了单复数
      var tmpl = (lastShareState && lastShareState.rotate_confirm) ||
        L("更换链接？\n原链接将失效，正在观看的手机（{n} 台）将断开，需重新扫码。",
          "Create a new link?\nThe current link stops working. Phones watching now ({n}) will be disconnected and need to scan the new QR code.");
      if (!window.confirm(tmpl.replace("{n}", String(n)))) return;
      send({ type: "viewer_rotate" });
    });
  }

  // ---- 换主播 ----
  // 直播中不停止监听、直接改听另一个主播。两段式确认的状态机在 web/switch.js
  // （可测，tests/switch.test.mjs 钉住规则），这里只管 DOM：面板开合、最近
  // 直播间 chip、品牌/主播语言的回显、拼包发送。
  var switchArmState = initialSwitchState();
  var switchResetTimer = null;

  // 当前正在监听的主播名，和顶栏「直播中 · @A」取的是同一个来源
  // （config.room_url，经 streamerFromInput 提取）
  function currentStreamerName() {
    return streamerFromInput(roomInput.value);
  }

  function clearSwitchResetTimer() {
    if (switchResetTimer) clearTimeout(switchResetTimer);
    switchResetTimer = null;
  }

  function showSwitchError(text) {
    if (!switchError) return;
    switchError.textContent = text;
    switchError.classList.remove("hidden");
  }
  function clearSwitchError() {
    if (!switchError) return;
    switchError.textContent = "";
    switchError.classList.add("hidden");
  }

  function renderSwitchButton() {
    if (!switchConfirmBtn) return;
    var label = switchButtonLabel(switchArmState, currentStreamerName());
    // 外面再套一个 span（写法同「当前」那颗 chip）：.btn 是 inline-flex，句子被 .handle 切成几段时，
    // 每一段会各自成一栏（账号被挤成窄窄几行）；套一层后整句仍是一个 flex 项
    var confirmText = document.createElement("span");
    setTextWithHandle(confirmText, label.text, [switchArmState && switchArmState.target, currentStreamerName()]);
    switchConfirmBtn.textContent = "";
    switchConfirmBtn.appendChild(confirmText);
    // 发出去的「开始」还没等到服务器接管（pendingStart 非空）时也保持禁用：
    // 换主播面板只在直播中/连接中才能打开，这时唯一可能在途的 pendingStart
    // 只会是换主播自己刚发的那条（开始面板此刻已经隐藏，发不出新的）
    switchConfirmBtn.disabled = label.disabled || !!pendingStart || commandsLocked();   // 和本机后台断开时也不能点（断线两段）
    // 第二下（「确认换到 @B」）武装着：红字红边（同清空那套两下确认，style.css .btn[data-confirm="1"]）
    if (switchArmState && switchArmState.armed && switchArmState.target && !label.disabled) switchConfirmBtn.dataset.confirm = "1";
    else delete switchConfirmBtn.dataset.confirm;
  }

  // 输入框变化：只「武装」第一步，绝不直接发送（见 web/switch.js）。品牌
  // 默认值的刷新规则和开始面板「敲键盘改地址」那一路一致
  // （brandStateAfterRoomInput），只是认的是换主播面板自己这份 state 和输入框——
  // 这里换的是「要听谁」（@B），不是「正在听谁」（@A），两份状态不能混。
  // chip 点击走 armSwitchFromChip，规则不同（见其注释）
  function armSwitchFromInput() {
    var streamer = streamerFromInput(switchInput.value);
    switchArmState = armSwitch(streamer, currentStreamerName(), Date.now());
    switchBrandState = brandStateAfterRoomInput(switchBrandState, streamer);
    applySwitchDefaultBrand();
    clearSwitchError();
    renderSwitchButton();
    startSwitchResetTimer();
  }

  // 最近直播间 chip：同样只「武装」，不直接发送，但品牌那部分不能复用
  // brandStateAfterRoomInput——那条规则一遇到「主播变了」就清 touched，点
  // chip 换主播必然「变了」，手动选的品牌会被立刻冲掉。这里和开始面板的
  // chip 一样走「下拉显示什么就发什么」（brandForChipClick，见
  // web/brand.js）：本页手动改过换主播面板的下拉就沿用当前值，没改过才按
  // 这个 chip 对应主播记住的品牌刷新
  function armSwitchFromChip(streamer) {
    switchArmState = armSwitch(streamer, currentStreamerName(), Date.now());
    var decision = brandForChipClick(switchBrandState, streamer,
      switchBrandSel ? switchBrandSel.value : "", brandsMap);
    switchBrandState = decision.state;
    if (switchBrandSel) selectBrand(switchBrandSel, decision.brand);
    clearSwitchError();
    renderSwitchButton();
    startSwitchResetTimer();
  }

  // 6 秒未确认自动复位：不能只靠 shouldConfirmSwitch 兜底判断——不然过期后
  // 按钮文案会一直停在「确认换到…」，看着像还能点，实际点了也没反应。
  // 复位只解除武装、保留目标（expireSwitchState），按钮回到可点的「换到 @B」
  function startSwitchResetTimer() {
    clearSwitchResetTimer();
    if (!switchArmState.armed) return;
    switchResetTimer = setTimeout(function () {
      switchArmState = expireSwitchState(switchArmState, Date.now() + SWITCH_ARM_MS);
      renderSwitchButton();
    }, SWITCH_ARM_MS);
  }

  // 最近直播间 chip：数据同开始面板（renderRecentRooms 存的 recentRoomsEntries），
  // 但点击行为不同——这里只填入并武装，绝不直接开始，直播中误触一下不该立刻断流。
  // 当前正在监听的那个主播标「当前」且不可点。
  function renderSwitchRecentList() {
    if (!switchRecent || !switchRecentList) return;
    switchRecentList.innerHTML = "";
    if (!recentRoomsEntries.length) { switchRecent.classList.add("hidden"); return; }
    var cur = currentStreamerName();
    recentRoomsEntries.forEach(function (e) {
      if (!e || !e.streamer || !e.url) return;
      var chip = document.createElement("button");
      chip.className = "recent-chip";
      chip.type = "button";
      var isCurrent = !!cur && e.streamer.toLowerCase() === cur.toLowerCase();
      if (isCurrent) {
        chip.disabled = true;
        // 主播名是名字，「（当前）」是界面文字：只包前一截。外面再套一个 span，理由同报警头——
        // .recent-chip 是 inline-flex，原来整段文字是一个匿名 flex 项
        var curText = document.createElement("span");
        curText.appendChild(handleSpan("@" + e.streamer));
        curText.appendChild(document.createTextNode(L("（当前）", " (current)")));
        chip.appendChild(curText);
      } else {
        markName(chip);
        chip.classList.add("handle");
        chip.textContent = "@" + e.streamer;      // textContent：主播名当数据，不当 HTML
        chip.title = L("选择后需确认", "Needs confirmation");
        chip.addEventListener("click", function () {
          switchInput.value = e.url;
          armSwitchFromChip(streamerFromInput(e.url));   // 大小写规则同开始面板的 chip
          switchInput.focus();
        });
      }
      switchRecentList.appendChild(chip);
    });
    switchRecent.classList.remove("hidden");
  }

  function openSwitchPanel() {
    if (!switchPanel) return;
    switchInput.value = "";
    switchArmState = initialSwitchState();
    switchBrandState = { streamer: "", touched: false };
    clearSwitchResetTimer();
    clearSwitchError();
    if (switchBrandSel) switchBrandSel.value = "";
    var cur = currentStreamerName();
    if (switchSub) {
      // 「当前 @A」跟最近直播间 chip 的「（当前）」用同一个词，不再说「监听中」——
      // 顶栏是「直播中 · @A」，这里以前的「当前监听」/chip 的「监听中」是第三种
      // 说法，混用容易让人以为指的不是同一件事（pm.md #7）
      setTextWithHandle(switchSub, cur
        ? L("当前 @" + cur + " · 确认前不中断", "Current: @" + cur + " · Continues until you confirm")
        : L("确认前不中断", "Continues until you confirm"), cur);
    }
    if (switchSourceEcho) {
      var opt = sourceSel.options[sourceSel.selectedIndex];
      switchSourceEcho.textContent = opt ? opt.textContent : sourceSel.value;
    }
    renderSwitchRecentList();
    renderSwitchButton();
    showPopover(switchPanel, switchBtn);
    switchInput.focus();
  }

  // 关闭＝作废这一轮：定时器清掉，下次打开 openSwitchPanel 从头重置输入与武装状态，
  // 点浮层外关掉也不会留下一个「再点一次就换」的半截状态
  function closeSwitchPanel() {
    if (!switchPanel) return;
    hidePopover(switchPanel, switchBtn);
    clearSwitchResetTimer();
  }

  // 确认按钮点击、或输入框按 Enter：只有 shouldConfirmSwitch 判定「这一下算数」
  // 才真的往下走。本地校验失败（认不出输入、连接断开）的报错显示在面板里，
  // 绝不调用 setStatus——那会把直播中的界面切成非直播状态（既有教训，
  // 见 startStream 对同一类错误的处理方式，这里不能共用因为不能动 setStatus）
  function attemptSwitchConfirm() {
    var now = Date.now();
    var cur = currentStreamerName();
    var action = switchClickAction(switchArmState, now, cur);
    if (action === "arm") {
      // 超时复位过（或已过期）：这一下只重新武装，下一下才发送
      switchArmState = armSwitch(switchArmState.target, cur, now);
      renderSwitchButton();
      startSwitchResetTimer();
      return;
    }
    if (action !== "confirm") return;
    var parsed = parseRoomInput(switchInput.value);
    if (parsed.error) {
      if (switchError) putUnrecognizedInput(switchError);
      return;
    }
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      showSwitchError(L("程序未连接，操作未执行", "App not connected. Nothing was done."));
      return;
    }
    clearSwitchResetTimer();
    // 换主播成功后 localStorage 也要跟着换，否则刷新页面时页面加载那段
    // 「savedRoom 非空就回填 roomInput.value」会用旧主播的地址把输入框填上，
    // hello 处理里 `!roomInput.value` 那个兜底判断见它非空就不再信服务器的
    // config.room_url——界面就会显示回换之前的主播（同 startStream 里
    // lsSet("roomUrl", ...) 的道理，这里之前漏了）
    lsSet("roomUrl", parsed.url);
    sendStartCommand(buildStartPayload(parsed.url, parsed.media, sourceSel.value,
      alertsToggle && alertsToggle.checked, switchBrandSel ? switchBrandSel.value : ""));
    // 同开始面板的 startStream：发出 start 之后清掉 touched（面板下次打开
    // 会整个重置，这里做只是让规则在两个面板上一致，不依赖「反正会重置」）
    switchBrandState = brandStateAfterStart(switchBrandState);
    switchArmState = initialSwitchState();
    closeSwitchPanel();
  }

  if (switchBtn) {
    switchBtn.addEventListener("click", function () {
      if (isPopoverOpen(switchPanel)) closeSwitchPanel(); else openSwitchPanel();
    });
  }
  if (switchClose) switchClose.addEventListener("click", closeSwitchPanel);
  if (switchInput) {
    switchInput.addEventListener("input", armSwitchFromInput);
    switchInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") attemptSwitchConfirm();
    });
  }
  if (switchConfirmBtn) switchConfirmBtn.addEventListener("click", attemptSwitchConfirm);
  // 顶栏浮层登记（见上面 registerPopover）：换主播在前，同看在后，Esc 的先后同以前的 if/else 链。
  // 同看面板走 closeSharePanel——只收起，不碰同看开关，跟卡片里的 × 同一个函数（pm.md #3）
  registerPopover(switchPanel, switchBtn, closeSwitchPanel);
  // 手机同看只在直播中算浮层（首页时它在卡片的展开区里、不带 .hidden，只看 .hidden 会把它当成一直开着，点页面任何地方都去收它）
  registerPopover(sharePanel, shareBtn, closeSharePanel, sharePanelSheetOpen);
  // 「字幕译成」下面的就地提示：位置按下拉算，Esc 之后焦点回到下拉
  registerPopover(targetHint, targetSel, closeTargetHint);
  // Esc 关闭：只在有浮层确实打开时处理，不吞掉页面别处的 Esc（没有别处在用）。
  // 关掉开着的那一个后焦点回到它的触发按钮，键盘用户不会掉到页面开头
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    for (var i = 0; i < popovers.length; i++) {
      var p = popovers[i];
      if (!p.isOpen()) continue;
      p.close();
      if (p.trigger) p.trigger.focus();
      return;
    }
  });

  // ---- 闪购（web/flash.js）：顶栏按钮 + 浮层 ----
  // 后端只在 macOS 上装了闪购助手时往 config 里放 flash_sale（照 float_window：没有这个键 = 这个服务端不提供），
  // 状态变了再推一条 type:"flash_sale"，形状相同。文案、排序、渲染都在 flash.js，这里只接线：存状态、算未读、
  // 画按钮和浮层、开合、每秒改倒计时、点「打开闪购助手」，以及浮层顶部那一排「开始」「停止」「继续」（闪购助手 0.8.0 起，
  // 发 flash_control；结果是 flash_control_result，只有代码）。首页和直播中都显示（用户 10-27 定），不跟 streamActive 走。
  // 提醒只走这颗按钮的颜色和浮层，不借报警、状态胶囊、顶部提示条
  var flashBtn = document.getElementById("flash-btn");
  var flashPanel = document.getElementById("flash-panel");
  var flashOpenBtn = document.getElementById("flash-open");
  var flashOpenIcon = document.getElementById("flash-open-icon");   // 闪购助手在运行时「打开闪购助手」收成这颗图标（标题行里），同一个动作
  var flashOpenHome = document.getElementById("flash-open-home");   // 首页看不到标题行：同样的图标放在面板里（paintFlashControls 挪位置），同一个动作
  // 一句话那种行的几个节点（flash.js flashPaintMsg）：圆点、文字、箭头、详情
  function flashBox(id) {
    return { row: document.getElementById(id + "-row"), lamp: document.getElementById(id + "-lamp"), text: document.getElementById(id),
             more: document.getElementById(id + "-more"), detail: document.getElementById(id + "-detail") };
  }
  var flashNote = flashBox("flash-note");
  var flashMore = document.getElementById("flash-more");
  var flashCtl = document.getElementById("flash-ctl");
  var flashHelperHead = document.getElementById("flash-helper-head");   // 「闪购助手」那一行的第一排：开始、继续、打开在它行尾
  var flashHelperMore = document.getElementById("flash-helper-more");
  var flashCtlEls = {
    start: document.getElementById("flash-start"),
    stop: document.getElementById("flash-stop"),
    resume: document.getElementById("flash-resume"),
    openIcon: flashOpenIcon,
    open: flashOpenBtn,               // 「打开闪购助手」：后端既没找到 flash/、也没找到 .app（app_found=false）时藏起来，禁用照旧在 setStatus 里管
    note: flashBox("flash-ctl-note"),
    desc: flashBox("flash-desc"),
  };
  // 本页刚点出去、后端还没回话的动作（start / stop / resume）：在途时那一排马上禁用，不等后端把 control.phase=sending
  // 发回来。后端把它记成在途（状态里 control.phase=sending）、或者回了 flash_control_result（广播给所有控制页）、
  // 或者重连的 hello 到了，就放掉：后端在途时收到的第二个指令直接丢、不回话，这里不能一直等它
  var flashPending = null;
  var flashArmedAt = null;        // 「开始」点了第一下的时刻（Date.now()）；null = 没武装
  var flashArmId = null;          // 第一下发给后端的编号（step=arm），第二下（step=fire）带着它；没武装时是 null
  // 发布闸（后端 flash_sale.START_ENABLED，hello 的 config.flash_start_enabled）：不是 true 就当关着，「开始」「继续」不画。
  // 只有停止（安全的方向）不受它管
  var flashStartGated = true;
  var flashArmTimer = null;
  // #flash-note 里那句是哪个动作的结果（start / stop / resume）。之后某一份状态显示它已经生效（flashControlDone），
  // 那句就过时了，收掉——浮层开着、关着都一样。断线、open 没打开、内置拉起的那几句不跟着状态收：这里是 null
  var flashNoteAction = null;
  // 浮层关着时到了一条没接受、没发出、30 秒没看到生效的指令结果，还没打开看过：顶栏按钮照「需处理」变色（flash.js
  // flashButtonState），不然点完开始、停止就关上浮层去看字幕的人，在顶栏上看不出这一下没成。打开浮层就收掉，那句话还在
  // #flash-note 里。那句话被收掉时（之后的状态显示生效了、又来了一条接受了的结果、hello 里没有闪购这个键）跟着收掉
  // （clearFlashNote）；重连的 hello 带着状态时不收：没看过的还是没看过，按钮露着就一定点得开、收得掉
  var flashResultUnseen = false;
  // 开始、停止换键防连点（flash.js flashStopTooSoon）。这两颗在同一个位置上，一颗藏起来、另一颗顶上来。
  // flashCtlShown：上一次画的时候那个位置上露着哪一颗（"start" / "stop"，都没露是 ""；null = 还没有状态）；
  // flashStopShownAt / flashStartShownAt：「开始」换成「停止」、「停止」换成「开始」的时刻（null = 没换过）。
  // 只有真的换键才记：页面拿到第一份状态时就露着的、连不上（读不出、正在查看）以后又连上的、发布闸关着时的「停止」
  // （那个位置上从来没有「开始」），原来那里都没有另一颗，不挡
  var flashCtlShown = null;
  var flashStopShownAt = null;
  var flashStartShownAt = null;
  var flashEls = {
    state: document.getElementById("flash-state"),
    approve: document.getElementById("flash-approve"),   // 待批准那一行，在这一格最上面（flash.js renderFlashPanel）
    helperRow: document.getElementById("flash-helper-row"),
    helperLamp: document.getElementById("flash-helper-lamp"),
    helperSr: document.getElementById("flash-helper-sr"),
    helperValue: document.getElementById("flash-helper-value"),
    helperSub: document.getElementById("flash-helper-sub"),
    helperMore: flashHelperMore,
    helperDetail: document.getElementById("flash-helper-detail"),
    cutoff: document.getElementById("flash-cutoff"),     // 截止时间那一行，在要处理的几行后面、停止那一排上面
    detail: document.getElementById("flash-detail"),
    summary: document.getElementById("flash-summary"),
    products: document.getElementById("flash-products"),
    more: flashMore,
    alertsTitle: document.getElementById("flash-alerts-title"),   // 「最近记录」那一行（flash.js renderFlashAlertsRow）
    alertsLamp: document.getElementById("flash-alerts-lamp"),
    alertsSr: document.getElementById("flash-alerts-sr"),
    alertsNew: document.getElementById("flash-alerts-new"),
    alertsMore: document.getElementById("flash-alerts-more"),
    alerts: document.getElementById("flash-alerts"),
    version: document.getElementById("flash-version"),
  };
  var flashState = null;          // 最近一份状态；null = hello 里没有这个键（没装闪购助手），按钮整颗不出现
  var flashExpanded = false;      // 「显示其余 N 个」点开了；浮层关上时收回
  // 浮层开着时 = 打开那一刻之前的「已看过」（可能是 null：什么都没看过）；关着时是 undefined。
  // 打开即算看过（用户 10-27 定，按钮马上恢复原色），但浮层里还得照打开前的算：让按钮变色的那条问题记录可能比
  // 最后 5 条早，按打开后的「已看过」算它就既不加粗、也不在列表里了
  var flashSeenAtOpen;
  // 「最近记录」他自己点过箭头：这一次打开期间不再替他展开。关上这一格时忘掉（连同展开着没有），下次打开重新算
  var flashAlertsTouched = false;
  function forgetFlashAlerts() {
    flashAlertsTouched = false;
    details.forget("flash:alerts");
  }
  var flashCountdowns = [];       // 最近一次画出来的倒计时 span，flashTick 每秒只改它们的字
  // 看过的问题记录：打开浮层时记下，存 localStorage。存不了（隐私模式等）就只在这一页记着——lsGet / lsSet 自己包了 try/catch
  var FLASH_SEEN_KEY = "flashSeen";
  var flashSeen = flashParseSeen(lsGet(FLASH_SEEN_KEY));

  // 闪购小格和那一格标题行的灯、小格上的字（只是显示规则，读 flash.js 已有的判断）：运行中绿、需处理黄（flashButtonState 的 attn）、
  // 别的（未运行、未开始、检查中）空心。小格上的字（≥1200px）：运行中写进行中几个、需处理写已停止几个（没有就写「需处理」；
  // 点了不批准而暂停时写「已暂停」）、
  // 别的写 flash.js 的状态词；数字（860–1199px）同一个数，没有数字就只有灯
  var flashChipState = document.getElementById("flash-chip-state");
  var flashChipN = document.getElementById("flash-chip-n");
  var flashLamp = document.getElementById("flash-lamp");
  function flashCount(state) {
    var list = flashState && Array.isArray(flashState.products) ? flashState.products : [];
    return list.filter(function (p) { return p && p.state === state; }).length;
  }
  function paintFlashChip(b, unread) {
    var chip = flashState ? flashChip(flashState, unread) : { tone: "off", text: "" };
    var tone = b.attn ? "attn" : chip.tone;
    flashBtn.setAttribute("data-tone", tone);
    if (flashLamp) flashLamp.className = "lamp" + (tone === "attn" ? " warn" : tone === "ok" ? " on" : "");
    var n = 0, words = chip.text;
    if (tone === "attn") {
      n = flashCount("stopped");
      // 点了不批准而暂停（flash.js flashPausedByUser）：字写「已暂停」，排在「已停止 N」「需处理」前面；数（n）照旧，颜色照旧黄
      words = flashPausedByUser(flashState) ? flashPausedWord() : n ? L("已停止 " + n, n + " stopped") : flashAttnText();
    } else if (tone === "ok") {
      n = flashCount("live");
      words = L("进行中 " + n, n + " ongoing");
    }
    if (flashChipState) flashChipState.textContent = words;
    if (flashChipN) {
      flashChipN.textContent = n ? String(n) : "";
      flashChipN.classList.toggle("hidden", !n);
    }
    // 首页「闪购」卡片：灯和状态字和这颗小格同一个判断、同一个字（要处理时黄：首页去掉小格以后，这是首页唯一看得到的地方）
    paintTile(flashTile, flashTileLamp, flashTileState, tone === "attn" ? "warn" : tone === "ok" ? "on" : "", words);
  }

  function paintFlash() {
    if (!flashBtn) return;
    var unread = flashState ? flashUnread(flashState.alerts, flashSeen) : [];
    var b = flashButtonState(flashState, unread.length, flashResultUnseen);
    flashBtn.classList.toggle("hidden", b.hidden);
    // 首页的闪购卡片：和这颗小格同一个出现条件（有闪购状态）。多了、少了一张时重排第几张
    var tileWas = flashTileCard ? !flashTileCard.classList.contains("hidden") : false;
    if (flashTileCard) flashTileCard.classList.toggle("hidden", b.hidden);
    flashBtn.classList.toggle("attn", b.attn);
    paintFlashChip(b, unread.length);
    flashBtn.title = b.title;
    flashBtn.setAttribute("aria-label", b.title);
    // 顶栏多了一颗按钮：样式表据此在窄于 1400px 时把字号滑块收成「Aa」（style.css 的 has-flash-btn）
    document.body.classList.toggle("has-flash-btn", !b.hidden);
    if (b.hidden) {
      closeFlashPanel();
      closeFontPopover();       // 没有「Aa」了：字号控件回到顶栏里，它的小浮层不能还开着
      if (tileWas) syncTiles();
      return;
    }
    if (!tileWas) syncTiles();
    syncFlashShown();
    // 收到就画，不等打开（G10 的扫描也扫隐藏的元素）。开着时「新的」按打开前的已看过算：打开那一刻没看过的、
    // 和开着时新来的，都照样列出来、加粗（按打开后的算，只会比它少，见 flashSeenAtOpen）
    if (flashPanel) {
      var shown = flashSeenAtOpen !== undefined ? flashUnread(flashState.alerts, flashSeenAtOpen) : unread;
      flashCountdowns = renderFlashPanel(document, flashEls, flashState,
                                         { now: Date.now(), expanded: flashExpanded, unread: shown, gated: flashStartGated, details: details,
                                           alertsTouched: flashAlertsTouched, onAlertsToggle: function () { flashAlertsTouched = true; } });
      // 那一格标题行平静（运行中）时写「运行中 · 进行中 N」（小格上已有这个数）；需处理、暂停、未运行照旧是 flash.js 的词
      if (flashEls.state && flashEls.state.getAttribute("data-tone") === "ok") {
        var ongoing = flashCount("live");
        flashEls.state.textContent = L("运行中 · 进行中 " + ongoing, "Running · " + ongoing + " ongoing");
      }
    }
    paintFlashControls();
  }

  // 浮层顶部那一排（flash.js flashControlView 定显示什么）。setStatus 断线、重连时也调：那时这一段可能还没跑到，
  // flashCtlEls 还是 undefined，什么都不做
  function paintFlashControls() {
    if (!flashCtlEls || !flashCtlEls.start) return;
    var had = document.activeElement;
    var ui = { armed: flashArmedAt != null, pending: flashPending, offline: statusState === "offline", gated: flashStartGated };
    var view = flashControlView(flashState, ui);
    if (ui.armed && (!view.start.shown || view.start.disabled)) {
      // 「开始」不在了或不能点了（开始运行了、页面没准备好、断线、别的控制页点了别的）：武装作废，下次从第一下算
      flashDisarm();
      ui.armed = false;
      view = flashControlView(flashState, ui);
    }
    // 真的换键才记时刻：上一次画的时候「开始」露着、这一次露着的是「停止」（开始生效了），之后 FLASH_STOP_FRESH_MS 里不收
    // 「停止」的点击；反过来上一次「停止」露着、这一次是「开始」（停止生效了），同样久不收「开始」的点击（见下面两颗的 click）。
    // 一直露着的不重记；上一次一颗都没露（连不上、读不出、正在查看、版本太旧、发布闸关着又没在运行）不算换键：急着停的那一下
    // 不能被吞掉。还没有状态时（setStatus 在第一条 hello 之前也会调到这里）不记
    if (flashState) {
      var showing = view.start.shown ? "start" : view.stop.shown ? "stop" : "";
      if (flashCtlShown === "start" && showing === "stop") flashStopShownAt = Date.now();
      if (flashCtlShown === "stop" && showing === "start") flashStartShownAt = Date.now();
      flashCtlShown = showing;
    }
    // 闪购助手在运行时「打开闪购助手」收成图标：直播中是标题行里那颗；首页看不到标题行，用面板里的 #flash-open-home——停止露着时
    // 排在停止那一排末尾，没有停止时在「闪购助手」那一行行尾（箭头前面）。没在运行时两处都是那一行行尾的文字按钮
    var iconNow = homePlaced ? flashOpenHome : flashOpenIcon;
    var iconOff = homePlaced ? flashOpenIcon : flashOpenHome;
    if (view.stop.shown) moveTo(flashOpenHome, flashCtl, null); else moveTo(flashOpenHome, flashHelperHead, flashHelperMore);
    renderFlashControls(document, Object.assign({}, flashCtlEls, { openIcon: iconNow }), view, details);
    if (iconOff) iconOff.classList.add("hidden");
    // 行尾什么都没露：空出箭头那一格，状态词才和别的行对齐（同 web/detail.js statusLine 的 .ln-bare）
    if (flashHelperHead) {
      flashHelperHead.classList.toggle("ln-bare", !view.start.shown && !view.resume.shown &&
        [flashOpenBtn, view.stop.shown ? null : flashOpenHome, flashHelperMore].every(function (b) { return !b || b.classList.contains("hidden"); }));
    }
    // 「确认开始」武装着：红字红边（同清空那套两下确认，style.css .btn[data-confirm="1"]）
    if (flashCtlEls.start) {
      if (ui.armed && view.start.shown && !view.start.disabled) flashCtlEls.start.dataset.confirm = "1";
      else delete flashCtlEls.start.dataset.confirm;
    }
    // 按下的那颗变成不能点（发送中）或藏起来（开始运行了，换成停止）时，焦点挪到这一排本身（#flash-ctl 带
    // tabindex="-1"），不滚动：键盘和读屏的人不会掉出浮层、掉回页面开头（同「显示其余 N 个」挪到商品列表的做法）。
    // 只看重画前焦点在哪：真浏览器里按钮一禁用，焦点就可能已经回到 body
    var ctlBtns = [flashCtlEls.start, flashCtlEls.stop, flashCtlEls.resume];
    if (flashCtl && ctlBtns.indexOf(had) >= 0 && (had.disabled || had.classList.contains("hidden")) &&
        flashPanelShown()) {
      flashCtl.focus({ preventScroll: true });
    }
    // 几颗「打开闪购助手」（文字按钮、标题行里的图标、首页的图标）按闪购助手有没有在运行互相换着露：焦点在藏掉的那颗上、
    // 另一颗露着，就把焦点给另一颗（不滚动），键盘和读屏的人不会掉回页面开头
    var opens = [flashOpenBtn, flashOpenIcon, flashOpenHome];
    if (had && opens.indexOf(had) >= 0 && had.classList.contains("hidden")) {
      var openOther = opens.filter(function (b) { return b && !b.classList.contains("hidden"); })[0];
      if (openOther) openOther.focus({ preventScroll: true });
    }
  }

  // hello 的 config.flash_start_enabled：只有 true 才算开闸（没有这个键、别的值都当关着）。hello 里紧接着就是
  // applyFlashConfig，由它重画
  function applyFlashGate(enabled) {
    flashStartGated = enabled !== true;
  }

  // hello 里整份换（没有这个键：按钮藏起来、浮层关掉），type:"flash_sale" 消息同形。fromHello：重连后的第一份，
  // 本页记着的在途、武装都作废（后端的 control 才是真的）
  function applyFlashConfig(cfg, fromHello) {
    flashState = cfg && typeof cfg === "object" ? cfg : null;
    var ctl = flashState && flashState.control;
    // 后端已经把指令记成在途（或停止在等着再试）：按钮由状态里的 control 说了算，本页记的那一下放掉
    if (fromHello || (ctl && typeof ctl === "object" && (ctl.phase === "sending" || ctl.phase === "retrying"))) flashPending = null;
    if (fromHello) flashDisarm();
    // 浮层里那句控制结果说的事已经生效了（例如 30 秒后才来的 not_seen，之后开始运行了）：收掉，开着关着都一样
    if (flashNoteAction && flashControlDone(flashNoteAction, flashState)) clearFlashNote();
    // hello 里没有闪购这个键（按钮藏起来、浮层关掉）：那句话和「没看过」的记号一起作废，按钮再出现时不带着上一回的橙色；
    // 换键防连点也从头记：按钮再出现时不管露着哪一颗，都不算刚换的键
    if (!flashState) {
      clearFlashNote();
      flashCtlShown = null;
      flashStopShownAt = null;
      flashStartShownAt = null;
    }
    paintFlash();
  }

  // flash_control_result：{action, ok, error}，广播给所有控制页（不只是点的那一页）。接受了不写（状态自己会说，
  // 「正在开始…」那些字在按钮上），把上一句收掉；没接受、没发出、30 秒没看到生效，写一句（flash.js flashResultLine）。
  // 写那一句时浮层关着：记成没看过，顶栏按钮变色（flashResultUnseen），那句话留到打开时看
  function applyFlashResult(msg) {
    if (!msg || typeof msg !== "object") return;
    flashPending = null;
    var line = flashResultLine(msg);
    if (line) {
      showFlashNote(line, FLASH_ACTIONS.indexOf(msg.action) >= 0 ? msg.action : null);
      if (flashPanel && !flashPanelShown()) flashResultUnseen = true;
    } else if (msg.ok === true) clearFlashNote();
    paintFlash();
  }

  function markFlashSeen() {
    var next = flashState ? flashSeenMark(flashState.alerts, flashSeen) : flashSeen;
    if (!next || JSON.stringify(next) === JSON.stringify(flashSeen)) return;
    flashSeen = next;
    lsSet(FLASH_SEEN_KEY, JSON.stringify(next));
  }

  // line：flashResultLine 给的那种（主行、圆点、详情）。action：这句是哪个动作的结果
  function showFlashNote(line, action) {
    renderFlashNote(document, flashNote, line, details);
    flashNoteAction = action || null;
  }
  function clearFlashNote() {
    flashNoteAction = null;
    flashResultUnseen = false;    // 那句话没了，也就没有「没看过的结果」了
    renderFlashNote(document, flashNote, null, details);
  }
  function showFlashOffline() {
    showFlashNote({ text: L("程序未连接，指令未发送", "App not connected. Command not sent."), tone: "fail",
                    detail: [L("正在重新连接，连接后重试。", "Reconnecting. Try again once connected.")] });
  }

  function flashDisarm() {
    if (flashArmTimer) clearTimeout(flashArmTimer);
    flashArmTimer = null;
    flashArmedAt = null;
    flashArmId = null;
  }
  // 发一个指令。没发出去（断线）就不装作点成了，写那一句；发出去了把上一句收掉，那一排马上禁用（flashPending）。
  // 开始的第二下另带 step=fire 和第一下的编号（后端的两步确认，app/pipeline_flash.py 的 _flash_take_arm）
  function sendFlashControl(action, armId) {
    var msg = { type: "flash_control", action: action };
    if (armId != null) {
      msg.step = "fire";
      msg.id = armId;
    }
    if (!send(msg)) {
      showFlashOffline();
      return;
    }
    flashPending = action;
    clearFlashNote();
  }

  // 闪购那一格（#flash-cell，内容是 #flash-panel）：直播中是停靠栏里的一格，展开、收起由中控点（标题行的箭头、闪购小格），
  // 记在 localStorage（第一次用收起），任何时候都不会自己展开或收起。首页（第三步起）没有闪购小格，#flash-panel 挪进模块卡片
  // 「闪购」的展开区（placeMovables），开合跟着卡片走（tileSel === "flash"），不是浮层：Esc、点外面都不收它。
  // 原来「浮层开着 / 关上」的规矩照旧，只挂在**他手上的动作**上（点闪购小格、点箭头展开、首页选中闪购卡片 = 打开；
  // 点箭头收起、首页收起闪购卡片或换成别的卡片 = 关上）。开播、下播、hello、刷新带出来的显示或隐藏只切显隐：不算看过、不发 flash_find、
  // 不收那句结果、不作废「开始」的武装（以前回首页不关闪购浮层，武装也不因回首页作废）。
  // 打开即算看过了眼下的问题记录（用户 10-27 定）：小格恢复原色，里面那几条照样加粗列着，直到关上；开着时新来的照样算没看过
  // （小格再变色），下次打开才记。直播中这一格已经展开时再点闪购小格不收起，只当又打开看了一次（算看过）、滚到看得见。
  // 打开时发 flash_find：后端再找一次闪购助手装在哪（只看本机文件系统），装完、挪完不用重启；找到的变了才推新状态
  // （app_found）。断线发不出去就算了：照常打开，不写断线那句（打开不是要它做什么）。
  // 关着时到的那条指令结果也是打开即算看过：小格恢复原色，那句话照样在 #flash-note 里，关上时才收。
  // 「看不看得见」（flashPanelShown：结果到了要不要让小格变色、倒计时走不走）：这一格展开着、而且没被手机同看或换主播的
  // 整列面板盖住（以前这两个浮层和闪购浮层互斥，打开它们闪购浮层就关了）
  var dockEl = document.getElementById("dock");
  var flashCell = document.getElementById("flash-cell");
  var flashToggleBtn = document.getElementById("flash-toggle");
  var flashCellOpen = lsGet("flashPanelOpen") === "1";    // 直播中那一格展开着（没存过就当收起）
  // 这一格此刻展开着（直播中看那一格的开合，首页看闪购卡片选中没有）：只管显示
  function flashPanelOpenNow() {
    return !!flashState && (streamActive ? flashCellOpen : tileSel === "flash");
  }
  function flashPanelShown() {
    if (!flashPanelOpenNow()) return false;
    return !(streamActive && (sharePanelSheetOpen() || isPopoverOpen(switchPanel)));
  }
  // 打开（手上的动作）：算看过、发 flash_find
  function flashMarkOpened() {
    flashSeenAtOpen = flashSeen;
    flashAlertsTouched = false;   // 马上要记成看过：有没看过的问题就展开，哪怕他刚才收起过
    markFlashSeen();
    flashResultUnseen = false;
    paintFlash();
    send({ type: "flash_find" });
  }
  // 关上（手上的动作）：收掉那句结果、「开始」的武装作废、「显示其余 N 个」收回
  function flashMarkClosed() {
    clearFlashNote();
    flashDisarm();                // 关上：「开始」的武装作废，下次打开从第一下算
    flashExpanded = false;
    flashSeenAtOpen = undefined;
    forgetFlashAlerts();
    paintFlash();
  }
  // 只切显示：开没开、整格在不在、小格和箭头的 aria-expanded
  function syncFlashShown() {
    if (!flashPanel) return;
    var open = flashPanelOpenNow();
    flashPanel.classList.toggle("hidden", !open);
    if (flashCell) {
      flashCell.classList.toggle("hidden", !flashState);
      flashCell.classList.toggle("open", open);
    }
    if (flashBtn) flashBtn.setAttribute("aria-expanded", open ? "true" : "false");
    setPanelChevron(flashToggleBtn, open);
  }
  function openFlashPanel() {
    if (!flashPanel || !flashState) return;
    // 首页没有闪购小格（样式藏着）：万一点到，等于选中闪购卡片（已经选中就不动，同直播中「点小格不收起」）
    if (!streamActive) {
      if (tileSel !== "flash") setTileSel("flash");
      revealPanel(flashTile);      // 卡片开没开着都滚到看得见，只滚动
      return;
    }
    // 直播中：手机同看、换主播的整列面板盖着停靠栏，先让开（用键盘点不会有「点外面」那一下）
    closeOtherPopovers(null);
    flashCellOpen = true;
    lsSet("flashPanelOpen", "1");
    syncFlashShown();
    flashMarkOpened();
    revealPanel(flashCell);
  }
  // 闪购的状态没了（hello 里没有这个键）：整格藏起来；首页正选中闪购卡片的话悄悄收起（不算他关上：那句结果、武装由
  // applyFlashConfig、hello 自己收）
  function closeFlashPanel() {
    if (tileSel === "flash") tileSel = null;
    syncFlashShown();
    flashExpanded = false;
    flashSeenAtOpen = undefined;
    forgetFlashAlerts();
  }

  if (flashBtn && flashPanel) {
    flashBtn.addEventListener("click", openFlashPanel);
  }
  if (flashToggleBtn) {
    flashToggleBtn.addEventListener("click", function () {
      flashCellOpen = !flashCellOpen;
      lsSet("flashPanelOpen", flashCellOpen ? "1" : "0");
      syncFlashShown();
      if (flashCellOpen) flashMarkOpened(); else flashMarkClosed();
    });
  }
  if (flashMore) {
    flashMore.addEventListener("click", function () {
      // 点开以后「显示其余 N 个」自己藏起来（flash.js renderFlashPanel）：焦点要是在它身上，挪到商品列表上
      // （#flash-products 带 tabindex="-1"，重画时它本身不换、只换里面的行），键盘和读屏的人不会掉回页面开头。
      // 不滚动：新列出来的第 41 行就在按钮原来的位置
      var hadFocus = document.activeElement === flashMore;
      flashExpanded = true;
      paintFlash();
      if (hadFocus && flashEls.products) flashEls.products.focus({ preventScroll: true });
    });
  }
  function openFlashHelper() {
    // 没发出去（断线）就不装作点成了，同换主播面板的那一句；成没成由后端的状态和 notice（where=flash）说
    if (!send({ type: "open_flash_helper" })) {
      showFlashOffline();
      return;
    }
    clearFlashNote();
  }
  if (flashOpenBtn) flashOpenBtn.addEventListener("click", openFlashHelper);
  if (flashOpenIcon) flashOpenIcon.addEventListener("click", openFlashHelper);
  if (flashOpenHome) flashOpenHome.addEventListener("click", openFlashHelper);
  // 「开始」点两下（用户 10-27 定）：第一下变「确认开始」，6 秒内再点才发，到点复原；武装后 400 毫秒内的第二下不算
  // ——鼠标双击一次就发出开始的话，专用 Chrome 里的页面会被刷新（flash.js flashStartClick）。只改这一颗：
  // 清空字幕那套（confirmTwice）不动。
  // 两下都发给后端（直播助手平台轮廓 §4.4，用户 10-29 同意）：第一下发 {step: "arm", id: 新编号}，第二下发
  // {step: "fire", id: 同一个编号}，后端照同样的 400 毫秒、6 秒再判一次，对不上就不转发（回 not_confirmed）。
  // 第一下没发出去（断线）：不武装，写断线那一句——不然第二下发出去的 fire 后端没见过 arm，只会回 not_confirmed。
  // 「停止」刚换成「开始」不到 1.5 秒的点击不算（flash.js flashStopTooSoon，同下面「停止」的那一条）：停止生效以后「开始」顶到
  // 「停止」原来的位置，连点停止的人接下来两下会先武装、再发出开始，刚停就开。不武装、不发 arm，按钮照旧写「开始」
  if (flashCtlEls.start) {
    flashCtlEls.start.addEventListener("click", function () {
      var now = Date.now();
      if (flashStopTooSoon(flashStartShownAt, now)) return;
      var step = flashStartClick(flashArmedAt, now);
      if (step === "ignore") return;
      var armId = flashArmId;
      flashDisarm();
      if (step === "arm") {
        var id = flashNewArmId();
        if (!send({ type: "flash_control", action: "start", step: "arm", id: id })) {
          showFlashOffline();
          paintFlashControls();
          return;
        }
        clearFlashNote();
        flashArmedAt = now;
        flashArmId = id;
        flashArmTimer = setTimeout(function () {
          flashArmTimer = null;
          flashArmedAt = null;
          flashArmId = null;
          paintFlashControls();
        }, FLASH_START_CONFIRM_MS);
      } else {
        sendFlashControl("start", armId);
      }
      paintFlashControls();
    });
  }
  // 停止、继续点一下就发（停是安全的方向；继续是确认框里点了取消以后接着跑）。
  // 只有一种不算：「开始」刚换成「停止」不到 1.5 秒（flash.js flashStopTooSoon）。开始生效以后它顶到「开始」原来的位置，
  // 等得着急再点的那一下会落在它身上，刚开就停。只看真的换键（paintFlashControls 里记的时刻）：一直露着的、页面拿到第一份
  // 状态时就露着的、连不上以后又连上的、发布闸关着时的（那个位置上原来没有「开始」）照旧点一下就发
  if (flashCtlEls.stop) {
    flashCtlEls.stop.addEventListener("click", function () {
      if (flashStopTooSoon(flashStopShownAt, Date.now())) return;
      sendFlashControl("stop");
      paintFlashControls();
    });
  }
  if (flashCtlEls.resume) flashCtlEls.resume.addEventListener("click", function () { sendFlashControl("resume"); paintFlashControls(); });

  // 倒计时：浮层开着才每秒改字；页面不可见时跳过，同 paintLiveLag
  setInterval(function () {
    if (flashCountdowns.length && flashPanelShown() && !document.hidden) flashTick(flashCountdowns, Date.now());
  }, 1000);

  // 字号的「Aa」小浮层：装了闪购助手、窗口窄于 1400px 时（body.has-flash-btn），顶栏上的字号滑块收成 #font-btn，
  // 点开的就是 label#font-ctl 本身（style.css 原地把它改成浮层样式）。开着用 .open 表示、不用 .hidden：
  // 宽窗口、没装闪购助手时这个 label 照旧在顶栏里，不能被藏起来。不挪焦点：滑块在 DOM 里紧跟着按钮
  var fontBtn = document.getElementById("font-btn");
  var fontCtl = document.getElementById("font-ctl");
  function isFontPopoverOpen() { return !!fontCtl && fontCtl.classList.contains("open"); }
  function openFontPopover() {
    if (!fontCtl) return;
    closeOtherPopovers(fontCtl);
    fontCtl.classList.add("open");
    if (fontBtn) fontBtn.setAttribute("aria-expanded", "true");
    var entry = popoverEntry(fontCtl);
    if (entry) placePopover(entry);
  }
  function closeFontPopover() {
    if (!fontCtl) return;
    fontCtl.classList.remove("open");
    fontCtl.style.right = "";
    if (fontBtn) fontBtn.setAttribute("aria-expanded", "false");
  }
  if (fontBtn) {
    fontBtn.addEventListener("click", function () {
      if (isFontPopoverOpen()) closeFontPopover(); else openFontPopover();
    });
  }
  registerPopover(fontCtl, fontBtn, closeFontPopover, isFontPopoverOpen);
  // 窗口拉宽到 1400px 以上（或别的原因 Aa 不见了）：滑块回到顶栏里，小浮层不再算开着
  window.addEventListener("resize", function () {
    if (isFontPopoverOpen() && fontBtn && !fontBtn.offsetWidth) closeFontPopover();
  });

  // 违禁词警示开关：本地状态 + 顶栏标签 + 首页描述文案，三处一起同步。
  // 来源可能是用户手动扳开关、也可能是后端 hello/alert_mode 广播——不区分来源，
  // 一律走这一个函数，保证三处永远一致。
  function setAlertsEnabled(on) {
    alertsEnabled = !!on;
    if (alertsToggle) alertsToggle.checked = alertsEnabled;
    // 统一叫「报警」：这一行摘要「已开启/已关闭 · N 个词条」，跟卡片名称
    // 「违禁词报警」、顶栏标签「报警开」用同一个词，不再是「警示」（pm.md #7）
    var sum = watchSummary(alertsEnabled, watchlistCount);
    // 首页「违禁词报警」卡片的灯和状态字：开着绿、关着空心；一条能用的词都没有时红（watchSummary）
    paintTile(watchHead, watchTileLamp, watchMode, sum.tone, sum.mode);
    updateAlertModeTag();
  }

  // 报警小格（状态条）和违禁词报警那一格（停靠栏）：连接中/直播中才有（待机时没有场次可言）。#alert-mode-tag 是小格里的
  // 状态字（以前是「报警开」标签，关着时整个不显示；新界面里报警关着照样有这一格，写「已关闭」，那一格里写 N18）
  function updateAlertModeTag() {
    if (!alertModeTag) return;
    var show = streamActive && alertsEnabled;
    // 「报警开着」仍由 body 的类告诉样式表（以前顶栏要据此给「浮窗」两个字让位，新界面里没有样式再用它）
    document.body.classList.toggle("has-alert-tag", !!show);
    paintAlertHead();
  }

  // 违禁词报警那一格的标题行和报警小格：颜色跟着页面上还在的最重那条走（有精确红，只有变体黄，只有疑似是普通亮灯），
  // 读每条报警已有的分级（.tier-*）。没有报警时：开着写「已开启 · N 个词条」（还没收到条数就只写已开启；收到了而且是 0 写「无可用词条」、红灯），关着写「已关闭」
  var alertBtn = document.getElementById("alert-btn");
  var alertLamp = document.getElementById("alert-lamp");
  var alertStateEl = document.getElementById("alert-state");
  var alertEmpty = document.getElementById("alert-empty");
  var alertChipN = document.getElementById("alert-chip-n");
  var alertToggleBtn = document.getElementById("alert-toggle");
  var alertCellOpen = lsGet("alertPanelOpen") === "1";   // 第一次用收起
  function alertWorst() {
    if (alertList.querySelector(".tier-exact")) return "fail";
    if (alertList.querySelector(".tier-variant")) return "warn";
    return alertList.children.length ? "on" : "";
  }
  // 首页：页面上还留着上一场没清的报警时，状态条照样有报警小格（中性：空心灯加数字，标志的灯不因它变色），
  // 点开是整列面板（和首页的闪购小格同一种做法：#dock.home-sheet.sheet-alerts 只露这一格）；清空了小格就没了。
  // 直播中照旧：小格一直在，那一格在停靠栏里
  var alertSheetOpen = false;
  var alertCloseBtn = document.getElementById("alert-close");
  var alertMenuBtnEl = document.getElementById("alert-menu-btn");
  var alertMenu = document.getElementById("alert-menu");
  function paintAlertHead() {
    if (!alertStateEl) return;
    var n = alertList.children.length;
    if (!streamActive && !n && alertSheetOpen) closeAlertSheet();      // 清空了：首页的整列面板跟着关、小格没了
    if (alertBtn) alertBtn.classList.toggle("hidden", !(streamActive || n > 0));
    alertPanel.classList.toggle("hidden", !(streamActive || alertSheetOpen));
    if (alertMenuBtnEl) alertMenuBtnEl.classList.toggle("hidden", !n);  // 没有报警时标题行不要「⋯」（里面只有清空报警）
    if (!n && alertMenu && isPopoverOpen(alertMenu)) closePanelMenus();
    // 首页那些是上一场的事：中性（空心灯，不上红黄）
    // 报警开着、词条却一条能用的都没有：不会报警，红灯
    var noTerms = alertsEnabled && watchlistCount !== null && watchlistCount <= 0;
    var tone = !streamActive ? "" : n ? alertWorst() : !alertsEnabled ? "" : noTerms ? "fail" : "on";
    var head = n ? LN(n, n + " 条", "1 alert", n + " alerts")
                 : !alertsEnabled ? L("已关闭", "Off")
                 : noTerms ? L("无可用词条", "No usable terms")
                 : watchlistCount > 0 ? LN(watchlistCount, "已开启 · " + watchlistCount + " 个词条",
                                           "On · 1 term", "On · " + watchlistCount + " terms")
                 : L("已开启", "On");
    alertStateEl.textContent = head;
    alertStateEl.classList.toggle("is-fail", tone === "fail");
    alertStateEl.classList.toggle("is-warn", tone === "warn");
    if (alertLamp) alertLamp.className = "lamp" + (tone ? " " + tone : "");
    if (alertEmpty) {
      alertEmpty.classList.toggle("hidden", n > 0);
      alertEmpty.textContent = n ? ""
        : !alertsEnabled ? L("报警已关闭，命中仅记录", "Alerts are off. Matches are only logged.")
        : noTerms ? L("无可用词条，不会报警", "No usable terms. No alerts will show.")
        : L("暂无报警", "No alerts");
    }
    if (alertBtn) {
      alertBtn.classList.toggle("lit", tone === "on");
      alertBtn.classList.toggle("warn", tone === "warn");
      alertBtn.classList.toggle("fail", tone === "fail");
      alertBtn.classList.toggle("no-terms", noTerms && !n);    // 窄一点的英文窗口里样式收掉这几个字（style.css）
      alertBtn.setAttribute("aria-label", L("违禁词报警：", "Banned-Term Alerts: ") + head);
      // 窗口窄于 1200 时小格上没有状态字，只有红点：全句放悬停（宽的那一档也一样）
      alertBtn.title = noTerms && !n ? L("违禁词报警：无可用词条，不会报警", "Banned-Term Alerts: No usable terms. No alerts will show.")
        : L("违禁词报警", "Banned-Term Alerts");
    }
    alertModeTag.textContent = n ? L("{n} 条", "{n}").replace("{n}", String(n))
      : noTerms ? L("无可用词条", "No usable terms") : alertsEnabled ? L("已开启", "On") : L("已关闭", "Off");
    if (alertChipN) {
      alertChipN.textContent = n ? String(n) : "";
      alertChipN.classList.toggle("hidden", !n);
    }
  }
  function setAlertCellOpen(open) {
    alertCellOpen = open;
    lsSet("alertPanelOpen", open ? "1" : "0");
    alertPanel.classList.toggle("open", open);
    setPanelChevron(alertToggleBtn, open);
    if (alertBtn) alertBtn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  // 首页的报警整列面板：开（点报警小格）、关（×、Esc、点外面、打开别的浮层、清空了、开播）
  function openAlertSheet() {
    closeOtherPopovers(dockEl);
    alertSheetOpen = true;
    alertPanel.classList.remove("hidden");
    syncHomeSheet();
    focusPanel(alertPanel);
  }
  function closeAlertSheet() {
    if (!alertSheetOpen) return;
    alertSheetOpen = false;
    if (!streamActive) alertPanel.classList.add("hidden");
    syncHomeSheet();
  }
  // 首页那一整列（#dock.home-sheet）：只有报警那一格（.sheet-alerts）会这样出现，不开就不显示。
  // （第三步以前首页的闪购也用这一列，.sheet-flash；现在闪购在首页的模块卡片里）
  function syncHomeSheet() {
    if (!dockEl) return;
    var alerts = !streamActive && alertSheetOpen;
    dockEl.classList.toggle("home-sheet", alerts);
    dockEl.classList.toggle("sheet-alerts", alerts);
    if (alertBtn) {
      alertBtn.classList.toggle("sheet-open", alerts);
      if (!streamActive) alertBtn.setAttribute("aria-expanded", alerts ? "true" : "false");
      else alertBtn.setAttribute("aria-expanded", alertCellOpen ? "true" : "false");
    }
  }
  alertPanel.classList.toggle("open", alertCellOpen);
  setPanelChevron(alertToggleBtn, alertCellOpen);
  if (alertBtn) alertBtn.setAttribute("aria-expanded", alertCellOpen ? "true" : "false");
  if (alertToggleBtn) alertToggleBtn.addEventListener("click", function () {
    setAlertCellOpen(!alertCellOpen);
    if (alertCellOpen) seeAlertNew();   // 他把报警那一格展开了：860 以下那条汇总算看过
  });
  // 点报警小格：直播中展开那一格、滚到看得见，已经展开就不动（绝不因为点小格而收起）；首页开 / 关整列面板
  if (alertBtn) alertBtn.addEventListener("click", function () {
    if (!streamActive) {
      if (alertSheetOpen) closeAlertSheet(); else openAlertSheet();
      return;
    }
    closeOtherPopovers(null);   // 手机同看、换主播的整列面板盖着停靠栏：先让开（用键盘点不会有「点外面」那一下）
    if (!alertCellOpen) setAlertCellOpen(true);
    revealPanel(alertPanel);
    seeAlertNew();
  });
  if (alertCloseBtn) alertCloseBtn.addEventListener("click", closeAlertSheet);
  // 首页的报警整列面板登记成浮层（同首页闪购那一列，同一个 #dock）：Esc、点外面、打开别的浮层都关它，Esc 后焦点回到报警小格
  registerPopover(dockEl || alertPanel, alertBtn, closeAlertSheet, function () { return !streamActive && alertSheetOpen; });

  // ---- 报警进状态行（今天 → 现在） ----
  // 今天：报警只进报警那一格（和窗口标题），格子收着、或者停靠栏在下面看不见时，来了也看不到。
  // 现在（设计 R1 第 2 条）：
  //   * 精确命中（tier exact）：这一页收到的、不是回放的、报警开着时的，每一条立刻在状态行登记一条出问题的（任何宽度都出），
  //     标题「违禁词“词”」，正文是那句话，译文到了补上（updateExactLine），行内「标为已读」。同级里排最前（conditions.js 的 top）。
  //     「标为已读」只撤这一条、不删报警格里的那一条；「清空报警」全撤；回首页全撤（红线不带回首页）。
  //     只记在这一页的内存里：不发给后端、不同步手机，刷新以后回放进来的旧报警不再弹红（看 msg.replay，和窗口标题同一个判断）。
  //   * 窗口窄于 860（停靠栏接在字幕下面）：变体、疑似不一条一条出，汇总成一条要留意的「N 条新报警 · “词” · 时间」（T13），
  //     点它展开报警那一格并滚到看得见；他展开过报警那一格（箭头、小格、点这一条）或清空报警就撤。860 及以上不出
  var alertLinesBox = document.getElementById("alert-lines");
  var alertNewRow = document.getElementById("alert-new");
  var alertNewBtn = document.getElementById("alert-new-btn");
  var alertNewPrevRow = document.getElementById("alert-new-prev");
  var alertNewPrevBtn = document.getElementById("alert-new-prev-btn");
  // 一条精确命中的键是「编号 + ts」：后端重启以后编号从 1 重新数，只按编号认会把新的一场的第一条当成见过的（复查第 1 轮该改 2）
  var exactLines = Object.create(null);   // 键 → { row, said, context, zh, prevTag }
  var exactLatest = Object.create(null);  // alert_id → 最新那一条的键（译文到了补给它）
  function exactKey(id, msg) { return id + "|" + (msg.ts != null ? msg.ts : ""); }
  var alertNew = { n: 0, term: "", ts: 0 };
  var alertNewPrev = { n: 0, term: "", ts: 0 };   // 换主播以前那一场的汇总（标「上一场」）
  var narrowQuery = typeof window.matchMedia === "function" ? window.matchMedia("(max-width: 859.98px)") : null;
  function narrowWindow() { return !!(narrowQuery && narrowQuery.matches); }
  if (narrowQuery) {
    var onNarrowChange = function () { paintAlertNewLine(); };
    if (typeof narrowQuery.addEventListener === "function") narrowQuery.addEventListener("change", onNarrowChange);
    else if (typeof narrowQuery.addListener === "function") narrowQuery.addListener(onNarrowChange);   // Safari 13 及以前
  }

  function noteAlertForConditions(msg) {
    if (!alertsEnabled || !streamActive) return;
    var exact = (msg.tier || "exact") === "exact";
    // 回放的不登记——只有一种例外：断线、被后端踢掉以后连回来，回放里 ts 晚于断开那一刻的精确命中（断着时来的，
    // 本页没见过）照样登记。刷新后的第一条 hello 没有断开的时刻，回放的一律不登记（复查第 1 轮要拍板 2）
    if (msg.replay && !(exact && alertReplayAfter != null && Number(msg.ts) > alertReplayAfter)) return;
    var id = msg.alert_id != null ? String(msg.alert_id) : "";
    if (exact) {
      if (id) addExactLine(id, msg);
      return;
    }
    alertNew = { n: alertNew.n + 1, term: String(msg.term || ""), ts: msg.ts || Date.now() / 1000 };
    paintAlertNewLine();
  }

  function addExactLine(id, msg) {
    var key = exactKey(id, msg);
    if (!alertLinesBox || exactLines[key]) return;
    var row = document.createElement("div");
    row.className = "alert-line";
    var title = document.createElement("b");
    title.className = "cond-title";
    title.appendChild(document.createTextNode(L("违禁词「", "Banned term “")));
    title.appendChild(nameSpan(String(msg.term || "")));     // 词条是名字
    title.appendChild(document.createTextNode(L("」", "”")));
    row.appendChild(title);
    row.appendChild(document.createTextNode(" "));
    var said = document.createElement("span");
    said.className = "alert-line-msg";
    row.appendChild(said);
    row.appendChild(document.createTextNode(" "));
    var seen = document.createElement("button");
    seen.type = "button";
    seen.className = "btn text small cond-act alert-line-seen";
    seen.textContent = L("标为已读", "Mark as Read");
    seen.addEventListener("click", function () { removeExactLine(key); });
    row.appendChild(seen);
    alertLinesBox.appendChild(row);
    exactLines[key] = { row: row, title: title, said: said, context: String(msg.context || ""), zh: msg.context_zh || "",
                        previous: false };
    exactLatest[id] = key;
    paintExactLine(exactLines[key]);
    conds.set("alert:" + key, "fail", { node: row, top: true });
  }
  // 那句话照原话写，译文到了接在后面的括号里（设计稿的写法）；译不出来就只有原话
  function paintExactLine(line) {
    line.said.textContent = "";
    var orig = document.createElement("span");
    orig.className = "alert-line-orig";
    markBody(orig, true);
    orig.textContent = L("「", "“") + line.context + L("」", "”");
    line.said.appendChild(orig);
    if (line.zh) {
      line.said.appendChild(document.createTextNode(L("（", " (")));
      var zh = document.createElement("span");
      zh.className = "alert-line-zh";
      markBody(zh, true);
      zh.textContent = line.zh;
      line.said.appendChild(zh);
      line.said.appendChild(document.createTextNode(L("）", ")")));
    }
  }
  function updateExactLine(msg) {
    var line = exactLines[exactLatest[String(msg.alert_id)]];
    if (!line || !msg.context_zh) return;
    line.zh = String(msg.context_zh);
    paintExactLine(line);
  }
  function removeExactLine(key) {
    var line = exactLines[key];
    if (!line) return;
    delete exactLines[key];
    for (var id in exactLatest) if (exactLatest[id] === key) delete exactLatest[id];
    if (line.row.parentNode) line.row.parentNode.removeChild(line.row);
    conds.remove("alert:" + key);
  }
  // 换主播（不是回放的 session_break）：上一场的红线留着，标题前加「上一场 · 」（他别以为是新主播说的）；
  // 860 以下那条汇总也一样，换成「上一场」的那一条，新主播的另起一条。回首页、清空报警、标为已读照旧撤（复查第 1 轮要拍板 5）
  function markAlertConditionsPrevious() {
    if (!exactLines) return;
    Object.keys(exactLines).forEach(function (key) {
      var line = exactLines[key];
      if (line.previous) return;
      line.previous = true;
      var tag = document.createElement("span");
      tag.className = "alert-line-prev";
      tag.textContent = L("上一场 · ", "Previous Session · ");
      line.title.insertBefore(tag, line.title.firstChild);
    });
    if (alertNew && alertNew.n) {
      alertNewPrev = { n: alertNewPrev.n + alertNew.n, term: alertNew.term, ts: alertNew.ts };
      alertNew = { n: 0, term: "", ts: 0 };
    }
    paintAlertNewLine();
  }

  function paintAlertNewLine() {
    paintAlertSummary(alertNewRow, alertNewBtn, alertNew, false, "alert-new");
    paintAlertSummary(alertNewPrevRow, alertNewPrevBtn, alertNewPrev, true, "alert-new-prev");
  }
  function paintAlertSummary(row, btn, sum, previous, condId) {
    var show = !!sum && sum.n > 0 && narrowWindow();
    if (row) row.classList.toggle("hidden", !show);
    if (btn && show) {
      var d = new Date(sum.ts * 1000);
      var when = pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
      btn.textContent = "";
      var head = document.createElement("b");
      head.className = "cond-title";
      if (previous) head.appendChild(document.createTextNode(L("上一场 · ", "Previous Session · ")));
      head.appendChild(document.createTextNode(LN(sum.n, sum.n + " 条新报警 · 「", "1 new · “", sum.n + " new · “")));
      head.appendChild(nameSpan(sum.term));
      head.appendChild(document.createTextNode(L("」", "”") + " · " + when));
      btn.appendChild(head);
    }
    conds.toggle(condId, show, "attn", { node: row });
  }
  function seeAlertNew() {
    if (!alertNew || (!alertNew.n && !alertNewPrev.n)) return;
    alertNew = { n: 0, term: "", ts: 0 };
    alertNewPrev = { n: 0, term: "", ts: 0 };
    paintAlertNewLine();
  }
  [alertNewBtn, alertNewPrevBtn].forEach(function (b) {
    if (b) b.addEventListener("click", function () {
      if (!alertCellOpen) setAlertCellOpen(true);
      revealPanel(alertPanel);
      seeAlertNew();
    });
  });

  // 「清空报警」、回首页：状态行里报警的那几条全撤
  function clearAlertConditions() {
    if (!exactLines) return;          // 页面还在加载（这一段还没跑到）时什么都没有
    Object.keys(exactLines).forEach(removeExactLine);
    seeAlertNew();
  }

  // 本场品牌标签：config.active_brand（{id, name} 或 null）来自 hello/config
  // 广播，见 app/pipeline.py _active_brand_info。只存显示名——标签只负责
  // 显示，id 用不上。hello 每次都带真实值（同 alerts_enabled），不猜测、
  // 不沿用上一次连接看到的值，重连/换设备也不会显示错主播的品牌
  var activeBrandName = "";
  function setActiveBrand(info) {
    activeBrandName = info && typeof info === "object" && typeof info.name === "string"
      ? info.name : "";
    updateActiveBrandTag();
  }

  // 只在连接中/直播中且这一场选了品牌时露出（跟 updateAlertModeTag 同一个
  // 逻辑），过长的名字交给 CSS text-overflow 省略号，这里把完整名字放进
  // title 供悬停查看
  // 窗口 1200px 起品牌在状态条（#active-brand-tag），更窄时写在字幕区标题行（#stage-brand）；两处同一个名字、同一个显示条件
  var stageBrand = document.getElementById("stage-brand");
  function updateActiveBrandTag() {
    if (!activeBrandTag) return;
    var show = streamActive && !!activeBrandName;
    activeBrandTag.classList.toggle("hidden", !show);
    if (show) {
      // 状态条上只写名字（前面那道竖线已经把它和主播分开）。悬停提示写「品牌 · 名字」：名字被省略号截断时在这里看全名。
      // 名字是数据，原样接在标签后面（扫描认「标签 · 数据」这种写法，tests/i18n_dom/scan.js mirrorsData）
      activeBrandTag.textContent = "";
      activeBrandTag.appendChild(nameSpan(activeBrandName));   // 品牌名（标签是 inline-block，省略号照样生效）
      activeBrandTag.title = L("品牌", "Brand") + " · " + activeBrandName;
    }
    if (stageBrand) {
      stageBrand.classList.toggle("hidden", !show);
      stageBrand.textContent = "";
      if (show) {
        stageBrand.appendChild(nameSpan(activeBrandName));   // 品牌名
        stageBrand.title = L("品牌", "Brand") + " · " + activeBrandName;   // 同状态条：悬停提示写「品牌 · 名字」
      }
    }
  }

  // 词表条数由 watchSummary（settings-rows.js）统一算成字，跟开关状态无关——没有词就永远不会命中
  function renderWatchlist(msg) {
    if (!watchState) return;
    watchlistCount = msg.count || 0;
    // 不再切 .watch-state.on/.off——旧版靠这两个类换色，这次改版的 style.css
    // 里 .watch-state 从未定义任何样式（词表状态只用文字说明，见 pm.md #7 附带
    // 发现），继续写这两个类只是死代码（engineer.md #7）
    var sum = watchSummary(alertsEnabled, watchlistCount);
    watchState.textContent = sum.state;
    // 展开区「违禁词表」那一行：一条能用的都没有就是红点，写明不会报警
    var tone = sum.configured ? "on" : "fail";
    if (watchListValue) watchListValue.textContent = sum.list;
    if (watchListLamp) watchListLamp.className = "lamp " + tone;
    if (watchListSr) watchListSr.textContent = SC_LEVEL_SR_TEXT[tone] || "";
    paintTile(watchHead, watchTileLamp, watchMode, sum.tone, sum.mode);
    paintAlertHead();         // 违禁词报警那一格的「已开启 · N 个词条」
  }

  // 自检总览图标：颜色和图形一起变，不是只换背景色——还没出结果时
  // 就已经显示绿底对勾，是这次要修的自相矛盾（designer.md #1）。四态都画在
  // 同一个盾牌轮廓上，内部的勾/叹号/叉用状态自己的颜色（跟 .set-icon.<level>
  // 的背景色一致），在纯白盾牌上「抠」出一个同色标记，效果上等价于 SF Symbols
  // 的 xxx.shield.fill 二色画法，不需要真的做镂空
  var SC_SHIELD_D = "M8 1.8 13 3.6v4c0 3.2-2.1 5.6-5 6.6-2.9-1-5-3.4-5-6.6v-4Z";
  var SC_ICON_SVG = {
    checking: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="' + SC_SHIELD_D + '" fill="currentColor"/></svg>',
    pass: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="' + SC_SHIELD_D + '" fill="currentColor"/>' +
      '<path d="M5.8 8 7.4 9.6 10.3 6.5" fill="none" stroke="var(--green)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    warn: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="' + SC_SHIELD_D + '" fill="currentColor"/>' +
      '<path d="M8 5.2v3.4" stroke="var(--orange)" stroke-width="1.6" stroke-linecap="round"/>' +
      '<circle cx="8" cy="10.6" r=".65" fill="var(--orange)"/></svg>',
    fail: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="' + SC_SHIELD_D + '" fill="currentColor"/>' +
      '<path d="M6.1 6.1 9.9 9.9M9.9 6.1 6.1 9.9" stroke="var(--red)" stroke-width="1.6" stroke-linecap="round"/></svg>'
  };
  // level 是背景色（.set-icon.<level>），跟上面 SVG 用哪一种内部标记一一对应
  var SC_ICON_LEVEL = { checking: "gray", pass: "green", warn: "orange", fail: "red" };
  function setSelfcheckIcon(state) {
    if (!scIcon) return;
    scIcon.className = "set-icon " + (SC_ICON_LEVEL[state] || "gray");
    scIcon.innerHTML = SC_ICON_SVG[state] || SC_ICON_SVG.checking;
  }

  // 自检结果。有失败项时默认展开——「功能悄悄坏了」必须让人一眼看到，
  // 全绿时收起来不打扰
  var scLastSig = null;   // 结论没变就别动展开状态
  var SC_LEVEL_SR_TEXT = { warn: L("（提醒）", " (warning)"), fail: L("（异常）", " (issue)") };

  // 自检「语音识别」一行上的「下载」（app/selfcheck.py ACTION_DOWNLOAD_ASR，后端 app/pipeline_asr_fetch.py）：
  // 待机时提前下载识别模型，不用等第一次开播。连接中、直播中、程序未连接时置灰——服务端在这些时候也不下。
  // 正在下载时这一行没有按钮，状态写「下载中」。下完服务端重发这一行：模型下全了就没有 action
  var asrFetchBtn = null;
  var asrFetchBusy = false;
  var asrFetchMb = null;     // 那一行带的 size_mb
  var ASR_FETCH_OFF_STATES = { connecting: true, live: true, offline: true };

  // 首页那颗按钮上的字（自检里那颗下载中就撤掉了，只有「下载」）；多大写在那一行的状态里
  function asrFetchLabel() {
    return asrFetchBusy ? L("下载中", "Downloading…") : L("下载", "Download");
  }

  // 首页那一行、自检那一行的大小：「3.1 GB」「484 MB」；不知道多大是空串
  function asrSizeText(sizeMb) {
    var mb = Number(sizeMb) || 0;
    if (!mb) return "";
    return mb < 1000 ? mb + " MB" : (mb / 1000).toFixed(1) + " GB";
  }

  // 两颗按钮（自检里那颗、首页那颗）同一个置灰规则；首页那颗的字也在这里跟着 asrFetchBusy 变
  function syncAsrFetchBtn() {
    var off = asrFetchBusy || ASR_FETCH_OFF_STATES[statusState] === true;
    if (asrFetchBtn) asrFetchBtn.disabled = off;
    if (asrHintBtn) {
      asrHintBtn.disabled = off;
      asrHintBtn.textContent = asrFetchLabel();
    }
  }

  // 自检那一行当场改成「下载中 · 3.1 GB」、撤掉按钮；键盘焦点原来在按钮上的，挪给行尾的箭头
  function showAsrFetching() {
    var btn = asrFetchBtn, head = btn && btn.parentNode;
    asrFetchBtn = null;
    if (!head) return;
    var value = head.querySelector(".ln-value"), more = head.querySelector(".sc-more");
    var size = asrSizeText(asrFetchMb), focused = document.activeElement === btn;
    if (value) value.textContent = size ? L("下载中 · " + size, "Downloading… " + size) : L("下载中", "Downloading…");
    head.removeChild(btn);
    if (focused && more) more.focus({ preventScroll: true });
  }

  // 两颗按钮点的都是这一下：发出去了首页那颗才变成灰的「下载中」、自检那一行才换状态，只有服务端重发那一行才放回来
  function startAsrFetch() {
    if (!send({ type: "download_asr_model" })) return;    // 断开了：什么都没发出去，按钮照旧
    asrFetchBusy = true;
    showAsrFetching();
    syncAsrFetchBtn();
  }

  function asrFetchButton() {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn small sc-action";
    btn.textContent = L("下载", "Download");
    btn.setAttribute("aria-label", L("下载：语音识别", "Download: Speech Recognition"));
    btn.addEventListener("click", startAsrFetch);
    return btn;
  }

  // 首页输入框下面那一行（#asr-model-hint，2026-10-29 用户选的 launch-2 A）：自检那一行收在「记录与系统 > 启动自检」里，
  // 只有提醒时整行折叠成「N 项提醒」，新装机的中控开播前看不到它。这一行跟自检那一行看同一个 action：
  // 带着才出现（row 是那一行，没有就是 null），下好后服务端重发那一行、没有 action 了，这一行自己消失。
  // 下载中这一行的状态不变（确实还没下完），只有按钮变成灰的「下载中」；进度在顶部横幅里（_provision_note）。
  // 连接中、直播中整个开始面板藏着（setStatus），这里不另外判断
  function renderAsrHint(row) {
    if (!asrHint) return;
    asrHint.classList.toggle("hidden", !row);
    if (!row) return;
    var size = asrSizeText(row.size_mb);
    asrHintState.textContent = L("未下载", "Not downloaded") + (size ? " · " + size : "");
    if (asrHintBtn) asrHintBtn.title = size ? L("约 {size}", "About {size}").replace("{size}", size) : "";
  }

  if (asrHintBtn) asrHintBtn.addEventListener("click", startAsrFetch);

  // 自检行的字段（app/selfcheck.py _check）：每行画成标准的一行，详情一律收着；没给 state 的，那个位置写 detail。
  // 展开与否按行名记住：切回窗口会自动重查、整个列表重画
  var SC_TONE = { ok: "on", warn: "warn", fail: "fail" };

  // 详情块：more，没有就用 fix；「重新检查」在最后。都没有就是 null
  function selfcheckSteps(c) {
    var text = c.more || c.fix;
    if (!text) return null;
    var el = document.createElement("div");
    el.className = "sc-fix";
    // 「完全磁盘访问权限」那几步旁边的按钮，接在 fda 给的那几行后面（drawFdaLines）
    if (fdaItems(c.fda).length) drawFdaLines(el, String(text).split("\n"), c.fda, "btn small sc-fda");
    else el.textContent = text;   // 不再拼「→」：这不是链接，没法点（designer.md #1）
    if (c.recheck) el.appendChild(recheckButton("btn small sc-recheck"));
    return el;
  }

  function selfcheckMore(c, steps) {
    return details.attach({ key: "sc:" + c.name, name: c.name, word: c.more_label, body: steps, cls: "sc-more" });
  }

  function selfcheckLine(c, steps, action) {
    return statusLine(document, {
      tag: "li", cls: "sc-line " + c.level, tone: c.dot === "off" ? "" : SC_TONE[c.level],
      name: c.name, sr: SC_LEVEL_SR_TEXT[c.level], value: c.state || c.detail, note: c.note,
      action: action, more: steps && selfcheckMore(c, steps), body: steps,
    });
  }

  function renderSelfcheck(msg) {
    if (!scBox || !msg.checks) return;
    details.keepFocus(function () { drawSelfcheck(msg); });
  }

  function drawSelfcheck(msg) {
    scRecheckShown = msg.checks.some(function (c) { return !!c.recheck; });
    var sum = msg.summary || {};
    scBox.classList.remove("hidden");
    scHead.classList.toggle("has-fail", sum.fail > 0);
    scHead.classList.toggle("has-warn", !sum.fail && sum.warn > 0);
    // 摘要文案 + 图标状态由 selfcheckSummary（settings-rows.js）统一算，
    // 折叠行要不要跟着自动展开见下面的 nextAutoOpen
    var scSum = selfcheckSummary(sum);
    scSummary.textContent = scSum.text;
    setSelfcheckIcon(scSum.icon);
    scSummary.title = scSummary.textContent;
    paintSelfcheckVerdict(sum);       // 取景框右上角的自检结论，同一份 summary
    scList.innerHTML = "";
    asrFetchBtn = null;
    asrFetchBusy = false;
    var asrRow = null;
    msg.checks.forEach(function (c) {
      var steps = selfcheckSteps(c);
      var action = null;
      if (c.action === "download_asr_model") {
        asrRow = c;
        asrFetchBusy = !!c.busy;
        asrFetchMb = c.size_mb;
        if (!c.busy) action = asrFetchBtn = asrFetchButton();
      }
      scList.appendChild(selfcheckLine(c, steps, action));
    });
    lockCommandsIn(scList);
    renderAsrHint(asrRow);
    syncAsrFetchBtn();
    // 只有结论真的变了才自动展开/收起。重连会重放一次 hello，
    // 那时若无条件重置，正在看明细的人会被收起来。自检这一行的规则是「签名
    // 一变就无条件同步」——从「有失败」变回「全绿」也要跟着收起，所以直接用
    // r.open，不像引擎回退提示那样还要额外判断（见 nextAutoOpen 的注释）
    //
    // 「语音识别」一行带着「下载」也只是提醒，不展开：首页输入框下面那一行在说（renderAsrHint）。
    // 2026-10-29 用户在 launch-2 的三种做法里选的是首页这一行（A），不是让这一行自己展开（B）
    var r = nextAutoOpen(scLastSig, scSum.sig, sum.fail > 0);
    scLastSig = r.sig;
    if (r.changed) setSelfcheckOpen(r.open);
  }

  function setSelfcheckOpen(open) {
    setRowOpen(scHead, scList, open);
  }

  if (scHead) {
    scHead.addEventListener("click", function () {
      setSelfcheckOpen(scList.classList.contains("hidden"));
    });
  }

  if (fixCmdCopy) {
    fixCmdCopy.addEventListener("click", function () { copyCode(fixCmdText, fixCmdCopy); });
  }

  // 「复制」：整段代码（命令、路径）原样放进剪贴板；剪贴板被拒（非 https 等）时至少帮用户选中。
  // #fix-command 和状态横幅里的路径行（bannerPathRow）共用
  function copyCode(codeEl, btn) {
    var text = codeEl.textContent;
    var done = function () {
      btn.textContent = L("已复制", "Copied");
      setTimeout(function () { btn.textContent = L("复制", "Copy"); }, 2000);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () {
        selectCode(codeEl, btn);
      });
    } else {
      selectCode(codeEl, btn);
    }
  }

  // 复制键按系统写：苹果是 ⌘C，Windows 和 Linux 是 Ctrl+C。只影响这颗按钮上的字
  function copyKeyText() {
    var mac = /^(Mac|iPhone|iPad)/.test(navigator.platform || "");
    return mac ? L("按 ⌘C 复制", "Press ⌘C to Copy") : L("按 Ctrl+C 复制", "Press Ctrl+C to Copy");
  }

  function selectCode(codeEl, btn) {
    var range = document.createRange();
    range.selectNodeContents(codeEl);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    btn.textContent = copyKeyText();
    setTimeout(function () { btn.textContent = L("复制", "Copy"); }, 3000);
  }

  // ---- 字幕跟随 ----
  // 「跟随最新」是一个**用户意图**，不是每次都从几何量现算的结论。
  // 现算会在页面不可见时出错：那时 scrollHeight 和 clientHeight 都是 0，
  // `scrollTop = scrollHeight` 变成给 0 赋 0（空操作），而 0-0-0 < 120 又让
  // 判定看起来是「在底部」。于是离开页面期间到达的每一条字幕都没能滚动，
  // 回来时停在旧位置，必须手动往下拖。
  // 初始值 false：页面刚加载默认是首页状态（见 viewTransition），要等真正
  // 进入直播中（exitHomeLayout）才恢复跟随；这之前不该有任何东西把 #history
  // 拽向底部。
  var following = false;
  // 翻上去看的时候（following 为假）又来了几条新字幕，显示在「回到最新」按钮上。
  // 回到底部（点按钮、自己滚下去、清空）就归零；回放的字幕不算
  var captionsBelow = 0;
  var jumpLabel = jumpLatestCaptionsText(0);   // 与 index.html 里的静态文字相同，没变就不重写

  // 记下最近一次真实的用户输入。浏览器在元素重新可渲染时会把 scrollTop
  // 重置为 0 并抛出 scroll 事件，不区分来源的话那次重置会被当成
  // 「用户翻到了顶部」，跟随就此永久关闭。
  var lastUserInput = 0;
  ["wheel", "touchstart", "touchmove", "keydown", "mousedown"].forEach(
    function (name) {
      historyEl.addEventListener(name, function () {
        lastUserInput = Date.now();
      }, { passive: true });
    });

  // 页面最后一次看到的字幕区位置：scroll 事件里记，自己滚完也记（用处见 catchUpScrolls）
  var historySeenTop = 0;
  function historyScrolled() {
    following = nextFollowing(historyEl, following,
                              Date.now() - lastUserInput < 700);
    historySeenTop = historyEl.scrollTop;
    if (following) captionsBelow = 0;
    updateJumpButton();
  }
  historyEl.addEventListener("scroll", historyScrolled, { passive: true });

  // 程序化滚到底必须是**瞬时**的。
  //
  // .history 上有 `scroll-behavior: smooth`，于是 `scrollTop = …` 是一次动画；
  // 而字幕在不断追加，每来一条就重启一次动画，动画永远追不上——实测赋值
  // 999999 之后 scrollTop 仍停在 9。页面不可渲染时更糟：动画连帧都不跑。
  // 这才是「离开页面一会儿回来后停在旧位置」的真正原因。
  //
  // `scrollTo({behavior:"auto"})` 实测也压不住已在进行的动画，所以直接把
  // scroll-behavior 临时关掉再赋值——这一步实测有效（落在精确的最大值上）。
  // 用户自己拖动仍然是平滑的，CSS 原样保留。
  function scrollToBottomNow() {
    var prev = historyEl.style.scrollBehavior;
    historyEl.style.scrollBehavior = "auto";
    historyEl.scrollTop = historyEl.scrollHeight;
    historyEl.style.scrollBehavior = prev;
    historySeenTop = historyEl.scrollTop;
  }

  // 同上，瞬时滚到顶：#start-panel 是 #history 的第一个子元素，进首页状态时
  // 要让它回到视口里。理由同 scrollToBottomNow——.history 的 scroll-behavior:
  // smooth 会让赋值变成一次追不上后续变化的动画，干脆临时关掉。
  function scrollToTopNow() {
    var prev = historyEl.style.scrollBehavior;
    historyEl.style.scrollBehavior = "auto";
    historyEl.scrollTop = 0;
    historyEl.style.scrollBehavior = prev;
    historySeenTop = historyEl.scrollTop;
  }

  function stickToBottom(force) {
    if (force) following = true;
    if (following) {
      scrollToBottomNow();
      captionsBelow = 0;
    }
    updateJumpButton();
  }

  // ---- 首页的模块卡片（第三步） ----
  // 五张：字幕、弹幕留意、违禁词报警、闪购、手机同看（设计 R5 的次序）。DOM 里卡片和它的展开区交替排（键盘 Tab 从卡片直接进
  // 它的展开区），外面各一层 .tile-card 只管这一张在不在（弹幕留意：后端没有这个功能时整张不在，syncGuardSettings；闪购：
  // 和直播时的闪购小格同一个出现条件，paintFlash）。
  // 一次开一张：点开着的那张收起，点别的换成它。开着哪张只记在页面内存里（tileSel，不存本地）：开播时不动它，回首页还是那张，
  // 回首页恢复时也不算「他打开了」（闪购不发 flash_find、不记看过）。会自己开的只有一种：启动时翻译引擎被回退（renderEngine，
  // 条件照旧，自动选中字幕卡片）；别的一概不自动开合。开着的那张没了（闪购没了、弹幕留意没了）：悄悄收起。
  // 展开区排在那一张所在行的正下方是纯样式：这里只写「这是第几张显示着的卡片」（卡片和展开区上的 data-pos，1 起数），
  // style.css「首页：模块卡片」按窗口宽度换成 order 和展开区左上 / 右上的直角；四张时 .tiles 带 n4。不量任何东西。
  // 卡片只开合页面上的东西、不发指令，不进断线置灰的名单（断线时照样能点开看）。
  // 闪购卡片：选中 = 以前首页打开闪购整列面板那一下（flashMarkOpened：算看过、发 flash_find）；收起（再点一次、或换成别的卡片）
  // = 关上那一下（flashMarkClosed：收掉那句结果、「开始」的武装作废、「显示其余 N 个」收回）
  var TILES = [
    { key: "captions", card: engineCard, tile: engineHead, area: engineBody },
    { key: "guard", card: guardCard, tile: guardHead, area: guardBodyEl },
    { key: "watch", card: watchCard, tile: watchHead, area: watchBody },
    { key: "flash", card: flashTileCard, tile: flashTile, area: flashArea },
    { key: "share", card: shareTileCard, tile: shareTile, area: shareArea },
  ];
  var tileSel = null;      // 开着的那张（TILES 的 key）；都收着是 null
  function tileShown(t) { return !!t.tile && !!t.area && !(t.card && t.card.classList.contains("hidden")); }
  function syncTiles() {
    if (!TILES) return;    // 页面加载到一半（这一段还没跑到）时别处先调了：跑到这里时会整份画一次
    var pos = 0;
    TILES.forEach(function (t) {
      if (!t.tile || !t.area) return;
      var shown = tileShown(t);
      if (shown) pos++;
      var p = shown ? String(pos) : "";
      t.tile.setAttribute("data-pos", p);
      t.area.setAttribute("data-pos", p);
      if (!shown && tileSel === t.key) tileSel = null;
      var open = shown && tileSel === t.key;
      setRowOpen(t.tile, t.area, open);
      t.tile.classList.toggle("sel", open);
    });
    if (tilesEl) tilesEl.classList.toggle("n4", pos === 4);
    syncFlashShown();
  }
  function setTileSel(next) {
    var prev = tileSel;
    if (next === prev) return;
    tileSel = next;
    syncTiles();
    if (prev === "flash") flashMarkClosed();
    if (next === "flash" && tileSel === "flash") flashMarkOpened();
  }
  // 点卡片（手上的动作）：开着就收起，别的开着就换成它
  function selectTile(key) { setTileSel(tileSel === key ? null : key); }
  TILES.forEach(function (t) {
    if (t.tile) t.tile.addEventListener("click", function () { selectTile(t.key); });
  });
  syncTiles();

  // ---- 取景框右上角的自检结论（设计 R4） ----
  // 数就是 renderSelfcheck 拿到的 summary（settings-rows.js selfcheckVerdict 算字和颜色）：还没结果是空心灯「检查中」。
  // 点它 = 「记录与系统 > 启动自检」那一行展开（已经展开就不收）、滚到看得见（在 #history 里滚），焦点给 #sc-head。
  // 不弹浮层、不发指令，不进断线置灰的名单。断开超过 20 秒写「—」配虚线灯只是样式（style.css body.offline）
  function paintSelfcheckVerdict(summary) {
    if (!scVerdict) return;
    var v = selfcheckVerdict(summary);
    if (scVerdictText && scVerdictText.textContent !== v.text) scVerdictText.textContent = v.text;
    if (scVerdictLamp) scVerdictLamp.className = "lamp" + (v.tone ? " " + v.tone : "");
    scVerdict.classList.toggle("on", v.tone === "on");
    scVerdict.classList.toggle("warn", v.tone === "warn");
    scVerdict.classList.toggle("fail", v.tone === "fail");
  }
  if (scVerdict) scVerdict.addEventListener("click", function () {
    if (!scBox || scBox.classList.contains("hidden")) return;   // 还没收到自检结果：那一行还不在
    setSelfcheckOpen(true);
    revealPanel(scBox);
    if (scHead && typeof scHead.focus === "function") scHead.focus({ preventScroll: true });
  });

  // ---- 首页 / 直播画面之间挪的四样（第三步） ----
  // 只有一份元素，首页和直播画面各放一处。只在页面第一次加载（首页）、回首页（enterHomeLayout）、开播（exitHomeLayout）时各挪一次；
  // 和本机后台断线（offline）不改首页 / 直播的布局，也就不挪。位置用固定的邻居认：父元素 + 排在它前面的那一个（"first" = 最前面）：
  //   #flash-panel       直播：停靠栏 #flash-cell 里最后；首页：闪购卡片的展开区 #flash-area 里，「停止时提醒」那一行前面
  //   #share-panel       直播：#app-body 里 #switch-panel 前面（整列面板）；首页：手机同看卡片的展开区 #share-area 里
  //   #target-lang-wrap  直播：字幕区标题行 #stage-head 里、字号前面；首页：字幕卡片的展开区 #engine-body 最上面
  //   #clear-btn         直播：字幕区标题行最后；首页：上一场字幕的标题行 #prev-caps-head 里、标题右边
  // 事件都绑在元素自己（和里面的按钮）身上，没有在祖先上委托、没有 closest() 找祖先，挪了照样灵、不用重绑；样式里靠祖先认它们的
  // 几条已经改成不靠祖先（style.css #clear-btn）。挪之前焦点在它里面的，挪完把焦点放回原来那个元素（不滚动）
  var MOVABLES = [
    { el: flashPanel, live: [flashCell, null], home: [flashArea, flashRemindCard] },
    { el: sharePanel, live: [document.getElementById("app-body"), switchPanel], home: [shareArea, null] },
    { el: document.getElementById("target-lang-wrap"), live: [document.getElementById("stage-head"), document.getElementById("font-btn")],
      home: [engineBody, "first"] },
    { el: clearBtn, live: [document.getElementById("stage-head"), null], home: [prevCapsHead, null] },
  ];
  var homePlaced = null;   // 四样此刻在首页的位置（true）还是直播的位置（false）；页面刚加载、还没摆过是 null
  function moveTo(el, parent, before) {
    if (!el || !parent || el.parentNode === parent) return;    // 已经在那里：什么都不做
    var focused = document.activeElement;
    var had = !!focused && focused !== document.body && typeof el.contains === "function" && el.contains(focused);
    var ref = before === "first" ? parent.firstChild : before;
    parent.insertBefore(el, ref && ref.parentNode === parent ? ref : null);
    if (had && document.activeElement !== focused && typeof focused.focus === "function") focused.focus({ preventScroll: true });
  }
  function placeMovables(home) {
    MOVABLES.forEach(function (m) {
      var at = home ? m.home : m.live;
      moveTo(m.el, at[0], at[1]);
    });
    if (homePlaced === home) return;
    homePlaced = home;
    // 手机同看：首页是展开区里的普通一块（没有 .sheet / .popover、不是对话框、不带 .hidden，看不看得见跟着卡片），
    // 它自己的收起 × 首页不显示；直播中照旧是整列面板，开播时是关着的
    if (sharePanel) {
      sharePanel.classList.toggle("sheet", !home);
      sharePanel.classList.toggle("popover", !home);
      sharePanel.classList.toggle("hidden", !home);
      if (home) sharePanel.removeAttribute("role"); else sharePanel.setAttribute("role", "dialog");
    }
    if (shareBtn && !home) shareBtn.setAttribute("aria-expanded", "false");
    if (shareCollapse) shareCollapse.classList.toggle("hidden", home);
    paintFlashControls();    // 「打开闪购助手」的图标：首页在面板里，直播中在标题行
  }
  placeMovables(true);     // 页面刚加载就是首页（body.home）

  // 进入首页状态（viewTransition 的 enterHome）：直播状态从活跃变为非活跃，
  // 或页面刚加载就是非活跃。把上一场直播留下的视觉残留收掉——大字幕、
  // 弹幕面板都是「直播中才有意义」的 UI，赖在待机页面上会压住开始面板、或
  // 让人以为还在直播（2026-09-24 用户报告的残留）。弹幕面板本身的隐藏交给
  // refreshCommentPanel（已在调用处按 streamActive 处理），这里不重复。
  function enterHomeLayout() {
    // 小结卡片：「这一场播上过没有」要在下面两行清掉之前问
    summaryEnterHome(sessionWentLive());
    sessionLiveSeen = false;
    sessionStartedAt = null;  // 停了：这一场的开播时间不算了（后端同时从配置里拿掉，见 app/server.py）
    clearAlertConditions();   // 精确命中的红线、860 以下的汇总那一条不带回首页（首页的报警小格是中性的，乙段那套）
    hideLiveBar();
    following = false;
    captionsBelow = 0;
    scrollToTopNow();
    updateJumpButton();
    // 识别延迟提示只描述正在进行的那一场：后端停止时不会补发 level=ok，
    // 一场在落后状态下结束，这条会一直留在首页上
    healthBar.classList.add("hidden");
    details.forget("health");
    syncHealthCond();
    // 换主播面板只在直播中有意义（按钮本身这时也被隐藏了）：停止之后若还开着，
    // 关掉它，不然会变成一块摆在待机页面上的残留浮层
    closeSwitchPanel();
    // 字号控件首页不显示（style.css body.home），它的「Aa」小浮层也一样
    closeFontPopover();
    // 直播中开着的手机同看整列面板先关上，再把四样（闪购、手机同看、字幕译成、清空字幕）挪到首页的位置
    closeSharePanel();
    placeMovables(true);
    // 直播中收起着的「有新版本」「迁移旧词表」两条，回到首页再露出来
    syncNoticeBars();
  }

  // 离开首页状态（viewTransition 的 exitHome）：直播状态从非活跃变为活跃
  // （点了「开始翻译」、后端确认 connecting/live）。大字幕不在这里主动显示——
  // 它等第一条真正的字幕到达时由 renderCaption 自己揭开；这里只需要让接下来到达的新字幕照常跟到底部。
  function exitHomeLayout() {
    following = true;
    // 四样挪回直播画面的位置：闪购按停靠栏那一格自己记住的开合显示（和首页选没选闪购卡片无关，只切显隐，不算打开或关上），
    // 手机同看整列面板是关着的。首页选中的那张卡片照旧记着，回首页还是它
    placeMovables(false);
    if (alertSheetOpen) {
      alertSheetOpen = false;
      syncHomeSheet();
    }
    paintAlertHead();
    clearRoomInputError();  // 开始面板要收起了；回到首页时输入框里多半已是服务端回填的地址，旧提示不再对得上
    syncNoticeBars();       // 开播：「有新版本」「迁移旧词表」两条先收起（更新进行中的除外）
  }

  // 按钮只在「确实有内容在下面」时出现。不可测量时不显示——那时什么都判断不了，
  // 摆一个按不动的按钮只会添乱。非活跃状态（待机/已结束/出错）下不显示：
  // 那时 #history 顶部是开始面板，「回到最新」没有意义。
  function updateJumpButton() {
    if (!jumpBtn) return;
    var show = streamActive && isMeasurable(historyEl) && !atBottom(historyEl);
    jumpBtn.classList.toggle("hidden", !show);
    var label = jumpLatestCaptionsText(captionsBelow);
    if (label !== jumpLabel) {
      jumpLabel = label;
      setIconText(jumpBtn, "arrow-down", label);
    }
  }

  // 两颗「回到最新」的位置由样式定：各自贴在列表下沿居中（以前大字幕是 fixed 的，要按它的高度算 bottom，jumpBottomPx）

  if (jumpBtn) {
    jumpBtn.addEventListener("click", function () {
      following = true;                 // 点了就是要看最新，恢复跟随
      captionsBelow = 0;
      scrollToBottomNow();
      updateJumpButton();
    });
  }

  // 重新可见/重新获得焦点时补一次：不可见期间的滚动请求全部落空了。
  // rAF 等布局稳定后再滚——刚显示出来时尺寸还没算完。
  // 到那一帧再看一眼还跟不跟：点「停止」时窗口先收到 focus，排下这一帧；停止的状态若赶在
  // 这一帧之前到达，页面已经回到首页、滚到顶（enterHomeLayout），这一帧不能再把它拽到底
  // ——10-15 实测停止后偶尔停在「上一场字幕」底部，就是这一帧晚到了。
  function resync() {
    if (document.hidden || !following) return;
    requestAnimationFrame(function () { if (following) scrollToBottomNow(); });
  }

  document.addEventListener("visibilitychange", resync);
  window.addEventListener("focus", resync);
  window.addEventListener("resize", resync);
  document.addEventListener("visibilitychange", resyncComments);
  window.addEventListener("focus", resyncComments);
  window.addEventListener("resize", resyncComments);
  // 用户的滚动先改了位置、scroll 事件要等浏览器下一帧才发：系统网页引擎（WKWebView，Mac 上的桌面窗口用的就是它）里真滚轮也有这段
  // 空档（12-17 实测）。空档里来一句字幕、或者 2 秒补滚到点，读到的还是旧的「在跟随」，就把他刚翻上去的拽回底部，
  // 随后那个 scroll 事件又读到「在底部」，跟随照旧开着——往上翻被拽回。所以这几处动手之前，先照 scroll 事件的规则把这次
  // 滚动认下来。只在刚有用户输入时认（别的原因改了位置，等 scroll 事件照旧处理）；要在本轮改动页面之前认：
  // 消息处理里新加的字幕会让离底变远，那不是用户翻的
  function catchUpScrolls() {
    var now = Date.now();
    if (now - lastUserInput < 700 && historyEl.scrollTop !== historySeenTop) historyScrolled();
    if (now - lastCommentInput < 700 && commentList.scrollTop !== commentSeenTop) commentScrolled();
  }

  // 兜底：桌面窗口被遮挡时 visibilitychange 未必触发。跟随状态下若发现
  // 不在底部就补上，代价是每 2 秒读一次几何量。
  // 列表自己变矮（当前字幕换成长句、状态行展开、页脚长高、停靠栏里别的格子展开）时，正贴底看的人不被落下：
  // 盯着两个滚动容器自己的大小，变了而且正跟随着就再贴一次底。只在大小真的变了时回调，不是每来一句字幕都量
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(function () { if (following && !document.hidden) scrollToBottomNow(); }).observe(historyEl);
    new ResizeObserver(function () { if (commentFollowing && !document.hidden) commentsToBottomNow(); }).observe(commentList);
  }
  setInterval(function () {
    if (document.hidden) return;
    catchUpScrolls();
    if (needsResync(historyEl, following)) scrollToBottomNow();
    if (needsResync(commentList, commentFollowing)) commentsToBottomNow();
    updateJumpButton();
    updateCommentJump();
  }, 2000);

  // ---- 翻译引擎 ----
  // 需要密钥的引擎才显示密钥框；已经填过的显示尾四位作为占位，
  // 用户不重填就沿用旧的（页面永远拿不到完整密钥）。
  var KEY_ENV = { deepl: "DEEPL_API_KEY", claude: "ANTHROPIC_API_KEY",
                  openai: "OPENAI_API_KEY" };
  // 引擎下面那一行：main 是主行，detail 是点开才看得到的详情（没有就没有箭头）。发给谁、怎么计费必须在 main 里。
  // auto 的 main 与 index.html #engine-note 的初值是同一句（首帧不闪另一种语言）
  var KEEP_KEY = L("密钥框留空时，继续使用已保存的密钥。", "Leave the key field blank to keep the saved key.");
  var WORKSPACE_WHERE = L("可在 Claude Console 的 Workspaces 页面查看。",
                          "It’s listed on the Workspaces page in the Claude Console.");
  var NOTES = {
    auto: { main: L("本地模型不可用时，字幕将发送至 Google", "Without a local model, captions are sent to Google"),
            detail: [L("优先使用本地模型翻译。", "A local model is used first."),
                     L("本地模型未安装、未运行或未下载完成时，改用 Google 免费接口。",
                       "Google (free) is used when the local model isn’t installed, running, or downloaded.")] },
    hymt2: { main: L("在本机翻译", "Translates on this computer"), detail: [] },
    "hymt2-7b": { main: L("在本机翻译，报警可能延后", "Translates on this computer, may delay alerts"),
                  detail: [L("术语翻译更准确。", "Terms are translated more accurately."),
                           L("与语音识别共用内存，内存占用高于 1.8B。",
                             "It shares memory with speech recognition and uses more than 1.8B.")] },
    // 有用量数据时，syncEngineRow 在详情最前面再加一行（engineUsageNote）
    deepl: { main: L("字幕将发送至 DeepL", "Captions are sent to DeepL"),
             detail: [L("额度和计费由 DeepL 账户方案决定。", "Your DeepL plan sets the quota and billing."), KEEP_KEY] },
    // 观众弹幕和重译也走 Claude（2026-10-13）：数据去哪了不能含糊
    claude: { main: L("字幕和弹幕将发送至 Anthropic，按用量计费",
                      "Captions and comments are sent to Anthropic, billed by usage"),
              detail: [L("重译请求同样发送至 Anthropic 并计费。",
                         "Retranslation requests are also sent to Anthropic and billed."),
                       KEEP_KEY,
                       L("密钥未绑定工作区时，需填写工作区 ID。可在 Claude Console 的 Workspaces 页面查看，以 wrkspc_ 开头。",
                         "A key that isn’t scoped to a workspace needs a workspace ID. It starts with wrkspc_ and is " +
                         "listed on the Workspaces page in the Claude Console.")] },
    openai: { main: L("字幕将发送至接口提供方，按用量计费", "Captions are sent to the API provider, billed by usage"),
              detail: [KEEP_KEY] },
    // 不写 rate limit 一类的词（CLAUDE.md 第八条的禁用词对全仓英文都查）
    google: { main: L("字幕将发送至 Google", "Captions are sent to Google"),
              detail: [L("Google 按 IP 限制请求次数。达到上限时，字幕显示原文。",
                         "Google caps how many requests one IP address can make. At the cap, captions show the " +
                         "original text.")] },
    none: { main: L("仅显示原文", "Original text only"), detail: [] }
  };
  if (engineMore && engineDetail) details.attach({ key: "set:engine", btn: engineMore, body: engineDetail });
  // 设置里详情的字固定、写在 index.html 里的几对：品牌词表、弹幕留意、发给 Anthropic 的内容、违禁词表
  [["set:brand", "brand-hint"], ["set:guard", "guard"], ["set:guard-privacy", "guard-privacy"], ["set:watch", "watch-list"]].forEach(function (pair) {
    var btn = document.getElementById(pair[1] + "-more"), body = document.getElementById(pair[1] + "-detail");
    if (btn && body) details.attach({ key: pair[0], btn: btn, body: body });
  });
  var engineUsageNote = "";   // DeepL 用量那一行（engineSummary 的 usageNote），没有是空串
  var engineKeys = {};
  var engineWorkspaceId = "";   // 在用的 Claude 工作区 ID（不是密钥，服务端照原样给；没填是空串）
  // 工作区 ID 的样子（app/translator.py WORKSPACE_ID_RE）：不像就不发，免得刚粘贴的密钥跟着白填
  var WORKSPACE_ID_RE = /^wrkspc_[A-Za-z0-9_-]+$/;
  var engineNoteSig = null;   // 上一次的回退提示；变了才自动展开，重连回放不反复弹开

  function renderEngine(info) {
    if (!engineSelect) return;
    engineKeys = info.keys || {};
    engineWorkspaceId = typeof info.workspace_id === "string" ? info.workspace_id : "";
    engineSelect.value = info.engine || "auto";
    commentRedoEngine = info.active || "";
    syncAllCommentRedo();     // 字幕引擎换了：已经画出来的「重译」按钮跟着变灰或可点
    if (guardDrawerOpen) drawGuardDrawer();
    // 说人话的引擎名由服务端给（app/translator.py engine_label），页面不再自己
    // 维护一份对照表——以前这里的 ENGINE_LABEL 和服务端那份已经不一致（同一个
    // openai 一边叫「OpenAI 兼容接口」一边叫「OpenAI」，见 pm.md #7）。摘要文案
    // 本身由 engineSummary（settings-rows.js）算，这里只管把它塞进 DOM
    var engSum = engineSummary(info);
    // 首页「字幕」卡片：灯和状态字「已开启」，启动时被回退是黄「备用引擎」（设计 T10）；
    // 下面一行是在用的引擎名（#engine-active，不带「备用引擎 · 」，整句在它的 title 里）
    // 本地模型未下载（选了本地引擎、还没下好、先用着别的）不算回退：卡片照旧绿灯「已开启」，不变黄（说明在展开区里）
    var fellBack = engSum.hasNote && !engSum.waiting;
    paintTile(engineHead, engineTileLamp, engineTileState, fellBack ? "warn" : "on",
              fellBack ? L("备用引擎", "Fallback") : L("已开启", "On"));
    // 本地模型未下载：第三行写「{引擎} · 本地模型未下载」的整句（次要字色、可折两行），灯和状态字仍是绿的「已开启」；回退照旧只写引擎名（黄灯说回退）
    paintDotParts(engineActive, engSum.waiting ? engSum.text : engSum.label);
    engineActive.title = engSum.text;
    engineUsageNote = engSum.usageNote;
    // 引擎被回退、本地模型未下载的提示（如「DeepL 未配置密钥，字幕可能发送至 Google」，来自 app/translator.py
    // restore_engine），压过常规说明——用户上次的选择被改掉了，必须看得见。第一行是主行，换行以后是详情
    // 本地模型未下载（程序自己在下，下好自己换）不要人动手：不带圆点，只有这期间完全没有翻译时才是黄点；回退（缺密钥等）是黄点
    if (engSum.hasNote) {
      syncEngineFields();
      drawEngineNote(mainLine(String(info.note)), foldLines(info.note).slice(1),
                     fellBack || !info.active ? "warn" : "", "note:" + engSum.sig);
    } else {
      syncEngineRow();
    }
    // 「上次的选择被改掉了」不能藏在折叠里：卡片标黄（上面），提示内容变了就自动选中字幕卡片
    // （一次开一张：别的卡片开着就换成它。这是首页唯一会自己开的卡片）
    if (engineHead) engineHead.classList.toggle("has-warn", fellBack);
    // 同一条提示重放（sig 没变）不重开；换了新提示才展开；提示被清除时签名
    // 也会变，但只有 engSum.hasNote 为真才应用 open——不能把用户正开着看的卡片
    // 强制收起（nextAutoOpen 的注释里解释了这一步为什么不能合并进纯函数）
    var r = nextAutoOpen(engineNoteSig, engSum.sig, true);
    engineNoteSig = r.sig;
    if (r.changed && engSum.hasNote) setTileSel("captions");
    syncGuardSettings();      // 弹幕留意选了 Claude 时要不要显示密钥框，看的是同一个 Claude 密钥
  }

  // 引擎下面那一行：圆点（tone 空着就不画）、主行、行尾的详情。sig 变了（换了引擎、换了一条提示）详情收起
  function drawEngineNote(main, detail, tone, sig) {
    engineNote.textContent = main;
    if (engineNoteLamp) engineNoteLamp.className = "lamp " + (tone || "hidden");
    if (engineNoteSr) engineNoteSr.textContent = SC_LEVEL_SR_TEXT[tone] || "";
    details.fill("set:engine", detail, sig);
  }

  function syncEngineRow() {
    syncEngineFields();
    var engine = engineSelect.value;
    var note = NOTES[engine] || { main: "", detail: [] };
    var lines = engine === "deepl" && engineUsageNote ? [engineUsageNote].concat(note.detail) : note.detail;
    drawEngineNote(note.main, lines, "", engine);
  }

  function syncEngineFields() {
    var env = KEY_ENV[engineSelect.value];
    engineKey.classList.toggle("hidden", !env);
    if (env) {
      var have = engineKeys[env];
      engineKey.value = "";
      // have 是打过码的尾四位（app/translator.py mask_key：「…abcd」）
      engineKey.placeholder = have ? L("已保存 " + have, "Saved " + have)
                                   : L("API 密钥", "API key");
    }
    // 工作区 ID 只有 Claude 要（不绑工作区的密钥）：选别的引擎时收起，框里回到在用的那个
    var claude = engineSelect.value === "claude";
    if (engineWorkspaceRow) engineWorkspaceRow.classList.toggle("hidden", !claude);
    if (engineWorkspace) engineWorkspace.value = engineWorkspaceId;
  }

  if (engineSelect) {
    engineSelect.addEventListener("change", syncEngineRow);
    engineSave.addEventListener("click", function () {
      var claude = engineSelect.value === "claude";
      var workspace = claude && engineWorkspace ? engineWorkspace.value.trim() : null;
      if (workspace && !WORKSPACE_ID_RE.test(workspace)) {
        // 和服务端那句同一句（app/pipeline.py set_engine）：服务端也会拦，这里先拦是为了不清掉密钥框
        drawEngineNote(L("未保存，工作区 ID 格式不正确", "Not saved. Workspace ID format is incorrect."),
                       [L("工作区 ID 以 wrkspc_ 开头，后接字母和数字。",
                          "A workspace ID starts with wrkspc_, followed by letters and numbers."), WORKSPACE_WHERE],
                       "fail", "workspace");
        return;
      }
      engineSave.disabled = true;
      engineSave.textContent = L("保存中", "Saving…");
      var msg = { type: "set_engine", engine: engineSelect.value,
                  api_key: engineKey.value || null };
      if (claude) msg.workspace_id = workspace;
      send(msg);
      engineKey.value = "";
      setTimeout(function () {
        engineSave.disabled = false;
        engineSave.textContent = L("保存", "Save");
      }, 2500);
    });
  }

  // ---- 字幕记录（「记录与系统」里的一行，app/pipeline_transcript.py） ----
  function renderTranscripts(info) {
    if (transcriptSummaryEl) transcriptSummaryEl.textContent = transcriptSummary(info);
  }
  // 按钮下面那一行：圆点、主行，有详情的行尾多一颗「详情」。第一行是主行，换行以后是详情（和提示类文字同一个约定，见 foldLines）
  if (transcriptMore) details.attach({ key: "transcript:where", btn: transcriptMore, body: document.getElementById("transcript-where") });
  function showTranscriptStatus(text, tone) {
    if (!transcriptStatusEl) return;
    var lines = foldLines(text);
    details.attach({ key: "transcript:status", btn: transcriptStatusMore, body: transcriptDetail, name: lines[0], sig: text });
    details.fill("transcript:status", lines.slice(1), text);
    transcriptLamp.className = "lamp" + (tone ? " " + tone : "");
    transcriptLine.classList.remove("hidden");
    transcriptStatusEl.textContent = lines[0];
  }
  if (transcriptExportBtn) {
    transcriptExportBtn.addEventListener("click", function () {
      showTranscriptStatus(L("导出中", "Exporting…"));
      if (!send({ type: "export_transcript" })) {
        showTranscriptStatus(L("程序未连接，操作未执行", "App not connected. Nothing was done."), "warn");
      }
    });
  }
  if (transcriptDirBtn) {
    transcriptDirBtn.addEventListener("click", function () { send({ type: "open_transcripts_dir" }); });
  }

  // ---- 每场回顾（「记录与系统」里的一行，app/pipeline_recap.py、web/recap.js） ----
  function renderRecapSummary(info) {
    if (recapSummaryEl) recapSummaryEl.textContent = recapSummary(info, Date.now());
  }
  function recapNote(text, tone) {
    if (!recapView) return;
    while (recapView.firstChild) recapView.removeChild(recapView.firstChild);
    recapView.appendChild(statusLine(document, { tone: tone || "", name: text }));
  }
  function askRecap(id) {
    wantedRecapId = id || "latest";
    clearGoods();                                  // 上一场的商品清单不留在新场次下面
    var msg = { type: "recap_get" };
    if (id) msg.id = id;
    if (!send(msg)) {
      recapNote(L("程序未连接，操作未执行", "App not connected. Nothing was done."), "warn");
    }
  }
  function applyRecap(msg) {
    if (!recapView || !recapSelect) return;
    if (msg.asked !== wantedRecapId) return;        // 迟到的旧回包
    var list = Array.isArray(msg.list) ? msg.list : [];
    var shown = msg.recap && msg.recap.id ? msg.recap.id : null;
    recapSelect.classList.toggle("hidden", !list.length);
    renderRecapSelect(document, recapSelect, list, shown, Date.now());
    details.keepFocus(function () { renderRecap(document, recapView, msg.recap || null, list, Date.now(), details); });
    askGoods(shown);
  }

  // ---- 商品清单（回顾下面那一块，web/goods.js、app/pipeline_goods.py） ----
  // 画好一场回顾才问一次这一场的清单（goods_get：只读本机，什么都不发出去）。整理是真的把字幕原文发给 Anthropic、要花钱，
  // 只从下面按钮的点击里发，别处一律不许发（tests/goods.test.mjs 钉着）。回包来之前整块藏着，换场次先收起再问。
  function clearGoods() {
    wantedGoodsId = null;
    goodsNow = null;
    goodsBusy = goodsUnsent = false;
    if (!goodsBox) return;
    goodsBox.classList.add("hidden");
    setGoodsStatus(goodsSays(""), "");
    renderGoods(document, goodsView, null, null, details);
  }
  if (goodsMore) details.attach({ key: "goods:sends", btn: goodsMore, body: document.getElementById("goods-detail") });
  // 那一行的圆点、状态、小字和没成功时的详情（goods.js goodsSays 的形状）。sig 是哪一种状况，换了一种，展开着的就收起。
  // 详情按钮有两颗，一次只露一颗：带字的在生成按钮左边（先去别处处理），只有箭头的在最右（再点一次就行）
  function setGoodsStatus(says, tone, sig) {
    goodsLamp.className = "lamp" + (tone ? " " + tone : "");
    if (goodsStatus.textContent !== says.text) goodsStatus.textContent = says.text;      // 一样的字不重写：读屏会再念一遍
    goodsNote.textContent = says.note;
    goodsNote.classList.toggle("hidden", !says.note);
    details.attach({ key: "goods:steps", btn: goodsSteps, body: goodsStepsBody, name: says.text, sig: sig });
    details.attach({ key: "goods:error", btn: goodsError, body: goodsErrorBody, name: says.text, sig: sig });
    details.fill("goods:steps", says.word ? says.lines : [], sig);
    details.fill("goods:error", says.word ? [] : says.lines, sig);
  }
  function paintGoodsButton() {
    if (!goodsMake) return;
    goodsMake.textContent = goodsButtonText(goodsNow, goodsUnsent);
    goodsMake.setAttribute("aria-label", goodsButtonLabel(goodsNow, goodsUnsent));
    goodsMake.disabled = goodsBusy || commandsLocked() || goodsButtonOff(goodsNow && goodsNow.state);
  }
  function askGoods(id) {
    if (id !== wantedGoodsId) clearGoods();
    if (!id || !goodsBox) return;
    wantedGoodsId = id;
    send({ type: "goods_get", id: id });
  }
  // 重连以后：断开前点了整理、或正在整理的，进度和结果可能在断开时丢了，再问一次，免得按钮一直灰着。
  // 断开前的回答是「正在直播」的也再问：下播那一刻后端会自己再发一次（app/pipeline_goods.py），断开时会错过。
  // 问了还没拿到回包就断开的（goodsNow 还是空的）也再问：不然这一块一直不出现。断开时点了整理、没发出去的也再问：
  // 不然那句「程序未连接」连回来以后还留着。这一问只读本机，不外发
  function recheckGoods() {
    if (wantedGoodsId && (!goodsNow || goodsBusy || goodsUnsent || goodsNow.state === "working" || goodsNow.state === "live")) {
      askGoods(wantedGoodsId);
    }
  }
  function applyGoods(msg) {
    if (!goodsBox || !wantedGoodsId || msg.asked !== wantedGoodsId) return;
    goodsNow = msg;
    goodsBusy = goodsUnsent = false;
    var demo = msg.state === "demo";
    var list = demo ? null : msg.list;
    var nothing = goodsNothingToMake(msg.state);
    details.fill("goods:sends", nothing ? [] : goodsSendsLines(msg.lines, !!list));     // 没东西可生成时箭头和详情也藏起来
    goodsSends.classList.toggle("hidden", nothing);
    goodsMake.classList.toggle("hidden", nothing);
    setGoodsStatus(goodsStatusText(msg), goodsTone(msg), msg.state === "failed" && msg.error ? msg.error.code : msg.state);
    details.keepFocus(function () {
      renderGoods(document, goodsView, list, list ? recapWhen(list.made_at, Date.now()) : null, details);
    });
    paintGoodsButton();
    goodsBox.classList.toggle("hidden", demo);
  }
  if (goodsMake) {
    goodsMake.addEventListener("click", function () {
      if (!wantedGoodsId || goodsBusy) return;
      goodsBusy = send({ type: "goods_make", id: wantedGoodsId });      // 发出去了就置灰等回包；发不出去不置灰，可以再点
      goodsUnsent = !goodsBusy;
      setGoodsStatus(goodsSays(goodsBusy ? goodsProgressText(null)
        : L("程序未连接，操作未执行", "App not connected. Nothing was done.")), goodsBusy ? "" : "warn");
      paintGoodsButton();
    });
  }
  if (recapHead && recapBody) {
    recapHead.addEventListener("click", function () {
      var opening = recapBody.classList.contains("hidden");
      setRowOpen(recapHead, recapBody, opening);
      if (opening) {
        recapNote(L("加载中", "Loading…"));
        askRecap(null);
      }
    });
  }
  if (recapSelect) {
    recapSelect.addEventListener("change", function () {
      if (recapSelect.value) askRecap(recapSelect.value);
    });
  }

  // ---- 播完的小结卡片（#last-summary，设计 R9） ----
  // 这一场播上过、停了 / 下播 / 出错回到首页时，取景框上面出一张卡片：这一场「每场回顾」里的五个数（时长、声音接收、中断、
  // 违禁词报警、闪购续开），字和格式用 recap.js 的。后端一个字段没加，用的是现成的两样消息：
  //   - config.recap_summary {id, started_at, …}：每一场收尾（关审计）以后，后端在后台重算「最近一场」，变了才推（app/pipeline_recap.py）；
  //   - recap_get {id} → {type: "recap", asked: id, recap}：「每场回顾」那一行用的同一条，带 id 只要那一场。
  // 不轮询：回首页时先出等的样子（空心灯「整理中」），这一场的摘要推来了，按它的 id 要一次；摘要或回包
  // 30 秒（SUMMARY_WAIT_MS）没来就收起，不报错。
  //
  // 不许冒出上上场的。后端的次序：点停止是先发 status idle（「正在停止…」）、再关审计、再在后台算摘要；
  // 下播是先发 status ended 再关；出错收尾是先关审计（摘要已经在后台算了）、外层才发 status error，摘要可能比回首页先到；
  // 换主播不发 idle，上一位那段的审计在新一场的 session_break 前后关，它的摘要在这一场进行中的任何时候都可能到。
  // 所以一条摘要要过两关才算这一场的（summaryUsable）：
  //   1. id 和这一场开始时手上那条不一样（sumTrack.baseId：从首页进到连接中那一刻记，这一场的 session_break 来了再记一次）；
  //   2. started_at 不早于这一场开始（sumTrack.since，秒：先记页面的时钟，收到这一场的 session_break 换成它带的 ts，两个都是这台电脑的
  //      墙上时间）。上一场、换主播以前那段要进回顾的列表至少播了 30 秒（app/session_recap.py MIN_SESSION_SEC），开始时间一定早于这一刻
  //      30 秒以上；这一场的审计在 session_break 之后才建，started_at 只到秒，往前放 SUMMARY_SLACK_SEC 秒。
  //   第 2 关挡的是第 1 关挡不住的两种：上一场停了马上又开、它的摘要这一场开始以后才到；换主播以前那段的摘要换完才到。
  // 两关都过、却比回首页先到的，先存着（sumTrack.cand），回首页时直接要。
  // 不出的：页面打开时已经在连接中、直播中的那一场（刷新后不补出）；一开始就没连上（没到过直播中）；演示模式（演示的字幕都带
  // demo: true，后端演示模式也从来不推摘要）：这一场里、或这条连接上见过一条演示字幕就不出。
  // 不碰每场回顾那一行：卡片只认自己发的那个 id（sumTrack.asked），那一行只认 wantedRecapId。点「查看回顾」才是那一行自己的请求。
  // 卡片和两个按钮只开合页面上的东西（不进 COMMAND_LOCK）：断线时照旧显示、照样能点。
  var SUMMARY_WAIT_MS = 30000;
  var SUMMARY_SLACK_SEC = 5;

  // "2026-12-17T19:54:03"（后端写的本地时间，不带时区）→ 秒。按本地时间拆开算，不交给 Date 去猜时区；认不出返回 null
  function recapLocalSec(iso) {
    var m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?/.exec(typeof iso === "string" ? iso : "");
    if (!m) return null;
    var t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0)).getTime();
    return isFinite(t) ? t / 1000 : null;
  }
  // 同上 → "19:54"；认不出返回 null
  function recapClock(iso) {
    var m = /^\d{4}-\d\d-\d\d[T ](\d\d):(\d\d)/.exec(typeof iso === "string" ? iso : "");
    return m ? m[1] + ":" + m[2] : null;
  }
  // 卡片上的五个数：[名字, 字或 null]，null 画成「—」。和每场回顾那一页同一份数据、同一套函数：时长 recapDuration(duration_sec)、
  // 声音接收 heard.pct（只写数，是估的这件事在每场回顾里说）、中断 breaks、违禁词报警 alerts（一个总数，同回顾）、闪购续开
  // flash.renewals（这一场没有闪购记录 has_rounds 不是 true 时没有，整格不出）。后三个只写数，单位在名字里（设计 R9 的画法）
  function summaryFigures(recap) {
    var num = function (v) { var n = recapCount(v); return n === null ? null : recapUsageNum(n, ","); };
    var flash = recap.flash && typeof recap.flash === "object" ? recap.flash : null;
    var pct = recap.heard && typeof recap.heard === "object" ? recap.heard.pct : null;
    var heard = typeof pct === "number" && isFinite(pct) ? Math.max(0, Math.min(100, Math.round(pct))) + "%" : null;
    return [
      ["length", recapDuration(recap.duration_sec)],
      ["heard", heard],
      ["breaks", num(recap.breaks)],
      ["alerts", num(recap.alerts)],
      ["renewals", flash && flash.has_rounds === true ? num(flash.renewals) : null],
    ];
  }
  // 没有收尾记录时那一句：照回顾的说法（recap.js recapNotes 里只在 complete 为 false 时才有的那几句）
  function summaryIncompleteNote() {
    var without = recapNotes({ complete: true });
    return recapNotes({ complete: false }).filter(function (s) { return without.indexOf(s) < 0; }).join(" ");
  }

  function summaryUsable(info) {
    var t = sumTrack;
    if (!t || !info || typeof info !== "object" || typeof info.id !== "string" || !info.id) return false;
    if (info.id === t.baseId) return false;
    var at = recapLocalSec(info.started_at);
    return at !== null && at >= t.since - SUMMARY_SLACK_SEC;
  }
  function summaryCollapse() {
    if (sumTrack && sumTrack.timer) clearTimeout(sumTrack.timer);
    sumTrack = null;
    if (sumCard) sumCard.classList.add("hidden");
  }
  function summaryTimer() {
    var t = sumTrack;
    if (t.timer) clearTimeout(t.timer);
    t.timer = setTimeout(function () {
      t.timer = null;
      if (sumTrack === t && !t.shown) summaryCollapse();     // 摘要或回包 30 秒没来：收起，不报错
    }, SUMMARY_WAIT_MS);
  }
  // 头一行：@账号（这一场的 session_break 带的主播名，没有就取输入框里的；名字，标 translate="no"、等宽），开始–结束（回顾里的；
  // 没有收尾记录的不写结束时间）。等的时候还不知道回顾里的时间，只写账号
  function paintSummaryHead(recap) {
    var handle = sumTrack && sumTrack.handle ? "@" + sumTrack.handle : "";
    if (sumHandleEl) {
      sumHandleEl.textContent = "";
      if (handle) sumHandleEl.appendChild(handleSpan(handle));   // 主播名
      sumHandleEl.classList.toggle("hidden", !handle);
    }
    var start = recap ? recapClock(recap.started_at) : null;
    var end = recap && recap.complete === true ? recapClock(recap.ended_at) : null;
    var when = start ? (end ? start + " – " + end : start) : "";
    if (sumWhenEl) {
      sumWhenEl.textContent = when;
      sumWhenEl.classList.toggle("hidden", !when);
    }
  }
  function showSummaryWait() {
    paintSummaryHead(null);
    if (sumWaitEl) sumWaitEl.classList.remove("hidden");
    if (sumFigsEl) sumFigsEl.classList.add("hidden");
    if (sumNoteEl) sumNoteEl.classList.add("hidden");
    if (sumOpenRecap) sumOpenRecap.disabled = true;      // 还不知道是哪一场
    if (sumCard) sumCard.classList.remove("hidden");
  }
  function paintSummary(recap) {
    paintSummaryHead(recap);
    summaryFigures(recap).forEach(function (f) {
      var value = document.getElementById("sum-" + f[0]);
      var box = document.getElementById("sum-fig-" + f[0]);
      if (value) value.textContent = f[1] === null ? "—" : f[1];
      if (box) box.classList.toggle("missing", f[1] === null);
      if (box && f[0] === "renewals") box.classList.toggle("hidden", f[1] === null);   // 没有闪购记录：整格不出
    });
    var whole = recap.complete === true;
    if (sumNoteEl) {
      sumNoteEl.textContent = whole ? "" : summaryIncompleteNote();
      sumNoteEl.classList.toggle("hidden", whole);
    }
    if (sumWaitEl) sumWaitEl.classList.add("hidden");
    if (sumFigsEl) sumFigsEl.classList.remove("hidden");
    if (sumOpenRecap) sumOpenRecap.disabled = false;
    if (sumCard) sumCard.classList.remove("hidden");
  }
  function askSummaryRecap(id) {
    var t = sumTrack;
    t.cand = id;
    // 发不出去（和后台断开着）不算要过：连回来的 hello 会再带上这条摘要，那时再要
    t.asked = send({ type: "recap_get", id: id }) ? id : null;
    summaryTimer();     // 回包也只等 30 秒
  }

  // 收到一条摘要（config 广播，或 hello 里带的）
  function summaryHeard(info, fromHello) {
    sumLastId = info && typeof info === "object" && typeof info.id === "string" && info.id ? info.id : null;
    var t = sumTrack;
    if (!summaryUsable(info)) return;
    if (!t.home) {                                   // 比回首页先到（出错收尾）：先存着
      t.cand = info.id;
      return;
    }
    if (t.shown === info.id) return;                 // 已经画着这一场
    if (t.asked === info.id && !fromHello) return;   // 要过了、在等回包；hello 是重连上来的，断开前那次的回包可能丢了，再要一次
    if (t.shown) showSummaryWait();                  // 画着的不是它（碰不到，兜底）：回到等的样子再要
    t.shown = null;
    askSummaryRecap(info.id);
  }
  // 离开首页（进到连接中、直播中）：收起上一场的卡片。fromHome（本页看着从首页开起来的）才开始跟这一场
  function summaryLeaveHome(fromHome) {
    summaryCollapse();
    if (!fromHome) return;
    sumTrack = { baseId: sumLastId, since: Date.now() / 1000, live: false, demo: sumDemoSeen, handle: "",
                 cand: null, home: false, asked: null, shown: null, timer: null };
  }
  // 这一场的 session_break（不是回放的）：记下主播名；开新的一场（含换主播）时重记两关的起点，换之前那段作废
  function summaryOnBreak(msg) {
    var t = sumTrack;
    if (!t || t.home) return;
    if (typeof msg.streamer === "string") t.handle = msg.streamer;
    // 一键更新、崩后接着听：后端带回了这一场的开播时间（那条 config 先于 session_break 到），算同一场，不重记
    if (sessionStartedAt != null) return;
    var ts = Number(msg.ts);
    t.baseId = sumLastId;
    t.since = isFinite(ts) && ts > 0 ? ts : Date.now() / 1000;
    t.live = false;
    t.cand = null;
  }
  function summaryDemo() {
    sumDemoSeen = true;
    if (sumTrack && !sumTrack.home) sumTrack.demo = true;
  }
  // 回到首页（enterHomeLayout 一进来、清「播上过」之前调）：这一场播上过、不是演示，就出等的样子；已经有这一场的摘要就直接要
  function summaryEnterHome(went) {
    var t = sumTrack;
    if (!t || t.home) return;
    if (!(went || t.live) || t.demo) {
      summaryCollapse();
      return;
    }
    t.home = true;
    if (!t.handle) t.handle = streamerFromInput(roomInput.value) || "";
    showSummaryWait();
    if (t.cand) askSummaryRecap(t.cand);
    else summaryTimer();
  }
  // recap 回包：asked 是卡片自己要的那个 id 才用（每场回顾那一行的、别的页面要的别的场次、迟到的都不认）。读不出那一场：收起，不报错
  function applySummaryRecap(msg) {
    var t = sumTrack;
    if (!t || !t.home || t.shown || !t.asked || msg.asked !== t.asked) return;
    var recap = msg.recap;
    if (!recap || typeof recap !== "object" || recap.id !== t.asked) {
      summaryCollapse();
      return;
    }
    if (t.timer) {
      clearTimeout(t.timer);
      t.timer = null;
    }
    t.shown = t.asked;
    paintSummary(recap);
  }
  // 两个按钮：展开「记录与系统」里那一行（已经开着就不收）、滚到看得见，焦点给那一行。不发指令，断线时照样能点
  if (sumOpenTranscript) {
    sumOpenTranscript.addEventListener("click", function () {
      if (!transcriptHead || !transcriptBody) return;
      // 收着才替他点一下那一行（就是那一行自己的开合，bindRow）：字幕记录那一行只有人点才开（tests/test_transcript_ui.py 钉着）
      if (transcriptBody.classList.contains("hidden")) transcriptHead.click();
      revealPanel(document.getElementById("transcript-card"));
      if (typeof transcriptHead.focus === "function") transcriptHead.focus({ preventScroll: true });
    });
  }
  if (sumOpenRecap) {
    sumOpenRecap.disabled = true;     // 等的时候不可点：还不知道是哪一场
    sumOpenRecap.addEventListener("click", function () {
      var id = sumTrack && sumTrack.shown;
      if (!id || !recapHead || !recapBody) return;
      setRowOpen(recapHead, recapBody, true);
      // 那一行自己的请求（改的是它的 wantedRecapId）：要卡片上这一场，两边是同一份回顾。断开着时那一行照旧写「程序未连接，操作未执行」
      recapNote(L("加载中", "Loading…"));
      askRecap(id);
      revealPanel(document.getElementById("recap-card"));
      if (typeof recapHead.focus === "function") recapHead.focus({ preventScroll: true });
    });
  }

  // ---- 界面语言（spec §3.4、§3.5） ----
  // 语言名、摘要、要不要重载都由 settings-rows.js 的纯函数算，这里只管 DOM 和存储
  var LANG_RELOAD_KEY = "tlt.langReload";
  var langSetting = null;   // 服务端此刻存的选择（system / zh / en）：发送失败时下拉退回它
  var langAvailable = false;   // 「记录与系统」里有没有界面语言这一行（「字幕译成」的就地提示看它）
  var langLocked = false;      // 界面语言被 --ui-lang 固定：提示里不给切换按钮

  // 首页两段切换：显隐、按下态、置灰都由 settings-rows.js langQuickState 算。按下态只跟服务端说的
  // 语言走：点了另一颗不先改按下态，等广播新语言、页面重载（发送失败时也就不用退回）
  var langQuickNow = null;     // langQuickState(config)；不出现时为 null
  function renderLangQuick(cfg) {
    if (!langQuick) return;
    langQuickNow = langQuickState(cfg);
    langQuick.classList.toggle("hidden", !langQuickNow);
    if (!langQuickNow) return;
    ["zh", "en"].forEach(function (code) {
      var btn = langQuickBtns[code];
      if (!btn) return;
      btn.setAttribute("aria-pressed", langQuickNow.pressed === code ? "true" : "false");
      btn.disabled = langQuickNow.locked;
    });
    if (langQuickNow.locked) langQuick.title = L("由启动参数固定", "Set by a launch option");
    else langQuick.removeAttribute("title");
  }
  ["zh", "en"].forEach(function (code) {
    var btn = langQuickBtns[code];
    if (!btn) return;
    // 和「记录与系统」里「界面语言」那一行的下拉发同一条 set_ui_lang：服务端存设置、广播新语言，本页见到不一样就重载（reloadForLang）
    btn.addEventListener("click", function () {
      var value = langQuickSend(langQuickNow, code);
      if (!value) return;
      if (send({ type: "set_ui_lang", value: value })) return;
      langNotSaved();
    });
  });

  function renderLang(cfg) {
    if (cfg) renderLangQuick(cfg);
    if (!langCard || !cfg) return;
    var available = cfg.ui_lang_available === true;
    langAvailable = available;
    langLocked = available && cfg.ui_lang_locked === true;
    langCard.classList.toggle("hidden", !available);
    if (!available) return;
    langSetting = cfg.ui_lang_setting;
    if (uiLangSystemOpt) uiLangSystemOpt.textContent = langSystemLabel(cfg.ui_lang_system);
    if (uiLangSelect) {
      if (langSetting === "system" || langSetting === "zh" || langSetting === "en") {
        uiLangSelect.value = langSetting;
      }
      // 带了 --ui-lang 一次性覆盖：这次启动的语言由启动参数定，改设置也不会生效
      var locked = cfg.ui_lang_locked === true;
      uiLangSelect.disabled = locked;
      if (locked) uiLangSelect.title = L("由启动参数固定", "Set by a launch option");
      else uiLangSelect.removeAttribute("title");
    }
    if (langSummaryEl) langSummaryEl.textContent = langSummary(langSetting, cfg.ui_lang, cfg.ui_lang_system);
  }

  // 页面文件的版本（F8）：服务端启动时按 web/ 的内容算出 config.build（app/server.py web_build）。这一页第一次
  // 连上时记下它；之后哪一次 hello 里的不一样，说明服务端已经换了一套页面文件——浏览器模式下一键更新重启后，
  // 旧标签页重连上新进程，以前接着跑旧 JS。现在它自己重新载入；程序照旧另开一个新标签页（重启不带 --no-open，
  // 见 tests/test_updater_relaunch.py），两页跑的都是新 JS。新载入的页面重新记第一次的值，不会一直刷新。
  // 没有 build（老的服务端、测试里直接起的服务）不比对
  var pageBuild = null;
  function reloadForBuild(cfg) {
    var build = cfg && typeof cfg.build === "string" ? cfg.build : "";
    if (!build) return false;
    if (pageBuild === null || pageBuild === build) {
      pageBuild = build;
      return false;
    }
    location.reload();
    return true;
  }

  // 服务端的界面语言和本页不同（刚在设置里换过，或重连到一个换过语言的程序）：整页重载一次。
  // 重载后服务端按新语言注入 <html lang>，hello 回放也按新语言渲染，页面上没有残留。
  // sessionStorage 记不下就不重载：宁可停在原来的语言，也不能在对不上时无限刷新
  function reloadForLang(cfg) {
    if (!cfg || typeof cfg.ui_lang !== "string") return false;
    var stored = null;
    try { stored = sessionStorage.getItem(LANG_RELOAD_KEY); } catch (e) { stored = null; }
    var decision = langReload(cfg.ui_lang, UI_LANG, stored, Date.now());
    if (!decision.reload) return false;
    try { sessionStorage.setItem(LANG_RELOAD_KEY, decision.mark); } catch (e) { return false; }
    location.reload();
    return true;
  }

  if (uiLangSelect) {
    uiLangSelect.addEventListener("change", function () {
      if (send({ type: "set_ui_lang", value: uiLangSelect.value })) return;
      if (langSetting) uiLangSelect.value = langSetting;
      langNotSaved();
    });
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  connect();
})();
