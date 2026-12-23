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
 * - **只写看到的和能做的，不猜原因**（CLAUDE.md 第八条）：429、402、403 只写状态码，400 照抄接口自己的说明；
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

/* 按钮上面那句说明。没有句数时和 index.html #goods-sends 的初值是同一句（tests/goods.test.mjs 钉着）。 */
function goodsSendsText(lines) {
  var n = goodsCount(lines);
  if (!n) {
    return L("点下面的按钮，会把这一场的字幕原文发给 Anthropic（Claude Sonnet 5.5），按用量计费。观众弹幕、主播账号、直播间地址不发。",
             "The button below sends this session’s original captions to Anthropic (Claude Sonnet 5.5), billed by usage. Viewer comments, the streamer’s account and the live link aren’t sent.");
  }
  return LN(n, "点下面的按钮，会把这一场的字幕原文（" + goodsNum(n) + " 句）发给 Anthropic（Claude Sonnet 5.5），按用量计费。观众弹幕、主播账号、直播间地址不发。",
            "The button below sends this session’s original captions (1 line) to Anthropic (Claude Sonnet 5.5), billed by usage. Viewer comments, the streamer’s account and the live link aren’t sent.",
            "The button below sends this session’s original captions (" + goodsNum(n) + " lines) to Anthropic (Claude Sonnet 5.5), billed by usage. Viewer comments, the streamer’s account and the live link aren’t sent.");
}

function goodsButtonText(list) {
  return list ? L("重新整理", "Make Again") : L("整理商品清单", "Make Product List");
}

/* 按钮该不该置灰：只有这三种能点，别的（含以后新加、这里认不出的）都不能——点下去是要花钱的。 */
function goodsButtonOff(state) { return state !== "idle" && state !== "failed" && state !== "no_key"; }

/* 正在整理。几段是同时发的，所以写「已完成几段」，不写「第几段」。还不知道分几段时不带数。 */
function goodsProgressText(progress) {
  var total = progress && typeof progress === "object" ? goodsCount(progress.total) : null;
  var done = progress && typeof progress === "object" ? goodsCount(progress.done) : null;
  if (!total || done === null) return L("正在整理…", "Making the list…");
  return LN(total, "正在整理：共 " + total + " 段，已完成 " + done + " 段…",
            "Making the list: " + done + " of 1 part done…", "Making the list: " + done + " of " + total + " parts done…");
}

/* 没成功的一句。status 是回应里的 HTTP 状态码，没有（没拿到回应、后端没给）是 null。 */
function goodsErrorText(error) {
  var code = error && typeof error === "object" ? error.code : null;
  var status = error && typeof error === "object" ? goodsCount(error.http) : null;
  switch (code) {
    case "key_rejected":
      if (!status) {
        return L("Anthropic 没有接受这个 API 密钥。在「字幕 > 翻译引擎」里选 Claude 重新填写，再回来点。",
                 "Anthropic didn’t accept the API key. Choose Claude in Captions > Translation Engine, enter the key again, then come back and click the button.");
      }
      return L("Anthropic 没有接受这个 API 密钥（HTTP " + status + "）。在「字幕 > 翻译引擎」里选 Claude 重新填写，再回来点。",
               "Anthropic didn’t accept the API key (HTTP " + status + "). Choose Claude in Captions > Translation Engine, enter the key again, then come back and click the button.");
    case "workspace":
      return L("Anthropic 说这把密钥没有绑定工作区，请求里要带工作区 ID。在「字幕 > 翻译引擎」里选 Claude 填上工作区 ID，再回来点。",
               "Anthropic says this API key isn’t scoped to a workspace, so requests need a workspace ID. Choose Claude in Captions > Translation Engine, enter the workspace ID, then come back and click the button.");
    case "forbidden":
      return L("Anthropic 返回 HTTP " + (status || 403) + "。到 Claude Console 看一下这把密钥的权限，再回来点。",
               "Anthropic returned HTTP " + (status || 403) + ". Check this key’s permissions in the Claude Console, then come back and click the button.");
    case "no_credit":
      return L("Anthropic 返回 HTTP " + (status || 402) + "。到 Claude Console 看一下账单和余额，再回来点。",
               "Anthropic returned HTTP " + (status || 402) + ". Check billing and your balance in the Claude Console, then come back and click the button.");
    case "rate_limited":
      return L("Anthropic 返回 HTTP " + (status || 429) + "。过一会儿再点。",
               "Anthropic returned HTTP " + (status || 429) + ". Wait a while, then click the button again.");
    case "http":
      if (!status) {
        return L("Anthropic 返回了错误。过一会儿再点。", "Anthropic returned an error. Wait a while, then click the button again.");
      }
      if (typeof error.said === "string" && error.said) {
        return L("Anthropic 返回 HTTP " + status + "，它的说明是：" + error.said,
                 "Anthropic returned HTTP " + status + " and said: " + error.said);
      }
      return L("Anthropic 返回 HTTP " + status + "。过一会儿再点。",
               "Anthropic returned HTTP " + status + ". Wait a while, then click the button again.");
    case "timeout":
      return L("在限定时间里没有收到 Anthropic 的回应。可以再点一次。",
               "Anthropic didn’t respond within the time limit. You can click the button again.");
    case "offline":
      return L("连不上 Anthropic。检查一下网络，再点一次。",
               "Couldn’t connect to Anthropic. Check the network, then click the button again.");
    case "refusal":
      return L("Claude 拒绝处理这一场的字幕。可以再点一次。",
               "Claude declined to process this session’s captions. You can click the button again.");
    case "too_long":
      return L("Claude 的回答太长，没有写完。可以再点一次。",
               "Claude’s answer was too long and ended early. You can click the button again.");
    case "invalid":
      return L("没有拿到能用的回答。可以再点一次。", "No usable answer came back. You can click the button again.");
    case "save":
      return L("整理好了，但没能存到这台电脑上。清单先显示在下面，要留着就复制出来。",
               "The list is ready, but it couldn’t be saved on this computer. It’s shown below. Copy it if you want to keep it.");
    default:
      return L("这次没有整理成。可以再点一次。", "The list wasn’t made this time. You can click the button again.");
  }
}

/* 按钮下面那一行。平时（idle）和整块隐藏的演示模式是空串。 */
function goodsStatusText(msg) {
  switch (msg && msg.state) {
    case "idle":
    case "demo":
      return "";
    case "working": return goodsProgressText(msg.progress);
    case "failed": return goodsErrorText(msg.error);
    case "no_key":
      return L("整理商品清单需要 Anthropic 的 API 密钥。在「字幕 > 翻译引擎」里选 Claude 填上，填好回来再点。填的时候字幕翻译也会换成 Claude，存好以后可以换回来。",
               "The product list needs an Anthropic API key. Choose Claude in Captions > Translation Engine, enter the key, then come back and click the button. This also switches caption translation to Claude. You can switch it back once the key is saved.");
    case "live": return L("现在正在直播，下播以后才能整理。", "A live stream is on. You can make the list after it ends.");
    case "empty": return L("这一场没有字幕可以整理。", "This session has no captions to make a list from.");
    case "missing": return L("读不出这一场的记录。", "Couldn’t read this session’s record.");
    default: return L("现在不能整理。", "The list can’t be made right now.");
  }
}

/* 清单上面几句：怎么配对的（固定，有商品才写）、什么时候整理的、只整理出一部分、只整理到哪一刻。
 * when 是 app.js 用 recapWhen 写好的日期（这里不取系统时间）。 */
function goodsHeadNotes(list, when) {
  var notes = [];
  if (!list || typeof list !== "object") return notes;
  if (Array.isArray(list.items) && list.items.length) {
    notes.push(L("商品、价格怎么配对是 Claude 判断的，请对照原话和时间核对。",
                 "Claude decided which prices go with which products. Check them against the quotes and times."));
  }
  if (when) notes.push(L("整理时间：" + when, "Made: " + when));
  var done = list.parts ? goodsCount(list.parts.done) : null, total = list.parts ? goodsCount(list.parts.total) : null;
  if (done !== null && total !== null && done < total) {
    notes.push(L("只整理出 " + total + " 段里的 " + done + " 段。", "Only " + done + " of " + total + " parts are in this list."));
  }
  var until = goodsClockShort(list.until);
  if (until) notes.push(L("只整理到 " + until + "。", "This list only goes up to " + until + "."));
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
    notes.push(LN(dropped, "有 " + goodsNum(dropped) + " 处没通过核对，没有显示。",
                  "1 entry didn’t pass the check against the record and isn’t shown.",
                  goodsNum(dropped) + " entries didn’t pass the check against the record and aren’t shown."));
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
    if (p && p.price) box.appendChild(goodsFact(doc, L("听到的价格", "Heard price"), p, p.price));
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
    goodsNum, goodsClock, goodsClockShort, goodsSendsText, goodsButtonText, goodsButtonOff, goodsProgressText,
    goodsErrorText, goodsStatusText, goodsHeadNotes, goodsFootNotes, goodsItemMoreText, renderGoods,
  };
}
