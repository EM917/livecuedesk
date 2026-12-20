// 首页上几处「点了要滚到那一行」的接线（web/app.js revealPanel 调用处）：
//   · 取景框右上角的自检结论 #selfcheck-verdict：点了展开「启动自检」那一行，并把 #selfcheck 滚到看得见；
//   · 小结卡片上的「打开字幕记录」：展开那一行，把 #transcript-card 滚到看得见；
//   · 小结卡片上的「打开每场回顾」：展开那一行，把 #recap-card 滚到看得见。
// 假页面的元素没有 scrollIntoView，这里给要滚的元素装一个记账的；没滚就是「点了只展开、人还看不见那一行」。
// 页面是 node:vm 里真跑的 web/app.js，中文、英文两种界面各跑一遍。
import { test } from "node:test";
import assert from "node:assert/strict";
import { homePage, SELFCHECK } from "./home-helpers.mjs";
import { runDesktop } from "./desktop-dom.mjs";

function spy(page, id) {
  const calls = [];
  page.el(id).scrollIntoView = (opts) => calls.push(opts);
  return calls;
}

const iso = (sec) => new Date(sec * 1000).toISOString().slice(0, 19);
const NOW = 1759000000;
const ROOM = "https://www.tiktok.com/@luna_demo/live";
const sum = (id, startSec) => ({ id, started_at: iso(startSec), duration_sec: 120, complete: true, heard_pct: 96, breaks: 2 });
const recapOf = (id, startSec) => ({ id, started_at: iso(startSec), ended_at: iso(startSec + 120), duration_sec: 120, complete: true,
  heard: { pct: 96 }, breaks: 2, captions: 40, alerts: 1, comments: 2, flash: { has_rounds: false } });
// 播完一场、小结卡片画出来
function finishedPage(lang) {
  const page = runDesktop(lang);
  page.push({ type: "hello", config: { status: { state: "idle", detail: "" }, room_url: ROOM, recap_summary: sum("session-old", NOW - 7200) } });
  page.push({ type: "status", state: "connecting", detail: "" });
  page.push({ type: "config", room_url: ROOM, session_started_at: null });
  page.push({ type: "session_break", ts: NOW + 1, streamer: "luna_demo" });
  page.push({ type: "status", state: "live", detail: "" });
  page.push({ type: "config", session_started_at: NOW + 6 });
  page.push({ type: "status", state: "idle", detail: "正在停止…" });
  page.push({ type: "status", state: "idle", detail: "" });
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  const recap = recapOf("session-new", NOW + 2);
  page.push({ type: "recap", asked: "session-new", list: [{ id: recap.id, started_at: recap.started_at, duration_sec: 120, complete: true }], recap });
  return page;
}

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";

  test(name("点自检结论：那一行展开，并且 #selfcheck 被滚到看得见；已经展开再点也滚"), () => {
    const page = homePage(lang, { selfcheck: SELFCHECK(0, 1) });
    const calls = spy(page, "selfcheck");
    assert.equal(calls.length, 0, "没点之前不滚");
    page.el("selfcheck-verdict").click();
    assert.equal(page.el("sc-head").getAttribute("aria-expanded"), "true");
    assert.equal(calls.length, 1, "点了要滚到那一行");
    page.el("selfcheck-verdict").click();
    assert.equal(calls.length, 2, "已经展开：再点还是滚过去");
  });

  test(name("小结卡片「打开字幕记录」：展开那一行并滚到 #transcript-card"), () => {
    const page = finishedPage(lang);
    const calls = spy(page, "transcript-card");
    assert.equal(page.el("transcript-body").classList.contains("hidden"), true);
    page.el("sum-open-transcript").click();
    assert.equal(page.el("transcript-body").classList.contains("hidden"), false);
    assert.equal(calls.length, 1, "要滚到那一行");
  });

  test(name("小结卡片「打开每场回顾」：展开那一行并滚到 #recap-card"), () => {
    const page = finishedPage(lang);
    const calls = spy(page, "recap-card");
    assert.equal(page.el("sum-open-recap").disabled, false);
    page.el("sum-open-recap").click();
    assert.equal(page.el("recap-body").classList.contains("hidden"), false);
    assert.equal(calls.length, 1, "要滚到那一行");
  });
}
