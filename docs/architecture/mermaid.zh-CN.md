# 音频链路的 Mermaid 版本

*本文从 README（架构）移来。正文没有改动，只调整了相对链接。*

*第一部分「音频怎么变成字幕」从 README（工作原理）移来，正文没有改动，只调整了相对链接。*

## 音频怎么变成字幕

<p align="center">
  <img src="../../assets/audio-chain.zh.svg" width="1000" alt="音频链路：直播流、降噪、识别，再分到字幕、翻译和报警">
</p>

程序先找到流地址，用 ffmpeg 拉出音频，压低背景音乐，切成短段。Whisper 把每一段转成文字，文字立刻上屏。翻译和违禁词匹配用的是同一份文字，不会拖慢上屏。

启动时，「启动自检」把每个环节（降噪、翻译、审计日志）各跑一遍，哪项出了问题，旁边就给出处理办法。

每一场还会在 `logs/` 里写一份审计日志，每段一条记录：采用的文字、被质量过滤丢掉的候选、违禁词命中和译文。

每一场另有一份字幕记录，放在 `transcripts/` 里。它是边发生边一行一行写下的：每条字幕和它的译文（「重译」的结果会替换最初那条译文），以及每条观众弹幕和它的译文。程序中途崩溃，写下的部分都还在。在「记录与系统 → 字幕记录」点「最近一场」右边的「导出」，会在它旁边生成三个文件并打开文件夹：字幕和弹幕分节的 Markdown，能用 Excel 打开的 CSV，以及译文在上、原文在下的 SRT 字幕文件。弹幕内容不会进审计日志，只在字幕记录里。

[打开可交互的架构图](https://em917.github.io/livecuedesk/architecture/audio-chain.zh.html)，可以搜索组件、追踪一条路径、按章节播放。同一条链路的可编辑文字版在[下面](#同一条链路的-mermaid-版本)，程序怎么保住直播流见 [fault-tolerance.zh-CN.md](../fault-tolerance.zh-CN.md)。

## 同一条链路的 Mermaid 版本

图按 [`430fe06`](https://github.com/EM917/livecuedesk/tree/430fe06c139bb3cadc423221b6f4091702a4d51b) 的源码画出，每个组件都核对过实际位置。Typed 源与重新生成的方法见 [`docs/architecture/`](./)。

<details>
<summary>同一份拓扑的 Mermaid 版本——不装任何工具也能改</summary>

```mermaid
flowchart TD
    URL["TikTok 直播间地址"] --> RESOLVE["解析直播流<br/>登录直播页（macOS）→ 官方接口 → 重试 → WebKit（macOS）→ yt-dlp → 借用浏览器登录 → 直播页<br/>（优先纯音频档，见「抗故障」）"]
    RESOLVE -->|"校验后的媒体地址"| FF["ffmpeg → RNNoise 人声降噪 → 16 kHz PCM"]
    FF --> VAD["能量 VAD 切段（2.5–9 秒）"]
    VAD --> AQ["音频队列<br/>上限 60 秒"]
    AQ --> ASR["Whisper 语音识别<br/>MLX GPU / faster-whisper<br/>置信度过滤 + 幻觉丢弃"]
    GL["商品词表<br/>全局 · 本场品牌 · 主播"] -.->|"识别热词"| ASR
    ASR -->|"原文字幕，不等翻译"| SRV["CaptionServer"]
    ASR --> TQ["翻译队列<br/>最多 4 句，满则丢最旧"]
    TQ --> TR["翻译引擎<br/>Hy-MT2 1.8B / 7B（本地）/ TranslateGemma / DeepL / Google / Claude / OpenAI / 关闭"]
    GL -.->|"术语提示 · 译文兜底"| TR
    TR -->|"译文回填"| SRV
    ASR -->|"raw_text"| DET["违禁词检测<br/>命中 · 变体 · 疑似"]
    DET -->|"报警（开关打开时）"| SRV
    SRV --> WS(("WebSocket"))
    WS --> UI["字幕界面<br/>应用窗口 · 手机同看"]
    FF -.->|"断流：重连，原地址没有音频再重新解析"| RESOLVE
```

</details>
