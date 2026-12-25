// 桌面页（web/index.html + 它按顺序载入的脚本，最后是 app.js）在 node:vm 里真跑一遍的假页面，
// 中英文两种界面都能起。tests/live-bar.test.mjs 用它。不是测试文件（不以 .test.mjs 结尾，
// `node --test tests/*.test.mjs` 不会把它当用例跑）。
//
// 和 tests/app.en.test.mjs 里的那份同一个思路（那份只起英文页、带查漏中文的断言，这份中英都起，
// 外加：<html> 的 style 能记下 setProperty 写过的 CSS 变量、setInterval 记下来由测试手动拨、
// localStorage 能预置）。app.js 是个顶层就摸 DOM 的大 IIFE，没法 require：按 index.html 的
// 顺序载入前面那串脚本，带 id 的元素照页面源码建好（标签名和属性与真页面一致，不建树）。
// 假 DOM 只实现用得到的接口；不认识的选择器直接抛错，免得静默走偏。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// Windows 的 Git 默认 core.autocrlf=true，检出的是 CRLF：统一成 \n
export const web = (name) =>
  readFileSync(new URL("../web/" + name, import.meta.url), "utf8").replace(/\r\n/g, "\n");

class FakeText {
  constructor(v) { this.nodeType = 3; this.nodeValue = v == null ? "" : String(v); this.parentNode = null; }
  get textContent() { return this.nodeValue; }
}
export class FakeEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase(); this.nodeType = 1; this.childNodes = []; this.parentNode = null;
    this.attrs = new Map(); this.cls = []; this.dataset = {}; this.style = {};
    this.listeners = {}; this.value = ""; this.disabled = false; this.checked = false; this.selectedIndex = 0;
    this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; this.offsetWidth = 0;
  }
  get className() { return this.cls.join(" "); }
  set className(v) { this.cls = String(v).split(/\s+/).filter(Boolean); }
  get classList() {
    const el = this;
    const set = (c, on) => { el.cls = el.cls.filter((x) => x !== c); if (on) el.cls.push(c); };
    return {
      add: (...cs) => cs.forEach((c) => set(c, true)),
      remove: (...cs) => cs.forEach((c) => set(c, false)),
      toggle: (c, on) => { const v = on === undefined ? !el.cls.includes(c) : !!on; set(c, v); return v; },
      contains: (c) => el.cls.includes(c),
    };
  }
  get id() { return this.attrs.get("id") || ""; }
  get title() { return this.attrs.get("title") || ""; }
  set title(v) { this.setAttribute("title", v); }
  get placeholder() { return this.attrs.get("placeholder") || ""; }
  set placeholder(v) { this.setAttribute("placeholder", v); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  appendChild(c) { return this.insertBefore(c, null); }
  insertBefore(c, ref) {
    if (c.parentNode) c.parentNode.removeChild(c);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i === -1) this.childNodes.push(c); else this.childNodes.splice(i, 0, c);
    c.parentNode = this;
    return c;
  }
  removeChild(c) { this.childNodes = this.childNodes.filter((n) => n !== c); c.parentNode = null; return c; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
  get options() { return this.children.filter((c) => c.tagName === "OPTION"); }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(""); }
  set textContent(v) { this.childNodes = []; if (v != null && String(v)) this.appendChild(new FakeText(v)); }
  set innerHTML(v) { this.childNodes = []; if (v) this.childNodes.push({ nodeType: 99, textContent: "", parentNode: this }); }
  addEventListener(type, cb) { (this.listeners[type] = this.listeners[type] || []).push(cb); }
  removeEventListener() {}
  fire(type) { (this.listeners[type] || []).slice().forEach((cb) => cb({ target: this, key: "", preventDefault() {} })); }
  click() { if (!this.disabled) this.fire("click"); }
  select() {}                                   // textarea.select()：复制链接的后备办法（app.js fallbackCopyText）
  // 焦点：属于哪一页（ownerDocument，loadDesktop 给它的元素都挂上）就记进那一页的 document.activeElement
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  descendants() { return this.children.flatMap((c) => [c, ...c.descendants()]); }
  querySelectorAll(sel) { return this.descendants().filter((el) => matches(el, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
function matches(el, sel) {
  return String(sel).split(",").some((raw) => {
    const s = raw.trim();
    let m;
    if ((m = /^\.([\w-]+)$/.exec(s))) return el.cls.includes(m[1]);
    if ((m = /^\[data-([\w-]+)="([^"]*)"\]$/.exec(s))) {
      return String(el.dataset[m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase())]) === m[2];
    }
    if (s === "input[type=checkbox]:checked") return el.tagName === "INPUT" && el.checked;
    throw new Error("假 DOM 不认识这个选择器：" + s);
  });
}

const START_TAG = /<([a-z]+)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
// 标签名带数字（h2、h3、h4）的也建出来：digitTags 打开时用（默认不开，已有的测试看到的页面一个元素都不多）
const START_TAG_DIGITS = /<([a-z][a-z0-9]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATTR = /([\w-]+)=(?:"([^"]*)"|'([^']*)')/g;

// 脚本只编译一次（app.js 三千多行；每个页面都重新编译会让并行跑的 node 子进程不稳，见 app.en.test.mjs）
const scriptCache = new Map();
function compiled(name) {
  if (!scriptCache.has(name)) scriptCache.set(name, new vm.Script(web(name), { filename: "web/" + name }));
  return scriptCache.get(name);
}

export const T = 1759000000;                    // 一个固定的 Unix 秒，字幕的 ts 都围着它
export const ROOM = "https://www.tiktok.com/@luna_demo/live";

/**
 * 起一个桌面页。lang: "zh" 或 "en"；stored: 预置的 localStorage（{键: 值}）；brokenStorage: localStorage 读写都抛；
 * startMs: 假时钟起点（毫秒）。返回的对象：
 *   el(id) / all()      带 id 的元素
 *   push(msg)           模拟服务端推来一条 WebSocket 消息
 *   sent                页面发给服务端的消息（JSON 解开）
 *   advance(ms)         拨快假时钟；tick(ms) 触发所有周期为 ms 的 setInterval；fire(ms) 同理触发 setTimeout
 *   cssVars             <html> 上 setProperty 写过的 CSS 变量（{名: 值}）
 *   store               localStorage 的当前内容（Map）
 *   disconnect()/connect()  切断 / 恢复发送
 *   dispatch(type, event)   触发 document 上登记的监听（Esc、点外面关这类）
 *   active()            document.activeElement（el.focus() 改它，起始是 body）
 *   dispatchWindow(type, event)  触发 window 上登记的监听（resize 这类）
 *   resized(el)         resizeObserver 为真时：假装 el 的大小变了，调盯着它的 ResizeObserver 回调
 * resizeObserver：给页面一个 ResizeObserver 的替身（默认没有，同老 WebKit / 以前的假页面）
 * digitTags：标签名带数字的（h2、h3、h4）带 id 的也建（默认不建，同以前）
 * confirmAnswer：页面里 window.confirm 的答复（默认 false = 点「取消」；page.confirms 记着问过什么）
 * narrow：给页面一个 matchMedia 的替身，「窗口窄于 860」答 narrow 的值（默认没有 matchMedia，页面当宽窗口）
 */
export function loadDesktop({ lang = "en", stored = {}, startMs = T * 1000, brokenStorage = false, resizeObserver = false,
                              narrow = undefined, confirmAnswer = false, digitTags = false } = {}) {
  const html = web("index.html");
  const scripts = [...html.matchAll(/<script src="\/static\/([\w.-]+)\?v=\d+"><\/script>/g)].map((m) => m[1]);
  assert.equal(scripts[0], "i18n.js");
  assert.equal(scripts[scripts.length - 1], "app.js");
  const byId = new Map();
  for (const m of html.replace(/<!--[\s\S]*?-->/g, "").matchAll(digitTags ? START_TAG_DIGITS : START_TAG)) {
    if (!/\sid="/.test(m[2])) continue;
    const el = new FakeEl(m[1]);
    for (const a of m[2].matchAll(ATTR)) {
      const value = a[2] !== undefined ? a[2] : a[3];
      if (a[1] === "class") el.className = value; else el.setAttribute(a[1], value);
    }
    byId.set(el.id, el);
  }
  const cssVars = {};
  const docListeners = {};                      // document.addEventListener 记下来，dispatch() 手动触发
  const root = new FakeEl("html");
  root.lang = lang;                              // i18n.js 读的是 documentElement.lang
  root.style = {
    setProperty: (k, v) => { cssVars[k] = v; },
    getPropertyValue: (k) => cssVars[k] || "",
  };
  const own = (el) => Object.assign(el, { ownerDocument: document });
  const document = {
    documentElement: root, body: new FakeEl("body"), title: "LiveCueDesk", hidden: false,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => own(new FakeEl(tag)),
    createElementNS: (_, tag) => own(new FakeEl(tag)),
    createTextNode: (v) => new FakeText(v),
    createRange: () => ({ selectNodeContents() {} }),
    addEventListener: (type, cb) => { (docListeners[type] = docListeners[type] || []).push(cb); },
    querySelector: () => null, querySelectorAll: () => [], hasFocus: () => true,
  };
  // 什么都没聚焦时 activeElement 是 body（同真浏览器）；el.focus() 才改它
  document.activeElement = document.body;
  [root, document.body, ...byId.values()].forEach(own);
  const sockets = [];
  const sent = [];
  function FakeWebSocket(url) { this.url = url; this.readyState = 1; sockets.push(this); }
  FakeWebSocket.OPEN = 1;
  FakeWebSocket.prototype.send = function (data) { sent.push(JSON.parse(data)); };
  FakeWebSocket.prototype.close = function () {};
  const store = new Map(Object.entries(stored));
  // brokenStorage：隐私模式、存储被禁时 localStorage 一碰就抛（页面要照常跑，只是记不住）
  const broken = () => { throw new Error("SecurityError: localStorage 不可用"); };
  const storage = () => (brokenStorage ? { getItem: broken, setItem: broken }
    : { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) });
  const confirms = [];                          // window.confirm 问过的话（confirmAnswer 决定答是还是否，默认否）
  const timers = [];
  const intervals = [];
  const winListeners = {};                      // window.addEventListener 记下来，dispatchWindow() 手动触发
  const observers = [];                         // ResizeObserver 替身：{ cb, els }
  let now = startMs;
  const sandbox = {
    document, console, WebSocket: FakeWebSocket,
    location: { host: "127.0.0.1:0", protocol: "http:", hash: "", reload() {} },
    navigator: {}, localStorage: storage(), sessionStorage: storage(),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval() {}, requestAnimationFrame: () => 0,
    getComputedStyle: () => ({ getPropertyValue: () => "34px" }),
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    addEventListener: (type, cb) => { (winListeners[type] = winListeners[type] || []).push(cb); },
    removeEventListener() {}, confirm: (text) => { confirms.push(String(text)); return confirmAnswer; },
    __now: () => now,
  };
  sandbox.window = sandbox;
  if (narrow !== undefined) {
    sandbox.matchMedia = (q) => ({ media: q, matches: /max-width:\s*859/.test(q) ? !!narrow : false,
                                   addEventListener() {}, removeEventListener() {} });
  }
  if (resizeObserver) {
    sandbox.ResizeObserver = function (cb) { const o = { cb, els: [] }; observers.push(o); this.observe = (el) => o.els.push(el); };
  }
  vm.createContext(sandbox);
  vm.runInContext("Date.now = function () { return __now(); };", sandbox);
  for (const name of scripts) compiled(name).runInContext(sandbox);
  assert.equal(vm.runInContext("UI_LANG", sandbox), lang, "i18n.js 应该从 <html lang> 读到 " + lang);
  assert.equal(sockets.length, 1, "页面加载时应该连一次 WebSocket");
  const ws = () => sockets[sockets.length - 1];
  ws().onopen();
  return {
    el: (id) => byId.get(id),
    all: () => [...byId.values()],
    push: (msg) => ws().onmessage({ data: JSON.stringify(msg) }),
    sent, confirms, cssVars, store, root, body: document.body, sandbox,
    // document 上的监听（捕获阶段的 pointerdown、Esc 的 keydown……）：照登记顺序逐个调，event 原样传进去
    dispatch: (type, event) => { (docListeners[type] || []).slice().forEach((cb) => cb(event)); },
    active: () => document.activeElement,
    dispatchWindow: (type, event) => { (winListeners[type] || []).slice().forEach((cb) => cb(event || {})); },
    resized: (el) => { observers.filter((o) => o.els.includes(el)).forEach((o) => o.cb([])); },
    advance: (ms) => { now += ms; },
    now: () => now,
    tick: (ms) => { intervals.filter((t) => t.ms === ms).forEach((t) => t.fn()); },
    fire: (ms) => { for (const t of timers.slice()) if (t.fn && t.ms === ms) { const fn = t.fn; t.fn = null; fn(); } },
    // 断开：页面看到的 readyState 不是 OPEN，send() 返回 false，什么也发不出去
    disconnect: () => { ws().readyState = 3; },
    connect: () => { ws().readyState = 1; },
    // 连接断了：页面收到 onclose（它会排一个重连的定时器）
    closeSocket: () => { ws().readyState = 3; ws().onclose(); },
    // 重连的定时器到点：页面新建一条连接。ok（默认）= 连上了（接着要 push 一条 hello，同真服务端）；
    // ok 为 false = 这一次又没连上（只有 onclose，没有 onopen）
    reopen: (ok = true) => {
      const pending = timers.filter((t) => t.fn && t.fn.name === "connect");
      assert.ok(pending.length, "页面没有排重连");
      const t = pending[pending.length - 1];
      const fn = t.fn;
      t.fn = null;
      fn();
      if (ok) ws().onopen();
      else { ws().readyState = 3; ws().onclose(); }
    },
  };
}

/** 一条直播中的 hello：状态 live，别的什么都没有（这个文件只关心大字幕、页脚和字号）。 */
export function hello(page, config = {}) {
  page.push({ type: "hello", config: Object.assign({
    status: { state: "live", detail: "" }, room_url: ROOM,
    alerts_enabled: false, alerts_session: { session: "s1", streamer: "luna_demo", total: 0 },
    brand_options: [], brands: {}, active_brand: null, recent_rooms: [],
  }, config) });
}

/** 形状同 Pipeline 的 caption 广播：先是「翻译中」，译文由 caption_update 补上。 */
export function caption(id, original, extra = {}) {
  return Object.assign({ type: "caption", id, ts: T, original, translated: null, translate_state: "pending",
                         src_lang: "es", target_lang: "zh-CN", asr_ms: 1100, e2e_ms: 2300 }, extra);
}

/* 断线时改界面语言的那条状态横幅：[主行, 按钮的字, 详情]，三处入口（首页两段切换、字幕语言浮层、「界面语言」下拉）同一句 */
export function langNotSavedBanner(page) {
  const banner = page.el("status-banner");
  if (banner.cls.includes("hidden")) return null;
  const more = banner.querySelector(".banner-more"), all = banner.querySelector(".banner-line").textContent;
  return [all.slice(0, all.length - more.textContent.length), more.textContent, banner.querySelector(".banner-rest").textContent];
}
export const LANG_NOT_SAVED = {
  zh: ["程序未连接，更改未保存", "详情", "正在重新连接，稍后可重试。"],
  en: ["App not connected. Change not saved.", "Details", "Reconnecting. Try again in a moment."],
};
