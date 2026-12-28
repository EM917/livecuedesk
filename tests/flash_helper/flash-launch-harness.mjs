#!/usr/bin/env node
// 闪购助手测试启动包装(0.9.3 起)。测试一律用它启动 launcher.mjs,不要直接跑、也不要手动设 FSA_*。
//
// 它做的事:
//   1. 挑两个随机空闲端口(Chrome 调试口、中控接口口),绝不会是 9333、9334;
//   2. 先用 launcher 自己的检查查一遍要用的所有路径(node launcher.mjs --check-config <目录、run.json、输出文件>,
//      带和下面一样的 FSA_*,FSA_SCRIPT 指到不存在的文件):不通过(退出码 2)就停,什么目录、文件都不建,也不起 Chrome。
//      没给 --dir 时先拿系统临时目录下的占位名查,建好临时目录以后用真名再查一遍;
//   3. 建一个临时目录(或用 --dir 给的目录),Chrome 配置、控制密钥、运行日志、控制记录、点击记录(0.10 起)、pid 文件、
//      语言文件 lang.json 和系统通知记录 notify.log(0.11 起;测试模式下系统通知不弹,记进这个文件)都在里面;
//   4. 起一个无头 Chrome(--user-data-dir 指到这个目录),等它的调试口能连上;
//   5. 带 FSA_TEST=1 和全部 FSA_* 启动 launcher.mjs(launcher 自己还会再查一遍,有一项不对就不启动,退出码 2);
//   6. 把端口、路径、进程号写成 JSON(--info,默认 <目录>/run.json),测试脚本从这里读;
//   7. Ctrl-C / SIGTERM / launcher 退出 / Chrome 退出时:只按进程号结束它自己起的 launcher 和 Chrome;
//      临时目录删掉(用了 --dir 或 --keep 时保留)。退出码跟着 launcher。
//   SIGUSR2 = 模拟热更新:只结束 launcher、等它退干净,再用同样的环境起一个新的;Chrome 和目录都不动。
//      run.json 里的 launcherPid 换成新的,launcherSwaps 加 1。--swap-gap <毫秒>:旧的退了以后先等这么久再起新的
//      (模拟换版本时中间没有闪购助手的那一段;旧的退了、新的还没起来时 run.json 里 launcherPid 还是旧的)。
//   --cdp-proxy(0.10 起):launcher 不直接连 Chrome,连本包装开的一个 TCP 转发口(FSA_PORT 就是它),这样可以只弄断连接、Chrome 不动。
//      run.json 里 cdpPort 还是 Chrome 真的端口(测试自己连它),launcherCdpPort 是转发口,proxyCtlPort 是控制口:GET /drop 掐断现有连接
//      (新的照常)、/hang 现有连接不掐断、但两边都不再转发(半死的连接)、/refuse 掐断并停止监听(端口连不上)、/accept 重新监听、
//      /dropnext/<n> 下一条 WebSocket 连接收到第 n 段数据时掐断(n=0 取消,用来准确地断在重连的某一步),/stats 回 {conns, hung, accepted, upBytes}。
//      --proxy-refused 启动时转发口不监听(要 /accept 才开);--proxy-dropnext <n> 启动前就设好 /dropnext/<n>。
//   --wait-launcher(0.10 起):Chrome 退出时不马上结束 launcher,等它自己退(最多 40 秒),用来测 launcher 自己的判断。
//      /stall-list/<毫秒>:之后每个 GET /json/list 都压这么久才转给 Chrome(0 取消;模拟 Chrome 正忙、列表读不到)。
//   --cold(FSA_TEST_COLD,0.10 起):launcher 当作专用 Chrome 没开、由它来开(不真的开)。配 --cdp-proxy --proxy-refused 用:测试自己在这个 Chrome 里开起始页,
//      再 /accept,launcher 就像正式运行时那样连上一个从命令行开了起始页、它不知道是哪个标签页的 Chrome。
//   --no-chrome-pid(FSA_TEST_NO_PID)launcher 问不到 Chrome 的进程号;--no-chrome-app 告诉 launcher 的 Chrome.app 位置不存在,保证它开不了真的 Chrome。
//
// 用法:
//   node tests/flash_helper/flash-launch-harness.mjs --url http://127.0.0.1:<端口>/<模拟页> [--match '<正则>'] [--script <脚本>]
//                            [--dir <目录>] [--keep] [--info <文件>] [--control-log-max <字节>] [--click-log-max <字节>] [--swap-gap <毫秒>]
//                            [--cdp-proxy] [--wait-launcher]
//   --url     launcher 打开的页面,只能是本机地址或 file://(launcher 会再查)
//   --match   哪些页面算 LIVE Manager,默认 = ^ + --url 去掉 ? 以后的部分
//   --start-match  哪些页面算 Partner Center(FSA_START_MATCH,0.10 起),不给就是 launcher 的默认
//   --shop-match   哪些地址算 TikTok 的网站(FSA_SHOP_MATCH,0.10 起);--fallback-url 启动页打不开时改开哪里(FSA_FALLBACK_URL,0.10 起,只能是本机地址)
//   --script  注入的脚本,默认 app 目录上一级的 tiktok-flash-sale-autoroll.user.js(只读)
//   --dir     用这个目录(不存在就建),退出时不删。同一个目录再跑一次 = 模拟"重启闪购助手":配置、密钥文件、记录都还在
//   --slots-root <目录> --slot <编号>(账号功能的测试,0.11.7 起):<目录> 当账号根(launcher 的 FSA_TEST_SLOTS,里面放 slots.json,账号的文件在 <目录>/slots/<编号>/ 下),--slot 是 launcher 的 --slot=<编号>;
//      无头 Chrome 的配置目录也开在这个账号的登录文件夹里(main = <目录>/chrome-profile,别的 = <目录>/slots/<编号>/chrome-profile),launcher 才认它是自己的
//   --control-log-max  控制记录满多少字节轮转(测试轮转用);--click-log-max 点击记录的(0.10 起)
//
// Copyright (c) 2026 Elon Mei (EM917). MIT 许可证,全文见 LICENSE。

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LAUNCHER = path.join(HERE, '..', '..', 'flash', 'launcher.mjs');
const REAL_PORTS = [9333, 9334, 9335, 9336, 9337, 9338];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const die = msg => { console.error(`[test-launch] ${msg}`); process.exit(2); };

const opts = {};
{
  const a = process.argv.slice(2);
  const flags = new Set(['keep', 'cdp-proxy', 'wait-launcher', 'proxy-refused', 'no-chrome-pid', 'no-chrome-app', 'cold']);
  for (let i = 0; i < a.length; i++) {
    if (!a[i].startsWith('--')) die(`看不懂的参数:${a[i]}`);
    const k = a[i].slice(2);
    if (flags.has(k)) opts[k] = true;
    else if (i + 1 < a.length) opts[k] = a[++i];
    else die(`--${k} 后面少了值`);
  }
}
if (!opts.url) die('必须给 --url(本机模拟页)');
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const MATCH = opts.match || '^' + escapeRe(opts.url.split('?')[0]);
const SCRIPT = path.resolve(opts.script || path.join(HERE, '..', '..', 'flash', 'tiktok-flash-sale-autoroll.user.js'));
const CHROME = process.env.FSA_CHROME || '/Applications/Google Chrome.app';

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
async function twoPorts() {
  for (;;) {
    const a = await freePort(), b = await freePort();
    if (a !== b && !REAL_PORTS.includes(a) && !REAL_PORTS.includes(b)) return [a, b];
  }
}

const [cdpPort, apiPort] = await twoPorts();
// launcher 连哪个口:平时就是 Chrome 的调试口,--cdp-proxy 时是转发口
let launcherCdpPort = cdpPort;
if (opts['cdp-proxy']) { do { launcherCdpPort = await freePort(); } while (launcherCdpPort === cdpPort || launcherCdpPort === apiPort || REAL_PORTS.includes(launcherCdpPort)); }
// 账号功能的测试(--slots-root):launcher 只认「这个账号的登录文件夹」开的 Chrome(main = <根>/chrome-profile,别的 = <根>/slots/<id>/chrome-profile),
// 所以无头 Chrome 的配置目录要开在那里,不能开在 --dir 里。不给 --slots-root 时一点没变。不给 --slot 当 main(清单里有多个账号时 launcher 会开「上次用的」,那种用法要自己给 --slot)
const slotProfile = () => opts['slots-root'] ? path.join(path.resolve(opts['slots-root']), ...((opts.slot && opts.slot !== 'main') ? ['slots', opts.slot] : []), 'chrome-profile') : null;
const filesIn = d => ({
  profile: slotProfile() || path.join(d, 'chrome-profile'),
  token: path.join(d, 'control-token'),
  log: path.join(d, 'launcher.log'),
  controlLog: path.join(d, 'control.log'),
  clickLog: path.join(d, 'click.log'),
  settings: path.join(d, 'settings.json'),
  lang: path.join(d, 'lang.json'),        // 0.11 起:语言文件(FSA_LANG_FILE)
  notify: path.join(d, 'notify.log'),     // 0.11 起:系统通知不弹,记在这里(FSA_NOTIFY_FILE)
  launcherOut: path.join(d, 'launcher.out'),
  chromeOut: path.join(d, 'chrome.out'),
});
const infoIn = d => path.resolve(opts.info || path.join(d, 'run.json'));
// 只把 FSA_TEST 和下面这些交给 launcher;本进程环境里别的 FSA_* 一律不传
const envFor = (f, script) => Object.assign(Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('FSA_'))), {
  FSA_TEST: '1', FSA_URL: opts.url, FSA_MATCH: MATCH, FSA_PORT: String(launcherCdpPort), FSA_STATUS_PORT: String(apiPort),
  FSA_PROFILE: f.profile, FSA_SCRIPT: script, FSA_TOKEN_FILE: f.token, FSA_LOG: f.log, FSA_CONTROL_LOG: f.controlLog, FSA_CLICK_LOG: f.clickLog, FSA_SETTINGS: f.settings,
  FSA_LANG_FILE: f.lang, FSA_NOTIFY_FILE: f.notify,
  FSA_CHROME: CHROME,
  ...(opts['control-log-max'] ? { FSA_CONTROL_LOG_MAX: String(opts['control-log-max']) } : {}),
  ...(opts['click-log-max'] ? { FSA_CLICK_LOG_MAX: String(opts['click-log-max']) } : {}),
  ...(opts['start-match'] ? { FSA_START_MATCH: opts['start-match'] } : {}),
  ...(opts['shop-match'] ? { FSA_SHOP_MATCH: opts['shop-match'] } : {}),
  ...(opts['fallback-url'] ? { FSA_FALLBACK_URL: opts['fallback-url'] } : {}),
  ...(opts['no-chrome-pid'] ? { FSA_TEST_NO_PID: '1' } : {}),
  ...(opts.cold ? { FSA_TEST_COLD: '1' } : {}),
  ...(opts['slots-root'] ? { FSA_TEST_SLOTS: path.resolve(opts['slots-root']) } : {}),   // 账号功能的测试开关(只给要测账号的那一条用)
  ...(opts['no-chrome-app'] ? { FSA_CHROME: '/nonexistent/no-such-chrome.app' } : {}),
});
// 先让 launcher 自己查路径(同样的环境,脚本指到不存在的文件:就算检查被跳过,它也不会往下走)。不通过就退出 2
const checkPaths = d => {
  const f = filesIn(d);
  const r = spawnSync(process.execPath, [LAUNCHER, '--check-config', d, infoIn(d), f.launcherOut, f.chromeOut],
    { env: envFor(f, '/nonexistent/fsa-test-launch-check.user.js'), encoding: 'utf8', timeout: 20000 });
  if (r.status === 0) return true;
  process.stderr.write(r.stderr || r.stdout || `[test-launch] 路径检查没通过(退出码 ${r.status})\n`);
  return false;
};
const ownDir = !opts.dir;
let dir;
if (ownDir) {
  if (!checkPaths(path.join(os.tmpdir(), 'fsa-test-XXXXXX'))) die('路径检查没通过,什么都没建');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fsa-test-'));
  if (!checkPaths(dir)) { try { fs.rmdirSync(dir); } catch {} die('路径检查没通过,什么都没建'); }
} else {
  dir = path.resolve(opts.dir);
  if (!checkPaths(dir)) die('路径检查没通过,什么都没建');
  fs.mkdirSync(dir, { recursive: true });
}
const files = filesIn(dir);
const infoFile = infoIn(dir);
const info = { dir, cdpPort, launcherCdpPort, apiPort, url: opts.url, match: MATCH, script: SCRIPT, ...files, chromePid: null, launcherPid: null, startedAt: new Date().toISOString() };
const writeInfo = () => fs.writeFileSync(infoFile, JSON.stringify(info, null, 2) + '\n');

// 无头 Chrome:自己的配置目录、随机调试口;这个进程号只有本包装会去结束。
// --disable-features=MacAppCodeSignClone:不然 macOS 上每起一次,系统临时目录里就多一份 Chrome 副本,没人删(见 tests/test_i18n_dom.py 的 _chrome_argv)
const chromeOut = fs.openSync(files.chromeOut, 'a');
const chrome = spawn(path.join(CHROME, 'Contents', 'MacOS', 'Google Chrome'), [
  '--headless', '--mute-audio', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${files.profile}`,   // 静音:页面脚本的报警声不能从测试机的喇叭出来(主播可能正在直播)
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--password-store=basic', '--use-mock-keychain', '--disable-features=MacAppCodeSignClone',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  'about:blank',
], { stdio: ['ignore', chromeOut, chromeOut] });
info.chromePid = chrome.pid;
writeInfo();

let launcher = null, exiting = false, swapping = false;
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function shutdown(code) {
  if (exiting) return;
  exiting = true;
  for (const c of [launcher, chrome]) if (c && c.exitCode == null && c.signalCode == null) { try { c.kill('SIGTERM'); } catch {} }
  for (let i = 0; i < 50 && [launcher, chrome].some(c => c && c.pid && alive(c.pid) && c.exitCode == null && c.signalCode == null); i++) await sleep(100);
  for (const c of [launcher, chrome]) if (c && c.exitCode == null && c.signalCode == null) { try { c.kill('SIGKILL'); } catch {} }
  info.endedAt = new Date().toISOString();
  info.exitCode = code;
  if (ownDir && !opts.keep) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
  else { try { writeInfo(); } catch {} }
  process.exit(code);
}
process.on('SIGINT', () => shutdown(130));
process.on('SIGTERM', () => shutdown(143));
chrome.on('exit', () => { if (!launcher) shutdown(1); });

let ok = false;
for (let i = 0; i < 100 && !ok && chrome.exitCode == null; i++) {
  try { ok = (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).ok; } catch {}
  if (!ok) await sleep(200);
}
if (!ok) { console.error('[test-launch] 无头 Chrome 没起来'); await shutdown(1); }

// --cdp-proxy:launcher 和 Chrome 之间的 TCP 转发(只在测试里有)
if (opts['cdp-proxy']) {
  const conns = new Set();
  let accepted = 0, upBytes = 0, listening = false, dropAt = Number(opts['proxy-dropnext']) || 0, stallList = 0;
  const pair = c => {
    const e = { c, u: net.connect(cdpPort, '127.0.0.1'), hung: false };
    accepted++;
    conns.add(e);
    let chunks = 0, isWs = false;
    c.on('data', d => {
      // 升级成 WebSocket 的那个请求不一定是这条连接的第一段:HTTP 客户端可能复用刚问过 /json/version 的连接
      if (!isWs && d.subarray(0, 14).toString() === 'GET /devtools/') { isWs = true; chunks = 0; }
      chunks++;
      if (isWs && dropAt && chunks >= dropAt) { dropAt = 0; c.destroy(); e.u.destroy(); return; }
      if (!isWs && stallList && d.subarray(0, 14).toString() === 'GET /json/list') { const ms = stallList; setTimeout(() => { if (!c.destroyed) { upBytes += d.length; e.u.write(d); } }, ms); return; }
      if (!e.hung) { upBytes += d.length; e.u.write(d); }
    });
    e.u.on('data', d => { if (!e.hung) c.write(d); });
    const end = () => { c.destroy(); e.u.destroy(); conns.delete(e); };
    for (const x of [c, e.u]) { x.on('close', end); x.on('error', end); }
  };
  let srv = null;
  const listen = () => new Promise((res, rej) => { srv = net.createServer(pair); srv.once('error', rej); srv.listen(launcherCdpPort, '127.0.0.1', () => { listening = true; res(); }); });
  const dropAll = () => { for (const e of [...conns]) { e.c.destroy(); e.u.destroy(); } };
  if (!opts['proxy-refused']) await listen();
  const ctl = http.createServer(async (rq, rs) => {
    const cmd = (rq.url || '').slice(1);
    if (cmd === 'drop') dropAll();
    else if (cmd === 'hang') { for (const e of conns) e.hung = true; }
    else if (cmd.startsWith('dropnext/')) dropAt = Number(cmd.slice(9)) || 0;
    else if (cmd.startsWith('stall-list/')) stallList = Number(cmd.slice(11)) || 0;
    else if (cmd === 'refuse') { if (listening) { listening = false; await new Promise(r => { srv.close(r); dropAll(); }); } }
    else if (cmd === 'accept') { if (!listening) await listen(); }
    else if (cmd !== 'stats') { rs.writeHead(404); rs.end(); return; }
    rs.writeHead(200, { 'Content-Type': 'application/json' });
    rs.end(JSON.stringify({ conns: [...conns].filter(e => !e.hung).length, hung: [...conns].filter(e => e.hung).length, accepted, upBytes, listening }));
  });
  await new Promise(r => ctl.listen(0, '127.0.0.1', r));
  info.proxyCtlPort = ctl.address().port;
  if (REAL_PORTS.includes(info.proxyCtlPort)) die('控制口撞上了正式端口');
  writeInfo();
}
const env = envFor(files, SCRIPT);
const out = fs.openSync(files.launcherOut, 'a');
const startLauncher = () => {
  const l = spawn(process.execPath, [LAUNCHER, ...(opts.slot ? ['--slot=' + opts.slot] : [])], { env, stdio: ['ignore', out, out] });
  launcher = l;
  info.launcherPid = l.pid;
  writeInfo();
  l.on('exit', (code, sig) => { if (l !== launcher || swapping) return; info.launcherExit = { code, signal: sig }; shutdown(code == null ? 1 : code); });
};
startLauncher();
chrome.on('exit', () => {
  if (opts['wait-launcher']) { setTimeout(() => shutdown(launcher && launcher.exitCode != null ? launcher.exitCode : 0), 40000); return; }   // l.on('exit') 会先结束
  shutdown(launcher && launcher.exitCode != null ? launcher.exitCode : 0);
});
// 模拟热更新:旧的 launcher 退干净(pid 文件删了)以后才起新的,不然新的会以为已经有一个在运行、直接退出
process.on('SIGUSR2', async () => {
  if (exiting || swapping || !launcher) return;
  swapping = true;
  const old = launcher;
  const gone = new Promise(r => (old.exitCode != null || old.signalCode != null) ? r() : old.once('exit', () => r()));
  try { old.kill('SIGTERM'); } catch {}
  await Promise.race([gone, sleep(10000)]);
  if (old.exitCode == null && old.signalCode == null) { try { old.kill('SIGKILL'); } catch {} await gone; }
  if (opts['swap-gap']) await sleep(Math.min(Number(opts['swap-gap']) || 0, 60000));
  if (exiting) return;
  info.launcherSwaps = (info.launcherSwaps || 0) + 1;
  startLauncher();
  swapping = false;
});
console.log(JSON.stringify(info));
