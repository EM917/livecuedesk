// 自检「语音识别」一行的「下载」（2026-10-29）：待机时提前下载识别模型，不用等第一次开播。
//
// 后端只在模型没下全时给这一行带 action: "download_asr_model"（app/selfcheck.py check_asr），连同
// size_mb（多大，写在那一行的状态里）和 busy（正在下载）。页面（web/app.js renderSelfcheck）：
//   1. 带 action 才画按钮，只写「下载」，知不知道多大都一样；
//   2. 点了发 {type: "download_asr_model"}，这一行马上改成「下载中 · 3.1 GB」、按钮撤掉，键盘焦点挪给行尾的箭头；
//      和本地服务断开时什么都没发出去，按钮照旧；
//   3. 连接中、直播中、断开时置灰，回到待机再亮；后端说 busy 时这一行没有按钮；
//   4. 下完后端重发这一行（没有 action），按钮跟着没了。
// 页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs），中文、英文两种界面各跑一遍。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop } from "./desktop-page.mjs";

const CJK = /[　-〿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;
const TEXT = {
  zh: { btn: "下载", busy: "下载中 · 3.1 GB", plain: "下载中" },
  en: { btn: "Download", busy: "Downloading… 3.1 GB", plain: "Downloading…" },
};

function asrRow(extra) {
  return Object.assign({ name: "Speech Recognition", level: "warn",
                         detail: "mlx + large-v3 (model not downloaded yet, about 3.1 GB)", fix: "",
                         state: "Not downloaded · 3.1 GB", more: "Captions start late." }, extra);
}
const ACTION = { action: "download_asr_model", size_mb: 3100, busy: false };

function idlePage(lang, checks) {
  const page = loadDesktop({ lang });
  page.push({ type: "hello", config: {
    status: { state: "idle", detail: "" }, room_url: null, alerts_enabled: false,
    brand_options: [], brands: {}, active_brand: null, recent_rooms: [],
    selfcheck: { checks, summary: { total: checks.length, fail: 0, warn: 1, ok: checks.length - 1 } },
  } });
  return page;
}
const buttons = (page) => page.el("sc-list").querySelectorAll(".sc-action");
const rowState = (page) => page.el("sc-list").querySelector(".ln-value").textContent;
const status = (page, state) => page.push({ type: "status", state, detail: "" });

for (const lang of ["zh", "en"]) {
  const X = TEXT[lang];
  const name = (s) => s + "（" + lang + "）";

  test(name("只有带 action 的那一行画「下载」，按钮上不写多大"), () => {
    const page = idlePage(lang, [asrRow(ACTION), { name: "Storage", level: "ok", detail: "80 GB", fix: "" }]);
    const [btn, ...rest] = buttons(page);
    assert.equal(rest.length, 0);
    assert.equal(btn.textContent, X.btn);
    assert.equal(btn.disabled, false);
    if (lang === "en") assert.doesNotMatch(btn.textContent, CJK);

    page.push({ type: "selfcheck", checks: [asrRow(Object.assign({}, ACTION, { size_mb: 484 }))],
                summary: { total: 1, fail: 0, warn: 1, ok: 0 } });
    assert.equal(buttons(page)[0].textContent, X.btn);
    page.push({ type: "selfcheck", checks: [asrRow(Object.assign({}, ACTION, { size_mb: null }))],
                summary: { total: 1, fail: 0, warn: 1, ok: 0 } });
    assert.equal(buttons(page)[0].textContent, X.btn);
  });

  test(name("点了发 download_asr_model，这一行马上改成「下载中 · 3.1 GB」，按钮撤掉，焦点在行尾的箭头上"), () => {
    const page = idlePage(lang, [asrRow(ACTION)]);
    assert.equal(rowState(page), "Not downloaded · 3.1 GB");
    buttons(page)[0].focus();
    buttons(page)[0].click();
    assert.deepEqual(page.sent.filter((m) => m.type === "download_asr_model"), [{ type: "download_asr_model" }]);
    assert.equal(buttons(page).length, 0, "点不了第二次");
    assert.equal(rowState(page), X.busy);
    assert.equal(page.active(), page.el("sc-list").querySelector(".sc-more"));

    const other = idlePage(lang, [asrRow(Object.assign({}, ACTION, { size_mb: null }))]);
    const before = other.active();
    buttons(other)[0].click();
    assert.equal(rowState(other), X.plain, "不知道多大就不写");
    assert.equal(other.active(), before, "焦点不在按钮上：不抢");
  });

  test(name("和本地服务断开时点了什么都没发出去，按钮照旧"), () => {
    const page = idlePage(lang, [asrRow(ACTION)]);
    page.disconnect();
    buttons(page)[0].click();
    assert.equal(page.sent.filter((m) => m.type === "download_asr_model").length, 0);
    assert.equal(buttons(page)[0].textContent, X.btn);
  });

  test(name("连接中、直播中、断开时置灰，回到待机再亮"), () => {
    const page = idlePage(lang, [asrRow(ACTION)]);
    for (const state of ["connecting", "live", "offline"]) {
      status(page, state);
      assert.equal(buttons(page)[0].disabled, true, state);
      buttons(page)[0].click();
    }
    assert.equal(page.sent.filter((m) => m.type === "download_asr_model").length, 0);
    for (const state of ["idle", "ended", "error"]) {
      status(page, state);
      assert.equal(buttons(page)[0].disabled, false, state);
    }
  });

  test(name("后端说正在下载：没有按钮，回到待机也没有，箭头还在；下完这一行没有 action，也没有按钮"), () => {
    const page = idlePage(lang, [asrRow(Object.assign({}, ACTION, { busy: true }))]);
    assert.equal(buttons(page).length, 0);
    assert.ok(page.el("sc-list").querySelector(".sc-more"));
    status(page, "idle");
    assert.equal(buttons(page).length, 0);

    page.push({ type: "selfcheck", checks: [{ name: "Speech Recognition", level: "ok",
                                              detail: "mlx + large-v3 (model downloaded)", fix: "" }],
                summary: { total: 1, fail: 0, warn: 0, ok: 1 } });
    assert.equal(buttons(page).length, 0);
  });

  test(name("下载失败后那一行重发（不再 busy）：按钮回来，可以再点"), () => {
    const page = idlePage(lang, [asrRow(ACTION)]);
    buttons(page)[0].click();
    page.push({ type: "selfcheck", checks: [asrRow(ACTION)], summary: { total: 1, fail: 0, warn: 1, ok: 0 } });
    const btn = buttons(page)[0];
    assert.equal(btn.textContent, X.btn);
    assert.equal(btn.disabled, false);
  });
}
