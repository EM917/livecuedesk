# Install and update

## Install, step by step

You need macOS 14 or later, or Windows 10 (22H2 or later) or Windows 11, and about 6 GB of free disk space. On Windows, Ollama takes at least 4 GB more. The first launch downloads software and models from PyPI, Hugging Face and GitHub. A work network that cannot reach those sites stops the install. The flash-sale module needs more: see [What you need](flash-sale-guide.md#2-what-you-need).

1. Open the [latest release](https://github.com/EM917/livecuedesk/releases/latest), download `Source code (zip)` under Assets, and unzip it anywhere.
2. Install [Python 3.14](https://www.python.org/downloads/latest/python3.14/) with the default options. On that page, scroll down to Files.
   - On macOS, click Download macOS installer.
   - On Windows, click Windows installer (64-bit) in the table. Don't click Download Python install manager: it installs the newest Python by default.

   Don't install 3.15 yet. A component the app needs has no package for it, so the app can't be installed. If 3.15 is already on your computer, you can keep it: install 3.14 as well, and the launcher uses 3.14. If you already tried to start the app with 3.15, delete the `.venv` folder in the app folder first. On macOS that folder is hidden: press ⌘⇧. in Finder to show it. If the launcher finds no Python it can use, it opens the Python 3.14 page.

   On an Intel Mac, that component has no package for 3.14 either. Use the macOS installer for [Python 3.13.17](https://www.python.org/downloads/release/python-31317/) instead. The packages exist, but this setup has not been tested.
3. Install [Ollama](https://ollama.com/download), a free app that runs models on your computer, and open it once. On Windows the installer is about 2 GB. It does not need administrator rights. When the app starts, it has Ollama download the Hy-MT2 1.8B translation model (about 1.1 GB). Without Ollama, the app translates through Google's free endpoint, which sends caption text to Google.
4. Start the app.
   - On macOS, double-click `LiveCueDesk.app` and keep it inside its folder.

     **macOS says it cannot be opened.** Go to System Settings → Privacy & Security and click Open Anyway. On macOS 14, right-click the app and choose Open instead.

     **A dialog says “Can’t find the rest of the app’s files” and that macOS is running the app from a temporary location.** This can appear after you allow the app, because it was downloaded from the web. Open Terminal, type `xattr -dr com.apple.quarantine` and a space, drag the folder that contains the app into the Terminal window, and press Return. Then double-click the app again. You only do this once. You can copy the command from the box in the message, but you still have to type the space after it.

     **A dialog says “Can’t read the app’s folder”.** Follow the steps in that dialog or use `Start.command`. See [the FAQ](faq.md#folder-permission).

     `Start.command` starts the app from a Terminal window instead. That window is the app itself, so closing it quits the app.
   - On Windows, double-click `Start.bat`. If a warning names an unknown publisher, click Run. A black window with Chinese text opens and stays open. This is normal. That window is the app itself, so closing it quits the app.
5. Paste a live link or `@username`, check Spoken language (Spanish + English by default), and click Start. Next time, Recent Streams under the box lists the streamers you opened lately, and one click starts one.

The first launch takes a few minutes. The app sets up its own Python environment and installs what it needs, including ffmpeg and the noise-reduction model. The speech model (up to 3 GB) downloads the first time you click Start, and captions wait until it finishes. To get it before you go live, click Download below the input field on the home page (the same button is on the Speech Recognition row in Records and System → Startup Check). The progress shows on the page either way.

Choose the language captions are translated into from the Captions in menu (on the home page it is in the Captions card; during a session, above the captions): Simplified Chinese, Traditional Chinese, English or Spanish. It starts on Chinese, or on English for a new install with an English interface. This menu changes only the captions, not the interface. If an earlier version saved another language here, or the app starts with `--target` and another language code, captions stay in that language and the menu shows it as an extra item.

The interface is in English or Chinese. A new install follows your system language, or uses Chinese when Chinese is anywhere in your macOS preferred languages. An install that was already in use before the English interface existed stays in Chinese after updating. To change it, click 中文 or English at the top right of the home page (the right end of the status bar), or use Records and System → App Language.

During a session, Switch Streamer moves to another streamer. Stop returns to the home page and keeps that session's captions under Previous Session.

## Start from a terminal

From a terminal, download the code with git and start the app:

```bash
git clone https://github.com/EM917/livecuedesk.git
cd livecuedesk && python3 main.py     # python main.py on Windows
```

```bash
python3 main.py --demo        # preview the window without a stream
python3 main.py --doctor      # print the hardware check
python3 main.py --ui-lang en  # English interface for this launch only
```

Flags need a terminal: the `.app` does not take them, while `Start.command` and `Start.bat` pass them on. Add `--browser` to use a browser tab instead of the app window. More: [all flags](command-line.md), [disk space and hardware](hardware.md), [interface language](interface-language.md).

## Updating

When there is a new version, a banner appears at the top of the window. Do what it says. The details are below.

The app checks GitHub for a new version when it starts. A banner at the top of the window then shows an Update button if you installed with git, or a download link if you installed from the zip. The banner stays hidden while a stream is running and comes back on the home screen. Click the version number at the bottom of the window to check by hand. During a stream, the answer appears next to the version number.

Update installs the release named in the banner, not changes made after it that are not released yet. If the new version then starts twice and its window does not connect either time, the third launch goes back to the version you had before and opens it again. A dialog says which version it went back to, on macOS and on Windows. On a Mac started from a Terminal window, for example with `Start.command`, that window shows the line instead. A single crash or force-quit before the window connects does not by itself bring the old version back: the next launch runs the new version again. Opening the app twice at once does not count either, and neither does force-quitting it after its window has connected. The app does not go back if files in its folder were changed by hand.

If the update replaces flash-sale files while the flash-sale module is running, clicking Update does not update and asks you to quit the dedicated Chrome first. After an update that replaced them, the new flash-sale module takes effect the next time you open it. If it says "Not updated. Flash Sale Helper is running.", quit the dedicated Chrome with ⌘Q, wait about 15 seconds, then click Update again.


The app also updates yt-dlp, which finds the stream URL, on its own. It installs only versions released at least 7 days earlier, and never while monitoring or during an update. When TikTok refuses the comment connection, the app looks for a newer TikTokLive, which fetches viewer comments, under the same rules: only a 7.x version released at least 7 days earlier, and not while monitoring or during an update. Refusals come while monitoring, so in practice this check installs nothing, and Details in the Comments panel says the component isn't updated during monitoring. TikTokLive is also installed in these other ways. When it is missing, the app installs it at startup or when a stream needs comments, and at startup it upgrades a TikTokLive older than 7.0.1. Both take the newest 7.x version whatever its release date, do not wait for monitoring to stop, and are tried at most once an hour. An update also installs a newer TikTokLive when the new release requires one. [Details](fault-tolerance.md#keeping-the-stream).

<a id="updating-zip"></a>

## Updating a zip install

Your settings and records are kept inside the app folder, so do not replace the old folder with the new one. Unzip the new version next to it, and before you start it, copy these from the old folder into the new one:

- `settings.json`: your settings and API keys
- `banned_terms.txt` and `glossary.txt`
- `logs/`: the audit log of every session, which records what was recognized and matched
- `transcripts/`: saved captions and comments
- your own `.txt` files in `profiles/` and `brands/`
- `comment_guard/local/` and `comment_guard/marked/`: your Comment Review rules and watch lists

Then start the new version, and delete the old folder once everything is there.
