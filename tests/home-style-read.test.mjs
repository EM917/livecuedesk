// 首页两处「只靠样式表」的东西，节点测试里没有真的渲染，所以读 web/style.css 自己算一遍层叠（谁赢）：
//   1. 闪购卡片要处理时状态字是黄的：`.tile.warn .tile-state` 的颜色是 --attention（黄），而且别的规则盖不掉它；
//   2. 最近直播间的账号是等宽字：`.handle` 的 font-family 是 --mono，没被 `.recent-chip { font-family: inherit }` 盖掉。
// 做法：把样式表拆成规则，对一个「描述出来的元素」（标签、类、id、祖先链）找出所有会命中它的规则，
// 按（id 数、类数、标签数、先后）排出最后赢的那条。带伪类 / 属性选择器 / 子代等看不懂的写法一律当作不命中，
// 所以 `:hover`、`body.offline ...`（元素不在那个状态）都不会混进来。
import { test } from "node:test";
import assert from "node:assert/strict";
import { web } from "./desktop-page.mjs";

const css = web("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
const RULES = [];
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const decls = {};
  for (const d of m[2].split(";")) {
    const i = d.indexOf(":");
    if (i > 0) decls[d.slice(0, i).trim()] = d.slice(i + 1).trim();
  }
  for (const sel of m[1].split(",").map((s) => s.trim()).filter(Boolean)) RULES.push({ sel, decls, order: RULES.length });
}

// 一个复合选择器（没有空格）：tag、.类、#id；有伪类 / 属性 / 其它符号就返回 null（不命中）
function parseCompound(s) {
  if (!/^[\w.#-]+$/.test(s)) return null;
  const out = { tag: null, ids: [], classes: [] };
  for (const p of s.match(/[.#]?[\w-]+/g)) {
    if (p[0] === ".") out.classes.push(p.slice(1));
    else if (p[0] === "#") out.ids.push(p.slice(1));
    else out.tag = p;
  }
  return out;
}
const compoundMatches = (c, el) => c &&
  (!c.tag || c.tag === el.tag) && c.ids.every((i) => el.id === i) && c.classes.every((k) => (el.classes || []).includes(k));

// el = { tag, id?, classes, ancestors: [最外层 … 最近的父级] }
function winner(el, prop) {
  const hits = [];
  for (const r of RULES) {
    if (!(prop in r.decls)) continue;
    const parts = r.sel.split(/\s+/).map(parseCompound);
    if (parts.some((p) => !p)) continue;
    if (!compoundMatches(parts[parts.length - 1], el)) continue;
    // 前面的复合选择器按「后代」依次在祖先链里找
    let at = el.ancestors.length - 1, ok = true;
    for (let i = parts.length - 2; i >= 0 && ok; i--) {
      while (at >= 0 && !compoundMatches(parts[i], el.ancestors[at])) at--;
      if (at < 0) ok = false; else at--;
    }
    if (!ok) continue;
    const all = parts;
    const spec = [all.reduce((n, c) => n + c.ids.length, 0), all.reduce((n, c) => n + c.classes.length, 0), all.reduce((n, c) => n + (c.tag ? 1 : 0), 0)];
    hits.push({ sel: r.sel, value: r.decls[prop], spec, order: r.order });
  }
  hits.sort((a, b) => a.spec[0] - b.spec[0] || a.spec[1] - b.spec[1] || a.spec[2] - b.spec[2] || a.order - b.order);
  return { winner: hits[hits.length - 1] || null, hits };
}

// 自检：这个小解析器真的会按层叠算（拿样式表里一对已知的规则试）
test("读样式表的小解析器：后写的同级规则赢；更具体的赢；伪类和不在场的状态不算", () => {
  const w = winner({ tag: "button", classes: ["recent-chip"], ancestors: [] }, "font-family");
  assert.ok(w.winner && w.winner.sel === ".recent-chip", "没有 .handle 时是 .recent-chip 那条");
  const h = winner({ tag: "span", classes: ["tile-state"], ancestors: [{ tag: "button", classes: ["tile"] }] }, "color");
  assert.ok(!h.hits.some((x) => /offline|reconnecting/.test(x.sel)), "body.offline 之类不在场的状态不命中");
});

test("闪购卡片要处理时：状态字是黄的（.tile.warn .tile-state → --attention），没有别的规则盖掉它", () => {
  const ancestors = [{ tag: "body", classes: ["home"] }, { tag: "div", id: "tiles", classes: ["tiles"] },
    { tag: "div", classes: ["tile-card"] }, { tag: "button", classes: ["tile", "warn"] }, { tag: "span", classes: ["ts"] }];
  const warn = winner({ tag: "span", id: "flash-tile-state", classes: ["tile-state"], ancestors }, "color");
  assert.ok(warn.winner, "样式表里没有会命中的颜色规则");
  assert.equal(warn.winner.sel, ".tile.warn .tile-state", "赢的是 .tile.warn .tile-state，不是 " + (warn.winner && warn.winner.sel));
  assert.equal(warn.winner.value, "var(--attention)", "颜色是黄（--attention）");
  // 对照：要处理的灯和红的、平常的各是各的颜色，免得「全都是黄」也过
  const fail = winner({ tag: "span", id: "flash-tile-state", classes: ["tile-state"],
    ancestors: ancestors.slice(0, 3).concat([{ tag: "button", classes: ["tile", "fail"] }, ancestors[4]]) }, "color");
  assert.equal(fail.winner.value, "var(--critical)");
  const calm = winner({ tag: "span", id: "flash-tile-state", classes: ["tile-state"],
    ancestors: ancestors.slice(0, 3).concat([{ tag: "button", classes: ["tile"] }, ancestors[4]]) }, "color");
  assert.ok(!calm.winner || calm.winner.value !== "var(--attention)", "平常的卡片不是黄的");
});

test("最近直播间的账号是等宽字：.handle 的 font-family 是 --mono，没被 .recent-chip 盖掉", () => {
  const ancestors = [{ tag: "body", classes: ["home"] }, { tag: "div", id: "start-panel", classes: ["start-panel"] },
    { tag: "div", id: "recent-list", classes: ["recent-list"] }];
  const chip = winner({ tag: "button", classes: ["recent-chip", "handle"], ancestors }, "font-family");
  assert.ok(chip.winner, "没有会命中的字体规则");
  assert.equal(chip.winner.value, "var(--mono)", "赢的是 " + chip.winner.sel + "：" + chip.winner.value);
  assert.equal(chip.winner.sel, ".handle");
  // 对照：不带 .handle 的 chip 不是等宽的
  const plain = winner({ tag: "button", classes: ["recent-chip"], ancestors }, "font-family");
  assert.notEqual(plain.winner.value, "var(--mono)");
});
