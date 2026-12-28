// i18n: done
/* 「记录与系统」里「每场回顾」那一行的前端（web/recap.js）：摘要小字、场次下拉、整页回顾的文案和渲染。
 * 后端（app/pipeline_recap.py、app/session_recap.py）只发数字、代码、时间和截到 30 字的商品名：
 * config.recap_summary（一行摘要，hello 带、每场收尾后再推）和 type:"recap"（点开才有的整页：最近 30 场的列表加选中那一场的概况）。
 * 句子全在这里按数字拼，中英成对写（术语见 `tests/i18n_terms.tsv`：每场回顾）。
 *
 * 分两层，都不碰 app.js 里的状态（照 web/flash.js、web/guard.js 的分法）：
 *   1. 纯函数（日期、时长、各行的字、页脚几句）：node 测试直接 require（tests/recap.test.mjs、recap.en.test.mjs）；
 *   2. 渲染函数：第一个参数是 document，只用 createElement / appendChild / removeChild / setAttribute / textContent，
 *      node 测试里的假 DOM 也能跑。数据一律 textContent，不用 innerHTML。商品名是数据，标 translate="no"。
 *
 * 几条不变量：
 * - **主行只写名称和数，口径在详情层**：声音接收的比例、售出的件数是估的，「估算」写在那一行的详情里；中断、字幕、报警的条数是数出来的；
 * - **翻译用量是下限**：只记拿到回应的请求，这句和各模型的分项都在「翻译用量」的详情里；不显示钱；
 * - **没有的不写**：这一场没有闪购记录，整页不出现闪购的字；
 * - **只写看到的，不猜原因**：中断只写次数，不解释为什么断（CLAUDE.md 第八条）；
 * - **不弹窗、不响**：这一行不提醒任何事。 */

"use strict";

// 浏览器里 L/LN/UI_LANG 是 i18n.js 定义的全局函数；node 测试里从 i18n.js 取
if (typeof L === "undefined") { var I18N_ = require("./i18n.js"); var L = I18N_.L, LN = I18N_.LN, UI_LANG = I18N_.UI_LANG; }
// 同样，createDetails、statusLine 在浏览器里是 detail.js 定义的
if (typeof createDetails === "undefined") { var DETAIL_ = require("./detail.js"); var createDetails = DETAIL_.createDetails, statusLine = DETAIL_.statusLine; }

// 月份名，[中文, 英文]；两种语言都从这张表取（同 flash.js FLASH_MONTHS 的做法）
var RECAP_MONTHS = [
  ["1 月", "Jan"], ["2 月", "Feb"], ["3 月", "Mar"], ["4 月", "Apr"], ["5 月", "May"], ["6 月", "Jun"],   // i18n: data（中英成对的月份名，只经 recapWhen 上界面）
  ["7 月", "Jul"], ["8 月", "Aug"], ["9 月", "Sep"], ["10 月", "Oct"], ["11 月", "Nov"], ["12 月", "Dec"]   // i18n: data（同上）
];

function recapPad2(n) { return (n < 10 ? "0" : "") + n; }

/* "2026-11-25T20:14:03" → "11 月 25 日 20:14" / "Nov 25, 20:14"。不是当年的前面加年。认不出返回 null。
 * nowMs 必须传进来（这里不取系统时间）：缺失时不加年。 */
function recapWhen(iso, nowMs) {
  var m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/.exec(typeof iso === "string" ? iso : "");
  if (!m) return null;
  var y = Number(m[1]), mo = Number(m[2]) - 1, d = Number(m[3]);
  if (mo < 0 || mo > 11) return null;
  var clock = m[4] + ":" + m[5];
  var withYear = typeof nowMs === "number" && isFinite(nowMs) && new Date(nowMs).getFullYear() !== y;
  if (!withYear) {
    return L(RECAP_MONTHS[mo][0] + " " + d + " 日 " + clock, RECAP_MONTHS[mo][1] + " " + d + ", " + clock);
  }
  return L(y + " 年 " + RECAP_MONTHS[mo][0] + " " + d + " 日 " + clock,
           RECAP_MONTHS[mo][1] + " " + d + ", " + y + " " + clock);
}

/* 秒 → "2 小时 5 分钟" / "2 hr 5 min"、"35 分钟" / "35 min"、"不到 1 分钟" / "Under 1 min"。不是数返回 null。 */
function recapDuration(sec) {
  if (typeof sec !== "number" || !isFinite(sec) || sec < 0) return null;
  var minutes = Math.floor(sec / 60);
  if (minutes < 1) return L("不到 1 分钟", "Under 1 min");
  var h = Math.floor(minutes / 60), mi = minutes % 60;
  if (h < 1) return L(mi + " 分钟", mi + " min");
  return mi === 0 ? L(h + " 小时", h + " hr") : L(h + " 小时 " + mi + " 分钟", h + " hr " + mi + " min");
}

function recapCount(n) { return typeof n === "number" && isFinite(n) && n >= 0 ? Math.floor(n) : null; }

/* 中断、意外退出的次数：「2 次」 / "2"。英文只写数，凑不成一对 L()，所以直接看界面语言；
 * 登记在 tests/i18n_rules.py 的 JS_ZH_UNIT_ONLY。 */
function recapBreaksText(n) {
  n = recapCount(n);
  if (n === null) return null;
  return UI_LANG === "en" ? String(n) : n + " 次";   // i18n: data（中文的量词，正式例外，见上）
}

/* 条数：四位起加千位逗号，两种语言一样。不是数返回 null。 */
function recapNum(n) {
  n = recapCount(n);
  return n === null ? null : recapUsageNum(n, ",");
}

/* 声音接收的比例：「96%」。是估的，口径写在那一行的详情里。pct 不是数返回 null。 */
function recapHeardText(heard) {
  var p = heard && typeof heard === "object" ? heard.pct : null;
  if (typeof p !== "number" || !isFinite(p)) return null;
  return Math.max(0, Math.min(100, Math.round(p))) + "%";
}

/* 「记录与系统」里「每场回顾」那一行右边的小字（config.recap_summary）：最近一场的开始时间。没有（还没有场次、读不出）→「无」；
 * 有场次、时间认不出就空着。 */
function recapSummary(info, nowMs) {
  if (!info || typeof info !== "object") return L("无", "None");
  return recapWhen(info.started_at, nowMs) || "";
}

/* 下拉里的一项：「11 月 25 日 20:14 · 2 小时 5 分钟」；场没收尾的在后面加「 · 不完整」。 */
function recapOptionText(row, nowMs) {
  if (!row || typeof row !== "object") return "";
  var when = recapWhen(row.started_at, nowMs) || L("时间未知", "Time unknown");
  var dur = recapDuration(row.duration_sec);
  var text = dur ? when + " · " + dur : when;
  if (row.complete === false) text += L(" · 不完整", " · Incomplete");
  return text;
}

/* 闪购那一行：「售出 12 件 · 续开 3 次」 / "12 sold · 3 renewals"。件数是估的，口径在详情里（recapFlashHow）。 */
function recapSoldText(n) {
  n = recapNum(n);
  return n === null ? null : L("售出 " + n + " 件", n + " sold");
}
function recapRenewText(n) {
  n = recapCount(n);
  return n === null ? null : LN(n, "续开 " + n + " 次", "1 renewal", n + " renewals");
}
function recapJoin(parts) {
  var kept = [];
  for (var i = 0; i < parts.length; i++) if (parts[i]) kept.push(parts[i]);
  return kept.join(" · ");
}

/* 一轮：「第 3 轮 · 4 件」，中途才看到的后面加「 · 部分」（什么意思写在 recapFlashHow 里）。 */
function recapRoundText(r) {
  var k = r && typeof r.round === "number" ? r.round : null;
  var n = recapNum(r && r.sold) || "0";
  var text = (k === null ? L("未知轮次", "Unknown round") : L("第 " + k + " 轮", "Round " + k)) + " · " + L(n + " 件", n + " sold");
  if (r && r.mid === true) text += L(" · 部分", " · Partial");
  return text;
}

/* 表格下面直接显示的小字：只有记录不完整的场次有一句。app.js 的 summaryIncompleteNote 靠两次结果求差拿这一句。 */
function recapNotes(recap) {
  var notes = [];
  if (recap && recap.complete === false) {
    notes.push(L("记录不完整，数据截至最后一次保存", "Incomplete record. Data ends at the last save."));
  }
  return notes;
}

/* 「闪购」一行详情末尾的口径。「部分」那句只在真有这样的轮时写。不解释为什么会断流（第八条）。 */
function recapFlashHow(flash) {
  var lines = [
    L("售出件数根据库存变化估算，每 3 秒读取一次。库存增加计为补货。",
      "Units sold are estimated from stock changes, read every 3 sec. Increases count as restocks."),
    L("续开次数取自闪购助手。", "Renewals are as reported by Flash Sale Helper.")
  ];
  var mid = ((flash && flash.products) || []).some(function (p) {
    return (p.rounds || []).some(function (r) { return r.mid === true; });
  });
  if (mid) lines.push(L("「部分」表示仅统计已读取的时段。", "Partial means only the part that was read is counted."));
  return lines;
}

/* 一场被崩溃切成几份、已经按一场算（后端 recap.crash = {n 接缝数, gap_sec 缺口秒数}）：「中断」下面多一行「意外退出」。
 * 缺口计入了声音接收的占比（分母），所以占比比没崩时低，这句放详情；缺口秒数是 0（读不出崩前的时刻）时没有详情。没有 crash 返回 null。 */
function recapCrashRow(crash) {
  var n = crash && typeof crash === "object" ? recapCount(crash.n) : null;
  if (!n) return null;
  var sec = recapCount(crash.gap_sec);
  return { id: "crash", tone: "warn", k: L("意外退出", "Unexpected quits"), v: recapBreaksText(n),
           more: sec ? [L("约 " + sec + " 秒未接收声音，「声音接收」比例已相应降低。",
                          "About " + sec + " sec of audio wasn’t received, which lowers the Audio received percentage.")] : [] };
}

/* 翻译用量（后端 recap.api_usage；只有这一场自己正常收尾、用过 Claude 才有，见 docs/session-recap.md §8）。
 * 主行只写合计（recapUsageText），详情里四类按固定顺序各一行：Haiku、Sonnet、其他模型、模型复核（弹幕复核单列，不混进 Haiku）。
 * 一类「有用量」= in、out 两个数都在（后端逐字段丢不合格的值，可能只剩一个）；只有一个也算没报上来，那一行写「未返回 token 数」，
 * 合计里只算它的次数。所有类都没有用量 → 合计只写次数。数都是下限（只记拿到回应的请求），这句在详情末尾。不显示钱。 */
var RECAP_USAGE_KINDS = ["claude_haiku", "claude_sonnet", "claude_other", "claude_review"];

function recapUsageName(kind) {
  if (kind === "claude_haiku") return "Claude Haiku";
  if (kind === "claude_sonnet") return "Claude Sonnet";
  if (kind === "claude_other") return L("其他 Claude 模型", "Other Claude models");
  return L("Claude 模型复核", "Claude model review");
}

/* token 数。unit 是 "万"（中文臂）：1 万以下写整数（千位加逗号），1 万起写「X.Y 万」，四舍五入到一位小数（12,960 → 1.3 万），.0 去掉；
 * unit 是 ","（英文臂）：千位加逗号（tests/i18n_rules.py 的 R16）。两臂都调它、只差第二个参数：tools/i18n_pairs.py 的 R2
 * 要求一对 L/LN 两臂引用的名字相同，一臂调一个函数会红。 */
function recapUsageNum(n, unit) {
  if (unit === "," || n < 10000) return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return Math.round(n / 1000) / 10 + " " + unit;
}

/* 有记录的几类，按固定顺序：[{name, n 次数, tin, tout, has}]。一类都没有是空数组。 */
function recapUsageFound(u) {
  var found = [];
  if (!u || typeof u !== "object") return found;
  for (var i = 0; i < RECAP_USAGE_KINDS.length; i++) {
    var b = u[RECAP_USAGE_KINDS[i]];
    var calls = b && typeof b === "object" ? recapCount(b.calls) : null;
    if (!calls) continue;
    var tin = recapCount(b.in), tout = recapCount(b.out);
    found.push({ name: recapUsageName(RECAP_USAGE_KINDS[i]), n: calls, tin: tin, tout: tout,
                 has: tin !== null && tout !== null });
  }
  return found;
}

/* 主行的合计：「437 次 · 10.3 万 token」 / "437 requests · 102,999 tokens"。一类都没有返回 null（这一行不画）。 */
function recapUsageText(u) {
  var found = recapUsageFound(u), calls = 0, tokens = 0, any = false;
  if (!found.length) return null;
  found.forEach(function (s) {
    calls += s.n;
    if (s.has) { any = true; tokens += s.tin + s.tout; }
  });
  var n = recapUsageNum(calls, ",");
  var text = LN(calls, n + " 次", "1 request", n + " requests");
  if (!any) return text;
  return text + " · " + LN(tokens, recapUsageNum(tokens, "万") + " token", "1 token", recapUsageNum(tokens, ",") + " tokens");
}

/* 详情：每一类一行，末尾两句口径。一类都没有是空数组。 */
function recapUsageLines(u) {
  var lines = recapUsageFound(u).map(function (s) {
    var n = recapUsageNum(s.n, ",");
    if (!s.has) {
      return LN(s.n, s.name + "：" + n + " 次，未返回 token 数",
                s.name + ": 1 request, token count unavailable", s.name + ": " + n + " requests, token count unavailable");
    }
    return LN(s.n, s.name + "：" + n + " 次，输入 " + recapUsageNum(s.tin, "万") + "，输出 " + recapUsageNum(s.tout, "万") + " token",
              s.name + ": 1 request, " + recapUsageNum(s.tin, ",") + " tokens in, " + recapUsageNum(s.tout, ",") + " out",
              s.name + ": " + n + " requests, " + recapUsageNum(s.tin, ",") + " tokens in, " + recapUsageNum(s.tout, ",") + " out");
  });
  if (!lines.length) return lines;
  return lines.concat([
    L("仅统计已收到回复的请求，实际用量可能更高。", "Counts only requests that received a reply. Actual usage may be higher."),
    L("费用以 Claude Console 账单为准。", "See the Claude Console for billing.")
  ]);
}

/* 概况各行：[{id, k 名称, v 数值, more 详情的几行, tone}]，v 为 null 的行不画。id 是详情层的键（recap:id），有详情的行才用得上。 */
function recapRows(recap, nowMs) {
  if (!recap || typeof recap !== "object") return [];
  var flash = recap.flash || {};
  var rows = [
    { id: "started", k: L("开始时间", "Started"), v: recapWhen(recap.started_at, nowMs) },
    { id: "length", k: L("时长", "Length"), v: recapDuration(recap.duration_sec) },
    { id: "heard", k: L("声音接收", "Audio received"), v: recapHeardText(recap.heard),
      more: [L("已接收的声音占直播时长的比例，为估算值。", "Share of the stream’s audio that was received. Estimated.")] },
    { id: "breaks", k: L("中断", "Interruptions"), v: recapBreaksText(recap.breaks) },
    recapCrashRow(recap.crash),
    { id: "captions", k: L("字幕", "Captions"), v: recapNum(recap.captions) },
    { id: "alerts", k: L("违禁词报警", "Banned-term alerts"), v: recapNum(recap.alerts) },
    { id: "comments", k: L("弹幕", "Comments"), v: recapNum(recap.comments) }
  ].filter(function (row) { return row; });
  var usage = recapUsageText(recap.api_usage);
  if (usage) rows.push({ id: "usage", k: L("翻译用量", "Translation usage"), v: usage, more: recapUsageLines(recap.api_usage) });
  if (flash.has_rounds) {
    rows.push({ id: "flash", k: L("闪购", "Flash Sale"), v: recapJoin([recapSoldText(flash.sold), recapRenewText(flash.renewals)]),
                more: recapFlashHow(flash) });
  }
  return rows;
}

function recapEl(doc, tag, cls, text) {
  var el = doc.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined && text !== null) el.textContent = text;
  return el;
}
function recapClear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

/* 场次下拉：list 是后端给的最近 30 场（新的在前）。selectedId 选中的那一场（null = 第一项）。 */
function renderRecapSelect(doc, select, list, selectedId, nowMs) {
  recapClear(select);
  for (var i = 0; i < list.length; i++) {
    var opt = doc.createElement("option");
    opt.setAttribute("value", list[i].id);
    opt.textContent = recapOptionText(list[i], nowMs);
    if (selectedId && list[i].id === selectedId) opt.setAttribute("selected", "selected");
    select.appendChild(opt);
  }
}

/* 「闪购」一行的详情：每个商品一行合计，下面直接列它的每一轮。商品名是数据，标 translate="no"。 */
function recapProducts(doc, body, products) {
  products.forEach(function (item) {
    var head = recapEl(doc, "p", "recap-product");
    var name = recapEl(doc, "span", "recap-product-name", item.title || L("未命名商品", "Unnamed product"));
    name.setAttribute("translate", "no");
    head.appendChild(name);
    head.appendChild(recapEl(doc, "span", "recap-product-sum", recapJoin([recapSoldText(item.sold), recapRenewText(item.renewals)])));
    body.appendChild(head);
    (item.rounds || []).forEach(function (r) { body.appendChild(recapEl(doc, "p", "recap-round", recapRoundText(r))); });
  });
}

/* 整页：概况各行（有口径、分项的行尾有箭头，点开是详情层，见 detail.js），记录不完整时下面多一句。list 为空是一场都没有，
 * recap 为 null 是这一场读不出，都只写一句。details 是整页共用的那一份 createDetails（重画、换场次不丢展开状态），不给就自己建一份。
 * 详情块标 aria-live="off"：#recap-view 是活动区域，不标的话点开一次读屏会把整段念一遍。 */
function renderRecap(doc, box, recap, list, nowMs, details) {
  recapClear(box);
  if (!list || !list.length) {
    box.appendChild(statusLine(doc, { tone: "", name: L("暂无场次", "No sessions") }));
    return;
  }
  if (!recap) {
    box.appendChild(statusLine(doc, { tone: "fail", name: L("无法读取记录", "Couldn’t read this record") }));
    return;
  }
  var shared = details || createDetails(doc);
  recapRows(recap, nowMs).forEach(function (row) {
    if (row.v === null || row.v === "") return;
    var body = null, more = null;
    if (row.more && row.more.length) {
      body = recapEl(doc, "div", "recap-more");
      body.setAttribute("aria-live", "off");
      if (row.id === "flash") recapProducts(doc, body, recap.flash.products || []);
      row.more.forEach(function (t) { body.appendChild(recapEl(doc, "p", "recap-how", t)); });
      more = shared.attach({ key: "recap:" + row.id, name: row.k, body: body });
    }
    box.appendChild(statusLine(doc, { cls: row.tone ? "recap-row" : "recap-row recap-plain", tone: row.tone || "", name: row.k,
                                      sr: row.tone ? L("（提醒）", " (warning)") : null, value: row.v, more: more, body: body }));
  });
  recapNotes(recap).forEach(function (t) { box.appendChild(statusLine(doc, { cls: "recap-foot", tone: "warn", name: t })); });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    RECAP_MONTHS, recapWhen, recapDuration, recapBreaksText, recapHeardText, recapSummary, recapOptionText,
    recapSoldText, recapRenewText, recapJoin, recapRoundText, recapNotes, recapFlashHow, recapRows, recapCrashRow,
    recapUsageText, recapUsageLines, recapUsageNum,
    renderRecapSelect, renderRecap,
  };
}
