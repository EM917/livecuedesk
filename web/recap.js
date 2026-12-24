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
 * - **估的数都带「约」**：听到的比例、卖出的件数。断了几次、字幕条数、提醒条数是数出来的，不带；
 * - **翻译用量写「至少」「约」**：只记拿到回应的请求，是下限；不显示钱；
 * - **只写看到的，不猜原因**：断了几次只写次数，页脚不解释为什么断（CLAUDE.md 第八条）；
 * - **不弹窗、不响、不变色**：这一行不提醒任何事。 */

"use strict";

// 浏览器里 L/LN 是 i18n.js 定义的全局函数；node 测试里从 i18n.js 取
if (typeof L === "undefined") { var I18N_ = require("./i18n.js"); var L = I18N_.L, LN = I18N_.LN; }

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

/* 秒 → "2 小时 5 分" / "2 hr 5 min"、"35 分" / "35 min"、"不到 1 分" / "Under 1 min"。不是数返回 null。 */
function recapDuration(sec) {
  if (typeof sec !== "number" || !isFinite(sec) || sec < 0) return null;
  var minutes = Math.floor(sec / 60);
  if (minutes < 1) return L("不到 1 分", "Under 1 min");
  var h = Math.floor(minutes / 60), mi = minutes % 60;
  if (h < 1) return L(mi + " 分", mi + " min");
  return mi === 0 ? L(h + " 小时", h + " hr") : L(h + " 小时 " + mi + " 分", h + " hr " + mi + " min");
}

function recapCount(n) { return typeof n === "number" && isFinite(n) && n >= 0 ? Math.floor(n) : null; }

/* 断了几次：「2 次」 / "2 times"。 */
function recapBreaksText(n) {
  n = recapCount(n);
  if (n === null) return null;
  return LN(n, n + " 次", "1 time", n + " times");
}

/* 听到约百分之几：「约 96%」 / "About 96%"。pct 不是数返回 null。 */
function recapHeardText(heard) {
  var p = heard && typeof heard === "object" ? heard.pct : null;
  if (typeof p !== "number" || !isFinite(p)) return null;
  p = Math.max(0, Math.min(100, Math.round(p)));
  return L("约 " + p + "%", "About " + p + "%");
}

/* 「记录与系统」里「每场回顾」那一行右边的小字（config.recap_summary）。没有（还没有场次、读不出）→「还没有」。
 * 两样都有：「最近一场：听到 96%，断了 2 次」；缺一样只写另一样；两样都算不出只写「最近一场」不带数。 */
function recapSummary(info) {
  if (!info || typeof info !== "object") return L("还没有", "None yet");
  var p = typeof info.heard_pct === "number" && isFinite(info.heard_pct)
    ? Math.max(0, Math.min(100, Math.round(info.heard_pct))) : null;
  var n = recapCount(info.breaks);
  if (p !== null && n !== null) {
    return LN(n, "最近一场：听到 " + p + "%，断了 " + n + " 次",
              "Latest: heard " + p + "%, 1 interruption", "Latest: heard " + p + "%, " + n + " interruptions");
  }
  if (p !== null) return L("最近一场：听到 " + p + "%", "Latest: heard " + p + "%");
  if (n !== null) {
    return LN(n, "最近一场：断了 " + n + " 次", "Latest: 1 interruption", "Latest: " + n + " interruptions");
  }
  return L("最近一场", "Latest session");
}

/* 下拉里的一项：「11 月 25 日 20:14 · 2 小时 5 分」；场没收尾的在后面加「（记录不全）」。 */
function recapOptionText(row, nowMs) {
  if (!row || typeof row !== "object") return "";
  var when = recapWhen(row.started_at, nowMs) || L("时间不明", "Time unknown");
  var dur = recapDuration(row.duration_sec);
  var text = dur ? when + " · " + dur : when;
  if (row.complete === false) text += L("（记录不全）", " (incomplete)");
  return text;
}

/* 闪购那一行：「约卖 12 件，续开 3 次」 / "About 12 sold, Renewed 3 times"。 */
function recapSoldText(n) {
  n = recapCount(n);
  return n === null ? null : L("约卖 " + n + " 件", "About " + n + " sold");
}
function recapRenewText(n) {
  n = recapCount(n);
  return n === null ? null : LN(n, "续开 " + n + " 次", "Renewed once", "Renewed " + n + " times");
}
function recapJoin(parts) {
  var kept = [];
  for (var i = 0; i < parts.length; i++) if (parts[i]) kept.push(parts[i]);
  return kept.join(L("，", ", "));
}

/* 一轮：「第 3 轮：约卖 4 件」，中途才看到的后面加「（中途才看到）」。 */
function recapRoundText(r) {
  var k = r && typeof r.round === "number" ? r.round : null;
  var head = k === null ? L("这一轮", "This round") : L("第 " + k + " 轮", "Round " + k);
  var text = head + L("：", ": ") + (recapSoldText(r && r.sold) || L("约卖 0 件", "About 0 sold"));
  if (r && r.mid === true) text += L("（中途才看到）", " (joined midway)");
  return text;
}

/* 页脚直接显示的小字：只有记录不全的场次有一句。app.js 的 summaryIncompleteNote 靠两次结果求差拿这一句。 */
function recapNotes(recap) {
  var notes = [];
  if (recap && recap.complete === false) {
    notes.push(L("这场记录不全，数字只算到最后一次保存。",
                 "This session’s record is incomplete, so the numbers only go up to the last save."));
  }
  return notes;
}

/* 收起的「这些数怎么算的」里的几行：闪购那几句只在这一场有闪购记录时有（中途看到那句还要真有这样的轮），
 * 翻译用量那句只在画了「翻译用量」这一行时有。一行都没有就不画入口。不解释为什么会断流（第八条）。 */
function recapHowCounted(recap) {
  var lines = [];
  var flash = (recap && recap.flash) || {};
  if (flash.has_rounds) {
    lines.push(L("每 3 秒看一次闪购，中间的变化看不到，所以件数前面写「约」。",
                 "Flash Sale is checked every 3 sec. Changes in between aren’t seen, so sold counts say “About”."));
    lines.push(L("库存变少算卖出，变多算补货。续开次数照闪购报的数。",
                 "A drop in stock counts as sold. A rise counts as restocked, not sold. Renewals are as reported by Flash Sale."));
    var mid = (flash.products || []).some(function (p) {
      return (p.rounds || []).some(function (r) { return r.mid === true; });
    });
    if (mid) {
      lines.push(L("中途才看到的那一轮，只算看到的部分。", "For a round joined midway, only the part that was seen is counted."));
    }
  }
  if (recap && recapUsageText(recap.api_usage) !== null) {
    lines.push(L("翻译用量只算收到回复的请求，实际可能更多。这里不显示费用，花了多少看 Claude Console 的账单。",
                 "Translation usage counts only requests that got a reply, so actual use may be higher. Cost isn’t shown here. Check billing in the Claude Console."));
  }
  return lines;
}

/* 一场被崩溃切成几份、已经按一场算（后端 recap.crash = {n 接缝数, gap_sec 缺口秒数}）：多写一行大白话。
 * 缺口计入了「听到」的占比（分母），所以占比比没崩时低；缺口秒数是 0（读不出崩前的时刻）时只说崩过几次。没有 crash 返回 null。 */
function recapCrashText(crash) {
  var n = crash && typeof crash === "object" ? recapCount(crash.n) : null;
  if (!n) return null;
  var sec = recapCount(crash.gap_sec);
  if (!sec) {
    return LN(n, "中途意外退出过 " + n + " 次。",
              "The app quit unexpectedly once.",
              "The app quit unexpectedly " + n + " times.");
  }
  return LN(n, "中途意外退出过 " + n + " 次，约 " + sec + " 秒没听到，已经从「声音听到」里扣掉。",
            "The app quit unexpectedly once. About " + sec + " sec weren’t heard, which lowers the Heard percentage.",
            "The app quit unexpectedly " + n + " times. About " + sec + " sec weren’t heard, which lowers the Heard percentage.");
}

/* 翻译用量（后端 recap.api_usage；只有这一场自己正常收尾、用过 Claude 才有，见 docs/session-recap.md §8）。
 * 四类按固定顺序各一段，段与段之间用「 · 」：Haiku、Sonnet、其它模型、模型复核（弹幕复核单列，不混进 Haiku）。
 * 一类「有用量」= in、out 两个数都在（后端逐字段丢不合格的值，可能只剩一个）；只有一个也算没报上来。
 * 所有类都没有用量 → 整段只写「Claude：没拿到用量」，不写次数；部分没有 → 那一类写「至少 N 次，没拿到用量」。
 * 数都是下限（只记拿到回应的请求），所以写「至少」，一个「至少」管住次数和两个 token 数。不显示钱。一段都没有返回 null（这一行不画）。 */
var RECAP_USAGE_KINDS = ["claude_haiku", "claude_sonnet", "claude_other", "claude_review"];

function recapUsageName(kind) {
  if (kind === "claude_haiku") return "Claude Haiku";
  if (kind === "claude_sonnet") return "Claude Sonnet";
  if (kind === "claude_other") return L("Claude 其它模型", "Claude (other model)");
  return L("Claude 模型复核", "Claude model review");
}

/* token 数。unit 是 "万"（中文臂）：1 万以下写整数，1 万起写「X.Y 万」，四舍五入到一位小数（12,960 → 1.3 万），.0 去掉；
 * unit 是 ","（英文臂）：千位加逗号（tests/i18n_rules.py 的 R16）。两臂都调它、只差第二个参数：tools/i18n_pairs.py 的 R2
 * 要求一对 L/LN 两臂引用的名字相同，一臂调一个函数会红。 */
function recapUsageNum(n, unit) {
  if (unit === ",") return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (n < 10000) return String(n);
  return Math.round(n / 1000) / 10 + " " + unit;
}

function recapUsageText(u) {
  if (!u || typeof u !== "object") return null;
  var found = [];
  for (var i = 0; i < RECAP_USAGE_KINDS.length; i++) {
    var b = u[RECAP_USAGE_KINDS[i]];
    var calls = b && typeof b === "object" ? recapCount(b.calls) : null;
    if (!calls) continue;
    var tin = recapCount(b.in), tout = recapCount(b.out);
    found.push({ name: recapUsageName(RECAP_USAGE_KINDS[i]), n: calls, tin: tin, tout: tout,
                 has: tin !== null && tout !== null });
  }
  if (!found.length) return null;
  var any = false;
  for (var j = 0; j < found.length; j++) if (found[j].has) any = true;
  if (!any) return L("Claude：没拿到用量", "Claude: usage unavailable");
  var segs = [];
  for (var k = 0; k < found.length; k++) {
    var s = found[k];
    if (!s.has) {
      segs.push(LN(s.n, s.name + " 至少 " + s.n + " 次，没拿到用量",
                   s.name + ": at least 1 call, usage unavailable",
                   s.name + ": at least " + s.n + " calls, usage unavailable"));
      continue;
    }
    segs.push(LN(s.n, s.name + " 至少 " + s.n + " 次、输入 " + recapUsageNum(s.tin, "万") + "、输出 " +
                        recapUsageNum(s.tout, "万") + " token",
                 s.name + ": at least 1 call, " + recapUsageNum(s.tin, ",") + " tokens in and " +
                        recapUsageNum(s.tout, ",") + " out",
                 s.name + ": at least " + s.n + " calls, " + recapUsageNum(s.tin, ",") + " tokens in and " +
                        recapUsageNum(s.tout, ",") + " out"));
  }
  return segs.join(" · ");
}

/* 概况各行：[{k, v}]，v 为 null 的行不画。 */
function recapRows(recap, nowMs) {
  if (!recap || typeof recap !== "object") return [];
  var flash = recap.flash || {};
  var rows = [
    { k: L("开始时间", "Started"), v: recapWhen(recap.started_at, nowMs) },
    { k: L("时长", "Length"), v: recapDuration(recap.duration_sec) },
    { k: L("声音听到", "Heard"), v: recapHeardText(recap.heard) },
    { k: L("断了几次", "Interruptions"), v: recapBreaksText(recap.breaks) },
    { k: L("字幕", "Captions"), v: recapCount(recap.captions) === null ? null : String(recapCount(recap.captions)) },
    { k: L("违禁词报警", "Banned-term alerts"), v: recapCount(recap.alerts) === null ? null : String(recapCount(recap.alerts)) },
    { k: L("弹幕", "Comments"), v: recapCount(recap.comments) === null ? null : String(recapCount(recap.comments)) }
  ];
  var usage = recapUsageText(recap.api_usage);
  if (usage) rows.push({ k: L("翻译用量", "Translation usage"), v: usage });
  if (flash.has_rounds) {
    rows.push({ k: L("闪购", "Flash Sale"), v: recapJoin([recapSoldText(flash.sold), recapRenewText(flash.renewals)]) });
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

/* 整页：概况各行、闪购按商品按轮、页脚（记录不全那句和收起的「这些数怎么算的」）。recap 为 null（没有场次、读不出）时只写一句。list 为空是「还没有可以回顾的场次」。 */
function renderRecap(doc, box, recap, list, nowMs) {
  recapClear(box);
  if (!list || !list.length) {
    box.appendChild(recapEl(doc, "p", "set-note", L("还没有可以回顾的场次。", "No sessions to review yet.")));
    return;
  }
  if (!recap) {
    box.appendChild(recapEl(doc, "p", "set-note", L("读不出这一场的记录。", "Couldn’t read this session’s record.")));
    return;
  }
  var grid = recapEl(doc, "dl", "recap-grid");
  var rows = recapRows(recap, nowMs);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].v === null || rows[i].v === "") continue;
    grid.appendChild(recapEl(doc, "dt", "recap-k", rows[i].k));
    grid.appendChild(recapEl(doc, "dd", "recap-v", rows[i].v));
  }
  box.appendChild(grid);
  var crashText = recapCrashText(recap.crash);
  if (crashText) box.appendChild(recapEl(doc, "p", "set-note", crashText));
  var flash = recap.flash || {};
  if (!flash.has_rounds) {
    box.appendChild(recapEl(doc, "p", "set-note", L("这一场没有闪购记录。", "No Flash Sale data in this session.")));
  } else {
    var products = flash.products || [];
    var wrap = recapEl(doc, "div", "recap-flash");
    for (var p = 0; p < products.length; p++) {
      var item = products[p];
      var det = recapEl(doc, "details", "recap-product");
      var sum = recapEl(doc, "summary", "recap-product-head");
      var name = recapEl(doc, "span", "recap-product-name", item.title || L("未命名商品", "Unnamed product"));
      name.setAttribute("translate", "no");
      sum.appendChild(name);
      sum.appendChild(recapEl(doc, "span", "recap-product-sum",
                              recapJoin([recapSoldText(item.sold), recapRenewText(item.renewals)])));
      det.appendChild(sum);
      var rounds = item.rounds || [];
      for (var r = 0; r < rounds.length; r++) det.appendChild(recapEl(doc, "p", "recap-round", recapRoundText(rounds[r])));
      wrap.appendChild(det);
    }
    box.appendChild(wrap);
  }
  var notes = recapNotes(recap);
  for (var n = 0; n < notes.length; n++) box.appendChild(recapEl(doc, "p", "set-note recap-foot", notes[n]));
  var how = recapHowCounted(recap);
  if (how.length) {
    var more = recapEl(doc, "details", "recap-how");
    more.appendChild(recapEl(doc, "summary", "recap-how-head", L("这些数怎么算的", "How these are counted")));
    for (var h = 0; h < how.length; h++) more.appendChild(recapEl(doc, "p", "set-note", how[h]));
    box.appendChild(more);
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    RECAP_MONTHS, recapWhen, recapDuration, recapBreaksText, recapHeardText, recapSummary, recapOptionText,
    recapSoldText, recapRenewText, recapJoin, recapRoundText, recapNotes, recapHowCounted, recapRows, recapCrashText,
    recapUsageText, recapUsageNum,
    renderRecapSelect, renderRecap,
  };
}
