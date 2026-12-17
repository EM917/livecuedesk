// 和本机后台断开时，会发指令的小按钮从断开第一秒起全部置灰，连回来照真实状态恢复（终查后补的一批，接 live-stop-offline.test.mjs
// 里原有的那一批）。页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs），中文、英文各跑一遍。
//
// 分三类：
//   1. 有 id 的静态控件（字号滑块、字幕译成、界面语言、翻译引擎、弹幕留意的开关……）：断开置灰、连回来放开、点不了就发不出指令；
//   2. 动态画出来的（每条字幕的重译、弹幕的重译和星标、留意里的加入关注名单 / 忽略 / 移出、持续提示的 ×、
//      「我加好了，再查一次」、最近直播间的小块）：断开时已经画出来的置灰；断开着才画出来的（打开留意页）一画就是灰的；
//   3. 有自己置灰规矩的（磁盘删除、本场重新启用、弹幕留意的开关）：连回来按各自的规矩重画，不会被一起放开。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop, hello, caption, T } from "./desktop-page.mjs";

const UID = "7234567890123456789";
const GUARD_STATE = { enabled: true, backend: "none", status: "rules", since: 1, trip: null,
  rules: { count: 510, warnings: 0 }, n_marked: 1, unreviewed: 0, weak: false, streamer: "luna_demo" };
const ENTRY = { keys: [UID, "h:ana_demo"], nick: "Ana", handle: "ana_demo", aka: [], by: "auto", cat: "threat",
  first: T - 3600, last_seen: T - 600, hits: 2 };
const guardEvent = (over) => Object.assign({ id: "g1", kind: "comment", cat: "threat", lvl: "alert", amb: null, n: 1,
  accounts: [], window_sec: 60, first_ts: T + 5, ts: T + 5, rv: null,
  sample: { cid: "c1", user: "Ana", text: "te voy a matar", uid: UID, uid_src: "id", handle: "ana_demo" } }, over || {});
const guardComment = (over) => Object.assign({ type: "comment", id: "c1", user: "Ana", text: "te voy a matar", ts: T + 5,
  translated: "te voy a matar", state: "ok", uid: UID, uid_ok: true, handle: "ana_demo" }, over || {});
const CLAUDE = { type: "engine", engine: "claude", keys: { ANTHROPIC_API_KEY: "…abcd" }, active: "claude" };
const HELLO = { guard_state: GUARD_STATE, guard_events: { g0: guardEvent({ id: "g0", ts: T - 30 }) },
  guard_marked: { [UID]: ENTRY }, recent_rooms: [{ streamer: "maria.ventas", url: "https://www.tiktok.com/@maria.ventas/live" }],
  incidents: { "session:clock_gap": { id: "session:clock_gap", level: "warn", text: "18:07 电脑休眠了约 29 秒", since: T, ts: T,
                                       recheck: true } } };

// 有 id 的：断开置灰、连回来放开（这些都有「点了会发指令」的处理函数）
const STATIC_IDS = ["font-size", "target-lang", "lang-quick-zh", "lang-quick-en", "ui-lang-select", "engine-select", "engine-save",
  "brand-select", "brand-hint-open", "guard-toggle", "guard-backend", "guard-weak", "flash-remind-toggle"];

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";
  const drawn = (page) => page.el("history").querySelectorAll(".redo").length;
  const openReview = (page) => {
    page.el("comment-tab-review").click();
    assert.ok(page.el("guard-drawer") && !page.el("guard-drawer").classList.contains("hidden"), "留意页要开着");
  };
  const online = (page) => { page.reopen(); hello(page, HELLO); };
  // 只想看已经画出来的按钮连回来怎么样时用：重连后一条「直播中」的状态消息（hello 会把整页的字幕、弹幕重画，按钮就是新的了）
  const backLive = (page) => { page.reopen(); page.push({ type: "status", state: "live", detail: "" }); };

  test(name("断线时：有 id 的那一批（字号、字幕译成、界面语言、引擎、弹幕留意开关、闪购提醒、品牌、打开品牌文件夹）置灰，连回来放开"), () => {
    const page = loadDesktop({ lang });
    hello(page, HELLO);
    for (const id of STATIC_IDS) assert.equal(page.el(id).disabled, false, id + " 平时能点");
    page.closeSocket();
    for (const id of STATIC_IDS) assert.equal(page.el(id).disabled, true, id + " 断开第一秒起置灰");
    page.advance(21000);
    page.reopen(false);
    for (const id of STATIC_IDS) assert.equal(page.el(id).disabled, true, id + " 超过 20 秒照旧置灰");
    online(page);
    for (const id of STATIC_IDS) {
      assert.equal(page.el(id).disabled, false, id + " 连回来放开");
      assert.equal(page.el(id).dataset.cmdLock, undefined, id + " 没有残留的记号");
    }
  });

  test(name("断线时：置灰的控件点不了（假 DOM 里 click 碰到置灰的就不触发），一条指令也没发出去；连回来点得动"), () => {
    const page = loadDesktop({ lang });
    hello(page, HELLO);
    page.push(CLAUDE);
    page.closeSocket();
    const before = page.sent.length;
    for (const id of ["lang-quick-zh", "lang-quick-en", "engine-save", "brand-hint-open"]) page.el(id).click();
    assert.equal(page.sent.length, before, "断线时点了也一条没发");
    online(page);
    const mark = page.sent.length;
    page.el("brand-hint-open").click();
    assert.ok(page.sent.slice(mark).some((m) => m.type === "open_brands_dir"), "连回来能点：发出了 open_brands_dir");
  });

  test(name("断线时：每条字幕的「重译」、弹幕的「重译」、留意页里的加入关注名单 / 忽略 / 移出置灰，连回来放开"), () => {
    const page = loadDesktop({ lang });
    hello(page, HELLO);
    page.push(CLAUDE);
    page.push(caption(1, "hola"));
    page.push(guardComment());
    const redo = () => page.el("history").querySelector(".redo");
    const cmtRedo = () => page.el("comment-list").querySelector(".cmt-redo");
    const star = () => page.el("comment-list").querySelector(".guard-mark-btn");
    assert.ok(redo() && cmtRedo() && star(), "三种都画出来了");
    assert.equal(redo().disabled, false);
    assert.equal(cmtRedo().disabled, false);
    assert.equal(star().disabled, false);
    page.closeSocket();
    assert.equal(redo().disabled, true, "字幕的重译");
    assert.equal(cmtRedo().disabled, true, "弹幕的重译");
    assert.equal(star().disabled, true, "弹幕的星标");
    const before = page.sent.length;
    redo().click(); cmtRedo().click(); star().click();
    assert.equal(page.sent.length, before, "点了也发不出一条");
    // 断开着才打开留意页：现画的按钮一画出来就是灰的
    openReview(page);
    const ev = page.el("guard-events");
    const btns = ev.querySelectorAll(".gev-mark").concat(ev.querySelectorAll(".gev-dismiss"));
    assert.ok(btns.length >= 2, "留意页里有加入关注名单和忽略：" + btns.length);
    for (const b of btns) assert.equal(b.disabled, true, "断开着才画的也是灰的");
    page.el("guard-tab-marked").click();
    const un = page.el("guard-marked").querySelectorAll(".gmk-un");
    assert.equal(un.length, 1);
    assert.equal(un[0].disabled, true, "关注名单里的「移出」");
    page.el("guard-tab-recent").click();
    backLive(page);
    assert.equal(redo().disabled, false, "字幕的重译回来");
    assert.equal(cmtRedo().disabled, false, "弹幕的重译按引擎重算：Claude 引擎下可点");
    assert.equal(star().disabled, false, "星标回来");
    for (const b of page.el("guard-events").querySelectorAll(".gev-mark").concat(page.el("guard-events").querySelectorAll(".gev-dismiss"))) {
      assert.equal(b.disabled, false, "留意页的按钮回来");
      assert.equal(b.dataset.cmdLock, undefined);
    }
    star().click();
    assert.ok(page.sent.some((m) => m.type === "guard_mark"), "连回来点星标发得出去");
    redo().click();
    assert.ok(page.sent.some((m) => m.type === "retranslate"), "连回来点字幕的重译发得出去");
  });

  test(name("断线时：弹幕重译本来就灰的（引擎不是 Claude）连回来仍旧灰；字幕「重译中…」那颗不被误放开"), () => {
    const page = loadDesktop({ lang });
    hello(page, HELLO);
    page.push(CLAUDE);
    page.push(guardComment());
    page.push({ type: "engine", engine: "auto", keys: {}, active: "local" });       // 引擎换成不翻弹幕的：已画出来的重译变灰
    const cmtRedo = () => page.el("comment-list").querySelector(".cmt-redo");
    assert.equal(cmtRedo().disabled, true, "没连 Claude 引擎：本来就灰");
    page.push(caption(1, "hola"));
    page.push({ type: "caption_update", id: 1, strong_state: "pending" });
    const redo = page.el("history").querySelector(".redo");
    assert.equal(redo.disabled, true, "重译中：本来就灰");
    page.closeSocket();
    backLive(page);
    assert.equal(cmtRedo().disabled, true, "连回来照旧灰（它自己的规矩）");
    assert.equal(redo.disabled, true, "重译中的连回来照旧灰");
  });

  test(name("断线时：弹幕重译被重算（引擎消息）也不会偷偷放开；断着时引擎换成不翻弹幕的，连回来按新引擎算"), () => {
    const page = loadDesktop({ lang });
    hello(page, HELLO);
    page.push(CLAUDE);
    page.push(guardComment());
    const cmtRedo = () => page.el("comment-list").querySelector(".cmt-redo");
    page.closeSocket();
    assert.equal(cmtRedo().disabled, true);
    page.push(CLAUDE);                                     // 断着时又来一条引擎消息：重算后按钮仍是灰的
    assert.equal(cmtRedo().disabled, true, "重算不看锁的话这里会被放开");
    page.push({ type: "engine", engine: "auto", keys: {}, active: "local" });
    backLive(page);
    assert.equal(cmtRedo().disabled, true, "断着时引擎已换成不翻弹幕的：连回来按新引擎算，仍是灰的");
    page.push(CLAUDE);
    assert.equal(cmtRedo().disabled, false, "换回 Claude 才能点");
  });

  test(name("断线时：持续提示的 ×、「我加好了，再查一次」、最近直播间的小块置灰，连回来放开；× 点了不收起"), () => {
    const page = loadDesktop({ lang });
    hello(page, HELLO);
    const bar = page.el("incident-bar");
    const close = () => bar.querySelector(".incident-close");
    const recheck = () => bar.querySelector(".incident-recheck");
    const chips = () => page.el("recent-list").querySelectorAll(".recent-chip");
    assert.ok(close() && recheck() && chips().length === 1, "三种都画出来了");
    page.closeSocket();
    for (const b of [close(), recheck(), chips()[0]]) assert.equal(b.disabled, true);
    const before = page.sent.length;
    close().click(); recheck().click(); chips()[0].click();
    assert.equal(page.sent.length, before, "点了也一条没发");
    assert.ok(close(), "× 没有把这一条收起来");
    online(page);
    for (const b of [close(), recheck(), chips()[0]]) {
      assert.equal(b.disabled, false);
      assert.equal(b.dataset.cmdLock, undefined);
    }
    close().click();
    assert.ok(page.sent.some((m) => m.type === "dismiss_incident"), "连回来点 × 能发出去");
  });

  test(name("断着的时候又画出来的（持续提示、最近直播间、自检行）一画就是灰的，连回来放开"), () => {
    const page = loadDesktop({ lang });
    hello(page, Object.assign({}, HELLO, { incidents: {}, recent_rooms: [] }));
    page.closeSocket();
    // 真的断着时服务端推不来消息；这里借推消息当作「断着时页面自己把这几块重画了一遍」（比如换界面语言后重画）
    page.push({ type: "incident", id: "session:clock_gap", level: "warn", text: "18:07 电脑休眠了约 29 秒", ts: T, since: T, recheck: true });
    page.push({ type: "recent_rooms", entries: [{ streamer: "maria.ventas", url: "https://www.tiktok.com/@maria.ventas/live" }] });
    page.push({ type: "selfcheck", checks: [{ name: "Login", level: "warn", detail: "x", fix: "1. a\n2. b", recheck: true }],
                summary: { total: 1, fail: 0, warn: 1, ok: 0 } });
    const found = [page.el("incident-bar").querySelector(".incident-close"), page.el("incident-bar").querySelector(".incident-recheck"),
                   page.el("recent-list").querySelector(".recent-chip"), page.el("sc-list").querySelector(".sc-recheck")];
    found.forEach((b, i) => assert.ok(b, "第 " + i + " 种画出来了"));
    for (const b of found) assert.equal(b.disabled, true, "断着画出来的是灰的");
    backLive(page);
    for (const b of found) assert.equal(b.disabled, false, "连回来放开");
  });

  test(name("断线时：自检行里的「我加好了，再查一次」置灰，连回来放开"), () => {
    const page = loadDesktop({ lang });
    hello(page, HELLO);
    page.push({ type: "selfcheck", checks: [{ name: "Login", level: "warn", detail: "x", fix: "1. a\n2. b", recheck: true }],
                summary: { total: 1, fail: 0, warn: 1, ok: 0 } });
    const btn = () => page.el("sc-list").querySelector(".sc-recheck");
    assert.ok(btn(), "自检行里有「再查一次」");
    assert.equal(btn().disabled, false);
    page.closeSocket();
    assert.equal(btn().disabled, true);
    online(page);
    page.push({ type: "selfcheck", checks: [{ name: "Login", level: "warn", detail: "x", fix: "1. a\n2. b", recheck: true }],
                summary: { total: 1, fail: 0, warn: 1, ok: 0 } });
    assert.equal(btn().disabled, false);
  });

  test(name("断线时：自己有置灰规矩的——磁盘删除、本场重新启用、弹幕留意开关——连回来按各自的规矩重画"), () => {
    const state = Object.assign({}, GUARD_STATE, { status: "tripped", trip: { at: T, reason: "x", reenable_after: T + 600 } });
    const page = loadDesktop({ lang });
    hello(page, Object.assign({}, HELLO, { guard_state: state }));
    page.push({ type: "disk", free: 5e9, items: [{ id: "a", kind: "logs", label: "log a", size: 10, role: "other" },
                                                 { id: "b", kind: "logs", label: "log b", size: 20, role: "other" }] });
    const del = page.el("disk-delete");
    assert.equal(del.disabled, true, "没勾：本来就灰");
    const boxes = page.el("disk-list").querySelectorAll("input[type=checkbox]:checked");
    assert.equal(boxes.length, 0);
    const inputs = page.el("disk-list").descendants().filter((e) => e.tagName === "INPUT");
    inputs[0].checked = true;
    inputs[0].fire("change");
    assert.equal(del.disabled, false, "勾了一项：能点");
    page.closeSocket();
    assert.equal(del.disabled, true, "断开：磁盘删除置灰");
    online(page);
    page.push({ type: "disk", free: 5e9, items: [{ id: "a", kind: "logs", label: "log a", size: 10, role: "other" }] });
    assert.equal(del.disabled, true, "连回来后列表重画、没勾：按它自己的规矩灰着");
    assert.equal(page.el("guard-toggle").disabled, false, "弹幕留意开关放开（状态不是应急关）");
    const off = loadDesktop({ lang });
    hello(off, Object.assign({}, HELLO, { guard_state: Object.assign({}, GUARD_STATE, { status: "env_off" }) }));
    assert.equal(off.el("guard-toggle").disabled, true, "应急开关关着：本来就灰");
    off.closeSocket();
    off.reopen();
    hello(off, Object.assign({}, HELLO, { guard_state: Object.assign({}, GUARD_STATE, { status: "env_off" }) }));
    assert.equal(off.el("guard-toggle").disabled, true, "连回来照旧灰，不被放开");
  });
}
