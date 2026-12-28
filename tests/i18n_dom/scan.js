/* G10：虚拟时间约 2500ms 时收集英文模式下仍含 CJK 的文字与属性，写进 #i18n-scan。 */
(function () {
  var CJK = /[　-〿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;
  var ATTRS = ["title", "aria-label", "placeholder", "alt"];
  // 数据区两种标法（用户决定 6）：名字（主播名、观众名、品牌名、词条、模型名、链接）标 translate=no；
  // 正文（字幕、弹幕、报警原话及其译文）要留给浏览器「翻译此页」，不标 translate，只带 class
  // i18n-data。两种都豁免；「翻译中…」这类界面提示两样都不带，照查
  var DATA_CLASS = "i18n-data";
  function isData(el) {
    return el.getAttribute("translate") === "no" || el.classList.contains(DATA_CLASS);
  }
  function skipText(node) {                       // 文字：祖先是数据区，或是 script / style，就豁免
    for (var el = node.parentElement; el; el = el.parentElement) {
      if (isData(el) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) return true;
    }
    return false;
  }
  function skipAttrs(el) {                        // 属性：只有**祖先**是数据区才豁免，元素自己标的不算
    for (var p = el.parentElement; p; p = p.parentElement) if (isData(p)) return true;
    return false;
  }
  function mirrorsData(el, v) {                   // 属性只是把自己里面 translate=no 那段数据原样再写一遍（#active-brand-tag 的 title 就是品牌名）；
    var marked = el.querySelectorAll('[translate="no"]');   // 或者是「标签 · 数据」：标签那一半不含 CJK、数据那一半原样等于里面的数据（品牌 · 名字 / Brand · {name}）
    var cut = v.indexOf(" · "), label = cut > 0 ? v.slice(0, cut) : null, rest = cut > 0 ? v.slice(cut + 3) : null;
    for (var i = 0; i < marked.length; i++) {
      if (marked[i].textContent === v) return true;
      if (label !== null && !CJK.test(label) && marked[i].textContent === rest) return true;
    }
    return false;
  }
  function where(el) {
    var parts = [];
    for (var e = el; e && e.nodeType === 1 && parts.length < 4; e = e.parentElement) {
      parts.unshift(e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.classList.length ? "." + e.classList[0] : ""));
    }
    return parts.join(" > ");
  }
  // 量一个元素：位置、尺寸、文字宽（Range，抓省略号）、能不能点到（中心点上最上面的就是它或它里面的东西）、在不在窗口里。
  // 供终局扫描和场景里的 mark 步骤共用（fake_ws.js 经 window.__I18N_MEASURE 调）
  function record(el) {
    var r = el.getBoundingClientRect();
    var cs = getComputedStyle(el), rg = document.createRange();
    rg.selectNodeContents(el);
    var inner = r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
              - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
    var vw = window.innerWidth, vh = window.innerHeight, hit = false, over = "";
    if (r.width > 0 && r.height > 0) {
      // 比窗口还高 / 宽的（展开的闪购面板）：取它露在窗口里那一块的中心；其余照旧取自己的中心，中心在窗口外就算点不到
      var big = r.height > vh || r.width > vw;
      var vl = Math.max(r.left, 0), vr = Math.min(r.right, vw), vt = Math.max(r.top, 0), vb = Math.min(r.bottom, vh);
      var cx = big ? (vl + vr) / 2 : (r.left + r.right) / 2, cy = big ? (vt + vb) / 2 : (r.top + r.bottom) / 2;
      if (big ? (vr > vl && vb > vt) : (cx >= 0 && cx < vw && cy >= 0 && cy < vh)) {
        var top = document.elementFromPoint(cx, cy);
        hit = !!top && (top === el || el.contains(top));
        if (!hit && top) over = top.tagName.toLowerCase() + (top.id ? "#" + top.id : "") + (top.className && top.className.baseVal === undefined ? "." + String(top.className).split(" ")[0] : "");
      }
    }
    var tr = rg.getBoundingClientRect();
    return { textRight: tr.right, textLeft: tr.left, visibility: cs.visibility, opacity: parseFloat(cs.opacity), padR: parseFloat(cs.paddingRight),
             scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, width: r.width, right: r.right, left: r.left,
             textWidth: rg.getBoundingClientRect().width, innerWidth: inner,
             fontSize: parseFloat(cs.fontSize), bdB: parseFloat(cs.borderBottomWidth),
             mask: cs.maskImage || cs.webkitMaskImage || "",   // 渐隐（mask-image 的计算值，没有是 none）
             height: r.height, top: r.top, bottom: r.bottom, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
             scrollTop: el.scrollTop, hit: hit, over: over, disabled: !!el.disabled, cmdLock: el.getAttribute("data-cmd-lock"), confirm: el.getAttribute("data-confirm"),
             expanded: el.getAttribute("aria-expanded"),
             inView: r.width > 0 && r.height > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= vw + 0.5 && r.bottom <= vh + 0.5,
             radBL: parseFloat(cs.borderBottomLeftRadius), radBR: parseFloat(cs.borderBottomRightRadius),     // 第二步收尾 15 条：圆角、大小写、下划线、框、字重、字色、外边距
             tt: cs.textTransform, td: cs.textDecorationLine, shadow: cs.boxShadow, fw: cs.fontWeight, color: cs.color,
             minH: parseFloat(cs.minHeight), display: cs.display, marginLeft: parseFloat(cs.marginLeft), marginRight: parseFloat(cs.marginRight), bg: cs.backgroundColor,
             bs: cs.borderTopStyle, lh: parseFloat(cs.lineHeight), pos: cs.position,     // 第三步首页：灯的虚线、行高、定位
             text: (el.textContent || "").trim().slice(0, 60), cls: el.getAttribute("class") || "" };
  }
  // 挪来挪去的四样东西在哪：父元素、前一个和后一个兄弟（id；没有 id 的写第一个 class 或标签名；没有是 ""）
  function tagOf(n) { return n ? (n.id || String(n.getAttribute("class") || "").split(" ")[0] || n.tagName.toLowerCase()) : ""; }
  function placed(sel) {
    // 假页面（tests/translate-no.test.mjs 的替身 document）没有 querySelector：当没找到
    var el = typeof document.querySelector === "function" ? document.querySelector(sel) : null;
    return el ? { parent: tagOf(el.parentElement), next: tagOf(el.nextElementSibling), prev: tagOf(el.previousElementSibling) } : null;
  }
  window.__I18N_MEASURE = {
    one: function (sel) { var el = document.querySelector(sel); return el ? record(el) : null; },
    many: function (sel) { return [].slice.call(document.querySelectorAll(sel)).map(record); },
    // 滚到看得见再量（点得到的判断：用户可以滚过去）
    reach: function (sel) {
      return [].slice.call(document.querySelectorAll(sel)).map(function (el) {
        if (el.getBoundingClientRect().width > 0) el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });   // 瞬时：#history 上有 scroll-behavior: smooth，不关的话量的时候还没滚到
        return record(el);
      });
    }
  };
  // 到了 scanAt 而场景里的点击、steps 还没做完（机器忙，一连串定时器各晚一点；最紧的场景只留了 0.12 秒）：等做完再量，
  // 不然少的是场景自己的步骤，红的是装置不是页面。最多多等 10 秒，等了多久写进 waited（等满了 tests/test_i18n_dom.py 判失败：步骤断在半路）
  var waited = 0;
  setTimeout(function collect() {
    if ((window.__I18N_REC || {}).busy && waited < 10000) { waited += 20; setTimeout(collect, 20); return; }
    var out = { cjk: [], bridge: [], confirms: [], measure: {}, waited: waited };
    var w = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
    for (var n = w.nextNode(); n; n = w.nextNode()) {  // 隐藏元素也扫
      if (CJK.test(n.nodeValue) && !skipText(n)) out.cjk.push({ at: where(n.parentElement), text: n.nodeValue.trim().slice(0, 80) });
    }
    document.querySelectorAll("*").forEach(function (el) {
      if (skipAttrs(el)) return;
      ATTRS.forEach(function (a) {
        var v = el.getAttribute(a);
        if (v && CJK.test(v) && !mirrorsData(el, v)) out.cjk.push({ at: where(el) + " @" + a, text: v.slice(0, 80) });
      });
    });
    if (CJK.test(document.title)) out.cjk.push({ at: "document.title", text: document.title });
    var rec = window.__I18N_REC || {};
    (rec.confirms || []).forEach(function (t) { if (CJK.test(t)) out.cjk.push({ at: "confirm", text: t.slice(0, 80) }); });
    out.bridge = rec.bridge || [];
    out.confirms = rec.confirms || [];               // 全部原生弹窗（不论语言）：用来核对场景里的点击真的点到了
    var M = window.__I18N_MEASURE;
    ((window.__SCENARIO || {}).measure || []).forEach(function (sel) { out.measure[sel] = M.one(sel); });
    out.all = {};
    ((window.__SCENARIO || {}).measureAll || []).forEach(function (sel) { out.all[sel] = M.many(sel); });
    out.doc = { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
                bodyScrollWidth: document.body.scrollWidth, scrollHeight: document.documentElement.scrollHeight,
                clientHeight: document.documentElement.clientHeight, scrollY: window.scrollY };
    out.movables = {};
    ["#target-lang-wrap", "#clear-btn", "#flash-panel", "#share-panel"].forEach(function (sel) { out.movables[sel] = placed(sel); });
    out.marks = rec.marks || [];
    out.viewport = { width: window.innerWidth, height: window.innerHeight };
    var s = document.createElement("script");
    s.type = "application/json"; s.id = "i18n-scan"; s.textContent = JSON.stringify(out);
    document.body.appendChild(s);
  }, (window.__SCENARIO || {}).scanAt || 2500);
})();
