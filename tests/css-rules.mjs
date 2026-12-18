// 样式表和页面的小解析器，给「样子钉牢」的测试用（tests/viewer-look.test.mjs、tests/float-look.test.mjs）。不是测试文件。
//
// 以前那几条测试只看顶层、只认选择器原样（比如只取第一条 `.f-caption`、先把 @media 整段删掉再找），换个写法就绕过去了：
// 写进 @media、换成复合选择器（`.dot.denied`、`section.f-caption`）、在后面再写一条盖掉前面的。这里把整份样式拆成一条条规则
// （@media / @supports 里的也拆出来，记下它在哪个 @media 里），选择器拆到「真正被选中的那一段」（最后一段复合选择器），
// 再拿页面上的元素去对：这一段有没有可能选中它。测试就能对「每一条规则」查，不管写在哪、怎么写。
//
//   cssRules(css)         → [{ selectors: [...], decls: [{ prop, value, important }], media: "" | "@media (...)" }]
//                           @keyframes / @font-face 这类不选元素的记成 { atRule }；@import 这类记成 { atStatement }
//   htmlTree(html)        → 页面上每个元素 { tag, id, cls, attrs, parent, children, raw }（HTML 注释先去掉）
//   ancestorsOf(el)       → 从父亲一直到 <html>
//   subjectOf(selector)   → 最后一段复合选择器 { tag, ids, classes, attrs, pseudos, pseudoElement }
//   compoundsOf(selector) → 每一段复合选择器（组合符 空格 > + ~ 拆开）
//   couldMatch(c, el, dyn) → 往宽里算：这一段有没有可能选中 el（类名可以是脚本后加的，见函数说明）
//   matchesExactly(c, el) → 照 el 现在的 tag / id / 类严格算（:not() 也算），给「某一种状态下」用
//   hides(decl, kind, vars) → 这一句声明会不会让元素看不见（kind：self 元素本身、ancestor 外面一层、button 按钮还要点得到；
//                           vars 是 cssVars(rules)，var(--x) 照每一种值算；阈值见 hidesOne）

// 在 ()、[]、引号外面按 sep 拆
export function splitTop(s, sep) {
  const out = [];
  let cur = "", depth = 0, q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      cur += ch;
      if (ch === "\\") cur += s[++i] ?? "";
      else if (ch === q) q = null;
      continue;
    }
    if (ch === "\\") { cur += ch + (s[++i] ?? ""); continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

const squashWs = (s) => s.replace(/\s+/g, " ").trim();

function parseDecls(body) {
  return splitTop(body, ";").map((part) => {
    const i = part.indexOf(":");
    if (i <= 0) throw new Error("看不懂的声明：" + part);
    let prop = part.slice(0, i).trim();
    if (!prop.startsWith("--")) prop = prop.toLowerCase();
    let value = squashWs(part.slice(i + 1));
    const important = /!\s*important\s*$/i.test(value);
    if (important) value = value.replace(/\s*!\s*important\s*$/i, "");
    return { prop, value, important };
  });
}

// 找和 src[open] 那个 { 配对的 }
function matchBrace(src, open) {
  let d = 0, q = null;
  for (let k = open; k < src.length; k++) {
    const ch = src[k];
    if (q) { if (ch === "\\") k++; else if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; continue; }
    if (ch === "{") d++;
    else if (ch === "}") { d--; if (d === 0) return k; }
  }
  return -1;
}

// 里面还是规则的 @ 块：拆进去，记下套在哪个 @ 里
const GROUPING = /^(media|supports|layer|document|-moz-document|scope|starting-style|container)$/;

function walk(src, media, out) {
  let i = 0;
  while (i < src.length) {
    let j = i, q = null, depth = 0;
    for (; j < src.length; j++) {
      const ch = src[j];
      if (q) { if (ch === "\\") j++; else if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") { q = ch; continue; }
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (depth === 0 && (ch === "{" || ch === ";" || ch === "}")) break;
    }
    const prelude = src.slice(i, j).trim();
    if (j >= src.length) {
      if (prelude) throw new Error("样式表结尾不完整：" + prelude);
      break;
    }
    if (src[j] === ";") { if (prelude) out.push({ atStatement: prelude, media }); i = j + 1; continue; }
    if (src[j] === "}") throw new Error("多出来一个 }，前面是：" + prelude);
    const k = matchBrace(src, j);
    if (k < 0) throw new Error("括号不配对：" + prelude);
    const body = src.slice(j + 1, k);
    if (prelude.startsWith("@")) {
      const name = /^@([\w-]+)/.exec(prelude)[1].toLowerCase();
      if (GROUPING.test(name)) walk(body, (media ? media + " " : "") + squashWs(prelude), out);
      else out.push({ atRule: squashWs(prelude), media, body });
    } else {
      // Safari 15.4 不认嵌套规则；真写了也照样要查，不许从这里漏过去
      if (/[{}]/.test(body)) throw new Error("规则里套规则（嵌套写法）：" + prelude);
      out.push({ selectors: splitTop(prelude, ","), decls: parseDecls(body), media, text: squashWs(prelude) });
    }
    i = k + 1;
  }
}

export function cssRules(css) {
  const out = [];
  walk(css.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, ""), "", out);
  return out;
}

// ---- 选择器 ----

// 一段复合选择器：标签、#id、.类、[属性]、:伪类、::伪元素。CSS 转义（\- 、\66 这类）照浏览器的意思还原
export function parseCompound(str) {
  const c = { text: str, tag: "", ids: [], classes: [], attrs: [], pseudos: [], pseudoElement: "" };
  let i = 0;
  const ident = () => {
    let out = "";
    while (i < str.length) {
      const ch = str[i];
      if (ch === "\\") {
        const hex = /^[0-9a-fA-F]{1,6}\s?/.exec(str.slice(i + 1));
        if (hex) { out += String.fromCodePoint(parseInt(hex[0].trim(), 16)); i += 1 + hex[0].length; }
        else { out += str[i + 1] ?? ""; i += 2; }
        continue;
      }
      if (/[\w\u0080-￿-]/.test(ch)) { out += ch; i++; } else break;
    }
    return out;
  };
  const balanced = (open, close) => {      // str[i] 是 open，返回里面的字，i 停在 close 后面
    let d = 0, q = null;
    const start = i + 1;
    for (; i < str.length; i++) {
      const ch = str[i];
      if (q) { if (ch === "\\") i++; else if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") { q = ch; continue; }
      if (ch === open) d++;
      else if (ch === close) { d--; if (d === 0) { i++; return str.slice(start, i - 1); } }
    }
    throw new Error("选择器括号不配对：" + str);
  };
  if (str[i] === "*") { c.tag = "*"; i++; }
  else if (/[a-zA-Z\\]/.test(str[i] || "")) c.tag = ident().toLowerCase();
  while (i < str.length) {
    const ch = str[i];
    if (ch === "#") { i++; c.ids.push(ident()); }
    else if (ch === ".") { i++; c.classes.push(ident()); }
    else if (ch === "[") {
      const inner = balanced("[", "]");
      const m = /^\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))\s*([iIsS])?)?\s*$/.exec(inner);
      if (!m) throw new Error("看不懂的属性选择器：[" + inner + "]");
      c.attrs.push({ name: m[1].toLowerCase(), op: m[2] || "", value: m[3] ?? m[4] ?? m[5] ?? "", ci: /i/i.test(m[6] || "") });
    } else if (ch === ":") {
      const isEl = str[i + 1] === ":";
      i += isEl ? 2 : 1;
      const name = ident().toLowerCase();
      const arg = str[i] === "(" ? balanced("(", ")") : "";
      if (isEl || ["before", "after", "first-line", "first-letter"].includes(name)) c.pseudoElement = name;
      else c.pseudos.push({ name, arg });
    } else {
      throw new Error("看不懂的选择器：" + str);
    }
  }
  return c;
}

export function compoundsOf(selector) {
  const parts = [];
  let cur = "", depth = 0, q = null;
  const flush = () => { if (cur.trim()) parts.push(cur.trim()); cur = ""; };
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (q) { cur += ch; if (ch === "\\") cur += selector[++i] ?? ""; else if (ch === q) q = null; continue; }
    if (ch === "\\") { cur += ch + (selector[++i] ?? ""); continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (depth === 0 && (/\s/.test(ch) || ch === ">" || ch === "+" || ch === "~")) { flush(); continue; }
    cur += ch;
  }
  flush();
  return parts.map(parseCompound);
}

export const subjectOf = (selector) => {
  const all = compoundsOf(selector);
  return all[all.length - 1];
};

function attrTest(a, value) {
  let v = value == null ? "" : String(value);
  let want = a.value;
  if (a.ci) { v = v.toLowerCase(); want = want.toLowerCase(); }
  switch (a.op) {
    case "": return v !== "";
    case "=": return v === want;
    case "~=": return v.split(/\s+/).includes(want);
    case "|=": return v === want || v.startsWith(want + "-");
    case "^=": return want !== "" && v.startsWith(want);
    case "$=": return want !== "" && v.endsWith(want);
    case "*=": return want !== "" && v.includes(want);
    default: return true;
  }
}

// 往宽里算：这一段复合选择器有没有可能选中 el。
//   标签、#id、[id…]、:root 必须对得上；别的属性、伪类（:hover、:not() 之类）一律当成可能成立。
//   类：一个类都没写 → 只看标签和 id；写了类 → 至少有一个是 el 身上的（HTML 里写的，或 dyn 里列的脚本会加的），
//   其余的类当成脚本随时可能加上去（比如 `.frame.x`、`.dot.denied` 都算选得中；`.retranslate-hint` 选不中取景框）。
const IS_LIKE = /^(is|where|matches|any|-webkit-any|-moz-any)$/;

export function couldMatch(c, el, dyn = []) {
  if (!c || c.pseudoElement) return false;
  if (c.tag && c.tag !== "*" && c.tag !== el.tag) return false;
  if (c.pseudos.some((p) => p.name === "root") && el.tag !== "html") return false;
  if (c.ids.some((id) => id !== el.id)) return false;
  for (const a of c.attrs) if (a.name === "id" && !attrTest(a, el.id)) return false;
  // :is() / :where()：括号里那几个，至少一个选得中才算；选得中就算有了着落（`:is(.f-caption)` 只选字幕那一块）
  let viaIs = false;
  for (const p of c.pseudos) {
    if (!IS_LIKE.test(p.name)) continue;
    if (!splitTop(p.arg, ",").some((x) => couldMatch(subjectOf(x), el, dyn))) return false;
    viaIs = true;
  }
  const known = new Set(el.cls.concat(dyn));
  const named = c.classes.slice();
  let fuzzy = false;
  for (const a of c.attrs) {
    if (a.name !== "class") continue;
    if (a.op === "~=") named.push(a.value);
    else if (a.op === "=") named.push(...a.value.split(/\s+/).filter(Boolean));
    else fuzzy = fuzzy || attrTest(a, [...known].join(" "));
  }
  if (!named.length && !c.attrs.some((a) => a.name === "class")) return true;
  return c.ids.length > 0 || fuzzy || viaIs || named.some((k) => known.has(k));
}

// 照 el 现在的样子严格算（给「连接灯在被拒的那几种状态下」这种具体状态用）
export function matchesExactly(c, el) {
  if (!c || c.pseudoElement) return false;
  if (c.tag && c.tag !== "*" && c.tag !== el.tag) return false;
  if (c.pseudos.some((p) => p.name === "root") && el.tag !== "html") return false;
  if (c.ids.some((id) => id !== el.id)) return false;
  if (c.classes.some((k) => !el.cls.includes(k))) return false;
  for (const a of c.attrs) {
    if (a.name === "id" && !attrTest(a, el.id)) return false;
    if (a.name === "class" && !attrTest(a, el.cls.join(" "))) return false;
  }
  for (const p of c.pseudos) {
    if (p.name === "not" && splitTop(p.arg, ",").some((x) => matchesExactly(parseCompound(x), el))) return false;
    if (IS_LIKE.test(p.name) && !splitTop(p.arg, ",").some((x) => matchesExactly(subjectOf(x), el))) return false;
  }
  return true;
}

// ---- 页面 ----

const VOID = new Set(["meta", "link", "br", "img", "input", "hr", "source", "wbr", "area", "base", "col", "embed", "param", "track"]);

export function htmlTree(html) {
  const src = html.replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
  const all = [];
  const root = { tag: "#root", children: [] };
  let cur = root;
  const re = /<(\/?)([a-zA-Z][\w-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  let m;
  while ((m = re.exec(src))) {
    const [raw, close, tagRaw, attrStr, selfClose] = m;
    const tag = tagRaw.toLowerCase();
    if (close) {
      let n = cur;
      while (n !== root && n.tag !== tag) n = n.parent || root;
      if (n !== root) cur = n.parent || root;
      continue;
    }
    const attrs = {};
    attrStr.replace(/([^\s=/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g, (_, k, a, b, c) => {
      attrs[k.toLowerCase()] = a ?? b ?? c ?? "";
      return "";
    });
    const el = { tag, id: attrs.id || "", cls: (attrs.class || "").split(/\s+/).filter(Boolean), attrs,
                 parent: cur === root ? null : cur, children: [], raw: squashWs(raw) };
    cur.children.push(el);
    all.push(el);
    if (tag === "script" || tag === "style") {          // 里面不是元素
      const end = src.indexOf("</" + tag, re.lastIndex);
      re.lastIndex = end < 0 ? src.length : end;
      if (!selfClose) cur = el;
    } else if (!selfClose && !VOID.has(tag)) {
      cur = el;
    }
  }
  return all;
}

export function ancestorsOf(el) {
  const out = [];
  for (let p = el.parent; p; p = p.parent) out.push(p);
  return out;
}

// ---- 看不见 ----

// 长度折成 px 来比：em / rem 按 16px，ch / ex 按 8px；百分比和屏宽屏高按 320 宽的手机（字号的百分比按 16px 的百分之几）；
// min() / max() / clamp() 照算；calc() 和别的算不出来，返回 NaN（不算藏）
function lengthPx(s, mode) {
  s = String(s).trim();
  let m = /^(min|max|clamp)\((.*)\)$/i.exec(s);
  if (m) {
    const name = m[1].toLowerCase();
    const args = splitTop(m[2], ",").map((a) => lengthPx(a, mode));
    const known = args.filter((n) => !Number.isNaN(n));
    if (name === "min") return known.length ? Math.min(...known) : NaN;     // 哪一个算得出来就够小了
    if (name === "clamp") return args.length === 3 ? args[2] : NaN;         // 上限
    return known.length === args.length ? Math.max(...args) : NaN;
  }
  m = /^([-+]?\d*\.?\d+)(px|em|rem|ch|ex|pt|%|vh|vw|vmin|vmax|dvh|svh|lvh)?$/i.exec(s);
  if (!m) return NaN;
  const n = Number(m[1]), u = (m[2] || "px").toLowerCase();
  if (u === "px") return n;
  if (u === "pt") return n * 4 / 3;
  if (u === "em" || u === "rem") return n * 16;
  if (u === "ch" || u === "ex") return n * 8;
  if (u === "%" && mode === "font") return n * 0.16;
  return n * 3.2;
}
const tiny = (v, limit, mode) => { const n = lengthPx(v, mode); return !Number.isNaN(n) && n < limit; };
// 透不透明：transparent、alpha < 0.3 的 rgba / hsla / 斜杠写法、#rgba / #rrggbbaa
function seeThrough(v) {
  if (v === "transparent") return true;
  let m = /^#([0-9a-f]{4}|[0-9a-f]{8})$/.exec(v);
  if (m) {
    const h = m[1];
    return (h.length === 4 ? parseInt(h[3], 16) / 15 : parseInt(h.slice(6), 16) / 255) < 0.3;
  }
  m = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\((.*)\)$/.exec(v);
  if (!m) return false;
  const slash = splitTop(m[1], "/");
  const commas = splitTop(m[1], ",");
  const a = slash.length === 2 ? slash[1] : commas.length === 4 ? commas[3] : null;
  if (a == null) return false;
  const n = a.endsWith("%") ? parseFloat(a) / 100 : parseFloat(a);
  return !Number.isNaN(n) && n < 0.3;
}
// 挪走：任何一个长度往回超过 20px，或往前超过 300px（百分比、屏宽屏高照 320 宽折算）
function farAway(v) {
  for (const m of v.matchAll(/([-+]?\d*\.?\d+)(px|em|rem|ch|ex|pt|%|vh|vw|vmin|vmax|dvh|svh|lvh)(?![\w-])/gi)) {
    const n = lengthPx(m[1] + m[2], "len");
    if (n <= -20 || n >= 300) return true;
  }
  return false;
}
const SIZE = /^(width|height|max-width|max-height|block-size|inline-size|max-block-size|max-inline-size)$/;
const OFFSET = /^(left|top|right|bottom|inset(-[\w-]+)?|margin(-[\w-]+)?|text-indent|translate|transform)$/;

// 阈值（换写法也算）：
//   宽 / 高 / 最大宽高 < 6px（灯是 8–10px）；字号 < 9px（这几页最小的字 11–12px）；字色 alpha < 0.3；
//   opacity < 0.5；scale 小于 0.3；任何 clip-path / clip；位置、外边距、缩进、平移往回超过 20px 或往前超过 300px
function hidesOne(p, v, kind) {
  if (p === "display" && v === "none") return true;
  if (p === "visibility" && /^(hidden|collapse)$/.test(v)) return true;
  if (p === "content-visibility" && v === "hidden") return true;
  if (p === "opacity") {
    const n = v.endsWith("%") ? parseFloat(v) / 100 : parseFloat(v);
    if (!Number.isNaN(n) && n < 0.5) return true;
  }
  if ((kind === "button" || kind === "ancestor-of-button") && p === "pointer-events" && v === "none") return true;
  // 字色、字号会传给里面的字：外面一层写成透明、极小也一样看不见
  if (p === "color" && seeThrough(v)) return true;
  if (p === "font-size" && tiny(v, 9, "font")) return true;
  if (kind === "ancestor" || kind === "ancestor-of-button") return false;
  if (SIZE.test(p) && tiny(v, 6, "len")) return true;
  if ((p === "transform" || p === "scale") && [...v.matchAll(/(?:scale[xyz3d]*\(|^)\s*([-+]?\d*\.?\d+)(?![\w.%])/g)].some((m) => Math.abs(Number(m[1])) < 0.3)) return true;
  if ((p === "clip-path" || p === "clip") && !/^(none|auto)$/.test(v)) return true;
  if (OFFSET.test(p) && farAway(v)) return true;
  return false;
}

// 自定义属性（--x）都记下来，var(--x) 照每一种可能的值去算
export function cssVars(rules) {
  const vars = new Map();
  for (const r of rules) {
    for (const d of r.decls || []) {
      if (!d.prop.startsWith("--")) continue;
      if (!vars.has(d.prop)) vars.set(d.prop, []);
      vars.get(d.prop).push(d.value);
    }
  }
  return vars;
}
function expandVars(v, vars, depth = 0) {
  const m = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/.exec(v);
  if (!m || depth > 4) return [v];
  const opts = (vars && vars.get(m[1])) || (m[2] != null ? [m[2].trim()] : [""]);
  const out = [];
  for (const o of opts) out.push(...expandVars(v.slice(0, m.index) + o + v.slice(m.index + m[0].length), vars, depth + 1));
  return out.slice(0, 64);
}

export function hides(d, kind = "self", vars = null) {
  return expandVars(String(d.value), vars).some((v) => hidesOne(d.prop, v.toLowerCase().trim(), kind));
}
