// i18n: done
/* 闪购的前端（web/flash.js）：首页「闪购」卡片、直播中顶栏的小格和点开的面板；文案、判断、渲染面板的 DOM。
 * 后端（app/pipeline_flash.py）每 3 秒查一次本机闪购助手的 /status，规整成一份只带代码、数字和闪购助手原话的
 * 状态（hello 的 config.flash_sale，变化时再推一条 type:"flash_sale"）；文案全在这里按代码映射，中英成对写
 * （术语见 `tests/i18n_terms.tsv`：闪购）。
 * 页面不直接请求 9334：闪购助手 0.9.3 起不回任何 CORS 头（docs/flash-status-contract.md），网页读不到，所以由后端取、再推给页面。
 * 浮层顶部那一排「开始」「停止」「继续」（闪购助手 0.8.0 起，接口见 docs/flash-status-contract.md「控制」）也一样：页面只发
 * {type:"flash_control", action}，后端读密钥、POST 过去，结果只回代码（type:"flash_control_result"），句子在这里。
 *
 * 分两层，都不碰 app.js 里的状态（照 web/guard.js 的分法）：
 *   1. 纯函数（文案、排序、计数、未读判断、倒计时、那一排按钮显示什么）：node 测试直接 require，
 *      tests/flash.test.mjs / flash.en.test.mjs / flash-control.test.mjs / flash-control.en.test.mjs；
 *   2. 渲染函数：第一个参数是 document，只用 createElement / createElementNS / appendChild / removeChild /
 *      setAttribute / classList / textContent，node 测试里的假 DOM 也能跑（按 id 找元素只有接焦点、去掉重复一行那两处，
 *      假 DOM 里没有 getElementById 时跳过）。数据一律 textContent，不用 innerHTML。
 * 加载方式照 web/guard.js：浏览器里是全局函数，Node 里走 module.exports。
 *
 * 几条不变量：
 * - **只替人按那三个按钮**：浮层里能做的只有「打开闪购助手」（app.js 发 open_flash_helper）和闪购助手面板上那个大按钮的
 *   开始、停止、继续（发 flash_control）；不新建闪购、不改价、不加商品、不批准、不续开。版本认得出且低于 0.8.0、
 *   连不上、读不出时那一排只剩「打开」；后端既没找到 flash/、也没找到 .app 时（状态里 app_found 是 false，launch-7 B）连「打开」也没有。
 *   按钮显示什么、能不能点全由 flashControlView 按状态定。打开浮层时 app.js 另发 flash_find，后端再找一次 flash/ 或 .app；
 *   另外只显示有批准在等、截止几点（flashApprovalsLine、flashCutoffLine），不替人批准；
 * - **两边一字不差的规则**：等续开（flashWaitingRenewal）、排序（flashSortProducts）、指令生效（flashControlDone）、
 *   开始后的过渡（flashStarting）和后端 app/flash_sale.py 各有一份，两边吃同一张表
 *   tests/fixtures/flash_sale/shared-rules.json；
 * - **只写观察，不猜原因**：页面、暂停、商品的状态都照闪购助手接口契约的代码说它是什么，不写「因为」「可能是」；
 *   指令的结果只说闪购助手回了什么、本程序走到了哪一步；
 * - **认不出的代码原样显示**：放进 translate="no" 的 span（它是数据），不给一句通用文案糊过去；
 * - **商品标题和记录正文是数据**：标题标 translate="no"，记录正文带 class i18n-data（同 app.js 的 markName /
 *   markBody），英文界面的检查不把它们当漏翻；记录正文不翻、原样显示（契约要求）。 */

"use strict";

// 浏览器里 L/LN 是 i18n.js 定义的全局函数（这里的 var 不会清掉它）；node 测试里从 i18n.js 取
if (typeof L === "undefined") { var I18N_ = require("./i18n.js"); var L = I18N_.L, LN = I18N_.LN, APP_NAME = I18N_.APP_NAME; }
// 展开详情的按钮、标准的一行（圆点 名称 状态 箭头）是全程序公用的 web/detail.js；浏览器里它先加载
if (typeof statusLine === "undefined") { var DETAIL_ = require("./detail.js"); var createDetails = DETAIL_.createDetails, statusLine = DETAIL_.statusLine; }

var FLASH_ROWS = 40;           // 浮层先列这么多个商品，其余收进「显示其余 N 个」，点开才全列（一场最多约 300 个）
var FLASH_ALERTS = 5;          // 「最近记录」平时列最后几条（新的在上）；没看过的问题记录再多也全列出来
var FLASH_ALERTS_MAX = 20;     // 接口最多给 20 条
var FLASH_SEEN_TEXTS = 20;     // 记「已看过」时同一时刻最多记几句正文
var FLASH_X_MARK = "❌";   // 闪购助手的失败记录以 ❌ 开头（warn 级）；error 级本身就要人处理
// 顶栏按钮变色、浮层主句的先后（同后端 app/flash_sale.py attention() 的顺序）；未读的问题记录排在这几条后面
var FLASH_ATTN_ORDER = ["stale", "page", "paused", "stuck", "bad_response"];

// 开始、停止、继续（接口见 docs/flash-status-contract.md「控制」）
var FLASH_ACTIONS = ["start", "stop", "resume"];        // 同后端 flash_sale.CONTROL_ACTIONS
var FLASH_CONTROL_SINCE = [0, 8, 0];                     // 闪购助手从这个版本起才有控制接口（契约「控制(0.8.0 起)」）
// 「开始」点两下，两下都发给后端（第一下 step=arm、第二下 step=fire，带同一个编号），后端照同样的两个数再判一次
// （app/flash_sale.py START_CONFIRM_SEC、START_GUARD_SEC，tests/test_flash_sale.py 钉着两边一样）
var FLASH_START_CONFIRM_MS = 6000;                       // 「开始」点了第一下以后这么久里再点才发，到点复原（同清空字幕）
var FLASH_START_GUARD_MS = 400;                          // 武装后这么快的第二下不算：双击一次不该就发出去（开始会刷新页面）
var FLASH_STOP_FRESH_MS = 1500;                          // 开始、停止刚换键的这么久里，新换出来的那颗不收点击（flashStopTooSoon）
// 停止没被接受时后端再试（同后端 flash_sale.STOP_RETRY_SEC、STOP_RETRY_GAP_SEC，tests/test_flash_sale.py 钉着两边一样）
var FLASH_STOP_RETRY_SEC = 30;
var FLASH_STOP_RETRY_GAP_SEC = 3;
// flash_control_result 的 error 里本程序自己的代码，同后端 flash_sale.CONTROL_OWN_ERRORS（tests/test_flash_sale.py 钉着）；
// 其余的是 http_<状态码>，或者闪购助手 409 给的代码
var FLASH_OWN_ERRORS = ["no_status", "no_token", "unreachable", "no_answer", "bad_reply", "no_control", "failed", "not_seen",
                        "local_only", "not_confirmed", "in_flight"];
var FLASH_READY_PAGES = ["ok", "no_list"];               // 能开始、继续的页面状态（其余的开始不可用）
// 开始、继续被接受、等生效的那段时间里不算要人处理的页面状态，同后端 flash_sale.START_QUIET_PAGES
var FLASH_QUIET_PAGES = ["loading", "error", "no_list"];
// 因验证码暂停时，「商品后台」那一行让给「需要验证码」的几种页面状态（flashLines）
var FLASH_CAPTCHA_OVER_PAGES = ["no_page", "loading", "no_list", "error"];

// ---- 文案：按代码映射。认不出返回 null，由调用方把原代码放进 translate="no" 的 span ----------------

/* 两行的名称：说闪购助手本身的那一行（总在最上面），和说专用 Chrome 里那一页的那一行 */
function flashHelperName() { return L("闪购助手", "Flash Sale Helper"); }
function flashPageName() { return L("商品后台", "LIVE Manager"); }

/* 商品后台页面的状态词（契约 page）。ok 不说话；去哪儿、怎么处理在 flashPageDetail */
function flashPageText(code) {
  switch (code) {
    case "ok": return "";
    case "no_page": return L("未打开", "Not open");
    case "login_required": return L("未登录", "Signed out");
    case "loading": return L("加载中", "Loading…");
    case "no_list": return L("未显示 Buy now 列表", "Buy now list not showing");
    case "captcha": return L("需要验证码", "CAPTCHA required");
    case "error": return L("无法读取", "Can’t read");
    default: return null;
  }
}

/* 上面那个状态词的详情，一行一项；没有就是空数组 */
function flashPageDetail(code) {
  switch (code) {
    case "no_page": return [L("在专用 Chrome 中打开商品后台（LIVE Manager）后，才能开始闪购。", "Open LIVE Manager in the dedicated Chrome to enable Start.")];
    case "login_required": return [L("在专用 Chrome 中登录 TikTok 后继续。", "Sign in to TikTok in the dedicated Chrome to continue.")];
    case "no_list": return [L("在专用 Chrome 的 LIVE Manager 中切换到 Buy now 列表。", "Switch to the Buy now list in LIVE Manager in the dedicated Chrome.")];
    case "captcha": return [L("在专用 Chrome 中完成验证。", "Complete the CAPTCHA in the dedicated Chrome.")];
    case "error": return [L("页面无响应，或读取出错。", "The page isn’t responding, or reading it failed."),
                          L("在专用 Chrome 中检查 LIVE Manager 页面。", "Check the LIVE Manager page in the dedicated Chrome.")];
    default: return [];
  }
}

/* 闪购助手为什么停着（契约 paused_reason）的状态词，写在「闪购助手」那一行。null 不说话。
 * 后果（不会自动续开）在 flashPausedSub，原因和怎么处理在 flashPausedDetail */
function flashPausedText(code) {
  switch (code) {
    case "not_started": return L("未开始", "Not started");
    case "awaiting_approval": return L("待确认", "Confirmation needed");
    case "user_interaction": case "captcha": case "error": return flashPausedWord();
    default: return null;
  }
}

/* 名称下面的小字：把后果写出来（少卖，算钱，不许只放在详情里；设计 12-17 第 3 条）。暂停时闪购助手的主循环整个不跑，自动续开、
 * 重新设置、自动发布 Giveaway 都停；例外是人手动点某个商品续开、平台自己排好的循环下一轮，所以写「自动」，不写「所有闪购都停了」。
 * 认不出的暂停代码也写；没点开始的（not_started）不写 */
function flashPausedSub(code) {
  switch (code) {
    case "not_started": return "";
    case "awaiting_approval": return L("处理前不会自动续开", "No automatic renewals until handled");
    case "error": return L("连续失败，暂停期间不会自动续开", "Repeated failures, no automatic renewals while paused");
    default: return L("暂停期间不会自动续开", "No automatic renewals while paused");
  }
}

/* 停着的详情，一行一项。resumeHere：这一行右端这时有「继续」（flashControlView 的 resume.shown）；没有的话（版本太旧、发布闸
 * 关着）指到闪购助手的面板上点。验证码写在「商品后台」那一行（flashLines），这里不重复 */
function flashPausedDetail(code, resumeHere) {
  switch (code) {
    case "awaiting_approval":
      return [L("1. 在专用 Chrome 中核对确认框的内容。", "1. Check the confirmation in the dedicated Chrome."),
              L("2. 点「确定」或「取消」。", "2. Confirm or cancel it."),
              L("处理确认框后，才能从这里停止闪购。", "Stop is available here after the confirmation is handled.")];
    case "user_interaction":
      return [L("有一项批准被拒绝，闪购已暂停。", "An approval was declined, so Flash Sale is paused."),
              resumeHere
                ? L("点「继续」后恢复自动续开。", "Click Resume to turn automatic renewals back on.")
                : L("在专用 Chrome 的闪购面板中点「继续」，恢复自动续开。",
                    "Click Resume in the Flash Sale panel in the dedicated Chrome to turn automatic renewals back on.")];
    case "error":
      return [L("连续失败次数过多，闪购已暂停。", "Flash Sale paused after too many failures in a row."),
              L("在专用 Chrome 的闪购面板中查看最近失败的记录。", "Open the Flash Sale panel in the dedicated Chrome to see recent failures.")];
    default: return [];
  }
}

/* 商品的闪购状态（契约 products[].state） */
function flashStateText(code) {
  switch (code) {
    case "live": return L("进行中", "Ongoing");
    case "between_rounds": return L("两轮之间", "Between rounds");
    case "stopped": return L("已停止", "Stopped");
    case "ended_by_user": return L("已手动结束", "Ended manually");
    case "pending": return L("待开始", "Ready to start");
    case "unknown": return L("状态未知", "Status unknown");
    case "no_sale": return L("没有闪购", "No flash sale");
    default: return null;
  }
}

/* 闪购助手为什么故意不续开这个商品（契约 products[].skip，0.8.2 起；前五个的文案是闪购助手会话 10-27 给的，
 * next_to_pin 是 0.9.2 起的：置顶商品正下方、下一个要置顶的那个，文案照它的说明写）。0.9.2.1 起有置顶时只标
 * next_to_pin、没置顶（或看不出）时才标 slot_1、no_position，这里不分版本，每个代码的意思没变。
 * top_n 是 0.9.2.2 起的：Buy now 列表从上往下的前 N 个（N 在闪购助手面板上设，默认 2），不点 Start、也不重新设置；
 * 0.9.2.2 起不再发 slot_1、next_to_pin，这两句留给旧版（用户 10-29 定，文案照 slot_1 的句式）。
 * 认不出的返回 null，由调用方写「不续开：」加原样的代码 */
function flashSkipText(code) {
  switch (code) {
    case "slot_1": return L("不续开：1 号位", "Not renewed: slot 1");
    case "top_n": return L("不续开：列表前排", "Not renewed: top of the list");
    case "next_to_pin": return L("不续开：即将置顶", "Not renewed: next to pin");
    case "no_stock": return L("不续开：无库存", "Not renewed: out of stock");
    case "max_renewals": return L("不续开：已达续开上限", "Not renewed: renewal limit reached");
    case "auto_start_off": return L("自动开始已关闭", "Auto-start off");
    case "no_position": return L("暂不续开：序号未知", "Not renewed for now: position unknown");
    default: return null;
  }
}

/* 状态药丸的形状和颜色（style.css .flash-pill[data-tone]）：已停止用三角，进行中用实心点，其余用空心圈 */
function flashStateTone(code) {
  switch (code) {
    case "stopped": return "stop";
    case "live": return "live";
    case "between_rounds": case "pending": return "wait";
    case "unknown": return "unclear";
    case "ended_by_user": case "no_sale": return "off";
    default: return "other";
  }
}

/* 记录的级别：图标形状（同 live-ui.js barIconFor 的语义：出错八角、提醒三角、说明 ⓘ）和读屏念的字。
 * 认不出的级别按 info 画 */
function flashLevel(level) {
  if (level === "error") return { level: "error", icon: "octagon", label: L("需处理", "Needs attention") };
  if (level === "warn") return { level: "warn", icon: "warn", label: L("提醒", "Warning") };
  return { level: "info", icon: "info", label: L("信息", "Info") };
}

/* 代码字段只认短字符串（后端已规整过，这里再兜一次：渲染的是闪购助手给的东西） */
function flashCode(v) {
  return typeof v === "string" ? v.slice(0, 40) : "";
}

// ---- 时间 -------------------------------------------------------------------------------------

function flashPad2(n) { return (n < 10 ? "0" : "") + n; }

/* 倒计时：不到 1 小时写 m:ss，以上写 h:mm:ss，已经过了写 0:00。两种语言写法一样 */
function flashCountdown(ms) {
  var s = Number(ms);
  s = isFinite(s) && s > 0 ? Math.ceil(s / 1000) : 0;
  var h = Math.floor(s / 3600);
  var m = Math.floor((s % 3600) / 60);
  var sec = s % 60;
  return h > 0 ? h + ":" + flashPad2(m) + ":" + flashPad2(sec) : m + ":" + flashPad2(sec);
}

/* 本机时间 HH:MM:SS（24 小时制）。不是有限的数写 --:--:-- */
function flashClock(ms) {
  var v = Number(ms);
  if (ms == null || !isFinite(v)) return "--:--:--";
  var d = new Date(v);
  return flashPad2(d.getHours()) + ":" + flashPad2(d.getMinutes()) + ":" + flashPad2(d.getSeconds());
}

/* 倒计时那一截的整句：live 是「剩余 m:ss」，between_rounds 是「m:ss 后下一轮」 */
function flashCountdownText(kind, at, now) {
  var t = flashCountdown(Number(at) - Number(now));
  return kind === "next" ? L(t + " 后下一轮", "Next round in " + t) : L("剩余 " + t, t + " left");
}

// ---- 记录：哪些算「要看的问题」、看过没有 ----------------------------------------------------------

/* 要人看的记录：error 级，或者 ❌ 开头的 warn 级（闪购助手的失败记录） */
function flashIsProblem(a) {
  if (!a || typeof a !== "object") return false;
  if (a.level === "error") return true;
  return a.level === "warn" && typeof a.text === "string" && a.text.replace(/^\s+/, "").charAt(0) === FLASH_X_MARK;
}

function flashAt(a) {
  var v = Number(a && a.at_ms);
  return a && a.at_ms != null && isFinite(v) ? v : 0;
}

/* 「已看过」记的是看过的问题记录里最新的那个 (at, text)：{at, texts}，texts 是时刻正好等于 at 的那几句正文
 * （同一毫秒可能不止一条）。比它新 = 时刻更晚，或时刻相同但正文没记过。null = 什么都没看过 */
function flashIsNewer(a, seen) {
  if (!seen) return true;
  var at = flashAt(a);
  if (at !== seen.at) return at > seen.at;
  return seen.texts.indexOf(String(a.text)) < 0;
}

/* 没看过的问题记录（保持接口给的先后：最早的在前） */
function flashUnread(alerts, seen) {
  if (!Array.isArray(alerts)) return [];
  return alerts.filter(function (a) { return flashIsProblem(a) && flashIsNewer(a, seen); });
}

/* 打开浮层时调：把眼下所有问题记录记成已看。只往前走，不会退回比 seen 更旧的位置 */
function flashSeenMark(alerts, seen) {
  var out = seen ? { at: seen.at, texts: seen.texts.slice() } : null;
  (Array.isArray(alerts) ? alerts : []).forEach(function (a) {
    if (!flashIsProblem(a)) return;
    var at = flashAt(a);
    var text = String(a.text);
    if (!out || at > out.at) out = { at: at, texts: [text] };
    else if (at === out.at && out.texts.indexOf(text) < 0 && out.texts.length < FLASH_SEEN_TEXTS) out.texts.push(text);
  });
  return out;
}

/* localStorage 里存的那一份（JSON）。读不出、形状不对一律当没看过 */
function flashParseSeen(raw) {
  if (typeof raw !== "string" || !raw) return null;
  var v;
  try { v = JSON.parse(raw); } catch (e) { return null; }
  if (!v || typeof v !== "object" || typeof v.at !== "number" || !isFinite(v.at) || !Array.isArray(v.texts)) return null;
  var texts = v.texts.filter(function (t) { return typeof t === "string"; }).slice(0, FLASH_SEEN_TEXTS);
  return { at: v.at, texts: texts };
}

// ---- 整体状态：胶囊、顶栏按钮、主句 -----------------------------------------------------------------

function flashAttention(st) {
  return st && Array.isArray(st.attention) ? st.attention.filter(function (c) { return typeof c === "string" && c; }) : [];
}

/* 要人处理吗：后端算的 attention（陈旧、页面、暂停、卡住、读不出），加上前端自己记的未读问题记录。
 * 连不上（闪购助手没开）不算。st.stale 是看到的样子（开始后的过渡里也照实为 true），所以这里和后端 attention()
 * 一样，开始、继续被接受、等生效的那段时间（flashStarting）不拿它变色 */
function flashNeedsAttention(st, unread) {
  if (!st || typeof st !== "object") return false;
  if (st.conn === "bad_response") return true;
  if (st.conn !== "ok") return false;
  // 有事在等批准（approvals_pending，flashApprovalsLine 写得出那一句时）也算要处理：今天只在浮层里写那一句、小格不变色；
  // 现在小格和那一格的标题行跟着变黄「需处理」（设计 R1 第 3 条）。只用页面已经收到的这个数，不出状态行
  return flashAttention(st).length > 0 || (st.stale === true && !flashStarting(st)) || unread > 0 || !!flashApprovalsLine(st);
}

/* 「需处理」：胶囊和顶栏按钮的 title 写的是同一句（flashChip、flashButtonState） */
function flashAttnText() {
  return L("需处理", "Needs attention");
}

/* 确认框里点了不批准而暂停（paused_reason 是 user_interaction）：要处理时浮层标题、首页卡片、1200 以上的小格都写「已暂停」，
 * 不管有没有别的原因（陈旧、页面、卡住、未读记录、等批准……），排在「已停止 N」「需处理」前面。暂停时什么都不会自动续开，
 * 这是最要紧的一句；别的原因多半是它带出来的，展开以后都列着。
 * 只换字：颜色照旧是黄（tone 还是 attn），要不要处理的判断（flashNeedsAttention、app.js 小格的 attn）一条不动——
 * 只在已经算作要处理的地方才拿它换字 */
function flashPausedByUser(st) {
  return !!st && typeof st === "object" && st.conn === "ok" && flashCode(st.paused_reason) === "user_interaction";
}

function flashPausedWord() {
  return L("已暂停", "Paused");
}

/* 浮层标题旁的状态胶囊：{tone, text}。tone 是 ok、attn、idle、off、checking 之一（style.css .flash-state）。
 * 开始、继续被接受、等生效的那段时间（flashStarting）不写「未开始」：按钮上写着「正在开始…」，胶囊（和顶栏按钮的 title）
 * 要是写「未开始」，很容易读成「没开起来」，又去点一次——用户 10-27 定这段过渡就是为了免得这样。写同一句「正在开始…」
 * 「正在继续…」，颜色照 idle 不变；要处理的照常先说。闪购助手收下了停止、还没送到页面时（/status 的 stop_pending 是 true，
 * 0.10 起）写「正在停止…」：这时 running 可能已经报 false，写「未开始」就成了已经停了，写「运行中」又像没在停 */
function flashChip(st, unread) {
  var conn = st && st.conn;
  if (conn === "unreachable") return { tone: "off", text: L("未运行", "Not running") };
  if (flashNeedsAttention(st, unread)) {
    return { tone: "attn", text: flashPausedByUser(st) ? flashPausedWord() : flashAttnText() };
  }
  if (conn !== "ok") return { tone: "checking", text: L("检查中", "Checking…") };
  if (flashStarting(st)) return { tone: "idle", text: flashWaitingText(st.control.action) };
  // 闪购助手收下了停止、还没送到页面（/status 的 stop_pending，0.10 起）：running 可能已经报 false，不写「未开始」「运行中」
  if (st.stop_pending === true) return { tone: "idle", text: flashWaitingText("stop") };
  if (st.running !== true) return { tone: "idle", text: L("未开始", "Not started") };
  return { tone: "ok", text: L("运行中", "Running") };
}

/* 顶栏按钮：{hidden, attn, title}。st 为 null（hello 里没有 config.flash_sale：没装闪购助手）就整颗不出现。
 * title 同时写进 aria-label：颜色之外，读屏也念得到要不要处理。
 * unseenResult：浮层关着时到了一条没接受、没发出、30 秒没看到生效的指令结果，还没打开看过（app.js 记的）。点完开始、停止
 * 就关上浮层去看字幕的人，在顶栏上也看得出这一下没成：按钮照「需处理」变色，title 写同一句，打开浮层就收掉。
 * 只管这颗按钮：浮层里的胶囊（flashChip）照状态写，那句结果在 #flash-note 里 */
function flashButtonState(st, unread, unseenResult) {
  var name = L("闪购", "Flash Sale");
  if (!st || typeof st !== "object") return { hidden: true, attn: false, title: name };
  var chip = flashChip(st, unread);
  if (unseenResult && chip.tone !== "attn") chip = { tone: "attn", text: flashAttnText() };
  return { hidden: false, attn: chip.tone === "attn", title: name + " · " + chip.text };
}

/* 卡住的商品数：按商品表里的 stuck 数（后端另发的 stuck_count 是同一个数，商品表最多 300 个、卡住的排在最前，不会被截掉） */
function flashStuckCount(st) {
  var list = st && Array.isArray(st.products) ? st.products : [];
  return list.filter(function (p) { return p && p.stuck === true; }).length;
}

// ---- 等批准、截止时间（只显示，不替人批准；只写 /status 里看到的件数和钟点） ------------------------------

// 月份名，[中文, 英文]；两种语言都从这张表取，免得中英两臂引用的名字不同（G2 的占位符检查）
var FLASH_MONTHS = [
  ["1 月", "Jan"], ["2 月", "Feb"], ["3 月", "Mar"], ["4 月", "Apr"], ["5 月", "May"], ["6 月", "Jun"],   // i18n: data（中英成对的月份名，只经 flashCutoffDay 上界面）
  ["7 月", "Jul"], ["8 月", "Aug"], ["9 月", "Sep"], ["10 月", "Oct"], ["11 月", "Nov"], ["12 月", "Dec"]   // i18n: data（同上）
];

/* 闪购助手里有几件事在等批准（st.approvals_pending，后端封顶 99）→ null 或「待批准」那一行（形状见 flashLines）。
 * 0、缺失、陈旧、连不上都不写。不写「因为」，不写别的是否照常运行 */
function flashApprovalsLine(st) {
  if (!st || typeof st !== "object" || st.conn !== "ok" || st.stale === true) return null;
  var n = st.approvals_pending;
  if (!Number.isInteger(n) || n < 1) return null;
  return { kind: "approve", attn: true, name: L("待批准", "Awaiting approval"),
           text: n >= 99 ? L("99+ 项", "99+ items") : LN(n, n + " 项", "1 item", n + " items"),
           detail: [L("在专用 Chrome 的闪购面板中点「批准」。", "Click Approve in the Flash Sale panel in the dedicated Chrome.")] };
}

/* 截止的那一刻（毫秒）按本机日历说成哪一天，now 必须传进来（这里不取系统时间）：
 * 同一个日历日 → 今天；不同日、钟点早于 06:00、且不超过 24 小时 → 明天（kind 是 tonight：过了午夜的今晚）；其余 → 日期。
 * 钟点是用户按分钟设的设定值，写 HH:MM（不是事件时刻，所以和别处的 HH:MM:SS 不同）。返回 {kind, text}，text 含钟点 */
function flashCutoffDay(cutoffMs, now) {
  var at = new Date(cutoffMs);
  var cur = new Date(now);
  var clock = flashPad2(at.getHours()) + ":" + flashPad2(at.getMinutes());
  var sameDay = at.getFullYear() === cur.getFullYear() && at.getMonth() === cur.getMonth() && at.getDate() === cur.getDate();
  if (sameDay) return { kind: "today", text: L("今天 ", "Today ") + clock };
  var ahead = cutoffMs - now;
  if (at.getHours() < 6 && ahead >= 0 && ahead < 24 * 3600 * 1000) {
    return { kind: "tonight", text: L("明天 ", "Tomorrow ") + clock };
  }
  var y = at.getFullYear(), mo = at.getMonth(), d = at.getDate();
  return { kind: "date", text: L(y + " 年 " + FLASH_MONTHS[mo][0] + " " + d + " 日 " + clock,
                                 FLASH_MONTHS[mo][1] + " " + d + ", " + y + " " + clock) };
}

/* 截止时间那一行（st.cutoff_ms，后端从 cutoff_at 转的毫秒）→ null 或 {name, text, attn:false, plain:true}（plain：不画圆点）。
 * 只在闪购助手正在运行时写；只写设定的钟点，不写「到点后」也不写「已过」。now 缺失或不是有限数字时不写（不退回系统时间） */
function flashCutoffLine(st, now) {
  if (!st || typeof st !== "object" || st.conn !== "ok" || st.stale === true || st.running !== true) return null;
  if (typeof st.cutoff_ms !== "number" || !isFinite(st.cutoff_ms)) return null;
  if (typeof now !== "number" || !isFinite(now)) return null;
  var day = flashCutoffDay(st.cutoff_ms, now);
  return { kind: "cutoff", attn: false, plain: true, name: L("截止时间", "Cut-off time"), text: day.text };
}

/* 状态是旧的：这一行写不写「状态未更新」。开始、继续等生效的那段时间（flashStarting）不算 */
function flashStaleShown(st) {
  return (st.stale === true && !flashStarting(st)) || flashAttention(st).indexOf("stale") >= 0;
}

/* 「状态未更新」「状态更新　已停止」两处的详情：上一次更新是几点 */
function flashStaleDetail(st) {
  return [st.updated_ms != null && isFinite(Number(st.updated_ms))
    ? L("上次更新：" + flashClock(st.updated_ms), "Last updated: " + flashClock(st.updated_ms))
    : L("尚未收到状态。", "No status received yet.")];
}

/* 「未开始」的详情：上一次是它自己停的（last_stop.by 是 auto，how 不是 idle、six——那两个是正常收场），写几点停的。
 * 手动停的、正常下播的、旧版没有这个键的都不写（同后端 app/pipeline_flash_remind.py 的「自己停了」） */
function flashLastStopDetail(st) {
  var last = st.last_stop;
  if (!last || typeof last !== "object" || last.by !== "auto" || last.how === "idle" || last.how === "six") return [];
  var at = new Date(typeof last.at === "string" ? last.at : NaN);
  if (!isFinite(at.getTime())) return [];
  var clock = flashPad2(at.getHours()) + ":" + flashPad2(at.getMinutes());
  return [L("上次停止：" + clock + "（非手动停止）", "Last stopped at " + clock + " (not stopped manually)")];
}

/* 找不到闪购助手装在哪时的两步。接在别的步骤后面时，编号从 after 往下排 */
function flashNotFoundSteps(after) {
  var n = after || 0;
  return [L((n + 1) + ". 将闪购助手拖入「应用程序」。", (n + 1) + ". Drag Flash Sale Helper to Applications."),
          L((n + 2) + ". 收起这一栏，再重新展开。", (n + 2) + ". Close this section, then open it again.")];
}

/* 「闪购助手」那一行：总有、只有一行。先后（取第一个）：未找到、未运行、无响应、无法读取、检查中；已暂停、待确认；状态未更新；
 * 正在停止…、正在继续…、正在开始…；未开始；运行中。形状见 flashLines，另有 sub（名称下面的小字） */
function flashHelperLine(st, ui) {
  function row(sig, tone, text, more) {
    return Object.assign({ kind: "helper", sig: sig, name: flashHelperName(), text: text, tone: tone, attn: tone === "warn" }, more);
  }
  // 连不上 = 连接被拒，9334 上没人在听：契约里这就是闪购助手没开，不变色
  // 后端没找到它装在哪（app_found 是 false）时这里没有「打开」：换成「未找到」，详情写怎么让「打开」出来（打开这一栏时后端会再找一次）
  var lost = st.app_found === false;
  if (st.conn === "unreachable") {
    return lost ? row("not_found", "", L("未找到", "Not found"), { detail: flashNotFoundSteps() })
                : row("down", "", L("未运行", "Not running"));
  }
  // 9334 上有东西但没拿到能用的回话：要人看。no_answer（后端 why）是连得上、2 秒内没回完——闪购助手卡住时就是这样，
  // 只写看到的，不说它卡住了、也不说它没在运行
  if (st.conn === "bad_response") {
    var steps = [L("1. 等待几秒，查看状态是否恢复。", "1. Wait a few seconds and check the status."),
                 L("2. 仍未恢复时，在专用 Chrome 中按 ⌘Q 退出。", "2. If it hasn’t recovered, press ⌘Q in the dedicated Chrome.")];
    if (lost) steps = steps.concat(flashNotFoundSteps(steps.length));     // 没找到时「打开」藏着，做完这两步才出来
    var last = steps.length + 1;
    steps.push(L(last + ". 点「打开」。", last + ". Click Open."));
    return st.why === "no_answer" ? row("no_answer", "warn", L("无响应", "Not responding"), { detail: steps })
                                  : row("bad_response", "warn", L("无法读取", "Can’t read"), { detail: steps });
  }
  if (st.conn !== "ok") return row("checking", "", L("检查中", "Checking…"));
  var paused = flashCode(st.paused_reason);
  if (paused && paused !== "not_started") {
    var word = flashPausedText(paused);
    var more = { sub: flashPausedSub(paused),
                 detail: flashPausedDetail(paused, flashControlView(st, { gated: !!(ui && ui.gated) }).resume.shown) };
    if (word == null) more.code = paused;               // 认不出的暂停代码：原样显示
    return row("paused:" + paused, "warn", word != null ? word : L("已暂停 · ", "Paused · "), more);
  }
  if (flashStaleShown(st)) return row("stale", "warn", L("状态未更新", "Status not updating"), { detail: flashStaleDetail(st) });
  var ctl = flashActiveControl(st);
  if (st.stop_pending === true || (ctl && ctl.phase === "waiting" && ctl.action === "stop" && !flashControlDone("stop", st))) {
    return row("stopping", "", flashWaitingText("stop"));
  }
  if (flashStarting(st)) return row("starting", "", flashWaitingText(st.control.action));
  if (st.running !== true) return row("idle", "", L("未开始", "Not started"), { detail: flashLastStopDetail(st) });
  return row("running", "on", L("运行中", "Running"));
}

/* 闪购那一格从上到下的几行：[{kind, name, text, code, tone, attn, sub, detail, sig, plain}]。name 是这一行的名称，text 是状态词或数值；
 * code 是要原样显示的代码（放进 translate="no"），接在 text 后面；attn 表示要人处理（黄灯），否则 tone 是 "on"（绿）或 ""（灰）；
 * detail 是点行尾箭头才展开的几行；sig 变了就收起。
 * 第一行总是「闪购助手」（flashHelperLine）。后面先排要处理的（状态更新、商品后台、已停止的商品、控制功能、认不出的提醒代码、待批准），
 * 再排只是说明现状的（页面刷新中、加载中……），截止时间永远最后。「控制功能　需要更新」只是黄灯，不算要人处理（attn 不带）。没看过的问题记录不在这里另写一行：「最近记录」里列着。
 * ui：{gated, now}，gated 同 flashControlView（发布闸关着时没有「继续」，点了不批准的暂停指到闪购助手的面板上点）。
 * 开始、继续被接受、等生效的那段时间（flashStarting，最多 30 秒，用户 10-27 定）：POST /start 先刷新页面，
 * 这时页面会短暂报加载中、出错，列表回来之前不在 Buy now 上，updated_at 也会停下。这几种（同后端
 * START_QUIET_PAGES）和陈旧都不写、不变色，也不写「未开始」。登录、验证码、暂停、卡住、读不出照常 */
function flashLines(st, unread, ui) {
  if (!st || typeof st !== "object") return [];
  var helper = flashHelperLine(st, ui);
  var lines = [helper];
  if (st.conn !== "ok") return lines;

  var attention = flashAttention(st);
  var quiet = flashStarting(st);
  var info = [];
  // 暂停着、状态又是旧的：第一行写暂停，旧状态另起一行（上面的暂停可能已经不是现在的样子）
  if (flashStaleShown(st) && helper.sig !== "stale") {
    lines.push({ kind: "stale", attn: true, name: L("状态更新", "Status updates"), text: L("已停止", "Stopped"), detail: flashStaleDetail(st) });
  }
  var page = flashCode(st.page);
  // 遇到验证码而暂停、页面这时已经报别的了：验证码照样写一行，不然只剩「已暂停」，不知道为什么。「商品后台」一行只说一种状态：
  // 未打开、加载中、未显示 Buy now 列表、无法读取都让给它；未登录和认不出的代码是另一件事，照写
  var captchaPause = flashCode(st.paused_reason) === "captcha" && page !== "captcha";
  if (page && page !== "ok" && !(quiet && FLASH_QUIET_PAGES.indexOf(page) >= 0) &&
      !(captchaPause && FLASH_CAPTCHA_OVER_PAGES.indexOf(page) >= 0)) {
    var pageLine = flashPageLine(page);
    pageLine.attn = page === "login_required" || page === "captcha" || page === "error" ||
                    (page === "no_list" && st.running === true) || attention.indexOf("page") >= 0;
    (pageLine.attn ? lines : info).push(pageLine);
  }
  if (captchaPause) lines.push(Object.assign(flashPageLine("captcha"), { kind: "captcha", attn: true }));
  var stuck = flashStuckCount(st);
  if (stuck > 0 || attention.indexOf("stuck") >= 0) {
    lines.push({ kind: "stuck", attn: true, name: L("已停止的商品", "Stopped products"),
                 text: stuck > 0 ? L(stuck + " 个 · 超过 1 分钟", stuck + " · Over 1 min") : L("超过 1 分钟", "Over 1 min") });
  }
  if (flashControlTooOld(st)) lines.push(flashTooOldLine(!!(ui && ui.gated)));
  attention.forEach(function (code) {               // 后端以后加的提醒代码：原样显示，不丢
    if (FLASH_ATTN_ORDER.indexOf(code) < 0) lines.push({ kind: "other", attn: true, name: flashAttnText(), text: "", code: flashCode(code) });
  });
  var approvalsLine = flashApprovalsLine(st);
  if (approvalsLine) lines.push(approvalsLine);
  // 刷新中，页面又报未登录、要验证码、未打开：只留要人处理的那一行「商品后台」，不并排再写「刷新中」（未打开的灯照旧是灰的；
  // 认不出的代码照旧两行）
  var starting = quiet ? flashStartingLine(st.control.action) : null;
  if (starting && page !== "no_page" &&
      !lines.some(function (line) { return line.attn && line.name === starting.name; })) lines.push(starting);
  lines = lines.concat(info);
  // 列表是空的：别的都没话说时才写。第一行（闪购助手）不算话，除非它自己就在说停着、没开始；「控制功能」那一行也不算。
  // 开始、继续在等生效时（quiet）也不写
  var products = Array.isArray(st.products) ? st.products : [];
  var says = helper.attn || (helper.sig === "idle" && flashCode(st.paused_reason) === "not_started");
  var silent = !quiet && lines.every(function (line) { return line === helper || line.kind === "controls"; });
  if (silent && !says && page === "ok" && !products.length) {
    lines.push({ kind: "empty", attn: false, plain: true, name: L("商品", "Products"), text: L("无", "None") });
  }
  var cutoffLine = flashCutoffLine(st, ui && ui.now);
  if (cutoffLine) lines.push(cutoffLine);
  return lines;
}

/* 版本太旧、不能从这里控制时的那一行（黄灯）。gated：发布闸关着，本来就只有停止 */
function flashTooOldLine(gated) {
  return { kind: "controls", attn: false, tone: "warn", name: L("控制功能", "Controls"), text: L("需要更新", "Update required"), detail: [
    gated ? L("从这里停止闪购，需要闪购助手 0.8.0 或更高版本。", "Stop requires Flash Sale Helper 0.8.0 or later.")
          : L("从这里开始、停止闪购，需要闪购助手 0.8.0 或更高版本。", "Start and Stop require Flash Sale Helper 0.8.0 or later."),
    L("更新前，在专用 Chrome 的闪购面板中操作。", "Until then, use the Flash Sale panel in the dedicated Chrome.")] };
}

/* 「商品后台」那一行；认不出的代码原样显示 */
function flashPageLine(code) {
  var text = flashPageText(code);
  var line = { kind: "page", sig: code, name: flashPageName(), text: text || "", detail: flashPageDetail(code) };
  if (text == null) line.code = code;
  return line;
}

/* 一行的纯文字「名称：状态」（code 接在后面，详情不算），给测试、去重和按钮旁边那句用 */
function flashLineText(line) {
  return line ? (line.name ? line.name + L("：", ": ") : "") + line.text + (line.code || "") : "";
}

// ---- 商品 --------------------------------------------------------------------------------------

/* 停着、等闪购助手续开的那种：允许自动续开、闪购助手没说故意不续开（skip 为 null，0.8.2 以前没有这个键也算），
 * 闪购助手在运行、没暂停（后端从这时起计 60 秒，到点标 stuck）。
 * 条件和后端 app/flash_sale.stuck_candidate 一字不差：enabled 只认 true。enabled 读不出（null）的商品后端永远不算卡住，
 * 这里要是写「等待续开」，那句话就会一直挂着、60 秒后也不会变成「停止超过 1 分钟」。
 * checked（闪购助手 0.10.0 起）不参与，它只管「不自动续开」那句话（flashAutoRenewOff）。
 * tests/fixtures/flash_sale/shared-rules.json 的 waiting_renewal 两边各测一遍 */
function flashWaitingRenewal(p, st) {
  return !!p && p.state === "stopped" && p.enabled === true && p.skip == null &&
         !!st && st.running === true && !st.paused_reason;
}

/* 排序的先后（数小的在前），和后端 app/flash_sale.py 的 _rank 同一张表：要人看的排前面——卡住的（停着、该续开、
 * 连续 60 秒没续开）第一，然后待开始、看不准；其次进行中、两轮之间；再其次还在续开计时里的、enabled 不是 true 的已停止
 * （续开实测 2–40 秒，排在前面会在列表顶上一闪一闪），没有闪购、手动结束；认不出的状态最后。
 * st 不参与排序（卡住与否后端已经算进 stuck），留着参数是给以后按整体状态排的余地 */
function flashRank(p) {
  if (p && p.stuck === true) return 0;
  switch (p && p.state) {
    case "pending": return 1;
    case "unknown": return 2;
    case "live": return 3;
    case "between_rounds": return 4;
    case "stopped": return 5;
    case "no_sale": return 6;
    case "ended_by_user": return 7;
    default: return 8;
  }
}

/* 卡片序号（契约 position，0.8.2 起）：只认整数（同后端 product_sort_key：int 而且不是 bool），别的一律当没有 */
function flashPosition(p) {
  var v = p && p.position;
  return typeof v === "number" && isFinite(v) && Math.floor(v) === v ? v : null;
}

/* 先按 flashRank 分档；同一档里按卡片序号从小到大，没有序号的排在最后；再相同就保持闪购助手给的顺序（稳定排序）。
 * 和后端 app/flash_sale.product_sort_key 一字不差，tests/fixtures/flash_sale/shared-rules.json 的 sort 两边各测一遍。
 * 后端已排过，这里再排一次不改变顺序，只是兜底 */
function flashSortProducts(list) {
  var items = (Array.isArray(list) ? list : []).filter(function (p) { return p && typeof p === "object"; });
  return items.map(function (p, i) { return { p: p, i: i, r: flashRank(p), pos: flashPosition(p) }; })
    .sort(function (a, b) {
      if (a.r !== b.r) return a.r - b.r;
      if ((a.pos == null) !== (b.pos == null)) return a.pos == null ? 1 : -1;
      if (a.pos != null && a.pos !== b.pos) return a.pos - b.pos;
      return a.i - b.i;
    })
    .map(function (x) { return x.p; });
}

/* 商品那一行：总数，和各状态几个（「已停止 1」「待开始 1」…），只列数量不为 0 的，先后同排序。
 * total 是后端的 products_total（闪购助手给了多少个，含后端超出 300 个截掉的）：比列表长时，总数按它写，
 * 末尾再加一项「未列出 n」，各项加起来正好是总数——截掉的不静默丢掉（闪购助手会话 10-27：一场最多 300 个）。
 * {count, parts: [「已停止 1」, …], unlisted}，没有商品返回 null。浮层里只写「商品　9」，分项放在这一行的悬停和读屏里；
 * 有截掉的，商品列表末尾另有一行「未列出 n」（renderFlashPanel） */
function flashSummaryParts(list, total) {
  var products = (Array.isArray(list) ? list : []).filter(function (p) { return p && typeof p === "object"; });
  var all = flashInt(total);
  var unlisted = all != null && all > products.length ? all - products.length : 0;
  if (!products.length && !unlisted) return null;
  var counts = {};
  products.forEach(function (p) {
    var key = flashStateText(p.state) == null ? "other" : p.state;
    counts[key] = (counts[key] || 0) + 1;
  });
  var parts = [];
  function add(key, text) { if (counts[key]) parts.push(text(counts[key])); }
  add("stopped", function (n) { return L("已停止 " + n, n + " stopped"); });
  add("pending", function (n) { return L("待开始 " + n, n + " ready to start"); });
  add("unknown", function (n) { return L("状态未知 " + n, n + " status unknown"); });
  add("live", function (n) { return L("进行中 " + n, n + " ongoing"); });
  add("between_rounds", function (n) { return L("两轮之间 " + n, n + " between rounds"); });
  add("no_sale", function (n) { return L("没有闪购 " + n, n + " with no flash sale"); });
  add("ended_by_user", function (n) { return L("已手动结束 " + n, n + " ended manually"); });
  add("other", function (n) { return L("其他 " + n, n + " other"); });
  if (unlisted) parts.push(L("未列出 " + unlisted, unlisted + " not listed"));
  return { count: products.length + unlisted, parts: parts, unlisted: unlisted };
}

/* 分项拼成一句（「商品」那一行的悬停和读屏）：没有商品是空串 */
function flashSummary(list, total) {
  var s = flashSummaryParts(list, total);
  return s ? s.parts.join(" · ") : "";
}

function flashInt(v) {
  var n = Number(v);
  return v != null && typeof v !== "boolean" && isFinite(n) ? Math.round(n) : null;
}

/* 那一行写不写「不自动续开」。闪购助手 0.10.0 起 enabled 不再等于面板上的勾：主播没动过、还没闪购（或没运行时已停）的商品，
 * 面板上打着勾、有闪购时会自动加入，enabled 却是 false，主播真取消勾选的也是 false。只看 enabled 就会把没动过的商品都写成
 * 「不自动续开」，这是错话。所以 0.10.0 起看新键 checked（面板上的勾现在画成什么样）：false 就写（哪怕 enabled 是 true），
 * true 就不写（哪怕 enabled 是 false）。0.9.x 没有这个键，后端规整成 null；没有、null、不是布尔都退回老规则，enabled 是 false
 * 才写，0.9.x 的显示一字不变。
 * 只有这句话看 checked：卡住、等续开（flashWaitingRenewal，后端 stuck_candidate）和排序照旧只认 enabled */
function flashAutoRenewOff(p) {
  if (p && p.checked === false) return true;
  if (p && p.checked === true) return false;
  return !!p && p.enabled === false;
}

/* 一个商品的一行：{title, position, state: {text, code, tone}, detail: [文字 | {countdown: kind, at} | {text, code}]}。
 * 倒计时那一截带时刻，渲染成单独的 span，每秒只改它的字；{text, code} 是文字接一段原样的代码（认不出的不续开原因）。
 * position 是卡片序号（标题前写 #12），没有就是 null。闪购助手说了故意不续开（skip）的，原因写在细节的最前面 */
function flashProductParts(p, st, now) {
  var code = flashCode(p && p.state);
  var known = flashStateText(code);
  var state = known != null ? { text: known, code: "", tone: flashStateTone(code) }
                            : { text: "", code: code, tone: "other" };
  var detail = [];
  var skip = flashCode(p && p.skip);
  if (skip) {
    var skipText = flashSkipText(skip);
    detail.push(skipText != null ? skipText : { text: L("不续开：", "Not renewed: "), code: skip });
  }
  if (code === "stopped" && p.stuck === true) detail.push(L("停止超过 1 分钟", "Stopped over 1 min"));
  else if (flashWaitingRenewal(p, st)) detail.push(L("等待续开", "Waiting to renew"));
  var ends = flashInt(p && p.ends_ms);
  var next = flashInt(p && p.next_ms);
  if (code === "live" && ends != null) detail.push({ countdown: "ends", at: ends });
  if (code === "between_rounds" && next != null) detail.push({ countdown: "next", at: next });
  var round = flashInt(p && p.round);
  if (round != null && round > 0) detail.push(L("第 " + round + " 轮", "Round " + round));
  var left = flashInt(p && p.stock_left);
  var total = flashInt(p && p.stock_total);
  if (left != null && total != null) detail.push(L("库存 " + left + "/" + total, left + " of " + total + " in stock"));
  else if (left != null) detail.push(L("库存 " + left, left + " in stock"));
  var renewals = flashInt(p && p.renewals);
  if (renewals != null && renewals >= 1) {
    detail.push(LN(renewals, "续开 " + renewals + " 次", "Renewed once", "Renewed " + renewals + " times"));
  }
  if (flashAutoRenewOff(p)) detail.push(L("不自动续开", "Auto-renew off"));
  var title = typeof (p && p.title) === "string" && p.title ? p.title : (p && p.id != null ? String(p.id) : "");
  var position = flashPosition(p);
  return { title: title, position: position != null && position >= 0 ? position : null, state: state, detail: detail };
}

/* 列多少行：平时最多 FLASH_ROWS，点开「显示其余 N 个」后全列。{shown, more} */
function flashRowsToShow(total, expanded) {
  var n = Math.max(0, total | 0);
  if (expanded || n <= FLASH_ROWS) return { shown: n, more: 0 };
  return { shown: FLASH_ROWS, more: n - FLASH_ROWS };
}

function flashMoreText(more) {
  return LN(more, "显示其余 " + more + " 个", "Show 1 More", "Show " + more + " More");
}

/* 「最近记录」列哪几条：新的在上。平时最后 FLASH_ALERTS 条，再加上没看过的问题记录——它们可能比最后几条早，
 * 也要列出来，不然按钮变了色、浮层里却找不到是哪一条（接口最多给 20 条，全列也就 20 条）。unread 是 flashUnread 的结果 */
function flashAlertsToShow(alerts, unread) {
  var list = (Array.isArray(alerts) ? alerts : []).slice(-FLASH_ALERTS_MAX);
  var keep = Array.isArray(unread) ? unread : [];
  return list.filter(function (a, i) {
    return a && typeof a === "object" && (i >= list.length - FLASH_ALERTS || keep.indexOf(a) >= 0);
  }).reverse();
}

// ---- 开始、停止、继续（闪购助手 0.8.0 起） ------------------------------------
// 页面只发 {type:"flash_control", action}；后端发出去以后把进度写进状态的 control（{action, phase}：sending 在途，
// waiting 闪购助手接受了、等它生效，最多 30 秒，不带时刻，等多久由后端判），结果另发 flash_control_result（只有代码）

/* app_version 开头的数字：[主, 次, 修订, 第四段]，没写的段当 0。只认两到四段数字（「数字.数字」到
 * 「数字.数字.数字.数字」）开头、后面不再接数字或点的：0.8、0.8.0、0.8.0-rc1、0.9.2.1 认得（闪购助手真的发四段的，
 * 它的说明里有 0.9.2.1）；v0.8.0、0.8.x、0.9.2.1.5 这种五段的认不出，认不出返回 null */
function flashVersionParts(v) {
  var m = typeof v === "string"
    ? /^(\d{1,6})\.(\d{1,6})(?:\.(\d{1,6})(?:\.(\d{1,6}))?)?(?=$|[^\d.])/.exec(v) : null;
  return m ? [Number(m[1]), Number(m[2]), m[3] != null ? Number(m[3]) : 0, m[4] != null ? Number(m[4]) : 0] : null;
}

/* 两个版本的数字（flashVersionParts 给的那种，或者 FLASH_CONTROL_SINCE）：a 比 b 旧吗。四段都比，没写的段当 0：
 * 0.9.2 比 0.9.2.1 旧，0.8.0.0 和 0.8.0 一样，0.7.9.9 仍比 0.8.0 旧 */
function flashVersionOlder(a, b) {
  for (var i = 0; i < 4; i++) {
    var x = a[i] || 0, y = b[i] || 0;
    if (x !== y) return x < y;
  }
  return false;
}

/* 版本认得出、而且比 0.8.0 旧：那一排只留「打开闪购助手」，上面另写一行「控制功能　需要更新」（flashTooOldLine）。认不出的照常出按钮（回来 404 / 405 是 no_control） */
function flashControlTooOld(st) {
  var v = flashVersionParts(st && st.app_version);
  return !!v && flashVersionOlder(v, FLASH_CONTROL_SINCE);
}

/* 这份状态说明这个动作已经生效了吗。和后端 app/flash_sale.control_done 一字不差（shared-rules.json 的 control_done）：
 * start、resume 是 running 为 true 且 paused_reason 不是 user_interaction；stop 是 running 为 false、而且 stop_pending
 * 不是 true（闪购助手 0.10 起：停止收下了还没送到页面；旧版没有这个键，照旧只看 running）；
 * 只认 conn=ok 的状态（连不上、读不出时看不到）。页面拿它收掉浮层里那句已经过时的结果（不管浮层开没开） */
function flashControlDone(action, st) {
  if (!st || typeof st !== "object" || st.conn !== "ok") return false;
  if (action === "stop") return st.running === false && st.stop_pending !== true;
  if (action === "start" || action === "resume") return st.running === true && st.paused_reason !== "user_interaction";
  return false;
}

/* 状态里的控制进度（后端 _flash_compose 叠上的 control）：{action, phase}，形状不对就是 null。phase 是 sending（在途）、
 * waiting（已接受、等生效），或 retrying（只有停止：没被接受，后端隔 3 秒再试，app/pipeline_flash.py _flash_stop_run） */
function flashActiveControl(st) {
  var c = st && typeof st === "object" ? st.control : null;
  if (!c || typeof c !== "object" || FLASH_ACTIONS.indexOf(c.action) < 0) return null;
  return c.phase === "sending" || c.phase === "waiting" || c.phase === "retrying" ? { action: c.action, phase: c.phase } : null;
}

/* 开始或继续已被闪购助手接受、后端还没收掉 control（用户 10-27 定的过渡：这段时间页面刷新不变色、不出红字）。
 * 生效了（running 已经是 true）、页面还没稳下来时后端也还不收（app/flash_sale.control_settled），这里不另判，
 * 跟着 control 走。和后端 app/flash_sale.starting 一字不差，shared-rules.json 的 attention 两边各测一遍 */
function flashStarting(st) {
  var c = st && typeof st === "object" ? st.control : null;
  return !!c && typeof c === "object" && c.phase === "waiting" && (c.action === "start" || c.action === "resume");
}

/* 过渡时「商品后台」那一行：开始会先刷新页面（契约）。继续没有这一行（null）：契约没说它刷新页面，不猜；
 * 「正在继续…」第一行和按钮上已经写着 */
function flashStartingLine(action) {
  return action === "resume" ? null : { kind: "reload", attn: false, name: flashPageName(), text: L("刷新中", "Reloading…") };
}

/* 闪购助手接受了、等它生效时按下的那颗按钮上的字 */
function flashWaitingText(action) {
  if (action === "stop") return L("正在停止…", "Stopping…");
  if (action === "resume") return L("正在继续…", "Resuming…");
  return L("正在开始…", "Starting…");
}

/* 停止那一排下面的一句（#flash-ctl-note，按钮的 aria-describedby；flashPaintMsg 画）：{text, tone, detail, name, code, srOnly}。
 * tone 同 flashLines 的圆点；detail 点箭头才展开；srOnly 是上面几行里已经写着、这里只留给读屏的 */

/* 停止在后端等着再试时。连不上、读不出时那一排一颗按钮都不出，这句照样写 */
function flashRetryingNote() {
  return { text: L("「停止」未完成，正在重试…", "Stop not completed. Retrying…"), tone: "warn" };
}

/* 闪购助手收下了一个停止、还没送到页面（/status 的 stop_pending 是 true，0.10 起）：这时它不收开始、继续（回 409 stop_pending）。
 * 按钮下面那句和被拒时的那句（flashRefusedLine）是同一句 */
function flashStopQueuedLine() {
  return { text: L("「停止」排队中", "Stop queued"), tone: "",
           detail: [L("停止送达页面后，才能再次开始。", "Start is available again after Stop reaches the page.")] };
}

/* 「开始」点了第一下（按钮写「确认开始」）时：开始会把闪购助手里开着的自动发布 Giveaway 一起带起来，发出去收不回，所以不收进详情。
 * /status 里没有「开没开自动发布」的字段，所以不看数据、每次武装都写。「自动发布 / Auto-Publish」是闪购面板上那个开关的名字，大小写照它 */
function flashGiveawayNote() {
  return { text: L("「自动发布」开启时，Giveaway 将同时开始", "Giveaways also start if Auto-Publish is on"), tone: "warn" };
}

/* 开始、继续因为页面没准备好不能点时：/status 的 page 是什么，上面「商品后台」那一行已经写着，这里同一个词只给读屏；
 * 连 page 都没有时上面没有那一行，才写「商品后台　未就绪」 */
function flashNotReadyNote(page) {
  var code = flashCode(page);
  if (!code) {
    return { name: flashPageName(), text: L("未就绪", "Not ready"), tone: "",
             detail: [L("页面就绪后，才能从这里开始或继续。", "Start and Resume are available once the page is ready.")] };
  }
  var line = flashPageLine(code);
  return Object.assign({ name: line.name, text: line.text, srOnly: true }, line.code ? { code: line.code } : null);
}

/* 确认框弹着、停止不能点时：「闪购助手　待确认」的详情里有同一句（flashPausedDetail），这里只给读屏 */
function flashAwaitingNote() {
  return { text: L("处理确认框后，才能从这里停止闪购。", "Stop is available here after the confirmation is handled."), srOnly: true };
}

/* 浮层顶部那一排：{start, stop, resume, open, note, any, gated, unreached}。open 是「打开闪购助手」，只有 shown：后端找到了
 * flash/ 或 .app 就露着（状态里 app_found 不是 false；旧状态、夹具里没有这个键也算找到了），能不能点由 app.js 管（断线时禁用）。
 * start / stop / resume 各是 {shown, disabled, text}；note 是按钮旁边那句（#flash-ctl-note，按钮的 aria-describedby），
 * null 就不写；any 是三颗里有没有一颗露出来（最底下那句写不写看它）；tooOld 是版本太旧；unreached 是有状态、但
 * conn 不是 ok（闪购助手没开、读不出、还在查看）——三颗一颗都不出是因为够不着它，最底下那句照这个说（renderFlashControls）。
 * ui：{armed: 「开始」点了第一下, pending: 刚点出去、后端还没回话的动作, offline: 和本机后台断开（程序未连接）,
 *      gated: 发布闸关着（hello 的 config.flash_start_enabled 不是 true，后端 flash_sale.START_ENABLED）}。
 * 规则（tests/flash-control.test.mjs 逐条钉着）：
 * - 连不上、读不出、正在查看：三颗都不出；版本认得出且低于 0.8.0：也不出（上面另有「控制功能　需要更新」那一行）；
 * - 闪购助手没在运行（running 不是 true）出「开始」，在运行出「停止」，确认框里点了取消的暂停另出「继续」；
 * - page 不是 ok、no_list：开始、继续不能点（契约：闪购助手这时不接），note 见 flashNotReadyNote；
 *   确认框弹着（awaiting_approval）：停止不能点，note 见 flashAwaitingNote；
 * - 在途（本页刚点的，或状态里 phase=sending）：三颗都不能点，按下的那颗写「发送中」；
 * - 等生效（phase=waiting，状态还没显示生效）：那颗写「正在开始…」之类、不能点；开始、继续也不能点（闪购助手这时回 busy），
 *   停止照样能点（停是安全的方向，闪购助手不拦）；
 * - 停止在后端等着再试（phase=retrying）：停止写「重试中」、不能点（后端已经在试）；开始、继续照常（点了，后端把
 *   还没发的重试作废）；note 写 flashRetryingNote，连不上、读不出（那一排一颗按钮都不出）时也写；
 * - 停止还在排队（stop_pending 是 true，闪购助手 0.10 起）：开始、继续不能点，note 写 flashStopQueuedLine（重试那句优先）；
 *   停止照上面的规则；
 * - 「开始」武装着（ui.armed、能点）：note 写 flashGiveawayNote；
 * - 断线：三颗都不能点（点了也发不出去）；
 * - 发布闸关着（gated）：「开始」「继续」都不出（后端这时也不发），只剩停止和打开。
 *   gated 也记在 view 里，最底下那句跟着换（renderFlashControls）；
 * - flash/ 和 .app 都没找到（app_found 是 false）：「打开」不出；怎么办写在「闪购助手」那一行（flashHelperLine） */
function flashControlView(st, ui) {
  ui = ui || {};
  var view = { start: { shown: false, disabled: true, text: L("开始", "Start") },
               stop: { shown: false, disabled: true, text: L("停止闪购", "Stop Flash Sale") },   // 今天写「停止」；R1 第 3 条起写全（以前是它的 aria-label）
               resume: { shown: false, disabled: true, text: L("继续", "Resume") },
               open: { shown: true }, helperUp: false, note: null, any: false, gated: !!ui.gated, unreached: false, tooOld: false };
  if (!st || typeof st !== "object") return view;
  view.open.shown = st.app_found !== false;
  var ctl = flashActiveControl(st);
  var retrying = ctl && ctl.phase === "retrying" ? ctl.action : null;
  if (st.conn !== "ok") {
    view.unreached = true;
    if (retrying) view.note = flashRetryingNote();
    return view;
  }
  view.helperUp = true;      // conn 是 ok：闪购助手在运行，「打开」收成标题行里的图标（renderFlashControls）
  if (flashControlTooOld(st)) {
    view.tooOld = true;
    return view;
  }
  var sending = FLASH_ACTIONS.indexOf(ui.pending) >= 0 ? ui.pending : (ctl && ctl.phase === "sending" ? ctl.action : null);
  var waiting = !sending && ctl && ctl.phase === "waiting" && !flashControlDone(ctl.action, st) ? ctl.action : null;
  var running = st.running === true;
  var paused = flashCode(st.paused_reason);
  var pageReady = FLASH_READY_PAGES.indexOf(flashCode(st.page)) >= 0;
  var awaiting = paused === "awaiting_approval";
  var stopQueued = st.stop_pending === true;
  function button(b, action, shown, blocked) {
    b.shown = shown;
    b.disabled = !!(ui.offline || sending || waiting === action || retrying === action || blocked);
    if (sending === action) b.text = L("发送中", "Sending…");
    else if (waiting === action) b.text = flashWaitingText(action);
    else if (retrying === action) b.text = L("重试中", "Retrying…");
    return b;
  }
  button(view.start, "start", !running && !view.gated, !pageReady || waiting != null || stopQueued);
  if (view.start.shown && !view.start.disabled && ui.armed) view.start.text = L("确认开始", "Confirm Start");
  button(view.stop, "stop", running, awaiting);
  button(view.resume, "resume", running && paused === "user_interaction" && !view.gated, !pageReady || waiting != null || stopQueued);
  if (retrying && !sending) {
    view.note = flashRetryingNote();
  } else if (!sending && stopQueued) {
    view.note = flashStopQueuedLine();
  } else if (!sending && !waiting) {
    if (view.stop.shown && awaiting) {
      view.note = flashAwaitingNote();
    } else if ((view.start.shown || view.resume.shown) && !pageReady) {
      view.note = flashNotReadyNote(st.page);
    } else if (view.start.shown && !view.start.disabled && ui.armed) {
      view.note = flashGiveawayNote();
    }
  }
  view.any = view.start.shown || view.stop.shown || view.resume.shown;
  return view;
}

/* 点了「开始」：「arm」武装（按钮换成「确认开始」，FLASH_START_CONFIRM_MS 后复原）、「send」发出去、「ignore」不算。
 * armedAt 是点第一下的时刻（null = 没武装）。武装后 FLASH_START_GUARD_MS 以内的第二下不算（双击一次不该就发出开始），
 * 到点了（或者时钟往回走了）当作重新点第一下 */
function flashStartClick(armedAt, now) {
  var d = Number(now) - Number(armedAt);
  if (armedAt == null || !isFinite(d) || d < 0 || d >= FLASH_START_CONFIRM_MS) return "arm";
  return d < FLASH_START_GUARD_MS ? "ignore" : "send";
}

/* 点了「停止」：「开始」刚换成它不到 FLASH_STOP_FRESH_MS 就不算。开始生效以后「开始」藏起来、「停止」顶到它
 * 原来的位置，等得着急再点的那一下会落在「停止」上，刚开就停（闪购助手那边停止不受「开始后 20 秒」的限制，不会替这里挡）。
 * 反过来也用这个函数（app.js「开始」的 click）：停止生效以后「开始」顶到「停止」的位置，连点停止的人接下来两下会把开始发出去。
 * shownAt 是换键的时刻（app.js paintFlashControls 记：上一次画的时候那个位置上露着另一颗才算）；null = 没换过键——一直露着、
 * 页面拿到第一份状态时就露着、原来那里一颗都没有（连不上以后又连上、发布闸关着），不挡。时钟往回走了也不挡：停是安全的方向 */
function flashStopTooSoon(shownAt, now) {
  var d = Number(now) - Number(shownAt);
  return shownAt != null && isFinite(d) && d >= 0 && d < FLASH_STOP_FRESH_MS;
}

/* 「开始」第一下的编号：16 位十六进制。只用来让后端把第二下（fire）和这一下（arm）对上，不是口令，Math.random 就够；
 * rand 给测试换 */
function flashNewArmId(rand) {
  var r = typeof rand === "function" ? rand : Math.random;
  var out = "";
  for (var i = 0; i < 16; i++) out += "0123456789abcdef".charAt(Math.floor(r() * 16) & 15);
  return out;
}

/* 指令结果的主行：按走到了哪一步（kind）和哪个动作写整句。认不出的动作返回 null */
function flashCommandText(kind, action) {
  if (FLASH_ACTIONS.indexOf(action) < 0) return null;
  return {
    unsent: { start: L("「开始」未发送", "Start not sent"), stop: L("「停止」未发送", "Stop not sent"),
              resume: L("「继续」未发送", "Resume not sent") },
    unknown: { start: L("「开始」已发送，结果未知", "Start sent. Result unknown."),
               stop: L("「停止」已发送，结果未知", "Stop sent. Result unknown."),
               resume: L("「继续」已发送，结果未知", "Resume sent. Result unknown.") },
    failed: { start: L("「开始」出错，结果未知", "Start error. Result unknown."),
              stop: L("「停止」出错，结果未知", "Stop error. Result unknown."),
              resume: L("「继续」出错，结果未知", "Resume error. Result unknown.") },
    not_run: { start: L("「开始」未执行", "Start not carried out"), stop: L("「停止」未执行", "Stop not carried out"),
               resume: L("「继续」未执行", "Resume not carried out") },
    not_accepted: { start: L("「开始」未被接受", "Start not accepted"), stop: L("「停止」未被接受", "Stop not accepted"),
                    resume: L("「继续」未被接受", "Resume not accepted") },
    not_seen: { start: L("「开始」未确认", "Start not confirmed"), stop: L("「停止」未确认", "Stop not confirmed"),
                resume: L("「继续」未确认", "Resume not confirmed") },
    // 下面三种只有列着的动作会有：说不准有没有执行（停止再点一次是安全的，不拿这句拦人）、停止卡在确认框或验证码上
    no_retry: { start: L("「开始」结果未知，勿立即重试", "Start result unknown. Check status before retrying."),
                resume: L("「继续」结果未知，勿立即重试", "Resume result unknown. Check status before retrying.") },
    blocked_dialog: { stop: L("「停止」未执行，有确认框", "Stop not carried out. Confirmation open.") },
    blocked_captcha: { stop: L("「停止」未执行，需要验证码", "Stop not carried out. CAPTCHA required.") }
  }[kind][action];
}

/* 结果的一行：主行（黄灯）加详情。认不出的动作返回 null，由 flashResultBody 原样显示代码 */
function flashCommandLine(kind, action, detail) {
  var text = flashCommandText(kind, action);
  return text == null ? null : { text: text, tone: "warn", detail: detail };
}

/* 本程序这边的代码（FLASH_OWN_ERRORS）的那一行：{text, tone, detail}。「未发送」「已发送」照后端走到了哪一步写；认不出返回 null */
function flashOwnErrorLine(code, action) {
  var look = L("查看状态是否变化。", "Check whether the status changes.");
  switch (code) {
    case "no_status":
      return flashCommandLine("unsent", action, [L("未获取到闪购助手的状态。", "Flash Sale Helper’s status wasn’t available.")]);
    case "no_token":
      return flashCommandLine("unsent", action, [L("无法读取闪购助手的控制密钥。", "Couldn’t read Flash Sale Helper’s control key."),
                                                 L("重新打开闪购助手后重试。", "Reopen Flash Sale Helper, then try again.")]);
    case "unreachable":
      return flashCommandLine("unsent", action, [L("无法连接闪购助手。", "Couldn’t connect to Flash Sale Helper.")]);
    case "no_answer":
      return flashCommandLine("unknown", action, [L("闪购助手未响应。", "Flash Sale Helper didn’t respond."), look]);
    case "bad_reply":
      return flashCommandLine("unknown", action, [L("无法读取闪购助手的返回内容。", "Flash Sale Helper’s reply couldn’t be read."), look]);
    case "no_control":
      return flashCommandLine("not_run", action, [L("此版本的闪购助手不支持从这里控制。",
                                                    "This version of Flash Sale Helper can’t be controlled from here.")]);
    case "failed":
      return flashCommandLine("failed", action, [L("LiveCueDesk 处理指令时出错。", "LiveCueDesk hit an error handling the command."), look]);
    case "not_seen":       // 已接受，等满 30 秒（后端 CONTROL_WAIT_SEC）状态里还没看到生效：只写没看到
      return flashCommandLine("not_seen", action, [
        action === "start" ? L("指令已被接受，30 秒内状态未显示为运行中。", "Accepted, but the status didn’t show Running within 30 sec.")
        : action === "stop" ? L("指令已被接受，30 秒内状态未显示为停止。", "Accepted, but the status didn’t show Stopped within 30 sec.")
        : L("指令已被接受，30 秒内状态未显示为恢复运行。", "Accepted, but the status didn’t show Resumed within 30 sec.")]);
    case "local_only":     // 没带 Origin 的本机进程发的开始、继续（后端 app/server.py CONTROL_SOURCE）
      return flashCommandLine("unsent", action, [L("「开始」和「继续」只能在 LiveCueDesk 中操作。",
                                                   "Start and Resume are only available in LiveCueDesk.")]);
    case "not_confirmed":  // 后端没看到对得上的两下（FLASH_START_GUARD_MS 到 FLASH_START_CONFIRM_MS 之间）
      return flashCommandLine("unsent", "start", [L("「开始」需要点两次确认。", "Start needs a second click to confirm."),
        L("两次间隔应大于 0.4 秒、小于 6 秒。", "The second click counts from 0.4 sec to 6 sec after the first.")]);
    case "in_flight":      // 开始、继续还在发送中时来的停止：后端没发它（pipeline_flash.py _flash_drop_stop）
      return flashCommandLine("unsent", "stop", [L("上一条指令仍在发送。", "The previous command is still being sent."),
        L("有结果后，再次点「停止闪购」。", "Click Stop Flash Sale again once it finishes.")]);
    default: return null;
  }
}

/* 闪购助手 409 给的代码（契约「控制」一节的表）的那一行：{text, tone, detail}。只照契约说代码是什么，不猜为什么；认不出返回 null。
 * action 是被拒的那个动作 */
function flashRefusedLine(code, action) {
  switch (code) {
    // 这四种上面几行也写着（商品后台、待确认），详情同一套
    case "no_page": case "login_required": case "captcha":
      return flashCommandLine("not_accepted", action, flashPageDetail(code));
    case "awaiting_approval":      // 最后一句说的是停止：点的是开始、继续时不写
      return flashCommandLine("not_accepted", action, action === "stop" ? flashPausedDetail(code) : flashPausedDetail(code).slice(0, 2));
    case "loading":
      return flashCommandLine("not_run", action, [L("页面加载中，稍后重试。", "The page is loading. Try again shortly.")]);
    case "already_running": return { text: L("闪购已在运行", "Flash Sale is already running"), tone: "on" };
    case "paused":
      return { text: L("闪购已暂停", "Flash Sale is paused"), tone: "warn", detail: [L("使用「继续」恢复，不是「开始」。", "Use Resume, not Start.")] };
    case "not_running":    // 停止：本来就停着，不是没停成
      return action === "stop"
        ? { text: L("闪购已停止", "Flash Sale is stopped"), tone: "",
            detail: [L("闪购原本未在运行，无需再次停止。", "Flash Sale wasn’t running. No need to stop it again.")] }
        : { text: L("闪购未开始", "Flash Sale isn’t started"), tone: "", detail: [L("使用「开始」启动闪购。", "Use Start instead.")] };
    case "not_paused": return { text: L("闪购未暂停", "Flash Sale isn’t paused"), tone: "" };
    case "busy":
      return flashCommandLine("not_run", action, [L("闪购助手正忙，稍后重试。", "Flash Sale Helper is busy. Try again shortly.")]);
    // 0.9.3 起：停止收下了、还在排队送到页面时，开始和继续回 stop_pending；停止刚收下时页面里有人点了开始，
    // 停止回 superseded（以后来的开始为准，只有停止会收到）。都照契约写，不猜为什么
    case "stop_pending": return flashStopQueuedLine();
    case "superseded":
      return flashCommandLine("not_run", "stop", [L("停止之后，页面上又点了「开始」。", "Start was clicked on the page after Stop."),
        L("仍需停止时，再次点「停止闪购」。", "To stop it, click Stop Flash Sale again.")]);
    case "no_response":
      // 开始、继续：页面卡住时回它，之后不会补做；但闪购助手 0.10 起，指令刚发出去和专用 Chrome 的连接就断了也回它，
      // 这时说不准有没有执行（契约：看 /status 的 running，不要直接重发）。两种这里分不出，照说不准的写，不叫人马上再点。
      // 停止：契约里现在不会收到它（页面没回应时闪购助手收下排队）；旧版回它就是页面卡住、不会补做，照旧说——
      // 再点一次停止是安全的，不拿「不要马上再点」拦人
      if (action === "stop") {
        return flashCommandLine("not_run", action, [L("页面未响应，此指令不会自动补做。", "The page didn’t respond. This command won’t run later.")]);
      }
      return flashCommandLine("no_retry", action, [
        L("页面未响应，无法确认指令是否执行。", "The page didn’t respond, so it’s unclear whether the command ran."),
        L("先查看状态是否变化，再决定是否重试。", "Check whether the status changes before trying again.")]);
    case "error":          // 只说没接受，不说没执行：页面出错时说不准
      return flashCommandLine("not_accepted", action, [L("闪购助手报告页面出错。", "Flash Sale Helper reported a page error."),
        L("查看状态是否变化，再决定是否重试。", "Check whether the status changes before trying again.")]);
    default: return null;
  }
}

/* 停止被闪购助手拒了、而且要人去专用 Chrome 里处理的那两种（后端不再试，直播助手平台轮廓 §5.5）：说清去哪儿点。
 * 别的代码返回 null */
function flashStopBlockedLine(code) {
  var again = L("2. 再次点「停止闪购」。", "2. Click Stop Flash Sale again.");
  switch (code) {
    case "awaiting_approval":
      return flashCommandLine("blocked_dialog", "stop", [L("1. 在专用 Chrome 中核对确认框，点「确定」或「取消」。",
                                                           "1. Check the confirmation in the dedicated Chrome, then confirm or cancel it."), again]);
    case "captcha":
      return flashCommandLine("blocked_captcha", "stop", [L("1. 在专用 Chrome 中完成验证。", "1. Complete the CAPTCHA in the dedicated Chrome."), again]);
    default: return null;
  }
}

/* 一条 flash_control_result 在浮层里（#flash-note）写什么：{text, code, tone, detail} 或 null（接受了：不写，状态自己会说）。
 * error 是 FLASH_OWN_ERRORS 之一（本程序这边的），或 http_<状态码>，或闪购助手 409 给的代码；
 * 认不出的原样写在详情里（{text, code}，code 放进 translate="no"），不给一句通用文案糊过去。
 * 停止被拒在确认框、验证码上，写 flashStopBlockedLine 那句（去专用 Chrome 里点哪儿）。
 * 后端再试过的停止带 tries（2 起，app/pipeline_flash.py _flash_stop_run）：详情第一行写试了几次 */
function flashResultLine(msg) {
  if (!msg || typeof msg !== "object" || msg.ok === true) return null;
  var line = flashResultBody(msg);
  var tries = msg.tries;
  if (typeof tries === "number" && isFinite(tries) && Math.floor(tries) === tries && tries >= 2) {
    line.detail = [LN(tries, "已尝试 " + tries + " 次。", "Tried once.", "Tried " + tries + " times.")].concat(line.detail || []);
  }
  return line;
}

/* 认不出的代码：「未被接受」，详情里原样写代码。连动作都认不出时没有主行可写，只写代码那一句 */
function flashUnknownCodeLine(code, action) {
  var raw = { text: L("返回代码：", "Returned code: "), code: code || "?" };
  return flashCommandLine("not_accepted", action, [raw]) || Object.assign(raw, { tone: "warn" });
}

function flashResultBody(msg) {
  var code = flashCode(msg.error);
  var own = flashOwnErrorLine(code, msg.action);
  if (own) return own;
  var http = /^http_(\d{3})$/.exec(code);
  if (http) {
    var status = http[1];
    return flashCommandLine("not_accepted", msg.action, [L("闪购助手返回错误（代码 " + status + "）。",
                                                           "Flash Sale Helper returned an error (code " + status + ").")]) ||
           flashUnknownCodeLine(code, msg.action);
  }
  return (msg.action === "stop" ? flashStopBlockedLine(code) : null) || flashRefusedLine(code, msg.action) ||
         flashUnknownCodeLine(code, msg.action);
}

// ---- 渲染（document 由调用方传进来；只用 textContent，不用 innerHTML） ------------------------------

var FLASH_SVG_NS = "http://www.w3.org/2000/svg";

/* 黄灯只给读屏听的那一截（圆点读屏看不见），字同启动自检 */
function flashAttnSr() { return L("（提醒）", " (warning)"); }

/* 重画一块（redraw），键盘焦点别丢。焦点原来在 holders 里某一块的按钮上、重画后那颗按钮没了或藏起来了（那一行撤掉了、
 * 这一次没有详情可看），而焦点没有去别处：挪到停止那一排 #flash-ctl（带 tabindex="-1"，不滚动）——app.js paintFlashControls
 * 里按下的按钮没了时也是去那儿。焦点不在这里、还有地方待着的都不动 */
function flashKeepPlace(doc, holders, redraw) {
  var had = doc.activeElement;
  function path() { for (var out = [], n = had; n; n = n.parentNode) out.push(n); return out; }
  var home = had && holders.filter(function (h) { return h && path().indexOf(h) >= 0; })[0];
  redraw();
  if (!home || !doc.getElementById) return;
  var still = path();
  if (still.indexOf(home) >= 0 && !still.some(function (n) { return n.classList && n.classList.contains("hidden"); })) return;
  var now = doc.activeElement, ctl = doc.getElementById("flash-ctl");
  if (ctl && (!now || now === had || now === doc.body)) ctl.focus({ preventScroll: true });
}

/* 指令的结果（#flash-note）和按钮下面那句说明（#flash-ctl-note）是同一句话时（开始被排队中的停止挡住：两处都是「「停止」排队中」），
 * 只留上面那一行，结果那句连字一起清掉：停止送到、上面那一行撤掉以后，「排队中」已经不准，不能再冒出来（#flash-note 带 aria-live，
 * 读屏还会再念一遍）。两行谁先到都有，所以两边画完都来看一眼 */
function flashDropTwin(doc) {
  if (!doc.getElementById) return;
  var above = doc.getElementById("flash-ctl-note"), text = doc.getElementById("flash-note"), row = doc.getElementById("flash-note-row");
  if (!above || !text || !row) return;
  var twin = !above.classList.contains("hidden") && above.textContent === text.textContent;
  var off = twin || !text.textContent;
  flashKeepPlace(doc, [doc.getElementById("flash-note-more")], function () {
    text.classList.toggle("hidden", off);
    row.classList.toggle("hidden", off);
    if (twin) flashClear(text);
  });
}

function flashEl(doc, tag, cls, text) {
  var el = doc.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

/* 原样显示的代码、商品标题：名字类数据，浏览器翻译不去改 */
function flashDataSpan(doc, text, cls) {
  var span = flashEl(doc, "span", cls || "", text);
  span.setAttribute("translate", "no");
  return span;
}

function flashIcon(doc, name) {
  var svg = doc.createElementNS(FLASH_SVG_NS, "svg");
  svg.setAttribute("class", "i");
  svg.setAttribute("aria-hidden", "true");
  var use = doc.createElementNS(FLASH_SVG_NS, "use");
  use.setAttribute("href", "#i-" + name);
  svg.appendChild(use);
  return svg;
}

function flashClear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/* 一句话那种行（按钮下面的说明、指令的结果、最底下一句）：页面里写死的一排（index.html），圆点 + 文字 + 箭头，详情在下面展开。
 * 只换字不重建：文字那一格是按钮的 aria-describedby、结果的 aria-live，读屏只念它，不念详情。
 * box 是 {row, lamp, text, more, detail}（app.js flashBox；只有 text 必须有）；line 是 {text, name, code, tone, detail, srOnly}，null 就整行藏起来。
 * tone 不给就没有圆点，黄灯另带一截只给读屏听的「（提醒）」；name 是状态行那种「名称　状态」；srOnly 的整行只给读屏。
 * detail 一项一行，要带原样代码的那一项给 {text, code} */
function flashPaintMsg(doc, details, key, box, line) {
  if (!box || !box.text) return;
  flashKeepPlace(doc, [box.more], function () { flashDrawMsg(doc, details, key, box, line); });
  flashDropTwin(doc);
}
function flashDrawMsg(doc, details, key, box, line) {
  flashClear(box.text);
  if (line && line.name) {
    box.text.appendChild(doc.createTextNode(line.name));
    box.text.appendChild(flashEl(doc, "span", "sr-only", L("：", ": ")));
    var value = flashEl(doc, "span", "flash-msg-value");
    if (line.text) value.appendChild(doc.createTextNode(line.text));
    if (line.code) value.appendChild(flashDataSpan(doc, line.code, "flash-code"));
    box.text.appendChild(value);
  } else if (line) {
    box.text.appendChild(doc.createTextNode(line.text));
    if (line.code) box.text.appendChild(flashDataSpan(doc, line.code, "flash-code"));
  }
  if (line && line.tone === "warn") box.text.appendChild(flashEl(doc, "span", "sr-only", flashAttnSr()));
  box.text.classList.toggle("hidden", !line);
  if (box.row) {
    box.row.classList.toggle("hidden", !line);
    box.row.classList.toggle("sr-only", !!(line && line.srOnly));
  }
  if (box.lamp) box.lamp.className = "lamp" + (line && line.tone ? " " + line.tone : line && line.tone === "" ? "" : " hidden");
  if (box.more && box.detail) {
    var detail = (line && line.detail) || [];
    var lines = detail.map(function (d) { return typeof d === "string" ? d : d.text + d.code; });
    var sig = line ? [line.text].concat(lines).join("\n") : "";       // 换了一件事就收起
    details.attach({ key: key, sig: sig, name: line ? line.name || line.text : "", btn: box.more, body: box.detail });
    details.fill(key, lines, sig);
    detail.forEach(function (d, i) {        // 带代码的那一行：代码单独一段，标 translate="no"（字没变时 fill 不重画，已经分好了就不动）
      var p = box.detail.children[i];
      if (typeof d === "string" || !p || p.children.length) return;
      flashClear(p);
      p.appendChild(doc.createTextNode(d.text));
      p.appendChild(flashDataSpan(doc, d.code, "flash-code"));
    });
  }
}

/* 状态词；带代码的是「文字 + 原样的代码」 */
function flashRowValue(doc, line) {
  if (!line.code) return line.text;
  var span = flashEl(doc, "span", "");
  if (line.text) span.appendChild(doc.createTextNode(line.text));
  span.appendChild(flashDataSpan(doc, line.code, "flash-code"));
  return span;
}

/* flashLines 里的一项画成一行：圆点 名称 状态 箭头，详情在下面展开（web/detail.js） */
function flashLineRow(doc, details, line) {
  var body = null, more = null;
  if (line.detail && line.detail.length) {
    body = flashEl(doc, "div", "", line.detail.join("\n"));
    // 「商品后台」可能有两行（页面状态和验证码暂停），读屏名带上状态才分得开
    var name = line.kind === "page" || line.kind === "captcha" ? line.name + " " + line.text + (line.code || "") : line.name;
    more = details.attach({ key: "flash:row:" + line.kind, sig: line.sig, name: name, body: body });
  }
  return statusLine(doc, { cls: line.plain ? "flash-plain" : "", tone: line.attn ? "warn" : line.tone || "", name: line.name,
                           sr: line.attn || line.tone === "warn" ? flashAttnSr() : "", value: flashRowValue(doc, line), more: more, body: body });
}

/* 「闪购助手」那一行：页面里写死的（index.html #flash-helper-row），右端放着开始、继续、打开三颗按钮，所以只换字、不重建 */
function renderFlashHelper(doc, els, details, line) {
  els.helperRow.classList.toggle("hidden", !line);
  if (!line) return;
  els.helperLamp.className = "lamp" + (line.tone ? " " + line.tone : "");
  els.helperSr.textContent = line.attn ? flashAttnSr() : "";
  flashClear(els.helperValue);
  els.helperValue.appendChild(line.code ? flashRowValue(doc, line) : doc.createTextNode(line.text));
  els.helperSub.textContent = line.sub || "";
  els.helperSub.classList.toggle("hidden", !line.sub);
  details.attach({ key: "flash:helper", sig: line.sig, name: line.name, btn: els.helperMore, body: els.helperDetail });
  details.fill("flash:helper", line.detail || [], line.sig);
}

function flashProductRow(doc, p, st, now, countdowns) {
  var parts = flashProductParts(p, st, now);
  var li = flashEl(doc, "li", "flash-row");
  li.setAttribute("data-state", parts.state.tone);
  var top = flashEl(doc, "div", "flash-row-top");
  // 卡片序号写在标题前（#12，两种语言一样），不跟着标题一起被省略号吃掉
  if (parts.position != null) top.appendChild(flashEl(doc, "span", "flash-pos", "#" + parts.position));
  // 外层负责省略号和悬停看全名（title 就是里面那段数据原样再写一遍）；里面那段是名字，标 translate="no"
  var title = flashEl(doc, "span", "flash-title");
  title.setAttribute("title", parts.title);
  title.appendChild(flashDataSpan(doc, parts.title));
  top.appendChild(title);
  var pill = flashEl(doc, "span", "flash-pill", parts.state.text || null);
  pill.setAttribute("data-tone", parts.state.tone);
  if (parts.state.code) pill.appendChild(flashDataSpan(doc, parts.state.code, "flash-code"));
  top.appendChild(pill);
  li.appendChild(top);
  if (parts.detail.length) {
    var detail = flashEl(doc, "div", "flash-row-detail");
    parts.detail.forEach(function (item, i) {
      if (i) detail.appendChild(doc.createTextNode(" · "));
      if (typeof item === "string") { detail.appendChild(doc.createTextNode(item)); return; }
      if (item.code) {                            // 文字接原样的代码（认不出的不续开原因）
        detail.appendChild(doc.createTextNode(item.text || ""));
        detail.appendChild(flashDataSpan(doc, item.code, "flash-code"));
        return;
      }
      var span = flashEl(doc, "span", "flash-countdown", flashCountdownText(item.countdown, item.at, now));
      countdowns.push({ el: span, kind: item.countdown, at: item.at });
      detail.appendChild(span);
    });
    li.appendChild(detail);
  }
  return li;
}

function flashAlertRow(doc, a, isNew) {
  var lv = flashLevel(a.level);
  var li = flashEl(doc, "li", "flash-alert" + (isNew ? " new" : ""));
  li.setAttribute("data-level", lv.level);
  li.appendChild(flashEl(doc, "span", "flash-time", flashClock(a.at_ms)));
  var icon = flashEl(doc, "span", "flash-lv");
  icon.setAttribute("role", "img");
  icon.setAttribute("aria-label", lv.label);
  icon.setAttribute("title", lv.label);
  icon.appendChild(flashIcon(doc, lv.icon));
  li.appendChild(icon);
  // 闪购助手写的正文：原样显示，留给浏览器翻译（class i18n-data，不标 translate="no"）
  var body = flashEl(doc, "span", "flash-alert-text", typeof a.text === "string" ? a.text : "");
  body.classList.add("i18n-data");
  li.appendChild(body);
  return li;
}

/* 「最近记录」那一行：页面里写死的（index.html #flash-alerts-title），箭头展开下面的 #flash-alerts。没有记录整行不出；有没看过的问题
 * （n 个）时黄灯、写「N 个新问题」并且默认展开——打开这一格就记成看过了，收着的话等于没看到就算看过。他自己点过箭头以后
 * （view.alertsTouched，app.js 记，关上这一格才忘）不再替他展开。公用部件没有「默认展开」这个参数，这里替他点一下那颗箭头 */
function renderFlashAlertsRow(els, details, shown, n, view) {
  var byHand = true;
  els.alertsTitle.classList.toggle("hidden", !shown);
  els.alertsTitle.classList.toggle("flash-plain", !n);
  els.alertsLamp.className = "lamp" + (n ? " warn" : "");
  els.alertsSr.textContent = n ? flashAttnSr() : "";
  els.alertsNew.textContent = n ? LN(n, n + " 个新问题", "1 new problem", n + " new problems") : "";
  details.attach({ key: "flash:alerts", name: L("最近记录", "Recent Activity"), btn: els.alertsMore, body: els.alerts,
                   onToggle: function () { if (byHand && view.onAlertsToggle) view.onAlertsToggle(); } });
  if (shown && n && !view.alertsTouched && els.alertsMore.getAttribute("aria-expanded") !== "true") {
    byHand = false;
    els.alertsMore.click();
    byHand = true;
  }
}

/* 把整张浮层按 st 画一遍。els：{state, approve, helperRow, helperLamp, helperSr, helperValue, helperSub, helperMore, helperDetail, detail,
 * cutoff, summary, products, more, alertsTitle, alertsLamp, alertsSr, alertsNew, alertsMore, alerts, version}（index.html 里 #flash-panel 的各个节点）；
 * view：{now, expanded, unread, gated, details, alertsTouched, onAlertsToggle}，unread 是没看过的问题记录，gated 是发布闸关着（同
 * flashControlView），后两个见 renderFlashAlertsRow，
 * details 是全页那一份 createDetails，哪几行展开着记在它里面（没给就现建一份：不记得上一次展开了哪几行）。
 * 收到状态就画，不等浮层打开（G10 的扫描也扫隐藏的元素）。返回这次画出来的倒计时 [{el, kind, at}]，
 * app.js 每秒交给 flashTick 只改它们的字 */
function renderFlashPanel(doc, els, st, view) {
  view = view || {};
  var now = view.now != null ? view.now : Date.now();
  var unread = Array.isArray(view.unread) ? view.unread : [];
  var details = view.details || createDetails(doc);
  var countdowns = [];
  var chip = flashChip(st, unread.length);
  els.state.textContent = chip.text;
  els.state.setAttribute("data-tone", chip.tone);

  var lines = flashLines(st, unread.length, { gated: !!view.gated, now: now });
  // 只收撤掉了的那几行（下次再出来是收着的）；还在的，重画后照旧开着
  details.forget("flash:row:", lines.map(function (line) { return "flash:row:" + line.kind; }));
  // 哪一行撤掉了、键盘焦点正好在它的箭头上：keepFocus 找不到新画的那一颗，由 flashKeepPlace 接住
  flashKeepPlace(doc, [els.approve, els.cutoff, els.detail, els.helperMore], function () { details.keepFocus(function () {
    renderFlashHelper(doc, els, details, lines.length ? lines[0] : null);
    lines = lines.slice(1);
    // 待批准单独放在这一格最上面（#flash-approve，设计 R1 第 3 条），截止时间单独放在要处理的几行后面、停止那一排上面
    // （#flash-cutoff，设计第 5 条）；页面上没有这两个节点时照旧排在 detail 里
    ["approve", "cutoff"].forEach(function (kind) {
      var box = els[kind];
      if (!box) return;
      var own = lines.filter(function (line) { return line.kind === kind; });
      lines = lines.filter(function (line) { return line.kind !== kind; });
      flashClear(box);
      own.forEach(function (line) { box.appendChild(flashLineRow(doc, details, line)); });
      box.classList.toggle("hidden", !own.length);
    });
    flashClear(els.detail);
    lines.forEach(function (line) { els.detail.appendChild(flashLineRow(doc, details, line)); });
    els.detail.classList.toggle("hidden", !lines.length);
  }); });

  var products = st && Array.isArray(st.products) ? flashSortProducts(st.products, st) : [];
  // 「商品　9」：各状态几个放在悬停和读屏里（每个商品自己那行写着状态，停着的排最前）
  var summary = flashSummaryParts(products, st && st.products_total);
  flashClear(els.summary);
  if (summary) {
    var sumRow = statusLine(doc, { cls: "flash-plain", tone: "", name: L("商品", "Products"), value: summary.count });
    var parts = summary.parts.join(" · ");
    sumRow.setAttribute("title", parts);
    sumRow.setAttribute("role", "group");
    sumRow.setAttribute("aria-label", parts);
    els.summary.appendChild(sumRow);
  }
  els.summary.classList.toggle("hidden", !summary);
  flashClear(els.products);
  // 陈旧时整张表换成次要文字色（不用 opacity：叠出来的对比度会掉到 AA 以下）
  els.products.classList.toggle("stale", !!(st && st.stale === true));
  var rows = flashRowsToShow(products.length, !!view.expanded);
  products.slice(0, rows.shown).forEach(function (p) {
    els.products.appendChild(flashProductRow(doc, p, st, now, countdowns));
  });
  var unlisted = summary ? summary.unlisted : 0;
  if (unlisted) {      // 超过 300 个被截掉的：列表末尾看得见地写一行，商品收着时也在
    var cut = flashEl(doc, "li", "flash-row");
    cut.appendChild(flashEl(doc, "div", "flash-row-detail", L("未列出 " + unlisted, unlisted + " not listed")));
    els.products.appendChild(cut);
  }
  els.products.classList.toggle("hidden", !products.length && !unlisted);
  els.more.textContent = rows.more ? flashMoreText(rows.more) : "";
  els.more.classList.toggle("hidden", !rows.more);

  var alerts = flashAlertsToShow(st && st.alerts, unread);
  flashClear(els.alerts);
  alerts.forEach(function (a) { els.alerts.appendChild(flashAlertRow(doc, a, unread.indexOf(a) >= 0)); });
  flashKeepPlace(doc, [els.alertsMore], function () { renderFlashAlertsRow(els, details, alerts.length > 0, unread.length, view); });

  var version = st && typeof st.app_version === "string" ? st.app_version.slice(0, 20) : "";
  els.version.textContent = version ? L("版本 " + version, "Version " + version) : "";
  return countdowns;
}

/* 每秒调一次：只改倒计时 span 的字，不重画整张表（滚动位置不跳） */
function flashTick(countdowns, now) {
  (countdowns || []).forEach(function (c) { c.el.textContent = flashCountdownText(c.kind, c.at, now); });
}

/* 浮层顶部那一排按 flashControlView 的结果画：els 是 {start, stop, resume, open, openIcon, note, desc}
 * （index.html 的 #flash-start、#flash-stop、#flash-resume、#flash-open、#flash-open-icon；note、desc 是 #flash-ctl-note、#flash-desc 那两行，
 * 形状见 flashPaintMsg）。按钮只改显隐、禁用和字，节点本身不换（焦点、监听都在上面）。「打开闪购助手」只改显隐：它的禁用由 app.js 按断线管。
 * details 同 renderFlashPanel。
 * 浮层最底下那句：三颗里有一颗露着、发布闸开着时不写；只剩停止（闸关着）时写「此处仅支持停止」；一颗都没有时写「仅显示状态」。
 * 例外：版本太旧时上面「控制功能　需要更新」已经说了，不写；发布闸开着、一颗都没有是因为够不着闪购助手（view.unreached：没开、
 * 读不出、还在查看）时也不写——这时写「仅显示状态」，人会以为这里本来就没有开始键 */
function renderFlashControls(doc, els, view, details) {
  details = details || createDetails(doc);
  ["start", "stop", "resume"].forEach(function (k) {
    var el = els[k];
    var b = view[k];
    if (!el) return;
    el.classList.toggle("hidden", !b.shown);
    el.disabled = !b.shown || !!b.disabled;
    if (el.textContent !== b.text) el.textContent = b.text;
  });
  // 「打开闪购助手」：闪购助手在运行（连得上，view.helperUp）时收成标题行里的图标按钮，没在运行时才用文字按钮；
  // 找不到闪购助手装在哪（view.open.shown 为假）两颗都不出
  if (view.open) {
    if (els.open) els.open.classList.toggle("hidden", !view.open.shown || !!(els.openIcon && view.helperUp));
    if (els.openIcon) els.openIcon.classList.toggle("hidden", !view.open.shown || !view.helperUp);
  }
  flashPaintMsg(doc, details, "flash:ctl", els.note, view.note);
  var desc = null;
  if (view.any && view.gated) {
    desc = { text: L("此处仅支持停止", "Only Stop is available here"),
             detail: [L("其他操作在专用 Chrome 的闪购面板中进行。", "Use the Flash Sale panel in the dedicated Chrome for everything else.")] };
  } else if (!view.any && !view.tooOld && !(view.unreached && !view.gated)) {
    desc = { text: L("仅显示状态", "Status only"),
             detail: [L("开始、停止等操作在专用 Chrome 的闪购面板中进行。", "Use the Flash Sale panel in the dedicated Chrome to start or stop.")] };
  }
  flashPaintMsg(doc, details, "flash:desc", els.desc, desc);
}

/* 浮层里那一句（#flash-note 那一行，box 的形状见 flashPaintMsg）：控制的结果（flashResultLine）、断线、open 没打开、内置拉起的进度和
 * 结果。line 是 flashResultLine 给的那种，或纯文字（没有圆点）；null 是收掉 */
function renderFlashNote(doc, box, line, details) {
  flashPaintMsg(doc, details || createDetails(doc), "flash:note", box, typeof line === "string" ? { text: line } : line);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    FLASH_ROWS, FLASH_ALERTS, FLASH_ALERTS_MAX, FLASH_ATTN_ORDER,
    FLASH_ACTIONS, FLASH_CONTROL_SINCE, FLASH_START_CONFIRM_MS, FLASH_START_GUARD_MS, FLASH_STOP_FRESH_MS, FLASH_OWN_ERRORS,
    FLASH_READY_PAGES, FLASH_QUIET_PAGES,
    flashPageText, flashPageDetail, flashPausedText, flashPausedSub, flashPausedDetail, flashStateText, flashSkipText, flashStateTone, flashLevel,
    flashCountdown, flashClock, flashCountdownText,
    flashIsProblem, flashIsNewer, flashUnread, flashSeenMark, flashParseSeen,
    flashNeedsAttention, flashPausedByUser, flashPausedWord, flashChip, flashButtonState, flashHelperLine, flashLines, flashLineText,
    flashApprovalsLine, flashCutoffDay, flashCutoffLine,
    flashWaitingRenewal, flashRank, flashPosition, flashSortProducts, flashSummaryParts, flashSummary, flashAutoRenewOff, flashProductParts,
    flashRowsToShow, flashMoreText, flashAlertsToShow,
    flashVersionParts, flashVersionOlder, flashControlTooOld, flashControlDone, flashActiveControl, flashStarting, flashStartingLine,
    flashWaitingText, flashNotReadyNote, flashRetryingNote, flashStopQueuedLine, flashGiveawayNote, flashControlView,
    flashStartClick, flashStopTooSoon, flashNewArmId, flashCommandText, flashOwnErrorLine,
    flashRefusedLine, flashStopBlockedLine, flashResultLine, FLASH_STOP_RETRY_SEC, FLASH_STOP_RETRY_GAP_SEC,
    renderFlashPanel, flashTick, renderFlashControls, renderFlashNote,
  };
}
