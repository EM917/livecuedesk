// 「每场回顾」里的「商品清单」（web/goods.js，中文界面）：纯函数、渲染函数（假 DOM，同 tests/guard-dom.mjs），
// 和整页接线（web/app.js，在 node:vm 里真跑，脚手架见 tests/desktop-dom.mjs）。英文在 tests/goods.en.test.mjs。
//
// 钉住的几件事：
// - 整理是真的外发、要花钱：goods_make 在 app.js 里只有一处，就在按钮的点击里；画回顾、换场次、重连只发 goods_get；
// - 点之前就写明发给谁、按用量计费，这句一直露着；发多少句、什么不发、重新生成再计费在它的详情里；认不出的状态按钮不可点；
// - 每个 state、每个 error.code 都有自己的主行、小字和详情，只写看到的，不猜原因；会重新计费的写在小字里，一直露着；
// - 平时那一行写有没有清单（未生成 / 已生成 / 部分生成，灰 / 绿 / 黄）；没有字幕、读不出记录时，按钮和说明藏起来；
// - 商品名、价格、原话、译文是数据：只当文字，不用 innerHTML；名字和价格标 translate="no"，原话和译文留给浏览器翻译；
// - 原话放在整句字幕里显示，引用的那一段突出；
// - 别的场次的回包丢掉，换场次先清空。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { FakeEl, makeDoc } from "./guard-dom.mjs";
import { runDesktop } from "./desktop-dom.mjs";

const require = createRequire(import.meta.url);
const G = require("../web/goods.js");
const { createDetails } = require("../web/detail.js");
const web = (name) => readFileSync(new URL("../web/" + name, import.meta.url), "utf8").replace(/\r\n/g, "\n");

Object.defineProperty(FakeEl.prototype, "innerHTML", { set() { throw new Error("goods.js 不许用 innerHTML"); } });

// 同 tests/i18n_rules.py 的 ZH_LABELS / ZH_CAUSAL
const ZH_LABELS = /年龄|限流|封禁|封号|私密|观看限制|地区|风控|被挡|被墙|拦截|繁忙/;
const ZH_CAUSAL = /可能是|也可能|可能已|可能[^。；]*，或|多半|八成|应该是|大概是|估计是|似乎|好像|看起来是|因为|由于|导致|原因是|也许|或许|恐怕|不是[^。；]*问题/;
function observed(text) {
  assert.ok(typeof text === "string" && text.length > 0, "没有字：" + text);
  assert.ok(!ZH_LABELS.test(text) && !ZH_CAUSAL.test(text), "猜了原因：" + text);
  return text;
}
// 一种状态的全部字：主行、小字、详情各行，每一条都过 observed；拼成一串好比有没有写重
function observedAll(says) {
  observed(says.text);
  if (says.note) observed(says.note);
  says.lines.forEach(observed);
  return JSON.stringify([says.text, says.note, says.lines]);
}

const CODES = ["key_rejected", "forbidden", "workspace", "no_credit", "rate_limited", "timeout", "offline", "refusal", "too_long",
               "invalid", "http", "save"];     // 认不出的（后端自己出错的 internal 也走这条）只写「生成失败」
const LIST = {
  made_at: "2026-12-23T11:20:05", parts: { done: 4, total: 4 }, until: null, dropped: 0, more: 0,
  items: [
    { name: "la crema de luna", at: "2026-12-20T20:31:07", quote: "miren la crema de luna", line: "miren la crema de luna que ya llegó",
      zh: "看看这款月亮面霜", more: 0,
      prices: [{ price: "35 pesos", at: "2026-12-20T20:32:10", quote: "se las dejo en 35 pesos", line: "se las dejo en 35 pesos", zh: "35 比索给你们" }],
      offers: [{ at: "2026-12-20T20:33:00", quote: "si llevan dos el envío va gratis", line: "y si llevan dos el envío va gratis, amores", zh: null }],
      claims: [{ at: "2026-12-20T20:34:59", quote: "con pepino y sábila", line: "x", zh: "含黄瓜和芦荟" }] },
    { name: "つきのせっけん", at: "2026-12-20T20:40:00", quote: "つきのせっけんです", line: "x", zh: null, more: 0, prices: [], offers: [], claims: [] },
  ],
};
const over = (o) => Object.assign({}, LIST, o);
function draw(list, when = "12 月 23 日 11:20") {
  const doc = makeDoc();
  const box = doc.createElement("div");
  G.renderGoods(doc, box, list, when, createDetails(doc));
  return box;
}
const texts = (box, cls) => box.querySelectorAll("." + cls).map((e) => e.textContent);

test("语言确实是中文（不然下面全是空转）", () => {
  assert.equal(require("../web/i18n.js").UI_LANG, "zh");
});

test("时间：直接从字符串里取，不换时区；认不出返回 null", () => {
  assert.equal(G.goodsClock("2026-12-20T20:31:07"), "20:31:07");
  assert.equal(G.goodsClock("2026-12-20T00:05:09+09:00"), "00:05:09");
  assert.equal(G.goodsClockShort("2026-12-20T23:10:41"), "23:10");
  for (const bad of [null, undefined, "", "nope", 5, "20:31:07"]) {
    assert.equal(G.goodsClock(bad), null);
    assert.equal(G.goodsClockShort(bad), null);
  }
});

test("点之前的说明：主行写明发给谁、按用量计费，和页面上的初值是同一句；多少句、哪个模型、什么不发在详情里", () => {
  const sends = "生成时将字幕原文发送至 Anthropic，按用量计费";
  assert.equal(G.goodsSendsText(), sends);
  assert.ok(web("index.html").includes(">" + sends + "</span>"), "index.html #goods-sends 的初值不是这一句");
  const lines = ["发送：本场字幕原文（1,843 句）", "模型：Claude Sonnet 5.5", "不发送：弹幕、主播账号、直播间链接"];
  assert.deepEqual(G.goodsSendsLines(1843), lines);
  assert.deepEqual(G.goodsSendsLines(1843, false), lines);
  assert.deepEqual(G.goodsSendsLines(1843, true), [...lines, "重新生成会再次发送并计费"], "已经有清单时多一句");
  assert.equal(G.goodsNum(1234567), "1,234,567");
  for (const none of [null, undefined, 0, -1, "9"]) {
    assert.deepEqual(G.goodsSendsLines(none), ["发送：本场字幕原文", ...lines.slice(1)]);
  }
});

test("按钮：没有清单、已有清单、再点有用的失败三种字，读屏名写全；只有 idle / failed / no_key 能点，认不出的状态不能点", () => {
  const both = (msg, unsent) => [G.goodsButtonText(msg, unsent), G.goodsButtonLabel(msg, unsent)];
  const first = ["生成", "生成商品清单"], again = ["重新生成", "重新生成商品清单"], retry = ["重试", "重试生成商品清单"];
  assert.deepEqual(both(null), first);
  assert.deepEqual(both({ state: "idle", list: null }), first);
  assert.deepEqual(both({ state: "idle", list: LIST }), again);
  assert.deepEqual(both({ state: "no_key", list: LIST }), again);
  assert.deepEqual(both({ state: "idle", list: LIST }, true), retry, "断开时点了、没发出去");
  const failed = (code, http, list) => both({ state: "failed", error: { code, http }, list: list || null });
  for (const code of ["key_rejected", "workspace", "rate_limited", "timeout", "offline", "refusal", "too_long", "invalid", "internal", "以后新加的"]) {
    assert.deepEqual(failed(code, null, LIST), retry, code);
  }
  for (const http of [null, 500, 529]) assert.deepEqual(failed("http", http), retry, String(http));
  for (const http of [400, 404, 413, 499]) assert.deepEqual(failed("http", http), first, String(http));
  for (const code of ["forbidden", "no_credit", "save"]) {
    assert.deepEqual(failed(code, null), first, code);
    assert.deepEqual(failed(code, null, LIST), again, code);
  }
  assert.deepEqual(both({ state: "failed", error: null }), retry);
  for (const on of ["idle", "failed", "no_key"]) assert.equal(G.goodsButtonOff(on), false, on);
  for (const off of ["working", "live", "empty", "missing", "demo", "以后新加的", null, undefined]) assert.equal(G.goodsButtonOff(off), true, String(off));
  for (const none of ["empty", "missing"]) assert.equal(G.goodsNothingToMake(none), true, none);
  for (const some of ["idle", "failed", "no_key", "working", "live", "demo", "以后新加的", null]) assert.equal(G.goodsNothingToMake(some), false, String(some));
});

test("平时那一行：没有清单灰、已生成绿、只成了一部分黄", () => {
  const row = (list) => [G.goodsStatusText({ state: "idle", list }).text, G.goodsTone({ state: "idle", list })];
  assert.deepEqual(row(null), ["未生成", ""]);
  assert.deepEqual(row(undefined), ["未生成", ""]);
  assert.deepEqual(row(LIST), ["已生成", "on"]);
  assert.deepEqual(row(over({ parts: null })), ["已生成", "on"], "不知道分几段的不说部分");
  assert.deepEqual(row(over({ parts: { done: 3, total: 4 } })), ["部分生成", "warn"]);
});

test("别的状态的圆点：没成功、读不出记录红；做好了没存下来黄；正在生成、不能用、没配置密钥灰", () => {
  const tone = (state, code) => G.goodsTone({ state, error: code ? { code } : null, list: LIST });
  for (const code of CODES.filter((c) => c !== "save").concat("internal")) assert.equal(tone("failed", code), "fail", code);
  assert.equal(tone("failed"), "fail");
  assert.equal(tone("failed", "save"), "warn");
  assert.equal(tone("missing"), "fail");
  for (const state of ["working", "no_key", "live", "empty", "demo", "以后新加的"]) assert.equal(tone(state), "", state);
  assert.equal(G.goodsTone(null), "");
});

test("每个 state 都有自己的状态词（demo 不写），每个 error.code 的主行、小字、详情合起来都不一样", () => {
  const says = (state) => G.goodsStatusText({ state });
  const plain = (text) => ({ text, note: "", lines: [], word: false });
  assert.deepEqual(says("idle"), plain("未生成"));
  assert.deepEqual(says("demo"), plain(""));
  assert.deepEqual(says("live"), plain("直播中不可用"));
  assert.deepEqual(says("empty"), plain("无字幕"));
  assert.deepEqual(says("missing"), plain("无法读取记录"));
  assert.deepEqual(says("以后新加的"), plain("不可用"));
  assert.deepEqual(says("no_key"), { text: "未配置密钥", note: "保存后字幕翻译也改用 Claude", word: true,
    lines: ["1. 在「字幕 > 翻译引擎」中选择 Claude。", "2. 输入 Anthropic API 密钥并保存。", "字幕翻译可随时改回其他引擎。"] });
  const unknown = observedAll(G.goodsStatusText({ state: "failed", error: { code: "以后新加的", http: null } }));
  assert.equal(observedAll(G.goodsStatusText({ state: "failed", error: null })), unknown);
  const seen = new Set([unknown]);
  for (const code of CODES) {
    for (const http of [null, 503]) observedAll(G.goodsStatusText({ state: "failed", error: { code, http } }));
    seen.add(observedAll(G.goodsErrorText({ code, http: null })));
  }
  assert.equal(seen.size, CODES.length + 1, "有两种错误写成了同一句");
});

test("没成功的每一种：主行只写状态，状态码写成「代码 N」放详情；500 以上稍后重试，其余 4xx 反馈给开发者；再点要花钱的写在小字里", () => {
  const says = (code, http, text, note, lines, word, said) =>
    assert.deepEqual(G.goodsErrorText({ code, http, said }), { text, note, lines, word: !!word }, code + " " + http);
  const claude = "1. 在「字幕 > 翻译引擎」中选择 Claude。", key = "2. 重新输入密钥并保存。";
  says("key_rejected", null, "密钥未被接受", "", ["Anthropic 未接受此密钥。", claude, key], true);
  says("key_rejected", 401, "密钥未被接受", "", ["Anthropic 未接受此密钥（代码 401）。", claude, key], true);
  says("workspace", 400, "密钥未绑定工作区", "", ["Anthropic 返回：此密钥未绑定工作区。", claude, "2. 输入工作区 ID 并保存。"], true);
  says("forbidden", 403, "生成失败，需检查密钥权限", "", ["Anthropic 返回错误（代码 403）。", "可在 Claude Console 查看此密钥的权限。"], true);
  says("no_credit", 402, "生成失败，需检查账单", "", ["Anthropic 返回错误（代码 402）。", "可在 Claude Console 查看账单和余额。"], true);
  says("rate_limited", 429, "生成失败", "", ["Anthropic 返回错误（代码 429），可稍后重试。"]);
  says("http", null, "生成失败", "", ["Anthropic 返回错误，可稍后重试。"]);
  const report = "持续出现时，将代码反馈给开发者。", bad = "invalid_request_error: bad";
  says("http", 400, "生成失败", "", ["Anthropic 返回错误（代码 400）。", "技术细节：" + bad, report], true, bad);
  for (const http of [500, 529]) says("http", http, "生成失败", "", ["Anthropic 返回错误（代码 " + http + "），可稍后重试。"]);
  says("http", 500, "生成失败", "", ["Anthropic 返回错误（代码 500），可稍后重试。", "技术细节：" + bad], false, bad);
  for (const http of [400, 404, 413, 499]) says("http", http, "生成失败", "", ["Anthropic 返回错误（代码 " + http + "）。", report], true);
  says("timeout", null, "生成失败", "重试将重新计费", ["Anthropic 未在时限内回应。"]);
  says("offline", null, "生成失败", "重试可能重新计费", ["无法连接 Anthropic，或连接已中断。"]);
  says("refusal", null, "生成失败", "重试将重新计费", ["Claude 拒绝处理本场字幕。"]);
  says("too_long", null, "生成失败", "重试将重新计费", ["Claude 的回答超出长度，未完成。"]);
  says("invalid", null, "生成失败", "重试将重新计费", ["Claude 的回答格式不正确。"]);
  says("save", null, "未保存，退出程序后将丢失", "", ["清单文件写入失败。可复制下方内容保留。"], true);
  says("internal", null, "生成失败", "", []);
});

test("进度：已完成几段、共几段；还不知道分几段时不带数", () => {
  assert.equal(G.goodsStatusText({ state: "working", progress: { done: 1, total: 4 } }).text, "生成中 1/4");
  for (const p of [null, undefined, {}, { done: 0, total: 0 }]) assert.equal(G.goodsProgressText(p), "生成中");
});

test("清单上下的几句按数字出现，平时只有固定的那句和整理时间", () => {
  const fixed = { text: "价格由 Claude 匹配，需核对原话" };
  assert.deepEqual(G.goodsHeadNotes(LIST, "12 月 23 日 11:20"), [fixed, { text: "生成于 12 月 23 日 11:20" }]);
  assert.deepEqual(G.goodsFootNotes(LIST), []);
  const part = over({ parts: { done: 3, total: 4 }, until: "2026-12-20T23:10:41" });
  const partial = { text: "生成于 12 月 23 日 11:20 · 部分生成 3/4", key: "goods:partial", lines: ["4 段中有 1 段失败。重新生成会再次发送并计费。"] };
  const until = { text: "内容截至 23:10", tone: "warn", key: "goods:until", lines: ["场次过长，此时间之后的内容未处理。"] };
  assert.deepEqual(G.goodsHeadNotes(part, "12 月 23 日 11:20"), [fixed, partial, until]);
  assert.deepEqual(G.goodsHeadNotes(part, null), [fixed, Object.assign({}, partial, { text: "部分生成 3/4" }), until]);
  assert.deepEqual(G.goodsFootNotes(over({ dropped: 3, more: 5 })), ["另有 5 个商品未显示", "3 处未通过核对，未显示"]);
  assert.deepEqual(G.goodsHeadNotes(over({ items: [] }), null), [], "一个商品都没有时不说怎么配对");
});

test("渲染：商品名一行，价格在前并标「口播价格」，然后优惠、主播宣称；每条带时间、原话和译文", () => {
  const box = draw(LIST);
  assert.equal(box.querySelectorAll(".goods-item").length, 2);
  assert.deepEqual(texts(box, "goods-line"), ["la crema de luna · 20:31:07", "口播价格 35 pesos · 20:32:10", "优惠 · 20:33:00",
                                              "主播宣称 · 20:34:59", "つきのせっけん · 20:40:00"]);
  assert.deepEqual(texts(box, "goods-hit"), ["miren la crema de luna", "se las dejo en 35 pesos", "si llevan dos el envío va gratis",
                                             "con pepino y sábila", "つきのせっけんです"]);
  assert.deepEqual(texts(box, "goods-quote"), ["miren la crema de luna que ya llegó", "se las dejo en 35 pesos",
                                               "y si llevan dos el envío va gratis, amores", "con pepino y sábila", "つきのせっけんです"],
                   "整句字幕都显示；整句里找不到原话的只写原话");
  assert.deepEqual(texts(box, "goods-rest"), [" que ya llegó", "y ", ", amores"]);
  assert.deepEqual(texts(box, "goods-zh"), ["看看这款月亮面霜", "35 比索给你们", "含黄瓜和芦荟"], "没有译文的不画那一行");
  for (const cls of ["goods-name", "goods-price"]) {
    for (const el of box.querySelectorAll("." + cls)) assert.equal(el.getAttribute("translate"), "no", cls);
  }
  for (const cls of ["goods-hit", "goods-rest", "goods-zh"]) {
    for (const el of box.querySelectorAll("." + cls)) {
      assert.ok(el.className.split(" ").includes("i18n-data") && el.getAttribute("translate") === null, cls + " 留给浏览器翻译");
    }
  }
  for (const cls of ["goods-label", "goods-note", "goods-time"]) {
    for (const el of box.querySelectorAll("." + cls)) assert.equal(el.getAttribute("translate"), null, cls + " 是界面字");
  }
});

test("渲染：同一句里有两处一样的字，标的是后端说的那一处；位置对不上就找第一处", () => {
  const line = "🔥 350 pesos el grande y 50 pesos el chico";
  const rest = (pos) => texts(draw(over({ items: [Object.assign({}, LIST.items[0], { quote: "50 pesos", line, pos, prices: [], offers: [], claims: [] })] })),
                              "goods-rest");
  assert.deepEqual(rest(line.lastIndexOf("50 pesos")), ["🔥 350 pesos el grande y ", " el chico"]);
  for (const bad of [undefined, null, -1, 3, 999, "5"]) assert.deepEqual(rest(bad), ["🔥 3", " el grande y 50 pesos el chico"], String(bad));
});

test("渲染：一个商品里没列出来的条数写在这个商品末尾，0 或没有这个键时不写", () => {
  assert.equal(draw(LIST).querySelectorAll(".goods-more").length, 0);
  const box = draw(over({ items: [Object.assign({}, LIST.items[0], { more: 7 }), LIST.items[1]] }));
  assert.deepEqual(texts(box, "goods-more"), ["另有 7 条未显示"]);
  const first = box.querySelectorAll(".goods-item")[0];
  assert.equal(first.children[first.children.length - 1].className.includes("goods-more"), true, "要在这个商品的最后");
  for (const bad of [undefined, null, -1, "3"]) assert.equal(G.goodsItemMoreText(bad), null);
});

test("渲染：没有商品写一句；重画先清掉旧的；没有清单就是空的；缺键的数据不抛", () => {
  assert.ok(texts(draw(over({ items: [], dropped: 2 })), "goods-none")[0] === "未识别到商品");
  assert.deepEqual(texts(draw(over({ items: [], dropped: 2 })), "goods-foot"), ["2 处未通过核对，未显示"]);
  const doc = makeDoc();
  const box = doc.createElement("div"), details = createDetails(doc);
  G.renderGoods(doc, box, LIST, null, details);
  G.renderGoods(doc, box, over({ items: [LIST.items[1]] }), null, details);
  assert.equal(box.querySelectorAll(".goods-item").length, 1);
  G.renderGoods(doc, box, null, null, details);
  assert.equal(box.childNodes.length, 0);
  const bare = draw({ items: [null, {}, { name: "x", prices: [null, {}], offers: null, claims: [{}] }] });
  assert.equal(bare.querySelectorAll(".goods-item").length, 2);
  assert.ok(!/undefined|null|NaN/.test(bare.textContent), bare.textContent);
});

test("渲染：只成了一部分、只处理到某一刻，行尾有箭头，点开是详情；重画后还开着，换了一份清单收起", () => {
  const doc = makeDoc();
  const box = doc.createElement("div"), details = createDetails(doc);
  const part = over({ parts: { done: 3, total: 4 }, until: "2026-12-20T23:10:41" });
  const rows = () => box.querySelectorAll(".dtl-btn").map((btn) => {
    const body = box.querySelectorAll(".dtl-body").find((el) => el.getAttribute("id") === btn.getAttribute("aria-controls"));
    return [btn.getAttribute("aria-label"), body.textContent, body.classList.contains("hidden")];
  });
  const partial = ["详情：生成于 X · 部分生成 3/4", "4 段中有 1 段失败。重新生成会再次发送并计费。"], until = ["详情：内容截至 23:10", "场次过长，此时间之后的内容未处理。"];
  G.renderGoods(doc, box, part, "X", details);
  assert.deepEqual(rows(), [[...partial, true], [...until, true]]);
  assert.deepEqual(box.querySelectorAll(".lamp").map((el) => [el.className, el.getAttribute("aria-hidden")]), [["lamp warn", "true"]]);
  box.querySelectorAll(".dtl-btn")[0].click();
  G.renderGoods(doc, box, part, "X", details);
  assert.deepEqual(rows(), [[...partial, false], [...until, true]]);
  G.renderGoods(doc, box, Object.assign({}, part, { made_at: "2026-12-24T07:00:00" }), "X", details);
  assert.deepEqual(rows(), [[...partial, true], [...until, true]]);
  G.renderGoods(doc, box, LIST, "X", details);
  assert.deepEqual(rows(), [], "都成了、没截断：没有箭头");
});

test("数据里带标签时只当文字：每个字段都原样出现，没有多出元素", () => {
  const evil = (s) => '<img src=x onerror="alert(1)">' + s;
  const bad = (s) => ({ at: "2026-12-20T20:31:07", quote: evil(s + "q"), line: evil("l"), zh: evil(s + "z") });
  const box = draw(over({ items: [Object.assign(bad("n"), { name: evil("name"), more: 0, prices: [Object.assign(bad("p"), { price: evil("35") })],
                                                             offers: [bad("o")], claims: [bad("c")] })] }));
  for (const s of ["name", "nq", "nz", "35", "pq", "pz", "oq", "oz", "cq", "cz"]) assert.ok(box.textContent.includes(evil(s)), s);
  assert.equal(box.querySelectorAll("img").length, 0);
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(web("goods.js").replace(/\/\*[\s\S]*?\*\//g, "")), "goods.js 里不许出现");
});

// ---- 整页接线 ----------------------------------------------------------------------------------

const RECAP = { id: "session-20261220-201403", started_at: "2026-12-20T20:14:03", duration_sec: 7500, complete: true,
                heard: { pct: 96 }, breaks: 2, captions: 410, alerts: 0, comments: 12, flash: { has_rounds: false } };
const OLDER = Object.assign({}, RECAP, { id: "session-20261219-201403", started_at: "2026-12-19T20:14:03" });
const ROWS = [RECAP, OLDER].map((r) => ({ id: r.id, started_at: r.started_at, duration_sec: 7500, complete: true }));
const HELLO = { type: "hello", config: { status: { state: "idle", detail: "" }, room_url: "https://www.tiktok.com/@luna_demo/live", version: "1.2.3" } };
const goods = (o) => Object.assign({ type: "goods", asked: RECAP.id, state: "idle", lines: 1843, error: null, progress: null, list: null }, o);
const sentOf = (page, type) => page.sent.filter((m) => m.type === type);
const sendsLines = (page) => page.el("goods-detail").children.map((p) => p.textContent);
const boxHidden = (page) => page.el("goods-box").classList.contains("hidden");
function openRecap() {
  const page = runDesktop("zh");
  page.push(HELLO);
  page.el("recap-head").click();
  page.push({ type: "recap", asked: "latest", list: ROWS, recap: RECAP });
  return page;
}

test("画好一场回顾才发 goods_get；回包来之前整块藏着，来了才露", () => {
  const page = runDesktop("zh");
  page.push(HELLO);
  assert.equal(boxHidden(page), true);
  page.el("recap-head").click();
  assert.equal(sentOf(page, "goods_get").length, 0, "回顾还没到，不知道是哪一场");
  page.push({ type: "recap", asked: "latest", list: ROWS, recap: RECAP });
  assert.deepEqual(sentOf(page, "goods_get"), [{ type: "goods_get", id: RECAP.id }]);
  assert.equal(boxHidden(page), true);
  page.push(goods());
  assert.equal(boxHidden(page), false);
  assert.deepEqual(sendsLines(page), G.goodsSendsLines(1843), "没有清单：不写「重新生成」");
  assert.equal(page.el("goods-make").textContent, "生成");
  assert.equal(page.el("goods-make").getAttribute("aria-label"), "生成商品清单");
  assert.equal(page.el("goods-status").textContent, "未生成");
  assert.equal(page.el("goods-lamp").className, "lamp");
  // 详情默认收着，点箭头才露
  const more = page.el("goods-more"), detail = page.el("goods-detail");
  assert.deepEqual([more, detail].map((el) => el.classList.contains("hidden")), [false, true]);
  more.click();
  assert.equal(detail.classList.contains("hidden"), false);
  assert.equal(page.el("goods-make").disabled, false);
  assert.equal(sentOf(page, "goods_make").length, 0);
});

test("没有场次、读不出回顾：不问，整块藏着；演示模式也藏着", () => {
  const page = runDesktop("zh");
  page.push(HELLO);
  page.el("recap-head").click();
  page.push({ type: "recap", asked: "latest", list: [], recap: null });
  assert.equal(sentOf(page, "goods_get").length, 0);
  assert.equal(boxHidden(page), true);
  const demo = openRecap();
  demo.push(goods({ state: "demo", lines: null, list: LIST }));
  assert.equal(boxHidden(demo), true);
  assert.equal(demo.el("goods-view").childNodes.length, 0);
});

test("goods_make 只从点击里发：点一下发一条、马上置灰；回包、换场次、重连都不发", () => {
  const page = openRecap();
  page.push(goods());
  const make = page.el("goods-make");
  make.click();
  assert.deepEqual(sentOf(page, "goods_make"), [{ type: "goods_make", id: RECAP.id }]);
  assert.equal(make.disabled, true, "点了先置灰");
  make.disabled = false;
  make.click();
  assert.equal(sentOf(page, "goods_make").length, 1, "等回包时再点也不发第二条");
  page.push(goods({ state: "working", progress: { done: 1, total: 4 } }));
  assert.equal(make.disabled, true);
  assert.equal(page.el("goods-status").textContent, "生成中 1/4");
  page.push(goods({ list: LIST }));
  assert.equal(make.disabled, false);
  assert.equal(make.textContent, "重新生成");
  assert.equal(page.el("goods-lamp").className, "lamp on");
  assert.deepEqual(sendsLines(page), G.goodsSendsLines(1843, true), "有了清单，详情里多「重新生成」那句");
  assert.equal(page.el("goods-status").textContent, "已生成");
  assert.equal(page.el("goods-view").querySelectorAll(".goods-item").length, 2);
  assert.match(page.el("goods-view").textContent, /生成于 .*12 月 23 日 11:20/);
  page.push(goods({ state: "failed", error: { code: "rate_limited", http: 429 }, list: LIST }));
  assert.equal(page.el("goods-status").textContent, "生成失败");
  assert.equal(page.el("goods-lamp").className, "lamp fail");
  assert.equal(page.el("goods-error-body").textContent, "Anthropic 返回错误（代码 429），可稍后重试。");
  assert.equal(make.textContent, "重试");
  assert.equal(page.el("goods-view").querySelectorAll(".goods-item").length, 2, "旧清单照画");
  page.el("recap-select").value = OLDER.id;
  page.el("recap-select").fire("change");
  page.push({ type: "recap", asked: OLDER.id, list: ROWS, recap: OLDER });
  page.push(HELLO);
  assert.equal(sentOf(page, "goods_make").length, 1);
});

test("app.js 里 goods_make 只有一处，就在 #goods-make 的点击处理函数里", () => {
  const src = web("app.js");
  assert.equal(src.split("goods_make").length - 1, 1);
  const at = src.indexOf("goods_make");
  const start = src.lastIndexOf("addEventListener(", at);
  assert.equal(src.slice(src.lastIndexOf("\n", start) + 1, start).trim(), "goodsMake.");
  const body = src.slice(start, src.indexOf("\n    });", start));
  assert.match(body, /^addEventListener\("click", function \(\) \{/);
  assert.ok(start + body.length > at, "不在点击处理函数里");
  assert.ok(!web("goods.js").includes("send("), "goods.js 不发消息");
});

test("asked 不是正画着的那一场：丢掉；换场次先清空旧清单，迟到的旧回包也不画", () => {
  const page = openRecap();
  page.push(goods({ asked: OLDER.id, list: LIST }));
  assert.equal(boxHidden(page), true, "别的场次的不露");
  page.push(goods({ list: LIST }));
  assert.equal(page.el("goods-view").querySelectorAll(".goods-item").length, 2);
  page.push(goods({ asked: OLDER.id, state: "missing" }));
  assert.equal(page.el("goods-status").textContent, "已生成", "别的场次的回包不画");
  page.el("recap-select").value = OLDER.id;
  page.el("recap-select").fire("change");
  assert.equal(boxHidden(page), true, "换场次马上收起");
  assert.equal(page.el("goods-view").childNodes.length, 0, "上一场的清单不留着");
  page.push(goods({ list: LIST }));
  assert.equal(boxHidden(page), true, "上一场迟到的回包");
  page.push({ type: "recap", asked: OLDER.id, list: ROWS, recap: OLDER });
  assert.deepEqual(sentOf(page, "goods_get").pop(), { type: "goods_get", id: OLDER.id });
  page.push(goods({ list: LIST }));
  assert.equal(boxHidden(page), true);
  page.push(goods({ asked: OLDER.id }));
  assert.equal(boxHidden(page), false);
});

test("发不出去：写一句没连接，按钮写「重试」、还能点；真断线时置灰，连回来按这一场的状态放开", () => {
  const page = openRecap();
  page.push(goods());
  page.offline();
  page.el("goods-make").click();
  assert.equal(sentOf(page, "goods_make").length, 0);
  assert.equal(page.el("goods-status").textContent, "程序未连接，操作未执行");
  assert.equal(page.el("goods-lamp").className, "lamp warn");
  assert.equal(page.el("goods-make").textContent, "重试");
  assert.equal(page.el("goods-make").disabled, false);
  page.closeSocket();
  assert.equal(page.el("goods-make").disabled, true, "断线时置灰");
  page.fire(700);                    // 重连
  page.push(HELLO);
  assert.equal(page.el("goods-make").disabled, false, "连回来放开");
  assert.equal(sentOf(page, "goods_get").length, 2, "没发出去的，连回来再问一次");
  page.push(goods());
  assert.equal(page.el("goods-status").textContent, "未生成", "「未连接」那句不留着");
  assert.equal(page.el("goods-make").textContent, "生成");
  page.closeSocket();
  page.fire(700);
  page.push(HELLO);
  assert.equal(sentOf(page, "goods_get").length, 2, "问过就不再多问");
  // 断线时置灰的那颗，放开前这一场已经变成正在整理（进度比 hello 先到）：不能跟着放开，不然能再发一份
  page.closeSocket();
  page.fire(700);
  page.push(goods({ state: "working", progress: { done: 1, total: 4 } }));
  page.push(HELLO);
  assert.equal(page.el("goods-make").disabled, true, "正在整理，连回来也不放开");
});

test("断线前正在整理：连回来再问一次（只读），按钮不会一直灰着；平时重连不多问", () => {
  const page = openRecap();
  page.push(goods({ state: "empty", lines: 0 }));
  let n = sentOf(page, "goods_get").length;
  page.push(HELLO);
  assert.equal(sentOf(page, "goods_get").length, n, "没在整理就不问");
  assert.equal(page.el("goods-make").disabled, true, "没有字幕的场次重连后也不能点");
  page.push(goods({ state: "working", progress: { done: 1, total: 4 } }));
  page.push(HELLO);
  assert.equal(sentOf(page, "goods_get").length, n + 1);
  assert.equal(page.el("goods-make").disabled, true);
  page.push(goods({ list: LIST }));
  assert.equal(page.el("goods-make").disabled, false);
});

test("问清单的消息刚发出就断线：连回来再问一次，不外发；拿到回包以后平时重连不多问", () => {
  const page = openRecap();
  const back = () => { page.closeSocket(); page.fire(700); page.push(HELLO); };
  assert.equal(sentOf(page, "goods_get").length, 1);
  back();
  assert.deepEqual(sentOf(page, "goods_get"), [{ type: "goods_get", id: RECAP.id }, { type: "goods_get", id: RECAP.id }]);
  assert.equal(boxHidden(page), true);
  page.push(goods());
  assert.equal(boxHidden(page), false);
  back();
  assert.equal(sentOf(page, "goods_get").length, 2, "拿到过回包就不再问");
  assert.equal(sentOf(page, "goods_make").length, 0);
});

test("没有字幕、读不出记录：说明和按钮都藏起来，只留状态那一句；换成别的状态露回来", () => {
  const page = openRecap();
  const hidden = () => ["goods-sends", "goods-more", "goods-make"].map((id) => page.el(id).classList.contains("hidden"));
  for (const [state, text] of [["empty", "无字幕"], ["missing", "无法读取记录"]]) {
    page.push(goods({ state, lines: state === "empty" ? 0 : null }));
    assert.deepEqual(hidden(), [true, true, true], state);
    assert.equal(boxHidden(page), false, state);
    assert.equal(page.el("goods-status").textContent, text);
    page.push(goods());
    assert.deepEqual(hidden(), [false, false, false], state + " 之后换成 idle");
    assert.equal(page.el("goods-status").textContent, "未生成");
  }
});

test("生成完写「已生成」，只成了一部分写「部分生成」、清单上面写成了几段", () => {
  const page = openRecap();
  const status = () => page.el("goods-status").textContent;
  page.push(goods({ list: LIST }));
  assert.equal(status(), "已生成", "打开一场早就生成好的");
  page.el("goods-make").click();
  assert.equal(status(), "生成中");
  page.push(goods({ state: "working", progress: { done: 1, total: 4 }, list: LIST }));
  assert.equal(status(), "生成中 1/4");
  page.push(goods({ list: LIST }));
  assert.equal(status(), "已生成");
  page.push(goods({ state: "working", progress: { done: 1, total: 4 }, list: LIST }));
  page.push(goods({ list: over({ made_at: "2026-12-24T07:00:00", parts: { done: 3, total: 4 } }) }));
  assert.equal(status(), "部分生成", "只成了一部分");
  assert.equal(page.el("goods-lamp").className, "lamp warn");
  assert.match(page.el("goods-view").textContent, / · 部分生成 3\/4/);
  page.push(goods({ state: "working", progress: { done: 1, total: 4 }, list: LIST }));
  page.push(goods({ list: over({ made_at: "2026-12-24T08:00:00" }) }));
  assert.equal(status(), "已生成");
  assert.equal(page.el("goods-lamp").className, "lamp on");
});

test("没成功：小字一直露着；详情收着，按钮能重试的只有箭头，要先去别处处理的写「详情」，一次只露一颗；换了一种就收起", () => {
  const page = openRecap();
  const el = (id) => page.el("goods-" + id);
  const shown = () => ["note", "steps", "steps-body", "error", "error-body"].filter((id) => !el(id).classList.contains("hidden"));
  const failed = (code, http) => goods({ state: "failed", error: { code, http } });
  page.push(goods());
  assert.deepEqual(shown(), [], "平时都没有");
  page.push(failed("timeout", null));
  assert.deepEqual(shown(), ["note", "error"]);
  assert.equal(el("make").textContent, "重试");
  assert.equal(el("note").textContent, "重试将重新计费");
  assert.equal(el("error").getAttribute("aria-label"), "详情：生成失败");
  el("error").click();
  assert.deepEqual(shown(), ["note", "error", "error-body"]);
  assert.equal(el("error-body").textContent, "Anthropic 未在时限内回应。");
  page.push(failed("timeout", null));
  assert.deepEqual(shown(), ["note", "error", "error-body"], "同一种状况重画，还开着");
  page.push(failed("refusal", null));
  assert.deepEqual(shown(), ["note", "error"], "换了一种：收起");
  page.push(failed("forbidden", 403));
  assert.deepEqual(shown(), ["steps"]);
  assert.equal(el("make").textContent, "生成");
  assert.equal(el("steps").getAttribute("aria-label"), "详情：生成失败，需检查密钥权限");
  page.push(goods({ state: "no_key" }));
  assert.deepEqual(shown(), ["note", "steps"]);
  assert.equal(el("note").textContent, "保存后字幕翻译也改用 Claude");
  el("steps").click();
  assert.deepEqual(shown(), ["note", "steps", "steps-body"]);
  assert.equal(el("steps-body").children.length, 3);
  page.push(goods({ list: LIST }));
  assert.deepEqual(shown(), []);
});

test("静态页：默认藏着、标题和按钮中英都有；goods.js 在 flash.js 之前；样式不另外上色、不闪、长字折行、清单能选中", () => {
  const html = web("index.html");
  assert.match(html, /<div id="goods-box" class="goods-box hidden">/);
  assert.ok(html.includes('data-en="Product List">商品清单</h4>'));
  const make = /<button id="goods-make"[^>]*>/.exec(html)[0];
  assert.ok(html.includes(make + "生成</button>"));
  for (const attr of ['data-en="Create"', 'aria-label="生成商品清单"', 'data-en-aria-label="Create Product List"']) assert.ok(make.includes(attr), attr);
  assert.ok(html.indexOf('id="recap-view"') < html.indexOf('id="goods-box"'));
  // 说明紧跟在标题、按钮那一行下面，清单在它后面；按钮的读屏说明就是它，不指到藏着的详情
  assert.ok(html.indexOf('id="goods-make"') < html.indexOf('id="goods-sends"') && html.indexOf('id="goods-sends"') < html.indexOf('id="goods-view"'));
  assert.ok(make.includes('aria-describedby="goods-note goods-sends"'));
  assert.ok(!/<span id="goods-sends"[^>]*hidden/.test(html), "发给谁、要钱那句一直露着");
  assert.match(html, /<script src="\/static\/goods\.js\?v=1"><\/script>\n {2}<script src="\/static\/flash\.js/);
  const rules = web("style.css").match(/^[^\n{}]*goods-[^{}]*\{[^}]*\}/gm);
  assert.ok(rules.length >= 12);
  for (const r of rules) assert.ok(!/critical|--red|--fail|attention|animation|nowrap|#[0-9a-f]{3}/i.test(r), r);
  assert.ok(rules.some((r) => /^\.goods-box \{[^}]*overflow-wrap: anywhere/.test(r)), "整块折行：状态行里也有照抄的长字");
  assert.ok(rules.some((r) => /^\.goods-view \{[^}]*-webkit-user-select: text; user-select: text;/.test(r)), "清单的字能选中、复制");
  // 状态空着时也不许 display: none 的活动区域，后来写进去的字读屏念不出来
  assert.ok(rules.includes(".goods-view:empty { display: none; }"));
  for (const r of rules.filter((r) => r.includes("#goods-status"))) assert.ok(!/display/.test(r), r);
  // 它用的是公用的一行（.ln、.ln-head、.ln-name、.ln-value）：那几条样式也不许在空着时把整格、整行藏掉
  const css = web("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const shared = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, sel, body]) =>
    sel.split(",").map((s) => [s.trim(), body])).filter(([s]) => /\.ln(?:-head|-name|-value)?(?![\w-])[^\s>+~]*$/.test(s));
  assert.ok(shared.length >= 6, "找得到公用一行的样式");
  // 唯一带 :empty 的那条只让空着的状态格不占基准宽，格子还在
  const narrowOnly = (s, body) => s === ".ln-value:empty" && body.trim() === "flex-basis: 0; padding: 0;";
  for (const [s, body] of shared) assert.ok((!/:empty/.test(s) || narrowOnly(s, body)) && !/display:\s*none|visibility:\s*hidden/.test(body), s + " {" + body + "}");
  assert.deepEqual(["goods-steps", "goods-make", "goods-error"].map((id) => html.indexOf('<button id="' + id + '"')).every((at, i, all) => at > (all[i - 1] || 0)), true,
                   "带字的详情在生成按钮左边，箭头在最右");
  assert.match(html, /<span id="goods-status" class="ln-value" role="status"><\/span>/);
  for (const id of ["goods-note", "goods-steps-body", "goods-error-body"]) assert.match(html, new RegExp('<div id="' + id + '" class="[\\w -]*hidden"></div>'), id);
});
