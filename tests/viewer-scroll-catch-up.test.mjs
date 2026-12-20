// 手机同看页往上翻的那一刻不被拽回底部（web/viewer.js 的 catchUpScrolls；桌面页 12-17 修的同一件事，
// 见 tests/scroll-catch-up.test.mjs）。
//
// 浏览器先改滚动位置，scroll 事件要等下一帧才发（手机上的 Safari 和 Mac 上桌面窗口是同一个网页引擎，桌面那边实测真滚轮
// 有这段空档）。空档里 2 秒的补滚到点、或者来一句字幕 / 一条弹幕，页面读到的还是旧的「在跟随」，就把用户刚翻上去的拽回底部；
// 随后那个 scroll 事件又读到「在底部」，跟随照旧开着。
//
// 这里把时序摆死：用户输入（滚轮）→ 位置改了 → 空档里发生一件事 → scroll 事件，再看位置和跟随。几何是假的，只有 scrollTop
// 会被夹在 0 到 scrollHeight - clientHeight 之间（同浏览器）。字幕区滚的是 #caption-section，弹幕滚的是 #comment-list。
// 另外钉住不该变的：别的原因改了位置（没有用户输入）照旧补滚回底；在容差以内的小翻动照旧算在跟随（字幕区 120px，弹幕 48px）。
//
// 改之前的 viewer.js 上这几条空档的用例是红的：VIEWER_JS=<改之前那份> 跑这个文件（见 tests/viewer-dom.mjs）。
import { test } from "node:test";
import assert from "node:assert/strict";

import { runViewer, hello, isShown } from "./viewer-dom.mjs";

const T = 1765972800;
const CLIENT = 500, HEIGHT = 4000, BOTTOM = HEIGHT - CLIENT;

const caption = (page, id) =>
  page.push({ type: "caption", id, ts: T + id, original: "hola " + id, translated: "hello " + id, translate_state: "ok" });
const comment = (page, id) =>
  page.push({ type: "comment", id: "c" + id, user: "ana_demo", text: "hola " + id, ts: T + id, state: "same" });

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

// 直播中、字幕区和展开的弹幕列表都贴在底部跟着（贴底那一下的 scroll 事件也到了）
function liveAtBottom(lang) {
  const page = hello(runViewer({ lang }));
  page.push({ type: "status", state: "live", ts: T });
  page.push({ type: "comment_source", backend: "live" });
  page.click(page.el("comment-toggle"));             // 展开弹幕
  for (let id = 1; id <= 5; id++) caption(page, id);
  for (let id = 1; id <= 5; id++) comment(page, id);
  for (const id of ["caption-section", "comment-list"]) {
    const box = page.el(id);
    scrollable(box);
    box.scrollTop = BOTTOM;
    page.fire(box, "scroll");
  }
  page.advance(5000);                 // 上面那些都不是用户输入：离最近一次输入早就过了 700ms
  return page;
}

// 用户的手：先来滚轮（页面记下输入时刻），位置改了，scroll 事件还没来
function userScrollsTo(page, box, top) {
  page.fire(box, "wheel");
  page.advance(5);
  box.scrollTop = top;
}

for (const lang of ["en", "zh"]) {
  // 空档里会把它拽回底部的事：两边都有 2 秒补滚；字幕区还有新字幕，弹幕列表还有新弹幕
  const tick = (page) => page.tickInterval(2000);
  const captionGaps = { "2 秒补滚到点": tick, "来一句字幕": (page) => caption(page, 6) };
  const commentGaps = { "2 秒补滚到点": tick, "来一条弹幕": (page) => comment(page, 6) };

  for (const [what, inGap] of Object.entries(captionGaps)) {
    test(lang + "：字幕区往上翻到顶，scroll 事件来之前" + what + "，不被拽回底部", () => {
      const page = liveAtBottom(lang);
      const box = page.el("caption-section");
      userScrollsTo(page, box, 0);
      inGap(page);
      assert.equal(box.scrollTop, 0, "空档里" + what + "把字幕区拽回了底部");
      page.advance(10);
      page.fire(box, "scroll");                               // 下一帧才来的 scroll 事件
      assert.equal(box.scrollTop, 0);
      assert.ok(isShown(page.el("jump-latest")), "翻上去了，「最新」应当露出来");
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
      page.fire(box, "scroll");
      assert.equal(box.scrollTop, 0);
      page.advance(1000);
      comment(page, 7);
      page.tickInterval(2000);
      assert.equal(box.scrollTop, 0, "跟随没有停，后来的弹幕把列表拽回了底部");
    });
  }

  test(lang + "：不是用户滚的（比如回到前台时浏览器把位置清零），补滚照旧把两边拉回底部", () => {
    const page = liveAtBottom(lang);
    for (const id of ["caption-section", "comment-list"]) page.el(id).scrollTop = 0;   // 没有滚轮、没有触摸
    page.tickInterval(2000);                                                           // scroll 事件来之前补滚到点
    assert.equal(page.el("caption-section").scrollTop, BOTTOM);
    assert.equal(page.el("comment-list").scrollTop, BOTTOM);
    for (const id of ["caption-section", "comment-list"]) {                            // 这回 scroll 事件先来：跟随也不能因此关掉
      page.el(id).scrollTop = 0;
      page.fire(page.el(id), "scroll");
    }
    page.tickInterval(2000);
    assert.equal(page.el("caption-section").scrollTop, BOTTOM);
    assert.equal(page.el("comment-list").scrollTop, BOTTOM);
  });

  test(lang + "：没出容差的小翻动照旧算在跟随，来新句、新弹幕照样贴底", () => {
    const page = liveAtBottom(lang);
    const caps = page.el("caption-section");
    userScrollsTo(page, caps, BOTTOM - 60);                 // 字幕区容差 120px
    caption(page, 6);
    assert.equal(caps.scrollTop, BOTTOM);
    page.advance(10);
    page.fire(caps, "scroll");
    caption(page, 7);
    assert.equal(caps.scrollTop, BOTTOM);
    assert.ok(!isShown(page.el("jump-latest")));

    const cmts = page.el("comment-list");
    page.advance(1000);
    userScrollsTo(page, cmts, BOTTOM - 30);                 // 弹幕容差 48px
    comment(page, 6);
    assert.equal(cmts.scrollTop, BOTTOM);
    page.advance(10);
    page.fire(cmts, "scroll");
    comment(page, 7);
    assert.equal(cmts.scrollTop, BOTTOM);
  });

  test(lang + "：翻上去以后自己滚回底部，scroll 事件来之前来一句，照样恢复跟随", () => {
    const page = liveAtBottom(lang);
    const box = page.el("caption-section");
    userScrollsTo(page, box, 0);
    page.advance(10);
    page.fire(box, "scroll");
    page.advance(1000);
    userScrollsTo(page, box, BOTTOM);
    caption(page, 6);
    page.advance(10);
    page.fire(box, "scroll");
    caption(page, 7);
    assert.equal(box.scrollTop, BOTTOM);
    assert.ok(!isShown(page.el("jump-latest")));
  });

  test(lang + "：页面在后台期间浏览器把位置清零、抛 scroll 事件（没有用户输入），跟随不关；回来补滚一次", () => {
    const page = liveAtBottom(lang);
    const box = page.el("caption-section");
    page.document.hidden = true;
    box.scrollTop = 0;
    page.fire(box, "scroll");
    page.document.hidden = false;
    page.during(() => page.document.fire("visibilitychange"));
    assert.equal(box.scrollTop, BOTTOM, "回到前台应补滚到最新");
    caption(page, 6);
    assert.equal(box.scrollTop, BOTTOM, "回来之后仍在跟随");
  });
}

// 容差的上限：翻上去超出容差就是翻上去了。上面那条只钉了下限（60px、30px 算跟随），容差改大（比如 600）照样绿，
// 往上翻几百像素以内照旧被拽回底部，就是原来那个毛病。这里钉住：字幕区翻上去 200px、弹幕翻上去 80px，
// 空档里来一句 / 一条、scroll 事件之后再来、补滚到点，都不拽（容差可以在 120–200、48–80 之间调，再大就红）
for (const lang of ["en", "zh"]) {
  test(lang + "：字幕区往上翻 200px（出了容差），来一句字幕、补滚到点都不拽回底部", () => {
    const page = liveAtBottom(lang);
    const box = page.el("caption-section");
    const up = BOTTOM - 200;
    userScrollsTo(page, box, up);
    caption(page, 6);
    assert.equal(box.scrollTop, up, "翻上去 200px，空档里来一句字幕就被拽回了底部（字幕区的容差太大）");
    page.advance(10);
    page.fire(box, "scroll");
    assert.equal(box.scrollTop, up);
    assert.ok(isShown(page.el("jump-latest")), "翻上去 200px 算翻上去了，「最新」应当露出来");
    page.advance(1000);
    caption(page, 7);
    page.tickInterval(2000);
    assert.equal(box.scrollTop, up, "翻上去 200px 以后，后来的字幕、补滚把字幕区拽回了底部（字幕区的容差太大）");
  });

  test(lang + "：弹幕列表往上翻 80px（出了容差），来一条弹幕、补滚到点都不拽回底部", () => {
    const page = liveAtBottom(lang);
    const box = page.el("comment-list");
    const up = BOTTOM - 80;
    userScrollsTo(page, box, up);
    comment(page, 6);
    assert.equal(box.scrollTop, up, "翻上去 80px，空档里来一条弹幕就被拽回了底部（弹幕的容差太大）");
    page.advance(10);
    page.fire(box, "scroll");
    assert.equal(box.scrollTop, up);
    page.advance(1000);
    comment(page, 7);
    page.tickInterval(2000);
    assert.equal(box.scrollTop, up, "翻上去 80px 以后，后来的弹幕、补滚把列表拽回了底部（弹幕的容差太大）");
  });
}
