// 状态行清单（web/conditions.js）的契约：次序、第一条、「另有 N 条」、标题怎么分。
// 每一种提示什么时候出现、消失归 app.js 原来那段代码管，这里只钉清单本身。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createConditions, splitTitle } = require("../web/conditions.js");

const ids = (c) => c.list().map((x) => x.id);

test("空清单：没有第一条，另有 0 条", () => {
  const c = createConditions();
  assert.equal(c.first(), null);
  assert.equal(c.count(), 0);
  assert.equal(c.more(), 0);
  assert.equal(c.worst(), null);
});

test("出问题 > 要留意 > 普通，和登记先后无关", () => {
  const c = createConditions();
  c.set("update", "info", { text: "a" });
  c.set("lag", "attn", { text: "b" });
  c.set("err", "fail", { text: "c" });
  assert.deepEqual(ids(c), ["err", "lag", "update"]);
  assert.equal(c.first().id, "err");
  assert.equal(c.more(), 2);
  assert.equal(c.worst(), "fail");
});

test("同一级新的在前", () => {
  const c = createConditions();
  c.set("a", "attn", {});
  c.set("b", "attn", {});
  c.set("c", "attn", {});
  assert.deepEqual(ids(c), ["c", "b", "a"]);
});

test("同色里原来更重的在前（data.was），没给的照新旧", () => {
  const c = createConditions();
  c.set("status", "attn", { was: "fail" });          // 主播未在直播：状态是出错，显示成黄
  c.set("a", "attn", {});
  c.set("b", "attn", {});
  assert.deepEqual(c.list().map((it) => it.id), ["status", "b", "a"]);
  c.set("x", "fail", {});
  assert.deepEqual([c.first().id, c.worst()], ["x", "fail"], "颜色仍排在前面");
});

test("只改文字不算新：倒计时每秒更新不会跳到最前", () => {
  const c = createConditions();
  c.set("retry", "info", { text: "10" });
  c.set("update", "info", { text: "v" });
  assert.deepEqual(ids(c), ["update", "retry"]);
  assert.equal(c.set("retry", "info", { text: "9" }), true);
  assert.deepEqual(ids(c), ["update", "retry"]);
  assert.equal(c.get("retry").data.text, "9");
});

test("内容一样再登记一次：什么都没变，不通知", () => {
  const c = createConditions();
  let n = 0;
  c.onChange(() => n++);
  c.set("a", "info", { text: "x", n: 1 });
  assert.equal(n, 1);
  assert.equal(c.set("a", "info", { text: "x", n: 1 }), false);
  assert.equal(n, 1);
  assert.equal(c.set("a", "info", { text: "x", n: 2 }), true);
  assert.equal(n, 2);
});

test("级别变了算新消息：排到新级别的最前面", () => {
  const c = createConditions();
  c.set("x", "attn", {});
  c.set("health", "attn", {});
  c.set("y", "attn", {});
  c.set("old-fail", "fail", {});
  assert.deepEqual(ids(c), ["old-fail", "y", "health", "x"]);
  c.set("health", "fail", {});
  assert.deepEqual(ids(c), ["health", "old-fail", "y", "x"]);
});

test("撤掉再登记算新的", () => {
  const c = createConditions();
  c.set("a", "info", {});
  c.set("b", "info", {});
  assert.deepEqual(ids(c), ["b", "a"]);
  assert.equal(c.remove("a"), true);
  assert.equal(c.remove("a"), false);
  c.set("a", "info", {});
  assert.deepEqual(ids(c), ["a", "b"]);
});

test("toggle 照搬原来的显示条件", () => {
  const c = createConditions();
  c.toggle("migrate", true, "info", { text: "m" });
  assert.equal(c.has("migrate"), true);
  c.toggle("migrate", false, "info", { text: "m" });
  assert.equal(c.has("migrate"), false);
  assert.equal(c.count(), 0);
});

test("按前缀整组撤掉，keep 里的留着", () => {
  const c = createConditions();
  c.set("incident:a", "attn", {});
  c.set("incident:b", "fail", {});
  c.set("update", "info", {});
  c.removePrefix("incident:", ["incident:b"]);
  assert.deepEqual(ids(c), ["incident:b", "update"]);
  c.removePrefix("incident:");
  assert.deepEqual(ids(c), ["update"]);
});

test("不认识的级别直接报错，不悄悄排到最后", () => {
  const c = createConditions();
  assert.throws(() => c.set("a", "warn", {}));
  assert.equal(c.count(), 0);
});

test("list 交出去的是副本：改它不会改清单的次序", () => {
  const c = createConditions();
  c.set("a", "info", {});
  c.set("b", "fail", {});
  const got = c.list();
  got.reverse();
  got[0].level = "info";
  assert.deepEqual(ids(c), ["b", "a"]);
  assert.equal(c.first().level, "fail");
});

test("标题：中文冒号", () => {
  assert.deepEqual(splitTitle("识别落后：语音识别比直播慢 75 秒。"),
                   { title: "识别落后：", rest: "语音识别比直播慢 75 秒。" });
});

test("标题：英文冒号后面跟空格", () => {
  assert.deepEqual(splitTitle("Detection degraded: recognition is 75 sec behind. 3 audio segments were skipped."),
                   { title: "Detection degraded:", rest: " recognition is 75 sec behind. 3 audio segments were skipped." });
});

test("网址、时间里的冒号不算", () => {
  const s = "Open http://127.0.0.1:5000 at 19:58 to check. Then try again.";
  assert.deepEqual(splitTitle(s), { title: "Open http://127.0.0.1:5000 at 19:58 to check.", rest: " Then try again." });
});

test("没有冒号：第一句是标题；版本号里的点不算句号", () => {
  assert.deepEqual(splitTitle("Version 1.2.3 is available"), { title: "Version 1.2.3 is available", rest: "" });
  assert.deepEqual(splitTitle("发现新版本 0.31.0。更新完自动恢复"), { title: "发现新版本 0.31.0。", rest: "更新完自动恢复" });
});

test("冒号太靠后不当标题，退回第一句", () => {
  const long = "The local service stopped answering a while ago and the page has been waiting for it since then: reopen.";
  assert.ok(long.indexOf(":") > 48);
  assert.deepEqual(splitTitle(long), { title: long, rest: "" });
});

test("空的、不是字符串的都不报错", () => {
  assert.deepEqual(splitTitle(""), { title: "", rest: "" });
  assert.deepEqual(splitTitle(null), { title: "", rest: "" });
  assert.deepEqual(splitTitle(12), { title: "12", rest: "" });
});
