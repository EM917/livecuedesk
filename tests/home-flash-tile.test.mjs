// 首页闪购卡片「要处理时变黄」（web/app.js paintFlashChip 里的 paintTile）：关系到钱，一眼要看得出闪购在等人处理。
// 不点开卡片，只看卡片本身：
//   要处理的三种情形——① 有事等批准 ② 有商品停了（卡住）③ 点了不批准而暂停（paused_reason: user_interaction）——
//   卡片 #flash-tile 带 warn、卡片上的灯 #flash-tile-lamp 带 warn、卡片上的状态字 #flash-tile-state 和直播小格 #flash-btn 里的状态字
//   （#flash-chip-state）一模一样；
//   平静时（在跑、没事）三处都不带 warn；要处理的事处理完了，黄色要退掉。
// 页面是 node:vm 里真跑的 web/app.js，中文、英文两种界面各跑一遍。
import { test } from "node:test";
import assert from "node:assert/strict";
import { homePage, calm, SAMPLE, st, hiddenNow } from "./home-helpers.mjs";

const hasWarn = (page, id) => page.el(id).classList.contains("warn");
const snap = (page) => ({
  tile: hasWarn(page, "flash-tile"), lamp: hasWarn(page, "flash-tile-lamp"),
  word: page.el("flash-tile-state").textContent, dock: page.el("flash-chip-state").textContent,
});

const CASES = [
  { name: "有事等批准", flash: () => calm({ attention: ["paused"], paused_reason: "awaiting_approval", approvals_pending: 2 }) },
  { name: "有商品停了（卡住）", flash: () => st(), words: { zh: "已停止 1", en: "1 stopped" } },
  { name: "点了不批准而暂停（user_interaction）", flash: () => calm({ attention: ["paused"], paused_reason: "user_interaction" }) },
];

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";

  for (const c of CASES) {
    test(name("首页不点开卡片：" + c.name + " → 卡片、灯都黄，卡片上的字和小格上的字一样"), () => {
      const page = homePage(lang, { flash_sale: c.flash() });
      assert.ok(!hiddenNow(page, "flash-tile-card"), "闪购卡片露着");
      assert.equal(page.el("flash-tile").getAttribute("aria-expanded"), "false", "没有点开卡片");
      const s = snap(page);
      assert.ok(s.tile, "#flash-tile 带 warn");
      assert.ok(s.lamp, "#flash-tile-lamp 带 warn");
      assert.ok(s.word.length > 0, "状态字不是空的");
      assert.equal(s.word, s.dock, "卡片上的字和直播小格上的一样");
      if (c.words) assert.equal(s.word, c.words[lang]);
    });
  }

  test(name("平静（在跑、没事）：卡片和灯都不黄；有事时变黄、处理完退回"), () => {
    const page = homePage(lang, { flash_sale: calm() });
    let s = snap(page);
    assert.ok(!s.tile && !s.lamp, "平静：不带 warn");
    assert.ok(page.el("flash-tile-lamp").classList.contains("on"), "在跑是绿灯");
    assert.equal(s.word, s.dock);
    page.push(Object.assign({ type: "flash_sale" }, calm({ attention: ["paused"], paused_reason: "user_interaction" })));
    s = snap(page);
    assert.ok(s.tile && s.lamp, "推来要处理：变黄");
    assert.equal(s.word, s.dock);
    page.push(Object.assign({ type: "flash_sale" }, calm()));
    s = snap(page);
    assert.ok(!s.tile && !s.lamp, "处理完了：黄退掉");
    assert.equal(s.word, s.dock);
    page.push(Object.assign({ type: "flash_sale" }, st()));
    assert.ok(snap(page).tile, "有商品停了：又变黄");
  });

  test(name("没在跑、没事（未开始）：卡片不黄"), () => {
    const page = homePage(lang);   // 默认就是 flashIdle：没开始
    const s = snap(page);
    assert.ok(!s.tile && !s.lamp);
    assert.equal(s.word, s.dock);
  });
}
