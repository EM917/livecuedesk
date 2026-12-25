// 弹幕留意的版面规则（web/style.css）：直接读样式表，钉住「截图里看出来的」几个问题别回来。
//
// 这些问题只在真的排版时才看得到（假 DOM 没有版面），而 G10（tests/test_i18n_dom.py，开无头 Chrome）只在 CI 的
// macOS 跑器上跑。所以这里先静态钉住规则本身——改掉其中任何一条，下面对应的那个测试就红：
// - 抽屉高度固定、不超过窗口约三分之一，两个页签一样高，列表在固定的区域里自己滚，有可见的滚动提示；
// - 头一行折行时，折到下一行的胶囊不带左边距缩进；
// - 浅色模式下关系标签的字 4.5:1 以上，深色模式的取值和改之前一样；
// - 条右侧的「查看 / 收起」箭头在抽屉开着时转向上；
// - 弹幕栏开着时大字幕让出弹幕栏、在字幕栏里居中（只在窗口 1000px 及以上；更窄时照旧整宽），浮窗里标没标记的
//   弹幕文字从同一处起（专家审查 V6）。
// 不起浏览器、不 import main.py。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL("../web/" + name, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const CSS = read("style.css");
const HTML = read("index.html");

/* 样式规则 -> [{ sel, body, at }]。at 是外面包着的 @ 规则的前导（@media / @supports），没有就是 ""。
 * 只认到这份样式表用到的写法：规则里没有嵌套，@ 规则里面是普通规则。 */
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
      if (head.startsWith("@") && !head.startsWith("@keyframes") && !head.startsWith("@font-face")) {
        stack.push({ at: head });
        continue;
      }
      const end = text.indexOf("}", i);
      out.push({ sel: head.replace(/\s+/g, " "), body: text.slice(i + 1, end), at: stack.map((s) => s.at).join(" ") });
      i = end;
    } else if (ch === "}") {
      stack.pop();
      prelude = "";
    } else {
      prelude += ch;
    }
  }
  return out;
}
const RULES = parseRules(CSS);

/* 选择器列表里有这一项的规则，把它们的声明合起来（后写的覆盖先写的）。atFilter 为真时只看带这个 @ 前导的 */
function decls(selector, atFilter) {
  const merged = {};
  for (const r of RULES) {
    if (atFilter !== undefined ? !r.at.includes(atFilter) : r.at !== "") continue;
    if (!r.sel.split(",").map((s) => s.trim()).includes(selector)) continue;
    for (const d of r.body.split(";")) {
      const k = d.indexOf(":");
      if (k > 0) merged[d.slice(0, k).trim()] = d.slice(k + 1).trim();
    }
  }
  return merged;
}

/* @ 前导在 w 宽的窗口里成不成立：只认这份样式表里按宽度分档的写法——@media 里的 (min-width: Npx) /
 * (max-width: Npx)，and 连起来、逗号隔开几组。N 可以带小数（新界面的断点写成 599.98px、859.98px 这种，
 * 按数值比：599.98 宽以下成立、600 不成立）。别的条件（深浅色、减弱动效……）一律当不成立 */
function mediaAt(at, w) {
  const m = /^@media\s+(.+)$/.exec(at);
  if (!m) return false;
  return m[1].split(",").some((alt) => alt.split(/\band\b/).every((cond) => {
    const c = /^\s*\(\s*(min|max)-width:\s*(\d+(?:\.\d+)?)px\s*\)\s*$/.exec(cond);
    if (!c) return false;
    return c[1] === "min" ? w >= Number(c[2]) : w <= Number(c[2]);
  }));
}

/* 窗口 w 宽时，选择器列表里有这一项的规则合起来的声明：最外层的加上在这个宽度成立的 @media 里的，按样式表先后 */
function declsAt(selector, w) {
  const merged = {};
  for (const r of RULES) {
    if (r.at !== "" && !mediaAt(r.at, w)) continue;
    if (!r.sel.split(",").map((s) => s.trim()).includes(selector)) continue;
    for (const d of r.body.split(";")) {
      const k = d.indexOf(":");
      if (k > 0) merged[d.slice(0, k).trim()] = d.slice(k + 1).trim();
    }
  }
  return merged;
}

test("样式表解析：规则、@media 里的规则、选择器列表都读得对（不然下面全是空转）", () => {
  const rules = parseRules("/* a { x: y } */ .a, .b { color: red; margin: 0 } @media (x) { .c { top: 1px } } @supports not selector(::p) { .d { left: 0 } }");
  assert.deepEqual(rules.map((r) => [r.sel, r.at]), [[".a, .b", ""], [".c", "@media (x)"], [".d", "@supports not selector(::p)"]]);
  assert.equal(decls(".guard-drawer").display, "flex");
  assert.ok(RULES.length > 200);
  // 按宽度分档的判断
  assert.equal(mediaAt("@media (min-width: 1000px)", 1000), true);
  assert.equal(mediaAt("@media (min-width: 1000px)", 999), false);
  assert.equal(mediaAt("@media (max-width: 600px)", 600), true);
  assert.equal(mediaAt("@media (max-width: 600px)", 601), false);
  assert.equal(mediaAt("@media (min-width: 1101px) and (max-width: 1199px)", 1150), true);
  assert.equal(mediaAt("@media (min-width: 1101px) and (max-width: 1199px)", 1200), false);
  assert.equal(mediaAt("@media (min-width: 1000px) and (max-width: 1100px), (min-width: 1140px) and (max-width: 1399px)", 1200), true);
  assert.equal(mediaAt("@media (prefers-color-scheme: dark)", 1000), false);
  assert.equal(mediaAt("@supports not selector(:has(a))", 1000), false);
  // 带小数的断点（新界面的写法）：按数值比，不是认不出就当不成立
  assert.equal(mediaAt("@media (max-width: 599.98px)", 599), true);
  assert.equal(mediaAt("@media (max-width: 599.98px)", 599.98), true);
  assert.equal(mediaAt("@media (max-width: 599.98px)", 600), false);
  assert.equal(mediaAt("@media (min-width: 860px) and (max-width: 1199.98px)", 1199), true);
  assert.equal(mediaAt("@media (min-width: 860px) and (max-width: 1199.98px)", 1200), false);
  assert.equal(mediaAt("@media (min-width: 860px) and (max-width: 979.98px), (max-width: 619.98px)", 619), true);
  assert.equal(mediaAt("@media (min-width: 860px) and (max-width: 979.98px), (max-width: 619.98px)", 620), false);
  assert.equal(mediaAt("@media (min-width: 860px) and (max-width: 979.98px), (max-width: 619.98px)", 979), true);
  assert.equal(mediaAt("@media (min-width: 860px) and (max-width: 979.98px), (max-width: 619.98px)", 980), false);
  // 真样式表里随宽度变的一个值：状态条的高度 --strip-h（≥600px 一行 52px，窄于 600px 折两行 88px，那一档写成 599.98px）。
  // 以前这里钉的是 .live-bar 的 --topbar-room（52 / 75），新界面里已经没有任何地方读它了
  assert.equal(declsAt(":root", 1200)["--strip-h"], "52px");
  assert.equal(declsAt(":root", 600)["--strip-h"], "52px");
  assert.equal(declsAt(":root", 599)["--strip-h"], "88px");
  assert.equal(declsAt(":root", 420)["--strip-h"], "88px");
  assert.equal(decls(".strip").height, "var(--strip-h)", "状态条的高度就是这个变量");
});

// ---- 抽屉 ----------------------------------------------------------------------------------------

test("抽屉（弹幕格里的「留意」页）：占满弹幕格里列表的位置、自己不定高也不设 max-height，两个页签共用同一块列表区，列表区自己滚动", () => {
  // 以前抽屉是弹幕栏上面单独的一块，高度写死 clamp(下限, 33vh, 上限)，1000×760 的窗口里约占三分之一。
  // 新界面里它整块挪进弹幕格，当「留意」那一页，占的就是弹幕列表原来的位置（flex: 1 1 0 吃掉标题行下面剩下的高度）；
  // 「不让两个页签各按内容算高度、切页签时抽屉不跳」这件事还在，靠的是：抽屉自己没有 max-height、没有按内容的高度，
  // 两个页签的列表区叠在同一个 .guard-panes 里，格子多高它就多高
  const d = decls(".guard-drawer");
  assert.equal(d.display, "flex");
  assert.equal(d["flex-direction"], "column");
  assert.ok(!("max-height" in d), "max-height 会让两个页签各自按内容算高度，切页签时抽屉就跳");
  assert.ok(!("height" in d), "抽屉不再自己定高：高度由弹幕格给（叠在列表那一块上）");
  // 复查后第 1 轮：叠在弹幕列表那一块上面（.cmt-list-wrap 是 relative），列表只是看不见、不藏起来——来回切一次往上翻着看的位置还在
  assert.equal(d.position, "absolute", "占满弹幕格里列表的位置：叠在列表上");
  assert.equal(d.inset, "0");
  assert.equal(decls(".cmt-list-wrap").position, "relative");
  assert.match(CSS, /#comment-panel\.review \.comment-list, #comment-panel\.review #comment-jump \{ visibility: hidden; \}/,
               "留意开着时列表只是看不见（visibility），不 display:none（那样滚动位置会丢）");
  assert.doesNotMatch(CSS, /#comment-panel\.review \.cmt-list-wrap/, "不再把整块列表藏起来");
  assert.equal(d["overflow-y"], "auto", "状态行折得很长、格子又很矮时整页可滚（兜底）");
  assert.equal(decls("#guard-drawer-close").display, "none", "抽屉自己的 × 不再露出，回到列表点「弹幕」那一页");
  // 状态行和页签不跟着滚走；列表区吃掉剩下的高度
  assert.equal(decls(".guard-drawer-top").flex, "none");
  assert.equal(decls(".guard-drawer-line").flex, "1 1 100%", "状态和「详情」自己占一行，「本场重新启用」在下面");
  assert.equal(decls(".guard-drawer-top > .dtl-body").flex, "1 0 100%", "展开的详情另起一行");
  assert.equal(decls(".guard-tabs").flex, "none");
  const panes = decls(".guard-panes");
  assert.match(panes.flex, /^1 1 0/);
  assert.ok(parseInt(panes["min-height"], 10) >= 48, "列表区缩到最小也得露出一点");
  // 滚动的是每个页签自己的 .guard-pane，不是整个抽屉
  const pane = decls(".guard-pane");
  assert.equal(pane["overflow-y"], "auto");
  assert.equal(pane["min-height"], "0");
  assert.equal(pane["overscroll-behavior"], "contain", "滚到头不带着下面的弹幕列一起滚");
});

test("抽屉：两个页签放在同一个 .guard-panes 里，各自是一个 .guard-pane（切页签只换里面的内容，不换高度）", () => {
  const wrap = /<div class="guard-panes">([\s\S]*?)<\/section>/.exec(HTML);
  assert.ok(wrap, "index.html 里找不到 .guard-panes");
  const panes = [...wrap[1].matchAll(/<div id="(guard-pane-(?:recent|marked))" class="guard-pane\b/g)].map((m) => m[1]);
  assert.deepEqual(panes, ["guard-pane-recent", "guard-pane-marked"]);
  assert.equal((HTML.match(/class="guard-panes"/g) || []).length, 1);
});

test("抽屉的滚动提示：常驻的滚动条 + 底部渐隐，最后一张卡片停在渐隐上方", () => {
  const bar = decls(".guard-pane::-webkit-scrollbar");
  assert.ok(parseInt(bar.width, 10) >= 6, "::-webkit-scrollbar 有宽度，macOS 才不会用「滚动时才出现」的细条");
  assert.ok(decls(".guard-pane::-webkit-scrollbar-thumb").background, "滑块要有颜色");
  const fade = decls(".guard-panes::after");
  assert.match(fade.background, /^linear-gradient\(to bottom,\s*var\(--card-clear\),\s*var\(--card\)\)$/);
  assert.equal(fade["pointer-events"], "none", "渐隐不能挡住下面卡片上的按钮");
  assert.equal(fade.position, "absolute");
  const fadeH = parseInt(fade.height, 10);
  assert.ok(fadeH >= 16);
  // 列表末尾留的空白 >= 渐隐高度：滚到底时最后一张卡片（连按钮）整张在渐隐上方
  const tail = decls("#guard-events");
  assert.ok(parseInt(tail["padding-bottom"], 10) >= fadeH, "列表末尾的空白 " + tail["padding-bottom"] + " 小于渐隐 " + fadeH + "px");
  assert.ok(parseInt(decls("#guard-marked")["padding-bottom"], 10) >= fadeH);
  assert.ok(parseInt(decls(".guard-pane")["scroll-padding-bottom"], 10) >= fadeH, "scrollIntoView 到的卡片也要停在渐隐上方");
  // 渐隐起点与卡片底色同色、全透明（不写 transparent）：深浅色各一份
  for (const at of ["", "prefers-color-scheme: dark"]) {
    const root = RULES.filter((r) => r.sel === ":root" && (at ? r.at.includes(at) : r.at === "")).map((r) => r.body).join(";");
    const card = /--card:\s*#([0-9a-f]{6})/i.exec(root);
    const clear = /--card-clear:\s*rgba\((\d+),\s*(\d+),\s*(\d+),\s*0\)/.exec(root);
    assert.ok(clear, "缺 --card-clear（" + (at || "浅色") + "）");
    if (card) {
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(card[1].slice(i, i + 2), 16));
      assert.deepEqual(clear.slice(1).map(Number), [r, g, b], "--card-clear 要与 --card 同色");
    }
  }
});

// ---- 弹幕栏里一行的头 ----------------------------------------------------------------------------

test("弹幕头一行：折行时胶囊不带左边距缩进（间隔用 gap，胶囊自己没有 margin-left）", () => {
  const head = decls(".cmt-head");
  assert.equal(head.display, "flex");
  assert.equal(head["flex-wrap"], "wrap");
  assert.match(head.gap || "", /^\d+px \d+px$/, "行间距 列间距");
  for (const sel of [".guard-pill", ".cmt-rel", ".guard-star"]) {
    const ml = decls(sel)["margin-left"];
    assert.ok(ml === undefined || ml === "0" || ml === "0px", sel + " 带着 margin-left " + ml + "：折到下一行就会缩进");
  }
  assert.equal(decls(".guard-mark-btn").position, "absolute", "☆ 按钮不进 flex 的排版");
  // ★ 的右边距是负的，抵掉一部分 gap，★ 和昵称还是挨着的
  assert.ok(parseInt(decls(".guard-star")["margin-right"], 10) < 0);
});

// ---- 关系标签的对比度 ----------------------------------------------------------------------------

function lum(hex) {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
function rootToken(name, dark) {
  const root = RULES.filter((r) => r.sel === ":root" && (dark ? r.at.includes("prefers-color-scheme: dark") : r.at === ""))
    .map((r) => r.body).join(";");
  const m = new RegExp("--" + name + ":\\s*([^;]+)").exec(root);
  return m ? m[1].trim() : null;
}

test("关系标签（粉丝 / 送礼 / 订阅）：三种都是中性小标签（--text-2 字、不上彩色底），字对页面底 / 卡片底 / 弹幕栏底 4.5:1 以上", () => {
  // 以前蓝（粉丝）、紫（送礼）、灰（订阅）三种底色；换新配色后平时黑白，三种标签一个样，靠字区分
  for (const dark of [false, true]) {
    const ink = rootToken("text-2", dark);
    assert.match(ink || "", /^#[0-9a-f]{6}$/i, "--text-2 要写成不透明的 6 位十六进制：" + ink);
    for (const bgName of ["bg", "surface", "raised"]) {
      const bg = rootToken(bgName, dark);
      assert.match(bg || "", /^#[0-9a-f]{6}$/i, "--" + bgName + " 要写成不透明的 6 位十六进制：" + bg);
      const ratio = contrast(ink.slice(1), bg.slice(1));
      assert.ok(ratio >= 4.5, (dark ? "深色" : "浅色") + " --text-2 配 --" + bgName + " 对比度 " + ratio.toFixed(2) + " < 4.5");
    }
  }
  assert.equal(decls(".cmt-rel").color, "var(--text-2)");
  assert.equal(decls(".cmt-rel").background, "transparent", "不上彩色底");
  // 粉丝 / 送礼不再有自己的颜色规则；「互关」也不显示（2026-10-21，web/app.js relTags 把它标成「粉丝」）
  for (const sel of [".cmt-rel-follower", ".cmt-rel-gifter", ".cmt-rel-mutual"]) assert.deepEqual(decls(sel), {}, sel);
});

// ---- 条右侧的「查看 / 收起」 ----------------------------------------------------------------------

test("顶部条右侧的箭头：抽屉收着朝右，开着（aria-expanded=true）转成朝上", () => {
  assert.equal(decls(".guard-bar-view::after").content, '"\\203A"');
  assert.equal(decls('.guard-bar-main[aria-expanded="true"] .guard-bar-view::after').transform, "rotate(-90deg)");
  assert.match(HTML, /<span id="guard-bar-view" class="guard-bar-view" data-en="View">查看<\/span>/);
});

// ---- 对齐（专家审查 V6） --------------------------------------------------------------------------

const PANEL_OPEN = "body:has(#comment-panel:not(.hidden):not(.collapsed))";

/* 弹幕栏开着时的那几条规则在样式表里的位置 */
const panelRules = (tail) => RULES.filter((r) => r.sel.split(",").map((s) => s.trim()).includes(PANEL_OPEN + " " + tail));
// 弹幕栏开着时窄条要多留一行大字的窗口宽度：默认窗口宽，也是状态条已有的一档
const OFFSET_FROM = 1000;

// 以前（顶栏 + fixed 大字幕条）：条子横跨整个窗口，弹幕栏开着时靠 right: min(340px, 42vw) 让出弹幕栏，文字中心才和字幕栏对上。
// 新界面里大字幕条在取景框里、取景框在字幕区 .stage 里，字幕区和右边停靠栏是 .body 里并排的两个弹性项：条子根本不盖弹幕栏，
// 不用让、也没有让出的式子。「居中在字幕栏里」这件事靠的就是：条子相对定位、没有 left/right 钉在窗口边上，
// 字幕区自己是 窗口 − 停靠栏（固定 --dock-w）的那一块
test("大字幕：窗口 1000px 及以上、弹幕栏开着时，条子在字幕区里（不盖弹幕栏，也不再靠 right 让出）；字幕区正好是窗口减停靠栏", () => {
  assert.equal(decls(".live-bar").position, "relative");
  for (const k of ["left", "right", "bottom"]) assert.ok(!(k in decls(".live-bar")), ".live-bar 不再用 " + k + " 钉在窗口边上");
  assert.equal(decls(".live-bar")["text-align"], "left");
  // 停靠栏（弹幕格在里面）固定宽、不伸缩；字幕区吃剩下的，所以条子所在的那一块 = 窗口 − 停靠栏
  assert.equal(decls(":root")["--dock-w"] ?? CSS.match(/--dock-w:\s*([^;]+);/)[1].trim(), "360px");
  assert.equal(decls(".dock").width, "var(--dock-w)");
  assert.equal(decls(".dock").flex, "none", "停靠栏不伸缩，宽度就是这个式子");
  assert.match(decls(".stage").flex, /^1 1 auto/);
  assert.equal(decls(".stage")["min-width"], "0");
  assert.equal(decls(".body").display, "flex");
  // 12-16 起弹幕栏开着时一条规则都不剩：「窗口够宽时最小高度多留一行大字」那两条（条子、取景框）删了——停靠栏宽度固定，
  // 条子并没有因为弹幕开着变窄，多留的那一行只是让短句上面空一大截。给弹幕列表留白的那一条更早就没了
  for (const tail of [".live-bar", ".live-frame", ".comment-list"]) {
    assert.equal(panelRules(tail).length, 0, tail + "：弹幕栏开着时不再有专门的规则");
  }
  assert.ok(!RULES.some((r) => /:has\(#comment-panel/.test(r.sel)), "没有任何按弹幕格开合改样子的 :has 规则");
  assert.deepEqual(declsAt(PANEL_OPEN + " .live-bar", OFFSET_FROM), {});
  // 收起或不在直播（弹幕格 .hidden / .collapsed）时不命中
  assert.match(PANEL_OPEN, /:not\(\.hidden\):not\(\.collapsed\)/);
});

test("大字幕：任何窗口宽度下弹幕栏开着都不改条子；条子照旧不盖弹幕、最小高度照旧两行大字，弹幕列表底部不按条高留白（第 2 轮审查）", () => {
  // 以前只有窄于 1000px 的几档这样（1000 起多留一行大字）；12-16 起那一条删了，宽窗口也和平常一样：两行大字
  // （更早还钉着「整宽、盖着弹幕栏下沿、弹幕列表按条高留白」，新界面里条子不盖弹幕，留白那一半没有了，见上一条）
  const base = decls(".live-bar");
  for (const w of [420, 600, 601, 800, 999, 1000, 1200, 1600]) {
    const bar = declsAt(PANEL_OPEN + " .live-bar", w);
    assert.deepEqual(bar, {}, w + "px：弹幕栏开着时条子不该被改：" + JSON.stringify(bar));
    assert.deepEqual(declsAt(PANEL_OPEN + " .live-frame", w), {}, w + "px：取景框的最小高度也不该被改");
    assert.equal(declsAt(".live-bar", w).position, "relative", w + "px");
    assert.ok(!("right" in declsAt(".live-bar", w)), w + "px：条子不钉在窗口边上");
    assert.equal(declsAt(".live-bar", w)["min-height"], base["min-height"], w + "px：最小高度照旧两行大字");
    assert.deepEqual(declsAt(PANEL_OPEN + " .comment-list", w), {}, w + "px：弹幕列表的留白不该被盖掉");
    assert.equal(declsAt(".comment-list", w).padding, "0 14px 8px", w + "px：弹幕列表底部不按条高和页脚留白");
  }
  // 取景框的最小高度在每一档也都是平时那一条（不按弹幕开合变）
  for (const w of [420, 999, 1000, 1600]) assert.equal(declsAt(".live-frame", w)["min-height"], decls(".live-frame")["min-height"], w + "px");
});

test("大字幕：最小高度只有平时那一条（两行大字 + 两行小字 + 34px），弹幕栏开着、窗口够宽也不多留一行；条高稳定（U1）照旧，条子自己不再有 max-height", () => {
  const base = decls(".live-bar");
  // 平常：两行大字 + 两行小字 + 34px（tests/live-bar.test.mjs 算着）。12-16 起这是唯一的一条：以前弹幕栏开着、窗口 ≥1000px 时
  // 换成 min(三行大字的式子, 窗口高 − 页脚 − 状态条 − 8px)，现在那条删了（停靠栏宽度固定，条子没变窄，短句上面空一大截）
  const two = /^calc\(var\(--sub-size\) \* 2\.7 \+ var\(--sub-size\) \* 1\.176 \+ 34px\)$/;
  assert.match(base["min-height"], two);
  for (const w of [OFFSET_FROM, 1200, 1600]) {
    assert.deepEqual(declsAt(PANEL_OPEN + " .live-bar", w), {}, w + "px：弹幕栏开着时不再改条子");
    assert.deepEqual(declsAt(PANEL_OPEN + " .live-frame", w), {}, w + "px：也不再改取景框");
    assert.match(declsAt(".live-bar", w)["min-height"], two, w + "px：照旧两行大字");
  }
  assert.ok(!/\* 4\.05\b/.test(CSS.replace(/\/\*[\s\S]*?\*\//g, "")), "三行大字的式子不在样式表里了");
  assert.equal(base["max-height"], "none", "封顶交给弹性列，条子自己不再有 max-height");
  assert.equal(base.flex, "0 1 auto", "条子是取景框里能被压缩的弹性子项");
  assert.equal(base["overflow-y"], "auto", "超出时在条内滚");
  // 取景框的最小高度 = 抬头那半截 + 下留白 + 条子的同一个两行式子（tests/live-bar.test.mjs 逐个字号算着）
  const frame = decls(".live-frame")["min-height"];
  assert.ok(frame.includes("var(--frame-chrome)") && frame.includes("var(--sub-size) * 2.7"), "取景框跟着用两行的式子：" + frame);
});

// 底部署名平时 22px；显示一句长提示时长高。以前 web/app.js 量了写进 --foot-h，条子和两栏的留白跟着多出那一截（#143 审查）；
// 新界面里页脚在首页是整页那一列的最后一项，长高时上面的 .body 自己让，不再需要量。
// 下面「relative、不 fixed、22px、长高」这几条只管首页：直播画面另有 body:not(.home) 的规则——平时 display:none，
// 有临时提示时 fixed 叠在取景框下面（tests/live-layout.test.mjs 钉着细节），这里只钉那两条确实盖在首页规则上面
test("页脚（首页）和弹幕列表：条子不再盖着弹幕栏，弹幕列表底部不留条高和页脚的白；首页的页脚是整页最后一项（不 fixed），平时 22px", () => {
  assert.equal(declsAt(".comment-list", OFFSET_FROM).padding, "0 14px 8px");
  const foot = decls(".copyright");
  assert.equal(parseInt(foot["min-height"], 10), 22, "底部署名平时 22px");
  assert.equal(foot.flex, "none");
  assert.equal(foot.position, "relative", "首页不 fixed：它长高时上面自己让");
  assert.equal(decls(".copyright.noting").height, "auto", "显示长提示时自己长高");
  assert.equal(decls(".body").flex, "1 1 0", ".body 占页脚上面剩下的高度");
  // 直播画面不走上面这套：平时不显示，有提示时 fixed 叠着（不占版面）
  assert.equal(decls("body:not(.home) .copyright:not(.noting)").display, "none", "直播画面平时不显示页脚");
  assert.equal(decls("body:not(.home) .copyright.noting").position, "fixed", "直播画面有提示时叠着，不是首页那种 relative");
});

// 浮窗（web/float.css）：同一列弹幕，没标记的行和标了的行（左边带色条、抻到窗口边缘）文字从同一处起，
// 也和上面字幕的文字对齐。以前没标记的行带着 3px 透明左边框，文字在 17px，标了的在 14px
const FLOAT_RULES = parseRules(read("float.css"));
function floatDecls(selector) {
  const merged = {};
  for (const r of FLOAT_RULES) {
    if (r.at !== "" || !r.sel.split(",").map((s) => s.trim()).includes(selector)) continue;
    for (const d of r.body.split(";")) {
      const k = d.indexOf(":");
      if (k > 0) merged[d.slice(0, k).trim()] = d.slice(k + 1).trim();
    }
  }
  return merged;
}
/* padding / margin 简写的左边那一项（1–4 个值） */
function leftOf(shorthand) {
  const v = shorthand.trim().split(/\s+/);
  return v.length === 4 ? v[3] : v.length >= 2 ? v[1] : v[0];
}
const pxOf = (v) => (v === "0" ? 0 : Number(/^(-?[\d.]+)px$/.exec(v)[1]));
/* 一行弹幕（.f-cmt 加上这些类）的文字左边缘，相对浮窗左边：列表左内边距 + 行的左外边距 + 左边框 + 左内边距。
   按样式表的先后合并 .f-cmt 和 .f-cmt.<类> 的规则，简写和单项谁后写听谁的 */
function floatRowTextLeft(classes) {
  const own = new Set([".f-cmt"].concat(classes.map((c) => ".f-cmt." + c)));
  let margin = 0, border = 0, padding = 0;
  for (const r of FLOAT_RULES) {
    if (r.at !== "" || !r.sel.split(",").map((s) => s.trim()).some((s) => own.has(s))) continue;
    for (const d of r.body.split(";")) {
      const k = d.indexOf(":");
      if (k <= 0) continue;
      const prop = d.slice(0, k).trim(), value = d.slice(k + 1).trim();
      if (prop === "margin") margin = pxOf(leftOf(value));
      else if (prop === "margin-left") margin = pxOf(value);
      else if (prop === "padding") padding = pxOf(leftOf(value));
      else if (prop === "padding-left") padding = pxOf(value);
      else if (prop === "border-left" || prop === "border") border = pxOf(value.split(/\s+/)[0]);
      else if (prop === "border-left-width") border = pxOf(value);
    }
  }
  const list = pxOf(leftOf(floatDecls(".f-comments").padding));
  return list + margin + border + padding;
}

test("浮窗：没标记的弹幕行和标了的行（红 / 琥珀 / 关注 / 弱信号）文字左边缘一致，也和字幕对齐", () => {
  assert.equal(leftOf("var(--f-fade) 14px 10px"), "14px");
  const plain = floatRowTextLeft([]);
  for (const cls of ["guard-alert", "guard-amber", "guard-marked", "guard-weak", "guard-alert guard-marked"]) {
    assert.equal(floatRowTextLeft(cls.split(" ")), plain, cls + " 的文字和没标记的行差 " + (floatRowTextLeft(cls.split(" ")) - plain) + "px");
  }
  // 上面的字幕（.f-caption）和空态说明（.f-empty）的文字也从这里起
  assert.equal(pxOf(leftOf(floatDecls(".f-caption").padding)), plain);
  assert.equal(pxOf(leftOf(floatDecls(".f-empty").padding)), plain);
  // 标了的行左边条是 3px、贴着窗口边（外边距抵掉列表的内边距）
  const marked = floatDecls(".f-cmt.guard-marked");
  assert.match(marked["border-left"] || "", /^3px solid/);
  assert.equal(pxOf(leftOf(marked.margin)), -pxOf(leftOf(floatDecls(".f-comments").padding)));
});
