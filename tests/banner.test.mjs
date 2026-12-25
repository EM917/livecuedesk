// 顶部状态横幅和更新条（专家审查 U6、U10、I8、I2；web/app.js renderStatusBanner / syncBannerCover / showZipKeepNote）。
//
// 页面在 node:vm 里真的跑一遍（脚手架见 tests/desktop-dom.mjs），中文页、英文页各走一遍：
//   U6  断网时 app/pipeline.py _wait_for_network 把同一句话既挂成红色持续提示、又发成 status：页面上只出现一次
//       （横幅收起、状态胶囊照常）；那条持续提示撤掉后横幅露出来；文字不一样的 status 照常显示；
//   U10 第一行是主行、换行以后都是详情：「接口不给流地址」那种横幅默认只露第一行（4003110 那句说明）和「详情」，
//       点开、再点收起，按钮的字不变；只有一行的没有按钮；
//   I8  status 带 paths 时每条路径是一行可复制的代码行（含空格的路径也整条复制），文字里那几行不再重复；
//       没有 paths 时不从文字里猜路径；
//   I2  ZIP 安装的更新条多一行：直接替换旧文件夹会丢东西；步骤在「详情」里，最后一行链接到 docs/install*.md 的文件清单。
// 横幅文字本身（中英两套、分行）由 tests/test_browser_login.py 钉着；这里的样例照它的输出抄来（虚构路径）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { runDesktop, leftoverChinese } from "./desktop-dom.mjs";

// ZIP 安装怎么更新：README 不再放这一节，搬进了 docs/install.md 和 docs/install.zh-CN.md
const installDoc = (name) => readFileSync(new URL("../docs/" + name, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const style = readFileSync(new URL("../web/style.css", import.meta.url), "utf8");

const ROOM = "https://www.tiktok.com/@luna_demo/live";
const T = 1700000000;
const PATHS = ["/opt/homebrew/bin/python3.14", "/Users/demo user/miniconda3/bin/python3.13"];

const TEXT = {
  zh: {
    network: (m) => "本机连不上 www.tiktok.com，已 " + m + " 分钟没有监听，网络恢复后自动重连",
    resolving: "正在解析直播流地址…",
    // app/pipeline.py browser_only_message：Safari 系统没给权限 + Chrome 没登录（从 .app 启动：没有「终端」那几句）
    blocked: "TikTok 不把这个直播间的流地址给程序（代码 4003110）。已自动重试 2 次，原因 TikTok 不说明；有时过一会儿再点「开始翻译」就好，有时整场都不给。\n" +
      "借用浏览器里的 TikTok 登录时观察到——Safari：系统没给权限；Chrome：没看到 TikTok 登录。\n" +
      "给 Python 打开「完全磁盘访问权限」：\n" +
      "1. 打开「系统设置」→「隐私与安全性」→「完全磁盘访问权限」。\n" +
      "2. 点「+」，按 ⌘⇧G，粘贴下面的路径，回车，点「打开」，再打开它的开关（每个都做一遍）：\n" +
      "「/opt/homebrew/bin/python3.14」\n" +
      "「/Users/demo user/miniconda3/bin/python3.13」\n" +
      "列表里它叫 python3.14、python3.13。\n" +
      "3. 按 ⌘Q 退出 LiveCueDesk，再打开。\n" +
      "加过了、开关也开着还不行，就在列表里选中它，点「−」删掉，重做第 2 步。\n" +
      "这个权限给的是 Python，用它跑的别的脚本也能读这台电脑上受保护的数据。不用了就把开关关掉。\n" +
      "在 Safari 或 Chrome 里登录一次 TikTok。\n" +
      "想现在就看：把直播间链接和浏览器里的 .flv 地址一起粘进来（中间空格隔开），一次约两周有效。也可以在浏览器里打开这个直播间，看看主播是不是在播。",
    lead: "TikTok 不把这个直播间的流地址给程序（代码 4003110）。已自动重试 2 次，原因 TikTok 不说明；有时过一会儿再点「开始翻译」就好，有时整场都不给。",
    // 没登录的那种：一段话，页面上 2 行
    short: "TikTok 不把这个直播间的流地址给程序（代码 4003110）。已自动重试 2 次，原因 TikTok 不说明；有时过一会儿再点「开始翻译」就好，有时整场都不给。借用浏览器里的 TikTok 登录时观察到——Chrome：没看到 TikTok 登录。在 Safari 或 Chrome 里登录一次 TikTok。想现在就看：把直播间链接和浏览器里的 .flv 地址一起粘进来（中间空格隔开），一次约两周有效。也可以在浏览器里打开这个直播间，看看主播是不是在播。",
    more: "详情", copy: "复制", copied: "已复制", selected: "已选中，按 ⌘C",
    zipAnchor: "zh-updating-zip", zipDoc: "install.zh-CN.md", docLink: "安装说明",
    zipMain: "直接替换旧文件夹会丢失设置和记录",
    zipSteps: ["1. 下载并解压新版本。",
      "2. 将旧文件夹中的设置、词表、字幕记录、审计日志、关注名单和弹幕规则复制到新文件夹。",
      "3. 打开新文件夹中的 LiveCueDesk。", "文件清单：安装说明"],
    // app/pipeline.py 流自然断开时的 status；识别排空期间字幕照常上屏，翻译失败横幅可能在这时顶出来
    reconnect: "直播流中断，正在重连…",
    // 专家审查 U4 改过：不猜原因、写明先点「停止」（tests/translate-fail-banner.test.mjs 钉着文字本身）
    transFail: "连续多条字幕没有译出来，字幕先显示原文（语音识别不受影响）。" +
      "一直这样的话，点「停止」后可以在「字幕 > 翻译引擎」里换一个引擎。",
    clockGap: "电脑时钟跳了一下",
    // app/browser_login.py no_login_notice：Safari 被系统拒绝读取（带完全磁盘访问权限那几步，分行）
    loginNotice: "读不到 Safari 里的 TikTok 登录，系统没给权限。\n要登录才能看的直播间可能连不上，别的照常。\n给 Python 打开「完全磁盘访问权限」：\n1. 打开「系统设置」→「隐私与安全性」→「完全磁盘访问权限」。\n2. 点「+」，按 ⌘⇧G，粘贴下面的路径，回车，点「打开」，再打开它的开关（每个都做一遍）：\n「/opt/homebrew/bin/python3.14」\n「/Users/demo user/miniconda3/bin/python3.13」\n列表里它叫 python3.14、python3.13。\n3. 按 ⌘Q 退出 LiveCueDesk，再打开。\n加过了、开关也开着还不行，就在列表里选中它，点「−」删掉，重做第 2 步。\n这个权限给的是 Python，用它跑的别的脚本也能读这台电脑上受保护的数据。不用了就把开关关掉。",
    loginShort: "Safari 里没有 TikTok 登录，去登录一下。要登录才能看的直播间可能连不上，别的照常。",
  },
  en: {
    network: (m) => "This computer can’t reach www.tiktok.com. Nothing has been monitored for " + m +
      " min. The app reconnects when the network is back.",
    resolving: "Getting the stream URL…",
    blocked: "TikTok didn’t provide a stream URL for this live stream (code 4003110). Retried 2 times. TikTok doesn’t say why. Sometimes it works if you click Start again a little later. Sometimes it doesn’t work for the whole stream.\n" +
      "Looked for a TikTok sign-in in your browsers. Safari: macOS hasn’t given access; Chrome: no TikTok sign-in found.\n" +
      "Turn on Full Disk Access for Python:\n" +
      "1. Open System Settings > Privacy & Security > Full Disk Access.\n" +
      "2. Click +, press ⌘⇧G, paste the path below, press Return, click Open, and turn on its switch (do this for each one):\n" +
      "“/opt/homebrew/bin/python3.14”\n" +
      "“/Users/demo user/miniconda3/bin/python3.13”\n" +
      "In the list it’s called python3.14, python3.13.\n" +
      "3. Press ⌘Q to quit LiveCueDesk, then open it again.\n" +
      "If it’s already in the list with its switch on and this still shows, select it, click −, and do step 2 again.\n" +
      "This gives access to Python, so any script it runs can read protected data on this computer. Turn the switch off when you no longer need it.\n" +
      "Sign in to TikTok once in Safari or Chrome.\n" +
      " To watch now, paste the live link and the .flv URL from your browser together, separated by a space. A .flv URL usually works for about two weeks. You can also open this live stream in your browser to check whether the streamer is live.",
    lead: "TikTok didn’t provide a stream URL for this live stream (code 4003110). Retried 2 times. TikTok doesn’t say why. Sometimes it works if you click Start again a little later. Sometimes it doesn’t work for the whole stream.",
    short: "TikTok didn’t provide a stream URL for this live stream (code 4003110). Retried 2 times. TikTok doesn’t say why. Sometimes it works if you click Start again a little later. Sometimes it doesn’t work for the whole stream. Looked for a TikTok sign-in in your browsers. Chrome: no TikTok sign-in found. Sign in to TikTok once in Safari or Chrome. To watch now, paste the live link and the .flv URL from your browser together, separated by a space. A .flv URL usually works for about two weeks. You can also open this live stream in your browser to check whether the streamer is live.",
    more: "Details", copy: "Copy", copied: "Copied", selected: "Selected. Press ⌘C",
    zipAnchor: "updating-zip", zipDoc: "install.md", docLink: "Install Guide",
    zipMain: "Replacing the old folder loses settings and records",
    zipSteps: ["1. Download and unzip the new version.",
      "2. Copy settings, word lists, transcripts, audit logs, marked viewers and comment rules from the old folder to the new one.",
      "3. Open LiveCueDesk in the new folder.", "File list: Install Guide"],
    reconnect: "The stream was interrupted. Reconnecting…",
    transFail: "The last several captions couldn’t be translated, so captions show the original text. " +
      "Speech recognition isn’t affected. If this continues, you can choose another engine in " +
      "Captions > Translation Engine after you click Stop.",
    clockGap: "The computer clock jumped",
    loginNotice: "Can’t read your TikTok sign-in from Safari. macOS hasn’t given the app access.\nStreams that need a sign-in may not connect. Other streams work as usual.\nTurn on Full Disk Access for Python:\n1. Open System Settings > Privacy & Security > Full Disk Access.\n2. Click +, press ⌘⇧G, paste the path below, press Return, click Open, and turn on its switch (do this for each one):\n“/opt/homebrew/bin/python3.14”\n“/Users/demo user/miniconda3/bin/python3.13”\nIn the list it’s called python3.14, python3.13.\n3. Press ⌘Q to quit LiveCueDesk, then open it again.\nIf it’s already in the list with its switch on and this still shows, select it, click −, and do step 2 again.\nThis gives access to Python, so any script it runs can read protected data on this computer. Turn the switch off when you no longer need it.",
    loginShort: "No TikTok sign-in found in Safari. Sign in there. Streams that need a sign-in may not connect. Other streams work as usual.",
  },
};

// 要复制到新文件夹的那几样（web/app.js showZipKeepNote；docs/install.md「Updating a zip install」一节列的是同一份）
const KEEP = ["settings.json", "banned_terms.txt", "glossary.txt", "logs/", "transcripts/", "profiles/", "brands/",
              "comment_guard/local/", "comment_guard/marked/"];

const shown = (el) => !el.classList.contains("hidden");

function hello(page, extra) {
  page.push({ type: "hello", config: Object.assign({ status: { state: "idle", detail: "" }, room_url: ROOM,
    version: "1.2.3" }, extra || {}) });
}
const status = (page, state, detail, more) => page.push(Object.assign({ type: "status", state, detail }, more || {}));
const incident = (page, id, level, text) => page.push({ type: "incident", id, level, text });

// 一块自己的字：直接挂在它下面的文字节点，加上状态行把第一段分出来的标题（<b class="cond-title">，app.js boldTitle：
// 画出来的第一段文字拆成「标题 + 正文」两截，字符串本身不拆不改）；按钮之类别的子元素不算。
// 原来只数文字节点，因为那时第一行整句就是一个文字节点；现在标题挪进了 <b>，不加上它整句就缺了前半
function ownText(el) {
  return el.childNodes
    .filter((n) => n.nodeType === 3 || (n.nodeType === 1 && n.cls.includes("cond-title")))
    .map((n) => n.textContent).join("");
}
// 收在「详情」后面的那一块；只有一行的没有
const restOf = (page) => page.el("status-banner").querySelector(".banner-rest");
// 横幅里每一块：{ kind: "line" | "path", text, rest }，rest = 在详情里。行的 text 只算它自己的字（第一行后面可能接着按钮）
function blocks(page) {
  const rest = restOf(page);
  const one = (el, inRest) => ({
    kind: el.cls.includes("banner-path") ? "path" : "line",
    text: el.cls.includes("banner-path") ? el.children[0].textContent
      : ownText(el),
    rest: inRest,
    el,
  });
  return page.el("status-banner").children.filter((el) => el !== rest).map((el) => one(el, false))
    .concat(rest ? rest.children.map((el) => one(el, true)) : []);
}
// 「详情」按钮（接在第一行的字后面）
const moreBtn = (page) => page.el("status-banner").querySelectorAll(".banner-more")[0] || null;
const folded = (page) => {
  const rest = restOf(page), btn = moreBtn(page);
  assert.equal(!!rest, !!btn, "有详情才有按钮");
  if (btn) assert.equal(btn.getAttribute("aria-expanded"), String(shown(rest)));
  return !!rest && !shown(rest);
};
// 收着时看得见的
const visible = (page) => blocks(page).filter((b) => !(folded(page) && b.rest));

for (const lang of ["zh", "en"]) {
  const W = TEXT[lang];

  // ---- U6 ----------------------------------------------------------------------------------------------
  test(lang + "：断网时同一句话只出现一次——持续提示在顶部，状态横幅收起，胶囊照常（U6）", () => {
    const page = runDesktop(lang);
    hello(page, { status: { state: "live", detail: "" } });
    const banner = page.el("status-banner");
    // 后端的顺序：先挂持续提示，再发 status（同一句）
    incident(page, "session:network", "error", W.network(1));
    status(page, "connecting", W.network(1));
    const bar = page.el("incident-bar");
    assert.equal(shown(bar), true);
    assert.equal(bar.textContent, W.network(1));
    assert.equal(shown(banner), false, "横幅不再重复同一句");
    assert.equal(page.el("status-dot").className, "dot connecting", "状态胶囊照常");
    // 每次重试两边都换成新的时长：仍只出现一次（中间那一下也不把旧的一句放出来）
    incident(page, "session:network", "error", W.network(2));
    assert.equal(shown(banner), false, "持续提示更新了文字，紧跟着的 status 还没到：横幅不闪出旧的那句");
    status(page, "connecting", W.network(2));
    assert.equal(shown(banner), false);
    // 持续提示撤掉：横幅露出来（和改之前一样，直到下一条 status）
    incident(page, "session:network", "clear");
    assert.equal(shown(bar), false);
    assert.equal(shown(banner), true, "持续提示撤掉后横幅出现");
    assert.equal(banner.textContent, W.network(2));
    status(page, "connecting", W.resolving);
    assert.equal(shown(banner), true);
    assert.equal(banner.textContent, W.resolving);
    if (lang === "en") assert.deepEqual(leftoverChinese(page), []);
  });

  test(lang + "：先有 status、后挂上同一句的持续提示也只出现一次；文字不一样的照常两处都显示（U6）", () => {
    const page = runDesktop(lang);
    hello(page, { status: { state: "live", detail: "" } });
    const banner = page.el("status-banner");
    status(page, "connecting", W.network(3));
    assert.equal(shown(banner), true);
    incident(page, "session:network", "error", "🔴 " + W.network(3));          // 开头的状态 emoji 不算
    assert.equal(shown(banner), false);
    status(page, "connecting", W.resolving);
    assert.equal(shown(banner), true, "说的不是同一句：横幅照常");
    assert.equal(shown(page.el("incident-bar")), true);
    // 重连（hello）时持续提示和状态一起回放：照样只出现一次
    hello(page, { status: { state: "connecting", detail: W.network(4) },
                  incidents: { "session:network": { id: "session:network", level: "error", text: W.network(4) } } });
    assert.equal(shown(banner), false);
    assert.equal(page.el("incident-bar").textContent, W.network(4));
  });

  // 横幅是共用的：「连续多条字幕翻译失败」那句（trackTranslateHealth）会整段换掉横幅里的字。翻译恢复、那句收起之后，
  // 持续提示再怎么变也不能把那句过时的话放出来（审查第 1 轮：重连中识别排空还在出字幕时，status 带着 detail）
  test(lang + "：翻译失败那句收起后，持续提示变了也不把它重新露出来；下一条 status 照常显示（U6）", () => {
    const page = runDesktop(lang);
    hello(page, { status: { state: "live", detail: "" } });
    const banner = page.el("status-banner");
    status(page, "connecting", W.reconnect);
    assert.equal(shown(banner), true);
    assert.equal(banner.textContent, W.reconnect);
    for (let id = 1; id <= 4; id++) page.push({ type: "caption", id, ts: T, original: "x", translate_state: "failed" });
    assert.equal(shown(banner), true);
    assert.equal(banner.textContent, W.transFail);
    page.push({ type: "caption", id: 5, ts: T, original: "y", translated: "z", translate_state: "ok" });
    assert.equal(shown(banner), false, "翻译恢复：那句收起");
    // 一条和横幅无关的持续提示挂上、撤掉，再撤一条根本不存在的 id：都不把翻译失败那句放出来
    incident(page, "session:clock_gap", "warn", W.clockGap);
    assert.equal(shown(banner), false, "持续提示挂上：翻译失败那句不能露出来");
    incident(page, "session:clock_gap", "clear");
    assert.equal(shown(banner), false);
    incident(page, "session:nothing_here", "clear");
    assert.equal(shown(banner), false);
    // 下一条带 detail 的 status 重画横幅：照常显示，持续提示的规则（U6）照常管它
    status(page, "connecting", W.reconnect);
    assert.equal(shown(banner), true);
    assert.equal(banner.textContent, W.reconnect);
    incident(page, "session:network", "error", W.reconnect);
    assert.equal(shown(banner), false, "和持续提示同一句：照旧只出现一次");
    incident(page, "session:network", "clear");
    assert.equal(shown(banner), true);
    assert.equal(banner.textContent, W.reconnect);
    if (lang === "en") assert.deepEqual(leftoverChinese(page), []);
  });

  test(lang + "：翻译失败期间来了一条带 detail 的 status，翻译恢复时横幅照 status 的规则显示，不忽隐忽现（U6）", () => {
    const page = runDesktop(lang);
    hello(page, { status: { state: "live", detail: "" } });
    const banner = page.el("status-banner");
    for (let id = 1; id <= 4; id++) page.push({ type: "caption", id, ts: T, original: "x", translate_state: "failed" });
    assert.equal(banner.textContent, W.transFail);
    status(page, "connecting", W.reconnect);                  // 横幅里换成了这句 status
    assert.equal(banner.textContent, W.reconnect);
    page.push({ type: "caption", id: 5, ts: T, original: "y", translated: "z", translate_state: "ok" });
    assert.equal(shown(banner), true, "那句 status 还是当下的：不跟着翻译恢复收起");
    assert.equal(banner.textContent, W.reconnect);
    incident(page, "session:clock_gap", "warn", W.clockGap);
    assert.equal(shown(banner), true);
    assert.equal(banner.textContent, W.reconnect);
    // detail 清空：收起，持续提示再变也不出来
    status(page, "live", "");
    assert.equal(shown(banner), false);
    incident(page, "session:clock_gap", "clear");
    assert.equal(shown(banner), false);
  });

  // ---- U10 ---------------------------------------------------------------------------------------------
  test(lang + "：「接口不给流地址」默认只露第一行和「详情」，能展开、收起（U10）", () => {
    const page = runDesktop(lang);
    hello(page);
    status(page, "error", W.blocked, { paths: PATHS });
    const banner = page.el("status-banner");
    assert.equal(shown(banner), true);
    assert.equal(folded(page), true);
    const seen = visible(page);
    assert.deepEqual(seen.map((b) => b.kind), ["line"]);
    assert.equal(seen[0].text, W.lead, "第一行就是 4003110 那句说明，一个字都没折掉");
    const more = moreBtn(page);
    assert.ok(seen[0].el.children.includes(more), "按钮接在第一行的字后面（行内），折着时只占这一行");
    assert.equal(more.textContent, W.more);
    assert.equal(more.getAttribute("aria-expanded"), "false");
    assert.equal(more.getAttribute("aria-label"), W.more + (lang === "zh" ? "：" : ": ") + W.lead);
    // 展开：全部步骤都在，路径是两行代码行
    more.click();
    assert.equal(folded(page), false);
    assert.equal(more.textContent, W.more, "展开后字不变，只有箭头转向");
    assert.equal(more.getAttribute("aria-expanded"), "true");
    const all = visible(page);
    const lines = W.blocked.split("\n").map((l) => l.trim());     // 每行去掉首尾空白再画
    assert.equal(all.length, lines.length, "每行一块");
    assert.ok(all[0].el.children.includes(more), "展开后按钮不挪位置");
    assert.deepEqual(all.filter((b) => b.kind === "line").map((b) => b.text),
                     lines.filter((l) => !PATHS.some((p) => l.includes(p))));
    assert.deepEqual(all.filter((b) => b.kind === "path").map((b) => b.text), PATHS);
    // 收起
    more.click();
    assert.equal(folded(page), true);
    assert.equal(more.textContent, W.more);
    // 同一句重发（比如重连回放）、只是次数变了，都不把中控展开的那一下收回去；主行换了一件事才收起
    more.click();
    status(page, "error", W.blocked, { paths: PATHS });
    assert.equal(folded(page), false);
    const again = W.blocked.replace(/2( 次| times)/, "3$1");
    assert.notEqual(again, W.blocked);
    status(page, "error", again, { paths: PATHS });
    assert.equal(folded(page), false, "第几次变了：还开着");
    status(page, "error", W.blocked.replace(W.lead, W.reconnect), { paths: PATHS });
    assert.equal(folded(page), true, "换了一件事：收起");
    if (lang === "en") assert.deepEqual(leftoverChinese(page), []);
  });

  test(lang + "：只有一行的变体（没登录、借到登录仍不给）没有「详情」（U10）", () => {
    const page = runDesktop(lang);
    hello(page);
    status(page, "error", W.short);
    const banner = page.el("status-banner");
    assert.equal(folded(page), false);
    assert.deepEqual(blocks(page).map((b) => b.kind), ["line"]);
    assert.equal(banner.textContent, W.short);
    assert.equal(moreBtn(page), null);
    // 先来一条带详情的、点开，再来一条只有一行的：详情和按钮跟着没了；带详情的再来是收着的
    status(page, "error", W.blocked, { paths: PATHS });
    assert.equal(folded(page), true);
    moreBtn(page).click();
    status(page, "error", W.short);
    assert.equal(banner.textContent, W.short);
    assert.equal(moreBtn(page), null);
    status(page, "error", W.blocked, { paths: PATHS });
    assert.equal(folded(page), true);
  });

  // 约定（BANNER_FOLD_LINES = 1）：第一行是主行，有第二行就收着。状态横幅和持续提示是同一个约定。
  // 空行和首尾空白不算行（按行画时去掉）
  test(lang + "：主行 + 换行 + 详情——一行没有按钮；两行就只露第一行；空行不算（状态横幅，BANNER_FOLD_LINES）", () => {
    const page = runDesktop(lang);
    hello(page);
    status(page, "error", W.lead);
    assert.equal(folded(page), false, "一行：没有详情");
    assert.equal(moreBtn(page), null);
    status(page, "error", W.lead + "\n\n  \n");
    assert.equal(moreBtn(page), null, "后面只有空行仍算一行");
    status(page, "error", W.lead + "\n\ntwo\n");
    assert.equal(folded(page), true, "两行：第二行起收着");
    assert.ok(moreBtn(page));
    assert.deepEqual(visible(page).map((b) => b.text), [W.lead]);
    assert.deepEqual(blocks(page).map((b) => b.text), [W.lead, "two"], "收着的那几行还在，只是藏起来");
  });

  test(lang + "：主行 + 换行 + 详情——持续提示同样一行没有按钮、两行收着（BANNER_FOLD_LINES）", () => {
    const page = runDesktop(lang);
    hello(page, { status: { state: "live", detail: "" } });
    // 这一条现在带 ×（2026-11-11，排在文字后面）：文字那一截是 × 前面的那个元素
    const span = () => page.el("incident-bar").children[0].children.filter((c) => !c.cls.includes("incident-close")).pop();
    const more = () => span().children.find((el) => el.cls.includes("banner-more"));
    incident(page, "login-unreadable", "warn", "one");
    assert.equal(more(), undefined, "一行：没有按钮");
    assert.equal(page.el("incident-bar").textContent, "one");
    incident(page, "login-unreadable", "warn", "one\ntwo");
    assert.ok(more(), "两行：收着");
    assert.equal(more().textContent, W.more);
    assert.equal(ownText(span()), "one");
    assert.equal(span().querySelector(".incident-rest").textContent, "two");
  });

  test(lang + "：GPU 加速装好那条（mlx-ready）画绿点，别的普通提示还是灰的", () => {
    const page = runDesktop(lang);
    hello(page, { status: { state: "idle", detail: "" } });
    incident(page, "mlx-ready", "info", "one\ntwo");
    incident(page, "session:other", "info", "three");
    const rows = page.el("incident-bar").children;
    assert.equal(rows.length, 2);
    const by = (text) => rows.find((r) => r.textContent.includes(text));
    assert.ok(by("one").cls.includes("ok"), "办成了的：绿");
    assert.ok(by("one").cls.includes("cond-info"), "样式认的是这两个类一起：" + by("one").cls);
    assert.ok(!by("three").cls.includes("ok"));
  });

  // 「没有读到 TikTok 登录」那条持续提示带完全磁盘访问权限那几步时，读到登录之前一直挂在顶部、直播中也在，全展开 1000 宽下
  // 八九行（审查第 1 轮）：和状态横幅一样，默认只露第一行和「详情」
  test(lang + "：带详情的持续提示默认只露第一行和「详情」，能展开、收起，重画时保留（U10）", () => {
    const page = runDesktop(lang);
    hello(page, { status: { state: "live", detail: "" } });
    incident(page, "login-unreadable", "warn", W.loginNotice);
    const row = () => page.el("incident-bar").children[0];
    const span = () => row().children.filter((c) => !c.cls.includes("incident-close")).pop();
    const more = () => span().children.find((el) => el.cls.includes("banner-more"));
    const rest = () => span().children.find((el) => el.cls.includes("incident-rest"));
    const lines = W.loginNotice.split("\n");
    const head = () => ownText(span());
    assert.equal(head(), lines[0], "第一行：登录优先那一步看到了什么、授权那几步的头一句");
    assert.equal(more().textContent, W.more);
    assert.equal(more().getAttribute("aria-expanded"), "false");
    assert.equal(shown(rest()), false, "其余几行折着");
    assert.equal(rest().textContent, lines.slice(1).join("\n"), "折着的是其余每一行，一个字不少");
    for (const p of PATHS) assert.ok(rest().textContent.includes(p), p);
    // 展开：按钮就地切换，不重画整排
    const btn = more();
    btn.click();
    assert.equal(more(), btn);
    assert.equal(shown(rest()), true);
    assert.equal(btn.textContent, W.more, "展开后字不变，只有箭头转向");
    assert.equal(btn.getAttribute("aria-expanded"), "true");
    // 别的持续提示挂上、撤掉（整排重画）：展开的还展开着
    incident(page, "session:clock_gap", "warn", W.clockGap);
    assert.equal(page.el("incident-bar").children.length, 2);
    assert.equal(shown(rest()), true, "重画后保留展开");
    assert.equal(more().getAttribute("aria-expanded"), "true");
    incident(page, "session:clock_gap", "clear");
    assert.equal(shown(rest()), true);
    // 收起
    more().click();
    assert.equal(shown(rest()), false);
    assert.equal(more().textContent, W.more);
    // 文字变了（分钟数、路径）：还是这条提示，照旧展开着
    more().click();
    incident(page, "login-unreadable", "warn", W.loginNotice.replace("python3.14", "python3.15"));
    assert.equal(shown(rest()), true, "文字变了还开着");
    // 撤掉再挂上：收着
    incident(page, "login-unreadable", "clear");
    incident(page, "login-unreadable", "warn", W.loginNotice);
    assert.equal(shown(rest()), false);
    // 一段话的那种（没有完全磁盘访问权限那几步）不折、没有按钮，和改之前一样
    incident(page, "login-unreadable", "warn", W.loginShort);
    assert.equal(more(), undefined);
    assert.equal(rest(), undefined);
    assert.equal(page.el("incident-bar").textContent, W.loginShort);
    if (lang === "en") assert.deepEqual(leftoverChinese(page), []);
  });

  // ---- I8 ----------------------------------------------------------------------------------------------
  test(lang + "：status 带 paths 时每条路径一行，各有「复制」，带空格的路径整条复制（I8）", async () => {
    const page = runDesktop(lang);
    const copied = [];
    page.sandbox.navigator.clipboard = { writeText: (t) => { copied.push(t); return Promise.resolve(); } };
    hello(page);
    status(page, "error", W.blocked, { paths: PATHS });
    const rows = blocks(page).filter((b) => b.kind === "path");
    assert.equal(rows.length, 2);
    for (const [i, row] of rows.entries()) {
      const [code, btn] = row.el.children;
      assert.equal(code.tagName, "CODE");
      assert.equal(code.textContent, PATHS[i], "整条路径，没有引号");
      assert.equal(code.getAttribute("translate"), "no");
      assert.equal(btn.textContent, W.copy);
      assert.ok(row.el.cls.includes("fix-command"), "复用 #fix-command 的样子");
      btn.click();
      await Promise.resolve();
      assert.equal(copied[i], PATHS[i]);
      assert.equal(btn.textContent, W.copied);
    }
    assert.equal(copied[1], "/Users/demo user/miniconda3/bin/python3.13", "带空格的路径一个字不少");
    // 文字里那两行换成了代码行：同一个路径在横幅里只出现一次
    const text = blocks(page).filter((b) => b.kind === "line").map((b) => b.text).join("\n");
    for (const p of PATHS) assert.equal(text.includes(p), false, p);
    // 剪贴板不给用：至少帮着选中
    delete page.sandbox.navigator.clipboard;
    const btn = blocks(page).filter((b) => b.kind === "path")[0].el.children[1];
    btn.click();
    assert.equal(btn.textContent, W.selected);
    if (lang === "en") assert.deepEqual(leftoverChinese(page), []);
  });

  test(lang + "：没有 paths 就不从文字里认路径；paths 里有、文字里没有的路径接在最后（I8）", () => {
    const page = runDesktop(lang);
    hello(page);
    status(page, "error", W.blocked);                         // 同一段文字，没带 paths
    assert.equal(blocks(page).filter((b) => b.kind === "path").length, 0, "不按「以 / 开头」之类的规则猜");
    const lines = blocks(page).filter((b) => b.kind === "line").map((b) => b.text);
    assert.ok(lines.includes(lang === "zh" ? "「/opt/homebrew/bin/python3.14」" : "“/opt/homebrew/bin/python3.14”"));
    // 带了 paths、文字是别的（比如以后改了措辞）：路径照样有可复制的一行，排在文字后面
    status(page, "error", W.lead, { paths: [PATHS[1]] });
    const got = blocks(page);
    assert.deepEqual(got.map((b) => b.kind), ["line", "path"]);
    assert.equal(got[1].text, PATHS[1]);
  });

  // ---- I2 ----------------------------------------------------------------------------------------------
  test(lang + "：ZIP 安装的更新条写明直接替换会丢设置和记录，步骤在「详情」里、链到安装文档里的文件清单（I2）", () => {
    const page = runDesktop(lang);
    hello(page);
    page.push({ type: "update_available", version: "9.9.9", can_auto: false, url: "https://example.invalid/dl" });
    const bar = page.el("update-bar");
    const note = bar.children.find((el) => el.cls.includes("update-zip-note"));
    assert.ok(note, "ZIP 安装多一行说明");
    assert.equal(shown(note), true);
    assert.ok(note.querySelector(".ln-name").textContent.startsWith(W.zipMain), "主行一直露着");
    assert.ok(note.querySelector(".lamp").cls.includes("warn"));
    const more = note.querySelector(".dtl-btn"), body = note.querySelector(".dtl-body");
    assert.equal(more.textContent, W.more);
    assert.equal(more.getAttribute("aria-expanded"), "false");
    assert.equal(shown(body), false, "步骤默认收着");
    assert.deepEqual(body.children.map((p) => p.textContent), W.zipSteps);
    more.click();
    assert.equal(shown(body), true);
    const link = body.children[body.children.length - 1].children.find((el) => el.tagName === "A");
    assert.equal(link.textContent, W.docLink);
    assert.equal(link.href, "https://github.com/EM917/livecuedesk/blob/main/docs/" + W.zipDoc + "#" + W.zipAnchor);
    assert.equal(link.target, "_blank");
    // 安装文档里真有这个锚点，那一节列的是同一份清单，并写明审计日志在 logs/
    const doc = installDoc(W.zipDoc);
    const at = doc.indexOf('<a id="' + W.zipAnchor + '"></a>');
    assert.ok(at > 0, W.zipDoc + " 缺锚点 " + W.zipAnchor);
    const end = doc.indexOf("\n<a id=", at + 10);
    const section = doc.slice(at, end < 0 ? undefined : end);
    for (const name of KEEP) assert.ok(section.includes("`" + name.replace(/\/$/, "") ), name + " 不在 " + W.zipDoc + " 那一节");
    assert.ok(section.includes(lang === "zh" ? "审计日志" : "audit log"));
    // profiles/、brands/ 只拷自己的 .txt（整个文件夹拷过去会把新版本自带的 *.example.txt 换成旧的）
    assert.ok(section.includes(lang === "zh" ? "`profiles/`、`brands/` 里你自己的 `.txt`" : "your own `.txt` files in `profiles/` and `brands/`"), section);
    // 能自动更新的安装：这一行收起
    page.push({ type: "update_available", version: "9.9.10", can_auto: true, url: "https://example.invalid/rel" });
    assert.equal(shown(note), false);
    assert.equal(bar.children.filter((el) => el.cls.includes("update-zip-note")).length, 1, "不重复建");
    if (lang === "en") assert.deepEqual(leftoverChinese(page), []);
  });
}

test("样式：横幅和提示里的「详情」不把那一行撑高；路径行在横幅里有上下空；ZIP 说明独占一行", () => {
  assert.match(style, /\.banner-more \{ margin: -2px 0 -2px 8px; vertical-align: top; \}/);
  // 路径行上下各空 6px：状态行里的横幅左对齐，路径行不再靠 auto 居中（原来写 margin: 6px auto），改 margin: 6px 0 + text-align: left
  assert.match(style, /\.status-banner \.banner-path \{[^}]*margin: 6px 0; text-align: left/);
  assert.match(style, /\.update-zip-note \{[^}]*flex-basis: 100%/);
  // 「完全磁盘访问权限」那几步分了行：自检那一行和「没有读到登录」那条持续提示都照着换行显示
  assert.match(style, /\.sc-item \.sc-fix \{[^}]*white-space: pre-line/);
  assert.match(style, /\.incident > span \{ white-space: pre-line; \}/);
  // 主行不加粗不上色，只靠灯；和按级别上色的两条权重一样，必须写在它们后面才盖得住
  assert.ok(style.indexOf(".incident .cond-title, .status-banner .cond-title {") > style.indexOf(".cond-attn .cond-title {"));
  assert.ok(style.indexOf(".cond-attn .cond-title {") > style.indexOf(".cond-fail .cond-title {"));
  // × 对着第一行：详情展开后不跟着跑到中间
  assert.match(style, /\.incident-close \{\s*position: absolute; right: 12px; top: 8px;/);
});
