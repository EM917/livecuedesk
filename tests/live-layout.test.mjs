// 新界面（状态条、停靠栏、整列面板）里几样容易回归的接线：页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs）。
//   1. 首页闪购卡片展开着时窗口变大小：位置由样式定，脚本不许往 #flash-cell、#dock、#flash-area 上写 style.right（复查 M3）；
//   2. 闪购那一格「看得见」不等于「他打开了」：开播、下播带出来的显示只切显隐，不算看过、不发 flash_find；
//      只有点小格、点箭头展开才算打开（复查 S1）；手机同看的整列面板盖着时，结果到了小格照样变黄；
//   3. 「留意」开着时收起弹幕格：状态行那一条回到「查看」，再点一下弹幕格展开并在「留意」页（复查 S2）；
//   4. 跟随最新（「最怕」第 1 条）：#history、#comment-list 的大小变了（长句、状态行展开、页脚长高…），正跟随的再贴一次底，
//      往上翻着看的（离底超过 120px）不动。假页面没有版面：scrollHeight / clientHeight / scrollTop 由测试给。
//   5. 首页的报警小格：上一场没清的报警回到首页照样有小格（中性），点开是整列面板（只有报警一列；闪购在首页是模块卡片，
//      和它互不牵连；Esc / 点外面 / × 关），清空了小格就没了；直播中照旧是停靠栏里的一格。报警关着时小格照露、写「关闭」、空心灯；
//   6. 正在取景框里的那一句：历史里那张卡片加 .on-air（直播画面里藏起来），换句挪到新的那张，回首页去掉；卡片本身不删，
//      跟随用的计数不变；
//   7. 两下确认的武装态红字红边（data-confirm="1"）：闪购「确认开始」、换主播「确认换到 @B」；
//   8. 状态行：只有一条时不要右边的箭头（没有折起来的部分时脚本藏它；那一条折着时样式不画它）；「电脑休眠过」那条按普通的一条排（在要留意的后面）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop, hello, caption, T, web } from "./desktop-page.mjs";
import { SAMPLE, st } from "./flash-fixtures.mjs";

const calm = (extra = {}) => st(Object.assign({ attention: [], alerts: [],
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));
const hidden = (page, id) => page.el(id).classList.contains("hidden");
const sentFind = (page) => page.sent.filter((m) => m.type === "flash_find");
const attn = (page) => page.el("flash-btn").classList.contains("attn");
const has = (page, id, cls) => page.el(id).classList.contains(cls);
// 闪购那一格此刻看得见（同 tests/flash-button.test.mjs 的 open）：#flash-panel 没藏，外面那一格 #flash-cell 没藏且带 .open
// （style.css `.panel:not(.open) > .panel-body { display: none; }`），首页还要闪购卡片（#flash-tile）选中、展开区 #flash-area 没藏
// （第三步起首页没有闪购整列面板）。
// 三样对不上直接判错，不当成「关着」放过去
function flashShown(page) {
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
// 弹幕格收起：样式表里没有 .collapsed 的规则，真正让内容不显示的是去掉 .open（`.panel:not(.open) > .panel-body`）
const commentsCollapsed = (page) => {
  const panel = page.el("comment-panel");
  assert.equal(panel.classList.contains("collapsed"), !panel.classList.contains("open"), "#comment-panel 的 .collapsed 和 .open 对不上");
  return !panel.classList.contains("open");
};
const alertMsg = (id, tier) => ({ type: "alert", alert_id: id, term: "cura", tier, ts: T, matched: "cura", session: "s1", context: "esto cura" });

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";
  const T2 = (zh, en) => (lang === "en" ? en : zh);

  test(name("首页闪购卡片展开着时窗口变大小：#flash-cell、#dock、#flash-area 上都不写 style.right（位置由样式定）"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: calm(), status: { state: "idle", detail: "" } });
    page.el("flash-tile").click();
    assert.ok(flashShown(page) && !page.el("dock").classList.contains("home-sheet"), "首页：闪购在卡片展开区里出现，不再是整列面板");
    page.dispatchWindow("resize");
    assert.ok(!page.el("flash-area").style.right, "#flash-area 不被挪：" + page.el("flash-area").style.right);
    assert.ok(!page.el("flash-cell").style.right, "#flash-cell 不被挪：" + page.el("flash-cell").style.right);
    assert.ok(!page.el("dock").style.right, "#dock 不被挪：" + page.el("dock").style.right);
    // 开播后同一个元素进了停靠栏：也没有残留的 right
    page.push({ type: "status", state: "live", detail: "" });
    page.dispatchWindow("resize");
    assert.ok(!page.el("flash-cell").style.right && !page.el("dock").style.right);
  });

  test(name("闪购那一格：上次记着展开，开播带出来的显示不算打开（不记看过、不发 flash_find）；点箭头展开才算"), () => {
    const page = loadDesktop({ lang, stored: { flashPanelOpen: "1" } });
    hello(page, { flash_sale: calm({ alerts: SAMPLE.alerts }), status: { state: "idle", detail: "" } });
    assert.ok(attn(page), "有一条没看过的问题记录：小格是黄的");
    page.push({ type: "status", state: "live", detail: "" });
    assert.ok(flashShown(page), "开播：上次记着展开，这一格展开着");
    assert.equal(sentFind(page).length, 0, "开播带出来的显示不发 flash_find");
    assert.equal(page.store.get("flashSeen"), undefined, "也不算看过");
    assert.ok(attn(page), "小格还是黄的");
    page.el("flash-toggle").click();                 // 收起
    assert.ok(!flashShown(page));
    assert.equal(sentFind(page).length, 0);
    page.el("flash-toggle").click();                 // 他点箭头展开：这才算打开
    assert.ok(flashShown(page));
    assert.equal(sentFind(page).length, 1, "点箭头展开发一次 flash_find");
    assert.ok(page.store.get("flashSeen"), "记下看过");
    assert.ok(!attn(page), "打开即算看过：小格恢复原色");
    // 下播：只切显隐，那句结果不收
    page.push({ type: "flash_control_result", action: "stop", ok: false, error: "unreachable", tries: 11 });
    assert.ok(!hidden(page, "flash-note"), "结果那句写在格子里");
    page.push({ type: "status", state: "idle", detail: "" });
    assert.ok(!hidden(page, "flash-note"), "回到首页不收那句结果（以前回首页不关闪购浮层）");
    assert.equal(sentFind(page).length, 1);
  });

  test(name("闪购那一格展开着、但手机同看的整列面板盖在上面：结果到了小格照样变黄（以前两个浮层互斥）"), () => {
    const page = loadDesktop({ lang, stored: { flashPanelOpen: "1" } });
    hello(page, { flash_sale: calm() });
    page.el("share-btn").click();
    assert.ok(!hidden(page, "share-panel"));
    page.push({ type: "flash_control_result", action: "stop", ok: false, error: "unreachable", tries: 11 });
    assert.ok(attn(page), "盖着看不见：没看过的结果让小格变黄");
    page.el("flash-btn").click();                    // 点闪购小格：整列面板让开、算看过
    assert.ok(hidden(page, "share-panel"), "点闪购小格先关掉盖着的整列面板");
    assert.ok(!attn(page));
  });

  test(name("停靠栏三格的箭头：悬停和读屏名一直是那一格的名字，展开没展开只看 aria-expanded"), () => {
    const page = loadDesktop({ lang });
    // 名字写死在 index.html 里（假 DOM 不套 data-en，两种语言各看各的属性），脚本一个字都不改它
    const cells = { "alert-toggle": ["违禁词报警", "Banned-Term Alerts"], "flash-toggle": ["闪购", "Flash Sale"],
                    "toggle-comments": ["观众弹幕", "Comments"] };
    const named = (when) => {
      for (const [id, want] of Object.entries(cells)) {
        assert.deepEqual(["title", "aria-label", "data-en-title", "data-en-aria-label"].map((k) => page.el(id).getAttribute(k)),
                         [want[0], want[0], want[1], want[1]], when + " " + id);
      }
    };
    named("还没连上");
    hello(page, { flash_sale: calm() });
    for (const id of Object.keys(cells)) {
      const before = page.el(id).getAttribute("aria-expanded");
      page.el(id).click();
      assert.equal(page.el(id).getAttribute("aria-expanded"), before === "true" ? "false" : "true", id);
      named("点一下之后");
      page.el(id).click();
      assert.equal(page.el(id).getAttribute("aria-expanded"), before, id);
      named("再点一下之后");
    }
  });

  test(name("「留意」开着时收起弹幕格：状态行那一条回到没展开（字一直是「查看」）；再点它，弹幕格展开并在「留意」页"), () => {
    const page = loadDesktop({ lang });
    hello(page, { guard_state: { enabled: true, backend: "none", status: "rules", since: 1, trip: null,
                                 rules: { count: 5, warnings: 0 }, n_marked: 0, unreviewed: 0, weak: false, streamer: "luna_demo" } });
    page.advance(1500);
    page.push({ type: "guard_event", ev: { id: "g1", kind: "comment", cat: "threat", lvl: "alert", amb: null, n: 1, accounts: [],
      window_sec: 60, first_ts: T + 5, ts: T + 5, rv: null,
      sample: { cid: "c1", user: "Ana", text: "hola", uid: "1", uid_src: "id", handle: "ana_demo" } } });
    page.fire(1000);
    const main = page.el("guard-bar-main");
    const view = page.el("guard-bar-view");
    assert.ok(!hidden(page, "guard-bar"));
    main.click();
    assert.ok(!hidden(page, "guard-drawer"), "点「查看」：留意那一页开着");
    assert.equal(view.textContent, T2("查看", "View"), "展开了字也不换");
    assert.equal(main.getAttribute("aria-expanded"), "true");
    page.el("toggle-comments").click();              // 收起弹幕格
    assert.ok(commentsCollapsed(page), "弹幕格收起（去掉 .open）");
    assert.equal(view.textContent, T2("查看", "View"), "弹幕格收起了，那一条还是「查看」");
    assert.equal(main.getAttribute("aria-expanded"), "false");
    main.click();
    assert.ok(!commentsCollapsed(page), "点一下就展开弹幕格（带回 .open）");
    assert.ok(!hidden(page, "guard-drawer"), "而且在「留意」页");
    assert.equal(main.getAttribute("aria-expanded"), "true");
  });

  test(name("跟随最新：两栏的大小变了，正跟随的再贴一次底；往上翻着看（离底 >120px）的不动"), () => {
    const page = loadDesktop({ lang, resizeObserver: true });
    hello(page);
    const hist = page.el("history");
    const list = page.el("comment-list");
    // 正跟随、在最底下
    hist.clientHeight = 400; hist.scrollHeight = 2000; hist.scrollTop = 1600;
    list.clientHeight = 300; list.scrollHeight = 1200; list.scrollTop = 900;
    page.push(caption(1, "uno", { translate_state: "ok", translated: "one" }));
    hist.scrollHeight = 2000; hist.scrollTop = 1600;
    // 大小变了（比如当前字幕换成长句，字幕区变矮）：贴底的那个 scrollTop 不再在底
    hist.clientHeight = 300;
    list.clientHeight = 200;
    page.resized(hist);
    page.resized(list);
    assert.equal(hist.scrollTop, hist.scrollHeight, "正跟随：字幕历史再贴一次底");
    assert.equal(list.scrollTop, list.scrollHeight, "正跟随：弹幕列表再贴一次底");
    // 往上翻着看：用户自己滚到离底 >120px
    hist.fire("wheel");
    hist.scrollTop = 500;
    hist.fire("scroll");
    list.fire("wheel");
    list.scrollTop = 300;
    list.fire("scroll");
    hist.clientHeight = 350;
    list.clientHeight = 250;
    page.resized(hist);
    page.resized(list);
    assert.equal(hist.scrollTop, 500, "往上翻着看的字幕历史不被拽回底部");
    assert.equal(list.scrollTop, 300, "往上翻着看的弹幕列表不被拽回底部");
  });

  test(name("首页的报警小格：上一场没清的报警回到首页照样有小格（中性），点开是整列面板（只有报警一列，不和闪购卡片牵连）；Esc、点外面、× 关；清空了小格就没了"), () => {
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: true, flash_sale: calm(), status: { state: "idle", detail: "" } });
    assert.ok(hidden(page, "alert-btn"), "首页、页面上没有报警：没有报警小格");
    page.push({ type: "status", state: "live", detail: "" });
    assert.ok(!hidden(page, "alert-btn") && !hidden(page, "alert-panel"), "直播中：小格和停靠栏里那一格都在");
    page.push(alertMsg("a1", "exact"));
    assert.ok(has(page, "alert-btn", "fail"), "直播中有精确命中：小格红");
    page.push({ type: "status", state: "idle", detail: "" });       // 下播，报警没清
    assert.ok(!hidden(page, "alert-btn"), "回到首页：还有没清的报警，小格照样在");
    for (const c of ["lit", "warn", "fail"]) assert.ok(!has(page, "alert-btn", c), "首页那是上一场的事：中性，不上 " + c);
    assert.equal(page.el("alert-chip-n").textContent, "1", "带数字");
    assert.ok(!has(page, "strip-mark", "fail"), "标志的灯不因它变红");
    assert.ok(hidden(page, "alert-panel"), "没点开之前那一格不出来");
    // 点开：整列面板只露报警那一格
    page.el("alert-btn").click();
    const dock = page.el("dock");
    assert.ok(dock.classList.contains("home-sheet") && dock.classList.contains("sheet-alerts"), "整列面板，是报警那一格");
    assert.ok(!dock.classList.contains("sheet-flash"));
    assert.ok(!hidden(page, "alert-panel"));
    // 那一格标题行的灯（#alert-lamp）在点开之前看不见（#alert-panel 藏着、首页 #dock 整列不显示）：点开以后再看它是空心灯
    assert.equal(page.el("alert-lamp").className, "lamp", "点开以后标题行的灯照样中性：空心灯");
    assert.equal(page.el("alert-btn").getAttribute("aria-expanded"), "true");
    assert.ok(has(page, "alert-btn", "sheet-open"));
    // 原来钉「和首页的闪购整列面板互斥」：闪购在首页现在是模块卡片展开区里的一块，不再是整列面板，
    // 报警整列面板和它互不牵连——换成钉：选中闪购卡片不动报警那一列，点回报警小格那一列不动闪购卡片，整列面板里从头到尾只有报警那一格
    page.el("flash-tile").click();
    assert.ok(flashShown(page), "闪购卡片选中，展开区里的闪购露着");
    assert.ok(dock.classList.contains("sheet-alerts") && !dock.classList.contains("sheet-flash"), "整列面板还是报警那一列，不会变成闪购那一列");
    assert.ok(!hidden(page, "alert-panel"), "选中闪购卡片不收报警那一格");
    page.el("alert-btn").click();
    assert.ok(!dock.classList.contains("home-sheet"), "再点报警小格：整列面板关上（开着时小格是开关）");
    assert.ok(flashShown(page), "闪购卡片不受报警整列面板开合影响");
    page.el("alert-btn").click();
    assert.ok(dock.classList.contains("sheet-alerts") && flashShown(page), "报警整列面板再开：闪购卡片仍选中");
    page.el("flash-tile").click();
    assert.ok(!flashShown(page));
    // Esc 关，焦点回到小格
    let focused = 0;
    page.el("alert-btn").focus = () => { focused += 1; };
    page.dispatch("keydown", { key: "Escape" });
    assert.ok(!dock.classList.contains("home-sheet") && hidden(page, "alert-panel"), "Esc 关上");
    assert.equal(focused, 1, "焦点回到报警小格");
    // 点外面关；点在这一列里面不关
    page.el("alert-btn").click();
    page.dispatch("pointerdown", { target: dock });
    assert.ok(dock.classList.contains("sheet-alerts"), "点在这一列里面不关");
    page.dispatch("pointerdown", { target: page.el("history") });
    assert.ok(!dock.classList.contains("home-sheet"), "点外面关上");
    // × 关
    page.el("alert-btn").click();
    page.el("alert-close").click();
    assert.ok(!dock.classList.contains("home-sheet") && hidden(page, "alert-panel"), "× 关上");
    // 再点一下小格也关（开着时小格是开关）
    page.el("alert-btn").click();
    page.el("alert-btn").click();
    assert.ok(!dock.classList.contains("home-sheet"));
    // 打开着清空：整列面板关上、小格没了
    page.el("alert-btn").click();
    page.el("clear-alerts").click();
    assert.ok(hidden(page, "alert-btn"), "清空了：小格没了");
    assert.ok(!dock.classList.contains("home-sheet") && hidden(page, "alert-panel"), "整列面板跟着关上");
    // 再开播：照旧是停靠栏里的一格
    page.push({ type: "status", state: "live", detail: "" });
    assert.ok(!hidden(page, "alert-btn") && !hidden(page, "alert-panel"));
    assert.ok(!dock.classList.contains("home-sheet"));
  });

  test(name("首页的报警整列面板开着时开播：整列面板收掉，那一格回到停靠栏；直播中点报警小格只展开不收起"), () => {
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: true, status: { state: "idle", detail: "" } });
    page.push(alertMsg("a1", "variant"));
    page.el("alert-btn").click();
    assert.ok(page.el("dock").classList.contains("sheet-alerts"));
    page.push({ type: "status", state: "live", detail: "" });
    assert.ok(!page.el("dock").classList.contains("home-sheet") && !page.el("dock").classList.contains("sheet-alerts"));
    assert.ok(!hidden(page, "alert-panel"), "直播中那一格在停靠栏里");
    assert.ok(has(page, "alert-btn", "warn"), "直播中只有变体：小格黄");
    page.el("alert-btn").click();
    page.el("alert-btn").click();
    assert.ok(has(page, "alert-panel", "open"), "点两下小格也不收起");
    page.dispatch("keydown", { key: "Escape" });
    assert.ok(!hidden(page, "alert-panel") && has(page, "alert-panel", "open"), "直播中那一格不是浮层：Esc 不碰它");
  });

  test(name("报警开着：没收到词条数只写已开启；有词条写条数；一条能用的都没有时红灯、说清不会报警"), () => {
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: true });
    const cell = () => [page.el("alert-state").textContent, page.el("alert-lamp").className, page.el("alert-empty").textContent];
    assert.deepEqual(cell(), [T2("已开启", "On"), "lamp on", T2("暂无报警", "No alerts")]);
    page.push({ type: "watchlist", count: 53 });
    assert.deepEqual(cell(), [T2("已开启 · 53 个词条", "On · 53 terms"), "lamp on", T2("暂无报警", "No alerts")]);
    assert.equal(page.el("alert-mode-tag").textContent, T2("已开启", "On"));
    // 状态条的报警小格：[状态字, 红点, 悬停]。状态字只在 1200 以上露出，窄的几档靠「报警」、红点和悬停
    const chip = () => [page.el("alert-mode-tag").textContent, has(page, "alert-btn", "fail"), page.el("alert-btn").title];
    const plain = T2("违禁词报警", "Banned-Term Alerts");
    assert.deepEqual(chip(), [T2("已开启", "On"), false, plain]);
    page.push({ type: "watchlist", count: 0 });
    assert.deepEqual(cell(), [T2("已开启 · 无可用词条", "On · No usable terms"), "lamp fail",
                              T2("无可用词条，不会报警", "No usable terms. No alerts will show.")]);
    assert.deepEqual(chip(), [T2("无可用词条", "No usable terms"), true,
                              T2("违禁词报警：无可用词条，不会报警", "Banned-Term Alerts: No usable terms. No alerts will show.")]);
    page.push(alertMsg("a1", "variant"));
    assert.deepEqual(chip(), [T2("1 条", "1"), false, plain]);
    assert.deepEqual(cell(), [T2("1 条", "1 alert"), "lamp warn", ""], "有报警时照旧跟着最重那条走");
    assert.equal(page.el("alert-mode-tag").textContent, T2("1 条", "1"));
    assert.equal(page.el("alert-btn").getAttribute("aria-label"), T2("违禁词报警：1 条", "Banned-Term Alerts: 1 alert"));
  });

  test(name("报警关着：直播中小格照露、写「已关闭」、空心灯；没有报警时标题行没有「⋯」"), () => {
    const page = loadDesktop({ lang });
    hello(page, { alerts_enabled: false });
    assert.ok(!hidden(page, "alert-btn"));
    assert.equal(page.el("alert-mode-tag").textContent, T2("已关闭", "Off"));
    assert.equal(page.el("alert-empty").textContent, T2("报警已关闭，命中仅记录", "Alerts are off. Matches are only logged."));
    for (const c of ["lit", "warn", "fail"]) assert.ok(!has(page, "alert-btn", c), c);
    assert.equal(page.el("alert-lamp").className, "lamp", "空心灯");
    assert.ok(hidden(page, "alert-menu-btn"), "没有报警：标题行不要「⋯」（里面只有清空报警）");
    page.push(alertMsg("a1", "exact"));
    assert.ok(!hidden(page, "alert-menu-btn"), "有报警了：「⋯」出来");
    page.el("clear-alerts").click();
    assert.ok(hidden(page, "alert-menu-btn"));
  });

  test(name("正在取景框里的那一句：历史里那张加 .on-air，换句挪到新的那张；回首页、清空就去掉；卡片本身一直在"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    const cards = () => page.el("history").querySelectorAll(".cap");
    const onAir = () => cards().filter((c) => c.classList.contains("on-air")).map((c) => c.querySelector(".orig").textContent);
    page.push(caption(1, "uno"));
    assert.deepEqual(onAir(), [], "还在等译文、大字幕还停在上一句（没有）：没有哪张在取景框里");
    page.push({ type: "caption_update", id: 1, translated: T2("一", "one"), translate_state: "ok", quality: 1 });
    assert.deepEqual(onAir(), ["uno"], "上了取景框的那一句");
    page.push(caption(2, "dos", { translated: T2("二", "two"), translate_state: "ok" }));
    assert.deepEqual(onAir(), ["dos"], "换句：挪到新的那张，上一张回到历史里");
    assert.equal(cards().length, 2, "卡片一张不少（藏只靠样式）");
    page.push(caption(3, "tres", { replay: true, translated: "x", translate_state: "ok" }));
    assert.deepEqual(onAir(), ["dos"], "回放的句子不上取景框，也不挪");
    page.push({ type: "status", state: "idle", detail: "" });
    assert.deepEqual(onAir(), [], "回首页：取景框收起，那一句照样在历史里");
    assert.equal(cards().length, 3);
  });

  test(name("两下确认的武装态：闪购「确认开始」、换主播「再点一次」都是红字红边（data-confirm），复原就去掉"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_start_enabled: true,
                  flash_sale: calm({ app_version: "0.9.0", running: false, paused_reason: "not_started" }) });
    page.el("flash-btn").click();
    const start = page.el("flash-start");
    assert.ok(!hidden(page, "flash-start"));
    assert.equal(start.dataset.confirm, undefined, "没武装：不红");
    start.click();
    assert.equal(start.textContent, T2("确认开始", "Confirm Start"));
    assert.equal(start.dataset.confirm, "1", "武装着：红字红边");
    page.fire(6000);
    assert.equal(start.textContent, T2("开始", "Start"));
    assert.equal(start.dataset.confirm, undefined, "6 秒复原：红边去掉");
    start.click();
    page.advance(500);
    start.click();                                   // 第二下：发出去了，「发送中」
    assert.equal(start.dataset.confirm, undefined, "发出去了就不再是武装态");
    // 换主播
    page.el("switch-btn").click();
    const confirm = page.el("switch-confirm");
    assert.equal(confirm.dataset.confirm, undefined, "还没选人：不红");
    const input = page.el("switch-input");
    input.value = "@otra.tienda";
    input.fire("input");
    assert.match(confirm.textContent, lang === "en" ? /^Confirm Switch to @otra\.tienda$/ : /^确认换到 @otra\.tienda$/);
    assert.equal(confirm.dataset.confirm, "1", "第二下等着：红字红边");
    input.value = "@luna_demo";                      // 改回正在听的那个：不能点，也就不红
    input.fire("input");
    assert.equal(confirm.dataset.confirm, undefined);
  });

  test(name("状态行：只有一条、又没有折起来的部分时右边没有箭头；两条就有「另有 1 条」；「电脑休眠过」那条排在要留意的后面、用普通的级别"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push({ type: "incident", id: "api_probe", level: "warn", text: T2("翻译接口没回应：稍后再试", "Translation API not responding: try later") });
    const items = () => page.el("incident-bar").querySelectorAll(".incident");
    assert.equal(items().length, 1);
    assert.ok(hidden(page, "cond-toggle"), "只有一条、没有折起来的部分：不要箭头");
    page.push({ type: "incident", id: "session:clock_gap", level: "warn",
                text: T2("电脑休眠了约 5 分钟：这段时间没有字幕", "The computer slept for about 5 min: no captions for that time") });
    assert.ok(!hidden(page, "cond-toggle"), "两条：有「另有 1 条」");
    assert.equal(page.el("cond-toggle-text").textContent, T2("另有 1 条", "1 more"));
    const byOrder = items().slice().sort((a, b) => Number(a.style.order) - Number(b.style.order));
    assert.ok(byOrder[0].classList.contains("cond-attn"), "要留意的那条排第一");
    assert.ok(byOrder[0].textContent.includes(T2("翻译接口", "Translation API")));
    assert.ok(byOrder[1].classList.contains("cond-info"), "休眠那条是普通的一条、排在后面");
    assert.ok(!byOrder[1].classList.contains("cond-attn"));
    // 只有一条、但它带着收起的详情：脚本照旧留着箭头（只看折没折），样式不画它——那一条自己带
    // 「详情」，右边再一个箭头像是还有东西没展开
    const one = loadDesktop({ lang });
    hello(one);
    one.push({ type: "incident", id: "login-unreadable", level: "warn",
               text: T2("没有读到登录\n第一步\n第二步\n第三步\n第四步", "Couldn’t read the sign-in\nStep one\nStep two\nStep three\nStep four") });
    assert.equal(one.el("incident-bar").querySelectorAll(".banner-more").length, 1, "这一条折着");
    assert.ok(!hidden(one, "cond-toggle"), "脚本没藏它（藏它的是样式）");
    assert.ok(!one.el("conditions").classList.contains("has-label") && !one.el("conditions").classList.contains("open"),
              "只有一条、收着：没有「另有 N 条」，样式那条规则对得上");
    assert.match(web("style.css").replace(/\/\*[\s\S]*?\*\//g, ""),
                 /\.conditions:not\(\.has-label\):not\(\.open\) \.cond-toggle\s*\{\s*display:\s*none;?\s*\}/,
                 "折着的那一条：右边的箭头不画");
  });
}

// ---- 样式表（语言无关） ----
const CSS = web("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (sel) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp("(^|\\n)" + esc + " \\{([^}]*)\\}").exec(CSS);
  assert.ok(m, "style.css 里找不到 " + sel);
  return m[2];
};

test("样式表：正在取景框里的那一句只在直播画面里藏（首页照样在历史里）", () => {
  assert.match(rule("body:not(.home) .cap.on-air"), /^\s*display: none;\s*$/);
  assert.ok(!/body\.home[^{]*\.on-air/.test(CSS), "首页没有藏它的规则");
  assert.equal((CSS.match(/\.on-air/g) || []).length, 1, "只有这一条规则用到 .on-air");
});

test("样式表：首页的整列面板只有报警那一格（.sheet-alerts）；报警那一格的 × 只在报警整列面板里出现；闪购不再有整列面板和 ×", () => {
  // 原来钉 .sheet-flash / .sheet-alerts 各露一格、#flash-close 和 #alert-close 平时都藏：闪购的那一半没了（首页闪购在卡片展开区里），
  // 换成钉它真没了（样式表里没有 .sheet-flash、#flash-close），报警那一半原样
  assert.match(rule("#dock.home-sheet #comment-panel, #dock.home-sheet #flash-cell"), /display: none;/);
  assert.match(rule("#alert-close"), /display: none;/);
  assert.doesNotMatch(CSS, /sheet-flash|#flash-close/);
  assert.match(rule("#dock.sheet-alerts #alert-close"), /display: inline-flex;/);
  assert.match(rule("#dock.sheet-alerts #alert-panel > .panel-body"), /display: block;/, "整列面板里报警内容一直看得见（不看那一格的开合）");
});

test("样式表：直播画面的页脚平时不占高度；有临时提示时叠在取景框下面的留白里（fixed，不把画面顶动），最多两行；首页照旧", () => {
  assert.match(rule("body:not(.home) .copyright:not(.noting)"), /display: none;/);
  const noting = rule("body:not(.home) .copyright.noting");
  assert.match(noting, /position: fixed;/, "叠着，不在版面里占位");
  assert.match(noting, /(^|[\s;])bottom: 3px;/, "叠在字幕区最底下（取景框下面的留白里），不是旧的 22px");
  assert.match(noting, /(^|[\s;])right: calc\(var\(--dock-w\) \+ 52px\);/, "右边让开停靠栏和取景框右下角（停靠栏宽 + 52px）");
  assert.match(noting, /pointer-events: none;/);
  assert.match(rule("body:not(.home) .copyright.noting #app-version"), /-webkit-line-clamp: 2;/);
  assert.match(rule("body:not(.home) .copyright.noting a, body:not(.home) .copyright.noting .foot-sep"), /display: none;/, "不显示版权，也不要接在版权后面的那个分隔点");
  // 首页那条（整页那一列的最后一项）不动
  assert.match(rule(".copyright"), /position: relative;/);
});

test("样式表：字号滑块的填色变量不和 :root 里已有的变量重名（以前叫 --fill，撞上了设置行的底色，渐变整条作废、轨道不画）", () => {
  const track = rule('input[type="range"]::-webkit-slider-runnable-track');
  const v = /var\((--[\w-]+), 50%\)/.exec(track);
  assert.ok(v, "轨道的渐变按一个百分比变量分两段：" + track);
  assert.ok(!new RegExp("\\n\\s*" + v[1] + ":").test(web("style.css")), v[1] + " 不能在样式表里另有定义");
  assert.match(web("app.js"), new RegExp('fontSlider\\.style\\.setProperty\\("' + v[1] + '"'), "脚本写的是同一个变量");
});

test("样式表：两下确认的武装态是红字红边（闪购开始、换主播确认都是 .btn，用同一条）", () => {
  const armed = rule('.btn[data-confirm="1"], .btn[data-confirm="1"]:hover, .btn[data-confirm="1"]:active,\n#update-btn[data-confirm="1"], #update-btn[data-confirm="1"]:hover');
  assert.match(armed, /color: var\(--critical\);/);
  assert.match(armed, /box-shadow: inset 0 0 0 1px var\(--critical\);/);
  const html = web("index.html");
  assert.match(html, /<button id="flash-start" class="btn /);
  assert.match(html, /<button id="switch-confirm" class="btn /);
});

// 违禁词报警的面板不许挪回首页 / 开始面板这类一进来就看到的位置，开关只在违禁词报警卡片的展开区里（CLAUDE.md 第六条）。
// 读 web/index.html 的真实标签嵌套（忽略注释和 <script> 里的字符串）：#start-panel 是开始面板（在首页的 <main id="history"> 里），
// 报警的整列面板 #alert-panel 在停靠栏 #dock 里，报警小格 #alert-btn 在顶上的小格那一排；开关 #alerts-toggle 只许在「违禁词报警」卡片的展开区里
// 默认收起的那一行（#watch-body，class 带 hidden）里。
function ancestorsOf(html, id) {
  const src = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/gi, "");
  const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
  const tag = /<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  const stack = [];
  let m;
  while ((m = tag.exec(src))) {
    const [, close, name, attrs] = m;
    const lname = name.toLowerCase();
    if (close) {
      const i = stack.map((e) => e.name).lastIndexOf(lname);
      if (i >= 0) stack.length = i;
      continue;
    }
    const own = { name: lname, id: (/\bid="([^"]*)"/.exec(attrs) || [])[1], cls: ((/\bclass="([^"]*)"/.exec(attrs) || [])[1] || "").split(/\s+/) };
    if (own.id === id) return stack.slice();
    if (!VOID.has(lname) && !/\/\s*$/.test(attrs)) stack.push(own);
  }
  return null;
}

test("页面结构：报警面板、报警小格不在首页的开始面板里；报警开关只在设置分组里默认收起的那一行（CLAUDE.md 第六条）", () => {
  const html = web("index.html");
  const home = ["start-panel", "history"];
  for (const id of ["alert-panel", "alert-btn", "alerts-toggle"]) {
    assert.ok(ancestorsOf(html, id), "#" + id + " 在 web/index.html 里找不到（改了 id 的话，这条检查跟着改）");
  }
  for (const id of ["alert-panel", "alert-btn"]) {
    const ids = ancestorsOf(html, id).map((e) => e.id);
    for (const h of home) assert.ok(!ids.includes(h), "#" + id + " 跑进了首页的 #" + h + " 里：报警面板和小格不许挪回开始面板");
  }
  assert.ok(ancestorsOf(html, "alert-panel").some((e) => e.id === "dock"), "#alert-panel 应该在停靠栏 #dock 里");
  const toggle = ancestorsOf(html, "alerts-toggle");
  const body = toggle.find((e) => e.id === "watch-body");
  assert.ok(body, "#alerts-toggle 只许在设置分组的「违禁词报警」那一行（#watch-body）里，现在的祖先：" + toggle.map((e) => e.id || e.name).join(" > "));
  assert.ok(body.cls.includes("hidden"), "#watch-body 默认要是收起的（class 带 hidden），不是一进来就看到");
});
