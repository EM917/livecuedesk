/* Turns what was typed or pasted into a stream address. It accepts a full link, shared text with a link
 * in it, "@username" or a bare username (completed into a stream address).
 * Input it cannot read returns null and the caller reports it: a guessed address sent to the backend
 * would only bring back an error that points the wrong way.
 * It is a separate file so it can be tested: tests/normalize.test.mjs covers these rules. */
function normalizeRoomInput(raw) {
  "use strict";
  raw = raw.trim();
  // URL 只含 ASCII：遇到中文/全角标点即截断（分享文本是"快看…/live！超好看"这种）
  var m = raw.match(/https?:\/\/[\x21-\x7e]+/);
  if (m) {
    return m[0].replace(/[!?.,;:)\]'"<>]+$/, "");   // 再剥掉粘在结尾的标点/引号
  }
  var name = raw.replace(/^@/, "");
  var domainLike = /\.(com|net|org|tv|cn|co|io|me|app|xyz|live)$/i.test(name) ||
                   raw.indexOf("/") !== -1;
  if (/^[A-Za-z0-9._]+$/.test(name) && !domainLike) {
    return "https://www.tiktok.com/@" + name + "/live";
  }
  if (raw.indexOf(".") !== -1 || raw.indexOf("/") !== -1) {
    if (!/^https?:\/\//.test(raw)) {
      return "https://" + raw.replace(/^\/+/, "");
    }
    return raw;
  }
  return null;   // 中文昵称、带空格的文字等——不是地址也不是用户名
}

/* Node 测试环境导出；浏览器里作为全局函数被 app.js 使用 */
if (typeof module !== "undefined" && module.exports) {
  module.exports = normalizeRoomInput;
}
