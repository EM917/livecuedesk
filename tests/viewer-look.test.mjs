// 手机同看页新界面（设计 v1 的 phone-*）：样子和位置的规矩，外加两件最怕的事。
//
// 最怕 4：链接失效、满员、中控关了同看（还有手机上没有钥匙）时看不出来，或者一直转圈。
//   钉法：每一种都在顶栏（连接灯红、短句）和取景框（role="status"，标题 + 该怎么办）里写出来；会慢慢重连的（满员、关了同看）
//   重连那一下不翻成「连接中」、不变空白；页面上没有一直转的东西（样式表里只有首帧防闪那一个一次性动画）。
// 最怕 5：手机页多露出不该给手机看的东西。
//   钉法：viewer.html 的元素清单（id）一个不许多；页面只加载自己的三样文件；界面字里没有主窗口才有的控件名；
//   viewer.js 读的消息字段不出 app/viewer.py 的 ALLOW；ALLOW 本身照抄一份钉住，一个键都不许加。
//
// 页面在 tests/viewer-dom.mjs 的假 DOM 里真跑（元素表从 viewer.html 现读）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { runViewer, hello, isShown, htmlElements, VIEWER_HTML, VIEWER_CSS, VIEWER_JS } from "./viewer-dom.mjs";

const require = createRequire(import.meta.url);
const T = 1765972800;
// VIEWER_PY 同 tests/viewer-dom.mjs 的几个环境变量：故意改坏时换一份，不动仓库里的文件
const VIEWER_PY = readFileSync(process.env.VIEWER_PY || new URL("../app/viewer.py", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const CSS = VIEWER_CSS.replace(/\/\*[\s\S]*?\*\//g, "");

// 样式表里某个选择器（整条选择器列表里含它）的声明，后写的盖先写的；@media 里的不算
function decls(selector) {
  const out = {};
  const top = CSS.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(top))) {
    const sels = m[1].split(",").map((s) => s.trim());
    if (!sels.includes(selector)) continue;
    for (const part of m[2].split(";")) {
      const i = part.indexOf(":");
      if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
  }
  return out;
}
const px = (v) => {
  const m = /^(\d+(?:\.\d+)?)px$/.exec(String(v || "").trim());
  if (m) return Number(m[1]);
  const vm = /^var\((--[\w-]+)\)$/.exec(String(v || "").trim());
  return vm ? px(decls(":root")[vm[1]]) : NaN;
};

// 改之前的整句（f250f21 的 viewer.js CONN_TEXT），拆成两半以后意思要和它一样
const WHOLE = {
  zh: { denied: "链接已失效，请向中控要新的二维码", nokey: "手机上没有同看钥匙，请重新扫码",
        full: "同看人数已满（12 人），稍后再试", off: "中控已关闭手机同看" },
  en: { denied: "Link expired · Ask for a new QR code", nokey: "No access key · Scan the QR code",
        full: "Full (12 max) · Try again later", off: "Operator stopped sharing" },
};
const SEP = { zh: "，", en: " · " };

function refusedPage(lang, state) {
  if (state === "nokey") return runViewer({ lang, hash: "" });    // 地址栏和存储里都没有口令：连都不连
  const page = hello(runViewer({ lang }));
  page.push({ type: "status", state: "live", ts: T });
  page.push({ type: "caption", id: 1, ts: T, original: "hola", translated: "hello", translate_state: "ok" });
  page.close({ denied: 4401, full: 4429, off: 4403 }[state]);
  return page;
}

// 顶栏和取景框都把这一种写出来了
function assertRefusedShown(page, lang, state, where) {
  const whole = WHOLE[lang][state];
  const [title, next] = state === "off" ? [whole, ""] : whole.split(SEP[lang]);
  assert.equal(page.el("conn-dot").className, "dot " + state, where + "：连接灯（viewer.css 里被拒的几种是红灯）");
  assert.equal(page.el("conn-text").textContent, title, where + "：顶栏写短句");
  const frame = page.el("state-frame");
  assert.ok(isShown(frame), where + "：取景框要露出来");
  assert.equal(page.el("state-title").textContent, title, where + "：框的标题");
  assert.equal(page.el("state-next").textContent, next, where + "：框的第二行（该怎么办）");
  assert.equal(isShown(page.el("state-next")), !!next, where + "：没有第二行时不占位");
  assert.equal(page.el("state-title").textContent + (next ? SEP[lang] + next : ""), whole,
    where + "：标题和第二行连起来就是原来那一整句（读屏在同一个 role=status 里连着读）");
  assert.equal(page.el("page-mark").getAttribute("class"), "mark fail", where + "：标志的总灯红");
  assert.ok(page.el("stream-text").classList.contains("stale"), where + "：不知道直播状态，直播状态那一截收起来");
  assert.ok(!isShown(page.el("end-frame")), where + "：没有「直播已结束」的框");
}

for (const lang of ["zh", "en"]) {
  test(lang + "（最怕 4）：链接失效——顶栏红灯短句、取景框写该怎么办，不再重连，一直挂着", () => {
    const page = refusedPage(lang, "denied");
    assertRefusedShown(page, lang, "denied", "4401");
    assert.equal(page.timeouts.length, 0, "链接失效不再重连（不会转来转去）");
    page.advance(60000);
    page.tickInterval(1000);
    page.tickInterval(2000);
    assertRefusedShown(page, lang, "denied", "4401 一分钟后");
  });

  test(lang + "（最怕 4）：满员——显示满员和「稍后再试」；慢慢重连的那一下不翻成「连接中」、不变空白；再满一次照旧", () => {
    const page = runViewer({ lang }).open();
    page.close(4429);
    assertRefusedShown(page, lang, "full", "4429");
    assert.equal(page.timeouts.length, 1, "满员会慢慢重连");
    page.fireReconnect();                       // 新连接建起来了、还没回话
    assertRefusedShown(page, lang, "full", "4429 重连中");
    page.close(4429);
    assertRefusedShown(page, lang, "full", "4429 第二次");
    page.fireReconnect();
    page.push({ type: "viewer_hello", ok: true, ts: T, share_since: 0, viewers: 12, max_viewers: 12, read_only: true, replay_len: 0 });
    assert.ok(!isShown(page.el("state-frame")), "空出名额连上了：框收起");
    assert.equal(page.el("conn-dot").className, "dot connected");
  });

  test(lang + "（最怕 4）：中控关了同看——整句做框标题、没有第二行；慢慢重连时照旧", () => {
    const page = refusedPage(lang, "off");
    assertRefusedShown(page, lang, "off", "4403");
    assert.ok(isShown(page.el("caption-section")), "已经看到的字幕还在");
    page.fireReconnect();
    assertRefusedShown(page, lang, "off", "4403 重连中");
  });

  test(lang + "（最怕 4）：手机上没有钥匙——不发起连接，取景框写「请重新扫码」", () => {
    const page = refusedPage(lang, "nokey");
    assert.equal(page.sockets.length, 0);
    assertRefusedShown(page, lang, "nokey", "没有口令");
  });

  test(lang + "：连接中——取景框里一句「连接中…」，标志和连接灯空心，不写「状态未知」", () => {
    const page = runViewer({ lang });
    const connecting = lang === "en" ? "Connecting…" : "连接中…";
    assert.ok(isShown(page.el("state-frame")));
    assert.equal(page.el("state-title").textContent, connecting);
    assert.ok(!isShown(page.el("state-next")));
    assert.equal(page.el("conn-dot").className, "dot connecting");
    assert.equal(page.el("page-mark").getAttribute("class"), "mark idle");
    assert.ok(page.el("stream-text").classList.contains("stale"), "连接中不知道直播状态：那一截收起来（CSS 藏 .stale）");
  });

  test(lang + "：直播中没有取景框；重连中也没有（黄灯、历史留着）；连上、直播中标志绿", () => {
    const page = hello(runViewer({ lang }));
    page.push({ type: "status", state: "live", ts: T });
    assert.ok(!isShown(page.el("state-frame")) && !isShown(page.el("end-frame")));
    assert.equal(page.el("page-mark").getAttribute("class"), "mark on");
    assert.ok(!page.el("stream-text").classList.contains("stale"));
    page.close(1006);
    assert.equal(page.el("conn-dot").className, "dot reconnecting");
    assert.ok(!isShown(page.el("state-frame")) && !isShown(page.el("end-frame")), "重连中不用取景框");
    assert.equal(page.el("page-mark").getAttribute("class"), "mark idle", "断开时不知道直播状态，总灯空心");
  });

  test(lang + "：直播已结束——字幕列表末尾一个取景框，一句「直播已结束」；连接灯照旧绿；下一场开始收起", () => {
    const page = hello(runViewer({ lang }));
    page.push({ type: "status", state: "live", ts: T });
    page.push({ type: "caption", id: 1, ts: T, original: "hola", translated: "hello", translate_state: "ok" });
    page.push({ type: "status", state: "ended", ts: T });
    assert.ok(isShown(page.el("end-frame")));
    assert.equal(page.el("end-title").textContent, lang === "en" ? "Stream ended" : "直播已结束");
    assert.equal(page.el("conn-dot").className, "dot connected");
    assert.equal(page.el("page-mark").getAttribute("class"), "mark idle");
    assert.ok(!isShown(page.el("state-frame")));
    page.push({ type: "status", state: "live", ts: T });
    assert.ok(!isShown(page.el("end-frame")));
  });
}

test("取景框只在连接中、被拒（三种）、满员、直播已结束用（纯函数，所有组合）", () => {
  const V = require("../web/viewer.js");
  const conns = ["connecting", "connected", "reconnecting", "denied", "nokey", "full", "off", "weird"];
  const streams = [null, "idle", "connecting", "live", "ended", "error"];
  for (const c of conns) {
    for (const s of streams) {
      const top = V.stateFrameText(c);
      assert.equal(!!top, ["connecting", "denied", "nokey", "full", "off"].includes(c), c);
      assert.equal(V.showEndFrame(c, s), c === "connected" && s === "ended", c + "/" + s);
      assert.equal(V.markTone(c, s), ["denied", "nokey", "full", "off"].includes(c) ? "fail"
                                      : c === "connected" && s === "live" ? "on" : "idle", c + "/" + s);
    }
  }
});

test("（最怕 4）不会一直转圈：样式表里只有首帧防闪那一个一次性动画，页面上没有转圈的东西；两个框都是 role=status", () => {
  const anims = CSS.match(/animation[\w-]*\s*:[^;}]*/g) || [];
  assert.deepEqual(anims, ["animation: i18n-reveal 0s 1.5s forwards"]);
  assert.deepEqual(CSS.match(/@keyframes\s+[\w-]+/g), ["@keyframes i18n-reveal"]);
  assert.ok(!/infinite|spin|rotate\(\s*360/.test(CSS));
  assert.ok(!/spinner|loading|spin\b/.test(VIEWER_HTML));
  const els = Object.fromEntries(htmlElements().map((e) => [e.id, e]));
  assert.equal(els["state-frame"].attrs.role, "status");
  assert.equal(els["end-frame"].attrs.role, "status");
  // 框的标题和第二行都在框里面（同一个 role=status，读屏一起读）
  const frame = VIEWER_HTML.slice(VIEWER_HTML.indexOf('id="state-frame"'));
  const inner = frame.slice(0, frame.indexOf("</div>\n    </div>") + 1);
  assert.ok(inner.includes('id="state-title"') && inner.includes('id="state-next"'));
  // 红灯、藏起来的直播状态、框本身不会被别的规则藏掉
  for (const s of ["denied", "nokey", "full", "off"]) {
    assert.equal(decls(".dot." + s).background, "var(--critical)", s);
    assert.equal(decls(".dot." + s + " + .conn-text").color, "var(--critical)", s);
  }
  assert.equal(decls(".dot.reconnecting").background, "var(--attention)");
  assert.equal(decls(".stream-text.stale").display, "none");
  assert.ok(!decls(".frame").display && !decls("#state-frame").display);
});

// ---- 报警小格、报警卡片 ----------------------------------------------------------------------------
const alert = (id, tier, extra) => Object.assign({ type: "alert", alert_id: id, tier, term: "milagro", ts: T, context: "es un milagro" }, extra || {});

test("报警小格的颜色：还列着的报警里最重的一档（精确红、变体黄、只有相似中性）；本机隐藏了跟着变", () => {
  const V = require("../web/viewer.js");
  assert.equal(V.alertBadgeTone([]), "");
  assert.equal(V.alertBadgeTone(["fuzzy", "fuzzy"]), "");
  assert.equal(V.alertBadgeTone(["fuzzy", "variant"]), "warn");
  assert.equal(V.alertBadgeTone(["variant", "exact", "fuzzy"]), "fail");
  assert.equal(V.alertBadgeTone(["brand-new-tier"]), "fail", "认不出的分级卡片上写「精确」，颜色也按精确");

  const page = hello(runViewer());
  const badge = page.el("alert-badge");
  assert.ok(!isShown(badge));
  page.push(alert("a1", "fuzzy"));
  assert.ok(isShown(badge));
  assert.ok(!badge.classList.contains("warn") && !badge.classList.contains("fail"), "只有相似：中性");
  page.push(alert("a2", "variant"));
  assert.ok(badge.classList.contains("warn") && !badge.classList.contains("fail"));
  page.push(alert("a3", "exact"));
  assert.ok(badge.classList.contains("fail") && !badge.classList.contains("warn"));
  assert.equal(page.el("alert-count").textContent, "3");
  // 隐藏精确那一条（最新的在最上面）：回到黄
  const exactCard = page.el("alert-list").children[0];
  page.click(exactCard.byClass("alert-dismiss"));
  assert.ok(badge.classList.contains("warn") && !badge.classList.contains("fail"));
  page.click(page.el("alert-clear-seen"));
  assert.ok(!isShown(badge) && !badge.classList.contains("warn"));
  // 样式：精确红、变体黄、相似中性
  assert.equal(decls(".alert-kind").color, "var(--critical)");
  assert.equal(decls(".alert-item.tier-variant .alert-kind").color, "var(--attention)");
  assert.equal(decls(".alert-item.tier-fuzzy .alert-kind").color, "var(--text-2)");
  assert.equal(decls(".alert-badge.fail .lamp").background, "var(--critical)");
  assert.equal(decls(".alert-badge.warn .lamp").background, "var(--attention)");
});

for (const lang of ["zh", "en"]) {
  test(lang + "：报警卡片分级小标签 + 「词」 + 时间，拼起来和以前的整串一样；译文在上、原话在下；失败写「看下面的原话」", () => {
    const page = hello(runViewer({ lang }));
    page.push(alert("a1", "exact"));
    page.push(alert("a2", "variant"));
    page.push({ type: "alert_update", alert_id: "a2", failed: true, why: "超时", why_en: "timed out" });
    const [second, first] = page.el("alert-list").children;
    const label = first.byClass("alert-head-label");
    assert.equal(first.byClass("alert-kind").textContent, lang === "en" ? "Exact" : "精确");
    const time = first.byClass("alert-time").textContent;
    assert.match(time, /^ \d\d:\d\d:\d\d$/);
    assert.equal(label.textContent, lang === "en" ? "Exact “milagro”" + time : "精确 「milagro」" + time);
    const kids = first.children.map((c) => c.cls[0]);
    assert.deepEqual(kids, ["alert-head", "alert-zh", "alert-ctx"], "译文在上、原话在下");
    assert.equal(second.byClass("alert-zh").textContent, lang === "en"
      ? "Couldn’t translate (timed out). See the original below." : "译文失败（超时）——请看下面的原话");
    assert.ok(second.byClass("alert-zh").classList.contains("failed"));
  });

  test(lang + "：字幕卡片译文在上、原文在下，「重译」排最后（CSS 摆到第一行右边）；失败写「看下面的原话」", () => {
    const page = hello(runViewer({ lang }));
    page.push({ type: "caption", id: 1, ts: T, original: "hola", failed: true, why: "超时", why_en: "timed out" });
    page.push({ type: "caption", id: 2, ts: T, original: "adios", failed: true });
    const [one, two] = page.el("caption-list").children;
    assert.deepEqual(one.children.map((c) => c.cls[0]), ["cap-meta", "cap-trans", "cap-orig", "cap-retranslate"]);
    assert.equal(one.children[1].textContent, lang === "en"
      ? "Couldn’t translate (timed out). See the original below." : "译文失败（超时）——请看下面的原话");
    assert.equal(two.children[1].textContent, lang === "en"
      ? "Couldn’t translate. See the original below." : "译文失败（未知原因）——请看下面的原话");
  });
}

// ---- 弹幕那一行（T5） -----------------------------------------------------------------------------
const cmt = (id, extra) => Object.assign({ type: "comment", id: "c" + id, user: "ana_demo", text: "hola", ts: T, state: "same" }, extra || {});

for (const lang of ["zh", "en"]) {
  test(lang + "：弹幕收起时写「弹幕状态 · 新 N 条」，N 是收起期间新来的（回放的不算），展开、换一场清零；灯跟弹幕状态", () => {
    const say = (n) => lang === "en" ? (n ? "Connected · " + n + " new" : "Connected") : (n ? "弹幕已连接 · 新 " + n + " 条" : "弹幕已连接");
    const page = hello(runViewer({ lang }));
    page.push({ type: "comment_source", backend: "live" });
    const state = page.el("comment-state");
    const lamp = page.el("comment-lamp");
    assert.equal(state.textContent, say(0));
    assert.equal(lamp.className, "lamp on");
    page.push(cmt(1, { replay: true }));
    assert.equal(state.textContent, say(0), "回放里的不算新来的");
    for (let i = 2; i <= 4; i++) page.push(cmt(i));
    assert.equal(state.textContent, say(3));
    page.click(page.el("comment-toggle"));
    assert.equal(page.el("comment-toggle").getAttribute("aria-expanded"), "true");
    assert.equal(state.textContent, say(0), "展开：清零");
    page.push(cmt(5));
    assert.equal(state.textContent, say(0), "展开着来的不数");
    page.click(page.el("comment-toggle"));
    assert.equal(state.textContent, say(0));
    page.push(cmt(6));
    assert.equal(state.textContent, say(1));
    // 这台手机断开：不知道弹幕的情况，空心灯、「未连接」，「新 N 条」照旧
    page.close(1006);
    assert.equal(lamp.className, "lamp");
    assert.equal(state.textContent, lang === "en" ? "Not connected · 1 new" : "弹幕未连接 · 新 1 条");
    // 重新连上（新的一场回放）：清零
    page.fireReconnect();
    page.push({ type: "viewer_hello", ok: true, ts: T, share_since: 0, viewers: 1, max_viewers: 12, read_only: true, replay_len: 0 });
    assert.equal(state.textContent, say(0));
    page.push({ type: "comment_source", backend: "unavailable" });
    assert.equal(lamp.className, "lamp warn");
  });
}

// ---- 样子的硬规矩 --------------------------------------------------------------------------------
test("样式表：不用 :has、color-mix()、毛玻璃、容器查询；不用斜体；译文不用蓝；不引用桌面样式", () => {
  assert.ok(!/:has\(/.test(CSS), ":has（Safari 15.4 以下不认）");
  assert.ok(!/color-mix\(/.test(CSS));
  assert.ok(!/backdrop-filter/.test(CSS));
  assert.ok(!/@container|container-type/.test(CSS));
  assert.ok(!/font-style\s*:\s*italic/.test(CSS), "翻译中、断线这些不再靠斜体");
  assert.ok(!/--blue|#007aff|#0a84ff|#0060df|#5eaeff/i.test(CSS), "不用蓝");
  assert.ok(!/@import|style\.css/.test(CSS));
  for (const sel of [".cap-trans", ".alert-zh", ".cmt-zh"]) {
    const c = decls(sel).color;
    assert.ok(c === undefined || c === "var(--text)", sel + " 的字色 " + c);
  }
  assert.equal(decls("body").color, "var(--text)");
});

test("能点的东西点击区至少 44×44：重译、清除已看过、取消这一条、最新、弹幕那一行、语言、提示音", () => {
  assert.equal(px("var(--h-control)"), 44);
  const most = (...vs) => Math.max(...vs.map(px).filter((n) => !Number.isNaN(n)));   // 没写的不算；两样都没写是 -Infinity
  const tall = (sel) => most(decls(sel).height, decls(sel)["min-height"]);
  const wide = (sel) => most(decls(sel).width, decls(sel)["min-width"]);
  for (const sel of [".cap-retranslate", ".text-btn", ".alert-dismiss", ".jump-latest", ".comment-toggle", ".ring-toggle"]) {
    assert.ok(tall(sel) >= 44, sel + " 高 " + tall(sel));
  }
  assert.ok(wide(".cap-retranslate") >= 44 && wide(".alert-dismiss") >= 44);
  // 重译是文字按钮（下划线，无底无边），不是胶囊
  const redo = decls(".cap-retranslate");
  assert.equal(redo.background, "transparent");
  assert.equal(redo.border, "none");
  assert.match(redo["text-decoration"], /underline/);
});

test("顶上有标志和字标；底栏贴底；缓存号跟着改了（viewer.css 11、viewer.js 11）", () => {
  assert.match(VIEWER_HTML, /<svg id="page-mark" class="mark idle"/);
  assert.match(VIEWER_HTML, /<span class="wordmark">LiveCueDesk<\/span>/);
  assert.equal(decls(".bottom-bar").position, "sticky");
  assert.equal(decls(".bottom-bar").bottom, "0");
  assert.equal(decls(".top-bar").position, "sticky");
  assert.match(VIEWER_HTML, /href="\/v\/viewer\.css\?v=11"/);
  assert.match(VIEWER_HTML, /src="\/v\/viewer\.js\?v=11"/);
});

// ---- 最怕 5：不多露 --------------------------------------------------------------------------------
// 手机页能出现的元素（viewer.html 里带 id 的）一张清单；加一个都要先在这里说清楚为什么手机要看
const PHONE_IDS = [
  "top-bar", "page-mark", "alert-badge", "alert-count", "conn-dot", "conn-text", "stream-text",
  "alert-mode-line", "stale-line", "demo-banner", "incident-list", "health-line",
  "alert-section", "alert-clear-seen", "alert-list",
  "state-frame", "state-title", "state-next",
  "caption-section", "caption-list", "end-frame", "end-title",
  "comment-section", "jump-latest", "comment-toggle", "comment-lamp", "comment-state", "comment-list",
  "bottom-bar", "lang-toggle", "lang-toggle-text", "ring-toggle",
];

test("（最怕 5）手机页的元素清单一个不多；只加载自己的样式和脚本", () => {
  assert.deepEqual(htmlElements().map((e) => e.id).sort(), PHONE_IDS.slice().sort());
  const links = VIEWER_HTML.match(/(?:href|src)="[^"]*"/g);
  assert.deepEqual(links, ['href="/v/icon.png?v=2"', 'href="/v/viewer.css?v=11"', 'src="/v/viewer.js?v=11"']);
  assert.equal((VIEWER_HTML.match(/<script\b/g) || []).length, 1);
  assert.ok(!/<form\b|<input\b|<select\b|<textarea\b|<iframe\b/.test(VIEWER_HTML), "手机页没有输入框和表单：只看");
});

// 主窗口才有的控件和功能名：手机页的界面字（viewer.html 的文字和 data-en、viewer.js 的字符串）里一个都不许有
const MAIN_ONLY = ["换主播", "Switch Streamer", "闪购", "Flash", "浮窗", "Floating Window", "留意", "Comment Review",
  "关注名单", "Marked Viewers", "设置", "Settings", "一键更新", "Update Now", "开始翻译", "清空", "Clear History",
  "启动自检", "Startup Check", "翻译引擎", "Translation Engine"];
function uiStrings() {
  const html = VIEWER_HTML.replace(/<!--[\s\S]*?-->/g, "");
  const texts = (html.match(/>[^<]+</g) || []).map((s) => s.slice(1, -1).trim()).filter(Boolean)
    .concat((html.match(/data-en[\w-]*="[^"]*"/g) || []).map((s) => s.replace(/^[^"]*"|"$/g, "")));
  const js = VIEWER_JS.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
  const lits = (js.match(/"(?:[^"\\\n]|\\.)*"/g) || []).map((s) => s.slice(1, -1));
  return texts.concat(lits);
}

test("（最怕 5）界面字里没有主窗口才有的控件和功能名", () => {
  const all = uiStrings();
  assert.ok(all.includes("疑似违禁词") && all.includes("Possible Banned Terms"), "确实读到了界面字");
  for (const word of MAIN_ONLY) {
    const hits = all.filter((s) => s.includes(word));
    assert.deepEqual(hits, [], "手机页出现了主窗口才有的「" + word + "」");
  }
});

// app/viewer.py 的 ALLOW（逐类型白名单）照抄一份。加键 = 多给手机一个字段，这里先红
const ALLOW_PINNED = {
  caption: ["id", "ts", "original", "translated", "translate_state", "src_lang", "target_lang", "failed", "why", "replay",
            "restore", "demo", "strong", "strong_state"],
  caption_update: ["id", "translated", "translate_state", "failed", "why", "strong", "strong_state"],
  alert: ["alert_id", "term", "tier", "ts", "matched", "context", "context_zh", "failed", "why", "session_total", "replay"],
  alert_update: ["alert_id", "context_zh", "failed", "why"],
  comment: ["id", "user", "text", "ts", "translated", "state", "replay"],
  comment_update: ["id", "translated", "state"],
  comment_source: ["backend"],
  incident: ["id", "level", "text", "ts"],
  status: ["state", "ts"],
  health: ["level"],
  alert_mode: ["on"],
  session_break: ["ts"],
};
function parsedAllow() {
  const start = VIEWER_PY.indexOf("\nALLOW = {");
  const block = VIEWER_PY.slice(start, VIEWER_PY.indexOf("\n}\n", start)).replace(/#.*$/gm, "");
  const out = {};
  const re = /"(\w+)":\s*\(([^)]*)\)/g;
  let m;
  while ((m = re.exec(block))) out[m[1]] = (m[2].match(/"(\w+)"/g) || []).map((s) => s.slice(1, -1));
  return out;
}

test("（最怕 5）app/viewer.py 的白名单一个键不多；显式拒绝的几类还在", () => {
  assert.deepEqual(parsedAllow(), ALLOW_PINNED);
  const deny = VIEWER_PY.slice(VIEWER_PY.indexOf("\nDENY = "), VIEWER_PY.indexOf("\n", VIEWER_PY.indexOf("\nDENY = ") + 1));
  for (const t of ['"viewer"', '"config"', '"hello"', "GUARD_TYPES", '"flash_sale"', '"flash_control_result"']) {
    assert.ok(deny.includes(t), "DENY 里少了 " + t);
  }
});

test("（最怕 5）viewer.js 读的消息字段都在白名单里（加上 viewer_hello 自己带的和服务端派生的 *_en）", () => {
  const allowed = new Set(["type", "ok", "ts", "share_since", "viewers", "max_viewers", "read_only", "replay_len"]);
  for (const keys of Object.values(ALLOW_PINNED)) keys.forEach((k) => allowed.add(k));
  const read = new Set();
  for (const m of VIEWER_JS.matchAll(/\bmsg\.(\w+)/g)) read.add(m[1]);
  for (const m of VIEWER_JS.matchAll(/pick\((?:entry\.)?msg,\s*"(\w+)"\)/g)) read.add(m[1]);
  assert.ok(read.has("context_zh") && read.has("why"), "确实读到了字段");
  const extra = [...read].filter((k) => !allowed.has(k));
  assert.deepEqual(extra, [], "viewer.js 在读白名单以外的字段");
  // 派生的英文只有这两个（app/viewer.py DERIVED_EN），pick 也只用它们
  assert.deepEqual([...new Set([...VIEWER_JS.matchAll(/pick\((?:entry\.)?msg,\s*"(\w+)"\)/g)].map((m) => m[1]))].sort(), ["text", "why"]);
});

test("字幕区对 .main 的最小高度只贡献 160px（直播中字幕自动跟到最新一句靠它）", () => {
  // flex: 1 1 auto 时字幕区整段内容的高度被算进 .main 的 min-height:auto，.main 和 body 被撑到几千像素，字幕区不再是滚动容器、
  // 整页在滚，viewer.js 设的 scrollTop 没处可滚（离屏验 WKWebView 量到）。页面扫描 ph-many@* 在真浏览器里量同一件事
  const d = decls(".caption-section");
  assert.equal(d.flex, "1 1 0");
  assert.equal(d.height, "0");
  assert.equal(d["min-height"], "160px");
  assert.equal(d["overflow-y"], "auto");
});
