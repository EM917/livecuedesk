# Translation engine benchmarks

### Engine comparison

This table measures glossary adherence: whether the Chinese wording the glossary
asks for appears in the translation. That decides whether product names, prices
and promotional conditions come out right. It does not measure how well the
translation reads. A program checks each term, so there are no judges here. The
test ran `tools/bench_glossary.py` over 280 glossary terms taken from recorded
captions. Latency comes from a live Spanish selling stream on an 18 GB M-series
Mac:

| | Glossary adherence | Multi-word phrases | Translation latency |
|---|---|---|---|
| Hy-MT2 7B | 83% | 84% | 892 ms median, 1.7 s p95 |
| Hy-MT2 1.8B | 66% | 65% | 358 ms median |
| TranslateGemma 4B | 48% | 26% | 832 ms median |

Look at the multi-word column first. Prices and promotional conditions are
phrases, and a mistake there is the most likely to mislead an operator.

Latency played no part in the choice. Banned-term alerts check the recognized
original and never wait for the translation. Translation only has to keep up with
9-second segments, and both Hy-MT2 tiers do.

**Does the paid engine do better?** Not measurably, on this material. Four
engines translated the same 259 captions from one live session, and one panel
graded all of them blind:

| | Hy-MT2 1.8B | Hy-MT2 7B | TranslateGemma 12B | DeepL |
|---|---|---|---|---|
| Meaning-changing errors | 17.4% | 12.0% | 11.6% | 10.0% |
| Understood on first pass | 83.4% | **96.1%** | 87.6% | 91.9% |

Twelve pairwise tests were run on these captions, so a single p<0.05 means
little. After correcting for that, **only three results hold, all on
readability**: 7B beats 12B, 7B beats 1.8B, and DeepL beats 1.8B. **On
meaning-changing errors, no difference between any two engines survives the
correction.** For 7B against DeepL the paired difference is +1.9%, with a 95%
interval of [-3.1%, +7.0%]. This test can't tell which of the two is better, and
DeepL could still be several points better. **No measured difference does not
mean the two are the same.**

Keep two things in mind. A second panel graded the same 259 captions: every
percentage changed, and the two panels agreed on only about 60% of the
meaning-changing errors. The percentages change with the panel, so go by the
pairwise comparisons only. Also, all of these captions come from one streamer.

**Why 7B is not the default.** Its 17-point lead in glossary adherence made it
the default in the first v0.10.0 build, a decision based on 24 captions. A
92-caption live run then showed the cost. With 7B loaded, recognition took about
3.2 s per segment, against 1.4 s with the smaller models. It was that slow from
the first quarter of the run on, which means 7B and speech recognition were
competing for the same memory throughout. Alerts wait for recognition and don't
wait for translation, so 7B is not the default. If you have memory to spare and
alert latency is not your first concern, you can use `--translator hymt2-7b`: it
has the higher glossary adherence in the table above.

### Re-translating with the strongest model

These are the same 259 captions as above. On raw percentages 7B is better than
the default 1.8B on both counts: meaning-changing errors 12.0% against 17.4%,
understood on first pass 96.1% against 83.4%. After the correction, **only the
readability gap holds** (p<0.0001). So a re-translation is easier to read;
whether it is also more accurate, this test could not show. The batch tool lists
the segments whose translation changed for a person to check, and does not
overwrite the existing translation.

### Slang prompt

When Claude Haiku 5.5 translates the captions of a Spanish stream, its prompt has
a paragraph about Mexican slang. This is how that paragraph was tested:

- **Problem**: the old prompt often translated slang word for word. The most
  common case was `llanta`. It literally means tire, the streamer means belly fat,
  and the caption said tire.
- **Method**: we added a paragraph telling the model that most streamers speak
  Mexican Spanish and sell health and weight-loss products, and to translate slang
  by meaning, in an equally casual tone, with example words. The test captions were
  drawn only after the prompt was final: 169 with slang and 100 ordinary ones. Both
  prompts translated the same captions, compared in pairs. The judges were two
  Claude models, Opus 5.5 and Sonnet 5.5. They saw the A/B pairs in opposite order,
  and a win counted only when both picked the same side.
- **Result**: on slang the new prompt won 74 captions and the old one 17,
  significant after correcting for six comparisons (p≈1e-9). On ordinary captions
  it was 22 to 11 (p=0.08): no difference measured, which does not mean the two
  prompts are the same.
- **Not solved**: product names the streamer made up get translated away. In 32
  captions with such a name, the old prompt kept it in 11 and the new one in none.
  Caption requests now carry glossary hints as well, which keeps it in about 12;
  that was a single run, so the number is rough. The two judges often disagreed
  (kappa 0.18–0.32). All the test captions come from one streamer.
