// 闪购展开区里「停止时提醒」那一行的整页接线（web/index.html #flash-remind-card、web/app.js setFlashRemind）。
// （第三步前是设置里能点开的一行；现在是闪购卡片展开区里常显的一小组，摘要写在闪购卡片上。）
// 中文页、英文页各走一遍：1. 开关和卡片上的摘要跟着 hello、config 广播走，不带这个键的广播不动它；
// 2. 扳开关发 set_flash_remind，断线时扳回去；3. 没有小标题；开关常显，说明收在详情里：点箭头展开、收起，不发消息、不扳开关；箭头不在开关的 label 里；
// 英文页上这一组一个汉字都不剩。
import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

import { runDesktop, leftoverChinese } from "./desktop-dom.mjs";

const ROOM = "https://www.tiktok.com/@luna_demo/live";
const TEXT = { zh: { on: "停止时提醒：已开启", off: "停止时提醒：已关闭" }, en: { on: "Notify when stopped: On", off: "Notify when stopped: Off" } };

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

  test(lang + "：没有小标题，开关常显；说明收在详情里，点箭头才展开，箭头不在开关的 label 里", () => {
    const html = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
    assert.doesNotMatch(html, /flash-remind-head/, "只有一个开关，不要小标题");
    assert.doesNotMatch(html.match(/<div id="flash-remind-body"[^>]*>/)[0], /hidden/, "内容静态就不带 hidden：一进来就露着");
    const row = html.match(/<div class="watch-toggle-row flash-remind-row">([\s\S]*?)<\/div>/)[1];
    assert.match(row, /<label for="flash-remind-toggle" data-en="Notify when stopped">停止时提醒<\/label>/);
    for (const label of row.match(/<label[\s\S]*?<\/label>/g)) assert.doesNotMatch(label, /<button/, "点箭头不能扳了开关");
    const page = start(lang, true);
    const more = page.el("flash-remind-more"), body = page.el("flash-remind-detail");
    assert.ok(body.classList.contains("hidden") && more.getAttribute("aria-expanded") === "false", "一进来收着");
    more.click();
    assert.ok(!body.classList.contains("hidden") && more.getAttribute("aria-expanded") === "true");
    more.click();
    assert.ok(body.classList.contains("hidden"));
    assert.equal(page.el("flash-remind-toggle").checked, true);
    assert.equal(asks(page).length, 0);
  });
}
