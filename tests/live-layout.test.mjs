// 新界面（状态条、停靠栏、整列面板）里几样容易回归的接线：页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs）。
//   1. 首页闪购整列面板开着时窗口变大小：位置由样式定，脚本不许往 #flash-cell、#dock 上写 style.right（复查 M3）；
//   2. 闪购那一格「看得见」不等于「他打开了」：开播、下播带出来的显示只切显隐，不算看过、不发 flash_find；
//      只有点小格、点箭头展开才算打开（复查 S1）；手机同看的整列面板盖着时，结果到了小格照样变黄；
//   3. 「留意」开着时收起弹幕格：状态行那一条回到「查看」，再点一下弹幕格展开并在「留意」页（复查 S2）；
//   4. 跟随最新（「最怕」第 1 条）：#history、#comment-list 的大小变了（长句、状态行展开、页脚长高…），正跟随的再贴一次底，
//      往上翻着看的（离底超过 120px）不动。假页面没有版面：scrollHeight / clientHeight / scrollTop 由测试给。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop, hello, caption, T } from "./desktop-page.mjs";
import { SAMPLE, st } from "./flash-fixtures.mjs";

const calm = (extra = {}) => st(Object.assign({ attention: [], alerts: [],
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));
const hidden = (page, id) => page.el(id).classList.contains("hidden");
const sentFind = (page) => page.sent.filter((m) => m.type === "flash_find");
const attn = (page) => page.el("flash-btn").classList.contains("attn");

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";
  const T2 = (zh, en) => (lang === "en" ? en : zh);

  test(name("首页闪购整列面板开着时窗口变大小：#flash-cell、#dock 上都不写 style.right（位置由样式定）"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: calm(), status: { state: "idle", detail: "" } });
    page.el("flash-btn").click();
    assert.ok(page.el("dock").classList.contains("home-sheet"), "首页：闪购那一格用整列面板的样子出现");
    page.dispatchWindow("resize");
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
    assert.ok(!hidden(page, "flash-panel"), "开播：上次记着展开，这一格展开着");
    assert.equal(sentFind(page).length, 0, "开播带出来的显示不发 flash_find");
    assert.equal(page.store.get("flashSeen"), undefined, "也不算看过");
    assert.ok(attn(page), "小格还是黄的");
    page.el("flash-toggle").click();                 // 收起
    assert.ok(hidden(page, "flash-panel"));
    assert.equal(sentFind(page).length, 0);
    page.el("flash-toggle").click();                 // 他点箭头展开：这才算打开
    assert.ok(!hidden(page, "flash-panel"));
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

  test(name("「留意」开着时收起弹幕格：状态行那一条回到「查看」；再点它，弹幕格展开并在「留意」页"), () => {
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
    assert.equal(view.textContent, T2("收起", "Hide"));
    page.el("toggle-comments").click();              // 收起弹幕格
    assert.ok(page.el("comment-panel").classList.contains("collapsed"));
    assert.equal(view.textContent, T2("查看", "View"), "弹幕格收起了，那一条回到「查看」");
    assert.equal(main.getAttribute("aria-expanded"), "false");
    main.click();
    assert.ok(!page.el("comment-panel").classList.contains("collapsed"), "点一下就展开弹幕格");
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
}
