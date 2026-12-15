<p align="center">
  <img src="docs/logo.png" alt="Skim" width="180">
</p>

<h3 align="center">See what a YouTube video is really about — before you click.</h3>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.18.0-e50b0b?style=flat-square">
  <img alt="Chrome" src="https://img.shields.io/badge/Chrome-138%2B-e50b0b?style=flat-square&logo=googlechrome&logoColor=white">
  <img alt="Edge" src="https://img.shields.io/badge/Edge-138%2B-e50b0b?style=flat-square&logo=microsoftedge&logoColor=white">
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-444?style=flat-square">
  <img alt="Free" src="https://img.shields.io/badge/cost-free-1f9d55?style=flat-square">
  <a href="https://github.com/josh-dox/Skim/actions/workflows/tests.yml"><img alt="Tests" src="https://github.com/josh-dox/Skim/actions/workflows/tests.yml/badge.svg"></a>
</p>

<p align="center">
  <img src="docs/skim-mockup.png" alt="Skim's panel beside a hovered YouTube video, with score chips on each thumbnail" width="820">
</p>

---

Skim is a browser extension for Chrome and Microsoft Edge that reads a video's transcript and tells you, in a glance, whether it's worth your time. Rest your cursor on any video and Skim shows a verdict, a short summary, and three honest scores. No more clicking a promising title only to sit through four minutes of intro and a sponsor read.

## ✨ Features

|                                |                                                                                                                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Hover summaries**            | A verdict and two-sentence summary of what the video actually covers.                                                                                                                           |
| **Jump to the good part**      | "Answer at 3:42" and "Skip intro" buttons open the video right where it matters, using the creator's chapters when there are any.                                                               |
| **Dim poor matches**           | Optionally fades weak videos and ads so the good ones stand out.                                                                                                                                |
| **Rate it**                    | 👍 / 👎 on each summary builds your own accuracy record, which you can export.                                                                                                                  |
| **Honest scores**              | _Matches your search_, _Clickbait_ and _Filler_, each out of 10, with a one-line reason.                                                                                                        |
| **Score chips**                | Every video on the page gets a coloured chip on its thumbnail, so you can scan results without hovering.                                                                                        |
| **Reads the transcript**       | Judges what's actually said, not just the title. The panel tells you when it read the transcript.                                                                                               |
| **Ad-aware**                   | Skips ads entirely, and tells a sponsor read or a course plug apart from a real sales pitch.                                                                                                    |
| **Pre-loading**                | Summarises the videos on screen in the background, and keeps going as you scroll, so answers are waiting before you hover.                                                                      |
| **Your choice of AI**          | Private on-device AI, or fast Gemini Flash with a free key.                                                                                                                                     |
| **Adjustable strictness**      | Lenient, Balanced or Strict scoring, switchable at any time.                                                                                                                                    |
| **Quick controls**             | Click Skim's toolbar icon to pause it, switch AI or strictness, and tune pre-loading. Changes apply instantly.                                                                                  |
| **Remembers videos**           | A video summarised once is instant everywhere else: the home page and sidebar reuse it, and a new search only asks the quick "does it match?" questions.                                        |
| **Keyboard shortcut**          | <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> turns Skim on or off (change it at `chrome://extensions/shortcuts`, or `edge://extensions/shortcuts` in Edge).                                 |
| **Status and problem reports** | The pop-up shows how Skim is doing on the open page and warns if YouTube's layout changes. "Report a problem" opens a pre-filled GitHub issue with technical details only.                      |
| **Usage dashboard**            | See today's requests, set a daily cap, and watch how much memory saves you.                                                                                                                     |
| **Light on your computer**     | Adds about half a megabyte to a YouTube page. The on-device model is unloaded after a minute without use, pre-loading pauses in background tabs, and stored summaries are capped at about 2 MB. |

## ⚙️ Settings

<p align="center">
  <img src="docs/settings.png" alt="Skim's settings page" width="820">
</p>

| Setting            | What it does                                                                                    | Default                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **AI engine**      | On-device (the browser's built-in model: private, slower) or Gemini Flash (free key, fast)      | On-device, or Gemini Flash where on-device isn't available |
| **Daily cap**      | Max Gemini requests per day, then Skim switches to on-device                                    | 200                                                        |
| **Per minute**     | Skim spaces Gemini requests to stay under your plan's per-minute limit, keeping some for hovers | 15                                                         |
| **Strictness**     | Lenient, Balanced or Strict scoring                                                             | Balanced                                                   |
| **Pre-loading**    | On/off, how many videos at once, and whether to keep going as you scroll (max 40 per page)      | On, 5, on                                                  |
| **Hover delay**    | How long to rest on a video before the panel opens                                              | 350 ms                                                     |
| **Panel position** | Left or right of the thumbnail (switches sides if there's no room)                              | Left                                                       |
| **Score chips**    | Show scores on thumbnails                                                                       | On                                                         |
| **Diagnostics**    | Explain in the panel why a transcript couldn't be read                                          | Off                                                        |
| **Memory**         | How long to remember summaries (1 day to forever)                                               | 7 days                                                     |

## 🚀 Install

Skim isn't in the Chrome Web Store or Edge Add-ons yet. To try it now:

1. **Get the code:** `git clone https://github.com/josh-dox/Skim.git` (or download the ZIP and unzip it).
2. Open `chrome://extensions` (in Edge, `edge://extensions`) and switch on **Developer mode**.
3. Click **Load unpacked** and choose the `Skim` folder.
4. Click Skim's icon, then **Full settings →**, and either:
   - **On-device:** press **Set up on-device AI** and let the browser download its model once, or
   - **Gemini Flash:** pick it, and paste a free key from [Google AI Studio](https://aistudio.google.com/apikey).
5. Search for something on YouTube and watch the chips appear.

**Updating:** `git pull`, click the reload ↻ arrow on Skim's card, then refresh YouTube.

### Requirements

- Chrome or Microsoft Edge, version 138 or later, on Windows, macOS, Linux or a Chromebook Plus.
- **For on-device AI in Chrome:** about 22 GB of free disk space, and either a GPU with more than 4 GB of video memory or 16 GB of RAM with 4+ CPU cores.
- **For on-device AI in Edge:** Edge's built-in model isn't generally available to extensions yet, so Skim sets Edge up with Gemini Flash. On-device mode will work there once Microsoft releases it.
- **For Gemini Flash:** just a free API key. Any computer that runs Chrome or Edge will do.

## 🧠 How it works

```mermaid
flowchart LR
    A[You hover or results load] --> B[Fetch title, description<br/>and transcript]
    B --> C{Remembered?}
    C -- yes --> F
    C -- no --> D[AI answers specific questions<br/>topic match · depth · takeaways<br/>overpromising · filler · promotion]
    D --> E[Fixed rules turn answers<br/>into 0–10 scores]
    E --> F[Panel + thumbnail chip]
```

Small AI models rate almost everything 8 or 9 when asked for a number, so Skim never asks for one. The AI answers multiple-choice questions instead, and `scoring.js` turns those answers into scores with fixed rules. On top of that come a few checks the AI can't fudge: a keyword check against what you searched, clickbait signals in the title (shouty capitals, "!!", "you won't believe"), and caps for ads and missing transcripts.

### Project structure

Skim is plain JavaScript with no build step: the folder you clone is the extension.

```
manifest.json            Extension config (Manifest V3)
icons/                   Toolbar and store icons
src/
  shared/                Used by more than one part of the extension
    browser.js             Which browser Skim is in (Chrome or Edge)
    settings.js            Every setting and its default
    ai.js                  The on-device Prompt API and the Gemini API
    scoring.js             Turns the AI's answers into strict 0–10 scores
  background/            The service worker, loaded in order by service-worker.js
    cache.js               Cache keys and size limits
    prompts.js             The questions asked about each video
    on-device.js           Runs the built-in model, one prompt at a time
    gemini.js              Gemini pacing and engine choice
    summarize.js           Remembered results first, then the chosen AI
    usage.js, feedback.js, shortcuts.js, housekeeping.js
    messages.js            Checks every message before acting on it
  content/               Runs on YouTube, in the order listed in the manifest
    page-settings.js       Settings for the page (without the API key)
    page-health.js         What the pop-up shows about the page
    youtube.js             Reading YouTube's pages and video cards
    transcripts.js         Video details and transcripts
    summaries.js           Asking the service worker for a summary
    preload.js             Summarising the videos on screen
    badges.js              Score chips on thumbnails
    panel.js               The hover panel
    hover.js               Opening the panel for the video under the cursor
    content.css            Panel and chip styles
  pages/
    options/  popup/  welcome/  offscreen/
    common.css             Shared styles for the settings and welcome pages
tests/                   Unit tests and real-browser tests
```

Files in one folder share a single scope, the way browser extensions load classic scripts, so a function defined in `youtube.js` can be used by `panel.js` as long as `youtube.js` loads first.

## 🧪 Tests

Every push runs two test suites on GitHub Actions:

- **Scoring unit tests** (`tests/scoring.test.mjs`): the rules that turn the AI's answers into scores, ad caps, strictness and jump-to times.
- **Extension tests** (`tests/test_extension.py`): the real, unpacked extension running in a real browser against stand-in YouTube and Gemini pages. They cover chips, ad skipping, the panel, chapters, the light video request, ratings, instant settings changes, key storage, and pre-loading while scrolling.

Run them locally:

```
node --test tests/*.test.mjs
pip install pytest playwright && python -m playwright install chromium && pytest tests
```

## 🔒 Privacy

- **On-device mode:** everything stays on your computer. Nothing is sent anywhere.
- **Gemini Flash mode:** the video's title, description and transcript excerpt (never your identity or browsing history) are sent to Google's Gemini API using _your own_ key. On the free tier, Google may use that data to improve its products.
- Your API key stays on your computer (it is never synced to your Google account), is hidden from the script that runs inside YouTube pages, and is only ever sent to Google's Gemini API.
- Skim has no server, no accounts, no analytics and no tracking.

Full details are in [PRIVACY.md](PRIVACY.md). For how Skim is secured, and how to report a vulnerability privately, see [SECURITY.md](SECURITY.md).

## 🗺️ Roadmap

- [x] Hover summaries with match, clickbait and filler scores
- [x] Free on-device AI, plus optional Gemini Flash
- [x] Reliable transcript reading
- [x] Pre-loading with score chips on thumbnails
- [x] Strict, rule-based scoring with ad detection and adjustable strictness
- [x] Usage dashboard, daily cap and full settings page
- [x] Jump to the moment a video answers your search
- [x] Paced Gemini requests, reasons, chapters, ratings, welcome page, automated tests
- [x] Remember videos across searches, keyboard shortcut, page status, problem reports
- [ ] Measure accuracy against a labelled test set
- [x] Microsoft Edge support
- [ ] Publish to the Chrome Web Store and Edge Add-ons
- [ ] Summaries on the watch page's sidebar recommendations
- [ ] Support for more languages

## 🤝 Contributing

Ideas and bug reports are welcome. Open an issue describing what you saw (a screenshot of the panel's grey "Tried…" line helps a lot with transcript problems). The quickest way is **Report a problem** in Skim's pop-up, which fills in your Skim and browser versions for you.

To work on the code, load the folder as an unpacked extension, make your change, then reload Skim on the extensions page and refresh YouTube. Before opening a pull request:

```
npm install
npm run format   # tidy formatting with Prettier
npm run check    # formatting, ESLint and the unit tests
python scripts/measure.py   # memory and processor use, with and without Skim
```

---

<p align="center"><sub>Skim is an independent project and is not affiliated with or endorsed by YouTube or Google.</sub></p>
