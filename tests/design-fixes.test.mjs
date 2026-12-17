// 12-16 设计看图后提的几条小修里，最容易改回去的几条各钉一条（页面是 node:vm 里真跑的 web/app.js、web/flash.js，中英各一遍）：
//   第 1 条 已播时长和主播名之间的空隙靠主播名的左边距（flex 容器里空格不渲染），不靠空格；
//   第 2 条 断线（和本机后台断开）时状态条和字幕区标题下面留着最后的主播名，停了、回首页照旧清；
//   第 3 条 断线前 20 秒、这一场播上过：总灯黄；超过 20 秒红；没播上过的空心；
//   第 5 条 闪购那一格的次序：待批准、主句、截止时间、开始 / 停止那一排；闪购助手在运行时「打开」是标题行里的图标；
//   第 7 条 弹幕时间靠到最右，星盖在时间的位置（样式；几何在 tests/test_i18n_dom.py）；
//   第 14 条 弹幕留意在状态行里一律是「要留意」（黄），总灯不因它变红；红只留在列表里那一条自己身上。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop, hello, T, web } from "./desktop-page.mjs";
import { SAMPLE, st } from "./flash-fixtures.mjs";
import { RED, UID_A, STATE as GUARD_STATE } from "./guard-fixtures.mjs";

const CSS = web("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (sel) => {
  const m = new RegExp("(?:^|\\})\\s*" + sel.replace(/[.:()\[\]="*>+~#-]/g, "\\$&") + "\\s*\\{([^}]*)\\}").exec(CSS);
  assert.ok(m, "样式表里没有 " + sel);
  return m[1];
};
const hidden = (page, id) => page.el(id).classList.contains("hidden");
const has = (page, id, cls) => page.el(id).classList.contains(cls);
const mark = (page) => page.el("strip-mark").getAttribute("class");
const status = (page, state, detail = "") => page.push({ type: "status", state, detail });
const calm = (extra = {}) => st(Object.assign({ attention: [], alerts: [], app_version: "0.9.0",
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";

  test(name("第 1 条：已播时长显示着时，主播名靠左边距和它隔开（不靠空格）；没有时长就没有这个类"), () => {
    const page = loadDesktop({ lang });
    hello(page, { session_started_at: T - 4369 });
    assert.ok(has(page, "status-text", "has-elapsed"), "有已播时长：状态词上带 has-elapsed");
    assert.match(page.el("status-text").textContent, /01:12:49/);
    const margin = /margin-left:\s*(\d+)px/.exec(rule('.status-text.has-elapsed [translate="no"]'));
    assert.ok(margin && Number(margin[1]) >= 3, "主播名的左边距至少 3px");
    status(page, "idle");
    assert.ok(!has(page, "status-text", "has-elapsed"), "停了：没有时长，类也撤掉");
  });

  test(name("第 2 条：断线（和本机后台断开）时留着最后的主播名；停了、回首页、没听过的断线照旧没有"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    assert.match(page.el("status-text").textContent, /@luna_demo/);
    page.closeSocket();
    assert.match(page.el("status-text").textContent, /@luna_demo/, "断线第一段：状态条里留着");
    assert.equal(page.el("stage-handle").textContent, "@luna_demo", "字幕区标题下面留着");
    assert.ok(!hidden(page, "stage-handle"));
    page.advance(21000);
    page.reopen(false);
    assert.ok(page.body.classList.contains("offline"));
    assert.match(page.el("status-text").textContent, /@luna_demo/, "第二段也留着");
    assert.equal(page.el("stage-handle").textContent, "@luna_demo");
    page.reopen();
    hello(page);
    status(page, "idle");
    assert.doesNotMatch(page.el("status-text").textContent, /@luna_demo/, "停了：照旧清");
    assert.ok(hidden(page, "stage-handle"));
    page.closeSocket();
    assert.doesNotMatch(page.el("status-text").textContent, /@luna_demo/, "停了以后再断线：不补出主播名");
    assert.ok(hidden(page, "stage-handle"));
    // 回首页（待机）之后断线，和直接从首页断线一样没有
    const fresh = loadDesktop({ lang });
    hello(fresh, { status: { state: "idle", detail: "" } });
    fresh.closeSocket();
    assert.doesNotMatch(fresh.el("status-text").textContent, /@luna_demo/);
  });

  test(name("第 3 条：断线前 20 秒、这一场播上过的总灯是黄的，超过 20 秒红；没播上过的（首页、第一次连接中）照旧空心"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    assert.equal(mark(page), "mark on");
    page.closeSocket();
    assert.equal(mark(page), "mark warn", "断线第一段：黄");
    page.advance(10000);
    page.reopen(false);
    assert.equal(mark(page), "mark warn", "10 秒：还是黄");
    page.advance(11000);
    page.reopen(false);
    assert.equal(mark(page), "mark fail", "超过 20 秒：红");
    page.reopen();
    hello(page);
    assert.equal(mark(page), "mark on", "连回来");
    // 没播上过：首页断线、第一次连接中断线都不黄
    const home = loadDesktop({ lang });
    hello(home, { status: { state: "idle", detail: "" } });
    home.closeSocket();
    assert.equal(mark(home), "mark idle", "首页：空心");
    const first = loadDesktop({ lang });
    hello(first, { status: { state: "connecting", detail: "" } });
    first.closeSocket();
    assert.equal(mark(first), "mark idle", "第一次连接中：空心");
  });

  test(name("第 5 条：闪购那一格的次序是待批准、主句、截止时间、停止；闪购助手在运行时「打开」是标题行里的图标，没在运行是文字按钮"), () => {
    const page = loadDesktop({ lang });
    const state = calm({ approvals_pending: 2, cutoff_ms: T * 1000 + 3 * 3600 * 1000, attention: ["stuck"], stuck_count: 1 });
    hello(page, { flash_sale: state, flash_start_enabled: true });
    page.el("flash-btn").click();
    for (const id of ["flash-approve", "flash-headline", "flash-cutoff"]) assert.ok(!hidden(page, id), id + " 露着");
    assert.match(page.el("flash-cutoff").textContent, lang === "zh" ? /^截止时间：/ : /^Cutoff: /);
    assert.doesNotMatch(page.el("flash-detail").textContent, /截止时间|Cutoff/, "截止时间不再混在下面的详情里");
    assert.ok(has(page, "flash-approve", "attn") && has(page, "flash-headline", "attn"));
    // 页面上的先后：index.html 里按这个次序放（几何的先后在页面扫描里量）
    const html = web("index.html");
    const at = (id) => html.indexOf('id="' + id + '"');
    assert.ok(at("flash-approve") < at("flash-headline") && at("flash-headline") < at("flash-cutoff") && at("flash-cutoff") < at("flash-ctl"));
    // 闪购助手在运行：图标在标题行里，文字按钮收起
    assert.ok(hidden(page, "flash-open") && !hidden(page, "flash-open-icon"));
    const icon = page.el("flash-open-icon");
    // 静态的 title / aria-label 由页面的语言切换按 data-en-* 换（假页面不跑那一步）：中英都在标签上
    const tag = /<button id="flash-open-icon"[^>]*>/.exec(html)[0];
    assert.match(tag, /title="打开闪购助手" aria-label="打开闪购助手"/);
    assert.match(tag, /data-en-title="Open Flash Sale Helper" data-en-aria-label="Open Flash Sale Helper"/);
    assert.ok(icon.getAttribute("title") && icon.getAttribute("aria-label"), "带 title 和 aria-label");
    icon.click();
    assert.deepEqual(page.sent.filter((m) => m.type === "open_flash_helper"), [{ type: "open_flash_helper" }], "图标点得动");
    page.push({ type: "status", state: "offline", detail: "" });
    assert.equal(icon.disabled, true, "断线置灰");
    page.push({ type: "status", state: "live", detail: "" });
    assert.equal(icon.disabled, false);
    // 没在运行（连不上）：文字按钮
    page.push(Object.assign({ type: "flash_sale" }, { conn: "unreachable", stale: false, products: [], alerts: [], attention: [], control: null }));
    assert.ok(!hidden(page, "flash-open") && hidden(page, "flash-open-icon"), "没在运行：用文字按钮");
    // 找不到闪购助手装在哪：两颗都不出
    page.push(Object.assign({ type: "flash_sale" }, calm({ app_found: false })));
    assert.ok(hidden(page, "flash-open") && hidden(page, "flash-open-icon"));
  });

  test(name("第 7 条：弹幕时间靠到最右（头一行右边不再留星的位置），星按钮盖在时间的位置、时间用 visibility 先藏（不挪别的）"), () => {
    assert.doesNotMatch(rule(".cmt-head"), /padding-right/, "头一行右边不再让出 26px");
    assert.match(rule(".cmt-head > .cmt-time"), /margin-left:\s*auto/);
    assert.match(rule(".cmt-item:hover .cmt-head > .cmt-time, .cmt-item:focus-within .cmt-head > .cmt-time"), /visibility:\s*hidden/);
    assert.match(rule(".guard-mark-btn"), /right:\s*0/, "星的右端就是时间的右端");
  });

  test(name("第 14 条：留意在状态行里是「要留意」（黄），总灯不红；列表里那一条自己仍是红的；弹幕标题行展开也写「N 件需要留意」、灯和字黄；评论流出错仍以出错为准"), () => {
    const page = loadDesktop({ lang });
    hello(page, { guard_state: GUARD_STATE, alerts_enabled: false });
    page.push({ type: "comment_source", backend: "connected", detail: "" });
    page.push({ type: "comment", id: "c1", user: "Ana", text: "te voy a matar", ts: T + 5, translated: "te voy a matar", state: "ok",
                uid: UID_A, uid_ok: true, handle: "ana_demo", guard: RED });
    page.push({ type: "guard_event", ev: { id: "g1", kind: "comment", cat: "threat", lvl: "alert", amb: null, n: 1, accounts: [],
      window_sec: 60, first_ts: T + 5, ts: T + 5, rv: null,
      sample: { cid: "c1", user: "Ana", text: "te voy a matar", uid: UID_A, uid_src: "id", handle: "ana_demo" } } });
    page.fire(1000);
    assert.ok(!hidden(page, "guard-bar"), "留意那一条出现（时机照旧）");
    assert.ok(has(page, "guard-bar", "has-red"), "它自己的分级照旧：有红级");
    assert.ok(has(page, "guard-bar", "cond-attn") && !has(page, "guard-bar", "cond-fail"), "状态行里那一条是要留意（黄），不是出问题（红）");
    assert.notEqual(mark(page), "mark fail", "总灯不因它变红");
    const row = page.el("comment-list").querySelectorAll(".cmt-item")[0];
    assert.ok(row.cls.includes("guard-alert"), "列表里那一条仍是红标签、红左边线");
    // 展开着（没收起）也写：N 件需要留意，灯和字黄
    assert.ok(!has(page, "comment-panel", "collapsed"));
    assert.equal(page.el("comment-head-state").textContent, lang === "zh" ? "1 件需要留意" : "1 to review");
    assert.ok(has(page, "comment-head-state", "is-warn"), "字黄");
    assert.ok(page.el("comment-lamp").cls.includes("warn"), "灯黄");
    assert.equal(page.el("comment-tab-review-n").textContent, "1", "「留意」带数字");
    // 评论流出错：仍以出错为准
    page.push({ type: "comment_source", backend: "error", detail: "boom" });
    assert.equal(page.el("comment-head-state").textContent, lang === "zh" ? "未连接" : "Not connected");
    assert.ok(page.el("comment-lamp").cls.includes("fail"));
  });
}
