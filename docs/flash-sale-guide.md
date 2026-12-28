# Flash-sale guide

The flash-sale module of LiveCueDesk keeps LIVE flash sales going in TikTok Shop's LIVE Manager during a stream. When a product's flash sale has ended, it clicks ⚡, sets it up again as a recurring flash sale and clicks Start. It also clicks Start on flash sales that are set up but not started yet.

> It clicks buttons in your TikTok Shop seller account for you. Platform rules may not allow automated actions. Check them yourself before you use it; you use it at your own risk. This project is not affiliated with TikTok.

First time: read sections 2 to 5 in order. The rest is for reference.

## 1. What it handles and what it leaves alone

**It handles:**

- **Sales that have ended.** When a card shows that its LIVE flash sale or recurring LIVE flash sale has ended, it clicks ⚡, sets up a recurring flash sale with the Flash Sale Values (section 7) and clicks Start. It does not use Duplicate.
- **Sales that are ready.** Cards marked "ready to start", and sales prepared before the stream whose card shows Start, get Start clicked. While Start is greyed out (not live yet), it waits and clicks once Start is available.
- **Sales you ended with End.** These are restarted too. To keep a product stopped, untick it on the panel.
- **Cards marked Out of stock.** That label only means this sale's units are sold. It opens ⚡ to see the real stock: if there is stock, it sets the sale up as usual; if not, it closes the window without counting a failure and looks again later.
- **The confirmation pop-up after Start.** It clicks OK, once that kind of pop-up is approved. That includes the pop-up that appears when you click Start yourself: if that kind is approved and the pop-up stays open for about 3 seconds with nobody clicking it, it clicks OK for you.
- **Giveaways (off by default).** See section 5.
- **Products with ⚡ but no rounds set (off by default).** With **Set Rounds Automatically** switched on and approved, ticked products whose card shows ⚡ but no rounds or quantity are set up with the Flash Sale Values. Before the stream, it sets them all up and does not click Start; once you are live, it clicks Start on them one by one. If you are already live, each is started right after it is set up.

To find stopped products it scrolls the Buy now list one screen at a time, and with **Prioritize Stopped Products** on (the default) it jumps straight to a product that stopped. When the list shows a product's state unreliably, it types the product ID into the list's search box, acts on the result and clears the box. It does not search while someone used the page in the last 15 seconds, while a pop-up or the Giveaway panel is open, or when the search box has text someone typed. When the product list shows System error, it clicks Retry, but it does not reload the page itself.

**It leaves alone:**

- the first products in the Buy now list, counted as shown (a pinned product at the top counts as the first). How many is set on the panel: 2 by default, 0 to 10;
- products you unticked on the panel;
- prices (it uses the price already filled in in the setup window and does not check it), adding products, and Duplicate;
- other pop-ups it did not open (it does not click them; it sounds an alert if one blocks the page for a while);
- captchas (it pauses and waits for you).

## 2. What you need

- A Mac, with Google Chrome in `/Applications`.
- Node.js 22 or later (from nodejs.org).
- LiveCueDesk installed from this repository. The `flash/` folder comes with it; there is nothing else to install.

## 3. First time: sign in

1. In LiveCueDesk, click **Flash Sale**, then **Open** on the Flash Sale Helper line.
2. A separate Chrome window opens. It keeps its own sign-in, apart from your normal Chrome, so sign in to TikTok Shop there. The sign-in is remembered.
3. It opens Partner Center first, with a guide card at the bottom right. Find the stream's creator and click Enter LIVE Manager, then open the **Buy now** tab.
4. When the panel (**Auto-Restart**) appears at the bottom right, you are set.

To open a different page first next time, click **Set as Start Page** on the guide card on that page.

The card and the panel follow the Mac's language at first. Click 中文 or EN on the card or on the panel's title bar to switch; the choice is remembered.

There is only one sign-in when you open the module from LiveCueDesk; there is no account picker.

## 4. Before and during the stream

**Before the stream:**

- The panel lists only the products Buy now has loaded (30 per page). To untick products on later pages before you start, click **Load All** next to Products: it scrolls the list to the end and back, clicking nothing. Any click, key press or scroll on the page stops it.
- In the approvals row, click **Approve All** to approve, in one go, what this stream needs (section 5).
- To stop restarting after a certain time, set a cut-off time under **Restart Settings**.

**Start:** once the stream is live, click **▶ Start** on the panel, or Start in LiveCueDesk's Flash Sale panel (two clicks). The page reloads once; the module starts after the reload.

**During the stream** little needs doing. Look at the panel's log now and then. If someone uses the page, the module holds back its clicks and carries on about 5 seconds after the page is left alone.

**End:** click **⏸ Stop**. To quit the module, press ⌘Q in the dedicated Chrome; the background program quits with it. Closing only the window leaves Chrome and the module running in the background, and a notification says so.

While the module is open, the Mac does not sleep from inactivity, but closing the lid still puts it to sleep: keep the lid open during a stream.

## 5. Approvals and giveaways

These are done automatically only after you approve them on the panel:

- setting up sales with the current Flash Sale Values (new values need a new approval);
- the platform's confirmation pop-ups while setting up or after Start (each kind once);
- clicking Start on "ready to start" cards;
- each giveaway batch, when auto-publish is on;
- setting up products with no rounds set, when that switch is on.

When something not approved comes up during a run, a box at the top of the panel asks what to approve, with **Approve** and **Don’t Approve**. An alert sounds, and the system notification says **Awaiting approval**. This step won’t run until you approve it. If you don't approve: for the values or a pop-up, the module pauses (fix the cause, then **▶ Resume**); for "ready to start", it stops clicking those for this run; for a giveaway, it turns off **Auto-Publish**; for products with no rounds set, it turns that switch off.

Approvals are recorded under the TikTok account signed in at the time. They expire at the next 06:00 on this Mac (approvals given between 04:00 and 05:59 last until the 06:00 after that) and when the signed-in account changes. **Clear Approvals** withdraws them all.

**Giveaways:** in the panel's Giveaway section, click **Read List** (or open the Giveaway panel once yourself), tick the giveaways to publish, and switch on **Auto-Publish** (off by default, and only for the day). When the current giveaway ends, the module opens the Giveaway panel, publishes the next ticked one in list order and closes the panel. Only one runs at a time, and it waits while you have the Giveaway panel open. A giveaway cannot be cancelled once it starts and viewers see it right away, so check before you tick.

**Cut-Off Time:** after it, the module no longer sets up sales, clicks Start or publishes giveaways; sales already running finish as usual.

**When it stops by itself:** at the next 06:00 after Start, after 16 hours, when the signed-in account changes, when the Mac slept or the page hung for 10 minutes, if it never saw signs of a live stream within 3 hours of Start, or if it saw none for 30 minutes after it last did (60 minutes while the list or page is not in a normal state). It sounds an alert; click ▶ Start to carry on. A product that fails 3 times in a row is no longer restarted automatically; 5 failures in a row, counted over all products together, pause the run.

## 6. The panel

| Part | What it is |
|---|---|
| Title bar | 中文 / EN switch. Drag the title bar to move the panel; a home button puts it back at the bottom right. |
| Main button | **▶ Start** / **⏸ Stop**; after a pause, **▶ Resume**. |
| Products | All loaded products in Buy now order, each with a status tag (live, between rounds, stopped, ready to start, no rounds set …). Every product starts out ticked; untick the ones you want it to leave alone. Only ticked products are handled. |
| Giveaway | **Read List**, the **Auto-Publish** switch (off by default), a status line and the list to tick. |
| Time per round | **Small creator** (10 minutes) or **Big creator** (5 minutes). Affects only sales set up afterwards; needs a new approval. |
| Approvals | One row: all approved, or how many are not, with **Approve All**. **Details** holds the full list and **Clear Approvals**. |
| Restart Settings | **Flash Sale Values** with **Edit** (section 7); **Cut-Off Time**; **Skip First Products** (default 2, 0–10); **Prioritize Stopped Products** (on by default); **Check Method**: **Scroll** (default) or **Jump**. |
| Set Rounds Automatically | Switch, off by default; **Select All** / **Deselect All** for those products. |
| Log | Collapsed by default, showing the latest line. Open it for recent actions and, for anything not done, why. |

## 7. Flash Sale Values

Used each time a sale is set up again:

| Setting | Default | Range |
|---|---|---|
| All rounds | 999 | 1–999 |
| Limit per round | 5 | up to All rounds |
| Countdown | 10 s | 10–300 s |
| Time per round | 10 min | 1–20 min |
| Time between rounds | 30 s | 30–3600 s |

All rounds is filled in as the smaller of this value and the stock the setup window shows for that variant, so 999 means "as much as the window allows". Click **Edit** to change the values, then **Use for Now** (this tab only), **Save as Default**, or **Reset**. New values need a new approval before they are first used.

<a id="troubleshooting"></a>

## 8. Troubleshooting

- **The panel says "Couldn’t open Flash Sale Helper" after you click Open.** Check Node.js 22 or later and Google Chrome in `/Applications`, then click again. If it says "Flash Sale Helper isn’t responding", press ⌘Q in the dedicated Chrome, wait about 15 seconds and click again.
- **The panel says it is paused.** You declined an approval, a captcha appeared, or there were too many failures in a row. Fix the cause and click **▶ Resume**.
- **An alert about a pop-up the script did not open.** A pop-up is blocking the page. Close or confirm it yourself.
- **Awaiting approval.** See section 5.
- **The product list will not load.** The list shows System error and Retry did not bring it back. Click **⏸ Stop**, then **▶ Start** (the page reloads once).
- **The log says someone is using the page.** Expected: the module waits about 5 seconds after the page is left alone.
- **A setup window shows "Not submitted".** You worked in a setup window the module opened, so it left it to you without submitting. Click Set up, or close it with ×.
- **All dedicated Chrome windows are closed but the module is still running.** Click the Chrome icon in the Dock to carry on, or press ⌘Q to quit.
- **The start page cannot be opened.** Check the network and open Partner Center yourself in the dedicated Chrome; you can make that page the start page from the card.
- **A page looks like LIVE Manager but the module does not run there.** TikTok may have moved LIVE Manager to a new address. Report it with the address shown under **Details** on the card.
- **The log says it skipped a product at the top of the list**, or that **Start is greyed out**. Expected: see section 1.
- **The search box still has a product ID in it.** Click ⊗ in the search box and check that the full list is back.
- **The page is frozen.** Click **⏸ Stop**, then **▶ Start**.
- **LiveCueDesk can’t control Flash Sale.** Use Start and Stop on the Flash Sale panel. If the previous background program is stuck, recover it like this:
  1. In the run log (`~/Library/Logs/FlashSaleHelper.log`), find the last line with 「上一个闪购(进程号 …)没有退出」 and note its process ID.
  2. Open Activity Monitor and select the row named node with the same PID.
  3. Click ✕ at the top of the window and choose Force Quit.
- **Still stuck?** The run log is `~/Library/Logs/FlashSaleHelper.log`. Before you share it or a screenshot in an issue at https://github.com/EM917/livecuedesk/issues, remove your shop's, products' and viewers' names.

## 9. Updating

The flash-sale module is updated together with LiveCueDesk. If an update would replace its files while it is running, clicking Update does not update and asks you to quit the dedicated Chrome first. After an update, the new module takes effect the next time you open it. Your sign-in and saved values stay where they are.

## 10. More details

*Moved from the README (Flash sales) and kept up to date here since.*

The flash-sale module keeps LIVE flash sales going in TikTok Shop's LIVE Manager during a stream. It has two parts:

- a **background program** (`flash/launcher.mjs`, run with Node.js) that opens a dedicated Chrome window and puts a small panel into the LIVE Manager page;
- the **panel** inside that page (`flash/tiktok-flash-sale-autoroll.user.js`), which does the clicking.

LiveCueDesk itself never opens TikTok's seller pages. It only starts the background program, reads its state and sends it Start, Stop and Resume, all on this computer.

### Two details of the run

- **Restarts flash sales that have ended.** When a product's LIVE flash sale has ended, it clicks ⚡, sets the product up again as a recurring flash sale with the panel's Flash Sale Values, and clicks Start. It does not use Duplicate. The factory values are: All rounds 999 (capped at the stock the setup window shows for each variant), Limit per round 5, countdown 10 s, time per round 10 min, time between rounds 30 s. You can change them on the panel. In one run, one product is restarted at most 300 times.
- **Scrolls the Buy now list** to find products that stopped, and, after it has gone through the list, clicks ↻ next to Buy now once in a while. It may type a product ID into the list's search box to check one product, then clears it.

### Sign-in and the first page

The window opens TikTok Shop Partner Center first (the US address). Click Enter LIVE Manager for the stream's creator yourself, then open the Buy now tab. A small panel titled **Auto-Restart** (闪购 when the panel is in Chinese) appears at the bottom right. The panel follows your Mac's language at first; 中文 / EN on its title bar switches it.

There is one sign-in only. Opened from LiveCueDesk, the module always uses the same dedicated Chrome sign-in; there is no account picker. (Choosing between several sign-ins is only possible from the separate Flash Sale Helper app; this repository does not include that app ready-built.)

### What stays on your computer

The dedicated Chrome's sign-in, the control key, the panel's settings and the run log are on this Mac: `~/Library/Application Support/FlashSaleHelper/` and `~/Library/Logs/FlashSaleHelper.log`. LiveCueDesk talks to the module only at `127.0.0.1:9334` with that control key. The background program controls the dedicated Chrome through Chrome's remote debugging port on this Mac (9333). While the module is open, the Mac does not go to sleep from inactivity; closing the lid still puts it to sleep.

More: [the Flash Sale card in the console](flash-sale-console.md), [the interface between the two](flash-status-contract.md).
