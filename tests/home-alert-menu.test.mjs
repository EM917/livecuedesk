// 小修：首页「上一场没清的报警」整列面板里点「⋯」，面板不能被自己的菜单收掉（web/app.js closeOtherPopovers 跳过包着菜单的那个浮层）。
// 照 tests/home-controls.test.mjs 的写法，页面是 node:vm 里真跑的 web/app.js。
import { test } from "node:test";
import assert from "node:assert/strict";
import { homePage, T, assertShown, hiddenNow } from "./home-helpers.mjs";

const alertMsg = (id, tier) => ({ type: "alert", alert_id: id, term: "cura", tier, ts: T, matched: "cura", session: "s1", context: "esto cura" });
const has = (page, id, cls) => page.el(id).classList.contains(cls);
const homeWithAlert = (lang) => {
  const page = homePage(lang, { alerts_enabled: true }, { live: true });
  page.push(alertMsg("a1", "exact"));
  page.push({ type: "status", state: "idle", detail: "" });
  // 假页面不建树，静态元素的 parentNode 是空的；把 index.html 里的嵌套（alert-menu < alert-panel < dock）补上，contains 才有得算
  const menu = page.el("alert-menu"), panel = page.el("alert-panel"), dock = page.el("dock");
  if (!menu.parentNode) menu.parentNode = panel;
  if (!panel.parentNode) panel.parentNode = dock;
  return page;
};

for (const lang of ["zh", "en"]) {
  test("首页开着报警整列面板，点「⋯」：面板还开着、菜单出来，点「清空报警」真清空（" + lang + "）", () => {
    const page = homeWithAlert(lang);
    page.el("alert-btn").click();
    assert.ok(has(page, "dock", "sheet-alerts"), "整列面板开了");
    page.el("alert-menu-btn").click();
    assert.ok(has(page, "dock", "sheet-alerts"), "点「⋯」后整列面板还开着");
    assertShown(page, "alert-menu");
    assertShown(page, "clear-alerts");
    page.el("clear-alerts").click();
    assert.equal(page.el("alert-list").children.length, 0, "清空了");
    assert.ok(hiddenNow(page, "alert-btn"), "小格消失");
    assert.ok(!has(page, "dock", "sheet-alerts"), "清空后整列面板自动关");
    assert.equal(page.sent.filter((m) => m.type !== "hello").length, 0, "本地的事，不发消息");
  });

  test("点「⋯」时别的弹出面板（字号浮层）照旧被关（" + lang + "）", () => {
    const page = homeWithAlert(lang);
    page.el("alert-btn").click();
    const font = page.el("font-ctl");
    font.classList.add("open");                     // 直接把它标成开着：真开它会把整列面板关掉（它们本来就互斥）
    page.el("alert-menu-btn").click();
    assert.ok(!font.classList.contains("open"), "字号浮层被关了");
    assert.ok(has(page, "dock", "sheet-alerts"), "整列面板没被关");
    assertShown(page, "alert-menu");
  });
}
