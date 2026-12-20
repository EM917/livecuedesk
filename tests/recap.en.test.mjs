globalThis.UI_LANG = "en";   // 必须在 require 之前：web/i18n.js 加载时读一次（node --test 每个文件一个进程）
// 「记录与系统」里「每场回顾」的英文（web/recap.js）。中文断言在 tests/recap.test.mjs。
// 术语见 `tests/i18n_terms.tsv`（每场回顾、断了几次、闪购续开、违禁词报警；Session Recap、interruption、
// Renewed once / Renewed {n} times、Flash Sale、Banned-term alerts）；每一句都不许剩中文、不许有没填的占位符，也不许出现 EN_LABELS 的标签词或猜原因的词。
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
  assert.equal(english(R.recapSummary({ heard_pct: 96, breaks: 2 })), "Latest: heard 96%, 2 interruptions");
  assert.equal(english(R.recapSummary({ heard_pct: 96, breaks: 1 })), "Latest: heard 96%, 1 interruption");
  assert.equal(english(R.recapSummary({ heard_pct: 96, breaks: null })), "Latest: heard 96%");
  assert.equal(english(R.recapSummary({ heard_pct: null, breaks: 0 })), "Latest: 0 interruptions");
  assert.equal(english(R.recapSummary({})), "Latest session");
  assert.equal(english(R.recapSummary(null)), "None yet");
});

test("日期、时长、下拉的一项", () => {
  assert.equal(english(R.recapWhen("2026-11-25T20:14:03", NOW)), "Nov 25, 20:14");
  assert.equal(english(R.recapWhen("2025-01-05T08:05:00", NOW)), "Jan 5, 2025 08:05");
  assert.equal(english(R.recapDuration(7500)), "2 hr 5 min");
  assert.equal(english(R.recapDuration(7200)), "2 hr");
  assert.equal(english(R.recapDuration(2100)), "35 min");
  assert.equal(english(R.recapDuration(30)), "Under 1 min");
  assert.equal(english(R.recapOptionText(LIST[0], NOW)), "Nov 25, 20:00 · 2 hr 5 min (no closing record)");
  assert.equal(english(R.recapOptionText({}, NOW)), "Time unknown");
});

test("估的数带 About，数出来的不带；续开单复数照 tests/i18n_terms.tsv 的写法", () => {
  assert.equal(english(R.recapHeardText({ pct: 96 })), "About 96%");
  assert.equal(english(R.recapBreaksText(1)), "1 time");
  assert.equal(english(R.recapBreaksText(2)), "2 times");
  assert.equal(english(R.recapSoldText(12)), "About 12 sold");
  assert.equal(english(R.recapRenewText(1)), "Renewed once");
  assert.equal(english(R.recapRenewText(3)), "Renewed 3 times");
  assert.equal(english(R.recapJoin([R.recapSoldText(12), R.recapRenewText(3)])), "About 12 sold, Renewed 3 times");
  assert.equal(english(R.recapRoundText({ round: 1, sold: 4, mid: true })), "Round 1: About 4 sold (joined midway)");
  assert.equal(english(R.recapRoundText({ round: null, sold: 2 })), "This round: About 2 sold");
});

test("概况各行的名字", () => {
  const rows = R.recapRows(RECAP, NOW);
  assert.deepEqual(rows.map((r) => r.k),
                   ["Started", "Length", "Heard", "Interruptions", "Captions", "Banned-term alerts", "Comments", "Flash Sale"]);
  for (const r of rows) english(r.k + " " + r.v);
});

test("页脚：三句加没有收尾记录的一句，提到 renewals 不提 restart，不解释为什么断", () => {
  const notes = R.recapNotes(RECAP);
  assert.equal(notes.length, 4);
  for (const n of notes) english(n);
  assert.ok(notes.some((n) => /Renewals/.test(n)));
  assert.ok(!notes.some((n) => /restart/i.test(n)));
  assert.equal(R.recapNotes(Object.assign({}, RECAP, { complete: true })).length, 3);
});

test("渲染：空态和一整页里一个汉字都不剩（商品名是数据，另算）", () => {
  const doc = makeDoc();
  const box = doc.createElement("div");
  R.renderRecap(doc, box, null, [], NOW);
  assert.equal(english(box.textContent), "No sessions to review yet.");
  R.renderRecap(doc, box, null, LIST, NOW);
  assert.equal(english(box.textContent), "Couldn’t read this session’s record.");
  R.renderRecap(doc, box, RECAP, LIST, NOW);
  assert.ok(box.querySelectorAll(".recap-product").length === 1);
  const names = box.querySelectorAll(".recap-product-name");
  assert.equal(names[0].getAttribute("translate"), "no");
  for (const el of box.descendants()) {
    if (el.cls.includes("recap-product-name")) continue;
    for (const n of el.childNodes) if (n.nodeType === 3) english(n.nodeValue);
  }
  R.renderRecap(doc, box, Object.assign({}, RECAP, { flash: { has_rounds: false } }), LIST, NOW);
  assert.ok(box.textContent.includes("No Flash Sale data in this session."));
});

test("crash-split session: one extra line, seconds marked About, only the count when the gap is unknown", () => {
  assert.equal(english(R.recapCrashText({ n: 1, gap_sec: 42 })),
    "The app quit unexpectedly once during this session; about 42 seconds weren’t heard (included in the heard percentage)");
  assert.equal(english(R.recapCrashText({ n: 3, gap_sec: 90 })),
    "The app quit unexpectedly 3 times during this session; about 90 seconds weren’t heard (included in the heard percentage)");
  assert.equal(english(R.recapCrashText({ n: 1, gap_sec: 0 })), "The app quit unexpectedly once during this session");
  assert.equal(english(R.recapCrashText({ n: 2, gap_sec: 0 })), "The app quit unexpectedly 2 times during this session");
  assert.equal(R.recapCrashText(null), null);
});


// ---- translation usage (web/recap.js recapUsageText) ----

const U4 = {
  claude_haiku: { calls: 412, in: 52345, out: 9999 },
  claude_sonnet: { calls: 3, in: 1800, out: 240 },
  claude_other: { calls: 1, in: 10000, out: 99960 },
  claude_review: { calls: 25, in: 37500, out: 3000 },
};

test("translation usage: one segment per kind, fixed order, at least about, thousands separators", () => {
  assert.equal(english(R.recapUsageText({ claude_haiku: { calls: 1, in: 60, out: 12 } })),
    "Claude Haiku: at least 1 call, at least about 60 input and 12 output tokens");
  assert.equal(english(R.recapUsageText(U4)),
    "Claude Haiku: at least 412 calls, at least about 52,345 input and 9,999 output tokens · Claude Sonnet: at least 3 calls, at least about 1,800 input and 240 output tokens · Claude (other model): at least 1 call, at least about 10,000 input and 99,960 output tokens · Claude model review: at least 25 calls, at least about 37,500 input and 3,000 output tokens");
  assert.equal(R.recapUsageNum(180000, ","), "180,000");
});

test("translation usage: not reported, whole or in part", () => {
  assert.equal(english(R.recapUsageText({ claude_haiku: { calls: 5 }, claude_review: { calls: 2 } })),
    "Claude: usage not reported");
  assert.equal(english(R.recapUsageText({ claude_haiku: { calls: 5, in: 100, out: 20 }, claude_sonnet: { calls: 1 } })),
    "Claude Haiku: at least 5 calls, at least about 100 input and 20 output tokens · Claude Sonnet: at least 1 call (usage not reported)");
});

test("rows: Translation usage sits between Comments and Flash Sale", () => {
  const rows = R.recapRows(Object.assign({}, RECAP, { api_usage: U4 }), NOW);
  assert.deepEqual(rows.map((r) => r.k),
                   ["Started", "Length", "Heard", "Interruptions", "Captions", "Banned-term alerts", "Comments",
                    "Translation usage", "Flash Sale"]);
  for (const r of rows) english(r.k + " " + r.v);
  assert.deepEqual(R.recapRows(Object.assign({}, RECAP, { api_usage: null }), NOW).map((r) => r.k),
                   ["Started", "Length", "Heard", "Interruptions", "Captions", "Banned-term alerts", "Comments", "Flash Sale"]);
});

test("notes: one more line only when usage is shown", () => {
  const line = "Translation usage counts only requests that got a reply, so it’s a lower bound for this session (“at least about”). No cost is shown. Check each API’s billing page for charges.";
  const notes = R.recapNotes(Object.assign({}, RECAP, { api_usage: U4 }));
  assert.equal(notes.length, 5);
  assert.equal(notes[3], line);
  for (const n of notes) english(n);
  assert.equal(R.recapNotes(Object.assign({}, RECAP, { api_usage: U4, complete: true })).length, 4);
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
