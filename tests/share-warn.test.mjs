// 手机同看开着时的常驻提示（web/app.js updateShareNote）：顶栏按钮自己写成「手机同看 · 开着」、悬停说明是完整那句话，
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
  zh: { sentence: "手机同看开着：同一个 Wi-Fi 里的人有可能看到字幕和弹幕。在外面直播时建议关掉。",
        btnOn: "手机同看 · 开着", btnOff: "手机同看", titleOff: "打开/收起手机同看面板",
        stOn: "开着", stOff: "关着", btnN: "手机同看 · 2 人", chipN: "2 人在看" },
  en: { sentence: "Phone Viewing is on: people on the same Wi-Fi may be able to see captions and comments. " +
                  "Turn it off when you stream away from home.",
        btnOn: "Phone Viewing · On", btnOff: "Phone Viewing", titleOff: "Show or hide Phone Viewing",
        stOn: "On", stOff: "Off", btnN: "Phone Viewing · 2", chipN: "2 watching" },
};
const noteHidden = (page) => page.el("share-live-note").classList.contains("hidden");
// 小格上看得见的两样：状态字（关着 / 开着 / N 人在看）和人数（没有人时空着、藏着）
const chip = (page) => ({ state: page.el("share-chip-state").textContent, count: page.el("share-btn-count").textContent,
                          countShown: !page.el("share-btn-count").classList.contains("hidden") });

for (const lang of ["zh", "en"]) {
  const t = T[lang];
  test("同看关着：按钮原样、面板里没有这句话（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: OFF });
    assert.equal(page.el("share-btn-text").textContent, t.btnOff);
    assert.deepEqual(chip(page), { state: t.stOff, count: "", countShown: false }, "小格上写「关着」，没有人数");
    assert.equal(page.el("share-btn").title, t.titleOff);
    assert.ok(!page.el("share-btn").classList.contains("on"));
    assert.ok(noteHidden(page));
    assert.equal(page.el("share-live-note").textContent, "");
  });

  test("同看开着：按钮变「开着」、悬停是完整句子、面板顶部有同一句；关掉全部恢复（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: OFF });
    page.push(ON);
    assert.equal(page.el("share-btn-text").textContent, t.btnOn);
    assert.deepEqual(chip(page), { state: t.stOn, count: "", countShown: false }, "小格上写「开着」，还没人看：没有人数");
    assert.ok(page.el("share-btn").classList.contains("on"));
    assert.equal(page.el("share-btn").title, t.sentence);
    assert.ok(!noteHidden(page));
    assert.equal(page.el("share-live-note").textContent, t.sentence);
    assert.equal(page.el("share-state").textContent, t.stOn);   // 面板右上角的状态字跟按钮同一个词
    page.push(Object.assign({}, ON, { viewers: 2 }));      // 有人在看：按钮写人数，句子仍在
    assert.equal(page.el("share-btn-text").textContent, t.btnN);
    assert.deepEqual(chip(page), { state: t.chipN, count: "2", countShown: true }, "小格上写人数");
    assert.ok(page.el("share-btn").classList.contains("on"));
    assert.ok(!noteHidden(page));
    assert.equal(page.el("share-btn").title, t.sentence);
    page.push(OFF);
    assert.equal(page.el("share-state").textContent, t.stOff);
    assert.equal(page.el("share-btn-text").textContent, t.btnOff);
    assert.deepEqual(chip(page), { state: t.stOff, count: "", countShown: false }, "关掉：小格回到「关着」，人数收掉");
    assert.equal(page.el("share-btn").title, t.titleOff);
    assert.ok(!page.el("share-btn").classList.contains("on"));
    assert.ok(noteHidden(page));
    assert.equal(page.el("share-live-note").textContent, "");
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

test("页面源码里没有 #share-warn，句子的元素在面板里、在说明文字前面", () => {
  const html = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
  assert.ok(!html.includes("share-warn"));
  const i = html.indexOf('id="share-live-note"');
  assert.ok(html.indexOf('id="share-panel"') < i && i < html.indexOf('id="share-desc"'));
});
