#!/usr/bin/env node
// 闪购助手「各存各的登录」(1a:账号的文件、端口防线、不接管别的账号的 Chrome、日志前缀;1b:选账号的框、读 ⌥、加账号、起子进程)的测试。一律不开浏览器。
//
// 组:S0 静态(读源码)、G 配置检查、S1 单账号和没改的 launcher 一样(含前台启动读键)、S2 --slot=s2 的文件和日志前缀、S2g 已停止的记录 last-stop.json 跟账号走(读的那一头,0.11.8 起)、
//     S3 不接管别的账号的 Chrome(用假的调试口)、S4 选账号的框、S5 加账号、S6 同传拉起的路(没有 --slot、有两个账号)、S7 测试模式下新代码默认全关、
//     S8 全目录搜账号名(要放在最后,会扫整个 --work 目录)。
// 弹框和读键一律用测试自己写的假 osascript(FSA_TEST_OSASCRIPT 指它,它把每次被怎么调用记进文件、按环境变量里的答案回话);系统的 osascript 一次都不会被调用。
//
// 怎么保证安全:
//   - 每次起 launcher 都是 FSA_TEST=1 + 十一个隔离变量 + 假 HOME + 随机端口(20000–40000,guardPort 拒 9333–9338)+ 临时目录;
//     不设 FSA_TEST 的只有「配置检查就退出 2」的那几条(G 组),不会走到连接 Chrome 那一步。
//   - FSA_CHROME 要么指到不存在的 .app(launcher 因为没有 Chrome 退出),要么指到一个存在的空目录 + FSA_TEST_COLD=1(launcher 只是等,不真的开)。
//   - 不起 Chrome、不调系统 osascript(launcher 在测试模式下本来就不调)。只结束自己 spawn 出来的进程(按进程号)。
//   - 账号名只用「账号甲」「账号乙」。
//
// 用法:node tests/flash_helper/slots.flashcheck.mjs [--work <目录>] [--only S0,G,S1,S2,S2g,S3,S4,S5,S6,S7,S8] [--base <没改的 launcher.mjs>]
//   --base 没给:S1 和 S0 里要对照没改版本的那几条不跑(不写成通过)。
// 退出码:全部通过 0,有失败 1。

import { spawn, spawnSync } from 'node:child_process';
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
// 0.30.0 改名时加的:--base 是冻住的老后台,名字还是旧的;只套在老后台(--base)一侧的日志和通知上,新一侧一个字不动。以后 --base 换成 0.30.0 以后的版本时这张表可以删。
const RENAME_TABLE = [
  ['zh|闪购助手|', 'zh|闪购|'],
  ['en|Flash Sale Helper|', 'en|LiveCueDesk|'],
  ['这台电脑以前用过闪购助手,', '这台电脑以前用过闪购,'],
  // 通知改成三段(标题说事、副标题标来源、正文说怎么办):老后台的一整条 → 新的标题|副标题|正文
  ['zh|闪购|出错:找不到脚本文件:/nonexistent/none.user.js', 'zh|无法打开闪购助手|闪购助手|程序文件不完整。重新下载 LiveCueDesk。'],
  ['zh|闪购|出错:没有找到 Google Chrome(应在 /Applications/Google Chrome.app)', 'zh|未找到 Google Chrome|闪购助手|将 Google Chrome 安装到「应用程序」文件夹后重试。'],
  ['en|LiveCueDesk|Error: Google Chrome not found (it should be in /Applications/Google Chrome.app)', 'en|Google Chrome not found|Flash Sale Helper|Install Google Chrome in the Applications folder, then try again.'],
];
const unrename = t => RENAME_TABLE.reduce((x, [o, n]) => x.split(o).join(n), t);
const unrenameBase = r => ({ ...r, log: r.log.map(unrename), notify: r.notify.map(unrename) });
const SCRIPT = path.join(FLASH, 'tiktok-flash-sale-autoroll.user.js');   // 只被读(注入用的脚本);launcher 在这些测试里不会真去注入
const WORK = path.resolve(opts.work || fs.mkdtempSync(path.join(os.tmpdir(), 'fsa-slots-test-')));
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
const info = (...a) => console.log('      ', ...a);
async function run(name, fn) {
  if (ONLY && !ONLY.has(name)) return;
  group = name;
  console.log(`\n═══ ${name} ═══`);
  try { await fn(); } catch (e) { check('组里没有意外出错', false, String((e && e.stack) || e)); }
}

// ───── 工具 ─────
const rand = () => 20000 + Math.floor(Math.random() * 15000);
const twoPorts = () => { const a = rand(); return [guardPort(a), guardPort(a + 1), guardPort(a + 2)]; };
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const exists = f => fs.existsSync(f);
const lines = f => (read(f) || '').split('\n').filter(Boolean);
const mode = f => (fs.statSync(f).mode & 0o777).toString(8);
const aliveP = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const stripTime = l => { const i = l.indexOf('  '); return i < 0 ? l : l.slice(i + 2); };   // 运行日志每行 `时间  内容`
const walk = (d, rel = '') => {   // 目录里所有文件的相对路径(不含目录本身)
  const out = [];
  let ents = [];
  try { ents = fs.readdirSync(path.join(d, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of ents) { const r = path.join(rel, e.name); if (e.isDirectory()) { out.push(r + '/'); out.push(...walk(d, r)); } else out.push(r); }
  return out.sort();
};
const LIVE = 'http://127.0.0.1:20001/live/dashboard';
const MATCH = '^http://127\\.0\\.0\\.1:\\d+/live/';
const MIN_SCRIPT = path.join(WORK, 'min.user.js');
fs.writeFileSync(MIN_SCRIPT, "// 测试用的最小页面脚本(只被读)\nconst VERSION = '0.0.0';\n");
const procs = [];   // 自己起的子进程,最后按进程号结束
const track = c => { procs.push(c); return c; };

// 一个测试用例的目录布局:<C>/home(假 HOME)、<C>/root(账号目录 = SUPPORT)、<C>/decoy(账号功能开着时那六个 FSA_* 路径变量指到这里:应该一个文件都不会出现)
function mkCase(name) {
  const C = path.join(WORK, name);
  fs.rmSync(C, { recursive: true, force: true });
  for (const d of ['home', 'root', 'decoy']) fs.mkdirSync(path.join(C, d), { recursive: true });
  fs.mkdirSync(path.join(C, 'home', 'Library', 'Logs'), { recursive: true });
  return { C, home: path.join(C, 'home'), root: path.join(C, 'root'), decoy: path.join(C, 'decoy'), log: path.join(C, 'launcher.log'), notify: path.join(C, 'notify.log') };
}
// plain = true:没有账号开关,六个路径变量指到 root 里和账号功能「main」一样的位置(给没改的 launcher 对照用)
function envFor(k, { ports, plain = false, slots = false, chrome, cold = false, script = MIN_SCRIPT, extra = {} }) {
  const [p1, p2, p3] = ports;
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
  return { ...e, ...extra };
}
function writeSlots(root, obj) { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, 'slots.json'), typeof obj === 'string' ? obj : JSON.stringify(obj) + '\n', { mode: 0o600 }); }
const TWO = { v: 1, slots: [{ id: 'main', n: '账号甲' }, { id: 's2', n: '账号乙' }], last: 's2' };
// 跑一次 launcher,等它自己退出(最多 ms)。返回退出码、标准输出、运行日志、通知
async function runOnce(launcher, env, args = [], ms = 20000) {
  const c = track(spawn(NODE, [launcher, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }));
  let out = '', err = '';
  c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; });
  const code = await Promise.race([new Promise(r => c.on('exit', (cd, sg) => r(cd == null ? `signal:${sg}` : cd))), sleep(ms).then(() => 'timeout')]);
  if (code === 'timeout') { try { c.kill('SIGKILL'); } catch {} }
  return { code, out, err };
}
// 起一个 launcher 不等它退出(要它一直停在「等 Chrome」)。返回 { c, exited(),stop() }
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
// ───── 假 osascript(1b)─────
// 一个 node 脚本:把每次被怎么调用({kind, argv, params})追加进 FAKE_OSA_LOG,按环境变量回话。kind:key(-l JavaScript 读键)、choose(选账号)、name(起名)、note(只有「好」的框)。
//   FAKE_OSA_KEY:0 / 1 / FAIL(退出码 1)/ SLOW(睡 5 秒)/ JUNK(输出别的);
//   FAKE_OSA_CHOOSE:数字 n(选第 n 行)/ ADD(最后一行)/ CANCEL(输出 CANCEL)/ SLEEP(睡 60 秒)/ FAIL(退出码 1);
//   FAKE_OSA_DROP=SLOTS:选账号框答话之前先把 slots.json 删掉(S4g 用:让子进程一定以退出码 2 退出);
//   FAKE_OSA_NAME:JSON 字符串(起名框输入的内容);FAKE_OSA_NAME_CANCEL=1 退出码 1(点取消);没设的答案 = 退出码 1。
// 它自己是 node 脚本(睡着时 SIGKILL 就能结束它,不留孙进程)
const FAKE_OSA = path.join(WORK, 'fake-osascript.cjs');
fs.writeFileSync(FAKE_OSA, `#!${process.execPath}
const fs = require('fs');
const argv = process.argv.slice(2);
const i = argv.indexOf('--');
const params = i >= 0 ? argv.slice(i + 1) : [];
const script = argv.filter((a, j) => argv[j - 1] === '-e').join('\\n');
const kind = argv[0] === '-l' ? 'key' : /choose from list/.test(script) ? 'choose' : /default answer/.test(script) ? 'name' : /giving up after/.test(script) ? 'note' : 'other';
if (process.env.FAKE_OSA_LOG) fs.appendFileSync(process.env.FAKE_OSA_LOG, JSON.stringify({ kind, argv, params }) + '\\n');
const E = process.env, out = x => { process.stdout.write(String(x) + '\\n'); process.exit(0); };
if (kind === 'key') { const v = E.FAKE_OSA_KEY; if (v === 'FAIL' || v == null) process.exit(1); if (v === 'SLOW') setTimeout(() => out('0'), 5000); else if (v === 'JUNK') out('maybe'); else out(v); }
else if (kind === 'choose') { if (E.FAKE_OSA_DROP === 'SLOTS') { try { fs.unlinkSync(E.FSA_TEST_SLOTS + '/slots.json'); } catch {} } const v = E.FAKE_OSA_CHOOSE, rows = params.slice(5); if (v == null || v === 'FAIL') process.exit(1); if (v === 'CANCEL') out('CANCEL'); else if (v === 'SLEEP') setTimeout(() => out(rows[0]), 60000); else if (v === 'ADD') out(rows[rows.length - 1]); else out(rows[Number(v) - 1]); }
else if (kind === 'name') { if (E.FAKE_OSA_NAME_CANCEL === '1' || E.FAKE_OSA_NAME == null) process.exit(1); out(JSON.parse(E.FAKE_OSA_NAME)); }
else if (kind === 'note') out('OK');
else process.exit(1);
`, { mode: 0o755 });
fs.chmodSync(FAKE_OSA, 0o755);
// 前台启动 + 假 osascript 的环境(FSA_TEST_FRONT=1 算前台;answers 是 FAKE_OSA_* 的答案)
const osaEnv = (k, answers = {}, { front = true } = {}) => ({ ...(front ? { FSA_TEST_FRONT: '1' } : {}), FSA_TEST_OSASCRIPT: FAKE_OSA, FAKE_OSA_LOG: path.join(k.C, 'osa.log'), ...answers });
const osaCalls = k => lines(path.join(k.C, 'osa.log')).map(l => JSON.parse(l));
const coldChromeOf = ck => { const d = path.join(ck.C, 'fake-chrome.app'); fs.mkdirSync(d, { recursive: true }); return d; };
// 前台入口进程起出来的子进程:按它写的 pid 文件认(杀之前用 ps 确认命令行里有 --slot=、launcher.mjs 和这次测试用的 launcher 的完整路径 LAUNCHER;真的后台跑的是别的路径),只结束它自己
async function reapChild(k, p1, expectSlot) {
  const pidf = path.join(k.root, `launcher-${p1}.pid`);
  const pid = Number(read(pidf) || 0);
  if (!pid) return { pid: 0, cmd: '' };
  const cmd = spawnSync('/bin/ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  if (/launcher\.mjs/.test(cmd) && /--slot=/.test(cmd) && cmd.includes(LAUNCHER)) { try { process.kill(pid, 'SIGTERM'); } catch {} await waitFor(() => !aliveP(pid), 5000); if (aliveP(pid)) { try { process.kill(pid, 'SIGKILL'); } catch {} } }
  return { pid, cmd };
}
const sleeper = (extraArgs = []) => track(spawn(NODE, ['-e', 'setTimeout(() => {}, 120000)', ...extraArgs], { stdio: 'ignore' }));

// ═════════════ S0. 静态(读源码)═════════════
await run('S0', async () => {
  const src = fs.readFileSync(LAUNCHER, 'utf8');
  const bsrc = BASE ? fs.readFileSync(BASE, 'utf8') : null;
  const a = src.indexOf('// ── 账号(顶层,纯函数)开始 ──'), b = src.indexOf('// ── 账号(顶层,纯函数)结束 ──');
  check('S0a 账号那一段(顶层纯函数)有标记', a > 0 && b > a);
  const seg = src.slice(a, b).split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');   // 注释行不算
  const banned = ['LANG', 'notify(', 'log(', 'cmdOf', 'pidAlive', 'isLauncher', 'lockedChromePid', 'errorWith'];
  check('S0a 这一段里没有用后面才定义的东西(LANG、notify、log、cmdOf、pidAlive、isLauncher、lockedChromePid、errorWith)', banned.every(w => !seg.includes(w)), banned.filter(w => seg.includes(w)));
  const cnt = (s, w) => s.split(w).length - 1;
  check('S0b 没有 pkill、killall、lsof、pgrep', ['pkill', 'killall', 'lsof', 'pgrep'].every(w => !src.includes(w)));
  check('S0b 开 Chrome 的 /usr/bin/open 只出现一次', cnt(src, "'/usr/bin/open'") === 1, cnt(src, "'/usr/bin/open'"));
  check('S0c 没有 --mute-audio、Access-Control-Allow', !src.includes('--mute-audio') && !src.includes('Access-Control-Allow'));
  if (bsrc) {
    check('S0b .kill( 的次数和没改的一样(1a 不新增杀进程的代码)', cnt(src, '.kill(') === cnt(bsrc, '.kill('), [cnt(src, '.kill('), cnt(bsrc, '.kill(')]);
    check('S0b spawn( 只比没改的多一处(launchChild 起带 --slot 的子进程)', cnt(src, 'spawn(') === cnt(bsrc, 'spawn(') + 1, [cnt(src, 'spawn('), cnt(bsrc, 'spawn(')]);
    check("S0b 通知用的 spawn('osascript' 和没改的一样(还是只有一处)", cnt(src, "spawn('osascript'") === cnt(bsrc, "spawn('osascript'") && cnt(bsrc, "spawn('osascript'") === 1);
    check('S0b execFileSync 的次数和没改的一样', cnt(src, 'execFileSync(') === cnt(bsrc, 'execFileSync('));
    check('S0b spawnSync( 只有 runOsa 一处(没改的没有)', cnt(src, 'spawnSync(') === 1 && cnt(bsrc, 'spawnSync(') === 0, [cnt(src, 'spawnSync('), cnt(bsrc, 'spawnSync(')]);
    // launcher.test.mjs 用 new RegExp('const X = (.+?);') 取第一处:这几处要和没改的一字不差
    let same = true; const diffs = [];
    for (const n of ['LOGIN', 'REAL_MATCH', 'REAL_START_SITE', 'REAL_START_URL']) {
      const f = s => new RegExp(`const ${n} = (.+?);`).exec(s)?.[0];
      if (f(src) !== f(bsrc) || !f(src)) { same = false; diffs.push(n); }
    }
    for (const re of [/let START_URL = process\.env\.FSA_URL \|\| REAL_START_URL;/, /const realHostOk = \(?u => \{.+?catch \{ return false; \} \};?/, /const appleLanguagesFirst = [^\n]*/]) {
      if (re.exec(src)?.[0] !== re.exec(bsrc)?.[0] || !re.exec(src)) { same = false; diffs.push(String(re)); }
    }
    check('S0d launcher.test.mjs 用正则抠的几处(LOGIN、REAL_*、START_URL、realHostOk、appleLanguagesFirst)和没改的一字不差', same, diffs);
  } else info('没给 --base:S0b(.kill/spawn/osascript 次数)、S0d(正则抠的几处)没跑');
  // S0f 系统的 osascript 只有一处引用,而且测试模式下是 null(只认假的)
  check("S0f '/usr/bin/osascript' 只出现一次,在 const OSA = TEST ? (FSA_TEST_OSASCRIPT || null) : '/usr/bin/osascript'; 里(测试模式没给假的就是 null,runOsa 遇到 null 不调用)", cnt(src, "'/usr/bin/osascript'") === 1 && /const OSA = TEST \? \(process\.env\.FSA_TEST_OSASCRIPT \|\| null\) : '\/usr\/bin\/osascript';/.test(src) && /function runOsa\(args, ms\) \{[^\n]*\n  if \(!OSA\) \{[^\n]*return \{ ok: false/.test(src));
  check('S0f 通知那处 spawn(osascript) 前面有 if (TEST) { … return; }(测试模式不弹)', /if \(TEST\) \{\n[^\n]*NOTIFY_FILE[^\n]*\n    return;\n  \}\n  try \{ spawn\('osascript'/.test(src));
  check('S0f 没有 PATH 上的 osascript 调用(除了通知那一处)和别的 spawnSync/execFileSync 去调 osascript', !/(spawnSync|execFileSync)\('osascript'/.test(src) && cnt(src, "'osascript'") === 1);
  check('S0f main() 里:--add-account 和前台入口都在「找脚本文件」之前、loadLang 之后(那时还没写 pid、没开状态口、没建登录文件夹)', (() => { const m = src.indexOf('async function main()'); const a1 = src.indexOf('LANG = loadLang();', m), a2 = src.indexOf('if (ADD_ONLY) await addAccountOnly();', m), a3 = src.indexOf('if (FRONT) await frontDoor();', m), a4 = src.indexOf('fs.existsSync(SCRIPT_FILE)', m), a5 = src.indexOf('fs.writeFileSync(PIDFILE', m); return m > 0 && a1 > m && a2 > a1 && a3 > a2 && a4 > a3 && a5 > a4; })());
  check('S0f FRONT 只有 SLOTS_ON 时才可能为真、测试开关只在 TEST 下认', /const FRONT = SLOTS_ON && isFrontLaunch\(HERE, process\.argv, TEST && process\.env\.FSA_TEST_FRONT === '1'\);/.test(src));
  // S0e isFrontLaunch(裁决要求写成一行,能用正则取出来跑样例)
  {
    const m = /^const isFrontLaunch = .+;$/m.exec(src);
    const fn = m ? new Function(m[0] + '; return isFrontLaunch;')() : null;
    check('S0e isFrontLaunch 是单独一行', !!fn);
    if (fn) {
      const A = ['node', 'launcher.mjs'];
      const cases = [
        ['.app 里(/Applications)', '/Applications/Flash Sale Helper.app/Contents/Resources', A, false, true],
        ['.app 里(~/Applications)', '/Users/x/Applications/Flash Sale Helper.app/Contents/Resources', A, false, true],
        ['老名字的 .app', '/Applications/闪购助手.app/Contents/Resources', A, false, true],
        ['同传拉起的 flash 目录', '/Users/x/Applications/tlt.noindex/tiktok-live-translator/flash', A, false, false],
        ['开发时的 app 目录', '/Users/x/Desktop/闪购助手/app', A, false, false],
        ['scratchpad 目录', '/tmp/scratch/work/new/app', A, false, false],
        ['.app 路径只是前缀(Resources 后面还有东西)', '/Applications/X.app/Contents/Resources/sub', A, false, false],
        ['.app 里但带 --slot=s2', '/Applications/X.app/Contents/Resources', [...A, '--slot=s2'], false, false],
        ['.app 里但带 --slot(没有值)', '/Applications/X.app/Contents/Resources', [...A, '--slot'], false, false],
        ['.app 里但带 --add-account', '/Applications/X.app/Contents/Resources', [...A, '--add-account'], false, false],
        ['.app 里但带 --check-config', '/Applications/X.app/Contents/Resources', [...A, '--check-config'], false, false],
        ['forced 且没有 --slot', '/tmp/scratch/app', A, true, true],
        ['forced 带 --slot=s2', '/tmp/scratch/app', [...A, '--slot=s2'], true, false],
        ['forced 带 --add-account', '/tmp/scratch/app', [...A, '--add-account'], true, false],
      ];
      for (const [n, here, argv, forced, want] of cases) check(`S0e isFrontLaunch:${n} → ${want}`, fn(here, argv, forced) === want);
    }
    // cleanName
    const cm = /function cleanName\(s, fallback\) \{[\s\S]*?\n\}/.exec(src);
    const cn = cm ? new Function(cm[0] + '; return cleanName;')() : null;
    check('S0e cleanName 能取出来', !!cn);
    if (cn) {
      const t = (n, input, want) => check(`S0e cleanName:${n}`, cn(input, 'FB') === want, cn(input, 'FB'));
      t('引号、逗号、反斜杠去掉,换行变空格', '账号"丙,x\\\ny', '账号丙x y');
      t('控制字符和 U+2028 变空格后合并', 'a\u0000\u0007b\u2028c\t\td', 'a b c d');
      t('各种引号和反引号去掉', '“a”‘b’`c`\'d\'', 'abcd');
      t('全角逗号去掉', 'a，b', 'ab');
      t('首尾空白去掉、中间合成一个', '   a    b   ', 'a b');
      t('最多 20 个字', '一二三四五六七八九十一二三四五六七八九十甲乙丙', '一二三四五六七八九十一二三四五六七八九十');
      t('按字(code point)算:25 个 emoji 留 20 个', '😀'.repeat(25), '😀'.repeat(20));
      t('清洗完是空的 → fallback', ',,"\'\\ \n', 'FB');
      t('空串 → fallback', '', 'FB');
      t('不是字符串(null)→ fallback', null, 'FB');
      t('截到 20 个字以后末尾是空格要再去掉', 'a'.repeat(19) + ' bcd', 'a'.repeat(19));
    }
  }
  // S0g 非 main 账号的 click.log、click-log-state.json 位置(要连上 Chrome 才会写,不开浏览器的测试摸不到,所以逐字盯源码;闸空后 flash-launch-harness.mjs --slots-root --slot s2 再真验一次)
  check("S0g CLICK_LOG 的默认位置逐字是 path.join(SLOT.dir, 'click.log')(跟账号走,不是 SUPPORT)", src.includes("const CLICK_LOG = (!SLOT_ROOT && process.env.FSA_CLICK_LOG) || path.join(SLOT.dir, 'click.log');"));
  check('S0g CLICK_STATE_FILE 逐字是 path.join(STATE_DIR, CLICK_STATE_NAME)(STATE_DIR 跟账号走)', src.includes('const CLICK_STATE_FILE = path.join(STATE_DIR, CLICK_STATE_NAME);') && src.includes('SLOT.dir;') && /const STATE_DIR = [^\n]*: SLOT\.dir;/.test(src));
  check('S0g 源码里没有别的写 click.log / click-log-state 的位置(path.join(SUPPORT, …click…) 不存在)', !/path\.join\(SUPPORT,\s*[^)]*click/i.test(src));
  check('S0e 新代码只在清单有两个以上账号时才查保险(foreignChrome 以 MULTI 开头)', /const foreignChrome = \(\) => MULTI && /.test(src));
  check('S0e launcher 里没有会读 slots.json 以外的账号文件名字(名字只存在 slots.json:log 里不写 .n)', !/log\([^)]*\.n\b/.test(src.slice(a)) && !/\$\{[^}]*\.n\}/.test(src.slice(src.indexOf('async function refuseForeign'), src.indexOf('async function refuseForeign') + 600)));
});

// ═════════════ G. 配置检查(假 HOME,一律在配置检查那一步就退出,什么都不起)═════════════
await run('G', async () => {
  const k = mkCase('G');
  const fakeSupport = path.join(k.home, 'Library', 'Application Support', 'FlashSaleHelper');
  fs.mkdirSync(fakeSupport, { recursive: true });
  fs.mkdirSync(path.join(k.home, 'Library', 'Application Support', 'Google', 'Chrome'), { recursive: true });
  try { fs.symlinkSync(fakeSupport, path.join(k.C, 'sneaky')); } catch {}
  const [p1, p2, p3] = twoPorts();
  const good = envFor(k, { ports: [p1, p2, p3], script: path.join(k.C, 'no-such-script.user.js') });
  const go = (env, args = []) => spawnSync(NODE, [LAUNCHER, ...args], { env, encoding: 'utf8', timeout: 15000, cwd: k.C });
  const rej = (name, env, re, args) => { const r = go(env, args); check(`拒绝:${name}`, r.status === 2 && re.test(r.stderr), { status: r.status, stderr: (r.stderr || '').slice(0, 300) }); };
  // G1 / G2 新端口
  for (const n of [9335, 9336, 9337, 9338]) {
    rej(`FSA_PORT=${n}`, { ...good, FSA_PORT: String(n) }, new RegExp(`FSA_PORT=${n} 是正式运行用的端口`));
    rej(`FSA_STATUS_PORT=${n}`, { ...good, FSA_STATUS_PORT: String(n) }, new RegExp(`FSA_STATUS_PORT=${n} 是正式运行用的端口`));
  }
  rej('FSA_URL 指到 9338', { ...good, FSA_URL: 'http://127.0.0.1:9338/x' }, /端口是正式运行用的/);
  rej('FSA_URL 指到 9335', { ...good, FSA_URL: 'http://localhost:9335/live/x' }, /端口是正式运行用的/);
  rej('FSA_FALLBACK_URL 指到 9336', { ...good, FSA_FALLBACK_URL: 'http://127.0.0.1:9336/' }, /FSA_FALLBACK_URL=.*端口是正式运行用的/);
  // 原来的两个还在
  rej('FSA_PORT=9333(原有)', { ...good, FSA_PORT: '9333' }, /FSA_PORT=9333 是正式运行用的端口/);
  rej('FSA_STATUS_PORT=9334(原有)', { ...good, FSA_STATUS_PORT: '9334' }, /FSA_STATUS_PORT=9334 是正式运行用的端口/);
  // G3 正式模式(不设 FSA_TEST)设了 FSA_TEST_SLOTS:被拒、什么都没建
  // 兜底:正式模式的 launcher 本来在配置检查就被拒、退出 2。万一那几行以后被改坏,launcher 会按正式运行起来去开真的 Chrome(open -n -a),
  // 所以给它一个不存在的浏览器路径(正式模式也认 FSA_CHROME),到「没有找到 Google Chrome」就停,开不出任何浏览器。路径不在 k.C 里,不影响「什么都没建」的前后对比
  const prod = { PATH: process.env.PATH, HOME: k.home, TMPDIR: process.env.TMPDIR || '/tmp', FSA_CHROME: '/nonexistent-fsa-test-chrome/Google Chrome.app' };
  const before = walk(k.C);
  rej('正式模式设了 FSA_TEST_SLOTS(只设了它)', { ...prod, FSA_TEST_SLOTS: k.root }, /没设 FSA_TEST=1/);
  const r = go({ ...prod, FSA_TEST_SLOTS: k.root });
  check('正式模式设了 FSA_TEST_SLOTS:提示里点出这个名字', /FSA_TEST_SLOTS/.test(r.stderr), r.stderr);
  const r2 = go({ ...prod, FSA_TEST_SLOTS: k.root, FSA_PORT: String(p1) });
  check('正式模式同时设了 FSA_PORT 和 FSA_TEST_SLOTS:两个名字都点出', /FSA_PORT/.test(r2.stderr) && /FSA_TEST_SLOTS/.test(r2.stderr) && r2.status === 2, r2.stderr);
  for (const name of ['FSA_TEST_FRONT', 'FSA_TEST_OSASCRIPT']) {
    const rr = go({ ...prod, [name]: name === 'FSA_TEST_FRONT' ? '1' : FAKE_OSA });
    check(`正式模式设了 ${name}:退出 2,提示里有「没设 FSA_TEST=1」和这个名字`, rr.status === 2 && /没设 FSA_TEST=1/.test(rr.stderr) && rr.stderr.includes(name), { status: rr.status, err: rr.stderr });
  }
  check('被拒时什么都没建(假 HOME 之外的目录、root)', JSON.stringify(walk(k.C)) === JSON.stringify(before), walk(k.C));
  // G4 路径
  rej('FSA_TEST_SLOTS 在(假)真配置目录里', { ...good, FSA_TEST_SLOTS: path.join(fakeSupport, 'x') }, /FSA_TEST_SLOTS=.*真的配置目录/);
  rej('FSA_TEST_SLOTS 就是(假)真配置目录', { ...good, FSA_TEST_SLOTS: fakeSupport }, /FSA_TEST_SLOTS=.*真的配置目录/);
  rej('FSA_TEST_SLOTS 经符号链接进真配置目录', { ...good, FSA_TEST_SLOTS: path.join(k.C, 'sneaky', 'x') }, /FSA_TEST_SLOTS=.*真的配置目录/);
  rej('FSA_TEST_SLOTS 在 Chrome 的配置里', { ...good, FSA_TEST_SLOTS: path.join(k.home, 'Library', 'Application Support', 'Google', 'Chrome', 'x') }, /FSA_TEST_SLOTS=.*真的配置目录/);
  rej('FSA_TEST_SLOTS=/', { ...good, FSA_TEST_SLOTS: '/' }, /FSA_TEST_SLOTS=\/ 指到了真的配置目录/);
  rej('FSA_TEST_SLOTS 是相对路径', { ...good, FSA_TEST_SLOTS: 'relative/dir' }, /FSA_TEST_SLOTS=relative\/dir 必须是绝对路径/);
  rej('FSA_TEST_SLOTS 是真运行日志目录里的', { ...good, FSA_TEST_SLOTS: path.join(k.home, 'Library', 'Logs', 'FlashSaleHelper-slots') }, /FSA_TEST_SLOTS=.*真的运行日志/);
  rej('FSA_TEST_OSASCRIPT 在(假)真配置目录里', { ...good, FSA_TEST_OSASCRIPT: path.join(fakeSupport, 'osa') }, /FSA_TEST_OSASCRIPT=.*真的配置目录/);
  rej('FSA_TEST_OSASCRIPT 是相对路径', { ...good, FSA_TEST_OSASCRIPT: 'rel/osa' }, /FSA_TEST_OSASCRIPT=rel\/osa 必须是绝对路径/);
  rej('FSA_TEST_OSASCRIPT 经符号链接进真配置目录', { ...good, FSA_TEST_OSASCRIPT: path.join(k.C, 'sneaky', 'osa') }, /FSA_TEST_OSASCRIPT=.*真的配置目录/);
  // 设了 FSA_TEST_SLOTS 也不能少那十一个
  rej('设了 FSA_TEST_SLOTS 但缺 FSA_LOG', { ...envFor(k, { ports: [p1, p2, p3], slots: true }), FSA_LOG: undefined }, /缺:FSA_LOG/);
  // G5 --check-config
  const goodSlots = envFor(k, { ports: [p1, p2, p3], slots: true });
  const cc = go(goodSlots, ['--check-config']);
  check('--check-config(带 FSA_TEST_SLOTS,配置都对):退出 0,什么都没建', cc.status === 0 && JSON.stringify(walk(k.C)) === JSON.stringify(before), { status: cc.status, err: cc.stderr, now: walk(k.C) });
  const cc2 = go(goodSlots, ['--check-config', '--slot=s2']);
  check('--check-config 后面跟 --slot=s2:不当成账号,照样退出 0,没有建东西', cc2.status === 0 && !exists(path.join(k.root, 'slots')) && !exists(k.log), { status: cc2.status, err: cc2.stderr });
  const cc5 = go({ ...goodSlots, FSA_TEST_FRONT: '1', FSA_TEST_OSASCRIPT: FAKE_OSA }, ['--check-config']);
  check('--check-config(带 FSA_TEST_FRONT、FSA_TEST_OSASCRIPT):退出 0,什么都没建,假 osascript 没被调用', cc5.status === 0 && JSON.stringify(walk(k.C)) === JSON.stringify(before), { status: cc5.status, err: cc5.stderr, now: walk(k.C) });
  const cc3 = go({ ...goodSlots, FSA_TEST_SLOTS: path.join(fakeSupport, 'x') }, ['--check-config']);
  check('--check-config:FSA_TEST_SLOTS 指到真配置目录里 → 退出 2', cc3.status === 2 && /FSA_TEST_SLOTS=.*真的配置目录/.test(cc3.stderr), { status: cc3.status, err: cc3.stderr });
  const cc4 = go({ ...prod, FSA_TEST_SLOTS: k.root }, ['--check-config']);
  check('--check-config:正式模式本来就不许(退出 2),带 FSA_TEST_SLOTS 也一样', cc4.status === 2, { status: cc4.status, err: cc4.stderr });
  check('--slot=s2 放在第一个参数的位置不会被当成 --check-config(源码里 CHECK_ONLY 还是只看 argv[2] === \'--check-config\')', /const CHECK_ONLY = process\.argv\[2\] === '--check-config';/.test(fs.readFileSync(LAUNCHER, 'utf8')));
  // 对照:配置都对,脚本不存在 → 在 main() 里因为找不到脚本退出 1(早于任何端口和 Chrome)
  const ok = go(good);
  check('对照:配置都对时通过检查(这里因为故意不给脚本才退出)', ok.status === 1 && /找不到脚本文件/.test(ok.stdout + ok.stderr), { status: ok.status, out: (ok.stdout + ok.stderr).slice(0, 200) });
  const ok2 = go(goodSlots.FSA_SCRIPT ? { ...goodSlots, FSA_SCRIPT: path.join(k.C, 'no-such-script.user.js') } : goodSlots);
  check('对照:带 FSA_TEST_SLOTS(没有 slots.json)也一样因为找不到脚本退出 1', ok2.status === 1 && /找不到脚本文件/.test(ok2.stdout + ok2.stderr), { status: ok2.status, out: (ok2.stdout + ok2.stderr).slice(0, 200) });
  // G4b 假 osascript 不许指到系统目录里的程序(符号链接解开以后再判断)。这里只测「配置检查被拒、退出 2」:launcher 在配置检查就退出了,
  // 不会走到弹框那一步,所以系统的 osascript 一次都不会被运行;这几个符号链接只是被 realpath 看一眼;放在 G 组最后,因为「不误拒」那几条会走到 main() 写日志,会影响上面「什么都没建」的前后对比
  {
    const LD = path.join(WORK, 'g-osa-links'); fs.mkdirSync(LD, { recursive: true });   // 符号链接放在 k.C 之外,免得影响下面「什么都没建」的前后对比
    const links = [['usr-bin', '/usr/bin/osascript'], ['bin', '/bin/ls'], ['system', '/System/Library/CoreServices/SystemVersion.plist'], ['usr-sbin', '/usr/sbin/ping']];
    for (const [n, target] of links) { try { fs.symlinkSync(target, path.join(LD, `sysosa-${n}`)); } catch {} }
    const re = /FSA_TEST_OSASCRIPT=.*指到了系统目录里的程序/;
    for (const [n, target] of links) if (exists(target)) rej(`FSA_TEST_OSASCRIPT 经符号链接指到 ${target}`, { ...good, FSA_TEST_OSASCRIPT: path.join(LD, `sysosa-${n}`) }, re);
    rej('FSA_TEST_OSASCRIPT 直接写 /usr/bin/osascript', { ...good, FSA_TEST_OSASCRIPT: '/usr/bin/osascript' }, re);
    rej('FSA_TEST_OSASCRIPT 写 /usr/bin/ 下不存在的文件(按写的路径判断)', { ...good, FSA_TEST_OSASCRIPT: '/usr/bin/no-such-fake-osa-xyz' }, re);
    rej('FSA_TEST_OSASCRIPT 写 /System/ 下不存在的文件', { ...good, FSA_TEST_OSASCRIPT: '/System/no-such-fake-osa-xyz' }, re);
    rej('FSA_TEST_OSASCRIPT 写 /sbin/ 下不存在的文件', { ...good, FSA_TEST_OSASCRIPT: '/sbin/no-such-fake-osa-xyz' }, re);
    rej('FSA_TEST_OSASCRIPT 写 /bin/ 下不存在的文件', { ...good, FSA_TEST_OSASCRIPT: '/bin/no-such-fake-osa-xyz' }, re);
    rej('FSA_TEST_OSASCRIPT 写 /usr/sbin/ 下不存在的文件', { ...good, FSA_TEST_OSASCRIPT: '/usr/sbin/no-such-fake-osa-xyz' }, re);
    rej('FSA_TEST_OSASCRIPT 大小写写法不同也算(/USR/BIN/…)', { ...good, FSA_TEST_OSASCRIPT: '/USR/BIN/no-such-fake-osa-xyz' }, re);
    const r1 = go({ ...good, FSA_TEST_OSASCRIPT: '/usr/bin/osascript' });
    check('被拒的提示点出变量名和原来写的路径', /FSA_TEST_OSASCRIPT=\/usr\/bin\/osascript /.test(r1.stderr), r1.stderr);
    // 不被误拒:放在别处的假 osascript(哪怕文件不存在)和指到别处的符号链接
    fs.symlinkSync(FAKE_OSA, path.join(LD, 'ok-link'));
    for (const [label, p] of [['放在测试目录里的假 osascript', FAKE_OSA], ['符号链接指到测试目录里的假 osascript', path.join(LD, 'ok-link')], ['/usr/bin 的名字只是前缀像(/usr/binx/…)', '/usr/binx/fake-osa']]) {
      const g = go({ ...good, FSA_TEST_OSASCRIPT: p });
      check(`不误拒:${label}`, g.status !== 2 && !/FSA_TEST_OSASCRIPT=/.test(g.stderr), { status: g.status, err: g.stderr });
    }
  }
});

// ═════════════ S1. 单账号:没改的 launcher 和改过的 launcher 跑同一个场景,日志、通知、退出码、建出来的文件一样 ═════════════
await run('S1', async () => {
  if (!BASE) { info('没给 --base:S1 没跑'); return; }
  const scenarios = [
    ['找不到脚本文件', { script: '/nonexistent/none.user.js' }, {}],
    ['没有 Google Chrome', {}, {}],
    ['英文语言(lang.json 是 en)', {}, { lang: 'en' }],
    ['新装 + 系统语言 en-US', {}, { sys: 'en-US', fresh: true }],
  ];
  const variants = [
    ['S1a 不设任何账号开关(账号功能全关)', 'off'],
    ['S1b 设了 FSA_TEST_SLOTS、没有 slots.json', 'slots-empty'],
    ['S1c 设了 FSA_TEST_SLOTS、slots.json 里只有 main', 'slots-main'],
    ['S1d 设了 FSA_TEST_SLOTS、没有 slots.json、--slot=main', 'slots-argmain'],
    ['S1e 前台启动(FSA_TEST_FRONT=1)、假 osascript 读键回 0、没有 slots.json', 'front-empty'],
    ['S1f 前台启动、假 osascript 读键回 0、slots.json 里只有 main', 'front-main'],
  ];
  for (const [vname, v] of variants) {
    for (const [sname, so, extra] of scenarios) {
      const ports = twoPorts();
      const res = {};
      let newCalls = null;
      for (const which of ['base', 'new']) {
        const k = mkCase(`S1-${v}-${sname.replace(/\W+/g, '_')}-${which}`);
        const plain = which === 'base' || v === 'off';
        if (extra.lang) fs.writeFileSync(path.join(k.root, 'lang.json'), JSON.stringify({ lang: extra.lang, at: 5 }) + '\n');
        if (!extra.fresh) { fs.mkdirSync(path.join(k.root, 'chrome-profile'), { recursive: true }); }   // 「用过的电脑」
        if (which === 'new' && (v === 'slots-main' || v === 'front-main')) writeSlots(k.root, { v: 1, slots: [{ id: 'main', n: '账号甲' }], last: 'main' });
        const env = envFor(k, { ports, plain, slots: which === 'new' && v !== 'off', script: so.script, extra: { ...(extra.sys ? { FSA_TEST_SYSLANG: extra.sys } : {}), ...(which === 'new' ? osaEnv(k, { FAKE_OSA_KEY: '0', FAKE_OSA_CHOOSE: '1' }, { front: v.startsWith('front') }) : {}) } });
        const r = await runOnce(which === 'base' ? BASE : LAUNCHER, env, which === 'new' && v === 'slots-argmain' ? ['--slot=main'] : []);
        if (which === 'new') newCalls = osaCalls(k);
        const norm = s => s.split(k.C).join('<C>');
        res[which] = { code: r.code, log: lines(k.log).map(stripTime).map(norm), notify: lines(k.notify).map(l => { try { const j = JSON.parse(l); return norm(`${j.lang}|${j.title}|${'subtitle' in j ? j.subtitle + '|' : ''}${j.text}`); } catch { return l; } }), files: walk(k.root).filter(f => !(which === 'new' && f === 'slots.json')), err: norm(r.err) };   // slots.json 是测试自己放的,不算 launcher 建的
      }
      res.base = unrenameBase(res.base);
      const same = JSON.stringify(res.base) === JSON.stringify(res.new);
      check(`${vname}:${sname}(退出码、日志、通知、建出的文件和没改的一样)`, same, same ? undefined : res);
      if (v.startsWith('front')) check(`${vname}:${sname}:假 osascript 恰好被调用一次,是 -l JavaScript 读键,没有别的`, newCalls.length === 1 && newCalls[0].kind === 'key' && newCalls[0].argv[0] === '-l' && newCalls[0].argv[1] === 'JavaScript', newCalls);
      else check(`${vname}:${sname}:不是前台启动,假 osascript(给了也)一次都没被调用`, newCalls.length === 0, newCalls);
      if (v === 'off' && sname === '没有 Google Chrome') info('样例:退出码', res.new.code, ',日志', res.new.log.length, '行,文件', res.new.files.length, '个');
    }
  }
});

// S1g 读键异常(1b):读键失败 / 超时 / 输出不认识 / 没给假 osascript,都当没按:日志、通知、退出码和没改的一样(没给假的时只多一行「测试模式没给假 osascript」),SLOW 被约 1.5 秒结束
await run('S1g', async () => {
  if (!BASE) { info('没给 --base:S1g 没跑'); return; }
  for (const [label, kenv] of [['读键退出码 1(FAIL)', { FAKE_OSA_KEY: 'FAIL' }], ['读键睡 5 秒(SLOW,被 1.5 秒超时结束)', { FAKE_OSA_KEY: 'SLOW' }], ['读键输出别的(JUNK)', { FAKE_OSA_KEY: 'JUNK' }], ['没给假 osascript', null]]) {
    const ports = twoPorts();
    const res = {}; let ms = 0, calls = [];
    for (const which of ['base', 'new']) {
      const k = mkCase(`S1g-${label.replace(/\W+/g, '_')}-${which}`);
      fs.mkdirSync(path.join(k.root, 'chrome-profile'), { recursive: true });
      const env = envFor(k, { ports, plain: which === 'base', slots: which === 'new', extra: which === 'new' ? (kenv ? osaEnv(k, kenv) : { FSA_TEST_FRONT: '1' }) : {} });
      const t0 = Date.now();
      const r = await runOnce(which === 'base' ? BASE : LAUNCHER, env);
      if (which === 'new') { ms = Date.now() - t0; calls = osaCalls(k); }
      const norm = x => x.split(k.C).join('<C>');
      res[which] = { code: r.code, log: lines(k.log).map(stripTime).map(norm), notify: lines(k.notify).map(l => { try { const j = JSON.parse(l); return norm(`${j.lang}|${j.title}|${'subtitle' in j ? j.subtitle + '|' : ''}${j.text}`); } catch { return l; } }), files: walk(k.root), err: norm(r.err) };
    }
    res.base = unrenameBase(res.base);
    const noted = '测试模式没给假 osascript:弹框当作取消,读键当作没按';
    const newLog = kenv ? res.new.log : res.new.log.filter(l => l !== noted);
    check(`S1g ${label}:当没按:退出码、日志、通知、建出的文件和没改的一样${kenv ? '' : '(只多那一行「测试模式没给假 osascript」)'}`, JSON.stringify({ ...res.new, log: newLog }) === JSON.stringify(res.base) && (kenv || res.new.log.length === res.base.log.length + 1), res);
    if (kenv) check(`S1g ${label}:假 osascript 只被调用了读键这一次`, calls.length === 1 && calls[0].kind === 'key', calls);
    if (kenv && kenv.FAKE_OSA_KEY === 'SLOW') check('S1g SLOW:整个启动到退出没超过 4.5 秒(读键上限约 1.5 秒)', ms < 4500 && ms >= 1300, ms);
  }
});

// ═════════════ S2. --slot=s2:文件都在 slots/s2/ 下,pid 和密钥在原处,日志有 [s2] 前缀 ═════════════
await run('S2', async () => {
  const coldChrome = ck => { const d = path.join(ck.C, 'fake-chrome.app'); fs.mkdirSync(d, { recursive: true }); return d; };
  const k = mkCase('S2');
  writeSlots(k.root, TWO);
  const ports = twoPorts(), [p1, p2] = ports;
  const env = envFor(k, { ports, slots: true, chrome: coldChrome(k), cold: true });
  const L = startKeep(LAUNCHER, env, ['--slot=s2']);
  const up = await waitFor(() => exists(path.join(k.root, `launcher-${p1}.pid`)) && lines(path.join(k.root, 'slots', 's2', 'control.log')).length > 0, 15000);
  check('S2 launcher 起来了(pid 文件、control.log 都出现)', !!up, { out: L.out, err: L.err, files: walk(k.root) });
  const R = k.root;
  check('S2a 登录文件夹在 slots/s2/chrome-profile', exists(path.join(R, 'slots', 's2', 'chrome-profile')));
  check('S2a root/chrome-profile 没有建(main 的不碰)', !exists(path.join(R, 'chrome-profile')));
  check('S2a pid 文件在 SUPPORT(root/launcher-<调试口>.pid),不在 slots/s2/', exists(path.join(R, `launcher-${p1}.pid`)) && !walk(path.join(R, 'slots')).some(f => /\.pid$/.test(f)), walk(R));
  check('S2a pid 文件里是这个 launcher 的进程号', read(path.join(R, `launcher-${p1}.pid`)) === String(L.c.pid));
  check('S2a control-token 在 root 下(共用),权限 600', exists(path.join(R, 'control-token')) && mode(path.join(R, 'control-token')) === '600');
  check('S2a slots/s2/control.log 有 launcher_start,root/control.log 没有', /launcher_start/.test(read(path.join(R, 'slots', 's2', 'control.log')) || '') && !exists(path.join(R, 'control.log')));
  check('S2a root 下没有 click.log / click-log-state.json / pending-stop.json(这时还没到)', !exists(path.join(R, 'click.log')) && !exists(path.join(R, 'pending-stop.json')));
  check('S2a 那六个 FSA_* 路径变量指到的 decoy 目录里一个文件都没有', walk(k.decoy).length === 0, walk(k.decoy));
  check('S2a settings.json / lang.json 共用:不在 slots/s2/ 里', !walk(path.join(R, 'slots')).some(f => /settings\.json|lang\.json/.test(f)), walk(path.join(R, 'slots')));
  // S2b 停止排队
  const token = (read(path.join(R, 'control-token')) || '').trim();
  const r = await httpReq(p2, 'POST', '/stop', { headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'test' }) });
  info('POST /stop ->', r.status, r.body && r.body.slice(0, 120));
  const queued = await waitFor(() => exists(path.join(R, 'slots', 's2', 'pending-stop.json')), 5000);
  check('S2b 还没连上 Chrome 时收下的停止:pending-stop.json 在 slots/s2/,不在 root', !!queued && !exists(path.join(R, 'pending-stop.json')), { status: r.status, files: walk(R) });
  if (queued) check('S2b pending-stop.json 权限 600', mode(path.join(R, 'slots', 's2', 'pending-stop.json')) === '600');
  check('S2b 控制记录写在 slots/s2/control.log(有 stop 那一条)', /stop/.test(lines(path.join(R, 'slots', 's2', 'control.log')).slice(1).join('\n')) && !exists(path.join(R, 'control.log')));
  // S2c 日志前缀
  const logLines = lines(k.log);
  check('S2c 运行日志里每一行都有 [s2] 前缀(时间之后)', logLines.length > 0 && logLines.every(l => stripTime(l).startsWith('[s2] ')), logLines.filter(l => !stripTime(l).startsWith('[s2] ')));
  const stdoutLines = L.out.split('\n').filter(Boolean);
  check('S2c 标准输出的每一行也带 [s2] 前缀', stdoutLines.length > 0 && stdoutLines.every(l => stripTime(l).startsWith('[s2] ')), stdoutLines);
  const all = [read(k.log), L.out, L.err, read(path.join(R, 'slots', 's2', 'control.log')), read(k.notify) || ''].join('\n');
  check('S2c 运行日志、输出、控制记录、通知里搜不到账号名(账号甲、账号乙)', !/账号甲|账号乙/.test(all));
  const cmd = spawnSync('/bin/ps', ['-o', 'command=', '-p', String(L.c.pid)], { encoding: 'utf8' }).stdout;
  check('S2c launcher 的命令行里只有 --slot=s2,没有账号名', /--slot=s2/.test(cmd) && !/账号/.test(cmd), cmd.trim());
  await L.stop();
  check('S2 结束后 pid 文件已清掉', !exists(path.join(R, `launcher-${p1}.pid`)));
  // S2d --slot=main
  const k2 = mkCase('S2d');
  writeSlots(k2.root, TWO);
  const ports2 = twoPorts();
  const L2 = startKeep(LAUNCHER, envFor(k2, { ports: ports2, slots: true, chrome: coldChrome(k2), cold: true }), ['--slot=main']);
  const up2 = await waitFor(() => exists(path.join(k2.root, `launcher-${ports2[0]}.pid`)) && lines(path.join(k2.root, 'control.log')).length > 0, 15000);
  check('S2d --slot=main:登录文件夹、control.log 在 root 下(原地),没有 slots/ 目录', !!up2 && exists(path.join(k2.root, 'chrome-profile')) && exists(path.join(k2.root, 'control.log')) && !exists(path.join(k2.root, 'slots')), walk(k2.root));
  const l2 = lines(k2.log);
  check('S2d --slot=main:日志没有前缀', l2.length > 0 && l2.every(l => !/\[s\d+\]|\[main\]/.test(l)), l2);
  await L2.stop();
  // S2e 不存在的账号
  for (const [name, args, withSlots] of [['--slot=s9(不在清单里)', ['--slot=s9'], true], ['--slot=abc', ['--slot=abc'], true], ['--slot=(空)', ['--slot='], true], ['--slot(没有值)', ['--slot'], true], ['--slot=s1(格式不对)', ['--slot=s1'], true], ['--slot=s2 但没有 slots.json', ['--slot=s2'], false]]) {
    const ke = mkCase('S2e'); if (withSlots) writeSlots(ke.root, TWO);
    const chromeE = coldChrome(ke);
    const before = walk(ke.C);
    const pe = twoPorts();
    const r = await runOnce(LAUNCHER, envFor(ke, { ports: pe, slots: true, chrome: chromeE, cold: true }), args, 15000);
    const added = walk(ke.C).filter(f => !before.includes(f));
    check(`S2e ${name}:退出码 2、stderr 有说明、什么都没建(没有日志、pid、密钥、登录文件夹)`, r.code === 2 && /不启动/.test(r.err) && added.length === 0, { code: r.code, err: r.err, added });
  }
  // S2f 没设 FSA_TEST_SLOTS 的 --slot=s2
  const kf = mkCase('S2f'); writeSlots(kf.root, TWO);
  const rf = await runOnce(LAUNCHER, envFor(kf, { ports: twoPorts() }), ['--slot=s2'], 15000);
  check('S2f 没设 FSA_TEST_SLOTS(账号功能关):--slot=s2 退出 2,什么都没建', rf.code === 2 && /没有这个账号/.test(rf.err) && !exists(path.join(kf.root, 'slots')) && !exists(kf.log), { code: rf.code, err: rf.err, files: walk(kf.root) });
  const rg = await runOnce(LAUNCHER, envFor(kf, { ports: twoPorts() }), ['--slot=main'], 15000);
  check('S2f 没设 FSA_TEST_SLOTS:--slot=main 照常(这里因为没有 Chrome 退出 1)', rg.code === 1 && /没有找到 Google Chrome/.test(read(kf.log) || ''), { code: rg.code });
});

// ═════════════ S2g. 已停止的记录 last-stop.json 跟账号走(0.11.8 起):读的那一头,不开浏览器 ═════════════
// 记录文件在这个账号的状态目录里(main = 根下,别的账号 = slots/<编号>/),和 pending-stop.json 放一起。启动时读一次(loadLastStop):
// 没有 = 一声不吭;过期、时间在将来、读不了、内容不对 = 删掉并记一行;还在 = 冷启动那一支记一行「开机守门在岗」。
// 这里只测读:在两个位置各摆一个文件,按 --slot 起 launcher(冷启动那一支,不真的开 Chrome),看它读的、删的是不是自己账号那个、另一个原样不动。
// 写的那一头(文件真的写在 slots/s2/ 下)要连上 Chrome、跑完一次停止才会写,不开浏览器摸不到:这里只逐字盯源码(同 S0g),
// 真验要闸空后用 flash-launch-harness.mjs --slots-root --slot s2(还没写)。
await run('S2g', async () => {
  const LS = 'last-stop.json', MIN = 60e3;
  const put = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof o === 'string' ? o : JSON.stringify(o) + '\n', { mode: 0o600 }); };
  // s2 / root:两个位置各放什么(undefined = 不放;对象 = 写成 JSON;字符串 = 原样写)。slot = 起哪个账号。
  // 等到 launcher 走到「启动专用 Chrome」(读记录在它前面、守门在岗那一行紧跟在它后面,中间没有 await),再停它,停了以后才读日志和文件
  const go = async (name, slot, { s2, root }) => {
    const k = mkCase(name);
    writeSlots(k.root, TWO);
    const fS2 = path.join(k.root, 'slots', 's2', LS), fRoot = path.join(k.root, LS);
    if (s2 !== undefined) put(fS2, s2);
    if (root !== undefined) put(fRoot, root);
    const before = { s2: read(fS2), root: read(fRoot) };
    const L = startKeep(LAUNCHER, envFor(k, { ports: twoPorts(), slots: true, chrome: coldChromeOf(k), cold: true }), ['--slot=' + slot]);
    const went = await waitFor(() => /启动专用 Chrome/.test(read(k.log) || ''), 20000);
    await L.stop();
    const log = lines(k.log).map(stripTime);
    return { k, fS2, fRoot, before, went: !!went, log, tagged: log.filter(l => /^\[s2\] /.test(l)), out: { out: L.out, err: L.err } };
  };
  const now = Date.now();
  const rec = (agoMs, source = 'tlt') => ({ at: now - agoMs, source });

  // 1. s2 起,两处都过期:只删 slots/s2/ 的,根下的原样;日志有 [s2] 前缀
  {
    const r = await go('S2g-1', 's2', { s2: rec(40 * MIN), root: rec(40 * MIN, 'rootone') });
    check('S2g-1 走到了冷启动那一支(日志有「启动专用 Chrome」)', r.went, r.log);
    check('S2g-1 --slot=s2:slots/s2/ 里过期的记录删掉了,日志有「[s2] 上次停下的记录(…)已超过 30 分钟,用不上了,删掉」', !exists(r.fS2) && r.log.some(l => l.startsWith('[s2] 上次停下的记录(') && l.includes('已超过 30 分钟,用不上了,删掉')), { gone: !exists(r.fS2), log: r.log });
    check('S2g-1 根下(main 的)那个过期记录原样不动(没读、没删)', read(r.fRoot) === r.before.root, { now: read(r.fRoot), before: r.before.root });
    check('S2g-1 过期的记录不让守门上岗(日志里没有「开机守门在岗」)', !r.log.some(l => l.includes('开机守门在岗')), r.log);
  }
  // 2. s2 起,s2 的没过期、根下的过期:守门在岗(来源是 s2 那个文件里的),两个文件都原样
  {
    const r = await go('S2g-2', 's2', { s2: rec(10e3, 'tlt'), root: rec(40 * MIN, 'rootone') });
    check('S2g-2 走到了冷启动那一支', r.went, r.log);
    check('S2g-2 --slot=s2:读到 slots/s2/ 里没过期的记录,日志有「[s2] 开机守门在岗:…来源 tlt」', r.log.some(l => l.startsWith('[s2] 开机守门在岗:上次停下的记录还在(') && l.includes('来源 tlt')), r.log);
    check('S2g-2 slots/s2/ 的记录还在、内容没变(启动时只读,不删不改)', exists(r.fS2) && read(r.fS2) === r.before.s2, { now: read(r.fS2), before: r.before.s2 });
    check('S2g-2 根下过期的那个原样不动,日志里没有「已超过 30 分钟」(没读它)', read(r.fRoot) === r.before.root && !r.log.some(l => l.includes('已超过 30 分钟')), { now: read(r.fRoot), log: r.log });
  }
  // 3. main 起,根下过期、slots/s2/ 没过期:删根下的,日志没有前缀;slots/s2/ 原样
  {
    const r = await go('S2g-3', 'main', { s2: rec(10e3, 'tlt'), root: rec(40 * MIN, 'rootone') });
    check('S2g-3 走到了冷启动那一支', r.went, r.log);
    check('S2g-3 --slot=main:根下过期的记录删掉了,日志有「上次停下的记录(…)已超过 30 分钟…」,没有前缀', !exists(r.fRoot) && r.log.some(l => l.startsWith('上次停下的记录(') && l.includes('已超过 30 分钟,用不上了,删掉')) && r.tagged.length === 0, { gone: !exists(r.fRoot), log: r.log });
    check('S2g-3 slots/s2/ 里没过期的那个原样不动,守门没上岗', read(r.fS2) === r.before.s2 && !r.log.some(l => l.includes('开机守门在岗')), { now: read(r.fS2), log: r.log });
  }
  // 4. main 起,根下没过期、slots/s2/ 过期:守门在岗(来源 rootone),两个文件原样
  {
    const r = await go('S2g-4', 'main', { s2: rec(40 * MIN), root: rec(10e3, 'rootone') });
    check('S2g-4 走到了冷启动那一支', r.went, r.log);
    check('S2g-4 --slot=main:读到根下没过期的记录,日志有「开机守门在岗:…来源 rootone」(没有前缀)', r.log.some(l => l.startsWith('开机守门在岗:上次停下的记录还在(') && l.includes('来源 rootone')) && r.tagged.length === 0, r.log);
    check('S2g-4 根下的记录还在、内容没变;slots/s2/ 过期的那个原样不动,日志里没有「已超过 30 分钟」', exists(r.fRoot) && read(r.fRoot) === r.before.root && read(r.fS2) === r.before.s2 && !r.log.some(l => l.includes('已超过 30 分钟')), { root: read(r.fRoot), s2: read(r.fS2), log: r.log });
  }
  // 5. 不对的记录:都删掉并记一行,不让守门上岗(拿不准就不动)。时间在将来不留 pending-stop.json 那 1 分钟的宽限:将来 20 秒就算不对
  for (const [label, content, re] of [
    ['时间在将来 20 秒', { at: Date.now() + 20e3, source: 'tlt' }, /^\[s2\] last-stop\.json 里的时间在将来\(/],
    ['不是 JSON', '{not json', /^\[s2\] last-stop\.json 读不了,删掉:/],
    ['at 不是数字', { at: 'x', source: 'tlt' }, /^\[s2\] last-stop\.json 内容不对,删掉$/],
    ['at 不像时间(5)', { at: 5, source: 'tlt' }, /^\[s2\] last-stop\.json 内容不对,删掉$/],
    ['source 不合规', { at: Date.now() - 10e3, source: 'bad source!' }, /^\[s2\] last-stop\.json 内容不对,删掉$/],
    ['没有 source', { at: Date.now() - 10e3 }, /^\[s2\] last-stop\.json 内容不对,删掉$/],
    ['内容是 null', 'null\n', /^\[s2\] last-stop\.json 内容不对,删掉$/],
    ['内容是数组', '[]\n', /^\[s2\] last-stop\.json 内容不对,删掉$/],
  ]) {
    const r = await go(`S2g-5-${label.replace(/\W+/g, '_')}`, 's2', { s2: content });
    check(`S2g-5 ${label}:走到了冷启动那一支;文件删掉了,日志有对应的一行,守门没上岗`, r.went && !exists(r.fS2) && r.log.some(l => re.test(l)) && !r.log.some(l => l.includes('开机守门在岗')), { went: r.went, gone: !exists(r.fS2), log: r.log });
  }
  // 6. 没有记录:一声不吭(日志里没有 last-stop、没有守门),两处都没有建出文件
  {
    const r = await go('S2g-6', 's2', {});
    check('S2g-6 没有记录:走到了冷启动那一支,日志里没有 last-stop、没有「开机守门」,两处都没建出这个文件', r.went && !r.log.some(l => /last-stop|开机守门|停下的记录/.test(l)) && !exists(r.fS2) && !exists(r.fRoot), { went: r.went, log: r.log });
  }
  // 7. 源码:记录文件在状态目录里(跟账号走),不在账号根 SUPPORT 下;临时文件也在状态目录里
  {
    const src = read(LAUNCHER);
    check('S2g-7 源码:LAST_STOP_FILE = path.join(STATE_DIR, LAST_STOP_NAME);STATE_DIR 在有账号根时是 SLOT.dir(同 pending-stop.json)', /const LAST_STOP_FILE = path\.join\(STATE_DIR, LAST_STOP_NAME\);/.test(src) && /const PENDING_STOP_FILE = path\.join\(STATE_DIR, PENDING_STOP_NAME\);/.test(src) && /const STATE_DIR = [^\n]*: SLOT\.dir;/.test(src));
    check('S2g-7 源码:存记录的临时文件也在 STATE_DIR 里、权限 600、写完改名', /function saveLastStop\(r\) \{\s*\n\s*const tmp = path\.join\(STATE_DIR, `\.\$\{LAST_STOP_NAME\}\./.test(src) && /openSync\(tmp, 'wx', 0o600\)/.test((/function saveLastStop[\s\S]*?\n\}/.exec(src) || [''])[0]) && /renameSync\(tmp, LAST_STOP_FILE\)/.test(src));
  }
});

// ═════════════ S3. 不接管别的账号的 Chrome(假调试口,不开浏览器)═════════════
await run('S3', async () => {
  const mkFor = async (name, { slotsFile = TWO, extraEnv = {}, pidHolder = false, ownLock = false, noPidEnv = false } = {}) => {
    const k = mkCase(name);
    if (slotsFile) writeSlots(k.root, slotsFile);
    const ports = twoPorts();
    const dbg = await fakeDebugPort(ports[0]);
    let holder = null, lock = null;
    if (pidHolder) { holder = sleeper(['launcher.mjs']); await sleep(250); fs.writeFileSync(path.join(k.root, `launcher-${ports[0]}.pid`), String(holder.pid)); }
    if (ownLock) {
      const prof = path.join(k.root, 'slots', 's2', 'chrome-profile'); fs.mkdirSync(prof, { recursive: true });
      lock = sleeper(['--', `--user-data-dir=${prof}`]); await sleep(250);
      fs.symlinkSync(`somehost-${lock.pid}`, path.join(prof, 'SingletonLock'));
    }
    const env = envFor(k, { ports, slots: true, extra: { ...(noPidEnv ? { FSA_TEST_NO_PID: '1' } : {}), ...extraEnv } });
    return { k, ports, dbg, env, holder, lock };
  };
  // S3a
  {
    const { k, ports, dbg, env } = await mkFor('S3a');
    const r = await runOnce(LAUNCHER, env, ['--slot=s2'], 20000);
    const log = lines(k.log).map(stripTime), notes = lines(k.notify).map(l => JSON.parse(l));
    check('S3a 别的账号的 Chrome:退出码 1', r.code === 1, r);
    check('S3a 假调试口只被问过 /json/version(没有 /json/list、/json/new、/json/activate)', dbg.seen.length > 0 && dbg.seen.every(s => s === 'GET /json/version'), dbg.seen);
    check('S3a 通知:其他账号正在使用,在专用 Chrome 中按 ⌘Q 退出,约 15 秒后再打开(窗口已关闭时先点程序坞中的图标)', notes.some(n => n.text === '在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\n窗口已关闭时，先点程序坞中的图标。' && n.title === '其他账号正在使用' && n.subtitle === '闪购助手'), notes);
    check(`S3a 运行日志有「[s2] 启动:${ports[0]} 上的专用 Chrome 不是这个账号的登录文件夹开的,不接管,退出」`, log.includes(`[s2] 启动:${ports[0]} 上的专用 Chrome 不是这个账号的登录文件夹开的,不接管,退出`), log);
    check('S3a 日志、通知里没有账号名', !/账号甲|账号乙/.test(read(k.log) + (read(k.notify) || '')));
    check('S3f 退出后 pid 文件没有留下', !exists(path.join(k.root, `launcher-${ports[0]}.pid`)), walk(k.root));
    check('S3a 没有「重新接管」那一行(没往里开标签页的动作)', !log.some(l => /重新接管/.test(l)));
    await dbg.close();
  }
  // S3a2 英文
  {
    const { k, ports, dbg, env } = await mkFor('S3a2');
    fs.writeFileSync(path.join(k.root, 'lang.json'), JSON.stringify({ lang: 'en', at: 5 }) + '\n');
    const r = await runOnce(LAUNCHER, env, ['--slot=s2'], 20000);
    const notes = lines(k.notify).map(l => JSON.parse(l));
    check("S3a 英文:通知是 Another account is open / To switch, press ⌘Q … (…Dock…)", r.code === 1 && notes.some(n => n.text === "To switch, press ⌘Q in the dedicated Chrome, then open Flash Sale Helper again after about 15 seconds.\nIf its windows are closed, click its Dock icon first." && n.title === 'Another account is open' && n.subtitle === 'Flash Sale Helper'), notes);
    await dbg.close();
  }
  // S3b pid 文件那一支(上一个闪购助手还在、Chrome 也答应)
  {
    const { k, ports, dbg, env, holder } = await mkFor('S3b', { pidHolder: true });
    const r = await runOnce(LAUNCHER, env, ['--slot=s2'], 20000);
    const log = lines(k.log).map(stripTime);
    check('S3b pid 文件里是活着的别的 launcher:退出码 1,不往那个 Chrome 里切标签页', r.code === 1 && dbg.seen.every(s => s === 'GET /json/version') && dbg.seen.length > 0, { code: r.code, seen: dbg.seen });
    check('S3b 日志写的是「启动(已有一个闪购在运行)」那一句', log.some(l => l.startsWith('[s2] 启动(已有一个闪购在运行):')), log);
    check('S3b 别人的 pid 文件没被改(还是那个假 launcher 的进程号)', read(path.join(k.root, `launcher-${ports[0]}.pid`)) === String(holder.pid), read(path.join(k.root, `launcher-${ports[0]}.pid`)));
    try { holder.kill('SIGKILL'); } catch {}
    await dbg.close();
  }
  // S3c 对照:是自己的 Chrome
  {
    const { k, ports, dbg, env, lock } = await mkFor('S3c', { ownLock: true });
    const L = startKeep(LAUNCHER, env, ['--slot=s2']);
    const took = await waitFor(() => /重新接管/.test(read(k.log) || ''), 15000);
    await sleep(800);
    check('S3c 是自己的 Chrome(登录文件夹被活着的 Chrome 占着):不拦,日志有「重新接管」', !!took && L.code == null, { log: read(k.log), code: L.code });
    check('S3c 保险没误伤:假调试口收到了 PUT /json/new(往里开起始页)', dbg.seen.some(s => s.startsWith('PUT /json/new')), dbg.seen);
    check('S3c 通知里没有「其他账号正在使用」', !/其他账号/.test(read(k.notify) || ''));
    await L.stop();
    try { lock.kill('SIGKILL'); } catch {}
    await dbg.close();
  }
  // S3d 单账号:没有 slots.json,口上有别人的 Chrome、没有 SingletonLock → 仍然接管
  for (const [label, sf] of [['没有 slots.json', null], ['slots.json 里只有 main', { v: 1, slots: [{ id: 'main', n: '账号甲' }], last: 'main' }]]) {
    const { k, ports, dbg, env } = await mkFor('S3d', { slotsFile: sf });
    const L = startKeep(LAUNCHER, env, []);
    const took = await waitFor(() => /重新接管/.test(read(k.log) || ''), 15000);
    await sleep(800);
    check(`S3d 单账号(${label}):照今天,接管(日志有「重新接管」、PUT /json/new)`, !!took && dbg.seen.some(s => s.startsWith('PUT /json/new')) && !/不接管/.test(read(k.log) || ''), { seen: dbg.seen });
    check(`S3d 单账号(${label}):日志没有前缀`, lines(k.log).every(l => !stripTime(l).startsWith('[')), lines(k.log));
    await L.stop();
    await dbg.close();
  }
  // S3d2 单账号 + pid 文件那一支:今天会 /json/activate 或 PUT /json/new,仍然这样
  {
    const { k, ports, dbg, env, holder } = await mkFor('S3d2', { slotsFile: null, pidHolder: true });
    const r = await runOnce(LAUNCHER, env, [], 20000);
    check('S3d2 单账号 + 活着的别的 launcher:照今天(往 Chrome 里切 / 开标签页,退出码 0),不拦', r.code === 0 && dbg.seen.some(s => s.startsWith('PUT /json/new') || s.startsWith('GET /json/activate')) && !/不接管/.test(read(k.log) || ''), { code: r.code, seen: dbg.seen, log: read(k.log) });
    try { holder.kill('SIGKILL'); } catch {}
    await dbg.close();
  }
  // S3e 多账号但设了 FSA_TEST_NO_PID:不拦
  {
    const { k, ports, dbg, env } = await mkFor('S3e', { noPidEnv: true });
    const L = startKeep(LAUNCHER, env, ['--slot=s2']);
    const took = await waitFor(() => /重新接管/.test(read(k.log) || ''), 15000);
    await sleep(500);
    check('S3e 多账号但 FSA_TEST_NO_PID=1:不拦(和今天一样)', !!took && !/不接管/.test(read(k.log) || '') && dbg.seen.some(s => s.startsWith('PUT /json/new')), { seen: dbg.seen });
    await L.stop();
    await dbg.close();
  }
  // S3g 没有 FSA_TEST_SLOTS(账号功能全关)但 slots.json 里有两个账号、口上有别人的 Chrome:不拦
  {
    const k = mkCase('S3g'); writeSlots(k.root, TWO);
    const ports = twoPorts(); const dbg = await fakeDebugPort(ports[0]);
    const L = startKeep(LAUNCHER, envFor(k, { ports, plain: true }), []);
    const took = await waitFor(() => /重新接管/.test(read(k.log) || ''), 15000);
    await sleep(500);
    check('S3g 测试模式没设 FSA_TEST_SLOTS:就算 root 里放了两个账号的清单也不拦(账号功能全关)', !!took && !/不接管/.test(read(k.log) || ''), { log: read(k.log) });
    await L.stop();
    await dbg.close();
  }
  // S3h 「ps 查不出来」不能当成「不是自己的」:launcher 里 cmdOf 写死 /bin/ps,PATH 前面放假 ps 管不到它(也不许为此新加测试开关),
  //     所以把 lockInfo / foreignChrome / otherAccountChrome 的源码原样取出来,换上假的 fs / pidAlive / cmdOf 直接跑
  {
    const src = fs.readFileSync(LAUNCHER, 'utf8');
    const grab = re => { const m = re.exec(src); return m ? m[0] : null; };
    const parts = [grab(/function slotLayout\([^\n]*\{[\s\S]*?\n\}\n/), grab(/function lockInfo\(profile = PROFILE\) \{[\s\S]*?\n\}\n/), grab(/const foreignChrome = [^\n]*;\n/), grab(/const otherAccountChrome = [^\n]*;\n/)];
    check('S3h 取得出 slotLayout / lockInfo / foreignChrome / otherAccountChrome 四段源码', parts.every(Boolean), parts.map(x => !!x));
    if (parts.every(Boolean)) {
      // 假世界:每个登录文件夹 -> { lock: 'host-<pid>' 或 null, alive, cmd(字符串 / null = ps 查不了) }
      const build = ({ world, multi = true, noPid = false, slots = ['main', 's2'], me = 's2' }) => {
        const SUPPORT = '/sup';
        const fakeFs = { readlinkSync: p => { const w = world[path.dirname(p)]; if (!w || w.lock == null) throw new Error('ENOENT'); return w.lock; } };
        const byPid = Object.fromEntries(Object.values(world).filter(w => w.lock != null).map(w => [Number(/-(\d+)$/.exec(w.lock)[1]), w]));
        const pidAlive = pid => !!(byPid[pid] && byPid[pid].alive);
        const cmdOf = pid => (byPid[pid] ? byPid[pid].cmd : null);
        const SLOT = { id: me, profile: `/sup/${me === 'main' ? '' : 'slots/' + me + '/'}chrome-profile` };
        const f = new Function('fs', 'path', 'pidAlive', 'cmdOf', 'PROFILE', 'MULTI', 'TEST', 'process', 'SLOTS', 'SLOT', 'SUPPORT', `${parts.join('\n')}\nreturn { lockInfo, foreignChrome, otherAccountChrome };`);
        return f(fakeFs, path, pidAlive, cmdOf, SLOT.profile, multi, true, { env: noPid ? { FSA_TEST_NO_PID: '1' } : {} }, { slots: slots.map(id => ({ id })) }, SLOT, SUPPORT);
      };
      const MAIN = '/sup/chrome-profile', S2 = '/sup/slots/s2/chrome-profile';
      const fc = (label, world, want, extra = {}) => check(`S3h foreignChrome:${label} → ${want}`, build({ world, ...extra }).foreignChrome() === want);
      fc('自己的锁读不到(没有 SingletonLock)', {}, true);
      fc('锁里的进程已死', { [S2]: { lock: 'h-111', alive: false, cmd: '' } }, true);
      fc('进程活着、ps 查不出命令行(出错 / 超过 2 秒)= 不知道 → 不拦,照今天接管', { [S2]: { lock: 'h-111', alive: true, cmd: null } }, false);
      fc('进程活着、命令行含自己的登录文件夹', { [S2]: { lock: 'h-111', alive: true, cmd: `Chrome --user-data-dir=${S2}` } }, false);
      fc('进程活着、命令行拿到了、不含自己的登录文件夹(别人的 / 进程号被别的程序用了)', { [S2]: { lock: 'h-111', alive: true, cmd: 'something else' } }, true);
      fc('单账号(MULTI 假):什么情形都不拦', {}, false, { multi: false });
      fc('多账号但 FSA_TEST_NO_PID:不拦', {}, false, { noPid: true });
      const li = build({ world: { [S2]: { lock: 'h-7', alive: true, cmd: null } } }).lockInfo();
      check('S3h lockInfo 把「查不了」报成 unknown(不是 other / none)', li.state === 'unknown' && li.pid === 7, li);
      const oc = (label, world, want, extra = {}) => check(`S3h otherAccountChrome:${label} → ${want}`, build({ world, ...extra }).otherAccountChrome() === want);
      oc('别的账号(main)的登录文件夹被活着的 Chrome 占着', { [MAIN]: { lock: 'h-5', alive: true, cmd: `Chrome --user-data-dir=${MAIN}` } }, true);
      oc('别的账号的锁是旧的(进程已死)', { [MAIN]: { lock: 'h-5', alive: false, cmd: '' } }, false);
      oc('别的账号的锁:进程活着但 ps 查不了 → 不拦', { [MAIN]: { lock: 'h-5', alive: true, cmd: null } }, false);
      oc('别的账号的锁:进程活着但命令行不是它的登录文件夹(进程号被别的程序用了)', { [MAIN]: { lock: 'h-5', alive: true, cmd: 'unrelated' } }, false);
      oc('只有自己的登录文件夹被占着(自己的 Chrome)', { [S2]: { lock: 'h-6', alive: true, cmd: `Chrome --user-data-dir=${S2}` } }, false);
      oc('都没有被占', {}, false);
      oc('单账号(MULTI 假)', { [MAIN]: { lock: 'h-5', alive: true, cmd: `Chrome --user-data-dir=${MAIN}` } }, false, { multi: false });
      oc('FSA_TEST_NO_PID', { [MAIN]: { lock: 'h-5', alive: true, cmd: `Chrome --user-data-dir=${MAIN}` } }, false, { noPid: true });
    }
  }
  // S3i 别的账号的 Chrome 开着(登录文件夹被活着的 Chrome 占着)、但调试口只接连接不回话:不能走「启动专用 Chrome」
  {
    const mkSilent = port => { const socks = new Set(); const srv = net.createServer(sk => { socks.add(sk); sk.on('error', () => {}); sk.on('close', () => socks.delete(sk)); }); return new Promise(r => srv.listen(guardPort(port), '127.0.0.1', () => r({ close: () => { for (const sk of socks) sk.destroy(); return new Promise(x => srv.close(x)); } }))); };
    const setup = async (name, { otherLock }) => {
      const k = mkCase(name); writeSlots(k.root, TWO);
      const ports = twoPorts(), silent = await mkSilent(ports[0]);
      let lock = null;
      if (otherLock) { const prof = path.join(k.root, 'chrome-profile'); fs.mkdirSync(prof, { recursive: true }); lock = sleeper(['--', `--user-data-dir=${prof}`]); await sleep(250); fs.symlinkSync(`somehost-${lock.pid}`, path.join(prof, 'SingletonLock')); }
      const chrome = path.join(k.C, 'fake-chrome.app'); fs.mkdirSync(chrome, { recursive: true });
      return { k, ports, silent, lock, env: envFor(k, { ports, slots: true, chrome, cold: true }) };
    };
    {
      const { k, ports, silent, lock, env } = await setup('S3i', { otherLock: true });
      const r = await runOnce(LAUNCHER, env, ['--slot=s2'], 30000);
      const log = lines(k.log).map(stripTime), notes = lines(k.notify).map(l => JSON.parse(l));
      check('S3i 别的账号(main)的 Chrome 开着、调试口不回话、--slot=s2:退出码 1(不是一直在跑)', r.code === 1, r);
      check('S3i 日志有「[s2] 启动(调试口没回话):… 不接管,退出」,没有「启动专用 Chrome」', log.some(l => l.startsWith('[s2] 启动(调试口没回话):') && l.includes('不接管,退出')) && !log.some(l => /启动专用 Chrome/.test(l)), log);
      check('S3i 弹了通知(退出专用 Chrome、等十几秒)', notes.some(n => n.text === '在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\n窗口已关闭时，先点程序坞中的图标。' && n.title === '其他账号正在使用' && n.subtitle === '闪购助手'), notes);
      check('S3i 没有 pid 文件留下', !exists(path.join(k.root, `launcher-${ports[0]}.pid`)), walk(k.root));
      check('S3i 日志、通知里没有账号名', !/账号甲|账号乙/.test(read(k.log) + (read(k.notify) || '')));
      try { lock.kill('SIGKILL'); } catch {}
      await silent.close();
    }
    {   // 对照:调试口不回话、别的账号没开 → 照今天走「启动专用 Chrome」(不能误伤)
      const { k, ports, silent, env } = await setup('S3i2', { otherLock: false });
      const L = startKeep(LAUNCHER, env, ['--slot=s2']);
      const went = await waitFor(() => /启动专用 Chrome/.test(read(k.log) || ''), 20000);
      check('S3i2 对照:调试口不回话、别的账号没开 Chrome:照今天走「启动专用 Chrome」,不拦', !!went && L.code == null && !/不接管/.test(read(k.log) || '') && !/其他账号/.test(read(k.notify) || ''), { log: read(k.log), code: L.code });
      await L.stop();
      await silent.close();
    }
  }
});

// ═════════════ S4. 选账号的框(前台启动、两个账号;假 osascript)═════════════
await run('S4', async () => {
  const ROWS = ['1. 账号甲', '2. 账号乙'];
  // 一次前台启动:返回 { k, ports, r, calls, ms }
  const front = async (name, answers, { slotsObj = TWO, lang = null, chrome = 'cold', args = [], ms = 40000, pre = null } = {}) => {
    const k = mkCase(name);
    if (slotsObj) writeSlots(k.root, slotsObj);
    if (lang) fs.writeFileSync(path.join(k.root, 'lang.json'), JSON.stringify({ lang, at: 5 }) + '\n');
    const ports = twoPorts();
    if (pre) await pre(k, ports);
    const env = envFor(k, { ports, slots: true, chrome: chrome === 'cold' ? coldChromeOf(k) : undefined, cold: chrome === 'cold', extra: osaEnv(k, answers) });
    const t0 = Date.now();
    const r = await runOnce(LAUNCHER, env, args, ms);
    return { k, ports, r, calls: osaCalls(k), ms: Date.now() - t0 };
  };
  const cnt0 = (s, w) => s.split(w).length - 1;
  // S4d(要真等约 30 秒)先放到后台一起等
  const timeoutRun = front('S4d', { FAKE_OSA_CHOOSE: 'SLEEP' });
  // S4a 弹出来的框
  {
    const { k, ports, r, calls } = await front('S4a', { FAKE_OSA_CHOOSE: '2' });
    const c = calls[0] || {};
    check('S4a 弹了选账号框:只有一次调用,是 choose(没有读键)', calls.length === 1 && c.kind === 'choose', calls);
    check('S4a 参数:标题、提示、打开、取消、默认行(=last 那一行 2. 账号乙)、各行、最后一行「添加账号…」', JSON.stringify(c.params) === JSON.stringify(['选择账号', '30 秒后自动取消。', '打开', '取消', '2. 账号乙', ...ROWS, '添加账号…']), c.params);
    check('S4a 名字走参数(on run argv),脚本文本里没有名字', !JSON.stringify(c.argv.filter((a, i) => c.argv[i - 1] === '-e')).includes('账号') && c.argv.includes('--'), c.argv);
    const kid = await reapChild(k, ports[0]);
    check('S4a 选了第 2 行:入口退出码 0,子进程命令行里是 --slot=s2、没有名字', r.code === 0 && /--slot=s2$/.test(kid.cmd) && !/账号/.test(kid.cmd), { code: r.code, kid, out: r.out, err: r.err });
  }
  // S4a 英文
  {
    const { k, ports, r, calls } = await front('S4a-en', { FAKE_OSA_CHOOSE: '1' }, { lang: 'en' });
    const c = calls[0] || {};
    check('S4a 英文(lang.json 是 en):标题、提示、按钮、最后一行都是英文', JSON.stringify(c.params) === JSON.stringify(['Choose an account', 'Cancels automatically after 30 seconds.', 'Open', 'Cancel', '2. 账号乙', ...ROWS, 'Add account…']), c.params);
    await reapChild(k, ports[0]);
  }
  // S4a 默认行:last 不在清单里 → 第一行;last = main → 第一行
  for (const [label, obj, want] of [['last 不在清单里', { v: 1, slots: TWO.slots, last: 's7' }, '1. 账号甲'], ['last 是 main', { v: 1, slots: TWO.slots, last: 'main' }, '1. 账号甲']]) {
    const { k, ports, calls } = await front('S4a-def', { FAKE_OSA_CHOOSE: 'CANCEL' }, { slotsObj: obj });
    check(`S4a 默认行:${label} → ${want}`, calls[0] && calls[0].params[4] === want, calls[0] && calls[0].params);
  }
  // S4a 三个账号:编号对回 id,不靠名字(两个账号重名也不混)
  {
    const three = { v: 1, slots: [{ id: 'main', n: '账号甲' }, { id: 's2', n: '账号甲' }, { id: 's3', n: '账号乙' }], last: 'main' };
    const { k, ports, r, calls } = await front('S4a3', { FAKE_OSA_CHOOSE: '2' }, { slotsObj: three });
    const kid = await reapChild(k, ports[0]);
    check('S4a 三个账号、两个重名:选第 2 行起的是 s2(按编号对回,不是按名字)', JSON.stringify(calls[0].params.slice(5)) === JSON.stringify(['1. 账号甲', '2. 账号甲', '3. 账号乙', '添加账号…']) && /--slot=s2$/.test(kid.cmd), { params: calls[0].params, kid });
  }
  // S4b 选谁起谁
  {
    const { k, ports, r, calls } = await front('S4b-main', { FAKE_OSA_CHOOSE: '1' });
    const lg = lines(k.log).map(stripTime);
    const entry = lg.find(l => /^前台启动:选了 /.test(l));
    const kid = await reapChild(k, ports[0]);
    check('S4b 选第 1 行:入口日志「前台启动:选了 main,起 node …/launcher.mjs --slot=main」', /^前台启动:选了 main,起 node .*launcher\.mjs --slot=main$/.test(entry || ''), lg);
    check('S4b 选 main 也起子进程(--slot=main),入口退出码 0(子进程的状态口有应答)', r.code === 0 && /--slot=main$/.test(kid.cmd) && lg.some(l => /状态口有应答/.test(l)), { code: r.code, kid, lg });
    check('S4b 子进程是 main:登录文件夹在 root/chrome-profile,日志里它自己的行没有前缀', exists(path.join(k.root, 'chrome-profile')) && !exists(path.join(k.root, 'slots')), walk(k.root));
    const sj = JSON.parse(read(path.join(k.root, 'slots.json')));
    check('S4b slots.json 里 last 改成了 main,名字没丢', sj.last === 'main' && sj.slots.length === 2 && sj.slots[1].n === '账号乙' && mode(path.join(k.root, 'slots.json')) === '600', sj);
  }
  {
    const { k, ports, r } = await front('S4b-s2', { FAKE_OSA_CHOOSE: '2' }, { slotsObj: { ...TWO, last: 'main' } });
    const lg = lines(k.log).map(stripTime);
    const kid = await reapChild(k, ports[0]);
    check('S4b 选第 2 行:入口日志有「选了 s2,起 node … --slot=s2」,子进程是 s2,它自己的日志行有 [s2] 前缀', lg.some(l => /^前台启动:选了 s2,起 node .*launcher\.mjs --slot=s2$/.test(l)) && /--slot=s2$/.test(kid.cmd) && lg.some(l => /^\[s2\] /.test(l)) && exists(path.join(k.root, 'slots', 's2', 'chrome-profile')), { lg, kid });
    check('S4b slots.json 里 last 改成了 s2', JSON.parse(read(path.join(k.root, 'slots.json'))).last === 's2');
    check('S4b 运行日志、通知、入口的输出里没有名字', !/账号甲|账号乙/.test((read(k.log) || '') + (read(k.notify) || '') + r.out + r.err));
  }
  // S4b last 没变就不写 slots.json(文件没被重写)
  {
    let before = null;
    const { k, ports } = await front('S4b-nowrite', { FAKE_OSA_CHOOSE: '2' }, { pre: async k => { await sleep(30); before = fs.statSync(path.join(k.root, 'slots.json')); } });   // 起 launcher 之前先量一次
    await reapChild(k, ports[0]);
    const after = fs.statSync(path.join(k.root, 'slots.json'));
    check('S4b 选的就是 last:slots.json 没被重写(同一个 inode、同一个修改时间)', before.ino === after.ino && before.mtimeMs === after.mtimeMs);
  }
  // S4c 取消
  {
    const { k, ports, r, calls } = await front('S4c', { FAKE_OSA_CHOOSE: 'CANCEL' });
    check('S4c 取消:退出码 0,什么都没起(没有 pid 文件、没有登录文件夹、root 里只有 slots.json),日志只有那一行「取消」', r.code === 0 && !exists(path.join(k.root, `launcher-${ports[0]}.pid`)) && JSON.stringify(walk(k.root)) === JSON.stringify(['slots.json']) && JSON.stringify(lines(k.log).map(stripTime)) === JSON.stringify(['前台启动:取消(或超时),什么都没起']), { code: r.code, files: walk(k.root), log: lines(k.log) });
    check('S4c slots.json 没被改', read(path.join(k.root, 'slots.json')) === JSON.stringify(TWO) + '\n');
    check('S4c 点取消:没有通知(通知文件不存在或是空的)', !(read(k.notify) || '').trim(), read(k.notify));
    const f2 = await front('S4c-fail', { FAKE_OSA_CHOOSE: 'FAIL' });
    check('S4c 选账号框退出码不是 0(osascript 出错):也当取消', f2.r.code === 0 && JSON.stringify(walk(f2.k.root)) === JSON.stringify(['slots.json']), { code: f2.r.code, files: walk(f2.k.root) });
    check('S4c 选账号框出错(不是超时):没有通知', !(read(f2.k.notify) || '').trim(), read(f2.k.notify));
    const f3 = await front('S4c-none', {}, {});   // 假 osascript 给了但没给答案(= 退出码 1)
    check('S4c 没给答案(退出码 1)也当取消', f3.r.code === 0 && JSON.stringify(walk(f3.k.root)) === JSON.stringify(['slots.json']));
  }
  // S4c2 测试模式没给假 osascript:前台 + 两个账号 → 当取消,记一行,什么都没起
  {
    const k = mkCase('S4c2'); writeSlots(k.root, TWO);
    const ports = twoPorts();
    const r = await runOnce(LAUNCHER, envFor(k, { ports, slots: true, chrome: coldChromeOf(k), cold: true, extra: { FSA_TEST_FRONT: '1' } }), [], 20000);
    const lg = lines(k.log).map(stripTime);
    check('S4c2 测试模式没给假 osascript:退出码 0、什么都没起,日志有「测试模式没给假 osascript」和「取消」', r.code === 0 && lg.includes('测试模式没给假 osascript:弹框当作取消,读键当作没按') && lg.includes('前台启动:取消(或超时),什么都没起') && JSON.stringify(walk(k.root)) === JSON.stringify(['slots.json']), { code: r.code, lg, files: walk(k.root) });
  }
  // S4e 有账号开着:只弹「请先 ⌘Q」(B1:账号的专用 Chrome 开着但没有活着的闪购助手时不弹,直接接回;见 B1 那几段)
  // B1a 两个账号 + s2 的登录文件夹被活着的假进程占着 + 没有 pid 文件 + 调试口上有假 Chrome 应答:不弹框,起 --slot=s2 的子进程;子进程走「重新接管」
  {
    let lock, dbg;
    const two = { ...TWO, last: 'main' };   // 「上次用的」是 main:接回 s2 以后它要还是 main
    const { k, ports, r, calls } = await front('B1a', { FAKE_OSA_CHOOSE: '1', FAKE_OSA_KEY: '1' }, { slotsObj: two, chrome: 'none', pre: async (k, ports) => {
      dbg = await fakeDebugPort(ports[0]);
      const prof = path.join(k.root, 'slots', 's2', 'chrome-profile'); fs.mkdirSync(prof, { recursive: true });
      lock = sleeper(['--', `--user-data-dir=${prof}`]); await sleep(250);
      fs.symlinkSync(`somehost-${lock.pid}`, path.join(prof, 'SingletonLock'));
    } });
    const kid = await reapChild(k, ports[0]);
    const lg = lines(k.log).map(stripTime);
    check('B1a 接回:入口退出码 0,起了 --slot=s2 的子进程(命令行里没有名字)', r.code === 0 && /--slot=s2$/.test(kid.cmd) && !/账号/.test(kid.cmd), { code: r.code, kid, err: r.err });
    check('B1a 接回:假 osascript 一次都没被调(没有「好」框、没有选账号框、没有读键)', calls.length === 0, calls);
    check('B1a 接回:slots.json 一个字节没动(「上次用的」还是 main)', read(path.join(k.root, 'slots.json')) === JSON.stringify(two) + '\n', read(path.join(k.root, 'slots.json')));
    check('B1a 接回:入口日志写了「s2 的专用 Chrome 开着、没有闪购助手在运行,接回」和「选了 s2,起 node … --slot=s2」,没有「只弹提示」,没有名字', lg.includes('前台启动:s2 的专用 Chrome 开着、没有闪购助手在运行,接回') && lg.some(l => /^前台启动:选了 s2,起 node .*--slot=s2$/.test(l)) && !lg.some(l => /只弹提示/.test(l)) && !/账号甲|账号乙/.test(read(k.log)), lg);
    // 子进程那头:没有别的闪购助手、调试口有应答、自己的登录文件夹被活着的进程占着 → 不接管保险放行 → 「重新接管」,往假调试口里开起始页
    check('B1a 子进程走「重新接管」(日志有 [s2] 开头的「专用 Chrome 已在运行,重新接管」,没有「不接管」)', lg.some(l => l.startsWith('[s2] 专用 Chrome 已在运行,重新接管')) && !lg.some(l => /不接管/.test(l)), lg);
    check('B1a 假调试口收到了 PUT /json/new(往里开起始页),通知里没有「其他账号正在使用」', dbg.seen.some(x => x.startsWith('PUT /json/new')) && !/其他账号/.test(read(k.notify) || ''), dbg.seen);
    try { lock.kill('SIGKILL'); } catch {}
    await dbg.close();
  }
  // B1b 同样,但 pid 文件里有活着的假闪购助手(命令行里带 --slot=s2):照旧只弹「好」框,不起子进程
  {
    let lock, holder;
    const { k, ports, r, calls } = await front('B1b', {}, { pre: async (k, ports) => {
      const prof = path.join(k.root, 'slots', 's2', 'chrome-profile'); fs.mkdirSync(prof, { recursive: true });
      lock = sleeper(['--', `--user-data-dir=${prof}`]); await sleep(250);
      fs.symlinkSync(`somehost-${lock.pid}`, path.join(prof, 'SingletonLock'));
      holder = sleeper(['--', 'launcher.mjs', '--slot=s2']); await sleep(250);
      fs.writeFileSync(path.join(k.root, `launcher-${ports[0]}.pid`), String(holder.pid));
    } });
    check('B1b s2 的 Chrome 开着、pid 文件里有活着的闪购助手:照旧只弹一次「好」框,正文含账号乙,入口退出码 0', calls.length === 1 && calls[0].kind === 'note' && calls[0].params[0] === '账号已打开' && calls[0].params[1] === '当前账号为「账号乙」。切换时，在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\n窗口已关闭时，先点程序坞中的图标。' && r.code === 0, { calls, code: r.code });
    check('B1b 不起子进程:pid 文件还是那个假闪购助手的、日志是「只弹提示」没有「接回」', read(path.join(k.root, `launcher-${ports[0]}.pid`)) === String(holder.pid) && lines(k.log).map(stripTime).some(l => l === '前台启动:有账号开着(s2),只弹提示') && !/接回/.test(read(k.log)), lines(k.log));
    try { lock.kill('SIGKILL'); holder.kill('SIGKILL'); } catch {}
  }
  // B1c 单账号 + 按住 ⌥ + main 的登录文件夹被占:照旧弹「好」框(要加账号的路,不接回)。读键一次、「好」框一次,不起子进程
  {
    let lock;
    const { k, ports, r, calls } = await front('B1c', { FAKE_OSA_KEY: '1' }, { slotsObj: null, pre: async k => {
      const prof = path.join(k.root, 'chrome-profile'); fs.mkdirSync(prof, { recursive: true });
      lock = sleeper(['--', `--user-data-dir=${prof}`]); await sleep(250);
      fs.symlinkSync(`somehost-${lock.pid}`, path.join(prof, 'SingletonLock'));
    } });
    check('B1c 单账号 + ⌥ + main 的 Chrome 开着:读键一次、「好」框一次,入口退出码 0', calls.map(c => c.kind).join() === 'key,note' && r.code === 0, { calls: calls.map(c => c.kind), code: r.code });
    check('B1c 不起子进程(没有 pid 文件)、不写 slots.json、日志是「只弹提示」没有「接回」', !exists(path.join(k.root, `launcher-${ports[0]}.pid`)) && !exists(path.join(k.root, 'slots.json')) && !/接回/.test(read(k.log)), walk(k.root));
    try { lock.kill('SIGKILL'); } catch {}
  }
  // B1d 认不出是哪个账号(pid 文件里的活着的假闪购助手命令行没有 --slot)的情形已由下面的 S4e-pid-anon 覆盖(照旧弹「好」框);
  // B1e 英文「好」框:s2 开着 + pid 文件里有活着的假闪购助手
  {
    let holder, lock;
    const { calls } = await front('S4e-en', {}, { lang: 'en', pre: async (k, ports) => {
      const prof = path.join(k.root, 'slots', 's2', 'chrome-profile'); fs.mkdirSync(prof, { recursive: true });
      lock = sleeper(['--', `--user-data-dir=${prof}`]); await sleep(250);
      fs.symlinkSync(`somehost-${lock.pid}`, path.join(prof, 'SingletonLock'));
      holder = sleeper(['--', 'launcher.mjs', '--slot=s2']); await sleep(250);
      fs.writeFileSync(path.join(k.root, `launcher-${ports[0]}.pid`), String(holder.pid));
    } });
    check('S4e 英文「好」框', calls[0] && JSON.stringify(calls[0].params) === JSON.stringify(['Account open', 'The current account is “账号乙”. To switch, press ⌘Q in the dedicated Chrome, then open Flash Sale Helper again after about 15 seconds.\nIf its windows are closed, click its Dock icon first.', 'OK']), calls[0] && calls[0].params);
    try { lock.kill('SIGKILL'); holder.kill('SIGKILL'); } catch {}
  }
  {
    let holder;
    const { k, ports, r, calls } = await front('S4e-pid-anon', {}, { pre: async (k, ports) => { holder = sleeper(['launcher.mjs']); await sleep(250); fs.writeFileSync(path.join(k.root, `launcher-${ports[0]}.pid`), String(holder.pid)); } });
    check('S4e 没有 SingletonLock、pid 文件里是活着的假 launcher(认不出是谁):「好」框标题「账号已打开」、正文只说怎么切换,不写名字', calls.length === 1 && calls[0].kind === 'note' && calls[0].params[0] === '账号已打开' && calls[0].params[1] === '切换账号：在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\n窗口已关闭时，先点程序坞中的图标。' && r.code === 0, { calls, code: r.code });
    check('S4e 别人的 pid 文件没被动', read(path.join(k.root, `launcher-${ports[0]}.pid`)) === String(holder.pid));
    try { holder.kill('SIGKILL'); } catch {}
  }
  {
    let holder;
    const { k, ports, r, calls } = await front('S4e-pid-slot', {}, { pre: async (k, ports) => { holder = sleeper(['--', 'launcher.mjs', '--slot=s2']); await sleep(250); fs.writeFileSync(path.join(k.root, `launcher-${ports[0]}.pid`), String(holder.pid)); } });
    check('S4e pid 文件里的 launcher 命令行带 --slot=s2:认得出是账号乙', calls.length === 1 && calls[0].kind === 'note' && calls[0].params[0] === '账号已打开' && calls[0].params[1] === '当前账号为「账号乙」。切换时，在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\n窗口已关闭时，先点程序坞中的图标。' && r.code === 0, { calls, code: r.code });
    try { holder.kill('SIGKILL'); } catch {}
  }
  // S4f 两个以上账号不读 ⌥
  {
    const { k, ports, calls } = await front('S4f', { FAKE_OSA_CHOOSE: 'CANCEL', FAKE_OSA_KEY: '1' });
    check('S4f 两个以上账号:假 osascript 记录里没有读键(-l JavaScript)那一次', calls.length === 1 && calls.every(c => c.kind !== 'key' && c.argv[0] !== '-l'), calls);
  }
  // S4g 子进程 8 秒内自己退出,入口退出码 = 子进程真实的退出码。
  // 原来的场景(没有 Chrome)定不死:子进程「出错」要等约 0.5 秒才退出(退出码 1),而它的状态口早就开了,入口可能先看到状态口有应答而退出 0。
  // 改成定得死的:假 osascript 在答话前把 slots.json 删掉,子进程一起来就「没有这个账号(--slot=s2)」退出 2(在开状态口、连 Chrome 之前),入口只会走「自己退出了」那一支
  {
    const { k, ports, r } = await front('S4g', { FAKE_OSA_CHOOSE: '2', FAKE_OSA_DROP: 'SLOTS' }, { chrome: 'none' });
    const lg = lines(k.log).map(stripTime);
    info('S4g 入口退出码', r.code, ';入口的日志:', lg.filter(l => /^前台启动/.test(l)).join(' | '));
    check('S4g 子进程以退出码 2 自己先退出了:入口退出码恰好是 2(不是 0、不是 1)', r.code === 2, { code: r.code, lg, err: r.err });
    check('S4g 入口日志记的也是 2(「s2 在 8 秒内自己退出了,退出码 2」),没有走「状态口有应答」那一支', lg.includes('前台启动:s2 在 8 秒内自己退出了,退出码 2') && !lg.some(l => /状态口有应答/.test(l)), lg);
    check('S4g 运行日志、入口的输出里没有账号名', !/账号甲|账号乙/.test((read(k.log) || '') + (r.out || '') + (r.err || '')), { out: r.out, err: r.err });
    check('S4g 入口没有多留东西:没有 pid 文件、没有登录文件夹,root 里什么都没有(slots.json 已被删)', !exists(path.join(k.root, `launcher-${ports[0]}.pid`)) && JSON.stringify(walk(k.root)) === JSON.stringify([]), walk(k.root));
  }
  // S4d(等了约 30 秒的)
  {
    const { k, ports, r, calls, ms } = await timeoutRun;
    info('S4d 实际等了', ms, '毫秒,退出码', r.code);
    check('S4d 30 秒没点:约 30 秒后被结束,退出码 0,什么都没起(不自动开 last)', r.code === 0 && ms >= 29000 && ms < 40000 && JSON.stringify(walk(k.root)) === JSON.stringify(['slots.json']) && !exists(path.join(k.root, `launcher-${ports[0]}.pid`)), { code: r.code, ms, files: walk(k.root) });
    check('S4d 日志只有那一行「取消(或超时)」,弹框只弹了一次', JSON.stringify(lines(k.log).map(stripTime)) === JSON.stringify(['前台启动:取消(或超时),什么都没起']) && calls.length === 1, { log: lines(k.log), calls: calls.length });
    const nt = lines(k.notify).map(l => JSON.parse(l));
    check('S4d 超时:发了一条通知,中文、标题「未选择账号」、副标题「闪购助手」、正文「闪购助手未打开。」,没有账号名', nt.length === 1 && nt[0].lang === 'zh' && nt[0].title === '未选择账号' && nt[0].subtitle === '闪购助手' && nt[0].text === '闪购助手未打开。' && !/账号甲|账号乙/.test(JSON.stringify(nt)), nt);
    // 起名框超时没有现成的真等用例(不为它加开关、不加新的长等待):只做静态断言;英文那句也只能静态看
    const lsrc = fs.readFileSync(LAUNCHER, 'utf8');
    const fd = lsrc.slice(lsrc.indexOf('async function frontDoor()'), lsrc.indexOf('async function addAccountOnly()'));
    check('S4d(静态)起名框超时也走同一条通知:promptName 记下 timedOut,frontDoor 在 pick.add 里取它、取消时不通知', /promptName\.timedOut = r\.timedOut === true;/.test(lsrc) && /else timedOut = promptName\.timedOut === true;/.test(fd) && /else timedOut = pick\.timedOut === true;/.test(fd) && /if \(timedOut\) \{[^\n]*\n\s*notify\(/.test(fd), fd.slice(0, 200));
    check('S4d(静态)英文通知原文', lsrc.includes("'No account selected\\nFlash Sale Helper wasn’t opened.'"));
    check('S4d(静态)只有前台启动入口(frontDoor)发这条;--add-account(addAccountOnly)里没有 notify', cnt0(lsrc, '未选择账号\\n闪购助手未打开。') === 1 && !/async function addAccountOnly\(\)[\s\S]*?\n\}/.exec(lsrc)[0].includes('notify('));
  }
});

// ═════════════ S5. 加账号(--add-account、选「添加账号…」、按 ⌥)═════════════
await run('S5', async () => {
  const addRun = async (name, answers, { slotsObj = null, lang = null, args = ['--add-account'], noOsa = false, pre = null } = {}) => {
    const k = mkCase(name);
    if (slotsObj != null) writeSlots(k.root, slotsObj);
    if (lang) fs.writeFileSync(path.join(k.root, 'lang.json'), JSON.stringify({ lang, at: 5 }) + '\n');
    const ports = twoPorts();
    if (pre) await pre(k);
    const env = envFor(k, { ports, slots: true, extra: noOsa ? {} : osaEnv(k, answers, { front: false }) });
    const r = await runOnce(LAUNCHER, env, args, 20000);
    return { k, ports, r, calls: osaCalls(k) };
  };
  const sj = k => JSON.parse(read(path.join(k.root, 'slots.json')));
  // S5a
  {
    const NAME = '账号"丙,x\\\ny';
    const { k, r, calls } = await addRun('S5a', { FAKE_OSA_NAME: JSON.stringify(NAME) });
    check('S5a --add-account:退出码 0,标准输出只有一行 s2', r.code === 0 && r.out === 's2\n', { code: r.code, out: r.out, err: r.err });
    const j = sj(k);
    check('S5a slots.json:main(默认名「账号 1」)和 s2(名字清洗后「账号丙x y」),last = s2,v = 1', j.v === 1 && JSON.stringify(j.slots) === JSON.stringify([{ id: 'main', n: '账号 1' }, { id: 's2', n: '账号丙x y' }]) && j.last === 's2', j);
    check('S5a slots.json 权限 600,没有临时文件留下,root 里只有 slots.json(没建 pid、登录文件夹、密钥)', mode(path.join(k.root, 'slots.json')) === '600' && JSON.stringify(walk(k.root)) === JSON.stringify(['slots.json']), walk(k.root));
    check('S5a 只弹了一次起名框(没有读键、没有选择框),名字在参数里、不在脚本文本里,脚本文本里默认按钮是取消', calls.length === 1 && calls[0].kind === 'name' && calls[0].params.length === 4 && calls[0].params[0] === '添加账号' && calls[0].params[2] === '添加' && calls[0].params[3] === '取消' && !calls[0].argv.filter((a, i) => calls[0].argv[i - 1] === '-e').join('').includes('丙') && calls[0].argv.filter((a, i) => calls[0].argv[i - 1] === '-e').join('\n').includes('default button (item 4 of argv)'), calls);
    check('S5a 起名框提示语(中文)', calls[0] && calls[0].params[1] === '名称（最多 20 个字）\n点「添加」保存，按回车键取消。', calls[0] && calls[0].params);
    check('S5a 运行日志里只记了编号(加了一个账号:s2),没有名字', lines(k.log).map(stripTime).includes('加了一个账号:s2') && !/账号丙|账号 1/.test(read(k.log)));
    // 再加一个 → s3,main 的名字不再变
    const env2 = envFor(k, { ports: twoPorts(), slots: true, extra: osaEnv(k, { FAKE_OSA_NAME: JSON.stringify('账号丁') }, { front: false }) });
    const r2 = await runOnce(LAUNCHER, env2, ['--add-account'], 20000);
    const j2 = sj(k);
    check('S5a 再加一个:编号 s3,last = s3,前面的不变', r2.code === 0 && r2.out === 's3\n' && JSON.stringify(j2.slots) === JSON.stringify([...j.slots, { id: 's3', n: '账号丁' }]) && j2.last === 's3', { out: r2.out, j2 });
  }
  // S5a2 英文:main 的默认名是 Account 1
  {
    const { k, r, calls } = await addRun('S5a2', { FAKE_OSA_NAME: JSON.stringify('Second') }, { lang: 'en' });
    const j = sj(k);
    check('S5a 英文:main 的默认名是 Account 1,起名框是英文', r.code === 0 && j.slots[0].n === 'Account 1' && j.slots[1].n === 'Second', j);
    check('S5a 英文:起名框的提示语是 Name (up to 20 characters) / Click Add to save. Return cancels.,按钮 Add / Cancel,标题 Add account', calls.length === 1 && calls[0].kind === 'name' && JSON.stringify(calls[0].params) === JSON.stringify(['Add account', 'Name (up to 20 characters)\nClick Add to save. Return cancels.', 'Add', 'Cancel']), calls[0] && calls[0].params);
  }
  // S5b 名字过长 / 清洗完是空
  {
    const { k, r } = await addRun('S5b-long', { FAKE_OSA_NAME: JSON.stringify('一二三四五六七八九十一二三四五六七八九十甲乙丙丁戊己庚辛壬癸') }, { slotsObj: TWO });
    check('S5b 名字 30 个字:存的是前 20 个字', r.code === 0 && sj(k).slots[2].n === '一二三四五六七八九十一二三四五六七八九十', sj(k));
    const e = await addRun('S5b-empty', { FAKE_OSA_NAME: JSON.stringify(',"\'\\，“”') }, { slotsObj: TWO });
    check('S5b 名字清洗完是空的(只输入了逗号、引号、反斜杠):叫「账号 3」(现有 2 个账号 + 1)', e.r.code === 0 && sj(e.k).slots[2].n === '账号 3' && sj(e.k).slots[2].id === 's3', sj(e.k));
    const e2 = await addRun('S5b-empty-en', { FAKE_OSA_NAME: JSON.stringify('') }, { slotsObj: TWO, lang: 'en' });
    check('S5b 英文、输入空串:叫「Account 3」', e2.r.code === 0 && sj(e2.k).slots[2].n === 'Account 3', sj(e2.k));
  }
  // S5b2 编号要合 s[2-9]\d{0,2}:s2..s9 占满以后下一个是 s20(不是 s10)
  {
    const full = { v: 1, slots: [{ id: 'main', n: 'm' }, ...[2, 3, 4, 5, 6, 7, 8, 9].map(n => ({ id: 's' + n, n: 'n' + n }))], last: 'main' };
    const { k, r } = await addRun('S5b-id', { FAKE_OSA_NAME: JSON.stringify('x') }, { slotsObj: full });
    check('S5b2 s2…s9 占满:新的编号是 s20(s10 不合 --slot 的格式)', r.code === 0 && r.out === 's20\n' && sj(k).slots.at(-1).id === 's20', { out: r.out, last: sj(k).slots.at(-1) });
    // 中间空出来的编号先补上
    const gap = { v: 1, slots: [{ id: 'main', n: 'm' }, { id: 's3', n: 'a' }], last: 'main' };
    const g = await addRun('S5b-gap', { FAKE_OSA_NAME: JSON.stringify('x') }, { slotsObj: gap });
    check('S5b2 空出来的 s2 先补上', g.r.out === 's2\n', g.r.out);
  }
  // S5d 取消 / 没给假 osascript
  {
    const { k, r } = await addRun('S5d-cancel', { FAKE_OSA_NAME_CANCEL: '1' });
    check('S5d 起名框点取消:退出码 1,标准输出没有东西,没有 slots.json', r.code === 1 && r.out === '' && !exists(path.join(k.root, 'slots.json')), { code: r.code, out: r.out });
    const c2 = await addRun('S5d-cancel2', { FAKE_OSA_NAME_CANCEL: '1' }, { slotsObj: TWO });
    check('S5d 已有清单时取消:slots.json 没被改', c2.r.code === 1 && read(path.join(c2.k.root, 'slots.json')) === JSON.stringify(TWO) + '\n');
    const n = await addRun('S5d-noosa', {}, { noOsa: true });
    check('S5d 测试模式没给假 osascript:退出码 1,标准输出没有东西,什么都没建;日志文件里有一行说明', n.r.code === 1 && n.r.out === '' && walk(n.k.root).length === 0 && /没给假 osascript/.test(read(n.k.log) || ''), { code: n.r.code, out: n.r.out, files: walk(n.k.root) });
  }
  // S5f 不许的用法
  {
    const k = mkCase('S5f'); const ports = twoPorts();
    const before = walk(k.C);
    const a = await runOnce(LAUNCHER, envFor(k, { ports, slots: true, extra: osaEnv(k, { FAKE_OSA_NAME: '"x"' }, { front: false }) }), ['--add-account', '--slot=s2'], 15000);
    check('S5f --add-account 和 --slot 一起给:退出 2,什么都没建,假 osascript 没被调用', a.code === 2 && /--add-account/.test(a.err) && JSON.stringify(walk(k.C)) === JSON.stringify(before) && osaCalls(k).length === 0, { code: a.code, err: a.err, now: walk(k.C) });
    const b = await runOnce(LAUNCHER, envFor(k, { ports, extra: osaEnv(k, { FAKE_OSA_NAME: '"x"' }, { front: false }) }), ['--add-account'], 15000);
    check('S5f 测试模式没设 FSA_TEST_SLOTS 却用 --add-account:退出 2,假 HOME 里什么都没建(不会写到真的位置),假 osascript 没被调用', b.code === 2 && JSON.stringify(walk(k.C)) === JSON.stringify(before) && osaCalls(k).length === 0, { code: b.code, err: b.err, now: walk(k.C) });
    const c = await runOnce(LAUNCHER, envFor(k, { ports, slots: true, extra: osaEnv(k, { FAKE_OSA_NAME: '"x"' }, { front: false }) }), ['--slot=main', '--add-account'], 15000);
    check('S5f --slot=main 和 --add-account(顺序反过来):也是退出 2', c.code === 2 && osaCalls(k).length === 0, { code: c.code });
  }
  // S5g 清单读坏了:不加账号、不覆盖
  {
    const { k, r } = await addRun('S5g', { FAKE_OSA_NAME: JSON.stringify('x') }, { slotsObj: '{"v":1,"slots":[{"id":"main"' });
    check('S5g slots.json 读坏了:--add-account 退出 1,标准输出没有东西,文件原样不动(不覆盖)', r.code === 1 && r.out === '' && read(path.join(k.root, 'slots.json')) === '{"v":1,"slots":[{"id":"main"', { code: r.code, out: r.out, err: r.err });
  }
  // S5h 写不进去
  {
    const { k, r } = await addRun('S5h', { FAKE_OSA_NAME: JSON.stringify('账号丙') }, { pre: async k => { fs.chmodSync(k.root, 0o500); } });
    fs.chmodSync(k.root, 0o700);
    check('S5h 配置目录写不进去:退出码 1,标准输出没有东西,没有留下 slots.json 或临时文件;日志里是错误码、没有名字', r.code === 1 && r.out === '' && walk(k.root).length === 0 && /账号清单没能存下:EACCES/.test(read(k.log) || '') && !/账号丙/.test(read(k.log) || ''), { code: r.code, out: r.out, files: walk(k.root), log: read(k.log) });
  }
  // S5c 选「添加账号…」:前台启动、两个账号
  {
    const k = mkCase('S5c'); writeSlots(k.root, TWO);
    const ports = twoPorts();
    const env = envFor(k, { ports, slots: true, chrome: coldChromeOf(k), cold: true, extra: osaEnv(k, { FAKE_OSA_CHOOSE: 'ADD', FAKE_OSA_NAME: JSON.stringify('账号丁') }) });
    const r = await runOnce(LAUNCHER, env, [], 40000);
    const calls = osaCalls(k);
    const kid = await reapChild(k, ports[0]);
    check('S5c 选「添加账号…」:先选择框,再起名框,没有读键', calls.map(c => c.kind).join() === 'choose,name', calls.map(c => c.kind));
    const j = sj(k);
    check('S5c 新增 s3(名字账号丁),last = s3,起的子进程是 --slot=s3,入口退出码 0', r.code === 0 && j.slots.length === 3 && j.slots[2].id === 's3' && j.slots[2].n === '账号丁' && j.last === 's3' && /--slot=s3$/.test(kid.cmd) && !/账号/.test(kid.cmd), { code: r.code, j, kid });
    check('S5c 新账号的登录文件夹在 slots/s3/', exists(path.join(k.root, 'slots', 's3', 'chrome-profile')), walk(k.root));
    check('S5c 名字没进日志、通知、入口输出', !/账号丁/.test((read(k.log) || '') + (read(k.notify) || '') + r.out + r.err));
    // 取消起名:当取消,什么都没起,清单不变
    const k2 = mkCase('S5c2'); writeSlots(k2.root, TWO);
    const r2 = await runOnce(LAUNCHER, envFor(k2, { ports: twoPorts(), slots: true, chrome: coldChromeOf(k2), cold: true, extra: osaEnv(k2, { FAKE_OSA_CHOOSE: 'ADD', FAKE_OSA_NAME_CANCEL: '1' }) }), [], 40000);
    check('S5c 选了「添加账号…」但起名框点了取消:退出码 0,什么都没起,slots.json 没被改', r2.code === 0 && JSON.stringify(walk(k2.root)) === JSON.stringify(['slots.json']) && read(path.join(k2.root, 'slots.json')) === JSON.stringify(TWO) + '\n', { code: r2.code, files: walk(k2.root) });
    // 选「添加账号…」后写不进清单:不起账号,退出 1
    const k3 = mkCase('S5c3'); writeSlots(k3.root, TWO);
    const ports3 = twoPorts();
    const env3 = envFor(k3, { ports: ports3, slots: true, chrome: coldChromeOf(k3), cold: true, extra: osaEnv(k3, { FAKE_OSA_CHOOSE: 'ADD', FAKE_OSA_NAME: JSON.stringify('x') }) });
    fs.chmodSync(k3.root, 0o500);
    const r3 = await runOnce(LAUNCHER, env3, [], 40000);
    fs.chmodSync(k3.root, 0o700);
    check('S5c 选「添加账号…」、清单写不进去:退出码 1,不起账号(没有 pid 文件)', r3.code === 1 && !exists(path.join(k3.root, `launcher-${ports3[0]}.pid`)) && read(path.join(k3.root, 'slots.json')) === JSON.stringify(TWO) + '\n', { code: r3.code, files: walk(k3.root) });
  }
  // S5e ⌥ 路径:只有 main、读键回 1 → 不弹选择框,直接起名
  {
    const k = mkCase('S5e');
    const ports = twoPorts();
    const env = envFor(k, { ports, slots: true, chrome: coldChromeOf(k), cold: true, extra: osaEnv(k, { FAKE_OSA_KEY: '1', FAKE_OSA_NAME: JSON.stringify('账号丁') }) });
    const r = await runOnce(LAUNCHER, env, [], 40000);
    const calls = osaCalls(k);
    const kid = await reapChild(k, ports[0]);
    check('S5e 只有 main、按住 ⌥(读键回 1):假 osascript 记录是「读键、起名」,没有选择框', calls.map(c => c.kind).join() === 'key,name', calls.map(c => c.kind));
    const j = sj(k);
    check('S5e 新增 s2(名字账号丁),last = s2,起 --slot=s2 的子进程,入口退出码 0;日志有「按住了 ⌥,走加账号」', r.code === 0 && j.slots.length === 2 && j.slots[1].id === 's2' && j.last === 's2' && /--slot=s2$/.test(kid.cmd) && lines(k.log).map(stripTime).includes('前台启动:按住了 ⌥,走加账号'), { code: r.code, j, kid });
    // 按了 ⌥ 但起名取消
    const k2 = mkCase('S5e2');
    const r2 = await runOnce(LAUNCHER, envFor(k2, { ports: twoPorts(), slots: true, chrome: coldChromeOf(k2), cold: true, extra: osaEnv(k2, { FAKE_OSA_KEY: '1', FAKE_OSA_NAME_CANCEL: '1' }) }), [], 40000);
    check('S5e 按了 ⌥ 但起名框点取消:退出码 0,什么都没起、没建任何文件', r2.code === 0 && walk(k2.root).length === 0, { code: r2.code, files: walk(k2.root) });
    // 按了 ⌥ 时 main 正开着:只弹「请先 ⌘Q」
    const k3 = mkCase('S5e3'); const p3 = twoPorts();
    const prof = path.join(k3.root, 'chrome-profile'); fs.mkdirSync(prof, { recursive: true });
    const lock = sleeper(['--', `--user-data-dir=${prof}`]); await sleep(250);
    fs.symlinkSync(`somehost-${lock.pid}`, path.join(prof, 'SingletonLock'));
    const r3 = await runOnce(LAUNCHER, envFor(k3, { ports: p3, slots: true, chrome: coldChromeOf(k3), cold: true, extra: osaEnv(k3, { FAKE_OSA_KEY: '1', FAKE_OSA_NAME: JSON.stringify('x') }) }), [], 20000);
    const c3 = osaCalls(k3);
    check('S5e 按了 ⌥ 但 main 正开着:读键一次、「好」框一次,不起名、不加账号', r3.code === 0 && c3.map(c => c.kind).join() === 'key,note' && !exists(path.join(k3.root, 'slots.json')), { code: r3.code, kinds: c3.map(c => c.kind) });
    try { lock.kill('SIGKILL'); } catch {}
  }
});

// ═════════════ S6. 同传拉起的路:没有 --slot、不是前台,有两个账号时直接开上次用的,不弹框、不 spawn ═════════════
await run('S6', async () => {
  const coldChrome = ck => { const d = path.join(ck.C, 'fake-chrome.app'); fs.mkdirSync(d, { recursive: true }); return d; };
  const start = async (name, slotsObj, extraArgs = []) => {
    const k = mkCase(name);
    if (slotsObj != null) writeSlots(k.root, slotsObj);
    const ports = twoPorts();
    const L = startKeep(LAUNCHER, envFor(k, { ports, slots: true, chrome: coldChrome(k), cold: true, extra: osaEnv(k, { FAKE_OSA_KEY: '1', FAKE_OSA_CHOOSE: '1' }, { front: false }) }), extraArgs);   // 假 osascript 在、但不是前台启动:一次都不该被调用
    await waitFor(() => exists(path.join(k.root, `launcher-${ports[0]}.pid`)), 15000);
    return { k, ports, L };
  };
  {
    const { k, ports, L } = await start('S6a', TWO);
    check('S6a 两个账号、没有 --slot:在本进程里直接当 last(s2):日志带 [s2] 前缀、slots/s2/chrome-profile 有、root/chrome-profile 没有', exists(path.join(k.root, 'slots', 's2', 'chrome-profile')) && !exists(path.join(k.root, 'chrome-profile')) && lines(k.log).every(l => stripTime(l).startsWith('[s2] ')), { files: walk(k.root), log: lines(k.log) });
    check('S6a 假 osascript 的记录是空的(没读键、没弹框)', osaCalls(k).length === 0 && !exists(path.join(k.C, 'osa.log')), osaCalls(k));
    check('S6a pid 文件里是这个进程自己(没有 spawn 子进程、没有退出)', read(path.join(k.root, `launcher-${ports[0]}.pid`)) === String(L.c.pid) && L.code == null);
    const kids = spawnSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).stdout.split('\n').filter(l => new RegExp(`^\\s*\\d+\\s+${L.c.pid}\\s`).test(l));
    check('S6a 这个 launcher 没有任何子进程(测试里没有 caffeinate)', kids.length === 0, kids);
    await L.stop();
  }
  {
    const { k, L } = await start('S6b-last不在清单里', { v: 1, slots: [{ id: 'main', n: '账号甲' }, { id: 's2', n: '账号乙' }], last: 's7' });
    check('S6b last 不在清单里:开 main(root/chrome-profile,日志没有前缀)', exists(path.join(k.root, 'chrome-profile')) && !exists(path.join(k.root, 'slots')) && lines(k.log).every(l => !stripTime(l).startsWith('[')), { files: walk(k.root), log: lines(k.log) });
    await L.stop();
  }
  {
    const { k, L } = await start('S6b-读坏了', '{"v":1,"slots":[{"id":"main"');
    const lg = lines(k.log).map(stripTime);
    check('S6b slots.json 读坏了:开 main,日志有一行「账号清单读不了,当作只有一个账号」', exists(path.join(k.root, 'chrome-profile')) && lg.includes('账号清单读不了,当作只有一个账号'), lg);
    await L.stop();
  }
  for (const [label, obj] of [['v 不是 1', { v: 2, slots: [{ id: 'main' }, { id: 's2' }], last: 's2' }], ['slots 不是数组', { v: 1, slots: 'x', last: 's2' }]]) {
    const { k, L } = await start('S6b-' + label.replace(/\W+/g, ''), obj);
    check(`S6b slots.json ${label}:当作只有 main,有那一行日志`, exists(path.join(k.root, 'chrome-profile')) && lines(k.log).map(stripTime).includes('账号清单读不了,当作只有一个账号'));
    await L.stop();
  }
  {
    const { k, L } = await start('S6b-含坏项', { v: 1, slots: [{ id: 's2', n: 5 }, { id: 'zzz' }, { id: 's2', n: '重复' }, { id: 's3', n: '账号乙' }], last: 's3' });
    check('S6b 清单里缺 main 会补上、不合格的 id 丢掉、重复的去掉:last=s3 有效,开 s3', exists(path.join(k.root, 'slots', 's3', 'chrome-profile')) && lines(k.log).every(l => stripTime(l).startsWith('[s3] ')), { files: walk(k.root) });
    await L.stop();
  }
  {
    const { k, L } = await start('S6c', { v: 1, slots: [{ id: 'main', n: '账号甲' }], last: 'main' });
    check('S6c 只有 main:开 main,日志没有前缀,没有 slots/ 目录', exists(path.join(k.root, 'chrome-profile')) && !exists(path.join(k.root, 'slots')) && lines(k.log).every(l => !stripTime(l).startsWith('[')));
    await L.stop();
  }
  {
    const k = mkCase('S6d');
    writeSlots(k.root, TWO);
    const r = await runOnce(LAUNCHER, envFor(k, { ports: twoPorts(), slots: true }), [], 20000);
    check('S6d 没有 Chrome(不用 COLD):退出码 1(和今天一样),日志带 [s2] 前缀', r.code === 1 && /\[s2\] 出错:没有找到 Google Chrome/.test(read(k.log) || ''), { code: r.code, log: read(k.log) });
  }
});

// ═════════════ S7. 测试模式下新代码默认全关 ═════════════
await run('S7', async () => {
  // S7a 不设 FSA_TEST_SLOTS,但 SUPPORT 的位置(假 HOME 的真位置)放了两个账号的 slots.json:不读它;--slot=s2 退出 2
  const k = mkCase('S7a');
  const fakeSupport = path.join(k.home, 'Library', 'Application Support', 'FlashSaleHelper');
  writeSlots(fakeSupport, TWO);
  const ports = twoPorts();
  const dbg = await fakeDebugPort(ports[0]);
  const r = await runOnce(LAUNCHER, envFor(k, { ports, plain: true }), ['--slot=s2'], 15000);
  check('S7a 不设 FSA_TEST_SLOTS:--slot=s2 退出 2(清单没读)', r.code === 2 && /没有这个账号/.test(r.err), r);
  const L = startKeep(LAUNCHER, envFor(k, { ports, plain: true }), []);
  const took = await waitFor(() => /重新接管/.test(read(k.log) || ''), 15000);
  await sleep(500);
  check('S7a 不设 FSA_TEST_SLOTS、口上有别人的 Chrome:接管(保险没开),日志没有前缀', !!took && !/不接管/.test(read(k.log) || '') && lines(k.log).every(l => !stripTime(l).startsWith('[')), read(k.log));
  check('S7a 假 HOME 里的 slots.json 没被改', read(path.join(fakeSupport, 'slots.json')) === JSON.stringify(TWO) + '\n');
  await L.stop();
  await dbg.close();
  // S7b 测试开关:FSA_TEST_SLOTS 设成空串 = 没设
  const k2 = mkCase('S7b'); writeSlots(k2.root, TWO);
  const r2 = await runOnce(LAUNCHER, envFor(k2, { ports: twoPorts(), plain: true, extra: { FSA_TEST_SLOTS: '' } }), ['--slot=s2'], 15000);
  check('S7b FSA_TEST_SLOTS 设成空串:当没设,--slot=s2 退出 2', r2.code === 2, r2);
  // S7c 不设 FSA_TEST_SLOTS,但设了 FSA_TEST_FRONT、FSA_TEST_OSASCRIPT,假 HOME 里放了两个账号的清单:账号功能全关,不是前台、不读清单、不弹框、不读键
  const k3 = mkCase('S7c');
  writeSlots(path.join(k3.home, 'Library', 'Application Support', 'FlashSaleHelper'), TWO);
  const r3 = await runOnce(LAUNCHER, envFor(k3, { ports: twoPorts(), plain: true, extra: osaEnv(k3, { FAKE_OSA_KEY: '1', FAKE_OSA_CHOOSE: '2' }) }), [], 15000);
  check('S7c 没设 FSA_TEST_SLOTS 却设了 FSA_TEST_FRONT 和假 osascript:假 osascript 一次都没被调用(没读键、没弹框),和没改的一样(没有 Chrome 退出 1,日志没有前缀)', r3.code === 1 && osaCalls(k3).length === 0 && lines(k3.log).every(l => !stripTime(l).startsWith('[')) && /没有找到 Google Chrome/.test(read(k3.log) || ''), { code: r3.code, calls: osaCalls(k3), log: lines(k3.log) });
  // S7d 设了 FSA_TEST_SLOTS、两个账号,没设 FSA_TEST_FRONT:不是前台,不弹框(开 last)——S6a 已经测;这里再确认带了假 osascript 的情形下 --add-account 以外的启动都不碰它
  const k4 = mkCase('S7d'); writeSlots(k4.root, TWO);
  const r4 = await runOnce(LAUNCHER, envFor(k4, { ports: twoPorts(), slots: true, extra: osaEnv(k4, { FAKE_OSA_KEY: '1', FAKE_OSA_CHOOSE: '1' }, { front: false }) }), [], 15000);
  check('S7d 设了 FSA_TEST_SLOTS、两个账号、没设 FSA_TEST_FRONT:不弹框、不读键(假 osascript 一次都没被调用),在本进程里开 last(这里没有 Chrome 退出 1)', r4.code === 1 && osaCalls(k4).length === 0 && /\[s2\] 出错:没有找到 Google Chrome/.test(read(k4.log) || ''), { code: r4.code, calls: osaCalls(k4), log: read(k4.log) });
  // S7e FSA_TEST_FRONT 不是 1(比如 true)不算
  const k5 = mkCase('S7e'); writeSlots(k5.root, TWO);
  const r5 = await runOnce(LAUNCHER, envFor(k5, { ports: twoPorts(), slots: true, extra: osaEnv(k5, { FAKE_OSA_CHOOSE: '1' }, { front: false }) }), [], 15000);
  const r6 = await runOnce(LAUNCHER, envFor(k5, { ports: twoPorts(), slots: true, extra: { ...osaEnv(k5, { FAKE_OSA_CHOOSE: '1' }, { front: false }), FSA_TEST_FRONT: 'true' } }), [], 15000);
  check('S7e FSA_TEST_FRONT=true(不是 1)不算前台启动:不弹框', r6.code === 1 && osaCalls(k5).length === 0, { code: r6.code, calls: osaCalls(k5) });
});

// ═════════════ S8. 全目录搜账号名:只能出现在 slots.json 和假 osascript 的调用记录(osa.log)里 ═════════════
await run('S8', async () => {
  const names = ['账号甲', '账号乙', '账号丙', '账号丁'];
  const hits = [];
  let nfiles = 0;
  const scan = d => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) scan(p);
      else if (e.isFile()) { nfiles++; let t = ''; try { t = fs.readFileSync(p, 'utf8'); } catch {} if (names.some(n => t.includes(n) || e.name.includes(n)) && !/^(slots\.json|osa\.log)$/.test(e.name)) hits.push(p); }
      else if (e.name.includes('账号')) hits.push(p);
    }
    if (names.some(n => path.basename(d).includes(n))) hits.push(d);
  };
  scan(WORK);
  info('扫了', nfiles, '个文件');
  check('S8 整个工作目录里,含账号名的文件只有 slots.json 和 osa.log(运行日志、通知、控制记录、pid、密钥、别的文件名里都没有)', nfiles > 0 && hits.length === 0, hits);
  const psAll = spawnSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8' }).stdout;
  const mine = psAll.split('\n').filter(l => l.includes(WORK)).join('\n');   // 只看命令行里带本测试工作目录的(别的人的进程不算)
  check('S8 进程列表里命令行带本工作目录的,没有一条带账号名(名字没有漏进命令行)', !names.some(n => mine.includes(n)), mine.split('\n').filter(l => names.some(n => l.includes(n))).slice(0, 3));
  check('S8 没有留下这次测试起的 launcher 子进程(命令行里带 --slot= 和本工作目录)', !psAll.split('\n').some(l => /launcher\.mjs/.test(l) && /--slot=/.test(l) && l.includes(WORK)), psAll.split('\n').filter(l => l.includes(WORK)).slice(0, 3));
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
