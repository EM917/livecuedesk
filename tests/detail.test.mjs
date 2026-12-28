// 详情层的公用部件（web/detail.js：createDetails、statusLine）。中英两种界面各走一遍。
//   * 默认收着，点开、再点收起；按钮的字不变，只有 aria-expanded 变（箭头由样式转）；
//   * 开着与否按键记：整块重画、换了位置还开着；说的事换了（sig 变了）、提示撤掉了（forget）才收起；
//   * fill 给写死在页面里的那一对换详情，没有行时按钮也没了；
//   * 重画以后键盘焦点还给新画的那颗，焦点在别处不抢。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import { FakeEl, FakeText, makeDoc } from "./guard-dom.mjs";

const web = (name) => readFileSync(new URL("../web/" + name, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const style = web("style.css");

// 在一个新的全局里按页面的样子跑 i18n.js + detail.js
function load(lang) {
  const ctx = vm.createContext({ UI_LANG: lang });
  for (const name of ["i18n.js", "detail.js"]) vm.runInContext(web(name), ctx, { filename: "web/" + name });
  const doc = makeDoc();
  doc.body = new FakeEl("body");
  doc.activeElement = doc.body;
  const create = doc.createElement;
  doc.createElement = (tag) => {
    const el = create(tag);
    el.focus = (opt) => { doc.activeElement = el; el.focusedWith = opt; };
    return el;
  };
  return { doc, details: ctx.createDetails(doc), statusLine: (o) => ctx.statusLine(doc, o) };
}
const hidden = (el) => el.classList.contains("hidden");
const isOpen = (btn, body) => {
  assert.equal(btn.getAttribute("aria-expanded"), hidden(body) ? "false" : "true", "读屏的开合和看见的一致");
  return !hidden(body);
};
function block(doc, text) {
  const body = doc.createElement("div");
  body.textContent = text || "detail";
  return body;
}

for (const lang of ["zh", "en"]) {
  const T = (zh, en) => (lang === "zh" ? zh : en);

  test(lang + "：默认收着、字已经在页面里；点开、再点收起；按钮的字和读屏名都不变", () => {
    const { doc, details } = load(lang);
    const body = block(doc, "steps");
    const seen = [];
    const btn = details.attach({ key: "sc:x", name: "Disk", word: "Allow", body, cls: "old", onToggle: (v) => seen.push(v) });
    assert.equal(btn.tagName, "BUTTON");
    assert.equal(btn.getAttribute("type"), "button");
    assert.deepEqual(btn.cls.filter((c) => c !== "hidden"), ["btn", "small", "dtl-btn", "dtl-word", "old"]);
    assert.equal(isOpen(btn, body), false);
    assert.equal(body.textContent, "steps", "收着时字也在页面里");
    assert.ok(body.classList.contains("dtl-body"));
    assert.equal(btn.getAttribute("aria-controls"), body.getAttribute("id"));
    const name = T("Allow：Disk", "Allow: Disk");
    for (const want of [true, false]) {
      btn.click();
      assert.equal(isOpen(btn, body), want);
      assert.equal(btn.textContent, "Allow");
      assert.equal(btn.getAttribute("aria-label"), name);
    }
    assert.deepEqual(seen, [true, false]);
  });

  test(lang + "：不给 word 就只有箭头，读屏名「详情：名称」", () => {
    const { doc, details } = load(lang);
    const btn = details.attach({ key: "a:b", name: "X", body: block(doc) });
    assert.equal(btn.textContent, "");
    assert.deepEqual(btn.cls, ["dtl-btn"]);
    assert.equal(btn.getAttribute("aria-label"), T("详情：X", "Details: X"));
    const bare = details.attach({ key: "a:c", body: block(doc) });
    assert.equal(bare.getAttribute("aria-label"), null, "不给 name 就不写读屏名（整行就是按钮的那种，行上的字就是名字）");
  });
}

test("整块重画、换了位置还开着，aria-controls 不变；别的键不受影响", () => {
  const { doc, details } = load("zh");
  const draw = (key) => {
    const body = block(doc);
    return [details.attach({ key, name: key, body }), body];
  };
  const [a] = draw("sc:a");
  a.click();
  const [b2, bodyB] = draw("sc:b");
  const [a2, bodyA] = draw("sc:a");
  assert.equal(isOpen(a2, bodyA), true);
  assert.equal(isOpen(b2, bodyB), false);
  assert.equal(a2.getAttribute("aria-controls"), a.getAttribute("aria-controls"));
  assert.notEqual(a2.getAttribute("aria-controls"), b2.getAttribute("aria-controls"));
  a2.click();
  const [a3, bodyA3] = draw("sc:a");
  assert.equal(isOpen(a3, bodyA3), false, "收起也记住");
});

test("sig 变了收起，没变照旧开着；没给 sig 的一直按键记", () => {
  const { doc, details } = load("zh");
  const draw = (sig) => {
    const body = block(doc);
    return [details.attach({ key: "status", body, sig }), body];
  };
  draw("A")[0].click();
  assert.equal(isOpen(...draw("A")), true);
  assert.equal(isOpen(...draw("B")), false);
  assert.equal(isOpen(...draw("A")), false, "换回来也是收着的");
});

test("forget：撤掉的忘掉、留着的还开着；还在页面上的当场收起", () => {
  const { doc, details } = load("zh");
  const draw = (key) => {
    const body = block(doc);
    return [details.attach({ key, body }), body];
  };
  const kept = draw("inc:kept"), gone = draw("inc:gone"), other = draw("sc:gone");
  for (const [btn] of [kept, gone, other]) btn.click();
  details.forget("inc:", ["inc:kept"]);
  assert.equal(isOpen(...kept), true);
  assert.equal(isOpen(...gone), false);
  assert.equal(isOpen(...other), true, "别的区不动");
  assert.equal(isOpen(...draw("inc:gone")), false, "再挂出来是收着的");
  assert.equal(isOpen(...draw("inc:kept")), true);
});

test("fill：页面里写死的一对，没有详情时按钮也没了；填了才露出来；引擎换了收起", () => {
  const { doc, details } = load("zh");
  const btn = doc.createElement("button"), body = doc.createElement("div");
  btn.className = "dtl-btn hidden";
  body.setAttribute("id", "engine-detail");
  assert.equal(details.attach({ key: "set:engine", btn, body }), btn);
  assert.equal(hidden(btn), true, "还没填：按钮不露出来");
  assert.equal(btn.getAttribute("aria-controls"), "engine-detail", "页面里写好的 id 照用");
  details.fill("set:engine", ["一", "二"], "claude");
  assert.equal(hidden(btn), false);
  assert.deepEqual(body.children.map((p) => [p.tagName, p.textContent]), [["P", "一"], ["P", "二"]]);
  btn.click();
  const first = body.firstChild;
  details.fill("set:engine", ["一", "二"], "claude");
  assert.equal(isOpen(btn, body), true, "同一段再填一次还开着");
  assert.equal(body.firstChild, first, "字没变就不重画");
  details.fill("set:engine", ["三"], "google");
  assert.equal(isOpen(btn, body), false);
  assert.equal(body.textContent, "三");
  btn.click();
  details.fill("set:engine", [], "google");
  assert.equal(hidden(btn), true);
  assert.equal(isOpen(btn, body), false);
  assert.equal(body.textContent, "");
  details.fill("no:such", ["x"]);            // 没接过的键：什么都不做
});

test("页面里写死的按钮不带 hidden（详情的字也写死）：接上就能点；同一颗再接一次，点一下仍只切一回", () => {
  const { doc, details } = load("zh");
  const btn = doc.createElement("button"), body = block(doc, "固定的字");
  btn.className = "dtl-btn";
  details.attach({ key: "set:guard", btn, body });
  details.attach({ key: "set:guard", btn, body });
  assert.equal(hidden(btn), false);
  btn.click();
  assert.equal(isOpen(btn, body), true);
  assert.equal(body.textContent, "固定的字");
});

test("keepFocus：重画后焦点还给新画的那一颗；焦点在别处、那一行没了都不抢", () => {
  const { doc, details } = load("zh");
  const draw = () => details.attach({ key: "sc:a", body: block(doc) });
  draw().focus();
  let now = null;
  details.keepFocus(() => { doc.activeElement = doc.body; now = draw(); });     // 节点拿掉后浏览器把焦点给 body
  assert.equal(doc.activeElement, now);
  assert.equal(now.focusedWith.preventScroll, true);
  const input = doc.createElement("input");
  input.focus();
  details.keepFocus(draw);
  assert.equal(doc.activeElement, input, "焦点在输入框里：不抢");
  draw().focus();
  details.keepFocus(() => { doc.activeElement = doc.body; });
  assert.equal(doc.activeElement, doc.body, "那一行没再画：不去找");
  const { details: d2 } = load("zh");
  d2.keepFocus(() => {});                    // 没有 activeElement 的假页面也不抛
});

test("keepFocus：重画的时候已经把焦点放到别处了，不抢回来", () => {
  const { doc, details } = load("zh");
  const draw = () => details.attach({ key: "sc:a", body: block(doc) });
  const input = doc.createElement("input");
  draw().focus();
  details.keepFocus(() => { draw(); input.focus(); });
  assert.equal(doc.activeElement, input);
});

test("同一颗按钮再接一次：开合以后调的是新给的那个回调；这一次没给就都不调", () => {
  const { doc, details } = load("zh");
  const btn = doc.createElement("button"), body = block(doc), seen = [];
  const attach = (onToggle) => details.attach({ key: "set:x", btn, body, onToggle });
  attach((v) => seen.push(["旧", v]));
  attach((v) => seen.push(["新", v]));
  btn.click();
  assert.deepEqual(seen, [["新", true]]);
  attach();
  btn.click();
  assert.equal(seen.length, 1);
  assert.equal(isOpen(btn, body), false, "没有回调照样开合");
});

test("同一颗按钮换一个详情块：开着的照旧开着，管的是新的那一块，字一样也填进新的", () => {
  const { doc, details } = load("zh");
  const btn = doc.createElement("button"), old = doc.createElement("div"), now = doc.createElement("div");
  old.setAttribute("id", "d-old");
  now.setAttribute("id", "d-new");
  details.attach({ key: "set:x", btn, body: old });
  details.fill("set:x", ["一"]);
  btn.click();
  details.attach({ key: "set:x", btn, body: now });
  assert.equal(btn.getAttribute("aria-controls"), "d-new");
  assert.equal(isOpen(btn, now), true);
  details.fill("set:x", ["一"]);
  assert.equal(now.textContent, "一", "换了块：字没变也要填");
  btn.click();
  assert.equal(isOpen(btn, now), false);
  assert.equal(hidden(old), false, "旧的那一块不再归这颗按钮管");
});

test("attach 少了 key 或 body：当场报错，不悄悄留一颗点不开的按钮", () => {
  const { doc, details } = load("zh");
  for (const o of [{ body: block(doc) }, { key: "", body: block(doc) }, { key: "sc:a" }, { key: "sc:a", body: null }]) {
    assert.throws(() => details.attach(o), /attach needs key and body/);
  }
});

test("statusLine：圆点、名称、状态、按钮、箭头的次序；没有箭头的行空出那一格；没给的不画", () => {
  const { doc, details, statusLine } = load("zh");
  const body = block(doc);
  const more = details.attach({ key: "sc:disk", name: "磁盘空间", body });
  const action = doc.createElement("button");
  const li = statusLine({ tag: "li", cls: "warn", tone: "warn", name: "磁盘空间", sr: "（提醒）", value: "剩余 4.0 GB",
                          note: "小字", action, more, body });
  assert.equal(li.tagName, "LI");
  assert.deepEqual(li.cls, ["ln", "warn"]);
  const [head, note, last] = li.children;
  assert.deepEqual(head.cls, ["ln-head"]);
  const [lamp, name, value, ...rest] = head.children;
  assert.deepEqual(lamp.cls, ["lamp", "warn"]);
  assert.equal(lamp.getAttribute("aria-hidden"), "true");
  assert.equal(name.textContent, "磁盘空间（提醒）");
  assert.deepEqual(name.children.map((c) => c.cls), [["sr-only"]]);
  assert.equal(value.textContent, "剩余 4.0 GB");
  assert.deepEqual(rest, [action, more], "箭头贴最右");
  assert.equal(note.textContent, "小字");
  assert.equal(last, body);

  const bare = statusLine({ name: "审计日志", value: new FakeText("可用") });
  assert.equal(bare.tagName, "DIV");
  assert.equal(bare.children.length, 1, "没有小字、没有详情");
  assert.deepEqual(bare.children[0].cls, ["ln-head", "ln-bare"]);
  assert.deepEqual(bare.children[0].children[0].cls, ["lamp"], "灰是空心圈，不加类");
  assert.equal(bare.children[0].children[2].textContent, "可用", "状态可以给节点");
});

test("样式：箭头看 aria-expanded 转向；详情块自己不碰 .hidden；空出的一格和箭头一样宽", () => {
  const css = style.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.dtl-btn::after \{[^}]*rotate\(-45deg\)/);
  assert.match(css, /\.dtl-btn\[aria-expanded="true"\]::after \{[^}]*rotate\(45deg\)/);
  assert.match(css, /\.dtl-btn:not\(\.dtl-word\) \{[^}]*width: 24px; height: 24px;/);
  assert.match(css, /\.dtl-btn:focus-visible \{ outline: 2px solid var\(--on\); outline-offset: 2px; \}/);
  assert.match(css, /\.ln-head\.ln-bare \{ padding-right: 32px; \}/, "24px 的箭头加 8px 间距");
  assert.match(css, /\.hidden \{ display: none !important; \}/, "压得住 .dtl-body 的 display");
});
