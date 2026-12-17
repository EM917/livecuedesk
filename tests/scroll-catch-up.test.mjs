// 往上翻的那一刻不被拽回底部（web/app.js 的 catchUpScrolls）。
//
// 浏览器先改滚动位置，scroll 事件要等下一帧才发。Mac 上桌面窗口用的系统网页引擎（WKWebView）里，真滚轮也有这段空档
// （12-17 实测：合成的系统滚轮事件走引擎真实的滚轮路径，页面里的任务在空档里读到了新位置，空档中位 7ms、最长 34ms；
// Chrome 里真滚轮、键盘没有这段空档，脚本瞬时滚动有）。空档里 2 秒的补滚到点、
// 或者来一句字幕 / 一条弹幕，页面读到的还是旧的「在跟随」，就把用户刚翻上去的拽回底部；随后那个 scroll 事件又读到
// 「在底部」，跟随照旧开着。页面扫描 test_scrolling_back_in_history… 偶发的红（up-before 的 scrollTop 还在底部）就是这样：
// 扫描脚本的「滚到顶」恰好和 2 秒补滚的第一拍撞在一帧里。
//
// 这里把时序摆死：滚轮 → 位置改了 → 空档里发生一件事 → scroll 事件，再看位置和跟随。几何是假的，只有 scrollTop 会被
// 夹在 0 到 scrollHeight - clientHeight 之间（同浏览器）。另外钉住不该变的：别的原因改了位置（没有用户输入）照旧补滚回底；
// 在 120px 容差以内的小翻动照旧算在跟随。
import { test } from "node:test";
import assert from "node:assert/strict";

import { runDesktop } from "./desktop-dom.mjs";

const T = 1759000000;
const ROOM = "https://www.tiktok.com/@luna_demo/live";
const CLIENT = 500, HEIGHT = 4000, BOTTOM = HEIGHT - CLIENT;

const caption = (page, id) =>
  page.push({ type: "caption", id, ts: T + id, original: "hola " + id, translated: "hello " + id, translate_state: "ok" });
const comment = (page, id) =>
  page.push({ type: "comment", id: "c" + id, user: "ana", text: "hola " + id, ts: T + id, state: "same" });
const isShown = (el) => !el.classList.contains("hidden");

// 给列表一个能滚的高度；scrollTop 像浏览器那样夹在范围里
function scrollable(box) {
  let top = 0;
  box.clientHeight = CLIENT;
  box.scrollHeight = HEIGHT;
  Object.defineProperty(box, "scrollTop", {
    get: () => top,
    set: (v) => { top = Math.max(0, Math.min(Number(v) || 0, box.scrollHeight - box.clientHeight)); },
    configurable: true,
  });
}

// 直播中、两栏都贴在底部跟着（贴底那一下的 scroll 事件也到了）
function liveAtBottom(lang) {
  const page = runDesktop(lang);
  page.push({ type: "hello", config: { status: { state: "live", detail: "" }, room_url: ROOM, version: "1.2.3" } });
  for (let id = 1; id <= 5; id++) caption(page, id);
  for (let id = 1; id <= 5; id++) comment(page, id);
  for (const id of ["history", "comment-list"]) {
    const box = page.el(id);
    scrollable(box);
    box.scrollTop = BOTTOM;
    box.fire("scroll");
  }
  page.advance(5000);                 // 上面那些都不是用户输入：离最近一次输入早就过了 700ms
  return page;
}

// 用户的手：先来滚轮（页面记下输入时刻），位置改了，scroll 事件还没来
function userScrollsTo(page, box, top) {
  box.fire("wheel");
  page.advance(5);
  box.scrollTop = top;
}

for (const lang of ["en", "zh"]) {
  // 空档里会把它拽回底部的事：两栏都有 2 秒补滚；字幕区还有新字幕，弹幕列表还有新弹幕
  const tick = (page) => page.tickInterval(2000);
  const historyGaps = { "2 秒补滚到点": tick, "来一句字幕": (page) => caption(page, 6) };
  const commentGaps = { "2 秒补滚到点": tick, "来一条弹幕": (page) => comment(page, 6) };

  for (const [what, inGap] of Object.entries(historyGaps)) {
    test(lang + "：字幕区往上翻到顶，scroll 事件来之前" + what + "，不被拽回底部", () => {
      const page = liveAtBottom(lang);
      const box = page.el("history");
      userScrollsTo(page, box, 0);
      inGap(page);
      assert.equal(box.scrollTop, 0, "空档里" + what + "把字幕区拽回了底部");
      page.advance(10);
      box.fire("scroll");                                      // 下一帧才来的 scroll 事件
      assert.equal(box.scrollTop, 0);
      assert.ok(isShown(page.el("jump-latest")), "翻上去了，「回到最新」应当露出来");
      // 跟随确实停了：之后再来字幕、补滚到点也不拽
      page.advance(1000);
      caption(page, 7);
      page.tickInterval(2000);
      assert.equal(box.scrollTop, 0, "跟随没有停，后来的字幕把字幕区拽回了底部");
    });
  }

  for (const [what, inGap] of Object.entries(commentGaps)) {
    test(lang + "：弹幕列表往上翻到顶，scroll 事件来之前" + what + "，不被拽回底部", () => {
      const page = liveAtBottom(lang);
      const box = page.el("comment-list");
      userScrollsTo(page, box, 0);
      inGap(page);
      assert.equal(box.scrollTop, 0, "空档里" + what + "把弹幕列表拽回了底部");
      page.advance(10);
      box.fire("scroll");
      assert.equal(box.scrollTop, 0);
      assert.ok(isShown(page.el("comment-jump")), "翻上去了，弹幕的「回到最新」应当露出来");
      page.advance(1000);
      comment(page, 7);
      page.tickInterval(2000);
      assert.equal(box.scrollTop, 0, "跟随没有停，后来的弹幕把列表拽回了底部");
    });
  }

  test(lang + "：不是用户滚的（比如重新可见时浏览器把位置清零），补滚照旧把两栏拉回底部", () => {
    const page = liveAtBottom(lang);
    for (const id of ["history", "comment-list"]) page.el(id).scrollTop = 0;   // 没有滚轮、没有按键
    page.tickInterval(2000);                                                       // scroll 事件来之前补滚到点
    assert.equal(page.el("history").scrollTop, BOTTOM);
    assert.equal(page.el("comment-list").scrollTop, BOTTOM);
    for (const id of ["history", "comment-list"]) {                                // 这回 scroll 事件先来：跟随也不能因此关掉
      page.el(id).scrollTop = 0;
      page.el(id).fire("scroll");
    }
    page.tickInterval(2000);
    assert.equal(page.el("history").scrollTop, BOTTOM);
    assert.equal(page.el("comment-list").scrollTop, BOTTOM);
  });

  test(lang + "：没出 120px 容差的小翻动照旧算在跟随，来新句照样贴底", () => {
    const page = liveAtBottom(lang);
    const box = page.el("history");
    userScrollsTo(page, box, BOTTOM - 60);
    caption(page, 6);
    assert.equal(box.scrollTop, BOTTOM);
    page.advance(10);
    box.fire("scroll");
    caption(page, 7);
    assert.equal(box.scrollTop, BOTTOM);
    assert.ok(!isShown(page.el("jump-latest")));
  });

  test(lang + "：翻上去以后自己滚回底部，scroll 事件来之前来一句，照样恢复跟随", () => {
    const page = liveAtBottom(lang);
    const box = page.el("history");
    userScrollsTo(page, box, 0);
    page.advance(10);
    box.fire("scroll");
    page.advance(1000);
    userScrollsTo(page, box, BOTTOM);
    caption(page, 6);
    page.advance(10);
    box.fire("scroll");
    caption(page, 7);
    assert.equal(box.scrollTop, BOTTOM);
    assert.ok(!isShown(page.el("jump-latest")));
  });
}
