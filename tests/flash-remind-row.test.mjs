// 设置里「闪购提醒」那一行的整页接线（web/index.html #flash-remind-card、web/app.js setFlashRemind）。
// 中文页、英文页各走一遍：1. 开关和摘要跟着 hello、config 广播走，不带这个键的广播不动它；
// 2. 扳开关发 set_flash_remind，断线时扳回去；3. 默认收着，点行头才展开；英文页上这一行一个汉字都不剩。
import { test } from "node:test";
import assert from "node:assert/strict";

import { runDesktop, leftoverChinese } from "./desktop-dom.mjs";

const ROOM = "https://www.tiktok.com/@luna_demo/live";
const TEXT = { zh: { on: "开启", off: "关闭" }, en: { on: "On", off: "Off" } };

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

  test(lang + "：默认收着，点行头才展开", () => {
    const page = start(lang, true);
    assert.equal(page.el("flash-remind-body").classList.contains("hidden"), true);
    assert.equal(page.el("flash-remind-head").getAttribute("aria-expanded"), "false");
    page.el("flash-remind-head").click();
    assert.equal(page.el("flash-remind-body").classList.contains("hidden"), false);
    assert.equal(page.el("flash-remind-head").getAttribute("aria-expanded"), "true");
  });
}
