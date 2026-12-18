// 手机同看页补改（第四步补改单 一.B.2、二）：报警列表、字幕列表、弹幕列表在小屏上的样子，和「重译」「第二行英文」。
// 都只是样子：列表高度跟屏高挂钩、列表顶上（报警列表上下）静态渐隐、「重译」靠右、被拒的第二行英文补齐。
// 写成新文件而不是塞进 viewer-look.test.mjs：那份由别人在加严，分开写不会冲突。
import { test } from "node:test";
import assert from "node:assert/strict";

import { runViewer, hello, VIEWER_CSS, VIEWER_HTML } from "./viewer-dom.mjs";

const CSS = VIEWER_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
const T = 1765972800;

// 选择器恰好是 selector（整条选择器列表里含它）的所有规则，按先后排；@media 里的不算
function rules(selector) {
  const top = CSS.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(top))) {
    if (m[1].split(",").map((s) => s.trim()).includes(selector)) out.push(m[2]);
  }
  return out;
}
const body = (selector) => rules(selector).join(";");
// 一条规则里某个属性所有的写法（先后顺序，Safari 15.4 以下认不得的整条会被丢掉，所以老的写法要排在前面）
const values = (selector, prop) => {
  const out = [];
  for (const b of rules(selector)) for (const part of b.split(/;(?![^(]*\))/)) {
    const i = part.indexOf(":");
    if (i > 0 && part.slice(0, i).trim() === prop) out.push(part.slice(i + 1).trim().replace(/\s+/g, " "));
  }
  return out;
};

test("必 2：报警列表的上限跟屏高挂钩（clamp + dvh，前面带 vh 的老写法），在里面滚、不改回 overflow:hidden", () => {
  const mh = values(".alert-list", "max-height");
  assert.equal(mh[0], "40vh", "最老的写法排最前，认不得 clamp 的浏览器还有它");
  assert.ok(mh.length >= 3, "vh 的 clamp、dvh 的 clamp 各一句，后写的盖先写的");
  assert.match(mh[mh.length - 1], /^clamp\(\s*\d+px\s*,\s*calc\(\s*100dvh\s*-\s*\d+px\s*\)\s*,\s*40vh\s*\)$/);
  assert.match(mh[mh.length - 2], /^clamp\(\s*\d+px\s*,\s*calc\(\s*100vh\s*-\s*\d+px\s*\)\s*,\s*40vh\s*\)$/);
  const overflow = values(".alert-list", "overflow-y");
  assert.deepEqual(overflow, ["auto"], "在里面滚；不改回 overflow:hidden（最坏数据会被裁掉）");
  assert.ok(!values(".alert-list", "overflow").length, "不用 overflow 简写把它盖成 hidden");
  const floor = Number(/^clamp\(\s*(\d+)px/.exec(mh[mh.length - 1])[1]);
  assert.ok(floor >= 96 && floor <= 200, "下限 " + floor + "px：不会把列表缩到一条都看不全");
});

test("必 2：报警列表在里面滚时（.more）上下各 24px 静态渐隐，内边距也留 24px；两种前缀都写；装得下时不画", () => {
  const more = body(".alert-list.more");
  assert.match(more, /-webkit-mask-image:\s*linear-gradient\(to bottom,\s*transparent,\s*#000 24px,\s*#000 calc\(100% - 24px\),\s*transparent\)/);
  assert.match(more, /(^|;|\s)mask-image:\s*linear-gradient\(to bottom,\s*transparent,\s*#000 24px,\s*#000 calc\(100% - 24px\),\s*transparent\)/);
  assert.match(more, /padding-top:\s*24px/);
  assert.match(more, /padding-bottom:\s*24px/);
  assert.ok(!/mask-image/.test(body(".alert-list")), "平时（装得下）不带遮罩");
  assert.ok(!/animation|transition/.test(more), "静态的，不动");
});

for (const lang of ["zh", "en"]) {
  test(lang + "：报警列表装不下才加 .more，装得下就摘掉", () => {
    const page = hello(runViewer({ lang }));
    const list = page.el("alert-list");
    const alert = (n) => ({ type: "alert", alert_id: "a" + n, tier: "exact", term: "cura", ts: T + n, context: "esta crema cura", context_zh: "这款面霜能治" });
    list.scrollHeight = 500; list.clientHeight = 200;
    page.push(alert(1));
    assert.ok(list.classList.contains("more"), "内容比框高：加 .more");
    list.scrollHeight = 120; list.clientHeight = 120;
    page.push(alert(2));
    assert.ok(!list.classList.contains("more"), "装得下：摘掉");
    list.scrollHeight = 500; list.clientHeight = 200;
    page.push(alert(3));
    assert.ok(list.classList.contains("more"));
  });
}

test("一.2：弹幕展开的列表高度跟屏高挂钩（同报警列表的规矩），顶上 24px 静态渐隐，在里面滚", () => {
  const mh = values(".comment-list", "max-height");
  assert.equal(mh[0], "34vh");
  assert.match(mh[mh.length - 1], /^clamp\(\s*\d+px\s*,\s*calc\(\s*100dvh\s*-\s*\d+px\s*\)\s*,\s*34vh\s*\)$/);
  assert.match(mh[mh.length - 2], /^clamp\(\s*\d+px\s*,\s*calc\(\s*100vh\s*-\s*\d+px\s*\)\s*,\s*34vh\s*\)$/);
  const b = body(".comment-list");
  assert.match(b, /overflow-y:\s*auto/);
  assert.match(b, /-webkit-mask-image:\s*linear-gradient\(to bottom,\s*transparent,\s*#000 24px\)/);
  assert.match(b, /(^|;|\s)mask-image:\s*linear-gradient\(to bottom,\s*transparent,\s*#000 24px\)/);
  assert.match(b, /overflow-anchor:\s*none/, "跟随用的 overflow-anchor 没动");
});

test("三.1：字幕列表顶上 24px 静态渐隐（两种前缀），padding-top 24px；滚动用的那几个数（flex、height、min-height、overflow-y）没动", () => {
  const b = body(".caption-section");
  assert.match(b, /-webkit-mask-image:\s*linear-gradient\(to bottom,\s*transparent,\s*#000 24px\)/);
  assert.match(b, /(^|;|\s)mask-image:\s*linear-gradient\(to bottom,\s*transparent,\s*#000 24px\)/);
  assert.match(b, /padding:\s*24px 16px 8px/);
  assert.match(b, /flex:\s*1 1 0/);
  assert.match(b, /height:\s*0/);
  assert.match(b, /min-height:\s*160px/);
  assert.match(b, /overflow-y:\s*auto/);
});

test("三.4：「重译」文字靠右（点击区的宽高不变）", () => {
  const b = body(".cap-retranslate");
  assert.match(b, /text-align:\s*right/);
  assert.match(b, /min-width:\s*var\(--h-control\)/);
  assert.match(b, /height:\s*var\(--h-control\)/);
});

for (const lang of ["zh", "en"]) {
  test(lang + "：被拒的第二行（该怎么办）两句英文和中文对齐：向中控要、再扫一次", () => {
    const page = runViewer({ lang });
    page.close(4401);
    assert.equal(page.el("state-next").textContent, lang === "en" ? "Ask the operator for a new QR code" : "请向中控要新的二维码");
  });
}

test("缓存号：viewer.css、viewer.js 都是 v=12", () => {
  assert.match(VIEWER_HTML, /viewer\.css\?v=12"/);
  assert.match(VIEWER_HTML, /viewer\.js\?v=12"/);
});
