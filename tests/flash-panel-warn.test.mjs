// 闪购面板提示条、系统通知的短写法（用户脚本里 WARN、ROWS 两块）：判断、日志、暂停原因都用中文原句，只在显示时换成「圆点 名称 状态 [详情]」。
// 这里直接从脚本源码里抽出每一处会报警、会进提示条的句子，照各个分支造出原句，逐句要求换得出来（中英都要有名称和状态，会发通知的还要有第二行）；
// 换不出来的必须登记在 PENDING 里（现在照旧整句显示）。源码里新加一句而两边都没有，这里就红。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../flash/tiktok-flash-sale-autoroll.user.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const between = (a, b) => { const i = SRC.indexOf(a), j = SRC.indexOf(b, i); assert.ok(i >= 0 && j > i, `找不到 ${a}`); return SRC.slice(i + a.length, j); };
const CATALOG = between("/* EN-CORE BEGIN */", "/* EN-CATALOG END */");
const WARN = between("/* WARN BEGIN */", "/* WARN END */");
const ROWS = between("/* ROWS BEGIN */", "/* ROWS END */");
const ASK = between("/* ASK BEGIN */", "/* ASK END */");
const CODE = SRC.slice(SRC.indexOf("/* WARN END */"));
const state = { lang: "zh" };
const apCore = between("  const apParse = ", "  const recurringFp = ");
const run = { S: { modalNoted: true }, asks: new Map() };   // 弹窗还开着没有、正在等批准的几件
const { warnView, warnNotice, coldWhy, askView, apLabel, gwShow, toEn, pl, CJK } = new Function("state", "S", "asks", `${CATALOG}
  const toEn = makeToEn(EN_TEXT, EN_PAT), curLang = () => state.lang, disp = s => (state.lang === 'en' ? toEn(s) : s), zhEn = (a, b) => (state.lang === 'en' ? b : a);
  const apParse = ${apCore}  function apDesc(fp) {${between("  function apDesc(fp) {", "\n  }\n")}\n  }
  ${ASK}
  ${WARN}
  return { warnView, warnNotice, coldWhy, askView, apLabel, gwShow, toEn, pl, CJK };`)(state, run.S, run.asks);
const inLang = (lang, fn) => { state.lang = lang; try { return fn(); } finally { state.lang = "zh"; } };
const view = (raw, live = false) => inLang("zh", () => warnView(raw, live));
const viewEn = (raw, live = false) => inLang("en", () => warnView(raw, live));

// ── 从源码里抽句子 ──
/* 某个函数的每一处调用，交回每处的参数（按最外层逗号拆开）。 */
function calls(name) {
  const out = [], re = new RegExp(`(?<![\\w.]|function )${name.replace(".", "\\.")}\\(`, "g");
  for (let m; (m = re.exec(CODE));) {
    const args = []; let d = 0, cur = "", q = [], i = re.lastIndex;
    for (; i < CODE.length; i++) {
      const c = CODE[i], top = q[q.length - 1];
      if (top === "'" || top === "`") {
        if (c === "\\") { cur += c + CODE[++i]; continue; }
        if (c === top) q.pop(); else if (top === "`" && c === "$" && CODE[i + 1] === "{") { q.push("{"); cur += "$"; i++; cur += "{"; continue; }
      } else if (c === "'" || c === "`") q.push(c);
      else if (c === "}" && top === "{") q.pop();
      else if (c === "(" || c === "[" || c === "{") { if (c === "{") q.push("{"); else d++; }
      else if (c === ")" || c === "]") { if (d === 0 && !q.length) break; d--; }
      else if (c === "," && d === 0 && !q.length) { args.push(cur.trim()); cur = ""; continue; }
      cur += c;
    }
    args.push(cur.trim()); out.push(args);
  }
  return out;
}
const constOf = n => { const m = new RegExp(`const ${n} = ('[^']*')`).exec(SRC); assert.ok(m, `找不到 ${n}`); return new Function(`return ${m[1]}`)(); };
const topNote = new Function(`return ${/const topNote = (h => \([\s\S]*?\));\n/.exec(SRC)[1]}`)();
const CFG = { cold: { stuckMs: 180e3, confirmStallMs: 180e3, parkLateMs: 180e3 } };
const base = { short: s => s, topNote, CFG, L: { name: "Red Dress (Fictional)" }, S: { paused: "", buyNow: true, listErr: null, loaded: 30, total: 59, cutoff: "23:00", hiddenSince: Date.now() - 75e3, globalFailures: 5, leftSetup: { name: "Red Dress (Fictional)", marked: true } },
  p: { title: "Red Dress (Fictional)", conflicts: 3, srchClash: 3 }, q: { title: "Red Dress (Fictional)" }, name: "Red Dress (Fictional)", C: { startStreak: 3, conflictN: 3, streak: 3, gone: 3 }, G: { failures: 3 }, SR: { value: "123456" }, a: { desc: "弹窗「Heads up」(按钮 OK / Cancel)" },
  m: null, txt: () => "Heads up", said: "Too fast", mins: 5, earlyBy: 30, loadedText: () => "30/59", ms: 200e3, coldUnseen: () => [1, 2], it: {}, LIST_ERR_ALARM: constOf("LIST_ERR_ALARM"), LIST_ERR_HOLD: constOf("LIST_ERR_HOLD") };
const more = { n: 3, what: "的轮间倒计时", errs: ["Bad value"], cold: true, ctx: { name: "Red Dress (Fictional)" }, hold: { pos: 1, n: 2 }, left: [1], why: "连着 3 次没设成", why0: "" };
const less = { n: 0, what: "", errs: [], cold: false, ctx: null, hold: { pos: 0, n: 2 }, left: [], why: "平台连着 3 次说商品已经有闪购,列表上却看不到" };
const L_ = [{ on: true }, { stallAt: Date.now() }, null];
const envs = [{ ...base, ...more }, { ...base, ...less, S: { ...base.S, buyNow: false, leftSetup: { name: "Red Dress (Fictional)", marked: false }, listErr: { alarmed: true } } }, { ...base, ...less, S: { ...base.S, listErr: { holdNoted: true } } }, { ...base, ...less, S: { ...base.S, listErr: {} } }];
const evalArg = arg => { const got = new Set(); for (const e of envs) for (const lb of /\bL\.on\b/.test(arg) ? L_ : [e.L]) got.add(new Function("e", `with (e) { return (${arg}); }`)({ ...e, L: lb })); return [...got]; };
// 参数是变量名的几处：句子在别处拼好，下面单独造
const INDIRECT = new Set(["reason", "t", "msg", "LIST_ERR_ALARM", "S.paused"]);
const runStopText = new Function("why", "n", between("  function runStopText(why, n) {\n", "\n  }\n"));
const STOPS = ["gap", "beat", "idle", "nolive", "cap", "six", "acct"].map(w => runStopText(w, 7));
const PARK = "开播前设好的 2 个还留在 TikTok 上(待开始);点「▶ 开始」以后,开播时脚本会接着点它们的 Start";

// 还没有短写法、照旧整句显示的：现在一句都没有。以后新加一句、字还没定，先登记在这里；写好了还留着也会红。
const PENDING = [];

const alarms = [], lives = [];
for (const [arg] of calls("alarm")) {
  if (INDIRECT.has(arg)) continue;
  if (arg.startsWith("runStopText(")) { alarms.push(...STOPS, ...STOPS.map(s => `${s}。${PARK}`)); continue; }
  if (arg.startsWith("'刷新前处于暂停状态")) continue;
  alarms.push(...evalArg(arg));
}
const pauses = calls("pause").filter(a => a.length === 2);
for (const [arg, loud] of pauses) { const all = evalArg(arg); (loud === "true" ? alarms : lives).push(...all); lives.push(...all); for (const r of all) alarms.push(`刷新前处于暂停状态,仍保持暂停:${r}`); }
for (const [arg] of calls("warns.push")) if (arg !== "S.paused" && !arg.includes("${e.t}")) lives.push(...evalArg(arg));
alarms.push(base.LIST_ERR_ALARM, base.LIST_ERR_HOLD);

test("源码里每一句报警、暂停原因、实时提示都换得出短写法（中英都有名称、状态，会发通知的有第二行）；换不出的都登记着〔改坏：把 WARN 里任意一行删掉〕", () => {
  assert.ok(new Set(alarms).size >= 50 && new Set(lives).size >= 14, `抽出来的句子太少（${new Set(alarms).size} / ${new Set(lives).size}），抽句子的写法要跟着改`);
  const used = new Set();
  run.asks.set("x", { fp: JSON.stringify({ head: "Heads up", btns: ["OK", "Cancel"] }), kind: "dialog", desc: base.a.desc, detail: "要点「OK」:Heads up" });   // 「要你批准」那句的问题从这里取（报警之前 askApproval 已经记下了）
  for (const [list, live] of [[alarms, false], [lives, true]]) for (const raw of new Set(list)) {
    assert.ok(typeof raw === "string" && !/undefined|NaN|\[object/.test(raw), `这句没造对：${raw}`);
    const v = view(raw, live), e = viewEn(raw, live), i = PENDING.findIndex(r => r.test(raw));
    if (i >= 0) { used.add(i); assert.equal(v, null, `已经有短写法了，从 PENDING 里删掉：${raw}`); continue; }
    assert.ok(v && e, `提示条认不出这句：${raw}`);
    for (const x of [v, e]) assert.ok(x.name && x.st, `没有名称或状态：${raw}`);
    assert.equal(e.id, v.id); assert.equal(e.more.length, v.more.length); assert.equal(e.notes.length, v.notes.length);
    const en = [e.name, e.st, e.push, ...e.notes, ...e.more].join("\n");
    assert.ok(!CJK.test(en), `英文里还有中文：${en}`);
    assert.ok(!/["'!;]|\.\.\.|please|undefined/i.test(en), `英文的标点或用词不对：${en}`);
    assert.ok(!/undefined/.test(JSON.stringify(v)), raw);
    if (!live && !/没批准/.test(raw)) assert.ok(v.push && e.push, `会发系统通知，却没有第二行：${raw}`);
  }
  run.asks.clear();
  assert.equal(used.size, PENDING.length, "PENDING 里有源码已经没有的句子：" + PENDING.filter((_, i) => !used.has(i)));
  // 变量传进去的几处只许是这几个，新加的要在这里认一下
  for (const [arg] of calls("alarm")) if (/^[\w.]+$/.test(arg)) assert.ok(INDIRECT.has(arg) || arg === "LIST_ERR_HOLD", `alarm(${arg})：这句从哪来的，测试不认识`);
});

test("还没登记短写法的句子照旧整句显示，一条不丢〔改坏：warnView 认不出时返回空对象〕", () => {
  const raw = "没见过的一句";
  assert.equal(view(raw), null);
  assert.equal(inLang("zh", () => warnNotice(raw)), raw);
  assert.equal(inLang("en", () => warnNotice("✋ Blocked")), "✋ Blocked");
});

const D = (v, ...keys) => keys.map(k => v[k]);
test("定稿的字逐条钉住（中 / 英）〔改坏：改掉任意一句〕", () => {
  // [原句, 实时?, 中文 [名称, 状态, 小字, 详情, 通知第二行], 英文同上]
  const rows = [
    ["出现验证码,已暂停。做完点「继续」", true, ["商品后台", "需要验证码", [], ["1. 完成页面上的验证码。", "2. 点「继续」。"], "完成后点「继续」"],
      ["LIVE Manager", "CAPTCHA required", [], ["1. Solve the CAPTCHA on the page.", "2. Click Resume."], "Solve it, then click Resume."]],
    ["你没批准重新设置闪购,已暂停。没问题就点「继续」,会再问你一次", true, ["闪购参数", "未批准", [], ["自动续开已暂停。", "点「继续」后会再次请求批准。"], ""],
      ["Flash Sale Values", "Not approved", [], ["Auto-restart is paused.", "Clicking Resume asks for approval again."], ""]],
    ["你没批准这个弹窗(「弹窗「Heads up」(按钮 OK / Cancel)」),已暂停。没问题就点「继续」", true, ["页面弹窗", "未批准", [], ["弹窗:「Heads up」", "自动续开已暂停。点「继续」恢复。"], ""],
      ["Page Pop-Up", "Not approved", [], ["Pop-up: “Heads up”", "Auto-restart is paused. Click Resume to continue."], ""]],
    ["全局连续失败 5 次,已整体暂停", true, ["自动续开", "连续失败 5 次", [], ["已暂停全部商品的自动续开。", "原因见日志。处理后点「继续」。"], "全部商品已暂停续开,点「继续」恢复"],
      ["Auto-Restart", "5 failures in a row", [], ["Auto-restart is paused for all products.", "See the log for causes, then click Resume."], "Restarts are paused for all products. Click Resume to continue."]],
    ["刷新前处于暂停状态,仍保持暂停:出现验证码,已暂停。做完点「继续」", false, ["自动续开", "已暂停", [], ["页面刷新前已暂停。", "1. 完成页面上的验证码。", "2. 点「继续」。"], "完成验证码后点「继续」"],
      ["Auto-Restart", "Paused", [], ["It was paused before the page reloaded.", "1. Solve the CAPTCHA on the page.", "2. Click Resume."], "Solve it, then click Resume."]],
    ["商品列表不在 Buy now 标签页,续不了。切回 Buy now 就好", true, ["商品列表", "未打开 Buy now", ["当前无法续开"], ["切回 Buy now 标签页后恢复。"], "当前无法续开,切回 Buy now 标签页"],
      ["Product List", "Buy now not open", ["Flash sales can’t restart right now"], ["Switch back to the Buy now tab to continue."], "Flash sales can’t restart. Switch back to the Buy now tab."]],
    ["找不到商品列表", true, ["商品列表", "未找到", ["当前无法续开"], ["检查 LIVE Manager 页面是否正常显示。"], "当前无法续开,检查 LIVE Manager 页面"],
      ["Product List", "Not found", ["Flash sales can’t restart right now"], ["Check that the LIVE Manager page is showing correctly."], "Flash sales can’t restart. Check the LIVE Manager page."]],
    ["商品列表出错了(System error),正在点 Retry 重新加载", true, ["商品列表", "重试中", [], ["页面显示 System error,正在点 Retry 重新加载。"], ""], ["Product List", "Retrying…", [], ["The page shows System error. Clicking Retry to reload."], ""]],
    [base.LIST_ERR_ALARM, true, ["商品列表", "无法加载", ["当前无法续开"], ["1. 点「停止」。", "2. 点「开始」,页面会刷新。"], "当前无法续开。点「停止」,再点「开始」"],
      ["Product List", "Can’t load", ["Flash sales can’t restart right now"], ["1. Click Stop.", "2. Click Start. The page reloads."], "Flash sales can’t restart. Click Stop, then Start."]],
    [base.LIST_ERR_HOLD, true, ["商品列表", "等待重试", [], ["1. 关闭打开的弹窗或 Giveaway 面板。", "2. 停止操作几秒后会自动重试,也可以点页面上的 Retry。"], "关闭弹窗或 Giveaway 面板后自动重试"],
      ["Product List", "Waiting to retry", [], ["1. Close any open pop-up or the Giveaway panel.", "2. Leave the page alone for a few seconds to retry automatically, or click Retry on the page."], "Close the pop-up or Giveaway panel to retry automatically."]],
    ["列表被刷回第一页了,正在把后面几页加载回来(已加载 30/59)…", true, ["商品列表", "加载中 30/59", [], [], ""], ["Product List", "Loading… 30/59", [], [], ""]],
    ["列表后面几页没加载出来(已加载 30/59),先不点 ↻,接着翻", true, ["商品列表", "未加载完 30/59", [], ["后几页未加载,仍在继续翻页。", "暂不点击 ↻ 刷新。"], ""],
      ["Product List", "Only 30/59 loaded", [], ["The last pages haven’t loaded. Still scrolling.", "↻ won’t be clicked for now."], ""]],
    ["正在往下翻,加载全部商品(30/?)…", true, ["商品列表", "加载中 30/?", [], [], ""], ["Product List", "Loading… 30/?", [], [], ""]],
    ["最久没看到:3 分钟", true, ["部分商品", "3 分钟未读取", [], ["已勾选的商品中,最久的一个已有 3 分钟没有出现在列表里。"], ""], ["Some Products", "Not seen for 3 min", [], ["The ticked product missing longest hasn’t appeared in the list for 3 min."], ""]],
    ["另一个 LIVE Manager 标签页在负责续开,本页不点击", true, ["本标签页", "待命", [], ["由另一个 LIVE Manager 标签页负责续开,本页不执行点击。"], ""], ["This Tab", "Standby", [], ["Another LIVE Manager tab handles restarts. This tab doesn’t click anything."], ""]],
    ["Giveaway 面板开着:自动发 Giveaway 在等你关掉它", true, ["Giveaway 面板", "未关闭", [], ["关闭后才能继续自动发布 Giveaway。"], ""], ["Giveaway Panel", "Still open", [], ["Close it to continue publishing giveaways automatically."], ""]],
    ["✋ 甲: 没货,设置窗口没关掉。点右上角 × 关掉(问 Discard 就点 Discard),不然别的也续不了", true, ["设置窗口", "未关闭", ["关闭前不续开其他商品"], ["甲:无库存,未提交。", "1. 点窗口右上角的 ×。", "2. 出现 Discard 时点 Discard。"], "在页面上关闭设置窗口,否则其他商品无法续开"],
      ["Setup Window", "Still open", ["Other products can’t restart until it’s closed"], ["甲: out of stock, not submitted.", "1. Click × at the top right of the window.", "2. If asked, click Discard."], "Close the setup window on the page so other products can restart."]],
    ["甲: 没货,设置窗口没关掉。点右上角 × 关掉(问 Discard 就点 Discard),不然别的也续不了", false, ["设置窗口", "关闭失败", [], ["甲:无库存,未提交。", "窗口仍打开时,其他商品不会续开。", "1. 点窗口右上角的 ×。", "2. 出现 Discard 时点 Discard。"], "在页面上关闭设置窗口,否则其他商品无法续开"],
      ["Setup Window", "Couldn’t close", [], ["甲: out of stock, not submitted.", "If the window is still open, other products can’t restart.", "1. Click × at the top right of the window.", "2. If asked, click Discard."], "Close the setup window on the page so other products can restart."]],
    ["✋ 甲: 设置窗口留给你了,还没提交。改好点 Set up,不要就点右上角 × 关掉。关掉前别的也不续", true, ["设置窗口", "未提交", ["关闭前不续开其他商品"], ["商品:甲", "提交:点 Set up。", "放弃:点窗口右上角的 ×。"], "在页面上提交或关闭设置窗口"],
      ["Setup Window", "Not submitted", ["Other products can’t restart until it’s closed"], ["Product: 甲", "To submit, click Set up.", "To discard, click × at the top right of the window."], "Submit or close the setup window on the page."]],
    ["已到截止时间 21:00", true, ["截止时间", "已到 21:00", ["不再续开和发布 Giveaway"], ["进行中的闪购和 Giveaway 照常结束。"], ""], ["Cut-Off Time", "Reached 21:00", ["No more restarts or giveaways"], ["Anything live runs to its end."], ""]],
    ["页面在后台已 75 秒;把它单独放一个窗口,别被挡住", true, ["页面", "在后台 75 秒", [], ["将此页面放在单独的窗口,避免被其他窗口遮挡。"], ""], ["Page", "In background 75 sec", [], ["Keep this page in its own window, not covered by others."], ""]],
    [STOPS[1], false, ["自动续开", "已停止", ["上次运行已中断"], ["上次运行在 7 分钟前中断,未自动继续。", "点「开始」可重新运行。"], "上次运行已中断,点「开始」重新运行"],
      ["Auto-Restart", "Stopped", ["Last run interrupted"], ["The last run was interrupted 7 min ago and didn’t continue automatically.", "Click Start to run again."], "Last run interrupted. Click Start to run again."]],
    [`${STOPS[0]}。${PARK}`, false, ["自动续开", "已停止", ["页面中断 7 分钟", "2 个已设置,点「开始」后开播时自动开始"], ["2 个已设置的闪购仍在 TikTok 上待开始。", "点「开始」可重新运行。"], "页面中断 7 分钟,点「开始」重新运行"],
      ["Auto-Restart", "Stopped", ["Page interrupted for 7 min", "2 set up. Click Start to auto-start them when live"], ["2 set-up flash sales are still ready to start on TikTok.", "Click Start to run again."], "Page interrupted for 7 min. Click Start to run again."]],
    ["甲 连续失败 1 次,已停止该商品的自动续开", false, ["甲", "续开已关闭", ["连续失败 1 次"], ["原因见日志。", "在商品列表中重新勾选可恢复。"], "连续失败 1 次,重新勾选可恢复"],
      ["甲", "Restarts off", ["1 failure in a row"], ["See the log for causes.", "Tick it again in the product list to resume."], "1 failure in a row. Tick it again to resume."]],
    ["甲的轮间倒计时提前 30 秒停了,不再自动续它。要续就在面板里重新勾上", false, ["甲", "续开已关闭", ["轮间倒计时提前 30 秒结束"], ["按手动结束处理,不再自动续开。", "在商品列表中重新勾选可恢复。"], "提前 30 秒结束,重新勾选可恢复"],
      ["甲", "Restarts off", ["Countdown ended 30 sec early"], ["Treated as ended by hand, so it won’t restart automatically.", "Tick it again in the product list to resume."], "Ended 30 sec early. Tick it again to resume."]],
    ["甲: 平台连着 3 次说它已经在闪购中,看一下这个商品", false, ["甲", "状态冲突", [], ["平台连续 3 次提示该商品已在闪购中。", "在页面上检查该商品。"], "在页面上检查该商品"],
      ["甲", "Status conflict", [], ["TikTok said 3 times in a row that this product already has a flash sale.", "Check it on the page."], "Check this product on the page."]],
    ["甲: 平台连着 3 次说它有冲突的闪购,可是搜出来没有在进行的,看一下这个商品", false, ["甲", "状态冲突", [], ["平台连续 3 次提示闪购冲突,搜索未见进行中的闪购。", "在页面上检查该商品。"], "在页面上检查该商品"],
      ["甲", "Status conflict", [], ["TikTok reported a conflicting flash sale 3 times in a row, but search shows none live.", "Check it on the page."], "Check this product on the page."]],
    ["甲: 确认框点了没反应,请手动点一下", false, ["甲", "需手动确认", [], ["点击确认框后没有响应。", "在页面上的确认框中手动点确认。"], "确认框未响应,在页面上手动确认"],
      ["甲", "Confirm it manually", [], ["The confirmation didn’t respond to the click.", "Confirm it on the page by hand."], "The confirmation didn’t respond. Confirm it on the page."]],
    ["甲: 点了 Set up,窗口没关(「Bad value」),可能已经提交了,看一下。窗口关掉前别的续开和 Start 都等着。5 分钟内不再碰这个商品", false, ["甲", "提交状态未知", [], ["点了 Set up,窗口未关闭(「Bad value」)。", "可能已经提交,在页面上检查。", "5 分钟内不再处理该商品。", "窗口关闭前,续开和 Start 都会等待。"], "可能已提交,在页面上检查"],
      ["甲", "Submission unclear", [], ["Set up was clicked but the window is still open (“Bad value”).", "It may already be submitted. Check it on the page.", "This product is left alone for 5 min.", "Restarts and Start wait until the window closes."], "It may already be submitted. Check the page."]],
    ["🔎 搜索框清不掉,列表可能只显示「甲」一个商品。点搜索框右边的 ⊗ 清空", false, ["搜索框", "清空失败", [], ["列表可能只显示「甲」。点搜索框右边的 ⊗ 清空。"], "点搜索框右边的 ⊗ 清空"],
      ["Search Box", "Couldn’t clear", [], ["The list may only show “甲”. Click ⊗ in the search box to clear it."], "Click ⊗ in the search box to clear it."]],
    ["搜索框里还留着商品 ID「123」,列表只显示这一个商品。点搜索框右边的 ⊗ 清空,或者把光标移出搜索框、几秒别碰列表,会自动清掉", false, ["搜索框", "清空超时", [], ["列表只显示商品 ID「123」。", "点搜索框右边的 ⊗ 清空,或移出光标并停止操作几秒,会自动清空。"], "点搜索框右边的 ⊗ 清空"],
      ["Search Box", "Clearing timed out", [], ["The list only shows product ID “123”.", "Click ⊗ in the search box, or move the cursor out and leave the list alone for a few seconds."], "Click ⊗ in the search box to clear it."]],
    ["✋ 页面上有个弹窗「Heads up」,点掉或确认以后闪购才会继续", false, ["页面弹窗", "需处理", ["处理前不会续开"], ["弹窗:「Heads up」", "在页面上关闭或确认后继续。"], "「Heads up」:在页面上关闭或确认"],
      ["Page Pop-Up", "Needs attention", ["Restarts wait until it’s handled"], ["Pop-up: “Heads up”", "Close or confirm it on the page to continue."], "“Heads up”: close or confirm it on the page."]],
    [`甲: 设好了,但它现在${topNote({ pos: 1, n: 2 })},Start 留给你点`, false, ["甲", "需手动 Start", [], ["已设置完成。它在最前面 2 个之内,不会自动开始。"], "位于前 2 个,不自动开始"],
      ["甲", "Start it manually", [], ["It’s set up. It’s among the first 2 products, so it won’t start automatically."], "It’s among the first 2, so it won’t start automatically."]],
    [`甲: 设好了,但它现在${topNote({ pos: 0, n: 2 })},Start 留给你点`, false, ["甲", "需手动 Start", [], ["已设置完成。它可能在最前面 2 个之内,不会自动开始。"], "可能位于前 2 个,不自动开始"],
      ["甲", "Start it manually", [], ["It’s set up. It may be among the first 2 products, so it won’t start automatically."], "It may be among the first 2, so it won’t start automatically."]],
    ["甲: 设好了,但没点上 Start,自己点一下", false, ["甲", "Start 失败", [], ["已设置完成,但没有点到 Start。", "在页面上点 Start。"], "已设置完成,在页面上点 Start"],
      ["甲", "Start failed", [], ["It’s set up, but Start wasn’t clicked.", "Click Start on the page."], "It’s set up. Click Start on the page."]],
    ["没设轮次的商品先不设了:连着 3 次没设成。停了的闪购照常续开,设好的 2 个照样会点 Start。要接着设,把「没设轮次的也设上」关掉再打开。细节在日志里", false,
      ["自动设置轮次", "已停止", [], ["原因:连续 3 次设置失败", "已停止的闪购照常续开。", "已设置的 2 个仍会自动开始。", "恢复:将「自动设置轮次」关闭后重新开启。"], "已停止的闪购照常续开"],
      ["Set Rounds Automatically", "Stopped", [], ["Reason: Setup failed 3 times in a row", "Stopped flash sales still restart.", "2 already set up will still start automatically.", "To resume, turn Set Rounds Automatically off and on again."], "Stopped flash sales still restart."]],
    ["设好的闪购连着 3 个没点上 Start,先不点了,还有 2 个设好的没点。自己点 Start,或者把「没设轮次的也设上」关掉再打开。原因在日志里", false, ["自动设置轮次", "已停止", ["3 个 Start 失败 · 还有 2 个未开始"], ["原因见日志。", "在页面上手动点 Start,或将「自动设置轮次」关闭后重新开启。"], "连续 3 个 Start 失败,在页面上手动点 Start"],
      ["Set Rounds Automatically", "Stopped", ["3 starts failed · 2 more not started"], ["See the log for causes.", "Click Start on the page, or turn Set Rounds Automatically off and on again."], "3 starts failed in a row. Click Start on the page."]],
    ["设好的 3 个还没点 Start,「没设轮次的也设上」关着。打开它(批准过才会点),或者自己点 Start", false, ["已设置的闪购", "3 个未开始", [], ["「自动设置轮次」已关闭,不会自动点 Start。", "开启并批准后自动开始,也可以在页面上手动点 Start。"], "开启「自动设置轮次」并批准,或手动点 Start"],
      ["Set-Up Flash Sales", "3 not started", [], ["Set Rounds Automatically is off, so Start won’t be clicked automatically.", "Turn it on and approve it, or click Start on the page."], "Turn on Set Rounds Automatically and approve it, or click Start yourself."]],
    ["甲: 点了两次 Start 都没成,先跳过,自己点一下", false, ["甲", "Start 失败", [], ["点了两次 Start 均未成功,已跳过该商品。", "在页面上点 Start。"], "已跳过该商品,在页面上点 Start"],
      ["甲", "Start failed", [], ["Start failed twice, so this product was skipped.", "Click Start on the page."], "This product was skipped. Click Start on the page."]],
    ["甲: 点过 Start 了,3 分钟后卡片还写着待开始,请看一下", false, ["甲", "状态未更新", [], ["3 分钟前已点 Start,卡片仍显示「待开始」。", "在页面上检查该商品。"], "已点 Start,卡片仍显示待开始"],
      ["甲", "Status unchanged", [], ["Start was clicked 3 min ago, but the card still shows Ready to start.", "Check it on the page."], "Start was clicked, but the card still shows Ready to start."]],
    ["甲: 开播 4 分钟了还没点上 Start,看一下。会接着等", false, ["甲", "待开始", ["已开播 4 分钟"], ["尚未点到 Start,仍在等待。", "也可以在页面上手动点 Start。"], "已开播 4 分钟,仍在等待点 Start"],
      ["甲", "Ready to start", ["4 min into the LIVE"], ["Start hasn’t been clicked yet. Still waiting.", "You can also click Start on the page."], "4 min into the LIVE. Still waiting to click Start."]],
    ["开播前设好的闪购有的在卡片上看不到了,不会自动重设。是哪几个看日志", false, ["已设置的闪购", "部分消失", [], ["卡片上不再显示,不会自动重新设置。具体商品见日志。"], "不会自动重新设置,商品见日志"],
      ["Set-Up Flash Sales", "Some missing", [], ["They no longer show on the cards and won’t be set up again automatically. See the log for which ones."], "They won’t be set up again automatically. See the log."]],
    ["刚设好的 3 个 4 分钟了还没在列表里看到,先不设新的。看看列表加载出来没有", false, ["已设置的闪购", "3 个未显示", [], ["设置后 4 分钟仍未出现在列表里,已暂停设置新的轮次。", "检查商品列表是否加载完整。"], "检查商品列表是否加载完整"],
      ["Set-Up Flash Sales", "3 not showing", [], ["They haven’t appeared in the list 4 min after setup, so new setups are paused.", "Check that the product list has loaded."], "Check that the product list has loaded."]],
    ["发 Giveaway 时平台弹出了「No」,关不掉。请手动关掉,不然 Giveaway 和闪购都等着", false, ["Giveaway 弹窗", "关闭失败", ["关闭前闪购和 Giveaway 均不执行"], ["弹窗:「No」", "在页面上手动关闭。"], "在页面上关闭弹窗,否则闪购和 Giveaway 均不执行"],
      ["Giveaway Pop-Up", "Couldn’t close", ["Flash sales and giveaways wait until it’s closed"], ["Pop-up: “No”", "Close it on the page."], "Close it on the page. Flash sales and giveaways wait until then."]],
    ["Giveaway 面板没关掉,请手动关掉", false, ["Giveaway 面板", "关闭失败", [], ["在页面上手动关闭。"], "在页面上关闭 Giveaway 面板"], ["Giveaway Panel", "Couldn’t close", [], ["Close it on the page."], "Close the Giveaway panel on the page."]],
    ["Giveaway 面板开着,关掉它才能发下一场", false, ["Giveaway 面板", "未关闭", [], ["关闭后才能发布下一场。"], "关闭后才能发布下一场"], ["Giveaway Panel", "Still open", [], ["Close it to publish the next giveaway."], "Close it to publish the next giveaway."]],
    ["勾选的 Giveaway 都发完了。勾选别的就会接着发", false, ["Giveaway", "已全部发布", [], ["勾选其他 Giveaway 后会继续发布。"], "勾选其他 Giveaway 后继续发布"], ["Giveaways", "All published", [], ["Tick more giveaways to continue."], "Tick more giveaways to continue."]],
    ["勾选的 Giveaway 现在发不了(奖品失效或 Publish 点不了),5 分钟后再试", false, ["Giveaway", "无法发布", ["奖品失效或 Publish 不可用"], ["5 分钟后自动重试。", "检查奖品,或勾选其他 Giveaway。"], "奖品失效或 Publish 不可用,5 分钟后重试"],
      ["Giveaways", "Can’t publish", ["Prize invalid or Publish unavailable"], ["Trying again automatically in 5 min.", "Check the prize, or tick another giveaway."], "Prize invalid or Publish unavailable. Trying again in 5 min."]],
    ["勾选的 Giveaway 现在都发不了,平台刚拒过,过几分钟再试", false, ["Giveaway", "无法发布", ["平台已拒绝"], ["所选 Giveaway 中有刚被平台拒绝的,其余暂不可发布。", "几分钟后自动重试。"], "平台已拒绝,几分钟后重试"],
      ["Giveaways", "Can’t publish", ["Declined by TikTok"], ["TikTok just declined at least one, and the others can’t be published right now.", "Trying again automatically in a few minutes."], "Declined by TikTok. Trying again in a few minutes."]],
    ["🎁 杯子:平台拒了,先发别的,3 分钟后再试。看一下奖品", false, ["杯子", "平台已拒绝", [], ["先发布其他 Giveaway,3 分钟后重试。", "检查奖品。"], "3 分钟后重试,检查奖品"],
      ["杯子", "Declined by TikTok", [], ["Others go first. Trying again in 3 min.", "Check its prize."], "Trying again in 3 min. Check its prize."]],
    ["Giveaway 连续 3 次没发出去,自动发已关掉,请看一下", false, ["自动发布 Giveaway", "已关闭", ["连续失败 3 次"], ["原因见日志。", "检查后可重新开启。"], "连续失败 3 次,检查后可重新开启"],
      ["Auto-Publish Giveaways", "Off", ["3 failures in a row"], ["See the log for causes.", "Check it, then turn it back on."], "3 failures in a row. Check it, then turn it back on."]],
  ];
  for (const [raw, live, zh, en] of rows) {
    assert.deepEqual(D(view(raw, live), "name", "st", "notes", "more", "push"), zh, raw);
    assert.deepEqual(D(viewEn(raw, live), "name", "st", "notes", "more", "push"), en, raw);
  }
  // 自己停下的七种原因，小字一一对应
  assert.deepEqual(STOPS.map(s => view(s).notes[0]), ["页面中断 7 分钟", "上次运行已中断", "7 分钟未读到闪购", "开始后 7 分钟未读到闪购", "已运行 7 小时", "已过早上 6 点", "账号已更换"]);
  assert.deepEqual(STOPS.map(s => viewEn(s).notes[0]), ["Page interrupted for 7 min", "Last run interrupted", "No live flash sale for 7 min", "No flash sale in 7 min since start", "Ran for 7 hr", "Past 6 AM", "Account changed"]);
});

test("以前版本存下的暂停原因照样认得；系统通知两行：名称加状态、怎么办〔改坏：captcha 那条只认新句子〕", () => {
  for (const raw of ["续开时出现验证(Verify to continue),请手动完成后点「继续」", "出现验证(Verify to continue),请手动完成后点「继续」", "发 Giveaway 时出现验证(Verify to continue),请手动完成后点「继续」"]) assert.equal(view(raw, true).id, "captcha", raw);
  assert.equal(view("你没有批准重新设置循环闪购,已暂停。确认没问题后点「继续」(会再问一次)", true).id, "valuesNo");
  assert.equal(view("你没有批准续开弹窗(「Hi」),已暂停。确认没问题后点「继续」", true).more[0], "弹窗:「Hi」");
  assert.equal(inLang("zh", () => warnNotice("出现验证码,已暂停。做完点「继续」")), "商品后台 需要验证码\n完成后点「继续」");
  assert.equal(inLang("en", () => warnNotice("出现验证码,已暂停。做完点「继续」")), "LIVE Manager CAPTCHA required\nSolve it, then click Resume.");
  assert.ok(SRC.includes("log('🚨 ' + msg);"), "日志里记的要还是原句");
  assert.ok(SRC.includes("{ body: warnNotice(msg), requireInteraction: true }"));
});

test("商品名长到一行放不下的，详情第一行写全〔改坏：去掉那一行〕", () => {
  const long = "很长的商品名".repeat(5);
  assert.equal(view(`${long}: 设好了,但没点上 Start,自己点一下`).more[0], long);
  assert.equal(view("甲: 设好了,但没点上 Start,自己点一下").more.length, 2);
});

test("「自动设置轮次」为什么停：进报警的（带商品名）和存在 C.halt 里的（不带）用同一份短说法〔改坏：删掉任意一支〕", () => {
  const rows = [
    ["连着 3 次没设成", "连续 3 次设置失败", "Setup failed 3 times in a row"],
    ["平台连着 3 次说商品已经有闪购,列表上却看不到", "平台连续 3 次提示已有闪购,列表中未显示", "TikTok said 3 times in a row that a flash sale exists, but the list shows none"],
    ["甲 设置好了却没能点上 Start", "甲:已设置,未点到 Start", "甲: set up, Start not clicked"], ["有一场设置好了却没能点上 Start", "有闪购已设置,未点到 Start", "A flash sale was set up, Start not clicked"],
    ["甲 设好以后,卡片上一直没出现「待开始」(这次设置可能没成)", "甲:设置后未显示「待开始」,可能未成功", "甲: never showed Ready to start after setup and may not have worked"],
    ["有一个设好以后卡片上没出现待开始", "有商品设置后未显示「待开始」,可能未成功", "A product never showed Ready to start after setup and may not have worked"],
    ["开播前设好的连着几个没点上 Start", "连续多个闪购未点到 Start", "Start not clicked on several flash sales in a row"],
    ["开播前设好的闪购已经有 3 个在卡片上看不到了", "3 个已设置的闪购在卡片上消失", "3 set-up flash sales no longer show on their cards"], ["1 个设好的闪购在卡片上看不到了", "1 个已设置的闪购在卡片上消失", "1 set-up flash sale no longer shows on its card"],
  ];
  for (const [raw, zh, en] of rows) assert.deepEqual([coldWhy(raw), inLang("en", () => coldWhy(raw))], [zh, en]);
  assert.equal(coldWhy("没见过的原因"), "没见过的原因");
  assert.ok(CODE.includes("if (!C.halt) C.halt = '开播前设好的连着几个没点上 Start';"), "这一种原因不走 coldHalt(，单独钉");
  // 源码里每一处 coldHalt( 的两种原句都认得
  const ev = arg => new Function("C", "short", "q", `return ${arg};`)({ streak: 3, conflictN: 3, gone: 3 }, s => s, { title: "甲 (Fictional)" }), sites = calls("coldHalt").filter(a => a[0]);
  assert.ok(sites.length >= 5);
  for (const a of sites) for (const x of a) assert.notEqual(coldWhy(ev(x)), ev(x), `认不出：${x}`);
});

test("Giveaway 弹窗关掉以后，「均不执行」那行小字跟着去掉；勾选的都发完了是灰点；1 个时英文用单数〔改坏：小字不看 S.modalNoted〕", () => {
  const raw = "发 Giveaway 时平台弹出了「No」,关不掉。请手动关掉,不然 Giveaway 和闪购都等着";
  assert.equal(view(raw).notes.length, 1);
  run.S.modalNoted = false; try { assert.equal(view(raw).notes.length, 0); } finally { run.S.modalNoted = true; }
  assert.equal(view("勾选的 Giveaway 都发完了。勾选别的就会接着发").off, true);
  assert.ok(SRC.includes("alarmed = !(warnView(txt, false) || {}).off;"), "灰点的报警不该把外框描黄");
  assert.equal(viewEn("设好的闪购连着 1 个没点上 Start,先不点了。自己点 Start").notes[0], "1 start failed");
  assert.equal(viewEn("刚设好的 1 个 4 分钟了还没在列表里看到,先不设新的。").more[0], "It hasn’t appeared in the list 4 min after setup, so new setups are paused.");
  assert.equal(viewEn("Giveaway 连续 1 次没发出去,自动发已关掉,请看一下").notes[0], "1 failure in a row");
});

// ── 等批准的问题框 ──
const NUM = { allRounds: 999, perRound: 5, countdownSec: 10, durationMin: 10, intervalSec: 30 };
const SET = "总库存 999 · 每轮 5 · 倒计时 10 秒 · 时长 10 分钟 · 轮间 30 秒", SET_EN = "All rounds 999 · Per round 5 · Countdown 10 sec · Duration 10 min · Between rounds 30 sec";
const FP = { set: JSON.stringify({ kind: "recurring-setup", ...NUM }), cold: JSON.stringify({ kind: "cold-start", ...NUM, pre: 1 }), ready: JSON.stringify({ kind: "auto-start-ready" }),
  gw: JSON.stringify({ kind: "giveaway-publish", key: "k", name: "Cup · (A)", winners: 2, mins: 5 }), gw0: JSON.stringify({ kind: "giveaway-publish", key: "k", name: "Cup", winners: null, mins: 5 }),
  gwNo: JSON.stringify({ kind: "giveaway-publish", key: "k", name: "(没有名字 123)", winners: 2, mins: 5 }),
  dlg: JSON.stringify({ head: "Start this sale", body: "Start this sale now", btns: ["OK", "Cancel"] }), dlg0: JSON.stringify({ head: "", body: "", btns: [] }) };
const ask = (fp, detail, title = "Cup") => { const o = JSON.parse(fp); return { fp, detail, title, kind: o.kind || "dialog", desc: "原来的描述" }; };
const COLD = (a, b, m, N) => `给打了勾、带 ⚡、没设轮次的商品设闪购,现在看到 ${a} 个${b ? `,还有 ${b} 个没看清有没有 ⚡,有的也会设` : ""}。数字:${SET}。库存不够就按库存填;价格用窗口里带好的,闪购不核价。开播后自动点 Start${m ? `,已经设好的 ${m} 个也会点` : ""},弹出的确认框没批准过会先问你。${N ? `最前面 ${N} 个和` : ""}没打勾的不碰。不批准的话「没设轮次的也设上」会关掉,停了的闪购照常续开`;
const GW_END = "。发出去不能取消,观众马上看到。批准后,勾着的时候会一份接一份自动发";

test("问题框：每一种的问题、必须看到的内容、小字、详情，中英逐字〔改坏：改掉任意一句〕", () => {
  const rows = [
    [ask(FP.set, `Cup:${SET}。库存不够就按库存填;价格用设置窗口里带好的,闪购不核价`), ["使用这组参数续开?", [SET], ["价格取自设置窗口,不核价"], ["触发商品:Cup", "库存不足时按实际库存填写。"]],
      ["Restart with these values?", [SET_EN], ["Uses the price in the setup window, unchecked"], ["Requested for: Cup", "If stock is lower, the available stock is used."]]],
    [ask(FP.cold, COLD(3, 2, 4, 2), null), ["自动设置轮次?", ["3 个商品 · 另有 2 个未确认 · 已设置 4 个", SET], ["不核价,直播中自动开始"], ["范围:已勾选、带 ⚡、未设轮次的商品,之后出现的也包括在内。不包括最前面 2 个和未勾选的。", "未确认的 2 个尚未读到是否带 ⚡,带的也会设置。", "已设置的 4 个也会自动开始。", "库存不足时按实际库存填写。", "未批准过的确认框会单独询问。", "不批准会关闭「自动设置轮次」,已停止的闪购照常续开。"]],
      ["Set rounds automatically?", ["3 products · 2 more to check · 4 already set up", SET_EN], ["Prices unchecked. Starts automatically during the LIVE"], ["Covers ticked products that show ⚡ and have no rounds set, including ones that appear later. The first 2 and unticked ones are not included.", "2 haven’t been checked for ⚡ yet. Those that have it are set up too.", "The 4 already set up also start automatically.", "If stock is lower, the available stock is used.", "Confirmations not approved before are asked about separately.", "Not approving turns Set Rounds Automatically off. Stopped flash sales still restart."]]],
    [ask(FP.cold, COLD(1, 0, 0, 0), null), ["自动设置轮次?", ["1 个商品", SET], ["不核价,直播中自动开始"], ["范围:已勾选、带 ⚡、未设轮次的商品,之后出现的也包括在内。不包括未勾选的。", "库存不足时按实际库存填写。", "未批准过的确认框会单独询问。", "不批准会关闭「自动设置轮次」,已停止的闪购照常续开。"]],
      ["Set rounds automatically?", ["1 product", SET_EN], ["Prices unchecked. Starts automatically during the LIVE"], ["Covers ticked products that show ⚡ and have no rounds set, including ones that appear later. Unticked ones are not included.", "If stock is lower, the available stock is used.", "Confirmations not approved before are asked about separately.", "Not approving turns Set Rounds Automatically off. Stopped flash sales still restart."]]],
    [ask(FP.cold, COLD(2, 0, 0, 1), null), ["自动设置轮次?", ["2 个商品", SET], ["不核价,直播中自动开始"], ["范围:已勾选、带 ⚡、未设轮次的商品,之后出现的也包括在内。不包括最前面 1 个和未勾选的。", "库存不足时按实际库存填写。", "未批准过的确认框会单独询问。", "不批准会关闭「自动设置轮次」,已停止的闪购照常续开。"]],
      ["Set rounds automatically?", ["2 products", SET_EN], ["Prices unchecked. Starts automatically during the LIVE"], ["Covers ticked products that show ⚡ and have no rounds set, including ones that appear later. The first product and unticked ones are not included.", "If stock is lower, the available stock is used.", "Confirmations not approved before are asked about separately.", "Not approving turns Set Rounds Automatically off. Stopped flash sales still restart."]]],
    [ask(FP.ready, "Cup(序号 7) $5 x 10。批准后会自动点 Start,观众马上能看到这个价格和数量。以后准备好的也会自动点,最前面 2 个和没打勾的除外"), ["自动开始就绪的闪购?", ["Cup(序号 7) $5 x 10"], ["批准后立即开始,之后就绪的也自动开始"], ["开始后观众立即可见价格和数量。", "不包括最前面 2 个和未勾选的商品。"]],
      ["Auto-start ready flash sales?", ["Cup (#7) $5 x 10"], ["Starts once approved. Later ones start automatically too"], ["Viewers see the price and quantity right away.", "The first 2 products and unticked ones are not included."]]],
    [ask(FP.gw, `Cup · (A)(评论口令:hola) · 2 个中奖 · 时长 5 分钟 · 还剩 3 份${GW_END}`, null), ["自动发布 Giveaway?", ["Cup · (A) · 2 人中奖 · 5 分钟 · 剩余 3 份"], ["发布后不可取消,连续发布"], ["评论口令:hola", "勾选期间会连续发布剩余份数。", "发布后观众立即可见。"]],
      ["Auto-publish giveaway?", ["Cup · (A) · 2 winners · 5 min · 3 left"], ["Can’t be canceled. Publishes one after another"], ["Comment keyword: hola", "While ticked, the remaining ones publish one after another.", "Viewers see it as soon as it’s published."]]],
    [ask(FP.gw0, `Cup · 中奖人数还没读到(发之前会再问) · 时长 5 分钟${GW_END}`, null), ["自动发布 Giveaway?", ["Cup · 中奖人数未读取 · 5 分钟"], ["发布后不可取消,连续发布"], ["勾选期间会连续发布剩余份数。", "发布后观众立即可见。", "发布前会再次询问中奖人数。"]],
      ["Auto-publish giveaway?", ["Cup · Winners not read yet · 5 min"], ["Can’t be canceled. Publishes one after another"], ["While ticked, the remaining ones publish one after another.", "Viewers see it as soon as it’s published.", "You’ll be asked again about winners before publishing."]]],
    [ask(FP.gwNo, `(没有名字 123)(评论口令:hola) · 2 个中奖 · 时长 5 分钟 · 还剩 3 份${GW_END}`, null), ["自动发布 Giveaway?", ["(未命名 123) · 2 人中奖 · 5 分钟 · 剩余 3 份"], ["发布后不可取消,连续发布"], ["评论口令:hola", "勾选期间会连续发布剩余份数。", "发布后观众立即可见。"]],   // 读不到名字的:和列表、「下一场」同一个叫法
      ["Auto-publish giveaway?", ["(Untitled 123) · 2 winners · 5 min · 3 left"], ["Can’t be canceled. Publishes one after another"], ["Comment keyword: hola", "While ticked, the remaining ones publish one after another.", "Viewers see it as soon as it’s published."]]],
    [ask(FP.dlg, "以前的批准失效了。再批准一次,就会自动点 Start 和「OK」,闪购马上开始(Cup (red))"), ["批准已失效,重新批准?", ["「Start this sale」 · Cup (red)"], ["批准后闪购立即开始"], ["批准后会自动点 Start 和「OK」。"]],
      ["Approval expired. Approve again?", ["“Start this sale” · Cup (red)"], ["The flash sale starts right after you approve"], ["Start and OK are then clicked automatically."]]],
    [ask(FP.dlg, "要点「OK」:Start this sale now? Price 5"), ["点击弹窗的「OK」?", ["Start this sale now? Price 5"], [], ["弹窗按钮:OK / Cancel"]], ["Click “OK” in this pop-up?", ["Start this sale now? Price 5"], [], ["Buttons: OK / Cancel"]]],
    ...["(弹窗里的值: 5 / 10)", "(弹窗里的值: 5 / 1"].map((vals, i) => [ask(FP.dlg, `要点「OK」:Start this sale now? 确认开始 ${vals}`), ["点击弹窗的「OK」?", [`Start this sale now? 确认开始 ${vals}`], [], ["弹窗按钮:OK / Cancel"]],   // 弹窗原文不翻;脚本自己接的那段要翻,截到 400 字少了右括号的也认
      ["Click “OK” in this pop-up?", [`Start this sale now? 确认开始 ${["(values in the pop-up: 5 / 10)", "(values in the pop-up: 5 / 1"][i]}`], [], ["Buttons: OK / Cancel"]]]),
  ];
  const D4 = v => [v.q, v.nums, v.notes, v.more];
  for (const [a, zh, en] of rows) { assert.deepEqual(D4(askView(a)), zh); assert.deepEqual(D4(inLang("en", () => askView(a))), en); }
});

test("问题框：认不出的种类、字段取不全的，描述和内容原文全部露着，不收进详情〔改坏：raw 里去掉 disp(d)〕", () => {
  const whole = (a, q) => assert.deepEqual([askView(a).q, askView(a).nums, askView(a).more], [q, ["原来的描述", a.detail], []]);
  whole(ask(JSON.stringify({ kind: "new-kind" }), "没见过的内容"), "批准此操作?");
  whole(ask(FP.dlg, "别的说法"), "批准此操作?");
  whole(ask(FP.gw, "Cup · (A) · 2 个中奖 · 时长 5 分"), "自动发布 Giveaway?");   // 名字太长、整句被截断
  whole(ask(FP.cold, "别的说法"), "自动设置轮次?");
  whole(ask(FP.ready, "别的说法"), "自动开始就绪的闪购?");
  whole(ask(JSON.stringify({ kind: "recurring-setup", allRounds: 999 }), "Cup:999"), "使用这组参数续开?");
});

test("源码里每一处 askApproval( 造出的内容，问题框都拆得开（不落到整段原文那一支）〔改坏：改掉 askApproval 里任意一句〕", () => {
  const gwAskText = new Function(`return ${between("  const gwAskText = ", ";\n")}`)(), seen = new Set();
  const it = { name: "Cup · (A)", comment: "hola", winners: 2, mins: 5, count: 3 };
  const inputsSnapshot = new Function("formFields", "dlg", between("  function inputsSnapshot(dlg) {\n", "\n  }\n"));   // 输入框里的值照源码真会造出的样子
  const vals = inputsSnapshot(() => [{ value: "5" }, { value: "" }, { value: "10" }], null);
  assert.equal(vals, "(弹窗里的值: 5 / 10)");
  const env = { settingsText: () => SET, topN: () => 2, short: s => s, tc: x => x, ok: "OK", t: "Start this sale", vals, a: 3, b: 2, m: 4, p: { title: "Cup (Fictional)" }, badge: 7, line: "$5", gwAskText, nx: it, it };
  for (const [fp, d] of calls("askApproval").filter(x => x.length >= 2 && x[1] !== "detail")) {
    const text = new Function("e", `with (e) { return (${d}); }`)(env);
    const key = /^gwFp|gwAskText/.test(fp + d) ? "gw" : fp === "AP_READY" ? "ready" : /^给打了勾/.test(text) ? "cold" : /以前的批准|^要点/.test(text) ? "dlg" : "set";
    const v = askView(ask(FP[key], text));
    seen.add(v.q); assert.ok(v.more.length && !v.nums.includes("原来的描述"), `拆不开：${text}`);
    const en = inLang("en", () => askView(ask(FP[key], text)));
    assert.ok(![en.q, ...en.nums, ...en.notes, ...en.more].some(t => CJK.test(t)), `英文界面里还有中文：${en.nums.join(" | ")}`);
  }
  assert.equal(seen.size, 6, [...seen].join(" / "));
});

test("系统通知：等批准的第一行「待批准:问题」，第二行去哪儿点；找不到这件事时写原来的描述〔改坏：head 去掉〕", () => {
  const a = ask(FP.ready, "Cup。批准后会自动点 Start"), raw = `🙋 要你批准:${a.desc}(Cup)。在闪购面板上点「批准」,批准前这件事先不做`;
  assert.equal(warnNotice(raw), "待批准:原来的描述(Cup)\n批准前不执行,在闪购面板上点「批准」");
  run.asks.set(a.fp, a);
  try {
    assert.equal(warnNotice(raw), "待批准:自动开始就绪的闪购?\n批准前不执行,在闪购面板上点「批准」");
    assert.equal(inLang("en", () => warnNotice(raw)), "Awaiting approval: Auto-start ready flash sales?\nNothing happens until you approve it in the Flash Sale panel.");
  } finally { run.asks.clear(); }
  assert.ok(SRC.includes("new Notification(curLang() === 'en' ? 'Flash Sale Helper' : '闪购助手', {"));
});

test("批准卡里的每一项：名称、数值、只在详情里写的，中英逐字；没批准的五个数写全，已批准的只写时长〔改坏：nums 不看 x.ok〕", () => {
  const L3 = x => { const l = apLabel(x); return [l.name, l.value, l.more]; }, rows = [
    [{ fp: FP.set }, ["闪购参数", SET, []], ["Flash Sale Values", SET_EN, []]], [{ fp: FP.set, ok: true }, ["闪购参数", "每轮 10 分钟", []], ["Flash Sale Values", "10 min per round", []]],
    [{ fp: FP.cold }, ["自动设置轮次", SET, []], ["Set Rounds Automatically", SET_EN, []]], [{ fp: FP.ready }, ["自动开始", "已就绪的闪购", []], ["Auto-Start", "Ready flash sales", []]],
    [{ fp: FP.gw }, ["自动发布 Giveaway", "Cup · (A) · 2 人中奖 · 5 分钟", []], ["Auto-Publish Giveaways", "Cup · (A) · 2 winners · 5 min", []]],
    [{ fp: FP.gw0 }, ["自动发布 Giveaway", "Cup · 5 分钟", ["中奖人数未读取,发布前会再次询问。"]], ["Auto-Publish Giveaways", "Cup · 5 min", ["Winners not read yet. You’ll be asked again before publishing."]]],
    [{ fp: FP.gwNo }, ["自动发布 Giveaway", "(未命名 123) · 2 人中奖 · 5 分钟", []], ["Auto-Publish Giveaways", "(Untitled 123) · 2 winners · 5 min", []]],
    [{ fp: FP.dlg }, ["页面弹窗", "「Start this sale」", ["弹窗按钮:OK / Cancel"]], ["Page Pop-Up", "“Start this sale”", ["Buttons: OK / Cancel"]]],
    [{ fp: FP.dlg0 }, ["页面弹窗", "「无标题」", []], ["Page Pop-Up", "“Untitled”", []]],
    [{ fp: JSON.stringify({ kind: "new-kind" }), desc: "内部描述" }, ["其他操作", "内部描述", []], ["Other Action", "内部描述", []]],
  ];
  for (const [x, zh, en] of rows) { assert.deepEqual(L3(x), zh); assert.deepEqual(inLang("en", () => L3(x)), en); }
});

test("商品状态和后面的小字：中英逐字，判断不变〔改坏：top_n 不看 p.state〕", () => {
  const body = between("  function stateLabel(p) {\n", "\n  }\n");
  const label = (p, o = {}) => { const { cold = {}, asks = new Map(), own = false, ticked = true, auto = true } = o;
    const S = { noAutoStart: false, cold: { on: false, halt: "", started: {}, park: {}, off: {}, done: {}, ...cold } };
    const html = new Function("p", "topN", "S", "coldTicked", "asks", "ownDraft", "CFG", "coldWants", "pad", body)({ known: true, key: "k", enabled: true, ...p }, () => 2, S, () => ticked, asks, () => own, { autoStartReady: auto }, () => true, n => String(n).padStart(2, "0"));
    const parts = [...html.matchAll(/<span class="([^"]+)">([^<]*)<\/span>/g)].map(m => [m[1], m[2]]);
    return [parts[0][0].replace("chip ", ""), ...parts.map(m => m[1])]; };
  const on = { cold: { on: true } }, rows = [
    [label({ known: false }), ["c-mute", "不在列表"], ["Not in list"]], [label({ state: "active", expEnd: Date.now() + 65e3 }), ["c-live", "进行中 1:05"], ["Live 1:05"]],
    [label({ state: "upcoming", nextStartAt: Date.now() + 12e3 }), ["c-wait", "两轮之间 12 秒"], ["Between rounds 12 sec"]], [label({ state: "upcoming" }), ["c-wait", "两轮之间"], ["Between rounds"]],
    [label({ state: "ended", skip: "top_n" }), ["c-stop", "已停止", "前 2 个不续开"], ["Stopped", "First 2, not restarted"]], [label({ state: "ready", skip: "top_n" }), ["c-ready", "待开始", "前 2 个不自动开始"], ["Ready to start", "First 2, not auto-started"]],
    [label({ state: "none", skip: "top_n" }, on), ["c-mute", "未设轮次", "前 2 个不设轮次"], ["No rounds set", "First 2, not set up"]],
    [label({ state: "ended", skip: "no_stock" }), ["c-stop", "已停止", "无库存"], ["Stopped", "Out of stock"]], [label({ state: "ended", skip: "no_stock", noStockUntil: Number.MAX_SAFE_INTEGER }), ["c-stop", "已停止", "无库存,本次跳过"], ["Stopped", "Out of stock, skipped this run"]],
    [label({ state: "ready", skip: "auto_start_off" }), ["c-ready", "待开始", "不自动开始"], ["Ready to start", "No auto-start"]], [label({ state: "ended", skip: "max_renewals" }), ["c-stop", "已停止", "已达续开上限"], ["Stopped", "Restart limit reached"]],
    [label({ state: "ended", apWait: "x" }, { asks: new Map([["x", 1]]) }), ["c-stop", "已停止", "待批准"], ["Stopped", "Awaiting approval"]], [label({ state: "ready" }, { own: true }), ["c-ready", "即将开始"], ["Starting soon"]],
    [label({ state: "ready" }), ["c-ready", "待开始", "将自动开始"], ["Ready to start", "Will auto-start"]], [label({ state: "ready", enabled: false }), ["c-mute", "待开始", "未勾选"], ["Ready to start", "Unticked"]],
    [label({ state: "ready" }, { auto: false }), ["c-mute", "待开始", "不自动开始"], ["Ready to start", "No auto-start"]], [label({ state: "maybe" }), ["c-mute", "未确认"], ["Not confirmed"]],
    [label({ state: "none", bolt: false }, on), ["c-mute", "未设轮次", "无 ⚡"], ["No rounds set", "No ⚡"]], [label({ state: "none", coldOff: "nobolt" }, on), ["c-mute", "未设轮次", "⚡ 不可用"], ["No rounds set", "⚡ unavailable"]],
    [label({ state: "none" }, on), ["c-mute", "未设轮次", "排队中"], ["No rounds set", "Queued"]], [label({ state: "none" }), ["c-mute", "未设轮次"], ["No rounds set"]],
    [label({ state: "ready", skip: "cold_off" }, { cold: { started: { k: 1 } } }), ["c-ready", "待开始", "已点 Start"], ["Ready to start", "Start clicked"]],
    [label({ state: "ready", skip: "cold_off" }, { cold: { park: { k: 1 } }, ticked: false }), ["c-ready", "待开始", "未勾选"], ["Ready to start", "Unticked"]],
    [label({ state: "ready", skip: "cold_off" }, { cold: { on: true, park: { k: 1 } } }), ["c-ready", "待开始", "开播后自动开始"], ["Ready to start", "Starts when the LIVE begins"]],
    [label({ state: "ready", skip: "cold_off" }, { cold: { park: { k: 1 } } }), ["c-ready", "待开始", "需手动 Start"], ["Ready to start", "Start it manually"]],
    [label({ state: "none", skip: "cold_off" }, { cold: { on: true, off: { k: 1 } } }), ["c-mute", "未设轮次", "未勾选"], ["No rounds set", "Unticked"]], [label({ state: "none", skip: "cold_off" }, { cold: { on: true, done: { k: 1 } } }), ["c-mute", "未设轮次", "本次已处理"], ["No rounds set", "Already done this run"]],
    [label({ state: "none", skip: "cold_off" }, on), ["c-mute", "未设轮次", "本次跳过"], ["No rounds set", "Skipped this run"]],
  ];
  for (const [got, zh, en] of rows) { assert.deepEqual(got, zh); assert.deepEqual(got.slice(1).map(toEn), en); }
  // 右上角：没有轮次时不写「R-」；旧写法照样翻得出来
  assert.ok(SRC.includes("const right = `${p.round == null ? '' : `R${p.round} · `}续开 ${p.restarts}`;"));
  assert.deepEqual(["R3 · 续开 2", "续开 0", "R3 · 续2"].map(toEn), ["R3 · ↻ 2", "↻ 0", "R3 · ↻2"]);
});

// ── 画出来的样子：最小的假页面 ──
class El {
  constructor(tag) { Object.assign(this, { tag, kids: [], dataset: {}, attrs: {}, className: "", hidden: false, title: "", parent: null }); }
  append(...xs) { for (const x of xs) { const k = typeof x === "string" ? Object.assign(new El("#text"), { text: x }) : x; k.parent = this; this.kids.push(k); } }
  get textContent() { return this.tag === "#text" ? this.text : this.kids.map(k => k.textContent).join(""); }
  set textContent(v) { this.kids = []; if (v) this.append(String(v)); }
  setAttribute(k, v) { this.attrs[k] = v; }
  contains(x) { for (; x; x = x.parent) if (x === this) return true; return false; }
  all(cls) { const o = []; for (const k of this.kids) { if (k.className.split(" ").includes(cls)) o.push(k); o.push(...k.all(cls)); } return o; }
  querySelectorAll(s) { return this.all(s.slice(1)); }
  focus() { El.root.activeElement = this; }
}
function panel(S = {}) {
  const root = El.root = { activeElement: null }, els = { "#why": new El("div"), "#clk": new El("div") };
  const env = { ask: askView, S: { running: true, paused: "", ...S }, cut: "", past: false, top: 2, painted: 0 };
  const api = new Function("ui", "S", "document", "state", "warnView", "toEn", "pl", "env", `const zhEn = (a, b) => (state.lang === 'en' ? b : a), disp = s => (state.lang === 'en' ? toEn(s) : s);
    const askView = a => env.ask(a), cutShow = () => env.cut, pastCutoff = () => env.past, topN = () => env.top, renderPanel = () => { env.painted++; };
    ${ROWS}
    return { paintWhy, paintClk, askEls, apEls, dtlOpen };`)({ root, $: s => els[s] }, env.S, { createElement: t => new El(t) }, state, warnView, toEn, pl, env);
  return { ...api, env, root, why: els["#why"], clk: els["#clk"] };
}
const HID = n => `页面在后台已 ${n} 秒;把它单独放一个窗口,别被挡住`;

test("提示条一条一行：要处理的在前，报警带时分，同一件事实时的在就不画报警那行；认不出的整句照画〔改坏：去掉 rows.sort〕", () => {
  const p = panel();
  p.paintWhy(["最久没看到:3 分钟", HID(75), "✋ 甲: 没货,设置窗口没关掉。点右上角 ×", "14:37:57 甲: 没货,设置窗口没关掉。点右上角 ×"]);
  const rows = p.why.all("wr");
  assert.deepEqual(rows.map(r => [r.className, r.all("wn")[0].textContent, r.all("wst")[0].textContent]), [["wr hot", "页面", "在后台 75 秒"], ["wr hot", "设置窗口", "未关闭"], ["wr", "部分商品", "3 分钟未读取"]]);
  p.paintWhy(["14:37:57 甲: 设好了,但没点上 Start,自己点一下"]);
  assert.equal(p.why.all("wh")[0].textContent, "甲Start 失败14:37详情");
  p.paintWhy(["14:37:57 没见过的一句"]);
  assert.equal(p.why.textContent, "没见过的一句14:37");
  p.paintWhy([]);
  assert.equal(p.why.kids.length, 0, "没有提示时要空着（.why:empty 收起整块）");
});

test("没在运行时，只是现状的提示是灰点（和原来定黄的判断一致）；暂停原因、留着的设置窗口、报警照旧黄点〔改坏：hot 不看 S.running〕", () => {
  const hot = (S, w) => { const p = panel(S); p.paintWhy([w]); return p.why.all("wr")[0].className === "wr hot"; };
  assert.equal(hot({ running: false }, HID(75)), false);
  assert.equal(hot({ running: true }, HID(75)), true);
  assert.equal(hot({ running: false, paused: "出现验证码,已暂停。做完点「继续」" }, "出现验证码,已暂停。做完点「继续」"), true);
  assert.equal(hot({ running: false }, "✋ 甲: 设置窗口留给你了,还没提交。"), true);
  assert.equal(hot({ running: false }, `08:00:01 ${STOPS[0]}`), true);
  assert.equal(hot({ running: true }, "已到截止时间 23:00"), false);
});

test("详情：默认收着、字一直在页面里；点开只转箭头、字不变；每秒重画不换按钮、不收起、焦点不丢；提示没了就忘掉〔改坏：每次都重画〕", () => {
  const p = panel();
  p.paintWhy([HID(75)]);
  const b = p.why.all("dtl")[0], body = p.why.all("wd")[0];
  assert.deepEqual([b.textContent, b.attrs["aria-label"], b.attrs["aria-expanded"], b.attrs["aria-controls"], body.hidden], ["详情", "详情:页面", "false", body.id, true]);
  assert.equal(body.textContent, "将此页面放在单独的窗口,避免被其他窗口遮挡。");
  b.onclick(); b.focus();
  assert.deepEqual([b.textContent, b.attrs["aria-expanded"], body.hidden, p.env.painted], ["详情", "true", false, 1]);
  p.paintWhy([HID(76)]);
  assert.equal(p.why.all("dtl")[0], b, "只是秒数变了，按钮不许换新的");
  assert.equal(p.why.all("wst")[0].textContent, "在后台 76 秒");
  p.paintWhy(["最久没看到:3 分钟", HID(77)]);
  const b2 = p.why.all("dtl")[0];
  assert.notEqual(b2, b);
  assert.deepEqual([b2.attrs["aria-expanded"], p.root.activeElement === b2], ["true", true], "多了一行、重画以后：还开着，焦点还在这一行的「详情」上");
  p.paintWhy(["最久没看到:3 分钟"]);
  p.paintWhy([HID(78)]);
  assert.equal(p.why.all("dtl")[0].attrs["aria-expanded"], "false", "提示撤掉再出现，重新收着");
});

test("问题框画出来：问题、内容、小字在按钮上面，详情在按钮下面、默认收着，「详情」不带 data-i（不会误批准）；批准卡名称一行、数值一行〔改坏：详情按钮加 data-i〕", () => {
  const p = panel(), a = ask(FP.set, `Cup:${SET}`), v = p.askEls(a);
  assert.deepEqual(v.top.map(e => [e.className, e.textContent]), [["h", "使用这组参数续开?"], ["dn", SET], ["dm", "价格取自设置窗口,不核价"]]);
  const b = v.dt.all("dtl")[0], body = v.dt.all("wd")[0];
  assert.deepEqual([v.dt.className, b.textContent, b.attrs["aria-label"], b.attrs["aria-expanded"], body.hidden, b.dataset.k, "i" in b.dataset], ["dt", "详情", "详情:使用这组参数续开?", "false", true, `ask:${a.fp}`, false]);
  b.onclick();
  assert.equal(p.askEls(a).dt.all("wd")[0].hidden, false, "重画以后还开着");
  assert.equal(p.askEls(ask(JSON.stringify({ kind: "new-kind" }), "x")).dt, null, "没有详情就不画那颗按钮");
  const l = { name: "页面弹窗", value: "「Hi」", more: ["弹窗按钮:OK"] };
  assert.deepEqual([p.apEls(l).map(e => e.textContent), p.apEls(l, true).map(e => e.textContent)], [["页面弹窗", "「Hi」"], ["页面弹窗", "「Hi」", "弹窗按钮:OK"]]);
  assert.match(SRC, /it\.append\(\.\.\.v\.top, bs, \.\.\.\(v\.dt \? \[v\.dt\] : \[\]\)\);/);
});

test("大按钮下面那一行：没运行、截止时间已过、运行中，中英逐字〔改坏：去掉过期的截止时间那一行〕", () => {
  const p = panel({ running: false });
  const lines = () => p.clk.kids.filter(k => k.className !== "link dtl" && k.className !== "wd" && k.textContent.trim()).map(k => k.textContent);
  const det = () => p.clk.all("wl").map(k => k.textContent);
  p.paintClk(0);
  assert.deepEqual([lines(), det(), p.clk.all("dtl").length], [["开始时会刷新页面"], ["已停止的闪购会自动续开。", "不包括最前面 2 个和未勾选的商品。"], 1]);
  p.env.top = 0; p.paintClk(0);
  assert.equal(det()[1], "不包括未勾选的商品。");
  Object.assign(p.env, { cut: "今天 21:00", past: true }); p.paintClk(0);
  assert.deepEqual(lines(), ["开始时会刷新页面", "截止时间今天 21:00 已过,开始时清除"]);
  p.env.past = false; p.env.S.running = true; p.paintClk(3);
  assert.deepEqual([lines(), p.clk.all("dtl").length], [["已续开 3 次 · 截止今天 21:00"], 0]);
  inLang("en", () => {
    p.env.cut = "Today 21:00"; p.paintClk(1);
    assert.deepEqual(lines(), ["1 restart · Cut-off time today 21:00"]);
    const q = panel({ running: false }); Object.assign(q.env, { cut: "Today 21:00", past: true }); q.paintClk(0);
    const text = q.clk.kids.map(k => k.textContent);
    assert.deepEqual([text[0], text[2], text[3]], ["The page reloads on start", "Details", "Cut-off time today 21:00 has passed and clears on start"]);
    assert.deepEqual(q.clk.all("wl").map(k => k.textContent), ["Stopped flash sales restart automatically.", "The first 2 products and unticked ones are not included."]);
  });
});

test("面板上的截止时间：今天 / 次日（6 点前）/ 月-日；日志和 FSA.cutoff() 用的 cutoffText 不动〔改坏：次日不看钟点〕", () => {
  const src = between("  const cutShow = ", "\n  function setCutoff(");
  const at = (days, h, m) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d; };
  const show = (d, en) => new Function("cutoffAt", "pad", "zhEn", `return (${src.trim().replace(/;$/, "")})()`)(() => d && d.getTime(), n => String(n).padStart(2, "0"), (a, b) => (en ? b : a));
  assert.equal(show(null), "");
  assert.deepEqual([show(at(0, 21, 5)), show(at(0, 21, 5), true)], ["今天 21:05", "Today 21:05"]);
  assert.deepEqual([show(at(1, 1, 30)), show(at(1, 1, 30), true)], ["次日 01:30", "Tomorrow 01:30"]);
  const y = at(-1, 23, 30), mon = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[y.getMonth()];
  assert.deepEqual([show(y), show(y, true)], [`${y.getMonth() + 1}-${y.getDate()} 23:30`, `${mon} ${y.getDate()} 23:30`]);
  assert.match(SRC, /const cutoffText = \(\) => [\s\S]{0,300}`今晚 \$\{hm\}\(过了午夜\)`/);
});

// ── Giveaway 状态行 ──
function giveaway(G, S = {}) {
  const els = Object.fromEntries(["#gwOn", "#gwRead", "#gwSt", "#gwNow"].map(k => [k, new El("div")]));
  for (const e of Object.values(els)) e.classList = { on: {}, toggle(k, v) { this.on[k] = v; } };
  const body = between("  function renderGiveaway() {\n", "    const tbl = ui.$('#gwTbl');");
  const g = { on: true, now: null, list: [], keys: new Set(), failures: 0, retryAt: 0, coolSince: 0, lockUntil: 0, published: 0, refused: [], ...G };
  new Function("S", "ui", "document", "zhEn", "pl", "mkEl", "gwShow", "gwFirst", "gwRefused", "short", "pad", body)({ running: true, busy: false, ...S, gw: g }, { $: k => els[k] }, {}, (a, b) => (state.lang === "en" ? b : a), pl,
    (t, c, kids = []) => { const e = new El(t); e.className = c; e.append(...kids); return e; }, gwShow, (l, f) => l.find(f), k => g.refused.includes(k), s => (s.length > 30 ? s.slice(0, 30) + "…" : s), n => String(n).padStart(2, "0"));
  return [els["#gwSt"].kids.map(k => k.textContent).join(" "), els["#gwNow"].kids.map(k => k.textContent), els["#gwSt"].classList.on.bad, els["#gwSt"].all("c-stop").length];
}
test("Giveaway 状态行：当前这场 · 自动发布的一个状态，发不出去的排在「下一场」前面，没选中的进详情；中英逐字〔改坏：把「下一场」挪到最前；去掉 add(emptied, …)〕", () => {
  const A = { key: "a", name: "Cup", count: 2 }, B = { key: "b", name: "Hat", count: 1, invalid: true }, keys = new Set(["a"]), soon = Date.now() + 4500;
  const rows = [
    [[{ list: [A], keys }], ["当前无 Giveaway · 下一场 Cup x2", [], false, 0], ["None live · Next Cup x2", [], false, 0]],
    [[{ list: [A], keys, now: { busy: true, left: 201 }, published: 3 }], ["进行中 3:21 · 下一场 Cup x2", ["本次已发布 3 场。"], false, 0], ["Live 3:21 · Next Cup x2", ["3 published this run."], false, 0]],
    [[{ list: [A], keys, failures: 1, retryAt: soon }], ["当前无 Giveaway · 连续失败 1 次", ["下一场 Cup x2", "5 秒后重新检查。"], true, 1], ["None live · 1 failure in a row", ["Next Cup x2", "Checks again in 5 seconds."], true, 1]],
    [[{ list: [A], keys, coolSince: 1, retryAt: soon }], ["当前无 Giveaway · 发布过于频繁", ["平台提示发布过于频繁,稍后自动重试。", "下一场 Cup x2", "5 秒后重新检查。"], true, 1], ["None live · Publishing too often", ["TikTok reports publishing too often. Retries automatically.", "Next Cup x2", "Checks again in 5 seconds."], true, 1]],
    [[{ list: [A], keys, refused: ["a"] }], ["当前无 Giveaway · 无法发布", ["平台已拒绝所勾选的 Giveaway,几分钟后自动重试。"], true, 1], ["None live · Can’t publish", ["TikTok declined the ticked giveaways. Retries in a few minutes."], true, 1]],
    [[{ list: [B], keys: new Set(["b"]) }], ["当前无 Giveaway · 奖品失效", ["所勾选 Giveaway 的奖品均已失效,勾选其他 Giveaway。"], true, 1], ["None live · Prize invalid", ["The prizes of all ticked giveaways are invalid. Tick other giveaways."], true, 1]],
    [[{ on: false }], ["当前无 Giveaway · 列表未读取", [], false, 0], ["None live · List not read", [], false, 0]],
    [[{ on: false, list: [A], keys }], ["当前无 Giveaway", [], false, 0], ["None live", [], false, 0]],
    [[{ list: [A] }, { running: false }], ["当前无 Giveaway · 未勾选下一场", ["点「开始」后才会自动发布。"], false, 0], ["None live · No next giveaway ticked", ["Auto-publish begins after you click Start."], false, 0]],
    [[{ list: [A], keys }, { running: false }], ["当前无 Giveaway · 自动发布未运行", ["点「开始」后才会自动发布。"], false, 0], ["None live · Auto-publish not running", ["Auto-publish begins after you click Start."], false, 0]],
    [[{ list: [A], keys: new Set(["gone"]), lockUntil: soon }], ["当前无 Giveaway · 已全部发布", ["刚点过 Start,5 秒后可再次发布。"], false, 0], ["None live · All published", ["Start was just clicked. Next publish available in 5 seconds."], false, 0]],
    [[{ keys: new Set(["gone"]), published: 2 }], ["当前无 Giveaway · 已全部发布", ["列表未读取", "本次已发布 2 场。"], false, 0], ["None live · All published", ["List not read", "2 published this run."], false, 0]],   // 列表里只有勾选的那些,发完自己扣空了:不是没读过
    [[{ keys: new Set(["gone"]), published: 1, now: { busy: true, left: 201 } }], ["进行中 3:21 · 已全部发布", ["列表未读取", "本次已发布 1 场。"], false, 0], ["Live 3:21 · All published", ["List not read", "1 published this run."], false, 0]],
    [[{ keys: new Set(["gone"]) }], ["当前无 Giveaway · 列表未读取", ["已全部发布"], false, 0], ["None live · List not read", ["All published"], false, 0]],   // 这次一场都没发过:照旧先说没读到列表
    [[{ keys: new Set(["gone"]), published: 2 }, { running: false }], ["当前无 Giveaway · 列表未读取", ["点「开始」后才会自动发布。", "本次已发布 2 场。"], false, 0], ["None live · List not read", ["Auto-publish begins after you click Start.", "2 published this run."], false, 0]],
    [[{ list: [{ key: "a", name: "(没有名字 123)", count: 1 }], keys }], ["当前无 Giveaway · 下一场 (未命名 123)", [], false, 0], ["None live · Next (Untitled 123)", [], false, 0]],
  ];
  for (const [args, zh, en] of rows) { assert.deepEqual(giveaway(...args), zh); assert.deepEqual(inLang("en", () => giveaway(...args)), en); }
  assert.equal(gwShow("我的(没有名字 1)杯子"), "我的(没有名字 1)杯子", "页面上真的名字不换");
});

// ── 续开设置：自动设置轮次的状态行、截止时间 ──
/* C = S.cold 里要改的；o：left 还要设几个、park 放着几个、stuck、host 有人在用页面、modal 设置窗口留着、cut 过了截止时间、pre 还没开播、products、S 要改的。交回 [灯, 主行, 详情] */
function cold(C = {}, o = {}) {
  const S = { running: true, mode: "live", paused: "", leader: true, buyNow: true, listOk: true, partial: false, products: new Map((o.products || []).map((p, i) => [i, { known: true, state: "none", ...p }])), ...o.S,
    cold: { on: true, halt: "", haltStart: false, gone: 0, sets: 0, wait: "", passed: true, liveSince: 0, ...C } };
  const body = between("  function coldLine() {\n", "\n  }\n");
  const r = new Function("S", "zhEn", "pl", "coldWhy", "coldParkLeft", "coldList", "coldStuckN", "coldTicked", "coldNotLive", "coldQuietMs", "hostBusy", "leftSetupOpen", "pastCutoff", "dialogs", body)(S, (a, b) => (state.lang === "en" ? b : a), pl, coldWhy,
    () => o.park || 0, () => Array(o.left || 0), () => o.stuck || 0, () => true, () => !!o.pre, () => 15000, () => !!o.host, () => !!o.modal, () => !!o.cut, () => (o.dialog ? [{}] : []));
  return r && [r.tone, r.st, r.more];
}
const both = (C, o) => [cold(C, o), inLang("en", () => cold(C, o))];
test("「自动设置轮次」状态行：主行只写一个状态，没选中的进详情；中英逐字〔改坏：把「需检查」挪到「页面使用中」后面〕", () => {
  assert.equal(cold({ on: false }), null);
  const rows = [
    [{ halt: "连着 3 次没设成" }, {}, ["stop", "已停止", ["原因:连续 3 次设置失败。", "关闭再打开「自动设置轮次」可继续。已停止的闪购仍正常续开。"]], ["stop", "Stopped", ["Reason: Setup failed 3 times in a row.", "To continue, turn “Set Rounds Automatically” off and on again. Stopped flash sales still restart."]]],
    [{ halt: "连着 3 次没设成" }, { park: 2 }, ["stop", "已停止", ["原因:连续 3 次设置失败。", "关闭再打开「自动设置轮次」可继续。已停止的闪购仍正常续开。", "已设置的 2 个开播后仍自动点 Start。"]], ["stop", "Stopped", ["Reason: Setup failed 3 times in a row.", "To continue, turn “Set Rounds Automatically” off and on again. Stopped flash sales still restart.", "2 already set up still start automatically once you’re live."]]],
    [{ halt: "开播前设好的连着几个没点上 Start", haltStart: true }, { park: 1 }, ["stop", "已停止 · 1 个需手动 Start", ["原因:连续多个闪购未点到 Start。", "关闭再打开「自动设置轮次」可继续。已停止的闪购仍正常续开。", "已设置的 1 个不再自动点 Start,需手动开始。"]], ["stop", "Stopped · Start 1 manually", ["Reason: Start not clicked on several flash sales in a row.", "To continue, turn “Set Rounds Automatically” off and on again. Stopped flash sales still restart.", "1 already set up needs a manual Start."]]],
    [{}, { S: { running: false }, park: 2, left: 3 }, ["mute", "等待开始", ["点「开始」后生效。", "已设置的 2 个在运行且开播后自动点 Start。"]], ["mute", "Waiting to start", ["Takes effect after you click Start.", "2 already set up start once running and live."]]],
    [{}, { S: { mode: "observe" } }, ["mute", "等待开始", ["点「开始」后生效。"]], ["mute", "Waiting to start", ["Takes effect after you click Start."]]],
    [{ wait: "host" }, { S: { paused: "x" }, left: 4 }, ["mute", "已暂停", ["点「继续」后恢复。", "剩余 4 个。"]], ["mute", "Paused", ["Continues after you click Resume.", "4 left."]]],
    [{ wait: "approval" }, { S: { leader: false }, left: 4 }, ["mute", "待命", ["由另一个 LIVE Manager 标签页负责,本页不执行点击。", "剩余 4 个。"]], ["mute", "Standby", ["Another LIVE Manager tab is in charge. This tab doesn’t click anything.", "4 left."]]],
    [{ wait: "gw" }, { cut: true, left: 4 }, ["mute", "已到截止时间", ["不再设置新的闪购。", "剩余 4 个。"]], ["mute", "Cut-off time reached", ["No more flash sales will be set up.", "4 left."]]],
    [{}, { cut: true, left: 4, stuck: 1 }, ["stop", "1 个需检查", ["1 个已点 Start,但卡片仍显示待开始。", "不再设置新的闪购。", "剩余 4 个。"]], ["stop", "1 to check", ["Start was clicked on 1, but the card still says ready to start.", "No more flash sales will be set up.", "4 left."]]],
    [{}, { S: { listOk: false }, left: 4 }, ["mute", "等待中", ["商品列表不可用,恢复后自动继续。", "剩余 4 个。"]], ["mute", "Waiting", ["The product list isn’t available. Continues once it’s back.", "4 left."]]],
    [{ wait: "approval" }, { left: 4, host: true }, ["stop", "待批准", ["页面空闲 15 秒后继续。", "剩余 4 个。"]], ["stop", "Awaiting approval", ["Continues after the page is idle for 15 sec.", "4 left."]]],
    [{ wait: "modal" }, { left: 1 }, ["mute", "等待中", ["剩余 1 个。"]], ["mute", "Waiting", ["1 left."]]],   // 页面上没弹窗:脚本在查商品、Giveaway 面板开着
    [{ wait: "modal" }, { left: 1, dialog: true }, ["stop", "弹窗未关闭", ["关闭页面上的弹窗后继续。", "剩余 1 个。"]], ["stop", "Pop-up open", ["Continues after the pop-up on the page is closed.", "1 left."]]],
    [{ wait: "acct" }, { left: 1 }, ["stop", "账号未读取", ["无法读取登录账号,读取成功后自动继续。", "剩余 1 个。"]], ["stop", "Account not read", ["Can’t read the signed-in account. Continues automatically once it’s read.", "1 left."]]],
    [{ wait: "host", gone: 2 }, { left: 1, stuck: 1 }, ["stop", "3 个需检查", ["1 个已点 Start,但卡片仍显示待开始。", "2 个已设置的闪购不再显示在卡片上,不会自动重设。", "页面空闲 15 秒后继续。", "剩余 1 个。"]], ["stop", "3 to check", ["Start was clicked on 1, but the card still says ready to start.", "2 flash sales set up earlier are no longer on their cards and won’t be set up again.", "Continues after the page is idle for 15 sec.", "1 left."]]],
    [{ wait: "host" }, { left: 1 }, ["mute", "页面使用中", ["页面空闲 15 秒后继续。", "剩余 1 个。"]], ["mute", "Page in use", ["Continues after the page is idle for 15 sec.", "1 left."]]],
    [{ wait: "start", liveSince: 1 }, { left: 1, park: 2 }, ["live", "正在开始…", ["正在开始开播前设置的闪购。", "剩余 1 个。", "已设置、待开始:2 个。"]], ["live", "Starting…", ["Starting flash sales set up before going live.", "1 left.", "Set up and ready to start: 2."]]],
    [{ wait: "start" }, { left: 1 }, ["stop", "开播状态未知", ["未检测到 Go LIVE 按钮和可用的 Start,检测到后自动继续。", "剩余 1 个。"]], ["stop", "LIVE status unknown", ["No Go LIVE button or available Start detected. Continues once either is found.", "1 left."]]],
    ...[["draft", "等待上一个商品开始。", "Waiting for the previous product to start."], ["prelive", "上一个商品的 Start 暂不可点。", "Start isn’t available yet on the previous product."], ["work", "正在优先处理续开和待开始的闪购。", "Restarts and ready flash sales go first."],
      ["gw", "Giveaway 即将结束,等待发布下一场。", "A giveaway is about to end. Waiting to publish the next one."], ["confirm", "正在确认刚设置的商品。", "Confirming the product just set up."]].map(([wait, zh, en]) => [{ wait }, { left: 1 }, ["mute", "等待中", [zh, "剩余 1 个。"]], ["mute", "Waiting", [en, "1 left."]]]),
    [{ passed: false, wait: "pass" }, { left: 1 }, ["mute", "检查中", ["正在从头检查商品列表,完成后开始设置。"]], ["mute", "Checking…", ["Checking the product list from the top. Setup starts afterwards."]]],
    [{ passed: false }, {}, ["mute", "检查中", ["正在从头检查商品列表,完成后开始设置。"]], ["mute", "Checking…", ["Checking the product list from the top. Setup starts afterwards."]]],
    [{ sets: 2 }, { S: { partial: true } }, ["mute", "检查中", ["商品列表尚未全部加载。", "本次运行已设置 2 个。"]], ["mute", "Checking…", ["The product list hasn’t fully loaded.", "2 set up this run."]]],
    [{ sets: 2 }, { left: 3, pre: true, park: 2 }, ["live", "设置中 · 剩余 3", ["开播前仅设置,开播后自动点 Start。", "已设置、待开始:2 个。", "本次运行已设置 2 个。"]], ["live", "Setting up · 3 left", ["Before you go live, products are only set up. Start is clicked afterwards.", "Set up and ready to start: 2.", "2 set up this run."]]],
    [{}, { left: 3 }, ["live", "设置中 · 剩余 3", []], ["live", "Setting up · 3 left", []]],
    [{ sets: 2 }, { pre: true, park: 2 }, ["mute", "等待开播 · 2 个待开始", ["开播前仅设置,开播后自动点 Start。", "已设置、待开始:2 个。", "本次运行已设置 2 个。"]], ["mute", "Waiting to go live · 2 ready to start", ["Before you go live, products are only set up. Start is clicked afterwards.", "Set up and ready to start: 2.", "2 set up this run."]]],
    [{}, { park: 1 }, ["mute", "1 个待开始", ["已设置、待开始:1 个。"]], ["mute", "1 ready to start", ["Set up and ready to start: 1."]]],
    [{ sets: 2 }, {}, ["live", "已完成", ["本次运行已设置 2 个。"]], ["live", "Done", ["2 set up this run."]]],
    [{}, { products: [{ coldOff: "failed" }, { skip: "no_stock" }, { bolt: false }] }, ["stop", "已完成 · 2 个未设置", ["2 个商品设置失败、无库存或已跳过。", "1 个商品没有 ⚡,无法设置。"]], ["stop", "Done · 2 not set up", ["2 failed, out of stock or skipped.", "1 product has no ⚡ and can’t be set up."]]],
    [{}, {}, ["mute", "无需设置", []], ["mute", "Nothing to set up", []]],
  ];
  for (const [C, o, zh, en] of rows) assert.deepEqual(both(C, o), [zh, en]);
});

test("每一种情况都有主行，灯只有三种（没有红）；没在往下做时不写「设置中」，列表没看全时不写「已完成」〔改坏：「设置中」不看 busy〕", () => {
  const TF = [false, true];
  for (const running of TF) for (const paused of ["", "x"]) for (const leader of TF) for (const listOk of TF) for (const cut of TF) for (const partial of TF) for (const passed of TF) for (const pre of TF) for (const left of [0, 2]) for (const park of [0, 1])
    for (const wait of ["", "gap", "pass", "host", "approval", "start"]) {
      const [tone, st, more] = cold({ passed, wait }, { S: { running, paused, leader, listOk, partial }, cut, pre, left, park });
      assert.ok(st && ["live", "stop", "mute"].includes(tone));
      assert.equal(new Set(more).size, more.length, "详情里同一句写了两遍");
      if (!running || paused || !leader || !listOk || cut) assert.ok(!/设置中|正在开始|已完成/.test(st), st);
      if (partial || !passed) assert.ok(!/已完成|无需设置/.test(st), st);
    }
});

test("截止时间没存成：面板上写短的，日志和 FSA.setCutoff() 照旧给原句〔改坏：直接写 err〕", () => {
  const show = new Function(`return ${between("  const cutErrShow = ", ";\n  ui.$('#cutEdit')")};`)();
  const cutoffFor = new Function("pad", `function cutoffFor(v, now) {${between("  function cutoffFor(v, now = Date.now()) {", "\n  }\n")}\n}\nreturn cutoffFor;`)(n => String(n).padStart(2, "0"));
  const noon = new Date(2026, 9, 29, 23, 30).getTime();
  assert.deepEqual([cutoffFor("9点", noon).err, cutoffFor("23:00", noon).err], ["要写成 HH:MM,比如 23:30", "23:00 已经过了(按今天算,早上 6 点分界),没有设"]);
  assert.deepEqual([show(cutoffFor("9点", noon).err), show(cutoffFor("23:00", noon).err), show("")], ["时间格式无效", "23:00 已过,未保存", ""]);
  assert.ok(CODE.includes("err = v ? setCutoff(v, 'panel') : '未填写时间'; ui.$('#cutMsg').textContent = cutErrShow(err);"));
  assert.ok(CODE.includes("ui.$('#cutSum').textContent = cut ? `${cut}${pastCutoff() ? zhEn(' · 已过', ' · Passed') : ''}` : zhEn('未设置', 'Not set');"));
});

test("「未设轮次」那一行和详情：数字口径不变；没有这类商品就不显示，「全不选」取消过的还在时留着；重画不换行尾箭头、展开状态不变〔改坏：去掉 C.bulk 那个条件〕", () => {
  const p = panel(), els = Object.fromEntries(["#coldRow", "#coldAll", "#coldAllN", "#coldSt", "#coldMore"].map(k => [k, new El("div")]));
  const cm = els["#coldMore"]; Object.defineProperty(cm, "children", { get() { return this.kids; } }); Object.defineProperty(cm, "lastElementChild", { get() { const l = this.kids[this.kids.length - 1]; return { remove: () => this.kids.splice(this.kids.indexOf(l), 1) }; } });
  const code = between("      const cl = coldLine(), ca = ui.$('#coldAll');\n", "    ui.$('#topnV').textContent");
  const draw = (cl, bs, C = {}) => { new Function("cl", "ca", "ui", "S", "coldBulkSet", "zhEn", "pl", "setTxt", "mkEl", `{ ${code}`)(cl, els["#coldAll"], { $: k => els[k] }, { cold: { bulk: {}, off: {}, ...C } }, () => bs, (a, b) => (state.lang === "en" ? b : a), pl,
    (e, t) => { if (e.textContent !== t) e.textContent = t; }, (t, c) => { const e = new El(t); e.className = c; return e; });
    return [els["#coldRow"].hidden, els["#coldAll"].hidden, els["#coldAllN"].textContent, els["#coldSt"].className, els["#coldSt"].textContent, cm.kids.map(k => k.textContent)]; };
  const cl = { tone: "live", st: "设置中 · 剩余 3", more: [] }, tail = "「全选」和「全不选」仅作用于已加载的商品,已设置和单独取消勾选的不变。";
  assert.deepEqual(draw(cl, { a: 12, m: 5, b: 3, s: 2 }), [false, false, "已勾选 5 / 12", "chip c-live", "设置中 · 剩余 3", ["仅统计带 ⚡ 的商品。", "3 个商品尚未确认是否带 ⚡。", "2 个商品由你单独取消勾选,「全选」不会恢复。", tail]]);
  cm.hidden = false;
  assert.deepEqual(draw(cl, { a: 0, m: 0, b: 3, s: 0 }).slice(1, 3), [false, "检查中"]);
  assert.deepEqual(draw(cl, { a: 0, m: 0, b: 0, s: 0 }).filter((_, i) => i === 1 || i === 5), [true, [tail]]);
  assert.equal(cm.hidden, false, "重画把展开的详情收起来了");
  assert.equal(draw(cl, { a: 0, m: 0, b: 0, s: 0 }, { bulk: { k: 1 }, off: { k: 1 } })[1], false);
  assert.deepEqual(draw(null, null).slice(0, 2), [true, true], "开关关着整块不显示");
  assert.deepEqual(inLang("en", () => draw({ ...cl, st: "Setting up · 3 left" }, { a: 12, m: 5, b: 3, s: 1 })), [false, false, "5 of 12 ticked", "chip c-live", "Setting up · 3 left",
    ["Counts only products with ⚡.", "3 not checked for ⚡ yet.", "1 unticked individually. “Select All” doesn’t restore it.", "“Select All” and “Deselect All” apply to loaded products only. Ones already set up or unticked individually stay the same."]]);
});

// ── 批准卡 ──
const untilOf = (lang, t, now) => new Function("zhEn", "pad", "Date", `${between("  // ───────────────────────── 批准(面板上,0.9.3) ─────────────────────────\n", "  // 运行中缺批准:")}\nreturn untilShow;`)(
  (a, b) => (lang === "en" ? b : a), n => String(n).padStart(2, "0"), class extends Date { constructor(...a) { super(...(a.length ? a : [now])); } })(t);

test("失效时间：今天、明天、别的日子，中英逐字〔改坏：去掉 tomorrow 那一段〕", () => {
  const now = new Date(2026, 11, 24, 23, 30).getTime(), at = (d, h) => new Date(2026, 11, d, h).getTime();
  const rows = [[at(24, 6), "今天 06:00", "today 06:00"], [at(25, 6), "明天 06:00", "tomorrow 06:00"], [at(26, 6), "12-26 06:00", "Dec 26 06:00"]];
  for (const [t, zh, en] of rows) assert.deepEqual([untilOf("zh", t, now), untilOf("en", t, now)], [zh, en]);
});

/* 真的跑一遍 renderApprovals。plan = 这次要用到的批准，acct = 登录的账号，last4 = 后四位；交回画出来的字 */
function approvals(plan, { acct = "tt:123456|u:", last4 = "…3456" } = {}) {
  const els = {}, $ = k => (els[k] ||= Object.assign(new El("div"), { on: {}, getAttribute(a) { return this.attrs[a]; } }));
  for (const k of ["#ask", "#apSum", "#apHint", "#apTbl"]) { const e = $(k); e.classList = { toggle: (c, v) => { e.on[c] = v; } }; }
  $("#apBox").hidden = true;
  const make = t => { const e = new El(t), set = new Set(); Object.defineProperty(e, "innerHTML", { set(h) { const st = [e]; for (const [, end, tag, cls] of h.matchAll(/<(\/?)(\w+)(?: class="([^"]*)")?>/g)) { if (end) { st.pop(); continue; } const k = make(tag); k.className = cls || ""; st.at(-1).append(k); st.push(k); } } });
    e.querySelector = s => e.all(s.slice(1))[0]; e.appendChild = k => e.append(k); e.classList = { toggle: (c, v) => (v ? set.add(c) : set.delete(c)) }; return e; };
  for (const k of ["#apNeed", "#apTbl"]) $(k).appendChild = x => els[k].append(x);
  const apEls = (l, more) => [l.name, ...[l.value, ...(more ? l.more : [])].filter(Boolean)].map(t => { const e = new El("span"); e.append(t); return e; });
  new Function("ui", "asks", "apValid", "drawBy", "apPlan", "zhEn", "curLang", "apLabel", "apEls", "acctNow", "acctShort", "untilShow", "untilText", "hhmmss", "document", between("  function renderApprovals() {\n", "\n  }\n  function renderLog"))(
    { $ }, new Map(), () => false, () => {}, () => plan, (a, b) => (state.lang === "en" ? b : a), () => state.lang, apLabel, apEls, () => acct, () => last4, () => (state.lang === "en" ? "tomorrow 06:00" : "明天 06:00"), () => "明天 06:00", () => "21:05:07", { createElement: make });
  const T = k => $(k).textContent;
  return { sum: T("#apSumT"), dot: $("#apDot").className, all: [$("#apAll").hidden, T("#apAll")], til: [$("#apTil").hidden, T("#apTil")], note: T("#apNote").split("\n"), hint: [$("#apHintRow").hidden, $("#apHint").on.warn, T("#apHint")],
    need: $("#apNeed").kids.map(k => k.title), tail: $("#apNeed").all("tail").map(k => k.textContent), right: $("#apTbl").all("r").map(k => k.textContent), tips: $("#apTbl").all("t").map(k => k.title) };
}

test("批准卡：还有几项、有效到什么时候、账号三种情况、每项右边和悬停，中英逐字〔改坏：改掉 renderApprovals 里任意一句；悬停换回 x.desc〕", () => {
  const no = (fp, asked = false) => ({ fp, desc: "内部描述", ok: false, asked }), yes = fp => ({ fp, desc: "内部描述", ok: true, at: 1, until: 2 });
  const both = (...a) => [approvals(...a), inLang("en", () => approvals(...a))], pick = (k, ...a) => both(...a).map(v => v[k]);
  const two = [no(FP.set), no(FP.ready)], done = [yes(FP.set), yes(FP.ready)];
  assert.deepEqual(pick("sum", [no(FP.set, true), no(FP.ready)]), ["上方 1 项待批准", "1 awaiting approval above"]);   // 只数上面正在问的
  assert.deepEqual(pick("sum", [no(FP.set, true), no(FP.ready, true)]), ["上方 2 项待批准", "2 awaiting approval above"]);
  assert.deepEqual(pick("sum", two), ["2 项待批准", "2 awaiting approval"]);
  assert.deepEqual(pick("sum", done), ["已全部批准", "All approved"]);
  assert.deepEqual([two, done].map(p => approvals(p).dot), ["dot need", "dot ok"]);
  assert.deepEqual(pick("all", two), [[false, "全部批准"], [false, "Approve All"]]);
  assert.deepEqual(pick("til", two), [[false, "有效至早上 6 点"], [false, "Valid until 6 AM"]]);
  for (const p of [done, [no(FP.set, true), no(FP.ready)]]) assert.deepEqual([approvals(p).all[0], approvals(p).til[0]], [true, true], "都批准了、问题框在问的时候，按钮和小字一起藏");
  const cover = ["批准范围为所列全部项目,失效时间显示在各项右侧。", "Covers every item listed. Each item shows when it expires."], end = ["批准在早上 6 点或更换账号后失效。", "Approvals end at 6 AM or when the account changes."];
  assert.deepEqual(pick("note", two), [[cover[0], "2 项待批准", end[0]], [cover[1], "2 awaiting approval", end[1]]]);
  assert.deepEqual(pick("note", done), [[cover[0], "有效至明天 06:00", end[0]], [cover[1], "Valid until tomorrow 06:00", end[1]]]);
  // 账号：读得到（收在详情里）、后四位取不到、整个读不到（黄字，不收起）
  assert.deepEqual(pick("hint", two), [[true, false, "账号:…3456"], [true, false, "Account: …3456"]]);
  assert.deepEqual(pick("hint", two, { last4: "读不到" }), [[true, false, "账号:无法读取"], [true, false, "Account: Can’t read"]]);
  assert.deepEqual(pick("hint", two, { acct: "" }), [[false, true, "账号:无法读取"], [false, true, "Account: Can’t read"]]);
  assert.deepEqual(pick("note", two, { acct: "" }).map(n => n.slice(0, 2)), [["批准在早上 6 点失效。", "在能读取账号的标签页里批准。"], ["Approvals end at 6 AM.", "Approve in a tab that can read the account if you can."]]);
  // 每项右边、悬停（名称加数值，已批准的也写全五个数；第二行由观察器翻，中文原句要在英文词典里查得到）
  const mix = [yes(FP.set), no(FP.ready)];
  assert.deepEqual(pick("right", mix), [["至明天 06:00", "待批准"], ["Until tomorrow 06:00", "Awaiting approval"]]);
  const [zh, en] = pick("tips", mix);
  assert.match(zh[0], /^闪购参数 总库存 999 · 每轮 5 · 倒计时 10 秒 · 时长 10 分钟 · 轮间 30 秒\n批准时间 .+,失效时间 明天 06:00$/);
  assert.equal(zh[1], "自动开始 已就绪的闪购");
  assert.deepEqual(en.map(toEn), [`Flash Sale Values ${SET_EN}\nApproved 21:05:07, expires tomorrow 06:00`, "Auto-Start Ready flash sales"]);
  assert.deepEqual(pick("need", two), [[`闪购参数 ${SET}`, "自动开始 已就绪的闪购"], [`Flash Sale Values ${SET_EN}`, "Auto-Start Ready flash sales"]]);
  // 直接列出来的 Giveaway:中奖人数没读到的那一项行尾写明,别的项和读到了的都不写
  const gwOf = winners => no(JSON.stringify({ kind: "giveaway-publish", key: "k", name: "杯子", winners, mins: 10 }));
  assert.deepEqual(pick("tail", [gwOf(null), ...two]), [["中奖人数未读取"], ["Winner count not read"]]);
  assert.deepEqual(pick("tail", [gwOf(3)]), [[], []]);
});

test("黄点的行读屏多念一声「提醒」，灰点的行不念；收掉带焦点的那一行，焦点落到剩下的详情上〔改坏：焦点只找原来那一行〕", () => {
  const sr = (S, lang = "zh") => inLang(lang, () => { const p = panel(S); p.paintWhy([HID(75)]); return p.why.all("wdot").map(e => e.attrs["aria-label"] || ""); });
  assert.deepEqual([sr({}), sr({}, "en"), sr({ running: false })], [["提醒"], ["Warning"], [""]]);
  const p = panel();
  p.paintWhy(["最久没看到:3 分钟", HID(75)]);
  p.why.all("dtl")[0].focus();
  p.paintWhy(["最久没看到:3 分钟"]);
  assert.equal(p.root.activeElement, p.why.all("dtl")[0]);
});

test("「平台已拒绝」那条读不到名字时换成面板的写法，英文不露中文〔改坏：名字不过 gwShow〕", () => {
  const raw = "🎁 (没有名字 77):平台拒了,先发别的,3 分钟后再试。看一下奖品";
  assert.equal(warnView(raw, false).name, "(未命名 77)");
  assert.equal(inLang("en", () => warnView(raw, false).name), "(Untitled 77)");
});

test("「检查方式」那颗按钮的读屏名带项目名和当前值，中英成对〔改坏：删掉 aria-label 那句〕", () => {
  assert.ok(CODE.includes("name = CFG.scanMode === 'jump' ? zhEn('检查方式:跳转', 'Check Method: Jump') : zhEn('检查方式:逐屏', 'Check Method: Scroll');"));
  assert.ok(CODE.includes("md.setAttribute('aria-label', name)"));
});
