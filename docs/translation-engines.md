# Translation engines

*Moved from the README (Translation Engines) and kept up to date here since.*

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
request, and translation fails with HTTP 400 (`invalid_request_error`, "This API key is
not scoped to a workspace…"). Either create the key with a workspace selected (for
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

Speech recognition always runs on your computer. So do Hy-MT2 and TranslateGemma, and Don't Translate sends nothing out. Automatic looks for Hy-MT2 1.8B, then TranslateGemma, in Ollama on your computer. It looks when the app starts, when you pick Automatic again, and after the app itself starts Ollama or finishes downloading a model. If it finds one, captions stay on your computer. If it finds none (not installed, not running, not downloaded yet, only the 7B model installed, or the lookup timed out), it sends caption text to Google, and it does not look again if you start Ollama or download a model yourself while the app is open. To keep captions on your computer, pick "Local Hy-MT2 1.8B" or "Local Hy-MT2 7B" in Captions → Translation Engine yourself: when they fail, the app shows only the original text and does not switch to Google on its own. If you start the app from the command line, `--translator gemma` picks TranslateGemma the same way. (If you pick a local engine whose model is not on this computer yet while Ollama is running, the app keeps using the previous engine until the model has downloaded, then switches. If you pick it during a live stream, the download starts after you stop. If the previous engine is Google, captions still go to Google until the switch.)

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

## DeepL: the native glossary decides everything

DeepL accepts no prompt, so per-sentence glossary injection does nothing for it —
only a **native glossary** held in the account applies. The app builds one
from the glossary in effect for the session (the global, brand and streamer lists
merged). The glossary name carries a fingerprint of its contents, so an edit, or
a different streamer or brand, rebuilds it with no manual step.

Measured on the same 60 lines of real captions:

| | Glossary compliance | Median latency |
|---|---|---|
| DeepL, no glossary | 26.5% | 388 ms |
| DeepL + native glossary | 91.8% | 542 ms |

Nearly all of those 65 points are product names. With no glossary in place DeepL
still returns fluent Chinese, so nothing looks wrong on screen — which is why the
Startup Check actually builds the glossary and reports its entry count instead of
merely checking that a key is present.

The following constraints are measured, not assumed:

- **The free tier permits exactly one glossary** (creating a second returns 456).
  Only glossaries the app created are deleted — their names start with
  `tlt-`. Glossaries you created in the DeepL dashboard are left alone.
- **A glossary is a hint, not a substitution.** `las gotas → 维生素滴剂` applies,
  while a colloquial nickname mapped to a product name (`<nickname> → <product name>`)
  does not fire when the nickname sits inside a longer phrase such as `me paso a <nickname>`. The
  post-translation rule-based replacement is therefore retained.
- **Traditional Chinese gets no native glossary.** DeepL offers a single `zh`
  glossary target and `glossary.txt` is written in Simplified Chinese; attaching
  it pushes Simplified terms into Traditional output.
- **The source language must be explicit.** When transcription reports no
  language, no glossary is attached rather than guessing — a wrong guess forces
  the whole line through the wrong language.

Quota is billed on source length, and the burn rate depends heavily on how
densely the streamer talks — two measured sessions differ by 2.3×:

| Session, every caption through DeepL | Burn rate | 1,000,000 characters covers |
|---|---|---|
| Dense (38.4 min, 567 lines) | 95,824 chars/hour | ~10 hours |
| Sparser (4.4 h, 2,041 lines) | 41,363 chars/hour | ~24 hours |

Read your own remaining budget in Captions → Translation Engine, which shows how
much of the free quota your key has used (from the `used / limit` DeepL returns),
rather than from this table; DeepL's allowance size and renewal terms are theirs
to change, so check their current pricing before planning around a number here.

**Caption text is sent to DeepL.** Local engines never leave the machine; this
one does. The stream being monitored belongs to someone else, and whether that is
acceptable is a business decision.

## Re-translating with the strongest model

The strongest model available is applied per sentence rather than for a period
of time. With any engine other than Claude (a local model, Google, DeepL or an
OpenAI-compatible API) that is the strongest local model installed (Hy-MT2 7B if
you pulled it, otherwise 1.8B), which needs Ollama. With Claude as the engine it
is Claude Sonnet 5.5, so no local model has to be installed for it. What justifies
it is specific content — prices, promotional conditions, health claims — which
is episodic, and only the operator or the detector knows which sentence that
is. Measured cost: loading the model takes 1.9 s and a complete one-shot call
2.3 s, after which it is unloaded, leaving recognition unaffected. Keeping it
resident instead would raise recognition from 1.4 s to 3.2 s and alert latency
from 6.8 s to 10.6 s. Those figures are for the local models; Claude Sonnet 5.5
runs on Anthropic's servers, so it adds no memory load on this computer.

Three ways to invoke it:

- **Per caption** — hover a caption and click Retranslate. The line is
  re-translated and marked in the margin. If the click cannot start a
  retranslation or it does not produce one, a short note appears right under
  that caption for a few seconds and the existing translation stays. Phones on
  [Phone Viewing](faq.md#phone-viewing) have the same button
- **On a banned-term match** — with [alerts](../README.md#banned-term-alerts) on, the
  matched sentence is re-translated automatically. The fast translation appears
  first so nothing is delayed; the accurate one replaces it about two seconds
  later
- **After the session** — `python3 tools/retranslate_audit.py` re-translates a
  session's audit log, appending `translation_strong` records without altering
  any existing line, and prints the segments whose translation changed rather
  than replacing anything silently

A viewer comment that was translated, or that came back untranslated, has a
Retranslate button too, in the comment column and the Comment Review drawer on
this computer (phones do not have it); a comment already in your language has
none. It works only when the engine is Claude: it asks Claude Sonnet 5.5 on its
own connection, with the same instructions the comment translation uses, and the
result has to pass the same check that it reads as a translation and not as a
reply. With any other engine the button is greyed out and its tooltip says so,
because comments never load a local model, the 7B included. A comment that is
already being retranslated is not sent again, at most 20 retranslations per
minute are accepted, and the app keeps the original text of only the latest 200
comments; a click it cannot serve gets a short note under that comment, and the
existing translation (or the original text, for a comment that had none) stays.
When a retranslation comes back, a note under the comment (and on its row in the
drawer) says **Retranslated**, or **The retranslation is the same as before.**
when it matches the translation already shown, for a few seconds. While
monitoring, each click writes one `comment_redo` record to the session's audit
log with codes and numbers only: whether a new translation came back and, if
not, a reason code; whether the comment had a translation when it was clicked;
how long the model took; which model; and whether the result matched the one
shown before. Once monitoring has stopped, a click writes no record: no session
is open then. Comment text, translations, viewer names and comment ids are not
written to the audit log.

Measured on the same 259 captions, re-translation with 7B reads more easily
than 1.8B — that difference survived the correction — but it was not shown to
be more correct. Details are in
[docs/engine-benchmarks.md](engine-benchmarks.md#re-translating-with-the-strongest-model).

## Finding translation errors without reading everything

During a stream, when the numbers in the original and the translation don't
match (2 boxes became 3, or `70% de descuento` became 30% off), the caption is
marked **Numbers may not match · check the original**. The translation still
appears as is and is never changed or blocked. If you click Retranslate and the
new translation matches, the mark goes away. No mark doesn't mean every number
is right: it can't see a number that was left out, two numbers that were
swapped, or a wrong unit or meaning when the number itself is unchanged. The
mark appears only in the main window, not on phones or in the Floating Window.

Three other places are stricter. A retranslation whose numbers still don't match is not used, and the previous version
stays. A viewer comment whose translated numbers don't match shows only the original. The caption quoted in an alert is
translated once more with the regular engine, and that second version is shown without another check.

Known limits of the number check, all rare in the Spanish streams we tried:

- It misses a wrong last digit in a price or height written out in Chinese when
  the original ends in 0: 9.90 became 九块九毛九, or 1.60 became 一米六五.
- It misses some prices turned into clock times: an English price after "at"
  (`at 9.50` became 9:50), a price range with no obvious price word and
  no currency right after it (`De 7.30 a 8.50 según la talla` became 7:30 to
  8:50), or a range that looks like whole or half hours (`Precio: de 15.00 a 20.00` became
  3 to 8 o'clock).
- It can miss a wrong hour when the original has two times 12 hours apart
  (8.00 to 20.00).
- It can mark a correct time when the original uses a dot and the translation
  says it in words (`a las 7.30` became "half past seven" or `siete y media`),
  when nothing near the number says it is a time (`Hoy 8.30 en vivo`), or when
  a 24-hour time is phrased in a less common way (`Hoy de 20 a 22 horas`).
- It can mark a correct weight when the translation uses jin, a Chinese unit of half a kilo (`10 kilos` became 二十斤), or a correct
  height that was spoken entirely in words (`un metro sesenta`) or turned into centimeters (`1 metro 60` became 160厘米).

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
