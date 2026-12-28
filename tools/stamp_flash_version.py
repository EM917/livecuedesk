#!/usr/bin/env python3
"""把仓库根目录 VERSION 里的号，盖进闪购页面脚本里的两处版本号。

用法：python3 -I tools/stamp_flash_version.py [--check] [--root <目录>] [--git-ref <标签或提交>]

两处：
  1. 文件头 `// @version      x.y.z`
  2. 正文里 `const VERSION = 'x.y.z';`

不带 --check：盖。只替换这两处的号，别的字节不动。只许往大跳，也不许低于 0.10.0
（同传那边 app_version >= 0.10.0 才带请求编号）。
--check：只看两处是不是都等于 VERSION。0 = 一样，1 = 不一样，2 = 读不出或格式不对。
--git-ref：只能和 --check 一起用，不读工作区，改读那个标签或提交里的两个文件。
退出码 2 也用于各种读不到、格式不对、只许往大跳被拒。
除了仓库里的 app/stdio.py，只用标准库。
"""
import argparse
import os
import re
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # -I 不会放脚本所在的目录
from app.stdio import harden_stdio  # noqa: E402

# 重定向、接管道时（Windows 上默认编码是 ANSI 代码页 + strict），中文那一行不该让工具自己崩掉：见 app/stdio.py
harden_stdio()

SCRIPT_REL = "flash/tiktok-flash-sale-autoroll.user.js"
HEADER_RE = re.compile(r"^(// @version\s+)(\S+)\s*$", re.M)
CONST_RE = re.compile(r"^(\s*const VERSION = ')([^']+)(';)", re.M)
SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+$")
MIN_VERSION = (0, 10, 0)


class Fail(Exception):
    pass


def parse(ver):
    return tuple(int(p) for p in ver.split("."))


def read_version(text):
    ver = text.strip()
    if not SEMVER_RE.match(ver):
        raise Fail("VERSION 不是 数字.数字.数字：%r" % ver[:40])
    return ver


def find_spots(js):
    hs = list(HEADER_RE.finditer(js))
    cs = list(CONST_RE.finditer(js))
    if len(hs) != 1:
        raise Fail("页面脚本里 @version 找到 %d 处，应当正好 1 处" % len(hs))
    if len(cs) != 1:
        raise Fail("页面脚本里 const VERSION 找到 %d 处，应当正好 1 处" % len(cs))
    return hs[0], cs[0]


def git_show(root, ref, rel):
    try:
        r = subprocess.run(["git", "-C", root, "show", "%s:%s" % (ref, rel)],
                           capture_output=True, check=False)
    except OSError as e:
        raise Fail("跑不了 git：%s" % e) from None
    if r.returncode != 0:
        raise Fail("读不到 %s:%s" % (ref, rel))
    try:
        return r.stdout.decode("utf-8")
    except UnicodeDecodeError:
        raise Fail("%s:%s 不是 UTF-8" % (ref, rel)) from None


def read_file(path):
    try:
        with open(path, "rb") as f:
            return f.read().decode("utf-8")
    except OSError as e:
        raise Fail("读不到 %s：%s" % (path, e.strerror)) from None
    except UnicodeDecodeError:
        raise Fail("%s 不是 UTF-8" % path) from None


def main(argv=None):
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser(description="把 VERSION 盖进闪购页面脚本的两处版本号")
    ap.add_argument("--check", action="store_true", help="只检查，不写")
    ap.add_argument("--root", default=os.path.dirname(here), help="仓库根目录（默认是本脚本的上一级）")
    ap.add_argument("--git-ref", default=None, help="只能和 --check 一起用：读这个标签或提交里的文件")
    args = ap.parse_args(argv)
    try:
        if args.git_ref is not None and not args.check:
            raise Fail("--git-ref 只能和 --check 一起用")
        root = args.root
        js_path = os.path.join(root, SCRIPT_REL)
        if args.git_ref is not None:
            version = read_version(git_show(root, args.git_ref, "VERSION"))
            js = git_show(root, args.git_ref, SCRIPT_REL)
        else:
            version = read_version(read_file(os.path.join(root, "VERSION")))
            js = read_file(js_path)
        h, c = find_spots(js)
        old_h, old_c = h.group(2), c.group(2)
        if args.check:
            if old_h == version and old_c == version:
                print("ok %s" % version)
                return 0
            print("不一样：@version = %s，const VERSION = %s，VERSION = %s" % (old_h, old_c, version))
            return 1
        if old_h == version and old_c == version:
            print("already %s" % version)
            return 0
        if parse(version) < MIN_VERSION:
            raise Fail("新号 %s 小于 0.10.0，不盖" % version)
        try:
            cur = max(parse(old_h), parse(old_c))
        except ValueError:
            raise Fail("页面脚本里现在的号不是 数字.数字.数字（%s / %s），不盖" % (old_h, old_c)) from None
        if parse(version) < cur:
            raise Fail("新号 %s 比页面脚本现在的号小，只许往大跳，不盖" % version)
        # 从后往前替换，位置不乱
        spots = sorted([(h.start(2), h.end(2)), (c.start(2), c.end(2))], reverse=True)
        out = js
        for s, e in spots:
            out = out[:s] + version + out[e:]
        d = os.path.dirname(js_path)
        fd, tmp = tempfile.mkstemp(prefix=".stamp-", dir=d)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(out.encode("utf-8"))
            try:
                os.chmod(tmp, os.stat(js_path).st_mode & 0o7777)
            except OSError:
                pass
            os.replace(tmp, js_path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise
        print("stamped %s -> %s" % (old_h, version))
        return 0
    except Fail as e:
        print("错误：%s" % e, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
