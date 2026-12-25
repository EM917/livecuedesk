/* G10 装置：替换 WebSocket，按 window.__SCENARIO 推消息、点元素、记下原生弹窗和 JS 桥调用。只在测试页里注入。 */
(function () {
  var S = window.__SCENARIO || {};
  var rec = window.__I18N_REC = { confirms: [], bridge: [], sent: [], marks: [], busy: true };   // busy：场景里的点击和 steps 还没做完（scan.js 等它）
  var liveWS = null;
  window.confirm = function (t) { rec.confirms.push(String(t)); return false; };
  window.alert = function (t) { rec.confirms.push(String(t)); };
  window.prompt = function (t) { rec.confirms.push(String(t)); return null; };
  if (S.page === "desktop") {                     // pywebview 桥：任何方法都记下来并返回已完成的 Promise
    window.pywebview = { api: new Proxy({}, { get: function (_, name) {
      return function () { rec.bridge.push([String(name)].concat([].slice.call(arguments))); return Promise.resolve(null); };
    } }) };
  }
  var dead = false;
  function FakeWS(url) {
    var ws = this; this.url = url; this.readyState = 0; liveWS = this;
    if (dead) { setTimeout(function () { ws.readyState = 3; if (ws.onclose) ws.onclose({ code: 1006, reason: "", wasClean: false }); }, 20); return; }
    setTimeout(function () {
      ws.readyState = 1; if (ws.onopen) ws.onopen({});
      (S.messages || []).forEach(function (m) { if (ws.onmessage) ws.onmessage({ data: JSON.stringify(m) }); });
      if (S.close) {                               // 离线横幅、手机 denied/full：推完就关
        ws.readyState = 3; if (ws.onclose) ws.onclose({ code: S.close.code || 1006, reason: "", wasClean: false });
      }
    }, 20);
  }
  FakeWS.CONNECTING = 0; FakeWS.OPEN = 1; FakeWS.CLOSING = 2; FakeWS.CLOSED = 3;
  FakeWS.prototype.send = function (d) {
    rec.sent.push(String(d));
    var m = {}; try { m = JSON.parse(d); } catch (e) { return; }
    var reply = (S.replies || {})[m.type], ws = this;  // 例：disk_inventory → {type:"disk", ...}
    if (reply) setTimeout(function () { if (ws.onmessage) ws.onmessage({ data: JSON.stringify(reply) }); }, 10);
  };
  FakeWS.prototype.close = function () {};
  window.WebSocket = FakeWS;

  // 场景里的 steps（点击之后依次做）：{wait:ms} {push:[消息]} {click:选择器} {scroll:选择器, top:数字|"bottom", pushAfter:[消息]}
  // {clickAll:选择器}（匹配的每一个都点一下：扫版面前把详情先全部点开；带 aria-expanded 的只点还收着的） {focus:选择器} {set:选择器, value} {mark:名字, sel:[选择器], all:[选择器], reach:[选择器]}（记一次量的结果，终局扫描一并交出）
  function runSteps() {
    var steps = S.steps || [], k = 0, M = window.__I18N_MEASURE;
    function go() {
      if (k >= steps.length) {                     // 只有点击、没有 steps 的：最后一下点完再留 60ms，回包和重排落定了才算做完
        setTimeout(function () { rec.busy = false; }, steps.length ? 0 : 60);
        return;
      }
      var st = steps[k++], el;
      if (st.wait != null) { setTimeout(go, st.wait); return; }
      if (st.drop) {          // 和本机后台断开：当前连接关掉，以后再连也连不上（真走完 20 秒那条线）
        dead = true;
        if (liveWS) { liveWS.readyState = 3; if (liveWS.onclose) liveWS.onclose({ code: 1006, reason: "", wasClean: false }); }
      }
      if (st.push) st.push.forEach(function (m) { if (liveWS && liveWS.onmessage) liveWS.onmessage({ data: JSON.stringify(m) }); });
      if (st.click) { el = document.querySelector(st.click); if (el) el.click(); }
      if (st.clickAll) [].slice.call(document.querySelectorAll(st.clickAll)).forEach(function (b) {
        if (b.getAttribute("aria-expanded") !== "true") b.click();
      });
      if (st.focus) { el = document.querySelector(st.focus); if (el) el.focus(); }   // 键盘走到它上面（同 Tab）
      if (st.scroll) {
        el = document.querySelector(st.scroll);
        if (el) {              // 同用户的手：先来一下滚轮（页面据此认「用户在翻」，700ms 内的滚动才算），再瞬时滚过去（列表上有 scroll-behavior: smooth）
          el.dispatchEvent(new WheelEvent("wheel", { deltaY: st.top === "bottom" ? 100 : -100, bubbles: true }));
          el.scrollTo({ top: st.top === "bottom" ? el.scrollHeight : st.top, behavior: "instant" });
          // 滚完紧跟着在同一个任务里来消息：位置已经变了、scroll 事件要下一帧才来，正是「翻上去的那一刻来一句」的空档
          if (st.pushAfter) st.pushAfter.forEach(function (m) { if (liveWS && liveWS.onmessage) liveWS.onmessage({ data: JSON.stringify(m) }); });
        }
      }
      if (st.set) {
        el = document.querySelector(st.set);
        if (el) { el.value = st.value; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }
      }
      if (st.mark) {
        var m = { name: st.mark, one: {}, all: {}, reach: {}, body: document.body.className };
        (st.sel || []).forEach(function (q) { m.one[q] = M.one(q); });
        (st.all || []).forEach(function (q) { m.all[q] = M.many(q); });
        (st.reach || []).forEach(function (q) { m.reach[q] = M.reach(q); });
        rec.marks.push(m);
      }
      setTimeout(go, st.after == null ? 60 : st.after);
    }
    go();
  }
  window.addEventListener("load", function () {
    if (S.page === "desktop") window.dispatchEvent(new Event("pywebviewready"));
    var i = 0, clicks = S.clicks || [];
    function next() {
      if (!clicks.length) { runSteps(); return; }                              // 依次点：展开设置各行、输入说明、同看面板、换主播并武装、磁盘勾选、rotate
      if (i >= clicks.length) return;
      var step = clicks[i++], el;
      if (typeof step === "string") {
        el = document.querySelector(step); if (el) el.click();
      } else if (step && step.select) {            // 下拉换一项：同用户的操作，改 value 再发 change（「字幕译成」的就地提示要这样才弹）
        el = document.querySelector(step.select);
        if (el) { el.value = step.value; el.dispatchEvent(new Event("change", { bubbles: true })); }
      }
      if (i >= clicks.length) { runSteps(); return; }
      setTimeout(next, 60);
    }
    setTimeout(next, 100);                         // 等上面 20ms 的消息先到：load 常早于它，先点的行会被 hello 重画收起
  });
})();
