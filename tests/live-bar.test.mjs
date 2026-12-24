// 底部大字幕的翻译状态、「约 N 秒前」，页脚不画统计消息，字幕字号滑块（2026-10-15）。
//
// 页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs），中文、英文两种界面各跑一遍：
//   0. 待译停留（专家审查 U1，用户 10-22 定的「等译文到了再一起换」）：新的一句还在翻译时大字幕停在上一句，
//      译文到了、或者确定没有译文了再整句换上；等满 4 秒还没结局就照以前的样子先放原文；
//   1. 大字幕下面的角标：译文没到、没译成的每一种结局都留着原文，并且和历史卡片上是同一句话；
//   2. 「约 N 秒前」：按这一段音频结束的时刻（ts − e2e_ms）算，超过 15 秒才出现，每秒涨一次，
//      新的一句重置，缺 e2e_ms 就不写；健康的直播（上屏 2～3 秒、下一句八九秒后来）这一行始终不出现；
//   3. 页脚：延迟统计行 2026-10-15 删了，stats 消息照收不画、也不报错；
//   4. 滑块：一个值带大字幕、历史卡片、弹幕栏三处；松手存进服务端，localStorage 只是退路；
//   5. 条高（专家审查 U1，2026-10-22）：条子最少「两行大字 + 两行小字」高、贴底排、长句不截断（样式表）；
//      条子最高由字幕区的弹性列封顶（取景框先缩、历史再让），超出时在条内滚动、停在最底下（#125 审查，样式表）。
//      直播画面换新布局后不再量条高、页脚高：以前写进 --live-bar-h / --foot-h、两栏底部按它留白的做法没了，
//      这几条改钉「来一句字幕不量任何几何量、不写这两个变量」（页面），和「两栏底部不再按条高留白」（样式表）。
//      假 DOM 没有版面：getBoundingClientRect 由测试给；真排版的逐句量法在 b1-livebar 的验证记录里。
// 纯函数（角标取字、年龄文案、字号比例）在 tests/live-ui.test.mjs / live-ui.en.test.mjs。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadDesktop, hello, caption, web, T, FakeEl } from "./desktop-page.mjs";
import { runDesktop } from "./desktop-dom.mjs";

// live-ui.js 在浏览器里是全局函数，Node 里 require（它自己会去 require i18n.js）
const pureModule = () => createRequire(import.meta.url)("../web/live-ui.js");

const TEXT = {
  zh: {
    pending: "翻译中", failed: "翻译失败", refused: "接口拒答", refusedTitle: "翻译接口拒答，显示原文。",
    notTranslation: "译文无效", dropped: "翻译已跳过",
    sec: (n) => n + " 秒前", min: (n) => n + " 分钟前",
    lagTitle: "自本句声音结束起计算。",
  },
  en: {
    pending: "Translating…", failed: "Translation failed", refused: "Refused by API",
    refusedTitle: "The translation API returned a refusal. Showing the original text.",
    notTranslation: "Invalid translation", dropped: "Translation skipped",
    sec: (n) => n + " sec ago", min: (n) => n + " min ago",
    lagTitle: "Counted from the end of this line’s audio.",
  },
};
const CJK = /[　-〿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;

const hiddenOf = (page, id) => page.el(id).classList.contains("hidden");
// 大字幕此刻的样子：大字、小字（隐藏时是 null）、角标（隐藏时是 null）、滞后（隐藏时是 null）
function bar(page) {
  const shown = (id) => (hiddenOf(page, id) ? null : page.el(id).textContent);
  return {
    big: page.el("live-translated").textContent, small: shown("live-original"),
    chip: shown("live-state"), lag: shown("live-lag"), meta: !hiddenOf(page, "live-meta"),
  };
}
const cardChips = (page) => page.el("history").querySelectorAll(".state-chip").map((c) => c.textContent);
// 待译停留：还在翻译的一句最多等这么久才上大字幕（web/app.js 的 LIVE_HOLD_MS）。下面「角标」「滞后」那些用例要的是
// 「这一句已经在大字幕上了」，用 onBar 放上去——走的是等满 4 秒、照以前的样子先放原文的那条路
const HOLD_MS = 4000;
const onBar = (page, msg) => { page.push(msg); page.fire(HOLD_MS); };
const cardTrans = (page) => page.el("history").querySelectorAll(".trans").map((c) => c.textContent)[0];

for (const lang of ["zh", "en"]) {
  const X = TEXT[lang];
  const L = (name) => name + "（" + lang + "）";

  // ---- 0. 待译停留 ----------------------------------------------------------------------------
  // 用户 10-22 定的「等译文到了再一起换」：新的一句还在翻译时大字幕停在上一句，有了结局再整句换上；
  // 等满 HOLD_MS 还没结局就照以前的样子先放原文。卡片（字幕记录）不受影响，照常先出原文、「翻译中」

  // 大字幕上先摆好一句译好了的（上一句）
  const settled = (page, id, es, zh) => {
    page.push(caption(id, es));
    page.push({ type: "caption_update", id, translated: zh, translate_state: "ok", quality: 1 });
  };

  test(L("待译停留：等满 4 秒还没结局，照以前的样子先放原文（不画角标）；译文后到再就地换成译文"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    settled(page, 1, "hola", "你好");
    page.push(caption(2, "esto tarda mucho"));
    page.advance(3999);
    assert.equal(bar(page).big, "你好", "还没到 4 秒：停在上一句");
    page.fire(HOLD_MS);
    // 12-16 起：先放的原文大字是灰的（.pending），下面小字写「翻译中」（界面文字，不算正文），不画角标
    assert.deepEqual([bar(page).big, bar(page).small, bar(page).chip], ["esto tarda mucho", X.pending, null]);
    assert.ok(page.el("live-translated").classList.contains("pending"), "先放原文：大字灰");
    assert.ok(!page.el("live-original").classList.contains("i18n-data"), "「翻译中」是界面文字，照样要查");
    page.push({ type: "caption_update", id: 2, translated: "这个要很久", translate_state: "ok", quality: 1 });
    assert.deepEqual([bar(page).big, bar(page).small], ["这个要很久", "esto tarda mucho"]);
    assert.ok(!page.el("live-translated").classList.contains("pending"), "译文到了：大字不再是灰的");
    assert.ok(page.el("live-original").classList.contains("i18n-data"), "小字换回原文：是正文");
  });

  test(L("待译停留：没译成的结局一到就整句换上——原文大字 + 角标，和卡片上同一句；不等 4 秒"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    settled(page, 1, "hola", "你好");
    page.push(caption(2, "no se oye bien"));
    page.push({ type: "caption_update", id: 2, translated: null, translate_state: "failed", refused: true });
    assert.deepEqual([bar(page).big, bar(page).small, bar(page).chip], ["no se oye bien", null, X.refused]);
    assert.ok(page.el("live-state").classList.contains("fail"));
    assert.deepEqual(cardChips(page), ["", X.refused]);
    assert.equal(page.el("live-state").title, X.refusedTitle, "悬停说显示的是原文");
    assert.deepEqual(page.el("history").querySelectorAll(".state-chip").map((c) => c.title || ""), ["", X.refusedTitle]);
    page.fire(HOLD_MS);                                                  // 已经换上了：4 秒到点什么都不做
    assert.deepEqual([bar(page).big, bar(page).chip], ["no se oye bien", X.refused]);
    page.push(caption(3, "otra"));
    page.push({ type: "caption_update", id: 3, translated: null, translate_state: "dropped" });
    assert.deepEqual([bar(page).big, bar(page).chip], ["otra", X.dropped], "积压跳过也是结局");
  });

  test(L("待译停留：等待中又来一句，改等新的那句；前一句的译文后到不上大字幕（卡片上照常有）"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    settled(page, 1, "hola", "你好");
    page.push(caption(2, "primera parte"));
    page.push(caption(3, "segunda parte"));
    page.push({ type: "caption_update", id: 2, translated: "第一部分", translate_state: "ok", quality: 1 });
    assert.equal(bar(page).big, "你好", "第 2 句已经被第 3 句顶掉：它的译文不上大字幕");
    assert.equal(page.el("history").querySelectorAll(".trans").map((c) => c.textContent)[1], "第一部分");
    page.push({ type: "caption_update", id: 3, translated: "第二部分", translate_state: "ok", quality: 1 });
    assert.deepEqual([bar(page).big, bar(page).small], ["第二部分", "segunda parte"]);
    page.fire(HOLD_MS);                                                  // 第 2、3 句排过的计时器：都不再动大字幕
    assert.equal(bar(page).big, "第二部分");
  });

  // 审查意见（b1-livebar 第 1 轮）：以前每来一句就重数 4 秒，句子间隔一直短于 4 秒、译文又都慢于间隔时
  // （识别积压后一串句子集中到达），大字幕会一直停在旧句（假页面里推 10 句、间隔 3 秒，30 秒后还是第一句）
  test(L("待译停留：改等新句时截止时刻沿用这一轮最早那次，不重新数 4 秒——句子一直比译文快时大字幕至少每 4 秒换一次"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    settled(page, 1, "hola", "你好");
    page.push(caption(2, "uno"));
    page.advance(3000);
    page.push(caption(3, "dos"));                                        // 3 秒后又来一句，译文都还没到
    page.fire(HOLD_MS);
    assert.equal(bar(page).big, "你好", "没有为第 3 句重新排一个 4 秒的计时器");
    page.advance(1000);
    page.fire(1000);                                                     // 第 2 句到达后满 4 秒
    assert.deepEqual([bar(page).big, bar(page).small], ["dos", X.pending], "到点放的是还在等的那一句（最新的）");
    page.advance(2000);
    page.push(caption(4, "tres"));                                       // 新的一轮：从第 4 句重新数
    page.push({ type: "caption_update", id: 3, translated: "二", translate_state: "ok", quality: 1 });
    assert.deepEqual([bar(page).big, bar(page).small], ["二", "dos"], "大字幕上的那一句译文后到，照常就地换");
    page.advance(3000);
    page.push(caption(5, "cuatro"));
    page.fire(HOLD_MS);
    assert.equal(bar(page).big, "二");
    page.advance(1000);
    page.fire(1000);
    assert.deepEqual([bar(page).big, bar(page).small], ["cuatro", X.pending]);
    page.push({ type: "caption_update", id: 4, translated: "三", translate_state: "ok", quality: 1 });
    assert.equal(bar(page).big, "cuatro", "被顶掉的第 4 句：译文后到也不上大字幕");
  });

  test(L("待译停留：只带 strong_state 的重译进度消息不是结局，接着等；跟上一句有关的消息照常改上一句"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    settled(page, 1, "hola", "你好");
    page.push(caption(2, "espera"));
    page.push({ type: "caption_update", id: 2, strong_state: "pending" });
    assert.equal(bar(page).big, "你好");
    page.push({ type: "caption_update", id: 1, translated: "您好", translate_state: "ok", quality: 2, strong_state: "ok" });
    assert.deepEqual([bar(page).big, bar(page).small], ["您好", "hola"], "上一句的重译照常就地换");
    page.push({ type: "caption_update", id: 2, translated: "等等", translate_state: "ok", quality: 1 });
    assert.deepEqual([bar(page).big, bar(page).small], ["等等", "espera"]);
  });

  test(L("待译停留：不用翻译的（skipped）、一到就带着结局的、回放里带 restore 的，都直接上，不等"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push(caption(1, "buenas noches", { translate_state: "skipped", target_lang: "es" }));
    assert.equal(bar(page).big, "buenas noches");
    page.push(caption(2, "ya traducida", { translated: "已经译好", translate_state: "ok" }));
    assert.deepEqual([bar(page).big, bar(page).small], ["已经译好", "ya traducida"]);
    page.push(caption(3, "en espera"));
    page.push(caption(4, "ultima", { replay: true, restore: true }));    // 重连回放：断线前屏幕上就是它
    assert.deepEqual([bar(page).big, bar(page).small], ["ultima", X.pending], "restore 那句还在翻译：同样先灰、写「翻译中」");
    page.fire(HOLD_MS);                                                  // 第 3 句的等待已经被 restore 取代
    assert.equal(bar(page).big, "ultima");
  });

  test(L("待译停留：清空字幕、换场、回首页、重连的 hello 都把在等的那句忘掉——4 秒到点也不把大字幕放出来"), () => {
    const page = loadDesktop({ lang });
    const reset = [
      () => { page.el("clear-btn").click(); page.el("clear-btn").click(); },   // 两段式确认（V3）：第二次才清
      () => page.push({ type: "session_break", ts: T + 1 }),
      () => page.push({ type: "status", state: "idle", detail: "" }),
      () => hello(page),
    ];
    for (const action of reset) {
      hello(page);
      page.push(caption(1, "pendiente"));
      action();
      page.fire(HOLD_MS);
      assert.ok(hiddenOf(page, "live-bar"), String(action));
      assert.equal(bar(page).big, "", String(action));
    }
  });

  test(L("待译停留：「约 N 秒前」按这一句到达页面的时刻算，不按换上大字幕的时刻（消息不带 ts 时）"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    const noTs = caption(1, "atrasada", { e2e_ms: 20000 });
    delete noTs.ts;
    page.push(noTs);
    page.advance(3000);                                                  // 等译文等了 3 秒
    page.push({ type: "caption_update", id: 1, translated: "晚了", translate_state: "ok", quality: 1 });
    assert.equal(bar(page).lag, X.sec(23), "到达时已经落后 20 秒，又等了 3 秒");
  });

  // ---- 1. 翻译状态角标 ----------------------------------------------------------------------

  // 以前这条钉的是「译文还在路上时大字幕先放原文」：每句先闪一下西语、约 0.9 秒后跳成中文（专家审查 U1）。
  // 用户 10-22 定了「等译文到了再一起换」，这里改钉新的样子
  test(L("大字幕：译文还在路上时不换句——停在上一句（第一句之前就空着），卡片上照常是「翻译中」；译文到了整句一起换上"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push(caption(1, "hola a todas"));
    assert.ok(hiddenOf(page, "live-bar"), "第一句：大字幕先不放西语");
    assert.equal(cardTrans(page), X.pending, "历史卡片上有「翻译中」");

    page.push({ type: "caption_update", id: 1, translated: "大家好", translate_state: "ok", quality: 1 });
    assert.deepEqual([bar(page).big, bar(page).small, bar(page).chip], ["大家好", "hola a todas", null]);

    page.push(caption(2, "y ahora la crema"));
    assert.deepEqual([bar(page).big, bar(page).small, bar(page).chip], ["大家好", "hola a todas", null],
                     "新的一句还在翻译：大字幕停在上一句，中文和西语都不动");
    page.push({ type: "caption_update", id: 2, translated: "现在是面霜", translate_state: "ok", quality: 1 });
    assert.deepEqual([bar(page).big, bar(page).small, bar(page).chip], ["现在是面霜", "y ahora la crema", null]);
  });

  const ENDINGS = [
    ["failed", { translate_state: "failed" }, X.failed],
    ["refused", { translate_state: "failed", refused: true }, X.refused],
    ["not_translation", { translate_state: "failed", not_translation: true }, X.notTranslation],
    ["dropped", { translate_state: "dropped" }, X.dropped],
  ];
  for (const [name, update, chip] of ENDINGS) {
    test(L("大字幕：" + name + " 的结局留着原文，下面的角标和历史卡片上是同一句话"), () => {
      const page = loadDesktop({ lang });
      hello(page);
      page.push(caption(1, "no se oye bien"));
      page.push(Object.assign({ type: "caption_update", id: 1, translated: null }, update));
      const now = bar(page);
      assert.deepEqual([now.big, now.small, now.chip], ["no se oye bien", null, chip]);
      assert.deepEqual(cardChips(page), [chip], "和历史卡片上是同一句");
      assert.equal(page.el("live-state").classList.contains("fail"), name !== "dropped",
                   "没译成画成红色，被积压跳过的是中性");
    });
  }

  test(L("大字幕：一开始就带结局的字幕（回放里的最后一条）直接画角标"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push(caption(1, "no se oye", { translate_state: "failed", refused: true, replay: true, restore: true }));
    assert.deepEqual([bar(page).big, bar(page).chip], ["no se oye", X.refused]);
  });

  test(L("大字幕：不用翻译的字幕（skipped）没有角标；译文到了之后再来一次重译，角标仍是空的"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push(caption(1, "buenas noches", { translate_state: "skipped", target_lang: "es" }));
    assert.deepEqual([bar(page).big, bar(page).chip], ["buenas noches", null]);
    page.push(caption(2, "hola"));
    page.push({ type: "caption_update", id: 2, translated: "你好", translate_state: "ok", quality: 1 });
    page.push({ type: "caption_update", id: 2, strong_state: "pending" });
    page.push({ type: "caption_update", id: 2, translated: "您好", translate_state: "ok", quality: 2, strong_state: "ok" });
    assert.deepEqual([bar(page).big, bar(page).small, bar(page).chip], ["您好", "hola", null]);
  });

  test(L("大字幕：重译的进度消息（只带 strong_state）不动角标；重译又被拒答，角标保留"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push(caption(1, "x"));
    page.push({ type: "caption_update", id: 1, translated: null, translate_state: "failed", refused: true });
    assert.equal(bar(page).chip, X.refused);
    page.push({ type: "caption_update", id: 1, strong_state: "pending" });
    assert.equal(bar(page).chip, X.refused, "进度消息不带 translate_state，没有话可说");
    page.push({ type: "caption_update", id: 1, translated: null, translate_state: "failed", refused: true,
                quality: 2, strong_state: "failed" });
    assert.equal(bar(page).chip, X.refused);
    assert.deepEqual(cardChips(page), [X.refused]);
  });

  test(L("大字幕：角标跟的是大字幕上的那一句，另一句的消息不改它"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    onBar(page, caption(1, "primera"));
    onBar(page, caption(2, "segunda"));
    page.push({ type: "caption_update", id: 1, translated: null, translate_state: "failed" });   // 旧的一句
    assert.deepEqual([bar(page).big, bar(page).chip], ["segunda", null]);
    assert.deepEqual(cardChips(page), [X.failed, ""]);
    page.push({ type: "caption_update", id: 2, translated: null, translate_state: "failed" });
    assert.equal(bar(page).chip, X.failed);
    onBar(page, caption(3, "tercera"));                                                           // 新的一句：角标重新来过
    assert.equal(bar(page).chip, null);
  });

  test(L("角标是界面文字：不带 i18n-data（要查漏翻），中文界面不夹英文、英文界面没有汉字"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    onBar(page, caption(1, "x"));
    for (const id of ["live-state", "live-lag", "live-meta"]) {
      assert.ok(!page.el(id).classList.contains("i18n-data"), id);
      assert.equal(page.el(id).getAttribute("translate"), null, id);
    }
    for (const [, update] of ENDINGS) {
      page.push(Object.assign({ type: "caption_update", id: 1, translated: null }, update));
      const text = page.el("live-state").textContent + " " + page.el("live-lag").textContent;
      if (lang === "en") assert.ok(!CJK.test(text), text);
    }
    assert.equal(page.el("live-lag").title, X.lagTitle);
  });

  // ---- 2. 「约 N 秒前」 ---------------------------------------------------------------------
  // 默认的 caption() 是健康的一句：音频结束后 2.3 秒上屏（e2e_ms 2300）。LATE 是上屏时就已经落后很多的一句。
  const LATE = { e2e_ms: 20000 };

  test(L("滞后：健康的直播里始终不出现——上屏 2.3 秒，下一句 8～10 秒后才来，整个周期都低于 15 秒"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    onBar(page, caption(1, "hola", { ts: T, e2e_ms: 2300 }));
    assert.deepEqual([bar(page).lag, bar(page).meta], [null, false], "刚上屏：没有数字，也没有空着的一行");
    for (const ms of [2000, 3000, 3000, 2000, 1000, 1000]) {            // 累计 12 秒，音频结束后 14.3 秒
      page.advance(ms);
      page.tick(1000);
      assert.equal(bar(page).lag, null, "已经 " + (page.now() / 1000 - T + 2.3) + " 秒");
    }
    onBar(page, caption(2, "adiós", { ts: T + 12, e2e_ms: 2500 }));        // 下一句来了
    assert.deepEqual([bar(page).lag, bar(page).meta], [null, false]);
  });

  test(L("滞后：从这一段音频结束算起，满 15 秒才出现，之后每秒涨一次，一分钟以上改写分钟"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    onBar(page, caption(1, "hola", { ts: T, e2e_ms: 2300 }));              // 音频在 2.3 秒前结束
    page.advance(12699);                                                // 14.999 秒
    page.tick(1000);
    assert.equal(bar(page).lag, null, "差 1 毫秒不写");
    page.advance(1);                                                    // 15.0 秒
    page.tick(1000);
    assert.deepEqual([bar(page).lag, bar(page).meta], [X.sec(15), true]);
    page.advance(4000);
    page.tick(1000);
    assert.equal(bar(page).lag, X.sec(19));
    page.advance(46000);                                                // 65 秒
    page.tick(1000);
    assert.equal(bar(page).lag, X.min(1));
    page.advance(60000);                                                // 125 秒
    page.tick(1000);
    assert.equal(bar(page).lag, X.min(2));
  });

  test(L("滞后：积压时一上屏就写——这一句上屏的时候已经比平常老得多"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    onBar(page, caption(1, "atrasado", LATE));
    assert.deepEqual([bar(page).lag, bar(page).meta], [X.sec(20), true]);
    onBar(page, caption(2, "al día", { e2e_ms: 2400 }));                  // 追上了：新的一句，数字收起来
    assert.deepEqual([bar(page).lag, bar(page).meta], [null, false]);
  });

  test(L("滞后：不依赖 segment_ms——老版本、新版本服务端算出来一样（只看 ts 和 e2e_ms）"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    onBar(page, caption(1, "sin segmento", LATE));
    assert.equal(bar(page).lag, X.sec(20));
    onBar(page, caption(2, "con segmento", Object.assign({ segment_ms: 7000 }, LATE)));
    assert.equal(bar(page).lag, X.sec(20), "带了也不多算一个片段");
  });

  test(L("滞后：译文回来不重置它（它算的是这一句的声音什么时候结束的）；新的一句才重置"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    onBar(page, caption(1, "hola", { ts: T, e2e_ms: 2000 }));
    page.advance(14000);                                                // 音频结束后 16 秒
    page.push({ type: "caption_update", id: 1, translated: "你好", translate_state: "ok", quality: 1 });
    page.tick(1000);
    assert.equal(bar(page).lag, X.sec(16));
    page.advance(6000);
    onBar(page, caption(2, "adiós", { ts: T + 20, e2e_ms: 2400 }));       // 下一句，正常
    assert.deepEqual([bar(page).lag, bar(page).meta], [null, false], "新的一句：重新从 2.4 秒数起，低于 15 秒不写");
  });

  test(L("滞后：本机时钟拨回（负数）和离谱的大数不写，同样的数据再老 20 秒就写"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    onBar(page, caption(1, "no", { ts: T + 100, e2e_ms: 400 }));         // ts 在「未来」
    assert.deepEqual([bar(page).lag, bar(page).meta], [null, false], "负数不写，整行也收起来");
    onBar(page, caption(2, "ok", { ts: T - 8 * 3600, e2e_ms: 400 }));    // 8 小时前
    assert.equal(bar(page).lag, null);
    onBar(page, caption(3, "sí", { ts: T - 20, e2e_ms: 400 }));          // 同样的字段，只是 20 秒前
    assert.equal(bar(page).lag, X.sec(20));
  });

  test(L("滞后：服务端没给 e2e（演示模式、老版本）就不写，不拿残缺的数冒充"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    const demo = caption(1, "demo line");
    delete demo.e2e_ms;
    page.push(demo);
    assert.deepEqual([bar(page).lag, bar(page).meta], [null, false]);
    onBar(page, caption(2, "sin e2e", { ts: T - 60, e2e_ms: undefined }));
    assert.equal(bar(page).lag, null, "再老也不写：没有 e2e 就不知道音频什么时候结束");
    onBar(page, caption(3, "nulo", { ts: T - 60, e2e_ms: null }));
    assert.equal(bar(page).lag, null, "null 不当 0");
    onBar(page, caption(4, "completo", { ts: T - 60, e2e_ms: 2300 }));
    assert.equal(bar(page).lag, X.min(1), "62 秒前");
  });

  test(L("滞后：和角标同在一行；只有一样也行；整行没内容时收起"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    onBar(page, caption(1, "no se oye", LATE));
    assert.deepEqual(bar(page), { big: "no se oye", small: X.pending, chip: null, lag: X.sec(20), meta: true }, "只有滞后");
    page.push({ type: "caption_update", id: 1, translated: null, translate_state: "failed", refused: true });
    assert.deepEqual(bar(page), { big: "no se oye", small: null, chip: X.refused, lag: X.sec(20), meta: true }, "角标 + 滞后");
    assert.ok(!page.el("live-translated").classList.contains("pending"), "确定没有译文了：大字不再是灰的，「翻译中」收起");
    page.push({ type: "caption_update", id: 1, translated: "听不清", translate_state: "ok", quality: 2 });
    assert.deepEqual([bar(page).chip, bar(page).lag, bar(page).meta], [null, X.sec(20), true]);
    onBar(page, caption(2, "sin datos"));
    assert.deepEqual([bar(page).chip, bar(page).lag, bar(page).meta], [null, null, false], "什么都没有：整行收起");
    onBar(page, caption(3, "falla", { translate_state: "failed" }));
    assert.deepEqual([bar(page).chip, bar(page).lag, bar(page).meta], [X.failed, null, true], "只有角标（这一句不老）");
  });

  test(L("滞后：断线重连后的 restore 那一句也算，按它自己的 ts；回放里别的句子不动大字幕"), () => {
    const page = loadDesktop({ lang, startMs: (T + 30) * 1000 });
    hello(page);
    page.push(caption(1, "vieja", { replay: true }));
    assert.equal(bar(page).big, "", "普通回放不画大字幕");
    page.push(caption(2, "ultima", { replay: true, restore: true, ts: T }));
    assert.deepEqual([bar(page).big, bar(page).lag], ["ultima", X.sec(32)]);   // 30 + 2.3
    const fresh = loadDesktop({ lang, startMs: (T + 5) * 1000 });
    hello(fresh);
    fresh.push(caption(2, "reciente", { replay: true, restore: true, ts: T }));
    assert.equal(bar(fresh).lag, null, "刚断开几秒就重连：7.3 秒，不写");
  });

  test(L("滞后：清空字幕、换场、回到首页，角标和滞后一起收掉，不留给下一句"), () => {
    const page = loadDesktop({ lang });
    const fresh = () => {
      hello(page);
      page.push(caption(1, "hola", Object.assign({ translate_state: "failed" }, LATE)));
      assert.ok(bar(page).meta && bar(page).lag && bar(page).chip);
    };
    fresh();
    page.el("clear-btn").click();
    page.el("clear-btn").click();                                      // 两段式确认（V3）：第二次才清
    assert.deepEqual([bar(page).chip, bar(page).lag, bar(page).meta], [null, null, false]);
    assert.ok(hiddenOf(page, "live-bar"));
    page.tick(1000);                                                    // 大字幕没了，计时器不能把它写回来
    assert.equal(bar(page).lag, null);

    fresh();
    page.push({ type: "session_break", ts: T + 1 });
    assert.deepEqual([bar(page).chip, bar(page).lag, bar(page).meta], [null, null, false]);

    fresh();
    page.push({ type: "status", state: "idle", detail: "" });
    assert.deepEqual([bar(page).chip, bar(page).lag, bar(page).meta], [null, null, false]);
    assert.ok(hiddenOf(page, "live-bar"));
  });

  test(L("手机页不带这一行：滞后和角标只在电脑页"), () => {
    assert.doesNotMatch(web("viewer.js") + web("viewer.html"), /live-lag|live-state|segment_ms/);
  });

  // ---- 3. 页脚 -----------------------------------------------------------------------------

  test(L("页脚：没有延迟统计行（2026-10-15 删了），统计消息照收不画，也不报错"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push({ type: "stats", asr: { p50: 1100 }, translate: { p50: 2000 }, segment: { p50: 800 },
                detect_worst: { p50: 1900, p95: 3400 }, caption_wait: { p50: 4200, p95: 7100, n: 20 },
                audio_backlog_sec: 5, audio_segments_dropped: 2, asr_overruns: 1 });
    assert.ok(!page.el("stats-line"));
  });

  // ---- 4. 字幕字号滑块 ----------------------------------------------------------------------

  test(L("滑块：没调过、服务端也没记过，页面一个 CSS 变量都不设，也不往服务端发"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    assert.deepEqual(page.cssVars, {});
    assert.deepEqual(page.sent.filter((m) => m.type === "set_caption_size"), []);
    assert.equal(page.el("font-size").value, 34, "滑块停在样式表里的默认值");
  });

  test(L("滑块：拖动即时改大字幕、历史卡片、弹幕栏三处的变量；松手才存服务端和 localStorage 退路"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    const slider = page.el("font-size");
    slider.value = "51";
    slider.fire("input");
    assert.deepEqual(page.cssVars, { "--sub-size": "51px", "--cap-scale": "1.5" });
    assert.equal(page.store.get("subFontSize"), "51");
    assert.deepEqual(page.sent.filter((m) => m.type === "set_caption_size"), [], "拖动中不写 settings.json");
    slider.fire("change");
    assert.deepEqual(page.sent.filter((m) => m.type === "set_caption_size"), [{ type: "set_caption_size", value: 51 }]);
  });

  test(L("滑块：服务端记着的字号是正本，盖过 localStorage（端口漂移后本机是空的或旧的）"), () => {
    const page = loadDesktop({ lang, stored: { subFontSize: "30" } });
    assert.deepEqual(page.cssVars, { "--sub-size": "30px", "--cap-scale": "0.882" }, "hello 之前先用本机记的，不闪默认");
    hello(page, { caption_size: 50 });
    assert.equal(page.el("font-size").value, 50);
    assert.deepEqual(page.cssVars, { "--sub-size": "50px", "--cap-scale": "1.471" });
    assert.equal(page.store.get("subFontSize"), "50");
    assert.deepEqual(page.sent.filter((m) => m.type === "set_caption_size"), [], "服务端有记录就不回发");

    const moved = loadDesktop({ lang });                                 // 换了端口：localStorage 是空的
    hello(moved, { caption_size: 44 });
    assert.deepEqual(moved.cssVars, { "--sub-size": "44px", "--cap-scale": "1.294" });
  });

  test(L("滑块：服务端没记过而本机记着（旧版本只存 localStorage），交给服务端存起来"), () => {
    const page = loadDesktop({ lang, stored: { subFontSize: "38" } });
    hello(page);
    assert.deepEqual(page.sent.filter((m) => m.type === "set_caption_size"), [{ type: "set_caption_size", value: 38 }]);
    assert.equal(page.el("font-size").value, 38);
  });

  test(L("滑块：来路不明的值（越界、非数字）不当字号"), () => {
    for (const bad of [9000, 3, "big", true, null]) {
      const page = loadDesktop({ lang });
      hello(page, { caption_size: bad });
      assert.deepEqual(page.cssVars, {}, String(bad));
      assert.deepEqual(page.sent.filter((m) => m.type === "set_caption_size"), [], String(bad));
    }
    const dirty = loadDesktop({ lang, stored: { subFontSize: "huge" } });
    assert.deepEqual(dirty.cssVars, {});
  });

  test(L("滑块：另一个窗口调了字号，这一页没动过滑块就跟上；动过之后以这一页为准"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    page.push({ type: "config", caption_size: 56 });
    assert.deepEqual([page.el("font-size").value, page.cssVars["--sub-size"]], [56, "56px"]);
    page.push({ type: "config", target_lang: "en" });                    // 别的 config 广播不带字号：不动
    assert.equal(page.cssVars["--sub-size"], "56px");
    page.el("font-size").value = "40";
    page.el("font-size").fire("input");
    page.push({ type: "config", caption_size: 24 });
    assert.deepEqual([page.el("font-size").value, page.cssVars["--sub-size"]], ["40", "40px"]);
  });

  test(L("滑块：松手时连接断着，重连后的 hello 补发这一页的字号，不被服务端的旧值盖回去"), () => {
    const page = loadDesktop({ lang });
    hello(page, { caption_size: 30 });
    page.disconnect();
    page.el("font-size").value = "46";
    page.el("font-size").fire("input");
    page.el("font-size").fire("change");
    assert.deepEqual(page.sent.filter((m) => m.type === "set_caption_size"), [], "断着发不出去");
    page.connect();
    hello(page, { caption_size: 30 });
    assert.deepEqual(page.sent.filter((m) => m.type === "set_caption_size"), [{ type: "set_caption_size", value: 46 }]);
    assert.deepEqual([page.el("font-size").value, page.cssVars["--sub-size"]], ["46", "46px"]);
    hello(page, { caption_size: 46 });                                    // 补发成功之后不再重复发
    assert.equal(page.sent.filter((m) => m.type === "set_caption_size").length, 1);
  });

  // ---- 5. 条高：不再量（直播画面换新布局） --------------------------------------------------------
  // 以前（上一版）：页面量大字幕条的高度写进 --live-bar-h，两栏的底部留白按它算；页脚长高时写 --foot-h。
  // 现在条子是取景框（#live-frame）里的弹性子项，不盖在两栏上，两栏底部不留白，页脚是整页那一列的最后一项：
  // 来一句字幕不量任何几何量，也就不写这两个变量。下面三条把旧的三条（写 / 清 / 拖滑块重量）换成「一次都不量不写」。

  // 记下页面往 <html> 上写 --live-bar-h / --foot-h 的每一次，并数条子、取景框、页脚被量了几次（getBoundingClientRect）
  function noMeasure(page, barHeight) {
    const box = { writes: [], measured: 0 };
    const set = page.root.style.setProperty;
    page.root.style.setProperty = (k, v) => { if (k === "--live-bar-h" || k === "--foot-h") box.writes.push([k, v]); set(k, v); };
    const rect = () => { box.measured++; return { top: 710 - barHeight, bottom: 710, left: 0, right: 1000, width: 1000, height: barHeight }; };
    page.el("live-bar").getBoundingClientRect = rect;
    page.el("live-frame").getBoundingClientRect = rect;
    return box;
  }

  test(L("条高：大字幕出来、换成长句、每秒的「约 N 秒前」重画，都不量条子的高度、不写 --live-bar-h（以前量完向上取整写进去）"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    const box = noMeasure(page, 165.8);
    page.push(caption(1, "hola a todas"));
    page.push({ type: "caption_update", id: 1, translated: "大家好", translate_state: "ok", quality: 1 });
    assert.ok(!hiddenOf(page, "live-bar"), "大字幕照常出来");
    assert.equal(bar(page).big, "大家好");
    page.push(caption(2, "segunda"));
    page.push({ type: "caption_update", id: 2, translated: "第二句", translate_state: "ok", quality: 1 });
    for (let i = 0; i < 3; i++) page.tick(1000);
    onBar(page, caption(3, "una frase larguísima"));
    onBar(page, caption(4, "corta"));
    assert.deepEqual(box.writes, [], "一次都不写");
    assert.equal(box.measured, 0, "条子和取景框一次都不量");
    assert.ok(!("--live-bar-h" in page.cssVars) && !("--foot-h" in page.cssVars));
  });

  // 以前条子收起时要把 --live-bar-h 清掉（上一场最后一句超长，回首页后两栏底下会多出一大段空白）。现在没有变量可清、
  // 两栏底下也没有留白：收起（清空字幕、换场、回首页）时只管条子自己藏起来，什么变量都不碰
  test(L("条高：条子收起（清空字幕、换场、回首页）只是藏起来，不碰任何高度变量；下一句出来照样显示、也不量"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    const box = noMeasure(page, 624.6);
    onBar(page, caption(1, "hola"));
    assert.ok(!hiddenOf(page, "live-bar"));
    page.el("clear-btn").click();
    page.el("clear-btn").click();                                      // 两段式确认（V3）：第二次才清
    page.push(caption(2, "otra"));
    page.push({ type: "session_break", ts: T + 1 });
    page.push({ type: "status", state: "idle", detail: "" });
    assert.ok(hiddenOf(page, "live-bar"), "回首页：条子藏起来");
    hello(page);
    onBar(page, caption(3, "otra vez"));
    assert.ok(!hiddenOf(page, "live-bar"), "下一场第一句：重新显示");
    for (const reset of [() => page.push({ type: "session_break", ts: T + 2 }),
                         () => page.push({ type: "status", state: "idle", detail: "" })]) {
      hello(page);
      onBar(page, caption(4, "y otra"));
      reset();
    }
    assert.deepEqual(box.writes, []);
    assert.equal(box.measured, 0);
  });

  // 以前拖滑块要重新量条高、两栏贴底看的人跟着再贴一次（留白变了）。现在拖滑块只改字号变量 --sub-size：条子变高变矮由
  // 弹性列自己让，两栏贴底靠 #history / #comment-list 上的 ResizeObserver（下面「app.js」那条钉住；node 里没有 ResizeObserver，量不出来）
  test(L("条高：拖字号滑块只改 --sub-size，不量条高、不写 --live-bar-h；也不手动去拽两栏的滚动位置"), () => {
    const page = loadDesktop({ lang });
    hello(page);
    const box = noMeasure(page, 165.8);
    onBar(page, caption(1, "hola"));
    const hist = page.el("history"), cmts = page.el("comment-list");
    for (const el of [hist, cmts]) Object.assign(el, { scrollHeight: 2000, clientHeight: 500, scrollTop: 1500 });
    for (const v of ["48", "50", "34"]) {
      page.el("font-size").value = v;
      page.el("font-size").fire("input");
      assert.equal(page.cssVars["--sub-size"], v + "px");
    }
    assert.deepEqual(box.writes, []);
    assert.equal(box.measured, 0);
    assert.deepEqual([hist.scrollTop, cmts.scrollTop], [1500, 1500], "滑块不手动重贴底：变高变矮由 ResizeObserver 管");
  });

  // ---- 6. 页脚长高：不再量（#143 审查的做法没了） ------------------------------------------------
  // 以前：760 宽、英文约 260 字的提示折成 3 行（54px），条子 bottom 写死 22px，页脚多出来的 32px 盖住条子最下面一行，
  // 所以页面量页脚高度写进 --foot-h，条子和两栏的留白跟着让。现在页脚是整页那一列的最后一项（不再 fixed），长高时上面的
  // .body 自己让，没有谁被盖住，也就不量不写。页脚「提示」那一行本身（.noting 类、到点收回）照旧
  test(L("页脚：显示长提示、到点收回，只切 .noting，不量页脚、不写 --foot-h；两栏的滚动位置不被页面手动拽"), () => {
    const page = loadDesktop({ lang });
    hello(page, { version: "1.2.3" });
    const foot = { height: 22, writes: [], measured: 0 };
    const set = page.root.style.setProperty;
    page.root.style.setProperty = (k, v) => { if (k === "--foot-h" || k === "--live-bar-h") foot.writes.push(v); set(k, v); };
    // 假页面不建树：给版本号挂上页脚这个父元素（真页面里 #app-version 就在 .copyright 里），由测试报出高度
    const footer = new FakeEl("div");
    footer.className = "copyright";
    footer.appendChild(page.el("app-version"));
    footer.getBoundingClientRect = () => {
      foot.measured++;
      return { top: 760 - foot.height, bottom: 760, left: 0, right: 760, width: 760, height: foot.height };
    };
    onBar(page, caption(1, "hola"));
    const hist = page.el("history");
    Object.assign(hist, { scrollHeight: 2000, clientHeight: 500, scrollTop: 1500 });
    page.push({ type: "notice", text: "short" });
    assert.ok(page.el("app-version").classList.contains("noting"));
    page.fire(10000);
    foot.height = 53.6;                                                  // 长提示折成三行
    hist.scrollHeight = 2032;
    page.push({ type: "notice", text: "x".repeat(260) });
    assert.ok(page.el("app-version").classList.contains("noting"), "提示照常显示");
    assert.equal(hist.scrollTop, 1500, "页面不手动重贴底：页脚长高时两栏自己变矮，由 ResizeObserver 管");
    foot.height = 22;
    page.fire(12000);
    assert.ok(!page.el("app-version").classList.contains("noting"), "到点收回");
    assert.deepEqual(foot.writes, [], "--foot-h 一次都不写");
    assert.equal(foot.measured, 0, "页脚一次都不量");
    assert.ok(!("--foot-h" in page.cssVars));
  });
}

// ---- 两段式确认（confirmTwice，专家审查 V3）：点了确认之后，武装时排下的复原定时器要撤掉 -------------------
// #137 核对时记下：reset() 里那句 clearTimeout 删掉，现有用例照样全绿。漏撤的后果：点两下清空之后马上又点一下
// （重新武装），上一次武装时排下的 6 秒复原到点照样触发，新的这一次没等满自己的 6 秒就被复原，第二下落空。
// 假页面的定时器不分先后（fire 按时长一次全触发），这里换成按到期时刻排队的时钟，才分得出是哪一个先到
function clockedPage(lang) {
  const page = runDesktop(lang);
  let now = 0;
  const queue = [];
  page.sandbox.setTimeout = (fn, ms) => { queue.push({ fn, at: now + (ms || 0) }); return queue.length; };
  page.sandbox.clearTimeout = (id) => { if (queue[id - 1]) queue[id - 1].fn = null; };
  const runTo = (t) => {
    for (;;) {
      const due = queue.filter((q) => q.fn && q.at <= t).sort((x, y) => x.at - y.at)[0];
      if (!due) break;
      now = due.at;
      const fn = due.fn;
      due.fn = null;
      fn();
    }
    now = t;
  };
  return { page, runTo };
}
for (const [lang, armed, idle] of [["zh", "确认清空", "清空字幕"], ["en", "Clear?", "Clear"]]) {
  test("两段式确认（" + lang + "）：确认清空之后马上再武装，新的一次照样等满自己的 6 秒，不被上一次的复原定时器提前复原", () => {
    const { page, runTo } = clockedPage(lang);
    page.push({ type: "hello", config: { status: { state: "live", detail: "" },
                                         room_url: "https://www.tiktok.com/@luna_demo/live" } });
    const btn = page.el("clear-btn");
    btn.click();                                     // t=0 武装，复原排在 6000
    assert.equal(btn.textContent, armed);
    runTo(1000);
    btn.click();                                     // t=1000 确认：清空，按钮复原，6000 那个复原要撤掉
    assert.equal(btn.textContent, idle);
    runTo(2000);
    btn.click();                                     // t=2000 重新武装，复原排在 8000
    assert.equal(btn.textContent, armed);
    runTo(6500);
    assert.equal(btn.textContent, armed, "上一次武装的复原（6000）不该触发：这一次要到 8000 才复原");
    runTo(8000);
    assert.equal(btn.textContent, idle, "到点复原");
  });
}

// ---- 滑块带动卡片和弹幕：样式表（语言无关） ----------------------------------------------------

const css = web("style.css");
const ruleBody = (selector) => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = css.match(new RegExp("\\n" + esc + " \\{([^}]*)\\}"));
  assert.ok(m, "style.css 里找不到规则 " + selector);
  return m[1];
};
const rootVar = (name) => {
  const m = css.match(new RegExp("\\n  " + name.replace(/-/g, "\\-") + ": ([^;]+);"));
  assert.ok(m, ":root 里找不到 " + name);
  return m[1].trim();
};
// 把 font-size 的值算成 px：calc(<数>px * var(--cap-scale)) 或 calc(var(--fs-x) * var(--cap-scale))；scale 由调用方给
function fontPx(selector, scale) {
  const m = ruleBody(selector).match(/font-size:\s*([^;]+);/);
  assert.ok(m, selector + " 没有 font-size");
  const value = m[1].trim();
  const times = value.match(/^calc\((.+?) \* var\(--cap-scale\)\)$/);
  assert.ok(times, selector + " 的字号不跟 --cap-scale：" + value);
  const base = times[1].match(/^var\((--[\w-]+)\)$/) ? rootVar(times[1].slice(4, -1)) : times[1];
  const px = base.match(/^([\d.]+)px$/);
  assert.ok(px, selector + " 的基准不是 px：" + base);
  return Number(px[1]) * scale;
}
// 没调过滑块时的字号（--cap-scale = 1）。12-16 起历史字幕、弹幕照设计稿放大一号：卡片译文 17 → 19、原文 13 → 14、
// 「翻译中」14 → 15，弹幕原文 12 → 13（弹幕译文设计稿也是 15，不动）。滑块照旧按比例带
const TODAY = {
  ".cap .orig": 14, ".cap .trans": 19, ".cap .trans.pending": 15,
  ".cmt-zh": 15, ".cmt-zh.pending": 13, ".cmt-orig": 13,
};

test("样式表：--cap-scale 默认是 1，卡片和弹幕的字号逐个等于今天的固定值（没调过滑块的人看不出变化）", () => {
  assert.equal(rootVar("--cap-scale"), "1");
  for (const [selector, px] of Object.entries(TODAY)) assert.equal(fontPx(selector, 1), px, selector);
});

test("样式表：滑块的值按比例带动历史卡片和弹幕栏（译文、原文、占位提示都跟着）", () => {
  const { captionSizeVars } = pureModule();
  for (const size of [29, 34, 40, 51, 60]) {
    const scale = Number(captionSizeVars(size)["--cap-scale"]);
    assert.equal(scale, Math.round(Math.min(1.75, Math.max(0.85, size / 34)) * 1000) / 1000);
    for (const [selector, px] of Object.entries(TODAY)) {
      assert.ok(Math.abs(fontPx(selector, scale) - px * scale) < 1e-9, selector + " @" + size);
    }
  }
  // 往大调：34 → 51 是 1.5 倍，卡片译文 19px → 28.5px
  assert.equal(fontPx(".cap .trans", Number(captionSizeVars(51)["--cap-scale"])), 28.5);
  // 往小调到底也不小于 85%：19px 的译文最小 16.15px，13px 的弹幕原文最小 11.05px
  assert.ok(Math.abs(fontPx(".cap .trans", Number(captionSizeVars(20)["--cap-scale"])) - 16.15) < 1e-9);
  assert.ok(Math.abs(fontPx(".cmt-orig", Number(captionSizeVars(20)["--cap-scale"])) - 11.05) < 1e-9);
});

test("样式表：大字幕下面的一行说明（角标、滞后）字号固定，不跟滑块走", () => {
  for (const selector of [".live-state", ".live-lag"]) {
    assert.doesNotMatch(ruleBody(selector), /cap-scale|sub-size/, selector);
  }
});

test("样式表：「翻译中」占位提示不再用 --label-3（约 2:1），提到 --label-2 的档", () => {
  // --text-dim 是 --label-2 的别名，两个都指到 --text-2（界面换新配色后）
  assert.equal(rootVar("--text-dim"), "var(--text-2)");
  assert.equal(rootVar("--label-2"), "var(--text-2)");
  for (const selector of [".cap .trans.pending", ".cmt-zh.pending", ".alert-zh.pending"]) {
    const color = ruleBody(selector).match(/color:\s*var\((--[\w-]+)\)/);
    assert.ok(color, selector);
    assert.ok(["--text-dim", "--label-2"].includes(color[1]), selector + " 用了 " + color[1]);
  }
});

// ---- 5. 条高稳定（专家审查 U1）：样式表 ----------------------------------------------------------

const decls = (selector) => {
  const out = {};
  for (const part of ruleBody(selector).replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
};
// 把 calc 里的 var(--x) 换成数，算出 px（只认 + 和 *，样式表里就这么写的）
function calcPx(expr, vars) {
  const m = /^calc\((.+)\)$/.exec(expr.trim());
  assert.ok(m, "不是 calc：" + expr);
  return m[1].split(" + ").reduce((sum, term) => sum + term.split(" * ").reduce((prod, f) => {
    f = f.trim();
    const v = /^var\((--[\w-]+)(?:,\s*([\d.]+)px)?\)$/.exec(f);
    if (v) return prod * (v[1] in vars ? vars[v[1]] : Number(v[2]));
    const px = /^([\d.]+)(px)?$/.exec(f);
    assert.ok(px, "认不出的一项：" + f);
    return prod * Number(px[1]);
  }, 1), 0);
}

test("样式表：大字幕条最少有「两行大字 + 两行小字」那么高，内容贴着底边排（一到两行的句子条高不变）", () => {
  const bar = decls(".live-bar");
  const big = decls(".live-translated");
  const small = decls(".live-original");
  // 贴着底边排：以前写 column + flex-end；封顶以后（见下面「条子封顶」）改成 column-reverse + flex-start——
  // 没超出时排出来一样（从底边往上排），超出时滚动的原点在底边，停在最底下，开头那几行还滚得到
  // （column + flex-end 超出的部分落在上沿外面，滚不到）
  assert.deepEqual([bar.display, bar["flex-direction"], bar["justify-content"]], ["flex", "column-reverse", "flex-start"]);
  // 左右留白交给取景框（.live-frame 的 margin / padding），条子自己只留上下 14（换新布局前是 14px 24px 14px）
  assert.equal(bar.padding, "14px 0 14px");
  assert.equal(big["line-height"], "1.35");
  assert.equal(small["line-height"], "1.4", "小字的行高写死，最小高度才算得准");
  assert.equal(small["font-size"], "calc(var(--sub-size) * 0.42)");
  assert.equal(small["margin-top"], "4px");
  for (const size of [26, 32, 34, 48, 60]) {
    // 上下内边距 28 + 以前上边框按 1px（Chrome 一倍屏把 0.5px 画成 1px；现在没有上边框了，这 1px 留着当余量，式子不降）+ 小字的 margin-top 4 + 余量 1
    const want = size * 1.35 * 2 + size * 0.42 * 1.4 * 2 + 28 + 1 + 4 + 1;
    const got = calcPx(bar["min-height"], { "--sub-size": size });
    assert.ok(Math.abs(got - want) < 0.01, "字号 " + size + "：" + got + " ≠ " + want);
  }
});

test("样式表：超长句不截断（D13）——大字幕、大字、小字都不限行数、不藏溢出", () => {
  for (const selector of [".live-translated", ".live-original"]) {
    const body = ruleBody(selector).replace(/\/\*[\s\S]*?\*\//g, "");
    // overflow-wrap 管的是在哪儿折行，不藏东西；别的 overflow 一律不许
    assert.doesNotMatch(body, /line-clamp|max-height|overflow(-[xy])?\s*:|text-overflow/, selector);
    // 条子是封了顶的滚动容器（overflow-x 的计算值也跟着成了 auto）：一长串断不开的字符（网址之类）要在条内
    // 折行，否则会在条子里横向滚动、后半截看不见（b2-contrast 审查；WKWebView 和无头 Chrome 实测横向溢出
    // 1441–5086px → 0，普通句子的条顶、条高逐像素不变）
    assert.equal(decls(selector)["overflow-wrap"], "anywhere", selector);
  }
  // 条子本身封了顶（#125 审查，见下一条），但超出的部分是滚出来看，不是藏起来：只许 overflow-y: auto
  const bar = decls(".live-bar");
  assert.doesNotMatch(ruleBody(".live-bar").replace(/\/\*[\s\S]*?\*\//g, ""), /line-clamp|text-overflow|overflow:\s*(hidden|clip)/);
  assert.equal(bar["overflow-y"], "auto");
  assert.ok(!("overflow" in bar) && !("overflow-x" in bar), "只开竖向滚动");
});

test("样式表：条子封顶（#125 审查）——超出时条内滚动并停在最底下；封顶改由字幕区的弹性列管，字号 26–60 当前字幕都整句在框里", () => {
  const bar = decls(".live-bar");
  // 以前：条子 fixed 贴在页面底（bottom: var(--foot-h, 22px)），最高 = 窗口高 − 底部署名 − 顶栏 − 8px，靠 --topbar-room 算。
  // 现在：条子是取景框里的弹性子项（relative、flex 0 1 auto），没有 bottom、没有 max-height，高度由弹性列封顶：
  //   .stage 竖排弹性列 → .history-wrap（flex 1 1 20vh, min-height 0）+ .live-frame（flex 0 1000 auto，min-height = 抬头 22 + 上下留白 20 + 条子最小高度）；
  //   放不下时取景框先缩（缩得比历史快一千倍），缩到能整个放下条子的最小高度为止，再不够才轮到历史让出它的 20vh。
  assert.equal(bar.position, "relative", "不再 fixed");
  assert.ok(!("bottom" in bar) && !("left" in bar) && !("right" in bar), "不再贴着页面底、不再按页脚高度挪");
  assert.equal(bar["max-height"], "none", "封顶交给弹性列");
  assert.equal(bar.flex, "0 1 auto", "条子是取景框里能被压缩的弹性子项");
  assert.deepEqual([decls(".stage").display, decls(".stage")["flex-direction"]], ["flex", "column"]);
  assert.equal(decls(".history-wrap").flex, "1 1 20vh");
  assert.equal(decls(".history-wrap")["min-height"], "0");
  const frame = decls(".live-frame");
  assert.equal(frame.flex, "0 1000 auto", "取景框缩得比历史快得多");
  assert.deepEqual([frame.display, frame["flex-direction"]], ["flex", "column"]);
  // 取景框的最小高度 = 框里抬头占的那半截（22 / 2）+ 下留白 10 + 条子的最小高度：字号 26–60 都一样（缩到最小时当前字幕也整句在框里，
  // 框底下不多留白）。复查后第 1 轮：以前多算了 21（抬头整 22 + 上下留白 20）
  assert.equal(frame["--frame-head-h"], "22px");
  assert.equal(frame["--frame-pad-b"], "10px");
  assert.equal(frame["--frame-chrome"], "calc(var(--frame-head-h) / 2 + var(--frame-pad-b))");
  assert.equal(frame.padding, "0 28px var(--frame-pad-b)");
  assert.equal(decls(".frame-head").margin, "calc(var(--frame-head-h) / -2) -28px 0 0", "抬头上一半坐在框的上沿外面");
  for (const size of [26, 34, 48, 60]) {
    const vars = { "--sub-size": size, "--frame-chrome": 22 / 2 + 10 };
    const want = 21 + calcPx(bar["min-height"], vars);
    const got = calcPx(frame["min-height"], vars);
    assert.ok(Math.abs(got - want) < 0.01, "字号 " + size + "：取景框最小高度 " + got + " ≠ " + want);
  }
  // 框本身也不许被挤出字幕区（复查 M1）：空间是负数时字幕区从顶上让（标题行、历史先被裁），框底一直贴着字幕区的底
  assert.equal(decls(".stage")["justify-content"], "flex-end");
  assert.equal(decls(".stage").overflow, "hidden");
  // 12-16 起：「弹幕开着、窗口 ≥1000px 时最少三行（4.05）」那条删了（停靠栏宽度固定，那条的前提没了，取景框里短句上面空一大截）。
  // 条子、取景框各只剩平时那一条最小高度（两行大字 + 一行原文），弹幕开不开都一样；也不再有任何按弹幕栏开合改条子的规则
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(noComments, /4\.05/, "三行那条的式子不在了");
  assert.doesNotMatch(noComments, /:has\(#comment-panel[^{]*\{[^}]*min-height/, "没有按弹幕栏开合改最小高度的规则");
  assert.equal((noComments.match(/(^|[,}\s])\.live-bar\s*\{[^}]*min-height/g) || []).length, 1, ".live-bar 的最小高度只有平时那一条");
  assert.equal((noComments.match(/(^|[,}\s])\.live-frame\s*\{[^}]*min-height/g) || []).length, 1, ".live-frame 的最小高度只有平时那一条");
  // 停在最底下：column-reverse 的滚动原点在底边。三块用 order 排回原来的上下顺序（大字、小字、角标），
  // 和 index.html 里的文档顺序一致（读屏照文档顺序念，看到的也是这个顺序）
  assert.equal(bar["overflow-y"], "auto");
  assert.equal(bar["flex-direction"], "column-reverse");
  // 关掉滚动锚定（b2-contrast 审查）：不关时 macOS 的系统 WebKit（真 app 用的 WKWebView）在条子停在离底 1px
  // （scrollTop −1，条高带小数时常见）时按离顶边的距离保持位置，同一句变长、译文到达、下一句长句换上来后
  // scrollTop 跳到 −322 ～ −779，句子结尾和角标被推到条子下沿外面；关掉后按离底边的距离保持，一直贴底。
  // 无头 Chrome 关不关都贴底，所以这条只能靠样式表钉住
  assert.equal(bar["overflow-anchor"], "none", "条子里不做滚动锚定，换句、变长后仍停在最底下");
  const order = (sel) => Number(decls(sel).order);
  assert.ok(order(".live-translated") > order(".live-original") && order(".live-original") > order(".live-meta"),
    "column-reverse 从底边往上排：order 小的在下面");
  const html = web("index.html").replace(/<!--[\s\S]*?-->/g, "");
  const footer = /<footer id="live-bar"[\s\S]*?<\/footer>/.exec(html)[0];
  const at = (id) => footer.indexOf('id="' + id + '"');
  assert.ok(at("live-translated") < at("live-original") && at("live-original") < at("live-meta"), "文档顺序：大字、小字、角标");
  assert.equal((footer.match(/<div id=/g) || []).length, 3, "条子里只有这三块（多了要给它也排 order）");
  assert.ok(html.indexOf('id="live-frame"') < html.indexOf('<footer id="live-bar"'), "条子在取景框里面");
});

test("样式表：字幕区和弹幕栏的底部不再按大字幕的高度留白（也不按页脚高度），不再写死 204px；整个样式表不再有这两个变量", () => {
  // 以前：.history / .comment-list 的 padding-bottom = calc(var(--live-bar-h, 204px) + var(--foot-h, 22px) + 8px)，
  // 大字幕条 fixed 盖在两栏下面，要按它的实测高度让出一块。现在条子在取景框里正常排，不盖两栏，底部留白就是普通的一小截。
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(bare, /\b204px\b/, "注释之外不再有写死的 204px");
  assert.doesNotMatch(bare, /--live-bar-h/, "没人再写这个变量，样式表里也不再读它");
  // --foot-h 没人写了（12-16 起那条「≥1000px 弹幕栏开着」的 min() 也删了）：整个样式表（注释之外）一处都不剩
  assert.doesNotMatch(bare, /--foot-h/, "没人再写这个变量，样式表里也不再读它");
  for (const selector of [".history", ".comment-list", ".live-bar", ".live-frame", ".history-wrap", ".stage"]) {
    assert.doesNotMatch(ruleBody(selector).replace(/\/\*[\s\S]*?\*\//g, ""), /--foot-h|--live-bar-h/, selector);
  }
  assert.equal(decls(".history").padding, "4px 24px 16px", "历史：底部就是普通的 16px");
  assert.equal(decls(".comment-list").padding, "0 14px 8px", "弹幕列表：底部就是普通的 8px");
  assert.doesNotMatch(bare, /body\.live \.history|\.history \{ padding: 4px 12px calc/, "窄屏那条按条高留白的 .history 也没了");
  // 首页：页脚是整页那一列的最后一项（不再 fixed），长高时上面的 .body 自己让。
  // 直播画面另有 body:not(.home) 的规则（平时 display:none；有提示时 fixed 叠在取景框下面，不占版面也不把画面顶动，
  // 细节在 tests/live-layout.test.mjs），那边的 fixed 不靠 bottom 跟着页脚高度挪：bottom 写死 3px
  const foot = decls(".copyright");
  assert.ok(foot.position !== "fixed" && !("bottom" in foot), "首页的页脚不 fixed");
  assert.equal(foot.flex, "none");
  assert.equal(decls(".body")["min-height"], "0");
  assert.match(ruleBody("body:not(.home) .copyright:not(.noting)"), /display: none;/, "直播画面平时不显示页脚");
  const liveFoot = decls("body:not(.home) .copyright.noting");
  assert.equal(liveFoot.position, "fixed", "直播画面有提示时叠着");
  assert.equal(liveFoot.bottom, "3px");
});

// #143 审查：页脚显示一句长提示时长高，以前大字幕条 bottom 写死 22px，页脚多出来的几行盖住条子最下面一行，
// 所以页面量页脚高度写 --foot-h。换新布局后页脚是整页一列的最后一项，条子也不盖在两栏上：量和写都拿掉了，
// 改成「两栏自己变矮时正贴底看的人再贴一次底」（#history、#comment-list 上各一个 ResizeObserver）。这两条钉页面怎么写
test("app.js：不再有量页脚、量大字幕条的函数，也不写 --foot-h / --live-bar-h", () => {
  const src = web("app.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
  for (const gone of ["syncFootHeight", "syncLiveBarHeight", "forgetLiveBarHeight", "liveBarChanged", "jumpBottomPx", "--foot-h", "--live-bar-h", "liveBarObserver"]) {
    assert.ok(!src.includes(gone), "app.js 里不该再有 " + gone);
  }
  assert.doesNotMatch(src, /new ResizeObserver\(function \(\) \{ sync(Foot|LiveBar)Height\(\); \}\)/);
  assert.doesNotMatch(src, /\.observe\((copyrightEl|liveBar)\)/, "页脚、大字幕条上不挂观察器");
  assert.doesNotMatch(src, /window\.addEventListener\("resize", (liveBarChanged|syncLiveBarHeight)/);
});

test("app.js：两栏自己变矮时用 ResizeObserver 补贴底——只在正跟随着、页面可见时；没有 ResizeObserver 的环境照常走 2 秒兜底", () => {
  const src = web("app.js");
  assert.match(src, /if \(typeof ResizeObserver === "function"\) \{\s*new ResizeObserver\(function \(\) \{ if \(following && !document\.hidden\) scrollToBottomNow\(\); \}\)\.observe\(historyEl\);\s*new ResizeObserver\(function \(\) \{ if \(commentFollowing && !document\.hidden\) commentsToBottomNow\(\); \}\)\.observe\(commentList\);/);
  assert.match(src, /if \(needsResync\(historyEl, following\)\) scrollToBottomNow\(\);\s*if \(needsResync\(commentList, commentFollowing\)\) commentsToBottomNow\(\);/, "2 秒兜底照旧");
  const html = web("index.html").replace(/<!--[\s\S]*?-->/g, "");
  assert.match(html, /<div class="copyright">[^<]*(<a [^>]*>[^<]*<\/a>)?<span id="app-version"/, "页脚还是 #app-version 的父元素");
});
