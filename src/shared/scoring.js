// scoring.js — turns the model's multiple-choice answers into 0-10 scores with fixed rules.
// Rules are predictable and strict; small models asked for raw scores give nearly everything 8-9.

const STOPWORDS = new Set(
  "a an the and or but to of for in on at by with from how what why when where who which is are was were be do does did can could should would i you my your me we our it its this that these those vs versus best top tips tip guide video".split(
    " ",
  ),
);

function keywords(text) {
  return [
    ...new Set(
      (text.toLowerCase().match(/[a-z0-9']+/g) || []).filter(
        (w) => w.length > 2 && !STOPWORDS.has(w),
      ),
    ),
  ];
}

// Share of the search's keywords that actually appear in the title, description or transcript.
function keywordCoverage(query, data) {
  const wanted = keywords(query);
  if (!wanted.length) return 1;
  const haystack = `${data.title} ${data.description} ${data.transcript}`.toLowerCase();
  const stem = (w) => w.replace(/(ing|ers|er|es|s|ed)$/, "");
  return wanted.filter((w) => haystack.includes(stem(w))).length / wanted.length;
}

// Classic clickbait signs in the title itself, independent of the model.
function titleBaitSignals(title) {
  let n = 0;
  const shouty = (title.match(/\b[A-Z]{3,}\b/g) || []).filter(
    (w) =>
      !/^(AI|USA|UK|NBA|NFL|CEO|DIY|TV|PC|GPU|CPU|API|SAT|ACT|MCAT|LSAT|GPA|LDS|BYU|FAQ|ASMR|HTML|CSS|SQL|AWS|NASA|FBI|CIA)$/.test(
        w,
      ),
  );
  if (shouty.length >= 1) n++;
  if (shouty.length >= 3) n++;
  if (/!{2,}|\?{2,}|\?!/.test(title)) n++;
  if (
    /(you won'?t believe|shocking|insane|secret|nobody tells you|one trick|gone wrong|must see|changed my life|destroyed|exposed|the truth about|never do this|do this now)/i.test(
      title,
    )
  )
    n++;
  if (/[\u{1F631}\u{1F92F}\u{1F525}\u{1F633}\u{1F480}\u{1F6A8}]/u.test(title)) n++;
  return n;
}

const clamp = (v) => Math.max(0, Math.min(10, Math.round(v)));

// How harsh Skim is. Chosen in settings; scores are recalculated instantly, no AI re-run needed.
const STRICTNESS = {
  lenient: {
    base: { exact: 7, related: 4, different: 1 },
    coverageCap: 5,
    noTranscriptCap: 9,
    adCap: 4,
    selfPromo: 0,
    baitCap: 8,
  },
  balanced: {
    base: { exact: 6, related: 3, different: 0 },
    coverageCap: 4,
    noTranscriptCap: 8,
    adCap: 2,
    selfPromo: -1,
    baitCap: 7,
  },
  strict: {
    base: { exact: 5, related: 2, different: 0 },
    coverageCap: 3,
    noTranscriptCap: 7,
    adCap: 1,
    selfPromo: -2,
    baitCap: 6,
  },
};

// Facts about the video that the rules need, saved alongside the AI's answers.
function buildMeta(data, query) {
  return {
    title: data.title || "",
    hasTranscript: Boolean(data.transcript),
    timed: /\[\d+:\d\d(?::\d\d)?\]/.test(data.transcript || ""),
    lengthSeconds: Number(data.lengthSeconds || 0),
    coverage: query ? keywordCoverage(query, data) : 1,
  };
}

// "3:42" or "1:02:03" (with or without brackets) -> seconds, or null.
function parseTimestamp(text) {
  const match = String(text || "").match(/(\d+):(\d\d)(?::(\d\d))?/);
  if (!match) return null;
  const [, a, b, c] = match.map(Number);
  return c === undefined || Number.isNaN(c) ? a * 60 + b : a * 3600 + b * 60 + c;
}

// Where to jump to, checked against the video's real length. Nothing is shown unless the AI
// pointed at a real moment in a timed transcript.
function keyMoments(answers, meta, query) {
  if (!meta.timed) return null;
  const length = meta.lengthSeconds || Infinity;
  const valid = (s) => s !== null && s >= 0 && s < length - 5;

  let introEnds = parseTimestamp(answers.intro_ends_at);
  if (!valid(introEnds) || introEnds < 15 || introEnds > length * 0.5) introEnds = null; // not worth a button

  let answerAt = query ? parseTimestamp(answers.answer_at) : null;
  if (!valid(answerAt) || answers.topic_match === "different") answerAt = null;
  const answerLabel = answerAt === null ? "" : String(answers.answer_label || "").slice(0, 80);

  return introEnds === null && answerAt === null ? null : { introEnds, answerAt, answerLabel };
}

// answers: the AI's multiple-choice answers. meta: from buildMeta. Returns display scores.
function scoreAnswers(answers, meta, query, strictness = "balanced") {
  const rules = STRICTNESS[strictness] || STRICTNESS.balanced;

  // Promotion, in degrees. A real video with a sponsor read or a course plug is not an ad.
  let promotion = ["none", "sponsor_segment", "self_promo", "advertisement"].includes(
    answers.promotion,
  )
    ? answers.promotion
    : "none";
  // Sanity check: something that teaches several concrete things in depth is a real video, not a commercial.
  if (
    promotion === "advertisement" &&
    strictness !== "strict" &&
    meta.hasTranscript &&
    answers.depth !== "superficial" &&
    (answers.concrete_takeaways || 0) >= 3
  ) {
    promotion = "self_promo";
  }

  const out = {
    verdict: String(answers.verdict || ""),
    summary: String(answers.summary || ""),
    reason: String(answers.reason || "").slice(0, 160),
    promotion,
    promo_note: promotion === "none" ? "" : String(answers.promo_note || ""),
    is_advertisement: promotion === "advertisement",
    moments: keyMoments(answers, meta, query),
  };

  // Clickbait: the AI's judgment of overpromising, plus title red flags.
  const over = { no: 1, somewhat: 5, heavily: 8 }[answers.title_overpromises] ?? 4;
  out.clickbait_score = clamp(over + Math.min(2, titleBaitSignals(meta.title)));

  // Filler (a sponsor read counts as a bit of filler).
  out.filler_score = clamp(
    ({ little: 2, some: 5, lots: 8 }[answers.filler] ?? 5) +
      (promotion === "sponsor_segment" ? 1 : 0),
  );

  // Match: built up from evidence, so a high score has to be earned.
  if (query) {
    let topic = answers.topic_match;
    if (topic === "exact" && meta.coverage < 0.5) topic = "related"; // the AI said exact, but the words aren't there

    let match = rules.base[topic] ?? rules.base.related;
    if (answers.answers_search_directly && topic !== "different") match += 2;
    match += { superficial: 0, basic: 1, thorough: 2 }[answers.depth] ?? 0;
    if ((answers.concrete_takeaways || 0) >= 3) match += 1;
    if (promotion === "self_promo") match += rules.selfPromo;

    if (!meta.hasTranscript) match = Math.min(match, rules.noTranscriptCap);
    if (meta.coverage < 0.34) match = Math.min(match, rules.coverageCap);
    if (promotion === "advertisement") match = Math.min(match, rules.adCap);
    if (out.clickbait_score >= 8) match = Math.min(match, rules.baitCap);
    out.match_score = clamp(match);
  } else {
    out.match_score = null;
  }
  return out;
}
