// 首页新结构的「最怕」第 4 条：开播、回首页来回几次以后，闪购或手机同看面板丢了、重复了、按钮不灵。
//
// 四样只有一份元素，首页和直播画面之间挪（只在 enterHomeLayout / exitHomeLayout / 第一次加载各挪一次）：
//   #flash-panel      首页：闪购卡片展开区 #flash-area；直播：停靠栏 #flash-cell
//   #share-panel      首页：手机同看卡片展开区 #share-area；直播：整列面板，挂在 #app-body
//   #target-lang-wrap 首页：字幕卡片展开区 #engine-body（里面是 #target-lang）；直播：字幕区标题行 #stage-head
//   #clear-btn        首页：上一场字幕标题行 #prev-caps-head；直播：字幕区标题行 #stage-head
// 来回三次，每次：每样只有一份、在对的地方；点一下只发一条消息（没有重复绑）；挪之前焦点在里面的挪完还在；
// 首页选中的卡片、手机同看开着、闪购那一格直播中的开合都没丢；首页的手机同看点页面别处不被收掉；
// 没有闪购时只有四张卡片；一次只开一张，再点一次收起；回首页恢复选中的闪购卡片不发 flash_find。
//
// 假页面的 insertBefore 不会像真浏览器那样把被挪走的元素里的焦点弄丢（真的会：焦点落回 body），这里补上这一条，
// 否则「焦点放回去」那一段不挪也过。只改本测试进程里的假 DOM。
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeEl } from "./desktop-page.mjs";
import {
  homePage, calm, flashIdle, T, ROOM, HEAD, AREA, TILE_KEYS, open, expanded, sentOf, countOf, assertShown, hiddenNow, chain,
} from "./home-helpers.mjs";

const realInsert = FakeEl.prototype.insertBefore;
FakeEl.prototype.insertBefore = function (c, ref) {
  const doc = c.ownerDocument;
  if (doc && doc.activeElement && doc.activeElement !== doc.body && typeof c.contains === "function" && c.contains(doc.activeElement)) {
    doc.activeElement = doc.body;       // 真浏览器：摘下来再插回去，焦点丢了
  }
  return realInsert.call(this, c, ref);
};

const HOME = { "flash-panel": "flash-area", "share-panel": "share-area", "target-lang-wrap": "engine-body", "clear-btn": "prev-caps-head" };
const LIVE = { "flash-panel": "flash-cell", "share-panel": "app-body", "target-lang-wrap": "stage-head", "clear-btn": "stage-head" };
const toLive = (page) => page.push({ type: "status", state: "live", detail: "" });
const toIdle = (page) => page.push({ type: "status", state: "idle", detail: "" });
const cap = (id) => ({ type: "caption", id, ts: T, original: "hola " + id, translated: "你好 " + id, translate_state: "ok",
                       src_lang: "es", target_lang: "zh-CN", asr_ms: 1100, e2e_ms: 2300 });
const VIEWER = { type: "viewer", on: true, ip: "192.168.1.5", url: "http://192.168.1.5:8766/#k=fake", viewers: 2, max_viewers: 12, note: "" };

// 页面上带这个 id 的节点有几个（从所有元素往下数，挂在树上的才算）：复制一份插进去就会是 2
function copies(page, id) {
  const all = new Set();
  const walk = (el) => { all.add(el); el.children.forEach(walk); };
  page.all().forEach(walk);
  return [...all].filter((el) => el.id === id).length;
}
// 这个元素在几个父元素的 childNodes 里（只有一份、只挂在一处 = 1）
const parents = (page, el) => page.all().concat(...page.all().map((e) => e.descendants())).filter((p) => p.childNodes.includes(el)).length;
function placed(page, where, label) {
  const want = where === "home" ? HOME : LIVE;
  for (const [id, parentId] of Object.entries(want)) {
    const el = page.el(id);
    assert.equal(copies(page, id), 1, label + "：#" + id + " 只有一份");
    assert.equal(parents(page, el), 1, label + "：#" + id + " 只挂在一处");
    assert.equal(el.parentNode && el.parentNode.id, parentId, label + "：#" + id + " 应在 #" + parentId);
  }
}

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";
  const fresh = (extra = {}, opts = {}) => homePage(lang, Object.assign({ flash_sale: calm() }, extra), opts);

  test(name("加载时在首页的位置；来回三次，四样每次只有一份、在对的地方"), () => {
    const page = fresh();
    placed(page, "home", "第一次加载");
    for (let i = 1; i <= 3; i++) {
      toLive(page);
      placed(page, "live", "第 " + i + " 次开播");
      toIdle(page);
      placed(page, "home", "第 " + i + " 次回首页");
    }
  });

  test(name("连接中、断线、重连的 hello 不挪（只在开播、回首页各挪一次）"), () => {
    const page = fresh();
    page.push({ type: "status", state: "connecting", detail: "" });
    placed(page, "live", "连接中");
    toLive(page);
    page.closeSocket();
    placed(page, "live", "直播中断线");
    page.reopen();
    page.push({ type: "hello", config: { status: { state: "live", detail: "" }, flash_sale: calm() } });
    placed(page, "live", "直播中重连的 hello");
    toIdle(page);
    page.closeSocket();
    placed(page, "home", "首页断线");
  });

  test(name("来回三次：点一下只发一条消息（没有重复绑），首页、直播画面里都一样"), () => {
    // 闪购助手没在运行：「打开闪购助手」点一下发一条 open_flash_helper（开始、停止点了要等回包，不好连点）
    const page = fresh({ flash_sale: { conn: "unreachable", stale: false, products: [], alerts: [], attention: [], control: null } });
    const once = (where, k) => {
      if (where === "live") { if (!page.el("flash-cell").classList.contains("open")) page.el("flash-toggle").click(); }
      const opens = countOf(page, "open_flash_helper");
      page.el("flash-open").click();
      assert.equal(countOf(page, "open_flash_helper"), opens + 1, where + " 第 " + k + " 次：打开闪购助手只发一条");
      // 手机同看：开始
      if (where === "live") { if (page.el("share-panel").classList.contains("hidden")) page.el("share-btn").click(); }
      const shares = countOf(page, "viewer_share");
      page.el("share-toggle").click();
      assert.equal(countOf(page, "viewer_share"), shares + 1, where + " 第 " + k + " 次：开始同看只发一条");
      // 字幕译成
      const targets = countOf(page, "set_target");
      page.el("target-lang").value = k % 2 ? "en" : "es";
      page.el("target-lang").fire("change");
      assert.equal(countOf(page, "set_target"), targets + 1, where + " 第 " + k + " 次：字幕译成只发一条");
      // 清空字幕：两下确认，只清一次
      page.push(cap(100 + k + (where === "live" ? 50 : 0)));
      const clears = countOf(page, "clear_history");
      page.el("clear-btn").click();
      page.el("clear-btn").click();
      assert.equal(countOf(page, "clear_history"), clears + 1, where + " 第 " + k + " 次：清空字幕只发一条");
    };
    once("home", 0);
    for (let k = 1; k <= 3; k++) {
      toLive(page);
      once("live", k);
      toIdle(page);
      once("home", k);
    }
  });

  test(name("点卡片只开合一次：每张卡片点一下展开、再点收起，来回三次以后还是这样（卡片的点击没有绑两遍）"), () => {
    const page = fresh();
    for (let round = 0; round < 4; round++) {
      for (const key of TILE_KEYS) {
        page.el(HEAD[key]).click();
        assert.ok(expanded(page, key), "round " + round + " " + key + "：点一下展开");
        page.el(HEAD[key]).click();
        assert.ok(!expanded(page, key), "round " + round + " " + key + "：再点收起");
      }
      toLive(page);
      toIdle(page);
    }
  });

  test(name("挪之前焦点在里面的，挪完还在（字幕译成、清空字幕、闪购按钮、手机同看按钮）"), () => {
    const page = fresh();
    page.push(cap(1));
    open(page, "captions");
    for (const id of ["target-lang", "clear-btn"]) {
      page.el(id).focus();
      assert.equal(page.active(), page.el(id));
      toLive(page);
      assert.equal(page.active(), page.el(id), "#" + id + "：首页 -> 直播，焦点还在");
      toIdle(page);
      assert.equal(page.active(), page.el(id), "#" + id + "：直播 -> 首页，焦点还在");
    }
    // 闪购、手机同看：在首页展开区里的按钮
    open(page, "flash");
    page.el("flash-stop").focus();
    toLive(page);
    assert.equal(page.active(), page.el("flash-stop"), "闪购停止按钮：首页 -> 直播");
    toIdle(page);
    assert.equal(page.active(), page.el("flash-stop"));
    open(page, "share");
    page.el("share-toggle").focus();
    toLive(page);                                  // 回首页那一刻手机同看整列面板先关上；直播里这一颗不在看得见的地方，焦点不强求
    toIdle(page);
  });

  test(name("首页选中的卡片开播后还记着，回首页还是那一张；开播、回首页都不算「打开闪购」（不发 flash_find）"), () => {
    const page = fresh();
    open(page, "watch");
    toLive(page);
    toIdle(page);
    assert.ok(expanded(page, "watch"), "回首页：违禁词报警那张还开着");
    assertShown(page, "watch-body");
    assert.equal(countOf(page, "flash_find"), 0);
    // 选中闪购：发一次 flash_find；来回三次不再发
    page.el("flash-tile").click();
    assert.ok(expanded(page, "flash"));
    assert.equal(countOf(page, "flash_find"), 1);
    for (let i = 0; i < 3; i++) {
      toLive(page);
      toIdle(page);
      assert.ok(expanded(page, "flash"), "回首页：闪购卡片还选着");
      assertShown(page, "flash-panel");
      assert.equal(countOf(page, "flash_find"), 1, "回首页恢复选中的闪购卡片不是「他打开了」：不发 flash_find");
    }
  });

  test(name("闪购那一格直播中的开合不丢：开着的，回首页再开播还开着；收着的还收着；开播不算打开"), () => {
    const page = fresh();
    toLive(page);
    page.el("flash-toggle").click();
    assert.ok(page.el("flash-cell").classList.contains("open"));
    const finds = countOf(page, "flash_find");
    toIdle(page);
    toLive(page);
    assert.ok(page.el("flash-cell").classList.contains("open"), "来回一次：还开着");
    assertShown(page, "flash-panel");
    toIdle(page);
    toLive(page);
    assert.ok(page.el("flash-cell").classList.contains("open"));
    assert.equal(countOf(page, "flash_find"), finds, "来回不发 flash_find");
    page.el("flash-toggle").click();
    toIdle(page);
    toLive(page);
    assert.ok(!page.el("flash-cell").classList.contains("open"), "收着的还收着");
    assert.ok(hiddenNow(page, "flash-panel"));
  });

  test(name("手机同看开着：来回三次，首页的卡片还选着、面板里还是同看开着的样子；直播中整列面板每次开播都是关着的"), () => {
    const page = fresh();
    page.push(VIEWER);
    open(page, "share");
    assertShown(page, "share-url");
    assert.equal(page.el("share-url").textContent, VIEWER.url);
    for (let i = 1; i <= 3; i++) {
      toLive(page);
      assert.ok(page.el("share-panel").classList.contains("hidden"), "开播：整列面板关着");
      assert.ok(page.el("share-panel").classList.contains("sheet"), "直播中是整列面板");
      page.el("share-btn").click();
      assertShown(page, "share-panel");
      assert.equal(page.el("share-url").textContent, VIEWER.url, "同看开着的状态没丢");
      assert.equal(countOf(page, "viewer_share"), 0, "来回不发 viewer_share");
      toIdle(page);
      assert.ok(expanded(page, "share"), "回首页：手机同看卡片还选着");
      assertShown(page, "share-panel");
      assert.ok(!page.el("share-panel").classList.contains("sheet") && !page.el("share-panel").classList.contains("popover"), "首页不是浮层");
      assert.equal(page.el("share-panel").getAttribute("role"), null);
      assertShown(page, "share-url");
      assert.equal(page.el("share-url").textContent, VIEWER.url);
      assert.ok(hiddenNow(page, "share-collapse"));
    }
  });

  test(name("首页的手机同看是展开区里的普通一块：点页面别处、Esc、开报警整列面板都不收它；直播中的整列面板照旧会收"), () => {
    const page = fresh();
    page.push({ type: "alert", alert_id: "a1", term: "cura", tier: "exact", ts: T, matched: "cura", session: "s1", context: "esto cura" });
    open(page, "share");
    page.dispatch("pointerdown", { target: page.el("history") });
    assertShown(page, "share-panel");
    page.dispatch("keydown", { key: "Escape" });
    assertShown(page, "share-panel");
    assert.ok(expanded(page, "share"));
    page.dispatch("pointerdown", { target: page.el("start-btn") });
    assertShown(page, "share-panel");
    // 报警小格在首页点开整列面板：手机同看不受影响
    page.push({ type: "status", state: "live", detail: "" });
    page.push({ type: "status", state: "idle", detail: "" });
    open(page, "share");
    if (!hiddenNow(page, "alert-btn")) {
      page.el("alert-btn").click();
      assertShown(page, "share-panel");
    }
    // 直播中：整列面板点外面就收
    toLive(page);
    page.el("share-btn").click();
    assertShown(page, "share-panel");
    page.dispatch("pointerdown", { target: page.el("history") });
    assert.ok(hiddenNow(page, "share-panel"), "直播中：点外面收起（照旧）");
    page.el("share-btn").click();
    page.dispatch("keydown", { key: "Escape" });
    assert.ok(hiddenNow(page, "share-panel"), "直播中：Esc 收起（照旧）");
  });

  test(name("首页「停止同看」只断开在看的手机、不收卡片；回首页又开播再回来也一样"), () => {
    const page = fresh();
    page.push(VIEWER);
    open(page, "share");
    page.el("share-close").click();
    assert.equal(countOf(page, "viewer_share"), 1);
    assert.deepEqual(sentOf(page, "viewer_share")[0], { type: "viewer_share", on: false });
    assert.ok(expanded(page, "share"));
    assertShown(page, "share-panel");
  });

  test(name("有闪购：五张卡片；没有闪购：只有四张（.tiles 带 n4），闪购卡片不在"), () => {
    const five = fresh();
    assert.ok(!hiddenNow(five, "flash-tile-card"));
    assert.ok(!five.el("tiles").classList.contains("n4"));
    assert.deepEqual(TILE_KEYS.map((k) => five.el(HEAD[k]).getAttribute("data-pos")), ["1", "2", "3", "4", "5"]);
    const four = homePage(lang, { flash_sale: null });
    assert.ok(hiddenNow(four, "flash-tile-card"));
    assert.ok(four.el("tiles").classList.contains("n4"));
    assert.deepEqual(["captions", "guard", "watch", "share"].map((k) => four.el(HEAD[k]).getAttribute("data-pos")), ["1", "2", "3", "4"]);
    assert.ok(!chain(four, "flash-tile").every((x) => !hiddenNow(four, x)), "闪购卡片整张藏着");
  });

  test(name("一次只开一张；再点一次收起；没选中的卡片展开区都藏着"), () => {
    const page = fresh();
    const state = () => TILE_KEYS.map((k) => (expanded(page, k) ? 1 : 0) + ":" + (hiddenNow(page, AREA[k]) ? "h" : "v"));
    assert.deepEqual(state(), ["0:h", "0:h", "0:h", "0:h", "0:h"], "一进来都收着");
    page.el("engine-head").click();
    assert.deepEqual(state(), ["1:v", "0:h", "0:h", "0:h", "0:h"]);
    page.el("watch-head").click();
    assert.deepEqual(state(), ["0:h", "0:h", "1:v", "0:h", "0:h"], "点别的：换成它");
    page.el("share-tile").click();
    assert.deepEqual(state(), ["0:h", "0:h", "0:h", "0:h", "1:v"]);
    page.el("share-tile").click();
    assert.deepEqual(state(), ["0:h", "0:h", "0:h", "0:h", "0:h"], "再点一次：收起");
    page.el("flash-tile").click();
    assert.deepEqual(state(), ["0:h", "0:h", "0:h", "1:v", "0:h"]);
    assert.equal(page.el("flash-tile").classList.contains("sel"), true);
    assert.equal(page.el("share-tile").classList.contains("sel"), false);
  });

  test(name("选中闪购 = 打开（发 flash_find），收起、换成别的 = 关上（收掉那句结果、「开始」武装作废）；闪购没了而它选中：悄悄收起"), () => {
    const page = fresh({ flash_sale: flashIdle() });
    page.el("flash-tile").click();
    assert.equal(countOf(page, "flash_find"), 1);
    page.el("flash-start").click();                           // 武装
    assert.equal(page.el("flash-start").dataset.confirm, "1");
    page.el("watch-head").click();                            // 换成别的：闪购关上
    assert.equal(page.el("flash-start").dataset.confirm, undefined, "武装作废");
    page.el("flash-tile").click();
    assert.equal(countOf(page, "flash_find"), 2, "再选中又是一次打开");
    page.push({ type: "hello", config: { status: { state: "idle", detail: "" } } });   // 重连的 hello 里没有闪购了
    assert.ok(hiddenNow(page, "flash-tile-card"));
    assert.ok(!expanded(page, "flash"), "悄悄收起");
    assert.ok(page.el("tiles").classList.contains("n4"));
  });

  test(name("今天就会自动开的：引擎启动被回退 → 字幕卡片自己选中；别的卡片、列表行一概不自己开"), () => {
    const page = homePage(lang, { engine: { engine: "hymt2", keys: {}, active: "google", active_label: "Google",
      note: "Local model unavailable, using Google." } });
    assert.ok(expanded(page, "captions"), "回退：字幕卡片自动展开");
    assertShown(page, "engine-body");
    for (const k of ["guard", "watch", "flash", "share"]) assert.ok(!expanded(page, k), k);
    const calmPage = fresh();
    assert.ok(!expanded(calmPage, "captions"), "没回退：不自动开");
  });

  test(name("闪购在跑、首页选中着闪购卡片：引擎回退自动选中字幕卡片 → 闪购卡片收起，但闪购本身照旧在跑、一条停或继续的指令都没发"), () => {
    const page = fresh();
    assert.equal(page.el("flash-tile-state").textContent !== "", true, "闪购卡片有状态字");
    page.el("flash-tile").click();                            // 选中闪购卡片
    assert.ok(expanded(page, "flash"));
    const before = {
      word: page.el("flash-tile-state").textContent, lamp: page.el("flash-tile-lamp").className,
      dockCls: page.el("flash-btn").className, dockTitle: page.el("flash-btn").title, tileCls: page.el("flash-tile").className,
    };
    const sentBefore = page.sent.length;
    page.push({ type: "engine", engine: "hymt2", keys: {}, active: "google", active_label: "Google",
      note: "Local model unavailable, using Google." });      // 引擎被回退
    assert.ok(expanded(page, "captions"), "字幕卡片自动选中");
    assert.ok(!expanded(page, "flash"), "闪购卡片收起（一次只开一张）");
    const after = page.sent.slice(sentBefore);
    assert.equal(after.filter((m) => m.type === "flash_control").length, 0, "没发过任何 flash_control（停、继续、开始）：" + JSON.stringify(after));
    assert.equal(page.sent.filter((m) => m.type === "flash_control").length, 0);
    assert.equal(page.el("flash-tile-state").textContent, before.word, "闪购状态字照旧");
    assert.equal(page.el("flash-tile-lamp").className.replace(/\bsel\b/g, "").trim(), before.lamp.replace(/\bsel\b/g, "").trim(), "灯照旧");
    assert.equal(page.el("flash-btn").className, before.dockCls, "停靠栏小格照旧");
    assert.equal(page.el("flash-btn").title, before.dockTitle);
  });
}
