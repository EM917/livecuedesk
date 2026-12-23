// 浮窗（web/float.*）第四步改样子之后钉住的几件事（中英文界面各跑一遍的部分用 tests/float-page.mjs 的假页面）：
//   1. 当前字幕那一块滚动和裁切的写法一个字没动：.f-caption、.f-caption.clipped 两条规则和 floatMarkClipped
//      的源码，和改样子之前（f250f21）逐字一样（空白不计）；#f-caption 里没有取景框的角，角画在外面一层（#f-frame）；
//   2. 取景框的角：有字幕、不在连接中、没有「约 N 秒前」才是绿的（healthy），否则中性；译文失败的角标不影响颜色；
//      没字幕的占位、结束卡片也有框（不绿）；
//   3. 按钮行为没变：还是只有一个按钮、只走 JS 桥、没有 JS 桥不画、点了不发任何消息；框的角不收鼠标（pointer-events: none）；
//   4. 样子：固定深色（不跟系统）、不用靛蓝、不用毛玻璃 / color-mix / 容器查询 / :has、翻译中不用斜体、弹幕行不着底色。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { loadFloat, hello, caption, comment } from "./float-page.mjs";

const require = createRequire(import.meta.url);
const F = require("../web/float.js");

const read = (name) => readFileSync(new URL("../web/" + name, import.meta.url), "utf8").replace(/\r\n/g, "\n");   // Windows 检出是 CRLF
const stripCss = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const squash = (s) => s.replace(/\s+/g, " ").trim();
const cssRule = (css, sel) => {
  const m = new RegExp("(?:^|\\n)" + sel.replace(/\./g, "\\.") + "\\s*\\{([^}]*)\\}").exec(css);
  assert.ok(m, "float.css 里找不到 " + sel);
  return squash(m[1]);
};
const hidden = (page, id) => page.el(id).classList.contains("hidden");

// ---- 1. 滚动和裁切的写法没动（f250f21 的原文，空白不计） -----------------------------------------

const CAPTION_RULE_BEFORE = squash(`flex: none; max-height: 62%; overflow: hidden; padding: 12px 14px 8px;
  min-height: min(62%, calc(var(--f-big) * 2.7 + var(--f-small) * 2.8 + 25px));`);
const CLIPPED_RULE_BEFORE = squash(`-webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent);
  mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent);`);
const MARK_CLIPPED_BEFORE = squash(`function floatMarkClipped(els) {
  var cap = els.caption;
  var over = !cap.classList.contains("hidden") && typeof cap.scrollHeight === "number" &&
             typeof cap.clientHeight === "number" && cap.scrollHeight > cap.clientHeight + 1;
  cap.classList.toggle("clipped", over);
}`);

test("当前字幕那一块滚动和裁切的写法一个字没动：两条样式规则和 floatMarkClipped", () => {
  const css = stripCss(read("float.css"));
  assert.equal(cssRule(css, ".f-caption"), CAPTION_RULE_BEFORE);
  assert.equal(cssRule(css, ".f-caption.clipped"), CLIPPED_RULE_BEFORE);
  const js = read("float.js");
  const start = js.indexOf("function floatMarkClipped(els) {");
  assert.ok(start >= 0);
  const end = js.indexOf("\n}\n", start) + 2;
  assert.equal(squash(js.slice(start, end)), MARK_CLIPPED_BEFORE);
});

test("取景框的角画在 #f-caption 外面：字幕那一块里没有角，框是 #f-root 的直接一层", () => {
  const html = read("float.html").replace(/<!--[\s\S]*?-->/g, "");
  const section = /<section id="f-caption"[\s\S]*?<\/section>/.exec(html)[0];
  assert.ok(!/f-tick|f-frame|f-time/.test(section), "字幕那一块里不放角和时间");
  const root = /<main id="f-root"[\s\S]*<\/main>/.exec(html)[0];
  assert.ok(root.indexOf('id="f-frame"') > 0 && root.indexOf('id="f-frame"') < root.indexOf('id="f-caption"'));
  assert.equal((/id="f-frame"[\s\S]*?<\/div>/.exec(root)[0].match(/f-tick/g) || []).length, 3, "只画三个角");
  const css = stripCss(read("float.css"));
  assert.match(cssRule(css, ".f-frame"), /pointer-events:\s*none/, "角不收鼠标（拖动窗口、点按钮都照旧）");
  assert.match(cssRule(css, ".f-frame"), /position:\s*absolute/);
});

// ---- 2. 取景框的角 ---------------------------------------------------------------------------

for (const lang of ["zh", "en"]) {
  const L = (name) => name + "（" + lang + "）";
  const healthy = (page) => page.el("f-frame").classList.contains("healthy");
  const fresh = (page, id, extra = {}) => {
    page.push(caption(id, "hola", Object.assign({ ts: Date.now() / 1000, e2e_ms: 2000 }, extra)));
    page.push({ type: "caption_update", id, translated: "你好", translate_state: "ok" });
  };

  test(L("框的角：新鲜的字幕绿；连接中、约 N 秒前时不绿；回来又绿"), () => {
    const page = loadFloat({ lang });
    hello(page);
    fresh(page, 1);
    assert.ok(!hidden(page, "f-caption") && !hidden(page, "f-frame"));
    assert.ok(healthy(page), "新鲜的字幕：绿");
    page.push({ type: "status", state: "connecting", detail: "" });
    assert.ok(!healthy(page), "连接中：不绿");
    assert.ok(!hidden(page, "f-frame"), "不绿但框还在");
    page.push({ type: "status", state: "live", detail: "" });
    assert.ok(healthy(page));
    page.closeSocket();                                            // 浮窗页自己和程序断了线：同连接中
    assert.ok(!healthy(page));
    page.push({ type: "hello", config: { status: { state: "live", detail: "" }, caption_size: 34 } });
    fresh(page, 2);
    assert.ok(healthy(page));
    page.push(caption(3, "hola", { ts: Date.now() / 1000 - 40, e2e_ms: 2000 }));
    page.push({ type: "caption_update", id: 3, translated: "你好", translate_state: "ok" });
    assert.ok(!hidden(page, "f-lag") && !healthy(page), "约 N 秒前：不绿（浮窗的识别落后就是它自己的这一行）");
  });

  test(L("框的角：译文失败的角标不影响颜色（同主窗口，角只看落后）"), () => {
    const page = loadFloat({ lang });
    hello(page);
    page.push(caption(1, "hola", { ts: Date.now() / 1000, e2e_ms: 2000 }));
    page.push({ type: "caption_update", id: 1, translated: null, translate_state: "failed" });
    assert.ok(!hidden(page, "f-chip"));
    assert.ok(healthy(page));
  });

  test(L("框：没字幕的占位里有框（不绿）；结束卡片占满窗口也有框；弹幕不进框"), () => {
    const page = loadFloat({ lang });
    hello(page);
    assert.ok(!hidden(page, "f-empty") && !hidden(page, "f-frame") && !healthy(page));
    page.push(comment(1, "u1", "hola"));
    fresh(page, 1);
    assert.ok(healthy(page));
    page.push({ type: "status", state: "ended", detail: "" });
    assert.ok(!hidden(page, "f-end") && hidden(page, "f-caption") && hidden(page, "f-comments"));
    assert.ok(!hidden(page, "f-frame") && !healthy(page), "结束卡片：框在、不绿");
    assert.ok(hidden(page, "f-time") && page.el("f-time").textContent === "", "结束卡片上不挂最后一句的时间");
    page.push({ type: "status", state: "live", detail: "" });
    assert.ok(hidden(page, "f-end") && healthy(page));
    assert.ok(!hidden(page, "f-time"), "回到直播中，时间回来");
  });

  test(L("框的位置跟着露着的那一块走（有版面时写 top / height）；每秒、窗口缩放都重量"), () => {
    const page = loadFloat({ lang });
    hello(page);
    const cap = page.el("f-caption");
    cap.offsetTop = 0; cap.offsetHeight = 150;
    page.el("f-frame").style = {};
    fresh(page, 1);
    assert.equal(page.el("f-frame").style.height, "150px");
    cap.offsetHeight = 190;
    page.tick();
    assert.equal(page.el("f-frame").style.height, "190px");
    cap.offsetHeight = 210;
    page.fireWindow("resize");
    assert.equal(page.el("f-frame").style.height, "210px");
  });

  test(L("字幕时间写在框的上边（#f-time），不进状态行；没有 e2e_ms 就不写"), () => {
    const page = loadFloat({ lang });
    hello(page);
    fresh(page, 1);
    assert.match(page.el("f-time").textContent, /^\d\d:\d\d:\d\d$/);
    assert.ok(!hidden(page, "f-time"));
    assert.ok(hidden(page, "f-meta"), "新鲜的字幕状态行照旧不露出来");
    page.push(caption(2, "hola", { e2e_ms: undefined }));
    page.push({ type: "caption_update", id: 2, translated: "你好", translate_state: "ok" });
    assert.equal(page.el("f-time").textContent, "");
    assert.ok(hidden(page, "f-time"));
  });

  // ---- 3. 按钮行为没变 ----
  test(L("「回到主窗口」：结束卡片上才有；没有 JS 桥不画；点一下只调 JS 桥，不发消息"), () => {
    const page = loadFloat({ lang });
    hello(page);
    page.push({ type: "status", state: "error", detail: "" });
    const back = page.el("f-end-back");
    assert.ok(hidden(page, "f-end-back"), "没有 JS 桥：不画");
    // 假 window 就是页面脚本的全局对象（取法同 tests/float.test.mjs）：加载之后挂上 pywebview.api，再发 pywebviewready
    const pageWindow = new (back.listeners.click[0].constructor)("return this")();
    const calls = [];
    pageWindow.pywebview = { api: { focus_main() { calls.push(this === pageWindow.pywebview.api); return Promise.resolve(true); } } };
    page.fireWindow("pywebviewready");
    assert.ok(!hidden(page, "f-end-back"), "有 JS 桥：画出来");
    assert.equal(back.listeners.click.length, 1, "只有一个点击处理");
    back.click();
    assert.deepEqual(calls, [true]);
    assert.equal(page.sockets.length, 1);                          // 没有新连接；send 会抛，没抛就是没发
  });
}

test("按钮：float.html 里还是只有一个按钮，在结束卡片里，类型和英文名照旧", () => {
  const bare = read("float.html").replace(/<!--[\s\S]*?-->/g, "");
  const buttons = [...bare.matchAll(/<button\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(buttons.length, 1);
  assert.match(buttons[0], /id="f-end-back"/);
  assert.match(buttons[0], /type="button"/);
  assert.match(buttons[0], /data-en="Show Main Window"/);
  assert.ok(/<section id="f-end"[\s\S]*?<button id="f-end-back"[\s\S]*?<\/section>/.test(bare));
  assert.ok(!/<input|<select|<textarea|<a\s/.test(bare));
  // 按钮的样式：描边按钮，点得到（不 display:none、不 pointer-events:none），高度不小于 30px
  const css = stripCss(read("float.css"));
  const rule = cssRule(css, ".f-end-back");
  assert.match(rule, /border:\s*1px solid/);
  assert.match(rule, /background:\s*transparent/);
  assert.match(rule, /min-height:\s*30px/);
  assert.ok(!/display:\s*none|pointer-events:\s*none/.test(rule));
});

// ---- 4. 样子 ----------------------------------------------------------------------------------

test("样子：固定深色、不用靛蓝、不用毛玻璃 / color-mix / 容器查询 / :has、翻译中不用斜体、弹幕行不着底色", () => {
  const css = stripCss(read("float.css"));
  assert.match(css, /color-scheme:\s*dark/);
  assert.ok(!/prefers-color-scheme/.test(css), "不跟系统深浅");
  assert.ok(!/indigo|#8f8df0/i.test(css), "不用靛蓝");
  assert.ok(!/backdrop-filter|color-mix\(|@container|:has\(/.test(css), "Safari 15.4 不支持或不稳的写法");
  assert.ok(!/font-style:\s*italic/.test(css), "翻译中不用斜体");
  for (const sel of [".f-cmt.guard-alert", ".f-cmt.guard-amber", ".f-cmt.guard-marked", ".f-cmt.guard-weak", ".guard-pill", ".guard-pill.alert", ".guard-pill.amber", ".f-chip", ".f-chip.fail", ".f-conn"]) {
    const re = new RegExp("(?:^|\\n)" + sel.replace(/\./g, "\\.") + "\\s*\\{([^}]*)\\}", "g");
    for (const m of css.matchAll(re)) assert.ok(!/(^|[;\s])background(-color)?:/.test(m[1]), sel + " 不着底色");
  }
  // 取景框角：三个，中性色 + healthy 绿
  assert.match(css, /\.f-frame\.healthy \.f-tick \{ border-color: var\(--f-on\); \}/);
  assert.equal((css.match(/\.f-tick\.(tl|bl|br)\b/g) || []).length, 3);
  assert.ok(!/\.f-tick\.tr/.test(css), "上边右角不画（留给状态）");
});

test("float.js 里新加的东西没有 send / 存储 / 网络", () => {
  const src = read("float.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.ok(!/\.send\(|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(src));
  assert.equal(typeof F.floatPaintFrame, "function");
});

// ==== 换个写法也绕不过去：对整份 float.css 的每一条规则查（含 @media、复合选择器、后写盖前写） ====================================
// 上面那几条只取第一条 `.f-caption`、`.f-end-back` 规则来比，后面再写一条（或者写进 @media）就盖掉了。下面拿页面上的元素去对
// 每一条规则：这条有没有可能选中它（tests/css-rules.mjs）。FLOAT_CSS / FLOAT_HTML 可以指到另一份（故意改坏、对别人的副本时用）。
//
// 「只许一次」的意思：
//   字幕那一块（#f-caption）：能选中它的规则只有三条——全局归零的 `*`、`.f-caption`（顶层一条，内容上面逐字钉住）、
//     `.f-caption.clipped`（顶层一条，同）。别的写法（@media 里的、`section.f-caption`、`.f-root > .f-caption`、`section`、
//     再写一条 `.f-caption`）一律不许。`.hidden` 不算（那是藏的时候）；伪元素（::before）不算（选的不是它本身）。
//     哪条选择器里都不许出现 #f-caption（id 的分量比类重，写了就盖掉 .f-caption）。
//   「回到主窗口」按钮（#f-end-back）：定样子的 `.f-end-back` 顶层只许一条；@media 里每个只许一条、只许改外边距（现在矮窗口
//     那条 margin-top: 2px）；带 :hover / :active / :focus-visible / :focus 的各一条、只许改底色、字色、边框色、焦点框；
//     别的写法一律不许。另外，任何一条（含 @media）都不许把按钮、它外面那几层藏掉或者弄成点不到。
import { cssRules as floatCssRules, cssVars as floatCssVars, htmlTree as floatHtmlTree, ancestorsOf as floatAncestorsOf, subjectOf as floatSubjectOf,
         compoundsOf as floatCompoundsOf, couldMatch as floatCouldMatch, hides as floatHides } from "./css-rules.mjs";

const FLOAT_CSS_SRC = process.env.FLOAT_CSS ? readFileSync(process.env.FLOAT_CSS, "utf8") : read("float.css");
const FLOAT_HTML_SRC = process.env.FLOAT_HTML ? readFileSync(process.env.FLOAT_HTML, "utf8") : read("float.html");
const FRULES = () => floatCssRules(FLOAT_CSS_SRC).filter((r) => r.selectors);
const FT = floatHtmlTree(FLOAT_HTML_SRC);
const fEl = (id) => {
  const e = FT.find((x) => x.id === id);
  assert.ok(e, "float.html 里找不到 #" + id);
  return e;
};
const declText = (r) => r.decls.map((d) => d.prop + ": " + d.value + (d.important ? " !important" : "")).join("; ");
// 能选中 el 的每一条（规则 × 选择器）；带 .hidden 的、伪元素的不算
function rulesHitting(el, dyn = []) {
  const out = [];
  for (const r of FRULES()) {
    for (const sel of r.selectors) {
      const c = floatSubjectOf(sel);
      if (c.classes.includes("hidden") || !floatCouldMatch(c, el, dyn)) continue;
      out.push({ r, sel: sel.replace(/\s+/g, " ").trim(), c, where: r.media || "顶层" });
    }
  }
  return out;
}
const RESET = "margin: 0; padding: 0; box-sizing: border-box";     // 全局归零的 `*`

test("字幕那一块：整份样式里能选中它的只有 `*`、`.f-caption`、`.f-caption.clipped` 各一条（都在顶层）；没有 #f-caption 的规则", () => {
  const cap = fEl("f-caption");
  const hits = rulesHitting(cap, ["clipped"]);
  assert.deepEqual(hits.map((h) => h.where + " " + h.sel), ["顶层 *", "顶层 .f-caption", "顶层 .f-caption.clipped"],
    "能选中字幕那一块的规则多了（后写的、@media 里的、换了写法的都会盖掉上面逐字钉住的那两条）");
  assert.equal(declText(hits[0].r), RESET, "`*` 只做全局归零");
  // 哪条选择器（哪一段）里都不许出现 #f-caption、[id=f-caption]
  const byId = [];
  for (const r of FRULES()) {
    for (const sel of r.selectors) {
      for (const c of floatCompoundsOf(sel)) {
        if (c.ids.includes("f-caption") || c.attrs.some((a) => a.name === "id" && floatCouldMatch({ ...c, ids: [], classes: [], pseudoElement: "" }, cap))) {
          byId.push((r.media || "顶层") + " " + sel);
        }
      }
    }
  }
  assert.deepEqual(byId, [], "不许有 #f-caption 的规则");
});

test("「回到主窗口」：整份样式里（含 @media、后写的）没有一条把按钮、它外面那几层藏掉或者弄成点不到", () => {
  const btn = fEl("f-end-back");
  const guarded = [{ el: btn, kind: "button", name: "按钮 #f-end-back" }]
    .concat(floatAncestorsOf(btn).map((a) => ({ el: a, kind: "ancestor-of-button", name: "按钮外面一层 " + a.raw })));
  assert.deepEqual(guarded.map((g) => g.el.tag), ["button", "section", "main", "body", "html"]);
  const rules = FRULES();
  const vars = floatCssVars(rules);
  assert.ok(rules.some((r) => r.media), "确实拆到了 @media 里的规则");
  const OK = ['html[lang="en"]:not(.i18n-done) body|visibility: hidden'];   // 英文页首帧防闪，1.5 秒后一定露出来
  const bad = [];
  for (const g of guarded) {
    for (const h of rulesHitting(g.el)) {
      for (const d of h.r.decls) {
        if (floatHides(d, g.kind, vars) && !OK.includes(h.sel + "|" + d.prop + ": " + d.value)) {
          bad.push(h.where + " 的 " + h.sel + " { " + d.prop + ": " + d.value + " } 会让" + g.name + "看不见或点不到");
        }
      }
    }
  }
  assert.deepEqual(bad, [], "@media 里（或者后写的）把按钮藏了");
  // 点击区的高不缩：任何一条都不许把 min-height / height / max-height 改到 30px 以下
  for (const h of rulesHitting(btn)) {
    for (const d of h.r.decls) {
      if (!/^(min-height|height|max-height)$/.test(d.prop)) continue;
      const m = /^(\d+(?:\.\d+)?)px$/.exec(d.value);
      assert.ok(m && Number(m[1]) >= 30, h.where + " 的 " + h.sel + " 把按钮的高改成了 " + d.value);
    }
  }
});

test("「回到主窗口」：能选中按钮的规则只有这几种——定样子的一条、@media 里只改外边距的、:hover / :active / :focus-visible 只改颜色和焦点框", () => {
  const btn = fEl("f-end-back");
  const STATES = ["hover", "active", "focus-visible", "focus"];
  const STATE_PROPS = /^(background|background-color|color|border-color|outline|outline-color|outline-offset|outline-style|outline-width)$/;
  const hits = rulesHitting(btn);
  const base = hits.filter((h) => h.where === "顶层" && h.sel === ".f-end-back");
  assert.equal(base.length, 1, "定样子的 `.f-end-back` 顶层只许一条（后面再写一条就盖掉了上面查的边框、底色、30px 的高）");
  const bad = [];
  const perMedia = {};
  const perState = {};
  for (const h of hits) {
    if (h.sel === "*" && h.where === "顶层" && declText(h.r) === RESET) continue;
    if (h === base[0]) continue;
    const only = h.c.classes.length === 1 && h.c.classes[0] === "f-end-back" && !h.c.tag && !h.c.ids.length && !h.c.attrs.length;
    const state = h.c.pseudos.length === 1 && !h.c.pseudos[0].arg && STATES.includes(h.c.pseudos[0].name) ? h.c.pseudos[0].name : "";
    const plain = only && !h.c.pseudos.length && h.sel === ".f-end-back";
    if (h.where !== "顶层" && plain) {
      perMedia[h.where] = (perMedia[h.where] || 0) + 1;
      const notMargin = h.r.decls.filter((d) => !/^margin(-(top|right|bottom|left|block|inline)(-(start|end))?)?$/.test(d.prop));
      if (notMargin.length) bad.push(h.where + " 的 .f-end-back 只许改外边距，写了：" + declText({ decls: notMargin }));
      continue;
    }
    if (h.where === "顶层" && only && state && h.sel === ".f-end-back:" + state) {
      perState[state] = (perState[state] || 0) + 1;
      const other = h.r.decls.filter((d) => !STATE_PROPS.test(d.prop));
      if (other.length) bad.push(h.sel + " 只许改颜色和焦点框，写了：" + declText({ decls: other }));
      continue;
    }
    bad.push(h.where + " 的 " + h.sel + " { " + declText(h.r) + " } 也能选中按钮：这种写法不许");
  }
  for (const [where, n] of Object.entries(perMedia)) if (n > 1) bad.push(where + " 里 .f-end-back 写了 " + n + " 条");
  for (const [state, n] of Object.entries(perState)) if (n > 1) bad.push(".f-end-back:" + state + " 写了 " + n + " 条");
  assert.deepEqual(bad, [], "能选中按钮的规则里有不许的写法（会盖掉上面查的那条）");
});
