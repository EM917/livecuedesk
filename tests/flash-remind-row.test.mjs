// 闪购展开区里「闪购提醒」那一小组的整页接线（web/index.html #flash-remind-card、web/app.js setFlashRemind）。
// （第三步前是设置里能点开的一行；现在是闪购卡片展开区里常显的一小组，摘要写在闪购卡片上。）
// 中文页、英文页各走一遍：1. 开关和卡片上的摘要跟着 hello、config 广播走，不带这个键的广播不动它；
// 2. 扳开关发 set_flash_remind，断线时扳回去；3. 小组标题不再是能点的行头，内容常显（不带 hidden）、不带 aria-expanded；
// 英文页上这一组一个汉字都不剩。
import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

import { runDesktop, leftoverChinese } from "./desktop-dom.mjs";

const ROOM = "https://www.tiktok.com/@luna_demo/live";
const TEXT = { zh: { on: "闪购提醒：开启", off: "闪购提醒：关闭" }, en: { on: "Flash Sale Notices: On", off: "Flash Sale Notices: Off" } };

function start(lang, enabled) {
  const page = runDesktop(lang);
  const config = { status: { state: "idle", detail: "" }, room_url: ROOM, version: "1.2.3" };
  if (enabled !== undefined) config.flash_remind_enabled = enabled;
  page.push({ type: "hello", config });
  return page;
}
const asks = (page) => page.sent.filter((m) => m.type === "set_flash_remind");

for (const lang of ["zh", "en"]) {
  const T = TEXT[lang];

  test(lang + "：开关和摘要跟着 hello、config 广播走", () => {
    const page = start(lang, true);
    assert.equal(page.el("flash-remind-toggle").checked, true);
    assert.equal(page.el("flash-remind-summary").textContent, T.on);
    page.push({ type: "config", flash_remind_enabled: false });
    assert.equal(page.el("flash-remind-toggle").checked, false);
    assert.equal(page.el("flash-remind-summary").textContent, T.off);
    page.push({ type: "config", recap_summary: null });              // 不带这个键的广播不动它
    assert.equal(page.el("flash-remind-toggle").checked, false);
    if (lang === "en") assert.deepEqual(leftoverChinese(page).filter((s) => /flash-remind/.test(s)), []);
  });

  test(lang + "：扳开关发 set_flash_remind；断线时发不出去就扳回去", () => {
    const page = start(lang, true);
    const toggle = page.el("flash-remind-toggle");
    toggle.checked = false;
    toggle.fire("change");
    assert.deepEqual(asks(page), [{ type: "set_flash_remind", value: false }]);
    page.offline();
    toggle.checked = true;
    toggle.fire("change");
    assert.equal(asks(page).length, 1);
    assert.equal(toggle.checked, false);
    assert.equal(page.el("flash-remind-summary").textContent, T.off);
  });

  test(lang + "：小组标题不是能点的行头，内容常显（原来：默认收着，点行头才展开）", () => {
    // 页面脚本不再认识标题和内容区（没有开合要管），所以只能从页面源码钉静态结构
    const html = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
    const head = html.match(/<h4 id="flash-remind-head"[^>]*>/);
    assert.ok(head, "标题是 h4，不是按钮");
    assert.doesNotMatch(head[0], /aria-expanded|aria-controls/, "不再有展开状态");
    assert.doesNotMatch(html.match(/<div id="flash-remind-body"[^>]*>/)[0], /hidden/, "内容静态就不带 hidden：一进来就露着");
    assert.doesNotMatch(html, /<button[^>]*id="flash-remind-head"/);
    const page = start(lang, true);
    assert.equal(asks(page).length, 0);
  });
}
