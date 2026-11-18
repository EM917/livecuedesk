#!/usr/bin/env python3
"""推送前扫真名：git pre-push 钩子的本体。

为什么有它：仓库是公开的，推上去就删不干净（提交历史、PR 页面、别人的 fork 都留着）。真实的
主播账号名、品牌名、店铺名不进仓库，测试样例一律虚构。以前靠推之前手动扫一遍，漏一次就公开了。

名单不在仓库里。每台电脑自己放一份，用环境变量 TLT_REALNAMES 指它的路径：每行一个，空行和
`#` 开头的行忽略，不分大小写、按子串匹配。词内部的分隔符（连字符、下划线、点、空格）彼此通用，
也可以省掉：名单里写 aaa-bbb，aaa_bbb、aaa.bbb、aaa bbb、AaaBbb 都算命中（代码里的标识符、
文件名多用下划线，只写连字符和空格两种写法会漏）。

往哪推决定松紧：
  * 往公开仓库（远端地址是 EM917/tiktok-live-translator，不含 -private）推：没设 TLT_REALNAMES、
    名单不存在或是空的，一律拒绝（退出码 3）；脚本、Python、名单任何一样找不到也拒绝，不因为
    环境坏了就放行。唯一的逃生口是在那一条命令前写 TLT_REALNAMES_SKIP=I-KNOW（只管这一次），
    而且必须在真终端里（/dev/tty 打得开且是终端）当场敲确认词 live-translator 才放行；不是终端
    （代理、脚本、CI 跑的）一律无效。
  * 往公开仓库只删远端分支 / 标签（本地提交全是 0）：没有新内容要查，不需要名单，直接放行；
    同一次推送里只要还有别的新内容，照旧要名单。
  * 往别的远端（比如私有备份仓库）推：不扫，只提醒一句，照常放行。

扫这次要推、远端还没有的每个提交：
  * 提交说明；
  * diff 里新增的行（删掉的行不扫：删真名正是要做的事）。合并提交只看合并时自己写的那部分
    （git 的 --cc），从别的分支带进来的不重扫：那些提交要么已经在远端，要么也在这次要推的提交里；
  * 新加、改名、复制出来的文件路径；
  * 推附注标签时，标签说明。
命中时只打印「第几个提交（短号）、哪个文件、命中几处」，退出码 1，git 就不推；命中的词本身一个
字也不打印，路径里带着名单里的词的，那一段换成 <*>。名单本身绝不打印。
扫的时候出错（git 读不出提交等）退出码 2，也不推：这是挡真名的闸，宁可多挡一次。

装法：python3 tools/prepush_realnames.py --install（把钩子装进当前仓库的 .git/hooks/pre-push，
脚本拷到仓库外）。误报怎么办见 docs/prepush-realnames.md。不经 git、手动扫一段提交：

    TLT_REALNAMES=/path/to/names.txt python3 tools/prepush_realnames.py --range origin/main..HEAD

Public-repo pushes now require a real-names list; see docs/prepush-realnames.md.

只用标准库，也不 import 本仓库的东西：装好的钩子用的是拷到仓库外的那一份，推哪个分支都一样跑。
"""
import argparse
import os
import re
import subprocess
import sys
from functools import lru_cache

ENV_VAR = "TLT_REALNAMES"
# 逃生口：只有值正好是这一串才生效，要人手敲在那一条 git push 前面，不要 export 进环境
SKIP_VAR = "TLT_REALNAMES_SKIP"
SKIP_VALUE = "I-KNOW"
# 逃生口还要在真终端里当场敲这个确认词（仓库名的后半段）；代理、脚本、CI 没有终端，敲不了
CONFIRM_WORD = "live-translator"
TTY_PATH = "/dev/tty"
# 钩子和脚本的家（名单也默认在这里）；TLT_DEV_DIR 只给测试和特殊布局用
DEV_DIR_VAR = "TLT_DEV_DIR"
HOOK_MARKER = "# tlt-prepush-realnames-hook v2"
# 公开仓库的远端地址：https://github.com/EM917/tiktok-live-translator(.git) 或 git@github.com:EM917/...；
# -private 备份仓库不匹配（后面不允许再接字符）
PUBLIC_REMOTE = re.compile(r"[:/]em917/tiktok-live-translator(\.git)?/?$", re.IGNORECASE)
# 名单里一个词内部的这几种分隔符（连着几个也算一处）彼此通用、也可以没有；词两头的不算
SEPARATORS = "-_. "
_SEP_RUN = re.compile(r"[-_. ]+")
ZERO = re.compile(r"^0+$")
# 普通 diff 是 @@ -a,b +c,d @@；合并提交的 --cc 是 @@@ -a,b -c,d +e,f @@@（@ 比父提交数多一个）
HUNK = re.compile(r"^(@{2,}) (.*?) @{2,}")
# 比这还短的条目不用：一个字母会命中几乎每一行
MIN_NAME_LEN = 2
_C_ESCAPES = {"a": 7, "b": 8, "t": 9, "n": 10, "v": 11, "f": 12, "r": 13, '"': 34, "\\": 92}


def harden_stdio():
    """Windows 上输出被重定向时默认是 ANSI 代码页 + strict，中文一行就崩（同 app/stdio.py；
    这里不 import 它，理由见文件头）。只把出错策略换成 replace。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            if stream is not None and getattr(stream, "errors", "") == "strict":
                stream.reconfigure(errors="replace")
        except (AttributeError, ValueError, OSError):
            pass


def say(msg=""):
    print(msg, file=sys.stderr)


# ---- 名单与匹配 --------------------------------------------------------------------------------

@lru_cache(maxsize=None)
def _pattern(name):
    """名单里一个词的匹配式：词内部每处分隔符换成「这几种分隔符，几个都行，或者没有」；
    两头的分隔符不算（.abc、abc_ 和 abc 一样）。"""
    parts = [p for p in _SEP_RUN.split(name) if p]
    if not parts:
        return re.compile(r"(?!)")                       # 只有分隔符的条目什么也不匹配
    return re.compile(r"[-_. ]*".join(re.escape(p) for p in parts))


def _bare_len(name):
    return len(_SEP_RUN.sub("", name))


def load_names(path):
    """读名单：去掉空行、注释行和太短的条目，统一 casefold。只差在分隔符上的几种写法（aaa-bbb、
    aaa bbb、.aaa_bbb）匹配起来一样，只留名单里先出现的那条；条目本身照名单原样（打码按它算，
    对得上名单里的那一行）。文件不在返回 None。"""
    try:
        with open(path, encoding="utf-8-sig", errors="replace") as fh:
            lines = fh.read().splitlines()
    except OSError:
        return None
    names, seen = [], set()
    for line in lines:
        name = line.strip().casefold()
        if name.startswith("#") or len(name.strip(SEPARATORS)) < MIN_NAME_LEN:
            continue
        key = _pattern(name).pattern
        if key not in seen:
            seen.add(key)
            names.append(name)
    return names


def find_names(text, names):
    """text 里出现了名单里的哪些词，不重复。不分大小写；词内部的分隔符彼此通用、也可以没有。

    同一处只算一个词：长的先认，落在已认出的长词里面的短词（比如名单里既有 aaabbb、又有
    aaa-bbb 或 aaa）不另算一处。"""
    folded = (text or "").casefold()
    claimed, found = [], []
    for name in sorted(names, key=_bare_len, reverse=True):
        spans = [m.span() for m in _pattern(name).finditer(folded)]
        fresh = [s for s in spans if not any(a <= s[0] and s[1] <= b for a, b in claimed)]
        if fresh:
            found.append(name)
            claimed.extend(fresh)
    return found


def _fold_map(text):
    """text 逐字 casefold，返回 (折叠后的文本, 折叠后每个字符对应原文第几个字)。ß 这类字母折叠后会
    变长（ß→ss），不能直接拿折叠后的位置去原文里切。"""
    chars, back = [], []
    for i, ch in enumerate(text):
        folded = ch.casefold()
        chars.append(folded)
        back.extend([i] * len(folded))
    return "".join(chars), back


def mask_text(text, names):
    """把 text 里名单中的词换成 <*>，用来打印路径（连首字母和长度都不留）。位置在折叠后的文本里
    找（和 find_names 一致），再对回原文那一段；长的先认，免得短词把长词拆开。"""
    text = text or ""
    folded, back = _fold_map(text)
    claimed = []
    for name in sorted(names, key=_bare_len, reverse=True):
        for m in _pattern(name).finditer(folded):
            a, b = m.span()
            if b > a and not any(x <= a and b <= y for x, y in claimed):
                claimed.append((a, b))
    spans = sorted((back[a], back[b - 1] + 1) for a, b in claimed)
    out, pos = [], 0
    for a, b in spans:
        if b <= pos:
            continue
        out.append(text[pos:max(a, pos)])
        out.append("<*>")
        pos = b
    out.append(text[pos:])
    return "".join(out)


# ---- 读 git -----------------------------------------------------------------------------------

class ScanError(Exception):
    pass


def git(args, cwd=None):
    """跑一条 git，返回 stdout（utf-8 解码）。失败抛 ScanError。"""
    cmd = ["git", "-c", "core.quotepath=false", "-c", "i18n.logOutputEncoding=utf-8"] + list(args)
    try:
        res = subprocess.run(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    except OSError as exc:
        raise ScanError("跑不了 git：{}".format(exc)) from exc
    if res.returncode != 0:
        err = res.stderr.decode("utf-8", "replace").strip().splitlines()
        raise ScanError("git {} 失败：{}".format(args[0], err[-1] if err else res.returncode))
    return res.stdout.decode("utf-8", "replace")


def _commit_exists(sha, cwd=None):
    try:
        git(["cat-file", "-e", sha + "^{commit}"], cwd=cwd)
        return True
    except ScanError:
        return False


def _public_remote_names(cwd=None):
    """本机配置的远端里，抓取地址和推送地址都是公开仓库的那些名字。取不到地址的不算（宁严勿松：
    少排除一些，多扫一些）。"""
    names = []
    for remote in git(["remote"], cwd=cwd).split():
        try:
            urls = [git(["remote", "get-url", "--all"] + flag + [remote], cwd=cwd).split()
                    for flag in ([], ["--push"])]
        except ScanError:
            continue
        flat = [u for group in urls for u in group]
        if flat and all(PUBLIC_REMOTE.search(u) for u in flat):
            names.append(remote)
    return names


def commits_to_push(local_sha, remote_sha, remote, cwd=None):
    """一条 ref 更新要推上去、远端还没有的提交。删分支返回空。

    远端这条分支原来的提交、以及本机知道的「公开仓库」的远端分支上的提交都不算：rebase 到新 main
    上再强推时，main 上那些提交早就公开了，不该再挡一次。私有备份等别的远端的分支不算已公开：
    先推到私有备份、再推公开仓库，那些提交照样要扫。（remote 参数留着给调用方，不影响结果：
    不管推送时给的是远端名还是一个地址，排除的都只是公开远端。）"""
    if ZERO.match(local_sha):
        return []
    spec = [local_sha]
    if not ZERO.match(remote_sha) and _commit_exists(remote_sha, cwd):
        spec.append("^" + remote_sha)
    public = _public_remote_names(cwd)
    if public:
        spec.append("--not")
        spec += ["--glob=refs/remotes/{}/*".format(n) for n in public]
    return git(["rev-list"] + spec, cwd=cwd).split()


def _unquote(raw):
    """去掉 git 给特殊路径加的 C 风格引号（core.quotepath=false 时只有引号、反斜杠、控制字符才加）。"""
    raw = raw.rstrip("\t")
    if len(raw) < 2 or raw[0] != '"' or raw[-1] != '"':
        return raw
    body, out, i = raw[1:-1], bytearray(), 0
    while i < len(body):
        ch = body[i]
        if ch == "\\" and i + 1 < len(body):
            nxt = body[i + 1]
            if nxt in _C_ESCAPES:
                out.append(_C_ESCAPES[nxt])
                i += 2
                continue
            if re.match(r"[0-7]{3}", body[i + 1:i + 4]):
                out.append(int(body[i + 1:i + 4], 8))
                i += 4
                continue
        out += ch.encode("utf-8")
        i += 1
    return out.decode("utf-8", "replace")


def scan_patch(patch, names):
    """扫 `git diff-tree -p -U0 --cc` 的输出里新增的行。返回 [(路径, 新文件里的行号, 词)]。

    合并提交（--cc）每行前面有几列 + / - / 空格，一列一个父提交：只有每列都是 + 的才是合并时
    新写的；有一列是空格的是从某一边带过来的，那一边自己的提交已经扫过（或已在远端）。"""
    hits = []
    path, parents, new_line, in_header = "", 1, 0, False
    for line in patch.splitlines():
        if line.startswith(("diff --git ", "diff --cc ", "diff --combined ")):
            in_header = True
            continue
        m = HUNK.match(line)
        if m:
            parents = len(m.group(1)) - 1
            new_line = int(m.group(2).split()[-1].lstrip("+").split(",")[0] or 0)
            in_header = False
            continue
        if in_header:
            if line.startswith("+++ "):
                target = _unquote(line[4:])
                path = target[2:] if target.startswith("b/") else target
            continue
        if line.startswith("\\"):                       # \ No newline at end of file
            continue
        prefix, body = line[:parents], line[parents:]
        if "-" in prefix:
            continue                                     # 新文件里没有这一行
        if prefix and set(prefix) == {"+"}:
            hits.extend((path, new_line, n) for n in find_names(body, names))
        new_line += 1
    return hits


def new_paths(sha, cwd=None):
    """这个提交新加、改名、复制出来的文件路径。合并提交只算对每个父提交都是新加的。"""
    out = git(["diff-tree", "-r", "--cc", "-M", "-C", "--root", "--name-status", "-z",
               "--no-commit-id", sha], cwd=cwd)
    fields, paths, i = out.split("\0"), [], 0
    while i < len(fields) and fields[i]:
        status = fields[i]
        if status[:1] in "RC" and len(status) > 1 and status[1:].isdigit():
            paths.append(fields[i + 2])                  # R100、源路径、新路径
            i += 3
            continue
        if set(status) == {"A"}:
            paths.append(fields[i + 1])
        i += 2
    return paths


def scan_commit(sha, names, cwd=None):
    """一个提交：说明 + 新路径 + 新增的行。返回 [(地点, 词)]；地点给人看，里面的路径已打码。"""
    found = []
    message = git(["log", "-1", "--format=%B", "--no-show-signature", sha], cwd=cwd)
    found.extend(("提交说明", n) for n in find_names(message, names))
    for path in new_paths(sha, cwd):
        found.extend(("新文件路径 " + mask_text(path, names), n) for n in find_names(path, names))
    patch = git(["diff-tree", "-p", "-U0", "--cc", "-M", "--root", "--no-color", "--no-ext-diff",
                 "--no-textconv", "--no-commit-id", sha], cwd=cwd)
    for path, _line_no, n in scan_patch(patch, names):
        found.append(("文件 " + mask_text(path, names), n))
    return found


def scan_tag(sha, names, cwd=None):
    """附注标签的说明。轻量标签（直接指向提交）没有说明，返回空。"""
    if git(["cat-file", "-t", sha], cwd=cwd).strip() != "tag":
        return []
    parts = git(["cat-file", "tag", sha], cwd=cwd).split("\n\n", 1)
    return [("标签说明", n) for n in find_names(parts[1] if len(parts) > 1 else "", names)]


def parse_updates(text):
    """pre-push 的 stdin：每行「本地 ref 本地提交 远端 ref 远端提交」。"""
    return [tuple(line.split()) for line in (text or "").splitlines() if len(line.split()) == 4]


def scan_updates(updates, remote, names, cwd=None):
    """扫这次推送的每一条 ref 更新。返回 (扫过的提交数, [(第几个, 提交号, 地点, 词)])。
    提交按旧到新数，「第几个」就是这个次序。"""
    seen, hits = {}, []
    for local_ref, local_sha, _remote_ref, remote_sha in updates:
        if ZERO.match(local_sha):
            continue                                     # 删远端分支，没有新内容
        for ref in dict.fromkeys((local_ref, _remote_ref)):
            hits.extend((0, local_sha[:7], "分支名/标签名 (ref name)", n)
                        for n in find_names(ref, names))
        if local_ref.startswith("refs/tags/"):
            hits.extend((0, local_sha[:7], where, n) for where, n in scan_tag(local_sha, names, cwd))
        for sha in reversed(commits_to_push(local_sha, remote_sha, remote, cwd)):
            if sha not in seen:
                seen[sha] = len(seen) + 1
                hits.extend((seen[sha], sha[:7], where, n)
                            for where, n in scan_commit(sha, names, cwd))
    return len(seen), hits


def scan_ranges(ranges, names, cwd=None):
    """手动模式：扫 rev-list 给出的这几段提交。返回值同 scan_updates。"""
    shas = []
    for rng in ranges:
        shas += [s for s in reversed(git(["rev-list"] + rng.split(), cwd=cwd).split()) if s not in shas]
    return len(shas), [(i, s[:7], where, n) for i, s in enumerate(shas, 1)
                       for where, n in scan_commit(s, names, cwd)]


def is_public_remote(url):
    """往这个地址推算不算往公开仓库推。地址是空的（看不出往哪推）按公开算：宁严勿松。"""
    url = (url or "").strip()
    return not url or bool(PUBLIC_REMOTE.search(url))


def dev_dir():
    return os.environ.get(DEV_DIR_VAR) or os.path.join(
        os.path.expanduser("~"), "Library", "Application Support", "tlt-dev")


def confirm_skip(tty_path=TTY_PATH):
    """逃生口的第二道关：必须有真终端，并当场敲确认词。返回 (是否放行, 不放行的原因中英)。
    git 把标准输入拿去传 ref 行，所以确认只走 /dev/tty；打不开、或打开了不是终端，都算没有终端。"""
    try:
        fd = os.open(tty_path, os.O_RDWR | os.O_NOCTTY)
    except OSError:
        fd = None
    if fd is None or not os.isatty(fd):
        if fd is not None:
            os.close(fd)
        return False, ("{} 在这里无效：没有真终端（代理、脚本、CI 跑的推送不能用逃生口），按没写处理。 / "
                       "{} is ignored here: no real terminal (pushes run by agents, scripts or CI cannot use "
                       "the escape hatch).".format(SKIP_VAR, SKIP_VAR))
    try:
        os.write(fd, ("要跳过真名扫描，请输入 {} 确认（其他输入都不放行）： / Type {} to skip the real-name "
                      "scan (anything else refuses): ".format(CONFIRM_WORD, CONFIRM_WORD)).encode("utf-8"))
        with os.fdopen(fd, "r", encoding="utf-8", errors="replace") as tty:
            answer = tty.readline()
    except (OSError, ValueError):
        return False, "读不了终端，按没写处理。 / Could not read the terminal; treated as not set."
    if answer.strip() == CONFIRM_WORD:
        return True, ""
    return False, "确认词不对，没有放行，按没写处理。 / Wrong confirmation word; the escape hatch was not used."


# ---- 装钩子 ------------------------------------------------------------------------------------

HOOK_TEXT = """#!/bin/sh
__MARKER__
# 推送前扫真名（本机钩子；由 python3 tools/prepush_realnames.py --install 生成，重装会覆盖）。
# 脚本和名单都在仓库外：~/Library/Application Support/tlt-dev/
#   pre-push.py    = 仓库里 tools/prepush_realnames.py 的一份拷贝（推哪个分支都跑同一份）
#   realnames.txt  = 名单，每行一个，600，不进任何仓库
# 往公开仓库推：没名单、找不到脚本、找不到 Python 都拒绝；往别的远端推：不扫，放行。
# 逃生口（只这一次、要手敲、要真终端并敲确认词）：TLT_REALNAMES_SKIP=I-KNOW git push ...
DEV="${TLT_DEV_DIR:-$HOME/Library/Application Support/tlt-dev}"
export TLT_REALNAMES="${TLT_REALNAMES:-$DEV/realnames.txt}"
SCRIPT="$DEV/pre-push.py"

# 逃生口：值是 I-KNOW，并且 /dev/tty 是真终端、当场敲对确认词（git 把标准输入拿去传 ref 行，只能走 /dev/tty）
skip_ok() {
  [ "$TLT_REALNAMES_SKIP" = "I-KNOW" ] || return 1
  # 正向写法：macOS 的 /bin/sh（bash 3.2）里「! { ... } </dev/tty」重定向失败时不会取反
  if { [ -t 0 ]; } 2>/dev/null </dev/tty; then :; else
    echo "TLT_REALNAMES_SKIP 在这里无效：没有真终端（代理、脚本、CI 不能用逃生口）。 / TLT_REALNAMES_SKIP is ignored: no real terminal." >&2
    return 1
  fi
  printf '%s' "要跳过真名扫描，请输入 __CONFIRM__ 确认 / Type __CONFIRM__ to skip the scan: " >/dev/tty
  ans=""
  IFS= read -r ans </dev/tty || ans=""
  [ "$ans" = "__CONFIRM__" ] && return 0
  echo "确认词不对，没有放行。 / Wrong confirmation word; not skipped." >&2
  return 1
}

is_public() {
  u=$(printf '%s' "$1" | tr 'A-Z' 'a-z')
  [ -z "$u" ] && return 0
  u=${u%/}; u=${u%.git}; u=${u%/}
  case "$u" in
    *[:/]em917/tiktok-live-translator) return 0 ;;
  esac
  return 1
}

if [ ! -f "$SCRIPT" ] && is_public "$2"; then
  if skip_ok; then
    echo "提醒：已用 TLT_REALNAMES_SKIP 跳过真名扫描（只这一次）。 / Real-name scan skipped for this push only." >&2
    exit 0
  fi
  echo "拒绝推送：找不到 $SCRIPT，没法扫真名。请在仓库里跑 python3 tools/prepush_realnames.py --install 重装。" >&2
  echo "Push refused: $SCRIPT is missing, so the real-name scan cannot run. Re-run: python3 tools/prepush_realnames.py --install" >&2
  exit 1
fi
if [ ! -f "$SCRIPT" ]; then
  echo "提醒：没找到 $SCRIPT，这次往非公开远端的推送没扫真名（照常推）。 / Note: scan script missing; not scanned (non-public remote)." >&2
  exit 0
fi

PY=""
ROOT=$(git rev-parse --show-toplevel 2>/dev/null)
SYSPY="${TLT_SYSTEM_PYTHON:-/usr/bin/python3}"
for c in "${ROOT:+$ROOT/.venv/bin/python}" "${ROOT:+$ROOT/.venv/bin/python3}" "$SYSPY" "$(command -v python3 2>/dev/null)"; do
  [ -n "$c" ] && [ -x "$c" ] || continue
  if "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' >/dev/null 2>&1; then
    PY=$c
    break
  fi
done

if [ -z "$PY" ]; then
  if is_public "$2"; then
    if skip_ok; then
      echo "提醒：已用 TLT_REALNAMES_SKIP 跳过真名扫描（只这一次）。 / Real-name scan skipped for this push only." >&2
      exit 0
    fi
    echo "拒绝推送：找不到可用的 Python（3.9 以上），没法扫真名。装好后再推。" >&2
    echo "Push refused: no usable Python (3.9+) found, so the real-name scan cannot run." >&2
    exit 1
  fi
  echo "提醒：找不到可用的 Python，这次往非公开远端的推送没扫真名（照常推）。 / Note: no Python found; not scanned (non-public remote)." >&2
  exit 0
fi
exec "$PY" -I "$SCRIPT" "$@"
""".replace("__MARKER__", HOOK_MARKER).replace("__CONFIRM__", CONFIRM_WORD)


def install(repo=None):
    """把钩子装进 repo 的 .git/hooks/pre-push，脚本拷到仓库外的 tlt-dev。不建名单。返回退出码。"""
    import shutil
    import time
    try:
        top = git(["rev-parse", "--show-toplevel"], cwd=repo).strip()
        common = git(["rev-parse", "--git-common-dir"], cwd=top).strip()
        try:
            custom = git(["config", "--get", "core.hooksPath"], cwd=top).strip()
        except ScanError:
            custom = ""
    except ScanError as exc:
        say("装不了：{}（要在 git 仓库里跑，或用 --repo 指一个）。 / Cannot install: {} (run inside a git repo or pass --repo).".format(exc, exc))
        return 2
    if custom:
        say("装不了：这个仓库设了 core.hooksPath（{}），钩子不在 .git/hooks 里。先处理它再装。 / Cannot install: core.hooksPath is set ({}); deal with it first.".format(custom, custom))
        return 2
    hooks = os.path.join(top, common, "hooks")
    dev = dev_dir()
    os.makedirs(dev, exist_ok=True)
    os.makedirs(hooks, exist_ok=True)
    try:
        os.chmod(dev, 0o700)
    except OSError:
        pass
    target = os.path.join(dev, "pre-push.py")
    me = os.path.abspath(__file__)
    if not (os.path.exists(target) and os.path.samefile(me, target)):
        shutil.copyfile(me, target)
    os.chmod(target, 0o644)
    hook = os.path.join(hooks, "pre-push")
    if os.path.exists(hook):
        with open(hook, encoding="utf-8", errors="replace") as fh:
            ours = HOOK_MARKER in fh.read()
        if not ours:
            old = "{}.old-{}".format(hook, time.strftime("%Y%m%d%H%M%S"))
            os.replace(hook, old)
            say("原来的 pre-push 钩子不是这个脚本装的，已改名留着：{} / The previous pre-push hook was not ours; renamed to {}".format(old, old))
    with open(hook, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(HOOK_TEXT)
    os.chmod(hook, 0o755)
    say("已装好：钩子 {}；脚本 {}。 / Installed: hook {}; script {}.".format(hook, target, hook, target))
    say("名单没建（也不会替你建）：往公开仓库推之前，要在 {} 放好名单。 / "
        "No list was created (and none will be): put one at {} before pushing to the public repo.".format(
            os.path.join(dev, "realnames.txt"), os.path.join(dev, "realnames.txt")))
    return 0


# ---- 入口 --------------------------------------------------------------------------------------

def _refuse_no_list(why_zh, why_en):
    say("拒绝推送：往公开仓库推之前必须有真名名单（{}）。先建好名单文件再推，装法见 docs/prepush-realnames.md。".format(why_zh))
    say("Push refused: pushing to the public repo needs a real-names list first ({}). "
        "Create the list file and push again; see docs/prepush-realnames.md.".format(why_en))
    return 3


def main(argv=None, stdin=None, confirm=None):
    harden_stdio()
    ap = argparse.ArgumentParser(description="推送前扫真名（git pre-push 钩子）")
    ap.add_argument("remote", nargs="?", default="origin", help="git 传来的远端名")
    ap.add_argument("url", nargs="?", default="", help="git 传来的远端地址（用来判断是不是公开仓库）")
    ap.add_argument("--range", dest="ranges", action="append", default=[],
                    help="不读 stdin，直接扫这段提交（如 origin/main..HEAD），可写多次")
    ap.add_argument("--names", help="名单路径（默认读环境变量 {}）".format(ENV_VAR))
    ap.add_argument("--install", action="store_true",
                    help="把钩子装进 --repo（默认当前目录）的 .git/hooks/pre-push，脚本拷到仓库外")
    ap.add_argument("--repo", help="--install 装到哪个仓库（默认当前目录）")
    args = ap.parse_args(argv)

    if args.install:
        return install(args.repo)

    # 手动扫（--range）一律按公开仓库的标准来；钩子模式看地址
    if not args.ranges and not is_public_remote(args.url):
        say("提醒：这次推送的远端不是公开仓库，没扫真名（照常推）。 / Note: not the public repo; real names not scanned.")
        return 0
    stdin_text = None
    if not args.ranges:
        stdin_text = (stdin if stdin is not None else sys.stdin).read()
        updates = parse_updates(stdin_text)
        if updates and all(ZERO.match(u[1]) for u in updates):
            say("提醒：这次推送只删远端分支/标签，没有新内容，没扫真名（照常推）。 / "
                "Note: this push only deletes remote refs; nothing new to scan.")
            return 0
    if os.environ.get(SKIP_VAR) == SKIP_VALUE:
        ok, why = (confirm or confirm_skip)()
        if ok:
            say("提醒：已用 {} 跳过真名扫描，只这一次。 / Real-name scan skipped for this push only.".format(SKIP_VAR))
            return 0
        say(why)

    path = args.names or os.environ.get(ENV_VAR, "")
    names = load_names(os.path.expanduser(path)) if path else None
    if not names:
        if not path:
            return _refuse_no_list("没设 {}".format(ENV_VAR), "{} is not set".format(ENV_VAR))
        if names is None:
            return _refuse_no_list("名单 {} 不存在".format(path), "the list file does not exist")
        return _refuse_no_list("名单 {} 是空的".format(path), "the list file is empty")

    try:
        if args.ranges:
            n_commits, hits = scan_ranges(args.ranges, names)
        else:
            n_commits, hits = scan_updates(parse_updates(stdin_text), args.remote, names)
    except ScanError as exc:
        say("推送前扫真名：扫的时候出错（{}），这次不推。".format(exc))
        say("Real-name scan failed ({}); push refused.".format(exc))
        return 2

    if not hits:
        say("推送前扫真名：{} 个提交，没有命中。".format(n_commits))
        return 0
    # 同一个提交、同一个地点合成一行，数命中几处
    grouped = {}
    for idx, sha, where, _name in hits:
        grouped[(idx, sha, where)] = grouped.get((idx, sha, where), 0) + 1
    say("推送前扫真名：{} 个提交里命中 {} 处，这次不推。".format(n_commits, len(hits)))
    say("Real-name scan: {} hit(s) in {} commit(s); push refused.".format(len(hits), n_commits))
    for (idx, sha, where), count in sorted(grouped.items()):
        label = "第 {} 个提交 ({})".format(idx, sha) if idx else "推送的引用 ({})".format(sha)
        say("  {}  {}  命中 {} 处".format(label, where, count))
    say("命中的词不打印，对照名单（${}）自己查。 / Matched words are not printed; check against your list (${}).".format(ENV_VAR, ENV_VAR))
    say("改掉再推：还没推过的提交可以 git commit --amend 或 git rebase 改；已经推过的历史不改写。 / "
        "Fix and push again: amend or rebase commits not yet pushed; never rewrite pushed history.")
    say("确认是误报怎么办，见 docs/prepush-realnames.md。 / If you think it is a false alarm, see docs/prepush-realnames.md.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
