// 识别落后提示（#health-bar）跟着服务端走（专家审查 F3）。补核（10-22）用真服务端加真页面复现：「语音识别：延迟
// 23 秒 · 报警延后」显示着时页面断线，断线期间服务端发了「已追上」，重连后旧提示还挂着，一直到这一场停止。
// 原因是服务端不存、不回放 health，pipeline 等级不变又不再广播。现在 app/server.py 把它存进 config["health"]，
// hello 随 config 带来；页面在 hello 里先收起、再按 config.health 画；新的一场（实时的 session_break）开始时收起。
// 页面在 node:vm 里真跑（tests/desktop-page.mjs）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadDesktop, hello, caption, T } from "./desktop-page.mjs";

const web = (f) => readFileSync(new URL("../web/" + f, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const STYLE = web("style.css");
const HTML = web("index.html");

const LAGGING = { level: "lagging", backlog_sec: 23.0, text: "语音识别：延迟 23 秒 · 报警延后" };
// 识别连续出错时 pipeline 发的那条（Pipeline._asr_unrecoverable）：等级是 degraded，积压却是 0
const ASR_FAILING = { level: "degraded", backlog_sec: 0.0,
                      text: "语音识别：未检测违禁词 · 需重新打开程序\n连续 3 次出错，期间的声音未检测违禁词，无法自动恢复。\n" +
                            "1. 退出并重新打开程序。\n2. 仍出错时，反馈给开发者。" };

// 新界面里 #health-bar 是状态行的一条：样式表已经没有 .health-bar.degraded 的规则，看得见的是它在状态行里的级别
// （app.js syncHealthCond：降级 → cond-fail 红，落后 → cond-attn 黄；收起时两样都没有）。degraded 照旧记下（页面内部的记号），
// tone 是看得见的那个
function bar(page) {
  const el = page.el("health-bar");
  const tones = ["fail", "attn", "info"].filter((t) => el.cls.includes("cond-" + t));
  assert.ok(tones.length <= 1, "#health-bar 同时带了几种级别：" + tones.join(","));
  return { shown: !el.cls.includes("hidden"), text: el.textContent, degraded: el.cls.includes("degraded"), tone: tones[0] || null };
}

test("hello 带着 lagging：重连 / 刷新后的页面照样显示落后提示，字以服务端为准", () => {
  const page = loadDesktop({ lang: "zh" });
  hello(page, { health: LAGGING });
  assert.deepEqual(bar(page), { shown: true, text: "语音识别：延迟 23 秒 · 报警延后", degraded: false, tone: "attn" });
});

test("断线期间「已追上」了：重连的 hello 里没有 health，旧的落后提示收起（以前一直挂到这一场停止）", () => {
  const page = loadDesktop({ lang: "zh" });
  hello(page);
  page.push(Object.assign({ type: "health" }, LAGGING));
  assert.equal(bar(page).shown, true);
  assert.equal(bar(page).tone, "attn", "落后：状态行里是要留意的黄");
  // 页面断线；服务端在这期间发了 level=ok，config["health"] 已经删掉。页面重连：
  hello(page);
  assert.equal(bar(page).shown, false);
});

test("hello 带着 health 但这一场已经停了（idle）：不揭开（renderHealth 只描述正在进行的那一场）", () => {
  const page = loadDesktop({ lang: "zh" });
  hello(page, { status: { state: "idle", detail: "" }, health: LAGGING });
  assert.equal(bar(page).shown, false);
});

test("实时的 session_break（换主播）收起上一场的落后提示；回放里的分隔线不碰此刻的提示", () => {
  const page = loadDesktop({ lang: "zh" });
  hello(page);
  page.push(caption(1, "hola", { translated: "你好", translate_state: "ok" }));
  page.push(Object.assign({ type: "health" }, LAGGING));
  assert.equal(bar(page).shown, true);
  // 换主播走 quiet 停止，不发 idle；新一场的统计循环从 ok 数起，不会补发「已追上」
  page.push({ type: "session_break", ts: T + 60, streamer: "sol_demo" });
  assert.equal(bar(page).shown, false, "新的一场开始：上一场的落后提示作废");

  // 重连：hello 带着此刻（新一场）的落后，回放里有一条历史分隔线——它不该把此刻的提示收掉
  hello(page, { health: LAGGING });
  page.push(caption(1, "hola", { translated: "你好", translate_state: "ok", replay: true }));
  page.push({ type: "session_break", ts: T + 60, streamer: "sol_demo", replay: true });
  page.push(caption(2, "adios", { translated: "再见", translate_state: "ok", replay: true, restore: true }));
  assert.equal(bar(page).shown, true);
});

test("stats 带 health=ok 不收提示：识别连续出错时那条红的要一直挂着（积压是 0，每跳 stats 都是 ok）", () => {
  const page = loadDesktop({ lang: "zh" });
  hello(page);
  page.push(Object.assign({ type: "health" }, ASR_FAILING));
  assert.ok(bar(page).shown && bar(page).degraded);
  assert.equal(bar(page).tone, "fail", "降级：状态行里是出问题的红");
  for (let i = 0; i < 3; i++) page.push({ type: "stats", health: "ok", audio_backlog_sec: 0.0 });
  assert.equal(bar(page).shown, true, "pipeline 有意不让按积压算的 ok 盖掉它（Pipeline._announce_health）");
  assert.equal(bar(page).tone, "fail", "还是红的");
  // 真正的「已追上」（health level=ok）才收起
  page.push({ type: "health", level: "ok", backlog_sec: 0.0, text: "✅ 识别已追上，检测恢复正常" });
  assert.equal(bar(page).shown, false);
  assert.equal(bar(page).tone, null, "收起了：状态行里没有这一条");
});

test("停止、下播、出错之后晚到的 health 不揭开（服务端也不再存它，重连的 hello 里没有）", () => {
  for (const state of ["idle", "ended", "error"]) {
    const page = loadDesktop({ lang: "zh" });
    hello(page);
    page.push(Object.assign({ type: "health" }, LAGGING));
    assert.equal(bar(page).shown, true);
    page.push({ type: "status", state, detail: "" });
    assert.equal(bar(page).shown, false, state);
    page.push(Object.assign({ type: "health" }, LAGGING));     // 比如下播之后、统计循环被取消之前的那一跳
    assert.equal(bar(page).shown, false, state + "：这一场已经结束");
  }
});

test("带详情的 health：只露主行，点「详情」展开；秒数变了照旧展开着，追上以后再落后是收着的", () => {
  const page = loadDesktop({ lang: "zh" });
  hello(page);
  const say = (sec) => page.push({ type: "health", level: "degraded", backlog_sec: sec,
    text: "语音识别：延迟 " + sec + " 秒 · 可能丢弃声音\n识别仍在继续，违禁词报警将延后。\n" +
          "积压超过 60 秒后，最早的声音将被丢弃，不检测违禁词。" });
  const btn = () => page.el("health-bar").querySelectorAll(".banner-more")[0];
  const rest = () => page.el("health-bar").querySelectorAll(".incident-rest")[0];
  say(35);
  assert.equal(btn().textContent, "详情");
  assert.equal(btn().getAttribute("aria-label"), "详情：语音识别：延迟 35 秒 · 可能丢弃声音");
  assert.equal(btn().getAttribute("aria-expanded"), "false");
  assert.equal(rest().textContent, "识别仍在继续，违禁词报警将延后。\n积压超过 60 秒后，最早的声音将被丢弃，不检测违禁词。");
  assert.ok(rest().classList.contains("hidden"));
  btn().click();
  assert.ok(!rest().classList.contains("hidden"));
  say(41);
  assert.equal(btn().getAttribute("aria-expanded"), "true", "只是秒数变了");
  page.push({ type: "health", level: "ok", backlog_sec: 0, text: "✅ 识别已追上，检测恢复正常" });
  say(38);
  assert.equal(btn().getAttribute("aria-expanded"), "false", "追上过：新的一次从收着开始");
  page.push(Object.assign({ type: "health" }, LAGGING));       // 只有一行的没有按钮
  assert.equal(page.el("health-bar").querySelectorAll(".banner-more").length, 0);
});

test("健康提示有详情时收在「详情」后面；数字变了展开着的不合上，追上了才忘记", () => {
  const page = loadDesktop({ lang: "zh" });
  hello(page);
  const degraded = (sec, n) => page.push({ type: "health", level: "degraded", backlog_sec: sec,
    text: "语音识别：延迟 " + sec + " 秒 · " + n + " 段未检测违禁词\n积压超过 60 秒的声音已丢弃，本场共 " + n + " 段，未检测违禁词。" });
  const more = () => page.el("health-bar").querySelector(".banner-more");
  const rest = () => page.el("health-bar").querySelector(".incident-rest");
  degraded(72, 3);
  assert.equal(more().textContent, "详情");
  assert.equal(more().getAttribute("aria-label"), "详情：语音识别：延迟 72 秒 · 3 段未检测违禁词");
  assert.ok(rest().cls.includes("hidden"), "默认收着");
  assert.equal(rest().textContent, "积压超过 60 秒的声音已丢弃，本场共 3 段，未检测违禁词。");
  more().click();
  degraded(80, 4);
  assert.ok(!rest().cls.includes("hidden"), "数字变了照旧展开着");
  assert.equal(rest().textContent, "积压超过 60 秒的声音已丢弃，本场共 4 段，未检测违禁词。");
  page.push({ type: "health", level: "ok", backlog_sec: 0, text: "✅ 识别已追上，检测恢复正常" });
  degraded(72, 5);
  assert.ok(rest().cls.includes("hidden"), "追上以后再落后，重新收着");
});

test("换场、停止、重连（那边已经没有这条了）都忘掉展开：再落后是收着的", () => {
  const degraded = { type: "health", level: "degraded", backlog_sec: 72, text: "语音识别：延迟 72 秒 · 3 段未检测违禁词\n说明一行。" };
  const ways = {
    换场: (page) => page.push({ type: "session_break", streamer: "otra_demo", ts: T + 60, session: "s2" }),
    停止: (page) => { page.push({ type: "status", state: "idle", detail: "" }); page.push({ type: "status", state: "live", detail: "" }); },
    重连: (page) => hello(page),
  };
  for (const [how, go] of Object.entries(ways)) {
    const page = loadDesktop({ lang: "zh" });
    hello(page);
    const rest = () => page.el("health-bar").querySelector(".incident-rest");
    page.push(degraded);
    page.el("health-bar").querySelector(".banner-more").click();
    assert.ok(!rest().cls.includes("hidden"), how + "：先展开");
    go(page);
    page.push(degraded);
    assert.ok(rest().cls.includes("hidden"), how + "：重新收着");
  }
});

test("和持续提示主行一字不差：状态行里只留持续提示那一条，右角照旧；那条撤掉了健康提示再出来", () => {
  const page = loadDesktop({ lang: "zh" });
  hello(page);
  const inList = () => bar(page).tone;       // 不在状态行里就没有 cond-*
  page.push({ type: "incident", id: "session:asr-failing", level: "error", text: ASR_FAILING.text, ts: T });
  page.push(Object.assign({ type: "health" }, ASR_FAILING));
  assert.equal(inList(), null, "同一件事不并排说两遍");
  assert.ok(bar(page).shown, "元素本身照旧（取景框右角看它）");
  // 但不能画出来：不在清单里就没有 .cond，样式照这个藏它（不然顶上多一行没有圆点的同样的话）
  const drawn = () => page.el("health-bar").cls.includes("cond");
  assert.equal(drawn(), false);
  assert.match(STYLE, /\.cond-list > \.health-bar:not\(\.cond\) \{ display: none; \}/);
  assert.match(HTML, /<div id="cond-list" class="cond-list">(?:(?!<\/section>)[\s\S])*\n      <div id="health-bar" class="health-bar hidden">/);
  assert.equal(page.el("live-frame-corner-text").textContent, "识别出错");
  page.push({ type: "incident", id: "session:asr-failing", level: "clear", text: "", ts: T + 1 });
  assert.equal(inList(), "fail");
  assert.equal(drawn(), true, "那条撤掉了：重新画出来");
});
