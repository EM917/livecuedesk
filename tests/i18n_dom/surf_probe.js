/* 页面扫描（手机同看页、浮窗）的补充探针，只在 tests/i18n_dom/surfaces_scenarios.py 的场景里插：
   虚拟时钟之外的真时间 2200ms 时（scan.js 在 2500ms 收尾，探针先写出来，两份结果一起被取走）量几样 scan.js 不量的：
   在转的东西、被截断 / 被裁掉 / 出屏的字、页面上的 id 和能点的控件（手机页不许长出主窗口才有的东西）、
   几处颜色的计算值（报警小格、取景框的角）和令牌的值，最后一样：场景的 reach 里每个按钮滚到视口正中后点不点得到。结果写进 #surf-probe。 */
(function () {
  var S = window.__SCENARIO || {};
  function rect(el) { return el.getBoundingClientRect(); }
  function shown(el) { var r = rect(el); return r.width > 0 && r.height > 0; }
  function ownText(el) {
    for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && /\S/.test(n.nodeValue)) return true;
    return false;
  }
  function label(el) {
    return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.classList.length ? "." + el.classList[0] : "");
  }
  function color(value) {                      // 任何 CSS 颜色写法 → 计算后的 rgb()/rgba()
    var d = document.createElement("div");
    d.style.color = value; document.body.appendChild(d);
    var c = getComputedStyle(d).color;
    d.parentNode.removeChild(d);
    return c;
  }
  setTimeout(function () {
    var vw = window.innerWidth, out = { cut: [], offscreen: [], infinite: [], controls: [], ids: [], colors: {}, vars: {} };
    var exempt = S.cutExempt || [];
    function isExempt(el) { return exempt.some(function (sel) { return el.matches(sel); }); }
    var all = [document.body].concat([].slice.call(document.body.querySelectorAll("*")));
    all.forEach(function (el) {
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|PATH|CIRCLE|RECT)$/i.test(el.tagName)) return;
      var cs = getComputedStyle(el);
      ["", "::before", "::after"].forEach(function (pseudo) {
        var p = pseudo ? getComputedStyle(el, pseudo) : cs;
        if (p.animationName && p.animationName !== "none" && /infinite/.test(p.animationIterationCount)) {
          out.infinite.push(label(el) + pseudo + " " + p.animationName);
        }
      });
      if (!shown(el) && el !== document.body) return;
      var r = rect(el);
      if (ownText(el)) {
        if (cs.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) {
          out.cut.push({ at: label(el), why: "ellipsis", sw: el.scrollWidth, cw: el.clientWidth, text: el.textContent.trim().slice(0, 40) });
        }
        if ((cs.overflowX === "hidden" || cs.overflowX === "clip") && el.scrollWidth > el.clientWidth + 1 && !isExempt(el)) {
          out.cut.push({ at: label(el), why: "hidden-x", sw: el.scrollWidth, cw: el.clientWidth, text: el.textContent.trim().slice(0, 40) });
        }
        if (r.right > vw + 0.5 || r.left < -0.5) {
          out.offscreen.push({ at: label(el), left: r.left, right: r.right, text: el.textContent.trim().slice(0, 40) });
        }
      }
      if ((cs.overflowX === "auto" || cs.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1 && !isExempt(el)) {
        out.cut.push({ at: label(el), why: "scroll-x", sw: el.scrollWidth, cw: el.clientWidth, text: el.textContent.trim().slice(0, 40) });
      }
      if ((cs.overflowY === "hidden" || cs.overflowY === "clip") && el.scrollHeight > el.clientHeight + 1 && !isExempt(el)) {
        out.cut.push({ at: label(el), why: "hidden-y", sh: el.scrollHeight, ch: el.clientHeight, text: el.textContent.trim().slice(0, 40) });
      }
    });
    out.anims = (document.getAnimations ? document.getAnimations() : []).map(function (a) {
      var it = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming().iterations : null;
      return { name: a.animationName || a.transitionProperty || "?", state: a.playState, iterations: it === Infinity ? "infinite" : it };
    });
    [].forEach.call(document.querySelectorAll("button, input, select, textarea, a[href], [role=button], [contenteditable], summary"), function (el) {
      out.controls.push({ tag: el.tagName.toLowerCase(), id: el.id, cls: el.getAttribute("class") || "", shown: shown(el) });
    });
    out.ids = [].map.call(document.querySelectorAll("[id]"), function (el) { return el.id; });
    (S.colors || []).forEach(function (c) {
      var el = document.querySelector(c.sel);
      out.colors[c.key] = el ? getComputedStyle(el, c.pseudo || null)[c.prop] : null;
    });
    (S.vars || []).forEach(function (v) { out.vars[v] = color("var(" + v + ")"); });
    var bs = getComputedStyle(document.body);
    out.body = { bg: bs.backgroundColor, color: bs.color, scheme: getComputedStyle(document.documentElement).colorScheme,
                 prefersDark: window.matchMedia("(prefers-color-scheme: dark)").matches };
    // 能点到吗：每个按钮滚到视口正中（不是 scan.js 的 nearest，贴着边时会落在 sticky 的顶栏、底栏底下，那是量法的问题），
    // 看中心点上最上面的是不是它自己。放最后：滚动会改变后面的量
    out.reach = [];
    (S.reach || []).forEach(function (sel) {
      [].forEach.call(document.querySelectorAll(sel), function (el) {
        if (!shown(el)) return;
        el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        var r = rect(el), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        out.reach.push({ sel: sel, hit: !!top && (top === el || el.contains(top)), over: top ? label(top) : "", w: r.width, h: r.height,
                         text: (el.textContent || "").trim().slice(0, 30) });
      });
    });
    var s = document.createElement("script");
    s.type = "application/json"; s.id = "surf-probe"; s.textContent = JSON.stringify(out);
    document.body.appendChild(s);
  }, S.probeAt || 2200);
})();
