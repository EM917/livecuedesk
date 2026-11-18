// 手机同看开着时，顶栏下一直有一行提示（web/index.html #share-warn、web/app.js updateShareWarn）：
// 开着就在、不能关、关掉同看才消失；中英文各一句。页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop, hello } from "./desktop-page.mjs";

const hidden = (page) => page.el("share-warn").classList.contains("hidden");
const text = (page) => page.el("share-warn").textContent;
const ON = { type: "viewer", on: true, ip: "192.168.1.5", ips: [], url: "http://192.168.1.5:8766/#k", viewers: 0, max_viewers: 12 };
const OFF = { type: "viewer", on: false, url: null, viewers: 0, note: "" };

for (const lang of ["zh", "en"]) {
  test("同看关着：没有提示（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: OFF });
    assert.ok(hidden(page));
    assert.equal(text(page), "");
  });

  test("同看开着：提示在，关掉就没了（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: OFF });
    page.push(ON);
    assert.ok(!hidden(page));
    assert.match(text(page), lang === "zh" ? /同一个 Wi-Fi 里的人有可能看到字幕和弹幕/ : /same Wi-Fi may be able to see captions and comments/);
    assert.match(text(page), lang === "zh" ? /建议关掉/ : /Turn it off/);
    page.push(Object.assign({}, ON, { viewers: 2 }));      // 有人在看：仍在
    assert.ok(!hidden(page));
    page.push(OFF);
    assert.ok(hidden(page));
  });

  test("重启后 hello 里同看是开着的（比如服务端还开着）：提示也在（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: ON });
    assert.ok(!hidden(page));
  });

  test("提示里没有关闭按钮（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { viewer: ON });
    const walk = (n) => (n.childNodes || []).some((c) => c.tagName === "BUTTON" || walk(c));
    assert.ok(!walk(page.el("share-warn")));
  });
}
