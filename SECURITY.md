# Security Policy

## Reporting a vulnerability

Please **don't open a public issue** for security problems. Instead, report them privately through GitHub:
**Security → Report a vulnerability** on this repository ([direct link](https://github.com/josh-dox/Skim/security/advisories/new)).

Include what you found, how to reproduce it, and which version of Skim you tested (shown at the bottom of Skim's settings page). You'll get a reply within a few days, and a fix will be released as quickly as possible.

## Supported versions

Only the latest published version of Skim receives security fixes.

## How Skim protects you

- **No remote code.** All of Skim's code ships with the extension; nothing is downloaded and run.
- **No server, no accounts, no tracking.** Skim has no backend of its own.
- **Your API key stays put.** The Gemini key is kept in local storage restricted to Skim's own pages and background worker. The script that runs inside YouTube pages never receives it, and it is only ever sent to Google's Gemini API over HTTPS, in a request header.
- **Untrusted input is handled as text.** Video titles, descriptions, transcripts and AI answers are displayed as plain text, never as HTML, so they can't inject code into the page.
- **Messages are checked.** Skim's background only accepts messages from Skim's own YouTube script and pages, and validates and size-limits everything they send.
- **Prompt-injection resistant.** The AI is told that video material is untrusted and must not be obeyed, and scores are produced by fixed rules in code, with caps the AI can't override.
- **Minimal permissions.** Storage, an offscreen page for the browser's on-device AI, YouTube, and the Gemini API. Nothing else.
- **No third-party libraries**, so there's no supply chain to compromise.
