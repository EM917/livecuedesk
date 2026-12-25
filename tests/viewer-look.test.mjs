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
  en: { denied: "Link expired · Ask the operator for a new QR code", nokey: "No access key · Scan the QR code again",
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
    const say = (n) => lang === "en" ? (n ? "Connected · " + n + " new" : "Connected") : (n ? "已连接 · 新 " + n + " 条" : "已连接");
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
    // 这台手机断开：不知道弹幕的情况，空心灯、状态字留空（补改：「未连接」会被读成中控那边坏了），「新 N 条」照旧
    page.close(1006);
    assert.equal(lamp.className, "lamp");
    assert.equal(state.textContent, lang === "en" ? "1 new" : "新 1 条");
    // 重新连上（新的一场回放）：清零
    page.fireReconnect();
    page.push({ type: "viewer_hello", ok: true, ts: T, share_since: 0, viewers: 1, max_viewers: 12, read_only: true, replay_len: 0 });
    assert.equal(state.textContent, say(0));
    page.push({ type: "comment_source", backend: "unavailable" });
    assert.equal(lamp.className, "lamp warn");
  });
}

// 补改（设计 一.3）：这台手机自己没连着时，弹幕行的状态字留空。主窗口里「未连接」专指弹幕那一路断了，手机上同一句话指的是手机自己掉线，
// 读起来像中控那边坏了；顶栏已经用灯和字说了手机没连上。只换 viewer.js 里那一处三元表达式的 idle，COMMENT_SOURCE_TEXT 表不动
for (const lang of ["zh", "en"]) {
  test(lang + "：手机自己断开时弹幕行的状态字是空的（不写「未连接」），连着、弹幕源 idle 时那句照旧", () => {
    const page = hello(runViewer({ lang }));
    const state = page.el("comment-state");
    page.push({ type: "comment_source", backend: "idle" });
    assert.equal(state.textContent, lang === "en" ? "Not connected" : "未连接", "手机连着、弹幕源没连：表里那句");
    page.push({ type: "comment_source", backend: "live" });
    page.close(1006);
    assert.equal(state.textContent, "", "手机自己断开、一条新弹幕也没有：整句留空");
    assert.ok(!/未连接|Not connected/.test(state.textContent));
    assert.equal(page.el("comment-lamp").className, "lamp", "灯是空心的");
    assert.match(VIEWER_JS, /connState === "connecting" \? COMMENT_SOURCE_TEXT\.connecting : ""/, "viewer.js 里断开时用空串，不是表里的 idle");
    assert.match(VIEWER_JS, /idle: L\("未连接", "Not connected"\)/, "COMMENT_SOURCE_TEXT 表里 idle 是短写「未连接」（弹幕两个字在旁边的标题上）");
  });
}

// ---- 样子的硬规矩 --------------------------------------------------------------------------------
test("样式表：:has 只用在弹幕展开高度那三条和两行小字的显示上；不用 color-mix()、毛玻璃、容器查询；不用斜体；译文不用蓝；不引用桌面样式", () => {
  // 设计 12-18：弹幕展开的高度让浏览器自己算，用三条 :has 规则（Safari 15.4 起认，不认的整条作废、照 clamp）；别处仍不许用
  const HAS_SEL = ".comment-section:has(> .comment-list:not(.hidden) > .cmt-item:nth-child(2))";
  assert.equal(CSS.split(HAS_SEL).length - 1, 3, "弹幕展开高度的 :has 规则应是三条");
  // 界面文案精简 12-23：两行小字「有才显示」，各一条整条规则；不认 :has 的旧手机照旧一直显示
  const SHOW_ONLY_WHEN = [".retranslate-hint:has(+ .caption-section > .caption-list:empty) { display: none; }",
    ".bottom-bar:not(:has(#ring-toggle.on)) .ring-note { display: none; }"];
  let rest = CSS.split(HAS_SEL).join("");
  for (const rule of SHOW_ONLY_WHEN) {
    assert.equal(rest.split(rule).length - 1, 1, "应有且只有一条：" + rule);
    rest = rest.split(rule).join("");
  }
  assert.ok(!/:has\(/.test(rest), "除弹幕展开高度那三条和两行小字那两条外不许用 :has（Safari 15.4 以下不认）");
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
  assert.match(VIEWER_HTML, /href="\/v\/viewer\.css\?v=14"/);
  assert.match(VIEWER_HTML, /src="\/v\/viewer\.js\?v=15"/);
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
  assert.deepEqual(links, ['href="/v/icon.png?v=2"', 'href="/v/viewer.css?v=14"', 'src="/v/viewer.js?v=15"']);
  assert.equal((VIEWER_HTML.match(/<script\b/g) || []).length, 1);
  assert.ok(!/<form\b|<input\b|<select\b|<textarea\b|<iframe\b/.test(VIEWER_HTML), "手机页没有输入框和表单：只看");
});

// 主窗口才有的控件和功能名：手机页的界面字（viewer.html 的文字和 data-en、viewer.js 的字符串）里一个都不许有
const MAIN_ONLY = ["换主播", "Switch Streamer", "闪购", "Flash", "浮窗", "Floating Window", "留意", "Comment Review",
  "关注名单", "Marked Viewers", "设置", "Settings", "新版本", "更新说明", "Release Notes", "开始翻译", "清空", "Clear History",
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

// ==== 换个写法也绕不过去（@media 里、复合选择器、后写盖前写、HTML 和脚本里） ===============================================
// 上面几条钉的是「顶层、选择器原样」。下面这几条对整份样式的每一条规则查（tests/css-rules.mjs 拆规则、对元素），
// 页面和脚本也一起查：SVG 自带的动画、没有 id 的按钮、行内脚本、把字当 HTML 画。
// import 写在这一节开头：ES 模块的 import 不管写在哪都先执行
import { cssRules, cssVars, htmlTree, ancestorsOf, subjectOf, couldMatch, matchesExactly, hides } from "./css-rules.mjs";

const squashSel = (s) => s.replace(/\s+/g, " ").trim();
// 去掉 JS 注释（字符串里的不动）
function stripJs(src) {
  let out = "", q = null;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i], nx = src[i + 1];
    if (q) { out += ch; if (ch === "\\") out += src[++i] ?? ""; else if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { q = ch; out += ch; continue; }
    if (ch === "/" && nx === "/") { while (i < src.length && src[i] !== "\n") i++; out += "\n"; continue; }
    if (ch === "/" && nx === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? src.length : e + 1; out += " "; continue; }
    out += ch;
  }
  return out;
}
const JS = stripJs(VIEWER_JS);
const jsStrings = (src) => (src.match(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) || []).map((s) => s.slice(1, -1));
const HTML_BARE = VIEWER_HTML.replace(/<!--[\s\S]*?-->/g, "");

test("（最怕 4）不会一直转圈：viewer.html 和 viewer.js 里也没有 SVG 自带的动画（<animate…>、<set>、repeatCount），脚本不做动画", () => {
  const SMIL = /<\s*(animate|animateTransform|animateMotion|animateColor|set|discard)\b|\brepeat(Count|Dur)\s*=/i;
  assert.deepEqual(HTML_BARE.match(new RegExp(SMIL.source, "gi")) || [], [], "viewer.html 里有 SVG 自带的动画（标志、图标会一直转，链接失效时也转）");
  assert.deepEqual(jsStrings(JS).filter((s) => SMIL.test(s)), [], "viewer.js 里画的图标带 SVG 动画");
  assert.ok(!/\.animate\s*\(|\bAnimation\s*\(|\bKeyframeEffect\b/.test(JS), "viewer.js 用脚本做动画（Web Animations）");
  assert.ok(jsStrings(JS).some((s) => s.startsWith("<svg")), "确实读到了 viewer.js 里的图标");
});

// 取景框、「该怎么办」那一行、状态字、灯：这几样本身（self），和它们外面的每一层（ancestor）。
// dyn = 脚本会给它加的类（连接灯的几种状态、标志总灯的三种）；skip = 带着这个类就是本来该藏的时候（.hidden、直播状态的 .stale）
const VT = htmlTree(VIEWER_HTML);
const vEl = (id) => {
  const e = VT.find((x) => x.id === id);
  assert.ok(e, "viewer.html 里找不到 #" + id);
  return e;
};
const CONN_STATES = ["connecting", "connected", "reconnecting", "denied", "nokey", "full", "off"];
function guardedViewer() {
  const self = [
    { el: vEl("state-frame"), name: "取景框 #state-frame" },
    { el: vEl("state-title"), name: "取景框的标题 #state-title" },
    { el: vEl("state-next"), name: "「该怎么办」那一行 #state-next" },
    { el: vEl("end-frame"), name: "「直播已结束」的框 #end-frame" },
    { el: vEl("end-title"), name: "「直播已结束」那一句 #end-title" },
    { el: vEl("conn-dot"), name: "连接灯 #conn-dot", dyn: CONN_STATES },
    { el: vEl("conn-text"), name: "连接状态字 #conn-text" },
    { el: vEl("stream-text"), name: "直播状态字 #stream-text", skip: ["stale"] },
    { el: vEl("page-mark"), name: "标志（总灯）#page-mark", dyn: ["idle", "on", "fail"] },
  ];
  for (const e of VT) {
    if (e.cls.includes("tick") && ancestorsOf(e).some((a) => a.cls.includes("frame"))) self.push({ el: e, name: "取景框的角 " + e.raw });
    if (e.cls.includes("mark-lamp")) self.push({ el: e, name: "标志上的总灯 " + e.raw, dyn: [] });
  }
  const seen = new Set(self.map((g) => g.el));
  const outer = [];
  for (const g of self) {
    for (const a of ancestorsOf(g.el)) {
      if (seen.has(a)) continue;
      seen.add(a);
      outer.push({ el: a, name: "外面一层 " + a.raw, kind: "ancestor" });
    }
  }
  return self.map((g) => Object.assign({ kind: "self", dyn: [], skip: [] }, g))
    .concat(outer.map((g) => Object.assign({ dyn: [], skip: [] }, g)))
    .map((g) => Object.assign(g, { skip: g.skip.concat("hidden") }));
}
// 原来就有、本来该藏的：英文页首帧防闪（1.5 秒后一定露出来）
const VIEWER_HIDE_OK = ['html[data-i18n="on"]:not(.i18n-done) body|visibility: hidden'];

test("（最怕 4）整份样式里（含 @media、复合选择器、后写的）没有一条规则把取景框、「该怎么办」那一行、状态字、灯藏掉", () => {
  const guarded = guardedViewer();
  const ids = guarded.map((g) => g.el.id).filter(Boolean);
  for (const id of ["state-frame", "state-next", "conn-text", "conn-dot", "top-bar", "caption-section"]) assert.ok(ids.includes(id), "要护着的里面少了 #" + id);
  assert.ok(guarded.some((g) => g.el.tag === "body") && guarded.some((g) => g.el.tag === "main"), "外面那几层也要护着");
  const rules = cssRules(VIEWER_CSS);
  const vars = cssVars(rules);
  assert.ok(rules.some((r) => r.media && r.selectors), "确实拆到了 @media 里的规则");
  const bad = [];
  for (const r of rules) {
    if (!r.selectors) continue;
    for (const sel of r.selectors) {
      const c = subjectOf(sel);
      for (const g of guarded) {
        if (c.classes.some((k) => g.skip.includes(k)) || !couldMatch(c, g.el, g.dyn)) continue;
        for (const d of r.decls) {
          if (!hides(d, g.kind, vars) || VIEWER_HIDE_OK.includes(squashSel(sel) + "|" + d.prop + ": " + d.value)) continue;
          bad.push((r.media || "顶层") + " 的 " + sel + " { " + d.prop + ": " + d.value + " } 会藏掉" + g.name);
        }
      }
    }
  }
  assert.deepEqual(bad, [], "有规则把该露出来的藏掉了");

  // 被拒的那几种，连接灯在哪条规则里上色都只能是红（@media 里、后写的也算）
  for (const s of ["denied", "nokey", "full", "off"]) {
    const dot = { tag: "span", id: "conn-dot", cls: ["dot", s] };
    const paints = [];
    for (const r of rules) {
      if (!r.selectors || !r.selectors.some((sel) => matchesExactly(subjectOf(sel), dot))) continue;
      for (const d of r.decls) if (/^background(-color)?$/.test(d.prop)) paints.push((r.media || "顶层") + " " + r.text + " → " + d.value);
    }
    assert.ok(paints.length >= 1, s + "：找不到给连接灯上色的规则");
    for (const p of paints) assert.match(p, /→ var\(--critical\)$/, s + "：连接灯被改成了别的颜色（或者透明）：" + p);
  }

  // 只有 viewer.css 定样子：页面里没有 <style>、style=，脚本不写行内样式、不加样式表
  assert.ok(!/<style\b/i.test(HTML_BARE) && !VT.some((e) => "style" in e.attrs), "viewer.html 里有行内样式");
  assert.ok(!/\.style\b|cssText|setAttribute\(\s*["']style|insertRule|adoptedStyleSheets|CSSStyleSheet|createElement\(\s*["'](style|link)["']/.test(JS),
    "viewer.js 写行内样式或加样式表（绕开 viewer.css）");
});

test("（最怕 5）viewer.html 里每颗按钮都带清单里的 id；没有 onclick= 这类行内脚本、没有链接（<a>）；viewer.js 不往别处跳", () => {
  const clickable = VT.filter((e) => /^(button|summary|label|input|select|textarea|details)$/.test(e.tag) ||
    /^(button|link|menuitem|tab|checkbox|switch|option|radio)$/.test(e.attrs.role || "") || "tabindex" in e.attrs || "contenteditable" in e.attrs);
  assert.ok(clickable.length >= 5, "确实读到了按钮");
  for (const b of clickable) assert.ok(b.id && PHONE_IDS.includes(b.id), "这颗按钮没有清单里的 id：" + b.raw);
  assert.deepEqual(VT.filter((e) => Object.keys(e.attrs).some((k) => /^on/.test(k))).map((e) => e.raw), [], "行内脚本（onclick= 之类）");
  assert.deepEqual(VT.filter((e) => /^(a|area|base|object|embed|portal|frame|frameset|form|iframe)$/.test(e.tag)).map((e) => e.raw), [],
    "手机页没有链接、没有嵌别的页面");
  assert.ok(!/javascript:/i.test(HTML_BARE));
  assert.ok(!VT.some((e) => e.tag === "meta" && /refresh/i.test(e.attrs["http-equiv"] || "")), "不自动跳转");
  assert.ok(!/window\.open\s*\(|location\.(assign|replace)\s*\(|\blocation(\.href)?\s*=(?!=)|\.href\s*=(?!=)|createElement\(\s*["']a["']/.test(JS),
    "viewer.js 往别的页面跳或开新窗口");
});

// viewer.js 里写死的图标：var ICON_X = '<svg …>'; 一整个字面量，只赋一次
function jsIcons() {
  const icons = {};
  for (const m of JS.matchAll(/\bvar\s+(ICON_[A-Z0-9_]+)\s*=\s*('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")\s*;/g)) icons[m[1]] = m[2].slice(1, -1);
  return icons;
}

test("（最怕 5）viewer.js 里 innerHTML 只赋空串或写死的图标；不用 outerHTML、insertAdjacentHTML、document.write 这些把字当 HTML 的口子", () => {
  const icons = jsIcons();
  assert.ok(Object.keys(icons).length >= 1, "确实读到了写死的图标");
  for (const [name, svg] of Object.entries(icons)) {
    assert.match(svg, /^<svg\b[\s\S]*<\/svg>$/, name + " 是一整段写死的 SVG");
    assert.ok(!/<script|<foreignObject|\bon\w+\s*=|javascript:|href/i.test(svg), name + " 里有脚本或链接");
    assert.equal((JS.match(new RegExp("\\b" + name + "\\s*=(?!=)", "g")) || []).length, 1, name + " 只在定义时赋一次");
  }
  const uses = [...JS.matchAll(/innerHTML/g)];
  assert.ok(uses.length >= 5, "确实读到了 innerHTML");
  const bad = [];
  for (const m of uses) {
    const line = JS.slice(JS.lastIndexOf("\n", m.index) + 1, JS.indexOf("\n", m.index)).trim();
    if (JS[m.index - 1] !== ".") { bad.push("不是 .innerHTML 的写法：" + line); continue; }
    const after = JS.slice(m.index + "innerHTML".length);
    if (!/^\s*(?:\*\*|<<|>>>?|&&|\|\||\?\?|[-+*/%&|^])?=(?!=)/.test(after)) continue;   // 只是读（+=、||= 这些都算写）
    const rhs = /^\s*=\s*([^;\n]*?)\s*;/.exec(after);
    const v = rhs ? rhs[1] : "";
    const ok = v === '""' || v === "''" || (/^ICON_[A-Z0-9_]+$/.test(v) && v in icons) ||
               /^\w+\.getAttribute\("data-en-html"\)$/.test(v);              // 界面语言：只来自我们自己 viewer.html 里写死的属性
    if (!ok) bad.push(line);
  }
  assert.deepEqual(bad, [], "innerHTML 赋了空串、写死的图标以外的东西（观众、服务端来的字不可信）");
  const HOLES = ["outerHTML", "insertAdjacentHTML", "document.write", "createContextualFragment", "DOMParser", "parseFromString",
    "setHTMLUnsafe", "parseHTMLUnsafe", "setHTML", "srcdoc", "createRange", "execCommand", "eval(", "new Function"];
  const found = HOLES.filter((h) => JS.replace(/\beval\s+\(/g, "eval(").replace(/new\s+Function/g, "new Function").includes(h));
  assert.deepEqual(found, [], "viewer.js 用了把字当 HTML / 代码的口子");
});

test("（最怕 5）观众和服务端来的字一律当字画：每种消息的字符串字段都塞上 HTML，页面上没有一处被当成 HTML", () => {
  const X = '<img src=x onerror="alert(1)">';
  const page = hello(runViewer());
  page.push({ type: "status", state: "live", ts: T });
  page.push({ type: "alert_mode", on: false });
  page.push({ type: "comment_source", backend: "live" });
  page.click(page.el("comment-toggle"));
  page.push({ type: "caption", id: 1, ts: T, original: X + "orig", translated: X + "trans", translate_state: "ok", src_lang: "es", target_lang: "zh" });
  page.push({ type: "caption", id: 2, ts: T, original: X + "orig2", failed: true, why: X + "cwhy" });
  page.push({ type: "caption", id: 3, ts: T, original: X + "orig3", translate_state: "pending" });
  page.push({ type: "caption_update", id: 3, translated: X + "upd", translate_state: "ok" });
  page.push(alert("a1", "exact", { term: X + "term", matched: X + "matched", context: X + "ctx", context_zh: X + "zh" }));
  page.push(alert("a2", "variant", { term: X + "term2", context: X + "ctx2" }));
  page.push({ type: "alert_update", alert_id: "a2", failed: true, why: X + "awhy" });
  page.push({ type: "comment", id: "c1", user: X + "user", text: X + "text", ts: T, translated: X + "ctr", state: "translated" });
  page.push({ type: "comment", id: "c2", user: X + "user2", text: X + "text2", ts: T, state: "pending" });
  page.push({ type: "comment_update", id: "c2", translated: X + "ctr2", state: "translated" });
  page.push({ type: "incident", id: "i1", level: "warn", text: X + "inc", ts: T });
  const icons = Object.values(jsIcons());
  const htmls = [];
  let texts = "";
  const seen = new Set();
  const walk = (n) => {
    if (!n || seen.has(n)) return;
    seen.add(n);
    if (n._html) htmls.push(n._html);
    if (!n.children.length) texts += "\n" + n._text;
    n.children.forEach(walk);
  };
  Object.values(page.elements).forEach(walk);
  assert.deepEqual(htmls.filter((h) => !icons.includes(h)), [], "被当成 HTML 画的");
  for (const tag of ["orig", "trans", "orig3", "upd", "cwhy", "term", "ctx", "zh", "awhy", "user", "text", "ctr", "ctr2", "inc"]) {
    assert.ok(texts.includes(X + tag), "「" + tag + "」那一格没当字画出来");
  }
});
