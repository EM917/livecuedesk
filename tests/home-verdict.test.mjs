// 首页新结构的「最怕」第 3 条：自检有失败项却看不出来。
//   取景框右上角的自检结论 #selfcheck-verdict（数就是 selfcheck 消息里的 summary）：
//   有失败：结论红（灯 .fail）、字「N 项功能用不了」（同时有提醒写「N 项提醒 · N 项功能用不了」）；
//           「记录与系统 > 启动自检」那一行自己展开，那一行的摘要写失败数、行头带 .has-fail；
//   只有提醒：结论黄、那一行不自己展开；全过：绿「全部通过」；还没结果：空心灯「自检中…」；
//   点结论 = 那一行展开（已展开不收）、焦点给 #sc-head；
//   断线：结论不进断线置灰（照样点得开）；超过 20 秒（body.offline）样式把结论写成「—」配虚线灯（读 web/style.css 那几条）。
// 页面是 node:vm 里真跑的 web/app.js，中文、英文两种界面各跑一遍。
import { test } from "node:test";
import assert from "node:assert/strict";
import { web } from "./desktop-page.mjs";
import { homePage, SELFCHECK, sentOf, chain, assertShown, hiddenNow, expanded } from "./home-helpers.mjs";

const TEXT = {
  zh: { fail: "1 项功能用不了", both: "1 项提醒 · 1 项功能用不了", warn: "1 项提醒", ok: "全部通过", wait: "自检中…", failRow: "1 项功能未生效" },
  en: { fail: "1 feature isn’t working", both: "1 warning · 1 feature isn’t working", warn: "1 warning", ok: "All passed", wait: "Checking…", failRow: "1 feature isn’t working" },
};
const verdict = (page) => ({ text: page.el("selfcheck-verdict-text").textContent, lamp: page.el("selfcheck-verdict-lamp").className,
                             cls: page.el("selfcheck-verdict").className });
const SC_OPEN = (page) => expanded(page, "selfcheck");

for (const lang of ["zh", "en"]) {
  const W = TEXT[lang];
  const name = (s) => s + "（" + lang + "）";

  test(name("只有失败项：结论红、写失败数；启动自检那一行自己展开；摘要写失败数、行头红"), () => {
    const page = homePage(lang, { selfcheck: SELFCHECK(1, 0) });
    assert.ok(chain(page, "selfcheck-verdict").includes("field-frame"), "结论在取景框里");
    assertShown(page, "selfcheck-verdict");
    const v = verdict(page);
    assert.equal(v.text, W.fail);
    assert.match(v.lamp, /\bfail\b/, "灯是红的");
    assert.match(v.cls, /\bfail\b/);
    assert.doesNotMatch(v.cls, /\b(warn|on)\b/);
    assert.ok(SC_OPEN(page), "「记录与系统 > 启动自检」自己展开");
    assertShown(page, "sc-list");
    assertShown(page, "selfcheck");
    assert.ok(chain(page, "sc-head").includes("records"));
    assert.equal(page.el("sc-summary").textContent, W.failRow, "那一行的摘要说有几项失败");
    assert.ok(page.el("sc-head").classList.contains("has-fail"));
    assert.ok(page.el("sc-list").children.some((li) => li.className.includes("fail")), "清单里有那一条失败项");
  });

  test(name("失败和提醒都有：结论写「N 项提醒 · N 项功能用不了」，还是红"), () => {
    const page = homePage(lang, { selfcheck: SELFCHECK(1, 1) });
    assert.equal(verdict(page).text, W.both);
    assert.match(verdict(page).lamp, /\bfail\b/);
    assert.ok(SC_OPEN(page));
  });

  test(name("数大于 1：失败 2 项、提醒 3 项，写真数；英文用复数"), () => {
    const sc = (fail, warn) => ({ summary: { fail, warn, total: fail + warn + 1 },
      checks: SELFCHECK(1, 1).checks.concat([{ name: "Extra", level: "ok", detail: "ok" }]) });
    const N = {
      zh: { both: "3 项提醒 · 2 项功能用不了", fail: "2 项功能用不了", warn: "3 项提醒", failRow: "2 项功能未生效" },
      en: { both: "3 warnings · 2 features aren’t working", fail: "2 features aren’t working", warn: "3 warnings", failRow: "2 features aren’t working" },
    }[lang];
    const both = homePage(lang, { selfcheck: sc(2, 3) });
    assert.equal(verdict(both).text, N.both);
    assert.match(verdict(both).lamp, /\bfail\b/);
    assert.equal(homePage(lang, { selfcheck: sc(2, 0) }).el("selfcheck-verdict-text").textContent, N.fail);
    const warn = homePage(lang, { selfcheck: sc(0, 3) });
    assert.equal(verdict(warn).text, N.warn);
    assert.match(verdict(warn).lamp, /\bwarn\b/);
    assert.equal(both.el("sc-summary").textContent.includes("3") || both.el("sc-summary").textContent.includes("2"), true);
    assert.equal(homePage(lang, { selfcheck: sc(2, 0) }).el("sc-summary").textContent, N.failRow, "那一行的摘要也写 2");
  });

  test(name("只有提醒：结论黄、那一行不自己展开；全部通过：绿；还没结果：空心灯「自检中…」"), () => {
    const warn = homePage(lang, { selfcheck: SELFCHECK(0, 1) });
    assert.equal(verdict(warn).text, W.warn);
    assert.match(verdict(warn).lamp, /\bwarn\b/);
    assert.doesNotMatch(verdict(warn).lamp, /\bfail\b/);
    assert.ok(!SC_OPEN(warn), "只有提醒：不自己展开");
    assert.ok(hiddenNow(warn, "sc-list"));
    assert.ok(warn.el("sc-head").classList.contains("has-warn"));
    const ok = homePage(lang, { selfcheck: SELFCHECK(0, 0) });
    assert.equal(verdict(ok).text, W.ok);
    assert.match(verdict(ok).lamp, /\bon\b/);
    assert.ok(!SC_OPEN(ok));
    const wait = homePage(lang, { selfcheck: null });
    assert.equal(wait.el("selfcheck-verdict-lamp").className, "lamp", "空心灯：没有颜色类");
    assert.ok(!/\b(on|warn|fail)\b/.test(wait.el("selfcheck-verdict").className));
    assert.match(web("index.html"), /id="selfcheck-verdict-text"[^>]*data-en="Checking…"[^>]*>自检中…</, "页面自带的字就是「自检中…」");
  });

  test(name("点结论 = 那一行展开（已展开不收）、焦点给 #sc-head；不发任何消息"), () => {
    const page = homePage(lang, { selfcheck: SELFCHECK(0, 1) });
    assert.ok(!SC_OPEN(page));
    const n = page.sent.length;
    page.el("selfcheck-verdict").click();
    assert.ok(SC_OPEN(page), "点一下展开");
    assertShown(page, "sc-list");
    assert.equal(page.active(), page.el("sc-head"), "焦点给启动自检那一行");
    page.el("selfcheck-verdict").click();
    assert.ok(SC_OPEN(page), "已经展开：再点不收");
    assert.equal(page.sent.length, n, "不发消息");
    // 自己展开着（失败项）的，点了也不收
    const fail = homePage(lang, { selfcheck: SELFCHECK(1, 0) });
    fail.el("selfcheck-verdict").click();
    assert.ok(SC_OPEN(fail));
  });

  test(name("失败项变回全绿：那一行跟着收起、结论变绿；重连的 hello 重放同样的结果不把他展开的行收起"), () => {
    const page = homePage(lang, { selfcheck: SELFCHECK(1, 0) });
    assert.ok(SC_OPEN(page));
    page.push({ type: "hello", config: { status: { state: "idle", detail: "" }, selfcheck: SELFCHECK(1, 0) } });
    assert.ok(SC_OPEN(page), "结论没变：照样开着");
    page.push({ type: "selfcheck", checks: SELFCHECK(0, 0).checks, summary: SELFCHECK(0, 0).summary });
    assert.equal(verdict(page).text, W.ok);
    assert.ok(!SC_OPEN(page), "全绿：收起");
    // 他自己展开的（只有提醒时点结论），同样结论重放不收
    const warn = homePage(lang, { selfcheck: SELFCHECK(0, 1) });
    warn.el("selfcheck-verdict").click();
    warn.push({ type: "selfcheck", checks: SELFCHECK(0, 1).checks, summary: SELFCHECK(0, 1).summary });
    assert.ok(SC_OPEN(warn));
  });

  test(name("断线：结论和那一行不进断线置灰名单，照样点得开；超过 20 秒才进第二段（body.offline）"), () => {
    const page = homePage(lang, { selfcheck: SELFCHECK(0, 1) });
    page.closeSocket();
    assert.ok(page.body.classList.contains("reconnecting"), "前 20 秒：只是变淡的第一段");
    assert.ok(!page.body.classList.contains("offline"));
    assert.ok(!page.el("selfcheck-verdict").disabled);
    page.el("selfcheck-verdict").click();
    assert.ok(SC_OPEN(page), "断线时照样能点开看");
    page.advance(21000);
    page.reopen(false);                                   // 又一次没连上
    assert.ok(page.body.classList.contains("offline"), "超过 20 秒：第二段");
    assert.ok(!page.body.classList.contains("reconnecting"));
    assert.equal(page.el("selfcheck-verdict-text").textContent, W.warn, "元素里的字照旧（「—」只是样式）");
    assert.ok(!page.el("selfcheck-verdict").disabled);
    page.connect();
    page.reopen();
    page.push({ type: "hello", config: { status: { state: "idle", detail: "" }, selfcheck: SELFCHECK(0, 1) } });
    assert.ok(!page.body.classList.contains("offline") && !page.body.classList.contains("reconnecting"), "连回来：两个类都去掉");
  });
}

// 超过 20 秒结论写「—」配虚线灯、启动自检那一行的摘要同样：只是样式（元素里的字不变），所以读样式表
test("样式表：body.offline 时自检结论写「—」、灯是虚线圈，启动自检那一行摘要同样；前 20 秒（body.reconnecting）只是变淡", () => {
  const css = web("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].split(",").map((s) => s.trim()), body: m[2] }));
  const find = (sel, pred) => rules.filter((r) => r.sel.includes(sel) && pred(r.body));
  assert.ok(find("body.offline #selfcheck-verdict-text::after", (b) => /content:\s*"\\2014"/.test(b)).length, "结论写「—」");
  assert.ok(find("body.offline #selfcheck-verdict-text", (b) => /font-size:\s*0/.test(b)).length, "元素里的字用 font-size:0 让位给「—」");
  assert.ok(find("body.offline #selfcheck-verdict-lamp", (b) => /dashed/.test(b)).length, "灯是虚线圈");
  assert.ok(find("body.offline #sc-summary::after", (b) => /content:\s*"\\2014"/.test(b)).length, "启动自检那一行的摘要同样写「—」");
  assert.ok(find("body.reconnecting #selfcheck-verdict-text", (b) => /color:\s*var\(--text-3\)/.test(b)).length, "前 20 秒：结论变淡");
  assert.ok(!find("body.reconnecting #selfcheck-verdict-text::after", () => true).length, "前 20 秒不写「—」");
});
