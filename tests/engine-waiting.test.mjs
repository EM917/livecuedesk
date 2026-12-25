// 字幕卡片里翻译引擎那一行的小标签：选了本地引擎、模型还没下好时在引擎名后面写「 · 本地模型未下载 / Local model not downloaded」，不写「备用引擎」
// （合并后 2b 第 1 条）。后端公布引擎信息时多带一个 pending_engine（在等哪个引擎的模型）；页面见到它写「… · 本地模型未下载」，
// 卡片照旧绿灯「已开启 / On」、不变黄；没有它、有回退说明时照旧「备用引擎 / Fallback」黄；两样都没有就没有前缀。
// 中文页、英文页各走一遍整页接线（#engine-active 的 title 是摘要全句、#engine-tile-state / #engine-tile-lamp / #engine-head 是卡片）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { runDesktop, leftoverChinese } from "./desktop-dom.mjs";

const ROOM = "https://www.tiktok.com/@luna_demo/live";
const TEXT = {
  zh: { wait: "Google 免费接口 · 本地模型未下载", fell: "备用引擎 · Google 免费接口", plain: "Google 免费接口", on: "已开启", fb: "备用引擎",
        note: "Hy-MT2 7B 未下载，字幕仍发送至 Google\n当前使用「Google 免费接口」。下载完成后自动切换。" },
  en: { wait: "Google (free) · Local model not downloaded", fell: "Fallback · Google (free)", plain: "Google (free)", on: "On", fb: "Fallback",
        note: "Hy-MT2 7B not downloaded. Captions still sent to Google.\nGoogle (free) is in use. The app switches when the download finishes." },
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

  test(lang + "：本地模型未下载：摘要写「 · 本地模型未下载」，卡片照旧绿灯「已开启」、不变黄", () => {
    const page = start(lang, { engine: "hymt2-7b", note: T.note, pending_engine: "hymt2-7b" });
    assert.equal(page.el("engine-active").title, T.wait);
    assert.equal(page.el("engine-active").textContent, T.wait, "卡片第三行写整句（设计 12-18 第 2 条）");
    assert.deepEqual(card(page), [T.on, true, false, false, false]);
    const note = page.el("engine-note");
    const [main, detail] = T.note.split("\n");
    assert.equal(note.textContent, main, "展开区那一行只写主行（字幕还发给谁）");
    assert.ok(page.el("engine-note-lamp").cls.includes("hidden"), "「本地模型未下载」的说明不带圆点（不是黄的）");
    assert.equal(page.el("engine-note-sr").textContent, "");
    assert.equal(note.descendants().filter((d) => String(d.tagName).toLowerCase() === "svg").length, 0, "不带三角图标");
    const more = page.el("engine-more"), body = page.el("engine-detail");
    assert.ok(!more.cls.includes("hidden") && body.cls.includes("hidden"), "其余的收在详情里");
    assert.equal(body.textContent, detail);
    more.click();
    assert.ok(!body.cls.includes("hidden"), "点开看得到");
    page.push({ type: "engine", engine: "hymt2-7b", keys: {}, active: "google", active_label: T.plain, note: T.note, pending_engine: "hymt2-7b" });
    assert.ok(!body.cls.includes("hidden"), "同一条提示重放：还开着");
    assert.doesNotMatch(page.el("engine-active").title, lang === "zh" ? /备用引擎/ : /Fallback/);
    if (lang === "en") assert.deepEqual(leftoverChinese(page).filter((s) => /engine/.test(s)), []);
  });

  test(lang + "：回退（没有 pending_engine）：摘要写「备用引擎 ·」，卡片黄灯「备用引擎」", () => {
    const page = start(lang, { engine: "auto", note: "x fell back", pending_engine: null });
    assert.equal(page.el("engine-active").title, T.fell);
    assert.deepEqual(card(page), [T.fb, false, true, true, true]);
    assert.equal(page.el("engine-active").textContent, T.plain, "备用引擎：卡片第三行不带前缀");
  });

  test(lang + "：两样都没有：没有前缀，卡片绿灯「已开启」；本地模型未下载、之后下好（pending_engine 回到空）前缀跟着没了", () => {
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
  test(lang + "：回退（缺密钥等）：展开区那句说明前面是黄点，读屏念得出是提醒", () => {
    const page = start(lang, { engine: "auto", note: "x fell back", pending_engine: null });
    const note = page.el("engine-note");
    const lamp = page.el("engine-note-lamp");
    assert.ok(lamp.cls.includes("warn") && !lamp.cls.includes("hidden"), "回退的说明带黄点");
    assert.equal(page.el("engine-note-sr").textContent, lang === "zh" ? "（提醒）" : " (warning)");
    assert.equal(note.textContent, "x fell back");
    assert.equal(note.descendants().filter((d) => String(d.tagName).toLowerCase() === "svg").length, 0, "圆点代替了三角图标");
    // 换看别的引擎：回到那一档的说明，黄点跟着收起
    page.el("engine-select").value = "google";
    page.el("engine-select").fire("change");
    assert.ok(lamp.cls.includes("hidden"));
    assert.equal(page.el("engine-note-sr").textContent, "");
  });

  test(lang + "：回退的说明有好几行：主行只写第一行，其余一行一段放进详情，不并成一段", () => {
    const page = start(lang, { engine: "auto", note: "main line\n1. one\n2. two\n3. three", pending_engine: null });
    assert.equal(page.el("engine-note").textContent, "main line");
    const body = page.el("engine-detail");
    assert.ok(body.cls.includes("hidden"), "默认收着");
    assert.deepEqual(body.childNodes.map((p) => p.textContent), ["1. one", "2. two", "3. three"]);
  });

  test(lang + "：本地模型未下载、期间完全没有翻译：说明前面是黄点，卡片照旧绿灯", () => {
    const page = start(lang, { engine: "hymt2-7b", active: null, note: "x not downloaded", pending_engine: "hymt2-7b" });
    assert.ok(page.el("engine-note-lamp").cls.includes("warn"));
    assert.equal(page.el("engine-tile-state").textContent, TEXT[lang].on);
  });

  test(lang + "：DeepL 的用量：卡片只写百分比，免费额度和约剩几小时在详情第一行；没有用量就没有这一行", () => {
    const label = { active: "deepl", active_label: "DeepL", engine: "deepl" };
    const page = start(lang, { ...label, usage: { used: 115000, limit: 500000 } });
    const first = () => page.el("engine-detail").childNodes[0].textContent;
    assert.equal(page.el("engine-active").textContent, lang === "zh" ? "DeepL · 额度已用 23%" : "DeepL · 23% of quota used");
    assert.equal(first(), lang === "zh" ? "免费额度已用 23%，按近期用量约剩 11 小时。"
      : "23% of the free quota is used. About 11 hr left at the recent pace.");
    page.push({ type: "engine", keys: {}, ...label, usage: null });
    assert.equal(first(), lang === "zh" ? "额度和计费由 DeepL 账户方案决定。" : "Your DeepL plan sets the quota and billing.");
  });
}

// 选引擎时看得到的中文逐字钉住（数据发给谁、怎么计费、报警会不会延后）；英文那一份在 app.en.test.mjs
test("zh：八个引擎的下拉选项、主行、详情、密钥框和工作区框的占位字、卡片上「译成 {语言}」", () => {
  const page = start("zh", { engine: "deepl", active: "deepl", active_label: "DeepL", keys: { DEEPL_API_KEY: "…abcd" } });
  const select = page.el("engine-select"), key = page.el("engine-key");
  const KEEP = "密钥框留空时，继续使用已保存的密钥。";
  const WANT = [
    // 值, 下拉里的字, 主行, 详情, 密钥框占位字（没有密钥框的是 null）
    ["auto", "自动", "本地模型不可用时，字幕将发送至 Google",
     ["优先使用本地模型翻译。", "本地模型未安装、未运行或未下载完成时，改用 Google 免费接口。"], null],
    ["hymt2", "本地 Hy-MT2 1.8B", "在本机翻译", [], null],
    ["hymt2-7b", "本地 Hy-MT2 7B", "在本机翻译，报警可能延后",
     ["术语翻译更准确。", "与语音识别共用内存，内存占用高于 1.8B。"], null],
    ["deepl", "DeepL", "字幕将发送至 DeepL", ["额度和计费由 DeepL 账户方案决定。", KEEP], "已保存 …abcd"],
    ["claude", "Claude", "字幕和弹幕将发送至 Anthropic，按用量计费",
     ["重译请求同样发送至 Anthropic 并计费。", KEEP,
      "密钥未绑定工作区时，需填写工作区 ID。可在 Claude Console 的 Workspaces 页面查看，以 wrkspc_ 开头。"], "API 密钥"],
    ["openai", "OpenAI 兼容接口", "字幕将发送至接口提供方，按用量计费", [KEEP], "API 密钥"],
    ["google", "Google 免费接口", "字幕将发送至 Google", ["Google 按 IP 限制请求次数。达到上限时，字幕显示原文。"], null],
    ["none", "不翻译", "仅显示原文", [], null],
  ];
  const html = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
  const options = [.../<select id="engine-select"[^>]*>([\s\S]*?)<\/select>/.exec(html)[1]
    .matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map((o) => [o[1], o[2]]);
  assert.deepEqual(options, WANT.map((w) => [w[0], w[1]]));
  for (const [engine, , main, detail, placeholder] of WANT) {
    select.value = engine;
    select.fire("change");
    assert.equal(page.el("engine-note").textContent, main, engine);
    assert.deepEqual(page.el("engine-detail").childNodes.map((p) => p.textContent), detail, engine);
    assert.equal(page.el("engine-more").cls.includes("hidden"), !detail.length, engine + "：没有详情就没有箭头");
    assert.equal(key.cls.includes("hidden"), placeholder === null, engine + "：要密钥的才有密钥框");
    if (placeholder !== null) assert.equal(key.placeholder, placeholder, engine);
  }
  assert.equal(page.el("engine-workspace").placeholder, "工作区 ID（选填）");
  page.push({ type: "config", target_lang: "id" });         // 假 DOM 的下拉没有静态选项：用会补一项的语言
  assert.equal(page.el("captions-tile-lang").textContent, "译成 Bahasa Indonesia");
});


// ---- 违禁词报警卡片：一条能用的词都没有时红灯，不管开关 -----------------------------------------------------------
for (const [lang, none, sub, some, on, off] of [
  ["zh", "无可用词条", "不会报警", "53 个词条", "已开启", "已关闭"],
  ["en", "No usable terms", "No alerts will show", "53 terms", "On", "Off"]]) {
  test(lang + "：违禁词报警卡片：没有可用词条是红灯，条数来了回到开关的样子", () => {
    const page = start(lang);
    const card = () => [page.el("watch-tile-lamp").className, page.el("watch-mode").textContent, page.el("watch-state").textContent];
    page.push({ type: "alert_mode", on: true });
    assert.equal(page.el("watch-tile-lamp").className, "lamp on", "条数还没报上来：灯照开关");
    assert.ok(!card().concat(page.el("watch-list-value").textContent).some((s) => s.includes(sub)), "也不说不会报警");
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
