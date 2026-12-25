// 字幕卡片里翻译引擎那一行的小标签：选了本地引擎、模型还没下好时在引擎名后面写「 · 本地模型未下载 / Local model not downloaded」，不写「已回退」
// （合并后 2b 第 1 条）。后端公布引擎信息时多带一个 pending_engine（在等哪个引擎的模型）；页面见到它写「… · 本地模型未下载」，
// 卡片照旧绿灯「开启 / On」、不变黄；没有它、有回退说明时照旧「已回退 / Fallback」黄；两样都没有就没有前缀。
// 中文页、英文页各走一遍整页接线（#engine-active 的 title 是摘要全句、#engine-tile-state / #engine-tile-lamp / #engine-head 是卡片）。
import { test } from "node:test";
import assert from "node:assert/strict";

import { runDesktop, leftoverChinese } from "./desktop-dom.mjs";

const ROOM = "https://www.tiktok.com/@luna_demo/live";
const TEXT = {
  zh: { wait: "Google 免费接口 · 本地模型未下载", fell: "已回退 · Google 免费接口", plain: "Google 免费接口", on: "开启", fb: "已回退",
        note: "本机 Ollama 里还没有 Hy-MT2 7B。下好之前继续用「Google 免费接口」；下好后自动换上。" },
  en: { wait: "Google (free) · Local model not downloaded", fell: "Fallback · Google (free)", plain: "Google (free)", on: "On", fb: "Fallback",
        note: "Ollama on this computer doesn’t have Hy-MT2 7B yet. The app keeps using Google (free) for now." },
};

function start(lang, engine) {
  const page = runDesktop(lang);
  const label = lang === "zh" ? "Google 免费接口" : "Google (free)";
  page.push({ type: "hello", config: { status: { state: "idle", detail: "" }, room_url: ROOM, version: "1.2.3",
    engine: Object.assign({ engine: "google", keys: {}, active: "google", active_label: label, note: null,
                            pending_engine: null }, engine || {}) } });
  return page;
}

for (const lang of ["zh", "en"]) {
  const T = TEXT[lang];
  const card = (page) => [page.el("engine-tile-state").textContent,
                          page.el("engine-tile-lamp").cls.includes("on"),
                          page.el("engine-tile-lamp").cls.includes("warn"),
                          page.el("engine-head").cls.includes("warn"),
                          page.el("engine-head").cls.includes("has-warn")];

  test(lang + "：等模型：摘要写「 · 本地模型未下载」，卡片照旧绿灯「开启」、不变黄", () => {
    const page = start(lang, { engine: "hymt2-7b", note: T.note, pending_engine: "hymt2-7b" });
    assert.equal(page.el("engine-active").title, T.wait);
    assert.equal(page.el("engine-active").textContent, T.wait, "卡片第三行写整句（设计 12-18 第 2 条）");
    assert.deepEqual(card(page), [T.on, true, false, false, false]);
    const note = page.el("engine-note");
    assert.equal(note.textContent, T.note, "展开区那句说明照写");
    assert.ok(!note.cls.includes("warn"), "等模型的说明不带 warn（不是黄的）");
    assert.equal(note.descendants().filter((d) => String(d.tagName).toLowerCase() === "svg").length, 0, "不带三角图标");
    assert.doesNotMatch(page.el("engine-active").title, lang === "zh" ? /已回退/ : /Fallback/);
    if (lang === "en") assert.deepEqual(leftoverChinese(page).filter((s) => /engine/.test(s)), []);
  });

  test(lang + "：回退（没有 pending_engine）：摘要照旧写「已回退 ·」，卡片黄灯「已回退」", () => {
    const page = start(lang, { engine: "auto", note: "x fell back", pending_engine: null });
    assert.equal(page.el("engine-active").title, T.fell);
    assert.deepEqual(card(page), [T.fb, false, true, true, true]);
    assert.equal(page.el("engine-active").textContent, T.plain, "已回退：卡片第三行不带前缀");
  });

  test(lang + "：两样都没有：没有前缀，卡片绿灯「开启」；等模型之后下好（pending_engine 回到空）前缀跟着没了", () => {
    const page = start(lang, { engine: "hymt2-7b", note: T.note, pending_engine: "hymt2-7b" });
    assert.equal(page.el("engine-active").title, T.wait);
    page.push({ type: "engine", engine: "hymt2-7b", keys: {}, active: "google", active_label: TEXT[lang].plain,
                note: null, pending_engine: null });
    assert.equal(page.el("engine-active").title, T.plain);
    assert.deepEqual(card(page), [T.on, true, false, false, false]);
    const bare = start(lang);
    assert.equal(bare.el("engine-active").title, T.plain);
    assert.deepEqual(card(bare), [T.on, true, false, false, false]);
    assert.equal(bare.el("engine-active").textContent, T.plain, "两样都没有：第三行只写引擎名");
    assert.equal(page.el("engine-active").textContent, T.plain, "下好之后第三行的前缀跟着没了");
  });
}

for (const lang of ["zh", "en"]) {
  test(lang + "：已回退（缺密钥等）：展开区那句说明照旧是黄的警告样式（带 warn）", () => {
    const page = start(lang, { engine: "auto", note: "x fell back", pending_engine: null });
    const note = page.el("engine-note");
    assert.ok(note.cls.includes("warn"), "已回退的说明带 warn");
    assert.match(note.textContent, /x fell back/);
    assert.equal(note.descendants().filter((d) => String(d.tagName).toLowerCase() === "svg").length, 1, "已回退的说明带三角图标");
  });
}

// ---- 违禁词报警卡片：一条能用的词都没有时红灯，不管开关 -----------------------------------------------------------
for (const [lang, none, sub, some, on, off] of [
  ["zh", "无可用词条", "不会报警", "53 个词条", "开启", "关闭"],
  ["en", "No usable terms", "No alerts will show", "53 terms", "On", "Off"]]) {
  test(lang + "：违禁词报警卡片：没有可用词条是红灯，条数来了回到开关的样子", () => {
    const page = start(lang);
    const card = () => [page.el("watch-tile-lamp").className, page.el("watch-mode").textContent, page.el("watch-state").textContent];
    page.push({ type: "watchlist", count: 0 });
    assert.deepEqual(card(), ["lamp fail", none, sub]);
    page.push({ type: "alert_mode", on: true });
    assert.deepEqual(card(), ["lamp fail", none, sub], "开着也一样：不会报警");
    page.push({ type: "watchlist", count: 53 });
    assert.deepEqual(card(), ["lamp on", on, some]);
    page.push({ type: "alert_mode", on: false });
    assert.deepEqual(card(), ["lamp", off, some]);
  });
}
