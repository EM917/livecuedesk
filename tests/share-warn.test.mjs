// 手机同看开着时的常驻提示（web/app.js updateShareNote）：顶栏按钮自己写成「手机同看 · 已开启」、悬停说明是同一句话，
// 面板顶部（#share-live-note）常驻同一句；关着恢复原样；没有整行条子（#share-warn）。
// #share-btn-text 在新界面里是视觉隐藏的 .chip-full（只给读屏念）：看得见的是小格上的状态字 #share-chip-state（宽窗口）
// 和人数 #share-btn-count（窄一点的窗口），下面每处都三样一起钉（chip()）。
// 页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadDesktop, hello } from "./desktop-page.mjs";

const ON = { type: "viewer", on: true, ip: "192.168.1.5", ips: [], url: "http://192.168.1.5:8766/#k", viewers: 0, max_viewers: 12 };
const OFF = { type: "viewer", on: false, url: null, viewers: 0, note: "" };
const T = {
  zh: { sentence: "同一 Wi-Fi 内的人可能看到，外出时建议停止",
        btnOn: "手机同看 · 已开启", btnOff: "手机同看", titleOff: "手机同看", btnFail: "手机同看 · 无法开启",
        stOn: "已开启", stOff: "已关闭", stFail: "无法开启", btnN: "手机同看 · 2 人观看", chipN: "2 人观看", tileN: "已开启 · 2 人观看" },
  en: { sentence: "May be visible on this Wi-Fi. Stop sharing when away.",
        btnOn: "Phone Viewing · On", btnOff: "Phone Viewing", titleOff: "Phone Viewing", btnFail: "Phone Viewing · Couldn’t turn on",
        stOn: "On", stOff: "Off", stFail: "Couldn’t turn on", btnN: "Phone Viewing · 2 watching", chipN: "2 watching", tileN: "On · 2 watching" },
};
const noteHidden = (page) => page.el("share-live-note").classList.contains("hidden");
// 小格上看得见的两样：状态字（已关闭 / 已开启 / N 人观看 / 无法开启）和人数（没有人时空着、藏着）
const chip = (page) => ({ state: page.el("share-chip-state").textContent, count: page.el("share-btn-count").textContent,
                          countShown: !page.el("share-btn-count").classList.contains("hidden") });

for (const lang of ["zh", "en"]) {
  const t = T[lang];
  test("同看关着：按钮原样、面板里没有这句话（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: OFF });
    assert.equal(page.el("share-btn-text").textContent, t.btnOff);
    assert.deepEqual(chip(page), { state: t.stOff, count: "", countShown: false }, "小格上写「已关闭」，没有人数");
    assert.equal(page.el("share-btn").title, t.titleOff);
    assert.ok(!page.el("share-btn").classList.contains("on"));
    assert.ok(noteHidden(page));
    assert.equal(page.el("share-live-note").textContent, "");
  });

  test("同看开着：按钮变「已开启」、悬停是同一句、面板顶部有同一句；关掉全部恢复（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: OFF });
    page.push(ON);
    assert.equal(page.el("share-btn-text").textContent, t.btnOn);
    assert.deepEqual(chip(page), { state: t.stOn, count: "", countShown: false }, "小格上写「已开启」，还没人看：没有人数");
    assert.ok(page.el("share-btn").classList.contains("on"));
    assert.equal(page.el("share-btn").title, t.sentence);
    assert.ok(!noteHidden(page));
    assert.equal(page.el("share-live-note").textContent, t.sentence);
    assert.equal(page.el("share-state").textContent, t.stOn);   // 面板右上角的状态字跟按钮同一个词
    page.push(Object.assign({}, ON, { viewers: 2 }));      // 有人在看：按钮写人数，句子仍在
    assert.equal(page.el("share-btn-text").textContent, t.btnN);
    assert.deepEqual(chip(page), { state: t.chipN, count: "2", countShown: true }, "小格上写人数");
    assert.equal(page.el("share-tile-state").textContent, t.tileN, "首页卡片：开着加人数");
    assert.ok(page.el("share-btn").classList.contains("on"));
    assert.ok(!noteHidden(page));
    assert.equal(page.el("share-btn").title, t.sentence);
    page.push(OFF);
    assert.equal(page.el("share-state").textContent, t.stOff);
    assert.equal(page.el("share-btn-text").textContent, t.btnOff);
    assert.deepEqual(chip(page), { state: t.stOff, count: "", countShown: false }, "关掉：小格回到「已关闭」，人数收掉");
    assert.equal(page.el("share-btn").title, t.titleOff);
    assert.ok(!page.el("share-btn").classList.contains("on"));
    assert.ok(noteHidden(page));
    assert.equal(page.el("share-live-note").textContent, "");
  });

  test("点了开始没开成：小格、卡片、标题行都写「无法开启」（红灯），原因在详情最上面；再关一次就恢复（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: OFF });
    page.push(Object.assign({}, OFF, { note: t.stFail, note_detail: "端口 8766\n系统返回：x" }));
    assert.equal(page.el("share-btn-text").textContent, t.btnFail);
    assert.deepEqual(chip(page), { state: t.stFail, count: "", countShown: false });
    assert.equal(page.el("share-tile-state").textContent, t.stFail);
    assert.equal(page.el("share-tile-lamp").className, "lamp fail");
    assert.equal(page.el("share-lamp").className, "lamp fail");
    assert.equal(page.el("share-state").textContent, t.stFail);
    assert.ok(page.el("share-btn").classList.contains("fail"));
    assert.ok(!page.el("share-toggle").classList.contains("hidden"), "还能再点「开始同看」");
    assert.ok(page.el("share-status").classList.contains("hidden"), "不另起状况行");
    assert.equal(page.el("share-fail-detail").textContent, "端口 8766\n系统返回：x");
    assert.ok(!page.el("share-fail-detail").classList.contains("hidden"));
    assert.notEqual(page.el("share-desc").textContent, t.stFail, "名称下方那行照旧写未开启的说明");
    page.push(OFF);
    assert.equal(page.el("share-state").textContent, t.stOff);
    assert.equal(page.el("share-tile-lamp").className, "lamp");
    assert.ok(!page.el("share-btn").classList.contains("fail"));
    assert.ok(page.el("share-fail-detail").classList.contains("hidden"));
  });

  test("没读到地址、二维码没画出来：状况行一句短状态加详情，重画不收起、换了一件事收起（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: OFF });
    const has = (id) => !page.el(id).classList.contains("hidden");
    const noIp = { type: "viewer", on: true, ip: null, ips: [], url: null, viewers: 0, max_viewers: 12, note: "甲", note_detail: "一\n二" };
    page.push(noIp);
    assert.ok(has("share-status") && has("share-status-more") && !has("share-status-detail"));
    assert.equal(page.el("share-status-value").textContent, "甲");
    assert.ok(!has("share-link-note"), "没有链接，也就没有「请勿转发」");
    assert.ok(!has("share-desc"), "未开启的说明收起");
    page.el("share-status-more").click();
    assert.ok(has("share-status-detail"));
    assert.deepEqual(page.el("share-status-detail").childNodes.map((p) => p.textContent), ["一", "二"]);
    page.push(Object.assign({}, noIp, { viewers: 1 }));
    assert.ok(has("share-status-detail"), "重画后还展开着");
    page.push(Object.assign({}, ON, { note: "乙", note_detail: "三", qr_rows: null }));
    assert.equal(page.el("share-status-value").textContent, "乙");
    assert.ok(has("share-status") && !has("share-status-detail"), "换成二维码没画出来：收起");
    assert.ok(has("share-link-note"), "有链接就写「持有链接即可查看，请勿转发」");
    page.push(OFF);
    assert.ok(!has("share-status"));
  });

  test("文字没变就不重写 DOM（读屏不重复念）（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: OFF });
    page.push(ON);
    const node = page.el("share-live-note").firstChild;
    page.push(Object.assign({}, ON, { viewers: 1 }));
    page.push(Object.assign({}, ON, { viewers: 3 }));
    assert.equal(page.el("share-live-note").firstChild, node);   // 同一个文字节点，没被重建
    assert.equal(page.el("share-live-note").textContent, t.sentence);
  });

  test("重启后 hello 里同看是开着的（比如服务端还开着）：句子也在（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: ON });
    assert.ok(!noteHidden(page));
    assert.equal(page.el("share-btn-text").textContent, t.btnOn);
    assert.deepEqual(chip(page), { state: t.stOn, count: "", countShown: false });
  });

  test("没有整行条子，也没有关闭按钮（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: ON });
    assert.equal(page.el("share-warn"), undefined);
    const walk = (n) => (n.childNodes || []).some((c) => c.tagName === "BUTTON" || walk(c));
    assert.ok(!walk(page.el("share-live-note")));
  });
}

test("链接那句安全提醒在主行，不在详情里；「详情」里照样写全", () => {
  const html = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
  const help = html.slice(html.indexOf('id="share-help"'), html.indexOf('id="switch-panel"'));
  const line = '<p id="share-link-note" class="share-desc hidden" data-en="Anyone with the link can view. Don’t share it.">持有链接即可查看，请勿转发</p>';
  assert.ok(html.includes(line) && !help.includes("share-link-note"));
  assert.ok(help.includes("应当作密码保管") && help.includes("Treat it like a password."));
});

test("页面源码里没有 #share-warn，句子的元素在面板里、在说明文字前面", () => {
  const html = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
  assert.ok(!html.includes("share-warn"));
  const i = html.indexOf('id="share-live-note"');
  assert.ok(html.indexOf('id="share-panel"') < i && i < html.indexOf('id="share-desc"'));
});
