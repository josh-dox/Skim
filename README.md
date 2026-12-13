<p align="center"><img src="docs/logo.png" alt="Skim logo" width="160"></p>

<h1 align="center">Skim</h1>

A Chrome extension that shows you a quick AI summary of a YouTube video before you even click on it, so you can skip the clickbait and find the videos that actually answer your question.

**Free and private.** Skim uses the AI model built into Chrome (Gemini Nano). It runs entirely on your computer: no API key, no account, no cost, and nothing you watch is sent anywhere.

![Skim showing a summary panel beside a hovered YouTube video](docs/skim-mockup.png)

*Mock-up of the hover panel.*

Hover over any video to see:

- **Verdict** – a few words on whether it's worth your time
- **Summary** – what the video actually covers
- **Matches your search** – how well it answers what you searched for (0–10)
- **Clickbait** – how much the title overpromises (0–10, lower is better)
- **Filler** – how much is intro, sponsor reads and padding (0–10, lower is better)

## Optional: faster results with Gemini Flash

In Skim's settings, choose **Gemini Flash (free key)** and paste a free API key from [Google AI Studio](https://aistudio.google.com/apikey). It's much quicker and judges videos better than the on-device model. Trade-offs: video text is sent to Google, the free tier has daily limits (Skim falls back to on-device when they're hit), and on the free tier Google may use what you send to improve its products.

## Requirements

Chrome's built-in AI needs:

- Chrome 138 or later on Windows 10/11, macOS 13+, Linux, or a Chromebook Plus
- About 22 GB of free disk space (the model itself is a few GB)
- A GPU with more than 4 GB of video memory, **or** 16 GB of RAM and 4+ CPU cores
- Wi-Fi or another unmetered connection for the one-time model download

## Install (developer mode)

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this folder.
4. Click Skim's toolbar icon to open its settings, then click **Set up on-device AI** and wait for the download to finish.
5. Go to YouTube, search for something, and rest your cursor on a video for about half a second.

After editing code, hit the reload ↻ button on the extension's card in `chrome://extensions`, then refresh YouTube.

## How it works

```
hover (600 ms) → content.js gets the video ID
              → background.js checks the cache
              → if not cached: content.js fetches the watch page,
                pulls title / description / transcript
              → background.js runs the on-device model (directly, or via
                offscreen.html if the service worker can't reach it)
              → content.js shows the panel
```

| File | Job |
|---|---|
| `manifest.json` | Extension config (Manifest V3) |
| `content.js` | Runs on YouTube: hover detection, transcript fetching, the panel |
| `background.js` | Service worker: cache, prompt building, retries |
| `scoring.js` | Turns the AI's answers into strict 0–10 scores (keyword check, clickbait title signals, ad cap) |
| `ai.js` | Talks to Chrome's Prompt API (`LanguageModel`) with a JSON schema for structured output |
| `offscreen.html` / `offscreen.js` | Hidden page that runs the model if the service worker can't |
| `styles.css` | Panel styling |
| `options.html` / `options.css` / `options.js` | Settings: model status, one-click setup with progress, clear cache |

## Known limitations

- **The on-device model is small.** Summaries are simpler than a large cloud model's, and long transcripts are trimmed to fit its context window (Skim retries with less text if needed).
- **Not every computer can run it.** See requirements above; phones aren't supported.
- **Transcripts aren't always available.** Skim reads them through YouTube's own transcript panel, with the caption file as a backup. Videos with no captions fall back to the title and description, and the panel says which one it used.
- **YouTube changes its page structure often.** If hovering stops working, check `CARD_SELECTORS` at the top of `content.js`.
- **Saved summaries never expire yet.** Use *Clear saved summaries* in settings.

## Roadmap

- [x] v1 – hover summary
- [x] v2 – search-match, clickbait and filler scores
- [x] v2.1 – free, on-device AI (no API key)
- [x] v2.2 – redesigned settings page with logo, live download progress, light and dark mode
- [x] v2.3 – faster: pre-loads summaries for videos on screen, shorter prompts, warm AI session; reads transcripts through YouTube's transcript panel and shows a ✓ when it did
- [x] v0.4 – thumbnail badges when a summary is ready, 3 videos pre-loaded in parallel, hovered video jumps the queue
- [x] v0.5 – strict scoring: the AI answers specific questions and fixed rules turn them into scores; ads and sponsored videos are skipped
- [x] v0.6 – optional Gemini Flash engine (free API key) for much faster, sharper results, with automatic fallback to on-device; handles stale tabs after updates
- [x] v0.7 – smarter ad detection (sponsor read vs. self-promo vs. real ad, with the reason shown) and a Lenient / Balanced / Strict setting that re-scores instantly
- [ ] Design polish across the whole extension: hover panel styling, icons, loading animation, consistent branding
- [ ] v3 – cache expiry, adjustable hover delay, keyboard toggle
- [ ] v4 – optional cloud model for computers that can't run on-device AI
