# Hardware, disk space and system requirements

## Disk Space

Speech recognition and the local translation models run on your machine, so the models live there. The figures below come
from a reference installation; exact sizes vary with platform and package
versions.

| Component | Size | When |
|---|---|---|
| Runtime environment (`.venv`) | 1.4 GB | First launch |
| Speech model — `large-v3` (Apple Silicon GPU / CUDA) | 2.9 GB | First recognition, or Download Now on the home page |
| Speech model — `large-v3-turbo` (Apple Silicon when MLX, the GPU component, isn't installed) | 1.5 GB | First recognition, or Download Now on the home page |
| Speech model — `small` or `base` (other computers without an NVIDIA GPU) | 0.5 GB or 0.15 GB | First recognition, or Download Now on the home page |
| Ollama application | 0.2 GB on macOS, at least 4 GB on Windows | Manual, once |
| Translation model — Hy-MT2 1.8B | 1.1 GB | Automatic on first launch after Ollama |
| Translation model — Hy-MT2 7B (optional) | 4.6 GB | Only if you pull it |
| Denoising model | 0.3 MB | First stream |

**Reserve about 6 GB** for a typical installation: runtime, `large-v3` and the
1.8B translation model. Add 4.6 GB if you also want the 7B tier. On Windows,
add at least 4 GB for Ollama. Computers with neither Apple Silicon nor an
NVIDIA GPU use the smaller `small` or `base` model, which takes less space and
is less accurate.

Downloads are one-time. Models are shared with any other tool using the same
caches, and are not duplicated per project.

Where they are stored, if you need to reclaim space:

```
~/.cache/huggingface/hub     speech models
~/.ollama/models             translation models
<project>/.venv              runtime environment
<project>/logs               audit logs
<project>/logs/asr-evidence  recognition audio clips (up to 1 GB)
```

Audit logs grow by roughly **0.3 MB per hour** of monitoring — about 2 MB for
an eight-hour day, or 0.1 GB a month. They are plain JSONL and safe to delete
once a session has been reviewed.

Recognition audio clips are on by default and grow by about **40 MB per
hour**, measured on one session of about five hours (649 clips, about 200 MB);
the rate varies with how many segments are flagged. They are a few seconds of
the stream's mixed audio around flagged segments, banned-term matches, captions
you retranslate and one segment in 50. They are capped at 1 GB (1024 MB), 6000
files and 14 days, oldest session first, so at that rate the folder holds about
five five-hour sessions. Records and System → Storage can delete them. See
[the FAQ](faq.md#recognition-audio).

## Minimum system and the window engine

The app needs macOS 14 or later, or Windows 10 (22H2 or later) or Windows 11.

- On macOS, onnxruntime sets this limit. The app can't run without it, and its packages for Python 3.14 need macOS 14 and Apple Silicon. [Ollama](https://docs.ollama.com/macos) requires macOS 14 too.
- On Windows, the limit is [Ollama's](https://docs.ollama.com/windows).

The interface window itself is rendered by the system's built-in browser engine
(WKWebView on macOS, WebView2 on Windows), not a bundled one. The interface
styles alone have a lower limit than the whole app. On macOS the
highest-requirement CSS feature currently used is `:focus-visible`, which needs
**Safari 15.4 / macOS 12.3 (Monterey) or later**. That comes from reading the
CSS this project ships, not from testing on that macOS version. It does not mean
the app runs on macOS 12.3.

WebView2 on Windows updates independently of Windows itself, so there is no
practical minimum version there. If Windows warns about an unknown publisher
when you start the app, see step 4 of
[Install, step by step](install.md#install-step-by-step).

## Automatic Hardware Configuration

`python main.py --doctor` reports the hardware detection results. Any flag not set explicitly at startup is filled in according to the table below:

| Hardware | Selected configuration | Result |
|---|---|---|
| Apple Silicon (M1 or later) | MLX GPU backend + `large-v3` | Most accurate model, runs ~5x faster than real time |
| Apple Silicon without MLX | CPU + `large-v3-turbo` | Barely keeps up with real time |
| NVIDIA GPU | CUDA + `large-v3` (float16) | Most accurate model, plenty of speed headroom |
| Other CPU (≥8 cores, ≥8 GB RAM) | CPU + `small` (int8) | Real-time capable, moderate accuracy |
| Lower-specification CPU | CPU + `base` (int8) | Prioritises keeping pace over accuracy |

Benchmark reference (M3 Pro, 90 seconds of recorded livestream audio; RTF = recognition time / audio duration, which must remain below 1 to avoid dropping segments):

| Config | RTF |
|---|---|
| MLX GPU + large-v3 | **0.21** ✅ |
| CPU + large-v3-turbo | 0.99 ⚠️ borderline |
| CPU + large-v3 | 1.22 ❌ drops segments |

Every selected value can be overridden with a command-line flag.
