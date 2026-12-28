// 手机同看页补改（第四步补改单 一.B.2、二）：报警列表、字幕列表、弹幕列表在小屏上的样子，和「重译」「第二行英文」。
// 都只是样子：列表高度跟屏高挂钩、列表顶上（报警列表上下）静态渐隐、「重译」靠右、被拒的第二行英文补齐。
// 写成新文件而不是塞进 viewer-look.test.mjs：那份由别人在加严，分开写不会冲突。
import { test } from "node:test";
import assert from "node:assert/strict";

import { runViewer, hello, VIEWER_CSS, VIEWER_HTML, VIEWER_JS } from "./viewer-dom.mjs";

const CSS = VIEWER_CSS.replace(/\/\*[\s\S]*?\*\//g, "");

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

test("必 2：报警列表一直带上下各 12px 的静态渐隐（两种前缀）和 12px 内边距，不靠 JS 加类（12-18 设计从 24 改 12）", () => {
  const b = body(".alert-list");
  assert.match(b, /-webkit-mask-image:\s*linear-gradient\(to bottom,\s*transparent,\s*#000 12px,\s*#000 calc\(100% - 12px\),\s*transparent\)/);
  assert.match(b, /(^|;|\s)mask-image:\s*linear-gradient\(to bottom,\s*transparent,\s*#000 12px,\s*#000 calc\(100% - 12px\),\s*transparent\)/);
  assert.match(b, /padding:\s*12px 16px(;|$)/, "上下 12px、左右 16px");
  assert.ok(!/animation|transition/.test(b), "静态的，不动");
  assert.ok(!rules(".alert-list.more").length, "不再有 .more 这个类");
  assert.ok(!/\.more\b|paintAlertFade/.test(VIEWER_JS), "viewer.js 里没有加 .more 的代码");
  assert.match(CSS, /\*,\s*\*::before,\s*\*::after\s*\{[^}]*box-sizing:\s*border-box/, "内边距算在 max-height 里");
  // 报警全清掉以后列表是空的，不能还留着上下 24px 的空白（必 2 本来就是为了省竖着的地方）
  assert.deepEqual(values(".alert-list:empty", "padding"), ["0"], "空的报警列表不留内边距");
});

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
  // 12-18 设计：最上面 6px 全透明，不透出上一条的线（原来是 transparent 直接到 #000 24px）
  assert.match(b, /-webkit-mask-image:\s*linear-gradient\(to bottom,\s*transparent 0,\s*transparent 6px,\s*#000 24px\)/);
  assert.match(b, /(^|;|\s)mask-image:\s*linear-gradient\(to bottom,\s*transparent 0,\s*transparent 6px,\s*#000 24px\)/);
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
    assert.equal(page.el("state-next").textContent, lang === "en" ? "Ask the operator for a new QR code" : "联系中控获取新二维码");
  });
}

test("缓存号：viewer.css 是 v=14、viewer.js 是 v=15（弹幕行中文状态字改短，合并后 2b 第 8 条）", () => {
  assert.match(VIEWER_HTML, /viewer\.css\?v=14"/);
  assert.match(VIEWER_HTML, /viewer\.js\?v=15"/);
});
