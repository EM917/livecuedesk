// i18n: done
/* 弹幕留意（Comment Review）的前端（web/guard.js，spec §7）：文案、判断、渲染弹幕栏标记 / 顶部条 / 抽屉
 * 的 DOM。后端（app/pipeline_guard.py）只发代码——类别、琥珀理由、模型意见、状态——文案全在这里按代码映射，
 * 中英成对写（术语见 `tests/i18n_terms.tsv`：弹幕留意）。
 *
 * 分三层，都不碰 app.js 里的状态：
 *   1. 纯函数（文案、摘要、匹配、排序）：node 测试直接 require，tests/guard.test.mjs / guard.en.test.mjs；
 *   2. 渲染函数：第一个参数是 document，只用 createElement / appendChild / insertBefore / removeChild /
 *      setAttribute / classList / addEventListener，所以 node 测试里的假 DOM 也能跑；
 *   3. app.js 里的胶水只管接线：收消息、存状态、把回调传进来。
 * 加载方式照 web/live-ui.js、settings-rows.js：浏览器里是全局函数，Node 里走 module.exports。
 *
 * 几条不变量：
 * - **账号 id 一律当字符串比**：TikTok 的用户 id 约 19 位，超过 JS 的 2^53，Number() / parseInt 会让两个
 *   不同的人比出相等。这个文件里没有任何一处把 uid 转成数字（tests/guard.test.mjs 钉着）；
 * - **关注高亮不进缓存**：页面按 config.guard_marked 每个条目的 keys 对每条弹幕现算，加入和移出都即时生效；
 * - **只写观察，不写原因**（CLAUDE.md 第八条）：类别写「疑似……」/ “Possible …”，琥珀理由写「无问号」
 *   「第 2 次」，不写「也可能是提问」；
 * - **昵称、账号、弹幕原文是数据**：昵称 / 账号标 translate="no"，弹幕正文带 class i18n-data（同 app.js
 *   的 markName / markBody），英文界面的检查不把它们当漏翻。 */

"use strict";

// 浏览器里 L/LN 是 i18n.js 定义的全局函数（这里的 var 不会清掉它）；node 测试里从 i18n.js 取
if (typeof L === "undefined") { var I18N_ = require("./i18n.js"); var L = I18N_.L, LN = I18N_.LN, APP_NAME = I18N_.APP_NAME; }

/* 类别按严重程度排（与 app/comment_guard.py 的 CAT_ORDER 相同）：顶部条只显示前 3 类时，人身威胁在最前 */
var GUARD_CAT_ORDER = ["threat", "insult", "sexual", "accuse_call", "accuse_report", "accuse_claim",
                       "promo_scam", "promo_pull", "promo_link", "promo_contact", "flood_repeat",
                       "flood_user", "flood_brigade"];
var GUARD_BAR_CATS = 3;          // 顶部条最多写几类，其余折成「另 n 类」
var GUARD_EVENTS_MAX = 50;       // 抽屉里最多列几条
var GUARD_ACCOUNTS_MAX = 20;     // 多账号同句事件展开后最多列几个账号（后端 2026-10-14 起不再发这种事件，认旧数据用）
var GUARD_MAX_NICK = 64;         // 与后端 GuardRuntime.MAX_NICK 相同：只有昵称的人按前 64 个字比

// ---- 文案：按代码映射 --------------------------------------------------------------------------

/* 类别名。中文一律「疑似……」、英文一律 “Possible …”；flood_brigade 只写观察，不加「疑似」（后端 2026-10-14 起不再发它，
 * 留着认旧数据） */
function guardCatLabel(code) {
  switch (code) {
    case "insult": return L("疑似辱骂", "Possible insult");
    case "threat": return L("疑似人身威胁", "Possible threat of harm");
    case "sexual": return L("疑似涉性言语", "Possible sexual remark");
    case "accuse_claim": return L("疑似指称假货或骗局", "Possible claim of fakes or scams");
    case "accuse_call": return L("疑似号召举报或不买", "Possible call to report or not buy");
    case "accuse_report": return L("疑似扬言举报", "Possible threat to report");
    case "flood_user": return L("疑似刷屏", "Possible flooding");
    case "flood_repeat": return L("疑似重复发言", "Possible repeated comment");
    case "flood_brigade": return L("多账号同一句", "Same comment from several accounts");
    case "promo_link": return L("疑似引流（链接）", "Possible redirect (link)");
    case "promo_contact": return L("疑似引流（联系方式）", "Possible redirect (contact info)");
    case "promo_pull": return L("疑似站外引流", "Possible redirect to another stream or shop");
    case "promo_scam": return L("疑似冒充官方或诈骗信息", "Possible impersonation or scam offer");
    default: return L("需要留意", "To review");     // 认不出的类别（后端新加了、前端还没跟）
  }
}

/* 琥珀（拿不准）的理由：只写观察。ev 是事件，只有 brigade 用得上它的账号数和窗口秒数。
 * **理由里的数永远不写 0，也不缺**：brigade 的账号数、秒数取自事件表，而 guard_event 消息可能比这条弹幕晚到
 * （弹幕先画、事件还没进表），当时读到的是空——拿不到完整的数就不写这句理由（返回空串），
 * 不写「0 个账号，0 秒内同一句」（2026-10-14 直播里出现过）。
 * 另外，2026-10-14 起后端不再产生 brigade（多账号同一句几乎都是主播要求的抽奖口令，只在审计里计数）；
 * 这里留着它只为认得旧数据。 */
function guardAmberText(amb, ev) {
  switch (amb) {
    case "maybe_question": return L("短句，无问号", "Short, no question mark");
    case "grievance": return L("自述经历", "Own experience");
    case "quote": return L("疑似转述", "Possible quote");
    case "accumulated": return L("同一人 10 分钟内第 2 次", "Second time from this viewer in 10 min");
    case "question_link": return L("问句含链接", "Link in a question");
    case "pending": return L("词条未确认", "Unconfirmed entry");
    case "self": return L("第一人称", "First person");
    case "review": return L("模型标记", "Flagged by model");
    case "brigade": {
      var n = Math.round(Number(ev && ev.n));
      var s = Math.round(Number(ev && ev.window_sec));
      if (!isFinite(n) || !isFinite(s) || n < 1 || s < 1) return "";
      return LN(n, n + " 个账号，" + s + " 秒内同一句", "Same comment from 1 account in " + s + " seconds",
                "Same comment from " + n + " accounts in " + s + " seconds");
    }
    default: return "";
  }
}

/* 模型意见（中文「模型：…」、英文 “Model: …”）。没有结果（null）返回空串 */
function guardReviewText(rv) {
  switch (rv) {
    case "pending": return L("模型复核中", "Model reviewing…");
    case "agree": return L("模型：同意规则", "Model: agrees with rules");
    case "question": return L("模型：提问", "Model: question");
    case "complaint": return L("模型：客诉", "Model: complaint");
    case "friendly": return L("模型：友好", "Model: friendly");
    case "neutral": return L("模型：未见攻击", "Model: no attack found");
    case "unsure": return L("模型：不确定", "Model: unsure");
    case "skipped": return L("未复核", "Not reviewed");
    default: return "";
  }
}

/* 事件的计数说明。只写数过的数，不写「恶意」「水军」，不写原因 */
function guardCountText(ev) {
  var m = Math.max(0, Math.round(Number(ev && ev.n) || 0));
  var s = Math.max(0, Math.round(Number(ev && ev.window_sec) || 0));
  if (ev && ev.kind === "flood" && s > 0) {
    return LN(m, s + " 秒内 " + m + " 条", "1 comment in " + s + " seconds", m + " comments in " + s + " seconds");
  }
  return LN(m, "共 " + m + " 条", "1 comment", m + " comments");
}

function guardLagSec(state) {
  var t = state && state.trip;
  var sec = state && state.lag_sec != null ? state.lag_sec : (t && typeof t === "object" ? t.sec : null);
  return Math.max(0, Math.round(Number(sec) || 0));
}
function guardWaitMin(state) { return Math.max(1, Math.round(Number(state && state.wait_min) || 0)); }

/* 功能状态。后端只发 status 代码；带数字的几种从 state 里取：lag_sec / trip.sec（识别落后几秒）、http（密钥被拒的
 * HTTP 状态码）、wait_min（Claude 要求等几分钟）。这几个键是模型复核才有的，规则层不发。
 * 现在的 Claude 后端发：rules / claude / paused / no_key / prompt_missing / key_rejected / offline / cooldown /
 * model_missing / invalid；no_review、no_sdk、starting、tripped 是更早的版本和以后可能有的熔断型后端用的，
 * 现在没有谁发，文案留着，万一收到也不会落到默认的一句。
 * 分三个函数：guardStateText 是有行名的地方用的状态词（卡片展开区那一行），guardStateDetail 是那一行的详情，
 * guardStateHead 是没有行名的地方（弹幕格标题行、「留意」页、胶囊的读屏名）用的带名称的短句。 */
function guardStateText(state) {
  var st = state || {};
  switch (st.status) {
    case "env_off":
    case "off": return L("已关闭", "Off");
    case "rules": return L("仅规则", "Rules only");
    case "starting": return L("加载中", "Loading…");
    case "claude": return L("规则 + Claude", "Rules + Claude");
    case "paused": return L("已暂停", "Paused");
    case "tripped": return L("本场已停止", "Stopped this session");
    case "no_key": return L("未配置密钥", "No API key");
    case "prompt_missing":
    case "no_review": return L("不可用", "Unavailable");
    case "no_sdk": return L("组件未安装", "Component not installed");
    case "key_rejected": return L("密钥未被接受", "API key not accepted");
    case "offline": return L("无法连接 Claude", "Can’t connect to Claude");
    case "model_missing": return L("模型不可用", "Model unavailable");
    case "invalid": return L("请求失败", "Request failed");
    case "cooldown": {
      var mins = guardWaitMin(st);
      return L("已暂停，" + mins + " 分钟后重试", "Paused. Retrying in " + mins + " min.");
    }
    default: return st.enabled ? L("仅规则", "Rules only") : L("已关闭", "Off");
  }
}

/* 状态行的详情，一行一项；没有要补充的是空数组。没在复核的几种都要写明此刻只用规则 */
function guardStateDetail(state) {
  var st = state || {};
  var sec = guardLagSec(st);
  switch (st.status) {
    case "env_off": return [L("由环境变量 TLT_COMMENT_GUARD 关闭。", "Turned off by the TLT_COMMENT_GUARD environment variable.")];
    case "starting": return [L("当前仅使用规则。", "Using rules only for now.")];
    case "paused": return [L("语音识别延迟 " + sec + " 秒。当前仅使用规则。",
                             "Speech recognition is " + sec + " sec behind. Using rules only.")];
    case "tripped": return [L("语音识别延迟 " + sec + " 秒。本场仅使用规则。",
                              "Speech recognition fell " + sec + " sec behind. Using rules only for this session.")];
    case "no_key": return [L("需要 Claude 密钥。当前仅使用规则。", "A Claude API key is needed. Using rules only.")];
    case "prompt_missing": return [L("无法读取复核提示词文件。当前仅使用规则。",
                                     "The review prompt file couldn’t be read. Using rules only.")];
    case "no_review": return [L("此版本不含模型复核。当前仅使用规则。",
                                "This version doesn’t include model review. Using rules only.")];
    case "no_sdk": return [L("未安装 Claude 组件。当前仅使用规则。", "The Claude component isn’t installed. Using rules only.")];
    case "key_rejected": {
      var code = Math.round(Number(st.http) || 0);
      return [L("Claude 未接受此密钥（代码 " + code + "）。当前仅使用规则。",
                "Claude didn’t accept this API key (code " + code + "). Using rules only.")];
    }
    case "offline": return [L("当前仅使用规则。", "Using rules only for now.")];
    case "model_missing": return [L("Claude 接口中没有复核使用的模型。当前仅使用规则。",
                                    "The Claude API doesn’t have the review model. Using rules only.")];
    case "invalid": return [L("Claude 未接受复核请求。本场仅使用规则。",
                              "Claude didn’t accept the review requests. Using rules only for this session.")];
    case "cooldown": {
      var mins = guardWaitMin(st);
      return [L("Claude 要求等待。" + mins + " 分钟内仅使用规则。",
                "Claude asked the app to wait. Using rules only for " + mins + " min.")];
    }
    default: return [];
  }
}

/* 卡片展开区的状态行：{ name, tone, value, detail }，不用画时是 null。
 * 常态（仅规则、规则 + Claude、已关闭）卡片上已经写了，不重复；但本场有没复核的条数时哪种状态都要画，
 * 「没复核」不能看着像「没问题」 */
function guardStateRow(state) {
  var st = state || {};
  var plain = st.status === "rules" || st.status === "claude" || st.status === "off";
  var unreviewed = guardUnreviewedText(st);
  if (plain && !unreviewed) return null;
  var parts = plain ? [] : [guardStateText(st)];
  if (unreviewed) parts.push(unreviewed);
  var envOff = st.status === "env_off";      // 关的是整个弹幕留意，不只是模型复核
  return { name: envOff ? L("弹幕留意", "Comment Review") : L("模型复核", "Model review"),
           tone: envOff && !unreviewed ? "" : "warn", value: parts.join(" · "), detail: guardStateDetail(st) };
}

/* 没有行名的地方用的短句：自己带着「弹幕留意」或「复核」，不然接在弹幕格标题行的「已连接 · 」后面会读成弹幕关了、弹幕缺密钥。
 * 原因和此刻只用规则写在 guardStateDetail 里，由调用方放进悬停，「留意」页另有「详情」 */
function guardStateHead(state) {
  var st = state || {};
  switch (st.status) {
    case "env_off":
    case "off": return L("弹幕留意已关闭", "Comment Review off");
    case "rules": return L("仅规则", "Rules only");
    case "claude": return L("规则 + Claude", "Rules + Claude");
    case "starting": return L("复核加载中", "Loading review…");
    case "paused": return L("复核已暂停", "Review paused");
    case "cooldown": {
      var mins = guardWaitMin(st);
      return L("复核已暂停，" + mins + " 分钟后重试", "Review paused. Retrying in " + mins + " min.");
    }
    case "tripped": return L("本场复核已停止", "Review stopped this session");
    case "no_key": return L("复核未配置密钥", "Review has no API key");
    case "key_rejected": return L("复核密钥未被接受", "Review API key not accepted");
    case "prompt_missing":
    case "no_review": return L("复核不可用", "Review unavailable");
    case "no_sdk": return L("复核组件未安装", "Review component not installed");
    case "offline": return L("复核无法连接 Claude", "Review can’t connect to Claude");
    case "model_missing": return L("复核模型不可用", "Review model unavailable");
    case "invalid": return L("复核请求失败", "Review request failed");
    default: return st.enabled ? L("仅规则", "Rules only") : L("弹幕留意已关闭", "Comment Review off");
  }
}

/* 本场有几条没经过模型复核。只在选了 Claude 时说：选「仅规则」的人不需要被提醒没复核 */
function guardUnreviewedText(state) {
  var n = Math.max(0, Math.round(Number(state && state.unreviewed) || 0));
  if (!state || state.backend !== "claude" || n <= 0) return "";
  return L("未复核 " + n + " 条", n + " not reviewed");
}

/* 弹幕栏状态胶囊：{ text, label, title, tone, unreviewed, reenable, reenableOk }。state 还没到（老后端）返回 null。
 * text 是带名称的短句（抽屉里的状态行也用它）；label 才是胶囊上画的那几个字：
 * 仅规则、规则 + Claude 是常态，胶囊上只留名字「弹幕留意」，圆点颜色已经分得出两种（绿＝Claude 在复核，
 * 灰＝仅规则），短句放进按钮的 title。已关闭、被环境变量关闭和所有 warn 照旧写短句，详情在 title 里。
 * tone：on＝Claude 在复核；warn＝选了 Claude 但没在复核（暂停、停用、没密钥……）；idle＝仅规则或已关闭。
 * 「没复核」绝不显示成「没问题」：warn 的几种一直带着说明 */
function guardCapsule(state) {
  if (!state || typeof state !== "object" || !state.status) return null;
  var st = state.status;
  var tone = st === "claude" ? "on" : (st === "rules" || st === "off" || st === "env_off" ? "idle" : "warn");
  var text = guardStateHead(state);
  var short = st === "rules" || st === "claude";
  var action = L("查看弹幕留意", "View Comment Review");
  return { text: text, label: short ? L("弹幕留意", "Comment Review") : text,
           title: (short ? [text] : guardStateDetail(state)).concat(action).join("\n"),
           tone: tone, unreviewed: guardUnreviewedText(state),
           reenable: st === "tripped", reenableOk: state.reenable_ok !== false };
}

/* 卡片上的一句摘要：开关 · 复核方式 · 关注人数。复核方式写实际在起作用的：选了 Claude 但没在复核就写「仅规则」 */
function guardSummaryParts(state, nMarked) {
  var st = state || {};
  var on = !!st.enabled;
  var parts = [on ? L("已开启", "On") : L("已关闭", "Off")];
  if (on) {
    parts.push(st.status === "claude" || st.status === "paused" ? L("规则 + Claude", "Rules + Claude")
                                                               : L("仅规则", "Rules only"));
  }
  var n = Math.max(0, Math.round(Number(nMarked != null ? nMarked : st.n_marked) || 0));
  if (n > 0) parts.push(LN(n, "关注 " + n + " 人", n + " marked", n + " marked"));
  return parts;
}
function guardSummary(state, nMarked) {
  return guardSummaryParts(state, nMarked).join(" · ");
}
/* 首页「弹幕留意」卡片的第二行（设计 T9）：上面那句去掉开关（开关在卡片的灯和状态字上），「仅规则 · 关注 N 人」。
 * 关着时只剩关注人数（没有关注的人就是空串） */
function guardTileDetail(state, nMarked) {
  return guardSummaryParts(state, nMarked).slice(1).join(" · ");
}

/* 卡片展开区底部「规则」那一行的数：规则条数和体检提醒数。state.rules 还没有（没载过词表）写「未加载」 */
function guardRulesText(state) {
  var r = state && state.rules;
  if (!r || typeof r.count !== "number") return L("未加载", "Not loaded");
  var out = L(r.count + " 条", r.count + " active");
  var w = Math.max(0, Math.round(Number(r.warnings) || 0));
  if (w > 0) out += " · " + LN(w, w + " 项提醒", "1 warning", w + " warnings");
  return out;
}
/* 同一行的圆点：绿；有体检提醒黄；还没载过灰 */
function guardRulesTone(state) {
  var r = state && state.rules;
  if (!r || typeof r.count !== "number") return "";
  return Math.round(Number(r.warnings) || 0) > 0 ? "warn" : "on";
}

// ---- 时间 --------------------------------------------------------------------------------------

function guardPad(n) { return (n < 10 ? "0" : "") + n; }

/* 24 小时制 HH:MM:SS，ts 是秒。精确到秒、不用 AM/PM：要拿去和审计记录、终端日志逐秒对照 */
function guardTimeText(ts) {
  var t = Number(ts);
  if (!(t > 0)) return "";
  var d = new Date(t * 1000);
  return guardPad(d.getHours()) + ":" + guardPad(d.getMinutes()) + ":" + guardPad(d.getSeconds());
}

/* 关注名单里「最近发言」：今天写时刻，更早写「N 天前」（名单是跨场次的，只写时刻会让 30 天前的人看着像刚说过话） */
function guardLastSeenText(ts, nowSec) {
  var t = Number(ts);
  if (!(t > 0)) return "";
  var now = new Date((Number(nowSec) > 0 ? Number(nowSec) : Date.now() / 1000) * 1000);
  var then = new Date(t * 1000);
  var a = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  var b = new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime();
  var days = Math.round((a - b) / 86400000);
  if (days <= 0) return guardTimeText(t);
  return LN(days, days + " 天前", "1 day ago", days + " days ago");
}

// ---- 关注名单的匹配：账号一律当字符串 -----------------------------------------------------------------

function guardStr(v) { return typeof v === "string" && v ? v : ""; }

function guardNickKey(nick) { return nick ? "n:" + String(nick).slice(0, GUARD_MAX_NICK) : ""; }

/* 一条弹幕能对上名单的所有键：uid、sec（后端已带 "s:" 前缀）、"h:" + 小写 handle；没有 uid 的人再加
 * "n:" + 昵称（只在本场有效）。与后端 GuardRuntime._observe_one 的 keys 同一个口径 */
function guardKeys(c) {
  var keys = [];
  var uid = guardStr(c && c.uid), sec = guardStr(c && c.sec), handle = guardStr(c && c.handle);
  if (uid) keys.push(uid);
  if (sec) keys.push(sec);
  if (handle) keys.push("h:" + handle.toLowerCase());
  if (!uid && c && c.user) keys.push(guardNickKey(c.user));
  return keys;
}

/* 名单里任一键 -> 主键。marked 是 config.guard_marked（主键 -> 条目，条目有 keys） */
function guardMarkIndex(marked) {
  var index = Object.create(null);
  var names = Object.keys(marked || {});
  for (var i = 0; i < names.length; i++) {
    var primary = names[i], entry = marked[primary];
    index[primary] = primary;
    var keys = entry && Array.isArray(entry.keys) ? entry.keys : [];
    for (var j = 0; j < keys.length; j++) if (typeof keys[j] === "string" && !(keys[j] in index)) index[keys[j]] = primary;
  }
  return index;
}

/* 这个人在不在名单里。index 可选（调用方连续问很多条时自己建一次） */
function guardIsMarked(c, marked, index) {
  var idx = index || guardMarkIndex(marked);
  var keys = guardKeys(c);
  for (var i = 0; i < keys.length; i++) if (keys[i] in idx) return true;
  return false;
}

/* 点「加入关注名单」时发给后端的键：有 uid 用 uid（字符串原样），没有就用昵称键（只在本场有效） */
function guardMarkKey(c) {
  return guardStr(c && c.uid) || guardNickKey(c && c.user) || "";
}

/* 加入 / 移出时随消息带的信息。uid_src 在 comment 消息里没有（只有事件样例带），没有就不带 */
function guardMarkMessage(c, on) {
  return { type: "guard_mark", key: guardMarkKey(c), on: !!on, nick: c && c.user ? String(c.user) : "",
           handle: guardStr(c && c.handle) || null, uid_src: guardStr(c && c.uid_src) || null };
}

// ---- 弹幕栏里一条弹幕的标记 --------------------------------------------------------------------------

/* 一条弹幕要怎么标。c 是 comment 消息（带 uid / sec / handle / guard），state 是 config.guard_state，
 * marked 是 config.guard_marked。返回 { cls, pill, note, evidence, marked, showMark }：
 * - cls：加在 .cmt-item 上的类（guard-alert / guard-amber / guard-weak / guard-marked）；
 * - pill：{ text, title, level }，没有判定就是 null；
 * - note：琥珀理由和模型意见，一行；evidence：模型给的原文片段。
 * events 是事件表（config.guard_events），多账号同句的琥珀理由要用到事件里的账号数和窗口秒数。
 * note 档（弱信号）只在设置里开了「也显示弱信号」时才有标记。 */
function guardCommentView(c, state, marked, index, events) {
  var g = c && c.guard && typeof c.guard === "object" ? c.guard : null;
  var isMarked = guardIsMarked(c, marked, index);
  // 加入 / 移出的按钮只在守卫开着时出现（后端关着的时候 guard_mark 会被拒绝）
  var out = { cls: [], pill: null, note: "", evidence: "", marked: isMarked,
              showMark: !!guardMarkKey(c) && !!(state && state.enabled) };
  if (isMarked) out.cls.push("guard-marked");
  if (!g) return out;
  var lvl = g.lvl;
  if (lvl === "note" && !(state && state.weak)) return out;
  if (lvl !== "alert" && lvl !== "amber" && lvl !== "note") return out;
  var level = lvl === "note" ? "weak" : lvl;
  out.cls.push("guard-" + level);
  var cats = Array.isArray(g.cats) ? g.cats : [];
  var label = guardCatLabel(cats[0]);
  var amber = lvl === "amber"
    ? guardAmberText(g.amb || (g.src === "review" ? "review" : ""), events && g.ev ? events[g.ev] : null) : "";
  var review = guardReviewText(g.rv);
  var title = [g.src === "review" ? L("来源：模型复核", "Source: model review") : L("来源：规则", "Source: rules")];
  var why = Array.isArray(g.why) ? g.why.filter(function (w) { return typeof w === "string" && w; }) : [];
  if (why.length) title.push(L("命中词条：", "Matched entries: ") + why.join(", "));
  if (amber) title.push(amber);
  if (review) title.push(review);
  out.pill = { text: label, title: title.join("\n"), level: level };
  out.note = [amber, review].filter(Boolean).join(" · ");
  out.evidence = typeof g.evidence === "string" ? g.evidence : "";
  return out;
}

function guardEl(doc, tag, cls, text) {
  var el = doc.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
// 重译说明那行小字前面的圆点（字幕、弹幕栏、留意页共用）：tone 是 "warn" 黄 / "fail" 红 / "" 灰，没给就不画
function guardNoteLamp(doc, el, tone) {
  if (tone == null) return;
  var lamp = guardEl(doc, "span", "lamp" + (tone ? " " + tone : ""));
  lamp.setAttribute("aria-hidden", "true");
  el.insertBefore(lamp, el.firstChild);
}
function guardName(el) { el.setAttribute("translate", "no"); return el; }      // 昵称、账号：浏览器翻译不去改
function guardBody(el) { el.classList.add("i18n-data"); return el; }          // 弹幕正文：留给浏览器翻译，英文检查豁免
function guardButton(doc, cls, text, title) {
  var b = guardEl(doc, "button", cls, text);
  b.setAttribute("type", "button");
  if (title) { b.setAttribute("title", title); b.setAttribute("aria-label", title); }
  return b;
}

var GUARD_ITEM_CLASSES = ["guard-alert", "guard-amber", "guard-weak", "guard-marked"];

/* 给 .cmt-item 加（或重画）守卫的标记。可以对同一条重复调用：上一次插进去的节点（记在 item.__guardParts 上）
 * 先撤掉。ctx：{ state, marked, index, events, onMark(c, on) }。
 * 结构：昵称前的 ★、昵称后的类别胶囊、行尾的 ☆ / ★ 按钮；头下面按需要多一行琥珀理由 / 模型意见，再多一行证据。 */
function guardDecorateComment(doc, item, c, ctx) {
  if (!item) return null;
  var parts = item.__guardParts || [];
  for (var i = 0; i < parts.length; i++) if (parts[i].parentNode) parts[i].parentNode.removeChild(parts[i]);
  item.__guardParts = [];
  for (var k = 0; k < GUARD_ITEM_CLASSES.length; k++) item.classList.remove(GUARD_ITEM_CLASSES[k]);
  var view = guardCommentView(c, ctx && ctx.state, ctx && ctx.marked, ctx && ctx.index, ctx && ctx.events);
  for (var j = 0; j < view.cls.length; j++) item.classList.add(view.cls[j]);
  if (c && c.uid_ok && guardStr(c.uid)) item.dataset.uid = c.uid;     // 只在账号键稳定时加（uid 来自 id / sec_uid）
  var head = item.querySelector(".cmt-head");
  if (!head) return view;
  var added = [];
  if (view.marked) {
    var star = guardEl(doc, "span", "guard-part guard-star", "★");
    star.setAttribute("aria-hidden", "true");
    head.insertBefore(star, head.firstChild);
    added.push(star);
  }
  /* 带标签的条目固定两行（设计 12-17 第 1 条）：第一行只有名字和时间（时间贴右、和 ☆ 同一个位置），
   * 第二行是标签，说明用「·」接在同一行后面，放不下折行。标签再短也这样排，所以标签不进 .cmt-head */
  var line = null;
  if (view.pill || view.note) {
    line = guardEl(doc, "div", "guard-part guard-line");
    if (view.pill) {
      var pill = guardEl(doc, "span", "guard-pill " + view.pill.level, view.pill.text);
      pill.setAttribute("title", view.pill.title);
      line.appendChild(pill);
    }
    if (view.note) {
      if (view.pill) line.appendChild(guardEl(doc, "span", "guard-sep", "\u00a0· "));
      line.appendChild(guardEl(doc, "span", "guard-note", view.note));
    }
  }
  if (view.showMark) {
    var label = view.marked ? L("移出关注名单", "Unmark") : L("加入关注名单", "Mark");
    var btn = guardButton(doc, "guard-part guard-mark-btn" + (view.marked ? " on" : ""), view.marked ? "★" : "☆", label);
    btn.setAttribute("aria-pressed", view.marked ? "true" : "false");
    btn.addEventListener("click", function () { if (ctx && ctx.onMark) ctx.onMark(c, !view.marked); });
    head.appendChild(btn);
    added.push(btn);
  }
  var anchor = item.querySelector(".cmt-zh");
  if (line) {
    item.insertBefore(line, anchor);      // 紧跟在头后面（头和译文行之间），证据接在它后面
    added.push(line);
  }
  if (view.evidence) {
    var ev = guardBody(guardEl(doc, "div", "guard-part guard-ev", view.evidence));
    item.insertBefore(ev, anchor);
    added.push(ev);
  }
  item.__guardParts = added;
  return view;
}

// ---- 顶部提示条 --------------------------------------------------------------------------------

/* 事件表（对象或数组）-> 数组，新的在前，去掉形状不对的 */
function guardEventList(events) {
  var arr = [];
  if (Array.isArray(events)) arr = events.slice();
  else if (events && typeof events === "object") {
    var ks = Object.keys(events);
    for (var i = 0; i < ks.length; i++) arr.push(events[ks[i]]);
  }
  return arr.filter(function (ev) { return ev && typeof ev === "object" && ev.id && !ev.dismissed; })
            .sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); });
}

/* 类别名后面的计数：「疑似刷屏 ×2」/ “Possible flooding ×2”。两种语言同一个写法：
 * 数字紧贴名字读不出是计数；用括号会撞类别名自带的括号（“Possible redirect (link) (1)”）。n 是事件数 */
function guardCatCount(label, n) {
  return label + " \u00d7" + Math.max(0, Math.round(Number(n) || 0));
}

/* 顶部条右侧那个控件的字：一直是「查看」，不跟着换。展开没展开靠箭头转向（style.css）和
 * #guard-bar-main 的 aria-expanded */
function guardBarViewText() {
  return L("查看", "View");
}

/* 顶部条那一行。events 是事件表，seenTs 是「已看」的时刻（秒），opts.markedTs 是关注的人本场发言的时刻们。
 * 未读 = 晚于 seenTs 的事件。红条、琥珀、关注的人发言分开计，为 0 的不写；类别按严重程度排，
 * 超过 3 类写「另 n 类」。show 为假（三项全 0）时整条不显示。
 * **红条、琥珀和各类别都按事件计**（用户 2026-10-13 决定）：一次冲场算 1 件，不数事件里的弹幕条数
 * （ev.n 只用在抽屉那一行的说明里，见 guardCountText）；关注的人发言数的是发言本身，按条计。
 * 类别后面的计数写成「名字 ×n」（guardCatCount），关注的人发言写「n 条」：数字不紧贴名字。
 * 返回 { red, amber, marked, cats, more, latestTs, parts, full, text, show }：red / amber 是事件数，
 * parts 是各段文字，full 是用 " · " 连起来的整行（放悬停）；text 是条上画的短句：最重的一类 · 几件需要留意。
 * 最重的一类只在红条里挑（cats 把琥珀也算进去，直接取第一个会把「不确定」的威胁写成需要留意的）；没有红条就只写第一段。 */
function guardBarSummary(events, seenTs, opts) {
  var seen = Number(seenTs) || 0;
  var red = 0, amber = 0, latest = 0, tally = Object.create(null), redCats = Object.create(null);
  guardEventList(events).forEach(function (ev) {
    var ts = Number(ev.ts) || 0;
    if (ts <= seen || (ev.lvl !== "alert" && ev.lvl !== "amber")) return;
    if (ev.lvl === "alert") red++; else amber++;
    if (ts > latest) latest = ts;
    var cat = ev.cat || "other";
    tally[cat] = (tally[cat] || 0) + 1;
    if (ev.lvl === "alert") redCats[cat] = true;
  });
  var spoke = 0, markedTs = opts && Array.isArray(opts.markedTs) ? opts.markedTs : [];
  for (var i = 0; i < markedTs.length; i++) if (Number(markedTs[i]) > seen) spoke++;
  var order = GUARD_CAT_ORDER.slice();
  Object.keys(tally).forEach(function (cat) { if (order.indexOf(cat) < 0) order.push(cat); });
  var cats = order.filter(function (cat) { return tally[cat]; }).map(function (cat) {
    return { code: cat, label: guardCatLabel(cat), n: tally[cat] };
  });
  var shown = cats.slice(0, GUARD_BAR_CATS), more = cats.length - shown.length;
  var parts = [];
  if (red) parts.push(LN(red, red + " 件需要留意", "1 item to review", red + " items to review"));
  if (amber) parts.push(LN(amber, amber + " 件不确定", amber + " unclear", amber + " unclear"));
  if (spoke) parts.push(LN(spoke, "关注名单发言 " + spoke + " 条", spoke + " from marked viewers", spoke + " from marked viewers"));
  var show = parts.length > 0;
  // 认不出的类别名字就叫「需要留意」，写在件数前面是同一句话说两遍，只写件数
  var top = GUARD_CAT_ORDER.filter(function (cat) { return redCats[cat]; })[0];
  var text = (top ? guardCatLabel(top) + " · " : "") + (parts[0] || "");
  if (show && shown.length) {
    var names = shown.map(function (c) { return guardCatCount(c.label, c.n); });
    if (more > 0) names.push(L("另 " + more + " 类", more + " more"));
    parts.push(names.join(L("、", ", ")));
  }
  var latestText = latest ? guardTimeText(latest) : "";
  if (show && latestText) parts.push(L("最新 " + latestText, "Latest " + latestText));
  return { red: red, amber: amber, marked: spoke, cats: cats, more: more, latestTs: latest, parts: parts,
           full: parts.join(" · "), text: text, show: show };
}

// ---- 抽屉：最近 ----------------------------------------------------------------------------

/* 事件 -> 抽屉里一行的数据（不碰 DOM）。translation：弹幕栏里这条已有的译文（没有传空串） */
function guardEventRow(ev, marked, index, translation) {
  var sample = ev.sample && typeof ev.sample === "object" ? ev.sample : {};
  var brigade = ev.kind === "brigade";
  var who = { uid: sample.uid, handle: sample.handle, user: sample.user };
  var accounts = Array.isArray(ev.accounts) ? ev.accounts : [];
  var notes = [];
  var amber = ev.lvl === "amber" ? guardAmberText(ev.amb, ev) : "";
  if (amber) notes.push(amber);
  if (!brigade && !(ev.lvl === "amber" && ev.amb === "brigade") && (Number(ev.n) || 0) > 1) notes.push(guardCountText(ev));
  var review = guardReviewText(ev.rv);
  if (review) notes.push(review);
  return {
    id: String(ev.id), level: ev.lvl === "alert" ? "alert" : "amber", kind: ev.kind || "comment",
    catText: guardCatLabel(ev.cat), timeText: guardTimeText(ev.ts), user: sample.user ? String(sample.user) : "",
    text: sample.text ? String(sample.text) : "", translation: translation || "", note: notes.join(" · "),
    cid: sample.cid ? String(sample.cid) : "",
    accounts: accounts.slice(0, GUARD_ACCOUNTS_MAX).map(function (a) { return a && a.user ? String(a.user) : ""; }),
    moreAccounts: Math.max(0, accounts.length - GUARD_ACCOUNTS_MAX),
    who: who, markKey: brigade ? "" : guardMarkKey(who), marked: brigade ? false : guardIsMarked(who, marked, index)
  };
}

/* 画抽屉的「最近」页签。ctx：{ marked, index, translationOf(cid), redoOf(cid), onLocate(ev), onRedo(cid),
 * onMark(who, on), onDismiss(ev), details }。details 是全窗口那一份详情层（web/detail.js，多账号那一行用）。redoOf 返回「重译」按钮的样子（{ text, title, disabled, note }），没有可重译的返回 null。
 * 最多 GUARD_EVENTS_MAX 条，新的在上；多账号同句的事件折叠成一行，展开后列出前 20 个账号和样例句 */
function guardRenderEvents(doc, box, events, ctx) {
  while (box.firstChild) box.removeChild(box.firstChild);
  var list = guardEventList(events).slice(0, GUARD_EVENTS_MAX);
  // 已经不在列表里的事件：忘掉它展开着
  if (ctx && ctx.details) ctx.details.forget("guard:acc:", list.map(function (ev) { return "guard:acc:" + ev.id; }));
  if (!list.length) {
    box.appendChild(guardEl(doc, "div", "guard-empty", L("暂无需要留意的弹幕", "No comments to review")));
    return 0;
  }
  var index = ctx && ctx.index ? ctx.index : guardMarkIndex(ctx && ctx.marked);
  list.forEach(function (ev) {
    var tr = ctx && ctx.translationOf ? ctx.translationOf(ev.sample && ev.sample.cid) : "";
    var row = guardEventRow(ev, ctx && ctx.marked, index, tr);
    var el = guardEl(doc, "div", "guard-ev-row " + row.level);
    el.setAttribute("data-ev", row.id);
    var top = guardEl(doc, "div", "gev-top");
    /* 同弹幕栏：第一行只有名字和时间（时间贴右），第二行是标签 · 说明 */
    if (row.user) top.appendChild(guardName(guardEl(doc, "span", "gev-user", row.user)));
    top.appendChild(guardEl(doc, "span", "gev-time", row.timeText));
    el.appendChild(top);
    var gline = guardEl(doc, "div", "gev-line");
    gline.appendChild(guardEl(doc, "span", "guard-pill " + row.level, row.catText));
    if (row.note) {
      gline.appendChild(guardEl(doc, "span", "guard-sep", "\u00a0· "));
      gline.appendChild(guardEl(doc, "span", "gev-note", row.note));
    }
    el.appendChild(gline);
    if (row.text) el.appendChild(guardBody(guardEl(doc, "div", "gev-text", row.text)));
    if (row.translation && row.translation !== row.text) {
      el.appendChild(guardBody(guardEl(doc, "div", "gev-zh", row.translation)));
    }
    var redo = row.cid && ctx && ctx.redoOf ? ctx.redoOf(row.cid) : null;
    if (redo && redo.note) {
      var said = guardEl(doc, "div", "gev-redo-note", redo.note);
      guardNoteLamp(doc, said, redo.noteTone);
      if (redo.noteTitle) {       // 原因和去哪改在悬停里，键盘和读屏拿不到：补一份只给读屏的
        said.title = redo.noteTitle;
        said.appendChild(guardEl(doc, "span", "sr-only", L("：", ": ") + redo.noteTitle));
      }
      said.setAttribute("role", "status");
      el.appendChild(said);
    }
    if (row.kind === "brigade" && row.accounts.length) {
      var det = guardEl(doc, "div", "gev-accounts");
      var ul = guardEl(doc, "ul", "gev-account-list");
      row.accounts.forEach(function (name) { if (name) ul.appendChild(guardName(guardEl(doc, "li", "", name))); });
      if (row.moreAccounts) {
        ul.appendChild(guardEl(doc, "li", "gev-more", L("另 " + row.moreAccounts + " 个", row.moreAccounts + " more")));
      }
      det.appendChild(ctx.details.attach({ key: "guard:acc:" + row.id, word: L("查看账号", "View accounts"),
        name: row.catText + " " + row.timeText, body: ul }));
      det.appendChild(ul);
      el.appendChild(det);
    }
    var actions = guardEl(doc, "div", "gev-actions");
    if (row.cid) {
      var locate = guardButton(doc, "btn small", L("定位", "Show in Comments"));
      locate.addEventListener("click", function () { if (ctx && ctx.onLocate) ctx.onLocate(ev); });
      actions.appendChild(locate);
    }
    if (row.markKey) {
      var mark = guardButton(doc, "btn small gev-mark", row.marked ? L("移出名单", "Unmark") : L("加入名单", "Mark"),
                             row.marked ? L("移出关注名单", "Unmark") : L("加入关注名单", "Mark"));
      // 读屏名以看得见的字开头（语音控制才喊得动），后面带上是谁；悬停仍写全称
      var whom = row.user || (row.who && row.who.handle) || "";
      var seen = row.marked ? L("移出名单", "Unmark") : L("加入名单", "Mark");
      mark.setAttribute("aria-label", !whom ? seen : (row.marked ? L("移出名单：", "Unmark ") : L("加入名单：", "Mark ")) + whom);
      mark.addEventListener("click", function () { if (ctx && ctx.onMark) ctx.onMark(ev.sample || {}, !row.marked); });
      actions.appendChild(mark);
    }
    var dismiss = guardButton(doc, "btn small gev-dismiss", L("忽略", "Dismiss"));
    dismiss.addEventListener("click", function () { if (ctx && ctx.onDismiss) ctx.onDismiss(ev); });
    actions.appendChild(dismiss);
    // 「重译」放最后：它是后出现的（译文回来以后才有），字也会变（重译中… / 重译失败），放前面会把
    // 「加入名单」「忽略」挤得挪位置，点歪。说明只放 title，可见的字就是按钮的名字
    if (redo) {
      var rb = guardButton(doc, "btn small gev-redo", redo.text);
      if (redo.title) rb.setAttribute("title", redo.title);
      rb.disabled = !!redo.disabled;
      rb.addEventListener("click", function () { if (ctx && ctx.onRedo) ctx.onRedo(row.cid); });
      actions.appendChild(rb);
    }
    el.appendChild(actions);
    box.appendChild(el);
  });
  return list.length;
}

// ---- 关注名单（抽屉的第二个页签和卡片展开区共用） ----------------------------------------------------------

/* 名单 -> 行数据，最近发言的在前 */
function guardMarkedRows(marked, nowSec) {
  var out = [];
  Object.keys(marked || {}).forEach(function (primary) {
    var e = marked[primary];
    if (!e || typeof e !== "object") return;
    var keys = Array.isArray(e.keys) ? e.keys : [];
    var onlyHandle = keys.length > 0 && keys.every(function (k) { return typeof k === "string" && k.indexOf("h:") === 0; });
    var how = e.by === "auto"
      ? L("自动加入", "Added automatically") + (e.cat ? " · " + guardCatLabel(e.cat) : "")
      : L("手动加入", "Added by you");
    var keyNote = e.session ? L("仅本场有效", "This session only")
      : (onlyHandle ? L("仅按 @账号匹配", "Matched by @handle only") : "");
    var seen = guardLastSeenText(e.last_seen, nowSec);
    out.push({ key: primary, nick: e.nick ? String(e.nick) : "", handle: e.handle ? String(e.handle) : "",
               auto: e.by === "auto", how: how, keyNote: keyNote, lastSeen: Number(e.last_seen) || 0,
               lastText: seen ? L("最近发言 " + seen, "Last comment " + seen) : "" });
  });
  return out.sort(function (a, b) { return b.lastSeen - a.lastSeen; });
}

/* 画名单。ctx：{ now, onUnmark(key) }。一行：昵称、@handle、怎么加入的、最近发言、备注、「移出」 */
function guardRenderMarked(doc, box, marked, ctx) {
  while (box.firstChild) box.removeChild(box.firstChild);
  var rows = guardMarkedRows(marked, ctx && ctx.now);
  if (!rows.length) {
    box.appendChild(guardEl(doc, "div", "guard-empty", L("暂无关注的观众", "No marked viewers")));
    return 0;
  }
  rows.forEach(function (row) {
    var el = guardEl(doc, "div", "guard-mk-row");
    el.setAttribute("data-key", row.key);
    var main = guardEl(doc, "div", "gmk-main");
    var shown = row.nick || row.handle || row.key;
    main.appendChild(guardName(guardEl(doc, "span", "gmk-nick", shown)));
    if (row.handle) main.appendChild(guardName(guardEl(doc, "span", "gmk-handle", "@" + row.handle)));
    el.appendChild(main);
    el.appendChild(guardEl(doc, "div", "gmk-meta", [row.how, row.lastText].filter(Boolean).join(" · ")));
    if (row.keyNote) el.appendChild(guardEl(doc, "div", "gmk-note", row.keyNote));
    var un = guardButton(doc, "btn small gmk-un", L("移出名单", "Unmark"));
    un.setAttribute("aria-label", L("移出名单：", "Unmark ") + shown);
    un.addEventListener("click", function () { if (ctx && ctx.onUnmark) ctx.onUnmark(row.key); });
    el.appendChild(un);
    box.appendChild(el);
  });
  return rows.length;
}

/* 卡片展开区里的名单标题：「关注名单 · @主播」。主播名是数据，单独包一层 translate="no" */
function guardFillHeading(doc, el, streamer) {
  while (el.firstChild) el.removeChild(el.firstChild);
  el.appendChild(doc.createTextNode(L("关注名单", "Marked Viewers")));
  if (streamer) {
    el.appendChild(doc.createTextNode(" · "));
    el.appendChild(guardName(guardEl(doc, "span", "", "@" + streamer)));
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    GUARD_CAT_ORDER, GUARD_BAR_CATS, GUARD_EVENTS_MAX, GUARD_ACCOUNTS_MAX,
    guardCatLabel, guardAmberText, guardReviewText, guardCountText, guardStateText, guardStateDetail, guardStateRow,
    guardStateHead, guardUnreviewedText,
    guardCapsule, guardSummary, guardTileDetail, guardRulesText, guardRulesTone, guardTimeText, guardLastSeenText,
    guardKeys, guardMarkIndex, guardIsMarked, guardMarkKey, guardMarkMessage, guardCommentView,
    guardDecorateComment, guardEventList, guardCatCount, guardBarViewText, guardBarSummary, guardEventRow, guardRenderEvents,
    guardMarkedRows, guardRenderMarked, guardFillHeading,
  };
}
