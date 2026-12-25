// 「记录与系统」里「每场回顾」那一行的整页接线（web/index.html #recap-card、web/app.js、web/recap.js）。
// 页面在 node:vm 里真的跑一遍（脚手架见 tests/desktop-dom.mjs），中文页、英文页各走一遍同一组用例：
//   1. hello 里的 config.recap_summary 画成行右边的小字；一场收尾后的 config 广播也更新它；
//   2. 点开才向后端要（recap_get，不带 id），收着时不要；每次点开都回到最近一场；
//   3. 下拉换一场发带 id 的 recap_get；回包的 asked 对不上的（迟到的旧回包）丢掉；
//   4. 连接断着时点开：写一句说断了，不抛；
//   5. 英文页上这一行写出来的字一个汉字都不剩。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { runDesktop, leftoverChinese } from "./desktop-dom.mjs";

const ROOM = "https://www.tiktok.com/@luna_demo/live";
const RECAP = {
  id: "session-20261125-200000", started_at: "2026-11-25T20:00:00", duration_sec: 7500, complete: true,
  heard: { pct: 96 }, breaks: 2, captions: 410, alerts: 0, comments: 1200,
  flash: { has_rounds: true, rounds: 1, sold: 4, renewals: 1,
           products: [{ title: "Calm Gel Mask (Fictional)", sold: 4, renewals: 1, rounds: [{ round: 1, sold: 4, mid: true }] }] },
};
const OLDER = Object.assign({}, RECAP, { id: "session-20261124-200000", started_at: "2026-11-24T20:00:00", breaks: 0,
                                         flash: { has_rounds: false } });
const LIST = [{ id: RECAP.id, started_at: RECAP.started_at, duration_sec: 7500, complete: true },
              { id: OLDER.id, started_at: OLDER.started_at, duration_sec: 3600, complete: true }];
const SUMMARY = { id: RECAP.id, started_at: RECAP.started_at, duration_sec: 7500, complete: true, heard_pct: 96, breaks: 2 };

// 假页面的时钟不在 2026 年，所以摘要带年份
const TEXT = {
  zh: { summary: "2026 年 11 月 25 日 20:00", none: "无", loading: "加载中", firstRow: "开始时间" },
  en: { summary: "Nov 25, 2026 20:00", none: "None", loading: "Loading…", firstRow: "Started" },
};

function start(lang, summary = SUMMARY) {
  const page = runDesktop(lang);
  page.push({ type: "hello", config: { status: { state: "idle", detail: "" }, room_url: ROOM, version: "1.2.3", recap_summary: summary } });
  return page;
}
const asks = (page) => page.sent.filter((m) => m.type === "recap_get");
const hidden = (page) => page.el("recap-body").classList.contains("hidden");
const viewText = (page) => page.el("recap-view").textContent;

for (const lang of ["zh", "en"]) {
  const T = TEXT[lang];

  test(lang + "：摘要来自 hello，之后的 config 广播会更新，没有场次写「" + T.none + "」", () => {
    const page = start(lang);
    assert.equal(page.el("recap-summary").textContent, T.summary);
    page.push({ type: "config", recap_summary: Object.assign({}, SUMMARY, { started_at: "2026-11-26T09:30:00" }) });
    assert.notEqual(page.el("recap-summary").textContent, T.summary);
    page.push({ type: "config", recap_summary: null });
    assert.equal(page.el("recap-summary").textContent, T.none);
    assert.equal(start(lang, null).el("recap-summary").textContent, T.none);
  });

  test(lang + "：默认收着、不向后端要；点开才发不带 id 的 recap_get，回包画出一整页", () => {
    const page = start(lang);
    assert.equal(hidden(page), true);
    assert.equal(page.el("recap-head").getAttribute("aria-expanded"), "false");
    assert.equal(asks(page).length, 0);
    page.el("recap-head").click();
    assert.equal(hidden(page), false);
    assert.equal(page.el("recap-head").getAttribute("aria-expanded"), "true");
    assert.deepEqual(asks(page), [{ type: "recap_get" }]);
    assert.equal(viewText(page), T.loading);
    page.push({ type: "recap", asked: "latest", list: LIST, recap: RECAP });
    assert.ok(viewText(page).includes("410"));
    assert.equal(page.el("recap-select").children.length, 2);
    assert.equal(page.el("recap-select").classList.contains("hidden"), false);
  });

  test(lang + "：换一场发带 id 的请求；迟到的旧回包不画；收起再展开回到最近一场", () => {
    const page = start(lang);
    page.el("recap-head").click();
    page.push({ type: "recap", asked: "latest", list: LIST, recap: RECAP });
    const before = viewText(page);
    const select = page.el("recap-select");
    select.value = OLDER.id;
    select.fire("change");
    assert.deepEqual(asks(page).pop(), { type: "recap_get", id: OLDER.id });
    page.push({ type: "recap", asked: "latest", list: LIST, recap: RECAP });          // 旧的、迟到的
    assert.equal(viewText(page), before);
    page.push({ type: "recap", asked: OLDER.id, list: LIST, recap: OLDER });
    assert.notEqual(viewText(page), before);
    // 收起：不发请求；再展开：又是不带 id 的请求，之前选的那场的回包现在是旧的
    page.el("recap-head").click();
    assert.equal(hidden(page), true);
    const n = asks(page).length;
    page.el("recap-head").click();
    assert.equal(asks(page).length, n + 1);
    assert.deepEqual(asks(page).pop(), { type: "recap_get" });
    const loading = viewText(page);
    page.push({ type: "recap", asked: OLDER.id, list: LIST, recap: OLDER });
    assert.equal(viewText(page), loading);
    page.push({ type: "recap", asked: "latest", list: LIST, recap: RECAP });
    assert.ok(viewText(page).includes("410"));
  });

  test(lang + "：没有场次或读不出的回包只写一句，不抛", () => {
    const page = start(lang);
    page.el("recap-head").click();
    page.push({ type: "recap", asked: "latest", list: [], recap: null });
    assert.notEqual(viewText(page), "");
    assert.equal(page.el("recap-select").classList.contains("hidden"), true);
    page.push({ type: "recap", asked: "latest", list: LIST, recap: null });
    assert.notEqual(viewText(page), "");
  });

  test(lang + "：连接断着时点开，写一句说断了，没有请求发出去", () => {
    const page = start(lang);
    page.offline();
    page.el("recap-head").click();
    assert.equal(asks(page).length, 0);
    assert.notEqual(viewText(page), T.loading);
    assert.equal(viewText(page), lang === "en" ? "App not connected. Nothing was done." : "程序未连接，操作未执行");
  });
}

test("英文页：这一行写出来的字没有汉字", () => {
  const page = start("en");
  page.el("recap-head").click();
  page.push({ type: "recap", asked: "latest", list: LIST, recap: RECAP });
  assert.deepEqual(leftoverChinese(page).filter((s) => /recap/.test(s)), []);
  page.el("recap-select").value = OLDER.id;
  page.el("recap-select").fire("change");
  page.push({ type: "recap", asked: OLDER.id, list: LIST, recap: OLDER });
  assert.deepEqual(leftoverChinese(page).filter((s) => /recap/.test(s)), []);
});

test("静态页：行名和下拉的读屏名中英都有（假 DOM 不建子树，直接看源码）", () => {
  const html = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
  assert.ok(html.includes('data-en="Session Recap">每场回顾<'));
  assert.ok(html.includes('aria-label="选择场次" data-en-aria-label="Choose a session"'));
  assert.ok(html.includes('id="recap-body" class="set-body hidden"'), "默认收起");
  assert.ok(!/id="recap-body"[^>]*aria-expanded="true"/.test(html));
});
