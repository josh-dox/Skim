/**
 * Gathering a video's details and transcript.
 *
 * Details come from the same lightweight request the YouTube app makes; the full watch page is
 * only downloaded if that isn't enough. Transcripts keep their timings so the AI can point to the
 * moment a video answers your search.
 */

// Each method throws an Error with a short reason when it fails, so the panel can say what happened.

function pickTrack(tracks) {
  const en = tracks.filter((t) => t.languageCode?.startsWith("en"));
  return en.find((t) => t.kind !== "asr") || en[0] || tracks[0];
}

// Turns YouTube's caption XML (either format) into plain text.
// Captions sometimes contain leftover entities like &#39;. Decode them as plain text:
// an inert parsed document, read with textContent, never inserted into the page.
function decodeEntities(value) {
  return value.includes("&")
    ? new DOMParser().parseFromString(value, "text/html").documentElement.textContent
    : value;
}

// Turns YouTube's caption XML (either format) into timed lines: [{ start: seconds, text }].
function parseTimedTextXml(xml) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  return [...doc.querySelectorAll("text, p")]
    .map((n) => {
      const start = n.hasAttribute("start")
        ? parseFloat(n.getAttribute("start"))
        : Number(n.getAttribute("t") || 0) / 1000;
      return { start: start || 0, text: cleanText(decodeEntities(n.textContent)) };
    })
    .filter((line) => line.text);
}

function formatTime(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// Joins timed lines into text with a [m:ss] marker about every 30 seconds, so the AI can say
// where in the video something happens.
function timedTranscript(lines) {
  let nextMarker = 0;
  const parts = [];
  for (const line of lines) {
    if (line.start >= nextMarker) {
      parts.push(`[${formatTime(line.start)}]`);
      nextMarker = line.start + 30;
    }
    parts.push(line.text);
  }
  return parts.join(" ");
}

// YouTube's own settings for this page (API key and web client version), read once from the page.
let pageConfigCache = null;
function pageConfig() {
  if (pageConfigCache) return pageConfigCache;
  let apiKey = "";
  let clientVersion = "";
  for (const script of document.scripts) {
    const text = script.textContent;
    if (!text.includes("INNERTUBE")) continue;
    apiKey ||= text.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1] || "";
    clientVersion ||= text.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] || "";
    if (apiKey && clientVersion) break;
  }
  pageConfigCache = { apiKey, clientVersion: clientVersion || "2.20250101.00.00" };
  return pageConfigCache;
}

// Ask YouTube's player API as the Android app does. One small JSON reply gives the title,
// description, length and caption links, so the full watch page usually isn't needed.
async function fetchAppPlayer(videoId, apiKey) {
  const res = await fetch(
    `/youtubei/v1/player?prettyPrint=false${apiKey ? `&key=${apiKey}` : ""}`,
    {
      method: "POST",
      credentials: "omit",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "ANDROID",
            clientVersion: "20.10.38",
            androidSdkVersion: 30,
            hl: "en",
          },
        },
        videoId,
      }),
    },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Method 1: captions from the app's player reply. Its caption links usually aren't blocked.
async function transcriptFromAppPlayer(appPlayer) {
  if (!appPlayer) throw new Error("no player reply");
  const tracks = appPlayer.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  if (!tracks.length) throw new Error("no caption tracks");
  const xmlRes = await fetch(pickTrack(tracks).baseUrl.replace("&fmt=srv3", ""), {
    credentials: "omit",
  });
  if (!xmlRes.ok) throw new Error(`captions HTTP ${xmlRes.status}`);
  const xml = await xmlRes.text();
  if (!xml) throw new Error("empty captions");
  const lines = parseTimedTextXml(xml);
  if (!lines.length) throw new Error("no text in captions");
  return lines;
}

// Method 2: YouTube's transcript panel API (what the "Show transcript" button uses).
async function transcriptFromPanel(initialData, clientVersion) {
  const params = findAll(initialData, "getTranscriptEndpoint")[0]?.params;
  if (!params) throw new Error("no transcript button");
  const res = await fetch("/youtubei/v1/get_transcript?prettyPrint=false", {
    method: "POST",
    credentials: "include",
    headers: {
      "content-type": "application/json",
      "x-youtube-client-name": "1",
      "x-youtube-client-version": clientVersion,
    },
    body: JSON.stringify({
      context: { client: { clientName: "WEB", clientVersion, hl: "en" } },
      params,
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const lines = findAll(data, "transcriptSegmentRenderer")
    .map((seg) => ({
      start: Number(seg.startMs || 0) / 1000,
      text: cleanText((seg.snippet?.runs || []).map((r) => r.text).join("")),
    }))
    .filter((line) => line.text);
  if (!lines.length) throw new Error("empty transcript");
  return lines;
}

// Method 3: the web player's caption link (often blocked now).
async function transcriptFromCaptions(player) {
  const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  if (!tracks.length) throw new Error("no caption tracks");
  const res = await fetch(pickTrack(tracks).baseUrl + "&fmt=json3");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.text();
  if (!body) throw new Error("empty (blocked)");
  const lines = (JSON.parse(body).events || [])
    .map((e) => ({
      start: Number(e.tStartMs || 0) / 1000,
      text: cleanText((e.segs || []).map((s) => s.utf8).join("")),
    }))
    .filter((line) => line.text);
  if (!lines.length) throw new Error("no text");
  return lines;
}

async function fetchTranscript(videoId, appPlayer, getWatchPage) {
  const attempts = [
    ["app", () => transcriptFromAppPlayer(appPlayer)],
    [
      "panel",
      async () => {
        const page = await getWatchPage();
        return transcriptFromPanel(page.initialData, page.clientVersion);
      },
    ],
    ["captions", async () => transcriptFromCaptions((await getWatchPage()).player)],
  ];
  const failures = [];
  for (const [name, method] of attempts) {
    try {
      const lines = await method();
      console.debug(`[Skim] transcript via ${name} for ${videoId}`);
      return { lines, source: name, failures };
    } catch (err) {
      failures.push(`${name}: ${err.message}`);
    }
  }
  console.debug(`[Skim] no transcript for ${videoId}`, failures);
  return { lines: [], source: null, failures };
}

// The full watch page (about 1 MB) is only downloaded if the light app request isn't enough.
async function loadWatchPage(videoId) {
  const res = await fetch(`/watch?v=${encodeURIComponent(videoId)}`, { credentials: "include" });
  const html = await res.text();
  const player = extractJson(html, "ytInitialPlayerResponse =");
  if (!player) throw new Error("Couldn't read this video's page.");
  return {
    player,
    initialData: extractJson(html, "ytInitialData ="),
    clientVersion:
      html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] || pageConfig().clientVersion,
  };
}

async function fetchVideoData(videoId) {
  let watchPage = null;
  const getWatchPage = async () => (watchPage ??= await loadWatchPage(videoId));

  let appPlayer = null;
  try {
    appPlayer = await fetchAppPlayer(videoId, pageConfig().apiKey);
  } catch {
    // fall back to the watch page below
  }

  const details = appPlayer?.videoDetails?.title
    ? appPlayer.videoDetails
    : (await getWatchPage()).player.videoDetails || {};
  const { lines, source, failures } = await fetchTranscript(videoId, appPlayer, getWatchPage);
  const words = lines.reduce((n, line) => n + line.text.split(" ").length, 0);

  return {
    title: details.title || "",
    chapters: chaptersFrom(details.shortDescription || ""),
    channel: details.author || "",
    lengthSeconds: Number(details.lengthSeconds || 0),
    description: (details.shortDescription || "").slice(0, 1500),
    transcript: lines.length ? sampleText(timedTranscript(lines), MAX_TRANSCRIPT_CHARS) : "",
    transcriptWords: words,
    transcriptSource: source,
    transcriptFailures: failures.join("; "),
    usedWatchPage: Boolean(watchPage),
  };
}

// Creators often list chapters in the description ("3:42 Active recall"). They're more precise
// than the AI's guess, so they're passed along for "Answer at" and "Skip intro".
function chaptersFrom(description) {
  const lines = description
    .split("\n")
    .map((line) =>
      line.trim().match(/^(?:[-•▶]\s*)?\(?((?:\d{1,2}:)?\d{1,2}:\d{2})\)?\s*[-–—:|]?\s*(.{2,80})$/),
    )
    .filter(Boolean)
    .map((m) => `${m[1]} ${m[2].trim()}`);
  return lines.length >= 2 ? lines.slice(0, 40).join("\n") : ""; // a single timestamp isn't a chapter list
}
