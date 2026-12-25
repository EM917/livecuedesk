// 首页新结构的「最怕」第 2 条：点开始没反应，或者输错地址时看不到提示。
//   1. 点「开始」（和回车、最近直播间的 chip）发出 start 消息，带着框里的地址；
//   2. 输错地址：#room-input-error 不藏、在取景框（#field-frame）里，写的是那句提示，输入框带 aria-invalid；不发 start；
//      空的只聚焦输入框、不报错；改正以后提示收掉；
//   3. 看不到的原因里常见的两条：后台断线（页面写断线那句、不发）、连接中「开始」置灰。
// 页面是 node:vm 里真跑的 web/app.js（tests/desktop-page.mjs），中文、英文两种界面各跑一遍。
import { test } from "node:test";
import assert from "node:assert/strict";
import { homePage, ROOM, sentOf, chain, assertShown, hiddenNow, press } from "./home-helpers.mjs";

const BAD = { zh: ["无法识别链接或用户名", "@用户名见主播主页，昵称不可用。"],
              en: ["Link or username not recognized", "The @username is on the streamer’s profile. Display names don’t work."] };

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";

  test(name("点「开始」：发 start，带着框里的地址、主播语言、品牌；取景框里的按钮看得见"), () => {
    const page = homePage(lang);
    assertShown(page, "start-btn");
    assert.ok(chain(page, "start-btn").includes("field-frame"));
    page.el("room-input").value = ROOM;
    page.el("start-btn").click();
    const starts = sentOf(page, "start");
    assert.equal(starts.length, 1, "点一下发一条");
    assert.equal(starts[0].url, ROOM);
    assert.equal(starts[0].alerts, false);
    assert.ok(hiddenNow(page, "room-input-error"), "认得出：没有错误提示");
  });

  test(name("回车、最近直播间的 chip 也走同一条开始"), () => {
    const page = homePage(lang);
    page.el("room-input").value = ROOM;
    press(page, "room-input", "Enter");
    assert.equal(sentOf(page, "start").length, 1);
    page.el("recent-list").querySelectorAll(".recent-chip")[1].click();
    assert.equal(sentOf(page, "start").length, 2);
    assert.match(sentOf(page, "start")[1].url, /tienda_demo/);
  });

  test(name("输错地址：提示露出来、在取景框里、写的是那句；输入框 aria-invalid；不发 start"), () => {
    const page = homePage(lang);
    assert.ok(hiddenNow(page, "room-input-error"), "一进来没有提示");
    page.el("room-input").value = "luna demo 昵称?!";
    page.el("start-btn").click();
    assert.equal(sentOf(page, "start").length, 0, "输错了不发");
    assert.ok(!hiddenNow(page, "room-input-error"), "提示不藏");
    assertShown(page, "room-input-error");
    assert.ok(chain(page, "room-input-error").includes("field-frame"), "提示在取景框里：" + chain(page, "room-input-error").join(" < "));
    assert.equal(page.el("room-input-error").textContent, BAD[lang].join(""));
    assert.equal(page.el("room-input").getAttribute("aria-invalid"), "true");
    assert.equal(page.el("room-input").getAttribute("aria-describedby"), "room-input-error");
    assert.equal(page.active(), page.el("room-input"), "焦点回到输入框");
    assert.notEqual(page.el("status-text").textContent, "", "状态词照旧");
  });

  test(name("输错以后改成对的：输入时提示就收掉，再点开始发出去；空的只聚焦、不报错"), () => {
    const page = homePage(lang);
    page.el("room-input").value = "???";
    page.el("start-btn").click();
    assert.ok(!hiddenNow(page, "room-input-error"));
    page.el("room-input").value = ROOM;
    page.el("room-input").fire("input");
    assert.ok(hiddenNow(page, "room-input-error"), "一改就收");
    assert.equal(page.el("room-input").getAttribute("aria-invalid"), null);
    page.el("start-btn").click();
    assert.equal(sentOf(page, "start").length, 1);
    const empty = homePage(lang);
    empty.el("room-input").value = "";
    empty.el("start-btn").click();
    assert.ok(hiddenNow(empty, "room-input-error"), "空的不报错");
    assert.equal(sentOf(empty, "start").length, 0);
    assert.equal(empty.active(), empty.el("room-input"));
  });

  test(name("后台断线时点「开始」：按钮置灰，点了什么也发不出去；连回来可以点"), () => {
    const page = homePage(lang);
    page.el("room-input").value = ROOM;
    page.push({ type: "status", state: "offline", detail: "" });
    assert.ok(page.el("start-btn").disabled, "断线：置灰");
    page.el("start-btn").click();
    assert.equal(sentOf(page, "start").length, 0);
    page.push({ type: "status", state: "idle", detail: "" });
    assert.ok(!page.el("start-btn").disabled);
    page.el("start-btn").click();
    assert.equal(sentOf(page, "start").length, 1);
  });

  test(name("连接中「开始」置灰；开始后回到首页（停止）又能点，输错的旧提示不带回来"), () => {
    const page = homePage(lang);
    page.el("room-input").value = "???";
    page.el("start-btn").click();
    assert.ok(!hiddenNow(page, "room-input-error"));
    page.push({ type: "status", state: "connecting", detail: "" });
    assert.ok(page.el("start-btn").disabled);
    page.push({ type: "status", state: "live", detail: "" });
    page.push({ type: "status", state: "idle", detail: "" });
    assert.ok(!page.el("start-btn").disabled);
    assert.ok(hiddenNow(page, "room-input-error"), "开播时清掉，回首页不带旧提示");
  });
}
