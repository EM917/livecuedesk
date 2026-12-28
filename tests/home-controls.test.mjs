// 首页新结构的「最怕」第 1 条：逐个控件对（照 step9-ui/step3-work/首页控件全表.md 的 86 行，测试名里的 #N 就是那张表的编号）。
//
// 每个控件：在新位置找得到；打开它所在的卡片 / 行以后它和它的祖先都没 hidden（祖先 = index.html 里的嵌套 + 页面脚本挪过的真位置，
// 见 tests/home-helpers.mjs）；点它（或改它的值）发出原来那条消息，或做原来那件本地的事。
// 控件全表里标了「直播时也在」的，直播画面上再测一遍（测试名带「直播」）。
// 动态生成的控件（16 个）按类型各挑代表：状态行的、自检行的、持续提示的、列表里的各一份。
// 页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs），中文、英文两种界面各跑一遍（和语言无关的只跑一遍）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { LANG_NOT_SAVED, langNotSavedBanner, web } from "./desktop-page.mjs";
import {
  DISK, homePage, loadDesktop, ROOM, T, calm, flashIdle, GUARD_STATE, GUARD_UID, GUARD_ENTRY, SELFCHECK, HEAD, AREA,
  open, expanded, press, sentOf, shown, assertShown, hiddenNow, chain, staticParentOf,
} from "./home-helpers.mjs";

function row(n, title, fn, { once = false } = {}) {
  for (const lang of once ? ["zh"] : ["zh", "en"]) {
    test("#" + n + " " + title + (once ? "" : "（" + lang + "）"), () => fn(lang, (zh, en) => (lang === "en" ? en : zh)));
  }
}
const has = (page, id, cls) => page.el(id).classList.contains(cls);
const toLive = (page) => page.push({ type: "status", state: "live", detail: "" });
const toIdle = (page) => page.push({ type: "status", state: "idle", detail: "" });
const change = (page, id, value) => { const el = page.el(id); el.value = value; el.fire("change"); };
const tick = (page, id, on) => { const el = page.el(id); el.checked = on; el.fire("change"); };
const push = (page, state) => page.push(Object.assign({ type: "flash_sale" }, state));
const byTag = (el, tag) => el.descendants().filter((n) => n.tagName === tag.toUpperCase());
const live = (lang, extra = {}) => homePage(lang, extra, { live: true });
const ARM_ID = /^[0-9a-f]{16}$/;
const inChain = (page, id, ancestor) => assert.ok(chain(page, id).includes(ancestor), "#" + id + " 应该在 #" + ancestor + " 里：" + chain(page, id).join(" < "));

// =====================================================================================================================
// 状态条（#1–#5）
// =====================================================================================================================
for (const [n, code] of [[1, "zh"], [2, "en"]]) {
  row(n, "#lang-quick-" + code + " 状态条最右：点了发 set_ui_lang " + code, () => {
    const page = homePage(code === "zh" ? "en" : "zh");           // 点的得是「另一种」：点已按下的那颗不发
    inChain(page, "lang-quick-" + code, "strip");
    assertShown(page, "lang-quick-" + code);
    page.el("lang-quick-" + code).click();
    assert.deepEqual(sentOf(page, "set_ui_lang"), [{ type: "set_ui_lang", value: code }]);
  }, { once: true });
}

const alertMsg = (id, tier) => ({ type: "alert", alert_id: id, term: "cura", tier, ts: T, matched: "cura", session: "s1", context: "esto cura" });

row(3, "#alert-btn 报警小格：首页有上一场没清的报警才露，点开整列面板；直播中展开停靠栏那一格", (lang) => {
  const page = live(lang, { alerts_enabled: true });
  inChain(page, "alert-btn", "strip");
  page.push(alertMsg("a1", "exact"));
  assertShown(page, "alert-btn");
  const was = has(page, "alert-panel", "open");
  page.el("alert-btn").click();
  assert.notEqual(has(page, "alert-panel", "open"), was, "直播中：点它切换停靠栏里报警那一格的展开");
  toIdle(page);
  assertShown(page, "alert-btn");
  page.el("alert-btn").click();
  assert.ok(has(page, "dock", "home-sheet") && has(page, "dock", "sheet-alerts"), "首页：整列面板");
  assert.equal(page.el("alert-btn").getAttribute("aria-expanded"), "true");
});

row(4, "#flash-btn 闪购小格：首页的位置由闪购卡片代替（点它 = 选中闪购卡片、发 flash_find）；直播中点它展开停靠栏那一格", (lang) => {
  const page = homePage(lang);
  inChain(page, "flash-btn", "strip");
  assert.ok(!expanded(page, "flash"));
  page.el("flash-btn").click();
  assert.ok(expanded(page, "flash"), "首页点小格 = 选中闪购卡片");
  assertShown(page, "flash-panel");
  assert.equal(sentOf(page, "flash_find").length, 1);
  const lv = live(lang);
  lv.el("flash-btn").click();
  assert.ok(has(lv, "flash-cell", "open") && !hiddenNow(lv, "flash-panel"), "直播中：展开停靠栏那一格");
  assertShown(lv, "flash-panel");
});

row(5, "#share-btn 手机小格：首页由手机同看卡片代替（点它 = 选中卡片）；直播中点它开整列面板", (lang) => {
  const page = homePage(lang);
  inChain(page, "share-btn", "strip");
  page.el("share-btn").click();
  assert.ok(expanded(page, "share"), "首页点小格 = 选中手机同看卡片");
  assertShown(page, "share-panel");
  const lv = live(lang);
  assert.ok(hiddenNow(lv, "share-panel"), "直播中开着之前：整列面板关着");
  lv.el("share-btn").click();
  assertShown(lv, "share-panel");
  assert.ok(has(lv, "share-panel", "sheet") && has(lv, "share-panel", "popover"), "直播中是整列面板");
  assert.equal(lv.el("share-btn").getAttribute("aria-expanded"), "true");
});

// =====================================================================================================================
// 状态行（#6–#17，位置原样不动）
// =====================================================================================================================
const UPDATE = { version: "1.3.0", can_auto: true, url: "https://example.invalid/notes" };

row(6, "#cond-toggle 状态行右上角：有不止一条时露，点了本地展开 / 收起，不发消息", (lang) => {
  const page = homePage(lang, { update: UPDATE, glossary_migration: { count: 3 } });
  inChain(page, "cond-toggle", "conditions");
  assertShown(page, "cond-toggle");
  const before = page.el("cond-toggle").getAttribute("aria-expanded");
  const n = page.sent.length;
  const said = () => [page.el("cond-toggle-text").textContent, page.el("cond-toggle").title, page.el("cond-toggle").getAttribute("aria-label")];
  const more = lang === "en" ? "1 more" : "另有 1 条";
  assert.deepEqual(said(), [more, more, more]);
  page.el("cond-toggle").click();
  assert.notEqual(page.el("cond-toggle").getAttribute("aria-expanded"), before);
  assert.deepEqual(said(), [more, more, more], "展开以后字不变，只转箭头");
  assert.ok(page.el("conditions").classList.contains("open"));
  assert.equal(page.sent.length, n, "只是本地切换");
  // 展开着变回只剩一条：和收着时一样不画右边那个箭头；再来一条仍是展开的
  page.push({ type: "glossary_migration", stage: "done", result: { total: 1, failed: 0, backup: "demo.bak" } });
  assert.ok(!page.el("conditions").classList.contains("open") && !page.el("conditions").classList.contains("has-label"));
  page.push({ type: "glossary_migration", stage: "available", count: 2 });
  assert.ok(page.el("conditions").classList.contains("open"));
  assert.deepEqual(said(), [more, more, more]);
});

row(7, "#migrate-btn 迁移旧词表：点了发 migrate_glossary，回包 plan 后问一下，答是再发 confirm:true", (lang) => {
  const page = homePage(lang, { glossary_migration: { count: 3 } }, { page: { confirmAnswer: true } });
  inChain(page, "migrate-btn", "migrate-bar");
  assertShown(page, "migrate-btn");
  page.el("migrate-btn").click();
  assert.deepEqual(sentOf(page, "migrate_glossary"), [{ type: "migrate_glossary" }]);
  assert.ok(page.el("migrate-btn").disabled, "点了先置灰");
  page.push({ type: "glossary_migration", stage: "plan", entries: [{ display: "hola", streamer: "luna_demo" }] });
  assert.equal(page.confirms.length, 1);
  assert.deepEqual(sentOf(page, "migrate_glossary").pop(), { type: "migrate_glossary", confirm: true });
});

row(8, "#update-btn 更新：首页点一下发 apply_update", (lang) => {
  const page = homePage(lang, { update: UPDATE });
  inChain(page, "update-btn", "update-bar");
  assertShown(page, "update-btn");
  page.el("update-btn").click();
  assert.deepEqual(sentOf(page, "apply_update"), [{ type: "apply_update" }]);
});

row(9, "#update-link 更新说明：指向新版本说明页；不能自动更新时变成「下载」按钮样式", (lang, L) => {
  const page = homePage(lang, { update: UPDATE });
  assertShown(page, "update-link");
  assert.equal(page.el("update-link").href, UPDATE.url);
  assert.equal(page.el("update-link").textContent, L("更新说明", "Release Notes"));
  const zip = homePage(lang, { update: Object.assign({}, UPDATE, { can_auto: false }) });
  assert.equal(zip.el("update-link").className, "btn primary");
  assert.equal(zip.el("update-link").textContent, L("下载", "Download"));
  assert.ok(hiddenNow(zip, "update-btn"), "ZIP 安装没有「更新」");
});

row(10, ".update-zip-note a（动态）安装说明：只在不能自动更新时才有，指向仓库说明页", (lang) => {
  const page = homePage(lang, { update: Object.assign({}, UPDATE, { can_auto: false }) });
  const note = page.el("update-bar").querySelector(".update-zip-note");
  assert.ok(note, "不能自动更新：多出一行说明");
  const a = byTag(note, "a")[0];
  assert.ok(a, "里面有链接");
  assert.match(a.href, /updating-zip/);
  assert.ok(shown(page, "update-bar"));
  assert.equal(homePage(lang, { update: UPDATE }).el("update-bar").querySelector(".update-zip-note"), null, "能自动更新就没有");
});

row(11, "#fix-command-copy 复制：状态消息带命令才有，收在横幅的「详情」最后；点了写「按 ⌘C 复制」（页面里没有剪贴板），Windows 写 Ctrl+C", (lang, L) => {
  const page = homePage(lang);
  assert.ok(hiddenNow(page, "fix-command"), "没有命令时整条藏着");
  page.push({ type: "status", state: "error", detail: "demo problem\nstep", command: "xattr -dr demo ~/demo" });
  const rest = page.el("status-banner").querySelector(".banner-rest");
  assert.equal(rest.children[rest.children.length - 1].id, "fix-command", "命令紧跟在详情最后一行下面");
  assert.ok(rest.classList.contains("hidden"), "默认收着");
  page.el("status-banner").querySelector(".banner-more").click();
  assert.ok(!rest.classList.contains("hidden"));
  assertShown(page, "fix-command-copy");
  inChain(page, "fix-command-copy", "fix-command");
  for (const [platform, text] of [["MacIntel", L("按 ⌘C 复制", "Press ⌘C to Copy")], ["Win32", L("按 Ctrl+C 复制", "Press Ctrl+C to Copy")]]) {
    page.sandbox.navigator.platform = platform;
    page.el("fix-command-copy").click();
    assert.equal(page.el("fix-command-copy").textContent, text);
  }
  assert.equal(page.sent.filter((m) => m.type !== "hello").length, 0, "本地的事，不发消息");
  page.push({ type: "status", state: "idle", detail: "demo problem\nstep" });
  assert.ok(hiddenNow(page, "fix-command"), "下一条不带命令：收起");
  page.push({ type: "status", state: "error", detail: "", command: "xattr -dr demo ~/demo" });
  assertShown(page, "fix-command-copy");
});

row(11.5, "状态横幅的 tone：只管灯的颜色，下一条不带的照旧按状态定", (lang) => {
  const page = homePage(lang);
  const cls = () => ["tone-ok", "tone-attn", "cond-info", "cond-attn", "cond-fail"].filter((c) => page.el("status-banner").classList.contains(c));
  page.push({ type: "status", state: "idle", detail: "a", tone: "ok" });
  assert.deepEqual(cls(), ["tone-ok", "cond-info"], "办成了：绿，次序同普通的一条");
  page.push({ type: "status", state: "idle", detail: "b", tone: "attn" });
  assert.deepEqual(cls(), ["tone-attn", "cond-attn"]);
  page.push({ type: "status", state: "idle", detail: "c" });
  assert.deepEqual(cls(), ["cond-info"]);
});

row(9, "更新条、迁移旧词表条的主行逐字；直播中等第二下时更新条换成监听会怎样；主行都是普通字，不是出问题的一条", (lang, L) => {
  const page = homePage(lang, { update: UPDATE, glossary_migration: { count: 3 } });
  assert.equal(page.el("update-text").textContent, L("新版本 1.3.0", "Version 1.3.0 available"));
  assert.equal(page.el("migrate-text").textContent, L("3 个条目属于其他主播", "3 entries belong to other streamers"));
  page.push({ type: "glossary_migration", stage: "available", count: 1 });
  assert.equal(page.el("migrate-text").textContent, L("1 个条目属于其他主播", "1 entry belongs to another streamer"));
  for (const id of ["update-bar", "migrate-bar"]) assert.ok(has(page, id, "cond-info") && has(page, id, "update-bar"), id);
  const lv = live(lang, { update: UPDATE });
  lv.push({ type: "updating" });                                  // 更新在进行：直播中也露着
  lv.push({ type: "update_aborted" });
  lv.el("update-btn").click();
  assert.equal(lv.el("update-text").textContent, L("更新时暂停监听，完成后恢复", "Monitoring pauses, then resumes after the update"));
  lv.fire(6000);
  assert.equal(lv.el("update-text").textContent, L("新版本 1.3.0", "Version 1.3.0 available"));
});

row(11.6, "#app-version 悬停：很多天没查到更新时，最近一次的原因接在「检查更新」后面", (lang, L) => {
  const plain = L("检查更新", "Check for Updates");
  const page = homePage(lang, { update_check: { note: "N days", detail: "last" } });
  assert.match(page.el("app-version").textContent, / · N days$/);
  assert.equal(page.el("app-version").title, plain + "\nlast");
  page.push({ type: "config", update_check: null });
  assert.equal(page.el("app-version").title, plain);
});

const FOUR = "one\ntwo\nthree\nfour";
const restShown = (page, id, cls) => !page.el(id).querySelector(cls).classList.contains("hidden");
row(12, ".banner-more（动态，状态横幅）详情：点了展开、再点收起", (lang) => {
  const page = homePage(lang);
  page.push({ type: "status", state: "error", detail: FOUR });
  const more = page.el("status-banner").querySelector(".banner-more");
  assert.ok(more, "有第二行才有");
  assert.ok(!restShown(page, "status-banner", ".banner-rest"));
  more.click();
  assert.ok(restShown(page, "status-banner", ".banner-rest"), "展开");
  more.click();
  assert.ok(!restShown(page, "status-banner", ".banner-rest"), "再点收起");
});

row(13, ".banner-path .btn（动态）路径行的复制：status 带 paths 才有，点了本地复制", (lang, L) => {
  const page = homePage(lang);
  page.push({ type: "status", state: "error", detail: "demo\nneeds access", paths: ["/opt/demo/bin/python3.13"] });
  const btn = page.el("status-banner").querySelector(".banner-path").querySelector(".btn");
  assert.ok(btn, "路径行里有复制按钮");
  page.sandbox.navigator.platform = "MacIntel";
  btn.click();
  assert.equal(btn.textContent, L("按 ⌘C 复制", "Press ⌘C to Copy"));
  assert.equal(page.sent.filter((m) => m.type !== "hello").length, 0);
});

const INCIDENT = { type: "incident", id: "login-unreadable", level: "warn", ts: 1 };
row(14, ".banner-more（动态，持续提示里）详情：有第二行才有，点了展开", (lang) => {
  const page = homePage(lang);
  page.push(Object.assign({ text: FOUR }, INCIDENT));
  const more = page.el("incident-bar").querySelector(".banner-more");
  assert.ok(more);
  assert.equal(more.getAttribute("aria-expanded"), "false");
  more.click();
  assert.equal(more.getAttribute("aria-expanded"), "true");
  assert.ok(restShown(page, "incident-bar", ".incident-rest"));
});

row(15, ".incident-close（动态，×）：点了发 dismiss_incident id、ts", (lang) => {
  const page = homePage(lang);
  page.push(Object.assign({ text: "demo" }, INCIDENT));
  const x = page.el("incident-bar").querySelector(".incident-close");
  assert.ok(x);
  x.click();
  assert.deepEqual(sentOf(page, "dismiss_incident"), [{ type: "dismiss_incident", id: "login-unreadable", ts: 1 }]);
});

row(16, ".incident-recheck（动态）重新检查：点了发 recheck_browser_login", (lang) => {
  const page = homePage(lang);
  page.push(Object.assign({ text: "demo\nstep", recheck: true }, INCIDENT));
  const b = page.el("incident-bar").querySelector(".incident-recheck");
  assert.ok(b);
  b.click();
  assert.equal(sentOf(page, "recheck_browser_login").length, 1);
});

row(17, ".incident-fda（动态，三种）：按钮接在 fda 给的那一行后面，点了只发类型", (lang) => {
  const page = homePage(lang);
  const text = ["head", "1. settings step", "2. python step", "“/opt/demo/bin/python3.13”", "terminal step", "3. quit"].join("\n");
  page.push(Object.assign({ text, recheck: true, fda: { settings: "1. settings step", python: "2. python step", terminal: "terminal step" } }, INCIDENT));
  const btns = page.el("incident-bar").querySelectorAll(".incident-fda");
  assert.equal(btns.length, 3);
  btns.forEach((b) => b.click());
  assert.deepEqual(page.sent.filter((m) => /^(open_fda_settings|reveal_python|reveal_terminal)$/.test(m.type)),
    [{ type: "open_fda_settings" }, { type: "reveal_python" }, { type: "reveal_terminal" }]);
});

// =====================================================================================================================
// 字幕译成、清空字幕（#18–#20）：首页在新位置，直播时也在（同一份元素挪过去）
// =====================================================================================================================
row(18, "#target-lang 字幕译成：首页在字幕卡片展开区最上面，直播时在字幕区标题行；改了发 set_target", (lang) => {
  const page = homePage(lang);
  open(page, "captions");
  assertShown(page, "target-lang");
  assert.equal(page.el("target-lang-wrap").parentNode.id, "engine-body");
  assert.ok(!chain(page, "target-lang").includes("stage-head"));
  change(page, "target-lang", "es");
  assert.deepEqual(sentOf(page, "set_target"), [{ type: "set_target", value: "es" }]);
  toLive(page);
  assert.equal(page.el("target-lang-wrap").parentNode.id, "stage-head", "直播中挪到字幕区标题行");
  assertShown(page, "target-lang");
  change(page, "target-lang", "en");
  assert.deepEqual(sentOf(page, "set_target").pop(), { type: "set_target", value: "en" });
});

row(19, "#target-hint-switch 就地提示里的切换按钮：选了另一种界面语言的文字才弹，点了发 set_ui_lang", (lang) => {
  const other = lang === "zh" ? "en" : "zh";
  const page = homePage(lang);
  open(page, "captions");
  change(page, "target-lang", lang === "zh" ? "en" : "zh-CN");
  assertShown(page, "target-hint-switch");
  inChain(page, "target-hint-switch", "target-lang-wrap");
  page.el("target-hint-switch").click();
  assert.deepEqual(sentOf(page, "set_ui_lang"), [{ type: "set_ui_lang", value: other }]);
  // 直播中同一个按钮还在（切界面语言唯一的入口）
  const lv = live(lang);
  change(lv, "target-lang", lang === "zh" ? "en" : "zh-CN");
  assert.equal(lv.el("target-lang-wrap").parentNode.id, "stage-head");
  assertShown(lv, "target-hint-switch");
  lv.el("target-hint-switch").click();
  assert.deepEqual(sentOf(lv, "set_ui_lang"), [{ type: "set_ui_lang", value: other }]);
});

const cap = (id, extra = {}) => Object.assign({ type: "caption", id, ts: T, original: "hola " + id, translated: "你好 " + id,
  translate_state: "ok", src_lang: "es", target_lang: "zh-CN", asr_ms: 1100, e2e_ms: 2300 }, extra);

row(20, "#clear-btn 清空字幕：首页（有上一场字幕时）在「上一场字幕」标题行右边，直播时在字幕区标题行；点两下才清、发 clear_history", (lang) => {
  const page = live(lang);
  page.push(cap(1));
  assert.equal(page.el("clear-btn").parentNode.id, "stage-head");
  assertShown(page, "clear-btn");
  toIdle(page);
  assert.equal(page.el("clear-btn").parentNode.id, "prev-caps-head", "回首页：挪到上一场字幕标题行");
  assertShown(page, "clear-btn");
  assertShown(page, "prev-caps-title");
  page.el("clear-btn").click();
  assert.equal(sentOf(page, "clear_history").length, 0, "第一下只武装");
  assert.equal(page.el("clear-btn").dataset.confirm, "1");
  page.el("clear-btn").click();
  assert.deepEqual(sentOf(page, "clear_history"), [{ type: "clear_history", kind: "captions" }]);
  // 直播中同样两下确认
  const lv = live(lang);
  lv.push(cap(1));
  lv.el("clear-btn").click();
  lv.el("clear-btn").click();
  assert.deepEqual(sentOf(lv, "clear_history"), [{ type: "clear_history", kind: "captions" }]);
});

// =====================================================================================================================
// 取景框（#21–#28）和最近直播间（#29、#30）
// =====================================================================================================================
row(21, "#input-help-btn 输入说明 ⓘ：在取景框标题旁，点了本地展开 / 收起 #input-help", (lang) => {
  const page = homePage(lang);
  inChain(page, "input-help-btn", "field-frame");
  assertShown(page, "input-help-btn");
  assert.ok(hiddenNow(page, "input-help"));
  page.el("input-help-btn").click();
  assert.equal(page.el("input-help-btn").getAttribute("aria-expanded"), "true");
  assertShown(page, "input-help");
  page.el("input-help-btn").click();
  assert.ok(hiddenNow(page, "input-help"));
  assert.equal(page.sent.filter((m) => m.type !== "hello").length, 0);
});

row(22, "#room-input 地址输入框：在取景框里；输入清错误提示；回车 = 开始", (lang) => {
  const page = homePage(lang);
  inChain(page, "room-input", "field-frame");
  assertShown(page, "room-input");
  page.el("room-input").value = "not a link";
  page.el("start-btn").click();
  assert.ok(!hiddenNow(page, "room-input-error"), "认不出：写提示");
  assert.equal(page.el("room-input").getAttribute("aria-invalid"), "true");
  page.el("room-input").value = "not a link!";
  page.el("room-input").fire("input");
  assert.ok(hiddenNow(page, "room-input-error"), "输入时清掉提示");
  page.el("room-input").value = ROOM;
  press(page, "room-input", "Enter");
  assert.equal(sentOf(page, "start").length, 1, "回车触发开始");
  assert.equal(sentOf(page, "start")[0].url, ROOM);
});

row(23, "#start-btn 开始翻译：在取景框里；点了发 start（url、source、alerts、brand），并记住 roomUrl", (lang) => {
  const page = homePage(lang);
  inChain(page, "start-btn", "field-frame");
  assertShown(page, "start-btn");
  page.el("room-input").value = ROOM;
  page.el("start-btn").click();
  assert.deepEqual(sentOf(page, "start"), [{ type: "start", url: ROOM, source: sentOf(page, "start")[0].source, alerts: false, brand: "" }]);
  assert.equal(page.store.get("roomUrl"), ROOM);
});

row(24, "#asr-model-hint-btn 下载：在取景框里，自检「语音识别」那一行带 action 才露，点了发 download_asr_model", (lang) => {
  const asr = { name: "Speech Recognition", level: "warn", detail: "model not downloaded", fix: "Download it.", action: "download_asr_model", size_mb: 3100, busy: false };
  const page = homePage(lang, { selfcheck: { summary: { fail: 0, warn: 1, total: 1 }, checks: [asr] } });
  inChain(page, "asr-model-hint-btn", "field-frame");
  assertShown(page, "asr-model-hint-btn");
  page.el("asr-model-hint-btn").click();
  assert.deepEqual(sentOf(page, "download_asr_model"), [{ type: "download_asr_model" }]);
  assert.ok(page.el("asr-model-hint-btn").disabled, "点了马上灰");
});

row(25, "#source-lang 主播语言：在取景框里；开始时随 start.source 发出，并记住 sourceLang", (lang) => {
  const page = homePage(lang);
  inChain(page, "source-lang", "field-frame");
  assertShown(page, "source-lang");
  change(page, "source-lang", "pt");
  assert.equal(sentOf(page, "start").length, 0, "改它不直接发");
  page.el("room-input").value = ROOM;
  page.el("start-btn").click();
  assert.equal(sentOf(page, "start")[0].source, "pt");
  assert.equal(page.store.get("sourceLang"), "pt");
});

row(26, "#brand-select 本场品牌：在取景框里；点开发 refresh_brands；开始时随 start.brand 发出", (lang) => {
  const page = homePage(lang);
  inChain(page, "brand-select", "field-frame");
  assertShown(page, "brand-select");
  page.el("brand-select").fire("focus");
  assert.ok(sentOf(page, "refresh_brands").length >= 1);
  assert.ok(page.el("brand-select").options.some((o) => o.value === "lumaflor"), "品牌选项动态建");
  change(page, "brand-select", "lumaflor");
  page.el("room-input").value = ROOM;
  page.el("start-btn").click();
  assert.equal(sentOf(page, "start")[0].brand, "lumaflor");
});

row(27, "#brands-dir-btn 打开 brands 文件夹（图标）：在取景框里，发 open_brands_dir", (lang) => {
  const page = homePage(lang);
  inChain(page, "brands-dir-btn", "field-frame");
  assertShown(page, "brands-dir-btn");
  page.el("brands-dir-btn").click();
  assert.deepEqual(sentOf(page, "open_brands_dir"), [{ type: "open_brands_dir" }]);
});

row(28, "#brand-hint-open 添加：没有可选品牌时「品牌词表 未配置」那一行才露，发 open_brands_dir", (lang) => {
  const page = homePage(lang, { brand_options: [] });
  inChain(page, "brand-hint-open", "brand-empty-hint");
  inChain(page, "brand-hint-open", "field-frame");
  assertShown(page, "brand-hint-open");
  page.el("brand-hint-open").click();
  assert.deepEqual(sentOf(page, "open_brands_dir"), [{ type: "open_brands_dir" }]);
  assert.ok(hiddenNow(homePage(lang), "brand-empty-hint"), "有品牌时不露");
});

row(29, "#recent-clear 清空：两下确认，第二下发 clear_recent_rooms", (lang) => {
  const page = homePage(lang);
  inChain(page, "recent-clear", "recent-rooms");
  assertShown(page, "recent-clear");
  page.el("recent-clear").click();
  assert.equal(sentOf(page, "clear_recent_rooms").length, 0);
  page.el("recent-clear").click();
  assert.deepEqual(sentOf(page, "clear_recent_rooms"), [{ type: "clear_recent_rooms" }]);
});

row(30, ".recent-chip（动态）最近直播间的主播：账号等宽字，点了填地址并发 start", (lang) => {
  const page = homePage(lang);
  const chips = page.el("recent-list").querySelectorAll(".recent-chip");
  assert.equal(chips.length, 2);
  assert.ok(chips[0].classList.contains("handle"), "账号用等宽字");
  assertShown(page, "recent-list");
  chips[0].click();
  assert.equal(sentOf(page, "start").length, 1);
  assert.equal(sentOf(page, "start")[0].url, ROOM);
});

// =====================================================================================================================
// 记录与系统：启动自检（#31–#34）
// =====================================================================================================================
const BROWSER_ROW = { name: "Browser Login", level: "warn", detail: "no sign-in", fix: "1. settings step\n2. python step", recheck: true,
  fda: { settings: "1. settings step", python: "2. python step" } };
const ASR_ROW = { name: "Speech Recognition", level: "warn", detail: "model not downloaded", fix: "", state: "Not downloaded · 3.1 GB", more: "Download it.", action: "download_asr_model", size_mb: 3100, busy: false };
const CHECKS = (rows) => ({ summary: { fail: 0, warn: rows.length, total: rows.length }, checks: rows });

row(31, "#sc-head 启动自检：记录与系统第 1 行，点了本地展开 / 收起 #sc-list", (lang) => {
  const page = homePage(lang, { selfcheck: SELFCHECK(0, 1) });
  inChain(page, "sc-head", "records");
  assertShown(page, "sc-head");
  assert.ok(!expanded(page, "selfcheck"), "只有提醒：不自己展开");
  open(page, "selfcheck");
  assertShown(page, "sc-list");
  page.el("sc-head").click();
  assert.ok(hiddenNow(page, "sc-list"));
  assert.equal(page.sent.filter((m) => m.type !== "hello").length, 0);
});

row(32, ".sc-fda（动态）自检里的完全磁盘访问按钮：展开启动自检后可点，只发类型", (lang) => {
  const page = homePage(lang, { selfcheck: CHECKS([BROWSER_ROW]) });
  open(page, "selfcheck");
  const btns = page.el("sc-list").querySelectorAll(".sc-fda");
  assert.equal(btns.length, 2);
  assertShown(page, "sc-list");
  btns.forEach((b) => b.click());
  assert.deepEqual(page.sent.filter((m) => /^(open_fda_settings|reveal_python)$/.test(m.type)), [{ type: "open_fda_settings" }, { type: "reveal_python" }]);
});

row(33, ".sc-recheck（动态）自检里的「重新检查」：点了发 recheck_browser_login", (lang) => {
  const page = homePage(lang, { selfcheck: CHECKS([BROWSER_ROW]) });
  open(page, "selfcheck");
  const b = page.el("sc-list").querySelector(".sc-recheck");
  assert.ok(b);
  b.click();
  assert.equal(sentOf(page, "recheck_browser_login").length, 1);
});

row(34, ".sc-action（动态）自检里的「下载」：点了发 download_asr_model，这颗撤掉、#24 变灰", (lang) => {
  const page = homePage(lang, { selfcheck: CHECKS([ASR_ROW]) });
  open(page, "selfcheck");
  const b = page.el("sc-list").querySelector(".sc-action");
  assert.ok(b);
  b.click();
  assert.deepEqual(sentOf(page, "download_asr_model"), [{ type: "download_asr_model" }]);
  assert.equal(page.el("sc-list").querySelector(".sc-action"), null, "点不了第二次");
  assert.ok(page.el("asr-model-hint-btn").disabled, "首页那颗灰了");
});

// =====================================================================================================================
// 模块卡片：字幕（#35–#39）
// =====================================================================================================================
row(35, "#engine-head 字幕卡片：点开展开翻译引擎那一块，再点收起；收着时展开区藏着", (lang) => {
  const page = homePage(lang);
  inChain(page, "engine-head", "tiles");
  assertShown(page, "engine-head");
  assert.ok(hiddenNow(page, "engine-body"), "收着");
  assert.ok(!shown(page, "engine-select"));
  page.el("engine-head").click();
  assert.equal(page.el("engine-head").getAttribute("aria-expanded"), "true");
  assertShown(page, "engine-body");
  assert.ok(has(page, "engine-head", "sel"));
  page.el("engine-head").click();
  assert.ok(hiddenNow(page, "engine-body") && !has(page, "engine-head", "sel"));
});

row(36, "#engine-select 引擎下拉：展开后看得见；选需要密钥的才露密钥框、选 Claude 才露工作区框", (lang) => {
  const page = homePage(lang);
  open(page, "captions");
  inChain(page, "engine-select", "engine-body");
  assertShown(page, "engine-select");
  change(page, "engine-select", "hymt2");
  assert.ok(hiddenNow(page, "engine-key"), "本地引擎：没有密钥框");
  change(page, "engine-select", "deepl");
  assertShown(page, "engine-key");
  assert.ok(hiddenNow(page, "engine-workspace-row"));
  change(page, "engine-select", "claude");
  assertShown(page, "engine-key");
  assertShown(page, "engine-workspace");
  assert.equal(page.sent.filter((m) => m.type === "set_engine").length, 0, "改下拉本身不发");
});

row(37, "#engine-key 密钥框：保存发 set_engine 带着框里的密钥，发完清空；卡片收起再展开，没保存的字还在", (lang) => {
  const page = homePage(lang);
  open(page, "captions");
  change(page, "engine-select", "deepl");
  assertShown(page, "engine-key");
  assert.match(page.el("engine-key").placeholder, /…abcd/, "已存过：显示尾四位");
  page.el("engine-key").value = "demo-key-123";
  page.el("engine-head").click();
  assert.ok(hiddenNow(page, "engine-body"));
  page.el("engine-head").click();
  assert.equal(page.el("engine-key").value, "demo-key-123", "收起再展开：框里没保存的字还在");
  page.el("engine-save").click();
  assert.deepEqual(sentOf(page, "set_engine"), [{ type: "set_engine", engine: "deepl", api_key: "demo-key-123" }]);
  assert.equal(page.el("engine-key").value, "", "保存后立刻清空");
});

row(38, "#engine-workspace 工作区 ID：只在选 Claude 时露；保存带 workspace_id；格式不对本地先拦、不发、不清密钥框", (lang) => {
  const page = homePage(lang);
  open(page, "captions");
  change(page, "engine-select", "claude");
  assertShown(page, "engine-workspace");
  inChain(page, "engine-workspace", "engine-workspace-row");
  page.el("engine-key").value = "demo-claude-key";
  page.el("engine-workspace").value = "wrong";
  page.el("engine-save").click();
  assert.equal(sentOf(page, "set_engine").length, 0, "格式不对：不发");
  assert.equal(page.el("engine-key").value, "demo-claude-key", "也不清密钥框");
  page.el("engine-workspace").value = "wrkspc_01Abc";
  page.el("engine-save").click();
  assert.deepEqual(sentOf(page, "set_engine"), [{ type: "set_engine", engine: "claude", api_key: "demo-claude-key", workspace_id: "wrkspc_01Abc" }]);
});

row(39, "#engine-save 保存：发 set_engine {engine, api_key}；点后自己灰着一阵、写「保存中」", (lang, L) => {
  const page = homePage(lang);
  open(page, "captions");
  inChain(page, "engine-save", "engine-body");
  assertShown(page, "engine-save");
  change(page, "engine-select", "hymt2");
  page.el("engine-save").click();
  assert.deepEqual(sentOf(page, "set_engine"), [{ type: "set_engine", engine: "hymt2", api_key: null }]);
  assert.ok(page.el("engine-save").disabled);
  assert.equal(page.el("engine-save").textContent, L("保存中", "Saving…"));
  page.fire(2500);
  assert.ok(!page.el("engine-save").disabled);
});

// =====================================================================================================================
// 模块卡片：违禁词报警（#40、#41）
// =====================================================================================================================
row(40, "#watch-head 违禁词报警卡片：点开展开 #watch-body，默认收着、不自己展开", (lang) => {
  const page = homePage(lang);
  inChain(page, "watch-head", "tiles");
  assertShown(page, "watch-head");
  assert.ok(hiddenNow(page, "watch-body") && !expanded(page, "watch"));
  open(page, "watch");
  assertShown(page, "watch-body");
});

row(40, "「违禁词表」那一行：没读到前是灰点；有词写条数、绿点；一条都没有是红点并写明不会报警", (lang, t) => {
  const page = homePage(lang);
  open(page, "watch");
  const shows = (count, value, lamp) => {
    page.push({ type: "watchlist", count });
    assert.equal(page.el("watch-list-value").textContent, value);
    assert.equal(page.el("watch-list-lamp").className, lamp);
  };
  assert.equal(page.el("watch-list-lamp").className, "lamp", "词表条数还没到：灰点，不先报红");
  shows(53, t("53 个词条", "53 terms"), "lamp on");
  shows(0, t("无可用词条，不会报警", "No usable terms. No alerts will show."), "lamp fail");
  assert.equal(page.el("watch-list-sr").textContent, t("（异常）", " (issue)"));
});

// 设置里字固定的四对详情：默认收着，点一下展开、再点收起，按钮的字不变
row(40, "设置里的详情：品牌词表、弹幕留意、发给 Anthropic 的内容、违禁词表都默认收着，点得开", (lang) => {
  const page = homePage(lang, { brand_options: [] });
  open(page, "guard");
  change(page, "guard-backend", "claude");
  for (const name of ["brand-hint", "guard", "guard-privacy"]) {
    const more = page.el(name + "-more");
    assertShown(page, name + "-more");
    assert.ok(hiddenNow(page, name + "-detail"), name + " 默认收着");
    const word = more.textContent;
    more.click();
    assertShown(page, name + "-detail");
    assert.equal(more.textContent, word, name + " 展开后字不变");
    more.click();
    assert.ok(hiddenNow(page, name + "-detail"), name + " 再点收起");
  }
  open(page, "watch");
  page.el("watch-list-more").click();
  assertShown(page, "watch-list-detail");
});

row(41, "#alerts-toggle 命中时报警：在违禁词报警展开区；change 不发消息，开始时随 start.alerts 发；卡片收着它也在", (lang) => {
  const page = homePage(lang);
  inChain(page, "alerts-toggle", "watch-body");
  assert.ok(page.el("alerts-toggle"), "卡片收着时元素和值都在");
  open(page, "watch");
  assertShown(page, "alerts-toggle");
  const n = page.sent.length;
  tick(page, "alerts-toggle", true);
  assert.equal(page.sent.length, n, "change 本身不发消息");
  page.el("watch-head").click();                                   // 收起，它仍在
  page.el("room-input").value = ROOM;
  page.el("start-btn").click();
  assert.equal(sentOf(page, "start")[0].alerts, true, "开始时读它的 checked");
});

// =====================================================================================================================
// 模块卡片：弹幕留意（#42–#50）
// =====================================================================================================================
row(42, "#guard-head 弹幕留意卡片：后端有这个功能才在，点开展开 #guard-body", (lang) => {
  const page = homePage(lang);
  inChain(page, "guard-head", "tiles");
  assertShown(page, "guard-head");
  assert.ok(hiddenNow(page, "guard-body"));
  open(page, "guard");
  assertShown(page, "guard-body");
  const old = homePage(lang, { guard_state: null, guard_marked: null });
  assert.ok(hiddenNow(old, "guard-card"), "老后端没有 guard_state：整张卡片不在");
  assert.ok(!shown(old, "guard-head"));
});

row(43, "#guard-toggle 标记可疑弹幕：发 guard_set {enabled}", (lang) => {
  const page = homePage(lang);
  open(page, "guard");
  inChain(page, "guard-toggle", "guard-body");
  assertShown(page, "guard-toggle");
  tick(page, "guard-toggle", false);
  assert.deepEqual(sentOf(page, "guard_set"), [{ type: "guard_set", enabled: false }]);
});

row(44, "#guard-backend 模型复核：改了发 guard_set {backend}；选 Claude 且没有 Claude 密钥才露密钥行", (lang) => {
  const page = homePage(lang);
  open(page, "guard");
  assertShown(page, "guard-backend");
  assert.ok(hiddenNow(page, "guard-key-row"));
  change(page, "guard-backend", "claude");
  assert.deepEqual(sentOf(page, "guard_set"), [{ type: "guard_set", backend: "claude" }]);
  assertShown(page, "guard-key-row");
});

row(44, "「模型复核」那一行恢复正常后忘掉展开；和发送内容那颗详情同时露着时，两颗名字不同", (lang, t) => {
  const page = homePage(lang);
  open(page, "guard");
  const state = (status) => page.push({ type: "config", guard_state: { enabled: true, backend: "claude", status, since: 1, trip: null,
    rules: { count: 5, warnings: 0 }, n_marked: 0, unreviewed: 0, weak: false, streamer: "luna_demo" } });
  const more = () => page.el("guard-status").querySelector(".dtl-btn");
  const isOpen = () => more().getAttribute("aria-expanded") === "true" && !page.el("guard-status").querySelector(".dtl-body").classList.contains("hidden");
  state("no_key");
  assertShown(page, "guard-status");
  assertShown(page, "guard-privacy-more");
  assert.equal(more().getAttribute("aria-label"), t("详情：模型复核", "Details: Model review"));
  assert.equal(page.el("guard-privacy-more").getAttribute(t("aria-label", "data-en-aria-label")), t("详情：发送内容", "Details: What is sent"));
  assert.ok(!isOpen());
  more().click();
  state("no_key");
  assert.ok(isOpen(), "同一个状况：展开的照旧展开着");
  state("claude");
  assert.ok(hiddenNow(page, "guard-status"), "正常了：这一行没了");
  state("no_key");
  assert.ok(!isOpen(), "又出状况：从收着开始");
});

row(45, "#guard-key 弹幕留意的密钥框：选 Claude 且没存密钥才露；卡片收起再展开，没保存的字还在", (lang) => {
  const page = homePage(lang);
  open(page, "guard");
  change(page, "guard-backend", "claude");
  assertShown(page, "guard-key");
  page.el("guard-key").value = "demo-guard-key";
  page.el("guard-head").click();
  page.el("guard-head").click();
  assertShown(page, "guard-key");
  assert.equal(page.el("guard-key").value, "demo-guard-key", "收起再展开：框里没保存的字还在");
});

row(46, "#guard-key-save 保存：发 guard_set {backend:claude, key} 带着框里的密钥，发完清空；空的不发", (lang) => {
  const page = homePage(lang);
  open(page, "guard");
  change(page, "guard-backend", "claude");
  assertShown(page, "guard-key-save");
  page.el("guard-key-save").click();
  assert.equal(sentOf(page, "guard_set").filter((m) => m.key).length, 0, "空的不发");
  page.el("guard-key").value = "demo-guard-key";
  page.el("guard-key-save").click();
  assert.deepEqual(sentOf(page, "guard_set").pop(), { type: "guard_set", backend: "claude", key: "demo-guard-key" });
  assert.equal(page.el("guard-key").value, "");
});

row(47, "#guard-weak 显示弱信号：发 guard_set {weak}", (lang) => {
  const page = homePage(lang);
  open(page, "guard");
  assertShown(page, "guard-weak");
  tick(page, "guard-weak", true);
  assert.deepEqual(sentOf(page, "guard_set"), [{ type: "guard_set", weak: true }]);
});

row(48, ".gmk-un（动态）关注名单里的「移出」：点了发 guard_mark {key, on:false}", (lang) => {
  const page = homePage(lang);
  open(page, "guard");
  const un = page.el("guard-marked-list").querySelector(".gmk-un");
  assert.ok(un, "关注名单里有一个人");
  assertShown(page, "guard-marked-list");
  un.click();
  const m = sentOf(page, "guard_mark");
  assert.equal(m.length, 1);
  assert.equal(m[0].on, false);
  assert.ok(m[0].key, "带着这个人的 key");
});

row(49, "#guard-clear-auto 全部移出：名单里有自动加入的人才露，点了发 guard_clear_auto", (lang) => {
  const page = homePage(lang);
  open(page, "guard");
  assertShown(page, "guard-clear-auto");
  inChain(page, "guard-clear-auto", "guard-auto-row");      // 整行一起露、一起藏
  page.el("guard-clear-auto").click();
  assert.deepEqual(sentOf(page, "guard_clear_auto"), [{ type: "guard_clear_auto" }]);
});

row(50, "#guard-dir-btn 「规则」那一行的打开：发 open_guard_dir", (lang) => {
  const page = homePage(lang);
  open(page, "guard");
  assertShown(page, "guard-dir-btn");
  page.el("guard-dir-btn").click();
  assert.deepEqual(sentOf(page, "open_guard_dir"), [{ type: "open_guard_dir" }]);
});

// =====================================================================================================================
// 记录与系统：字幕记录、每场回顾、磁盘空间、界面语言（#51–#56、#59–#63）
// =====================================================================================================================
row(51, "#transcript-head 字幕记录：记录与系统第 2 行，点了展开，默认收着", (lang) => {
  const page = homePage(lang);
  inChain(page, "transcript-head", "records");
  assertShown(page, "transcript-head");
  assert.ok(hiddenNow(page, "transcript-body"));
  open(page, "transcript");
  assertShown(page, "transcript-body");
});

row(52, "#transcript-export 「最近一场」一行的导出：发 export_transcript", (lang) => {
  const page = homePage(lang);
  open(page, "transcript");
  assertShown(page, "transcript-export");
  page.el("transcript-export").click();
  assert.deepEqual(sentOf(page, "export_transcript"), [{ type: "export_transcript" }]);
});

row(53, "#transcript-dir-btn 「存储位置」一行的打开：发 open_transcripts_dir", (lang) => {
  const page = homePage(lang);
  open(page, "transcript");
  assertShown(page, "transcript-dir-btn");
  page.el("transcript-dir-btn").click();
  assert.deepEqual(sentOf(page, "open_transcripts_dir"), [{ type: "open_transcripts_dir" }]);
});

const RECAP = { id: "session-20261125-200000", started_at: "2026-11-25T20:00:00", duration_sec: 7500, complete: true,
  heard: { pct: 96 }, breaks: 2, captions: 410, alerts: 0, comments: 1200,
  flash: { has_rounds: true, rounds: 1, sold: 4, renewals: 1,
           products: [{ title: "Calm Gel Mask (Fictional)", sold: 4, renewals: 1, rounds: [{ round: 1, sold: 4, mid: true }] }] } };
const OLDER = Object.assign({}, RECAP, { id: "session-20261124-200000", started_at: "2026-11-24T20:00:00", flash: { has_rounds: false } });
const LIST = [{ id: RECAP.id, started_at: RECAP.started_at, duration_sec: 7500, complete: true },
              { id: OLDER.id, started_at: OLDER.started_at, duration_sec: 3600, complete: true }];

row(54, "#recap-head 每场回顾：记录与系统第 3 行，点开才发不带 id 的 recap_get（展开才请求）", (lang) => {
  const page = homePage(lang);
  inChain(page, "recap-head", "records");
  assertShown(page, "recap-head");
  assert.equal(sentOf(page, "recap_get").length, 0, "收着不要");
  open(page, "recap");
  assert.deepEqual(sentOf(page, "recap_get"), [{ type: "recap_get" }]);
  assertShown(page, "recap-view");
});

row(55, "#recap-select 选择场次：回包后露出，换一场发带 id 的 recap_get", (lang) => {
  const page = homePage(lang);
  open(page, "recap");
  page.push({ type: "recap", asked: "latest", list: LIST, recap: RECAP });
  assertShown(page, "recap-select");
  change(page, "recap-select", OLDER.id);
  assert.deepEqual(sentOf(page, "recap_get").pop(), { type: "recap_get", id: OLDER.id });
});

row(56, "#recap-view .dtl-btn（动态）「闪购」一行的详情：这一场有闪购轮次才有，商品都在里面，点了展开", (lang, t) => {
  const page = homePage(lang);
  open(page, "recap");
  page.push({ type: "recap", asked: "latest", list: LIST, recap: RECAP });
  const view = page.el("recap-view");
  const named = () => view.querySelectorAll(".dtl-btn").filter((el) => el.getAttribute("aria-label") === t("详情：闪购", "Details: Flash Sale"));
  assert.equal(byTag(view, "summary").length, 0, "不用原生 details");
  assert.equal(named().length, 1);
  const body = view.querySelectorAll(".dtl-body").find((el) => el.getAttribute("id") === named()[0].getAttribute("aria-controls"));
  assert.equal(body.querySelectorAll(".recap-product").length, RECAP.flash.products.length, "有轮次：每个商品一行");
  assert.ok(body.querySelectorAll(".recap-how").length >= 1, "有闪购记录：详情里有口径");
  assert.ok(body.classList.contains("hidden"), "默认收着");
  named()[0].click();
  assert.equal(named()[0].getAttribute("aria-expanded"), "true");
  assert.equal(body.classList.contains("hidden"), false);
  assertShown(page, "recap-view");
  page.push({ type: "recap", asked: "latest", list: LIST, recap: Object.assign({}, RECAP, { flash: { has_rounds: false } }) });
  assert.equal(named().length, 0, "没有轮次就没有");
});

row(59, "#disk-head 磁盘空间：记录与系统第 4 行，点开才发 disk_inventory", (lang) => {
  const page = homePage(lang);
  inChain(page, "disk-head", "records");
  assertShown(page, "disk-head");
  assert.equal(sentOf(page, "disk_inventory").length, 0);
  open(page, "disk");
  assert.deepEqual(sentOf(page, "disk_inventory"), [{ type: "disk_inventory" }]);
  assertShown(page, "disk-list");
});

row(60, ".disk-item 勾选（动态）：点了本地刷新「删除」按钮的字；「使用中」的灰着不能选", (lang) => {
  const page = homePage(lang);
  open(page, "disk");
  page.push(Object.assign({ type: "disk" }, DISK));              // 展开才去要，回包到了才有列表
  const rows = page.el("disk-list").querySelectorAll(".disk-item");
  assert.equal(rows.length, 3);
  const boxes = rows.map((r) => r.children[0].children[0]);
  assert.ok(boxes[2].disabled, "使用中：灰");
  assert.ok(page.el("disk-delete").disabled, "没选：删除灰");
  boxes[0].checked = true;
  boxes[0].fire("change");
  assert.ok(!page.el("disk-delete").disabled, "选了：可点");
  assert.equal(page.sent.filter((m) => m.type !== "hello" && m.type !== "disk_inventory").length, 0);
});

row(61, "#disk-delete 删除：先 confirm，答是发 disk_delete {ids}，答否不发", (lang) => {
  const no = homePage(lang);
  open(no, "disk");
  no.push(Object.assign({ type: "disk" }, DISK));
  no.el("disk-list").querySelectorAll(".disk-item")[0].children[0].children[0].checked = true;
  no.el("disk-list").querySelectorAll(".disk-item")[0].children[0].children[0].fire("change");
  assertShown(no, "disk-delete");
  no.el("disk-delete").click();
  assert.equal(no.confirms.length, 1);
  assert.equal(sentOf(no, "disk_delete").length, 0, "答否：不发");
  const yes = homePage(lang, {}, { page: { confirmAnswer: true } });
  open(yes, "disk");
  yes.push(Object.assign({ type: "disk" }, DISK));
  const box = yes.el("disk-list").querySelectorAll(".disk-item")[0].children[0].children[0];
  box.checked = true;
  box.fire("change");
  yes.el("disk-delete").click();
  assert.deepEqual(sentOf(yes, "disk_delete"), [{ type: "disk_delete", ids: ["hf:x"] }]);
});

// 审计日志和识别音频片段（后端给了 count、detail 的两种）：字和 app/diskspace.py 的 inventory 一样
const diskLogs = (tr) => ({ free: DISK.free, items: [DISK.items[0],
  { id: "logs:all", kind: "logs", label: tr("全部审计日志", "All audit logs"), size: 3 * 1048576, role: "app", note: "",
    count: tr("12 个文件，不含本场", "12 files, not including this session"),
    detail: [tr("12 个文件，不含本场", "12 files, not including this session")] },
  { id: "evidence:all", kind: "evidence", label: tr("识别音频片段", "Recognition audio clips"), size: 5 * 1048576, role: "app",
    note: tr("直播声音，仅保存在本机", "Stream audio, kept only on this computer"),
    count: tr("40 段，不含本场", "40 clips, not including this session"),
    detail: [tr("40 段，不含本场", "40 clips, not including this session"),
             tr("删除后不影响程序运行", "Deleting them doesn’t affect the app")] }] });
const diskParts = (page) => page.el("disk-list").querySelectorAll(".disk-item").map((r) => ({
  row: r, pick: r.children[0], box: r.children[0].children[0], more: r.children[1], body: r.children[2] }));

row(60, ".disk-item 行尾箭头（动态）：在 <label> 外面，点它只展开详情、不勾选；重画后还开着", (lang, tr) => {
  const page = homePage(lang);
  open(page, "disk");
  const disk = Object.assign({ type: "disk" }, diskLogs(tr));
  page.push(disk);
  let [model, logs, clips] = diskParts(page);
  assert.equal(model.row.children.length, 1, "模型没有详情：没有箭头");
  assert.deepEqual([logs, clips].map((r) => [r.pick.tagName, r.more.tagName, r.pick.contains(r.more), r.more.textContent]),
                   [["LABEL", "BUTTON", false, ""], ["LABEL", "BUTTON", false, ""]]);
  assert.deepEqual([logs, clips].map((r) => r.more.getAttribute("aria-label")),
                   [tr("详情：全部审计日志", "Details: All audit logs"), tr("详情：识别音频片段", "Details: Recognition audio clips")]);
  assert.deepEqual([logs, clips].map((r) => r.body.children.map((p) => p.textContent)),
                   [disk.items[1].detail, disk.items[2].detail], "详情一行一句");
  const state = (r) => [r.more.getAttribute("aria-expanded"), !r.body.classList.contains("hidden"), r.box.checked];
  assert.deepEqual([state(logs), state(clips)], [["false", false, false], ["false", false, false]], "默认收着");
  logs.more.click();
  assert.deepEqual([state(logs), state(clips)], [["true", true, false], ["false", false, false]], "只开这一行，不勾选");
  assert.ok(page.el("disk-delete").disabled, "没勾选：删除还是灰的");
  page.push(disk);
  const before = logs;
  [model, logs, clips] = diskParts(page);
  assert.notEqual(logs.row, before.row, "列表重画过");
  assert.deepEqual([state(logs), state(clips)], [["true", true, false], ["false", false, false]], "重画后还开着");
  logs.more.click();
  assert.deepEqual(state(logs), ["false", false, false], "再点收起");
});

row(61, "#disk-delete 确认框：审计日志和音频片段写明几个、不含本场，再写大小", (lang, tr) => {
  const page = homePage(lang);
  open(page, "disk");
  page.push(Object.assign({ type: "disk" }, diskLogs(tr)));
  for (const r of diskParts(page)) { r.box.checked = true; r.box.fire("change"); }
  page.el("disk-delete").click();
  assert.deepEqual(page.confirms.map(String), [tr(
    "删除 3 项（3.0 GB）？\n此操作无法撤销。\n\n· mlx-community/whisper，3.0 GB\n" +
      "· 全部审计日志，12 个文件，不含本场，3 MB\n· 识别音频片段，40 段，不含本场，5 MB",
    "Delete 3 items (3.0 GB)?\nThis can’t be undone.\n\n· mlx-community/whisper, 3.0 GB\n" +
      "· All audit logs, 12 files, not including this session, 3 MB\n" +
      "· Recognition audio clips, 40 clips, not including this session, 5 MB")]);
});

row(62, "#lang-head 界面语言：记录与系统第 5 行，只在 ui_lang_available 时露，点了展开", (lang) => {
  const page = homePage(lang);
  inChain(page, "lang-head", "records");
  assertShown(page, "lang-head");
  open(page, "lang");
  assertShown(page, "lang-body");
  assert.match(web("index.html"),
               /<p class="set-note" data-en="Phone Viewing pages follow each phone’s language">手机同看页跟随手机语言<\/p>/);
  assert.ok(hiddenNow(homePage(lang, { ui_lang_available: null }), "lang-card"), "闸关着：整行不在");
});

row(63, "#ui-lang-select 界面语言下拉：发 set_ui_lang；发不出去退回上一个值", (lang) => {
  const page = homePage(lang);
  open(page, "lang");
  assertShown(page, "ui-lang-select");
  const other = lang === "zh" ? "en" : "zh";
  change(page, "ui-lang-select", other);
  assert.deepEqual(sentOf(page, "set_ui_lang"), [{ type: "set_ui_lang", value: other }]);
  // 发不出去（和后台断开）：不发、下拉退回上一个值（服务端最后告诉页面的那个设置），不是停在刚选的上面
  const off = homePage(lang);
  open(off, "lang");
  assert.equal(off.el("ui-lang-select").value, "system", "起点：服务端说的是「跟随系统」");
  off.disconnect();
  change(off, "ui-lang-select", other);
  assert.equal(sentOf(off, "set_ui_lang").length, 0, "断开着：发不出去");
  assert.equal(off.el("ui-lang-select").value, "system", "下拉退回上一个值");
  assert.deepEqual(langNotSavedBanner(off), LANG_NOT_SAVED[lang]);
});

// =====================================================================================================================
// 模块卡片：闪购（#57、#58、#67–#74）
// =====================================================================================================================
row(57, "#flash-remind-more 停止时提醒的详情：小标题删了，说明收在箭头后面，在闪购展开区里", (lang) => {
  const page = homePage(lang);
  assert.equal(page.el("flash-remind-head"), undefined, "只有一个开关，不要小标题");
  inChain(page, "flash-remind-more", "flash-area");
  open(page, "flash");
  assertShown(page, "flash-remind-body");
  assertShown(page, "flash-remind-more");
  assert.ok(hiddenNow(page, "flash-remind-detail"));
  page.el("flash-remind-more").click();
  assertShown(page, "flash-remind-detail");
  assert.deepEqual(sentOf(page, "set_flash_remind"), []);
});

row(58, "#flash-remind-toggle 停止时提醒开关：在闪购展开区里常显；扳了发 set_flash_remind；没有闪购就没有这张卡片", (lang, L) => {
  const page = homePage(lang);
  inChain(page, "flash-remind-toggle", "flash-area");
  open(page, "flash");
  assertShown(page, "flash-remind-toggle");
  tick(page, "flash-remind-toggle", false);
  assert.deepEqual(sentOf(page, "set_flash_remind"), [{ type: "set_flash_remind", value: false }]);
  page.push({ type: "config", flash_remind_enabled: false });      // 服务端把生效的值广播回来
  assert.equal(page.el("flash-remind-summary").textContent, L("停止时提醒：已关闭", "Notify when stopped: Off"));
  const none = homePage(lang, { flash_sale: null });
  assert.ok(hiddenNow(none, "flash-tile-card"), "没有闪购：没有这张卡片");
});

row(67, "#flash-close 首页整列面板的 ×：删了（首页不再有闪购整列面板，卡片自己收起）", () => {
  assert.ok(!/id="flash-close"/.test(web("index.html")));
  assert.equal(homePage("zh").el("flash-close"), undefined);
}, { once: true });

row(68, "#flash-open-icon 标题行的 ↗：只直播中用（闪购助手在运行时露），点了发 open_flash_helper；首页不露，用面板里的 #flash-open-home", (lang) => {
  const lv = live(lang, { flash_sale: calm() });
  lv.el("flash-btn").click();
  inChain(lv, "flash-open-icon", "flash-cell");
  assertShown(lv, "flash-open-icon");
  lv.el("flash-open-icon").click();
  assert.deepEqual(sentOf(lv, "open_flash_helper"), [{ type: "open_flash_helper" }]);
  const home = homePage(lang, { flash_sale: calm() });
  open(home, "flash");
  assert.ok(hiddenNow(home, "flash-open-icon"), "首页：标题行的图标不露");
  assert.ok(hiddenNow(home, "flash-open"), "在运行：文字按钮收成图标");
  assertShown(home, "flash-open-home");
  assert.equal(home.el("flash-open-home").parentNode, home.el("flash-ctl"), "停止露着：排在停止那一排末尾");
  home.el("flash-open-home").click();
  assert.deepEqual(sentOf(home, "open_flash_helper"), [{ type: "open_flash_helper" }]);
  home.push(Object.assign({ type: "flash_sale" }, flashIdle()));
  assertShown(home, "flash-open-home");
  assert.equal(home.el("flash-open-home").parentNode, home.el("flash-helper-head"), "未开始：在「闪购助手」那一行行尾，「开始」旁边");
  assert.ok(hiddenNow(lv, "flash-open-home"), "直播中用标题行那颗");
});

row(69, "#flash-toggle 标题行的箭头：只直播中用，点了展开 / 收起那一格并记 flashPanelOpen；首页的闪购靠卡片开合", (lang) => {
  const lv = live(lang);
  inChain(lv, "flash-toggle", "flash-cell");
  assertShown(lv, "flash-toggle");
  lv.el("flash-toggle").click();
  assert.ok(has(lv, "flash-cell", "open"));
  assert.equal(lv.store.get("flashPanelOpen"), "1");
  lv.el("flash-toggle").click();
  assert.ok(!has(lv, "flash-cell", "open"));
  const home = homePage(lang);
  open(home, "flash");
  assert.ok(!chain(home, "flash-toggle").includes("flash-area"), "首页闪购展开区里没有这颗箭头");
});

function flashRows(n, name, where) {
  // where: "home" 在卡片展开区里测，"live" 在停靠栏那一格里测
  const make = (lang, state, extra = {}) => {
    const page = where === "home" ? homePage(lang, Object.assign({ flash_sale: state }, extra))
                                  : live(lang, Object.assign({ flash_sale: state }, extra));
    if (where === "home") open(page, "flash"); else page.el("flash-btn").click();
    assertShown(page, "flash-panel");
    return page;
  };
  return make;
}
for (const where of ["home", "live"]) {
  const W = where === "home" ? "" : "直播 ";
  const mk = flashRows(0, "", where);
  const suffix = where === "home" ? "" : "（直播画面）";
  row(70, "#flash-start 开始" + suffix + "：" + (where === "home" ? "闪购展开区里；" : "停靠栏那一格里；") + "两下才发：先 arm 再 fire", (lang) => {
    const page = mk(lang, flashIdle());
    assertShown(page, "flash-start");
    inChain(page, "flash-start", where === "home" ? "flash-area" : "flash-cell");
    page.el("flash-start").click();
    const first = sentOf(page, "flash_control");
    assert.equal(first.length, 1);
    assert.deepEqual([first[0].action, first[0].step], ["start", "arm"]);
    assert.match(first[0].id, ARM_ID);
    page.advance(500);
    page.el("flash-start").click();
    const second = sentOf(page, "flash_control")[1];
    assert.deepEqual([second.action, second.step, second.id], ["start", "fire", first[0].id]);
  });
  row(71, "#flash-stop 停止闪购" + suffix + "：在运行才露，点一下发 flash_control stop", (lang) => {
    const page = mk(lang, calm());
    assertShown(page, "flash-stop");
    page.el("flash-stop").click();
    assert.deepEqual(sentOf(page, "flash_control"), [{ type: "flash_control", action: "stop" }]);
  });
  row(72, "#flash-resume 继续" + suffix + "：在运行且因弹窗暂停才露，点一下发 flash_control resume", (lang) => {
    const page = mk(lang, calm({ paused_reason: "user_interaction" }));
    assertShown(page, "flash-resume");
    page.el("flash-resume").click();
    assert.deepEqual(sentOf(page, "flash_control"), [{ type: "flash_control", action: "resume" }]);
  });
  row(73, "#flash-open 打开闪购助手" + suffix + "：闪购助手没在运行才露，点了发 open_flash_helper", (lang) => {
    const page = mk(lang, { conn: "unreachable", stale: false, products: [], alerts: [], attention: [], control: null });
    assertShown(page, "flash-open");
    page.el("flash-open").click();
    assert.deepEqual(sentOf(page, "open_flash_helper"), [{ type: "open_flash_helper" }]);
  });
  row(74, "#flash-more 还有 N 个" + suffix + "：商品超过 40 个才露，点了本地展开全部、不发消息", (lang) => {
    const products = Array.from({ length: 45 }, (_, i) => ({ id: "p" + i, title: "Item " + i, state: "live", round: null, ends_ms: null,
      next_ms: null, stock_left: null, stock_total: null, renewals: 0, enabled: true, checked: null, stuck: false }));
    const page = mk(lang, calm({ products }));
    assertShown(page, "flash-more");
    const n = page.sent.length;
    page.el("flash-more").click();
    assert.ok(hiddenNow(page, "flash-more"));
    assert.equal(page.el("flash-products").children.length, 45);
    assert.equal(page.sent.length, n);
  });
}

// =====================================================================================================================
// 模块卡片：手机同看（#75–#82），首页是展开区里的普通一块，直播中是整列面板
// =====================================================================================================================
const VIEWER = { type: "viewer", on: true, ip: "192.168.1.5", url: "http://192.168.1.5:8766/#k=fake", viewers: 2, max_viewers: 12,
  ambiguous: true, ips: ["192.168.1.5", "10.0.0.7"], qr_rows: null, note: "" };
for (const where of ["home", "live"]) {
  const suffix = where === "home" ? "" : "（直播画面）";
  const mk = (lang, v) => {
    const page = where === "home" ? homePage(lang) : live(lang);
    if (where === "home") open(page, "share"); else page.el("share-btn").click();
    if (v) page.push(v);
    assertShown(page, "share-panel");
    return page;
  };
  const inside = where === "home" ? "share-area" : "app-body";
  row(75, "#share-help-btn 标题行的「详情」" + suffix + "：点了本地展开 / 收起 #share-help", (lang) => {
    const page = mk(lang);
    inChain(page, "share-help-btn", inside);
    assertShown(page, "share-help-btn");
    page.el("share-help-btn").click();
    assert.equal(page.el("share-help-btn").getAttribute("aria-expanded"), "true");
    assertShown(page, "share-help");
    assert.equal(page.sent.filter((m) => m.type !== "hello").length, 0);
  });
  row(77, "#share-toggle 开始同看" + suffix + "：同看关着才露，点了发 viewer_share on:true；开着就藏", (lang) => {
    const page = mk(lang);
    assertShown(page, "share-toggle");
    page.el("share-toggle").click();
    assert.deepEqual(sentOf(page, "viewer_share"), [{ type: "viewer_share", on: true }]);
    page.push(VIEWER);
    assert.ok(hiddenNow(page, "share-toggle"), "开着：不露");
  });
  row(78, "#share-url 局域网链接" + suffix + "：同看开着、读到地址才有字", (lang) => {
    const page = mk(lang, VIEWER);
    assertShown(page, "share-url");
    assert.equal(page.el("share-url").textContent, VIEWER.url);
  });
  row(79, "#share-copy 复制链接" + suffix + "：同看开着才露，点了本地复制、不发消息", (lang) => {
    const page = mk(lang, VIEWER);
    assertShown(page, "share-copy");
    const n = page.sent.length;
    page.el("share-copy").click();
    assert.equal(page.sent.length, n);
  });
  row(80, "#share-rotate 更换链接" + suffix + "：confirm 答是才发 viewer_rotate", (lang) => {
    const no = mk(lang, VIEWER);
    assertShown(no, "share-rotate");
    no.el("share-rotate").click();
    assert.equal(no.confirms.length, 1);
    assert.equal(sentOf(no, "viewer_rotate").length, 0);
    const yes = homePage(lang, {}, { live: where === "live", page: { confirmAnswer: true } });
    if (where === "home") open(yes, "share"); else yes.el("share-btn").click();
    yes.push(VIEWER);
    yes.el("share-rotate").click();
    assert.equal(sentOf(yes, "viewer_rotate").length, 1);
  });
  row(81, "#share-close 停止同看" + suffix + "：发 viewer_share on:false；首页不收卡片，直播中收整列面板", (lang) => {
    const page = mk(lang, VIEWER);
    assertShown(page, "share-close");
    page.el("share-close").click();
    assert.deepEqual(sentOf(page, "viewer_share"), [{ type: "viewer_share", on: false }]);
    if (where === "home") {
      assert.ok(expanded(page, "share"), "首页：只断开在看的手机，不去收卡片");
      assertShown(page, "share-panel");
    } else {
      assert.ok(hiddenNow(page, "share-panel"), "直播中：整列面板收起");
    }
  });
  row(82, ".share-ip-btn（动态）局域网地址" + suffix + "：本机有多个候选地址才有，点了发 viewer_pick_ip", (lang) => {
    const page = mk(lang, VIEWER);
    const btns = page.el("share-ip-list").querySelectorAll(".share-ip-btn");
    assert.equal(btns.length, 2);
    assertShown(page, "share-ip-list");
    btns[1].click();
    assert.deepEqual(sentOf(page, "viewer_pick_ip"), [{ type: "viewer_pick_ip", ip: "10.0.0.7" }]);
  });
}

row(76, "#share-collapse 面板自己的 ×：叫「关闭」；首页藏（卡片自己收），直播中点了只收面板、不发 viewer_share", (lang) => {
  const home = homePage(lang);
  open(home, "share");
  assert.ok(hiddenNow(home, "share-collapse"), "首页不显示");
  const lv = live(lang);
  lv.el("share-btn").click();
  lv.push(VIEWER);
  assertShown(lv, "share-collapse");
  const names = (keys) => keys.map((k) => lv.el("share-collapse").getAttribute(k));
  assert.deepEqual(names(["title", "aria-label"]), ["关闭", "关闭"]);
  assert.deepEqual(names(["data-en-title", "data-en-aria-label"]), ["Close", "Close"]);
  lv.el("share-collapse").click();
  assert.ok(hiddenNow(lv, "share-panel"));
  assert.equal(sentOf(lv, "viewer_share").length, 0, "只收起，不断开在看的手机");
});

// =====================================================================================================================
// 上一场字幕、页脚、报警面板（#64–#66、#83–#86）
// =====================================================================================================================
row(64, ".cap .redo（动态）重译：上一场字幕卡片上的按钮，点了发 retranslate {id}（直播时也在）", (lang) => {
  const page = live(lang);
  page.push(cap(7));
  const redo = page.el("history").querySelector(".cap").querySelector(".redo");
  assert.ok(redo);
  toIdle(page);
  assertShown(page, "history");
  redo.click();
  assert.deepEqual(sentOf(page, "retranslate"), [{ type: "retranslate", id: 7 }]);
});

row(65, "#app-version 页脚版本号：点了发 check_update", (lang) => {
  const page = homePage(lang);
  assert.match(web("index.html"), /<div class="copyright">[^]*<span id="app-version"/, "页脚版权行里的版本号");
  page.el("app-version").click();
  assert.deepEqual(sentOf(page, "check_update"), [{ type: "check_update" }]);
});

row(66, "MIT License 链接：页脚版权行里原样还在", () => {
  assert.match(web("index.html"), /<div class="copyright">[^]*<a [^>]*href="https:\/\/github\.com[^"]*"[^>]*>MIT License<\/a>/);
}, { once: true });

row(83, "#alert-menu-btn ⋯：报警面板标题行，有报警才露，点了本地开 / 关菜单（直播时也在）", (lang) => {
  const page = live(lang, { alerts_enabled: true });
  inChain(page, "alert-menu-btn", "alert-panel");
  assert.ok(hiddenNow(page, "alert-menu-btn"), "没有报警：不露");
  page.push(alertMsg("a1", "exact"));
  assertShown(page, "alert-menu-btn");
  page.el("alert-menu-btn").click();
  assertShown(page, "alert-menu");
  assert.equal(page.sent.filter((m) => m.type !== "hello").length, 0);
  toIdle(page);
  page.el("alert-btn").click();
  assertShown(page, "alert-menu-btn");
});

row(84, "#clear-alerts 清空报警：菜单项，本地清空列表、不发消息，首页整列面板自动关、小格消失（直播时也在）", (lang) => {
  const page = live(lang, { alerts_enabled: true });
  page.push(alertMsg("a1", "exact"));
  page.el("alert-menu-btn").click();
  assertShown(page, "clear-alerts");
  page.el("clear-alerts").click();
  assert.equal(page.el("alert-list").children.length, 0, "直播中：清空");
  assert.ok(hiddenNow(page, "alert-menu-btn"));
  // 首页：上一场的报警，小格点开整列面板，清空以后面板关、小格消失
  const home = live(lang, { alerts_enabled: true });
  home.push(alertMsg("a1", "exact"));
  toIdle(home);
  home.el("alert-btn").click();
  assert.ok(has(home, "dock", "sheet-alerts"));
  // 假页面不建树：把 index.html 里的嵌套（alert-menu < alert-panel < dock）补上，「包着它的浮层」才算得出来
  if (!home.el("alert-menu").parentNode) home.el("alert-menu").parentNode = home.el("alert-panel");
  if (!home.el("alert-panel").parentNode) home.el("alert-panel").parentNode = home.el("dock");
  home.el("alert-menu-btn").click();               // 经「⋯」点：整列面板不会被自己的菜单收掉
  assertShown(home, "clear-alerts");
  home.el("clear-alerts").click();
  assert.equal(home.el("alert-list").children.length, 0);
  assert.ok(hiddenNow(home, "alert-btn"), "小格消失");
  assert.ok(!has(home, "dock", "sheet-alerts"), "整列面板自动关");
  assert.equal(home.sent.filter((m) => m.type !== "hello").length, 0, "本地的事，不发消息");
});

row(85, "#alert-toggle 报警面板的箭头：直播时切展开并记 alertPanelOpen；首页整列面板里不用", (lang) => {
  const page = live(lang, { alerts_enabled: true });
  inChain(page, "alert-toggle", "alert-panel");
  assertShown(page, "alert-toggle");
  const was = has(page, "alert-panel", "open");
  page.el("alert-toggle").click();
  assert.notEqual(has(page, "alert-panel", "open"), was);
  assert.ok(page.store.has("alertPanelOpen"));
});

row(86, "#alert-close 报警整列面板的 ×：首页点开报警小格后用它关", (lang) => {
  const page = live(lang, { alerts_enabled: true });
  page.push(alertMsg("a1", "exact"));
  toIdle(page);
  page.el("alert-btn").click();
  assert.ok(has(page, "dock", "sheet-alerts"));
  assertShown(page, "alert-close");
  page.el("alert-close").click();
  assert.ok(!has(page, "dock", "sheet-alerts"));
  assert.equal(page.el("alert-btn").getAttribute("aria-expanded"), "false");
});
