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
import bisect
import getpass
import io
import os
import re
import subprocess
import sys
import tokenize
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
HOOK_MARKER = "# tlt-prepush-realnames-hook v4"
# 公开仓库的远端地址：https://github.com/EM917/tiktok-live-translator(.git) 或 git@github.com:EM917/...。
# 先把地址规整（见 _normalized_forms）再认；仓库名后面必须是结尾或标点（不能再接字母、数字、. _ ~ -），
# 所以 -private 之类的备份仓库不匹配。外层那对括号是为了让钩子里的同一条正则和这里长得一样。
PUBLIC_REMOTE = re.compile(
    r"([:/]em917/livecuedesk|[:/]em917/tiktok-live-translator)(\.git)?([^a-z0-9._~-]|\Z)")
# 另一处用途要反过来认严：决定「哪些远端分支上的提交算已经公开、这次不再扫」时，认宽了会少扫。
# 所以那里只认规规矩矩的写法——地址正好以「账号/仓库名(.git)(/)」结尾；古怪写法、名字后面多了字的备份仓库
# 一律不算（多扫一遍没有坏处）。
_EXACT_PUBLIC_REMOTE = re.compile(
    r"[:/]em917/(tiktok-live-translator|livecuedesk)(\.git)?/?\Z", re.IGNORECASE)
_PERCENT = re.compile(r"%([0-9a-f][0-9a-f])")
_UPPER = re.compile(r"[A-Z]+")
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
    少排除一些，多扫一些）。这里用严格的认法（_is_exactly_public）：只是「长得像」公开仓库的地址
    （写法古怪、名字后面多了字的备份仓库）不算，它上面的提交照样要扫。"""
    names = []
    for remote in git(["remote"], cwd=cwd).split():
        try:
            urls = [git(["remote", "get-url", "--all"] + flag + [remote], cwd=cwd).split()
                    for flag in ([], ["--push"])]
        except ScanError:
            continue
        flat = [u for group in urls for u in group]
        if flat and all(_is_exactly_public(u) for u in flat):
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


def _normalized_forms(url):
    """把地址规整成两个写法再去认，钩子 shell（HOOK_TEXT 里的 awk）一步一步做同样的事，结论必须一致：
    小写（只管 ASCII）、百分号解码（只解 ASCII 的 %01 到 %7f，解到不再变化为止，最多 8 轮）、
    反斜杠当斜杠、连续斜杠并成一个、去掉 /./。然后一份保留 /../（拿不准时看字面），
    一份把 x/../ 消掉（看真正指向哪）。"""
    u = (url or "").strip(" \t\r\n")
    u = _UPPER.sub(lambda m: m.group().lower(), u)
    for _ in range(8):
        new = _PERCENT.sub(lambda m: chr(int(m.group(1), 16)) if 0 < int(m.group(1), 16) < 128
                           else m.group(0), u)
        new = _UPPER.sub(lambda m: m.group().lower(), new)
        if new == u:
            break
        u = new
    u = re.sub("/+", "/", u.replace("\\", "/"))
    literal = [seg for seg in u.split("/") if seg != "."]
    resolved = []
    for seg in literal:
        if seg == ".." and resolved:
            resolved.pop()
        else:
            resolved.append(seg)
    return "/".join(literal), "/".join(resolved)


def _looks_public(url):
    """规整以后的地址里出现「em917/新旧两个仓库名之一」就算公开：不看主机、不管写得多古怪，拿不准按公开算
    （宁可多扫，不可漏扫）。名字后面还有别的字（-private、2、.bak）的不算。"""
    return any(PUBLIC_REMOTE.search(form) for form in _normalized_forms(url))


def _is_exactly_public(url):
    """地址是规整写法、正好指向公开仓库。只给「排除已经公开的提交」用：这里认宽了会少扫，所以古怪写法不算。"""
    return bool(_EXACT_PUBLIC_REMOTE.search((url or "").strip(" \t\r\n")))


def is_public_remote(url):
    """往这个地址推算不算往公开仓库推。地址是空的（看不出往哪推）按公开算：宁严勿松。"""
    url = (url or "").strip(" \t\r\n")
    return not url or _looks_public(url)


def dev_dir():
    return os.environ.get(DEV_DIR_VAR) or os.path.join(
        os.path.expanduser("~"), "Library", "Application Support", "tlt-dev")


def confirm_skip(tty_path=TTY_PATH):
    """逃生口的第二道关：必须有真终端，并当场敲确认词。返回 (是否放行, 不放行的原因中英)。
    git 把标准输入拿去传 ref 行，所以确认只走 /dev/tty；打不开、或打开了不是终端，都算没有终端。"""
    try:
        fd = os.open(tty_path, os.O_RDWR | getattr(os, "O_NOCTTY", 0))   # Windows 的 os 里没有 O_NOCTTY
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


# ---- 整树检查和深查（--tree / --deep）---------------------------------------------------------
# 手动跑的，不挡推送；推送前钩子（不带这几个参数）的行为不在这一段里。详见 docs/prepush-realnames.md。
# 这一段不读任何个人设置、词表或应用数据目录；名单和主播本人的信息只在内存里用，不打印、不落盘。

CANDIDATES_FILE = "realnames-candidates.txt"
ALLOW_FILE = "realnames-allow.txt"
ALLOW_ENV = "TLT_REALNAMES_ALLOW"
DEFAULT_DICT = "/usr/share/dict/words"
VAR_LINE_LIMIT = 20          # 在代码里当变量名出现这么多行以上的候选词不算
DEEP_MIN_BARE = 4            # 去掉分隔符以后短于这个的候选词不算（含汉字的不按这条）
CHUNK = 500                  # 一个大正则里最多放多少个名字
TRIE_BARE_LIMIT = 64         # 名字再长就单独编，免得嵌套太深
CAT_NAME, CAT_PATH = "名单", "路径"
LINE_PATH, LINE_MESSAGE, FILE_MESSAGE = "路径", "说明", "提交说明"
_END = ""
_SEPCLASS = "[-_. ]*"
_CJK = re.compile("[㐀-䶿一-鿿]")

# 编的账号（总表第五节定的）；账号放行按整段比，不按「含有」
FAKE_ACCOUNTS = frozenset(["demo_anfitriona", "demo_usuario_01", "demo_usuario_02", "demo_usuario_03",
                           "demo_usuario_04", "example_shop"])
FAKE_PREFIXES = ("demo_", "test_", "fake_", "example_", "zz")
SAFE_EMAIL_DOMAINS = ("example.com", "example.org", "example.net", "example", "test", "invalid")
SAFE_EMAIL_EXACT = ("localhost", "users.noreply.github.com")
SAFE_PATH_SEGMENTS = frozenset(["x", "someone", "me", "you", "runner", "user", "username", "name",
                                "USER", "$USER", "${USER}"])
# 下面这些写法拼出来，免得这个文件自己被自己的形状检查认成命中
_PRIV_A = "fei" + "shu"
_PRIV_B = "lark" + "suite"
_PRIV_REPO_A = "flash-sale" + "-helper"
_PRIV_REPO_B = "tiktok-live-translator" + "-private"
_USERS = "/Us" + "ers/"
_HOME = "/ho" + "me/"

_RE_ACCOUNT_LINK = re.compile(r"tiktok\.com/@([A-Za-z0-9_.]+)", re.IGNORECASE)
_RE_AT_ACCOUNT = re.compile(r"(?<![A-Za-z0-9_.+%@\-])@([A-Za-z0-9_.]{3,30})(?![A-Za-z0-9_])")
# 相对链接里的 /@账号/video/…、/@账号/live：@名字 后面紧跟 /video 或 /live，再后面不是字母数字下划线横线、
# 也不是「点加字母数字」（那是 /videos、/live-server、/video.js 这类包名里的东西）；右括号、反引号、逗号等结尾都报
_RE_AT_ACCOUNT_PAGE = re.compile(r"/(?:video|live)(?![A-Za-z0-9_\-]|\.[A-Za-z0-9])", re.IGNORECASE)
_RE_EMAIL = re.compile(r"(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]+@"
                       r"(localhost\b|[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,})")
_RE_PHONE_INTL = re.compile(r"\+\d(?:[ \-]?\d){7,14}(?!\d)")
_RE_PHONE_CN = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
_RE_PATH_POSIX = re.compile(re.escape(_USERS) + r"([^/\\\s\"'`]+)/|" + re.escape(_HOME) + r"([^/\\\s\"'`]+)/")
_RE_PATH_WIN = re.compile(r"[A-Za-z]:\\{1,2}Users\\{1,2}([^\\/\s\"'`]+)\\")
_RE_PRIVATE_LINK = re.compile(
    r"[\w.\-]*(?:{}|{})[\w.\-]*\.(?:cn|com|net|app)\b(?:/[^\s\"'<>)\]]*)?".format(_PRIV_A, _PRIV_B), re.IGNORECASE)
_RE_PRIVATE_REPO = re.compile(r"github\.com[/:][^/\s]+/{}|[\w.\-]+/{}".format(
    re.escape(_PRIV_REPO_A), re.escape(_PRIV_REPO_B)), re.IGNORECASE)
_RE_LONG_NUMBER = re.compile(r"(?<!\d)\d{15,}(?!\d)")


MASK_ALL_STARS_MAX = 3       # 这么多个字以内的词整个打成星号（两个字的名字不能露出一半）

# 公开词表：这个项目的代码和文档本来就光明正大提到的平台名、产品名、域名、服务名、浏览器和系统名。
# 只放任何人都知道的公开名字；不放任何主播、店铺、品牌、观众的名字。候选名单里的一条（去掉首尾空白、
# 不分大小写）整条等于其中一个才去掉；只是包含、只是开头一样都不去。旧名拼着写，免得这个文件自己被扫到。
PUBLIC_WORDS = frozenset(
    [   # 直播平台和别的平台（名字和域名）
        "tiktok", "tiktok shop", "tiktokshop", "tiktok live", "tiktok.com", "www.tiktok.com", "shop.tiktok.com",
        "youtube", "youtube.com", "instagram", "facebook", "telegram", "discord", "wechat", "微信", "whatsapp",
        # 店铺功能的叫法
        "flash sale", "flashsale", "giveaway", "小黄车", "直播", "店铺", "商品", "订单", "闪购",
        # 这个项目和闪购程序自己的新旧名字
        "同传", "中控", "闪购助手", "livecuedesk", "live translator", "livetranslator", "tiktok-live-translator",
        "tiktok live translator", "tlt", _PRIV_REPO_A, "flash sale helper", "flashsalehelper",
        # 翻译、语音识别和模型服务
        "deepl", "openai", "gpt", "anthropic", "google", "google translate", "microsoft",
        "tencent", "腾讯",
        # 浏览器、系统、常见工具和域名
        "chrome", "google chrome", "safari", "firefox", "microsoft edge", "macos",
        "windows", "linux", "ubuntu", "ios", "iphone", "python", "node", "nodejs", "electron", "obs",
        "git", "github", "xcode", "github.com", "openai.com", "anthropic.com", "deepl.com", "apple.com",
        "localhost",
    ])


def filter_public(entries):
    """公开词一道：整条等于公开词表里某个词才去掉。返回 (留下的条目, 去掉几条)。"""
    kept, dropped = [], 0
    for raw in entries:
        if raw.strip().casefold() in PUBLIC_WORDS:
            dropped += 1
        else:
            kept.append(raw)
    return kept, dropped


def mask(word):
    """打码：3 个字以内整个打成星号（只留长度）；更长的是首字母 + 星号 + 长度。
    只用来打印和对放行表，原词不出现；所有打码输出都走这一个函数。"""
    word = word or ""
    if not word:
        return "*0"
    if len(word) <= MASK_ALL_STARS_MAX:
        return "*" * len(word)
    return "{}*{}".format(word[:1], len(word))


def current_login():
    """本机当前登录名；读不到返回空。测试里可以换掉。"""
    try:
        return getpass.getuser()
    except Exception:       # noqa: BLE001  拿不到登录名不是错，只是少一条规则
        return ""


def _bare(text):
    return _SEP_RUN.sub("", (text or "").casefold())


def _fold_lines(text):
    """逐行 casefold 再拼回去：换行的个数和位置不变，按折叠后的文本数出来的行号才对得上原文。"""
    return "\n".join(line.casefold() for line in text.split("\n"))


def _line_of(starts, pos):
    """starts 是各行起点的偏移（升序），返回 pos 落在第几行（从 1 数）。"""
    return bisect.bisect_right(starts, pos)


def _line_starts(text):
    starts, pos = [0], 0
    for line in text.split("\n")[:-1]:
        pos += len(line) + 1
        starts.append(pos)
    return starts


# ---- 名单匹配：把很多名字合成少数几个大正则 -------------------------------------------------

def _emit(node):
    alts = []
    for ch in sorted(k for k in node if k != _END):
        piece = _SEPCLASS if ch == "\0" else re.escape(ch)
        alts.append(piece + _emit(node[ch]))
    if not alts:
        return ""
    body = alts[0] if len(alts) == 1 else "(?:" + "|".join(alts) + ")"
    return "(?:" + body + ")?" if _END in node else body


def _trie_regex(parts_list):
    root = {}
    for parts in parts_list:
        node = root
        for i, part in enumerate(parts):
            if i:
                node = node.setdefault("\0", {})
            for ch in part:
                node = node.setdefault(ch, {})
        node[_END] = True
    return re.compile(_emit(root))


class Matcher:
    """名单里的词（已 casefold）合成大正则，在已 casefold 的文本里找。分隔符的通用规则同 _pattern。"""

    def __init__(self, names):
        best = {}
        for name in names:
            parts = [p for p in _SEP_RUN.split(name) if p]
            if not parts:
                continue
            bare = "".join(parts)
            if bare not in best or len(parts) > len(best[bare][0]):
                best[bare] = (parts, name)
        self.entry = {bare: name for bare, (_parts, name) in best.items()}
        short = [parts for _bare_key, (parts, _n) in sorted(best.items()) if len(_bare_key) <= TRIE_BARE_LIMIT]
        long_ = [name for bare, (_p, name) in sorted(best.items()) if len(bare) > TRIE_BARE_LIMIT]
        self.regexes = [_trie_regex(short[i:i + CHUNK]) for i in range(0, len(short), CHUNK)]
        self.regexes += [_pattern(name) for name in long_]
        self.size = len(best)

    def find(self, folded):
        """返回 [(起, 止, 名单里的那一条)]：互不重叠，同一处长的先认。"""
        if not self.regexes or not folded:
            return []
        spans = []
        for rx in self.regexes:
            spans.extend(m.span() for m in rx.finditer(folded) if m.end() > m.start())
        spans.sort(key=lambda s: (s[0], s[0] - s[1]))
        out, last = [], -1
        for a, b in spans:
            if a >= last:
                out.append((a, b, self.entry.get(_bare(folded[a:b]), folded[a:b])))
                last = b
        return out


# ---- 候选名单的过滤 -------------------------------------------------------------------------

def read_candidates(path):
    """候选名单：原样读成条目（去空行、注释行）。读不到返回 None。内容只在内存里。"""
    try:
        with open(path, encoding="utf-8-sig", errors="replace") as fh:
            lines = fh.read().splitlines()
    except OSError:
        return None
    return [s for s in (ln.strip() for ln in lines) if s and not s.startswith("#")]


def load_dict_lower(path):
    """词典里全小写写法的词（大写开头的多半是人名、地名，不拿来去名单词）。读不到返回 None。"""
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            return {w for w in (ln.strip() for ln in fh) if w and w == w.lower()}
    except OSError:
        return None


def filter_candidates(entries, dict_lower):
    """词典一道、短词一道。返回 (留下的条目（casefold）, 词典去掉几个, 太短去掉几个)。"""
    kept, seen, by_dict, by_short = [], set(), 0, 0
    for raw in entries:
        name = raw.casefold()
        bare = _SEP_RUN.sub("", name)
        if not bare:
            continue
        if dict_lower is not None and bare in dict_lower:
            by_dict += 1
            continue
        if _CJK.search(bare):
            if len(bare) < 2:
                by_short += 1
                continue
        elif len(bare) < DEEP_MIN_BARE:
            by_short += 1
            continue
        if bare not in seen:
            seen.add(bare)
            kept.append(name)
    return kept, by_dict, by_short


def _py_code_text(text):
    """只留 .py 里的变量名等 NAME 记号（不含字符串和注释），按原来的行排好；记号之间用 \\x01 隔开。"""
    per_line, top = {}, 0
    try:
        for tok in tokenize.generate_tokens(io.StringIO(text).readline):
            if tok.type == tokenize.NAME:
                per_line.setdefault(tok.start[0], []).append(tok.string)
                top = max(top, tok.start[0])
    except Exception:       # noqa: BLE001  读到哪算哪：半个文件也比没有强，多数的行照样数得到
        pass
    return "\n".join("\x01".join(per_line.get(i, ())) for i in range(1, top + 1))


def _strip_code(text, kind):
    """.js/.mjs（kind=js）和 .sh（kind=sh）：把注释和引号里的内容换成空格（换行留着），剩下的当代码。"""
    out, i, n = [], 0, len(text)
    while i < n:
        ch = text[i]
        end = -1
        if kind == "js" and text.startswith("//", i):
            end = text.find("\n", i)
            end = n if end < 0 else end
        elif kind == "js" and text.startswith("/*", i):
            end = text.find("*/", i + 2)
            end = n if end < 0 else end + 2
        elif kind == "sh" and ch == "#" and (i == 0 or text[i - 1] in " \t\n;|&("):
            end = text.find("\n", i)
            end = n if end < 0 else end
        elif ch in "'\"" or (kind == "js" and ch == "`"):
            j = i + 1
            while j < n and text[j] != ch:
                if text[j] == "\\" and (kind == "js" or ch == '"'):
                    j += 1
                elif text[j] == "\n" and kind == "js" and ch != "`":
                    break
                j += 1
            end = min(j + 1, n)
            if j < n and text[j] == "\n" and ch != "`" and kind == "js":
                end = j
        if end < 0:
            out.append(ch)
            i += 1
        else:
            out.append(" " + "\n" * text.count("\n", i, end))
            i = max(end, i + 1)
    return "".join(out)


def code_only_text(path, text):
    """变量名那一道用：.py 用 tokenize 只留 NAME；.js/.mjs/.sh 去掉注释和引号里的内容。别的文件返回 None。"""
    low = path.lower()
    if low.endswith(".py"):
        return _py_code_text(text)
    if low.endswith((".js", ".mjs")):
        return _strip_code(text, "js")
    if low.endswith(".sh"):
        return _strip_code(text, "sh")
    return None


def variable_line_counts(code_texts, names):
    """每个名字在这些「只剩代码」的文本里出现在多少个不同的行。返回 {名字: 行数}。"""
    matcher = Matcher(names)
    seen = {}
    for path, code in code_texts:
        folded = _fold_lines(code)
        starts = _line_starts(folded)
        for a, _b, name in matcher.find(folded):
            seen.setdefault(name, set()).add((path, _line_of(starts, a)))
    return {name: len(lines) for name, lines in seen.items()}


# ---- 形状检查 -------------------------------------------------------------------------------

def _fake_account(name):
    name = name.rstrip(".").casefold()
    return name in FAKE_ACCOUNTS or name.startswith(FAKE_PREFIXES)


def _email_domain_ok(domain):
    domain = domain.casefold()
    if domain in SAFE_EMAIL_EXACT:
        return True
    return any(domain == d or domain.endswith("." + d) for d in SAFE_EMAIL_DOMAINS)


def _same_digit_or_zeros(digits):
    return len(set(digits)) == 1 or "0000000" in digits


def _long_number_ok(digits):
    return (re.fullmatch(r"10{6,}\d{0,4}", digits) is not None or len(set(digits)) == 1
            or "1234567890" in digits)


def shape_findings(text, login="", self_email=""):
    """形状检查：返回 [(起点, 类别, 命中的原样文字, "hit" 或 "self")]。落在放行条件里的不返回。
    起点是「命中的原样文字」自己的起点（打码路径要靠它把那一截换掉，不能是整段写法的起点）。
    self 是等于主播本人邮箱的（调用方数条数，受 --no-self-allow 管）。"""
    found = []
    if "@" in text:
        link_spans = []
        for m in _RE_ACCOUNT_LINK.finditer(text):
            link_spans.append((m.start(), m.end()))
            if not _fake_account(m.group(1)):
                found.append((m.start(1), "账号链接", m.group(1).rstrip("."), "hit"))
        for m in _RE_EMAIL.finditer(text):
            email = m.group(0)
            if self_email and email.casefold() == self_email:
                found.append((m.start(), "邮箱", email, "self"))
            elif not _email_domain_ok(m.group(1)):
                found.append((m.start(), "邮箱", email, "hit"))
        for m in _RE_AT_ACCOUNT.finditer(text):
            name = m.group(1).rstrip(".")
            if any(a <= m.start() < b for a, b in link_spans):     # 账号链接里的 @ 已经按链接报过了
                continue
            if len(name) < 3:
                continue
            if text[m.end():m.end() + 1] == "/" and not _RE_AT_ACCOUNT_PAGE.match(text, m.end()):   # @scope/包名
                continue
            if not text[text.rfind("\n", 0, m.start()) + 1:m.start()].strip():   # 行首的 @ 是装饰器
                continue
            if not _fake_account(name):
                found.append((m.start(1), "@账号", name, "hit"))
    if "+" in text:
        for m in _RE_PHONE_INTL.finditer(text):
            digits = re.sub(r"\D", "", m.group(0))
            if 8 <= len(digits) <= 15 and not _same_digit_or_zeros(digits):
                found.append((m.start(), "手机号", m.group(0), "hit"))
    for m in _RE_PHONE_CN.finditer(text):
        if not _same_digit_or_zeros(m.group(0)):
            found.append((m.start(), "手机号", m.group(0), "hit"))
    for rx in (_RE_PATH_POSIX, _RE_PATH_WIN):
        for m in rx.finditer(text):
            gi = next(i for i, g in enumerate(m.groups(), 1) if g is not None)
            seg = m.group(gi)
            is_login = bool(login) and seg.casefold() == login.casefold()
            placeholder = seg in SAFE_PATH_SEGMENTS or (seg.startswith("<") and seg.endswith(">"))
            if is_login or not placeholder:
                found.append((m.start(gi), "本机路径", seg, "hit"))
    for m in _RE_PRIVATE_LINK.finditer(text):
        found.append((m.start(), "私有链接", m.group(0), "hit"))
    for m in _RE_PRIVATE_REPO.finditer(text):
        found.append((m.start(), "私有链接", m.group(0), "hit"))
    for m in _RE_LONG_NUMBER.finditer(text):
        if not _long_number_ok(m.group(0)):
            found.append((m.start(), "长编号", m.group(0), "hit"))
    return found


# ---- 放行表、本人放行 -----------------------------------------------------------------------

def load_allow(path):
    """放行表：每行 文件\\t行号\\t类别\\t打码\\t理由；# 开头是注释。返回四样一起当钥匙的集合；不存在 = 空。"""
    keys = set()
    try:
        with open(path, encoding="utf-8-sig", errors="replace") as fh:
            lines = fh.read().splitlines()
    except OSError:
        return keys
    for line in lines:
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        cols = line.split("\t")
        if len(cols) >= 4:
            keys.add(tuple(c.strip() for c in cols[:4]))
    return keys


def self_identity(cwd=None):
    """主播本人：运行时读 git config 的名字、邮箱和 origin 地址里的账号名。返回 (去掉分隔符的小写集合, 邮箱小写)。
    只在内存里用，不打印、不落盘；读不到就是空。"""
    def cfg(key):
        try:
            return git(["config", "--get", key], cwd=cwd).strip()
        except ScanError:
            return ""
    name, email, origin = cfg("user.name"), cfg("user.email"), cfg("remote.origin.url")
    vals = set()
    if name:
        vals.add(_bare(name))
        vals.update(_bare(p) for p in name.split() if len(_bare(p)) >= DEEP_MIN_BARE)
    if email:
        vals.add(_bare(email))
        vals.add(_bare(email.split("@")[0]))
    acct = re.search(r"github\.com[:/]([^/\s]+)/", origin)
    if acct:
        vals.add(_bare(acct.group(1)))
    vals.discard("")
    return vals, email.casefold()


# ---- 扫一段文本 / 一个路径 ------------------------------------------------------------------

class Scanner:
    def __init__(self, names, deep, self_bares=(), self_email="", login="", allow=()):
        self.matcher = Matcher(names)
        self.deep = deep
        self.self_bares = set(self_bares)
        self.self_email = self_email
        self.login = login
        self.allow = set(allow)
        self.self_count = 0
        self.allowed = 0
        self.hits = []              # (原路径, 行号或标记, 类别, 打码, 打印用的路径)
        self.reported = set()

    def _classify(self, text):
        """text 里的命中：[(位置（原文坐标，或折叠文本里的偏移，见 kind）, 行号, 类别, 词, 'hit'|'self')]。"""
        out = []
        folded = _fold_lines(text)
        fstarts = _line_starts(folded)
        for a, _b, name in self.matcher.find(folded):
            kind = "self" if _bare(name) in self.self_bares else "hit"
            out.append((_line_of(fstarts, a), CAT_NAME, name, kind))
        if self.deep:
            starts = _line_starts(text)
            for pos, cat, word, kind in shape_findings(text, self.login, self.self_email):
                out.append((_line_of(starts, pos), cat, word, kind))
        return out

    def _record(self, path, line, cat, word, kind, shown):
        if kind == "self":
            self.self_count += 1
            return
        key = (path, str(line), cat, mask(word))
        if key in self.allow:
            self.allowed += 1
            return
        self.hits.append((path, line, cat, mask(word), shown))

    def scan_text(self, path, text, shown, line_base=None):
        """扫一段文本。line_base 给了（扫新增的一行）就把行号固定成它。"""
        for rel, cat, word, kind in self._classify(text):
            self._record(path, rel if line_base is None else line_base, cat, word, kind, shown)

    def scan_message(self, text, sha=None):
        """提交说明。放行表里「行号」那一列写提交短号（和输出方括号里的一样），不同提交的命中不能互相放行。"""
        key = sha[:7] if sha else LINE_MESSAGE
        for _rel, cat, word, kind in self._classify(text):
            self._record(FILE_MESSAGE, key, cat, word, kind, FILE_MESSAGE)

    def redact(self, path):
        """打印用的路径：名单里的词和形状命中的那段换成 <*>。"""
        text = path or ""
        folded, back = _fold_map(text)
        spans = [(back[a], back[b - 1] + 1) for a, b, _n in self.matcher.find(folded) if b > a]
        if self.deep:
            spans += [(pos, pos + len(word)) for pos, _c, word, _k in shape_findings(text, self.login, self.self_email)]
        out, pos = [], 0
        for a, b in sorted(spans):
            if b <= pos:
                continue
            out.append(text[pos:max(a, pos)])
            out.append("<*>")
            pos = b
        out.append(text[pos:])
        return "".join(out)

    def scan_path(self, path):
        shown = self.redact(path)
        for _rel, _cat, word, kind in self._classify(path):
            self._record(path, LINE_PATH, CAT_PATH, word, kind, shown)

    def scan_file(self, path, data):
        """一个文件：路径一定查；含 NUL 的是二进制，只查路径。返回是不是看了内容。"""
        self.scan_path(path)
        if data is None or b"\0" in data:
            return False
        self.scan_text(path, data.decode("utf-8", "replace"), self.redact(path))
        return True


# ---- 读 git 里的整棵树 / 提交范围 -----------------------------------------------------------

def tree_entries(rev, cwd=None):
    """这个提交里每个被跟踪的东西：[(路径, blob 号或 None)]。子模块没有内容（None）。"""
    out = git(["ls-tree", "-r", "-z", "--full-tree", rev], cwd=cwd)
    entries = []
    for rec in out.split("\0"):
        if not rec or "\t" not in rec:
            continue
        meta, path = rec.split("\t", 1)
        parts = meta.split()
        entries.append((path, parts[2] if len(parts) == 3 and parts[1] == "blob" else None))
    return entries


def read_blobs(oids, cwd=None):
    """按 git cat-file --batch 一批批读 blob，产出 (blob 号, 字节)。要了没读到的报 ScanError（退出码 2）。"""
    oids = list(dict.fromkeys(oids))
    for i in range(0, len(oids), 256):
        batch = oids[i:i + 256]
        try:
            res = subprocess.run(["git", "cat-file", "--batch"], cwd=cwd, input=("\n".join(batch) + "\n").encode(),
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        except OSError as exc:
            raise ScanError("跑不了 git：{}".format(exc)) from exc
        if res.returncode != 0:
            raise ScanError("git cat-file 失败")
        buf, pos, seen = res.stdout, 0, set()
        while pos < len(buf):
            nl = buf.find(b"\n", pos)
            if nl < 0:
                break
            head = buf[pos:nl].split()
            pos = nl + 1
            if len(head) == 3 and head[1] == b"blob":
                size = int(head[2])
                seen.add(head[0].decode())
                yield head[0].decode(), buf[pos:pos + size]
                pos += size + 1
        if len(seen) != len(batch):      # 要了没读到：不能悄悄跳过，宁可多挡一次
            raise ScanError("有 {} 个文件读不出内容".format(len(batch) - len(seen)))


def patch_added_lines(patch):
    """同 scan_patch 的读法，但返回新增的行本身：[(路径, 新文件里的行号, 文字)]。"""
    rows = []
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
        if line.startswith("\\"):
            continue
        prefix, body = line[:parents], line[parents:]
        if "-" in prefix:
            continue
        if prefix and set(prefix) == {"+"}:
            rows.append((path, new_line, body))
        new_line += 1
    return rows


def out(line=""):
    print(line)


def _print_hits(scanner, prefix=""):
    order = sorted(scanner.hits, key=lambda h: (h[0], h[1] if isinstance(h[1], int) else 0, str(h[1]), h[2]))
    for path, line, cat, masked, shown in order:
        if line == LINE_PATH:
            out("{}{}  {}  {}".format(prefix, shown, CAT_PATH, masked))
        elif path == FILE_MESSAGE:
            out("{}{}  {}  {}".format(prefix, FILE_MESSAGE, cat, masked))
        else:
            out("{}{}:{}  {}  {}".format(prefix, shown, line, cat, masked))


def run_scan(args):
    """--tree / --deep 的入口。返回退出码：0 没有命中，1 有命中，2 出错或深查下没有名单。"""
    deep = args.deep
    if deep and args.tree is None and not args.ranges:
        say("--deep 要和 --tree 或 --range 一起用。 / --deep needs --tree or --range.")
        return 2

    path = args.names or os.environ.get(ENV_VAR, "")
    listed = load_names(os.path.expanduser(path)) if path else None
    listed = listed or []
    cands, by_dict, by_short, raw_cands, dict_lower, public_n = [], 0, 0, 0, None, 0
    if deep:
        cand_path = os.path.expanduser(args.candidates or os.path.join(dev_dir(), CANDIDATES_FILE))
        raw = read_candidates(cand_path) or []
        raw_cands = len(raw)
        if not args.no_public_filter:
            raw, public_n = filter_public(raw)
        dict_path = os.path.expanduser(args.dict or DEFAULT_DICT)
        dict_lower = load_dict_lower(dict_path)
        if dict_lower is None:
            out("没有词典，这一道没做（会多报）。 / No dictionary found; that filter was skipped (more false alarms).")
        cands, by_dict, by_short = filter_candidates(raw, dict_lower)
    if not listed and not cands and not (deep and raw_cands):
        say("没有名单，这次不算查过（{} 没设或是空的{}）。 / No names list; this run does not count as a check.".format(
            ENV_VAR, "，候选名单也没有" if deep else ""))
        return 2

    try:
        # 变量名那一道：数在被扫的那棵树里（范围模式数 HEAD 那棵）
        var_notes, in_tree = [], []
        tree_rev = args.tree if args.tree is not None else "HEAD"
        entries = None
        if args.tree is not None or (deep and cands):
            try:
                entries = tree_entries(tree_rev)
            except ScanError:
                if args.tree is not None:
                    raise
                entries = []
        if deep and cands and entries:
            code_paths = {}
            for p, oid in entries:
                if oid and code_only_text(p, "") is not None:
                    code_paths.setdefault(oid, []).append(p)
            code_texts = []
            for oid, data in read_blobs(list(code_paths)):
                text = data.decode("utf-8", "replace")
                code_texts.extend((p, code_only_text(p, text)) for p in code_paths[oid])
            counts = variable_line_counts(code_texts, cands)
            dropped = {n for n, c in counts.items() if c >= VAR_LINE_LIMIT}
            var_notes = sorted(((mask(n), counts[n]) for n in dropped))
            cands = [n for n in cands if n not in dropped]
        in_tree = entries or []

        self_bares, self_email = set(), ""
        if deep and not args.no_self_allow:
            self_bares, self_email = self_identity()
        allow_path = args.allow or os.environ.get(ALLOW_ENV) or os.path.join(dev_dir(), ALLOW_FILE)
        allow = load_allow(os.path.expanduser(allow_path))
        names = list(dict.fromkeys(listed + cands))
        sc = Scanner(names, deep, self_bares, self_email, current_login(), allow)
        # 人挑过的那份（TLT_REALNAMES）里的词不算本人放行：只有候选名单里的才可能被放
        cand_bares, listed_bares = {_bare(n) for n in cands}, {_bare(n) for n in listed}
        sc.self_bares = {b for b in self_bares if b in cand_bares and b not in listed_bares}

        files = unreadable = tree_hits_n = tree_allowed = 0
        if args.tree is not None:
            by_oid = {}
            for p, oid in in_tree:
                if oid:
                    by_oid.setdefault(oid, []).append(p)
                else:
                    sc.scan_path(p)
                    files += 1
                    unreadable += 1
            for oid, data in read_blobs(list(by_oid)):
                for p in by_oid[oid]:
                    files += 1
                    if not sc.scan_file(p, data):
                        unreadable += 1
            tree_hits_n, tree_allowed = len(sc.hits), sc.allowed
            _print_hits(sc)
        commits = 0
        if args.ranges:
            shas = []
            for rng in args.ranges:
                shas += [s for s in reversed(git(["rev-list"] + rng.split()).split()) if s not in shas]
            commits = len(shas)
            for sha in shas:
                before = len(sc.hits)
                sc.scan_message(git(["log", "-1", "--format=%B", "--no-show-signature", sha]), sha)
                for p in new_paths(sha):
                    sc.scan_path(p)
                patch = git(["diff-tree", "-p", "-U0", "--cc", "-M", "--root", "--no-color", "--no-ext-diff",
                             "--no-textconv", "--no-commit-id", sha])
                for p, ln, text in patch_added_lines(patch):
                    sc.scan_text(p, text, sc.redact(p), line_base=ln)
                if len(sc.hits) > before:
                    _print_hits_slice(sc, before, "[{}] ".format(sha[:7]))
    except ScanError as exc:
        say("整树检查出错（{}），这次不算查过。 / Scan failed ({}); this run does not count as a check.".format(exc, exc))
        return 2

    if deep:
        out("候选名单 {} 条：词典去掉 {}、太短去掉 {}、变量名去掉 {}，剩 {} 条；人工名单 {} 条。".format(
            raw_cands, by_dict, by_short, len(var_notes), len(cands), len(listed)))
        if not args.no_public_filter:
            out("名单里有 {} 条被公开词过滤去掉。".format(public_n))
        for masked, n in var_notes:
            out("变量名那一道去掉：{}  出现 {} 行".format(masked, n))
        if args.no_self_allow:
            out("本人放行 0 处（已用 --no-self-allow 关掉）")
        else:
            out("本人放行 {} 处".format(sc.self_count))
    if args.tree is not None:
        out("扫了 {} 个文件（{} 个看不了内容），命中 {} 条，放行 {} 条".format(
            files, unreadable, tree_hits_n, tree_allowed))
    if args.ranges:
        out("扫了 {} 个提交，命中 {} 条，放行 {} 条".format(commits, len(sc.hits) - (tree_hits_n if args.tree is not None else 0),
                                                  sc.allowed - (tree_allowed if args.tree is not None else 0)))
    return 1 if sc.hits else 0


def _print_hits_slice(sc, start, prefix):
    sub = Scanner.__new__(Scanner)
    sub.hits = sc.hits[start:]
    _print_hits(sub, prefix)


# ---- 装钩子 ------------------------------------------------------------------------------------

_IS_PUBLIC_AWK = r"""
function hexv(c) { return index("0123456789abcdef", c) - 1 }
function hit(s) { return s ~ re }
{ u = (NR > 1 ? u "\n" : "") $0 }
END {
  re = "([:/]em917/livecuedesk|[:/]em917/tiktok-live-translator)(\\.git)?([^a-z0-9._~-]|$)"
  gsub(/^[ \t\r\n]+/, "", u); gsub(/[ \t\r\n]+$/, "", u)
  if (u == "") { print 1; exit }
  u = tolower(u)
  for (iter = 0; iter < 8; iter++) {
    out = ""; changed = 0; s = u
    while (match(s, /%[0-9a-f][0-9a-f]/)) {
      v = hexv(substr(s, RSTART + 1, 1)) * 16 + hexv(substr(s, RSTART + 2, 1))
      if (v >= 1 && v < 128) { out = out substr(s, 1, RSTART - 1) sprintf("%c", v); changed = 1 }
      else out = out substr(s, 1, RSTART + 2)
      s = substr(s, RSTART + 3)
    }
    u = tolower(out s)
    if (!changed) break
  }
  gsub(/\\/, "/", u); gsub(/\/+/, "/", u)
  n = split(u, seg, "/"); lit = ""; res = ""; top = 0; m = 0
  for (i = 1; i <= n; i++) {
    if (seg[i] == ".") continue
    lit = (m++ ? lit "/" : "") seg[i]
    if (seg[i] == ".." && top > 0) top--
    else stk[++top] = seg[i]
  }
  for (i = 1; i <= top; i++) res = (i > 1 ? res "/" : "") stk[i]
  print (hit(lit) || hit(res)) ? 1 : 0
}
"""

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

# 认公开仓库：和 tools/prepush_realnames.py 的 _normalized_forms / _looks_public 一步一步对应（改一处要改两处）。
# 地址先规整再认：小写、百分号解码、反斜杠当斜杠、连续斜杠并成一个、去掉 /./，再各看一遍「保留 /../」和
# 「消掉 x/../」两个写法；里面出现 em917/新旧仓库名 且后面是结尾或标点就算公开。拿不准按公开算：awk 缺了也当公开。
is_public() {
  [ -z "$1" ] && return 0
  r=$(printf '%s' "$1" | LC_ALL=C awk '__AWK__') || return 0
  [ "$r" = 0 ] && return 1
  return 0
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
""".replace("__AWK__", _IS_PUBLIC_AWK).replace("__MARKER__", HOOK_MARKER).replace("__CONFIRM__", CONFIRM_WORD)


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
    ap.add_argument("--tree", nargs="?", const="HEAD", default=None, metavar="REV",
                    help="整树模式：扫这个提交（默认 HEAD）里每个被跟踪文件的内容和路径")
    ap.add_argument("--deep", action="store_true",
                    help="深查：加候选名单（带过滤）、形状检查、放行表；和 --tree、--range 一起用")
    ap.add_argument("--candidates", help="候选名单路径（默认 tlt-dev 目录下的 realnames-candidates.txt）")
    ap.add_argument("--dict", help="词典路径（默认 /usr/share/dict/words）")
    ap.add_argument("--allow", help="放行表路径（默认读环境变量 TLT_REALNAMES_ALLOW，再默认 tlt-dev 目录下的 realnames-allow.txt）")
    ap.add_argument("--no-public-filter", action="store_true",
                    help="关掉公开词过滤（候选名单里整条等于公开平台名、产品名那样的词本来会被去掉）")
    ap.add_argument("--no-self-allow", action="store_true", help="关掉主播本人放行")
    ap.add_argument("--install", action="store_true",
                    help="把钩子装进 --repo（默认当前目录）的 .git/hooks/pre-push，脚本拷到仓库外")
    ap.add_argument("--repo", help="--install 装到哪个仓库（默认当前目录）")
    args = ap.parse_args(argv)

    if args.install:
        return install(args.repo)

    if args.tree is not None or args.deep:
        return run_scan(args)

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
