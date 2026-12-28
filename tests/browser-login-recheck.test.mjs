// 「重新检查」（web/app.js recheckButton / sendRecheck；后端 app/pipeline.py _recheck_browser_login）。
//
// 2026-10-29 新 Mac 上，中控照着「完全磁盘访问权限」那几步做完，在点「开始翻译」之前没有任何地方告诉他成没成。
// 这里在假 DOM 里把桌面页跑一遍（脚手架见 tests/desktop-dom.mjs），中文页、英文页各走一遍：
//   * 「没有读到 TikTok 登录」那条带 recheck 时，点开「授权」，那几步最后有这颗按钮；不带的没有；只有一行的接在字后面；
//   * 自检「浏览器登录」那一行带 recheck 时，那几步下面有这颗按钮；
//   * 点了发 {type: "recheck_browser_login"}，不带别的字段；
//   * 页面上有这颗按钮时，离开窗口再回来（blur→focus、visibilitychange）自动发一次，带 auto；两次之间至少隔 5 秒；
//     没离开过、按钮不在了，都不发；
//   * 刷新页面（hello 回放 config.incidents）照样画出按钮；
//   * Safari 被系统拒绝读取、Chrome 读到了登录（login-5，用户 2026-10-29 选 A）：点「开始翻译」之前，自检摘要就是
//     「1 项提醒」，那一行带那几步和这颗按钮。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { runDesktop, leftoverChinese } from "./desktop-dom.mjs";

const style = readFileSync(new URL("../web/style.css", import.meta.url), "utf8");
const ID = "login-unreadable";

// 样例照 app/browser_login.py no_login_notice 的样子抄（虚构路径）：第一行只说读不到哪个浏览器
const TEXT = {
  zh: {
    notice: "无法读取 Safari 登录信息\n" +
      "此权限授予 Python，由它运行的其他脚本也可读取受保护的数据。不再使用时可关闭。\n" +
      "需要登录的直播间可能无法连接，其他直播间不受影响。\n" +
      "1. 打开「系统设置 > 隐私与安全性 > 完全磁盘访问权限」。\n" +
      "2. 点「+」，按 ⌘⇧G，粘贴以下路径并回车，点「打开」，然后打开开关：\n" +
      "「/opt/demo/bin/python3.13」\n在列表中显示为 python3.13。\n3. 按 ⌘Q 退出 LiveCueDesk，然后重新打开。",
    signIn: "Safari 中未找到 TikTok 登录\n在 Safari 中登录 TikTok 后重试。\n需要登录的直播间可能无法连接，其他直播间不受影响。",
    again: "重新检查", more: "授权", label: "授权",
    row: { name: "浏览器登录", level: "warn", detail: "Chrome、Safari 都读不到，系统没给权限。只有要登录才能看的直播间用得到。",
           fix: "", more: "1. …\n2. …", recheck: true, more_label: "授权" },
    okRow: { name: "浏览器登录", level: "ok", detail: "Safari：读到了 TikTok 登录", fix: "" },
    // 照 app/selfcheck.py _browser_login_row 的样子抄：登录优先那一步要读的 Safari 被拒，Chrome 读到了登录
    refusedRow: { name: "浏览器登录", level: "warn",
                  detail: "读不到 Safari，系统没给权限。Chrome 里的登录读到了。只有要登录才能看的直播间用得到。",
                  fix: "", more: "1. …\n2. …", recheck: true, more_label: "授权" },
    others: [{ name: "语音识别", level: "ok", detail: "large-v3-turbo", fix: "" },
             { name: "审计日志", level: "ok", detail: "能正常写入", fix: "" }],
    oneWarning: "1 项提醒",
  },
  en: {
    notice: "Can’t read Safari sign-in\n" +
      "This access applies to Python, so other scripts it runs can also read protected data. Turn it off when no longer needed.\n" +
      "Streams that need a sign-in may not connect. Other streams work as usual.\n" +
      "1. Open System Settings > Privacy & Security > Full Disk Access.\n" +
      "2. Click +, press ⌘⇧G, paste the path below, press Return, click Open, and turn on its switch:\n" +
      "“/opt/demo/bin/python3.13”\nIn the list it’s called python3.13.\n3. Press ⌘Q to quit LiveCueDesk, then open it again.",
    signIn: "No TikTok sign-in found in Safari\nSign in to TikTok in Safari, then try again.\nStreams that need a sign-in may not connect. Other streams work as usual.",
    again: "Check Again", more: "Allow", label: "Allow",
    row: { name: "Browser Login", level: "warn", detail: "Can’t read Chrome, Safari. macOS hasn’t given the app access. Only streams that need a sign-in use this.",
           fix: "", more: "1. …\n2. …", recheck: true, more_label: "Allow" },
    okRow: { name: "Browser Login", level: "ok", detail: "Safari: found a TikTok sign-in", fix: "" },
    refusedRow: { name: "Browser Login", level: "warn",
                  detail: "Can’t read Safari. macOS hasn’t given the app access. Found a sign-in in Chrome. Only streams that need a sign-in use this.",
                  fix: "", more: "1. …\n2. …", recheck: true, more_label: "Allow" },
    others: [{ name: "Speech Recognition", level: "ok", detail: "large-v3-turbo", fix: "" },
             { name: "Audit Log", level: "ok", detail: "Can write to the log", fix: "" }],
    oneWarning: "1 warning",
  },
};

const shown = (el) => !el.classList.contains("hidden");
const rechecks = (page) => page.sent.filter((m) => m.type === "recheck_browser_login");

function hello(page, extra) {
  page.push({ type: "hello", config: Object.assign({ status: { state: "live", detail: "" }, version: "1.2.3" },
                                                   extra || {}) });
}
const incident = (page, more) => page.push(Object.assign({ type: "incident", id: ID, level: "warn", ts: 1 }, more));
// 这一条现在带 ×（2026-11-11，排在文字后面）：文字那一截是 × 前面的那个元素
const span = (page) => page.el("incident-bar").children[0].children.filter((c) => !c.cls.includes("incident-close")).pop();
const button = (el, cls) => el.querySelector("." + cls);
const selfcheck = (page, checks) => page.push({ type: "selfcheck", checks, summary: { warn: 1, fail: 0 } });

for (const lang of ["zh", "en"]) {
  const W = TEXT[lang];

  test(lang + "：系统拒绝读取那条持续提示，「重新检查」在详情最后，主行只有「授权」；点了发 recheck_browser_login", () => {
    const page = runDesktop(lang);
    hello(page);
    incident(page, { text: W.notice, recheck: true });
    const s = span(page);
    const more = button(s, "banner-more");
    const again = button(s, "incident-recheck");
    assert.ok(more, "换行以后收着，有「授权」");
    assert.ok(again, "有「重新检查」");
    assert.equal(more.textContent, W.more);
    assert.equal(again.textContent, W.again);
    assert.equal(again.tagName, "BUTTON");
    const rest = button(s, "incident-rest");
    assert.equal(shown(rest), false, "其余几行折着");
    const kids = s.children;
    assert.ok(kids.indexOf(more) < kids.indexOf(rest), "「授权」接在第一行的字后面");
    assert.equal(rest.lastChild, again, "「重新检查」在那几步最后");
    again.click();
    assert.deepEqual(rechecks(page), [{ type: "recheck_browser_login" }], "手点的不带 auto，也不带别的字段");
    // 展开、收起不影响这颗按钮
    more.click();
    assert.ok(button(span(page), "incident-recheck"));
    // 只有一行、又带 recheck 的：没有详情可放，接在字后面
    incident(page, { text: W.signIn.split("\n")[0], recheck: true });
    assert.equal(button(span(page), "banner-more"), null);
    assert.equal(span(page).lastChild, button(span(page), "incident-recheck"));
    if (lang === "en") assert.deepEqual(leftoverChinese(page), []);
  });

  test(lang + "：不带 recheck 的（读得到、没登录）没有这颗按钮；撤掉以后也没有", () => {
    const page = runDesktop(lang);
    hello(page);
    incident(page, { text: W.signIn });
    assert.equal(button(span(page), "incident-recheck"), null);
    incident(page, { text: W.notice, recheck: true });
    assert.ok(button(span(page), "incident-recheck"));
    incident(page, { text: W.signIn });              // 重查后换成叫人去登录的那种：按钮跟着没了
    assert.equal(button(span(page), "incident-recheck"), null);
    incident(page, { level: "clear" });
    assert.equal(page.el("incident-bar").children.length, 0);
  });

  test(lang + "：刷新页面（hello 回放 config.incidents）照样画出这颗按钮", () => {
    const page = runDesktop(lang);
    hello(page, { incidents: { [ID]: { id: ID, level: "warn", text: W.notice, since: 1, ts: 1, recheck: true } } });
    assert.equal(button(span(page), "incident-recheck").textContent, W.again);
  });

  test(lang + "：自检「浏览器登录」那一行带那几步时，下面有「重新检查」", () => {
    const page = runDesktop(lang);
    hello(page, { status: { state: "idle", detail: "" } });
    selfcheck(page, [W.row]);
    const li = page.el("sc-list").children[0];
    const again = button(li, "sc-recheck");
    assert.ok(again, "带 recheck 的那一行有按钮");
    assert.equal(again.textContent, W.again);
    assert.ok(again.cls.includes("btn") && again.cls.includes("small"));
    again.click();
    assert.deepEqual(rechecks(page), [{ type: "recheck_browser_login" }]);
    selfcheck(page, [W.okRow]);
    assert.equal(button(page.el("sc-list").children[0], "sc-recheck"), null, "读到登录：按钮没了");
    if (lang === "en") assert.deepEqual(leftoverChinese(page), []);
  });

  test(lang + "：Safari 被拒、Chrome 读到登录（login-5 A）：开始之前摘要就是「1 项提醒」，点开那一行有步骤和按钮", () => {
    const page = runDesktop(lang);
    hello(page, { status: { state: "idle", detail: "" } });
    const checks = [W.others[0], W.refusedRow, W.others[1]];
    page.push({ type: "selfcheck", checks, summary: { total: 3, fail: 0, warn: 1, ok: 2 } });
    assert.equal(page.el("sc-summary").textContent, W.oneWarning);
    assert.ok(page.el("sc-head").cls.includes("has-warn") && !page.el("sc-head").cls.includes("has-fail"));
    // 提醒不自己展开（只有未生效的项才展开，web/app.js nextAutoOpen）：中控点开才看得到那几步
    assert.equal(shown(page.el("sc-list")), false);
    page.el("sc-head").click();
    assert.equal(shown(page.el("sc-list")), true);
    const li = page.el("sc-list").children[1];
    assert.ok(li.cls.includes("warn"));
    const fix = button(li, "sc-fix");
    assert.ok(fix, "带那几步");
    assert.ok(fix.textContent.startsWith(W.refusedRow.more), fix.textContent);
    const again = button(fix, "sc-recheck");
    assert.ok(again, "那几步下面有「重新检查」");
    assert.equal(again.textContent, W.again);
    for (const other of [page.el("sc-list").children[0], page.el("sc-list").children[2]]) {
      assert.equal(button(other, "sc-fix"), null, "通过的行不带步骤");
    }
    // 开始之前、只有这一行带按钮：从系统设置切回窗口也自动重查一次
    page.winFire("blur");
    page.winFire("focus");
    assert.deepEqual(rechecks(page), [{ type: "recheck_browser_login", auto: true }]);
    if (lang === "en") assert.deepEqual(leftoverChinese(page), []);
  });

  test(lang + "：自检行带 more_label 时步骤默认收着，点按钮才出来；整个列表重画后照旧展开着（按行名记）", () => {
    const page = runDesktop(lang);
    hello(page, { status: { state: "idle", detail: "" } });
    selfcheck(page, [W.row, W.others[0]]);
    const row = () => page.el("sc-list").children[0];
    const toggle = () => button(row(), "sc-more");
    assert.equal(shown(button(row(), "sc-fix")), false, "默认收着");
    assert.equal(toggle().textContent, W.label);
    assert.equal(toggle().getAttribute("aria-expanded"), "false");
    assert.equal(toggle().getAttribute("aria-label"), W.label + (lang === "zh" ? "：" : ": ") + W.row.name, "读屏名：看得见的字在前，后面是行名");
    toggle().click();
    assert.equal(shown(button(row(), "sc-fix")), true);
    assert.equal(toggle().getAttribute("aria-expanded"), "true");
    assert.equal(toggle().textContent, W.label, "展开后字不变，只有箭头转向");
    selfcheck(page, [W.others[0], W.row]);            // 重查：换了位置、整个重画
    const again = page.el("sc-list").children[1];
    assert.equal(shown(button(again, "sc-fix")), true, "展开状态跟着行名走");
    button(again, "sc-more").click();
    assert.equal(shown(button(again, "sc-fix")), false);
    selfcheck(page, [W.row]);
    assert.equal(shown(button(row(), "sc-fix")), false, "收起也记住");
    // 不带 more_label 的行也收着，按钮只有箭头
    selfcheck(page, [{ name: W.others[0].name, level: "warn", detail: "x", more: "y" }]);
    assert.equal(button(row(), "sc-more").textContent, "");
    assert.equal(shown(button(row(), "sc-fix")), false);
  });

  test(lang + "：页面上有这颗按钮时，离开窗口再回来自动发一次（带 auto），两次之间至少隔 5 秒", () => {
    const page = runDesktop(lang);
    hello(page);
    // 没有按钮：离开、回来都不发
    page.winFire("blur");
    page.winFire("focus");
    assert.deepEqual(rechecks(page), []);
    incident(page, { text: W.notice, recheck: true });
    // 没离开过就拿到焦点（比如点了一下窗口）：不发
    page.winFire("focus");
    assert.deepEqual(rechecks(page), []);
    // 去系统设置（窗口失焦）再切回来：发一次
    page.winFire("blur");
    page.winFire("focus");
    assert.deepEqual(rechecks(page), [{ type: "recheck_browser_login", auto: true }]);
    // 马上又切走、切回来：不到 5 秒，不发
    page.advance(4999);
    page.winFire("blur");
    page.winFire("focus");
    assert.equal(rechecks(page).length, 1);
    // 过了 5 秒：再切一次就发（上一次没发出去的那次离开也算数）
    page.advance(1);
    page.winFire("focus");
    assert.equal(rechecks(page).length, 2);
    // 手点的也算一次：紧接着切回来不再自动发
    page.advance(10000);
    button(span(page), "incident-recheck").click();
    page.winFire("blur");
    page.winFire("focus");
    assert.deepEqual(rechecks(page).map((m) => !!m.auto), [true, true, false]);
  });

  test(lang + "：visibilitychange 同样算离开、回来；按钮不在了就不发；断线时发不出去，下次回来再发", () => {
    const page = runDesktop(lang);
    hello(page);
    incident(page, { text: W.notice, recheck: true });
    page.document.visibilityState = "hidden";
    page.docFire("visibilitychange");
    page.document.visibilityState = "visible";
    page.docFire("visibilitychange");
    assert.deepEqual(rechecks(page), [{ type: "recheck_browser_login", auto: true }]);
    // 离开期间提示撤了（比如别处重查读到了登录）：回来不发
    page.advance(6000);
    page.winFire("blur");
    incident(page, { level: "clear" });
    page.winFire("focus");
    assert.equal(rechecks(page).length, 1);
    // 只有自检那一行带按钮（待机时）：一样算
    hello(page, { status: { state: "idle", detail: "" } });
    selfcheck(page, [W.row]);
    page.winFire("blur");
    page.offline();
    page.winFire("focus");
    assert.equal(rechecks(page).length, 1, "连接断着：没发出去");
    page.online();
    page.winFire("focus");
    assert.equal(rechecks(page).length, 2, "连上以后再回来：补发");
  });
}

test("样式：持续提示里的「重新检查」用这一条的字色加下划线（橙底、红底上的蓝字对比不够）", () => {
  assert.match(style, /\.incident \.incident-recheck \{[^}]*color: inherit;[^}]*text-decoration: underline;/);
  assert.match(style, /\.ln \.sc-fix \.sc-recheck \{[^}]*display: block;/);
});
