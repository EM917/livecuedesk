// 设置里翻译引擎那一行的小标签：选了本地引擎、模型还没下好时写「等模型 / Waiting for model」，不写「已回退」
// （合并后 2b 第 1 条）。后端公布引擎信息时多带一个 pending_engine（在等哪个引擎的模型）；页面见到它写「等模型 · …」，
// 卡片照旧绿灯「开启 / On」、不变黄；没有它、有回退说明时照旧「已回退 / Fallback」黄；两样都没有就没有前缀。
// 中文页、英文页各走一遍整页接线（#engine-active 的 title 是摘要全句、#engine-tile-state / #engine-tile-lamp / #engine-head 是卡片）。
import { test } from "node:test";
import assert from "node:assert/strict";

import { runDesktop, leftoverChinese } from "./desktop-dom.mjs";

const ROOM = "https://www.tiktok.com/@luna_demo/live";
const TEXT = {
  zh: { wait: "等模型 · Google 免费接口", fell: "已回退 · Google 免费接口", plain: "Google 免费接口", on: "开启", fb: "已回退",
        note: "本机 Ollama 里还没有 Hy-MT2 7B。下好之前继续用「Google 免费接口」；下好后自动换上。" },
  en: { wait: "Waiting for model · Google (free)", fell: "Fallback · Google (free)", plain: "Google (free)", on: "On", fb: "Fallback",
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

  test(lang + "：等模型：摘要写「等模型 ·」，卡片照旧绿灯「开启」、不变黄", () => {
    const page = start(lang, { engine: "hymt2-7b", note: T.note, pending_engine: "hymt2-7b" });
    assert.equal(page.el("engine-active").title, T.wait);
    assert.equal(page.el("engine-active").textContent, T.plain, "引擎名那一行不带前缀");
    assert.deepEqual(card(page), [T.on, true, false, false, false]);
    assert.doesNotMatch(page.el("engine-active").title, lang === "zh" ? /已回退/ : /Fallback/);
    if (lang === "en") assert.deepEqual(leftoverChinese(page).filter((s) => /engine/.test(s)), []);
  });

  test(lang + "：回退（没有 pending_engine）：摘要照旧写「已回退 ·」，卡片黄灯「已回退」", () => {
    const page = start(lang, { engine: "auto", note: "x fell back", pending_engine: null });
    assert.equal(page.el("engine-active").title, T.fell);
    assert.deepEqual(card(page), [T.fb, false, true, true, true]);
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
  });
}
