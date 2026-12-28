# Fault tolerance

*Moved from the README (Fault Tolerance) and kept up to date here since.*

A live session can fail quietly in three places:
finding the stream URL, keeping the stream, and keeping up with it. Each is
handled explicitly.

## Finding the stream URL

Up to seven layers are tried in order, each isolated so a bug in one cannot
take down the rest. Resolution stops at the first layer that returns an
address, and each address is checked before the session starts. Every layer
prefers TikTok's audio-only track when one is offered.

1. **Signed-in live page** (macOS) — uses a TikTok sign-in already in the browser
2. **Official live API** — independent of yt-dlp
3. **Signed-in retry** — only when the first signed-in fetch read a usable
   sign-in but the page carried no address, and the live API did not report
   the stream as ended
4. **System WebKit engine loading the live page** (macOS) — measured at 2 s;
   it has returned the stream URL for rooms where the layers before it got none
5. **yt-dlp, anonymous**
6. **yt-dlp with a browser's sign-in**
7. **Live-page fallback** — also tries the sign-in first, anonymous last

yt-dlp can answer "not currently live" for a stream that plays in a browser, so
its answer alone never ends a session: the app reports a stream as ended only
when TikTok says so.

How the sign-in is used:

- Unless a browser is named (`--cookies-browser`, or `cookies_browser_only` in
  `settings.json`), the signed-in step reads Safari only. Other browsers are
  read only by the later sign-in layers, after the anonymous ones have failed,
  and once Safari shows a sign-in no other browser's data is read.
- The signed-in retry waits 3 s, or the rest of the 8 s gap below when an
  anonymous request went out in between, then makes the identical fetch once
  more, before the slower layers. Measured: some rooms serve their stream URL
  only to signed-in viewers, and a signed-in request made within 3 s of an
  anonymous one came back without it, so the app leaves 8 s between them.
  One reconnect on 2026-09-17, for a room whose every earlier resolution that
  day had taken 0.6–1.4 s: the signed-in page carried no address at 0.5 s,
  WebKit timed out after 25 s, both yt-dlp calls reported the stream as not
  live, and the same signed-in fetch returned the address at 31 s, 37.6 s in
  total. Why the first fetch carried no address is not known.
- An `http://` TikTok link is resolved as `https://`, so the sign-in is never
  sent in clear text.
- The comment connection starts only after the first resolution returns:
  it opens with an anonymous request for the same page.
- Reading Safari's cookies needs Full Disk Access for the Python interpreter
  the app runs with, not for the app itself (see the
  [Browser Login FAQ](faq.md#browser-login)). Without a readable sign-in, monitoring
  still starts, resolution stays anonymous, and a persistent notice says what
  to do.

When TikTok's live API withholds the stream URL (code 4003110) and no later
layer finds one, the app tries three times, 20 s apart, and then says so on
screen; other failures are reported right away. When the stream plays in your
browser but the app cannot find its address, you can paste **the live link and
a .flv address from your browser together**, separated by a space: the link
drives comments and the glossary, and the .flv address is used as given for
the audio, skipping every layer above. Measured: these signed addresses stay
valid for about two weeks, so one capture covers a whole stream. See also
[code 4003110](faq.md#code-4003110) in the FAQ.

## Keeping the stream

- A dropped stream reconnects, telling a network interruption from the end of
  the stream. After a stretch with audio it first reconnects to the same
  stream URL (only the video server is contacted); when that brings no audio,
  or the URL clearly stops working, it looks up the stream URL again. Before
  looking up, the app checks that it can reach TikTok; while it cannot, it
  waits without looking anything up, for up to 30 minutes.
- Waits between attempts grow while no audio arrives (2 s up to 30 s; 60 s
  after 30 minutes without audio) and reset with any audio.
- Lookups are capped: at most 26 in any hour, counting checks of the stream
  status while waiting for it to resume, and one every 15 minutes after 30
  minutes without audio. At the cap the app keeps reconnecting to the same
  stream URL and says when the next lookup is.
- If TikTok hasn't reported the stream as ended, the app waits about 10
  minutes for it to resume.
- A live link is never given up just because no audio arrives. Monitoring
  stops when TikTok reports the stream as ended, when it hasn't reported it as
  live for about 10 minutes, when TikTok can't be reached for 30 minutes, or
  when looking up the stream URL fails six times in a row. A pasted stream URL
  stops after two connection attempts in a row with no audio; one that stops
  serving data after playing for 30 s or more ends the session instead of
  reconnecting.
- As soon as the stream drops, the status line says "Live stream:
  Interrupted. Reconnecting…" instead of showing Live until the queued audio
  has been transcribed. Audio that had already arrived is still transcribed
  and its captions keep appearing; translations still in progress get up to
  5 s more in the background and no longer hold up the reconnect. Measured
  with a test audio source: with 8 segments queued at 1 s of recognition each,
  the reconnect status appears within 0.1 s of the drop, and with a
  translation stuck in progress, reconnecting starts 8.1 s after the drop
  instead of 13.1 s (the rest is the wait for the queued audio).
- When the video server closes an FLV stream, ffmpeg exits and the app
  reconnects by itself. Measured against a local test server: about 2 s
  without audio per drop, where ffmpeg's own reconnect left 15–27 s without
  audio. HLS streams keep ffmpeg's own reconnect.
- A stream whose header announces video but which carries only audio starts
  producing audio within about 2 s (measured 1.2 s); before, ffmpeg could wait
  for up to 90 s of stream before producing any.
- Every step of stopping a stalled stream has a time limit, and a stall in
  any step is recorded. On macOS and Linux a second stop signal follows 0.5 s
  after the first: measured stops of a stalled ffmpeg take under 1 s instead
  of 5 s, and the audio ffmpeg still had is kept. "Stream audio: Nothing received for N min"
  appears after 2 minutes without stream audio, and a notice plus a badge
  under the large caption appear when less than 70% of the last 5 minutes
  arrived. Audio that arrives late, when a stalled connection is closed, is
  still checked for banned terms.
- `TLT_RECONNECT_V2=0` at startup brings back the previous reconnect rules
  (look up on every reconnect, stop after six attempts in a row with no
  audio) for that run. FLV streams then go back to ffmpeg's own reconnect as
  well: the previous rules look up the stream URL on every reconnect with no
  limit, so if ffmpeg exited on every drop, every drop would mean one more
  lookup.
- `TLT_FFMPEG_LEGACY=1` at startup brings back the previous ffmpeg options for
  that run: ffmpeg's own reconnect for FLV, ffmpeg's default limits for stream
  analysis (5 s overall, up to 90 s per stream for FLV), and an errors-only
  ffmpeg log. Otherwise, when the installed ffmpeg supports tagged log levels,
  its warnings are read as well, and the number of times it reconnected on its
  own is recorded with each stream interruption in the session audit.
- How the two switches combine: `TLT_RECONNECT_V2=0` changes only how FLV
  reconnects among the ffmpeg options and keeps the other two new options.
  `TLT_FFMPEG_LEGACY=1` brings back all three, whichever reconnect rules are
  in use, and does not change the reconnect rules. While either one is set,
  `TLT_LOW_BITRATE_STREAM=1` ([below](#switches-that-stay-off-by-default))
  has no effect.
- The comment connection can go half-open: the Comments panel shows no
  warning, but no comments arrive. After 15 minutes of silence while
  connected, the app reconnects it and records that in the session audit.
- yt-dlp is updated in the background: once a check has finished, the app
  does not check again for a day. It also checks when looking up the stream
  URL has failed twice in a row, once that session's stream has stopped,
  unless a check finished in the last 6 hours. A failure that says the
  stream is not live, or where yt-dlp reports that it needs a sign-in,
  starts the count over, and a connection error is not counted. It installs
  only a version released at least 7 days earlier, and never while
  monitoring or during an update. The next Start uses it, with no restart.
- TikTokLive, which fetches viewer comments, is installed and updated along
  several paths. If it is missing, the app installs it at startup, or when
  a stream needs comments, trying at most once an hour. At startup the app
  also upgrades a TikTokLive older than 7.0.1, again at most once an hour.
  Both take the newest 7.x version whatever its release date, and neither
  waits for monitoring to stop. When TikTok refuses the comment connection,
  the app also looks for a newer TikTokLive, this time under the yt-dlp
  rules (a 7.x version at least 7 days old, not while monitoring or during
  an update). Refusals come while monitoring, so in practice this check
  installs nothing, and Details in the Comments panel says the component isn't updated
  during monitoring. An update also installs a newer TikTokLive when the
  new release requires one.
- While monitoring, the computer is kept from going to sleep on its own, and a
  gap where the app did not run at all is recorded and shown on screen. The
  notice has a close button (×) and also goes away by itself after 10 minutes
  without another gap; a new gap shows it again, with the count carried on.
  The session audit keeps every gap either way.

## Keeping up

- When recognition falls behind, audio waits in a queue: once it is
  10 s behind, a notice says "Speech Recognition: N sec behind · Alerts delayed";
  at 30 s the second half becomes "Audio may be dropped". Only audio more
  than 60 s behind is dropped, with the count shown on screen and written to
  the audit log.
- Audio is cut into segments of up to 9 s, and a segment in which no frame
  reaches the speech recognition threshold is not sent to recognition. Two
  notices say when that covers much of the stream; the threshold itself does
  not change. After 120 s of stream audio in a row with no segment sent to
  recognition, a notice says that the audio arrived but none of it was
  transcribed; it goes away with the next segment. Every 5 minutes the app
  also compares the seconds sent to recognition with the seconds that
  arrived: below 60%, a notice gives both numbers, it is updated every 5
  minutes while the share stays below 75%, and it goes away at 75% or more.
  A 5-minute window with less than 60 s of audio is not judged, and while
  the first notice is up the second one is not shown. When the share drops
  below 60% and when it is back at 75% or more, a `gated_audio` record with
  codes and numbers only (its `state` is `low` or `ok`) goes into the session
  audit. Both notices go away when
  monitoring stops.
- Stopping, switching streamers or pausing for an update leaves audio that had
  arrived but wasn't transcribed yet: the queued segments, the one being
  transcribed and the part not yet cut into a segment. Each interruption's
  `stream_break` records how many segments and seconds that was
  (`discarded_segments`, `discarded_sec`), and `session_end` records the
  session total; without any, neither key appears. When the app closes a
  stalled connection by itself, or the audio connection ends with an error,
  the part not yet cut into a segment is still transcribed.
- Translation never slows recognition. Its queue holds four lines and drops
  the oldest when full; a line whose translation was skipped keeps its
  original text.

## What happens if the app crashes

If the app is opened from the terminal (the desktop shortcut that runs `Start.command`) and it crashes, a small
supervisor in that terminal window starts it again after a few seconds. This is on by default; to switch it off,
create an empty file named `.no-supervise` in the app folder, or start the app with `TLT_SUPERVISE=0`.

- It only restarts after a crash: the app exiting with its own crash code (70), or being killed by a crash signal
  (SIGILL, SIGTRAP, SIGABRT, SIGFPE, SIGBUS, SIGSEGV). It does not restart when you quit, close the window, press
  Ctrl-C, close the terminal, force-quit, or when the app fails to start; if in doubt it does not restart. The
  `.app` icon is not supervised, nor are `--demo`, `--doctor`, `--help`, or a start with a live-room address.
- It gives up after 3 restarts within 10 minutes, or when the app dies twice within 15 seconds of starting, and
  shows a window (and writes `logs/supervisor-*.log`, the newest 10 kept).
- If the app was monitoring a room when it crashed, it resumes monitoring the same room, but only when this is the
  first crash within 10 minutes, the session had been running at least 1 minute, and its last heartbeat (every
  30 seconds or so) is at most 120 seconds old. A banner you can close (×) says that at least about that many
  seconds of captions (and banned-term alerts, when they were on) are missing. After a second crash within 10
  minutes the app only opens and says so; you start monitoring yourself.
- The crashed session and the new one are two separate audit files and two caption records; the old audit gets a
  `session_end` with `unclean_exit`, and the new `session_start` has `resumed_after` set to `crash`,
  `resumed_from` and `crash_last_beat_at`. In Session Recap the two count as one session, and the gap counts as
  time not heard. The banner and the recap say how long, never why.
- After a restart, phone sharing stays off, Flash Sale is not started, and no Flash Sale command is sent.
- Not covered: a frozen window that has not crashed, and the system killing the app (indistinguishable from you
  force-quitting it). Whether resuming works in a real live stream has not been verified yet.
- A native crash leaves its stack in `logs/crash-*.txt` (the newest 10 non-empty files are kept).

## Daily service check

While the app is open and idle, it quietly asks TikTok's live-room service two basic questions about once a day: does
the service answer, and does its reply still have the same top-level keys as the first reply that passed. It uses this
computer's own network, sends no login and no cookie, opens no browser and looks up no real room (the user name is a
random one each time). The first check comes 90 seconds to about 6 minutes after the app starts. It never runs while
you are monitoring, reconnecting or updating, or within a minute after a stream URL lookup.

- Request count: at most 2 requests per check (one per service), and at most 3 checks that send requests per local
  day, so at most 6 requests a day; normally 2. After a pass, the next check is about 20 hours later. After a failure
  it retries once after 30 minutes. A 403 or 429 reply stops the checks for 24 hours. If only one of the two TikTok hosts
  cannot be reached, nothing is sent and it counts as a failure; if neither can be reached (no network), it just tries
  again in 10 minutes and says nothing.
- Only after two failed checks in a row, and only while idle, a notice appears with a close button (×): it names the
  time of the latest check and what was seen (for example `HTTP 502`, or the reply was missing a key). It goes away when
  a later check passes, or when a stream URL is found on this computer. Closing it keeps it away for the rest of that
  day. It is never sent to the phone.
- Results stay on this computer: the `api_probe` entry in `settings.json` and `logs/api-probe.jsonl` (one line per check;
  no reply content, no user name; lines older than 90 days are removed at start).
- To switch it off: set `api_probe_enabled` to false in `settings.json`, or start the app with `TLT_API_PROBE=0`. It
  does not run in `--demo` mode.
- What it cannot find: a room for which TikTok gives no stream URL; a change in the structure of the stream list; the
  deeper fields the app really relies on (it only looks at the top-level keys of each reply, so a pass does not mean
  those are unchanged); fields on the live page; the comments connection; a broken yt-dlp.

## Switches that stay off by default

Three changes are in the code but stay off unless the app is started with an
environment variable. Each can change what is recognized, or how soon, so each
needs an evaluation before it is turned on. Read that evaluation first; none
has been run yet, so leave them off for now. The session audit does not record
yet whether they are on. Only `on`, `1`, `true` or `yes` turns one on; anything
else leaves it off.

- `TLT_ASR_TOKEN_CAP=on` stops decoding a segment after 112 tokens. A segment
  that repeats itself otherwise decodes up to the model's limit (224 tokens
  with mlx-whisper). In 4,800 segments from earlier sessions, all 112 that
  reached 112 tokens or more had been dropped as repeats. The evaluation has to show
  that real speech is not cut short, since banned-term matching reads the same
  text, and that a shortened repeat does not start showing up as a caption.
- `TLT_ASR_MASK_LANGS=on` changes what happens to a segment detected in a
  language outside the Spoken language list. Today it is decoded a second time
  in the first language of the list. With the switch on, the most likely
  language from the list is picked during language detection and the segment
  is decoded once. It applies only when the list has more than one language.
  The evaluation has to measure the extra detection time and compare the text.
- `TLT_LOW_BITRATE_STREAM=1` changes which stream is taken when TikTok offers
  no audio-only track: the lowest quality instead of the first one listed,
  which so far has always been the original or the HD quality. The WebKit
  layer still picks as before, and so does a live page whose stream data
  cannot be read, when addresses are taken from the page text. It has no
  effect while `TLT_FFMPEG_LEGACY=1` or `TLT_RECONNECT_V2=0` is set. The audio of the lower
  quality has not been compared with the original yet (format, sample rate,
  channels and delay, measured in the same minute on a stream that is live).
