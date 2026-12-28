globalThis.UI_LANG = "en";   // 必须在 require 之前：web/i18n.js 加载时读一次（node --test 每个文件一个进程）
// 闪购浮层顶部那一排（开始、停止、继续）、指令结果、开始后的过渡、不续开原因的英文（web/flash.js）。
// 中文断言和规则本身在 tests/flash-control.test.mjs。术语见 `tests/i18n_terms.tsv`（确认开始、停止闪购、继续、控制密钥；
// Start / Stop / Resume、Confirm Start、control key、not renewed）：按钮 Title Case（tests/i18n_rules.py 的 R14），状态语 sentence case，
// 整句带句号，数字和单位之间一个空格（2 sec、30 sec，tests/i18n_rules.py 的 R16）。每一句都不许剩中文、不许有没填的占位符、不许出现 EN_LABELS 的标签词。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { SAMPLE, SHARED, NOW, makeFlashDoc, makeEls, product, st, makeBox, makeCtlEls, msgOf } from "./flash-fixtures.mjs";

const require = createRequire(import.meta.url);
const F = require("../web/flash.js");

const CJK = /[　-〿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;
// 同 tests/i18n_rules.py 的 EN_LABELS（全仓英文都查）
const EN_LABELS = /\b(age|aged|age[- ]restrict\w*|rate[- ]?limit\w*|throttl\w*|ban(s|ned)?\b(?![- ]terms?)|block(ed|ing|s)?|restrict\w*)\b/i;
// 同 EN_CAUSAL：flash.js 不在第八条家族里，但结果的话一样只说看到的
const EN_CAUSAL = /\b(because|due to|caused by|the reason|probably|likely|must be|seems to|maybe|perhaps)\b/i;
function english(text) {
  assert.equal(typeof text, "string");
  assert.ok(!CJK.test(text), "英文里还有中文：" + text);
  assert.ok(!/\{\w*\}/.test(text), "有没填的占位符：" + text);
  assert.ok(!EN_LABELS.test(text), "标签词：" + text);
  assert.ok(!EN_CAUSAL.test(text), "猜了原因：" + text);
  return text;
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const calm = (extra = {}) => st(Object.assign({ attention: [], app_version: "0.9.0",
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));
const idle = (extra = {}) => calm(Object.assign({ running: false, paused_reason: "not_started" }, extra));
const result = (error, action = "start") => F.flashResultLine({ type: "flash_control_result", action, ok: false, error });
/** 主行和详情每一句都查一遍英文，拼成 [主行, ...详情]。 */
const said = (line) => [line.text, ...(line.detail || [])].map(english);
const QUEUED = ["Stop queued", "Start is available again after Stop reaches the page."];
const STARTING = "LIVE Manager: Reloading…";
const DECLINED_ELSEWHERE = ["An approval was declined, so Flash Sale is paused.",
                            "Click Resume in the Flash Sale panel in the dedicated Chrome to turn automatic renewals back on."];

test("语言确实是英文（不然下面全是空转）", () => {
  assert.equal(require("../web/i18n.js").UI_LANG, "en");
});

test("按钮：Start / Stop / Resume / Confirm Start，在途、等生效 Sending… / Starting… / Stopping… / Resuming…", () => {
  assert.equal(F.flashControlView(idle(), {}).start.text, "Start");
  assert.equal(F.flashControlView(idle(), { armed: true }).start.text, "Confirm Start");
  assert.equal(english(F.flashControlView(idle(), { armed: true }).note.text),
               "Giveaways also start if Auto-Publish is on");
  assert.deepEqual(said(F.flashControlView(idle({ stop_pending: true }), {}).note), QUEUED);
  assert.deepEqual(F.flashChip(idle({ stop_pending: true }), 0), { tone: "idle", text: "Stopping…" });
  assert.deepEqual(F.flashChip(calm({ stop_pending: true }), 0), { tone: "idle", text: "Stopping…" });   // 在运行、还在排队：不写 Running
  const paused = F.flashControlView(calm({ paused_reason: "user_interaction" }), {});
  // 12-16 起闪购的停止写全「Stop Flash Sale」（设计 R1 第 3 条，以前是它的 aria-label）
  assert.deepEqual([paused.stop.text, paused.resume.text], ["Stop Flash Sale", "Resume"]);
  assert.equal(F.flashControlView(calm(), { pending: "stop" }).stop.text, "Sending…");
  assert.equal(F.flashControlView(idle({ control: { action: "start", phase: "waiting" } }), {}).start.text, "Starting…");
  assert.equal(F.flashControlView(calm({ control: { action: "stop", phase: "waiting" } }), {}).stop.text, "Stopping…");
  assert.equal(F.flashControlView(calm({ paused_reason: "user_interaction", control: { action: "resume", phase: "waiting" } }), {})
    .resume.text, "Resuming…");
});

test("版本门槛那一行，按钮旁边那句：页面没准备好、确认框弹着", () => {
  const old = F.flashLines(idle({ app_version: "0.7.3" }), 0)[1];
  assert.equal(old.name, "Controls");
  assert.deepEqual(said(old), ["Update required", "Start and Stop require Flash Sale Helper 0.8.0 or later.",
                               "Until then, use the Flash Sale panel in the dedicated Chrome."]);
  // 页面没准备好：照 /status 的 page 那句（decisions-step2），认不出的代码原样，连 page 都没有时才是通用的那句
  assert.equal(english(F.flashLineText(F.flashControlView(idle({ page: "login_required", paused_reason: null }), {}).note)),
               "LIVE Manager: Signed out");
  assert.equal(english(F.flashLineText(F.flashControlView(idle({ page: "loading", paused_reason: null }), {}).note)),
               "LIVE Manager: Loading…");
  assert.deepEqual(F.flashControlView(idle({ page: "maintenance", paused_reason: null }), {}).note,
                   { name: "LIVE Manager", text: "", code: "maintenance", srOnly: true });
  const unknown = F.flashControlView(idle({ page: null, paused_reason: null }), {}).note;
  assert.equal(english(unknown.name), "LIVE Manager");
  assert.deepEqual(said(unknown), ["Not ready", "Start and Resume are available once the page is ready."]);
  assert.equal(english(F.flashControlView(calm({ paused_reason: "awaiting_approval" }), {}).note.text),
               "Stop is available here after the confirmation is handled.");
});

test("没找到闪购助手装在哪（app_found=false）：那一行写 Not found，详情说拖进 Applications、再开一次这一栏", () => {
  const gone = { conn: "unreachable", stale: false, products: [], alerts: [], attention: [], app_found: false };
  assert.equal(F.flashControlView(gone, {}).open.shown, false);
  assert.deepEqual(said(F.flashLines(gone, 0)[0]),
                   ["Not found", "1. Drag Flash Sale Helper to Applications.", "2. Close this section, then open it again."]);
  assert.deepEqual(said(F.flashLines(Object.assign({}, gone, { conn: "bad_response" }), 0)[0]).slice(-3),
                   ["3. Drag Flash Sale Helper to Applications.", "4. Close this section, then open it again.", "5. Click Open."]);
});

const STATUS_ONLY = { text: "Status only", tone: null, srOnly: false, open: false,
                      detail: ["Use the Flash Sale panel in the dedicated Chrome to start or stop."] };

test("浮层最底下那句：有开始、停止、继续时不写；版本太旧由 Controls 那一行说，也不写；闸关着、一颗都没有时写 Status only", () => {
  const doc = makeFlashDoc();
  const els = makeCtlEls(doc);
  F.renderFlashControls(doc, els, F.flashControlView(calm(), {}));
  assert.equal(msgOf(els.desc), null);
  F.renderFlashControls(doc, els, F.flashControlView(idle({ app_version: "0.7.3" }), {}));
  assert.equal(msgOf(els.desc), null);
  F.renderFlashControls(doc, els, F.flashControlView(idle(), { gated: true }));
  assert.deepEqual(msgOf(els.desc), STATUS_ONLY);
  assert.equal(els.desc.more.getAttribute("aria-label"), "Details: Status only");
});

test("浮层最底下那句：发布闸开着、够不着闪购助手时不显示；闸关着是 Status only.", () => {
  const doc = makeFlashDoc();
  const els = makeCtlEls(doc);
  for (const state of [{ conn: "unreachable" }, { conn: "bad_response" }, { conn: "checking" }]) {
    F.renderFlashControls(doc, els, F.flashControlView(state, {}));
    assert.equal(msgOf(els.desc), null, state.conn);
    F.renderFlashControls(doc, els, F.flashControlView(state, { gated: true }));
    assert.deepEqual(msgOf(els.desc), STATUS_ONLY, state.conn);
    said(msgOf(els.desc));
  }
});

const NAME = { start: "Start", stop: "Stop", resume: "Resume" };

test("本程序这边的代码：not sent / sent. Result unknown. / not carried out / error. Result unknown.，原因在详情里", () => {
  const LOOK = "Check whether the status changes.";
  const want = {
    no_status: ["not sent", ["Flash Sale Helper’s status wasn’t available."]],
    no_token: ["not sent", ["Couldn’t read Flash Sale Helper’s control key.", "Reopen Flash Sale Helper, then try again."]],
    unreachable: ["not sent", ["Couldn’t connect to Flash Sale Helper."]],
    no_answer: ["sent. Result unknown.", ["Flash Sale Helper didn’t respond.", LOOK]],
    bad_reply: ["sent. Result unknown.", ["Flash Sale Helper’s reply couldn’t be read.", LOOK]],
    no_control: ["not carried out", ["This version of Flash Sale Helper can’t be controlled from here."]],
    failed: ["error. Result unknown.", ["LiveCueDesk hit an error handling the command.", LOOK]],
    local_only: ["not sent", ["Start and Resume are only available in LiveCueDesk."]],
    not_confirmed: ["not sent", ["Start needs a second click to confirm.", "The second click counts from 0.4 sec to 6 sec after the first."], "start"],
    in_flight: ["not sent", ["The previous command is still being sent.", "Click Stop Flash Sale again once it finishes."], "stop"],
  };
  for (const [code, [text, detail, only]] of Object.entries(want)) {
    for (const action of only ? [only] : ["start", "stop", "resume"]) {
      assert.deepEqual(said(result(code, action)), [NAME[action] + " " + text, ...detail], code);
    }
  }
  assert.equal(said(result("no_token")).join(" ").includes("token"), false, "术语：control key，不写 token");
});

test("等满 30 秒没看到生效：只说状态里没显示，不说没执行", () => {
  const want = { start: "Running", stop: "Stopped", resume: "Resumed" };
  for (const [action, word] of Object.entries(want)) {
    assert.deepEqual(said(result("not_seen", action)),
                     [NAME[action] + " not confirmed", "Accepted, but the status didn’t show " + word + " within 30 sec."]);
  }
});

test("闪购助手 409 的代码：主行说这一下怎么了，契约里的意思在详情里；认不出的原样；别的 HTTP 状态", () => {
  const same = {
    loading: ["not carried out", "The page is loading. Try again shortly."],
    busy: ["not carried out", "Flash Sale Helper is busy. Try again shortly."],
    error: ["not accepted", "Flash Sale Helper reported a page error.", "Check whether the status changes before trying again."],
  };
  for (const [code, [text, ...detail]] of Object.entries(same)) {
    for (const action of ["start", "stop", "resume"]) assert.deepEqual(said(result(code, action)), [NAME[action] + " " + text, ...detail], code);
  }
  const want = [
    ["already_running", "start", ["Flash Sale is already running"]],
    ["paused", "start", ["Flash Sale is paused", "Use Resume, not Start."]],
    ["not_running", "stop", ["Flash Sale is stopped", "Flash Sale wasn’t running. No need to stop it again."]],
    ["not_running", "resume", ["Flash Sale isn’t started", "Use Start instead."]],
    ["not_paused", "resume", ["Flash Sale isn’t paused"]],
    ["stop_pending", "start", QUEUED],
    ["superseded", "stop", ["Stop not carried out", "Start was clicked on the page after Stop.", "To stop it, click Stop Flash Sale again."]],
    ["no_response", "stop", ["Stop not carried out", "The page didn’t respond. This command won’t run later."]],
  ];
  for (const [code, action, texts] of want) assert.deepEqual(said(result(code, action)), texts, code + " " + action);
  const declined = {
    no_page: ["Open LIVE Manager in the dedicated Chrome to enable Start."],
    login_required: ["Sign in to TikTok in the dedicated Chrome to continue."],
    captcha: ["Complete the CAPTCHA in the dedicated Chrome."],
    awaiting_approval: ["1. Check the confirmation in the dedicated Chrome.", "2. Confirm or cancel it."],
  };
  for (const [code, detail] of Object.entries(declined)) {
    for (const action of ["start", "resume"]) assert.deepEqual(said(result(code, action)), [NAME[action] + " not accepted", ...detail], code);
  }
  // no_response：Start、Resume 是说不准有没有执行的那句；Stop 照旧（旧版回它就是没执行，再点一次停止是安全的）
  for (const action of ["start", "resume"]) {
    assert.deepEqual(said(result("no_response", action)), [NAME[action] + " result unknown. Check status before retrying.",
      "The page didn’t respond, so it’s unclear whether the command ran.", "Check whether the status changes before trying again."]);
  }
  assert.deepEqual(result("cooldown_x"), { text: "Start not accepted", tone: "warn", detail: [{ text: "Returned code: ", code: "cooldown_x" }] });
  assert.deepEqual(said(result("http_403")), ["Start not accepted", "Flash Sale Helper returned an error (code 403)."]);
});

test("停止再试：Retrying… 和旁边那句；拒在确认框、验证码上说去哪儿点；再试过的详情第一行写 Tried n times.", () => {
  const retrying = { action: "stop", phase: "retrying" };
  const v = F.flashControlView(calm({ control: retrying }), {});
  assert.equal(v.stop.text, "Retrying…");
  assert.equal(english(v.note.text), "Stop not completed. Retrying…");
  assert.equal(english(F.flashControlView({ conn: "unreachable", control: retrying }, {}).note.text), v.note.text);
  assert.deepEqual(said(result("awaiting_approval", "stop")), ["Stop not carried out. Confirmation open.",
    "1. Check the confirmation in the dedicated Chrome, then confirm or cancel it.", "2. Click Stop Flash Sale again."]);
  assert.deepEqual(said(result("captcha", "stop")), ["Stop not carried out. CAPTCHA required.",
    "1. Complete the CAPTCHA in the dedicated Chrome.", "2. Click Stop Flash Sale again."]);
  const tried = (error, tries) => F.flashResultLine({ type: "flash_control_result", action: "stop", ok: false, error, tries });
  assert.deepEqual(said(tried("unreachable", 11)), ["Stop not sent", "Tried 11 times.", "Couldn’t connect to Flash Sale Helper."]);
  assert.deepEqual(said(tried("busy", 2)), ["Stop not carried out", "Tried 2 times.", "Flash Sale Helper is busy. Try again shortly."]);
});

test("发布闸关着：最底下那句 Only Stop is available here、版本那一行只说 Stop；详情照旧叫人去面板上点 Resume", () => {
  const doc = makeFlashDoc();
  const els = makeCtlEls(doc);
  F.renderFlashControls(doc, els, F.flashControlView(calm(), { gated: true }));
  assert.deepEqual(said(msgOf(els.desc)), ["Only Stop is available here", "Use the Flash Sale panel in the dedicated Chrome for everything else."]);
  assert.equal(english(F.flashLines(idle({ app_version: "0.7.3" }), 0, { gated: true })[1].detail[0]),
               "Stop requires Flash Sale Helper 0.8.0 or later.");
  const paused = calm({ paused_reason: "user_interaction", attention: ["paused"] });
  const [first] = F.flashLines(paused, 0, { gated: true });
  assert.deepEqual([F.flashLineText(first), first.sub, ...first.detail].map(english),
                   ["Flash Sale Helper: Paused", "No automatic renewals while paused", ...DECLINED_ELSEWHERE]);
});

test("开始后的过渡：第一行 Starting…、下面 LIVE Manager: Reloading…；继续只有第一行 Resuming…；和后端同一张表", () => {
  assert.equal(F.flashLineText(F.flashStartingLine("start")), STARTING);
  assert.equal(F.flashStartingLine("resume"), null);
  for (const c of SHARED.attention) {
    const state = Object.assign(clone(c.state), { attention: c.attention, alerts: [] });
    assert.equal(F.flashNeedsAttention(state, 0), c.attention.length > 0, c.why);
    for (const l of F.flashLines(state, 0)) english(F.flashLineText(l));
  }
  const s = calm({ page: "error", stale: true, running: false, paused_reason: null, products: [], attention: [],
                   control: { action: "start", phase: "waiting" } });
  assert.deepEqual(F.flashLines(s, 0).map(F.flashLineText), ["Flash Sale Helper: Starting…", STARTING]);
  // 刷新中又报未打开：只留这一行；认不出的代码照旧两行
  const at = (code) => F.flashLines(Object.assign(clone(s), { page: code }), 0).map(F.flashLineText);
  assert.deepEqual(at("no_page").map(english), ["Flash Sale Helper: Starting…", "LIVE Manager: Not open"]);
  assert.deepEqual(at("maintenance"), ["Flash Sale Helper: Starting…", STARTING, "LIVE Manager: maintenance"]);
  const button = F.flashButtonState(s, 0);
  assert.equal(button.attn, false, "按钮不变色");
  assert.equal(button.title, "Flash Sale · Starting…", "不写 Not started：读起来像没开起来");
  assert.deepEqual(F.flashChip(s, 0), { tone: "idle", text: "Starting…" });
  assert.deepEqual(F.flashChip(Object.assign(clone(s), { control: { action: "resume", phase: "waiting" } }), 0),
                   { tone: "idle", text: "Resuming…" });
});

test("确认框里点了取消的暂停：这一行右端有 Resume 时详情说点它；只剩 Open 时照旧指到闪购助手的面板", () => {
  const paused = calm({ paused_reason: "user_interaction", attention: ["paused"] });
  const first = (state) => { const l = F.flashLines(state, 0)[0]; return [F.flashLineText(l), l.sub, ...l.detail].map(english); };
  assert.deepEqual(first(paused), ["Flash Sale Helper: Paused", "No automatic renewals while paused",
    "An approval was declined, so Flash Sale is paused.", "Click Resume to turn automatic renewals back on."]);
  const old = calm({ paused_reason: "user_interaction", attention: ["paused"], app_version: "0.7.3" });
  assert.deepEqual(first(old), ["Flash Sale Helper: Paused", "No automatic renewals while paused", ...DECLINED_ELSEWHERE]);
});

test("不续开原因和卡片序号", () => {
  const want = { slot_1: "Not renewed: slot 1", top_n: "Not renewed: top of the list", next_to_pin: "Not renewed: next to pin",
                 no_stock: "Not renewed: out of stock",
                 max_renewals: "Not renewed: renewal limit reached", auto_start_off: "Auto-start off",
                 no_position: "Not renewed for now: position unknown" };
  for (const [code, text] of Object.entries(want)) assert.equal(english(F.flashSkipText(code)), text, code);
  const parts = F.flashProductParts(product("pending", { skip: "brand_new_reason", position: 4 }), { running: true }, NOW);
  assert.deepEqual(parts.detail, [{ text: "Not renewed: ", code: "brand_new_reason" }]);
  assert.equal(parts.position, 4);
});

test("整张浮层和那一排画出来的字：除了数据区（标题、认不出的代码在 translate=no 里，记录正文 i18n-data）一个中文都没有", () => {
  const doc = makeFlashDoc();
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
  const skips = ["slot_1", "top_n", "next_to_pin", "no_stock", "max_renewals", "auto_start_off", "no_position",
                 "brand_new_reason", null];
  const states = [
    calm({ products: skips.map((skip, i) => product(["stopped", "pending", "live"][i % 3], { skip, position: i + 1 })) }),
    idle({ page: "error", stale: true, paused_reason: null, control: { action: "start", phase: "waiting" } }),
    calm({ paused_reason: "user_interaction", page: "loading", control: { action: "resume", phase: "waiting" } }),
    calm({ paused_reason: "awaiting_approval", attention: ["paused"] }), idle({ app_version: "0.7.3" }),
    idle({ page: "no_page", paused_reason: null }), { conn: "unreachable", products: [], alerts: [] },
  ];
  for (const state of states) {
    for (const ui of [{}, { armed: true }, { pending: "start" }, { pending: "stop" }, { offline: true }]) {
      const els = makeEls(doc);
      F.renderFlashPanel(doc, els, state, { now: NOW, unread: F.flashUnread(state.alerts, null) });
      Object.values(els).forEach(walk);
      const ctl = makeCtlEls(doc);
      F.renderFlashControls(doc, ctl, F.flashControlView(state, ui));
      const { note: ctlNote, desc, ...buttons } = ctl;
      [...Object.values(buttons), ...Object.values(ctlNote), ...Object.values(desc)].forEach(walk);
    }
  }
  const note = makeBox(doc);
  for (const code of ["no_status", "no_token", "unreachable", "no_answer", "bad_reply", "no_control", "failed", "not_seen", "in_flight",
                      "busy", "paused", "http_500", "cooldown_x"]) {
    F.renderFlashNote(doc, note, result(code));
    Object.values(note).forEach(walk);
  }
});
