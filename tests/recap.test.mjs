// 「记录与系统」里「每场回顾」的前端（web/recap.js，中文界面）。纯函数 + 渲染函数（假 DOM，同 tests/guard-dom.mjs）。
// 英文在 tests/recap.en.test.mjs；整页接线（点开、下拉、迟到的回包）在 tests/recap-row.test.mjs。
//
// 钉住的几件事：
// - 主行只写名称和数；估算、口径、分项在那一行的详情层里（声音接收、翻译用量、闪购），藏着、点箭头才露；
// - 只写看到的，不猜原因，不解释为什么断流；
// - 没有闪购记录的场次，整页不出现闪购的字；记录不完整的场次另有一句直接显示；
// - 商品名是数据：标 translate="no"，一律 textContent，不用 innerHTML。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { FakeEl, makeDoc } from "./guard-dom.mjs";

const require = createRequire(import.meta.url);
const R = require("../web/recap.js");

Object.defineProperty(FakeEl.prototype, "innerHTML", { set() { throw new Error("recap.js 不许用 innerHTML"); } });

// 同 tests/i18n_rules.py 的 ZH_LABELS / ZH_CAUSAL
const ZH_LABELS = /年龄|限流|封禁|封号|私密|观看限制|地区|风控|被挡|被墙|拦截|繁忙/;
const ZH_CAUSAL = /可能是|也可能|可能已|可能[^。；]*，或|多半|八成|应该是|大概是|估计是|似乎|好像|看起来是|因为|由于|导致|原因是|也许|或许|恐怕|不是[^。；]*问题/;
function observed(text) {
  assert.ok(!ZH_LABELS.test(text) && !ZH_CAUSAL.test(text), "猜了原因：" + text);
  return text;
}

const NOW = new Date(2026, 10, 27, 12, 0, 0).getTime();
const RECAP = {
  id: "session-20261125-200000", started_at: "2026-11-25T20:00:00", duration_sec: 7500, complete: true,
  heard: { pct: 96, basis: "heard" }, breaks: 2, captions: 410, alerts: 0, comments: 1200,
  flash: {
    has_rounds: true, rounds: 3, sold: 12, renewals: 3,
    products: [
      { title: "Calm Gel Mask (Fictional)", sold: 10, renewals: 1, rounds: [
        { round: 1, sold: 4, mid: true }, { round: 2, sold: 6, mid: false }] },
      { title: null, sold: 2, renewals: 0, rounds: [{ round: null, sold: 2, mid: false }] },
    ],
  },
};
const LIST = [{ id: RECAP.id, started_at: RECAP.started_at, duration_sec: 7500, complete: true },
              { id: "session-20261124-200000", started_at: "2026-11-24T20:00:00", duration_sec: 600, complete: false }];

test("语言确实是中文（不然下面全是空转）", () => {
  assert.equal(require("../web/i18n.js").UI_LANG, "zh");
});

test("摘要：最近一场的开始时间；没有场次写「无」；时间认不出就空着", () => {
  assert.equal(R.recapSummary({ started_at: "2026-09-28T19:00:00", heard_pct: 96, breaks: 2 }, NOW), "9 月 28 日 19:00");
  assert.equal(R.recapSummary({ started_at: "2025-09-28T19:00:00" }, NOW), "2025 年 9 月 28 日 19:00");
  assert.equal(R.recapSummary({ heard_pct: 96, breaks: 2 }, NOW), "");
  assert.equal(R.recapSummary({ started_at: "nope" }, NOW), "");
  assert.equal(R.recapSummary(null, NOW), "无");
  assert.equal(R.recapSummary(undefined, NOW), "无");
});

test("日期：同一年不写年，别的年写年，认不出返回 null", () => {
  assert.equal(R.recapWhen("2026-11-25T20:14:03", NOW), "11 月 25 日 20:14");
  assert.equal(R.recapWhen("2025-01-05T08:05:00", NOW), "2025 年 1 月 5 日 08:05");
  assert.equal(R.recapWhen("2026-11-25T20:14:03"), "11 月 25 日 20:14");
  assert.equal(R.recapWhen("nope", NOW), null);
  assert.equal(R.recapWhen(null, NOW), null);
  assert.equal(R.recapWhen("2026-13-01T00:00:00", NOW), null);
});

test("时长：小时和分、只有分、不到一分、不是数", () => {
  assert.equal(R.recapDuration(7500), "2 小时 5 分钟");
  assert.equal(R.recapDuration(7200), "2 小时");
  assert.equal(R.recapDuration(2100), "35 分钟");
  assert.equal(R.recapDuration(59), "不到 1 分钟");
  assert.equal(R.recapDuration(null), null);
  assert.equal(R.recapDuration(-1), null);
});

test("各行的数：比例、次数、件数，四位起加千位逗号", () => {
  assert.equal(R.recapHeardText({ pct: 96 }), "96%");
  assert.equal(R.recapHeardText({ pct: 250 }), "100%");
  assert.equal(R.recapHeardText({ pct: null }), null);
  assert.equal(R.recapBreaksText(2), "2 次");
  assert.equal(R.recapSoldText(12), "售出 12 件");
  assert.equal(R.recapSoldText(1200), "售出 1,200 件");
  assert.equal(R.recapRenewText(3), "续开 3 次");
  assert.equal(R.recapJoin(["售出 12 件", null, "续开 3 次"]), "售出 12 件 · 续开 3 次");
});

test("一轮：轮号、卖了多少、中途才看到", () => {
  assert.equal(R.recapRoundText({ round: 2, sold: 6, mid: false }), "第 2 轮 · 6 件");
  assert.equal(R.recapRoundText({ round: 1, sold: 4, mid: true }), "第 1 轮 · 4 件 · 部分");
  assert.equal(R.recapRoundText({ round: null, sold: 0 }), "未知轮次 · 0 件");
});

test("下拉的一项：日期、时长，记录不完整的加后缀", () => {
  assert.equal(R.recapOptionText(LIST[0], NOW), "11 月 25 日 20:00 · 2 小时 5 分钟");
  assert.equal(R.recapOptionText(LIST[1], NOW), "11 月 24 日 20:00 · 10 分钟 · 不完整");
  assert.equal(R.recapOptionText({ started_at: null, duration_sec: null, complete: true }, NOW), "时间未知");
});

test("概况各行：有闪购记录才有闪购那一行；算不出的行是 null", () => {
  const rows = R.recapRows(RECAP, NOW);
  assert.deepEqual(rows.map((r) => r.k), ["开始时间", "时长", "声音接收", "中断", "字幕", "违禁词报警", "弹幕", "闪购"]);
  assert.equal(rows.find((r) => r.k === "声音接收").v, "96%");
  assert.equal(rows.find((r) => r.k === "字幕").v, "410");
  assert.equal(rows.find((r) => r.k === "弹幕").v, "1,200");
  assert.equal(rows.find((r) => r.k === "闪购").v, "售出 12 件 · 续开 3 次");
  assert.deepEqual(rows.find((r) => r.k === "声音接收").more, [HOW_HEARD]);
  assert.deepEqual(rows.filter((r) => r.more).map((r) => r.k), ["声音接收", "闪购"], "只有有口径的行才有详情");
  const bare = R.recapRows(Object.assign({}, RECAP, { flash: { has_rounds: false }, comments: null, heard: { pct: null } }), NOW);
  assert.ok(!bare.some((r) => r.k === "闪购"));
  assert.equal(bare.find((r) => r.k === "弹幕").v, null);
  assert.equal(bare.find((r) => r.k === "声音接收").v, null);
  assert.deepEqual(R.recapRows(null), []);
});

const HOW_HEARD = "已接收的声音占直播时长的比例，为估算值。";
const HOW = [
  "售出件数根据库存变化估算，每 3 秒读取一次。库存增加计为补货。",
  "续开次数取自闪购助手。",
  "「部分」表示仅统计已读取的时段。",
];
const HOW_USAGE = ["仅统计已收到回复的请求，实际用量可能更高。", "费用以 Claude Console 账单为准。"];
const INCOMPLETE = "记录不完整，数据截至最后一次保存";
const NO_MID = { has_rounds: true, products: [{ rounds: [{ round: 1, sold: 4, mid: false }] }] };

test("表格下面：直接显示的只有记录不完整那一句", () => {
  assert.deepEqual(R.recapNotes(RECAP), []);
  assert.deepEqual(R.recapNotes(Object.assign({}, RECAP, { complete: false })), [INCOMPLETE]);
  for (const n of R.recapNotes({ complete: false })) observed(n);
});

test("闪购一行的口径：「部分」那句只在有中途看到的轮时给；没有闪购记录就没有这一行", () => {
  const more = (o) => R.recapRows(Object.assign({}, RECAP, o), NOW).filter((r) => r.k === "闪购").map((r) => r.more);
  assert.deepEqual(more({}), [HOW]);
  assert.deepEqual(more({ flash: NO_MID }), [HOW.slice(0, 2)]);
  assert.deepEqual(more({ flash: { has_rounds: false } }), []);
  assert.deepEqual(more({ complete: false }), [HOW]);
  for (const n of [...R.recapFlashHow(RECAP.flash), HOW_HEARD]) observed(n);
});

// 画出来的各行：{ 名称, 值, 箭头, 详情块 }
const lines = (box) => box.querySelectorAll(".recap-row").map((el) => ({
  k: el.querySelector(".ln-name").textContent, v: el.querySelector(".ln-value").textContent,
  more: el.querySelector(".dtl-btn"), body: el.querySelector(".dtl-body") }));
const lineOf = (box, k) => lines(box).find((l) => l.k === k);

test("渲染：没有场次、读不出、完整一页", () => {
  const doc = makeDoc();
  const box = doc.createElement("div");
  R.renderRecap(doc, box, null, [], NOW);
  assert.equal(box.textContent, "暂无场次");
  R.renderRecap(doc, box, null, LIST, NOW);
  assert.equal(box.textContent, "无法读取记录");
  assert.ok(box.querySelector(".lamp").classList.contains("fail"));
  R.renderRecap(doc, box, RECAP, LIST, NOW);
  assert.deepEqual(lines(box).map((l) => l.k),
                   ["开始时间", "时长", "声音接收", "中断", "字幕", "违禁词报警", "弹幕", "闪购"]);
  const names = box.querySelectorAll(".recap-product-name");
  assert.equal(names[0].textContent, "Calm Gel Mask (Fictional)");
  assert.equal(names[0].getAttribute("translate"), "no");
  assert.equal(names[1].textContent, "未命名商品");
  const rounds = box.querySelectorAll(".recap-round").map((e) => e.textContent);
  assert.deepEqual(rounds, ["第 1 轮 · 4 件 · 部分", "第 2 轮 · 6 件", "未知轮次 · 2 件"]);
  assert.equal(box.querySelectorAll(".recap-foot").length, 0);
  assert.deepEqual(box.querySelectorAll(".recap-product-sum").map((e) => e.textContent), ["售出 10 件 · 续开 1 次", "售出 2 件 · 续开 0 次"]);
  // 商品、轮次、口径都在「闪购」一行的详情里，默认收着；不用原生 details
  assert.equal(box.querySelectorAll("details").length, 0);
  assert.deepEqual(lines(box).filter((l) => l.more).map((l) => l.k), ["声音接收", "闪购"]);
  const flash = lineOf(box, "闪购");
  assert.equal(flash.more.getAttribute("aria-label"), "详情：闪购");
  assert.equal(flash.more.getAttribute("aria-expanded"), "false");
  assert.ok(flash.body.classList.contains("hidden"));
  assert.equal(flash.body.getAttribute("aria-live"), "off", "外面是活动区域，点开时不整段念");
  assert.equal(flash.body.querySelectorAll(".recap-product").length, 2);
  assert.equal(flash.body.querySelectorAll(".recap-round").length, 3);
  assert.deepEqual(flash.body.querySelectorAll(".recap-how").map((e) => e.textContent), HOW);
  flash.more.click();
  assert.equal(flash.more.getAttribute("aria-expanded"), "true");
  assert.equal(flash.body.classList.contains("hidden"), false);
  assert.deepEqual(lineOf(box, "声音接收").body.querySelectorAll("p").map((e) => e.textContent), [HOW_HEARD]);
  // 重画先清掉旧的
  R.renderRecap(doc, box, Object.assign({}, RECAP, { flash: { has_rounds: false } }), LIST, NOW);
  assert.equal(box.querySelectorAll(".recap-product").length, 0);
  assert.ok(!box.textContent.includes("闪购"), "没有闪购记录：整页不出现闪购的字");
  assert.ok(!box.textContent.includes("怎么算的"));
});

test("渲染：共用一份 details 时，重画、换场次以后展开着的还开着", () => {
  const { createDetails } = require("../web/detail.js");
  const doc = makeDoc();
  const box = doc.createElement("div");
  const details = createDetails(doc);
  R.renderRecap(doc, box, RECAP, LIST, NOW, details);
  lineOf(box, "闪购").more.click();
  R.renderRecap(doc, box, Object.assign({}, RECAP, { id: LIST[1].id }), LIST, NOW, details);
  assert.equal(lineOf(box, "闪购").more.getAttribute("aria-expanded"), "true");
  assert.equal(lineOf(box, "闪购").body.classList.contains("hidden"), false);
  assert.equal(lineOf(box, "声音接收").more.getAttribute("aria-expanded"), "false");
});

test("渲染下拉：选中指定的一场，其余按顺序", () => {
  const doc = makeDoc();
  const select = doc.createElement("select");
  R.renderRecapSelect(doc, select, LIST, LIST[1].id, NOW);
  const opts = select.children;
  assert.equal(opts.length, 2);
  assert.equal(opts[0].getAttribute("value"), LIST[0].id);
  assert.equal(opts[1].getAttribute("selected"), "selected");
  assert.equal(opts[0].hasAttribute("selected"), false);
  R.renderRecapSelect(doc, select, [], null, NOW);
  assert.equal(select.children.length, 0);
});

test("被崩溃切成几份的一场：多一行「意外退出」，缺口秒数在详情里；缺口读不出时没有详情", () => {
  const row = (crash) => { const got = R.recapCrashRow(crash); return got && [got.k, got.v, got.tone, got.more]; };
  assert.deepEqual(row({ n: 1, gap_sec: 42 }), ["意外退出", "1 次", "warn", ["约 42 秒未接收声音，「声音接收」比例已相应降低。"]]);
  assert.deepEqual(row({ n: 2, gap_sec: 90 }), ["意外退出", "2 次", "warn", ["约 90 秒未接收声音，「声音接收」比例已相应降低。"]]);
  assert.deepEqual(row({ n: 2, gap_sec: 0 }), ["意外退出", "2 次", "warn", []]);
  for (const bad of [null, undefined, {}, { n: 0, gap_sec: 5 }, { n: "x" }, "no"]) assert.equal(R.recapCrashRow(bad), null);
  observed(R.recapCrashRow({ n: 1, gap_sec: 42 }).more[0]);
});

test("整页：有 crash 才多一行，在「中断」下面、黄点；没有的场次页面和以前一样", () => {
  const plain = makeDoc();
  const boxA = plain.createElement("div");
  R.renderRecap(plain, boxA, RECAP, LIST, NOW);
  const crashed = makeDoc();
  const boxB = crashed.createElement("div");
  R.renderRecap(crashed, boxB, Object.assign({}, RECAP, { crash: { n: 1, gap_sec: 42 } }), LIST, NOW);
  assert.equal(boxB.children.length, boxA.children.length + 1);
  const at = lines(boxB).findIndex((l) => l.k === "中断") + 1;
  const got = lines(boxB)[at];
  assert.deepEqual([got.k, got.v, got.body.textContent],
                   ["意外退出（提醒）", "1 次", "约 42 秒未接收声音，「声音接收」比例已相应降低。"]);
  assert.ok(boxB.children[at].querySelector(".lamp").classList.contains("warn"));
  assert.ok(!boxA.textContent.includes("意外退出"));
  const noGap = crashed.createElement("div");
  R.renderRecap(crashed, noGap, Object.assign({}, RECAP, { crash: { n: 2, gap_sec: 0 } }), LIST, NOW);
  assert.equal(lineOf(noGap, "意外退出（提醒）").more, null, "缺口读不出：没有箭头");
});


// ---- 翻译用量（web/recap.js recapUsageText；后端 recap.api_usage，docs/session-recap.md §8）----

const U4 = {
  claude_haiku: { calls: 412, in: 52345, out: 9999 },
  claude_sonnet: { calls: 3, in: 1800, out: 240 },
  claude_other: { calls: 1, in: 10000, out: 99960 },
  claude_review: { calls: 25, in: 37500, out: 3000 },
};

test("翻译用量：主行是合计；详情里四类各一行，次序固定，末尾两句口径", () => {
  const one = { claude_haiku: { calls: 1, in: 60, out: 12 } };
  assert.equal(observed(R.recapUsageText(one)), "1 次 · 72 token");
  assert.deepEqual(R.recapUsageLines(one), ["Claude Haiku：1 次，输入 60，输出 12 token", ...HOW_USAGE]);
  const two = { claude_review: U4.claude_review, claude_haiku: U4.claude_haiku };
  assert.equal(observed(R.recapUsageText(two)), "437 次 · 10.3 万 token");
  assert.deepEqual(R.recapUsageLines(two), [
    "Claude Haiku：412 次，输入 5.2 万，输出 9,999 token", "Claude 模型复核：25 次，输入 3.8 万，输出 3,000 token", ...HOW_USAGE]);
  assert.equal(observed(R.recapUsageText(U4)), "441 次 · 21.5 万 token");
  assert.deepEqual(R.recapUsageLines(U4), [
    "Claude Haiku：412 次，输入 5.2 万，输出 9,999 token", "Claude Sonnet：3 次，输入 1,800，输出 240 token",
    "其他 Claude 模型：1 次，输入 1 万，输出 10 万 token", "Claude 模型复核：25 次，输入 3.8 万，输出 3,000 token", ...HOW_USAGE]);
  for (const n of R.recapUsageLines(U4).filter((t) => t !== HOW_USAGE[0])) observed(n);
});

test("翻译用量：Claude 没报用量的写法", () => {
  const none = { claude_haiku: { calls: 5 }, claude_review: { calls: 2 } };
  assert.equal(observed(R.recapUsageText(none)), "7 次");
  assert.deepEqual(R.recapUsageLines(none), ["Claude Haiku：5 次，未返回 token 数", "Claude 模型复核：2 次，未返回 token 数", ...HOW_USAGE]);
  const part = { claude_haiku: { calls: 5, in: 100, out: 20 }, claude_sonnet: { calls: 2 } };
  assert.equal(observed(R.recapUsageText(part)), "7 次 · 120 token");
  assert.deepEqual(R.recapUsageLines(part), ["Claude Haiku：5 次，输入 100，输出 20 token", "Claude Sonnet：2 次，未返回 token 数", ...HOW_USAGE]);
  for (const empty of [{}, { google: { calls: 3 } }]) {
    assert.equal(R.recapUsageText(empty), null);
    assert.deepEqual(R.recapUsageLines(empty), []);
  }
});

test("翻译用量：万字四舍五入到一位小数", () => {
  assert.equal(R.recapUsageNum(9999, "万"), "9,999");
  assert.equal(R.recapUsageNum(10000, "万"), "1 万");
  assert.equal(R.recapUsageNum(12345, "万"), "1.2 万");
  assert.equal(R.recapUsageNum(12960, "万"), "1.3 万");
  assert.equal(R.recapUsageNum(99960, "万"), "10 万");
  assert.equal(R.recapUsageLines({ claude_haiku: { calls: 2, in: 12960, out: 1 } })[0], "Claude Haiku：2 次，输入 1.3 万，输出 1 token");
});

test("翻译用量：不是对象、calls 不对的桶 → null", () => {
  for (const bad of [null, undefined, "x", [], { claude_haiku: { calls: 0, in: 1, out: 1 } },
                     { claude_haiku: { calls: "3", in: 1, out: 1 } }, { claude_haiku: null }]) {
    assert.equal(R.recapUsageText(bad), null);
    assert.deepEqual(R.recapUsageLines(bad), []);
  }
});

test("翻译用量：只有 in 没有 out（或反过来）也算没报上来", () => {
  assert.equal(R.recapUsageText({ claude_haiku: { calls: 4, in: 100 } }), "4 次");
  const half = { claude_haiku: { calls: 4, in: 100, out: 5 }, claude_sonnet: { calls: 1, out: 7 } };
  assert.equal(R.recapUsageText(half), "5 次 · 105 token");
  assert.deepEqual(R.recapUsageLines(half).slice(0, 2), ["Claude Haiku：4 次，输入 100，输出 5 token", "Claude Sonnet：1 次，未返回 token 数"]);
});

test("概况各行：有翻译用量才多一行，在弹幕之后、闪购之前", () => {
  const rows = R.recapRows(Object.assign({}, RECAP, { api_usage: U4 }), NOW);
  assert.deepEqual(rows.map((r) => r.k),
                   ["开始时间", "时长", "声音接收", "中断", "字幕", "违禁词报警", "弹幕", "翻译用量", "闪购"]);
  assert.equal(rows.find((r) => r.k === "翻译用量").v, R.recapUsageText(U4));
  assert.deepEqual(rows.find((r) => r.k === "翻译用量").more, R.recapUsageLines(U4));
  const plain = ["开始时间", "时长", "声音接收", "中断", "字幕", "违禁词报警", "弹幕", "闪购"];
  for (const empty of [null, {}]) {
    assert.deepEqual(R.recapRows(Object.assign({}, RECAP, { api_usage: empty }), NOW).map((r) => r.k), plain);
  }
  const noFlash = R.recapRows(Object.assign({}, RECAP, { api_usage: U4, flash: { has_rounds: false } }), NOW);
  assert.equal(noFlash[noFlash.length - 1].k, "翻译用量");
});

test("用量的口径只在「翻译用量」一行里；没有用量就没有；记录不完整那句照旧直接显示", () => {
  const withUsage = Object.assign({}, RECAP, { api_usage: U4 });
  const noFlash = Object.assign({}, withUsage, { flash: { has_rounds: false } });
  assert.deepEqual(R.recapNotes(Object.assign({}, withUsage, { complete: false })), [INCOMPLETE]);
  const doc = makeDoc();
  const box = doc.createElement("div");
  R.renderRecap(doc, box, Object.assign({}, noFlash, { complete: false }), LIST, NOW);
  assert.deepEqual(box.querySelectorAll(".recap-foot").map((e) => e.textContent), [INCOMPLETE]);
  assert.ok(box.querySelector(".recap-foot").querySelector(".lamp").classList.contains("warn"));
  assert.deepEqual(lineOf(box, "翻译用量").body.querySelectorAll("p").map((e) => e.textContent), R.recapUsageLines(U4));
  assert.deepEqual(R.recapUsageLines(U4).slice(-2), HOW_USAGE);
  R.renderRecap(doc, box, withUsage, LIST, NOW);
  assert.deepEqual(lineOf(box, "闪购").body.querySelectorAll(".recap-how").map((e) => e.textContent), HOW);
  R.renderRecap(doc, box, Object.assign({}, RECAP, { api_usage: {} }), LIST, NOW);
  assert.equal(lineOf(box, "翻译用量"), undefined);
  assert.ok(!box.textContent.includes(HOW_USAGE[0]));
});
