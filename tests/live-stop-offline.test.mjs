// 直播画面里会动到程序运作的几件（12-16 起），页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs）：
//   1. 停止点两次（「最怕」第 3 条：点一下就把直播停了 / 该停的停不掉）：这一场播上过以后第一下只武装（确认停止），6 秒内再点才发；
//      播到一半断流重连照样两下；一开始还没播上的连接中一下就取消；断线时点不了，连回来能点。「播上过」只有一个判断
//      （sessionWentLive），连接中画中性还是黄（总灯、状态行、取景框右角）也问它；
//   2. 已播时长：状态词后面「 · 01:02:03」，只在直播中，连接中、断线、没有开播时间、超过 48 小时都不显示；
//   3. 精确命中进状态行（「最怕」第 2 条：报警来了看不见）：任何宽度都出、排在最前、报警格收着也出、关着不出、回放的不出；
//      标为已读只撤这一条，清空报警全撤，回首页全撤；860 以下变体、疑似汇总成一条要留意的，看过就撤；
//   4. 闪购（「最怕」第 4 条）：断线时开始、停止、继续点不了，连回来恢复；停止写全「停止闪购」；等批准时小格和标题行黄、
//      那一句在最上面，不进状态行；
//   5. 和本机后台断开的两段（「最怕」第 6 条：断线恢复后按钮还灰着、灯还是「不知道」）：断 → 20 秒 → 连回来，类、按钮、灯全恢复。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop, hello, T, web } from "./desktop-page.mjs";
import { SAMPLE, st, rowOf } from "./flash-fixtures.mjs";

const calm = (extra = {}) => st(Object.assign({ attention: [], alerts: [], app_version: "0.9.0",
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));
const hidden = (page, id) => page.el(id).classList.contains("hidden");
const has = (page, id, cls) => page.el(id).classList.contains(cls);
const stops = (page) => page.sent.filter((m) => m.type === "stop").length;
const status = (page, state, detail = "") => page.push({ type: "status", state, detail });
const mark = (page) => page.el("strip-mark").getAttribute("class");
const alertMsg = (id, tier, extra = {}) => Object.assign({ type: "alert", alert_id: id, term: tier === "exact" ? "cura" : "gratis",
  tier, ts: T, matched: "cura", session: "s1", context: "esta crema cura todo" }, extra);
// 状态行此刻的次序（renderConditions 写的 style.order）：节点 id 或类名
const condOrder = (page, nodes) => nodes.slice().sort((a, b) => Number(a.style.order) - Number(b.style.order));

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";
  const T2 = (zh, en) => (lang === "en" ? en : zh);

  // ---- 1. 停止 ----
  test(name("停止：一开始还没播上的连接中，点一下就取消（画法不变，不武装）"), () => {
    const page = loadDesktop({ lang });
    hello(page, { status: { state: "connecting", detail: "" } });
    assert.ok(!hidden(page, "stop-btn"));
    page.el("stop-btn").click();
    assert.equal(stops(page), 1, "一下就发");
    assert.equal(page.el("stop-btn").dataset.confirm, undefined);
    assert.equal(page.el("stop-armed").textContent, "");
  });

  test(name("停止：直播中第一下只武装（确认停止、红字红边），小方块和平时的字留在按钮里；6 秒内再点才发；过时复原"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    const btn = page.el("stop-btn");
    btn.click();
    assert.equal(stops(page), 0, "第一下不发");
    assert.equal(btn.dataset.confirm, "1", "武装着：红字红边（style.css #stop-btn[data-confirm]）");
    assert.equal(page.el("stop-armed").textContent, T2("确认停止", "Stop?"));
    assert.equal(btn.getAttribute("aria-label"), T2("确认停止", "Stop?"), "读屏念武装的字");
    // 平时的小方块和字还在按钮里（撑着宽度）：脚本只写 #stop-armed，按钮本身的字一直没被换掉（页面上的结构见下面样式表那条）
    assert.equal(btn.childNodes.length, 0, "按钮本身没被整个换字（假 DOM 不建静态的子节点，脚本写过字这里就会有）");
    page.fire(6000);
    assert.equal(btn.dataset.confirm, undefined, "6 秒复原");
    assert.equal(page.el("stop-armed").textContent, "");
    assert.equal(btn.getAttribute("aria-label"), null);
    btn.click();
    assert.equal(stops(page), 0, "复原以后又从第一下算");
    btn.click();
    assert.equal(stops(page), 1, "第二下才发");
    assert.equal(btn.dataset.confirm, undefined);
  });

  test(name("停止：播到一半断流重连（状态也是连接中）照样两下；断流重连途中刷新的页面靠后端的开播时间认出播上过"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    status(page, "connecting", T2("重连中：直播流断了", "Reconnecting: the stream dropped"));
    page.el("stop-btn").click();
    assert.equal(stops(page), 0, "播上过以后的连接中：第一下不发");
    page.el("stop-btn").click();
    assert.equal(stops(page), 1);
    // 刷新：页面上没看到过直播中，hello 里有这一场的开播时间
    const fresh = loadDesktop({ lang });
    hello(fresh, { status: { state: "connecting", detail: "" }, session_started_at: T - 600 });
    fresh.el("stop-btn").click();
    assert.equal(stops(fresh), 0, "有开播时间就算播上过");
    assert.equal(fresh.el("stop-btn").dataset.confirm, "1");
  });

  test(name("停止：断线时点不了，连回来能点；武装着断线、换主播、回首页都作废"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.el("stop-btn").click();
    assert.equal(page.el("stop-btn").dataset.confirm, "1");
    page.closeSocket();
    assert.equal(page.el("stop-btn").disabled, true, "断开第一秒起点不了");
    assert.equal(page.el("stop-btn").dataset.confirm, undefined, "断线：武装作废");
    page.el("stop-btn").click();
    assert.equal(stops(page), 0);
    page.reopen();
    hello(page);
    assert.equal(page.el("stop-btn").disabled, false, "连回来能点");
    page.el("stop-btn").click();
    page.push({ type: "session_break", ts: T + 5, streamer: "otra" });          // 换主播：新的一场
    assert.equal(page.el("stop-btn").dataset.confirm, undefined, "换主播：武装作废");
    status(page, "live");
    page.el("stop-btn").click();
    status(page, "idle");
    assert.equal(page.el("stop-btn").dataset.confirm, undefined, "回首页：武装作废");
    assert.equal(stops(page), 0);
  });

  test(name("取景框右角：无延迟绿、延迟 N 秒黄或红；红灯而且没有积压（识别连续出错）写识别出错，不写延迟 0 秒"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    const corner = () => [page.el("live-frame-corner-text").textContent,
      ["on", "warn", "fail"].filter((c) => page.el("live-frame-corner").classList.contains(c)).join()];
    const health = (level, sec) => page.push({ type: "health", level, backlog_sec: sec, text: "x" });
    assert.deepEqual(corner(), [T2("无延迟", "On time"), "on"]);
    health("lagging", 12);
    assert.deepEqual(corner(), [T2("延迟 12 秒", "12 sec behind"), "warn"]);
    health("degraded", 45);
    assert.deepEqual(corner(), [T2("延迟 45 秒", "45 sec behind"), "fail"]);
    health("degraded", 0);
    assert.deepEqual(corner(), [T2("识别出错", "Recognition error"), "fail"]);
    health("lagging", 0);
    assert.deepEqual(corner(), [T2("延迟 0 秒", "0 sec behind"), "warn"], "刚改用 CPU 的黄灯不写出错");
  });

  test(name("连接中的颜色按这一场播上过没有分：第一次连中性；播到一半重连总灯黄、状态行那一条黄、取景框右角写「连接中」"), () => {
    const page = loadDesktop({ lang });
    hello(page, { status: { state: "connecting", detail: T2("正在解析直播地址…", "Resolving the stream…") } });
    assert.equal(mark(page), "mark idle", "第一次连：总灯空心");
    assert.ok(has(page, "status-banner", "cond-info"), "第一次连：状态行那一条是普通的");
    assert.ok(hidden(page, "live-frame-corner"), "第一次连：右角不写");
    status(page, "live");
    assert.equal(mark(page), "mark on");
    status(page, "connecting", T2("重连中：直播流断了", "Reconnecting: the stream dropped"));
    assert.equal(mark(page), "mark warn", "播上过以后的连接中：总灯黄");
    assert.ok(has(page, "status-banner", "cond-attn"), "状态行那一条黄（灯和标题）");
    assert.ok(!hidden(page, "live-frame-corner"));
    assert.ok(has(page, "live-frame-corner", "warn"));
    assert.equal(page.el("live-frame-corner-text").textContent, T2("连接中", "Connecting…"));
  });

  // ---- 2. 已播时长 ----
  test(name("已播时长：直播中在状态词后面写 · HH:MM:SS，每秒走；连接中、断线、没有开播时间、负数、超过 48 小时都不显示"), () => {
    const page = loadDesktop({ lang });
    hello(page, { session_started_at: T - 3723 });
    const text = () => page.el("status-text").textContent;
    assert.equal(text(), T2("直播中", "Live") + " · 01:02:03 @luna_demo");
    page.advance(1000);
    page.tick(1000);
    assert.equal(text(), T2("直播中", "Live") + " · 01:02:04 @luna_demo", "每秒走一次（主播前面只空一格）");
    status(page, "connecting");
    assert.equal(text(), T2("连接中", "Connecting…") + " @luna_demo", "连接中（断流重连）不显示");
    status(page, "live");
    assert.match(text(), / · 01:02:04 @/);
    page.closeSocket();
    assert.ok(!/\d\d:\d\d:\d\d/.test(text()), "断线不显示");
    page.reopen();
    hello(page, { session_started_at: T - 48 * 3600 - 5 });
    assert.equal(text(), T2("直播中", "Live") + " @luna_demo", "超过 48 小时不显示");
    page.push({ type: "config", session_started_at: T + 1000 });
    assert.equal(text(), T2("直播中", "Live") + " @luna_demo", "负数不显示");
    page.push({ type: "config", session_started_at: T - 58 });          // 页面的钟上面走了 1 秒
    assert.equal(text(), T2("直播中", "Live") + " · 00:00:59 @luna_demo", "两位小时");
    page.push({ type: "config", session_started_at: null });
    assert.equal(text(), T2("直播中", "Live") + " @luna_demo", "新的一场（null）不显示");
  });

  // ---- 3. 报警进状态行 ----
  test(name("精确命中：报警格收着也立刻进状态行（出问题），排在要留意和别的出问题前面；译文到了补上；标为已读只撤这一条"), () => {
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: true });
    page.push({ type: "incident", id: "api_probe", level: "warn", text: T2("翻译接口没回应：稍后再试", "Translation API not responding: try later") });
    assert.ok(!has(page, "alert-panel", "open"), "报警那一格收着");
    page.push(alertMsg("a1", "exact"));
    page.push({ type: "health", level: "degraded", backlog_sec: 75, text: T2("检测已降级：识别落后 75 秒", "Detection degraded: 75 sec behind") });
    const lines = page.el("alert-lines").children;
    assert.equal(lines.length, 1);
    const line = lines[0];
    assert.ok(line.classList.contains("cond-fail"), "出问题的一条");
    assert.ok(line.classList.contains("cond-first"), "后来的降级也是出问题，精确命中照样排第一");
    assert.equal(mark(page), "mark fail", "总灯红");
    const all = condOrder(page, [line, page.el("health-bar"), page.el("incident-bar").children[0]]);
    assert.deepEqual(all.map((n) => n === line ? "alert" : n === page.el("health-bar") ? "health" : "incident"),
                     ["alert", "health", "incident"]);
    assert.equal(line.querySelectorAll(".cond-title")[0].textContent, T2("违禁词「cura」", "Banned term “cura”"));
    assert.ok(line.textContent.includes(T2("「esta crema cura todo」", "“esta crema cura todo”")));
    page.push({ type: "alert_update", alert_id: "a1", context_zh: "这面霜包治百病" });
    assert.ok(line.textContent.includes(T2("（这面霜包治百病）", " (这面霜包治百病)")), "译文到了补上：" + line.textContent);
    line.querySelectorAll(".alert-line-seen")[0].click();
    assert.equal(page.el("alert-lines").children.length, 0, "标为已读：状态行那一条撤了");
    assert.equal(page.el("alert-list").children.length, 1, "报警格里那一条还在");
    assert.equal(page.sent.filter((m) => /alert|seen/.test(m.type)).length, 0, "只记在这一页，不发给后端");
  });

  test(name("精确命中：几条各算一条；清空报警全撤；回首页全撤（红线不带回首页）"), () => {
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: true });
    page.push(alertMsg("a1", "exact"));
    page.push(alertMsg("a2", "exact", { term: "milagro" }));
    assert.equal(page.el("alert-lines").children.length, 2);
    page.el("clear-alerts").click();
    assert.equal(page.el("alert-lines").children.length, 0, "清空报警全撤");
    page.push(alertMsg("a3", "exact"));
    assert.equal(page.el("alert-lines").children.length, 1);
    status(page, "idle");
    assert.equal(page.el("alert-lines").children.length, 0, "回首页全撤");
    assert.notEqual(mark(page), "mark fail", "首页的总灯不因上一场的报警变红");
  });

  test(name("精确命中：报警关着不出；刷新、重连回放进来的旧报警不出；变体、疑似在宽窗口不出"), () => {
    const off = loadDesktop({ lang });
    hello(off, { alerts_enabled: false });
    off.push(alertMsg("a1", "exact"));
    assert.equal(off.el("alert-lines").children.length, 0, "关着不出");
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: true });
    page.push(alertMsg("a1", "exact", { replay: true }));
    assert.equal(page.el("alert-lines").children.length, 0, "回放的不出");
    page.push(alertMsg("a2", "variant"));
    page.push(alertMsg("a3", "fuzzy"));
    assert.ok(hidden(page, "alert-new"), "860 及以上变体、疑似不出状态行");
    assert.equal(page.el("alert-new").style.order || "", "");
  });

  test(name("860 以下：变体、疑似汇总成一条要留意的「N 条新报警 · 「词」 · 时间」；点它展开报警那一格；展开过、清空就撤；精确的照旧一条一条"), () => {
    const page = loadDesktop({ lang, narrow: true });
    hello(page, { alerts_enabled: true });
    page.push(alertMsg("a1", "variant"));
    page.push(alertMsg("a2", "fuzzy", { term: "garantizado", ts: T + 61 }));
    assert.ok(!hidden(page, "alert-new"));
    assert.ok(has(page, "alert-new", "cond-attn"), "要留意的一条");
    const d = new Date((T + 61) * 1000);
    const hhmmss = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
    assert.equal(page.el("alert-new-btn").textContent, T2("2 条新报警 · 「garantizado」 · ", "2 new · “garantizado” · ") + hhmmss);
    page.push(alertMsg("a3", "exact"));
    assert.equal(page.el("alert-lines").children.length, 1, "精确的照旧单独一条（红）");
    page.el("alert-new-btn").click();
    assert.ok(has(page, "alert-panel", "open"), "点它：报警那一格展开");
    assert.ok(hidden(page, "alert-new"), "看过就撤");
    page.push(alertMsg("a4", "variant"));
    assert.ok(!hidden(page, "alert-new"));
    page.el("alert-toggle").click();                 // 收起
    page.el("alert-toggle").click();                 // 他自己展开
    assert.ok(hidden(page, "alert-new"), "展开过报警那一格就撤");
    page.push(alertMsg("a5", "variant"));
    page.el("clear-alerts").click();
    assert.ok(hidden(page, "alert-new"), "清空报警就撤");
  });

  // ---- 4. 闪购 ----
  test(name("闪购：停止写全「停止闪购」；断线时开始、停止、继续、打开闪购助手都点不了，连回来恢复"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_start_enabled: true, flash_sale: calm() });
    page.el("flash-btn").click();
    const stop = page.el("flash-stop");
    assert.ok(!hidden(page, "flash-stop"));
    assert.equal(stop.textContent, T2("停止闪购", "Stop Flash Sale"));
    assert.equal(stop.disabled, false);
    page.closeSocket();
    assert.equal(stop.disabled, true, "断线：停止点不了");
    assert.equal(page.el("flash-open").disabled, true, "断线：打开闪购助手点不了");
    page.reopen();
    hello(page, { flash_start_enabled: true, flash_sale: calm() });
    assert.equal(stop.disabled, false, "连回来恢复");
    assert.equal(page.el("flash-open").disabled, false);
    stop.click();
    assert.equal(page.sent.filter((m) => m.type === "flash_control" && m.action === "stop").length, 1, "点了照常发");
  });

  test(name("闪购等批准：小格和那一格标题行变黄「需处理」，那一行在最上面（按钮上面）、下面几行不重复；不进状态行"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_start_enabled: true, flash_sale: calm({ approvals_pending: 2 }) });
    assert.ok(has(page, "flash-btn", "attn"), "小格黄");
    assert.equal(page.el("flash-state").textContent, T2("需处理", "Needs attention"));
    assert.equal(page.el("flash-state").getAttribute("data-tone"), "attn");
    assert.ok(!hidden(page, "flash-approve"));
    const row = rowOf(page.el("flash-approve"));
    assert.deepEqual([row.name, row.value, row.tone], [T2("待批准", "Awaiting approval"), T2("2 项", "2 items"), "warn"]);
    assert.equal(row.detail, T2("在专用 Chrome 的闪购面板中点「批准」。", "Click Approve in the Flash Sale panel in the dedicated Chrome."));
    assert.ok(!page.el("flash-detail").children.some((el) => rowOf(el).name === row.name), "下面几行不重复");
    assert.ok(page.el("conditions").classList.contains("empty"), "不出状态行");
    page.push(Object.assign({ type: "flash_sale" }, calm({ approvals_pending: 0 })));
    assert.ok(hidden(page, "flash-approve"));
    assert.ok(!has(page, "flash-btn", "attn"));
  });

  // ---- 5. 断线两段 ----
  test(name("断线两段：断开第一秒起 body.reconnecting、会发指令的按钮置灰；20 秒后 body.offline、状态行出问题、总灯红；连回来全恢复"), () => {
    const page = loadDesktop({ lang });
    hello(page, { float_window: { available: true, open: false }, viewer: { on: false } });
    const LOCKED = ["stop-btn", "switch-btn", "float-btn", "share-toggle", "update-btn", "migrate-btn", "recent-clear", "transcript-export"];
    const before = Object.fromEntries(LOCKED.map((id) => [id, page.el(id).disabled]));
    assert.equal(before["stop-btn"], false);
    assert.equal(before["float-btn"], false);
    page.closeSocket();
    assert.ok(page.body.classList.contains("reconnecting"), "第一段");
    assert.ok(!page.body.classList.contains("offline"));
    for (const id of LOCKED) assert.equal(page.el(id).disabled, true, id + " 断开第一秒起置灰");
    assert.ok(page.el("conditions").classList.contains("empty"), "第一段不出状态行");
    assert.notEqual(mark(page), "mark fail");
    page.advance(21000);
    page.reopen(false);                              // 20 秒后又一次没连上
    assert.ok(page.body.classList.contains("offline"), "第二段");
    assert.ok(!page.body.classList.contains("reconnecting"));
    assert.ok(has(page, "status-banner", "cond-fail"), "超过 20 秒那句是出问题的一条");
    assert.equal(mark(page), "mark fail", "总灯红");
    for (const id of LOCKED) assert.equal(page.el(id).disabled, true, id + " 照旧置灰");
    page.reopen();
    hello(page, { float_window: { available: true, open: false }, viewer: { on: false } });
    assert.ok(!page.body.classList.contains("offline") && !page.body.classList.contains("reconnecting"), "类都去掉");
    for (const id of LOCKED) {
      assert.equal(page.el(id).disabled, before[id], id + " 照真实状态恢复");
      assert.equal(page.el(id).dataset.cmdLock, undefined, id + " 没有残留的锁");
    }
    assert.equal(mark(page), "mark on", "总灯回来");
    assert.ok(page.el("conditions").classList.contains("empty"), "状态行那条红的撤了");
    assert.equal(page.el("start-btn").disabled, false);
  });

  test(name("断线两段：自己本来就置灰的按钮连回来照旧置灰；断线时在换主播框里敲字也点不了确认"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.el("switch-btn").click();
    assert.equal(page.el("switch-confirm").disabled, true, "还没选人：本来就点不了");
    page.closeSocket();
    const input = page.el("switch-input");
    input.value = "@otra.tienda";
    input.fire("input");
    assert.equal(page.el("switch-confirm").disabled, true, "断线时选了人也点不了");
    page.reopen();
    hello(page);
    page.el("switch-btn").click();
    input.value = "";
    input.fire("input");
    assert.equal(page.el("switch-confirm").disabled, true, "连回来：没选人照旧点不了（按它自己的规矩）");
    input.value = "@otra.tienda";
    input.fire("input");
    assert.equal(page.el("switch-confirm").disabled, false);
  });
}

// ---- 页面文件和样式表（语言无关） ----
const CSS = web("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (sel) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp("(^|\\n)" + esc + " \\{([^}]*)\\}").exec(CSS);
  assert.ok(m, "style.css 里找不到 " + sel);
  return m[2];
};

test("停止按钮：平时的小方块和字、武装的字在同一颗按钮里；武装时平时那份只是藏起来（还撑着宽度），红字红边不填底", () => {
  const tag = /<button id="stop-btn"[^>]*>([\s\S]*?)<\/button>/.exec(web("index.html"))[1];
  assert.match(tag, /^<span class="stop-glyph" aria-hidden="true"><\/span><span class="lbl" data-en="Stop">停止<\/span><span id="stop-armed" class="stop-armed" aria-hidden="true"><\/span>$/);
  assert.match(rule("#stop-btn[data-confirm=\"1\"] > .stop-glyph, #stop-btn[data-confirm=\"1\"] > .lbl"), /visibility: hidden;/);
  assert.doesNotMatch(rule("#stop-btn[data-confirm=\"1\"] > .stop-glyph, #stop-btn[data-confirm=\"1\"] > .lbl"), /display/, "不用 display: none（那样按钮会变窄）");
  assert.match(rule(".stop-armed"), /position: absolute;/);
  assert.match(rule(".stop-armed"), /inset: 0;/);
  const armed = rule("#stop-btn[data-confirm=\"1\"], #stop-btn[data-confirm=\"1\"]:hover, #stop-btn[data-confirm=\"1\"]:active");
  assert.match(armed, /background-color: transparent;/);
  assert.match(armed, /color: var\(--critical\);/);
  assert.match(armed, /box-shadow: inset 0 0 0 1px var\(--critical\);/);
});

test("断线两段的样式：第一段数换色（--text-3，不用透明度），第二段灯是虚线圈、数写「—」；都只挂在 body 的两个类上", () => {
  const dim = rule("body.reconnecting #strip .chip .chip-state, body.reconnecting #strip .chip .chip-n, body.reconnecting #dock .panel-state,\nbody.offline #strip .chip .chip-state, body.offline #strip .chip .chip-n, body.offline #dock .panel-state");
  assert.match(dim, /color: var\(--text-3\);/);
  assert.ok(!/body\.(reconnecting|offline)[^{]*\{[^}]*opacity/.test(CSS), "不用 opacity");
  assert.match(rule("body.offline #strip .chip .lamp, body.offline #dock .panel-head .lamp"), /border: 1\.5px dashed var\(--text-3\);/);
  assert.match(rule("body.offline #strip .chip .chip-state::after, body.offline #strip .chip .chip-n::after, body.offline #dock .panel-state::after"), /content: "\\2014";/);
  // 要压过小格、标题行自己按状态上的颜色（#flash-btn.attn .chip-state 是一个 id 两个类）：这几条都带 #strip / #dock
  for (const sel of ["#flash-btn.attn .chip-state", "#flash-btn.attn .lamp", "#flash-btn.attn"]) assert.ok(CSS.includes(sel), sel + " 还在（要压过的就是它）");
  assert.ok(!/(^|\n)body\.(reconnecting|offline) \.(chip|panel)/.test(CSS), "断线两段的规则都带 #strip / #dock");
  assert.match(rule("@media (prefers-reduced-motion: reduce) {\n  .chip .chip-state, .chip .chip-n, .panel-state") || "", /transition: none;/);
});

test("断线两段，展开着的闪购那一格：「闪购助手」的状态字先变淡、满 20 秒写「—」，几行状态的灯是虚线圈（不留着断开前的绿灯）；结果那一句的灯不动", () => {
  assert.match(rule("body.reconnecting #flash-helper-value, body.offline #flash-helper-value"), /color: var\(--text-3\);/);
  const lamp = rule("body.offline #flash-approve .lamp, body.offline #flash-helper-lamp, body.offline #flash-detail .lamp");
  for (const want of [/background: none;/, /box-shadow: none;/, /border: 1\.5px dashed var\(--text-3\);/]) assert.match(lamp, want);
  assert.match(rule("body.offline #flash-helper-value"), /font-size: 0;/);
  assert.match(rule("body.offline #flash-helper-value::after"), /content: "\\2014";/);
  assert.match(rule("@media (prefers-reduced-motion: reduce) {\n  #flash-helper-value"), /transition: none;/);
  assert.ok(!/body\.(reconnecting|offline)[^{]*#flash-(note|panel)/.test(CSS), "#flash-note 说的就是断开这件事，灯照它自己的");
});


// ---- 复查后第 1 轮 ----
for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";
  const T2 = (zh, en) => (lang === "en" ? en : zh);

  test(name("断着时在换主播框里敲了人：连回来以后不再动任何东西，「确认」就能点"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.el("switch-btn").click();
    assert.equal(page.el("switch-confirm").disabled, true, "还没选人");
    page.closeSocket();
    const input = page.el("switch-input");
    input.value = "@otra.tienda";
    input.fire("input");
    assert.equal(page.el("switch-confirm").disabled, true, "断着：选了人也点不了");
    page.reopen();
    hello(page);
    assert.equal(page.el("switch-confirm").disabled, false, "连回来就按真实状态画：选了人，能点");
  });

  test(name("hello 里前面哪一步抛了，setStatus 照样跑到：停止、换主播放开，断线的类去掉"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.closeSocket();
    assert.equal(page.el("stop-btn").disabled, true);
    page.reopen();
    // 假装 hello 里 setStatus 之前的某一步抛了（清报警计数那一步）
    Object.defineProperty(page.el("alert-count"), "textContent", { configurable: true, get: () => "", set() { throw new Error("boom"); } });
    assert.throws(() => hello(page), /boom/, "这一步抛出来了");
    assert.equal(page.el("stop-btn").disabled, false, "停止放开了");
    assert.equal(page.el("switch-btn").disabled, false);
    assert.ok(!page.body.classList.contains("reconnecting") && !page.body.classList.contains("offline"));
  });

  test(name("这一场第一次到直播中：开播时间那条 config 先到时，第一次连接中不被画成重连（不闪黄）"), () => {
    const page = loadDesktop({ lang });
    hello(page, { status: { state: "connecting", detail: T2("正在解析直播地址…", "Resolving the stream…") } });
    page.push({ type: "config", session_started_at: T - 1 });
    assert.equal(mark(page), "mark idle", "总灯还是空心");
    assert.ok(hidden(page, "live-frame-corner"), "右角不写「连接中」");
    assert.ok(has(page, "status-banner", "cond-info"), "状态行那一条还是普通的");
    status(page, "live");
    assert.equal(mark(page), "mark on");
    assert.match(page.el("status-text").textContent, / · 00:00:01 /);
  });

  test(name("hello 里「播上过没有」完全听后端：没有开播时间的连接中，停止一下就停（页面以前见过直播中也一样）"), () => {
    const page = loadDesktop({ lang });
    hello(page);                                     // 见过直播中
    page.closeSocket();
    page.reopen();
    hello(page, { status: { state: "connecting", detail: "" } });   // 断着时那一场停了，又开了新的一场
    page.el("stop-btn").click();
    assert.equal(stops(page), 1, "新的一场还没播上：一下");
  });

  test(name("报警编号撞号（后端重启后从 1 重新数）：编号相同、ts 不同的照样各登记一条；译文补给最新那条"), () => {
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: true });
    page.push(alertMsg("1", "exact", { ts: T }));
    page.push(alertMsg("1", "exact", { ts: T + 600, term: "milagro" }));
    const lines = page.el("alert-lines").children;
    assert.equal(lines.length, 2, "第二条没被当成见过的");
    page.push({ type: "alert_update", alert_id: "1", context_zh: "新译文" });
    assert.ok(lines[1].textContent.includes("新译文"), "补给最新那条");
    assert.ok(!lines[0].textContent.includes("新译文"));
  });

  test(name("断线、被踢掉重连：回放里 ts 晚于断开那一刻的精确命中照样登记；早于的不登记；刷新后的第一条 hello 一律不登记"), () => {
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: true });
    page.advance(10000);                             // 现在 T + 10
    page.closeSocket();                              // 断开那一刻：T + 10
    page.advance(5000);
    page.reopen();
    hello(page, { alerts_enabled: true });
    page.push(alertMsg("a1", "exact", { replay: true, ts: T + 5 }));     // 断开以前的：本页见过
    page.push(alertMsg("a2", "exact", { replay: true, ts: T + 12 }));    // 断着时来的
    assert.equal(page.el("alert-lines").children.length, 1, "只登记断着时来的那条");
    assert.ok(page.el("alert-lines").children[0].textContent.includes("cura"));
    const fresh = loadDesktop({ lang, startMs: (T + 20) * 1000 });
    hello(fresh, { alerts_enabled: true });
    fresh.push(alertMsg("a3", "exact", { replay: true, ts: T + 19 }));
    assert.equal(fresh.el("alert-lines").children.length, 0, "刷新后的第一条 hello：回放的不弹红");
  });

  test(name("换主播以后上一场的红线留着、标「上一场 · 」；新主播的照常；标为已读、清空、回首页照旧撤；860 以下的汇总同样"), () => {
    const page = loadDesktop({ lang, narrow: true });
    hello(page, { alerts_enabled: true });
    page.push(alertMsg("a1", "exact"));
    page.push(alertMsg("a2", "variant"));
    page.push({ type: "session_break", ts: T + 5, streamer: "otra" });
    const title = (n) => page.el("alert-lines").children[n].querySelectorAll(".cond-title")[0].textContent;
    assert.equal(page.el("alert-lines").children.length, 1, "换主播：不撤");
    assert.equal(title(0), T2("上一场 · 违禁词「cura」", "Previous Session · Banned term “cura”"));
    assert.ok(!hidden(page, "alert-new-prev"), "汇总那一条也标「上一场」");
    assert.match(page.el("alert-new-prev-btn").textContent, lang === "en" ? /^Previous Session · 1 new · “gratis” · / : /^上一场 · 1 条新报警 · 「gratis」 · /);
    assert.ok(hidden(page, "alert-new"), "新主播还没有变体：当前那条不出");
    page.push(alertMsg("a3", "exact", { term: "milagro", ts: T + 6 }));
    assert.equal(title(1), T2("违禁词「milagro」", "Banned term “milagro”"), "新主播的照常");
    page.push(alertMsg("a4", "variant", { ts: T + 7 }));
    assert.ok(!hidden(page, "alert-new") && !hidden(page, "alert-new-prev"), "两条汇总各是各的");
    page.el("alert-lines").children[0].querySelectorAll(".alert-line-seen")[0].click();
    assert.equal(page.el("alert-lines").children.length, 1, "标为已读照旧撤");
    page.el("alert-new-prev-btn").click();
    assert.ok(hidden(page, "alert-new") && hidden(page, "alert-new-prev"), "点汇总（展开报警那一格）两条都算看过");
    page.push({ type: "session_break", ts: T + 9, streamer: "tercera" });
    status(page, "idle");
    assert.equal(page.el("alert-lines").children.length, 0, "回首页全撤");
  });

  test(name("手机同看面板里选地址的按钮：断着时置灰，连回来能点"), () => {
    const page = loadDesktop({ lang });
    const viewer = { on: true, ambiguous: true, ip: "192.168.1.5", ips: ["192.168.1.5", "10.0.0.7"], url: "http://192.168.1.5:8766/#k=x",
                     viewers: 0, max_viewers: 12, note: "" };
    hello(page, { viewer });
    page.el("share-btn").click();
    const btns = () => page.el("share-ip-list").querySelectorAll(".share-ip-btn");
    assert.equal(btns().length, 2);
    assert.ok(btns().every((b) => !b.disabled));
    page.closeSocket();
    assert.ok(btns().every((b) => b.disabled), "断着：选地址的按钮置灰");
    page.reopen();
    hello(page, { viewer });
    assert.ok(btns().length === 2 && btns().every((b) => !b.disabled), "连回来能点");
  });
}

test("样式表：精确命中那几行也不许被压扁（外面那层 display: contents，里面每一条写 flex-shrink: 0）", () => {
  assert.match(rule(".cond-list > *, .incident-bar > *, .alert-lines > *"), /flex-shrink: 0;/);
  assert.match(rule(".alert-lines"), /display: contents;/);
});

test("「停止闪购」单独一排：开始、继续、打开都不在这一排里（在上面「闪购助手」那一行行尾），后面只有首页的图标；不用外边距撑", () => {
  const row = /<div id="flash-ctl" class="flash-ctl" tabindex="-1">([\s\S]*?)<\/div>/.exec(web("index.html"))[1];
  assert.deepEqual([...row.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]), ["flash-stop", "flash-open-home"]);
  assert.match(row, /<button id="flash-stop"[^>]*>停止闪购<\/button>/);
  const helper = /<div id="flash-helper-head" class="ln-head">([\s\S]*?)<\/div>/.exec(web("index.html"))[1];
  for (const id of ["flash-start", "flash-resume", "flash-open"]) assert.ok(helper.includes('<button id="' + id + '"'), id);
  assert.ok(!/#flash-stop[^{]*\{[^}]*margin-right/.test(CSS), "不再用 margin-right 撑");
});
