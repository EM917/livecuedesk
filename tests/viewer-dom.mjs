// 手机同看页（web/viewer.html + web/viewer.js）在 node 里跑起来的假 DOM 脚手架，供 tests/viewer-*.test.mjs 用。
// 不是测试文件（不以 .test.mjs 结尾，`node --test tests/*.test.mjs` 不会把它当用例跑）。
//
// 和 tests/viewer.test.mjs 里那几套手搭的假节点不同，这里的元素表从 viewer.html 现读：页面上每个带 id 的元素都建出来，
// class 照 HTML 里写的起头（取景框一开始就是 hidden 之类的初始样子才对得上）。setInterval 记下间隔，tickInterval(2000)
// 只跑 2 秒的那几个（贴底兜底），tickInterval(1000) 只跑连接秒表。时间不会自己走，advance(ms) 才走。
//
// 环境变量 VIEWER_JS 可以指到另一份 viewer.js（比如改之前那一版，用来确认新测试在旧代码上是红的）；页面的元素表照旧读
// 这个仓库的 viewer.html（除非 VIEWER_HTML 也指到别处）。
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const read = (rel) => readFileSync(new URL("../" + rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// 环境变量 VIEWER_HTML / VIEWER_CSS 可以换成另一份（故意改坏一处、确认测试会红时用，不动仓库里的文件）
const readEnv = (name, rel) => (process.env[name] ? readFileSync(process.env[name], "utf8").replace(/\r\n/g, "\n") : read(rel));
export const VIEWER_HTML = readEnv("VIEWER_HTML", "web/viewer.html");
export const VIEWER_CSS = readEnv("VIEWER_CSS", "web/viewer.css");
// 用 fileURLToPath 不用 URL.pathname：目录名里有中文时 pathname 是百分号编码的，读不到文件
export const VIEWER_JS_PATH = process.env.VIEWER_JS || fileURLToPath(new URL("../web/viewer.js", import.meta.url));
export const VIEWER_JS = readFileSync(VIEWER_JS_PATH, "utf8").replace(/\r\n/g, "\n");
export const FAKE_TOKEN = "fake-token-not-a-real-secret-0000000000";

// viewer.html 里带 id 的元素：[{ id, tag, cls: [...] , attrs: {...} }]（HTML 注释先去掉）
export function htmlElements(html = VIEWER_HTML) {
  const body = html.replace(/<!--[\s\S]*?-->/g, "");
  const out = [];
  const tagRe = /<([a-zA-Z][\w-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let m;
  while ((m = tagRe.exec(body))) {
    const attrs = {};
    m[2].replace(/([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g, (_, k, v1, v2) => { attrs[k] = v1 != null ? v1 : (v2 != null ? v2 : ""); return ""; });
    if (attrs.id) out.push({ id: attrs.id, tag: m[1].toLowerCase(), cls: (attrs.class || "").split(/\s+/).filter(Boolean), attrs });
  }
  return out;
}

export class FakeNode {
  constructor(tag, cls) {
    this.tagName = String(tag || "div").toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.attrs = new Map();
    this.listeners = {};
    this.cls = (cls || []).slice();
    this.disabled = false;
    this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; this.offsetHeight = 0;
    this._text = "";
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
  get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join("") : this._text; }
  set textContent(v) { this.children = []; this._text = v == null ? "" : String(v); }
  set innerHTML(v) { this.children = []; this._text = ""; this._html = String(v || ""); }
  get innerHTML() { return this._html || ""; }
  // 和 innerHTML 一样把字当 HTML 记进 _html（「不被当成 HTML 画」那条动态测试靠它抓住 insertAdjacentHTML；不拆成子节点、只追加记下来）
  insertAdjacentHTML(_pos, v) { this._html = (this._html || "") + String(v == null ? "" : v); }
  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === "class") this.className = v; }
  getAttribute(k) { return k === "class" ? this.className : (this.attrs.has(k) ? this.attrs.get(k) : null); }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  appendChild(c) { return this.insertBefore(c, null); }
  insertBefore(c, ref) {
    if (c.parentNode) c.parentNode.removeChild(c);
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i === -1) this.children.push(c); else this.children.splice(i, 0, c);
    c.parentNode = this;
    return c;
  }
  removeChild(c) { this.children = this.children.filter((n) => n !== c); c.parentNode = null; return c; }
  addEventListener(type, cb) { (this.listeners[type] = this.listeners[type] || []).push(cb); }
  fire(type) { (this.listeners[type] || []).slice().forEach((cb) => cb({ type, target: this })); }
  click() { this.fire("click"); }
  // 只认 ".类名" 这一种选择器，找整棵子树（renderSessionBreak 用 ".cap-item"）
  querySelectorAll(sel) {
    const m = /^\.([\w-]+)$/.exec(String(sel));
    if (!m) throw new Error("假 DOM 不认识的选择器：" + sel);
    const out = [];
    (function walk(n) { n.children.forEach((c) => { if (c.cls.includes(m[1])) out.push(c); walk(c); }); })(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  // 子树里第一个带这个类的
  byClass(c) { return this.querySelector("." + c); }
}

// 跑一页。opts.lang："zh"（默认）或 "en"；opts.hash：地址栏的片段（默认带假口令，传 "" 表示没有口令）；
// opts.storage：localStorage 的初值（对象）。返回 page：
//   el(id)、push(msg)、close(code)、click(node)、fire(node, type)、advance(ms)、tickInterval(ms)、fireReconnect()、
//   sockets、ws（当前这条）、timeouts
export function runViewer(opts = {}) {
  const lang = opts.lang || "zh";
  const elements = {};
  for (const e of htmlElements()) elements[e.id] = new FakeNode(e.tag, e.cls);
  const sockets = [];
  function FakeWebSocket(url) { this.url = url; this.sent = []; sockets.push(this); }
  FakeWebSocket.prototype.send = function (d) { this.sent.push(d); };
  FakeWebSocket.prototype.close = function () {};
  const clock = { now: Date.UTC(2026, 11, 17, 12, 0, 0) };
  const intervals = [];
  const timeouts = [];
  const docListeners = {};
  const store = new Map(Object.entries(opts.storage || {}));
  const fakeLocation = { hash: opts.hash === undefined ? "#k=" + FAKE_TOKEN : opts.hash, protocol: "http:",
                        host: "127.0.0.1:8790", pathname: "/", search: "", reload() {} };
  const fakeStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const document = {
    hidden: false,
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => new FakeNode(tag),
    addEventListener(type, cb) { (docListeners[type] = docListeners[type] || []).push(cb); },
    fire(type) { (docListeners[type] || []).slice().forEach((cb) => cb()); },
  };
  // 替身只在驱动页面的那一下挂到全局上（加载脚本、收消息、定时器、点击），完了还回去，不影响别的测试文件
  const KEYS = ["document", "location", "WebSocket", "localStorage", "setTimeout", "setInterval", "history", "ResizeObserver"];
  const fakes = {
    document, location: fakeLocation, WebSocket: FakeWebSocket, localStorage: fakeStorage,
    setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    history: { state: null, replaceState() {} },
  };
  // 假的 ResizeObserver：记下谁在盯哪个元素，page.resized(node) 当作「这个元素的大小变了」叫一下回调
  const observers = [];
  function FakeResizeObserver(cb) { this.cb = cb; }
  FakeResizeObserver.prototype.observe = function (node) { observers.push({ cb: this.cb, node }); };
  FakeResizeObserver.prototype.disconnect = function () {};
  fakes.ResizeObserver = FakeResizeObserver;
  const during = (fn) => {
    const keep = {};
    KEYS.forEach((k) => { keep[k] = global[k]; global[k] = fakes[k]; });
    const keepNow = Date.now;
    Date.now = () => clock.now;
    try { return fn(); } finally {
      KEYS.forEach((k) => { if (keep[k] === undefined) delete global[k]; else global[k] = keep[k]; });
      Date.now = keepNow;
    }
  };
  const keepLang = globalThis.UI_LANG;
  globalThis.UI_LANG = lang;
  try {
    during(() => {
      delete require.cache[VIEWER_JS_PATH];
      require(VIEWER_JS_PATH);
    });
  } finally {
    if (keepLang === undefined) delete globalThis.UI_LANG; else globalThis.UI_LANG = keepLang;
    delete require.cache[VIEWER_JS_PATH];
  }
  const page = {
    elements, sockets, timeouts, store, clock, document,
    get ws() { return sockets[sockets.length - 1]; },
    el: (id) => elements[id],
    open() { during(() => { const ws = page.ws; if (ws && ws.onopen) ws.onopen(); }); return page; },
    push: (msg) => during(() => page.ws.onmessage({ data: JSON.stringify(msg) })),
    close: (code) => during(() => page.ws.onclose(code == null ? {} : { code })),
    // 点击、滚轮、scroll 这些也要在替身挂着时发：页面的监听里会读 Date.now（记下用户输入的时刻）
    click: (node) => during(() => node.click()),
    fire: (node, type) => during(() => node.fire(type)),
    advance: (ms) => { clock.now += ms; },
    tickInterval: (ms) => during(() => intervals.filter((t) => t.ms === ms).forEach((t) => t.fn())),
    // 排着的重连定时器到点：connect() 建新连接（还没收到 viewer_hello）
    fireReconnect() {
      during(() => { const q = timeouts.splice(0); q.forEach((t) => t.fn()); });
      return page.open();
    },
    resized: (node) => during(() => observers.filter((o) => o.node === node).forEach((o) => o.cb([]))),
    during,
  };
  return page;
}

// 连上：握手、viewer_hello（回放 0 条，hello 之后来的都是实时的）
export function hello(page, extra = {}) {
  page.open();
  page.push(Object.assign({ type: "viewer_hello", ok: true, ts: page.clock.now / 1000, share_since: 0, viewers: 1,
                            max_viewers: 12, read_only: true, replay_len: 0 }, extra));
  return page;
}

export const isShown = (el) => !el.classList.contains("hidden");
