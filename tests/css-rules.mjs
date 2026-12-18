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
//   hides(decl, kind)     → 这一句声明会不会让元素看不见（kind：self 元素本身、ancestor 外面一层、button 按钮还要点得到）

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
export function couldMatch(c, el, dyn = []) {
  if (!c || c.pseudoElement) return false;
  if (c.tag && c.tag !== "*" && c.tag !== el.tag) return false;
  if (c.pseudos.some((p) => p.name === "root") && el.tag !== "html") return false;
  if (c.ids.some((id) => id !== el.id)) return false;
  for (const a of c.attrs) if (a.name === "id" && !attrTest(a, el.id)) return false;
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
  return c.ids.length > 0 || fuzzy || named.some((k) => known.has(k));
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

const isZero = (v) => /^[-+]?0*\.?0+(px|em|rem|%|vh|vw|vmin|vmax|dvh|svh|lvh|ch|ex|pt|cm|mm|in|q)?$/i.test(v);
// 负得很远：-100px 以上、或者 -50 个 em / % / 屏宽屏高 以上（挪到屏幕外面）
const farNegative = (v) => {
  for (const m of v.matchAll(/-\s*(\d+(?:\.\d+)?)\s*(px|em|rem|%|vh|vw|vmin|vmax|dvh|svh|lvh|ch)?/gi)) {
    const n = Number(m[1]), unit = (m[2] || "").toLowerCase();
    if (unit === "px" ? n >= 100 : n >= 50) return true;
  }
  return false;
};

export function hides(d, kind = "self") {
  const p = d.prop, v = String(d.value).toLowerCase();
  if (p === "display" && /^none$/.test(v)) return true;
  if (p === "visibility" && /^(hidden|collapse)$/.test(v)) return true;
  if (p === "content-visibility" && v === "hidden") return true;
  if (p === "opacity") {
    const n = v.endsWith("%") ? parseFloat(v) / 100 : parseFloat(v);
    if (!Number.isNaN(n) && n < 0.5) return true;
  }
  if ((kind === "button" || kind === "ancestor-of-button") && p === "pointer-events" && v === "none") return true;
  // 字色、字号会传给里面的字：外面一层写成透明、0 也一样看不见
  if (p === "color" && /^(transparent|rgba\([^)]*,\s*0*\.?0+\s*\)|hsla\([^)]*,\s*0*\.?0+\s*\))$/.test(v)) return true;
  if (p === "font-size" && isZero(v)) return true;
  if (kind === "ancestor" || kind === "ancestor-of-button") return false;
  if (/^(width|height|max-width|max-height|block-size|inline-size|max-block-size|max-inline-size)$/.test(p) && isZero(v)) return true;
  if (p === "transform" && /scale[xyz3d]*\(\s*[-+]?0*\.?0+\s*[,)]/.test(v)) return true;
  if ((p === "clip-path" || p === "clip") && !/^(none|auto)$/.test(v)) return true;
  if (/^(left|top|right|bottom|inset(-[\w-]+)?|margin(-[\w-]+)?|text-indent|translate|transform)$/.test(p) && farNegative(v)) return true;
  return false;
}
