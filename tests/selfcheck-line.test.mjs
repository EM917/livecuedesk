// 启动自检的行两种画法（web/app.js drawSelfcheck；字段见 app/selfcheck.py _check）：
//   * 带 state 的：标准的一行（圆点、名称、状态、按钮），不显示 detail；办法一律收着，按钮字 more_label → fix_label → 只有箭头；
//   * 没有 state 的：照旧整句 detail，只有带 more / fix_label 的才收着；
//   * 重画后展开状态、键盘焦点都还在；页脚的提示只画第一行，整段在悬停里。
import { test } from "node:test";
import assert from "node:assert/strict";

import { runDesktop } from "./desktop-dom.mjs";
import { loadDesktop, hello } from "./desktop-page.mjs";

const shown = (el) => !el.classList.contains("hidden");
const push = (page, checks) => page.push({ type: "selfcheck", checks,
  summary: { total: checks.length, fail: checks.filter((c) => c.level === "fail").length, warn: checks.filter((c) => c.level === "warn").length } });
const row = (page, i = 0) => page.el("sc-list").children[i];
const parts = (li) => {
  const [head, ...below] = li.children;
  const [lamp, name, value, ...right] = head.children;
  return { head, lamp: lamp.cls.join(" "), name, value: value.textContent, right, below };
};

for (const lang of ["zh", "en"]) {
  const T = (zh, en) => (lang === "zh" ? zh : en);
  const base = { name: T("磁盘空间", "Disk Space"), detail: "old sentence", fix: "" };

  test(lang + "：带 state 的画成标准的一行，不显示 detail；四种圆点；黄红带一句读屏的级别", () => {
    const page = runDesktop(lang);
    push(page, [
      Object.assign({}, base, { level: "ok", state: "4 GB" }),
      Object.assign({}, base, { level: "warn", state: "4 GB", note: "small print" }),
      Object.assign({}, base, { level: "fail", state: "4 GB" }),
      Object.assign({}, base, { level: "ok", state: "4 GB", dot: "off" }),
    ]);
    const all = [0, 1, 2, 3].map((i) => parts(row(page, i)));
    assert.deepEqual(all.map((p) => p.lamp), ["lamp on", "lamp warn", "lamp fail", "lamp"]);
    assert.deepEqual(all.map((p) => p.name.textContent), ["", T("（提醒）", " (warning)"), T("（未通过）", " (failed)"), ""].map((s) => base.name + s));
    assert.deepEqual(all.map((p) => p.value), ["4 GB", "4 GB", "4 GB", "4 GB"]);
    assert.ok(all.every((p) => p.right.length === 0 && p.head.cls.includes("ln-bare")), "没有详情：没有按钮，右边空出箭头那一格");
    assert.deepEqual(all[1].below.map((e) => [e.cls.join(" "), e.textContent]), [["ln-note", "small print"]]);
    assert.ok(!page.el("sc-list").textContent.includes("old sentence"));
  });

  test(lang + "：详情用 more，没有就用 fix，一律收着；按钮字 more_label、fix_label、只有箭头", () => {
    const page = runDesktop(lang);
    const line = (extra) => Object.assign({}, base, { level: "warn", state: "x" }, extra);
    push(page, [line({ more: "1. a\n2. b", fix: "old", more_label: "Allow", fix_label: "Fix" }), line({ fix: "old", fix_label: "Fix" }), line({ fix: "old" })]);
    const all = [0, 1, 2].map((i) => parts(row(page, i)));
    assert.deepEqual(all.map((p) => p.right.map((b) => b.textContent)), [["Allow"], ["Fix"], [""]]);
    assert.deepEqual(all.map((p) => p.below[0].textContent), ["1. a\n2. b", "old", "old"]);
    assert.ok(all.every((p) => !shown(p.below[0])));
    assert.equal(all[2].right[0].getAttribute("aria-label"), T("详情：磁盘空间", "Details: Disk Space"));
    all[0].right[0].click();
    assert.ok(shown(all[0].below[0]));
  });

  test(lang + "：带「现在下载」的行，按钮在主行、箭头在它右边；fda 的按钮和「再查一次」在详情里", () => {
    const page = runDesktop(lang);
    push(page, [
      Object.assign({}, base, { level: "warn", state: "x", more: "why", action: "download_asr_model", size_mb: 3100, busy: false }),
      Object.assign({}, base, { name: "Login", level: "warn", state: "x", more: "1. one\n2. two", recheck: true, fda: { settings: "1. one" } }),
    ]);
    const first = parts(row(page)), second = parts(row(page, 1));
    assert.deepEqual(first.right.map((b) => b.cls.includes("sc-action")), [true, false]);
    assert.ok(first.right[1].cls.includes("dtl-btn"));
    assert.deepEqual(second.right.map((b) => b.cls.includes("dtl-btn")), [true]);
    const steps = second.below[0];
    assert.equal(steps.querySelectorAll(".sc-fda").length, 1);
    assert.equal(steps.lastChild, steps.querySelector(".sc-recheck"));
  });

  test(lang + "：没有 state 的照旧整句 detail；只给了 more 的也收着", () => {
    const page = runDesktop(lang);
    push(page, [Object.assign({}, base, { level: "warn", fix: "do this" }), Object.assign({}, base, { name: "B", level: "warn", more: "steps" })]);
    assert.ok(row(page).cls.includes("sc-item"));
    assert.equal(row(page).querySelector(".sc-detail").textContent, "old sentencedo this");
    assert.equal(row(page).querySelector(".sc-more"), null, "没有 fix_label：办法照旧露着");
    assert.ok(row(page, 1).querySelector(".sc-more") && !shown(row(page, 1).querySelector(".sc-fix")));
  });

  test(lang + "：重查后整个列表重画：同一行还开着（旧写法换成标准的一行也一样），键盘焦点还在那颗按钮上", () => {
    const page = loadDesktop({ lang });
    hello(page, { status: { state: "idle", detail: "" } });
    const old = Object.assign({}, base, { level: "warn", fix: "do this", fix_label: "Fix" });
    push(page, [old]);
    const btn = row(page).querySelector(".sc-more");
    btn.click();
    btn.focus();
    push(page, [Object.assign({}, base, { name: "B", level: "ok" }), Object.assign({ state: "x" }, old)]);
    const now = row(page, 1).querySelector(".sc-more");
    assert.notEqual(now, btn);
    assert.equal(now.getAttribute("aria-expanded"), "true");
    assert.equal(page.active(), now);
  });

  test(lang + "：持续提示整排重画，焦点还在「详情」上", () => {
    const page = loadDesktop({ lang });
    hello(page);
    const incident = (id, text) => page.push({ type: "incident", id, level: "warn", text, ts: 1 });
    incident("a", "one\ntwo");
    page.el("incident-bar").querySelector(".banner-more").focus();
    incident("b", "three");
    assert.equal(page.active(), page.el("incident-bar").querySelector(".banner-more"));
  });

  test(lang + "：页脚的提示有好几行时只画第一行，整段在悬停里", () => {
    const page = runDesktop(lang);
    page.push({ type: "notice", text: "main line\nwhy\nwhat to do" });
    const foot = page.el("app-version");
    assert.equal(foot.textContent, " · main line");
    assert.equal(foot.title, "main line\nwhy\nwhat to do");
  });
}
