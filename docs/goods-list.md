# Product List

After a stream, the app can go through what the streamer said and list the products, with the prices, offers and
claims that go with each one. Every entry comes with the streamer's own words and the time they were said.

It never runs by itself. Open **Records and System → Session Recap**, pick a session, and click **Make Product List**.

## What is sent, and to whom

Clicking the button sends the original captions of that one session to Anthropic (Claude Sonnet 5.5). It does this
whichever translation engine you use, and Anthropic bills the usage to your API key.

- Sent: the text of each caption in the original language, and a line number.
- Not sent: audio, translations, viewer comments, the streamer's account name, the stream address, or the time of each line.
  If the streamer says a name out loud, it is in the captions, so it is sent.

A long session is sent in several parts. A very long one is cut off, and the list says up to what time it goes.

You need an Anthropic API key, the same one the Claude translation engine uses. Without one, the page says so and
sends nothing. The button does not work while a stream is running.

## What the app checks

Claude picks the lines. The app then compares each entry with its own record and hides what does not match:

- The quote has to appear in the caption it points to. What you see is copied from the record, not from Claude's answer.
- The product name has to appear in one of that product's quotes.
- The price has to appear in its quote as it was said, with the whole number. If the streamer said "35 mil pesos", an
  entry that says "35" is hidden.

The page shows how many entries were hidden.

## What it cannot check

- **Whether a price belongs to a product.** Claude decides that. Read the quote and the time before you rely on it.
- **Whether the captions are right.** Prices are marked "Heard" because speech recognition can mishear a number.
- **Whether anything is missing.** The list can leave out products.

The checks have been tested against made-up sessions and a stand-in for the Anthropic service. How well Claude picks
products from a real stream has not been measured.

## Where it is saved

The list is saved as `goods-session-….json` in the `transcripts` folder. Opening the session again shows the saved
list and sends nothing. **Make Again** sends the captions again and replaces the list.
