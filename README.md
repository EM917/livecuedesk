<a id="en"></a>

# LiveCueDesk

<p align="center"><img src="assets/icon-1024.png" width="128" alt="icon"></p>

<p align="center">
  <a href="https://github.com/EM917/livecuedesk/releases/latest"><img src="https://img.shields.io/github/v/release/EM917/livecuedesk" alt="release"></a>
  <a href="https://github.com/EM917/livecuedesk/actions/workflows/ci.yml"><img src="https://github.com/EM917/livecuedesk/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/platform-macOS_%7C_Windows-lightgrey" alt="platform">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/EM917/livecuedesk" alt="license"></a>
</p>

<p align="center"><img src="assets/demo.en.gif" width="760" alt="Demo: Spanish captions with English translations underneath, and translated viewer comments on the right"></p>

**Language / 语言：English | [中文](#zh)**

---

**An operator console for live selling.**

It turns a live stream's speech into captions in two languages in real time: the original as soon as it is recognized, the translation under it. A flash-sale module restarts LIVE flash sales that have ended: it runs in a separate Chrome window that you sign in to yourself, and you start and stop it from the console. Teammates can follow the captions on their phones.

> **Before you use the flash-sale module:** it clicks buttons in your TikTok Shop seller account for you. Platform rules may not allow automated actions. Check them yourself before you use it; you use it at your own risk. This project is not affiliated with TikTok.

<a id="en-what-it-does"></a>

## What it does

<sub>[中文](#zh-what-it-does)</sub>

LiveCueDesk does three things. Translation comes first; the other two are optional.

1. **Live translation.** Captions in real time, with the translation under each line and viewer comments in a panel beside them. Speech recognition runs on your computer, and translation can too once Ollama is installed. You need no account and no API key for this part. It does not work for every stream: for some, TikTok gives the app no stream URL, and then there is nothing to caption. [More](#en-translation-engines)
2. **Flash sales (macOS only, off until you open it).** A **Flash Sale** card on the home page (during a session, a cell in the top bar) shows the state of the flash-sale module and has Start, Stop and Resume. The module itself works in a dedicated Chrome window: when a LIVE flash sale in LIVE Manager has ended, it sets it up again as a recurring flash sale and clicks Start. It also does a few more things, some of them off by default; all of them are listed in [Flash sales](#en-flash-sales). It does not change prices and does not add products.
3. **Phone Viewing.** Colleagues on the same Wi-Fi scan a QR code and follow the captions on their phones. A phone can only watch and ask for one line to be retranslated. [More](#en-phone-viewing)

Also part of the translation side: a Floating Window that stays on top of other apps, Comment Review (marks insulting, fake-product, flooding and pull-away comments; it never deletes or mutes), transcripts saved as you go, Switch Streamer without stopping, reconnecting when a stream drops, and banned-term alerts (off by default).

<a id="en-screenshots"></a>

## Screenshots

<sub>[中文](#zh-screenshots)</sub>

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/en/home.png" width="100%" alt="Home page: live link, Start button, Spoken language and Brand menus, module cards, Records and System"><br><sub>Home: paste a live link and click Start. Below are the module cards (Captions, Comment Review, Banned-Term Alerts, Flash Sale, Phone Viewing) and Records and System, one line each.</sub></td>
    <td width="50%"><img src="assets/screenshots/en/live.png" width="100%" alt="During a session: Spanish lines with English translations, comments on the right"><br><sub>Live: the original first, the translation under it, comments beside.</sub></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="assets/screenshots/en/phone.png" width="240" alt="The phone page: Spanish lines with translations and a Retranslate button"><br><sub>Phone page: view only, in the phone's own language.</sub></td>
  </tr>
</table>

<sub>The screenshots and the demo show made-up streams.</sub>

<a id="en-quick-start"></a>

## Quick start

<sub>[中文](#zh-quick-start)</sub>

You need macOS 12.3 or later, or Windows, and about 6 GB of free disk space. The first launch downloads software and models from PyPI, Hugging Face and GitHub. A work network that cannot reach those sites stops the install. The flash-sale module needs more: see [What the flash-sale module needs](#en-flash-needs).

1. Open the [latest release](https://github.com/EM917/livecuedesk/releases/latest), download `Source code (zip)` under Assets, and unzip it anywhere.
2. Install Python 3.10 or newer from [python.org](https://www.python.org/downloads/) with the default options. If the launcher finds no Python 3.10 or newer, it opens the download page.
3. Install [Ollama](https://ollama.com/download), a free app that runs models on your computer, and open it once. On Windows the installer is about 1.5 GB and needs administrator rights. When the app starts, it has Ollama download the Hy-MT2 1.8B translation model (about 1 GB). Without Ollama, the app translates through Google's free endpoint, which sends caption text to Google.
4. Start the app.
   - On macOS, double-click `TikTok Live Translator.app` (the app file still has its earlier name) and keep it inside its folder. If macOS says it cannot be opened, go to System Settings → Privacy & Security and click Open Anyway. On macOS 14 and earlier, right-click the app and choose Open instead. `Start.command` starts the app from a Terminal window instead. If double-clicking says macOS didn't let the app read the folder it's in, follow the steps in that dialog or use `Start.command`. See [the FAQ](docs/faq.md#folder-permission).
   - On Windows, double-click `Start.bat`. If a warning names an unknown publisher, click Run.

   `Start.bat` opens a black text window and `Start.command` opens a Terminal window. Each one is the app itself, so closing it quits the app.
5. Paste a live link or `@username`, check Spoken language (Spanish + English by default), and click Start. Next time, Recent Streams under the box lists the streamers you opened lately, and one click starts one.

The first launch takes a few minutes. The app sets up its own Python environment and installs what it needs, including ffmpeg and the noise-reduction model. The speech model (up to 3 GB) downloads the first time you click Start, and captions wait until it finishes. To get it before you go live, click Download Now below the input field on the home page (the same button is on the Speech Recognition row in Records and System → Startup Check). The progress shows on the page either way.

Choose the language captions are translated into from the Captions in menu (on the home page it is in the Captions card; during a session, above the captions): Simplified Chinese, Traditional Chinese, English or Spanish. It starts on Chinese, or on English for a new install with an English interface. This menu changes only the captions, not the interface. If an earlier version saved another language here, or the app starts with `--target` and another language code, captions stay in that language and the menu shows it as an extra item.

The interface is in English or Chinese. A new install follows your system language, or uses Chinese when Chinese is anywhere in your macOS preferred languages. An install that was already in use before the English interface existed stays in Chinese after updating. To change it, click 中文 or English at the top right of the home page (the right end of the status bar), or use Records and System → App Language.

During a session, Switch Streamer moves to another streamer. Stop returns to the home page and keeps that session's captions under Previous Session.

### From a terminal

```bash
git clone https://github.com/EM917/livecuedesk.git
cd livecuedesk && python3 main.py     # python main.py on Windows
```

```bash
python3 main.py --demo        # preview the window without a stream
python3 main.py --doctor      # print the hardware check
python3 main.py --ui-lang en  # English interface for this launch only
```

Flags need a terminal: the `.app` does not take them, while `Start.command` and `Start.bat` pass them on. Add `--browser` to use a browser tab instead of the app window. More: [all flags](docs/command-line.md), [disk space and hardware](docs/hardware.md), [interface language](docs/interface-language.md).

### Updating

The app checks GitHub for a new version when it starts. A banner at the top of the window then shows an Update Now button if you installed with git, or a download link if you installed from the zip. The banner stays hidden while a stream is running and comes back on the home screen. Click the version number at the bottom of the window to check by hand. During a stream, the answer appears next to the version number.

Update Now installs the release named in the banner, not changes made after it that are not released yet. If the new version then starts twice and its window does not connect either time, the third launch goes back to the version you had before and opens it again. A dialog says which version it went back to, on macOS and on Windows. On a Mac started from a Terminal window, for example with `Start.command`, that window shows the line instead. A single crash or force-quit before the window connects does not by itself bring the old version back: the next launch runs the new version again. Opening the app twice at once does not count either, and neither does force-quitting it after its window has connected. The app does not go back if files in its folder were changed by hand.

If the update replaces flash-sale files while the flash-sale module is running, Update Now does not update and asks you to quit the dedicated Chrome first. After an update that replaced them, the new flash-sale module takes effect the next time you open it. If the message says the update replaces flash-sale files while the flash-sale module is running, quit the dedicated Chrome with ⌘Q, wait a few seconds, then click Update Now again.


The app also updates yt-dlp, which finds the stream URL, on its own. It installs only versions released at least 7 days earlier, and never while monitoring or during Update Now. When TikTok refuses the comment connection, the app looks for a newer TikTokLive, which fetches viewer comments, under the same rules: only a 7.x version released at least 7 days earlier, and not while monitoring or during Update Now. Refusals come while monitoring, so in practice this check installs nothing, and the Comments panel says the component isn't updated during monitoring. TikTokLive is also installed in these other ways. When it is missing, the app installs it at startup or when a stream needs comments, and at startup it upgrades a TikTokLive older than 7.0.1. Both take the newest 7.x version whatever its release date, do not wait for monitoring to stop, and are tried at most once an hour. Update Now also installs a newer TikTokLive when the new release requires one. [Details](docs/fault-tolerance.md#keeping-the-stream).

<a id="en-updating-zip"></a>

### Updating a zip install

Your settings and records are kept inside the app folder, so do not replace the old folder with the new one. Unzip the new version next to it, and before you start it, copy these from the old folder into the new one:

- `settings.json`: your settings and API keys
- `banned_terms.txt` and `glossary.txt`
- `logs/`: the audit log of every session, which records what was recognized and matched
- `transcripts/`: saved captions and comments
- your own `.txt` files in `profiles/` and `brands/`
- `comment_guard/local/` and `comment_guard/marked/`: your Comment Review rules and watch lists

Then start the new version, and delete the old folder once everything is there.

<a id="en-translation-engines"></a>

## Translation engines

<sub>[中文](#zh-translation-engines)</sub>

Captions for Spanish streams are what the app is tuned and tested on; other spoken languages can be picked in the Spoken language menu.

Choose the engine in Captions → Translation Engine on the home page. API keys go there too and are saved in `settings.json` on your computer.

| Engine | Runs | Key |
|---|---|---|
| Automatic (default) | On your computer if it finds a local model; if not, on Google's servers | No |
| Local Hy-MT2 1.8B | On your computer, through Ollama | No |
| Local Hy-MT2 7B | On your computer, through Ollama. Needs a separate download and about 16 GB of RAM | No |
| DeepL | DeepL's servers | Yes |
| Claude | Anthropic's servers | Yes |
| OpenAI-compatible API | The provider's servers, or your own such as LM Studio | Yes |
| Google (free) | Google's servers | No |
| Don't Translate | Nothing runs: captions stay in the original language | No |

Automatic checks whether Ollama on your computer has Hy-MT2 1.8B, then TranslateGemma, and uses Google's free endpoint if it finds neither. It never picks the 7B model.

Glossaries keep product names right. There are three files:

- `profiles/<username>.txt`: one streamer's wording
- `brands/<brand>.txt`: one brand's products, picked in the Brand menu
- `glossary.txt`: terms for everyone

Changes apply after Stop and Start. These files stay on your computer. With DeepL, the app also keeps a glossary in your DeepL account.

To translate one caption again with the strongest model you have, hover over it and click Retranslate. [docs/engine-benchmarks.md](docs/engine-benchmarks.md) compares four engines on captions from a real session. For glossaries, DeepL and Retranslate in detail, see [docs/translation-engines.md](docs/translation-engines.md).

<a id="en-flash-sales"></a>

## Flash sales

<sub>[中文](#zh-flash-sales)</sub>

The flash-sale module keeps LIVE flash sales going in TikTok Shop's LIVE Manager during a stream. It has two parts:

- a **background program** (`flash/launcher.mjs`, run with Node.js) that opens a dedicated Chrome window and puts a small panel into the LIVE Manager page;
- the **panel** inside that page (`flash/tiktok-flash-sale-autoroll.user.js`), which does the clicking.

LiveCueDesk itself never opens TikTok's seller pages. It only starts the background program, reads its state and sends it Start, Stop and Resume, all on this computer.

<a id="en-flash-needs"></a>

### What the flash-sale module needs

- **macOS.** On Windows the Flash Sale card does not appear.
- **Google Chrome** in `/Applications/Google Chrome.app`.
- **Node.js 22 or newer.** If it is missing or too old, Open Flash Sale Helper says it could not open, and captions and translation are not affected.
- The app started normally, so that its window uses one of the ports 8765–8774 (this is the default).

The `flash/` folder is part of this repository, so the Flash Sale card appears on macOS as soon as you start the app. There is no separate installer.

### First time

1. Click **Flash Sale**, then **Open Flash Sale Helper**. The background program starts and opens its own Chrome window. This window keeps its own sign-in, separate from your normal Chrome, so sign in to TikTok Shop there yourself. The sign-in is remembered next time.
2. The window opens TikTok Shop Partner Center first (the US address). Click Enter LIVE Manager for the stream's creator yourself, then open the Buy now tab. A small panel titled **Auto-restart** (闪购自动续开 when the panel is in Chinese) appears at the bottom right. The panel follows your Mac's language at first; 中文 / EN on its title bar switches it.
3. On the panel, check the products. Every product starts out ticked; untick the ones you want it to leave alone. Only ticked products are handled. Before the stream, approve what it may do (next section).

There is one sign-in only. Opened from LiveCueDesk, the module always uses the same dedicated Chrome sign-in; there is no account picker. (Choosing between several sign-ins is only possible from the separate Flash Sale Helper app; this repository does not include that app ready-built.)

### What it does when it is running

You switch it on with **Start** on the panel or in LiveCueDesk's Flash Sale panel. Start reloads the LIVE Manager page once; that is expected. While it runs, it:

- **Restarts flash sales that have ended.** When a product's LIVE flash sale has ended, it clicks ⚡, sets the product up again as a recurring flash sale with the panel's Re-Setup Values, and clicks Start. It does not use Duplicate. The factory values are: All rounds 999 (capped at the stock the setup window shows for each variant), Limit per round 5, countdown 10 s, duration 10 min, 30 s between rounds. You can change them on the panel. In one run, one product is restarted at most 300 times.
- **Restarts sales you ended with End.** Clicking End on a product does not keep it stopped; untick it on the panel instead.
- **Starts flash sales that are ready.** It clicks Start on cards marked "ready to start".
- **Clicks OK on the confirmation pop-up** that appears after Start, for each kind of pop-up you have approved. That includes the pop-up that appears when you click Start yourself: if that kind is approved and the pop-up stays open for about 3 seconds with nobody clicking it, it clicks OK for you.
- **Publishes giveaways (off by default).** With **Auto-publish giveaways** switched on, it publishes the next ticked giveaway when the current one ends. A giveaway cannot be cancelled once it starts and viewers see it right away, so tick carefully.
- **Sets up products with no rounds set (off by default).** With **Set up products with no rounds set** switched on, ticked products whose card shows ⚡ but no rounds or quantity are set up with the Re-Setup Values and started.
- **Scrolls the Buy now list** to find products that stopped, and, after it has gone through the list, clicks ↻ next to Buy now once in a while. It may type a product ID into the list's search box to check one product, then clears it.
- **Clicks Retry** when the product list shows System error.

It does **not**:

- change or type prices (it uses the price already filled in in the setup window, and does not check it);
- add products;
- touch the first products in the Buy now list (the first 2 by default, 0–10 on the panel) or products you unticked;
- click other pop-ups it did not open, or solve captchas (it pauses and waits for you).

### What needs your approval

Before it sets up sales with a set of Re-Setup Values, clicks Start on "ready to start" cards, clicks a kind of confirmation pop-up, publishes a giveaway batch, or sets up products with no rounds set, you approve it **on the panel in the dedicated Chrome** ("Approve All for Today" covers everything listed). Until then only that item waits. Approvals are recorded under the TikTok account that is signed in. They expire at the next 06:00, this Mac's time (approvals given between 04:00 and 05:59 last until the 06:00 after that), and when the signed-in account changes.

LiveCueDesk shows how many items are waiting for approval, but it has no approve button.

### When it stops by itself

After a cut-off time you set on the panel, it no longer sets up sales, clicks Start or publishes giveaways; sales already running finish as usual. It stops on its own at the next 06:00 after Start (same rule as approvals), after 16 hours, when the signed-in TikTok account changes, when the Mac slept or the page hung for 10 minutes, if it never sees signs of a live stream within 3 hours of Start, or if it has seen none for 30 minutes after it last did (60 minutes while the list or the page is not in a normal state). After it stops by itself, click Start to run it again. A product that fails 3 times in a row is no longer restarted automatically, and 5 failures in a row, counted over all products together, pause the whole run; to carry on, click **▶ Resume** on the panel in the dedicated Chrome.

### Controlling it from LiveCueDesk

The **Flash Sale** card (during a session, its cell in the top bar) turns yellow when something needs a person, for example: the page needs a sign-in or a captcha, the module is paused, a product has been stopped for over a minute without being restarted, the module's state has not updated for 15 seconds or cannot be read, or there is a new problem record. Its panel shows the module's state, each product's flash-sale state and its recent records.

- **Start** takes two clicks: click once, then again within 6 seconds.
- **Stop** and **Resume** take one click. Resume in LiveCueDesk appears only when the module is paused because you clicked Don’t Approve. If Stop cannot get through (the module is not answering, busy or reloading the page), it is tried again every 3 seconds for up to 30 seconds. If the LIVE Manager page is showing a browser dialog box (the kind that freezes the page), Stop cannot be used from here until someone dismisses it in the dedicated Chrome. The module never opens such a dialog itself.
- **Open Flash Sale Helper** starts the background program if it is not running.
- Quitting, restarting or updating LiveCueDesk does not stop the module. To quit it, press ⌘Q in the dedicated Chrome; the background program quits with it.
- Each Start, Stop and Resume sent from LiveCueDesk is recorded on this computer in `logs/actions-YYYYMMDD.jsonl`.
- In demo mode (`--demo`) there is no Flash Sale card.

<a id="en-flash-local"></a>

### What stays on your computer

The dedicated Chrome's sign-in, the control key, the panel's settings and the run log are on this Mac: `~/Library/Application Support/FlashSaleHelper/` and `~/Library/Logs/FlashSaleHelper.log`. LiveCueDesk talks to the module only at `127.0.0.1:9334` with that control key. The background program controls the dedicated Chrome through Chrome's remote debugging port on this Mac (9333). While the module is open, the Mac does not go to sleep from inactivity; closing the lid still puts it to sleep.

More: [the flash-sale guide](docs/flash-sale-guide.md) (panel, approvals, troubleshooting), [the Flash Sale card in the console](docs/flash-sale-console.md), [the interface between the two](docs/flash-status-contract.md).

<a id="en-phone-viewing"></a>

## Phone Viewing

<sub>[中文](#zh-phone-viewing)</sub>

Colleagues can follow the captions on their phones. Click **Phone Viewing**, then Start Sharing. A phone on the same Wi-Fi scans the QR code or types the address shown. Allow incoming connections if macOS or Windows asks.

A phone shows captions and alerts. It can ask for one line to be retranslated, and it cannot start, stop or change anything. Each page uses the phone's own language, and up to 12 phones can watch at once.

The link contains an access key, so treat it like a password. Once a phone opens the link, the key leaves the address bar and is kept in that phone's browser, so the phone can reopen the page without scanning again. The QR code keeps working until you click New Link, which disconnects every phone; they then scan the new code. If the computer's local network address changes, the panel shows a new QR code: scan that one, since a code printed earlier points to the old address. For an iPhone Home Screen icon, see [the FAQ](docs/faq.md#phone-viewing). Sharing starts off every time the app starts and stays off until you turn it on; while it is on, a line at the top of the Phone Viewing panel says so and goes away only when you turn sharing off. The link (key) stays the same, so a phone that scanned it before can reuse it once you turn sharing on again. The phone must be on the same network, but anyone on that Wi-Fi may be able to see captions and comments, so turn it off when you stream away from home.

<a id="en-floating-window"></a>

## Floating Window

<sub>[中文](#zh-floating-window)</sub>

While a stream is running, click the Floating Window button in the top bar (only an icon while the app window is narrower than 1,400 px) to open a small dark window that stays on top of other apps. It shows the latest caption, with the original under it, and the most recent comments with their translations (up to five; make the window taller to see all five). Drag it or resize it, and the app remembers where you left it. It only shows things, and banned-term alerts stay in the main window. Click Stop and it closes. If the stream ends or monitoring stops with an error, it stays open and says Stream ended or Monitoring stopped, with a Show Main Window button. On a Mac, if the app is not the active app, its Dock icon bounces once. The Floating Window button is there only when the app runs in its own window, not with `--browser`.

<a id="en-comment-review"></a>

## Comment Review

<sub>[中文](#zh-comment-review)</sub>

The app marks viewer comments that:

- insult or threaten
- call products fake or a scam, or call for reports or for people not to buy
- flood the chat: one viewer posting in bursts or repeating one sentence
- pull people to another stream or shop

Different accounts sending the same sentence are not flagged, because that is usually a giveaway chant the streamer asked for. The app only counts it in the audit log.

During a session, a line at the top of the window counts what you have not looked at yet, for example "2 items to review · 1 unclear".

A flagged comment gets a bar on its left edge: red when a rule matched clearly, yellow when the rules are not sure. A rule you have not confirmed makes a yellow bar at most, even on a clear match. The threat and report rules that come with the app are mostly confirmed. The rest, insults for example, stay yellow until you confirm them.

Comment Review only reads: it cannot delete comments or mute anyone, and phones do not show it. It is on by default, and its rules run on your computer without any model. To turn it off, go to Comment Review. For confirming rules, marking viewers, the optional Claude review and the rules folder, see [docs/comment-review.md](docs/comment-review.md).

<a id="en-banned-term-alerts"></a>

## Banned-Term Alerts

<sub>[中文](#zh-banned-term-alerts)</sub>

Alerts are off by default. Turn them on in Banned-Term Alerts with Show alert on match.

Matching runs on the recognized Spanish text, so an alert does not wait for the translation. A match opens a red Possible Banned Terms panel at the top of the window. The list is `banned_terms.txt` in the app folder, one word or phrase per line. Save it, then click Stop and Start. With alerts off, matches are still written to the audit log. The shipped list is a starting point, so review it before you rely on it. Details: [docs/banned-terms.md](docs/banned-terms.md).

<a id="en-when-something-goes-wrong"></a>

## When something goes wrong

<sub>[中文](#zh-when-something-goes-wrong)</sub>

**The app says TikTok didn't provide a stream URL for this live stream (code 4003110).** TikTok's interface gave the app no stream URL for this live link, and it does not say why. Click Start again a little later. If the stream plays in your browser, you can copy its `.flv` address from there and paste it after the live link, separated by a space ([details](docs/fault-tolerance.md)). To check your own logs for this streamer, run `python3 tools/diagnose_room.py @streamer --history-only` in a terminal. It sends no requests.

**A Startup Check row is red.** Open Records and System → Startup Check. Each row shows its fix underneath, and a failing check stays in a banner at the top of the window until a later check passes. A common cause is an incomplete noise-reduction model: delete `models/bd.rnnn` and start again.

**The notice at the top, or the Browser Login row, says macOS did not allow access.** Only streams where TikTok gives the stream URL to signed-in viewers need this step. macOS wants Full Disk Access for the Python interpreter, not for the app. The notice at the top of the window (it appears after you click Start) shows the path to add, and so does the Browser Login row in Records and System → Startup Check when no browser has a TikTok sign-in. On a Mac, click **Show All Steps** on the notice: steps 1 and 2 each have a button.

1. Click **Open Full Disk Access Settings**. It opens System Settings → Privacy & Security → Full Disk Access.
2. Click **Show Python in Finder**, drag the selected file into the list, and turn its switch on. It is listed as `python3.x`, not under the app's name. Do this for each path shown. Only if you started the app from a terminal (for example with `Start.command`): click **Show Terminal in Finder** and drag Terminal into the list too.
3. Press ⌘Q to quit the app completely and open it again. If you started it from a terminal and macOS asks to quit and reopen Terminal, do that, then start the app again.

The buttons only open System Settings and Finder. The app never changes the setting itself. If a button says it couldn't open, or dragging doesn't work, add the file by hand: in the Full Disk Access list click +, press ⌘⇧G in the file window, paste the path from the notice, press Return, click Open, and turn its switch on. Terminal's path is `/System/Applications/Utilities/Terminal.app`.

After step 2 you can click **Check Again** on the notice or on the Browser Login row: the app looks again right away and says whether it can read Safari now, or whether you still need step 3. When the notice is showing, switching back to the app window does the same.

The notice has a close button (×). Once closed, it stays closed while the app keeps seeing the same thing. It comes back if TikTok doesn't provide a stream URL, if what the app sees changes, or after you quit and reopen the app. The Full Disk Access steps are still in the Browser Login row.

If the entry is already in the list with its switch on and you still see "macOS didn't allow access", select it, click −, and do step 2 again. The permission goes to the Python interpreter, not just this app, so any script run with that Python can read protected data on this computer. When you no longer need it, turn the switch off in the same list. If the audit log shows `cannot_decrypt`, click Start again. If a Keychain dialog then asks for "Chrome Safe Storage", enter your Mac login password and choose Always Allow.

**Update Now does not start or finish.** The message says what went wrong. In most cases it also shows a command with a Copy button. Run it in Terminal, or in PowerShell on Windows. If the message lists app files you changed, the command discards those changes, so skip it if the changes were on purpose. In three cases the message gives the download page and no command: the app cannot recognize the new version's tag, the release is not on the branch your copy follows, or that branch has nothing newer than the version you have. If you were monitoring, the message comes as a notice with no command, and the app stays on the current version. If the message says the update replaces flash-sale files while the flash-sale module is running, quit the dedicated Chrome with ⌘Q, wait a few seconds, then click Update Now again.

**Captions fall behind and the window warns about a backlog.** In a terminal, run `ollama ps`. If more than one model is loaded, unload the extra one with `ollama stop <model>`. If that does not help, use a smaller speech model, which is a flag, so start the app from a terminal: `python3 main.py --model small`. On a Mac with 8 GB of RAM, `--model large-v3-turbo` or `--model small` fits better than the default.

**The status says Live but no captions appear.** The app skips silent or low-confidence audio on purpose, for example while the streamer plays music or is not speaking. When much of the audio stays below the speech recognition threshold, a notice at the top of the window says how much arrived and how much was sent to recognition. If someone is clearly speaking and nothing appears, start from a terminal with `python3 main.py --denoise off`, or try a different `--model` size.

**The Comments panel is empty or shows the original text without a translation.** Check these:

- Comments are translated by Hy-MT2 1.8B, TranslateGemma or Claude, and by no other engine.
- A stream URL pasted on its own has no comments. Use the live link or `@username`.

**A phone cannot open the Phone Viewing link.** Check in this order:

- The phone is on the same Wi-Fi as the computer.
- Another address from the list in the panel works.
- The same link opens in a browser on the computer.

If WeChat shows a warning, open the link in a browser from its top-right menu.

**The app quit when the black window on Windows closed.** Closing that window quits the app. Start it again with `Start.bat`.

For a stuck download, a busy port and other problems, see [docs/faq.md](docs/faq.md).

**Open Flash Sale Helper says it could not open.** Check that Node.js 22 or newer is installed and Google Chrome is in Applications, then click it again. If it says the background program is still open but not answering, press ⌘Q in the dedicated Chrome, wait a few seconds and click again. For problems inside the panel, see [the flash-sale guide](docs/flash-sale-guide.md#troubleshooting).

<a id="en-limits"></a>

## Limits

<sub>[中文](#zh-limits)</sub>

- TikTok's interfaces are unofficial and may change. For some live streams TikTok does not provide a stream URL, and the app cannot get one.
- Translations can be wrong, most often on product names and slang.
- On a computer without Apple Silicon or an NVIDIA GPU, recognition can fall behind. Audio more than 60 seconds behind is dropped, oldest first, and the window shows how much.
- Hy-MT2 1.8B, TranslateGemma and Claude translate viewer comments; the other engines show the original.
- Phone Viewing needs the phone to be on the same network. It uses plain http, so phones get no system notifications, and sound may stop when a phone locks.
- Select and copy text from the window, or export a whole session from Records and System → Transcripts. The window keeps the last 300 captions and 100 comments, and a reload shows the same ones again. Clear above the captions and Clear Comments in the comment column remove them from the app too, so they do not come back after a reload; the session's transcript file still has them. Each takes two clicks: the first turns the button into Clear?, and a second click within 6 seconds clears. A phone that connects later sees the last 100 of each. The app never deletes transcripts, so clear the `transcripts` folder yourself when you no longer need them.
- The terminal, the logs and the audit log are always in Chinese, whatever the interface language.
- The flash-sale module runs on macOS only and with one dedicated Chrome sign-in. It depends on the LIVE Manager page as it looks now; when TikTok changes that page, it may stop finding buttons until it is updated.
- Platform rules may not allow automated actions. Check them yourself before you use the flash-sale module; you use it at your own risk. Follow local laws, and do not rebroadcast or redistribute other people's content.

<a id="en-privacy"></a>

## Privacy

<sub>[中文](#zh-privacy)</sub>

Speech recognition always runs on your computer. So do Hy-MT2 and TranslateGemma, and Don't Translate sends nothing out. Automatic looks for Hy-MT2 1.8B, then TranslateGemma, in Ollama on your computer. It looks when the app starts, when you pick Automatic again, and after the app itself starts Ollama or finishes downloading a model. If it finds one, captions stay on your computer. If it finds none (not installed, not running, not downloaded yet, only the 7B model installed, or the lookup timed out), it sends caption text to Google, and it does not look again if you start Ollama or download a model yourself while the app is open. To keep captions on your computer, pick "Local Hy-MT2 1.8B" or "Local Hy-MT2 7B" in Captions → Translation Engine yourself: when they fail, the app shows only the original text and does not switch to Google on its own. If you start the app from the command line, `--translator gemma` picks TranslateGemma the same way. (If you pick a local engine whose model is not on this computer yet while Ollama is running, the app keeps using the previous engine until the model has downloaded, then switches. If you pick it during a live stream, the download starts after you stop. If the previous engine is Google, captions still go to Google until the switch.)

With DeepL, Google or Claude, caption text goes to that provider. With an OpenAI-compatible API it goes to the server you set up, which can be your own. If your DeepL quota runs out, the app switches to a local model, or to Google when there is none, and the Translation Engine row says so. A switch to Google also puts a notice at the top of the window, and it stays there until you choose an engine again. With Claude, viewer comments and Retranslate requests go to Anthropic too.

Viewer comments come from TikTok through TikTokLive, which signs its connection through the third-party Euler Stream service. The app also contacts TikTok for the stream and GitHub to check for updates. It downloads software and models from PyPI, Hugging Face, ollama.com and GitHub.

Comment Review's rules run on your computer. If you choose the Claude review, comments the rules are unsure about go to Anthropic, up to 8 in one call and each with the same viewer's previous comment from the last 2 minutes. Phone numbers, strings of 7 or more digits, links, emails and `@handles` are masked first.

Transcripts stay on your computer. A transcript holds what the streamer said, its translation, and the viewers' comments with their display names. It is a separate file from the audit log, which never holds comment text. The app never uploads transcripts or deletes them.

Recognition audio clips stay on your computer too. The app keeps a few seconds of stream audio around flagged segments, banned-term matches, captions you retranslate and one segment in 50 for comparison, in `logs/asr-evidence/`, and removes the oldest past 1 GB or 14 days. It is the stream's mixed audio, so other voices on the stream are in it. Records and System → Storage shows the clips and deletes them, and `"asr_evidence": false` in `settings.json` stops saving new ones. Details: [docs/faq.md](docs/faq.md#recognition-audio).

Phone Viewing opens a port on your network while sharing is on and closes it when sharing is off. Phones see captions, not settings, file paths, cookies or the stream address. The app's own window, where you start and stop and change settings, opens from this computer only.

The flash-sale module works only in its own Chrome window, on your seller account, and its files stay on this Mac (see [What stays on your computer](#en-flash-local)). LiveCueDesk reads the module's state and product titles from it on this computer; product titles are not sent to phones and are not printed in the terminal.

<a id="en-how-it-works"></a>

## How it works

<sub>[中文](#zh-how-it-works)</sub>

<p align="center">
  <img src="assets/audio-chain.en.svg" width="1000" alt="Audio chain: stream, denoise, recognition, then captions, translation and alerts">
</p>

The app finds the stream URL, pulls the audio with ffmpeg, quiets background music, and cuts it into short segments. Whisper turns each segment into text. The text goes to the window at once. Translation and banned-term matching start from the same text and never hold it up.

When the app starts, Startup Check runs each part once (noise reduction, translation, the audit log) and shows a fix next to anything that fails.

Each session also writes an audit log in `logs/`, one record per segment: the accepted text, the candidates the quality filter rejected, banned-term matches and the translation.

A second file per session, the transcript, goes in `transcripts/`. It is written line by line as things happen: each caption with its translation (a Retranslate result replaces the first one), and each viewer comment with its translation. If the app crashes, everything written so far is still there. In Records and System → Transcripts, Export Latest Session writes three files next to it and opens the folder: a Markdown file with captions and comments in separate sections, a CSV file you can open in Excel, and an SRT subtitle file with the translation first and the original under it. Comments never go into the audit log; they are only in the transcript.

[Open the interactive diagram](https://em917.github.io/livecuedesk/architecture/audio-chain.en.html) to search components, trace a route and step through the chapters. The same chain as editable text is in [docs/architecture/mermaid.md](docs/architecture/mermaid.md), and [docs/fault-tolerance.md](docs/fault-tolerance.md) explains how the app keeps a stream alive.

<a id="en-for-developers"></a>

## For developers

<sub>[中文](#zh-for-developers)</sub>

- In the code, `tlt` and `fsa` are short for the earlier names of the two parts; they are kept inside the code.
- Tests: `pytest tests/ -q` and `node --test tests/*.test.mjs`, as in `.github/workflows/ci.yml`. The flash-sale quick check (syntax and one test file, macOS, Node 22+): `bash tools/flash/run_checks.sh`.
- The other flash-sale tests in `tests/flash_helper/` start headless Chrome and a background program on local ports; see the comments at the top of each file before you run them.

<a id="en-credits-and-license"></a>

## Credits and license

<sub>[中文](#zh-credits-and-license)</sub>

- [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and [mlx-whisper](https://github.com/ml-explore/mlx-examples): speech recognition
- [TikTokLive](https://github.com/isaackogan/TikTokLive): viewer comments
- [yt-dlp](https://github.com/yt-dlp/yt-dlp): stream lookup
- [FFmpeg](https://ffmpeg.org/): audio processing, including its RNNoise filter
- [rnnoise-models](https://github.com/GregorR/rnnoise-models): the noise-reduction model (beguiling-drafter)
- [Ollama](https://github.com/ollama/ollama), [Hy-MT2](https://github.com/Tencent-Hunyuan/Hy-MT2) and [TranslateGemma](https://ollama.com/library/translategemma): local translation

Copyright © 2026 [Elon Mei (EM917)](https://github.com/EM917). Released under the [MIT License](LICENSE).

This is an independent project. It is not affiliated with, endorsed by, or sponsored by TikTok or ByteDance. TikTok is a trademark of its owner.

---


<a id="zh"></a>

# LiveCueDesk

<p align="center"><img src="assets/icon-1024.png" width="128" alt="icon"></p>

<p align="center"><img src="assets/demo.zh.gif" width="760" alt="演示：每句西语原文下面是中文译文，右边是翻译后的观众弹幕"></p>

**Language / 语言：[English](#en) | 中文**

---

**给 TikTok 直播用的中控。**

它把直播里主播说的话实时变成两种语言的字幕：识别出来先上屏原文，译文补在下面。闪购部分会把已经结束的直播闪购重新开起来：它在一个你自己登录的专用 Chrome 窗口里工作，在中控里开始、停止。同事可以用手机跟着看字幕。

> **用闪购部分之前：** 它会替你在 TikTok Shop 的卖家后台里点按钮。平台规则可能不允许自动操作，用之前请自己看清楚，风险自负。本项目与 TikTok 无关联。

<a id="zh-what-it-does"></a>

## 能做什么

<sub>[English](#en-what-it-does)</sub>

LiveCueDesk 做三件事。翻译是第一样，另外两样用不用随你。

1. **直播翻译。** 实时字幕，每句下面是译文，观众弹幕在旁边的面板里。语音识别在你的电脑上跑，装了 Ollama 之后翻译也可以在本机。这一部分不用注册，不用 API 密钥。不是每个直播间都能用：有些直播间 TikTok 不把流地址给程序，就出不了字幕。[详见](#zh-translation-engines)
2. **闪购（只在 macOS 上，你打开它之前什么都不做）。** 首页有一张「闪购」卡片（直播时是顶栏上的小格），看得到闪购部分的状态，有「开始」「停止」「继续」。闪购部分本身在一个专用 Chrome 窗口里工作：LIVE Manager 里某个商品的直播闪购结束了，它就把它重新设成循环闪购，再点 Start。它还会做另外几件事，有的默认关着，全部列在[闪购](#zh-flash-sales)一节。它不改价格，也不加商品。
3. **手机同看。** 同事在同一个 Wi-Fi 下扫二维码，用手机跟着看字幕。手机只能看，和请求重译某一句。[详见](#zh-phone-viewing)

翻译这一边还有：始终在最上面的浮窗；弹幕留意（标出辱骂、说假货、刷屏、引流的弹幕，只标不删、不禁言）；边播边存的字幕记录；「换主播」不用先停；直播流断了自动重连；违禁词报警（默认关）。

<a id="zh-screenshots"></a>

## 界面截图

<sub>[English](#en-screenshots)</sub>

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/zh/home.png" width="100%" alt="首页：直播间地址、开始翻译按钮、主播语言和本场品牌下拉、模块卡片、记录与系统"><br><sub>首页：粘贴直播间地址，点「开始翻译」。下面是模块卡片（字幕、弹幕留意、违禁词报警、闪购、手机同看）和「记录与系统」，每项一行。</sub></td>
    <td width="50%"><img src="assets/screenshots/zh/live.png" width="100%" alt="直播中：每句西语原文下面是中文译文，右边是弹幕"><br><sub>直播中：原文在上，译文在下，弹幕在旁边。</sub></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="assets/screenshots/zh/phone.png" width="240" alt="手机页：每句西语原文带中文译文和「重译」按钮"><br><sub>手机页：只能看，按手机自己的语言显示。</sub></td>
  </tr>
</table>

<sub>截图和演示动图里的直播都是虚构的。</sub>

<a id="zh-quick-start"></a>

## 快速开始

<sub>[English](#en-quick-start)</sub>

需要 macOS 12.3 或更新的系统，或者 Windows，另外留出约 6 GB 的磁盘空间。第一次启动要从 PyPI、Hugging Face 和 GitHub 下载组件和模型。公司网络连不上这几个网站，就装不下去。闪购部分还要别的东西，见[闪购部分要什么](#zh-flash-needs)。

1. 打开[最新 Release](https://github.com/EM917/livecuedesk/releases/latest)，在 Assets 里下载 `Source code (zip)`，解压到任意位置。
2. 从 [python.org](https://www.python.org/downloads/) 装 Python 3.10 或更新的版本，安装选项保持默认。找不到 Python 3.10 或更新的版本时，启动程序会打开下载页。
3. 装 [Ollama](https://ollama.com/download)（免费的，在你电脑上运行模型的软件），装完打开一次。Windows 上安装包约 1.5 GB，需要管理员权限。程序启动后会让 Ollama 下载翻译模型 Hy-MT2 1.8B（约 1 GB）。不装 Ollama 也能用，翻译会改走 Google 的免费接口，字幕文本会发给 Google。
4. 启动程序。
   - macOS：双击 `TikTok Live Translator.app`（程序文件还是原来的名字），别把它拖出所在的文件夹。如果提示打不开，到「系统设置 → 隐私与安全性」点「仍要打开」；macOS 14 及更早的系统，改成右键点程序，选「打开」。`Start.command` 是另一种启动方式，会在「终端」窗口里启动。双击后提示「macOS 没让本程序读它所在的文件夹」时，照对话框里的几步做，或者改用 `Start.command`。见[常见问题](docs/faq.zh-CN.md#zh-folder-permission)。
   - Windows：双击 `Start.bat`。如果弹出「发布者未知」的警告，点「运行」。

   `Start.bat` 会多开一个黑色的文字窗口，`Start.command` 会多开一个「终端」窗口。它们就是程序本身，关掉它们程序就退出。
5. 粘贴直播间地址或 `@用户名`，确认「主播语言」（默认西语 + 英语），点「开始翻译」。下次可以直接点输入框下面的「最近的直播间」，列出的是你最近打开过的主播，点一下就开始。

第一次启动要几分钟：程序会建好自己的 Python 环境，装上需要的组件，包括 ffmpeg 和降噪模型。语音模型最多约 3 GB，在第一次点「开始翻译」时下载，字幕要等它下完。想在开播前就下好，点首页输入框下面的「现在下载」（「记录与系统 → 启动自检」里「语音识别」那一行也有同一个按钮）。两种方式页面上都有进度。

字幕译成哪种语言，在「字幕译成」菜单里选（首页在「字幕」卡片里，直播中在字幕区上方）：简体中文、繁体中文、英语、西班牙语。默认是中文，新装且界面是英文时默认是英文。这个菜单只改字幕，不改界面。以前的版本在这里存过别的语言，或者用 `--target` 加别的语言代码启动时，字幕照旧译成那种语言，菜单里多出这一项。

界面有中文和英文两种。新装的程序跟着系统语言走，macOS 首选语言里只要有中文就用中文；英文界面出现之前就在用的安装，升级后仍是中文。想改就点首页右上角（状态条最右边）的「中文」或「English」，或者到「记录与系统 → 界面语言 · Language」。

直播中点「换主播」，可以改听另一个主播。点「停止」回到首页，这一场的字幕留在「上一场字幕」里。

### 从命令行启动

```bash
git clone https://github.com/EM917/livecuedesk.git
cd livecuedesk && python3 main.py     # Windows 用 python main.py
```

```bash
python3 main.py --demo        # 不连直播，预览界面
python3 main.py --doctor      # 打印硬件检测结果
python3 main.py --ui-lang zh  # 只这一次用中文界面
```

启动参数只能在终端里加：`.app` 不接受参数，`Start.command` 和 `Start.bat` 会把参数传给程序。加上 `--browser`，界面就在浏览器标签页里打开，不用应用窗口。更多内容：[全部命令行参数](docs/command-line.zh-CN.md)、[磁盘空间和硬件](docs/hardware.zh-CN.md)、[界面语言](docs/interface-language.zh-CN.md)。

### 更新

程序每次启动都会去 GitHub 查有没有新版本。有的话，窗口顶部出现一条横幅：用 git 装的，横幅上是「一键更新」按钮；用 zip 装的，是下载链接。直播进行中不显示这条横幅，停止后回到首页再显示。也可以随时点窗口底部的版本号手动检查，直播中检查的结果写在版本号旁边。

「一键更新」装的是横幅上写的那个发布版本，不会装它之后还没发布的改动。新版本如果启动了两次、窗口两次都没连上，第三次打开时会自动退回更新前的版本，再重新打开。退回后会弹窗说明退回到了哪个版本，Mac 和 Windows 都弹；Mac 上从「终端」启动的话（比如用 `Start.command`），这句话写在「终端」窗口里，不弹窗。窗口连上之前只崩了一次、或者只被强行退出一次，不会因此退回，下一次打开照常用新版本。同时双击打开两次不算，窗口连上之后再强行退出也不算；程序文件夹里的文件被手动改过的话，不会退回。

这次更新要换闪购的文件、而闪购部分正开着时，「一键更新」不更新，会请你先退出专用 Chrome。换过闪购文件的更新装好以后，新的闪购部分下次打开时生效。提示说这次更新要换闪购的文件、闪购部分正开着的话，在专用 Chrome 里按 ⌘Q 退出，等几秒，再点「一键更新」。


程序还会自己更新 yt-dlp（查找直播流地址用），只装发布满 7 天的版本，监听中和「一键更新」进行中都不装。TikTok 拒绝弹幕连接时，程序会按同样的规矩找新的 TikTokLive（获取观众弹幕用）：只装发布满 7 天的 7.x 版本，监听中和「一键更新」进行中都不装。拒绝都发生在监听中，所以实际上这一步什么也不装，「观众弹幕」面板会写「监听中不更新弹幕组件」。TikTokLive 另外还有这些安装途径：没装的话，启动时、或者一场直播要用弹幕时会装；启动时版本低于 7.0.1 的会升级。这两种装的都是 7.x 里最新的一版，不看发布满不满 7 天，也不等监听停下，一小时最多各试一次。新版本要求更新的 TikTokLive 时，「一键更新」也会装上。[详细说明](docs/fault-tolerance.zh-CN.md#保住直播流)。

<a id="zh-updating-zip"></a>

### 更新（ZIP 安装）

设置和各种记录都放在程序文件夹里，所以不要拿新文件夹直接替换旧文件夹。把新版本解压在旁边，第一次启动它之前，先把这几样从旧文件夹复制到新文件夹：

- `settings.json`：设置和 API 密钥
- `banned_terms.txt` 和 `glossary.txt`
- `logs/`：每一场的审计日志，记着识别出的话和违禁词命中
- `transcripts/`：保存下来的字幕和弹幕
- `profiles/`、`brands/` 里你自己的 `.txt` 文件
- `comment_guard/local/` 和 `comment_guard/marked/`：弹幕留意的规则和关注名单

然后启动新版本，确认都在了再删掉旧文件夹。

<a id="zh-translation-engines"></a>

## 翻译引擎

<sub>[English](#en-translation-engines)</sub>

程序主要按西语直播调过、测过；别的主播语言可以在「主播语言」菜单里选。

引擎在首页的「字幕 → 翻译引擎」里选，API 密钥也填在那里，保存在你电脑上的 `settings.json` 里。

| 引擎 | 在哪里跑 | 要密钥吗 |
|---|---|---|
| 自动（默认） | 查到本地模型就在本机；查不到就走 Google 的服务器 | 不要 |
| 本地 Hy-MT2 1.8B | 本机，通过 Ollama | 不要 |
| 本地 Hy-MT2 7B | 本机，通过 Ollama。要另外下载，需要约 16 GB 内存 | 不要 |
| DeepL | DeepL 的服务器 | 要 |
| Claude | Anthropic 的服务器 | 要 |
| OpenAI 兼容 API | 服务商的服务器，也可以是你自己的，比如 LM Studio | 要 |
| Google 免费接口 | Google 的服务器 | 不要 |
| 不翻译，只显示原文 | 什么都不跑，字幕只有原文 | 不要 |

「自动」先查本机 Ollama 里有没有 Hy-MT2 1.8B，再查 TranslateGemma，都查不到就用 Google 的免费接口。它不会自动选 7B。

词表帮你把商品名翻对，有三份文件：

- `profiles/<用户名>.txt`：某个主播的写法
- `brands/<品牌>.txt`：某个品牌的商品，在「本场品牌」菜单里选
- `glossary.txt`：通用的词

改完要点「停止」再点「开始翻译」才生效。这些文件只在你的电脑上。用 DeepL 时，程序还会在你的 DeepL 账号里建一份术语表。

想用手头最强的模型重翻某一句，把鼠标移到字幕上，点「重译」。[docs/engine-benchmarks.zh-CN.md](docs/engine-benchmarks.zh-CN.md) 在一场真实直播的字幕上比较了四个引擎。词表、DeepL 和重译的细节，见 [docs/translation-engines.zh-CN.md](docs/translation-engines.zh-CN.md)。

<a id="zh-flash-sales"></a>

## 闪购

<sub>[English](#en-flash-sales)</sub>

闪购部分在直播时让 TikTok Shop 的 LIVE Manager 里的直播闪购一直开着。它分两块：

- **后台程序**（`flash/launcher.mjs`，用 Node.js 运行）：打开一个专用 Chrome 窗口，把一个小面板放进 LIVE Manager 页面；
- 页面里的**面板**（`flash/tiktok-flash-sale-autoroll.user.js`）：点按钮的是它。

LiveCueDesk 自己从不打开 TikTok 的卖家页面。它只把后台程序拉起来、读它的状态、给它发「开始」「停止」「继续」，都在这台电脑上。

<a id="zh-flash-needs"></a>

### 闪购部分要什么

- **macOS。** Windows 上没有「闪购」卡片。
- **Google Chrome**，装在 `/Applications/Google Chrome.app`。
- **Node.js 22 或更新的版本。** 没装或版本太低时，点「打开闪购助手」会说没能打开，字幕和翻译不受影响。
- 程序照常启动，窗口用的是 8765–8774 里的一个端口（默认就是）。

`flash/` 文件夹就在这个仓库里，所以在 macOS 上一启动程序就有「闪购」卡片，不用另外装。

### 第一次用

1. 点「闪购」，再点「打开闪购助手」。后台程序会起来，打开它自己的 Chrome 窗口。这个窗口有自己的登录，和你平常用的 Chrome 分开，要你自己在里面登录 TikTok Shop。登录会记住，下次不用再登。
2. 窗口先打开 TikTok Shop 的 Partner Center（美国站的地址）。自己找到这场直播的达人，点 Enter LIVE Manager，再打开 Buy now 标签。右下角会出现一个小面板，标题是「闪购自动续开」（面板是英文时叫 Auto-restart）。面板一开始跟着这台 Mac 的语言，标题栏上的「中文 / EN」可以切换。
3. 在面板上看一遍商品。商品一开始都是打着勾的，不想让它碰的要自己取消勾选；只有打勾的才会处理。开播前先批准它要做的事（见下面）。

只能用一个登录。从 LiveCueDesk 打开时，它一直用同一个专用 Chrome 登录，没有选账号的框。（在几个登录之间选，只有单独的 Flash Sale Helper 程序里才有；这个仓库不带打好的那个程序。）

### 开着的时候它做什么

在面板上，或者在 LiveCueDesk 的闪购面板里点「开始」就开了。开始时 LIVE Manager 页面会先刷新一次，这是正常的。开着的时候它会：

- **把结束了的闪购重新开起来。** 某个商品的直播闪购结束了，它点 ⚡，按面板上「重新设置用」的数字把它重新设成循环闪购，再点 Start。不用 Duplicate。出厂的数字是：总库存 999（每个规格超过设置窗口里的可用库存就按可用库存填）、每轮限购 5、倒计时 10 秒、时长 10 分钟、轮间 30 秒，面板上能改。一次运行里，一个商品最多续开 300 次。
- **你点 End 结束的也照样重新开。** 只点 End 留不住它；不想续开的商品，在面板上取消勾选。
- **把准备好的闪购开起来。** 卡片上写着 "ready to start" 的，它点 Start。
- **点 Start 后弹出的确认框，它替你点 OK**：只点你批准过的那几种框。你自己手动点 Start 弹出来的那个框也算：这一种批准过、框开着约 3 秒没人点时，它替你点 OK。
- **自动发 Giveaway（默认关）。** 打开「自动发 Giveaway」以后，上一场结束后，它就把下一个勾选的 Giveaway 发出去。Giveaway 开始以后取消不了，观众马上看得到，勾之前看清楚。
- **给没设轮次的商品设上（默认关）。** 打开「没设轮次的也设上」以后，打着勾、卡片上带 ⚡ 却还没设轮次和数量的商品，它按「重新设置用」的数字设上，再点 Start。
- **翻 Buy now 列表**找停了的商品，翻完一轮以后，隔一阵点一次 Buy now 旁边的 ↻；为了核对某一个商品，可能在列表的搜索框里输入它的商品 ID，查完清掉。
- 商品列表出现 System error 时，**点 Retry**。

它**不**做：

- 不改价格、不填价格（用设置窗口里已经带好的价格，也不核价）；
- 不加商品；
- 不碰 Buy now 列表最前面的几个（默认 2 个，面板上能设 0–10）和你取消勾选的商品；
- 别的不是它打开的弹窗不点，不过验证码（遇到验证码就暂停，等你处理）。

### 哪些要你批准

它按一组「重新设置用」的数字去设、替你点 "ready to start" 的 Start、点某一种确认框、发一批 Giveaway、给没设轮次的商品设上之前，都要你**在专用 Chrome 里的面板上**批准过（「今天都批准」一次批完列出来的全部）。没批准时只有那一件在等，别的照常。批准记在当时登录的 TikTok 账号下，到下一个早上 6 点失效（按这台 Mac 的时间；04:00–05:59 批的到再下一个早上 6 点），换了登录的账号也失效。

LiveCueDesk 里看得到有几件事在等批准，但没有批准按钮。

### 什么时候它自己停

到了你在面板上设的截止时间，它不再重新设置、不再点 Start、不再发 Giveaway，在跑的闪购照常跑完。下面这些情况它自己停：开始以后的下一个早上 6 点（和批准同一个规则）、开了满 16 个小时、登录的 TikTok 账号变了、电脑睡着或页面卡住满 10 分钟、开始以后 3 个小时一直没看到在播的迹象、看到过以后又 30 分钟没再看到（列表或页面不正常时放宽到 60 分钟）。它自己停了以后，要接着跑就再点「开始」。同一个商品连着 3 次没开成，就不再自动续开它；所有商品加起来连着 5 次，整个暂停，要接着跑，到专用 Chrome 的面板上点「▶ 继续」。

### 在 LiveCueDesk 里管它

需要人去看的时候，「闪购」卡片（直播时是顶栏上的小格）会变黄色，比如：页面要登录或者出了验证码、闪购部分暂停了、有商品停了超过 1 分钟还没续开、状态 15 秒没更新或者读不出来、有新的出错记录。面板里是闪购部分的状态、每个商品的闪购状态和最近的记录。

- 「开始」要点两下：点一下，6 秒内再点一下。
- 「停止」「继续」点一下。中控里的「继续」只在你点了「不批准」而暂停时才出现。「停止」没送到（闪购部分没回应、正忙、正在刷新页面）时，每 3 秒再试一次，最多 30 秒。LIVE Manager 页面上弹着浏览器自带的对话框（页面卡住的那种）时，这里的「停止」点不了，先到专用 Chrome 里把它点掉。闪购部分自己不弹这种框。
- 「打开闪购助手」：后台程序没开时把它拉起来。
- LiveCueDesk 退出、重开、更新，都不会停掉闪购部分。要退出它，在专用 Chrome 里按 ⌘Q，后台程序跟着退出。
- 从 LiveCueDesk 发的每一次「开始」「停止」「继续」，这台电脑上都留一笔记录：`logs/actions-YYYYMMDD.jsonl`。
- 演示模式（`--demo`）下没有「闪购」卡片。

<a id="zh-flash-local"></a>

### 哪些留在你的电脑上

专用 Chrome 的登录、控制密钥、面板的设置和运行日志都在这台 Mac 上：`~/Library/Application Support/FlashSaleHelper/` 和 `~/Library/Logs/FlashSaleHelper.log`。LiveCueDesk 只在 `127.0.0.1:9334` 上、带着那把控制密钥和它说话。后台程序通过这台 Mac 上 Chrome 的远程调试端口（9333）操作专用 Chrome。闪购部分开着时，Mac 不会因为闲着而睡眠；合上盖子照样会睡。

更多：[闪购使用说明](docs/flash-sale-guide.zh-CN.md)（面板、批准、遇到问题）、[中控里的「闪购」卡片](docs/flash-sale-console.zh-CN.md)、[两边的接口说明](docs/flash-status-contract.md)。

<a id="zh-phone-viewing"></a>

## 手机同看

<sub>[English](#en-phone-viewing)</sub>

同事可以用手机跟着看字幕。点「手机同看」，再点「开始同看」。手机连上同一个 Wi-Fi，扫二维码，或者输入面板里显示的地址。第一次打开时，macOS 可能问是否允许接受网络连接，Windows 可能弹出防火墙提示，都选允许。

手机上能看字幕和报警，也能请求重译某一句，不能开始、停止或改设置。每台手机按自己的语言显示，最多 12 台一起看。

链接里带着同看钥匙，要像密码一样保管。手机打开链接以后，钥匙会从地址栏去掉，记在那台手机的浏览器里，之后再打开这个页面不用重新扫码。二维码一直有效，直到你点「换一个链接」：所有手机都会断开，要扫新的二维码。电脑的局域网地址变了，面板上会换成新的二维码，要扫这个新的：之前贴出去的二维码指向原来的地址。从 iPhone 主屏幕图标打开的情况，见[常见问题](docs/faq.zh-CN.md#zh-phone-viewing)。同看每次启动都是关的，要你在面板上点开；点开以后面板顶部一直有一行提示，关掉同看才消失。链接（钥匙）不变，上次扫过码的手机再点开后还能用。只能在同一个局域网里用，但同一个 Wi-Fi 里的人都有可能看到字幕和弹幕，在外面直播时建议关掉。

<a id="zh-floating-window"></a>

## 浮窗

<sub>[English](#en-floating-window)</sub>

监听期间，点顶栏的「浮窗」按钮（应用窗口窄于 1400 像素时去掉图标、只显示「浮窗」两个字；顶栏放不下这两个字的时候，比如「报警开」标签亮着，或者窗口很窄，只显示图标），会打开一个深色的小窗，始终在别的软件上面。里面是最新一条字幕（原文在译文下面）和最近几条弹幕与它们的译文（最多五条，窗口拉高才看得全）。可以拖动、拉大缩小，下次打开还在你放的位置。它只显示，违禁词报警仍然只在主窗口里。点「停止」它就关掉；直播结束或监听出错停下时，它留着，写「直播已结束」或「监听已停止」，下面有「回到主窗口」按钮；Mac 上程序不在前台时，Dock 图标会跳一下。只有程序在自己的窗口里运行时才有「浮窗」按钮，加了 `--browser` 就没有。

<a id="zh-comment-review"></a>

## 弹幕留意

<sub>[English](#en-comment-review)</sub>

程序会标出这几类弹幕：

- 辱骂和威胁
- 说商品是假货、骗局，或者号召举报、号召别买
- 刷屏：同一个人连发，或反复发同一句
- 把观众引到别的直播间或店铺

不同账号发同一句话不会标出来，因为这通常是主播要求的抽奖口令。程序只在审计日志里给它计数。

直播时，窗口顶部有一行提示，汇总还没看的标记，比如「需要留意 2 件 · 拿不准 1 件」。

命中的弹幕左边会有一条色条：红条表示规则明确命中，黄色表示规则拿不准。没确认过的词条，命中了也只显示黄色。出厂词表里，威胁类和举报类的词条大多已经确认，辱骂等其他类别还没有，要你逐条确认。

弹幕留意只读，不能删弹幕，也不能禁言，手机页上看不到它。它默认开着，规则在你的电脑上跑，不用模型。要关掉，到「弹幕留意」。怎么确认词条，以及关注名单、可选的 Claude 复核和规则文件夹，见 [docs/comment-review.zh-CN.md](docs/comment-review.zh-CN.md)。

<a id="zh-banned-term-alerts"></a>

## 违禁词报警

<sub>[English](#en-banned-term-alerts)</sub>

报警默认关闭。要用的话，到「违禁词报警」，打开「命中时弹出报警」。

匹配跑在识别出的西语原文上，不用等译文。命中后，窗口顶部会出现红色的「疑似违禁词」面板。词表是程序文件夹里的 `banned_terms.txt`，一行一个词或短语。保存后点「停止」再点「开始翻译」才生效。报警关着的时候，命中照样写进审计日志。出厂词表只是个起点，用之前请自己过一遍。详见 [docs/banned-terms.zh-CN.md](docs/banned-terms.zh-CN.md)。

<a id="zh-when-something-goes-wrong"></a>

## 遇到问题

<sub>[English](#en-when-something-goes-wrong)</sub>

**TikTok 不把这个直播间的流地址给程序（代码 4003110）。** TikTok 的接口没有给这个直播间返回流地址，也不说明原因。过一会儿再点「开始翻译」。如果这场直播在浏览器里能播放，也可以从浏览器里复制它的 `.flv` 地址，接在直播间地址后面粘进来，中间用空格隔开（[做法说明](docs/fault-tolerance.zh-CN.md)）。想看你自己的日志里这个主播的记录，在终端里运行 `python3 tools/diagnose_room.py @主播用户名 --history-only`，它不发任何请求。

**「启动自检」有一行是红的。** 打开「记录与系统 → 启动自检」，每一行下面写着怎么处理。没处理好的项会一直在窗口顶部显示提示，直到下一次自检通过。常见的原因是降噪模型没下载完整：删掉 `models/bd.rnnn`，再启动一次。

**窗口顶部的提示或「浏览器登录态」说系统拒绝读取。** 只有 TikTok 要登录才给流地址的直播间需要这一步。要加进「完全磁盘访问权限」的是 Python 解释器，不是程序本身。窗口顶部那条提示（点「开始翻译」后出现）里有要加的路径；没有哪个浏览器读到 TikTok 登录时，「记录与系统 → 启动自检」里「浏览器登录态」那一行也有。在 Mac 上点提示里的「**显示全部步骤**」，第 1、2 步旁边各有一个按钮。

1. 点「**打开完全磁盘访问设置**」，会打开「系统设置 → 隐私与安全性 → 完全磁盘访问权限」。
2. 点「**在访达里选中 Python**」，把访达里选中的文件拖进那个列表，再打开它的开关。列表里它叫 `python3.x`。给出几个路径就各做一遍。只有从终端启动程序时（比如双击 `Start.command`）：再点「**在访达里选中终端**」，把「终端」也拖进列表。
3. 按 ⌘Q 完全退出程序，再打开。从终端启动的，系统要「终端」退出并重新打开时照做，再启动程序。

这几个按钮只打开「系统设置」和访达，程序绝不自己改这项设置。按钮说没能打开，或者拖不进去时，手动加：在「完全磁盘访问权限」的列表下面点「+」，在选文件的窗口里按 ⌘⇧G，粘贴提示里的路径，按回车，点「打开」，再打开它的开关。「终端」的路径是 `/System/Applications/Utilities/Terminal.app`。

做完第 2 步，可以点提示或「浏览器登录态」那一行上的「**我加好了，再查一次**」：程序当场再看一次，告诉你现在能不能读取 Safari，还是要做第 3 步。提示挂着时，切回程序窗口也会自动查一次。

这条提示可以点 × 关掉。关掉以后，程序看到的情况没变就不再挂出；TikTok 不给流地址、看到的情况变了，或者退出程序再打开，会重新出现。那几步在「浏览器登录态」那一行里还看得到。

如果列表里已经有它、开关也开着，仍然显示「系统拒绝读取」，选中它点「−」删掉，再做一次第 2 步。这项权限给的是 Python 解释器，不只是本程序：用这个 Python 运行的任何脚本都能读取这台电脑上受保护的数据。不再需要时，在同一个列表里把开关关掉。审计日志里出现 `cannot_decrypt` 的话，再点一次「开始翻译」；如果这时弹出「钥匙串」对话框，要访问「Chrome Safe Storage」，输入这台电脑的登录密码，点「始终允许」。

**「一键更新」启动不了，或者没做完。** 提示里写着哪里出了问题，多数时候下面有一条带「复制」按钮的命令，复制后在「终端」里运行，Windows 上在 PowerShell 里运行。如果提示列出了你改过的程序文件，这条命令会丢掉这些改动，改动是有意的就别运行。有三种情况提示里给的是下载页，没有命令：认不出新版本的标签，那个发布版本不在这份安装跟踪的分支上，或者那个分支上没有比你现在的版本更新的。正在监听时，这句话写在提示里，不给命令，程序继续用当前版本。提示说这次更新要换闪购的文件、闪购部分正开着的话，在专用 Chrome 里按 ⌘Q 退出，等几秒，再点「一键更新」。

**字幕越来越落后，窗口提示有积压。** 在终端里运行 `ollama ps`。如果载入了不止一个模型，用 `ollama stop <模型名>` 卸掉多余的那个。还不行就换小一点的语音模型，这要加启动参数，所以得从终端启动：`python3 main.py --model small`。8 GB 内存的 Mac 上，用 `--model large-v3-turbo` 或 `--model small` 比默认的更合适。

**状态是「直播中」，却没有字幕。** 没声音、或者识别没把握的片段，程序会故意略过，比如主播在放音乐或没说话的时候。很大一部分音频的音量一直低于识别门限时，窗口顶部会有提示，写出收到了多少音频、送去识别的有多少。明明有人在说话却一直没字幕，试试从终端运行 `python3 main.py --denoise off`，或者用 `--model` 换一个尺寸的语音模型。

**「观众弹幕」面板是空的，或者只有原文。** 按这几条查：

- 只有用 Hy-MT2 1.8B、TranslateGemma 或 Claude 时，弹幕才会翻译。
- 只粘贴流地址的话没有弹幕，要粘贴直播间地址或 `@用户名`。

**手机打不开「手机同看」的链接。** 按顺序查：

- 手机和电脑是不是连着同一个 Wi-Fi。
- 换面板里列出的另一个地址试试。
- 在电脑的浏览器里能不能打开同一个链接。

微信里如果出现警告，点右上角的菜单，用浏览器打开。

**Windows 上关掉黑色窗口，程序也退出了。** 关掉那个窗口就会退出程序。用 `Start.bat` 重新启动就行。

下载卡住、端口被占用等其他问题，见 [docs/faq.zh-CN.md](docs/faq.zh-CN.md)。

**「打开闪购助手」说没能打开。** 看一下装没装 Node.js 22 或更新的版本、Google Chrome 在不在「应用程序」里，再点一次。说后台还开着但没有回应的话，在专用 Chrome 里按 ⌘Q，等几秒再点。面板里的问题见[闪购使用说明](docs/flash-sale-guide.zh-CN.md#zh-troubleshooting)。

<a id="zh-limits"></a>

## 已知限制

<sub>[English](#en-limits)</sub>

- TikTok 的接口是非官方的，可能会变。有些直播间 TikTok 不给流地址，程序也拿不到。
- 译文可能出错，商品名和俚语最容易错。
- 没有 Apple 芯片或 NVIDIA 显卡的电脑，识别可能跟不上。
- 音频积压超过 60 秒，才会开始丢最旧的，窗口会显示丢了多少。
- 观众弹幕只有用 Hy-MT2 1.8B、TranslateGemma 或 Claude 时才翻译。
- 手机同看只能在同一个局域网里用。它走的是普通 http，所以手机收不到系统通知，锁屏后声音可能会断。
- 可以在窗口里选中文字复制，也可以在「记录与系统 → 字幕记录」导出整场。窗口保留最近 300 条字幕和 100 条弹幕，刷新后原样放回来；点「清空字幕」「清空弹幕」会连程序里存着的一起清掉，刷新后不会再回来，但这一场的字幕记录文件里还有。两颗按钮都要点两次：第一次点下去按钮变成「再点确认」，6 秒内再点一次才清空。之后才连上的手机，每类只看到最近 100 条。程序不会删除字幕记录，不再需要时请自己清理 `transcripts` 文件夹。
- 终端、日志和审计日志一直是中文，不随界面语言变。
- 闪购部分只在 macOS 上用，只有一个专用 Chrome 登录。它认的是 LIVE Manager 页面现在的样子；TikTok 改了页面，可能就找不到按钮，要等更新。
- 平台规则可能不允许自动操作，用闪购部分之前请自己看清楚，风险自负。请遵守当地法律，不要转播或分发别人的内容。

<a id="zh-privacy"></a>

## 隐私

<sub>[English](#en-privacy)</sub>

语音识别一直在你的电脑上跑。Hy-MT2 和 TranslateGemma 也在本机，和「不翻译」一样，不会往外发任何东西。「自动」会在本机 Ollama 里查 Hy-MT2 1.8B，再查 TranslateGemma，查的时刻是程序启动、你重新选「自动」、程序自己启动 Ollama 或自己下完模型之后。查到就留在本机；查不到（没装、没在运行、还没下载、只装了 7B，或这一下查超时了）就把字幕文本发给 Google，而且程序开着时你自己启动 Ollama 或自己下载模型，它不会再查。想保证字幕不出本机，就在「字幕 → 翻译引擎」里自己选「本地 Hy-MT2 1.8B」或「本地 Hy-MT2 7B」，出错时只显示原文，不会自己改走 Google；用命令行启动的，也可以用 `--translator gemma` 选 TranslateGemma。（改选一个本机还没有模型的本地引擎、而 Ollama 正在运行时，模型下好之前一直用原来的引擎，下好才换上；直播中改选的，停止后才开始下载。原来用的是 Google 的话，换上之前字幕仍会发给 Google。）

用 DeepL、Google 或 Claude 时，字幕文本会发给对应的服务商。用 OpenAI 兼容 API 时，发给你设置的那个服务器，可以是你自己的。DeepL 的额度用完后，程序会改用本地模型，没有本地模型就改用 Google，「翻译引擎」那一行会写明；改用 Google 时，窗口顶部还会挂着一条提示，直到你重新选一次引擎。用 Claude 时，观众弹幕和「重译」请求也会发给 Anthropic。

观众弹幕通过 TikTokLive 从 TikTok 获取，它的连接签名要经过第三方的 Euler Stream 服务。另外，程序会联系 TikTok 取直播流，联系 GitHub 查更新。组件和模型从 PyPI、Hugging Face、ollama.com 和 GitHub 下载。

弹幕留意只用规则，在本机完成。如果你选了 Claude 复核，规则拿不准的弹幕会发给 Anthropic，一次最多 8 条，每条带上同一个人 2 分钟内的前一条弹幕。电话、连续 7 位以上的数字、链接、邮箱和 `@账号` 会先打码。

字幕记录只留在你的电脑上。里面有主播说的话、译文，以及观众弹幕和他们的昵称。它和审计日志是两个文件，审计日志里从来没有弹幕内容。程序不会上传字幕记录，也不会删除它。

识别音频片段也只留在你的电脑上。程序会把被标记的段、违禁词命中的段、点过「重译」的字幕，以及每 50 段里抽 1 段对照，前后几秒的直播音频存进 `logs/asr-evidence/`，超过 1 GB 或 14 天从最旧的删起。存的是直播的混音，同场其他人的声音也在里面。「记录与系统 → 磁盘空间」里能看到、也能删掉；在 `settings.json` 里写 `"asr_evidence": false` 就不再存。详见 [docs/faq.zh-CN.md](docs/faq.zh-CN.md#zh-recognition-audio)。

手机同看只在打开期间才在你的网络上开一个端口。手机看到的是字幕，看不到设置、文件路径、Cookie 和流地址。你用来开始、停止和改设置的程序窗口，只能在这台电脑上打开。

闪购部分只在它自己的 Chrome 窗口里、在你的卖家账号上工作，它的文件留在这台 Mac 上（见[哪些留在你的电脑上](#zh-flash-local)）。LiveCueDesk 在这台电脑上从它那里读状态和商品标题；商品标题不发给手机，也不打在终端里。

<a id="zh-how-it-works"></a>

## 工作原理

<sub>[English](#en-how-it-works)</sub>

<p align="center">
  <img src="assets/audio-chain.zh.svg" width="1000" alt="音频链路：直播流、降噪、识别，再分到字幕、翻译和报警">
</p>

程序先找到流地址，用 ffmpeg 拉出音频，压低背景音乐，切成短段。Whisper 把每一段转成文字，文字立刻上屏。翻译和违禁词匹配用的是同一份文字，不会拖慢上屏。

启动时，「启动自检」把每个环节（降噪、翻译、审计日志）各跑一遍，哪项出了问题，旁边就给出处理办法。

每一场还会在 `logs/` 里写一份审计日志，每段一条记录：采用的文字、被质量过滤丢掉的候选、违禁词命中和译文。

每一场另有一份字幕记录，放在 `transcripts/` 里。它是边发生边一行一行写下的：每条字幕和它的译文（「重译」的结果会替换最初那条译文），以及每条观众弹幕和它的译文。程序中途崩溃，写下的部分都还在。在「记录与系统 → 字幕记录」点「导出最近一场」，会在它旁边生成三个文件并打开文件夹：字幕和弹幕分节的 Markdown，能用 Excel 打开的 CSV，以及译文在上、原文在下的 SRT 字幕文件。弹幕内容不会进审计日志，只在字幕记录里。

[打开可交互的架构图](https://em917.github.io/livecuedesk/architecture/audio-chain.zh.html)，可以搜索组件、追踪一条路径、按章节播放。同一条链路的可编辑文字版在 [docs/architecture/mermaid.zh-CN.md](docs/architecture/mermaid.zh-CN.md)，程序怎么保住直播流见 [docs/fault-tolerance.zh-CN.md](docs/fault-tolerance.zh-CN.md)。

<a id="zh-for-developers"></a>

## 给开发者

<sub>[English](#en-for-developers)</sub>

- 代码里的 `tlt`、`fsa` 是两部分旧名字的缩写，内部沿用。
- 测试：`pytest tests/ -q` 和 `node --test tests/*.test.mjs`，同 `.github/workflows/ci.yml`。闪购的快检查（语法加一个测试文件，macOS，Node 22 以上）：`bash tools/flash/run_checks.sh`。
- `tests/flash_helper/` 里别的闪购测试会起无头 Chrome 和本机端口上的后台程序，跑之前先看每个文件开头的说明。

<a id="zh-credits-and-license"></a>

## 致谢与许可

<sub>[English](#en-credits-and-license)</sub>

- [faster-whisper](https://github.com/SYSTRAN/faster-whisper) 和 [mlx-whisper](https://github.com/ml-explore/mlx-examples)：语音识别
- [TikTokLive](https://github.com/isaackogan/TikTokLive)：观众弹幕
- [yt-dlp](https://github.com/yt-dlp/yt-dlp)：查找直播流地址
- [FFmpeg](https://ffmpeg.org/)：音频处理，内置 RNNoise 降噪滤镜
- [rnnoise-models](https://github.com/GregorR/rnnoise-models)：降噪模型（beguiling-drafter）
- [Ollama](https://github.com/ollama/ollama)、[Hy-MT2](https://github.com/Tencent-Hunyuan/Hy-MT2) 和 [TranslateGemma](https://ollama.com/library/translategemma)：本地翻译

Copyright © 2026 [Elon Mei (EM917)](https://github.com/EM917)，以 [MIT 许可](LICENSE) 发布。

这是个人独立项目，与 TikTok 和字节跳动没有任何关联，也没有得到它们的认可或赞助。TikTok 是其所有者的商标。
