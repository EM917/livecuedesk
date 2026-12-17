// 第二步收尾 15 条（设计 12-17 看终图提的 13 条，加负责人挑的 2 条）里，逻辑和样式文字这一半的钉子。
// 几何那一半（量真页面）在 tests/test_i18n_dom.py 的「第二步收尾」几条。页面是 node:vm 里真跑的 web/app.js、web/flash.js，中英各一遍。
//   1 带标签的弹幕固定两行（名字 + 时间 / 标签 · 说明），说明一律次要字色    2 闪购那一格所有要处理的句子在截止时间前面
//   3 user_interaction 暂停：标题「已暂停」、颜色照旧黄、判断不动；那句话写后果    4 禁用的图标按钮用 --text-3、悬停不变
//   5 弹幕格最小高度只在子行露出来时算子行那 34px    6 留意页底色跟圆角    7 标为已看折行左对齐    8 状态标签不转大写
//   9 全部看过是下划线文字    10 同看面板第二句不再以「已打开。」「On.」开头    11 状态行展开超过四成时底部渐隐
//   12 星和时间用同一个条件    13 品牌和报警格隔 8px    14 时长和主播名的间距；没有时长时没有「·」
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeDoc, makeItem } from "./guard-dom.mjs";
import { loadDesktop, hello, T, web } from "./desktop-page.mjs";
import { SAMPLE, st } from "./flash-fixtures.mjs";
import { RED, AMBER, NOTE, STATE as GUARD_STATE, UID_A, comment, event } from "./guard-fixtures.mjs";

const require = createRequire(import.meta.url);
const RAW_CSS = web("style.css");
const CSS = RAW_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
/** 单独写一条选择器的那条规则（逗号分隔的选择器表里的一项也算），返回花括号里的声明 */
const rule = (sel) => {
  const esc = sel.replace(/[.:()\[\]="*>+~#-]/g, "\\$&");
  const re = new RegExp("(?<=^|[},])\\s*" + esc + "\\s*(?:,[^{}]*)?\\{([^}]*)\\}", "g");
  const all = [...CSS.matchAll(re)].map((m) => m[1]);
  assert.ok(all.length, "样式表里没有 " + sel);
  return all.join(";");
};
/** 选择器表里含有 sel 的所有规则的声明（sel 前后可以有别的选择器） */
const ruleHaving = (sel) => {
  const out = [];
  for (const m of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].split(",").map((s) => s.trim()).includes(sel)) out.push(m[2]);
  }
  assert.ok(out.length, "样式表里没有 " + sel);
  return out.join(";");
};
const hidden = (page, id) => page.el(id).classList.contains("hidden");
const calm = (extra = {}) => st(Object.assign({ attention: [], alerts: [], app_version: "0.9.0",
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));

// ---- 1 弹幕两行 ----------------------------------------------------------------------------------------------

test("第 1 条：带标签的弹幕固定两行——头里只有名字和时间，标签 · 说明在第二行（.guard-line），短标签也是", () => {
  const G = require("../web/guard.js");
  const doc = makeDoc();
  const item = makeItem(doc);
  const ctx = { state: GUARD_STATE, marked: {}, onMark() {} };
  // 红级（有说明）、琥珀（有说明）、弱信号（只有标签，没有说明）三种
  for (const [name, guard] of [["红", RED], ["琥珀", Object.assign({}, AMBER, { rv: "agree" })], ["弱", NOTE]]) {
    const it = makeItem(doc);
    G.guardDecorateComment(doc, it, comment({ guard }), name === "弱" ? Object.assign({}, ctx, { state: Object.assign({}, GUARD_STATE, { weak: true }) }) : ctx);
    const head = it.querySelector(".cmt-head"), line = it.querySelector(".guard-line");
    assert.ok(line, name + "：有第二行");
    assert.equal(head.querySelector(".guard-pill"), null, name + "：标签不在头里");
    assert.ok(line.querySelector(".guard-pill"), name + "：标签在第二行");
    assert.equal(it.children[1], line, name + "：第二行紧跟着头");
  }
  // 琥珀：标签、「 · 」、说明，说明还是那个 .guard-note（文字不变，别的测试靠它）
  G.guardDecorateComment(doc, item, comment({ guard: Object.assign({}, AMBER, { rv: "agree" }) }), ctx);
  const line = item.querySelector(".guard-line");
  assert.deepEqual(line.children.map((c) => c.cls[0]), ["guard-pill", "guard-sep", "guard-note"]);
  assert.equal(line.querySelector(".guard-note").textContent, "句子很短，没有问号 · 模型意见：同意规则");
  assert.match(line.querySelector(".guard-sep").textContent, /^\u00a0· $/, "「·」贴着标签（不换行空格），后面一个普通空格");
  // 头里只剩名字、时间文字、星按钮（☆）
  assert.deepEqual(item.querySelector(".cmt-head").children.map((c) => c.cls.join(" ")), ["", "guard-part guard-mark-btn"]);
  // 只有标签、没有说明（弱信号）：没有「·」
  const weak = makeItem(doc);
  G.guardDecorateComment(doc, weak, comment({ guard: NOTE }), { state: Object.assign({}, GUARD_STATE, { weak: true }), marked: {} });
  assert.deepEqual(weak.querySelector(".guard-line").children.map((c) => c.cls[0]), ["guard-pill"]);
  // 重画（换成别的）：旧的第二行撤干净，不叠加
  G.guardDecorateComment(doc, item, comment({ guard: RED }), ctx);
  assert.equal(item.querySelectorAll(".guard-line").length, 1);
});

test("第 1 条：留意页每一条也是两行——名字和时间（时间在后、贴右）、标签 · 说明；说明和弹幕栏一样用次要字色", () => {
  const G = require("../web/guard.js");
  const doc = makeDoc();
  const box = doc.createElement("div");
  const ev = event({ id: "g2", cat: "accuse_claim", lvl: "amber", amb: "pending", rv: "unsure", ts: 1760000020,
                     sample: { cid: "c2", user: "Lupita", text: "es falso", uid: "11", handle: "lupita" } });
  G.guardRenderEvents(doc, box, { g2: ev }, { marked: {} });
  const row = box.querySelector(".guard-ev-row");
  assert.deepEqual(row.querySelector(".gev-top").children.map((c) => c.cls[0]), ["gev-user", "gev-time"], "第一行只有名字和时间");
  assert.deepEqual(row.querySelector(".gev-line").children.map((c) => c.cls[0]), ["guard-pill", "guard-sep", "gev-note"]);
  assert.equal(row.querySelector(".gev-note").textContent, "命中的词条还没确认 · 模型意见：拿不准");
  // 没有说明（红级、没有复核）：只有标签
  const red = doc.createElement("div");
  G.guardRenderEvents(doc, red, { g1: event() }, { marked: {} });
  assert.deepEqual(red.querySelector(".gev-line").children.map((c) => c.cls[0]), ["guard-pill"]);
});

test("第 1 条：说明一律 --label-2（红级、黄级都是），时间贴右；标签的黄和红留在标签字上", () => {
  for (const sel of [".guard-note", ".gev-note", ".guard-line", ".gev-line", ".guard-sep"]) {
    assert.match(rule(sel), /color:\s*var\(--label-2\)/, sel + " 用次要字色");
  }
  assert.doesNotMatch(CSS, /\.cmt-item\.guard-(alert|amber)\s+\.guard-(note|line)\s*\{[^}]*color/, "不为红、黄另设说明颜色");
  assert.match(rule(".gev-time"), /margin-left:\s*auto/, "留意页的时间贴右");
  assert.match(rule(".guard-pill.alert"), /color:\s*var\(--critical\)/);
  assert.match(rule(".guard-pill.amber"), /color:\s*var\(--attention\)/);
  assert.match(ruleHaving(".guard-line .guard-pill:not(.weak)"), /padding-left:\s*0/, "第二行从名字同一条左边线起");
});

// ---- 2 闪购那一格：所有要处理的句子在截止时间前面 ------------------------------------------------------------------

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";

  test(name("第 2 条：要处理的句子不管几句都在截止时间前面——主句、其余几句（#flash-detail）、截止时间、按钮一排"), () => {
    const html = web("index.html");
    const at = (id) => html.indexOf('id="' + id + '"');
    assert.ok(at("flash-approve") < at("flash-headline") && at("flash-headline") < at("flash-detail")
              && at("flash-detail") < at("flash-cutoff") && at("flash-cutoff") < at("flash-ctl"), "页面上的先后");
    const page = loadDesktop({ lang });
    // 三件要处理的事：有商品停了、专用 Chrome 停在登录页、确认框点了不批准而暂停，外加截止时间
    const state = calm({ cutoff_ms: T * 1000 + 3 * 3600 * 1000, attention: ["page", "stuck", "paused"], stuck_count: 1,
                         page: "login_required", paused_reason: "user_interaction" });
    state.products[0].stuck = true;
    hello(page, { flash_sale: state, flash_start_enabled: true });
    page.el("flash-btn").click();
    const attn = [page.el("flash-headline").textContent, ...page.el("flash-detail").children.map((p) => p.textContent)];
    assert.ok(attn.length >= 3, "至少三句要处理的：" + JSON.stringify(attn));
    assert.ok(!hidden(page, "flash-headline") && !hidden(page, "flash-detail") && !hidden(page, "flash-cutoff"));
    assert.ok(page.el("flash-detail").children.every((p) => p.classList.contains("attn")), "其余几句都是要处理的");
    assert.doesNotMatch(page.el("flash-detail").textContent, /截止时间|Cutoff/);
    assert.match(page.el("flash-cutoff").textContent, lang === "zh" ? /^截止时间：/ : /^Cutoff: /);
  });

  // ---- 3 暂停 ------------------------------------------------------------------------------------------------

  test(name("第 3 条：确认框点了不批准而暂停——标题写「已暂停」、颜色照旧黄（tone 还是 attn）；那句话写后果，有「继续」和没有各一句"), () => {
    const paused = (extra = {}) => calm(Object.assign({ attention: ["paused"], paused_reason: "user_interaction" }, extra));
    const T2L = (zh, en) => (lang === "en" ? en : zh);
    const page = loadDesktop({ lang });
    // 有「继续」按钮（发布闸开着）
    hello(page, { flash_sale: paused(), flash_start_enabled: true });
    const chip = page.el("flash-state");
    assert.equal(chip.textContent, T2L("已暂停", "Paused"));
    assert.equal(chip.getAttribute("data-tone"), "attn", "颜色照旧黄：tone 还是 attn");
    assert.equal(page.el("flash-headline").textContent,
                 T2L("已暂停：有一项没批准。点继续之前，不会自动续开任何闪购。",
                     "Paused: an approval was declined. No flash sale renews automatically until you resume."));
    assert.ok(page.el("flash-headline").classList.contains("attn"));
    assert.match(page.el("flash-btn").title, new RegExp(T2L("已暂停", "Paused")), "顶栏小格的 title 跟着写已暂停");
    assert.ok(page.el("flash-btn").classList.contains("attn") || page.el("flash-btn").classList.contains("warn"), "小格照旧变黄");
    // 没有「继续」按钮（发布闸关着）：叫人去闪购助手的面板上点
    const gated = loadDesktop({ lang });
    hello(gated, { flash_sale: paused(), flash_start_enabled: false });
    assert.equal(gated.el("flash-headline").textContent,
                 T2L("已暂停：有一项没批准。在闪购的面板上点继续之前，不会自动续开任何闪购。",
                     "Paused: an approval was declined. No flash sale renews automatically until you resume it from the Flash Sale panel."));
    assert.equal(gated.el("flash-state").getAttribute("data-tone"), "attn");
    // 两句话都不说「所有闪购都停了」
    for (const t of [page.el("flash-headline").textContent, gated.el("flash-headline").textContent]) {
      assert.doesNotMatch(t, /所有闪购都停|all flash sales (are )?stopped/i);
    }
  });

  test(name("第 3 条：别的原因也在时标题还是「要处理」；其余暂停原因、没暂停的标题不变；要不要处理的判断不动"), () => {
    const T2L = (zh, en) => (lang === "en" ? en : zh);
    const text = (state) => { const p = loadDesktop({ lang }); hello(p, { flash_sale: state }); return [p.el("flash-state").textContent, p.el("flash-state").getAttribute("data-tone")]; };
    const base = { attention: ["paused"], paused_reason: "user_interaction" };
    assert.deepEqual(text(calm(base)), [T2L("已暂停", "Paused"), "attn"]);
    assert.deepEqual(text(calm(Object.assign({}, base, { approvals_pending: 2 }))), [T2L("要处理", "Needs attention"), "attn"], "还有事在等批准");
    assert.deepEqual(text(calm(Object.assign({}, base, { attention: ["paused", "page"], page: "captcha" }))), [T2L("要处理", "Needs attention"), "attn"], "页面也要处理");
    const stuck = calm(base); stuck.products[0].stuck = true;
    assert.deepEqual(text(stuck), [T2L("要处理", "Needs attention"), "attn"], "有商品卡住");
    assert.deepEqual(text(calm({ attention: ["paused"], paused_reason: "captcha", page: "ok" })), [T2L("要处理", "Needs attention"), "attn"], "验证码暂停不是不批准");
    assert.deepEqual(text(calm({ attention: [], paused_reason: "user_interaction" }))[1] === "attn", false, "后端没算要处理：判断不动，不变黄");
    const calmText = text(calm());
    assert.deepEqual([calmText[0].split(" · ")[0], calmText[1]], [T2L("运行中", "Running"), "ok"], "没暂停：照旧");
  });
}

test("第 3 条：术语表里有「已暂停 / Paused」和两句新话", () => {
  const doc = require("node:fs").readFileSync(new URL("../docs/i18n-style.md", import.meta.url), "utf8");
  for (const s of ["已暂停：有一项没批准。点继续之前，不会自动续开任何闪购。",
                   "Paused: an approval was declined. No flash sale renews automatically until you resume.",
                   "已暂停：有一项没批准。在闪购的面板上点继续之前，不会自动续开任何闪购。",
                   "Paused: an approval was declined. No flash sale renews automatically until you resume it from the Flash Sale panel."]) {
    assert.ok(doc.includes(s), "术语表缺：" + s);
  }
});

// ---- 4 禁用的图标按钮 ----------------------------------------------------------------------------------------

test("第 4 条：禁用的图标按钮字色用 --text-3，悬停不变亮、不换底（.btn.icon 压过了 .btn:disabled）", () => {
  const dis = ruleHaving(".btn.icon:disabled");
  assert.match(dis, /color:\s*var\(--text-3\)/);
  assert.match(dis, /background-color:\s*transparent/, "悬停时不换底");
  assert.match(ruleHaving(".panel-head .btn.icon:disabled"), /color:\s*var\(--text-3\)/, "标题行里那一档的具体度也压得过 .panel-head .btn.icon");
  // 写在 :hover 那条后面（同具体度时后写的算）
  assert.ok(CSS.indexOf(".btn.icon:disabled") > CSS.indexOf(".btn.icon:hover"));
});

// ---- 5 弹幕格最小高度 ----------------------------------------------------------------------------------------

for (const lang of ["zh", "en"]) {
  test("第 5 条：子行没露出来时最小高度不算那 34px；露出来（评论流断开、本场重新启用）才算，露出的东西收起又撤掉（" + lang + "）", () => {
    assert.match(rule("#comment-panel"), /--cmt-subline-h:\s*0px/);
    assert.match(rule("#comment-panel.has-subline"), /--cmt-subline-h:\s*34px/);
    assert.match(rule("#comment-panel.open"), /var\(--cmt-subline-h\)/, "最小高度还是按这个变量算");
    const page = loadDesktop({ lang });
    hello(page);
    const panel = page.el("comment-panel");
    page.push({ type: "comment_source", backend: "connected" });
    assert.ok(!panel.classList.contains("has-subline"), "连上了：子行收起，不算");
    page.push({ type: "comment_source", backend: "disconnected" });
    assert.ok(panel.classList.contains("has-subline"), "断开：子行露出来");
    page.push({ type: "comment_source", backend: "connected" });
    assert.ok(!panel.classList.contains("has-subline"), "又连上：撤掉");
    // 熔断后子行里露出「本场重新启用」
    page.push({ type: "config", guard_state: Object.assign({}, GUARD_STATE, { backend: "claude", status: "tripped", lag_sec: 12, unreviewed: 3 }) });
    assert.ok(!hidden(page, "guard-reenable-cap"));
    assert.ok(panel.classList.contains("has-subline"), "按钮露出来：算");
    page.push({ type: "config", guard_state: GUARD_STATE });
    assert.ok(hidden(page, "guard-reenable-cap"));
    assert.ok(!panel.classList.contains("has-subline"), "按钮收起：撤掉");
  });
}

// ---- 6 留意页的底色跟圆角 ------------------------------------------------------------------------------------

test("第 6 条：留意页（.guard-drawer）有自己的底色，底边两个角跟着弹幕格的圆角（--r-group）", () => {
  const r = rule(".guard-drawer");
  assert.match(r, /background:\s*var\(--surface\)/);
  assert.match(r, /border-radius:\s*0 0 var\(--r-group\) var\(--r-group\)/);
  assert.match(rule(".panel"), /border-radius:\s*var\(--r-group\)/, "弹幕格自己的圆角就是这个");
});

// ---- 7 标为已看折行 -------------------------------------------------------------------------------------------

test("第 7 条：「标为已看」不留左右内边距和外边距——折到第二行时和上一行左边对齐", () => {
  const r = rule(".alert-line .cond-act");
  assert.match(r, /padding:\s*0\s*[;}]|padding:\s*0;/);
  assert.match(r, /margin:\s*0\s*[;}]|margin:\s*0;/);
  assert.doesNotMatch(r, /margin-left:\s*2px/);
});

// ---- 8 状态标签不转大写 ---------------------------------------------------------------------------------------

for (const lang of ["zh", "en"]) {
  test("第 8 条：状态标签（.state-chip，「Skipped (backlog)」）照原文大小写，语言码照旧转大写（" + lang + "）", () => {
    assert.match(rule(".cap .lang-chip"), /text-transform:\s*uppercase/, "语言码照旧大写");
    assert.match(rule(".cap .state-chip"), /text-transform:\s*none/);
    assert.ok(CSS.indexOf(".cap .state-chip {") > CSS.indexOf(".cap .lang-chip {"), "写在 .lang-chip 后面（同具体度）");
    const page = loadDesktop({ lang });
    hello(page);
    page.push({ type: "caption", id: 7, ts: T, original: "hola", translated: null, translate_state: "dropped", src_lang: "es", target_lang: "zh-CN" });
    const chips = page.el("history").querySelectorAll(".state-chip");
    assert.ok(chips.length >= 1 && chips[0].classList.contains("lang-chip"), "状态标签是 .lang-chip.state-chip");
    assert.equal(chips[0].textContent, lang === "en" ? "Skipped (backlog)" : "翻译已跳过（积压）", "字是原文大小写，大小写不靠 JS 改");
  });
}

// ---- 9 全部看过 -----------------------------------------------------------------------------------------------

test("第 9 条：「全部看过 / All Seen」画成下划线文字（常规字重、没有框），点了做什么不变", () => {
  const r = ruleHaving("#guard-bar-seen");
  assert.match(r, /text-decoration:\s*underline/);
  assert.match(r, /font-weight:\s*400/);
  assert.match(r, /box-shadow:\s*none/);
  assert.match(r, /background:\s*transparent/);
  assert.match(ruleHaving("#guard-bar-seen:hover"), /box-shadow:\s*none/, "悬停也没有框");
  const html = web("index.html");
  assert.match(html, /<button id="guard-bar-seen" class="btn small"[^>]*data-en="All Seen">全部看过<\/button>/, "元素、文字、id 不变");
});

// ---- 10 同看面板第二句 ----------------------------------------------------------------------------------------

for (const lang of ["zh", "en"]) {
  test("第 10 条：同看面板第二句不再以「已打开。」「On.」开头（" + lang + "）；后端那句同样", () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push({ type: "viewer", on: true, ip: "192.168.1.5", url: "http://192.168.1.5:8766/#k=fake", viewers: 2, max_viewers: 12, note: "" });
    const desc = page.el("share-desc").textContent;
    assert.equal(desc, lang === "en"
      ? "On a phone connected to the same Wi-Fi, scan the QR code or open the link below."
      : "手机连同一个 Wi-Fi，扫下面的二维码，或打开下面的链接。");
    assert.doesNotMatch(desc, /^(已打开。|On\.)/);
  });
}

// ---- 11 状态行展开渐隐 ----------------------------------------------------------------------------------------

test("第 11 条：状态行展开、超过窗口四成要滚时，底部同样 24px 渐隐（跟闪购、报警格同一套按滚动位置换的写法）", () => {
  const at = RAW_CSS.indexOf("@supports (animation-timeline: scroll())");
  assert.ok(at > 0);
  const block = RAW_CSS.slice(at, RAW_CSS.indexOf("\n}\n", at));
  assert.match(block, /\.conditions\.open \.cond-list\s*\{[^}]*animation:\s*cut-edge/, "展开的状态行清单用 cut-edge");
  assert.match(block, /\.panel\.open\.cap-flash > \.panel-body/, "闪购格那条还在");
  assert.match(CSS, /@keyframes cut-edge\s*\{[^}]*transparent, black 24px/, "渐隐高度是 24px");
  assert.match(rule(".conditions.open .cond-list"), /max-height:\s*var\(--cond-max\)/, "最高占窗口四成（40vh）");
});

// ---- 12 星和时间用同一个条件 ----------------------------------------------------------------------------------

test("第 12 条：藏时间和露出星用同一个条件（鼠标移上、或这一条里有键盘焦点），不再是一个 :focus-within、一个 :focus-visible", () => {
  const hideSel = ".cmt-item:focus-within .cmt-head > .cmt-time", starSel = ".cmt-item:focus-within .guard-mark-btn";
  assert.match(ruleHaving(hideSel), /visibility:\s*hidden/);
  assert.match(ruleHaving(starSel), /opacity:\s*1/);
  assert.match(ruleHaving(".cmt-item:hover .cmt-head > .cmt-time"), /visibility:\s*hidden/);
  assert.match(ruleHaving(".cmt-item:hover .guard-mark-btn"), /opacity:\s*1/);
});

// ---- 13、14 状态条：品牌的间隔、时长和主播名的间距 --------------------------------------------------------------

test("第 13 条：品牌占状态词后面到小格之间剩下的地方，放不下约 4 个字符（68px）就折到第二行被 .brand-slot 裁掉（纯样式，没有脚本）", () => {
  const html = web("index.html");
  assert.match(html, /<span class="brand-slot"><span id="active-brand-tag" class="active-brand-tag hidden"><\/span><\/span>/);
  const tag = rule(".active-brand-tag");
  assert.match(tag, /flex:\s*1 1 68px/, "放不下 68px 就折行");
  assert.match(tag, /min-width:\s*0/, "不再有 48px 的下限（缩到 48px 时只剩「Lu…」还压着小格）");
  assert.doesNotMatch(tag, /min-width:\s*48px/);
  const at = RAW_CSS.indexOf("@media (min-width: 1200px)");
  const block = RAW_CSS.slice(at, RAW_CSS.indexOf("\n}\n", at));
  assert.match(block, /\.brand-slot\s*\{[^}]*flex-wrap:\s*wrap[^}]*height:\s*18px[^}]*overflow:\s*hidden/, "槽：一行高、折行、裁掉第二行");
  assert.match(block, /\.strip-status\s*\{\s*flex:\s*1 1 0/, "状态区占满到小格的左边（槽才有宽度可量）");
  assert.match(block, /\.brand-slot::before\s*\{[^}]*content:\s*""[^}]*height:\s*18px/, "槽里先放一个没有宽度、一行高的空块：折行盒子里第一个东西不会折走，没有它品牌放不下时只会缩到几个像素");
  assert.match(rule(".brand-slot"), /display:\s*none/, "1200 以下不显示（品牌写在字幕区标题行）");
  // 没有任何量尺寸的脚本：app.js 里品牌只管显示、隐藏
  const app = web("app.js");
  const fn = app.slice(app.indexOf("function updateActiveBrandTag"), app.indexOf("function updateActiveBrandTag") + 1500);
  assert.doesNotMatch(fn, /offsetWidth|getBoundingClientRect|clientWidth|scrollWidth|ResizeObserver/);
});

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";
  const T2L = (zh, en) => (lang === "en" ? en : zh);

  test(name("第 14 条：「·」只在状态词和已播时长之间；连接中、重新连接中没有时长，状态词和主播名之间只留空隙"), () => {
    const text = (page) => page.el("status-text").textContent;
    const page = loadDesktop({ lang });
    hello(page, { session_started_at: T - 4369 });
    assert.equal(text(page), T2L("直播中", "Live") + " · 01:12:49 @luna_demo", "有时长：「·」在状态词和时长之间，时长和主播名之间没有");
    // 主播名前面永远没有「·」：连接中（还没播上过）、播到一半重连、停了的断线
    const connecting = loadDesktop({ lang });
    hello(connecting, { status: { state: "connecting", detail: "" } });
    assert.doesNotMatch(text(connecting), /·/, "连接中：" + text(connecting));
    assert.match(text(connecting), /@luna_demo$/);
    assert.equal(text(connecting).replace(/\s+/g, " ").includes(" @luna_demo"), true, "状态词和主播名之间有空格（读屏、复制出来不粘在一起）");
    page.push({ type: "status", state: "connecting", detail: "" });
    assert.doesNotMatch(text(page), /·/, "播到一半重连、没有时长：" + text(page));
    page.push({ type: "status", state: "live", detail: "" });
    assert.match(text(page), /· \d\d:\d\d:\d\d @luna_demo$/, "回到直播中：时长回来，「·」只有一个");
    assert.equal(text(page).split("·").length, 2);
    // 直播中但没有开播时间（后端没给）：没有时长，也没有「·」
    const noClock = loadDesktop({ lang });
    hello(noClock);
    assert.doesNotMatch(text(noClock), /·/, "没有时长：" + text(noClock));
  });

  test(name("第 14 条：主播名前的间距是 var(--handle-gap, 8px)：1200 以上和 860 以下 8px，860–1199 单独一档"), () => {
    assert.match(rule('.status-text [translate="no"]'), /margin-left:\s*var\(--handle-gap,\s*8px\)/);
    const at = RAW_CSS.indexOf("@media (min-width: 860px) and (max-width: 1199.98px)");
    assert.ok(at > 0);
    const block = RAW_CSS.slice(at, RAW_CSS.indexOf("\n}\n", at));
    assert.match(block, /\.status-text\s*\{\s*--handle-gap:\s*\d+px/, "860–1199 这一档有自己的值");
    // 别的档不改它
    const outside = RAW_CSS.slice(0, at) + RAW_CSS.slice(at + block.length);
    assert.doesNotMatch(outside, /--handle-gap:\s*\d/, "只有 860–1199 那一档改它");
  });
}
