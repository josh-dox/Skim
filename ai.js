// ai.js — talks to Chrome's built-in on-device model (Gemini Nano) through the Prompt API.
// Free, private and offline: nothing leaves the user's computer.
// Loaded by the background service worker, the offscreen document and the options page.

const MODEL_OPTIONS = {
  expectedInputs: [{ type: "text", languages: ["en"] }],
  expectedOutputs: [{ type: "text", languages: ["en"] }]
};

const SYSTEM_PROMPT =
  "You help people decide whether a YouTube video is worth watching before they click. " +
  "You read a video's title, description and transcript, then give an honest, specific assessment. " +
  "Never invent details that are not in the material you are given.";

function hasBuiltInAI() {
  return typeof LanguageModel !== "undefined";
}

// Returns "unavailable", "downloadable", "downloading" or "available" (or "unsupported" if this Chrome has no Prompt API).
async function getModelStatus() {
  if (!hasBuiltInAI()) return "unsupported";
  return LanguageModel.availability(MODEL_OPTIONS);
}

function buildSchema(hasQuery) {
  const score = { type: "integer", minimum: 0, maximum: 10 };
  const properties = {
    verdict: { type: "string" },
    summary: { type: "string" },
    clickbait_score: score,
    filler_score: score
  };
  const required = ["verdict", "summary", "clickbait_score", "filler_score"];
  if (hasQuery) {
    properties.match_score = score;
    required.push("match_score");
  }
  return { type: "object", properties, required, additionalProperties: false };
}

// A warm "base" session is kept around and cloned for each prompt.
// Cloning skips the setup cost of creating a fresh session every time.
let baseSession = null;
let knownAvailable = false;

async function getBaseSession() {
  if (!baseSession) {
    baseSession = LanguageModel.create({
      ...MODEL_OPTIONS,
      initialPrompts: [{ role: "system", content: SYSTEM_PROMPT }]
    }).catch((err) => {
      baseSession = null;
      throw err;
    });
  }
  return baseSession;
}

// Runs one prompt on the on-device model and returns the raw JSON text.
async function promptOnDevice(prompt, hasQuery) {
  if (!knownAvailable) {
    const status = await getModelStatus();
    if (status === "unsupported") {
      throw new Error("This version of Chrome doesn't have built-in AI. Update to Chrome 138 or later.");
    }
    if (status === "unavailable") {
      throw new Error("This computer can't run Chrome's built-in AI. See the README for hardware requirements.");
    }
    if (status !== "available") {
      throw new Error("The on-device AI model isn't ready yet. Open Skim's settings and click \"Set up on-device AI\".");
    }
    knownAvailable = true;
  }

  const base = await getBaseSession();
  const session = typeof base.clone === "function"
    ? await base.clone()
    : await LanguageModel.create({ ...MODEL_OPTIONS, initialPrompts: [{ role: "system", content: SYSTEM_PROMPT }] });
  try {
    return await session.prompt(prompt, { responseConstraint: buildSchema(hasQuery) });
  } finally {
    session.destroy();
  }
}
