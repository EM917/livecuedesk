// 顶部横幅、闪购提示、页脚、字幕记录、报警小格上几处显示和读屏的小地方。页面是 node:vm 里真跑的 web/app.js
// （tests/desktop-page.mjs），中文、英文各跑一遍。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop, hello, T } from "./desktop-page.mjs";
import { homePage } from "./home-helpers.mjs";

const hidden = (page, id) => page.el(id).classList.contains("hidden");

for (const lang of ["zh", "en"]) {
  const zh = lang === "zh";
  test("状态横幅收起以后忘掉展开着；只是让给持续提示的不忘（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page);
    const banner = page.el("status-banner");
    const more = () => banner.querySelector(".banner-more");
    const text = zh ? "直播流：已中断\n稍后自动重新连接。" : "Stream: Interrupted\nReconnecting shortly.";
    const say = (detail) => page.push({ type: "status", state: "live", detail });
    say(text);
    more().click();
    page.push({ type: "incident", id: "session:network", level: "error", text });
    assert.ok(hidden(page, "status-banner"));
    say(text);                  // 持续提示已经在，同一句状态又来一遍
    page.push({ type: "incident", id: "session:network", level: "clear" });
    say(text);
    assert.equal(more().getAttribute("aria-expanded"), "true", "让给持续提示的那一回不忘");
    say("");
    say(text);
    assert.equal(more().getAttribute("aria-expanded"), "false", "撤掉过一次，再出来是收着的");

    // 「连续翻译失败」那句：翻译恢复时收起，下一次出来也是收着的
    say("");
    const fail = (id) => page.push({ type: "caption", id, ts: T, original: "x", translate_state: "failed" });
    [1, 2, 3, 4].forEach(fail);
    more().click();
    page.push({ type: "caption", id: 5, ts: T, original: "y", translated: "z", translate_state: "ok" });
    assert.ok(hidden(page, "status-banner"));
    [6, 7, 8, 9].forEach(fail);
    assert.equal(more().getAttribute("aria-expanded"), "false");
  });
}

for (const lang of ["zh", "en"]) {
  test("断开时在输入框按回车：20 秒内黄，超过 20 秒保持红（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { status: { state: "idle", detail: "" } });
    const enter = () => page.el("room-input").listeners.keydown.forEach((cb) => cb({ key: "Enter" }));
    const tone = () => ["attn", "fail"].filter((t) => page.el("status-banner").cls.includes("tone-" + t));
    page.el("room-input").value = "https://www.tiktok.com/@luna_demo/live";
    page.closeSocket();
    enter();
    assert.equal(page.el("status-banner").textContent, lang === "zh" ? "程序未连接，无法开始" : "App not connected. Can’t start.");
    assert.deepEqual(tone(), ["attn"]);
    page.advance(21000);
    enter();
    assert.deepEqual(tone(), ["fail"]);
  });
}

for (const lang of ["zh", "en"]) {
  test("首页点闪购提示里的「查看」：滚到闪购卡片，卡片已经开着也滚（" + lang + "）", () => {
    const page = homePage(lang);
    const calls = [];
    page.el("flash-tile").scrollIntoView = (opts) => calls.push(opts);
    page.push({ type: "incident", id: "flash:gone", level: "warn", text: "x" });
    const view = () => page.el("incident-bar").querySelector(".incident-view").click();
    view();
    assert.deepEqual(calls.map((o) => o.block), ["nearest"]);
    assert.equal(page.el("flash-tile").getAttribute("aria-expanded"), "true");
    const before = page.sent.length;
    view();
    assert.equal(calls.length, 2);
    assert.equal(page.el("flash-tile").getAttribute("aria-expanded"), "true", "不收起");
    assert.equal(page.sent.length, before, "只滚动，不多发指令");
  });
}

for (const lang of ["zh", "en"]) {
  const zh = lang === "zh";
  test("词表迁移部分失败、全部失败：悬停里写原因，主行不变（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page);
    const done = (total, failed) => page.push({ type: "glossary_migration", stage: "done",
                                                result: { total, failed, backup: "glossary.bak" } });
    const why = zh ? "备份：glossary.bak。无法写入 profiles/ 文件夹，未迁移的条目仍在 glossary.txt 中。"
      : "Backup: glossary.bak. Couldn’t write to the profiles/ folder. Entries that weren’t moved are still in glossary.txt.";
    done(0, 2);
    assert.equal(page.el("app-version").title, (zh ? "迁移失败" : "Couldn’t move entries") + "\n" + why);
    done(2, 1);
    assert.equal(page.el("app-version").title, (zh ? "已迁移 2 个，1 个失败" : "2 moved, 1 failed") + "\n" + why);
  });
}

for (const lang of ["zh", "en"]) {
  test("字幕记录那一行连着两次收到同一句：展开着的详情不合上；换一句才合上（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page);
    const say = (text) => page.push({ type: "notice", where: "transcripts", text });
    const more = page.el("transcript-status-more");
    const text = lang === "zh" ? "无法打开文件夹\n路径不存在。" : "Couldn’t open the folder\nThe path doesn’t exist.";
    say(text);
    more.click();
    say(text);
    assert.equal(more.getAttribute("aria-expanded"), "true");
    say(text + "!");
    assert.equal(more.getAttribute("aria-expanded"), "false");
  });
}

for (const lang of ["zh", "en"]) {
  const zh = lang === "zh";
  test("报警那一格的标题：没有可用词条只写这一句；1 个词条英文用单数（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: true });
    const head = () => page.el("alert-state").textContent;
    page.push({ type: "watchlist", count: 0 });
    assert.equal(head(), zh ? "无可用词条" : "No usable terms");
    page.push({ type: "watchlist", count: 1 });
    assert.equal(head(), zh ? "已开启 · 1 个词条" : "On · 1 term");
    page.push({ type: "watchlist", count: 2 });
    assert.equal(head(), zh ? "已开启 · 2 个词条" : "On · 2 terms");
  });
}

for (const lang of ["zh", "en"]) {
  const zh = lang === "zh";
  test("两颗「下载」的读屏名说清下载什么；更新链接换回「更新说明」时去掉（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { status: { state: "idle", detail: "" }, selfcheck: { summary: { total: 1, fail: 0, warn: 1 },
      checks: [{ name: "Speech Recognition", level: "warn", detail: "d", fix: "", action: "download_asr_model",
                 size_mb: 3100, busy: false }] } });
    const asr = page.el("sc-list").querySelector(".sc-action");
    assert.equal(asr.textContent, zh ? "下载" : "Download");
    assert.equal(asr.getAttribute("aria-label"), zh ? "下载：语音识别" : "Download: Speech Recognition");
    const link = page.el("update-link");
    page.push({ type: "update_available", version: "9.9.9", can_auto: false });
    assert.equal(link.textContent, zh ? "下载" : "Download");
    assert.equal(link.getAttribute("aria-label"), zh ? "下载：新版本" : "Download: New version");
    page.push({ type: "update_available", version: "9.9.9", can_auto: true });
    assert.equal(link.getAttribute("aria-label"), null);
  });
}

for (const lang of ["zh", "en"]) {
  test("闪购提示的几颗「查看」读屏名带上各自那一条的主行（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    const lines = lang === "zh" ? ["闪购助手：已停止", "闪购助手：无响应"]
      : ["Flash Sale Helper: Stopped", "Flash Sale Helper: Not responding"];
    hello(page);
    ["flash:self_stopped", "flash:gone"].forEach((id, i) => page.push({ type: "incident", id, level: "warn", text: lines[i], since: i + 1 }));
    const views = page.el("incident-bar").children.map((r) => r.querySelector(".incident-view"));
    assert.deepEqual(views.map((b) => b.textContent), lang === "zh" ? ["查看", "查看"] : ["View", "View"]);
    assert.deepEqual(views.map((b) => b.getAttribute("aria-label")).sort(),
                     lines.map((l) => (lang === "zh" ? "查看 " : "View ") + l).sort());
  });
}

const alertMsg = (id) => ({ type: "alert", alert_id: id, ts: T, severity: "variant", term: "cure", matched: "cure",
                            context: "it will cure you", context_zh: "" });
// 看得见的字 = 除去只给读屏的那一段
const seen = (el) => el.childNodes.filter((n) => !(n.cls && n.cls.includes("sr-only"))).map((n) => n.textContent).join("");
const spoken = (el) => el.querySelectorAll(".sr-only").map((n) => n.textContent).join("");

for (const lang of ["zh", "en"]) {
  const zh = lang === "zh";
  test("报警译不出来、重译没成：悬停里的原因读屏也拿得到，看得见的字不变（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: true });
    page.push(alertMsg("a1"));
    page.push({ type: "alert_update", alert_id: "a1", context_zh: "", skipped: false, reason: zh ? "接口超时" : "API timed out" });
    const line = page.el("alert-list").querySelector(".alert-zh");
    const why = zh ? "接口超时。以原话为准。" : "API timed out. Refer to the original.";
    assert.equal(seen(line), zh ? "翻译失败" : "Translation failed");
    assert.equal(line.title, why);
    assert.equal(spoken(line), (zh ? "：" : ": ") + why);
    page.push({ type: "alert_update", alert_id: "a1", context_zh: "译文" });
    assert.equal(line.textContent, "译文", "译出来以后那一段一起没了");

    page.push({ type: "caption", id: 1, ts: T, original: "hola", translated: "x", translate_state: "ok" });
    const redo = zh ? "重译失败\n在「字幕」中检查翻译引擎。" : "Couldn’t translate again\nCheck the engine in Captions.";
    page.push({ type: "retranslate_note", id: 1, text: redo, tone: "fail" });
    const note = page.el("history").querySelector(".redo-note");
    assert.equal(seen(note), redo.split("\n")[0]);
    assert.equal(spoken(note), (zh ? "：" : ": ") + redo.split("\n")[1]);
  });
}

for (const lang of ["zh", "en"]) {
  test("没有可用词条又没有报警时，报警小格带 no-terms 类；有词条或有报警就去掉（" + lang + "）", () => {
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: true });
    const has = () => page.el("alert-btn").classList.contains("no-terms");
    assert.equal(has(), false);
    page.push({ type: "watchlist", count: 0 });
    assert.equal(has(), true);
    page.push({ type: "watchlist", count: 3 });
    assert.equal(has(), false);
    page.push({ type: "watchlist", count: 0 });
    page.push(alertMsg("a1"));
    assert.equal(has(), false);
  });
}
