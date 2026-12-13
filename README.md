# Skim

A Chrome extension that shows you a quick AI summary of a YouTube video before you even click on it, so you can skip the clickbait and find the videos that actually answer your question.

Hover over any video to see:

- **Verdict** – a few words on whether it's worth your time
- **Summary** – what the video actually covers
- **Matches your search** – how well it answers what you searched for (0–10)
- **Clickbait** – how much the title overpromises (0–10, lower is better)
- **Filler** – how much is intro, sponsor reads and padding (0–10, lower is better)

## Install (developer mode)

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this folder.
4. Click the extension's icon (or its **Details → Extension options**) and paste your Anthropic API key.
5. Go to YouTube, search for something, and rest your cursor on a video for about half a second.

After editing code, hit the reload ↻ button on the extension's card in `chrome://extensions`, then refresh YouTube.

## How it works

```
hover (600 ms) → content.js gets the video ID
              → background.js checks the cache
              → if not cached: content.js fetches the watch page,
                pulls title / description / transcript
              → background.js sends it to the model, caches the JSON
              → content.js shows the panel
```

| File | Job |
|---|---|
| `manifest.json` | Extension config (Manifest V3) |
| `content.js` | Runs on YouTube: hover detection, transcript fetching, the panel |
| `background.js` | Service worker: cache, prompt, API call |
| `styles.css` | Panel styling |
| `options.html` / `options.js` | Settings page for API key and model |

## Known limitations

- **Transcripts aren't always available.** Some videos have no captions, and YouTube sometimes blocks direct caption requests. When that happens the extension falls back to title and description and says so in the panel.
- **YouTube changes its page structure often.** If hovering stops working, check the selectors in `CARD_SELECTORS` at the top of `content.js`.
- **The cache never expires yet.** Use *Clear cache* on the options page.

## Before turning it into a product

- Move the API call to a small backend so users never handle an API key (the browser-direct header is fine for personal use only).
- Add a shared cache on that backend so popular videos are only summarized once for everyone.
- Add rate limiting and per-user usage caps.

## Roadmap

- [x] v1 – hover summary
- [x] v2 – search-match, clickbait and filler scores
- [ ] v3 – cache expiry, settings for hover delay, keyboard toggle
- [ ] v4 – backend + shared cache, then show friends
