globalThis.UI_LANG = "en";   // 必须在 require 之前：web/i18n.js 加载时读一次（node --test 每个文件一个进程）
// 顶栏「闪购」浮层的英文（web/flash.js）。中文断言在 tests/flash.test.mjs。
// 术语见 `tests/i18n_terms.tsv`（闪购、商品后台、专用 Chrome、验证码、登录（动作）、第 n 轮；Flash Sale、LIVE Manager、dedicated Chrome、
// CAPTCHA、sign in、renew、round）；状态写 sentence case，按钮和小标题 Title Case（tests/i18n_rules.py 的 R14）；
// 数字和单位之间一个空格（15 sec、1 min，tests/i18n_rules.py 的 R16）；
// 带数的句子用 LN 分单复数。每一句都不许剩中文、不许有没填的占位符，也不许出现 EN_LABELS 的标签词。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { SAMPLE, NOW, makeFlashDoc, makeEls, product, st, AUTO_RENEW_OFF, autoRenewProduct, rowOf, rowText, helperOf } from "./flash-fixtures.mjs";

const require = createRequire(import.meta.url);
const F = require("../web/flash.js");

const CJK = /[　-〿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;
// 同 tests/i18n_rules.py 的 EN_LABELS（全仓英文都查）
const EN_LABELS = /\b(age|aged|age[- ]restrict\w*|rate[- ]?limit\w*|throttl\w*|ban(s|ned)?\b(?![- ]terms?)|block(ed|ing|s)?|restrict\w*)\b/i;
function english(text) {
  assert.equal(typeof text, "string");
  assert.ok(!CJK.test(text), "英文里还有中文：" + text);
  assert.ok(!/\{\w*\}/.test(text), "有没填的占位符：" + text);
  assert.ok(!EN_LABELS.test(text), "标签词：" + text);
  return text;
}
const calm = (extra = {}) => st(Object.assign({ attention: [], products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) },
                                              extra));
const visible = (el) => !el.classList.contains("hidden");
const lines = (state, unread = 0) => F.flashLines(state, unread).map(F.flashLineText);

const RUN = "Flash Sale Helper: Running";

test("语言确实是英文（不然下面全是空转）", () => {
  assert.equal(require("../web/i18n.js").UI_LANG, "en");
});

test("页面状态、暂停原因、商品状态的英文", () => {
  assert.equal(F.flashPageText("no_page"), "Not open");
  assert.equal(F.flashPageText("login_required"), "Signed out");
  assert.equal(F.flashPageText("loading"), "Loading…");
  assert.equal(F.flashPageText("no_list"), "Buy now list not showing");
  assert.equal(F.flashPageText("captcha"), "CAPTCHA required");
  assert.equal(F.flashPageText("error"), "Can’t read");
  assert.equal(F.flashPausedText("not_started"), "Not started");
  assert.equal(F.flashPausedText("awaiting_approval"), "Confirmation needed");
  for (const code of ["user_interaction", "captcha", "error"]) assert.equal(F.flashPausedText(code), "Paused");
  assert.deepEqual(["not_started", "awaiting_approval", "user_interaction", "captcha", "error"].map(F.flashPausedSub),
                   ["", "No automatic renewals until handled", "No automatic renewals while paused", "No automatic renewals while paused",
                    "Repeated failures, no automatic renewals while paused"]);
  assert.deepEqual(["no_page", "login_required", "loading", "no_list", "captcha", "error"].map(F.flashPageDetail), [
    ["Open LIVE Manager in the dedicated Chrome to enable Start."], ["Sign in to TikTok in the dedicated Chrome to continue."], [],
    ["Switch to the Buy now list in LIVE Manager in the dedicated Chrome."], ["Complete the CAPTCHA in the dedicated Chrome."],
    ["The page isn’t responding, or reading it failed.", "Check the LIVE Manager page in the dedicated Chrome."]]);
  assert.deepEqual(F.flashPausedDetail("awaiting_approval"), ["1. Check the confirmation in the dedicated Chrome.", "2. Confirm or cancel it.",
                                                              "Stop is available here after the confirmation is handled."]);
  assert.deepEqual(F.flashPausedDetail("user_interaction"), ["An approval was declined, so Flash Sale is paused.",
    "Click Resume in the Flash Sale panel in the dedicated Chrome to turn automatic renewals back on."]);
  assert.deepEqual(F.flashPausedDetail("user_interaction", true), ["An approval was declined, so Flash Sale is paused.",
                                                                   "Click Resume to turn automatic renewals back on."]);
  assert.deepEqual(F.flashPausedDetail("error"), ["Flash Sale paused after too many failures in a row.",
    "Open the Flash Sale panel in the dedicated Chrome to see recent failures."]);
  const states = { live: "Ongoing", between_rounds: "Between rounds", stopped: "Stopped", ended_by_user: "Ended manually",
                   pending: "Ready to start", unknown: "Unclear for now", no_sale: "No flash sale" };
  for (const [code, text] of Object.entries(states)) assert.equal(F.flashStateText(code), text);
  for (const code of ["no_page", "login_required", "loading", "no_list", "captcha", "error"]) { english(F.flashPageText(code)); F.flashPageDetail(code).forEach(english); }
  for (const code of ["not_started", "awaiting_approval", "user_interaction", "captcha", "error"]) {
    english(F.flashPausedText(code));
    english(F.flashPausedSub(code));
    [...F.flashPausedDetail(code), ...F.flashPausedDetail(code, true)].forEach(english);
  }
  assert.deepEqual(["error", "warn", "info"].map((l) => F.flashLevel(l).label), ["Needs attention", "Warning", "Info"]);
});

test("胶囊和按钮：Running / Needs attention / Not started / Not running / Checking…；按钮名 Flash Sale Helper", () => {
  assert.equal(F.flashButtonState(null, 0).title, "Flash Sale");
  assert.equal(F.flashButtonState(calm(), 0).title, "Flash Sale · Running");
  assert.equal(F.flashButtonState(st(), 0).title, "Flash Sale · Needs attention");
  assert.equal(F.flashButtonState(calm({ running: false, paused_reason: "not_started" }), 0).title, "Flash Sale · Not started");
  assert.equal(F.flashButtonState({ conn: "unreachable" }, 0).title, "Flash Sale · Not running");
  assert.equal(F.flashButtonState({ conn: "checking" }, 0).title, "Flash Sale · Checking…");
});

test("各行：连不上、读不出、陈旧（详情带本机时刻）、卡住的个数、认不出的代码原样", () => {
  assert.deepEqual(lines({ conn: "checking" }), ["Flash Sale Helper: Checking…"]);
  assert.deepEqual(lines({ conn: "unreachable" }), ["Flash Sale Helper: Not running"]);
  assert.deepEqual(lines({ conn: "bad_response" }), ["Flash Sale Helper: Can’t read"]);
  assert.deepEqual(lines({ conn: "bad_response", why: "no_answer" }), ["Flash Sale Helper: Not responding"]);
  assert.deepEqual(F.flashLines({ conn: "bad_response" }, 0)[0].detail, ["1. Wait a few seconds and check the status.",
    "2. If it hasn’t recovered, press ⌘Q in the dedicated Chrome.", "3. Click Open."]);
  const at = new Date(2026, 9, 27, 21, 36, 7).getTime();
  const stale = calm({ stale: true, updated_ms: at, attention: ["stale"] });
  assert.deepEqual(lines(stale), ["Flash Sale Helper: Status not updating"]);
  assert.deepEqual(F.flashLines(stale, 0)[0].detail, ["Last updated: 21:36:07"]);
  assert.deepEqual(F.flashLines(calm({ stale: true, updated_ms: null, attention: ["stale"] }), 0)[0].detail, ["No status received yet."]);
  const both = Object.assign({}, stale, { paused_reason: "error", attention: ["stale", "paused"] });
  assert.deepEqual(lines(both), ["Flash Sale Helper: Paused", "Status updates: Stopped"]);
  assert.deepEqual(F.flashLines(both, 0)[1].detail, ["Last updated: 21:36:07"]);
  const idle = calm({ running: false, paused_reason: "not_started", last_stop: { at: new Date(at).toISOString(), how: "gap", by: "auto" } });
  assert.deepEqual(lines(idle), ["Flash Sale Helper: Not started"]);
  assert.deepEqual(F.flashLines(idle, 0)[0].detail, ["Last stopped at 21:36 (not stopped manually)"]);
  assert.deepEqual(lines(st()), [RUN, "Stopped products: 1 · Over 1 min"]);
  const two = st({ products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: p.state === "stopped" || p.state === "pending" })) });
  assert.deepEqual(lines(two), [RUN, "Stopped products: 2 · Over 1 min"]);
  assert.deepEqual(lines(calm({ attention: ["stuck"] })), [RUN, "Stopped products: Over 1 min"]);
  assert.deepEqual(lines(calm(), 3), [RUN], "没看过的记录不另写一行");
  assert.deepEqual(lines(calm({ attention: ["mystery"] })), [RUN, "Needs attention: mystery"]);
  assert.deepEqual(lines(calm({ page: "maintenance", running: false, paused_reason: null })), ["Flash Sale Helper: Not started", "LIVE Manager: maintenance"]);
  assert.deepEqual(lines(calm({ paused_reason: "cooldown", attention: ["paused"] })), ["Flash Sale Helper: Paused · cooldown"]);
  assert.deepEqual(lines(calm({ products: [], alerts: [] })), [RUN, "No products in the list yet."]);
});

test("Auto-renew off：checked 为准，没有或读不出才看 enabled；中文那边同一张表", () => {
  assert.ok(AUTO_RENEW_OFF.length >= 9);
  for (const c of AUTO_RENEW_OFF) {
    const p = autoRenewProduct(c.fields);
    assert.equal(F.flashAutoRenewOff(p), c.off, c.why);
    assert.deepEqual(F.flashProductParts(p, {}, NOW).detail, c.off ? ["Auto-renew off"] : [], c.why);
  }
});

test("checked 不碰卡住和等续开：英文同样只认 enabled", () => {
  const running = { running: true, paused_reason: null };
  const quiet = product("stopped", { checked: true, enabled: false });
  assert.equal(F.flashWaitingRenewal(quiet, running), false);
  assert.deepEqual(F.flashProductParts(quiet, running, NOW).detail, []);
  const odd = product("stopped", { checked: false, enabled: true });
  assert.deepEqual(F.flashProductParts(odd, running, NOW).detail, ["Waiting for Flash Sale to renew", "Auto-renew off"]);
});

test("商品行和摘要：倒计时、轮次、库存、续开次数分单复数", () => {
  assert.equal(F.flashCountdownText("ends", NOW + 261000, NOW), "4:21 left");
  assert.equal(F.flashCountdownText("next", NOW + 61000, NOW), "Next round in 1:01");
  assert.deepEqual(F.flashProductParts(SAMPLE.products[2], SAMPLE, NOW).detail,
                   ["Stopped for over 1 min", "Round 2", "30 of 30 in stock", "Renewed 3 times"]);
  assert.deepEqual(F.flashProductParts(product("stopped", { renewals: 1, stock_left: 4 }), { running: true }, NOW).detail,
                   ["Waiting for Flash Sale to renew", "4 in stock", "Renewed once"]);
  assert.deepEqual(F.flashProductParts(product("stopped", { enabled: false }), {}, NOW).detail, ["Auto-renew off"]);
  assert.equal(F.flashSummary(SAMPLE.products),
               "9 products: 1 stopped · 1 ready to start · 1 unclear · 3 ongoing · 1 between rounds · " +
               "1 with no flash sale · 1 ended manually");
  assert.equal(F.flashSummary([product("live")]), "1 product: 1 ongoing");
  // 每段一个 .flash-summary-part：440px 的浮层放不下时不把 "1 between rounds" 从中间折开（截图 2026-10-28）
  assert.deepEqual(F.flashSummaryParts(SAMPLE.products), { lead: "9 products: ", parts: ["1 stopped", "1 ready to start",
    "1 unclear", "3 ongoing", "1 between rounds", "1 with no flash sale", "1 ended manually"] });
  assert.deepEqual(F.flashSummaryParts([product("live")]), { lead: "1 product: ", parts: ["1 ongoing"] });
  const sdoc = makeFlashDoc();
  const sels = makeEls(sdoc);
  F.renderFlashPanel(sdoc, sels, SAMPLE, { now: NOW });
  assert.deepEqual(sels.summary.children.map((el) => el.textContent),
                   ["9 products: 1 stopped", "1 ready to start", "1 unclear", "3 ongoing", "1 between rounds",
                    "1 with no flash sale", "1 ended manually"]);
  assert.equal(sels.summary.textContent, F.flashSummary(SAMPLE.products));
  assert.equal(F.flashSummary([product("live"), product("odd")]), "2 products: 1 ongoing · 1 other");
  assert.equal(F.flashSummary([product("live"), product("stopped")], 310), "310 products: 1 stopped · 1 ongoing · 308 not listed");
  assert.equal(F.flashMoreText(1), "1 more");
  assert.equal(F.flashMoreText(260), "260 more");
});

test("整张浮层画出来的字：除了数据区（标题 translate=no、记录正文 i18n-data）一个中文都没有", () => {
  const doc = makeFlashDoc();
  const states = [
    st(), calm({ stale: true, updated_ms: NOW - 20000, attention: ["stale", "zzz"], page: "error", running: false, paused_reason: null }),
    calm({ paused_reason: "user_interaction", attention: ["paused"] }), calm({ paused_reason: "not_started", running: false }),
    { conn: "unreachable", products: [], alerts: [] }, { conn: "bad_response", attention: ["bad_response"] }, { conn: "checking" },
    { conn: "bad_response", why: "no_answer", attention: ["bad_response"] },
    calm({ products: Array.from({ length: 41 }, (_, i) => product(["live", "stopped", "pending", "odd"][i % 4], { renewals: i % 3 })) }),
  ];
  for (const state of states) {
    const els = makeEls(doc);
    F.renderFlashPanel(doc, els, state, { now: NOW, unread: F.flashUnread(state.alerts, null) });
    const walk = (el) => {
      if (el.getAttribute && (el.getAttribute("translate") === "no" || el.classList.contains("i18n-data"))) return;
      for (const k of ["title", "aria-label"]) {
        const v = el.getAttribute && el.getAttribute(k);
        if (v != null && !(k === "title" && el.classList.contains("flash-title"))) english(v);
      }
      for (const n of el.childNodes) {
        if (n.nodeType === 3) english(n.nodeValue);
        else walk(n);
      }
    };
    Object.values(els).forEach(walk);
  }
});


// ---- 等批准、截止时间（T3：只显示，不替人批准） ------------------------------------------------------

const T3_NOW = new Date(2026, 10, 18, 20, 0, 0).getTime();            // 本机日历 2026-11-18 20:00
const at = (d, h, m) => new Date(2026, 10, d, h, m).getTime();
const t3calm = (extra = {}) => st(Object.assign({ attention: [], stuck_count: 0, alerts: [],
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));
const t3lines = (state, ui = { now: T3_NOW }, unread = 0) => F.flashLines(state, unread, ui);

test("T3 批准那一行：1 项、2 项、99+ 项（英文）；详情写专用 Chrome 里的面板，不写原因", () => {
  const one = F.flashApprovalsLine(t3calm({ approvals_pending: 1 }));
  const two = F.flashApprovalsLine(t3calm({ approvals_pending: 2 }));
  const cap = F.flashApprovalsLine(t3calm({ approvals_pending: 99 }));
  assert.deepEqual([one.attn, two.attn, cap.attn], [true, true, true]);
  assert.deepEqual([one, two, cap].map(F.flashLineText), ["Awaiting approval: 1 item", "Awaiting approval: 2 items", "Awaiting approval: 99+ items"]);
  for (const line of [one, two, cap]) {
    assert.deepEqual(line.detail, ["Click Approve in the Flash Sale panel in the dedicated Chrome."]);
    assert.ok(!/because|as usual|probably/.test(F.flashLineText(line) + line.detail.join("")));
  }
});

test("T3 批准句：0、缺失、null、不是整数、陈旧、连不上都不出现", () => {
  for (const v of [0, null, undefined, -1, 2.5, "2", true, NaN]) {
    assert.equal(F.flashApprovalsLine(t3calm({ approvals_pending: v })), null, String(v));
  }
  assert.equal(F.flashApprovalsLine(t3calm({ approvals_pending: 2, stale: true })), null);
  assert.equal(F.flashApprovalsLine(t3calm({ approvals_pending: 2, conn: "unreachable" })), null);
  assert.equal(F.flashApprovalsLine(null), null);
  assert.deepEqual(t3lines(t3calm({ approvals_pending: 2, stale: true })), t3lines(t3calm({ stale: true })));
});

test("T3 批准句：页面在加载、要登录、有验证码时照写；暂停是 awaiting_approval 时两句各写各的", () => {
  for (const page of ["loading", "login_required", "captcha"]) {
    const out = t3lines(t3calm({ page, approvals_pending: 2 })).map(F.flashLineText);
    assert.ok(out.some((t) => t === F.flashLineText(F.flashApprovalsLine({ conn: "ok", approvals_pending: 2 }))), page);
  }
  const both = t3lines(t3calm({ paused_reason: "awaiting_approval", approvals_pending: 2 })).map(F.flashLineText);
  assert.deepEqual(both, ["Flash Sale Helper: Confirmation needed", "Awaiting approval: 2 items"]);
});

test("T3 截止句：今天、今晚（过了午夜）、别的日子（日期）", () => {
  const line = (cutoff_ms, now = T3_NOW) => F.flashLineText(F.flashCutoffLine(t3calm({ running: true, cutoff_ms }), now));
  assert.equal(line(at(18, 23, 30)), "Cut-off time: today 23:30");
  assert.equal(line(at(19, 1, 30)), "Cut-off time: tonight 01:30 (after midnight)");
  assert.equal(line(at(19, 23, 30)), "Cut-off time: Nov 19, 2026 23:30");
  assert.equal(line(at(19, 7, 5)), "Cut-off time: Nov 19, 2026 07:05");      // 06:00 以后不算今晚
  assert.equal(line(at(20, 1, 30)), "Cut-off time: Nov 20, 2026 01:30");      // 超过 24 小时不算今晚
  const today = F.flashCutoffLine(t3calm({ running: true, cutoff_ms: at(18, 23, 30) }), T3_NOW);
  assert.deepEqual([today.attn, today.plain], [false, true]);
  assert.equal(F.flashCutoffDay(at(19, 1, 30), T3_NOW).kind, "tonight");
});

test("T3 截止句：已过点而在运行时照写钟点，不写「到点后」也不写「已过」；没在运行不写", () => {
  const past = F.flashCutoffLine(t3calm({ running: true, cutoff_ms: at(18, 19, 0) }), T3_NOW);
  assert.equal(F.flashLineText(past), "Cut-off time: today 19:00");
  assert.ok(!/after the|passed|past|no more/i.test(F.flashLineText(past)));
  for (const running of [false, null, undefined, "true"]) {
    assert.equal(F.flashCutoffLine(t3calm({ running, cutoff_ms: at(18, 23, 30) }), T3_NOW), null, String(running));
  }
});

test("T3 截止句：cutoff_ms 不是数、now 缺失或不是数、陈旧、连不上都不写（不退回系统时间）", () => {
  const base = { running: true, cutoff_ms: at(18, 23, 30) };
  for (const v of [null, undefined, "x", NaN, Infinity]) assert.equal(F.flashCutoffLine(t3calm({ running: true, cutoff_ms: v }), T3_NOW), null);
  for (const n of [undefined, null, NaN, "1", Infinity]) assert.equal(F.flashCutoffLine(t3calm(base), n), null);
  assert.equal(F.flashCutoffLine(t3calm(Object.assign({ stale: true }, base)), T3_NOW), null);
  assert.equal(F.flashCutoffLine(t3calm(Object.assign({ conn: "bad_response" }, base)), T3_NOW), null);
  assert.equal(t3lines(t3calm(base), null).length, t3lines(t3calm()).length);
  assert.equal(t3lines(t3calm(base), {}).length, t3lines(t3calm()).length);
  assert.ok(!/Date\.now\(|new Date\(\)/.test(F.flashCutoffDay.toString() + F.flashCutoffLine.toString() + F.flashApprovalsLine.toString()));
});

test("T3 顺序：批准那一行在要处理的几行之后、「正在开始」之前；截止时间永远最后；批准在等时不写「还没有商品」", () => {
  const state = t3calm({ approvals_pending: 2, running: true, cutoff_ms: at(18, 23, 30), alerts: [] });
  const out = t3lines(state, { now: T3_NOW }, 3).map(F.flashLineText);
  assert.deepEqual(out, [RUN, "Awaiting approval: 2 items", "Cut-off time: today 23:30"], "没看过的记录（3 条）不另写一行");
  const started = t3calm({ approvals_pending: 2, control: { action: "start", phase: "waiting" } });
  const o2 = t3lines(started).map(F.flashLineText);
  assert.deepEqual(o2, ["Flash Sale Helper: Starting…", "Awaiting approval: 2 items", F.flashStartingText("start")]);
  const empty = t3calm({ products: [], products_total: 0, approvals_pending: 2, running: true, cutoff_ms: at(18, 23, 30) });
  const o3 = t3lines(empty).map(F.flashLineText);
  assert.deepEqual(o3, [RUN, "Awaiting approval: 2 items", "Cut-off time: today 23:30"]);
  const none = t3calm({ products: [], products_total: 0, running: true, cutoff_ms: at(18, 23, 30) });
  assert.deepEqual(t3lines(none).map(F.flashLineText), [RUN, "No products in the list yet.", "Cut-off time: today 23:30"]);
});

test("T3 字段缺失、0、null 时行表和以前逐字一样", () => {
  const plain = t3lines(SAMPLE).map(F.flashLineText);
  assert.deepEqual(t3lines(Object.assign({}, SAMPLE, { approvals_pending: 0, cutoff_ms: null, last_stop: null })).map(F.flashLineText), plain);
  const old = JSON.parse(JSON.stringify(SAMPLE));
  delete old.approvals_pending; delete old.cutoff_ms; delete old.last_stop;
  assert.deepEqual(t3lines(old).map(F.flashLineText), plain);
  assert.deepEqual(F.flashLines(old, 0, { gated: false }).map(F.flashLineText), plain);
});

test("T3 浮层：截止时间那一行没有圆点（.flash-plain）；待批准是黄灯，详情收着", () => {
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  const only = t3calm({ running: true, cutoff_ms: at(18, 23, 30) });
  F.renderFlashPanel(doc, els, only, { now: T3_NOW });
  assert.equal(helperOf(els).value, "Running");
  assert.ok(visible(els.detail));
  assert.deepEqual(els.detail.children.map(rowText), ["Cut-off time: today 23:30"]);
  assert.ok(els.detail.children[0].classList.contains("flash-plain") && rowOf(els.detail.children[0]).tone === "");
  const both = t3calm({ approvals_pending: 2, running: true, cutoff_ms: at(18, 23, 30) });
  F.renderFlashPanel(doc, els, both, { now: T3_NOW });
  assert.deepEqual(els.detail.children.map(rowText), ["Awaiting approval: 2 items", "Cut-off time: today 23:30"]);
  assert.deepEqual([rowOf(els.detail.children[0]).tone, rowOf(els.detail.children[0]).open], ["warn", false]);
  assert.equal(els.detail.querySelector(".dtl-btn").getAttribute("aria-label"), "Details: Awaiting approval");
  F.renderFlashPanel(doc, els, t3calm(), { now: T3_NOW });                  // 都没有：和以前一样
  assert.ok(!visible(els.detail) && els.detail.children.length === 0);
});

test("T3 只显示不替人批准：三个动作不变，浮层里除了展开详情的箭头没有新按钮", () => {
  assert.deepEqual(F.FLASH_ACTIONS.slice().sort(), ["resume", "start", "stop"]);
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  // 展开详情的箭头（.dtl-btn，web/detail.js）只管这一行展开、收起，不算
  const count = (el) => el.descendants().filter((n) => n.tagName === "BUTTON" && !n.classList.contains("dtl-btn")).length;
  F.renderFlashPanel(doc, els, t3calm(), { now: T3_NOW });
  const before = count(els.helperRow) + count(els.detail);
  F.renderFlashPanel(doc, els, t3calm({ approvals_pending: 2, running: true, cutoff_ms: at(18, 23, 30) }), { now: T3_NOW });
  assert.equal(count(els.helperRow) + count(els.detail), before);
  assert.equal(before, 0);
});
