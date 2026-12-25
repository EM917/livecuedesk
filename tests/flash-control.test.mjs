// 闪购浮层顶部那一排（开始、停止、继续，闪购助手 0.8.0 起）和闪购助手 0.8.2 的不续开原因、卡片序号：web/flash.js 的
// 纯函数和渲染函数（中文界面）。英文在 tests/flash-control.en.test.mjs；接线（app.js、index.html）在
// tests/flash-control-button.test.mjs。那一排按状态显示什么、能不能点，由 web/flash.js 的 flashControlView 定；
// 后端怎么替人按下大按钮，见 app/pipeline_flash.py 的文件头。
//
// 钉住的几件事：
// - 和后端 app/flash_sale.py 一字不差的四条规则（等续开、排序、指令生效、开始后的过渡），吃同一张表
//   tests/fixtures/flash_sale/shared-rules.json（后端那一半在 tests/test_flash_sale.py）；
// - 那一排按状态显示什么、能不能点（连不上只留打开、版本认得出且低于 0.8.0 只留打开、页面没准备好开始不能点、
//   在运行出停止、确认框里点了取消的暂停出继续、在途和等生效的字、断线全禁用）；
// - 「开始」点两下：武装后 400 毫秒内的第二下不算、6 秒到点复原；
// - 结果的话：闪购助手 409 的代码照契约说是什么、认不出的原样，本程序这边的代码说走到了哪一步，30 秒没看到生效只写没看到；
// - 开始后的过渡（用户 10-27 定）：页面加载中、出错、不在商品列表、陈旧都不变色、不出红字，第一行「正在开始…」、下面「商品后台　刷新中」；
//   30 秒后后端把 control 收掉，照原规则提醒；
// - 不续开原因的短说明、认不出的原样；标题前的卡片序号；同一档按序号排；
// - 0.20.0（开始键放出来的那一版）：停止还在排队（/status 的 stop_pending，闪购助手 0.10 起）时开始、继续不能点，胶囊写
//   「正在停止…」，主句不写「还没开始运行」；武装时旁边写 Giveaway 那句；no_response 对开始、继续说「结果未知，勿立即重试」；
//   发布闸开着、够不着闪购助手时最底下那句；开始、停止换键后的 1.5 秒；浮层关着时到的结果让顶栏按钮变色。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { SAMPLE, SHARED, NOW, makeFlashDoc, makeEls, product, st, rowText, helperOf, makeBox, makeCtlEls as ctlEls, msgOf } from "./flash-fixtures.mjs";

const require = createRequire(import.meta.url);
const F = require("../web/flash.js");

// 同 tests/i18n_rules.py 的 ZH_LABELS / ZH_CAUSAL：flash.js 不在第八条家族里，但照同一个规矩写
const ZH_LABELS = /年龄|限流|封禁|封号|私密|观看限制|地区|风控|被挡|被墙|拦截|繁忙/;
const ZH_CAUSAL = /可能是|也可能|可能已|可能[^。；]*，或|多半|八成|应该是|大概是|估计是|似乎|好像|看起来是|因为|由于|导致|原因是|也许|或许|恐怕|不是[^。；]*问题/;
function observed(text) {
  assert.equal(typeof text, "string");
  assert.ok(!ZH_LABELS.test(text) && !ZH_CAUSAL.test(text), "猜了原因：" + text);
  return text;
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const lines = (state, unread = 0) => F.flashLines(state, unread).map(F.flashLineText);
// 同一份样例，没有商品卡住、后端也没报提醒；版本换成带控制接口的
const calm = (extra = {}) => st(Object.assign({ attention: [], app_version: "0.9.0",
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));
const idle = (extra = {}) => calm(Object.assign({ running: false, paused_reason: "not_started" }, extra));
const view = (state, ui) => F.flashControlView(state, ui);
const shown = (v) => ["start", "stop", "resume"].filter((k) => v[k].shown);
const usable = (v) => ["start", "stop", "resume"].filter((k) => v[k].shown && !v[k].disabled);
const STARTING = "商品后台：刷新中";

test("语言确实是中文（不然下面全是空转）", () => {
  assert.equal(require("../web/i18n.js").UI_LANG, "zh");
});

// ---- 和后端一字不差的四条规则（shared-rules.json） ----------------------------------------------------

test("等续开（同后端 stuck_candidate）：skip 不为 null 的不算，没有 skip 这个键当 null", () => {
  assert.ok(SHARED.waiting_renewal.length >= 10);
  for (const c of SHARED.waiting_renewal) {
    assert.equal(F.flashWaitingRenewal(clone(c.product), clone(c.state)), c.expect, c.why);
  }
});

test("排序（同后端 product_sort_key）：先按档，同一档按卡片序号，没有序号的在后，再相同保持原来的顺序", () => {
  assert.ok(SHARED.sort.length >= 2);
  for (const c of SHARED.sort) {
    assert.deepEqual(F.flashSortProducts(clone(c.products)).map((p) => p.id), c.ids, c.why);
    // 排过的再排一次不变（后端已排过，前端只是兜底）
    const once = F.flashSortProducts(clone(c.products));
    assert.deepEqual(F.flashSortProducts(once).map((p) => p.id), c.ids, c.why);
  }
  // 序号只认整数：字符串、小数、true 都当没有（同后端：int 而且不是 bool）
  const odd = [product("live", { id: "s", position: "1" }), product("live", { id: "f", position: 1.5 }),
               product("live", { id: "b", position: true }), product("live", { id: "n", position: 9 })];
  assert.deepEqual(F.flashSortProducts(odd).map((p) => p.id), ["n", "s", "f", "b"]);
  assert.equal(F.flashPosition({ position: 0 }), 0);
  assert.equal(F.flashPosition({ position: NaN }), null);
  assert.equal(F.flashPosition(null), null);
});

test("指令生效（同后端 control_done）", () => {
  assert.ok(SHARED.control_done.length >= 10);
  for (const c of SHARED.control_done) {
    assert.equal(F.flashControlDone(c.action, clone(c.state)), c.expect, c.why);
  }
  assert.equal(F.flashControlDone("start", null), false);
  assert.equal(F.flashControlDone("stop", "x"), false);
});

test("开始后的过渡（同后端 starting / attention）：按钮变不变色、主句里有没有要处理的，和后端算的 attention 一致", () => {
  assert.ok(SHARED.attention.length >= 10);
  for (const c of SHARED.attention) {
    const state = Object.assign(clone(c.state), { attention: c.attention, alerts: [] });
    assert.equal(F.flashStarting(state), c.starting, c.why);
    const attn = c.attention.length > 0;
    assert.equal(F.flashNeedsAttention(state, 0), attn, c.why);
    assert.equal(F.flashButtonState(state, 0).attn, attn, c.why);
    const got = F.flashLines(state, 0);
    assert.equal(got.some((l) => l.attn), attn, c.why + "：" + got.map(F.flashLineText).join(" | "));
    if (c.starting && state.conn === "ok") {
      // 开始：下面一行「商品后台　刷新中」；继续：没有这一行（「正在继续…」写在胶囊和按钮上）；商品后台已经有一行要人处理的：让给它
      const handled = got.some((l) => l.name === "商品后台" && l.attn);
      assert.equal(got.filter((l) => F.flashLineText(l) === STARTING && !l.attn).length, state.control.action === "resume" || handled ? 0 : 1, c.why);
      assert.ok(got[0].sig !== "stale" && !got.some((l) => l.kind === "stale"), c.why + "：过渡里不写陈旧");
    }
  }
  for (const bad of [null, {}, { control: [] }, { control: { action: "start", phase: "sending" } },
                     { control: { action: "stop", phase: "waiting" } }, { control: { action: "pause", phase: "waiting" } }]) {
    assert.equal(F.flashStarting(bad), false, JSON.stringify(bad));
  }
});

// ---- 开始后的过渡：页面这一边看到的 30 秒 ---------------------------------------------------------

test("过渡 30 秒的边：29.9 秒（control 还在等）不变色、第一行「正在开始…」；30 秒后端收掉 control、另发 not_seen，照原规则提醒", () => {
  // 开始被接受以后页面刷新：出错、15 秒没更新，还没开始运行。后端的 attention 在等生效时是 []，收掉 control 后是 [stale, page]
  const base = calm({ page: "error", stale: true, updated_ms: new Date(2026, 9, 27, 21, 36, 7).getTime(), running: false,
                      paused_reason: null, products: [] });
  const before = Object.assign(clone(base), { control: { action: "start", phase: "waiting" }, attention: [] });
  assert.equal(F.flashNeedsAttention(before, 0), false);
  // 胶囊和顶栏按钮的 title 也不写「未开始」（读成「没开起来」又去点一次），写和按钮上同一句「正在开始…」，颜色不变
  assert.deepEqual(F.flashChip(before, 0), { tone: "idle", text: "正在开始…" });
  assert.equal(F.flashButtonState(before, 0).title, "闪购 · 正在开始…");
  assert.deepEqual(F.flashChip(Object.assign(clone(before), { control: { action: "resume", phase: "waiting" } }), 0),
                   { tone: "idle", text: "正在继续…" });
  for (const control of [{ action: "start", phase: "sending" }, { action: "stop", phase: "waiting" }, null]) {
    const s = Object.assign(clone(before), { control, page: "ok", stale: false });
    assert.deepEqual(F.flashChip(s, 0), { tone: "idle", text: "未开始" }, "只有开始、继续在等生效时换字：" + JSON.stringify(control));
  }
  assert.deepEqual(lines(before), ["闪购助手：正在开始…", STARTING], "只有过渡那两句：没有黄灯，也不写「未开始」");
  assert.ok(F.flashLines(before, 0).every((l) => !l.attn));
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  F.renderFlashPanel(doc, els, before, { now: NOW });
  assert.deepEqual([helperOf(els).value, helperOf(els).tone], ["正在开始…", ""], "灰灯，不是黄的");
  assert.deepEqual(els.detail.children.map(rowText), [STARTING]);
  assert.equal(els.detail.children[0].querySelector(".lamp").className, "lamp", "灰灯：在刷新，不是出错");
  // 30 秒：后端把 control 收掉、attention 照原规则重算
  const after = Object.assign(clone(base), { control: null, attention: ["stale", "page"] });
  assert.equal(F.flashNeedsAttention(after, 0), true);
  assert.deepEqual(lines(after), ["闪购助手：状态未更新", "商品后台：无法读取"]);
  F.renderFlashPanel(doc, els, after, { now: NOW });
  assert.deepEqual([helperOf(els).tone, helperOf(els).detail], ["warn", ["上次更新：21:36:07"]]);
  assert.deepEqual(F.flashResultLine({ type: "flash_control_result", action: "start", ok: false, error: "not_seen" }),
                   { text: "「开始」未确认", tone: "warn", detail: ["指令已被接受，30 秒内状态未显示为运行中。"] });
  // 页面加载中、不在商品列表（列表回来之前），过渡里同样不写
  for (const page of ["loading", "no_list"]) {
    const s = Object.assign(clone(before), { page, stale: false, running: page === "no_list" });
    assert.deepEqual(lines(s), ["闪购助手：正在开始…", STARTING], page);
  }
});

test("开始生效了、列表还没回来（running 已经是 true，后端还没收掉 control）：停止能点，主句照旧是过渡那一句、不变色", () => {
  // 后端 control_settled：刷新完闪购助手接着运行，running 先变 true，页面稳下来以前 control 照旧是 start waiting
  for (const page of ["no_list", "loading"]) {
    const s = calm({ page, stale: false, running: true, paused_reason: null, products: [],
                     control: { action: "start", phase: "waiting" } });
    const v = view(s, {});
    assert.deepEqual(shown(v), ["stop"], page);
    assert.deepEqual(usable(v), ["stop"], page + "：照「running 为 true」那一行，停是安全的方向");
    assert.equal(v.stop.text, "停止闪购");   // 12-16 起写全（设计 R1 第 3 条）
    assert.equal(v.note, null);
    assert.deepEqual(lines(s), ["闪购助手：正在开始…", STARTING], page);
    assert.ok(F.flashLines(s, 0).every((l) => !l.attn), page);
    assert.equal(F.flashNeedsAttention(s, 0), false, page);
    assert.deepEqual(F.flashChip(s, 0), { tone: "idle", text: "正在开始…" }, page);
  }
});

test("过渡只认开始、继续被接受以后：在途（sending）、停止在等生效、没有指令，页面出错照常变色、写红字", () => {
  const base = calm({ page: "error", stale: false, running: false, paused_reason: null, products: [], attention: ["page"] });
  for (const control of [{ action: "start", phase: "sending" }, { action: "stop", phase: "waiting" }, null]) {
    const s = Object.assign(clone(base), { control });
    assert.equal(F.flashStarting(s), false);
    const [, pageRow] = F.flashLines(s, 0);
    assert.deepEqual([F.flashLineText(pageRow), pageRow.attn], ["商品后台：无法读取", true], JSON.stringify(control));
  }
});

test("过渡里要人处理的照常写（登录、验证码、暂停、卡住），「商品后台　刷新中」跟在后面；商品后台自己要人处理时只留那一行；继续不另写一行", () => {
  const login = calm({ page: "login_required", running: false, paused_reason: null, products: [], attention: ["page"],
                       control: { action: "start", phase: "waiting" } });
  assert.deepEqual(lines(login), ["闪购助手：正在开始…", "商品后台：未登录"]);
  const captcha = Object.assign(clone(login), { page: "captcha" });
  assert.deepEqual(lines(captcha), ["闪购助手：正在开始…", "商品后台：需要验证码"]);
  assert.ok([login, captcha].every((s) => F.flashLines(s, 0)[1].attn));
  // 未打开：后端不算它要变色（灰灯照旧），也只留这一行；认不出的代码照旧两行
  const closed = Object.assign(clone(login), { page: "no_page", attention: [] });
  assert.deepEqual(lines(closed), ["闪购助手：正在开始…", "商品后台：未打开"]);
  assert.equal(F.flashLines(closed, 0)[1].attn, false);
  assert.deepEqual(F.flashLines(closed, 0)[1].detail, ["在专用 Chrome 中打开商品后台（LIVE Manager）后，才能开始闪购。"]);
  const unknown = Object.assign(clone(closed), { page: "maintenance" });
  assert.deepEqual(lines(unknown), ["闪购助手：正在开始…", STARTING, "商品后台：maintenance"]);
  const stuck = calm({ attention: ["stuck"], control: { action: "start", phase: "waiting" },
                       products: [product("stopped", { stuck: true })] });
  assert.deepEqual(lines(stuck, 1), ["闪购助手：正在开始…", "已停止的商品：1 个 · 超过 1 分钟", STARTING]);
  const resume = calm({ page: "loading", stale: true, paused_reason: "user_interaction", attention: ["paused"],
                        control: { action: "resume", phase: "waiting" } });
  assert.deepEqual(lines(resume), ["闪购助手：已暂停"]);
  assert.equal(F.flashLineText(F.flashStartingLine("start")), STARTING);
  assert.equal(F.flashStartingLine("resume"), null);
  // 列表是空的、继续在等生效：照旧不写「商品　无」
  assert.deepEqual(lines(calm({ products: [], control: { action: "resume", phase: "waiting" } })), ["闪购助手：正在继续…"]);
  for (const l of [...lines(login), ...lines(resume)]) observed(l);
});

test("确认框里点了取消的暂停：这一行右端有「继续」时详情不叫人去闪购助手的面板上点；只剩「打开」时照旧指过去", () => {
  const WHY = "有一项批准被拒绝，闪购已暂停。";
  const PAUSED = [WHY, "点「继续」后恢复自动续开。"];
  const ELSEWHERE = [WHY, "在专用 Chrome 的闪购面板中点「继续」，恢复自动续开。"];
  const first = (state) => { const l = F.flashLines(state, 0)[0]; return [l.text, l.sub, l.detail]; };
  const SUB = "暂停期间不会自动续开";
  const paused = calm({ paused_reason: "user_interaction", attention: ["paused"] });
  assert.equal(view(paused, {}).resume.shown, true);
  assert.deepEqual(first(paused), ["已暂停", SUB, PAUSED]);
  assert.equal(lines(paused).length, 1);
  // 点了「继续」、等生效的那几秒：同一句（「正在继续…」写在按钮上），不会同时写着「要在闪购助手的面板上点继续」
  const resuming = Object.assign(clone(paused), { control: { action: "resume", phase: "waiting" } });
  assert.deepEqual(lines(resuming), ["闪购助手：已暂停"]);
  assert.deepEqual(first(resuming), ["已暂停", SUB, PAUSED]);
  assert.equal(F.flashLines(paused, 0)[0].attn, true, "照旧是要处理的（黄灯）");
  // 版本认得出且低于 0.8.0：这一排只剩「打开」，主句照旧指到闪购助手的面板
  const old = calm({ paused_reason: "user_interaction", attention: ["paused"], app_version: "0.7.3" });
  assert.equal(view(old, {}).resume.shown, false);
  assert.deepEqual(first(old), ["已暂停", SUB, ELSEWHERE]);
  assert.deepEqual(lines(old), ["闪购助手：已暂停", "控制功能：需要更新"]);
  assert.deepEqual(F.flashPausedDetail("user_interaction"), ELSEWHERE);
  assert.deepEqual(F.flashPausedDetail("user_interaction", true), PAUSED);
  assert.deepEqual(F.flashPausedDetail("error", true), F.flashPausedDetail("error"), "别的暂停原因不受影响");
  for (const l of [SUB, ...PAUSED, ...ELSEWHERE]) observed(l);
});

// ---- 那一排：按状态显示什么、能不能点 ----------------------------------------------------------------

test("连不上、读不出、正在查看、没有状态：开始、停止、继续一颗都不出，也不写说明", () => {
  for (const state of [null, undefined, { conn: "checking" }, { conn: "unreachable" }, { conn: "bad_response" },
                       { conn: "bad_response", why: "no_answer" }]) {
    const v = view(state, {});
    assert.deepEqual(shown(v), [], JSON.stringify(state));
    assert.equal(v.any, false);
    assert.equal(v.note, null);
  }
});

const FIND = ["1. 将闪购助手拖入「应用程序」。", "2. 收起这一栏，再重新展开。"];

test("没找到闪购助手装在哪（后端的 app_found 是 false，launch-7 B）：「打开闪购助手」不出；没在运行时那一行写「未找到」和两步，读不出时这两步排在「点「打开」」前面（没找到时「打开」藏着，做完才出来）", () => {
  // 找到了，或者状态里没有这个键（旧状态、夹具）：照常出「打开」
  for (const state of [calm(), idle(), calm({ app_found: true }), { conn: "unreachable" }, { conn: "checking" }]) {
    assert.equal(view(state, {}).open.shown, true, JSON.stringify(state));
  }
  assert.equal(view(null, {}).open.shown, true);
  // 没找到、在运行：没有「打开」，停止照常，旁边不多说（这时用不着打开它）
  let v = view(calm({ app_found: false }), {});
  assert.equal(v.open.shown, false);
  assert.deepEqual(usable(v), ["stop"]);
  assert.equal(v.note, null);
  // 没找到、没在运行（连不上）、读不出：一颗按钮都没有，「闪购助手」那一行的详情说去哪儿放它、放好以后怎么让「打开」出来
  for (const conn of ["unreachable", "bad_response"]) {
    const state = { conn, why: conn === "bad_response" ? "no_answer" : null, stale: false, products: [], alerts: [],
                    attention: [], app_found: false };
    v = view(state, {});
    assert.equal(v.open.shown, false, conn);
    assert.deepEqual(shown(v), [], conn);
    assert.equal(v.note, null, conn);
    assert.equal(v.any, false);
    const [row, ...rest] = F.flashLines(state, 0);
    assert.deepEqual(rest, [], "只有一行「闪购助手」");
    if (conn === "unreachable") {
      assert.deepEqual([F.flashLineText(row), row.tone, row.detail], ["闪购助手：未找到", "", FIND]);
    } else {
      assert.deepEqual([F.flashLineText(row), row.tone], ["闪购助手：无响应", "warn"]);
      const plain = F.flashLines(Object.assign({}, state, { app_found: true }), 0)[0].detail;
      assert.equal(plain.length, 3);
      assert.deepEqual(row.detail, [plain[0], plain[1], "3. 将闪购助手拖入「应用程序」。", "4. 收起这一栏，再重新展开。", "5. 点「打开」。"]);
      assert.equal(plain[2], "3. 点「打开」。", "找到了的照旧三步");
    }
    row.detail.forEach(observed);
  }
  // 找到了：照旧「未运行」，没有详情
  const [found] = F.flashLines({ conn: "unreachable", app_found: true }, 0);
  assert.deepEqual([F.flashLineText(found), found.detail], ["闪购助手：未运行", undefined]);
  // 正在查看：还不知道它开没开，不说
  assert.deepEqual(F.flashLines({ conn: "checking", app_found: false }, 0).map(F.flashLineText), ["闪购助手：检查中"]);
  // 停止在后端等着再试：按钮下面那句照写
  v = view({ conn: "unreachable", app_found: false, control: { action: "stop", phase: "retrying" } }, {});
  assert.deepEqual(v.note, { text: "「停止」未完成，正在重试…", tone: "warn" });
});

// 最底下那句的两种（msgOf 的形状）：没有圆点，去哪儿操作在详情里
const bottom = (text, detail) => ({ text, tone: null, detail: [detail], srOnly: false, open: false });
const STATUS_ONLY = bottom("仅显示状态", "开始、停止等操作在专用 Chrome 的闪购面板中进行。");
const ONLY_STOP = bottom("此处仅支持停止", "其他操作在专用 Chrome 的闪购面板中进行。");

test("renderFlashControls：「打开闪购助手」跟着 app_found 藏起、露出，禁用由 app.js 管（断线时）", () => {
  const doc = makeFlashDoc();
  const els = ctlEls(doc);
  els.open = doc.createElement("button");
  els.open.disabled = true;
  F.renderFlashControls(doc, els, view({ conn: "unreachable", app_found: false }, {}));
  assert.ok(els.open.classList.contains("hidden"));
  assert.equal(msgOf(els.note), null, "怎么办写在「闪购助手」那一行，按钮下面不再说一遍");
  assert.equal(msgOf(els.desc), null, "发布闸开着、连不上：最底下那句不显示");
  F.renderFlashControls(doc, els, view({ conn: "unreachable", app_found: false }, { gated: true }));
  assert.deepEqual(msgOf(els.desc), STATUS_ONLY, "发布闸关着：照旧");
  F.renderFlashControls(doc, els, view({ conn: "unreachable", app_found: true }, {}));
  assert.ok(!els.open.classList.contains("hidden"));
  assert.equal(msgOf(els.note), null);
  assert.equal(els.open.disabled, true, "不碰 disabled");
  F.renderFlashControls(doc, els, view(calm({ app_found: false }), {}));
  assert.ok(els.open.classList.contains("hidden"));
  // 没给 open 这个节点（老调用）：照常画别的
  delete els.open;
  F.renderFlashControls(doc, els, view(calm(), {}));
  assert.ok(!els.stop.classList.contains("hidden"));
});

test("版本门槛：认得出且低于 0.8.0 只留「打开」，另有一行「控制功能　需要更新」；认不出的照常出按钮", () => {
  assert.deepEqual(F.FLASH_CONTROL_SINCE, [0, 8, 0]);
  const gate = ["从这里开始、停止闪购，需要闪购助手 0.8.0 或更高版本。", "更新前，在专用 Chrome 的闪购面板中操作。"];
  // 四段的照样比（闪购助手真的发四段版本号，它的说明里有 0.9.2.1）：0.7.0.1、0.7.9.9 都比 0.8.0 旧
  for (const v of ["0.7.2", "0.7.10", "0.7", "0.1.0-beta", "0.7.99+build", "0.7.0.1", "0.7.9.9", "0.7.999999.999999",
                   "0.7.9.9-rc1"]) {
    assert.equal(F.flashControlTooOld({ app_version: v }), true, v);
    const got = view(idle({ app_version: v }), {});
    assert.deepEqual(shown(got), [], v);
    assert.equal(got.any, false);
    assert.deepEqual([got.tooOld, got.note], [true, null], v);
    const [first, row, ...rest] = F.flashLines(idle({ app_version: v }), 0);
    assert.deepEqual([F.flashLineText(first), F.flashLineText(row), rest], ["闪购助手：未开始", "控制功能：需要更新", []], v);
    assert.deepEqual([row.tone, row.attn, row.detail], ["warn", false, gate], "黄灯，但不算要人处理：" + v);
    assert.equal(F.flashNeedsAttention(idle({ app_version: v }), 0), false);
  }
  // 认得出且不旧的照常出；认不出的（带 v、带 x、五段、末尾一个点、段太长）也照常出，回来 404 / 405 再说
  for (const v of ["0.8.0", "0.8", "0.8.2", "0.9.0", "0.9.2", "0.9.2.1", "0.8.0.0", "0.8.0.1", "0.10.0", "1.0.0",
                   "0.8.0-rc1", "0.9.2.1-rc1", "v0.7.0", "0.7.x", "0.7.0.x", "0.7.0.1.5", "0.7.9.9.", "0.7.0.1234567",
                   "", null, 7, "abc"]) {
    assert.equal(F.flashControlTooOld({ app_version: v }), false, String(v));
    assert.deepEqual(shown(view(idle({ app_version: v }), {})), ["start"], String(v));
    assert.ok(!F.flashLines(idle({ app_version: v }), 0).some((l) => l.kind === "controls"), String(v));
  }
  // 列表是空的：「控制功能」不算有话说，「商品　无」照旧写
  assert.deepEqual(lines(calm({ app_version: "0.7.3", products: [] })), ["闪购助手：运行中", "控制功能：需要更新", "商品：无"]);
  // 画出来：黄灯带给读屏听的「（提醒）」
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  F.renderFlashPanel(doc, els, calm({ app_version: "0.7.3" }), { now: NOW });
  const drawn = els.detail.children[0];
  assert.deepEqual([rowText(drawn), drawn.querySelector(".lamp").className, drawn.querySelector(".sr-only").textContent],
                   ["控制功能：需要更新", "lamp warn", "（提醒）"]);
  assert.deepEqual(F.flashVersionParts("0.8"), [0, 8, 0, 0]);
  assert.deepEqual(F.flashVersionParts("0.8.0"), [0, 8, 0, 0]);
  assert.deepEqual(F.flashVersionParts("12.3.45-x"), [12, 3, 45, 0]);
  assert.deepEqual(F.flashVersionParts("0.9.2.1"), [0, 9, 2, 1]);
  assert.deepEqual(F.flashVersionParts("0.9.2.1-rc1"), [0, 9, 2, 1]);
  assert.deepEqual(F.flashVersionParts("0.8.0.0"), [0, 8, 0, 0]);
  for (const v of ["0.8.x", "v0.9.2.1", "0.9.2.x", "0.9.2.1.5", "0.9.2.1.", "0.9.2.1234567", "0.9..1", "9"]) {
    assert.equal(F.flashVersionParts(v), null, v);
  }
  // 第四段也比，没写的段当 0
  const parts = F.flashVersionParts;
  assert.equal(F.flashVersionOlder(parts("0.9.2"), parts("0.9.2.1")), true, "0.9.2 比 0.9.2.1 旧");
  assert.equal(F.flashVersionOlder(parts("0.9.2.1"), parts("0.9.2")), false);
  assert.equal(F.flashVersionOlder(parts("0.9.2.1"), parts("0.9.2.1")), false);
  assert.equal(F.flashVersionOlder(parts("0.9.2.1"), parts("0.9.2.2")), true);
  assert.equal(F.flashVersionOlder(parts("0.9.2.9"), parts("0.9.3")), true);
  assert.equal(F.flashVersionOlder(parts("0.7.9.9"), F.FLASH_CONTROL_SINCE), true, "0.7.9.9 仍比 0.8.0 旧");
  assert.equal(F.flashVersionOlder(parts("0.8.0.0"), F.FLASH_CONTROL_SINCE), false, "0.8.0.0 就是 0.8.0");
  assert.equal(F.flashVersionOlder(parts("0.8"), F.FLASH_CONTROL_SINCE), false);
});

const GIVEAWAY = { text: "「自动发布」开启时，Giveaway 将同时开始", tone: "warn" };   // 发出去收不回：不收进详情
test("没在运行：出「开始」（页面 ok、不在商品列表时能点）；武装后写「确认开始」", () => {
  for (const page of ["ok", "no_list"]) {
    const v = view(idle({ page }), {});
    assert.deepEqual(shown(v), ["start"]);
    assert.deepEqual(usable(v), ["start"]);
    assert.equal(v.start.text, "开始");
    assert.equal(v.note, null);
    assert.equal(v.any, true);
  }
  assert.equal(view(idle(), { armed: true }).start.text, "确认开始");
  assert.deepEqual(view(idle(), { armed: true }).note, GIVEAWAY);
  assert.equal(view(calm({ running: null, paused_reason: null }), {}).start.shown, true, "running 读不出也当没在运行");
});

test("页面没准备好（no_page、login_required、captcha、loading、error、认不出的）：开始不能点，照 page 说一句只给读屏（上面那一行已经写着）；武装的字不出", () => {
  // decisions-step2（用户 10-27 定）：旁边一句说明为什么，照 /status 的 page 文案——和「商品后台」那一行是同一个词
  const want = {
    no_page: { name: "商品后台", text: "未打开", srOnly: true },
    login_required: { name: "商品后台", text: "未登录", srOnly: true },
    captcha: { name: "商品后台", text: "需要验证码", srOnly: true },
    loading: { name: "商品后台", text: "加载中", srOnly: true },
    error: { name: "商品后台", text: "无法读取", srOnly: true },
    maintenance: { name: "商品后台", text: "", code: "maintenance", srOnly: true },          // 认不出的代码原样（translate="no"）
    // 连 page 都没有：上面没有「商品后台」那一行，这里才露出来
    "": { name: "商品后台", text: "未就绪", tone: "", detail: ["页面就绪后，才能从这里开始或继续。"] },
  };
  for (const [page, note] of Object.entries(want)) {
    const state = idle({ page: page || null, paused_reason: null });
    const v = view(state, { armed: true });
    assert.deepEqual(shown(v), ["start"], page);
    assert.deepEqual(usable(v), [], page);
    assert.equal(v.start.text, "开始");
    assert.deepEqual(v.note, note, page);
    observed(v.note.text);
    if (!page) assert.ok(!lines(state).some((l) => l.startsWith("商品后台")));
    if (page) assert.ok(lines(state).includes(F.flashLineText(note)), "和「商品后台」那一行同一个词：" + page);
  }
  // 确认框里点了取消的暂停、页面没准备好：继续不能点，旁边同样照 page 说
  const v = view(calm({ paused_reason: "user_interaction", page: "loading" }), {});
  assert.deepEqual(shown(v), ["stop", "resume"]);
  assert.deepEqual(usable(v), ["stop"]);
  assert.deepEqual(v.note, { name: "商品后台", text: "加载中", srOnly: true });
});

test("在运行：出「停止」；确认框里点了取消的暂停另出「继续」；验证码暂停时停止照样能点", () => {
  let v = view(calm(), {});
  assert.deepEqual(shown(v), ["stop"]);
  assert.deepEqual(usable(v), ["stop"]);
  assert.equal(v.stop.text, "停止闪购");   // 12-16 起写全（设计 R1 第 3 条）
  v = view(calm({ paused_reason: "user_interaction" }), {});
  assert.deepEqual(shown(v), ["stop", "resume"]);
  assert.deepEqual(usable(v), ["stop", "resume"]);
  assert.equal(v.resume.text, "继续");
  v = view(calm({ page: "captcha", paused_reason: "captcha" }), {});
  assert.deepEqual(usable(v), ["stop"], "契约：验证码只拦开始和继续");
  assert.equal(v.note, null);
  v = view(calm({ paused_reason: "error" }), {});
  assert.deepEqual(shown(v), ["stop"], "别的暂停原因不出继续（继续只对应确认框里点了取消）");
});

const AWAITING = { text: "处理确认框后，才能从这里停止闪购。", srOnly: true };
test("确认框弹着（awaiting_approval）：停止不能点，为什么写在「闪购助手　待确认」的详情里，按钮旁边同一句只给读屏", () => {
  const v = view(calm({ paused_reason: "awaiting_approval" }), {});
  assert.deepEqual(shown(v), ["stop"]);
  assert.deepEqual(usable(v), []);
  assert.deepEqual(v.note, AWAITING);
  observed(v.note.text);
  assert.ok(F.flashLines(calm({ paused_reason: "awaiting_approval" }), 0)[0].detail.includes(v.note.text));
});

test("在途：本页刚点的（pending）或状态里 phase=sending，三颗都不能点，按下的那颗写「发送中」，不写说明", () => {
  let v = view(calm({ paused_reason: "user_interaction" }), { pending: "stop" });
  assert.deepEqual(usable(v), []);
  assert.equal(v.stop.text, "发送中");
  assert.equal(v.resume.text, "继续");
  v = view(idle({ control: { action: "start", phase: "sending" } }), { armed: true });
  assert.deepEqual(usable(v), []);
  assert.equal(v.start.text, "发送中");
  v = view(idle({ page: "loading", paused_reason: null, control: { action: "start", phase: "sending" } }), {});
  assert.equal(v.note, null, "在途时按钮旁边不写页面那句");
  v = view(calm({ paused_reason: "awaiting_approval" }), { pending: "stop" });
  assert.equal(v.note, null);
  assert.deepEqual(usable(view(calm(), { pending: "bogus" })), ["stop"], "认不出的 pending 不算");
});

test("等生效：按下的那颗写「正在开始…」「正在停止…」「正在继续…」、不能点；开始、继续也不能点，停止照样能点", () => {
  let v = view(idle({ page: "loading", paused_reason: null, control: { action: "start", phase: "waiting" } }), { armed: true });
  assert.deepEqual(shown(v), ["start"]);
  assert.deepEqual(usable(v), []);
  assert.equal(v.start.text, "正在开始…");
  assert.equal(v.note, null, "过渡里按钮旁边不写页面那句，免得和「正在开始…」打架");
  v = view(calm({ control: { action: "stop", phase: "waiting" } }), {});
  assert.deepEqual(usable(v), []);
  assert.equal(v.stop.text, "正在停止…");
  v = view(calm({ paused_reason: "user_interaction", control: { action: "resume", phase: "waiting" } }), {});
  assert.equal(v.resume.text, "正在继续…");
  assert.deepEqual(usable(v), ["stop"], "停是安全的方向：等继续生效时照样能停");
  // 状态已经显示生效了（后端下一跳就收掉 control）：照生效后的样子画
  v = view(calm({ control: { action: "start", phase: "waiting" } }), {});
  assert.deepEqual(usable(v), ["stop"]);
  v = view(idle({ control: { action: "stop", phase: "waiting" } }), {});
  assert.deepEqual(usable(v), ["start"]);
  assert.equal(v.start.text, "开始");
});

test("停止还在排队（stop_pending，闪购助手 0.10 起）：开始、继续不能点，旁边写排队那句，胶囊写「正在停止…」；没有这个键、false、null 照旧", () => {
  const QUEUED = { text: "「停止」排队中", tone: "", detail: ["停止送达页面后，才能再次开始。"] };
  let v = view(idle({ stop_pending: true }), { armed: true });
  assert.deepEqual(shown(v), ["start"]);
  assert.deepEqual(usable(v), []);
  assert.equal(v.start.text, "开始", "不能点的不写「确认开始」");
  assert.deepEqual(v.note, QUEUED);
  assert.deepEqual(F.flashChip(idle({ stop_pending: true }), 0), { tone: "idle", text: "正在停止…" });
  assert.deepEqual(F.flashChip(calm({ stop_pending: true }), 0), { tone: "idle", text: "正在停止…" }, "在运行、还在排队：不写「运行中」");
  // 停止已接受、在等生效：running 已经是 false，但还在排队，不算停成
  const waiting = idle({ stop_pending: true, control: { action: "stop", phase: "waiting" } });
  assert.equal(F.flashControlDone("stop", waiting), false);
  v = view(waiting, {});
  assert.deepEqual(usable(v), []);
  assert.deepEqual(v.note, QUEUED);
  // 还在运行、停止在排队：停止照样能点，继续不能点
  v = view(calm({ paused_reason: "user_interaction", stop_pending: true }), {});
  assert.deepEqual(shown(v), ["stop", "resume"]);
  assert.deepEqual(usable(v), ["stop"]);
  assert.deepEqual(v.note, QUEUED);
  // 重试那句盖过它
  v = view(idle({ stop_pending: true, control: { action: "stop", phase: "retrying" } }), {});
  assert.deepEqual(v.note, { text: "「停止」未完成，正在重试…", tone: "warn" });
  // 它盖过确认框那句、页面没准备好那句（契约：页面在刷新、没打开时停止就排着，这两句正好会撞上）
  assert.deepEqual(view(calm({ paused_reason: "awaiting_approval", stop_pending: true }), {}).note, QUEUED);
  for (const page of ["login_required", "loading", "no_page"]) {
    assert.deepEqual(view(idle({ page, stop_pending: true }), {}).note, QUEUED, page);
  }
  // 在途（本页刚点出去、后端还没回话）时照旧不写
  assert.equal(view(idle({ stop_pending: true }), { pending: "stop" }).note, null, "在途时不写");
  assert.equal(view(calm({ stop_pending: true, control: { action: "stop", phase: "sending" } }), {}).note, null, "在途时不写");
  // 没有这个键（旧版闪购助手）、false、null：和以前一样。夹具里带着 "stop_pending": null，没有这个键的那一格要真的删掉它
  for (const value of [undefined, false, null]) {
    const s = idle();
    if (value === undefined) delete s.stop_pending; else s.stop_pending = value;
    assert.equal("stop_pending" in s, value !== undefined, String(value));
    assert.deepEqual(usable(view(s, {})), ["start"], String(value));
    assert.equal(view(s, {}).note, null, String(value));
    assert.deepEqual(F.flashChip(s, 0), { tone: "idle", text: "未开始" }, String(value));
    assert.equal(F.flashControlDone("stop", s), true, String(value));
  }
  assert.deepEqual(F.flashRefusedLine("stop_pending", "start"), QUEUED, "和被拒时的那句是同一句");
  for (const t of [QUEUED.text, ...QUEUED.detail]) observed(t);
});

test("停止还在排队时不写「未开始」，写「正在停止…」（同胶囊）；不排队、别的暂停原因照旧写", () => {
  const NOT_STARTED = "闪购助手：未开始";
  const queued = idle({ stop_pending: true });
  assert.deepEqual([queued.running, queued.paused_reason, queued.stop_pending], [false, "not_started", true]);
  assert.ok(!lines(queued).includes(NOT_STARTED));
  assert.deepEqual(lines(queued), ["闪购助手：正在停止…"]);
  assert.deepEqual(F.flashChip(queued, 0), { tone: "idle", text: "正在停止…" });
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  F.renderFlashPanel(doc, els, queued, { now: NOW });
  assert.equal(els.state.textContent, "正在停止…");
  assert.equal(helperOf(els).value, "正在停止…");
  assert.ok(els.detail.classList.contains("hidden"));
  // 没有这个键、false、null：照旧写
  for (const value of [undefined, false, null]) {
    const s = idle();
    if (value === undefined) delete s.stop_pending; else s.stop_pending = value;
    assert.deepEqual(lines(s), [NOT_STARTED], String(value));
  }
  // 排着队、但停着的原因是别的（确认框里点了取消的暂停）：那句照常写，是要处理的
  const paused = calm({ paused_reason: "user_interaction", stop_pending: true, attention: ["paused"] });
  assert.deepEqual(lines(paused), ["闪购助手：已暂停"]);
  assert.equal(F.flashLines(paused, 0)[0].attn, true);
});

test("和本地服务断开：三颗都不能点（点了也发不出去）；形状不对的 control 当没有", () => {
  const v = view(calm({ paused_reason: "user_interaction" }), { offline: true });
  assert.deepEqual(shown(v), ["stop", "resume"]);
  assert.deepEqual(usable(v), []);
  assert.equal(v.stop.text, "停止闪购");   // 12-16 起写全（设计 R1 第 3 条）
  for (const control of [[], "start", { action: "pause", phase: "waiting" }, { action: "start", phase: "done" }, { action: "start" }]) {
    assert.equal(F.flashActiveControl(idle({ control })), null, JSON.stringify(control));
    assert.deepEqual(usable(view(idle({ control }), {})), ["start"], JSON.stringify(control));
  }
});

test("停止在后端等着再试（phase=retrying）：停止写「重试中」、不能点；开始、继续照常能点（点了重试作废）；旁边说一句，连不上时也说", () => {
  const retrying = { action: "stop", phase: "retrying" };
  const NOTE = { text: "「停止」未完成，正在重试…", tone: "warn" };
  assert.deepEqual(F.flashActiveControl(calm({ control: retrying })), retrying);
  let v = view(calm({ control: retrying }), {});
  assert.deepEqual(shown(v), ["stop"]);
  assert.deepEqual(usable(v), []);
  assert.equal(v.stop.text, "重试中");
  assert.deepEqual(v.note, NOTE);
  observed(NOTE.text);
  v = view(calm({ paused_reason: "user_interaction", control: retrying }), {});
  assert.deepEqual(usable(v), ["resume"], "继续照常能点：后端把还没发的重试作废");
  v = view(idle({ control: retrying }), {});
  assert.deepEqual(usable(v), ["start"]);
  assert.equal(v.start.text, "开始");
  v = view(calm({ paused_reason: "awaiting_approval", control: retrying }), {});
  assert.deepEqual(v.note, NOTE, "重试那句盖过确认框那句");
  for (const conn of ["unreachable", "bad_response", "checking"]) {
    v = view({ conn, stale: false, products: [], alerts: [], attention: [], control: retrying }, {});
    assert.deepEqual(shown(v), [], conn);
    assert.deepEqual(v.note, NOTE, "连不上时一颗按钮都不出，这句照样写：" + conn);
    assert.equal(v.any, false);
  }
  v = view(calm({ control: retrying }), { pending: "start" });
  assert.equal(v.note, null, "本页刚点了开始、还在途：不写重试那句");
  assert.equal(F.FLASH_STOP_RETRY_SEC, 30);
  assert.equal(F.FLASH_STOP_RETRY_GAP_SEC, 3);
});

test("发布闸关着（gated）：「开始」「继续」都不出，只剩停止；版本那句只说停止；确认框里点了取消的暂停照旧叫人去面板上点继续", () => {
  const gated = { gated: true };
  let v = view(idle(), gated);
  assert.deepEqual(shown(v), [], "没在运行：一颗都不出（开始在闸后面）");
  assert.equal(v.any, false);
  assert.equal(v.note, null);
  assert.equal(v.gated, true);
  v = view(idle({ page: "login_required", paused_reason: null }), gated);
  assert.equal(v.note, null, "开始不在：页面那句不写在按钮旁边（「商品后台」那一行照样说）");
  v = view(calm(), gated);
  assert.deepEqual(usable(v), ["stop"]);
  v = view(calm({ paused_reason: "user_interaction" }), gated);
  assert.deepEqual(shown(v), ["stop"], "继续也在闸后面");
  v = view(calm({ paused_reason: "awaiting_approval" }), gated);
  assert.deepEqual(v.note, AWAITING);
  v = view(idle({ app_version: "0.7.3" }), gated);
  assert.deepEqual([v.note, v.tooOld], [null, true]);
  const old = (ui) => F.flashLines(idle({ app_version: "0.7.3" }), 0, ui)[1];
  assert.equal(F.flashLineText(old(gated)), "控制功能：需要更新");
  assert.equal(observed(old(gated).detail[0]), "从这里停止闪购，需要闪购助手 0.8.0 或更高版本。");
  assert.equal(old({}).detail[0], "从这里开始、停止闪购，需要闪购助手 0.8.0 或更高版本。", "开闸以后照旧");
  v = view(calm({ control: { action: "stop", phase: "retrying" } }), gated);
  assert.equal(v.stop.text, "重试中");
  assert.equal(view(calm(), {}).gated, false);
  // 详情：没有「继续」按钮，照旧叫人去闪购助手的面板上点
  const paused = calm({ paused_reason: "user_interaction", attention: ["paused"] });
  assert.equal(F.flashLines(paused, 0)[0].detail[1], "点「继续」后恢复自动续开。");
  assert.equal(F.flashLines(paused, 0, gated)[0].detail[1], "在专用 Chrome 的闪购面板中点「继续」，恢复自动续开。");
});

test("「开始」点两下：第一下武装；武装后 400 毫秒内的第二下不算；400 毫秒到 6 秒之间才发；满 6 秒（或时钟往回走）重新武装", () => {
  assert.equal(F.FLASH_START_CONFIRM_MS, 6000);
  assert.equal(F.FLASH_START_GUARD_MS, 400);
  const t = 1759000000000;
  assert.equal(F.flashStartClick(null, t), "arm");
  assert.equal(F.flashStartClick(undefined, t), "arm");
  assert.equal(F.flashStartClick(t, t), "ignore", "双击一次：第二下几乎同时到");
  assert.equal(F.flashStartClick(t, t + 399), "ignore");
  assert.equal(F.flashStartClick(t, t + 400), "send");
  assert.equal(F.flashStartClick(t, t + 5999), "send");
  assert.equal(F.flashStartClick(t, t + 6000), "arm");
  assert.equal(F.flashStartClick(t, t - 1), "arm");
  assert.equal(F.flashStartClick(t, NaN), "arm");
});

test("不用浏览器自带的确认框（直播助手平台轮廓 §4.4，R17）：它弹着时整个页面的脚本停住，字幕和报警都不刷新", () => {
  const { readFileSync } = require("node:fs");
  const src = readFileSync(require.resolve("../web/flash.js"), "utf8");
  assert.ok(!/\bconfirm\s*\(/.test(src), "web/flash.js 里不许有 confirm(");
});

test("「开始」第一下的编号：16 位十六进制，每次新的；和后端 flash_sale.ARM_ID 认的字符对得上", () => {
  const ids = new Set();
  for (let i = 0; i < 50; i++) {
    const id = F.flashNewArmId();
    assert.match(id, /^[0-9a-f]{16}$/);
    ids.add(id);
  }
  assert.equal(ids.size, 50);
  assert.equal(F.flashNewArmId(() => 0), "0".repeat(16));
  assert.equal(F.flashNewArmId(() => 0.9999999), "f".repeat(16));
});

// ---- 结果的话 ---------------------------------------------------------------------------------

const result = (error, action = "start") => F.flashResultLine({ type: "flash_control_result", action, ok: false, error });

const NAME = { start: "开始", stop: "停止", resume: "继续" };
test("接受了不写（状态自己会说）；本程序这边的代码说走到了哪一步", () => {
  assert.equal(F.flashResultLine({ type: "flash_control_result", action: "start", ok: true, error: null }), null);
  assert.equal(F.flashResultLine(null), null);
  const LOOK = "查看状态是否变化。";
  // 每个代码：主行里动作后面那半句，详情；[动作] 表示只会是这一个动作的
  const want = {
    no_status: ["未发送", ["未获取到闪购助手的状态。"]],
    no_token: ["未发送", ["无法读取闪购助手的控制密钥。", "重新打开闪购助手后重试。"]],
    unreachable: ["未发送", ["无法连接闪购助手。"]],
    no_answer: ["已发送，结果未知", ["闪购助手未响应。", LOOK]],
    bad_reply: ["已发送，结果未知", ["无法读取闪购助手的返回内容。", LOOK]],
    no_control: ["未执行", ["此版本的闪购助手不支持从这里控制。"]],
    failed: ["出错，结果未知", ["LiveCueDesk 处理指令时出错。", LOOK]],
    local_only: ["未发送", ["「开始」和「继续」只能在 LiveCueDesk 中操作。"]],
    not_confirmed: ["未发送", ["「开始」需要点两次确认。", "两次间隔应大于 0.4 秒、小于 6 秒。"], "start"],
    in_flight: ["未发送", ["上一条指令仍在发送。", "有结果后，再次点「停止闪购」。"], "stop"],
  };
  for (const [code, [said, detail, only]] of Object.entries(want)) {
    for (const action of only ? [only] : ["start", "stop", "resume"]) {
      const got = result(code, action);
      assert.deepEqual(got, { text: "「" + NAME[action] + "」" + said, tone: "warn", detail }, code);
      for (const t of [got.text, ...got.detail]) observed(t);
    }
  }
  assert.deepEqual(Object.keys(want).concat(["not_seen"]).sort(), F.FLASH_OWN_ERRORS.slice().sort(), "每个本程序的代码都有话说");
  // 「开始」那句里写着的两个数就是判断用的那两个
  assert.deepEqual([F.FLASH_START_GUARD_MS, F.FLASH_START_CONFIRM_MS], [400, 6000]);
  // 动作认不出：不编一个名字，原样显示代码
  assert.deepEqual(result("no_token", "pause"), { text: "返回代码：", code: "no_token", tone: "warn" });
});

test("等满 30 秒没看到生效（not_seen）：按动作各一句，只写没看到；动作认不出就原样显示代码", () => {
  const want = { start: "指令已被接受，30 秒内状态未显示为运行中。", stop: "指令已被接受，30 秒内状态未显示为停止。",
                 resume: "指令已被接受，30 秒内状态未显示为恢复运行。" };
  for (const [action, detail] of Object.entries(want)) {
    assert.deepEqual(result("not_seen", action), { text: "「" + NAME[action] + "」未确认", tone: "warn", detail: [detail] });
    observed(detail);
  }
  assert.deepEqual(result("not_seen", "pause"), { text: "返回代码：", code: "not_seen", tone: "warn" });
});

test("闪购助手 409 的代码：主行说这一下怎么了，契约里这个代码的意思在详情里；认不出的原样（不猜原因）", () => {
  const same = {                                  // 三个动作都可能收到、只换动作名的
    loading: ["未执行", ["页面加载中，稍后重试。"]],
    busy: ["未执行", ["闪购助手正忙，稍后重试。"]],
    error: ["未被接受", ["闪购助手报告页面出错。", "查看状态是否变化，再决定是否重试。"]],
  };
  for (const [code, [said, detail]] of Object.entries(same)) {
    for (const action of ["start", "stop", "resume"]) {
      assert.deepEqual(result(code, action), { text: "「" + NAME[action] + "」" + said, tone: "warn", detail }, code);
    }
    detail.forEach(observed);
  }
  const want = [
    ["already_running", "start", { text: "闪购已在运行", tone: "on" }],
    ["paused", "start", { text: "闪购已暂停", tone: "warn", detail: ["使用「继续」恢复，不是「开始」。"] }],
    ["not_running", "stop", { text: "闪购已停止", tone: "", detail: ["闪购原本未在运行，无需再次停止。"] }],
    ["not_running", "resume", { text: "闪购未开始", tone: "", detail: ["使用「开始」启动闪购。"] }],
    ["not_paused", "resume", { text: "闪购未暂停", tone: "" }],
    ["stop_pending", "start", { text: "「停止」排队中", tone: "", detail: ["停止送达页面后，才能再次开始。"] }],
    ["superseded", "stop", { text: "「停止」未执行", tone: "warn",
                             detail: ["停止之后，页面上又点了「开始」。", "仍需停止时，再次点「停止闪购」。"] }],
    ["no_response", "stop", { text: "「停止」未执行", tone: "warn", detail: ["页面未响应，此指令不会自动补做。"] }],
  ];
  for (const [code, action, line] of want) {
    assert.deepEqual(result(code, action), line, code + " " + action);
    for (const t of [line.text, ...(line.detail || [])]) observed(t);
  }
  // 页面和确认框的四种：详情和上面「商品后台」「闪购助手　待确认」两行的同一套；待确认那一行最后一句说的是停止，这里点的是开始、继续，不写
  const declined = {
    no_page: ["在专用 Chrome 中打开商品后台（LIVE Manager）后，才能开始闪购。"],
    login_required: ["在专用 Chrome 中登录 TikTok 后继续。"],
    captcha: ["在专用 Chrome 中完成验证。"],
    awaiting_approval: ["1. 在专用 Chrome 中核对确认框的内容。", "2. 点「确定」或「取消」。"],
  };
  for (const [code, detail] of Object.entries(declined)) {
    for (const action of ["start", "resume"]) {
      assert.deepEqual(result(code, action), { text: "「" + NAME[action] + "」未被接受", tone: "warn", detail }, code);
    }
    detail.forEach(observed);
  }
  for (const action of ["start", "resume"]) {
    assert.deepEqual(result("no_response", action), { text: "「" + NAME[action] + "」结果未知，勿立即重试", tone: "warn",
      detail: ["页面未响应，无法确认指令是否执行。", "先查看状态是否变化，再决定是否重试。"] });
    observed(result("no_response", action).text);
  }
  // no_response：开始、继续是「结果未知，勿立即重试」（闪购助手 0.10 起，指令刚发出去连接就断了也回它，不叫人马上再点）；
  // 停止照旧是「不会补做」（契约里停止现在不会收到它，旧版回它就是没执行；再点一次停止是安全的）
  assert.equal(F.flashRefusedLine("no_response"), null, "没说是哪个动作：写不出主行，交给原样显示代码的那一句");
  assert.deepEqual(result("cooldown_x"), { text: "「开始」未被接受", tone: "warn", detail: [{ text: "返回代码：", code: "cooldown_x" }] });
  assert.deepEqual(result("x".repeat(60)), { text: "「开始」未被接受", tone: "warn", detail: [{ text: "返回代码：", code: "x".repeat(40) }] }, "代码截到 40 个字符");
  assert.deepEqual(result(null), { text: "「开始」未被接受", tone: "warn", detail: [{ text: "返回代码：", code: "?" }] });
  assert.deepEqual(result(403), { text: "「开始」未被接受", tone: "warn", detail: [{ text: "返回代码：", code: "?" }] });
});

test("停止被拒在确认框、验证码上（后端不再试）：说清去专用 Chrome 里点哪儿；开始、继续照旧写未被接受", () => {
  assert.deepEqual(result("awaiting_approval", "stop"),
                   { text: "「停止」未执行，有确认框", tone: "warn",
                     detail: ["1. 在专用 Chrome 中核对确认框，点「确定」或「取消」。", "2. 再次点「停止闪购」。"] });
  assert.deepEqual(result("captcha", "stop"),
                   { text: "「停止」未执行，需要验证码", tone: "warn",
                     detail: ["1. 在专用 Chrome 中完成验证。", "2. 再次点「停止闪购」。"] });
  for (const code of ["awaiting_approval", "captcha"]) {
    observed(result(code, "stop").text);
    assert.deepEqual(F.flashStopBlockedLine(code), result(code, "stop"));
    assert.equal(result(code, "start").text, "「开始」未被接受", code);
    assert.equal(result(code, "resume").text, "「继续」未被接受", code);
  }
  assert.equal(F.flashStopBlockedLine("busy"), null);
  assert.equal(result("busy", "stop").text, "「停止」未执行");
  assert.equal(result("in_flight", "stop").text, "「停止」未发送");
});

test("后端再试过的停止（tries 2 起）：详情第一行写试了几次；认不出的代码照样原样放在后面；tries 不对的不加", () => {
  const tried = (error, tries) => F.flashResultLine({ type: "flash_control_result", action: "stop", ok: false, error, tries });
  assert.deepEqual(tried("unreachable", 11), { text: "「停止」未发送", tone: "warn", detail: ["已尝试 11 次。", "无法连接闪购助手。"] });
  assert.deepEqual(tried("busy", 3), { text: "「停止」未执行", tone: "warn", detail: ["已尝试 3 次。", "闪购助手正忙，稍后重试。"] });
  assert.deepEqual(tried("no_status", 11), { text: "「停止」未发送", tone: "warn", detail: ["已尝试 11 次。", "未获取到闪购助手的状态。"] });
  assert.deepEqual(tried("captcha", 2),
                   { text: "「停止」未执行，需要验证码", tone: "warn",
                     detail: ["已尝试 2 次。", "1. 在专用 Chrome 中完成验证。", "2. 再次点「停止闪购」。"] });
  assert.deepEqual(tried("cooldown_x", 2), { text: "「停止」未被接受", tone: "warn",
                                             detail: ["已尝试 2 次。", { text: "返回代码：", code: "cooldown_x" }] });
  for (const tries of [undefined, null, 1, 0, -3, 2.5, "3", NaN, Infinity]) {
    assert.deepEqual(tried("busy", tries), { text: "「停止」未执行", tone: "warn", detail: ["闪购助手正忙，稍后重试。"] }, String(tries));
  }
  assert.equal(F.flashResultLine({ type: "flash_control_result", action: "stop", ok: true, error: null, tries: 3 }), null,
               "再试以后接受了：不写，状态自己会说");
  tried("unreachable", 11).detail.forEach(observed);
});

test("别的 HTTP 状态：未被接受，详情里带代码", () => {
  assert.deepEqual(result("http_403"), { text: "「开始」未被接受", tone: "warn", detail: ["闪购助手返回错误（代码 403）。"] });
  assert.deepEqual(result("http_302"), { text: "「开始」未被接受", tone: "warn", detail: ["闪购助手返回错误（代码 302）。"] });
  assert.deepEqual(result("http_409"), { text: "「开始」未被接受", tone: "warn", detail: ["闪购助手返回错误（代码 409）。"] });
  assert.deepEqual(result("http_4033"), { text: "「开始」未被接受", tone: "warn", detail: [{ text: "返回代码：", code: "http_4033" }] });
});

// ---- 不续开原因、卡片序号 ---------------------------------------------------------------------

test("不续开原因：七个代码各一句（0.8.2 的五个是闪购助手会话给的，next_to_pin 是 0.9.2 起的，top_n 是 0.9.2.2 起的），认不出的返回 null", () => {
  const want = { slot_1: "不续开：1 号位", top_n: "不续开：列表前排", next_to_pin: "不续开：即将置顶", no_stock: "不续开：无库存",
                 max_renewals: "不续开：已达续开上限", auto_start_off: "自动开始已关闭", no_position: "暂不续开：序号未知" };
  for (const [code, text] of Object.entries(want)) assert.equal(observed(F.flashSkipText(code)), text, code);
  for (const code of ["", "brand_new_reason", null, 1]) assert.equal(F.flashSkipText(code), null);
});

test("商品一行：不续开的原因写在细节最前面（认不出的写「不续开：」加原样的代码），不说「等续开」；序号单独给", () => {
  const running = { running: true, paused_reason: null };
  const slot = F.flashProductParts(product("stopped", { skip: "slot_1", position: 1, stock_left: 3 }), running, NOW);
  assert.deepEqual(slot.detail, ["不续开：1 号位", "库存 3"]);
  assert.equal(slot.position, 1);
  const odd = F.flashProductParts(product("pending", { skip: "brand_new_reason" }), running, NOW);
  assert.deepEqual(odd.detail, [{ text: "不续开：", code: "brand_new_reason" }]);
  assert.equal(odd.position, null);
  const plain = F.flashProductParts(product("stopped"), running, NOW);
  assert.deepEqual(plain.detail, ["等待续开"], "没有 skip 的照旧");
  const off = F.flashProductParts(product("stopped", { enabled: false, skip: "no_stock" }), running, NOW);
  assert.deepEqual(off.detail, ["不续开：无库存", "不自动续开"]);
  assert.equal(F.flashProductParts(product("live", { position: -1 }), running, NOW).position, null);
  assert.equal(F.flashProductParts(product("live", { position: 0 }), running, NOW).position, 0);
});

test("整张表：标题前写 #序号（不跟标题一起被省略号吃掉），认不出的不续开原因放进 translate=\"no\"，同一档按序号排", () => {
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  const state = calm({ products: [
    product("live", { id: "a", title: "Alpha (Fictional)", position: 12 }),
    product("live", { id: "b", title: "Beta (Fictional)", position: null }),
    product("live", { id: "c", title: "Gamma (Fictional)", position: 3, skip: "max_renewals" }),
    product("stopped", { id: "d", title: "Delta (Fictional)", position: 1, skip: "slot_1" }),
    product("pending", { id: "e", title: "Epsilon (Fictional)", position: 7, skip: "brand_new_reason" }),
  ], products_total: 5 });
  F.renderFlashPanel(doc, els, state, { now: NOW });
  const rows = els.products.children;
  assert.deepEqual(rows.map((li) => li.querySelector(".flash-title").textContent),
                   ["Epsilon (Fictional)", "Gamma (Fictional)", "Alpha (Fictional)", "Beta (Fictional)", "Delta (Fictional)"]);
  const pos = rows.map((li) => li.querySelector(".flash-pos"));
  assert.deepEqual(pos.map((el) => el && el.textContent), ["#7", "#3", "#12", null, "#1"]);
  const top = rows[0].querySelector(".flash-row-top");
  assert.equal(top.children[0], pos[0], "序号在标题前面");
  assert.ok(!top.children[1].children.includes(pos[0]), "序号不在 .flash-title（会被省略号截掉的那一截）里");
  assert.equal(rows[1].querySelector(".flash-row-detail").textContent, "不续开：已达续开上限");
  assert.equal(rows[4].querySelector(".flash-row-detail").textContent, "不续开：1 号位");
  const detail = rows[0].querySelector(".flash-row-detail");
  assert.equal(detail.textContent, "不续开：brand_new_reason");
  const code = detail.querySelector(".flash-code");
  assert.equal(code.textContent, "brand_new_reason");
  assert.equal(code.getAttribute("translate"), "no");
  assert.deepEqual([helperOf(els).value, els.detail.children.length], ["运行中", 0], "故意不续开的已停止不算卡住，不另写一行");
});

// ---- 渲染那一排、那一句 ---------------------------------------------------------------------------

test("renderFlashControls：发布闸关着时最底下那句只说停止；一颗都没有时写「仅显示状态」；去哪儿操作在详情里", () => {
  const doc = makeFlashDoc();
  const els = ctlEls(doc);
  F.renderFlashControls(doc, els, view(calm(), { gated: true }));
  assert.deepEqual(msgOf(els.desc), ONLY_STOP);
  assert.ok(els.start.classList.contains("hidden") && els.resume.classList.contains("hidden"));
  F.renderFlashControls(doc, els, view(idle(), { gated: true }));
  assert.deepEqual(msgOf(els.desc), STATUS_ONLY);
  F.renderFlashControls(doc, els, view(idle(), {}));
  assert.equal(msgOf(els.desc), null);
  // renderFlashPanel 把 gated 交给「闪购助手」那一行的详情
  const pels = makeEls(doc);
  const paused = calm({ paused_reason: "user_interaction", attention: ["paused"] });
  F.renderFlashPanel(doc, pels, paused, { now: NOW, gated: true });
  assert.equal(helperOf(pels).detail[1], "在专用 Chrome 的闪购面板中点「继续」，恢复自动续开。");
  F.renderFlashPanel(doc, pels, paused, { now: NOW });
  assert.equal(helperOf(pels).detail[1], "点「继续」后恢复自动续开。");
});

test("renderFlashControls：显隐、禁用、按钮上的字、旁边那句、最底下那句随那一排换", () => {
  const doc = makeFlashDoc();
  const els = ctlEls(doc);
  F.renderFlashControls(doc, els, view(calm({ paused_reason: "user_interaction" }), { pending: "resume" }));
  assert.ok(els.start.classList.contains("hidden") && els.start.disabled === true, "藏起来的也禁用（键盘碰不到）");
  assert.ok(!els.stop.classList.contains("hidden") && els.stop.disabled === true);
  assert.equal(els.resume.textContent, "发送中");
  assert.equal(msgOf(els.note), null);
  assert.equal(msgOf(els.desc), null);
  F.renderFlashControls(doc, els, view(idle({ app_version: "0.7.3" }), {}));
  assert.ok(["start", "stop", "resume"].every((k) => els[k].classList.contains("hidden")));
  assert.equal(msgOf(els.note), null);
  assert.equal(msgOf(els.desc), null, "版本太旧：「控制功能　需要更新」已经说了，不再写一句");
  F.renderFlashControls(doc, els, view({ conn: "unreachable" }, {}));
  assert.equal(msgOf(els.note), null);
  assert.equal(msgOf(els.desc), null, "发布闸开着、连不上：最底下那句不显示");
  F.renderFlashControls(doc, els, view(idle(), { armed: true }));
  assert.ok(!els.start.classList.contains("hidden") && els.start.disabled === false);
  assert.equal(els.start.textContent, "确认开始");
  assert.deepEqual(msgOf(els.note), { text: GIVEAWAY.text, tone: "warn", detail: [], srOnly: false, open: false }, "整句露着，没有箭头");
  assert.equal(msgOf(els.desc), null);
  // 上面几行里已经写着的只给读屏（按钮的 aria-describedby 照样念得到）；连 page 都没有的才露出来
  F.renderFlashControls(doc, els, view(idle({ page: "login_required", paused_reason: null }), {}));
  assert.deepEqual([msgOf(els.note).text, msgOf(els.note).srOnly], ["商品后台：未登录", true]);
  F.renderFlashControls(doc, els, view(calm({ paused_reason: "awaiting_approval" }), {}));
  assert.deepEqual([msgOf(els.note).text, msgOf(els.note).srOnly], [AWAITING.text, true]);
  F.renderFlashControls(doc, els, view(idle({ page: null, paused_reason: null }), {}));
  assert.deepEqual(msgOf(els.note), { text: "商品后台：未就绪", tone: "", detail: ["页面就绪后，才能从这里开始或继续。"], srOnly: false, open: false });
  assert.equal(els.note.text.querySelector(".sr-only").textContent, "：", "看得见的是「名称　状态」，冒号只给读屏");
});

test("最底下那句：发布闸开着、够不着闪购助手（连不上、读不出、正在查看）时不显示；版本太旧时也不显示；闸关着又没有键可出时写「仅显示状态」", () => {
  const doc = makeFlashDoc();
  const desc = (state, ui) => {
    const els = ctlEls(doc);
    F.renderFlashControls(doc, els, view(state, ui));
    return msgOf(els.desc);   // null = 这一句不显示
  };
  for (const state of [{ conn: "unreachable" }, { conn: "bad_response" }, { conn: "bad_response", why: "no_answer" },
                       { conn: "checking" }, { conn: "unreachable", app_found: false },
                       { conn: "unreachable", control: { action: "stop", phase: "retrying" } }]) {
    const v = view(state, {});
    assert.equal(v.unreached, true, JSON.stringify(state));
    assert.equal(v.any, false);
    assert.equal(desc(state, {}), null, JSON.stringify(state));
    assert.equal(desc(state, { offline: true }), null, JSON.stringify(state));
    assert.deepEqual(desc(state, { gated: true }), STATUS_ONLY, "闸关着：照旧，" + JSON.stringify(state));
  }
  // 连得上、当下没有键可出：版本太旧（开闸、关闸都一样）由「控制功能」那一行说；闸关着又没在运行才写
  assert.equal(view(idle({ app_version: "0.7.3" }), {}).unreached, false);
  assert.equal(desc(idle({ app_version: "0.7.3" }), {}), null);
  assert.equal(desc(idle({ app_version: "0.7.3" }), { gated: true }), null);
  assert.deepEqual(desc(idle(), { gated: true }), STATUS_ONLY);
  // 没有状态（没装闪购助手，按钮整颗不出现）：页面源码里的那句不动
  for (const state of [null, undefined]) {
    assert.equal(view(state, {}).unreached, false);
    assert.deepEqual(desc(state, {}), STATUS_ONLY);
  }
  // 连得上、有键：照旧
  assert.equal(view(calm(), {}).unreached, false);
  assert.equal(desc(calm(), {}), null);
  assert.deepEqual(desc(calm(), { gated: true }), ONLY_STOP);
});

test("开始、停止换键后的 1.5 秒里新换出来的那颗不收点击（flashStopTooSoon）：没换过键、满 1.5 秒、时钟往回走都不挡", () => {
  assert.equal(F.FLASH_STOP_FRESH_MS, 1500);
  const t = 1759000000000;
  assert.equal(F.flashStopTooSoon(null, t), false, "没换过键：一直露着、页面拿到第一份状态时就露着、原来那里一颗都没有");
  assert.equal(F.flashStopTooSoon(undefined, t), false);
  assert.equal(F.flashStopTooSoon(t, t), true);
  assert.equal(F.flashStopTooSoon(t, t + 1499), true);
  assert.equal(F.flashStopTooSoon(t, t + 1500), false);
  assert.equal(F.flashStopTooSoon(t, t - 1), false, "时钟往回走：停是安全的方向，不挡");
  assert.equal(F.flashStopTooSoon(t, NaN), false);
});

test("顶栏按钮：浮层关着时到的指令结果还没看过（unseenResult）就照「需处理」变色、title 写同一句；本来就要处理的不变；没有状态照旧不出现", () => {
  assert.deepEqual(F.flashButtonState(idle(), 0), { hidden: false, attn: false, title: "闪购 · 未开始" });
  assert.deepEqual(F.flashButtonState(idle(), 0, false), { hidden: false, attn: false, title: "闪购 · 未开始" });
  assert.deepEqual(F.flashButtonState(idle(), 0, true), { hidden: false, attn: true, title: "闪购 · 需处理" });
  assert.deepEqual(F.flashButtonState(calm(), 0, true), { hidden: false, attn: true, title: "闪购 · 需处理" });
  assert.deepEqual(F.flashButtonState({ conn: "unreachable" }, 0, true), { hidden: false, attn: true, title: "闪购 · 需处理" },
                   "连不上时到的（停止试了 11 次没发出）也一样");
  assert.deepEqual(F.flashButtonState(idle({ attention: ["page"] }), 0, true), F.flashButtonState(idle({ attention: ["page"] }), 0));
  assert.deepEqual(F.flashButtonState(null, 0, true), { hidden: true, attn: false, title: "闪购" });
  // 浮层里的胶囊不跟着变：它照状态写
  assert.deepEqual(F.flashChip(idle(), 0), { tone: "idle", text: "未开始" });
});

test("renderFlashNote：主行进念给读屏听的那一格，详情在外面、收着；认不出的代码放进 translate=\"no\" 的 span；纯文字也收；null 收掉", () => {
  const doc = makeFlashDoc();
  const { createDetails } = require("../web/detail.js");
  const details = createDetails(doc);
  const box = makeBox(doc);
  const paint = (line) => F.renderFlashNote(doc, box, line, details);
  paint(result("no_token"));
  assert.deepEqual(msgOf(box), { text: "「开始」未发送", tone: "warn", srOnly: false, open: false,
                                 detail: ["无法读取闪购助手的控制密钥。", "重新打开闪购助手后重试。"] });
  assert.equal(box.more.getAttribute("aria-label"), "详情：「开始」未发送");
  box.more.click();
  assert.equal(msgOf(box).open, true);
  paint(result("no_token"));
  assert.equal(msgOf(box).open, true, "同一件事重画：照旧开着");
  paint(result("unreachable"));
  assert.equal(msgOf(box).open, false, "主行一样、说的是另一件事：收起");
  paint(result("already_running"));
  assert.deepEqual(msgOf(box), { text: "闪购已在运行", tone: "on", detail: [], srOnly: false, open: false }, "没有详情就没有箭头");
  paint(result("cooldown_x"));
  assert.deepEqual([box.text.textContent, ...msgOf(box).detail], ["「开始」未被接受（提醒）", "返回代码：cooldown_x"]);
  assert.deepEqual(box.text.children.map((c) => [c.cls, c.textContent]), [[["sr-only"], "（提醒）"]], "黄灯：「（提醒）」只给读屏听");
  const code = box.detail.querySelector(".flash-code");
  assert.deepEqual([code.textContent, code.getAttribute("translate")], ["cooldown_x", "no"]);
  paint(result("cooldown_x"));
  assert.equal(box.detail.querySelector(".flash-code"), code, "同一句重画：不重建");
  paint("程序未连接，指令未发送");
  assert.deepEqual(msgOf(box), { text: "程序未连接，指令未发送", tone: null, detail: [], srOnly: false, open: false });
  assert.equal(box.text.children.length, 0);
  const evil = '<img src=x onerror="alert(1)">';
  paint(result(evil));
  assert.equal(box.detail.querySelector(".flash-code").textContent, evil.slice(0, 40));
  assert.equal(box.detail.querySelector("img"), null, "代码是文字，不是 HTML");
  paint(null);
  assert.equal(msgOf(box), null);
  assert.equal(box.text.textContent, "");
});
