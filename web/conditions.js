/* 状态行（窗口顶部状态条下面那一行）的清单。

   这个文件只管「现在有哪几条、按什么次序、第一条是谁、另外还有几条」，不碰页面、不写字：
   每一种提示什么时候出现、什么时候消失，仍由 app.js 里原来管它的那段代码决定，那段代码只是不再自己
   去显示/隐藏一根条子，改成到这里登记（set）或撤掉（remove）；页面上怎么画由 app.js 的 renderConditions 照
   list() 的次序画。单独成文件是为了能用 node 直接测次序（tests/conditions.test.mjs）。

   次序：出问题（fail）> 要留意（attn）> 普通（info）；同一级里新登记的在前。
   「新」指第一次登记的先后：同一条只改了文字（比如倒计时每秒变一次）不算新，不会每秒跳到最前面；
   级别变了（识别延迟从黄变红）算一条新消息，排到新级别的最前面。撤掉再登记也算新的。
   data.top 为真的（精确命中的违禁词那几条）在同一级里排在别的前面，它们之间照旧新的在前。
   级别是显示颜色；data.was 是原来的级别（和显示颜色不一样时才有用，没给就当一样）：同色里原来更重的在前。 */

var COND_LEVELS = { fail: 0, attn: 1, info: 2 };

function condSameData(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  var ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (var i = 0; i < ka.length; i++) if (a[ka[i]] !== b[ka[i]]) return false;
  return true;
}

function createConditions() {
  var items = Object.create(null);   // id -> { id, level, seq, data }
  var seq = 0;
  var listeners = [];

  function notify() {
    for (var i = 0; i < listeners.length; i++) listeners[i]();
  }

  /* 登记或更新一条。level 只能是 fail / attn / info；data 原样交回给画的人（文字、按钮、要放进去的节点）。
     返回这一下有没有改变什么（没变就不通知，画的人不用重画）。 */
  function set(id, level, data) {
    if (!Object.prototype.hasOwnProperty.call(COND_LEVELS, level)) {
      throw new Error("conditions: unknown level " + level);
    }
    var cur = items[id];
    if (!cur) {
      items[id] = { id: id, level: level, seq: ++seq, data: data };
      notify();
      return true;
    }
    var changed = false;
    if (cur.level !== level) {
      cur.level = level;
      cur.seq = ++seq;
      changed = true;
    }
    if (!condSameData(cur.data, data)) {
      cur.data = data;
      changed = true;
    }
    if (changed) notify();
    return changed;
  }

  function remove(id) {
    if (!items[id]) return false;
    delete items[id];
    notify();
    return true;
  }

  /* on 为真就 set，否则 remove：原来写成 bar.classList.toggle("hidden", !on) 的地方照搬条件。 */
  function toggle(id, on, level, data) {
    return on ? set(id, level, data) : remove(id);
  }

  /* 撤掉 id 以 prefix 开头的所有条（一组按 key 分条登记的提示，整组重画前先清）。keep 里的 id 留着。 */
  function removePrefix(prefix, keep) {
    var gone = false;
    Object.keys(items).forEach(function (id) {
      if (id.indexOf(prefix) === 0 && !(keep && keep.indexOf(id) >= 0)) {
        delete items[id];
        gone = true;
      }
    });
    if (gone) notify();
    return gone;
  }

  function has(id) { return !!items[id]; }

  function get(id) {
    var it = items[id];
    return it ? { id: it.id, level: it.level, data: it.data } : null;
  }

  function list() {
    return Object.keys(items).map(function (id) { return items[id]; })
      .sort(function (a, b) {
        var d = COND_LEVELS[a.level] - COND_LEVELS[b.level];
        if (d !== 0) return d;
        var t = (b.data && b.data.top ? 1 : 0) - (a.data && a.data.top ? 1 : 0);
        if (t !== 0) return t;
        var w = COND_LEVELS[(a.data && a.data.was) || a.level] - COND_LEVELS[(b.data && b.data.was) || b.level];
        return w !== 0 ? w : b.seq - a.seq;
      })
      .map(function (it) { return { id: it.id, level: it.level, data: it.data }; });
  }

  function first() {
    var all = list();
    return all.length ? all[0] : null;
  }

  function count() { return Object.keys(items).length; }

  /* 「另有 N 条」的 N：第一条以外还有几条 */
  function more() { return Math.max(0, count() - 1); }

  /* 最重的级别（没有条时 null）：给状态条上的总灯用，它只看是不是 fail */
  function worst() {
    var f = first();
    return f ? f.level : null;
  }

  function onChange(fn) { listeners.push(fn); }

  return { set: set, remove: remove, toggle: toggle, removePrefix: removePrefix, has: has, get: get,
           list: list, first: first, count: count, more: more, worst: worst, onChange: onChange };
}

/* 一句提示里哪一段算「标题」（违禁词命中那几条的标题用状态色画，别的都是正文色）。字符串本身不拆开存，只在画的时候分两段：
   - 有冒号（中文「：」，或英文 ": " / 句末的 ":"）且冒号在前 48 个字以内：标题 = 到冒号为止（含冒号）；
   - 否则取第一句（「。！？」，或后面跟空白/结尾的 . ! ?）：标题 = 第一句（含句号）；
   - 都没有：整句是标题。
   网址里的 "http://"、版本号里的 "1.2"、时间里的 "19:58" 都不算（冒号、句点后面不是空白）。 */
var COND_TITLE_MAX = 48;

function splitTitle(text) {
  var s = String(text == null ? "" : text);
  var colon = -1;
  for (var i = 0; i < s.length && i < COND_TITLE_MAX; i++) {
    var ch = s.charAt(i);
    if (ch === "：") { colon = i; break; }
    if (ch === ":" && (i + 1 === s.length || /\s/.test(s.charAt(i + 1)))) { colon = i; break; }
  }
  if (colon >= 0) return { title: s.slice(0, colon + 1), rest: s.slice(colon + 1) };
  for (var j = 0; j < s.length; j++) {
    var c = s.charAt(j);
    if (c === "。" || c === "！" || c === "？") return { title: s.slice(0, j + 1), rest: s.slice(j + 1) };
    if ((c === "." || c === "!" || c === "?") && (j + 1 === s.length || /\s/.test(s.charAt(j + 1)))) {
      return { title: s.slice(0, j + 1), rest: s.slice(j + 1) };
    }
  }
  return { title: s, rest: "" };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { createConditions: createConditions, splitTitle: splitTitle,
                     COND_LEVELS: COND_LEVELS, COND_TITLE_MAX: COND_TITLE_MAX };
}
