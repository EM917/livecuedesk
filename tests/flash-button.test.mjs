// 状态条上的「闪购」小格、停靠栏里的闪购那一格（直播中）/ 整列面板（首页）的接线，和字号滑块在字幕区标题行里的位置
// （web/index.html #flash-btn / #flash-cell / #flash-panel / #font-ctl，web/app.js）。
// 直播画面换新布局后：直播中闪购是停靠栏里的一格（展开、收起由标题行的箭头 #flash-toggle 管，记在 localStorage），点小格 = 展开
// 并滚到看得见，已经展开时不收起（只当又打开看了一次）；首页点小格才是整列面板（#dock.home-sheet），这个才算浮层（Esc、点外面、×、
// 和同看 / 换主播互斥）。下面凡说「关上」，直播中指点箭头，首页指 ×、Esc、再点小格。
//
// 页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs），中文、英文两种界面各跑一遍：
//   1. 什么时候露出：hello 的 config 里有 flash_sale（后端只在 macOS 装了闪购助手时才放）就露出，首页和直播中都在；
//      没有这个键整颗不出现，重连到一个没有它的服务端时藏起来、浮层关掉；
//   2. 变色：后端的 attention 非空、或有没看过的问题记录（error、❌ 开头的 warn）就加 .attn，title / aria-label 跟着写；
//      打开浮层才算看过，记进 localStorage（读写都抛也照常跑，只在这一页记着）；
//   3. 首页的整列面板和同看、换主播互斥；Esc、点外面关；点「打开闪购助手」发 open_flash_helper，断线时不装作发出去了；
//      notice where=flash 写进浮层；倒计时每秒走；「显示其余 N 个」点开全列、关上收回（浮层顶部那一排开始、停止、继续的
//      接线在 tests/flash-control-button.test.mjs）；
//   4. 字号滑块（#font-ctl）一直在字幕区标题行里（.stage-head，「字幕译成」之后、「清空字幕」之前）；「Aa」（#font-btn）
//      样式里一直 display: none，用户点不到（按钮元素和 app.js 里它的开合登记还留着，留不留由网页作者定，这里不钉它的开合）。
//      body 的 has-flash-btn 样式表已不用，下面只钉 JS 行为（app.js 照旧切它）。
// 「这一格看得见」不只看 #flash-panel 的 .hidden：外面那一格 #flash-cell 要没藏且带 .open（style.css
// `.panel:not(.open) > .panel-body { display: none; }`），首页还要 #dock 是闪购的整列面板（`body.home #dock { display: none; }`），
// 见下面的 open()。
// Esc 和点外面关靠 page.dispatch 触发 document 上的监听；真浏览器里的版面由 G10 的 live-flash* / home-flash* 场景量。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop, hello, web } from "./desktop-page.mjs";
import { SAMPLE, product, st, rowOf, helperOf, msgOf, alertsRowOf } from "./flash-fixtures.mjs";

const calm = (extra = {}) => st(Object.assign({ attention: [], alerts: [],
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));
const hidden = (page, id) => page.el(id).classList.contains("hidden");
const btn = (page) => page.el("flash-btn");
const attn = (page) => btn(page).classList.contains("attn");
// 闪购那一格此刻看得见：#flash-panel 没藏，外面那一格 #flash-cell 没藏且带 .open（不带 .open 时 .panel-body 被样式藏掉），
// 首页还要闪购卡片（#flash-tile）是选中的：aria-expanded=true、带 .sel，展开区 #flash-area 没藏（第三步起首页没有整列面板，
// #flash-panel 挪进了展开区）。
// 三样必须一致：#flash-panel 露着而外面那一格没展开、或首页卡片没选中、展开区还藏着，都直接判错（不当成「关着」放过去）
function open(page) {
  const panel = !hidden(page, "flash-panel");
  const cell = !hidden(page, "flash-cell") && page.el("flash-cell").classList.contains("open");
  assert.equal(cell, panel, "#flash-panel 的显隐和 #flash-cell 的 .open 对不上（cell=" + cell + "，panel=" + panel + "）");
  if (!panel) return false;
  if (page.body.classList.contains("home")) {
    const tile = page.el("flash-tile");
    assert.ok(tile.getAttribute("aria-expanded") === "true" && tile.classList.contains("sel") && !hidden(page, "flash-area"),
              "首页：#flash-panel 露着，但闪购卡片没选中、展开区还藏着");
  }
  return true;
}
const closeCell = (page) => page.el("flash-toggle").click();          // 直播中收起这一格（标题行的箭头）
const idleHello = (page, flash = calm()) => hello(page, { flash_sale: flash, status: { state: "idle", detail: "" } });
const sentOpen = (page) => page.sent.filter((m) => m.type === "open_flash_helper");
const sentFind = (page) => page.sent.filter((m) => m.type === "flash_find");

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";
  const T = (zh, en) => (lang === "en" ? en : zh);

  test(name("hello 里没有 flash_sale：整颗不出现，状态怎么变都不露；body 没有 has-flash-btn（has-flash-btn 样式表已不用，只钉 JS 行为）"), () => {
    const page = loadDesktop({ lang });
    assert.ok(hidden(page, "flash-btn"), "页面刚加载、还没 hello：藏着");
    hello(page);
    assert.ok(hidden(page, "flash-btn"));
    page.push({ type: "status", state: "idle", detail: "" });
    page.push({ type: "config", target_lang: "en" });
    assert.ok(hidden(page, "flash-btn"));
    assert.ok(!page.body.classList.contains("has-flash-btn"));
  });

  test(name("有 flash_sale：首页和直播中都露出；body 加 has-flash-btn（样式表已不用，只钉 JS 行为）；正常时不变色"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: calm(), status: { state: "idle", detail: "" } });
    assert.ok(!hidden(page, "flash-btn"), "首页也在");
    assert.ok(page.body.classList.contains("has-flash-btn"));
    assert.ok(!attn(page));
    assert.equal(btn(page).title, T("闪购 · 运行中", "Flash Sale · Running"));
    assert.equal(btn(page).getAttribute("aria-label"), btn(page).title);
    page.push({ type: "status", state: "live", detail: "" });
    assert.ok(!hidden(page, "flash-btn"), "直播中也在");
    page.push({ type: "flash_sale", conn: "unreachable", stale: false, products: [], alerts: [], attention: [] });
    assert.ok(!hidden(page, "flash-btn") && !attn(page), "连不上：照样露出、不变色");
    assert.equal(btn(page).title, T("闪购 · 未运行", "Flash Sale · Not running"));
  });

  test(name("变色：后端 attention 非空，或有没看过的问题记录；打开浮层才算看过，记进 localStorage"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: calm() });
    assert.ok(!attn(page));
    page.push(Object.assign({ type: "flash_sale" }, calm({ attention: ["paused"], paused_reason: "awaiting_approval" })));
    assert.ok(attn(page));
    assert.equal(btn(page).title, T("闪购 · 需处理", "Flash Sale · Needs attention"));
    page.push(Object.assign({ type: "flash_sale" }, calm({ alerts: SAMPLE.alerts })));   // 只有一条没看过的 ❌
    assert.ok(attn(page), "未读的问题记录也变色");
    assert.equal(page.store.get("flashSeen"), undefined);
    btn(page).click();
    assert.ok(open(page));
    assert.ok(!attn(page), "打开就算看过");
    assert.deepEqual(JSON.parse(page.store.get("flashSeen")), { at: SAMPLE.alerts[0].at_ms, texts: [SAMPLE.alerts[0].text] });
    const later = SAMPLE.alerts.concat([{ at_ms: SAMPLE.alerts[5].at_ms + 1000, level: "error", text: "x" }]);
    page.push(Object.assign({ type: "flash_sale" }, calm({ alerts: later })));
    assert.ok(attn(page), "开着时新来的照样算没看过");
    closeCell(page);                                              // 关上（直播中点箭头；再点小格不收起）
    assert.ok(attn(page), "关上不算看过");
    btn(page).click();                                            // 再打开
    assert.ok(!attn(page));
  });

  test(name("打开浮层：让按钮变色的那条问题记录比最后 5 条早，照样列着、加粗；关上再开才收起"), () => {
    // SAMPLE.alerts 共 6 条，❌ 是最早的那条（alerts[0]）：只看最后 5 条的话它不在列表里
    assert.ok(SAMPLE.alerts.length === 6 && SAMPLE.alerts[0].text.startsWith("❌"));
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: calm({ alerts: SAMPLE.alerts }) });
    const rows = () => page.el("flash-alerts").children;
    const xRow = () => rows().find((li) => li.textContent.includes("❌"));
    assert.ok(attn(page));
    btn(page).click();
    assert.ok(open(page) && !attn(page), "打开即算看过：按钮恢复原色");
    assert.ok(xRow(), "让按钮变色的那一条还在浮层里");
    assert.ok(xRow().classList.contains("new"), "照样加粗");
    assert.equal(rows().length, 6);
    assert.ok(hidden(page, "flash-detail"), "不在上面的几行里另写一行");
    assert.equal(page.el("flash-state").textContent, T("需处理", "Needs attention"));
    // 开着时状态又推来一份（同样的记录）：照样列着
    page.push(Object.assign({ type: "flash_sale" }, calm({ alerts: SAMPLE.alerts })));
    assert.ok(xRow() && xRow().classList.contains("new"));
    closeCell(page);                                              // 关上
    btn(page).click();                                            // 再打开：已经看过了
    assert.equal(xRow(), undefined, "看过的、比最后 5 条早的不再列");
    assert.equal(rows().filter((li) => li.classList.contains("new")).length, 0);
    // 12-16 起平静时标题行写「运行中 · 进行中 N」（T3），N 和小格上的数是同一个
    assert.equal(page.el("flash-state").textContent, T("运行中 · 进行中 3", "Running · 3 ongoing"));
    assert.equal(page.el("flash-chip-n").textContent, "3");
  });

  test(name("最近记录并成一行：有没看过的问题时默认展开、写几个新问题；没有就收着；他收起以后开着时不再自己展开，关上再开重新算"), () => {
    const page = loadDesktop({ lang });
    const push = (alerts) => page.push(Object.assign({ type: "flash_sale" }, calm({ alerts })));
    const bad = (i) => ({ at_ms: SAMPLE.alerts[5].at_ms + 1000 * i, level: "error", text: "x" + i });
    hello(page, { flash_sale: calm({ alerts: SAMPLE.alerts }) });
    btn(page).click();
    assert.deepEqual(alertsRowOf(page), { value: T("1 个新问题", "1 new problem"), open: true, tone: "warn" });
    closeCell(page);
    btn(page).click();
    assert.deepEqual(alertsRowOf(page), { value: "", open: false, tone: null }, "都看过了：收着、没有圆点");
    page.el("flash-alerts-more").click();
    push(SAMPLE.alerts);
    assert.equal(alertsRowOf(page).open, true, "他展开的，重画后照旧开着");
    page.el("flash-alerts-more").click();
    push(SAMPLE.alerts.concat([bad(1), bad(2)]));
    assert.deepEqual(alertsRowOf(page), { value: T("2 个新问题", "2 new problems"), open: false, tone: "warn" }, "他收起过：开着时新来的只写几个");
    btn(page).click();                                            // 又打开看一次，这一下会记成看过
    assert.equal(alertsRowOf(page).open, true, "要记成看过的，就得看得到");
    closeCell(page);
    btn(page).click();
    assert.equal(alertsRowOf(page).open, false);
    push([]);
    assert.equal(alertsRowOf(page), null, "没有记录：整行不出");
  });

  test(name("看过的记录跨页面记着；localStorage 读写都抛时照常跑，只在这一页记着"), () => {
    const seen = JSON.stringify({ at: SAMPLE.alerts[0].at_ms, texts: [SAMPLE.alerts[0].text] });
    const again = loadDesktop({ lang, stored: { flashSeen: seen } });
    hello(again, { flash_sale: calm({ alerts: SAMPLE.alerts }) });
    assert.ok(!attn(again), "上一页看过的不再算新");
    const page = loadDesktop({ lang, brokenStorage: true });
    hello(page, { flash_sale: calm({ alerts: SAMPLE.alerts }) });
    assert.ok(attn(page));
    btn(page).click();
    assert.ok(open(page) && !attn(page), "存不了也照样记成看过");
  });

  test(name("重连后的 hello 没有这个键：按钮藏起来、浮层关掉、has-flash-btn 去掉（has-flash-btn 样式表已不用，只钉 JS 行为）"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: calm() });
    btn(page).click();
    assert.ok(open(page));
    hello(page);
    assert.ok(hidden(page, "flash-btn") && !open(page));
    assert.equal(btn(page).getAttribute("aria-expanded"), "false");
    assert.ok(!page.body.classList.contains("has-flash-btn"));
  });

  test(name("浮层：直播中点小格展开、点箭头收起、再点小格不收起，aria-expanded 跟着，记进 localStorage；收到状态就画（不等打开）；回首页这一格看不见按关上算"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: st() });
    assert.ok(!open(page));
    assert.deepEqual(page.el("flash-detail").children.map((el) => [rowOf(el).name, rowOf(el).value]),
                     [[T("已停止的商品", "Stopped products"), T("1 个 · 超过 1 分钟", "1 · Over 1 min")]], "没打开也已经画好");
    assert.equal(helperOf(page).value, T("运行中", "Running"));
    assert.equal(page.el("flash-products").children.length, 9);
    btn(page).click();
    assert.ok(open(page));
    assert.equal(btn(page).getAttribute("aria-expanded"), "true");
    assert.equal(page.el("flash-toggle").getAttribute("aria-expanded"), "true");
    assert.equal(page.store.get("flashPanelOpen"), "1");
    btn(page).click();
    assert.ok(open(page), "直播中已经展开时再点小格不收起（只当又打开看了一次）");
    closeCell(page);
    assert.ok(!open(page));
    assert.equal(btn(page).getAttribute("aria-expanded"), "false");
    assert.equal(page.store.get("flashPanelOpen"), "0");
    btn(page).click();
    page.push({ type: "status", state: "idle", detail: "" });
    assert.ok(!open(page), "回首页：直播中那一格看不见了，按关上算（以前浮层回首页不关）");
    assert.equal(btn(page).getAttribute("aria-expanded"), "false");
    assert.ok(!hidden(page, "flash-btn"), "闪购小格首页也在");
    page.push({ type: "status", state: "live", detail: "" });
    assert.ok(open(page), "开播时上次记的是展开，按打开算");
  });

  test(name("首页：点闪购卡片 = 展开区里的 #flash-panel；再点卡片、换成别的卡片都收起，不写 flashPanelOpen（原来：点小格 = 整列面板 #dock.home-sheet，再点小格、× 关上）"), () => {
    const page = loadDesktop({ lang });
    idleHello(page);
    const tile = page.el("flash-tile");
    assert.ok(!open(page));
    assert.equal(tile.getAttribute("aria-expanded"), "false");
    tile.click();
    assert.ok(open(page));
    assert.equal(page.el("flash-panel").parentNode, page.el("flash-area"), "首页 #flash-panel 在展开区里");
    assert.ok(!page.el("dock").classList.contains("home-sheet"), "首页不再有闪购整列面板");
    assert.equal(tile.getAttribute("aria-expanded"), "true");
    tile.click();
    assert.ok(!open(page) && tile.getAttribute("aria-expanded") === "false", "首页再点卡片收起（以前再点小格关上）");
    tile.click();
    page.el("engine-head").click();                                // 换成字幕卡片：闪购收起（以前的 × 关上换成这一条）
    assert.ok(!open(page));
    assert.equal(page.el("engine-head").getAttribute("aria-expanded"), "true");
    assert.equal(page.el("flash-close"), undefined, "#flash-close 已删（卡片自己收起）");
    assert.equal(page.store.get("flashPanelOpen"), undefined, "首页的展开不记进「这一格展开着」");
    // 首页那颗被样式藏着的 #flash-btn：万一被点到 = 选中闪购卡片，已经选中不收起（同直播中点小格不收起）
    btn(page).click();
    assert.ok(open(page));
    btn(page).click();
    assert.ok(open(page), "点藏着的小格第二下不收起");
  });

  test(name("首页的闪购卡片和手机同看卡片一次开一张；Esc、点外面、打开换主播都不收卡片（它们不是浮层）；直播中那一格也不被这些碰"), () => {
    const page = loadDesktop({ lang });
    idleHello(page);
    page.el("flash-tile").click();
    page.el("share-tile").click();
    assert.ok(!open(page), "选手机同看：闪购收起");
    assert.equal(page.el("share-tile").getAttribute("aria-expanded"), "true");
    assert.ok(!hidden(page, "share-area"));
    page.el("flash-tile").click();
    assert.ok(open(page) && hidden(page, "share-area") && page.el("share-tile").getAttribute("aria-expanded") === "false",
              "反过来也一样");
    // 原来钉「和换主播互斥、Esc 关掉并把焦点还给小格、点外面关」：这几样是浮层才有的。卡片不在浮层登记表里，改钉它们不碰卡片
    page.el("switch-btn").click();
    assert.ok(!hidden(page, "switch-panel"));
    assert.ok(open(page), "打开换主播面板不收闪购卡片");
    page.dispatch("keydown", { key: "Escape" });
    assert.ok(hidden(page, "switch-panel"), "Esc 照样关换主播面板");
    assert.ok(open(page), "Esc 不收卡片");
    page.dispatch("pointerdown", { target: page.el("history") });
    assert.ok(open(page), "点外面不收卡片");
    // 直播中：这一格展开着，Esc、点外面、打开同看都不碰它
    const live = loadDesktop({ lang });
    hello(live, { flash_sale: calm() });
    btn(live).click();
    live.dispatch("keydown", { key: "Escape" });
    live.dispatch("pointerdown", { target: live.el("history") });
    live.el("share-btn").click();
    assert.ok(open(live) && !hidden(live, "share-panel"), "直播中展开的这一格不是浮层：不被 Esc、点外面、同看关掉");
  });

  test(name("「打开闪购助手」：发 open_flash_helper；断线时不装作发出去了，浮层里说一句；和本地服务断开期间禁用"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: { conn: "unreachable", stale: false, products: [], alerts: [], attention: [] } });
    btn(page).click();
    page.el("flash-open").click();
    assert.deepEqual(sentOpen(page), [{ type: "open_flash_helper" }]);
    assert.ok(hidden(page, "flash-note"));
    page.disconnect();
    page.el("flash-open").click();
    assert.equal(sentOpen(page).length, 1);
    assert.ok(!hidden(page, "flash-note"));
    assert.deepEqual(msgOf(page, "flash-note"), { text: T("程序未连接，指令未发送", "App not connected. Command not sent."), tone: "fail",
      detail: [T("正在重新连接，连接后重试。", "Reconnecting. Try again once connected.")], srOnly: false, open: false });
    page.connect();
    page.push({ type: "status", state: "offline", detail: "" });
    assert.equal(page.el("flash-open").disabled, true);
    page.push({ type: "status", state: "idle", detail: "" });
    assert.equal(page.el("flash-open").disabled, false);
    page.el("flash-open").click();
    assert.equal(sentOpen(page).length, 2);
    assert.ok(hidden(page, "flash-note"), "发出去了就把上一句收掉");
  });

  test(name("打开浮层时发 flash_find（后端再找一次闪购助手装在哪，装完不用重启）；关上不发；断线时照常打开、不写断线那句"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: calm() });
    assert.deepEqual(sentFind(page), [], "没打开：不发");
    btn(page).click();
    assert.ok(open(page));
    assert.deepEqual(sentFind(page), [{ type: "flash_find" }]);
    btn(page).click();
    assert.equal(sentFind(page).length, 2, "已经展开时再点小格：当又打开看了一次，再找一次");
    closeCell(page);
    assert.ok(!open(page));
    assert.equal(sentFind(page).length, 2, "关上不发");
    page.disconnect();
    btn(page).click();
    assert.ok(open(page), "发不出去也照常打开（状态还是上一份）");
    assert.equal(sentFind(page).length, 2);
    assert.ok(hidden(page, "flash-note"), "打开浮层不是用户要的操作：不写断线那句");
  });

  test(name("app_found=false（没找到闪购助手装在哪）：「打开闪购助手」藏起来，那一行写「未找到」、详情里两步；再找到了（新的一份状态）就露出来"), () => {
    const page = loadDesktop({ lang });
    const gone = { conn: "unreachable", stale: false, products: [], alerts: [], attention: [], app_found: false };
    hello(page, { flash_sale: gone });
    assert.ok(!hidden(page, "flash-btn"), "没找到 .app 也有按钮（后端只在 9334 像闪购时才给这份状态）");
    btn(page).click();
    assert.ok(hidden(page, "flash-open"));
    assert.ok(hidden(page, "flash-ctl-note"));
    assert.deepEqual([helperOf(page).value, helperOf(page).tone, ...helperOf(page).detail], [T("未找到", "Not found"), "",
      T("1. 将闪购助手拖入「应用程序」。", "1. Drag Flash Sale Helper to Applications."),
      T("2. 收起这一栏，再重新展开。", "2. Close this section, then open it again.")]);
    page.push(Object.assign({ type: "flash_sale" }, gone, { app_found: true }));
    assert.ok(!hidden(page, "flash-open"));
    assert.deepEqual([helperOf(page).value, helperOf(page).detail], [T("未运行", "Not running"), []]);
    page.push(Object.assign({ type: "flash_sale" }, calm({ app_found: false, app_version: "0.9.0" })));
    assert.ok(hidden(page, "flash-open") && hidden(page, "flash-open-icon"), "在运行时也不出「打开」（文字按钮和标题行图标都不出）");
    assert.ok(!hidden(page, "flash-stop"), "停止照常（0.8.0 起的版本）");
  });

  test(name("顶上那四条闪购提示：句尾一颗「查看」，点了打开闪购那一格、不给闪购助手发指令；别的提示没有"), () => {
    for (const live of [true, false]) {
      const page = loadDesktop({ lang });
      const row = (id, i, text) => ({ id, level: "warn", text, since: i, ts: i });
      const ids = ["flash:self_stopped", "flash:gone", "flash:failing", "flash:dialog"];
      hello(page, { flash_sale: calm(), incidents: Object.fromEntries([...ids, "session:audit-write"].map((id, i) => [id, row(id, i + 1, "x" + i)])) });
      page.push({ type: "status", state: live ? "live" : "idle", detail: "" });
      const rows = page.el("incident-bar").children;
      const views = rows.map((r) => r.querySelector(".incident-view"));
      assert.deepEqual(views.map((b) => b && b.textContent), [...ids.map(() => T("查看", "View")), null]);
      assert.ok(rows.slice(0, 4).every((r) => r.querySelector(".incident-close") && !r.querySelector(".dtl-btn")), "有 ×、没有详情");
      assert.ok(!open(page));
      views[0].click();
      assert.ok(open(page), live ? "直播中" : "首页");
      assert.deepEqual(page.sent.filter((m) => /flash_control|open_flash|dismiss/.test(m.type)), []);
    }
  });

  test(name("「查看」做的就是本来打开闪购那一格的动作：四颗都一样，发的和点小格、点卡片发的一字不差，没有新指令"), () => {
    const ids = ["flash:self_stopped", "flash:gone", "flash:failing", "flash:dialog"];
    const incidents = Object.fromEntries(ids.map((id, i) => [id, { id, level: "warn", text: "x" + i, since: i + 1, ts: i + 1 }]));
    for (const live of [true, false]) {
      const press = (pick) => {
        const page = loadDesktop({ lang });
        hello(page, { flash_sale: calm(), incidents, status: { state: live ? "live" : "idle", detail: "" } });
        const before = page.sent.length;
        assert.ok(!open(page));
        pick(page).click();
        assert.ok(open(page), live ? "直播中" : "首页");
        return page.sent.slice(before);
      };
      const usual = press((page) => page.el(live ? "flash-btn" : "flash-tile"));
      assert.deepEqual(usual, [{ type: "flash_find" }], "本来就只是打开、再找一次闪购助手装在哪");
      ids.forEach((id, i) => {
        assert.deepEqual(press((page) => page.el("incident-bar").children[i].querySelector(".incident-view")), usual, id);
      });
    }
  });

  test(name("「打开」收成的图标（标题行一颗、首页一颗）：发的和文字按钮发的一字不差，只有 open_flash_helper 一条"), () => {
    const press = (state, live, id) => {
      const page = loadDesktop({ lang });
      hello(page, { flash_sale: state, status: { state: live ? "live" : "idle", detail: "" } });
      page.el(live ? "flash-btn" : "flash-tile").click();
      assert.ok(open(page) && !hidden(page, id), id + " 露着");
      const before = page.sent.length;
      page.el(id).click();
      return page.sent.slice(before);
    };
    const gone = { conn: "unreachable", stale: false, products: [], alerts: [], attention: [] };
    const usual = press(gone, true, "flash-open");
    assert.deepEqual(usual, [{ type: "open_flash_helper" }]);
    assert.deepEqual(press(calm({ app_version: "0.9.0" }), true, "flash-open-icon"), usual);
    assert.deepEqual(press(calm({ app_version: "0.9.0" }), false, "flash-open-home"), usual);
  });

  test(name("notice where=flash 写进浮层；关上浮层时收掉"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: calm() });
    btn(page).click();
    page.push({ type: "notice", where: "flash", tone: "fail", text: "Couldn’t open it\nStep one.\nStep two." });
    const want = { text: "Couldn’t open it", tone: "fail", detail: ["Step one.", "Step two."], srOnly: false, open: false };
    assert.deepEqual(msgOf(page, "flash-note"), want, "第一行是主行，换行以后收在详情里");
    page.push({ type: "notice", text: "elsewhere" });             // 不带 where 的不写进来
    assert.deepEqual(msgOf(page, "flash-note"), want);
    page.push({ type: "notice", where: "flash", tone: "", text: "Opening" });
    assert.deepEqual(msgOf(page, "flash-note"), { text: "Opening", tone: "", detail: [], srOnly: false, open: false }, "灰点、没有箭头");
    closeCell(page);
    assert.ok(hidden(page, "flash-note"));
  });

  test(name("倒计时：浮层开着时每秒走；关着时不动"), () => {
    const page = loadDesktop({ lang });
    const ends = page.now() + 65000;
    hello(page, { flash_sale: calm({ products: [product("live", { ends_ms: ends })] }) });
    const span = () => page.el("flash-products").children[0].querySelector(".flash-countdown");
    assert.equal(span().textContent, T("剩余 1:05", "1:05 left"));
    page.advance(1000);
    page.tick(1000);
    assert.equal(span().textContent, T("剩余 1:05", "1:05 left"), "关着：不改");
    btn(page).click();                                            // 打开时按当下重画
    assert.equal(span().textContent, T("剩余 1:04", "1:04 left"));
    page.advance(2000);
    page.tick(1000);
    assert.equal(span().textContent, T("剩余 1:02", "1:02 left"));
  });

  test(name("45 个商品：先列 40 行，点「显示其余 5 个」全列；关上浮层收回"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: calm({ products: Array.from({ length: 45 }, (_, i) => product("live", { id: "p" + i })) }) });
    btn(page).click();
    const rows = () => page.el("flash-products").children.length;
    assert.equal(rows(), 40);
    assert.equal(page.el("flash-more").textContent, T("显示其余 5 个", "Show 5 More"));
    page.el("flash-more").click();
    assert.equal(rows(), 45);
    assert.ok(hidden(page, "flash-more"));
    closeCell(page);
    assert.equal(rows(), 40);
  });

  test(name("「显示其余 N 个」点开后自己藏起来：焦点在它身上的话挪到商品列表（不滚动），不掉回页面开头"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: calm({ products: Array.from({ length: 45 }, (_, i) => product("live", { id: "p" + i })) }) });
    btn(page).click();
    const list = page.el("flash-products");
    assert.equal(list.getAttribute("tabindex"), "-1", "列表本身能接焦点，重画时它不换");
    const how = [];
    const realFocus = list.focus;
    list.focus = function (opts) { how.push(opts); return realFocus.call(this, opts); };
    page.el("flash-more").focus();                                // 键盘 Tab 到按钮上、按 Enter
    page.el("flash-more").click();
    assert.ok(hidden(page, "flash-more"));
    assert.equal(page.active(), list);
    assert.equal(JSON.stringify(how), JSON.stringify([{ preventScroll: true }]));     // 对象是页面那边建的，跨 realm 不能 deepEqual
    page.push(Object.assign({ type: "flash_sale" }, calm({ products: Array.from({ length: 46 }, (_, i) => product("live", { id: "p" + i })) })));
    assert.equal(page.active(), list, "状态又推来、整张表重画：焦点还在列表上");
    // 鼠标点（焦点不在按钮上，Safari 点按钮就不给它焦点）：不去动焦点
    btn(page).click();
    btn(page).click();
    page.el("history").focus();
    page.el("flash-more").click();
    assert.equal(page.active(), page.el("history"));
    assert.equal(how.length, 1);
  });
}

// ---- 页面文件本身 -------------------------------------------------------------------------

test("小格在状态条的小格那一排里：报警之后、手机同看之前，浮窗在最后；全称在视觉隐藏的 .chip-full 里，图标是 #i-flash（不是 emoji）；闪购那一格在停靠栏里", () => {
  const html = web("index.html");
  const tag = /<button id="flash-btn"[\s\S]*?<\/button>/.exec(html)[0];
  assert.ok(html.indexOf('id="alert-btn"') < html.indexOf('id="flash-btn"'));
  assert.ok(html.indexOf('id="flash-btn"') < html.indexOf('id="share-btn"'));
  assert.ok(html.indexOf('id="share-btn"') < html.indexOf('id="float-btn"'));
  assert.ok(html.indexOf('id="float-btn"') < html.indexOf('id="switch-btn"'));
  assert.ok(html.indexOf('<nav class="chips"') < html.indexOf('id="flash-btn"') && html.indexOf('id="flash-btn"') < html.indexOf("</nav>"));
  assert.ok(html.indexOf('id="dock"') < html.indexOf('id="flash-cell"') && html.indexOf('id="flash-cell"') < html.indexOf('id="flash-panel"'));
  assert.match(tag, /class="chip flash-btn hidden"/);
  assert.match(tag, /title="闪购" data-en-title="Flash Sale"/);
  assert.match(tag, /aria-expanded="false" aria-controls="flash-panel"/);
  assert.match(tag, /<span class="btn-label chip-full" data-en="Flash Sale">闪购<\/span>/);
  assert.match(tag, /<span class="chip-name" aria-hidden="true" data-en="Flash">闪购<\/span>/);
  assert.match(tag, /<svg class="i" aria-hidden="true"><use href="#i-flash"\/><\/svg>/);
  assert.match(html, /<symbol id="i-flash" viewBox="0 0 16 16">/);
  assert.match(html, /<script src="\/static\/flash\.js\?v=14"><\/script>\n {2}<script src="\/static\/recap\.js\?v=6"><\/script>\n {2}<script src="\/static\/conditions\.js\?v=3"><\/script>\n {2}<script src="\/static\/app\.js/);
});

// index.html 去掉注释后按标签配对建的一棵最简单的树（只记标签名、id、class 和父子），给「在谁里面、排在谁前后」用。
// 标签配不上就直接判错（index.html 是手写的、标签都写全了）
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
function htmlTree(src) {
  const html = src.replace(/<!--[\s\S]*?-->/g, (c) => " ".repeat(c.length));
  const root = { tag: "#root", id: "", cls: [], children: [], parent: null };
  const stack = [root];
  const re = /<(\/?)([a-zA-Z][\w-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const top = stack.pop();
      assert.equal(top.tag, tag, "index.html 的标签没配上：" + m.index + " 处的 </" + tag + ">");
      continue;
    }
    const node = { tag, id: (/\sid="([^"]*)"/.exec(m[3]) || [])[1] || "",
                   cls: ((/\sclass="([^"]*)"/.exec(m[3]) || [])[1] || "").split(/\s+/).filter(Boolean),
                   children: [], parent: stack[stack.length - 1] };
    node.parent.children.push(node);
    if (!VOID_TAGS.has(tag) && !/\/\s*$/.test(m[3])) stack.push(node);
    if (tag === "script" || tag === "style") {                   // 里面的字不当标签
      const close = new RegExp("</" + tag + "\\s*>", "g");
      close.lastIndex = re.lastIndex;
      re.lastIndex = close.exec(html).index;
    }
  }
  assert.equal(stack.length, 1, "index.html 末尾还有没关的标签");
  return root;
}
const findNode = (n, pred) => (pred(n) ? n : n.children.reduce((hit, c) => hit || findNode(c, pred), null));
const ancestors = (n) => { const out = []; for (let x = n.parent; x; x = x.parent) out.push(x); return out; };

// 「Aa」（#font-btn）一直不露（下面样式那条钉 display: none），原来这里钉它的名字和「紧挨着字号控件」；现在钉看得见的那个：
// 字号滑块本身在字幕区标题行里的位置和名字。#font-btn 这个元素留不留由网页作者定：在不在都行，在的话只能夹在
// 「字幕译成」和滑块之间
test("字号滑块（#font-ctl）在字幕区标题行 .stage-head 里：「字幕译成」（.ctl-wrap）之后、「清空字幕」（#clear-btn）之前，不在 .ctl-wrap 里；名字（字幕字号 / Caption size）写在滑块自己身上", () => {
  const html = web("index.html");
  const tree = htmlTree(html);
  const ctl = findNode(tree, (n) => n.id === "font-ctl");
  assert.ok(ctl, "index.html 里没有 #font-ctl");
  assert.equal(ctl.tag, "label");
  const up = ancestors(ctl);
  const head = up.find((n) => n.cls.includes("stage-head"));
  assert.ok(head && head.tag === "div", "#font-ctl 不在 div.stage-head 里");
  assert.equal(ctl.parent, head, "#font-ctl 是 .stage-head 的直接子项（不套在别的容器里）");
  assert.ok(!up.some((n) => n.cls.includes("ctl-wrap")), "#font-ctl 不在 .ctl-wrap（字幕译成那一组）里");
  assert.ok(up.some((n) => n.id === "stage"), "#font-ctl 在字幕区 #stage 里");
  const row = head.children.filter((n) => n.id !== "font-btn");
  const at = (pred, what) => { const i = row.findIndex(pred); assert.ok(i >= 0, ".stage-head 里没有 " + what); return i; };
  const wrap = at((n) => n.cls.includes("ctl-wrap"), ".ctl-wrap");
  const me = row.indexOf(ctl);
  const clear = at((n) => n.id === "clear-btn", "#clear-btn");
  assert.deepEqual([wrap + 1, me + 1], [me, clear], "顺序该是 .ctl-wrap → #font-ctl → #clear-btn，中间没有别的（只允许不露的 #font-btn）");
  const btn = head.children.findIndex((n) => n.id === "font-btn");
  if (btn >= 0) assert.equal(head.children[btn + 1], ctl, "#font-btn 还留着的话只能紧挨在滑块前面");
  const tag = /<label id="font-ctl"[^>]*>/.exec(html)[0];
  assert.match(tag, /\sclass="ctl ctl-font"/);
  assert.match(tag, /\stitle="字幕字号" data-en-title="Caption size"/);
  const range = /<label id="font-ctl"[^>]*>([\s\S]*?)<\/label>/.exec(html)[1];
  assert.match(range, /<input type="range" id="font-size" [^>]*aria-label="字幕字号" data-en-aria-label="Caption size">/);
});

// ---- 样式：静态钉住几条（真实宽度由 G10 量） --------------------------------------------------------

const css = web("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
function blocksWith(text, needle) {
  const out = [];
  const re = /@media\s*([^{]+)\{/g;
  let m;
  while ((m = re.exec(text))) {
    let depth = 1;
    let i = re.lastIndex;
    while (depth && i < text.length) depth += { "{": 1, "}": -1 }[text[i++]] || 0;
    const body = text.slice(re.lastIndex, i - 1);
    if (body.includes(needle)) out.push({ query: m[1].trim(), body });
    re.lastIndex = i;
  }
  return out;
}

test("样式：要处理时不再有黄底黄字，小格只加黄灯、黄描边和黄色状态字（灯不占宽度）；字全称留在视觉隐藏的 .chip-full 里", () => {
  assert.ok(!/#flash-btn\.attn \{[^}]*(background|color)\s*:/.test(css), "小格本身保持普通样子：#flash-btn.attn 不再有自己的底和字色");
  assert.match(css, /\.chip\.warn \.lamp, #flash-btn\.attn \.lamp \{ background: var\(--attention\); box-shadow: none; \}/);
  assert.match(css, /\.chip\.warn, #flash-btn\.attn \{ box-shadow: inset 0 0 0 1px var\(--attention\); \}/);
  assert.match(css, /#flash-btn\.attn \.chip-state, #flash-btn\.attn \.chip-n \{ color: var\(--attention\); \}/);
  assert.match(css, /\.chip \{[^}]*position: relative;/);
  const full = /\.chip-full \{([^}]*)\}/.exec(css)[1];
  assert.match(full, /position: absolute; width: 1px; height: 1px;[^}]*clip: rect\(0, 0, 0, 0\);/);
});

test("样式：字号滑块一直在字幕区标题行里（首页不显示），「Aa」按钮不露；不再按有没有闪购按钮、窗口宽度把滑块收成浮层", () => {
  assert.match(css, /#font-btn \{ display: none; \}/);
  assert.match(css, /body\.home \.ctl-font \{ display: none; \}/);
  assert.match(css, /\.stage-head \.ctl-font \{ grid-area: size; justify-self: start; \}/);
  // 上面那条只在标题行折两行的那档宽度里（@media），证明不了滑块在标题行里：另从页面源码钉它落在 .stage-head 和
  // .history-wrap 之间（位置的细节见上面「字号滑块（#font-ctl）在字幕区标题行」那条）
  const html = web("index.html");
  const headAt = html.indexOf('<div id="stage-head" class="stage-head">');
  const ctlAt = html.indexOf('<label id="font-ctl"');
  const histAt = html.indexOf('<div class="history-wrap">');
  assert.ok(headAt >= 0 && ctlAt >= 0 && histAt >= 0, "index.html 里该有 .stage-head、#font-ctl、.history-wrap");
  assert.ok(headAt < ctlAt && ctlAt < histAt, "#font-ctl 落在 <div id=\"stage-head\" class=\"stage-head\"> 和 <div class=\"history-wrap\"> 之间");
  // 「Aa」一直不露：样式表里提到 font-btn 的只有 display: none 这一条（没有哪档宽度、哪种状态把它露出来）
  const fontBtnRules = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter((r) => /font-btn/.test(r[1]));
  assert.deepEqual(fontBtnRules.map((r) => [r[1].trim(), r[2].trim()]), [["#font-btn", "display: none;"]]);
  assert.ok(!/has-flash-btn/.test(css), "has-flash-btn 不再有样式表规则");
  assert.ok(!/#font-ctl/.test(css), "没有把 #font-ctl 原地变成浮层的规则");
});

test("样式：小格各档宽度的样子不分语言：≥1200px 简称 + 灯 + 字；860–1199px 简称 + 灯 + 数字（<860px 才只剩图标 + 灯）", () => {
  const wide = blocksWith(css, ".chip-state { display: inline; }").find((b) => b.query === "(min-width: 1200px)");
  assert.ok(wide, "没有 (min-width: 1200px) 里的小格规则");
  assert.match(wide.body, /\.chip-state \{ display: inline; \}/);
  assert.match(wide.body, /\.chip-n \{ display: none; \}/);
  assert.match(css, /\.chip-state \{ display: none; \}/, "窄一点时字不露，只留数字");
  const narrow = blocksWith(css, ".chip .i { display: block; }").find((b) => b.query === "(max-width: 859.98px)");
  assert.ok(narrow, "没有 (max-width: 859.98px) 里的小格规则");
  assert.match(narrow.body, /\.chip \.i \{ display: block; \}/);
  assert.match(narrow.body, /\.chip-name, \.chip-state, \.chip-n \{ display: none; \}/);
  assert.ok(!/html\[lang/.test(wide.body + narrow.body), "不分语言：原来中文 1000–1399px 露字、英文 1400–1599px 只有图标的分法没有了");
  assert.ok(!/#float-btn/.test(wide.body + narrow.body), "三颗小格走同一套规则");
});
