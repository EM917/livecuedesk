// 看得见的字很短的按钮，读屏名要说清对什么；读屏名以看得见的字开头（语音控制才喊得动）。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const HTML = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
function tag(id) {
  const m = HTML.match(new RegExp('<[a-z]+ id="' + id + '"[^>]*>'));
  assert.ok(m, id);
  return m[0];
}
function attr(id, name) {
  const m = tag(id).match(new RegExp("\\s" + name + '="([^"]*)"'));
  return m ? m[1] : null;
}

test("品牌词表的「添加」：读屏名带上是哪张词表", () => {
  assert.equal(attr("brand-hint-open", "aria-label"), "添加：品牌词表");
  assert.equal(attr("brand-hint-open", "data-en-aria-label"), "Add: Brand Glossary");
});

test("「更新」按钮接着更新条那一句：等第二下时读屏听得到监听会暂停", () => {
  assert.equal(attr("update-btn", "aria-describedby"), "update-text");
});

test("两颗「回到最新」读屏名分字幕和弹幕：按钮上的字（带条数）+ 是哪一边", () => {
  for (const [id, zh, en] of [["jump-latest", "字幕", "captions"], ["comment-jump", "弹幕", "comments"]]) {
    assert.equal(attr(id, "aria-labelledby"), id + " " + id + "-of");
    assert.equal(attr(id + "-of", "data-en"), en);
    assert.match(HTML, new RegExp('id="' + id + '-of" hidden data-en="' + en + '">' + zh + "<"));
  }
});

test("「全部移出」的读屏名以看得见的字开头", () => {
  assert.equal(attr("guard-clear-auto", "aria-label"), "全部移出：自动加入的观众");
});
