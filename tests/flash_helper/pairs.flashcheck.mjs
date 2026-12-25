#!/usr/bin/env node
// 闪购助手「同时开两个窗口」第一小步(0.11.9 起;--pair=<1|2>:第 2 对口、两个窗口互不踩、同一个账号不开两个窗口)和第二小步(第 1 对探窗口 2、通知前缀、双击入口弹框选窗口 2 的账号 / 接回 / 关闭窗口)的测试。一律不开浏览器。
//
// 组:P0 静态(读源码,和 --base 逐字对照)、P1 不带新参数时和没改的一模一样、P2 参数检查、P3 第 2 对起得来(两个 launcher 同一个根目录)、P4 互不踩(停止请求只落自己的账号目录;P4b 第 2 对启动时只读、删自己账号的 last-stop.json,写的那一头要浏览器,第二小步再补)、
//     P5 wrongPairChrome(假进程表 + 真起一次;第二小步:refuseOtherPair 的四种说法、sameSlotOtherPair)、P6 otherAccountOnMyPair(假进程表 + 真起一次)、P7 第 1 对每 10 秒探窗口 2 的状态口、/status 里的提示、通知前缀(第二小步)、
//     P8 旧的 launcher 20 秒还没退出时:第 2 对退出 1;第 1 对接手以后再等 10 秒,不回话就接手往下走(后台小改合集、B2 裁定以后;还回话才还 pid 文件、退出 0)(第二小步多一条:旧号被窗口 2 的助手用上)、P9 前台入口·多窗口(第二小步:选账号框、接回孤儿窗口、关闭窗口)、P10 各存各的登录留下的两处边角(第二小步)。
// 只写、还没跑过:下播、直播闸恰好打出 idle、没有别的测试在跑的时候,由负责人启动。
// 每条新测试的名字最后有「〔改坏:…〕」:把启动器改坏那一处,这条会红。
//
// 怎么保证安全(和 slots.test.mjs 一样,多两条):
//   - 每次起 launcher 都是 FSA_TEST=1 + 十一个隔离变量 + 假 HOME + 随机端口(20000–35000,guardPort 拒 9333–9338)+ 临时目录。第 2 对的口只用 FSA_TEST_PAIRS 给的随机端口。
//   - 不在正式模式下把启动器跑过配置检查:正式模式只用 --check-config(一定在配置检查那一步退出 2,走不到连接 Chrome),用来验证「正式运行设了 FSA_TEST_PAIRS 就被拒」。
//   - FSA_CHROME 要么指到不存在的 .app(launcher 因为没有 Chrome 退出),要么指到一个存在的空目录 + FSA_TEST_COLD=1(launcher 只是等,不真的开)。
//   - 不调系统的 osascript(launcher 在测试模式下本来就不调)。第二小步的前台入口用例(P1 的 F1–F4、P9、P10)只在自己起的那个进程的环境里设 FSA_TEST_FRONT 和 FSA_TEST_OSASCRIPT(指到本文件在 WORK 里写的假 osascript);启动脚本、外面的环境一律不设。不开浏览器、不开 Chrome。
//   - 只结束自己起的进程(按进程号)。账号名只用「账号甲」「账号乙」。不连 9333–9338。
//
// 用法:node tests/flash_helper/pairs.flashcheck.mjs --base <没改的 launcher.mjs> [--work <目录>] [--only P0,P1,P2,P3,P4,P5,P6,P7,P8,P9,P10,P11]
//   --base 没给:要和没改的对照的那几条不跑(不写成通过)。
// 退出码:全部通过 0,有失败 1。

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTDIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(TESTDIR, '..', '..');
const FLASH = path.join(REPO, 'flash');
const LAUNCHER = path.join(FLASH, 'launcher.mjs');
const opts = {};
for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i].replace(/^--/, ''); opts[k] = process.argv[++i]; }
const BASE = opts.base ? path.resolve(opts.base) : null;
const WORK = path.resolve(opts.work || fs.mkdtempSync(path.join(os.tmpdir(), 'fsa-pairs-test-')));
const ONLY = opts.only ? new Set(opts.only.split(',')) : null;
fs.mkdirSync(WORK, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FORBIDDEN = new Set([9333, 9334, 9335, 9336, 9337, 9338]);
const guardPort = p => { if (FORBIDDEN.has(Number(p))) throw new Error(`拒绝连接 ${p}`); return Number(p); };
const NODE = process.execPath;

const results = [];
let group = '';
function check(name, cond, detail) {
  results.push({ group, name, ok: !!cond });
  const d = detail === undefined ? '' : '  -- ' + (typeof detail === 'string' ? detail : JSON.stringify(detail));
  console.log(`${cond ? 'PASS' : 'FAIL'}  [${group}] ${name}${cond ? '' : d}`);
}
// 新测试一律用 T:名字最后写明「把启动器改坏哪一处它会红」
const T = (name, breaks, cond, detail) => check(`${name}〔改坏:${breaks}〕`, cond, detail);
const info = (...a) => console.log('      ', ...a);
async function run(name, fn) {
  if (ONLY && !ONLY.has(name)) return;
  group = name;
  console.log(`\n═══ ${name} ═══`);
  try { await fn(); } catch (e) { check('组里没有意外出错', false, String((e && e.stack) || e)); }
}

// ───── 工具(写法照 slots.test.mjs)─────
const rand = () => 20000 + Math.floor(Math.random() * 15000);
// 五个口:[第 1 对调试口, 第 1 对状态口, 起始页口(只写进 FSA_URL,没有人在听), 第 2 对调试口, 第 2 对状态口]
const fivePorts = () => { const a = rand(); return [a, a + 1, a + 2, a + 3, a + 4].map(guardPort); };
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const exists = f => fs.existsSync(f);
const lines = f => (read(f) || '').split('\n').filter(Boolean);
const mode = f => (fs.statSync(f).mode & 0o777).toString(8);
const aliveP = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const stripTime = l => { const i = l.indexOf('  '); return i < 0 ? l : l.slice(i + 2); };   // 运行日志每行 `时间  内容`
// 0.30.0 改名时加的:--base 是冻住的老后台,名字还是旧的;只套在老后台(--base)一侧的输出上(老字 → 新字),新一侧一个字不动。以后 --base 换成 0.30.0 以后的版本时这张表可以删。
// 每条带锚:F4 通知正文末尾的「再打开闪购助手」两边都没换,不能碰。
const RENAME_TABLE = [
  ['以前用过闪购助手,按中文', '以前用过闪购,按中文'],
  ['zh|闪购助手|', 'zh|闪购|'],
  ['en|Flash Sale Helper|', 'en|LiveCueDesk|'],
  ['choose|闪购助手¦', 'choose|选择账号¦'],
  ['name|闪购助手¦', 'name|添加账号¦'],
  // 界面文案精简时改短的框和通知(F1、F2 的选账号框,F4 的「其他账号正在使用」,F5 的起名框):整句带前后的分隔符。起名框的老句有带「打完名字…」和不带两种老后台
  ['zh|闪购|另一个账号的窗口还开着。请先退出专用 Chrome(窗口关了的话,先点一下 Dock 里的专用 Chrome 图标,再按 ⌘Q),等十几秒,再打开闪购助手。', 'zh|其他账号正在使用|闪购助手|在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\n窗口已关闭时，先点程序坞中的图标。'],
  // 通知改成三段(标题说事、副标题标来源、正文说怎么办):老后台的一整条 → 新的标题|副标题|正文
  ['zh|闪购|出错:找不到脚本文件:/nonexistent/none.user.js', 'zh|无法打开闪购助手|闪购助手|程序文件不完整。重新下载 LiveCueDesk。'],
  ['zh|闪购|出错:没有找到 Google Chrome(应在 /Applications/Google Chrome.app)', 'zh|未找到 Google Chrome|闪购助手|将 Google Chrome 安装到「应用程序」文件夹后重试。'],
  ['en|LiveCueDesk|Error: Google Chrome not found (it should be in /Applications/Google Chrome.app)', 'en|Google Chrome not found|Flash Sale Helper|Install Google Chrome in the Applications folder, then try again.'],
  ['¦要打开哪个账号?(30 秒内没选,就当取消。)¦', '¦30 秒后自动取消。¦'],
  ['¦＋ 加一个新账号…', '¦添加账号…'],
  ['¦给新账号起个名字(只存在这台电脑上,最多 20 个字)。新账号第一次要你自己登录。打完名字请用鼠标点「好」(按回车是取消)。¦好¦', '¦名称（最多 20 个字）\n点「添加」保存，按回车键取消。¦添加¦'],
  ['¦给新账号起个名字(只存在这台电脑上,最多 20 个字)。新账号第一次要你自己登录。¦好¦', '¦名称（最多 20 个字）\n点「添加」保存，按回车键取消。¦添加¦'],
];
const unrename = t => RENAME_TABLE.reduce((x, [o, n]) => x.split(o).join(n), t);
const walk = (d, rel = '') => {
  const out = [];
  let ents = [];
  try { ents = fs.readdirSync(path.join(d, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of ents) { const r = path.join(rel, e.name); if (e.isDirectory()) { out.push(r + '/'); out.push(...walk(d, r)); } else out.push(r); }
  return out.sort();
};
const MATCH = '^http://127\\.0\\.0\\.1:\\d+/live/';
const MIN_SCRIPT = path.join(WORK, 'min.user.js');
fs.writeFileSync(MIN_SCRIPT, "// 测试用的最小页面脚本(只被读)\nconst VERSION = '0.0.0';\n");
const procs = [];
const track = c => { procs.push(c); return c; };

function mkCase(name) {
  const C = path.join(WORK, name);
  fs.rmSync(C, { recursive: true, force: true });
  for (const d of ['home', 'root', 'decoy']) fs.mkdirSync(path.join(C, d), { recursive: true });
  fs.mkdirSync(path.join(C, 'home', 'Library', 'Logs'), { recursive: true });
  return { C, home: path.join(C, 'home'), root: path.join(C, 'root'), decoy: path.join(C, 'decoy'), log: path.join(C, 'launcher.log'), notify: path.join(C, 'notify.log') };
}
// ports = fivePorts() 的结果;slots = true 时设 FSA_TEST_SLOTS(账号功能开);plain = true 时六个路径变量指到 root(没开账号功能、两边都一样的对照用);pairs = true 时设 FSA_TEST_PAIRS = 第 2 对的两个口
function envFor(k, { ports, plain = false, slots = false, chrome, cold = false, script = MIN_SCRIPT, pairs = false, extra = {} }) {
  const [p1, p2, p3, q1, q2] = ports;
  const base = plain ? k.root : k.decoy;
  const e = {
    PATH: process.env.PATH, HOME: k.home, TMPDIR: process.env.TMPDIR || '/tmp',
    FSA_TEST: '1', FSA_URL: `http://127.0.0.1:${guardPort(p3)}/live/dashboard`, FSA_MATCH: MATCH, FSA_PORT: String(guardPort(p1)), FSA_STATUS_PORT: String(guardPort(p2)),
    FSA_PROFILE: path.join(base, 'chrome-profile'), FSA_SCRIPT: script, FSA_TOKEN_FILE: path.join(base, 'control-token'),
    FSA_LOG: k.log, FSA_CONTROL_LOG: path.join(base, 'control.log'), FSA_CLICK_LOG: path.join(base, 'click.log'), FSA_SETTINGS: path.join(base, 'settings.json'),
    FSA_NOTIFY_FILE: k.notify, FSA_NO_CAFFEINATE: '1', FSA_CHROME: chrome || path.join(k.C, 'no-such-chrome.app'),
  };
  if (slots) e.FSA_TEST_SLOTS = k.root;
  if (cold) e.FSA_TEST_COLD = '1';
  if (pairs) e.FSA_TEST_PAIRS = `${guardPort(q1)}:${guardPort(q2)}`;
  return { ...e, ...extra };
}
function writeSlots(root, obj) { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, 'slots.json'), typeof obj === 'string' ? obj : JSON.stringify(obj) + '\n', { mode: 0o600 }); }
const TWO = { v: 1, slots: [{ id: 'main', n: '账号甲' }, { id: 's2', n: '账号乙' }], last: 's2' };
const ONE = { v: 1, slots: [{ id: 'main', n: '账号甲' }], last: 'main' };
const coldChromeOf = k => { const d = path.join(k.C, 'fake-chrome.app'); fs.mkdirSync(d, { recursive: true }); return d; };
async function runOnce(launcher, env, args = [], ms = 20000) {
  const c = track(spawn(NODE, [launcher, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }));
  let out = '', err = '';
  c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; });
  const code = await Promise.race([new Promise(r => c.on('exit', (cd, sg) => r(cd == null ? `signal:${sg}` : cd))), sleep(ms).then(() => 'timeout')]);
  if (code === 'timeout') { try { c.kill('SIGKILL'); } catch {} }
  return { code, out, err };
}
function startKeep(launcher, env, args = []) {
  const c = track(spawn(NODE, [launcher, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }));
  let out = '', err = '', code = null;
  c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; });
  const done = new Promise(r => c.on('exit', cd => { code = cd; r(cd); }));
  return { c, done, get code() { return code; }, get out() { return out; }, get err() { return err; }, stop: async () => { if (code == null) { try { c.kill('SIGTERM'); } catch {} await Promise.race([done, sleep(4000)]); if (code == null) { try { c.kill('SIGKILL'); } catch {} } } } };
}
function httpReq(port, method, p, { headers = {}, body } = {}) {
  guardPort(port);
  return new Promise(resolve => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers, timeout: 5000 }, res => { let d = ''; res.setEncoding('utf8'); res.on('data', x => { d += x; }); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', e => resolve({ status: 0, error: e.message }));
    if (body != null) r.write(body);
    r.end();
  });
}
async function waitFor(fn, ms, step = 100) { const end = Date.now() + ms; for (;;) { let v = null; try { v = await fn(); } catch {} if (v) return v; if (Date.now() > end) return null; await sleep(step); } }
// 假的调试口:回 /json/version、/json/list,记下每个请求(方法 + 路径)
function fakeDebugPort(port) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/json/version') res.end(JSON.stringify({ Browser: 'fake', webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/x` }));
    else if (req.url.startsWith('/json/list')) res.end('[]');
    else if (req.url.startsWith('/json/new')) res.end(JSON.stringify({ id: 'fake-tab', type: 'page', url: 'about:blank' }));
    else { res.statusCode = 404; res.end('{}'); }
  });
  return new Promise(r => srv.listen(guardPort(port), '127.0.0.1', () => r({ seen, close: () => new Promise(x => srv.close(x)) })));
}
// 只接连接、不回话的口(调试口「开着但不应答」)
function silentPort(port) {
  const socks = new Set();
  const srv = net.createServer(sk => { socks.add(sk); sk.on('error', () => {}); sk.on('close', () => socks.delete(sk)); });
  return new Promise(r => srv.listen(guardPort(port), '127.0.0.1', () => r({ close: () => { for (const sk of socks) sk.destroy(); return new Promise(x => srv.close(x)); } })));
}
// 假的「另一个窗口的状态口」:GET /status 回 body(字符串),记下被问了几次
function fakeStatusPort(port, body) {
  const hits = { n: 0 };
  const srv = http.createServer((req, res) => { hits.n++; res.setHeader('Content-Type', 'application/json'); res.setHeader('Connection', 'close'); res.end(body); });
  return new Promise(r => srv.listen(guardPort(port), '127.0.0.1', () => r({ hits, close: () => new Promise(x => { srv.close(x); if (srv.closeAllConnections) srv.closeAllConnections(); }) })));
}
const sleeper = (extraArgs = []) => track(spawn(NODE, ['-e', 'setTimeout(() => {}, 120000)', ...extraArgs], { stdio: 'ignore' }));
// 假的「占着某个登录文件夹的专用 Chrome」:一个睡着的 node,命令行里带 --remote-debugging-port=<口>(portArg 不给就不带)和 --user-data-dir=<登录文件夹>,
// 再在登录文件夹里放一个指向它进程号的 SingletonLock。返回 { p, prof }
async function fakeChromeOn(k, id, portArg) {
  const prof = id === 'main' ? path.join(k.root, 'chrome-profile') : path.join(k.root, 'slots', id, 'chrome-profile');
  fs.mkdirSync(prof, { recursive: true });
  const p = sleeper(['--', ...(portArg ? [`--remote-debugging-port=${portArg}`] : []), `--user-data-dir=${prof}`]);
  await sleep(300);
  fs.symlinkSync(`somehost-${p.pid}`, path.join(prof, 'SingletonLock'));
  return { p, prof };
}
const notesOf = k => lines(k.notify).map(l => { try { return JSON.parse(l); } catch { return { text: l }; } });
const JSONH = token => ({ Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' });
const statusOf = async port => { const r = await httpReq(port, 'GET', '/status'); try { return r.status === 200 ? JSON.parse(r.body) : null; } catch { return null; } };

// ───── 第二小步的工具:前台入口(多窗口)用的假 osascript、假的带浏览器级调试接口的 Chrome、假的闪购助手 ─────
// 假 osascript(照 slots.test.mjs 那份,多三处):kind:key / choose / name / confirm(两个按钮的确认框)/ note(只有「好」的框);记 {kind, argv, params} 进 FAKE_OSA_LOG。
//   FAKE_OSA_CHOOSE:用 | 隔开的一串,第 k 次选账号框用第 k 个(k = 日志里已有的 choose 行数):数字 n = 第 n 行;ADD = 以「添加账号」开头的那行;CLOSE = 以「关闭窗口」开头的那行;
//     LAST = 最后一行;CANCEL = 输出 CANCEL;FAIL(或不够用)= 退出码 1。
//   FAKE_OSA_CONFIRM:CLOSE = 点了「关闭」(输出 params[2]);别的、没设 = 退出码 1(点取消)。FAKE_OSA_NAME:JSON 字符串(起名框输入的内容)。
// 它自己是 node 脚本;它只被每个用例自己起的进程用(FSA_TEST_OSASCRIPT 只设在那个用例的环境里);系统的 osascript 一次都不会被调用。
const FAKE_OSA = path.join(WORK, 'fake-osascript.cjs');
fs.writeFileSync(FAKE_OSA, `#!${process.execPath}
const fs = require('fs');
const argv = process.argv.slice(2);
const i = argv.indexOf('--');
const params = i >= 0 ? argv.slice(i + 1) : [];
const script = argv.filter((a, j) => argv[j - 1] === '-e').join('\\n');
const kind = argv[0] === '-l' ? 'key' : /choose from list/.test(script) ? 'choose' : /default answer/.test(script) ? 'name' : /button returned/.test(script) ? 'confirm' : /giving up after/.test(script) ? 'note' : 'other';
const E = process.env, out = x => { process.stdout.write(String(x) + '\\n'); process.exit(0); };
let before = 0;
try { before = fs.readFileSync(E.FAKE_OSA_LOG, 'utf8').split('\\n').filter(l => l && JSON.parse(l).kind === 'choose').length; } catch {}
if (E.FAKE_OSA_LOG) fs.appendFileSync(E.FAKE_OSA_LOG, JSON.stringify({ kind, argv, params }) + '\\n');
if (kind === 'key') { const v = E.FAKE_OSA_KEY; if (v === 'FAIL' || v == null) process.exit(1); out(v); }
else if (kind === 'choose') {
  const seq = E.FAKE_OSA_CHOOSE == null ? [] : E.FAKE_OSA_CHOOSE.split('|'), v = seq[before], rows = params.slice(5);
  if (v == null || v === 'FAIL') process.exit(1);
  if (v === 'CANCEL') out('CANCEL');
  else if (v === 'ADD') out(rows.find(r => r.startsWith('添加账号')));
  else if (v === 'CLOSE') out(rows.find(r => r.startsWith('关闭窗口')));
  else if (v === 'LAST') out(rows[rows.length - 1]);
  else out(rows[Number(v) - 1]);
}
else if (kind === 'name') { if (E.FAKE_OSA_NAME == null) process.exit(1); out(JSON.parse(E.FAKE_OSA_NAME)); }
else if (kind === 'confirm') { if (E.FAKE_OSA_CONFIRM === 'CLOSE') out(params[2]); else process.exit(1); }
else if (kind === 'note') out('OK');
else process.exit(1);
`, { mode: 0o755 });
fs.chmodSync(FAKE_OSA, 0o755);
const osaCalls = k => lines(path.join(k.C, 'osa.log')).map(l => JSON.parse(l));
// 前台启动 + 假 osascript 的环境:FSA_TEST_FRONT=1 算前台;answers 是 FAKE_OSA_* 的答案;cold = false 时 FSA_CHROME 指到不存在的 .app(没有 Chrome 就退出)。只设在这个用例起的进程的环境里
const frontEnv = (k, ports, { pairs = true, answers = {}, cold = true, extra = {} } = {}) => envFor(k, { ports, slots: true, chrome: cold ? coldChromeOf(k) : undefined, cold, pairs, extra: { FSA_TEST_FRONT: '1', FSA_TEST_OSASCRIPT: FAKE_OSA, FAKE_OSA_LOG: path.join(k.C, 'osa.log'), ...answers, ...extra } });
// 两个账号、上次用的是 main(开到窗口 2 的账号不该把「上次用的」改掉:所以不能让「上次用的」就是被选的那个)
const FRONT_TWO = { v: 1, slots: [{ id: 'main', n: '账号甲' }, { id: 's2', n: '账号乙' }], last: 'main' };
// 假的闪购助手:一个睡着的 node,命令行里带 launcher.mjs 和 args(要写 -- 隔开,不然 --slot= 会被 node 当成自己的选项),再把进程号写进 launcher-<调试口>.pid
async function fakeHelper(k, port, args) {
  const p = sleeper(['--', 'launcher.mjs', ...args]);
  await sleep(300);
  fs.writeFileSync(path.join(k.root, `launcher-${port}.pid`), String(p.pid));
  return p;
}
const killQuiet = (...ps) => { for (const p of ps) { try { if (p) p.kill('SIGKILL'); } catch {} } };
// 前台入口进程起出来的子进程:按它写的 pid 文件认。杀之前用 ps 确认命令行里有 --slot= 和这次被测的 launcher 的完整路径(假的闪购助手命令行里只有 launcher.mjs,不带完整路径,不会被误结束);
// waitMs > 0 时先等它自己退出。只结束它自己(SIGTERM,4 秒后还在才 SIGKILL)。这是被测入口起的孙进程,交回说明里写明
async function stopChildByPidfile(file, { waitMs = 0, launcher = LAUNCHER } = {}) {
  const pid = Number(read(file) || 0);
  if (!pid) return { pid: 0 };
  if (waitMs) await waitFor(() => !aliveP(pid), waitMs);
  if (!aliveP(pid)) return { pid, gone: true };
  const cmd = spawnSync('/bin/ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  if (cmd.includes(launcher) && /--slot=/.test(cmd)) {
    try { process.kill(pid, 'SIGTERM'); } catch {}
    await waitFor(() => !aliveP(pid), 4000);
    if (aliveP(pid)) { try { process.kill(pid, 'SIGKILL'); } catch {} }
    return { pid, killed: true, cmd };
  }
  info('stopChildByPidfile:命令行对不上,没动它', pid, cmd.slice(0, 120));
  return { pid, cmd, skipped: true };
}
const cmdOfPid = pid => spawnSync('/bin/ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
// 假的「带浏览器级调试接口的 Chrome」:GET /json/version 回 webSocketDebuggerUrl;WebSocket 握手以后,收到的每条 JSON 记下 method、回 {id, result:{}};
// 收到 Browser.close 就调 onClose()(测试在里面结束自己起的假 Chrome),50 毫秒后关连接。返回 { methods, seen, close }
function fakeCdpBrowser(port, onClose, results = {}) {   // results:{ 方法名: 回的 result };没写的回 {}(P11 用它让「查标签页」回空列表)
  guardPort(port);
  const methods = [], seen = [], socks = new Set();
  const srv = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/json/version') res.end(JSON.stringify({ Browser: 'fake', webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/fake` }));
    else { res.statusCode = 404; res.end('{}'); }
  });
  const frame = obj => { const b = Buffer.from(JSON.stringify(obj)); const h = b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]); return Buffer.concat([h, b]); };
  srv.on('upgrade', (req, sock) => {
    socks.add(sock); sock.on('close', () => socks.delete(sock)); sock.on('error', () => {});
    const acc = crypto.createHash('sha1').update(String(req.headers['sec-websocket-key']) + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n\r\n`);
    let buf = Buffer.alloc(0);
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      for (;;) {   // 只认 ≤125 和 126 两种长度的带掩码文本帧
        if (buf.length < 2) return;
        const op = buf[0] & 0x0f, masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) return;
        const need = off + (masked ? 4 : 0) + len;
        if (buf.length < need) return;
        let payload = Buffer.from(buf.subarray(off + (masked ? 4 : 0), need));
        if (masked) { const m = buf.subarray(off, off + 4); for (let i = 0; i < payload.length; i++) payload[i] ^= m[i % 4]; }
        buf = buf.subarray(need);
        if (op === 8) { try { sock.end(); } catch {} return; }
        if (op !== 1) continue;
        let j = null; try { j = JSON.parse(payload.toString('utf8')); } catch {}
        if (!j) continue;
        methods.push(j.method);
        try { sock.write(frame({ id: j.id, result: results[j.method] || {} })); } catch {}
        if (j.method === 'Browser.close') { try { if (onClose) onClose(); } catch {} setTimeout(() => { try { sock.destroy(); } catch {} }, 50); }
      }
    });
  });
  return new Promise(r => srv.listen(guardPort(port), '127.0.0.1', () => r({ methods, seen, close: () => new Promise(x => { for (const s of socks) { try { s.destroy(); } catch {} } srv.close(x); if (srv.closeAllConnections) srv.closeAllConnections(); }) })));
}

// ═════════════ P0. 静态(读源码,和没改的对照)═════════════
await run('P0', async () => {
  const src = fs.readFileSync(LAUNCHER, 'utf8');
  const bsrc = BASE ? fs.readFileSync(BASE, 'utf8') : null;
  const cnt = (s, w) => s.split(w).length - 1;
  const codeLines = s => s.split('\n').filter(l => !/^\s*\/\//.test(l));   // 整行注释不算
  // ── 第 3 节第 3 条:不带新参数时和没改的逐字一样 ──
  if (bsrc) {
    const openRe = /spawn\('\/usr\/bin\/open', \[[\s\S]*?\], \{ detached: true, stdio: 'ignore' \}\)/;
    T('P0 开 Chrome 的 open -n 那段参数数组(源码)和没改的逐字相同', '改了 --remote-debugging-port、--user-data-dir、后台不降速那几个参数里的任何一个字', !!openRe.exec(src) && !!openRe.exec(bsrc) && openRe.exec(src)[0] === openRe.exec(bsrc)[0]);
    const same = (label, re, breaks) => { const a = re.exec(src), b = re.exec(bsrc); T(`P0 ${label}的函数体和没改的逐字相同`, breaks, !!a && !!b && a[0] === b[0]); };
    same('openAccountNow', /function openAccountNow\(\) \{[\s\S]*?\n\}\n/, '动了 openAccountNow 里任何一个字');
    same('note', /const note = \(level, text, rid\) => \{[\s\S]*?\n  \};/, '动了 note() 里任何一个字(比如让它收下第 1 对的提示)');
    T('P0 旧的 otherAccountChrome 一行和没改的逐字相同(S3h 在盯它)', '改了 otherAccountChrome 那一行', (/const otherAccountChrome = [^\n]*;\n/.exec(src) || [])[0] === (/const otherAccountChrome = [^\n]*;\n/.exec(bsrc) || [])[0] && !!/const otherAccountChrome = /.exec(src));
    T('P0 spawn( 的次数和没改的一样(没新增)', '新加了一处 spawn(', cnt(src, 'spawn(') === cnt(bsrc, 'spawn('), [cnt(src, 'spawn('), cnt(bsrc, 'spawn(')]);
    T('P0 execFileSync( 的次数和没改的一样', '新加了一处 execFileSync(', cnt(src, 'execFileSync(') === cnt(bsrc, 'execFileSync('), [cnt(src, 'execFileSync('), cnt(bsrc, 'execFileSync(')]);
    T('P0 spawnSync( 的次数和没改的一样', '新加了一处 spawnSync(', cnt(src, 'spawnSync(') === cnt(bsrc, 'spawnSync('), [cnt(src, 'spawnSync('), cnt(bsrc, 'spawnSync(')]);
    T('P0 .kill( 的次数和没改的一样(不新增杀进程的代码)', '新加了一处 .kill(', cnt(src, '.kill(') === cnt(bsrc, '.kill('), [cnt(src, '.kill('), cnt(bsrc, '.kill(')]);
    T("P0 通知用的 spawn('osascript' 和没改的一样", "新加了一处 spawn('osascript'", cnt(src, "spawn('osascript'") === cnt(bsrc, "spawn('osascript'"));
    for (const n of ['9335', '9336']) {
      const a = codeLines(src).filter(l => l.includes(n)), b = codeLines(bsrc).filter(l => l.includes(n));
      T(`P0 ${n} 在代码里(整行注释不算)只比没改的多一处,而且就是第 2 对那一行 PAIR2_PORTS`, `把 ${n} 写到别的地方(比如写死在探测、日志或别的口计算里)`, a.length === b.length + 1 && a.some(l => l.startsWith('const PAIR2_PORTS = ')), a);
    }
    check('P0 提醒:launcher.test.mjs 用正则抠的几处(LOGIN、REAL_*、START_URL、realHostOk、appleLanguagesFirst)没动', (() => { for (const re of [/const LOGIN = (.+?);/, /const REAL_MATCH = (.+?);/, /const REAL_START_SITE = (.+?);/, /const REAL_START_URL = (.+?);/, /let START_URL = process\.env\.FSA_URL \|\| REAL_START_URL;/, /const appleLanguagesFirst = [^\n]*/]) { const a = re.exec(src), b = re.exec(bsrc); if (!a || !b || a[0] !== b[0]) return false; } return true; })());
  } else info('没给 --base:P0 里和没改的对照的几条没跑');
  T('P0 没有 pkill、killall、lsof、pgrep', '在 launcher 里新加了按名字或端口杀进程的代码', ['pkill', 'killall', 'lsof', 'pgrep'].every(w => !src.includes(w)));
  T("P0 开 Chrome 的 '/usr/bin/open' 仍然只出现一次", "为第 2 个窗口另写一处 '/usr/bin/open'", cnt(src, "'/usr/bin/open'") === 1, cnt(src, "'/usr/bin/open'"));
  // ── 第 1 对原式不动 ──
  T('P0 第 1 对的口逐字是原式(FSA_PORT || 9333、FSA_STATUS_PORT || 9334)', '把第 1 对的默认口改了', src.includes('Number(process.env.FSA_PORT || 9333)') && src.includes('Number(process.env.FSA_STATUS_PORT || 9334)'));
  T('P0 第 2 对的口:PORT / STATUS_PORT 在 PAIR === 2 时取 PAIR2_PORTS,正式 = 写死那一对,测试 = FSA_TEST_PAIRS', '第 2 对的口不跟 PAIR 走、或测试模式也用写死的口', /const PORT = PAIR === 2 \? PAIR2_PORTS\[0\] : Number\(process\.env\.FSA_PORT \|\| 9333\);/.test(src) && /const STATUS_PORT = PAIR === 2 \? PAIR2_PORTS\[1\] : Number\(process\.env\.FSA_STATUS_PORT \|\| 9334\);/.test(src) && /const PAIR2_PORTS = TEST \? \(testPairPorts\(process\.env\.FSA_TEST_PAIRS\) \|\| \[NaN, NaN\]\) : \[9335, 9336\];/.test(src));
  T('P0 控制密钥:第 2 对 = SUPPORT/control-token-<状态口>,第 1 对原式', '第 2 对也用 control-token(两个窗口抢同一个密钥文件)', src.includes("PAIR === 2 ? path.join(SUPPORT, `control-token-${STATUS_PORT}`) : (!SLOT_ROOT && process.env.FSA_TOKEN_FILE) || path.join(SUPPORT, 'control-token')"));
  T('P0 日志前缀:第 2 对 = [编号@2] ,第 1 对原式', '去掉 @2,或让第 1 对也带 @2', src.includes('PAIR === 2 ? `[${SLOT.id}@2] ` : SLOT.id === \'main\' ? \'\' : `[${SLOT.id}] `'));
  T('P0 pid 文件的公式没动(launcher-<调试口>.pid,第 2 对自然是自己的)', '把 pid 文件名改成不带调试口', src.includes('const PIDFILE = path.join(PID_DIR, `launcher-${PORT}.pid`);'));
  // ── 第 2 节第 1、2、6 条 ──
  {
    const m = /^const isFrontLaunch = .+;$/m.exec(src);
    const fn = m ? new Function(m[0] + '; return isFrontLaunch;')() : null;
    T('P0 isFrontLaunch 仍是单独一行', '把 isFrontLaunch 拆成多行', !!fn);
    if (fn) {
      const A = ['node', 'launcher.mjs'], APPDIR = '/Applications/Flash Sale Helper.app/Contents/Resources';
      T('P0 isFrontLaunch:.app 里带 --pair=2 不算前台启动', '没把 --pair= 排除掉', fn(APPDIR, [...A, '--pair=2'], false) === false);
      T('P0 isFrontLaunch:.app 里带 --pair(没有值)不算前台启动', '没把 --pair 排除掉', fn(APPDIR, [...A, '--pair'], false) === false);
      T('P0 isFrontLaunch:forced 带 --pair=1 不算前台启动', '没把 --pair= 排除掉', fn('/tmp/x/app', [...A, '--pair=1'], true) === false);
      T('P0 isFrontLaunch:.app 里什么参数都没有仍然是前台启动(没误伤)', '把条件改反了', fn(APPDIR, A, false) === true);
      T('P0 isFrontLaunch:.app 里带 --slot=s2 仍然不算(原有规矩没丢)', '丢了 --slot 那一项', fn(APPDIR, [...A, '--slot=s2'], false) === false);
    }
  }
  T('P0 SLOT_TEST_VARS 里有 FSA_TEST_PAIRS(正式运行设了就被拒)', '把 FSA_TEST_PAIRS 从 SLOT_TEST_VARS 拿掉', /const SLOT_TEST_VARS = \[[^\]]*'FSA_TEST_PAIRS'[^\]]*\];/.test(src));
  // ── 纯函数那一段 ──
  const a = src.indexOf('// ── 账号(顶层,纯函数)开始 ──'), b = src.indexOf('// ── 账号(顶层,纯函数)结束 ──');
  const seg = src.slice(a, b).split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
  const banned = ['LANG', 'notify(', 'log(', 'cmdOf', 'pidAlive', 'isLauncher', 'lockedChromePid', 'errorWith'];
  T('P0 纯函数那一段(开始/结束标记之间)里没有用后面才定义的东西(LANG、notify(、log(、cmdOf…)', '在 pairArg / debugPortOf / testPairPorts 里用了 log( 或 cmdOf 之类', a > 0 && b > a && banned.every(w => !seg.includes(w)), banned.filter(w => seg.includes(w)));
  T('P0 pairArg、debugPortOf、testPairPorts 三个函数都在纯函数那一段里', '把它们挪到段外', ['function pairArg(', 'function debugPortOf(', 'function testPairPorts('].every(w => seg.includes(w)));
  // ── 取出来直接跑 ──
  const grab = re => { const m = re.exec(src); return m ? m[0] : null; };
  const pa = grab(/function pairArg\(argv\) \{[\s\S]*?\n\}\n/), dp = grab(/function debugPortOf\(cmd\) \{[\s\S]*?\n\}\n/), tp = grab(/function testPairPorts\(s\) \{[\s\S]*?\n\}\n/);
  T('P0 取得出 pairArg、debugPortOf、testPairPorts 三段源码', '改了函数的写法让它取不出来(或删了)', !!(pa && dp && tp));
  if (pa && dp && tp) {
    const pairArg = new Function(pa + '; return pairArg;')(), debugPortOf = new Function(dp + '; return debugPortOf;')(), testPairPorts = new Function(tp + '; return testPairPorts;')();
    const A = ['node', 'launcher.mjs'];
    const pcase = (label, args, want) => T(`P0 pairArg:${label} → ${JSON.stringify(want)}`, '改了 --pair 的认法', JSON.stringify(pairArg([...A, ...args])) === JSON.stringify(want), pairArg([...A, ...args]));
    pcase('没写', [], { n: 1 });
    pcase('--pair=1', ['--pair=1'], { n: 1 });
    pcase('--pair=2', ['--pair=2'], { n: 2 });
    pcase('--slot=s2 --pair=2', ['--slot=s2', '--pair=2'], { n: 2 });
    pcase('--pair=2 写了两次一样', ['--pair=2', '--pair=2'], { n: 2 });
    pcase('--pair(没有等号)', ['--pair'], { bad: true });
    pcase('--pair=(空)', ['--pair='], { bad: true });
    pcase('--pair=3', ['--pair=3'], { bad: true });
    pcase('--pair=0', ['--pair=0'], { bad: true });
    pcase('--pair=02', ['--pair=02'], { bad: true });
    pcase('--pair=1 --pair=2(写了两次又不一样)', ['--pair=1', '--pair=2'], { bad: true });
    pcase('--pair=2x', ['--pair=2x'], { bad: true });
    pcase('--pairs=2(别的名字,不是 --pair)', ['--pairs=2'], { n: 1 });
    const dcase = (label, cmd, want) => T(`P0 debugPortOf:${label} → ${want}`, '改了从命令行取调试口的正则', debugPortOf(cmd) === want, debugPortOf(cmd));
    dcase('正常(后面还有参数)', 'Chrome --remote-debugging-port=23456 --user-data-dir=/x/y', 23456);
    dcase('在结尾', 'Chrome --user-data-dir=/x/y --remote-debugging-port=23456', 23456);
    dcase('后面是换行(ps 输出的结尾)', 'Chrome --remote-debugging-port=23456\n', 23456);
    dcase('六位数不当五位数(234560 不是 23456)', 'Chrome --remote-debugging-port=234560 --x', 234560);
    dcase('数字后面跟字母:取不到', 'Chrome --remote-debugging-port=23456abc --x', null);
    dcase('没有这个参数', 'Chrome --user-data-dir=/x/y', null);
    dcase('等号后面没有数字', 'Chrome --remote-debugging-port= --x', null);
    dcase('= 0 的口(--remote-debugging-port=0)读成 0', 'Chrome --remote-debugging-port=0 --x', 0);
    dcase('名字只是前缀像(--x--remote-debugging-port=1)', 'Chrome --x--remote-debugging-port=23456 --y', null);
    dcase('登录文件夹的路径里带空格也不影响', 'Chrome --remote-debugging-port=23456 --user-data-dir=/Users/x/Library/Application Support/FlashSaleHelper/slots/s2/chrome-profile --no-first-run', 23456);
    dcase('不是字符串(null)', null, null);
    const tcase = (label, s, want) => T(`P0 testPairPorts:${label} → ${JSON.stringify(want)}`, '改了 FSA_TEST_PAIRS 的写法', JSON.stringify(testPairPorts(s)) === JSON.stringify(want), testPairPorts(s));
    tcase('23456:23457', '23456:23457', [23456, 23457]);
    tcase('没有冒号', '23456', null);
    tcase('三段', '1:2:3', null);
    tcase('带字母', 'a:b', null);
    tcase('空', '', null);
    tcase('不是字符串', undefined, null);
  }
  // ── main() 里的位置 ──
  T('P0 main():wrongPairChrome 在前台入口之后、找脚本文件之前、写 pid 文件之前', 'wrongPairChrome 放到写 pid 文件之后(在播窗口的后台会因 pid 文件被改而退出)', (() => { const m = src.indexOf('async function main()'); const a3 = src.indexOf('if (FRONT) await frontDoor();', m), a4 = src.indexOf('const pairWhy = wrongPairChrome() || sameSlotOtherPair();', m), a4b = src.indexOf('if (pairWhy) await refuseOtherPair(pairWhy);', m), a5 = src.indexOf('fs.existsSync(SCRIPT_FILE)', m), a6 = src.indexOf('fs.writeFileSync(PIDFILE', m); return m > 0 && a3 > m && a4 > a3 && a4b > a4 && a5 > a4b && a6 > a5; })());
  T('P0 main():调试口没回话那一支用 otherAccountOnMyPair,不再用 otherAccountChrome', '换回 otherAccountChrome(第 2 个启动器被第 1 个账号的 Chrome 拦下)', src.includes("if (otherAccountOnMyPair()) await refuseForeign('启动(调试口没回话)');") && !/if \(otherAccountChrome\(\)\) await refuseForeign/.test(src));
  T('P0 --pair 的检查在 const SLOT = 之前、在 --add-account 的检查之后,而且是退出码 2', '把 --pair 的检查挪到 const SLOT 后面(那时已经算过一遍账号)', (() => { const i1 = src.indexOf("--pair 的写法不对"), i2 = src.indexOf('const SLOT = (() =>'), i3 = src.indexOf('--add-account 不能和 --slot 一起用'); return i3 > 0 && i1 > i3 && i2 > i1 && /process\.exit\(2\); \}\n\}\nconst SLOT = /.test(src); })());
  if (bsrc) { const bodyRe = /startStatusServer\(\(\) => \{\n([\s\S]*?)\n  \}, \(action, source, rid\) => control\(action, source, rid\)\);/, newRe = /startStatusServer\(withPairHint\(\(\) => \{\n([\s\S]*?)\n  \}\), \(action, source, rid\) => control\(action, source, rid\)\);/; const a = newRe.exec(src), b = bodyRe.exec(bsrc); const LS_LINE = '    out.last_stop = stopRep;   // 后台小改合集:页面最近一次停下是怎么停的、谁停的(没有时 null;见 stopReportOf)'; T('P0 getStatus 的函数体(状态口回话的内容)去掉后台小改合集加的 last_stop 那一行以后和没改的逐字相同', '改了第 1 对 /status 的内容或早退条件;或去掉 last_stop 那一行', !!a && !!b && a[1].includes(LS_LINE) && a[1].replace(LS_LINE + '\n', '') === b[1]); }
  T('P0 20 秒后上一个闪购助手还活着:只有 PAIR === 2 才 process.exit(1),在写 pid 文件之前;第 1 对不带这个条件', '把条件放宽到第 1 对(多账号不带 --pair 也变成退出)', (() => { const m = src.indexOf('async function main()'); const i = src.indexOf('if (PAIR === 2 && pidAlive(pid)) {', m), w = src.indexOf('fs.writeFileSync(PIDFILE', m); return i > m && w > i && /if \(PAIR === 2 && pidAlive\(pid\)\) \{[^\n]*process\.exit\(1\);/.test(src) && !/if \(MULTI && pidAlive\(pid\)\)/.test(src); })());
  T('P0 lockInfo 多返回了 cmd,签名没变', '去掉 cmd 字段(wrongPairChrome 就取不到调试口)', /function lockInfo\(profile = PROFILE\) \{/.test(src) && /state: c === null \? 'unknown' : c\.includes\(profile\) \? 'mine' : 'other', cmd: c \}/.test(src));
  // ═══ 第二小步(多窗口)的静态对照 ═══
  const fnOf = (s, re) => { const m = re.exec(s); return m ? m[0] : null; };
  if (bsrc) {
    {
      const re = /async function launchChild\(id\) \{[\s\S]*?\n\}\n/;
      const nl = fnOf(src, re), ol = fnOf(bsrc, re);
      const logs = ['前台启动:选了 ', '前台启动:子进程起不来:', ' 在 8 秒内自己退出了,退出码 ', ' 的状态口有应答,入口退出', ' 的状态口还没应答,入口退出(它接着在后台跑)'];
      const exitsNew = ['process.exit(r.exited.code == null ? 1 : r.exited.code);', 'process.exit(1);', 'process.exit(0);'], exitsOld = ['process.exit(exited.code == null ? 1 : exited.code);', 'process.exit(1);', 'process.exit(0);'];
      T('P0 launchChild 把起子进程挪进了 startChild(id, 1),五句日志的原文和没改的一样', '动了 launchChild 的日志或退出码', !!nl && !!ol && nl.includes('await startChild(id, 1)') && logs.every(w => nl.includes(w) && ol.includes(w)) && exitsNew.every(w => nl.includes(w)) && exitsOld.every(w => ol.includes(w)));
    }
    {
      const re = /async function frontDoor\(\) \{[\s\S]*?\n\}\n/;
      const nf = fnOf(src, re), ofn = fnOf(bsrc, re);
      const gate = '  if (!single && PAIRS_READY) await frontDoorMulti();   // 第二小步:有窗口开着时在里面退出;什么都没开着就原样往下走(和 0.11.8 一样)\n';
      const oldSay = "notify('没选账号,闪购助手没有打开。要用的话再双击一次。', 'No account was chosen, so Flash Sale Helper did not open. Double-click it again when you need it.');", newSay = "notify('未选择账号\\n闪购助手未打开。', 'No account selected\\nFlash Sale Helper wasn’t opened.');";
      T('P0 frontDoor 去掉「if (!single && PAIRS_READY) await frontDoorMulti();」这一行、超时那条通知换成新字以后和没改的逐字相同', '动了 frontDoor 别的字', !!nf && !!ofn && nf.includes(gate) && ofn.includes(oldSay) && nf.replace(gate, '') === ofn.replace(oldSay, newSay));
    }
    for (const [label, re, breaks] of [['saveLastStop', /function saveLastStop\(r\) \{[\s\S]*?\n\}\n/, '只改写的那一处(改名的目标)'], ['clearLastStop', /function clearLastStop\(\) \{[^\n]*\n/, '改了 clearLastStop'], ['loadLastStop', /function loadLastStop\(\) \{[\s\S]*?\n\}\n/, '改了 loadLastStop'], ['LAST_STOP_FILE 那一行', /const LAST_STOP_FILE = [^\n]*\n/, '改了 LAST_STOP_FILE 的位置']]) {
      const a = fnOf(src, re), b = fnOf(bsrc, re);
      // 后台小改合集:saveLastStop 故意多了一句 fs.fsyncSync(fd);(写完先落盘);去掉这一句以后仍要和没改的逐字相同,而且这一句确实在
      const FSYNC = ' fs.fsyncSync(fd);';
      const same = label === 'saveLastStop' ? !!a && !!b && a.includes(FSYNC) && a.replace(FSYNC, '') === b : !!a && !!b && a === b;
      T(`P0 ${label}${label === 'saveLastStop' ? '(去掉后台小改合集加的 fsync 那一句)' : ''}和没改的逐字相同(已停止的记录跟账号走,第 2 对不碰第 1 个账号的那份)`, label === 'saveLastStop' ? breaks + ';或去掉 fsync' : breaks, same);
    }
    T('P0 notify 三段:标题、正文按第一个换行拆,副标题 = 闪购助手 / Flash Sale Helper 加 pairTag(useEn)(只有这一处),osascript 那一句带 subtitle', '改了通知的三段写法', src.includes("const title = cut < 0 ? say : say.slice(0, cut), subtitle = (useEn ? 'Flash Sale Helper' : '闪购助手') + pairTag(useEn), text = cut < 0 ? '' : say.slice(cut + 1);") && src.includes('`display notification ${JSON.stringify(text)} with title ${JSON.stringify(title)} subtitle ${JSON.stringify(subtitle)}`') && cnt(src, 'pairTag(useEn)') === 1 && cnt(bsrc, 'const title = useEn ? \'Flash Sale Helper\' : \'闪购助手\', text = useEn ? en : msg;') === 1);
    T('P0 .kill( 的次数和 process.kill( 的次数都和没改的一样(关窗口不新增任何杀进程的代码)', '关窗口改成发信号或杀进程', cnt(src, 'process.kill(') === cnt(bsrc, 'process.kill(') && cnt(src, '.kill(') === cnt(bsrc, '.kill('), [cnt(src, 'process.kill('), cnt(bsrc, 'process.kill(')]);
  }
  {
    const fs2 = fnOf(src, /async function startChild\(id, pair = 1\) \{[\s\S]*?\n\}\n/);
    T('P0 startChild:第 1 对命令行逐字是 [file, `--slot=${id}`],第 2 对多一个 --pair=2,等的是 PAIR_PORTS[pair][1]', '第 2 对不带 --pair=2 / 等错口', !!fs2 && fs2.includes("pair === 2 ? [file, `--slot=${id}`, '--pair=2'] : [file, `--slot=${id}`]") && fs2.includes('portOpen(PAIR_PORTS[pair][1])') && !fs2.includes('portOpen(PAIR_PORTS[1]'));
  }
  T('P0 PAIRS_READY 那一行逐字:测试 = FSA_TEST_PAIRS 且 SLOT_ROOT,正式 = PID_DIR 下的 pair2-gate-ready', '正式运行不看标记文件就放出第二个窗口', src.includes("const PAIRS_READY = TEST ? !!(process.env.FSA_TEST_PAIRS && SLOT_ROOT) : fs.existsSync(path.join(PID_DIR, 'pair2-gate-ready'));"));
  T('P0 前台入口只在 PAIRS_READY 为真时进 frontDoorMulti(不带 --base 也查;总开关没开时双击入口照旧)', '去掉 PAIRS_READY 条件 / 多了别的调用处', src.includes('  if (!single && PAIRS_READY) await frontDoorMulti();') && cnt(src, 'await frontDoorMulti()') === 1);
  T('P0 MAX_PAIRS 是 2', '改成 3(第 3 对的口代码里没有)', src.includes('const MAX_PAIRS = 2;'));
  T('P0 探测只在 `PAIR === 1 && MULTI && PAIRS_READY` 时开、间隔 10000、问的是 PAIR_PORTS[2][1]、看 schema === 1', '去掉某个条件 / 改间隔', src.includes('if (PAIR === 1 && MULTI && PAIRS_READY) {') && src.includes('setInterval(probeOtherPair, 10000);') && src.includes('PAIR_PORTS[2][1]}/status') && src.includes('up = !!j && j.schema === 1;'));
  {
    const cw = fnOf(src, /async function closeWindowAt\(a\) \{[\s\S]*?\n\}\n/);
    T("P0 Browser.close 在整个文件里只出现一次,在 closeWindowAt 里(关窗口 = 让那个 Chrome 自己正常退出,不发信号)", '关窗口改成发信号或杀进程', cnt(src, "'Browser.close'") === 1 && !!cw && cw.includes("'Browser.close'") && !/\.kill\(|SIGTERM|SIGKILL/.test(cw));
  }
  T('P0 CONFIRM_SCRIPT 的默认按钮是 item 4(取消),不是「关闭」', '默认按钮改成「关闭」(一回车就关)', src.includes('default button (item 4 of argv) cancel button (item 4 of argv) giving up after 60'));
  {   // 直播安全:窗口已经开着、再开一个时,选账号框不给默认选中项(直播中双击再回车不会开出第二个窗口)
    const line = (t, name) => (new RegExp(`const ${name} = \\[[^\\n]*\\];\\n`).exec(t) || [])[0];
    const nd = line(src, 'CHOOSE_NODEFAULT_SCRIPT'), old = line(src, 'CHOOSE_SCRIPT'), fm = fnOf(src, /async function frontDoorMulti\(\) \{[\s\S]*?\n\}\n/);
    T('P0 CHOOSE_NODEFAULT_SCRIPT 里没有 default items;CHOOSE_SCRIPT 一行和没改的逐字相同(旧路在用);frontDoorMulti 的选账号框在 pair 真(还有窗口可开)时用前者、满了才用 CHOOSE_SCRIPT', '又给了默认选中项 / 动了 CHOOSE_SCRIPT / 窗口开着时回车就能开第二个', !!nd && !nd.includes('default items') && nd.includes('choose from list') && !!old && old.includes('default items') && (!bsrc || line(bsrc, 'CHOOSE_SCRIPT') === old) && !!fm && fm.includes('osaScript(pair ? CHOOSE_NODEFAULT_SCRIPT : CHOOSE_SCRIPT,'));
  }
  {
    const fm = fnOf(src, /async function frontDoorMulti\(\) \{[\s\S]*?\n\}\n/);
    T('P0 frontDoorMulti 里 setLast( 只出现一次,而且前面是 `if (pair === 1 && !added)`', '开到窗口 2 也改「上次用的」', !!fm && cnt(fm, 'setLast(') === 1 && fm.includes('if (pair === 1 && !added) setLast(id);'));
  }
  {
    const iBlock = src.indexOf('// ───────── 同时开两个窗口:前台入口(第二小步)─────────'), iFront = src.indexOf('async function frontDoor()'), iAdd = src.indexOf('async function addAccountOnly()'), iWait = src.indexOf('async function waitUntil(');
    T('P0 新函数块(CONFIRM_SCRIPT 到 frontDoorMulti)在 waitUntil 后面,不在 frontDoor 和 addAccountOnly 之间', '挪进 slots S4d 切片的那一段', iBlock > iWait && iWait > 0 && !(iBlock > iFront && iBlock < iAdd) && src.indexOf('async function frontDoorMulti()') > iBlock);
  }
  T('P0 launcher.mjs 里没有「--pair=2 不能和 --add-account 一起用」「测试模式下 --pair=2 必须设 FSA_TEST_SLOTS」两句(到不了的代码已删)', '又加回去', !src.includes('--pair=2 不能和 --add-account 一起用') && !src.includes('测试模式下 --pair=2 必须设 FSA_TEST_SLOTS'));
});

// ═════════════ P1. 不带新参数时和没改的一模一样(同样的环境新旧各跑一遍:退出码、日志、通知、建出的文件名、密钥和 pid 文件名)═════════════
await run('P1', async () => {
  if (!BASE) { info('没给 --base:P1 没跑'); return; }
  const norm = (k, s) => s.split(k.C).join('<C>');
  const once = async (which, name, o, ports) => {
    const k = mkCase(`P1-${name.replace(/\W+/g, '_')}-${which}`);
    if (!o.fresh) fs.mkdirSync(path.join(k.root, 'chrome-profile'), { recursive: true });   // 「用过的电脑」
    if (o.lang) fs.writeFileSync(path.join(k.root, 'lang.json'), JSON.stringify({ lang: o.lang, at: 5 }) + '\n');
    if (o.slotsFile) writeSlots(k.root, o.slotsFile);
    const env = envFor(k, { ports, plain: !o.slotsFile, slots: !!o.slotsFile, chrome: o.cold ? coldChromeOf(k) : undefined, cold: !!o.cold, pairs: !!o.pairs, script: o.script, extra: o.sys ? { FSA_TEST_SYSLANG: o.sys } : {} });
    const args = [...(o.args || []), ...(which === 'new' ? (o.newArgs || []) : [])];
    const launcher = which === 'base' ? BASE : LAUNCHER;
    let code = null, files = null, went = null;
    if (o.cold) {
      const L = startKeep(launcher, env, args);
      went = !!(await waitFor(() => /启动专用 Chrome/.test(read(k.log) || ''), 20000));
      await sleep(500);
      files = walk(k.root);   // 还在运行时的文件:pid 文件、密钥文件的名字都在
      await L.stop();
    } else {
      const r = await runOnce(launcher, env, args, 20000);
      code = r.code; files = walk(k.root);
    }
    const ren = which === 'base' ? unrename : x => x;
    return { code, went, files, log: lines(k.log).map(stripTime).map(l => ren(norm(k, l))), notify: notesOf(k).map(j => ren(norm(k, `${j.lang}|${j.title}|${'subtitle' in j ? j.subtitle + '|' : ''}${j.text}`))) };
  };
  const scenarios = [
    ['没有 Chrome(没开账号功能)', {}],
    ['找不到脚本', { script: '/nonexistent/none.user.js' }],
    ['英文', { lang: 'en' }],
    ['新装 + 系统语言 en-US', { sys: 'en-US', fresh: true }],
    ['没有 Chrome(账号清单只有 main)', { slotsFile: ONE }],
    ['冷启动(两个账号,--slot=s2)', { slotsFile: TWO, cold: true, args: ['--slot=s2'] }],
    ['冷启动(两个账号,--slot=s2;新的多带 --pair=1)', { slotsFile: TWO, cold: true, args: ['--slot=s2'], newArgs: ['--pair=1'] }],
    ['冷启动(账号清单只有 main)', { slotsFile: ONE, cold: true }],
    ['没有 Chrome(账号清单只有 main;设了 FSA_TEST_PAIRS = 第二个窗口已放出)', { slotsFile: ONE, pairs: true }],
    ['冷启动(账号清单只有 main;设了 FSA_TEST_PAIRS = 第二个窗口已放出)', { slotsFile: ONE, cold: true, pairs: true }],
    ['冷启动(没开账号功能)', { cold: true }],
  ];
  for (const [name, o] of scenarios) {
    const ports = fivePorts();
    const res = { base: await once('base', name, o, ports), new: await once('new', name, o, ports) };
    const same = JSON.stringify(res.base) === JSON.stringify(res.new);
    T(`P1 ${name}:退出码、日志、通知、建出的文件(含 pid 文件、密钥文件的名字)和没改的一样`, '让不带 --pair 的路径多写一行日志、多建一个文件、或换了 pid / 密钥文件名', same, same ? undefined : res);
    if (o.cold) T(`P1 ${name}:走到了「启动专用 Chrome」,pid 文件是 launcher-<调试口>.pid、密钥文件是 control-token`, '第 1 对的 pid 文件名或密钥文件名变了', res.new.went && res.new.files.includes(`launcher-${ports[0]}.pid`) && res.new.files.includes('control-token'), res.new.files);
  }
  // ── 第二小步:前台入口(双击 .app)单窗口时和没改的一样。同样的环境新旧各跑一遍:退出码、假 osascript 被调的次数和参数、日志、通知、slots.json、建出的文件 ──
  // 前台入口起出来的子进程(后台程序)是孙进程:等它走到「启动专用 Chrome」以后,按它写的 pid 文件结束(只结束它自己)
  const normF = (k, s) => s.split(k.C).join('<C>').split(BASE).join('<L>').split(LAUNCHER).join('<L>').replace(/进程号 \d+/g, '进程号 N');
  // 入口进程(行都以「前台启动:」开头)和它起的子进程写同一个日志文件,谁先谁后看入口每 200 毫秒一次的探口落在哪,所以拆成两份各自按原顺序比(不比两份之间的先后)
  const splitLog = ls => ({ logFront: ls.filter(l => l.startsWith('前台启动:')), logChild: ls.filter(l => !l.startsWith('前台启动:')) });
  const onceFront = async (which, key, o, ports) => {
    const k = mkCase(`P1-F-${key}-${which}`);
    writeSlots(k.root, o.slotsObj || FRONT_TWO);
    const launcher = which === 'base' ? BASE : LAUNCHER;
    const env = frontEnv(k, ports, { pairs: !!o.pairs, answers: o.answers || {}, cold: o.cold !== false });
    const fcs = [];
    for (const [id, port] of o.fakes || []) fcs.push(await fakeChromeOn(k, id, port));
    const r = await runOnce(launcher, env, [], 30000);
    await sleep(1500);
    const child = o.child ? await waitFor(() => /启动专用 Chrome/.test(read(k.log) || ''), 15000) : null;
    const files = walk(k.root);
    killQuiet(...fcs.map(x => x.p));
    const stopped = [];
    for (const port of [ports[0], ports[3]]) stopped.push(await stopChildByPidfile(path.join(k.root, `launcher-${port}.pid`), { launcher }));
    await waitFor(() => stopped.every(s => !s.pid || !aliveP(s.pid)), 6000);
    const ren = which === 'base' ? unrename : x => x;
    return { code: r.code, child: !!child, files, osa: osaCalls(k).map(c => ren(`${c.kind}|${c.params.map(x => normF(k, x)).join('¦')}`)), ...splitLog(lines(k.log).map(stripTime).map(l => ren(normF(k, l)))), notify: notesOf(k).map(j => ren(normF(k, `${j.lang}|${j.title}|${'subtitle' in j ? j.subtitle + '|' : ''}${j.text}`))), slots: read(path.join(k.root, 'slots.json')) };
  };
  const frontScenarios = [
    ['F1 前台入口(两个账号、什么都没开着、没设 FSA_TEST_PAIRS、假 osascript 选第 2 行)', 'F1', { pairs: false, answers: { FAKE_OSA_CHOOSE: '2' }, child: true }, '没放出第二个窗口也走新入口'],
    ['F2 前台入口(两个账号、什么都没开着、设了 FSA_TEST_PAIRS = 第二个窗口已放出、选第 2 行)', 'F2', { pairs: true, answers: { FAKE_OSA_CHOOSE: '2' }, child: true }, '什么都没开着时不回到旧路'],
    ['F3 前台入口(单账号、没按 ⌥、设了 FSA_TEST_PAIRS)', 'F3', { pairs: true, slotsObj: ONE, cold: false, answers: { FAKE_OSA_KEY: '0' } }, '单账号也走新入口 / 单账号也探测'],
    ['F5 前台入口(单账号、按着 ⌥、设了 FSA_TEST_PAIRS,起名「账号丁」)', 'F5', { pairs: true, slotsObj: ONE, answers: { FAKE_OSA_KEY: '1', FAKE_OSA_NAME: JSON.stringify('账号丁') }, child: true }, '单账号按 ⌥ 也走新入口 / 单账号加账号的路变了'],
    ['F4 前台入口(两个账号的登录文件夹同时被占、没设 FSA_TEST_PAIRS)', 'F4', { pairs: false, fakes: [['main', 'P1'], ['s2', 'P1']] }, '没放出也改了接回的认法'],
  ];
  // 起名框要说清楚点「添加」(默认按钮是「取消」;原文由 smallfix S6、slots S5a 钉着)。只有 F5 会弹起名框:新的恰好弹一次、提示语以这一句结尾;整个结果照旧和没改的逐字比(改短的框按 RENAME_TABLE 换算)
  const NAME_ADD = '点「添加」保存，按回车键取消。';
  for (const [name, key, o, breaks] of frontScenarios) {
    const ports = fivePorts();
    const oo = { ...o, fakes: (o.fakes || []).map(([id, p]) => [id, p === 'P1' ? ports[0] : ports[3]]) };
    const res = { base: await onceFront('base', key, oo, ports), new: await onceFront('new', key, oo, ports) };
    let addOk = true;
    if (key === 'F5') {
      const nn = res.new.osa.filter(s => s.startsWith('name|'));
      addOk = nn.length === 1 && String(nn[0].split('¦')[1]).endsWith(NAME_ADD);
    }
    const same = addOk && JSON.stringify(res.base) === JSON.stringify(res.new) && (!o.child || (res.new.child && res.base.child));   // 要起子进程的场景:两边都真的走到了「启动专用 Chrome」(不是两边都空跑)
    T(`P1 ${name}:退出码、弹框、日志、通知、slots.json、建出的文件和没改的一样${key === 'F5' ? '(起名框的提示语以「点「添加」保存，按回车键取消。」结尾)' : ''}`, breaks, same, same ? undefined : res);
  }
});

// ═════════════ P2. 参数检查:都退出 2、什么文件都不建 ═════════════
await run('P2', async () => {
  const mk = (name, { slotsFile = TWO, slots = true, pairs = true, extra = {} } = {}) => {
    const k = mkCase(name);
    if (slotsFile) writeSlots(k.root, slotsFile);
    const ports = fivePorts();
    return { k, ports, env: envFor(k, { ports, slots, pairs, extra }) };   // FSA_CHROME 是不存在的 .app:就算检查漏了,launcher 也只会因为没有 Chrome 退出 1
  };
  const rej = async (label, breaks, args, o = {}, re = /不启动/) => {
    const { k, env } = mk(`P2-${label.replace(/\W+/g, '_')}`, o);
    const before = walk(k.C);
    const r = await runOnce(LAUNCHER, o.mutate ? o.mutate(env, k) : env, args, 15000);
    const added = walk(k.C).filter(f => !before.includes(f));
    T(`P2 ${label}:退出码 2、stderr 有说明、什么文件都没建`, breaks, r.code === 2 && re.test(r.err) && added.length === 0, { code: r.code, err: r.err.slice(0, 300), added });
  };
  await rej('--pair(没有等号)', '没把 --pair 当写错', ['--slot=s2', '--pair']);
  await rej('--pair=(空)', '没把 --pair= 当写错', ['--slot=s2', '--pair=']);
  await rej('--pair=3', '认了 3', ['--slot=s2', '--pair=3']);
  await rej('--pair=0', '认了 0', ['--slot=s2', '--pair=0']);
  await rej('--pair=02', '把 --pair=02 当成 2(pairArg 用 Number 认)', ['--slot=s2', '--pair=02']);
  await rej('--pair=1 --pair=2(写了两次又不一样)', '认了第一个', ['--slot=s2', '--pair=1', '--pair=2']);
  await rej('--pair=2 但没有 --slot', '拿掉「必须带 --slot」', ['--pair=2']);
  await rej('--pair=2 --slot=s9(清单里没有这个账号)', '--pair=2 绕过了 pickSlot 的检查', ['--slot=s9', '--pair=2']);
  await rej('--pair=2 但没有 slots.json(单账号)', '拿掉「必须是多账号」', ['--slot=main', '--pair=2'], { slotsFile: null });
  await rej('--pair=2 但账号清单只有 main(单账号)', '拿掉「必须是多账号」', ['--slot=main', '--pair=2'], { slotsFile: ONE });
  await rej('--pair=2 --add-account', '拿掉「不能和 --add-account 一起用」', ['--pair=2', '--add-account']);
  // (已删)原来这里有一条「测试模式 --pair=2 没设 FSA_TEST_SLOTS」:没设它时账号功能是关的,MULTI 一定为假,--pair=2 一定先被「必须是多账号」那条拦下,
  // 所以启动器里单独的那行 `if (TEST && !SLOT_ROOT)` 删掉这条测试也不会红,是假测试。第二小步已把那行(和 --add-account 那行,同样到不了)从启动器里删掉,P0 有一条盯着它们不会再回来。
  await rej('测试模式 --pair=2 没设 FSA_TEST_PAIRS', '拿掉「测试模式必须设 FSA_TEST_PAIRS」(第 2 对会拿到 NaN 的口)', ['--slot=s2', '--pair=2'], { pairs: false });
  // FSA_TEST_PAIRS 本身不合格(configProblems,退出 2)
  const pairsBad = async (label, breaks, value, re) => {
    const { k, env } = mk(`P2-PAIRS-${label.replace(/\W+/g, '_')}`);
    const before = walk(k.C);
    const r = await runOnce(LAUNCHER, { ...env, FSA_TEST_PAIRS: value }, ['--slot=s2', '--pair=2'], 15000);
    const added = walk(k.C).filter(f => !before.includes(f));
    T(`P2 FSA_TEST_PAIRS=${value}(${label}):退出码 2,提示点出问题,什么文件都没建`, breaks, r.code === 2 && re.test(r.err) && added.length === 0, { code: r.code, err: r.err.slice(0, 300), added });
  };
  await pairsBad('第 2 对的调试口是正式口 9335', '没查「不在 9333–9338」', '9335:25000', /FSA_TEST_PAIRS 里的 9335 是正式运行用的端口/);
  await pairsBad('第 2 对的状态口是正式口 9336', '没查「不在 9333–9338」', '25000:9336', /FSA_TEST_PAIRS 里的 9336 是正式运行用的端口/);
  await pairsBad('口小于 1024', '没查端口范围', '1000:25000', /不是 1024–65535 之间的端口/);
  await pairsBad('口大于 65535', '没查端口范围', '25000:70000', /不是 1024–65535 之间的端口/);
  await pairsBad('写法不对', '没查写法', 'abc', /要写成 调试口:状态口/);
  await pairsBad('两个口相同', '没查四个口互不相同', '25000:25000', /四个口必须互不相同/);
  {
    const { k, env } = mk('P2-PAIRS-same-as-pair1');
    const r1 = await runOnce(LAUNCHER, { ...env, FSA_TEST_PAIRS: `${env.FSA_PORT}:25001` }, ['--slot=s2', '--pair=2'], 15000);
    const r2 = await runOnce(LAUNCHER, { ...env, FSA_TEST_PAIRS: `25001:${env.FSA_STATUS_PORT}` }, ['--slot=s2', '--pair=2'], 15000);
    T('P2 FSA_TEST_PAIRS 的口和 FSA_PORT / FSA_STATUS_PORT 相同:退出码 2', '没拿 FSA_PORT、FSA_STATUS_PORT 一起比', r1.code === 2 && r2.code === 2 && /四个口必须互不相同/.test(r1.err + r2.err), { r1: r1.err.slice(0, 200), r2: r2.err.slice(0, 200) });
  }
  // 补缺口(PM4、PM5、PM15):FSA_TEST_PAIRS 的边界值、另外四个正式口、多一段。一律只用 --check-config:
  // 配置检查在 launcher.mjs:216-222,比任何 listen / connect 都早;不合格退出 2,合格(比如被改坏了)也只在 :221 退出 0,走不到连接。
  // 所以 9333、9334、9337、9338 只出现在 FSA_TEST_PAIRS 的值里,这几个口没有人会去连(这里也不对它们调 guardPort)。
  const pairsCC = (label, breaks, valueOf, re) => {
    const { k, ports, env } = mk(`P2-CC-${label.replace(/\W+/g, '_')}`);
    const value = valueOf(ports);
    const before = walk(k.C);
    const r = spawnSync(NODE, [LAUNCHER, '--check-config'], { env: { ...env, FSA_TEST_PAIRS: value }, encoding: 'utf8', timeout: 15000, cwd: k.C });
    const added = walk(k.C).filter(f => !before.includes(f));
    T(`P2 --check-config 查 FSA_TEST_PAIRS(${label}):退出码 2,提示点出问题,什么文件都没建`, breaks, r.status === 2 && re.test(r.stderr || '') && added.length === 0, { value, status: r.status, err: (r.stderr || '').slice(0, 300), added });
  };
  await pairsCC('口是 1023,刚好小于下限', '端口下限放松一位(1023 也收)', ([, , , , q2]) => `1023:${q2}`, /FSA_TEST_PAIRS 里的 1023 不是 1024–65535 之间的端口/);
  await pairsCC('口是 65536,刚好大于上限', '端口上限放松一位(65536 也收)', ([, , , q1]) => `${q1}:65536`, /FSA_TEST_PAIRS 里的 65536 不是 1024–65535 之间的端口/);
  for (const n of [9333, 9334, 9337, 9338]) {
    await pairsCC(`口是正式口 ${n}`, '正式口检查只认 9335、9336(9333–9338 里别的口写进来不拒)', ([, , , , q2]) => `${n}:${q2}`, new RegExp(`FSA_TEST_PAIRS 里的 ${n} 是正式运行用的端口`));
  }
  await pairsCC('三段 调试口:状态口:多一段', '读 FSA_TEST_PAIRS 时不要求结尾(1:2:3 当 1:2)', ([, , p3, q1, q2]) => `${q1}:${q2}:${p3}`, /要写成 调试口:状态口/);
  // 正式运行设了 FSA_TEST_PAIRS:被拒。只用 --check-config(正式模式下一定在配置检查那一步退出 2,走不到连 Chrome),不让启动器在正式模式下往下跑
  {
    const k = mkCase('P2-prod');
    const prod = { PATH: process.env.PATH, HOME: k.home, TMPDIR: process.env.TMPDIR || '/tmp', FSA_TEST_PAIRS: '25000:25001' };
    const before = walk(k.C);
    const r = spawnSync(NODE, [LAUNCHER, '--check-config'], { env: prod, encoding: 'utf8', timeout: 15000, cwd: k.C });
    T('P2 正式模式设了 FSA_TEST_PAIRS:退出 2,提示里有「没设 FSA_TEST=1」和 FSA_TEST_PAIRS,什么都没建', '把 FSA_TEST_PAIRS 从 SLOT_TEST_VARS 拿掉(正式运行就能偷偷改第 2 对的口)', r.status === 2 && /没设 FSA_TEST=1/.test(r.stderr) && r.stderr.includes('FSA_TEST_PAIRS') && JSON.stringify(walk(k.C)) === JSON.stringify(before), { status: r.status, err: r.stderr });
  }
  // 对照:合格的 FSA_TEST_PAIRS + --check-config 通过(退出 0)
  {
    const { k, env } = mk('P2-ok');
    const r = spawnSync(NODE, [LAUNCHER, '--check-config'], { env, encoding: 'utf8', timeout: 15000, cwd: k.C });
    T('P2 对照:合格的 FSA_TEST_PAIRS(两个随机口)通过 --check-config,退出 0', '把合格的写法也拒了', r.status === 0, { status: r.status, err: r.stderr });
  }
  // 0.11.9 复查必改 2:正式运行下 --pair=2 要求和 launcher-9335.pid 同一个目录里有标记文件 pair2-gate-ready。
  // 不真起启动器(正式模式下没有标记文件也许会真开 Chrome):从源码里取出这一段,放进假的 fs / log / process.exit 里跑
  {
    const src = fs.readFileSync(LAUNCHER, 'utf8');
    const m = /if \(PAIR === 2 && !TEST && !fs\.existsSync\([^\n]*\n(?:[^\n]*\n){0,3}?\}\n/.exec(src);
    T('P2 取得出「正式运行 --pair=2 要有 pair2-gate-ready」那一段源码', '改了写法让它取不出来 / 把检查拿掉了', !!m && m[0].includes('pair2-gate-ready') && m[0].includes('process.exit(2)'), m && m[0]);
    if (m) {
      const gate = ({ pair, test, has }) => {
        const seen = { exit: null, logs: [], checked: [] };
        const fakeFs = { existsSync: f => { seen.checked.push(f); return has; } };
        const fakeProc = { exit: c => { seen.exit = c; throw new Error('EXIT'); } };
        const f = new Function('PAIR', 'TEST', 'fs', 'path', 'PIDFILE', 'log', 'process', m[0]);
        try { f(pair, test, fakeFs, path, '/sup dir/launcher-9335.pid', x => seen.logs.push(x), fakeProc); } catch (e) { if (e.message !== 'EXIT') throw e; }
        return seen;
      };
      const a = gate({ pair: 2, test: false, has: false });
      T('P2 正式运行 --pair=2、没有标记文件:退出码 2、日志写一行原因(说直播闸还没换、不能开第二个窗口)', '拿掉标记文件检查 / 退出码不是 2 / 不写日志', a.exit === 2 && a.logs.length === 1 && /直播闸/.test(a.logs[0]) && /第二个窗口/.test(a.logs[0]), a);
      T('P2 上面这条:找的标记文件就在 launcher-9335.pid 的同一个目录里,叫 pair2-gate-ready', '标记文件放到了别的目录或改了名字', a.checked.length === 1 && a.checked[0] === '/sup dir/pair2-gate-ready', a.checked);
      const b = gate({ pair: 2, test: false, has: true });
      T('P2 正式运行 --pair=2、有标记文件:放行(不退出、不写日志)', '有文件也拦', b.exit === null && b.logs.length === 0, b);
      const c = gate({ pair: 2, test: true, has: false });
      T('P2 测试模式 --pair=2、没有标记文件:放行(测试模式不要求)', '测试模式也要求标记文件', c.exit === null && c.logs.length === 0 && c.checked.length === 0, c);
      const d = gate({ pair: 1, test: false, has: false });
      T('P2 正式运行、第 1 对(不带 --pair)、没有标记文件:放行,连文件都不看', '第 1 对也被拦(只开一个窗口时行为变了)', d.exit === null && d.logs.length === 0 && d.checked.length === 0, d);
      const iGate = src.indexOf(m[0]), iPid = src.indexOf('fs.writeFileSync(PIDFILE');
      T('P2 这一段在写 pid 文件之前、在 const SLOT 之后(日志前缀要先有)', '把检查挪到写 pid 文件之后', iGate > src.indexOf('const SLOT = (()') && iGate < iPid, { iGate, iPid });
    }
  }
});

// ═════════════ P3. 第 2 对起得来:同一个根目录起两个 launcher(冷启动,假 Chrome 目录)═════════════
await run('P3', async () => {
  const k = mkCase('P3');
  writeSlots(k.root, TWO);
  const ports = fivePorts(), [p1, p2, , q1, q2] = ports;
  const chrome = coldChromeOf(k);
  const logB = path.join(k.C, 'b.log'), notifyB = path.join(k.C, 'b-notify.log');
  const envA = envFor(k, { ports, slots: true, chrome, cold: true });
  const envB = envFor(k, { ports, slots: true, chrome, cold: true, pairs: true, extra: { FSA_LOG: logB, FSA_NOTIFY_FILE: notifyB } });
  const A = startKeep(LAUNCHER, envA, ['--slot=main']);
  const B = startKeep(LAUNCHER, envB, ['--slot=s2', '--pair=2']);
  const R = k.root;
  const up = await waitFor(async () => exists(path.join(R, `launcher-${p1}.pid`)) && exists(path.join(R, `launcher-${q1}.pid`)) && (await statusOf(p2)) && (await statusOf(q2)), 20000);
  T('P3 两个 launcher 都起来了:两个状态口都回 /status(schema 1)', '第 2 对的状态口没监听、或两个窗口抢同一个口', !!up, { outA: A.out, errA: A.err, outB: B.out, errB: B.err, files: walk(R) });
  T('P3 pid 文件各是各的:launcher-<第 1 对调试口>.pid 是 A 的进程号,launcher-<第 2 对调试口>.pid 是 B 的', 'pid 文件名不带调试口、或第 2 个启动器覆盖了第 1 个的 pid 文件', read(path.join(R, `launcher-${p1}.pid`)) === String(A.c.pid) && read(path.join(R, `launcher-${q1}.pid`)) === String(B.c.pid), { a: read(path.join(R, `launcher-${p1}.pid`)), b: read(path.join(R, `launcher-${q1}.pid`)), pids: [A.c.pid, B.c.pid] });
  const tokA = (read(path.join(R, 'control-token')) || '').trim(), tokB = (read(path.join(R, `control-token-${q2}`)) || '').trim();
  T('P3 密钥各是各的:control-token(A)和 control-token-<第 2 对状态口>(B)都在,各 64 位十六进制、不一样、权限 600', '第 2 对也写 control-token(两个窗口互相换掉对方的密钥)', /^[0-9a-f]{64}$/.test(tokA) && /^[0-9a-f]{64}$/.test(tokB) && tokA !== tokB && mode(path.join(R, 'control-token')) === '600' && mode(path.join(R, `control-token-${q2}`)) === '600', { tokA: tokA.length, tokB: tokB.length });
  const rAB = await httpReq(q2, 'POST', '/stop', { headers: JSONH(tokA), body: JSON.stringify({ source: 'test' }) });
  const rBA = await httpReq(p2, 'POST', '/stop', { headers: JSONH(tokB), body: JSON.stringify({ source: 'test' }) });
  T('P3 A 的密钥打 B 的状态口回 403;B 的密钥打 A 的状态口也回 403', '两个窗口共用一把密钥', rAB.status === 403 && rBA.status === 403, { rAB, rBA });
  const ctlA = lines(path.join(R, 'control.log')), ctlB = lines(path.join(R, 'slots', 's2', 'control.log'));
  T('P3 控制记录各在各的账号目录:A 在 root/control.log,B 在 slots/s2/control.log;B 的那条被拒的 stop 在 B 的里面', '第 2 对的控制记录写进第 1 个账号的目录', ctlA.some(l => /launcher_start/.test(l)) && ctlB.some(l => /launcher_start/.test(l)) && ctlB.some(l => /bad_token/.test(l)) && ctlA.some(l => /bad_token/.test(l)), { ctlA: ctlA.length, ctlB: ctlB.length });
  T('P3 登录文件夹各是各的(root/chrome-profile 是 A 的、slots/s2/chrome-profile 是 B 的)', '第 2 对用了第 1 个账号的登录文件夹', exists(path.join(R, 'chrome-profile')) && exists(path.join(R, 'slots', 's2', 'chrome-profile')), walk(R));
  const logLinesB = lines(logB).map(stripTime), outB = B.out.split('\n').filter(Boolean).map(stripTime), logLinesA = lines(k.log).map(stripTime);
  T('P3 B 的运行日志每一行、标准输出每一行都带「[s2@2] 」前缀', '去掉 @2、或第 2 对不带前缀', logLinesB.length > 0 && logLinesB.every(l => l.startsWith('[s2@2] ')) && outB.length > 0 && outB.every(l => l.startsWith('[s2@2] ')), { logLinesB, outB });
  T('P3 A 的运行日志没有任何前缀(main 的第 1 对和以前一样)', '第 1 对也加了前缀', logLinesA.length > 0 && logLinesA.every(l => !l.startsWith('[')), logLinesA);
  T('P3 日志、输出、通知里没有账号名', '把账号名写进了日志', !/账号甲|账号乙/.test([read(k.log), read(logB), A.out, B.out, read(k.notify) || '', read(notifyB) || ''].join('\n')));
  const cmdB = spawnSync('/bin/ps', ['-o', 'command=', '-p', String(B.c.pid)], { encoding: 'utf8' }).stdout;
  T('P3 B 的命令行只有 --slot=s2 --pair=2,没有账号名', '把账号名放进命令行', /--slot=s2/.test(cmdB) && /--pair=2/.test(cmdB) && !/账号/.test(cmdB), cmdB.trim());
  T('P3 那六个 FSA_* 路径变量指到的 decoy 目录里一个文件都没有', '第 2 对没按账号目录算、写进了 FSA_* 指的位置', walk(k.decoy).length === 0, walk(k.decoy));
  {   // 第二小步:窗口 2 起来时发「中控管不到这个窗口」,窗口 1 的副标题不带窗口号
    const nb = lines(notifyB).map(l => { try { return JSON.parse(l); } catch { return { text: l }; } }), na = notesOf(k);
    const msg2 = '在此窗口的闪购面板中开始或停止。\n弹窗（如 Failed）需手动处理。';
    T('P3 B 起来以后通知里有一条「LiveCueDesk 无法控制窗口 2」(三段逐字,副标题「闪购助手 · 窗口 2」),A 的通知副标题里没有窗口号', '窗口 2 不说 / 窗口 1 也加窗口号', nb.some(n => n.title === 'LiveCueDesk 无法控制窗口 2' && n.subtitle === '闪购助手 · 窗口 2' && n.text === msg2) && !na.some(n => /窗口/.test(n.subtitle)), { nb, na });
  }
  // 停掉 B:只清 B 的 pid 文件,A 不受影响
  await B.stop();
  await sleep(300);
  T('P3 退出 B 以后:B 的 pid 文件没了,A 的 pid 文件还在、A 的状态口照常回话', 'B 退出时清掉了 A 的 pid 文件', !exists(path.join(R, `launcher-${q1}.pid`)) && read(path.join(R, `launcher-${p1}.pid`)) === String(A.c.pid) && !!(await statusOf(p2)) && A.code == null, { files: walk(R), aCode: A.code });
  await A.stop();
  // main 也能放第 2 对(日志前缀 [main@2] )
  {
    const k2 = mkCase('P3b');
    writeSlots(k2.root, TWO);
    const ports2 = fivePorts();
    const L = startKeep(LAUNCHER, envFor(k2, { ports: ports2, slots: true, chrome: coldChromeOf(k2), cold: true, pairs: true }), ['--slot=main', '--pair=2']);
    const ok = await waitFor(() => exists(path.join(k2.root, `launcher-${ports2[3]}.pid`)) && lines(k2.log).length > 0, 15000);
    const ll = lines(k2.log).map(stripTime);
    T('P3b --slot=main --pair=2:起得来,日志前缀是「[main@2] 」,pid 文件是第 2 对的', '第 2 对的前缀只给非 main 账号', !!ok && ll.length > 0 && ll.every(l => l.startsWith('[main@2] ')), ll);
    await L.stop();
  }
  // P3c:只起第 2 对(--slot=s2 --pair=2):建的是它自己账号的登录文件夹,第 1 个账号的没建
  {
    const k3 = mkCase('P3c'); writeSlots(k3.root, TWO);
    const ports3 = fivePorts();
    const L = startKeep(LAUNCHER, envFor(k3, { ports: ports3, slots: true, chrome: coldChromeOf(k3), cold: true, pairs: true }), ['--slot=s2', '--pair=2']);
    const ok = await waitFor(() => exists(path.join(k3.root, `launcher-${ports3[3]}.pid`)), 15000);
    await sleep(300);
    T('P3c 只起第 2 对(--slot=s2 --pair=2):建的是 slots/s2/chrome-profile,root/chrome-profile 没建', '第 2 对用了第 1 个账号的登录文件夹', !!ok && exists(path.join(k3.root, 'slots', 's2', 'chrome-profile')) && !exists(path.join(k3.root, 'chrome-profile')), walk(k3.root));
    await L.stop();
  }
});

// ═════════════ P4. 互不踩:A 发停止,pending-stop 只出现在 A 的账号目录,B 的 stop_pending 仍为假 ═════════════
await run('P4', async () => {
  const k = mkCase('P4');
  writeSlots(k.root, TWO);
  const ports = fivePorts(), [p1, p2, , q1, q2] = ports;
  const chrome = coldChromeOf(k);
  const A = startKeep(LAUNCHER, envFor(k, { ports, slots: true, chrome, cold: true }), ['--slot=main']);
  const B = startKeep(LAUNCHER, envFor(k, { ports, slots: true, chrome, cold: true, pairs: true, extra: { FSA_LOG: path.join(k.C, 'b.log'), FSA_NOTIFY_FILE: path.join(k.C, 'b-notify.log') } }), ['--slot=s2', '--pair=2']);
  const R = k.root;
  const up = await waitFor(async () => (await statusOf(p2)) && (await statusOf(q2)), 20000);
  T('P4 两个 launcher 都起来了', '(同 P3)', !!up, { outA: A.out, outB: B.out });
  const tokA = (read(path.join(R, 'control-token')) || '').trim(), tokB = (read(path.join(R, `control-token-${q2}`)) || '').trim();
  const r = await httpReq(p2, 'POST', '/stop', { headers: JSONH(tokA), body: JSON.stringify({ source: 'test' }) });
  T('P4 对 A 发停止(A 的密钥、A 的状态口):收下(200,排队)', '(收不到停止的话下面几条没意义)', r.status === 200 && /queued/.test(r.body), r);
  const queued = await waitFor(() => exists(path.join(R, 'pending-stop.json')), 5000);
  await sleep(500);
  const sa = await statusOf(p2), sb = await statusOf(q2);
  T('P4 pending-stop.json 只出现在 A 的账号目录(root/),不在 B 的(slots/s2/)', '第 2 对的 STATE_DIR 指到了第 1 个账号的目录、或停止请求写错了地方', !!queued && !exists(path.join(R, 'slots', 's2', 'pending-stop.json')), walk(R));
  T('P4 A 的 /status:stop_pending 为真;B 的 /status:stop_pending 仍为假', '两个窗口共用一份停止排队(内存里的或文件里的)', !!sa && sa.stop_pending === true && !!sb && sb.stop_pending === false, { a: sa && sa.stop_pending, b: sb && sb.stop_pending });
  // 反方向:B 发停止,pending-stop 出现在 slots/s2/
  const r2 = await httpReq(q2, 'POST', '/stop', { headers: JSONH(tokB), body: JSON.stringify({ source: 'test' }) });
  const queuedB = await waitFor(() => exists(path.join(R, 'slots', 's2', 'pending-stop.json')), 5000);
  T('P4 对 B 发停止(B 的密钥、B 的状态口):收下,pending-stop.json 出现在 slots/s2/,A 的那份不变', '(同上,反方向)', r2.status === 200 && !!queuedB && exists(path.join(R, 'pending-stop.json')), { r2, files: walk(R) });
  // (已删)原来这里有一条「last-stop.json 没有被谁写出来」:还没连上 Chrome 时本来就没有地方写它,怎么改代码都会过,是空断言。读的那一头改在下面 P4b 守(事先放好记录,看启动时删的是哪一份)。
  await B.stop();
  await A.stop();
  // P4b(补缺口 PM55):已停止的记录 last-stop.json 跟账号走。只起第 2 对(s2);事先放两份过期(2 小时前)的记录:slots/s2/ 一份、root/(第 1 个账号 main 的)一份。
  // 第 2 对启动时(launcher.mjs:1397 loadLastStop)只该读、删 slots/s2/ 那份(过期 → :1275 记一行、删掉);root/ 那份原样不动。
  // 守的是读写共用的 LAST_STOP_FILE(launcher.mjs:351)。写的那一头(停止送到页面时记一笔,:1663、:2180)要连上真页面,不开浏览器测不到,第二小步再补。
  {
    const k2 = mkCase('P4b'); writeSlots(k2.root, TWO);
    const ports2 = fivePorts(), [, , , , q2b] = ports2;
    const old = JSON.stringify({ at: Date.now() - 2 * 3600e3, source: 'test' }) + '\n';
    const fS2 = path.join(k2.root, 'slots', 's2', 'last-stop.json'), fMain = path.join(k2.root, 'last-stop.json');
    fs.mkdirSync(path.dirname(fS2), { recursive: true });
    fs.writeFileSync(fS2, old, { mode: 0o600 });
    fs.writeFileSync(fMain, old, { mode: 0o600 });
    const logB2 = path.join(k2.C, 'b.log');
    const B2 = startKeep(LAUNCHER, envFor(k2, { ports: ports2, slots: true, chrome: coldChromeOf(k2), cold: true, pairs: true, extra: { FSA_LOG: logB2, FSA_NOTIFY_FILE: path.join(k2.C, 'b-notify.log') } }), ['--slot=s2', '--pair=2']);
    const up2 = await waitFor(async () => !!(await statusOf(q2b)), 20000);
    await sleep(500);
    const ll = lines(logB2).map(stripTime);
    T('P4b 只起第 2 对(s2)也起得来', '(同 P3)', !!up2, { out: B2.out, err: B2.err });
    T('P4b 第 2 对启动时读、删的是 slots/s2/last-stop.json(过期的那份没了,日志有「[s2@2] 上次停下的记录(…)已超过 30 分钟」)', '第 2 对的 last-stop.json 指到了第 1 个账号的目录(读写的是别的账号的停止记录)', !exists(fS2) && ll.some(l => /^\[s2@2\] 上次停下的记录\(.+\)已超过 30 分钟/.test(l)), { files: walk(k2.root), ll });
    T('P4b 第 1 个账号的 root/last-stop.json 原样还在(第 2 对没去读、没去删)', '第 2 对的 last-stop.json 指到了第 1 个账号的目录(会删掉第 1 个窗口的停止记录,它的开机守门就没了)', read(fMain) === old, { main: read(fMain) });
    await B2.stop();
  }
  // P4c(PM55 写的那一头;不开浏览器,只守到函数这一层):把 saveLastStop 从源码里抠出来放进假 fs 跑。从真页面一路守到磁盘要浏览器,不在这一组里做
  {
    const src4 = fs.readFileSync(LAUNCHER, 'utf8');
    const m = /function saveLastStop\(r\) \{[\s\S]*?\n\}\n/.exec(src4);
    T('P4c 取得出 saveLastStop 的源码', '改了函数的写法让它取不出来', !!m);
    if (m) {
      const STATE = '/acct/slots/s2', LAST = `${STATE}/last-stop.json`;
      const touched = [], renames = [], logs = [], calls = [];   // calls:后台小改合集:write / fsync / rename 的先后
      const fakeFs = { mkdirSync: p => touched.push(p), openSync: p => { touched.push(p); return 9; }, writeSync: fd => { calls.push(['write', fd]); }, fsyncSync: fd => { calls.push(['fsync', fd]); }, closeSync: () => {}, renameSync: (a, b) => { touched.push(a, b); renames.push([a, b]); calls.push(['rename']); }, unlinkSync: p => touched.push(p) };
      const fakeCrypto = { randomBytes: () => ({ toString: () => 'abcd1234' }) };
      const save = new Function('fs', 'path', 'crypto', 'process', 'STATE_DIR', 'LAST_STOP_NAME', 'LAST_STOP_FILE', 'SUPPORT', 'log', `${m[0]}\nreturn saveLastStop;`)(fakeFs, path, fakeCrypto, { pid: 4242 }, STATE, 'last-stop.json', LAST, '/acct', x => logs.push(x));
      save({ at: 1234, source: 'test' });
      T('P4c saveLastStop(STATE_DIR=/acct/slots/s2):改名的目标就是 LAST_STOP_FILE,临时文件也在 STATE_DIR 里', '写的那一头写到别的目录', renames.length === 1 && renames[0][1] === LAST && renames[0][0].startsWith(STATE + '/'), { renames, logs });
      T('P4c 上面这条:假 fs 里除了 STATE_DIR 以外一个路径都没被写、没被 mkdir', '顺手往 SUPPORT 根目录写', touched.length > 0 && touched.every(p => p === STATE || p.startsWith(STATE + '/')), touched);
      T('P4c 写完先 fsync 再改名(顺序是 write → fsync → rename;fsync 的是写的那个文件)(后台小改合集)', '去掉 fs.fsyncSync(fd),或把它挪到改名后面', JSON.stringify(calls) === JSON.stringify([['write', 9], ['fsync', 9], ['rename']]), calls);
    }
  }
});

// ═════════════ P5. wrongPairChrome:同一个账号已经在另一个窗口(另一对口)开着 ═════════════
await run('P5', async () => {
  const src = fs.readFileSync(LAUNCHER, 'utf8');
  const grab = re => { const m = re.exec(src); return m ? m[0] : null; };
  const parts = [grab(/function lockInfo\(profile = PROFILE\) \{[\s\S]*?\n\}\n/), grab(/function debugPortOf\(cmd\) \{[\s\S]*?\n\}\n/), grab(/const wrongPairChrome = \(\) => \{[\s\S]*?\n\};\n/)];
  T('P5 取得出 lockInfo / debugPortOf / wrongPairChrome 三段源码', '改了函数的写法让它取不出来', parts.every(Boolean), parts.map(x => !!x));
  if (parts.every(Boolean)) {
    // 假世界:登录文件夹 -> { lock: 'host-<pid>' 或 null, alive, cmd(字符串 / null = ps 查不了) }
    const build = ({ world, multi = true, noPid = false, pair = 1, port = 23456, me = 's2', sup = '/sup', p2pid = null, p2alive = false, calls = null }) => {   // p2pid:假的 launcher-<第 2 对调试口>.pid 里写的进程号(null = 没有这个文件);p2alive:这个进程号活不活;calls:数 cmdOf 被问了几次
      const prof = id => (id === 'main' ? `${sup}/chrome-profile` : `${sup}/slots/${id}/chrome-profile`);
      const fakeFs = { readlinkSync: p => { const w = world[path.dirname(p)]; if (!w || w.lock == null) throw new Error('ENOENT'); return w.lock; },
        readFileSync: p => { if (p === `${sup}/launcher-45678.pid` && p2pid != null) return String(p2pid); throw new Error('ENOENT'); } };
      const byPid = Object.fromEntries(Object.values(world).filter(w => w.lock != null).map(w => [Number(/-(\d+)$/.exec(w.lock)[1]), w]));
      const pidAlive = pid => (p2pid != null && pid === p2pid ? p2alive : !!(byPid[pid] && byPid[pid].alive));
      const cmdOf = pid => { if (calls) calls.n++; return byPid[pid] ? byPid[pid].cmd : null; };
      const f = new Function('fs', 'path', 'pidAlive', 'cmdOf', 'PROFILE', 'MULTI', 'TEST', 'process', 'PAIR', 'PORT', 'PID_DIR', 'PAIR2_PORTS', `${parts.join('\n')}\nreturn { lockInfo, wrongPairChrome };`);
      return f(fakeFs, path, pidAlive, cmdOf, prof(me), multi, true, { env: noPid ? { FSA_TEST_NO_PID: '1' } : {} }, pair, port, sup, [45678, 45679]);
    };
    const SUP = '/Users/x/Library/Application Support/FlashSaleHelper';   // 带空格的真实样子
    const S2 = `${SUP}/slots/s2/chrome-profile`;
    const cmdWith = (p, prof = S2) => `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome ${p == null ? '' : `--remote-debugging-port=${p} `}--user-data-dir=${prof} --no-first-run --no-default-browser-check`;
    const mine = (cmd, alive = true) => ({ [S2]: { lock: 'h-111', alive, cmd } });
    const w = (label, breaks, opts, want) => T(`P5 wrongPairChrome:${label} → ${want}`, breaks, build({ sup: SUP, ...opts }).wrongPairChrome() === want);
    w('第 1 对,我的 Chrome 的口就是我这一对的(23456)', '把「口等于我这一对」也拦了', { world: mine(cmdWith(23456)), pair: 1, port: 23456 }, false);
    w('第 1 对,我的 Chrome 的口是另一对的(34567)', '没比调试口(账号在另一个窗口开着也放行)', { world: mine(cmdWith(34567)), pair: 1, port: 23456 }, 'port');
    w('第 2 对,口等于我这一对', '把「口等于我这一对」也拦了', { world: mine(cmdWith(34567)), pair: 2, port: 34567 }, false);
    w('第 2 对,我的 Chrome 的口是第 1 对的', '没比调试口', { world: mine(cmdWith(23456)), pair: 2, port: 34567 }, 'port');
    w('口是 234560、我这对是 23456(不能把 234560 当 23456)', '取口时没要求「后面必须是空白或结尾」', { world: mine(cmdWith(234560)), pair: 1, port: 23456 }, 'port');
    w('口是 2345、我这对是 23456(前缀也不算)', '用 startsWith / 包含来比口', { world: mine(cmdWith(2345)), pair: 1, port: 23456 }, 'port');
    w('取不到口(命令行里没有 --remote-debugging-port):第 1 对不拦', '取不到口也拦(自己开的没带口的 Chrome 会被当成在别的窗口)', { world: mine(cmdWith(null)), pair: 1, port: 23456 }, false);
    w('取不到口:第 2 对也不拦', '同上', { world: mine(cmdWith(null)), pair: 2, port: 34567 }, false);
    w('ps 超时(进程活着、命令行查不了):第 1 对不拦(和今天一样)', '第 1 对在 ps 超时时也拦(直播时 ps 慢,会把在播的 Chrome 当成别人的)', { world: mine(null), pair: 1, port: 23456 }, false);
    w('ps 超时:第 2 对拦', '第 2 对在 ps 超时时放行(会往在播的窗口里塞新窗口)', { world: mine(null), pair: 2, port: 34567 }, 'unknown');
    {   // 0.11.9 复查必改 1:第 1 对 ps 超时 → 再查一次;还是查不出就看 launcher-<第 2 对调试口>.pid 里的进程号活不活(只用 pidAlive,不再跑 ps)
      const c1 = { n: 0 }, c2 = { n: 0 }, c3 = { n: 0 }, c4 = { n: 0 };
      const hit = build({ sup: SUP, world: mine(null), pair: 1, port: 23456, p2pid: 99991, p2alive: true, calls: c1 }).wrongPairChrome();
      T("P5 第 1 对 + ps 超时 + 第 2 对 pid 文件里的进程号活着 → 拦(账号很可能开在第 2 对),原因是 'pid2'", '拿掉「第 1 对 ps 超时看第 2 对的 pid 文件」(会往在播的 Chrome 里塞新窗口)', hit === 'pid2', hit);
      T('P5 上面这一条:ps 问了两次(超时后先再查一次),pid 文件那一步没再跑 ps', '没再查一次 / 看 pid 文件时又跑了 ps', c1.n === 2, c1);
      const none = build({ sup: SUP, world: mine(null), pair: 1, port: 23456, calls: c2 }).wrongPairChrome();
      T('P5 第 1 对 + ps 超时 + 没有第 2 对的 pid 文件 → 不拦(和今天一样)', '没有 pid 文件也拦(只开一个窗口时行为变了)', none === false, none);
      const dead = build({ sup: SUP, world: mine(null), pair: 1, port: 23456, p2pid: 99991, p2alive: false, calls: c3 }).wrongPairChrome();
      T('P5 第 1 对 + ps 超时 + pid 文件里的进程号已经死了 → 不拦', '不看进程活不活、有文件就拦', dead === false, dead);
      const zero = build({ sup: SUP, world: mine(null), pair: 1, port: 23456, p2pid: 0, p2alive: true, calls: c4 }).wrongPairChrome();
      T('P5 第 1 对 + ps 超时 + pid 文件里是 0 → 不拦(pidAlive(0) 会对整个进程组返回真)', '没挡掉 0 / 非正数的进程号', zero === false, zero);
      const c5 = { n: 0 };
      const normal = build({ sup: SUP, world: mine(cmdWith(34567)), pair: 1, port: 23456, p2pid: 99991, p2alive: true, calls: c5 }).wrongPairChrome();
      T('P5 第 1 对 + ps 没超时(口是另一对的)→ 照旧拦,ps 只问一次', '把原来的判断弄丢了 / 没超时也多查', normal === 'port' && c5.n === 1, { normal, c5 });
    }
    w('我的登录文件夹没被占(没有 SingletonLock)', '没有锁也拦', { world: {}, pair: 1, port: 23456 }, false);
    w('锁里的进程已死', '死进程也拦', { world: mine(cmdWith(34567), false), pair: 1, port: 23456 }, false);
    w('进程活着、命令行拿到了但不含我的登录文件夹(进程号被别的程序用了)', '把别人的进程也当成我的窗口', { world: mine('something else --remote-debugging-port=34567'), pair: 1, port: 23456 }, false);
    w('单账号(MULTI 假)口不对也不拦', '单账号也查(单账号的行为变了)', { world: mine(cmdWith(34567)), pair: 1, port: 23456, multi: false }, false);
    w('单账号 + 第 2 对 + ps 超时也不拦', '单账号也查', { world: mine(null), pair: 2, port: 34567, multi: false }, false);
    w('FSA_TEST_NO_PID:不拦(和今天一样)', '没认 FSA_TEST_NO_PID', { world: mine(cmdWith(34567)), pair: 1, port: 23456, noPid: true }, false);
    const li = build({ sup: SUP, world: mine(cmdWith(23456)) }).lockInfo();
    T('P5 lockInfo 多返回了命令行原文 cmd,state 仍是 mine', '去掉 cmd 字段', li.state === 'mine' && li.pid === 111 && li.cmd === cmdWith(23456), li);
    const li2 = build({ sup: SUP, world: mine(null) }).lockInfo();
    T('P5 lockInfo:ps 查不了时 state 仍是 unknown,cmd 是 null', '把查不了报成别的', li2.state === 'unknown' && li2.cmd === null, li2);
  }
  // ── 真起一次 ──
  {   // W1 第 1 对,我这个账号的 Chrome 开在另一对口上
    const k = mkCase('P5-w1'); writeSlots(k.root, TWO);
    const ports = fivePorts(), [p1, , , q1] = ports;
    const dbg = await fakeDebugPort(p1);
    const fc = await fakeChromeOn(k, 's2', q1);
    const r = await runOnce(LAUNCHER, envFor(k, { ports, slots: true, pairs: true }), ['--slot=s2'], 20000);
    const notes = notesOf(k), log = lines(k.log).map(stripTime);
    T('P5-w1 第 1 对起、s2 的 Chrome 开在另一对口上:退出码 1', '拿掉 main() 里的 wrongPairChrome 调用', r.code === 1, r);
    T('P5-w1 通知了一句(账号已在窗口 2 中打开,不含 ⌘Q),日志只写编号,没有账号名', '不通知、或把名字写进去、或又叫人按 ⌘Q', notes.some(n => n.title === '账号已在窗口 2 中打开') && !notes.some(n => /⌘Q/.test(n.title + n.text)) && log.some(l => l.startsWith('[s2] 这个账号的专用 Chrome 已经在另一个窗口开着')) && !/账号甲|账号乙/.test(read(k.log) + (read(k.notify) || '')), { notes, log });
    T('P5-w1 pid 文件没留下(读写 pid 文件之前就拦了)', '把检查放到写 pid 文件之后', !exists(path.join(k.root, `launcher-${p1}.pid`)) && !exists(path.join(k.root, `launcher-${q1}.pid`)), walk(k.root));
    T('P5-w1 第 1 对的假调试口一个请求都没收到(没碰任何 Chrome)', '检查放在了连调试口之后', dbg.seen.length === 0, dbg.seen);
    T('P5-w1 那个假 Chrome 还活着(没被杀)', '为了腾口杀了别人的进程', aliveP(fc.p.pid));
    try { fc.p.kill('SIGKILL'); } catch {}
    await dbg.close();
  }
  {   // W2 第 2 对,我这个账号的 Chrome 开在第 1 对口上
    const k = mkCase('P5-w2'); writeSlots(k.root, TWO);
    const ports = fivePorts(), [p1, , , q1] = ports;
    const dbg = await fakeDebugPort(q1);
    const fc = await fakeChromeOn(k, 's2', p1);
    const r = await runOnce(LAUNCHER, envFor(k, { ports, slots: true, pairs: true }), ['--slot=s2', '--pair=2'], 20000);
    const log = lines(k.log).map(stripTime);
    T('P5-w2 第 2 对起、s2 的 Chrome 开在第 1 对口上:退出码 1,日志带「[s2@2] 」,没有 pid 文件,第 2 对的假调试口没被碰', '第 2 对没拦(往在播的窗口里塞新窗口)', r.code === 1 && log.some(l => l.startsWith('[s2@2] 这个账号的专用 Chrome 已经在另一个窗口开着')) && !exists(path.join(k.root, `launcher-${q1}.pid`)) && dbg.seen.length === 0, { code: r.code, log, seen: dbg.seen });
    try { fc.p.kill('SIGKILL'); } catch {}
    await dbg.close();
  }
  {   // W3 对照:我的 Chrome 的口就是我这一对的:不拦,照常接管
    const k = mkCase('P5-w3'); writeSlots(k.root, TWO);
    const ports = fivePorts(), [p1] = ports;
    const dbg = await fakeDebugPort(p1);
    const fc = await fakeChromeOn(k, 's2', p1);
    const L = startKeep(LAUNCHER, envFor(k, { ports, slots: true, pairs: true }), ['--slot=s2']);
    const took = await waitFor(() => /重新接管/.test(read(k.log) || ''), 15000);
    await sleep(500);
    T('P5-w3 对照:s2 的 Chrome 的口就是我这一对的:不拦,日志有「重新接管」,没有「另一个窗口」', '把口对的也拦了(自己重启接管不了自己的窗口)', !!took && L.code == null && !/另一个窗口/.test(read(k.log) || '') && !/另一个窗口/.test(read(k.notify) || ''), { log: read(k.log), code: L.code });
    await L.stop();
    try { fc.p.kill('SIGKILL'); } catch {}
    await dbg.close();
  }
  {   // W4 对照:单账号(没有 slots.json),口不对的 Chrome 也不拦:和没改的一样
    const k = mkCase('P5-w4');
    const ports = fivePorts(), [p1, , , q1] = ports;
    const dbg = await fakeDebugPort(p1);
    const prof = path.join(k.root, 'chrome-profile'); fs.mkdirSync(prof, { recursive: true });
    const fc = sleeper(['--', `--remote-debugging-port=${q1}`, `--user-data-dir=${prof}`]); await sleep(300);
    fs.symlinkSync(`somehost-${fc.pid}`, path.join(prof, 'SingletonLock'));
    const L = startKeep(LAUNCHER, envFor(k, { ports, slots: true }), []);
    const took = await waitFor(() => /重新接管/.test(read(k.log) || ''), 15000);
    await sleep(500);
    T('P5-w4 单账号(没有 slots.json):口对不上也不拦(日志有「重新接管」),和今天一样', '单账号也走了 wrongPairChrome', !!took && L.code == null && !/另一个窗口/.test(read(k.log) || ''), { log: read(k.log), code: L.code });
    await L.stop();
    try { fc.kill('SIGKILL'); } catch {}
    await dbg.close();
  }
  // ── 第二小步:refuseOtherPair 按窗口和原因分四种说法(强复查 H 建议 5);sameSlotOtherPair(强复查 H 建议 1)──
  const fnRefuse = grab(/async function refuseOtherPair\(why\) \{[\s\S]*?\n\}\n/);
  T('P5 取得出 refuseOtherPair 源码', '改了函数的写法让它取不出来', !!fnRefuse);
  if (fnRefuse) {
    const runRefuse = async (why, pair) => {
      const seen = { logs: [], notes: [], exit: null };
      const f = new Function('PAIR', 'log', 'notify', 'sleep', 'process', `${fnRefuse}\nreturn refuseOtherPair;`)(pair, x => seen.logs.push(x), (zh, en) => seen.notes.push({ zh, en }), async () => {}, { exit: c => { seen.exit = c; } });
      await f(why);
      return seen;
    };
    const a1 = await runRefuse('port', 1);
    T("P5 refuseOtherPair('port'),第 1 对:通知「账号已在窗口 2 中打开」逐字,不含 ⌘Q", '第 1 对用回「先退出那个窗口 ⌘Q」', a1.notes.length === 1 && a1.notes[0].zh === '账号已在窗口 2 中打开\n在窗口 2 的闪购面板中开始或停止，无需退出窗口。' && !/⌘Q/.test(a1.notes[0].zh + a1.notes[0].en), a1);
    const a2 = await runRefuse('pid2', 1);
    T("P5 refuseOtherPair('pid2'),第 1 对:通知「账号未打开」、正文第一行「请勿退出直播中的窗口。」,日志「ps 连着两次查不了…保守不开,退出」", '拿不准时也说「已经开着」', a2.notes.length === 1 && a2.notes[0].zh === '账号未打开\n请勿退出直播中的窗口。\n无法确认账号是否已在窗口 2 中打开，30 秒后重试。' && a2.logs.length === 1 && a2.logs[0] === 'ps 连着两次查不了这个账号的专用 Chrome,而窗口 2 的闪购还活着,保守不开,退出', a2);
    const a3 = await runRefuse('port', 2);
    T("P5 refuseOtherPair('port'),第 2 对:通知「账号已在窗口 1 中打开」逐字", '窗口号说反', a3.notes.length === 1 && a3.notes[0].zh === '账号已在窗口 1 中打开\n无需重复打开或退出窗口。', a3);
    const a4 = await runRefuse('unknown', 2);
    T("P5 refuseOtherPair('unknown'),第 2 对:通知「未打开窗口 2」逐字,日志「ps 查不了这个账号的专用 Chrome 是谁开的(可能只是电脑忙),保守不开,退出」", '日志不分原因(强复查 H 建议 5)', a4.notes.length === 1 && a4.notes[0].zh === '未打开窗口 2\n无法确认账号是否已在窗口 1 中打开。30 秒后重试。' && a4.logs.length === 1 && a4.logs[0] === 'ps 查不了这个账号的专用 Chrome 是谁开的(可能只是电脑忙),保守不开,退出', a4);
    const bad = [];
    for (const why of ['port', 'helper', 'pid2', 'unknown']) for (const pair of [1, 2]) {
      const s = await runRefuse(why, pair), all = JSON.stringify(s);
      if (s.exit !== 1 || s.notes.length !== 1 || /账号甲|账号乙/.test(all) || /⌘Q/.test(all) || typeof s.notes[0].en !== 'string' || !s.notes[0].en || s.notes[0].en === s.notes[0].zh || s.logs.length !== 1) bad.push([why, pair]);
    }
    T('P5 refuseOtherPair 四种原因 × 两个窗口都 exit(1)、一条通知(中英都有)、一行日志,通知和日志里没有账号名、没有 ⌘Q', '漏了英文 / 退出码不是 1', bad.length === 0, bad);
  }
  const fnSame = grab(/const sameSlotOtherPair = \(\) => \{[\s\S]*?\n\};\n/);
  T('P5 取得出 sameSlotOtherPair 源码', '改了函数的写法让它取不出来', !!fnSame);
  if (fnSame) {
    const mkSS = ({ multi = true, ready = true, pair = 1, me = 's2', last = 's2', file = null, alive = true, cmd = null, noPid = false, reads = { n: 0 } }) => {
      const fakeFs = { readFileSync: () => { reads.n++; if (file == null) throw new Error('ENOENT'); return String(file); } };
      const f = new Function('MULTI', 'PAIRS_READY', 'TEST', 'process', 'fs', 'path', 'PID_DIR', 'PAIR_PORTS', 'PAIR', 'pidAlive', 'cmdOf', 'SLOTS', 'SLOT', `${fnSame}\nreturn sameSlotOtherPair;`);
      return f(multi, ready, true, { pid: 1, env: noPid ? { FSA_TEST_NO_PID: '1' } : {} }, fakeFs, path, '/sup', { 1: [100, 101], 2: [200, 201] }, pair, () => alive, () => cmd, { last }, { id: me })();
    };
    T('P5 sameSlotOtherPair:另一对 pid 文件里活着的助手命令行带 --slot=s2,我是 s2 → helper', 'main 不看另一对的助手', mkSS({ file: 4242, cmd: 'node x -- launcher.mjs --slot=s2 --pair=2' }) === 'helper');
    T('P5 sameSlotOtherPair:另一对的助手没有 --slot(同传拉起的)、清单 last 是 s2、我是 s2 → helper', '没有 --slot 时不按 last 算', mkSS({ file: 4242, cmd: 'node x -- launcher.mjs' }) === 'helper');
    T('P5 sameSlotOtherPair:另一对的助手 --slot=main、我是 s2 → false', '别的账号也拦', mkSS({ file: 4242, cmd: 'node x -- launcher.mjs --slot=main' }) === false);
    T('P5 sameSlotOtherPair:另一对 pid 文件里的进程已死、或命令行里没有 launcher.mjs → false', '不看活不活 / 不看是不是助手', mkSS({ file: 4242, alive: false, cmd: 'node x -- launcher.mjs --slot=s2' }) === false && mkSS({ file: 4242, cmd: 'node some-other.js --slot=s2' }) === false && mkSS({ file: 0, cmd: 'node x -- launcher.mjs --slot=s2' }) === false);
    T('P5 sameSlotOtherPair:ps 查不了(cmdOf 回 null):第 2 对 unknown、第 1 对 false', '第 1 对也拦 / 第 2 对放行', mkSS({ file: 4242, cmd: null, pair: 2 }) === 'unknown' && mkSS({ file: 4242, cmd: null, pair: 1 }) === false);
    const r1 = { n: 0 }, r2 = { n: 0 }, r3 = { n: 0 };
    T('P5 sameSlotOtherPair:PAIRS_READY 假、或单账号、或 FSA_TEST_NO_PID → false,而且假 fs 的 readFileSync 一次都没被调', '没放出也读 pid 文件(单窗口多做事)', mkSS({ ready: false, file: 4242, cmd: 'node x -- launcher.mjs --slot=s2', reads: r1 }) === false && mkSS({ multi: false, file: 4242, cmd: 'node x -- launcher.mjs --slot=s2', reads: r2 }) === false && mkSS({ noPid: true, file: 4242, cmd: 'node x -- launcher.mjs --slot=s2', reads: r3 }) === false && r1.n + r2.n + r3.n === 0, [r1, r2, r3]);
  }
  {   // W5 第 1 对 --slot=s2,窗口 2 的 pid 文件里是活着的假助手(--slot=s2 --pair=2),s2 的 Chrome 还没把锁写出来(冷启动那一两秒的缝)
    const k = mkCase('P5-w5'); writeSlots(k.root, TWO);
    const ports = fivePorts(), [p1, , , q1] = ports;
    const h = await fakeHelper(k, q1, ['--slot=s2', '--pair=2']);
    const r = await runOnce(LAUNCHER, envFor(k, { ports, slots: true, pairs: true }), ['--slot=s2'], 20000);
    const notes = notesOf(k), log = lines(k.log).map(stripTime);
    T('P5-w5 第 1 对 --slot=s2、窗口 2 的助手(--slot=s2 --pair=2)活着、s2 的 Chrome 还没锁:退出 1,日志「[s2] 另一个窗口的闪购开的就是这个账号,不再开第二个,退出」,通知「账号已在窗口 2 中打开」,第 1 对的 pid 文件没写', 'main 里不调 sameSlotOtherPair', r.code === 1 && log.includes('[s2] 另一个窗口的闪购开的就是这个账号,不再开第二个,退出') && notes.some(n => n.title === '账号已在窗口 2 中打开') && !exists(path.join(k.root, `launcher-${p1}.pid`)), { code: r.code, log, notes });
    killQuiet(h);
  }
});

// ═════════════ P6. otherAccountOnMyPair:别的账号的 Chrome 开在我这一对口上、或认不出口,才拦 ═════════════
await run('P6', async () => {
  const src = fs.readFileSync(LAUNCHER, 'utf8');
  const grab = re => { const m = re.exec(src); return m ? m[0] : null; };
  const parts = [grab(/function slotLayout\([^\n]*\{[\s\S]*?\n\}\n/), grab(/function lockInfo\(profile = PROFILE\) \{[\s\S]*?\n\}\n/), grab(/function debugPortOf\(cmd\) \{[\s\S]*?\n\}\n/), grab(/const otherAccountOnMyPair = [\s\S]*?\n\}\);\n/), grab(/const otherAccountChrome = [^\n]*;\n/)];
  T('P6 取得出 slotLayout / lockInfo / debugPortOf / otherAccountOnMyPair / otherAccountChrome 五段源码', '改了函数的写法让它取不出来', parts.every(Boolean), parts.map(x => !!x));
  if (parts.every(Boolean)) {
    const SUP = '/Users/x/Library/Application Support/FlashSaleHelper';
    const MAIN = `${SUP}/chrome-profile`, S2 = `${SUP}/slots/s2/chrome-profile`;
    const build = ({ world, multi = true, noPid = false, port = 23456, slots = ['main', 's2'], me = 's2' }) => {
      const fakeFs = { readlinkSync: p => { const x = world[path.dirname(p)]; if (!x || x.lock == null) throw new Error('ENOENT'); return x.lock; } };
      const byPid = Object.fromEntries(Object.values(world).filter(x => x.lock != null).map(x => [Number(/-(\d+)$/.exec(x.lock)[1]), x]));
      const pidAlive = pid => !!(byPid[pid] && byPid[pid].alive);
      const cmdOf = pid => (byPid[pid] ? byPid[pid].cmd : null);
      const SLOT = { id: me, profile: me === 'main' ? MAIN : `${SUP}/slots/${me}/chrome-profile` };
      const f = new Function('fs', 'path', 'pidAlive', 'cmdOf', 'PROFILE', 'MULTI', 'TEST', 'process', 'SLOTS', 'SLOT', 'SUPPORT', 'PORT', `${parts.join('\n')}\nreturn { otherAccountOnMyPair, otherAccountChrome };`);
      return f(fakeFs, path, pidAlive, cmdOf, SLOT.profile, multi, true, { env: noPid ? { FSA_TEST_NO_PID: '1' } : {} }, { slots: slots.map(id => ({ id })) }, SLOT, SUP, port);
    };
    const cmdWith = (p, prof) => `Google Chrome ${p == null ? '' : `--remote-debugging-port=${p} `}--user-data-dir=${prof} --no-first-run`;
    const other = (cmd, alive = true) => ({ [MAIN]: { lock: 'h-5', alive, cmd } });
    const o = (label, breaks, opts, want) => {
      const x = build(opts);
      T(`P6 otherAccountOnMyPair:${label} → ${want}`, breaks, x.otherAccountOnMyPair() === want);
    };
    o('别的账号的 Chrome 开在我这一对口上', '把「口等于我这一对」放行了(会连上别人的 Chrome)', { world: other(cmdWith(23456, MAIN)) }, true);
    o('别的账号的 Chrome 开在另一对口上(那是另一个窗口)', '拿掉「口不是我这对就放行」(第 2 个启动器被第 1 个账号的 Chrome 拦下)', { world: other(cmdWith(34567, MAIN)) }, false);
    o('取不到口(命令行里没有 --remote-debugging-port):照今天拦', '取不到口时放行', { world: other(cmdWith(null, MAIN)) }, true);
    o('口是 234560、我这对是 23456(不当成我这一对)', '取口时没要求后面是空白或结尾,把 234560 当成了 23456', { world: other(cmdWith(234560, MAIN)) }, false);
    o('别的账号的锁是旧的(进程已死)', '死进程也拦', { world: other(cmdWith(23456, MAIN), false) }, false);
    o('别的账号的锁:进程活着但 ps 查不了:不拦(和今天一样)', 'ps 查不了也拦(直播时 ps 超时就被拦)', { world: other(null) }, false);
    o('别的账号的锁:命令行不是它的登录文件夹(进程号被别的程序用了)', '不看命令行含不含登录文件夹', { world: other('unrelated --remote-debugging-port=23456') }, false);
    o('只有自己的登录文件夹被占着', '把自己的 Chrome 当成别人的', { world: { [S2]: { lock: 'h-6', alive: true, cmd: cmdWith(23456, S2) } } }, false);
    o('都没有被占', '没有锁也拦', { world: {} }, false);
    o('单账号(MULTI 假)', '单账号也查', { world: other(cmdWith(23456, MAIN)), multi: false }, false);
    o('FSA_TEST_NO_PID', '没认 FSA_TEST_NO_PID', { world: other(cmdWith(23456, MAIN)), noPid: true }, false);
    o('第 2 对(我这对口 34567)、别的账号的 Chrome 开在第 1 对口(23456)上:不拦', '第 2 对被第 1 对的 Chrome 拦下', { world: other(cmdWith(23456, MAIN)), port: 34567 }, false);
    T('P6 旧的 otherAccountChrome 照旧:别的账号的 Chrome 开在另一对口上也算 true(旧函数没改,main 不再用它)', '改了旧函数', build({ world: other(cmdWith(34567, MAIN)) }).otherAccountChrome() === true);
  }
  // ── 真起一次 ──
  {   // 别的账号(main)的 Chrome 开在我这一对口上 + 我的调试口只接连接不回话:拦
    const k = mkCase('P6-r1'); writeSlots(k.root, TWO);
    const ports = fivePorts(), [p1] = ports;
    const silent = await silentPort(p1);
    const fc = await fakeChromeOn(k, 'main', p1);
    const chrome = coldChromeOf(k);
    const r = await runOnce(LAUNCHER, envFor(k, { ports, slots: true, chrome, cold: true, pairs: true }), ['--slot=s2'], 30000);
    const log = lines(k.log).map(stripTime), notes = notesOf(k);
    T('P6-r1 别的账号的 Chrome 开在我这一对口上:退出码 1,通知「其他账号正在使用」,没走「启动专用 Chrome」,没有 pid 文件', '把 main() 换回不查、或查了不拦', r.code === 1 && notes.some(n => n.title === '其他账号正在使用') && !log.some(l => /启动专用 Chrome/.test(l)) && !exists(path.join(k.root, `launcher-${p1}.pid`)), { code: r.code, log, notes });
    try { fc.p.kill('SIGKILL'); } catch {}
    await silent.close();
  }
  {   // 别的账号(main)的 Chrome 认不出口:照今天拦
    const k = mkCase('P6-r2'); writeSlots(k.root, TWO);
    const ports = fivePorts(), [p1] = ports;
    const silent = await silentPort(p1);
    const fc = await fakeChromeOn(k, 'main', null);
    const r = await runOnce(LAUNCHER, envFor(k, { ports, slots: true, chrome: coldChromeOf(k), cold: true, pairs: true }), ['--slot=s2'], 30000);
    T('P6-r2 别的账号的 Chrome 取不到口:照今天拦(退出码 1、通知)', '取不到口时放行', r.code === 1 && notesOf(k).some(n => n.title === '其他账号正在使用'), { code: r.code, notes: notesOf(k) });
    try { fc.p.kill('SIGKILL'); } catch {}
    await silent.close();
  }
  {   // 对照:别的账号(main)的 Chrome 开在另一对口上:不拦,走「启动专用 Chrome」
    const k = mkCase('P6-r3'); writeSlots(k.root, TWO);
    const ports = fivePorts(), [p1, , , q1] = ports;
    const silent = await silentPort(p1);
    const fc = await fakeChromeOn(k, 'main', q1);
    const L = startKeep(LAUNCHER, envFor(k, { ports, slots: true, chrome: coldChromeOf(k), cold: true, pairs: true }), ['--slot=s2']);
    const went = await waitFor(() => /启动专用 Chrome/.test(read(k.log) || ''), 20000);
    T('P6-r3 对照:别的账号的 Chrome 开在另一对口上:不拦,走「启动专用 Chrome」,没有「其他账号」的通知', '把口不是我这对的也拦了', !!went && L.code == null && !/其他账号/.test(read(k.notify) || ''), { log: read(k.log), code: L.code });
    await L.stop();
    try { fc.p.kill('SIGKILL'); } catch {}
    await silent.close();
  }
  {   // P6-r4:同 P6-r1(别的账号 main 的 Chrome 开在我这一对口上),另外窗口 2 的 pid 文件里有一个活着的闪购助手 → 提示换成指向「关闭窗口」
    const k = mkCase('P6-r4'); writeSlots(k.root, TWO);
    const ports = fivePorts(), [p1, , , q1] = ports;
    const silent = await silentPort(p1);
    const fc = await fakeChromeOn(k, 'main', p1);
    const h = await fakeHelper(k, q1, ['--slot=s3', '--pair=2']);
    const r = await runOnce(LAUNCHER, envFor(k, { ports, slots: true, chrome: coldChromeOf(k), cold: true, pairs: true }), ['--slot=s2'], 30000);
    const notes = notesOf(k);
    T('P6-r4 同 P6-r1,另在窗口 2 的 pid 文件里放一个活着的假助手(--slot=s3 --pair=2):退出码 1,通知换成「窗口 1 已打开其他账号」、正文「此账号未打开。再次打开闪购助手，选择「关闭窗口…」。」逐字,不含 ⌘Q', '有窗口 2 时不换说法', r.code === 1 && notes.some(n => n.title === '窗口 1 已打开其他账号' && n.text === '此账号未打开。再次打开闪购助手，选择「关闭窗口…」。') && !notes.some(n => /⌘Q/.test(n.title + n.text)), { code: r.code, notes });
    killQuiet(fc.p, h);
    await silent.close();
  }
});

// ═════════════ P7. 第 1 对每 10 秒探窗口 2 的状态口、/status 放提示、通知前缀(第二小步;只在第二个窗口已放出 = 测试里设了 FSA_TEST_PAIRS 时)═════════════
// 第 1 对一律用「假 Chrome 占着 main 的登录文件夹、口是 p1、调试口没人应答」的起法:后台一直「开着但连不上,等它」,不会 30 秒后自己退出
await run('P7', async () => {
  const src = fs.readFileSync(LAUNCHER, 'utf8');
  const grab = re => { const m = re.exec(src); return m ? m[0] : null; };
  const OTHER_TEXT = '窗口 2 也开着,LiveCueDesk 管不到它。它的开始、停止在它自己的面板上点。';
  const hintOf = s => (s && Array.isArray(s.alerts) ? s.alerts.find(a => a.text === OTHER_TEXT) : null) || null;
  const startFirst = async (name, { slotsObj = TWO, pairs = true, st = null } = {}) => {
    const k = mkCase(name); writeSlots(k.root, slotsObj);
    const ports = fivePorts(), [p1, p2, , q1, q2] = ports;
    const status = st ? await fakeStatusPort(q2, st) : null;   // 先有假的状态口,再起启动器:第一次探测就能问到
    const fc = await fakeChromeOn(k, 'main', p1);
    const L = startKeep(LAUNCHER, envFor(k, { ports, slots: true, pairs }), ['--slot=main']);
    return { k, ports, p2, q2, status, fc, L };
  };
  const finish = async x => { await x.L.stop(); killQuiet(x.fc.p); if (x.status) await x.status.close(); };
  const p7a = async () => {
    const x = await startFirst('P7a', { st: '{"schema":1}' });
    const hint = await waitFor(async () => hintOf(await statusOf(x.p2)), 15000);
    T('P7a 窗口 2 的状态口(假)回 schema 1:15 秒内第 1 对 /status 的 alerts 里有一条 level 是 warn、text 逐字是「窗口 2 也开着,LiveCueDesk 管不到它。…」的提示', '不探测 / 间隔太长', !!hint && hint.level === 'warn' && typeof hint.at === 'string', hint);
    const log1 = lines(x.k.log).map(stripTime);
    T('P7a 日志有「窗口 2 开着:/status 里已放上「中控管不到它」的提示」一行,没有账号名', '不记日志', log1.includes('窗口 2 开着:/status 里已放上「中控管不到它」的提示') && !/账号甲|账号乙/.test(read(x.k.log) || ''), log1);
    const told = await waitFor(() => notesOf(x.k).find(n => n.title === '无法连接专用 Chrome'), 25000);
    T('P7a 15 秒后那条「无法连接专用 Chrome」的通知副标题是「闪购助手 · 窗口 1」', '窗口 1 不加窗口号', !!told && told.subtitle === '闪购助手 · 窗口 1', told);
    await x.status.close();   // 关掉假状态口:连着 2 次(约 20 秒)问不到才撤
    const gone = await waitFor(async () => { const s = await statusOf(x.p2); return s && !hintOf(s) ? s : null; }, 40000, 500);
    await sleep(300);
    T('P7b 关掉假状态口:40 秒内那条提示从 alerts 里撤掉,日志有「窗口 2 已经关了:/status 里那条提示撤掉」', '不撤', !!gone && lines(x.k.log).map(stripTime).includes('窗口 2 已经关了:/status 里那条提示撤掉'), { gone: !!gone, log: lines(x.k.log).map(stripTime) });
    x.status = null;
    await finish(x);
  };
  const p7c = async () => {
    const x = await startFirst('P7c', { st: '{"schema":2}' });
    await sleep(16000);
    const s = await statusOf(x.p2);
    T('P7c 假状态口回 schema 2(不是 1):16 秒后 alerts 里没有那条提示,假状态口至少被问过 1 次', '不看 schema', !!s && !hintOf(s) && x.status.hits.n >= 1, { hits: x.status.hits.n, alerts: s && s.alerts });
    await finish(x);
  };
  const p7d = async () => {
    const x = await startFirst('P7d', { slotsObj: ONE, st: '{"schema":1}' });
    await sleep(15000);
    T('P7d 单账号(账号清单只有 main)+ 设了 FSA_TEST_PAIRS:15 秒里假状态口一次都没被问', '单账号也探测', x.status.hits.n === 0 && !hintOf(await statusOf(x.p2)), { hits: x.status.hits.n });
    await finish(x);
  };
  const p7d2 = async () => {
    const x = await startFirst('P7d2', { pairs: false, st: '{"schema":1}' });
    await sleep(15000);
    T('P7d2 两个账号、没设 FSA_TEST_PAIRS(第二个窗口没放出):15 秒后 /status 里没有那条提示,日志里没有「窗口 2」', '没放出也探测', !hintOf(await statusOf(x.p2)) && !/窗口 2/.test(read(x.k.log) || '') && x.status.hits.n === 0, { log: read(x.k.log), hits: x.status.hits.n });
    await finish(x);
  };
  await Promise.all([p7a(), p7c(), p7d(), p7d2()]);
  // withPairHint(抠出来跑)
  const wm = grab(/const withPairHint = get => \(\) => \{[\s\S]*?\n  \};\n/);
  T('P7e 取得出 withPairHint 源码', '改了函数的写法让它取不出来', !!wm);
  if (wm) {
    const mkW = hint => new Function('otherPairHint', 'GUARD_TOLD', `${wm}\nreturn withPairHint;`)(hint, 'GUARD');
    const obj = { alerts: [{ at: '2026-01-01T00:00:01.000Z', level: 'info', text: 'x' }], x: 1 };
    T('P7e withPairHint:没有提示时返回的就是 get() 的那个对象(===)', '没有提示也重组 alerts', mkW(null)(() => obj)() === obj ? true : false);
    const hint = { at: '2026-01-01T00:00:00.000Z', level: 'warn', text: OTHER_TEXT };
    const alerts = Array.from({ length: 20 }, (_, i) => ({ at: new Date(Date.UTC(2026, 0, 1, 0, 0, 1 + i)).toISOString(), level: 'info', text: i === 0 ? 'GUARD' : `n${i}` }));
    const res = mkW(hint)(() => ({ alerts, stop_pending: false }))();
    T('P7e withPairHint:有提示、合起来 21 条(最早一条是开机守门那条、提示比所有都早):结果 20 条,提示和开机守门那条都在', '超 20 条时把提示自己丢了', res.alerts.length === 20 && res.alerts.some(a => a === hint) && res.alerts.some(a => a.text === 'GUARD'), res.alerts.map(a => a.text));
  }
  // notify 的三段和窗口号(抠出 pairTag 和 notify,假 fs)
  const pt = grab(/let OTHER_PAIR_OPEN = false;\nconst pairTag = [^\n]*\n/), nt = grab(/function notify\(msg, en\) \{[\s\S]*?\n\}\n/);
  T('P7f 取得出 pairTag 和 notify 源码', '改了函数的写法让它取不出来', !!pt && !!nt);
  if (pt && nt) {
    const mk = (pair, open, lang) => {
      const wrote = [];
      const o = new Function('PAIR', 'LANG', 'TEST', 'NOTIFY_FILE', 'fs', 'spawn', `${pt}${nt}\nreturn { notify, set: v => { OTHER_PAIR_OPEN = v; } };`)(pair, { lang }, true, '/x/notify.log', { appendFileSync: (p, d) => wrote.push(JSON.parse(d)) }, () => { throw new Error('不该起 osascript'); });
      o.set(open);
      return { notify: o.notify, wrote };
    };
    const a = mk(1, false, 'zh'); a.notify('甲乙\n丙\n丁', 'AB\nC\nD');
    const b = mk(1, false, 'en'); b.notify('甲乙\n丙\n丁', 'AB\nC\nD');
    T('P7f notify:PAIR 1、OTHER_PAIR_OPEN 假 → 按第一个换行拆成标题和正文,一字不差(中、英各一次),副标题只有「闪购助手」/「Flash Sale Helper」', '单窗口的通知被改了', a.wrote[0].title === '甲乙' && a.wrote[0].text === '丙\n丁' && a.wrote[0].subtitle === '闪购助手' && b.wrote[0].title === 'AB' && b.wrote[0].text === 'C\nD' && b.wrote[0].subtitle === 'Flash Sale Helper', [a.wrote, b.wrote]);
    const g = mk(1, false, 'zh'); g.notify('甲乙', 'AB');
    T('P7f notify:没有换行的整句当标题、正文是空的,不报错', '没有换行时丢字或报错', g.wrote.length === 1 && g.wrote[0].title === '甲乙' && g.wrote[0].text === '', g.wrote);
    const c = mk(1, true, 'zh'); c.notify('甲乙', 'AB');
    const d = mk(1, true, 'en'); d.notify('甲乙', 'AB');
    T('P7f notify:PAIR 1、OTHER_PAIR_OPEN 真 → 副标题末尾是「 · 窗口 1」/「 · Window 1」,标题不变', '窗口号写错', c.wrote[0].subtitle === '闪购助手 · 窗口 1' && c.wrote[0].title === '甲乙' && d.wrote[0].subtitle === 'Flash Sale Helper · Window 1' && d.wrote[0].title === 'AB', [c.wrote, d.wrote]);
    const e = mk(2, false, 'zh'); e.notify('甲乙', 'AB');
    const f = mk(2, false, 'en'); f.notify('甲乙', 'AB');
    T('P7f notify:PAIR 2 → 副标题末尾是「 · 窗口 2」/「 · Window 2」,标题不变', '窗口 2 不加窗口号 / 改了标题', e.wrote[0].subtitle === '闪购助手 · 窗口 2' && e.wrote[0].title === '甲乙' && f.wrote[0].subtitle === 'Flash Sale Helper · Window 2' && f.wrote[0].title === 'AB', [e.wrote, f.wrote]);
  }
});

// ═════════════ P8. 旧的闪购助手 20 秒后还活着:第 2 对退出 1、不改 pid 文件;第 1 对(单账号、多账号不带 --pair)接手后再等 10 秒,等不到就接手往下走、通知一次(后台小改合集、B2 裁定以后) ═════════════
await run('P8', async () => {
  const setup = async (name, slotsFile, pidPort) => {
    const k = mkCase(name);
    if (slotsFile) writeSlots(k.root, slotsFile);
    const ports = fivePorts();
    const holder = sleeper(['launcher.mjs']); await sleep(300);   // 命令行里带 launcher.mjs:isLauncher 认它是闪购助手
    fs.writeFileSync(path.join(k.root, `launcher-${ports[pidPort]}.pid`), String(holder.pid));
    return { k, ports, holder };
  };
  {   // 第 2 对:等 20 秒后退出 1,pid 文件不变
    const { k, ports, holder } = await setup('P8-pair2', TWO, 3);
    const t0 = Date.now();
    const r = await runOnce(LAUNCHER, envFor(k, { ports, slots: true, chrome: coldChromeOf(k), cold: true, pairs: true }), ['--slot=s2', '--pair=2'], 45000);
    const dt = Date.now() - t0, log = lines(k.log).map(stripTime);
    T('P8 第 2 对:旧的闪购助手 20 秒后还活着:退出码 1(等了约 20 秒,不到 28 秒)', '拿掉 main() 里 PAIR === 2 && pidAlive 那一行', r.code === 1 && dt >= 18000 && dt < 28000, { code: r.code, dt });
    T('P8 第 2 对:日志有「[s2@2] 上一个闪购助手(进程号 …)20 秒后还活着,这个退出,不接手 pid 文件」', '没记日志', log.some(l => /^\[s2@2\] 上一个闪购助手\(进程号 \d+\)20 秒后还活着,这个退出,不接手 pid 文件$/.test(l)), log);
    T('P8 第 2 对:pid 文件没被改(还是那个旧的进程号),也没有启动专用 Chrome', '退出以前就写了 pid 文件(在播窗口的后台会因 pid 文件不是自己而退出)', read(path.join(k.root, `launcher-${ports[3]}.pid`)) === String(holder.pid) && !log.some(l => /启动专用 Chrome/.test(l)), { pid: read(path.join(k.root, `launcher-${ports[3]}.pid`)), holder: holder.pid });
    try { holder.kill('SIGKILL'); } catch {}
  }
  {   // P8c:第 1 对的 pid 文件里的进程号被后来起的窗口 2 的闪购助手用上了(旧号复用):它不是「上一个我」,照常重新接管、写自己的 pid(强复查 H 建议 6)
    const k = mkCase('P8c'); writeSlots(k.root, TWO);
    const ports = fivePorts(), [p1] = ports;
    const dbg = await fakeDebugPort(p1);
    const fc = await fakeChromeOn(k, 's2', p1);
    const h = await fakeHelper(k, p1, ['--slot=s2', '--pair=2']);
    const L = startKeep(LAUNCHER, envFor(k, { ports, slots: true, pairs: true }), ['--slot=s2']);
    const took = await waitFor(() => /重新接管/.test(read(k.log) || ''), 15000);
    await sleep(500);
    T('P8c 第 1 对 --slot=s2、s2 的假 Chrome 在 p1 且调试口应答、launcher-<p1>.pid 里是活着的假进程(--slot=s2 --pair=2,旧号被窗口 2 的助手用上):不当成「上一个我」,日志有「重新接管」,pid 文件里是自己的进程号', '去掉强复查 H 建议 6 那道', !!took && L.code == null && read(path.join(k.root, `launcher-${p1}.pid`)) === String(L.c.pid), { log: read(k.log), pid: read(path.join(k.root, `launcher-${p1}.pid`)), me: L.c.pid });
    await L.stop();
    killQuiet(fc.p, h);
    await dbg.close();
  }
  if (!BASE) { info('没给 --base:P8 里不带 --pair 和没改的对照没跑'); return; }
  // 不带 --pair(第 1 对):单账号、多账号。没改的(base = 0.11.8):等 20 秒后接手、写自己的 pid 文件、走「启动专用 Chrome」。
  // 后台小改合集(B2 裁定以后):新的在同样的 20 秒以后也接手,但再等旧的最多 10 秒,等不到就问它;旧的不回话就接手往下走(通知一次、pid 文件留着自己的、也走「启动专用 Chrome」,比 0.11.8 多等 10 秒、多问一次)
  for (const [label, slotsFile, o, args] of [['单账号', null, { plain: true }, []], ['多账号不带 --pair', TWO, { slots: true }, ['--slot=s2']]]) {
    let baseRes = null;
    const tag = slotsFile ? '\\[s2\\] ' : '';   // 多账号(--slot=s2)的运行日志每行前面有「[s2] 」(launcher.mjs 的 LOG_TAG),单账号(main)没有:下面两处从行首钉,要把它算进去
    {   // base:原样
      const { k, ports, holder } = await setup(`P8-${label.replace(/\W+/g, '_')}-base`, slotsFile, 0);
      const L = startKeep(BASE, envFor(k, { ports, chrome: coldChromeOf(k), cold: true, ...o }), args);
      const went = await waitFor(() => /启动专用 Chrome/.test(read(k.log) || ''), 40000, 300);
      await sleep(300);
      baseRes = { went: !!went, pidIsMe: read(path.join(k.root, `launcher-${ports[0]}.pid`)) === String(L.c.pid), log: lines(k.log).map(stripTime).map(unrename).map(l => l.replace(/进程号 \d+/g, '进程号 N').replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:PORT').split(k.C).join('<C>')) };
      await L.stop();
      try { holder.kill('SIGKILL'); } catch {}
    }
    {   // new:后台小改合集
      const { k, ports, holder } = await setup(`P8-${label.replace(/\W+/g, '_')}-new`, slotsFile, 0);
      const t0 = Date.now();
      const L = startKeep(LAUNCHER, envFor(k, { ports, chrome: coldChromeOf(k), cold: true, ...o }), args);
      const went = await waitFor(() => /启动专用 Chrome/.test(read(k.log) || ''), 45000, 300);
      const dt = Date.now() - t0;
      const pidNow = read(path.join(k.root, `launcher-${ports[0]}.pid`)), holderAlive = aliveP(holder.pid), notes = notesOf(k);
      await L.stop();
      const raw = lines(k.log).map(stripTime);
      const nlog = raw.map(l => l.replace(/进程号 \d+/g, '进程号 N').replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:PORT').split(k.C).join('<C>'));
      T(`P8 ${label}:旧的 20 秒后还活着:接手、再等 10 秒、不回话就接手往下走(和 0.11.8 一个方向,多等 10 秒、多问一次;B2 裁定以后)`, `放弃时又把 pid 文件还给它、或又退出 1、或没有「闪购助手正在打开」的通知、或还没等够就往下走`,
        !!went && dt >= 29000 && dt < 38000 && raw.some(l => new RegExp('^' + tag + '已接手\\(进程号 \\d+\\);等上一个闪购助手\\(进程号 \\d+\\)退出,最多 10 秒$').test(l)) && raw.some(l => /没有退出、也不回话:不等了,接手往下走/.test(l))
        && pidNow === String(L.c.pid) && notes.some(n => n.title === '闪购助手正在打开' && /^无需重复打开。/.test(n.text)) && holderAlive, { went: !!went, dt, pid: pidNow, me: L.c.pid, holder: holder.pid, holderAlive, notes, log: raw });
      // 前 20 秒的等法没被顺手改:新的「已接手(」那一行之前的所有行,和没改的「…等它退出,最多 20 秒」那一行(含)之前的所有行,经同样的替换以后逐字相同
      // (本来想比到「启动专用 Chrome」那一行之前:没改的在那一行前面还有接手以后才有的行(中控接口等),新的在「已接手(」前面没有,拿它比一定不等,所以取到「最多 20 秒」那一行为止)
      const bi = baseRes.log.findIndex(l => /还没退出,专用 Chrome 也连不上:等它退出,最多 20 秒$/.test(l)), ni = nlog.findIndex(l => new RegExp('^' + tag + '已接手\\(').test(l));
      T(`P8 ${label}:前 20 秒的日志和没改的一样`, '前 20 秒的等法被顺手改了(多记、少记或改了那一行的字)', bi >= 0 && ni >= 0 && JSON.stringify(nlog.slice(0, ni)) === JSON.stringify(baseRes.log.slice(0, bi + 1)), { base: baseRes.log, now: nlog });
      T(`P8 ${label}:没改的(0.11.8)旧的还活着也是等 20 秒以后接手、写自己的 pid 文件、走「启动专用 Chrome」(对照用,守住 base 是我们以为的那个)`, 'base 不是 0.11.8', baseRes.went && baseRes.pidIsMe, baseRes);
      try { holder.kill('SIGKILL'); } catch {}
    }
  }
});

// ═════════════ P9. 前台入口(双击 .app)·多窗口:选账号框、接回孤儿窗口、关闭窗口(第二小步;第二个窗口已放出 = 设了 FSA_TEST_PAIRS)═════════════
// 一律用假 osascript(每个用例自己的环境里设 FSA_TEST_OSASCRIPT 和 FSA_TEST_FRONT)、假 Chrome(占着登录文件夹、命令行带调试口)、假的闪购助手(pid 文件里的睡着的 node)。清单 FRONT_TWO(上次用的是 main)
await run('P9', async () => {
  const src = fs.readFileSync(LAUNCHER, 'utf8');
  const grab = re => { const m = re.exec(src); return m ? m[0] : null; };
  // open:[{ id, pair: 1 | 2, helper: true | false }];pair 1 的口是 p1、pair 2 的口是 q1
  const setup = async (name, { open = [], answers = {}, slotsObj = FRONT_TWO, pairs = true } = {}) => {
    const k = mkCase(name); writeSlots(k.root, slotsObj);
    const ports = fivePorts(), [p1, , , q1] = ports;
    const procs = [], fcs = {};
    for (const w of open) {
      const port = w.pair === 1 ? p1 : q1;
      const fc = await fakeChromeOn(k, w.id, port);
      fcs[w.id] = fc; procs.push(fc.p);
      if (w.helper) procs.push(await fakeHelper(k, port, w.pair === 1 ? [`--slot=${w.id}`] : [`--slot=${w.id}`, '--pair=2']));
    }
    return { k, ports, p1, q1, env: frontEnv(k, ports, { pairs, answers }), procs, fcs };
  };
  const pidFile = (x, pair) => path.join(x.k.root, `launcher-${pair === 1 ? x.p1 : x.q1}.pid`);
  const finish = async x => { killQuiet(...x.procs); await stopChildByPidfile(pidFile(x, 1)); await stopChildByPidfile(pidFile(x, 2)); };
  const slotsLast = x => { try { return JSON.parse(read(path.join(x.k.root, 'slots.json'))).last; } catch { return null; } };
  const chooseCalls = x => osaCalls(x.k).filter(c => c.kind === 'choose');
  const noNames = x => !/账号甲|账号乙|账号丙/.test((read(x.k.log) || '') + (read(x.k.notify) || ''));
  const hasNote = (x, title, text) => notesOf(x.k).some(n => n.title === title && n.text === text);

  {   // P9a 窗口 1 开着(main 的假 Chrome 在 p1 + 假助手 --slot=main),选第 1 行
    const x = await setup('P9a', { open: [{ id: 'main', pair: 1, helper: true }], answers: { FAKE_OSA_CHOOSE: '1' } });
    const r = await runOnce(LAUNCHER, x.env, [], 40000);
    const ch = chooseCalls(x), rows = ch[0] ? ch[0].params.slice(5) : [], log = lines(x.k.log).map(stripTime);
    T('P9a 窗口 1 开着:弹了一次选账号框,行 = [「2. 账号乙」,「添加账号…」,「关闭窗口…」],标题「在窗口 2 中打开账号」、提示「直播中请勿打开。30 秒后自动取消。」', '列表不排除已开着的', ch.length === 1 && JSON.stringify(rows) === JSON.stringify(['2. 账号乙', '添加账号…', '关闭窗口…']) && ch[0].params[0] === '在窗口 2 中打开账号' && ch[0].params[1] === '直播中请勿打开。\n30 秒后自动取消。', { code: r.code, ch, log });
    const chScript = ch[0] ? ch[0].argv.filter((v, j) => ch[0].argv[j - 1] === '-e').join('\n') : '';
    T('P9a 窗口 1 开着时的选账号框:脚本里没有 default items(不给默认选中项,回车开不了)、提示第一行是「直播中请勿打开。」', '直播中双击再回车就开出第二个窗口', ch.length === 1 && /choose from list/.test(chScript) && !/default items/.test(chScript) && /^直播中请勿打开。/.test(ch[0].params[1]), { chScript, prompt: ch[0] && ch[0].params[1] });
    const pid2 = Number(read(pidFile(x, 2)) || 0), cmd2 = pid2 ? cmdOfPid(pid2) : '';
    T('P9a 选第 1 行:子进程命令行是 --slot=s2 --pair=2(从 launcher-<q1>.pid 读进程号再 ps),入口退出 0、日志「前台启动:s2@2 的状态口有应答,入口退出」', '窗口 2 不带 --pair=2 / 等错口 / pickPair 选错', r.code === 0 && /--slot=s2 --pair=2/.test(cmd2) && cmd2.includes(LAUNCHER) && log.some(l => l.includes('前台启动:s2@2 的状态口有应答,入口退出')), { code: r.code, cmd2, log });
    T('P9a slots.json 的 last 没变(还是 main)', '开到窗口 2 也改「上次用的」', slotsLast(x) === 'main', slotsLast(x));
    const told = await waitFor(() => hasNote(x, 'LiveCueDesk 无法控制窗口 2', '在此窗口的闪购面板中开始或停止。\n弹窗（如 Failed）需手动处理。'), 10000);
    T('P9a 日志、通知里没有账号名;子进程(窗口 2)发了「LiveCueDesk 无法控制窗口 2」', '名字进日志 / 窗口 2 不说', noNames(x) && !!told, { notify: read(x.k.notify) });
    await finish(x);
  }
  {   // P9b 两个窗口都开着:只剩「关闭窗口…」,确认按钮是「下一步」;取消 → 退出 0,没起任何子进程
    const x = await setup('P9b', { open: [{ id: 'main', pair: 1, helper: true }, { id: 's2', pair: 2, helper: true }], answers: { FAKE_OSA_CHOOSE: 'CANCEL' } });
    const pids = () => walk(x.k.root).filter(f => /^launcher-.*\.pid$/.test(f)).map(f => `${f}=${read(path.join(x.k.root, f))}`).sort();
    const before = pids();
    const r = await runOnce(LAUNCHER, x.env, [], 40000);
    const ch = chooseCalls(x), rows = ch[0] ? ch[0].params.slice(5) : [];
    T('P9b 两个窗口都开着:选账号框的行只有「关闭窗口…」,确认按钮是「下一步」,标题「已打开 2 个窗口」、提示「最多 2 个。…」;答 CANCEL → 入口退出 0,没起任何子进程(pid 文件没变)', '满了还给开', ch.length === 1 && JSON.stringify(rows) === JSON.stringify(['关闭窗口…']) && ch[0].params[2] === '下一步' && ch[0].params[0] === '已打开 2 个窗口' && /default items/.test(ch[0].argv.join('\n')) && ch[0].params[1] === '最多 2 个。打开其他账号前需关闭一个窗口。\n30 秒后自动取消。' && r.code === 0 && JSON.stringify(pids()) === JSON.stringify(before) && before.length === 2, { code: r.code, ch, before, after: pids() });
    await finish(x);
  }
  {   // P9c 只有 s2 的假 Chrome 在 q1、没有助手:不弹选账号框,接回到窗口 2
    const x = await setup('P9c', { open: [{ id: 's2', pair: 2, helper: false }] });
    const r = await runOnce(LAUNCHER, x.env, [], 40000);
    const pid2 = Number(read(pidFile(x, 2)) || 0), cmd2 = pid2 ? cmdOfPid(pid2) : '';
    T('P9c 只有 s2 的假 Chrome 在 q1、没有助手:不弹选账号框(osa 日志里没有 choose),接回到窗口 2(--slot=s2 --pair=2),通知「已重新连接 1 个窗口」(没有正文),last 不变', '接回只认窗口 1', r.code === 0 && chooseCalls(x).length === 0 && /--slot=s2 --pair=2/.test(cmd2) && hasNote(x, '已重新连接 1 个窗口', '') && slotsLast(x) === 'main', { code: r.code, cmd2, notify: read(x.k.notify), log: read(x.k.log) });
    await finish(x);
  }
  {   // P9d main 的假 Chrome 在 p1、s2 的在 q1,都没有助手:两个都接回,各回各的对子
    const x = await setup('P9d', { open: [{ id: 'main', pair: 1, helper: false }, { id: 's2', pair: 2, helper: false }] });
    const r = await runOnce(LAUNCHER, x.env, [], 40000);
    const pidA = Number(read(pidFile(x, 1)) || 0), pidB = Number(read(pidFile(x, 2)) || 0), cmdA = pidA ? cmdOfPid(pidA) : '', cmdB = pidB ? cmdOfPid(pidB) : '';
    T('P9d main 的假 Chrome 在 p1、s2 的在 q1,都没有助手:两个都接回、各回各的对子(两个 pid 文件都出现、命令行分别是 --slot=main 和 --slot=s2 --pair=2),通知「已重新连接 2 个窗口」(没有正文)', '只接一个 / 接错对子', r.code === 0 && /--slot=main/.test(cmdA) && !/--pair=2/.test(cmdA) && /--slot=s2 --pair=2/.test(cmdB) && hasNote(x, '已重新连接 2 个窗口', ''), { code: r.code, cmdA, cmdB, notify: read(x.k.notify) });
    await finish(x);
  }
  {   // P9e main 和 s2 的假 Chrome 命令行都写 p1(同一对认出两个账号):只弹「好」,一个子进程都没起
    const x = await setup('P9e', { open: [{ id: 'main', pair: 1, helper: false }, { id: 's2', pair: 1, helper: false }] });
    const r = await runOnce(LAUNCHER, x.env, [], 40000);
    const notes = osaCalls(x.k).filter(c => c.kind === 'note');
    T('P9e main 和 s2 的假 Chrome 命令行都写 p1(同一对认出两个账号):只弹「好」(note),标题「无法确认已打开的窗口」、正文「未做任何更改。30 秒后再次打开闪购助手。」,一个子进程都没起(没有 pid 文件)', '冲突时照样接回(认错账号)', r.code === 0 && notes.length === 1 && notes[0].params[0] === '无法确认已打开的窗口' && notes[0].params[1] === '未做任何更改。30 秒后再次打开闪购助手。' && chooseCalls(x).length === 0 && !exists(pidFile(x, 1)) && !exists(pidFile(x, 2)), { code: r.code, calls: osaCalls(x.k), files: walk(x.k.root) });
    await finish(x);
  }
  {   // P9f 窗口 1 开着、选「添加账号…」、起名:slots.json 多了 s3、last 没变,子进程 --slot=s3 --pair=2
    const x = await setup('P9f', { open: [{ id: 'main', pair: 1, helper: true }], answers: { FAKE_OSA_CHOOSE: 'ADD', FAKE_OSA_NAME: JSON.stringify('账号丙') } });
    const r = await runOnce(LAUNCHER, x.env, [], 40000);
    let ids = []; try { ids = JSON.parse(read(path.join(x.k.root, 'slots.json'))).slots.map(s => s.id); } catch {}
    const pid2 = Number(read(pidFile(x, 2)) || 0), cmd2 = pid2 ? cmdOfPid(pid2) : '';
    T('P9f 窗口 1 开着、选 ADD、起名「账号丙」:slots.json 多了 s3、last 没变(还是 main),子进程 --slot=s3 --pair=2', '加账号到窗口 2 时改了 last', r.code === 0 && ids.join(',') === 'main,s2,s3' && slotsLast(x) === 'main' && /--slot=s3 --pair=2/.test(cmd2), { code: r.code, ids, last: slotsLast(x), cmd2, log: read(x.k.log) });
    await finish(x);
  }
  // 关闭窗口:两个窗口都开着(各配一个假的带浏览器级调试接口的 Chrome + 假助手,否则会被当成孤儿去接回、不弹框)
  const closeCase = async (name, answers) => {
    const x = await setup(name, { open: [{ id: 'main', pair: 1, helper: true }, { id: 's2', pair: 2, helper: true }], answers });
    const c1 = await fakeCdpBrowser(x.p1, () => killQuiet(x.fcs.main.p)), c2 = await fakeCdpBrowser(x.q1, () => killQuiet(x.fcs.s2.p));
    const r = await runOnce(LAUNCHER, x.env, [], 60000);
    const out = { x, r, c1, c2 };
    return out;
  };
  {   // P9g
    const { x, r, c1, c2 } = await closeCase('P9g', { FAKE_OSA_CHOOSE: 'CLOSE|2', FAKE_OSA_CONFIRM: 'CLOSE' });
    const ch = chooseCalls(x), rows2 = ch[1] ? ch[1].params.slice(5) : [], conf = osaCalls(x.k).filter(c => c.kind === 'confirm');
    T('P9g 两个窗口都开着,选「关闭窗口…」→ 第 2 个窗口 → 确认「关闭」:q1 收到恰好一次 Browser.close,p1 的 methods 是空的;通知「窗口 2 已关闭」「该窗口的闪购将随之退出。」;入口退出 0', '关错窗口 / 不确认就关', r.code === 0 && c2.methods.filter(m => m === 'Browser.close').length === 1 && c1.methods.length === 0 && hasNote(x, '窗口 2 已关闭', '该窗口的闪购将随之退出。'), { code: r.code, m1: c1.methods, m2: c2.methods, notify: read(x.k.notify), log: read(x.k.log) });
    T('P9g 上面这条:关窗口那一列的第一行是「窗口 1（由 LiveCueDesk 控制）：账号甲」、第二行是「窗口 2：账号乙」;确认框正文里有「窗口 2」', '分不出哪个归 LiveCueDesk 控制', ch.length === 2 && JSON.stringify(rows2) === JSON.stringify(['窗口 1（由 LiveCueDesk 控制）：账号甲', '窗口 2：账号乙']) && conf.length === 1 && conf[0].params[0] === '关闭窗口 2？' && /窗口 2/.test(conf[0].params[1]), { rows2, conf });
    await c1.close(); await c2.close();
    await finish(x);
  }
  {   // P9h 同 P9g,确认框点取消
    const { x, r, c1, c2 } = await closeCase('P9h', { FAKE_OSA_CHOOSE: 'CLOSE|2' });
    T('P9h 同 P9g,确认框点取消(FAKE_OSA_CONFIRM 没设):两边的 methods 都是空的,日志「前台启动:关窗口 2 没确认,什么都没关」,入口退出 0', '取消也照关', r.code === 0 && c1.methods.length === 0 && c2.methods.length === 0 && lines(x.k.log).map(stripTime).some(l => l.includes('前台启动:关窗口 2 没确认,什么都没关')) && aliveP(x.fcs.s2.p.pid), { code: r.code, m1: c1.methods, m2: c2.methods, log: read(x.k.log) });
    await c1.close(); await c2.close();
    await finish(x);
  }
  // ── openAccounts / pickPair / reattachAll / closeWindowAt:从源码里抠出来放进假世界跑 ──
  const oaSrc = grab(/async function openAccounts\(clock = Date\.now\) \{[\s\S]*?\n\}\n/), dpSrc = grab(/function debugPortOf\(cmd\) \{[\s\S]*?\n\}\n/);
  const ppSrc = grab(/const pickPair = [^\n]*\n/), raSrc = grab(/async function reattachAll\(list\) \{[\s\S]*?\n\}\n/), cwSrc = grab(/async function closeWindowAt\(a\) \{[\s\S]*?\n\}\n/);
  T('P9x 取得出 openAccounts / debugPortOf / pickPair / reattachAll / closeWindowAt 五段源码', '改了函数的写法让它取不出来', [oaSrc, dpSrc, ppSrc, raSrc, cwSrc].every(Boolean), [oaSrc, dpSrc, ppSrc, raSrc, cwSrc].map(s => !!s));
  if ([oaSrc, dpSrc, ppSrc, raSrc, cwSrc].every(Boolean)) {
    const PP = { 1: [1001, 1002], 2: [2001, 2002] };
    const chromeCmd = port => `Chrome --remote-debugging-port=${port} --user-data-dir=/x`;
    const layout = (sup, id) => ({ profile: `${sup}/slots/${id}/chrome-profile` });
    const mkOA = ({ slots = ['main', 's2'], locks = {}, files = {}, alive = {}, cmds = {}, open = {}, last = 's2' } = {}) => {
      const fakeFs = { readFileSync: p => { const b = path.basename(p); if (b in files) return String(files[b]); throw new Error('ENOENT'); } };
      const lockInfo = prof => { const id = slots.find(s => prof === `/sup/slots/${s}/chrome-profile`), l = locks[id]; if (!l) return { pid: null, state: 'none' }; if (l === 'unknown') return { pid: 1, state: 'unknown', cmd: null }; return { pid: 1, state: 'mine', cmd: l }; };
      return new Function('SLOTS', 'lockInfo', 'slotLayout', 'SUPPORT', 'PAIR_PORTS', 'MAX_PAIRS', 'PID_DIR', 'fs', 'path', 'pidAlive', 'cmdOf', 'portOpen', 'process', `${dpSrc}\n${oaSrc}\nreturn openAccounts;`)(
        { slots: slots.map(id => ({ id })), last }, lockInfo, layout, '/sup', PP, 2, '/sup', fakeFs, path, p => alive[p] !== false, p => (p in cmds ? cmds[p] : null), async p => !!open[p], { pid: 7 });
    };
    const o1 = await mkOA({ locks: { s2: 'unknown' } })();
    const s2u = o1.list.find(a => a.id === 's2');
    T('P9x openAccounts:某个账号的锁 ps 查不了 → 那个账号在 list 里是 unsure、pair 是 null(不会被接回、不会被让关),另一个账号不受影响', 'ps 查不了当没开', !!s2u && s2u.unsure === true && s2u.pair === null && s2u.chrome === true && !o1.list.some(a => a.id === 'main'), o1);
    const o2 = await mkOA({ files: { 'launcher-1001.pid': 4242 }, cmds: { 4242: 'node x -- launcher.mjs' }, last: 's2' })();
    T('P9x openAccounts:窗口 1 的助手命令行没有 --slot(同传拉起的)、清单 last 是 s2 → helpers[1].id 是 s2,s2 算开着', '同传拉起的不算 last', !!o2.helpers[1] && o2.helpers[1].id === 's2' && o2.list.some(a => a.id === 's2' && a.helper === true && a.pair === 1), o2);
    const o3 = await mkOA({ files: { 'launcher-1001.pid': 4242 }, cmds: {} })();
    T('P9x openAccounts:助手的命令行查不了 → helpers[1].id 是 null、busy[1] 真、list 里没有因此多出账号', '查不了时乱认账号', !!o3.helpers[1] && o3.helpers[1].id === null && o3.busy[1] === true && o3.list.length === 0, o3);
    const o4 = await mkOA({ locks: { main: chromeCmd(1001), s2: chromeCmd(1001) } })();
    T('P9x openAccounts:两个账号的锁命令行都写第 1 对的口 → conflict 真', '同一对两个账号不记冲突', o4.conflict === true, o4);
    {
      let t = 0;
      const o5 = await mkOA({})(() => (t += 1500));
      T('P9x openAccounts:假钟每问一次走 1.5 秒 → 返回 { timeout: true }(总共约 4 秒的上限)', '总上限放宽', o5.timeout === true, o5);
    }
    {
      const pickPair = new Function('MAX_PAIRS', `${ppSrc}\nreturn pickPair;`)(2);
      T('P9x pickPair:{1:false} → 1;{1:true,2:false} → 2;两个都忙 → null', '忙也给 1', pickPair({ 1: false, 2: false }) === 1 && pickPair({ 1: true, 2: false }) === 2 && pickPair({ 1: true, 2: true }) === null && pickPair({ 1: false, 2: true }) === 1);
    }
    {
      const seen = { started: [], logs: [], notes: [], exit: null };
      const startChild = async (id, pair) => { seen.started.push(`${id}@${pair}`); return id === 'main' ? { failed: Object.assign(new Error('x'), { code: 'EBAD' }) } : { up: true }; };
      const reattachAll = new Function('log', 'startChild', 'notify', 'sleep', 'process', `${raSrc}\nreturn reattachAll;`)(x => seen.logs.push(x), startChild, (zh, en) => seen.notes.push({ zh, en }), async () => {}, { exit: c => { seen.exit = c; } });
      await reattachAll([{ id: 'main', pair: 1 }, { id: 's2', pair: 2 }]);
      T('P9x reattachAll(假 startChild:第一个回 failed,第二个回 up):两个都被起了;通知「已重新连接 1 个窗口」「1 个窗口连接失败，…」;exit(1);日志里没有账号名', '一个失败就不接其余', seen.started.join(',') === 'main@1,s2@2' && seen.notes.length === 1 && seen.notes[0].zh === '已重新连接 1 个窗口\n1 个窗口连接失败，原因见运行日志，位置见使用说明「遇到问题」。' && seen.notes[0].en === 'Reconnected 1 window\n1 couldn’t be reconnected. See the run log. Its location is in the guide under Troubleshooting.' && seen.exit === 1 && !/账号甲|账号乙/.test(JSON.stringify(seen)), seen);
    }
    {   // 通知的另外三种情况(界面文案第二版加的):一个都没接回 / 接回的全都没就绪 / 只有一部分没就绪
      const sayOf = async kinds => {
        const notes = [];
        const f = new Function('log', 'startChild', 'notify', 'sleep', 'process', `${raSrc}\nreturn reattachAll;`)(() => {}, async (id, pair) => kinds[pair - 1], (zh, en) => notes.push([zh, en]), async () => {}, { exit: () => {} });
        await f(kinds.map((_, i) => ({ id: `s${i + 2}`, pair: i + 1 })));
        return notes;
      };
      const up = { up: true }, pend = { pending: true }, bad = { exited: { code: 1 } }, LOG_ZH = '原因见运行日志，位置见使用说明「遇到问题」。', LOG_EN = 'See the run log. Its location is in the guide under Troubleshooting.';
      for (const [label, kinds, zh, en] of [
        ['一个都没接回', [bad, bad], `窗口重新连接失败\n${LOG_ZH}`, `Couldn’t reconnect windows\n${LOG_EN}`],
        ['接回的全都没就绪', [pend, pend], '正在重新连接 2 个窗口\n尚未就绪。', 'Reconnecting 2 windows\nNot ready yet.'],
        ['一个没就绪、一个没接回', [pend, bad], `正在重新连接 1 个窗口\n尚未就绪。\n1 个窗口连接失败，${LOG_ZH}`, `Reconnecting 1 window\nNot ready yet.\n1 couldn’t be reconnected. ${LOG_EN}`],
        ['一个好了、一个没就绪', [up, pend], '已重新连接 2 个窗口\n其中 1 个尚未就绪。', 'Reconnected 2 windows\n1 of them not ready yet.'],
      ]) { const got = await sayOf(kinds); T(`P9x reattachAll 的通知:${label}(中英逐字)`, '三种情况的先后写反', JSON.stringify(got) === JSON.stringify([[zh, en]]), got); }
    }
    {
      const debugPortOf = new Function(`${dpSrc}\nreturn debugPortOf;`)();
      const mkCW = lock => {
        const calls = { fetch: 0, cdp: 0 };
        const f = new Function('slotLayout', 'SUPPORT', 'PAIR_PORTS', 'lockInfo', 'debugPortOf', 'fetch', 'AbortSignal', 'CDP', 'waitUntil', 'pidAlive', `${cwSrc}\nreturn closeWindowAt;`)(
          layout, '/sup', PP, () => lock, debugPortOf, async () => { calls.fetch++; throw new Error('不该有请求'); }, AbortSignal, { connect: async () => { calls.cdp++; throw new Error('不该连'); } }, async () => true, () => false);
        return { f, calls };
      };
      const w1 = mkCW({ state: 'mine', pid: 5, cmd: chromeCmd(1001) });
      const res1 = await w1.f({ id: 's2', pair: 2 });
      T('P9x closeWindowAt:锁是 mine 但口是另一对的(窗口 2 的账号开在第 1 对口上)→ mismatch,假 fetch、假 CDP 一次都没被调', '动手前不复核', res1 === 'mismatch' && w1.calls.fetch === 0 && w1.calls.cdp === 0, { res1, calls: w1.calls });
      const w2 = mkCW({ pid: null, state: 'none' });
      const res2 = await w2.f({ id: 's2', pair: 2 });
      T('P9x closeWindowAt:锁不是 mine(进程已死、文件夹没被占)→ mismatch,一个请求都不发', '动手前不复核', res2 === 'mismatch' && w2.calls.fetch === 0 && w2.calls.cdp === 0, { res2, calls: w2.calls });
    }
  }
});

// ═════════════ P10. 「各存各的登录」留下的两处边角(没放出第二个窗口,走 0.11.8 的旧路,所以不设 FSA_TEST_PAIRS)═════════════
// 前台入口接回孤儿窗口时,pid 文件里的旧进程号:已经死了的、或活着但命令行不是闪购助手的,都不算「有闪购助手在运行」,照样接回。
// (第三条「两个账号的登录文件夹同时被占」:没放出时按硬要求和 0.11.8 一样,写成对照放在 P1 的 F4;放出以后的认法由 P9d、P9e 守。)
await run('P10', async () => {
  const reattachCase = async (name, makePidContent) => {
    const k = mkCase(name); writeSlots(k.root, FRONT_TWO);
    const ports = fivePorts(), [p1] = ports;
    const fc = await fakeChromeOn(k, 's2', p1);
    const pid = await makePidContent();
    fs.writeFileSync(path.join(k.root, `launcher-${p1}.pid`), String(pid.pid));
    const r = await runOnce(LAUNCHER, frontEnv(k, ports, { pairs: false }), [], 40000);
    const log = lines(k.log).map(stripTime);
    const childPid = Number(read(path.join(k.root, `launcher-${p1}.pid`)) || 0), cmd = childPid && childPid !== pid.pid ? cmdOfPid(childPid) : '';
    const out = { r, log, cmd, calls: osaCalls(k), notes: notesOf(k) };
    killQuiet(fc.p, pid.proc);
    await stopChildByPidfile(path.join(k.root, `launcher-${p1}.pid`));
    return out;
  };
  const a = await reattachCase('P10a', async () => {
    const dead = sleeper(); await sleep(300);
    const pid = dead.pid; dead.kill('SIGKILL');
    await waitFor(() => !aliveP(pid), 3000);
    return { pid, proc: null };
  });
  T('P10a s2 的假 Chrome 在 p1,launcher-<p1>.pid 里是已经死了的进程号:不弹框,日志「前台启动:s2 的专用 Chrome 开着、没有闪购助手在运行,接回」,起了 --slot=s2 的子进程', '死进程号也算助手活着', a.r.code === 0 && a.calls.length === 0 && a.log.some(l => l.includes('前台启动:s2 的专用 Chrome 开着、没有闪购助手在运行,接回')) && /--slot=s2/.test(a.cmd) && a.cmd.includes(LAUNCHER), a);
  const b = await reattachCase('P10b', async () => {
    const live = sleeper(); await sleep(300);   // 命令行里没有 launcher.mjs
    return { pid: live.pid, proc: live };
  });
  T('P10b 同上,但 pid 文件里是活着、命令行没有 launcher.mjs 的进程:照样接回', '不看命令行是不是助手', b.r.code === 0 && b.calls.length === 0 && b.log.some(l => l.includes('前台启动:s2 的专用 Chrome 开着、没有闪购助手在运行,接回')) && /--slot=s2/.test(b.cmd) && b.cmd.includes(LAUNCHER), b);
});

// ═════════════ P11. 接手以后旧的自查(B2 裁定以后加的):后台连着专用 Chrome 时,卡过刚醒或自己没有状态口,才看 pid 文件,换了主人就退出 0 ═════════════
// 不起浏览器:用 fakeCdpBrowser(假调试口 + 假 WebSocket)让后台停在「连着专用 Chrome」的状态;「前提」那一条不过,这一组就不作数(照代码推的,没跑过)。
// 假的另一个后台 = sleeper(['--', 'launcher.mjs'])(命令行带 launcher.mjs,isLauncher 认它)。SIGSTOP / SIGCONT 只对测试自己起的那个后台进程号。
await run('P11', async () => {
  const mk = async (name, { busyStatus = false } = {}) => {
    const k = mkCase(name), ports = fivePorts(), [p1, p2] = ports;
    const cdp = await fakeCdpBrowser(p1, null, { 'Target.getTargets': { targetInfos: [] } });
    const occ = busyStatus ? await fakeStatusPort(p2, '{"x":1}') : null;
    const other = sleeper(['--', 'launcher.mjs']); await sleep(300);
    const pidFile = path.join(k.root, `launcher-${p1}.pid`);
    const L = startKeep(LAUNCHER, envFor(k, { ports, plain: true, extra: busyStatus ? { FSA_TEST_BUSY_MS: '60000' } : {} }));
    const ready = await waitFor(() => /闪购助手已就绪/.test(read(k.log) || ''), 25000, 200);   // launcher.mjs 里 attach 之后到这一句之间没有 await,看到它就说明自查的定时器已经注册(四组都一样,和有没有状态口无关)
    let st = null;
    if (!busyStatus) { const r = await httpReq(p2, 'GET', '/status'); try { st = r.status === 200 && JSON.parse(r.body).schema === 1; } catch { st = false; } }
    const lg = () => read(k.log) || '';
    const premise = !!ready && !/连接断了/.test(lg()) && read(pidFile) === String(L.c.pid) && (busyStatus || st === true);
    const done = async () => { await L.stop(); killQuiet(other); await cdp.close(); if (occ) await occ.close(); };
    return { k, ports, cdp, other, pidFile, L, lg, premise, st, ready: !!ready, done };
  };
  const waitExit = async (L, ms) => { await Promise.race([L.done, sleep(ms)]); return L.code; };
  // P11b 好的不被挤走(先做)
  {
    const x = await mk('P11b');
    T('P11b 前提:就绪(日志有「重新接管」「中控接口:http://」)、没有「连接断了」、pid 文件是它自己的、/status 回 schema 1', '这一组的假调试口没让后台停在连着的状态(这一组不作数)', x.premise, { ready: x.ready, pid: read(x.pidFile), me: x.L.c.pid, st: x.st, log: x.lg().slice(-400) });
    fs.writeFileSync(x.pidFile, String(x.other.pid));
    await sleep(7000);
    T('P11b 好的不被挤走:连着、有状态口、一直在转,pid 文件换成别人的 7 秒:还活着,日志里没有「已被另一个闪购助手」', '去掉 if (gap <= 5000 && statusSrv.listening) return;(好的旧后台也被挤走)', x.L.code == null && !/已被另一个闪购助手/.test(x.lg()), { code: x.L.code, log: x.lg().slice(-300) });
    try { fs.writeFileSync(x.pidFile, String(x.L.c.pid)); } catch {}
    await x.done();
  }
  // P11a 卡过刚醒
  {
    const x = await mk('P11a');
    T('P11a 前提:就绪、没有「连接断了」、pid 文件是它自己的、/status 回 schema 1', '这一组的假调试口没让后台停在连着的状态(这一组不作数)', x.premise, { ready: x.ready, pid: read(x.pidFile), me: x.L.c.pid, st: x.st, log: x.lg().slice(-400) });
    process.kill(x.L.c.pid, 'SIGSTOP');
    fs.writeFileSync(x.pidFile, String(x.other.pid));
    await sleep(6500);
    const t0 = Date.now();
    process.kill(x.L.c.pid, 'SIGCONT');
    const code = await waitExit(x.L, 5000);
    const dt = Date.now() - t0, lg = x.lg();
    T('P11a 卡过刚醒:停住 6.5 秒、pid 文件换成别人的,醒来 5 秒内退出码 0,日志有「已被另一个闪购助手(进程号 …)接手」,没有「接手了,这个退出」(重连里的那一道)和「连接断了」,pid 文件还是别人的', '那一行改成 if (true) return;、或去掉 isLauncher 的判断(SF31、SF35)',
      code === 0 && dt < 5500 && new RegExp(`已被另一个闪购助手\\(进程号 ${x.other.pid}\\)接手`).test(lg) && !/接手了,这个退出/.test(lg) && !/连接断了/.test(lg) && read(x.pidFile) === String(x.other.pid), { code, dt, pid: read(x.pidFile), other: x.other.pid, log: lg.slice(-400) });
    await x.done();
  }
  // P11c 没有状态口
  {
    const x = await mk('P11c', { busyStatus: true });
    T('P11c 前提:状态口被别人占着(FSA_TEST_BUSY_MS=60000),后台连上了专用 Chrome:就绪、没有「连接断了」、pid 文件是它自己的', '这一组的假调试口没让后台停在连着的状态(这一组不作数)', x.premise, { ready: x.ready, pid: read(x.pidFile), me: x.L.c.pid, log: x.lg().slice(-400) });
    fs.writeFileSync(x.pidFile, String(x.other.pid));
    const t0 = Date.now();
    const code = await waitExit(x.L, 5000);
    const dt = Date.now() - t0, lg = x.lg();
    T('P11c 没有状态口:pid 文件换成别人的,5 秒内退出码 0,日志有「已被另一个闪购助手(进程号 …)接手」,pid 文件没被动', '那一行改成 if (true) return;、或去掉 statusSrv.listening 的判断(SF31、SF35)',
      code === 0 && dt < 5500 && new RegExp(`已被另一个闪购助手\\(进程号 ${x.other.pid}\\)接手`).test(lg) && read(x.pidFile) === String(x.other.pid), { code, dt, pid: read(x.pidFile), other: x.other.pid, log: lg.slice(-400) });
    await x.done();
  }
  // P11d 没有状态口本身不退(对照)
  {
    const x = await mk('P11d', { busyStatus: true });
    T('P11d 前提:同 P11c', '这一组的假调试口没让后台停在连着的状态(这一组不作数)', x.premise, { ready: x.ready, pid: read(x.pidFile), me: x.L.c.pid, log: x.lg().slice(-400) });
    await sleep(7000);
    T('P11d 没有状态口本身不退(对照):pid 文件还是自己的,7 秒后还活着,日志里没有「已被另一个闪购助手」', '没有状态口就无条件退出', x.L.code == null && read(x.pidFile) === String(x.L.c.pid) && !/已被另一个闪购助手/.test(x.lg()), { code: x.L.code, log: x.lg().slice(-300) });
    await x.done();
  }
});

// ───── 收尾 ─────
for (const c of procs) { try { if (c.exitCode == null && c.signalCode == null) c.kill('SIGKILL'); } catch {} }
const bad = results.filter(r => !r.ok);
const byGroup = {};
for (const r of results) { (byGroup[r.group] ||= { n: 0, ok: 0 }); byGroup[r.group].n++; if (r.ok) byGroup[r.group].ok++; }
console.log('\n═══ 汇总 ═══');
for (const [g, v] of Object.entries(byGroup)) console.log(`${g}: ${v.ok}/${v.n}`);
console.log(`合计 ${results.length - bad.length}/${results.length}${bad.length ? `,失败 ${bad.length} 条` : ''}`);
process.exit(bad.length ? 1 : 0);
