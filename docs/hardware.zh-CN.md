# 硬件、磁盘空间与系统要求

## 磁盘空间

语音识别和本地翻译模型都在本机运行，因此模型也存在本机。以下数值来自一次实际安装的实测，具体体积会随系统与依赖版本略有出入。

| 组成 | 体积 | 何时下载 |
|---|---|---|
| 运行环境（`.venv`） | 1.4 GB | 首次启动 |
| 语音模型 `large-v3`（Apple Silicon GPU / CUDA） | 2.9 GB | 首次识别，或在首页点「现在下载」 |
| 语音模型 `large-v3-turbo`（Apple 芯片，GPU 组件 MLX 没装上时） | 1.5 GB | 首次识别，或在首页点「现在下载」 |
| 语音模型 `small` 或 `base`（其他没有 NVIDIA 显卡的电脑） | 0.5 GB 或 0.15 GB | 首次识别，或在首页点「现在下载」 |
| Ollama 程序本身 | macOS 0.2 GB，Windows 至少 4 GB | 手动安装一次 |
| 翻译模型 Hy-MT2 1.8B | 1.1 GB | 装好 Ollama 后由程序自动下载 |
| 翻译模型 Hy-MT2 7B（可选） | 4.6 GB | 仅在你主动拉取时 |
| 降噪模型 | 0.3 MB | 首次开播 |

**建议预留约 6 GB**：运行环境 + `large-v3` + 1.8B 翻译模型，这是常规配置。
额外使用 7B 档再加 4.6 GB。Windows 上再给 Ollama 加至少 4 GB。既不是 Apple 芯片、
也没有 NVIDIA 显卡的电脑，会用更小的 `small` 或 `base`，占用更少，识别也没那么准。

下载都是一次性的。模型存放在系统级缓存中，与其它使用相同缓存的工具共享，
不会按项目重复占用。

需要清理时，它们分别在：

```
~/.cache/huggingface/hub     语音模型
~/.ollama/models             翻译模型
<项目目录>/.venv              运行环境
<项目目录>/logs               审计日志
<项目目录>/logs/asr-evidence  识别音频片段（最多 1 GB）
```

审计日志的增长约为**每小时 0.3 MB**——按每天监听 8 小时计约 2 MB，一个月约
0.1 GB。它是纯文本 JSONL，某场复核完毕后可以直接删除。

识别音频片段默认开着，约**每小时 40 MB**（实测一场约 5 小时的直播：649 段、约 200 MB；被标记的段
多，就存得多）：被标记的段、违禁词命中的段、点过「重译」的字幕，以及每 50 段抽 1 段，前后几秒的直播
混音。上限是 1 GB（1024 MB）、6000 个文件、14 天，从最旧的一场删起，按这个速度约能放下五场 5 小时的
直播；「记录与系统 → 磁盘空间」里能删。详见 [常见问题](faq.zh-CN.md#zh-recognition-audio)。

## 最低系统要求与窗口内核

程序需要 macOS 14 或更高，或者 Windows 10（22H2 或更新）、Windows 11。

- macOS 的下限来自 onnxruntime。程序没有它就跑不起来，它给 Python 3.14 的安装包要 macOS 14 和 Apple 芯片。[Ollama](https://docs.ollama.com/macos) 也要求 macOS 14。
- Windows 的下限是 [Ollama](https://docs.ollama.com/windows) 的要求。

界面窗口本身是系统自带的浏览器内核渲染的（macOS 上是 WKWebView，Windows 上是
WebView2），不是随程序打包的独立内核。单看界面样式，下限比整个程序低：macOS 上目前
用到的 CSS 特性里，要求最高的是 `:focus-visible`，需要
**Safari 15.4 / macOS 12.3（Monterey）或更新**。这是根据代码里实际用到的特性推算的，
没有在那个系统版本上实测过，也不表示程序能在 macOS 12.3 上运行。

Windows 上的 WebView2 独立于系统自动更新，没有实际意义上的最低版本要求。启动程序时
Windows 提示「发布者未知」的话，见[安装步骤](install.zh-CN.md#安装步骤)的第 4 步。

## 硬件自动配置

`python main.py --doctor` 可查看硬件检测结果。启动时未显式指定的参数按下表填充：

| 硬件 | 选定配置 | 结果 |
|---|---|---|
| Apple Silicon（M1 及以上） | MLX GPU 后端 + `large-v3` | 最准模型，比实时快约 5 倍 |
| Apple Silicon，没装上 MLX | CPU + `large-v3-turbo` | 勉强跟得上实时 |
| NVIDIA 显卡 | CUDA + `large-v3` (float16) | 最准模型，速度富余 |
| 其他 CPU（≥8 核，≥8 GB 内存） | CPU + `small` (int8) | 可实时运行，精度中等 |
| 低配置 CPU | CPU + `base` (int8) | 优先保证跟上进度 |

实测数据（M3 Pro，90 秒直播录音；RTF = 识别耗时 / 音频时长，需小于 1 才不丢段）：

| 配置 | RTF |
|---|---|
| MLX GPU + large-v3 | **0.21** ✅ |
| CPU + large-v3-turbo | 0.99 ⚠️ 临界实时 |
| CPU + large-v3 | 1.22 ❌ 丢段 |

上述选定值均可通过命令行参数覆盖。
