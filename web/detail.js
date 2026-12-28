// i18n: done
/* 详情层：全窗口共用的「按钮 + 展开的详情」，和标准的一行（圆点 名称 状态 按钮 箭头）。
   主行只写名称和状态，句子放在详情里，点行尾的箭头或「详情」才展开。app.js 开头建一份（createDetails(document)），
   自检、顶上提示、每场回顾、商品清单、设置都用它，别处不再自己写「点一下切 .hidden」。

   几条规矩（tests/detail.test.mjs 钉着）：
   - 按钮的字展开后不变，只有箭头转向（箭头是 style.css 画的，看 aria-expanded）；
   - 开着哪几条按「键」记在内存里：整块重画、换了位置都不丢，刷新页面回到收起；
   - 详情的字一直在页面里、只是用 .hidden 藏着：漏翻的扫描不用点开也查得到。
   id 用 setAttribute 写、箭头不用 <svg>：测试里的几种假页面 id 只读、没有 createElementNS。 */

"use strict";

// 浏览器里 L 是 i18n.js 定义的全局函数；node 测试里从 i18n.js 取
if (typeof L === "undefined") { var I18N_ = require("./i18n.js"); var L = I18N_.L; }

function createDetails(doc) {
  var open = Object.create(null);   // 键 → 展开那一刻的 sig；没有这个键 = 收着
  var recs = Object.create(null);   // 键 → 页面上此刻的那一份 { btn, body, sig, empty, lines, onToggle, paint }
  var ids = Object.create(null);    // 键 → 详情块的 id：重画后还是同一个
  var seq = 0;

  function newRec(key, btn) {
    var rec = { btn: btn, body: null, sig: "", empty: false, lines: null, onToggle: null };
    rec.paint = function () {
      if (key in open && open[key] !== rec.sig) delete open[key];   // 说的已经是另一件事：收起
      var on = key in open && !rec.empty;
      rec.body.classList.toggle("hidden", !on);
      btn.classList.toggle("hidden", rec.empty);
      btn.setAttribute("aria-expanded", on ? "true" : "false");
    };
    btn.addEventListener("click", function () {
      if (key in open) delete open[key]; else open[key] = rec.sig;
      rec.paint();
      if (rec.onToggle) rec.onToggle(key in open);
    });
    return rec;
  }

  /* 给一对「按钮 + 详情块」接上开合，返回按钮。放在哪由调用的人定。
     key 必填，「区:名」；body 必填，详情块的节点；name 这一行的名称，拼读屏名用；word 按钮上的字，不给就只有箭头；
     btn 页面里本来就有的按钮，不给就新建；sig 这段详情说的是哪件事，变了就收起；cls 额外类名；onToggle(open) 开合以后。
     页面里写死的按钮：带着 hidden 的等 fill 填了详情才露出来，不带的（详情的字写死在页面里）一直露着。
     同一颗按钮再接一次只换详情，不会点一下切两回。一个键同一时刻只能画一份（详情块的 id 按键给）。 */
  function attach(o) {
    var key = o.key, btn = o.btn, body = o.body, rec = recs[key];
    if (!key || !body) throw new Error("detail: attach needs key and body");
    if (!btn) {
      btn = doc.createElement("button");
      btn.setAttribute("type", "button");
      btn.className = (o.word ? "btn small dtl-btn dtl-word" : "dtl-btn") + (o.cls ? " " + o.cls : "");
      if (o.word) btn.textContent = o.word;
    }
    if (!rec || rec.btn !== btn) {
      rec = recs[key] = newRec(key, btn);
      rec.empty = !!o.btn && btn.classList.contains("hidden");
    }
    if (o.name) btn.setAttribute("aria-label", (o.word || L("详情", "Details")) + L("：", ": ") + o.name);
    if (!body.getAttribute("id")) body.setAttribute("id", ids[key] || (ids[key] = "dtl-" + (++seq)));
    body.classList.add("dtl-body");
    btn.setAttribute("aria-controls", body.getAttribute("id"));
    if (rec.body !== body) rec.lines = null;
    rec.body = body;
    rec.sig = o.sig == null ? "" : String(o.sig);
    rec.onToggle = o.onToggle || null;
    rec.paint();
    return btn;
  }

  /* 换掉已经接好的那一对的详情，每行一个 <p>。没有行时按钮一起藏。字没变就不重画（正在选字复制的不被打断） */
  function fill(key, lines, sig) {
    var rec = recs[key];
    if (!rec) return;
    var list = lines || [], drawn = list.join("\n");
    rec.sig = sig == null ? "" : String(sig);
    if (rec.lines !== drawn) {
      rec.lines = drawn;
      while (rec.body.firstChild) rec.body.removeChild(rec.body.firstChild);
      list.forEach(function (t) {
        var p = doc.createElement("p");
        p.textContent = t;
        rec.body.appendChild(p);
      });
    }
    rec.empty = !list.length;
    rec.paint();
  }

  /* 键以 prefix 开头、又不在 keep 里的：忘掉它展开着（提示撤掉了，下次再挂出来是收着的） */
  function forget(prefix, keep) {
    Object.keys(open).forEach(function (k) {
      if (k.indexOf(prefix) !== 0 || (keep && keep.indexOf(k) >= 0)) return;
      delete open[k];
      if (recs[k]) recs[k].paint();
    });
  }

  /* 整块重画时包一层：键盘焦点原来在哪颗详情按钮上，还给新画的那一颗；焦点在别处就不碰 */
  function keepFocus(redraw) {
    var had = doc.activeElement, key = null;
    if (had) Object.keys(recs).forEach(function (k) { if (recs[k].btn === had) key = k; });
    redraw();
    var next = key ? recs[key].btn : null, now = doc.activeElement;
    if (next && next !== had && (!now || now === had || now === doc.body)) next.focus({ preventScroll: true });
  }

  return { attach: attach, fill: fill, forget: forget, keepFocus: keepFocus };
}

/* 标准的一行，只管摆、不管开合：圆点一列、名称左对齐、状态靠右、按钮和箭头贴最右，详情在下面整行展开。
   o = { tag, cls, tone, name, sr, value, note, action, more, body }
   tag 默认 div；tone "on" 绿 / "warn" 黄 / "fail" 红 / "" 灰（空心圈）；name、value、note 给字或节点；
   sr 只给读屏听的级别（圆点读屏看不见）；action 标准按钮；more 是 details.attach 返回的那颗；body 是同一次 attach 的详情块 */
function statusLine(doc, o) {
  function put(tag, cls, parent, content) {
    var el = doc.createElement(tag);
    el.className = cls;
    if (content != null) {
      if (typeof content === "object") el.appendChild(content);
      else el.textContent = String(content);
    }
    parent.appendChild(el);
    return el;
  }
  var root = doc.createElement(o.tag || "div");
  root.className = "ln" + (o.cls ? " " + o.cls : "");
  var head = put("div", "ln-head" + (o.action || o.more ? "" : " ln-bare"), root);   // ln-bare：右边空出箭头那一格
  put("span", "lamp" + (o.tone ? " " + o.tone : ""), head).setAttribute("aria-hidden", "true");
  var name = put("span", "ln-name", head, o.name);
  if (o.sr) put("span", "sr-only", name, o.sr);
  put("span", "ln-value", head, o.value);
  if (o.action) head.appendChild(o.action);
  if (o.more) head.appendChild(o.more);
  if (o.note) put("div", "ln-note", root, o.note);
  if (o.body) root.appendChild(o.body);
  return root;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { createDetails: createDetails, statusLine: statusLine };
}
