// 顶栏「闪购」浮层的前端（web/flash.js，中文界面）。纯函数 + 渲染函数（假 DOM，同 tests/guard-dom.mjs）。
// 英文在 tests/flash.en.test.mjs；接线（app.js、index.html）在 tests/flash-button.test.mjs。
//
// 钉住的几件事：
// - 页面、暂停、商品状态都按闪购助手接口契约的代码映射；认不出的代码原样显示（放进 translate="no"），不给通用文案；
// - 只写观察，不写原因（同第八条的中文规矩）；
// - 排序：要人看的在前（卡住的、等续开的已停止、待开始、看不准），同一档保持原来的先后；
// - 未读：error 级、❌ 开头的 warn 级，按 (at_ms, text) 和「已看过」比；打开浮层才记成已看；
// - 先列 40 行，多的写「显示其余 N 个」；倒计时、本机时刻的写法；
// - 商品标题、记录正文是数据：标题标 translate="no"，正文带 class i18n-data；一律 textContent，不用 innerHTML。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { SAMPLE, NOW, makeFlashDoc, makeEls, product, st, AUTO_RENEW_OFF, autoRenewProduct, rowOf, rowText, helperOf, alertsRowOf } from "./flash-fixtures.mjs";

const require = createRequire(import.meta.url);
const F = require("../web/flash.js");
const { createDetails } = require("../web/detail.js");

// 同 tests/i18n_rules.py 的 ZH_LABELS / ZH_CAUSAL：flash.js 不在第八条家族里，但照同一个规矩写
const ZH_LABELS = /年龄|限流|封禁|封号|私密|观看限制|地区|风控|被挡|被墙|拦截|繁忙/;
const ZH_CAUSAL = /可能是|也可能|可能已|可能[^。；]*，或|多半|八成|应该是|大概是|估计是|似乎|好像|看起来是|因为|由于|导致|原因是|也许|或许|恐怕|不是[^。；]*问题/;
function observed(text) {
  assert.equal(typeof text, "string");
  assert.ok(!ZH_LABELS.test(text) && !ZH_CAUSAL.test(text), "猜了原因：" + text);
  return text;
}

const visible = (el) => !el.classList.contains("hidden");

test("语言确实是中文（不然下面全是空转）", () => {
  assert.equal(require("../web/i18n.js").UI_LANG, "zh");
});

// ---- 代码 → 文案 -----------------------------------------------------------------------------------

test("页面状态：契约的七个代码都有话说（ok 不说话），认不出的返回 null", () => {
  assert.equal(F.flashPageText("ok"), "");
  const want = {
    no_page: "未打开", login_required: "未登录", loading: "加载中", no_list: "未显示 Buy now 列表", captcha: "需要验证码", error: "无法读取",
  };
  const detail = {
    no_page: ["在专用 Chrome 中打开商品后台（LIVE Manager）后，才能开始闪购。"],
    login_required: ["在专用 Chrome 中登录 TikTok 后继续。"],
    loading: [],
    no_list: ["在专用 Chrome 的 LIVE Manager 中切换到 Buy now 列表。"],
    captcha: ["在专用 Chrome 中完成验证。"],
    error: ["页面无响应，或读取出错。", "在专用 Chrome 中检查 LIVE Manager 页面。"],
  };
  for (const [code, want] of Object.entries(detail)) {
    assert.deepEqual(F.flashPageDetail(code), want, code);
    want.forEach(observed);
  }
  for (const code of ["ok", "new_code", null]) assert.deepEqual(F.flashPageDetail(code), []);
  for (const [code, text] of Object.entries(want)) assert.equal(observed(F.flashPageText(code)), text, code);
  for (const code of ["", "new_code", null, undefined, 3]) assert.equal(F.flashPageText(code), null);
});

test("暂停原因：五个代码，认不出的返回 null", () => {
  const want = {
    not_started: "未开始", awaiting_approval: "待确认", user_interaction: "已暂停", captcha: "已暂停", error: "已暂停",
  };
  // 后果（不会自动续开）是名称下面的小字，不用点开；每一种暂停都有，认不出的也有
  assert.deepEqual(["not_started", "awaiting_approval", "user_interaction", "captcha", "error", "cooldown"].map(F.flashPausedSub),
                   ["", "处理前不会自动续开", "暂停期间不会自动续开", "暂停期间不会自动续开", "连续失败，暂停期间不会自动续开", "暂停期间不会自动续开"]);
  const detail = {
    not_started: [], captcha: [], cooldown: [],
    awaiting_approval: ["1. 在专用 Chrome 中核对确认框的内容。", "2. 点「确定」或「取消」。", "处理确认框后，才能从这里停止闪购。"],
    user_interaction: ["有一项批准被拒绝，闪购已暂停。", "在专用 Chrome 的闪购面板中点「继续」，恢复自动续开。"],
    error: ["连续失败次数过多，闪购已暂停。", "在专用 Chrome 的闪购面板中查看最近失败的记录。"],
  };
  for (const [code, want] of Object.entries(detail)) {
    assert.deepEqual(F.flashPausedDetail(code), want, code);
    want.forEach(observed);
  }
  assert.deepEqual(F.flashPausedDetail("user_interaction", true), ["有一项批准被拒绝，闪购已暂停。", "点「继续」后恢复自动续开。"]);
  for (const [code, text] of Object.entries(want)) assert.equal(observed(F.flashPausedText(code)), text, code);
  assert.equal(F.flashPausedText("cooldown"), null);
});

test("商品状态：七个代码，已停止、未开始与手机页同一句（同一句中文只许一种英文）", () => {
  const want = { live: "进行中", between_rounds: "两轮之间", stopped: "已停止", ended_by_user: "已手动结束",
                 pending: "待开始", unknown: "状态未知", no_sale: "没有闪购" };
  for (const [code, text] of Object.entries(want)) assert.equal(F.flashStateText(code), text, code);
  assert.equal(F.flashStateText("paused_by_tiktok"), null);
  assert.equal(F.flashStateTone("stopped"), "stop");
  assert.equal(F.flashStateTone("live"), "live");
  assert.equal(F.flashStateTone("whatever"), "other");
});

test("记录级别：error 八角、warn 三角、info ⓘ；认不出的按 info", () => {
  assert.deepEqual(F.flashLevel("error"), { level: "error", icon: "octagon", label: "需处理" });
  assert.deepEqual(F.flashLevel("warn"), { level: "warn", icon: "warn", label: "提醒" });
  assert.deepEqual(F.flashLevel("info"), { level: "info", icon: "info", label: "信息" });
  assert.deepEqual(F.flashLevel("debug"), F.flashLevel("info"));
});

// ---- 时间 -------------------------------------------------------------------------------------

test("倒计时：不到 1 小时 m:ss，到 1 小时 h:mm:ss，已经过了、不是数都写 0:00；不足 1 秒往上进", () => {
  assert.equal(F.flashCountdown(59000), "0:59");
  assert.equal(F.flashCountdown(59001), "1:00");
  assert.equal(F.flashCountdown(261000), "4:21");
  assert.equal(F.flashCountdown(3599000), "59:59");
  assert.equal(F.flashCountdown(3600000), "1:00:00");
  assert.equal(F.flashCountdown(3600000 + 61000), "1:01:01");
  assert.equal(F.flashCountdown(-5000), "0:00");
  assert.equal(F.flashCountdown(NaN), "0:00");
  assert.equal(F.flashCountdownText("ends", NOW + 261000, NOW), "剩余 4:21");
  assert.equal(F.flashCountdownText("next", NOW + 61000, NOW), "1:01 后下一轮");
});

test("本机时刻 HH:MM:SS（24 小时制、补零）；null、不是数写 --:--:--", () => {
  const ms = new Date(2026, 9, 27, 9, 5, 7).getTime();     // 本机时区的 09:05:07
  assert.equal(F.flashClock(ms), "09:05:07");
  assert.equal(F.flashClock(new Date(2026, 9, 27, 23, 59, 59).getTime()), "23:59:59");
  assert.equal(F.flashClock(null), "--:--:--");
  assert.equal(F.flashClock("x"), "--:--:--");
});

// ---- 未读 -------------------------------------------------------------------------------------

test("要看的记录：error 级，或 ❌ 开头的 warn 级（前面有空白也算）；info 带 ❌、warn 带 📦 都不算", () => {
  assert.ok(F.flashIsProblem({ level: "error", text: "x" }));
  assert.ok(F.flashIsProblem({ level: "warn", text: "❌ Toner Mist 250ml (Fictional): 续开后出现提示" }));
  assert.ok(F.flashIsProblem({ level: "warn", text: "  ❌ x" }));
  assert.ok(!F.flashIsProblem({ level: "warn", text: "📦 Calm Gel Mask x4 (Fictional): 1 个规格库存不足 5" }));
  assert.ok(!F.flashIsProblem({ level: "info", text: "❌ x" }));
  assert.ok(!F.flashIsProblem({ level: "warn", text: null }));
  assert.ok(!F.flashIsProblem(null));
});

test("未读按 (at_ms, text) 和「已看过」比：没看过时全算；看过以后只算更晚的、同一时刻没记过正文的", () => {
  const alerts = SAMPLE.alerts;
  assert.deepEqual(F.flashUnread(alerts, null).map((a) => a.text.slice(0, 1)), ["❌"]);
  const seen = F.flashSeenMark(alerts, null);
  assert.deepEqual(seen, { at: alerts[0].at_ms, texts: [alerts[0].text] });
  assert.deepEqual(F.flashUnread(alerts, seen), []);
  const later = alerts.concat([{ at_ms: alerts[5].at_ms + 1000, level: "error", text: "页面卡住" }]);
  assert.equal(F.flashUnread(later, seen).length, 1);
  const sameMs = alerts.concat([{ at_ms: alerts[0].at_ms, level: "warn", text: "❌ 另一句" }]);
  assert.equal(F.flashUnread(sameMs, seen).length, 1, "同一毫秒、正文不同：没看过");
  const older = [{ at_ms: alerts[0].at_ms - 1, level: "error", text: "更早的" }];
  assert.equal(F.flashUnread(older, seen).length, 0, "比看过的那条还早：不算新的");
  const both = F.flashSeenMark(sameMs, seen);
  assert.deepEqual(both, { at: alerts[0].at_ms, texts: [alerts[0].text, "❌ 另一句"] });
  assert.deepEqual(F.flashSeenMark([], seen), seen, "没有问题记录时原样保留");
  assert.deepEqual(F.flashSeenMark(older, seen), seen, "只往前走");
  assert.deepEqual(F.flashUnread(undefined, null), []);
});

test("存进 localStorage 的「已看过」：JSON 往返；读不出、形状不对都当没看过", () => {
  const seen = { at: 1793136662000, texts: ["❌ a", "❌ b"] };
  assert.deepEqual(F.flashParseSeen(JSON.stringify(seen)), seen);
  for (const raw of [null, "", "{", "[]", "null", '{"at":"1","texts":[]}', '{"at":1}', '{"at":1e999,"texts":[]}']) {
    assert.equal(F.flashParseSeen(raw), null, String(raw));
  }
  assert.deepEqual(F.flashParseSeen('{"at":5,"texts":["a",3,null]}'), { at: 5, texts: ["a"] });
});

// ---- 整体状态 -----------------------------------------------------------------------------------

test("胶囊与顶栏按钮：没有这个键就整颗不出现；连不上不变色；读不出、有提醒代码、陈旧、有未读才变色", () => {
  assert.deepEqual(F.flashButtonState(null, 0), { hidden: true, attn: false, title: "闪购" });
  assert.deepEqual(F.flashButtonState(undefined, 0).hidden, true);
  const cases = [
    [{ conn: "checking" }, 0, "checking", "检查中"],
    [{ conn: "unreachable" }, 0, "off", "未运行"],
    [{ conn: "bad_response", attention: ["bad_response"] }, 0, "attn", "需处理"],
    [st({ attention: [] }), 0, "ok", "运行中"],
    [st({ attention: ["stuck"] }), 0, "attn", "需处理"],
    [st({ attention: [] }), 1, "attn", "需处理"],
    [st({ attention: [], stale: true }), 0, "attn", "需处理"],
    [st({ attention: [], running: false, paused_reason: "not_started" }), 0, "idle", "未开始"],
    [st({ attention: [], running: false, page: "no_page", paused_reason: null }), 0, "idle", "未开始"],
    [{ conn: "who_knows" }, 0, "checking", "检查中"],
  ];
  for (const [state, unread, tone, text] of cases) {
    assert.deepEqual(F.flashChip(state, unread), { tone, text }, JSON.stringify(state).slice(0, 80));
    const b = F.flashButtonState(state, unread);
    assert.equal(b.hidden, false);
    assert.equal(b.attn, tone === "attn");
    assert.equal(b.title, "闪购 · " + text);
  }
  assert.equal(F.flashNeedsAttention({ conn: "unreachable", attention: ["stale"] }, 3), false, "连不上一律不变色");
});

const lines = (state, unread = 0) => F.flashLines(state, unread).map(F.flashLineText);
// 同一份样例，但没有商品卡住（stuck 都是 false）、后端也没报提醒
const calm = (extra = {}) => st(Object.assign({ attention: [], products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) },
                                              extra));

test("「闪购助手」那一行：检查中、未运行、无法读取、无响应（why=no_answer）、运行中", () => {
  assert.deepEqual(lines({ conn: "checking" }), ["闪购助手：检查中"]);
  assert.deepEqual(lines({ conn: "unreachable" }), ["闪购助手：未运行"]);
  assert.deepEqual(lines({ conn: "bad_response" }), ["闪购助手：无法读取"]);
  assert.deepEqual(lines({ conn: "bad_response", why: "json" }), ["闪购助手：无法读取"]);
  // 闪购助手卡住时端口照样连得上、只是不回话：要人看（变色），也不能说它「没在运行」
  const frozen = { conn: "bad_response", why: "no_answer", attention: ["bad_response"] };
  assert.deepEqual(lines(frozen), ["闪购助手：无响应"]);
  assert.equal(F.flashLines(frozen, 0)[0].attn, true);
  const STEPS = ["1. 等待几秒，查看状态是否恢复。", "2. 仍未恢复时，在专用 Chrome 中按 ⌘Q 退出。", "3. 点「打开」。"];
  assert.deepEqual(F.flashLines(frozen, 0)[0].detail, STEPS);
  assert.deepEqual(F.flashLines({ conn: "bad_response" }, 0)[0].detail, STEPS);
  assert.deepEqual(F.flashChip(frozen, 0), { tone: "attn", text: "需处理" });
  assert.equal(F.flashButtonState(frozen, 0).attn, true);
  assert.deepEqual(lines(calm({ alerts: [] })), ["闪购助手：运行中"], "正常：只有绿灯这一行");
  assert.deepEqual(lines(st({ attention: [], products: [], alerts: [] })), ["闪购助手：运行中", "商品：无"]);
});

test("各行先后：闪购助手（陈旧、暂停、待确认写在这一行）→ 页面 → 卡住 → 认不出的提醒代码 → 只是说明现状的；没看过的记录不另写一行", () => {
  const all = st({ stale: true, updated_ms: new Date(2026, 9, 27, 21, 36, 7).getTime(), page: "no_list", running: true,
                   paused_reason: null, attention: ["stuck", "page", "stale", "new_thing"] });
  assert.deepEqual(lines(all, 2), [
    "闪购助手：状态未更新", "商品后台：未显示 Buy now 列表", "已停止的商品：1 个 · 超过 1 分钟", "需处理：new_thing",
  ]);
  assert.deepEqual(F.flashLines(all, 2)[0].detail, ["上次更新：21:36:07"]);
  assert.ok(F.flashLines(all, 2).every((l) => l.attn));
  const paused = st({ paused_reason: "awaiting_approval", attention: ["paused", "stuck"] });
  assert.deepEqual(lines(paused, 0).slice(0, 2), ["闪购助手：待确认", "已停止的商品：1 个 · 超过 1 分钟"]);
  const loading = st({ page: "loading", running: false, paused_reason: null, products: [], attention: [] });
  assert.deepEqual(lines(loading, 1), ["闪购助手：未开始", "商品后台：加载中"]);
  const odd = st({ page: "loading", running: false, paused_reason: null, products: [], attention: ["new_thing"] });
  assert.deepEqual(lines(odd), ["闪购助手：未开始", "需处理：new_thing", "商品后台：加载中"], "说明现状的排在要处理的后面");
  assert.deepEqual(F.flashLines(st({ stale: true, updated_ms: null, attention: ["stale"] }), 0)[0].detail, ["尚未收到状态。"]);
  // 暂停着、状态又是旧的：第一行写暂停，旧状态另起一行；只有旧状态时不另起
  const both = st({ stale: true, updated_ms: all.updated_ms, paused_reason: "error", attention: ["stale", "paused"], products: [] });
  assert.deepEqual(lines(both), ["闪购助手：已暂停", "状态更新：已停止"]);
  assert.deepEqual(F.flashLines(both, 0)[1].detail, ["上次更新：21:36:07"]);
  for (const l of [...F.flashLines(all, 2), ...F.flashLines(both, 0)]) {
    observed(F.flashLineText(l));
    (l.detail || []).forEach(observed);
  }
});

test("遇到验证码而暂停：闪购助手写已暂停，验证码写在「商品后台」那一行；页面已经报别的了，验证码那一行照样在，只出一行", () => {
  const paused = (page) => calm({ page, paused_reason: "captcha", attention: ["paused"] });
  assert.deepEqual(lines(paused("captcha")), ["闪购助手：已暂停", "商品后台：需要验证码"]);
  assert.deepEqual(lines(paused("ok")), ["闪购助手：已暂停", "商品后台：需要验证码"]);
  for (const page of ["no_page", "loading", "no_list", "error"]) {
    assert.deepEqual(lines(paused(page)), ["闪购助手：已暂停", "商品后台：需要验证码"], page + "：让给验证码，不并排两行互相打架");
  }
  assert.deepEqual(lines(paused("login_required")), ["闪购助手：已暂停", "商品后台：未登录", "商品后台：需要验证码"]);
  assert.ok(F.flashLines(paused("ok"), 0).every((l) => l.attn));
  assert.deepEqual(F.flashLines(paused("ok"), 0)[1].detail, ["在专用 Chrome 中完成验证。"]);
});

test("「未开始」的详情：上次是它自己停的（by=auto、how 不是 idle / six）才写几点停的；手动停的、正常收场的、没有这个键的都不写", () => {
  const at = new Date(2026, 9, 27, 21, 5, 9);
  const idle = (last_stop) => F.flashLines(calm({ running: false, paused_reason: "not_started", last_stop }), 0)[0];
  const stop = (extra) => Object.assign({ at: at.toISOString(), how: "gap", by: "auto", request_id: null }, extra);
  assert.deepEqual(idle(stop()).detail, ["上次停止：21:05（非手动停止）"]);
  assert.deepEqual([idle(stop()).text, idle(stop()).tone, idle(stop()).attn], ["未开始", "", false]);
  for (const last of [null, undefined, stop({ how: "idle" }), stop({ how: "six" }), stop({ by: "panel" }), stop({ by: "tlt" }),
                      stop({ by: null }), stop({ at: "x" }), stop({ at: null }), "auto"]) {
    assert.deepEqual(idle(last).detail, [], JSON.stringify(last));
  }
  assert.equal(F.flashLines(calm({ last_stop: stop() }), 0)[0].detail, undefined, "在运行时不写");
});

test("等生效时「闪购助手」那一行：正在停止…（排队的、已接受还没停下的）、正在继续…、正在开始…，都是灰灯；停下了就不写了", () => {
  const first = (extra) => { const l = F.flashLines(calm(extra), 0)[0]; return [l.text, l.tone, l.attn]; };
  assert.deepEqual(first({ stop_pending: true }), ["正在停止…", "", false]);
  assert.deepEqual(first({ control: { action: "stop", phase: "waiting" } }), ["正在停止…", "", false]);
  assert.deepEqual(first({ control: { action: "resume", phase: "waiting" } }), ["正在继续…", "", false]);
  assert.deepEqual(first({ running: false, paused_reason: "not_started", control: { action: "start", phase: "waiting" } }), ["正在开始…", "", false]);
  assert.deepEqual(first({ running: false, paused_reason: "not_started", control: { action: "stop", phase: "waiting" } }), ["未开始", "", false]);
  assert.deepEqual(first({ control: { action: "start", phase: "sending" } }), ["运行中", "on", false], "在途：还没接受");
  assert.deepEqual(first({}), ["运行中", "on", false]);
});

test("认不出的页面、暂停代码原样显示，不给一句通用文案糊过去", () => {
  const page = F.flashLines(calm({ page: "maintenance", running: false, paused_reason: null }), 0);
  assert.deepEqual(page[1], { kind: "page", sig: "maintenance", name: "商品后台", text: "", detail: [], code: "maintenance", attn: false });
  assert.equal(page.length, 2);
  const paused = F.flashLines(calm({ paused_reason: "cooldown", attention: ["paused"] }), 0);
  assert.deepEqual([paused[0].text, paused[0].code, paused[0].attn, paused[0].sub], ["已暂停 · ", "cooldown", true, "暂停期间不会自动续开"]);
  assert.equal(F.flashLineText(paused[0]), "闪购助手：已暂停 · cooldown");
  assert.deepEqual(lines(calm({ paused_reason: "not_started", running: false })), ["闪购助手：未开始"]);
  assert.equal(F.flashLines(calm({ page: "login_required", running: false, paused_reason: null }), 0)[1].attn, true);
  assert.equal(F.flashLines(calm({ page: "no_list", running: false, paused_reason: null }), 0)[1].attn, false,
               "没在运行时不在 Buy now 列表上：只是说明");
});

// ---- 商品 ---------------------------------------------------------------------------------------

test("排序（同后端 app/flash_sale.py 的 _rank）：卡住的 → 待开始 → 看不准 → 进行中 → 两轮之间 → 其余已停止 → 没有闪购 → 手动结束 → 认不出的；同档保持原顺序", () => {
  const list = [
    product("ended_by_user", { id: "a" }), product("live", { id: "b" }), product("no_sale", { id: "c" }),
    product("mystery", { id: "d" }), product("stopped", { id: "e" }), product("between_rounds", { id: "f" }),
    product("unknown", { id: "g" }), product("pending", { id: "h" }), product("stopped", { id: "i", stuck: true }),
    product("live", { id: "j" }), product("stopped", { id: "k", enabled: false }),
  ];
  assert.equal(F.flashSortProducts(list).map((p) => p.id).join(""), "ihgbjfekcad");
  assert.deepEqual(F.flashSortProducts([null, 3, product("live", { id: "z" })]).map((p) => p.id), ["z"]);
  assert.deepEqual(F.flashSortProducts(undefined), []);
  const sorted = F.flashSortProducts(SAMPLE.products);
  assert.deepEqual(F.flashSortProducts(sorted), sorted, "排过的再排一次不变（后端已排过序）");
  assert.equal(sorted[0].state, "stopped");
  assert.deepEqual(sorted.map((p) => p.state), ["stopped", "pending", "unknown", "live", "live", "live", "between_rounds",
                                                "no_sale", "ended_by_user"]);
});

test("商品的分项：各状态的数量，只列不为 0 的，先后同排序", () => {
  assert.equal(F.flashSummary(SAMPLE.products),
               "已停止 1 · 待开始 1 · 状态未知 1 · 进行中 3 · 两轮之间 1 · 没有闪购 1 · 已手动结束 1");
  assert.equal(F.flashSummary([product("live"), product("mystery")]), "进行中 1 · 其他 1");
  assert.equal(F.flashSummary([]), "");
  assert.equal(F.flashSummary(null), "");
  // 后端的 products_total 比列表长（超出 300 个被截掉）：末尾「未列出 n」，各项加起来是总数
  assert.equal(F.flashSummary([product("live"), product("stopped")], 310), "已停止 1 · 进行中 1 · 未列出 308");
  assert.equal(F.flashSummary(SAMPLE.products, SAMPLE.products_total), F.flashSummary(SAMPLE.products), "没截过：同不带总数");
  assert.equal(F.flashSummary([product("live")], 0), "进行中 1", "总数比列表短不算数");
  assert.equal(F.flashSummary([product("live")], "9"), "进行中 1 · 未列出 8");
  assert.equal(F.flashSummary([product("live")], true), "进行中 1", "true 不当数字");
});

test("「商品　9」：一行只写总数，没有圆点、没有箭头；各状态几个在悬停和读屏里", () => {
  const PARTS = ["已停止 1", "待开始 1", "状态未知 1", "进行中 3", "两轮之间 1", "没有闪购 1", "已手动结束 1"];
  assert.deepEqual(F.flashSummaryParts(SAMPLE.products), { count: 9, parts: PARTS, unlisted: 0 });
  assert.deepEqual(F.flashSummaryParts([product("live")], 310), { count: 310, parts: ["进行中 1", "未列出 309"], unlisted: 309 });
  assert.equal(F.flashSummaryParts([]), null);
  assert.equal(F.flashSummaryParts(null, 0), null);
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  F.renderFlashPanel(doc, els, SAMPLE, { now: NOW });
  const row = els.summary.children[0];
  assert.deepEqual(rowOf(row), { name: "商品", value: "9", tone: "", detail: "", open: null });
  assert.ok(row.classList.contains("flash-plain"), "没有圆点");
  assert.deepEqual([row.getAttribute("title"), row.getAttribute("aria-label")], [PARTS.join(" · "), PARTS.join(" · ")]);
  assert.equal(PARTS.join(" · "), F.flashSummary(SAMPLE.products), "拼起来还是同一句");
  assert.ok(visible(els.summary));
  // 重画不叠：再画一次还是这一行；没有商品时清空、藏起来
  F.renderFlashPanel(doc, els, SAMPLE, { now: NOW });
  assert.equal(els.summary.children.length, 1);
  F.renderFlashPanel(doc, els, st({ products: [], products_total: 0 }), { now: NOW });
  assert.equal(els.summary.textContent, "");
  assert.ok(!visible(els.summary));
});

test("不自动续开：checked 为准，没有或读不出才看 enabled（闪购助手 0.10.0 起 enabled 不再等于面板上的勾）", () => {
  assert.ok(AUTO_RENEW_OFF.length >= 9);
  for (const c of AUTO_RENEW_OFF) {
    const p = autoRenewProduct(c.fields);
    assert.equal(F.flashAutoRenewOff(p), c.off, c.why);
    assert.deepEqual(F.flashProductParts(p, {}, NOW).detail, c.off ? ["不自动续开"] : [], c.why);
  }
  assert.equal(F.flashAutoRenewOff(null), false);
  assert.equal(F.flashAutoRenewOff(undefined), false);
  // 还是写在细节的最后
  const late = F.flashProductParts(product("stopped", { checked: false, enabled: true, stock_left: 4, renewals: 1 }), {}, NOW);
  assert.deepEqual(late.detail, ["库存 4", "续开 1 次", "不自动续开"]);
});

test("0.9.x 的显示一字不变：没有 checked 这个键和它是 null，两种都和只看 enabled 时一样", () => {
  const running = { running: true, paused_reason: null };
  for (const base of SAMPLE.products) {
    for (const enabled of [true, false, null]) {
      for (const state of [SAMPLE, running, {}]) {
        const withNull = Object.assign({}, base, { enabled, checked: null });
        const without = Object.assign({}, withNull);
        delete without.checked;
        const parts = F.flashProductParts(without, state, NOW);
        assert.deepEqual(F.flashProductParts(withNull, state, NOW), parts);
        assert.equal(parts.detail.includes("不自动续开"), enabled === false);
      }
    }
  }
});

test("checked 不碰卡住和等续开：只认 enabled", () => {
  const running = { running: true, paused_reason: null };
  // 0.10.0 没动过、还没闪购的商品：既不算卡住、不等续开，也不说不自动续开
  const quiet = product("stopped", { checked: true, enabled: false });
  assert.equal(F.flashWaitingRenewal(quiet, running), false);
  assert.deepEqual(F.flashProductParts(quiet, running, NOW).detail, []);
  // 后端算好的 stuck 是 false，整个浮层也不提它
  const sum = st({ attention: [], alerts: [], products: [quiet] });
  assert.equal(F.flashNeedsAttention(sum, 0), false);
  assert.ok(!F.flashLines(sum, 0).map(F.flashLineText).join("").includes("已停止的商品"));
  // 反过来 checked=false、enabled=true：两条规则各说各的，等续开照旧
  const odd = product("stopped", { checked: false, enabled: true });
  assert.equal(F.flashWaitingRenewal(odd, running), true);
  assert.deepEqual(F.flashProductParts(odd, running, NOW).detail, ["等待续开", "不自动续开"]);
  const stuck = product("stopped", { checked: false, enabled: true, stuck: true });
  assert.deepEqual(F.flashProductParts(stuck, running, NOW).detail, ["停止超过 1 分钟", "不自动续开"]);
});

test("商品一行的细节：卡住 / 等续开、倒计时、第几轮、库存、续开次数、不自动续开", () => {
  const live = F.flashProductParts(SAMPLE.products[0], SAMPLE, NOW);
  assert.equal(live.title, "Glow Serum Trio (Fictional)");
  assert.deepEqual(live.state, { text: "进行中", code: "", tone: "live" });
  assert.deepEqual(live.detail, [{ countdown: "ends", at: SAMPLE.products[0].ends_ms }, "第 2 轮", "库存 30/30"]);
  const next = F.flashProductParts(SAMPLE.products[1], SAMPLE, NOW);
  assert.deepEqual(next.detail[0], { countdown: "next", at: SAMPLE.products[1].next_ms });
  const stuck = F.flashProductParts(SAMPLE.products[2], SAMPLE, NOW);
  assert.deepEqual(stuck.detail, ["停止超过 1 分钟", "第 2 轮", "库存 30/30", "续开 3 次"]);
  const waiting = F.flashProductParts(product("stopped"), { running: true, paused_reason: null }, NOW);
  assert.deepEqual(waiting.detail, ["等待续开"]);
  // 同后端 stuck_candidate：enabled 只认 true。读不出（null）的后端永远不算卡住，这里也不说「等续开」
  assert.deepEqual(F.flashProductParts(product("stopped", { enabled: null }), { running: true, paused_reason: null }, NOW).detail, []);
  assert.equal(F.flashWaitingRenewal(product("stopped", { enabled: null }), { running: true, paused_reason: null }), false);
  assert.equal(F.flashWaitingRenewal(product("stopped"), { running: true, paused_reason: "awaiting_approval" }), false);
  assert.equal(F.flashWaitingRenewal(product("stopped"), { running: false, paused_reason: null }), false);
  const off = F.flashProductParts(product("stopped", { enabled: false, stock_left: 4, renewals: 1 }), { running: true }, NOW);
  assert.deepEqual(off.detail, ["库存 4", "续开 1 次", "不自动续开"]);
  const odd = F.flashProductParts(product("paused_by_tiktok", { title: "" }), {}, NOW);
  assert.deepEqual(odd.state, { text: "", code: "paused_by_tiktok", tone: "other" });
  assert.equal(odd.title, "1000000000000000099", "没有标题时显示商品 id");
  const bools = F.flashProductParts(product("live", { round: true, stock_left: false, renewals: "2" }), {}, NOW);
  assert.deepEqual(bools.detail, ["续开 2 次"], "true / false 不当数字");
});

test("先列 40 行，多的写「显示其余 N 个」，点开全列", () => {
  assert.equal(F.FLASH_ROWS, 40);
  assert.deepEqual(F.flashRowsToShow(9, false), { shown: 9, more: 0 });
  assert.deepEqual(F.flashRowsToShow(40, false), { shown: 40, more: 0 });
  assert.deepEqual(F.flashRowsToShow(41, false), { shown: 40, more: 1 });
  assert.deepEqual(F.flashRowsToShow(300, false), { shown: 40, more: 260 });
  assert.deepEqual(F.flashRowsToShow(300, true), { shown: 300, more: 0 });
  assert.equal(F.flashMoreText(1), "显示其余 1 个");
  assert.equal(F.flashMoreText(260), "显示其余 260 个");
});

test("最近记录：新的在上，平时最后 5 条，再加上更早的、没看过的问题记录（不然按钮变了色却找不到是哪条）", () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ at_ms: i, level: i % 7 ? "info" : "error", text: "t" + i }));
  assert.deepEqual(F.flashAlertsToShow(many, []).map((a) => a.text), ["t19", "t18", "t17", "t16", "t15"]);
  const unread = F.flashUnread(many, null);
  assert.deepEqual(unread.map((a) => a.text), ["t0", "t7", "t14"]);
  assert.deepEqual(F.flashAlertsToShow(many, unread).map((a) => a.text), ["t19", "t18", "t17", "t16", "t15", "t14", "t7", "t0"]);
  assert.deepEqual(F.flashAlertsToShow(SAMPLE.alerts, F.flashUnread(SAMPLE.alerts, null)).length, 6, "样例：最后 5 条 + 最早那条 ❌");
  assert.deepEqual(F.flashAlertsToShow(null, null), []);
  assert.deepEqual(F.flashAlertsToShow([null, { at_ms: 1, level: "info", text: "x" }], []).map((a) => a.text), ["x"]);
});

// ---- 渲染 ---------------------------------------------------------------------------------------

const texts = (el) => el.children.map((c) => c.textContent);

test("整张浮层：胶囊、几行状态、摘要、商品行、记录、版本；标题标 translate=\"no\"，记录正文带 i18n-data", () => {
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  const unread = F.flashUnread(SAMPLE.alerts, null);
  const countdowns = F.renderFlashPanel(doc, els, SAMPLE, { now: NOW, unread });
  assert.equal(els.state.textContent, "需处理");
  assert.equal(els.state.getAttribute("data-tone"), "attn");
  assert.deepEqual(helperOf(els), { shown: true, value: "运行中", tone: "on", sub: "", detail: [], open: false });
  assert.deepEqual(els.detail.children.map(rowOf), [
    { name: "已停止的商品", value: "1 个 · 超过 1 分钟", tone: "warn", detail: "", open: null },
    { name: "控制功能", value: "需要更新", tone: "warn", open: false,        // 样例的版本是 0.7.2
      detail: "从这里开始、停止闪购，需要闪购助手 0.8.0 或更高版本。\n更新前，在专用 Chrome 的闪购面板中操作。" }]);
  assert.ok(visible(els.summary) && rowOf(els.summary).value === "9");
  const rows = els.products.children;
  assert.equal(rows.length, 9);
  assert.equal(rows[0].getAttribute("data-state"), "stop");
  const title = rows[0].querySelector(".flash-title");
  assert.equal(title.getAttribute("title"), "Calm Gel Mask x4 (Fictional)");
  assert.equal(title.children[0].getAttribute("translate"), "no");
  assert.equal(title.children[0].textContent, "Calm Gel Mask x4 (Fictional)");
  assert.equal(rows[0].querySelector(".flash-pill").textContent, "已停止");
  assert.equal(rows[0].querySelector(".flash-row-detail").textContent, "停止超过 1 分钟 · 第 2 轮 · 库存 30/30 · 续开 3 次");
  assert.ok(!visible(els.more));
  const alerts = els.alerts.children;
  assert.equal(alerts.length, 6, "最后 5 条，加上更早的那条没看过的 ❌");
  assert.equal(alerts[0].querySelector(".flash-alert-text").textContent, SAMPLE.alerts[5].text, "新的在上");
  for (const li of alerts) {
    const body = li.querySelector(".flash-alert-text");
    assert.ok(body.classList.contains("i18n-data"));
    assert.equal(body.getAttribute("translate"), null, "正文留给浏览器翻译，不标 translate=no");
  }
  assert.deepEqual(alerts.map((li) => li.classList.contains("new")), [false, false, false, false, false, true]);
  const x = alerts[5];
  assert.ok(x.classList.contains("new") && x.getAttribute("data-level") === "warn");
  assert.equal(x.querySelector(".flash-lv").getAttribute("aria-label"), "提醒");
  assert.deepEqual(alertsRowOf(els), { value: "1 个新问题", tone: "warn", open: true });
  assert.equal(els.version.textContent, "版本 0.7.2");
  assert.equal(countdowns.length, 4, "三个进行中 + 一个两轮之间");
  assert.ok(countdowns.every((c) => c.el.classList.contains("flash-countdown")));
});

test("倒计时每秒只改字：flashTick 改的就是画出来的那几个 span", () => {
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  const p = product("live", { ends_ms: NOW + 65000 });
  const countdowns = F.renderFlashPanel(doc, els, st({ products: [p], attention: [] }), { now: NOW });
  const span = els.products.querySelector(".flash-countdown");
  assert.equal(span.textContent, "剩余 1:05");
  F.flashTick(countdowns, NOW + 1000);
  assert.equal(span.textContent, "剩余 1:04");
  F.flashTick(countdowns, NOW + 70000);
  assert.equal(span.textContent, "剩余 0:00");
  F.flashTick(undefined, NOW);
});

test("45 个商品：先列 40 行，「显示其余 5 个」露出；点开后全列", () => {
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  const many = st({ attention: [], products: Array.from({ length: 45 }, (_, i) => product("live", { id: "p" + i })) });
  F.renderFlashPanel(doc, els, many, { now: NOW });
  assert.equal(els.products.children.length, 40);
  assert.ok(visible(els.more));
  assert.equal(els.more.textContent, "显示其余 5 个");
  F.renderFlashPanel(doc, els, many, { now: NOW, expanded: true });
  assert.equal(els.products.children.length, 45);
  assert.ok(!visible(els.more));
});

test("认不出的代码原样放进 translate=\"no\" 的 span；标题和记录里的标签字符串原样成文字", () => {
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  const evil = '<img src=x onerror="alert(1)">';
  const state = st({ attention: ["mystery"], page: "maintenance", running: false, paused_reason: null,
                     products: [product("paused_by_tiktok", { title: evil })],
                     alerts: [{ at_ms: NOW, level: "error", text: "<b>" + evil + "</b>" }] });
  F.renderFlashPanel(doc, els, state, { now: NOW, unread: [] });
  assert.equal(rowText(els.detail.children[0]), "需处理：mystery");
  const code = els.detail.children[0].querySelector(".flash-code");
  assert.equal(code.getAttribute("translate"), "no");
  assert.equal(code.textContent, "mystery");
  assert.equal(rowText(els.detail.children[1]), "商品后台：maintenance");
  const row = els.products.children[0];
  assert.equal(row.getAttribute("data-state"), "other");
  const pillCode = row.querySelector(".flash-pill").querySelector(".flash-code");
  assert.equal(pillCode.textContent, "paused_by_tiktok");
  assert.equal(pillCode.getAttribute("translate"), "no");
  const title = row.querySelector(".flash-title");
  assert.equal(title.textContent, evil);
  assert.equal(title.getAttribute("title"), evil);
  assert.equal(row.querySelector("img"), null, "标题没有被当成 HTML");
  const body = els.alerts.children[0].querySelector(".flash-alert-text");
  assert.equal(body.textContent, "<b>" + evil + "</b>");
  assert.equal(body.children.length, 0);
});

test("陈旧：商品表整体加 stale（样式换成次要文字色）；连不上：商品、记录、摘要都收起", () => {
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  F.renderFlashPanel(doc, els, st({ stale: true, attention: ["stale"] }), { now: NOW });
  assert.ok(els.products.classList.contains("stale"));
  assert.deepEqual([helperOf(els).value, helperOf(els).tone], ["状态未更新", "warn"]);
  F.renderFlashPanel(doc, els, { conn: "unreachable", products: [], alerts: [], attention: [] }, { now: NOW });
  assert.ok(!els.products.classList.contains("stale"));
  assert.ok(!visible(els.products) && !visible(els.summary) && alertsRowOf(els) === null);
  assert.equal(els.state.textContent, "未运行");
  assert.deepEqual([helperOf(els).value, helperOf(els).tone], ["未运行", ""]);
  assert.deepEqual(texts(els.detail), []);
  assert.equal(els.version.textContent, "");
  F.renderFlashPanel(doc, els, { conn: "checking" }, { now: NOW });
  assert.equal(helperOf(els).value, "检查中");
  assert.ok(!visible(els.detail));
  F.renderFlashPanel(doc, els, null, { now: NOW });
  assert.equal(helperOf(els).shown, false, "没有状态：这一行也不出");
});

test("详情：点箭头才展开；同一件事重画后照旧开着；换了一件事、撤掉再出来都是收着的", () => {
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  const details = createDetails(doc);
  const draw = (extra) => F.renderFlashPanel(doc, els, calm(extra), { now: NOW, details });
  const page = () => rowOf(els.detail.children[0]);
  const click = () => els.detail.querySelector(".dtl-btn").click();
  draw({ page: "login_required", attention: ["page"] });
  assert.deepEqual(page(), { name: "商品后台", value: "未登录", tone: "warn", detail: "在专用 Chrome 中登录 TikTok 后继续。", open: false });
  assert.equal(els.detail.querySelector(".dtl-btn").getAttribute("aria-label"), "详情：商品后台 未登录", "带上这一行的状态");
  draw({ page: "login_required", paused_reason: "captcha", attention: ["page"] });
  const names = els.detail.querySelectorAll(".dtl-btn").map((b) => b.getAttribute("aria-label")).filter((n) => n.startsWith("详情：商品后台"));
  assert.equal(names.length, 2, "两行「商品后台」同时在");
  assert.equal(new Set(names).size, 2, "读屏名分得开");
  draw({ page: "login_required", attention: ["page"] });
  click();
  assert.equal(page().open, true);
  draw({ page: "login_required", attention: ["page"] });
  assert.equal(page().open, true, "重画不丢");
  draw({ page: "captcha", attention: ["page"] });
  assert.equal(page().open, false, "换成验证码：收起");
  click();
  draw({});
  draw({ page: "captcha", attention: ["page"] });
  assert.equal(page().open, false, "撤掉再出来：收着");
  // 「闪购助手」那一行：按钮是写死的那一颗，重画多少次点一下都只切一回
  draw({ paused_reason: "error", attention: ["paused"] });
  draw({ paused_reason: "error", attention: ["paused"] });
  els.helperMore.click();
  assert.equal(helperOf(els).open, true);
  draw({ paused_reason: "error", attention: ["paused"] });
  assert.equal(helperOf(els).open, true);
  draw({ paused_reason: "user_interaction", attention: ["paused"] });
  assert.equal(helperOf(els).open, false, "换了暂停原因：收起");
  draw({});
  assert.deepEqual(helperOf(els), { shown: true, value: "运行中", tone: "on", sub: "", detail: [], open: false }, "没有详情：箭头藏起来");
});


// ---- 等批准、截止时间（T3：只显示，不替人批准） ------------------------------------------------------

const T3_NOW = new Date(2026, 10, 18, 20, 0, 0).getTime();            // 本机日历 2026-11-18 20:00
const at = (d, h, m) => new Date(2026, 10, d, h, m).getTime();
const t3calm = (extra = {}) => st(Object.assign({ attention: [], stuck_count: 0, alerts: [],
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));
const t3lines = (state, ui = { now: T3_NOW }, unread = 0) => F.flashLines(state, unread, ui);

test("T3 批准那一行：1 项、2 项、99+ 项（中文）；详情写专用 Chrome 里的面板，不写原因", () => {
  const one = F.flashApprovalsLine(t3calm({ approvals_pending: 1 }));
  const two = F.flashApprovalsLine(t3calm({ approvals_pending: 2 }));
  const cap = F.flashApprovalsLine(t3calm({ approvals_pending: 99 }));
  assert.deepEqual([one.attn, two.attn, cap.attn], [true, true, true]);
  assert.deepEqual([one, two, cap].map(F.flashLineText), ["待批准：1 项", "待批准：2 项", "待批准：99+ 项"]);
  for (const line of [one, two, cap]) {
    assert.deepEqual(line.detail, ["在专用 Chrome 的闪购面板中点「批准」。"]);
    assert.ok(!/因为|照常|可能/.test(F.flashLineText(line) + line.detail.join("")));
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
  assert.deepEqual(both, ["闪购助手：待确认", "待批准：2 项"]);
});

test("T3 截止句：今天、明天（过了午夜到 06:00）、别的日子（日期）", () => {
  const line = (cutoff_ms, now = T3_NOW) => F.flashLineText(F.flashCutoffLine(t3calm({ running: true, cutoff_ms }), now));
  assert.equal(line(at(18, 23, 30)), "截止时间：今天 23:30");
  assert.equal(line(at(19, 1, 30)), "截止时间：明天 01:30");
  assert.equal(line(at(19, 23, 30)), "截止时间：2026 年 11 月 19 日 23:30");
  assert.equal(line(at(19, 7, 5)), "截止时间：2026 年 11 月 19 日 07:05");      // 06:00 以后写日期
  assert.equal(line(at(20, 1, 30)), "截止时间：2026 年 11 月 20 日 01:30");      // 超过 24 小时写日期
  const today = F.flashCutoffLine(t3calm({ running: true, cutoff_ms: at(18, 23, 30) }), T3_NOW);
  assert.deepEqual([today.attn, today.plain], [false, true]);
  assert.equal(F.flashCutoffDay(at(19, 1, 30), T3_NOW).kind, "tonight");
});

test("T3 截止句：已过点而在运行时照写钟点，不写「到点后」也不写「已过」；没在运行不写", () => {
  const past = F.flashCutoffLine(t3calm({ running: true, cutoff_ms: at(18, 19, 0) }), T3_NOW);
  assert.equal(F.flashLineText(past), "截止时间：今天 19:00");
  assert.ok(!/到点后|已过|不再续开/i.test(F.flashLineText(past)));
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

test("T3 顺序：批准那一行在要处理的几行之后、「商品后台　刷新中」之前；截止时间永远最后；批准在等时不写「商品　无」", () => {
  const state = t3calm({ approvals_pending: 2, running: true, cutoff_ms: at(18, 23, 30), alerts: [] });
  const out = t3lines(state, { now: T3_NOW }, 3).map(F.flashLineText);
  assert.deepEqual(out, ["闪购助手：运行中", "待批准：2 项", "截止时间：今天 23:30"], "没看过的记录（3 条）不另写一行");
  const stuck = t3calm({ approvals_pending: 2, attention: ["stuck"] });
  assert.deepEqual(t3lines(stuck).map(F.flashLineText), ["闪购助手：运行中", "已停止的商品：超过 1 分钟", "待批准：2 项"]);
  const started = t3calm({ approvals_pending: 2, control: { action: "start", phase: "waiting" } });
  const o2 = t3lines(started).map(F.flashLineText);
  assert.deepEqual(o2, ["闪购助手：正在开始…", "待批准：2 项", "商品后台：刷新中"]);
  const empty = t3calm({ products: [], products_total: 0, approvals_pending: 2, running: true, cutoff_ms: at(18, 23, 30) });
  const o3 = t3lines(empty).map(F.flashLineText);
  assert.deepEqual(o3, ["闪购助手：运行中", "待批准：2 项", "截止时间：今天 23:30"]);
  const none = t3calm({ products: [], products_total: 0, running: true, cutoff_ms: at(18, 23, 30) });
  assert.deepEqual(t3lines(none).map(F.flashLineText), ["闪购助手：运行中", "商品：无", "截止时间：今天 23:30"]);
});

test("T3 字段缺失、0、null 时行表和以前逐字一样", () => {
  const plain = t3lines(SAMPLE).map(F.flashLineText);
  assert.deepEqual(t3lines(Object.assign({}, SAMPLE, { approvals_pending: 0, cutoff_ms: null, last_stop: null })).map(F.flashLineText), plain);
  const old = JSON.parse(JSON.stringify(SAMPLE));
  delete old.approvals_pending; delete old.cutoff_ms; delete old.last_stop;
  assert.deepEqual(t3lines(old).map(F.flashLineText), plain);
  assert.deepEqual(F.flashLines(old, 0, { gated: false }).map(F.flashLineText), plain);
});

test("T3 浮层：截止时间那一行没有圆点（.flash-plain）；待批准是黄灯；有 #flash-approve、#flash-cutoff 两个盒子时各归各的，不在 #flash-detail 里重复", () => {
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  const only = t3calm({ running: true, cutoff_ms: at(18, 23, 30) });
  F.renderFlashPanel(doc, els, only, { now: T3_NOW });
  assert.equal(helperOf(els).value, "运行中");
  assert.ok(visible(els.detail));
  assert.deepEqual(els.detail.children.map(rowText), ["截止时间：今天 23:30"]);
  assert.ok(els.detail.children[0].classList.contains("flash-plain") && rowOf(els.detail.children[0]).tone === "");
  const both = t3calm({ approvals_pending: 2, running: true, cutoff_ms: at(18, 23, 30) });
  F.renderFlashPanel(doc, els, both, { now: T3_NOW });
  assert.deepEqual(els.detail.children.map(rowText), ["待批准：2 项", "截止时间：今天 23:30"]);
  assert.deepEqual([rowOf(els.detail.children[0]).tone, rowOf(els.detail.children[0]).detail], ["warn", "在专用 Chrome 的闪购面板中点「批准」。"]);
  els.approve = doc.createElement("div");
  els.cutoff = doc.createElement("div");
  F.renderFlashPanel(doc, els, both, { now: T3_NOW });
  assert.deepEqual([rowText(els.approve), rowText(els.cutoff)], ["待批准：2 项", "截止时间：今天 23:30"]);
  assert.ok(visible(els.approve) && visible(els.cutoff) && !visible(els.detail) && els.detail.children.length === 0);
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

// 闪购面板显示的是闪购助手报来的文字（商品名、记录正文），当网页标签解释就是把别人的字塞进页面：web/flash.js 不许碰任何「按 HTML 解释」的写法。
// 上面 tests/flash-fixtures.mjs 的假 DOM 只拦得住运行时走到的 innerHTML 赋值；这里按源码查，也拦 outerHTML、insertAdjacentHTML，
// 和没被测试走到的分支。别的 web/*.js 用 innerHTML 清空列表、塞自己写死的图标，那是它们的事，这里只管 flash.js。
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

test("web/flash.js 注释以外不用 innerHTML、outerHTML、insertAdjacentHTML（闪购助手报来的字一律 textContent）", () => {
  const code = stripJsComments(readFileSync(new URL("../web/flash.js", import.meta.url), "utf8"));
  assert.ok(code.includes("textContent"), "注释剥掉以后没剩下代码，检查本身坏了");
  assert.ok(!/\/\*|\*\//.test(code.replace(/"[^"\n]*"|'[^'\n]*'/g, "")), "剥注释没剥干净，检查本身坏了");
  for (const bad of [/\.innerHTML\s*[+\-*]?=(?!=)/, /\.outerHTML\s*[+\-*]?=(?!=)/, /insertAdjacentHTML/, /\binnerHTML\b/, /\bouterHTML\b/]) {
    const m = bad.exec(code);
    assert.ok(!m, "web/flash.js 里出现了「" + (m && m[0]) + "」：显示闪购助手来的字只许 textContent");
  }
  // 检查本身会不会红
  assert.ok(/\binnerHTML\b/.test(stripJsComments('el.innerHTML = x; // y')), "该认出 innerHTML");
  assert.ok(!/\binnerHTML\b/.test(stripJsComments('// el.innerHTML = x\n/* innerHTML */ el.textContent = "a // b"')), "注释里的不算");
});

test("超过 300 个被截掉时，商品列表末尾看得见地写「未列出 n」，收着时也在；没截掉时没有这一行", () => {
  const doc = makeFlashDoc();
  const els = makeEls(doc);
  F.renderFlashPanel(doc, els, Object.assign({}, SAMPLE, { products: [product("live")], products_total: 310 }), { now: NOW });
  assert.equal(els.products.children.length, 2);
  assert.equal(els.products.children[1].textContent, "未列出 309");
  const many = Array.from({ length: 50 }, () => product("live"));
  F.renderFlashPanel(doc, els, Object.assign({}, SAMPLE, { products: many, products_total: 310 }), { now: NOW, expanded: false });
  const rows = els.products.children;
  assert.ok(rows.length < many.length + 1, "商品收着");
  assert.equal(rows[rows.length - 1].textContent, "未列出 260");
  F.renderFlashPanel(doc, els, SAMPLE, { now: NOW });
  assert.ok(!els.products.textContent.includes("未列出"));
});
