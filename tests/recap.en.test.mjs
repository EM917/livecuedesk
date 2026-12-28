globalThis.UI_LANG = "en";   // 必须在 require 之前：web/i18n.js 加载时读一次（node --test 每个文件一个进程）
// 「记录与系统」里「每场回顾」的英文（web/recap.js）。中文断言在 tests/recap.test.mjs。
// 术语见 `tests/i18n_terms.tsv`（每场回顾、中断、闪购续开、违禁词报警；Session Recap、interruption、
// {n} renewals、Flash Sale、Banned-term alerts）；每一句都不许剩中文、不许有没填的占位符，也不许出现 EN_LABELS 的标签词或猜原因的词。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { FakeEl, makeDoc } from "./guard-dom.mjs";

const require = createRequire(import.meta.url);
const R = require("../web/recap.js");

Object.defineProperty(FakeEl.prototype, "innerHTML", { set() { throw new Error("recap.js 不许用 innerHTML"); } });

const CJK = /[　-〿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;
const EN_LABELS = /\b(age|aged|age[- ]restrict\w*|rate[- ]?limit\w*|throttl\w*|ban(s|ned)?\b(?![- ]terms?)|block(ed|ing|s)?|restrict\w*)\b/i;
const EN_CAUSAL = /\b(because|probably|maybe|perhaps|likely|seems?|appears?|due to|caused|reason)\b/i;
function english(text) {
  assert.equal(typeof text, "string");
  assert.ok(!CJK.test(text), "英文里还有中文：" + text);
  assert.ok(!/\{\w*\}/.test(text), "有没填的占位符：" + text);
  assert.ok(!EN_LABELS.test(text), "标签词：" + text);
  assert.ok(!EN_CAUSAL.test(text), "猜了原因：" + text);
  return text;
}

const NOW = new Date(2026, 10, 27, 12, 0, 0).getTime();
const RECAP = {
  id: "session-20261125-200000", started_at: "2026-11-25T20:00:00", duration_sec: 7500, complete: false,
  heard: { pct: 96 }, breaks: 1, captions: 410, alerts: 2, comments: 1200,
  flash: { has_rounds: true, rounds: 2, sold: 11, renewals: 1,
           products: [{ title: "Calm Gel Mask (Fictional)", sold: 11, renewals: 1,
                        rounds: [{ round: 1, sold: 4, mid: true }, { round: 2, sold: 7, mid: false }] }] },
};
const LIST = [{ id: RECAP.id, started_at: RECAP.started_at, duration_sec: 7500, complete: false }];

test("语言确实是英文（不然下面全是空转）", () => {
  assert.equal(require("../web/i18n.js").UI_LANG, "en");
});

test("摘要", () => {
  assert.equal(english(R.recapSummary({ started_at: "2026-09-28T19:00:00", heard_pct: 96, breaks: 2 }, NOW)), "Sep 28, 19:00");
  assert.equal(R.recapSummary({}, NOW), "");
  assert.equal(english(R.recapSummary(null, NOW)), "None");
});

test("日期、时长、下拉的一项", () => {
  assert.equal(english(R.recapWhen("2026-11-25T20:14:03", NOW)), "Nov 25, 20:14");
  assert.equal(english(R.recapWhen("2025-01-05T08:05:00", NOW)), "Jan 5, 2025 08:05");
  assert.equal(english(R.recapDuration(7500)), "2 hr 5 min");
  assert.equal(english(R.recapDuration(7200)), "2 hr");
  assert.equal(english(R.recapDuration(2100)), "35 min");
  assert.equal(english(R.recapDuration(30)), "Under 1 min");
  assert.equal(english(R.recapOptionText(LIST[0], NOW)), "Nov 25, 20:00 · 2 hr 5 min · Incomplete");
  assert.equal(english(R.recapOptionText({}, NOW)), "Time unknown");
});

test("各行的数：比例、次数、件数；续开单复数", () => {
  assert.equal(english(R.recapHeardText({ pct: 96 })), "96%");
  assert.equal(english(R.recapBreaksText(1)), "1");
  assert.equal(english(R.recapBreaksText(2)), "2");
  assert.equal(english(R.recapSoldText(12)), "12 sold");
  assert.equal(english(R.recapRenewText(1)), "1 renewal");
  assert.equal(english(R.recapRenewText(3)), "3 renewals");
  assert.equal(english(R.recapJoin([R.recapSoldText(12), R.recapRenewText(3)])), "12 sold · 3 renewals");
  assert.equal(english(R.recapRoundText({ round: 1, sold: 4, mid: true })), "Round 1 · 4 sold · Partial");
  assert.equal(english(R.recapRoundText({ round: null, sold: 2 })), "Unknown round · 2 sold");
});

test("概况各行的名字", () => {
  const rows = R.recapRows(RECAP, NOW);
  assert.deepEqual(rows.map((r) => r.k),
                   ["Started", "Length", "Audio received", "Interruptions", "Captions", "Banned-term alerts", "Comments", "Flash Sale"]);
  for (const r of rows) [r.k + " " + r.v, ...(r.more || [])].forEach(english);
});

const HOW = [
  "Units sold are estimated from stock changes, read every 3 sec. Increases count as restocks.",
  "Renewals are as reported by Flash Sale Helper.",
  "Partial means only the part that was read is counted.",
];
const HOW_USAGE = ["Counts only requests that received a reply. Actual usage may be higher.", "See the Claude Console for billing."];
const INCOMPLETE = "Incomplete record. Data ends at the last save.";

test("页脚和算法说明：提到 renewals 不提 restart，不解释为什么断", () => {
  assert.deepEqual(R.recapNotes(RECAP), [INCOMPLETE]);
  assert.deepEqual(R.recapNotes(Object.assign({}, RECAP, { complete: true })), []);
  const lines = R.recapFlashHow(RECAP.flash);
  assert.deepEqual(lines, HOW);
  for (const n of [INCOMPLETE, ...lines]) english(n);
  assert.ok(lines.some((n) => /Renewals/.test(n)));
  assert.ok(!lines.some((n) => /restart/i.test(n)));
});

test("渲染：空态和一整页里一个汉字都不剩（商品名是数据，另算）", () => {
  const doc = makeDoc();
  const box = doc.createElement("div");
  R.renderRecap(doc, box, null, [], NOW);
  assert.equal(english(box.textContent), "No sessions");
  R.renderRecap(doc, box, null, LIST, NOW);
  assert.equal(english(box.textContent), "Couldn’t read this record");
  R.renderRecap(doc, box, RECAP, LIST, NOW);
  assert.ok(box.querySelectorAll(".recap-product").length === 1);
  assert.deepEqual(box.querySelectorAll(".dtl-btn").map((e) => e.getAttribute("aria-label")), ["Details: Audio received", "Details: Flash Sale"]);
  assert.deepEqual(box.querySelectorAll(".recap-how").map((e) => e.textContent),
                   ["Share of the stream’s audio that was received. Estimated.", ...HOW]);
  const names = box.querySelectorAll(".recap-product-name");
  assert.equal(names[0].getAttribute("translate"), "no");
  for (const el of box.descendants()) {
    if (el.cls.includes("recap-product-name")) continue;
    for (const n of el.childNodes) if (n.nodeType === 3) english(n.nodeValue);
  }
  R.renderRecap(doc, box, Object.assign({}, RECAP, { flash: { has_rounds: false } }), LIST, NOW);
  assert.ok(!box.textContent.includes("Flash Sale"), "no Flash Sale data: nothing about it on the page");
});

test("crash-split session: one extra row, seconds in its details, no details when the gap is unknown", () => {
  const row = (crash) => { const got = R.recapCrashRow(crash); return [got.k, got.v, got.more].flat().map(english); };
  const why = (n) => "About " + n + " sec of audio wasn’t received, which lowers the Audio received percentage.";
  assert.deepEqual(row({ n: 1, gap_sec: 42 }), ["Unexpected quits", "1", why(42)]);
  assert.deepEqual(row({ n: 3, gap_sec: 90 }), ["Unexpected quits", "3", why(90)]);
  assert.deepEqual(row({ n: 1, gap_sec: 0 }), ["Unexpected quits", "1"]);
  assert.deepEqual(row({ n: 2, gap_sec: 0 }), ["Unexpected quits", "2"]);
  assert.equal(R.recapCrashRow(null), null);
});


// ---- translation usage (web/recap.js recapUsageText) ----

const U4 = {
  claude_haiku: { calls: 412, in: 52345, out: 9999 },
  claude_sonnet: { calls: 3, in: 1800, out: 240 },
  claude_other: { calls: 1, in: 10000, out: 99960 },
  claude_review: { calls: 25, in: 37500, out: 3000 },
};

test("translation usage: totals in the row; one line per kind in the details, fixed order, thousands separators", () => {
  const one = { claude_haiku: { calls: 1, in: 60, out: 12 } };
  assert.equal(english(R.recapUsageText(one)), "1 request · 72 tokens");
  assert.deepEqual(R.recapUsageLines(one).map(english), ["Claude Haiku: 1 request, 60 tokens in, 12 out", ...HOW_USAGE]);
  assert.equal(english(R.recapUsageText(U4)), "441 requests · 214,844 tokens");
  assert.deepEqual(R.recapUsageLines(U4).map(english), [
    "Claude Haiku: 412 requests, 52,345 tokens in, 9,999 out", "Claude Sonnet: 3 requests, 1,800 tokens in, 240 out",
    "Other Claude models: 1 request, 10,000 tokens in, 99,960 out", "Claude model review: 25 requests, 37,500 tokens in, 3,000 out", ...HOW_USAGE]);
  assert.equal(R.recapUsageNum(180000, ","), "180,000");
});

test("translation usage: not reported, whole or in part", () => {
  const none = { claude_haiku: { calls: 5 }, claude_review: { calls: 2 } };
  assert.equal(english(R.recapUsageText(none)), "7 requests");
  assert.deepEqual(R.recapUsageLines(none).map(english).slice(0, 2),
                   ["Claude Haiku: 5 requests, token count unavailable", "Claude model review: 2 requests, token count unavailable"]);
  const part = { claude_haiku: { calls: 5, in: 100, out: 20 }, claude_sonnet: { calls: 1 } };
  assert.equal(english(R.recapUsageText(part)), "6 requests · 120 tokens");
  assert.deepEqual(R.recapUsageLines(part).map(english).slice(0, 2),
                   ["Claude Haiku: 5 requests, 100 tokens in, 20 out", "Claude Sonnet: 1 request, token count unavailable"]);
});

test("rows: Translation usage sits between Comments and Flash Sale", () => {
  const rows = R.recapRows(Object.assign({}, RECAP, { api_usage: U4 }), NOW);
  assert.deepEqual(rows.map((r) => r.k),
                   ["Started", "Length", "Audio received", "Interruptions", "Captions", "Banned-term alerts", "Comments",
                    "Translation usage", "Flash Sale"]);
  for (const r of rows) [r.k + " " + r.v, ...(r.more || [])].forEach(english);
  assert.deepEqual(R.recapRows(Object.assign({}, RECAP, { api_usage: null }), NOW).map((r) => r.k),
                   ["Started", "Length", "Audio received", "Interruptions", "Captions", "Banned-term alerts", "Comments", "Flash Sale"]);
});

test("how counted: the usage notes sit in the usage row, only when usage is shown", () => {
  const more = (o) => Object.fromEntries(R.recapRows(Object.assign({}, RECAP, o), NOW).filter((r) => r.more).map((r) => [r.k, r.more]));
  const both = more({ api_usage: U4 });
  assert.deepEqual(both["Flash Sale"], HOW);
  assert.deepEqual(both["Translation usage"].slice(-2), HOW_USAGE);
  assert.deepEqual(Object.keys(more({ api_usage: U4, flash: { has_rounds: false } })), ["Audio received", "Translation usage"]);
  assert.deepEqual(Object.keys(more({})), ["Audio received", "Flash Sale"]);
  assert.deepEqual(R.recapNotes(Object.assign({}, RECAP, { api_usage: U4, complete: true })), []);
});

test("render with translation usage: no Chinese left on the page", () => {
  const doc = makeDoc();
  const box = doc.createElement("div");
  R.renderRecap(doc, box, Object.assign({}, RECAP, { api_usage: U4 }), LIST, NOW);
  for (const el of box.descendants()) {
    if (el.cls.includes("recap-product-name")) continue;
    for (const n of el.childNodes) if (n.nodeType === 3) english(n.nodeValue);
  }
  assert.ok(box.textContent.includes("Translation usage"));
});
