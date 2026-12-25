#!/usr/bin/env node
// 闪购助手 launcher 0.9.3 的测试(停止排队、控制记录、每次启动换密钥、去掉 CORS、防睡眠、测试启动包装),
// 加上 0.10 的(组 startpage、settings、guide、startfail、lookalike:起始页 partner center;rid:request_id;status10:/status 的 approvals_pending、cutoff_at;checked:products[].checked;relink、relinkrace、relink2、relinkgone、relinkstart、firstconnect、hungtab:连接断了不退出;click、click2、clickrestart、clickrot、clickfail:click.log)。
// 0.10 的几组里有的用测试自己写的模拟页面脚本(mock FSA,写在 --work 目录里,只认 0.10 的接口),有的用真的页面脚本。
//
// 除了「启动前检查」那一组,全部通过 tests/flash_helper/flash-launch-harness.mjs 起 launcher:随机端口、临时目录、无头 Chrome、本机模拟页,
// 注入真的页面脚本(只读)。「启动前检查」直接跑 launcher.mjs,但一律带假的 HOME 和不存在的脚本文件:
// 就算检查漏了,launcher 也会在碰任何东西之前就因为找不到脚本退出。
// 不连 9333、9334(所有请求都过 guardPort),不读写真的密钥、配置、日志。只结束自己起的进程(按进程号)。
//
// 0.11 的组(切换语言):langfile(lang.json 读写、原子写)、langsync(和页面对语言,两个方向)、langold(0.10 的页面脚本:没有 FSA.lang)、
//   langreal(真的页面脚本 0.11)、langcard(引导卡片两种语言、卡片上的语言开关)、langnotify(系统通知的语言,FSA_NOTIFY_FILE);
//   guard、firstconnect、allclosed、coldstart、build 里也加了几条(lang.json / FSA_NOTIFY_FILE 的路径检查、中文通知不变、.app 的两个提示框)。
//   复查以后又加了:langdefault(还没有 lang.json 时,用过的电脑按中文、新装的跟系统语言 FSA_TEST_SYSLANG,写一次 {lang, at: 1};
//   lang.json 里的 at 只收 0 ≤ 整数 < 2^52)、langfix(S1:页面回 null 下次再问;M2:页面报的 at 不对不跟;§8 端到端:默认的 at 1 输给人点的),
//   build 里加了 app 改名「Flash Sale Helper.app」和 .app 提示框的默认语言规则(假的 osascript、假的 defaults)。
//   默认语言规则加上以后,通过 flash-launch-harness.mjs 起的实例都算"用过的电脑"(包装先起了 Chrome,配置目录已经在):没给 lang.json 时 launcher 会写一次 {zh, 1},
//   并把它推给页面一次(FSA.setLang('zh', 1))。langfile、langsync、langreal、langcard 里原来"没有 lang.json、页面 at 0"的几条按这个改了。
//
// 0.11.8 的组(停了以后不再自己接着跑:已停止的记录 last-stop.json 和开机守门):
//   laststop(记录的写和删:同传停止送到时记、面板停止靠读状态记、看到在运行 / 同传开始被接受 / 导航到 LIVE Manager 就删、
//   多标签页、从没开始过的页面、启动时过期和时间在将来的删)。用真的页面脚本,每个场景一个新目录(名字带 laststop-)。
//   bootguard(冷启动守门,已写:g1–g9、规矩 1 的正面测试、两个 LIVE 标签页、20 条带级别的页面日志、守门动手以后再跳转、提示拿掉;名字带 bootguard-)、bootguard-hot(热路径一步不多走,已写:换后台程序时记录是错的、点开始带的刷新、热接管、Chrome 开着只是连不上;名字带 bootguard-hot-)、bootguard-edge(守门六条里前面没咬到的:非 LIVE 页和 iframe、离 T 超过 30 分钟、开始等于 T、心跳等于 T;名字带 bootguard-edge-)。[persist] 组的后两个实例改用各自的新目录(persist-old、persist-fut)。
//   [guard] 组不开浏览器,但会起 launcher.mjs(启动前检查,五十几次,监听之前就退出)和 flash-launch-harness.mjs,文件一开头还会在 127.0.0.1 的随机端口起模拟页服务;
//   所以「不许起后台程序、不许占端口」的那一轮不能跑 --only guard。只想验 note() 和 BOOT_GUARD 那几条,把那一块截出来在 node 里单独跑。
//   laststop、bootguard、bootguard-hot、bootguard-edge 这几组要开无头 Chrome:写的人和查的人都不跑,由负责人在直播闸空闲时启动(--only laststop)。
//
// 用法:node tests/flash_helper/launcher.flashcheck.mjs [--script <页面脚本>] [--work <目录>] [--keep] [--only <组名,组名>] [--mock-port <端口>]
//   --script 默认仓库里 flash/ 下的 tiktok-flash-sale-autoroll.user.js;--work 放临时目录的地方,默认系统临时目录
//   --mock-port 模拟页的端口(0.11 起;默认随机空闲端口)。launcher 和 Chrome 的端口照旧由 flash-launch-harness.mjs 随机挑(绝不是 9333、9334)
// 退出码:全部通过 0,有失败 1。
//
// Copyright (c) 2026 Elon Mei (EM917). MIT 许可证,全文见 LICENSE。

import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const TESTDIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(TESTDIR, '..', '..');
const FLASH = path.join(REPO, 'flash');
const LAUNCHER = path.join(FLASH, 'launcher.mjs'), WRAP = path.join(TESTDIR, 'flash-launch-harness.mjs');
const opts = {};
for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i].replace(/^--/, ''); if (k === 'keep') opts.keep = true; else opts[k] = process.argv[++i]; }
const SCRIPT = path.resolve(opts.script || path.join(FLASH, 'tiktok-flash-sale-autoroll.user.js'));
const WORK = path.resolve(opts.work || fs.mkdtempSync(path.join(os.tmpdir(), 'fsa-launcher-test-')));
const ONLY = opts.only ? new Set(opts.only.split(',')) : null;
fs.mkdirSync(WORK, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FORBIDDEN = new Set([9333, 9334, 9335, 9336, 9337, 9338]);
const guardPort = p => { if (FORBIDDEN.has(Number(p))) throw new Error(`拒绝连接 ${p}`); return Number(p); };

// ───── 结果 ─────
const results = [];
let group = '';
function check(name, cond, detail) {
  results.push({ group, name, ok: !!cond, detail });
  const d = detail === undefined ? '' : '  -- ' + (typeof detail === 'string' ? detail : JSON.stringify(detail));
  console.log(`${cond ? 'PASS' : 'FAIL'}  [${group}] ${name}${cond ? '' : d}`);
}
const info = (...a) => console.log('      ', ...a);

// ───── 工具 ─────
async function waitFor(fn, ms, step = 100) {
  const end = Date.now() + ms;
  for (;;) {
    let v = null;
    try { v = await fn(); } catch {}
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(step);
  }
}
function req(port, method, p, { headers = {}, body } = {}) {
  guardPort(port);
  return new Promise(resolve => {
    const t0 = Date.now();
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers, timeout: 5000 }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', d => { data += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch {} resolve({ status: res.statusCode, headers: res.headers, body: data, json, ms: Date.now() - t0 }); });
    });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', e => resolve({ status: 0, error: e.message, ms: Date.now() - t0 }));
    if (body != null) r.write(body);
    r.end();
  });
}
// 发一个控制请求。默认带正确的密钥、Content-Type、body {}
function ctl(inst, action, o = {}) {
  const headers = { 'Content-Type': o.ct === undefined ? 'application/json' : o.ct, ...(o.headers || {}) };
  if (o.ct === null) delete headers['Content-Type'];
  const token = o.token === undefined ? inst.token() : o.token;
  if (token !== null) headers.Authorization = 'Bearer ' + token;
  if (o.header) headers['X-FSA-Source'] = o.header;
  const body = o.body !== undefined ? o.body : JSON.stringify(o.source ? { source: o.source } : {});
  return req(inst.info.apiPort, o.method || 'POST', '/' + action, { headers, body });
}
const readLines = f => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch { return []; } };
const controlEntries = inst => readLines(inst.info.controlLog).map(l => { try { return JSON.parse(l); } catch { return { unparsable: l }; } });
const mode = f => (fs.statSync(f).mode & 0o777).toString(8);
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
function caffeinateOf(pid) {
  const out = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' });
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m && Number(m[2]) === pid && /caffeinate -i -w (\d+)/.test(m[3])) return { pid: Number(m[1]), cmd: m[3] };
  }
  return null;
}

// ───── 模拟页(本机随机端口)─────
// /live/dashboard[?slow=毫秒]:LIVE Manager 的替身;slow 时 body 里有一个慢脚本,DOMContentLoaded 要等它,页面脚本也就晚装
// /other:同一个来源、但不算 LIVE Manager 的页面
// ?broken=1:页面先把 window.FSA 占成一个只读的空对象,页面脚本永远装不上(模拟"某个标签页怎么也装不上脚本")
// ?hang=毫秒:<head> 里一段死循环,页面一打开就卡这么久(模拟接管途中卡住的标签页)
// ?busy=毫秒:页面加载完以后一直跑这么长的长任务,一段接一段(MessageChannel 接力,中间不留空;window.__noBusy = true 停下)
const MOCK_PAGE = (slow, broken, hang, busy) => `<!doctype html><html><head><meta charset="utf-8"><title>mock LIVE Manager</title>
${hang ? `<script>{ const t = Date.now(); while (Date.now() - t < ${hang}) {} }</script>` : ''}
${busy ? `<script>{ const ch = new MessageChannel(); const loop = () => { const t = Date.now(); while (!window.__noBusy && Date.now() - t < ${busy}) {} if (!window.__noBusy) ch.port2.postMessage(0); }; ch.port1.onmessage = loop; addEventListener('load', () => setTimeout(loop, 0)); }</script>` : ''}
${broken ? `<script>Object.defineProperty(window, 'FSA', { value: Object.freeze({}), writable: false, configurable: false });</script>` : ''}</head><body>
<div role="tab" aria-selected="true">Buy now (0/300)</div>
<div class="virtualized-container" style="height:300px;overflow:auto"></div>
<script>window.__bootAt = Date.now(); window.__bootStored = localStorage.getItem('fsa.v3'); window.__pendingAtBoot = window.__FSA_PENDING_STOP__ || null;</script>
${slow ? `<script src="/slow.js?ms=${slow}&t=${Date.now()}"></script>` : ''}
</body></html>`;
const mock = http.createServer((rq, rs) => {
  const u = new URL(rq.url, 'http://x');
  if (u.pathname === '/live/dashboard') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); rs.end(MOCK_PAGE(Number(u.searchParams.get('slow')) || 0, u.searchParams.get('broken') === '1', Math.min(Number(u.searchParams.get('hang')) || 0, 60000), Math.min(Number(u.searchParams.get('busy')) || 0, 5000))); }
  else if (u.pathname === '/slow.js') setTimeout(() => { rs.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }); rs.end('window.__slowDone = Date.now();'); }, Math.min(Number(u.searchParams.get('ms')) || 0, 15000));
  else if (u.pathname.startsWith('/partner/')) { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); rs.end(`<!doctype html><meta charset="utf-8"><title>mock partner center</title>${u.searchParams.get('h') ? `<h1>${u.searchParams.get('h')}</h1>` : ''}<p>partner center</p>${u.searchParams.get('btn') ? '<button onclick="window.__clicks = (window.__clicks || 0) + 1">Enter LIVE Manager</button>' : ''}<script>window.__bootAt = Date.now();</script>`); }
  else if (u.pathname === '/moved/console') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end('<!doctype html><meta charset="utf-8"><title>LIVE Manager</title><p>moved</p>'); }
  else if (u.pathname === '/moved/h1') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end('<!doctype html><meta charset="utf-8"><title>something</title><h1>LIVE console</h1>'); }
  else if (u.pathname === '/never') { /* 一直不回:页面一直在加载 */ }
  else if (u.pathname === '/err500') { rs.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' }); rs.end('<!doctype html><title>oops</title>500'); }
  else if (u.pathname === '/redir-login') { rs.writeHead(302, { Location: `http://localhost:${mock.address().port}/partner/account/login?next=home` }); rs.end(); }   // 登录页可能在别的网站上
  else if (u.pathname === '/redir-to') { rs.writeHead(302, { Location: u.searchParams.get('u') || '/' }); rs.end(); }   // 跳到 ?u= 给的地址(冷启动的测试用)
  else if (u.pathname === '/redir-off') { rs.writeHead(302, { Location: `http://localhost:${mock.address().port}/other` }); rs.end(); }
  else if (u.pathname === '/other') { rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); rs.end('<!doctype html><meta charset="utf-8"><title>other</title><p>not LIVE Manager</p>'); }
  else { rs.writeHead(404); rs.end(); }
});
await new Promise(r => mock.listen(guardPort(Number(opts['mock-port']) || 0), '127.0.0.1', r));
const MOCK = `http://127.0.0.1:${guardPort(mock.address().port)}`;
const LIVE = MOCK + '/live/dashboard';
const MATCH = '^' + MOCK.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '/live/';

// ───── 自己的调试协议客户端(连的是包装起的无头 Chrome 的随机端口)─────
async function cdpConnect(port) {
  guardPort(port);
  const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(v.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result); } };
  const send = (method, params = {}, sessionId, timeout = 15000) => new Promise((res, rej) => {
    const id = ++seq;
    pend.set(id, { res, rej });
    ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    setTimeout(() => { if (pend.delete(id)) rej(new Error(method + ': timeout')); }, timeout);
  });
  return { send, close: () => ws.close() };
}
async function ev(c, sid, expr, timeout) {
  const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sid, timeout);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || ''));
  return r.result.value;
}
// 页面状态快照:只看这一页(__bootAt 之后)的页面日志
const PAGE = `(() => ({ bootAt: window.__bootAt || 0, fsa: !!(window.FSA && window.FSA.state), running: !!(window.FSA && FSA.state.running), resumePending: !!(window.FSA && FSA.state.resumePending),
  startedAt: window.FSA ? FSA.state.startedAt : null, stored: JSON.parse(localStorage.getItem('fsa.v3') || 'null'), bootStored: JSON.parse(window.__bootStored || 'null'),
  pendingAtBoot: window.__pendingAtBoot || null, log: window.FSA ? FSA.state.log.filter(e => (e.at || 0) >= (window.__bootAt || 0)).map(e => e.msg) : [] }))()`;
const RESUME_MSGS = /自动恢复运行|页面已刷新,开始自动续开|⏹ 已停止/;
const setStoredRunning = (c, sid) => ev(c, sid, `(() => { const s = JSON.parse(localStorage.getItem('fsa.v3') || 'null') || {}; const now = Date.now();
  localStorage.setItem('fsa.v3', JSON.stringify({ ...s, running: true, paused: '', mode: 'live', savedAt: now, startedAt: now })); return true; })()`);
const navigate = async (c, sid, url) => { const t = Date.now(); await c.send('Page.navigate', { url }, sid); return t; };
// 等到 t 之后打开的新页面里页面脚本装好、刷新后的恢复也做完了
const pageUp = (c, sid, t, ms = 20000) => waitFor(async () => { const p = await ev(c, sid, PAGE, 3000); return p.bootAt > t && p.fsa && !p.resumePending ? p : null; }, ms, 150);

// ───── 起一个测试实例(只通过包装)─────
async function launch(name, extra = []) {
  const dir = path.join(WORK, name);
  fs.mkdirSync(dir, { recursive: true });
  try { fs.unlinkSync(path.join(dir, 'run.json')); } catch {}
  const out = fs.openSync(path.join(WORK, `${name}.wrapper.out`), 'a');
  const child = spawn(process.execPath, [WRAP, '--url', LIVE, '--match', MATCH, '--script', SCRIPT, '--dir', dir, ...extra], { stdio: ['ignore', out, out] });
  const exited = new Promise(r => child.on('exit', (code, sig) => r({ code, sig })));
  const runInfo = await waitFor(() => { const j = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8')); return j.launcherPid ? j : null; }, 30000, 5);
  if (!runInfo) throw new Error(`${name}: 包装没起来`);
  guardPort(runInfo.cdpPort); guardPort(runInfo.apiPort);
  const inst = { name, dir, child, exited, info: runInfo, token: () => fs.readFileSync(runInfo.token, 'utf8').trim() };
  inst.status = async () => (await req(runInfo.apiPort, 'GET', '/status')).json;
  inst.stop = async () => { try { child.kill('SIGTERM'); } catch {} return Promise.race([exited, sleep(10000).then(() => ({ timeout: true }))]); };
  return inst;
}
async function readyPage(inst) {
  const st = await waitFor(async () => { const s = await inst.status(); return s && ['ok', 'no_list'].includes(s.page) && s.page_version ? s : null; }, 30000, 250);
  if (!st) return null;
  const c = await cdpConnect(inst.info.cdpPort);
  const { targetInfos } = await c.send('Target.getTargets');
  const t = targetInfos.find(t => t.type === 'page' && t.url.startsWith(LIVE));
  const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  await c.send('Runtime.enable', {}, sessionId);
  return { c, sid: sessionId, st };
}
const statusUntil = (inst, fn, ms = 8000) => waitFor(async () => { const s = await inst.status(); return s && fn(s) ? s : null; }, ms, 200);
const instances = [];
const run = async (name, fn) => {
  if (ONLY && !ONLY.has(name)) return;
  group = name;
  console.log(`\n== ${name}`);
  try { await fn(); } catch (e) { check('没有抛异常', false, e.stack || e.message); }
};

// ───── 0.10:模拟页面脚本(mock FSA)─────
// 只实现 launcher 用到的接口,按页面脚本 0.10 的约定:FSA.state、FSA.control(action, source, {at, request_id})、
// FSA.statusFields() → {approvals_pending, cutoff_at}、FSA.clickLogSince(seq) → {entries, last, epoch, more, held, lost, reset}。
// 点击记录和真的一样存在 localStorage 'fsa.clicks' = {v, seq, ep, items}(各标签页共用)。用 localStorage 里的开关控制它:
//   mock.extra = statusFields 返回的对象(JSON;{"throw":true} = 让它抛错);mock.noStatusFields = '1' 没有 statusFields(像 0.9.3);
//   mock.noSince = '1' 没有 clickLogSince(像 0.9.3);mock.ridInLog = '0' 页面日志里不带 request_id。
// 测试用的辅助:__mockClick(n, extra) 加 n 条做完了的记录、__mockPending() 加一条还在做的、__mockFinish(seq) 把它做完、__mockProducts(list) 摆商品。
// 0.11:withLang 时多 FSA.lang() / FSA.setLang(lang, at)(按页面脚本 0.11 的约定:存在 localStorage 'fsa.lang',at 比现在的新才换,返回现在的 {lang, at});
//   每次调 setLang 记进 window.__setLangCalls;mock.langRefuse = '1' 时 setLang 什么都不换(像不认这个请求的页面)。没有 withLang 就是 0.10 的(没有这两个)。
//   复查 S1:mock.langNullN = 'n' 时接下来 n 次 setLang 什么都不换、回 null(像正在刷新、脚本还没装好的页面),每回一次减 1。
function mockFsaMain(VERSION, withLang) {
  if (window.top !== window) return;
  window.__mockRuns = (window.__mockRuns || 0) + 1;   // 脚本在这个页面里被执行了几次(防重复加载之前数):测有没有多登记
  if (window.FSA) return;
  window.__mockInstalledAt = Date.now();   // 什么时候装上的:页面一打开就有 = 登记的脚本;晚几秒 = 3 秒一次的补装
  const LS = 'fsa.v3', LC = 'fsa.clicks';
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const saved = load(LS, {}) || {};
  const S = { products: new Map(), log: [], running: !!saved.running, resumePending: false, leader: !!saved.running, paused: '', buyNow: true, listOk: true, startedAt: saved.running ? +saved.startedAt || 0 : 0 };
  const log = msg => { S.log.push({ t: '', at: Date.now(), msg }); };
  const store = o => localStorage.setItem(LS, JSON.stringify({ ...(load(LS, {}) || {}), ...o, savedAt: Date.now() }));
  const newEp = () => 'ep' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const clickStore = () => { const c = load(LC, null); if (c && Array.isArray(c.items)) { if (!c.ep) { c.ep = newEp(); localStorage.setItem(LC, JSON.stringify(c)); } return c; } const n = { v: 1, seq: 0, ep: newEp(), items: [] }; localStorage.setItem(LC, JSON.stringify(n)); return n; };
  const clickWrite = e => { const c = clickStore(); e.seq = (+c.seq || 0) + 1; c.seq = e.seq; e.ts = new Date(e.at).toISOString(); c.items.push(e); if (c.items.length > 600) c.items.splice(0, c.items.length - 600); localStorage.setItem(LC, JSON.stringify(c)); return e.seq; };
  const RID = /^[A-Za-z0-9._:-]{1,64}$/;
  const flag = k => localStorage.getItem(k);
  const F = window.FSA = {
    __v: VERSION, state: S,
    captchaVisible: () => false,
    stop: () => { S.running = false; store({ running: false }); },
    resume: () => {},
    control(action, source, meta) {
      const rid = meta && typeof meta.request_id === 'string' && RID.test(meta.request_id) ? meta.request_id : null;
      (window.__mockMeta = window.__mockMeta || []).push({ action, source, meta: meta || null });
      let r;
      if (action === 'start') { if (S.running) r = 'already_running'; else { S.running = true; S.leader = true; S.startedAt = Date.now(); store({ running: true, startedAt: S.startedAt }); r = 'accepted'; } }
      else if (action === 'stop') { if (!S.running) r = 'not_running'; else { S.running = false; S.leader = false; store({ running: false }); r = 'accepted'; } }
      else if (action === 'resume') r = S.running ? 'not_paused' : 'not_running';
      else r = 'unknown_action';
      if (r === 'accepted') log(`🖥 ${source === 'tlt' ? '中控' : '外部程序'}请求${{ start: '开始', stop: '停止', resume: '继续' }[action]}${rid && flag('mock.ridInLog') !== '0' ? `(request_id=${rid})` : ''}`);
      clickWrite({ at: Date.now(), source: 'control', action: 'cmd:' + action, product_id: null, title: null, result: r, by: source == null ? null : String(source), ...(rid ? { request_id: rid } : {}), clicks: [] });
      return r;
    },
    clickLog: since => clickStore().items.filter(e => e.seq > (+since || 0)),
  };
  if (flag('mock.noStatusFields') !== '1') F.statusFields = () => { const x = load('mock.extra', null); if (x && x.throw) throw new Error('mock throw'); return x || { approvals_pending: 0, cutoff_at: null }; };
  if (flag('mock.noSince') !== '1') F.clickLogSince = since => {
    window.__mockSinceCalls = (window.__mockSinceCalls || 0) + 1;
    const c = clickStore(), top = +c.seq || 0;
    let s = Math.floor(Number(since));
    if (!Number.isFinite(s) || s < 0) s = 0;
    const reset = s > top;
    if (reset) s = 0;
    const items = c.items.filter(e => e && +e.seq > s).sort((a, b) => a.seq - b.seq);
    const lost = Math.max(0, (items.length ? +items[0].seq : top + 1) - s - 1);
    const entries = [];
    let last = s, held = 0, more = false;
    for (let i = 0; i < items.length; i++) {
      if (items[i].result === 'pending') { held = items.length - i; break; }
      if (entries.length >= 200) { more = true; break; }
      entries.push(items[i]); last = +items[i].seq;
    }
    if (!held && !more) last = Math.max(last, top);
    return { entries, last, epoch: String(c.ep), more, held, lost, reset };
  };
  let k = 0;
  window.__mockClick = (n, extra) => { let q = 0; for (let i = 0; i < n; i++) q = clickWrite({ at: Date.now(), source: 'auto', action: 'start', product_id: String(1000 + (k++)), title: 'mock product', result: 'ok', clicks: [{ a: 'start', dt: 0, d: 'Start' }], ...(extra || {}) }); return q; };
  // 0.10:直接摆商品(带不带 checked 由测试定,像新旧页面脚本)
  window.__mockProducts = list => { S.products.clear(); for (const x of list) S.products.set(x.key, { known: true, ...x }); return S.products.size; };
  window.__mockPending = () => clickWrite({ at: Date.now(), source: 'auto', action: 'setup', product_id: '42', title: 'pending op', result: 'pending', clicks: [{ a: 'bolt', dt: 0 }] });
  window.__mockFinish = seq => { const c = clickStore(); const e = c.items.find(x => x.seq === seq); if (e) e.result = 'ok'; localStorage.setItem(LC, JSON.stringify(c)); return !!e; };
  if (withLang) {   // 0.11
    const LL = 'fsa.lang';
    const cur = () => { try { const v = JSON.parse(localStorage.getItem(LL)); if (v && (v.lang === 'zh' || v.lang === 'en') && Number.isFinite(+v.at) && +v.at >= 0) return { lang: v.lang, at: +v.at }; } catch (e) {} return { lang: 'zh', at: 0 }; };
    F.lang = () => cur();
    F.setLang = (lang, at) => {
      (window.__setLangCalls = window.__setLangCalls || []).push([lang, at]);
      const nn = Number(flag('mock.langNullN')) || 0;
      if (nn > 0) { localStorage.setItem('mock.langNullN', String(nn - 1)); return null; }
      const c = cur(), t = Number(at);
      if (flag('mock.langRefuse') !== '1' && (lang === 'zh' || lang === 'en') && Number.isFinite(t) && t > c.at) localStorage.setItem(LL, JSON.stringify({ lang, at: t }));
      return cur();
    };
  }
  log(`mock 页面脚本 ${VERSION} 已装好`);
}
const MOCK_SCRIPT = path.join(WORK, 'mock-fsa.user.js');
fs.writeFileSync(MOCK_SCRIPT, `// mock 闪购助手页面脚本(launcher 测试用,不是真的)\nconst VERSION = '0.10.0-mock';\n(${mockFsaMain.toString()})(VERSION);\n`);
const MOCK_LANG_SCRIPT = path.join(WORK, 'mock-fsa-lang.user.js');   // 0.11:带 FSA.lang / FSA.setLang 的
fs.writeFileSync(MOCK_LANG_SCRIPT, `// mock 闪购助手页面脚本 0.11(launcher 测试用,不是真的)\nconst VERSION = '0.11.0-mock';\n(${mockFsaMain.toString()})(VERSION, true);\n`);
const ISO_OFF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?[+-]\d{2}:\d{2}$/;
const localOffset = ms => { const off = -new Date(ms).getTimezoneOffset(), a = Math.abs(off); return `${off < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`; };
// 一个控制请求,带 source 和 request_id(体里)
const ctlR = (inst, action, source, rid, o = {}) => ctl(inst, action, { ...o, body: JSON.stringify({ source, ...(rid !== undefined ? { request_id: rid } : {}) }) });
const jsonLines = f => readLines(f).map(l => { try { return JSON.parse(l); } catch { return { unparsable: l }; } });
const clickAll = inst => [...jsonLines(inst.info.clickLog + '.1'), ...jsonLines(inst.info.clickLog)];
const clickSeqs = inst => clickAll(inst).filter(e => Number.isInteger(e.seq)).map(e => e.seq);
const uniq = a => new Set(a).size === a.length;
// 开一个新的(或者用已有的)标签页上的会话,等模拟页面脚本装好
async function attachTab(c, targetId) {
  const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
  await c.send('Runtime.enable', {}, sessionId);
  return sessionId;
}
const fsaUp = (c, sid, ms = 15000) => waitFor(async () => (await ev(c, sid, '!!(window.FSA && window.FSA.state)', 3000)) || null, ms, 150);

// ═════════════ A. 启动前检查(假 HOME、不存在的脚本)═════════════
await run('guard', async () => {
  const g = path.join(WORK, 'guard'), fake = path.join(g, 'fakehome');
  const fakeSupport = path.join(fake, 'Library', 'Application Support', 'FlashSaleHelper');
  fs.mkdirSync(fakeSupport, { recursive: true });
  fs.mkdirSync(path.join(fake, 'Library', 'Logs'), { recursive: true });
  fs.mkdirSync(path.join(fake, 'Library', 'Application Support', 'Google', 'Chrome'), { recursive: true });
  try { fs.symlinkSync(fakeSupport, path.join(g, 'sneaky')); } catch {}
  // 硬链接:两个名字指着同一个文件(真的 control.log 被这样链出来时,往测试路径里写就是写真的)
  fs.writeFileSync(path.join(g, 'hl-a'), 'x\n');
  try { fs.linkSync(path.join(g, 'hl-a'), path.join(g, 'hl-control.log')); } catch {}
  fs.mkdirSync(path.join(g, 'pidcase'), { recursive: true });
  fs.mkdirSync(path.join(g, 'clickstate'), { recursive: true });
  try { fs.writeFileSync(path.join(g, 'clickstate', 'x'), 'x\n'); fs.linkSync(path.join(g, 'clickstate', 'x'), path.join(g, 'clickstate', 'click-log-state.json')); } catch {}
  fs.mkdirSync(path.join(g, 'laststate'), { recursive: true });   // 0.11.8:已停止记录文件 last-stop.json 也写在配置目录的上一级,是硬链接就不许用(同点击记录进度文件)
  try { fs.writeFileSync(path.join(g, 'laststate', 'x'), 'x\n'); fs.linkSync(path.join(g, 'laststate', 'x'), path.join(g, 'laststate', 'last-stop.json')); } catch {}
  fs.mkdirSync(path.join(g, 'langstate'), { recursive: true });   // 0.11:没设 FSA_LANG_FILE 时 lang.json 在配置目录的上一级
  try { fs.writeFileSync(path.join(g, 'langstate', 'x'), 'x\n'); fs.linkSync(path.join(g, 'langstate', 'x'), path.join(g, 'langstate', 'lang.json')); } catch {}
  const realHome = os.userInfo().homedir;
  const p1 = 20000 + Math.floor(Math.random() * 20000), p2 = p1 + 1;
  const good = {
    FSA_TEST: '1', FSA_URL: LIVE, FSA_MATCH: MATCH, FSA_PORT: String(p1), FSA_STATUS_PORT: String(p2),
    FSA_PROFILE: path.join(g, 'profile'), FSA_SCRIPT: path.join(g, 'no-such-script.user.js'), FSA_TOKEN_FILE: path.join(g, 'token'),
    FSA_LOG: path.join(g, 'launcher.log'), FSA_CONTROL_LOG: path.join(g, 'control.log'), FSA_CLICK_LOG: path.join(g, 'click.log'), FSA_SETTINGS: path.join(g, 'settings.json'), FSA_NO_CAFFEINATE: '1',
  };
  const go = (env, args = []) => spawnSync(process.execPath, [LAUNCHER, ...args], { env: { PATH: process.env.PATH, HOME: fake, TMPDIR: process.env.TMPDIR || '/tmp', ...env }, encoding: 'utf8', timeout: 15000 });
  try { fs.writeFileSync(path.join(g, 'pidcase', 'x'), 'x\n'); fs.linkSync(path.join(g, 'pidcase', 'x'), path.join(g, 'pidcase', `launcher-${p1}.pid`)); } catch {}
  const cases = [
    ['缺 FSA_LOG', { ...good, FSA_LOG: undefined }, /缺:FSA_LOG/],
    ['FSA_PORT=9333', { ...good, FSA_PORT: '9333' }, /FSA_PORT=9333 是正式运行用的端口/],
    ['FSA_STATUS_PORT=9334', { ...good, FSA_STATUS_PORT: '9334' }, /FSA_STATUS_PORT=9334 是正式运行用的端口/],
    ['两个端口相同', { ...good, FSA_STATUS_PORT: String(p1) }, /不能相同/],
    ['FSA_URL 是 TikTok', { ...good, FSA_URL: 'https://shop.tiktok.com/streamer/live/product/dashboard' }, /只能打开本机地址/],
    ['FSA_URL 指到 9334', { ...good, FSA_URL: 'http://127.0.0.1:9334/status' }, /端口是正式运行用的/],
    ['FSA_MATCH 匹配真页面', { ...good, FSA_MATCH: '^https://shop\\.tiktok\\.com/' }, /会匹配真的 LIVE Manager/],
    ['FSA_PROFILE 在(假)真配置目录里', { ...good, FSA_PROFILE: path.join(fakeSupport, 'chrome-profile') }, /FSA_PROFILE=.*真的配置目录/],
    ['FSA_TOKEN_FILE 经符号链接进真配置目录', { ...good, FSA_TOKEN_FILE: path.join(g, 'sneaky', 'control-token') }, /FSA_TOKEN_FILE=.*真的配置目录/],
    ['FSA_CONTROL_LOG 大小写不同也认', { ...good, FSA_CONTROL_LOG: path.join(fake, 'library', 'application support', 'flashsalehelper', 'control.log') }, /FSA_CONTROL_LOG=.*真的配置目录/],
    ['FSA_LOG 是真运行日志', { ...good, FSA_LOG: path.join(fake, 'Library', 'Logs', 'FlashSaleHelper.log') }, /真的运行日志/],
    ['FSA_PROFILE 是用户自己的 Chrome', { ...good, FSA_PROFILE: path.join(fake, 'Library', 'Application Support', 'Google', 'Chrome', 'Default') }, /FSA_PROFILE=.*真的配置目录/],
    ['FSA_PROFILE 把真配置目录包在里面', { ...good, FSA_PROFILE: path.join(fake, 'Library') }, /FSA_PROFILE=.*真的配置目录/],
    ['HOME 改了也认系统账户的主目录(只看路径)', { ...good, FSA_TOKEN_FILE: path.join(realHome, 'Library', 'Application Support', 'FlashSaleHelper', 'control-token') }, /FSA_TOKEN_FILE=.*真的配置目录/],
    ['没设 FSA_TEST 却设了 FSA_PORT', { FSA_PORT: String(p1), FSA_SCRIPT: good.FSA_SCRIPT }, /没设 FSA_TEST=1/],
    ['FSA_PROFILE=/', { ...good, FSA_PROFILE: '/' }, /FSA_PROFILE=\/ 指到了真的配置目录/],
    ['FSA_TOKEN_FILE=/', { ...good, FSA_TOKEN_FILE: '/' }, /FSA_TOKEN_FILE=\/ 指到了真的配置目录/],
    ['FSA_CONTROL_LOG 是硬链接', { ...good, FSA_CONTROL_LOG: path.join(g, 'hl-control.log') }, /FSA_CONTROL_LOG=.*硬链接/],
    ['pid 文件是硬链接', { ...good, FSA_PROFILE: path.join(g, 'pidcase', 'profile') }, /pid 文件=.*硬链接/],
    ['FSA_PROFILE 是 Chrome Beta 的', { ...good, FSA_PROFILE: path.join(fake, 'Library', 'Application Support', 'Google', 'Chrome Beta', 'Default') }, /FSA_PROFILE=.*真的配置目录/],
    ['FSA_PROFILE 是 Chrome Canary 的', { ...good, FSA_PROFILE: path.join(fake, 'Library', 'Application Support', 'Google', 'Chrome Canary') }, /FSA_PROFILE=.*真的配置目录/],
    ['FSA_PROFILE 是 Chromium 的', { ...good, FSA_PROFILE: path.join(fake, 'Library', 'Application Support', 'Chromium', 'Default') }, /FSA_PROFILE=.*真的配置目录/],
    ['FSA_MATCH 匹配真页面的子页面', { ...good, FSA_MATCH: '^https://shop\\.tiktok\\.com/streamer/live/product/list' }, /会匹配真的 LIVE Manager/],
    // 0.10:起始页是 partner center
    ['FSA_URL 是真的 partner center', { ...good, FSA_URL: 'https://partner.us.tiktokshop.com/home?market=100&region=US&workbench_role=1' }, /只能打开本机地址/],
    ['FSA_MATCH 匹配真的 partner center(正则里没写 tiktok)', { ...good, FSA_MATCH: '^https://partner\\.us\\.' }, /会匹配真的 LIVE Manager/],
    ['FSA_START_MATCH 不是合法的正则', { ...good, FSA_START_MATCH: '(' }, /FSA_START_MATCH=.*不是合法的正则/],
    ['FSA_START_MATCH 匹配真的 Partner Center', { ...good, FSA_START_MATCH: '^https://partner' }, /FSA_START_MATCH=.*会匹配真的网站/],
    ['FSA_SHOP_MATCH 什么都匹配(真的网站也算)', { ...good, FSA_SHOP_MATCH: '.*' }, /FSA_SHOP_MATCH=.*会匹配真的网站/],
    ['FSA_SHOP_MATCH 写了 tiktok', { ...good, FSA_SHOP_MATCH: 'tiktok' }, /FSA_SHOP_MATCH=.*会匹配真的网站/],
    ['FSA_FALLBACK_URL 是真的网站', { ...good, FSA_FALLBACK_URL: 'https://partner.us.tiktokshop.com/' }, /FSA_FALLBACK_URL=.*只能打开本机地址/],
    ['缺 FSA_SETTINGS', { ...good, FSA_SETTINGS: undefined }, /缺:FSA_SETTINGS/],
    ['FSA_SETTINGS 在(假)真配置目录里', { ...good, FSA_SETTINGS: path.join(fakeSupport, 'settings.json') }, /FSA_SETTINGS=.*真的配置目录/],
    ['FSA_SETTINGS 是硬链接', { ...good, FSA_SETTINGS: path.join(g, 'hl-control.log') }, /FSA_SETTINGS=.*硬链接/],
    ['没设 FSA_TEST 却设了 FSA_SETTINGS', { FSA_SETTINGS: path.join(g, 'settings.json'), FSA_SCRIPT: good.FSA_SCRIPT }, /没设 FSA_TEST=1/],
    // 0.10:点击记录
    ['缺 FSA_CLICK_LOG', { ...good, FSA_CLICK_LOG: undefined }, /缺:FSA_CLICK_LOG/],
    ['FSA_CLICK_LOG 在(假)真配置目录里', { ...good, FSA_CLICK_LOG: path.join(fakeSupport, 'click.log') }, /FSA_CLICK_LOG=.*真的配置目录/],
    ['FSA_CLICK_LOG 经符号链接进真配置目录', { ...good, FSA_CLICK_LOG: path.join(g, 'sneaky', 'click.log') }, /FSA_CLICK_LOG=.*真的配置目录/],
    ['FSA_CLICK_LOG 是真运行日志目录里的', { ...good, FSA_CLICK_LOG: path.join(fake, 'Library', 'Logs', 'FlashSaleHelper-click.log') }, /FSA_CLICK_LOG=.*真的运行日志/],
    ['FSA_CLICK_LOG 是硬链接', { ...good, FSA_CLICK_LOG: path.join(g, 'hl-control.log') }, /FSA_CLICK_LOG=.*硬链接/],
    ['FSA_CLICK_LOG=/', { ...good, FSA_CLICK_LOG: '/' }, /FSA_CLICK_LOG=\/ 指到了真的配置目录/],
    ['点击记录进度文件是硬链接', { ...good, FSA_PROFILE: path.join(g, 'clickstate', 'profile') }, /点击记录进度文件=.*硬链接/],
    ['已停止记录文件(last-stop.json)是硬链接', { ...good, FSA_PROFILE: path.join(g, 'laststate', 'profile') }, /已停止记录文件=.*硬链接/],
    ['没设 FSA_TEST 却设了 FSA_CLICK_LOG', { FSA_CLICK_LOG: path.join(g, 'click.log'), FSA_SCRIPT: good.FSA_SCRIPT }, /没设 FSA_TEST=1/],
    // 0.11:语言文件、通知记录(测试模式下可选;设了就按同样的规则查)
    ['FSA_LANG_FILE 在(假)真配置目录里', { ...good, FSA_LANG_FILE: path.join(fakeSupport, 'lang.json') }, /FSA_LANG_FILE=.*真的配置目录/],
    ['FSA_LANG_FILE 经符号链接进真配置目录', { ...good, FSA_LANG_FILE: path.join(g, 'sneaky', 'lang.json') }, /FSA_LANG_FILE=.*真的配置目录/],
    ['FSA_LANG_FILE 是硬链接', { ...good, FSA_LANG_FILE: path.join(g, 'hl-control.log') }, /FSA_LANG_FILE=.*硬链接/],
    ['语言文件(没设 FSA_LANG_FILE,在配置目录上一级)是硬链接', { ...good, FSA_PROFILE: path.join(g, 'langstate', 'profile') }, /语言文件=.*硬链接/],
    ['FSA_NOTIFY_FILE 在(假)真配置目录里', { ...good, FSA_NOTIFY_FILE: path.join(fakeSupport, 'notify.log') }, /FSA_NOTIFY_FILE=.*真的配置目录/],
    ['FSA_NOTIFY_FILE 是真运行日志目录里的', { ...good, FSA_NOTIFY_FILE: path.join(fake, 'Library', 'Logs', 'FlashSaleHelper-notify.log') }, /FSA_NOTIFY_FILE=.*真的运行日志/],
    ['FSA_NOTIFY_FILE=/', { ...good, FSA_NOTIFY_FILE: '/' }, /FSA_NOTIFY_FILE=\/ 指到了真的配置目录/],
  ];
  for (const [name, env, re] of cases) {
    const clean = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined));
    const r = go(clean);
    check(`拒绝:${name}`, r.status === 2 && re.test(r.stderr), { status: r.status, stderr: (r.stderr || '').slice(0, 300) });
  }
  check('被拒时什么都没建(临时路径、假配置目录)', !fs.existsSync(good.FSA_TOKEN_FILE) && !fs.existsSync(good.FSA_PROFILE) && fs.readdirSync(fakeSupport).length === 0, fs.readdirSync(fakeSupport));
  // --check-config:只查,不碰文件
  const cc = go(good, ['--check-config', path.join(g, 'wrap-ok'), path.join(g, 'wrap-ok', 'run.json')]);
  check('--check-config:配置都对 → 退出 0,什么都没建', cc.status === 0 && !fs.existsSync(good.FSA_TOKEN_FILE) && !fs.existsSync(good.FSA_PROFILE) && !fs.existsSync(good.FSA_LOG) && !fs.existsSync(path.join(g, 'wrap-ok')), { status: cc.status, err: cc.stderr });
  const cc2 = go(good, ['--check-config', path.join(fakeSupport, 'run.json')]);
  check('--check-config:另外给的路径在真配置目录里 → 退出 2', cc2.status === 2 && /--check-config=.*真的配置目录/.test(cc2.stderr), { status: cc2.status, err: cc2.stderr });
  // test-launch:路径不对时在建任何东西、起 Chrome 之前就停(退出 2)
  const wrapGo = args => spawnSync(process.execPath, [WRAP, '--url', LIVE, '--match', MATCH, '--script', SCRIPT, ...args], { env: { PATH: process.env.PATH, HOME: fake, TMPDIR: process.env.TMPDIR || '/tmp' }, encoding: 'utf8', timeout: 30000 });
  const badDir = path.join(fakeSupport, 'wrap-test');
  const w1 = wrapGo(['--dir', badDir]);
  check('test-launch:--dir 在(假)真配置目录里 → 退出 2,目录没建,没起 Chrome', w1.status === 2 && !fs.existsSync(badDir) && fs.readdirSync(fakeSupport).length === 0 && !/"chromePid"/.test(w1.stdout), { status: w1.status, out: (w1.stdout + w1.stderr).slice(0, 300) });
  const okDir = path.join(g, 'wrap-ok');
  const w2 = wrapGo(['--dir', okDir, '--info', path.join(fakeSupport, 'run.json')]);
  check('test-launch:--info 在真配置目录里 → 退出 2,--dir 也没建', w2.status === 2 && !fs.existsSync(okDir) && fs.readdirSync(fakeSupport).length === 0 && !/"chromePid"/.test(w2.stdout), { status: w2.status, out: (w2.stdout + w2.stderr).slice(0, 300) });
  const ok = go(good);
  check('对照:配置都对时通过检查(这里因为故意不给脚本才退出)', ok.status === 1 && /找不到脚本文件/.test(ok.stdout + ok.stderr), { status: ok.status, out: (ok.stdout + ok.stderr).slice(0, 300) });
  // ── 不开浏览器:note() 的"只留最近 5 条"不挤掉开机守门那条提示(裁决第五节第 1 条)。把 launcher.mjs 里的 note 原文截出来,用假的 log / ridTag 单独跑
  {
    const src = fs.readFileSync(LAUNCHER, 'utf8');
    const m = /const note = \(level, text, rid\) => \{[\s\S]*?\n  \};/.exec(src);
    const tm = /const GUARD_TOLD = '([^']*)';/.exec(src);
    let res = null;
    try {
      const GT = tm[1];
      const mk = () => { const own = []; const f = new Function('ownAlerts', 'ridTag', 'log', 'GUARD_TOLD', m[0] + '\nreturn note;'); return { own, note: f(own, r => (r ? `(request_id=${r})` : ''), () => {}, GT) }; };
      const a = mk(); a.note('warn', GT); for (let i = 1; i <= 7; i++) a.note('info', 'x' + i, 'r' + i);                 // 提示最早,后面 7 条别的
      const b = mk(); for (let i = 1; i <= 7; i++) b.note('info', 'x' + i, 'r' + i);                                       // 没有这条提示:和以前一样,留最近 5 条
      const c2 = mk(); c2.note('info', 'x0'); c2.note('warn', GT); for (let i = 1; i <= 7; i++) c2.note('info', 'x' + i, 'r' + i); // 提示不是最早的一条
      const d = mk(); d.note('warn', GT); d.note('warn', GT); d.note('warn', GT);                                          // 它自己重复来:照旧合并成一条
      res = { a: a.own.map(q => q.text), b: b.own.map(q => q.text), c: c2.own.map(q => q.text), d: d.own.map(q => q.text), GT };
    } catch (e) { res = { error: String(e) }; }
    check('note():超过 5 条时,开机守门那条提示(最早的一条)不被丢,丢的是最早的一条别的', !!res && !res.error && res.a.length === 5 && res.a[0] === res.GT && res.a.join('|') === [res.GT, 'x4(request_id=r4)', 'x5(request_id=r5)', 'x6(request_id=r6)', 'x7(request_id=r7)'].join('|'), res);
    check('note():没有那条提示时,还是留最近 5 条、丢最早的(和以前逐个一样)', !!res && !res.error && res.b.join('|') === ['x3', 'x4', 'x5', 'x6', 'x7'].map(q => q + '(request_id=r' + q.slice(1) + ')').join('|'), res);
    check('note():那条提示不是最早的一条时也留着,丢的是最早的别的', !!res && !res.error && res.c.length === 5 && res.c.includes(res.GT), res);
    check('note():那条提示自己连着来:照旧合并成一条(×3)', !!res && !res.error && res.d.length === 1 && res.d[0] === res.GT + '(×3)', res);
  }
  // ── 不开浏览器:开机守门小脚本(BOOT_GUARD)的第 2 条「页面里已经有 window.FSA 就不动」(规矩 1)。
  //    把 launcher.mjs 里 `const BOOT_GUARD = T => `…`;` 的原文截出来,在 node 的 vm 里造一个假的页面环境跑它(不开 Chrome、不起后台程序、不连端口)。
  //    情形 A:有 window.FSA,其余五条都成立(顶层、LIVE 地址、离 T 10 秒、存档在运行、开始和心跳都在 T 之前)→ 只有这一条能拦住它;
  //    情形 B(对照):同样的环境、没有 window.FSA → 守门动手。B 在,才说明 A 不动是第 2 条拦的,不是假环境本身不对。
  //    去掉那一句以后 A 必红、B 不变。bootguard-r1 守不住这一句(接管和第一轮读状态同时跑,守门常在装脚本之前就被读状态撤下),所以这条是它唯一的守卫
  {
    const src = fs.readFileSync(LAUNCHER, 'utf8');
    const bm = /const BOOT_GUARD = T => `[\s\S]*?`;\n/.exec(src);
    const T0 = 1_700_000_000_000, NOW = T0 + 10e3, S0 = T0 - 50e3, B0 = T0 - 10e3;
    const RAW0 = JSON.stringify({ running: true, startedAt: S0, savedAt: B0, mode: 'live', paused: '' });
    let out = null;
    try {
      const mkBoot = new Function('MATCH', 'LAST_STOP_MAX_AGE', bm[0] + '\nreturn BOOT_GUARD;');
      const body = mkBoot(/^https:\/\/live\.example\.test\/live\//, 30 * 60e3)(T0);
      const env = withFsa => {
        const mem = k => { const m = new Map(); return { m, getItem: x => (m.has(x) ? m.get(x) : null), setItem: (x, v) => { m.set(x, String(v)); } }; };
        const ls = mem(), ss = mem();
        ls.m.set('fsa.v3', RAW0);
        // window 就是全局对象(和浏览器一样:window.FSA、globalThis.FSA、裸写的 FSA 是同一个);Date 是真的 Date,只把「现在」钉住
        const win = vm.createContext({ location: { href: 'https://live.example.test/live/dashboard' }, localStorage: ls, sessionStorage: ss });
        vm.runInContext(`var window = globalThis, top = globalThis, self = globalThis; { const D = Date; globalThis.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(${NOW}); } static now() { return ${NOW}; } }; }${withFsa ? ' window.FSA = {};' : ''}`, win);
        const ret = vm.runInContext(body, win);
        const sj = ss.getItem('fsa.resumeGuard');
        return { ret, stored: ls.getItem('fsa.v3'), mark: win.__FSA_RESUME_GUARD__ === undefined ? null : JSON.parse(JSON.stringify(win.__FSA_RESUME_GUARD__)), sess: sj === null ? null : JSON.parse(sj) };
      };
      out = { A: env(true), B: env(false) };
    } catch (e) { out = { error: String(e) }; }
    check('BOOT_GUARD 小脚本:从 launcher.mjs 里截到了原文、在假页面环境里跑得起来(截不到就是红,不跳过)', !!bm && !!out && !out.error, out && out.error);
    const A = out && out.A, B = out && out.B;
    check('BOOT_GUARD 守门第 2 条(规矩 1):页面里已经有 window.FSA → 返回 0,存档一个字没变,window 和 sessionStorage 里都没有记号', !!A && A.ret === 0 && A.stored === RAW0 && A.mark === null && A.sess === null, A);
    let bs = null;
    try { bs = JSON.parse(B.stored); } catch {}
    const mkOk = m => !!m && m.at === T0 && m.startedAt === S0 && m.savedAt === B0 && m.did === NOW;
    check('BOOT_GUARD 对照(同样的环境、没有 window.FSA):守门动手 → 返回 1,存档变成不在运行、心跳 = 现在、别的字段不变,window 和 sessionStorage 两处记号一样、at = T、开始和心跳是原来的、动手时间 = 现在', !!B && B.ret === 1 && !!bs && bs.running === false && bs.savedAt === NOW && bs.startedAt === S0 && bs.mode === 'live' && mkOk(B.mark) && mkOk(B.sess), B);
  }
});

// ═════════════ B/C/D1/D5/D7/E/F1. 实例 one ═════════════
await run('one', async () => {
  const one = await launch('one');
  instances.push(one);
  const { cdpPort, apiPort, launcherPid } = one.info;
  check('包装:两个端口随机、不同、都不是 9333/9334', cdpPort !== apiPort && !FORBIDDEN.has(cdpPort) && !FORBIDDEN.has(apiPort), { cdpPort, apiPort });
  const chromeCmd = execFileSync('/bin/ps', ['-o', 'command=', '-p', String(one.info.chromePid)], { encoding: 'utf8' });
  check('包装起的 Chrome 是静音的(--mute-audio):页面脚本的报警声不能从测试机的喇叭出来', chromeCmd.includes('--mute-audio') && chromeCmd.includes('--headless'), chromeCmd.slice(0, 200));
  check('正式的 launcher 不改 Chrome 的声音(报警声主播要听得到)', !fs.readFileSync(LAUNCHER, 'utf8').includes('--mute-audio'));
  const rp = await readyPage(one);
  check('launcher 起来了,页面脚本装上了(/status 有 page_version)', !!rp, rp && rp.st);
  if (!rp) return;
  const { c, sid } = rp;
  const out = fs.readFileSync(path.join(one.dir, 'launcher.out'), 'utf8');
  check('launcher 用的是测试端口和临时目录', out.includes(`127.0.0.1:${apiPort}`) && !out.includes(':9334'), out.slice(0, 400));

  // 密钥文件
  const t1 = one.token();
  check('密钥:64 位十六进制 + 换行,权限 600', /^[0-9a-f]{64}\n$/.test(fs.readFileSync(one.info.token, 'utf8')) && mode(one.info.token) === '600', mode(one.info.token));
  check('密钥目录里没有留下临时文件', !fs.readdirSync(one.dir).some(f => f.endsWith('.tmp')), fs.readdirSync(one.dir));

  // CORS
  const s1 = await req(apiPort, 'GET', '/status', { headers: { Origin: 'http://127.0.0.1:8765' } });
  const s2 = await req(apiPort, 'OPTIONS', '/status', { headers: { Origin: 'http://127.0.0.1:8765', 'Access-Control-Request-Method': 'GET' } });
  const s3 = await req(apiPort, 'GET', '/status');
  const acao = r => Object.keys(r.headers || {}).filter(h => h.startsWith('access-control-'));
  check('/status 带 8765 的 Origin:200,不回任何 Access-Control-* 头', s1.status === 200 && acao(s1).length === 0, s1.headers);
  check('/status 预检 OPTIONS:405,没有 Access-Control-* 头', s2.status === 405 && acao(s2).length === 0, { status: s2.status, h: s2.headers });
  check('/status 普通请求:200,没有 Access-Control-* 头', s3.status === 200 && acao(s3).length === 0);
  check('launcher.mjs 里不再有 Access-Control-Allow-Origin', !fs.readFileSync(LAUNCHER, 'utf8').includes('Access-Control-Allow'));

  // 防睡眠
  const caf = caffeinateOf(launcherPid);
  check(`防睡眠:launcher 的子进程 caffeinate -i -w ${launcherPid}`, !!caf && caf.cmd.includes(`-i -w ${launcherPid}`), caf);

  // ── 控制记录和 source ──
  const before = controlEntries(one).length;
  const rA = await ctl(one, 'stop');
  const rB = await ctl(one, 'stop', { header: 'qa-bot' });
  const rC = await ctl(one, 'stop', { source: 'tlt', header: 'other' });
  check('没在运行时停止:409 not_running(和以前一样)', rA.status === 409 && rA.json && rA.json.error === 'not_running', rA.json);
  // [名字, 原因代码, 请求, 回的状态码]:身份/来源不对 403;请求体写错了 400(带代码,不是 403)
  const bad = [
    ['错的密钥', 'bad_token', { token: 'f'.repeat(64) }, 403],
    ['没带密钥', 'no_token', { token: null }, 403],
    ['带 Origin', 'origin', { headers: { Origin: 'http://127.0.0.1:8765' } }, 403],
    ['带 Sec-Fetch-Site', 'sec_fetch', { headers: { 'Sec-Fetch-Site': 'same-origin' } }, 403],
    ['Content-Type 不对', 'content_type', { ct: 'text/plain' }, 403],
    ['body 不是 JSON', 'bad_json', { body: 'stop please' }, 400],
    ['body 是数组', 'bad_json', { body: '["tlt"]' }, 400],
    ['source 有怪字符', 'bad_source', { body: JSON.stringify({ source: 'bad source!\n' }) }, 400],
    ['source 不是字符串', 'bad_source', { body: JSON.stringify({ source: 42 }) }, 400],
    ['body 超过 1 KB', 'too_large', { body: JSON.stringify({ source: 'x'.repeat(2000) }) }, 403],
    ['Host 不是本机', 'bad_host', { headers: { Host: 'evil.example:' + apiPort } }, 403],
  ];
  const badRes = [];
  for (const [name, reason, o, code] of bad) badRes.push([name, reason, await ctl(one, 'start', o), code]);
  const g405 = await req(apiPort, 'GET', '/stop', { headers: { Authorization: 'Bearer ' + t1 } });
  // 不拒的:body 里多了别的键(不管);X-FSA-Source 头不合规(当没带,记 unknown)
  const rExtra = await ctl(one, 'stop', { body: JSON.stringify({ source: 'tlt', request_id: 'r-1', x: 1 }) });
  const rHdr = await ctl(one, 'stop', { header: 'bad header!' });
  await sleep(200);
  const es = controlEntries(one).slice(before);
  info('control.log 新增', es.length, '行');
  check('控制记录:source 取 body,没有就取 X-FSA-Source 头,都没有是 unknown', es[0] && es[0].source === 'unknown' && es[1] && es[1].source === 'qa-bot' && es[2] && es[2].source === 'tlt', es.slice(0, 3));
  check('控制记录:接受/拒绝都记,带 action、http、result', es.slice(0, 3).every(e => e.kind === 'request' && e.action === 'stop' && e.http === 409 && e.result === 'not_running'), es.slice(0, 3));
  for (const [i, [name, reason, r, code]] of badRes.entries()) {
    const e = es[3 + i];
    const err = code === 403 ? 'forbidden' : reason;
    check(`拒绝(${name}):回 ${code} ${err},记录原因 ${reason}`, r.status === code && (r.json ? r.json.error === err : r.body === err) && e && e.http === code && e.reason === reason
      && e.result === (code === 403 ? 'forbidden' : 'bad_request'), { status: r.status, body: r.body, entry: e });
  }
  const eSrc = es.find(e => e.reason === 'bad_source');
  check('source 不合法时记成 invalid(不把原文写进记录)', eSrc && eSrc.source === 'invalid', eSrc);
  const e405 = es[3 + bad.length];
  check('GET /stop:405,也记一条', g405.status === 405 && e405 && e405.http === 405 && e405.reason === 'method_get', { status: g405.status, e405 });
  const eExtra = es[4 + bad.length], eHdr = es[5 + bad.length];
  check('body 里多了别的键:不拒,照常处理(not_running),source 取 body', rExtra.status === 409 && rExtra.json.error === 'not_running' && eExtra && eExtra.source === 'tlt' && eExtra.result === 'not_running', { r: rExtra.json, e: eExtra });
  check('X-FSA-Source 头不合规:不拒,当没带(记 unknown)', rHdr.status === 409 && rHdr.json.error === 'not_running' && eHdr && eHdr.source === 'unknown', { r: rHdr.json, e: eHdr });
  check('控制记录权限 600,每行都是 JSON', mode(one.info.controlLog) === '600' && controlEntries(one).every(e => !e.unparsable));
  check('控制记录第一行是 launcher_start', controlEntries(one)[0].kind === 'launcher_start' && controlEntries(one)[0].pid === launcherPid);
  const st = await one.status();
  check('/status 的 alerts 里有「外部程序(qa-bot)请求停止」', st.alerts.some(a => a.text.includes('外部程序(qa-bot)请求停止')), st.alerts.map(a => a.text));

  // ── D1:开始后马上停止(以前回 busy)──
  let t0 = Date.now();
  const r1 = await ctl(one, 'start', { source: 'tlt' });
  const r2 = await ctl(one, 'stop', { source: 'tlt' });
  const r2b = await ctl(one, 'stop', { source: 'tlt' });
  info('start', r1.status, JSON.stringify(r1.json), `stop(+${r2.ms}ms)`, r2.status, JSON.stringify(r2.json), 'stop again', r2b.status, JSON.stringify(r2b.json));
  check('开始:200', r1.status === 200 && r1.json.accepted === 'start', r1.json);
  check('开始后不到 2 秒停止:200(不再是 busy),2 秒内回话', r2.status === 200 && r2.json.ok === true && r2.json.accepted === 'stop' && r2.ms < 2000, r2.json);
  check('紧接着再停一次:不是 busy', !(r2b.json && r2b.json.error === 'busy') && (r2b.status === 200 || (r2b.json && r2b.json.error === 'not_running')), r2b.json);
  let p = await pageUp(c, sid, t0);
  await sleep(1200);
  p = await ev(c, sid, PAGE);
  info('页面:', JSON.stringify({ running: p.running, stored: p.stored && p.stored.running, log: p.log }));
  check('刷新后页面起来是停着的(没有先恢复运行)', p.fsa && !p.running && p.stored && p.stored.running === false && !p.log.some(m => RESUME_MSGS.test(m)), p);
  check('/status running 变 false', !!(await statusUntil(one, s => s.running === false && ['ok', 'no_list'].includes(s.page))));
  // D5:开始照样限流
  const r3 = await ctl(one, 'start', { source: 'tlt' });
  const r4 = await ctl(one, 'stop', { source: 'tlt' });
  check('开始照样受限:刚开始/刚有指令时回 busy', r3.status === 409 && r3.json.error === 'busy', r3.json);
  check('同一时刻的停止不受限(not_running,不是 busy)', r4.status === 409 && r4.json.error === 'not_running', r4.json);

  // D7:确认框开着时停止 → awaiting_approval(和以前一样,第 7 步再改)
  await c.send('Page.enable', {}, sid);
  await ev(c, sid, `setTimeout(() => confirm('测试用确认框'), 0), 1`);
  await statusUntil(one, s => s.paused_reason === 'awaiting_approval', 5000);
  const r5 = await ctl(one, 'stop', { source: 'tlt' });
  check('确认框开着:停止回 409 awaiting_approval', r5.status === 409 && r5.json.error === 'awaiting_approval', r5.json);
  await c.send('Page.handleJavaScriptDialog', { accept: false }, sid);
  await sleep(500);
  const r6 = await ctl(one, 'stop', { source: 'tlt' });
  check('确认框关掉后:停止照常(not_running)', r6.status === 409 && r6.json.error === 'not_running', r6.json);
  c.close();

  // ── E/F1:重启 = 换密钥;旧的 caffeinate 跟着退 ──
  const cafPid = caf && caf.pid;
  const ex = await one.stop();
  check('包装收到 SIGTERM 后退出', !ex.timeout, ex);
  await sleep(500);
  check('launcher 退了,caffeinate 也退了', !alive(launcherPid) && cafPid && !alive(cafPid), { launcher: alive(launcherPid), caffeinate: cafPid && alive(cafPid) });
  check('包装起的 Chrome 也结束了', !alive(one.info.chromePid));

  // 重启:同一个目录。API 一能连上就读密钥文件,必须已经是新的
  const tSpawn = Date.now();
  const relaunch = launch('one');
  const runInfo = await waitFor(() => { const j = JSON.parse(fs.readFileSync(path.join(one.dir, 'run.json'), 'utf8')); return j.launcherPid ? j : null; }, 30000, 2);
  let firstToken = null, firstAt = null, refusedBefore = 0;
  for (let i = 0; i < 4000 && runInfo; i++) {
    const okConn = await new Promise(res => { const s = net.connect(guardPort(runInfo.apiPort), '127.0.0.1'); s.on('connect', () => { s.destroy(); res(true); }); s.on('error', () => res(false)); });
    if (okConn) { firstToken = fs.readFileSync(runInfo.token, 'utf8').trim(); firstAt = Date.now() - tSpawn; break; }
    refusedBefore++;
    await sleep(3);
  }
  const one2 = await relaunch;
  instances.push(one2);
  info(`第一次连上新接口:启动后 ${firstAt} ms(之前连接被拒 ${refusedBefore} 次)`);
  const t2 = one2.token();
  check('重启后:接口一能连上,密钥文件里已经是新密钥', firstToken && firstToken === t2 && t2 !== t1, { firstAt, refusedBefore, same: firstToken === t2, changed: t2 !== t1 });
  check('新密钥:64 位十六进制,权限 600', /^[0-9a-f]{64}$/.test(t2) && mode(one2.info.token) === '600');
  const rOld = await ctl(one2, 'stop', { token: t1 });
  const rNew = await ctl(one2, 'stop', { token: t2 });
  check('旧密钥被拒(403)', rOld.status === 403, rOld.body);
  check('新密钥能用', rNew.status === 200 || (rNew.json && ['not_running', 'loading', 'no_page'].includes(rNew.json.error)) || (rNew.json && rNew.json.queued), rNew.json);
  await sleep(300);
  const all = controlEntries(one2);
  check('控制记录里两次 launcher_start', all.filter(e => e.kind === 'launcher_start').length === 2);
  const leaks = [];
  for (const f of fs.readdirSync(one.dir)) {
    const fp = path.join(one.dir, f);
    if (f === 'control-token' || !fs.statSync(fp).isFile()) continue;
    const s = fs.readFileSync(fp, 'latin1');
    if (s.includes(t1) || s.includes(t2)) leaks.push(f);
  }
  for (const f of fs.readdirSync(WORK).filter(f => f.startsWith('one.'))) { const s = fs.readFileSync(path.join(WORK, f), 'latin1'); if (s.includes(t1) || s.includes(t2)) leaks.push(f); }
  check('密钥没有出现在任何日志/记录/输出里', leaks.length === 0, leaks);
  await one2.stop();
});

// ═════════════ D2. 实例 two:页面刷新中(脚本还没装好)收到停止 ═════════════
await run('two', async () => {
  const two = await launch('two');
  instances.push(two);
  const rp = await readyPage(two);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  let t = await navigate(c, sid, LIVE + '?slow=4000');
  check('慢页面上脚本装好了', !!(await pageUp(c, sid, t)));
  await statusUntil(two, s => ['ok', 'no_list'].includes(s.page));
  t = Date.now();
  const r1 = await ctl(two, 'start', { source: 'tlt' });
  check('开始:200', r1.status === 200, r1.json);
  const gone = await waitFor(async () => { const p = await ev(c, sid, PAGE, 2000); return p.bootAt > t && !p.fsa ? p : null; }, 5000, 30);
  check('页面刷新了,新页面还在等慢脚本(页面脚本还没装)', !!gone, gone);
  const rs = await ctl(two, 'stop', { source: 'tlt' });
  info('stop:', rs.status, JSON.stringify(rs.json), rs.ms + 'ms');
  check('刷新中停止:200 accepted + queued,2 秒内回话', rs.status === 200 && rs.json.accepted === 'stop' && rs.json.queued === true && rs.ms < 2000, rs.json);
  const stQ = await statusUntil(two, s => s.running === false, 3000);
  const pq = await ev(c, sid, PAGE, 2000);
  check('排队期间(页面还没起来)/status 就不再报"在运行"', stQ && !pq.fsa, { status: stQ && { page: stQ.page, running: stQ.running }, fsaUpAlready: pq.fsa });
  await pageUp(c, sid, t);
  await sleep(1200);
  const p = await ev(c, sid, PAGE);
  info('页面:', JSON.stringify({ running: p.running, startedAt: p.startedAt, stored: p.stored && p.stored.running, log: p.log }));
  check('页面起来时就是停着的(没有恢复运行、没有先跑再停)', p.fsa && !p.running && p.startedAt === 0 && p.stored.running === false && !p.log.some(m => RESUME_MSGS.test(m)), p);
  const del = await waitFor(() => controlEntries(two).find(e => e.kind === 'delivered'), 5000);
  check('控制记录:先 queued,送到后补一条 delivered', !!del && controlEntries(two).some(e => e.kind === 'request' && e.action === 'stop' && e.result === 'queued') && del.queued_at && del.sources.includes('tlt'), del);
  const st = await statusUntil(two, s => s.alerts.some(a => a.text.includes('收下的停止已送到页面')));
  check('/status alerts 里有「收下的停止已送到页面」,running false', st && st.running === false, st && st.alerts.map(a => a.text));
  c.close();
  await two.stop();
});

// ═════════════ D3 + 连上 Chrome 之前 + 轮转 + 强杀:实例 three ═════════════
await run('three', async () => {
  const three = await launch('three', ['--control-log-max', '4096']);
  instances.push(three);
  const rp = await readyPage(three);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  // 对照:存储里是"在运行"(3 小时内),刷新后页面会自己接着跑
  await setStoredRunning(c, sid);
  let t = await navigate(c, sid, LIVE + '?slow=1000');
  let p = await pageUp(c, sid, t);
  await sleep(800);
  p = await ev(c, sid, PAGE);
  check('对照:不停的话,刷新后页面会自己接着运行', p.running === true, { running: p.running, log: p.log });
  const rc = await ctl(three, 'stop', { source: 'tlt' });
  check('对照收尾:停止 200', rc.status === 200, rc.json);
  await waitFor(async () => !(await ev(c, sid, PAGE)).running, 5000);
  await sleep(2300);   // 过了"两次指令 2 秒"
  // 真正的:存储里是"在运行",页面在加载、脚本还没装,这时停止
  await setStoredRunning(c, sid);
  t = await navigate(c, sid, LIVE + '?slow=6000');
  await waitFor(async () => { const q = await ev(c, sid, PAGE, 2000); return q.bootAt > t && !q.fsa; }, 5000, 30);
  const rs = await ctl(three, 'stop', { source: 'tlt' });
  check('脚本还没装好时停止:200 queued', rs.status === 200 && rs.json.queued === true, rs.json);
  await sleep(2300);
  const rStart = await ctl(three, 'start', { source: 'tlt' });
  const rResume = await ctl(three, 'resume', { source: 'tlt' });
  check('停止还没送到时,开始/继续回 stop_pending(不是 busy、loading)', rStart.json && rStart.json.error === 'stop_pending' && rResume.json && rResume.json.error === 'stop_pending', [rStart.json, rResume.json]);
  p = await pageUp(c, sid, t);
  await sleep(1200);
  p = await ev(c, sid, PAGE);
  info('页面:', JSON.stringify({ running: p.running, stored: p.stored && p.stored.running, log: p.log }));
  check('页面起来是停着的,没有自动恢复', p.fsa && !p.running && p.startedAt === 0 && p.stored.running === false && !p.log.some(m => RESUME_MSGS.test(m)), p);
  check('送到后有 delivered 记录', !!(await waitFor(() => controlEntries(three).find(e => e.kind === 'delivered'), 5000)));
  // 送到以后,改成"停"的小脚本撤掉了:之后照常能开始(刷新后接着跑)
  await sleep(2300);
  t = Date.now();
  const rGo = await ctl(three, 'start', { source: 'tlt' });
  p = await pageUp(c, sid, t);
  await sleep(1000);
  p = await ev(c, sid, PAGE);
  check('送到以后再开始:页面刷新后照常运行(没有留下改成"停"的小脚本)', rGo.status === 200 && p.running === true, { r: rGo.json, running: p.running, log: p.log });
  const rEnd = await ctl(three, 'stop', { source: 'tlt' });
  check('停止 200', rEnd.status === 200, rEnd.json);
  c.close();
  await three.stop();

  // 重启 three,接口一开就发停止:这时还没连上 Chrome,应当收下(queued),连上后送到
  const relaunch = launch('three', ['--control-log-max', '4096']);
  const runInfo = await waitFor(() => { const j = JSON.parse(fs.readFileSync(path.join(three.dir, 'run.json'), 'utf8')); return j.launcherPid ? j : null; }, 30000, 2);
  let early = null;
  for (let i = 0; i < 3000 && runInfo && !early; i++) {
    let tok = null;
    try { tok = fs.readFileSync(runInfo.token, 'utf8').trim(); } catch {}
    if (tok && runInfo.apiPort) {
      const r = await ctl({ info: runInfo, token: () => tok }, 'stop', { source: 'tlt' });
      if (r.status && r.status !== 403) early = r;
    }
    if (!early) await sleep(3);
  }
  const three2 = await relaunch;
  instances.push(three2);
  const outLog = fs.readFileSync(three2.info.log, 'utf8');
  const hitEarly = /还没连上专用 Chrome,已收下/.test(outLog);
  info('最早的停止:', early && early.status, early && JSON.stringify(early.json), hitEarly ? '(赶在连上 Chrome 之前)' : '(没赶上连上之前的那一小段)');
  check('接口一开就发的停止:200(收下或已送到)', early && early.status === 200 || (early && early.json && early.json.error === 'not_running'), early && early.json);
  if (hitEarly) {
    const sinceStart = () => { const es = controlEntries(three2); const i = es.map(e => e.kind).lastIndexOf('launcher_start'); return es.slice(i); };
    check('连上 Chrome 之前收下的停止:回 queued,连上后补 delivered', early.json.queued === true && !!(await waitFor(() => sinceStart().some(e => e.kind === 'delivered'), 15000)), sinceStart());
  }
  const rp2 = await readyPage(three2);
  if (rp2) {
    await sleep(1500);
    const st = await three2.status();
    check('重启后页面是停着的', st.running === false, st);
    rp2.c.close();
  }
  // 轮转:控制记录上限 4096 字节
  for (let i = 0; i < 80; i++) await ctl(three2, 'start', { token: '0'.repeat(64), source: 'spam-' + i });
  await sleep(200);
  const cl = three2.info.controlLog;
  const sz = f => fs.statSync(f).size;
  check('轮转:control.log 和 control.log.1 都不超过上限', fs.existsSync(cl + '.1') && sz(cl) <= 4096 && sz(cl + '.1') <= 4096, { a: sz(cl), b: fs.existsSync(cl + '.1') && sz(cl + '.1') });
  check('轮转:两个文件权限都是 600,每行都是 JSON', mode(cl) === '600' && mode(cl + '.1') === '600' && [...readLines(cl), ...readLines(cl + '.1')].every(l => { try { JSON.parse(l); return true; } catch { return false; } }));
  check('轮转:最新的记录在 control.log 里', readLines(cl).some(l => l.includes('spam-79')));
  // 强杀 launcher:caffeinate 自己退
  const caf = caffeinateOf(three2.info.launcherPid);
  check('重启后的 launcher 也起了 caffeinate', !!caf, caf);
  process.kill(three2.info.launcherPid, 'SIGKILL');
  const gone = await waitFor(() => caf && !alive(caf.pid), 5000, 100);
  check('launcher 被强杀(SIGKILL)后,caffeinate 自己退出(-w)', !!gone, caf);
  const ex = await Promise.race([three2.exited, sleep(10000).then(() => ({ timeout: true }))]);
  check('包装发现 launcher 没了,也结束了自己起的 Chrome', !ex.timeout && !alive(three2.info.chromePid), ex);
});

// ═════════════ D4 + D6. 实例 four:没有页面时停止;页面卡住时停止 ═════════════
await run('four', async () => {
  const four = await launch('four');
  instances.push(four);
  const rp = await readyPage(four);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  // 离开 LIVE Manager(同一个来源的别的页面),存储里留着"在运行"
  let t = await navigate(c, sid, MOCK + '/other');
  await waitFor(async () => (await ev(c, sid, 'location.pathname')) === '/other', 5000);
  await setStoredRunning(c, sid);
  check('/status 变成 no_page', !!(await statusUntil(four, s => s.page === 'no_page')));
  const rs = await ctl(four, 'stop', { source: 'tlt' });
  check('没有 LIVE Manager 页面时停止:200 queued(以前是 409 no_page)', rs.status === 200 && rs.json.queued === true, rs.json);
  await sleep(2300);
  const rStart = await ctl(four, 'start', { source: 'tlt' });
  check('排着停止时开始:stop_pending(不是 no_page、busy)', rStart.json && rStart.json.error === 'stop_pending', rStart.json);
  t = await navigate(c, sid, LIVE);
  let p = await pageUp(c, sid, t);
  await sleep(1200);
  p = await ev(c, sid, PAGE);
  info('页面:', JSON.stringify({ running: p.running, pendingAtBoot: p.pendingAtBoot, bootStored: p.bootStored && p.bootStored.running, log: p.log }));
  check('回到 LIVE Manager:新页面一开始就看到 __FSA_PENDING_STOP__,存储已经是"停"', p.pendingAtBoot && p.pendingAtBoot.source === 'tlt' && /^[0-9a-f]{16}$/.test(p.pendingAtBoot.id) && p.bootStored && p.bootStored.running === false, p);
  check('页面起来是停着的,没有自动恢复', p.fsa && !p.running && p.startedAt === 0 && !p.log.some(m => RESUME_MSGS.test(m)), p);
  check('送到后有 delivered 记录(result not_running)', !!(await waitFor(() => controlEntries(four).find(e => e.kind === 'delivered' && e.result === 'not_running'), 5000)));
  // 之后照常能开始
  await sleep(2300);
  t = Date.now();
  const rGo = await ctl(four, 'start', { source: 'tlt' });
  p = await pageUp(c, sid, t);
  await sleep(1000);
  p = await ev(c, sid, PAGE);
  check('之后开始:照常运行(没有留下改成"停"的小脚本)', rGo.status === 200 && p.running === true, { r: rGo.json, running: p.running, pendingAtBoot: p.pendingAtBoot });

  // D6:页面卡住 4 秒(不是确认框),这时停止:2 秒内回 queued,页面一缓过来就停
  const freeze = ev(c, sid, `(() => { const t = Date.now(); while (Date.now() - t < 4000) {} return 1; })()`, 20000).catch(() => null);
  await sleep(300);
  const before = controlEntries(four).length;
  const rf = await ctl(four, 'stop', { header: 'qa-freeze' });
  info('卡住时 stop:', rf.status, JSON.stringify(rf.json), rf.ms + 'ms');
  check('页面卡住时停止:200 queued,2 秒内回话', rf.status === 200 && rf.json.queued === true && rf.ms < 2000, { r: rf.json, ms: rf.ms });
  await freeze;
  const stopped = await waitFor(async () => { const q = await ev(c, sid, PAGE, 3000); return !q.running ? q : null; }, 8000, 200);
  check('页面缓过来后停了', !!stopped, stopped);
  const del = await waitFor(() => controlEntries(four).slice(before).find(e => e.kind === 'delivered'), 8000);
  check('delivered 记录 result 是 accepted(真的停下了),source 是 qa-freeze', del && del.result === 'accepted' && del.sources.includes('qa-freeze'), del);
  check('页面日志里有「外部程序请求停止」', stopped && stopped.log.some(m => m.includes('外部程序请求停止')), stopped && stopped.log);
  c.close();
  await four.stop();
});

// ═════════════ D8. 实例 five:另一个标签页怎么也装不上脚本时,排着的停止 30 秒后算完,不会一直挡着开始 ═════════════
await run('five', async () => {
  const five = await launch('five');
  instances.push(five);
  const rp = await readyPage(five);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  const { targetId } = await rp.c.send('Target.createTarget', { url: LIVE + '?broken=1' });
  const { sessionId: bsid } = await c.send('Target.attachToTarget', { targetId, flatten: true });
  await sleep(1500);
  const b = await ev(c, bsid, `({ fsa: JSON.stringify(window.FSA), href: location.href })`);
  check('坏掉的标签页:LIVE Manager 地址,但页面脚本装不上', b.fsa === '{}', b);
  await sleep(2300);
  const t0 = Date.now();
  const rs = await ctl(five, 'stop', { source: 'tlt' });
  check('停止:一个页面送到了、一个装不上脚本 → 200 queued', rs.status === 200 && rs.json.queued === true, rs.json);
  await sleep(2300);
  const r1 = await ctl(five, 'start', { source: 'tlt' });
  check('30 秒内开始:stop_pending', r1.json && r1.json.error === 'stop_pending', r1.json);
  const del = await waitFor(() => controlEntries(five).find(e => e.kind === 'delivered'), 40000, 500);
  const took = Date.now() - t0;
  info(`delivered 用了 ${took} ms`);
  check('从第一次送到算起约 30 秒后算完(delivered, not_running)', del && del.result === 'not_running' && took >= 29000 && took < 40000, { del, took });
  await sleep(2300);
  const r2 = await ctl(five, 'start', { source: 'tlt' });
  check('之后开始照常(200)', r2.status === 200, r2.json);
  const p = await pageUp(c, sid, t0, 20000);
  check('好的那个标签页刷新后照常运行', p && (await waitFor(async () => (await ev(c, sid, PAGE)).running, 5000)), p);
  await ctl(five, 'stop', { source: 'tlt' });
  c.close();
  await five.stop();
});

// ═════════════ R1. 0.9.3 复查 BLOCKER 1:卡住的标签页里排着的旧停止,过后执行时不能停掉之后的开始 ═════════════
await run('stale', async () => {
  const inst = await launch('stale');
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  const { targetId } = await c.send('Target.createTarget', { url: LIVE + '?tab=B' });
  const { sessionId: bsid } = await c.send('Target.attachToTarget', { targetId, flatten: true });
  await c.send('Runtime.enable', {}, bsid);
  check('标签页 B 的页面脚本装好了', !!(await waitFor(async () => (await ev(c, bsid, PAGE, 3000)).fsa, 20000, 200)));
  await sleep(3500);
  const FREEZE = 55000;
  const freeze = ev(c, bsid, `(() => { const t = Date.now(); while (Date.now() - t < ${FREEZE}) {} return 1; })()`, FREEZE + 30000).catch(e => 'err:' + e.message);
  await sleep(500);
  const aOk = await ev(c, sid, '1+1', 2000).catch(() => null);
  check('B 卡住时 A 照常回话(不同的渲染进程)', aOk === 2, aOk);
  const before = controlEntries(inst).length;
  const rs = await ctl(inst, 'stop', { source: 'tlt' });
  check('停止:200 queued(B 没回应)', rs.status === 200 && rs.json.queued === true, rs.json);
  const del = await waitFor(() => controlEntries(inst).slice(before).find(e => e.kind === 'delivered'), 45000, 500);
  check('从第一次送到算起约 30 秒后算完(delivered not_running)', del && del.result === 'not_running', del);
  await sleep(2300);
  const t = Date.now();
  const rGo = await ctl(inst, 'start', { source: 'tlt' });
  check('之后开始:200', rGo.status === 200, rGo.json);
  await pageUp(c, sid, t, 20000);
  const run1 = await waitFor(async () => { const q = await ev(c, sid, PAGE, 3000); return q.running ? q : null; }, 10000, 200);
  check('A 刷新后在运行', !!run1);
  const fr = await freeze;
  info('B 缓过来了:', fr);
  await sleep(8000);
  const q = await ev(c, sid, PAGE, 3000);
  const stg = await ev(c, sid, `({ stopReq: JSON.parse(localStorage.getItem('fsa.stopReq') || 'null'), v3: JSON.parse(localStorage.getItem('fsa.v3') || '{}') })`);
  info('A:', JSON.stringify({ running: q.running, log: q.log.slice(-4), stopReq: stg.stopReq, startedAt: stg.v3.startedAt }));
  check('B 缓过来以后,它那里排着的旧停止没有把 A 停掉(以后来的开始为准)', q.running && stg.v3.running === true, { running: q.running, log: q.log.slice(-4) });
  check('B 那边没有写比这次开始晚的停止请求(fsa.stopReq)', !stg.stopReq || +stg.stopReq.at < +stg.v3.startedAt, stg);
  check('控制记录里还是只有一条 delivered', controlEntries(inst).slice(before).filter(e => e.kind === 'delivered').length === 1, controlEntries(inst).slice(before));
  await ctl(inst, 'stop', { source: 'tlt' });
  c.close();
  await inst.stop();
});

// ═════════════ R2. 0.9.3 复查 BLOCKER 1(b):停止排着时在面板上点开始,不能被装不上脚本的标签页改回"停" ═════════════
await run('stale2', async () => {
  const inst = await launch('stale2');
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  const tn = await navigate(c, sid, LIVE + '?slow=2500');
  check('A 在慢页面上装好了', !!(await pageUp(c, sid, tn, 20000)));
  const { targetId } = await c.send('Target.createTarget', { url: LIVE + '?broken=1' });
  await sleep(3800);
  const before = controlEntries(inst).length;
  const rs = await ctl(inst, 'stop', { source: 'tlt' });
  check('停止:200 queued(坏掉的标签页装不上脚本)', rs.status === 200 && rs.json.queued === true, rs.json);
  await sleep(2300);
  const rStart = await ctl(inst, 'start', { source: 'tlt' });
  check('排着停止时接口的开始:409 stop_pending', rStart.status === 409 && rStart.json && rStart.json.error === 'stop_pending', rStart.json);
  // 主播在 A 的面板上点开始(和面板按钮同一条路:FSA.control('start') → 先把"运行中"写进存储,再刷新)
  const t = Date.now();
  const r = await ev(c, sid, `FSA.control('start', 'panel-sim')`).catch(e => 'err:' + e.message);
  check('面板上的开始:accepted', r === 'accepted', r);
  await pageUp(c, sid, t, 20000);
  await sleep(1500);
  const q = await ev(c, sid, PAGE);
  info('A:', JSON.stringify({ running: q.running, stored: q.stored && { running: q.stored.running, startedAt: q.stored.startedAt }, log: q.log.slice(-3) }));
  check('A 刷新后照常运行(没被排着的停止借坏掉的标签页改回"停")', q.running && q.stored && q.stored.running === true, q.log);
  const del = await waitFor(() => controlEntries(inst).slice(before).find(e => e.kind === 'delivered'), 10000, 300);
  check('这次停止作废:delivered result superseded,不用等 30 秒', del && del.result === 'superseded' && Date.parse(del.at) - t < 15000, del);
  const st = await statusUntil(inst, s => s.alerts.some(a => a.text.includes('以开始为准')), 5000);
  check('/status alerts 里有「收下的停止没有执行…以开始为准」', !!st, st && st.alerts.map(a => a.text));
  const rEnd = await ctl(inst, 'stop', { source: 'tlt' });
  check('之后的停止照常', rEnd.status === 200, rEnd.json);
  try { await c.send('Target.closeTarget', { targetId }); } catch {}
  c.close();
  await inst.stop();
});

// ═════════════ R3. 登记的小脚本也认"以后来的开始";排着时又收到停止,重新登记、带上新时间;别的网页上的弹框不挡停止 ═════════════
await run('mark', async () => {
  const inst = await launch('mark');
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  let t = await navigate(c, sid, MOCK + '/other');
  await waitFor(async () => (await ev(c, sid, 'location.pathname')) === '/other', 5000);
  await statusUntil(inst, s => s.page === 'no_page');
  // 另一个不是 LIVE Manager 的标签页弹着原生弹框(闪购助手还记得上一个 LIVE Manager 标签页;它不知道的情况见 dialog 组)
  const { targetId: oid } = await c.send('Target.createTarget', { url: MOCK + '/other?dialog=1' });
  const { sessionId: osid } = await c.send('Target.attachToTarget', { targetId: oid, flatten: true });
  await c.send('Page.enable', {}, osid);
  await sleep(1500);
  await ev(c, osid, `setTimeout(() => alert('别的网页的弹框'), 0), 1`);
  await sleep(1500);
  const before = controlEntries(inst).length;
  const rs = await ctl(inst, 'stop', { source: 'tlt' });
  check('别的网页弹着框、没有 LIVE Manager 页面:停止照样收下(200 queued,不是 awaiting_approval)', rs.status === 200 && rs.json.queued === true, rs.json);
  try { await c.send('Page.handleJavaScriptDialog', { accept: true }, osid); } catch {}
  try { await c.send('Target.closeTarget', { targetId: oid }); } catch {}
  // 收下以后又"点了开始"(面板上的开始会先把 running / startedAt 写进存储):登记的小脚本不能再把它改成"停"
  await sleep(300);
  await setStoredRunning(c, sid);
  t = await navigate(c, sid, LIVE);
  let p = await pageUp(c, sid, t);
  await sleep(1500);
  p = await ev(c, sid, PAGE);
  info('页面:', JSON.stringify({ running: p.running, pendingAtBoot: p.pendingAtBoot, bootStored: p.bootStored && p.bootStored.running, log: p.log.slice(-3) }));
  check('收下停止以后又开始:新页面没有 __FSA_PENDING_STOP__,存储没被改成"停",接着运行', !p.pendingAtBoot && p.bootStored && p.bootStored.running === true && p.running, p);
  const del = await waitFor(() => controlEntries(inst).slice(before).find(e => e.kind === 'delivered'), 8000);
  check('delivered result superseded', del && del.result === 'superseded', del);
  // 排着时又收到一次停止:登记换成新的时间,收下之后、第二次停止之前的开始也要停
  await ctl(inst, 'stop', { source: 'tlt' });
  await waitFor(async () => !(await ev(c, sid, PAGE)).running, 5000);
  await sleep(2300);
  t = await navigate(c, sid, MOCK + '/other');
  await waitFor(async () => (await ev(c, sid, 'location.pathname')) === '/other', 5000);
  await setStoredRunning(c, sid);   // 第一次开始(T0)
  await statusUntil(inst, s => s.page === 'no_page');
  const b2 = controlEntries(inst).length;
  const s1 = await ctl(inst, 'stop', { source: 'tlt' });   // 第一次停止(T1 > T0)
  await sleep(1000);
  await setStoredRunning(c, sid);   // 又开始(T2 > T1)
  await sleep(1000);
  const s2 = await ctl(inst, 'stop', { source: 'qa-second' });   // 第二次停止(T3 > T2):要停
  check('两次停止都收下(queued)', s1.json && s1.json.queued && s2.json && s2.json.queued, [s1.json, s2.json]);
  const pf = JSON.parse(fs.readFileSync(path.join(inst.dir, 'pending-stop.json'), 'utf8'));
  await sleep(1000);
  t = await navigate(c, sid, LIVE);
  p = await pageUp(c, sid, t);
  await sleep(1500);
  p = await ev(c, sid, PAGE);
  info('页面:', JSON.stringify({ running: p.running, pendingAtBoot: p.pendingAtBoot, bootStored: p.bootStored && p.bootStored.running }));
  check('第二次停止晚于第二次开始:页面起来是停着的,__FSA_PENDING_STOP__.at 是第二次停止的时间', p.pendingAtBoot && Date.parse(p.pendingAtBoot.at) === pf.lastAt && p.bootStored && p.bootStored.running === false && !p.running, { p, pf });
  const del2 = await waitFor(() => controlEntries(inst).slice(b2).find(e => e.kind === 'delivered'), 8000);
  check('delivered:not_running,两个来源都在', del2 && del2.result === 'not_running' && del2.sources.includes('tlt') && del2.sources.includes('qa-second'), del2);
  c.close();
  await inst.stop();
});

// ═════════════ R3b. 复查 NIT:别的网页(不是 LIVE Manager)弹着原生弹框,不挡停止 ═════════════
// 要让闪购助手不知道"要停的是哪个标签页"(LIVE Manager 页面在,但页面脚本装不上:/status 报 loading,没有可以取状态的标签页),
// 以前这时任何标签页上的弹框都会让停止回 awaiting_approval
await run('dialog', async () => {
  const inst = await launch('dialog');
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  await navigate(c, sid, LIVE + '?broken=1');
  check('LIVE Manager 页面在,但脚本装不上(/status loading)', !!(await statusUntil(inst, s => s.page === 'loading', 10000)));
  const { targetId: oid } = await c.send('Target.createTarget', { url: MOCK + '/other?dialog=1' });
  const { sessionId: osid } = await c.send('Target.attachToTarget', { targetId: oid, flatten: true });
  await c.send('Page.enable', {}, osid);
  await sleep(1500);
  await ev(c, osid, `setTimeout(() => alert('别的网页的弹框'), 0), 1`);
  await sleep(1500);
  const rs = await ctl(inst, 'stop', { source: 'tlt' });
  info('stop:', rs.status, JSON.stringify(rs.json));
  check('别的网页弹着框:停止照样收下(200 queued,不是 awaiting_approval)', rs.status === 200 && rs.json.queued === true, rs.json);
  try { await c.send('Page.handleJavaScriptDialog', { accept: true }, osid); } catch {}
  try { await c.send('Target.closeTarget', { targetId: oid }); } catch {}
  const t = await navigate(c, sid, LIVE);
  let p = await pageUp(c, sid, t);
  await sleep(1200);
  p = await ev(c, sid, PAGE);
  const del = await waitFor(() => controlEntries(inst).find(e => e.kind === 'delivered'), 8000);
  check('回到正常的 LIVE Manager:收下的停止送到了(页面起来就是停着的,delivered)', p && !p.running && p.pendingAtBoot && !!del, { running: p && p.running, pendingAtBoot: p && p.pendingAtBoot, del });
  c.close();
  await inst.stop();
});

// ═════════════ R4. 0.9.3 复查 BLOCKER 2:接管途中标签页被关掉,launcher 不能退出 ═════════════
await run('crash', async () => {
  const inst = await launch('crash');
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  const { c } = rp;
  for (const hang of [12000, 4000]) {
    const { targetId } = await c.send('Target.createTarget', { url: LIVE + '?hang=' + hang });
    await sleep(2500);
    await c.send('Target.closeTarget', { targetId });
  }
  const res = await Promise.race([inst.exited.then(x => ({ exited: x })), sleep(25000).then(() => null)]);
  const st = res ? null : await inst.status();
  check('接管途中关掉标签页:launcher 没有退出,接口照常', !res && st && ['ok', 'no_list'].includes(st.page), { res, page: st && st.page });
  const out = fs.readFileSync(inst.info.launcherOut, 'utf8');
  check('launcher 输出里没有崩溃(TypeError / 内部出错)', !/TypeError|内部出错|Node\.js v\d/.test(out), out.split('\n').slice(-8).join(' / '));
  const r = await ctl(inst, 'stop', { source: 'tlt' });
  check('之后控制照常(not_running)', r.status === 409 && r.json.error === 'not_running', r.json);
  c.close();
  await inst.stop();
});

// ═════════════ R5. 0.9.3 复查 SHOULD-FIX(b):排着的停止存盘,launcher 热更新(Chrome 不关)后接着送;超过 3 小时的不送 ═════════════
await run('persist', async () => {
  const inst = await launch('persist');
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  let t = Date.now();
  const r0 = await ctl(inst, 'start', { source: 'tlt' });
  await pageUp(c, sid, t);
  const run0 = await waitFor(async () => { const q = await ev(c, sid, PAGE, 3000); return q.running ? q : null; }, 10000, 200);
  check('开始:页面在运行', r0.status === 200 && !!run0, r0.json);
  await sleep(2300);
  // 页面卡住 20 秒:停止当场送不到,排着;这期间换 launcher(Chrome 不关,页面一直开着)
  const FREEZE = 20000;
  const freeze = ev(c, sid, `(() => { const t = Date.now(); while (Date.now() - t < ${FREEZE}) {} return 1; })()`, FREEZE + 30000).catch(e => 'err:' + e.message);
  await sleep(300);
  const pf = path.join(inst.dir, 'pending-stop.json');
  const rs = await ctl(inst, 'stop', { source: 'tlt' });
  check('页面卡住时停止:200 queued', rs.status === 200 && rs.json.queued === true, rs.json);
  let j = null;
  try { j = JSON.parse(fs.readFileSync(pf, 'utf8')); } catch {}
  check('排着的停止存进 pending-stop.json:权限 600,{id, at, lastAt, sources}', j && /^[0-9a-f]{16}$/.test(j.id) && Number.isFinite(Date.parse(j.at)) && Number.isFinite(j.lastAt) && j.sources[0] === 'tlt' && mode(pf) === '600', j);
  check('目录里没有留下临时文件', !fs.readdirSync(inst.dir).some(f => f.endsWith('.tmp')), fs.readdirSync(inst.dir));
  // 热更新:包装收到 SIGUSR2 → 只结束 launcher、等它退干净,再起一个新的;Chrome 不动
  const oldPid = inst.info.launcherPid;
  process.kill(inst.child.pid, 'SIGUSR2');
  const ri = await waitFor(() => { const x = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')); return x.launcherPid !== oldPid && x.launcherSwaps === 1 ? x : null; }, 15000, 100);
  check('热更新:旧 launcher 退了,新的起来了,Chrome 还是原来那个', ri && !alive(oldPid) && alive(ri.launcherPid) && alive(inst.info.chromePid), ri);
  const up = await waitFor(async () => (await inst.status()) || null, 15000, 200);
  check('新 launcher 的接口起来了', !!up);
  check('新 launcher 接着送上次没送到的停止(运行日志)', /接着送上次没送到的停止/.test(fs.readFileSync(inst.info.log, 'utf8')));
  const rStart = await ctl(inst, 'start', { source: 'tlt' });
  check('还没送到:开始回 409 stop_pending', rStart.status === 409 && rStart.json && rStart.json.error === 'stop_pending', rStart.json);
  info('页面缓过来:', await freeze);
  const stopped = await waitFor(async () => { const q = await ev(c, sid, PAGE, 3000); return !q.running ? q : null; }, 30000, 300);
  check('页面缓过来以后,新 launcher 把它停了', !!stopped && stopped.log.some(m => m.includes('中控请求停止')), stopped ? stopped.log.slice(-4) : 'still running');
  const del = await waitFor(() => controlEntries(inst).find(e => e.kind === 'delivered'), 30000, 300);
  check('delivered 记录:restored true,result accepted,queued_at 是文件里的 at', del && del.restored === true && del.result === 'accepted' && del.queued_at === j.at, del);
  check('送到后 pending-stop.json 删掉了', !fs.existsSync(pf));
  await sleep(2300);
  t = Date.now();
  const rGo = await ctl(inst, 'start', { source: 'tlt' });
  let p = await pageUp(c, sid, t);
  await sleep(1000);
  p = await ev(c, sid, PAGE);
  check('之后开始照常运行', rGo.status === 200 && p.running === true, { r: rGo.json, running: p.running });
  await ctl(inst, 'stop', { source: 'tlt' });
  await waitFor(async () => !(await ev(c, sid, PAGE)).running, 5000);
  c.close();
  await inst.stop();
  // 超过 3 小时的:不送,删掉
  // 0.11.8 起:第二、第三个实例各用一个新目录(persist-old、persist-fut),不再和第一个共用 persist 的登录文件夹。
  // 原来三个实例共用一个目录:前一个是 SIGTERM 收的,Chrome 没来得及把"停止"落盘,后一个的新页面读到旧存档里的"在运行"自己接着跑了,
  // 下面「开始」回 409 而不是 200(11-24 的诊断:五次里两过三红)。这两条要验的只是"过期 / 时间在将来的排着的停止不送、之后开始照常",
  // 和页面存档无关,所以放到没有旧存档的新目录里:预先放的 pending-stop.json 也改放到新目录(先建目录再写,后台程序是启动时读一次)。不加任何等待
  const oldDir = path.join(WORK, 'persist-old');
  fs.rmSync(oldDir, { recursive: true, force: true });
  fs.mkdirSync(oldDir, { recursive: true });
  const pfOld = path.join(oldDir, 'pending-stop.json');
  const old = Date.now() - 4 * 3600e3;
  fs.writeFileSync(pfOld, JSON.stringify({ id: 'ab'.repeat(8), at: new Date(old).toISOString(), lastAt: old, sources: ['tlt'] }) + '\n', { mode: 0o600 });
  const inst2 = await launch('persist-old');
  instances.push(inst2);
  const rp2 = await readyPage(inst2);
  check('(过期文件)起来了', !!rp2);
  check('超过 3 小时的停止不再送,文件删掉了', !fs.existsSync(pfOld) && /已超过 3 小时/.test(fs.readFileSync(inst2.info.log, 'utf8')));
  const r3 = await ctl(inst2, 'start', { source: 'tlt' });
  check('没有排着的停止:开始照常(200)', r3.status === 200, r3.json);
  await sleep(500);
  await ctl(inst2, 'stop', { source: 'tlt' });
  if (rp2) rp2.c.close();
  await inst2.stop();
  // 复查 2 第 3 条:时间在将来(超过 1 分钟)的文件当作不对:不送,删掉
  const futDir = path.join(WORK, 'persist-fut');   // 同上:新目录,没有旧存档
  fs.rmSync(futDir, { recursive: true, force: true });
  fs.mkdirSync(futDir, { recursive: true });
  const pfFut = path.join(futDir, 'pending-stop.json');
  const fut = Date.now() + 10 * 60e3;
  fs.writeFileSync(pfFut, JSON.stringify({ id: 'cd'.repeat(8), at: new Date().toISOString(), lastAt: fut, sources: ['tlt'] }) + '\n', { mode: 0o600 });
  const inst3 = await launch('persist-fut');
  instances.push(inst3);
  const rp3 = await readyPage(inst3);
  check('(时间在将来的文件)起来了', !!rp3);
  check('时间在将来的停止不送,文件删掉了', !fs.existsSync(pfFut) && /时间在将来/.test(fs.readFileSync(inst3.info.log, 'utf8')));
  await sleep(2300);
  const r4 = await ctl(inst3, 'start', { source: 'tlt' });
  check('没有排着的停止:开始照常(200,不是 stop_pending)', r4.status === 200, r4.json);
  await sleep(500);
  await ctl(inst3, 'stop', { source: 'tlt' });
  if (rp3) rp3.c.close();
  await inst3.stop();
});

// ═════════════ R6. 密钥文件写不进去:Chrome、装脚本、/status 照常,只有控制回 503 token_unavailable,之后重试写好 ═════════════
await run('token', async () => {
  const dir = path.join(WORK, 'token');
  fs.mkdirSync(path.join(dir, 'control-token'), { recursive: true });   // 密钥文件的位置被一个目录占着:写不进去
  const inst = await launch('token');
  instances.push(inst);
  const st = await waitFor(async () => { const s = await inst.status(); return s && ['ok', 'no_list'].includes(s.page) && s.page_version ? s : null; }, 30000, 250);
  check('密钥写不进去:launcher 照常起来,/status 照常,页面脚本装上了', !!st, st);
  const r = await ctl(inst, 'stop', { token: 'a'.repeat(64), source: 'tlt' });
  check('控制请求:503 token_unavailable', r.status === 503 && r.json && r.json.error === 'token_unavailable', { status: r.status, body: r.body });
  await sleep(200);
  const e = controlEntries(inst).slice(-1)[0];
  check('控制记录:http 503,result / reason token_unavailable', e && e.http === 503 && e.result === 'token_unavailable' && e.reason === 'token_unavailable', e);
  fs.rmdirSync(path.join(dir, 'control-token'));
  const tok = await waitFor(() => { try { const s = fs.readFileSync(inst.info.token, 'utf8'); return /^[0-9a-f]{64}\n$/.test(s) ? s.trim() : null; } catch { return null; } }, 8000, 200);
  check('5 秒左右重试,写好了密钥(64 位十六进制,600)', !!tok && mode(inst.info.token) === '600', tok);
  const r2 = await ctl(inst, 'stop', { source: 'tlt' });
  check('之后控制照常(not_running)', r2.status === 409 && r2.json && r2.json.error === 'not_running', r2.json);
  await inst.stop();
});

// ═════════════ R7. 复查 2 第 1 条:接口的开始还在忙着的页面里执行时收到停止,停止要赢(不能回 superseded) ═════════════
await run('race', async () => {
  const inst = await launch('race');
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  await sleep(2500);
  // 页面每 1.02 秒有一段 1 秒的长任务:接口的开始要在页面里排一会儿才执行
  await ev(c, sid, `(() => { window.__busy = setInterval(() => { const t = Date.now(); while (Date.now() - t < 1000) {} }, 1020); return 1; })()`);
  await sleep(1300);
  const before = controlEntries(inst).length;
  const t = Date.now();
  const pStart = ctl(inst, 'start', { source: 'tlt' });
  await sleep(30);
  const pStop = ctl(inst, 'stop', { source: 'tlt' });
  const [rs, rt] = await Promise.all([pStart, pStop]);
  info('start ->', rs.status, JSON.stringify(rs.json), `${rs.ms}ms`, '| stop (+30ms) ->', rt.status, JSON.stringify(rt.json), `${rt.ms}ms`);
  check('开始:200', rs.status === 200 && rs.json.accepted === 'start', rs.json);
  check('开始之后 30 毫秒发的停止:200(不是 409 superseded)', rt.status === 200 && rt.json.accepted === 'stop', rt.json);
  await pageUp(c, sid, t, 20000);
  await sleep(3000);
  const q = await ev(c, sid, PAGE, 10000);
  info('页面:', JSON.stringify({ running: q.running, stored: q.stored && q.stored.running, log: q.log.slice(-3) }));
  check('页面刷新后是停着的(没有接着运行,也没有先跑再停)', !q.running && q.stored && q.stored.running === false && !q.log.some(m => RESUME_MSGS.test(m)), q);
  const es = controlEntries(inst).slice(before);
  check('控制记录里没有 superseded', !es.some(e => e.result === 'superseded'), es);
  c.close();
  await inst.stop();
});

// ═════════════ R8. 复查 2 第 2 条:接管一个很忙的页面(脚本还没装)时,装脚本之前那一下停止有 10 秒,脚本起来就是停着的 ═════════════
// 换 launcher 的空档里页面回到 LIVE Manager(没人装脚本,存储里还是"在运行"),页面一直在跑 3 秒一段、中间不留空的长任务:
// 发进页面的每一下都要等 ~3 秒。以前这一下 1.5 秒就作废,脚本会先按"在运行"起来
await run('takebusy', async () => {
  const inst = await launch('takebusy', ['--swap-gap', '5000']);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  await navigate(c, sid, MOCK + '/other');
  await waitFor(async () => (await ev(c, sid, 'location.pathname')) === '/other', 5000);
  await setStoredRunning(c, sid);
  await statusUntil(inst, s => s.page === 'no_page');
  const rs = await ctl(inst, 'stop', { source: 'tlt' });
  check('没有 LIVE Manager 页面时停止:200 queued', rs.status === 200 && rs.json.queued === true, rs.json);
  const oldPid = inst.info.launcherPid;
  process.kill(inst.child.pid, 'SIGUSR2');
  check('旧 launcher 退了(空档开始)', !!(await waitFor(() => !alive(oldPid), 10000, 50)));
  await navigate(c, sid, LIVE + '?busy=3000');   // 存储里还是停止之前的那次"在运行"(不能再写 startedAt:那等于停止之后又开始了)
  const bootQ = await waitFor(async () => { const q = await ev(c, sid, `({ search: location.search, fsa: !!window.FSA, bootStored: JSON.parse(window.__bootStored || 'null'), pendingAtBoot: window.__pendingAtBoot || null })`, 10000); return q.search === '?busy=3000' ? q : null; }, 10000, 200);
  info('空档里打开的页面:', JSON.stringify(bootQ && { fsa: bootQ.fsa, bootStoredRunning: bootQ.bootStored && bootQ.bootStored.running, pendingAtBoot: bootQ.pendingAtBoot }));
  const ri = await waitFor(() => { const x = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')); return x.launcherPid !== oldPid && x.launcherSwaps === 1 ? x : null; }, 20000, 100);
  check('空档里页面回到了 LIVE Manager:没有页面脚本、没有停止标记,存储里还是"在运行";之后新 launcher 起来了', bootQ && !bootQ.fsa && !bootQ.pendingAtBoot && bootQ.bootStored && bootQ.bootStored.running === true && !!ri, { bootQ, ri: !!ri });
  const p = await waitFor(async () => { const q = await ev(c, sid, PAGE, 15000); return q.fsa && !q.resumePending && q.log.length ? q : null; }, 60000, 500);
  info('页面:', JSON.stringify(p && { running: p.running, stored: p.stored && p.stored.running, log: p.log.slice(-3) }));
  check('页面脚本起来时就是停着的(没有先按"在运行"起来)', p && !p.running && !p.log.some(m => RESUME_MSGS.test(m)), p && p.log);
  const del = await waitFor(() => controlEntries(inst).find(e => e.kind === 'delivered'), 40000, 500);
  check('delivered:restored true', del && del.restored === true, del);
  await ev(c, sid, 'window.__noBusy = true, 1', 15000).catch(() => null);
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-1b. /status 的 products[].checked(模拟页面脚本):有才有,没有就不出现;enabled 不变 ═════════════
await run('checked', async () => {
  const inst = await launch('checked', ['--script', MOCK_SCRIPT]);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了(模拟页面脚本)', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  const P = (key, o) => ({ key, title: 'p' + key, shop: 'shop', state: 'none', restarts: 0, ...o });
  const list = [
    P('1', { enabled: false, userSet: false, checked: true }),    // 没动过、还没闪购
    P('2', { enabled: false, userSet: true, checked: false }),    // 主播取消勾选
    P('3', { enabled: true, userSet: false, checked: true, state: 'active', expEnd: Date.now() + 60000 }),
    P('4', { enabled: true, userSet: false }),                    // 旧页面脚本:没有这个字段
    P('5', { enabled: false, userSet: false }),                   // 旧页面脚本,enabled false:也不能补默认值
    P('6', { enabled: true, checked: 'yes' }),
    P('7', { enabled: true, checked: 1 }),
    P('8', { enabled: true, checked: null }),
  ];
  await ev(c, sid, `__mockProducts(${JSON.stringify(list)})`);
  const st = await statusUntil(inst, s => s.products.length === list.length, 8000);
  check('8 个商品都在 /status 里', !!st, st && st.products.length);
  if (!st) return;
  const by = id => st.products.find(p => p.product_id === id);
  check('没动过、还没闪购:checked true,enabled 还是 false', by('1').checked === true && by('1').enabled === false, by('1'));
  check('主播取消勾选:checked false,enabled false', by('2').checked === false && by('2').enabled === false, by('2'));
  check('在名单里:checked true,enabled true', by('3').checked === true && by('3').enabled === true, by('3'));
  check('页面没有这个字段(0.9.x):键不出现,enabled 不变(true)', !('checked' in by('4')) && by('4').enabled === true, by('4'));
  check('页面没有这个字段,enabled false:同样不出现(没有拿 enabled 补)', !('checked' in by('5')) && by('5').enabled === false, by('5'));
  check('不是布尔的(字符串、数字、null):当作没有,键不出现', ['6', '7', '8'].every(i => !('checked' in by(i)) && by(i).enabled === true), [by('6'), by('7'), by('8')]);
  const OLD = ['product_id', 'title', 'shop', 'state', 'round', 'round_ends_at', 'next_round_at', 'stock_left', 'stock_total', 'renewals', 'enabled', 'position', 'skip'];
  const keysOk = p => { const want = 'checked' in p ? [...OLD, 'checked'] : OLD; return Object.keys(p).sort().join() === [...want].sort().join(); };
  check('商品的老字段一个不少,除了 checked 没有多别的(userSet 不对外)', st.products.every(keysOk), st.products.map(p => Object.keys(p).length));
  const raw = (await req(inst.info.apiPort, 'GET', '/status')).body;
  check('原始 JSON 里只有 3 个 checked(没有 "checked":null 这种)', (raw.match(/"checked":/g) || []).length === 3 && !/"checked":null/.test(raw), (raw.match(/"checked":[^,}]*/g) || []));
  // 页面读不了的时候(确认框开着):和别的商品字段一样保留上一次的
  await ev(c, sid, `setTimeout(() => confirm('测试用确认框'), 0), 1`);
  const stD = await statusUntil(inst, s => s.paused_reason === 'awaiting_approval', 6000);
  const d = id => stD && stD.products.find(p => p.product_id === id);
  check('确认框开着:checked 保留,没有的还是没有', d('1') && d('1').checked === true && d('2').checked === false && !('checked' in d('4')), stD && [d('1'), d('4')]);
  await c.send('Page.handleJavaScriptDialog', { accept: false }, sid);
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-3. request_id(真的页面脚本)═════════════
await run('rid', async () => {
  const inst = await launch('rid');
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  const B = o => JSON.stringify(o);
  const before = controlEntries(inst).length;
  const okRes = [
    ['体里的', await ctl(inst, 'stop', { body: B({ source: 'tlt', request_id: 'r-body.1:x_y' }) }), 'r-body.1:x_y'],
    ['X-FSA-Request-Id 头里的', await ctl(inst, 'stop', { source: 'tlt', headers: { 'X-FSA-Request-Id': 'r-hdr-2' } }), 'r-hdr-2'],
    ['体里和头里都有:以体里为准', await ctl(inst, 'stop', { body: B({ source: 'tlt', request_id: 'r-body-3' }), headers: { 'X-FSA-Request-Id': 'r-hdr-3' } }), 'r-body-3'],
    ['不带:照旧(记录里没有 request_id)', await ctl(inst, 'stop', { source: 'tlt' }), undefined],
    ['64 个字符', await ctl(inst, 'stop', { body: B({ source: 'tlt', request_id: 'A'.repeat(64) }) }), 'A'.repeat(64)],
    ['还带了别的键(不管)', await ctl(inst, 'stop', { body: B({ source: 'tlt', request_id: 'r-unk', foo: { bar: 1 }, x: [1] }) }), 'r-unk'],
  ];
  const bad = [
    ['体里有怪字符', { body: B({ source: 'tlt', request_id: 'bad id!' }) }],
    ['体里是数字', { body: B({ source: 'tlt', request_id: 42 }) }],
    ['体里是 null', { body: B({ source: 'tlt', request_id: null }) }],
    ['体里是空字符串', { body: B({ source: 'tlt', request_id: '' }) }],
    ['体里 65 个字符', { body: B({ source: 'tlt', request_id: 'x'.repeat(65) }) }],
    ['头里有怪字符', { source: 'tlt', headers: { 'X-FSA-Request-Id': 'bad id!' } }],
    ['体里不合规、头里合规', { body: B({ source: 'tlt', request_id: 'bad/id' }), headers: { 'X-FSA-Request-Id': 'ok-1' } }],
  ];
  const badRes = [];
  for (const [n, o] of bad) badRes.push([n, await ctl(inst, 'stop', o)]);
  const rTokBad = await ctl(inst, 'stop', { token: 'f'.repeat(64), body: B({ source: 'tlt', request_id: 'bad id!' }) });
  const rTokOk = await ctl(inst, 'stop', { token: 'f'.repeat(64), body: B({ source: 'tlt', request_id: 'r-tok' }) });
  const rCt = await ctl(inst, 'stop', { ct: 'text/plain', body: B({ source: 'tlt', request_id: 'bad id!' }) });
  const rSrc = await ctl(inst, 'stop', { body: B({ source: 'bad src!', request_id: 'bad id!' }) });
  const r405 = await req(inst.info.apiPort, 'GET', '/stop', { headers: { Authorization: 'Bearer ' + inst.token(), 'X-FSA-Request-Id': 'r-get' } });
  await sleep(300);
  const es = controlEntries(inst).slice(before);
  for (const [i, [n, r, rid]] of okRes.entries()) {
    const e = es[i];
    check(`合规(${n}):照常处理(409 not_running),控制记录 request_id ${rid === undefined ? '没有' : '= ' + rid.slice(0, 20)}`, r.status === 409 && r.json && r.json.error === 'not_running' && e && e.result === 'not_running'
      && (rid === undefined ? !('request_id' in e) : e.request_id === rid), { r: r.json, e });
  }
  for (const [i, [n, r]] of badRes.entries()) {
    const e = es[okRes.length + i];
    check(`不合规(${n}):400 bad_request_id,记录 result bad_request / reason bad_request_id,不写原文`, r.status === 400 && r.json && r.json.ok === false && r.json.error === 'bad_request_id'
      && e && e.http === 400 && e.result === 'bad_request' && e.reason === 'bad_request_id' && !('request_id' in e), { status: r.status, body: r.body, e });
  }
  const k = okRes.length + badRes.length;
  check('密钥不对 + request_id 不合规:先查密钥(403 bad_token,不是 400)', rTokBad.status === 403 && es[k] && es[k].reason === 'bad_token' && !('request_id' in es[k]), { s: rTokBad.status, e: es[k] });
  check('密钥不对 + request_id 合规:403,记录里带它自称的 request_id', rTokOk.status === 403 && es[k + 1] && es[k + 1].reason === 'bad_token' && es[k + 1].request_id === 'r-tok', es[k + 1]);
  check('Content-Type 不对 + request_id 不合规:403 content_type', rCt.status === 403 && es[k + 2] && es[k + 2].reason === 'content_type', es[k + 2]);
  check('source 和 request_id 都不合规:先报 bad_source', rSrc.status === 400 && rSrc.json && rSrc.json.error === 'bad_source', rSrc.json);
  check('GET /stop 带 X-FSA-Request-Id:405,记录里带 request_id', r405.status === 405 && es[k + 4] && es[k + 4].http === 405 && es[k + 4].request_id === 'r-get', es[k + 4]);
  const d1 = await ctlR(inst, 'resume', 'tlt', 'dup-1'), d2 = await ctlR(inst, 'resume', 'tlt', 'dup-1');
  const st = await inst.status();
  check('同一个 request_id 连着两次没执行:合成一条,「(×2)」在前、「(request_id=dup-1)」在最后', d1.status === 409 && d2.status === 409 && st.alerts.some(a => a.text === '🖥 中控请求继续,没有执行:not_running(×2)(request_id=dup-1)'), st.alerts.map(a => a.text));
  check('没执行的提示末尾带「(request_id=…)」(alerts 里最近的 r-unk;运行日志里第一条 r-body.1:x_y)', st.alerts.some(a => a.text === '🖥 中控请求停止,没有执行:not_running(request_id=r-unk)')
    && fs.readFileSync(inst.info.log, 'utf8').includes('没有执行:not_running(request_id=r-body.1:x_y)'), st.alerts.map(a => a.text));
  // 页面收到了 request_id:FSA.control(action, source, { at, request_id })
  const pageCmds = async () => ev(c, sid, `FSA.clickLog(0).filter(e => /^cmd:/.test(e.action)).map(e => ({ action: e.action, result: e.result, by: e.by, rid: e.request_id || e.req || null }))`);
  let pc = await pageCmds();
  check('页面的点击记录里 cmd:stop 带着 request_id(体里的、头里的)', pc.some(e => e.action === 'cmd:stop' && e.rid === 'r-body.1:x_y') && pc.some(e => e.action === 'cmd:stop' && e.rid === 'r-hdr-2'), pc.slice(-8));
  // 开始、停止(当场送到)
  await sleep(2300);
  let t = Date.now();
  const rS = await ctlR(inst, 'start', 'tlt', 'r-start');
  await pageUp(c, sid, t);
  await waitFor(async () => (await ev(c, sid, PAGE, 3000)).running || null, 10000, 200);
  const rT = await ctlR(inst, 'stop', 'tlt', 'r-stop');
  check('开始(带 request_id):200;停止(带 request_id):200 accepted', rS.status === 200 && rT.status === 200 && rT.json.accepted === 'stop' && !rT.json.queued, [rS.json, rT.json]);
  pc = await pageCmds();
  check('页面的点击记录:cmd:start、cmd:stop 带 request_id(accepted)', pc.some(e => e.action === 'cmd:start' && e.rid === 'r-start' && e.result === 'accepted') && pc.some(e => e.action === 'cmd:stop' && e.rid === 'r-stop' && e.result === 'accepted'), pc.slice(-6));
  const st2 = await statusUntil(inst, s => s.alerts.some(a => a.text.includes('request_id=r-stop')), 6000);
  const nStop = st2 ? st2.alerts.filter(a => a.text.includes('request_id=r-stop')).length : 0, nStart = st2 ? st2.alerts.filter(a => a.text.includes('request_id=r-start')).length : 0;
  check('alerts 里开始、停止各有一条带 request_id 的(页面自己记的带了就不重复记)', nStop === 1 && nStart === 1, st2 && st2.alerts.map(a => a.text));
  await sleep(300);
  const es2 = controlEntries(inst);
  check('控制记录:开始、停止那两行带 request_id', es2.some(e => e.action === 'start' && e.request_id === 'r-start' && e.result === 'accepted') && es2.some(e => e.action === 'stop' && e.request_id === 'r-stop' && e.result === 'accepted'), es2.slice(-3));
  // 排队的停止:没有 LIVE Manager 页面时收下两次,pending-stop.json、页面一起来时的标记、delivered 里都有
  await navigate(c, sid, MOCK + '/other');
  await statusUntil(inst, s => s.page === 'no_page');
  const q1 = await ctlR(inst, 'stop', 'tlt', 'q-1');
  const q2 = await ctl(inst, 'stop', { source: 'qa', headers: { 'X-FSA-Request-Id': 'q-2' } });
  const pf = path.join(inst.dir, 'pending-stop.json');
  let pj = null; try { pj = JSON.parse(fs.readFileSync(pf, 'utf8')); } catch {}
  check('没有页面时两次停止:都是 200 queued;pending-stop.json 里 request_ids = [q-1, q-2],权限 600', q1.json && q1.json.queued && q2.json && q2.json.queued && pj && JSON.stringify(pj.request_ids) === '["q-1","q-2"]' && mode(pf) === '600', { q1: q1.json, q2: q2.json, pj });
  t = await navigate(c, sid, LIVE);
  const pb = await pageUp(c, sid, t);
  check('页面一起来时的标记(__FSA_PENDING_STOP__)带最后一次的 request_id q-2', pb && pb.pendingAtBoot && pb.pendingAtBoot.request_id === 'q-2', pb && pb.pendingAtBoot);
  const del = await waitFor(() => controlEntries(inst).find(e => e.kind === 'delivered'), 10000);
  check('delivered 行:request_ids [q-1, q-2]', del && JSON.stringify(del.request_ids) === '["q-1","q-2"]', del);
  const st3 = await statusUntil(inst, s => s.alerts.some(a => /收下的停止已送到页面/.test(a.text)), 6000);
  check('「收下的停止已送到页面」提示末尾带 (request_id=q-1,q-2)', st3 && st3.alerts.some(a => /收下的停止已送到页面.*\(request_id=q-1,q-2\)$/.test(a.text)), st3 && st3.alerts.map(a => a.text));
  pc = await pageCmds();
  check('页面收到的停止带 request_id q-2', pc.some(e => e.action === 'cmd:stop' && e.rid === 'q-2'), pc.slice(-4));
  c.close();
  await inst.stop();
  // 上一个 launcher 存下的停止(带 request_ids)→ 新的接着送,delivered 带 request_ids 和 restored
  const seed = (extra) => { const now = Date.now() - 1000; fs.writeFileSync(pf, JSON.stringify({ id: 'ef'.repeat(8), at: new Date(now).toISOString(), lastAt: now, sources: ['tlt'], ...extra }) + '\n', { mode: 0o600 }); };
  for (const [name, extra, want, logRe] of [
    ['带 request_ids', { request_ids: ['p-1', 'p-2'] }, '["p-1","p-2"]', /接着送上次没送到的停止.*\(request_id=p-1,p-2\)/],
    ['request_ids 不对(不是数组)', { request_ids: 'p-1' }, undefined, /request_ids 不对/],
    ['0.9.3 写的(没有 request_ids)', {}, undefined, /接着送上次没送到的停止/],
  ]) {
    seed(extra);
    for (const f of ['control.log', 'launcher.log']) { try { fs.writeFileSync(path.join(inst.dir, f), ''); } catch {} }   // 只看这一次的
    const i2 = await launch('rid');
    instances.push(i2);
    const d2 = await waitFor(() => controlEntries(i2).filter(e => e.kind === 'delivered').find(e => e.restored), 20000);
    check(`接着送上次的停止(${name}):delivered restored,request_ids ${want || '没有'}`, d2 && d2.restored === true && (want ? JSON.stringify(d2.request_ids) === want : !('request_ids' in d2)) && logRe.test(fs.readFileSync(i2.info.log, 'utf8')) && !fs.existsSync(pf), d2);
    await i2.stop();
  }
});

// ═════════════ 0.10-1. /status 的 approvals_pending、cutoff_at(模拟页面脚本)═════════════
await run('status10', async () => {
  const inst = await launch('status10', ['--script', MOCK_SCRIPT]);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了(模拟页面脚本)', !!rp, rp && rp.st);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  let st = await inst.status();
  const OLD = { schema: 'number', app_version: 'string', page_version: 'string', updated_at: 'string', page: 'string', running: 'boolean', products: 'object', alerts: 'object' };
  check('老字段都还在、类型没变(paused_reason 可为 null)', Object.entries(OLD).every(([k, t]) => typeof st[k] === t) && 'paused_reason' in st && Array.isArray(st.products) && Array.isArray(st.alerts) && st.schema === 1 && st.app_version === '0.10.0-mock', st);
  check('新字段:页面没有要批准的、没设截止时间 → approvals_pending 0,cutoff_at null;没有排着的停止 → stop_pending false', st.approvals_pending === 0 && st.cutoff_at === null && st.stop_pending === false, { a: st.approvals_pending, c: st.cutoff_at, s: st.stop_pending });
  check('后台小改合集:模拟页面脚本没有 FSA.stopRequest → /status 有 last_stop 这个键、值是 null', 'last_stop' in st && st.last_stop === null, st.last_stop);
  const setExtra = async x => { await ev(c, sid, `localStorage.setItem('mock.extra', ${JSON.stringify(JSON.stringify(x))}), 1`); const t = Date.now(); return statusUntil(inst, s => Date.parse(s.updated_at) > t + 50, 8000); };
  st = await setExtra({ approvals_pending: 2, cutoff_at: '2026-10-29T23:30:00+08:00' });
  check('页面给 2 和带偏移的 ISO:原样', st && st.approvals_pending === 2 && st.cutoff_at === '2026-10-29T23:30:00+08:00', st && [st.approvals_pending, st.cutoff_at]);
  const ms = Math.floor((Date.now() + 3 * 3600e3) / 1000) * 1000;
  st = await setExtra({ approvals_pending: 1, cutoff_at: ms });
  check('页面给毫秒:换成本机时区、带偏移的 ISO 8601,同一时刻', st && st.approvals_pending === 1 && ISO_OFF.test(st.cutoff_at) && Date.parse(st.cutoff_at) === ms && st.cutoff_at.endsWith(localOffset(ms)), st && st.cutoff_at);
  st = await setExtra({ approvals_pending: 3, cutoff_at: new Date(ms).toISOString() });
  check('页面给 UTC(Z)的:换成带偏移的,同一时刻', st && st.approvals_pending === 3 && ISO_OFF.test(st.cutoff_at) && !st.cutoff_at.endsWith('Z') && Date.parse(st.cutoff_at) === ms, st && st.cutoff_at);
  for (const [name, x] of [
    ['负数 / 看不懂的时间', { approvals_pending: -1, cutoff_at: 'tomorrow' }],
    ['小数 / 太小的数字', { approvals_pending: 1.5, cutoff_at: 12 }],
    ['字符串数字 / 空字符串', { approvals_pending: '3', cutoff_at: '' }],
    ['statusFields 抛错', { throw: true }],
    ['没有这两个键', {}],
  ]) {
    st = await setExtra(x);
    check(`页面给的不对(${name}):0 和 null,别的照常`, st && st.approvals_pending === 0 && st.cutoff_at === null && st.page === 'ok' && st.page_version === '0.10.0-mock', st && { a: st.approvals_pending, c: st.cutoff_at, page: st.page });
  }
  // 确认框开着(页面 JS 停着、读不了):保留上一次读到的
  st = await setExtra({ approvals_pending: 2, cutoff_at: '2026-10-29T23:30:00+08:00' });
  await ev(c, sid, `setTimeout(() => confirm('测试用确认框'), 0), 1`);
  st = await statusUntil(inst, s => s.paused_reason === 'awaiting_approval', 6000);
  check('确认框开着时:保留上一次读到的 2 和截止时间', st && st.approvals_pending === 2 && st.cutoff_at === '2026-10-29T23:30:00+08:00', st && [st.paused_reason, st.approvals_pending, st.cutoff_at]);
  await c.send('Page.handleJavaScriptDialog', { accept: false }, sid);
  // 旧的页面脚本(没有 statusFields)
  await ev(c, sid, `localStorage.setItem('mock.noStatusFields', '1'), 1`);
  let t = await navigate(c, sid, LIVE);
  await fsaUp(c, sid);
  st = await statusUntil(inst, s => Date.parse(s.updated_at) > t + 1500 && s.page === 'ok', 10000);
  check('页面脚本没有 statusFields(旧版本):0 和 null', st && st.approvals_pending === 0 && st.cutoff_at === null, st && [st.approvals_pending, st.cutoff_at]);
  await ev(c, sid, `localStorage.removeItem('mock.noStatusFields'), 1`);
  t = await navigate(c, sid, LIVE);
  await fsaUp(c, sid);
  st = await statusUntil(inst, s => s.approvals_pending === 2, 10000);
  check('换回有 statusFields 的:又是 2', !!st);
  // 没有 LIVE Manager 页面
  await navigate(c, sid, MOCK + '/other');
  st = await statusUntil(inst, s => s.page === 'no_page', 10000);
  check('没有 LIVE Manager 页面:0 和 null', st && st.approvals_pending === 0 && st.cutoff_at === null, st);
  const h = await req(inst.info.apiPort, 'HEAD', '/status');
  check('HEAD /status 照常 200', h.status === 200);
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-2. click.log(模拟页面脚本):写进去、去重(刷新、两个标签页、换 launcher)、做完了才写、request_id、不拖慢控制 ═════════════
await run('click', async () => {
  const inst = await launch('click', ['--script', MOCK_SCRIPT, '--swap-gap', '3000']);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了(模拟页面脚本)', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  const cl = inst.info.clickLog, sf = path.join(inst.dir, 'click-log-state.json');
  check('run.json 里有 clickLog,在测试目录里', cl && cl.startsWith(inst.dir + path.sep), cl);
  const add = (n, extra, s = sid) => ev(c, s, `__mockClick(${n}, ${JSON.stringify(extra || {})})`);
  const upTo = (n, ms = 12000) => waitFor(() => { const q = clickSeqs(inst); return q.length >= n ? q : null; }, ms, 200);
  await add(5);
  let q = await upTo(5);
  const lines = clickAll(inst);
  // 状态文件在写完 click.log 之后才存(先写记录,崩在中间也不丢):等它跟上,不要抢在中间读
  const st0 = await waitFor(() => { const j = JSON.parse(fs.readFileSync(sf, 'utf8')); return j.seq === 5 ? j : null; }, 5000, 100);
  check('5 条做完了的点击记录写进 click.log:seq 1..5,一行一个 JSON,带 epoch 和 logged_at', q && JSON.stringify(q) === '[1,2,3,4,5]' && lines.every(l => !l.unparsable && typeof l.epoch === 'string' && l.epoch && ISO_OFF.test(l.logged_at.replace('Z', '+00:00')) && l.action === 'start'), lines.slice(0, 2));
  check('click.log 权限 600;click-log-state.json 权限 600,{seq: 5, epoch}', mode(cl) === '600' && mode(sf) === '600' && st0 && st0.seq === 5 && st0.epoch === lines[0].epoch, st0);
  check('目录里没有留下临时文件', !fs.readdirSync(inst.dir).some(f => f.endsWith('.tmp')));
  // 刷新页面:同一份存储,不重复
  let t = await navigate(c, sid, LIVE);
  await fsaUp(c, sid);
  await add(2);
  q = await upTo(7);
  check('刷新页面后再记 2 条:一共 7 条,没有重复', q && JSON.stringify(q) === '[1,2,3,4,5,6,7]', q);
  // 第二个标签页(同一份存储)
  const { targetId: tid2 } = await c.send('Target.createTarget', { url: LIVE });
  const sid2 = await attachTab(c, tid2);
  await fsaUp(c, sid2);
  await add(3, {}, sid2);
  await sleep(1000);
  await add(1);
  q = await upTo(11);
  await sleep(4000);   // 再多等一轮,看会不会从另一个标签页又写一遍
  q = clickSeqs(inst);
  check('两个 LIVE Manager 标签页:每条只写一次(11 条)', JSON.stringify(q) === JSON.stringify([...Array(11)].map((_, i) => i + 1)), q);
  await c.send('Target.closeTarget', { targetId: tid2 });
  // 还在做的先不写,编号停在它前面;做完了再按顺序写
  const pseq = await ev(c, sid, '__mockPending()');
  await add(2);
  await sleep(7000);
  q = clickSeqs(inst);
  check('还在做的那条(pending)和它后面的先不写', !q.some(s => s >= pseq), { pseq, q: q.slice(-3) });
  await ev(c, sid, `__mockFinish(${pseq})`);
  q = await upTo(14);
  const lp = clickAll(inst).find(e => e.seq === pseq);
  check('做完以后按顺序写进去(结果是做完的,不是 pending)', q && JSON.stringify(q.slice(-3)) === JSON.stringify([pseq, pseq + 1, pseq + 2]) && lp && lp.result === 'ok', { q: q && q.slice(-4), lp });
  // request_id:控制请求 → 页面的 cmd 记录带 request_id → click.log 里也有
  const r1 = await ctlR(inst, 'stop', 'tlt', 'c-1');
  const r2 = await ctl(inst, 'start', { source: 'tlt', headers: { 'X-FSA-Request-Id': 'c-2' } });
  const cmd = await waitFor(() => { const a = clickAll(inst); const x = a.find(e => e.action === 'cmd:stop' && e.request_id === 'c-1'), y = a.find(e => e.action === 'cmd:start' && e.request_id === 'c-2'); return x && y ? [x, y] : null; }, 12000, 300);
  check('控制请求的 request_id 进了页面的点击记录,也就进了 click.log', r1.status === 409 && r2.status === 200 && cmd && cmd[0].result === 'not_running' && cmd[0].by === 'tlt' && cmd[1].result === 'accepted', { r1: r1.json, r2: r2.json, cmd });
  const meta = await ev(c, sid, `(window.__mockMeta || []).slice(-2)`);
  check('页面收到的第三个参数:{ at: 毫秒, request_id }', meta.length === 2 && meta[0].action === 'stop' && meta[0].meta.request_id === 'c-1' && Number.isFinite(meta[0].meta.at) && meta[1].action === 'start' && meta[1].meta.request_id === 'c-2' && Math.abs(meta[1].meta.at - Date.now()) < 60000, meta);
  const st1 = await statusUntil(inst, s => s.alerts.some(a => a.text.includes('request_id=c-2')), 5000);
  check('页面日志带 request_id 时,launcher 不另记(c-2 只有一条)', st1 && st1.alerts.filter(a => a.text.includes('request_id=c-2')).length === 1, st1 && st1.alerts.map(a => a.text));
  await ev(c, sid, `localStorage.setItem('mock.ridInLog', '0'), 1`);
  await sleep(2300);
  const r3 = await ctlR(inst, 'stop', 'tlt', 'c-3');
  const st2 = await statusUntil(inst, s => s.alerts.some(a => a.text.includes('request_id=c-3')), 5000);
  check('页面日志不带 request_id 时(旧页面脚本),launcher 另记一条「🖥 中控请求停止(request_id=c-3)」', r3.status === 200 && st2 && st2.alerts.filter(a => a.text.includes('request_id=c-3')).length === 1 && st2.alerts.some(a => a.text === '🖥 中控请求停止(request_id=c-3)'), st2 && st2.alerts.map(a => a.text));
  await ev(c, sid, `localStorage.removeItem('mock.ridInLog'), 1`);
  // 一下子 500 条(第一次装 0.10 时页面里攒着的;页面最多留 600 条):分几批写完;这期间控制请求照样快
  const storeTop = () => ev(c, sid, `JSON.parse(localStorage.getItem('fsa.clicks')).seq`);
  const caughtUp = async (ms = 30000) => { const t = await storeTop(); return waitFor(() => { const s = clickSeqs(inst); return s.length && s[s.length - 1] === t ? s : null; }, ms, 300); };
  await caughtUp();
  const n0 = clickSeqs(inst).length;
  const top = await add(500);
  const lat = [];
  for (let i = 0; i < 8; i++) { const r = await ctlR(inst, 'stop', 'tlt', 'lat-' + i); lat.push([r.status, r.ms]); await sleep(150); }
  q = await caughtUp();
  check('500 条攒着的:都写进去了,没有重复', q && uniq(q) && q.length === n0 + 500 + 8, { len: q && q.length, want: n0 + 508, top });
  check('写这些的时候控制请求照样快(每个 < 1 秒)', lat.every(([s, ms]) => s === 409 && ms < 1000), lat);
  // 换 launcher(热更新):进度文件在空档里被删了,也不重复(按 click.log 最后一行接着)
  const oldPid = inst.info.launcherPid;
  await caughtUp();
  const before = clickSeqs(inst);
  process.kill(inst.child.pid, 'SIGUSR2');
  await waitFor(() => !alive(oldPid), 10000, 50);
  try { fs.unlinkSync(sf); } catch {}
  await add(3);
  const ri = await waitFor(() => { const x = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')); return x.launcherPid !== oldPid && x.launcherSwaps === 1 ? x : null; }, 20000, 100);
  q = await waitFor(() => { const s = clickSeqs(inst); return s.length >= before.length + 3 ? s : null; }, 15000, 300);
  await sleep(3500);
  q = clickSeqs(inst);
  const extra = q.filter(s => !before.includes(s));
  check('换 launcher(进度文件也没了):接着写新的 3 条,没有重复', !!ri && q.length === before.length + 3 && uniq(q) && /点击记录:已经存到第 \d+ 条/.test(fs.readFileSync(inst.info.log, 'utf8')),
    { len: q.length, want: before.length + 3, uniq: uniq(q), extra, extraLines: clickAll(inst).filter(e => extra.includes(e.seq)).map(e => [e.seq, e.action, e.result, e.request_id]) });
  const leaks = [cl, sf].filter(f => fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes(inst.token()));
  check('click.log、进度文件里没有密钥', leaks.length === 0, leaks);
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-2b. click.log:存储被清掉、换了一份记录、中间丢了一段、涂掉密钥、旧页面脚本 ═════════════
await run('click2', async () => {
  const inst = await launch('click2', ['--script', MOCK_SCRIPT]);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了(模拟页面脚本)', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  const cl = inst.info.clickLog, sf = path.join(inst.dir, 'click-log-state.json');
  const add = (n, extra) => ev(c, sid, `__mockClick(${n}, ${JSON.stringify(extra || {})})`);
  const state = () => { try { return JSON.parse(fs.readFileSync(sf, 'utf8')); } catch { return null; } };
  await add(5);
  await waitFor(() => (state() || {}).seq === 5, 12000, 200);
  const ep1 = state() && state().epoch;
  // 存储被清掉:seq 从 1 重新数(比已经存到的小)
  await ev(c, sid, `localStorage.removeItem('fsa.clicks'), 1`);
  await add(3);
  let s2 = await waitFor(() => { const s = state(); return s && s.epoch !== ep1 && s.seq === 3 ? s : null; }, 12000, 200);
  let all = clickAll(inst);
  check('存储被清掉(seq 从 1 重新数):新的 3 条照样写进去(新的 epoch)', !!s2 && all.filter(e => e.epoch === s2.epoch).map(e => e.seq).join() === '1,2,3', { s2, tail: all.slice(-3).map(e => [e.seq, e.epoch]) });
  // 换了一份记录,而且编号比已经存到的大:从头写这一份
  await ev(c, sid, `(() => { const items = []; for (let i = 1; i <= 50; i++) items.push({ seq: i, at: Date.now(), ts: new Date().toISOString(), source: 'auto', action: 'refresh', product_id: null, title: null, result: 'ok', clicks: [] }); localStorage.setItem('fsa.clicks', JSON.stringify({ v: 1, seq: 50, ep: 'epX', items })); return 1; })()`);
  s2 = await waitFor(() => { const s = state(); return s && s.epoch === 'epX' && s.seq === 50 ? s : null; }, 15000, 200);
  all = clickAll(inst);
  const x = all.filter(e => e.epoch === 'epX' && Number.isInteger(e.seq)).map(e => e.seq);
  check('换了一份记录(epoch 变了,编号更大):这一份从 1 写到 50,不漏', !!s2 && x.length === 50 && x[0] === 1 && x[49] === 50 && uniq(x) && /换了一份记录/.test(fs.readFileSync(inst.info.log, 'utf8')), { s2, n: x.length });
  // 中间丢了一段(页面里旧的被挤掉了):记一行 gap
  await ev(c, sid, `(() => { const items = []; for (let i = 60; i <= 70; i++) items.push({ seq: i, at: Date.now(), ts: new Date().toISOString(), source: 'auto', action: 'start', product_id: '7', title: null, result: 'ok', clicks: [] }); localStorage.setItem('fsa.clicks', JSON.stringify({ v: 1, seq: 70, ep: 'epX', items })); return 1; })()`);
  await waitFor(() => (state() || {}).seq === 70, 12000, 200);
  all = clickAll(inst);
  const gap = all.find(e => e.kind === 'gap');
  check('中间丢了 51–59:写一行 {kind:"gap", after_seq: 50, lost: 9},接着写 60–70', gap && gap.after_seq === 50 && gap.lost === 9 && gap.epoch === 'epX' && all.filter(e => e.epoch === 'epX' && e.seq >= 60).length === 11, gap);
  // 密钥:万一页面的某一条里有现在的密钥,换成 [redacted]
  const tok = inst.token();
  await add(1, { title: 'x' + tok + 'y' });
  await waitFor(() => (state() || {}).seq === 71, 12000, 200);
  const red = clickAll(inst).find(e => e.seq === 71 && e.epoch === 'epX');
  check('有一条里出现了密钥:写成 [redacted]', red && red.title === 'x[redacted]y' && !fs.readFileSync(cl, 'utf8').includes(tok), red);
  const all2 = clickAll(inst).filter(e => e.epoch === 'epX' && Number.isInteger(e.seq)).map(e => e.seq);
  check('这一份(epX)一共写了 1–50、60–71,没有重复', all2.length === 62 && uniq(all2), all2.length);
  await add(40);
  await waitFor(() => (state() || {}).seq === 111, 15000, 200);
  // 旧的页面脚本(没有 clickLogSince):不取、不报错;换回新的以后把这期间的接着写上
  await ev(c, sid, `localStorage.setItem('mock.noSince', '1'), 1`);
  await navigate(c, sid, LIVE);
  await fsaUp(c, sid);
  await add(2);
  await sleep(5000);
  check('页面脚本没有 clickLogSince:不写(进度停在 111)', (state() || {}).seq === 111, state());
  await ev(c, sid, `localStorage.removeItem('mock.noSince'), 1`);
  await navigate(c, sid, LIVE);
  await fsaUp(c, sid);
  const s3 = await waitFor(() => { const s = state(); return s && s.seq === 113 ? s : null; }, 12000, 200);
  check('换回有 clickLogSince 的:这期间的 2 条接着写上', !!s3, state());
  // 丢了一段、而且后面第一条还在做(扣着):先不记 gap(不会每一轮记一行),做完了记一行 gap,再写后面的
  await ev(c, sid, `(() => { const items = [{ seq: 120, at: Date.now(), ts: new Date().toISOString(), source: 'auto', action: 'setup', product_id: '9', title: null, result: 'pending', clicks: [] }]; for (let i = 121; i <= 130; i++) items.push({ seq: i, at: Date.now(), ts: new Date().toISOString(), source: 'auto', action: 'start', product_id: '9', title: null, result: 'ok', clicks: [] }); localStorage.setItem('fsa.clicks', JSON.stringify({ v: 1, seq: 130, ep: 'epX', items })); return 1; })()`);
  await sleep(7000);
  const gaps0 = clickAll(inst).filter(e => e.kind === 'gap' && e.after_seq === 113).length;
  await ev(c, sid, `__mockFinish(120)`);
  await waitFor(() => (state() || {}).seq === 130, 12000, 200);
  await sleep(3500);
  const gaps1 = clickAll(inst).filter(e => e.kind === 'gap' && e.after_seq === 113);
  check('丢了 114–119 而 120 还在做:扣着的时候不记 gap;120 做完后正好一行 gap(lost 6),120–130 都写了', gaps0 === 0 && gaps1.length === 1 && gaps1[0].lost === 6 && clickAll(inst).filter(e => e.epoch === 'epX' && e.seq >= 120).length === 11, { gaps0, gaps1 });
  check('运行日志里没有「点击记录:写不进去」', !/点击记录:写不进去/.test(fs.readFileSync(inst.info.log, 'utf8')));
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-2e. click.log:launcher 和 Chrome 一起重开(同一个目录),页面存储还在:不重复,接着写 ═════════════
await run('clickrestart', async () => {
  const inst = await launch('clickrestart', ['--script', MOCK_SCRIPT]);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了(模拟页面脚本)', !!rp);
  if (!rp) return;
  const sf = path.join(inst.dir, 'click-log-state.json');
  const state = () => { try { return JSON.parse(fs.readFileSync(sf, 'utf8')); } catch { return null; } };
  await ev(rp.c, rp.sid, `__mockClick(5)`);
  await waitFor(() => (state() || {}).seq === 5, 12000, 200);
  const ep1 = state() && state().epoch;
  const raw1 = await ev(rp.c, rp.sid, `localStorage.getItem('fsa.clicks')`);
  await sleep(12000);   // 给 Chrome 时间把 localStorage 写到磁盘
  rp.c.close();
  await inst.stop();
  const i2 = await launch('clickrestart', ['--script', MOCK_SCRIPT]);
  instances.push(i2);
  const rp2 = await readyPage(i2);
  check('重开以后起来了', !!rp2);
  if (!rp2) return;
  const raw2 = await ev(rp2.c, rp2.sid, `localStorage.getItem('fsa.clicks')`);
  const j2 = raw2 ? JSON.parse(raw2) : null;
  info('重开前的存储 ep/seq:', JSON.stringify(raw1 && { ep: JSON.parse(raw1).ep, seq: JSON.parse(raw1).seq }), ' 重开后:', JSON.stringify(j2 && { ep: j2.ep, seq: j2.seq, n: j2.items.length }));
  check('页面存储在 Chrome 重开以后还在(同一个 epoch、seq 5):这一组测的才是"存储还在时不重复"', j2 && j2.ep === ep1 && j2.seq === 5, { ep1, j2: j2 && { ep: j2.ep, seq: j2.seq } });
  await ev(rp2.c, rp2.sid, `__mockClick(2)`);
  await waitFor(() => (state() || {}).seq === 7, 12000, 200);
  await sleep(3500);   // 再多等一轮,看会不会又写一遍
  const all = clickAll(i2).filter(e => Number.isInteger(e.seq));
  check('launcher 和 Chrome 一起重开:只接着写新的 2 条,一共 7 条(同一个 epoch,seq 1..7,不重复)', all.map(e => e.seq).join() === '1,2,3,4,5,6,7' && all.every(e => e.epoch === ep1), all.map(e => [e.seq, e.epoch]));
  rp2.c.close();
  await i2.stop();
});

// ═════════════ 0.10-2d. click.log 轮转:满了改名成 click.log.1(上限测试用 4096 字节)═════════════
await run('clickrot', async () => {
  const inst = await launch('clickrot', ['--script', MOCK_SCRIPT, '--click-log-max', '4096']);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了(模拟页面脚本)', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  const cl = inst.info.clickLog;
  for (let i = 0; i < 6; i++) { await ev(c, sid, `__mockClick(${20 + i})`); await sleep(400); }
  const want = 20 * 6 + 15;
  const ok = await waitFor(() => { const s = clickSeqs(inst); return s.length && s[s.length - 1] === want ? s : null; }, 20000, 300);
  const sz = f => fs.statSync(f).size;
  const both = [...readLines(cl + '.1'), ...readLines(cl)];
  const seqs = both.map(l => JSON.parse(l).seq);
  check('轮转:click.log 和 click.log.1 都不超过上限,都是 600', !!ok && fs.existsSync(cl + '.1') && sz(cl) <= 4096 && sz(cl + '.1') <= 4096 && mode(cl) === '600' && mode(cl + '.1') === '600', { a: sz(cl), b: fs.existsSync(cl + '.1') && sz(cl + '.1') });
  check('轮转:每行都是 JSON;两个文件接起来编号连续、不重复,最新的在 click.log 里', both.every(l => { try { JSON.parse(l); return true; } catch { return false; } }) && seqs.every((s, i) => i === 0 || s === seqs[i - 1] + 1) && seqs[seqs.length - 1] === want && JSON.parse(readLines(cl).slice(-1)[0]).seq === want, seqs.slice(0, 3).concat(seqs.slice(-3)));
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-2c. click.log 写不进去:只记日志,控制、状态照常;能写了以后接着写 ═════════════
await run('clickfail', async () => {
  const dir = path.join(WORK, 'clickfail');
  fs.mkdirSync(path.join(dir, 'click.log'), { recursive: true });   // click.log 的位置被一个目录占着:写不进去
  const inst = await launch('clickfail', ['--script', MOCK_SCRIPT]);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('click.log 写不进去:照常起来', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await ev(c, sid, `__mockClick(4)`);
  const logged = await waitFor(() => /点击记录:写不进去/.test(fs.readFileSync(inst.info.log, 'utf8')), 12000, 300);
  check('运行日志里记了「点击记录:写不进去」', !!logged);
  const lat = [];
  for (let i = 0; i < 5; i++) { const r = await ctlR(inst, 'stop', 'tlt', 'f-' + i); lat.push([r.status, r.json && r.json.error, r.ms]); }
  check('控制照常、照样快(409 not_running,每个 < 1 秒)', lat.every(([s, e, ms]) => s === 409 && e === 'not_running' && ms < 1000), lat);
  const st = await inst.status();
  check('/status 照常', st && st.page === 'ok' && st.approvals_pending === 0, st && st.page);
  check('launcher 还活着', alive(inst.info.launcherPid));
  const nWarn = (fs.readFileSync(inst.info.log, 'utf8').match(/点击记录:/g) || []).length;
  await sleep(7000);
  const nWarn2 = (fs.readFileSync(inst.info.log, 'utf8').match(/点击记录:/g) || []).length;
  check('同样的错不一直刷屏(最多记 5 次)', nWarn2 <= 5, { nWarn, nWarn2 });
  fs.rmdirSync(path.join(dir, 'click.log'));
  const q = await waitFor(() => { const s = clickSeqs(inst); return s.length >= 9 ? s : null; }, 12000, 300);
  check('能写了以后:之前的都补上(4 条点击 + 5 条 cmd:stop),不重复', q && q.length === 9 && uniq(q) && JSON.stringify(q) === '[1,2,3,4,5,6,7,8,9]', q);
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-5. 和专用 Chrome 的连接断了(Chrome 还在):不退出,重连,不刷新页面 ═════════════
const LOST = '和专用 Chrome 的连接断了,正在重连', BACK = '已重新连上', GONE = '专用 Chrome 已关闭,闪购助手退出';
const nOf = (s, x) => s.split(x).length - 1;
const logOf = inst => { try { return fs.readFileSync(inst.info.log, 'utf8'); } catch { return ''; } };
// 0.11:测试模式下系统通知不弹,记在 notify.log(FSA_NOTIFY_FILE,一行一个 JSON {at, lang, title, text})
const notesOf = inst => jsonLines(inst.info.notify || path.join(inst.dir, 'notify.log'));
const pxy = async (inst, cmd) => (await req(guardPort(inst.info.proxyCtlPort), 'GET', '/' + cmd)).json;
const backCount = (inst, n, ms = 15000) => waitFor(() => nOf(logOf(inst), BACK) >= n, ms, 100);
await run('relink', async () => {
  const inst = await launch('relink', ['--script', MOCK_SCRIPT, '--cdp-proxy']);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了(launcher 经转发口连 Chrome)', !!rp && inst.info.launcherCdpPort !== inst.info.cdpPort && (await pxy(inst, 'stats')).accepted > 0);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  const { launcherPid } = inst.info;
  const tok0 = inst.token();
  const page = () => ev(c, sid, `({ bootAt: window.__bootAt, probe: window.__probe || 0, sameFsa: window.FSA && window.FSA === window.__fsa0, fsa: !!window.FSA, running: !!(window.FSA && FSA.state.running), runs: window.__mockRuns || 0, stored: JSON.parse(localStorage.getItem('fsa.v3') || 'null') })`);
  await ev(c, sid, `__mockProducts([{ key: '1', title: 'p1', state: 'active', enabled: true, restarts: 0, expEnd: Date.now() + 3600e3 }]), FSA.control('start', 'test'), window.__probe = 1, window.__fsa0 = FSA, 1`);
  await statusUntil(inst, s => s.running === true && s.products.length === 1);
  const p0 = await page();
  const pagesNow = async () => (await c.send('Target.getTargets')).targetInfos.filter(x => x.type === 'page').length;
  const tabs0 = await pagesNow();
  // ── 只断连接 ──
  const tDrop = Date.now();
  await pxy(inst, 'drop');
  check('断开:记「和专用 Chrome 的连接断了,正在重连」,没有记「已关闭」,launcher 还在', !!(await waitFor(() => logOf(inst).includes(LOST), 5000, 50)) && !logOf(inst).includes(GONE) && alive(launcherPid));
  check('重连上了:记「已重新连上」', !!(await backCount(inst, 1)), logOf(inst).slice(-300));
  const stB = await statusUntil(inst, s => s.page === 'ok' && s.running === true && Date.parse(s.updated_at) > tDrop && s.products.length === 1, 10000);
  check('/status 恢复:ok、还在运行、商品还在、updated_at 更新了', !!stB, stB && { page: stB.page, running: stB.running });
  const p1 = await page();
  check('页面没有刷新(启动时间、记号都没变),页面脚本还是原来那个,照常在运行', p1.bootAt === p0.bootAt && p1.probe === 1 && p1.sameFsa === true && p1.running === true, p1);
  check('没有多开标签页,Chrome 还是原来那个', (await pagesNow()) === tabs0 && alive(inst.info.chromePid), { tabs0, now: await pagesNow() });
  check('进程号、密钥都没变,没有第二条 launcher_start', alive(launcherPid) && inst.token() === tok0 && controlEntries(inst).filter(e => e.kind === 'launcher_start').length === 1);
  check('/status 的 alerts 里有这两条', stB && stB.alerts.some(a => a.text === LOST && a.level === 'warn') && stB.alerts.some(a => a.text === BACK), stB && stB.alerts.map(a => a.text));
  const rS = await ctlR(inst, 'stop', 'tlt', 'after-drop');
  check('重连后停止当场送到:200 accepted(不排队),用原来的密钥,页面停了', rS.status === 200 && rS.json.accepted === 'stop' && !rS.json.queued && !(await page()).running, rS.json);
  // 脚本要重新登记(旧的跟着旧连接没了):刷新一下,脚本照样自动装上,而且只执行一次
  let t = await navigate(c, sid, LIVE);
  await fsaUp(c, sid);
  const p2 = await page();
  check('重连后刷新页面:脚本照样装上,只执行一次', p2.fsa && p2.bootAt > p1.bootAt && p2.runs === 1, p2);
  // 登记的小脚本跟着旧连接没了,要重新登记:页面一打开就要有脚本,不能靠 3 秒一次的补装(补装会盖住这个问题,要看时间)
  const lags = [];
  for (let i = 0; i < 3; i++) { await navigate(c, sid, LIVE); await fsaUp(c, sid); lags.push(await ev(c, sid, 'window.__mockInstalledAt - window.__bootAt')); await sleep(400); }
  check('重连后是重新登记了脚本:连着 3 次刷新,页面一打开就有脚本', lags.every(x => x < 800), lags);
  // ── 端口连不上(Chrome 还在):比退出的时限还久,不退出。这期间接口照常 ──
  await ev(c, sid, `__mockProducts([{ key: '1', title: 'p1', state: 'active', enabled: true, restarts: 0, expEnd: Date.now() + 3600e3 }]), FSA.control('start', 'test'), 1`);
  await statusUntil(inst, s => s.running === true && s.products.length === 1);
  await sleep(2300);
  const before = await inst.status();
  await pxy(inst, 'refuse');
  const stL = await statusUntil(inst, s => s.page === 'loading', 5000);
  check('断开期间 /status:loading,running、商品保留上次的,updated_at 不动', stL && stL.running === true && stL.products.length === 1 && stL.page_version === null && stL.paused_reason === null, stL && { page: stL.page, running: stL.running, n: stL.products.length });
  const u0 = stL && stL.updated_at;
  await sleep(3000);
  const stL2 = await inst.status();
  check('updated_at 真的不动(页面读不了,不装作读到了)', stL2.updated_at === u0, [u0, stL2.updated_at]);
  const rStart = await ctlR(inst, 'start', 'tlt', 'out-s');
  check('断开期间开始:409 loading,回得快', rStart.status === 409 && rStart.json.error === 'loading' && rStart.ms < 1000, { r: rStart.json, ms: rStart.ms });
  const rStop = await ctlR(inst, 'stop', 'tlt', 'out-1');
  const pf = path.join(inst.dir, 'pending-stop.json');
  check('断开期间停止:200 queued,回得快,存了盘', rStop.status === 200 && rStop.json.queued === true && rStop.ms < 2000 && fs.existsSync(pf), { r: rStop.json, ms: rStop.ms });
  await sleep(6000);   // 复查发现的:以前这时已经说 running:false,页面其实还在跑
  const stQ = await inst.status();
  check('收下停止以后、还没送到:running 还是 true(页面真的还在跑),stop_pending true', stQ.running === true && stQ.stop_pending === true && (await page()).running === true, { running: stQ.running, stop_pending: stQ.stop_pending });
  const bad = await ctl(inst, 'stop', { token: 'f'.repeat(64) });
  check('断开期间密钥照样查:错的 403', bad.status === 403);
  // 断开期间页面自己刷新了:没有人装脚本
  t = await navigate(c, sid, LIVE);
  await waitFor(async () => (await ev(c, sid, 'window.__bootAt || 0', 3000)) > t, 8000, 100);
  const pOut = await page();
  check('断开期间页面刷新:这时页面里没有脚本(存储里还是"在运行")', !pOut.fsa && pOut.stored && pOut.stored.running === true, pOut);
  await sleep(14000);
  check('端口连不上已经超过退出时限(Chrome 进程还在):没有退出', alive(launcherPid) && !logOf(inst).includes(GONE) && (await inst.status()).page === 'loading');
  const nBack = nOf(logOf(inst), BACK);
  await pxy(inst, 'accept');
  check('端口又能连了:重连上', !!(await backCount(inst, nBack + 1)));
  const del = await waitFor(() => controlEntries(inst).find(e => e.kind === 'delivered' && e.request_ids && e.request_ids.includes('out-1')), 15000, 200);
  const pB = await waitFor(async () => { const q = await page(); return q.fsa ? q : null; }, 10000, 200);
  check('没刷新页面就把脚本装回去了,而且是停着的(断开期间收下的停止送到了)', pB && pB.bootAt === pOut.bootAt && !pB.running && pB.stored.running === false, pB);
  check('delivered:带 request_id,pending-stop.json 删了', !!del && !fs.existsSync(pf), del);
  check('送到以后:stop_pending false,running false', !!(await statusUntil(inst, s => s.stop_pending === false && s.running === false && s.page === 'ok', 8000)));
  // ── 半死的连接:连接看着还开着,但没有回话 ──
  const nB2 = nOf(logOf(inst), BACK);
  await pxy(inst, 'hang');
  check('半死的连接(不断开、没回话):自己发现,重连上(不用等人)', !!(await backCount(inst, nB2 + 1, 25000)) && /连着两次问 Chrome 都没有回话/.test(logOf(inst)) && !logOf(inst).includes(GONE), logOf(inst).slice(-200));
  check('之后 /status 恢复 ok', !!(await statusUntil(inst, s => s.page === 'ok', 10000)));
  await pxy(inst, 'drop');   // 收掉半死的那条(测试转发口上的)
  await backCount(inst, nB2 + 2);
  // ── 重连正在做的时候又断(醒来时常这样):不能以为连上了、其实守着死连接 ──
  for (let round = 0; round < 3; round++) {
    await statusUntil(inst, s => s.page === 'ok', 15000);
    for (let i = 0; i < 12; i++) { await pxy(inst, 'drop'); await sleep(40 + Math.floor(Math.random() * 260)); }
  }
  const tR = Date.now();
  const stR = await statusUntil(inst, s => s.page === 'ok' && Date.parse(s.updated_at) > tR, 25000);
  check('连着快速断 36 次(有的正赶上重连):最后还是恢复了,状态在更新,没有守着死连接', !!stR && !logOf(inst).includes(GONE) && alive(launcherPid), stR && stR.page);
  await sleep(2500);
  const stR2 = await inst.status();
  check('恢复以后状态接着更新', Date.parse(stR2.updated_at) > Date.parse(stR.updated_at), [stR.updated_at, stR2.updated_at]);
  check('快速断完:断开和重连上的次数对得上,连接没有留下', nOf(logOf(inst), LOST) === nOf(logOf(inst), BACK) && (await pxy(inst, 'stats')).conns <= 2, { lost: nOf(logOf(inst), LOST), back: nOf(logOf(inst), BACK), st: await pxy(inst, 'stats') });
  // ── 断开时页面正弹着原生确认框(页面 JS 停着):不能卡住,点掉以后恢复 ──
  await ev(c, sid, `setTimeout(() => confirm('测试用确认框'), 0), 1`);
  await statusUntil(inst, s => s.paused_reason === 'awaiting_approval', 6000);
  const nD = nOf(logOf(inst), BACK);
  await pxy(inst, 'drop');
  check('确认框开着时断开:照样重连上', !!(await backCount(inst, nD + 1, 30000)), logOf(inst).slice(-200));
  await c.send('Page.handleJavaScriptDialog', { accept: false }, sid);
  check('确认框点掉以后:/status 恢复 ok', !!(await statusUntil(inst, s => s.page === 'ok' && s.paused_reason !== 'awaiting_approval', 20000)));
  check('之后控制照常', (await ctlR(inst, 'stop', 'tlt', 'dlg')).status === 409);
  // ── 一遍遍断:定时器、连接、登记的脚本都不能越攒越多 ──
  await statusUntil(inst, s => s.page === 'ok', 10000);
  await sleep(3000);
  const rate = async () => { const a = await pxy(inst, 'stats'); await sleep(10000); const b = await pxy(inst, 'stats'); return b.upBytes - a.upBytes; };
  const r0 = await rate();
  await ev(c, sid, `__mockClick(3)`);
  for (let i = 0; i < 8; i++) {
    const n = nOf(logOf(inst), BACK);
    await pxy(inst, 'drop');
    await backCount(inst, n + 1);
    await ev(c, sid, `__mockClick(1)`);
    await sleep(600);
  }
  await statusUntil(inst, s => s.page === 'ok', 10000);
  await sleep(6000);   // 让 HTTP 探测用的连接自己关掉
  const r1 = await rate();
  const st9 = await pxy(inst, 'stats');
  info(`上行字节/10 秒:连断 8 次之前 ${r0},之后 ${r1};转发口上的连接 ${JSON.stringify(st9)}`);
  check('连断 8 次:定时器没有变多(发给 Chrome 的量没有翻倍)', r1 < r0 * 1.6 + 2000, { r0, r1 });
  check('连断 8 次:连接没有越攒越多', st9.conns <= 2, st9);
  check('断了几次就重连了几次,一次都没有退出', nOf(logOf(inst), LOST) === nOf(logOf(inst), BACK) && !logOf(inst).includes(GONE) && alive(launcherPid), { lost: nOf(logOf(inst), LOST), back: nOf(logOf(inst), BACK) });
  const q = await waitFor(() => { const s = clickSeqs(inst); return s.length >= 11 ? s : null; }, 15000, 300);
  check('点击记录接着写,没有重复', q && uniq(q), q && q.length);
  t = await navigate(c, sid, LIVE);
  await fsaUp(c, sid);
  const pZ = await page();
  check('连断之后刷新页面:脚本还是只执行一次(没有多登记)', pZ.fsa && pZ.runs === 1, pZ);
  const rZ = await ctlR(inst, 'stop', 'tlt', 'zz');
  check('连断之后控制照常,还是原来的密钥', rZ.status === 409 && rZ.json.error === 'not_running' && inst.token() === tok0, rZ.json);
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-5e. 重连做到一半连接又断了:不能以为连上了、其实守着死连接(按第几段数据准确地断,不靠碰运气)═════════════
await run('relinkrace', async () => {
  const inst = await launch('relinkrace', ['--script', MOCK_SCRIPT, '--cdp-proxy']);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  rp.c.close();
  const stuck = [];
  for (let n = 3; n <= 16; n++) {
    await pxy(inst, 'dropnext/0');
    if (!(await statusUntil(inst, s => s.page === 'ok', 20000))) { stuck.push(`${n}(前一轮)`); break; }
    await pxy(inst, 'dropnext/' + n);
    await pxy(inst, 'drop');
      await sleep(1500);
    const t = Date.now();
    const ok = await statusUntil(inst, s => s.page === 'ok' && Date.parse(s.updated_at) > t, 15000);
    if (!ok) { const s = await inst.status(); stuck.push({ n, page: s && s.page }); break; }
  }
  check('第 3–16 段数据时断开,每一次最后都恢复(状态接着更新),没有守着死连接', stuck.length === 0, stuck);
  check('launcher 还在,没有退出', alive(inst.info.launcherPid) && !logOf(inst).includes(GONE));
  await inst.stop();
});

// ═════════════ 0.10-5b. 真的页面脚本:连接断了页面照常跑,只有一个面板;Chrome 卡住(进程还在、不回话)也不退出 ═════════════
await run('relink2', async () => {
  const inst = await launch('relink2', ['--cdp-proxy']);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了(真的页面脚本,经转发口)', !!rp);
  if (!rp) return;
  const { c, sid } = rp;
  await c.send('Page.enable', {}, sid);
  let t = Date.now();
  const r0 = await ctlR(inst, 'start', 'tlt', 'real-start');
  await pageUp(c, sid, t);
  const run0 = await waitFor(async () => { const q = await ev(c, sid, PAGE, 3000); return q.running ? q : null; }, 10000, 200);
  check('开始:页面在运行', r0.status === 200 && !!run0, r0.json);
  const PANELS = `[...document.body.children].filter(e => e.shadowRoot && e.shadowRoot.querySelector('#run')).length`;
  await ev(c, sid, `window.__fsa0 = FSA, window.__probe = 1, 1`);
  const logN0 = (await ev(c, sid, PAGE)).log.filter(m => /已加载 v/.test(m)).length;
  await pxy(inst, 'drop');
  check('断开:重连上,没有退出', !!(await backCount(inst, 1)) && !logOf(inst).includes(GONE));
  const st = await statusUntil(inst, s => s.page !== 'loading' && s.page !== 'error' && s.running === true && s.page_version, 10000);
  const q = await ev(c, sid, `({ same: window.FSA === window.__fsa0, probe: window.__probe, panels: ${PANELS}, running: FSA.state.running, boot: window.__bootAt })`);
  check('页面没刷新,页面脚本还是原来那个、还在运行,只有一个面板', q.same && q.probe === 1 && q.panels === 1 && q.running === true && q.boot === run0.bootAt, q);
  check('/status 恢复:running true,页面版本回来了', !!st, st && { page: st.page, running: st.running, v: st.page_version });
  check('页面脚本没有重新初始化(启动日志还是那么多条)', (await ev(c, sid, PAGE)).log.filter(m => /已加载 v/.test(m)).length === logN0);
  await sleep(2300);
  const rS = await ctlR(inst, 'stop', 'tlt', 'real-stop');
  const stopped = await waitFor(async () => { const x = await ev(c, sid, PAGE, 3000); return !x.running ? x : null; }, 5000, 100);
  // 提示可能是页面自己记的(0.10 的页面),也可能是 launcher 另记的(旧页面):/status 的 alerts 里都找得到
  const stStop = await statusUntil(inst, s => s.alerts.some(a => a.text.endsWith('(request_id=real-stop)')), 6000);
  check('重连后停止:200,页面停了,alerts 里的提示带 request_id', rS.status === 200 && !!stopped && !!stStop, { r: rS.json, log: stopped && stopped.log.slice(-3) });
  // Chrome 卡住:进程还在、调试口不回话(电脑刚醒时也可能这样)。这里只停主进程,测试完马上恢复
  const nB = nOf(logOf(inst), BACK);
  const ch = inst.info.chromePid;
  process.kill(ch, 'SIGSTOP');
  let resumed = false;
  try {
    await sleep(22000);   // 比发现半死(约 8 秒)加退出时限(约 12 秒)都久
    const rq = await req(inst.info.apiPort, 'GET', '/status');
    check('Chrome 卡住 22 秒:launcher 还在,没有退出,接口回话很快', alive(inst.info.launcherPid) && !logOf(inst).includes(GONE) && rq.status === 200 && rq.ms < 1000, { ms: rq.ms, page: rq.json && rq.json.page });
    check('这期间 /status 报 loading', rq.json && rq.json.page === 'loading', rq.json && rq.json.page);
    process.kill(ch, 'SIGCONT'); resumed = true;
    check('Chrome 缓过来:重连上', !!(await backCount(inst, nB + 1, 30000)), logOf(inst).slice(-300));
    const st2 = await statusUntil(inst, s => s.page !== 'loading' && s.page !== 'error' && s.page_version, 15000);
    const q2 = await ev(c, sid, `({ panels: ${PANELS}, boot: window.__bootAt })`, 15000);
    check('/status 恢复,页面没刷新,还是一个面板', !!st2 && q2.panels === 1 && q2.boot === run0.bootAt, q2);
  } finally { if (!resumed) { try { process.kill(ch, 'SIGCONT'); } catch {} } }
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-5c. Chrome 真的没了:launcher 确认之后退出,还是原来那句话;睡过(进程被停过)要重新数 ═════════════
await run('relinkgone', async () => {
  // 知道进程号:进程不在了是确定的,确认约 4 次就退(这几秒里双击 .app 没有反应,不能让人等太久);问不到进程号:只能看调试口,确认 12 次
  for (const [name, extra, lo, hi] of [['relinkgone', [], 2500, 9000], ['relinkgone-px', ['--cdp-proxy'], 2500, 9000], ['relinkgone-nopid', ['--no-chrome-pid'], 10000, 20000]]) {
    const inst = await launch(name, ['--script', MOCK_SCRIPT, '--wait-launcher', ...extra]);
    instances.push(inst);
    const rp = await readyPage(inst);
    check(`(${name})起来了`, !!rp);
    if (!rp) return;
    rp.c.close();
    const caf = caffeinateOf(inst.info.launcherPid);
    const t0 = Date.now();
    process.kill(inst.info.chromePid, 'SIGKILL');
    check(`(${name})Chrome 被杀:先记「连接断了」,不是马上退出`, !!(await waitFor(() => logOf(inst).includes(LOST), 2000, 20)) && !logOf(inst).includes(GONE) && alive(inst.info.launcherPid));
    const st = await statusUntil(inst, s => s.page === 'loading', 1500);
    check(`(${name})确认期间接口还开着,报 loading`, !!st);
    const ex = await Promise.race([inst.exited, sleep(30000).then(() => ({ timeout: true }))]);
    const took = Date.now() - t0;
    const ri = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8'));
    info(`Chrome 被杀后 ${took} ms launcher 退出`);
    check(`(${name})确认了 ${lo / 1000}–${hi / 1000} 秒才退出`, !ex.timeout && took >= lo && took <= hi, { took, ex });
    check(`(${name})退出码 0,记的是「专用 Chrome 已关闭,闪购助手退出」,caffeinate 也退了`, ri.launcherExit && ri.launcherExit.code === 0 && logOf(inst).includes(GONE) && !alive(inst.info.launcherPid) && !(caf && alive(caf.pid)), { exit: ri.launcherExit });
  }
  // 确认到一半进程被停(和电脑睡着一样,时钟往前跳):醒来要重新数,不能接着之前的数
  const inst = await launch('relinkgone-sleep', ['--script', MOCK_SCRIPT, '--wait-launcher']);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('(睡过)起来了', !!rp);
  if (!rp) return;
  rp.c.close();
  const lp = inst.info.launcherPid;
  process.kill(inst.info.chromePid, 'SIGKILL');
  await waitFor(() => logOf(inst).includes(LOST), 2000, 20);
  await sleep(1500);   // 已经数了 2–3 次(4 次就退)
  process.kill(lp, 'SIGSTOP');
  await sleep(8000);
  const tWake = Date.now();
  process.kill(lp, 'SIGCONT');
  const ex = await Promise.race([inst.exited, sleep(30000).then(() => ({ timeout: true }))]);
  const after = Date.now() - tWake;
  info(`醒来后 ${after} ms 退出`);
  check('(睡过)醒来以后重新数:又确认了约 3 秒才退出,不是接着之前的数', !ex.timeout && after >= 2500 && logOf(inst).includes(GONE), { after, ex });
});

// ═════════════ 0.10-5f. 第一次就连不上:不退出,走重连;Chrome 开着、调试口连不上:不再开一个(复查 SHOULD-FIX 3)═════════════
await run('firstconnect', async () => {
  const a = await launch('firstconnect-a', ['--script', MOCK_SCRIPT, '--cdp-proxy', '--proxy-dropnext', '1']);
  instances.push(a);
  check('第一次连 WebSocket 就断了:launcher 没退,记「连接断了」,接着连上了', !!(await backCount(a, 1)) && alive(a.info.launcherPid) && logOf(a).includes(LOST) && !logOf(a).includes(GONE), logOf(a).slice(-240));
  check('之后 /status 照常', !!(await statusUntil(a, s => s.page === 'ok' && s.page_version, 15000)));
  await a.stop();
  // Chrome 开着(SingletonLock 里的进程号对得上),调试口连不上。launcher 的 Chrome.app 位置故意不存在:万一它要开一个,会直接报错退出,不会真的起 Chrome
  const b = await launch('firstconnect-b', ['--script', MOCK_SCRIPT, '--cdp-proxy', '--proxy-refused', '--no-chrome-app']);
  instances.push(b);
  check('调试口连不上、Chrome 开着:不开第二个,说明一声', !!(await waitFor(() => logOf(b).includes('不再开一个,等它'), 8000, 100)) && !/没有找到 Google Chrome/.test(logOf(b)), logOf(b).slice(-200));
  const NO_PORT = '闪购连不上专用 Chrome。在专用 Chrome 里按 ⌘Q 退出,等十几秒,再打开闪购助手';
  const t0 = Date.now();
  await sleep(8000);
  check('头 8 秒不说(Chrome 可能一会儿就好)', !logOf(b).includes(NO_PORT));
  await sleep(6000);   // 加上前面的 8 秒,比退出的时限都久
  const stB = await b.status();
  check('等了 14 秒:launcher 还在,接口开着,报 loading', alive(b.info.launcherPid) && stB && stB.page === 'loading' && !logOf(b).includes(GONE), stB && stB.page);
  const said = await statusUntil(b, s => s.alerts.some(a => a.text === NO_PORT && a.level === 'warn'), 8000);
  check('约 15 秒还连不上:告诉主播怎么办,/status 的 alerts 里有一条 warn,日志也有(正式运行时还弹系统通知),只说一次', !!said && logOf(b).includes(NO_PORT) && nOf(logOf(b), NO_PORT) === 1 && Date.now() - t0 >= 6000, { ms: Date.now() - t0 });
  check('中文时系统通知是三段的「无法连接专用 Chrome」,只弹一次', JSON.stringify(notesOf(b).map(n => [n.lang, n.title, n.subtitle, n.text])) === JSON.stringify([['zh', '无法连接专用 Chrome', '闪购助手', '在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\n窗口已关闭时，先点程序坞中的图标。']]), notesOf(b));
  const rB = await ctlR(b, 'start', 'tlt', 'fc-1');
  check('这时开始:409 loading,密钥能用', rB.status === 409 && rB.json.error === 'loading', rB.json);
  await pxy(b, 'accept');
  check('调试口好了:连上', !!(await backCount(b, 1)));
  check('连上以后 /status 不再是 loading', !!(await statusUntil(b, s => s.page !== 'loading' && s.updated_at, 10000)));
  await b.stop();
});

// ═════════════ 0.10-5g. 卡着的标签页:小脚本不能重复登记(复查 NIT)═════════════
await run('hungtab', async () => {
  const inst = await launch('hungtab', ['--script', MOCK_SCRIPT]);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  const { c } = rp;
  // 新标签页一打开就卡 25 秒:接管时登记小脚本要等它,10 秒超时,之后每 3 秒的补做不能再发一遍
  const { targetId } = await c.send('Target.createTarget', { url: LIVE + '?hang=25000' });
  await sleep(27000);
  const { sessionId: sid } = await c.send('Target.attachToTarget', { targetId, flatten: true });
  await c.send('Runtime.enable', {}, sid);
  await fsaUp(c, sid, 20000);
  const t = await navigate(c, sid, LIVE);
  await waitFor(async () => { const p = await ev(c, sid, PAGE, 3000); return p.bootAt > t && p.fsa; }, 10000, 100);
  await sleep(500);
  const runs = await ev(c, sid, 'window.__mockRuns || 0');
  check('卡过的标签页刷新以后:脚本只执行一次(只登记了一份)', runs === 1, runs);
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-5d. 刚关 Chrome 就重开闪购助手:等上一个退出,不抢它的接口端口(直接跑,假 HOME;Chrome 路径不存在,绝不会起真的 Chrome)═════════════
await run('relinkstart', async () => {
  const g = path.join(WORK, 'relinkstart'), fake = path.join(g, 'fakehome');
  fs.mkdirSync(fake, { recursive: true });
  const p1 = 20000 + Math.floor(Math.random() * 20000), p2 = p1 + 1;
  const env = { PATH: process.env.PATH, HOME: fake, TMPDIR: process.env.TMPDIR || '/tmp',
    FSA_TEST: '1', FSA_URL: LIVE, FSA_MATCH: MATCH, FSA_PORT: String(guardPort(p1)), FSA_STATUS_PORT: String(guardPort(p2)), FSA_PROFILE: path.join(g, 'profile'), FSA_SCRIPT: MOCK_SCRIPT,
    FSA_TOKEN_FILE: path.join(g, 'token'), FSA_LOG: path.join(g, 'launcher.log'), FSA_CONTROL_LOG: path.join(g, 'control.log'), FSA_CLICK_LOG: path.join(g, 'click.log'), FSA_SETTINGS: path.join(g, 'settings.json'),
    FSA_NO_CAFFEINATE: '1', FSA_CHROME: path.join(g, 'no-such-chrome.app'), FSA_NOTIFY_FILE: path.join(g, 'notify.log') };   // 后台小改合集:B2 的通知要看得到
  const go = async (holdMs, stale = false) => {
    // 命令行里带 launcher.mjs = 真的是闪购助手;不带 = 进程号被别的程序用了
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', ...(stale ? [] : ['launcher.mjs'])], { stdio: 'ignore' });
    await sleep(200);
    fs.writeFileSync(path.join(g, `launcher-${p1}.pid`), String(holder.pid));
    fs.writeFileSync(env.FSA_LOG, '');
    fs.writeFileSync(env.FSA_NOTIFY_FILE, '');
    const t0 = Date.now();
    const l = spawn(process.execPath, [LAUNCHER], { env, stdio: 'ignore' });
    const done = new Promise(r => l.on('exit', code => r(code)));
    let kt = null;
    if (holdMs != null) kt = setTimeout(() => { try { holder.kill('SIGKILL'); } catch {} }, holdMs);
    const code = await Promise.race([done, sleep(45000).then(() => 'timeout')]);
    clearTimeout(kt);
    const holderPidFile = (() => { try { return fs.readFileSync(path.join(g, `launcher-${p1}.pid`), 'utf8'); } catch { return null; } })();   // 后台小改合集:退出以后 pid 文件里是谁(杀 holder 之前读)
    let holderAlive = false; try { process.kill(holder.pid, 0); holderAlive = true; } catch {}   // B2 裁定以后:卡死的旧的没被发过信号,结束它之前看一眼它还活着
    try { holder.kill('SIGKILL'); } catch {}
    if (code === 'timeout') { try { l.kill('SIGKILL'); } catch {} }
    return { code, ms: Date.now() - t0, log: fs.readFileSync(env.FSA_LOG, 'utf8'), notify: fs.readFileSync(env.FSA_NOTIFY_FILE, 'utf8'), pidFile: holderPidFile, holderPid: holder.pid, holderAlive };
  };
  const a = await go(2500);
  info('上一个 2.5 秒后退出:', a.ms, 'ms');
  check('上一个还在、Chrome 连不上:先等它,它一退马上接着启动(这里因为故意没有 Chrome 才退出)', a.code === 1 && a.ms >= 2400 && a.ms < 9000 && /还没退出,专用 Chrome 也连不上/.test(a.log) && /没有找到 Google Chrome/.test(a.log) && !/已接手\(/.test(a.log), { code: a.code, ms: a.ms, log: a.log.slice(-200) });
  const b = await go(null);
  info('上一个一直不退:', b.ms, 'ms');
  // 后台小改合集(B2,裁定以后):等满 20 秒以后接手,再等旧的最多 10 秒;旧的不开口(问口当场被拒)→ 不退出,接手往下走(pid 文件留着自己的),通知一次;这里因为故意没有 Chrome 才退出 1
  const bNotes = b.notify.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } });
  check('上一个一直不退(后台小改合集 B2):接手、再等 10 秒、不回话就接手往下走(口开起来、通知「闪购助手正在打开」、不还 pid 文件;这里因为故意没有 Chrome 才退出 1),holder 没被发信号', b.code === 1 && b.ms >= 29500 && b.ms < 38000 && /已接手\(进程号 \d+\);等上一个闪购助手\(进程号 \d+\)退出,最多 10 秒/.test(b.log) && /没有退出、也不回话:不等了,接手往下走/.test(b.log) && /中控接口:http:\/\//.test(b.log) && /没有找到 Google Chrome/.test(b.log) && !/还在正常回话/.test(b.log)
    && b.pidFile === null && b.holderAlive && bNotes.length === 2 && bNotes[0] && bNotes[0].title === '闪购助手正在打开' && bNotes[0].text === '无需重复打开。\nLiveCueDesk 无法控制时，在闪购面板中操作，恢复步骤见使用说明。' && b.log.includes(`上一个闪购(进程号 ${b.holderPid})没有退出`) && bNotes[1] && bNotes[1].title === '未找到 Google Chrome', { code: b.code, ms: b.ms, pid: b.pidFile, holder: b.holderPid, holderAlive: b.holderAlive, notes: bNotes, log: b.log.slice(-300) });
  const c = await go(null, true);
  info('进程号是别的程序的:', c.ms, 'ms');
  check('pid 文件里的进程号被别的程序用了:不等,马上往下走', c.code === 1 && c.ms < 4000 && !/还没退出/.test(c.log) && /没有找到 Google Chrome/.test(c.log), { code: c.code, ms: c.ms, log: c.log.slice(-160) });
  // SingletonLock:配置目录的 Chrome 开着才不开第二个。记录是旧的(进程没了、进程号被别的程序用了)要照常往下走
  fs.mkdirSync(env.FSA_PROFILE, { recursive: true });
  const lockTo = pid => { const f = path.join(env.FSA_PROFILE, 'SingletonLock'); try { fs.unlinkSync(f); } catch {} fs.symlinkSync(`somehost-${pid}`, f); };
  const runLock = async (pid, ms = 15000) => {
    try { fs.unlinkSync(path.join(g, `launcher-${p1}.pid`)); } catch {}
    lockTo(pid);
    fs.writeFileSync(env.FSA_LOG, '');
    const t0 = Date.now(), l = spawn(process.execPath, [LAUNCHER], { env, stdio: 'ignore' });
    const done = new Promise(r => l.on('exit', code => r(code)));
    return { l, done, t0 };
  };
  const dead = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  await new Promise(r => dead.on('exit', r));
  let x = await runLock(dead.pid);
  check('SingletonLock 里的进程已经没了:照常往下走', (await Promise.race([x.done, sleep(8000).then(() => 'timeout')])) === 1 && /没有找到 Google Chrome/.test(fs.readFileSync(env.FSA_LOG, 'utf8')), fs.readFileSync(env.FSA_LOG, 'utf8').slice(-160));
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  await sleep(200);
  x = await runLock(other.pid);
  check('SingletonLock 里的进程号被别的程序用了:照常往下走', (await Promise.race([x.done, sleep(8000).then(() => 'timeout')])) === 1 && /没有找到 Google Chrome/.test(fs.readFileSync(env.FSA_LOG, 'utf8')));
  try { other.kill('SIGKILL'); } catch {}
  const liveLock = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', '--', `--user-data-dir=${env.FSA_PROFILE}`], { stdio: 'ignore' });
  await sleep(200);
  x = await runLock(liveLock.pid);
  check('SingletonLock 里的进程真是这个配置目录的 Chrome:不开第二个,等它', !!(await waitFor(() => fs.readFileSync(env.FSA_LOG, 'utf8').includes('不再开一个,等它'), 6000, 100)) && x.l.exitCode == null);
  await sleep(3000);
  check('等的时候不退出', x.l.exitCode == null && !/没有找到 Google Chrome/.test(fs.readFileSync(env.FSA_LOG, 'utf8')));
  const tk = Date.now();
  try { liveLock.kill('SIGKILL'); } catch {}
  const code = await Promise.race([x.done, sleep(12000).then(() => 'timeout')]);
  if (code === 'timeout') { try { x.l.kill('SIGKILL'); } catch {} }
  check('那个 Chrome 没了:确认几秒后退出,退出码 0', code === 0 && Date.now() - tk < 9000 && fs.readFileSync(env.FSA_LOG, 'utf8').includes(GONE), { code, ms: Date.now() - tk, log: fs.readFileSync(env.FSA_LOG, 'utf8').slice(-160) });
});

// ═════════════ 0.10-6. 起始页是 partner center:不算 LIVE Manager,主播点进去才装脚本,launcher 不和主播抢(不多开、不刷新)═════════════
await run('startpage', async () => {
  // 正式运行开不了真的网站:这几条直接看 launcher 里的常量
  const src = fs.readFileSync(LAUNCHER, 'utf8');
  const REAL_START = 'https://partner.us.tiktokshop.com/home?market=100&region=US&workbench_role=1';
  const real = n => { const m = new RegExp(`const ${n} = (.+?);`).exec(src); return m && new Function(`return ${m[1]}`)(); };
  const LOGIN_RE = real('LOGIN'), LIVE_RE = new RegExp(real('REAL_MATCH')), SITE_RE = new RegExp(real('REAL_START_SITE'));
  check('正式的起始页就是要求的那个地址', real('REAL_START_URL') === REAL_START && /let START_URL = process\.env\.FSA_URL \|\| REAL_START_URL;/.test(src), real('REAL_START_URL'));
  check('正式的规则:起始页不算 LIVE Manager,不算登录页;LIVE Manager 规则没变', !LIVE_RE.test(REAL_START) && !LOGIN_RE.test(REAL_START) && LIVE_RE.test('https://shop.tiktok.com/streamer/live/product/dashboard') && SITE_RE.test(REAL_START) && SITE_RE.test('https://partner.us.tiktokshop.com/compass/x') && !SITE_RE.test('https://shop.tiktok.com/streamer/live/product/dashboard'));
  check('正式的规则:partner center 的登录页算登录页', LOGIN_RE.test('https://partner.us.tiktokshop.com/account/login?redirect=x'));
  const PARTNER = MOCK + '/partner/home?market=100&region=US&workbench_role=1', LOGINP = MOCK + '/partner/account/login?next=home';
  const SITE = '^' + MOCK.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '/partner/';
  const SHOPM = '^' + MOCK.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '/';
  const inst = await launch('startpage', ['--script', MOCK_SCRIPT, '--url', PARTNER, '--start-match', SITE, '--shop-match', SHOPM]);
  instances.push(inst);
  const port = guardPort(inst.info.cdpPort);
  const tabs = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter(p => p.type === 'page');
  const partnerTabs = async () => (await tabs()).filter(p => p.url.startsWith(MOCK + '/partner/') && !p.url.includes('/account/login'));
  const pt0 = await waitFor(async () => { const x = await partnerTabs(); return x.length ? x : null; }, 15000, 100);
  check('launcher 打开的是起始页,地址完整(?market=100&region=US&workbench_role=1 一个不少)', pt0 && pt0.length === 1 && pt0[0].url === PARTNER, pt0 && pt0.map(p => p.url));
  if (!pt0) return;
  const c = await cdpConnect(port);
  const { sessionId: sid } = await c.send('Target.attachToTarget', { targetId: pt0[0].id, flatten: true });
  await c.send('Runtime.enable', {}, sid);
  const boot = () => ev(c, sid, 'window.__bootAt || 0', 5000);
  const stN = await statusUntil(inst, s => s.updated_at && s.page === 'no_page', 15000);
  check('只有起始页:/status 是 no_page(不是 login_required),没在运行', !!stN && stN.running === false && stN.page_version === null, stN && stN.page);
  await sleep(4000);   // 过了 3 秒那一轮"缺脚本就补装"
  check('起始页不算 LIVE Manager:没有装页面脚本', (await ev(c, sid, '!!window.FSA')) === false);
  const rS = await ctlR(inst, 'start', 'tlt', 'sp-1');
  check('这时开始:409 no_page', rS.status === 409 && rS.json.error === 'no_page', rS.json);
  const b0 = await boot();
  await sleep(5000);
  check('launcher 不动它:没有刷新起始页,没有多开标签页', (await boot()) === b0 && (await partnerTabs()).length === 1);
  // 主播在同一个标签页里点进 LIVE Manager
  const nTabs = (await tabs()).length;
  await c.send('Page.navigate', { url: LIVE }, sid);
  await fsaUp(c, sid);
  check('主播在同一个标签页进 LIVE Manager:脚本装上,/status 变 ok,launcher 没有另开标签页', !!(await statusUntil(inst, s => s.page === 'ok' && s.page_version === '0.10.0-mock', 10000)) && (await tabs()).length === nTabs);
  // 退回起始页:no_page,launcher 不把它拉回去、不开新的
  await c.send('Page.navigate', { url: PARTNER }, sid);
  check('退回起始页:no_page', !!(await statusUntil(inst, s => s.page === 'no_page', 10000)));
  await waitFor(async () => (await boot()) > 0, 5000, 100);
  const b1 = await boot();
  await sleep(5000);
  check('退回以后 launcher 不刷新、不多开', (await boot()) === b1 && (await tabs()).length === nTabs);
  // 主播点进去开在新标签页(window.open,要算用户点的)
  await c.send('Runtime.evaluate', { expression: `void window.open(${JSON.stringify(LIVE)})`, userGesture: true }, sid);
  const liveTab = await waitFor(async () => (await tabs()).find(p => p.url.startsWith(LIVE)), 10000, 100);
  check('主播从起始页点开新标签页:launcher 接管新标签页', !!liveTab);
  if (!liveTab) { c.close(); return; }
  const { sessionId: sidL } = await c.send('Target.attachToTarget', { targetId: liveTab.id, flatten: true });
  await c.send('Runtime.enable', {}, sidL);
  check('新标签页里脚本装上了,/status 变 ok', !!(await fsaUp(c, sidL)) && !!(await statusUntil(inst, s => s.page === 'ok', 10000)));
  check('起始页那个标签页没被刷新', (await boot()) === b1);
  await ev(c, sidL, `FSA.control('start', 'test'), 1`);
  const stR = await statusUntil(inst, s => s.running === true, 8000);
  check('停止送到新标签页:200,页面停了', !!stR && (await ctlR(inst, 'stop', 'tlt', 'sp-2')).status === 200 && (await ev(c, sidL, 'FSA.state.running')) === false);
  // 关掉 LIVE Manager 标签页:回到 no_page,launcher 不自己开回来
  await c.send('Target.closeTarget', { targetId: liveTab.id });
  check('关掉 LIVE Manager 标签页:no_page', !!(await statusUntil(inst, s => s.page === 'no_page', 10000)));
  await sleep(5000);
  check('launcher 不自己再开 LIVE Manager 或起始页', !(await tabs()).some(p => p.url.startsWith(LIVE)) && (await partnerTabs()).length === 1 && (await boot()) === b1);
  // 换 launcher(Chrome 不关)时主播在起始页:不再开一个,不刷新
  const swap = async n => {
    const old = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')).launcherPid;
    process.kill(inst.child.pid, 'SIGUSR2');
    await waitFor(() => { const x = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')); return x.launcherPid !== old && x.launcherSwaps === n ? x : null; }, 15000, 100);
    await statusUntil(inst, s => Date.parse(s.updated_at) > Date.now() - 4000, 15000);
    await sleep(2500);
  };
  await swap(1);
  check('换 launcher,主播在起始页:没有多开,没有刷新', (await partnerTabs()).length === 1 && (await boot()) === b1, (await tabs()).map(p => p.url));
  // 再打开一次闪购助手(程序坞双击):切到起始页,不另开
  const fake = path.join(WORK, 'startpage-home');
  fs.mkdirSync(fake, { recursive: true });
  const ri = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8'));
  const twice = () => spawnSync(process.execPath, [LAUNCHER], { encoding: 'utf8', timeout: 20000, env: { PATH: process.env.PATH, HOME: fake, TMPDIR: process.env.TMPDIR || '/tmp', FSA_TEST: '1', FSA_URL: PARTNER, FSA_MATCH: MATCH, FSA_START_MATCH: SITE,
    FSA_PORT: String(guardPort(ri.launcherCdpPort)), FSA_STATUS_PORT: String(guardPort(ri.apiPort)), FSA_PROFILE: ri.profile, FSA_SCRIPT: MOCK_SCRIPT, FSA_TOKEN_FILE: ri.token, FSA_LOG: ri.log, FSA_CONTROL_LOG: ri.controlLog, FSA_CLICK_LOG: ri.clickLog, FSA_SETTINGS: ri.settings, FSA_SHOP_MATCH: SHOPM, FSA_NO_CAFFEINATE: '1', FSA_CHROME: path.join(fake, 'no-such-chrome.app') } });
  const d1 = twice();
  check('再打开一次闪购助手,主播在起始页:切过去,不另开,不刷新', d1.status === 0 && /已切到起始页标签页/.test(d1.stdout) && (await partnerTabs()).length === 1 && (await boot()) === b1, { status: d1.status, out: (d1.stdout || '').slice(-200) });
  // 主播在登录:不再开一个起始页;/status 是 login_required(经起始页跳过去的也认)
  await c.send('Page.navigate', { url: LOGINP }, sid);
  check('起始页跳到登录页:login_required', !!(await statusUntil(inst, s => s.page === 'login_required', 10000)));
  await swap(2);
  check('换 launcher,主播在登录页:不再开起始页', (await partnerTabs()).length === 0 && (await tabs()).filter(p => p.url === LOGINP).length === 1, (await tabs()).map(p => p.url));
  const d2 = twice();
  check('再打开一次闪购助手,主播在登录页:切过去,不另开', d2.status === 0 && /已切到起始页标签页/.test(d2.stdout) && (await partnerTabs()).length === 0, { out: (d2.stdout || '').slice(-200) });
  // 什么相关的都没有:才开起始页,而且只开一个
  await c.send('Page.navigate', { url: MOCK + '/other' }, sid);
  await statusUntil(inst, s => s.page === 'no_page', 10000);
  await waitFor(async () => (await tabs()).some(p => p.url === MOCK + '/other'), 5000, 100);
  const d3 = twice();
  const after3 = await waitFor(async () => { const x = await partnerTabs(); return x.length ? x : null; }, 8000, 100);
  check('什么相关的标签页都没有,再打开一次:开一个起始页,地址完整', d3.status === 0 && /已打开一个新的起始页标签页/.test(d3.stdout) && after3 && after3.length === 1 && after3[0].url === PARTNER, { out: (d3.stdout || '').slice(-160), tabs: after3 && after3.map(p => p.url) });
  const d4 = twice();
  check('再打开一次:切过去,还是只有一个', d4.status === 0 && /已切到起始页标签页/.test(d4.stdout) && (await partnerTabs()).length === 1);
  await c.send('Target.closeTarget', { targetId: after3[0].id });
  await waitFor(async () => !(await partnerTabs()).length, 5000, 100);
  await swap(3);
  const after4 = await waitFor(async () => { const x = await partnerTabs(); return x.length ? x : null; }, 8000, 100);
  check('换 launcher,什么相关的都没有:开一个起始页', after4 && after4.length === 1 && after4[0].url === PARTNER, after4 && after4.map(p => p.url));
  await swap(4);
  check('再换一次:不会越开越多', (await partnerTabs()).length === 1);
  check('全程没有运行时出错', !/内部出错/.test(logOf(inst)));
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-7. 启动页是设置,不是写死的 ═════════════
const reEsc = x => x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const PARTNER_URL = MOCK + '/partner/home?market=100&region=US&workbench_role=1';
const SITE_RE = '^' + reEsc(MOCK) + '/partner/';
const SHOP_RE = '^' + reEsc(MOCK) + '/(partner/(?!bad)|live/|moved/|other|err500|redir|never)';
const siteArgs = (url = PARTNER_URL, more = []) => ['--script', MOCK_SCRIPT, '--url', url, '--start-match', SITE_RE, '--shop-match', SHOP_RE, ...more];
const tabsOf = async inst => (await (await fetch(`http://127.0.0.1:${guardPort(inst.info.cdpPort)}/json/list`)).json()).filter(p => p.type === 'page');
const tabAt = (inst, pred, ms = 15000) => waitFor(async () => (await tabsOf(inst)).find(pred) || null, ms, 100);
const attachTo = async (c, id) => { const { sessionId } = await c.send('Target.attachToTarget', { targetId: id, flatten: true }); return sessionId; };
await run('settings', async () => {
  const src = fs.readFileSync(LAUNCHER, 'utf8');
  const m = /const realHostOk = (u => \{.+?catch \{ return false; \} \});/.exec(src);
  const ok = m && new Function(`return ${m[1]}`)();
  const good = ['https://partner.us.tiktokshop.com/x?a=1', 'https://seller-us.tiktok.com/home', 'https://a.b.tiktokshop.com/'];
  const bad = ['http://partner.us.tiktokshop.com/', 'https://tiktokshop.com.evil.example/', 'https://evil.example/tiktokshop.com', 'https://partner.tiktokshop.com@evil.example/', 'https://eviltiktok.com/', 'https://tiktokshop.com/', 'ftp://x.tiktok.com/', 'not a url', ''];
  check('正式的规则:只认 https + *.tiktokshop.com / *.tiktok.com', ok && good.every(u => ok(u) === true) && bad.every(u => ok(u) === false), ok && [...good, ...bad].map(u => [u, ok(u)]));
  const custom = MOCK + '/partner/custom?a=1&b=2';
  const cases = [
    ['没有设置文件', null, PARTNER_URL, null],
    ['合规的地址', JSON.stringify({ start_url: custom }), custom, null],
    ['不是 TikTok 的网站', JSON.stringify({ start_url: 'http://evil.example/' }), PARTNER_URL, /启动页不合规/],
    ['真的网站(测试模式不认,绝不会去开)', JSON.stringify({ start_url: 'https://partner.us.tiktokshop.com/x' }), PARTNER_URL, /启动页不合规/],
    ['不是字符串', JSON.stringify({ start_url: 5 }), PARTNER_URL, /启动页不合规/],
    ['写坏了的文件', '{oops', PARTNER_URL, /设置文件读不了/],
    ['不是对象', '[1]', PARTNER_URL, null],
  ];
  let i = 0;
  for (const [name, seed, want, logRe] of cases) {
    const nm = `settings${i++}`, dir = path.join(WORK, nm);
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    if (seed != null) fs.writeFileSync(path.join(dir, 'settings.json'), seed, { mode: 0o600 });
    const inst = await launch(nm, siteArgs());
    instances.push(inst);
    const t = await tabAt(inst, p => p.url.startsWith(MOCK + '/partner/'));
    const lg = logOf(inst);
    check(`${name}:打开 ${want === custom ? '设置的地址' : '默认的地址'},地址完整`, t && t.url === want, t && t.url);
    check(`${name}:${logRe ? '记了一行' : '没有报错'},文件没被改`, (logRe ? logRe.test(lg) : !/启动页不合规|设置文件读不了/.test(lg)) && (seed == null ? !fs.existsSync(path.join(dir, 'settings.json')) : fs.readFileSync(path.join(dir, 'settings.json'), 'utf8') === seed), lg.slice(-160));
    await inst.stop();
  }
});

// ═════════════ 0.10-8. 引导卡片:只在 Partner Center,不碰页面,能设启动页,LIVE Manager 有了就收起来 ═════════════
const CARD = `(() => { const h = document.getElementById('fsa-guide'); return h ? { shown: h.style.display !== 'none', text: h.shadowRoot.textContent, n: document.querySelectorAll('#fsa-guide').length } : null; })()`;
const CARD_PARTS = `(() => { const h = document.getElementById('fsa-guide'); if (!h) return null; const box = h.shadowRoot.firstElementChild;
  const parts = [...box.querySelectorAll('*')].map(e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.nodeValue).join('')).filter(Boolean);
  const g = box.querySelector('[role=group]'); let ds = null; try { ds = JSON.parse(h.getAttribute('data-s')); } catch (e) {}
  const more = box.querySelector('[aria-controls=fsa-guide-detail]'), detail = box.querySelector('#fsa-guide-detail'), lamp = box.querySelector('[aria-hidden=true]');
  return { shown: h.style.display !== 'none', parts, more: more && [more.textContent, more.getAttribute('aria-label'), more.getAttribute('aria-expanded'), detail.hidden, getComputedStyle(detail).display].join(), lamp: lamp && getComputedStyle(lamp).backgroundColor, close: ([...box.querySelectorAll('button')].find(b => b.textContent === '✕') || box).getAttribute('aria-label'), aria: g && g.getAttribute('aria-label'), pressed: [...box.querySelectorAll('button[data-lang]')].map(b => b.dataset.lang + ':' + b.getAttribute('aria-pressed')), ds }; })()`;
const cardClick = label => `(() => { const h = document.getElementById('fsa-guide'); [...h.shadowRoot.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(label)})).click(); return 1; })()`;
const LAMP = { on: 'rgb(52, 199, 89)', warn: 'rgb(255, 159, 10)', fail: 'rgb(255, 59, 48)' };   // 标题前的圆点
// 人真的点(isTrusted):页面脚本的 .click() 不算
const realClick = async (c, sid, label) => {
  const r = await ev(c, sid, `(() => { const h = document.getElementById('fsa-guide'); const q = [...h.shadowRoot.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(label)})).getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 }, sid);
};
await run('guide', async () => {
  const inst = await launch('guide', siteArgs(PARTNER_URL, ['--cdp-proxy']));
  instances.push(inst);
  const t0 = await tabAt(inst, p => p.url === PARTNER_URL);
  check('启动页开了', !!t0);
  if (!t0) return;
  const c = await cdpConnect(guardPort(inst.info.cdpPort));
  const sid = await attachTo(c, t0.id);
  await c.send('Runtime.enable', {}, sid);
  const card = () => ev(c, sid, CARD, 3000);
  const shown = (fn = () => true, ms = 8000) => waitFor(async () => { const x = await card(); return x && x.shown && fn(x) ? x : null; }, ms, 100);
  const hidden = (ms = 8000) => waitFor(async () => { const x = await card(); return !x || !x.shown; }, ms, 100);
  const go = async u => { await c.send('Page.navigate', { url: u }, sid); await waitFor(async () => (await ev(c, sid, 'location.href', 3000)) === u, 8000, 50); };
  const k = await shown();
  check('Partner Center 页面上出现卡片,步骤都在', k && ['闪购助手已打开', '在达人列表中点 Enter LIVE Manager', '1. 未登录时，先登录 TikTok。', '2. 在达人列表（Creator）中找到本场达人，点 Enter LIVE Manager。', '3. 进入 LIVE console 后，闪购面板自动显示。', '设为启动页'].every(x => k.text.includes(x)), k && k.text);
  check('这一页没有那个按钮:不说「点此页面中的」', k && !k.text.includes('点此页面中的'));
  check('不抢焦点;页面的脚本看不到任何东西(没有多出变量,也没有页面脚本)', (await ev(c, sid, `document.activeElement === document.body && !window.FSA && !Object.keys(window).some(x => /fsa|guide/i.test(x))`)) === true, await ev(c, sid, `Object.keys(window).filter(x => /fsa|guide/i.test(x))`));
  // 这一页有按钮
  await go(MOCK + '/partner/creators?btn=1');
  const kb = await shown(x => x.text.includes('点此页面中的 Enter LIVE Manager'));
  check('有 Enter LIVE Manager 按钮的页面:卡片说「点此页面中的 Enter LIVE Manager」', !!kb, kb && kb.text);
  await sleep(1500);
  check('卡片没有点页面上的按钮', (await ev(c, sid, 'window.__clicks || 0')) === 0);
  // 页面换路由、把 body 清空
  await ev(c, sid, `history.pushState({}, '', '/partner/route2'), document.body.replaceChildren(), 1`);
  await sleep(2500);
  const kr = await shown(x => !x.text.includes('点此页面中的'));
  check('页面换路由、body 清空:卡片还在,而且只有一个,跟着新路由更新', kr && kr.n === 1, kr);
  await ev(c, sid, `history.pushState({}, '', '/other'), 1`);
  check('路由换到 Partner Center 以外:卡片收起', !!(await hidden()));
  await ev(c, sid, `history.pushState({}, '', '/partner/route3'), 1`);
  check('换回来:卡片又出现', !!(await shown()));
  // 关掉
  await realClick(c, sid, '✕');
  check('点 ✕:收起', !!(await hidden(3000)));
  await sleep(3500);
  check('点了 ✕ 以后不会自己弹回来', !(await card()).shown);
  await go(MOCK + '/partner/reloaded');
  check('下一次打开页面:又出现', !!(await shown()));
  // 别的网站、LIVE Manager
  await go(MOCK + '/other');
  await sleep(2500);
  check('别的页面上没有卡片', (await card()) === null);
  await go(LIVE);
  await fsaUp(c, sid);
  await sleep(2500);
  check('同一个标签页进 LIVE Manager:没有卡片(页面脚本照常装上)', (await card()) === null);
  await go(PARTNER_URL);
  check('退回 Partner Center:卡片回来', !!(await shown()));
  // 另一个标签页有 LIVE Manager:收起来;关掉又回来
  const { targetId: lt } = await c.send('Target.createTarget', { url: LIVE });
  await statusUntil(inst, s => s.page_version === '0.10.0-mock', 10000);
  check('有带脚本的 LIVE Manager 标签页:卡片收起', !!(await hidden()));
  await c.send('Target.closeTarget', { targetId: lt });
  check('LIVE Manager 关掉:卡片回来', !!(await shown()));
  // 设为启动页
  const sf = path.join(inst.dir, 'settings.json');
  const saved1 = MOCK + '/partner/custom?x=1&y=2';
  await go(saved1);
  await shown();
  await realClick(c, sid, '设为启动页');
  const stored = await waitFor(() => { try { return JSON.parse(fs.readFileSync(sf, 'utf8')); } catch { return null; } }, 6000, 100);
  check('点「设为启动页」:存进 settings.json,地址完整,权限 600,没有留下临时文件', stored && stored.start_url === saved1 && mode(sf) === '600' && !fs.readdirSync(inst.dir).some(f => f.endsWith('.tmp')), stored);
  check('卡片确认「已设为启动页」', !!(await shown(x => x.text.includes('已设为启动页'))));
  check('点卡片不抢焦点', (await ev(c, sid, 'document.activeElement === document.body')) === true);
  await go(MOCK + '/partner/bad/page');
  await shown();
  await realClick(c, sid, '设为启动页');
  const kBad = await shown(x => x.text.includes('无法设为启动页'));
  check('不合规的地址:不存,卡片说不能设', !!kBad && JSON.parse(fs.readFileSync(sf, 'utf8')).start_url === saved1, kBad && kBad.text);
  // 页面的脚本改不了启动页:自己写 data-req、自己调 .click() 都不算,只有人真的点才算(复查 SHOULD-FIX 4)
  const beforeForge = fs.readFileSync(sf, 'utf8');
  await go(MOCK + '/partner/forged');
  await shown();
  await ev(c, sid, `document.getElementById('fsa-guide').setAttribute('data-req', '1'), 1`);
  await sleep(3500);
  check('页面脚本自己写 data-req:不算,启动页没变', fs.readFileSync(sf, 'utf8') === beforeForge, fs.readFileSync(sf, 'utf8'));
  await ev(c, sid, cardClick('设为启动页'));
  await sleep(3500);
  check('页面脚本调卡片按钮的 .click()(不是人点的):不算,启动页没变', fs.readFileSync(sf, 'utf8') === beforeForge, fs.readFileSync(sf, 'utf8'));
  // 点了以后页面正好卡住:那一下超时、过后才回来,这个请求不能丢
  const savedLate = MOCK + '/partner/late';
  await go(savedLate);
  await shown();
  await realClick(c, sid, '设为启动页');
  await c.send('Runtime.evaluate', { expression: `(() => { const t = Date.now(); while (Date.now() - t < 4500) {} return 1; })()` }, sid, 15000);
  check('点了以后页面卡了一下:请求没丢,照样存下', !!(await waitFor(() => JSON.parse(fs.readFileSync(sf, 'utf8')).start_url === savedLate, 6000, 100)), fs.readFileSync(sf, 'utf8'));
  // 连接断了:卡片不会变成两个,设启动页照样能用
  await ev(c, sid, `document.getElementById('fsa-guide').__mark = 1, 1`);
  await pxy(inst, 'drop');
  check('连接断了又连上', !!(await backCount(inst, 1)));
  await sleep(3000);
  const kD = await shown();
  check('重连以后卡片还是只有一个', kD && kD.n === 1, kD);
  check('重连时没有重装卡片(还是原来那个元素,没有多开隔离环境)', (await ev(c, sid, `document.getElementById('fsa-guide').__mark === 1`)) === true);
  const saved2 = MOCK + '/partner/after-drop';
  await go(saved2);
  await shown();
  await realClick(c, sid, '设为启动页');
  check('重连以后设启动页照样能用', !!(await waitFor(() => JSON.parse(fs.readFileSync(sf, 'utf8')).start_url === saved2, 6000, 100)));
  // 存下的启动页:什么相关的标签页都没有时,重开闪购助手就开它
  await go(MOCK + '/other');
  await waitFor(async () => !(await tabsOf(inst)).some(p => p.url.startsWith(MOCK + '/partner/')), 5000, 100);
  const oldPid = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')).launcherPid;
  process.kill(inst.child.pid, 'SIGUSR2');
  await waitFor(() => { const x = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')); return x.launcherPid !== oldPid ? x : null; }, 15000, 100);
  check('重开闪购助手:开的是设置的地址', !!(await tabAt(inst, p => p.url === saved2, 10000)), (await tabsOf(inst)).map(p => p.url));
  check('启动页本来就打得开:没有报「打不开」', !logOf(inst).includes('启动页打不开'));
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-8b. 闪购助手退出了:卡片不再说已打开;换了闪购助手:新的卡片顶掉旧的,点了照样算 ═════════════
await run('guide2', async () => {
  const inst = await launch('guide2', siteArgs(PARTNER_URL, ['--swap-gap', '19000']));
  instances.push(inst);
  const t0 = await tabAt(inst, p => p.url === PARTNER_URL);
  check('启动页开了', !!t0);
  if (!t0) return;
  const c = await cdpConnect(guardPort(inst.info.cdpPort));
  const sid = await attachTo(c, t0.id);
  const card = () => ev(c, sid, CARD, 3000);
  const shown1 = await waitFor(async () => { const x = await card(); return x && x.shown ? x : null; }, 10000, 100);
  check('卡片出现了', !!shown1);
  const inst1 = await ev(c, sid, `document.getElementById('fsa-guide').dataset.i`);
  const oldPid = inst.info.launcherPid;
  process.kill(inst.child.pid, 'SIGUSR2');
  await waitFor(() => !alive(oldPid), 10000, 50);
  check('闪购助手退出 17 秒内:卡片收起来,不再说已打开', !!(await waitFor(async () => !(await card()).shown, 17000, 200)), await card());
  const ri = await waitFor(() => { const x = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')); return x.launcherPid !== oldPid && x.launcherSwaps === 1 ? x : null; }, 25000, 100);
  check('新的闪购助手起来了', !!ri);
  const k2 = await waitFor(async () => { const x = await card(); return x && x.shown ? x : null; }, 12000, 100);
  const inst2 = await ev(c, sid, `document.getElementById('fsa-guide').dataset.i`);
  check('新的闪购助手:卡片回来,是它自己装的(顶掉旧的),只有一个', !!k2 && k2.n === 1 && inst2 !== inst1, { k2, inst1, inst2 });
  const sf = path.join(inst.dir, 'settings.json');
  await realClick(c, sid, '设为启动页');
  check('新卡片上点「设为启动页」:存下了', !!(await waitFor(() => { try { return JSON.parse(fs.readFileSync(sf, 'utf8')).start_url === PARTNER_URL; } catch { return false; } }, 6000, 100)));
  const kS = await waitFor(async () => { const x = await card(); return x && x.text.includes('已设为启动页') ? x : null; }, 6000, 100);
  check('卡片确认了', !!kS);
  check('过一阵确认的话收掉(不会一直挂着)', !!(await waitFor(async () => { const x = await card(); return x && !x.text.includes('已设为启动页'); }, 22000, 300)));
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-9. 启动页打不开:改开 Partner Center 首页;跳到登录页不算打不开 ═════════════
await run('startfail', async () => {
  const FB = MOCK + '/partner/fallback-home';
  const FAILTXT = '启动页打不开,已改开 Partner Center 首页';
  const net0 = net.createServer();
  await new Promise(r => net0.listen(0, '127.0.0.1', r));
  const deadPort = guardPort(net0.address().port);
  await new Promise(r => net0.close(r));   // 这个端口现在没人听
  const cases = [
    ['HTTP 错误(500)', MOCK + '/err500', 15000],
    ['网络错误(连不上)', `http://127.0.0.1:${deadPort}/x`, 15000],
  ];
  let i = 0;
  for (const [name, url, ms] of cases) {
    const inst = await launch(`startfail${i++}`, siteArgs(url, ['--fallback-url', FB]));
    instances.push(inst);
    const t = await tabAt(inst, p => p.url === FB, ms);
    check(`${name}:改开 Partner Center 首页`, !!t, (await tabsOf(inst)).map(p => p.url));
    check(`${name}:日志和 /status 的 alerts 都有那句话`, logOf(inst).includes(FAILTXT) && !!(await statusUntil(inst, s => s.alerts.some(a => a.text === FAILTXT && a.level === 'warn'), 5000)));
    if (t) {
      const c = await cdpConnect(guardPort(inst.info.cdpPort));
      const sid = await attachTo(c, t.id);
      const k = await waitFor(async () => { const x = await ev(c, sid, CARD, 3000); return x && x.shown && x.text.includes('启动页已打开首页') && x.text.includes('启动页无法打开，本次已打开 Partner Center 首页。启动页设置未更改。') ? x : null; }, 8000, 100);
      check(`${name}:卡片说打不开,也能「设为启动页」`, !!k && k.text.includes('设为启动页'), k && k.text);
      c.close();
    }
    await sleep(3000);
    check(`${name}:只开了一个,没有接着开`, (await tabsOf(inst)).filter(p => p.url === FB).length === 1 && nOf(logOf(inst), FAILTXT) === 1);
    await inst.stop();
  }
  // 跳到了别的网站:可能是正常的跳转。提示一次,不多开标签页(复查 NIT;原先会开)
  const off = await launch('startfail-off', siteArgs(MOCK + '/redir-off', ['--fallback-url', FB]));
  instances.push(off);
  const stOff = await statusUntil(off, s => s.alerts.some(a => a.text.startsWith('启动页跳到了别的网站') && a.level === 'warn'), 10000);
  await sleep(3000);
  check('跳到了别的网站:提示一次(带网站),没有另开标签页,不说打不开', !!stOff && !(await tabsOf(off)).some(p => p.url === FB) && !logOf(off).includes(FAILTXT) && nOf(logOf(off), '启动页跳到了别的网站') === 1 && stOff.alerts.some(a => a.text.includes('localhost')), stOff && stOff.alerts.map(a => a.text));
  await off.stop();
  // 一直加载不完、主播把标签页关了:都没有证据说打不开,不多开标签页(两个一起跑,省一遍 30 秒)
  const [slow, closed] = [await launch('startfail-slow', siteArgs(MOCK + '/never', ['--fallback-url', FB])), await launch('startfail-closed', siteArgs(MOCK + '/never', ['--fallback-url', FB]))];
  instances.push(slow, closed);
  const nv = await tabAt(closed, p => p.url.includes('/never'));
  if (nv) await fetch(`http://127.0.0.1:${guardPort(closed.info.cdpPort)}/json/close/${nv.id}`);
  await sleep(33000);
  check('30 秒还没加载完:不算打不开,不多开标签页', !logOf(slow).includes(FAILTXT) && !(await tabsOf(slow)).some(p => p.url === FB), (await tabsOf(slow)).map(p => p.url));
  check('主播把它关了:不算打不开,不多开标签页', !!nv && !logOf(closed).includes(FAILTXT) && !(await tabsOf(closed)).some(p => p.url === FB), (await tabsOf(closed)).map(p => p.url));
  await slow.stop();
  await closed.stop();
  // 跳到登录页:不算打不开。等到超过 30 秒的时限
  const inst = await launch('startfail-login', siteArgs(MOCK + '/redir-login', ['--fallback-url', FB]));
  instances.push(inst);
  const lg = await tabAt(inst, p => p.url.includes('/partner/account/login'));
  check('跳到登录页:标签页到了登录页', !!lg, (await tabsOf(inst)).map(p => p.url));
  check('跳到登录页:/status 是 login_required', !!(await statusUntil(inst, s => s.page === 'login_required', 10000)));
  await sleep(33000);
  check('跳到登录页(登录页在别的网站上):过了 30 秒也不算打不开,没有开首页,也不说跳到了别的网站', !logOf(inst).includes(FAILTXT) && !logOf(inst).includes('启动页跳到了别的网站') && !(await tabsOf(inst)).some(p => p.url === FB), (await tabsOf(inst)).map(p => p.url));
  await inst.stop();
});

// ═════════════ 0.10-10. 看起来是 LIVE Manager、地址对不上:报一次,不往上装东西 ═════════════
await run('lookalike', async () => {
  const inst = await launch('lookalike', siteArgs());
  instances.push(inst);
  const t0 = await tabAt(inst, p => p.url === PARTNER_URL);
  check('起来了', !!t0);
  if (!t0) return;
  const c = await cdpConnect(guardPort(inst.info.cdpPort));
  const sid = await attachTo(c, t0.id);
  const textOf = w => `有个页面像是 LIVE Manager,但闪购认不出它的地址,面板没有装上去。请把地址发给开发者:${w}`;
  const host = new URL(MOCK).host;
  await statusUntil(inst, s => s.page === 'no_page', 10000);
  // 不该报的
  const quiet = [MOCK + '/partner/creators?btn=1', MOCK + '/partner/h?h=Enter%20LIVE%20Manager', MOCK + '/other', `http://localhost:${new URL(MOCK).port}/moved/console`];
  const made = [];
  for (const u of quiet) made.push((await c.send('Target.createTarget', { url: u })).targetId);
  await sleep(5000);
  check('不该报的都没报(按钮写着 Enter LIVE Manager、标题也是这句、普通页面、别的网站上的同名页面)', !logOf(inst).includes('像是 LIVE Manager'), logOf(inst).slice(-200));
  for (const id of made) await c.send('Target.closeTarget', { targetId: id });
  // 标题写着 LIVE Manager
  const { targetId: a } = await c.send('Target.createTarget', { url: MOCK + '/moved/console' });
  const w1 = `${host}/moved/console`;
  const st1 = await statusUntil(inst, s => s.alerts.some(a => a.text === textOf(w1)), 10000);
  check('标题是 LIVE Manager、地址对不上:/status 的 alerts 和日志都有,带地址', !!st1 && logOf(inst).includes(textOf(w1)), st1 && st1.alerts.map(a => a.text));
  check('/status 还是 no_page', st1 && st1.page === 'no_page', st1 && st1.page);
  const sa = await attachTo(c, a);
  await sleep(4500);
  check('只报一次', nOf(logOf(inst), textOf(w1)) === 1);
  check('没有往那个页面上装任何东西', (await ev(c, sa, `({ fsa: !!window.FSA, runs: window.__mockRuns || 0, card: !!document.getElementById('fsa-guide') })`)).fsa === false && (await ev(c, sa, 'window.__mockRuns || 0')) === 0);
  const kk = await waitFor(async () => { const x = await ev(c, sid, CARD, 3000); return x && x.shown && x.text.includes('商品后台无法识别') && x.text.includes(`专用 Chrome 中有页面像是商品后台（LIVE Manager），但地址无法识别，闪购面板未显示。将以下地址发送给开发者：${w1}`) ? x : null; }, 8000, 100);
  check('Partner Center 的卡片上也说了', !!kk, kk && kk.text);
  // 大标题写着 LIVE console
  await c.send('Target.createTarget', { url: MOCK + '/moved/h1' });
  const w2 = `${host}/moved/h1`;
  check('大标题是 LIVE console:也报,换了地址算另一条', !!(await statusUntil(inst, s => s.alerts.some(a => a.text === textOf(w2)), 10000)));
  // 有真的 LIVE Manager 时不看
  await c.send('Target.createTarget', { url: LIVE });
  await statusUntil(inst, s => s.page === 'ok', 10000);
  await c.send('Target.createTarget', { url: MOCK + '/moved/console?other=1' });
  const { targetId: b } = await c.send('Target.createTarget', { url: MOCK + '/moved/console' });
  await sleep(4000);
  check('已经有对得上的 LIVE Manager:不再看,也没有重复报', nOf(logOf(inst), textOf(w1)) === 1, nOf(logOf(inst), textOf(w1)));
  check('对得上的 LIVE Manager 页面自己从来不算「看起来是」(标题就有 LIVE Manager,接管途中也不算)', !logOf(inst).includes(textOf(`${host}/live/dashboard`)));
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-11. 冷启动(闪购助手自己开 Chrome,起始页在命令行上,不知道是哪个标签页):跳转以后打不开要告诉主播(终审 S1)═════════════
await run('coldstart', async () => {
  const FB = MOCK + '/partner/fallback-home';
  const net0 = net.createServer();
  await new Promise(r => net0.listen(0, '127.0.0.1', r));
  const dead = `http://127.0.0.1:${guardPort(net0.address().port)}/x`;
  await new Promise(r => net0.close(r));
  const MSG = '启动页打不开(';
  const cases = [
    ['跳转以后连不上(网络错误)', MOCK + '/redir-to?u=' + encodeURIComponent(dead), true],
    ['跳转以后 HTTP 500', MOCK + '/redir-to?u=' + encodeURIComponent(MOCK + '/err500'), true],
    ['跳转以后好好的', MOCK + '/redir-to?u=' + encodeURIComponent(PARTNER_URL), false],
  ];
  let i = 0;
  for (const [name, url, bad] of cases) {
    const inst = await launch(`coldstart${i++}`, siteArgs(url, ['--fallback-url', FB, '--cdp-proxy', '--proxy-refused', '--cold']));
    instances.push(inst);
    const up = await waitFor(() => logOf(inst).includes('启动专用 Chrome'), 10000, 100);
    // 像正式运行那样:Chrome 自己打开命令行上的起始页(这里由测试来开),跳转完了闪购助手才连上
    const c = await cdpConnect(guardPort(inst.info.cdpPort));
    await c.send('Target.createTarget', { url });
    const landed = await tabAt(inst, p => p.url !== url && p.url !== 'about:blank', 10000);
    c.close();
    await pxy(inst, 'accept');
    const conn = await waitFor(() => logOf(inst).includes('闪购助手已就绪'), 15000, 100);
    check(`${name}:冷启动路径走到了,跳转过(标签页地址不是起始页了),连上了`, !!up && !!landed && !!conn, { up: !!up, landed: landed && landed.url, log: logOf(inst).slice(-200) });
    const st = await statusUntil(inst, s => s.alerts.some(a => a.text.startsWith(MSG)), bad ? 12000 : 10000);
    await sleep(2000);
    const tabs = (await tabsOf(inst)).map(p => p.url);
    if (bad) {
      const a = st && st.alerts.find(x => x.text.startsWith(MSG));
      check(`${name}:告诉主播打不开、手动打开 Partner Center(warn,日志也有)`, !!a && a.level === 'warn' && a.text.replace(/^启动页打不开\([^)]*\)。/, '') === '在专用 Chrome 里手动打开 Partner Center:' + FB && logOf(inst).includes(a.text), st && st.alerts.map(x => x.text));
      check(`${name}:只说了一次,没有自动另开标签页`, !tabs.includes(FB) && nOf(logOf(inst), MSG) === 1, tabs);
      check(`${name}:中文时系统通知是「无法打开启动页」,不带网址`, !!a && JSON.stringify(notesOf(inst).map(n => [n.lang, n.title, n.subtitle, n.text])) === JSON.stringify([['zh', '无法打开启动页', '闪购助手', '在专用 Chrome 中打开 Partner Center。']]), notesOf(inst));
      // 主播照着提示自己开 Partner Center:卡片说打不开,但不说「已打开首页」(什么也没开;复查 F1)
      const c2 = await cdpConnect(guardPort(inst.info.cdpPort));
      const { targetId } = await c2.send('Target.createTarget', { url: PARTNER_URL });
      const sid2 = await attachTo(c2, targetId);
      const k = await waitFor(async () => { const x = await ev(c2, sid2, CARD_PARTS, 3000); return x && x.shown && x.parts.includes('启动页') && x.parts.includes('无法打开') ? x : null; }, 10000, 100);
      check(`${name}:手动开的 Partner Center 上,卡片说打不开、没说已改开首页`, !!k && k.parts.includes('启动页') && k.parts.includes('无法打开') && k.lamp === LAMP.warn && !k.parts.some(p => p.includes('已打开首页') || p.includes('本次已打开')), k && k.parts);
      c2.close();
    } else check(`${name}:不报,也不另开标签页`, !st && !tabs.includes(FB), { st: st && st.alerts.map(x => x.text), tabs });
    await inst.stop();
  }
});

// ═════════════ 0.10-12. 关了专用 Chrome 的最后一个窗口:告诉主播(终审 S3)═════════════
await run('allclosed', async () => {
  const inst = await launch('allclosed', ['--script', MOCK_SCRIPT]);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  const { c } = rp;
  const ALL_CLOSED = '专用 Chrome 的窗口都关了,闪购还在后台。点 Dock 上的 Chrome 图标可以接着用;在 Chrome 里按 ⌘Q 才是退出';
  const pages0 = await tabsOf(inst);
  check('先有两个以上的标签页(LIVE Manager 和起始的空白页)', pages0.length >= 2, pages0.map(p => p.url));
  await c.send('Target.closeTarget', { targetId: pages0.find(p => !p.url.startsWith(LIVE)).id });
  await sleep(5000);
  check('关掉一个、还有别的:不说', !(await inst.status()).alerts.some(a => a.text === ALL_CLOSED));
  for (const p of await tabsOf(inst)) await c.send('Target.closeTarget', { targetId: p.id });
  const st = await statusUntil(inst, s => s.alerts.some(a => a.text === ALL_CLOSED && a.level === 'warn'), 10000);
  check('全都关了:告诉主播怎么接着用、怎么退出(warn,日志也有);闪购助手还在', !!st && logOf(inst).includes(ALL_CLOSED) && alive(inst.info.launcherPid), st && st.alerts.map(a => a.text));
  check('只说一次', nOf(logOf(inst), ALL_CLOSED) === 1);
  check('中文时系统通知是三段的「闪购助手仍在后台运行」', JSON.stringify(notesOf(inst).map(n => [n.lang, n.title, n.subtitle, n.text])) === JSON.stringify([['zh', '闪购助手仍在后台运行', '闪购助手', '点程序坞中的专用 Chrome 图标继续使用。\n在专用 Chrome 中按 ⌘Q 退出。']]), notesOf(inst));
  await c.send('Target.createTarget', { url: LIVE });
  check('再开一个 LIVE Manager:照常接管', !!(await statusUntil(inst, s => s.page === 'ok' && s.page_version, 15000)));
  c.close();
  await inst.stop();
});

// ═════════════ 0.10-13. 重启闪购助手时 /json/list 读不到(Chrome 正忙):不在 LIVE Manager 上面另开起始页(终审 S4)═════════════
await run('liststall', async () => {
  const inst = await launch('liststall', ['--script', MOCK_SCRIPT, '--cdp-proxy']);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了', !!rp);
  if (!rp) return;
  rp.c.close();
  const before = (await tabsOf(inst)).map(p => p.url).sort();
  await pxy(inst, 'stall-list/8000');
  const pid0 = inst.info.launcherPid;
  process.kill(inst.child.pid, 'SIGUSR2');
  const moved = await waitFor(() => { const j = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')); return j.launcherPid !== pid0 ? j.launcherPid : null; }, 20000, 100);
  const said = await waitFor(() => logOf(inst).includes('读不到专用 Chrome 的标签页列表'), 15000, 100);
  await pxy(inst, 'stall-list/0');
  const st = await statusUntil(inst, s => s.page === 'ok' && s.page_version, 15000);
  await sleep(2000);
  const after = (await tabsOf(inst)).map(p => p.url).sort();
  check('列表读不到:记一行,没有另开标签页(LIVE Manager 还在前面)', !!moved && !!said && JSON.stringify(after) === JSON.stringify(before), { before, after, said: !!said });
  check('新的闪购助手照常接管 LIVE Manager', !!st);
  await inst.stop();
});

// ═════════════ 0.11. 切换语言:lang.json、和页面对语言、引导卡片、系统通知 ═════════════
const HAS_CJK = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const langOk = v => !!v && typeof v === 'object' && (v.lang === 'zh' || v.lang === 'en') && Number.isSafeInteger(v.at) && v.at >= 0 && v.at < 2 ** 52;   // 复查 M2:和 launcher 一样
const rawOf = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const langFile = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const seedDir = (name, files = {}) => { const d = path.join(WORK, name); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(d, k), v, { mode: 0o600 }); return d; };
const langLine = (lang, at) => JSON.stringify({ lang, at }) + '\n';
// 卡片上每个元素自己的字(按顺序),加上开关的 aria-label、哪个是选中的、闪购助手写给卡片的 data-s
// 最后是开关。「详情」里的三步一直在页面里,收起时藏着
const ZH_PARTS = ['闪购助手', '已打开', '✕', '在达人列表中点 Enter LIVE Manager', '详情', '1. 未登录时，先登录 TikTok。', '2. 在达人列表（Creator）中找到本场达人，点 Enter LIVE Manager。', '3. 进入 LIVE console 后，闪购面板自动显示。', '设为启动页', '中文', '|', 'EN'];
const EN_PARTS = ['Flash Sale Helper', 'Open', '✕', 'Click Enter LIVE Manager in the creator list', 'Details', '1. Sign in to TikTok if you aren’t signed in.', '2. Find this stream’s creator in the creator list (Creator) and click Enter LIVE Manager.', '3. The Flash Sale panel appears in the LIVE console.', 'Set as Start Page', '中文', '|', 'EN'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 人真的点卡片上的语言开关(isTrusted)
const langClick = async (c, sid, code) => {
  const r = await ev(c, sid, `(() => { const q = document.getElementById('fsa-guide').shadowRoot.querySelector('button[data-lang=${code}]').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 }, sid);
};
const swapL = async (inst, n) => {   // 模拟换 launcher(热更新):Chrome 不动,新的 launcher 重新读 lang.json
  const old = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')).launcherPid;
  process.kill(inst.child.pid, 'SIGUSR2');
  return waitFor(() => { const x = JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')); return x.launcherPid !== old && x.launcherSwaps === n ? x : null; }, 15000, 100);
};
const noteRows = inst => notesOf(inst).map(n => [n.lang, n.title, n.subtitle, n.text]);

// 0.11-1. lang.json:读(没有、写坏了、不对 = 中文,文件不动)、写(紧凑 JSON、600、先写临时文件再改名,一直读也读不到半截的),settings.json 不碰
await run('langfile', async () => {
  const cases = [
    ['没有文件', null, 'zh', null],
    ['写坏了的文件', '{oops', 'zh', /语言文件读不了/],
    ['不认识的语言', '{"lang":"fr","at":5}', 'zh', /语言文件内容不对/],
    ['at 不是数字', '{"lang":"en","at":"5"}', 'zh', /语言文件内容不对/],
    ['at 是负数', '{"lang":"en","at":-1}', 'zh', /语言文件内容不对/],
    ['不是对象', '["en"]', 'zh', /语言文件内容不对/],
    ['英文', langLine('en', 1700000000000), 'en', null],
    ['中文', langLine('zh', 1700000000000), 'zh', null],
  ];
  let i = 0;
  for (const [name, seed, want, logRe] of cases) {
    const nm = `langfile${i++}`;
    seedDir(nm, seed == null ? {} : { 'lang.json': seed });
    const inst = await launch(nm, siteArgs());
    instances.push(inst);
    const t = await tabAt(inst, p => p.url === PARTNER_URL);
    let k = null;
    if (t) { const c = await cdpConnect(guardPort(inst.info.cdpPort)); const sid = await attachTo(c, t.id); k = await waitFor(async () => { const x = await ev(c, sid, CARD_PARTS, 3000); return x && x.shown && x.ds ? x : null; }, 10000, 100); c.close(); }
    const lg = logOf(inst), lf = path.join(inst.dir, 'lang.json');
    check(`${name}:按${want === 'en' ? '英文' : '中文'}(卡片)`, !!k && k.ds.lang === want && same(k.parts, want === 'en' ? EN_PARTS : ZH_PARTS), k);
    // §8 以后:没有文件时 launcher 写一次默认的 {"lang":"zh","at":1}(测试包装先起了 Chrome,配置目录已经在 = 用过的电脑,不看系统语言)
    check(seed == null ? `${name}:没有报错;按 §8 写了一次默认的 {"lang":"zh","at":1}(用过的电脑),运行日志记一行` : `${name}:${logRe ? '运行日志记了一行' : '没有报错'},文件没被改`, (logRe ? logRe.test(lg) : !/语言文件/.test(lg)) && (seed == null ? rawOf(lf) === langLine('zh', 1) && mode(lf) === '600' && nOf(lg, '语言:还没选过,这台电脑以前用过闪购,按中文') === 1 : fs.readFileSync(lf, 'utf8') === seed), { log: lg.slice(-300), file: rawOf(lf) });
    await inst.stop();
  }
  // 写
  const sSeed = JSON.stringify({ start_url: PARTNER_URL }, null, 2) + '\n';
  const dir = seedDir('langfile-w', { 'lang.json': langLine('zh', 1000), 'settings.json': sSeed });
  const lf = path.join(dir, 'lang.json'), sf = path.join(dir, 'settings.json'), sSt = fs.statSync(sf);
  const inst = await launch('langfile-w', siteArgs());
  instances.push(inst);
  const t = await tabAt(inst, p => p.url === PARTNER_URL);
  check('启动页开了', !!t);
  if (!t) return;
  const c = await cdpConnect(guardPort(inst.info.cdpPort));
  const sid = await attachTo(c, t.id);
  await c.send('Runtime.enable', {}, sid);
  await waitFor(async () => { const x = await ev(c, sid, CARD_PARTS, 3000); return x && x.shown && x.ds; }, 10000, 100);
  // 先给 lang.json 再链一个名字:改名替换(原子写)以后,那个名字还指着旧的内容;直接往文件里写的话两个名字会一起变
  fs.linkSync(lf, path.join(dir, 'lang-old.link'));
  const ino0 = fs.statSync(lf).ino;
  // 换的时候一直读:读到的每一次都是完整、合规的 JSON,文件一直在
  let reads = 0;
  const bad = [];
  const poll = setInterval(() => { for (let j = 0; j < 5; j++) { try { const x = fs.readFileSync(lf, 'utf8'); reads++; let v = null; try { v = JSON.parse(x); } catch {} if (!langOk(v)) bad.push(x); } catch (e) { bad.push(e.code); } } }, 2);
  const ats = [];
  for (const code of ['en', 'zh', 'en', 'zh', 'en']) {
    const t0 = Date.now();
    await langClick(c, sid, code);
    const v = await waitFor(() => { const j = langFile(lf); return j && j.lang === code ? j : null; }, 6000, 30);
    ats.push(v && v.at >= t0 && v.at <= Date.now() ? v.at : null);
    await waitFor(async () => { const x = await ev(c, sid, CARD_PARTS, 3000); return x && x.ds && x.ds.lang === code && x.pressed.includes(code + ':true'); }, 5000, 100);   // 后台小改合集:等卡片真的重画了再点下一下(点太快第二下会按「还没重画」的旧语言算)
  }
  clearInterval(poll);
  check('卡片上换了 5 次:每次都存下了,at 是点的时候、一次比一次新', ats.every(Boolean) && ats.every((a, j) => !j || a > ats[j - 1]), ats);
  check(`一直读(${reads} 次):从来没读到半截的或者读不到`, reads > 100 && bad.length === 0, bad.slice(0, 5));
  const last = fs.readFileSync(lf, 'utf8');
  check('内容是紧凑的 JSON {"lang":"en","at":…}(.app 的启动脚本靠它认英文),权限 600,没有留下临时文件', last === langLine('en', ats[4]) && mode(lf) === '600' && !fs.readdirSync(dir).some(f => f.endsWith('.tmp')), { last, files: fs.readdirSync(dir) });
  check('是改名替换的(新的 inode;另一个名字还是旧的内容)', fs.statSync(lf).ino !== ino0 && fs.readFileSync(path.join(dir, 'lang-old.link'), 'utf8') === langLine('zh', 1000));
  check('settings.json 没被碰(内容、修改时间、inode 都没变)', fs.readFileSync(sf, 'utf8') === sSeed && fs.statSync(sf).mtimeMs === sSt.mtimeMs && fs.statSync(sf).ino === sSt.ino);
  check('运行日志每换一次一行(中文)', nOf(logOf(inst), '语言换成 English(引导卡片)') === 3 && nOf(logOf(inst), '语言换成 中文(引导卡片)') === 2, logOf(inst).split('\n').filter(l => l.includes('语言')));
  c.close();
  await inst.stop();
});

// 0.11-2. 和页面对语言(模拟页面脚本 0.11:FSA.lang / FSA.setLang):页面新 → 跟页面;闪购助手新 → 调一次 FSA.setLang;/status 不变
await run('langsync', async () => {
  seedDir('langsync');
  const inst = await launch('langsync', ['--script', MOCK_LANG_SCRIPT]);
  instances.push(inst);
  const lf = inst.info.lang;
  const rp = await readyPage(inst);
  check('起来了(模拟页面脚本 0.11)', !!rp && rp.st.page_version === '0.11.0-mock', rp && rp.st);
  if (!rp) return;
  const { c, sid } = rp;
  const calls = async () => JSON.parse(await ev(c, sid, 'JSON.stringify(window.__setLangCalls || [])', 3000));
  await sleep(4500);
  // §8 以后:两边都没选过时 launcher 写一次默认的 {zh, 1}(用过的电脑),1 比页面的 0 新,所以调一次 FSA.setLang('zh', 1),之后就一样了
  const langLines = () => logOf(inst).split('\n').filter(l => /语言/.test(l));
  check('两边都没设过:按 §8 写一次默认的 lang.json {zh, 1},调一次 FSA.setLang("zh", 1) 页面跟上,运行日志只有这两行', rawOf(lf) === langLine('zh', 1) && same(await calls(), [['zh', 1]]) && same(await ev(c, sid, 'FSA.lang()'), { lang: 'zh', at: 1 }) && langLines().length === 2 && nOf(logOf(inst), '语言:还没选过,这台电脑以前用过闪购') === 1 && nOf(logOf(inst), '语言:页面已换成 zh') === 1, { calls: await calls(), file: rawOf(lf), log: langLines() });
  const n0 = (await calls()).length;
  const st0 = await inst.status();
  // 页面 → 闪购助手
  const tP = await ev(c, sid, `FSA.setLang('en', Date.now()).at`);
  const got = await waitFor(() => { const j = langFile(lf); return j && j.lang === 'en' && j.at === tP ? j : null; }, 6000, 100);
  check('页面上换成英文:闪购助手几秒内跟上,存进 lang.json(at 就是页面的)', !!got, fs.existsSync(lf) && fs.readFileSync(lf, 'utf8'));
  check('lang.json:紧凑 JSON、权限 600、没有留下临时文件;settings.json 没出现', fs.existsSync(lf) && fs.readFileSync(lf, 'utf8') === langLine('en', tP) && mode(lf) === '600' && !fs.readdirSync(inst.dir).some(f => f.endsWith('.tmp')) && !fs.existsSync(inst.info.settings));
  await sleep(4500);
  check('跟着页面换的:不回头调页面的 setLang(只有测试自己调的那一次)', (await calls()).length === n0 + 1, await calls());
  // 英文时 /status 原样:页面日志里的中文、闪购助手自己的提示、接口回的
  const MSG = '❌ Stanley Quencher H2.0 FlowStat…: 点了 Set up,平台提示设置失败:「Failed internal error」(连续失败 2 次)';
  await ev(c, sid, `FSA.state.log.push({ t: '', at: Date.now(), msg: ${JSON.stringify(MSG)} }), 1`);
  const stE = await statusUntil(inst, s => s.alerts.some(a => a.text === MSG), 8000);
  check('英文时 /status 的 alerts:页面日志的中文原样(warn)', !!stE && stE.alerts.find(a => a.text === MSG).level === 'warn', stE && stE.alerts);
  const rR = await ctlR(inst, 'resume', 'tlt', 'lang-1');
  const OWN = '🖥 中控请求继续,没有执行:not_running(request_id=lang-1)';
  const stO = await statusUntil(inst, s => s.alerts.some(a => a.text === OWN && a.level === 'info'), 6000);
  check('英文时闪购助手自己的提示照旧是中文,接口回的也一样(409 not_running)', rR.status === 409 && same(rR.json, { ok: false, error: 'not_running' }) && !!stO, { r: rR.json, alerts: stO && stO.alerts.map(a => a.text) });
  check('英文时 /status 的字段和中文时一样', !!stO && same(Object.keys(st0).sort(), Object.keys(stO).sort()) && stO.alerts.every(a => same(Object.keys(a).sort(), ['at', 'level', 'text'])), stO && Object.keys(stO));
  check('英文时控制记录照旧', controlEntries(inst).some(e => e.kind === 'request' && e.action === 'resume' && e.request_id === 'lang-1' && e.result === 'not_running' && e.http === 409));
  // 闪购助手 → 页面:lang.json 比页面新(卡片上换的,或者换 launcher 时读到的)
  const T2 = Date.now();
  fs.writeFileSync(lf, langLine('zh', T2), { mode: 0o600 });
  check('换 launcher', !!(await swapL(inst, 1)));
  const pz = await waitFor(async () => { const v = await ev(c, sid, 'FSA.lang()', 3000); return v.lang === 'zh' && v.at === T2 ? v : null; }, 10000, 150);
  check('lang.json 比页面新:闪购助手调 FSA.setLang(lang, at),用的就是文件里的,页面换了', !!pz && same((await calls()).slice(n0 + 1), [['zh', T2]]), await calls());
  await sleep(6000);
  check('每换一次只调一次(过了几轮读状态也没再调),lang.json 没被改', (await calls()).length === n0 + 2 && fs.readFileSync(lf, 'utf8') === langLine('zh', T2), await calls());
  // 页面不认(setLang 什么都不换):只调一次,不一直调,不刷日志
  await ev(c, sid, `localStorage.setItem('mock.langRefuse', '1'), 1`);
  const T3 = Date.now();
  fs.writeFileSync(lf, langLine('en', T3), { mode: 0o600 });
  check('再换 launcher', !!(await swapL(inst, 2)));
  await waitFor(async () => (await calls()).length >= n0 + 3, 10000, 150);
  await sleep(7000);
  check('页面不换:闪购助手只调了一次,没有一直调,日志只记一行', (await calls()).length === n0 + 3 && (await ev(c, sid, 'FSA.lang().lang')) === 'zh' && nOf(logOf(inst), '语言:页面没有换成 en') === 1, { calls: await calls(), log: logOf(inst).split('\n').filter(l => l.includes('语言')) });
  // 页面上又换了(at 更新):闪购助手跟页面
  await ev(c, sid, `localStorage.removeItem('mock.langRefuse'), 1`);
  const T4 = await ev(c, sid, `FSA.setLang('zh', Date.now()).at`);
  check('页面上又换了(比 lang.json 新):闪购助手跟页面', T4 > T3 && !!(await waitFor(() => { const j = langFile(lf); return j && j.lang === 'zh' && j.at === T4; }, 6000, 100)), langFile(lf));
  check('全程没有运行时出错', !/内部出错/.test(logOf(inst)));
  c.close();
  await inst.stop();
});

// 0.11-3. 0.10 的页面脚本(没有 FSA.lang / FSA.setLang):什么都不做,不出错,不刷日志
await run('langold', async () => {
  const seed = langLine('en', Date.now());
  seedDir('langold', { 'lang.json': seed });
  const inst = await launch('langold', ['--script', MOCK_SCRIPT]);
  instances.push(inst);
  const rp = await readyPage(inst);
  check('0.10 的页面脚本照常接管,/status ok', !!rp && rp.st.page_version === '0.10.0-mock');
  if (!rp) return;
  const { c, sid } = rp;
  const u0 = (await inst.status()).updated_at;
  await sleep(7000);
  const st = await inst.status();
  check('过了几轮读状态:/status 照常更新', st.page === 'ok' && st.updated_at !== u0, st);
  check('没有出错,运行日志里没有关于语言的(不刷日志)', !/语言|内部出错/.test(logOf(inst)), logOf(inst).split('\n').filter(l => /语言|内部出错/.test(l)));
  check('lang.json 没被改,页面里也没多出东西', fs.readFileSync(inst.info.lang, 'utf8') === seed && (await ev(c, sid, `typeof FSA.setLang === 'undefined' && localStorage.getItem('fsa.lang') === null`)) === true);
  c.close();
  await inst.stop();
});

// 0.11-4. 真的页面脚本(0.11):两个方向都通;app_version 就是脚本的 VERSION
await run('langreal', async () => {
  const src = fs.readFileSync(SCRIPT, 'utf8');
  const ver = (src.match(/const VERSION = '([^']+)'/) || [])[1];
  if (!/setLang: \(lang, at\) =>/.test(src)) { info(`页面脚本 ${ver} 没有 FSA.setLang(不是 0.11 的),这一组跳过`); return; }
  seedDir('langreal');
  const inst = await launch('langreal');
  instances.push(inst);
  const lf = inst.info.lang;
  const rp = await readyPage(inst);
  check(`真的页面脚本装上了;app_version、page_version 都是脚本的 VERSION(${ver})`, !!rp && rp.st.page_version === ver && rp.st.app_version === ver, rp && { app: rp.st.app_version, page: rp.st.page_version });
  if (!rp) return;
  const { c, sid } = rp;
  await sleep(4500);
  check('都没设过:按 §8 写了默认的 lang.json {zh, 1}(用过的电脑),真的页面脚本跟上 {zh, 1}', rawOf(lf) === langLine('zh', 1) && same(await ev(c, sid, 'FSA.lang()'), { lang: 'zh', at: 1 }), { file: rawOf(lf), page: await ev(c, sid, 'FSA.lang()') });
  const st0 = await inst.status();
  const tP = await ev(c, sid, `FSA.setLang('en', Date.now()).at`);
  check('页面上换成英文:闪购助手跟上', !!(await waitFor(() => { const j = langFile(lf); return j && j.lang === 'en' && j.at === tP; }, 6000, 100)), langFile(lf));
  const rR = await ctlR(inst, 'resume', 'tlt', 'lang-real');
  const stE = await statusUntil(inst, s => s.alerts.some(a => a.text.includes('(request_id=lang-real)')), 6000);
  const pageLog = await ev(c, sid, 'FSA.state.log.map(e => e.msg)');
  const own = stE && stE.alerts.filter(a => a.text.includes('(request_id=lang-real)'));
  check('英文时 /status 的字段一样;请求的提示是中文;页面的提示就是页面日志里的(中文)', !!stE && same(Object.keys(st0).sort(), Object.keys(stE).sort()) && own.every(a => HAS_CJK.test(a.text)) && stE.alerts.filter(a => !a.text.includes('lang-real')).every(a => pageLog.includes(a.text) || /^(🖥|和专用|已重新)/.test(a.text)), { r: rR.json, alerts: stE && stE.alerts.map(a => a.text) });
  info('面板根上的 class:', await ev(c, sid, `(() => { const h = [...document.body.children].find(e => e.shadowRoot && e.shadowRoot.querySelector('#run')); const b = h && h.shadowRoot.querySelector('.box'); return b ? b.className : null; })()`));
  const T2 = Date.now();
  fs.writeFileSync(lf, langLine('zh', T2), { mode: 0o600 });
  check('换 launcher', !!(await swapL(inst, 1)));
  check('lang.json 比页面新:页面换回中文,at 就是文件里的', !!(await waitFor(async () => same(await ev(c, sid, 'FSA.lang()', 3000), { lang: 'zh', at: T2 }), 10000, 150)), await ev(c, sid, 'FSA.lang()'));
  await sleep(4000);
  check('lang.json 没被改,全程没有运行时出错', fs.readFileSync(lf, 'utf8') === langLine('zh', T2) && !/内部出错/.test(logOf(inst)));
  c.close();
  await inst.stop();
});

// 0.11-5. 引导卡片:两种语言的字、「中文 | EN」开关(只认人真的点)、换了以后存下、写回卡片、页面跟上;settings.json 不碰
await run('langcard', async () => {
  const sSeed = JSON.stringify({ start_url: PARTNER_URL }, null, 2) + '\n';
  const dir = seedDir('langcard', { 'settings.json': sSeed });
  const sf = path.join(dir, 'settings.json'), sSt = fs.statSync(sf);
  const inst = await launch('langcard', siteArgs(PARTNER_URL, ['--script', MOCK_LANG_SCRIPT]));
  instances.push(inst);
  const lf = inst.info.lang;
  const t0 = await tabAt(inst, p => p.url === PARTNER_URL);
  check('启动页开了(settings.json 里的)', !!t0);
  if (!t0) return;
  const c = await cdpConnect(guardPort(inst.info.cdpPort));
  const sid = await attachTo(c, t0.id);
  await c.send('Runtime.enable', {}, sid);
  const card = () => ev(c, sid, CARD_PARTS, 3000);
  const cardIs = (fn, ms = 8000) => waitFor(async () => { const x = await card(); return x && x.shown && fn(x) ? x : null; }, ms, 100);
  const go = async u => { await c.send('Page.navigate', { url: u }, sid); await waitFor(async () => (await ev(c, sid, 'location.href', 3000)) === u, 8000, 50); };
  const kz = await cardIs(x => !!x.ds);
  check('中文:卡片上的字逐字对得上,有「中文 | EN」开关(中文选中,aria-label「语言」)', !!kz && same(kz.parts, ZH_PARTS) && kz.aria === '语言' && kz.pressed.join() === 'zh:true,en:false' && kz.ds.lang === 'zh', kz);
  check('标题圆点是绿的;三步默认收着(aria-expanded 是 false,量出来不显示),读屏名「详情：闪购助手」', !!kz && kz.lamp === LAMP.on && kz.more === '详情,详情：闪购助手,false,true,none', kz);
  check('中文:✕ 的读屏名「关闭」', !!kz && kz.close === '关闭', kz);
  await realClick(c, sid, '详情');
  const ko = await cardIs(x => /,true,false,block$/.test(x.more), 3000);
  check('点「详情」:展开,按钮的字和读屏名不变,不抢焦点', !!ko && ko.more === '详情,详情：闪购助手,true,false,block' && same(ko.parts, ZH_PARTS) && (await ev(c, sid, 'document.activeElement === document.body')) === true, ko);
  await ev(c, sid, `history.replaceState({}, '', location.href), document.body.appendChild(Object.assign(document.createElement('button'), { id: 'tmpbtn', textContent: 'Enter LIVE Manager' })), 1`);
  const kre = await cardIs(x => x.parts.includes('点此页面中的 Enter LIVE Manager'), 4000);
  check('卡片重画以后还展开着', !!kre && kre.more === '详情,详情：闪购助手,true,false,block', kre);
  await ev(c, sid, `document.getElementById('tmpbtn').remove(), 1`);
  await cardIs(x => same(x.parts, ZH_PARTS), 4000);
  await realClick(c, sid, '详情');
  check('再点一次:收起', !!(await cardIs(x => x.more === '详情,详情：闪购助手,false,true,none', 3000)));
  // 不是人点的不算
  await ev(c, sid, `document.getElementById('fsa-guide').shadowRoot.querySelector('button[data-lang=en]').click(), 1`);
  await ev(c, sid, `document.getElementById('fsa-guide').setAttribute('data-lang-req', 'en'), 1`);
  await sleep(3000);
  await ev(c, sid, `document.getElementById('fsa-guide').setAttribute('data-lang-req', '0123456789abcdef01234567:en'), 1`);
  await sleep(3500);
  const kf = await card();
  check('页面脚本调开关的 .click()、自己写 data-lang-req(没有 GUIDE_NONCE、猜错的):都不算,还是中文,lang.json 还是 §8 默认的 {zh, 1}', rawOf(lf) === langLine('zh', 1) && !!kf && kf.ds.lang === 'zh' && same(kf.parts, ZH_PARTS), { kf, file: rawOf(lf) });
  // 人真的点 EN
  const tc = Date.now();
  await langClick(c, sid, 'en');
  const ke = await cardIs(x => same(x.parts, EN_PARTS), 3000);
  check('人点了 EN:卡片马上换成英文(不等闪购助手写回来)', !!ke, await card());
  const fe = await waitFor(() => { const j = langFile(lf); return j && j.lang === 'en' ? j : null; }, 5000, 50);
  check('闪购助手存下 {lang: en, at: 点的时候}(比默认的 at 1 新,人点的赢),权限 600', !!fe && fe.at >= tc && fe.at > 1 && fe.at <= Date.now() && mode(lf) === '600', fe);
  const kd = await cardIs(x => x.ds.lang === 'en', 5000);
  check('闪购助手马上写回卡片(data-s 的 lang 是 en):EN 选中,aria-label「Language」', !!kd && kd.pressed.join() === 'zh:false,en:true' && kd.aria === 'Language' && same(kd.parts, EN_PARTS), kd);
  check('英文:✕ 的读屏名「Close」', !!kd && kd.close === 'Close', kd);
  check('英文卡片上除了开关上的「中文」没有中文字', !!kd && kd.parts.every(p => p === '中文' || !HAS_CJK.test(p)), kd && kd.parts);
  check('运行日志记一行(中文)', nOf(logOf(inst), '语言换成 English(引导卡片)') === 1);
  // 页面通过对语言跟上
  const { targetId: lt } = await c.send('Target.createTarget', { url: LIVE });
  const sl = await attachTo(c, lt);
  await c.send('Runtime.enable', {}, sl);
  await fsaUp(c, sl);
  check('打开 LIVE Manager:页面跟上(闪购助手调了 FSA.setLang,at 一样)', !!(await waitFor(async () => same(await ev(c, sl, 'FSA.lang()', 3000), { lang: 'en', at: fe.at }), 8000, 150)), await ev(c, sl, 'FSA.lang()'));
  check('有带脚本的 LIVE Manager:卡片照旧收起', !!(await waitFor(async () => { const x = await card(); return x && !x.shown; }, 8000, 100)));
  await c.send('Target.closeTarget', { targetId: lt });
  check('LIVE Manager 关了:卡片回来,还是英文', !!(await cardIs(x => x.ds.lang === 'en' && same(x.parts, EN_PARTS), 8000)));
  // 换回中文
  const tz = Date.now();
  await langClick(c, sid, 'zh');
  const kz2 = await cardIs(x => x.ds.lang === 'zh' && same(x.parts, ZH_PARTS), 6000);
  const fz = langFile(lf);
  check('点「中文」:换回中文,卡片上的字又逐字是中文那一套,lang.json {zh, 点的时候}', !!kz2 && !!fz && fz.lang === 'zh' && fz.at >= tz && fz.at > fe.at, { kz2, fz });
  await langClick(c, sid, 'zh');
  await sleep(3000);
  check('点已经选中的那个:什么都不做', fs.readFileSync(lf, 'utf8') === langLine('zh', fz.at));
  const { targetId: lt2 } = await c.send('Target.createTarget', { url: LIVE });
  const sl2 = await attachTo(c, lt2);
  await c.send('Runtime.enable', {}, sl2);
  await fsaUp(c, sl2);
  check('再打开 LIVE Manager:页面也换回中文', !!(await waitFor(async () => same(await ev(c, sl2, 'FSA.lang()', 3000), { lang: 'zh', at: fz.at }), 8000, 150)), await ev(c, sl2, 'FSA.lang()'));
  await c.send('Target.closeTarget', { targetId: lt2 });
  check('换来换去,settings.json 一直没被碰(内容、修改时间、inode 都没变)', fs.readFileSync(sf, 'utf8') === sSeed && fs.statSync(sf).mtimeMs === sSt.mtimeMs && fs.statSync(sf).ino === sSt.ino);
  // 英文时卡片上的其他几句
  await cardIs(x => x.ds.lang === 'zh', 8000);
  await langClick(c, sid, 'en');
  await cardIs(x => x.ds.lang === 'en', 6000);
  await go(MOCK + '/partner/creators?btn=1');
  check('英文:「点此页面中的 Enter LIVE Manager」', !!(await cardIs(x => x.parts.includes('Click Enter LIVE Manager on this page'))), await card());
  await go(MOCK + '/partner/en-saved');
  await cardIs(x => x.ds.lang === 'en');
  await realClick(c, sid, 'Set as Start Page');
  check('英文:设为启动页以后的确认', !!(await cardIs(x => x.parts.includes('Start page set'), 6000)) && JSON.parse(fs.readFileSync(sf, 'utf8')).start_url === MOCK + '/partner/en-saved', await card());
  await go(MOCK + '/partner/bad/page');
  await cardIs(x => x.ds.lang === 'en');
  await realClick(c, sid, 'Set as Start Page');
  check('英文:不能设为启动页', !!(await cardIs(x => x.parts.includes('Couldn’t set as start page'), 6000)), await card());
  const w1 = `${new URL(MOCK).host}/moved/console`;
  const { targetId: lk } = await c.send('Target.createTarget', { url: MOCK + '/moved/console' });
  const kl = await cardIs(x => ['LIVE Manager', 'Not recognized', 'A page in the dedicated Chrome looks like LIVE Manager, but its address isn’t recognized, so the Flash Sale panel isn’t shown.', 'Send this address to the developer:', w1].every(p => x.parts.includes(p)) && x.lamp === LAMP.fail, 12000);
  check('英文:「看起来是 LIVE Manager」那句', !!kl, await card());
  const stL = await inst.status();
  check('/status 的 alerts 里那句还是中文', stL.alerts.some(a => a.text === `有个页面像是 LIVE Manager,但闪购认不出它的地址,面板没有装上去。请把地址发给开发者:${w1}` && a.level === 'warn'), stL.alerts.map(a => a.text));
  const kAll = await card();
  check('英文卡片上(带警告、确认)除了开关上的「中文」没有中文字', !!kAll && kAll.parts.every(p => p === '中文' || !HAS_CJK.test(p)), kAll && kAll.parts);
  await c.send('Target.closeTarget', { targetId: lk });
  check('全程没有运行时出错', !/内部出错/.test(logOf(inst)));
  c.close();
  await inst.stop();
  // 启动页打不开、已改开首页:英文
  const FB = MOCK + '/partner/fallback-home';
  seedDir('langcard-fail', { 'lang.json': langLine('en', Date.now()) });
  const fi = await launch('langcard-fail', siteArgs(MOCK + '/err500', ['--fallback-url', FB]));
  instances.push(fi);
  const tf = await tabAt(fi, p => p.url === FB, 15000);
  if (tf) {
    const c2 = await cdpConnect(guardPort(fi.info.cdpPort));
    const s2 = await attachTo(c2, tf.id);
    const k = await waitFor(async () => { const x = await ev(c2, s2, CARD_PARTS, 3000); return x && x.shown && ['Start page', 'Home page opened', 'The start page couldn’t be opened, so the Partner Center home page was opened this time.', 'The start page setting wasn’t changed.'].every(p => x.parts.includes(p)) && x.lamp === LAMP.warn ? x : null; }, 8000, 100);
    check('英文:启动页打不开、已改开首页', !!k, await ev(c2, s2, CARD_PARTS, 3000));
    c2.close();
  } else check('英文:启动页打不开、已改开首页', false, (await tabsOf(fi)).map(p => p.url));
  check('这时 /status 的 alerts 里还是中文', !!(await statusUntil(fi, s => s.alerts.some(a => a.text === '启动页打不开,已改开 Partner Center 首页'), 5000)));
  await fi.stop();
});

// 0.11-6. 系统通知跟着语言走(标题和文字);/status 的 alerts 不变。测试模式下不弹,记进 notify.log(FSA_NOTIFY_FILE)
await run('langnotify', async () => {
  // 直接跑(假 HOME;脚本不存在 / Chrome.app 不存在:不会起 Chrome)
  const g = path.join(WORK, 'langnotify'), fake = path.join(g, 'fakehome');
  fs.rmSync(g, { recursive: true, force: true });
  fs.mkdirSync(fake, { recursive: true });
  const p1 = guardPort(20000 + Math.floor(Math.random() * 20000)), p2 = guardPort(p1 + 1);
  const envOf = (tag, lang, extra = {}) => {
    const d = path.join(g, tag);
    fs.mkdirSync(d, { recursive: true });
    if (lang) fs.writeFileSync(path.join(d, 'lang.json'), langLine(lang, Date.now()), { mode: 0o600 });
    return { PATH: process.env.PATH, HOME: fake, TMPDIR: process.env.TMPDIR || '/tmp', FSA_TEST: '1', FSA_URL: LIVE, FSA_MATCH: MATCH, FSA_PORT: String(p1), FSA_STATUS_PORT: String(p2),
      FSA_PROFILE: path.join(d, 'profile'), FSA_SCRIPT: path.join(d, 'no-such-script.user.js'), FSA_TOKEN_FILE: path.join(d, 'token'), FSA_LOG: path.join(d, 'launcher.log'), FSA_CONTROL_LOG: path.join(d, 'control.log'),
      FSA_CLICK_LOG: path.join(d, 'click.log'), FSA_SETTINGS: path.join(d, 'settings.json'), FSA_LANG_FILE: path.join(d, 'lang.json'), FSA_NOTIFY_FILE: path.join(d, 'notify.log'), FSA_NO_CAFFEINATE: '1',
      FSA_CHROME: path.join(fake, 'no-such-chrome.app'), ...extra };
  };
  const runL = env => spawnSync(process.execPath, [LAUNCHER], { env, encoding: 'utf8', timeout: 20000 });
  const rows = env => jsonLines(env.FSA_NOTIFY_FILE).map(n => [n.lang, n.title, n.subtitle, n.text]);
  const logIn = env => { try { return fs.readFileSync(env.FSA_LOG, 'utf8'); } catch { return ''; } };
  const e1 = envOf('zh-noscript', null), r1 = runL(e1);
  check('中文、找不到脚本文件:通知是「无法打开闪购助手」、不带路径;运行日志还是原句', r1.status === 1 && same(rows(e1), [['zh', '无法打开闪购助手', '闪购助手', '程序文件不完整。重新下载完整项目。']]) && logIn(e1).includes(`出错:找不到脚本文件:${e1.FSA_SCRIPT}`), { st: r1.status, n: rows(e1) });
  const e2 = envOf('en-noscript', 'en'), r2 = runL(e2);
  check('英文、找不到脚本文件:通知是英文、不带路径;运行日志照旧中文(带路径)', r2.status === 1 && same(rows(e2), [['en', 'Couldn’t open Flash Sale Helper', 'Flash Sale Helper', 'App files are incomplete. Download a fresh copy of the complete project.']]) && logIn(e2).includes(`出错:找不到脚本文件:${e2.FSA_SCRIPT}`), { st: r2.status, n: rows(e2) });
  const e3 = envOf('zh-nochrome', null, { FSA_SCRIPT: MOCK_SCRIPT }), r3 = runL(e3);
  check('中文、没有 Google Chrome:通知是「未找到 Google Chrome」', r3.status === 1 && same(rows(e3), [['zh', '未找到 Google Chrome', '闪购助手', '将 Google Chrome 安装到「应用程序」文件夹后重试。']]), { st: r3.status, n: rows(e3), log: logIn(e3).slice(-200) });
  const e4 = envOf('en-nochrome', 'en', { FSA_SCRIPT: MOCK_SCRIPT }), r4 = runL(e4);
  check('英文、没有 Google Chrome:通知是英文', r4.status === 1 && same(rows(e4), [['en', 'Google Chrome not found', 'Flash Sale Helper', 'Install Google Chrome in the Applications folder, then try again.']]) && logIn(e4).includes('出错:没有找到 Google Chrome'), { st: r4.status, n: rows(e4) });
  check('不设 FSA_NOTIFY_FILE:和以前一样什么都不记', (() => { const e5 = envOf('none', 'en'); delete e5.FSA_NOTIFY_FILE; const r5 = runL(e5); return r5.status === 1 && !fs.existsSync(path.join(g, 'none', 'notify.log')); })());
  // 连不上专用 Chrome(15 秒后):英文
  const NO_PORT = '闪购连不上专用 Chrome。在专用 Chrome 里按 ⌘Q 退出,等十几秒,再打开闪购助手';
  seedDir('langnoport', { 'lang.json': langLine('en', Date.now()) });
  const b = await launch('langnoport', ['--script', MOCK_SCRIPT, '--cdp-proxy', '--proxy-refused', '--no-chrome-app']);
  instances.push(b);
  const nb = await waitFor(() => noteRows(b).length ? noteRows(b) : null, 25000, 200);
  await sleep(1000);
  check('英文、连不上专用 Chrome:系统通知是英文,只弹一次', !!nb && same(noteRows(b), [['en', 'Couldn’t connect to the dedicated Chrome', 'Flash Sale Helper', 'Press ⌘Q in the dedicated Chrome, then open Flash Sale Helper again after about 15 seconds.\nIf its windows are closed, click its Dock icon first.']]), noteRows(b));
  const sb = await b.status();
  check('这时 /status 的 alerts 里还是那句中文(warn)', !!sb && sb.alerts.some(a => a.text === NO_PORT && a.level === 'warn'), sb && sb.alerts);
  await b.stop();
  // 运行中在页面上换成英文,之后窗口都关了:通知按换了以后的语言
  const ALL_CLOSED = '专用 Chrome 的窗口都关了,闪购还在后台。点 Dock 上的 Chrome 图标可以接着用;在 Chrome 里按 ⌘Q 才是退出';
  seedDir('langclosed');
  const ic = await launch('langclosed', ['--script', MOCK_LANG_SCRIPT]);
  instances.push(ic);
  const rp = await readyPage(ic);
  check('起来了', !!rp);
  if (rp) {
    const tP = await ev(rp.c, rp.sid, `FSA.setLang('en', Date.now()).at`);
    check('页面上换成英文,闪购助手跟上', !!(await waitFor(() => { const j = langFile(ic.info.lang); return j && j.lang === 'en' && j.at === tP; }, 6000, 100)));
    for (const p of await tabsOf(ic)) await rp.c.send('Target.closeTarget', { targetId: p.id });
    const nc = await waitFor(() => noteRows(ic).length ? noteRows(ic) : null, 10000, 200);
    check('窗口都关了:系统通知是英文', !!nc && same(nc, [['en', 'Flash Sale Helper is still running', 'Flash Sale Helper', 'Click the dedicated Chrome in the Dock to continue.\nPress ⌘Q in it to quit.']]), noteRows(ic));
    check('/status 的 alerts 里还是那句中文(warn)', !!(await statusUntil(ic, s => s.alerts.some(a => a.text === ALL_CLOSED && a.level === 'warn'), 5000)));
    rp.c.close();
  }
  await ic.stop();
  // 冷启动、跳转以后打不开:系统通知英文(网站原样);卡片上「打不开」那句英文,不说已改开
  const FB = MOCK + '/partner/fallback-home';
  const net0 = net.createServer();
  await new Promise(r => net0.listen(0, '127.0.0.1', r));
  const dead = `http://127.0.0.1:${guardPort(net0.address().port)}/x`;
  await new Promise(r => net0.close(r));
  const url = MOCK + '/redir-to?u=' + encodeURIComponent(dead);
  seedDir('langcold', { 'lang.json': langLine('en', Date.now()) });
  const cs = await launch('langcold', siteArgs(url, ['--fallback-url', FB, '--cdp-proxy', '--proxy-refused', '--cold']));
  instances.push(cs);
  await waitFor(() => logOf(cs).includes('启动专用 Chrome'), 10000, 100);
  const c1 = await cdpConnect(guardPort(cs.info.cdpPort));
  await c1.send('Target.createTarget', { url });
  await tabAt(cs, p => p.url !== url && p.url !== 'about:blank', 10000);
  c1.close();
  await pxy(cs, 'accept');
  const st = await statusUntil(cs, s => s.alerts.some(a => a.text.startsWith('启动页打不开(')), 15000);
  const a = st && st.alerts.find(x => x.text.startsWith('启动页打不开('));
  const want = ['en', 'Couldn’t open the start page', 'Flash Sale Helper', 'Open Partner Center in the dedicated Chrome.'];
  await waitFor(() => noteRows(cs).length, 5000, 100);
  check('英文、冷启动时启动页打不开:系统通知是英文、不带网址;/status 和运行日志里那句还是中文、带网站和地址', !!a && /^启动页打不开\([^)]+\)。/.test(a.text) && a.text.endsWith(FB) && same(noteRows(cs), [want]) && logOf(cs).includes(a.text), { alert: a && a.text, n: noteRows(cs) });
  const c3 = await cdpConnect(guardPort(cs.info.cdpPort));
  const { targetId: pt } = await c3.send('Target.createTarget', { url: PARTNER_URL });
  const s3 = await attachTo(c3, pt);
  const k = await waitFor(async () => { const x = await ev(c3, s3, CARD_PARTS, 3000); return x && x.shown && x.ds && x.ds.failed ? x : null; }, 10000, 100);
  check('手动开的 Partner Center 上,卡片说打不开(英文),没说已改开首页', !!k && k.parts.includes('Start page') && k.parts.includes('Couldn’t open') && !k.parts.some(p => /home page/i.test(p)), k && k.parts);
  c3.close();
  await cs.stop();
});

// 0.11-7. 还没有 lang.json 时的默认语言(用过的电脑 = 中文;新装的 = 跟系统语言,测试用 FSA_TEST_SYSLANG 假装),写一次 {lang, at: 1};
// 复查 M2:lang.json 的 at 只收 0 ≤ 整数 < 2^52。直接跑 launcher(假 HOME;Chrome.app 不存在:不起 Chrome,读完、写完就因为找不到 Chrome 退出),
// 文件名和 test-launch.mjs 的一样;看 lang.json、系统通知(notify.log)和运行日志
const DIR_MARK = Symbol('dir');
const directEnv = (d, fake, p1, p2, extra = {}) => ({ PATH: process.env.PATH, HOME: fake, TMPDIR: process.env.TMPDIR || '/tmp', FSA_TEST: '1', FSA_URL: LIVE, FSA_MATCH: MATCH,
  FSA_PORT: String(guardPort(p1)), FSA_STATUS_PORT: String(guardPort(p2)), FSA_PROFILE: path.join(d, 'chrome-profile'), FSA_SCRIPT: MOCK_SCRIPT, FSA_TOKEN_FILE: path.join(d, 'control-token'),
  FSA_LOG: path.join(d, 'launcher.log'), FSA_CONTROL_LOG: path.join(d, 'control.log'), FSA_CLICK_LOG: path.join(d, 'click.log'), FSA_SETTINGS: path.join(d, 'settings.json'),
  FSA_LANG_FILE: path.join(d, 'lang.json'), FSA_NOTIFY_FILE: path.join(d, 'notify.log'), FSA_NO_CAFFEINATE: '1', FSA_CHROME: path.join(fake, 'no-such-chrome.app'), ...extra });
const runDirect = env => spawnSync(process.execPath, [LAUNCHER], { env: Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)), encoding: 'utf8', timeout: 20000 });
await run('langdefault', async () => {
  const g = path.join(WORK, 'langdefault'), fake = path.join(g, 'fakehome');
  fs.rmSync(g, { recursive: true, force: true });
  fs.mkdirSync(fake, { recursive: true });
  const p1 = guardPort(20000 + Math.floor(Math.random() * 20000)), p2 = guardPort(p1 + 1);
  const ZH_ROW = ['zh', '未找到 Google Chrome', '闪购助手', '将 Google Chrome 安装到「应用程序」文件夹后重试。'], EN_ROW = ['en', 'Google Chrome not found', 'Flash Sale Helper', 'Install Google Chrome in the Applications folder, then try again.'];
  const dirFor = (tag, seed = {}) => {
    const d = path.join(g, tag);
    fs.mkdirSync(d, { recursive: true });
    for (const [k, v] of Object.entries(seed)) { if (v === DIR_MARK) fs.mkdirSync(path.join(d, k), { recursive: true }); else fs.writeFileSync(path.join(d, k), v, { mode: 0o600 }); }
    return d;
  };
  const once = (d, extra) => {
    const r = runDirect(directEnv(d, fake, p1, p2, extra));
    return { st: r.status, lang: rawOf(path.join(d, 'lang.json')), rows: jsonLines(path.join(d, 'notify.log')).map(n => [n.lang, n.title, n.subtitle, n.text]), log: rawOf(path.join(d, 'launcher.log')) || '' };
  };
  const one = (tag, seed, sys, extra = {}) => { const d = dirFor(tag, seed); return { d, ...once(d, { FSA_TEST_SYSLANG: sys, ...extra }) }; };
  // 新装(目录里什么都没有):跟系统语言
  const x1 = one('new-en', {}, 'en-US');
  check('新装、系统语言 en-US:写一次 {"lang":"en","at":1}(权限 600),「出错」通知是英文;运行日志照旧中文,记一行为什么', x1.st === 1 && x1.lang === langLine('en', 1) && mode(path.join(x1.d, 'lang.json')) === '600' && same(x1.rows, [EN_ROW]) && x1.log.includes('语言:还没选过,新装的,跟系统语言(en-US),按英文') && x1.log.includes('出错:没有找到 Google Chrome'), x1);
  check('没有留下临时文件', !fs.readdirSync(x1.d).some(n => n.endsWith('.tmp')), fs.readdirSync(x1.d));
  for (const [tag, sys, want] of [['new-zh', 'zh-Hans-CN', 'zh'], ['new-zh-hant', 'zh-Hant-TW', 'zh'], ['new-fr', 'fr-FR', 'en'], ['new-en-gb', 'en-GB', 'en'], ['new-empty', '', 'zh'], ['new-unset', undefined, 'zh']]) {
    const x = one(tag, {}, sys);
    check(`新装、系统语言 ${sys === undefined ? '(测试没给 FSA_TEST_SYSLANG = 读不到)' : sys === '' ? '(空)' : sys}:${want === 'en' ? '英文' : '中文'},写一次 {${want}, 1}${want === 'zh' ? ',通知是中文的「未找到 Google Chrome」' : ''}`,
      x.st === 1 && x.lang === langLine(want, 1) && same(x.rows, [want === 'en' ? EN_ROW : ZH_ROW]) && (sys ? x.log.includes(`跟系统语言(${sys})`) : x.log.includes('跟系统语言(读不到),按中文')), x);
  }
  // 只有不相干的文件(不在 §8 那一串里):还算新装
  const xo = one('new-other-files', { 'run.json': '{}\n', 'notes.txt': 'x\n', 'click-log-state.json': '{}\n', [`.lang.json.1.abcd.tmp`]: 'x' }, 'en-US');
  check('目录里只有不相干的文件(run.json、click-log-state.json、临时文件):还算新装,跟系统语言(英文)', xo.st === 1 && xo.lang === langLine('en', 1) && same(xo.rows, [EN_ROW]), xo);
  // 用过的电脑:§8 那一串里有任何一个(启动前就在)= 中文,不看系统语言
  const ran = [['控制密钥', { 'control-token': 'x\n' }], ['settings.json', { 'settings.json': '{}\n' }], ['click.log', { 'click.log': '' }], ['control.log', { 'control.log': '' }],
    ['pending-stop.json', { 'pending-stop.json': '{}\n' }], ['Chrome 配置目录', { 'chrome-profile': DIR_MARK }], ['launcher-*.pid', { [`launcher-${p1}.pid`]: '999999' }], ['运行日志', { 'launcher.log': '旧的一行\n' }]];
  for (const [what, seed] of ran) {
    const x = one('ran-' + Object.keys(seed)[0].replace(/[^a-z0-9]+/gi, '-'), seed, 'en-US');
    check(`用过的电脑(已经有${what})、系统语言 en-US:中文,写一次 {zh, 1},通知是中文的「未找到 Google Chrome」`, x.st === 1 && x.lang === langLine('zh', 1) && same(x.rows, [ZH_ROW]) && x.log.includes('语言:还没选过,这台电脑以前用过闪购,按中文'), x);
  }
  // 只写一次:第二次启动(系统语言换了也一样)按文件,文件不动
  const lf1 = path.join(x1.d, 'lang.json'), st1 = fs.statSync(lf1);
  await sleep(20);
  const x1b = once(x1.d, { FSA_TEST_SYSLANG: 'zh-Hans-CN' });
  const st1b = fs.statSync(lf1);
  check('第二次启动(系统语言换成了 zh-Hans-CN):按 lang.json 的(英文),文件没被改(内容、inode、修改时间)', x1b.st === 1 && x1b.lang === langLine('en', 1) && st1b.ino === st1.ino && st1b.mtimeMs === st1.mtimeMs && same(x1b.rows, [EN_ROW, EN_ROW]) && nOf(x1b.log, '语言:还没选过') === 1, { x1b, ino: [st1.ino, st1b.ino] });
  // lang.json 写坏了(在,但读不了):照旧中文 at 0,不当作没有,不写默认的
  const xb = one('bad-file', { 'lang.json': '{oops' }, 'en-US');
  check('lang.json 写坏了、新装、en-US:照旧中文(不当作没有,不跟系统语言),文件不动', xb.st === 1 && xb.lang === '{oops' && same(xb.rows, [ZH_ROW]) && /语言文件读不了/.test(xb.log) && !xb.log.includes('还没选过'), xb);
  // 脚本文件都没有:通知按定下来的语言,但什么都不写(lang.json 在确认脚本文件在以后才写)
  const xs = one('no-script', {}, 'en-US', { FSA_SCRIPT: path.join(g, 'no-script', 'no-such-script.user.js') });
  check('新装、en-US、找不到脚本文件:通知是英文,lang.json、Chrome 配置目录、控制密钥都没写', xs.st === 1 && xs.lang === null && same(xs.rows, [['en', 'Couldn’t open Flash Sale Helper', 'Flash Sale Helper', 'App files are incomplete. Download a fresh copy of the complete project.']]) && !fs.existsSync(path.join(xs.d, 'chrome-profile')) && !fs.existsSync(path.join(xs.d, 'control-token')), { ...xs, files: fs.readdirSync(xs.d) });
  // 复查 M2:at 只收 0 ≤ 整数 < 2^52(和页面脚本一样)
  for (const [name, body, want] of [['at = 1e300', '{"lang":"en","at":1e300}\n', 'zh'], ['at = 2^52', `{"lang":"en","at":${2 ** 52}}\n`, 'zh'], ['at = 1.5', '{"lang":"en","at":1.5}\n', 'zh'],
    ['at = 2^53 + 2', `{"lang":"en","at":${2 ** 53 + 2}}\n`, 'zh'], ['at = 2^52 - 1', `{"lang":"en","at":${2 ** 52 - 1}}\n`, 'en'], ['at = 1(默认)', langLine('en', 1), 'en'], ['at = 0', langLine('en', 0), 'en']]) {
    const x = one('m2-' + name.replace(/[^a-z0-9]+/gi, '-'), { 'lang.json': body }, 'en-US');
    check(`lang.json ${name}:${want === 'en' ? '认(英文)' : '不认,按中文,运行日志「语言文件内容不对」,文件不动'}`, x.st === 1 && x.lang === body && same(x.rows, [want === 'en' ? EN_ROW : ZH_ROW]) && (want === 'en' ? !/语言文件/.test(x.log) : /语言文件内容不对/.test(x.log)), x);
  }
  // 系统语言的读法(正式运行用的那一个函数,从 launcher.mjs 里取出来跑)
  const m = /const appleLanguagesFirst = (out => \{[^\n]*\});/.exec(fs.readFileSync(LAUNCHER, 'utf8'));
  const first = m ? (0, eval)(m[1]) : null;
  check('launcher.mjs 里有 appleLanguagesFirst', typeof first === 'function');
  if (first) {
    const samples = [['(\n    "en-US",\n    "zh-Hans-US"\n)\n', 'en-US'], ['(\n    "zh-Hans-CN",\n    en\n)\n', 'zh-Hans-CN'], ['(\n    en,\n    "zh-Hans"\n)\n', 'en'], ['(\n    "zh-Hant-TW"\n)', 'zh-Hant-TW'],
      ['(\n)\n', ''], ['', ''], ['garbage', ''], [undefined, ''], [null, '']];
    const got = samples.map(([o]) => first(o));
    check('AppleLanguages 取第一项(带引号、不带引号都认;空的、认不出 = 空)', same(got, samples.map(x => x[1])), got);
    let real = null;
    try { real = first(execFileSync('/usr/bin/defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] })); } catch {}
    info('这台电脑的 AppleLanguages 第一项(只读,不改):', JSON.stringify(real));
    check('这台电脑真的 defaults 输出也读得出第一项(像 en-US / zh-Hans-CN)', typeof real === 'string' && /^[A-Za-z]{2,3}([-_][A-Za-z0-9]+)*$/.test(real), real);
  }
});

// 0.11-8. 复查的修正(用模拟页面脚本 0.11)
//   §8 端到端:新装的电脑第一次启动,launcher 自己定下 {en, 1} 并写下;Chrome 开着以后,页面(没选过,at 0)跟上 {en, 1};人点一下(at = 现在)赢过默认的 1。
//   S1:页面回 null(正在刷新、脚本还没装好):不算问过,下一次读状态再问,页面换了;一直回 null 也只是每次读状态问一次,日志只记一行。
//   M2:页面报的 at 不是 0 ≤ 整数 < 2^52(比如 1e300):不跟,lang.json 不动,不调 setLang;之后正常的照常跟。
await run('langfix', async () => {
  const d = seedDir('langfix'), fake = path.join(WORK, 'langfix-home');
  fs.mkdirSync(fake, { recursive: true });
  const lf = path.join(d, 'lang.json');
  const q1 = guardPort(20000 + Math.floor(Math.random() * 20000)), q2 = guardPort(q1 + 1);
  const r0 = runDirect(directEnv(d, fake, q1, q2, { FSA_TEST_SYSLANG: 'en-US', FSA_SCRIPT: MOCK_LANG_SCRIPT }));
  check('新装的电脑(系统语言 en-US)第一次启动(还没有专用 Chrome):launcher 自己写下 {"lang":"en","at":1}', r0.status === 1 && rawOf(lf) === langLine('en', 1), { st: r0.status, file: rawOf(lf), log: (rawOf(path.join(d, 'launcher.log')) || '').slice(-300) });
  const inst = await launch('langfix', ['--script', MOCK_LANG_SCRIPT]);   // 同一个目录:像 Chrome 开着以后的正式运行
  instances.push(inst);
  const rp = await readyPage(inst);
  check('起来了(模拟页面脚本 0.11)', !!rp && rp.st.page_version === '0.11.0-mock', rp && rp.st);
  if (!rp) return;
  const { c, sid } = rp;
  const calls = async () => JSON.parse(await ev(c, sid, 'JSON.stringify(window.__setLangCalls || [])', 3000));
  const pageLang = () => ev(c, sid, 'FSA.lang()', 3000);
  const p1 = await waitFor(async () => same(await pageLang(), { lang: 'en', at: 1 }), 10000, 150);
  check('页面(没选过,at 0)跟上默认的 {en, 1}:闪购助手调了一次 FSA.setLang("en", 1),lang.json 没被改', !!p1 && same(await calls(), [['en', 1]]) && rawOf(lf) === langLine('en', 1), { page: await pageLang(), calls: await calls(), file: rawOf(lf) });
  const tz = await ev(c, sid, `FSA.setLang('zh', Date.now()).at`);   // 人在面板上点「中文」(模拟页面脚本里就是这样)
  const jz = await waitFor(() => { const j = langFile(lf); return j && j.lang === 'zh' && j.at === tz ? j : null; }, 6000, 100);
  check('人点了中文(at = 现在):赢过默认的 at 1,闪购助手跟页面,存下 {zh, 点的时候}', tz > 1 && !!jz, langFile(lf));
  await sleep(4500);
  check('之后不再推默认的:只有那一次 setLang("en", 1) 和测试自己点的那一次;运行日志「语言换成 中文(页面)」一行', same(await calls(), [['en', 1], ['zh', tz]]) && nOf(logOf(inst), '语言换成 中文(页面)') === 1, { calls: await calls(), log: logOf(inst).split('\n').filter(l => /语言/.test(l)) });

  // ── S1:页面先回一次 null ──
  await ev(c, sid, `localStorage.setItem('mock.langNullN', '1'), 1`);
  const nA = (await calls()).length, LA = logOf(inst).length;
  const T1 = Date.now();
  fs.writeFileSync(lf, langLine('en', T1), { mode: 0o600 });
  check('换 launcher(lang.json 是 {en, 比页面新})', !!(await swapL(inst, 1)));
  const pe = await waitFor(async () => same(await pageLang(), { lang: 'en', at: T1 }), 12000, 150);
  await sleep(2500);
  const cA = (await calls()).slice(nA), logA = logOf(inst).slice(LA);
  check('S1:页面第一次回 null(什么都没换):闪购助手不当作问过,下一次读状态再问,页面换成了 {en, T1}', !!pe && same(cA, [['en', T1], ['en', T1]]), { page: await pageLang(), calls: cA });
  check('S1:运行日志:回 null 的一行、换成了的一行,各一行', nOf(logA, '语言:页面没有换成 en(页面回的是 null),下次读状态时再让它换') === 1 && nOf(logA, '语言:页面已换成 en') === 1, logA.split('\n').filter(l => /语言/.test(l)));
  // ── S1:一直回 null:每次读状态问一次(不会更密),日志只记一行;不回 null 了就换 ──
  await ev(c, sid, `localStorage.setItem('mock.langNullN', '999'), 1`);
  const nB = (await calls()).length, LB = logOf(inst).length;
  const T2 = Date.now();
  fs.writeFileSync(lf, langLine('zh', T2), { mode: 0o600 });
  check('再换 launcher(lang.json 是 {zh, 更新的})', !!(await swapL(inst, 2)));
  await waitFor(async () => (await calls()).length > nB, 10000, 150);
  const tB = Date.now();
  await sleep(7500);
  const cB = (await calls()).slice(nB), logB = logOf(inst).slice(LB);
  info(`一直回 null 时 ${((Date.now() - tB) / 1000).toFixed(1)} 秒多一点里问了 ${cB.length} 次`);
  check('S1:一直回 null:一直在问,但最多每次读状态(2 秒)一次,不会刷屏;页面还是 en', cB.length >= 3 && cB.length <= 6 && cB.every(x => same(x, ['zh', T2])) && same(await pageLang(), { lang: 'en', at: T1 }), { calls: cB });
  check('S1:一直回 null:运行日志只记一行', nOf(logB, '下次读状态时再让它换') === 1 && !/内部出错/.test(logB), logB.split('\n').filter(l => /语言|内部出错/.test(l)));
  await ev(c, sid, `localStorage.removeItem('mock.langNullN'), 1`);
  const pz = await waitFor(async () => same(await pageLang(), { lang: 'zh', at: T2 }), 8000, 150);
  await sleep(4500);
  const nC = (await calls()).length;
  await sleep(4500);
  check('S1:页面不回 null 了:下一次就换成 {zh, T2};之后不再问', !!pz && (await calls()).length === nC && nOf(logOf(inst).slice(LB), '语言:页面已换成 zh') === 1, { page: await pageLang(), calls: (await calls()).slice(nB) });

  // ── M2:页面报的 at 不对(1e300、2^52):不跟,lang.json 不动,不调 setLang ──
  for (const [name, raw] of [['1e300', '{"lang":"en","at":1e300}'], ['2^52', `{"lang":"en","at":${2 ** 52}}`]]) {
    const n1 = (await calls()).length, L1 = logOf(inst).length, f1 = rawOf(lf);
    await ev(c, sid, `localStorage.setItem('fsa.lang', ${JSON.stringify(raw)}), 1`);   // 模拟页面脚本不查 at,FSA.lang() 照样报出来
    await sleep(5000);
    check(`M2:页面报 at = ${name}:闪购助手不跟(lang.json 不动),也不调 setLang,运行日志没有新的语言记录`, rawOf(lf) === f1 && (await calls()).length === n1 && !/语言/.test(logOf(inst).slice(L1)), { file: rawOf(lf), calls: (await calls()).slice(n1), log: logOf(inst).slice(L1) });
  }
  const T3 = Date.now();
  await ev(c, sid, `localStorage.setItem('fsa.lang', ${JSON.stringify(JSON.stringify({ lang: 'en', at: T3 }))}), 1`);
  check('M2:之后页面报正常的、更新的 at:照常跟上', !!(await waitFor(() => rawOf(lf) === langLine('en', T3), 6000, 100)), rawOf(lf));
  check('全程没有运行时出错', !/内部出错/.test(logOf(inst)));
  c.close();
  await inst.stop();
});

// ═════════════ 0.11.8:已停止的记录 last-stop.json 和开机守门 ═════════════
// 设计 6.2。三组,按先后:laststop(记录的写和删,默认方式起实例 = 接管无头 Chrome)、bootguard(冷启动守门)、bootguard-hot(热路径一步不多走)。
// 这一块先写了第一组 laststop;后两组接着往下加(用到的用具:siteArgs、pxy、logOf、nOf、tabsOf 都在上面定义好了,这一块放在 build 前面就是为了它们都已经定义)。
// 原则:不靠强杀、不靠落盘时机,不靠 sleep 糊时序。旧存档和记录都由测试自己摆好;等的都是看得见的条件(文件出现 / 消失、页面起来、读状态又走了一轮),带上限。
// 每个场景一个新目录(名字带 laststop-):现在读到一个停着、开始过的页面就会写 last-stop.json,同一个目录 30 分钟内再冷启动守门会在岗,所以不和别的组、别的场景共用。
// 用真的页面脚本(不带 --script):记录靠页面存档里的 startedAt 和 running 判断,模拟页面脚本没有这些。

const LS_NAME = 'last-stop.json';
const lsFile = inst => path.join(inst.dir, LS_NAME);
const lsHas = inst => fs.existsSync(lsFile(inst));
const lsRead = inst => { try { return JSON.parse(fs.readFileSync(lsFile(inst), 'utf8')); } catch { return null; } };
const lsSnap = inst => { try { const f = lsFile(inst), s = fs.statSync(f); return { ino: s.ino, mtimeMs: s.mtimeMs, raw: fs.readFileSync(f, 'utf8') }; } catch { return null; } };   // 有没有被重写:inode、修改时间、内容都要一样
const lsGone = (inst, ms = 3000) => waitFor(() => !lsHas(inst), ms, 50);
const lsShows = (inst, ms = 10000) => waitFor(() => lsRead(inst), ms, 100);
const lsLog = inst => { try { return fs.readFileSync(inst.info.log, 'utf8'); } catch { return ''; } };
const lsWrite = (dir, o) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, LS_NAME), typeof o === 'string' ? o : JSON.stringify(o) + '\n', { mode: 0o600 }); };
// 等读状态再走 n 轮(/status 的 updated_at 往前走一次算一轮),每一轮之后调一次 each(i, status)。一轮等不到(8 秒)返回 false
async function lsRounds(inst, n, each, ms = 8000) {
  let last = Date.parse(((await inst.status()) || {}).updated_at) || 0;
  for (let i = 0; i < n; i++) {
    const s = await statusUntil(inst, x => Date.parse(x.updated_at) > last, ms);
    if (!s) return false;
    last = Date.parse(s.updated_at);
    if (each) await each(i, s);
  }
  return true;
}
// 在面板上点那个大按钮(开始 / 停止共用,P:8244;找法同 relink2 的 PANELS)。面板还没画出来就等一等(上限 5 秒)。返回 true = 点到了
const panelClick = (c, sid) => waitFor(async () => (await ev(c, sid, `(() => { const h = [...document.body.children].find(e => e.shadowRoot && e.shadowRoot.querySelector('#run')); if (!h) return 'nopanel'; h.shadowRoot.querySelector('#run').click(); return 'clicked'; })()`, 3000)) === 'clicked' || null, 5000, 100);
// 同传发开始。两次指令之间要隔开(launcher 的 busy:上一条 2 秒内、刚开始 20 秒内都回 409 busy):回 busy 就再来,直到回 200,上限 35 秒。等的是 launcher 放行这个看得见的条件
async function lsStart(inst, ms = 35000) {
  const end = Date.now() + ms;
  for (;;) {
    const r = await ctl(inst, 'start', { source: 'tlt' });
    if (!(r.status === 409 && r.json && r.json.error === 'busy') || Date.now() > end) return r;
    await sleep(500);
  }
}
const lsRunning = (c, sid, ms = 10000) => waitFor(async () => { const q = await ev(c, sid, PAGE, 3000); return q.fsa && q.running && !q.resumePending ? q : null; }, ms, 200);
const lsStopped = (c, sid, ms = 6000) => waitFor(async () => { const q = await ev(c, sid, PAGE, 3000); return q.fsa && !q.running && q.stored && q.stored.running === false ? q : null; }, ms, 100);
// 起一个场景:新目录(先清掉上次留下的)、起实例、等页面、Page.enable,再跑 fn(inst, c, sid)。出错记成一条失败,不连累后面的场景;最后一定把实例停掉。pre(dir) 在起实例之前摆东西
async function lsScenario(name, fn, { pre = null, extra = [] } = {}) {
  let inst = null, rp = null;
  try {
    const dir = path.join(WORK, name);
    if (path.dirname(dir) !== WORK) throw new Error('场景目录不在 WORK 下:' + dir);
    fs.rmSync(dir, { recursive: true, force: true });
    if (pre) pre(dir);
    inst = await launch(name, extra);
    instances.push(inst);
    rp = await readyPage(inst);
    check(`${name}:起来了(页面脚本装好)`, !!rp, rp && rp.st);
    if (!rp) return;
    await rp.c.send('Page.enable', {}, rp.sid);
    await fn(inst, rp.c, rp.sid);
  } catch (e) { check(`${name}:没有抛异常`, false, e.stack || e.message); }
  finally {
    try { if (rp) rp.c.close(); } catch {}
    if (inst) await inst.stop();
  }
}

await run('laststop', async () => {
  // ── a、b、b2、v:同传开始 → 同传停止(a)→ 同传开始(b)→ 刷新时发停止(b2)→ 存档写成"在运行"(v)
  await lsScenario('laststop-a', async (inst, c, sid) => {
    check('a 起点:新目录里没有记录文件', !lsHas(inst));
    let t = Date.now();
    const r0 = await ctl(inst, 'start', { source: 'tlt' });
    await pageUp(c, sid, t);
    const run0 = await lsRunning(c, sid);
    check('a 同传开始:200,页面在运行,这时没有记录文件(运行中不记)', r0.status === 200 && !!run0 && !lsHas(inst), { r: r0.json, running: !!run0, has: lsHas(inst) });
    if (!run0) return;
    const rs = await ctl(inst, 'stop', { source: 'tlt' });
    const j = lsRead(inst);   // 回话一到就读:同步写的,给同传回 200 之前文件已经在了
    const q = await ev(c, sid, PAGE, 5000);
    check('a 同传停止:200 accepted、不是 queued(当场送到了,记的是 finishStop 那一笔)', rs.status === 200 && rs.json && rs.json.accepted === 'stop' && !rs.json.queued, rs.json);
    check('a 回话一到文件就在:{at, source:"tlt"}(不是读状态记的 seen),权限 600,at 不早于页面这次运行的开始时间、不比现在晚多少,目录里没有临时文件',
      !!j && j.source === 'tlt' && Number.isFinite(j.at) && !!q.stored && q.stored.startedAt > 0 && j.at >= q.stored.startedAt && j.at <= Date.now() + 2000 && mode(lsFile(inst)) === '600' && !fs.readdirSync(inst.dir).some(f => f.endsWith('.tmp')),
      { j, startedAt: q.stored && q.stored.startedAt, files: fs.readdirSync(inst.dir) });
    check('a 这时页面真的停了(存档是停)', !q.running && !!q.stored && q.stored.running === false, { running: q.running, stored: q.stored && q.stored.running });
    const s0 = lsSnap(inst);
    const ok0 = await lsRounds(inst, 2);
    const s1 = lsSnap(inst);
    check('a 停着再看两轮读状态:文件没有被重写(inode、修改时间、内容都一样),来源还是 tlt(没被读状态改成 seen)', ok0 && !!s0 && !!s1 && s0.ino === s1.ino && s0.mtimeMs === s1.mtimeMs && s0.raw === s1.raw && JSON.parse(s1.raw).source === 'tlt', { ok0, s0, s1 });
    if (!s1) return;

    // b:之后的开始被接受 → 当场作废(回话一到文件就没了,不等下一轮读状态)
    t = Date.now();
    const rb = await lsStart(inst);
    const goneNow = !lsHas(inst);
    check('b 同传开始被接受(200):回话一到记录文件就没了(当场作废;开始前文件是在的)', rb.status === 200 && rb.json && rb.json.accepted === 'start' && goneNow, { r: rb.json, gone: goneNow });
    await pageUp(c, sid, t);
    const run1 = await lsRunning(c, sid);
    let bad = 0;
    const ok1 = await lsRounds(inst, 2, () => { if (lsHas(inst)) bad++; });
    check('b 页面刷新后接着跑,再看两轮:记录文件一直不在', ok1 && !!run1 && bad === 0 && !lsHas(inst), { ok1, running: !!run1, bad });
    if (!run1) return;

    // b2(反方补的):页面刚刷新、脚本还没起来时发同传停止,最后记录要在(中间可能先没了再回来,不查中间)
    t = Date.now();
    await navigate(c, sid, LIVE);
    const rb2 = await ctl(inst, 'stop', { source: 'tlt' });
    await pageUp(c, sid, t, 25000);
    const q2 = await lsStopped(c, sid, 25000);
    const j2 = await lsShows(inst, 15000);
    check('b2 页面刷新时发的同传停止:200,页面最后是停着的,记录文件最后在、at 不早于发停止之前', rb2.status === 200 && !!q2 && !!j2 && j2.at >= t, { r: rb2.json, stopped: !!q2, j2, t });
    if (!j2) return;

    // v:看到在运行就作废。记录在,页面没刷新、也没有被接受的开始,只是存档里写着"在运行":读状态那一轮看到就删
    const boot0 = (await ev(c, sid, PAGE, 5000)).bootAt;
    await setStoredRunning(c, sid);
    const goneV = await lsGone(inst, 10000);
    const qv = await ev(c, sid, PAGE, 5000);
    check('v 存档写着"在运行"(页面没刷新、没有被接受的开始):读状态那一轮看到,记录文件删掉了', goneV && qv.bootAt === boot0 && !qv.running, { gone: goneV, boot0, bootAt: qv.bootAt, running: qv.running });
    await ev(c, sid, `(() => { const s = JSON.parse(localStorage.getItem('fsa.v3') || 'null') || {}; localStorage.setItem('fsa.v3', JSON.stringify({ ...s, running: false, savedAt: Date.now() })); return 1; })()`);
  });

  // ── e、c、d:运行中不误记(e)→ 面板上点停止(c)→ 面板上点开始(d)
  await lsScenario('laststop-c', async (inst, c, sid) => {
    let t = Date.now();
    const r0 = await ctl(inst, 'start', { source: 'tlt' });
    await pageUp(c, sid, t);
    const run0 = await lsRunning(c, sid);
    check('e 起点:同传开始 200,页面在运行,没有记录文件', r0.status === 200 && !!run0 && !lsHas(inst), { r: r0.json, running: !!run0, has: lsHas(inst) });
    if (!run0) return;
    // e:运行中连看三轮,中间刷新一次页面:记录文件一直不在,页面接着跑
    let seenHas = 0;
    const boot0 = run0.bootAt;
    const okE = await lsRounds(inst, 3, async i => { if (lsHas(inst)) seenHas++; if (i === 0) { t = Date.now(); await navigate(c, sid, LIVE); await pageUp(c, sid, t); } });
    if (lsHas(inst)) seenHas++;
    const runE = await lsRunning(c, sid);
    check('e 运行中看三轮、中间刷新一次页面:记录文件一直不在(不误记),页面刷新后接着跑', okE && seenHas === 0 && !!runE && runE.bootAt > boot0, { okE, seenHas, running: !!runE, boot0, bootAt: runE && runE.bootAt });
    if (!runE) return;

    // c:在页面里点面板的大按钮停止:记录靠读状态记到(来源 seen),at 不早于开始时间
    check('c 起点:点停止之前没有记录文件', !lsHas(inst));
    const clickC = await panelClick(c, sid);
    const qc = await lsStopped(c, sid);
    const jc = await lsShows(inst, 8000);
    check('c 面板上点停止(没有同传的停止):页面停了,记录文件出现(靠读状态看到,来源 seen),权限 600,at 不早于开始时间', !!clickC && !!qc && !!jc && jc.source === 'seen' && Number.isFinite(jc.at) && jc.at >= qc.stored.startedAt && mode(lsFile(inst)) === '600',
      { clickC: !!clickC, stopped: !!qc, jc, startedAt: qc && qc.stored && qc.stored.startedAt });
    if (!jc) return;

    // d:在页面里点面板的大按钮开始:记录作废(页面先写存档再刷新,新页面一提交就删),页面接着跑
    t = Date.now();
    const clickD = await panelClick(c, sid);
    const goneD = await lsGone(inst, 4000);
    await pageUp(c, sid, t);
    const runD = await lsRunning(c, sid);
    let badD = 0;
    const okD = await lsRounds(inst, 3, () => { if (lsHas(inst)) badD++; });
    check('d 面板上点开始(开始前记录文件是在的):记录文件消失,页面刷新后在运行,再看三轮文件一直不在', !!clickD && goneD && !!runD && okD && badD === 0, { clickD: !!clickD, goneD, running: !!runD, okD, badD });
  });

  // ── f、m1、m2:停着时跳去别的页(f)→ 跳回 LIVE Manager(m1,慢装脚本)→ 面板点开始后刷新(m2,慢装脚本)
  await lsScenario('laststop-f', async (inst, c, sid) => {
    let t = Date.now();
    const r0 = await ctl(inst, 'start', { source: 'tlt' });
    await pageUp(c, sid, t);
    const run0 = await lsRunning(c, sid);
    if (!run0) { check('f 起点:页面在运行', false, r0.json); return; }
    const rs = await ctl(inst, 'stop', { source: 'tlt' });
    const j1 = lsRead(inst);
    check('f 起点:停止 200,记录文件在(来源 tlt)', rs.status === 200 && !!j1 && j1.source === 'tlt', { r: rs.json, j1 });
    if (!j1) return;
    const s0 = lsSnap(inst);

    // f:停着时把页面跳到不是 LIVE Manager 的页:文件内容不变、没有重写(没页面不记、跳去别的页不删)
    await navigate(c, sid, MOCK + '/other');
    await waitFor(async () => (await ev(c, sid, 'location.pathname')) === '/other', 5000);
    const noPage = await statusUntil(inst, s => s.page === 'no_page', 8000);
    const okF = await lsRounds(inst, 2);
    const s1 = lsSnap(inst);
    check('f 停着时页面跳到别的页:/status 是 no_page,再看两轮,记录文件还在、没有重写(inode、修改时间、内容都不变)', !!noPage && okF && !!s1 && s0.ino === s1.ino && s0.mtimeMs === s1.mtimeMs && s0.raw === s1.raw, { noPage: !!noPage, okF, s0, s1 });
    if (!s1) return;

    // m1:停着、文件在 → 导航到 LIVE?slow=6000(页面脚本晚 6 秒才装):新页面已经在、脚本还没装时文件就没了(导航到 LIVE Manager 就删);
    // 页面起来(停着)以后文件又在,新的 at 比原来的晚、来源 seen。没有这条规则时文件在这几秒里根本不会动,所以两头都咬得住
    t = await navigate(c, sid, LIVE + '?slow=6000');
    const boot1 = await waitFor(async () => { const q = await ev(c, sid, PAGE, 2000); return q.bootAt > t && !q.fsa ? q : null; }, 6000, 30);
    const goneM1 = await lsGone(inst, 3000);
    const mid1 = await ev(c, sid, PAGE, 3000);
    check('m1 新页面已在、页面脚本还没装(这时没有 window.FSA):记录文件已经没了(导航到 LIVE Manager 就删)', !!boot1 && goneM1 && !mid1.fsa, { boot1: !!boot1, goneM1, fsaAlreadyUp: mid1.fsa });
    const up1 = await pageUp(c, sid, t, 25000);
    const jm1 = await lsShows(inst, 10000);
    check('m1 页面起来(停着)以后记录文件又在:来源 seen,at 比原来的晚', !!up1 && !up1.running && !!jm1 && jm1.source === 'seen' && jm1.at > j1.at, { up: !!up1, jm1, was: j1.at });
    if (!jm1) return;

    // m2:接着 m1(页面在 ?slow=6000、停着、文件在)→ 面板点开始(刷新后还是 ?slow=6000):新页面的脚本还没装时文件已经没了(R1 的空档被收掉);
    // 页面起来后在运行;再看三轮文件一直不在
    t = Date.now();
    const clickM2 = await panelClick(c, sid);
    const boot2 = await waitFor(async () => { const q = await ev(c, sid, PAGE, 2000); return q.bootAt > t && !q.fsa ? q : null; }, 6000, 30);
    const goneM2 = await lsGone(inst, 3000);
    const mid2 = await ev(c, sid, PAGE, 3000);
    check('m2 面板点开始:新页面已在、页面脚本还没装,记录文件已经没了', !!clickM2 && !!boot2 && goneM2 && !mid2.fsa, { clickM2: !!clickM2, boot2: !!boot2, goneM2, fsaAlreadyUp: mid2.fsa });
    await pageUp(c, sid, t, 25000);
    const runM2 = await lsRunning(c, sid, 15000);
    let badM2 = 0;
    const okM2 = await lsRounds(inst, 3, () => { if (lsHas(inst)) badM2++; });
    check('m2 页面起来后在运行,再看三轮:记录文件一直不在', !!runM2 && okM2 && badM2 === 0, { running: !!runM2, okM2, badM2 });
  });

  // ── i:两个 LIVE Manager 标签页。运行中文件一直不在;两页都停了以后文件才出现;再来一次同传开始、同传停止,最后文件要在(反方补的)
  await lsScenario('laststop-i', async (inst, c, sid) => {
    const { targetId } = await c.send('Target.createTarget', { url: LIVE });
    const sidB = await attachTab(c, targetId);
    await c.send('Page.enable', {}, sidB);
    const upB = await fsaUp(c, sidB, 20000);
    check('i 第二个 LIVE Manager 标签页:页面脚本装好了', !!upB);
    if (!upB) return;
    const tabs = [sid, sidB];
    const anyRunning = ms => waitFor(async () => { for (const s of tabs) { const q = await ev(c, s, PAGE, 3000).catch(() => null); if (q && q.fsa && q.running && !q.resumePending) return { sid: s, q }; } return null; }, ms, 200);
    const bothStopped = ms => waitFor(async () => { const a = await ev(c, sid, PAGE, 3000).catch(() => null), b = await ev(c, sidB, PAGE, 3000).catch(() => null); return a && b && a.fsa && b.fsa && !a.running && !b.running ? [a, b] : null; }, ms, 200);
    const r0 = await ctl(inst, 'start', { source: 'tlt' });
    const runI = await anyRunning(20000);
    let bad = 0;
    const okI = await lsRounds(inst, 3, () => { if (lsHas(inst)) bad++; });
    check('i 两个标签页:同传开始后有一页在运行,连看三轮记录文件一直不在', r0.status === 200 && !!runI && okI && bad === 0, { r: r0.json, running: !!runI, okI, bad });
    if (!runI) return;
    const clickI = await panelClick(c, runI.sid);
    const ab = await bothStopped(10000);
    const ji = await lsShows(inst, 12000);
    const ab2 = ji ? await bothStopped(1000) : null;   // 文件出现的这一刻,两页都是停着的(文件不会在还有一页没停时就出现)
    check('i 在运行的那一页点面板停止:两页都停了,记录文件才出现(来源 seen)', !!clickI && !!ab && !!ji && !!ab2 && ji.source === 'seen', { clickI: !!clickI, bothStopped: !!ab, ji, bothStoppedWhenSeen: !!ab2 });
    if (!ji) return;
    // 再来一次:同传开始(要等 launcher 放行)→ 记录作废 → 运行中不记 → 同传停止:最后文件要在(允许中间被正在进行的一轮删掉又补上)
    const rg = await lsStart(inst);
    const run2 = await anyRunning(20000);
    let bad2 = 0;
    const ok2 = await lsRounds(inst, 2, () => { if (lsHas(inst)) bad2++; });
    check('i 第二次同传开始:200,运行中两轮记录文件一直不在', rg.status === 200 && !!run2 && ok2 && bad2 === 0, { r: rg.json, running: !!run2, ok2, bad2 });
    if (!run2) return;
    const rs2 = await ctl(inst, 'stop', { source: 'tlt' });
    const j2 = await lsShows(inst, 12000);
    const ab3 = await bothStopped(10000);
    check('i 两个标签页时发同传停止:200,两页都停了,记录文件最后在、at 比上一次的晚', rs2.status === 200 && !!ab3 && !!j2 && j2.at > ji.at, { r: rs2.json, stopped: !!ab3, j2, before: ji.at });
  });

  // ── j:每一页都带回了数才记。另一个 LIVE Manager 标签页的脚本永远装不上(?broken=1):这一页停了也不能记;那个标签页关了以后才记(反方补的)
  await lsScenario('laststop-j', async (inst, c, sid) => {
    let t = Date.now();
    const r0 = await ctl(inst, 'start', { source: 'tlt' });
    await pageUp(c, sid, t);
    const run0 = await lsRunning(c, sid);
    check('j 起点:同传开始 200,页面在运行,没有记录文件', r0.status === 200 && !!run0 && !lsHas(inst), { r: r0.json, running: !!run0 });
    if (!run0) return;
    const { targetId } = await c.send('Target.createTarget', { url: LIVE + '?broken=1' });
    const sidB = await attachTab(c, targetId);
    await waitFor(async () => (await ev(c, sidB, 'location.search', 3000)) === '?broken=1', 8000, 100);
    const brokenOk = (await ev(c, sidB, `(() => !!window.FSA && !window.FSA.state)()`, 3000));   // 脚本装不上:window.FSA 是个空的只读对象
    check('j 起点:第二个标签页是装不上脚本的那种(window.FSA 是空对象)', brokenOk === true, brokenOk);
    // 让 launcher 先把这个标签页接管过(读状态里 live 数到它),再点停止:至少走两轮
    await lsRounds(inst, 2);
    check('j 点停止之前没有记录文件', !lsHas(inst));
    const clickJ = await panelClick(c, sid);
    const qj = await lsStopped(c, sid);
    let bad = 0;
    const okJ = await lsRounds(inst, 3, () => { if (lsHas(inst)) bad++; });
    check('j 这一页停了(存档是停):另一个标签页没带回数,再看三轮记录文件一直不在', !!clickJ && !!qj && okJ && bad === 0 && !lsHas(inst), { clickJ: !!clickJ, stopped: !!qj, okJ, bad });
    if (!qj) return;
    await c.send('Target.closeTarget', { targetId });
    const jj = await lsShows(inst, 12000);
    check('j 那个标签页关了以后:记录文件出现(来源 seen)', !!jj && jj.source === 'seen' && jj.at >= qj.stored.startedAt, { jj, startedAt: qj.stored.startedAt });
  });

  // ── k:从没开始过的页面不记;但对它发同传停止(回 409 not_running,本来就停着)会记一笔(这样是对的:那一刻它确实停着)
  await lsScenario('laststop-k', async (inst, c, sid) => {
    const q0 = await ev(c, sid, PAGE, 5000);
    check('k 起点:页面从没开始过(存档里没有开始时间),没有记录文件', !(q0.stored && q0.stored.startedAt) && !lsHas(inst), { stored: q0.stored });
    let bad = 0;
    const okK = await lsRounds(inst, 3, () => { if (lsHas(inst)) bad++; });
    check('k 从没开始过的页面:再看三轮读状态,记录文件一直不出现(新装的电脑上不会多出这个文件)', okK && bad === 0 && !lsHas(inst), { okK, bad });
    const rs = await ctl(inst, 'stop', { source: 'tlt' });
    const jk = lsRead(inst);
    check('k 对它发同传停止:409 not_running,记录文件出现(来源 tlt):本来就停着的也记一笔,这是定下来的', rs.status === 409 && rs.json && rs.json.error === 'not_running' && !!jk && jk.source === 'tlt', { r: rs.json, jk });
  });

  // ── o、p:启动时读到的记录:过期的删、时间在将来的删(各一个新目录;冷启动那一支的写在 bootguard 组里)
  for (const [name, label, at, re] of [
    ['laststop-o', '过期(40 分钟前)', () => Date.now() - 40 * 60e3, /上次停下的记录\(.*\)已超过 30 分钟,用不上了,删掉/],
    ['laststop-p', '时间在将来(45 秒后;不留 pending-stop.json 那 1 分钟的宽限)', () => Date.now() + 45e3, /last-stop\.json 里的时间在将来\(/],   // 时间在摆文件的那一刻才算(pre 里),不在这里算:前面的场景要跑好几分钟
  ]) {
    let had = false;
    await lsScenario(name, async inst => {
      const lg = lsLog(inst);
      check(`${name.slice(10)} 启动时记录文件${label}:启动前文件是在的,启动后删掉了,运行日志有一行说明,没有「开机守门在岗」`, had && !lsHas(inst) && re.test(lg) && !lg.includes('开机守门在岗'), { had, has: lsHas(inst), log: lg.split('\n').filter(l => /last-stop|停下的记录/.test(l)) });
    }, { pre: dir => { lsWrite(dir, { at: at(), source: 'tlt' }); had = fs.existsSync(path.join(dir, LS_NAME)); } });
  }
});

// ───────────── 第二组 bootguard:冷启动守门─────────────
// 摆法(顺序要紧):1) 测试先建目录、放 last-stop.json(T = 现在往前 10 秒;后台程序启动时只读一次,起了实例再放就晚了);
//   2) 起实例:--cold --cdp-proxy --proxy-refused 加 --start-match、--shop-match(照 coldstart 组),不带 --script:用真的页面脚本;后台程序读到记录,进冷启动那一支,等连接;
//   3) 测试自己连这个 Chrome,开同一个网站的非 LIVE 页(/other),往 fsa.v3 写一份旧存档(开始 = T 往前 50 秒,心跳 = T 往前 10 秒);4) 放行(/accept)。
// 2 到 4 要在 30 秒内(后台程序等调试口 30 秒,超了走重连,守门下岗):bgScenario 的 accept 量一下,超过 20 秒就记一条「摆得太慢」失败,不让它变成说不清的红。
// 每个场景一个新目录(名字带 bootguard-),不和别的组共用:读到一个停着、开始过的页面就会写 last-stop.json,同一个目录 30 分钟内再冷启动守门会在岗。
// 不靠 sleep 糊时序:等的都是看得见的条件(日志行、文件、页面状态、读状态又走了一轮),带上限。
// 提示原文照字面抄(不从源码读):后台程序里这句改了,这里要跟着红。
const BG_TOLD = '上次点过停止,这次打开没有自动接着运行;要续开点「▶ 开始」';
const BG_ARGS = ['--url', PARTNER_URL, '--start-match', SITE_RE, '--shop-match', SHOP_RE, '--cdp-proxy', '--proxy-refused', '--cold'];   // 不带 --script:launch() 默认给的就是真的页面脚本
const BG_MARK = `(() => ({ w: window.__FSA_RESUME_GUARD__ || null, s: sessionStorage.getItem('fsa.resumeGuard'), stored: localStorage.getItem('fsa.v3') }))()`;   // 守门的记号两处(window、sessionStorage)和原始存档
const BG_LOCKED_ARGS = [...BG_ARGS.filter(a => a !== '--cold'), '--no-chrome-app'];   // 不带 --cold:Chrome 的配置目录里有 SingletonLock,后台程序当它开着
const BG_RESUMED = /自动恢复运行|页面已刷新,开始自动续开/;   // 页面接着跑的日志(两种写法)
const BG_STOPPED_BEFORE = '页面加载前这次运行已经被停下了';       // 页面读到"已经被后台停了"的存档时记的一行
// 和后台程序的 wrap() 一样的壳(DOM 好了才跑、出错不往外抛;地址我们自己知道是 LIVE 页,不再判)
const bgWrap = src => `(() => { if (window.top !== window) return; const run = () => { try {\n${src}\n } catch (e) { console.error('[闪购助手] 脚本加载失败', e); } }; if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true }); else run(); })();`;
const bgIso = ms => new Date(ms).toISOString();
// 读记号里「动手的时间」:记号是 null / 不是 JSON / 没有这个字段都得到 null(调用的那条检查判红,不抛异常)
const bgJson = s => { try { return JSON.parse(s); } catch { return null; } };
const bgDid = o => (o && Number.isFinite(o.did) ? o.did : null);
const bgPageReady = (c, sid, ms = 20000) => waitFor(async () => { const p = await ev(c, sid, PAGE, 3000).catch(() => null); return p && p.fsa && !p.resumePending ? p : null; }, ms, 150);
const bgTold = s => ((s && s.alerts) || []).filter(a => a.text === BG_TOLD);
// 记号对不对:window 上的和 sessionStorage 里的一样,at = T,开始和心跳是原来的,动手的时间不早于 t(动手之前测试记下的时刻)
const bgMarkOk = (m, T, S0, B0, t) => { try { const s = JSON.parse(m.s); return !!m.w && m.w.at === T && m.w.startedAt === S0 && m.w.savedAt === B0 && m.w.did >= t && s.at === m.w.at && s.startedAt === m.w.startedAt && s.savedAt === m.w.savedAt && s.did === m.w.did; } catch { return false; } };
// 摆一个冷启动场景。cfg.rec:放进记录文件的 source(false = 不放);cfg.recAt():记录里的时间(默认现在往前 10 秒)。
// fn(x):x = { inst, c, sid(测试自己开的那一页,先在 /other), T, had, put, old, accept, ... }。出错记成一条失败、不连累后面;最后一定停实例
async function bgScenario(name, cfg, fn) {
  let inst = null, c = null;
  try {
    const dir = path.join(WORK, name);
    if (path.dirname(dir) !== WORK) throw new Error('场景目录不在 WORK 下:' + dir);
    fs.rmSync(dir, { recursive: true, force: true });
    const x = { name, T: cfg.recAt ? cfg.recAt() : Date.now() - 10e3, had: false };
    if (cfg.rec) { lsWrite(dir, { at: x.T, source: cfg.rec }); x.had = fs.existsSync(path.join(dir, LS_NAME)); }   // 起实例之前放好
    // cfg.locked(第三段 bootguard-hot 的 h3 用):不带 --cold,带 --no-chrome-app:后台程序认为"Chrome 开着、只是一时连不上",走"等它"那一支,不自己开
    // (和 firstconnect 组一样;这一支不会卡在等调试口,所以「闪购助手已就绪」放行前就有了,等连上要看「已重新连上」)
    const locked = !!cfg.locked;
    inst = await launch(name, locked ? BG_LOCKED_ARGS : BG_ARGS);
    instances.push(inst);
    x.inst = inst;
    x.t0 = Date.now();
    const cold = await waitFor(() => logOf(inst).includes(locked ? '不再开一个,等它' : '启动专用 Chrome('), 10000, 50);
    if (locked) check(`${name}:走的是「Chrome 开着、只是一时连不上,等它」那一支(运行日志有「不再开一个,等它」,没有「启动专用 Chrome」),调试口还没放行(没有「已重新连上」)`, !!cold && !logOf(inst).includes('启动专用 Chrome(') && nOf(logOf(inst), BACK) === 0, logOf(inst).slice(-200));
    else check(`${name}:冷启动那一支走到了(运行日志有「启动专用 Chrome」),调试口还没放行(没连上)`, !!cold && !logOf(inst).includes('闪购助手已就绪'), logOf(inst).slice(-200));
    if (!cold) return;
    c = await cdpConnect(guardPort(inst.info.cdpPort));
    const { targetId } = await c.send('Target.createTarget', { url: MOCK + '/other' });
    x.c = c; x.targetId = targetId;
    x.sid = await attachTab(c, targetId);
    const onOther = await waitFor(async () => (await ev(c, x.sid, 'location.pathname', 3000)) === '/other', 8000, 50);
    check(`${name}:测试自己在这个 Chrome 里开了同一个网站的非 LIVE 页(/other)`, !!onOther);
    if (!onOther) return;
    // 往 fsa.v3 写存档(和后台程序、页面脚本同源:/other 和 LIVE 页共用 localStorage)。返回写进去的原文
    x.put = async o => { const raw = JSON.stringify(o); await ev(c, x.sid, `(localStorage.setItem('fsa.v3', ${JSON.stringify(raw)}), 1)`, 3000); return raw; };
    x.old = (S0, B0, running = true) => x.put({ running, paused: '', mode: 'live', savedAt: B0, startedAt: S0 });
    x.ins = async () => (await ev(c, x.sid, `localStorage.getItem('fsa.v3')`, 3000));
    x.accept = async () => {
      const dt = Date.now() - x.t0;
      if (dt > 20000) { check(`${name}:摆得太慢(${dt} 毫秒,超过 20 秒):后台程序等调试口只等 30 秒,再慢守门就下岗了,这一条不测`, false, { dt }); return false; }
      await pxy(inst, 'accept');
      const conn = await waitFor(() => locked ? nOf(logOf(inst), BACK) >= 1 : logOf(inst).includes('闪购助手已就绪'), 15000, 100);
      check(`${name}:放行以后连上了(放行前用了 ${dt} 毫秒)`, !!conn, logOf(inst).slice(-200));
      return !!conn;
    };
    await fn(x);
  } catch (e) { check(`${name}:没有抛异常`, false, e.stack || e.message); }
  finally {
    try { if (c) c.close(); } catch {}
    if (inst) await inst.stop();
  }
}

await run('bootguard', async () => {
  // ── g1 + 提示拿掉 + g8:记录在、旧存档写着在运行(开始和心跳都在 T 前)。放行以后才把页面导航到 LIVE(页面在登记之后才打开):守门动手。
  //    接着:同传开始 → 读到在运行,提示拿掉(裁决第四节第 2 条);再刷新两次,都接着跑,守门不留后患(g8)
  await bgScenario('bootguard-a', { rec: 'tlt' }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    const raw0 = await x.old(S0, B0);
    const lg0 = logOf(inst);
    check('g1 起点:记录文件在起实例之前就放好了(启动前文件在、现在还在),运行日志有「开机守门在岗」(带着记录里的 T 和来源),旧存档写着在运行',
      x.had && lsHas(inst) && lg0.includes(`开机守门在岗:上次停下的记录还在(${bgIso(T)},来源 tlt)`) && JSON.parse(raw0).running === true && (await x.ins()) === raw0, { had: x.had, log: lg0.slice(-300) });
    if (!(await x.accept())) return;
    const stA = await statusUntil(inst, s => s.page === 'no_page', 8000);
    check('g1 放行以后(还没有 LIVE 页面):/status 是 no_page,守门还在岗(运行日志没有「开机守门下岗」),没有排着的停止,alerts 里没有那条提示',
      !!stA && !logOf(inst).includes('开机守门下岗') && stA.stop_pending === false && bgTold(stA).length === 0, stA && { page: stA.page, alerts: stA.alerts, sp: stA.stop_pending });
    if (!stA) return;
    const base = stA.alerts;
    const t1 = await navigate(c, sid, LIVE);   // 页面在登记之后才打开
    const up = await bgPageReady(c, sid, 25000);
    const mk = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('g1 页面起来:守门留了记号(window 和 sessionStorage 两处一样):at = T、开始和心跳是原来的、动手时间不早于导航', !!up && up.bootAt > t1 && !!mk && bgMarkOk(mk, T, S0, B0, t1), { up: !!up, mk });
    if (!up || !mk) return;
    check('g1 页面没在运行、也不在恢复中、开始时间是 0;存档是停(running false)、开始时间还是原来的', !up.running && !up.resumePending && !up.startedAt && !!up.stored && up.stored.running === false && up.stored.startedAt === S0, { running: up.running, startedAt: up.startedAt, stored: up.stored });
    const pl = await waitFor(async () => { const q = await ev(c, sid, PAGE, 3000); return q.log.some(m => m.includes(BG_STOPPED_BEFORE)) ? q : null; }, 15000, 200);
    check('g1 页面日志:有「页面加载前这次运行已经被停下了」,没有「自动恢复运行 / 开始自动续开」', !!pl && !pl.log.some(m => BG_RESUMED.test(m)), pl && pl.log);
    const told = await waitFor(() => logOf(inst).includes('开机守门拦下了一次'), 12000, 100);
    const stT = await statusUntil(inst, s => bgTold(s).length > 0, 8000);
    const extra = stT ? stT.alerts.filter(a => !base.some(b => b.text === a.text)) : [];
    const lg1 = logOf(inst);
    check('g1 运行日志有「开机守门拦下了一次」(T、开始、心跳、动手时间都写对);alerts 比放行后多出恰好一条:warn,文字就是那句中文,没有 🖥 那种「外部程序请求停止」,也没有发系统通知(notify.log 里没有这句)',
      !!told && lg1.includes(`开机守门拦下了一次:磁盘上留着上次停下(${bgIso(T)})之前的"在运行"(开始于 ${bgIso(S0)},心跳 ${bgIso(B0)}),已在页面脚本读它之前改成停(${bgIso(bgDid(mk.w))})`)
        && !!stT && extra.length === 1 && extra[0].level === 'warn' && extra[0].text === BG_TOLD && !stT.alerts.some(a => /^🖥/.test(a.text)) && !notesOf(inst).some(n => [n.title, n.subtitle, n.text].some(t => String(t).includes(BG_TOLD))), { extra, notes: notesOf(inst).length, alerts: stT && stT.alerts, log: lg1.split('\n').filter(l => /开机守门/.test(l)) });
    check('g1 守门下岗了(读到装好脚本的页面以后),只下岗一次', nOf(lg1, '开机守门下岗:已经从装好脚本的 LIVE Manager 页面读到状态') === 1, lg1.split('\n').filter(l => /开机守门/.test(l)));
    const stL = await statusUntil(inst, s => s.last_stop && s.last_stop.how === 'boot_guard', 10000);   // 后台小改合集:守门动手以后 /status 的 last_stop
    check('g1 后台小改合集:/status 的 last_stop 是 boot_guard / launcher / null,at 是 UTC 带毫秒的 ISO', !!stL && stL.last_stop.by === 'launcher' && stL.last_stop.request_id === null && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(stL.last_stop.at), stL && stL.last_stop);
    let bad = 0;
    const okR = await lsRounds(inst, 3, (i, s) => { if (s.stop_pending !== false || bgTold(s).length !== 1) bad++; });
    check('g1 再看三轮读状态:stop_pending 一直是假,提示一直只有一条(同一次启动只放一次);运行日志里提示原文和「拦下了一次」各只有一行', okR && bad === 0 && nOf(logOf(inst), BG_TOLD) === 1 && nOf(logOf(inst), '开机守门拦下了一次') === 1, { okR, bad });
    const jr = await lsShows(inst, 12000);
    check('g1 页面起来以后记录文件又在(导航到 LIVE Manager 先删,停着的页面读状态再记),at 不早于原来的 T', !!jr && jr.at >= T, { jr, T });
    // 不吵、不挡开始:同传开始回 200;页面在运行以后,"拦下了"那条提示拿掉(跑起来以后还说"请点开始"就不对了),记录作废,运行日志记一行
    const t2 = Date.now();
    const rg = await lsStart(inst);
    check('g1 这时发同传开始:回 200 accepted(不被 stop_pending 挡)', rg.status === 200 && rg.json && rg.json.accepted === 'start', rg.json);
    if (rg.status !== 200) return;
    const up2 = await pageUp(c, sid, t2, 25000);
    const run2 = await lsRunning(c, sid, 15000);
    const gone = await statusUntil(inst, s => bgTold(s).length === 0, 10000);
    const goneF = await lsGone(inst, 5000);
    check('g1 页面在运行以后:那条提示从 alerts 里拿掉了,运行日志记一行「已从 alerts 里拿掉」,记录文件作废', !!up2 && !!run2 && !!gone && goneF && logOf(inst).includes('开机守门:读到页面在运行,"这次打开没有自动接着运行"那条提示已从 alerts 里拿掉'), { up2: !!up2, run2: !!run2, gone: !!gone, goneF, alerts: gone && gone.alerts });
    if (!run2) return;
    const did0 = bgDid(mk.w), ss0 = mk.s;   // 记号没留下(守门没动手)时 did0 是 null:下面 g8 的断言判红,不抛异常
    // g8:再刷新两次。两次都接着跑(守门只管开机那一下,不留后患);window 上没有新记号,sessionStorage 那一份还是原来的(动手时间没变);记录文件不在;提示没有回来;「拦下了一次」还是一行
    for (const i of [1, 2]) {
      const tr = await navigate(c, sid, LIVE);
      const upr = await pageUp(c, sid, tr, 25000);
      const runr = await lsRunning(c, sid, 15000);
      const plr = await ev(c, sid, PAGE, 3000);
      const m = await ev(c, sid, BG_MARK, 3000);
      let badR = 0;
      const okRR = await lsRounds(inst, 2, (k, s) => { if (lsHas(inst) || bgTold(s).length) badR++; });
      check(`g8 第 ${i} 次刷新:接着跑(页面日志有恢复的一行),window 上没有新记号,sessionStorage 还是原来那一份(动手时间 ${did0} 没变),存档还在运行`, !!upr && !!runr && plr.log.some(q => BG_RESUMED.test(q)) && !m.w && m.s === ss0 && did0 !== null && bgDid(bgJson(m.s)) === did0 && !!m.stored && JSON.parse(m.stored).running === true, { upr: !!upr, runr: !!runr, log: plr.log, m });
      check(`g8 第 ${i} 次刷新后再看两轮:记录文件一直不在,提示没有回来,运行日志「拦下了一次」还是一行`, okRR && badR === 0 && nOf(logOf(inst), '开机守门拦下了一次') === 1, { okRR, badR });
      if (!runr) return;
    }
  });

  // ── g2 + 20 条带级别的页面日志:LIVE 页先在(没人装脚本),再放行。后台程序接管时装脚本之前先跑守门
  await bgScenario('bootguard-b', { rec: 'tlt' }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    const raw0 = await x.old(S0, B0);
    const t1 = await navigate(c, sid, LIVE);   // 页面先在:这时没有后台程序,没人装脚本
    const loaded = await waitFor(async () => { const q = await ev(c, sid, `({ boot: window.__bootAt || 0, fsa: !!window.FSA })`, 3000); return q.boot > t1 ? q : null; }, 8000, 50);
    check('g2 起点:LIVE 页已经在、页面脚本还没有(没有 window.FSA),存档是旧的"在运行",记录文件在,守门在岗', !!loaded && !loaded.fsa && (await x.ins()) === raw0 && lsHas(inst) && logOf(inst).includes('开机守门在岗'), { loaded });
    if (!loaded) return;
    const s0 = lsSnap(inst);
    if (!(await x.accept())) return;
    const up = await bgPageReady(c, sid, 25000);
    const mk = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('g2 页面先在、后台程序接管时装脚本之前先守门:记号在(window、sessionStorage 一样),页面没在运行,存档是停、开始时间是原来的,页面日志没有恢复的一行', !!up && !!mk && bgMarkOk(mk, T, S0, B0, t1) && !up.running && up.stored.running === false && up.stored.startedAt === S0 && !up.log.some(m => BG_RESUMED.test(m)) && up.bootAt === loaded.boot, { up, mk });
    if (!up || !mk) return;
    const stT = await statusUntil(inst, s => bgTold(s).length > 0, 10000);
    check('g2 运行日志有「拦下了一次」,alerts 里恰好一条提示(没有别的提示)', !!stT && stT.alerts.length === 1 && stT.alerts[0].level === 'warn' && stT.alerts[0].text === BG_TOLD && nOf(logOf(inst), '开机守门拦下了一次') === 1, stT && stT.alerts);
    const okR = await lsRounds(inst, 2);
    const s1 = lsSnap(inst);
    check('g2 页面起来、再看两轮:记录文件还在、一个字没变(没有导航事件,也没有重写:inode、修改时间、内容都一样)', okR && !!s0 && !!s1 && s0.ino === s1.ino && s0.mtimeMs === s1.mtimeMs && s0.raw === s1.raw, { okR, s0, s1 });
    // 20 条带级别的页面日志(裁决第四节第 2 条:合并提示超过 20 条要丢时,跳过这一条):页面这边摆 20 条 ⚠️ 的提示,都比那条提示新。
    // 合并以后是 21 条,要丢一条:丢的是最早的那条页面提示(01),不是它
    const n = await ev(c, sid, `(() => { const t = Date.now(); for (let i = 1; i <= 20; i++) FSA.state.log.push({ t: '', at: t - 20 + i, msg: '⚠️ 测试用页面提示 ' + String(i).padStart(2, '0') }); return FSA.state.log.length; })()`, 3000);
    const full = await statusUntil(inst, s => s.alerts.some(a => a.text === '⚠️ 测试用页面提示 20'), 10000);
    const txt = full ? full.alerts.map(a => a.text) : [];
    check('g2 摆 20 条带级别的页面日志(都比那条提示新):/status 一共 20 条,那条提示还在,最早的那条页面提示(01)让了位,02 到 20 都在',
      !!full && full.alerts.length === 20 && txt.includes(BG_TOLD) && !txt.includes('⚠️ 测试用页面提示 01') && Array.from({ length: 19 }, (_, i) => '⚠️ 测试用页面提示 ' + String(i + 2).padStart(2, '0')).every(m => txt.includes(m)), { n, txt });
  });

  // ── g2b(裁决第五节第 1 条):守门拦下、提示出现以后,后台程序自己再记满 5 条以上别的提示("只留最近 5 条"那个上限),这一条提示还在;页面跑起来以后照旧拿掉。
  //    摆法:页面起来后是停着的,同传连发 6 次停止,每次带不同的 request_id(fill-1 … fill-6)。页面停着,每次都回 409 not_running,
  //    launcher 当场记一条「🖥 …请求停止,没有执行:not_running(request_id=fill-N)」(同步记在回话之前,不靠睡眠、不靠读状态的节奏);编号不同,不会被合并成一条。
  //    不加那个「跳过这一条」时:6 条别的进来,这一条是最早的,第 5 条进来(共 6 条)就被丢。能咬住的是 note() 里 findIndex(x => x.base !== GUARD_TOLD) 那一句
  await bgScenario('bootguard-d', { rec: 'tlt' }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    await x.old(S0, B0);
    if (!(await x.accept())) return;
    await navigate(c, sid, LIVE);
    const up = await bgPageReady(c, sid, 25000);
    const stT = up ? await statusUntil(inst, s => bgTold(s).length > 0, 10000) : null;
    check('g2b 起点:守门拦下了,页面停着,alerts 里有那条提示', !!up && !up.running && !!stT, { up: !!up, alerts: stT && stT.alerts });
    if (!stT) return;
    const codes = [];
    for (let i = 1; i <= 6; i++) { const r = await ctl(inst, 'stop', { source: 'tlt', headers: { 'X-FSA-Request-Id': 'fill-' + i } }); codes.push(r.status); }
    const sF = await statusUntil(inst, s => s.alerts.some(a => a.text.includes('request_id=fill-6)')), 8000);
    const txt = sF ? sF.alerts.map(a => a.text) : [];
    check('g2b 页面停着连发 6 次停止(request_id fill-1 … fill-6),都回 409:后台程序自己记的提示已经超过 5 条(fill-1 被丢,fill-6 在),那条提示还在(没被挤掉)',
      codes.every(q => q === 409) && !!sF && txt.includes(BG_TOLD) && txt.some(m => m.includes('request_id=fill-6)')) && !txt.some(m => m.includes('request_id=fill-1)')), { codes, txt });
    const okR = await lsRounds(inst, 2);
    const sR = await inst.status();
    check('g2b 再看两轮读状态:那条提示还在,运行日志里「拦下了一次」仍只有一行', okR && bgTold(sR).length === 1 && nOf(logOf(inst), '开机守门拦下了一次') === 1, { okR, alerts: sR && sR.alerts });
    // 页面跑起来以后照旧拿掉
    const t2 = Date.now();
    const rg = await lsStart(inst);
    check('g2b 这时发同传开始:回 200 accepted', rg.status === 200 && rg.json && rg.json.accepted === 'start', rg.json);
    if (rg.status !== 200) return;
    const up2 = await pageUp(c, sid, t2, 25000);
    const run2 = await lsRunning(c, sid, 15000);
    const gone = await statusUntil(inst, s => bgTold(s).length === 0, 10000);
    check('g2b 页面在运行以后:那条提示照旧从 alerts 里拿掉了,运行日志记一行「已从 alerts 里拿掉」', !!up2 && !!run2 && !!gone && logOf(inst).includes('开机守门:读到页面在运行,"这次打开没有自动接着运行"那条提示已从 alerts 里拿掉'), { up2: !!up2, run2: !!run2, gone: !!gone });
  });

  // ── g1b:守门动手以后页面再跳转一次,提示和运行日志那一行还在(记号的 sessionStorage 那一份)。
  //    导航到 LIVE?slow=6000:守门在文档一创建时动手,页面脚本晚 6 秒才装,后台程序读不到这个文档;趁脚本还没装,马上再导航一次:window 上的记号就没了,sessionStorage 那一份跟着标签页还在
  await bgScenario('bootguard-c', { rec: 'tlt' }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    await x.old(S0, B0);
    check('g1b 起点:记录文件在,守门在岗', x.had && lsHas(inst) && logOf(inst).includes('开机守门在岗'));
    if (!(await x.accept())) return;
    const stA = await statusUntil(inst, s => s.page === 'no_page', 8000);
    if (!stA) { check('g1b 放行以后 /status 是 no_page', false); return; }
    const t1 = await navigate(c, sid, LIVE + '?slow=6000');
    const hit = await waitFor(async () => { const m = await ev(c, sid, `({ m: !!window.__FSA_RESUME_GUARD__, fsa: !!window.FSA, ss: sessionStorage.getItem('fsa.resumeGuard'), boot: window.__bootAt || 0 })`, 2000).catch(() => null); return m && m.m ? m : null; }, 8000, 30);
    const lg = logOf(inst);
    check('g1b 守门在新文档一创建时动手了:window 上和 sessionStorage 里都有记号,这时页面脚本还没装(没有 window.FSA),后台程序还没说过「拦下了」、alerts 里还没有那条提示',
      !!hit && !!hit.ss && !hit.fsa && !lg.includes('开机守门拦下了一次') && bgTold(await inst.status()).length === 0, { hit, log: lg.split('\n').filter(l => /开机守门/.test(l)) });
    if (!hit || !hit.ss || hit.fsa) return;
    const did = JSON.parse(hit.ss).did;
    const t2 = await navigate(c, sid, LIVE);   // 趁脚本还没装,马上再跳转一次:window 上的记号没了
    const up = await pageUp(c, sid, t2, 25000);
    const m = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('g1b 再跳转以后新页面起来:window 上没有记号了,sessionStorage 那一份还在、动手时间没变(第二次没有再动手),页面是停着的', !!up && !!m && !m.w && !!m.s && JSON.parse(m.s).did === did && !up.running && up.stored.running === false && up.stored.startedAt === S0 && up.bootAt > t2, { up: !!up, m });
    const told = await waitFor(() => logOf(inst).includes('开机守门拦下了一次'), 12000, 100);
    const stT = await statusUntil(inst, s => bgTold(s).length > 0, 8000);
    check('g1b 后台程序读到的记号只能来自 sessionStorage:运行日志有「拦下了一次」(动手时间对得上),alerts 里恰好一条提示(只放一次)', !!told && logOf(inst).includes(`已在页面脚本读它之前改成停(${bgIso(did)})`) && !!stT && bgTold(stT).length === 1 && nOf(logOf(inst), BG_TOLD) === 1, { told: !!told, alerts: stT && stT.alerts });
  });

  // ── 两个 LIVE 标签页(反方「直播安全」第 8 节第 2 条):冷启动时两页都已经在、都没装脚本、都读到旧存档。两页都停着起来,提示只有一条
  await bgScenario('bootguard-two', { rec: 'tlt' }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    const raw0 = await x.old(S0, B0);
    const { targetId } = await c.send('Target.createTarget', { url: LIVE });
    const sidB = await attachTab(c, targetId);
    const t1 = await navigate(c, sid, LIVE);
    const both = await waitFor(async () => { const a = await ev(c, sid, `({ boot: window.__bootAt || 0, fsa: !!window.FSA })`, 3000), b = await ev(c, sidB, `({ boot: window.__bootAt || 0, fsa: !!window.FSA })`, 3000); return a.boot > t1 && b.boot > 0 ? [a, b] : null; }, 10000, 100);
    check('两页 起点:两个 LIVE 页都在、都没有页面脚本,存档是旧的"在运行",记录文件在,守门在岗', !!both && !both[0].fsa && !both[1].fsa && (await x.ins()) === raw0 && lsHas(inst) && logOf(inst).includes('开机守门在岗'), both);
    if (!both) return;
    if (!(await x.accept())) return;
    const pa = await bgPageReady(c, sid, 25000), pb = await bgPageReady(c, sidB, 25000);
    check('两页 两页的页面脚本都装好了,都没在运行,存档是停(开始时间是原来的)', !!pa && !!pb && !pa.running && !pb.running && pa.stored.running === false && pb.stored.running === false && pa.stored.startedAt === S0 && pb.stored.startedAt === S0, { pa: pa && pa.stored, pb: pb && pb.stored });
    const ma = await ev(c, sid, BG_MARK, 3000), mb = await ev(c, sidB, BG_MARK, 3000);
    const marks = [ma, mb].filter(m => m.w);
    check('两页 守门至少在一页留了记号(存档是共用的,先到的那一页动手),留了的记号 at 都是 T、开始和心跳是原来的', marks.length >= 1 && marks.every(m => bgMarkOk(m, T, S0, B0, 0)), { ma, mb });
    const stT = await statusUntil(inst, s => bgTold(s).length > 0, 10000);
    const okR = await lsRounds(inst, 3);
    const stN = await inst.status();
    check('两页 alerts 里提示只有一条(再看三轮还是一条);运行日志「拦下了一次」和提示原文各一行;没有排着的停止', !!stT && okR && bgTold(stN).length === 1 && nOf(logOf(inst), '开机守门拦下了一次') === 1 && nOf(logOf(inst), BG_TOLD) === 1 && stN.stop_pending === false, { alerts: stN.alerts });
  });

  // ── 规矩 1 的正面测试(裁决第四节):守门在岗时碰到已经装了脚本、正在运行的页面,什么都不许动。
  //    放行之前测试自己把真的页面脚本装进 LIVE 页并让它在运行,存档的开始和心跳在 T 之前。断言:页面一直在运行、存档一个字没变、没有记号。
  //    注意(11-29 故意改坏一轮的结论):这条咬不住守门小脚本里的 `if (window.FSA) return 0`(M3 拿掉它也不红)。
  //    后台程序放行连上以后,接管 LIVE 页(装脚本之前才跑守门)和第一轮读状态是同时开始的,读状态读到「已装好脚本、在运行」的页面就先让守门下岗了,
  //    接管这边轮到装脚本时守门已经不在岗,守门小脚本根本没在这一页上跑过。所以这条测的是「读到在运行的页面就下岗、不拦、不提示」;
  //    第 2 条本身由 [guard] 组里「BOOT_GUARD 守门第 2 条」那两条守着(直接拿 launcher.mjs 里的小脚本原文在 vm 里跑)。
  //    页面自己的心跳会把存档的心跳改成现在,那样守门的第 6 条(心跳不晚于 T)也会拦住它,测试就咬不到"已装脚本"那一条了:
  //    所以先在页面里挡掉页面脚本对 fsa.v3 的"在运行"写入(Storage.prototype.setItem 只放过 running 为假的写入;守门写的是 running:false,照常放过,看得见)
  await bgScenario('bootguard-r1', { rec: 'tlt' }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    const raw0 = await x.old(S0, B0);
    const t1 = await navigate(c, sid, LIVE);
    const loaded = await waitFor(async () => { const q = await ev(c, sid, `({ boot: window.__bootAt || 0, fsa: !!window.FSA })`, 3000); return q.boot > t1 ? q : null; }, 8000, 50);
    if (!loaded) { check('规矩1 起点:LIVE 页起来了', false); return; }
    await ev(c, sid, `(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (this === localStorage && k === 'fsa.v3') { try { if (JSON.parse(v).running) return; } catch (e) {} } return o.apply(this, arguments); }; return 1; })()`, 3000);
    await ev(c, sid, bgWrap(fs.readFileSync(SCRIPT, 'utf8')), 30000);   // 装真的页面脚本(后台程序也是这样装:wrap 以后 Runtime.evaluate);存档写着在运行、心跳新:页面起来就接着跑
    const run0 = await lsRunning(c, sid, 20000);
    check('规矩1 起点:放行之前页面脚本已经装好、在运行(接着跑的日志有),存档还是测试摆的那一份(页面的"在运行"写入被挡掉了),记录文件在,守门在岗,还没连上', !!run0 && run0.log.some(m => BG_RESUMED.test(m)) && (await x.ins()) === raw0 && lsHas(inst) && logOf(inst).includes('开机守门在岗') && !logOf(inst).includes('闪购助手已就绪'), { run0: run0 && run0.log, same: (await x.ins()) === raw0 });
    if (!run0) return;
    if (!(await x.accept())) return;
    // 守门在岗时第一次读到状态,页面在运行:运行日志的那一行(裁决第四节第 7 条)。这行出现 = 后台程序接管这一页时守门在岗、读到的是在运行的页面
    const first = await waitFor(() => logOf(inst).includes('开机守门:在岗时第一次读到状态,页面在运行'), 12000, 100);
    let bad = 0, nRun = 0;
    const okR = await lsRounds(inst, 3, async () => { const q = await ev(c, sid, PAGE, 3000); const m = await ev(c, sid, BG_MARK, 3000); if (!(q.fsa && q.running)) bad++; else nRun++; if (m.w || m.s !== null) bad++; });
    const mk = await ev(c, sid, BG_MARK, 3000);
    const st = await inst.status();
    check('规矩1 守门在岗、碰到已装脚本且在运行的页面:一直在运行(三轮都在),存档一个字没变(还是 running 为真、和测试摆的一样),没有记号(window、sessionStorage 都没有)', !!first && okR && bad === 0 && nRun === 3 && mk.stored === raw0 && !mk.w && mk.s === null, { first: !!first, okR, bad, nRun, mk });
    check('规矩1 后台程序这边:没有说「拦下了一次」,alerts 里没有那条提示,/status 说在运行,守门下岗了', !logOf(inst).includes('开机守门拦下了一次') && bgTold(st).length === 0 && st.running === true && logOf(inst).includes('开机守门下岗:已经从装好脚本的 LIVE Manager 页面读到状态'), { running: st.running, alerts: st.alerts });
  });

  // ── 存档本来就是停的(running false):守门什么都不做、不多一个字;没有记号、没有提示(记号只在动手的那一刻写)。
  //    顺手摆一个"别的 T 留下的旧记号"在这个标签页的 sessionStorage 里(假冷启动、Chrome 恢复出来的标签页上会有):提示只在记号里的 T 等于这次守门手里的 T 时才发(裁决第四节第 4 条),所以也不发
  await bgScenario('bootguard-stopped', { rec: 'tlt' }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    const raw0 = await x.old(S0, B0, false);
    const stale = JSON.stringify({ at: T - 3600e3, startedAt: S0 - 3600e3, savedAt: B0 - 3600e3, did: B0 - 3590e3 });
    await ev(c, sid, `(sessionStorage.setItem('fsa.resumeGuard', ${JSON.stringify(stale)}), 1)`, 3000);
    check('停着 起点:存档是停(running false),记录文件在,守门在岗;这个标签页的 sessionStorage 里有一份别的 T 留下的旧记号', x.had && lsHas(inst) && logOf(inst).includes('开机守门在岗') && JSON.parse(raw0).running === false && (await x.ins()) === raw0 && (await ev(c, sid, `sessionStorage.getItem('fsa.resumeGuard')`, 3000)) === stale);
    if (!(await x.accept())) return;
    const stA = await statusUntil(inst, s => s.page === 'no_page', 8000);
    if (!stA) { check('停着 放行以后 /status 是 no_page', false); return; }
    const t1 = await navigate(c, sid, LIVE);
    const up = await bgPageReady(c, sid, 25000);
    const m = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('停着 页面起来:没在运行,window 上没有记号,存档还是停、开始时间和心跳都没动(守门没写它,savedAt 没被改成现在)', !!up && up.bootAt > t1 && !up.running && !m.w && !!m.stored && JSON.parse(m.stored).running === false && JSON.parse(m.stored).startedAt === S0 && JSON.parse(m.stored).savedAt === B0, { up: !!up, m });
    if (!up) return;
    const retired = await waitFor(() => logOf(inst).includes('开机守门下岗:已经从装好脚本的 LIVE Manager 页面读到状态'), 12000, 100);
    let bad = 0;
    const okR = await lsRounds(inst, 2, (i, s) => { if (bgTold(s).length) bad++; });
    const m2 = await ev(c, sid, BG_MARK, 3000);
    const lg = logOf(inst);
    check('停着 后台程序读到了页面(守门下岗那一行),再看两轮:alerts 里没有那条提示(旧记号的 T 对不上,不发),运行日志没有「拦下了一次」;旧记号原样在、没有新的', !!retired && okR && bad === 0 && !lg.includes('开机守门拦下了一次') && !lg.includes(BG_TOLD) && m2.s === stale && !m2.w, { retired: !!retired, okR, bad, m2 });
  });

  // ── 不拦的几种:守门在岗(或本来就没在岗)、旧存档写着在运行,但按规矩不能动:页面接着跑(和今天一样),没有记号,存档不被守门改。
  //    g3 没有记录(Chrome 崩了重开)、g4 开始比 T 晚(停止以后又点过开始)、g5 心跳比 T 晚(记录不可信)、g7 T 在将来(没有 1 分钟的宽限)
  for (const cs of [
    { id: 'g3', name: 'bootguard-g3', label: '没有记录文件(像 Chrome 崩了重开)', rec: false, store: T => [T - 50e3, T - 10e3], duty: false },
    { id: 'g4', name: 'bootguard-g4', label: '存档的开始时间比 T 晚 5 秒(停止以后又点过开始,以开始为准)', rec: 'tlt', store: T => [T + 5e3, T + 8e3], duty: true },
    { id: 'g5', name: 'bootguard-g5', label: '开始比 T 早、心跳比 T 晚 4 秒(停止以后它还在跑,记录不可信)', rec: 'tlt', store: T => [T - 50e3, T + 4e3], duty: true },
    { id: 'g7', name: 'bootguard-g7', label: '记录里的 T 在将来(45 秒后;不留宽限),存档的时间按现在往前算', rec: 'tlt', recAt: () => Date.now() + 45e3, store: () => { const n = Date.now(); return [n - 50e3, n - 10e3]; }, duty: false, startLog: /last-stop\.json 里的时间在将来\(/ },
  ]) {
    await bgScenario(cs.name, { rec: cs.rec, recAt: cs.recAt }, async x => {
      const { inst, c, sid, T } = x, [S0, B0] = cs.store(T);
      const raw0 = await x.old(S0, B0);
      const lg0 = logOf(inst);
      check(`${cs.id} 起点(${cs.label}):${cs.rec ? (cs.duty ? '记录文件在起实例之前放好,守门在岗' : '记录文件起来时就被删了(启动日志有说明),守门不在岗') : '没有记录文件,守门不在岗'};旧存档写着在运行`,
        (cs.duty ? x.had && lsHas(inst) && lg0.includes('开机守门在岗') : !lg0.includes('开机守门在岗') && !lsHas(inst) && (!cs.rec || (x.had && cs.startLog.test(lg0)))) && (await x.ins()) === raw0, { had: x.had, has: lsHas(inst), log: lg0.split('\n').filter(l => /last-stop|开机守门|停下的记录/.test(l)) });
      if (!(await x.accept())) return;
      const stA = await statusUntil(inst, s => s.page === 'no_page', 8000);
      if (!stA) { check(`${cs.id} 放行以后 /status 是 no_page`, false); return; }
      const t1 = await navigate(c, sid, LIVE);
      const up = await bgPageReady(c, sid, 25000);
      const run = up ? await lsRunning(c, sid, 15000) : null;
      const m = up ? await ev(c, sid, BG_MARK, 3000) : null;
      check(`${cs.id} 页面起来:接着跑(页面日志有恢复的一行),没有记号(window、sessionStorage 都没有),存档还在运行、开始时间没变`, !!up && !!run && up.bootAt > t1 && run.log.some(q => BG_RESUMED.test(q)) && !m.w && m.s === null && !!m.stored && JSON.parse(m.stored).running === true && JSON.parse(m.stored).startedAt === S0, { up: !!up, run: run && run.log, m });
      if (!run) return;
      if (cs.duty) {   // 守门在岗、第一轮读到页面在运行:运行日志那一行(证明守门真的在岗、碰上了接着跑的页面);读到在运行就把记录作废
        const first = await waitFor(() => logOf(inst).includes('开机守门:在岗时第一次读到状态,页面在运行'), 12000, 100);
        check(`${cs.id} 守门在岗、第一轮读到页面在运行:运行日志有那一行,守门下岗,记录文件作废(读到在运行就删)`, !!first && logOf(inst).includes('开机守门下岗:已经从装好脚本的 LIVE Manager 页面读到状态') && (await lsGone(inst, 8000)), logOf(inst).split('\n').filter(l => /开机守门/.test(l)));
      }
      let bad = 0;
      const okR = await lsRounds(inst, 3, (i, s) => { if (bgTold(s).length || lsHas(inst)) bad++; });
      const lg = logOf(inst);
      check(`${cs.id} 再看三轮:alerts 里没有那条提示,记录文件一直不在(页面在运行不记),运行日志没有「拦下了一次」,没有排着的停止`, okR && bad === 0 && !lg.includes('开机守门拦下了一次') && !lg.includes(BG_TOLD) && (await inst.status()).stop_pending === false, { okR, bad });
    });
  }

  // ── g6 记录过期(31 分钟前):启动时就删、记一行、守门不在岗,页面里没有记号,存档的心跳没被守门改成现在。
  //    (存档的时间按 T 往前摆:这样守门要是误用了过期的记录,开始和心跳都在 T 之前,它就会动手;页面自己因为心跳太旧本来就不接着跑,所以这里不断言接着跑,看的是守门的指纹)
  await bgScenario('bootguard-g6', { rec: 'tlt', recAt: () => Date.now() - 31 * 60e3 }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    const raw0 = await x.old(S0, B0);
    const lg0 = logOf(inst);
    check('g6 起点:记录(31 分钟前)在起实例之前放好,启动时就被删了,运行日志有「已超过 30 分钟」一行,守门不在岗;旧存档写着在运行', x.had && !lsHas(inst) && /上次停下的记录\(.*\)已超过 30 分钟,用不上了,删掉/.test(lg0) && !lg0.includes('开机守门在岗') && (await x.ins()) === raw0, { had: x.had, has: lsHas(inst), log: lg0.split('\n').filter(l => /last-stop|停下的记录|开机守门/.test(l)) });
    if (!(await x.accept())) return;
    const stA = await statusUntil(inst, s => s.page === 'no_page', 8000);
    if (!stA) { check('g6 放行以后 /status 是 no_page', false); return; }
    const t1 = await navigate(c, sid, LIVE);
    const up = await bgPageReady(c, sid, 25000);
    const m = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('g6 页面起来:没有记号(window、sessionStorage 都没有),存档的心跳还是原来的(守门要是动手会改成现在),开始时间没变', !!up && up.bootAt > t1 && !m.w && m.s === null && !!m.stored && JSON.parse(m.stored).savedAt === B0 && JSON.parse(m.stored).startedAt === S0, { up: !!up, m });
    const okR = await lsRounds(inst, 2);
    const st = await inst.status();
    check('g6 再看两轮:alerts 里没有那条提示,运行日志里没有任何「开机守门」', okR && bgTold(st).length === 0 && !logOf(inst).includes('开机守门'), { okR, alerts: st && st.alerts });
  });

  // ── g9:连接断过以后守门不上场(这是界线,写下来免得以后有人以为是毛病):放行、连上以后掐断一次连接,等运行日志里「已重新连上」,再把页面导航到 LIVE:接着跑(和今天一样),没有记号
  await bgScenario('bootguard-g9', { rec: 'tlt' }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    const raw0 = await x.old(S0, B0);
    check('g9 起点:记录文件在起实例之前放好,守门在岗,旧存档写着在运行', x.had && lsHas(inst) && logOf(inst).includes('开机守门在岗') && (await x.ins()) === raw0);
    if (!(await x.accept())) return;
    const stA = await statusUntil(inst, s => s.page === 'no_page', 8000);
    if (!stA) { check('g9 放行以后 /status 是 no_page', false); return; }
    const n0 = nOf(logOf(inst), BACK);
    await pxy(inst, 'drop');
    const back = await backCount(inst, n0 + 1, 20000);
    check('g9 掐断一次连接:运行日志有「连接断了」「已重新连上」,守门下岗(原因是连接断了、重连以后不再上岗)', !!back && logOf(inst).includes(LOST) && logOf(inst).includes('开机守门下岗:和专用 Chrome 的连接断了(重连以后不再上岗)'), logOf(inst).split('\n').filter(l => /开机守门|连接|重新连上/.test(l)));
    if (!back) return;
    const t1 = await navigate(c, sid, LIVE);
    const up = await bgPageReady(c, sid, 25000);
    const run = up ? await lsRunning(c, sid, 15000) : null;
    const m = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('g9 页面导航到 LIVE:接着跑(和今天一样),没有记号,存档还在运行、开始时间没变;旧连接登记的守门没留下', !!up && !!run && up.bootAt > t1 && run.log.some(q => BG_RESUMED.test(q)) && !m.w && m.s === null && JSON.parse(m.stored).running === true && JSON.parse(m.stored).startedAt === S0, { up: !!up, run: run && run.log, m });
    const okR = await lsRounds(inst, 2);
    check('g9 再看两轮:alerts 里没有那条提示,运行日志没有「拦下了一次」', okR && bgTold(await inst.status()).length === 0 && !logOf(inst).includes('开机守门拦下了一次'));
  });
});

// ───────────── 第三组 bootguard-hot:热路径一步不多走(设计 6.2 组三 + 反方给的摆法)─────────────
// 直播中该接着跑的都照旧:后台程序不是自己新开 Chrome(接管已开着的 Chrome、Chrome 开着只是一时连不上)时,守门不在岗,
// 页面刷新、点开始带的刷新、换后台程序(热更新)、从别的页跳回 LIVE,都和没有这个功能时一样接着跑。
// 其余几件(两个 LIVE 标签页、慢刷新、连接断了重连以后守门不再上场)前面两组已经写了:laststop-i / laststop-j(两个标签页)、laststop-f 的 m1 / m2(慢刷新)、bootguard-g9(连接断了),
// 这一组不重复写。
// 目录:每个场景一个新目录(名字带 bootguard-hot-);之前不能发过停止(h2),所以 h2 的场景里没有任何同传 / 面板停止。
const hotRunJson = inst => { try { return JSON.parse(fs.readFileSync(path.join(inst.dir, 'run.json'), 'utf8')); } catch { return null; } };
// 换后台程序(SIGUSR2,模拟热更新;Chrome 不动):旧的退了以后马上调一次 plant(要在"旧的退了、新的还没起来"那一段放东西就靠它,配 --swap-gap),
// 等新的起来(run.json 里 launcherSwaps 加一、/status 回话)。返回 { gone, ri, up },哪一步没成功就是假值
async function hotSwap(inst, plant) {
  const r0 = hotRunJson(inst), oldPid = r0.launcherPid, swaps0 = r0.launcherSwaps || 0;
  process.kill(inst.child.pid, 'SIGUSR2');
  const gone = await waitFor(() => !alive(oldPid), 10000, 20);
  if (gone && plant) plant();
  const ri = await waitFor(() => { const j = hotRunJson(inst); return j && j.launcherPid !== oldPid && (j.launcherSwaps || 0) === swaps0 + 1 ? j : null; }, 25000, 50);
  const up = ri ? await waitFor(async () => { const s = await inst.status(); return s && s.updated_at ? s : null; }, 15000, 200) : null;
  return { gone: !!gone, ri, up };
}
// 起始页(同站的非 LIVE 页,partner)开着的场景:新目录、起实例(真的页面脚本)、连起始页那个标签页。fn(inst, c, sid)
async function hotPartner(name, extra, fn) {
  let inst = null, c = null;
  try {
    const dir = path.join(WORK, name);
    if (path.dirname(dir) !== WORK) throw new Error('场景目录不在 WORK 下:' + dir);
    fs.rmSync(dir, { recursive: true, force: true });
    inst = await launch(name, ['--url', PARTNER_URL, '--start-match', SITE_RE, '--shop-match', SHOP_RE, ...extra]);
    instances.push(inst);
    const pt = await waitFor(async () => (await tabsOf(inst)).find(p => p.url.startsWith(MOCK + '/partner/')), 15000, 100);
    check(`${name}:起始页(同站的非 LIVE 页)开着`, !!pt, pt && pt.url);
    if (!pt) return;
    c = await cdpConnect(guardPort(inst.info.cdpPort));
    const sid = await attachTab(c, pt.id);
    await c.send('Page.enable', {}, sid);
    const noPage = await statusUntil(inst, s => s.page === 'no_page', 15000);
    check(`${name}:/status 是 no_page(没有 LIVE 页面)`, !!noPage, noPage && noPage.page);
    if (!noPage) return;
    await fn(inst, c, sid);
  } catch (e) { check(`${name}:没有抛异常`, false, e.stack || e.message); }
  finally {
    try { if (c) c.close(); } catch {}
    if (inst) await inst.stop();
  }
}
// 页面里挡掉页面脚本对 fsa.v3 的"在运行"写入(同 bootguard-r1):页面自己的心跳会把存档的心跳改成现在,守门的第 6 条(心跳不晚于 T)就拦不住它了,
// "守门不该上场"这件事就测不出来。挡掉以后存档一直是挡之前的原文;导航以后新页面里就没有这个挡板了
const HOT_BLOCK = `(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (this === localStorage && k === 'fsa.v3') { try { if (JSON.parse(v).running) return; } catch (e) {} } return o.apply(this, arguments); }; return 1; })()`;

await run('bootguard-hot', async () => {
  // ── h1 + 直播中刷新:同传开始 → 在运行 → 挡掉存档的"在运行"写入(存档定格)→ 往目录里塞一条"错的"记录(T = 现在,开始和心跳都在 T 前,守门要是上了岗就会拦)
  //    → 换后台程序(它启动时读到这条记录)。页面没刷新、一直在运行、存档一个字没变、没有记号;新后台程序把记录删了。之后刷新一次页面:接着跑,没有记号,没有守门的日志和提示
  await lsScenario('bootguard-hot-a', async (inst, c, sid) => {
    const t0 = Date.now();
    const r0 = await ctl(inst, 'start', { source: 'tlt' });
    await pageUp(c, sid, t0);
    const run0 = await lsRunning(c, sid);
    check('h1 起点:同传开始 200,页面在运行,没有记录文件', r0.status === 200 && !!run0 && !lsHas(inst), { r: r0.json, running: !!run0, has: lsHas(inst) });
    if (!run0) return;
    await ev(c, sid, HOT_BLOCK, 3000);
    const raw0 = await ev(c, sid, `localStorage.getItem('fsa.v3')`, 3000);
    const st0 = JSON.parse(raw0), boot0 = run0.bootAt;
    const T = Date.now();
    lsWrite(inst.dir, { at: T, source: 'tlt' });
    check('h1 起点:存档是在运行(开始、心跳都不晚于 T),错的记录(T = 现在)放好了', st0.running === true && st0.startedAt > 0 && st0.startedAt < T && st0.savedAt <= T && lsHas(inst) && !!lsRead(inst) && lsRead(inst).at === T, { st0, T });
    const sw = await hotSwap(inst);
    check('h1 换后台程序:旧的退了,新的起来了,/status 回话了', sw.gone && !!sw.ri && !!sw.up, sw);
    if (!sw.up) return;
    const okR = await lsRounds(inst, 2);
    const goneH = await lsGone(inst, 8000);   // 只有读过它的后台程序才会删它:删了 = 新的启动时读到了它,第一轮读状态看到页面在运行就作废
    const q1 = await ev(c, sid, PAGE, 5000), m1 = await ev(c, sid, BG_MARK, 3000), st1 = await inst.status();
    const lg1 = logOf(inst);
    check('h1 新后台程序读到那条记录、看到页面在运行就把它删了(用的是接管:运行日志「重新接管」两行,没有任何「开机守门」)', okR && goneH && nOf(lg1, '专用 Chrome 已在运行,重新接管') === 2 && !lg1.includes('开机守门'), { okR, goneH, log: lg1.split('\n').filter(l => /重新接管|开机守门|停下的记录|last-stop/.test(l)) });
    check('h1 页面没被碰:没刷新(启动时间没变)、一直在运行、存档一个字没变、没有记号(window、sessionStorage 都没有);/status 说在运行,没有那条提示,没有排着的停止',
      q1.bootAt === boot0 && q1.fsa && q1.running && m1.stored === raw0 && !m1.w && m1.s === null && st1.running === true && bgTold(st1).length === 0 && st1.stop_pending === false, { boot0, bootAt: q1.bootAt, running: q1.running, same: m1.stored === raw0, m1 });
    // 直播中刷新页面:接着跑(这时新页面里没有挡板了;守门要是错误地上了岗,存档开始 < T、心跳 ≤ T,它会把存档写成停)
    const t1 = Date.now();
    await navigate(c, sid, LIVE);
    const up = await pageUp(c, sid, t1, 25000);
    const run1 = up ? await lsRunning(c, sid, 15000) : null;
    const m2 = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('h1 直播中刷新页面:接着跑(页面日志有恢复的一行),开始时间还是原来的,没有记号', !!up && !!run1 && up.bootAt > t1 && run1.log.some(q => BG_RESUMED.test(q)) && !!m2 && !m2.w && m2.s === null && JSON.parse(m2.stored).running === true && JSON.parse(m2.stored).startedAt === st0.startedAt, { up: !!up, run: run1 && run1.log, m2 });
    let bad = 0;
    const okR2 = await lsRounds(inst, 3, (i, s) => { if (lsHas(inst) || bgTold(s).length) bad++; });
    check('h1 刷新以后再看三轮:记录文件一直不在(运行中不记),没有那条提示,运行日志没有「开机守门」「拦下了一次」', okR2 && bad === 0 && !logOf(inst).includes('开机守门'), { okR2, bad });
  });

  // ── h4 点开始带的刷新(换了后台程序以后):同传开始 → 同传停止(记录在,来源 tlt)→ 换后台程序(它读到这条记录)→ 页面没动、记录一个字没动
  //    (新的要是没读到这条记录,停着的页面会被它重记成 seen,文件就变了)→ 在页面里点面板的大按钮开始(带刷新):记录删掉,页面刷新后接着跑,没有记号、没有守门的日志和提示
  await lsScenario('bootguard-hot-d', async (inst, c, sid) => {
    let t = Date.now();
    const r0 = await ctl(inst, 'start', { source: 'tlt' });
    await pageUp(c, sid, t);
    const run0 = await lsRunning(c, sid);
    if (!run0) { check('h4 起点:同传开始后页面在运行', false, r0.json); return; }
    const rs = await ctl(inst, 'stop', { source: 'tlt' });
    const j1 = lsRead(inst), q1 = await lsStopped(c, sid);
    check('h4 起点:同传停止 200,记录文件在(来源 tlt),页面停着', rs.status === 200 && !!j1 && j1.source === 'tlt' && !!q1, { r: rs.json, j1, stopped: !!q1 });
    if (!j1 || !q1) return;
    const s0 = lsSnap(inst), boot0 = q1.bootAt;
    const sw = await hotSwap(inst);
    check('h4 换后台程序:旧的退了,新的起来了', sw.gone && !!sw.ri && !!sw.up, sw);
    if (!sw.up) return;
    const okR = await lsRounds(inst, 2);
    const s1 = lsSnap(inst), qs = await ev(c, sid, PAGE, 5000);
    check('h4 换了以后再看两轮:记录文件一个字没动(inode、修改时间、内容、来源 tlt 都一样:新的读到了它,没有把停着的页面重记成 seen);页面没刷新、还是停着;运行日志没有「开机守门」',
      okR && !!s0 && !!s1 && s0.ino === s1.ino && s0.mtimeMs === s1.mtimeMs && s0.raw === s1.raw && JSON.parse(s1.raw).source === 'tlt' && qs.bootAt === boot0 && !qs.running && !logOf(inst).includes('开机守门'), { okR, s0, s1, boot0, bootAt: qs.bootAt });
    if (!s1) return;
    t = Date.now();
    const click = await panelClick(c, sid);
    const goneD = await lsGone(inst, 4000);
    const up = await pageUp(c, sid, t, 25000);
    const runD = await lsRunning(c, sid, 15000);
    const m = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('h4 面板上点开始(带刷新):记录文件消失,页面刷新后在运行(开始时间比记录里的 T 晚),没有记号', !!click && goneD && !!up && !!runD && up.bootAt > t && !!m && !m.w && m.s === null && JSON.parse(m.stored).running === true && JSON.parse(m.stored).startedAt > j1.at, { click: !!click, goneD, up: !!up, run: !!runD, m, T: j1.at });
    let bad = 0;
    const okR2 = await lsRounds(inst, 3, (i, s) => { if (lsHas(inst) || bgTold(s).length) bad++; });
    check('h4 再看三轮:记录文件一直不在,没有那条提示,运行日志没有「开机守门」「拦下了一次」', okR2 && bad === 0 && !logOf(inst).includes('开机守门'), { okR2, bad });
  });

  // ── h2 热接管(反方给的摆法):接管方式起实例 → 标签页在同站的非 LIVE 页(起始页)→ 往 fsa.v3 写"在运行"的旧存档(开始 = T 前 50 秒,心跳 = T 前 10 秒)
  //    → 换后台程序,旧的退了以后(--swap-gap 5 秒的空档里)放一条能拦的记录(T = 现在往前 10 秒)→ 等新的起来 → 跳回 LIVE:接着跑,没有记号,之后记录被删。
  //    这个登录文件夹里之前不能发过停止:这个场景里没有任何同传 / 面板停止(存档里要是有比开始晚的 stopReq,页面会因为它不接着跑,跟守门无关)。
  //    换后台程序时没有 LIVE 页面,守门要是错上了岗就撤不掉(没有页面带回装好脚本的快照),跳回 LIVE 时它就会动手 → 这条变红
  await hotPartner('bootguard-hot-b', ['--swap-gap', '5000'], async (inst, c, sid) => {
    check('h2 起点:没发过停止(没有记录文件、没有 pending-stop.json、运行日志里没有「请求停止」),起始页上没有页面脚本',
      !lsHas(inst) && !fs.existsSync(path.join(inst.dir, 'pending-stop.json')) && !/请求停止/.test(logOf(inst)) && (await ev(c, sid, '!!window.FSA', 3000)) === false, { files: fs.readdirSync(inst.dir) });
    const T = Date.now() - 10e3, S0 = T - 50e3, B0 = T - 10e3;
    const raw0 = JSON.stringify({ running: true, paused: '', mode: 'live', savedAt: B0, startedAt: S0 });
    await ev(c, sid, `(localStorage.setItem('fsa.v3', ${JSON.stringify(raw0)}), 1)`, 3000);
    let planted = false;
    const sw = await hotSwap(inst, () => { lsWrite(inst.dir, { at: T, source: 'tlt' }); planted = lsHas(inst); });
    check('h2 换后台程序:旧的退了,记录在旧的退了以后、新的起来之前放好了,新的起来了', sw.gone && planted && !!sw.ri && !!sw.up, sw);
    if (!sw.up) return;
    const okR = await lsRounds(inst, 2);
    const lg1 = logOf(inst);
    const jr = lsRead(inst);
    check('h2 新后台程序接管了(「重新接管」两行:旧的一行、新的一行),没有任何「开机守门」;没有 LIVE 页面(no_page),记录文件还在(新的读到了它、没有页面可看所以没动);存档还是摆的那一份',
      okR && nOf(lg1, '专用 Chrome 已在运行,重新接管') === 2 && !lg1.includes('开机守门') && (await inst.status()).page === 'no_page' && !!jr && jr.at === T && (await ev(c, sid, `localStorage.getItem('fsa.v3')`, 3000)) === raw0, { okR, jr, log: lg1.split('\n').filter(l => /重新接管|开机守门/.test(l)) });
    const t1 = await navigate(c, sid, LIVE);
    const up = await pageUp(c, sid, t1, 30000);
    const run = up ? await lsRunning(c, sid, 15000) : null;
    const m = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('h2 标签页跳回 LIVE:接着跑(页面日志有「自动恢复运行」一类的行),window、sessionStorage 都没有记号,存档还在运行、开始时间没变', !!up && !!run && up.bootAt > t1 && run.log.some(q => BG_RESUMED.test(q)) && !!m && !m.w && m.s === null && JSON.parse(m.stored).running === true && JSON.parse(m.stored).startedAt === S0, { up: !!up, run: run && run.log, m });
    const goneF = await lsGone(inst, 10000);
    let bad = 0;
    const okR2 = await lsRounds(inst, 2, (i, s) => { if (bgTold(s).length) bad++; });
    const lg2 = logOf(inst);
    check('h2 之后记录被删(导航到 LIVE / 读到在运行),再看两轮:没有那条提示,运行日志没有「开机守门」「拦下了一次」', goneF && okR2 && bad === 0 && !lg2.includes('开机守门') && !lg2.includes('拦下了一次'), { goneF, okR2, bad });
  });

  // ── h3 Chrome 开着、调试口一时连不上(不带 --cold:后台程序走"等它",不自己开)。摆法同冷启动那一组:先放记录、再放旧存档,放行。守门不上场:接着跑,没有记号
  await bgScenario('bootguard-hot-c', { rec: 'tlt', locked: true }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    const raw0 = await x.old(S0, B0);
    const lg0 = logOf(inst);
    check('h3 起点:记录文件在起实例之前放好(启动时没被删),运行日志没有「开机守门」,旧存档写着在运行', x.had && lsHas(inst) && !lg0.includes('开机守门') && (await x.ins()) === raw0, { had: x.had, has: lsHas(inst), log: lg0.slice(-300) });
    if (!(await x.accept())) return;
    const stA = await statusUntil(inst, s => s.page === 'no_page', 10000);
    if (!stA) { check('h3 放行以后 /status 是 no_page', false); return; }
    const t1 = await navigate(c, sid, LIVE);
    const up = await bgPageReady(c, sid, 25000);
    const run = up ? await lsRunning(c, sid, 15000) : null;
    const m = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('h3 页面起来:接着跑(页面日志有恢复的一行),没有记号,存档还在运行、开始时间没变(和今天一样)', !!up && !!run && up.bootAt > t1 && run.log.some(q => BG_RESUMED.test(q)) && !!m && !m.w && m.s === null && JSON.parse(m.stored).running === true && JSON.parse(m.stored).startedAt === S0, { up: !!up, run: run && run.log, m });
    if (!run) return;
    const goneF = await lsGone(inst, 10000);
    let bad = 0;
    const okR = await lsRounds(inst, 2, (i, s) => { if (bgTold(s).length) bad++; });
    const lg = logOf(inst);
    check('h3 记录被删(读到在运行),再看两轮:没有那条提示,运行日志没有任何「开机守门」「拦下了一次」,没有排着的停止', goneF && okR && bad === 0 && !lg.includes('开机守门') && !lg.includes('拦下了一次') && (await inst.status()).stop_pending === false, { goneF, okR, bad });
  });
});

// ───────────── bootguard-edge:守门六条里前两组没咬到的几条(第三段补的)─────────────
// 前两组已经咬住:第 4 条(存档本来就停:bootguard-stopped)、第 5 条(开始比 T 晚:g4)、第 6 条(心跳比 T 晚:g5)。第 2 条(页面脚本已装就不动)bootguard-r1 咬不住(见那里的注释),由 [guard] 组的 BOOT_GUARD 两条守着。
// 这里补:第 1 条(不是 LIVE Manager 的页面、不是顶层页面都不动)、第 3 条(离 T 已经 30 分钟以上不动)、第 5、6 条的边界(开始等于 T 不动;心跳等于 T 要动)。
// 都是冷启动那一支(bgScenario 默认的),每个场景一个新目录(名字带 bootguard-edge-)。
await run('bootguard-edge', async () => {
  // ── 第 1 条:守门登记在这个标签页里,以后每个新文档都会跑它。放行以后:(a) 标签页跳到另一个不是 LIVE Manager 的页(/other?again=1),(b) 在这一页里嵌一个 LIVE Manager 的 iframe(不是顶层页面),
  //    存档都不能动、不能有记号;(c) 最后跳到 LIVE:守门还在岗,这才动手(没有这一步,前面两条"没动"可能只是守门早就下岗了)
  await bgScenario('bootguard-edge-a', { rec: 'tlt' }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    const raw0 = await x.old(S0, B0);
    check('g11 起点:记录文件在起实例之前放好,守门在岗,旧存档写着在运行', x.had && lsHas(inst) && logOf(inst).includes('开机守门在岗') && (await x.ins()) === raw0);
    if (!(await x.accept())) return;
    const stA = await statusUntil(inst, s => s.page === 'no_page', 8000);
    if (!stA) { check('g11 放行以后 /status 是 no_page', false); return; }
    // (a) 另一个不是 LIVE Manager 的页:守门的小脚本在新文档一创建时跑,但地址不对,什么都不许做
    const ta = await navigate(c, sid, MOCK + '/other?again=1');
    const onA = await waitFor(async () => (await ev(c, sid, 'location.search', 3000)) === '?again=1', 8000, 50);
    const ma = onA ? await ev(c, sid, BG_MARK, 3000) : null;
    check('g11a 标签页跳到另一个非 LIVE 页:存档一个字没动(还是在运行),window、sessionStorage 都没有记号(第 1 条:地址要是 LIVE Manager)', !!onA && !!ma && ma.stored === raw0 && !ma.w && ma.s === null, { onA: !!onA, ma });
    if (!ma) return;
    // (b) 不是顶层页面:在这个页面里嵌一个 LIVE Manager 的 iframe(同一个来源,守门也会在里面跑一次);iframe 里的地址对、没有 window.FSA,只有"顶层"那一条挡着它
    const fr = await ev(c, sid, `new Promise(res => { const f = document.createElement('iframe'); f.onload = () => { try { res({ href: f.contentWindow.location.href.slice(0, 60), fsa: !!f.contentWindow.FSA, mark: !!f.contentWindow.__FSA_RESUME_GUARD__, nonTop: f.contentWindow.top !== f.contentWindow, stored: localStorage.getItem('fsa.v3') }); } catch (e) { res({ err: String(e) }); } }; f.src = ${JSON.stringify(LIVE)}; document.body.appendChild(f); setTimeout(() => res({ err: 'timeout' }), 8000); })`, 12000);
    check('g11b 嵌一个 LIVE Manager 的 iframe(不是顶层页面):iframe 里没有页面脚本、没有记号,存档一个字没动(第 1 条:要是顶层页面)', !!fr && !fr.err && fr.href.startsWith(LIVE) && fr.fsa === false && fr.mark === false && fr.nonTop === true && fr.stored === raw0, fr);
    if (!fr || fr.err) return;
    const still = !logOf(inst).includes('开机守门下岗');
    // (c) 跳到 LIVE:守门还在岗(没人读到装好脚本的 LIVE 页面),这回它动手
    const t1 = await navigate(c, sid, LIVE);
    const up = await bgPageReady(c, sid, 25000);
    const mk = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('g11c 最后跳到 LIVE:守门一直在岗(前面没有「开机守门下岗」),这时动手:记号在、页面没在运行、存档是停', still && !!up && !!mk && up.bootAt > t1 && bgMarkOk(mk, T, S0, B0, ta) && !up.running && up.stored.running === false, { still, up: !!up, mk });
  });

  // ── 第 3 条:守门手里的 T 离现在已经 30 分钟以上:不动。T = 30 分钟减 25 秒前:起实例时记录还有效(守门在岗),等到离 T 超过 30 分钟(等的是这个看得见的条件,不是睡眠)再跳到 LIVE
  await bgScenario('bootguard-edge-b', { rec: 'tlt', recAt: () => Date.now() - (30 * 60e3 - 25e3) }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T - 10e3;
    const raw0 = await x.old(S0, B0);
    check('g12 起点:记录(T = 30 分钟减 25 秒前)在起实例之前放好、启动时还有效:守门在岗(运行日志有「开机守门在岗」),没有「已超过 30 分钟」;旧存档写着在运行',
      x.had && lsHas(inst) && logOf(inst).includes('开机守门在岗') && !logOf(inst).includes('已超过 30 分钟') && (await x.ins()) === raw0, { had: x.had, log: logOf(inst).split('\n').filter(l => /开机守门|停下的记录/.test(l)) });
    if (!(await x.accept())) return;
    const stA = await statusUntil(inst, s => s.page === 'no_page', 8000);
    if (!stA) { check('g12 放行以后 /status 是 no_page', false); return; }
    const aged = await waitFor(() => Date.now() - T > 30 * 60e3 + 500, 40000, 100);
    check('g12 等到离 T 超过 30 分钟,守门这时还在岗(没有「开机守门下岗」)', !!aged && !logOf(inst).includes('开机守门下岗'), { age: Date.now() - T });
    if (!aged) return;
    const t1 = await navigate(c, sid, LIVE);
    const up = await bgPageReady(c, sid, 25000);
    const m = up ? await ev(c, sid, BG_MARK, 3000) : null;
    // 不断言接着跑:等到离 T 超过 30 分钟时存档的心跳已经是 30 分钟以前,页面自己的规矩(10 到 30 分钟内才接着跑)本来就不接着跑,会把存档改成停。
    // 所以看守门的指纹(同 g6):没有记号,存档的心跳(savedAt)和开始时间都还是原来的(页面自己只改 running,守门动手会把 savedAt 改成现在)
    check('g12 页面起来:没有记号(window、sessionStorage 都没有),存档的心跳和开始时间还是原来的(第 3 条:离 T 到 30 分钟以上守门不动手;动手的话 savedAt 会变)', !!up && !!m && up.bootAt > t1 && !m.w && m.s === null && !!m.stored && JSON.parse(m.stored).savedAt === B0 && JSON.parse(m.stored).startedAt === S0, { up: !!up, m });
    const okR = await lsRounds(inst, 2);
    check('g12 再看两轮:alerts 里没有那条提示,运行日志没有「拦下了一次」', okR && bgTold(await inst.status()).length === 0 && !logOf(inst).includes('开机守门拦下了一次'));
  });

  // ── 第 5、6 条的边界:开始时间等于 T → 不动(宁可漏),接着跑;心跳等于 T → 要动(不晚于 T),拦下
  await bgScenario('bootguard-edge-c', { rec: 'tlt' }, async x => {
    const { inst, c, sid, T } = x, S0 = T, B0 = T;
    const raw0 = await x.old(S0, B0);
    check('g4e 起点:存档的开始时间等于 T、心跳也等于 T,记录文件在,守门在岗', x.had && lsHas(inst) && logOf(inst).includes('开机守门在岗') && (await x.ins()) === raw0);
    if (!(await x.accept())) return;
    const stA = await statusUntil(inst, s => s.page === 'no_page', 8000);
    if (!stA) { check('g4e 放行以后 /status 是 no_page', false); return; }
    const t1 = await navigate(c, sid, LIVE);
    const up = await bgPageReady(c, sid, 25000);
    const run = up ? await lsRunning(c, sid, 15000) : null;
    const m = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('g4e 开始时间等于 T:不动(第 5 条是「早于」,相等不动),接着跑,没有记号,存档还在运行、开始时间没变', !!up && !!run && up.bootAt > t1 && run.log.some(q => BG_RESUMED.test(q)) && !!m && !m.w && m.s === null && JSON.parse(m.stored).running === true && JSON.parse(m.stored).startedAt === S0, { up: !!up, run: run && run.log, m });
  });
  await bgScenario('bootguard-edge-d', { rec: 'tlt' }, async x => {
    const { inst, c, sid, T } = x, S0 = T - 50e3, B0 = T;
    const raw0 = await x.old(S0, B0);
    check('g5e 起点:存档的开始时间在 T 前 50 秒、心跳等于 T,记录文件在,守门在岗', x.had && lsHas(inst) && logOf(inst).includes('开机守门在岗') && (await x.ins()) === raw0);
    if (!(await x.accept())) return;
    const stA = await statusUntil(inst, s => s.page === 'no_page', 8000);
    if (!stA) { check('g5e 放行以后 /status 是 no_page', false); return; }
    const t1 = await navigate(c, sid, LIVE);
    const up = await bgPageReady(c, sid, 25000);
    const mk = up ? await ev(c, sid, BG_MARK, 3000) : null;
    check('g5e 心跳等于 T:要动(第 6 条是「不晚于」,相等要动),记号在(开始和心跳是原来的),页面没在运行,存档是停', !!up && !!mk && up.bootAt > t1 && bgMarkOk(mk, T, S0, B0, t1) && !up.running && up.stored.running === false, { up: !!up, mk });
  });
});

// ═════════════ 后台小改合集:takeover(B2、B3:直接跑 launcher,不开浏览器,但起进程、占随机口)═════════════
// 照 relinkstart 的写法:假 HOME、FSA_TEST=1、随机口(guardPort 拒 9333–9338)、FSA_NOTIFY_FILE 在自己的目录下。每条用自己的子目录和自己的一对随机口。
// 测试起的每个进程都记下进程号,条目结束时按进程号 SIGKILL,不按端口找。占口的假服务一律绑 127.0.0.1(绑 0.0.0.0 时 macOS 上可能不报 EADDRINUSE)。
// 只写、还没跑过:由负责人在直播闸空闲时启动(--only takeover,relinkstart)。
await run('takeover', async () => {
  const pids = new Set();
  const killAll = () => { for (const p of pids) { try { process.kill(p, 'SIGKILL'); } catch {} } pids.clear(); };
  const HEX = /^[0-9a-f]{64}$/;
  const ORIG = 'a'.repeat(32) + 'b'.repeat(32);   // 「原来那把」密钥
  const readT = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return null; } };
  // 一条用的目录、端口、环境。cold = true:FSA_TEST_COLD + 一个存在的空目录当 Chrome(launcher 进「启动专用 Chrome」那一支、不真的开、等调试口 30 秒才退出 1)
  const setup = (name, { cold = false, busyMs = 0 } = {}) => {
    const g = path.join(WORK, name), fake = path.join(g, 'fakehome');
    fs.rmSync(g, { recursive: true, force: true });
    fs.mkdirSync(fake, { recursive: true });
    const p1 = 20000 + Math.floor(Math.random() * 20000), p2 = p1 + 1;
    const chrome = cold ? path.join(g, 'empty-chrome') : path.join(g, 'no-such-chrome.app');
    if (cold) fs.mkdirSync(chrome, { recursive: true });
    const env = { PATH: process.env.PATH, HOME: fake, TMPDIR: process.env.TMPDIR || '/tmp',
      FSA_TEST: '1', FSA_URL: LIVE, FSA_MATCH: MATCH, FSA_PORT: String(guardPort(p1)), FSA_STATUS_PORT: String(guardPort(p2)), FSA_PROFILE: path.join(g, 'profile'), FSA_SCRIPT: MOCK_SCRIPT,
      FSA_TOKEN_FILE: path.join(g, 'token'), FSA_LOG: path.join(g, 'launcher.log'), FSA_CONTROL_LOG: path.join(g, 'control.log'), FSA_CLICK_LOG: path.join(g, 'click.log'), FSA_SETTINGS: path.join(g, 'settings.json'),
      FSA_NO_CAFFEINATE: '1', FSA_CHROME: chrome, FSA_NOTIFY_FILE: path.join(g, 'notify.log') };
    if (cold) env.FSA_TEST_COLD = '1';
    if (busyMs) env.FSA_TEST_BUSY_MS = String(busyMs);
    fs.writeFileSync(env.FSA_LOG, '');
    fs.writeFileSync(env.FSA_NOTIFY_FILE, '');
    return { g, p1, p2, env, pidFile: path.join(g, `launcher-${p1}.pid`), tokenFile: env.FSA_TOKEN_FILE, logFile: env.FSA_LOG, notifyFile: env.FSA_NOTIFY_FILE };
  };
  const logOfS = s => readT(s.logFile) || '';
  const notesOfS = s => (readT(s.notifyFile) || '').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return { unparsable: l }; } });
  const startL = s => {
    const l = spawn(process.execPath, [LAUNCHER], { env: s.env, stdio: 'ignore' });
    pids.add(l.pid);
    const t0 = Date.now();
    const o = { l, t0, exit: null, code: undefined };
    o.done = new Promise(r => l.on('exit', (code, sig) => { o.code = code == null ? `signal:${sig}` : code; o.exit = Date.now(); r(o.code); }));
    return o;
  };
  // 占口的假服务:任何请求回 200 + 给定的 JSON。绑 127.0.0.1
  const occupy = (port, body) => new Promise((resolve, reject) => {
    const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(body)); });
    srv.on('error', reject);
    srv.listen(guardPort(port), '127.0.0.1', () => resolve({ srv, close: () => new Promise(r => { try { srv.closeAllConnections(); } catch {} srv.close(() => r()); setTimeout(r, 500); }) }));
  });
  // holder 用的小脚本(写到 g 下,文件名就叫 launcher.mjs:命令行里带 launcher.mjs,launcher 认它是闪购助手)
  const writeFake = (s, dirName, code) => { const d = path.join(s.g, dirName); fs.mkdirSync(d, { recursive: true }); const f = path.join(d, 'launcher.mjs'); fs.writeFileSync(f, code); return f; };
  const FAKE_OLD = `import fs from 'node:fs';\nconst pf = process.argv[2];\nsetInterval(() => { try { if (fs.readFileSync(pf, 'utf8').trim() !== String(process.pid)) process.exit(0); } catch {} }, 300);\n`;   // 每 300 毫秒读一次 pid 文件,不是自己的就退出
  const FAKE_GOOD = `import http from 'node:http';\nconst port = Number(process.argv[2]);\nhttp.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ schema: 1, page: 'no_page' })); }).listen(port, '127.0.0.1');\nsetInterval(() => {}, 1000);\n`;   // 不看 pid 文件、不退出,状态口回 schema 1
  const startHolder = async (s, file, args) => {
    const h = spawn(process.execPath, [file, ...args], { stdio: 'ignore' });
    pids.add(h.pid);
    await sleep(500);
    fs.writeFileSync(s.pidFile, String(h.pid));
    return h;
  };

  // ── B2②:旧的看到 pid 文件换了主人就退。接手以后很快就空了,不用等满 10 秒,往下走(这里因为故意没有 Chrome 才退出)
  try {
    const s = setup('takeover-b2b');
    const h = await startHolder(s, writeFake(s, 'fake-old', FAKE_OLD), [s.pidFile]);
    const L = startL(s);
    await Promise.race([L.done, sleep(45000)]);
    const ms = (L.exit || Date.now()) - L.t0, lg = logOfS(s), notes = notesOfS(s);
    info('B2② 旧的看到 pid 文件换了主人就退:', ms, 'ms');
    check('takeover B2② 旧的看到 pid 文件换了主人就退:日志有「已接手…最多 10 秒」,没有「没有退出、也不回话」,最后是「没有找到 Google Chrome」退出 1,用时 19.5–27 秒,通知里没有 B2 那句(没有「闪购助手正在打开」)',
      L.code === 1 && ms >= 19500 && ms < 27000 && /已接手\(进程号 \d+\);等上一个闪购助手\(进程号 \d+\)退出,最多 10 秒/.test(lg) && !/没有退出、也不回话/.test(lg) && /没有找到 Google Chrome/.test(lg) && !notes.some(n => /没有退出、也不回话|闪购助手正在打开|无需重复打开/.test(n.title + n.text)),
      { code: L.code, ms, notes, log: lg.slice(-400) });
  } catch (e) { check('takeover B2② 没有抛异常', false, e.stack || e.message); }
  finally { killAll(); }

  // ── B2③:旧的是好的(还在回话,不看 pid 文件):新的接手、等 10 秒、问口 → 回 schema 1 → 把 pid 文件还给它,安静退出 0,不发通知
  try {
    const s = setup('takeover-b2c');
    const h = await startHolder(s, writeFake(s, 'fake-good', FAKE_GOOD), [String(s.p2)]);
    const L = startL(s);
    await Promise.race([L.done, sleep(45000)]);
    const ms = (L.exit || Date.now()) - L.t0, lg = logOfS(s), notes = notesOfS(s);
    let holderAlive = false; try { process.kill(h.pid, 0); holderAlive = true; } catch {}
    info('B2③ 旧的是好的:', ms, 'ms');
    check('takeover B2③ 旧的是好的(还在回话):退出码 0,用时 29.5–36 秒,日志有「已接手…最多 10 秒」和「还在正常回话,这个是多余的,退出」,没有「没有退出、也不回话」「启动专用 Chrome」「没有找到 Google Chrome」,通知是空的,pid 文件是 holder 的进程号,holder 还活着',
      L.code === 0 && ms >= 29500 && ms < 36000 && /已接手\(进程号 \d+\);等上一个闪购助手\(进程号 \d+\)退出,最多 10 秒/.test(lg) && /还在正常回话,这个是多余的,退出/.test(lg)
      && !/没有退出、也不回话/.test(lg) && !/启动专用 Chrome/.test(lg) && !/没有找到 Google Chrome/.test(lg) && notes.length === 0 && readT(s.pidFile) === String(h.pid) && holderAlive,
      { code: L.code, ms, notes, pid: readT(s.pidFile), holder: h.pid, holderAlive, log: lg.slice(-400) });
  } catch (e) { check('takeover B2③ 没有抛异常', false, e.stack || e.message); }
  finally { killAll(); }

  // ── B2⑤(补测试,守「等旧的那 10 秒里被结束,把 pid 文件还给还活着的旧的」那半句,之前只有逐字对源码在守):
  //    旧的是好的(活着、不看 pid 文件)。起点不是掐时间,是日志出现「已接手…最多 10 秒」那一行:先核 pid 文件是新后台自己的号,再给新后台(只按自己记下的进程号)发 SIGTERM。
  //    要求:退出码 0、pid 文件变回 holder 的号、holder 还活着、日志里没有「还在正常回话」(那是等满 10 秒走的另一支)和「没有退出、也不回话」。约 22 秒
  try {
    const s = setup('takeover-b2e');
    const h = await startHolder(s, writeFake(s, 'fake-good', FAKE_GOOD), [String(s.p2)]);
    const L = startL(s);
    const TAKE = /已接手\(进程号 \d+\);等上一个闪购助手\(进程号 \d+\)退出,最多 10 秒/;
    let sawLine = false, pidAtLine = null;
    const tEnd = Date.now() + 40000;
    while (Date.now() < tEnd && L.exit == null) {
      if (TAKE.test(logOfS(s))) { sawLine = true; pidAtLine = readT(s.pidFile); break; }
      await sleep(100);
    }
    const tLine = Date.now();
    if (sawLine) { try { process.kill(L.l.pid, 'SIGTERM'); } catch {} }   // 只按自己记下的新后台的进程号
    await Promise.race([L.done, sleep(8000)]);
    const lg = logOfS(s), notes = notesOfS(s);
    let holderAlive = false; try { process.kill(h.pid, 0); holderAlive = true; } catch {}
    info('B2⑤ 等旧的那 10 秒里被结束:', L.exit ? L.exit - tLine : null, 'ms(从日志那一行起)');
    check('takeover B2⑤ 等旧的那 10 秒里被结束:日志出现「已接手…最多 10 秒」那一行时 pid 文件是新后台自己的进程号;发 SIGTERM 后退出码 0,pid 文件变回 holder 的进程号,holder 还活着,日志里没有「还在正常回话」「没有退出、也不回话」,通知是空的',
      sawLine && pidAtLine === String(L.l.pid) && L.code === 0 && readT(s.pidFile) === String(h.pid) && holderAlive && !/还在正常回话/.test(lg) && !/没有退出、也不回话/.test(lg) && notes.length === 0,
      { sawLine, pidAtLine, newPid: L.l.pid, code: L.code, pid: readT(s.pidFile), holder: h.pid, holderAlive, notes, log: lg.slice(-400) });
  } catch (e) { check('takeover B2⑤ 没有抛异常', false, e.stack || e.message); }
  finally { killAll(); }

  // ── B2④(B2 裁定以后):旧的真卡死、还占着状态口(用 SIGSTOP 停住测试自己起的假后台:内核照样接连接、不回话)。新的不退出,接手往下走,
  //    pid 文件留着自己的;口开不起来,B3 到点问口(不回话)→ 发 B3 通知、接着试;测试按进程号结束假后台以后,口让出来、新的接上、换新密钥
  try {
    const s = setup('takeover-b2d', { cold: true, busyMs: 6000 });
    fs.writeFileSync(s.tokenFile, ORIG + '\n', { mode: 0o600 });
    const h = await startHolder(s, writeFake(s, 'fake-good', FAKE_GOOD), [String(s.p2)]);
    const before = await req(s.p2, 'GET', '/status');
    const premise = before.status === 200 && !!before.json && before.json.schema === 1;   // 前提:停住以前它的状态口真的回 schema 1
    try { process.kill(h.pid, 'SIGSTOP'); } catch {}
    const L = startL(s);
    await sleep(40000 - (Date.now() - L.t0));
    const aliveAt40 = L.exit == null, lg40 = logOfS(s), pid40 = readT(s.pidFile), tok40 = readT(s.tokenFile);
    await sleep(44000 - (Date.now() - L.t0));
    const notes44 = notesOfS(s);
    try { process.kill(h.pid, 'SIGKILL'); } catch {}
    const st = await waitFor(async () => { const r = await req(s.p2, 'GET', '/status'); return r.status === 200 && r.json && r.json.schema === 1 ? r : null; }, 8000, 300);
    const tokAfter = readT(s.tokenFile), lgAfter = logOfS(s);
    await Promise.race([L.done, sleep(30000)]);
    const ms = (L.exit || Date.now()) - L.t0;
    info('B2④ 旧的卡死、占着口:', ms, 'ms,第 40 秒还活着:', aliveAt40);
    check('takeover B2④ 前提:假后台停住以前,它的 /status 回 200、schema 是 1', premise, { before: before && [before.status, before.json] });
    check('takeover B2④ 旧的卡死、占着口:第 40 秒 launcher 还活着(甲的做法 33 秒就退了),日志有「已接手…最多 10 秒」「没有退出、也不回话:不等了,接手往下走」「中控接口没开起来」「控制密钥已还原成原来那把」「启动专用 Chrome」,没有「还在正常回话」,pid 文件是 launcher 自己的进程号,密钥文件是原来那把',
      aliveAt40 && /已接手\(进程号 \d+\);等上一个闪购助手\(进程号 \d+\)退出,最多 10 秒/.test(lg40) && /没有退出、也不回话:不等了,接手往下走/.test(lg40) && /中控接口没开起来/.test(lg40) && /控制密钥已还原成原来那把/.test(lg40) && /启动专用 Chrome/.test(lg40) && !/还在正常回话/.test(lg40)
      && pid40 === String(L.l.pid) && tok40 === ORIG, { aliveAt40, pid: pid40, launcher: L.l.pid, tokOrig: tok40 === ORIG, log: lg40.slice(-600) });
    check('takeover B2④ 第 44 秒通知恰好两条:一条「闪购助手正在打开」(进程号只在运行日志里);一条「LiveCueDesk 无法控制闪购」',
      notes44.length === 2 && notes44[0].title === '闪购助手正在打开' && notes44[0].text === '无需重复打开。\nLiveCueDesk 无法控制时，在闪购面板中操作，恢复步骤见使用说明。' && lg40.includes(`上一个闪购(进程号 ${h.pid})没有退出`) && notes44[1].title === 'LiveCueDesk 无法控制闪购' && notes44[1].text === '在闪购面板中开始或停止，连接后自动恢复。', { notes: notes44 });
    check('takeover B2④ 按进程号结束假后台以后 8 秒内 GET /status 回 200、schema 是 1,日志有「中控接口端口让出来了,已开起来」,密钥换了(64 位十六进制、不是原来那把)',
      !!st && /中控接口端口让出来了,已开起来/.test(lgAfter) && !!tokAfter && HEX.test(tokAfter) && tokAfter !== ORIG, { st: st && st.json, tok: tokAfter && tokAfter !== ORIG, log: lgAfter.slice(-400) });
    check('takeover B2④ 最后因为没有 Chrome 退出 1(或被测试结束),用时 55–75 秒', (L.code === 1 || L.exit == null) && (L.exit == null || (ms >= 55000 && ms < 75000)), { code: L.code, ms });
  } catch (e) { check('takeover B2④ 没有抛异常', false, e.stack || e.message); }
  finally { killAll(); }

  // ── B3①:端口一直被别的程序占着(正式的 25 秒到点):不退出、通知一次、密钥一直是原来那把
  try {
    const s = setup('takeover-b3a', { cold: true });
    fs.writeFileSync(s.tokenFile, ORIG + '\n', { mode: 0o600 });
    const occ = await occupy(s.p2, { x: 1 });
    const L = startL(s);
    let restored = null;
    const reads = [];
    const poll = setInterval(() => { if (restored == null && /控制密钥已还原成原来那把/.test(logOfS(s))) restored = Date.now(); if (restored != null && L.exit == null) reads.push(readT(s.tokenFile)); }, 200);
    await sleep(27000 - (Date.now() - L.t0));
    const aliveAt27 = L.exit == null;
    const lg27 = logOfS(s), notes27 = notesOfS(s);
    await Promise.race([L.done, sleep(15000)]);
    clearInterval(poll);
    const ms = (L.exit || Date.now()) - L.t0, lg = logOfS(s);
    await occ.close();
    info('B3① 端口一直被占:', ms, 'ms,第 27 秒还活着:', aliveAt27);
    const told = notes27.filter(n => n.title === 'LiveCueDesk 无法控制闪购' && n.text === '在闪购面板中开始或停止，连接后自动恢复。');
    check('takeover B3① 端口一直被别的程序占着:第 27 秒 launcher 还活着(老做法 25.5 秒就退了),日志有「中控接口没开起来」「控制密钥已还原成原来那把」「每秒再试一次」「LiveCueDesk 现在管不到闪购」,通知恰好一条「LiveCueDesk 无法控制闪购」、不含「关掉」「退出它」「脚本还在运行」',
      aliveAt27 && /中控接口没开起来/.test(lg27) && /控制密钥已还原成原来那把/.test(lg27) && /每秒再试一次/.test(lg27) && /LiveCueDesk 现在管不到闪购/.test(lg27) && notes27.length === 1 && told.length === 1 && !/关掉|退出它|脚本还在运行/.test(told[0].title + told[0].text),
      { aliveAt27, notes: notes27, log: lg27.slice(-600) });
    check('takeover B3① 最后退出码 1、用时 29.5–36 秒、日志有「Chrome 没有启动成功」(这是测试环境没有 Chrome,不是 B3)', L.code === 1 && ms >= 29500 && ms < 36000 && /Chrome 没有启动成功/.test(lg), { code: L.code, ms, log: lg.slice(-300) });
    check('takeover B3① 从日志出现「控制密钥已还原成原来那把」起每 200 毫秒读一次密钥文件,一直是原来那把', restored != null && reads.length > 20 && reads.every(x => x === ORIG), { restored: restored != null, n: reads.length, bad: reads.filter(x => x !== ORIG).slice(0, 3) });
  } catch (e) { check('takeover B3① 没有抛异常', false, e.stack || e.message); }
  finally { killAll(); }

  // ── B3②:占口的是闪购助手(回 schema 1):到点问口 → 安静退出 0,不发通知
  try {
    const s = setup('takeover-b3b', { cold: true, busyMs: 6000 });
    fs.writeFileSync(s.tokenFile, ORIG + '\n', { mode: 0o600 });
    const occ = await occupy(s.p2, { schema: 1, page: 'ok' });
    const L = startL(s);
    await Promise.race([L.done, sleep(20000)]);
    const ms = (L.exit || Date.now()) - L.t0, lg = logOfS(s), notes = notesOfS(s);
    await occ.close();
    info('B3② 占口的是闪购助手:', ms, 'ms');
    check('takeover B3② 占口的是闪购助手:退出码 0、用时 5.5–10 秒,日志有「闪购助手已经在运行(端口 … 上的中控接口有应答),这个是多余的,退出」,没有「LiveCueDesk 现在管不到闪购」,通知是空的,退出以后 pid 文件不在,密钥文件还是原来那把',
      L.code === 0 && ms >= 5500 && ms < 10000 && /闪购助手已经在运行\(端口 \d+ 上的中控接口有应答\),这个是多余的,退出/.test(lg) && !/LiveCueDesk 现在管不到闪购/.test(lg) && notes.length === 0 && !fs.existsSync(s.pidFile) && readT(s.tokenFile) === ORIG,
      { code: L.code, ms, notes, pidExists: fs.existsSync(s.pidFile), token: readT(s.tokenFile) === ORIG, log: lg.slice(-400) });
  } catch (e) { check('takeover B3② 没有抛异常', false, e.stack || e.message); }
  finally { killAll(); }

  // ── B3③:5 秒后让出来:每秒再试,开起来、换新密钥、新密钥能发停止
  try {
    const s = setup('takeover-b3c', { cold: true });
    fs.writeFileSync(s.tokenFile, ORIG + '\n', { mode: 0o600 });
    const occ = await occupy(s.p2, { x: 1 });
    const L = startL(s);
    await sleep(5000);
    await occ.close();
    const st = await waitFor(async () => { const r = await req(s.p2, 'GET', '/status'); return r.status === 200 && r.json && r.json.schema === 1 ? r : null; }, 12000, 300);
    const lg = logOfS(s), tok = readT(s.tokenFile);
    let stop = null;
    if (tok) stop = await req(s.p2, 'POST', '/stop', { headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ source: 'qa' }) });
    check('takeover B3③ 5 秒后让出来:12 秒内 GET /status 回 200、schema 是 1,日志有「中控接口端口让出来了,已开起来」和「中控接口:http://」,没有「LiveCueDesk 现在管不到闪购」',
      !!st && /中控接口端口让出来了,已开起来/.test(lg) && /中控接口:http:\/\//.test(lg) && !/LiveCueDesk 现在管不到闪购/.test(lg) && L.exit == null, { st: st && st.json, log: lg.slice(-400) });
    check('takeover B3③ 密钥文件换了(不是原来那把、是 64 位十六进制),拿新密钥 POST /stop 回 200(queued,因为没有 Chrome)', !!tok && HEX.test(tok) && tok !== ORIG && !!stop && stop.status === 200 && !!stop.json && stop.json.queued === true, { tok: tok && tok !== ORIG, stop: stop && [stop.status, stop.json] });
  } catch (e) { check('takeover B3③ 没有抛异常', false, e.stack || e.message); }
  finally { killAll(); }

  // ── B3④:端口没被占(对照):日志里没有重试的字样,/status 回 200
  try {
    const s = setup('takeover-b3d', { cold: true });
    const L = startL(s);
    const st = await waitFor(async () => { const r = await req(s.p2, 'GET', '/status'); return r.status === 200 && r.json && r.json.schema === 1 ? r : null; }, 12000, 300);
    await sleep(2500);
    const lg = logOfS(s);
    check('takeover B3④ 端口没被占(对照):日志里没有「每秒再试一次」「让出来了」「中控接口没开起来」,/status 回 200', !!st && !/每秒再试一次|让出来了|中控接口没开起来/.test(lg) && /中控接口:http:\/\//.test(lg) && L.exit == null, { st: !!st, log: lg.slice(-300) });
  } catch (e) { check('takeover B3④ 没有抛异常', false, e.stack || e.message); }
  finally { killAll(); }

  // ── B3⑤:发过通知以后照样每 5 秒接着试(占口的服务第 10 秒关掉)
  try {
    const s = setup('takeover-b3e', { cold: true, busyMs: 6000 });
    fs.writeFileSync(s.tokenFile, ORIG + '\n', { mode: 0o600 });
    const occ = await occupy(s.p2, { x: 1 });
    const L = startL(s);
    await sleep(9000 - (Date.now() - L.t0));
    const noteBefore = notesOfS(s).filter(n => n.title === 'LiveCueDesk 无法控制闪购' && n.text === '在闪购面板中开始或停止，连接后自动恢复。');
    await sleep(10000 - (Date.now() - L.t0));
    await occ.close();
    const st = await waitFor(async () => { const r = await req(s.p2, 'GET', '/status'); return r.status === 200 && r.json && r.json.schema === 1 ? r : null; }, Math.max(1000, 17000 - (Date.now() - L.t0)), 300);
    const aliveAt = L.exit == null, lg = logOfS(s), tok = readT(s.tokenFile);
    check('takeover B3⑤ 发过通知以后照样每 5 秒接着试:第 9 秒前 notify.log 已有一条「LiveCueDesk 无法控制闪购」,第 17 秒前 /status 回 200、schema 是 1,日志有「让出来了,已开起来」,密钥文件换了,launcher 全程没退出',
      noteBefore.length === 1 && !!st && aliveAt && /让出来了,已开起来/.test(lg) && !!tok && HEX.test(tok) && tok !== ORIG, { notes: noteBefore.length, st: !!st, aliveAt, tokChanged: tok !== ORIG, log: lg.slice(-400) });
  } catch (e) { check('takeover B3⑤ 没有抛异常', false, e.stack || e.message); }
  finally { killAll(); }
});

// ═════════════ 后台小改合集:lsrep(/status 的 last_stop,真的页面脚本;开无头 Chrome)═════════════
// 照 laststop 组的 lsScenario、lsStart、panelClick、lsRounds、lsRunning 写;场景目录名带 lsrep-。只写、还没跑过:直播闸空闲时由负责人启动(--only lsrep,status10)。
await run('lsrep', async () => {
  const lastOf = inst => inst.status().then(s => (s ? s.last_stop : undefined));
  const stopReq = (c, sid) => ev(c, sid, `JSON.stringify(window.FSA && FSA.stopRequest ? FSA.stopRequest() : null)`, 4000).then(x => { try { return JSON.parse(x); } catch { return null; } }).catch(() => null);
  const setAck = (c, sid, ack) => ev(c, sid, `localStorage.setItem('fsa.stopAck', ${JSON.stringify(JSON.stringify(ack))}), 1`);
  const lastIs = (inst, fn, ms = 10000) => statusUntil(inst, s => s.last_stop && fn(s.last_stop), ms);
  const keysOf = x => JSON.stringify(x && [x.at, x.how, x.by, x.request_id]);
  await lsScenario('lsrep-a', async (inst, c, sid) => {
    const st0 = await inst.status();
    check('r1 新目录:/status 有 last_stop 这个键,值是 null', !!st0 && 'last_stop' in st0 && st0.last_stop === null, st0 && st0.last_stop);
    // r2:同传开始 → 先等页面真在跑(刷新完)→ 同传停止 → last_stop 是 control / tlt / rid
    let t = Date.now();
    const r0 = await lsStart(inst);
    await pageUp(c, sid, t, 25000);
    const run0 = await lsRunning(c, sid, 15000);
    check('r2 起点:同传开始 200,页面在运行', r0.status === 200 && !!run0, r0.json);
    if (!run0) return;
    const rs = await ctlR(inst, 'stop', 'tlt', 'rid-lsrep-1');
    const s2 = await lastIs(inst, x => x.request_id === 'rid-lsrep-1', 10000);
    const sr = await stopReq(c, sid);
    check('r2 同传停止(页面在跑、当场送到):last_stop 是 {how:control, by:tlt, request_id:rid-lsrep-1},at 等于页面 FSA.stopRequest().ack.at 的 ISO',
      rs.status === 200 && !!s2 && s2.last_stop.how === 'control' && s2.last_stop.by === 'tlt' && !!sr && !!sr.ack && s2.last_stop.at === new Date(sr.ack.at).toISOString(), { rs: rs.json, last: s2 && s2.last_stop, ack: sr && sr.ack });
    if (!s2) return;
    const at2 = s2.last_stop.at;
    // r2b:同传开始拿到 200 以后不等,马上同传停止。页面这一遍记成哪种停法,看停止落在哪一刻;每种各有各的报法(docs/flash-status-contract.md「last_stop」那一行),都钉死:
    //   load_stored = 停止送到时页面没在跑、存档却已经写着在运行(点了开始还没刷新完的旧页面,或新页面里页面脚本还没起来):后台只能直接把存档改成停,
    //                 页面起来以后自己记 load_stored,它的 at 是存档的时间,和停止请求的 at 对不上 → 报 load_stored / null / null(这台电脑上实测走的是这一种);
    //   control = 新页面的页面脚本已经起来、正要接着跑时送到;load / load_stale / tick = 页面照后台登记的记号或停止请求停的 → 这四种都报 control / tlt / rid-lsrep-2;
    //   页面记了别的字 → 红。
    t = Date.now();
    const rb = await lsStart(inst);
    const rs2 = await ctlR(inst, 'stop', 'tlt', 'rid-lsrep-2');
    await pageUp(c, sid, t, 25000);
    const settled = await waitFor(async () => { const q = await ev(c, sid, PAGE, 3000); const s = await inst.status(); return q.fsa && !q.running && !q.resumePending && s && s.running === false && s.stop_pending === false ? q : null; }, 25000, 300);
    // 先等页面这一遍自己记的那一笔(比 r2 那一笔新才算:load_stored 要等页面的计时器起来才写,刚停稳时读到的可能还是 r2 的 control),再按它分两种等
    const sr2 = await waitFor(async () => { const x = await stopReq(c, sid); return x && x.ack && x.ack.at > Date.parse(at2) ? x : null; }, 12000, 200);
    const how2b = sr2 ? sr2.ack.how : null, iso2b = sr2 ? new Date(sr2.ack.at).toISOString() : null;
    const want2b = ['load', 'control', 'tick', 'load_stale'].includes(how2b) ? { how: 'control', by: 'tlt', request_id: 'rid-lsrep-2' } : how2b === 'load_stored' ? { how: 'load_stored', by: null, request_id: null } : null;
    const s2b = sr2 ? await lastIs(inst, x => x.at === iso2b, 10000) : null;
    const l2b = s2b ? s2b.last_stop : null;
    info('r2b 这一遍页面记的停法(ack.how):', how2b, ';停止的回话:', JSON.stringify(rs2.json), ';新页面一打开时存档里的 running:', settled && settled.bootStored ? settled.bootStored.running : null, ';新页面上有没有后台登记的停止记号:', !!(settled && settled.pendingAtBoot),
      '(load_stored 报 load_stored / null / null;load、control、tick、load_stale 报 control / tlt / rid)');
    check('r2b 开始以后马上发的同传停止:页面停稳以后 last_stop 照页面记的停法报(load_stored → load_stored / null / null;load、control、tick、load_stale → control / tlt / rid-lsrep-2;别的字算红),at 等于页面那一笔的 at、比 r2 的晚',
      rb.status === 200 && rs2.status === 200 && !!settled && !!want2b && !!l2b && l2b.how === want2b.how && l2b.by === want2b.by && l2b.request_id === want2b.request_id && Date.parse(l2b.at) > Date.parse(at2),
      { rb: rb.json, rs2: rs2.json, settled: !!settled, how: how2b, ack: sr2 && sr2.ack, req: sr2 && sr2.request, want: want2b, last: l2b, now: await lastOf(inst) });
    const at2b = l2b ? l2b.at : at2;   // r2b 红了也接着跑 r3–r5(以前一红就 return,后面几条白等下一遍)
    // r3:同传开始 → 等在跑 → 面板点停止 → panel / panel / null,at 比 r2b 的大
    t = Date.now();
    const r3 = await lsStart(inst);
    await pageUp(c, sid, t, 25000);
    const run3 = await lsRunning(c, sid, 15000);
    if (!run3) { check('r3 起点:页面在运行', false, r3.json); return; }
    const clicked = await panelClick(c, sid);
    const s3 = await lastIs(inst, x => x.how === 'panel', 10000);
    check('r3 面板上点停止:last_stop 是 {how:panel, by:panel, request_id:null},at 比 r2b 的大', !!clicked && !!s3 && s3.last_stop.by === 'panel' && s3.last_stop.request_id === null && Date.parse(s3.last_stop.at) > Date.parse(at2b) && Date.parse(at2b) >= Date.parse(at2), { clicked, last: s3 && s3.last_stop, at2b });
    if (!s3) return;
    // r4:页面停着时往 fsa.stopAck 写(不等真的 6 点、真的卡 10 分钟;页面脚本只在运行中、加载时读它)
    const prev4 = Date.parse(s3.last_stop.at);
    for (const [how, wantHow] of [['gap', 'gap'], ['load_beat', 'beat'], ['load_six', 'six']]) {
      await sleep(20);
      const at = Math.max(Date.now(), prev4 + 1);
      await setAck(c, sid, { at, id: null, ackAt: at, how, n: 12 });
      const s4 = await lastIs(inst, x => x.how === wantHow, 10000);
      check(`r4 写 fsa.stopAck(${how}):两轮内 last_stop 是 ${wantHow} / auto / null`, !!s4 && s4.last_stop.by === 'auto' && s4.last_stop.request_id === null && s4.last_stop.at === new Date(at).toISOString(), s4 && s4.last_stop);
      if (!s4) return;
    }
    // r5:稳定
    const base5 = await inst.status();
    const k5 = keysOf(base5.last_stop);
    let bad5 = 0;
    const ok5 = await lsRounds(inst, 3, (i, s) => { if (keysOf(s.last_stop) !== k5) bad5++; });
    check('r5 之后再看三轮:last_stop 的 4 个键一次都不变', ok5 && bad5 === 0, { ok5, bad5 });
    await setAck(c, sid, { at: Date.now() - 600000, id: null, ackAt: Date.now() - 600000, how: 'gap', n: 3 });
    let badOld = 0;
    const okOld = await lsRounds(inst, 2, (i, s) => { if (keysOf(s.last_stop) !== k5) badOld++; });
    check('r5 写一条 at 更早的 ack:不变', okOld && badOld === 0, { okOld, badOld });
    await sleep(20);
    await setAck(c, sid, { at: Date.now(), id: null, ackAt: Date.now(), how: 'Weird', n: 1 });
    let badW = 0;
    const okW = await lsRounds(inst, 2, (i, s) => { if (keysOf(s.last_stop) !== k5) badW++; });
    check('r5 写一条 how 是 Weird 的 ack:不变(不合规的不报、也不清空)', okW && badW === 0, { okW, badW });
  });

  await lsScenario('lsrep-b', async (inst, c, sid) => {
    // r6:两个 LIVE 标签页都在跑时同传停止:last_stop 第一次出现以后每秒读一次共 15 次,4 个键一次都不变
    let t = Date.now();
    const r0 = await lsStart(inst);
    await pageUp(c, sid, t, 25000);
    const { targetId } = await c.send('Target.createTarget', { url: LIVE });
    const sid2 = await attachTab(c, targetId);
    const up2 = await fsaUp(c, sid2, 20000);
    const run1 = await lsRunning(c, sid, 15000), run2 = await lsRunning(c, sid2, 15000);
    check('r6 起点:两个 LIVE 标签页都在跑', r0.status === 200 && !!up2 && !!run1 && !!run2, { r0: r0.json, up2: !!up2, run1: !!run1, run2: !!run2 });
    if (!run1 || !run2) return;
    const rs = await ctlR(inst, 'stop', 'tlt', 'rid-lsrep-6');
    const first = await lastIs(inst, x => x.request_id === 'rid-lsrep-6', 12000);
    check('r6 同传停止:last_stop 出现,by 是 tlt,request_id 对', rs.status === 200 && !!first && first.last_stop.by === 'tlt' && first.last_stop.how === 'control', first && first.last_stop);
    if (!first) return;
    const k6 = keysOf(first.last_stop);
    const seen = [];
    for (let i = 0; i < 15; i++) { await sleep(1000); const s = await inst.status(); seen.push(keysOf(s && s.last_stop)); }
    check('r6 之后每秒读一次共 15 次:4 个键一次都不变(同一个 at 不换)', seen.every(x => x === k6), seen.filter(x => x !== k6).slice(0, 3));
    // r7:把 LIVE 页导航到别的页(no_page):last_stop 还是上一份,不变成 null
    await navigate(c, sid, MOCK + '/other');
    await navigate(c, sid2, MOCK + '/other');
    const np = await statusUntil(inst, s => s.page === 'no_page', 12000);
    await sleep(2500);
    const after = await inst.status();
    check('r7 没有 LIVE 页面(no_page):last_stop 还是上一份,不变成 null', !!np && !!after && keysOf(after.last_stop) === k6, { np: !!np, after: after && after.last_stop, k6 });
    try { await c.send('Target.closeTarget', { targetId }); } catch {}
  });
});

// ═════════════ 后台小改合集:langfast(点了 EN 以后约 1 秒内点回中文不被吞;开无头 Chrome,照 langcard 开 Partner Center 页)═════════════
await run('langfast', async () => {
  const dir = seedDir('langfast', { 'settings.json': JSON.stringify({ start_url: PARTNER_URL }, null, 2) + '\n' });
  const inst = await launch('langfast', siteArgs(PARTNER_URL, ['--script', MOCK_LANG_SCRIPT]));
  instances.push(inst);
  const lf = inst.info.lang;
  const t0 = await tabAt(inst, p => p.url === PARTNER_URL);
  check('启动页开了', !!t0);
  if (!t0) return;
  const c = await cdpConnect(guardPort(inst.info.cdpPort));
  const sid = await attachTo(c, t0.id);
  await c.send('Runtime.enable', {}, sid);
  const card = () => ev(c, sid, CARD_PARTS, 3000);
  const cardIs = (fn, ms = 8000) => waitFor(async () => { const x = await card(); return x && x.shown && fn(x) ? x : null; }, ms, 100);
  const k0 = await cardIs(x => !!x.ds && x.pressed.includes('zh:true'));
  check('起点:卡片是中文', !!k0, k0);
  if (!k0) { c.close(); await inst.stop(); return; }
  let measured = false, finalOk = null;
  for (let round = 1; round <= 3 && !measured; round++) {
    await langClick(c, sid, 'en');
    const k = await card();
    if (k && k.pressed.includes('en:true')) {   // 卡片已经重画:这一遍测不到毛病。正常点一下中文回到中文,再来
      info(`langfast 第 ${round} 遍:读到时卡片已经重画,没测到;正常点一下中文再来`);
      await langClick(c, sid, 'zh');
      await cardIs(x => x.pressed.includes('zh:true') && x.ds && x.ds.lang === 'zh', 8000);
      await waitFor(() => { const j = langFile(lf); return j && j.lang === 'zh' ? j : null; }, 6000, 100);
      continue;
    }
    measured = true;
    await langClick(c, sid, 'zh');   // 还没重画:马上点回中文
    const kz = await cardIs(x => x.pressed.includes('zh:true') && x.ds && x.ds.lang === 'zh', 8000);
    const jf = await waitFor(() => { const j = langFile(lf); return j && j.lang === 'zh' ? j : null; }, 8000, 100);
    await sleep(2500);   // 再等两三拍:不能又被 EN 盖回去
    const kEnd = await card(), jEnd = langFile(lf);
    finalOk = !!kz && !!jf && !!kEnd && kEnd.pressed.includes('zh:true') && kEnd.ds.lang === 'zh' && !!jEnd && jEnd.lang === 'zh';
    check('langfast 点 EN 后卡片还没重画就点回中文:8 秒内卡片 pressed 是 zh:true、ds.lang 是 zh、lang.json 的 lang 是 zh,再过几拍还是中文(老代码这里稳定是 EN)', finalOk, { kz, jf, kEnd, jEnd });
  }
  if (!measured) info('langfast 3 遍都没测到「还没重画」这一瞬间:这条记「没测到」,不算过也不算红,小结里单列');
  c.close();
  await inst.stop();
});

// ═════════════ H. build-app.sh:正式运行清掉 FSA_* ═════════════
await run('build', async () => {
  const b = path.join(WORK, 'build');
  fs.rmSync(b, { recursive: true, force: true });
  fs.mkdirSync(path.join(b, 'tools', 'flash'), { recursive: true });
  fs.mkdirSync(path.join(b, 'flash'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'tools', 'flash', 'build-app.sh'), path.join(b, 'tools', 'flash', 'build-app.sh'));
  fs.copyFileSync(path.join(REPO, 'tools', 'flash', 'FlashSaleHelper.icns'), path.join(b, 'tools', 'flash', 'FlashSaleHelper.icns'));   // 0.30:build-app.sh 要把图标放进包里
  fs.copyFileSync(LAUNCHER, path.join(b, 'flash', 'launcher.mjs'));
  fs.copyFileSync(SCRIPT, path.join(b, 'flash', 'tiktok-flash-sale-autoroll.user.js'));
  fs.writeFileSync(path.join(b, 'LICENSE'), 'test\n');
  // 0.11:app 改名「Flash Sale Helper.app」(bundle id、可执行文件名不变)。打包目录用带空格的名字,
  // 里面先放一个以前打出来的旧名字的包:打包时应该被删掉,打包目录里只剩新的一个
  const out = path.join(b, 'out dir'), APPN = 'Flash Sale Helper.app', appDir = path.join(out, APPN);
  fs.mkdirSync(path.join(out, '闪购助手.app', 'Contents', 'Resources'), { recursive: true });
  fs.writeFileSync(path.join(out, '闪购助手.app', 'Contents', 'Resources', 'launcher.mjs'), '// 以前打出来的包\n');
  // 0.9.3 的 build-app.sh 默认打包到 ~/Library/Caches/FlashSaleHelper-build:测试一律用 FSA_BUILD_DIR 指到临时目录
  const r = spawnSync('/bin/bash', [path.join(b, 'tools', 'flash', 'build-app.sh')], { encoding: 'utf8', env: { ...process.env, FSA_BUILD_DIR: out } });
  const exe = path.join(appDir, 'Contents', 'MacOS', 'FlashSaleHelper');
  check('build-app.sh 跑通(只在临时目录里打包,不运行)', r.status === 0 && fs.existsSync(exe), r.stderr);
  check(`打出来的是「${APPN}」(打包目录带空格也行),输出说的就是它;以前打的「闪购助手.app」删掉了,打包目录里只有这一个 app`, same(fs.readdirSync(out).filter(n => n.endsWith('.app')), [APPN]) && (r.stdout || '').includes(`已生成:${appDir}(脚本 v`), { apps: fs.readdirSync(out), out: r.stdout });
  const sh = rawOf(exe) || '';
  check('生成的启动脚本先清掉所有 FSA_*,语法正确', sh.includes('for v in ${!FSA_@}; do unset "$v"; done') && spawnSync('/bin/bash', ['-n', exe]).status === 0);
  check('打进包里的是新的 launcher.mjs', rawOf(path.join(appDir, 'Contents', 'Resources', 'launcher.mjs')) === fs.readFileSync(LAUNCHER, 'utf8'));
  check('测试包装和测试不打进包里', !fs.existsSync(path.join(appDir, 'Contents', 'Resources', 'flash-launch-harness.mjs')));
  // 0.11:Info.plist 的版本取自打进包里的页面脚本的 VERSION(0.11 的页面脚本 = 0.11.0)
  const ver = (fs.readFileSync(SCRIPT, 'utf8').match(/const VERSION = '([^']+)'/) || [])[1];
  const plist = rawOf(path.join(appDir, 'Contents', 'Info.plist')) || '';
  check(`Info.plist 的版本是页面脚本的 VERSION(${ver})`, !!ver && plist.includes(`<key>CFBundleShortVersionString</key><string>${ver}</string>`) && plist.includes(`<key>CFBundleVersion</key><string>${ver}</string>`), plist.match(/<string>[0-9.?a-z-]*<\/string>/g));
  const pv = k => (new RegExp(`<key>${k}</key><string>([^<]*)</string>`).exec(plist) || [])[1];
  check('Info.plist:CFBundleName、CFBundleDisplayName 都是「Flash Sale Helper」;bundle id、可执行文件名没变;整个 plist 没有中文', pv('CFBundleName') === 'Flash Sale Helper' && pv('CFBundleDisplayName') === 'Flash Sale Helper' && pv('CFBundleIdentifier') === 'com.em917.flashsalehelper' && pv('CFBundleExecutable') === 'FlashSaleHelper' && !HAS_CJK.test(plist), { name: pv('CFBundleName'), display: pv('CFBundleDisplayName'), id: pv('CFBundleIdentifier'), exe: pv('CFBundleExecutable') });
  // 0.11:.app 的两个提示框跟着 lang.json;没有 lang.json 时按 §8(从没用过的电脑跟系统语言,用过的中文)。
  // osascript、defaults 都换成假的(只把参数记下来;绝不弹真的提示框,也不读这台电脑真的系统语言),HOME 是临时目录(带空格),
  // 包里的 launcher.mjs 换成什么都不做的:万一这台电脑上找到了能用的 node,也不会以正式运行的方式启动闪购助手
  const stub = path.join(b, 'stub'), oldNode = path.join(b, 'oldnode'), newNode = path.join(b, 'newnode'), home = path.join(b, 'home dir');
  for (const x of [stub, oldNode, newNode]) fs.mkdirSync(x, { recursive: true });
  fs.writeFileSync(path.join(stub, 'osascript'), '#!/bin/bash\nprintf "%s\\n" "$@" >> "$OSA_LOG"\n', { mode: 0o755 });
  // 假的 defaults:记下参数;设了 DEF_OUT 就把它当输出,没设 = 读不了(退出 1)
  fs.writeFileSync(path.join(stub, 'defaults'), '#!/bin/bash\nprintf "%s\\n" "$*" >> "$DEF_LOG"\nif [ -n "${DEF_OUT+x}" ]; then printf "%s" "$DEF_OUT"; exit 0; fi\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(oldNode, 'node'), '#!/bin/bash\nif [ "$1" = "-v" ]; then echo v20.11.1; exit 0; fi\nexit 1\n', { mode: 0o755 });
  // 新版本的假 node:版本检查通过;被 exec 时只把参数和 FSA_TEST 记下来,什么都不跑
  fs.writeFileSync(path.join(newNode, 'node'), '#!/bin/bash\nif [ "$1" = "-e" ]; then exit 0; fi\nif [ "$1" = "-v" ]; then echo v22.11.0; exit 0; fi\nprintf "%s\\n" "$@" > "$NODE_LOG"\nprintf "FSA_TEST=%s\\n" "${FSA_TEST-unset}" >> "$NODE_LOG"\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(appDir, 'Contents', 'Resources', 'launcher.mjs'), 'process.exit(0);\n');
  const pathFor = old => `${stub}${old === 'new' ? ':' + newNode : old ? ':' + oldNode : ''}:/usr/bin:/bin`;
  const osaFound = spawnSync('/bin/bash', ['-c', 'command -v osascript'], { encoding: 'utf8', env: { PATH: pathFor(false), HOME: home } }).stdout.trim();
  check('假的 osascript 排在 PATH 最前面(不会弹真的提示框)', osaFound === path.join(stub, 'osascript'), osaFound);
  const defFound = spawnSync('/bin/bash', ['-c', 'command -v defaults'], { encoding: 'utf8', env: { PATH: pathFor(false), HOME: home } }).stdout.trim();
  check('假的 defaults 排在 PATH 最前面(不读这台电脑真的系统语言)', defFound === path.join(stub, 'defaults'), defFound);
  if (osaFound === path.join(stub, 'osascript') && defFound === path.join(stub, 'defaults')) {
    const SUP = path.join(home, 'Library', 'Application Support', 'FlashSaleHelper');
    const lfH = path.join(SUP, 'lang.json'), osaLog = path.join(b, 'osa.log'), defLog = path.join(b, 'defaults.log'), nodeLog = path.join(b, 'node.log');
    const EN_US = '(\n    "en-US",\n    "zh-Hans-US"\n)\n', ZH_CN = '(\n    "zh-Hans-CN",\n    "en-US"\n)\n';
    // 用过的电脑:§8 那一串里的一个(启动前就在)
    const seedRan = kind => {
      if (kind === 'chrome-profile') fs.mkdirSync(path.join(SUP, 'chrome-profile'), { recursive: true });
      else if (kind === 'pid') fs.writeFileSync(path.join(SUP, 'launcher-9333.pid'), '999999');   // 只是一个文件名(临时 HOME 里),不碰任何端口
      else if (kind === 'log') { fs.mkdirSync(path.join(home, 'Library', 'Logs'), { recursive: true }); fs.writeFileSync(path.join(home, 'Library', 'Logs', 'FlashSaleHelper.log'), '旧的一行\n'); }
      else if (kind === 'unrelated') { for (const n of ['run.json', 'click-log-state.json', '.lang.json.1.abcd.tmp', 'notes.txt']) fs.writeFileSync(path.join(SUP, n), 'x\n'); }
      else fs.writeFileSync(path.join(SUP, kind), 'x\n');
    };
    // o.ran:用过的电脑是因为有哪个文件(默认 control-token;null = 从没用过);o.defOut:假 defaults 的输出(默认 en-US 在第一;null = 读不了)
    const shellCase = (langJson, old, o = {}) => {
      fs.rmSync(home, { recursive: true, force: true });
      fs.mkdirSync(o.noSupport ? home : SUP, { recursive: true });
      if (langJson != null) fs.writeFileSync(lfH, langJson);
      const ran = o.ran === undefined ? 'control-token' : o.ran;
      if (ran) seedRan(ran);
      for (const x of [osaLog, defLog, nodeLog]) fs.rmSync(x, { force: true });
      const defOut = o.defOut === undefined ? EN_US : o.defOut;
      const r2 = spawnSync('/bin/bash', [exe], { encoding: 'utf8', timeout: 20000, env: { PATH: pathFor(old), HOME: home, OSA_LOG: osaLog, DEF_LOG: defLog, NODE_LOG: nodeLog, ...(defOut != null ? { DEF_OUT: defOut } : {}), ...(o.env || {}) } });
      return { status: r2.status, osa: readLines(osaLog), def: readLines(defLog), node: readLines(nodeLog) };
    };
    // 四句逐字(\\n 是交给 AppleScript 的两个字符,它自己换行)
    const ZH1 = 'display alert "需要安装 Node.js" message "版本 22 或更高。\\n从 nodejs.org 安装后，重新打开闪购助手。"';
    const ZH2 = 'display alert "需要更新 Node.js" message "当前版本为 v20.11.1，需要 22 或更高版本。\\n从 nodejs.org 安装最新的 LTS 版本后，重新打开闪购助手。"';
    const EN1 = 'display alert "Node.js required" message "Version 22 or later.\\nInstall it from nodejs.org, then open Flash Sale Helper again."';
    const EN2 = 'display alert "Node.js update required" message "The current version is v20.11.1. Version 22 or later is needed.\\nInstall the latest LTS version from nodejs.org, then open Flash Sale Helper again."';
    const EN_FILE = JSON.stringify({ lang: 'en', at: Date.now() }) + '\n';   // launcher.mjs 写的就是这种紧凑写法
    // 0.11 原有的 7 条:§8 以后都在"用过的电脑"上跑(临时 HOME 里有 control-token;假 defaults 说 en-US,要是没认出用过就会变英文)
    const sCases = [
      ['没有 node、没有 lang.json:中文', null, false, ZH1],
      ['没有 node、lang.json 是英文:英文', EN_FILE, false, EN1],
      ['没有 node、lang.json 是中文:中文', JSON.stringify({ lang: 'zh', at: Date.now() }) + '\n', false, ZH1],
      ['node 太旧、没有 lang.json:中文(带版本号)', null, true, ZH2],
      ['node 太旧、lang.json 是英文:英文(带版本号)', EN_FILE, true, EN2],
      ['node 太旧、lang.json 是中文:中文', JSON.stringify({ lang: 'zh', at: 5 }) + '\n', true, ZH2],
      ['node 太旧、lang.json 写坏了:中文', 'en{oops', true, ZH2],
    ];
    const defCalls = [];
    for (const [name, lj, old, want] of sCases) {
      const x = shellCase(lj, old);
      defCalls.push(...x.def);
      check(`.app 提示框:${name}(用过的电脑)`, x.status === 1 && JSON.stringify(x.osa) === JSON.stringify(['-e', want]), x);
    }
    check('.app 提示框:用过的电脑都不问系统语言(没调 defaults)', defCalls.length === 0, defCalls);
    // §8:没有 lang.json 时,从没用过的电脑跟系统语言;用过的(§8 那一串里任何一个)中文;有 lang.json 时跟着它,不问系统语言
    const ZH_TW = '(\n    "zh-Hant-TW"\n)\n', BARE_EN = '(\n    en,\n    "zh-Hans"\n)\n';
    const s8 = [
      ['新装(从没用过)、没有 node、系统语言 en-US:英文', null, false, { ran: null }, EN1, true],
      ['新装、node 太旧、系统语言 en-US:英文(带版本号)', null, true, { ran: null }, EN2, true],
      ['新装、没有 node、系统语言 zh-Hans-CN:中文', null, false, { ran: null, defOut: ZH_CN }, ZH1, true],
      ['新装、node 太旧、系统语言 zh-Hant-TW:中文', null, true, { ran: null, defOut: ZH_TW }, ZH2, true],
      ['新装、defaults 读不了(退出 1):中文', null, false, { ran: null, defOut: null }, ZH1, true],
      ['新装、defaults 输出是空的 ():中文', null, true, { ran: null, defOut: '(\n)\n' }, ZH2, true],
      ['新装、第一项不带引号(en):英文', null, false, { ran: null, defOut: BARE_EN }, EN1, true],
      ['新装、连配置目录都没有、系统语言 en-US:英文', null, false, { ran: null, noSupport: true }, EN1, true],
      ['新装、配置目录里只有不相干的文件(run.json、click-log-state.json、临时文件)、en-US:英文', null, false, { ran: 'unrelated' }, EN1, true],
      ['有 lang.json(中文)、新装、系统语言 en-US:中文(跟 lang.json,不问系统语言)', JSON.stringify({ lang: 'zh', at: 1 }) + '\n', false, { ran: null }, ZH1, false],
      ['有 lang.json(写坏了)、新装、en-US:中文(照旧,不问系统语言)', 'en{oops', true, { ran: null }, ZH2, false],
      ['有 lang.json(英文、默认的 at 1)、新装、系统语言 zh-Hans-CN:英文(跟 lang.json)', '{"lang":"en","at":1}\n', false, { ran: null, defOut: ZH_CN }, EN1, false],
      ...[['控制密钥', 'control-token'], ['settings.json', 'settings.json'], ['click.log', 'click.log'], ['control.log', 'control.log'], ['pending-stop.json', 'pending-stop.json'],
        ['Chrome 配置目录', 'chrome-profile'], ['launcher-*.pid', 'pid'], ['运行日志 ~/Library/Logs/FlashSaleHelper.log', 'log']].map(([what, kind], i) =>
        [`用过的电脑(有${what})、没有 lang.json、${i % 2 ? 'node 太旧' : '没有 node'}、系统语言 en-US:中文`, null, !!(i % 2), { ran: kind }, i % 2 ? ZH2 : ZH1, false]),
    ];
    for (const [name, lj, old, o, want, asks] of s8) {
      const x = shellCase(lj, old, o);
      check(`.app 提示框(§8):${name}`, x.status === 1 && JSON.stringify(x.osa) === JSON.stringify(['-e', want]) && (asks ? same(x.def, ['read -g AppleLanguages']) : x.def.length === 0), x);
    }
    // node 能用:路径里有空格(打包目录、app 名、HOME)也照样 exec 包里的 launcher.mjs,FSA_* 先清掉;不弹提示框,不问系统语言
    const xn = shellCase(null, 'new', { ran: null, env: { FSA_TEST: '1' } });
    const want = fs.realpathSync(path.join(appDir, 'Contents', 'Resources', 'launcher.mjs'));
    let got = null;
    try { got = fs.realpathSync(xn.node[0] || ''); } catch {}
    check('node 能用:路径带空格也 exec 到包里的 launcher.mjs(「Flash Sale Helper.app/Contents/Resources/launcher.mjs」),FSA_TEST 已清掉,没弹提示框,没问系统语言', xn.status === 0 && xn.node.length === 2 && got === want && xn.node[1] === 'FSA_TEST=unset' && xn.osa.length === 0 && xn.def.length === 0, { xn, want });
  }
});

// ───── 收尾 ─────
for (const i of instances) { if (i.child.exitCode == null && i.child.signalCode == null) await i.stop(); }
mock.close();
const fail = results.filter(r => !r.ok);
console.log(`\n${results.length - fail.length}/${results.length} 通过${fail.length ? ',失败:\n  ' + fail.map(f => `[${f.group}] ${f.name}`).join('\n  ') : ''}`);
if (!opts.keep) { try { fs.rmSync(WORK, { recursive: true, force: true }); } catch {} } else console.log('保留测试目录:', WORK);
process.exit(fail.length ? 1 : 0);
