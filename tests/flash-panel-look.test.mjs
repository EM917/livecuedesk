// 卖家后台里的闪购面板（用户脚本 flash/tiktok-flash-sale-autoroll.user.js 画的那块）：改样子不许改到的几件事，直接读脚本钉住。
//
// 面板盖在卖家后台上面，脚本还会回头读日志、按 id 找按钮，所以这一块只许动样子：
// - 占的地方不变：宿主在右下角 12px、层级、.box 宽 380、最高 min(64vh, …) 那个算式、.5px 边框、标题条 42px 高
//   （最小化以后就剩标题条），不加全局 box-sizing（会把 380 的宽算进边框）；
// - 「批准」「不批准」两颗按钮的次序（批准在前、在左）和它们点下去走的那两条路，「开始 / 停止 / 继续」那颗按钮的三条路；
// - 模板里的 id 一个不少；
// - 颜色的意思：绿 = 在运行；黄 = 要人处理（等批准、暂停、已停、没在工作）；不用第四种颜色，字对底 4.5:1、控件边 3:1；
//   固定浅色、不用毛玻璃、不用 color-mix / 容器查询、不新加 :has；
// - 英文表 C8–C18：按钮、标题、设置行名改成 Title Case；引用它们的整句照旧（一个字不动）；问题框标题去掉 🙋 以后照样翻得出来。
// 不起浏览器、不跑脚本（英文表那几段单独拿出来在 node 里求值）。在真页面里量位置、点按钮的检查在仓库外的工具里。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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
  const want = ["apAll", "apBox", "apCard", "apClear", "apDot", "apHint", "apHintRow", "apMore", "apNeed", "apNote", "apSum", "apSumT", "apTbl", "ask", "c_allRounds", "c_countdownSec",
    "c_def", "c_durationMin", "c_intervalSec", "c_msg", "c_perRound", "c_reset", "c_tmp", "cfgBox", "cfgEdit", "cfgSum", "clk", "cold", "coldAll", "coldAllN", "coldAllOff", "coldAllOn",
    "coldSt", "cutBox", "cutClr", "cutEdit", "cutIn", "cutMsg", "cutSet", "cutSum", "gwOn", "gwRead", "gwSt", "gwTbl", "home", "jos", "laNote", "lang", "leader", "leaderMsg",
    "leaderNote", "loadAll", "log", "min", "mode", "pcount", "run", "st", "tbl", "topnDec", "topnInc", "topnV", "why"].sort();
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

test("「开始 / 停止 / 继续」那颗按钮：点下去的三条路不变，样子只靠类名〔改坏：把 stop('panel') 换掉〕", () => {
  assert.ok(SRC.includes(`  ui.$('#run').onclick = () => {
    userGestureSetup();
    if (!S.running) { cmdNote('start', 'accepted', 'panel'); startWithReload(); }
    else if (S.paused) { cmdNote('resume', 'accepted', 'panel'); resume(); }
    else { cmdNote('stop', 'accepted', 'panel'); stop('panel'); }
  };`));
  const body = fnBody("renderPanel");
  assert.ok(body.includes("run.textContent = !S.running ? '▶ 开始自动续开' : S.paused ? '▶ 继续' : '⏸ 停止';"), "按钮上的字变了（中控、日志、说明都按这几个字）");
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
  assert.equal(prop(".why.bad::before", "background"), "var(--attn)");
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
  assert.equal((STYLE.match(/:has\(/g) || []).length, 2, ":has 只许是原来那两条（直接跳模式下不需要）");
});

// ── 英文表：C8–C18 ──
const CATALOG = between(SRC, "/* EN-CORE BEGIN */", "/* EN-CATALOG END */");
const toEn = new Function(`${CATALOG}\nreturn makeToEn(EN_TEXT, EN_PAT);`)();

test("英文表 C9–C18：按钮、标题、设置行名是 Title Case，弯撇号；引用它们的整句一个字不动〔改坏：Read List 改回 Read list〕", () => {
  const want = { "加载全部商品": "Load All", "读取列表": "Read List", "清空批准": "Clear Approvals", "今天都批准": "Approve All for Today", "续开设置": "Restart Settings",
    "重新设置用": "Re-Setup Values", "临时使用": "Use for Now", "保存为默认": "Save as Default", "截止时间": "Cut-Off Time", "不批准": "Don’t Approve" };
  for (const [zh, en] of Object.entries(want)) assert.equal(toEn(zh), en, zh);
  assert.equal(toEn("闪购"), "Auto-restart", "面板标题照旧");
  assert.ok(fnBody("renderApprovals").includes("`Approve All for Today (${M})`"));
  // 整句照旧（第二节 7：只改按钮、标题、行名本身）
  assert.equal(toEn("列表还没读到:点「读取列表」,或者自己打开一次 Giveaway 面板"), 'List not read yet: click "Read list" or open the Giveaway panel once yourself');
  assert.equal(toEn("⏰ 已清除截止时间"), "⏰ Cut-off time cleared");
});

test("C8：问题框标题去掉 🙋（灯画在样式里），切英文时照样翻；日志那句带 🙋 的一字不变〔改坏：把正则改回只认带 🙋 的〕", () => {
  const body = fnBody("renderApprovals");
  assert.ok(body.includes("zhEn(`要你批准:${apLabel(a)}`, `Approval needed: ${apLabel(a)}`)"), "标题还带着 🙋 或者字变了");
  assert.ok(!/🙋/.test(body.split("\n").filter(l => !l.trim().startsWith("//")).map(l => l.replace(/\/\/.*$/, "")).join("\n")), "renderApprovals 里还画 🙋");
  assert.equal(toEn("要你批准:自动点 Start"), `Approval needed: ${toEn("自动点 Start")}`, "不带 🙋 的标题切英文时翻不出来");
  assert.equal(toEn("🙋 要你批准:自动点 Start"), `🙋 Approval needed: ${toEn("自动点 Start")}`, "带 🙋 的照旧翻成带 🙋 的");
  const log = "🙋 要你批准:续开用的数字。在闪购面板上点「批准」;批准之前这件事先不做,别的照常";
  assert.match(toEn(log), /^🙋 Approval needed: .*\. Click "Approve" on the Flash Sale panel; until you approve, only this waits and everything else keeps running$/);
  // 脚本回头读日志认的是 🙋 开头，日志那句照旧写 🙋
  assert.ok(SRC.includes("alarm(`🙋 要你批准:${a.desc}"));
  assert.ok(SRC.includes("if (txt.startsWith('🙋')) continue;"));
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
