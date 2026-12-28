// 闪购浮层（web/flash.js）测试共用的数据和假 DOM：tests/flash.test.mjs、flash.en.test.mjs、flash-button.test.mjs。
// 不是测试文件（不以 .test.mjs 结尾，`node --test tests/*.test.mjs` 不会把它当用例跑）。
//
// SAMPLE 是推给页面的那份状态（hello 的 config.flash_sale、type:"flash_sale" 消息，形状见 docs/flash-status-contract.md 和 app/flash_sale.py 的 normalize），
// 由闪购助手接口契约的虚构样例 status-sample-running.json 规整而来：时间换成毫秒，product_id → id，
// 丢掉 shop、page_version；已停止的那个商品标成 stuck（后端计满 60 秒以后的样子），attention 是 ["stuck"]，
// 另带后端的 products_total、stuck_count（「显示其余 N 个」按商品表的长度算，卡住的个数按 stuck 数；products_total 只在
// 比商品表长时进「商品」那一行分项里的「未列出 n」）。记录里那条 ❌ 开头的 warn 是「没看过的问题记录」。商品顺序照契约样例：前端会再排一次。
// 这份和后端 StatusTracker 对契约样例 running.json 的输出（计满 60 秒后）逐字段相同、只差商品顺序：
// tests/test_flash_sale.py 的 test_the_node_fixture_is_what_the_tracker_sends 钉着，两边改了形状哪一边都会红。
import { readFileSync } from "node:fs";
import { FakeEl, makeDoc } from "./guard-dom.mjs";

export const SAMPLE = JSON.parse(readFileSync(new URL("./fixtures/flash_sale/message-running.json", import.meta.url), "utf8"));

// 后端 app/flash_sale.py 和 web/flash.js 各有一份、必须一字不差的规则（等续开、排序、指令生效、开始后的过渡）：
// tests/test_flash_sale.py 测后端，tests/flash-control.test.mjs 测前端，两边吃这同一张表
export const SHARED = JSON.parse(readFileSync(new URL("./fixtures/flash_sale/shared-rules.json", import.meta.url), "utf8"));

// 渲染函数只许用 textContent：假 DOM 上 innerHTML 一碰就抛
Object.defineProperty(FakeEl.prototype, "innerHTML", { set() { throw new Error("flash.js 不许用 innerHTML"); } });

export function makeFlashDoc() {
  return Object.assign(makeDoc(), { createElementNS: (_, tag) => new FakeEl(tag) });
}

/** renderFlashPanel 要的那几个节点（index.html #flash-panel 里的同名节点；approve、cutoff 两个盒子要的测试自己加）。 */
export function makeEls(doc) {
  const els = {};
  for (const k of ["state", "helperRow", "helperLamp", "helperSr", "helperValue", "helperSub", "helperMore", "helperDetail",
                   "detail", "summary", "products", "more", "alertsTitle", "alertsLamp", "alertsSr", "alertsNew", "alertsMore",
                   "alerts", "version"]) {
    els[k] = doc.createElement(k === "products" ? "ul" : k === "alerts" ? "ol" : k === "helperMore" || k === "alertsMore" ? "button" : "div");
  }
  els.helperMore.classList.add("hidden");       // 页面里写死的那颗也带着 hidden：有详情才露
  return els;
}

/** 一句话那种行的几个节点（web/flash.js flashPaintMsg，index.html 的 #flash-ctl-note、#flash-note、#flash-desc 三行；app.js flashBox）。 */
export function makeBox(doc) {
  const box = { row: doc.createElement("div"), lamp: doc.createElement("span"), text: doc.createElement("span"),
                more: doc.createElement("button"), detail: doc.createElement("div") };
  for (const k of ["row", "text", "more"]) box[k].classList.add("hidden");
  return box;
}
/** renderFlashControls 要的那几个节点。 */
export function makeCtlEls(doc) {
  const els = { note: makeBox(doc), desc: makeBox(doc) };
  for (const k of ["start", "stop", "resume"]) (els[k] = doc.createElement("button")).classList.add("hidden");
  return els;
}
const ATTN_SR = /(（提醒）| \(warning\))$/;
/** 那一行画出来是什么：藏着是 null，不然 {text, tone, detail, srOnly, open}。tone 是圆点的类（"" 灰，null 没有圆点）。
 * 黄灯的字尾带一截只给读屏听的「（提醒）」：有没有和灯对不上就抛，对得上时 text 里去掉它（写的是看得见的字）。
 * x 是 makeBox 的盒子，或者整页（有 el(id)）加 id */
export function msgOf(x, id) {
  const g = (k, tail) => (id ? x.el(id + tail) : x[k]);
  const has = (el, c) => el.classList.contains(c);
  const row = g("row", "-row"), text = g("text", ""), lamp = g("lamp", "-lamp"), more = g("more", "-more"), body = g("detail", "-detail");
  if (has(row, "hidden") !== has(text, "hidden")) throw new Error("整行和文字的显隐对不上");
  if (has(row, "hidden")) return null;
  const tone = has(lamp, "hidden") ? null : lamp.className.replace(/^lamp ?/, ""), last = text.children[text.children.length - 1];
  if ((tone === "warn") !== !!(last && has(last, "sr-only") && ATTN_SR.test(last.textContent))) throw new Error("黄灯和读屏的「（提醒）」对不上：" + text.textContent);
  return { text: text.textContent.replace(ATTN_SR, ""), tone,
           detail: has(more, "hidden") ? [] : body.children.map((p) => p.textContent), srOnly: has(row, "sr-only"),
           open: more.getAttribute("aria-expanded") === "true" };
}

const part = (el, cls) => el.descendants().find((n) => n.classList.contains(cls)) || null;
/** 标准的一行（web/detail.js statusLine 画的）拆开看：{name, value, tone, detail, open}。detail 是展开才看得到的字（没有是 ""），
 * open 是展开着没有（没有箭头是 null）。el 是那一行，或者只装着这一行的盒子（#flash-approve、#flash-cutoff） */
export function rowOf(el) {
  const row = el.classList.contains("ln") ? el : el.children[0];
  if (!row || !row.classList.contains("ln")) return null;
  const body = part(row, "dtl-body"), more = part(row, "dtl-btn");
  return { name: part(row, "ln-name").childNodes[0].textContent, value: part(row, "ln-value").textContent,
           tone: part(row, "lamp").className.replace(/^lamp ?/, ""), detail: body ? body.textContent : "",
           open: more ? more.getAttribute("aria-expanded") === "true" : null };
}
/** 「名称：状态」（英文是 Name: value）；没有名称的一句原样 */
export const rowText = (el) => { const r = rowOf(el); return r ? r.name + (globalThis.UI_LANG === "en" ? ": " : "：") + r.value : el.textContent; };
/** 「闪购助手」那一行。x 是 makeEls 的 els，或者整页（有 el(id)）：{shown, value, tone, sub, detail, open} */
export function helperOf(x) {
  const g = (k, id) => (typeof x.el === "function" ? x.el(id) : x[k]);
  const no = (el) => el.classList.contains("hidden");
  const sub = g("helperSub", "flash-helper-sub"), more = g("helperMore", "flash-helper-more"), body = g("helperDetail", "flash-helper-detail");
  return { shown: !no(g("helperRow", "flash-helper-row")), value: g("helperValue", "flash-helper-value").textContent,
           tone: g("helperLamp", "flash-helper-lamp").className.replace(/^lamp ?/, ""), sub: no(sub) ? "" : sub.textContent,
           detail: no(more) ? [] : body.children.map((p) => p.textContent), open: more.getAttribute("aria-expanded") === "true" };
}

/** 「最近记录」那一行：没有记录时整行不出，是 null；不然 {value, tone, open}。tone 是 null 就没有圆点。x 同 helperOf */
export function alertsRowOf(x) {
  const g = (k, id) => (typeof x.el === "function" ? x.el(id) : x[k]);
  const row = g("alertsTitle", "flash-alerts-title"), open = g("alertsMore", "flash-alerts-more").getAttribute("aria-expanded") === "true";
  if (row.classList.contains("hidden")) return null;
  if (g("alerts", "flash-alerts").classList.contains("hidden") === open) throw new Error("箭头和记录的显隐对不上");
  return { value: g("alertsNew", "flash-alerts-new").textContent, open,
           tone: row.classList.contains("flash-plain") ? null : g("alertsLamp", "flash-alerts-lamp").className.replace(/^lamp ?/, "") };
}

/** 一个商品（字段照 SAMPLE），extra 盖在上面。 */
export const product = (state, extra = {}) => Object.assign({ id: "1000000000000000099", title: "Test Item (Fictional)", state,
  round: null, ends_ms: null, next_ms: null, stock_left: null, stock_total: null, renewals: 0, enabled: true, checked: null, stuck: false }, extra);

// 「不自动续开」那句写不写（flash.js flashAutoRenewOff）：tests/flash.test.mjs、flash.en.test.mjs 各测一遍。只有前端有这条规则，
// 所以不放 shared-rules.json。fields 里没写 checked 的就是没有这个键（0.9.x），autoRenewProduct 会把默认的 null 删掉。
export const AUTO_RENEW_OFF = [
  { why: "取消了勾选", fields: { checked: false, enabled: false }, off: true },
  { why: "面板上的勾为准，哪怕 enabled 是 true", fields: { checked: false, enabled: true }, off: true },
  { why: "勾着", fields: { checked: true, enabled: true }, off: false },
  { why: "0.10.0 没动过、还没闪购：打着勾，enabled 却是 false，不能说不自动续开", fields: { checked: true, enabled: false }, off: false },
  { why: "0.9.x 没有这个键：enabled=true 不写", fields: { enabled: true }, off: false },
  { why: "0.9.x 没有这个键：enabled=false 才写", fields: { enabled: false }, off: true },
  { why: "没有这个键、enabled 也读不出：不写", fields: { enabled: null }, off: false },
  { why: "checked 是 null：退回老规则", fields: { checked: null, enabled: true }, off: false },
  { why: "checked 是 null：退回老规则", fields: { checked: null, enabled: false }, off: true },
  ...[0, 1, "", "false", "true", {}, []].flatMap((checked) => [
    { why: "checked 不是布尔：退回老规则，" + JSON.stringify(checked), fields: { checked, enabled: true }, off: false },
    { why: "checked 不是布尔：退回老规则，" + JSON.stringify(checked), fields: { checked, enabled: false }, off: true },
  ]),
];

/** 表里一行对应的商品：stopped，别的字段照 product()；fields 里没写 checked 就删掉这个键。 */
export function autoRenewProduct(fields) {
  const p = product("stopped", fields);
  if (!("checked" in fields)) delete p.checked;
  return p;
}

/** SAMPLE 的一份深拷贝，extra 盖在上面。样例的版本是 0.7.2，太旧、不能从这里控制（页面会多一行「控制功能　需要更新」）：
 * 这里换成带控制接口的 0.9.0；要看旧版的样子，extra 里写 app_version。 */
export const st = (extra = {}) => Object.assign(JSON.parse(JSON.stringify(SAMPLE)), { app_version: "0.9.0" }, extra);

export const NOW = Date.UTC(2026, 9, 27, 21, 36, 10);            // 样例 updated_at 之后 3 秒
