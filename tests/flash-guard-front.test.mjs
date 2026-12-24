// 闪购前端的四条保护（管钱、管直播）。页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs），中文、英文各跑一遍；
// 纯函数、渲染函数用 web/flash.js 本身。别的闪购前端测试看 tests/flash*.test.mjs、tests/home-flash-tile.test.mjs，这里只补它们没钉的四件：
//
//   1. 闪购的面板、首页卡片的展开区、顶栏小格里，能动手的只有「开始」「停止」「继续」「打开闪购助手」：
//      连 web/index.html 里静态写着的也查，也查 web/flash.js 渲染出来的节点；别的只许是看的（展开收起、「还有 N 个」）
//      和本程序自己的「停止时提醒」开关（只管本程序要不要出提示，不碰闪购助手）。
//      （静态那几条是按 HTML 文本和 flash.js 源码查的字样检查，挡不住存心绕的；渲染那条是真的把节点画出来再数。）
//   2. 只有截止时间（cutoff_ms）、没有批准在等时，顶栏小格和首页卡片都不变成「需处理」。
//   3. 闪购面板关着时到的拉起结果句子（notice，where=flash），顶栏小格和首页卡片不变色。
//   4. 「开始」武装着（第一下点过、等第二下）时开始键被藏起来，再回到能开始的状态，武装已经作废：6 秒内单击一下只发 arm、不发 fire。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadDesktop, hello, web, T as BASE_SEC } from "./desktop-page.mjs";
import { homePage, calm, flashIdle, hiddenNow } from "./home-helpers.mjs";
import { makeFlashDoc, makeEls, st } from "./flash-fixtures.mjs";

const require = createRequire(import.meta.url);
const F = require("../web/flash.js");

// ================= 1d：能动手的只有四个 =================

// 闪购占的三块地方：顶栏小格 #flash-btn、首页「闪购」卡片 #flash-tile-card（含展开区 #flash-area）、整列面板那一格 #flash-cell（含 #flash-panel）
const SCOPE_ROOTS = ["flash-btn", "flash-tile-card", "flash-cell"];
// 替人按闪购助手上的按钮：开始、停止、继续，和「打开闪购助手」（文字按钮、标题行里的图标、首页的图标是同一个动作）
const ACTION_IDS = ["flash-start", "flash-stop", "flash-resume", "flash-open", "flash-open-icon", "flash-open-home"];
// 只管本程序自己的显示：顶栏小格、卡片按钮（展开收起）、标题行的箭头、「还有 N 个」、展开详情的几颗箭头（web/detail.js）。打开时会发 flash_find：后端只看文件系统
// 再找一次闪购助手装在哪，不连 9334、不拉起（app/pipeline_flash.py 的 _flash_find）
const VIEW_ONLY_IDS = ["flash-btn", "flash-tile", "flash-toggle", "flash-more", "flash-helper-more", "flash-remind-more",
                       "flash-ctl-note-more", "flash-note-more", "flash-desc-more"];
// 本程序自己的设置：闪购停摆时要不要在窗口顶部出一条提醒（发 set_flash_remind，不发 flash_control）
const OWN_SETTING_IDS = ["flash-remind-toggle"];
const ALLOWED_IDS = [...ACTION_IDS, ...VIEW_ONLY_IDS, ...OWN_SETTING_IDS];

const VOID_TAGS = new Set(["input", "br", "img", "hr", "meta", "link", "source", "wbr", "col", "area", "base", "embed", "track", "param"]);
const INTERACTIVE_TAGS = new Set(["button", "a", "input", "select", "textarea", "form", "summary"]);
const INTERACTIVE_ROLE = /\srole="(button|link|switch|checkbox|radio|menuitem|tab|option|textbox|combobox|slider)"/;

/** 闪购三块地方里所有「能动手」的节点：按钮、链接、输入、有 role、有 on* 处理、可聚焦（tabindex 非负）的。返回 [{tag, id}]，没有 id 的 id 是 null。 */
function interactiveInFlashScope(html) {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[\s\S]*?<\/script>/g, "")
    .replace(/<style\b[\s\S]*?<\/style>/g, "");
  const found = [];
  const stack = [];                        // {tag, scope}
  const scan = body.slice(body.indexOf("<body"));
  const re = /<(\/?)([a-zA-Z][\w-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let m;
  while ((m = re.exec(scan))) {
    const [, close, rawTag, attrs] = m;
    const tag = rawTag.toLowerCase();
    if (close) {
      for (let i = stack.length - 1; i >= 0; i--) if (stack[i].tag === tag) { stack.length = i; break; }
      continue;
    }
    const idm = /\sid="([^"]+)"/.exec(" " + attrs);
    const id = idm ? idm[1] : null;
    const scope = stack.some((s) => s.scope) || SCOPE_ROOTS.includes(id);
    const a = " " + attrs;
    const tabbable = /\stabindex="(0|[1-9]\d*)"/.test(a);
    if (scope && (INTERACTIVE_TAGS.has(tag) || INTERACTIVE_ROLE.test(a) || /\son[a-z]+\s*=/.test(a) || /\scontenteditable/.test(a) || tabbable)) {
      found.push({ tag, id });
    }
    if (VOID_TAGS.has(tag) || /\/\s*$/.test(attrs)) continue;
    stack.push({ tag, scope });
  }
  return found;
}
const offenders = (found) => found.filter((f) => !(f.id && ALLOWED_IDS.includes(f.id))).map((f) => "<" + f.tag + (f.id ? " id=" + f.id : "") + ">");

test("1d 静态：web/index.html 里闪购的三块地方，能动手的只有开始、停止、继续、打开，加看的几颗和提醒开关（字样检查，挡不住存心绕的）", () => {
  const html = web("index.html");
  const found = interactiveInFlashScope(html);
  const ids = found.map((f) => f.id);
  // 防空转：六个动作的按钮、卡片按钮、提醒开关都扫到了，不然是扫描没走进闪购的那几块
  for (const id of [...ACTION_IDS, ...VIEW_ONLY_IDS, ...OWN_SETTING_IDS]) assert.ok(ids.includes(id), "扫描没找到 #" + id + "：检查本身坏了，或者页面改了名");
  for (const id of ACTION_IDS) assert.equal(found.find((f) => f.id === id).tag, "button", "#" + id + " 应该是 button");
  assert.deepEqual(offenders(found), [], "闪购的面板、卡片、小格里多了别的能动手的东西：只许开始、停止、继续、打开闪购助手");
  // 检查本身会不会红：往闪购三块地方里各塞一个别的，都要被抓到；塞在闪购外面的不算（不是整页都查）
  const put = (before, extra) => { assert.ok(html.includes(before), "页面里找不到插入点 " + before); return html.replace(before, extra + before); };
  assert.deepEqual(offenders(interactiveInFlashScope(put('<span id="flash-note"', '<button id="flash-approve-all" type="button">批准</button>'))),
                   ["<button id=flash-approve-all>"], "面板里多一个按钮要红");
  assert.deepEqual(offenders(interactiveInFlashScope(put('<ul id="flash-products"', '<a href="#">x</a>'))), ["<a>"], "面板里多一个没有 id 的链接要红");
  assert.deepEqual(offenders(interactiveInFlashScope(put('<div id="flash-remind-body"', '<span id="flash-x" role="button">x</span>'))),
                   ["<span id=flash-x>"], "卡片展开区里多一个 role=button 要红");
  assert.deepEqual(offenders(interactiveInFlashScope(put('<p id="flash-version"', '<p id="flash-y" onclick="go()"></p>'))),
                   ["<p id=flash-y>"], "面板里多一个带 onclick 的要红");
  assert.deepEqual(offenders(interactiveInFlashScope(put('<section id="flash-cell"', '<button id="elsewhere" type="button">x</button>'))), [],
                   "闪购外面的按钮不归这条管");
});

/** 去掉注释，字符串里的 // 和引号照旧留着（同 tests/flash.test.mjs 的 stripJsComments）。 */
function stripJsComments(src) {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (c === "/" && d === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && d === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? src.length : e + 2; continue; }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}
// flash.js 造节点只有两条路：doc.createElement / createElementNS，和它自己的 flashEl(doc, 标签, …)
const MAKES_CONTROL = /(?:createElement(?:NS)?|flashEl)\(\s*(?:[^,()]*,\s*)?["'](?:button|a|input|select|textarea|form)["']/i;

/** 展开详情的箭头（web/detail.js attach 造的）：只管一段字的展开、收起，不发任何东西。认得死一点：上面没有字，只有一个点击处理，
 * 指着的就是同一行里的 .dtl-body */
function isDetailArrow(n) {
  const row = n.parentNode && n.parentNode.parentNode;
  return n.tagName === "BUTTON" && n.classList.contains("dtl-btn") && n.textContent === "" && !n.hasAttribute("onclick") &&
    Object.keys(n.listeners).join() === "click" && n.listeners.click.length === 1 && !!row && n.hasAttribute("aria-expanded") &&
    row.children.some((c) => c.classList.contains("dtl-body") && c.getAttribute("id") === n.getAttribute("aria-controls"));
}

const HANDLER = /\baddEventListener\b|\.on[a-z]+\s*=(?!=)/;

test("1d 源码：web/flash.js 里不造按钮、链接、输入（字样检查，挡不住存心绕的）", () => {
  const code = stripJsComments(web("flash.js"));
  assert.ok(/flashEl\(\s*doc,\s*["'](?:div|span|p|li)["']/.test(code), "防空转：flash.js 里应该认得到 flashEl(doc, \"span\", …) 这类造节点的写法，不然这条没读到代码");
  assert.ok(!MAKES_CONTROL.test(code), "web/flash.js 里造了按钮、链接或输入：" + (MAKES_CONTROL.exec(code) || [""])[0]);
  // 渲染出来的节点上挂点击处理：flash.js 现在一处 addEventListener、.onxxx = 都没有，加了就是要让谁能点
  assert.ok(!HANDLER.test(code), "web/flash.js 里挂了事件处理：" + (HANDLER.exec(code) || [""])[0]);
  assert.ok(HANDLER.test("el.addEventListener('click', f);") && HANDLER.test("li.onclick = function () {};") && !HANDLER.test("if (a.online === b) {}"),
            "检查本身：该认出 addEventListener 和 .onclick =，不误报比较");
  // 检查本身会不会红
  assert.ok(MAKES_CONTROL.test('var b = doc.createElement("button");'), "该认出 createElement(\"button\")");
  assert.ok(MAKES_CONTROL.test("var a = doc.createElementNS(NS, 'a');"), "该认出 createElementNS(NS, 'a')");
  assert.ok(MAKES_CONTROL.test('var b = flashEl(doc, "button", "x");'), "该认出 flashEl(doc, \"button\")");
  assert.ok(!MAKES_CONTROL.test('var s = flashEl(doc, "span", "button");'), "span 不算，第三个参数是类名");
});

test("1d 渲染：各种状态下把闪购面板画出来，里面（除了页面上本来就有的「还有 N 个」、展开详情的箭头）一个按钮、链接、输入、点击处理都没有", () => {
  const NOW = Date.UTC(2026, 9, 27, 21, 36, 10);
  const base = (extra = {}) => st(Object.assign({ attention: [], alerts: [], stuck_count: 0 }, extra));
  const states = {
    "运行中、没事": base({ running: true }),
    "没在运行": base({ running: false, paused_reason: "not_started" }),
    "商品卡住": st(),
    "批准在等加截止时间": base({ running: true, approvals_pending: 2, attention: ["paused"], paused_reason: "awaiting_approval", cutoff_ms: NOW + 3600e3 }),
    "点了不批准而暂停": base({ running: true, attention: ["paused"], paused_reason: "user_interaction" }),
    "连不上": { conn: "unreachable", stale: false, products: [], alerts: [], attention: [], control: null },
    "读不出": { conn: "bad_response", stale: false, products: [], alerts: [], attention: [], control: null },
    "要等开始生效": base({ running: false, control: { action: "start", phase: "waiting" } }),
  };
  let drawn = 0;
  for (const [name, state] of Object.entries(states)) {
    const doc = makeFlashDoc();
    const els = makeEls(doc);
    els.approve = doc.createElement("div");
    els.cutoff = doc.createElement("div");
    F.renderFlashPanel(doc, els, state, { now: NOW, expanded: true, unread: [], gated: false });
    const nodes = Object.entries(els).filter(([k]) => k !== "more").flatMap(([, el]) => el.descendants());
    drawn += nodes.length;
    const bad = nodes.filter((n) => !isDetailArrow(n) && (["BUTTON", "A", "INPUT", "SELECT", "TEXTAREA", "FORM", "SUMMARY"].includes(n.tagName)
      || Object.keys(n.listeners).length > 0 || n.hasAttribute("onclick") || n.hasAttribute("role") && /button|link|switch|checkbox/.test(n.getAttribute("role"))));
    assert.deepEqual(bad.map((n) => n.tagName), [], name + "：画出来的面板里有能动手的节点");
  }
  assert.ok(drawn > 40, "防空转：8 种状态一共只画出 " + drawn + " 个节点，渲染没真的走起来");
});

// ================= 2、3：顶栏小格和首页卡片不变成「需处理」 =================

// 「要处理」的样子：顶栏小格 #flash-btn 带 attn、data-tone=attn；卡片 #flash-tile 和两盏灯带 warn
const cls = (page, id, c) => page.el(id).classList.contains(c);
const isAttn = (page) => ({
  chip: cls(page, "flash-btn", "attn") || page.el("flash-btn").getAttribute("data-tone") === "attn",
  tile: cls(page, "flash-tile", "warn"),
  tileLamp: cls(page, "flash-tile-lamp", "warn"),
  dockLamp: cls(page, "flash-lamp", "warn"),
});
const NOT_ATTN = { chip: false, tile: false, tileLamp: false, dockLamp: false };
const ALL_ATTN = { chip: true, tile: true, tileLamp: true, dockLamp: true };

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";
  const T = (zh, en) => (lang === "en" ? en : zh);
  const pages = [["首页", {}], ["直播中", { live: true }]];

  for (const [where, opts] of pages) {
    test(name("16i 只有截止时间、没有批准在等（" + where + "）：顶栏小格和首页卡片都不变要处理；真有批准在等才变"), () => {
      const cutoff = BASE_SEC * 1000 + 3 * 3600e3;                      // 页面假时钟（desktop-page.mjs 的 T 秒）之后 3 小时
      const only = calm({ running: true, cutoff_ms: cutoff, approvals_pending: 0 });
      const page = homePage(lang, { flash_sale: only }, opts);
      // 防空转：截止那一句真的画出来了（#flash-cutoff 没藏、有字），页面也没有批准在等
      assert.ok(!hiddenNow(page, "flash-cutoff") && page.el("flash-cutoff").textContent.length > 0, "截止时间那一句没画出来");
      assert.ok(hiddenNow(page, "flash-approve"), "不该有等批准那一句");
      assert.ok(!hiddenNow(page, "flash-tile-card") && !hiddenNow(page, "flash-btn"), "小格和卡片都该露着");
      assert.deepEqual(isAttn(page), NOT_ATTN, "只有截止时间：小格、卡片、灯都不该变成要处理");
      // 前提的另一半：同一个页面，真有批准在等就会变（不然上面的「不变」说明不了什么）
      page.push(Object.assign({ type: "flash_sale" },
        calm({ running: true, cutoff_ms: cutoff, approvals_pending: 2, attention: ["paused"], paused_reason: "awaiting_approval" })));
      assert.ok(!hiddenNow(page, "flash-approve"), "批准在等那一句该出来");
      assert.deepEqual(isAttn(page), ALL_ATTN, "批准在等：小格、卡片、灯都该变成要处理");
      page.push(Object.assign({ type: "flash_sale" }, only));
      assert.deepEqual(isAttn(page), NOT_ATTN, "批准处理完、只剩截止时间：退回平静");
    });

    test(name("1d 页面运行时（" + where + "）：app.js 往顶栏小格、首页卡片里写的东西里，没有按钮、链接、输入、带监听的节点"), () => {
      const page = homePage(lang, { flash_sale: calm() }, opts);
      const staticIds = new Set([...web("index.html").matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
      const scopeIds = [...staticIds].filter((id) => id.startsWith("flash-"));
      const states = [calm(), calm({ attention: ["paused"], paused_reason: "awaiting_approval", approvals_pending: 2 }),
                      calm({ attention: ["paused"], paused_reason: "user_interaction" }), flashIdle(), st()];
      let seen = 0;
      for (const state of states) {
        page.push(Object.assign({ type: "flash_sale" }, state));
        for (const id of scopeIds) {
          const nodes = page.el(id) ? page.el(id).descendants() : [];
          seen += nodes.length;
          const bad = nodes.filter((n) => !staticIds.has(n.id) && !isDetailArrow(n) && (["BUTTON", "A", "INPUT", "SELECT", "TEXTAREA", "FORM", "SUMMARY"].includes(n.tagName)
            || Object.keys(n.listeners).length > 0 || n.hasAttribute("onclick") || /button|link|switch|checkbox/.test(n.getAttribute("role") || "")));
          assert.deepEqual(bad.map((n) => n.tagName), [], "#" + id + " 里运行时多出了能动手的节点");
        }
      }
      assert.ok(seen > 20, "防空转：5 种状态一共只看到 " + seen + " 个运行时节点，页面没真的画出东西");
    });

    test(name("26d 闪购面板关着时到的拉起结果句子（" + where + "）：顶栏小格和首页卡片不变色；指令没成的结果才会让它们变"), () => {
      const page = homePage(lang, { flash_sale: calm() }, opts);
      assert.ok(hiddenNow(page, "flash-panel"), "前提：闪购面板是关着的");
      assert.deepEqual(isAttn(page), NOT_ATTN, "前提：一开始是平静的");
      const lines = [T("正在打开闪购助手…", "Opening Flash Sale Helper…"),
                     T("闪购助手没能打开：专用 Chrome 起不来。", "Flash Sale Helper didn’t open: the dedicated Chrome wouldn’t start."),
                     T("闪购助手已经开着。", "Flash Sale Helper is already open.")];
      for (const text of lines) {
        page.push({ type: "notice", text, where: "flash" });
        assert.equal(page.el("flash-note").textContent, text, "句子写进了闪购面板里那一行（只是没人看）");
        assert.ok(hiddenNow(page, "flash-panel"), "面板还关着");
        assert.deepEqual(isAttn(page), NOT_ATTN, "关着时到的拉起句子：" + text);
      }
      // notice 这条路本来不重画：有人在那里顺手置「没看过」时，要等下一份状态到了重画才露出来。所以先推一份平静的状态
      // （走 applyFlashConfig → paintFlash），再看一次
      page.push(Object.assign({ type: "flash_sale" }, calm()));
      assert.deepEqual(isAttn(page), NOT_ATTN, "拉起句子到过之后再来一份平静的状态：小格、卡片仍不该变色");
      // 前提的另一半：同样关着的面板，指令没成的结果（flash_control_result）到了，会让小格和卡片变（不然上面的「不变」说明不了什么）
      page.push({ type: "flash_control_result", action: "start", ok: false, error: "not_confirmed" });
      assert.deepEqual(isAttn(page), ALL_ATTN, "指令没成的结果：关着的面板也要让小格、卡片变成要处理");
    });
  }

  // ================= 4：「开始」武装作废 =================

  const idle = (extra = {}) => calm(Object.assign({ running: false, paused_reason: "not_started" }, extra));
  const sentCtl = (page) => page.sent.filter((m) => m.type === "flash_control");
  const hid = (page, id) => page.el(id).classList.contains("hidden");

  test(name("76a 「开始」武装着时它被藏起来（开始运行了），再回到没在运行：武装已经作废，6 秒内单击一下只发 arm、不发 fire"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: idle(), flash_start_enabled: true });
    page.el("flash-btn").click();
    const start = page.el("flash-start");
    const ARMED = T("确认开始", "Confirm Start");
    start.click();                                                       // 第一下：武装
    assert.equal(start.textContent, ARMED, "前提：第一下点过，按钮写「确认开始」");
    assert.deepEqual(sentCtl(page).map((m) => m.step), ["arm"], "前提：只发了 arm");
    page.advance(100);
    page.push(Object.assign({ type: "flash_sale" }, calm({ running: true })));   // 开始生效了：开始键藏起来、停止顶上来
    assert.ok(hid(page, "flash-start") && !hid(page, "flash-stop"), "前提：开始键藏起来了，露着的是停止");
    page.advance(100);
    page.push(Object.assign({ type: "flash_sale" }, idle()));                   // 又停了：开始键回来
    assert.ok(!hid(page, "flash-start") && !start.disabled, "前提：开始键回来了、能点");
    assert.equal(start.textContent, T("开始", "Start"), "开始键回来时武装已经作废，写回「开始」");
    assert.equal(start.dataset.confirm, undefined, "红字红边的武装样子也没了");
    page.advance(1600);                                                  // 过了「刚换键 1.5 秒不收点击」；离第一下 1.8 秒，在 0.4–6 秒之间
    start.click();
    assert.deepEqual(sentCtl(page).filter((m) => m.step === "fire"), [], "离第一下 1.8 秒的单击不能当第二下发 fire");
    assert.deepEqual(sentCtl(page).map((m) => m.step), ["arm", "arm"], "这一下重新从第一下算");
    assert.notEqual(sentCtl(page)[1].id, sentCtl(page)[0].id, "新的一下是新编号");
    assert.equal(start.textContent, ARMED, "重新武装");
  });
}
