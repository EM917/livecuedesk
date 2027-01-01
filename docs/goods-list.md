# Product List

After a stream, the app can go through what the streamer said and list the products, with the prices, offers and
claims that go with each one. Every entry comes with the streamer's own words and the time of that caption.

It never runs by itself. Open **Records and System → Session Recap**, pick a session, and click **Create** next to **Product List**.

## What is sent, and to whom

Clicking the button sends the original captions of that one session to Anthropic (Claude Sonnet 5.5). It does this
whichever translation engine you use, and Anthropic bills the usage to your API key.

- Sent: the text of each caption in the original language, and a line number.
- Not sent: audio, translations, viewer comments, the streamer's account name, the stream address, or the time of each line.
  If the streamer says a name out loud, it is in the captions, so it is sent.

A long session is sent in several parts. A very long one is cut off, and the list says up to what time it goes.

You need an Anthropic API key, the same one the Claude translation engine uses. Without one, the page says so and
sends nothing. The button does not work while a stream is running. It comes back when the
stream ends.

You enter the key under **Captions → Translation Engine**, and saving it there also switches caption translation to
Claude. From then on, the captions and viewer comments of your streams are sent to Anthropic. If you don't want that,
switch the engine back after you save the key.

## What the app checks

Claude picks the lines. The app then compares each entry with its own record and hides what does not match:

- The quote has to appear in the caption it points to. What you see is copied from the record, not from Claude's answer.
- The product name has to appear in one of that product's quotes.
- The price has to appear in its quote as it was said, with the whole number. If the streamer said "35 mil pesos", an
  entry that says "35" is hidden. A price spoken entirely in words is recognized only in Spanish, English, Portuguese,
  Chinese, Japanese (kanji) and Korean (in front of 원). In other languages it is hidden, because the app cannot tell whether the
  number is complete.
- A new caption starts every few seconds, so a price can be cut in two: one caption ends with "en 35" and the next
  starts with "mil pesos". When the app recognizes this, it hides both halves and does not join them for you. It does
  not catch every case. If a price looks too low, read the captions around it.
- Percentages, dates, times, quantities and sizes do not count as prices, and an entry with only one end of a price
  range is hidden. The app knows only the common ways to say these, mostly in Spanish, English and Chinese. Others can
  get through.

The page shows how many entries were hidden. Products with the same name are merged into one by the app.

## What it cannot check

- **Whether a price belongs to a product.** Claude decides that. Read the quote and the time before you rely on it.
- **Whether the captions are right.** Prices are marked "Price heard" because speech recognition can mishear a number.
- **Whether anything is missing.** The list can leave out products.

The checks have been tested against made-up sessions and a stand-in for the Anthropic service. How well Claude picks
products from a real stream has not been measured.

## Where it is saved

The list is saved as `goods-session-….json` in the `transcripts` folder. Opening the session again shows the saved
list and sends nothing. **Create Again** sends the captions again, is billed again, and replaces the list, unless the
new one is incomplete and covers fewer captions than the old one.

If you quit the app or click **Update** before the list is finished, that run's results are not kept. Making the
list again is billed again.

Session Recap lists only the 30 most recent sessions. The page can't open older ones, but their list files are still in
the `transcripts` folder.

Deleting audit logs under **Storage** does not delete this file. Once a session's audit log is gone, the session no
longer appears in Session Recap, so the page can't open its list either. To delete a list, delete its file in the
`transcripts` folder.
