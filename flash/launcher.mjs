#!/usr/bin/env node
// Flash Sale Helper: opens its own Chrome window (since 0.10 it starts at the partner center and the streamer clicks through
// to LIVE Manager) and installs the script that restarts flash sales each time a LIVE Manager page is opened or refreshed.
// No Tampermonkey needed. It only uses what comes with Node (22 or later) and has no third-party dependencies.
//
// How it works: it starts Chrome with a separate profile folder and a local debugging port (127.0.0.1 only), then injects the
// script into the LIVE Manager page through that port. When that Chrome is closed, this program exits.
// That Chrome is also started with flags that stop it slowing down in the background, so the script still checks every second
// when the window is covered or not in front.
//
// It also opens a local interface for LiveCueDesk: GET http://127.0.0.1:9334/status reads the status;
// POST /start /stop /resume does the same as a person clicking the big button on the panel (it needs a local key, so a web page
// cannot send it). See docs/flash-status-contract.md.
// 0.9.3 起:
//   - 控制密钥每次启动换一把(先写好文件、再开始监听);/status 不再回任何跨域(CORS)头。
//   - 每个控制请求(接受的、拒绝的、为什么拒)都记进控制记录:~/Library/Application Support/FlashSaleHelper/control.log
//     (一行一个 JSON,权限 600,满 1 MB 轮转成 control.log.1,只留一份旧的;不记密钥、不记请求头)。
//   - 停止更好收:页面在刷新、脚本还没装好、没有页面时也收下,排队,页面脚本一起来就停(页面起来时就是停着的);
//     "两次指令不到 2 秒""刚点了开始 20 秒内"这两条不拦停止;停止本身不带"过时作废"的截止时间(一直送到为止,
//     只是每一次送的尝试过了 1.5 秒还没在页面里执行就作废、重送)。细节见 docs/flash-status-contract.md「停止」。
//     但收下停止以后又有人点了开始(页面存储里的 startedAt 比最后一次停止请求晚):以开始为准,这次停止作废(superseded)。
//     排着的停止存进 <配置目录>/pending-stop.json,闪购助手中途退出(热更新、崩溃)而 Chrome 还开着时,下次启动 3 小时内接着送。
//   - 开着就起 caffeinate -i -w <本进程号> 挡空闲睡眠,本进程一退它就跟着退。
// 0.10 起:
//   - /status 顶层多 approvals_pending(等人批准的件数,整数)和 cutoff_at(截止时间,带时区偏移的 ISO 8601,或 null),取自页面脚本。
//     products[] 多 checked(面板上的勾画成什么样,布尔),页面脚本有才有;enabled 不变。
//   - 点击记录存到本机:页面脚本在页面上点过的每一下(FSA.clickLogSince),每几秒取一次新的,追加进
//     ~/Library/Application Support/FlashSaleHelper/click.log(一行一个 JSON,权限 600,满 1 MB 轮转成 click.log.1;
//     按 seq 去重,存到第几条记在 click-log-state.json,刷新页面、换标签页、重开闪购助手都不会重复)。不影响控制请求,出错只记日志。
//   - 控制请求可以带 request_id(请求体里,或 X-FSA-Request-Id 头;规则同 source,不合规回 400 bad_request_id),
//     原样进控制记录、提示,也交给页面脚本:FSA.control(action, source, { at, request_id })。
//   - 和专用 Chrome 的连接(WebSocket)断了不再当成 Chrome 关了:先查 Chrome 还在不在,在就重连、重新接管标签页(不刷新页面),
//     接口一直开着;调试口连不上、进程也没了才退出(知道进程号时确认约 4 秒,不知道时约 12 秒)。合盖睡眠醒来也一样。细节见下面「和专用 Chrome 的连接」。
//   - 专用 Chrome 打开时先到 partner center(直接开 LIVE Manager 会落到碰巧登录着的那个主播账号),主播从那里点进 LIVE Manager(可能在新标签页)。
//     认 LIVE Manager 的规则没变,partner center 的标签页不算 LIVE Manager(/status 是 no_page)。partner center 或登录页已经开着时不会再开新的。
//     启动页地址是设置(settings.json),不是写死的;打不开时改开 Partner Center 首页;Partner Center 页面上有引导卡片;
//     有页面看起来是 LIVE Manager、地址却对不上时报警(TikTok 搬了地址就靠它发现)。见下面「起始页」「引导卡片」。
// 0.11 起(切换语言,中文 / English):
//   - 选的语言存在 ~/Library/Application Support/FlashSaleHelper/lang.json = {"lang":"zh"|"en","at":毫秒}(权限 600,先写临时文件再改名);
//     内容不对 = 中文(at 0)。settings.json 不碰。见下面「语言」。
//     还没有这个文件时(第一次用 0.11):这台电脑以前用过闪购助手 = 中文;从没用过(新装的)= 跟 macOS 的系统语言(AppleLanguages 第一项
//     zh 开头 = 中文,别的 = 英文,读不了 = 中文)。「用过」在启动一开始、写任何文件之前就看好(见下面 RAN_BEFORE);定下来的写一次
//     {lang, at: 1}(at 1 = 默认,不是人选的:人在面板或卡片上一点,at 就是现在,一定比它新)。
//   - 和页面脚本对语言:搭每 2 秒读状态(SNAPSHOT)的车,读 FSA.lang();页面的 at 新就跟页面(存进 lang.json),闪购助手的新就调一次
//     FSA.setLang(lang, at)(每换一次只调一次)。旧的页面脚本(0.10,没有 FSA.lang)什么都不做,也不记日志。
//   - 跟着语言走的只有给人看的:引导卡片(上面有「中文 | EN」开关,只认人真的点)、系统通知(标题和文字)、.app 启动脚本的两个提示框。
//     /status(字段、值、alerts 的文字)、控制记录、点击记录、运行日志、接口回的内容一律不变(还是中文)。
// 0.11.8 起(停了以后不再自己接着跑):
//   - 点了停止以后专用 Chrome 很快被强关、短时间内又打开:磁盘上留的可能还是更早一份"在运行"的存档(Chrome 把页面存储落盘有滞后),页面会照它自己接着跑。
//     闪购助手自己记一笔"这个账号最后一次停下的时间":<配置目录>/last-stop.json = {"at":毫秒,"source":…}(权限 600,先写临时文件再改名,跟账号走)。
//     下次由它自己新开专用 Chrome 时,抢在页面脚本前面把那份旧存档改成"停"(开机守门)。接管已经开着的 Chrome、重连都不上场;
//     对正在运行的页面只读,不发停止、不改它的存档。/status 的字段不变。见下面「已停止的记录」「开机守门」和 docs/flash-status-contract.md。
// 0.11.9 起(同时开两个窗口,第一小步:只管起得来、互不踩;由我在终端开第二个,没有弹框、没有桌面入口;第二小步见下):
//   - 命令行 --pair=<1|2>:第几对口。不写 = 第 1 对(调试口 9333、状态口 9334),和以前一模一样。--pair=2 必须同时带 --slot=<账号编号>、清单里要有两个以上账号:
//     第 2 对 = 调试口 9335、状态口 9336、pid 文件 launcher-9335.pid、控制密钥 control-token-9336、运行日志前缀 [编号@2]。--pair、--pair=、--pair=3 等写错的退出码 2,什么文件都不建。最多 2 个窗口。
//   - 同一个账号同时只开一个窗口:这个账号的登录文件夹已经被活着的专用 Chrome 占着、而它的调试口不是我这一对的,就拦下(通知一句、退出码 1,不碰那个 Chrome)。
//     别的账号的 Chrome 开在另一对口上不算挡路;开在我这一对口上、或认不出口的,照今天拦。
//   - 第二小步(只在 PAIRS_READY 为真时:正式运行 = pid 文件同目录有 pair2-gate-ready,确认周边工具都认得第二个窗口以后另外写上):第 1 对每 10 秒探窗口 2 的状态口,开着就在 /status 的 alerts 里放一条「中控管不到它」的 warn(不加字段);通知前面加 [窗口 1]/[窗口 2];双击入口在有窗口开着时弹框选窗口 2 的账号、加账号、关闭一个窗口(用调试接口 Browser.close),孤儿窗口各回各的对子接回。PAIRS_READY 为假时和第一小步一样。中控只管第 1 对(读 9334)。第 1 对(单账号、多账号不带 --pair)上一个后台 20 秒后还活着:照旧接手 pid 文件,再等它退最多 10 秒;等不到就问它:还回话就把 pid 文件还给它、安静退出 0;不回话(卡死了)就接手往下走、通知一次(后台小改合集);第 2 对照旧 20 秒后直接退出 1、不碰 pid 文件。
//   - 第 2 个窗口没有补丁看守(看守只认 9333)。测试用 FSA_TEST_PAIRS="调试口:状态口"(只测试模式认,第 2 对的口;正式运行设了就不启动)。
//
// ── 环境变量 / 测试模式 ──
// 正式运行(双击 .app)一个 FSA_* 都不设,全部用默认值(真的配置目录、9333、9334)。
// 测试必须设 FSA_TEST=1,并且把下面十一个全部设上;有一个没设、或者指向真的配置/端口,就不启动(退出码 2),什么都不碰:
//   FSA_URL          打开的页面:只能是本机地址(127.0.0.1 / localhost / [::1],端口不能是 9333–9338)或 file://
//   FSA_MATCH        认哪些页面是 LIVE Manager 的正则:不能匹配真的 https://shop.tiktok.com/streamer/live/…
//   FSA_PORT         Chrome 调试端口;FSA_STATUS_PORT 中控接口端口:1024–65535,不能是 9333–9338,两个不能相同
//   FSA_PROFILE      Chrome 配置目录(pid 文件放在它的上一级);FSA_TOKEN_FILE 控制密钥;FSA_LOG 运行日志;
//   FSA_CONTROL_LOG  控制记录;FSA_CLICK_LOG 点击记录、FSA_SETTINGS 设置文件(0.10 起)。这六个(先解开符号链接再比)不能在、也不能包含
//                    ~/Library/Application Support/FlashSaleHelper、~/Library/Application Support/Google(各个版本的 Chrome)
//                    或 …/Chromium,不能是 ~/Library/Logs/FlashSaleHelper*,不能是 /;已经存在的文件不能是硬链接
//                    (~ 按 HOME 和系统账户里的主目录各查一遍)。
//                    FSA_PROFILE 上一级目录里的 pid 文件、pending-stop.json、click-log-state.json、last-stop.json 也按同样的规则查。
//   FSA_SCRIPT       要注入的脚本(只读)
// 账号(各存各的 Chrome 登录):命令行 --slot=<id>(main 或 s2…;不给 = main,同传拉起且清单有两个以上账号时 = 上次用的)。账号清单 <配置目录>/slots.json,
// 不存在或只有 main = 一个账号 = 和以前一样。非 main 账号的登录文件夹、click.log、control.log、click-log-state.json、pending-stop.json、last-stop.json 在 <配置目录>/slots/<id>/ 下;
// pid 文件、控制密钥、settings.json、lang.json、运行日志共用(运行日志里非 main 账号每行加 `[id] ` 前缀)。测试专用开关 FSA_TEST_SLOTS=<绝对路径目录>:
// 打开账号功能并把这个目录当配置目录(设了它,上面那些 FSA_* 路径变量照样要设齐、照样被查,但位置按账号规则算);不设 = 账号功能全关。正式运行设了它就被拒。
// 选账号(双击 .app = 前台启动时):清单里有两个以上账号 → 弹选择框(有账号开着就只弹「请先 ⌘Q」);只有一个 → 读一次 ⌥,按住了才走加账号,没按什么都不弹、和以前一样。
// 选定后起一个带 --slot=<id> 的子进程、等它的状态口有应答再退出;取消和 30 秒没点什么都不起。命令行 --add-account:只弹起名框、写 slots.json、打印编号。
// 同传拉起、带 --slot、测试默认都不弹框。测试专用:FSA_TEST_FRONT=1 算前台启动;FSA_TEST_OSASCRIPT=<绝对路径> 用它代替系统 osascript(不设 = 一次系统 osascript 都不调用)。
// 这三个(含 FSA_TEST_SLOTS)正式运行设了就不启动。
// 测试模式下可选,正式运行不看:FSA_TEST_NO_PID=1 当作问不到 Chrome 的进程号;FSA_TEST_COLD=1 当作专用 Chrome 没开、由闪购助手来开(不真的开,包装开着的那个稍后才连得上);FSA_START_MATCH 认哪些标签页算 Partner Center(默认 = FSA_URL 去掉 ? 以后的部分);FSA_SHOP_MATCH 认哪些地址算
//   TikTok 的网站(不设 = 都不算);这两个不能匹配真的网站。FSA_FALLBACK_URL 启动页打不开时改开哪里(只能是本机地址,不设 = 不开)。
//   0.11 起:FSA_LANG_FILE 语言文件(不设 = FSA_PROFILE 上一级目录里的 lang.json);FSA_NOTIFY_FILE 系统通知不弹,改成一行一个 JSON
//   记进这个文件({at, lang, title, text},测试看通知用;不设 = 和以前一样什么都不做)。这两个路径按上面六个的规则查。
//   FSA_TEST_SYSLANG 假装的系统语言(AppleLanguages 的第一项,比如 en-US、zh-Hans-CN;只在新装、还没有 lang.json 时用得上)。
//   测试模式下不读这台电脑真的系统语言:不设 FSA_TEST_SYSLANG = 当作读不了 = 中文。
// 没设 FSA_TEST=1 却设了上面任何一个(漏了 FSA_TEST,或只设了一半):也不启动,不会一半用测试的、一半用真的。
// node launcher.mjs --check-config [别的路径…]:只做上面的检查(别的路径按同样的规则查),通过退出 0,不通过退出 2,
//   什么文件都不碰。测试包装在建任何文件、起 Chrome 之前先这样查一遍。
// 两种模式都认的可选项:FSA_CHROME(Chrome.app 的位置)、FSA_NO_CAFFEINATE=1(不起防睡眠)、
//   FSA_CONTROL_LOG_MAX、FSA_CLICK_LOG_MAX(控制记录、点击记录满多少字节轮转,默认都是 1048576)。测试模式下不弹系统通知。
// 测试不要手动设这些,用包装:node app/test-launch.mjs --url http://127.0.0.1:<端口>/<模拟页> --match '<正则>'
//   它挑两个随机空闲端口、建临时目录、起一个无头 Chrome(自己的 --user-data-dir),再带齐上面的变量启动本程序;用法见它的开头。
//
// Copyright (c) 2026 Elon Mei (EM917). MIT 许可证,全文见 LICENSE。

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REAL_LIVE_URL = 'https://shop.tiktok.com/streamer/live/product/dashboard';   // 只用来查测试配置(FSA_MATCH 不能匹配它)
const REAL_MATCH = '^https://shop\\.tiktok\\.com/streamer/live/';                  // 认 LIVE Manager 页面
// 专用 Chrome 打开时的起始页(0.10 起)。直接开 LIVE Manager 会落到碰巧登录着的那个主播账号;从 partner center 进才选得对。
const REAL_START_URL = 'https://partner.us.tiktokshop.com/home?market=100&region=US&workbench_role=1';
const REAL_START_SITE = '^https://partner\\.([a-z0-9-]+\\.)*tiktokshop\\.com/';       // Partner Center:任何页面都算起始页已经开着了,引导卡片也只在这里出现
const REAL_FALLBACK_URL = 'https://partner.us.tiktokshop.com/';                       // 启动页打不开时改开这里
const realHostOk = u => { try { const x = new URL(u); return x.protocol === 'https:' && /\.(tiktokshop|tiktok)\.com$/.test(x.hostname); } catch { return false; } };   // 启动页地址的规则;也用来认 TikTok 的网站
const REAL_PORTS = [9333, 9334, 9335, 9336, 9337, 9338];   // 账号功能给以后同时开几个留的端口,测试一律不许碰
const TEST = process.env.FSA_TEST === '1';
const ISOLATION_VARS = ['FSA_URL', 'FSA_MATCH', 'FSA_PORT', 'FSA_STATUS_PORT', 'FSA_PROFILE', 'FSA_SCRIPT', 'FSA_TOKEN_FILE', 'FSA_LOG', 'FSA_CONTROL_LOG', 'FSA_CLICK_LOG', 'FSA_SETTINGS'];
const SLOT_TEST_VARS = ['FSA_TEST_SLOTS', 'FSA_TEST_FRONT', 'FSA_TEST_OSASCRIPT', 'FSA_TEST_PAIRS'];   // 账号功能的测试专用开关:只在测试模式认,正式模式设了就被拒(和 ISOLATION_VARS 分开:那一串是测试必须设齐的)
const PENDING_STOP_NAME = 'pending-stop.json';   // 排着的停止(见下面「停止」),和 pid 文件放在同一个目录
const CLICK_STATE_NAME = 'click-log-state.json'; // 点击记录已经存到第几条(见下面「点击记录」),也和 pid 文件放在同一个目录
const LANG_NAME = 'lang.json';                   // 0.11 起:选的语言(见下面「语言」)。正式运行在 SUPPORT 里(和 settings.json 同一个目录)
const LAST_STOP_NAME = 'last-stop.json';         // 0.11.8 起:最后一次停下的时间(见下面「已停止的记录」),和 pending-stop.json 放在同一个目录(跟账号走)

// 启动前先查环境变量(规则见文件开头)。返回问题列表,空 = 可以启动。只看路径、数字和文件属性,不读内容、不建任何文件。
// extra:另外要按同样规则查的路径(--check-config 后面给的)
function configProblems(env = process.env, extra = []) {
  const set = ISOLATION_VARS.filter(k => env[k] != null && env[k] !== '');
  const slotVars = SLOT_TEST_VARS.filter(k => env[k] != null && env[k] !== '');
  if (!TEST) { const all = [...set, ...slotVars]; return all.length ? [`设了 ${all.join('、')},但没设 FSA_TEST=1。测试请用 app/test-launch.mjs;正式运行时一个 FSA_* 都不要设`] : []; }
  const out = [];
  const missing = ISOLATION_VARS.filter(k => !set.includes(k));
  if (missing.length) out.push(`测试模式(FSA_TEST=1)必须设齐,缺:${missing.join(' ')}`);
  const port = k => { const n = Number(env[k]); return env[k] && /^\d+$/.test(env[k]) && n >= 1024 && n <= 65535 ? n : null; };
  for (const k of ['FSA_PORT', 'FSA_STATUS_PORT']) {
    if (!env[k]) continue;
    const n = port(k);
    if (n == null) out.push(`${k}=${env[k]} 不是 1024–65535 之间的端口`);
    else if (REAL_PORTS.includes(n)) out.push(`${k}=${n} 是正式运行用的端口,测试不许用`);
  }
  if (port('FSA_PORT') != null && port('FSA_PORT') === port('FSA_STATUS_PORT')) out.push('FSA_PORT 和 FSA_STATUS_PORT 不能相同');
  if (env.FSA_TEST_PAIRS) {   // 第 2 对窗口的测试口:写成 调试口:状态口;端口合法、不在 9333–9338、和 FSA_PORT / FSA_STATUS_PORT 四个口互不相同
    const pp = testPairPorts(env.FSA_TEST_PAIRS);
    if (!pp) out.push(`FSA_TEST_PAIRS=${env.FSA_TEST_PAIRS} 要写成 调试口:状态口(两个数字,中间一个冒号)`);
    else {
      for (const n of pp) {
        if (n < 1024 || n > 65535) out.push(`FSA_TEST_PAIRS 里的 ${n} 不是 1024–65535 之间的端口`);
        else if (REAL_PORTS.includes(n)) out.push(`FSA_TEST_PAIRS 里的 ${n} 是正式运行用的端口,测试不许用`);
      }
      const four = [port('FSA_PORT'), port('FSA_STATUS_PORT'), ...pp].filter(n => n != null);
      if (new Set(four).size !== four.length) out.push('FSA_TEST_PAIRS 的两个端口和 FSA_PORT、FSA_STATUS_PORT 四个口必须互不相同');
    }
  }
  for (const k of ['FSA_URL', 'FSA_FALLBACK_URL']) {
    if (!env[k]) continue;
    let u = null;
    try { u = new URL(env[k]); } catch {}
    const local = u && (u.protocol === 'file:' || ((u.protocol === 'http:' || u.protocol === 'https:') && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)));
    if (!local) out.push(`${k}=${env[k]}:测试模式只能打开本机地址(127.0.0.1 / localhost / [::1])或 file://`);
    else if (u.port && REAL_PORTS.includes(Number(u.port))) out.push(`${k}=${env[k]}:端口是正式运行用的,测试不许用`);
  }
  if (env.FSA_MATCH) {
    let re = null;
    try { re = new RegExp(env.FSA_MATCH); } catch {}
    if (!re) out.push(`FSA_MATCH=${env.FSA_MATCH} 不是合法的正则`);
    else if ([REAL_LIVE_URL, REAL_START_URL, 'https://shop.tiktok.com/streamer/live/', 'https://shop.tiktok.com/streamer/live/product/list', 'https://shop.tiktok.com/'].some(u => re.test(u)) || /tiktok/i.test(env.FSA_MATCH)) out.push(`FSA_MATCH=${env.FSA_MATCH} 会匹配真的 LIVE Manager 地址,测试不许用`);
  }
  for (const k of ['FSA_START_MATCH', 'FSA_SHOP_MATCH']) {   // 这两个决定 settings.json 里的地址算不算数、卡片装在哪:不能指到真的网站
    if (!env[k]) continue;
    let re = null;
    try { re = new RegExp(env[k]); } catch {}
    if (!re) out.push(`${k}=${env[k]} 不是合法的正则`);
    else if ([REAL_START_URL, REAL_FALLBACK_URL, REAL_LIVE_URL].some(u => re.test(u)) || /tiktok/i.test(env[k])) out.push(`${k}=${env[k]} 会匹配真的网站,测试不许用`);
  }
  // 路径:先解开符号链接(最近一个存在的上级目录取 realpath),再和真的位置比;大小写、Unicode 写法都不算区别
  let userHome = null;
  try { userHome = os.userInfo().homedir; } catch {}
  const homes = [...new Set([os.homedir(), userHome].filter(Boolean))];
  const canon = p => {
    let a = p;
    const rest = [];
    for (;;) { try { fs.lstatSync(a); break; } catch {} const d = path.dirname(a); if (d === a) break; rest.unshift(path.basename(a)); a = d; }
    return path.join(fs.realpathSync(a), ...rest);   // 坏掉的符号链接会抛错:当作不安全
  };
  const norm = p => p.normalize('NFC').toLowerCase();
  const forms = p => { const s = new Set([norm(path.resolve(p))]); try { s.add(norm(canon(path.resolve(p)))); } catch { s.add(null); } return [...s]; };
  // Google 整个目录:Chrome、Chrome Beta、Chrome Canary、Chrome Dev 的配置都在里面
  const roots = homes.flatMap(h => ['FlashSaleHelper', 'Google', 'Chromium'].map(d => path.join(h, 'Library', 'Application Support', d))).flatMap(forms).filter(Boolean);
  const logDirs = homes.map(h => path.join(h, 'Library', 'Logs')).flatMap(forms).filter(Boolean);
  const under = (p, r) => p === r || p.startsWith(r.endsWith('/') ? r : r + '/');   // 根目录 / 本身以 / 结尾,不能再加一个
  const within = (p, r) => under(p, r) || under(r, p);   // 在里面,或者把它包在里面
  const items = ['FSA_PROFILE', 'FSA_TOKEN_FILE', 'FSA_LOG', 'FSA_CONTROL_LOG', 'FSA_CLICK_LOG', 'FSA_SETTINGS', 'FSA_LANG_FILE', 'FSA_NOTIFY_FILE', 'FSA_TEST_SLOTS', 'FSA_TEST_OSASCRIPT'].filter(k => env[k]).map(k => [k, env[k]]);
  if (env.FSA_TEST_SLOTS && !path.isAbsolute(env.FSA_TEST_SLOTS)) out.push(`FSA_TEST_SLOTS=${env.FSA_TEST_SLOTS} 必须是绝对路径`);
  if (env.FSA_TEST_OSASCRIPT && !path.isAbsolute(env.FSA_TEST_OSASCRIPT)) out.push(`FSA_TEST_OSASCRIPT=${env.FSA_TEST_OSASCRIPT} 必须是绝对路径`);
  else if (env.FSA_TEST_OSASCRIPT) {   // 假 osascript 不许指到系统目录里的程序(包括经符号链接指过去的):文件不存在时按写的路径判断。这里只判断路径,不运行它
    let real = path.resolve(env.FSA_TEST_OSASCRIPT);
    try { real = fs.realpathSync(env.FSA_TEST_OSASCRIPT); } catch {}
    if (['/usr/bin', '/bin', '/usr/sbin', '/sbin', '/System'].some(d => norm(real) === d.toLowerCase() || norm(real).startsWith(d.toLowerCase() + '/'))) out.push(`FSA_TEST_OSASCRIPT=${env.FSA_TEST_OSASCRIPT} 指到了系统目录里的程序(${real}),测试不许用`);
  }
  if (env.FSA_PROFILE) {   // pid 文件、pending-stop.json、click-log-state.json、last-stop.json 写在配置目录的上一级
    const state = path.dirname(path.resolve(env.FSA_PROFILE));
    if (port('FSA_PORT') != null) items.push(['pid 文件', path.join(state, `launcher-${port('FSA_PORT')}.pid`)]);
    items.push(['停止排队文件', path.join(state, PENDING_STOP_NAME)]);
    items.push(['点击记录进度文件', path.join(state, CLICK_STATE_NAME)]);
    items.push(['已停止记录文件', path.join(state, LAST_STOP_NAME)]);   // 0.11.8 起
    if (!env.FSA_LANG_FILE) items.push(['语言文件', path.join(state, LANG_NAME)]);   // 0.11 起:没设 FSA_LANG_FILE 时也写在这里
  }
  for (const x of extra) items.push(['--check-config', x]);
  for (const [k, v] of items) {
    for (const p of forms(v)) {
      if (p == null) { out.push(`${k}=${v}:路径解析不了(坏掉的符号链接?),测试不许用`); break; }
      if (roots.some(r => within(p, r))) { out.push(`${k}=${v} 指到了真的配置目录(FlashSaleHelper 或 Chrome 的),测试不许用`); break; }
      if (logDirs.some(d => p === d || (path.dirname(p) === d && path.basename(p).startsWith('flashsalehelper')))) { out.push(`${k}=${v} 是真的运行日志,测试不许用`); break; }
    }
    // 硬链接:往里追加/覆盖写会写进另一个名字指着的同一个文件(比如真的 control.log),一律不许
    try { const st = fs.statSync(v); if (!st.isDirectory() && st.nlink > 1) out.push(`${k}=${v} 是硬链接(还有别的名字指着同一个文件),测试不许用`); } catch {}
  }
  return out;
}
const CHECK_ONLY = process.argv[2] === '--check-config';
{
  const bad = configProblems(process.env, CHECK_ONLY ? process.argv.slice(3) : []);
  if (CHECK_ONLY && !TEST) bad.push('--check-config 只在测试模式(FSA_TEST=1)下用');
  if (bad.length) { console.error(`[闪购助手] 不启动:\n  ${bad.join('\n  ')}`); process.exit(2); }
  if (CHECK_ONLY) process.exit(0);
}

// ── 账号(顶层,纯函数)开始 ──
// 账号 = 各存各的 Chrome 登录。只在这里算「我是哪个账号」(只看命令行、slots.json);要 log / notify / LANG / 看进程的事都放到 main() 里(这里还没定义)
const SLOT_ID_RE = /^(main|s[2-9]\d{0,2})$/;
// 命令行里的 --slot=<id>:null = 没给;{ id } = 给了而且格式对;{ bad: true } = 给了但格式不对(没有 =、空的、不认识的 id)
function slotArg(argv) {
  for (const a of argv.slice(2)) {
    if (a === '--slot') return { bad: true };
    if (a.startsWith('--slot=')) { const id = a.slice(7); return SLOT_ID_RE.test(id) ? { id } : { bad: true }; }
  }
  return null;
}
// 一个账号的文件放哪:main 全部原地(support 下),别的在 support/slots/<id>/ 下
function slotLayout(support, id) {
  const dir = id === 'main' ? support : path.join(support, 'slots', id);
  return { dir, profile: path.join(dir, 'chrome-profile') };
}
// 读账号清单 <dir>/slots.json。文件不存在 = 只有 main(今天的行为,bad 为假、什么都不记);读不了 / 内容不对 = 也只有 main,但 bad 为真(main() 里记一行)
function readSlotsFile(dir) {
  const only = bad => ({ slots: [{ id: 'main', n: '' }], last: 'main', bad });
  let raw;
  try { raw = fs.readFileSync(path.join(dir, 'slots.json'), 'utf8'); } catch (e) { return only(e.code !== 'ENOENT'); }
  let j;
  try { j = JSON.parse(raw); } catch { return only(true); }
  if (!j || typeof j !== 'object' || j.v !== 1 || !Array.isArray(j.slots)) return only(true);
  const slots = [];
  for (const x of j.slots) {
    if (slots.length >= 20) break;
    if (!x || typeof x.id !== 'string' || !SLOT_ID_RE.test(x.id) || slots.some(y => y.id === x.id)) continue;
    slots.push({ id: x.id, n: typeof x.n === 'string' ? x.n : '' });
  }
  if (!slots.some(x => x.id === 'main')) slots.unshift({ id: 'main', n: '' });
  const last = typeof j.last === 'string' && slots.some(x => x.id === j.last) ? j.last : 'main';
  return { slots, last, bad: false };
}
// 这次是哪个账号。--slot 不合格、不在清单里:退出码 2(这时 LANG / log / notify 都还不能用,只能 console.error),什么文件都还没建。
// 没有 --slot:前台启动(以后的步骤才有)先当 main;其它(同传拉起、手动运行、测试)有两个以上账号就开上次用的,否则 main
function pickSlot(list, argv, front) {
  const a = slotArg(argv);
  if (a && a.bad) { console.error('[闪购助手] 不启动:--slot 的写法不对(要写 --slot=main 或 --slot=s2 这样)'); process.exit(2); }
  if (a) {
    if (a.id !== 'main' && !list.slots.some(x => x.id === a.id)) { console.error(`[闪购助手] 不启动:没有这个账号(--slot=${a.id})`); process.exit(2); }
    return { id: a.id };
  }
  if (front || list.slots.length < 2) return { id: 'main' };
  return { id: list.last };
}
// 前台启动 = 从 .app 双击进来(脚本在 …/Contents/Resources 里),而且命令行没有 --slot / --add-account / --check-config。只有前台启动才可能弹框、才读 ⌥。
// forced:测试模式下 FSA_TEST_FRONT=1 把「在不在 .app 里」这一项换成真;别的判断一样
const isFrontLaunch = (here, argv, forced) => !argv.slice(2).some(a => a === '--slot' || a.startsWith('--slot=') || a === '--pair' || a.startsWith('--pair=') || a === '--add-account' || a === '--check-config') && (forced || /\.app\/Contents\/Resources$/.test(here));
// 第几对口(同时开两个窗口,0.11.9 起;窗口 1 = 第 1 对,窗口 2 = 第 2 对):命令行里的 --pair=<1|2>。
// 没写 = { n: 1 }(和以前一样);写了而且合格 = { n: 1 或 2 };--pair、--pair=、--pair=3、--pair=02、写了两次又不一样 = { bad: true }(调用的地方退出码 2)
function pairArg(argv) {
  let n = null;
  for (const a of argv.slice(2)) {
    let v = null;
    if (a === '--pair') return { bad: true };
    if (a.startsWith('--pair=')) v = a.slice(7);
    if (v === null) continue;
    if (v !== '1' && v !== '2') return { bad: true };
    if (n !== null && n !== Number(v)) return { bad: true };
    n = Number(v);
  }
  return { n: n === null ? 1 : n };
}
// 从 Chrome 的命令行里取调试口:--remote-debugging-port=<数字>,前面是行首或空白、后面必须是空白或结尾(93350 不当 9335)。取不到(不是我们开的)返回 null
function debugPortOf(cmd) {
  const m = /(?:^|\s)--remote-debugging-port=(\d+)(?=\s|$)/.exec(typeof cmd === 'string' ? cmd : '');
  return m ? Number(m[1]) : null;
}
// FSA_TEST_PAIRS="调试口:状态口"(只测试模式认)。写法不对返回 null;数字合不合法由 configProblems 查
function testPairPorts(s) {
  const m = /^(\d+):(\d+)$/.exec(typeof s === 'string' ? s : '');
  return m ? [Number(m[1]), Number(m[2])] : null;
}
// 账号名清洗:控制字符(换行在内)换成空格;逗号、引号、反斜杠去掉;空白合成一个空格、去首尾;最多 20 个字(按 code point);清洗完是空的用 fallback
function cleanName(s, fallback) {
  const t = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/[,，"'`“”‘’\\]/g, '').replace(/\s+/g, ' ').trim();
  const cut = [...t].slice(0, 20).join('').trim();
  return cut || fallback;
}
// ── 账号(顶层,纯函数)结束 ──

const SCRIPT_FILE = process.env.FSA_SCRIPT || path.join(HERE, 'tiktok-flash-sale-autoroll.user.js');
let START_URL = process.env.FSA_URL || REAL_START_URL;   // 启动时 main 再看 settings.json
const MATCH = new RegExp(process.env.FSA_MATCH || REAL_MATCH);
const START_SITE = new RegExp(TEST ? (process.env.FSA_START_MATCH || '^' + START_URL.split('?')[0].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')) : REAL_START_SITE);
const SHOP_MATCH = TEST && process.env.FSA_SHOP_MATCH ? new RegExp(process.env.FSA_SHOP_MATCH) : null;
const shopUrl = u => (typeof u === 'string' && u.length <= 2000 && (TEST ? !!SHOP_MATCH && SHOP_MATCH.test(u) : realHostOk(u)));   // 算不算 TikTok 的网站
const FALLBACK_URL = TEST ? process.env.FSA_FALLBACK_URL || null : REAL_FALLBACK_URL;
const hostOf = u => { try { return new URL(u).host; } catch { return ''; } };
// 这个标签页算不算"起始页已经开着了":Partner Center 的任何页面,或者设置的启动页所在的网站(已经开着就不再开,换版本重启也不多开)
const isStartTab = u => START_SITE.test(u) || (!TEST && hostOf(u) === hostOf(START_URL));
// 第几对口(同时开两个窗口):不写 --pair = 第 1 对,一切照旧(调试口 FSA_PORT / 9333、状态口 FSA_STATUS_PORT / 9334)。
// 第 2 对:正式运行 = 下面这一处写死的两个口,测试 = FSA_TEST_PAIRS(configProblems 已经查过)。写错的 --pair 在 const SLOT 前面退出 2,这里先当第 1 对,什么都不用
const PAIR_ARG = pairArg(process.argv);
const PAIR = PAIR_ARG.bad ? 1 : PAIR_ARG.n;
const PAIR2_PORTS = TEST ? (testPairPorts(process.env.FSA_TEST_PAIRS) || [NaN, NaN]) : [9335, 9336];
const PORT = PAIR === 2 ? PAIR2_PORTS[0] : Number(process.env.FSA_PORT || 9333);
const STATUS_PORT = PAIR === 2 ? PAIR2_PORTS[1] : Number(process.env.FSA_STATUS_PORT || 9334);
const PAIR_PORTS = { 1: [Number(process.env.FSA_PORT || 9333), Number(process.env.FSA_STATUS_PORT || 9334)], 2: PAIR2_PORTS };   // 第二小步:两对口各是多少(前台入口、探测、看另一对的 pid 文件用)。第 1 对和 PAIR 为 1 时的 PORT / STATUS_PORT 一样
const MAX_PAIRS = 2;   // 最多同时开几个窗口。第 3 对(9337/9338)代码里不放:要等多开的负载测过、实际用过以后再改
const LOGIN = /\/(login|signin|sign-in|sign_in|passport|sso)\b|\/account\/(login|register)/i;   // 没登录时 TikTok 会跳到这类页面
const SLOT_ROOT = TEST && process.env.FSA_TEST_SLOTS ? path.resolve(process.env.FSA_TEST_SLOTS) : null;   // 只有测试用:账号清单和 slots/ 放这个目录(设了它,那几个 FSA_* 路径变量照样要设齐、照样被查,但位置按账号规则算)
const SUPPORT = SLOT_ROOT || path.join(os.homedir(), 'Library', 'Application Support', 'FlashSaleHelper');
const SLOTS_ON = !TEST || !!SLOT_ROOT;   // 正式运行一直开着(没有 slots.json 就等于只有 main);测试模式只有设了 FSA_TEST_SLOTS 才开
const SLOTS = SLOTS_ON ? readSlotsFile(SUPPORT) : { slots: [{ id: 'main', n: '' }], last: 'main', bad: false };
const MULTI = SLOTS.slots.length >= 2;   // 两个以上账号:「不接管别的账号的 Chrome」的保险才开
const FRONT = SLOTS_ON && isFrontLaunch(HERE, process.argv, TEST && process.env.FSA_TEST_FRONT === '1');   // 前台启动(双击 .app):多账号时弹框;单账号只读一次 ⌥。同传拉起、带 --slot、测试默认都不是
const ADD_ONLY = process.argv.slice(2).includes('--add-account');   // 只弹起名框、写清单、打印编号,不起 Chrome
if (ADD_ONLY && (slotArg(process.argv) || (TEST && !SLOT_ROOT))) { console.error('[闪购助手] 不启动:--add-account 不能和 --slot 一起用;测试模式下还要设 FSA_TEST_SLOTS'); process.exit(2); }
{   // --pair 的检查:写错、第 2 对缺条件都退出码 2(这时什么文件都没建,和 --slot 写错一样)
  const bad = [];
  if (PAIR_ARG.bad) bad.push('--pair 的写法不对(要写 --pair=1 或 --pair=2)');
  else if (PAIR === 2) {
    if (!slotArg(process.argv)) bad.push('--pair=2 必须同时带 --slot=<账号编号>');
    if (!MULTI) bad.push('--pair=2 只能用在有两个以上账号的时候');
    if (TEST && !process.env.FSA_TEST_PAIRS) bad.push('测试模式下 --pair=2 必须设 FSA_TEST_PAIRS');
  }
  if (bad.length) { console.error(`[闪购助手] 不启动:\n  ${bad.join('\n  ')}`); process.exit(2); }
}
const SLOT = (() => { const s = pickSlot(SLOTS, process.argv, FRONT || ADD_ONLY); return { id: s.id, ...slotLayout(SUPPORT, s.id) }; })();
const LOG_TAG = PAIR === 2 ? `[${SLOT.id}@2] ` : SLOT.id === 'main' ? '' : `[${SLOT.id}] `;   // 运行日志每行的前缀:只写编号,不写名字(第 2 对窗口多一个 @2)
const PROFILE = (!SLOT_ROOT && process.env.FSA_PROFILE) || SLOT.profile;
const STATE_DIR = !SLOT_ROOT && process.env.FSA_PROFILE ? path.dirname(path.resolve(PROFILE)) : SLOT.dir;
const PID_DIR = TEST && !SLOT_ROOT ? STATE_DIR : SUPPORT;   // pid 文件不跟账号走:所有账号共用 launcher-<端口>.pid,靠它保证一次只开一个
const PIDFILE = path.join(PID_DIR, `launcher-${PORT}.pid`);
// 第二小步:第二个窗口放出来了没有。正式运行 = 和 pid 文件同一个目录里有 pair2-gate-ready(确认周边工具都认得第二个窗口以后另外写上);测试 = 设了 FSA_TEST_PAIRS 和 FSA_TEST_SLOTS。
// 为假时:前台入口、/status、通知、拦下时的说法、pid 文件的认法都和 0.11.8 一字不差(多账号只开一个窗口也一样)。只在启动时看一次
const PAIRS_READY = TEST ? !!(process.env.FSA_TEST_PAIRS && SLOT_ROOT) : fs.existsSync(path.join(PID_DIR, 'pair2-gate-ready'));
const PENDING_STOP_FILE = path.join(STATE_DIR, PENDING_STOP_NAME);
const LAST_STOP_FILE = path.join(STATE_DIR, LAST_STOP_NAME);   // 已停止的记录(0.11.8 起,见下面 loadLastStop)。不算进下面的 RAN_BEFORE:那只决定默认语言
const TOKEN_FILE = PAIR === 2 ? path.join(SUPPORT, `control-token-${STATUS_PORT}`) : (!SLOT_ROOT && process.env.FSA_TOKEN_FILE) || path.join(SUPPORT, 'control-token');   // 控制接口的密钥(只有本机这个用户能读)。第 2 对:每对一个文件,名字带状态口,不和第 1 对抢同一个
const LOG_FILE = process.env.FSA_LOG || path.join(os.homedir(), 'Library', 'Logs', 'FlashSaleHelper.log');
// 0.11.9 起:正式运行下 --pair=2 要求和 launcher-9335.pid 同一个目录里有标记文件 pair2-gate-ready(确认周边工具都认得第二个窗口以后另外写上)。
// 没有就退出 2,什么都不建(没写 pid 文件、没建目录、没开浏览器;只往运行日志追加这一行)。测试模式不要求(TEST 就是上面那个判断)
if (PAIR === 2 && !TEST && !fs.existsSync(path.join(path.dirname(PIDFILE), 'pair2-gate-ready'))) {
  log('不启动:直播闸还没换成认第二个窗口的那一版(没有 pair2-gate-ready 标记文件),暂时不能开第二个窗口');
  process.exit(2);
}
const CONTROL_LOG = (!SLOT_ROOT && process.env.FSA_CONTROL_LOG) || path.join(SLOT.dir, 'control.log');   // 控制记录(见下面 controlLog)
const CONTROL_LOG_MAX = Math.max(512, Number(process.env.FSA_CONTROL_LOG_MAX) || 1024 * 1024);
const CLICK_LOG = (!SLOT_ROOT && process.env.FSA_CLICK_LOG) || path.join(SLOT.dir, 'click.log');   // 点击记录(0.10 起,见下面「点击记录」)
const CLICK_LOG_MAX = Math.max(512, Number(process.env.FSA_CLICK_LOG_MAX) || 1024 * 1024);
const CLICK_STATE_FILE = path.join(STATE_DIR, CLICK_STATE_NAME);
const SETTINGS_FILE = (!SLOT_ROOT && process.env.FSA_SETTINGS) || path.join(SUPPORT, 'settings.json');   // 设置(0.10 起):{ start_url }。没有、不对都用默认值
// 语言(0.11 起):{ lang: 'zh' | 'en', at: 毫秒 }。正式运行固定在 SUPPORT/lang.json(.app 的启动脚本也 grep 这个文件,见 build-app.sh);
// 测试模式用 FSA_LANG_FILE,没设就放在 STATE_DIR(测试自己的目录)。FSA_NOTIFY_FILE 只在测试模式下看(见 notify)
const LANG_FILE = TEST ? (process.env.FSA_LANG_FILE || path.join(SLOT_ROOT ? SUPPORT : STATE_DIR, LANG_NAME)) : path.join(SUPPORT, LANG_NAME);
const NOTIFY_FILE = TEST ? process.env.FSA_NOTIFY_FILE || null : null;
let LANG = { lang: 'zh', at: 0 };   // main 一开始读 lang.json;之后跟着页面或引导卡片换
// 0.11 起(CONTRACT §8):这台电脑以前用过闪购助手没有 = 配置目录(测试时是测试自己的路径)里在这次启动写任何东西之前,已经有
// 控制密钥、settings.json、click.log、control.log、pending-stop.json、Chrome 配置目录、launcher-*.pid 之一,或者运行日志
// ~/Library/Logs/FlashSaleHelper.log 已经在。在这里(写任何文件之前)看一次,之后不再看:这次启动自己写出来的不算。
// 只决定 lang.json 还没有时按中文(用过)还是跟系统语言(新装,见 loadLang)。.app 的启动脚本(build-app.sh)用同样的一串文件判断。
// 目录读不了(不是"没有"):当作用过(按中文)
const RAN_BEFORE = (() => {
  try {
    if ([TOKEN_FILE, SETTINGS_FILE, CLICK_LOG, CONTROL_LOG, PENDING_STOP_FILE, PROFILE, LOG_FILE].some(f => fs.existsSync(f))) return true;
    return fs.readdirSync(PID_DIR).some(n => /^launcher-.*\.pid$/.test(n));
  } catch (e) { return e.code !== 'ENOENT'; }
})();
const CHROME_APP = process.env.FSA_CHROME || '/Applications/Google Chrome.app';
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function log(msg) {
  const line = `${new Date().toLocaleString()}  ${LOG_TAG}${msg}`;
  if (!ADD_ONLY) console.log(line);   // --add-account 的标准输出只留编号那一行
  try { fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true }); fs.appendFileSync(LOG_FILE, line + '\n'); } catch {}
}
// 没接住的 Promise 出错:只记一行,不让进程退出(Node 默认会退出,直播中接口就没了)
process.on('unhandledRejection', e => { try { log(`内部出错(已记下,接着运行):${(e && e.stack) || e}`); } catch {} });
// 第二小步:通知的副标题后面标是哪个窗口。窗口 2 一律加;窗口 1 只在探到窗口 2 开着时加(OTHER_PAIR_OPEN 由 main 里的探测改)。单窗口永远是空串
let OTHER_PAIR_OPEN = false;
const pairTag = useEn => { const n = PAIR === 2 ? 2 : OTHER_PAIR_OPEN ? 1 : 0; return n ? (useEn ? ` · Window ${n}` : ` · 窗口 ${n}`) : ''; };
// 系统通知,三段:标题 = 出了什么事,副标题 = 来源(闪购助手,两个窗口时带窗口号),正文 = 怎么办。msg 和 en 都写成「标题\n正文」,按第一个换行拆;没有换行的整句当标题、正文空着。
// 0.11 起跟着语言走:英文时用 en(调用的地方都给了;没给就还是中文)。运行日志记的是另外的原句,不跟这里的字走。
// 测试模式不弹;设了 FSA_NOTIFY_FILE 时把要弹的(标题、副标题、正文、当时的语言)一行一个 JSON 记进那个文件
function notify(msg, en) {
  const useEn = LANG.lang === 'en' && typeof en === 'string' && !!en;
  const say = useEn ? en : msg, cut = say.indexOf('\n');
  const title = cut < 0 ? say : say.slice(0, cut), subtitle = (useEn ? 'Flash Sale Helper' : '闪购助手') + pairTag(useEn), text = cut < 0 ? '' : say.slice(cut + 1);
  if (TEST) {
    if (NOTIFY_FILE) { try { fs.appendFileSync(NOTIFY_FILE, JSON.stringify({ at: new Date().toISOString(), lang: LANG.lang, title, subtitle, text }) + '\n', { mode: 0o600 }); } catch {} }
    return;
  }
  try { spawn('osascript', ['-e', `display notification ${JSON.stringify(text)} with title ${JSON.stringify(title)} subtitle ${JSON.stringify(subtitle)}`], { stdio: 'ignore' }).on('error', () => {}); } catch {}
}
// 闪购助手自己抛出、会进系统通知(main 最后那一处)的错误:message 只进运行日志(原句照旧);say、en 是通知用的中文和英文(「标题\n正文」)
const errorWith = (zh, say, en) => Object.assign(new Error(zh), { say, en });
// 没有专门说法的错误:通知只说没打开、去哪看,原文在运行日志里
const errorSay = e => (e && typeof e.say === 'string' ? e.say : '无法打开闪购助手\n原因见运行日志，位置见使用说明「遇到问题」。');
const errorEn = e => (e && typeof e.en === 'string' ? e.en : 'Couldn’t open Flash Sale Helper\nSee the run log. Its location is in the guide under Troubleshooting.');
// 控制记录(0.9.3 起):每个控制请求(接受的、拒绝的,带原因和 source)一行 JSON,追加写,权限 600。
// 写之前超过 CONTROL_LOG_MAX 就把现有的改名成 .1(覆盖更旧的那份),所以最多占 2 × CONTROL_LOG_MAX。
// 只记这里列出的字段:绝不记密钥、请求头、请求体原文。写失败不影响控制本身。
let controlLogChecked = false, controlLogErrors = 0;
function controlLog(entry) {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n';
  try {
    fs.mkdirSync(path.dirname(CONTROL_LOG), { recursive: true });
    let size = 0;
    try { size = fs.statSync(CONTROL_LOG).size; } catch {}
    if (size > 0 && size + Buffer.byteLength(line) > CONTROL_LOG_MAX) { fs.renameSync(CONTROL_LOG, CONTROL_LOG + '.1'); controlLogChecked = false; }
    fs.appendFileSync(CONTROL_LOG, line, { mode: 0o600 });
    if (!controlLogChecked) { fs.chmodSync(CONTROL_LOG, 0o600); controlLogChecked = true; }
  } catch (e) { if (controlLogErrors++ < 3) log(`控制记录写不进去:${e.code || e.message}`); }
}
// 点击记录(0.10 起):页面脚本把自己在页面上点过的每一下记在页面里(localStorage 的 fsa.clicks,各标签页共用一份,每条有递增的 seq;
// 这份记录有个编号 epoch,存储被清掉、seq 从 1 重新数时换一个)。闪购助手每 CLICK_POLL_MS 从一个装好脚本的 LIVE Manager 标签页取一次
// "已经存到的 seq"以后、页面说已经做完了的那些(FSA.clickLogSince(seq) → { entries, last, epoch, more, held, lost, reset }),
// 追加进 CLICK_LOG:一行一个 JSON = 页面给的那一条原样,外加 epoch 和 logged_at;权限 600,写之前超过 CLICK_LOG_MAX 就把现有的
// 改名成 .1(覆盖更旧的那份)。存到哪了({ seq, epoch })记在 <配置目录>/click-log-state.json(先写临时文件再改名,600);启动时
// 和 click.log 最后一行比一下(存完记录、还没记进度就退出了也不重复)。所以刷新页面、换标签页、重开闪购助手都不会重复写。
// 全部异步写,不和控制请求抢(控制正在做、有排着的停止时这一轮不取);出错只记运行日志(前几次)。
// 不写密钥、请求头:页面里本来就没有;万一哪一行里出现了现在的密钥,换成 [redacted]。
const CLICK_POLL_MS = 3000, CLICK_LINE_MAX = 16384;
const fsp = fs.promises;
let liveToken = null;   // 现在的控制密钥(startStatusServer 写好后填上),只用来在点击记录里把它涂掉
let clickLogChecked = false, clickLogErrors = 0;
const clickWarn = msg => { if (clickLogErrors++ < 5) log(`点击记录:${msg}`); };
function clickLine(e, epoch) {
  const at = new Date().toISOString();
  let l = JSON.stringify({ ...e, epoch, logged_at: at });
  if (liveToken && l.includes(liveToken)) l = l.split(liveToken).join('[redacted]');
  if (Buffer.byteLength(l) > CLICK_LINE_MAX) {   // 页面给的一条太大(不该有):只留要紧的几个字段
    const keep = {};
    for (const k of ['seq', 'ts', 'at', 'source', 'action', 'product_id', 'result', 'request_id', 'by', 'req']) if (e[k] !== undefined && String(e[k]).length <= 200) keep[k] = e[k];
    l = JSON.stringify({ ...keep, truncated: true, epoch, logged_at: at });
  }
  return l;
}
// rows = [{ seq, line }],按 seq 排好。每写进一段就 onFlushed(这段最后一个 seq),写到一半出错时进度也是对的
async function appendClickLines(rows, onFlushed) {
  await fsp.mkdir(path.dirname(CLICK_LOG), { recursive: true });
  let size = 0, chunk = '', lastSeq = null;
  try { size = (await fsp.stat(CLICK_LOG)).size; } catch {}
  const flush = async () => {
    if (!chunk) return;
    await fsp.appendFile(CLICK_LOG, chunk, { mode: 0o600 });
    if (!clickLogChecked) { await fsp.chmod(CLICK_LOG, 0o600); clickLogChecked = true; }
    chunk = '';
    if (clickLogErrors) { log('点击记录:又能写进去了'); clickLogErrors = 0; }   // 之前出过错:说一声,之后再出错还会记
    if (lastSeq != null) onFlushed(lastSeq);
  };
  for (const r of rows) {
    const n = Buffer.byteLength(r.line) + 1;
    if (size > 0 && size + n > CLICK_LOG_MAX) { await flush(); await fsp.rename(CLICK_LOG, CLICK_LOG + '.1'); clickLogChecked = false; size = 0; }
    chunk += r.line + '\n'; size += n;
    if (r.seq != null) lastSeq = r.seq;
  }
  await flush();
}
function lastLineIn(f) {   // 文件最后 64 KB 里最后一个带整数 seq 的行 → { seq, epoch };没有是 null
  let fd;
  try {
    fd = fs.openSync(f, 'r');
    const size = fs.fstatSync(fd).size, n = Math.min(size, 65536), buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      try { const j = JSON.parse(lines[i]); if (j && Number.isInteger(j.seq) && j.seq > 0) return { seq: j.seq, epoch: typeof j.epoch === 'string' ? j.epoch : '' }; } catch {}
    }
  } catch {} finally { if (fd != null) try { fs.closeSync(fd); } catch {} }
  return null;
}
// 存到哪了:进度文件和 click.log 最后一行。同一份记录(epoch 一样)取大的;不一样时以 click.log 为准(那是最后真写进去的)
function loadClickState() {
  let st = null;
  try {
    const j = JSON.parse(fs.readFileSync(CLICK_STATE_FILE, 'utf8'));
    if (j && Number.isInteger(j.seq) && j.seq >= 0) st = { seq: j.seq, epoch: typeof j.epoch === 'string' ? j.epoch : '' };
    else log(`${CLICK_STATE_NAME} 内容不对,按 click.log 里的算`);
  } catch (e) { if (e.code !== 'ENOENT') log(`${CLICK_STATE_NAME} 读不了(${e.code || e.message}),按 click.log 里的算`); }
  const tail = lastLineIn(CLICK_LOG) || lastLineIn(CLICK_LOG + '.1');
  if (!tail) return st || { seq: 0, epoch: '' };
  if (!st || st.epoch !== tail.epoch) return tail;
  return { seq: Math.max(st.seq, tail.seq), epoch: st.epoch };
}
async function saveClickState(st) {
  const tmp = path.join(STATE_DIR, `.${CLICK_STATE_NAME}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    await fsp.mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
    await fsp.writeFile(tmp, JSON.stringify({ seq: st.seq, epoch: st.epoch, at: new Date().toISOString() }) + '\n', { mode: 0o600, flag: 'wx' });
    await fsp.rename(tmp, CLICK_STATE_FILE);
  } catch (e) { try { await fsp.unlink(tmp); } catch {} clickWarn(`进度没能存盘(${e.code || e.message})`); }
}
// 防睡眠(0.9.3 起):闪购助手开着就挡住空闲睡眠(合盖照样会睡)。caffeinate -w 盯着本进程:
// 本进程一退(包括崩溃、被强制结束)它就自己退;正常退出时这里也顺手结束它。
function keepAwake() {
  if (process.env.FSA_NO_CAFFEINATE === '1') return;
  let c;
  try { c = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }); }
  catch (e) { log(`防睡眠没开起来:${e.message}`); return; }
  c.on('error', e => log(`防睡眠没开起来:${e.message}`));
  c.unref();
  process.on('exit', () => { try { c.kill(); } catch {} });
  if (c.pid) log(`防睡眠已开(caffeinate -i -w ${process.pid},进程号 ${c.pid})`);
}
// 启动页地址是设置,不是写死的:TikTok 换了地址,改设置(或在卡片上点「设为启动页」)就行,不用出新版本。规则见 realHostOk,不合规的不用,记一行
function loadStartUrl() {
  let j;
  try { j = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') log(`设置文件读不了,用默认的启动页:${e.code || e.message}`); return null; }
  if (!j || typeof j !== 'object' || j.start_url === undefined) return null;
  if (shopUrl(j.start_url)) return j.start_url;
  log(`设置里的启动页不合规(要 https,网站是 *.tiktokshop.com 或 *.tiktok.com),不用它:${String(j.start_url).slice(0, 200)}`);
  return null;
}
function saveStartUrl(u) {   // 先写临时文件再改名,权限 600
  const tmp = `${SETTINGS_FILE}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, JSON.stringify({ start_url: u }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, SETTINGS_FILE);
    return true;
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} log(`启动页没能存下:${e.code || e.message}`); return false; }
}
// 语言(0.11 起):lang.json = {"lang":"zh"|"en","at":毫秒}(紧凑写法:.app 的启动脚本用 grep -q '"lang":"en"' 认英文)。
// 写坏了、内容不对 = 中文(at 0),不影响启动,文件不动;运行日志记一行。先写临时文件再改名,权限 600。settings.json 不碰。
// 还没有这个文件 = 默认语言(见 langDefault),main 确认脚本文件在以后写一次。
// at 只收 0 ≤ 整数 < 2^52(和页面脚本一样):再大的话 at + 1 可能还等于 at,面板和卡片上的开关就再也换不过去
const langOk = v => (v && typeof v === 'object' && (v.lang === 'zh' || v.lang === 'en') && Number.isSafeInteger(v.at) && v.at >= 0 && v.at < 2 ** 52 ? { lang: v.lang, at: v.at } : null);
let LANG_DEFAULT = null;   // 还没有 lang.json 时定下来的默认 { v: {lang, at: 1}, why },main 写一次(写完清掉)
function loadLang() {
  let j;
  try { j = JSON.parse(fs.readFileSync(LANG_FILE, 'utf8')); }
  catch (e) {
    if (e.code === 'ENOENT') return langDefault();
    log(`语言文件读不了,按中文:${e.code || e.message}`); return { lang: 'zh', at: 0 };
  }
  const v = langOk(j);
  if (!v) log(`语言文件内容不对,按中文:${JSON.stringify(j).slice(0, 200)}`);
  return v || { lang: 'zh', at: 0 };
}
// 0.11 起(CONTRACT §8):还没有 lang.json 时的语言。用过闪购助手的电脑(RAN_BEFORE)= 中文,不看系统语言;从没用过的 = 跟系统语言。
// at 1 = 默认:人在面板或引导卡片上点一下(at = 现在)就以点的为准;页面没选过(at 0)时,对语言会把它推给页面(1 比 0 新)
function langDefault() {
  const sys = RAN_BEFORE ? null : systemLanguage();
  const v = { lang: RAN_BEFORE ? 'zh' : (sys && !/^zh/i.test(sys) ? 'en' : 'zh'), at: 1 };
  LANG_DEFAULT = { v, why: RAN_BEFORE ? '这台电脑以前用过闪购,按中文' : `新装的,跟系统语言(${sys || '读不到'}),按${v.lang === 'en' ? '英文' : '中文'}` };
  return v;
}
// 系统语言:`defaults read -g AppleLanguages` 的第一项(比如 "en-US"、"zh-Hans-CN");读不了、认不出 = ''(按中文)。
// 测试模式不读真的:用 FSA_TEST_SYSLANG(假装的第一项),不设 = ''
const appleLanguagesFirst = out => { const m = /^\s*\(\s*(?:"([^"]*)"|([^\s",()]+))/.exec(typeof out === 'string' ? out : ''); return m ? (m[1] != null ? m[1] : m[2]) : ''; };
function systemLanguage() {
  if (TEST) return process.env.FSA_TEST_SYSLANG || '';
  try { return appleLanguagesFirst(execFileSync('/usr/bin/defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return ''; }
}
function saveLang(v) {
  const dir = path.dirname(LANG_FILE);
  const tmp = path.join(dir, `.${path.basename(LANG_FILE)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, JSON.stringify({ lang: v.lang, at: v.at }) + '\n', { mode: 0o600, flag: 'wx' });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, LANG_FILE);
    return true;
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} log(`语言没能存下:${e.code || e.message}`); return false; }
}
// ── 账号:选账号的框、加账号、起子进程(1b)──
// 只有前台启动(双击 .app,见 FRONT)和 --add-account 会走到这里;同传拉起、带 --slot 的、测试默认都不走。放在 main() 开头调用:那时 LANG、log、notify 都有了,
// 而 pid 文件、状态口、登录文件夹、lang.json 都还没碰。账号名只存在 slots.json 和本机弹出的框里:不进运行日志、通知、命令行(命令行只带编号),
// 传给 osascript 一律走参数(on run argv),不拼进脚本文本(osascript 自己的参数只活到框关掉)。
// 测试模式只认 FSA_TEST_OSASCRIPT 指的假 osascript;没给就一次系统 osascript 都不调用(读键当没按、框当取消)。
const OSA = TEST ? (process.env.FSA_TEST_OSASCRIPT || null) : '/usr/bin/osascript';
function runOsa(args, ms) {   // 返回 { ok, out, timedOut };spawnSync 的超时到点由 Node 按子进程自己的进程号结束它
  if (!OSA) { if (!runOsa.noted) { runOsa.noted = true; log('测试模式没给假 osascript:弹框当作取消,读键当作没按'); } return { ok: false, out: '', timedOut: false }; }
  const r = spawnSync(OSA, args, { encoding: 'utf8', timeout: ms, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'ignore'] });
  return { ok: r.status === 0 && !r.error, out: String(r.stdout || '').replace(/\r?\n$/, ''), timedOut: !!(r.error && r.error.code === 'ETIMEDOUT') };
}
const tt = (zh, en) => (LANG.lang === 'en' ? en : zh);
const osaScript = (lines, params) => { const a = []; for (const l of lines) a.push('-e', l); a.push('--', ...params); return a; };
const CHOOSE_SCRIPT = ['on run argv', 'set rows to items 6 thru -1 of argv', 'set r to choose from list rows with title (item 1 of argv) with prompt (item 2 of argv) default items {item 5 of argv} OK button name (item 3 of argv) cancel button name (item 4 of argv)', 'if r is false then return "CANCEL"', 'return item 1 of r', 'end run'];
// 只给第二步的多窗口入口(frontDoorMulti)在「已经有窗口开着、要再开一个」时用:和 CHOOSE_SCRIPT 一样,只是没有 default items,框弹出来什么都不选中,不点一下选一行就点不了「打开」(直播中双击再回车不会开出第二个窗口)。第 5 个参数留着占位,不用
const CHOOSE_NODEFAULT_SCRIPT = ['on run argv', 'set rows to items 6 thru -1 of argv', 'set r to choose from list rows with title (item 1 of argv) with prompt (item 2 of argv) OK button name (item 3 of argv) cancel button name (item 4 of argv)', 'if r is false then return "CANCEL"', 'return item 1 of r', 'end run'];
const NAME_SCRIPT = ['on run argv', 'set r to display dialog (item 2 of argv) with title (item 1 of argv) default answer "" buttons {(item 4 of argv), (item 3 of argv)} default button (item 4 of argv) cancel button (item 4 of argv)', 'return text returned of r', 'end run'];
const NOTE_SCRIPT = ['on run argv', 'display dialog (item 2 of argv) with title (item 1 of argv) buttons {(item 3 of argv)} default button 1 giving up after 60', 'return "OK"', 'end run'];
// ⌥ 有没有按着:读一次,上限约 1.5 秒。只有输出恰好是 1 才算按了;读失败、超时、没有 osascript 一律当没按,而且不记日志(单账号没按键时日志和通知和以前一样)
const optionHeld = () => { const r = runOsa(['-l', 'JavaScript', '-e', "ObjC.import('AppKit'); (($.NSEvent.modifierFlags & $.NSEventModifierFlagOption) !== 0) ? '1' : '0'"], 1500); return r.ok && r.out === '1'; };
const slotName = s => cleanName(s && s.n, '');
// 账号清单写盘:照 saveLang(临时文件 + 改名,权限 600)。名字只在这个文件里;失败只记错误码
function saveSlots(v) {
  const tmp = path.join(SUPPORT, `.slots.json.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    fs.mkdirSync(SUPPORT, { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, slots: v.slots.map(s => ({ id: s.id, n: s.n })), last: v.last }) + '\n', { mode: 0o600, flag: 'wx' });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, path.join(SUPPORT, 'slots.json'));
    return true;
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} log(`账号清单没能存下:${e.code || e.message}`); return false; }
}
// keepLast:加完不改「上次用的」(第二小步:开到窗口 2 的新账号用;同传「打开」开的是上次用的,只跟窗口 1 走)
// 加一个账号:编号取最小的没被占的 s2、s3…(要合 SLOT_ID_RE:s10–s19 不行);写之前重读盘上最新的清单再改;main 的名字第一次写时补上默认名。成功返回 { id },失败 null
function addAccount(name, { keepLast = false } = {}) {
  const cur = readSlotsFile(SUPPORT);
  if (cur.bad) { log('账号清单读不了,不能加账号(没有改动它)'); return null; }
  let id = null;
  for (let n = 2; n <= 999 && !id; n++) if (SLOT_ID_RE.test(`s${n}`) && !cur.slots.some(x => x.id === `s${n}`)) id = `s${n}`;
  if (!id || cur.slots.length >= 20) { log('账号已经够多了,不能再加'); return null; }
  const slots = cur.slots.map(x => (x.id === 'main' && !x.n ? { id: 'main', n: tt('账号 1', 'Account 1') } : x));
  slots.push({ id, n: cleanName(name, tt(`账号 ${cur.slots.length + 1}`, `Account ${cur.slots.length + 1}`)) });
  if (!saveSlots({ slots, last: keepLast ? cur.last : id })) return null;
  log(`加了一个账号:${id}`);
  return { id };
}
// 选定的账号记成「上次用的」(没变就不写)
function setLast(id) {
  const cur = readSlotsFile(SUPPORT);
  if (cur.bad || cur.last === id || !cur.slots.some(x => x.id === id)) return;
  saveSlots({ slots: cur.slots, last: id });
}
// 起名框。取消、超时、没有 osascript 返回 null;否则是输入的原文(空串也算,addAccount 会给默认名)
function promptName() {
  const r = runOsa(osaScript(NAME_SCRIPT, [tt('添加账号', 'Add account'), tt('名称（最多 20 个字）\n点「添加」保存，按回车键取消。', 'Name (up to 20 characters)\nClick Add to save. Return cancels.'), tt('添加', 'Add'), tt('取消', 'Cancel')]), 60000);
  promptName.timedOut = r.timedOut === true;   // 前台启动要分得清「超时」和「点了取消」(超时发一条通知)
  return r.ok && !r.timedOut ? r.out : null;
}
// 选账号框:每行「编号. 名字」,最后一行「添加账号…」,默认 last。按编号对回账号,不靠名字匹配。返回 { id } / { add: true } / { cancel: true }(取消、30 秒没点、读不懂都算取消)
function chooseAccount() {
  const rows = SLOTS.slots.map((s, i) => `${i + 1}. ${slotName(s) || s.id}`);
  const addRow = tt('添加账号…', 'Add account…');
  const def = rows[Math.max(0, SLOTS.slots.findIndex(s => s.id === SLOTS.last))];
  const prompt = tt('30 秒后自动取消。', 'Cancels automatically after 30 seconds.');
  const r = runOsa(osaScript(CHOOSE_SCRIPT, [tt('选择账号', 'Choose an account'), prompt, tt('打开', 'Open'), tt('取消', 'Cancel'), def, ...rows, addRow]), 30000);
  if (!r.ok || r.timedOut) return { cancel: true, timedOut: r.timedOut === true };
  if (r.out === addRow) return { add: true };
  const m = /^(\d+)\. /.exec(r.out), i = m ? Number(m[1]) - 1 : -1;
  return i >= 0 && i < rows.length && rows[i] === r.out ? { id: SLOTS.slots[i].id } : { cancel: true };
}
// 有账号开着吗:先按各账号的登录文件夹认(认得出是哪个),再看 pid 文件里是不是活着的闪购助手(认得出就用它命令行里的 --slot,认不出 id 是 null)
function openAccountNow() {
  // pid 文件里有活着的闪购助手吗(判断照旧:进程活着并且 isLauncher;ps 查不了算有,偏保守);读不到文件、内容不是进程号都算没有
  let livePid = null;
  try {
    const pid = Number(fs.readFileSync(PIDFILE, 'utf8'));
    if (pid && pid !== process.pid && isLauncher(pid)) livePid = pid;
  } catch {}
  // orphan:这个账号的专用 Chrome 开着、但没有活着的闪购助手(助手中途自己退出了)
  for (const s of SLOTS.slots) if (lockedChromePid(slotLayout(SUPPORT, s.id).profile)) return { open: true, id: s.id, orphan: !livePid };
  if (livePid) {
    const id = (/--slot=(\S+)/.exec(cmdOf(livePid) || '') || [])[1];
    return { open: true, id: SLOTS.slots.some(s => s.id === id) ? id : null, orphan: false };
  }
  return { open: false };
}
function noteAccountOpen(id) {
  const n = id ? slotName(SLOTS.slots.find(s => s.id === id)) : '';
  const body = n
    ? tt(`当前账号为「${n}」。切换时，在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\n窗口已关闭时，先点程序坞中的图标。`, `The current account is “${n}”. To switch, press ⌘Q in the dedicated Chrome, then open Flash Sale Helper again after about 15 seconds.\nIf its windows are closed, click its Dock icon first.`)
    : tt('切换账号：在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\n窗口已关闭时，先点程序坞中的图标。', 'To switch, press ⌘Q in the dedicated Chrome, then open Flash Sale Helper again after about 15 seconds.\nIf its windows are closed, click its Dock icon first.');
  runOsa(osaScript(NOTE_SCRIPT, [tt('账号已打开', 'Account open'), body, tt('好', 'OK')]), 65000);
}
// 状态口有应答吗(只连不发)
const portOpen = port => new Promise(res => {
  const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); res(true); });
  s.on('error', () => res(false));
  s.setTimeout(500, () => { s.destroy(); res(false); });
});
// 起子进程(命令行只带编号;第 2 对多一个 --pair=2),等它那一对的状态口有应答,最多约 8 秒。不记日志、不退出,把结果交回去:
// { failed } 起不来 / { exited: { code } } 8 秒内自己退出了 / { up: true } 状态口有应答 / { pending: true } 8 秒了还没应答(它接着在后台跑)。入口进程不杀任何进程
async function startChild(id, pair = 1) {
  const file = fileURLToPath(import.meta.url);
  let exited = null, failed = null;
  const child = spawn(process.execPath, pair === 2 ? [file, `--slot=${id}`, '--pair=2'] : [file, `--slot=${id}`], { detached: true, stdio: 'ignore' });
  child.on('exit', code => { exited = { code }; });
  child.on('error', e => { failed = e; });
  child.unref();
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    if (failed) return { failed };
    if (exited) return { exited };
    if (await portOpen(PAIR_PORTS[pair][1])) return { up: true };
    await sleep(200);
  }
  return { pending: true };
}
// 选定后起第 1 对的子进程,等它的状态口有应答(最多约 8 秒)再退出。日志、退出码和 0.11.8 一样(第二小步只是把起子进程挪进了 startChild)
async function launchChild(id) {
  const file = fileURLToPath(import.meta.url);
  log(`前台启动:选了 ${id},起 node ${file} --slot=${id}`);
  const r = await startChild(id, 1);
  if (r.failed) { log(`前台启动:子进程起不来:${r.failed.code || r.failed.message}`); process.exit(1); }
  if (r.exited) { log(`前台启动:${id} 在 8 秒内自己退出了,退出码 ${r.exited.code == null ? '无' : r.exited.code}`); process.exit(r.exited.code == null ? 1 : r.exited.code); }
  if (r.up) { log(`前台启动:${id} 的状态口有应答,入口退出`); process.exit(0); }
  log(`前台启动:8 秒了 ${id} 的状态口还没应答,入口退出(它接着在后台跑)`);
  process.exit(0);
}
// 前台启动(双击 .app)的入口。单账号没按 ⌥:什么都不做,返回,接着走和以前一样的路。其余:有账号开着只弹提示;没有就让人选(或加),然后起那个账号的子进程;都在里面退出
async function frontDoor() {
  const single = SLOTS.slots.length < 2;
  if (single) {
    if (!optionHeld()) return;
    log('前台启动:按住了 ⌥,走加账号');
  }
  if (!single && PAIRS_READY) await frontDoorMulti();   // 第二小步:有窗口开着时在里面退出;什么都没开着就原样往下走(和 0.11.8 一样)
  const open = openAccountNow();
  if (open.open && !single && open.orphan && open.id) {   // B1 接回:两个以上账号、认得出是哪个账号的专用 Chrome 开着、没有活着的闪购助手 → 不弹框,和选了它一样起它的子进程(不改「上次用的」)
    log(`前台启动:${open.id} 的专用 Chrome 开着、没有闪购助手在运行,接回`);
    await launchChild(open.id);   // 里面一定 process.exit
  }
  if (open.open) {
    log(`前台启动:有账号开着(${open.id || '认不出'}),只弹提示`);
    noteAccountOpen(open.id);
    process.exit(0);
  }
  let id = null, added = false, timedOut = false;
  const pick = single ? { add: true } : chooseAccount();
  if (pick.add) {
    const name = promptName();
    if (name != null) {
      const a = addAccount(name);
      if (!a) process.exit(1);   // 清单写不进去:不起账号(addAccount 已经记了一行)
      id = a.id; added = true;
    } else timedOut = promptName.timedOut === true;
  } else if (pick.id) id = pick.id;
  else timedOut = pick.timedOut === true;
  if (!id) {
    log('前台启动:取消(或超时),什么都没起');
    if (timedOut) {   // 超时(不是点了取消):提醒一声,通知里不带名字
      notify('未选择账号\n闪购助手未打开。', 'No account selected\nFlash Sale Helper wasn’t opened.');
      await sleep(500);   // 让通知先发出去(和 refuseForeign 一样)
    }
    process.exit(0);
  }
  if (!added) setLast(id);
  await launchChild(id);
}
// 命令行 --add-account:只弹起名框、写清单、打印编号(标准输出只有这一行),不起 Chrome、不起子进程、不碰 pid 文件和状态口。取消 / 没有 osascript / 写不进去:退出 1
async function addAccountOnly() {
  const name = promptName();
  if (name == null) process.exit(1);
  const a = addAccount(name);
  if (!a) { console.error('[闪购助手] 没能记下新账号'); process.exit(1); }
  console.log(a.id);
  process.exit(0);
}
// 引导卡片(0.10 起):只在 Partner Center 的页面上。放在隔离环境(isolated world)里跑:页面的脚本看不到它,也不往页面里加任何变量。
// 不点页面上的任何东西,只看页面上有没有写着 Enter LIVE Manager 的按钮。不抢焦点。放在 <html> 下面,页面换路由也还在。
// 和闪购助手的来往都走 #fsa-guide 上的属性(页面的脚本看得到这个元素,隔离的只是脚本,不是 DOM):闪购助手每 2 秒写 data-s(显示什么);人真的点了
// 「设为启动页」(isTrusted)才写 data-req,内容是只有卡片和闪购助手知道的 GUIDE_NONCE,闪购助手对上了才存它自己读到的 location.href。页面自己写 data-req 不算。
// 0.11 起:data-s 里多了 lang(卡片用哪种语言)。卡片上的「中文 | EN」也一样:人真的点了才写 data-lang-req = GUIDE_NONCE:<zh|en>,闪购助手对上了才换(见 pushGuide)。
// 没有用 Runtime.addBinding:它要先 Runtime.enable(不开就不生效),而 Runtime.enable 容易被网站的反爬发现,同一个标签页进 LIVE Manager 时还会带过去。
const GUIDE_WORLD = '__fsa_guide', GUIDE_NONCE = crypto.randomBytes(12).toString('hex'), GUIDE_INST = crypto.randomBytes(4).toString('hex');
const guideSrc = () => `(() => {
  const here = () => ${START_SITE}.test(location.href) && !${MATCH}.test(location.href);
  if (window.top !== window || !here()) return;
  const go = () => {
    const old = document.getElementById('fsa-guide');
    if (old) old.remove();   // 重连后新装的顶掉旧的:旧的下一拍发现自己不在了就停
    const E = (tag, css, text, to) => { const e = document.createElement(tag); e.style.cssText = css; if (text) e.textContent = text; if (to) to.appendChild(e); return e; };
    const host = E('div', 'position:fixed;right:16px;bottom:16px;z-index:2147483646;display:none');
    host.id = 'fsa-guide';
    host.dataset.i = '${GUIDE_INST}';   // 哪一次运行的闪购装的:同一次重连不用重装,换了闪购才顶掉
    const root = host.attachShadow({ mode: 'open' });
    const box = E('div', 'box-sizing:border-box;width:320px;padding:14px 16px;background:rgba(255,255,255,.97);color:#1d1d1f;border:.5px solid rgba(0,0,0,.12);border-radius:16px;box-shadow:0 12px 32px rgba(0,0,0,.18);font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif', '', root);
    box.addEventListener('mousedown', e => e.preventDefault());   // 点卡片不抢焦点
    const BTN = 'border:0;background:none;font:inherit;cursor:pointer;';
    // 圆点:绿 / 黄 / 红是实心,灰是空心圈;只给眼睛看
    const DOT = { on: 'background:#34c759', warn: 'background:#ff9f0a', fail: 'background:#ff3b30', off: 'border:1.5px solid #86868b' };
    const LINE = 'display:flex;align-items:center;gap:6px;';
    const dot = (tone, to) => E('span', 'flex:none;box-sizing:border-box;width:8px;height:8px;border-radius:50%;' + DOT[tone], '', to).setAttribute('aria-hidden', 'true');
    let open = false;   // 「详情」展开着吗:记在这里,重画不丢
    let closedFor = null, shown = null, asking = false, langAsk = null, langAskAt = 0;
    const draw = (s, hasBtn) => {
      // 0.11 起:按闪购写来的 s.lang 显示。刚点了语言开关、闪购还没写回来时先按点的那个显示,最多 6 秒
      if (langAsk && (s.lang === langAsk || Date.now() - langAskAt > 6000)) langAsk = null;
      const L = langAsk || (s.lang === 'en' ? 'en' : 'zh'), en = L === 'en';
      const key = JSON.stringify([{ ...s, t: 0 }, hasBtn, asking, L]);
      if (key === shown) return;
      shown = key;
      const hadFocus = !!root.activeElement && root.activeElement.id === 'fsa-guide-more';   // 键盘焦点在「详情」上时重画:还给新画的那颗
      box.replaceChildren();
      const head = E('div', LINE + 'font-weight:600;margin-bottom:6px', '', box);
      dot(s.look ? 'fail' : s.failed ? 'warn' : 'on', head);   // 卡片里有黄、红提示时跟着变,取较重的一个
      E('span', '', en ? 'Flash Sale Helper' : '闪购助手', head);
      E('span', 'font-weight:400;color:#6e6e73', en ? 'Open' : '已打开', head);
      const x = E('button', BTN + 'color:#86868b;padding:0 0 0 8px;margin-left:auto', '✕', head);
      x.tabIndex = -1;
      x.setAttribute('aria-label', en ? 'Close' : '关闭');
      x.onclick = () => { closedFor = warnOf(s); host.style.display = 'none'; };
      const warn = (tone, name, state) => {
        const w = E('div', LINE + 'color:#b33000;background:rgba(255,149,0,.12);border-radius:8px;padding:6px 8px;margin-bottom:6px', '', box);
        dot(tone, w); E('span', 'font-weight:600', name, w); E('span', '', state, w);
      };
      if (s.look) warn('fail', en ? 'LIVE Manager' : '商品后台', en ? 'Not recognized' : '无法识别');
      if (s.failed) warn('warn', en ? 'Start page' : '启动页', s.failed === 'manual' ? (en ? 'Couldn’t open' : '无法打开') : (en ? 'Home page opened' : '已打开首页'));
      const next = E('div', LINE + 'justify-content:space-between;font-size:12px;color:#6e6e73', '', box);
      E('span', '', hasBtn ? (en ? 'Click Enter LIVE Manager on this page' : '点此页面中的 Enter LIVE Manager') : (en ? 'Click Enter LIVE Manager in the creator list' : '在达人列表中点 Enter LIVE Manager'), next);
      // 「详情」:展开后字不变,只转箭头;详情的字一直在,收起时用 hidden 藏(所以它的样式里不写 display)
      const more = E('button', BTN + LINE + 'flex:none;min-height:24px;padding:0 4px;font-size:12px;color:#0066cc', en ? 'Details' : '详情', next);
      more.type = 'button';
      more.id = 'fsa-guide-more';
      more.setAttribute('aria-label', en ? 'Details: Flash Sale Helper' : '详情：闪购助手');
      more.setAttribute('aria-controls', 'fsa-guide-detail');
      const arrow = E('span', 'flex:none;width:5px;height:5px;border:solid currentColor;border-width:0 1.5px 1.5px 0', '', more);
      const detail = E('div', 'margin-top:4px;font-size:12px;line-height:18px;color:#6e6e73;overflow-wrap:anywhere', '', box);
      detail.id = 'fsa-guide-detail';
      const lines = [];
      if (s.look) lines.push(...(en ? ['A page in the dedicated Chrome looks like LIVE Manager, but its address isn’t recognized, so the Flash Sale panel isn’t shown.', 'Send this address to the developer:', s.look]
        : ['专用 Chrome 中有页面像是商品后台（LIVE Manager），但地址无法识别，闪购面板未显示。', '将以下地址发送给开发者：', s.look]));
      if (s.failed && s.failed !== 'manual') lines.push(...(en ? ['The start page couldn’t be opened, so the Partner Center home page was opened this time.', 'The start page setting wasn’t changed.']
        : ['启动页无法打开，本次已打开 Partner Center 首页。', '启动页设置未更改。']));
      lines.push(...(en ? ['1. Sign in to TikTok if you aren’t signed in.', '2. Find this stream’s creator in the creator list (Creator) and click Enter LIVE Manager.', '3. The Flash Sale panel appears in the LIVE console.']
        : ['1. 未登录时，先登录 TikTok。', '2. 在达人列表（Creator）中找到本场达人，点 Enter LIVE Manager。', '3. 进入 LIVE console 后，闪购面板自动显示。']));
      for (const t of lines) E('div', 'margin-bottom:4px', t, detail);
      const paint = () => { detail.hidden = !open; more.setAttribute('aria-expanded', String(open)); arrow.style.transform = open ? 'rotate(45deg)' : 'rotate(-45deg)'; };
      more.onclick = () => { open = !open; paint(); };
      paint();
      if (hadFocus) more.focus({ preventScroll: true });
      const row = E('div', 'display:flex;justify-content:space-between;align-items:baseline;margin-top:8px', '', box);   // 「设为启动页」和语言开关在同一行
      const set = E('button', BTN + 'display:block;color:#0066cc;padding:0;text-align:left', en ? 'Set as Start Page' : '设为启动页', row);
      set.tabIndex = -1;
      set.onclick = e => { if (!e.isTrusted) return; asking = true; host.setAttribute('data-req', '${GUIDE_NONCE}'); shown = null; };
      // 语言开关「中文 | EN」:只认人真的点(isTrusted),和上面一样写一个带 GUIDE_NONCE 的请求(data-lang-req),闪购取走、存下、再写回 data-s
      const sw = E('span', 'flex:none;margin-left:8px;font-size:11px;color:#86868b;white-space:nowrap', '', row);
      sw.setAttribute('role', 'group');
      sw.setAttribute('aria-label', en ? 'Language' : '语言');
      for (const [code, label] of [['zh', '中文'], ['en', 'EN']]) {
        if (code === 'en') E('span', 'padding:0 1px', '|', sw);
        const b = E('button', BTN + 'padding:0 3px;font-size:11px;' + (code === L ? 'color:#1d1d1f;font-weight:600;cursor:default' : 'color:#0066cc'), label, sw);
        b.tabIndex = -1;
        b.dataset.lang = code;
        b.setAttribute('aria-pressed', String(code === L));
        b.onclick = e => { if (!e.isTrusted || code === (langAsk || L)) return; langAsk = code; langAskAt = Date.now(); host.setAttribute('data-lang-req', '${GUIDE_NONCE}:' + code); shown = null; };   // 后台小改合集:没重画之前也按刚点的那个语言算(点 EN 后马上点回中文不再被吞)
      }
      const said = (tone, css, text) => { const d = E('div', LINE + 'margin-top:4px;' + css, '', box); dot(tone, d); E('span', '', text, d); };
      if (s.saved) said('on', 'color:#1a7431', en ? 'Start page set' : '已设为启动页');
      else if (s.bad) said('fail', 'color:#c4000f', en ? 'Couldn’t set as start page' : '无法设为启动页');
      else if (asking) said('off', 'color:#86868b', en ? 'Saving…' : '保存中');
    };
    const warnOf = s => (s.failed ? 'F' : '') + (s.look || '');
    const tick = () => {
      const cur = document.getElementById('fsa-guide');
      if (cur && cur !== host) return;
      if (!cur) document.documentElement.appendChild(host);
      let s = null;
      try { s = JSON.parse(host.getAttribute('data-s')); } catch (e) {}
      if (s && Date.now() - s.t > 15000) s = null;   // 闪购好久没写了(退出了、连接断了):不再说"已打开"
      if (s && (s.saved || s.bad)) asking = false;
      const show = here() && s && !s.hide && closedFor !== warnOf(s);
      host.style.display = show ? '' : 'none';
      if (show) draw(s, [...document.querySelectorAll('button,a,[role=button]')].some(e => /enter live manager/i.test(e.textContent || '')));
      setTimeout(tick, 1000);
    };
    tick();
  };
  if (document.documentElement && document.readyState !== 'loading') go(); else document.addEventListener('DOMContentLoaded', go, { once: true });
})();`;
// 在页面里执行:把要显示的写给卡片,取走"设为启动页"的请求(0.11 起还有换语言的请求 data-lang-req)。这一页的地址由这里读,不听卡片的。
// 回 null(都没有)或 [data-req, location.href, data-lang-req](没有的是 null)
const GUIDE_PUSH = state => `(() => { const h = document.getElementById('fsa-guide'); if (!h) return null; h.setAttribute('data-s', ${JSON.stringify(state)}); const q = h.getAttribute('data-req'), l = h.getAttribute('data-lang-req'); if (!q && !l) return null; if (q) h.removeAttribute('data-req'); if (l) h.removeAttribute('data-lang-req'); return [q, location.href, l]; })()`;
const LOOKS_LIVE = /\bLIVE (manager|console)\b/i;
async function getJSON(p, init) {   // 带超时:Chrome 卡住时连接能建立但一直不回话
  try { const r = await fetch(BASE + p, { signal: AbortSignal.timeout(5000), ...init }); return r.ok ? await r.json() : null; } catch { return null; }
}
const cmdOf = pid => { try { return execFileSync('/bin/ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 }); } catch { return null; } };
// pid 文件里的进程号真的是闪购助手吗(记录是旧的、进程号被别的程序用了就不是)。查不了时当作是,和以前一样
const isLauncher = pid => pidAlive(pid) && (cmdOf(pid) ?? 'launcher.mjs').includes('launcher.mjs');
// 这个配置目录的 Chrome 开着吗:Chrome 把进程号写在 SingletonLock 里;记录可能是旧的,所以再看一眼它的命令行。开着就返回进程号
// lockInfo 分四种:'none' = 锁读不到或进程已死;'unknown' = 进程活着但 ps 查不出命令行(出错、超过 2 秒);'other' = 命令行拿到了、不含这个登录文件夹;'mine' = 含
function lockInfo(profile = PROFILE) {
  try {
    const pid = Number(/-(\d+)$/.exec(fs.readlinkSync(path.join(profile, 'SingletonLock')))[1]);
    if (!pidAlive(pid)) return { pid: null, state: 'none' };
    const c = cmdOf(pid);
    return { pid, state: c === null ? 'unknown' : c.includes(profile) ? 'mine' : 'other', cmd: c };   // cmd:命令行原文(0.11.9 起,给 wrongPairChrome / otherAccountOnMyPair 取调试口用);查不了是 null
  } catch { return { pid: null, state: 'none' }; }
}
function lockedChromePid(profile = PROFILE) { const l = lockInfo(profile); return l.state === 'mine' ? l.pid : null; }
// 调试口上有 Chrome 在回话,但这个账号的登录文件夹没被活着的 Chrome 占着 = 那是别的账号的 Chrome。只在清单里有两个以上账号时才查;
// 取不到进程号的测试情形(FSA_TEST_NO_PID)不拦,和今天一样
// ps 查不了(unknown)时不拦、照今天接管:直播时机器忙、ps 超时是常事,不能把自己的 Chrome 当成别人的(isLauncher 对「查不了」也是当作是)
const foreignChrome = () => MULTI && !(TEST && process.env.FSA_TEST_NO_PID) && ['none', 'other'].includes(lockInfo().state);
// 别的账号的登录文件夹被活着的 Chrome 占着吗(调试口没回话、走冷启动之前查):只认查得清的('mine'),查不了的不拦
const otherAccountChrome = () => MULTI && !(TEST && process.env.FSA_TEST_NO_PID) && SLOTS.slots.some(s => s.id !== SLOT.id && lockInfo(slotLayout(SUPPORT, s.id).profile).state === 'mine');
// 0.11.9 起(同时开两个窗口):这个账号的登录文件夹已经被活着的专用 Chrome 占着,而它的调试口不是我这一对的 = 这个账号已经在另一个窗口开着,不能再开第二个。
// 只在清单里有两个以上账号时查(单账号一字不变)。取不到调试口(不是我们开的)不拦;ps 查不了(unknown):第 1 对不拦(和今天一样,直播时 ps 超时是常事),第 2 对拦(不能把在播的窗口当成没开)。
// 位置在 main() 里读写 pid 文件之前(同传拉起不带参数的助手、而账号开在另一对口时,后面两处 foreignChrome 判断都碰不到这种情形)
// 返回原因:'port' 口是另一对的;'unknown' 第 2 对 ps 查不了;'pid2' 第 1 对 ps 连着两次查不了、窗口 2 的助手活着;不拦是 false
const wrongPairChrome = () => {
  if (!MULTI || (TEST && process.env.FSA_TEST_NO_PID)) return false;
  let l = lockInfo();
  if (l.state === 'unknown' && PAIR === 1) {   // 第 1 对:ps 超时不能当成「没开」。先再查一次;还是查不出,就看第 2 对的 pid 文件里的进程号活不活(只用 pidAlive,不再跑 ps),活着就拦
    l = lockInfo();
    if (l.state === 'unknown') { try { const o = Number(fs.readFileSync(path.join(PID_DIR, `launcher-${PAIR2_PORTS[0]}.pid`), 'utf8')); return Number.isInteger(o) && o > 0 && pidAlive(o) ? 'pid2' : false; } catch { return false; } }
  }
  if (l.state === 'unknown') return PAIR === 2 ? 'unknown' : false;
  if (l.state !== 'mine') return false;
  const p = debugPortOf(l.cmd);
  return p != null && p !== PORT ? 'port' : false;
};
// 别的账号的 Chrome 开在「我这一对」口上、或认不出它的口,才算挡路(取不到口照今天拦;口是另一对的不拦:那是另一个窗口)。旧的 otherAccountChrome 原样留着(S3h 在盯它),main() 改用这个
const otherAccountOnMyPair = () => MULTI && !(TEST && process.env.FSA_TEST_NO_PID) && SLOTS.slots.some(s => {
  if (s.id === SLOT.id) return false;
  const l = lockInfo(slotLayout(SUPPORT, s.id).profile);
  if (l.state !== 'mine') return false;
  const p = debugPortOf(l.cmd);
  return p == null || p === PORT;
});
async function refuseOtherPair(why) {
  log(why === 'port' ? '这个账号的专用 Chrome 已经在另一个窗口开着,不再开第二个,退出'
    : why === 'helper' ? '另一个窗口的闪购开的就是这个账号,不再开第二个,退出'
    : why === 'pid2' ? 'ps 连着两次查不了这个账号的专用 Chrome,而窗口 2 的闪购还活着,保守不开,退出'
    : 'ps 查不了这个账号的专用 Chrome 是谁开的(可能只是电脑忙),保守不开,退出');   // 只写编号(日志前缀里有),不写名字
  const sure = why === 'port' || why === 'helper';
  if (PAIR === 2) {
    if (sure) notify('账号已在窗口 1 中打开\n无需重复打开或退出窗口。', 'Account already open in window 1\nYou don’t need to open it again or quit a window.');
    else notify('未打开窗口 2\n无法确认账号是否已在窗口 1 中打开。30 秒后重试。', 'Window 2 wasn’t opened\nCouldn’t confirm whether the account is open in window 1. Try again in 30 seconds.');
  } else if (sure) notify('账号已在窗口 2 中打开\n在窗口 2 的闪购面板中开始或停止，无需退出窗口。', 'Account already open in window 2\nUse Start and Stop on the panel in window 2. You don’t need to quit a window.');
  else notify('账号未打开\n请勿退出直播中的窗口。\n无法确认账号是否已在窗口 2 中打开，30 秒后重试。', 'Account wasn’t opened\nDon’t quit the window that’s live.\nCouldn’t confirm whether the account is open in window 2. Try again in 30 seconds.');
  await sleep(500);   // 让通知先发出去(和 refuseForeign 一样)
  process.exit(1);
}
// 第二小步:另一对的 pid 文件里活着的闪购助手开的就是我这个账号(命令行 --slot=;没有 --slot 的是同传拉起的,开的是上次用的)
// = 这个账号已经在另一个窗口,只是它的 Chrome 可能还没把锁写出来(刚 open -n 的头一两秒)。只在多账号、第二个窗口已放出时看;另一对没有 pid 文件就什么都不做
const sameSlotOtherPair = () => {
  if (!MULTI || !PAIRS_READY || (TEST && process.env.FSA_TEST_NO_PID)) return false;
  let pid = 0;
  try { pid = Number(fs.readFileSync(path.join(PID_DIR, `launcher-${PAIR_PORTS[PAIR === 2 ? 1 : 2][0]}.pid`), 'utf8')); } catch { return false; }
  if (!(Number.isInteger(pid) && pid > 0 && pid !== process.pid && pidAlive(pid))) return false;
  const c = cmdOf(pid);
  if (c === null) return PAIR === 2 ? 'unknown' : false;   // 查不了:第 2 对保守不开;第 1 对放行(和 wrongPairChrome 里第 1 对的规矩一样)
  if (!c.includes('launcher.mjs')) return false;   // 旧号被别的程序用了
  return ((/(?:^|\s)--slot=(\S+)/.exec(c) || [])[1] || SLOTS.last) === SLOT.id ? 'helper' : false;
};
// 第二小步:第 1 对的 pid 文件里的进程号恰好被后来起的窗口 2 的闪购助手用上了(旧号复用,极少):它不是「上一个我」。只在多账号、第二个窗口已放出时看(单窗口不多跑 ps)
const otherPairsLauncher = pid => PAIR === 1 && MULTI && PAIRS_READY && /(?:^|\s)--pair=2(?=\s|$)/.test(cmdOf(pid) || '');
// 第二小步:另一对的 pid 文件里有活着的闪购助手吗(只读 pid 文件 + isLauncher)。只在多账号、第二个窗口已放出时看;单窗口永远是假(连文件都不读)
const otherWindowOpen = () => { if (!MULTI || !PAIRS_READY) return false; try { const o = Number(fs.readFileSync(path.join(PID_DIR, `launcher-${PAIR_PORTS[PAIR === 2 ? 1 : 2][0]}.pid`), 'utf8')); return Number.isInteger(o) && o > 0 && o !== process.pid && isLauncher(o); } catch { return false; } };
async function refuseForeign(where) {
  log(`${where}:${PORT} 上的专用 Chrome 不是这个账号的登录文件夹开的,不接管,退出`);   // 只写编号,不写名字
  if (otherWindowOpen()) notify(`窗口 ${PAIR} 已打开其他账号\n此账号未打开。再次打开闪购助手，选择「关闭窗口…」。`, `Window ${PAIR} has another account open\nThis account wasn’t opened. Open Flash Sale Helper again and choose “Close window…”.`);
  else notify('其他账号正在使用\n在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\n窗口已关闭时，先点程序坞中的图标。', 'Another account is open\nTo switch, press ⌘Q in the dedicated Chrome, then open Flash Sale Helper again after about 15 seconds.\nIf its windows are closed, click its Dock icon first.');
  await sleep(500);   // 让通知先发出去(main().catch 里也是这样等 0.5 秒再退出)
  process.exit(1);    // 不是 throw:throw 会被 main().catch 变成「出错:」通知,重复一条
}
async function waitUntil(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(300); }
  return null;
}
// ───────── 同时开两个窗口:前台入口(第二小步)─────────
// 只在双击 .app、两个以上账号、第二个窗口已放出(PAIRS_READY)时走;都只在 PAIR 为 1 的入口进程里跑。名字只出现在弹框里,日志只写编号
const CONFIRM_SCRIPT = ['on run argv', 'set r to display dialog (item 2 of argv) with title (item 1 of argv) buttons {(item 4 of argv), (item 3 of argv)} default button (item 4 of argv) cancel button (item 4 of argv) giving up after 60', 'if gave up of r then return "CANCEL"', 'return button returned of r', 'end run'];
const noteBox = (title, body) => runOsa(osaScript(NOTE_SCRIPT, [title, body, tt('好', 'OK')]), 65000);
// 两个按钮的确认框,默认按钮是「取消」;点了「关闭」才返回真(取消、60 秒没点、没有 osascript 都是假)
const confirmBox = (title, body) => { const ok = tt('关闭', 'Close'); const r = runOsa(osaScript(CONFIRM_SCRIPT, [title, body, ok, tt('取消', 'Cancel')]), 65000); return r.ok && !r.timedOut && r.out === ok; };
const pickPair = busy => { for (let n = 1; n <= MAX_PAIRS; n++) if (!busy[n]) return n; return null; };
// 现在哪些账号开着、各在第几对、有没有活着的闪购助手。三个来源:各账号登录文件夹的锁(读命令行算对子)、两对 pid 文件里活着的闪购助手(命令行读 --slot=;
// 没有 --slot 的是同传拉起的,算上次用的账号)、两对口有没有应答。规矩:ps 查不了的一律算「开着」(unsure:不列、不接回、不让关);两个来源对不上
// (同一对认出两个账号、助手和 Chrome 不在同一对)记 conflict(调用的地方只弹「好」);总共约 4 秒的上限,到了返回 { timeout: true }。clock 只给测试换
async function openAccounts(clock = Date.now) {
  const t0 = clock(), over = () => clock() - t0 > 4000;
  const pairOfPort = p => (p === PAIR_PORTS[1][0] ? 1 : p === PAIR_PORTS[2][0] ? 2 : null);
  const accts = new Map();   // id -> { id, pair: 1 | 2 | null(口不是我们的), chrome, helper, unsure }
  let conflict = false;
  for (const s of SLOTS.slots) {
    if (over()) return { timeout: true };
    const l = lockInfo(slotLayout(SUPPORT, s.id).profile);
    if (l.state === 'mine') accts.set(s.id, { id: s.id, pair: pairOfPort(debugPortOf(l.cmd)), chrome: true, helper: false, unsure: false });
    else if (l.state === 'unknown') accts.set(s.id, { id: s.id, pair: null, chrome: true, helper: false, unsure: true });
  }
  const helpers = {};   // 对子 -> { pid, id(null = 认不出是哪个账号) }
  for (let n = 1; n <= MAX_PAIRS; n++) {
    if (over()) return { timeout: true };
    let pid = 0;
    try { pid = Number(fs.readFileSync(path.join(PID_DIR, `launcher-${PAIR_PORTS[n][0]}.pid`), 'utf8')); } catch {}
    if (!(Number.isInteger(pid) && pid > 0 && pid !== process.pid && pidAlive(pid))) continue;
    const c = cmdOf(pid);
    if (c !== null && !c.includes('launcher.mjs')) continue;   // 旧号被别的程序用了
    helpers[n] = { pid, id: c === null ? null : ((/(?:^|\s)--slot=(\S+)/.exec(c) || [])[1] || SLOTS.last) };
  }
  for (const [k, h] of Object.entries(helpers)) {
    const n = Number(k);
    if (h.id == null) continue;   // 认不出是哪个账号:这一对算忙,账号那边不动
    const a = accts.get(h.id);
    if (!a) accts.set(h.id, { id: h.id, pair: n, chrome: false, helper: true, unsure: false });
    else if (a.unsure) continue;
    else if (a.pair === n) a.helper = true;
    else conflict = true;   // 这个账号的 Chrome 不在这一对上,助手却在这一对
  }
  const busy = {};
  for (let n = 1; n <= MAX_PAIRS; n++) {
    if (over()) return { timeout: true };
    const seen = [...accts.values()].filter(a => a.pair === n);
    if (seen.length > 1) conflict = true;   // 同一对认出两个账号
    busy[n] = !!helpers[n] || seen.length > 0 || (await portOpen(PAIR_PORTS[n][0])) || (await portOpen(PAIR_PORTS[n][1]));
  }
  return { timeout: false, conflict, list: [...accts.values()], helpers, busy };
}
// 把「Chrome 开着、没有闪购助手」的窗口逐个接回(各回各的对子,不改「上次用的」),同时起、一个失败不影响其余;结果写日志(只写编号)、发一条通知,然后退出
async function reattachAll(list) {
  log(`前台启动:接回 ${list.length} 个窗口(${list.map(a => `${a.id}@${a.pair}`).join('、')})`);
  const rs = await Promise.all(list.map(a => startChild(a.id, a.pair).catch(e => ({ failed: e }))));
  const bad = [], wait = [];
  rs.forEach((r, i) => {
    const a = list[i], w = `${a.id}@${a.pair}`;
    if (r.up) log(`前台启动:接回 ${w}:状态口有应答`);
    else if (r.pending) { wait.push(a); log(`前台启动:接回 ${w}:8 秒了状态口还没应答(它接着在后台跑)`); }
    else { bad.push(a); log(`前台启动:接回 ${w} 没成:${r.failed ? (r.failed.code || r.failed.message) : `8 秒内自己退出了,退出码 ${r.exited.code == null ? '无' : r.exited.code}`}`); }
  });
  const ok = list.length - bad.length;
  // 通知:先看一个都没接回,再看接回的全都没就绪,最后才是一般情况
  const n = ok, m = wait.length, k = bad.length, zh = [], en = [];
  if (!n) {
    zh.push('窗口重新连接失败', '原因见运行日志，位置见使用说明「遇到问题」。');
    en.push('Couldn’t reconnect windows', 'See the run log. Its location is in the guide under Troubleshooting.');
  } else {
    if (m === n) {
      zh.push(`正在重新连接 ${n} 个窗口`, '尚未就绪。');
      en.push(n === 1 ? 'Reconnecting 1 window' : `Reconnecting ${n} windows`, 'Not ready yet.');
    } else {
      zh.push(`已重新连接 ${n} 个窗口`);
      en.push(n === 1 ? 'Reconnected 1 window' : `Reconnected ${n} windows`);
      if (m) { zh.push(`其中 ${m} 个尚未就绪。`); en.push(`${m} of them not ready yet.`); }
    }
    if (k) { zh.push(`${k} 个窗口连接失败，原因见运行日志，位置见使用说明「遇到问题」。`); en.push(`${k} couldn’t be reconnected. See the run log. Its location is in the guide under Troubleshooting.`); }
  }
  notify(zh.join('\n'), en.join('\n'));
  await sleep(500);   // 让通知先发出去
  process.exit(bad.length ? 1 : 0);
}
// 关一个窗口 = 让那一对的专用 Chrome 自己正常退出(调试接口发 Browser.close,走 Chrome 自己的收尾;不发信号、不杀进程)。
// 动手前再核一次:这个账号的登录文件夹还被活着的专用 Chrome 占着、它的调试口就是这一对的;对不上就什么都不做。之后最多等 20 秒看它退出
async function closeWindowAt(a) {
  const prof = slotLayout(SUPPORT, a.id).profile, port = PAIR_PORTS[a.pair][0];
  const l = lockInfo(prof);
  if (l.state !== 'mine' || debugPortOf(l.cmd) !== port) return 'mismatch';
  let v = null;
  try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) }); v = r.ok ? await r.json() : null; } catch {}
  const url = v && typeof v.webSocketDebuggerUrl === 'string' && v.webSocketDebuggerUrl.startsWith(`ws://127.0.0.1:${port}/`) ? v.webSocketDebuggerUrl : null;
  if (!url) return 'no_port';
  try { const c = await CDP.connect(url, 5000); try { await c.send('Browser.close', {}, undefined, 5000); } catch {} c.abort('关窗口'); } catch { return 'no_port'; }
  return (await waitUntil(() => !pidAlive(l.pid), 20000)) ? 'closed' : 'still_open';
}
// 「关闭窗口…」:按账号名列开着的窗口(窗口 1 标「由 LiveCueDesk 控制」),选一个、确认(默认是「取消」),再关。都在里面退出
async function closeOneWindow(closable) {
  const rows = closable.map(a => { const i = SLOTS.slots.findIndex(s => s.id === a.id), nm = slotName(SLOTS.slots[i]) || a.id; return { a, nm, row: tt(`窗口 ${a.pair}${a.pair === 1 ? '（由 LiveCueDesk 控制）' : ''}：${nm}`, `Window ${a.pair}${a.pair === 1 ? ' (controlled by LiveCueDesk)' : ''}: ${nm}`) }; });
  const r = runOsa(osaScript(CHOOSE_SCRIPT, [tt('选择要关闭的窗口', 'Choose a window to close'), tt('30 秒后自动取消。', 'Cancels automatically after 30 seconds.'), tt('下一步', 'Next'), tt('取消', 'Cancel'), rows[0].row, ...rows.map(x => x.row)]), 30000);
  const pick = r.ok && !r.timedOut ? rows.find(x => x.row === r.out) : null;
  if (!pick) { log('前台启动:关窗口取消(或超时),什么都没关'); process.exit(0); }
  const { a, nm } = pick;
  if (!confirmBox(tt(`关闭窗口 ${a.pair}？`, `Close window ${a.pair}?`), tt(`窗口 ${a.pair}（${nm}）的商品后台和闪购将一同关闭。\n直播中请勿关闭。`, `LIVE Manager and Flash Sale in window ${a.pair} (“${nm}”) will close too.\nDon’t close it while you’re live.`))) { log(`前台启动:关窗口 ${a.pair} 没确认,什么都没关`); process.exit(0); }
  const res = await closeWindowAt(a);
  if (res === 'closed') { log(`前台启动:窗口 ${a.pair}(${a.id})已关`); notify(`窗口 ${a.pair} 已关闭\n该窗口的闪购将随之退出。`, `Window ${a.pair} closed\nIts Flash Sale will quit too.`); }
  else if (res === 'mismatch') { log(`前台启动:窗口 ${a.pair}(${a.id})动手前再核对不上(登录文件夹没被占着、或口不是这一对的),什么都没关`); notify(`窗口 ${a.pair} 可能已关闭\n未做任何更改。`, `Window ${a.pair} may already be closed\nNothing was changed.`); }
  else if (res === 'no_port') { log(`前台启动:窗口 ${a.pair}(${a.id})的调试接口连不上,没关成`); notify(`无法关闭窗口 ${a.pair}\n未做任何更改，稍后重试。`, `Couldn’t close window ${a.pair}\nNothing was changed. Try again in a moment.`); }
  else { log(`前台启动:窗口 ${a.pair}(${a.id})发了关闭,20 秒后专用 Chrome 还在`); notify(`窗口 ${a.pair} 仍未关闭\n检查该窗口中是否有待处理的确认框。`, `Window ${a.pair} is still open\nCheck that window for an open confirmation.`); }
  await sleep(500);
  process.exit(res === 'closed' || res === 'mismatch' ? 0 : 1);
}
// 入口。什么都没开着:原样返回(frontDoor 接着走 0.11.8 的路)。其余都在这里退出
async function frontDoorMulti() {
  const oa = await openAccounts();
  if (oa.timeout || oa.conflict) {
    log(`前台启动:${oa.timeout ? '查开着的窗口超过 4 秒' : '两个窗口认不清各是哪个账号'},只弹提示`);
    noteBox(tt('无法确认已打开的窗口', 'Couldn’t confirm which windows are open'), tt('未做任何更改。30 秒后再次打开闪购助手。', 'Nothing was changed. Open Flash Sale Helper again in 30 seconds.'));
    process.exit(0);
  }
  const orphans = oa.list.filter(a => a.chrome && !a.unsure && a.pair != null && !oa.helpers[a.pair]);
  if (orphans.length) await reattachAll(orphans);   // 里面一定 process.exit
  if (!oa.list.length && Object.values(oa.busy).every(b => !b)) return;   // 什么都没开着:回到 0.11.8 的路
  const pair = pickPair(oa.busy);
  const openIds = new Set(oa.list.map(a => a.id));
  for (const h of Object.values(oa.helpers)) if (h.id) openIds.add(h.id);
  const rows = pair ? SLOTS.slots.map((s, i) => ({ s, row: `${i + 1}. ${slotName(s) || s.id}` })).filter(x => !openIds.has(x.s.id)) : [];
  const closable = oa.list.filter(a => a.chrome && !a.unsure && a.pair != null).sort((x, y) => x.pair - y.pair);
  const addRow = pair && SLOTS.slots.length < 20 ? tt('添加账号…', 'Add account…') : null;
  const closeRow = closable.length ? tt('关闭窗口…', 'Close window…') : null;
  const all = [...rows.map(x => x.row), ...(addRow ? [addRow] : []), ...(closeRow ? [closeRow] : [])];
  if (!all.length) { log('前台启动:没有能打开的账号、也没有能关的窗口,只弹提示'); noteBox(tt('无可用操作', 'Nothing to open or close'), tt('没有可打开的账号，也没有可关闭的窗口。', 'There’s no account to open and no window to close.')); process.exit(0); }
  const title = pair ? tt(`在窗口 ${pair} 中打开账号`, `Open an account in window ${pair}`) : tt('已打开 2 个窗口', '2 windows open');
  const prompt = pair
    ? tt('直播中请勿打开。\n30 秒后自动取消。', 'Don’t open one while you’re live.\nCancels automatically after 30 seconds.')
    : tt('最多 2 个。打开其他账号前需关闭一个窗口。\n30 秒后自动取消。', 'The limit is 2. Close a window to open another account.\nCancels automatically after 30 seconds.');
  const r = runOsa(osaScript(pair ? CHOOSE_NODEFAULT_SCRIPT : CHOOSE_SCRIPT, [title, prompt, pair ? tt('打开', 'Open') : tt('下一步', 'Next'), tt('取消', 'Cancel'), pair ? '' : all[0], ...all]), 30000);
  if (!r.ok || r.timedOut || !all.includes(r.out)) { log('前台启动:取消(或超时),什么都没起'); process.exit(0); }
  if (r.out === closeRow) await closeOneWindow(closable);   // 里面一定 process.exit
  let id = null, added = false;
  if (r.out === addRow) {
    const name = promptName();
    if (name == null) { log('前台启动:取消(或超时),什么都没起'); process.exit(0); }
    const a = addAccount(name, { keepLast: pair !== 1 });
    if (!a) process.exit(1);   // 清单写不进去(addAccount 已经记了一行)
    id = a.id; added = true;
  } else id = rows.find(x => x.row === r.out).s.id;
  if (pair === 1 && !added) setLast(id);   // 「上次用的」只跟窗口 1 走(同传「打开」开的是它)
  log(`前台启动:选了 ${id},开在窗口 ${pair}`);
  const res = await startChild(id, pair);
  if (res.up) { log(`前台启动:${id}@${pair} 的状态口有应答,入口退出`); process.exit(0); }
  if (res.pending) {
    log(`前台启动:8 秒了 ${id}@${pair} 的状态口还没应答,入口退出(它接着在后台跑)`);
    notify(`窗口 ${pair} 正在打开\n尚未就绪。`, `Window ${pair} is opening\nNot ready yet.`);
    await sleep(500); process.exit(0);
  }
  log(`前台启动:${id}@${pair} 没打开:${res.failed ? (res.failed.code || res.failed.message) : `8 秒内自己退出了,退出码 ${res.exited.code == null ? '无' : res.exited.code}`}`);
  notify(`窗口 ${pair} 打开失败\n原因见运行日志，位置见使用说明「遇到问题」。`, `Couldn’t open window ${pair}\nSee the run log. Its location is in the guide under Troubleshooting.`);
  await sleep(500);
  process.exit(1);
}

// 页面一创建就会执行:只在 LIVE Manager 的顶层页面里跑,等 DOM 准备好再装脚本(脚本自己防重复加载)
function wrap(src) {
  return `(() => {
  if (window.top !== window) return;
  if (!${MATCH}.test(location.href)) return;
  const run = () => { try {
${src}
  } catch (e) { console.error('[闪购助手] 脚本加载失败', e); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true }); else run();
})();`;
}

// 最小的 Chrome 调试协议客户端(Node 22+ 自带 WebSocket)
class CDP {
  static connect(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const t = timeoutMs ? setTimeout(() => { try { ws.close(); } catch {} reject(new Error('连 Chrome 调试接口超时')); }, timeoutMs) : null;
      ws.onopen = () => { clearTimeout(t); resolve(new CDP(ws)); };
      ws.onerror = () => { clearTimeout(t); reject(new Error('连不上 Chrome 调试接口')); };
    });
  }
  constructor(ws) {
    this.ws = ws; this.seq = 0; this.pending = new Map(); this.late = new Map(); this.listeners = []; this.done = false; this.closeInfo = '';
    // 连接断了:所有没回的请求立刻失败,closed 变成已完成。断了不等于 Chrome 关了,上层(和专用 Chrome 的连接)去查
    this.closed = new Promise(resolve => {
      this.finish = () => { if (this.done) return; this.done = true; for (const p of this.pending.values()) p.reject(new Error(`${p.method}: 和 Chrome 的连接断了`)); this.pending.clear(); this.late.clear(); resolve(); };
    });
    ws.onclose = e => { if (!this.closeInfo) this.closeInfo = `code=${e.code}${e.reason ? ` reason=${e.reason}` : ''} wasClean=${e.wasClean}`; this.finish(); };
    ws.onmessage = e => {
      if (this.done) return;   // 已经放弃的连接:晚到的消息不算
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.id) {
        const p = this.pending.get(m.id);
        if (!p) {   // 已经超时的请求过后才回来:交给 onLate(比如撤掉不再需要的小脚本)
          const late = this.late.get(m.id);
          if (late) { this.late.delete(m.id); if (!m.error) { try { late(m.result); } catch (err) { log(`处理 Chrome 消息出错:${err.message}`); } } }
          return;
        }
        this.pending.delete(m.id);
        if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`)); else p.resolve(m.result);
      } else for (const fn of this.listeners) { try { fn(m); } catch (e) { log(`处理 Chrome 消息出错:${e.message}`); } }
    };
  }
  // timeoutMs:页面弹着确认框时 JS 是停住的,Runtime.evaluate 会一直不回,要有超时。
  // 超时以后 Chrome 里那条请求还排着,过后可能照样执行:onLate(result) 收这种晚到的回话
  send(method, params = {}, sessionId, timeoutMs, onLate) {
    const id = ++this.seq;
    if (this.done || this.ws.readyState !== 1) return Promise.reject(new Error(`${method}: 和 Chrome 的连接断了`));
    this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      if (timeoutMs) setTimeout(() => {
        if (!this.pending.delete(id)) return;
        if (onLate) { this.late.set(id, onLate); if (this.late.size > 500) this.late.delete(this.late.keys().next().value); }
        reject(new Error(`${method}: 超时`));
      }, timeoutMs);
    });
  }
  on(fn) { this.listeners.push(fn); }
  // 放弃这条连接。不能等 onclose:对方不回话的连接(睡眠醒来后半死的那种)ws.close() 之后 onclose 一直不来(可能等很久),所以这边自己收尾
  abort(why) { this.closeInfo = why; this.finish(); try { this.ws.close(); } catch {} }
}

// ───────────────────────── 只读状态接口 ─────────────────────────
// 在页面里执行:从脚本的状态(window.FSA.state)和列表数据里取一份快照。只读,不点击、不写日志、不发网络请求。
const SNAPSHOT = `(() => {
  const F = window.FSA;
  if (!F || !F.state || !F.state.products) return { fsa: false };
  const S = F.state;
  const num = v => (v == null || v === '' || isNaN(+v) ? null : +v);
  const stock = {};   // product_id -> 这一场/这一轮的闪购库存(页面数据)
  try {
    for (const list of document.querySelectorAll('[class*="virtualized-container"]')) {
      let items = null;
      for (const el of list.querySelectorAll('[style*="absolute"]')) {
        const k = Object.keys(el).find(k => k.startsWith('__reactFiber$'));
        for (let f = k && el[k], i = 0; f && i < 6 && !items; f = f.return, i++) { const p = f.memoizedProps; if (p && p.data && Array.isArray(p.data.items)) items = p.data.items; }
        if (items) break;
      }
      for (const it of items || []) {
        const pr = it && it.data && (it.data.product || (it.data.data && it.data.data.product));
        if (!pr || pr.product_id == null) continue;
        const ex = (pr.exclusive_stock_with_promotion_info || {}).exclusive_stock || {};
        stock[String(pr.product_id)] = { left: num(ex.remain_inventory_quantity), total: num(ex.reserved_inventory_quantity) };
      }
    }
  } catch (e) {}
  // 验证码:新版本脚本自己判断(FSA.captchaVisible);旧版本用同样的规则(要真的显示出来、够大、在视口里)
  const cap = typeof F.captchaVisible === 'function' ? !!F.captchaVisible() : [...document.querySelectorAll('#captcha_container,#captcha-verify-image,[id*="captcha" i],[class*="captcha" i],iframe[src*="captcha" i]')]
    .some(e => { if (!e.isConnected || !e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') return false; const r = e.getBoundingClientRect(); return r.width >= 200 && r.height >= 120 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; });
  const products = [...S.products.values()].filter(p => p.known).map(p => ({
    id: p.key, title: p.title, shop: p.shop || null, state: p.state, enabled: !!p.enabled, userSet: !!p.userSet, round: num(p.round),
    expEnd: num(p.expEnd), nextStartAt: num(p.nextStartAt), restarts: num(p.restarts), remain: num(p.remain), stock: stock[p.key] || null,
    badge: num(p.badge), skip: typeof p.skip === 'string' ? p.skip : null,
    ...(typeof p.checked === 'boolean' ? { checked: p.checked } : {}),   // 0.10 起:面板上那个勾画成什么样。旧页面脚本没有:这个键就不出现,不补默认值
  }));
  // 日志里的时间:新版本(0.7.2 起)带 at(毫秒);旧版本只有钟点、没有日期,不猜,这些条目不当提示用
  const log = (S.log || []).slice(-300).map(e => ({ at: num(e.at), msg: String(e.msg || '') }));
  // 0.10 起:页面脚本给 /status 顶层的 approvals_pending、cutoff_at(FSA.statusFields(),只读);旧版本没有 → 0 / null(见 pageExtras)
  let extra = null;
  try { if (typeof F.statusFields === 'function') { const x = F.statusFields(); if (x && typeof x === 'object') extra = { approvals_pending: x.approvals_pending, cutoff_at: x.cutoff_at }; } } catch (e) {}
  // 0.11 起:页面上选的语言(FSA.lang() → {lang, at},只读);旧版本没有 → null。只给闪购对语言用,不进 /status
  let lang = null;
  try { if (typeof F.lang === 'function') { const x = F.lang(); if (x && typeof x === 'object') lang = { lang: String(x.lang), at: +x.at }; } } catch (e) {}
  // 0.11.8 起:给"已停止的记录"用的几个数(只读,只给闪购用,不进 /status):st = 这一页知道的最近一次运行的开始时间(页面的 S.startedAt 和
  // 存档 fsa.v3 的 startedAt 取大的;没接着跑的页面 S.startedAt 是 0),run = 存档里是不是写着在运行,now = 页面此刻的时间,
  // guard = 开机守门留下的记号(只取那四个数;没有是 null)。存档读不了、内容坏了 → rs 是 null(闪购把这一页当作拿不准)。
  // 记号两处都看:先看这个页面的 window.__FSA_RESUME_GUARD__;没有再看同一个标签页的 sessionStorage 里那一份(fsa.resumeGuard,守门动手时一起留的:
  // 动手以后页面又跳转、刷新过,window 上那个就没了,这一份还在)。sessionStorage 读不了只当没有记号,不连累前面三个数
  let rs = null;
  try {
    const s = JSON.parse(localStorage.getItem('fsa.v3') || 'null'), o = s && typeof s === 'object' ? s : {};
    let g = window.__FSA_RESUME_GUARD__;
    if (!g || typeof g !== 'object') { try { g = JSON.parse(sessionStorage.getItem('fsa.resumeGuard') || 'null'); } catch (e) { g = null; } }
    rs = { st: Math.max(+o.startedAt || 0, +S.startedAt || 0), run: !!o.running, now: Date.now(), guard: g && typeof g === 'object' ? { at: num(g.at), startedAt: num(g.startedAt), savedAt: num(g.savedAt), did: num(g.did) } : null };
  } catch (e) {}
  // 后台小改合集:给 /status 的 last_stop 用(只读,只给闪购用):页面脚本自己的 FSA.stopRequest()(只读 fsa.stopReq、fsa.stopAck 和本页的
  // window.__FSA_PENDING_STOP__,不写任何东西)。只挑几个数和短字符串;没有这个函数、出错 → sq 是 null
  let sq = null;
  try {
    if (typeof F.stopRequest === 'function') {
      const x = F.stopRequest(), q = x && x.request, k = x && x.ack, str = v => (typeof v === 'string' ? v.slice(0, 64) : null);
      sq = { req: q && typeof q === 'object' ? { at: num(q.at), source: str(q.source), request_id: str(q.request_id) } : null,
             ack: k && typeof k === 'object' ? { at: num(k.at), how: str(k.how) } : null };
    }
  } catch (e) {}
  return { fsa: true, v: F.__v || null, running: !!S.running || !!S.resumePending, leader: !!S.leader || !!S.resumePending, paused: String(S.paused || ''), buyNow: !!S.buyNow, listOk: !!S.listOk, captcha: cap, products, log, extra, lang, rs, sq };
})()`;

const iso = ms => (ms && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
// 0.10 起 /status 顶层多两个字段(页面脚本的 FSA.statusFields() 给,见 SNAPSHOT 里的 extra;旧的页面脚本没有,就是 0 和 null):
//   approvals_pending  整数:有几件事等人在闪购助手面板上点「批准」。没有、不知道时是 0
//   cutoff_at          面板上设的截止时间,ISO 8601、带时区偏移(比如 2026-10-29T23:30:00+08:00);没设、不知道时是 null
const NO_EXTRAS = Object.freeze({ approvals_pending: 0, cutoff_at: null });
const ISO_OFFSET_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?[+-]\d{2}:\d{2}$/;
const isoLocal = ms => {   // 毫秒 → 本机时区的 ISO 8601(带偏移,到秒)
  const d = new Date(ms), off = -d.getTimezoneOffset(), p = n => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off < 0 ? '-' : '+'}${p(off / 60)}:${p(off % 60)}`;
};
const saneMs = ms => Number.isFinite(ms) && ms > 946684800000 && ms < 4102444800000;   // 2000–2100 年之间才当真
function pageExtras(x) {
  if (!x || typeof x !== 'object') return { ...NO_EXTRAS };
  const n = x.approvals_pending, c = x.cutoff_at;
  let cutoff = null;
  if (typeof c === 'string' && ISO_OFFSET_RE.test(c) && saneMs(Date.parse(c))) cutoff = c;   // 已经带偏移的:原样
  else { const ms = typeof c === 'number' ? c : typeof c === 'string' && c ? Date.parse(c) : NaN; if (saneMs(ms)) cutoff = isoLocal(ms); }
  return { approvals_pending: typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 1e6 ? n : 0, cutoff_at: cutoff };
}
const ALERT_LEVEL = m => /^🚨/u.test(m) ? 'error' : /^(❌|⚠️|⏸|↪|❓|✋|🛑|📦)/u.test(m) ? 'warn' : /^(✅|🖥)/u.test(m) ? 'info' : null;
const ALERT_MAX_AGE = 12 * 3600e3;
// 把页面快照换成对外的格式(字段说明见 docs/flash-status-contract.md)
function toStatus(raw, dialogMsg) {
  const now = Date.now();
  const productState = p => p.state === 'active' ? (p.expEnd && now - p.expEnd > 30000 ? 'unknown' : 'live')   // 结束时间已过还说进行中:不可信
    : p.state === 'upcoming' ? 'between_rounds' : p.state === 'ready' ? 'pending' : p.state === 'none' ? 'no_sale'
    : p.state === 'ended' ? (p.userSet && !p.enabled ? 'ended_by_user' : 'stopped') : 'unknown';
  const products = raw.products.map(p => {
    const state = productState(p);
    return {
      product_id: p.id, title: p.title, shop: p.shop, state,
      round: p.round > 0 ? p.round : null,
      round_ends_at: state === 'live' ? iso(p.expEnd) : null,
      next_round_at: state === 'between_rounds' ? iso(p.nextStartAt) : null,
      stock_left: p.stock && p.stock.left != null ? p.stock.left : p.remain,
      stock_total: p.stock ? p.stock.total : null,
      renewals: p.restarts, enabled: p.enabled,
      ...(typeof p.checked === 'boolean' ? { checked: p.checked } : {}),   // 0.10 起,见 SNAPSHOT:没有就不出现
      position: p.badge > 0 ? p.badge : null,   // 卡片左边的序号(最后一次在可视区看到时的值)
      skip: p.skip,                              // 故意不续开的原因代码,null = 会续开
    };
  });
  const alerts = raw.log.map(e => ({ at: e.at, level: ALERT_LEVEL(e.msg), text: e.msg }))
    .filter(a => a.level && a.at && now - a.at < ALERT_MAX_AGE).slice(-20).map(a => ({ ...a, at: iso(a.at) }));
  let paused = null;
  if (dialogMsg != null) paused = 'awaiting_approval';
  else if (!raw.running) paused = 'not_started';
  else if (raw.captcha || /验证/.test(raw.paused)) paused = 'captcha';
  else if (raw.paused) paused = /没有批准|没批准/.test(raw.paused) ? 'user_interaction' : 'error';
  const page = raw.captcha ? 'captcha' : (!raw.buyNow || !raw.listOk) ? 'no_list' : 'ok';
  return { page, page_version: raw.v, running: raw.running, paused_reason: paused, ...pageExtras(raw.extra), products, alerts };
}

// 控制接口的密钥(0.9.3 起每次启动换一把):32 字节随机数,64 位十六进制。先写同目录下的临时文件(600)再改名替换,
// 每次发之前现读的一方(中控)不会读到写了一半的文件。startStatusServer 在开始监听之前调用。
function writeTokenFile(t) {
  const dir = path.dirname(TOKEN_FILE);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${path.basename(TOKEN_FILE)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try { fs.writeSync(fd, t + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, TOKEN_FILE);
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}
function rotateControlToken() {
  let previous = null;   // 端口被占(另一个闪购助手开着)时还原用,见 startStatusServer
  try { const s = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); if (/^[0-9a-f]{64}$/.test(s)) previous = s; } catch {}
  const token = crypto.randomBytes(32).toString('hex');
  writeTokenFile(token);
  return { token, previous };
}
const CONTROL_PATHS = { '/start': 'start', '/stop': 'stop', '/resume': 'resume' };
const WORD = { start: '开始', stop: '停止', resume: '继续' };
// source:谁发的。取自请求体的 "source",没有就取 X-FSA-Source 头,都没有就是 "unknown"。只认 1–64 个 [A-Za-z0-9._:-]
const SOURCE_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const who = source => source === 'tlt' ? '中控' : source === 'unknown' ? '外部程序' : `外部程序(${source})`;
function headerSource(req) {   // 头里的 source 不合规:当作没带(unknown),不因此拒绝
  const v = req.headers['x-fsa-source'];
  return v != null && SOURCE_RE.test(String(v)) ? String(v) : 'unknown';
}
// request_id(0.10 起):发指令的一方给这个指令的编号,原样进控制记录、提示,也交给页面脚本(FSA.control 的第三个参数)。
// 取自请求体的 "request_id",体里没有这个键就取 X-FSA-Request-Id 头。规则和 source 一样(1–64 个 [A-Za-z0-9._:-]),
// 但不合规时不是当没带,而是拒绝:400 bad_request_id(体里的、头里的都一样)
const REQUEST_ID_RE = SOURCE_RE;
function headerRequestId(req) {   // 头里合规的 request_id(只用来给 403/405 那些记录行带上),没有或不合规是 null
  const v = req.headers['x-fsa-request-id'];
  return v != null && REQUEST_ID_RE.test(String(v)) ? String(v) : null;
}
const ridField = rid => (rid ? { request_id: rid } : {});           // 控制记录里的 request_id(没有就不写这个键)
const ridTag = rid => (rid ? `(request_id=${rid})` : '');          // 提示文字末尾的 request_id(和页面脚本 0.10 的写法一样)
// 在页面里执行:页面脚本刚为这个指令记的那一行日志(会出现在 alerts 里)带没带这个 request_id。带了,闪购助手就不另记一条;
// 没带(不认 request_id 的页面脚本),闪购助手另记一条带编号的 info 提示,所以每个带 request_id 的指令在 alerts 里都找得到它
const LOGGED_RID = rid => `(() => { try { const L = (window.FSA && window.FSA.state && window.FSA.state.log) || []; return L.slice(-5).some(e => String(e && e.msg).includes(${JSON.stringify(rid)})); } catch (e) { return false; } })()`;
// 控制请求先过这几条,不满足就 403(请求方一律只看到 forbidden)、什么都不做:本机 Host(在外面查);
// 不带 Origin / Sec-Fetch-*(浏览器里的网页一定会带);Authorization: Bearer <密钥>;Content-Type: application/json。
// 密钥文件还没写成(token 为 null):503 token_unavailable。
// 过了这几条以后,请求体写错了回 400 + 代码(不是 403,免得中控以为密钥过期):不是 JSON 对象 → bad_json;
// "source" 不是合规的字符串 → bad_source;request_id(体里的或头里的)不合规 → bad_request_id(0.10 起)。别的键不管(以后的版本可能会用)。
// 返回 { ok, source, requestId, http, error, reason }:reason 是原因代码,进控制记录;requestId 只在合规时有(否则 null)
function checkControl(req, body, token) {
  const h = req.headers;
  let source = headerSource(req), j = null;
  try { j = JSON.parse(body); } catch {}
  const isObj = j && typeof j === 'object' && !Array.isArray(j);
  if (isObj && 'source' in j) source = typeof j.source === 'string' && SOURCE_RE.test(j.source) ? j.source : 'invalid';
  let requestId = null, ridBad = false;
  if (isObj && 'request_id' in j) { if (typeof j.request_id === 'string' && REQUEST_ID_RE.test(j.request_id)) requestId = j.request_id; else ridBad = true; }
  else if (h['x-fsa-request-id'] != null) { const v = String(h['x-fsa-request-id']); if (REQUEST_ID_RE.test(v)) requestId = v; else ridBad = true; }
  const no = (reason, http = 403, error = 'forbidden') => ({ ok: false, source, requestId, reason, http, error });
  if ('origin' in h) return no('origin');
  if ('sec-fetch-site' in h || 'sec-fetch-mode' in h) return no('sec_fetch');
  if (!token) return no('token_unavailable', 503, 'token_unavailable');
  if (!h.authorization) return no('no_token');
  const m = /^Bearer ([0-9a-f]+)$/.exec(String(h.authorization));
  if (!m || m[1].length !== token.length || !crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(token))) return no('bad_token');
  if (!/^application\/json\s*(;\s*charset=utf-8\s*)?$/i.test(String(h['content-type'] || ''))) return no('content_type');
  if (!isObj) return no('bad_json', 400, 'bad_json');
  if (source === 'invalid') return no('bad_source', 400, 'bad_source');
  if (ridBad) return no('bad_request_id', 400, 'bad_request_id');
  return { ok: true, source, requestId };
}

// 后台小改合集(B3):中控接口端口开不起来时,过多久先问一次口上是谁、不是闪购助手就发通知。FSA_TEST_BUSY_MS 只在测试模式认(测试用来改短)
const PORT_BUSY_MS = TEST && Number(process.env.FSA_TEST_BUSY_MS) > 0 ? Number(process.env.FSA_TEST_BUSY_MS) : 25000;
// control(action, source, requestId) → { code: 'accepted' | <拒绝代码>, queued?: true }
function startStatusServer(getStatus, control) {
  const hosts = new Set([`127.0.0.1:${STATUS_PORT}`, `localhost:${STATUS_PORT}`]);
  // 先换好密钥文件,再开始监听。写不进去(磁盘满、权限不对……)也照常监听:状态、Chrome、装脚本都不受影响,
  // 只有控制请求回 503 token_unavailable;每 5 秒重写一次,写成了控制就能用
  let token = null, previous = null, listenFailed = false;
  const tryToken = first => {
    try { ({ token, previous } = rotateControlToken()); liveToken = token; if (!first) log('控制密钥已写好,控制接口可以用了'); return true; }
    catch (e) { if (first) log(`控制密钥写不进去(${e.code || e.message}):状态照常,控制请求先回 503 token_unavailable,每 5 秒重试`); return false; }
  };
  if (!tryToken(true)) {
    const retry = setInterval(() => { if (listenFailed || tryToken(false)) clearInterval(retry); }, 5000);
  }
  const json = (res, code, obj, extra) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }); res.end(JSON.stringify(obj)); };
  const fail = (res, e) => {   // 处理请求时出了意外:记一行,回 500,接口照常
    log(`中控接口处理请求出错:${(e && e.stack) || e}`);
    try { if (!res.headersSent) json(res, 500, { ok: false, error: 'error' }); else res.end(); } catch {}
  };
  const srv = http.createServer((req, res) => { try {
    req.on('error', () => {});
    const t0 = Date.now(), at = new Date(t0).toISOString();   // 控制记录的 at = 收到请求的时间
    const url = (req.url || '').split('?')[0];
    const action = CONTROL_PATHS[url];
    // 只认本机地址的 Host,防止网页借 DNS 重绑定来读
    if (!hosts.has(String(req.headers.host || '').toLowerCase())) {
      if (action) controlLog({ at, kind: 'request', action, source: headerSource(req), ...ridField(headerRequestId(req)), http: 403, result: 'forbidden', reason: 'bad_host' });
      res.writeHead(403, { 'Content-Type': 'text/plain' }); res.end('forbidden'); return;
    }
    if (action) {   // 控制:不回任何 CORS 头,预检(OPTIONS)也一律拒绝
      if (req.method !== 'POST') {
        controlLog({ at, kind: 'request', action, source: headerSource(req), ...ridField(headerRequestId(req)), http: 405, result: 'method_not_allowed', reason: 'method_' + String(req.method).toLowerCase().replace(/[^a-z]/g, '').slice(0, 16) });
        res.writeHead(405, { Allow: 'POST', 'Content-Type': 'text/plain' }); res.end('method not allowed'); return;
      }
      let body = '', tooBig = false;
      req.setEncoding('utf8');
      req.on('data', d => {
        if (tooBig) return;
        body += d;
        if (body.length > 1024) {
          tooBig = true;
          controlLog({ at, kind: 'request', action, source: headerSource(req), ...ridField(headerRequestId(req)), http: 403, result: 'forbidden', reason: 'too_large' });
          res.on('finish', () => req.destroy());
          json(res, 403, { ok: false, error: 'forbidden' }, { Connection: 'close' });
        }
      });
      req.on('end', async () => { try {
        if (tooBig) return;
        const c = checkControl(req, body, token);
        if (!c.ok) {
          const result = c.http === 403 ? 'forbidden' : c.http === 400 ? 'bad_request' : c.error;
          controlLog({ at, kind: 'request', action, source: c.source, ...ridField(c.requestId), http: c.http, result, reason: c.reason });
          json(res, c.http, { ok: false, error: c.error }); return;
        }
        let r;
        try { r = await control(action, c.source, c.requestId); } catch (e) { r = { code: 'error' }; }
        const ok = r && r.code === 'accepted';
        if (ok) json(res, 200, r.queued ? { ok: true, accepted: action, queued: true } : { ok: true, accepted: action });
        else json(res, 409, { ok: false, error: (r && r.code) || 'error' });
        controlLog({ at, kind: 'request', action, source: c.source, ...ridField(c.requestId), http: ok ? 200 : 409, result: ok ? (r.queued ? 'queued' : 'accepted') : ((r && r.code) || 'error'), ms: Date.now() - t0 });
      } catch (e) { fail(res, e); } });
      return;
    }
    if (url !== '/status') { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain' }); res.end('method not allowed'); return; }
    // 0.9.3 起不回任何跨域(CORS)头:同传的页面不直接读这里,由同传的后端来取
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(getStatus()));
  } catch (e) { fail(res, e); } });
  // 后台小改合集(B3):接口端口开不起来时不再"没接口照常跑、谁都不知道"。第一次出错照旧(记一行、端口被占就把密钥文件还原成原来那把:
  // 重试期间不拿新密钥,那段时间口上回话的是别人,同传读到的密钥得是它的)。然后每秒再开一次(什么错误码都接着试)。开起来了就换一把新密钥。
  // 到点由自己的定时器管:先问口上的 GET /status。回 schema 1 = 另一个闪购助手开着、这个是多余的:记一行、退出码 0、不发通知。
  // 不是:发一次通知,不退出(这时这个后台是专用 Chrome 唯一的管家:退了以后页面刷新、点开始都没人装脚本),改成每 5 秒接着试。
  // 不发停止、不改存档、不碰专用 Chrome 和页面。第一次就开起来了:什么都不多做
  let busy = false, told = false, retryT = null, giveUpT = null;
  const relisten = () => { clearTimeout(retryT); retryT = setTimeout(() => {
    if (srv.listening) return;
    try { srv.listen(STATUS_PORT, '127.0.0.1'); } catch (e) { log(`中控接口再开一次出错:${e.message}`); relisten(); }
  }, told ? 5000 : 1000); };
  const helperOnPort = async () => {   // 口上回话的是闪购助手吗(GET /status 回 schema 1,写法照抄探窗口 2)。这个自己已经开起来了就不算
    let yes = false;
    try { const r = await fetch(`http://127.0.0.1:${STATUS_PORT}/status`, { signal: AbortSignal.timeout(2000) }); if (r.ok) { const j = await r.json(); yes = !!j && j.schema === 1; } } catch {}
    return yes && !srv.listening;
  };
  srv.on('error', e => {
    if (busy) { relisten(); return; }   // 重试中又没开起来(什么错误码都一样):接着试;到点由 giveUpT 管
    log(`中控接口没开起来(127.0.0.1:${STATUS_PORT}):${e.message}`);
    listenFailed = true;   // 不再重试写密钥(那个文件现在归另一个闪购助手)
    // 端口被占:多半是另一个闪购助手开着,密钥文件里原来那把是它的。还原回去,不然它的中控就发不了指令了
    if (e.code === 'EADDRINUSE' && previous) { try { writeTokenFile(previous); log('控制密钥已还原成原来那把'); } catch {} }
    if (srv.listening) return;   // 开着以后才出的错(不是没开起来):和以前一样只记上面这一行
    busy = true;
    log(`中控接口每秒再试一次;${PORT_BUSY_MS / 1000} 秒后还开不起来就发通知`);
    relisten();
    giveUpT = setTimeout(async () => {
      if (srv.listening) return;
      if (await helperOnPort()) { log(`闪购助手已经在运行(端口 ${STATUS_PORT} 上的中控接口有应答),这个是多余的,退出`); process.exit(0); }
      if (srv.listening) return;
      told = true;
      const zh = '开始、停止请在页面面板上点:LiveCueDesk 现在管不到闪购,连上会自动恢复。';
      log(zh + `(接口端口 ${STATUS_PORT} 被占着)`);   // zh 只进运行日志;通知另有一份
      notify('LiveCueDesk 无法控制闪购\n在闪购面板中开始或停止，连接后自动恢复。', 'LiveCueDesk can’t control Flash Sale\nUse Start and Stop on the Flash Sale panel. The connection will resume automatically.');
    }, PORT_BUSY_MS);
  });
  srv.on('listening', () => {
    if (!busy) return;   // 第一次就开起来了:和以前一样,什么都不多做
    busy = false; listenFailed = false; clearTimeout(retryT); clearTimeout(giveUpT);
    log('中控接口端口让出来了,已开起来');
    if (!tryToken(true)) { const retry = setInterval(() => { if (listenFailed || tryToken(false)) clearInterval(retry); }, 5000); }
  });
  srv.listen(STATUS_PORT, '127.0.0.1', () => log(`中控接口:http://127.0.0.1:${STATUS_PORT}/status(状态)、/start /stop /resume(控制)`));
  return srv;
}

// 排着的停止存盘(0.9.3 起):闪购助手在送到之前退出了、专用 Chrome 还开着(热更新、崩溃)时,下次启动接着送。
// 文件 <配置目录>/pending-stop.json = { id, at, lastAt, sources, request_ids },权限 600,先写临时文件再改名;送到(或作废)就删。
// request_ids(0.10 起,可以没有):合并进这次停止的各个请求带的 request_id;0.9.3 写的文件没有它,照样接着送。
// 下次启动时最后一次请求不到 3 小时的才接着送(和页面"3 小时内刷新才自动接着运行"一致),更旧的删掉。
const PENDING_STOP_MAX_AGE = 3 * 3600e3;
const REQUEST_IDS_MAX = 50;   // 一次停止最多记几个 request_id(合并了更多次时丢最早的)
function savePendingStop(p) {
  const tmp = path.join(STATE_DIR, `.${PENDING_STOP_NAME}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try { fs.writeSync(fd, JSON.stringify({ id: p.id, at: p.at, lastAt: p.lastAt, sources: p.sources, ...(p.requestIds.length ? { request_ids: p.requestIds } : {}) }) + '\n'); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, PENDING_STOP_FILE);
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} log(`排着的停止没能存盘(${e.code || e.message}),闪购助手中途退出的话就没了`); }
}
function clearPendingStop() { try { fs.unlinkSync(PENDING_STOP_FILE); } catch (e) { if (e.code !== 'ENOENT') log(`删不掉 ${PENDING_STOP_NAME}:${e.code || e.message}`); } }
function loadPendingStop() {
  let j;
  try { j = JSON.parse(fs.readFileSync(PENDING_STOP_FILE, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') { log(`${PENDING_STOP_NAME} 读不了,删掉:${e.code || e.message}`); clearPendingStop(); } return null; }
  const ok = j && typeof j === 'object' && typeof j.id === 'string' && /^[0-9a-f]{16}$/.test(j.id) && typeof j.at === 'string' && Number.isFinite(Date.parse(j.at))
    && Number.isFinite(j.lastAt) && Array.isArray(j.sources) && j.sources.length > 0 && j.sources.length <= 50 && j.sources.every(s => typeof s === 'string' && SOURCE_RE.test(s));
  if (!ok) { log(`${PENDING_STOP_NAME} 内容不对,删掉`); clearPendingStop(); return null; }
  // lastAt 可以比现在晚一点(收下时接口的开始还在执行,见 queueStop,最多 1.4 秒);晚 1 分钟以上 = 文件不对(或者系统时间被往回调过)
  if (j.lastAt > Date.now() + 60e3) { log(`${PENDING_STOP_NAME} 里的时间在将来(${new Date(j.lastAt).toISOString()}),当作不对,删掉`); clearPendingStop(); return null; }
  if (!(Date.now() - j.lastAt < PENDING_STOP_MAX_AGE)) { log(`上次没送到的停止(${j.at})已超过 3 小时,不再送`); clearPendingStop(); return null; }
  // request_ids 是后加的、可有可无:不对就只丢掉它(停止照样接着送,比编号要紧)
  let requestIds = [];
  if (j.request_ids !== undefined) {
    if (Array.isArray(j.request_ids) && j.request_ids.length <= REQUEST_IDS_MAX && j.request_ids.every(s => typeof s === 'string' && REQUEST_ID_RE.test(s))) requestIds = j.request_ids;
    else log(`${PENDING_STOP_NAME} 里的 request_ids 不对,不要它(停止照样接着送)`);
  }
  return { id: j.id, at: j.at, lastAt: j.lastAt, sources: j.sources, requestIds };
}

// 已停止的记录(0.11.8 起):这个账号最后一次停下的时间 T。点了停止以后专用 Chrome 很快被强关、短时间内又打开时,磁盘上留的可能还是
// 更早一份"在运行"的存档(Chrome 把 localStorage 落盘有滞后;停止的那几样痕迹和它存在同一处,会一起丢),页面会照它自己接着跑。
// 所以闪购助手在自己的文件里记一笔,下次由它新开专用 Chrome 时拿它守门(见 main 里的「开机守门」)。
// 文件 <配置目录>/last-stop.json = { at: T(毫秒), source },权限 600,先写临时文件再改名。source 只是给人看的来源代码:
// 接口发的停止 = 发的那一方的 source(比如 tlt),读状态看到停着 = seen。不存商品、名字、账号。
// 时效 30 分钟:页面最多在上次心跳后 30 分钟内接着跑,被停的那次运行"在运行"的心跳都写在 T 之前,过了 T + 30 分钟页面自己就不接着跑了。
// 读(只在启动时读一次):文件不存在 = 没有记录,一声不吭(不记日志、不建任何东西);读不了、内容不对、T 比现在晚(系统时间被往回调过,
// 谁先谁后不可信;不留 pending-stop.json 那 1 分钟的宽限)、超过 30 分钟:删掉、记一行、当没有。
// 规矩(改这一块的人先看):删记录永远是安全的方向(最多漏网,退回没有这个功能时的样子),记一笔才要小心(记错了可能拦错)。
const LAST_STOP_MAX_AGE = 30 * 60e3;
function saveLastStop(r) {
  const tmp = path.join(STATE_DIR, `.${LAST_STOP_NAME}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try { fs.writeSync(fd, JSON.stringify({ at: r.at, source: r.source }) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, LAST_STOP_FILE);
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} log(`已停止的记录没能存盘(${e.code || e.message}):这次停止以后专用 Chrome 被强关再开的话,拦不住`); }
}
function clearLastStop() { try { fs.unlinkSync(LAST_STOP_FILE); } catch (e) { if (e.code !== 'ENOENT') log(`删不掉 ${LAST_STOP_NAME}:${e.code || e.message}`); } }
function loadLastStop() {
  let j;
  try { j = JSON.parse(fs.readFileSync(LAST_STOP_FILE, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') { log(`${LAST_STOP_NAME} 读不了,删掉:${e.code || e.message}`); clearLastStop(); } return null; }
  if (!(j && typeof j === 'object' && saneMs(j.at) && typeof j.source === 'string' && SOURCE_RE.test(j.source))) { log(`${LAST_STOP_NAME} 内容不对,删掉`); clearLastStop(); return null; }
  const now = Date.now();
  if (j.at > now) { log(`${LAST_STOP_NAME} 里的时间在将来(${new Date(j.at).toISOString()}),当作不对,删掉`); clearLastStop(); return null; }
  if (!(now - j.at < LAST_STOP_MAX_AGE)) { log(`上次停下的记录(${new Date(j.at).toISOString()})已超过 30 分钟,用不上了,删掉`); clearLastStop(); return null; }
  return { at: j.at, source: j.source };
}
// 后台小改合集:/status 顶层的 last_stop = 页面上最近一次停下是怎么停的、谁停的(给中控看;同传 0.24.0 起读它)。只从页面脚本自己记的那一笔
// (fsa.stopAck,经 SNAPSHOT 的 sq)推出来,闪购助手不另记;和上面的「已停止的记录」(last-stop.json、开机守门)是两回事,互不影响。
// sq = { req: {at, source, request_id} | null, ack: {at, how} | null };mark = 同一页上开机守门留下的记号(SNAPSHOT 的 rs.guard)或 null。
// since = 这个后台进程启动的时间(LAUNCHER_T0);比它早 3 小时以上的停止不报(换账号时另一个账号昨天的记录、确认框挡住的头一轮,别让同传当成新的一回)。
// 返回 { at: ISO(UTC,带毫秒), how, by, request_id } 或 null(没有记录、格式不对、太老)。by、request_id 不知道时是 null
const LAUNCHER_T0 = Date.now();
const STOP_OLD_MS = 3 * 3600e3;
const STOP_AUTO = ['six', 'idle', 'cap', 'nolive', 'gap', 'acct', 'beat'];   // 页面自己判断该停的原因(运行中 / 加载时);同传把 six、idle 当正常收场
const STOP_HOW_RE = /^[a-z][a-z0-9_]{0,23}$/;   // 和同传 app/flash_sale.py 的 _STOP_HOW 一样
function stopReportOf(sq, mark, since) {
  const a = sq && typeof sq === 'object' ? sq.ack : null;
  if (!a || typeof a !== 'object') return null;
  const at = a.at;
  if (!saneMs(at) || at > Date.now() + 60e3) return null;
  if (since && at < since - STOP_OLD_MS) return null;
  const how0 = typeof a.how === 'string' ? a.how : '';
  if (!STOP_HOW_RE.test(how0)) return null;
  const q = sq.req && typeof sq.req === 'object' && sq.req.at === at ? sq.req : null;   // 同一次停止:请求的时间和受理的时间一样
  const src = q && typeof q.source === 'string' && SOURCE_RE.test(q.source) ? q.source : null;
  const rid = q && typeof q.request_id === 'string' && REQUEST_ID_RE.test(q.request_id) ? q.request_id : null;
  let how = how0, by = null, request_id = null;
  if (how0 === 'panel') by = 'panel';
  else if (STOP_AUTO.includes(how0)) by = 'auto';
  else if (how0.startsWith('load_') && STOP_AUTO.includes(how0.slice(5))) { how = how0.slice(5); by = 'auto'; }
  else if (how0 === 'control' || how0 === 'tick' || how0 === 'load' || how0 === 'load_stale') {
    if (src === 'panel') { how = 'panel'; by = 'panel'; }
    else if (src) { how = 'control'; by = src; request_id = rid; }
  } else if (how0 === 'load_stored' && mark && typeof mark === 'object' && mark.did === at) { how = 'boot_guard'; by = 'launcher'; }
  return { at: new Date(at).toISOString(), how, by, request_id };
}
// 新的一份只在比手里的晚(at 更大)时才换;同一个 at 不换(同一次停止,别的标签页的受理行盖掉了先写的那一行时,报出去的不跟着变)
const newerStopRep = (old, next) => (next && (!old || Date.parse(next.at) > Date.parse(old.at)) ? next : old);

async function main() {
  LANG = loadLang();   // 0.11 起:最先读,后面出错时的系统通知也按它
  if (SLOTS.bad) log('账号清单读不了,当作只有一个账号');
  if (ADD_ONLY) await addAccountOnly();   // 只弹起名框、写清单、打印编号,然后退出
  if (FRONT) await frontDoor();            // 前台启动:单账号没按 ⌥ 就原样返回;其余都在里面退出
  const pairWhy = wrongPairChrome() || sameSlotOtherPair();   // 0.11.9 起:这个账号已经在另一个窗口(另一对口)开着:不往里塞新窗口,退出。在读写 pid 文件之前;第二小步多看一样:另一对的助手开的是不是我这个账号
  if (pairWhy) await refuseOtherPair(pairWhy);
  if (!fs.existsSync(SCRIPT_FILE)) throw errorWith(`找不到脚本文件:${SCRIPT_FILE}`, '无法打开闪购助手\n程序文件不完整。重新下载 LiveCueDesk。', 'Couldn’t open Flash Sale Helper\nApp files are incomplete. Download LiveCueDesk again.');
  const src = fs.readFileSync(SCRIPT_FILE, 'utf8');
  const version = (src.match(/const VERSION = '([^']+)'/) || [])[1] || '?';
  const source = wrap(src);
  // 0.11 起(§8):还没有 lang.json:把定下来的默认写一次 {lang, at: 1}(在确认脚本文件在以后:脚本都没有的话什么都不写)。
  // 这期间文件已经有了(另一个闪购助手刚写的):不覆盖,按文件的
  if (LANG_DEFAULT) {
    const d = LANG_DEFAULT;
    LANG_DEFAULT = null;
    if (fs.existsSync(LANG_FILE)) LANG = loadLang();
    else if (saveLang(d.v)) log(`语言:还没选过,${d.why};记下 ${JSON.stringify(d.v)}(at 1 = 默认,在面板或引导卡片上点一下就换)`);
  }
  fs.mkdirSync(PROFILE, { recursive: true });
  START_URL = loadStartUrl() || START_URL;
  const GUIDE_SRC = guideSrc();

  // 已经有一个闪购助手在运行:切到已有的 LIVE Manager 标签页;没有就切到起始页那个网站(或登录页)的标签页:主播可能正在那里选账号、登录,
  // 不再另开一个(也不刷新);都没有才新开起始页
  let oldPid = 0;   // 后台小改合集(B2):上一个闪购助手 20 秒后还活着、这里要接手时记下它的进程号
  try {
    const pid = Number(fs.readFileSync(PIDFILE, 'utf8'));
    // 进程号不是闪购助手(记录是旧的、被别的程序用了):当作没有,马上往下走。是闪购助手、Chrome 又不回应:Chrome 刚关,它还在确认(约 4 秒)。
    // 不等的话接口端口还被它占着,这一个就没有接口了:等它退(最多 20 秒)。只有直接运行 launcher 才会走到这里:双击 .app 时 macOS 不会再起第二个
    const other = pid && pid !== process.pid && isLauncher(pid) && !otherPairsLauncher(pid);
    if (other && !(await getJSON('/json/version'))) {
      log(`上一个闪购助手(进程号 ${pid})还没退出,专用 Chrome 也连不上:等它退出,最多 20 秒`);
      await waitUntil(() => !pidAlive(pid), 20000);
      if (PAIR === 2 && pidAlive(pid)) { log(`上一个闪购助手(进程号 ${pid})20 秒后还活着,这个退出,不接手 pid 文件`); process.exit(1); }   // 0.11.9 起(只管第 2 对,第 1 对原样接手):不往下写 pid 文件,否则在播窗口的后台会因为 pid 文件不是自己而退出
      oldPid = pid;
    } else if (other) {
      if (foreignChrome()) await refuseForeign('启动(已有一个闪购在运行)');
      const list = await getJSON('/json/list');
      if (!list) { log('闪购助手已经在运行,但读不到专用 Chrome 的标签页列表,没有另开标签页'); return; }   // 读不到不等于没有:不另开,免得盖住 LIVE Manager
      const pages = list.filter(p => p.type === 'page');
      const live = pages.find(p => MATCH.test(p.url));
      const tab = live || pages.find(p => isStartTab(p.url) || LOGIN.test(p.url));
      if (tab) {
        const where = live ? 'LIVE Manager' : '起始页';
        const ok = await fetch(`${BASE}/json/activate/${tab.id}`).then(r => r.ok, () => false);
        log(ok ? `闪购助手已经在运行,已切到${where}标签页` : `闪购助手已经在运行,但没能切到${where}标签页`);
      } else {
        const ok = await getJSON(`/json/new?${encodeURIComponent(START_URL)}`, { method: 'PUT' });
        log(ok ? '闪购助手已经在运行,已打开一个新的起始页标签页' : '闪购助手已经在运行,但没能打开新的起始页标签页');
      }
      return;
    }
  } catch {}
  fs.writeFileSync(PIDFILE, String(process.pid));
  const cleanup = () => { try { if (Number(fs.readFileSync(PIDFILE, 'utf8')) === process.pid) { if (oldPid && pidAlive(oldPid)) fs.writeFileSync(PIDFILE, String(oldPid)); else fs.unlinkSync(PIDFILE); } } catch {} };   // 后台小改合集(B2):等旧的那 10 秒里被结束,把 pid 文件还给还活着的旧的
  process.on('exit', cleanup);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
  // 后台小改合集(B2):上一个闪购助手等了 20 秒还活着、这里接手了 pid 文件。它在重连的循环里每轮先看 pid 文件,看到换了主人会自己退
  // (没有状态口的、卡过刚醒的,连着专用 Chrome 时也会看,见下面「接手以后旧的自查」):再等它最多 10 秒,退了才往下开接口(不然接口端口还被它占着)。
  // 等不到:先问它的中控接口。还回 schema 1 = 它是好的(正连着专用 Chrome,只是启动时那一下没问到调试口):pid 文件还给它、记一行、退出码 0、不发通知。
  // 不回话 = 它卡死了:不退出,接手往下走(pid 文件留着自己的进程号),发一次通知。它占着的接口端口由 B3 接着试;它哪天醒了,看到 pid 文件不是自己会退。
  // 不对它发任何信号。只有第 1 对走得到(第 2 对上面已经退出了)
  if (oldPid && !isLauncher(oldPid)) oldPid = 0;   // 20 秒里已经退了(或进程号被别的程序用了):和以前一样往下走,不多记日志
  if (oldPid) {
    log(`已接手(进程号 ${process.pid});等上一个闪购助手(进程号 ${oldPid})退出,最多 10 秒`);
    if (await waitUntil(() => !isLauncher(oldPid), 10000)) oldPid = 0;
    else {
      let up = false;
      try { const r = await fetch(`http://127.0.0.1:${STATUS_PORT}/status`, { signal: AbortSignal.timeout(2000) }); if (r.ok) { const j = await r.json(); up = !!j && j.schema === 1; } } catch {}
      const old = oldPid; oldPid = 0;   // 下面两条路都自己管 pid 文件,cleanup 不再管
      if (up) { try { fs.writeFileSync(PIDFILE, String(old)); } catch {} }   // 它是好的才还给它;它卡死了不还,pid 文件留着自己的
      if (up) { log(`上一个闪购助手(进程号 ${old})还在正常回话,这个是多余的,退出`); process.exit(0); }
      log(`上一个闪购(进程号 ${old})没有退出、也不回话:不等了,接手往下走`);   // 进程号只在这一行里;强制退出的步骤在使用说明第 8 节
      notify('闪购助手正在打开\n无需重复打开。\nLiveCueDesk 无法控制时，在闪购面板中操作，恢复步骤见使用说明「遇到问题」。', 'Flash Sale Helper is opening\nYou don’t need to open it again.\nIf LiveCueDesk can’t control it, use the Flash Sale panel. Recovery steps are in the guide under Troubleshooting.');
    }
  }
  keepAwake();

  // 中控接口:状态请求只返回缓存(读页面在后台每 2 秒做一次);控制请求转给页面里的脚本去做
  let status = { schema: 1, app_version: version, page_version: null, updated_at: null, page: 'no_page', running: false, paused_reason: null, ...NO_EXTRAS, products: [], alerts: [] };
  const ownAlerts = [];   // 闪购助手自己(不是页面脚本)的提示:收到的控制请求
  // rid(0.10 起):这个指令的 request_id,提示末尾带「(request_id=…)」(合成几条时「(×N)」在它前面,编号一直在最后)
  const note = (level, text, rid) => {
    const tag = ridTag(rid), full = text + tag;
    const last = ownAlerts[ownAlerts.length - 1];
    if (last && last.base === full && Date.now() - Date.parse(last.at) < 30000) {   // 同样的提示连着来(比如一直重试):合成一条,记次数
      last.n++; last.at = new Date().toISOString(); last.text = `${text}(×${last.n})${tag}`;
    } else { ownAlerts.push({ at: new Date().toISOString(), level, text: full, base: full, n: 1 }); if (ownAlerts.length > 5) { const k = ownAlerts.findIndex(x => x.base !== GUARD_TOLD); ownAlerts.splice(k >= 0 ? k : 0, 1); } }   // 超过 5 条丢最早的一条「不是开机守门那条提示」的(GUARD_TOLD 在下面才定义,note 只会在它定义以后被调用)
    log(full);
  };
  // 收下了、还没送到页面的停止(见下面「停止」和 docs/flash-status-contract.md)。有它的时候,开始和继续一律回 stop_pending
  // { id, at: 第一次收下(ISO), lastAt: 最后一次收下(毫秒), sources, requestIds: 各次请求带的 request_id(0.10 起), gen: 每收下一次 +1, acked: Set<sessionId>,
  //   markers: Map<sessionId, { gen, id: 登记号|null, dead }>, delivered, superseded, pageLogged, answered, firstAckAt, restored }
  let pendingStop = null;
  // 接口的开始 / 继续正在页面里执行(还没回话)时:那一下在页面里的截止时间(毫秒,见下面 control),否则 0
  let controlInFlightUntil = 0;
  const newStop = (o = {}) => ({ id: crypto.randomBytes(8).toString('hex'), at: new Date().toISOString(), lastAt: Date.now(), sources: [], requestIds: [], gen: 1, acked: new Set(), markers: new Map(),
    delivered: false, superseded: false, pageLogged: false, answered: false, firstAckAt: 0, ...o });
  // 每收下一次都记下时间(lastAt):页面里的开始比它晚 = 以开始为准,这次停止作废(STOP_MARK / STOP_NOW 里查)。
  // 收下时接口的开始(或继续)还在页面里执行(页面忙,还没回话):停止是在它之后发的,要赢它。那个开始在页面里只在它的截止时间
  // 之前执行,所以把这次停止的时间记成截止时间 + 1 毫秒,页面写下的 startedAt 一定比它早(页面会把将来的时间按现在算)。
  // 已经在排着时又收到一次:各标签页重新确认一遍(之前回过"没在运行"的标签页可能之后又点了开始)
  const queueStop = (source, rid) => {
    const now = Math.max(Date.now(), controlInFlightUntil ? controlInFlightUntil + 1 : 0);
    if (!pendingStop) pendingStop = newStop({ sources: [source], lastAt: now });
    else {
      if (!pendingStop.sources.includes(source)) pendingStop.sources.push(source);
      pendingStop.lastAt = Math.max(now, pendingStop.lastAt);
      pendingStop.gen++; pendingStop.acked.clear(); pendingStop.firstAckAt = 0;
    }
    if (rid) {   // 最近一次的放最后(交给页面的就是它)
      const ids = pendingStop.requestIds, i = ids.indexOf(rid);
      if (i >= 0) ids.splice(i, 1);
      ids.push(rid);
      if (ids.length > REQUEST_IDS_MAX) ids.splice(0, ids.length - REQUEST_IDS_MAX);
    }
    savePendingStop(pendingStop);
    return pendingStop;
  };
  {   // 上次没送到的停止(闪购助手中途退出、专用 Chrome 还开着):接着送
    const saved = loadPendingStop();
    if (saved) {
      pendingStop = newStop({ ...saved, answered: true, restored: true });
      log(`接着送上次没送到的停止(${saved.at} 收下,来自 ${saved.sources.join('、')})${ridTag(saved.requestIds.join(','))}`);
    }
  }
  // ───── 已停止的记录、开机守门(0.11.8 起;文件怎么存、为什么要有见上面 loadLastStop)─────
  // 四条规矩(改这一块的人先看):
  //   1. 新代码从不对一个正在运行的页面做任何事:不发停止,不改它的存档,只读。
  //   2. 守门只在闪购助手自己新开专用 Chrome 的那一次启动上场(下面 else if (!info) 那个分支);接管已经开着的 Chrome 不上场。
  //      连接一断守门就下岗,重连以后不再上场(冷启动时 Chrome 30 秒没起来、第一次接管出错走的也是重连,一样)。
  //   3. 拿不准就不动:记录读不了、过期、时间对不上、页面没回话,一律当没有这条记录,退回没有这个功能时的样子。
  //   4. 删记录永远是安全的方向,记一笔才要小心:"删"的条件放宽,"记"的条件收紧。
  // 记:接口发的停止送到页面时(finishStop);读状态看到每个 LIVE Manager 页面都停着、存档也是停时(下面 settleLastStop)。
  // 删(作废):读状态看到有页面在运行或存档写着在运行;接口的开始被接受(control);有标签页的顶层页面导航到(或刷新成)LIVE Manager(onCdpEvent);
  //   启动时发现过期或时间不对(loadLastStop)。
  // lastStop = 内存里的记录({ at, source } 或 null),和文件一起变;文件只在启动时读这一次。
  // lastStopVoidAt = 最近一次作废的时间(毫秒;没有记录时作废也记这个时间,但不碰文件):读状态的一轮开始以后作废过,那一轮就不许再记
  // (一轮可能跨过一次开始或导航,它的快照是那之前拍的,会按旧快照把记录写回来)。
  let lastStop = loadLastStop(), lastStopVoidAt = 0, lastStopErrors = 0;
  const recordLastStop = (at, source) => { lastStop = { at, source }; saveLastStop(lastStop); };   // 存盘失败只记一行(saveLastStop),内存里照样算记过:不会每一轮重试
  const voidLastStop = () => { lastStopVoidAt = Date.now(); if (lastStop) { lastStop = null; clearLastStop(); } };
  let stopRep = null;   // 后台小改合集:/status 的 last_stop(见 stopReportOf)。这个后台程序一次运行里只往新的换,不清空(页面不在时也照报上一次的)
  // 开机守门:on = 在岗;T = 守门手里的停止时间(上岗时从记录另抄的一份,之后记录被删它也不变);ids = sessionId -> 登记的小脚本的登记号(撤的时候用);
  // fails = 在 LIVE Manager 标签页里连着几次没执行成;told = 这次启动已经说过"拦下了";shown = 那条提示还挂在 ownAlerts 里(读到页面在运行就拿掉)
  const guard = { on: false, T: 0, ids: new Map(), fails: 0, told: false, shown: false };
  // 拦下时出一声:只在 alerts 里放一条 warn(只写中文,和别的 alerts 一样;不发系统通知、不响)。同一次启动只放一次。
  // 这一条要看得到、又不能一直挂着:/status 合并提示超过 20 条时不丢它(见下面 startStatusServer 那里);读状态看到页面在运行就把它拿掉(settleLastStop)。
  // "闪购助手自己的提示只留最近 5 条"(note 里)也不挤它:超过 5 条时丢最早的一条别的;它自己重复来时照旧合并
  const GUARD_TOLD = '上次点过停止,这次打开没有自动接着运行;要续开点「▶ 开始」';
  // 连上 Chrome 之前:停止先收下(连上以后马上送),开始和继续回 no_page(有排着的停止时回 stop_pending)。连上之后换成真正的
  let control = async (action, source, rid) => {
    if (action === 'stop') {
      queueStop(source, rid).answered = true;
      note('info', `🖥 ${who(source)}请求停止:还没连上专用 Chrome,已收下,连上后页面一起来就停`, rid);
      return { code: 'accepted', queued: true };
    }
    const code = pendingStop ? 'stop_pending' : 'no_page';
    note('info', `🖥 ${who(source)}请求${WORD[action]},没有执行:${code}`, rid);
    return { code };
  };
  controlLog({ kind: 'launcher_start', pid: process.pid, version, ...(TEST ? { test: true } : {}) });   // 从这一行起密钥换了
  // 第二小步:窗口 2 开着时 /status 的 alerts 里多一条(只写中文,和别的 alerts 一样;级别 warn)。不走 note():不被「自己的提示只留 5 条」挤掉;20 条上限里也不丢它
  const OTHER_PAIR_TEXT = '窗口 2 也开着,LiveCueDesk 管不到它。它的开始、停止在它自己的面板上点。';
  let otherPairHint = null;   // { at, level: 'warn', text: OTHER_PAIR_TEXT } 或 null
  // 没有这条提示时原样返回 getStatus 的结果(和 0.11.8 一字不差);有时补进去,超过 20 条丢最早的一条「不是它、也不是开机守门那条」的
  const withPairHint = get => () => {
    const s = get();
    if (!otherPairHint) return s;
    const all = [...s.alerts, otherPairHint].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    if (all.length > 20) { const i = all.findIndex(a => a !== otherPairHint && a.text !== GUARD_TOLD); all.splice(i >= 0 ? i : 0, 1); }
    return { ...s, alerts: all };
  };
  // statusSrv:下面「接手以后旧的自查」要看自己有没有状态口(后台小改合集 B2)
  const statusSrv = startStatusServer(withPairHint(() => {
    const out = { ...status, stop_pending: !!pendingStop };   // 0.10 起:有收下了、还没送到页面的停止
    out.last_stop = stopRep;   // 后台小改合集:页面最近一次停下是怎么停的、谁停的(没有时 null;见 stopReportOf)
    if (!ownAlerts.length) return out;
    // 页面的提示优先:超过 20 条时先丢闪购助手自己的 info,不让它们把页面的报警挤掉
    // 0.11.8 起:开机守门"拦下了"的那一条(GUARD_TOLD)在这里不丢:挑闪购助手自己的来丢时跳过它;自己的丢完了、改丢最早的一条时也跳过它
    // (它留下,就要多丢一条别的,20 条的上限不变)。没有这一条时下面和以前一模一样(第二步找到的就是第 0 条);别的提示先丢谁、后丢谁的规矩没变
    const all = [...status.alerts, ...ownAlerts.map(({ at, level, text }) => ({ at, level, text, own: true }))].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const stay = a => a.own === true && a.text === GUARD_TOLD;
    while (all.length > 20) { let i = all.findIndex(a => a.own && !stay(a)); if (i < 0) i = all.findIndex(a => !stay(a)); all.splice(i >= 0 ? i : 0, 1); }
    return { ...out, alerts: all.map(({ own, ...a }) => a) };
  }), (action, source, rid) => control(action, source, rid));
  // 第二小步:第 1 对(多账号、第二个窗口已放出)每 10 秒问一次窗口 2 的状态口 GET /status;回 schema 为 1 的 JSON 才算开着。
  // 开着:放上 otherPairHint、通知前面加「[窗口 1] 」;连着 2 次问不到才撤(窗口 2 一时忙不算关)。单窗口、没放出第二个窗口都不跑这一段
  if (PAIR === 1 && MULTI && PAIRS_READY) {
    let missed = 0;
    const probeOtherPair = async () => {
      let up = false;
      try { const r = await fetch(`http://127.0.0.1:${PAIR_PORTS[2][1]}/status`, { signal: AbortSignal.timeout(2000) }); if (r.ok) { const j = await r.json(); up = !!j && j.schema === 1; } } catch {}
      if (up) {
        missed = 0;
        if (!otherPairHint) { otherPairHint = { at: new Date().toISOString(), level: 'warn', text: OTHER_PAIR_TEXT }; OTHER_PAIR_OPEN = true; log('窗口 2 开着:/status 里已放上「中控管不到它」的提示'); }
      } else if (otherPairHint && ++missed >= 2) { otherPairHint = null; OTHER_PAIR_OPEN = false; missed = 0; log('窗口 2 已经关了:/status 里那条提示撤掉'); }
    };
    probeOtherPair();
    setInterval(probeOtherPair, 10000);
  }

  if (PAIR === 2) notify('LiveCueDesk 无法控制窗口 2\n在此窗口的闪购面板中开始或停止。\n弹窗（如 Failed）需手动处理。', 'LiveCueDesk can’t control window 2\nUse Start and Stop on this window’s panel.\nHandle pop-ups (such as Failed) yourself.');
  let info = await getJSON('/json/version');
  let openedStart = false;   // 这次是闪购助手自己开的启动页:要看它打不打得开(见 watchStart);值是标签页的 targetId(知道的话)
  let chromePid = null;      // 专用 Chrome 主进程的进程号(连上时问 Chrome 要)
  const knowPid = pid => { if (pid && !(TEST && process.env.FSA_TEST_NO_PID)) chromePid = pid; };
  const cold = TEST && process.env.FSA_TEST_COLD;
  const locked = info || cold ? null : lockedChromePid();
  // 专用 Chrome 开着、调试接口连不上:闪购助手自己什么也做不了,一直等。15 秒后还连不上就告诉主播怎么办(屏幕上的通知 + /status);
  // 不马上说:Chrome 刚醒、正忙时一会儿就好,别让主播白白退出
  const NO_PORT = '闪购连不上专用 Chrome。在专用 Chrome 里按 ⌘Q 退出,等十几秒,再打开闪购助手';
  const NO_PORT_SAY = '无法连接专用 Chrome\n在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\n窗口已关闭时，先点程序坞中的图标。';   // 只给系统通知用;NO_PORT 只进运行日志和 /status
  const NO_PORT_EN = 'Couldn’t connect to the dedicated Chrome\nPress ⌘Q in the dedicated Chrome, then open Flash Sale Helper again after about 15 seconds.\nIf its windows are closed, click its Dock icon first.';
  const tellNoPort = () => setTimeout(() => { if (!cdp || linkDown) { note('warn', NO_PORT); notify(NO_PORT_SAY, NO_PORT_EN); } }, 15000);
  if (locked) {   // 这个配置目录的 Chrome 开着,只是调试口连不上:再 open -n 也起不来第二个,只会把它叫到前面。不开,等它(见 reconnect)
    knowPid(locked);
    log(`专用 Chrome(进程号 ${locked})开着,但调试接口连不上:不再开一个,等它`);
    tellNoPort();
  } else if (!info) {
    if (otherAccountOnMyPair()) await refuseForeign('启动(调试口没回话)');   // 别的账号的 Chrome 开着、只是一时不回话:不另开第二个,免得之后连上它
    if (!fs.existsSync(CHROME_APP)) throw errorWith('没有找到 Google Chrome(应在 /Applications/Google Chrome.app)', '未找到 Google Chrome\n将 Google Chrome 安装到「应用程序」文件夹后重试。', 'Google Chrome not found\nInstall Google Chrome in the Applications folder, then try again.');
    log(`启动专用 Chrome(脚本 v${version})`);
    // 开机守门只在这个分支上岗:这次是闪购助手自己新开专用 Chrome,而且启动时读到的"已停止的记录"这时还在。没有记录 = 不在岗,后面每一处都是一个判断就过去
    if (lastStop) { guard.on = true; guard.T = lastStop.at; log(`开机守门在岗:上次停下的记录还在(${new Date(guard.T).toISOString()},来源 ${lastStop.source}),这次是新开专用 Chrome;磁盘上要是还留着那之前的"在运行",在页面脚本读它之前改成停`); }
    // 用系统的 open 启动:Chrome 作为独立应用运行,macOS 不会把它的数据访问算到 node 头上(不会弹"node 想访问 Chrome 的数据")
    const child = cold ? null : spawn('/usr/bin/open', ['-n', '-a', CHROME_APP, '--args',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--no-first-run', '--no-default-browser-check',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      START_URL,
    ], { detached: true, stdio: 'ignore' });
    if (child) { child.on('error', e => log(`启动 Chrome 出错:${e.message}`)); child.unref(); }
    info = await waitUntil(() => getJSON('/json/version'), 30000);
    if (!info) { knowPid(lockedChromePid()); if (!chromePid) throw errorWith('Chrome 没有启动成功', '专用 Chrome 启动失败\n再次打开闪购助手重试。', 'The dedicated Chrome didn’t start\nOpen Flash Sale Helper again to retry.'); tellNoPort(); }   // 还开着就接着等,不丢下它退出
    openedStart = true;
  } else {
    if (foreignChrome()) await refuseForeign('启动');
    log(`专用 Chrome 已在运行,重新接管(脚本 v${version})`);
    const pages = await getJSON('/json/list');
    // 什么相关的标签页都没有才开起始页。主播在 partner center 里(或者在登录)时不再开一个,换版本重启多少次都不会越开越多。开着的页面一律不刷新
    // 列表读不到(Chrome 正忙)不等于没有:不开,免得盖住 LIVE Manager
    if (!pages) log('读不到专用 Chrome 的标签页列表(它可能正忙),这次没有另开起始页');
    else if (!pages.some(p => p.type === 'page' && (MATCH.test(p.url) || isStartTab(p.url) || LOGIN.test(p.url)))) { const t = await getJSON(`/json/new?${encodeURIComponent(START_URL)}`, { method: 'PUT' }); openedStart = (t && t.id) || true; }
  }

  let cdp = null;               // 现在这条连接(断了会换一条,见下面「和专用 Chrome 的连接」)
  let linkDown = false;         // 连接断了、正在重连
  let readStatus = async () => {};   // 下面才有真的
  const handled = new Set();
  const sessions = new Map();   // targetId -> sessionId
  const urls = new Map();       // targetId -> 最近一次知道的地址(Target 事件里来的)
  let pageTabs = new Set();     // 标签页(type page)的 targetId:都关了要告诉主播(关窗口不等于退出,见 allClosed)
  const dialogs = new Map();    // sessionId -> { msg, at }:页面上开着的确认框(脚本在等人批准;这时页面 JS 是停住的)
  // 控制用:controlSid = 状态取自的那个标签页;runningSid = 正在运行(或刚被要求开始、正在刷新)的标签页
  let controlSid = null, runningSid = null, lastControlAt = 0, startedAt = 0, controlling = false;
  const ready = new Map();      // sessionId -> { script, page }:哪些接管步骤已经做完(页面卡住时没做完的,之后补做)
  // 接管一个标签页要做的事。任何一步超时(比如页面正弹着确认框)都不放弃这个标签页,之后每 3 秒补做
  const prepare = async sessionId => {
    const r = ready.get(sessionId) || { script: false, page: false, guide: false };
    ready.set(sessionId, r);
    // 登记小脚本:发出去就不再发。超时了也不重发:那一条还排在 Chrome 里,页面缓过来照样执行,再发就登记了两份(onLate 收晚到的回话)
    // got(0.11.8 起,可以不给):登记上了把登记号交给它(开机守门撤的时候用)
    const register = (k, params, got) => {
      if (r[k] || r[k + 'Sent']) return;
      r[k + 'Sent'] = true;
      const ok = res => { r[k] = true; if (got) { try { got(res && res.identifier); } catch {} } };
      return cdp.send('Page.addScriptToEvaluateOnNewDocument', params, sessionId, 10000, ok).then(ok, e => { if (!/超时/.test(e.message)) r[k + 'Sent'] = false; });
    };
    register('guide', { source: GUIDE_SRC, worldName: GUIDE_WORLD });   // 引导卡片:不等它,卡着的页面不拖累接管
    // 开机守门在岗时多登记一条(不在岗时这一行就是一个判断):以后这个标签页里新打开的 LIVE Manager 页面,一创建就先跑它。也不等它:
    // 页面脚本要等 DOM 准备好才跑(见 wrap),守门一定在它前面,和登记的先后无关;放在页面脚本前面登记只是少一点空子
    if (guard.on) { try { register('guard', { source: BOOT_GUARD(guard.T) }, id => guardRegistered(sessionId, id)); } catch {} }   // 出什么错都不影响下面登记页面脚本
    await register('script', { source });   // 以后每次打开/刷新都自动装
    if (!r.page) { try { await cdp.send('Page.enable', {}, sessionId, 5000); r.page = true; } catch {} }   // 为了收到"页面弹出确认框"的通知(有界面的 Chrome 照常弹给人看)
  };
  // ───── 开机守门(0.11.8 起;规矩和上岗的条件见上面「已停止的记录、开机守门」)─────
  // 一段抢在页面脚本前面跑的小脚本。T = 守门手里的停止时间(毫秒)。下面六条全成立才动手,缺一条就什么都不做:
  //   1. 是顶层页面,地址是 LIVE Manager;
  //   2. 这个页面里页面脚本还没装(没有 window.FSA)。装了 = 它已经定过接不接着跑,不碰;
  //   3. 现在不早于 T,而且离 T 不到 30 分钟(T 比现在晚 = 系统时间被往回调过,谁先谁后不可信);
  //   4. 存档 fsa.v3 里 running 为真;
  //   5. 存档的 startedAt 早于 T(不早于 = 停止以后又点过开始,以开始为准;相等也不动,宁可漏);
  //   6. 存档的 savedAt(心跳)不晚于 T(晚 = 停止以后它还在跑,这条记录不可信)。
  // 页面脚本往 fsa.v3 写"在运行"的两处(点开始、负责的标签页整份重写)都同时把心跳写成现在,所以 T 之后写下的任何一次"在运行"心跳都比 T 晚:
  // 能动手的只可能是 T 之前写下、一直没被改过的那一份,也就是没落盘的旧存档。所以这段小脚本万一没撤掉,之后也不会动手。
  // 动手只做一件事:把存档改成 running:false、savedAt 为现在(和 STOP_MARK 一样),再留一个只给闪购助手和测试看的记号
  // window.__FSA_RESUME_GUARD__ = { at: T, startedAt, savedAt: 原来的开始时间和心跳, did: 动手的时间 }。不放 __FSA_PENDING_STOP__(那样页面会多报一条
  // "外部程序请求停止"、多一条点击记录),不调页面的任何函数。页面读到的是停,就不接着跑,只在面板日志里记一行 ⏹。返回 1 = 动了手,0 = 没动。
  // 记号在 sessionStorage 里也留一份(键 fsa.resumeGuard,内容一样;只在动手的这一刻写,之后没人改、没人删):window 上那个跟着页面走,动手以后页面
  // 再跳转、刷新一次就没了,"拦下了"的提示和运行日志那一行也就没了;sessionStorage 跟着标签页走,读状态时两处都看(见 SNAPSHOT)。
  // 这一份写不进去不要紧(自己包着):存档已经改成停了,照样返回 1。页面脚本用的 sessionStorage 键里没有这个名字
  // 要知道的一点:这六条只看 T 的年龄(30 分钟),不看页面自己本来接不接着跑。页面平时只在上次心跳后 10 分钟内接着跑(刚点开始、还没起来过的才是 30 分钟),
  // 所以心跳在 10 到 30 分钟前的旧存档也会被改成停:页面本来就不会接着跑,只是它原来那声"🚨 上次的运行 N 分钟前就断了"换成了一行 ⏹ 加闪购助手那条提示
  const BOOT_GUARD = T => `(() => { try {
    if (window.top !== window || !${MATCH}.test(location.href)) return 0;
    if (window.FSA) return 0;
    const now = Date.now();
    if (!(now >= ${T} && now - ${T} < ${LAST_STOP_MAX_AGE})) return 0;
    let s = null; try { s = JSON.parse(localStorage.getItem('fsa.v3') || 'null'); } catch (e) {}
    if (!s || typeof s !== 'object' || !s.running) return 0;
    if (!(+s.startedAt < ${T}) || !(+s.savedAt <= ${T})) return 0;
    localStorage.setItem('fsa.v3', JSON.stringify({ ...s, running: false, savedAt: now }));
    const g = Object.freeze({ at: ${T}, startedAt: +s.startedAt, savedAt: +s.savedAt, did: now });
    window.__FSA_RESUME_GUARD__ = g;
    try { sessionStorage.setItem('fsa.resumeGuard', JSON.stringify(g)); } catch (e) {}
    return 1;
  } catch (e) { return 0; } })();`;
  // 下岗 = 不再登记、不再执行;已经登记的按登记号撤一次,不等回话(撤不掉也不要紧,见上面)。gone:连接已经断了,登记的跟着旧连接没了,不用撤
  const retireGuard = (why, gone) => {
    if (!guard.on) return;
    guard.on = false;
    if (!gone) for (const [sid, id] of guard.ids) { try { cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: id }, sid, 10000).catch(() => {}); } catch {} }
    guard.ids.clear();
    log(`开机守门下岗:${why}`);
  };
  // 登记的回话到了(可能是超时以后才到的):还在岗就记下登记号,已经下岗就马上撤掉
  const guardRegistered = (sid, id) => {
    if (!id) return;
    if (guard.on) guard.ids.set(sid, id);
    else cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: id }, sid, 10000).catch(() => {});
  };
  // 装页面脚本之前先在这一页里执行一次守门(页面在登记之前就已经打开的那种:起始页本身就是 LIVE Manager、Chrome 自己恢复了标签页)。
  // 超时或出错:抛出去,这一次不往下装页面脚本(调用的两处本来就接着,3 秒一次的补装会再来一遍)。同一个标签页里的指令 Chrome 按发出的
  // 先后执行,超时的那一条还排在 Chrome 里,所以守门总在页面脚本前面。连着 3 次没执行成就下岗(拿不准就不动):不让守门一直挡着装脚本。
  // 这个"连着 3 次"只数 LIVE Manager 标签页(页面脚本只装在那里;别的标签页卡住不该把守门带下岗),成了清零也只认 LIVE Manager 标签页的;
  // 连接已经断了的那一下不计数(那是连接的事:下岗和原因由 linkGone 记,不然同时有几页在执行时日志会写成"连着 3 次没执行成")
  const guardLive = sid => { try { for (const [tid, s] of sessions) if (s === sid) return MATCH.test(urls.get(tid) || ''); } catch {} return false; };   // 这个会话的标签页地址是不是 LIVE Manager(按最近一次知道的地址;查不到当作不是)
  const guardFirst = async sid => {
    const c = cdp;
    try { await c.send('Runtime.evaluate', { expression: BOOT_GUARD(guard.T), returnByValue: true }, sid, 10000); if (guardLive(sid)) guard.fails = 0; }
    catch (e) {
      let count = false;
      try { count = !!c && !c.done && c === cdp && !linkDown && !/连接断了/.test(String(e && e.message)) && guardLive(sid); } catch {}
      if (count && ++guard.fails >= 3) retireGuard('在 LIVE Manager 标签页里连着 3 次没执行成');
      throw e;
    }
  };
  const inject = async (sessionId, why) => {
    if (guard.on) await guardFirst(sessionId);   // 开机守门不在岗时这一行就是一个判断
    const r = await cdp.send('Runtime.evaluate', { expression: source }, sessionId, 10000);
    if (r.exceptionDetails) log(`装脚本出错(${why}):${r.exceptionDetails.text} ${(r.exceptionDetails.exception && r.exceptionDetails.exception.description) || ''}`);
  };

  // ───── 停止(0.9.3 起):收下就排队,送到为止 ─────
  // 页面脚本把"在运行"存在 localStorage 的 fsa.v3 里(running: true,startedAt = 这次开始的时间),刷新后 3 小时内会自动接着运行;
  // 它的 stop() 就是把 running 改成 false。
  // 停止排着队的时候,对每个标签页:
  //   1. 登记一段小脚本(STOP_MARK),新页面一打开、在页面脚本之前就跑:把存储里的 running 改成 false,并留下
  //      window.__FSA_PENDING_STOP__ = { id, at, source }。这样页面刷新、跳转回来时一起来就是停着的,不会先跑一下。
  //   2. 在当前页面里执行 STOP_NOW:页面脚本在 → 调 FSA.control('stop', source, { at })(旧脚本调 FSA.stop());
  //      还没装好 → 只把存储改成"停"。无论哪种,最后都确保存储里 running 是 false(别的标签页正要接着运行时也算数)。
  // 以后来的开始为准:两段小脚本都先看存储(和页面脚本)里的 startedAt,比最后一次收下停止的时间(lastAt)晚 = 收下以后
  // 又有人点了开始(面板上;接口的开始在排着停止时不收),这时什么都不改,回 superseded,也算这个标签页送到了。
  // 有一个标签页回 superseded(存储是共用的,开始管所有标签页),整个这次停止就作废,不再往别的(比如卡着的)标签页送。
  // 一个标签页回 accepted、not_running 或 superseded 就算送到,撤掉它的小脚本。所有 LIVE Manager 页面都送到了(至少一个),这次停止才算完。
  // 没有确认框挡着时,每 300 毫秒再试一次,停止本身不设期限:晚到的停止也是对的。但每一次送的 STOP_NOW 只在发出后 1.5 秒内
  // 有效(和闪购助手等回话的时间一样):页面卡着时排在 Chrome 里、过后才执行的那些直接作废,什么都不改(那时闪购助手早已当它
  // 没回应、在重送;卡着的页面的存储也可能还是旧的,读不到这期间别的标签页点的开始)。
  // T = 登记/执行时最后一次收下停止的时间(毫秒);__FSA_PENDING_STOP__.at 也是它(ISO)
  const STOP_MARK = (p, T) => `(() => { try {
    if (window.top !== window || !${MATCH}.test(location.href)) return;
    let s = null; try { s = JSON.parse(localStorage.getItem('fsa.v3') || 'null'); } catch (e) {}
    if (s && typeof s === 'object' && +s.startedAt > ${T}) return;   // 收下停止以后又点了开始:以开始为准,什么都不改
    window.__FSA_PENDING_STOP__ = Object.freeze({ id: ${JSON.stringify(p.id)}, at: ${JSON.stringify(new Date(T).toISOString())}, source: ${JSON.stringify(p.sources[0])}${p.requestIds.length ? `, request_id: ${JSON.stringify(p.requestIds[p.requestIds.length - 1])}` : ''} });
    if (s && typeof s === 'object' && s.running) localStorage.setItem('fsa.v3', JSON.stringify({ ...s, running: false, savedAt: Date.now() }));
  } catch (e) {} })();`;
  const STOP_NOW = (src, id, T, deadline, rid) => `(() => {
    if (Date.now() > ${deadline}) return ['no_response', false];   // 排在卡住的页面里、过了时间才执行:作废(见上面)
    if (window.top !== window || !${MATCH}.test(location.href)) return ['no_page', false];
    const F = window.FSA, S = F && F.state;
    let s0 = null; try { s0 = JSON.parse(localStorage.getItem('fsa.v3') || 'null'); } catch (e) {}
    if (Math.max(+(s0 && s0.startedAt) || 0, +(S && S.startedAt) || 0) > ${T}) return ['superseded', false];   // 收下停止以后又点了开始:以开始为准
    const forceStored = () => { try { const s = JSON.parse(localStorage.getItem('fsa.v3') || 'null');
      if (s && typeof s === 'object' && s.running) { localStorage.setItem('fsa.v3', JSON.stringify({ ...s, running: false, savedAt: Date.now() })); return true; } } catch (e) {} return false; };
    if (!S) { forceStored(); return ['loading', false]; }
    let r, logged = false;
    // meta.at = 最后一次收下停止的时间:页面没在跑时它记下的停止请求(fsa.stopReq)用这个时间、不用现在,
    // 免得晚送到的停止把这之后才点的开始也停掉(0.9.3 的页面脚本认它;旧的不认,照常)。meta.request_id(0.10 起):最近一次请求带的编号
    if (typeof F.control === 'function') { r = String(F.control('stop', ${JSON.stringify(src)}, { at: ${T}${rid ? `, request_id: ${JSON.stringify(rid)}` : ''} })); logged = r === 'accepted'${rid ? ` && ${LOGGED_RID(rid)}` : ''}; }
    else if (!S.running && !S.resumePending) r = 'not_running';
    else { F.stop(); r = 'accepted'; }
    if (forceStored() && r === 'not_running') r = 'accepted';   // 这一页没在跑,但存储里是"在运行"(刚点了开始正要刷新,或别的标签页):也停住了
    // 页面卡住时,前几次送的会在 Chrome 里排队、过后才执行(闪购那边已经当没回应):同一次停止,先到的那一下才是真停下的
    if (r === 'accepted') window.__FSA_STOP_DONE__ = ${JSON.stringify(id)};
    else if (r === 'not_running' && window.__FSA_STOP_DONE__ === ${JSON.stringify(id)}) r = 'accepted';
    return [r, logged];
  })()`;
  // 登记小脚本:10 秒没回就当这次没登记上,下一轮再登记。超时的那次过后才回来(页面卡着时会这样):这时还需要、又没有别的
  // 登记就留下,否则马上撤掉,不会留下没人管的小脚本(万一留下了,它也只会停"比这次停止早开始"的运行)。
  // 每次又收下停止(gen 变了)都重新登记一次,带上新的时间;新的发出去以后再撤旧的
  const dropMark = (e, sid) => {
    e.dead = true;
    if (e.id) cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: e.id }, sid, 10000).catch(() => {});
  };
  const mark = (p, sid) => {
    if (p.acked.has(sid)) return;
    const old = p.markers.get(sid);
    if (old && old.gen === p.gen) return;   // 这一次的已经登记了(或正在登记)
    const e = { gen: p.gen, id: null, dead: false };
    p.markers.set(sid, e);
    const got = r => {
      const want = !e.dead && pendingStop === p && e.gen === p.gen && !p.acked.has(sid) && (p.markers.get(sid) === e || !p.markers.has(sid));
      if (want) { e.id = r.identifier; p.markers.set(sid, e); }
      else cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: r.identifier }, sid, 10000).catch(() => {});
    };
    cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STOP_MARK(p, p.lastAt) }, sid, 10000, got)
      .then(got, () => { if (p.markers.get(sid) === e) p.markers.delete(sid); });
    if (old) dropMark(old, sid);
  };
  const unmark = (p, sid) => {
    const e = p.markers.get(sid);
    p.markers.delete(sid);
    if (e) dropMark(e, sid);
  };
  // ms:这一下在页面里有效多久(也是等回话多久)。平时 1.5 秒;接管标签页、装脚本之前那一下 10 秒(见 take)
  const stopEval = async (p, sid, ms = 1500) => {
    if (dialogs.has(sid)) return { sid, code: 'awaiting_approval' };
    try {
      const out = await cdp.send('Runtime.evaluate', { expression: STOP_NOW(p.sources[p.sources.length - 1], p.id, p.lastAt, Date.now() + ms, p.requestIds[p.requestIds.length - 1]), returnByValue: true, userGesture: true }, sid, ms);
      const v = !out.exceptionDetails && out.result && out.result.value;
      return Array.isArray(v) ? { sid, code: String(v[0] || 'error'), logged: v[1] === true } : { sid, code: 'error' };
    } catch { return { sid, code: 'no_response' }; }
  };
  const finishStop = p => {
    if (pendingStop !== p) return;
    pendingStop = null;
    clearPendingStop();
    // 已停止的记录(0.11.8 起):这次停止送到了(页面停下了,或者本来就停着)就记一笔,T = 送到的这一刻(不早于最后一次收下的时间)。同步写,
    // 所以给发的一方回 200 之前文件已经在了。两种不记(记一笔要小心):被之后的开始作废的(superseded);离第一个页面送到已经超过 30 秒才算完的
    // (下面看的就是这个时间差。有页面一直没回话、满 30 秒硬算完的是这一种;有页面拖了 30 秒以上才正常回话的也是,也不记。
    // 那 30 秒里先回过话的标签页不再被问,主播可能在它的面板上又点了开始,没人告诉这里)。不记的,页面真停着的话下一轮读状态会补上(来源写 seen)。
    // 记下的这一笔,有两种情形会被正在进行的那一轮读状态先删掉、过一轮再补上(几秒的空档,漏网方向,不会拦错;没有为它加代码):
    // 开着两个以上 LIVE Manager 标签页,那一轮在停止送到之前已经从别的标签页拿到一份"在运行"的快照;停止是在页面刚刷新、
    // 页面脚本的计时器还没起来时送到的(那时快照里 resumePending 还是真,仍算在运行)
    try { if (!p.superseded && !(p.firstAckAt && Date.now() - p.firstAckAt > 30000)) recordLastStop(Math.max(Date.now(), p.lastAt), p.sources[p.sources.length - 1]); } catch {}
    for (const sid of [...p.markers.keys()]) unmark(p, sid);
    if (p.answered) {   // 当时回的是"已收下"(queued):现在送到了,补记一笔
      const result = p.delivered ? 'accepted' : p.superseded ? 'superseded' : 'not_running';
      controlLog({ kind: 'delivered', action: 'stop', sources: p.sources, ...(p.requestIds.length ? { request_ids: p.requestIds } : {}), queued_at: p.at, result, ...(p.restored ? { restored: true } : {}) });
      note('info', p.delivered ? '🖥 收下的停止已送到页面,已停止' : p.superseded ? '🖥 收下的停止没有执行:收下以后又点了开始,以开始为准'
        : '🖥 收下的停止已送到页面:页面起来时就是停着的', p.requestIds.slice(-5).join(','));
    }
    readStatus();
  };
  const pumpOnce = async p => {
    if (pendingStop !== p) return { done: true };
    const gen = p.gen;
    // 每个标签页都登记小脚本(以后跳到 LIVE Manager 也是停着的);只在地址是 LIVE Manager 的标签页里执行停止,
    // 别的标签页(哪怕卡着)不等它们回话
    const results = await Promise.all([...sessions].map(([targetId, sid]) => {
      if (p.acked.has(sid)) return { sid, code: 'acked' };
      mark(p, sid);
      return MATCH.test(urls.get(targetId) || '') ? stopEval(p, sid) : { sid, code: 'no_page' };
    }));
    if (pendingStop !== p) return { done: true };
    if (p.gen !== gen) return { done: false, stale: true };   // 送的途中又收下了一次停止:这一轮的回话不算,重送
    if (results.some(r => r.code === 'superseded')) {   // 收下以后有人点了开始:整个这次停止作废,卡着的标签页也不用再等
      p.superseded = true;
      for (const sid of sessions.values()) p.acked.add(sid);
      finishStop(p);
      return { done: true };
    }
    let blocking = 0, settleable = true;
    for (const r of results) {
      if (r.code === 'acked' || r.code === 'no_page') continue;
      if (r.code === 'accepted' || r.code === 'not_running') {   // superseded 在上面已经整个算完了
        p.acked.add(r.sid); unmark(p, r.sid);
        if (r.code === 'accepted') { p.delivered = true; if (r.logged) p.pageLogged = true; }
      } else { blocking++; if (r.code !== 'loading' && r.code !== 'no_response') settleable = false; }   // loading / no_response / awaiting_approval / 其他:下一轮再试
    }
    if (p.acked.size && !p.firstAckAt) p.firstAckAt = Date.now();
    // 某个页面怎么也装不上脚本、或者一直卡着时,不能让这次停止一直挡着开始和继续:已经有页面送到了(存储已经是停,
    // 页面脚本自己也会把停止广播给别的标签页),剩下的只是"脚本还没装好 / 没回应",从第一次送到算起 30 秒后就算完。
    // 卡着的页面过后才执行的那些 STOP_NOW 已经过了 1.5 秒,直接作废、什么都不改(见上面)
    if (blocking && settleable && p.acked.size && Date.now() - p.firstAckAt > 30000) blocking = 0;
    if (!p.acked.size || blocking) return { done: false };
    finishStop(p);
    return { done: true };
  };
  let pumpFor = null, pumpPromise = null, pumpChain = Promise.resolve();
  const pumpStop = () => {
    const p = pendingStop;
    if (!p) return Promise.resolve({ done: true });
    if (pumpFor === p && pumpPromise) return pumpPromise;
    pumpFor = p;
    pumpPromise = pumpChain = pumpChain.then(() => pumpOnce(p)).catch(() => ({ done: false })).finally(() => { if (pumpFor === p) { pumpFor = null; pumpPromise = null; } });
    return pumpPromise;
  };

  async function take(t) {
    if (t.type !== 'page' || handled.has(t.targetId)) return;
    handled.add(t.targetId);
    let sessionId;
    try {
      ({ sessionId } = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true }, undefined, 10000));
    } catch (e) {
      handled.delete(t.targetId);
      log(`接管标签页失败:${e.message}`);
      return;
    }
    // 接管途中标签页关了(Target.targetDestroyed 已经把它清掉):到此为止,不再碰这个标签页
    const gone = () => sessions.get(t.targetId) !== sessionId;
    if (!handled.has(t.targetId)) { cdp.send('Target.detachFromTarget', { sessionId }, undefined, 5000).catch(() => {}); return; }
    sessions.set(t.targetId, sessionId);
    await prepare(sessionId);
    if (gone()) return;
    // 有排着的停止:装脚本之前先把这一页改成"停"。这一下给 10 秒(和装脚本一样):页面忙时 1.5 秒作废的话,脚本会先按"在运行"起来
    if (pendingStop) { const p = pendingStop; mark(p, sessionId); await stopEval(p, sessionId, 10000); }
    if (gone()) return;
    try { await inject(sessionId, '首次'); } catch {}   // 已经打开着的页面立刻装一次;没装上的,3 秒检查会补装
    if (gone()) return;
    if (START_SITE.test(urls.get(t.targetId) || t.url || '')) {   // 已经开着的 Partner Center 页面:引导卡片现在就装
      try {
        const cur = await cdp.send('Runtime.evaluate', { expression: `(document.getElementById('fsa-guide') || { dataset: {} }).dataset.i || ''`, returnByValue: true }, sessionId, 3000);
        if (!cur.result || cur.result.value !== GUIDE_INST) {   // 这次运行装的卡片还在(重连)就不再装,不多开隔离环境
          const ft = await cdp.send('Page.getFrameTree', {}, sessionId, 3000);
          const w = await cdp.send('Page.createIsolatedWorld', { frameId: ft.frameTree.frame.id, worldName: GUIDE_WORLD }, sessionId, 3000);
          await cdp.send('Runtime.evaluate', { expression: GUIDE_SRC, contextId: w.executionContextId }, sessionId, 3000);
        }
      } catch {}
    }
    const r = ready.get(sessionId);
    if (!r || gone()) return;
    if (MATCH.test(t.url)) log(r.script && r.page ? `已在页面装好脚本:${t.url}` : `已接管页面,部分步骤稍后补做(页面可能正弹着确认框):${t.url}`);
  }
  const takeSafe = t => take(t).catch(e => log(`接管标签页出错:${(e && e.message) || e}`));   // 出了意外只记一行,接口照常
  // 关了最后一个窗口:macOS 上 Chrome 和闪购助手都还在,再点闪购助手的图标也不会有反应(系统只是把它叫到前面)。告诉主播怎么办。
  // 等 3 秒再看:⌘Q 退出时标签页也是一个个关的,那时连接已经断了,不说
  const ALL_CLOSED = '专用 Chrome 的窗口都关了,闪购还在后台。点 Dock 上的 Chrome 图标可以接着用;在 Chrome 里按 ⌘Q 才是退出';
  const ALL_CLOSED_SAY = '闪购助手仍在后台运行\n点程序坞中的专用 Chrome 图标继续使用。\n在专用 Chrome 中按 ⌘Q 退出。';   // 只给系统通知用;ALL_CLOSED 只进运行日志和 /status
  const ALL_CLOSED_EN = 'Flash Sale Helper is still running\nClick the dedicated Chrome in the Dock to continue.\nPress ⌘Q in it to quit.';
  const allClosed = () => { if (pageTabs.size || linkDown || !cdp) return; note('warn', ALL_CLOSED); notify(ALL_CLOSED_SAY, ALL_CLOSED_EN); };
  const onCdpEvent = m => {
    if (m.method === 'Target.targetCreated' || m.method === 'Target.targetInfoChanged') { urls.set(m.params.targetInfo.targetId, m.params.targetInfo.url); if (m.params.targetInfo.type === 'page') pageTabs.add(m.params.targetInfo.targetId); takeSafe(m.params.targetInfo); }
    else if (m.method === 'Target.targetDestroyed') { if (pageTabs.delete(m.params.targetId) && !pageTabs.size) setTimeout(allClosed, 3000); const sid = sessions.get(m.params.targetId); dialogs.delete(sid); ready.delete(sid); if (sid === runningSid) runningSid = null; if (pendingStop) unmark(pendingStop, sid); handled.delete(m.params.targetId); sessions.delete(m.params.targetId); urls.delete(m.params.targetId); }
    else if (m.method === 'Page.javascriptDialogOpening' && m.sessionId) dialogs.set(m.sessionId, { msg: String(m.params.message || ''), at: new Date().toISOString() });
    else if (m.method === 'Page.javascriptDialogClosed' && m.sessionId) dialogs.delete(m.sessionId);
    else if (m.method === 'Page.frameNavigated' && m.sessionId && !m.params.frame.parentId) {
      dialogs.delete(m.sessionId);
      // 已停止的记录(0.11.8 起):顶层页面导航到(或刷新成)LIVE Manager → 作废。面板上点「开始」带的刷新就是这一种:页面先把"在运行"写进存档再刷新,
      // 新页面一提交记录就没了,之后 Chrome 崩了重开照旧接着跑。页面起来以后要是还停着,下一轮读状态会重新记一笔。跳去别的页不删;守门手里的 T 不动
      try { if (MATCH.test(m.params.frame.url || '')) voidLastStop(); } catch {}
    }
  };

  // ───── 和专用 Chrome 的连接(0.10 起)─────
  // WebSocket 断了不等于 Chrome 关了(比如合盖那一秒连接断了,旧版本以为 Chrome 关了就退出,其实 Chrome 和页面脚本都还在跑,
  // 中控接口却没了,也没人再装脚本)。所以断了以后先查:
  //   调试口连得上           → 重连,重新接管标签页(和启动时接管已开着的 Chrome 同一条路:不刷新页面、不开新的 Chrome、不开新标签页)。
  //                            脚本自己防重复加载,接管时再装一次没有副作用;登记的那些小脚本跟着旧连接没了,所以要重新登记。
  //   连不上、但进程还在     → 接着等(Chrome 卡住、电脑刚醒)。不退出。
  //   连不上、进程也没了     → 连续几次(约 1 秒一次)都这样,才算真的关了,退出:知道进程号时 4 次(进程不在了是确定的,不让人多等:这几秒里双击 .app
  //                            macOS 不会起第二个,点了也没反应),不知道进程号、只能看调试口时 12 次。
  // 数的是连续几次,不是过了多少时间:电脑睡过(Date.now() 一下跳几个小时)不会算成"已经等够了";两次之间隔了 5 秒以上就从头数。
  // 断开期间中控接口照常:/status 报 loading(running、商品等保留上次的,updated_at 不动;页面脚本其实还在跑,所以收下了停止 running 也不改,看 stop_pending),
  // 开始、继续回 loading,停止收下排队,连上后送到。密钥不换。
  // 半死的连接(睡眠醒来后常见:连接看着还开着,其实没有回话)收不到断开事件:每 2 秒读状态时 Target.getTargets(浏览器级别的请求,不受页面卡住影响)
  // 失败了就调 checkLink 再问,连着两次(每次等 4 秒)没回就放弃这条连接,走上面的流程。定时器都只建一次,重连不会多出来。
  const LINK_GONE_CHECKS = 12, LINK_GONE_CHECKS_PID = 4;
  const probeChrome = async () => {   // 带超时:Chrome 卡住时连接能建立但一直不回话,不能一直等
    try { const r = await fetch(BASE + '/json/version', { signal: AbortSignal.timeout(2500) }); return r.ok ? await r.json() : null; } catch { return null; }
  };
  const resetLink = () => {   // 会话都跟着旧连接没了
    handled.clear(); sessions.clear(); urls.clear(); dialogs.clear(); ready.clear();
    controlSid = null; runningSid = null;
    // 排着的停止:各标签页要重新确认、重新登记小脚本(gen 变了,送到一半的那一轮作废)
    if (pendingStop) { const p = pendingStop; p.gen++; p.acked.clear(); p.markers.clear(); p.firstAckAt = 0; }
  };
  const linkGone = why => {
    linkDown = true;
    resetLink();
    if (guard.on) { try { retireGuard('和专用 Chrome 的连接断了(重连以后不再上岗)', true); } catch {} }   // 开机守门(0.11.8 起):连接一断就下岗;登记的小脚本跟着旧连接没了,不用撤
    status = { ...status, page: 'loading', page_version: null, paused_reason: null };
    note('warn', '和专用 Chrome 的连接断了,正在重连');
    if (why) log(`连接断开的详情:${why}`);
    reconnect().catch(e => log(`重连出错:${(e && e.stack) || e}`));
  };
  const linkLost = c => { if (c === cdp && !linkDown) linkGone(c.closeInfo); };
  // first:启动时第一次连。之后都是重连:标签页一起接管,卡住的那个不拖累别的
  const attach = async (v, first) => {
    const c = await CDP.connect(v.webSocketDebuggerUrl, 5000);
    if (!first) resetLink();   // 上一次重连可能做到一半
    c.on(onCdpEvent);
    cdp = c;
    c.closed.then(() => linkLost(c));
    try {
      const pi = await c.send('SystemInfo.getProcessInfo', {}, undefined, 5000).catch(() => null);
      const b = pi && Array.isArray(pi.processInfo) && pi.processInfo.find(x => x.type === 'browser');
      knowPid((b && b.id) || chromePid || lockedChromePid());
      await c.send('Target.setDiscoverTargets', { discover: true }, undefined, 10000);
      const { targetInfos } = await c.send('Target.getTargets', {}, undefined, 10000);
      for (const t of targetInfos) if (!urls.has(t.targetId)) urls.set(t.targetId, t.url);
      pageTabs = new Set(targetInfos.filter(t => t.type === 'page').map(t => t.targetId));
      if (first) { for (const t of targetInfos) await takeSafe(t); return; }
      const liveT = targetInfos.filter(t => t.type === 'page' && MATCH.test(t.url));
      const takes = Promise.all(targetInfos.map(takeSafe));
      // 等 LIVE Manager 标签页都接上再报好了,不然 /status 会闪一下 no_page。不等接管做完:卡着的页面要等好久,别的页面的状态不用等它
      await Promise.race([takes, waitUntil(() => liveT.every(t => sessions.has(t.targetId)), 5000)]);
      // 防一手:等的时候这条连接又断了,linkLost 这时不管(已经在重连),这里要算失败。按现在的流程几乎碰不到
      if (c.done) throw new Error('接管途中连接又断了');
    } catch (e) { c.abort(c.closeInfo || `接管途中出错:${e.message}`); throw e; }
  };
  const reconnect = async () => {
    let backoff = 500, gone = 0, last = Date.now(), attachLogged = false, waitLogged = false;
    const since = Date.now();
    for (;;) {
      const now = Date.now();
      if (now - last > 5000) gone = 0;   // 隔了好久才轮到这一次(电脑睡过、进程被停过):之前数的不算
      last = now;
      let owner = 0;
      try { owner = Number(fs.readFileSync(PIDFILE, 'utf8')); } catch {}
      if (owner && owner !== process.pid && pidAlive(owner)) { log(`另一个闪购助手(进程号 ${owner})接手了,这个退出`); process.exit(0); }
      const v = await probeChrome();
      if (v) {
        gone = 0;
        try {
          await attach(v, false);
          linkDown = false;
          note('info', '已重新连上');
          readStatus();
          if (pendingStop) pumpStop();
          return;
        } catch (e) { if (!attachLogged) { attachLogged = true; log(`重连还没成功(${e.message}),接着试`); } }
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 5000);
        continue;
      }
      if (chromePid && pidAlive(chromePid)) {
        gone = 0;
        if (!waitLogged && Date.now() - since > 60000) { waitLogged = true; note('warn', `专用 Chrome(进程号 ${chromePid})还在,但调试接口一直连不上,接着等`); }
      } else if (++gone >= (chromePid ? LINK_GONE_CHECKS_PID : LINK_GONE_CHECKS)) { log('专用 Chrome 已关闭,闪购助手退出'); process.exit(0); }
      await sleep(1000);
    }
  };
  let checkingLink = false;
  const checkLink = async () => {
    if (checkingLink || linkDown || !cdp) return;
    checkingLink = true;
    const c = cdp;
    try {
      for (let i = 0; i < 2; i++) {
        try { await c.send('Browser.getVersion', {}, undefined, 4000); return; }
        catch {
          if (c !== cdp) return;
          if (c.done) { linkLost(c); return; }   // 已经断了:正常 linkLost 已经在管,这一下什么都不做(防一手:万一没人管,这里接上)
        }
      }
      c.abort('连着两次问 Chrome 都没有回话(连接可能已经半死)');
    } finally { checkingLink = false; }
  };
  // 第一次就没连上:也走重连(Chrome 真的没了它会退出)。连上以后才断的:linkLost 已经在重连
  if (!info) linkGone('调试接口连不上');
  else { try { await attach(info, true); } catch (e) { if (!cdp) linkGone(e.message); } }

  // 保险:每 3 秒看一眼,LIVE Manager 页面里脚本不在了(比如登录跳转了好几次之后)就重新装上。脚本自己防重复。
  const NEED = `window.top === window && ${MATCH}.test(location.href) && !!document.body && !window.FSA`;
  setInterval(async () => {
    for (const sessionId of sessions.values()) {
      try {
        if (dialogs.has(sessionId)) continue;
        const rd = ready.get(sessionId);
        if (rd && (!(rd.script && rd.page && rd.guide) || (guard.on && !rd.guard && !rd.guardSent))) await prepare(sessionId);   // 后台小改合集:守门登记出错(不是超时)以后补登记
        const r = await cdp.send('Runtime.evaluate', { expression: NEED, returnByValue: true }, sessionId, 2000);
        if (r.result && r.result.value === true) { await inject(sessionId, '补装'); log('发现 LIVE Manager 页面里没有脚本,已重新装上'); }
      } catch {}
    }
  }, 3000);

  // 控制:先看状态能不能做,再在页面里调脚本的 FSA.control(等于点面板上的大按钮)。马上回答,之后的进展看 /status
  const CONTROL_FALLBACK = action => `(() => {   // 旧版本脚本没有 FSA.control:按同样的规则点面板上的大按钮 / 调 stop、resume
    const F = window.FSA, S = F && F.state;
    if (!S) return 'loading';
    const btn = () => { const h = [...document.body.children].find(e => e.shadowRoot && e.shadowRoot.querySelector('#run')); return h && h.shadowRoot.querySelector('#run'); };
    if (${JSON.stringify(action)} === 'start') { if (S.running) return S.paused ? 'paused' : 'already_running'; const b = btn(); if (!b) return 'error'; b.click(); return 'accepted'; }
    if (${JSON.stringify(action)} === 'stop') { if (!S.running) return 'not_running'; F.stop(); return 'accepted'; }
    if (${JSON.stringify(action)} === 'resume') { if (!S.running) return 'not_running'; if (!S.paused) return 'not_paused'; F.resume(); return 'accepted'; }
    return 'unknown_action';
  })()`;
  // 开始、继续:先过一遍"现在能不能做",再交给页面;没做成的每一次都记一条(连着重复的合成一条)。停止不走这里(见 requestStop)
  const precheck = action => {
    const now = Date.now();
    if (pendingStop) return 'stop_pending';                                  // 有停止还没送到页面:先让它送到
    if (controlling || now - lastControlAt < 2000) return 'busy';            // 上一个还在做,或刚做完(连点)
    if (now - startedAt < 20000) return 'busy';                              // 刚开始(页面正在刷新)
    if (status.paused_reason === 'awaiting_approval') return 'awaiting_approval';   // 页面停在确认框上,先在 Chrome 里点
    if (['no_page', 'login_required', 'loading'].includes(status.page)) return status.page;
    if (status.page === 'captcha') return 'captcha';
    const sid = controlSid && [...sessions.values()].includes(controlSid) ? controlSid : null;
    if (!sid) return 'no_page';
    if (dialogs.has(sid)) return 'awaiting_approval';
    return { sid };
  };
  // 停止:不看"上一个指令刚做完""刚点了开始",也不看页面在不在、脚本装没装好。只有一种情况拒:
  // 要停的那个 LIVE Manager 标签页正弹着确认框(页面 JS 停着,awaiting_approval;别的网页上的弹框不算)。
  // 其余一律收下:当场送到 → accepted;所有页面都说本来就没在跑 → not_running(和以前一样);
  // 1.6 秒内没送完(页面在刷新、脚本没装好、没有页面、页面卡住)→ accepted + queued,之后送到为止。
  const liveSid = sid => { for (const [tid, s] of sessions) if (s === sid) return MATCH.test(urls.get(tid) || ''); return false; };
  const requestStop = async (source, rid) => {
    const tgt = runningSid || controlSid;
    if (tgt && liveSid(tgt) ? dialogs.has(tgt) : [...dialogs.keys()].some(liveSid)) return { code: 'awaiting_approval' };
    const p = queueStop(source, rid);
    runningSid = null;   // 停止收下了:正在刷新的那一页起来时是停着的,/status 不再把它当"在运行"
    const until = sleep(1600).then(() => null);
    let r = await Promise.race([pumpStop(), until]);
    if (r && r.stale) r = await Promise.race([pumpStop(), until]);   // 正赶上上一轮在送(那一轮不算):再送一轮
    if (r && r.done && pendingStop !== p) return { code: p.delivered ? 'accepted' : p.superseded ? 'superseded' : 'not_running', logged: p.pageLogged };
    p.answered = true;
    return { code: 'accepted', queued: true };
  };
  control = async (action, source, rid) => {
    const word = WORD[action], w = who(source);
    if (action === 'stop') {
      const r = await requestStop(source, rid);
      if (r.code === 'accepted') {
        lastControlAt = Date.now();
        if (r.queued) note('info', ['no_page', 'login_required'].includes(status.page)
          ? `🖥 ${w}请求停止:现在没有打开 LIVE Manager,已收下,页面一打开就是停着的`
          : `🖥 ${w}请求停止:页面正在刷新、脚本还没装好或没有回应,已收下,页面脚本一起来就停`, rid);
        else if (!r.logged) note('info', `🖥 ${w}请求停止`, rid);
        readStatus();
      } else note('info', `🖥 ${w}请求停止,没有执行:${r.code}`, rid);
      return r.queued ? { code: r.code, queued: true } : { code: r.code };
    }
    const pc = precheck(action);
    if (typeof pc === 'string') { note('info', `🖥 ${w}请求${word},没有执行:${pc}`, rid); return { code: pc }; }
    let r = 'error', logged = false;
    controlling = true;
    // 页面卡住时 Chrome 会把指令排队,过后再执行:带上截止时间,过时的指令在页面里直接作废,和回给中控的 no_response 一致。
    // 执行期间收到的停止按这个截止时间之后算(见 queueStop),停止一定赢过它之前发的开始
    const deadline = Date.now() + 1400;
    controlInFlightUntil = deadline;
    try {
      // 新版脚本的 FSA.control 会在页面日志里记一条(会出现在 alerts 里);旧版本由闪购助手自己记
      // 第三个参数(0.10 起){ at: 收到请求的时间(毫秒), request_id }:旧的页面脚本不认的部分照常忽略
      const meta = `{ at: ${Date.now()}${rid ? `, request_id: ${JSON.stringify(rid)}` : ''} }`;
      const expr = `(() => { if (Date.now() > ${deadline}) return ['no_response', false]; const F = window.FSA; if (F && typeof F.control === 'function') { const r = F.control(${JSON.stringify(action)}, ${JSON.stringify(source)}, ${meta}); return [r, ${rid ? LOGGED_RID(rid) : 'true'}]; } return [${CONTROL_FALLBACK(action)}, false]; })()`;
      const out = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, userGesture: true }, pc.sid, 1500);
      const v = !out.exceptionDetails && out.result && out.result.value;
      if (Array.isArray(v)) { r = String(v[0] || 'error'); logged = v[1] === true && r === 'accepted'; }
    } catch { r = 'no_response'; }
    finally { controlling = false; controlInFlightUntil = 0; }
    if (r === 'accepted') {
      lastControlAt = Date.now();
      if (action === 'start') { try { voidLastStop(); } catch {} }   // 已停止的记录(0.11.8 起):接口的开始被接受,当场作废(没有记录时只记一个时间,不碰文件)
      if (action === 'start' && !pendingStop) { startedAt = lastControlAt; runningSid = pc.sid; }   // 这个标签页要刷新后接着运行:刷新期间以它为准
      if (!logged) note('info', `🖥 ${w}请求${word}`, rid);
      readStatus();
    } else note('info', `🖥 ${w}请求${word},没有执行:${r}`, rid);
    return { code: r };
  };

  // ───── 起始页、引导卡片、认不出来的 LIVE Manager(0.10 起)─────
  let startFailed = false, lookAlike = '', guideMsg = null, guideMsgAt = 0, lookBusy = false;
  const pushGuide = () => {
    if (linkDown || !cdp) return;
    if (guideMsg && Date.now() - guideMsgAt > 15000) guideMsg = null;
    const state = JSON.stringify({ t: Date.now(), hide: !!status.page_version, failed: startFailed, look: lookAlike, ...(guideMsg || {}), lang: LANG.lang });   // lang:0.11 起
    const got = r => {   // 页面卡着时这一下会超时、过后才回来:晚到的也要收(onLate),那一下已经把请求从页面上取走了
      const v = r && r.result && r.result.value;
      if (!Array.isArray(v)) return;
      if (typeof v[2] === 'string' && v[2].startsWith(GUIDE_NONCE + ':')) cardLang(v[2].slice(GUIDE_NONCE.length + 1));   // 0.11 起:卡片上真的点了「中文 | EN」。对不上 GUIDE_NONCE 的(页面自己写的):不算
      if (v[0] !== GUIDE_NONCE) return;   // 不是人真的点的(页面自己写的 data-req):不算
      const u = v[1], good = shopUrl(u) && saveStartUrl(u);
      if (good) START_URL = u;
      log(good ? `已把这一页设为启动页:${u}` : `这一页不能设为启动页:${String(u).slice(0, 200)}`);
      guideMsg = good ? { saved: true } : { bad: true };
      guideMsgAt = Date.now();
      pushGuide();
    };
    for (const [tid, sid] of sessions) {
      if (!START_SITE.test(urls.get(tid) || '') || dialogs.has(sid)) continue;
      cdp.send('Runtime.evaluate', { expression: GUIDE_PUSH(state), returnByValue: true }, sid, 1500, got).then(got, () => {});
    }
  };
  setInterval(pushGuide, 2000);

  // ───── 语言(0.11 起)─────
  // LANG = 闪购助手这边的(启动时读的 lang.json)。谁的 at 新听谁的:
  //   页面的新(主播在面板上点了开关)→ 跟页面,存进 lang.json(syncLang,搭每 2 秒读状态的车);
  //   闪购助手的新(卡片上点了,或者页面是刚打开的)→ 在那个标签页里调一次 FSA.setLang(lang, at)(每换一次每个标签页只调一次,
  //   页面自己判断要不要换:at 比它的新才换)。旧的页面脚本(0.10,没有 FSA.lang / FSA.setLang)什么都不做,不记日志。
  // 换了以后马上写给引导卡片。只影响给人看的字(卡片、系统通知);/status、alerts、各种记录、运行日志都不变
  const setLangNow = (v, why) => {
    const was = LANG.lang;
    LANG = { lang: v.lang, at: v.at };
    saveLang(LANG);
    log(LANG.lang !== was ? `语言换成 ${LANG.lang === 'en' ? 'English' : '中文'}(${why})` : `语言还是 ${LANG.lang === 'en' ? 'English' : '中文'},记下${why}的时间`);
    pushGuide();
  };
  const cardLang = want => {   // 卡片上点的:at 取现在(存着的比本机时间还新时也要换得过去),马上写回卡片;页面跟着下面的 syncLang 换(马上读一次状态)
    if ((want !== 'zh' && want !== 'en') || want === LANG.lang) { pushGuide(); return; }
    setLangNow({ lang: want, at: Math.max(Date.now(), LANG.at + 1) }, '引导卡片');
    readStatus();
  };
  const langSent = new Map();   // sessionId -> 已经让这个标签页换过的 "lang:at"
  const langNull = new Map();   // sessionId -> 页面回了 null、已经记过一行日志的 "lang:at"(同一次只记一行)
  const SET_LANG = v => `(() => { try {
    if (window.top !== window || !${MATCH}.test(location.href)) return null;
    const F = window.FSA;
    if (!F || typeof F.setLang !== 'function') return null;
    const r = F.setLang(${JSON.stringify(v.lang)}, ${v.at});
    return r && typeof r === 'object' ? { lang: String(r.lang), at: +r.at } : null;
  } catch (e) { return null; } })()`;
  const syncLang = (pv, sid) => {
    const p = langOk(pv);
    if (!p || p.at === LANG.at) return;   // 旧的页面脚本(null)、给的不对、已经一样:什么都不做
    if (p.at > LANG.at) { setLangNow(p, '页面'); return; }
    const want = LANG, key = `${want.lang}:${want.at}`;
    if (langSent.get(sid) === key) return;   // 这一次已经调过了、页面也回了话:页面没换(比如它不认)也不再调,不刷日志
    if (langSent.size > 100) langSent.clear();
    langSent.set(sid, key);
    // 页面回了合规的 {lang, at}:这一次算问过了(换了、不认都一样,不再问)。回的是 null 或不对(页面正在刷新、脚本还没装好,
    // 不是顶层页面等):不算问过,去掉记号,下一次读状态又看到 FSA.lang 时再问(最多 2 秒一次;只有 0.11 的页面才会走到这里)。
    // 日志:换了、不认各一行;回 null 的同一次只记一行
    const done = r => {
      const v = r && r.result && r.result.value;
      if (langOk(v)) { log(v.lang === want.lang ? `语言:页面已换成 ${want.lang}` : `语言:页面没有换成 ${want.lang}(页面回的是 ${JSON.stringify(v)})`); return; }
      if (langSent.get(sid) === key) langSent.delete(sid);
      if (langNull.get(sid) === key) return;
      if (langNull.size > 100) langNull.clear();
      langNull.set(sid, key);
      log(`语言:页面没有换成 ${want.lang}(页面回的是 ${JSON.stringify(v)}),下次读状态时再让它换`);
    };
    // 和别的往页面里写的一样:Runtime.evaluate,1.5 秒没回算这一下没送到(下一次读状态再送);过后才回来的也收(onLate)
    cdp.send('Runtime.evaluate', { expression: SET_LANG(want), returnByValue: true }, sid, 1500, done).then(done, () => { if (langSent.get(sid) === key) langSent.delete(sid); });
  };

  // 真正靠不住的是这个:TikTok 把 LIVE Manager 搬了地址,MATCH 就什么都认不出来,而且没有任何提示。所以没有页面对得上时看一眼:TikTok 网站上的标签页,
  // 标题或大标题写着 LIVE Manager / LIVE console 的,报一次(同一个地址只报一次)。只读,绝不往这种页面里装东西
  const lookSeen = new Set();
  const checkLook = async pages => {
    if (lookBusy) return;
    lookBusy = true;
    try {
      for (const t of pages) {
        if (!shopUrl(t.url) || LOGIN.test(t.url) || MATCH.test(t.url)) continue;   // 地址对得上的只是还没接管完,不算
        const u = new URL(t.url), where = u.host + u.pathname;
        if (lookSeen.has(where)) continue;
        let text = t.title || '';
        const sid = sessions.get(t.targetId);
        if (!LOOKS_LIVE.test(text) && sid && !dialogs.has(sid)) {
          try { const r = await cdp.send('Runtime.evaluate', { expression: `[document.title, ...[...document.querySelectorAll('h1,h2,[role=heading]')].slice(0, 5).map(e => e.textContent)].join(' | ')`, returnByValue: true }, sid, 1500); text = String((r.result && r.result.value) || ''); } catch {}
        }
        if (!LOOKS_LIVE.test(text.replace(/enter live manager/ig, ''))) continue;
        lookSeen.add(where);
        lookAlike = where;
        note('warn', `有个页面像是 LIVE Manager,但闪购认不出它的地址,面板没有装上去。请把地址发给开发者:${where}`);
      }
    } finally { lookBusy = false; }
  };
  // 闪购助手自己开的启动页明确打不开(网络错误、HTTP 错误;跳到登录页不算):改开 Partner Center 首页。只开一次。只看它自己开的那个标签页:
  // 主播把它关了、30 秒还没加载完,都没有证据说打不开,不多开标签页。跳到了别的网站:可能是正常的跳转,只提示一次,也不多开。
  // 判断要在页面里读:打不开时标签页的地址还是原来的,只有 location.href 是 chrome-error://。闪购助手的正事不靠这个页面
  const look = async sid => { try { const r = await cdp.send('Runtime.evaluate', { expression: `[location.href, (performance.getEntriesByType('navigation')[0] || {}).responseStatus || 0, document.readyState]`, returnByValue: true }, sid, 1500); return r.result && r.result.value; } catch { return null; } };
  const failed = ([href, code]) => href.startsWith('chrome-error:') || (shopUrl(href) && code >= 400);
  const watchStart = async id => {
    let tid = id, seen = false;
    for (let waited = 0; waited < 30; waited++) {
      await sleep(1000);
      if (linkDown) continue;
      if (!tid) for (const [t] of sessions) if (urls.get(t) === START_URL) tid = t;   // 从命令行开的:不知道 targetId,按地址找
      if (!tid) {   // 按地址也找不到(跳转过,地址变了):认不出是哪一个。哪个标签页打不开就告诉主播怎么办,不自动开
        for (const [t, s] of sessions) {
          if (MATCH.test(urls.get(t) || '') || dialogs.has(s)) continue;
          const v = await look(s);
          if (Array.isArray(v) && failed(v)) {
            startFailed = 'manual';   // 卡片上不说「已改开」:这里什么也没开
            const m = `启动页打不开(${hostOf(urls.get(t) || '') || '网络错误'})。在专用 Chrome 里手动打开 Partner Center:${FALLBACK_URL || START_URL}`;
            note('warn', m);   // 原因和网址只在这一条里(卡片「最近记录」、运行日志);通知不带
            notify('无法打开启动页\n在专用 Chrome 中打开 Partner Center。', 'Couldn’t open the start page\nOpen Partner Center in the dedicated Chrome.');
            return;
          }
        }
        continue;
      }
      const sid = sessions.get(tid);
      if (!sid) { if (seen) return; continue; }
      seen = true;
      if (dialogs.has(sid)) continue;
      const v = await look(sid);
      if (!Array.isArray(v)) continue;
      const [href, code, state] = v;
      if (MATCH.test(href) || LOGIN.test(href)) return;
      if (failed(v)) {
        startFailed = true;
        note('warn', '启动页打不开,已改开 Partner Center 首页');
        if (FALLBACK_URL) await getJSON(`/json/new?${encodeURIComponent(FALLBACK_URL)}`, { method: 'PUT' });
        return;
      }
      if (state !== 'complete' || href === 'about:blank') continue;
      if (shopUrl(href)) return;   // 开起来了。有的情况下 responseStatus 是 0,也算
      note('warn', `启动页跳到了别的网站:${hostOf(href)},闪购没有另开标签页`);
      return;
    }
  };
  if (openedStart) watchStart(typeof openedStart === 'string' ? openedStart : null).catch(e => log(`看启动页时出错:${e.message}`));

  // ───── 已停止的记录:读状态里的那一段(0.11.8 起;规矩见上面「已停止的记录、开机守门」)─────
  // tallyStop:读状态的循环里,每读到一个装好脚本的 LIVE Manager 页面的快照调一次,把它带回来的数(SNAPSHOT 里的 rs)记进 seen。
  // 没装脚本的、没回话的、弹着确认框的、正在刷新的页面走不到这里,所以 seen.ok 比 seen.live 小 = 有页面拿不准
  const tallyStop = (seen, raw) => {
    seen.fsa++;
    if (raw.running) seen.run = true;
    const x = raw.rs;
    if (!x || typeof x !== 'object') return;   // 这一页没带回数(存档读不了):拿不准
    if (x.run) seen.run = true;
    // 守门留下的记号(这一页 window 上的,或者这个标签页 sessionStorage 里那一份)。几页都带着时,留"记号里的 T 等于这次守门手里的 T"的那一个
    // (sessionStorage 里那一份跟着标签页走,可能是以前某一次启动留下的)
    if (x.guard && typeof x.guard === 'object' && (!seen.mark || x.guard.at === guard.T)) seen.mark = x.guard;
    if (!Number.isFinite(x.st) || !Number.isFinite(x.now)) return;
    seen.ok++;
    if (x.st > seen.st) seen.st = x.st;
    if (x.now < seen.at) seen.at = x.now;
  };
  const whenIso = v => (saneMs(v) ? new Date(v).toISOString() : '?');   // 运行日志里写时间用;不像时间的写 ?
  // settleLastStop:循环完了调一次(t0 = 这一轮开始的时间)。没有 LIVE Manager 页面的那一轮走不到这里:没页面不记、不删
  const settleLastStop = (seen, t0) => {
    if (seen.fsa) {   // 这一轮从装好脚本的页面读到了状态:页面已经定过接不接着跑,守门的事办完了
      if (guard.on) {
        retireGuard('已经从装好脚本的 LIVE Manager 页面读到状态');
        // 在岗、第一轮却读到页面在运行(或存档写着在运行):运行日志多记一行。以后看日志分得清"在岗、页面在跑"和"在岗、页面本来就停着"
        // (后一种只有上面"下岗"那一行)。只在守门在岗的那次启动、只记这一次;出什么错都不影响下面
        if (seen.run) { try { log(`开机守门:在岗时第一次读到状态,页面在运行(或存档写着在运行)。页面知道的最近一次开始 ${whenIso(seen.st)},守门手里的停止时间 ${whenIso(guard.T)}`); } catch {} }
      }
      // 看到守门留下的记号:运行日志记一行,alerts 里放一条。同一次启动只说一次。两个条件:这次启动上过岗(guard.T 不是 0;换了闪购助手以后看到
      // 上一个留下的不算);记号里的 T 等于这次守门手里的 T(假冷启动、Chrome 恢复出来的标签页上可能留着以前某一次的记号,不再说一遍)
      if (seen.mark && guard.T && seen.mark.at === guard.T && !guard.told) {
        guard.told = true;
        const g = seen.mark;
        log(`开机守门拦下了一次:磁盘上留着上次停下(${whenIso(g.at)})之前的"在运行"(开始于 ${whenIso(g.startedAt)},心跳 ${whenIso(g.savedAt)}),已在页面脚本读它之前改成停(${whenIso(g.did)})`);
        note('warn', GUARD_TOLD);
        guard.shown = true;
      }
    }
    // 有哪一页在运行、或者存档写着在运行:作废。有页面拿不准也照做(删是安全的方向)
    if (seen.run) {
      voidLastStop();
      // "拦下了"的那条提示:读到页面在运行就拿掉(它说的是"要续开请点开始",跑起来以后还挂着就不对了)。只动这一条,别的提示不碰;
      // 万一已经不在了就什么都不做。平时(没放过这条提示)这里就是一个判断
      if (guard.shown) {
        guard.shown = false;
        const i = ownAlerts.findIndex(a => a.base === GUARD_TOLD);
        if (i >= 0) { ownAlerts.splice(i, 1); log('开机守门:读到页面在运行,"这次打开没有自动接着运行"那条提示已从 alerts 里拿掉'); }
      }
      return;
    }
    // 否则下面全成立才记一笔(T = 各页带回的时间里最早的那个):
    if (!seen.ok || seen.ok !== seen.live) return;      // 每一页都带回了数,没有拿不准的
    if (!(seen.st > 0)) return;                         // 开始过(从没开始过的不记,新装的电脑上不会多出这个文件)
    if (!(seen.at > seen.st)) return;                   // 页面的时间比开始时间晚(对不上 = 系统时间被调过,不记;也免得每一轮都重写)
    if (lastStop && !(lastStop.at < seen.st)) return;   // 还没有记录,或者现有记录的 T 比这次运行的开始时间早(没盖住这次运行)
    if (lastStopVoidAt >= t0) return;                   // 这一轮开始以后记录没被作废过(开始被接受、导航到 LIVE Manager:这一轮的快照可能是那之前拍的)
    recordLastStop(seen.at, 'seen');
  };

  // 读状态:LIVE Manager 页面在不在、有没有登录,脚本状态和商品状态。读不到(页面卡住)就不更新 updated_at
  let reading = false;
  readStatus = async () => {
    if (linkDown) return;   // 连接断了:读不了,保留上次的数据(见「和专用 Chrome 的连接」)
    if (reading) return;
    reading = true;
    const c = cdp;
    const stale = () => c !== cdp || linkDown;   // 读到一半连接断了或换了:这一轮不算
    const t0 = Date.now();   // 这一轮开始的时间(已停止的记录用,见 settleLastStop)
    try {
      const base = { schema: 1, app_version: version };
      const pages = (await c.send('Target.getTargets', {}, undefined, 3000)).targetInfos.filter(t => t.type === 'page');
      if (stale()) return;
      const live = pages.filter(t => MATCH.test(t.url) && sessions.has(t.targetId));
      if (!live.length) {
        checkLook(pages);
        const page = pages.some(t => LOGIN.test(t.url)) ? 'login_required' : 'no_page';
        status = { ...base, page_version: null, updated_at: new Date().toISOString(), page, running: false, paused_reason: null, ...NO_EXTRAS, products: [], alerts: [] };
        return;   // 没有 LIVE Manager 页面:已停止的记录不记也不删
      }
      // 已停止的记录要数的几样(0.11.8 起):只认页面脚本已经装好的页面带回来的数。live = 一共几页;fsa = 几页装好了脚本;ok = 几页带回了数;
      // run = 有哪一页在运行、或者存档写着在运行;st = 各页知道的开始时间里最晚的;at = 各页带回的时间里最早的;mark = 守门留下的记号
      const seen = { live: live.length, fsa: 0, ok: 0, run: false, st: 0, at: Infinity, mark: null };
      let roundRep = null;   // 后台小改合集:这一轮各页推出来的 last_stop 里最新的那个
      let best = null;
      for (const t of live) {
        const sid = sessions.get(t.targetId);
        if (dialogs.has(sid)) {   // 在等人点确认框:页面读不了,但知道它在干什么
          const prev = status.page === 'ok' || status.page === 'no_list' || status.page === 'captcha' ? status : null;
          const dg = dialogs.get(sid);
          const ask = { at: dg.at, level: 'warn', text: `等待在专用 Chrome 里确认:${dg.msg.slice(0, 200)}` };
          best = { page: prev ? prev.page : 'ok', page_version: prev ? prev.page_version : null, running: prev ? prev.running : true, paused_reason: 'awaiting_approval',
            ...(prev ? pageExtras(prev) : NO_EXTRAS), products: prev ? prev.products : [], alerts: [...(prev ? prev.alerts.filter(a => !/^等待在专用 Chrome 里确认/.test(a.text)) : []), ask].slice(-20), rank: 3 };
          break;
        }
        let raw = null;
        try {
          const r = await cdp.send('Runtime.evaluate', { expression: SNAPSHOT, returnByValue: true }, sid, 2500);
          if (!r.exceptionDetails) raw = r.result && r.result.value;
        } catch {}
        if (sid === runningSid && (!raw || !raw.fsa)) {   // 正在运行的那个标签页在刷新:以它为准报 loading,不换成别的(没在运行的)标签页
          best = { page: 'loading', page_version: null, running: !pendingStop, paused_reason: null, ...pageExtras(status), products: status.products || [], alerts: status.alerts || [], rank: 9, sid };
          break;
        }
        if (!raw) { if (!best) best = { error: true, rank: 0 }; continue; }
        if (!raw.fsa) { if (!best || best.rank < 1) best = { page: 'loading', page_version: null, running: false, paused_reason: null, ...NO_EXTRAS, products: [], alerts: [], rank: 1 }; continue; }
        try { tallyStop(seen, raw); } catch {}   // 0.11.8 起:已停止的记录要数的几样,出什么错都不影响读状态
        try { roundRep = newerStopRep(roundRep, stopReportOf(raw.sq, raw.rs && raw.rs.guard, LAUNCHER_T0)); } catch {}   // 后台小改合集:出什么错都不影响读状态
        if (!stale()) { try { syncLang(raw.lang, sid); } catch {} }   // 0.11 起:和页面对语言(见「语言」),出什么错都不影响读状态
        if (raw.running) runningSid = sid; else if (sid === runningSid) runningSid = null;
        const st = toStatus(raw, null);
        const rank = raw.running && raw.leader ? 3 : 2;   // 好几个 LIVE Manager 页面时,以负责点击的那个为准
        if (!best || best.rank < rank) best = { ...st, rank, sid };
      }
      if (stale()) return;
      try { stopRep = newerStopRep(stopRep, roundRep); } catch {}
      // 0.11.8 起:已停止的记录、开机守门(放在下面那个返回之前:有页面没回话时"看到在运行就作废"也要做)。自己接住出的错:漏到外面的 catch
      // 会把状态报成 error 并去查连接
      try { settleLastStop(seen, t0); } catch (e) { if (lastStopErrors++ < 3) log(`已停止的记录:处理时出错(不影响读状态):${(e && e.message) || e}`); }
      if (!best || best.error) { status = { ...status, page: 'error' }; return; }   // 页面没回应:保留上次的数据,updated_at 不动
      const { rank, sid: bestSid, ...rest } = best;
      controlSid = bestSid || null;
      status = { ...base, ...rest, updated_at: new Date().toISOString() };
    } catch {
      // 连 Target.getTargets(浏览器级别,不受页面卡住影响)都失败:连接可能半死了,马上查
      if (!stale()) { status = { ...status, page: 'error' }; checkLink(); }
    } finally {
      reading = false;
    }
  };
  // 后台小改合集(B2 接手以后旧的自查):连着专用 Chrome 时也看 pid 文件(重连的循环里本来每轮都看,见 reconnect),不让两个后台同时管一个页面。
  // 只在两种时候看:这一下离上一下超过 5 秒(这个进程卡过、被停过,刚醒:卡着时新来的问不到我,可能已经接手了);自己没有状态口(新来的没法问我)。
  // pid 文件换了主人、主人是活着的闪购助手 = 已经被接手:这个退出(码 0,不发通知,不碰 pid 文件、不发任何指令)。排在读状态的定时器前面:醒来先看这个。
  // 有状态口、一直在转的好后台不看:新来的会先问口,问到了是它自己退(见 main 里的 B2),好的不会被挤走(开机守门、手里的状态都不丢)
  let beat = Date.now();
  setInterval(() => {
    const gap = Date.now() - beat; beat = Date.now();
    if (gap <= 5000 && statusSrv.listening) return;
    let owner = 0;
    try { owner = Number(fs.readFileSync(PIDFILE, 'utf8')); } catch {}
    if (owner && owner !== process.pid && isLauncher(owner)) { log(`已被另一个闪购助手(进程号 ${owner})接手(这个卡过或没有状态口),这个退出`); process.exit(0); }
  }, 2000);
  readStatus();
  setInterval(readStatus, 2000);
  setInterval(() => { if (pendingStop) pumpStop(); }, 300);   // 排着的停止:每 300 毫秒送一次,送到为止
  if (pendingStop) pumpStop();   // 连上 Chrome 之前收下的停止

  // ───── 点击记录(0.10 起,文件怎么写见上面 appendClickLines)─────
  // 在页面里执行:seq 以后做完了的点击记录。没有脚本、脚本太旧(没有 clickLogSince)→ { none: true }
  const CLICK_SINCE = seq => `(() => {
    if (window.top !== window || !${MATCH}.test(location.href)) return { none: true };
    const F = window.FSA;
    if (!F || !F.state || typeof F.clickLogSince !== 'function') return { none: true };
    const r = F.clickLogSince(${seq});
    return r && typeof r === 'object' && Array.isArray(r.entries) ? r : { bad: true };
  })()`;
  const clickState = loadClickState();
  let clickBusy = false;
  if (clickState.seq) log(`点击记录:已经存到第 ${clickState.seq} 条,从下一条接着存`);
  const pollClicks = async () => {
    if (clickBusy || controlling || pendingStop) return;   // 控制正在做、有排着的停止:这一轮不取,不和它们抢页面
    clickBusy = true;
    let again = false;
    try {
      // 存储是各标签页共用的,取一个就够:先取状态取自的那个,不行再换下一个;弹着确认框的(页面 JS 停着)不取
      const sids = [...sessions].filter(([tid, sid]) => MATCH.test(urls.get(tid) || '') && !dialogs.has(sid)).map(([, sid]) => sid)
        .sort((a, b) => (b === controlSid) - (a === controlSid));
      for (const sid of sids) {
        const since = clickState.seq;
        let v = null;
        try { const r = await cdp.send('Runtime.evaluate', { expression: CLICK_SINCE(since), returnByValue: true }, sid, 2000); v = !r.exceptionDetails && r.result && r.result.value; }
        catch { continue; }
        if (!v || v.none) continue;
        if (v.bad) { clickWarn('页面给的格式不对,这一轮不存'); break; }
        const epoch = typeof v.epoch === 'string' ? v.epoch.slice(0, 64) : '';
        if (!v.reset && since > 0 && epoch && clickState.epoch && epoch !== clickState.epoch) {
          // 换了一份记录(存储被清掉过,编号又数到了比已经存到的还大):这一轮给的不算,从头存
          log(`点击记录:页面里换了一份记录(${clickState.epoch} → ${epoch}),从头接着存`);
          Object.assign(clickState, { seq: 0, epoch }); await saveClickState(clickState); again = true; break;
        }
        if (v.reset) log(`点击记录:页面里的编号从头开始了(已经存到 ${since}),从头接着存`);
        const base = v.reset ? 0 : since;
        const items = v.entries.filter(e => e && typeof e === 'object' && Number.isInteger(e.seq) && e.seq > base).sort((a, b) => a.seq - b.seq);
        const rows = [];
        const lost = Number.isInteger(v.lost) && v.lost > 0 ? v.lost : 0;
        // 中间有一段没存到(闪购助手没开着时,页面里的旧记录已经被挤掉了):记一行。后面的都还扣着时先不记(不然每一轮都记一行)
        if (lost && base > 0 && (items.length || !(v.held > 0))) {
          rows.push({ seq: null, line: JSON.stringify({ kind: 'gap', after_seq: base, lost, epoch, logged_at: new Date().toISOString() }) });
        }
        for (const e of items) rows.push({ seq: e.seq, line: clickLine(e, epoch) });
        let next = v.reset ? 0 : since;
        try { if (rows.length) await appendClickLines(rows, s => { if (s > next) next = s; }); }
        finally {
          // 全写进去了:接着从页面说的 last 读(后面没有扣着的,last 可能比最后一条大)
          const done = !items.length || next === items[items.length - 1].seq;
          if (done && Number.isInteger(v.last) && v.last > next) next = v.last;
          if (next !== clickState.seq || epoch !== clickState.epoch) { Object.assign(clickState, { seq: next, epoch: epoch || clickState.epoch }); await saveClickState(clickState); }
        }
        again = !!v.more;
        break;
      }
    } catch (e) { clickWarn(`写不进去(${(e && (e.code || e.message)) || e})`); }
    finally { clickBusy = false; }
    if (again) setTimeout(pollClicks, 200);   // 一次没取完:马上接着取
  };
  setInterval(pollClicks, CLICK_POLL_MS);

  log('闪购助手已就绪。关掉专用 Chrome 即可退出。');   // 之后一直运行,直到 reconnect 确认 Chrome 真的关了
}

main().catch(e => { log('出错:' + e.message); notify(errorSay(e), errorEn(e)); setTimeout(() => process.exit(1), 500); });   // 状态接口开着也要退出
