// 闪购浮层顶部那一排「开始」「停止」「继续」「打开闪购助手」的接线（web/index.html #flash-ctl，web/app.js）。
// 规则本身（显示什么、能不能点、结果的话）在 tests/flash-control.test.mjs 测 flash.js 的纯函数；这里是 node:vm 里真跑的
// web/app.js（tests/desktop-page.mjs），中文、英文两种界面各跑一遍，钉住：
//   1. 按状态显示哪几颗；版本认得出且低于 0.8.0、连不上时只剩「打开」；版本太旧时另有一行「控制功能　需要更新」；版本太旧，或者
//      连不上、发布闸开着时，最底下「仅显示状态」那句不显示（审查第 7、15 条）；
//   2. 「开始」点两下：第一下写「确认开始」，武装后 400 毫秒内的第二下不算（审查第 6 条），6 秒复原，关浮层作废；
//      两下都发给后端（第一下 step=arm、第二下 step=fire，同一个编号，直播助手平台轮廓 §4.4）；第一下断线没发出去就不武装；
//      停止、继续点一下就发；停止、继续发的消息只有 {type:"flash_control", action}；
//   3. 在途：点出去马上禁用、写「发送中」；后端把它记成在途、回了结果、重连的 hello 到了才放开（后端在途时收到的第二个
//      指令直接丢、不回话，页面不能一直等它）；断线时不装作发出去了；
//   4. 结果写进浮层里那一句；过时的结果（例如浮层关着时到的 not_seen）在状态显示生效以后自己收掉（审查第 3 条）；
//   5. 焦点：按下的那颗变成不能点或藏起来时挪到 #flash-ctl（不滚动），三颗按钮的 aria-describedby 指着 #flash-ctl-note
//      （审查第 5 条）；
//   6. 开始后的过渡：等生效时顶栏按钮不变色，下面一行「商品后台　刷新中」；后端 30 秒收掉 control 才照原规则；
//   7. 0.20.0（开始键放出来的那一版）：武装时旁边写 Giveaway 那句；停止还在排队（stop_pending）时开始不能点、不显示成已停；
//      浮层关着时到的失败结果让顶栏按钮变橙、留到打开时看；开始、停止换键后的 1.5 秒里新换出来的那颗不收点击（只看真的换键：
//      连不上以后又连上、发布闸关着时的停止不挡）；发布闸开着、够不着闪购助手时最底下那句不显示。
// 真浏览器里的版面（1000px 下这一排不溢出、不折乱）由 G10 的 flash-ctl-* 场景量。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDesktop, hello, web } from "./desktop-page.mjs";
import { SAMPLE, st, helperOf, msgOf, rowOf } from "./flash-fixtures.mjs";

const calm = (extra = {}) => st(Object.assign({ attention: [], alerts: [], app_version: "0.9.0",
  products: SAMPLE.products.map((p) => Object.assign({}, p, { stuck: false })) }, extra));
const idle = (extra = {}) => calm(Object.assign({ running: false, paused_reason: "not_started" }, extra));
const rowLine = (el) => { const r = rowOf(el); return r.name + (/[A-Za-z]/.test(r.name) ? ": " : "：") + r.value; };   // 「名称：状态」
const hidden = (page, id) => page.el(id).classList.contains("hidden");
const visible = (page) => ["flash-start", "flash-stop", "flash-resume", "flash-open", "flash-open-icon", "flash-open-home"].filter((id) => !hidden(page, id));
const usable = (page) => visible(page).filter((id) => !page.el(id).disabled);
const sent = (page) => page.sent.filter((m) => m.type === "flash_control");
const fired = (page) => sent(page).filter((m) => m.step !== "arm");
const ARM_ID = /^[0-9a-f]{16}$/;
const push = (page, state) => page.push(Object.assign({ type: "flash_sale" }, state));
const result = (page, action, error) => page.push({ type: "flash_control_result", action, ok: error == null, error: error || null });
const text = (page, id) => page.el(id).textContent;
// 闪购那一格此刻看得见（同 tests/flash-button.test.mjs 的 open）：#flash-panel 没藏，外面那一格 #flash-cell 没藏且带 .open
// （style.css `.panel:not(.open) > .panel-body { display: none; }`），首页还要 #dock 是闪购的整列面板（首页平时 #dock 整列不显示）。
// 三样对不上直接判错，不当成「关着」放过去
function shown(page) {
  const panel = !hidden(page, "flash-panel");
  const cell = !hidden(page, "flash-cell") && page.el("flash-cell").classList.contains("open");
  assert.equal(cell, panel, "#flash-panel 的显隐和 #flash-cell 的 .open 对不上（cell=" + cell + "，panel=" + panel + "）");
  if (!panel) return false;
  if (page.body.classList.contains("home")) {
    const dock = page.el("dock");
    assert.ok(dock.classList.contains("home-sheet") && dock.classList.contains("sheet-flash"),
              "首页：#flash-panel 露着，但 #dock 不是闪购的整列面板");
  }
  return true;
}

for (const lang of ["zh", "en"]) {
  const name = (s) => s + "（" + lang + "）";
  const T = (zh, en) => (lang === "en" ? en : zh);
  const STATUS_ONLY = T("仅显示状态", "Status only");
  // 结果、说明那几行：[文字, 圆点, ...详情]；藏着是 null
  const msg = (page, id = "flash-note") => { const m = msgOf(page, id); return m && [m.text, m.tone, ...m.detail]; };
  const GONE = { conn: "unreachable", stale: false, products: [], alerts: [], attention: [], control: null };
  const start = (page) => page.el("flash-start");

  // 开始、继续在发布闸后面（后端 flash_sale.START_ENABLED，0.20.0 起出厂开着）：这里 hello 照旧显式带上开闸，不靠出厂的值；
  // 闸关着的样子在「发布闸」那一条
  // 直播中闪购是停靠栏里的一格：「关上」= 点标题行的箭头（再点小格不收起，只当又打开看了一次）
  const closeCell = (page) => page.el("flash-toggle").click();

  function opened(state, cfg = { flash_start_enabled: true }) {
    const page = loadDesktop({ lang });
    hello(page, Object.assign({ flash_sale: state }, cfg));
    page.el("flash-btn").click();
    assert.ok(shown(page), "点了小格：闪购那一格看得见");
    return page;
  }

  test(name("按状态出哪几颗：没在运行出开始，在运行出停止，确认框里点了取消的暂停另出继续；「打开」一直在，最底下那句跟着换"), () => {
    const page = opened(idle());
    assert.deepEqual(visible(page), ["flash-start", "flash-open-icon"]);
    assert.equal(text(page, "flash-start"), T("开始", "Start"));
    assert.ok(hidden(page, "flash-desc"));
    assert.ok(hidden(page, "flash-ctl-note"));
    push(page, calm());
    assert.deepEqual(visible(page), ["flash-stop", "flash-open-icon"]);
    assert.deepEqual(usable(page), ["flash-stop", "flash-open-icon"]);
    push(page, calm({ paused_reason: "user_interaction" }));
    assert.deepEqual(usable(page), ["flash-stop", "flash-resume", "flash-open-icon"]);
    assert.equal(text(page, "flash-resume"), T("继续", "Resume"));
    push(page, { conn: "unreachable", stale: false, products: [], alerts: [], attention: [], control: null });
    assert.deepEqual(visible(page), ["flash-open"], "连不上：只剩「打开」（闪购助手没在运行：文字按钮，不是标题行里的图标）");
    assert.ok(hidden(page, "flash-desc"), "一颗都没有、发布闸开着、闪购没开：最底下那句不显示");
    assert.ok(hidden(page, "flash-ctl-note"));
    push(page, Object.assign({}, GONE, { conn: "bad_response" }));
    assert.ok(hidden(page, "flash-desc"), "读不出也一样");
    push(page, idle());
    assert.ok(hidden(page, "flash-desc"), "连上了、有按钮：也不显示");
  });

  test(name("发布闸：hello 的 flash_start_enabled 不是 true 就当关着，「开始」「继续」不出、最底下那句只说停止；重连的 hello 为准"), () => {
    const ONLY_STOP = T("此处仅支持停止", "Only Stop is available here");
    for (const gate of [undefined, false, "true", 1, null]) {
      const page = opened(idle(), gate === undefined ? {} : { flash_start_enabled: gate });
      assert.deepEqual(visible(page), ["flash-open-icon"], String(gate));
      assert.ok(!hidden(page, "flash-desc"));
      assert.equal(text(page, "flash-desc"), STATUS_ONLY);
      push(page, GONE);
      assert.ok(!hidden(page, "flash-desc"));
      assert.equal(text(page, "flash-desc"), STATUS_ONLY, "闸关着、连不上：照旧是第一步那句");
      push(page, calm({ paused_reason: "user_interaction" }));
      assert.deepEqual(visible(page), ["flash-stop", "flash-open-icon"], "继续也在闸后面：" + String(gate));
      assert.deepEqual(usable(page), ["flash-stop", "flash-open-icon"]);
      assert.ok(!hidden(page, "flash-desc"));
      assert.equal(text(page, "flash-desc"), ONLY_STOP);
      assert.deepEqual([helperOf(page).value, helperOf(page).sub, helperOf(page).detail[1]], [T("已暂停", "Paused"),
        T("暂停期间不会自动续开", "No automatic renewals while paused"), T("在专用 Chrome 的闪购面板中点「继续」，恢复自动续开。",
          "Click Resume in the Flash Sale panel in the dedicated Chrome to turn automatic renewals back on.")], "没有「继续」按钮：照旧指到面板上");
      page.el("flash-stop").click();                              // 刚露出来就点：那个位置上从来没有「开始」，不算换键
      assert.deepEqual(sent(page), [{ type: "flash_control", action: "stop" }], "停止不受闸管，也不被换键防连点挡");
    }
    const page = opened(idle(), {});
    hello(page, { flash_sale: idle(), flash_start_enabled: true });
    assert.deepEqual(visible(page), ["flash-start", "flash-open-icon"], "开闸的 hello 到了：照开闸画");
    hello(page, { flash_sale: idle() });
    assert.deepEqual(visible(page), ["flash-open-icon"], "下一次 hello 没带：又当关着");
  });

  test(name("版本认得出且低于 0.8.0：只剩「打开」，另有一行「控制功能　需要更新」，最底下那句不再写；认不出的照常出"), () => {
    const page = opened(idle({ app_version: "0.7.3" }));
    assert.deepEqual(visible(page), ["flash-open-icon"]);
    assert.ok(hidden(page, "flash-ctl-note"));
    assert.ok(!hidden(page, "flash-detail"));
    assert.deepEqual(page.el("flash-detail").children.map(rowLine), [T("控制功能：需要更新", "Controls: Update required")]);
    assert.equal(rowOf(page.el("flash-detail").children[0]).detail,
                 T("从这里开始、停止闪购，需要闪购助手 0.8.0 或更高版本。\n更新前，在专用 Chrome 的闪购面板中操作。",
                   "Start and Stop require Flash Sale Helper 0.8.0 or later.\nUntil then, use the Flash Sale panel in the dedicated Chrome."));
    assert.ok(!page.el("flash-btn").classList.contains("attn"), "版本太旧不算要人处理：小格不变色");
    assert.ok(hidden(page, "flash-desc"));
    push(page, idle({ app_version: "dev-build" }));
    assert.deepEqual(visible(page), ["flash-start", "flash-open-icon"], "认不出的版本：照常出，回来 404 / 405 再说");
    assert.ok(hidden(page, "flash-ctl-note"));
  });

  test(name("页面没准备好：开始不能点，旁边说一句（三颗按钮的 aria-describedby 都指着它）；确认框弹着：停止不能点"), () => {
    const page = opened(idle({ page: "login_required", paused_reason: null, attention: ["page"] }));
    assert.deepEqual(visible(page), ["flash-start", "flash-open-icon"]);
    assert.deepEqual(usable(page), ["flash-open-icon"]);
    // 照 /status 的 page 那句说（decisions-step2），和「商品后台」那一行同一个词
    assert.equal(text(page, "flash-ctl-note"), T("商品后台：未登录",
                                                 "LIVE Manager: Signed out"));
    assert.equal(msgOf(page, "flash-ctl-note").srOnly, true, "上面那一行已经写着：这里只给读屏");
    for (const id of ["flash-start", "flash-stop", "flash-resume"]) {
      assert.equal(page.el(id).getAttribute("aria-describedby"), "flash-ctl-note", id);
    }
    start(page).click();
    assert.equal(text(page, "flash-start"), T("开始", "Start"), "不能点的不武装");
    push(page, calm({ paused_reason: "awaiting_approval", attention: ["paused"] }));
    assert.deepEqual(usable(page), ["flash-open-icon"]);
    assert.equal(text(page, "flash-ctl-note"), T("处理确认框后，才能从这里停止闪购。", "Stop is available here after the confirmation is handled."));
    assert.equal(msgOf(page, "flash-ctl-note").srOnly, true);
    assert.ok(helperOf(page).detail.includes(text(page, "flash-ctl-note")), "看得见的在「闪购助手　待确认」的详情里");
  });

  test(name("「开始」点两下：第一下写「确认开始」、只发 arm；武装后 400 毫秒内的第二下不算；400 毫秒到 6 秒之间再点才发 fire"), () => {
    const page = opened(idle());
    start(page).click();
    assert.equal(text(page, "flash-start"), T("确认开始", "Confirm Start"));
    assert.ok(!hidden(page, "flash-ctl-note"));
    assert.deepEqual(msg(page, "flash-ctl-note"), [T("「自动发布」开启时，Giveaway 将同时开始", "Giveaways also start if Auto-Publish is on"), "warn"]);
    const [arm] = sent(page);
    assert.deepEqual(Object.keys(arm).sort(), ["action", "id", "step", "type"]);
    assert.deepEqual([arm.type, arm.action, arm.step], ["flash_control", "start", "arm"]);
    assert.match(arm.id, ARM_ID, "第一下带一个新编号");
    assert.deepEqual(fired(page), [], "第一下不是开始：后端只记下来");
    page.advance(150);
    start(page).click();                                          // 双击的第二下
    assert.equal(sent(page).length, 1, "武装后 400 毫秒内的第二下不算，什么都不发");
    assert.equal(text(page, "flash-start"), T("确认开始", "Confirm Start"), "还武装着");
    page.advance(250);                                            // 武装后正好 400 毫秒
    start(page).click();
    assert.deepEqual(fired(page), [{ type: "flash_control", action: "start", step: "fire", id: arm.id }],
                     "第二下带着第一下的编号，别的键一个不带");
    assert.equal(text(page, "flash-start"), T("发送中", "Sending…"));
    assert.equal(start(page).disabled, true);
    start(page).click();
    assert.equal(sent(page).length, 2, "在途：点不了");
    // 再来一轮：编号是新的
    result(page, "start", "not_confirmed");
    assert.deepEqual(msg(page), [T("「开始」未发送", "Start not sent"), "warn", T("「开始」需要点两次确认。", "Start needs a second click to confirm."),
      T("两次间隔应大于 0.4 秒、小于 6 秒。", "The second click counts from 0.4 sec to 6 sec after the first.")]);
    start(page).click();
    assert.ok(hidden(page, "flash-note"), "又点了第一下：上一句收掉");
    const again = sent(page)[2];
    assert.equal(again.step, "arm");
    assert.match(again.id, ARM_ID);
    assert.notEqual(again.id, arm.id);
  });

  test(name("「开始」的第一下没发出去（断线）：不武装，写断线那一句；连回来以后从第一下算"), () => {
    const page = opened(idle());
    page.disconnect();
    start(page).click();
    assert.deepEqual(sent(page), []);
    assert.equal(text(page, "flash-start"), T("开始", "Start"), "没武装");
    assert.deepEqual(msg(page), [T("程序未连接，指令未发送", "App not connected. Command not sent."), "fail",
      T("正在重新连接，连接后重试。", "Reconnecting. Try again once connected.")]);
    page.connect();
    page.advance(1000);
    start(page).click();
    assert.equal(sent(page).length, 1);
    assert.equal(sent(page)[0].step, "arm", "连回来以后这一下是第一下");
  });

  test(name("「开始」武装 6 秒不点就复原（定时器到点、或者定时器没跑也按时刻算）；关上浮层作废；清空字幕那套不受影响"), () => {
    const page = opened(idle());
    start(page).click();
    page.fire(6000);
    assert.equal(text(page, "flash-start"), T("开始", "Start"), "到点复原");
    start(page).click();
    page.advance(6000);                                           // 定时器被节流、没跑：照时刻算，这一下重新武装
    start(page).click();
    assert.deepEqual(fired(page), []);
    assert.deepEqual(sent(page).map((m) => m.step), ["arm", "arm", "arm"], "每一次重新武装都是新的第一下");
    assert.equal(text(page, "flash-start"), T("确认开始", "Confirm Start"));
    closeCell(page);                                              // 关上
    assert.equal(text(page, "flash-start"), T("开始", "Start"), "关上浮层：武装作废");
    page.el("flash-btn").click();
    page.advance(1000);
    start(page).click();
    assert.deepEqual(fired(page), [], "重新打开以后又是第一下");
    // 清空字幕（confirmTwice）照旧：武装后马上再点就清，不受 400 毫秒的限制
    const clear = page.el("clear-btn");
    clear.click();
    assert.equal(clear.textContent, T("确认清空", "Clear?"), "「确认清空」只对应 Clear?");
  });

  test(name("停止、继续点一下就发；在途时那一排禁用、写「发送中」；后端记成在途以后由状态说了算，结果回来放开"), () => {
    const page = opened(calm({ paused_reason: "user_interaction" }));
    page.el("flash-stop").click();
    assert.deepEqual(sent(page), [{ type: "flash_control", action: "stop" }]);
    assert.equal(text(page, "flash-stop"), T("发送中", "Sending…"));
    assert.deepEqual(usable(page), ["flash-open-icon"], "在途：三颗都不能点，「打开」照样能点");
    push(page, calm({ paused_reason: "user_interaction" }));      // 后端还没处理到这个指令时推来的一份（control 还是 null）
    assert.deepEqual(usable(page), ["flash-open-icon"], "本页记着的在途不被这一份冲掉");
    push(page, calm({ paused_reason: "user_interaction", control: { action: "stop", phase: "sending" } }));
    assert.equal(text(page, "flash-stop"), T("发送中", "Sending…"));
    push(page, calm({ paused_reason: "user_interaction", control: { action: "stop", phase: "waiting" } }));
    assert.equal(text(page, "flash-stop"), T("正在停止…", "Stopping…"));
    assert.deepEqual(usable(page), ["flash-open-icon"]);
    result(page, "stop", null);
    assert.ok(hidden(page, "flash-note"), "接受了不写");
    push(page, idle());
    assert.deepEqual(usable(page), ["flash-start", "flash-open-icon"]);
    assert.equal(text(page, "flash-start"), T("开始", "Start"));
    // 继续
    push(page, calm({ paused_reason: "user_interaction" }));
    page.el("flash-resume").click();
    assert.deepEqual(sent(page).slice(-1), [{ type: "flash_control", action: "resume" }]);
    assert.equal(text(page, "flash-resume"), T("发送中", "Sending…"));
  });

  test(name("后端在途时丢掉的指令不回话：别的控制页的结果（广播）、重连的 hello 都把本页记着的在途放掉"), () => {
    const page = opened(calm());
    page.el("flash-stop").click();
    assert.deepEqual(usable(page), ["flash-open-icon"]);
    result(page, "start", "busy");                                // 另一个控制页的指令的结果，也广播到这一页
    assert.deepEqual(usable(page), ["flash-stop", "flash-open-icon"]);
    page.el("flash-stop").click();
    assert.deepEqual(usable(page), ["flash-open-icon"]);
    hello(page, { flash_sale: calm() });                          // 断线重连
    assert.deepEqual(usable(page), ["flash-stop", "flash-open-icon"]);
  });

  test(name("停止在后端等着再试：本页记着的在途放掉，停止写「重试中」、旁边说一句（连不上时也说）；最后的结果详情里写试了几次"), () => {
    const NOTE = T("「停止」未完成，正在重试…（提醒）", "Stop not completed. Retrying… (warning)");   // 「（提醒）」只给读屏听：黄灯它看不见
    const page = opened(calm());
    page.el("flash-stop").click();
    assert.deepEqual(usable(page), ["flash-open-icon"]);
    push(page, calm({ control: { action: "stop", phase: "retrying" } }));
    assert.equal(text(page, "flash-stop"), T("重试中", "Retrying…"));
    assert.deepEqual(usable(page), ["flash-open-icon"], "后端已经在试：停止不能点");
    assert.ok(!hidden(page, "flash-ctl-note"));
    assert.equal(text(page, "flash-ctl-note"), NOTE);
    push(page, { conn: "unreachable", stale: false, products: [], alerts: [], attention: [],
                 control: { action: "stop", phase: "retrying" } });
    assert.deepEqual(visible(page), ["flash-open"]);
    assert.equal(text(page, "flash-ctl-note"), NOTE, "一颗按钮都不出时那句照样在");
    push(page, { conn: "unreachable", stale: false, products: [], alerts: [], attention: [], control: null });
    page.push({ type: "flash_control_result", action: "stop", ok: false, error: "unreachable", tries: 11 });
    assert.ok(hidden(page, "flash-ctl-note"));
    assert.deepEqual(msg(page), [T("「停止」未发送", "Stop not sent"), "warn", T("已尝试 11 次。", "Tried 11 times."),
                                 T("无法连接闪购助手。", "Couldn’t connect to Flash Sale Helper.")]);
    // 状态里的「停止在等着再试」放开本页记着的在途（之后由状态说了算），不用等结果
    const again = opened(calm());
    again.el("flash-stop").click();
    push(again, calm({ control: { action: "stop", phase: "retrying" } }));
    push(again, calm());
    assert.deepEqual(usable(again), ["flash-stop", "flash-open-icon"]);
  });

  test(name("重连的 hello：「开始」的武装作废"), () => {
    const page = opened(idle());
    start(page).click();
    hello(page, { flash_sale: idle() });
    assert.equal(text(page, "flash-start"), T("开始", "Start"));
  });

  test(name("断线：三颗都禁用；没发出去就不装作发出去了（同「打开」那一句），不记在途"), () => {
    const page = opened(calm());
    page.disconnect();
    page.el("flash-stop").click();
    assert.deepEqual(sent(page), []);
    assert.deepEqual(msg(page), [T("程序未连接，指令未发送", "App not connected. Command not sent."), "fail",
      T("正在重新连接，连接后重试。", "Reconnecting. Try again once connected.")]);
    assert.deepEqual(usable(page), ["flash-stop", "flash-open-icon"], "没发出去：不进在途");
    page.push({ type: "status", state: "offline", detail: "" });
    assert.deepEqual(usable(page), [], "和本地服务断开期间：「打开」和三颗都禁用");
    page.connect();
    page.push({ type: "status", state: "live", detail: "" });
    assert.deepEqual(usable(page), ["flash-stop", "flash-open-icon"]);
  });

  test(name("结果：闪购助手没接受写「「开始」未执行」、原因在详情里，认不出的代码原样放进 translate=\"no\"；接受了把上一句收掉"), () => {
    const page = opened(idle());
    result(page, "start", "busy");
    assert.ok(!hidden(page, "flash-note"));
    assert.deepEqual(msg(page), [T("「开始」未执行", "Start not carried out"), "warn",
                                 T("闪购助手正忙，稍后重试。", "Flash Sale Helper is busy. Try again shortly.")]);
    // 详情收着，点箭头才展开；读屏念的那一格（aria-live）里没有详情
    assert.equal(msgOf(page, "flash-note").open, false);
    page.el("flash-note-more").click();
    assert.ok(msgOf(page, "flash-note").open && !hidden(page, "flash-note-detail"));
    push(page, idle());
    assert.equal(msgOf(page, "flash-note").open, true, "又来一份状态：照旧开着");
    result(page, "start", "cooldown_x");
    assert.deepEqual(msg(page), [T("「开始」未被接受", "Start not accepted"), "warn", T("返回代码：", "Returned code: ") + "cooldown_x"]);
    const code = page.el("flash-note-detail").children[0].children[0];
    assert.equal(code.textContent, "cooldown_x");
    assert.equal(code.getAttribute("translate"), "no");
    result(page, "start", "no_token");
    assert.deepEqual(msg(page), [T("「开始」未发送", "Start not sent"), "warn", T("无法读取闪购助手的控制密钥。", "Couldn’t read Flash Sale Helper’s control key."),
      T("重新打开闪购助手后重试。", "Reopen Flash Sale Helper, then try again.")]);
    assert.equal(msgOf(page, "flash-note").open, false, "换了一件事：收起");
    result(page, "start", null);
    assert.ok(hidden(page, "flash-note"));
  });

  test(name("过时的结果自己收掉：浮层关着时到的 not_seen，之后状态显示开始运行了就收掉；断线、open 没打开那几句不跟着收"), () => {
    const page = loadDesktop({ lang });
    hello(page, { flash_sale: idle() });                          // 浮层关着
    push(page, idle({ control: { action: "start", phase: "waiting" } }));
    push(page, idle());                                           // 30 秒：后端收掉 control……
    result(page, "start", "not_seen");                            // ……另发 not_seen
    assert.ok(!hidden(page, "flash-note"));
    assert.deepEqual(msg(page), [T("「开始」未确认", "Start not confirmed"), "warn",
      T("指令已被接受，30 秒内状态未显示为运行中。", "Accepted, but the status didn’t show Running within 30 sec.")]);
    push(page, calm());                                           // 35 秒：开始运行了
    assert.ok(hidden(page, "flash-note"), "生效了：那句收掉（浮层关着也收）");
    page.el("flash-btn").click();
    assert.ok(hidden(page, "flash-note"), "打开浮层时看不到那句过时的话");
    // 浮层开着时一样
    result(page, "stop", "not_seen");
    assert.ok(!hidden(page, "flash-note"));
    push(page, idle());
    assert.ok(hidden(page, "flash-note"));
    // open 没打开的那句：不是哪个动作的结果，状态怎么变都不收
    page.push({ type: "notice", where: "flash", text: "Couldn’t open Flash Sale (open returned 1)." });
    push(page, calm());
    assert.equal(text(page, "flash-note"), "Couldn’t open Flash Sale (open returned 1).");
  });

  test(name("焦点：按下的那颗变成不能点或藏起来时挪到 #flash-ctl（不滚动）；鼠标点的（焦点不在按钮上）不去动"), () => {
    const page = opened(idle());
    const row = page.el("flash-ctl");
    assert.equal(row.getAttribute("tabindex"), "-1");
    const how = [];
    const realFocus = row.focus;
    row.focus = function (opts) { how.push(opts); return realFocus.call(this, opts); };
    start(page).focus();                                          // 键盘 Tab 到「开始」上
    start(page).click();                                          // 第一下：还能点，焦点不动
    assert.equal(page.active(), start(page));
    page.advance(500);
    start(page).click();                                          // 第二下：变成「发送中」、禁用
    assert.equal(page.active(), row, "按钮禁用了：焦点挪到这一排，不掉出浮层");
    assert.equal(JSON.stringify(how), JSON.stringify([{ preventScroll: true }]));
    push(page, calm());                                           // 开始运行了：「开始」藏起来，焦点已经在这一排上
    assert.equal(page.active(), row);
    result(page, "start", null);                                  // 接受了：本页记着的在途放掉，「停止」能点了
    page.advance(1500);                                           // 「开始」刚换成它的 1.5 秒里不收点击（见「停止防连点」那一条）
    page.el("flash-stop").focus();
    page.el("flash-stop").click();
    assert.equal(page.active(), row);
    // 鼠标点：焦点在别处
    result(page, "stop", "not_running");
    page.el("history").focus();
    page.el("flash-stop").click();
    assert.equal(page.active(), page.el("history"));
    assert.equal(how.length, 2);
  });

  test(name("开始后的过渡：等生效时按钮写「正在开始…」，顶栏按钮不变色、灯不变黄，下面一行「商品后台　刷新中」；30 秒后照原规则"), () => {
    const page = opened(idle());
    const waiting = idle({ page: "error", stale: true, running: false, paused_reason: null, products: [], attention: [],
                           control: { action: "start", phase: "waiting" } });
    push(page, waiting);
    assert.ok(!page.el("flash-btn").classList.contains("attn"), "不变橙");
    // 胶囊和顶栏按钮的 title / aria-label 也不写「未开始」（读起来像没开起来），写按钮上同一句
    assert.equal(text(page, "flash-state"), T("正在开始…", "Starting…"));
    assert.equal(page.el("flash-btn").getAttribute("aria-label"), T("闪购 · 正在开始…", "Flash Sale · Starting…"));
    assert.deepEqual([helperOf(page).value, helperOf(page).tone], [T("正在开始…", "Starting…"), ""], "灰灯");
    assert.deepEqual(page.el("flash-detail").children.map(rowLine), [T("商品后台：刷新中", "LIVE Manager: Reloading…")]);
    assert.equal(rowOf(page.el("flash-detail").children[0]).tone, "", "灰灯");
    assert.equal(text(page, "flash-start"), T("正在开始…", "Starting…"));
    assert.equal(start(page).disabled, true);
    assert.ok(hidden(page, "flash-ctl-note"), "过渡里按钮旁边不写页面那句");
    push(page, Object.assign({}, waiting, { control: null, attention: ["stale", "page"] }));
    result(page, "start", "not_seen");
    assert.ok(page.el("flash-btn").classList.contains("attn"), "30 秒后：照原规则变色");
    assert.deepEqual([helperOf(page).value, helperOf(page).tone], [T("状态未更新", "Status not updating"), "warn"]);
    assert.deepEqual(msg(page), [T("「开始」未确认", "Start not confirmed"), "warn",
      T("指令已被接受，30 秒内状态未显示为运行中。", "Accepted, but the status didn’t show Running within 30 sec.")]);
  });

  test(name("停止还在排队（stop_pending）：武装作废、开始不能点，旁边写排队那句，胶囊和顶栏按钮的 title 写「正在停止…」，「闪购助手」那一行不写「未开始」；送到了照旧"), () => {
    const QUEUED = T("「停止」排队中", "Stop queued");
    const NOT_STARTED = T("未开始", "Not started");
    const page = opened(idle());
    assert.equal(helperOf(page).value, NOT_STARTED);
    start(page).click();                                          // 武装着
    push(page, idle({ stop_pending: true }));
    assert.deepEqual(visible(page), ["flash-start", "flash-open-icon"]);
    assert.deepEqual(usable(page), ["flash-open-icon"]);
    assert.equal(text(page, "flash-start"), T("开始", "Start"), "不能点了：武装作废");
    assert.deepEqual(msg(page, "flash-ctl-note"), [QUEUED, "", T("停止送达页面后，才能再次开始。", "Start is available again after Stop reaches the page.")]);
    assert.equal(text(page, "flash-state"), T("正在停止…", "Stopping…"));
    assert.equal(page.el("flash-btn").getAttribute("aria-label"), T("闪购 · 正在停止…", "Flash Sale · Stopping…"));
    assert.equal(helperOf(page).value, T("正在停止…", "Stopping…"), "不写「未开始」");
    page.advance(500);
    start(page).click();
    assert.deepEqual(fired(page), [], "点不了");
    push(page, idle({ stop_pending: false }));                    // 送到了
    assert.deepEqual(usable(page), ["flash-start", "flash-open-icon"]);
    assert.equal(text(page, "flash-start"), T("开始", "Start"), "从第一下算");
    assert.ok(hidden(page, "flash-ctl-note"));
    assert.equal(text(page, "flash-state"), T("未开始", "Not started"));
    assert.equal(helperOf(page).value, NOT_STARTED);
    // 在运行、停止在排队：停止照样能点，继续不能点
    push(page, calm({ paused_reason: "user_interaction", stop_pending: true }));
    assert.deepEqual(usable(page), ["flash-stop", "flash-open-icon"]);
    assert.equal(text(page, "flash-ctl-note"), QUEUED);
    // 在运行（没暂停）、停止在排队：胶囊和顶栏按钮的 title 也写「正在停止…」，不写「运行中」
    push(page, calm({ stop_pending: true }));
    assert.equal(text(page, "flash-state"), T("正在停止…", "Stopping…"));
    assert.equal(page.el("flash-btn").getAttribute("aria-label"), T("闪购 · 正在停止…", "Flash Sale · Stopping…"));
  });

  test(name("开始被排队中的停止挡住：上面那一行已经写着「「停止」排队中」，结果不再写第二行（谁先到都一样）；停止送到、上面那一行撤掉以后也不再冒出来；别的结果不受影响"), () => {
    const QUEUED = T("「停止」排队中", "Stop queued");
    const both = (page) => ["flash-ctl-note", "flash-note"].map((id) => { const m = msgOf(page, id); return m && m.text; });
    // 结果先到、状态后到（平常的次序：状态还没跟上时「开始」才点得动）
    const page = opened(idle());
    result(page, "start", "stop_pending");
    assert.deepEqual(both(page), [null, QUEUED]);
    push(page, idle({ stop_pending: true }));
    assert.deepEqual(both(page), [QUEUED, null], "只留上面一行");
    push(page, idle({ stop_pending: true }));
    assert.deepEqual(both(page), [QUEUED, null], "再来一份状态也一样");
    push(page, idle());
    assert.deepEqual(both(page), [null, null], "停止送到了：「排队中」已经不准，不再冒出来");
    // 状态先到、结果后到（别的控制页点的也广播到这一页）
    const other = opened(idle({ stop_pending: true }));
    result(other, "start", "stop_pending");
    assert.deepEqual(both(other), [QUEUED, null]);
    result(other, "start", "busy");
    assert.deepEqual(both(other), [QUEUED, T("「开始」未执行", "Start not carried out")]);
    result(other, "start", null);
    assert.deepEqual(both(other), [QUEUED, null]);
  });

  test(name("焦点停在某一行的箭头上、那一行撤掉了（或没有详情了）：挪到 #flash-ctl，不掉回页面开头；还在的留在原处；焦点在别处不抢"), () => {
    const ctl = (page) => page.el("flash-ctl");
    const arrow = (page) => page.el("flash-detail").querySelector(".dtl-btn");
    const login = { page: "login_required", attention: ["page"] };
    // 撤掉的是重画的那几行
    const page = opened(calm(login));
    arrow(page).focus();
    push(page, calm(login));
    assert.equal(page.active(), arrow(page), "还在：焦点给新画的那一颗");
    push(page, calm());
    assert.equal(arrow(page), null);
    assert.equal(page.active(), ctl(page), "撤掉了");
    // 写死的那几颗箭头藏起来时
    push(page, calm({ paused_reason: "error", attention: ["paused"] }));
    page.el("flash-helper-more").focus();
    push(page, calm({ paused_reason: "error", attention: ["paused"] }));
    assert.ok(!hidden(page, "flash-helper-more"));
    assert.equal(page.active(), page.el("flash-helper-more"), "写死的箭头还露着：再来一份状态不挪走");
    push(page, calm());
    assert.ok(hidden(page, "flash-helper-more"));
    assert.equal(page.active(), ctl(page), "「闪购助手」那一行没有详情了");
    result(page, "stop", "busy");
    page.el("flash-note-more").focus();
    result(page, "stop", null);
    assert.equal(page.active(), ctl(page), "结果那一行收掉了");
    page.el("flash-alerts-title").appendChild(page.el("flash-alerts-more"));   // 假页面是平铺的，照 index.html 把箭头放回标题行里
    push(page, calm({ alerts: SAMPLE.alerts }));
    page.el("flash-alerts-more").focus();
    push(page, calm({ alerts: SAMPLE.alerts }));
    assert.equal(page.active(), page.el("flash-alerts-more"), "「最近记录」还有记录：不挪走");
    push(page, calm());
    assert.ok(hidden(page, "flash-alerts-title"));
    assert.equal(page.active(), ctl(page), "「最近记录」整行收掉了");
    // 焦点在别处
    push(page, calm(login));
    page.el("flash-toggle").focus();
    push(page, calm());
    assert.equal(page.active(), page.el("flash-toggle"), "不抢");
  });

  test(name("浮层关着时到的失败结果：顶栏按钮变橙、title 写「需处理」，那句话留到打开时看；打开即算看过；那句话收掉时橙色跟着收掉"), () => {
    const NOT_SEEN = T("「开始」未确认（提醒）", "Start not confirmed (warning)");   // 「（提醒）」只给读屏听
    const btn = (page) => page.el("flash-btn");
    const attn = (page) => btn(page).classList.contains("attn");
    const label = (page) => btn(page).getAttribute("aria-label");
    const page = opened(idle());
    start(page).click();
    page.advance(500);
    start(page).click();                                          // 点了两下开始
    result(page, "start", null);                                  // 闪购助手接受了
    closeCell(page);                                              // 关上这一格，去看字幕
    assert.ok(!shown(page) && !attn(page));
    result(page, "start", "not_seen");                            // 30 秒后：没看到开始运行。状态照旧是「未开始」，本来不变色
    assert.ok(attn(page), "顶栏上看得出这一下没成");
    assert.equal(label(page), T("闪购 · 需处理", "Flash Sale · Needs attention"));
    assert.equal(btn(page).title, label(page));
    // 别的浮层开合、点在外面、新的一份状态、重连的 hello（带着状态）都不收：没看过的还是没看过
    page.el("share-btn").click();
    page.el("share-btn").click();
    page.dispatch("pointerdown", { target: page.el("history") });
    push(page, idle());
    hello(page, { flash_sale: idle(), flash_start_enabled: true });
    assert.ok(attn(page));
    assert.equal(text(page, "flash-note"), NOT_SEEN);
    btn(page).click();                                            // 打开
    assert.ok(shown(page));
    assert.ok(!attn(page), "打开即算看过：按钮恢复原色");
    assert.equal(label(page), T("闪购 · 未开始", "Flash Sale · Not started"));
    assert.ok(!hidden(page, "flash-note"));
    assert.equal(text(page, "flash-note"), NOT_SEEN, "那句话打开时还看得到");
    closeCell(page);                                              // 关上：那句话照旧收掉，也不再变色
    assert.ok(hidden(page, "flash-note") && !attn(page));
    // 浮层开着时到的不记：点的人正看着那儿
    btn(page).click();
    result(page, "start", "busy");
    assert.ok(!attn(page));
    closeCell(page);
    assert.ok(!attn(page));
    // 关着时到的，之后状态显示生效了：那句话收掉，橙色跟着收掉
    result(page, "start", "not_seen");
    assert.ok(attn(page));
    push(page, calm());
    assert.ok(!attn(page) && hidden(page, "flash-note"));
    // 关着时到的，之后又来了一条接受了的结果（别的控制页点的也广播到这一页）：一样
    result(page, "stop", "not_seen");
    assert.ok(attn(page));
    result(page, "stop", null);
    assert.ok(!attn(page) && hidden(page, "flash-note"));
    // hello 里没有闪购这个键：按钮藏起来；再出现时不带着上一回的橙色，那句话也不在了
    result(page, "stop", "not_seen");
    assert.ok(attn(page));
    hello(page);
    assert.ok(hidden(page, "flash-btn"));
    hello(page, { flash_sale: calm(), flash_start_enabled: true });
    assert.ok(!hidden(page, "flash-btn") && !attn(page));
    assert.ok(hidden(page, "flash-note"));
    // 连不上时到的（停止试了 11 次没发出）也变色；连不上本身不变色
    push(page, GONE);
    assert.ok(!attn(page));
    page.push({ type: "flash_control_result", action: "stop", ok: false, error: "unreachable", tries: 11 });
    assert.ok(attn(page));
    btn(page).click();
    assert.ok(!attn(page));
    assert.equal(label(page), T("闪购 · 未运行", "Flash Sale · Not running"));
  });

  test(name("停止防连点：「开始」换成「停止」后的 1.5 秒里不收点击（开始生效后它顶到「开始」的位置）；之后正常；一直露着、页面刚加载就露着、连不上以后又连上的不挡"), () => {
    const stops = (page) => sent(page).filter((m) => m.action === "stop");
    const page = opened(idle());
    start(page).click();
    page.advance(500);
    start(page).click();                                          // 点了两下开始
    push(page, idle({ control: { action: "start", phase: "waiting" } }));
    result(page, "start", null);
    assert.equal(text(page, "flash-start"), T("正在开始…", "Starting…"));
    page.advance(8000);
    push(page, calm({ control: { action: "start", phase: "waiting" } }));    // 开始运行了：「开始」藏起来，「停止」顶上来
    assert.deepEqual(visible(page), ["flash-stop", "flash-open-icon"]);
    assert.deepEqual(usable(page), ["flash-stop", "flash-open-icon"], "按钮本身不禁用，只是这一会儿的点击不算");
    page.el("flash-stop").click();                                // 等得着急再点的那一下，落在刚冒出来的「停止」上
    page.advance(1499);
    push(page, calm());                                           // 这期间又来一份状态：它一直露着，不重新计时
    page.el("flash-stop").click();
    assert.deepEqual(stops(page), [], "换键后 1.5 秒里的都不算，什么都不发");
    assert.equal(text(page, "flash-stop"), T("停止闪购", "Stop Flash Sale"), "没发：不进在途");
    page.advance(1);                                              // 换键后正好 1.5 秒
    page.el("flash-stop").click();
    assert.deepEqual(stops(page), [{ type: "flash_control", action: "stop" }]);
    // 一直露着：结果回来以后马上再点也算
    result(page, "stop", "busy");
    page.el("flash-stop").click();
    assert.equal(stops(page).length, 2);
    // 页面拿到第一份状态时就露着：不算换键
    const loaded = opened(calm());
    loaded.el("flash-stop").click();
    assert.equal(stops(loaded).length, 1);
    // 重连的 hello：之前就露着的不算；hello 里没有闪购这个键、之后又有了，也不算
    const again = opened(calm());
    hello(again, { flash_sale: calm(), flash_start_enabled: true });
    again.el("flash-stop").click();
    assert.equal(stops(again).length, 1);
    result(again, "stop", "busy");
    hello(again);
    hello(again, { flash_sale: calm(), flash_start_enabled: true });
    again.el("flash-btn").click();
    again.el("flash-stop").click();
    assert.equal(stops(again).length, 2);
    // 同上，但之前露着的是「开始」：hello 里没有闪购这个键时从头记（app.js applyFlashConfig），再出现时「停止」露着不算换键。
    // 不从头记的话，这一下会被当成「开始」刚换成「停止」挡掉
    const fresh = opened(idle());
    hello(fresh);
    hello(fresh, { flash_sale: calm(), flash_start_enabled: true });
    fresh.el("flash-btn").click();
    fresh.el("flash-stop").click();
    assert.equal(stops(fresh).length, 1);
    // 连不上（一颗都不出）以后又连上、在运行：那个位置上原来没有「开始」，不算换键，急着停的这一下马上发出去。
    // 之前露着「开始」的也一样（中间隔着一颗都不出的那一份）；读不出、正在查看同理
    for (const [before, gap] of [[calm(), GONE], [idle(), GONE], [idle(), Object.assign({}, GONE, { conn: "bad_response" })],
                                 [idle(), Object.assign({}, GONE, { conn: "checking" })]]) {
      const back = opened(before);
      push(back, gap);
      assert.deepEqual(visible(back), ["flash-open"], gap.conn);
      push(back, calm());
      back.el("flash-stop").click();
      assert.equal(stops(back).length, 1, "连上以后马上能停：" + gap.conn);
    }
    // 同传刚起来：第一份状态是「正在查看」，下一份才是真的。也不挡
    const boot = opened(Object.assign({}, GONE, { conn: "checking" }));
    push(boot, calm());
    boot.el("flash-stop").click();
    assert.equal(stops(boot).length, 1);
  });

  test(name("开始防连点：「停止」换成「开始」后的 1.5 秒里「开始」不收点击（停止生效后它顶到「停止」的位置），不武装、什么都不发；之后照旧点两下；页面刚加载就露着、连不上以后又连上的不挡"), () => {
    const starts = (page) => sent(page).filter((m) => m.action === "start");
    const page = opened(calm());
    page.el("flash-stop").click();
    push(page, calm({ control: { action: "stop", phase: "waiting" } }));
    result(page, "stop", null);
    assert.equal(text(page, "flash-stop"), T("正在停止…", "Stopping…"));
    page.advance(3000);
    push(page, idle());                                           // 停下了：「停止」藏起来，「开始」顶到它的位置
    assert.deepEqual(visible(page), ["flash-start", "flash-open-icon"]);
    assert.deepEqual(usable(page), ["flash-start", "flash-open-icon"], "按钮本身不禁用，只是这一会儿的点击不算");
    start(page).click();                                          // 连点停止的人，换键后的这两下落在「开始」上
    page.advance(500);
    start(page).click();
    assert.deepEqual(starts(page), [], "不武装，arm、fire 都不发");
    assert.equal(text(page, "flash-start"), T("开始", "Start"));
    assert.ok(hidden(page, "flash-ctl-note"), "没武装：不写 Giveaway 那句");
    page.advance(999);
    push(page, idle());                                           // 这期间又来一份状态：它一直露着，不重新计时
    start(page).click();
    assert.deepEqual(starts(page), [], "换键后 1499 毫秒：还不算");
    page.advance(1);                                              // 换键后正好 1.5 秒
    start(page).click();
    assert.deepEqual(starts(page).map((m) => m.step), ["arm"], "之后的第一下照旧武装");
    assert.equal(text(page, "flash-start"), T("确认开始", "Confirm Start"));
    page.advance(500);
    start(page).click();
    assert.deepEqual(fired(page).filter((m) => m.action === "start"),
                     [{ type: "flash_control", action: "start", step: "fire", id: starts(page)[0].id }], "第二下照旧发出去");
    // 页面拿到第一份状态时就露着：不算换键
    const loaded = opened(idle());
    start(loaded).click();
    assert.deepEqual(starts(loaded).map((m) => m.step), ["arm"]);
    // 连不上（一颗都不出）以后又连上、没在运行：那个位置上原来没有「停止」，不挡。之前露着「停止」的也一样
    for (const before of [idle(), calm()]) {
      const back = opened(before);
      push(back, GONE);
      push(back, idle());
      start(back).click();
      assert.deepEqual(starts(back).map((m) => m.step), ["arm"]);
    }
    // hello 里没有闪购这个键、之后又有了：从头记，之前露着「停止」也不算换键
    const fresh = opened(calm());
    hello(fresh);
    hello(fresh, { flash_sale: idle(), flash_start_enabled: true });
    fresh.el("flash-btn").click();
    start(fresh).click();
    assert.deepEqual(starts(fresh).map((m) => m.step), ["arm"]);
  });
}

// ---- 页面文件本身 -------------------------------------------------------------------------

test("紧跟着标题行：开始、继续、打开在「闪购助手」那一行行尾，停止单独一排，说明和结果的那两句跟在后面，最底下那句有 id", () => {
  const html = web("index.html");
  // 截到 #flash-panel 自己的结束标签：它在 #flash-cell（<section>）里缩进 10 格，后面紧跟 </section>（以前截到 6 格缩进的
  // </div>，新布局里那是整个停靠栏之后，截进了弹幕格）
  const panel = /<div id="flash-panel"[\s\S]*?\n {10}<\/div>\n {8}<\/section>/.exec(html)[0];
  assert.ok(!panel.includes('id="comment-panel"'), "只截到闪购那一格，没截进后面的弹幕格");
  const at = (needle) => {
    const i = panel.indexOf(needle);
    assert.ok(i >= 0, "浮层里没有 " + needle);
    return i;
  };
  // 标题行（灯、名字、状态胶囊、箭头、×）现在是外面 #flash-cell 的 .panel-head，内容区 #flash-panel 从顶部那一排起
  const cell = /<section id="flash-cell"[\s\S]*?<div id="flash-panel"/.exec(html)[0];
  // 原来标题行还要有 ×（flash-close，只在首页整列面板里露）：第三步起首页没有闪购整列面板，× 删了，改钉它不在
  for (const id of ["flash-lamp", "flash-title", "flash-state", "flash-toggle"]) assert.ok(cell.includes('id="' + id + '"'), "标题行里没有 " + id);
  assert.ok(!html.includes('id="flash-close"'), "#flash-close 已删（首页的闪购卡片自己收起）");
  assert.ok(html.indexOf('id="flash-toggle"') < html.indexOf('id="flash-panel"'));
  // 待批准最上面，再是「闪购助手」那一行（行尾是开始、继续、打开、详情箭头），要处理的几行、截止时间跟在后面，再是停止那一排
  const order = ['id="flash-approve"', 'id="flash-helper-row"', 'id="flash-start"', 'id="flash-resume"', 'id="flash-open"', 'id="flash-helper-more"',
                 'id="flash-helper-sub"', 'id="flash-helper-detail"', 'id="flash-detail"', 'id="flash-cutoff"', 'id="flash-ctl"', 'id="flash-stop"',
                 'id="flash-open-home"',
                 'id="flash-ctl-note"', 'id="flash-note"', 'id="flash-alerts-title"', 'id="flash-alerts-more"', 'id="flash-alerts"', 'id="flash-summary"',
                 'id="flash-products"', 'id="flash-more"',
                 'id="flash-version"', 'id="flash-desc"'];
  const icon = /<button id="flash-open-icon"[^>]*>/.exec(cell)[0];
  assert.match(icon, /title="打开闪购助手" aria-label="打开闪购助手"/);
  assert.match(icon, /data-en-title="Open Flash Sale Helper" data-en-aria-label="Open Flash Sale Helper"/);
  assert.ok(cell.indexOf('id="flash-open-icon"') < cell.indexOf('id="flash-toggle"'), "图标在收起箭头左边");
  const pos = order.map(at);
  assert.deepEqual(pos.slice().sort((a, b) => a - b), pos, "先后不对");
  assert.ok(!panel.includes("flash-foot"), "「打开闪购助手」不再在最底下");
  const row = /<div id="flash-ctl" class="flash-ctl" tabindex="-1">([\s\S]*?)<\/div>/.exec(panel);
  assert.ok(row, "#flash-ctl 带 tabindex=-1");
  const head = /<div id="flash-helper-head" class="ln-head">([\s\S]*?)<\/div>/.exec(panel)[1];
  const buttons = (html) => [...html.matchAll(/<button [^>]*>[^<]*<\/button>/g)].map((m) => m[0]).filter((t) => !t.includes("dtl-btn"));
  assert.deepEqual([buttons(head).length, buttons(row[1]).length], [3, 1]);
  const tags = [...buttons(head), ...buttons(row[1])];
  for (const [i, [id, zh, en]] of [["flash-start", "开始", "Start"], ["flash-resume", "继续", "Resume"], ["flash-open", "打开", "Open"],
                                   ["flash-stop", "停止闪购", "Stop Flash Sale"]].entries()) {
    const tag = tags[i];
    assert.match(tag, new RegExp('id="' + id + '"'));
    assert.match(tag, /type="button"/);
    assert.match(tag, new RegExp('data-en="' + en + '">' + zh + "</button>$"));
    if (id !== "flash-open") {
      assert.match(tag, /aria-describedby="flash-ctl-note"/);
      assert.match(tag, /class="btn small [a-z]+ hidden"/, "没收到状态之前藏着");
    }
  }
  // 「打开」两个字太短，读屏念全称；首页的图标平时藏着，悬停和读屏都是全称
  assert.match(tags[2], /aria-label="打开闪购助手" data-en-aria-label="Open Flash Sale Helper"/);
  const homeIcon = /<button id="flash-open-home"[^>]*>/.exec(row[1])[0].replace(/\s+/g, " ");
  assert.match(homeIcon, /class="btn icon hidden"/);
  assert.match(homeIcon, /title="打开闪购助手" aria-label="打开闪购助手" data-en-title="Open Flash Sale Helper" data-en-aria-label="Open Flash Sale Helper"/);
  // 三行一句话：读屏念的只有文字那一格（aria-live 只在结果那一格上），箭头和详情在它外面
  assert.match(panel, /<span id="flash-ctl-note" class="ln-name flash-msg hidden"><\/span>/);
  assert.match(panel, /<span id="flash-note" class="ln-name flash-msg hidden" aria-live="polite"><\/span>/);
  assert.match(panel, /<span id="flash-desc" class="ln-name flash-msg" data-en="Status only">仅显示状态<\/span>/);
  assert.equal((panel.match(/aria-live=/g) || []).length, 1);
  for (const id of ["flash-ctl-note", "flash-note", "flash-desc"]) {
    const line = new RegExp('<div id="' + id + '-row" class="ln( hidden)?">([\\s\\S]*?)\\n {12}</div>').exec(panel);
    assert.ok(line, id);
    assert.match(line[2].replace(/\s+/g, " "), new RegExp('<span id="' + id + '-lamp" class="lamp hidden" aria-hidden="true"></span> <span id="' + id
      + '"[^>]*>[^<]*</span> <button id="' + id + '-more" class="dtl-btn hidden" type="button" aria-expanded="false" aria-controls="' + id
      + '-detail" aria-label="详情" data-en-aria-label="Details"></button> </div> <div id="' + id + '-detail" class="dtl-body hidden"></div>$'));
  }
  assert.match(html, /<script src="\/static\/flash\.js\?v=14"><\/script>\n {2}<script src="\/static\/recap\.js\?v=6"><\/script>\n {2}<script src="\/static\/conditions\.js\?v=2"><\/script>\n {2}<script src="\/static\/app\.js\?v=128"><\/script>/);
});

test("样式：那一排放不下就折行（不横向撑出浮层），焦点环只给键盘；卡片序号不跟标题一起缩", () => {
  const css = web("style.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (sel) => {
    const m = new RegExp(sel.replace(/[.:()-]/g, "\\$&") + " \\{([^}]*)\\}").exec(css);
    assert.ok(m, "没有 " + sel);
    return m[1];
  };
  assert.match(rule(".flash-ctl"), /display: flex; flex-wrap: wrap;/);
  assert.match(rule(".flash-ctl:focus"), /outline: none/);
  assert.match(rule(".flash-ctl:focus-visible"), /outline: 2px solid var\(--on\)/);
  assert.match(rule(".flash-pos"), /flex: none/);
  assert.match(rule(".flash-version:empty"), /display: none/);
});
