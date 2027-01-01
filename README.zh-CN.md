<p align="center"><img src="assets/icon-1024.png" width="128" alt="图标"></p>

<h1 align="center">LiveCueDesk</h1>

<p align="center">看懂一场听不懂的外语直播，事后能核对主播说了什么。</p>

<p align="center">
  <a href="https://github.com/EM917/livecuedesk/releases/latest"><img src="https://img.shields.io/github/v/release/EM917/livecuedesk" alt="release"></a>
  <img src="https://img.shields.io/badge/platform-macOS_%7C_Windows-lightgrey" alt="platform">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/EM917/livecuedesk" alt="license"></a>
</p>

<p align="center"><a href="README.md">English</a> | 中文</p>

<p align="center"><img src="assets/demo.zh.gif" width="760" alt="演示：每句中文译文下面是西语原文"></p>

<p align="center"><sub>演示和截图里的直播是虚构的。</sub></p>

看外语直播，当场听不懂，过后想查主播报过什么价也找不回来。LiveCueDesk 是看 TikTok 外语直播用的桌面程序：贴上直播间地址，点「开始翻译」，主播说的话会逐句显示在窗口里，译文在上，原文在下。每句话连同时间都存在本机，下播后可以翻回去对原话。

语音识别在本机完成，翻译也可以。谁想看外语直播都能用，目前主要按西语直播译成中文调过、测过。

看直播：

- 观众弹幕也会翻译（看你选的引擎）
- 只想要字幕、不要翻译也行：引擎选「不翻译」
- 字幕和弹幕自动存在本机，最近一场可以导出成 Markdown、CSV 和 SRT
- 手机上也能看，操作别的软件时可以开一个置顶的小窗口
- 下播后把主播提到的商品、价格和说法整理成清单，每条附原话。需要 Anthropic 密钥，见[商品清单](docs/goods-list.zh-CN.md)

给直播团队：

- 按主播和品牌设术语表，让商品名按你的译法翻（西语译中文时生效）
- 自动标出辱骂、假货、刷屏类弹幕（只标记，不删除、不禁言）
- 违禁词报警（默认关闭）
- 闪购结束后自动续开（仅 macOS）。这一项会在你的卖家后台代你点按钮，用之前先看[它做什么、不做什么](#闪购)

只是偶尔看一场，Chrome 自带的「实时字幕」和「实时翻译」就够用：免费，不用另装。它不留记录，翻译时字幕会发给 Google。想过后查原话，或者想让翻译留在本机，再用 LiveCueDesk。

不是每个直播间都能用：有的直播间 TikTok 不提供流地址，这时出不了字幕。

本项目与 TikTok 无关。

## 截图

| 首页 | 直播中 | 手机同看 |
| --- | --- | --- |
| <img src="assets/screenshots/zh/home.png" alt="首页"> | <img src="assets/screenshots/zh/live.png" alt="直播中"> | <img src="assets/screenshots/zh/phone.png" width="200" alt="手机页"> |

## 快速开始

需要 macOS 14 以上或 Windows 10/11，约 6 GB 可用空间，Windows 上 Ollama 另占约 4 GB。闪购另有要求，见[闪购](#闪购)。

1. 在[最新发布](https://github.com/EM917/livecuedesk/releases/latest)里下载 `Source code (zip)` 并解压。
2. 安装 [Python 3.14](https://www.python.org/downloads/latest/python3.14/)。3.15 暂时装不上。Intel 芯片的 Mac 改装 3.13，见[安装步骤](docs/install.zh-CN.md#安装步骤)。
3. 安装 [Ollama](https://ollama.com/download) 并打开一次。没装，或者翻译模型（约 1.1 GB，程序会自动下载）还没下完时，用 Google 翻译，字幕文本会发送给 Google。
4. 启动程序。macOS 双击 `LiveCueDesk.app`；Windows 双击 `Start.bat`。
5. 贴上直播间地址或 `@用户名`，选好「主播语言」（默认「西班牙语 + 英语」），点「开始翻译」。

第一次启动要几分钟，用来装运行环境。语音模型（最多约 3 GB）在第一次点「开始翻译」时才下载，下完才有字幕；想提前下好，点输入框下面的「下载」。这些东西来自 PyPI、Hugging Face 和 GitHub，连不上这些网站的网络装不了。

**macOS 提示无法打开。** 到「系统设置 → 隐私与安全性」，点「仍要打开」。macOS 14 上右键点程序，再选「打开」。

**macOS 提示程序在临时位置运行。** 打开「终端」，输入 `xattr -dr com.apple.quarantine` 和一个空格，把程序所在的文件夹拖进终端窗口，按回车，再重新双击程序。只需要做一次。

**Windows 提示未知发布者。** 点「运行」。随后会出现一个黑色窗口，它就是程序本身，不要关。

从命令行启动、更新、ZIP 安装怎么升级，见[安装和更新](docs/install.zh-CN.md)。

ZIP 安装怎么更新：[步骤](docs/install.zh-CN.md#zh-updating-zip)（[English](docs/install.md#updating-zip)）。

## 翻译引擎和字幕文本的去向

语音识别一直在本机完成。字幕文本会不会离开这台电脑，取决于你选的翻译引擎：

| 引擎 | 在哪运行 | 字幕文本发给谁 | 密钥 |
| --- | --- | --- | --- |
| 自动（默认） | 查到本地模型就在本机，查不到就用 Google | 有本地模型时不发；没有时发给 Google | 不需要 |
| 本地 Hy-MT2 1.8B | 本机（通过 Ollama） | 不发 | 不需要 |
| 本地 Hy-MT2 7B | 本机，需另外下载，约 16 GB 内存 | 不发 | 不需要 |
| DeepL | DeepL 的服务器 | DeepL，译成简体中文时词表也会上传 | 需要 |
| Claude | Anthropic 的服务器 | Anthropic，观众弹幕、重译请求和命中的词条也会发 | 需要 |
| OpenAI 兼容接口 | OpenAI 的服务器；设了 `OPENAI_BASE_URL` 就是你指定的服务器，可以是自己的 | OpenAI，或你指定的服务器 | 需要 |
| Google 免费接口 | Google 的服务器 | Google | 不需要 |
| 不翻译 | 不运行 | 不发 | 不需要 |

去向变了，程序会提示：

- 「自动」在直播中途从本地模型改用 Google 时，窗口顶部会一直显示提示，直到你重新选择引擎。
- 选了本地引擎但模型还没下好时，程序会说明下好之前继续用的是哪个引擎。
- DeepL 额度用完时，程序改用本地模型；没有本地模型就改用 Google，窗口顶部同样会显示提示。

有一项功能不管选哪个引擎都会往外发：在某一场的回顾里点「商品清单」右边的「生成」，这一场的字幕原文会发给 Anthropic。它需要 Anthropic 的密钥，见[商品清单](docs/goods-list.zh-CN.md)。

引擎在首页「字幕 → 翻译引擎」里选，密钥也填在那里，保存在本机的 `settings.json`。术语表、重译和各引擎的对比，见[翻译引擎](docs/translation-engines.zh-CN.md)。

## 下播后核对原话

窗口里只留最近 300 句。整场的原文、译文、弹幕和时间都存在程序文件夹的 `transcripts/` 里。

下播后打开「记录与系统 → 字幕记录」，点「导出最近一场」，会得到 Markdown、CSV 和 SRT 三个文件。更早的场次点「打开文件夹」找。

## 手机同看

支持最多 12 部手机同步观看字幕、报警和观众弹幕（含昵称）。手机和电脑连同一个 Wi-Fi，扫码即可。

手机只能看，以及请求重译某一句，不能开始、停止或修改设置。链接里带访问密钥，请像密码一样保管；点「更换链接」会断开所有手机。

## 浮窗

直播中可以打开一个置顶的小窗口，显示最新一句字幕和最近几条弹幕，方便一边操作别的软件一边看。

## 弹幕留意

自动标出四类弹幕：辱骂威胁、说假货或号召举报、刷屏、把人引到别的直播间或店铺。把握大的标红，拿不准的标黄。自带词表里还没经你确认的词，命中了也只标黄。

只标记，不删除弹幕、不禁言。规则在本机运行，默认开启；可以另选 Claude Haiku 5.5 复核，需要复核的弹幕会发给 Anthropic。怎么确认规则、标记观众，见[弹幕留意](docs/comment-review.zh-CN.md)。

## 违禁词报警

默认关闭。打开后，主播说到词表里的词，窗口顶部会弹出红色提示。匹配的是识别出的原文，不用等翻译。

词表是程序目录下的 `banned_terms.txt`，自带的只是起点，用之前请自己过一遍。见[违禁词](docs/banned-terms.zh-CN.md)。

## 闪购

仅 macOS，需要 Google Chrome 和 Node.js 22 以上。不打开就不运行。

闪购模块在一个单独的 Chrome 窗口里工作，由你自己登录卖家后台。商品的闪购结束后，它按面板上的设置重新设一遍并点开始。

> 平台规则不一定允许自动操作。使用前请自行确认，风险自负。

它会做的：

- 重开已结束的闪购，启动「待开始」的闪购
- 点掉你批准过的那几类确认弹窗
- 自动发布 Giveaway，给没设轮次的商品自动设置轮次（这两项默认关闭）

它不会做的：

- 不改价格，也不输入价格
- 不添加商品，不动列表最前面的商品（默认前 2 个）和你取消勾选的商品
- 不点别的弹窗，不过验证码（遇到会暂停等你）
- 没批准的不做：上面每一类操作，都要先在它的面板上批准。翻列表、搜索、刷新这类只查看的动作不用批准
- 不会一直运行：到你设的截止时间、下一个早上 6 点、运行满 16 小时，或登录账号变了，都会自己停

LiveCueDesk 这边只能打开闪购助手，以及开始、停止、继续；批准只能在闪购面板上做。登录信息、设置和运行日志都保存在这台 Mac 上。

面板的用法、批准和排错，见[闪购上手](docs/flash-sale-guide.zh-CN.md)。

## 隐私

- 字幕记录和识别用的音频片段保存在本机，程序不会上传这些文件。点了「商品清单」右边的「生成」，那一场的字幕原文会发给 Anthropic；音频、弹幕和主播账号不发。主播念出来的名字在字幕里，会一起发。
- 弹幕留意默认只用本机规则。选了 Claude Haiku 5.5 复核，需要复核的弹幕打码后会发给 Anthropic。
- 观众弹幕经 TikTokLive 从 TikTok 获取，连接签名用到第三方的 Euler Stream 服务。
- 程序还会连接 TikTok（取直播流）和 GitHub（检查更新），并从 PyPI、Hugging Face、GitHub 和 ollama.com 下载运行环境和模型。
- 为了取到直播流，程序会读浏览器里已有的 TikTok 登录信息，只发给 TikTok。Mac 上先读 Safari，别的办法都取不到时才读其他浏览器。不想让它读，用[命令行](docs/command-line.zh-CN.md)启动并加上 `--cookies-browser none`；双击启动时关不掉。
- 手机同看打开时，程序在局域网开一个端口，关闭后收回。手机看不到设置、文件路径和直播地址。

更细的说明见[常见问题](docs/faq.zh-CN.md)。

## 遇到问题

| 现象 | 怎么办 |
| --- | --- |
| 提示「TikTok 未提供流地址」（详情里有代码 4003110） | 过一会儿再点开始。个别直播间一直取不到 |
| 首页的自检结论是红色 | 打开「记录与系统 → 启动自检」，点异常那一行右边的箭头（或「授权」「添加」按钮）看处理办法 |
| 显示直播中但没有字幕 | 主播没说话或在放音乐时，程序会跳过；一直没有就看窗口顶部的提示 |
| 字幕越来越慢 | 多半是电脑跟不上。换小一号的语音模型，见[硬件要求](docs/hardware.zh-CN.md)；别的原因见[常见问题](docs/faq.zh-CN.md) |
| 手机打不开同看链接 | 确认手机和电脑在同一个 Wi-Fi；换面板里列出的另一个地址试试 |

其他问题见[常见问题](docs/faq.zh-CN.md)。

## 已知限制

- TikTok 的接口不是官方公开的，随时可能变。
- 识别和翻译都会出错，数字、商品名和口语最容易错。存下来的原文也是识别出来的。
- 没有 Apple 芯片或 NVIDIA 显卡的电脑，识别可能跟不上。落后超过 60 秒的音频会丢掉，窗口上会写丢了多少。
- 只有 Hy-MT2 1.8B、TranslateGemma 和 Claude 会翻译观众弹幕，其他引擎显示原文。
- 闪购模块依赖卖家后台页面现在的样子，TikTok 改版后可能要等更新才能用。

## 文档

- [安装和更新](docs/install.zh-CN.md)：命令行启动、更新、ZIP 安装怎么升级
- [翻译引擎](docs/translation-engines.zh-CN.md)：术语表、DeepL、重译 · [引擎对比](docs/engine-benchmarks.zh-CN.md)：怎么测的、测出了什么
- [商品清单](docs/goods-list.zh-CN.md)：发什么给 Anthropic、程序核对什么
- [闪购上手](docs/flash-sale-guide.zh-CN.md)：面板、批准、排错 · [首页的「闪购」卡片](docs/flash-sale-console.zh-CN.md)
- [弹幕留意](docs/comment-review.zh-CN.md) · [违禁词](docs/banned-terms.zh-CN.md)
- [硬件要求](docs/hardware.zh-CN.md) · [命令行](docs/command-line.zh-CN.md) · [常见问题](docs/faq.zh-CN.md)
- [工作原理](docs/architecture/mermaid.zh-CN.md)：音频怎么变成字幕 · [抗故障](docs/fault-tolerance.zh-CN.md)：出错时怎么恢复
- [开发说明](docs/development.md)（英文）

## 致谢与许可

语音识别用 [faster-whisper](https://github.com/SYSTRAN/faster-whisper) 和 [mlx-whisper](https://github.com/ml-explore/mlx-examples)，弹幕用 [TikTokLive](https://github.com/isaackogan/TikTokLive)，取流用 [yt-dlp](https://github.com/yt-dlp/yt-dlp)，音频处理用 [FFmpeg](https://ffmpeg.org/)（含它的 RNNoise 滤镜），降噪模型来自 [rnnoise-models](https://github.com/GregorR/rnnoise-models)，本地翻译用 [Ollama](https://github.com/ollama/ollama)、[Hy-MT2](https://github.com/Tencent-Hunyuan/Hy-MT2) 和 [TranslateGemma](https://ollama.com/library/translategemma)。

Copyright © 2026 [Elon Mei (EM917)](https://github.com/EM917)，以 [MIT 许可](LICENSE) 发布。

本项目是独立项目，与 TikTok、字节跳动没有关联。
