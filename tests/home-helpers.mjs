// 首页新测试共用的小工具（不是测试文件）：tests/home-controls.test.mjs、home-start.test.mjs、home-verdict.test.mjs、home-moves.test.mjs。
//
// 假页面（tests/desktop-page.mjs）只按 id 建元素、不建树，静态元素的 parentNode 是 null，没法直接问「它的祖先藏着没有」。
// 这里把 web/index.html 自己按标签嵌套读成一棵树（只认带 id 的标签），再和页面脚本挪过的位置（挪过的元素 parentNode 是真的）拼起来：
//   chain(page, id)  从这个元素一路往上，每一层带 id 的祖先（含它自己）
//   shown(page, id)  这条链上没有一个带 hidden（类或属性）：打开它所在的卡片 / 行以后它真的看得见
import assert from "node:assert/strict";
import { web } from "./desktop-page.mjs";

const VOID = new Set(["input", "br", "img", "hr", "meta", "link", "source", "wbr", "col", "area", "base", "embed", "track", "param"]);

function buildTree() {
  const html = web("index.html")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[\s\S]*?<\/script>/g, "")
    .replace(/<style\b[\s\S]*?<\/style>/g, "");
  const body = html.slice(html.indexOf("<body"));
  const parent = new Map();      // id -> 最近的带 id 的祖先 id（没有就是 null）
  const staticHidden = new Set(); // 写在 HTML 里带 hidden 属性的 id
  const stack = [];              // {tag, id}
  const re = /<(\/?)([a-zA-Z][\w-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let m;
  while ((m = re.exec(body))) {
    const [, close, rawTag, attrs] = m;
    const tag = rawTag.toLowerCase();
    if (close) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) { stack.length = i; break; }
      }
      continue;
    }
    const idm = /\sid="([^"]+)"/.exec(" " + attrs);
    const id = idm ? idm[1] : null;
    if (id) {
      const up = [...stack].reverse().find((s) => s.id);
      parent.set(id, up ? up.id : null);
      if (/(^|\s)hidden(\s|=|$)/.test(attrs.replace(/class="[^"]*"/g, ""))) staticHidden.add(id);
    }
    if (VOID.has(tag) || /\/\s*$/.test(attrs)) continue;
    stack.push({ tag, id });
  }
  return { parent, staticHidden };
}
const TREE = buildTree();
export const staticParentOf = (id) => TREE.parent.get(id) ?? null;

export const hiddenNow = (page, id) => {
  const el = page.el(id);
  return !!el && (el.classList.contains("hidden") || el.hasAttribute("hidden"));
};

/** 从 id 往上数的每一层（带 id 的）：先看页面脚本挪过的真位置（parentNode），没有就看 index.html 里它原本在哪层。 */
export function chain(page, id) {
  const out = [];
  let cur = id;
  for (let guard = 0; cur && guard < 60; guard++) {
    out.push(cur);
    const el = page.el(cur);
    const moved = el && el.parentNode && el.parentNode.id ? el.parentNode.id : null;
    cur = moved || staticParentOf(cur);
  }
  return out;
}

/** 它和它的祖先都没 hidden（类或属性）。 */
export function shown(page, id) {
  assert.ok(page.el(id), "页面上找不到 #" + id);
  return chain(page, id).every((x) => !hiddenNow(page, x) && !(TREE.staticHidden.has(x) && !page.el(x)));
}
export function whyHidden(page, id) {
  return chain(page, id).filter((x) => hiddenNow(page, x)).map((x) => "#" + x).join(" ");
}
export function assertShown(page, id, msg = "") {
  assert.ok(shown(page, id), "#" + id + " 应该看得见，藏着的有：" + whyHidden(page, id) + "（链：" + chain(page, id).join(" < ") + "）" + msg);
}
export const lastOf = (page, type) => page.sent.filter((m) => m.type === type).slice(-1)[0];
export const countOf = (page, type) => page.sent.filter((m) => m.type === type).length;

// ---------- 起一个带齐数据的首页 ----------
import { loadDesktop, ROOM, T } from "./desktop-page.mjs";
import { SAMPLE, st } from "./flash-fixtures.mjs";
export { loadDesktop, ROOM, T, SAMPLE, st };

export const calm = (extra = {}) => st(Object.assign({ attention: [], alerts: [], app_version: "0.9.0",
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));
export const flashIdle = (extra = {}) => calm(Object.assign({ running: false, paused_reason: "not_started" }, extra));
export const GUARD_STATE = { enabled: true, backend: "none", status: "rules", since: 1, trip: null,
  rules: { count: 5, warnings: 0 }, n_marked: 1, unreviewed: 0, weak: false, streamer: "luna_demo" };
export const GUARD_UID = "7234567890123456789";
export const GUARD_ENTRY = { keys: [GUARD_UID, "h:ana_demo"], nick: "Ana", handle: "ana_demo", aka: [], by: "auto",
  cat: "threat", first: T - 3600, last_seen: T - 600, hits: 2 };
const GB = 1024 * 1024 * 1024;
export const DISK = { free: 50 * GB, items: [
  { id: "hf:x", kind: "hf", label: "mlx-community/whisper", size: 3 * GB, role: "app", note: "" },
  { id: "ollama:y", kind: "ollama", label: "hy-mt2:7b", size: 5 * GB, role: "other", note: "" },
  { id: "hf:z", kind: "hf", label: "whisper-small", size: GB, role: "in_use", note: "" }] };
export const SELFCHECK = (fail, warn) => ({ summary: { fail, warn, total: 3 }, checks: [
  { name: "Speech Recognition", level: "ok", detail: "ok" },
  { name: "Noise Reduction", level: warn ? "warn" : "ok", detail: "slow", fix: warn ? "Restart the app." : "" },
  { name: "Storage", level: fail ? "fail" : "ok", detail: "full" }] });

/**
 * 待机首页（status idle），带齐：弹幕留意、闪购（空闲）、手机同看、引擎、自检、磁盘、字幕记录、每场回顾摘要、界面语言、最近直播间。
 * extra 盖在 config 上（给 null 就是去掉这个键）；opts.live = true 起的是直播中。
 */
export function homePage(lang, extra = {}, opts = {}) {
  const page = loadDesktop(Object.assign({ lang, digitTags: true }, opts.page || {}));
  const config = Object.assign({
    status: { state: opts.live ? "live" : "idle", detail: "" }, room_url: ROOM, alerts_enabled: false,
    alerts_session: { session: "s1", streamer: "luna_demo", total: 0 },
    brand_options: [{ id: "lumaflor", name: "Lumaflor" }], brands: {}, active_brand: null,
    recent_rooms: [{ streamer: "luna_demo", url: ROOM }, { streamer: "tienda_demo", url: "https://www.tiktok.com/@tienda_demo/live" }],
    guard_state: GUARD_STATE, guard_events: {}, guard_marked: { [GUARD_UID]: GUARD_ENTRY },
    flash_sale: flashIdle(), flash_start_enabled: true, flash_remind_enabled: true,
    viewer: { on: false, note: "" }, version: "1.2.3",
    engine: { engine: "deepl", keys: { DEEPL_API_KEY: "…abcd" }, active_label: "DeepL", note: "" },
    selfcheck: SELFCHECK(0, 0), disk: DISK, transcripts: { count: 3 },
    recap_summary: { id: "session-20261125-200000", started_at: "2026-11-25T20:00:00", duration_sec: 7500, complete: true, heard_pct: 96, breaks: 2 },
    ui_lang_available: true, ui_lang_setting: "system", ui_lang: lang, ui_lang_system: lang, target_lang: "zh-CN",
  }, extra);
  for (const k of Object.keys(config)) if (config[k] === null) delete config[k];
  page.push({ type: "hello", config });
  return page;
}

/** 点卡片 / 行的按钮 id（模块卡片五张，记录与系统五行）。 */
export const HEAD = { captions: "engine-head", guard: "guard-head", watch: "watch-head", flash: "flash-tile", share: "share-tile",
  selfcheck: "sc-head", transcript: "transcript-head", recap: "recap-head", disk: "disk-head", lang: "lang-head" };
/** 卡片按钮对应的展开区 id。 */
export const AREA = { captions: "engine-body", guard: "guard-body", watch: "watch-body", flash: "flash-area", share: "share-area",
  selfcheck: "sc-list", transcript: "transcript-body", recap: "recap-body", disk: "disk-body", lang: "lang-body" };
export const TILE_KEYS = ["captions", "guard", "watch", "flash", "share"];

export const expanded = (page, route) => page.el(HEAD[route]).getAttribute("aria-expanded") === "true";
/** 打开它所在的卡片 / 行（已经开着就不动）；打开后展开区必须没藏。 */
export function open(page, route) {
  if (!route) return;
  if (!expanded(page, route)) page.el(HEAD[route]).click();
  assert.equal(page.el(HEAD[route]).getAttribute("aria-expanded"), "true", "点了 #" + HEAD[route] + " 应该展开");
  assert.ok(!hiddenNow(page, AREA[route]), "#" + AREA[route] + " 展开后不该藏着");
}
export function press(page, id, key) {
  const el = page.el(id);
  (el.listeners.keydown || []).slice().forEach((cb) => cb({ key, target: el, preventDefault() {} }));
}
export const sentOf = (page, type) => page.sent.filter((m) => m.type === type);
