#!/usr/bin/env node
// 后台小改合集的静态和纯函数测试。纯 node:不起任何进程、不占任何口、不开浏览器、不写任何文件(只读 launcher.mjs、--base、--tlt 指的文件)。
//
// 组:S1 stopReportOf 对照表、S1b newerStopRep、S2 和同传(--tlt)对口径、S3 SNAPSHOT / getStatus / readStatus 的位置、S6 起名框、
//     S7 last-stop 写完 fsync、S8 守门补登记、S9 点 EN 后马上点回中文(T4)、S10 B2(上一个后台等不到)、S11 B3(接口端口被占)、S12 多开没被碰。
// 每条名字最后有「〔改坏:…〕」:把启动器改坏那一处,这条会红。
//
// 用法:node tests/flash_helper/smallfix.flashcheck.mjs [--base <冻住的候选的 launcher.mjs>] [--tlt <同传仓库目录,只读>]
//   --base 没给:要和没改的对照的几条不跑(记成「跳过」,不写成通过)。--tlt 没给:S2 不跑(同上)。
//   被测的 launcher.mjs 按本文件自己的位置找(../../flash/launcher.mjs)。本文件里不写这台电脑上的任何路径。
// 退出码:全部通过 0;有失败 1;没有失败但有跳过 0(小结里单列跳过的数,跳过不算过)。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTDIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(TESTDIR, '..', '..');
const FLASH = path.join(REPO, 'flash');
const LAUNCHER = path.join(FLASH, 'launcher.mjs');
const opts = {};
for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i].replace(/^--/, ''); opts[k] = process.argv[++i]; }
const BASE = opts.base ? path.resolve(opts.base) : null;
const TLT = opts.tlt ? path.resolve(opts.tlt) : null;
const readF = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const src = readF(LAUNCHER);
const bsrc = BASE ? readF(BASE) : null;

const results = [];
const skipped = [];
let group = '';
function check(name, cond, detail) {
  results.push({ group, name, ok: !!cond });
  const d = detail === undefined ? '' : '  -- ' + (typeof detail === 'string' ? detail : JSON.stringify(detail));
  console.log(`${cond ? 'PASS' : 'FAIL'}  [${group}] ${name}${cond ? '' : d}`);
}
const T = (name, breaks, cond, detail) => check(`${name}〔改坏:${breaks}〕`, cond, detail);
const skip = (name, why) => { skipped.push({ group, name, why }); console.log(`SKIP  [${group}] ${name}  -- ${why}`); };
const cnt = (s, x) => (s == null ? -1 : s.split(x).length - 1);
const grab = (s, re) => { const m = re.exec(s || ''); return m ? m[0] : null; };
function section(name, fn) { group = name; console.log(`\n═══ ${name} ═══`); try { fn(); } catch (e) { check('组里没有意外出错', false, String((e && e.stack) || e)); } }

if (!src) { console.log('读不到被测的 launcher.mjs:' + LAUNCHER); process.exit(1); }
if (BASE && !bsrc) { console.log('读不到 --base 指的文件:' + BASE); process.exit(1); }

// ───── 从 launcher.mjs 里抠出来的纯函数 ─────
const parts = {
  SOURCE_RE: grab(src, /const SOURCE_RE = [^\n]*\n/),
  saneMs: grab(src, /const saneMs = [^\n]*\n/),
  STOP_OLD_MS: grab(src, /const STOP_OLD_MS = [^\n]*\n/),
  STOP_AUTO: grab(src, /const STOP_AUTO = [^\n]*\n/),
  STOP_HOW_RE: grab(src, /const STOP_HOW_RE = [^\n]*\n/),
  stopReportOf: grab(src, /function stopReportOf\(sq, mark, since\) \{[\s\S]*?\n\}\n/),
  newerStopRep: grab(src, /const newerStopRep = [^\n]*\n/),
};
let fns = null;
try { if (Object.values(parts).every(Boolean)) fns = new Function(`${parts.SOURCE_RE}const REQUEST_ID_RE = SOURCE_RE;\n${parts.saneMs}${parts.STOP_OLD_MS}${parts.STOP_AUTO}${parts.STOP_HOW_RE}${parts.stopReportOf}${parts.newerStopRep}return { stopReportOf, newerStopRep };`)(); } catch (e) { console.log('拼不出函数:' + e.message); }

// ───── S1:stopReportOf 对照表─────
const now = Date.now();
const MIN = 60e3, HOUR = 3600e3;
const at1 = now - 5 * MIN, at2 = now - 4 * MIN;
const rq = (at, source, request_id) => ({ at, source, request_id });
const ak = (at, how) => ({ at, how });
const X = (how, by, request_id) => ({ how, by, request_id });
const S1_CASES = [
  // [名字, sq, mark, since, 期望(null 或 {how, by, request_id}), 期望的 at]
  ['panel:面板上点停止', { req: rq(at1, 'panel', null), ack: ak(at1, 'panel') }, null, now, X('panel', 'panel', null), at1],
  ['panel:没有请求也报 panel', { req: null, ack: ak(at1, 'panel') }, null, now, X('panel', 'panel', null), at1],
  ['control + 同 at 的请求(tlt, rid)', { req: rq(at1, 'tlt', 'rid-1'), ack: ak(at1, 'control') }, null, now, X('control', 'tlt', 'rid-1'), at1],
  ['control + 请求的 at 不一样:by、request_id 都是 null', { req: rq(at2, 'tlt', 'rid-1'), ack: ak(at1, 'control') }, null, now, X('control', null, null), at1],
  ['tick + 请求是 panel', { req: rq(at1, 'panel', null), ack: ak(at1, 'tick') }, null, now, X('panel', 'panel', null), at1],
  ['tick + 请求是 tlt', { req: rq(at1, 'tlt', 'rid-2'), ack: ak(at1, 'tick') }, null, now, X('control', 'tlt', 'rid-2'), at1],
  ['load + 同 at 的请求(tlt, rid):刷新期间送到的同传停止', { req: rq(at1, 'tlt', 'rid-3'), ack: ak(at1, 'load') }, null, now, X('control', 'tlt', 'rid-3'), at1],
  ['load + 请求是 panel', { req: rq(at1, 'panel', null), ack: ak(at1, 'load') }, null, now, X('panel', 'panel', null), at1],
  ['load + 请求的 at 不一样:load / null / null', { req: rq(at2, 'tlt', 'rid-3'), ack: ak(at1, 'load') }, null, now, X('load', null, null), at1],
  ['load_stale + 请求(tlt, rid)', { req: rq(at1, 'tlt', 'rid-4'), ack: ak(at1, 'load_stale') }, null, now, X('control', 'tlt', 'rid-4'), at1],
  ['别的程序经接口停(source 是它自己写的)', { req: rq(at1, 'other-tool', 'r-9'), ack: ak(at1, 'control') }, null, now, X('control', 'other-tool', 'r-9'), at1],
  ...['six', 'idle', 'cap', 'nolive', 'gap', 'acct'].map(h => [`${h}:页面自己判断该停`, { req: null, ack: ak(at1, h) }, null, now, X(h, 'auto', null), at1]),
  ['load_six:去掉 load_ 前缀', { req: null, ack: ak(at1, 'load_six') }, null, now, X('six', 'auto', null), at1],
  ['load_beat:报成 beat / auto', { req: null, ack: ak(at1, 'load_beat') }, null, now, X('beat', 'auto', null), at1],
  ['load_nolive', { req: null, ack: ak(at1, 'load_nolive') }, null, now, X('nolive', 'auto', null), at1],
  ['load_stored + 守门记号 did 和 at 相同:boot_guard / launcher', { req: null, ack: ak(at1, 'load_stored') }, { at: 1, startedAt: 2, savedAt: 3, did: at1 }, now, X('boot_guard', 'launcher', null), at1],
  ['load_stored + 记号 did 不同:by 是 null', { req: null, ack: ak(at1, 'load_stored') }, { at: 1, startedAt: 2, savedAt: 3, did: at2 }, now, X('load_stored', null, null), at1],
  ['load_stored + 记号 did 比停止旧(标签页里留着旧的守门记号):还是 load_stored / null / null', { req: null, ack: ak(at1, 'load_stored') }, { at: 1, startedAt: 2, savedAt: 3, did: at1 - 1 * MIN }, now, X('load_stored', null, null), at1],
  ['load_stored + 没有记号:by 是 null', { req: null, ack: ak(at1, 'load_stored') }, null, now, X('load_stored', null, null), at1],
  ['不认识的 how(格式合规):照报,by 是 null', { req: null, ack: ak(at1, 'weird_x') }, null, now, X('weird_x', null, null), at1],
  ['source 含空格:by 是 null', { req: rq(at1, 'a b', 'rid-5'), ack: ak(at1, 'control') }, null, now, X('control', null, null), at1],
  ['source 含中文:by 是 null', { req: rq(at1, '同传', 'rid-5'), ack: ak(at1, 'control') }, null, now, X('control', null, null), at1],
  ['source 65 个字符:by 是 null', { req: rq(at1, 'a'.repeat(65), 'rid-5'), ack: ak(at1, 'control') }, null, now, X('control', null, null), at1],
  ['request_id 不合规:request_id 是 null、by 照出', { req: rq(at1, 'tlt', 'bad id'), ack: ak(at1, 'control') }, null, now, X('control', 'tlt', null), at1],
  ['how 有大写:不报', { req: null, ack: ak(at1, 'Panel') }, null, now, null],
  ['how 超过 24 个字符:不报', { req: null, ack: ak(at1, 'a'.repeat(25)) }, null, now, null],
  ['how 不是字符串:不报', { req: null, ack: ak(at1, 123) }, null, now, null],
  ['how 是空串:不报', { req: null, ack: ak(at1, '') }, null, now, null],
  ['ack 没有:不报', { req: rq(at1, 'tlt', 'r'), ack: null }, null, now, null],
  ['at 不是数:不报', { req: null, ack: ak('x', 'panel') }, null, now, null],
  ['at 在 60 秒以后:不报', { req: null, ack: ak(now + 120 * 1000, 'panel') }, null, now, null],
  ['at 是 1999 年:不报', { req: null, ack: ak(Date.UTC(1999, 0, 1), 'panel') }, null, now, null],
  ['sq 是 null:不报', null, null, now, null],
  ['老记录:since = 现在,at = 现在 - 3 小时 - 1 分钟:不报', { req: null, ack: ak(now - 3 * HOUR - MIN, 'gap') }, null, now, null],
  ['老记录:since = 现在,at = 现在 - 3 小时 + 1 分钟:照报', { req: null, ack: ak(now - 3 * HOUR + MIN, 'gap') }, null, now, X('gap', 'auto', null), now - 3 * HOUR + MIN],
  ['老记录:没给 since,at = 现在 - 5 小时:照报', { req: null, ack: ak(now - 5 * HOUR, 'gap') }, null, undefined, X('gap', 'auto', null), now - 5 * HOUR],
];
// 同传 0.24.0 的口径(--tlt 才跑 S2):by == "auto" 并且 how 不是 idle、six 才出「闪购助手自己停了」
const wouldRemind = r => !!r && r.by === 'auto' && !['idle', 'six'].includes(r.how);
section('S1', () => {
  T('S1 取得出 stopReportOf 和它用的常量', '改了函数的写法让它取不出来', !!fns, Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, !!v])));
  if (!fns) return;
  for (const [name, sq, mark, since, want, wantAt] of S1_CASES) {
    const got = fns.stopReportOf(sq, mark, since);
    const okShape = want === null ? got === null : !!got && got.how === want.how && got.by === want.by && got.request_id === want.request_id && got.at === new Date(wantAt).toISOString() && Object.keys(got).sort().join() === 'at,by,how,request_id';
    const breaks = ({ panel: 'by 写成 null', gap: '去掉 gap', load_six: '不去 load_ 前缀', load: '去掉 how0 === \'load\'', '老记录': '去掉「比后台启动早 3 小时以上」那一行', '60 秒': '去掉「at 在 60 秒以后」', boot_guard: 'mark.did === at 写成 true' }[Object.keys({ panel: 1, gap: 1, load_six: 1, load: 1, 老记录: 1, '60 秒': 1, boot_guard: 1 }).find(k => name.includes(k))]) || '改了对照表里对应的那一行';
    T(`S1 ${name}`, breaks, okShape, { got, want });
  }
  // newerStopRep
  const A = { at: new Date(now - 2 * MIN).toISOString(), how: 'panel' }, B = { at: new Date(now - 1 * MIN).toISOString(), how: 'gap' }, B2 = { at: B.at, how: 'six' };
  const n = fns.newerStopRep;
  T('S1b newerStopRep:旧的是 null、新的有:换', '换成 next || old 以外的写法', n(null, A) === A);
  T('S1b newerStopRep:新的是 null:不换(不清空)', '换成 next || old', n(A, null) === A);
  T('S1b newerStopRep:两个都是 null:null', '(同上)', n(null, null) === null);
  T('S1b newerStopRep:新的 at 更大:换', '去掉 at 比较', n(A, B) === B);
  T('S1b newerStopRep:at 一样:不换(同一次停止别的标签页盖掉了先写的那一行,报出去的不跟着变)', '换成 next || old', n(B, B2) === B);
  T('S1b newerStopRep:新的 at 更小:不换', '换成 next || old', n(B, A) === B);
});

// ───── S2:和同传对口径(--tlt)─────
section('S2', () => {
  if (!TLT) { skip('S2 和同传对口径', '没给 --tlt'); return; }
  const fs1 = readF(path.join(TLT, 'app', 'flash_sale.py')), rm = readF(path.join(TLT, 'app', 'pipeline_flash_remind.py'));
  if (!fs1 || !rm) { skip('S2 和同传对口径', '读不到 --tlt 里的 app/flash_sale.py 或 app/pipeline_flash_remind.py'); return; }
  T('S2 同传的三句正则原文还是现在这三句(_STOP_TZ、_STOP_HOW、_STOP_ID)', '同传改了口径而这里没跟着改',
    fs1.includes('_STOP_TZ = re.compile(r"[\\s\\S]*(?:Z|[+-][0-9]{2}:[0-9]{2})")\n') && fs1.includes('_STOP_HOW = re.compile(r"[a-z][a-z0-9_]{0,23}")\n') && fs1.includes('_STOP_ID = re.compile(r"[A-Za-z0-9._:-]{1,64}")\n'));
  T('S2 同传「正常收场」还是 idle、six,提醒的条件还是 by == "auto" 且 how 不在其中', '同传改了口径而这里没跟着改', rm.includes('_NORMAL_HOW = ("idle", "six")') && rm.includes('last.get("by") == "auto" and last.get("how") not in _NORMAL_HOW'));
  if (!fns) return;
  const TZ = /^[\s\S]*(?:Z|[+-][0-9]{2}:[0-9]{2})$/, HOW = /^[a-z][a-z0-9_]{0,23}$/, ID = /^[A-Za-z0-9._:-]{1,64}$/;
  let allOk = true, bad = [];
  for (const [name, sq, mark, since, want] of S1_CASES) {
    const got = fns.stopReportOf(sq, mark, since);
    if (!got) continue;
    const ok = typeof got.at === 'string' && got.at.length <= 40 && got.at === got.at.trim() && TZ.test(got.at) && !Number.isNaN(Date.parse(got.at)) && HOW.test(got.how) && (got.by === null || ID.test(got.by)) && (got.request_id === null || ID.test(got.request_id));
    if (!ok) { allOk = false; bad.push(name); }
  }
  T('S2 S1 里每个非 null 的结果,同传都认得(at 是字符串、≤40、以 Z 结尾、parse 得出;how、by、request_id 合格)', 'at 不再写成 ISO 字符串,或 how 写出不合格的字', allOk, bad);
  const want = { 'panel:面板上点停止': false, 'control + 同 at 的请求(tlt, rid)': false, 'load + 同 at 的请求(tlt, rid):刷新期间送到的同传停止': false, 'load_stored + 守门记号 did 和 at 相同:boot_guard / launcher': false,
    'load_stored + 没有记号:by 是 null': false, 'six:页面自己判断该停': false, 'idle:页面自己判断该停': false, 'load_six:去掉 load_ 前缀': false,
    'gap:页面自己判断该停': true, 'cap:页面自己判断该停': true, 'nolive:页面自己判断该停': true, 'acct:页面自己判断该停': true, 'load_beat:报成 beat / auto': true };
  for (const [name, w] of Object.entries(want)) {
    const c = S1_CASES.find(x => x[0] === name);
    const got = c ? fns.stopReportOf(c[1], c[2], c[3]) : undefined;
    T(`S2 同传会不会出「闪购助手自己停了」:${name} → ${w ? '出' : '不出'}`, w ? '去掉对应的原因,或 by 不写 auto' : '把它写成 by auto(多出条)', !!c && wouldRemind(got) === w, { got });
  }
});

// ───── S3:SNAPSHOT / getStatus / readStatus 的位置,别的停止代码没被动 ─────
const LS_LINE = '    out.last_stop = stopRep;   // 后台小改合集:页面最近一次停下是怎么停的、谁停的(没有时 null;见 stopReportOf)\n';
section('S3', () => {
  const si = src.indexOf('const SNAPSHOT = `'), se = src.indexOf('`;\n', si + 20);
  const snap = si >= 0 && se > si ? src.slice(si, se) : '';
  T('S3 取得出 SNAPSHOT 的源码,里面没有反引号', '在 SNAPSHOT 里写了反引号(会把模板字符串截断)', snap.length > 200 && !snap.slice('const SNAPSHOT = `'.length).includes('`'));
  T("S3 SNAPSHOT 里有 typeof F.stopRequest === 'function'", "把 typeof F.stopRequest === 'function' 改成 false", snap.includes("typeof F.stopRequest === 'function'"));
  T('S3 SNAPSHOT 的返回行末尾带 sq(…, lang, rs, sq };)', '去掉返回行里的 sq', /return \{ fsa: true,[^\n]*lang, rs, sq \};/.test(snap));
  T('S3 SNAPSHOT 里没有 setItem( 和 removeItem(:只读', '在 SNAPSHOT 里写页面存储', !snap.includes('setItem(') && !snap.includes('removeItem('));
  T('S3 getStatus 里有 out.last_stop = stopRep; 那一整行,恰好一处', '去掉 out.last_stop = stopRep; 那一行', cnt(src, LS_LINE) === 1, cnt(src, LS_LINE));
  const a = 'stopReportOf(raw.sq, raw.rs && raw.rs.guard, LAUNCHER_T0)', b = 'newerStopRep(stopRep, roundRep)';
  T('S3 readStatus 里各有一处 stopReportOf(raw.sq, raw.rs && raw.rs.guard, LAUNCHER_T0) 和 newerStopRep(stopRep, roundRep)', '去掉其中一处(last_stop 一直是 null)', cnt(src, a) === 1 && cnt(src, b) === 1, [cnt(src, a), cnt(src, b)]);
  const ia = src.indexOf('roundRep = newerStopRep(roundRep'), ib = src.indexOf(b), is = src.lastIndexOf('if (stale()) return;', ib);
  T('S3 newerStopRep(stopRep, roundRep) 在每页的 roundRep 累计之后、在循环后的 if (stale()) return; 之后', '把往 stopRep 里换的那一句挪到 stale 检查前面(连接断了的那一轮也会换)', ia > 0 && ib > ia && is > ia && ib - is < 80, { ia, ib, is });
  T('S3 LAUNCHER_T0 只定义一次(顶层常量)', '把 LAUNCHER_T0 挪进函数里(每次调用都变)', cnt(src, 'const LAUNCHER_T0 = Date.now();') === 1 && cnt(src, 'LAUNCHER_T0') >= 2, cnt(src, 'LAUNCHER_T0'));
  if (!bsrc) { skip('S3 停止相关的几段和 --base 逐字相同', '没给 --base'); return; }
  // 0.30.0 改名时加的:--base 是冻住的老后台,名字还是旧的;只套在 --base 切出来的那一段上,新一侧不动。以后 --base 换成 0.30.0 以后的版本时这张表可以删。
  const RENAME_TABLE = [['闪购助手那边已经当没回应', '闪购那边已经当没回应']];
  const unrename = s => s == null ? s : RENAME_TABLE.reduce((t, [o, n]) => t.split(o).join(n), s);
  const defs = [['recordLastStop', '  const recordLastStop ', '\n'], ['voidLastStop', '  const voidLastStop ', '\n'], ['settleLastStop', '  const settleLastStop ', '\n  };\n'],
    ['BOOT_GUARD', '  const BOOT_GUARD ', '`;\n'], ['STOP_MARK', '  const STOP_MARK ', '`;\n'], ['STOP_NOW', '  const STOP_NOW ', '`;\n']];
  const cut = (s, start, end) => { const i = s.indexOf(start); if (i < 0) return null; const j = s.indexOf(end, i + start.length); return j < 0 ? null : s.slice(i, j + end.length); };
  const stripComments = s => s == null ? s : s.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');   // 只去掉整行的注释(行尾注释、字符串不动):settleLastStop 里有一行整行注释改成了中性说法,只比代码
  for (const [name, start, end] of defs) {
    const sc = name === 'settleLastStop' ? stripComments : s => s, x = sc(cut(src, start, end)), y = unrename(sc(cut(bsrc, start, end)));
    T(`S3 ${name} 和 --base 逐字相同(停止本身、已停止的记录、开机守门一个字不动)`, `改了 ${name}`, !!x && !!y && x === y, { x: x && x.length, y: y && y.length });
  }
});

// ───── S6:起名框 ─────
section('S6', () => {
  const nameLine = grab(src, /const NAME_SCRIPT = [^\n]*\n/) || '';
  T('S6 NAME_SCRIPT 的默认按钮是 item 4(取消),取消按钮也是 item 4', 'NAME_SCRIPT 里 default button (item 4 of argv) 改回 (item 3 of argv)', nameLine.includes('default button (item 4 of argv) cancel button (item 4 of argv)') && !nameLine.includes('default button (item 3 of argv)'));
  const pn = grab(src, /function promptName\(\) \{[\s\S]*?\n\}\n/) || '';
  T("S6 promptName 的第 4 个参数是 tt('取消', 'Cancel')(第 3 个是 tt('添加', 'Add'))", '把第 3、4 个参数换了位置', pn.includes("tt('添加', 'Add'), tt('取消', 'Cancel')]"));
  const zh = '名称（最多 20 个字）\\n点「添加」保存，按回车键取消。';   // 源码里的写法(\\n 是两个字符)
  const en = 'Name (up to 20 characters)\\nClick Add to save. Return cancels.';
  T('S6 提示语中文整句在 launcher.mjs 里恰好出现一次', '去掉提示语末尾「点「添加」保存，按回车键取消。」', cnt(src, zh) === 1, cnt(src, zh));
  T('S6 提示语英文整句在 launcher.mjs 里恰好出现一次', '去掉提示语英文末尾「Click Add to save. Return cancels.」', cnt(src, en) === 1, cnt(src, en));
  // 这几个框和通知里的句子逐字钉住(带 ${…} 的照源码原样写)
  for (const [what, s] of [
    ['无法确认已打开的窗口 整框', 'noteBox(tt(\'无法确认已打开的窗口\', \'Couldn’t confirm which windows are open\'), tt(\'未做任何更改。30 秒后再次打开闪购助手。\', \'Nothing was changed. Open Flash Sale Helper again in 30 seconds.\'))'],
    ['无可用操作 整框', 'noteBox(tt(\'无可用操作\', \'Nothing to open or close\'), tt(\'没有可打开的账号，也没有可关闭的窗口。\', \'There’s no account to open and no window to close.\'))'],
    ['账号已打开(认不出名字)正文', 'tt(\'切换账号：在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\\n窗口已关闭时，先点程序坞中的图标。\', \'To switch, press ⌘Q in the dedicated Chrome, then open Flash Sale Helper again after about 15 seconds.\\nIf its windows are closed, click its Dock icon first.\')'],
    ['选账号框 关闭窗口那一行', 'tt(\'关闭窗口…\', \'Close window…\')'],
    ['选要关的窗口 每一行', 'tt(`窗口 ${a.pair}${a.pair === 1 ? \'（由 LiveCueDesk 控制）\' : \'\'}：${nm}`, `Window ${a.pair}${a.pair === 1 ? \' (controlled by LiveCueDesk)\' : \'\'}: ${nm}`)'],
    ['旧账号的默认名', 'tt(\'账号 1\', \'Account 1\')'],
    ['选要关的窗口 标题', 'tt(\'选择要关闭的窗口\', \'Choose a window to close\'), tt(\'30 秒后自动取消。\', \'Cancels automatically after 30 seconds.\')'],
    ['关闭窗口 N 标题', 'tt(`关闭窗口 ${a.pair}？`, `Close window ${a.pair}?`)'],
    ['关闭窗口 N 正文 中文', '`窗口 ${a.pair}（${nm}）的商品后台和闪购将一同关闭。\\n直播中请勿关闭。`'],
    ['关闭窗口 N 正文 英文', '`LIVE Manager and Flash Sale in window ${a.pair} (“${nm}”) will close too.\\nDon’t close it while you’re live.`'],
    ['选账号 标题', 'tt(\'选择账号\', \'Choose an account\')'],
    ['账号已打开 标题', 'tt(\'账号已打开\', \'Account open\')'],
    ['账号已打开 正文 中文', '`当前账号为「${n}」。切换时，在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\\n窗口已关闭时，先点程序坞中的图标。`'],
    ['账号已打开 正文 英文', '`The current account is “${n}”. To switch, press ⌘Q in the dedicated Chrome, then open Flash Sale Helper again after about 15 seconds.\\nIf its windows are closed, click its Dock icon first.`'],
    ['在窗口 N 中打开账号 / 已打开 2 个窗口 标题', 'pair ? tt(`在窗口 ${pair} 中打开账号`, `Open an account in window ${pair}`) : tt(\'已打开 2 个窗口\', \'2 windows open\')'],
    ['在窗口 N 中打开账号 正文', 'tt(\'直播中请勿打开。\\n30 秒后自动取消。\', \'Don’t open one while you’re live.\\nCancels automatically after 30 seconds.\')'],
    ['已打开 2 个窗口 正文', 'tt(\'最多 2 个。打开其他账号前需关闭一个窗口。\\n30 秒后自动取消。\', \'The limit is 2. Close a window to open another account.\\nCancels automatically after 30 seconds.\')'],
    ['通知 未选择账号', 'notify(\'未选择账号\\n闪购助手未打开。\', \'No account selected\\nFlash Sale Helper wasn’t opened.\')'],
    ['通知 账号已在窗口 1 中打开', 'notify(\'账号已在窗口 1 中打开\\n无需重复打开或退出窗口。\', \'Account already open in window 1\\nYou don’t need to open it again or quit a window.\')'],
    ['通知 未打开窗口 2', 'notify(\'未打开窗口 2\\n无法确认账号是否已在窗口 1 中打开。30 秒后重试。\', \'Window 2 wasn’t opened\\nCouldn’t confirm whether the account is open in window 1. Try again in 30 seconds.\')'],
    ['通知 账号已在窗口 2 中打开', 'notify(\'账号已在窗口 2 中打开\\n在窗口 2 的闪购面板中开始或停止，无需退出窗口。\', \'Account already open in window 2\\nUse Start and Stop on the panel in window 2. You don’t need to quit a window.\')'],
    ['通知 账号未打开', 'notify(\'账号未打开\\n请勿退出直播中的窗口。\\n无法确认账号是否已在窗口 2 中打开，30 秒后重试。\', \'Account wasn’t opened\\nDon’t quit the window that’s live.\\nCouldn’t confirm whether the account is open in window 2. Try again in 30 seconds.\')'],
    ['通知 窗口 PAIR 已打开其他账号', 'notify(`窗口 ${PAIR} 已打开其他账号\\n此账号未打开。再次打开闪购助手，选择「关闭窗口…」。`, `Window ${PAIR} has another account open\\nThis account wasn’t opened. Open Flash Sale Helper again and choose “Close window…”.`)'],
    ['通知 其他账号正在使用', 'notify(\'其他账号正在使用\\n在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\\n窗口已关闭时，先点程序坞中的图标。\', \'Another account is open\\nTo switch, press ⌘Q in the dedicated Chrome, then open Flash Sale Helper again after about 15 seconds.\\nIf its windows are closed, click its Dock icon first.\')'],
    ['通知 窗口 a.pair 已关闭', 'notify(`窗口 ${a.pair} 已关闭\\n该窗口的闪购将随之退出。`, `Window ${a.pair} closed\\nIts Flash Sale will quit too.`)'],
    ['通知 窗口 a.pair 可能已关闭', 'notify(`窗口 ${a.pair} 可能已关闭\\n未做任何更改。`, `Window ${a.pair} may already be closed\\nNothing was changed.`)'],
    ['通知 无法关闭窗口 a.pair', 'notify(`无法关闭窗口 ${a.pair}\\n未做任何更改，稍后重试。`, `Couldn’t close window ${a.pair}\\nNothing was changed. Try again in a moment.`)'],
    ['通知 窗口 a.pair 仍未关闭', 'notify(`窗口 ${a.pair} 仍未关闭\\n检查该窗口中是否有待处理的确认框。`, `Window ${a.pair} is still open\\nCheck that window for an open confirmation.`)'],
    ['通知 窗口 pair 正在打开', 'notify(`窗口 ${pair} 正在打开\\n尚未就绪。`, `Window ${pair} is opening\\nNot ready yet.`)'],
    ['通知 窗口 pair 打开失败', 'notify(`窗口 ${pair} 打开失败\\n原因见运行日志，位置见使用说明「遇到问题」。`, `Couldn’t open window ${pair}\\nSee the run log. Its location is in the guide under Troubleshooting.`)'],
    ['通知 LiveCueDesk 无法控制闪购', 'notify(\'LiveCueDesk 无法控制闪购\\n在闪购面板中开始或停止，连接后自动恢复。\', \'LiveCueDesk can’t control Flash Sale\\nUse Start and Stop on the Flash Sale panel. The connection will resume automatically.\')'],
    ['通知 闪购助手正在打开', 'notify(\'闪购助手正在打开\\n无需重复打开。\\nLiveCueDesk 无法控制时，在闪购面板中操作，恢复步骤见使用说明「遇到问题」。\', \'Flash Sale Helper is opening\\nYou don’t need to open it again.\\nIf LiveCueDesk can’t control it, use the Flash Sale panel. Recovery steps are in the guide under Troubleshooting.\')'],
    ['通知 LiveCueDesk 无法控制窗口 2', 'notify(\'LiveCueDesk 无法控制窗口 2\\n在此窗口的闪购面板中开始或停止。\\n弹窗（如 Failed）需手动处理。\', \'LiveCueDesk can’t control window 2\\nUse Start and Stop on this window’s panel.\\nHandle pop-ups (such as Failed) yourself.\')'],
    ['通知 无法打开启动页', 'notify(\'无法打开启动页\\n在专用 Chrome 中打开 Partner Center。\', \'Couldn’t open the start page\\nOpen Partner Center in the dedicated Chrome.\')'],
    ['通知 NO_PORT_SAY', 'const NO_PORT_SAY = \'无法连接专用 Chrome\\n在专用 Chrome 中按 ⌘Q 退出，约 15 秒后再打开闪购助手。\\n窗口已关闭时，先点程序坞中的图标。\';'],
    ['通知 NO_PORT_EN', 'const NO_PORT_EN = \'Couldn’t connect to the dedicated Chrome\\nPress ⌘Q in the dedicated Chrome, then open Flash Sale Helper again after about 15 seconds.\\nIf its windows are closed, click its Dock icon first.\';'],
    ['通知 ALL_CLOSED_SAY', 'const ALL_CLOSED_SAY = \'闪购助手仍在后台运行\\n点程序坞中的专用 Chrome 图标继续使用。\\n在专用 Chrome 中按 ⌘Q 退出。\';'],
    ['通知 ALL_CLOSED_EN', 'const ALL_CLOSED_EN = \'Flash Sale Helper is still running\\nClick the dedicated Chrome in the Dock to continue.\\nPress ⌘Q in it to quit.\';'],
    ['启动失败的通知 无法打开闪购助手', 'errorWith(`找不到脚本文件:${SCRIPT_FILE}`, \'无法打开闪购助手\\n程序文件不完整。重新下载 LiveCueDesk。\', \'Couldn’t open Flash Sale Helper\\nApp files are incomplete. Download LiveCueDesk again.\')'],
    ['启动失败的通知 未找到 Google Chrome', 'errorWith(\'没有找到 Google Chrome(应在 /Applications/Google Chrome.app)\', \'未找到 Google Chrome\\n将 Google Chrome 安装到「应用程序」文件夹后重试。\', \'Google Chrome not found\\nInstall Google Chrome in the Applications folder, then try again.\')'],
    ['启动失败的通知 专用 Chrome 启动失败', 'errorWith(\'Chrome 没有启动成功\', \'专用 Chrome 启动失败\\n再次打开闪购助手重试。\', \'The dedicated Chrome didn’t start\\nOpen Flash Sale Helper again to retry.\')'],
    ['启动失败的通知 兜底 errorSay', 'const errorSay = e => (e && typeof e.say === \'string\' ? e.say : \'无法打开闪购助手\\n原因见运行日志，位置见使用说明「遇到问题」。\');'],
    ['启动失败的通知 兜底 errorEn =', 'const errorEn = e => (e && typeof e.en === \'string\' ? e.en : \'Couldn’t open Flash Sale Helper\\nSee the run log. Its location is in the guide under Troubleshooting.\');'],
  ]) T(`S6 ${what}:整句在 launcher.mjs 里恰好出现一次`, '改了这句的字', cnt(src, s) === 1, cnt(src, s));
  T('S6 CONFIRM_SCRIPT 的默认按钮还是 item 4(取消),没被这一轮碰', '改了确认框', cnt(src, 'default button (item 4 of argv) cancel button (item 4 of argv) giving up after 60') === 1);
});

// ───── S7:last-stop 写完 fsync ─────
section('S7', () => {
  const sl = grab(src, /function saveLastStop\(r\) \{[\s\S]*?\n\}\n/) || '';
  const w = "fs.writeSync(fd, JSON.stringify({ at: r.at, source: r.source }) + '\\n'); fs.fsyncSync(fd);";
  T('S7 saveLastStop 里写完立刻 fsync(fs.writeSync(…); fs.fsyncSync(fd);)', '去掉 fs.fsyncSync(fd);', sl.includes(w), sl.length);
  T('S7 fsyncSync 在 renameSync(tmp, LAST_STOP_FILE) 前面', '把 fsync 挪到改名后面', sl.includes('fsyncSync(fd)') && sl.indexOf('fsyncSync(fd)') < sl.indexOf('renameSync(tmp, LAST_STOP_FILE)'));
  T('S7 fsync 在 try { … } finally { fs.closeSync(fd); } 里面(抛错落到外层 catch,删临时文件、记「已停止的记录没能存盘」)', '把 fsync 挪到 closeSync 后面(抛错时不关 fd)', /try \{ fs\.writeSync\([^\n]*fs\.fsyncSync\(fd\); \} finally \{ fs\.closeSync\(fd\); \}/.test(sl) && sl.includes('已停止的记录没能存盘'));
});

// ───── S8:守门补登记 ─────
section('S8', () => {
  const line = 'if (rd && (!(rd.script && rd.page && rd.guide) || (guard.on && !rd.guard && !rd.guardSent))) await prepare(sessionId);';
  T('S8 3 秒补做那一行:脚本、页面、引导卡片没做完,或守门在岗而守门还没登记上、也没发出去,就再 prepare 一次(恰好一处)', '把这一行改回原样(只看 script、page、guide 三项)', cnt(src, line) === 1, cnt(src, line));
});

// ───── S9:T4 点 EN 后马上点回中文 ─────
section('S9', () => {
  T('S9 卡片按钮的 onclick:用 code === (langAsk || L) 判断(恰好一处),没有 code === L 的那一版', '把 code === (langAsk || L) 改回 code === L', cnt(src, 'if (!e.isTrusted || code === (langAsk || L)) return;') === 1 && cnt(src, 'if (!e.isTrusted || code === L) return;') === 0);
});

// ───── S10:B2 上一个后台等不到 ─────
section('S10', () => {
  const cleanup = "const cleanup = () => { try { if (Number(fs.readFileSync(PIDFILE, 'utf8')) === process.pid) { if (oldPid && pidAlive(oldPid)) fs.writeFileSync(PIDFILE, String(oldPid)); else fs.unlinkSync(PIDFILE); } } catch {} };";
  T('S10 cleanup 那一整行恰好一处(等旧的那 10 秒里被结束,把 pid 文件还给还活着的旧的;平时是删文件)', '去掉 if (oldPid && pidAlive(oldPid)) fs.writeFileSync(PIDFILE, String(oldPid)); else ', cnt(src, cleanup) === 1, cnt(src, cleanup));
  T('S10 恰好一处 waitUntil(() => !isLauncher(oldPid), 10000)', '把 10000 改成 0(没等就放弃)', cnt(src, 'waitUntil(() => !isLauncher(oldPid), 10000)') === 1);
  T('S10 恰好一处 if (up) { log(', '把 if (up) { 改成 if (false) {(旧的还回话也通知、退出 1)', cnt(src, 'if (up) { log(') === 1);
  T('S10 oldPid = pid; 只出现一次,在 PAIR === 2 那一行后面、写 pid 文件前面', '去掉 oldPid = pid;(B2 不生效)', (() => { const i = src.indexOf('if (PAIR === 2 && pidAlive(pid)) {'), j = src.indexOf('oldPid = pid;'), w = src.indexOf('fs.writeFileSync(PIDFILE, String(process.pid));'); return cnt(src, 'oldPid = pid;') === 1 && i > 0 && j > i && w > j; })());
  const i0 = src.indexOf('if (oldPid && !isLauncher(oldPid)) oldPid = 0;'), i1 = src.indexOf('keepAwake();', i0);   // B2 裁定以后:这一段到 keepAwake() 为止(通知以后不再退出,往下走)
  const region = i0 >= 0 && i1 > i0 ? src.slice(i0, i1) : '';
  T('S10 B2 的通知原文里没有「重启」「restart」,先说「无需重复打开」,恢复步骤指到使用说明', '把通知改回叫人重启电脑、或改回先说原因再说怎么办(横幅会截断)', region.length > 300 && !/重启|restart/i.test(region) && region.includes("notify('闪购助手正在打开\\n无需重复打开。\\nLiveCueDesk 无法控制时，在闪购面板中操作，恢复步骤见使用说明「遇到问题」。'"), region.length);
  const gz = readF(path.join(REPO, 'docs', 'flash-sale-guide.zh-CN.md')) || '', ge = readF(path.join(REPO, 'docs', 'flash-sale-guide.md')) || '';
  const z8 = gz.slice(gz.indexOf('## 8. '), gz.indexOf('## 9. ')), e8 = ge.slice(ge.indexOf('## 8. '), ge.indexOf('## 9. '));
  T('S10 通知指的恢复步骤在使用说明第 8 节(中英):进程号在运行日志哪一行、「活动监视器」、名为 node、✕、「强制退出」;运行日志那一行带进程号;不叫人重启', '去掉使用说明里的步骤(通知指的地方没有内容)', region.includes('log(`上一个闪购(进程号 ${old})没有退出、也不回话:不等了,接手往下走`)') && ['上一个闪购(进程号', '活动监视器', 'node', '✕', '强制退出'].every(w => z8.includes(w)) && ['上一个闪购(进程号', 'Activity Monitor', 'node', '✕', 'Force Quit'].every(w => e8.includes(w)) && !/重启/.test(z8), [z8.length, e8.length]);
  T('S10 只有旧的回话才还 pid 文件:整句 if (up) { try { fs.writeFileSync(PIDFILE, String(old)); } catch {} } 恰好一处(region 里),在 if (up) { log( 前面', '去掉 if (up) 的条件(卡死的也还 pid 文件)(SF33)', (() => { const w = 'if (up) { try { fs.writeFileSync(PIDFILE, String(old)); } catch {} }', a = region.indexOf(w), b = region.indexOf('if (up) { log('); return cnt(region, 'fs.writeFileSync(PIDFILE, String(old))') === 1 && cnt(region, w) === 1 && a > 0 && b > a; })());
  T('S10 这一段里 process.exit(0) 恰好一处、没有 process.exit(1):不回话也不退出,接手往下走', '通知后面又加回 await sleep(500); process.exit(1);(SF34)', region.length > 0 && cnt(region, 'process.exit(0)') === 1 && !region.includes('process.exit(1)'));
  T('S10 B2 这一段里没有 keepAwake、没有 .kill(、没有 process.kill(:不对旧的发任何信号', '往 B2 里加杀进程', region.length > 0 && !/keepAwake|\.kill\(/.test(region));
});

// ───── S11:B3 接口端口被占 ─────
section('S11', () => {
  const a = src.indexOf('function startStatusServer('), b = src.indexOf('\n  return srv;\n}', a);
  const body = a >= 0 && b > a ? src.slice(a, b) : '';
  T('S11 恰好一处 const PORT_BUSY_MS = ', '去掉常量', cnt(src, 'const PORT_BUSY_MS = ') === 1);
  T("S11 startStatusServer 里有 if (busy) { relisten(); return; }(重试中什么错误码都接着试)", '改成 if (busy) { return; }(重试链断了)', body.includes('if (busy) { relisten(); return; }'));
  T('S11 startStatusServer 里到点先问口:有 if (await helperOnPort())', '把它改成 if (false)', body.includes('if (await helperOnPort())'));
  T('S11 startStatusServer 里有 process.exit(0),没有 process.exit(1)(口被别的程序占着时不退出)', '到点一律 process.exit(1)', body.includes('process.exit(0)') && !body.includes('process.exit(1)'));
  T('S11 到点用自己的定时器(giveUpT),不靠下一次出错;listening 时清掉 retryT、giveUpT', '去掉 clearTimeout(giveUpT)', body.includes('giveUpT = setTimeout(') && body.includes('clearTimeout(retryT); clearTimeout(giveUpT);'));
  T('S11 listening 回调:重试开起来以后 listenFailed 放回 false、换新密钥(tryToken(true))', '去掉 if (!tryToken(true)) { … }', (() => { const i = body.indexOf("srv.on('listening'"); const seg = i >= 0 ? body.slice(i) : ''; return seg.includes('busy = false; listenFailed = false;') && seg.includes('if (!tryToken(true))'); })());   // 只在 listening 回调那一段里找:函数开头也有同一句,整个函数里 includes 找不出去掉 listening 里那一句的坏法
  T('S11 第一次出错那几行照旧:先记「中控接口没开起来」、listenFailed = true、EADDRINUSE 还原密钥,然后才 if (srv.listening) return;', '去掉第一次出错时还原密钥那句', (() => { const i = body.indexOf("log(`中控接口没开起来"), j = body.indexOf("if (e.code === 'EADDRINUSE' && previous)"), k = body.indexOf('if (srv.listening) return;', j); return i > 0 && j > i && k > j; })());
  T('S11 helperOnPort 末尾有 && !srv.listening(问到的是自己就不算)', '去掉 && !srv.listening', body.includes('return yes && !srv.listening;'));
  const z = body.indexOf("const zh = '开始、停止请在页面面板上点"), z2 = body.indexOf('log(zh + `(接口端口 ${STATUS_PORT} 被占着)`);', z), z3 = body.indexOf('}, PORT_BUSY_MS);', z2);
  const text = z >= 0 && z2 > z && z3 > z2 ? body.slice(z, z3) : '';   // 日志那句和通知都在这一段里
  T('S11 B3 日志原句(「LiveCueDesk 现在管不到闪购」)和通知(「LiveCueDesk 无法控制闪购」)里没有「关掉」「退出它」「脚本还在运行」「重启」', '把通知改成叫主播关掉占着端口的程序', text.length > 100 && text.includes('LiveCueDesk 现在管不到闪购') && text.includes("notify('LiveCueDesk 无法控制闪购\\n在闪购面板中开始或停止，连接后自动恢复。'") && !/关掉|退出它|脚本还在运行|重启|restart/i.test(text), text.length);
  T('S11 startStatusServer 里没有 spawn( 和 .kill(:B3 不对任何进程发信号', '往 B3 里加杀进程', body.length > 0 && !/spawn\(|\.kill\(/.test(body));
});

// ───── S13:接手以后旧的自查(B2 裁定以后加的)─────
section('S13', () => {
  const guard = 'if (gap <= 5000 && statusSrv.listening) return;', decl = 'const statusSrv = startStatusServer(withPairHint(', rd = 'setInterval(readStatus, 2000);';
  T('S13 恰好一处 if (gap <= 5000 && statusSrv.listening) return;', '把它改成 if (true) return;(醒来不看 pid 文件)或去掉(好的也被挤走)(SF31、SF32)', cnt(src, guard) === 1, cnt(src, guard));
  T('S13 恰好一处 const statusSrv = startStatusServer(withPairHint(', '去掉 const statusSrv = (自查拿不到状态口的句柄)', cnt(src, decl) === 1, cnt(src, decl));
  const g = src.indexOf(guard), a = src.lastIndexOf('setInterval(() => {', g), b = src.indexOf(rd, g);
  const seg = a >= 0 && g > a && b > g ? src.slice(a, b) : '';
  T('S13 自查那个 setInterval(() => { 在 setInterval(readStatus, 2000); 前面,中间有 isLauncher(owner)、process.exit(0),没有 writeFileSync、unlinkSync、.kill(、notify(', '自查里加了写 pid 文件、发通知或杀进程(SF35 把 isLauncher 改成 false 也会红在 PT P11)', seg.length > 100 && seg.includes('isLauncher(owner)') && seg.includes('process.exit(0)') && !/writeFileSync|unlinkSync|\.kill\(|notify\(/.test(seg), seg.length);
  T('S13 setInterval(readStatus, 2000); 还是恰好一处', '改了读状态的定时器', cnt(src, rd) === 1, cnt(src, rd));
});

// ───── S12:多开没被碰 ─────
section('S12', () => {
  if (!bsrc) { skip('S12 多开相关的名字出现的次数和 --base 一样', '没给 --base'); return; }
  for (const name of ['PAIRS_READY', 'pair2-gate-ready', 'otherPairsLauncher', 'wrongPairChrome', 'probeOtherPair', 'frontDoorMulti']) {
    T(`S12 ${name} 出现的次数和 --base 一样`, `动了 ${name} 相关的代码`, cnt(src, name) === cnt(bsrc, name), [cnt(src, name), cnt(bsrc, name)]);
  }
  const lineOf = s => { const i = s.indexOf('if (PAIR === 2 && pidAlive(pid)) {'); if (i < 0) return null; const j = s.indexOf('\n', i); return s.slice(i, j); };
  T('S12 第 2 对「20 秒后还活着就退出 1、不接手 pid 文件」那一整行和 --base 逐字相同', '改了第 2 对那一行', !!lineOf(src) && lineOf(src) === lineOf(bsrc));
  T('S12 标记文件 pair2-gate-ready 的建立:launcher.mjs 里没有任何一处 writeFileSync(… pair2-gate-ready …)', '在 launcher 里建总开关文件', !/(writeFileSync|openSync|mkdirSync|symlinkSync)\([^\n]*pair2-gate-ready/.test(src));
});

// ───── 小结 ─────
const fail = results.filter(r => !r.ok);
console.log(`\n${results.length - fail.length}/${results.length} 通过,${fail.length} 失败,${skipped.length} 跳过(跳过不算过)${fail.length ? ':\n  ' + fail.map(f => `[${f.group}] ${f.name}`).join('\n  ') : ''}`);
if (skipped.length) console.log('跳过的:\n  ' + skipped.map(s => `[${s.group}] ${s.name} -- ${s.why}`).join('\n  '));
process.exit(fail.length ? 1 : 0);
