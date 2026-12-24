// 「记录与系统」里「每场回顾」的前端（web/recap.js，中文界面）。纯函数 + 渲染函数（假 DOM，同 tests/guard-dom.mjs）。
// 英文在 tests/recap.en.test.mjs；整页接线（点开、下拉、迟到的回包）在 tests/recap-row.test.mjs。
//
// 钉住的几件事：
// - 估的数带「约」（听到的比例、卖出的件数），数出来的不带（断了几次、字幕、提醒、弹幕）；
// - 只写看到的，不猜原因，页脚不解释为什么断流；
// - 算法说明收在「这些数怎么算的」里，闪购那几句只在有闪购记录时有；记录不全的场次另有一句直接显示；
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

test("摘要：两样都有、缺一样、都没有、没有场次", () => {
  assert.equal(R.recapSummary({ heard_pct: 96, breaks: 2 }), "最近一场：听到 96%，断了 2 次");
  assert.equal(R.recapSummary({ heard_pct: 96, breaks: 0 }), "最近一场：听到 96%，断了 0 次");
  assert.equal(R.recapSummary({ heard_pct: 95.6, breaks: null }), "最近一场：听到 96%");
  assert.equal(R.recapSummary({ heard_pct: null, breaks: 1 }), "最近一场：断了 1 次");
  assert.equal(R.recapSummary({ heard_pct: null, breaks: null }), "最近一场");
  assert.equal(R.recapSummary(null), "还没有");
  assert.equal(R.recapSummary(undefined), "还没有");
  assert.equal(R.recapSummary({ heard_pct: 250, breaks: 1 }), "最近一场：听到 100%，断了 1 次");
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
  assert.equal(R.recapDuration(7500), "2 小时 5 分");
  assert.equal(R.recapDuration(7200), "2 小时");
  assert.equal(R.recapDuration(2100), "35 分");
  assert.equal(R.recapDuration(59), "不到 1 分");
  assert.equal(R.recapDuration(null), null);
  assert.equal(R.recapDuration(-1), null);
});

test("估的数带约，数出来的不带", () => {
  assert.equal(R.recapHeardText({ pct: 96 }), "约 96%");
  assert.equal(R.recapHeardText({ pct: null }), null);
  assert.equal(R.recapBreaksText(2), "2 次");
  assert.equal(R.recapSoldText(12), "约卖 12 件");
  assert.equal(R.recapRenewText(3), "续开 3 次");
  assert.equal(R.recapJoin(["约卖 12 件", null, "续开 3 次"]), "约卖 12 件，续开 3 次");
});

test("一轮：轮号、卖了多少、中途才看到", () => {
  assert.equal(R.recapRoundText({ round: 2, sold: 6, mid: false }), "第 2 轮：约卖 6 件");
  assert.equal(R.recapRoundText({ round: 1, sold: 4, mid: true }), "第 1 轮：约卖 4 件（中途才看到）");
  assert.equal(R.recapRoundText({ round: null, sold: 0 }), "这一轮：约卖 0 件");
});

test("下拉的一项：日期、时长，记录不全的加后缀", () => {
  assert.equal(R.recapOptionText(LIST[0], NOW), "11 月 25 日 20:00 · 2 小时 5 分");
  assert.equal(R.recapOptionText(LIST[1], NOW), "11 月 24 日 20:00 · 10 分（记录不全）");
  assert.equal(R.recapOptionText({ started_at: null, duration_sec: null, complete: true }, NOW), "时间不明");
});

test("概况各行：有闪购记录才有闪购那一行；算不出的行是 null", () => {
  const rows = R.recapRows(RECAP, NOW);
  assert.deepEqual(rows.map((r) => r.k), ["开始时间", "时长", "声音听到", "断了几次", "字幕", "违禁词报警", "弹幕", "闪购"]);
  assert.equal(rows.find((r) => r.k === "声音听到").v, "约 96%");
  assert.equal(rows.find((r) => r.k === "字幕").v, "410");
  assert.equal(rows.find((r) => r.k === "闪购").v, "约卖 12 件，续开 3 次");
  const bare = R.recapRows(Object.assign({}, RECAP, { flash: { has_rounds: false }, comments: null, heard: { pct: null } }), NOW);
  assert.ok(!bare.some((r) => r.k === "闪购"));
  assert.equal(bare.find((r) => r.k === "弹幕").v, null);
  assert.equal(bare.find((r) => r.k === "声音听到").v, null);
  assert.deepEqual(R.recapRows(null), []);
});

const HOW = [
  "每 3 秒看一次闪购，中间的变化看不到，所以件数前面写「约」。",
  "库存变少算卖出，变多算补货。续开次数照闪购报的数。",
  "中途才看到的那一轮，只算看到的部分。",
];
const HOW_USAGE = "翻译用量只算收到回复的请求，实际可能更多。这里不显示费用，花了多少看 Claude Console 的账单。";
const INCOMPLETE = "这场记录不全，数字只算到最后一次保存。";
const NO_MID = { has_rounds: true, products: [{ rounds: [{ round: 1, sold: 4, mid: false }] }] };

test("页脚：直接显示的只有记录不全那一句", () => {
  assert.deepEqual(R.recapNotes(RECAP), []);
  assert.deepEqual(R.recapNotes(Object.assign({}, RECAP, { complete: false })), [INCOMPLETE]);
  for (const n of R.recapNotes({ complete: false })) observed(n);
});

test("这些数怎么算的：闪购几句按有没有记录、有没有中途看到的轮给", () => {
  assert.deepEqual(R.recapHowCounted(RECAP), HOW);
  assert.deepEqual(R.recapHowCounted(Object.assign({}, RECAP, { flash: NO_MID })), HOW.slice(0, 2));
  assert.deepEqual(R.recapHowCounted(Object.assign({}, RECAP, { flash: { has_rounds: false } })), []);
  assert.deepEqual(R.recapHowCounted(Object.assign({}, RECAP, { complete: false })), HOW);
  for (const n of R.recapHowCounted(RECAP)) observed(n);
});

test("渲染：没有场次、读不出、完整一页", () => {
  const doc = makeDoc();
  const box = doc.createElement("div");
  R.renderRecap(doc, box, null, [], NOW);
  assert.equal(box.textContent, "还没有可以回顾的场次。");
  R.renderRecap(doc, box, null, LIST, NOW);
  assert.equal(box.textContent, "读不出这一场的记录。");
  R.renderRecap(doc, box, RECAP, LIST, NOW);
  assert.deepEqual(box.querySelectorAll(".recap-k").map((e) => e.textContent),
                   ["开始时间", "时长", "声音听到", "断了几次", "字幕", "违禁词报警", "弹幕", "闪购"]);
  const names = box.querySelectorAll(".recap-product-name");
  assert.equal(names[0].textContent, "Calm Gel Mask (Fictional)");
  assert.equal(names[0].getAttribute("translate"), "no");
  assert.equal(names[1].textContent, "未命名商品");
  const rounds = box.querySelectorAll(".recap-round").map((e) => e.textContent);
  assert.deepEqual(rounds, ["第 1 轮：约卖 4 件（中途才看到）", "第 2 轮：约卖 6 件", "这一轮：约卖 2 件"]);
  assert.equal(box.querySelectorAll(".recap-foot").length, 0);
  const how = box.querySelector(".recap-how");
  assert.equal(how.tagName, "DETAILS");
  assert.equal(how.hasAttribute("open"), false);
  assert.equal(how.querySelector("summary").textContent, "这些数怎么算的");
  assert.deepEqual(how.querySelectorAll("p").map((e) => e.textContent), HOW);
  // 重画先清掉旧的
  R.renderRecap(doc, box, Object.assign({}, RECAP, { flash: { has_rounds: false } }), LIST, NOW);
  assert.equal(box.querySelectorAll(".recap-product").length, 0);
  assert.ok(box.textContent.includes("这一场没有闪购记录。"));
  assert.equal(box.querySelectorAll(".recap-how").length, 0);
  assert.ok(!box.textContent.includes("怎么算的"));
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

test("被崩溃切成几份的一场：多一行小字，缺口秒数带「约」，缺口读不出时只说退出过几次", () => {
  assert.equal(R.recapCrashText({ n: 1, gap_sec: 42 }), "中途意外退出过 1 次，约 42 秒没听到，已经从「声音听到」里扣掉。");
  assert.equal(R.recapCrashText({ n: 2, gap_sec: 90 }), "中途意外退出过 2 次，约 90 秒没听到，已经从「声音听到」里扣掉。");
  assert.equal(R.recapCrashText({ n: 2, gap_sec: 0 }), "中途意外退出过 2 次。");
  for (const bad of [null, undefined, {}, { n: 0, gap_sec: 5 }, { n: "x" }, "no"]) assert.equal(R.recapCrashText(bad), null);
  observed(R.recapCrashText({ n: 1, gap_sec: 42 }));
});

test("整页：有 crash 才多一行，没有的场次页面和以前一样", () => {
  const plain = makeDoc();
  const boxA = plain.createElement("div");
  R.renderRecap(plain, boxA, RECAP, LIST, NOW);
  const crashed = makeDoc();
  const boxB = crashed.createElement("div");
  R.renderRecap(crashed, boxB, Object.assign({}, RECAP, { crash: { n: 1, gap_sec: 42 } }), LIST, NOW);
  assert.equal(boxB.children.length, boxA.children.length + 1);
  const texts = boxB.children.map((c) => c.textContent);
  assert.ok(texts.includes("中途意外退出过 1 次，约 42 秒没听到，已经从「声音听到」里扣掉。"));
  assert.ok(!boxA.children.map((c) => c.textContent).some((t) => t.includes("意外退出")));
});


// ---- 翻译用量（web/recap.js recapUsageText；后端 recap.api_usage，docs/session-recap.md §8）----

const U4 = {
  claude_haiku: { calls: 412, in: 52345, out: 9999 },
  claude_sonnet: { calls: 3, in: 1800, out: 240 },
  claude_other: { calls: 1, in: 10000, out: 99960 },
  claude_review: { calls: 25, in: 37500, out: 3000 },
};

test("翻译用量：四类各一段，段序固定，一个「至少」管住次数和 token", () => {
  assert.equal(observed(R.recapUsageText({ claude_haiku: { calls: 1, in: 60, out: 12 } })),
    "Claude Haiku 至少 1 次、输入 60、输出 12 token");
  assert.equal(observed(R.recapUsageText({ claude_review: U4.claude_review, claude_haiku: U4.claude_haiku })),
    "Claude Haiku 至少 412 次、输入 5.2 万、输出 9999 token · Claude 模型复核 至少 25 次、输入 3.8 万、输出 3000 token");
  assert.equal(observed(R.recapUsageText(U4)),
    "Claude Haiku 至少 412 次、输入 5.2 万、输出 9999 token · Claude Sonnet 至少 3 次、输入 1800、输出 240 token · Claude 其它模型 至少 1 次、输入 1 万、输出 10 万 token · Claude 模型复核 至少 25 次、输入 3.8 万、输出 3000 token");
});

test("翻译用量：Claude 没报用量的三种写法", () => {
  const none = R.recapUsageText({ claude_haiku: { calls: 5 }, claude_review: { calls: 2 } });
  assert.equal(observed(none), "Claude：没拿到用量");
  assert.ok(!/\d/.test(none));
  assert.equal(observed(R.recapUsageText({ claude_haiku: { calls: 5, in: 100, out: 20 }, claude_sonnet: { calls: 2 } })),
    "Claude Haiku 至少 5 次、输入 100、输出 20 token · Claude Sonnet 至少 2 次，没拿到用量");
  assert.equal(R.recapUsageText({}), null);
  assert.equal(R.recapUsageText({ google: { calls: 3 } }), null);
});

test("翻译用量：万字四舍五入到一位小数", () => {
  assert.equal(R.recapUsageNum(9999, "万"), "9999");
  assert.equal(R.recapUsageNum(10000, "万"), "1 万");
  assert.equal(R.recapUsageNum(12345, "万"), "1.2 万");
  assert.equal(R.recapUsageNum(12960, "万"), "1.3 万");
  assert.equal(R.recapUsageNum(99960, "万"), "10 万");
  assert.equal(R.recapUsageText({ claude_haiku: { calls: 2, in: 12960, out: 1 } }),
    "Claude Haiku 至少 2 次、输入 1.3 万、输出 1 token");
});

test("翻译用量：不是对象、calls 不对的桶 → null", () => {
  for (const bad of [null, undefined, "x", [], { claude_haiku: { calls: 0, in: 1, out: 1 } },
                     { claude_haiku: { calls: "3", in: 1, out: 1 } }, { claude_haiku: null }]) {
    assert.equal(R.recapUsageText(bad), null);
  }
});

test("翻译用量：只有 in 没有 out（或反过来）也算没报上来", () => {
  assert.equal(R.recapUsageText({ claude_haiku: { calls: 4, in: 100 } }), "Claude：没拿到用量");
  assert.equal(R.recapUsageText({ claude_haiku: { calls: 4, in: 100, out: 5 }, claude_sonnet: { calls: 1, out: 7 } }),
    "Claude Haiku 至少 4 次、输入 100、输出 5 token · Claude Sonnet 至少 1 次，没拿到用量");
});

test("概况各行：有翻译用量才多一行，在弹幕之后、闪购之前", () => {
  const rows = R.recapRows(Object.assign({}, RECAP, { api_usage: U4 }), NOW);
  assert.deepEqual(rows.map((r) => r.k),
                   ["开始时间", "时长", "声音听到", "断了几次", "字幕", "违禁词报警", "弹幕", "翻译用量", "闪购"]);
  assert.equal(rows.find((r) => r.k === "翻译用量").v, R.recapUsageText(U4));
  const plain = ["开始时间", "时长", "声音听到", "断了几次", "字幕", "违禁词报警", "弹幕", "闪购"];
  for (const empty of [null, {}]) {
    assert.deepEqual(R.recapRows(Object.assign({}, RECAP, { api_usage: empty }), NOW).map((r) => r.k), plain);
  }
  const noFlash = R.recapRows(Object.assign({}, RECAP, { api_usage: U4, flash: { has_rounds: false } }), NOW);
  assert.equal(noFlash[noFlash.length - 1].k, "翻译用量");
});

test("这些数怎么算的：有翻译用量才多一行，排最后；没有闪购时只有这一行", () => {
  const withUsage = Object.assign({}, RECAP, { api_usage: U4 });
  assert.deepEqual(R.recapHowCounted(withUsage), [...HOW, HOW_USAGE]);
  const noFlash = Object.assign({}, withUsage, { flash: { has_rounds: false } });
  assert.deepEqual(R.recapHowCounted(noFlash), [HOW_USAGE]);
  assert.deepEqual(R.recapHowCounted(Object.assign({}, RECAP, { api_usage: {} })), HOW);
  assert.deepEqual(R.recapNotes(Object.assign({}, withUsage, { complete: false })), [INCOMPLETE]);
  const doc = makeDoc();
  const box = doc.createElement("div");
  R.renderRecap(doc, box, Object.assign({}, noFlash, { complete: false }), LIST, NOW);
  assert.deepEqual(box.querySelectorAll(".recap-foot").map((e) => e.textContent), [INCOMPLETE]);
  assert.deepEqual(box.querySelector(".recap-how").querySelectorAll("p").map((e) => e.textContent), [HOW_USAGE]);
  observed(HOW_USAGE);
});
