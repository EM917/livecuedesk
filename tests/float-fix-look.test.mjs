// 浮窗补改（第四步复查后）钉住的几件事，只管样子：
//   1. 出错卡片：float.js 的 floatPaintEnd 按 end.state 给 #f-end 加 .is-error（只有「监听已停止」那张），样式在标题前画 8px 红灯，
//      标题字仍是正文色、四个角仍是中性；「直播已结束」那张不变；
//   2. 矮窗口里状态行收紧（@media (max-height: 200px) 里的 .f-meta、.f-chip），「约 N 秒前」用样式挪到时间那一行（所有窗口大小），
//      元素还在状态行里；这些都不碰 .f-caption（那一块的写法由 float-look.test.mjs 钉着）；
//   3. 被标弹幕的说明是次要字色、昵称默认 400 被关注的 600、下面两个角臂缩到 10px。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const F = require("../web/float.js");
const squash = (s) => s.replace(/\s+/g, " ").trim();
const css = readFileSync(new URL("../web/float.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const topLevel = css.replace(/@media[^{]*\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, "");     // 去掉 @media 块，剩下的是不分窗口大小的规则
const mediaBlocks = [...css.matchAll(/@media\s*([^{]*)\{((?:[^{}]*\{[^}]*\})*[^}]*)\}/g)].map((m) => ({ cond: squash(m[1]), body: m[2] }));
const rule = (src, sel) => {
  const m = new RegExp("(?:^|\\n)\\s*" + sel.replace(/[.:]/g, "\\$&") + "\\s*\\{([^}]*)\\}").exec(src);
  assert.ok(m, "float.css 里找不到 " + sel);
  return squash(m[1]);
};

const el = () => ({ textContent: "", cls: new Set(["hidden"]),
                    get classList() { const c = this.cls; return { toggle: (n, on) => (on ? c.add(n) : c.delete(n)), contains: (n) => c.has(n) }; } });
const paint = (status) => {
  const els = { end: el(), endTitle: el(), endNote: el(), endBack: el() };
  const s = F.floatInitialState();
  F.floatReduce(s, { type: "status", state: status });
  F.floatPaintEnd(els, F.floatEndView(s), false);
  return els;
};

test("出错卡片带 .is-error，直播已结束那张不带，卡片收起时也不留", () => {
  const err = paint("error");
  assert.ok(err.end.classList.contains("is-error") && !err.end.classList.contains("hidden"));
  assert.equal(err.endTitle.textContent, "监听已停止");
  const ended = paint("ended");
  assert.ok(!ended.end.classList.contains("is-error") && !ended.end.classList.contains("hidden"));
  assert.equal(ended.endTitle.textContent, "直播已结束");
  F.floatPaintEnd(err, null, false);                                  // 出错之后又收起（重新开始监听）
  assert.ok(err.end.classList.contains("hidden") && !err.end.classList.contains("is-error"));
  F.floatPaintEnd(ended, F.floatEndView({ status: "error" }), false);  // 同一张卡片先结束后出错再结束，类跟着走
  assert.ok(ended.end.classList.contains("is-error"));
  F.floatPaintEnd(ended, F.floatEndView({ status: "ended" }), false);
  assert.ok(!ended.end.classList.contains("is-error"));
});

test("出错卡片标题前画 8px 红灯；标题字仍是正文色，四个角仍是中性", () => {
  const dot = rule(topLevel, ".f-end.is-error .f-end-title::before");
  assert.match(dot, /width: 8px/);
  assert.match(dot, /height: 8px/);
  assert.match(dot, /border-radius: 50%/);
  assert.match(dot, /background: var\(--f-red\)/);
  assert.ok(!/(^|[;\s])color:/.test(rule(topLevel, ".f-end-title")), "标题字不另着色（继承正文色）");
  assert.ok(!/(^|[;\s])color:/.test(dot), "灯以外不着色");
  assert.equal((css.match(/is-error/g) || []).length, 1, "红灯只此一处，不影响别的（含四个角）");
  assert.match(css, /\.f-frame\.healthy \.f-tick \{ border-color: var\(--f-on\); \}/);
  assert.ok(!/\.f-end[^{]*\.f-tick|\.f-tick[^{]*\.f-end|--f-red[^;]*;[^}]*\.f-tick/.test(css), "角的颜色只有中性和绿两种");
});

test("矮窗口里状态行收紧：只动 .f-meta 和 .f-chip，不碰字幕块", () => {
  const low = mediaBlocks.find((b) => /max-height:\s*200px/.test(b.cond));
  assert.ok(low, "要有 @media (max-height: 200px)");
  const meta = rule(low.body, ".f-meta");
  assert.match(meta, /gap: 0 10px/);
  assert.match(meta, /margin-bottom: 3px/);
  const chip = rule(low.body, ".f-chip");
  assert.match(chip, /font-size: 11px/);
  assert.match(chip, /line-height: 14px/);
  assert.ok(!/\.f-caption/.test(low.body), "@media 里不碰 .f-caption");
  assert.ok(!/button|\.f-end-back\s*\{[^}]*(display|pointer-events|visibility)/.test(low.body.replace(rule(low.body, ".f-end-back"), "")), "@media 里不藏按钮");
});

test("「约 N 秒前」用样式挪到时间那一行，所有窗口大小都这样，元素还在状态行里", () => {
  const lag = rule(topLevel, ".f-lag");
  assert.match(lag, /position: absolute/);
  assert.match(lag, /top: 0/);
  assert.match(lag, /right: 14px/);
  assert.ok(!/margin-left: auto/.test(lag));
  for (const b of mediaBlocks) assert.ok(!/\.f-lag/.test(b.body), "不分窗口大小，@media 里不再另写 .f-lag");
  assert.ok(!/\.f-caption\s*\{[^}]*position/.test(css) && !/\.f-meta\s*\{[^}]*position/.test(css), "字幕块和状态行都不是定位元素，「约 N 秒前」不会被字幕块的裁切吃掉");
  const html = readFileSync(new URL("../web/float.html", import.meta.url), "utf8");
  assert.match(html, /<div id="f-meta"[^>]*>[\s\S]*<span id="f-lag"[\s\S]*?<\/div>/, "元素留在状态行里（读屏照念）");
});

test("被标弹幕：说明是次要字色（红级也一样）、昵称 400 被关注的 600、下面两个角的臂 10px", () => {
  assert.match(rule(topLevel, ".guard-note"), /color: var\(--f-dim\)/);
  assert.ok(!/\.guard-note\s*\{[^}]*(--f-amber-ink|--f-red-ink)/.test(css), "说明不着黄着红");
  assert.match(rule(topLevel, ".guard-sep"), /color: var\(--f-dim\)/, "「·」也是次要字色");
  assert.ok(!/\.guard-sep\s*\{[^}]*(--f-amber-ink|--f-red-ink)/.test(css), "「·」不着黄着红");
  const gl = rule(topLevel, ".guard-line");
  assert.match(gl, /font-size: var\(--f-cmt-small\)/, "第二行小字号");
  assert.match(gl, /line-height: 1\.4/);
  assert.match(gl, /margin-top: 1px/);
  assert.match(gl, /color: var\(--f-dim\)/, "第二行次要字色");
  const pill = rule(topLevel, ".guard-pill");
  assert.match(pill, /font-size: inherit/, "小旗跟着弹幕字号走（设计 12-18 第 1 条），不固定 11px");
  assert.match(pill, /line-height: inherit/);
  assert.match(pill, /font-weight: 600/, "粗细不动");
  assert.ok(!/font-size: 11px/.test(pill), "小旗不再固定 11px");
  assert.match(rule(topLevel, ".guard-pill::before"), /width: \.67em; height: \.67em/, "圆点跟着字号走（默认字号下 ≈ 8px）");
  assert.match(rule(topLevel, ".f-user"), /font-weight: 400/);
  assert.match(rule(topLevel, ".f-cmt.guard-marked .f-user"), /font-weight: 600/);
  for (const c of ["bl", "br"]) {
    const r = rule(topLevel, ".f-tick." + c);
    assert.match(r, /width: 10px/);
    assert.match(r, /height: 10px/);
  }
  assert.match(rule(topLevel, ".f-tick"), /width: 18px; height: 18px/, "上面的角还是 18px");
});

test("中文「模型意见：…」全角冒号后面没有空格（英文写法不动，英文那边由 guard.en.test.mjs 钉着）", () => {
  const G = require("../web/guard.js");
  for (const rv of ["agree", "question", "complaint", "friendly", "neutral", "unsure"]) {
    const t = G.guardReviewText(rv);
    assert.match(t, /^模型意见：\S/, rv + "：全角冒号后面直接是字");
    assert.ok(!/：[\s\u00a0]/.test(t), rv + "：冒号后面没有空白");
  }
  const src = readFileSync(new URL("../web/guard.js", import.meta.url), "utf8");
  assert.ok(!/：[ \u00a0]|：\\u00a0/.test(src), "guard.js 里没有「全角冒号 + 空格」的写法");
});
