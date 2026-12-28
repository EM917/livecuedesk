// 手机同看页：字幕区变矮以后，跟随着的最新一句不被切在下沿；往上翻着的不被拽回（web/viewer.js 的 ResizeObserver 那段）。
// 加上手机页样式的几处小补（弹幕展开的高度用 :has、字幕顶上渐隐、报警列表内边距）。
//
// 字幕区变矮不到 FOLLOW_SLACK（120px）时 atBottom() 仍是真，2 秒的兜底不补，最新一句就被切住。
// 假 DOM 没有排版：测试自己把 clientHeight 改小当作「变矮」，再用 page.resized(节点) 叫一下页面挂的 ResizeObserver。
// 改坏的办法（确认红在自己的断言上）：把 viewer.js 里 `if (following && measurable()) { stickNow(); ...}` 里的 following 判断去掉
// （往上翻的那条红）、或把整段 ResizeObserver 注释掉（跟随的那条红）；用 VIEWER_JS=<改坏的那份> 跑本文件。
import { test } from "node:test";
import assert from "node:assert/strict";

import { runViewer, hello, VIEWER_CSS } from "./viewer-dom.mjs";

const T = 1765972800;
const CLIENT = 500, HEIGHT = 4000, BOTTOM = HEIGHT - CLIENT, SHRINK = 100;   // 变矮 100px：在 120px 的容差以内

const caption = (page, id) =>
  page.push({ type: "caption", id, ts: T + id, original: "hola " + id, translated: "hello " + id, translate_state: "ok" });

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

function live(lang) {
  const page = hello(runViewer({ lang }));
  page.push({ type: "status", state: "live", ts: T });
  page.push({ type: "comment_source", backend: "live" });
  for (let id = 1; id <= 5; id++) caption(page, id);
  const box = page.el("caption-section");
  scrollable(box);
  box.scrollTop = BOTTOM;
  page.fire(box, "scroll");
  page.advance(5000);
  return { page, box };
}

// 点开弹幕：字幕区变矮 SHRINK，再叫 ResizeObserver
function openCommentsAndShrink(page, box) {
  page.click(page.el("comment-toggle"));
  box.clientHeight = CLIENT - SHRINK;
  page.resized(box);
}

for (const lang of ["en", "zh"]) {
  test(lang + "：跟随着点开弹幕、字幕区变矮，最新一句贴到底（不被切在下沿）", () => {
    const { page, box } = live(lang);
    openCommentsAndShrink(page, box);
    assert.equal(box.scrollTop, BOTTOM + SHRINK, "字幕区变矮以后没有贴底，最新一句被切在下沿");
  });

  test(lang + "：往上翻了以后点开弹幕，字幕区变矮也不被拽回底部", () => {
    const { page, box } = live(lang);
    page.fire(box, "wheel");
    page.advance(5);
    box.scrollTop = 0;
    page.advance(10);
    page.fire(box, "scroll");
    page.advance(1000);
    openCommentsAndShrink(page, box);
    assert.equal(box.scrollTop, 0, "往上翻着，字幕区变矮却把它拽回了底部");
  });
}

test("样式：弹幕展开的高度——三条 :has 规则都在，旧的 clamp 退路留着", () => {
  const sel = ".comment-section:has(> .comment-list:not(.hidden) > .cmt-item:nth-child(2))";
  const css = VIEWER_CSS.replace(/\s+/g, " ");
  assert.ok(css.includes(sel + " { display: flex; flex-direction: column; flex: 0 1 auto; min-height: 149px; }"), "缺容器那一条");
  assert.ok(css.includes(sel + " > .comment-toggle { flex: none; }"), "缺开关那一条");
  assert.ok(css.includes(sel + " > .comment-list { flex: 0 1 auto; min-height: 0; max-height: 34vh; }"), "缺列表那一条");
  assert.ok(css.includes(".comment-list { max-height: 34vh; max-height: clamp(96px, calc(100vh - 760px), 34vh); max-height: clamp(96px, calc(100dvh - 760px), 34vh);"), "旧的 clamp 退路没了");
  // :has 规则排在 .comment-list 基础规则后面（同权重靠后的赢不了，但 :has 的权重更高；这里钉顺序是为了读起来对得上）
  assert.ok(css.indexOf(sel) > css.indexOf(".comment-list {"));
});

test("样式：字幕区顶上渐隐前 6px 全透明；报警列表上下内边距 12px、遮罩 12px", () => {
  const css = VIEWER_CSS.replace(/\s+/g, " ");
  assert.ok(css.includes(".caption-section {"));
  const cap = css.slice(css.indexOf(".caption-section {"), css.indexOf("}", css.indexOf(".caption-section {")));
  assert.ok(cap.includes("mask-image: linear-gradient(to bottom, transparent 0, transparent 6px, #000 24px)"), "字幕区遮罩不对");
  const al = css.slice(css.indexOf(".alert-list {"), css.indexOf("}", css.indexOf(".alert-list {")));
  assert.ok(al.includes("padding: 12px 16px;"), "报警列表内边距不是 12px");
  assert.ok(al.includes("linear-gradient(to bottom, transparent, #000 12px, #000 calc(100% - 12px), transparent)"), "报警列表遮罩不是 12px");
});
