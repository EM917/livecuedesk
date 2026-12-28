# The Flash Sale card

This page is about the **Flash Sale** card on LiveCueDesk's home page (during a session, the cell in the top bar): what it shows and what Open, Start, Stop Flash Sale and Resume do. What the flash-sale module does inside LIVE Manager is in [the flash-sale guide](flash-sale-guide.md). The exact interface between the two is in [flash-status-contract.md](flash-status-contract.md) (Chinese).

> The flash-sale module clicks buttons in your TikTok Shop seller account for you. Platform rules may not allow automated actions. Check them yourself before you use it; you use it at your own risk. This project is not affiliated with TikTok.

## When the card is there

- Only on macOS.
- When the program folder has `flash/launcher.mjs` (it does when you install from this repository), and the app's window uses one of the ports 8765–8774 (the default).
- A copy of the separate Flash Sale Helper app in `/Applications` or `~/Applications` is also recognized.
- The card is on the home page and during a stream. In demo mode (`--demo`) there is no Flash Sale card.

## What the panel shows

Click the card on the home page (during a session, the cell in the top bar) to open its panel; on the home page it opens right under the card row, during a session it is a panel on the right:

- **State**, on the card (during a session, at the top right of the panel): Checking…, Not running, Not started, Running, or Needs attention; right after Start or Stop it shows Starting… or Stopping… until the module takes it up.
- The state of **Flash Sale Helper** on top (items awaiting approval, if any, come above it), with the lines that need attention right below it, for example that the page needs a sign-in or that products have stopped.
- **Products**, the ones that need a look first: each with its flash-sale state, round, countdown and stock as the module reports them. A stopped product that should be restarted shows "Waiting to renew", and after a minute "Stopped over 1 min". Products the module leaves alone on purpose say why (for example "Not renewed: top of the list").
- **Recent Activity** from the module, folded into one line that opens by itself when there are new problems.
- How many items are **awaiting approval**, and the **cut-off time** if one is set. Approvals are given on the panel in the dedicated Chrome; this panel has no approve button.

The card (during a session, the cell in the top bar) turns yellow, with a yellow lamp, when something needs a person: the module's state has not updated for 15 seconds or cannot be read, the page needs a sign-in or shows a captcha or an error, the module is paused, a product has been stopped for over a minute without being restarted, or there is a new problem record. Opening the panel marks the records as seen. After Start or Resume is accepted, it waits up to 30 seconds for the module to settle and does not turn yellow just because the page is reloading.

## The four buttons

| Button | What it does |
|---|---|
| **Open** (an icon while connected, with the tooltip "Open Flash Sale Helper") | If the module is not running, starts its background program (`node flash/launcher.mjs`), which opens the dedicated Chrome. Waits up to 40 seconds for it to answer. If it is already running, it does nothing more. |
| **Start** | Two clicks: click once, the button turns into Confirm Start, then click again within 6 seconds. Same as Start on the module's panel: the page reloads once, then stopped sales are restarted one by one. |
| **Stop Flash Sale** | One click. Same as Stop on the panel. If it cannot get through, it is tried again every 3 seconds for up to 30 seconds. If the LIVE Manager page is showing a browser dialog box (the kind that freezes the page), Stop Flash Sale cannot be used from here until someone dismisses it in the dedicated Chrome. The module never opens such a dialog itself. |
| **Resume** | One click, after the module paused because you clicked Don’t Approve on the panel. |

None of them creates a flash sale, changes a price, adds a product or approves anything. Each one is recorded on this computer in `logs/actions-YYYYMMDD.jsonl`, and the module keeps its own record of it.

If the panel says "Couldn’t open Flash Sale Helper" after you click Open, check that Node.js 22 or later is installed and Google Chrome is in `/Applications`, then click again. If it says "Flash Sale Helper isn’t responding", press ⌘Q in the dedicated Chrome, wait about 15 seconds and click again. Captions and translation are not affected either way.

## What LiveCueDesk does and does not do

- It reads the module's state from `http://127.0.0.1:9334/status` every 3 seconds (every 15 seconds while it cannot connect).
- It sends Start, Stop and Resume to the same address with the module's control key, read from `~/Library/Application Support/FlashSaleHelper/control-token` each time. The key is not shown, logged or sent anywhere else.
- Start and Resume are only sent when clicked in the app's own window. A local script without a browser origin can only send Stop.
- It only starts the background program. Quitting, restarting or updating LiveCueDesk does not stop it. To quit the module, press ⌘Q in the dedicated Chrome.
- It never opens TikTok pages itself.
- Phones in Phone Viewing and the Floating Window do not get the flash-sale state. Product titles are not printed in the terminal.
