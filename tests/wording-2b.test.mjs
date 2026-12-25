// 合并后 2b 第 3、5c、6 条换的字：页面静态文字（web/index.html）里的中英原文逐字钉住，别被改回去。
// 页面脚本里算出来的字（自检结论、每场回顾行名、断线那一句、引擎说明）各由 home-verdict / recap / translate-fail-banner /
// app.en 的测试钉着；这里只管 index.html 里写死的那几处，以及它和脚本里同一句必须一致的那一处。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (n) => readFileSync(new URL("../web/" + n, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const HTML = read("index.html");
const APP = read("app.js");

test("小结卡片标题：最近一场 / Latest Session（不再是上一场直播 / Last Stream）", () => {
  assert.match(HTML, /<span id="sum-title" class="sum-title" data-en="Latest Session">最近一场<\/span>/);
  assert.doesNotMatch(HTML, /Last Stream|上一场直播/);
});

test("小结卡片：违禁词报警（行名）、整理中（等的那一行）", () => {
  assert.match(HTML, /<dt class="k" data-en="Banned-term alerts">违禁词报警<\/dt>/);
  assert.match(HTML, /<span data-en="Preparing summary…">整理中<\/span>/);
  assert.doesNotMatch(HTML, /违禁词提醒|正在整理本场概况/);
});

test("引擎说明里「自动」那一句：英文写 not downloaded yet；index.html 里的初值和 app.js 的 NOTES.auto 是同一句", () => {
  const AUTO_EN = "Uses a local model when one is available. When it is not (not installed, not running, or not downloaded yet), caption text is sent to Google.";
  const AUTO_ZH = "本地模型能用时，用本地模型翻译；用不了时（没装、没在运行，或模型还没下载好），字幕文本会发送给 Google。";
  assert.ok(HTML.includes('data-en="' + AUTO_EN + '"'), "index.html #engine-note 的 data-en");
  assert.ok(HTML.includes(AUTO_ZH), "index.html #engine-note 的中文初值");
  assert.ok(APP.includes('"' + AUTO_EN + '"') && APP.includes('"' + AUTO_ZH + '"'), "app.js NOTES.auto 的中英");
  assert.doesNotMatch(HTML + APP, /still downloading/);
});

test("「停止时提醒」开关：名称，和收在详情里的五句（四种情况、手动停的不提醒、关掉以后同一件事不再提示、手机同看不显示）", () => {
  assert.match(HTML, /data-en="Notify when stopped">停止时提醒</);
  const body = /<div id="flash-remind-detail" class="dtl-body hidden">([\s\S]*?)<\/div>/.exec(HTML)[1];
  assert.deepEqual([...body.matchAll(/<p data-en="([^"]*)">([^<]*)<\/p>/g)].map((m) => [m[2], m[1]]), [
    ["以下情况会在窗口顶部显示提醒：", "A notice appears at the top of the window when:"],
    ["闪购非手动停止、闪购助手断开、连续失败后暂停、专用 Chrome 中有确认框待处理。",
     "Flash Sale stops on its own, pauses after repeated failures, Flash Sale Helper disconnects, or a confirmation is waiting in the dedicated Chrome."],
    ["手动停止不提醒。", "Stopping it yourself doesn’t show a notice."],
    ["关闭一条提醒后，同一事件不再提示，再次发生时重新提示。", "A closed notice stays hidden for that event and returns if it happens again."],
    ["手机同看不显示这些提醒。", "These notices don’t appear in Phone Viewing."],
  ]);
  assert.doesNotMatch(HTML, /when Flash Sales/);
});

test("断线那一句：主行「名称：状态」，详情里 Mac 和英文同一种写法（不写 macOS）", () => {
  assert.ok(APP.includes("LiveCueDesk：未连接\\n超过 20 秒未连接到程序，正在继续尝试。\\n"));
  assert.ok(APP.includes("程序已退出时，重新打开 LiveCueDesk.app（Mac）或 Start.bat（Windows）。"));
  assert.ok(!APP.includes("请重新打开：") && !APP.includes("macOS 双击"));
});

test("说明文档：闪购那一页的标题和闪购使用说明里两处链接文字写「卡片 / card」，不再写按钮 / button", () => {
  const doc = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8").replace(/\r\n/g, "\n");   // Windows 检出是 CRLF
  assert.match(doc("docs/flash-sale-console.md"), /^# The Flash Sale card\n/);
  assert.match(doc("docs/flash-sale-console.zh-CN.md"), /^# 「闪购」卡片\n/);
  // README 缩短以后，这两处链接跟着「更多」那一行搬进了闪购使用说明（README 里只剩一条指向使用说明的链接）
  const guideEn = doc("docs/flash-sale-guide.md");
  const guideZh = doc("docs/flash-sale-guide.zh-CN.md");
  assert.ok(guideEn.includes("[the Flash Sale card in the console](flash-sale-console.md)"));
  assert.ok(guideZh.includes("[中控里的「闪购」卡片](flash-sale-console.zh-CN.md)"));
  for (const p of ["README.md", "README.zh-CN.md", "docs/flash-sale-guide.md", "docs/flash-sale-guide.zh-CN.md"]) {
    assert.doesNotMatch(doc(p), /Flash Sale button in the console|中控里的「闪购」按钮/, p);
  }
  // 两份 README 各有一条链接指到闪购使用说明，链接文字就是文档的名字
  assert.ok(doc("README.md").includes("[the flash-sale guide](docs/flash-sale-guide.md)"));
  assert.ok(doc("README.zh-CN.md").includes("[闪购上手](docs/flash-sale-guide.zh-CN.md)"));
});
