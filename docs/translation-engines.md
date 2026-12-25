# Translation engines

Installing [Ollama](https://ollama.com/download) completes the setup. On the
next launch the app starts it if required, downloads the 1.1 GB Hy-MT2
1.8B model through Ollama's API with on-screen progress, and switches to it. No
terminal commands are involved; the Whisper model is provisioned the same way.

Pulling the larger tier makes it available for strong re-translation and for an
explicit `--translator hymt2-7b`. It is never selected automatically; see
[Choosing an engine](#choosing-an-engine).

```bash
ollama pull hf.co/tencent/Hy-MT2-7B-GGUF:Q4_K_M     # 4.6 GB, ~16 GB RAM
```

| Value | Engine |
|---|---|
| `auto` (default) | Selects the first engine present: `hymt2` → `gemma` → `google`. Google is used when no local model is found (not installed, not running, or not downloaded yet). 7B is never selected automatically |
| `hymt2` | Hy-MT2 1.8B (Tencent, Apache 2.0). Recommended for most machines |
| `hymt2-7b` | Hy-MT2 7B, the larger local tier. Opt-in only; see [Choosing an engine](#choosing-an-engine) |
| `gemma` | TranslateGemma 4B. `OLLAMA_TRANSLATE_MODEL` selects `translategemma:12b`/`27b`. Not in the Translation Engine menu; pass `--translator gemma` |
| `deepl` | Key entered in Captions → Translation Engine (or `DEEPL_API_KEY`). A key ending in `:fx` is routed to the free endpoint automatically. Builds and maintains a native DeepL glossary from your [glossaries](#glossaries); see below. Caption text is sent to DeepL |
| `google` | Google Translate's free endpoint, no key required. Caption text is sent to Google; rate-limited per IP |
| `claude` | Key entered in Captions → Translation Engine (or `ANTHROPIC_API_KEY`). Default model Claude Haiku 5.5 (`claude-haiku-5-5`), with thinking turned off to keep each caption fast; `CLAUDE_TRANSLATE_MODEL` selects another model. Caption text is sent to Anthropic. A caption Claude declines to translate shows the original text and is recorded in the audit log; a declined Retranslate is recorded there too, with the trigger. With this engine, viewer comments are translated by Claude Haiku 5.5 on its own connection (a pause there never pauses captions), and Retranslate and the alert-context translation use Claude Sonnet 5.5 instead of a local model, so no local model is needed for them. A viewer comment can be retranslated only with this engine (see below) |
| `openai` | Key entered in Captions → Translation Engine (or `OPENAI_API_KEY`); optional `OPENAI_BASE_URL`, `OPENAI_MODEL`. Compatible with any OpenAI-style API including local LM Studio / vLLM |
| `none` | Transcription only, no translation |

The engine is chosen in Captions → Translation Engine on the home page, where API
keys are entered too — no terminal and no environment variables. Keys are stored
in `settings.json`, which is git-ignored, and are never sent back to the page;
only the last four characters are shown so you can tell which key is in place.

**Claude keys that aren't scoped to a workspace.** In the Claude Console a key can be
created without choosing a workspace. Anthropic then asks for a workspace ID on every
request, and translation fails: the app says "API key has no workspace" (code 400,
`invalid_request_error`, "This API key is not scoped to a workspace…"). Either create the key with a workspace selected (for
example, Default), or keep the key and enter the workspace ID in the box under the key
when Claude is selected (or set `ANTHROPIC_WORKSPACE_ID`). The ID starts with `wrkspc_`
and is listed on the Workspaces page of the Console
(`platform.claude.com/settings/workspaces`). It is sent as the
`anthropic-workspace-id` header on every Claude request, including comment review. It
is not a secret, so the box shows it in full; it is kept out of the audit log.

When the chosen engine cannot be used and the app falls back to another, the
Captions card says Fallback (in yellow) and opens by itself, so a switch to a
network engine is visible rather than silent.

Colloquial Spanish is where word-for-word translation goes wrong, and it is the
case the local model is meant to handle better than Google's free endpoint
(Spanish → Chinese). Three constructed examples, for illustration only — no engine
output was measured on these lines:

| Source | What it means | Where a literal reading goes wrong |
|---|---|---|
| *Me muero de ganas* | I really want it | "dying" taken at face value |
| *Estoy en las nubes* | I am distracted | "in the clouds" taken at face value |
| *Me cae gordo* | I do not like him | "falls fat" taken at face value |

## Choosing an engine

Hy-MT2 1.8B is the default: it keeps pace with the stream without slowing
recognition, which matters because every caption waits for recognition before
it appears.

Four engines — Hy-MT2 1.8B and 7B, TranslateGemma 12B and DeepL — were graded
blind on 259 captions from one live session. After correcting for the twelve
pairwise comparisons, the differences that held were all in readability: 7B
read more easily than both 12B and 1.8B, and DeepL more easily than 1.8B. No
engine, DeepL included, made measurably fewer meaning-changing errors than
another. That means no difference was measured, not that they are equivalent.

7B is never selected automatically. In a 92-caption live run with 7B resident,
recognition took about 3.2 s per segment against 1.4 s with the smaller models.
It is still used for [strong re-translation](#re-translating-with-the-strongest-model),
which loads it for one line and unloads it straight after.

The measurements, tables and caveats are in
[docs/engine-benchmarks.md](engine-benchmarks.md).

## Where caption text goes

*This section moved from the README (Translation engines, Privacy). It is kept up to date here.*

The app is mainly tuned and tested on Spanish streams translated into Chinese; other spoken languages can be picked in the Spoken language menu.

Automatic checks whether Ollama on your computer has Hy-MT2 1.8B, then TranslateGemma, and uses Google's free endpoint if it finds neither. It never picks the 7B model.

Speech recognition always runs on your computer. So do Hy-MT2 and TranslateGemma, and "No translation" sends nothing out. Automatic looks for Hy-MT2 1.8B, then TranslateGemma, in Ollama on your computer. It looks when the app starts, when you pick Automatic again, and after the app itself starts Ollama or finishes downloading a model. If it finds one, captions stay on your computer. If it finds none (not installed, not running, not downloaded yet, only the 7B model installed, or the lookup timed out), it sends caption text to Google, and it does not look again if you start Ollama or download a model yourself while the app is open. To keep captions on your computer, pick "Local Hy-MT2 1.8B" or "Local Hy-MT2 7B" in Captions → Translation Engine yourself: when they fail, the app shows only the original text and does not switch to Google on its own. If you start the app from the command line, `--translator gemma` picks TranslateGemma the same way. (If you pick a local engine whose model is not on this computer yet while Ollama is running, the app keeps using the previous engine until the model has downloaded, then switches. If you pick it during a live stream, the download starts after you stop. If the previous engine is Google, captions still go to Google until the switch.)

With DeepL, Google or Claude, caption text goes to that provider. With an OpenAI-compatible API it goes to the server you set up, which can be your own. If your DeepL quota runs out, the app switches to a local model, or to Google when there is none, and the Translation Engine row says so. A switch to Google also puts a notice at the top of the window, and it stays there until you choose an engine again. With Claude, viewer comments and Retranslate requests go to Anthropic too; comments are sent as written, with nothing masked. Glossary entries can also go to DeepL or Anthropic; see [Glossaries](#glossaries).

Product List is separate from the engine you choose: clicking Create next to Product List sends that session's original captions to Anthropic. See [Product List](goods-list.md).

## Glossaries

Product names are where a general-purpose model goes wrong most often, and a
short list of them is the most direct fix. The glossary is one set of entries
used in three places: the first entries are given to speech recognition as a
hint; entries that occur in a line are passed with that line to a local
translation model (DeepL uses a native glossary instead, and Claude is covered in
the next paragraph; Google's free endpoint and OpenAI-compatible APIs get no
entries, so only the fix-up applies to them); and a rule-based fix-up replaces
any glossary entry the translation left untranslated.

With Claude, caption translation on the default model (Haiku 5.5) gets the
matching entries from the brand and streamer lists, but not from the global
list. If you change the model with `CLAUDE_TRANSLATE_MODEL`, captions get no
entries. Retranslate and alert-context translation (Claude Sonnet 5.5) get the
matching entries from all three lists. Entries whose translation has a note in
brackets are left out. Comment translation and comment Retranslate get no
entries, only the fix-up.

Glossary entries are written as Spanish wording and a Chinese translation, so
they are used only where those languages apply. The translation hints and the
fix-up run only when captions are in Chinese. The speech recognition hint is
used only when Spoken language includes Spanish. With Detect Automatically it
stays on at first and is dropped once about a dozen lines pass with no
Spanish. When Spanish is heard again it comes back at once, and that line is
recognized a second time with it.

It is merged from three files, most specific first:

- `profiles/<streamer-username>.txt` — one streamer's own wording and
  translations, loaded automatically from the live link
- `brands/<brand-id>.txt` — one brand's products, loaded only when the Brand
  menu on the home page (or in Switch Streamer) selects it; for a stream that
  sells a single brand. The menu remembers each streamer's last choice, the
  folder button next to it opens `brands/`, and the menu rescans that folder
  when clicked, with no restart. The file format is in
  [`brands/README.md`](../brands/README.md) (in Chinese)
- `glossary.txt` — the global list (`--glossary` points elsewhere)

Where the same wording appears in more than one file, the streamer's profile
wins over the brand list, which wins over the global list. Edits take effect
after Stop → Start. These files are saved on your computer, and git ignores
`glossary.txt`, `profiles/*.txt` and `brands/*.txt`, so editing them never blocks
an update. Their entries are sent out in two cases. With DeepL and captions in
Simplified Chinese, the whole glossary in effect is uploaded to your DeepL
account; the Startup Check already does this, before any stream starts. With
Claude, the entries that match a line are sent to Anthropic with that line.

## DeepL uses its own glossary

For DeepL the app uses a **native glossary** in your DeepL account, not per-line
hints. The app builds it from the glossary in effect for the session (the global,
brand and streamer lists merged). The glossary name carries a fingerprint of its
contents, so an edit, or a different streamer or brand, rebuilds it with no manual
step.

Measured on the same 60 lines of real captions:

| | Glossary adherence | Median latency |
|---|---|---|
| DeepL, no glossary | 26.5% | 388 ms |
| DeepL + native glossary | 91.8% | 542 ms |

Nearly all of those 65 points are product names. Without the glossary DeepL still
returns fluent Chinese, so nothing looks wrong on screen. That is why the Startup
Check actually builds the glossary and does not stop at checking that a key is
present.

Limits we found by testing:

- **The free tier permits exactly one glossary** (creating a second returns 456).
  Only glossaries the app created are deleted — their names start with
  `tlt-`. Glossaries you created in the DeepL dashboard are left alone.
- **An entry in the glossary is not applied every time.** `las gotas → 维生素滴剂`
  is applied. A colloquial nickname mapped to a product name
  (`<nickname> → <product name>`) is not, when the nickname sits inside a longer
  phrase such as `me paso a <nickname>`. That is why the rule-based replacement
  after translation stays.
- **Traditional Chinese gets no native glossary.** `glossary.txt` is written in
  Simplified Chinese, and attaching it pushes Simplified terms into Traditional
  output.
- **Each session's glossary covers one language**: the first one in **Spoken language**, or Spanish when it is set to
  **Detect Automatically**. To use your glossary with a stream in another language, pick that language there.
- **The glossary is attached only when the source language is known.** When
  transcription reports no language, the app attaches none and does not guess: a
  wrong guess makes DeepL read the whole line in the wrong language.

Quota is billed on source length. The more densely the streamer talks, the faster
it goes; two measured sessions differ by 2.3×:

| Session, every caption through DeepL | Burn rate | 1,000,000 characters covers |
|---|---|---|
| Dense (38.4 min, 567 lines) | 95,824 chars/hour | ~10 hours |
| Sparser (4.4 h, 2,041 lines) | 41,363 chars/hour | ~24 hours |

To see what you have left, open Captions → Translation Engine. It shows how much of
the free quota your key has used, from the `used / limit` DeepL returns; don't work
it out from this table. DeepL sets the size of the allowance and how it renews, so
check their current terms before planning around a number here.

**Caption text is sent to DeepL.** Local engines send nothing out; DeepL does. The
stream being monitored belongs to someone else, and whether its captions may be sent
out is a business decision.

## Re-translating with the strongest model

Re-translating takes one sentence and translates it again with the strongest model
available. With any engine other than Claude (a local model, Google, DeepL or an
OpenAI-compatible API) that is the strongest local model installed (Hy-MT2 7B if
you pulled it, otherwise 1.8B), which needs Ollama. With Claude as the engine it
is Claude Sonnet 5.5, so no local model has to be installed for it.

It is worth using on sentences about prices, promotional conditions and health
claims. They come up now and then, and only the operator or the detector knows
which sentence it is. Loading the model takes 1.9 s and a complete one-shot call
2.3 s, both measured. The model is unloaded right after, so recognition is not
affected. Keeping it loaded would raise recognition from 1.4 s to 3.2 s and alert
latency from 6.8 s to 10.6 s. Those figures are for the local models; Claude Sonnet
5.5 runs on Anthropic's servers, so it adds no memory load on this computer.

Three ways to invoke it:

- **Per caption** — hover a caption and click Retranslate. The line is
  re-translated and marked in the margin. If the click cannot start a
  retranslation or it does not produce one, a short note appears right under
  that caption for a few seconds and the existing translation stays. Phones on
  [Phone Viewing](faq.md#phone-viewing) have the same button
- **On a banned-term match** — with [alerts](../README.md#banned-term-alerts) on, the
  matched sentence is re-translated automatically. The first translation
  appears without waiting, and the new one replaces it about two seconds later
- **After the session** — `python3 tools/retranslate_audit.py` re-translates a
  session's audit log, appending `translation_strong` records without altering
  any existing line, and lists the segments whose translation changed for a person
  to check

A viewer comment that was translated, or that came back untranslated, has a
Retranslate button too, in the comment column and its Review tab on
this computer (phones do not have it); a comment already in your language has
none. It works only when the engine is Claude: it asks Claude Sonnet 5.5 on its
own connection, with the basic comment instructions (without the slang part that
comment translation gets on Spanish streams), and the result has to pass the same
check that it reads as a translation and not as a reply. With any other engine the button is greyed out and its tooltip says so,
because comments never load a local model, the 7B included. A comment that is
already being retranslated is not sent again, at most 20 retranslations per
minute are accepted, and the app keeps the original text of only the latest 200
comments; a click that can't be carried out gets a short note under that comment,
and the existing translation (or the original text, for a comment that had none)
stays.
When a retranslation comes back, a note under the comment (and on its row in the
Review tab) says **Retranslated**, or **Retranslated, same result**
when it matches the translation already shown, for a few seconds. While
monitoring, each click writes one `comment_redo` record to the session's audit
log with codes and numbers only: whether a new translation came back and, if
not, a reason code; whether the comment had a translation when it was clicked;
how long the model took; which model; and whether the result matched the one
shown before. Once monitoring has stopped, a click writes no record: no session
is open then. Comment text, translations, viewer names and comment ids are not
written to the audit log.

On the same 259 captions, re-translation with 7B reads more easily than 1.8B, and
that difference holds after the correction for multiple comparisons. Whether it is
also more accurate, the test could not show. Details are in
[docs/engine-benchmarks.md](engine-benchmarks.md#re-translating-with-the-strongest-model).

## Finding translation errors without reading everything

During a stream, when the numbers in the original and the translation don't
match (2 boxes became 3, or `70% de descuento` became 30% off), the caption is
marked **Check numbers**. The translation still
appears as is and is never changed or blocked. If you click Retranslate and the
new translation matches, the mark goes away. No mark doesn't mean every number
is right: it can't see a number that was left out or two numbers that were
swapped. The mark appears only in the main window, not on phones or in the
Floating Window.

Three other places are stricter. A retranslation whose numbers still don't match is not used, and the previous version
stays. A viewer comment whose translated numbers don't match shows only the original. The caption quoted in an alert is
translated once more with the regular engine, and that second version is shown without another check.

What the number check misses:

- Two numbers that were swapped (was 80, now 45 became was 45, now 80), a number that was left out, or 8 in the
  evening that became 8 in the morning.
- A number spoken as a word when the streamer isn't speaking Spanish, English, Portuguese or Chinese: Korean 이만 원
  (20,000 won) became 200,000. Numbers written in digits (2만 원, 30%) are checked.
- A number that can be read two ways: `9 90` can be 9.90 or 990, and an English `1.500` with no currency can be 1,500
  or 1.5. (`1.500 dollars` is read as 1,500, so $1.50 gets marked.)
- The same number in another currency: `83 dólares` became 83 pesos.
- Cents or minutes that were spoken as words and dropped: `treinta y cinco cincuenta` (35.50) became 35, or
  `seven thirty` became seven o'clock.
- Pounds that became the same number of jin, a Chinese unit of half a kilo (`130 pounds` became 130 斤). In some places
  a libra is exactly one jin.
- Some prices that became clock times: `at 9.50` became 9:50, or `De 7.30 a 8.50 según la talla` became 7:30 to 8:50.
- A wrong hour when the original has two times exactly 12 hours apart (8.00 to 20.00).

What it can mark even though the translation is right:

- A time written with a dot when nothing near it says it is a time (`Hoy 8.30 en vivo`) or when it became Spanish words
  (7.30 became `siete y media`), or a 24-hour time phrased in a less common way (`Hoy de 20 a 22 horas`).
- Rare conversions: Fahrenheit to Celsius, square feet or Korean pyeong to square meters, Thai Buddhist or Japanese era
  years to the common calendar.
- Vietnamese prices that leave out "thousand" (`bán 650` became 650 thousand).

Scanning a session's captions by eye to find mistranslations is slow and will
miss things. `tools/retranslate_audit.py` re-translates a session with the
strongest model and ranks the segments by how much the two models disagree —
the greater the disagreement, the more likely one of them is wrong. It needs no
judge and makes no semantic call of its own.

```bash
python3 tools/retranslate_audit.py
```

On its first run this surfaced `es una orden de 30` being rendered as "30
units" rather than a $30 threshold — a glossary gap nobody had noticed.

Two approaches that were measured and rejected, recorded so they are not
retried: comparing word overlap against a back-translation scores correct and
incorrect translations identically, because Spanish paraphrases legitimately
change words; and asking a local model to judge agreement fails outright —
the 1.8B model called every pair inconsistent, and the 7B model was right four
times in ten.
