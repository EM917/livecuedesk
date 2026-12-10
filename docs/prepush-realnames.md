# 推送前扫真名：给维护者的说明

这个仓库是公开的，推上去的东西删不干净：提交历史、PR 页面、别人的 fork 都留着。真实的主播账号名、
品牌名、店铺名不进仓库，测试和文档里的例子一律虚构（`acme` 这类）。以前靠推之前手动扫一遍，漏一次
就公开了。`tools/prepush_realnames.py` 是一个 git pre-push 钩子：每次推送前拿本机名单扫一遍这次要推的
提交，扫到就不推。**往公开仓库推，没有名单也不推**（见下面「松紧」）。

名单不在仓库里，也不该在任何仓库里。每台开发用的电脑自己放一份。

## 扫什么

这次要推、远端还没有的每个提交：

- 提交说明；
- diff 里新增的行。删掉的行不扫：删真名正是要做的事；
- 新加、改名、复制出来的文件路径（比如 `profiles/<主播>.txt`）；
- 推附注标签时，标签说明；
- 分支名、标签名本身（比如 `refs/heads/<某主播>-test`；命中时只报「分支名/标签名」，不打印名字）。

二进制文件的内容不扫（扫不了）；二进制文件的路径照扫。

合并提交只看合并时自己写的那部分（git 的 `--cc`）：把 main 合进分支、或者 rebase 到新 main 上再推，
main 上早已公开的内容不会再挡一次。本机知道的**公开仓库**的远端分支上已有的提交都不重扫。私有备份仓库的分支不算已公开：先推到私有备份、
再推公开仓库（包括直接用地址推），那些提交照样要扫。

匹配不分大小写、按子串。词内部的分隔符（连字符、下划线、点、空格，连着几个也算一处）彼此通用，
也可以省掉：名单里写 `acme-fictional-shop`，`acme_fictional_shop`、`Acme Fictional Shop`、
`AcmeFictionalShop` 都算命中；词两头的分隔符不算。同一处只算一个词。命中时只打印「第几个提交（按旧到新数，括号里是短号）、哪个文件、命中几处」，
**命中的词本身一个字也不打印**（连首字母和长度都不给）；路径里带着名单里的词的，那一段换成 `<*>`。
名单原文不出现在输出里。想知道是哪个词，对着名单和那个文件自己查。

## 松紧：看往哪推

钩子拿到的远端地址决定松紧。地址是 `EM917/tiktok-live-translator`（`https://github.com/...`、
`git@github.com:...`，带不带 `.git` 都算，不分大小写）的就是公开仓库；`-private` 的备份仓库不是。
认之前先把地址规整：百分号转义解开、连续斜杠并成一个、去掉 `/./`、消掉 `x/../`、不管结尾有几个斜杠和有没有
`.git`，所以 `.../EM917/./tiktok-live-translator.git//`、`.../EM917/x/../tiktok-live-translator`、`%2F` 之类的写法
一样算公开。**拿不准按公开算**（宁可多扫，不可漏扫）：规整完里面出现「`EM917/` 加新旧两个仓库名之一」、后面接的是结尾或标点，
就算公开；名字后面还有别的字（`-private`、`2`、`.bak`）的不算。Python 工具和钩子里的 shell 用同一套步骤，有测试对着同一批地址比结论。
地址是空的、看不出往哪推，按公开算。钩子认地址要用 `awk`（macOS、Linux、Git for Windows 都自带）；找不到 `awk` 时一律按公开算。

| 情况 | 退出码 | 推不推 |
|---|---|---|
| 公开仓库，没有命中 | 0 | 推 |
| 公开仓库，命中 | 1 | 不推 |
| 公开仓库，扫的时候出错（git 读不出提交等） | 2 | 不推（这是挡真名的闸，宁可多挡一次） |
| 公开仓库，没设 `TLT_REALNAMES`、名单不存在或是空的 | 3 | **不推**，中英各一两句说明怎么补名单 |
| 公开仓库，找不到钩子要调的脚本，或找不到能用的 Python（3.9 以上） | 1 | **不推**：不能因为环境坏了就放行（这时连删分支也拦：脚本不在，看不出这次推的是什么） |
| 公开仓库，只删远端分支 / 标签（`git push origin --delete <分支>`、`:<标签>`），本地提交号全是 0 | 0 | **推**：删东西没有新内容要查，不需要名单，只提醒一句 |
| 公开仓库，同一次推送里删分支、同时还推了别的新内容 | 同上几行 | 照旧：没名单拒绝（3），有名单就扫新内容 |
| 别的远端（比如私有备份仓库） | 0 | 推，只提醒一句「没扫」 |
| 公开仓库，那一条命令前写了 `TLT_REALNAMES_SKIP=I-KNOW`，**在真终端里**并当场敲对确认词 | 0 | 推，提醒一句「跳过了」 |
| 同上，但不是真终端（代理、脚本、CI），或确认词敲错 | 照没写逃生口算 | 逃生口无效，说明原因，照旧要名单、照旧扫 |

CI、别人的克隆没有名单：往公开仓库推同样会被拦。要推的人先建好名单（哪怕只有几个词）。

### 逃生口：`TLT_REALNAMES_SKIP=I-KNOW`

只在这种情况下用：名单工具本身坏了、或名单暂时拿不到，**而且你已经亲手把这次要推的内容对过真名**
（比如手动对着名单搜了一遍），又确实必须现在推。它不是「嫌麻烦」的开关。

- 必须手敲在那一条命令前面，值必须正好是 `I-KNOW`：
  `TLT_REALNAMES_SKIP=I-KNOW git push origin <分支>`。只管这一次。
- **只在真终端里有效**：钩子会再打开 `/dev/tty`（git 把标准输入拿去传 ref 行，所以确认不走标准输入），
  要求它是一个真的终端，并当场让你输入确认词 `live-translator`（仓库名的后半段），敲对才放行。
  打不开 `/dev/tty`、它不是终端（代理、脚本、CI 跑的推送）、或确认词敲错，一律无效：钩子说明原因，
  然后按没写逃生口处理（没名单拒绝，有名单照扫）。
- 不要 `export`，不要写进 shell 配置、脚本或别人的命令里；钩子每次推送都重新看环境变量。
- 用了它就不扫名单：这次推送的真名完全靠你自己把关。
- `git push --no-verify` 是 git 自带的绕过方式，同样整个跳过钩子；用的场合和上面一样。
- 这道关防的是顺手和误用，防不了有意造一个伪终端、或直接用 `--no-verify` 的人。
  / This check guards against convenience and misuse; it cannot stop someone who deliberately fakes a
  terminal or uses `--no-verify`.
- 如果代理本身就跑在你的真终端里（比如命令行版的代理），钩子会在你的终端上弹出确认提示并等你；
  那条推送命令在你回答前会一直停着，不是出错。 / If an agent runs inside your real terminal, the prompt
  appears there and the push waits for you; that is not a failure.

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

钩子找 Python 的顺序：仓库里 `.venv/bin/python`、`.venv/bin/python3`、`/usr/bin/python3`、`PATH` 里的 `python3`，取第一个
能跑的（3.9 以上）；钩子里不写死任何 Python 路径。脚本或 Python 找不到时，往公开仓库推会被拒绝（见上表）。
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

上面的钩子只挡「这次要推的新东西」。要把**整棵树**（某个提交里每个被跟踪文件的内容和路径）过一遍，或者
把一段提交（包括提交说明）用更严的标准过一遍，用同一个脚本的两个手动参数。**它们都是手动跑的，不挡推送；
不带它们时脚本的行为（也就是钩子的行为）和上面写的一模一样。**

```sh
# 整树：默认 HEAD，也可以写别的提交
python3 -I tools/prepush_realnames.py --tree [<提交>]
# 深查：加候选名单（带过滤）、形状检查、本人放行、放行表；可以和 --tree、--range 一起用
python3 -I tools/prepush_realnames.py --tree --deep
python3 -I tools/prepush_realnames.py --range <旧>..<新> --deep      # 一段提交：提交说明、新路径、新增的行
python3 -I tools/prepush_realnames.py --tree HEAD --range <旧>..<新> --deep   # 两样一起
```

- `--range` 和 `--deep` 能一起用，也认 `--allow`。`--range` 可以写多次，每个值是 `git rev-list` 认的写法
  （`A..B`、`B` 等）。要查所有分支写成 `--range=--all`（等号连着写；`--range --all` 会被参数解析器当成两个参数，退出码 2）。
- 没有「只查提交说明」的开关：范围模式一律查提交说明、新加的路径、新增的行。要只看提交说明，从输出里挑
  以 `[<短号>] 提交说明  ` 开头的那几行（提交说明的命中都写成这个样子）。
- 范围模式下「变量名那一道」数的是当前目录 `HEAD` 那棵树，不是范围里的每个提交。
- 输出走标准输出；出错和「没有名单」走标准错误。

### 名单从哪来

1. `TLT_REALNAMES`（或 `--names`）指的那份：有就用，**原样用，不过滤**（那是人挑过的）。
2. 候选名单：`--candidates <路径>`，默认 `~/Library/Application Support/tlt-dev/realnames-candidates.txt`。
   读进来以后依次去掉：
   - **词典里有的词，只认词典里全小写的写法**（`--dict <路径>`，默认 `/usr/share/dict/words`）。词典里大写开头的
     （多半是人名、地名）不拿来去名单词。词典不存在就不做这一道，并打一句「没有词典，这一道没做（会多报）」。
   - 去掉分隔符以后短于 4 个字的；含汉字的词不按这条去，两三个字的中文名照样留着。
   - **公开词**（第四道，最先做）：脚本里写死一张公开的词表（`PUBLIC_WORDS`：直播平台和别的平台的名字和域名、店铺功能的叫法、
     这个项目和闪购程序自己的新旧名字、翻译和模型服务的名字、浏览器和系统的名字）。候选名单里的一条，**整条**（不分大小写、
     去掉首尾空白以后）正好等于表里某个词才去掉；只是包含、只是开头一样都不去。输出里只报个数
     （`名单里有 N 条被公开词过滤去掉。`）。`--no-public-filter` 关掉它，关掉后行为和没有这道过滤时一样，也不打那一行。
     这道只管候选名单，不管 `TLT_REALNAMES` 那份，也不进推送前钩子那条老路。表里只放任何人都知道的公开名字，
     不放任何主播、店铺、品牌、观众的名字，也不放可能当人名、小名、昵称用的词（如 claude、gemini、mac），
     不放这棵树别处从没提过的词；要加词要改脚本里那张表。
   - 在被扫的那棵树里当**变量名**出现在 20 行以上的：只数 `.py`（用 `tokenize` 只数 `NAME` 记号）和
     `.js`、`.mjs`、`.sh`（先去掉注释和引号里的内容）里不在字符串、不在注释里的位置。被这一道去掉的词打码列在
     输出里（`变量名那一道去掉：<打码>  出现 N 行`），要有人看一遍。
3. 两份都没有：退出码 2，「这次不算查过」。

### 本人放行（看得见、能关）

运行时读 `git config user.name`、`user.email` 和 `origin` 地址里的账号名。候选名单里和这些
**去掉分隔符、不分大小写完全相等**的条目放行：全名、全名按空格拆开的每一段（4 个字以上的）、邮箱、邮箱 `@`
前那段、账号名；邮箱形状检查里等于本人邮箱的也放。别的都不放（不按「含有」放）。这些值只在内存里，不打印、
不写文件。只管候选名单；`TLT_REALNAMES` 那份是人挑过的，不放行。读不到就不放行。

输出里倒数第二行写 `本人放行 N 处`（N 是被放过的命中处数）；`--no-self-allow` 关掉它，关掉后那几处照报，
这一行写 `本人放行 0 处（已用 --no-self-allow 关掉）`。

### 形状检查（`--deep`）

每类命中都算没过，除非落在放行条件里。

| 类 | 认什么 | 放行条件 |
|---|---|---|
| 账号链接 | 以 `tiktok.com/@` 开头的账号链接 | 名字**整段**是脚本里写的编的账号之一，或整段以 `demo_`、`test_`、`fake_`、`example_`、`zz` 开头。不按「含有」放 |
| 不带链接的 `@账号` | `@` 后面 3–30 个字母数字下划线点；前面不是邮箱本地部分，后面不是 `/`（npm 包；但 `@名字/video`、`@名字/live` 后面不是字母数字下划线横线、也不是「点加字母数字」的照报（斜杠、问号、引号、空白、行尾、右括号、反引号、逗号、句号等都算；`/videos`、`/live-server`、`/video.js` 这类包名不报），这是平台的相对链接 `/@账号/video/…`、`/@账号/live`），不是行首的 `@`（装饰器） | 同上 |
| 邮箱 | 普通邮箱写法 | 域名是 `example.com/.org/.net`、`*.example`、`*.test`、`*.invalid`、`localhost`、`users.noreply.github.com`；或等于本人邮箱（受 `--no-self-allow` 管） |
| 手机号 | `+` 加 8–15 位数字（可夹一个空格或横线）；或中国大陆 11 位（1 开头、第二位 3–9） | 全是同一个数字，或含 7 个连着的 0 |
| 本机路径 | `/Users/<段>/`、`/home/<段>/`、`C:\Users\<段>\` | 段是 `x someone me you runner user username name USER $USER ${USER}` 或用尖括号括起来的；**本机当前登录名永远不放行** |
| 私有链接 | 飞书（`feishu`、`larksuite`）的链接；指向闪购私有仓库、同传私有备份仓库的链接 | 无 |
| 长编号 | 15 位以上的连续数字 | `1` 加 6 个以上 `0` 加最多 4 位、全是同一个数字、含 `1234567890` |

路径（文件名）同样过名单和形状。二进制文件（含 NUL 字节）只查路径，最后一行数一下有几个「看不了内容」。

### 放行表

`--allow <路径>`，默认读环境变量 `TLT_REALNAMES_ALLOW`，再没有就是
`~/Library/Application Support/tlt-dev/realnames-allow.txt`；不存在就是空表。脚本只读它、不写它。每行：

```
<文件路径><Tab><行号><Tab><类别><Tab><打码后的词><Tab><理由>
```

`#` 开头是注释。**文件、行号、类别、打码四样都对上才放行**；那一行挪了位置，放行就失效、照报，要重判。
路径命中的行号写 `路径`、类别写 `路径`；提交说明里的命中，文件写 `提交说明`、行号写**提交短号**（7 位，和输出里方括号 `[<短号>]` 一样；不同提交的命中不能互相放行）。

### 输出和退出码

每条命中一行：`<文件>:<行号>  <类别>  <打码>`；路径命中写 `<打码后的路径>  路径  <打码>`。打码：3 个字以内的词（中文英文都算字数）整个打成星号、只留长度（`**`、`***`），更长的是首字母加
`*` 加长度（例如 `z*16`），原词一个字也不出现；路径里名单上的词和形状命中的那段换成 `<*>`。倒数几行：
候选名单各道去掉了几个、被公开词过滤去掉了几条、变量名那一道去掉的词（打码）、`本人放行 N 处`，最后一行
`扫了 N 个文件（M 个看不了内容），命中 K 条，放行 J 条`（范围模式是 `扫了 N 个提交，命中 K 条，放行 J 条`）。
退出码：0 没有命中；1 有命中；2 出错，或深查下没有名单。

**查不出的：** 词典里收了的普通词做的店名、品牌名；不到 4 个字母的英文名字；名单里没有的人；拼音缩写、昵称；图片里的字；真直播的句子、商品名、照真页面记的笔记、日期和数字——这些只能人读。名单是候选名单加过滤，过滤会漏：常见人名要是只以小写写法出现在词典里，也会被去掉。所以样本和截图要整份换成编的，图片要人看。

**形状检查还有几处查不出、先留着（已知）：** 不带斜杠结尾的本机路径（`/Users/<登录名>` 后面直接是引号或行尾）不拦；行首的 `@名字` 一律当装饰器、不拦；
提交说明里的署名行邮箱（`Co-Authored-By`）每个提交各报一条；变量名那一道会去掉 3 个词（见输出里「变量名那一道去掉」几行，要人看一遍）。

**什么时候跑、能不能绕过：** 整树检查和深查都是手动跑的，不挡推送。第 2 步只在收尾时对主分支的头跑一次；旁支、杂物目录里的草稿、桌面上的回执都不扫。真正挡推送的是装好的推送前钩子：往公开仓库推、本机又没有人挑过的名单时，它拒推。改仓库名之前，要先把新名字加进它认公开仓库的那两处并重装，不然往新地址推时它不扫。

## 仓库里已经有的真名

钩子只挡新加的。main 上已经有的（以及历史里的）按「改当前文件、不改历史」处理，由人逐处决定怎么换成
虚构的；不在这个工具里自动改。

## English summary

This repo is public, so a real streamer, brand or shop name pushed here cannot be fully removed.
The pre-push hook scans the commits about to be pushed (messages, added lines, new file paths,
annotated-tag messages) against a local names list that never lives in any repository.

- **Pushing to the public repo (`EM917/tiktok-live-translator`, not `-private`) requires the list.**
  If `TLT_REALNAMES` is unset, the file is missing, or it is empty, the push is refused (exit 3) with a
  short Chinese/English message. A hit is refused too (exit 1); the report says which commit (counted
  oldest first), which file and how many hits, and never prints the matched word. A missing scan
  script or no usable Python (repo `.venv/bin/python`, `.venv/bin/python3`, then `/usr/bin/python3`, then `python3` on `PATH`) also
  refuses a public push: a broken setup never lets a push through.
- Branch and tag names are scanned too (reported without printing the name); binary file contents are
  not scanned.
  Commits that exist only on the private backup still count as unpublished when you push to the public repo,
  including pushes made by raw address.
- Pushing to any other remote (e.g. the private backup) is not scanned; the hook just says so.
- Deleting remote branches or tags on the public repo (every local sha is all zeros) needs no list and is
  let through, since there is no new content to scan; if the same push also carries anything new, the list
  is required as before.
- Escape hatch: type `TLT_REALNAMES_SKIP=I-KNOW git push ...` on that one command. It only works in a real
  terminal: the hook opens `/dev/tty` (stdin carries the ref lines), requires it to be a terminal, and asks
  you to type the confirmation word `live-translator`. No terminal (agents, scripts, CI) or a wrong word
  means the variable is ignored and the normal checks apply. Use it only when the
  tooling itself is broken or the list is unavailable **and** you have already checked the push by
  hand. Never export it. The hit report deliberately does not print this variable. `git push --no-verify` bypasses the hook entirely and falls under the same rule.
- Install with `python3 tools/prepush_realnames.py --install [--repo <path>]`: it writes
  `.git/hooks/pre-push` and copies the script to `~/Library/Application Support/tlt-dev/pre-push.py`.
  It does not create the list; put `realnames.txt` in that same folder yourself (mode 600).
