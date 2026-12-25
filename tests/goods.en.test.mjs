globalThis.UI_LANG = "en";   // 必须在 require 之前：web/i18n.js 加载时读一次（node --test 每个文件一个进程）
// 「每场回顾」里的「商品清单」的英文（web/goods.js，术语见 `tests/i18n_terms.tsv`：商品清单 / Product List）。中文断言和接线在
// tests/goods.test.mjs。每一句都不许剩中文、不许有没填的占位符，也不许出现标签词或猜原因的词。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { FakeEl, makeDoc, uiTexts } from "./guard-dom.mjs";
import { runDesktop, leftoverChinese } from "./desktop-dom.mjs";

const require = createRequire(import.meta.url);
const G = require("../web/goods.js");
const { createDetails } = require("../web/detail.js");

Object.defineProperty(FakeEl.prototype, "innerHTML", { set() { throw new Error("goods.js 不许用 innerHTML"); } });

const CJK = /[　-〿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;
const EN_LABELS = /\b(age|aged|age[- ]restrict\w*|rate[- ]?limit\w*|throttl\w*|ban(s|ned)?\b(?![- ]terms?)|block(ed|ing|s)?|restrict\w*)\b/i;
const EN_CAUSAL = /\b(because|probably|maybe|perhaps|likely|seems?|appears?|due to|caused|reason)\b/i;
const EN_STYLE = /['"!&]|\.\.\.|\b(please|simply|successfully|sorry|oops)\b|^Error:/i;
function english(text) {
  assert.ok(typeof text === "string" && text.length > 0, "没有句子：" + text);
  assert.ok(!CJK.test(text), "英文里还有中文：" + text);
  assert.ok(!/\{\w*\}|undefined|null|NaN/.test(text), "有没填的占位符：" + text);
  assert.ok(!EN_LABELS.test(text), "标签词：" + text);
  assert.ok(!EN_CAUSAL.test(text), "猜了原因：" + text);
  assert.ok(!EN_STYLE.test(text), "写法不对：" + text);
  return text;
}

function englishAll(says) {
  english(says.text);
  if (says.note) english(says.note);
  says.lines.forEach(english);
  return JSON.stringify([says.text, says.note, says.lines]);
}

const CODES = ["key_rejected", "forbidden", "workspace", "no_credit", "rate_limited", "timeout", "offline", "refusal", "too_long",
               "invalid", "http", "save"];
const said = (at, quote, extra) => Object.assign({ at: "2026-12-20T" + at, quote, line: quote, zh: "这是当时的译文" }, extra);
const LIST = {
  made_at: "2026-12-23T11:20:05", parts: { done: 3, total: 4 }, until: "2026-12-20T23:10:41", dropped: 3, more: 5,
  items: [said("20:31:07", "miren la crema de luna", {
    name: "la crema de luna", more: 7, prices: [said("20:32:10", "se las dejo en 35 pesos", { price: "35 pesos" })],
    offers: [said("20:33:00", "el envío va gratis")], claims: [said("20:34:59", "con pepino y sábila")] })],
};

test("语言确实是英文（不然下面全是空转）", () => {
  assert.equal(require("../web/i18n.js").UI_LANG, "en");
});

test("the note under the title: who gets it, billed by usage; how many lines and what isn’t sent are in the details", () => {
  assert.equal(english(G.goodsSendsText()), "Creating it sends original captions to Anthropic, billed by usage");
  const lines = ["Sent: this session’s original captions (1,843 lines)", "Model: Claude Sonnet 5.5",
                 "Not sent: comments, streamer account, live link"];
  assert.deepEqual(G.goodsSendsLines(1843).map(english), lines);
  assert.deepEqual(G.goodsSendsLines(1843, true).map(english), [...lines, "Creating it again sends and bills for the captions again"]);
  assert.match(english(G.goodsSendsLines(1)[0]), /\(1 line\)$/);
  assert.equal(english(G.goodsSendsLines(null)[0]), "Sent: this session’s original captions");
});

test("button text: Title Case, no closing mark; the screen reader name says what it creates", () => {
  const both = (msg, unsent) => [G.goodsButtonText(msg, unsent), G.goodsButtonLabel(msg, unsent)].map(english);
  assert.deepEqual(both(null), ["Create", "Create Product List"]);
  assert.deepEqual(both({ state: "idle", list: LIST }), ["Create Again", "Create Product List Again"]);
  assert.deepEqual(both({ state: "failed", error: { code: "timeout" } }), ["Retry", "Retry Creating Product List"]);
  assert.deepEqual(both(null, true), ["Retry", "Retry Creating Product List"]);
});

test("every state and every error code has English text", () => {
  const says = (state, list) => G.goodsStatusText({ state, list });
  const plain = (text) => ({ text, note: "", lines: [], word: false });
  for (const state of ["working", "no_key", "live", "empty", "missing", "something new"]) englishAll(says(state));
  assert.deepEqual(says("idle"), plain("Not created"));
  assert.deepEqual(says("idle", LIST), plain("Partly created"));
  assert.deepEqual(says("idle", Object.assign({}, LIST, { parts: { done: 4, total: 4 } })), plain("Created"));
  assert.deepEqual(says("live"), plain("Unavailable during a stream"));
  assert.deepEqual(says("empty"), plain("No captions"));
  assert.deepEqual(says("missing"), plain("Couldn’t read this record"));
  assert.deepEqual(says("something new"), plain("Unavailable"));
  assert.deepEqual(says("no_key"), { text: "No API key", note: "Saving also switches caption translation to Claude", word: true,
    lines: ["1. Choose Claude in Captions > Translation Engine.", "2. Enter an Anthropic API key and save.",
            "You can switch caption translation back at any time."] });
  const seen = new Set();
  for (const code of CODES.concat("something new")) {
    for (const http of [null, 503]) englishAll(G.goodsStatusText({ state: "failed", error: { code, http } }));
    seen.add(englishAll(G.goodsErrorText({ code, http: null })));
  }
  assert.equal(seen.size, CODES.length + 1);
});

test("each error: the status in the row, codes and next steps in the details, and a note when a retry is billed", () => {
  const says = (code, http, text, note, lines, word, said) =>
    assert.deepEqual(G.goodsErrorText({ code, http, said }), { text, note, lines, word: !!word }, code + " " + http);
  const claude = "1. Choose Claude in Captions > Translation Engine.", key = "2. Enter the key again and save.";
  const failed = "Couldn’t create list", billed = "Retrying is billed again";
  says("key_rejected", null, "API key not accepted", "", ["Anthropic didn’t accept this key.", claude, key], true);
  says("key_rejected", 401, "API key not accepted", "", ["Anthropic didn’t accept this key (code 401).", claude, key], true);
  says("workspace", 400, "API key has no workspace", "", ["Anthropic says this key isn’t tied to a workspace.", claude, "2. Enter the workspace ID and save."], true);
  says("forbidden", 403, "Couldn’t create list. Check key permissions.", "",
       ["Anthropic returned an error (code 403).", "Check this key’s permissions in the Claude Console."], true);
  says("no_credit", 402, "Couldn’t create list. Check billing.", "",
       ["Anthropic returned an error (code 402).", "Check billing and your balance in the Claude Console."], true);
  says("rate_limited", 429, failed, "", ["Anthropic returned an error (code 429). Try again later."]);
  says("http", null, failed, "", ["Anthropic returned an error. Try again later."]);
  const report = "If this continues, report the code to the developer.", bad = "invalid_request_error: bad";
  says("http", 400, failed, "", ["Anthropic returned an error (code 400).", "Details: " + bad, report], true, bad);
  for (const http of [500, 529]) says("http", http, failed, "", ["Anthropic returned an error (code " + http + "). Try again later."]);
  for (const http of [400, 404, 413, 499]) says("http", http, failed, "", ["Anthropic returned an error (code " + http + ").", report], true);
  says("timeout", null, failed, billed, ["Anthropic didn’t respond in time."]);
  says("offline", null, failed, "Retrying may be billed again", ["Couldn’t connect to Anthropic, or the connection dropped."]);
  says("refusal", null, failed, billed, ["Claude declined to process this session’s captions."]);
  says("too_long", null, failed, billed, ["Claude’s answer was too long and ended early."]);
  says("invalid", null, failed, billed, ["Claude’s answer couldn’t be used."]);
  says("save", null, "Not saved. Quitting the app discards it.", "", ["The list file couldn’t be written. Copy the list below to keep it."], true);
  says("internal", null, failed, "", []);
});

test("progress", () => {
  assert.equal(english(G.goodsProgressText({ done: 1, total: 4 })), "Creating 1 of 4…");
  assert.equal(english(G.goodsProgressText({ done: 0, total: 1 })), "Creating 0 of 1…");
  assert.equal(english(G.goodsProgressText(null)), "Creating…");
});

test("notes around the list, singular and plural", () => {
  const notes = G.goodsHeadNotes(LIST, "Dec 23, 11:20");
  assert.deepEqual(notes.map((n) => english(n.text)), [
    "Prices matched by Claude. Check them against the quotes.", "Created Dec 23, 11:20 · Partial, 3 of 4", "Covers up to 23:10"]);
  assert.deepEqual(notes.map((n) => (n.lines || []).map(english)), [[],
    ["1 of 4 parts failed. Creating the list again sends and bills for the captions again."],
    ["The session is too long. Anything after this time wasn’t processed."]]);
  assert.equal(english(G.goodsHeadNotes({ items: [], made_at: LIST.made_at }, "Dec 23, 11:20")[0].text), "Created Dec 23, 11:20");
  assert.deepEqual(G.goodsFootNotes(LIST).map(english), ["5 more products not shown", "3 unverified entries not shown"]);
  assert.deepEqual(G.goodsFootNotes({ more: 1, dropped: 1 }).map(english), ["1 more product not shown", "1 unverified entry not shown"]);
  assert.equal(english(G.goodsItemMoreText(7)), "7 more entries not shown");
  assert.equal(english(G.goodsItemMoreText(1)), "1 more entry not shown");
});

test("render: labels are English, data stays as it was said and is marked as data", () => {
  const doc = makeDoc();
  const box = doc.createElement("div"), details = createDetails(doc);
  G.renderGoods(doc, box, LIST, "Dec 23, 11:20", details);
  assert.deepEqual(box.querySelectorAll(".goods-line").map((e) => e.textContent),
                   ["la crema de luna · 20:31:07", "Price heard 35 pesos · 20:32:10", "Offer · 20:33:00", "Streamer’s claim · 20:34:59"]);
  assert.equal(box.querySelectorAll(".goods-zh").length, 4);
  for (const t of uiTexts(box)) english(t);
  G.renderGoods(doc, box, { items: [{}] }, null, details);
  assert.equal(box.querySelectorAll(".goods-name")[0].textContent, "Unnamed product");
  G.renderGoods(doc, box, { items: [] }, null, details);
  assert.equal(english(box.textContent), "No products found");
});

test("英文页：整页跑一遍，这一块写出来的字没有汉字；点了才发 goods_make", () => {
  const page = runDesktop("en");
  const recap = { id: "session-20261220-201403", started_at: "2026-12-20T20:14:03", duration_sec: 7500, complete: true, heard: { pct: 96 },
                  breaks: 0, captions: 4, alerts: 0, comments: 1, flash: { has_rounds: false } };
  const plain = JSON.parse(JSON.stringify(LIST).replaceAll("这是当时的译文", "what was shown at the time"));
  const goods = (o) => page.push(Object.assign({ type: "goods", asked: recap.id, state: "idle", lines: 1843, error: null, progress: null, list: plain }, o));
  const clean = () => assert.deepEqual(leftoverChinese(page).filter((s) => /goods/.test(s)), []);
  page.push({ type: "hello", config: { status: { state: "idle", detail: "" }, room_url: "https://www.tiktok.com/@luna_demo/live", version: "1.2.3" } });
  page.el("recap-head").click();
  page.push({ type: "recap", asked: "latest", list: [{ id: recap.id, started_at: recap.started_at, duration_sec: 7500, complete: true }], recap });
  goods({});
  assert.equal(page.el("goods-make").textContent, "Create Again");
  assert.match(page.el("goods-detail").textContent, /Creating it again sends and bills for the captions again$/);
  assert.match(page.el("goods-view").textContent, /Created Dec 23, .*11:20/);
  clean();
  assert.equal(page.sent.filter((m) => m.type === "goods_make").length, 0);
  page.el("goods-make").click();
  assert.equal(page.sent.filter((m) => m.type === "goods_make").length, 1);
  clean();
  for (const state of ["working", "no_key", "live", "empty", "missing"]) { goods({ state }); clean(); }
  for (const code of CODES) { goods({ state: "failed", error: { code, http: 500 } }); clean(); }
  goods({ state: "working" });
  goods({ list: Object.assign({}, plain, { made_at: "2026-12-24T08:00:00", parts: { done: 4, total: 4 } }) });
  assert.equal(page.el("goods-status").textContent, "Created");
  clean();
  page.offline();
  goods({});
  page.el("goods-make").click();
  assert.equal(page.el("goods-status").textContent, "App not connected. Nothing was done.");
  clean();
});
