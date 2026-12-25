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
 * - **点之前就写明发什么、发给谁、要钱**：生成是真的外发，只从按钮的点击里发（app.js）；认不出的状态按钮一律不可点；
 * - **商品名、价格、原话、译文都是数据**：一律 textContent，不用 innerHTML。商品名和价格标 translate="no"；原话和译文只带
 *   class "i18n-data"，留给浏览器的「翻译此页」（用户决定 6，tests/translate-no.test.mjs）；
 * - **原话放在整句字幕里显示**：引用的那一段正常颜色，前后浅色。译文是整句的，这样两行对得上，人也看得到上下文；
 * - **价格标「口播价格」**：每一条都带原话和时间；价格是不是这个商品的，请人对照；
 * - **只写看到的和能做的，不猜原因**（CLAUDE.md 第八条）：没成功时主行只写状态，「代码 N」和下一步（看权限、看账单、稍后重试、
 *   把代码反馈给开发者）在详情里；400 带着接口自己的说明时，照抄在「技术细节：」后面，不解释；
 * - **失败后重试要重新计费、会改掉字幕翻译的，写在小字里一直露着**；已有清单再生成要重新计费的那句在详情里，主行一直写着「按用量计费」；
 * - **时间直接从字符串里取**：记录里就是本地钟点，不做时区换算；
 * - **不弹窗、不响**：没成功也只是这一行的圆点和状态。 */

"use strict";

// 浏览器里 L/LN 是 i18n.js 定义的全局函数；node 测试里从 i18n.js 取
if (typeof L === "undefined") { var I18N_ = require("./i18n.js"); var L = I18N_.L, LN = I18N_.LN; }
// 同样，statusLine 在浏览器里是 detail.js 定义的
if (typeof statusLine === "undefined") { var statusLine = require("./detail.js").statusLine; }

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
 * 不写「新的会换掉旧的」：新的一份比旧的少时，程序留旧的（app/pipeline_goods.py _keep_goods）。 */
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

/* 这一场没有东西可生成（没有字幕、读不出记录）：按钮和它下面那句说明都藏起来，只留状态那一句。 */
function goodsNothingToMake(state) { return state === "empty" || state === "missing"; }

/* 正在生成。几段是同时发的，1/4 是好了几段，不是第几段。还不知道分几段时不带数。 */
function goodsProgressText(progress) {
  var total = progress && typeof progress === "object" ? goodsCount(progress.total) : null;
  var done = progress && typeof progress === "object" ? goodsCount(progress.done) : null;
  if (!total || done === null) return L("生成中", "Creating…");
  return L("生成中 " + done + "/" + total, "Creating " + done + " of " + total + "…");
}

/* 一种状态要写的字：text 主行；note 名称下面的小字，一直露着；lines 详情，一行一条；word 是详情按钮带不带「详情」两个字
 *（按钮写「重试」时只给箭头，再点没用、要先去别处处理的才带字）。 */
function goodsSays(text, note, lines, word) { return { text: text, note: note || "", lines: lines || [], word: !!word }; }

/* 没成功的那一种。error.http 是回应里的 HTTP 状态码，没有（没拿到回应、后端没给）是 null。 */
function goodsErrorText(error) {
  var code = error && typeof error === "object" ? error.code : null;
  var status = error && typeof error === "object" ? goodsCount(error.http) : null;
  var failed = L("生成失败", "Couldn’t create list");
  var again = L("重试将重新计费", "Retrying is billed again");
  var chooseClaude = L("1. 在「字幕 > 翻译引擎」中选择 Claude。", "1. Choose Claude in Captions > Translation Engine.");
  function returned(n) { return L("Anthropic 返回错误（代码 " + n + "）。", "Anthropic returned an error (code " + n + ")."); }
  function later(n) {
    return !n ? L("Anthropic 返回错误，可稍后重试。", "Anthropic returned an error. Try again later.")
      : L("Anthropic 返回错误（代码 " + n + "），可稍后重试。", "Anthropic returned an error (code " + n + "). Try again later.");
  }
  switch (code) {
    case "key_rejected":
      return goodsSays(L("密钥未被接受", "API key not accepted"), "", [
        !status ? L("Anthropic 未接受此密钥。", "Anthropic didn’t accept this key.")
          : L("Anthropic 未接受此密钥（代码 " + status + "）。", "Anthropic didn’t accept this key (code " + status + ")."),
        chooseClaude, L("2. 重新输入密钥并保存。", "2. Enter the key again and save.")], true);
    case "workspace":
      return goodsSays(L("密钥未绑定工作区", "API key has no workspace"), "", [
        L("Anthropic 返回：此密钥未绑定工作区。", "Anthropic says this key isn’t tied to a workspace."),
        chooseClaude, L("2. 输入工作区 ID 并保存。", "2. Enter the workspace ID and save.")], true);
    case "forbidden":
      return goodsSays(L("生成失败，需检查密钥权限", "Couldn’t create list. Check key permissions."), "", [
        returned(status || 403),
        L("可在 Claude Console 查看此密钥的权限。", "Check this key’s permissions in the Claude Console.")], true);
    case "no_credit":
      return goodsSays(L("生成失败，需检查账单", "Couldn’t create list. Check billing."), "", [
        returned(status || 402),
        L("可在 Claude Console 查看账单和余额。", "Check billing and your balance in the Claude Console.")], true);
    case "rate_limited":
      return goodsSays(failed, "", [later(status || 429)]);
    case "http":
      var said = typeof error.said === "string" && error.said ? [L("技术细节：" + error.said, "Details: " + error.said)] : [];
      if (!status || status >= 500) return goodsSays(failed, "", [later(status)].concat(said));
      return goodsSays(failed, "", [returned(status)].concat(said, [        // 404、413 这类，等一会儿通常不会好
        L("持续出现时，将代码反馈给开发者。", "If this continues, report the code to the developer.")]), true);
    case "timeout":
      return goodsSays(failed, again, [L("Anthropic 未在时限内回应。", "Anthropic didn’t respond in time.")]);
    case "offline":
      // 没连上、对方收下了请求又断开，都归这一种（app/goods_list.py ask）：后一种可能已经计费
      return goodsSays(failed, L("重试可能重新计费", "Retrying may be billed again"), [
        L("无法连接 Anthropic，或连接已中断。", "Couldn’t connect to Anthropic, or the connection dropped.")]);
    case "refusal":
      return goodsSays(failed, again, [L("Claude 拒绝处理本场字幕。", "Claude declined to process this session’s captions.")]);
    case "too_long":
      return goodsSays(failed, again, [L("Claude 的回答超出长度，未完成。", "Claude’s answer was too long and ended early.")]);
    case "invalid":
      return goodsSays(failed, again, [L("Claude 的回答格式不正确。", "Claude’s answer couldn’t be used.")]);
    case "save":
      return goodsSays(L("未保存，退出程序后将丢失", "Not saved. Quitting the app discards it."), "", [
        L("清单文件写入失败。可复制下方内容保留。", "The list file couldn’t be written. Copy the list below to keep it.")], true);
    default:                                    // 这一支可能还没发出去，不写计费
      return goodsSays(failed);
  }
}

/* 有没有清单、每一段是不是都成了："none" / "part" / "all"。 */
function goodsMade(list) {
  if (!list || typeof list !== "object") return "none";
  var done = list.parts ? goodsCount(list.parts.done) : null, total = list.parts ? goodsCount(list.parts.total) : null;
  return done !== null && total !== null && done < total ? "part" : "all";
}

/* 「商品清单」那一行的圆点（tone 见 detail.js statusLine）。没有清单灰、做全绿、只成了一部分黄；没成功红，做好了没存下来黄；
 * 读不出记录红；别的（正在生成、不能用、没配置密钥）灰。 */
function goodsTone(msg) {
  switch (msg && msg.state) {
    case "idle": return { none: "", part: "warn", all: "on" }[goodsMade(msg.list)];
    case "failed": return msg.error && msg.error.code === "save" ? "warn" : "fail";
    case "missing": return "fail";
    default: return "";
  }
}

/* 「商品清单」那一行的状态、小字和详情（形状见 goodsSays）。平时（idle）写有没有清单、做全没有；整块隐藏的演示模式是空的。 */
function goodsStatusText(msg) {
  switch (msg && msg.state) {
    case "idle":
      switch (goodsMade(msg.list)) {
        case "none": return goodsSays(L("未生成", "Not created"));
        case "part": return goodsSays(L("部分生成", "Partly created"));
        default: return goodsSays(L("已生成", "Created"));
      }
    case "demo":
      return goodsSays("");
    case "working": return goodsSays(goodsProgressText(msg.progress));
    case "failed": return goodsErrorText(msg.error);
    case "no_key":
      return goodsSays(L("未配置密钥", "No API key"), L("保存后字幕翻译也改用 Claude", "Saving also switches caption translation to Claude"), [
        L("1. 在「字幕 > 翻译引擎」中选择 Claude。", "1. Choose Claude in Captions > Translation Engine."),
        L("2. 输入 Anthropic API 密钥并保存。", "2. Enter an Anthropic API key and save."),
        L("字幕翻译可随时改回其他引擎。", "You can switch caption translation back at any time.")], true);
    case "live": return goodsSays(L("直播中不可用", "Unavailable during a stream"));
    case "empty": return goodsSays(L("无字幕", "No captions"));
    case "missing": return goodsSays(L("无法读取记录", "Couldn’t read this record"));
    default: return goodsSays(L("不可用", "Unavailable"));
  }
}

/* 清单上面几句，每句 { text, key, lines, tone }：怎么配对的（固定，有商品才写）；什么时候生成的，只成了一部分的接在后面；
 * 只处理到哪一刻。后两种有详情（lines），key 是详情层的键。when 是 app.js 用 recapWhen 写好的日期（这里不取系统时间）。 */
function goodsHeadNotes(list, when) {
  var notes = [];
  if (!list || typeof list !== "object") return notes;
  if (Array.isArray(list.items) && list.items.length) {
    notes.push({ text: L("价格由 Claude 匹配，需核对原话", "Prices matched by Claude. Check them against the quotes.") });
  }
  var made = when ? [L("生成于 " + when, "Created " + when)] : [];
  if (goodsMade(list) === "part") {
    var done = goodsCount(list.parts.done), total = goodsCount(list.parts.total);
    made.push(L("部分生成 " + done + "/" + total, "Partial, " + done + " of " + total));
    notes.push({ text: made.join(" · "), key: "goods:partial", lines: [
      L(total + " 段中有 " + (total - done) + " 段失败。重新生成会再次发送并计费。",
        (total - done) + " of " + total + " parts failed. Creating the list again sends and bills for the captions again.")] });
  } else if (made.length) {
    notes.push({ text: made[0] });
  }
  var until = goodsClockShort(list.until);
  if (until) {
    notes.push({ text: L("内容截至 " + until, "Covers up to " + until), tone: "warn", key: "goods:until", lines: [
      L("场次过长，此时间之后的内容未处理。", "The session is too long. Anything after this time wasn’t processed.")] });
  }
  return notes;
}

/* 清单下面几句：没列出来的商品、没通过核对的（原话对不上、数不完整、不是价钱）。0 不写。 */
function goodsFootNotes(list) {
  var notes = [];
  if (!list || typeof list !== "object") return notes;
  var more = goodsCount(list.more), dropped = goodsCount(list.dropped);
  if (more) {
    notes.push(LN(more, "另有 " + goodsNum(more) + " 个商品未显示",
                  "1 more product not shown", goodsNum(more) + " more products not shown"));
  }
  if (dropped) {
    notes.push(LN(dropped, goodsNum(dropped) + " 处未通过核对，未显示",
                  "1 unverified entry not shown", goodsNum(dropped) + " unverified entries not shown"));
  }
  return notes;
}

/* 一个商品里没列出来的条数（价格、优惠、说法合在一起数）。0 返回 null。 */
function goodsItemMoreText(n) {
  n = goodsCount(n);
  if (!n) return null;
  return LN(n, "另有 " + goodsNum(n) + " 条未显示", "1 more entry not shown", goodsNum(n) + " more entries not shown");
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
    if (p && p.price) box.appendChild(goodsFact(doc, L("口播价格", "Price heard"), p, p.price));
  });
  goodsList(item.offers).forEach(function (o) { if (o) box.appendChild(goodsFact(doc, L("优惠", "Offer"), o)); });
  goodsList(item.claims).forEach(function (c) { if (c) box.appendChild(goodsFact(doc, L("主播宣称", "Streamer’s claim"), c)); });
  var more = goodsItemMoreText(item.more);
  if (more) box.appendChild(goodsEl(doc, "p", "set-note goods-more", more));
  return box;
}

/* 清单上面的一句。有详情的行尾一颗箭头，详情在下面展开；tone 是句子前面的圆点。 */
function goodsHeadNote(doc, box, note, sig, details) {
  var row = goodsEl(doc, "div", "set-note goods-note" + (note.lines ? " note-row" : ""));
  var text = goodsEl(doc, "span", "");
  if (note.tone) {
    var lamp = goodsEl(doc, "span", "lamp " + note.tone);
    lamp.setAttribute("aria-hidden", "true");
    text.appendChild(lamp);
  }
  text.appendChild(doc.createTextNode(note.text));
  row.appendChild(text);
  box.appendChild(row);
  if (!note.lines) return;
  var body = goodsEl(doc, "div", "");
  row.appendChild(details.attach({ key: note.key, name: note.text, body: body, sig: sig }));
  details.fill(note.key, note.lines, sig);
  box.appendChild(body);
}

/* 整张清单。list 是 null（还没生成过、换了场次）时清空。details 是全页那一份 createDetails；换了一份清单，展开的详情收起。 */
function renderGoods(doc, box, list, when, details) {
  goodsClear(box);
  if (!list || typeof list !== "object") return;
  goodsHeadNotes(list, when).forEach(function (note) { goodsHeadNote(doc, box, note, list.made_at, details); });
  var items = goodsList(list.items).filter(function (it) { return it && typeof it === "object"; });
  if (!items.length) box.appendChild(statusLine(doc, { cls: "goods-none", tone: "", name: L("未识别到商品", "No products found") }));
  items.forEach(function (it) { box.appendChild(goodsItem(doc, it)); });
  goodsFootNotes(list).forEach(function (t) { box.appendChild(goodsEl(doc, "p", "set-note goods-foot", t)); });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    goodsNum, goodsClock, goodsClockShort, goodsSendsText, goodsSendsLines, goodsButtonText, goodsButtonLabel, goodsButtonOff, goodsNothingToMake,
    goodsProgressText,
    goodsErrorText, goodsTone, goodsStatusText, goodsHeadNotes, goodsFootNotes, goodsItemMoreText, renderGoods,
  };
}
