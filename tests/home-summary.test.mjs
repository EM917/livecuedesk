// 首页「播完的小结卡片」（web/index.html #last-summary、web/app.js「播完的小结卡片」一节）的整页接线。
// 页面在 node:vm 里真的跑一遍（脚手架见 tests/desktop-dom.mjs）。要证明的两件事：
//   A. 卡片上的五个数和「每场回顾」那一行里同一场的数对得上；
//   B. 卡片上永远不会冒出上上场的（上一场、换主播以前那段、刷新前的、演示的、没播上的）。
// 一场收尾后后端的真实次序（乙 1 笔记）：先 status idle / ended / error，摘要（config.recap_summary）在后台算好才推，
// 出错收尾时摘要可能比回首页还先到；换主播不发 idle，只发 session_break。下面各条按这个次序造消息。
//
//   1. 五个数和同一份回顾在每场回顾那一行里一致（中英；零值、没有闪购记录也对）；
//   2. 上上场：id 和开始时记下的一样的不用；开始时间早于这一场的不用；换主播以前那段的不用（到得早、到得晚都一样），只认换之后的；
//   3. 摘要比回首页先到也接得住，同一条摘要不重复要；
//   4. 不出的：没播上、演示（字幕带 demo:true，含回首页之前就见过的）、刷新后（hello 里已有摘要 / 页面打开时就在播）；
//   5. 收起的：再开一场；30 秒没来（摘要没来、回包没来）、之后来的不要、不报错；回包读不出那一场也只是收起；
//   6. 不轮询：摘要来之前不发 recap_get，之后只发一条、带摘要的 id；整个过程没有 setInterval，时间怎么走都不再发消息；
//   7. 回顾 complete 不是 true：缺的写「—」、不写结束时间（哪怕回包里带着 ended_at）、有那句说明；
//   8. 每场回顾那一行开着、看着另一场时，卡片的请求和回包不搅乱它，它的回包也不搅乱卡片；
//   9. 两个按钮：「打开每场回顾」等的时候不可点，点了展开那一行（已展开不收）并要卡片上这一场；「打开字幕记录」同样不收。
import { test } from "node:test";
import assert from "node:assert/strict";

import { runDesktop, leftoverChinese } from "./desktop-dom.mjs";

const pad = (n) => String(n).padStart(2, "0");
// 秒 → 后端 session_start.started_at 那种本地时间串（不带时区、只到秒）
const iso = (sec) => {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const hhmm = (sec) => iso(sec).slice(11, 16);
const NOW = 1759000000;                                  // 假页面 Date.now() 的起点（秒）
const ROOM = "https://www.tiktok.com/@luna_demo/live";
const ROOM2 = "https://www.tiktok.com/@moda_demo/live";
const sum = (id, startSec, extra = {}) =>
  Object.assign({ id, started_at: iso(startSec), duration_sec: 120, complete: true, heard_pct: 96, breaks: 2 }, extra);
const OLD = sum("session-old", NOW - 7200, { duration_sec: 3600, heard_pct: 90, breaks: 0 });
// 一份完整的回顾（recap_of 的样子）；各个数故意取不一样的值，对串了字段就看得出来
const recapOf = (id, startSec, extra = {}) => Object.assign({
  id, started_at: iso(startSec), ended_at: iso(startSec + 4320), duration_sec: 4320, complete: true,
  heard: { pct: 96 }, breaks: 7, captions: 410, alerts: 5, comments: 12,
  flash: { has_rounds: true, rounds: 2, sold: 4, renewals: 9, products: [] },
}, extra);
const listOf = (recap) => [{ id: recap.id, started_at: recap.started_at, duration_sec: recap.duration_sec, complete: recap.complete }];

function boot(lang = "zh", summary = OLD) {
  const page = runDesktop(lang);
  page.push({ type: "hello", config: { status: { state: "idle", detail: "" }, room_url: ROOM, recap_summary: summary } });
  return page;
}
const asks = (page) => page.sent.filter((m) => m.type === "recap_get");
const card = (page) => !page.el("last-summary").classList.contains("hidden");
const waiting = (page) => card(page) && !page.el("sum-wait").classList.contains("hidden");
const figures = (page) => card(page) && !waiting(page);
// 整格藏着的（没有闪购记录的「闪购续开」）是 null
const figs = (page) => ["length", "heard", "breaks", "alerts", "renewals"].map((k) =>
  page.el("sum-fig-" + k).classList.contains("hidden") ? null : page.el("sum-" + k).textContent);
function goLive(page, ts = NOW + 1, streamer = "luna_demo") {
  page.push({ type: "status", state: "connecting", detail: "" });
  page.push({ type: "config", room_url: ROOM, session_started_at: null });
  page.push({ type: "session_break", ts, streamer });
  page.push({ type: "status", state: "live", detail: "" });
  page.push({ type: "config", session_started_at: ts + 5 });
}
// 点停止：先 status idle「正在停止…」（页面这一下回首页），收尾完了再 status idle 空串
function stop(page) {
  page.push({ type: "status", state: "idle", detail: "正在停止…" });
  page.push({ type: "status", state: "idle", detail: "" });
}
// 这一场收尾、摘要推来、卡片要的回顾回来，一路到画出五个数
function finish(page, id = "session-new", startSec = NOW + 2, extra = {}) {
  stop(page);
  page.push({ type: "config", recap_summary: sum(id, startSec) });
  const recap = recapOf(id, startSec, extra);
  page.push({ type: "recap", asked: id, list: listOf(recap), recap });
  return recap;
}
// 每场回顾那一行里的各行：{ 行名: 值 }
function rowValues(page) {
  const view = page.el("recap-view");
  const ks = view.querySelectorAll(".recap-k"), vs = view.querySelectorAll(".recap-v");
  return Object.fromEntries(ks.map((k, i) => [k.textContent, vs[i].textContent]));
}
const digits = (s) => (/\d+/.exec(s) || [null])[0];

// ---------------------------------------------------------------- 1. 五个数和每场回顾一致

const ROW_NAMES = {
  zh: { length: "时长", heard: "声音听到", breaks: "断了几次", alerts: "违禁词报警", flash: "闪购" },
  en: { length: "Length", heard: "Heard", breaks: "Interruptions", alerts: "Banned-term alerts", flash: "Flash Sale" },
};
const CASES = [
  ["平常的一场", {}, ["1 小时 12 分", "96%", "7", "5", "9"]],
  ["零次、零个也照写", { breaks: 0, alerts: 0, flash: { has_rounds: true, rounds: 1, sold: 1, renewals: 0, products: [] } },
    ["1 小时 12 分", "96%", "0", "0", "0"]],
  ["不满一小时、没有闪购记录", { duration_sec: 1800, heard: { pct: 100 }, flash: { has_rounds: false } },
    ["30 分", "100%", "7", "5", null]],
  ["没有闪购记录、flash 里却带着续开 0（不是「0」，整格不出）", { flash: { has_rounds: false, renewals: 0 } },
    ["1 小时 12 分", "96%", "7", "5", null]],
];
for (const lang of ["zh", "en"]) {
  for (const [name, extra, zhFigs] of CASES) {
    test(lang + "：" + name + "——卡片的五个数和同一份回顾在「每场回顾」里的一致", () => {
      const page = boot(lang);
      goLive(page);
      const recap = finish(page, "session-new", NOW + 2, extra);
      assert.ok(figures(page));
      const card5 = figs(page);
      if (lang === "zh") assert.deepEqual(card5, zhFigs);       // 写法也钉住（中文）
      // 同一份回顾喂给那一行：点「打开每场回顾」，回包也是这一份
      page.el("sum-open-recap").click();
      assert.deepEqual(asks(page).pop(), { type: "recap_get", id: "session-new" });
      page.push({ type: "recap", asked: "session-new", list: listOf(recap), recap });
      const row = rowValues(page), N = ROW_NAMES[lang];
      assert.equal(card5[0], row[N.length], "时长");
      assert.equal(row[N.heard], (lang === "zh" ? "约 " : "About ") + card5[1], "声音接收（那一页带「约」，卡片只写数）");
      assert.equal(card5[2], digits(row[N.breaks]), "中断（那一页带单位，卡片只写数）");
      assert.equal(card5[3], row[N.alerts], "违禁词报警");
      if (card5[4] === null) assert.equal(row[N.flash], undefined, "没有闪购记录：那一页没有这一行，卡片没有这一格");
      else assert.ok(row[N.flash].match(/\d+/g).includes(card5[4]), "闪购续开：那一页「续开 N 次」的 N");
      // 画着的数不被之后别的回包改
      page.push({ type: "recap", asked: "session-new", list: listOf(recap), recap: recapOf("session-new", NOW + 2, { breaks: 99 }) });
      assert.deepEqual(figs(page), card5);
    });
  }
}

// ---------------------------------------------------------------- 2. 上上场

test("上上场：摘要的 id 和这一场开始时手上那条一样，哪怕它的开始时间看起来是这一场之后，也不用", () => {
  const page = boot();
  goLive(page);
  stop(page);
  page.push({ type: "config", recap_summary: sum("session-old", NOW + 50) });
  assert.ok(waiting(page));
  assert.equal(asks(page).length, 0);
});

test("上上场：开始时间早于这一场的摘要不用（上一场停了马上又开、它的摘要这一场开始以后才到）", () => {
  const page = boot();
  goLive(page, NOW + 100);
  page.push({ type: "config", recap_summary: sum("session-prev", NOW + 10) });      // 开始前 90 秒开播的上一场，晚到
  stop(page);
  assert.ok(waiting(page));
  assert.equal(asks(page).length, 0);
  // 回首页以后才到的上一场也不要；这一场自己的才要
  page.push({ type: "config", recap_summary: sum("session-prev", NOW + 10) });
  page.push({ type: "config", recap_summary: sum("session-prev2", NOW + 20) });
  assert.equal(asks(page).length, 0);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 101) });
  assert.deepEqual(asks(page), [{ type: "recap_get", id: "session-new" }]);
});

test("换主播：换之前那段的摘要不用（换完才到、换之前就到都一样），只认换之后的；账号写换之后的", () => {
  const page = boot();
  goLive(page, NOW + 100);
  page.push({ type: "config", recap_summary: sum("session-a0", NOW + 101) });       // 换之前就到了（先存着的候选）
  page.push({ type: "status", state: "connecting", detail: "正在切换至 @moda_demo…" });
  page.push({ type: "config", room_url: ROOM2, session_started_at: null });
  page.push({ type: "session_break", ts: NOW + 400, streamer: "moda_demo" });
  page.push({ type: "config", recap_summary: sum("session-a", NOW + 102) });         // 换完才到
  page.push({ type: "status", state: "live", detail: "" });
  stop(page);
  assert.ok(waiting(page));
  assert.equal(asks(page).length, 0, "换之前那段的摘要（候选的、晚到的）都不要");
  assert.equal(page.el("sum-handle").textContent, "@moda_demo");
  page.push({ type: "config", recap_summary: sum("session-b", NOW + 401) });
  assert.deepEqual(asks(page), [{ type: "recap_get", id: "session-b" }]);
  const recap = recapOf("session-b", NOW + 401);
  page.push({ type: "recap", asked: "session-b", list: listOf(recap), recap });
  assert.ok(figures(page));
});

test("开播前手上那条：重连后 hello 又带来它，哪怕它的开始时间看起来更晚（系统时间往回调过）也不用", () => {
  const X = sum("session-x", NOW + 3600);
  const page = boot("zh", X);
  goLive(page);
  stop(page);
  assert.ok(waiting(page));
  page.closeSocket();
  page.push({ type: "hello", config: { status: { state: "idle", detail: "" }, room_url: ROOM, recap_summary: X } });
  assert.equal(asks(page).length, 0);
});

test("换主播以前那段的摘要：重连后 hello 又带来它，哪怕它的开始时间看起来更晚（系统时间往回调过）也不用", () => {
  const page = boot();
  goLive(page, NOW + 100);
  page.push({ type: "config", recap_summary: sum("session-a", NOW + 101) });         // 换之前那段，换之前到的
  page.push({ type: "status", state: "connecting", detail: "正在切换至 @moda_demo…" });
  page.push({ type: "config", room_url: ROOM2, session_started_at: null });
  page.push({ type: "session_break", ts: NOW + 400, streamer: "moda_demo" });
  page.push({ type: "status", state: "live", detail: "" });
  stop(page);
  assert.ok(waiting(page));
  page.closeSocket();
  page.push({ type: "hello", config: { status: { state: "idle", detail: "" }, room_url: ROOM2, recap_summary: sum("session-a", NOW + 3600) } });
  assert.equal(asks(page).length, 0);
});

test("摘要到了、回包没回来时，别的摘要（上一场的）再来也不改要的那一场", () => {
  const page = boot();
  goLive(page);
  stop(page);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  page.push({ type: "config", recap_summary: sum("session-old", NOW + 3) });
  page.push({ type: "config", recap_summary: sum("session-prev", NOW - 600) });
  assert.deepEqual(asks(page), [{ type: "recap_get", id: "session-new" }]);
  const recap = recapOf("session-new", NOW + 2);
  page.push({ type: "recap", asked: "session-new", list: listOf(recap), recap });
  assert.deepEqual(figs(page), ["1 小时 12 分", "96%", "7", "5", "9"]);
});

test("要过、回包没回来就断线：重连后 hello 带回同一条摘要，再要一次（同一个 id），回包来了画出五个数", () => {
  const page = boot();
  goLive(page);
  stop(page);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.deepEqual(asks(page), [{ type: "recap_get", id: "session-new" }]);
  page.closeSocket();                                    // 回包丢在路上
  page.push({ type: "hello", config: { status: { state: "idle", detail: "" }, room_url: ROOM, recap_summary: sum("session-new", NOW + 2) } });
  assert.deepEqual(asks(page), [{ type: "recap_get", id: "session-new" }, { type: "recap_get", id: "session-new" }], "重连后又要了一次");
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.equal(asks(page).length, 2, "同一条在线广播再来不重复要");
  const recap = recapOf("session-new", NOW + 2);
  page.push({ type: "recap", asked: "session-new", list: listOf(recap), recap });
  assert.ok(figures(page));
  assert.deepEqual(figs(page), ["1 小时 12 分", "96%", "7", "5", "9"]);
});

test("直播中断线、断线期间这一场结束：重连的 hello 直接带着收尾状态和摘要，也出卡片并要回顾（靠记下的「播上过」）", () => {
  const page = boot();
  goLive(page);
  page.closeSocket();                                    // 播着时和本地服务断开
  page.push({ type: "hello", config: { status: { state: "ended", detail: "" }, room_url: ROOM, session_started_at: null,
    recap_summary: sum("session-new", NOW + 2) } });
  assert.ok(card(page), "播上过：出卡片");
  assert.deepEqual(asks(page), [{ type: "recap_get", id: "session-new" }]);
  const recap = recapOf("session-new", NOW + 2);
  page.push({ type: "recap", asked: "session-new", list: listOf(recap), recap });
  assert.ok(figures(page));
  assert.deepEqual(figs(page), ["1 小时 12 分", "96%", "7", "5", "9"]);
});

// ---------------------------------------------------------------- 3. 摘要比回首页先到

test("摘要比回首页先到（出错收尾）：存着，回首页的那一下就要，只要一次", () => {
  const page = boot();
  goLive(page);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.equal(asks(page).length, 0, "还没回首页：不要");
  assert.equal(card(page), false);
  page.push({ type: "status", state: "error", detail: "监听：已停止 · 内部错误\nx" });
  assert.deepEqual(asks(page), [{ type: "recap_get", id: "session-new" }]);
  assert.ok(waiting(page));
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });          // 同一条又广播一遍
  assert.equal(asks(page).length, 1);
  const recap = recapOf("session-new", NOW + 2);
  page.push({ type: "recap", asked: "session-new", list: listOf(recap), recap });
  assert.ok(figures(page));
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });          // 画完以后再来也不重要
  assert.equal(asks(page).length, 1);
});

test("下播（status ended）也一样：回首页出等的样子，摘要来了才要", () => {
  const page = boot();
  goLive(page);
  page.push({ type: "status", state: "ended", detail: "" });
  assert.ok(waiting(page));
  assert.equal(asks(page).length, 0);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.deepEqual(asks(page), [{ type: "recap_get", id: "session-new" }]);
});

// ---------------------------------------------------------------- 4. 不出的

test("不出：一开始就没连上（没到过直播中）", () => {
  const page = boot();
  page.push({ type: "status", state: "connecting", detail: "" });
  page.push({ type: "session_break", ts: NOW + 1, streamer: "luna_demo" });
  page.push({ type: "status", state: "error", detail: "解析失败" });
  assert.equal(card(page), false);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.equal(card(page), false);
  assert.equal(asks(page).length, 0);
});

test("不出：演示模式（这一场的字幕带 demo:true）", () => {
  const page = boot();
  goLive(page);
  page.push({ type: "caption", id: 1, ts: NOW + 3, original: "hola", translated: null, demo: true });
  stop(page);
  assert.equal(card(page), false);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.equal(card(page), false);
  assert.equal(asks(page).length, 0);
});

test("不出：这条连接上先见过演示字幕、再手点一个真地址的那一场（后端演示模式不推摘要，不能白等）", () => {
  const page = boot();
  page.push({ type: "caption", id: 1, ts: NOW, original: "hola", translated: null, demo: true });
  goLive(page);
  stop(page);
  assert.equal(card(page), false);
});

test("不出：刷新页面后（页面打开时已经停了，hello 里就带着摘要）", () => {
  const page = runDesktop("zh");
  page.push({ type: "hello", config: { status: { state: "idle", detail: "" }, room_url: ROOM, recap_summary: sum("session-new", NOW - 50) } });
  assert.equal(card(page), false);
  assert.equal(asks(page).length, 0);
  page.push({ type: "config", recap_summary: sum("session-newer", NOW + 5) });
  assert.equal(card(page), false);
  assert.equal(asks(page).length, 0);
});

test("不出：刷新页面后（页面打开时这一场还在播，之后才停）", () => {
  const page = runDesktop("zh");
  page.push({ type: "hello", config: { status: { state: "live", detail: "" }, room_url: ROOM, recap_summary: OLD, session_started_at: NOW - 60 } });
  stop(page);
  page.push({ type: "config", recap_summary: sum("session-new", NOW - 59) });
  assert.equal(card(page), false);
  assert.equal(asks(page).length, 0);
});

test("不出：刷新页面后（页面打开时正在连接中）", () => {
  const page = runDesktop("zh");
  page.push({ type: "hello", config: { status: { state: "connecting", detail: "" }, room_url: ROOM, recap_summary: OLD } });
  page.push({ type: "status", state: "live", detail: "" });
  stop(page);
  assert.equal(card(page), false);
  assert.equal(asks(page).length, 0);
});

// ---------------------------------------------------------------- 5. 收起的

test("收起：再开一场，卡片立刻收起；这一场没播上就不再冒出上一场的", () => {
  const page = boot();
  goLive(page);
  finish(page);
  assert.ok(figures(page));
  page.push({ type: "status", state: "connecting", detail: "" });
  assert.equal(card(page), false);
  page.push({ type: "status", state: "error", detail: "x" });
  assert.equal(card(page), false);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.equal(card(page), false);
  assert.equal(asks(page).length, 1, "只有上一场那一条");
});

test("收起：再开一场，等着的样子也收起；这一场自己的摘要照样接得住", () => {
  const page = boot();
  goLive(page);
  stop(page);
  assert.ok(waiting(page));
  goLive(page, NOW + 500);
  assert.equal(card(page), false);
  stop(page);
  assert.ok(waiting(page));
  page.push({ type: "config", recap_summary: sum("session-two", NOW + 501) });
  assert.deepEqual(asks(page), [{ type: "recap_get", id: "session-two" }]);
});

test("30 秒摘要没来：收起，不报错，之后来的不要", () => {
  const page = boot();
  goLive(page);
  stop(page);
  assert.ok(waiting(page));
  page.fire(29000);                                      // 没到点：还在等
  assert.ok(waiting(page));
  page.fire(30000);
  assert.equal(card(page), false);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.equal(asks(page).length, 0, "收起以后来的不要");
  assert.equal(card(page), false);
});

test("30 秒回包没来：收起，不报错，迟到的回包不再画", () => {
  const page = boot();
  goLive(page);
  stop(page);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.ok(waiting(page));
  page.fire(30000);
  assert.equal(card(page), false);
  const recap = recapOf("session-new", NOW + 2);
  page.push({ type: "recap", asked: "session-new", list: listOf(recap), recap });
  assert.equal(card(page), false);
});

test("画完以后 30 秒的钟不再收卡片", () => {
  const page = boot();
  goLive(page);
  finish(page);
  page.fire(30000);
  assert.ok(figures(page));
});

test("回包里不是要的那一场（或读不出）：收起，不报错", () => {
  let page = boot();
  goLive(page);
  stop(page);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  page.push({ type: "recap", asked: "session-new", list: [], recap: recapOf("session-other", NOW + 2) });
  assert.equal(card(page), false);

  page = boot();
  goLive(page);
  stop(page);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  page.push({ type: "recap", asked: "session-new", list: [], recap: null });
  assert.equal(card(page), false);
});

// ---------------------------------------------------------------- 6. 不轮询

test("不轮询：摘要来之前不发 recap_get；摘要来了发一条，带的是那条摘要的 id", () => {
  const page = boot();
  goLive(page);
  assert.equal(asks(page).length, 0, "直播中");
  page.push({ type: "status", state: "idle", detail: "正在停止…" });
  assert.equal(asks(page).length, 0, "刚回首页");
  page.push({ type: "status", state: "idle", detail: "" });
  assert.equal(asks(page).length, 0, "收尾完了、摘要还没来");
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.deepEqual(asks(page), [{ type: "recap_get", id: "session-new" }]);
  assert.equal(asks(page)[0].id, "session-new", "带 id，不是「最近一场」");
});

test("不轮询：整个过程没有 setInterval、没有定时发的消息，时间怎么走都不再发", () => {
  const page = boot();
  // 在页面上下文里盯着以后排下的 setInterval（页面按名字取全局的）
  const intervals = [];
  const realInterval = page.sandbox.setInterval;
  page.sandbox.setInterval = (fn, ms) => { intervals.push({ fn, ms }); return realInterval(fn, ms); };
  // 再盯着以后排下的 setTimeout（一串隔几秒再要一次的写法也是轮询）：记下来，quiet() 里连着触发几轮
  const timeouts = [];
  const realTimeout = page.sandbox.setTimeout, realClear = page.sandbox.clearTimeout;
  page.sandbox.setTimeout = (fn, ms) => {
    const rec = { fn, ms, done: false };
    rec.id = realTimeout(() => { if (!rec.done) { rec.done = true; fn(); } }, ms);
    timeouts.push(rec);
    return rec.id;
  };
  page.sandbox.clearTimeout = (id) => { for (const t of timeouts) if (t.id === id) t.done = true; return realClear(id); };
  const quiet = (label) => {
    const n = page.sent.length;
    page.advance(10 * 60 * 1000);
    for (const t of intervals) t.fn();
    for (const ms of new Set(intervals.map((t) => t.ms).concat([250, 500, 1000, 2000, 3000, 5000, 10000, 15000, 20000, 60000]))) page.tickInterval(ms);
    // 所有还没触发的 setTimeout 连着触发 6 轮（回调里再排的下一轮接着触发），不论多长（隔 30 秒以上再要一次也是轮询）；
    // 只放过「30 秒没来就收起」那一个（认回调里的 summaryCollapse()），它归别的测试管
    for (let round = 0; round < 6; round++) {
      for (const t of timeouts.slice()) if (!t.done && !String(t.fn).includes("summaryCollapse()")) { t.done = true; t.fn(); }
    }
    assert.equal(page.sent.length, n, label + "：时间走了、定时器都响了，不该有新消息");
  };
  goLive(page);
  quiet("直播中");
  stop(page);
  quiet("等摘要");
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  quiet("等回包");
  const recap = recapOf("session-new", NOW + 2);
  page.push({ type: "recap", asked: "session-new", list: listOf(recap), recap });
  quiet("画完以后");
  assert.deepEqual(intervals.map((t) => t.ms), [], "小结卡片这一路没排过 setInterval");
  assert.equal(asks(page).length, 1, "整个过程 recap_get 只发了一条");
});

test("不轮询（读源码）：小结卡片那一节里，recap_get 只在 askSummaryRecap 一处发出", async () => {
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../web/app.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");   // Windows 检出是 CRLF
  const a = app.indexOf("// ---- 播完的小结卡片（");
  const b = app.indexOf("// ---- 界面语言（spec");
  assert.ok(a > 0 && b > a, "找不到小结卡片那一节的头尾");
  const code = app.slice(a, b).split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  assert.equal((code.match(/recap_get/g) || []).length, 1, "recap_get 只该出现一次");
  const fnStart = code.indexOf("function askSummaryRecap(");
  assert.ok(fnStart >= 0);
  const fnEnd = code.indexOf("\n  }\n", fnStart);
  assert.ok(fnEnd > fnStart, "找不到 askSummaryRecap 的结尾");
  assert.ok(code.slice(fnStart, fnEnd).includes("recap_get"), "那一处该在 askSummaryRecap 里");
  // 光认「回调里有 summaryCollapse()」放不过轮询：这一节的定时器就一个（30 秒没回包就收起），不许再多一个 setTimeout、不许有 setInterval
  assert.equal((code.match(/setTimeout\(/g) || []).length, 1, "小结卡片这一节 setTimeout( 只该出现一次（收起的那个）");
  assert.equal((code.match(/setInterval\(/g) || []).length, 0, "小结卡片这一节不该有 setInterval(");
});

// ---------------------------------------------------------------- 7. 回顾 complete 不是 true

const NOTE = {
  zh: "这场记录不全，数字只算到最后一次保存。",
  en: "This session’s record is incomplete, so the numbers only go up to the last save.",
};
for (const lang of ["zh", "en"]) {
  test(lang + "：回顾没有收尾记录：缺的写「—」，不写结束时间（回包里带着 ended_at 也不写），有那句说明", () => {
    const page = boot(lang);
    goLive(page);
    stop(page);
    page.push({ type: "config", recap_summary: sum("session-new", NOW + 2, { complete: false }) });
    page.push({ type: "recap", asked: "session-new", list: [], recap: recapOf("session-new", NOW + 2, {
      complete: false, duration_sec: null, flash: { has_rounds: false } }) });
    assert.deepEqual(figs(page), ["—", "96%", "7", "5", null]);
    assert.ok(page.el("sum-fig-length").classList.contains("missing"));
    assert.ok(page.el("sum-fig-renewals").classList.contains("missing"));
    assert.equal(page.el("sum-fig-breaks").classList.contains("missing"), false);
    assert.equal(page.el("sum-when").textContent, hhmm(NOW + 2), "只有开始时间，没有「 – 结束」");
    assert.equal(page.el("sum-note").classList.contains("hidden"), false);
    assert.equal(page.el("sum-note").textContent, NOTE[lang]);
    if (lang === "en") assert.deepEqual(leftoverChinese(page).filter((s) => /sum-|last-summary/.test(s)), []);
  });
}

test("回顾是完整的：写开始 – 结束，说明那一句藏着；缺项各自写「—」", () => {
  const page = boot();
  goLive(page);
  finish(page, "session-new", NOW + 2, { heard: {}, breaks: null, alerts: null });
  assert.equal(page.el("sum-when").textContent, hhmm(NOW + 2) + " – " + hhmm(NOW + 4322));
  assert.equal(page.el("sum-note").classList.contains("hidden"), true);
  assert.deepEqual(figs(page), ["1 小时 12 分", "—", "—", "—", "9"]);
  assert.ok(page.el("sum-fig-heard").classList.contains("missing"));
});

// ---------------------------------------------------------------- 8. 每场回顾那一行各认各的

test("每场回顾那一行开着、看着另一场：卡片的请求和回包不搅乱它", () => {
  const page = boot();
  const OTHER = recapOf("session-other", NOW - 5000, { breaks: 3, alerts: 1 });
  const LIST2 = [{ id: "session-other", started_at: OTHER.started_at, duration_sec: 4320, complete: true },
                 { id: "session-old", started_at: OLD.started_at, duration_sec: 3600, complete: true }];
  page.el("recap-head").click();
  page.push({ type: "recap", asked: "latest", list: LIST2, recap: OTHER });
  const sel = page.el("recap-select");
  sel.value = "session-old";
  sel.fire("change");                                                  // 那一行去看 session-old，回包还没到
  const loading = page.el("recap-view").textContent;
  goLive(page);
  stop(page);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.deepEqual(asks(page).pop(), { type: "recap_get", id: "session-new" });
  const mine = recapOf("session-new", NOW + 2);
  page.push({ type: "recap", asked: "session-new", list: listOf(mine), recap: mine });
  assert.ok(figures(page), "卡片画出来了");
  assert.equal(page.el("recap-view").textContent, loading, "那一行还在等它自己的回包，没被卡片的回包画掉");
  page.push({ type: "recap", asked: "session-old", list: LIST2, recap: recapOf("session-old", NOW - 7200, { breaks: 4 }) });
  const rowNow = page.el("recap-view").textContent;
  assert.notEqual(rowNow, loading);
  assert.deepEqual(figs(page), ["1 小时 12 分", "96%", "7", "5", "9"], "那一行的回包没改卡片");
  assert.equal(rowValues(page)["断了几次"], "4 次");
  assert.equal(asks(page).filter((m) => m.id === "session-new").length, 1);
});

test("卡片在等的时候，那一行的回包（最近一场 / 它选的那一场）改不了卡片", () => {
  const page = boot();
  page.el("recap-head").click();
  goLive(page);
  stop(page);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.ok(waiting(page));
  const other = recapOf("session-other", NOW - 5000);
  page.push({ type: "recap", asked: "latest", list: listOf(other), recap: other });
  assert.ok(waiting(page), "asked 是 latest：不是卡片要的");
  const same = recapOf("session-new", NOW + 2, { breaks: 1 });
  page.push({ type: "recap", asked: "latest", list: listOf(same), recap: same });
  assert.ok(waiting(page), "哪怕回的恰好是同一场，asked 不对也不用");
  page.push({ type: "recap", asked: "session-other", list: listOf(other), recap: other });
  assert.ok(waiting(page));
  assert.ok(page.el("recap-view").textContent.includes("410"), "那一行自己的回包照常画");
  page.push({ type: "recap", asked: "session-new", list: listOf(same), recap: same });
  assert.ok(figures(page));
  assert.equal(page.el("sum-breaks").textContent, "1");
});

// ---------------------------------------------------------------- 9. 两个按钮

test("「打开每场回顾」等的时候不可点；画出来以后点了展开那一行并要这一场；已展开不收", () => {
  const page = boot();
  goLive(page);
  stop(page);
  assert.equal(page.el("sum-open-recap").disabled, true);
  page.el("sum-open-recap").click();
  assert.equal(page.el("recap-body").classList.contains("hidden"), true);
  assert.equal(asks(page).length, 0);
  page.push({ type: "config", recap_summary: sum("session-new", NOW + 2) });
  assert.equal(page.el("sum-open-recap").disabled, true, "摘要到了、回包还没到：还不可点");
  const recap = recapOf("session-new", NOW + 2);
  page.push({ type: "recap", asked: "session-new", list: listOf(recap), recap });
  assert.equal(page.el("sum-open-recap").disabled, false);
  assert.equal(page.el("recap-body").classList.contains("hidden"), true, "自己不替他展开");
  page.el("sum-open-recap").click();
  assert.equal(page.el("recap-body").classList.contains("hidden"), false);
  assert.equal(page.el("recap-head").getAttribute("aria-expanded"), "true");
  assert.deepEqual(asks(page).pop(), { type: "recap_get", id: "session-new" });
  page.el("sum-open-recap").click();                                    // 已展开：不收
  assert.equal(page.el("recap-body").classList.contains("hidden"), false);
  assert.equal(page.el("recap-head").getAttribute("aria-expanded"), "true");
});

test("连着两场：第二场回首页等的时候，「打开每场回顾」又变回不可点", () => {
  const page = boot();
  goLive(page);
  finish(page);
  assert.equal(page.el("sum-open-recap").disabled, false);
  goLive(page, NOW + 500);
  stop(page);
  assert.ok(waiting(page));
  assert.equal(page.el("sum-open-recap").disabled, true);
  const n = asks(page).length;
  page.el("sum-open-recap").click();
  assert.equal(asks(page).length, n);
  page.push({ type: "config", recap_summary: sum("session-two", NOW + 501) });
  const recap = recapOf("session-two", NOW + 501, { breaks: 3 });
  page.push({ type: "recap", asked: "session-two", list: listOf(recap), recap });
  assert.equal(page.el("sum-open-recap").disabled, false);
  assert.equal(page.el("sum-breaks").textContent, "3", "第二场的数，不是第一场的");
});

test("「打开字幕记录」展开那一行，已展开不收；断线时两个按钮照样能点", () => {
  const page = boot();
  goLive(page);
  finish(page);
  assert.equal(page.el("transcript-body").classList.contains("hidden"), true);
  page.el("sum-open-transcript").click();
  assert.equal(page.el("transcript-body").classList.contains("hidden"), false);
  page.el("sum-open-transcript").click();
  assert.equal(page.el("transcript-body").classList.contains("hidden"), false);
  page.offline();
  page.push({ type: "status", state: "offline", detail: "" });
  assert.ok(figures(page), "断线：卡片还在");
  page.el("sum-open-recap").click();
  assert.equal(page.el("recap-body").classList.contains("hidden"), false);
  assert.ok(page.el("recap-view").textContent.length > 10, "那一行写断了");
});
