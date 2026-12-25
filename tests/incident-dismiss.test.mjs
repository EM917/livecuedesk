// 顶部持续提示条上的 ×：时钟跳变那一条（session:clock_gap，2026-10-21）和「没有读到 TikTok 登录」那一条
// （login-unreadable，2026-11-11）有，别的没有。
//
// 页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs），中文、英文两种界面各跑一遍：
//   1. 时钟跳变那一条画 ×，名单以外的提示（审计写不进去、网络断了……）照旧没有；
//   2. 点 × 发 dismiss_incident（带看到的那一条的 ts），这一页先收起，别的提示不动；
//   3. 服务端又挂出来（又跳了一次，文字是「本场第 N 次」）：× 跟着回来，点了带的是新的 ts；
//   4. 连接断着时点 ×：发不出去就不收——不然这一页看着关掉了，重连后又冒出来；
//   5. 按钮的 title、aria-label 是界面文字，跟着界面语言走；
//   6. 「没有读到 TikTok 登录」那一条：× 和「授权」并排（「重新检查」在详情里），点了同样发 dismiss_incident。
// 服务端那一半（只认这一条、ts 对不上不收、10 分钟自己收起）在 tests/test_clock_gap_dismiss.py。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop, hello, T } from "./desktop-page.mjs";

const KEY = "session:clock_gap";
const CLOSE = { zh: "关闭", en: "Close" };
const GAP1 = "电脑休眠约 29 秒，未监听\n18:07–18:08 电脑休眠或挂起，期间未监听。\n直播时接通电源，勿合盖。";
const GAP2 = "电脑休眠约 40 秒，未监听\n18:20–18:21 电脑休眠或挂起，期间未监听。\n直播时接通电源，勿合盖。\n本场第 2 次。";
const AUDIT = "审计日志写不进去";
const LOGIN = "login-unreadable";
// 样例照 app/browser_login.py no_login_notice 的样子抄（虚构路径）：超过 3 行，页面只露第一行
const LOGIN_TEXT = "无法读取 Safari 登录信息\n" +
  "此权限授予 Python，由它运行的其他脚本也可读取受保护的数据。不再使用时可关闭。\n" +
  "需要登录的直播间可能无法连接，其他直播间不受影响。\n" +
  "为 Python 打开「完全磁盘访问权限」：\n" +
  "1. 打开「系统设置 > 隐私与安全性 > 完全磁盘访问权限」。\n" +
  "2. 点「+」，按 ⌘⇧G，粘贴以下路径并回车，点「打开」，然后打开开关：\n" +
  "「/opt/demo/bin/python3.13」\n" +
  "在列表中显示为 python3.13。\n" +
  "3. 按 ⌘Q 退出 LiveCueDesk，然后重新打开。\n" +
  "开关已打开但仍无法读取时，在列表中选中该项，点「−」移除，再重复第 2 步。";

const rows = (page) => page.el("incident-bar").children;
// 一行 = 级别图标 + 文字 <span>（+ 能关的那条另有 ×）：只取文字那一截
const textOf = (row) => row.children.filter((c) => c.tagName === "SPAN").map((s) => s.textContent).join("");
// 有详情的那几条：主行后面接着「详情」按钮，再是藏着的详情
const drawn = (text, lang) => text.replace("\n", lang === "en" ? "Details" : "详情");
const closeOf = (row) => row.querySelector(".incident-close");
const dismissals = (page) => page.sent.filter((m) => m.type === "dismiss_incident");

function withIncidents(page) {
  hello(page, { incidents: {
    [KEY]: { id: KEY, level: "warn", text: GAP1, since: T + 5, ts: T + 5 },
    "session:audit-write": { id: "session:audit-write", level: "error", text: AUDIT, since: T + 1, ts: T + 1 },
  } });
}

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";

  test(name("时钟跳变那一条有 ×、审计那一条没有，按钮的 title / aria-label 跟着界面语言"), () => {
    const page = loadDesktop({ lang });
    withIncidents(page);
    const [audit, gap] = rows(page);                       // 按出现的先后排：审计那条先出现
    assert.equal(textOf(audit), AUDIT);
    assert.equal(textOf(gap), drawn(GAP1, lang));
    assert.equal(closeOf(audit), null, "别的提示照旧不能关");
    assert.equal(audit.classList.contains("dismissible"), false);
    const btn = closeOf(gap);
    assert.ok(btn, "时钟跳变那一条要有 ×");
    assert.equal(btn.tagName, "BUTTON");
    assert.equal(btn.type, "button");
    assert.equal(btn.getAttribute("title"), CLOSE[lang]);
    assert.equal(btn.getAttribute("aria-label"), CLOSE[lang]);
    assert.ok(gap.classList.contains("dismissible"));
    assert.equal(page.el("incident-bar").classList.contains("hidden"), false);
  });

  test(name("点 × 发 dismiss_incident（带看到的 ts），这一页先收起，别的提示不动"), () => {
    const page = loadDesktop({ lang });
    withIncidents(page);
    closeOf(rows(page)[1]).click();
    assert.deepEqual(dismissals(page), [{ type: "dismiss_incident", id: KEY, ts: T + 5 }]);
    assert.deepEqual(rows(page).map(textOf), [AUDIT]);
    // 服务端的 clear 回来：已经收起了，再收一次也不出错
    page.push({ type: "incident", id: KEY, level: "clear", text: "", ts: T + 6 });
    assert.deepEqual(rows(page).map(textOf), [AUDIT]);
  });

  test(name("又跳一次：服务端重新挂出（本场第 2 次），× 跟着回来，点了带新的 ts"), () => {
    const page = loadDesktop({ lang });
    withIncidents(page);
    closeOf(rows(page)[1]).click();
    page.push({ type: "incident", id: KEY, level: "warn", text: GAP2, ts: T + 800 });
    const gap = rows(page).find((r) => textOf(r) === drawn(GAP2, lang));
    assert.ok(gap && closeOf(gap), "重新挂出的那条照样有 ×");
    closeOf(gap).click();
    assert.deepEqual(dismissals(page).map((m) => m.ts), [T + 5, T + 800]);
    assert.deepEqual(rows(page).map(textOf), [AUDIT]);
  });

  test(name("只剩这一条时点 ×：整条提示栏收起"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push({ type: "incident", id: KEY, level: "warn", text: GAP1, ts: T + 5 });
    assert.equal(page.el("incident-bar").classList.contains("hidden"), false);
    closeOf(rows(page)[0]).click();
    assert.equal(rows(page).length, 0);
    assert.equal(page.el("incident-bar").classList.contains("hidden"), true);
  });

  test(name("连接断着时点 ×：发不出去就不收，重连后的 hello 以服务端为准"), () => {
    const page = loadDesktop({ lang });
    withIncidents(page);
    page.disconnect();
    closeOf(rows(page)[1]).click();
    assert.deepEqual(dismissals(page), []);
    assert.deepEqual(rows(page).map(textOf), [AUDIT, drawn(GAP1, lang)], "没发出去：这一页也不收");
    page.connect();
    closeOf(rows(page)[1]).click();
    assert.equal(dismissals(page).length, 1);
    assert.deepEqual(rows(page).map(textOf), [AUDIT]);
  });

  test(name("「没有读到 TikTok 登录」那一条也有 ×：主行只有「授权」和它，点了发 dismiss_incident"), () => {
    const page = loadDesktop({ lang });
    hello(page, { incidents: {
      [LOGIN]: { id: LOGIN, level: "warn", text: LOGIN_TEXT, recheck: true, since: T + 3, ts: T + 3 },
      "session:audit-write": { id: "session:audit-write", level: "error", text: AUDIT, since: T + 1, ts: T + 1 },
    } });
    const [audit, login] = rows(page);
    assert.equal(closeOf(audit), null, "别的提示照旧不能关");
    const btn = closeOf(login);
    assert.ok(btn, "没有读到登录那一条要有 ×");
    assert.ok(login.classList.contains("dismissible"));
    assert.equal(btn.getAttribute("title"), CLOSE[lang]);
    assert.equal(btn.getAttribute("aria-label"), CLOSE[lang]);
    assert.ok(login.querySelector(".banner-more"), "折着的那几步照旧能展开");
    assert.ok(login.querySelector(".incident-rest").querySelector(".incident-recheck"), "「重新检查」在详情里");
    btn.click();
    assert.deepEqual(dismissals(page), [{ type: "dismiss_incident", id: LOGIN, ts: T + 3 }]);
    assert.deepEqual(rows(page).map(textOf), [AUDIT]);
    // 服务端又挂出来（TikTok 不给流地址的那种失败）：× 跟着回来
    page.push({ type: "incident", id: LOGIN, level: "warn", text: LOGIN_TEXT, recheck: true, ts: T + 900 });
    const back = rows(page).find((r) => r.querySelector(".incident-recheck"));
    assert.ok(back && closeOf(back), "重新挂出的那条照样有 ×");
  });
}
