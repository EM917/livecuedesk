# The audio chain as Mermaid

*Moved from the README (Architecture). The text is unchanged except for relative links.*

*The first part, "How the audio becomes captions", moved from the README (How it works). The text is unchanged except for relative links.*

## How the audio becomes captions

<p align="center">
  <img src="../../assets/audio-chain.en.svg" width="1000" alt="Audio chain: stream, denoise, recognition, then captions, translation and alerts">
</p>

The app finds the stream URL, pulls the audio with ffmpeg, quiets background music, and cuts it into short segments. Whisper turns each segment into text. The text goes to the window at once. Translation and banned-term matching start from the same text and never hold it up.

When the app starts, Startup Check runs each part once (noise reduction, translation, the audit log) and shows a fix next to anything that fails.

Each session also writes an audit log in `logs/`, one record per segment: the accepted text, the candidates the quality filter rejected, banned-term matches and the translation.

A second file per session, the transcript, goes in `transcripts/`. It is written line by line as things happen: each caption with its translation (a Retranslate result replaces the first one), and each viewer comment with its translation. If the app crashes, everything written so far is still there. In Records and System → Transcripts, Export (next to Latest session) writes three files next to it and opens the folder: a Markdown file with captions and comments in separate sections, a CSV file you can open in Excel, and an SRT subtitle file with the translation first and the original under it. Comments never go into the audit log; they are only in the transcript.

[Open the interactive diagram](https://em917.github.io/livecuedesk/architecture/audio-chain.en.html) to search components, trace a route and step through the chapters. The same chain as editable text is [below](#the-same-chain-as-mermaid), and [fault-tolerance.md](../fault-tolerance.md) explains how the app keeps a stream alive.

## The same chain as Mermaid

Drawn from the source at [`430fe06`](https://github.com/EM917/livecuedesk/tree/430fe06c139bb3cadc423221b6f4091702a4d51b), with every component checked against where it lives in the code. The typed source and regeneration steps are in [`docs/architecture/`](./).

<details>
<summary>The same topology as Mermaid — editable without any tooling</summary>

```mermaid
flowchart TD
    URL["TikTok live link"] --> RESOLVE["stream resolver<br/>signed-in page (macOS) → live API → retry → WebKit (macOS) → yt-dlp → +sign-in → page<br/>(audio-only preferred; see Fault Tolerance)"]
    RESOLVE -->|"checked media URL"| FF["ffmpeg → RNNoise noise reduction → 16 kHz PCM"]
    FF --> VAD["energy-VAD segmenter (2.5–9 s)"]
    VAD --> AQ["audio queue<br/>60 s cap"]
    AQ --> ASR["Whisper ASR<br/>MLX GPU / faster-whisper<br/>confidence + hallucination filter"]
    GL["glossary<br/>global · brand · streamer"] -.->|"hotwords"| ASR
    ASR -->|"source caption, no wait"| SRV["CaptionServer"]
    ASR --> TQ["translation queue<br/>4 lines, drop oldest"]
    TQ --> TR["translation engine<br/>Hy-MT2 1.8B / 7B (local) / TranslateGemma / DeepL / Google / Claude / OpenAI / off"]
    GL -.->|"term hints · fix-ups"| TR
    TR -->|"translation filled in"| SRV
    ASR -->|"raw_text"| DET["banned-term scan<br/>exact · variant · similar"]
    DET -->|"alert (when on)"| SRV
    SRV --> WS(("WebSocket"))
    WS --> UI["caption surface<br/>app window · Phone Viewing"]
    FF -.->|"stream drops: reconnect, re-resolve when the same URL brings no audio"| RESOLVE
```

</details>
