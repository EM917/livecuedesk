// 确认框里点了「不批准」而暂停（paused_reason 是 user_interaction）时写「已暂停 / Paused」，不管有没有别的原因：
//   三处——直播时闪购面板的标题（#flash-state）、首页闪购卡片（#flash-tile-state）、1200 以上状态条 / 停靠栏的闪购小格
//   （#flash-chip-state）——都写「已暂停」，排在「已停止 N」「需处理」前面；小格里的数（#flash-chip-n）照旧是已停止几个；
//   展开后第一行「闪购助手　已暂停」（#flash-helper-row），名称下面写不会自动续开，详情写有一项没批准、点哪里恢复。
// 只换字：颜色照旧黄。要不要处理（flashNeedsAttention）、小格和卡片变色（warn）、顶栏按钮的 attn、标志上的总灯，判断一条不动——
// 暂停时后端把「商品停了超过 1 分钟」的计时清零，宁可多黄。下面每种情况都和「同样的状态、只是暂停原因换成验证码」逐项比颜色，
// 也和写死的值比（就是改之前的样子）。
// 不是因为不批准而暂停时（验证码、连续失败、等确认框、没暂停），照旧写「已停止 N」或「需处理」。
// 页面是 node:vm 里真跑的 web/app.js、web/flash.js，中文、英文两种界面各跑一遍。
import { test } from "node:test";
import assert from "node:assert/strict";
import { homePage, calm } from "./home-helpers.mjs";
import { helperOf, rowOf } from "./flash-fixtures.mjs";

const PAUSED = { zh: "已暂停", en: "Paused" };
const ATTN = { zh: "需处理", en: "Needs attention" };
const STOPPED = (n) => ({ zh: "已停止 " + n, en: n + " stopped" });
// 发布闸开着（homePage 默认 flash_start_enabled: true），浮层顶上有「继续」：详情是有「继续」的写法
const PAUSED_ROW = {
  zh: { value: "已暂停", sub: "暂停期间不会自动续开", detail: ["有一项批准被拒绝，闪购已暂停。", "点「继续」后恢复自动续开。"] },
  en: { value: "Paused", sub: "No automatic renewals while paused",
        detail: ["An approval was declined, so Flash Sale is paused.", "Click Resume to turn automatic renewals back on."] },
};
const said = (page) => { const h = helperOf(page); return { value: h.value, sub: h.sub, detail: h.detail }; };

/** 去掉样例里那个已停止的商品：只暂停、一个停着的都没有（改之前小格写「需处理」） */
const noStopped = (s) => { s.products = s.products.filter((p) => p.state !== "stopped"); return s; };
/** 样例里那个已停止的商品标成卡住（后端计满 60 秒以后的样子） */
const stuckOne = (s) => { s.products.find((p) => p.state === "stopped").stuck = true; return s; };

// 三种情况。twin 是同样的状态、只是暂停原因换成验证码（不是不批准）：要不要处理、颜色、数都该和它一模一样
const CASES = [
  { name: "只暂停（一个停着的商品都没有）", stopped: 0,
    make: (reason) => noStopped(calm({ attention: ["paused"], paused_reason: reason })) },
  { name: "暂停加有商品停了（卡住）", stopped: 1,
    make: (reason) => stuckOne(calm({ attention: ["paused", "stuck"], paused_reason: reason, stuck_count: 1 })) },
  { name: "暂停加有等批准的", stopped: 1,
    make: (reason) => calm({ attention: ["paused"], paused_reason: reason, approvals_pending: 2 }) },
];
// 两种页面：直播中（面板在停靠栏里）、首页（待机）
const MODES = [{ name: "直播时", live: true }, { name: "首页", live: false }];

const text = (page, id) => page.el(id).textContent;
const cls = (page, id) => page.el(id).className;

/** 所有和颜色、要不要处理有关的：这些在「已暂停」和「验证码暂停」之间、改前改后都必须一样 */
function colors(page) {
  return {
    panelTone: page.el("flash-state").getAttribute("data-tone"),   // 面板标题的颜色（tone）
    btnTone: page.el("flash-btn").getAttribute("data-tone"),       // 小格的颜色
    btnAttn: page.el("flash-btn").classList.contains("attn"),      // 小格要处理（flashButtonState 的 attn）
    lamp: cls(page, "flash-lamp"),                                 // 面板标题行的灯
    tileWarn: page.el("flash-tile").classList.contains("warn"),    // 首页卡片变黄
    tileLamp: cls(page, "flash-tile-lamp"),                        // 首页卡片的灯
    master: page.el("strip-mark").getAttribute("class"),           // 标志上的总灯
    helperTone: helperOf(page).tone,                               // 「闪购助手」那一行的灯
  };
}
/** 改之前（和改之后）三种情况的颜色：都是要处理、黄；总灯不看闪购（直播中绿、待机空心） */
const EXPECTED_COLORS = (live) => ({
  panelTone: "attn", btnTone: "attn", btnAttn: true, lamp: "lamp warn",
  tileWarn: true, tileLamp: "lamp warn", master: live ? "mark on" : "mark idle", helperTone: "warn",
});

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";

  for (const mode of MODES) {
    const open = (state) => homePage(lang, { flash_sale: state }, { live: mode.live });

    for (const c of CASES) {
      test(name(mode.name + "·" + c.name + "：面板标题写「已暂停」"), () => {
        const page = open(c.make("user_interaction"));
        assert.equal(text(page, "flash-state"), PAUSED[lang], "面板标题（#flash-state）");
        assert.ok(page.el("flash-btn").title.endsWith(" · " + PAUSED[lang]), "顶栏小格的 title 跟着标题写：" + page.el("flash-btn").title);
      });

      test(name(mode.name + "·" + c.name + "：首页卡片写「已暂停」"), () => {
        const page = open(c.make("user_interaction"));
        assert.equal(text(page, "flash-tile-state"), PAUSED[lang], "首页卡片（#flash-tile-state）");
      });

      test(name(mode.name + "·" + c.name + "：1200 以上的小格写「已暂停」，小格里的数照旧"), () => {
        const page = open(c.make("user_interaction"));
        assert.equal(text(page, "flash-chip-state"), PAUSED[lang], "小格上的字（#flash-chip-state）");
        // 数照旧：已停止几个（860–1199 宽时露出来的那个数），和验证码暂停时一样
        const twin = open(c.make("captcha"));
        assert.equal(text(page, "flash-chip-n"), c.stopped ? String(c.stopped) : "", "小格里的数（#flash-chip-n）");
        assert.equal(page.el("flash-chip-n").classList.contains("hidden"), !c.stopped, "没有数时数藏着、有数时露着");
        assert.equal(text(page, "flash-chip-n"), text(twin, "flash-chip-n"), "数和验证码暂停时一样");
        assert.equal(cls(page, "flash-chip-n"), cls(twin, "flash-chip-n"));
      });

      test(name(mode.name + "·" + c.name + "：颜色、总灯、要不要处理和改之前一样（只换字）"), () => {
        const page = open(c.make("user_interaction"));
        const twin = open(c.make("captcha"));
        assert.deepEqual(colors(page), EXPECTED_COLORS(mode.live), "写死的改前颜色");
        assert.deepEqual(colors(page), colors(twin), "和验证码暂停（不是不批准）逐项一样");
      });

      test(name(mode.name + "·" + c.name + "：展开后第一行写已暂停、不会自动续开，详情写有一项没批准"), () => {
        const page = open(c.make("user_interaction"));
        assert.deepEqual(said(page), PAUSED_ROW[lang], "「闪购助手」那一行");
        assert.ok(!page.el("flash-detail").children.some((el) => rowOf(el).value === PAUSED[lang]), "其余几行里不重复");
      });
    }

    test(name(mode.name + "：不是因为不批准而暂停时，三处照旧写「已停止 N」或「需处理」，面板标题写「需处理」"), () => {
      for (const reason of ["captcha", "error", "awaiting_approval"]) {
        for (const c of CASES) {
          const page = open(c.make(reason));
          const words = c.stopped ? STOPPED(c.stopped)[lang] : ATTN[lang];
          const where = reason + " · " + c.name;
          assert.equal(text(page, "flash-state"), ATTN[lang], "面板标题：" + where);
          assert.equal(text(page, "flash-tile-state"), words, "首页卡片：" + where);
          assert.equal(text(page, "flash-chip-state"), words, "小格：" + where);
          assert.notDeepEqual(helperOf(page).detail, PAUSED_ROW[lang].detail, "详情不是不批准那两句：" + where);
        }
      }
      // 没暂停、有商品卡住：照旧
      const stuck = open(stuckOne(calm({ attention: ["stuck"], stuck_count: 1 })));
      assert.deepEqual([text(stuck, "flash-state"), text(stuck, "flash-tile-state"), text(stuck, "flash-chip-state")],
                       [ATTN[lang], STOPPED(1)[lang], STOPPED(1)[lang]], "没暂停、有商品卡住");
    });

    test(name(mode.name + "：后端没算要处理时不变黄、也不写「已暂停」（判断不动）"), () => {
      const page = open(calm({ attention: [], paused_reason: "user_interaction" }));
      assert.notEqual(page.el("flash-state").getAttribute("data-tone"), "attn");
      assert.ok(!page.el("flash-tile").classList.contains("warn"));
      for (const id of ["flash-state", "flash-tile-state", "flash-chip-state"]) assert.notEqual(text(page, id), PAUSED[lang], id);
    });
  }

  test(name("陈旧、页面也要处理时，第一行照样写已暂停；陈旧和页面各另起一行"), () => {
    const stale = calm({ attention: ["stale", "page", "paused"], paused_reason: "user_interaction", stale: true,
                         updated_ms: Date.UTC(2026, 9, 27, 21, 36, 7), page: "login_required" });
    const page = homePage(lang, { flash_sale: stale }, { live: true });
    assert.deepEqual(said(page), PAUSED_ROW[lang]);
    const rest = page.el("flash-detail").children.map((el) => [rowOf(el).name, rowOf(el).value]);
    const ROWS = { zh: [["状态更新", "已停止"], ["商品后台", "未登录"]], en: [["Status updates", "Stopped"], ["LIVE Manager", "Signed out"]] };
    assert.deepEqual(rest, ROWS[lang], "陈旧、登录页都还列着");
    assert.ok(page.el("flash-detail").children.every((el) => rowOf(el).tone === "warn"), "其余几行照旧黄");
    for (const id of ["flash-state", "flash-tile-state", "flash-chip-state"]) assert.equal(text(page, id), PAUSED[lang], id);
    // 验证码暂停：第一行同样写已暂停，但没有不批准那两句；陈旧、页面、验证码各一行
    const other = homePage(lang, { flash_sale: Object.assign({}, stale, { paused_reason: "captcha" }) }, { live: true });
    assert.deepEqual(said(other), { value: PAUSED[lang], sub: PAUSED_ROW[lang].sub, detail: [] });
    assert.deepEqual(other.el("flash-detail").children.map((el) => [rowOf(el).name, rowOf(el).value]),
                     [...ROWS[lang], [ROWS[lang][1][0], lang === "en" ? "CAPTCHA required" : "需要验证码"]]);
  });
}
