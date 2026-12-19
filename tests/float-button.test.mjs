// 顶栏「浮窗」按钮（web/index.html #float-btn、web/app.js updateFloatBtn / applyFloatConfig）。
//
// 页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs），中文、英文两种界面各跑一遍：
//   1. 什么时候露出：服务端 hello 里有 float_window.available（只有桌面应用窗口模式才有）且正在监听中/连接中，
//      和「换主播」按钮同一条规则；浏览器模式（没有这个键）、待机、结束、出错都藏着；
//   2. 点一下发 {type: "float_window", on: …}，等服务端回执期间禁用，回执（config.float_window）决定点亮；
//   3. 断线时点不出去就不装作点成了；回执迟迟不来 4 秒后自己解开；
//   4. 监听结束，服务端关掉浮窗并广播，按钮跟着藏起来、点亮清掉；
//   5. 直播画面换新布局后，「浮窗」是状态条上的一颗小格（.chip），按宽度换样子（≥1200px 简称 + 灯 + 字，860–1199px 简称 + 灯，
//      <860px 图标 + 灯），两种语言同一套规则；以前中文页露「浮窗」两个字的那段中文专属规则、报警标签亮着时退回只有图标的让位、
//      字号滑块收到 72px 的规则都没有了。「报警开着」看得见的是报警小格亮绿灯（#alert-btn.lit，样式 .chip.lit .lamp），
//      这里钉它；body 的 has-alert-tag / has-float-btn 样式表已不用（app.js 照旧切，has-float-btn 那条只钉 JS 行为）；
//      样式（小格各档宽度、不分语言、可访问名称）在文件末尾静态钉住。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop, hello, web } from "./desktop-page.mjs";

const FLOAT = { available: true, open: false };
const hidden = (page) => page.el("float-btn").classList.contains("hidden");
const lit = (page) => page.el("float-btn").classList.contains("on");
const pressed = (page) => page.el("float-btn").getAttribute("aria-pressed");
const sentFloat = (page) => page.sent.filter((m) => m.type === "float_window");

for (const lang of ["zh", "en"]) {
  const L = (name) => name + "（" + lang + "）";

  test(L("窗口模式 + 监听中：按钮露出，没点亮"), () => {
    const page = loadDesktop({ lang });
    assert.ok(hidden(page), "页面刚加载、还没 hello：藏着");
    hello(page, { float_window: FLOAT });
    assert.ok(!hidden(page));
    assert.ok(!lit(page));
    assert.equal(pressed(page), "false");
    assert.equal(page.el("float-btn").disabled, false);
  });

  test(L("浏览器模式（hello 里没有 float_window）：整个藏着，状态怎么变都不露"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    assert.ok(hidden(page));
    page.push({ type: "status", state: "connecting", detail: "" });
    page.push({ type: "status", state: "live", detail: "" });
    assert.ok(hidden(page));
    page.push({ type: "config", target_lang: "en" });          // 别的 config 广播不带这个键：不动
    assert.ok(hidden(page));
  });

  test(L("和换主播同一条规则：连接中和直播中露出，待机 / 结束 / 出错藏起来"), () => {
    const page = loadDesktop({ lang });
    hello(page, { float_window: FLOAT, status: { state: "idle", detail: "" } });
    assert.ok(hidden(page) && page.el("switch-btn").classList.contains("hidden"));
    for (const state of ["connecting", "live"]) {
      page.push({ type: "status", state, detail: "" });
      assert.ok(!hidden(page), state);
      assert.equal(hidden(page), page.el("switch-btn").classList.contains("hidden"), "同一处切换：" + state);
    }
    for (const state of ["ended", "error", "idle"]) {
      page.push({ type: "status", state, detail: "" });
      assert.ok(hidden(page), state);
    }
  });

  test(L("点一下：发 float_window on，等回执期间禁用；回执来了点亮；再点发 off"), () => {
    const page = loadDesktop({ lang });
    hello(page, { float_window: FLOAT });
    page.el("float-btn").click();
    assert.deepEqual(sentFloat(page), [{ type: "float_window", on: true }]);
    assert.equal(page.el("float-btn").disabled, true);
    page.el("float-btn").click();                                // 禁用期间的连点不再发
    assert.equal(sentFloat(page).length, 1);
    page.push({ type: "config", float_window: { available: true, open: true } });
    assert.equal(page.el("float-btn").disabled, false);
    assert.ok(lit(page));
    assert.equal(pressed(page), "true");
    page.el("float-btn").click();
    assert.deepEqual(sentFloat(page), [{ type: "float_window", on: true }, { type: "float_window", on: false }]);
    page.push({ type: "config", float_window: { available: true, open: false } });
    assert.ok(!lit(page));
    assert.equal(pressed(page), "false");
  });

  test(L("用户直接关了浮窗窗口：服务端广播 open=false，按钮熄灭"), () => {
    const page = loadDesktop({ lang });
    hello(page, { float_window: { available: true, open: true } });
    assert.ok(lit(page));
    page.push({ type: "config", float_window: { available: true, open: false } });
    assert.ok(!lit(page) && !hidden(page));
  });

  test(L("回执 4 秒没来：自己解开禁用，能再点"), () => {
    const page = loadDesktop({ lang });
    hello(page, { float_window: FLOAT });
    page.el("float-btn").click();
    assert.equal(page.el("float-btn").disabled, true);
    page.fire(4000);
    assert.equal(page.el("float-btn").disabled, false);
    page.el("float-btn").click();
    assert.equal(sentFloat(page).length, 2);
  });

  test(L("断线时点不出去：不禁用、不装作成了"), () => {
    const page = loadDesktop({ lang });
    hello(page, { float_window: FLOAT });
    page.disconnect();
    page.el("float-btn").click();
    assert.deepEqual(sentFloat(page), []);
    assert.equal(page.el("float-btn").disabled, false);
    assert.ok(!lit(page));
    page.connect();
    page.el("float-btn").click();
    assert.equal(sentFloat(page).length, 1);
  });

  test(L("监听结束：服务端关浮窗并广播，按钮藏起来、点亮清掉；再开播不会自己亮"), () => {
    const page = loadDesktop({ lang });
    hello(page, { float_window: { available: true, open: true } });
    assert.ok(lit(page));
    page.push({ type: "status", state: "idle", detail: "" });
    assert.ok(hidden(page));
    page.push({ type: "config", float_window: { available: true, open: false } });
    page.push({ type: "status", state: "connecting", detail: "" });
    assert.ok(!hidden(page) && !lit(page));
  });

  test(L("重连后的 hello 整份换：服务端不再提供时按钮消失"), () => {
    const page = loadDesktop({ lang });
    hello(page, { float_window: FLOAT });
    assert.ok(!hidden(page));
    hello(page);                                                  // 重连到了一个没有浮窗的服务端
    assert.ok(hidden(page));
  });

  // 报警关着时标签（#alert-mode-tag，现在是报警小格里的状态字）也照样显示「关闭」，不再靠 .hidden 显隐（甲的笔记「拿不准」4），
  // 所以原来「标签藏着 = 类没有」那半句换成「标签从不加 .hidden」，条件（连接中/直播中 + 报警开）一字不变。
  // 原来看 body 的 has-alert-tag（样式表已经不用它）；现在看看得见的那个：报警小格亮绿灯（#alert-btn.lit，app.js paintAlertHead，
  // 这里没有报警，亮不亮只看「连接中/直播中 + 报警开」），亮着时小格本身露着
  test(L("报警小格亮绿灯（#alert-btn.lit）：连接中 / 直播中且报警开着才亮（报警小格的状态字不再加 .hidden）"), () => {
    const page = loadDesktop({ lang });
    const tag = () => page.el("alert-mode-tag");
    const marked = () => {
      const chip = page.el("alert-btn");
      const lit = chip.classList.contains("lit");
      if (lit) assert.ok(!chip.classList.contains("hidden"), "亮着的报警小格得露着");
      return lit;
    };
    assert.ok(!marked(), "页面刚加载：没有");
    hello(page, { float_window: FLOAT });                         // 报警关着（默认）：类没有
    assert.ok(!marked());
    hello(page, { float_window: FLOAT, alerts_enabled: true });   // 直播中 + 报警开：类有
    assert.ok(marked());
    page.push({ type: "status", state: "connecting", detail: "" });
    assert.ok(marked(), "连接中也算");
    page.push({ type: "status", state: "idle", detail: "" });     // 待机：类去掉
    assert.ok(!marked());
    hello(page, { float_window: FLOAT, alerts_enabled: true, status: { state: "idle", detail: "" } });
    assert.ok(!marked(), "报警开着但没在监听：类不该有");
    page.push({ type: "status", state: "live", detail: "" });
    assert.ok(marked());
    page.push({ type: "alert_mode", on: false });                 // 直播中把报警关掉：类去掉
    assert.ok(!marked());
    assert.ok(!tag().classList.contains("hidden"), "状态字不再靠 .hidden 显隐（关着写「关闭」）");
  });

  // has-float-btn：样式表已不用（以前据此收窄字号滑块），只钉 JS 行为（app.js updateFloatBtn 照旧切）。留不留由网页作者定
  test(L("给 body 加 / 去掉 has-float-btn（样式表已不用，只钉 JS 行为）"), () => {
    const page = loadDesktop({ lang });
    assert.ok(!page.body.classList.contains("has-float-btn"));
    hello(page, { float_window: FLOAT });
    assert.ok(page.body.classList.contains("has-float-btn"));
    page.push({ type: "status", state: "idle", detail: "" });
    assert.ok(!page.body.classList.contains("has-float-btn"));
  });
}

// ---- 页面文件本身 -------------------------------------------------------------------------

test("小格在手机同看之后、换主播之前，带 aria-pressed 和中英文 title；全称在视觉隐藏的 .btn-label.chip-full 里，简称、状态字是 aria-hidden 的", () => {
  const html = web("index.html");
  const tag = /<button id="float-btn"[\s\S]*?<\/button>/.exec(html);
  assert.ok(tag, "index.html 里没有 #float-btn");
  assert.ok(html.indexOf('id="float-btn"') < html.indexOf('id="switch-btn"'));
  assert.ok(html.indexOf('id="share-btn"') < html.indexOf('id="float-btn"'));
  assert.match(tag[0], /class="chip float-btn hidden"/);
  assert.ok(html.indexOf('<nav class="chips"') < html.indexOf('id="float-btn"') && html.indexOf('id="float-btn"') < html.indexOf("</nav>"), "在状态条的小格那一排里");
  assert.match(tag[0], /aria-pressed="false"/);
  assert.match(tag[0], /title="在始终置顶的小窗里看最新字幕和弹幕"/);
  assert.match(tag[0], /data-en-title="Show the latest caption and comments in a window that stays on top"/);
  assert.match(tag[0], /<span class="btn-label chip-full" data-en="Floating Window">浮窗<\/span>/);
  assert.match(tag[0], /<span class="chip-name" aria-hidden="true" data-en="Float">浮窗<\/span>/);
  assert.match(tag[0], /<span id="float-chip-state" class="chip-state" aria-hidden="true"><\/span>/);
  assert.match(tag[0], /<use href="#i-float"\/>/);
  assert.match(html, /<symbol id="i-float"/);
});

// app.js、style.css 的 ?v= 钉成 index.html 里的现值（同 tests/flash-control-button.test.mjs 钉 app.js 的写法）：改了这两个文件
// 没涨号这里不会知道，但涨了号要跟着改这里，免得「≥ 某个老数」一直成立、等于没钉
test("版本号：app.js、style.css 钉成现值，live-ui.js 不低于 3；浮窗页引用的脚本版本与桌面页一致", () => {
  const index = web("index.html");
  const float = web("float.html");
  const ver = (html, file) => (new RegExp(file.replace(".", "\\.") + "\\?v=(\\d+)").exec(html) || [])[1];
  for (const file of ["live-ui.js", "guard.js", "i18n.js"]) assert.equal(ver(index, file), ver(float, file), file);
  assert.equal(ver(index, "app.js"), "126");
  assert.ok(Number(ver(index, "live-ui.js")) >= 3);
  assert.equal(ver(index, "style.css"), "89");
  assert.match(index, /<link rel="stylesheet" href="\/static\/style\.css\?v=89">/);
  assert.match(index, /<script src="\/static\/app\.js\?v=126"><\/script>/);
  // 浮窗页的样式表号、两边共用的 guard.js 号钉成现值（只钉「两边一样」，号退回去也是绿的）
  assert.match(float, /<link rel="stylesheet" href="\/static\/float\.css\?v=10">/);
  assert.equal(ver(index, "guard.js"), "9");
  assert.equal(ver(float, "guard.js"), "9");
});

// ---- 样式：小格各档宽度（不分语言） ---------------------------------------------
// 浏览器里的真实宽度由 G10 的 live-float* 场景量（tests/test_i18n_dom.py，只在 CI 的 macOS 跑器上跑）；这里只钉静态的部分。
// 以前中文页 1000–1399px 露「浮窗」两个字要靠一段中文专属规则，现在和别的小格一样走同一套按宽度换样子的规则。

const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "");

/** 最外层 @media 块：[{ query, body }]（body 是花括号里的全部文字，含嵌套规则）。 */
function mediaBlocks(text) {
  const out = [];
  const re = /@media\s*([^{]+)\{/g;
  let m;
  while ((m = re.exec(text))) {
    let depth = 1;
    let i = re.lastIndex;
    while (depth && i < text.length) {
      const c = text[i++];
      if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
    }
    out.push({ query: m[1].trim().replace(/\s+/g, " "), body: text.slice(re.lastIndex, i - 1) });
    re.lastIndex = i;
  }
  return out;
}

/** 一个块里每条规则的选择器列表和声明，按出现顺序：[{ selectors: [...], decl: "..." }]。 */
function rules(block) {
  return [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: m[1].split(",").map((x) => x.trim()), decl: m[2].replace(/\s+/g, " ").trim(),
  }));
}

/** "(min-width: a) and (max-width: b), (min-width: c) and (max-width: d)" 在宽度 w 下成不成立。 */
function queryMatches(query, w) {
  return query.split(",").some((part) => {
    const lo = /min-width:\s*(\d+)px/.exec(part);
    const hi = /max-width:\s*(\d+)px/.exec(part);
    return (!lo || w >= Number(lo[1])) && (!hi || w <= Number(hi[1]));
  });
}

const css = stripComments(web("style.css"));
const blockAt = (query, needle) => {
  const found = mediaBlocks(css).filter((b) => b.query === query && b.body.includes(needle));
  assert.equal(found.length, 1, "style.css 里该有且只有一个 " + query + " 里含 " + needle + " 的块");
  return found[0];
};

test("小格的宽度档：≥1200px 简称 + 灯 + 字；<860px 图标 + 灯；这两段只写通用的 .chip 规则，不单点浮窗，也不带语言前缀", () => {
  const wide = blockAt("(min-width: 1200px)", ".chip-state");
  assert.match(wide.body, /\.chip-state \{ display: inline; \}/);
  assert.match(wide.body, /\.chip-n \{ display: none; \}/);
  const narrow = blockAt("(max-width: 859.98px)", ".chip .i");
  assert.match(narrow.body, /\.chip \.i \{ display: block; \}/);
  assert.match(narrow.body, /\.chip-name, \.chip-state, \.chip-n \{ display: none; \}/);
  for (const b of [wide, narrow]) assert.ok(!/#float-btn|html\[lang/.test(b.body), "浮窗和别的小格同一套，两种语言同一套");
  assert.ok(!/html\[lang[^\]]*\][^{]*#float-btn/.test(css), "没有只给某一种语言的浮窗规则了（原来的中文露字那段）");
  assert.ok(!/has-alert-tag|has-float-btn/.test(css), "样式表不再靠 has-alert-tag / has-float-btn 让位或收窄字号滑块");
  // 「报警开着」看得见的是报警小格的灯变绿（上面 has-alert-tag 那条 JS 用例改看 #alert-btn.lit）
  assert.match(css, /\.chip\.on \.lamp, \.chip\.lit \.lamp, \.chip\[data-tone="ok"\] \.lamp \{ background: var\(--on\); box-shadow: none; \}/);
  const alertChip = /<button id="alert-btn"[\s\S]*?<\/button>/.exec(web("index.html"));
  assert.ok(alertChip, "index.html 里没有 #alert-btn");
  assert.match(alertChip[0], /^<button id="alert-btn" class="chip[ "]/);
  assert.match(alertChip[0], /<span class="lamp" aria-hidden="true"><\/span>/, "报警小格里有那颗灯");
});

test("字号滑块不再随浮窗按钮收窄：固定 88px，窗口再窄只换行（标题行折成两行的规则），没有 72px / 64px 那两档", () => {
  // 12-16 起滑块换成设计的画法（圆钮实心加一圈绿、空的一段 --track），宽度照旧固定 88px
  const range = /\ninput\[type="range"\] \{([^}]*)\}/.exec(css);
  assert.ok(range, "滑块的规则还在");
  assert.match(range[1], /(^|[\s;])width: 88px;/);
  assert.match(range[1], /accent-color: var\(--on\);/);
  // 滑块本身（不算 ::-webkit-slider-thumb 这些伪元素）的宽度只写在这一条里，没有收窄的档
  assert.equal((css.match(/(^|[\n,]\s*)input\[type="range"\]\s*[,{][^}]*\bwidth:/g) || []).length, 1, "宽度只写在这一条里，没有收窄的档");
  assert.ok(!/#font-size/.test(css), "样式表里没有按 #font-size 收窄的规则");
  assert.match(css, /\.stage-head \.ctl-font \{ grid-area: size; justify-self: start; \}/);
  // 上面那条只在标题行折两行的那档宽度里（@media），证明不了滑块在标题行里：另从页面源码钉它落在 .stage-head 和 .history-wrap 之间
  const html = web("index.html");
  const headAt = html.indexOf('<div id="stage-head" class="stage-head">');
  const ctlAt = html.indexOf('<label id="font-ctl"');
  const histAt = html.indexOf('<div class="history-wrap">');
  assert.ok(headAt >= 0 && ctlAt >= 0 && histAt >= 0, "index.html 里该有 .stage-head、#font-ctl、.history-wrap");
  assert.ok(headAt < ctlAt && ctlAt < histAt, "#font-ctl 落在 <div id=\"stage-head\" class=\"stage-head\"> 和 <div class=\"history-wrap\"> 之间");
});

test("浮窗按钮的可访问名称不依赖露不露字：title 和 .btn-label 里的文字都在，图标 aria-hidden", () => {
  const tag = /<button id="float-btn"[\s\S]*?<\/button>/.exec(web("index.html"))[0];
  assert.match(tag, /title="在始终置顶的小窗里看最新字幕和弹幕"/);
  assert.match(tag, /<svg class="i" aria-hidden="true">/);          // 样式用 .i 去掉图标，选择器靠这个类
  assert.match(tag, /<span class="btn-label chip-full" data-en="Floating Window">浮窗<\/span>/);
  assert.match(tag, /<span class="chip-name" aria-hidden="true" data-en="Float">浮窗<\/span>/);
  assert.ok(!/aria-label=/.test(tag), "名称来自里面的文字，不另写 aria-label（露字与否都一样）");
});
