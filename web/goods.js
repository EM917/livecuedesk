// i18n: done
/* 「每场回顾」里「商品清单」那一块的前端（web/goods.js）：点按钮之前的说明、按钮的字、各种状态和没成功的句子、清单怎么画。
 * 后端（app/pipeline_goods.py、app/goods_list.py）只发代码、数字和从记录里抄出来的话（type:"goods"），句子全在这里，
 * 中英成对写（术语见 `tests/i18n_terms.tsv`：商品清单）。
 *
 * 分两层，都不碰 app.js 里的状态（照 web/recap.js 的分法）：
 *   1. 纯函数（时间、说明、状态、清单上下那几句）：node 测试直接 require（tests/goods.test.mjs、goods.en.test.mjs）；
 *   2. 渲染函数：第一个参数是 document，只用 createElement / appendChild / removeChild / setAttribute / textContent。
 *
 * 几条不变量：
 * - **点之前就写明发什么、发给谁、要钱**：整理是真的外发，只从按钮的点击里发（app.js）；认不出的状态按钮一律不可点；
 * - **商品名、价格、原话、译文都是数据**：一律 textContent，不用 innerHTML。商品名和价格标 translate="no"；原话和译文只带
 *   class "i18n-data"，留给浏览器的「翻译此页」（用户决定 6，tests/translate-no.test.mjs）；
 * - **原话放在整句字幕里显示**：引用的那一段正常颜色，前后浅色。译文是整句的，这样两行对得上，人也看得到上下文；
 * - **价格标「听到的」**：每一条都带原话和时间；价格是不是这个商品的，请人对照；
 * - **只写看到的和能做的，不猜原因**（CLAUDE.md 第八条）：接口返回错误时写「代码 N」和下一步（看权限、看账单、过一会儿再点、
 *   把代码反馈给开发者）；400 带着接口自己的说明时，照抄在「技术细节：」后面，不解释；
 * - **时间直接从字符串里取**：记录里就是本地钟点，不做时区换算；
 * - **不弹窗、不响、不变红**：没成功也只是一行小字。 */

"use strict";

// 浏览器里 L/LN 是 i18n.js 定义的全局函数；node 测试里从 i18n.js 取
if (typeof L === "undefined") { var I18N_ = require("./i18n.js"); var L = I18N_.L, LN = I18N_.LN; }

/* 不是数、负数返回 null。 */
function goodsCount(n) { return typeof n === "number" && isFinite(n) && n >= 0 ? Math.floor(n) : null; }

/* 1843 → "1,843"，两种语言一样。 */
function goodsNum(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }

/* "2026-12-20T20:31:07" → "20:31:07"；认不出返回 null。 */
function goodsClock(iso) {
  var m = /^\d{4}-\d\d-\d\d[T ](\d\d:\d\d:\d\d)/.exec(typeof iso === "string" ? iso : "");
  return m ? m[1] : null;
}
/* 同上，只到分："20:31"。 */
function goodsClockShort(iso) {
  var m = /^\d{4}-\d\d-\d\d[T ](\d\d:\d\d)/.exec(typeof iso === "string" ? iso : "");
  return m ? m[1] : null;
}

/* 「商品清单」下面那句说明：发给谁、要钱。一直露着，和 index.html #goods-sends 的初值是同一句（tests/goods.test.mjs 钉着）。 */
function goodsSendsText() {
  return L("生成时将字幕原文发送至 Anthropic，按用量计费", "Creating it sends original captions to Anthropic, billed by usage");
}

/* 那句说明的详情：发什么、哪个模型、什么不发。没有句数时第一行不带数。again 是这一场已经有一份清单：多一行，重新生成要重新花钱。
 * 不写「新的会换掉旧的」：新的一份整理得比旧的少时，程序留旧的（app/pipeline_goods.py _keep_goods）。 */
function goodsSendsLines(lines, again) {
  var n = goodsCount(lines);
  var out = [
    !n ? L("发送：本场字幕原文", "Sent: this session’s original captions")
       : LN(n, "发送：本场字幕原文（" + goodsNum(n) + " 句）", "Sent: this session’s original captions (1 line)",
            "Sent: this session’s original captions (" + goodsNum(n) + " lines)"),
    L("模型：Claude Sonnet 5.5", "Model: Claude Sonnet 5.5"),
    L("不发送：弹幕、主播账号、直播间链接", "Not sent: comments, streamer account, live link")
  ];
  if (again) out.push(L("重新生成会再次发送并计费", "Creating it again sends and bills for the captions again"));
  return out;
}

/* 上次没成功、再点一次有用的那几种：按钮写「重试」。看权限、看账单、4xx、没存下来的不算（再点多半一样，或已经做好了）。 */
function goodsCanRetry(msg) {
  if (!msg || msg.state !== "failed") return false;
  var code = msg.error && typeof msg.error === "object" ? msg.error.code : null;
  if (code === "forbidden" || code === "no_credit" || code === "save") return false;
  if (code !== "http") return true;                    // 认不出的也算
  var status = goodsCount(msg.error.http);
  return !status || status >= 500;
}

/* 按钮上的字。msg 是这一场最近一次的 goods 回包（还没有是 null），unsent 是断开时点了、没发出去。能不能点只看 goodsButtonOff。 */
function goodsButtonText(msg, unsent) {
  if (unsent || goodsCanRetry(msg)) return L("重试", "Retry");
  return msg && msg.list ? L("重新生成", "Create Again") : L("生成", "Create");
}
/* 同一颗按钮的读屏名，写全是哪样东西。 */
function goodsButtonLabel(msg, unsent) {
  if (unsent || goodsCanRetry(msg)) return L("重试生成商品清单", "Retry Creating Product List");
  return msg && msg.list ? L("重新生成商品清单", "Create Product List Again") : L("生成商品清单", "Create Product List");
}

/* 按钮该不该置灰：只有这三种能点，别的（含以后新加、这里认不出的）都不能——点下去是要花钱的。 */
function goodsButtonOff(state) { return state !== "idle" && state !== "failed" && state !== "no_key"; }

/* 这一场没有东西可整理（没有字幕、读不出记录）：按钮和它上面那句说明都藏起来，只留状态那一句。 */
function goodsNothingToMake(state) { return state === "empty" || state === "missing"; }

/* 刚刚整理好了一份新的，状态行要写一句「整理好了」。before 是这一场的上一条回包，asked 是点了整理、还没等到回包，msg 是这一条。
 * 看 made_at：程序重启丢了任务、或新的一份不如旧的全时，回来的是以前那份（working 的回包里也带着它），不能说整理好了。
 * 只成了一部分的也不写：清单上面已经写着没整理全。打开一场早就整理好的，前面没有「正在整理」，也不写。 */
function goodsJustMade(before, asked, msg) {
  var list = msg && msg.state === "idle" ? msg.list : null;
  if (!list || typeof list !== "object") return false;
  if (!asked && !(before && before.state === "working")) return false;
  if (before && before.list && before.list.made_at === list.made_at) return false;
  var done = list.parts ? goodsCount(list.parts.done) : null, total = list.parts ? goodsCount(list.parts.total) : null;
  return done !== null && done === total;
}

/* 正在整理。几段是同时发的，所以写「好了几段」，不写「第几段」。还不知道分几段时不带数。 */
function goodsProgressText(progress) {
  var total = progress && typeof progress === "object" ? goodsCount(progress.total) : null;
  var done = progress && typeof progress === "object" ? goodsCount(progress.done) : null;
  if (!total || done === null) return L("正在整理…", "Making the list…");
  return LN(total, "正在整理，" + total + " 段好了 " + done + " 段…",
            "Making the list: " + done + " of 1 part done…", "Making the list: " + done + " of " + total + " parts done…");
}

/* 没成功的一句。status 是回应里的 HTTP 状态码，没有（没拿到回应、后端没给）是 null。 */
function goodsErrorText(error) {
  var code = error && typeof error === "object" ? error.code : null;
  var status = error && typeof error === "object" ? goodsCount(error.http) : null;
  switch (code) {
    case "key_rejected":
      if (!status) {
        return L("Anthropic 没接受这把 API 密钥。在「字幕 > 翻译引擎」里选 Claude 重填并保存，再回来点。",
                 "Anthropic didn’t accept the API key. Choose Claude in Captions > Translation Engine, enter the key again and save, then come back.");
      }
      return L("Anthropic 没接受这把 API 密钥（代码 " + status + "）。在「字幕 > 翻译引擎」里选 Claude 重填并保存，再回来点。",
               "Anthropic didn’t accept the API key (code " + status + "). Choose Claude in Captions > Translation Engine, enter the key again and save, then come back.");
    case "workspace":
      return L("Anthropic 说这把 Claude 密钥没绑工作区。在「字幕 > 翻译引擎」里选 Claude，填上工作区 ID 并保存，再回来点。",
               "Anthropic says this Claude API key isn’t tied to a workspace. Choose Claude in Captions > Translation Engine, enter the workspace ID and save, then come back.");
    case "forbidden":
      return L("Anthropic 返回了错误（代码 " + (status || 403) + "）。在 Claude Console 看看这把密钥的权限，再回来点。",
               "Anthropic returned an error (code " + (status || 403) + "). Check this key’s permissions in the Claude Console, then try again.");
    case "no_credit":
      return L("Anthropic 返回了错误（代码 " + (status || 402) + "）。在 Claude Console 看看账单和余额，再回来点。",
               "Anthropic returned an error (code " + (status || 402) + "). Check billing and your balance in the Claude Console, then try again.");
    case "rate_limited":
      return L("Anthropic 返回了错误（代码 " + (status || 429) + "），过一会儿再点。",
               "Anthropic returned an error (code " + (status || 429) + "). Try again in a while.");
    case "http":
      if (!status) {
        return L("Anthropic 返回了错误，过一会儿再点。", "Anthropic returned an error. Try again in a while.");
      }
      if (typeof error.said === "string" && error.said) {
        return L("Anthropic 返回了错误（代码 " + status + "）。技术细节：" + error.said,
                 "Anthropic returned an error (code " + status + "). Details: " + error.said);
      }
      if (status >= 500) {
        return L("Anthropic 返回了错误（代码 " + status + "），过一会儿再点。",
                 "Anthropic returned an error (code " + status + "). Try again in a while.");
      }
      return L("Anthropic 返回了错误（代码 " + status + "）。把这个代码反馈给开发者。",        // 404、413 这类，等一会儿通常不会好
               "Anthropic returned an error (code " + status + "). Report this code to the developer.");
    case "timeout":
      return L("等了很久，Anthropic 没有回应。可以再点一次，会重新计费。",
               "Anthropic didn’t respond in time. You can try again. It will be billed again.");
    case "offline":
      // 没连上、对方收下了请求又断开，都归这一种（app/goods_list.py ask）：后一种可能已经计费
      return L("没连上 Anthropic，或者中途断了。看看网络，再点一次，可能会重新计费。",
               "Couldn’t connect to Anthropic, or the connection dropped. Check your network, then try again. It may be billed again.");
    case "refusal":
      return L("Claude 不肯整理这场的字幕。可以再点一次，会重新计费。",
               "Claude declined to process this session’s captions. You can try again. It will be billed again.");
    case "too_long":
      return L("Claude 的回答太长，没写完。可以再点一次，会重新计费。",
               "Claude’s answer was too long and ended early. You can try again. It will be billed again.");
    case "invalid":
      return L("Claude 的回答用不了。可以再点一次，会重新计费。",
               "Claude’s answer couldn’t be used. You can try again. It will be billed again.");
    case "save":
      return L("整理好了，但没存下来，关掉程序就没了。要留着就把下面的复制出来。",
               "The list is ready but wasn’t saved, so it’s gone once you quit the app. To keep it, copy it from below.");
    default:                                    // 这一支可能还没发出去，不写计费
      return L("这次没整理成。可以再点一次。", "The list wasn’t made this time. You can try again.");
  }
}

/* 有没有清单、每一段是不是都成了："none" / "part" / "all"。 */
function goodsMade(list) {
  if (!list || typeof list !== "object") return "none";
  var done = list.parts ? goodsCount(list.parts.done) : null, total = list.parts ? goodsCount(list.parts.total) : null;
  return done !== null && total !== null && done < total ? "part" : "all";
}

/* 「商品清单」那一行的圆点（tone 见 detail.js statusLine）。只管 idle：没有清单灰、做全绿、只成了一部分黄；别的状态先是灰。 */
function goodsTone(msg) {
  if (!msg || msg.state !== "idle") return "";
  return { none: "", part: "warn", all: "on" }[goodsMade(msg.list)];
}

/* 「商品清单」那一行的状态。平时（idle）写有没有清单、做全没有；整块隐藏的演示模式是空串；刚整理好（justMade，见 goodsJustMade）写一句。 */
function goodsStatusText(msg, justMade) {
  switch (msg && msg.state) {
    case "idle":
      if (justMade) return L("整理好了。", "The list is ready.");
      switch (goodsMade(msg.list)) {
        case "none": return L("未生成", "Not created");
        case "part": return L("部分生成", "Partly created");
        default: return L("已生成", "Created");
      }
    case "demo":
      return "";
    case "working": return goodsProgressText(msg.progress);
    case "failed": return goodsErrorText(msg.error);
    case "no_key":
      return L("要先有 Anthropic 的 API 密钥。在「字幕 > 翻译引擎」里选 Claude 填好并保存，再回来点。保存后字幕翻译也会换成 Claude，可以再换回来。",
               "You need an Anthropic API key first. Choose Claude in Captions > Translation Engine, enter the key and save, then come back. Saving also switches caption translation to Claude. You can switch it back.");
    case "live": return L("正在直播，下播后才能整理。", "A stream is on. You can make the list after it ends.");
    case "empty": return L("这场没有字幕，整理不了。", "This session has no captions, so there’s nothing to list.");
    case "missing": return L("读不出这场的记录。", "Couldn’t read this session’s record.");
    default: return L("现在不能整理。", "The list can’t be made right now.");
  }
}

/* 清单上面几句：怎么配对的（固定，有商品才写）、什么时候整理的、只整理出一部分、只整理到哪一刻。
 * when 是 app.js 用 recapWhen 写好的日期（这里不取系统时间）。 */
function goodsHeadNotes(list, when) {
  var notes = [];
  if (!list || typeof list !== "object") return notes;
  if (Array.isArray(list.items) && list.items.length) {
    notes.push(L("哪个价对哪个商品是 Claude 判断的，用之前对一下原话。",
                 "Claude matched the prices to the products. Check them against the quotes before you use them."));
  }
  if (when) notes.push(L("整理时间：" + when, "Made: " + when));
  var done = list.parts ? goodsCount(list.parts.done) : null, total = list.parts ? goodsCount(list.parts.total) : null;
  if (done !== null && total !== null && done < total) {
    notes.push(L("没整理全：" + total + " 段里只成了 " + done + " 段。",
                 "This list is incomplete: " + done + " of " + total + " parts were done."));
  }
  var until = goodsClockShort(list.until);
  if (until) {
    notes.push(L("这场太长，只整理到 " + until + "。", "This session is long, so the list only goes up to " + until + "."));
  }
  return notes;
}

/* 清单下面几句：没列出来的商品、没通过核对的（原话对不上、数不完整、不是价钱）。0 不写。 */
function goodsFootNotes(list) {
  var notes = [];
  if (!list || typeof list !== "object") return notes;
  var more = goodsCount(list.more), dropped = goodsCount(list.dropped);
  if (more) {
    notes.push(LN(more, "还有 " + goodsNum(more) + " 个商品没列出来。",
                  "1 more product isn’t listed.", goodsNum(more) + " more products aren’t listed."));
  }
  if (dropped) {
    notes.push(LN(dropped, "有 " + goodsNum(dropped) + " 处没核对上，没列出来。",
                  "1 entry couldn’t be verified and isn’t shown.",
                  goodsNum(dropped) + " entries couldn’t be verified and aren’t shown."));
  }
  return notes;
}

/* 一个商品里没列出来的条数（价格、优惠、说法合在一起数）。0 返回 null。 */
function goodsItemMoreText(n) {
  n = goodsCount(n);
  if (!n) return null;
  return LN(n, "还有 " + goodsNum(n) + " 条没列出来。", "1 more entry isn’t listed.", goodsNum(n) + " more entries aren’t listed.");
}

function goodsEl(doc, tag, cls, text) {
  var el = doc.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined && text !== null) el.textContent = text;
  return el;
}
/* 商品名和价格：只当文字，不许浏览器翻译改掉。 */
function goodsData(doc, tag, cls, text) {
  var el = goodsEl(doc, tag, cls, text);
  el.setAttribute("translate", "no");
  return el;
}
/* 原话和译文：只当文字，浏览器的「翻译此页」可以翻。 */
function goodsWords(doc, tag, cls, text) { return goodsEl(doc, tag, cls ? cls + " i18n-data" : "i18n-data", text); }
function goodsClear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
function goodsList(v) { return Array.isArray(v) ? v : []; }

/* 一行的尾巴：「 · 20:31:07」。时间认不出就不画。空格写在字里，复制出来不会连成一串。 */
function goodsTime(doc, line, at) {
  var clock = goodsClock(at);
  if (clock) line.appendChild(goodsEl(doc, "span", "goods-time", " · " + clock));
}

/* 原话在它那一整句字幕里的样子：引用的那一段前后各接上没引用的字。同一句里有两处一样的字时看 pos（后端给的位置）；
 * 位置对不上就找第一处，整句里找不到（不该有）就只写原话。 */
function goodsQuote(doc, entry) {
  var p = goodsEl(doc, "p", "goods-quote");
  var line = typeof entry.line === "string" ? entry.line : "", at = goodsCount(entry.pos);
  if (at === null || line.substr(at, entry.quote.length) !== entry.quote) at = line.indexOf(entry.quote);
  if (at > 0) p.appendChild(goodsWords(doc, "span", "goods-rest", line.slice(0, at)));
  p.appendChild(goodsWords(doc, "span", "goods-hit", entry.quote));
  if (at >= 0 && at + entry.quote.length < line.length) {
    p.appendChild(goodsWords(doc, "span", "goods-rest", line.slice(at + entry.quote.length)));
  }
  return p;
}

/* 原话，下面一行小字是这一整句字幕当时的译文（没有就不画）。两样都没有返回 null。 */
function goodsSaid(doc, entry) {
  if (!entry.quote && !entry.zh) return null;
  var said = goodsEl(doc, "blockquote", "goods-said");
  if (entry.quote) said.appendChild(goodsQuote(doc, entry));
  if (entry.zh) said.appendChild(goodsWords(doc, "p", "goods-zh", entry.zh));
  return said;
}

/* 一条价格、优惠或说法：名目（价格另写数）、时间、原话。 */
function goodsFact(doc, label, entry, price) {
  var fact = goodsEl(doc, "div", "goods-fact");
  var line = goodsEl(doc, "p", "goods-line");
  line.appendChild(goodsEl(doc, "span", "goods-label", price ? label + " " : label));
  if (price) line.appendChild(goodsData(doc, "span", "goods-price", price));
  goodsTime(doc, line, entry.at);
  fact.appendChild(line);
  var said = goodsSaid(doc, entry);
  if (said) fact.appendChild(said);
  return fact;
}

/* 一个商品：名字、时间和原话，然后价格、优惠、主播的说法，最后是没列出来的条数。 */
function goodsItem(doc, item) {
  var box = goodsEl(doc, "div", "goods-item");
  var line = goodsEl(doc, "p", "goods-line");
  line.appendChild(item.name ? goodsData(doc, "span", "goods-name", item.name)
                             : goodsEl(doc, "span", "goods-name", L("未命名商品", "Unnamed product")));
  goodsTime(doc, line, item.at);
  box.appendChild(line);
  var said = goodsSaid(doc, item);
  if (said) box.appendChild(said);
  goodsList(item.prices).forEach(function (p) {
    if (p && p.price) box.appendChild(goodsFact(doc, L("听到的价格", "Price heard"), p, p.price));
  });
  goodsList(item.offers).forEach(function (o) { if (o) box.appendChild(goodsFact(doc, L("优惠", "Offer"), o)); });
  goodsList(item.claims).forEach(function (c) { if (c) box.appendChild(goodsFact(doc, L("主播的说法", "Streamer’s claim"), c)); });
  var more = goodsItemMoreText(item.more);
  if (more) box.appendChild(goodsEl(doc, "p", "set-note goods-more", more));
  return box;
}

/* 整张清单。list 是 null（还没整理过、换了场次）时清空。 */
function renderGoods(doc, box, list, when) {
  goodsClear(box);
  if (!list || typeof list !== "object") return;
  goodsHeadNotes(list, when).forEach(function (t) { box.appendChild(goodsEl(doc, "p", "set-note goods-note", t)); });
  var items = goodsList(list.items).filter(function (it) { return it && typeof it === "object"; });
  if (!items.length) box.appendChild(goodsEl(doc, "p", "set-note goods-none", L("没有整理出商品。", "No products found.")));
  items.forEach(function (it) { box.appendChild(goodsItem(doc, it)); });
  goodsFootNotes(list).forEach(function (t) { box.appendChild(goodsEl(doc, "p", "set-note goods-foot", t)); });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    goodsNum, goodsClock, goodsClockShort, goodsSendsText, goodsSendsLines, goodsButtonText, goodsButtonLabel, goodsButtonOff, goodsNothingToMake, goodsJustMade,
    goodsProgressText,
    goodsErrorText, goodsTone, goodsStatusText, goodsHeadNotes, goodsFootNotes, goodsItemMoreText, renderGoods,
  };
}
