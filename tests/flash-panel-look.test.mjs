// 卖家后台里的闪购面板（用户脚本 flash/tiktok-flash-sale-autoroll.user.js 画的那块）：改样子不许改到的几件事，直接读脚本钉住。
//
// 面板盖在卖家后台上面，脚本还会回头读日志、按 id 找按钮，所以这一块只许动样子：
// - 占的地方不变：宿主在右下角 12px、层级、.box 宽 380、最高 min(64vh, …) 那个算式、.5px 边框、标题条 42px 高
//   （最小化以后就剩标题条），不加全局 box-sizing（会把 380 的宽算进边框）；
// - 「批准」「不批准」两颗按钮的次序（批准在前、在左）和它们点下去走的那两条路，「开始 / 停止 / 继续」那颗按钮的三条路；
// - 模板里的 id 一个不少；
// - 颜色的意思：绿 = 在运行；黄 = 要人处理（等批准、暂停、已停、没在工作）；不用第四种颜色，字对底 4.5:1、控件边 3:1；
//   固定浅色、不用毛玻璃、不用 color-mix / 容器查询、不新加 :has；
// - 英文表 C8–C18：按钮、标题、「记录与系统」里的行名改成 Title Case；引用它们的整句照旧（一个字不动）；问题框标题去掉 🙋 以后照样翻得出来。
// 不起浏览器、不跑脚本（英文表那几段单独拿出来在 node 里求值）。在真页面里量位置、点按钮的检查在仓库外的工具里。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const SRC = readFileSync(new URL("../flash/tiktok-flash-sale-autoroll.user.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");

const between = (s, a, b, from = 0) => {
  const i = s.indexOf(a, from);
  assert.ok(i >= 0, `找不到 ${a}`);
  const j = s.indexOf(b, i + a.length);
  assert.ok(j >= 0, `找不到 ${b}`);
  return s.slice(i + a.length, j);
};
const UI = between(SRC, "  ui = (() => {\n", "\n  })();\n");
const STYLE = between(UI, "<style>\n", "</style>");
const TEMPLATE = between(UI, "</style>", "`;");
const fnBody = name => between(SRC, `\n  function ${name}() {\n`, "\n  }\n");

/* 样式规则 -> [{ sel, body, at }]。只认这块样式用到的写法：没有嵌套，@media 里面是普通规则。 */
function parseRules(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const stack = [];
  let prelude = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") {
      const head = prelude.trim();
      prelude = "";
      if (head.startsWith("@")) { stack.push(head); continue; }
      const end = text.indexOf("}", i);
      out.push({ sel: head, body: text.slice(i + 1, end).trim(), at: stack[stack.length - 1] || "" });
      i = end;
    } else if (ch === "}") { stack.pop(); prelude = ""; }
    else prelude += ch;
  }
  return out;
}
const RULES = parseRules(STYLE);
const decls = body => Object.fromEntries(body.split(/;(?![^(]*\))/).map(d => d.trim()).filter(Boolean).map(d => { const k = d.indexOf(":"); return [d.slice(0, k).trim(), d.slice(k + 1).trim()]; }));
const rulesFor = sel => RULES.filter(r => r.sel.split(",").map(s => s.trim()).includes(sel));
const prop = (sel, p) => { const hits = rulesFor(sel).map(r => decls(r.body)[p]).filter(v => v !== undefined); return hits.length ? hits[hits.length - 1] : undefined; };

/* 选择器能不能配上某个元素：不照选择器原样比，而是看最后一节（复合选择器）里的标签、id、类、伪元素。
   拿不准的（属性、:not()、:hover 这类伪类、前面的祖先 / 兄弟那几节）一律算配得上，宁可多查。 */
const splitTop = (s, sep = ",") => { const out = []; let d = 0, cur = ""; for (const ch of s) { if (ch === "(" || ch === "[") d++; else if (ch === ")" || ch === "]") d--; if (ch === sep && d === 0) { out.push(cur.trim()); cur = ""; } else cur += ch; } out.push(cur.trim()); return out.filter(Boolean); };
function lastCompound(sel) {
  let d = 0, start = 0;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (ch === "(" || ch === "[") d++; else if (ch === ")" || ch === "]") d--;
    else if (d === 0 && (/\s/.test(ch) || ch === ">" || ch === "+" || ch === "~")) start = i + 1;
  }
  return sel.slice(start).trim();
}
function parseCompound(c) {
  const out = { tag: "", ids: [], classes: [], attrs: [], pseudos: [], pe: "" };
  let i = 0;
  const m0 = /^(\*|[a-zA-Z][\w-]*)/.exec(c); if (m0) { out.tag = m0[1].toLowerCase(); i = m0[1].length; }
  const balanced = j => { let d = 0; for (let k = j; k < c.length; k++) { if (c[k] === "(" || c[k] === "[") d++; else if (c[k] === ")" || c[k] === "]") { d--; if (d === 0) return k + 1; } } return c.length; };
  while (i < c.length) {
    const rest = c.slice(i);
    let m;
    if ((m = /^#([\w-]+)/.exec(rest))) { out.ids.push(m[1]); i += m[0].length; }
    else if ((m = /^\.([\w-]+)/.exec(rest))) { out.classes.push(m[1]); i += m[0].length; }
    else if (rest[0] === "[") { const e = balanced(i); out.attrs.push(c.slice(i, e)); i = e; }
    else if ((m = /^::?([\w-]+)/.exec(rest))) {
      let e = i + m[0].length; if (c[e] === "(") e = balanced(e);
      const tok = c.slice(i, e);
      if (tok.startsWith("::") || /^:(before|after|first-line|first-letter)$/.test(tok)) out.pe = tok.replace(/^:+/, "::"); else out.pseudos.push(tok);
      i = e;
    } else throw new Error(`看不懂的选择器：${c}`);
  }
  return out;
}
/* el = { tag, ids:Set, classes:Set }：元素上可能有的 id、类（全部可能的都列上）。伪元素另算（pe 不空就不算配上元素本身）。 */
function couldMatch(c, el) {
  if (c.pe) return false;
  if (c.tag && c.tag !== "*" && c.tag !== el.tag) return false;
  if (c.ids.some(id => !el.ids.has(id))) return false;
  if (c.classes.some(k => !el.classes.has(k))) return false;
  if (c.pseudos.some(p => /^:host\b/.test(p))) return false;   // :host 配的是宿主，下面另外整条禁掉
  return true;
}
const withoutPe = c => ({ ...c, pe: "" });
const eachSel = fn => { for (const r of RULES) for (const sel of splitTop(r.sel)) fn(r, sel, parseCompound(lastCompound(sel))); };
const where = (r, sel) => (r.at ? `${r.at} 里的 ` : "") + sel;

test("宿主还在右下角 12px、层级不变（面板没挪）〔改坏：把 right:12px 改成 24px〕", () => {
  assert.ok(UI.includes("host.style.cssText = 'position:fixed;z-index:2147483646;right:12px;bottom:12px;';"), "宿主那一行变了");
});

test(".box 宽 380、最高那个算式、.5px 边框不变，不加全局 box-sizing（面板没变大）〔改坏：width:380px 改成 400px〕", () => {
  const box = rulesFor(".box");
  assert.equal(box.length, 1, ".box 只该有一条规则");
  assert.ok(box[0].body.includes("width:380px;max-height:min(64vh,max(44px,calc(100vh - var(--fsa-y,0px) - 2px)));display:flex;flex-direction:column;overflow:hidden;"), ".box 的宽 / 最高 / 排法变了");
  const d = decls(box[0].body);
  assert.match(d.border, /^\.5px solid /, ".box 的边框不是 .5px 了（最小化以后的高、宽都会变）");
  for (const p of ["height", "min-height", "min-width", "padding", "box-sizing", "margin", "position", "zoom", "transform"]) assert.equal(d[p], undefined, `.box 不该有 ${p}`);
  for (const r of RULES) {
    const sels = r.sel.split(",").map(s => s.trim());
    assert.ok(!sels.some(s => s === "*" || /(^|\s)\*(::?[a-z-]+)*$/.test(s) || s === ":host"), `不许有全局规则：${r.sel}`);
    if (sels.some(s => /\.box(\.[a-z-]+)*$/.test(s)) && r.sel !== ".box") {
      const dd = decls(r.body);
      for (const p of ["width", "max-height", "height", "border", "border-width", "padding", "margin", "box-sizing"]) assert.equal(dd[p], undefined, `${r.sel} 改了 .box 的 ${p}`);
    }
  }
});

test("最小化以后只剩标题条，标题条固定 42px 高〔改坏：.hd 的 height 改成 44px〕", () => {
  assert.equal(prop(".min .bd", "display"), "none");
  const hd = rulesFor(".hd").map(r => decls(r.body));
  const merged = Object.assign({}, ...hd);
  assert.equal(merged.height, "42px", "标题条不是 42px 高了（最小化以后的大小会变）");
  assert.equal(merged["box-sizing"], "border-box");
  assert.equal(merged.flex, "none");
  for (const r of RULES) {
    if (r.sel === ".hd") continue;
    if (r.sel.split(",").some(s => /\.hd\s*$/.test(s.trim()))) {
      const dd = decls(r.body);
      for (const p of ["height", "min-height", "max-height", "padding", "border", "box-sizing"]) assert.equal(dd[p], undefined, `${r.sel} 改了标题条的 ${p}`);
    }
  }
  // 标题条里的东西都不高过 22px（42 - 上下各 10）：图标、两个圆按钮、语言开关（1+2+16+2+1）
  assert.equal(prop(".icon", "height"), "22px");
  assert.equal(prop(".icobtn", "height"), "22px");
  assert.equal(prop(".lang button", "height"), "16px");
  assert.equal(prop(".lang", "padding"), "2px");
  assert.match(prop(".lang", "border"), /^1px /);
});

test("模板里的 id 一个不少（脚本、闪购助手后台、测试都按 id 找）〔改坏：把 id=\"run\" 改掉〕", () => {
  const ids = [...TEMPLATE.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]).sort();
  const want = ["apAll", "apBox", "apCard", "apClear", "apDot", "apHint", "apHintRow", "apMore", "apNeed", "apNote", "apSum", "apSumT", "apTbl", "apTil", "ask", "c_allRounds", "c_countdownSec",
    "c_def", "c_durationMin", "c_intervalSec", "c_msg", "c_perRound", "c_reset", "c_tmp", "cfgBox", "cfgEdit", "cfgSum", "clk", "cold", "coldAll", "coldAllN", "coldAllOff", "coldAllOn",
    "coldMore", "coldMoreBtn", "coldRow", "coldSt", "cutBox", "cutClr", "cutEdit", "cutIn", "cutMsg", "cutSet", "cutSum", "gwMore", "gwMoreBtn", "gwNow", "gwOn", "gwRead", "gwSt", "gwTbl", "home", "jos", "laNote", "lang", "leader", "leaderMsg",
    "leaderNote", "loadAll", "log", "logLast", "min", "mode", "pcount", "run", "setMore", "setMoreBtn", "st", "tbl", "topnDec", "topnInc", "topnV", "why"].sort();
  assert.deepEqual(ids, want);
});

test("问题框：批准在前（在左）、不批准在后，中英文都是；点下去走的两条路不变〔改坏：把两颗按钮换个位置〕", () => {
  const body = fnBody("renderApprovals");
  const line = body.split("\n").find(l => l.includes("bs.innerHTML = "));
  assert.ok(line, "找不到画两颗按钮的那一行");
  const [en, zh] = line.split(" : ");
  const order = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b); assert.ok(i >= 0 && j >= 0, `找不到 ${a} / ${b}`); return i < j; };
  assert.ok(order(en, 'data-ok="1">Approve</button>', 'data-ok="0">Don’t Approve</button>'), "英文：批准不在前面了");
  assert.ok(order(zh, 'data-ok="1">批准</button>', 'data-ok="0">不批准</button>'), "中文：批准不在前面了");
  for (const r of RULES) if (/\.btns|\.tint|button/.test(r.sel)) assert.ok(!/row-reverse|column-reverse|(^|;)\s*order\s*:/.test(r.body) || r.sel === ".ask .btns", `${r.sel} 会把两颗按钮的次序倒过来`);
  assert.ok(!/reverse/.test(decls(rulesFor(".ask .btns")[0].body)["flex-direction"] || ""), "问题框的按钮排反了");
  // 选择器里带 .tint / .gray / .btns / button / .primary / .ask 的所有规则（不管写在哪个 @media 里）都不许把按钮藏起来或点不到
  // （没有问题时整个 .ask 空着就收起来：.ask:empty 不算）
  for (const r of RULES) if (/\.tint|\.gray|\.btns|button|\.primary|\.ask/.test(r.sel) && !/:empty/.test(r.sel)) assert.ok(!/pointer-events:\s*none|display:\s*none|visibility:\s*hidden|opacity:\s*0(?![.\d])/.test(r.body), `${r.sel} 把问题框里的按钮藏起来或点不到了`);
  assert.ok(SRC.includes("    if (b.dataset.ok === '1') approveFps([fp], 'panel', ''); else rejectAsk(fp, 'panel');\n"), "批准 / 不批准点下去走的路变了");
});

// 带 .btns / .tint / button / .ask / .primary 的规则不许用绝对 / 固定定位：否则能把「批准」叠到「不批准」上、点不到的地方变成批准
// （只在真页面里量得出来，所以在样式表里钉死）。白名单只留脚本里原来就有的；现在一条都没有。
const ABS_OK = {};
test("问题框和按钮的规则不许写 position:absolute / fixed（白名单只留原来就有的）〔改坏：给 .ask .btns .tint 写 position:absolute〕", () => {
  const bad = [];
  eachSel((r, sel, c) => {
    if (!/\.btns|\.tint|button|\.ask|\.primary/.test(sel)) return;
    if (c.pe) return;       // 伪元素（开关外扩的点击区、箭头之类）不是按钮本身，另有「不许藏、点击区上限」那几条管
    const pos = decls(r.body).position;
    if (pos && /^(absolute|fixed)\b/.test(pos) && !(where(r, sel) in ABS_OK)) bad.push(`${where(r, sel)} 写了 position:${pos}`);
  });
  assert.deepEqual(bad, [], "这些规则把按钮或问题框画成了绝对 / 固定定位，可能叠到别的按钮上、点歪");
});

test("「开始 / 停止 / 继续」那颗按钮：点下去的三条路不变，样子只靠类名〔改坏：把 stop('panel') 换掉〕", () => {
  assert.ok(SRC.includes(`  ui.$('#run').onclick = () => {
    userGestureSetup();
    if (!S.running) { cmdNote('start', 'accepted', 'panel'); startWithReload(); }
    else if (S.paused) { cmdNote('resume', 'accepted', 'panel'); resume(); }
    else { cmdNote('stop', 'accepted', 'panel'); stop('panel'); }
  };`), "#run 点下去的三条路（开始 / 继续 / 停止）变了：这一段在 SRC 里要逐字在");
  const body = fnBody("renderPanel");
  assert.ok(body.includes("run.textContent = !S.running ? '▶ 开始' : S.paused ? '▶ 继续' : '⏸ 停止';"), "按钮上的字变了（中控、日志、说明都按这几个字）");
  assert.ok(body.includes("run.classList.toggle('stop', S.running && !S.paused);"));
  assert.ok(body.includes("run.classList.toggle('go', !S.running);"));
  // 开始是绿色实心；停止、继续墨色；等批准时停止退成描边（问题框里的批准才是最重的）；任何时候都看得见、点得到
  assert.equal(prop(".primary.go", "background"), "var(--on)");
  assert.equal(prop(".primary", "background"), "var(--ink)");
  assert.equal(prop(".alert .primary.stop", "background"), "transparent");
  for (const r of RULES) if (/\.primary/.test(r.sel)) assert.ok(!/display:\s*none|visibility:\s*hidden|pointer-events:\s*none|opacity:\s*0/.test(r.body), `${r.sel} 把主按钮藏起来了`);
});

test("开关：画出来 36×20，但能点到的地方不比改前的 42×25 小；字在开关左边；禁用的开关不写字、不接事件〔改坏：把 .sw::before 的 pointer-events 或 height 改掉〕", () => {
  const sw = Object.assign({}, ...rulesFor(".sw").map(r => decls(r.body)));
  assert.equal(sw.width, "36px");
  assert.equal(sw.height, "20px");
  const b = decls(rulesFor(".sw::before")[0].body);
  assert.notEqual(b["pointer-events"], "none", "开关外扩的点击区被关掉了");
  assert.equal(b.position, "absolute");
  assert.equal(b["font-size"], "12px");
  // 点击区 = 伪元素：上下各比开关多 3px（开关边框 1px，top 从内边量），右边多 3px；高 ≥ 25
  const px = s => parseFloat(String(s).replace("px", ""));
  assert.ok(px(b.height) >= 25, `点击区高 ${b.height} 不到 25`);
  assert.ok(-px(b.top) - 1 >= 2.5 && -px(b.top) - 1 + px(b.height) - 20 >= 2.5, "点击区上下没盖住开关");   // 向上多出 -top-1，向下多出 height-20-(-top-1)
  assert.ok(-px(b.right) - 1 >= 2.5, "点击区右边没盖住开关外面");
  // 字右边缘仍在开关左边 8px：padding-right = 内边宽(100%) + 右多出的 4px + 8px
  assert.equal(b["padding-right"], "calc(100% + 12px)", "字的位置挪了");
  assert.equal(prop(".sw:disabled::before", "content"), '""');
  assert.equal(prop(".sw:disabled::before", "pointer-events"), "none", "禁用的开关不该接事件");
  assert.equal(prop(".en .sw:disabled::before", "content"), '""');
});

test("商品名两行写全，不省略〔改坏：#tbl td.t 改回 nowrap〕", () => {
  const t = Object.assign({}, ...rulesFor("#tbl td.t").map(r => decls(r.body)));
  assert.equal(t["white-space"], "normal");
  assert.notEqual(t["text-overflow"], "ellipsis");
  assert.equal(t.overflow, "visible");
});

test("Giveaway 状态行：名字放不下就在原行省略，不折到第二行，前面几段不被挤窄〔改坏：#gwSt 改回 flex-wrap:wrap〕", () => {
  const d = sel => Object.assign({}, ...rulesFor(sel).map(r => decls(r.body)));
  assert.equal(d("#gwSt")["flex-wrap"], "nowrap");
  for (const s of ["#gwSt>.chip", "#gwSt>.muted"]) assert.equal(d(s).flex, "none", s);
  const n = d(".gwn");
  assert.deepEqual([n.flex, n["min-width"], n.overflow, n["text-overflow"], n["white-space"]], ["0 1 auto", "0", "hidden", "ellipsis", "nowrap"]);
});

// ── 颜色 ──
const hex = h => { h = h.replace("#", ""); if (h.length === 3) h = [...h].map(c => c + c).join(""); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const lum = rgb => { const c = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const x = lum(hex(a)), y = lum(hex(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const TOK = Object.fromEntries([...rulesFor(".box")[0].body.matchAll(/--([a-z0-9]+):([^;]+)/g)].map(m => [m[1], m[2].trim()]));

test("颜色只有三种意思：没有蓝、红、橙，彩色只有绿（在运行）和黄（要人处理）〔改坏：加一条 color:#007aff〕", () => {
  const allowed = new Set(["#fff", "#f5f5f5", "#8a8a8a", "#0d0d0d", "#595959", "#6b6b6b", "#12813f", "#9a6200"]);
  for (const m of STYLE.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) assert.ok(allowed.has(m[0].toLowerCase()), `样式里出现了不在色板里的颜色 ${m[0]}`);
  for (const m of STYLE.matchAll(/rgba?\(([^)]*)\)/g)) { const [r, g, b] = m[1].split(",").map(s => parseFloat(s)); assert.ok(r === g && g === b, `样式里出现了带颜色的 ${m[0]}`); }
  assert.ok(!/\b(red|blue|orange|green|yellow|purple)\b/.test(STYLE.replace(/\/\*[\s\S]*?\*\//g, "")), "样式里有颜色名");
});

test("颜色的意思：运行中绿；等批准、暂停、没在工作、已停、要人处理的提示都是黄；未开始空心〔改坏：暂停的灯改成 var(--on)〕", () => {
  assert.equal(TOK.on, "#12813f");
  assert.equal(TOK.attn, "#9a6200");
  assert.equal(prop(".pill.run::before", "background"), "var(--on)");
  assert.equal(prop(".pill.obs::before", "background"), "var(--on)");
  for (const s of [".pill.pause::before", ".pill.warn::before", ".alert .pill.run::before", ".alert .pill.obs::before"]) assert.equal(prop(s, "background"), "var(--attn)", s);
  for (const s of [".pill.pause", ".pill.warn", ".alert .pill.run"]) assert.equal(prop(s, "color"), "var(--attn)", s);
  assert.match(prop(".pill::before", "border"), /solid var\(--text2\)/, "未开始不是空心灯");
  assert.equal(prop(".pill::before", "background"), undefined);
  assert.match(prop(".box.alert", "box-shadow"), /^0 0 0 2px var\(--attn\)/, "等批准 / 暂停的面板边不是黄的");
  assert.equal(prop(".why.bad", "color"), "var(--attn)");
  assert.equal(prop(".wr.hot .wdot", "background"), "var(--attn)");
  assert.match(prop(".wdot", "border"), /solid var\(--text2\)/, "只是提示的那几行不是空心灯");
  assert.equal(prop(".wdot", "background"), undefined);
  assert.equal(prop(".c-stop", "color"), "var(--attn)");
  assert.equal(prop(".c-stop::before", "background"), "var(--attn)");
  assert.equal(prop(".c-live::before", "background"), "var(--on)");
  assert.equal(prop(".ask .h", "color"), "var(--attn)");
  assert.equal(prop(".ask .h::before", "background"), "var(--attn)");
  assert.equal(prop(".dot.need", "background"), "var(--attn)");
  assert.equal(prop(".dot.ok", "background"), "var(--on)");
  assert.equal(prop(".warn", "color"), "var(--attn)");
  // 渲染函数里状态那几个类名还是原来那几个：样子全靠它们
  const body = fnBody("renderPanel");
  assert.ok(body.includes("st.className = 'pill ' + (S.paused ? 'pause' : S.running ? (S.mode === 'live' ? 'run' : 'obs') : '');"));
  assert.ok(body.includes("st.classList.toggle('warn', S.running && !S.paused && (!S.buyNow || !S.listOk));"));
  assert.ok(body.includes("ui.$('.box').classList.toggle('alert', !!S.paused || [...asks.values()].some(a => !apValid(a.fp)));"));
});

test("字对底 4.5:1、控件边和灯 3:1；固定浅色，不用毛玻璃、color-mix、容器查询，不新加 :has〔改坏：--text2 改成 #999〕", () => {
  const surf = TOK.surface, raised = TOK.raised;
  for (const fg of ["text", "text2", "text3", "attn", "on"]) for (const bg of [surf, raised]) assert.ok(ratio(TOK[fg], bg) >= 4.5, `--${fg} 对 ${bg} 只有 ${ratio(TOK[fg], bg).toFixed(2)}:1`);
  assert.ok(ratio("#ffffff", TOK.on) >= 4.5, "开始按钮上的白字不够 4.5:1");
  assert.ok(ratio("#ffffff", TOK.ink) >= 4.5);
  for (const bg of [surf, raised]) assert.ok(ratio(TOK.line, bg) >= 3, `控件边 --line 对 ${bg} 不到 3:1`);
  assert.equal(decls(rulesFor(".box")[0].body)["color-scheme"], "light");
  assert.equal(decls(rulesFor(".box")[0].body)["font-variant-emoji"], "text", "字形要当文字画（不出彩色 emoji）");
  assert.ok(!/backdrop-filter|color-mix\(|@container|prefers-color-scheme/.test(STYLE));
  assert.equal((STYLE.match(/:has\(/g) || []).length, 0, ":has 一条都不许有（原来那两条「直接跳模式下不需要」挪进了详情）");
});

// ── 英文表：C8–C18 ──
const CATALOG = between(SRC, "/* EN-CORE BEGIN */", "/* EN-CATALOG END */");
const toEn = new Function(`${CATALOG}\nreturn makeToEn(EN_TEXT, EN_PAT);`)();

test("英文表 C9–C18：按钮、标题、设置行名是 Title Case，弯撇号；引用它们的整句跟着用同样的大小写〔改坏：Read List 改回 Read list〕", () => {
  const want = { "加载全部商品": "Load All", "读取列表": "Read List", "清空批准": "Clear Approvals", "今天都批准": "Approve All for Today", "续开设置": "Restart Settings",
    "重新设置用": "Re-Setup Values", "临时使用": "Use for Now", "保存为默认": "Save as Default", "截止时间": "Cut-Off Time", "不批准": "Don’t Approve" };
  // 12-24 换了名称的几处(上面的旧名留着,日志里还在用)
  Object.assign(want, { "加载全部": "Load All", "闪购参数": "Flash Sale Values", "存为默认": "Save as Default", "自动发布": "Auto-Publish", "自动发布 Giveaway": "Auto-Publish Giveaways", "详情:续开设置": "Details: Restart Settings" });
  for (const [zh, en] of Object.entries(want)) assert.equal(toEn(zh), en, zh);
  assert.equal(toEn("闪购"), "Auto-Restart", "面板标题和提示条里的行名同一种大小写");
  assert.ok(fnBody("renderApprovals").includes("zhEn('全部批准', 'Approve All')"));
  // 引用按钮名的整句跟着改（合并单 2c：和按钮上的字大小写一致）
  assert.equal(toEn("列表还没读到:点「读取列表」,或者自己打开一次 Giveaway 面板"), 'List not read yet: click "Read List" or open the Giveaway panel once yourself');
  assert.equal(toEn("⏰ 已清除截止时间"), "⏰ Cut-Off Time cleared");
  // 引用按钮名的 14 句（合并单 2c）全部钉住：新写法都在表里，旧大小写一处都不许回来
  const CAT = CATALOG.replace(/\\"/g, '"');   // 字表里有的句子把引号写成 \"
  const quoted14 = [
    "with the Re-Setup Values, then clicks Start", "Approves everything listed above (the Re-Setup Values,", "and sets them up with the Re-Setup Values.",
    'Click "Load All" first so every product', "Approve everything listed above (these Re-Setup Values,", "⏰ Cut-Off Time cleared",
    'click "Read List" again later', 'click "Read List" or open the Giveaway panel', 'Don’t Approve: "Set up no-sale products"',
    'after you click "Approve All for Today" in the panel', "Re-Setup Values ${g.a}/${g.p}", 'click "Load All")',
    'in "Restart Settings" if needed', 'using the "Re-Setup Values";'];
  for (const frag of quoted14) assert.ok(CAT.includes(frag), "英文表里没有这句：" + frag);
  const oldCase = CAT.match(/Re-setup [Vv]alues|"Read list"|Cut-off [Tt]ime cleared|"Load all(?: products)?"|"Restart settings"|"Approve all for [Tt]oday"|Don['’]t approve/g);
  assert.equal(oldCase, null, "引用按钮名的句子又用回了旧大小写：" + oldCase);
});

test("C8：问题框标题去掉 🙋（灯画在样式里），切英文时照样翻；日志那句带 🙋 的一字不变〔改坏：把正则改回只认带 🙋 的〕", () => {
  const body = fnBody("renderApprovals");
  assert.ok(body.includes("const v = askEls(a);") && SRC.includes("mkEl('div', 'h', [v.q])"), "问题框的标题不是直接写问题了（字逐句钉在 flash-panel-warn.test.mjs）");
  assert.ok(!/🙋/.test(body.split("\n").filter(l => !l.trim().startsWith("//")).map(l => l.replace(/\/\/.*$/, "")).join("\n")), "renderApprovals 里还画 🙋");
  assert.equal(toEn("要你批准:自动点 Start"), `Approval needed: ${toEn("自动点 Start")}`, "不带 🙋 的标题切英文时翻不出来");
  assert.equal(toEn("🙋 要你批准:自动点 Start"), `🙋 Approval needed: ${toEn("自动点 Start")}`, "带 🙋 的照旧翻成带 🙋 的");
  const log = "🙋 要你批准:续开用的数字。在闪购面板上点「批准」;批准之前这件事先不做,别的照常";
  assert.match(toEn(log), /^🙋 Approval needed: .*\. Click "Approve" on the Flash Sale panel; until you approve, only this waits and everything else keeps running$/);
  // 脚本回头读日志认的是 🙋 开头，日志那句照旧写 🙋
  assert.ok(SRC.includes("alarm(`🙋 要你批准:${a.desc}"));
  assert.ok(SRC.includes("if (txt.startsWith('🙋')) continue;"));
});

test("界面文案精简定稿：面板上新写的句子，英文逐字整句钉住〔改坏：改掉 EN 表里任意一句〕", () => {
  const set = "总库存 999 · 每轮 5 · 倒计时 10 秒 · 时长 10 分钟 · 轮间 30 秒";
  const setEn = "All rounds 999 · per round 5 · countdown 10 s · duration 10 min · between rounds 30 s";
  const off = '"Set up products with no rounds set"';
  const rows = [
    ["开始会先刷新页面,之后停了的闪购会自动续开。最前面 1 个和没打勾的不碰。", "Start reloads the page, then restarts flash sales that have stopped. The first one and unticked products are left alone."],
    ["开始会先刷新页面,之后停了的闪购会自动续开。没打勾的不碰。截止时间 今天 23:00 已经过了,开始时会清掉。", "Start reloads the page, then restarts flash sales that have stopped. Unticked products are left alone. The cut-off time (today 23:00) has passed and will be cleared when you start."],
    ["打了勾、带灰色 ⚡、还没设轮次的商品也设上闪购,开播后自动点 Start。每天要你批准一次", "Also sets up ticked products that show a grey ⚡ but have no rounds set, and clicks Start once you're live. Needs your approval once a day"],
    ["只管已经加载出来的商品要不要设闪购,先点「加载全部商品」。设过的、你单独取消过勾的都不动", 'Only covers products that are already loaded, so click "Load All" first. Ones already set up, and ones you unticked yourself, stay as they are'],
    ["按列表顺序数,置顶的算第 1 个。这几个停了也不续开;0 就是都自动开", "Counted in list order, with a pinned product first. These aren't restarted when they stop. 0 means every product is automatic"],
    ["把商品列表翻一遍,全部加载出来。不点任何东西,你一碰页面就停", "Scrolls through the list to load every product. It clicks nothing and stops if you touch the page"],
    ["到点后闪购和 Giveaway 都不再开新的,在跑的照常跑完。0 点到 6 点算今晚的", "After this time, no new flash sales or giveaways start, and running ones finish as usual. Midnight to 6:00 counts as tonight"],
    ["一次批准下面这些。批准后在「详情」里看什么时候失效", 'Approves everything listed below at once. After that, "Details" shows when it expires'],
    ["批准只对这个账号有效,换了账号要重新批准", "Approvals only cover this account. Switching accounts means approving again"],
    ["这个标签页读不到账号。最好到读得到账号的标签页里批准", "This tab can't read the account. It's better to approve from a tab that can"],
    [`给打了勾、带 ⚡、没设轮次的商品设闪购,现在看到 3 个,还有 2 个没看清有没有 ⚡,有的也会设。数字:${set}。库存不够就按库存填;价格用窗口里带好的,闪购不核价。开播后自动点 Start,已经设好的 4 个也会点,弹出的确认框没批准过会先问你。最前面 2 个和没打勾的不碰。不批准的话「没设轮次的也设上」会关掉,停了的闪购照常续开`,
      `Set up flash sales for ticked products with ⚡ and no rounds set: 3 in sight (plus 2 not checked for ⚡ yet, included if they have it). Values: ${setEn}. If stock is short, the available stock is used. Prices come from the setup window, and Flash Sale doesn't check them. Start is clicked automatically once you're live (including the 4 already set up), and you'll be asked first about any confirmation you haven't approved. The first 2 and unticked products are left alone. If you don't approve, ${off} turns off and stopped flash sales still restart`],
    [`给打了勾、带 ⚡、没设轮次的商品设闪购,现在看到 3 个。数字:${set}。库存不够就按库存填;价格用窗口里带好的,闪购不核价。开播后自动点 Start,弹出的确认框没批准过会先问你。没打勾的不碰。不批准的话「没设轮次的也设上」会关掉,停了的闪购照常续开`,
      `Set up flash sales for ticked products with ⚡ and no rounds set: 3 in sight. Values: ${setEn}. If stock is short, the available stock is used. Prices come from the setup window, and Flash Sale doesn't check them. Start is clicked automatically once you're live, and you'll be asked first about any confirmation you haven't approved. Unticked products are left alone. If you don't approve, ${off} turns off and stopped flash sales still restart`],
    [`Cup:${set}。库存不够就按库存填;价格用设置窗口里带好的,闪购不核价`, `Cup: ${setEn}. If stock is short, the available stock is used. Prices come from the setup window, and Flash Sale doesn't check them`],
    ["Cup(序号 7) $5 x 10。批准后会自动点 Start,观众马上能看到这个价格和数量。以后准备好的也会自动点,最前面 2 个和没打勾的除外", "Cup (#7) $5 x 10. Once approved, Start is clicked for you and viewers see this price and quantity right away. Later ones that are ready start automatically too, except the first 2 and unticked products"],
    ["Cup(评论口令:hi) · 1 个中奖 · 时长 5 分钟 · 还剩 3 份。发出去不能取消,观众马上看到。批准后,勾着的时候会一份接一份自动发", "Cup (Comment keyword: hi) · 1 winner · duration 5 min · 3 left. It can't be canceled once it's out, and viewers see it right away. Once approved, this batch keeps publishing one after another while it's ticked"],
    ["Cup · 中奖人数还没读到(发之前会再问) · 时长 5 分钟。发出去不能取消,观众马上看到。批准后,勾着的时候会一份接一份自动发", "Cup · winner count not read yet (you'll be asked again before publishing) · duration 5 min. It can't be canceled once it's out, and viewers see it right away. Once approved, this batch keeps publishing one after another while it's ticked"],
    ["以前的批准失效了。再批准一次,就会自动点 Start 和「OK」,闪购马上开始(Cup)", 'Your earlier approval no longer applies. Approve again and Start and "OK" are clicked for you, so the flash sale starts right away (Cup)'],
    ["商品列表一直加载不出来,续不了。点「停止」再点「开始」,页面会刷新", 'The product list won\'t load, so nothing can restart. Click "⏸ Stop", then "▶ Start" (this reloads the page)'],
    ["商品列表出错了。关掉开着的弹窗或 Giveaway 面板,停手几秒会自动重试,也可以自己点页面上的 Retry", "The product list shows an error. Close any open pop-up or Giveaway panel and leave the page alone for a few seconds to retry, or click Retry on the page yourself"],
    ["页面停了 1 分钟,自动续开也停了,要继续点「▶ 开始」", 'The page stalled for 1 minute, so auto-restart stopped. Click "▶ Start" to continue'],
    ["上次的运行 9 分钟前就断了,没有自动接着开,要继续点「▶ 开始」", 'The last run broke off 9 minutes ago and wasn\'t resumed. Click "▶ Start" to continue'],
    ["9 分钟没看到有闪购在跑,自动续开停了,下一场点「▶ 开始」", 'No flash sale seen running for 9 minutes, so auto-restart stopped. Click "▶ Start" for the next stream'],
    ["开始 9 分钟了一直没看到闪购,自动续开停了,要继续点「▶ 开始」", 'No flash sale seen in the 9 minutes since the start, so auto-restart stopped. Click "▶ Start" to continue'],
    ["已经开了 1 小时,自动续开停了,要继续点「▶ 开始」", 'It has been running for 1 hour, so auto-restart stopped. Click "▶ Start" to continue'],
    ["过了早上 6 点,自动续开停了,要继续点「▶ 开始」", 'It\'s past 6:00, so auto-restart stopped. Click "▶ Start" to continue'],
    ["换了 TikTok 账号,自动续开停了,要继续点「▶ 开始」", 'The TikTok account changed, so auto-restart stopped. Click "▶ Start" to continue'],
    ["页面停了 9 分钟,自动续开也停了,要继续点「▶ 开始」。开播前设好的 2 个还留在 TikTok 上(待开始);点「▶ 开始」以后,开播时脚本会接着点它们的 Start", 'The page stalled for 9 minutes, so auto-restart stopped. Click "▶ Start" to continue. ' + toEn("开播前设好的 2 个还留在 TikTok 上(待开始);点「▶ 开始」以后,开播时脚本会接着点它们的 Start")],
    ["还没读到列表,点「读取列表」", 'List not read yet. Click "Read List"'],
    ["没设轮次的商品先不设了:库存显示为 0。停了的闪购照常续开,设好的 2 个照样会点 Start。要接着设,把「没设轮次的也设上」关掉再打开。细节在日志里", `Not setting up more products with no rounds set: stock shows 0. Stopped flash sales still restart, and the 2 already set up will still be started. To continue, turn ${off} off and on. Details are in the log`],
    ["设好的闪购连着 3 个没点上 Start,先不点了,还有 2 个设好的没点。自己点 Start,或者把「没设轮次的也设上」关掉再打开。原因在日志里", `Start couldn't be clicked on 3 flash sales in a row, so it stopped trying, with 2 more set up but not started. Click Start yourself, or turn ${off} off and on. The reason is in the log`],
    ["Cup: 没货,设置窗口没关掉。点右上角 × 关掉(问 Discard 就点 Discard),不然别的也续不了", "Cup: No stock, and its setup window is still open. Close it with × (choose Discard if asked), or nothing else can restart"],
    ["✋ Cup: 没货,设置窗口没关掉。点右上角 × 关掉(问 Discard 就点 Discard),不然别的也续不了", "✋ Cup: No stock, and its setup window is still open. Close it with × (choose Discard if asked), or nothing else can restart"],
    ["✋ Cup: 设置窗口留给你了,还没提交。改好点 Set up,不要就点右上角 × 关掉。关掉前别的也不续", "✋ Cup: The setup window is left to you, and nothing was submitted. Click Set up when it's right, or close it with ×. Nothing else restarts until it's closed"],
    ["Cup: 点了 Set up,窗口没关(「no」),可能已经提交了,看一下。窗口关掉前别的续开和 Start 都等着。5 分钟内不再碰这个商品", 'Cup: Clicked Set up, but the window is still open ("no"). It may have been submitted, so take a look. Other restarts and Starts wait until it\'s closed. This product is left alone for 5 minutes'],
    ["🔎 搜索框清不掉,列表可能只显示「Cup」一个商品。点搜索框右边的 ⊗ 清空", '🔎 Can\'t clear the search box, so the list may show only "Cup". Click ⊗ at the right of the search box'],
    ["Cup的轮间倒计时提前 1 秒停了,不再自动续它。要续就在面板里重新勾上", "Cup: stopped 1 second early (during the countdown between rounds), so it won't restart automatically. Tick it again on the panel to continue"],
    ["Cup提前 9 秒停了,不再自动续它。要续就在面板里重新勾上", "Cup: stopped 9 seconds early, so it won't restart automatically. Tick it again on the panel to continue"],
    ["Cup: 设好了,但没点上 Start,自己点一下", "Cup: Set up, but Start wasn't clicked. Click it yourself"],
    ["Cup: 设好了,但它现在排在最前面第 1 个(前 2 个不自动开),Start 留给你点", "Cup: Set up, but now it is number 1 from the top (the first 2 are left alone), so Start is left to you"],
    ["出现验证码,已暂停。做完点「继续」", 'Paused for a CAPTCHA. Solve it, then click "▶ Resume"'],
    ["你没批准重新设置闪购,已暂停。没问题就点「继续」,会再问你一次", 'Paused because you didn\'t approve restarting flash sales. If all is well, click "▶ Resume" and you\'ll be asked again'],
    ["商品列表不在 Buy now 标签页,续不了。切回 Buy now 就好", "The product list isn't on the Buy now tab, so nothing can restart. Switch back to Buy now"],
    ["30 秒内找不到商品列表,续不了。去看一下 LIVE Manager 页面", "No product list found for 30 seconds, so nothing can restart. Check the LIVE Manager page"],
    ["✋ 页面上有个弹窗「Hi」,点掉或确认以后闪购才会继续", '✋ A pop-up is open on the page ("Hi"). Close or confirm it so Flash Sale can continue'],
    ["设好的 1 个还没点 Start,「没设轮次的也设上」关着。打开它(批准过才会点),或者自己点 Start", `1 already set up still needs Start, and ${off} is off. Turn it on (it only clicks once approved) or click Start yourself`],
    ["Cup: 开播 3 分钟了还没点上 Start,看一下。会接着等", "Cup: 3 minutes into the LIVE and Start still hasn't been clicked. Take a look. It will keep waiting"],
    ["开播前设好的闪购有的在卡片上看不到了,不会自动重设。是哪几个看日志", "Some flash sales set up before the LIVE are no longer on their cards and won't be set up again. The log lists them"],
    ["刚设好的 2 个 3 分钟了还没在列表里看到,先不设新的。看看列表加载出来没有", "2 just set up haven't shown up in the list for 3 minutes, so no new ones are being set up. Check that the list has loaded"],
    ["Cup: 点了两次 Start 都没成,先跳过,自己点一下", "Cup: Start failed twice, so it's skipped for now. Click it yourself"],
    ["发 Giveaway 时平台弹出了「No」,关不掉。请手动关掉,不然 Giveaway 和闪购都等着", 'The platform showed "No" while a giveaway was being published, and it won\'t close. Close it yourself, or giveaways and flash sales both wait'],
    ["勾选的 Giveaway 都发完了。勾选别的就会接着发", "All ticked giveaways have been published. Tick others to keep going"],
    ["勾选的 Giveaway 现在发不了(奖品失效或 Publish 点不了),5 分钟后再试", "The ticked giveaways can't be published right now (prize invalid or Publish can't be clicked). Trying again in 5 minutes"],
    ["勾选的 Giveaway 现在都发不了,平台刚拒过,过几分钟再试", "None of the ticked giveaways can be published right now, and the platform just refused at least one. Trying again in a few minutes"],
    ["Cup: 平台连着 3 次说它已经在闪购中,看一下这个商品", "Cup: The platform said it's already in a flash sale 3 times in a row. Take a look at this product"],
    ["Cup: 平台连着 3 次说它有冲突的闪购,可是搜出来没有在进行的,看一下这个商品", "Cup: The platform reported a conflicting flash sale 3 times in a row, but a search shows none running. Take a look at this product"],
    ["搜索框里还留着商品 ID「12」,列表只显示这一个商品。点搜索框右边的 ⊗ 清空,或者把光标移出搜索框、几秒别碰列表,会自动清掉", 'The search box still has product ID "12", so the list shows only that product. Click ⊗ at the right of the search box, or move the cursor out of it and leave the list alone for a few seconds, and it clears itself'],
    ["不会给它设闪购,要设就勾上。以后它有了闪购,照常自动开", "It won't be set up. Tick it if you want that. If it gets a flash sale later, it still starts automatically"],
    ["还没设轮次,轮到它时会自动设上。不想设就取消勾选", "No rounds set yet. It will be set up when its turn comes. Untick it to prevent that"],
    ["逐屏翻:每张卡片都看一遍;直接跳:只去可能停了的商品", "Scroll through: checks every card. Jump: goes only to products that may have stopped"],
    ["有商品停了就先跳过去处理,再回到原位置接着翻", "When a product stops, jumps to it first, then returns to where it left off"],
    ["Giveaway 面板开着,关掉它才能发下一场", "The Giveaway panel is open. Close it so the next one can go out"],
    ["Giveaway 连续 3 次没发出去,自动发已关掉,请看一下", "Giveaways failed 3 times in a row, so auto-publish was turned off. Have a look"],
    ["🎁 Cup:平台拒了,先发别的,5 分钟后再试。看一下奖品", "🎁 Cup: the platform refused it. Publishing the others first and trying this one again in 5 minutes. Check the prize"],
    ["Cup: 确认框点了没反应,请手动点一下", "Cup: the confirmation didn't react to the click. Click it yourself"],
    ["🙋 要你批准:续开用的数字。在闪购面板上点「批准」,批准前这件事先不做", `🙋 Approval needed: ${toEn("续开用的数字")}. Click "Approve" on the Flash Sale panel. This waits until you do`],
  ];
  for (const [zh, en] of rows) assert.equal(toEn(zh), en, zh);
  assert.match(toEn("你没批准这个弹窗(「Hi」),已暂停。没问题就点「继续」"), /^Paused because you didn't approve this pop-up \("Hi"\)\. If all is well, click "▶ Resume"$/);
  // 旧版存下的暂停原因,升级后刷新还要画进黄框和日志:旧句照样整句翻得出来
  assert.equal(toEn("你没有批准续开弹窗(「Hi」),已暂停。确认没问题后点「继续」"), 'You didn\'t approve the restart pop-up ("Hi"), so the helper paused. If everything looks right, click "▶ Resume"');
  // 上面查的是手抄的中文。下面查脚本实际发出的就是这几句(去掉英文表再找,免得拿词典的键充数);写了几处的按处数钉
  const code = SRC.replace(CATALOG, "");
  const sent = [
    // 停下原因
    ["`页面停了 ${N} 分钟,自动续开也停了,要继续点「▶ 开始」`"],
    ["`上次的运行 ${N} 分钟前就断了,没有自动接着开,要继续点「▶ 开始」`"],
    ["`${N} 分钟没看到有闪购在跑,自动续开停了,下一场点「▶ 开始」`"],
    ["`开始 ${N} 分钟了一直没看到闪购,自动续开停了,要继续点「▶ 开始」`"],
    ["`已经开了 ${N} 小时,自动续开停了,要继续点「▶ 开始」`"],
    ["'过了早上 6 点,自动续开停了,要继续点「▶ 开始」'"],
    ["'换了 TikTok 账号,自动续开停了,要继续点「▶ 开始」'"],
    // 暂停原因
    ["pause('出现验证码,已暂停。做完点「继续」'", 8],
    ["pause('你没批准重新设置闪购,已暂停。没问题就点「继续」,会再问你一次'"],
    ["pause(`你没批准这个弹窗(「${a.desc.slice(0, 60)}」),已暂停。没问题就点「继续」`"],
    // 商品列表
    ["const LIST_ERR_ALARM = '商品列表一直加载不出来,续不了。点「停止」再点「开始」,页面会刷新';"],
    ["const LIST_ERR_HOLD = '商品列表出错了。关掉开着的弹窗或 Giveaway 面板,停手几秒会自动重试,也可以自己点页面上的 Retry';"],
    ["'商品列表不在 Buy now 标签页,续不了。切回 Buy now 就好' : '30 秒内找不到商品列表,续不了。去看一下 LIVE Manager 页面'"],
    // drawTick
    ["'将自动设置轮次,取消勾选可跳过' : '设置轮次后将自动开始,取消勾选可跳过'"],
    ["auto = '运行后将续开,取消勾选可跳过'"],
    ["auto = '取消勾选后不自动开始'"],
    ["'不自动设置轮次,勾选可开启。之后有闪购时仍自动开始'"],
    // 批准问题
    ["`给打了勾、带 ⚡、没设轮次的商品设闪购,现在看到 ${a} 个${b ? `,还有 ${b} 个没看清有没有 ⚡,有的也会设` : ''}。数字:${settingsText()}。库存不够就按库存填;价格用窗口里带好的,闪购不核价。开播后自动点 Start${m ? `,已经设好的 ${m} 个也会点` : ''},弹出的确认框没批准过会先问你。${topN() ? `最前面 ${topN()} 个和` : ''}没打勾的不碰。不批准的话「没设轮次的也设上」会关掉,停了的闪购照常续开`"],
    ["`${p.title.slice(0, 80)}:${settingsText()}。库存不够就按库存填;价格用设置窗口里带好的,闪购不核价`"],
    ["`${p.title.slice(0, 80)}(序号 ${badge ?? '?'})${line ? ' ' + line : ''}。批准后会自动点 Start,观众马上能看到这个价格和数量。`"],
    ["`以后准备好的也会自动点,${topN() ? `最前面 ${topN()} 个和` : ''}没打勾的除外`"],
    ["`以前的批准失效了。再批准一次,就会自动点 Start 和「OK」,闪购马上开始(${short(p.title)})`"],
    ["`${it.name}${it.comment ? `(评论口令:${it.comment})` : ''} · ${it.winners ? `${it.winners} 个中奖` : '中奖人数还没读到(发之前会再问)'} · 时长 ${it.mins} 分钟${it.count > 1 ? ` · 还剩 ${it.count} 份` : ''}。发出去不能取消,观众马上看到。批准后,勾着的时候会一份接一份自动发`"],
    ["alarm(`🙋 要你批准:${a.desc}${p ? `(${short(p.title)})` : ''}。在闪购面板上点「批准」,批准前这件事先不做`)"],
    // 警报
    ["alarm(`没设轮次的商品先不设了:${why}。停了的闪购照常续开${n ? `,设好的 ${n} 个照样会点 Start` : ''}。要接着设,把「没设轮次的也设上」关掉再打开。细节在日志里`)"],
    ["alarm(`设好的 ${n} 个还没点 Start,「没设轮次的也设上」关着。打开它(批准过才会点),或者自己点 Start`)"],
    ["alarm(`设好的闪购连着 ${C.startStreak} 个没点上 Start,先不点了${n ? `,还有 ${n} 个设好的没点` : ''}。自己点 Start,或者把「没设轮次的也设上」关掉再打开。原因在日志里`)"],
    ["alarm('开播前设好的闪购有的在卡片上看不到了,不会自动重设。是哪几个看日志')"],
    ["alarm(`刚设好的 ${coldUnseen().length} 个 ${Math.round(CFG.cold.confirmStallMs / 60e3)} 分钟了还没在列表里看到,先不设新的。看看列表加载出来没有`)"],
    ["设好了,但没点上 Start,自己点一下`"],
    ["alarm(`${L.name}: 没货,设置窗口没关掉。点右上角 × 关掉(问 Discard 就点 Discard),不然别的也续不了`)"],
    ["alarm(`${name}: 没货,设置窗口没关掉。点右上角 × 关掉(问 Discard 就点 Discard),不然别的也续不了`)", 2],
    ["alarm(`✋ ${L.name}: 设置窗口留给你了,还没提交。改好点 Set up,不要就点右上角 × 关掉。关掉前别的也不续`)"],
    ["alarm(`${name}: 点了 Set up,窗口没关${errs.length ? `(「${errs.join(' / ').slice(0, 120)}」)` : ''},可能已经提交了,看一下。${cold ? '窗口关掉前别的续开和 Start 都等着。' : ''}5 分钟内不再碰这个商品`)"],
    ["alarm(`🔎 搜索框清不掉,列表可能只显示「${ctx ? ctx.name : SR.value}」一个商品。点搜索框右边的 ⊗ 清空`)"],
    ["alarm(`搜索框里还留着商品 ID「${SR.value}」,列表只显示这一个商品。点搜索框右边的 ⊗ 清空,或者把光标移出搜索框、几秒别碰列表,会自动清掉`)"],
    ["alarm(`${n}${what}提前 ${earlyBy} 秒停了,不再自动续它。要续就在面板里重新勾上`)"],
    ["alarm(`${name}: 设好了,但它现在${topNote(hold)},Start 留给你点`)"],
    ["alarm(`✋ 页面上有个弹窗「${txt(m).slice(0, 60)}」,点掉或确认以后闪购才会继续`)"],
    ["确认框点了没反应,请手动点一下`", 2],
    ["开播 ${Math.round(CFG.cold.parkLateMs / 60e3)} 分钟了还没点上 Start,看一下。会接着等`"],
    ["点了两次 Start 都没成,先跳过,自己点一下`"],
    ["alarm(`发 Giveaway 时平台弹出了「${said.slice(0, 60)}」,关不掉。请手动关掉,不然 Giveaway 和闪购都等着`)"],
    ["alarm(left.length ? '勾选的 Giveaway 现在发不了(奖品失效或 Publish 点不了),5 分钟后再试' : '勾选的 Giveaway 都发完了。勾选别的就会接着发')"],
    ["alarm('勾选的 Giveaway 现在都发不了,平台刚拒过,过几分钟再试')"],
    ["alarm(`${name}: 平台连着 ${p.conflicts} 次说它已经在闪购中,看一下这个商品`)"],
    ["平台连着 ${p.srchClash} 次说它有冲突的闪购,可是搜出来没有在进行的,看一下这个商品`"],
    ["alarm('Giveaway 面板开着,关掉它才能发下一场')"],
    ["alarm(`Giveaway 连续 ${G.failures} 次没发出去,自动发已关掉,请看一下`)"],
    ["alarm(`🎁 ${name}:平台拒了,先发别的,${mins} 分钟后再试。看一下奖品`)"],
    // 面板上的说明和悬停提示
    ["zhEn('开始时会刷新页面', 'The page reloads on start')"],
    ["zhEn(`截止时间${cutZh} 已过,开始时清除`, `Cut-off time ${cutEn} has passed and clears on start`)"],
    ["<div>「自动设置轮次」适用于已勾选、带灰色 ⚡ 且未设置轮次的商品。</div>\n        <div>按「闪购参数」设置,开播后自动点 Start。每天需批准一次。</div>"],
    ["zhEn('「全选」和「全不选」仅作用于已加载的商品,已设置和单独取消勾选的不变。', '“Select All” and “Deselect All” apply to loaded products only. Ones already set up or unticked individually stay the same.')"],
    ["<div>「跳过前几个商品」从列表顶部数起,置顶商品为第 1 个。</div>\n        <div>跳过的商品停止后不续开,也不点 Start。0 表示不跳过。</div>"],
    ['title="仅滚动列表,不点击任何内容。操作页面时停止">加载全部</button>'],
    ['<div class="hint"><div>到点后不再开始新的闪购和 Giveaway,进行中的正常结束。</div><div>00:00–05:59 计入当晚。</div></div>'],
    ["zhEn('批准范围为所列全部项目,失效时间显示在各项右侧。', 'Covers every item listed. Each item shows when it expires.')"],
    ['清空批准</button></div>\n        <div class="hint">清空后所有操作需重新批准。</div>'],
    ["批准时间 ${curLang() === 'en' ? hhmmss(new Date(x.at)) : new Date(x.at).toLocaleTimeString()},失效时间 ${untilText(x.until)}`"],
    ["<div>检查方式「逐屏」查看每个商品,「跳转」仅查看可能已停止的商品。</div>"],
    ["<div>「优先处理已停止商品」会先跳到已停止的商品,处理后回到原位置。「检查方式」为「跳转」时不可用。</div>"],
    ["zhEn('列表未读取', 'List not read')"],
    ["`开播前设好的 ${n} 个还留在 TikTok 上(待开始);点「▶ 开始」以后,开播时脚本会接着点它们的 Start`"],
  ];
  for (const [frag, n = 1] of sent) assert.equal(code.split(frag).length - 1, n, "脚本里发出的这句变了：" + frag);
});

test("标题条的状态词和大按钮的字只靠英文表翻：每一个都逐字钉住，少一条英文界面就会露中文〔改坏：删掉英文表里「▶ 开始」或「观察模式」那条〕", () => {
  const want = {
    "已暂停": "Paused", "运行中": "Running", "观察模式": "Observe only", "未开始": "Not started",
    "▶ 开始": "▶ Start", "▶ 继续": "▶ Resume", "⏸ 停止": "⏸ Stop",
  };
  for (const [zh, en] of Object.entries(want)) assert.equal(toEn(zh), en, zh);
  // 上面这张表和 renderPanel 真正写上去的字一个不多、一个不少
  const body = fnBody("renderPanel"), shown = ["st.textContent = ", "run.textContent = "].flatMap(a => [...between(body, a, ";").matchAll(/'([^']*[\u4e00-\u9fff][^']*)'/g)].map(m => m[1]));
  assert.deepEqual(shown.sort(), Object.keys(want).sort());
  // 这两句现在的面板不再直接显示，英文表里还留着，译文照旧
  assert.equal(toEn("点「开始」以后才会设"), 'Starts after you click "▶ Start"');
  assert.equal(toEn("要先点上面的「开始」"), 'Click "▶ Start" above first');
});

test("短写法（12-24）：设置行、悬停、详情的新字，中英逐字；去掉的悬停不再回来〔改坏：改掉 EN 表里任意一句〕", () => {
  const rows = [
    ["收起面板", "Collapse panel"], ["展开面板", "Expand panel"], ["10 分钟", "10 min"], ["5 分钟", "5 min"],
    ["清空后所有操作需重新批准。", "Everything needs approval again after clearing."],
    ["Cup\n批准时间 下午9:05:07,失效时间 明天 06:00", "Cup\nApproved 21:05:07, expires tomorrow 06:00"],
    ["Cup\n下午9:05:07 批准,明天 06:00失效", "Cup\nApproved 21:05:07, expires tomorrow 06:00"],
    ["仅滚动列表,不点击任何内容。操作页面时停止", "Only scrolls the list and clicks nothing. Stops when you use the page"],
    ["将自动设置轮次,取消勾选可跳过", "Rounds will be set automatically. Untick to skip"],
    ["设置轮次后将自动开始,取消勾选可跳过", "Starts automatically once rounds are set. Untick to skip"],
    ["运行后将续开,取消勾选可跳过", "Restarts once running. Untick to skip"],
    ["取消勾选后不自动开始", "Untick to turn off auto-start"],
    ["不自动设置轮次,勾选可开启。之后有闪购时仍自动开始", "Rounds aren’t set automatically. Tick to turn on. Flash sales added later still start automatically"],
    ["读取列表时会短暂打开并关闭页面上的 Giveaway 面板。", "Reading the list briefly opens and closes the Giveaway panel on the page."],
    ["当前 Giveaway 结束后,自动发布已勾选的下一个。", "Publishes the next ticked giveaway when the current one ends."],
    ["详情:Giveaway", "Details: Giveaway"], ["发布后不可取消", "Can’t be canceled once published"],
    ["奖品失效", "Prize invalid"], ["库存 0", "Stock 0"], ["平台已拒绝", "Declined by TikTok"],
    ["总库存", "All rounds"], ["每轮限购", "Limit per round"], ["倒计时(秒)", "Countdown (sec)"], ["每轮时长(分钟)", "Time per round (min)"], ["轮间间隔(秒)", "Time between rounds (sec)"],
    ["「总库存」对应 TikTok 的 All rounds,「每轮限购」对应 Limit per round。", "“All rounds” and “Limit per round” match the fields with the same names in TikTok’s setup window."],
    ["还原", "Reset"], ["「临时使用」仅对此标签页有效,关闭后恢复默认。", "“Use for Now” applies to this tab only and ends when it closes."],
    ["「还原」恢复为 999 / 5 / 10 秒 / 10 分钟 / 30 秒,并删除已保存的默认值。", "“Reset” returns to 999 / 5 / 10 sec / 10 min / 30 sec and deletes your saved default."],
    ["截止时间", "Cut-Off Time"], ["时间", "Time"], ["保存", "Save"], ["未填写时间", "No time entered"], ["时间格式无效", "Invalid time"], ["23:00 已过,未保存", "23:00 has passed. Not saved"],
    ["到点后不再开始新的闪购和 Giveaway,进行中的正常结束。", "After this time, no new flash sales or giveaways start. Running ones finish as usual."], ["00:00–05:59 计入当晚。", "00:00–05:59 counts as the same night."],
    ["跳过前几个商品", "Skip First Products"], ["减少", "Decrease"], ["增加", "Increase"], ["自动设置轮次", "Set Rounds Automatically"], ["详情:自动设置轮次", "Details: Set Rounds Automatically"], ["批准后自动点 Start", "Clicks Start after approval"],
    ["未设轮次", "No rounds set"], ["全选", "Select All"], ["全不选", "Deselect All"], ["优先处理已停止商品", "Prioritize Stopped Products"], ["检查方式", "Check Method"], ["逐屏", "Scroll"], ["跳转", "Jump"],
    ["「跳过前几个商品」从列表顶部数起,置顶商品为第 1 个。", "“Skip First Products” counts from the top of the list, with a pinned product first."],
    ["跳过的商品停止后不续开,也不点 Start。0 表示不跳过。", "Skipped products aren’t restarted or started. 0 skips none."],
    ["「自动设置轮次」适用于已勾选、带灰色 ⚡ 且未设置轮次的商品。", "“Set Rounds Automatically” applies to ticked products with a grey ⚡ and no rounds set."],
    ["按「闪购参数」设置,开播后自动点 Start。每天需批准一次。", "It uses “Flash Sale Values” and clicks Start once you’re live. Needs approval once a day."],
    ["「优先处理已停止商品」会先跳到已停止的商品,处理后回到原位置。「检查方式」为「跳转」时不可用。", "“Prioritize Stopped Products” jumps to a stopped product first, then returns. Unavailable when “Check Method” is “Jump”."],
    ["检查方式「逐屏」查看每个商品,「跳转」仅查看可能已停止的商品。", "Check Method: “Scroll” checks every product. “Jump” checks only those that may have stopped."],
  ];
  for (const [zh, en] of rows) assert.equal(toEn(zh), en, zh);
  // 模板里写死的中文都要翻得出来（「语言」「中文」在语言开关里，sync() 自己写）
  for (const m of TEMPLATE.matchAll(/(?:title|aria-label)="([^"]+)"|>([^<>]+)</g)) { const t = (m[1] || m[2]).trim(); if (/[\u4e00-\u9fff]/.test(t) && t !== "中文" && t !== "语言") assert.notEqual(toEn(t), t, `英文表里没有：${t}`); }
  // 挪走或删掉的悬停
  for (const id of ["leader", "apAll", "apClear", "gwRead", "gwOn", "c_tmp", "c_def", "cold", "coldAll", "jos", "mode", "topnDec"]) assert.ok(!/title=/.test(new RegExp(`<[a-z]+ [^>]*\\bid="${id}"[^>]*>`).exec(TEMPLATE)[0]), `#${id} 又有悬停了`);
  assert.ok(!/hint\.title/.test(fnBody("renderApprovals")));
  assert.ok(!/jos\.title/.test(fnBody("renderPanel")));
  for (const s of ["const t = m ? '展开面板' : '收起面板'", "zhEn(`自定:${d} 分钟`, `Custom: ${d} min`)", "leaderMsg(zhEn('设置商品时无法切换', 'Can’t switch during setup'))", "leaderMsg(zhEn('仅用于之后设置的闪购', 'Applies to flash sales set up from now on'), true)"]) assert.ok(SRC.includes(s.replace("const t = ", "t = ")), s);
});

test("闪购参数的校验：范围一项一句、用「;」拼，中英都翻得出来；旧写法照样翻〔改坏：把范围改掉〕", () => {
  const check = new Function("v", between(SRC, "\n  function validateSettings(v) {\n", "\n  }\n"));
  const ok = { allRounds: 999, perRound: 5, countdownSec: 10, durationMin: 10, intervalSec: 30 };
  assert.deepEqual(check(ok), []);
  const all = check({ allRounds: 0, perRound: 0, countdownSec: 0, durationMin: 0, intervalSec: 0 });
  assert.deepEqual(all, ["总库存范围:1–999", "每轮限购范围:1–999", "倒计时范围:10–300", "每轮时长范围:1–20", "轮间间隔范围:30–3600"]);
  const en = ["All rounds: 1–999", "Limit per round: 1–999", "Countdown: 10–300", "Time per round: 1–20", "Time between rounds: 30–3600"];
  assert.deepEqual(all.map(toEn), en);
  assert.equal(toEn(all.join(";")), en.join("; "));
  assert.deepEqual(check({ ...ok, allRounds: 1 }).map(toEn), ["Limit per round can’t be more than All rounds"]);
  assert.equal(toEn("时长要在 1-20 之间"), "Duration must be between 1 and 20");
});

test("日志框：时间等宽，但整块的字和以前一字不差（时间 空格 内容，一行一条）〔改坏：把时间后面的空格去掉〕", () => {
  const body = fnBody("renderLog");
  assert.ok(body.includes("S.log.filter(e => !String(e.msg).startsWith('🔬')).slice(-40)"), "日志框还是只放最近 40 条、不放 🔬 开头的");
  // 照 renderLog 的写法拼一遍，和以前的 join('\n') 比
  const rows = [{ t: "14:37:57", msg: "▶ 开始:先刷新页面…" }, { t: "14:37:58", msg: "✅ 甲" }, { t: "14:38:00", msg: "🙋 要你批准:x" }];
  const parts = [];
  const fake = { createElement: () => ({ set textContent(v) { this.v = v; } }), createDocumentFragment: () => ({ append: (...xs) => xs.forEach(x => parts.push(typeof x === "string" ? x : x.v)) }) };
  const m = /const rows = ([\s\S]*?), f = document\.createDocumentFragment\(\);\n\s*(rows\.forEach[\s\S]*?\);)\s*\/\//.exec(body);
  assert.ok(m, "renderLog 的写法变了，这条要跟着改");
  new Function("rows", "document", "disp", `const f = document.createDocumentFragment(); ${m[2]}`)(rows, fake, s => s);
  assert.equal(parts.join(""), rows.map(e => `${e.t} ${e.msg}`).join("\n"));
});

test("日志默认收起：标题行只写「日志」和最新一条的时间，不写内容；点开过的只在这个标签页里记住〔改坏：把 open 加回去，或标题行写上内容〕", () => {
  assert.ok(TEMPLATE.includes('<details class="group logw"><summary class="cell"><span class="k">日志</span><span class="v" id="logLast"></span><span class="chev">›</span></summary><div class="log" id="log"></div></details>'));
  assert.ok(fnBody("renderLog").includes("ui.$('#logLast').textContent = rows.length ? rows[rows.length - 1].t : '';"));
  const h = between(SRC, "ui.$('details.logw').addEventListener('toggle', e => {", "\n  });\n");
  const save = "if (byHand) try { sessionStorage.setItem('fsa.ui.log', det.open ? '1' : ''); }";
  assert.ok(h.includes(save) && h.indexOf(save) < h.indexOf("if (!det.open || !byHand) return;"), "收起那一下也要记，写在提前返回的前面");
  assert.ok(SRC.includes("if (sessionStorage.getItem('fsa.ui.log') === '1') ui.$('details.logw').open = true;"));
});

// ── 钉牢：下面几条对样式里全部规则都查（含 @media 里的、复合选择器、后写盖前写的），不照选择器原样比 ──
// 面板里几样要紧的元素：.box（面板本身，身上会挂的类从脚本里认）、.hd（标题条，最小化以后就剩它）、.bd（最小化时收起的那块）
const PANEL_JS = SRC.slice(SRC.indexOf("  ui = (() => {\n"));
const BOX_CLASSES = new Set(["box", ...[...PANEL_JS.matchAll(/(?:ui\.\$\('\.box'\)|\bbox)\.classList\.(?:add|remove|toggle)\('([\w-]+)'/g)].map(m => m[1])]);
const EL = {
  ".box": { tag: "div", ids: new Set(), classes: BOX_CLASSES },
  ".hd": { tag: "div", ids: new Set(), classes: new Set(["hd"]) },
  ".bd": { tag: "div", ids: new Set(), classes: new Set(["bd"]) },
};

test("面板占的地方：凡是配得上 .box（连同它身上会挂的 .min .alert .moved .dragging .en）、标题条 .hd、.bd 的规则，除了它们自己那一条，都不许改宽高、边距、边框粗细、位置、显示〔改坏：加 .min{width:240px}、.alert{max-height:…}〕", () => {
  for (const c of ["min", "alert", "moved", "dragging", "en"]) assert.ok(BOX_CLASSES.has(c), `脚本里认不出 .box 身上会挂 .${c} 了（这条测试认类的写法要跟着改）`);
  const own = { ".box": rulesFor(".box")[0], ".hd": rulesFor(".hd")[0], ".bd": rulesFor(".bd")[0] };
  // 只许改颜色、阴影、光标这类不占地方的；.bd 另外许滚动条的样子；.min .bd 只许 display:none（最小化以后就剩标题条）
  const OK = /^(color|background(-color)?|border-color|box-shadow|cursor|user-select|-webkit-user-select|touch-action|-webkit-tap-highlight-color|outline(-[a-z]+)?|--(?!fsa-y)[\w-]+)$/;
  eachSel((r, sel, c) => {
    for (const [name, el] of Object.entries(EL)) {
      if (c.pe && couldMatch(withoutPe(c), el) && name !== ".bd") assert.fail(`${where(r, sel)}：给${name === ".box" ? "面板" : "标题条"}加 ${c.pe}，会把它撑大`);
      if (!couldMatch(c, el) || r === own[name]) continue;
      for (const [p, v] of Object.entries(decls(r.body))) {
        if (name === ".bd" && (/^scrollbar-/.test(p) || (sel === ".min .bd" && p === "display" && v === "none"))) continue;
        assert.ok(OK.test(p), `${where(r, sel)} 配得上 ${name}，改了它的 ${p}:${v}（面板占的地方会变）`);
      }
    }
  });
  assert.ok(!/--fsa-y\s*:/.test(STYLE), "样式里不许写 --fsa-y（只许脚本写在宿主上，它管面板最高多少）");
  assert.ok(!/:host/.test(STYLE), "样式里不许有 :host 规则（会改到宿主的位置和大小）");
});

// 原来就有的「藏起来 / 点不到」：没有字时收起、[hidden] 收起、最小化收起 .bd、禁用的开关不接事件、拖过才出现的回原位按钮、表格省略号的老写法
const HIDE_OK = new Set([".min .bd|display:none", ".why:empty|display:none", ".sw:disabled::before|pointer-events:none", "#coldAll[hidden]|display:none",
  "td.t|max-width:0", "details.logw summary::-webkit-details-marker|display:none", "#c_msg:empty|display:none", ".ask:empty|display:none", "#cutMsg:empty|display:none",
  "#leaderMsg:empty|display:none", "#apNeed:empty|display:none", "#apBox[hidden],#apHintRow[hidden],#apAll[hidden]|display:none", "#apBox>.note:empty|display:none", "#home|display:none"]);
// 「藏起来」的几种写法（换写法也要认得）：
// - 不显示、看不见、点不到：display:none、visibility、pointer-events:none、opacity<.5、content-visibility、clip、scale(0)；
// - 字色透明：transparent、#rgb0 / #rrggbb00、rgba()/hsla() 透明度 0、rgb()/hsl() 斜杠后 0；
// - 缩得太小：宽、高、最大宽高 < 8px（em/rem 按 12px 算；面板里最小的是 8px 的小灯）——只查元素本身，伪元素画的小灯、勾、旋钮不算；字号 < 9px（面板里最小 11px）；
// - 挪得太远：left/top/right/bottom/inset、margin、text-indent、translate 正负 ≥ 100px（或 ≥ 100%、≥ 10vw/vh）。
const LEN = t => { const m = /^(-?\d*\.?\d+)(px|em|rem|vh|vw|%)?$/.exec(t); return m ? { n: +m[1], u: m[2] || "" } : null; };
const asPx = L => !L ? null : L.u === "px" || (L.u === "" && L.n === 0) ? L.n : L.u === "em" || L.u === "rem" ? L.n * 12 : null;
const tiny = (v, lim) => { const x = asPx(LEN(v.trim())); return x !== null && x < lim; };
const far = v => v.split(/[\s,()]+/).some(t => { const L = LEN(t); if (!L) return false; const x = L.u === "%" ? L.n : L.u === "vw" || L.u === "vh" ? L.n * 10 : asPx(L); return x !== null && Math.abs(x) >= 100; });
const clear = v => /^transparent$/i.test(v) || /^#([0-9a-f]{3}0|[0-9a-f]{6}00)$/i.test(v) || /^(rgba|hsla)\(.*,\s*(0*\.?0+)%?\s*\)$/i.test(v) || /^(rgb|hsl)a?\(.*\/\s*(0*\.?0+)%?\s*\)$/i.test(v);
const isHide = (p, v, pseudoOnly = false) => (p === "display" && /^none\b/.test(v)) || (p === "visibility" && /hidden|collapse/.test(v)) || (p === "pointer-events" && /^none\b/.test(v)) || (p === "opacity" && parseFloat(v) < 0.5)
  || (p === "content-visibility" && /hidden/.test(v)) || p === "clip" || p === "clip-path" || (/transform|scale/.test(p) && /scale[XY]?\(\s*0(\.0*)?\s*[,)]/.test(v))
  || (/^(color|-webkit-text-fill-color)$/.test(p) && clear(v))
  || (!pseudoOnly && /^(max-)?(width|height)$/.test(p) && tiny(v, 8)) || (p === "font-size" && tiny(v, 9))
  || (/^(left|top|right|bottom|inset(-[a-z-]+)?|margin(-[a-z]+)?|text-indent|translate)$/.test(p) && far(v)) || (p === "transform" && /translate/.test(v) && far(v));

test("不许藏、不许点不到：全部规则里，藏东西、关掉点击的只许是原来就有的那几条（含字色透明、缩成一条线、挪到面板外）〔改坏：加 .alert #run.stop{display:none}、#tbl input[type=checkbox]{pointer-events:none}、.ask .btns button{color:#0000}〕", () => {
  for (const r of RULES) for (const [p, v] of Object.entries(decls(r.body))) {
    if (!isHide(p, v, splitTop(r.sel).every(x => parseCompound(lastCompound(x)).pe))) continue;
    assert.ok(HIDE_OK.has(`${r.sel}|${p}:${v}`), `${where(r, r.sel)} 写了 ${p}:${v}：会把按钮、勾选框藏起来或点不到（停止、批准、商品的勾都在面板里）`);
  }
});

test("按钮的左右次序：样式里不许 direction / unicode-bidi / writing-mode、不许 *-reverse；order 只许问题框里原来那两条〔改坏：.ask .btns 加 direction:rtl〕", () => {
  for (const r of RULES) for (const [p, v] of Object.entries(decls(r.body))) {
    assert.ok(!/^(direction|unicode-bidi|writing-mode)$/.test(p), `${where(r, r.sel)} 写了 ${p}:${v}：「批准」「不批准」会左右对调`);
    assert.ok(!/reverse/.test(v), `${where(r, r.sel)} 写了 ${p}:${v}：会把按钮倒过来排`);
    if (p === "order") assert.ok([".ask .btns|2", ".ask .dt|3"].includes(`${r.sel}|${v}`), `${where(r, r.sel)} 写了 order:${v}`);
  }
});

test("开关的透明点击区有上限：不超过 30 高、往上最多伸 6px（盖不到上下邻行），不另加外边距、位移〔改坏：.sw::before 改成 top:-13px;height:44px〕", () => {
  const SW = { tag: "button", ids: new Set(["gwOn", "cold", "jos"]), classes: new Set(["sw", "on"]) };
  const px = v => parseFloat(String(v));
  let n = 0;
  eachSel((r, sel, c) => {
    if (c.pe !== "::before" || !couldMatch(withoutPe(c), SW)) return;
    n++;
    const d = decls(r.body);
    if (d.height !== undefined) assert.ok(/^\d+(\.\d+)?px$/.test(d.height) && px(d.height) >= 25 && px(d.height) <= 30, `${where(r, sel)} 点击区高 ${d.height}：要在 25–30px`);
    if (d.top !== undefined) assert.ok(/^-?\d+(\.\d+)?px$/.test(d.top) && px(d.top) >= -6 && px(d.top) <= -2, `${where(r, sel)} 点击区 top ${d.top}：往上最多伸 6px`);
    if (d["line-height"] !== undefined) assert.ok(px(d["line-height"]) <= 30, `${where(r, sel)} line-height ${d["line-height"]}`);
    for (const p of Object.keys(d)) assert.ok(!/^(bottom|inset|margin|transform|translate|scale|padding$|padding-top|padding-bottom|min-height)/.test(p), `${where(r, sel)} 写了 ${p}：点击区会伸出去盖到邻行`);
  });
  assert.ok(n >= 3, "找不到开关的 ::before 规则了");
});

test("问题框两颗按钮都是 data-i=\"${i}\"，i 就是 ui.askFps 的下标：点哪一件就批准 / 不批准哪一件〔改坏：data-i 改成 ${i + 1}〕", () => {
  const body = fnBody("renderApprovals");
  const line = body.split("\n").find(l => l.includes("bs.innerHTML = "));
  assert.ok(line, "找不到画两颗按钮的那一行");
  const btns = [...line.matchAll(/<button\b[^>]*>/g)].map(m => m[0]);
  assert.equal(btns.length, 4, "中英文各两颗按钮");
  for (const b of btns) assert.equal((/\bdata-i="([^"]*)"/.exec(b) || [])[1], "${i}", `${b}：data-i 不是 \${i}，点了会批准 / 不批准到另一件事上`);
  assert.ok(body.includes("      ui.askFps = list.map(a => a.fp);\n      list.forEach((a, i) => {\n"), "ui.askFps 和画按钮用的不是同一张 list、同一个下标了");
  const seg = between(body, "list.forEach((a, i) => {", "bs.innerHTML = ");
  assert.ok(!/(^|[^\w.])i\s*([-+*/]?=(?!=)|\+\+|--)|\+\+i|--i/.test(seg), "画按钮之前把下标 i 改了");
  assert.ok(SRC.includes(`  ui.$('#ask').addEventListener('click', e => {
    const b = e.target && e.target.closest && e.target.closest('button[data-i]');
    const fp = b && (ui.askFps || [])[+b.dataset.i];
    if (!fp) return;
    if (b.dataset.ok === '1') approveFps([fp], 'panel', ''); else rejectAsk(fp, 'panel');
  });\n`), "点问题框按钮的那段变了（按 data-i 找 ui.askFps）");
});

test("不许用负的外边距、负的位移把东西叠到按钮上（伪元素画的点击区、旋钮、分隔点除外）〔改坏：.ask .dt 的 margin-top 改成 -30px〕", () => {
  eachSel((r, sel, c) => {
    if (c.pe) return;
    for (const [p, v] of Object.entries(decls(r.body))) {
      if (/^(margin|top|left|right|bottom|inset)/.test(p)) assert.ok(!/(^|[\s(,])-(\d|\.)/.test(v), `${where(r, sel)} 写了 ${p}:${v}：会叠到别的东西上，按钮可能点不到`);
      if (/^(transform|translate)$/.test(p)) assert.ok(!/translate[XY]?\(\s*-|^-/.test(v), `${where(r, sel)} 写了 ${p}:${v}`);
    }
  });
});

// 续开逻辑：面板回到右下角那一行逐字钉住；画能点的按钮、勾选框的三个 render 函数全文钉指纹
test("续开逻辑：place() 回到右下角那一行一个字不变〔改坏：right 12px 改成 16px〕", () => {
  assert.ok(SRC.includes("      if (!pos) { host.style.left = host.style.top = ''; host.style.right = '12px'; host.style.bottom = '12px'; host.style.removeProperty('--fsa-y'); box.classList.remove('moved'); return null; }\n"),
    "place() 回到右下角那一行变了：面板没拖过、点了回原位时不在右下角 12px 了");
});

const FINGERPRINT = {
  renderPanel: "7b16d8fa92988cc8963f65c340e6d8762d7e577b6fb8e8b5f6138e057b19dca9",
  renderGiveaway: "7fc2a034a21326f92376eea800e8f9be98601aa992e64a303a1ed75d9a883a5f",
  renderApprovals: "4fad7a5ea572e8aa6315f63f9b48dc7da4a78517568d4aeec1376d94953c18e3",
};
test("续开逻辑：画能点的按钮、勾选框的 render 函数（renderPanel、renderGiveaway、renderApprovals）全文指纹不变〔改坏：删掉 renderPanel 里 jos.disabled 那一行〕", () => {
  for (const [fn, want] of Object.entries(FINGERPRINT)) {
    const got = createHash("sha256").update(fnBody(fn)).digest("hex");
    assert.equal(got, want, `${fn} 改了。它决定面板上的按钮、勾选框开不开、点了批哪一件、续开时按什么画。改了这里要重跑闪购对照和假页面点击，再更新指纹（新的是 ${got}）`);
  }
});

// 面板的 HTML 模板（`</style>` 到 `` `; ``）整段钉指纹：模板里的 id 全不全、按钮次序、有没有 disabled、输入框的上下限，
// 光靠别的测试查「id 都在」「批准在前」抓不全（把问题框挪到「停止」上面、给「停止」加 disabled 都能绿）。
// 指纹取自合并副本 ui/v1-merge 的 a9ba697（第一段并完的头；模板在这个提交上和第四步的 064773e 一样）。
const TEMPLATE_FINGERPRINT = "5719740f9c874dc9079e1d3b637483a26f8a5822f825073a0d54d12675311c5b";
test("面板的 HTML 模板整段指纹不变〔改坏：给 #run 加 disabled，或把 #ask 挪到 #run 上面〕", () => {
  const got = createHash("sha256").update(TEMPLATE).digest("hex");
  assert.equal(got, TEMPLATE_FINGERPRINT, `面板的 HTML 模板改了。它决定面板上有哪些按钮、勾选框、输入框，按什么次序摆、能不能点。改了这里要重跑闪购对照和假页面点击，再更新指纹（新的是 ${got}）`);
});

test("#why：「Giveaway 面板开着」变黄，「页面在后台」只在运行中变黄，「已到截止时间」照旧不黄；按中文原句的开头认，中英界面一样〔改坏：改了「页面在后台已」的措辞〕", () => {
  const body = fnBody("renderPanel"), lines = body.split("\n");
  const one = (re, what) => { const i = lines.findIndex(l => re.test(l)); assert.ok(i >= 0 && lines.filter(l => re.test(l)).length === 1, `找不到或不止一处：${what}`); return [i, re.exec(lines[i])]; };
  const [iGw, mGw] = one(/^\s*if \(S\.running && S\.gw\.on && !S\.gw\.ours && gwPanel\(\)\) warns\.push\((.*)\);\s*$/, "Giveaway 面板开着那句");
  const [iCut, mCut] = one(/^\s*if \(S\.running && pastCutoff\(\)\) warns\.push\((.*)\);\s*$/, "已到截止时间那句");
  const [iHid, mHid] = one(/^\s*if \(S\.hiddenSince && Date\.now\(\) - S\.hiddenSince > 60000\) warns\.push\((.*)\);\s*$/, "页面在后台那句");
  const [iBad] = one(/^\s*why\.classList\.toggle\('bad', /, "#why 定颜色那一行");
  const [iTxt] = one(/^\s*paintWhy\(warns\);/, "#why 画行那一句（中英界面都是拿中文原句一条一条换，见 flash-panel-warn.test.mjs）");
  assert.ok(iBad > Math.max(iGw, iCut, iHid, iTxt), "定颜色那一行要在几句都推完以后");
  // 照脚本里推的原句造出来（改了措辞，这里造出来的也跟着变）
  const gw = new Function(`return ${mGw[1]};`)();
  const cut = new Function("S", `return ${mCut[1]};`)({ cutoff: "23:00" });
  const hid = new Function("S", `return ${mHid[1]};`)({ hiddenSince: Date.now() - 75000 });
  const bad = (warns, s = {}) => { let got; const why = { classList: { toggle: (k, v) => { assert.equal(k, "bad"); got = v; } } };
    new Function("why", "S", "warns", "alarmed", "leftOpen", lines[iBad])(why, { paused: "", running: true, buyNow: true, listOk: true, ...s }, warns, false, false); return got; };
  assert.equal(bad([gw]), true, `「${gw}」没变黄`);
  assert.equal(bad([hid]), true, `运行中「${hid}」没变黄`);
  assert.equal(bad([hid], { running: false }), false, "没在运行时「页面在后台」也变黄了");
  assert.equal(bad([cut]), false, `「${cut}」变黄了（到截止时间是照设定停的）`);
  for (const w of ["另一个 LIVE Manager 标签页在负责续开,本页不点击", "最久没看到:3 分钟", "正在往下翻,加载全部商品(30/59)…"]) assert.equal(bad([w]), false, `只是提示的「${w}」也变黄了`);
  assert.equal(bad([]), false);
  assert.equal(bad([], { paused: "x" }), true, "暂停不黄了");
  // 两句的开头，中英都钉住
  assert.match(gw, /^Giveaway 面板开着:/);
  assert.equal(hid, "页面在后台已 75 秒;把它单独放一个窗口,别被挡住");
  assert.match(cut, /^已到截止时间 23:00$/);
  assert.match(toEn(gw), /^The Giveaway panel is open: /);
  assert.equal(toEn(hid), "The page has been in the background for 75 seconds. Keep it in its own window, uncovered");
  assert.equal(toEn(cut), "Cut-off reached: 23:00");
});

test("焦点框：绿、偏移 2px；开始 / 停止、「日志」那一行、每轮时长的段选、能聚焦的滚动框画在里面（外面会被裁）；设置组「优先处理已停止商品」上面有分隔线；日志里的 ⚡ 当文字画〔改坏：偏移改回 1px〕", () => {
  for (const s of ["button:focus-visible", "input:focus-visible", "summary:focus-visible"]) { assert.equal(prop(s, "outline"), "2px solid var(--on)", s); assert.equal(prop(s, "outline-offset"), "2px", s); }
  for (const s of ["#run:focus-visible", "details.logw summary:focus-visible", "#leader:focus-visible", ".log:focus-visible", ".tw:focus-visible"]) assert.equal(prop(s, "outline-offset"), "-2px", s);
  for (const s of [".log:focus-visible", ".tw:focus-visible"]) assert.equal(prop(s, "outline"), "2px solid var(--on)", `${s}：能用 Tab 聚焦的滚动框也画绿框，不用浏览器默认的蓝框`);
  assert.equal(prop("#run.go:focus-visible", "outline-color"), "#fff", "绿底的开始按钮上，里面那圈用白");
  assert.equal(prop("#run.go:focus-visible", "outline-offset"), "-4px", "白圈往里 4px（外面留绿边）；选择器要压得过 #run:focus-visible");
  assert.ok(rulesFor("#coldRow+.cell::before").length === 1 && rulesFor("#coldRow+.cell::before")[0] === rulesFor(".cell+.cell::before")[0], "「优先处理已停止商品」上面的分隔线要和别的行同一条规则");
  const log = rulesFor(".log").map(r => r.body).filter(b => /(^|;)\s*font:/.test(b));
  assert.equal(log.length, 1, ".log 的 font 简写不止一处或找不到了");
  assert.ok(log[0].indexOf("font-variant-emoji:text") > log[0].search(/(^|;)\s*font:/), ".log 的 font 简写会冲掉 font-variant-emoji，要写在它后面");
});
