# 推送前扫真名：给维护者的说明

这个仓库是公开的，推上去的东西删不干净。真实的主播账号名、品牌名、店铺名不进仓库，测试和文档里的例子一律虚构
（`acme` 这类）。`tools/prepush_realnames.py` 是一个 git pre-push 钩子：每次推送前拿本机名单扫一遍这次要推的
提交，扫到就不推。**往公开仓库推，没有名单也不推。**扫什么（提交说明、新增行、新路径、标签说明、分支名和标签名）、
匹配规则、退出码以 `tools/prepush_realnames.py` 的头注释和 `tests/test_prepush_realnames.py` 为准。

名单不在仓库里，也不该在任何仓库里。每台开发用的电脑自己放一份。

## 松紧：看往哪推

钩子拿到的远端地址决定松紧。地址是 `EM917/tiktok-live-translator`（带不带 `.git`、大小写、斜杠怎么写都先规整）
的就是公开仓库，`-private` 的备份仓库不是；**拿不准按公开算**，找不到 `awk` 也按公开算。

| 情况 | 退出码 | 推不推 |
|---|---|---|
| 公开仓库，没有命中 | 0 | 推 |
| 公开仓库，命中 | 1 | 不推，只报第几个提交、哪个文件、几处，不印命中的词 |
| 公开仓库，扫的时候出错 | 2 | 不推 |
| 公开仓库，没设 `TLT_REALNAMES`、名单不存在或是空的 | 3 | **不推** |
| 公开仓库，找不到钩子要调的脚本或能用的 Python | 1 | **不推**：不能因为环境坏了就放行 |
| 公开仓库，只删远端分支 / 标签 | 0 | 推：删东西没有新内容要查，只提醒一句 |
| 别的远端（比如私有备份仓库） | 0 | 推，只提醒一句「没扫」 |

CI、别人的克隆没有名单：往公开仓库推同样会被拦。私有备份仓库上已有的提交不算已公开：先推到私有备份、再推公开仓库，
那些提交照样要扫。

### 逃生口：`TLT_REALNAMES_SKIP=I-KNOW`

只在这种情况下用：名单工具本身坏了、或名单暂时拿不到，**而且你已经亲手把这次要推的内容对过真名**，又确实必须
现在推。它不是「嫌麻烦」的开关。

- 手敲在那一条命令前面（`TLT_REALNAMES_SKIP=I-KNOW git push origin <分支>`），只管这一次；不要 `export`，
  不要写进 shell 配置、脚本或别人的命令里。
- **只在真终端里有效**：钩子会再打开 `/dev/tty` 当场让你输入确认词；代理、脚本、CI 跑的推送一律无效，
  按没写逃生口处理（没名单拒绝，有名单照扫）。如果代理跑在你自己的真终端里，确认提示会弹在你的终端上，
  推送会停着等你，不是出错。
- 用了它就不扫名单：这次推送的真名完全靠你自己把关。`git push --no-verify` 同样整个跳过钩子，用的场合和上面一样。
- 这道关防的是顺手和误用，防不了有意造一个伪终端、或直接用 `--no-verify` 的人。

## 名单

纯文本、UTF-8，每行一个；空行和 `#` 开头的行忽略；一个字符的条目不用（会命中几乎每一行）。用环境变量
`TLT_REALNAMES` 指它的路径。

- 放在仓库外、iCloud 桌面外。macOS 上推荐 `~/Library/Application Support/tlt-dev/realnames.txt`，
  目录 700、文件 600。
- 收什么：主播账号名、品牌名（词表文件名和显示名）、店铺名。名字里有分隔的，照有分隔的写一条就够
  （分隔符换成别的、或者省掉，都由脚本认）；反过来不行：只写连在一起的 `acmefictionalshop`，挡不住
  `acme_fictional_shop`。太短（不到 4 个字符）或就是一个常见词的不收，不然每次推送都误报。
- 名单本身不贴进任何对话、日志、PR、提交说明。要说它有多少条，只说条数。

## 装法（macOS）

在要装的仓库里跑一条命令（不装任何东西到仓库的工作目录里，名单永远不进仓库）：

```sh
python3 tools/prepush_realnames.py --install              # 装到当前仓库
python3 tools/prepush_realnames.py --install --repo <路径>  # 或指定一个仓库
```

它做两件事：把钩子写进该仓库的 `.git/hooks/pre-push`（同一个仓库的所有 worktree 共用这一份；原来
别人写的钩子会改名留着，不覆盖），再把脚本拷到仓库外的 `~/Library/Application Support/tlt-dev/pre-push.py`
（目录 700）。钩子调用的是这份拷贝，不是工作目录里的 `tools/prepush_realnames.py`：推一个还没有这个
文件的旧分支时，钩子照样能跑。**它不建名单**，名单自己放：

```sh
touch "$HOME/Library/Application Support/tlt-dev/realnames.txt"
chmod 600 "$HOME/Library/Application Support/tlt-dev/realnames.txt"   # 然后用编辑器填名单
```

钩子找 Python 的办法和顺序写在 `tools/prepush_realnames.py` 的钩子模板里；脚本或 Python 找不到时，往公开仓库推会被拒绝。
`tools/prepush_realnames.py` 改过以后，在仓库里重跑一次 `--install` 就把新的拷过去。

### 装好以后验一次

不用真推。临时名单里放一个虚构的词，在一个临时分支上提交一处带这个词的改动，再像 git 那样直接调钩子：

```sh
printf 'quillmoss_demo\n' > /tmp/test-names.txt
git switch -c tmp/hook-demo
echo 'HOST = "Quillmoss_Demo"' > demo_fixture.py && git add demo_fixture.py && git commit -m demo
echo "refs/heads/tmp/hook-demo $(git rev-parse HEAD) refs/heads/tmp/hook-demo 0000000000000000000000000000000000000000" \
  | TLT_REALNAMES=/tmp/test-names.txt "$(git rev-parse --git-common-dir)/hooks/pre-push" origin https://github.com/EM917/tiktok-live-translator.git
# 钩子的第二个参数要是公开仓库的地址（这里照实写），应该打印「文件 demo_fixture.py  命中 1 处」，
# 退出码 1。验完删掉临时分支和临时名单。
```

### Windows

git 在 Git Bash 里跑钩子，生成的钩子照样能用。把环境变量 `TLT_DEV_DIR` 设成仓库外的一个目录
（比如 `%APPDATA%\tlt-dev`），`--install` 和钩子都认它，名单默认也放那里。

## 命中了怎么办

- 还没推过的提交：改掉那几处，用 `git commit --amend` 或 `git rebase` 改写，再推。已经推过的历史不改写。
- 命中的报告里不会印出逃生口的写法，免得被照抄；要不要用，看上面「逃生口」一节的条件，自己判断。
- 报告里不给命中的词，只给提交、文件和处数；对着名单在那个文件里搜，看是哪一个词。
- 确认是误报（虚构的词碰巧和名单里的某条撞上）：优先把测试里那个虚构词改掉；名单里某条老误报，就把它
  从名单里拿掉或写得更具体。实在要推，才用上面的逃生口，一次一条命令。

## 手动扫一段提交

不经 git、不推，直接扫一段提交（按往公开仓库推的标准：没名单一样拒绝）（比如推一个已经攒了很多提交的分支之前先看一眼）：

```sh
TLT_REALNAMES="$HOME/Library/Application Support/tlt-dev/realnames.txt" \
  python3 tools/prepush_realnames.py --range origin/main..HEAD
```

`--range` 可以写多次。只扫提交，不扫 PR 标题和正文：PR 的标题、正文写之前自己对一遍名单。

## 整树检查和深查

上面的钩子只挡「这次要推的新东西」。要把**整棵树**过一遍，或者把一段提交（包括提交说明）用更严的标准过一遍，
用同一个脚本的手动参数。**它们都是手动跑的，不挡推送；不带它们时脚本的行为（也就是钩子的行为）不变。**

```sh
# 整树：默认 HEAD，也可以写别的提交
python3 -I tools/prepush_realnames.py --tree [<提交>]
# 深查：加候选名单（带过滤）、形状检查、本人放行、放行表；可以和 --tree、--range 一起用
python3 -I tools/prepush_realnames.py --tree --deep
python3 -I tools/prepush_realnames.py --range <旧>..<新> --deep      # 一段提交：提交说明、新路径、新增的行
python3 -I tools/prepush_realnames.py --tree HEAD --range <旧>..<新> --deep   # 两样一起
```

- 要查所有分支写成 `--range=--all`（等号连着写；`--range --all` 会被参数解析器当成两个参数，退出码 2）。
- 名单从哪来：`TLT_REALNAMES`（或 `--names`）那份**原样用、不过滤**（人挑过的）；没有就用候选名单
  `--candidates`（默认 `~/Library/Application Support/tlt-dev/realnames-candidates.txt`），读进来后会过滤掉常见词、
  公开词、短词和在树里当变量名大量出现的词。两份都没有：退出码 2，「这次不算查过」。
- 公开词表 `PUBLIC_WORDS` 只放任何人都知道的公开名字，不放任何主播、店铺、品牌、观众的名字，也不放可能当人名、
  昵称用的词（如 claude、gemini、mac）；要加词要改脚本里那张表。
- 本人放行：候选名单里和 `git config user.name` / `user.email` / `origin` 账号**完全相等**的条目放行，
  值只在内存里，不打印、不写文件，只管候选名单。`--no-self-allow` 关掉它。
- 形状检查（账号链接、`@账号`、邮箱、手机号、本机路径、私有链接、长编号）和它们的放行条件看
  `tools/prepush_realnames.py` 里 `FAKE_ACCOUNTS`、`FAKE_PREFIXES`、`SAFE_EMAIL_*` 一带的常量。
  **本机当前登录名永远不放行。**
- 放行表：`--allow <路径>`，默认读 `TLT_REALNAMES_ALLOW`，再没有就是
  `~/Library/Application Support/tlt-dev/realnames-allow.txt`；脚本只读它、不写它。每行
  `<文件路径><Tab><行号><Tab><类别><Tab><打码后的词><Tab><理由>`，`#` 开头是注释。**文件、行号、类别、打码四样都对上
  才放行**；那一行挪了位置，放行就失效、照报，要重判。
- 输出里每条命中是 `<文件>:<行号>  <类别>  <打码>`，原词一个字也不出现；退出码：0 没有命中；1 有命中；
  2 出错，或深查下没有名单。

**查不出的：** 词典里收了的普通词做的店名、品牌名；不到 4 个字母的英文名字；名单里没有的人；拼音缩写、昵称；
图片里的字；真直播的句子、商品名、照真页面记的笔记。这些只能人读，所以样本和截图要整份换成编的，图片要人看。
形状检查还查不出：不带斜杠结尾的本机路径、行首的 `@名字`（当装饰器）；提交说明里的署名行邮箱每个提交各报一条。

整树检查和深查不挡推送，真正挡推送的是装好的钩子。改仓库名之前，要先把新名字加进钩子认公开仓库的那两处并重装，
不然往新地址推时它不扫。

## 仓库里已经有的真名

钩子只挡新加的。main 上已经有的（以及历史里的）按「改当前文件、不改历史」处理，由人逐处决定怎么换成
虚构的；不在这个工具里自动改。

## English summary

This repo is public, so a real streamer, brand or shop name pushed here cannot be fully removed. The pre-push
hook scans the commits about to be pushed against a local names list that never lives in any repository, and
refuses a push to the public repo when the list is missing or a name matches (matched words are never printed).
Other remotes are not scanned. The escape hatch `TLT_REALNAMES_SKIP=I-KNOW` only works in a real terminal
and is for broken tooling only; install and usage are described above.
