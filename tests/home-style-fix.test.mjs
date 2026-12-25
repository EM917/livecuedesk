// 首页样式小改 11 条（第三步补改）：直接读 web/style.css、web/index.html，钉住每一条别回来。
// 不起浏览器、不跑页面脚本；版面上量得出来的那一半在页面扫描（tests/test_i18n_dom.py 的 hm- 场景）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (n) => readFileSync(new URL("../web/" + n, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const HTML = read("index.html");
const CSS = read("style.css").replace(/\/\*[\s\S]*?\*\//g, "");

/* 规则表：[{ sel, body, at }]，@media 一层 */
function parse(text) {
  const out = []; const stack = []; let pre = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") {
      const head = pre.trim(); pre = "";
      if (head.startsWith("@") && !head.startsWith("@keyframes")) { stack.push(head); continue; }
      const end = text.indexOf("}", i);
      out.push({ sel: head.replace(/\s+/g, " "), body: text.slice(i + 1, end), at: stack.join(" ") });
      i = end;
    } else if (ch === "}") { stack.pop(); pre = ""; } else pre += ch;
  }
  return out;
}
const RULES = parse(CSS);
const decl = (body) => { const m = {}; for (const d of body.split(";")) { const k = d.indexOf(":"); if (k > 0) m[d.slice(0, k).trim()] = d.slice(k + 1).trim(); } return m; };
/** 选择器表里有这一项的规则合并后的声明（at：@ 前导必须包含它；不给 = 只看最外层） */
const get = (sel, at) => {
  const merged = {}; let n = 0;
  for (const r of RULES) {
    if (at === undefined ? r.at !== "" : !r.at.includes(at)) continue;
    if (!r.sel.split(",").map((s) => s.trim()).includes(sel)) continue;
    n++; Object.assign(merged, decl(r.body));
  }
  assert.ok(n, "样式表里没有 " + sel + (at ? "（" + at + "）" : ""));
  return merged;
};
const px = (v) => { if (String(v).trim() === "0") return 0; const m = /^(-?[\d.]+)px$/.exec(String(v).trim()); assert.ok(m, "不是 px：" + v); return Number(m[1]); };
const tokens = {}; for (const m of CSS.matchAll(/(--[\w-]+):\s*([\d.]+)px/g)) tokens[m[1]] = Number(m[2]);
const size = (v) => { const m = /^var\((--[\w-]+)\)$/.exec(v.trim()); return m ? tokens[m[1]] : px(v); };

test("A1 字幕卡片展开区：「翻译引擎 / Translation Engine」小标题在、中英对、下拉指着它", () => {
  const h = /<h4 id="engine-title" class="set-sub" data-en="Translation Engine">翻译引擎<\/h4>/.exec(HTML);
  assert.ok(h, "引擎行上面该有 #engine-title（.set-sub，中文翻译引擎、data-en Translation Engine）");
  assert.match(HTML, /<select id="engine-select" aria-labelledby="engine-title">/);
  const body = HTML.slice(HTML.indexOf('id="engine-body"'), HTML.indexOf('id="guard-card"'));
  assert.ok(body.indexOf('id="engine-title"') < body.indexOf('class="engine-row"'), "标题在引擎那一行上面");
  const r = get("#engine-title");
  assert.deepEqual(r.margin.split(/\s+/).map(size), [12, 0, 6], "上 12、下 6");
});

test("建 1 启动自检那一行补回灯：8px、跟 #sc-icon 的类走、断线虚线圈、尺寸写 px", () => {
  const base = get("#sc-summary::before");
  assert.equal(px(base.width), 8); assert.equal(px(base.height), 8);
  assert.equal(base.content, '""');
  assert.equal(get("#sc-icon.green ~ #sc-summary::before").background, "var(--on)");
  assert.equal(get("#sc-icon.orange ~ #sc-summary::before").background, "var(--attention)");
  assert.equal(get("#sc-icon.red ~ #sc-summary::before").background, "var(--critical)");
  assert.match(get("body.offline #sc-icon ~ #sc-summary::before").border, /dashed/);
  assert.match(HTML, /id="sc-icon" class="set-icon gray"/, "#sc-icon 先于 #sc-summary（~ 才认得到）");
  assert.ok(HTML.indexOf('id="sc-icon"') < HTML.indexOf('id="sc-summary"'));
  assert.equal(get("#records .set-icon").display, "none", "其余几行不加灯");
});

test("建 3 闪购要处理的几行都是标准的一行（.ln），一样大；闪购自己不另设字号、粗细、颜色，好坏只靠圆点", () => {
  assert.match(HTML, /<div id="flash-helper-row" class="ln hidden">/);
  assert.doesNotMatch(CSS, /\.flash-headline|\.flash-line\.attn/);
  // 只有和本机后台断开的那两段例外（状态字变淡、写「—」），逐条列全：多一条就红
  assert.deepEqual(RULES.filter((r) => /#flash-(helper|detail|approve|cutoff)/.test(r.sel) && /font|color/.test(r.body)).map((r) => r.sel), [
    "#flash-helper-value",                                                        // 只有变淡的过渡
    "body.reconnecting #flash-helper-value, body.offline #flash-helper-value",
    "body.offline #flash-helper-value",
    "body.offline #flash-helper-value::after",
  ]);
  assert.deepEqual(get("#flash-helper-value"), { transition: "color 300ms ease" });
  assert.equal(get(".flash-plain .lamp").visibility, "hidden", "截止时间没有圆点，位置留着");
});

test("建 4 重连头 20 秒：卡片第二三行和记录与系统各行摘要也变淡，300ms 过渡", () => {
  for (const sel of ["body.reconnecting .tile .tv", "body.reconnecting #records .set-value"]) {
    assert.equal(get(sel).color, "var(--text-3)", sel);
  }
  assert.equal(get("body.reconnecting .tile .tile-state").color, "var(--text-3)", "原来那几条还在");
  assert.match(get(".tile .tv").transition, /color 300ms/);
  assert.match(get("#records .set-value").transition, /color 300ms/);
});

test("设计二轮 a：断线超过 20 秒（body.offline）卡片小字和记录与系统的摘要也是淡的，不会反而变亮", () => {
  for (const sel of ["body.offline .tile .tv", "body.offline #records .set-value"]) {
    assert.equal(get(sel).color, "var(--text-3)", sel);
  }
  assert.equal(get("body.offline .tile .tile-state").color, "var(--text-3)", "原来的 offline 那条还在");
});

test("设计二轮 b：出错说明展开后，第一行之后的每一段（.banner-rest 里的 .banner-line）段前留 6px", () => {
  assert.equal(px(get(".status-banner .banner-rest .banner-line")["margin-top"]), 6);
  assert.equal(get(".status-banner .banner-path").margin, "6px 0", "路径行原来的上下 6px 不变");
});

test("建 5 860–900 宽卡片名统一留两行高，断点不动", () => {
  const r = get(".tile .tn", "(min-width: 860px) and (max-width: 900px)");
  assert.equal(r["min-height"], "2.5em");
  assert.equal(get(".tile .tn")["line-height"], "1.25");
  assert.ok(CSS.includes("@media (min-width: 860px) {"), "五张一排的断点还是 860");
});

test("建 6 带标签弹幕第二行标签右边不留内边距", () => {
  assert.equal(get(".guard-line .guard-pill:not(.weak)")["padding-right"], "0");
  assert.equal(get(".guard-line .guard-pill:not(.weak)")["padding-left"], "0");
});

test("建 7 只有一条又带「详情」时右边的箭头不画；有「另有 N 条」或展开着照旧", () => {
  const r = get(".conditions:not(.has-label):not(.open) .cond-toggle");
  assert.equal(r.display, "none");
  assert.equal(get(".cond-toggle").display, "inline-flex");
  assert.equal(get(".conditions.has-toggle:not(.has-label):not(.open) .cond-first.cond-head")["padding-right"], "16px");
  assert.equal(get(".conditions.has-label .cond-first.cond-head")["padding-right"], "120px", "有标签时右边照旧让出");
});

test("建 8 记录与系统每行末尾用卡片那个箭头：#i-right、14px、右边 4px", () => {
  const rows = HTML.slice(HTML.indexOf('id="records"'), HTML.indexOf("</section>", HTML.indexOf('id="records"')));
  const spans = rows.match(/<span[^>]*class="set-chevron"[^>]*>[\s\S]*?<\/span>/g) || [];
  assert.equal(spans.length, 5, "五行");
  // 语言行那张卡片里不许引用 sprite（tests/i18n.test.mjs），它直接写 #i-right 的路径；别的四行用 <use>
  const PATH = "M6.25 4.5 9.75 8l-3.5 3.5";
  for (const s of spans) assert.ok(/<svg class="i"><use href="#i-right"\/><\/svg>/.test(s) || (s.includes(PATH) && /viewBox="0 0 16 16"/.test(s)), s);
  assert.ok(HTML.includes('<path d="' + PATH + '"/></symbol>'), "#i-right 的路径没变");
  assert.equal(spans.filter((s) => s.includes("#i-right")).length, 4);
  const r = get("#records .set-chevron");
  assert.equal(px(r.width), 14); assert.equal(px(r.height), 14);
  assert.equal(r.background, "none"); assert.equal(r.mask, "none");
  assert.equal(size(r["margin-right"]) + size(get("#records .set-row").padding.split(/\s+/)[1]), 4, "行的右内边距加箭头右外边距 = 4px");
  assert.equal(px(get("#records .set-chevron .i").width), 14);
});

test("建 9 首页 450–599：字标和切换同一行，状态条按内容高；窄于 450 照旧两行", () => {
  const at = "(min-width: 450px) and (max-width: 599.98px)";
  assert.equal(get("body.home .strip-status", at).flex, "0 1 auto");
  const s = get("body.home .strip", at);
  assert.equal(s.height, "auto"); assert.equal(s["min-height"], "52px");
  assert.equal(get(".strip-status", "(max-width: 599.98px)").flex, "1 0 100%", "直播画面的规则不动");
  assert.equal(get(":root", "(max-width: 599.98px)")["--strip-h"], "88px");
});

test("建 10 启动自检那一行有 scroll-margin-top，够让「记录与系统」标题露出", () => {
  const m = px(get("#selfcheck")["scroll-margin-top"]);
  // 标题一行 13px 字（行高按 1.4 约 19px）+ 下边距 10px + 发丝线 1px，至少 30px
  assert.ok(m >= 30 && m <= 40, "scroll-margin-top " + m);
});

test("第 11 条 860–1199：没有已播时长时状态词和主播名隔 8px", () => {
  const at = "(min-width: 860px) and (max-width: 1199.98px)";
  assert.equal(get(".status-text", at)["--handle-gap"], "3px");
  assert.equal(get(".status-text:not(.has-elapsed)", at)["--handle-gap"], "8px");
});
