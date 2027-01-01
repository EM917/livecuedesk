<p align="center"><img src="assets/icon-1024.png" width="128" alt="icon"></p>

<h1 align="center">LiveCueDesk</h1>

<p align="center">Follow a live stream in a language you don't speak, and check later what was said.</p>

<p align="center">
  <a href="https://github.com/EM917/livecuedesk/releases/latest"><img src="https://img.shields.io/github/v/release/EM917/livecuedesk" alt="release"></a>
  <img src="https://img.shields.io/badge/platform-macOS_%7C_Windows-lightgrey" alt="platform">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/EM917/livecuedesk" alt="license"></a>
</p>

<p align="center">English | <a href="README.zh-CN.md">中文</a></p>

<p align="center"><img src="assets/demo.en.gif" width="760" alt="Demo: each English translation with the original Spanish line under it"></p>

<p align="center"><sub>The demo and screenshots show made-up streams.</sub></p>

When a stream is in a language you don't speak, you can't follow it live, and you can't look up later what price the streamer gave. LiveCueDesk is a desktop app for TikTok LIVE streams like that. Paste a live link, click Start, and what the streamer says appears line by line, with the translation on top and the original under it. Every line is saved on your computer with its time, so you can go back and check the original words.

Speech recognition runs on your computer. Translation can too. It works for anyone following a stream in another language. So far it has been tuned and tested mainly on Spanish streams translated into Chinese.

For watching streams:

- Translates viewer comments too, with some engines
- Captions without translation: set the engine to Don't Translate
- Saves captions and comments on your computer, and exports the latest session as Markdown, CSV and SRT
- Shows the captions on phones, or in a small window that stays on top of other apps
- After a stream, lists the products the streamer mentioned, with prices, claims and the original words. Needs an Anthropic API key: see [Product List](docs/goods-list.md)

For live selling teams:

- Glossaries for each streamer and brand, so product names follow your wording (Spanish to Chinese)
- Marks viewer comments that look like insults, fake-product claims or flooding (it only marks them; it never deletes or mutes)
- Alerts you when the streamer says a banned term (off by default)
- Restarts LIVE flash sales that have ended (macOS only). This part clicks buttons in your seller account, so read [what it does and does not do](#flash-sales) first

If you only watch a stream now and then, Chrome's built-in Live Caption and Live Translate are enough. They are free and need no extra install. They keep no record, and captions go to Google for translation. Use LiveCueDesk when you want to look up the original words later or keep translation on your computer.

It does not work for every stream. For some, TikTok gives the app no stream address, and then there is nothing to caption.

This project is not affiliated with TikTok.

## Screenshots

| Home | During a session | Phone Viewing |
| --- | --- | --- |
| <img src="assets/screenshots/en/home.png" alt="Home page"> | <img src="assets/screenshots/en/live.png" alt="During a session"> | <img src="assets/screenshots/en/phone.png" width="200" alt="Phone page"> |

## Get started

Requires macOS 14 or later, or Windows 10/11, and about 6 GB of free disk space. On Windows, Ollama takes about 4 GB more. The flash-sale module needs more: see [Flash sales](#flash-sales).

1. Download `Source code (zip)` from the [latest release](https://github.com/EM917/livecuedesk/releases/latest) and unzip it.
2. Install [Python 3.14](https://www.python.org/downloads/latest/python3.14/). Python 3.15 does not work yet. On an Intel Mac, install 3.13 instead: see [Install](docs/install.md#install-step-by-step).
3. Install [Ollama](https://ollama.com/download) and open it once. Without Ollama, or until the translation model has downloaded (about 1.1 GB, automatic), the app translates through Google, which sends caption text to Google.
4. Start the app. On macOS, double-click `LiveCueDesk.app`. On Windows, double-click `Start.bat`.
5. Paste a live link or `@username`, set Spoken language (Spanish + English by default), and click Start.

The first launch takes a few minutes to install what the app needs. The speech model (up to about 3 GB) downloads the first time you click Start, and captions wait until it finishes. To get it earlier, click Download below the input field. These downloads come from PyPI, Hugging Face and GitHub. A network that blocks those sites stops the install.

**macOS says the app cannot be opened.** Go to System Settings → Privacy & Security and click Open Anyway. On macOS 14, right-click the app and choose Open.

**macOS says the app is running from a temporary location.** Open Terminal, type `xattr -dr com.apple.quarantine` and a space, drag the folder that contains the app into the Terminal window, and press Return. Then double-click the app again. You only do this once.

**Windows warns about an unknown publisher.** Click Run. A black window with Chinese text then opens and stays open. That window is the app, so don't close it.

To start from a terminal, update, or move a zip install to a new version, see [Install and update](docs/install.md).

<a id="en-updating-zip"></a>Updating a zip install: [steps](docs/install.md#updating-zip).

<a id="zh-updating-zip"></a>ZIP 安装怎么更新：[中文步骤](docs/install.zh-CN.md#zh-updating-zip)。

## Translation engines and where caption text goes

Speech recognition always runs on your computer. Whether caption text leaves your computer depends on the translation engine you choose:

| Engine | Runs | Caption text goes to | Key |
| --- | --- | --- | --- |
| Automatic (default) | On your computer if it finds a local model, otherwise on Google's servers | Nowhere with a local model. Google without one | No |
| Local Hy-MT2 1.8B | On your computer, through Ollama | Nowhere | No |
| Local Hy-MT2 7B | On your computer. Separate download, about 16 GB of RAM | Nowhere | No |
| DeepL | DeepL's servers | DeepL, with your glossary when captions are in Simplified Chinese | Yes |
| Claude | Anthropic's servers | Anthropic, with viewer comments, Retranslate requests and matching glossary entries | Yes |
| OpenAI-compatible API | OpenAI's servers, or the server you set in `OPENAI_BASE_URL`, which can be your own | OpenAI, or the server you set | Yes |
| Google (free) | Google's servers | Google | No |
| No translation | Nothing runs | Nowhere | No |

The app tells you when this changes:

- If Automatic switches from a local model to Google during a session, a notice stays at the top of the window until you choose an engine again.
- If you pick a local engine whose model is not downloaded yet, the app says which engine it keeps using until the download finishes.
- If your DeepL quota runs out, the app switches to a local model. Without one it switches to Google, and the same notice appears at the top of the window.

One feature sends caption text no matter which engine you use: when you click Create next to Product List in a session's recap, the original captions of that session go to Anthropic. It needs an Anthropic API key. See [Product List](docs/goods-list.md).

Choose the engine in Captions → Translation Engine on the home page. API keys go there too and are saved in `settings.json` on your computer. For glossaries, Retranslate and a comparison of engines, see [Translation engines](docs/translation-engines.md).

## After the stream

The window keeps only the last 300 lines. The whole session, with the original, the translation, the comments and the times, is saved in `transcripts/` in the app folder.

After the stream, open Records and System → Transcripts and click Export Latest Session. You get a Markdown, a CSV and an SRT file. For older sessions, click Open Folder.

## Phone Viewing

Up to 12 phones can follow the captions, alerts and viewer comments, names included. Each phone joins the same Wi-Fi as the computer and scans a QR code.

A phone can watch and ask for one line to be retranslated. It cannot start, stop or change anything. The link contains an access key, so treat it like a password. New Link disconnects every phone.

## Floating Window

During a session, you can open a small window that stays on top of other apps. It shows the latest caption and the most recent comments.

## Comment Review

Marks four kinds of viewer comments: insults and threats, fake-product claims and calls to report, flooding, and attempts to pull viewers to another stream or shop. A clear match gets a red bar. An unsure one gets a yellow bar. A word from the shipped lists that you have not confirmed yet gets a yellow bar even on a clear match.

It only marks. It cannot delete comments or mute anyone. The rules run on your computer, and it is on by default. If you also choose Claude Haiku 5.5 review, comments that need a second look go to Anthropic. To confirm rules or mark viewers, see [Comment Review](docs/comment-review.md).

## Banned-Term Alerts

Off by default. When on, a red notice appears at the top of the window as soon as the streamer says a term on your list. Matching runs on the recognized original text, so it does not wait for the translation.

The list is `banned_terms.txt` in the app folder. The shipped list is a starting point, so review it before you rely on it. See [Banned terms](docs/banned-terms.md).

## Flash sales

macOS only. Requires Google Chrome and Node.js 22 or later. Off until you open it.

The flash-sale module works in a separate Chrome window that you sign in to yourself. When a product's LIVE flash sale has ended, it sets the sale up again with the values on its panel and clicks Start.

> Platform rules may not allow automated actions. Check them before you use this module. You use it at your own risk.

What it does:

- Restarts flash sales that have ended, and starts ones marked "ready to start"
- Clicks OK on the kinds of confirmation pop-up you have approved
- Auto-publishes giveaways, and sets rounds automatically for products that have none (both off by default)

What it won't do:

- It won't change or type prices.
- It won't add products, and it won't touch the first products in the list (2 by default) or products you unticked.
- It won't click other pop-ups or solve captchas. It pauses and waits for you.
- It won't set up, start, confirm or publish anything before you approve. Each kind of action above waits for your approval on its panel. Scrolling, searching and refreshing the product list need no approval.
- It won't run unattended forever. It stops at the cut-off time you set, at the next 06:00, after 16 hours, or when the signed-in account changes.

From LiveCueDesk you can only open the module and Start, Stop or Resume it. Approving is done on the module's own panel. Its sign-in, settings and run log stay on your Mac.

For the panel, approvals and troubleshooting, see [the flash-sale guide](docs/flash-sale-guide.md).

## Privacy

- Transcripts and recognition audio clips are saved on your computer. The app does not upload the files. If you click Create next to Product List, the original captions of that session are sent to Anthropic, without the audio, the comments or the streamer's account name. Names the streamer says out loud are in the captions, so they are sent too.
- Comment Review uses only rules on your computer by default. If you choose Claude Haiku 5.5 review, comments that need a second look are masked and sent to Anthropic.
- Viewer comments come from TikTok through TikTokLive, which signs its connection through the third-party Euler Stream service.
- The app also contacts TikTok for the stream and GitHub to check for updates, and downloads software and models from PyPI, Hugging Face, GitHub and ollama.com.
- To get the stream, the app reads the TikTok sign-in already in your browser and sends it only to TikTok. On a Mac it reads Safari first, and other browsers only when nothing else worked. To stop this, start from the [command line](docs/command-line.md) with `--cookies-browser none`. You can't turn it off when you start by double-clicking.
- While Phone Viewing is on, the app opens a port on your local network, and closes it when sharing stops. Phones cannot see settings, file paths or the stream address.

More detail is in the [FAQ](docs/faq.md).

## When something goes wrong

| What you see | What to do |
| --- | --- |
| "TikTok didn't provide a stream URL" (code 4003110) | Click Start again a little later. A few streams never give one |
| The Startup Check verdict on the home page is red | Open Records and System → Startup Check. Click the arrow at the end of the row (or its Allow or Add button) to see what to do |
| Status says Live but no captions appear | The app skips silence and music. If it continues, read the notice at the top of the window |
| Captions fall behind | Usually the computer is too slow for the speech model. Use a smaller one: see [Hardware](docs/hardware.md). For other causes, see the [FAQ](docs/faq.md) |
| A phone cannot open the Phone Viewing link | Check that the phone is on the same Wi-Fi, then try another address listed in the panel |

For everything else, see the [FAQ](docs/faq.md).

## Limits

- TikTok's interfaces are unofficial and can change at any time.
- Recognition and translation both make mistakes, most often on numbers, product names and slang. The saved original is what the app heard.
- On a computer without Apple Silicon or an NVIDIA GPU, recognition can fall behind. Audio more than 60 seconds behind is dropped, and the window shows how much.
- Only Hy-MT2 1.8B, TranslateGemma and Claude translate viewer comments. The other engines show the original.
- The flash-sale module depends on the seller pages as they look now. When TikTok changes them, it may stop working until it is updated.

## Documentation

- [Install and update](docs/install.md): starting from a terminal, updating, moving a zip install
- [Translation engines](docs/translation-engines.md): glossaries, DeepL, Retranslate · [Engine comparison](docs/engine-benchmarks.md): how it was measured and what it showed
- [Product List](docs/goods-list.md): what goes to Anthropic and what the app checks
- [The flash-sale guide](docs/flash-sale-guide.md): the panel, approvals, troubleshooting · [The Flash Sale card](docs/flash-sale-console.md)
- [Comment Review](docs/comment-review.md) · [Banned terms](docs/banned-terms.md)
- [Hardware](docs/hardware.md) · [Command line](docs/command-line.md) · [FAQ](docs/faq.md)
- [How it works](docs/architecture/mermaid.md): how audio becomes captions · [Fault tolerance](docs/fault-tolerance.md): how the app recovers from errors
- [Development notes](docs/development.md)

## Credits and license

Speech recognition by [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and [mlx-whisper](https://github.com/ml-explore/mlx-examples). Viewer comments by [TikTokLive](https://github.com/isaackogan/TikTokLive). Stream lookup by [yt-dlp](https://github.com/yt-dlp/yt-dlp). Audio processing by [FFmpeg](https://ffmpeg.org/), including its RNNoise filter. Noise-reduction model from [rnnoise-models](https://github.com/GregorR/rnnoise-models). Local translation by [Ollama](https://github.com/ollama/ollama), [Hy-MT2](https://github.com/Tencent-Hunyuan/Hy-MT2) and [TranslateGemma](https://ollama.com/library/translategemma).

Copyright © 2026 [Elon Mei (EM917)](https://github.com/EM917). Released under the [MIT License](LICENSE).

This is an independent project. It is not affiliated with, endorsed by, or sponsored by TikTok or ByteDance.
