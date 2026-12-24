// 「数字可能不对」角标：web/live-ui.js captionNumbersChip 的字，以及 app.js 把它画在历史卡片的 .meta 行和
// 底部大字幕的 #live-meta 行里。中文、英文两种界面各跑一遍。
//
// 服务端每次发译文都带 numbers_off（tests/test_caption_numbers.py 钉着）。这里钉的是：译文照常显示、一个字不改；
// 角标跟着屏幕上的那一版译文走，重译对得上就收起；只带重译进度的消息不动它；换句、场次分隔会清掉大字幕上的那个；
// 浮窗不显示。
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadDesktop, hello, caption } from "./desktop-page.mjs";

const read = (name) => readFileSync(new URL("../web/" + name, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const TEXT = {
  zh: { chip: "数字可能不对，看原文", title: "原文和译文里的数字看起来对不上。译文照原样显示，没有删改。" },
  en: { chip: "Numbers may be off · check the original",
        title: "The numbers in the original and the translation don’t seem to match. The translation is shown as is, with nothing removed." },
};

function pure(lang, msgs) {
  const script = "globalThis.UI_LANG = " + JSON.stringify(lang) + ";" +
    "const U = require(" + JSON.stringify(fileURLToPath(new URL("../web/live-ui.js", import.meta.url))) + ");" +
    "process.stdout.write(JSON.stringify(" + JSON.stringify(msgs) + ".map((m) => U.captionNumbersChip(m))));";
  return JSON.parse(execFileSync(process.execPath, ["-e", script], { encoding: "utf8" }));
}

const shown = (page, id) => !page.el(id).classList.contains("hidden");
const cards = (page) => page.el("history").querySelectorAll(".cap");
const chipOf = (card) => card.querySelector(".num-chip");
const cardShows = (card) => !chipOf(card).classList.contains("hidden");
const update = (id, translated, extra = {}) =>
  Object.assign({ type: "caption_update", id, translated, translate_state: "ok", quality: 1, numbers_off: false }, extra);

for (const lang of ["zh", "en"]) {
  const X = TEXT[lang];
  const name = (s) => s + "（" + lang + "）";

  test(name("纯函数：有译文、numbers_off 是 true 才有角标"), () => {
    const out = pure(lang, [null, {}, { translated: "三箱" }, { translated: "三箱", numbers_off: false },
                            { translated: null, numbers_off: true }, { translated: "三箱", numbers_off: "yes" },
                            { translated: "三箱", numbers_off: true }]);
    for (const empty of out.slice(0, 6)) assert.deepEqual(empty, { text: "", title: "" });
    assert.deepEqual(out[6], { text: X.chip, title: X.title });
  });

  test(name("卡片：译文照常显示，角标只挂在对不上的那一句；重译对得上就收起"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push(caption(1, "Quedan 3 cajas"));
    page.push(caption(2, "Quedan 2 cajas"));
    assert.deepEqual(cards(page).map(cardShows), [false, false], "译文没到，没有角标");
    page.push(update(1, "还剩3箱"));
    page.push(update(2, "还剩3箱", { numbers_off: true }));
    assert.deepEqual(cards(page).map(cardShows), [false, true]);
    const card = cards(page)[1];
    assert.equal(card.querySelector(".trans").textContent, "还剩3箱");
    assert.equal(card.querySelector(".orig").textContent, "Quedan 2 cajas");
    assert.equal(chipOf(card).textContent, X.chip);
    assert.equal(chipOf(card).title, X.title);

    // 点了重译、重译没成：屏幕上还是原来那一版，角标留着
    page.push({ type: "caption_update", id: 2, strong_state: "pending" });
    page.push({ type: "caption_update", id: 2, strong_state: "failed" });
    assert.equal(cardShows(card), true);
    // 等级低的译文不上屏，角标也不跟着它走
    page.push(update(2, "还剩两箱", { quality: 2, strong: true, strong_state: "ok" }));
    assert.equal(cardShows(card), false);
    assert.equal(chipOf(card).textContent, "");
    assert.equal(chipOf(card).title || "", "");
    page.push(update(2, "还剩3箱", { numbers_off: true }));
    assert.equal(card.querySelector(".trans").textContent, "还剩两箱");
    assert.equal(cardShows(card), false);
  });

  test(name("大字幕：跟着这一句；下一句对得上就收起；场次分隔一起清掉"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push(caption(1, "Quedan 2 cajas"));
    page.push(update(1, "还剩3箱", { numbers_off: true }));
    assert.equal(page.el("live-translated").textContent, "还剩3箱");
    assert.equal(shown(page, "live-num"), true);
    assert.equal(shown(page, "live-meta"), true);
    assert.equal(page.el("live-num").textContent, X.chip);
    assert.equal(page.el("live-num").title, X.title);

    page.push({ type: "caption_update", id: 1, strong_state: "pending" });
    assert.equal(shown(page, "live-num"), true, "重译进度不动角标");
    page.push(update(1, "还剩两箱", { quality: 2, strong: true, strong_state: "ok" }));
    assert.equal(shown(page, "live-num"), false);
    assert.equal(shown(page, "live-meta"), false);

    page.push(caption(2, "Cuesta 10 dólares"));
    page.push(update(2, "12美元", { numbers_off: true }));
    assert.equal(shown(page, "live-num"), true);
    page.push(caption(3, "hola"));
    assert.equal(page.el("live-translated").textContent, "12美元", "新的一句还在翻译，大字幕停在上一句");
    assert.equal(shown(page, "live-num"), true, "上一句还在大字幕上，它的角标也在");
    page.push(update(3, "你好"));
    assert.equal(shown(page, "live-num"), false);

    page.push(caption(4, "Cuesta 10 dólares"));
    page.push(update(4, "12美元", { numbers_off: true }));
    page.push({ type: "session_break", ts: 1 });
    assert.equal(shown(page, "live-num"), false);
    assert.equal(page.el("live-num").textContent, "");
  });

  test(name("回放：重连后回放出来的那条，角标跟着回来"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push(caption(5, "Quedan 2 cajas", { translated: "还剩3箱", translate_state: "ok", quality: 1,
                                             numbers_off: true, replay: true, restore: true }));
    assert.equal(cardShows(cards(page)[0]), true);
    assert.equal(shown(page, "live-num"), true);
  });
}

test("样子和「语音识别不确定」一样：琥珀色的圆灯加字；大字幕那一行里有它的位置", () => {
  const css = read("style.css");
  assert.match(css, /\.cap \.asr-chip, \.cap \.num-chip \{[^}]*color: var\(--attention\)/);
  assert.match(css, /\.live-state\.live-asr, \.live-state\.live-num \{[^}]*color: var\(--attention\)/);
  assert.match(css, /\.cap \.num-chip::before[^{]*\{[^}]*background: currentColor/);
  const row = read("index.html").match(/<div id="live-meta"[\s\S]*?<\/div>/)[0];
  assert.match(row, /<span id="live-num" class="live-state live-num hidden"><\/span>/);
});

test("浮窗不显示：带不带 numbers_off，归并出来的状态和要画的字都一样", () => {
  const F = createRequire(import.meta.url)("../web/float.js");
  const base = caption(7, "Quedan 2 cajas");
  const after = (off) => F.floatReduce(F.floatReduce(F.floatInitialState(), base, 5000),
                                       update(7, "还剩3箱", { numbers_off: off }), 6000);
  assert.deepEqual(after(true), after(false));
  assert.deepEqual(F.floatCaptionView(after(true)), F.floatCaptionView(after(false)));
});
