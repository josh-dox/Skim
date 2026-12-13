// scoring.js — turns the model's multiple-choice answers into 0-10 scores with fixed rules.
// Rules are predictable and strict; small models asked for raw scores give nearly everything 8-9.

const STOPWORDS = new Set(
  "a an the and or but to of for in on at by with from how what why when where who which is are was were be do does did can could should would i you my your me we our it its this that these those vs versus best top tips tip guide video".split(" ")
);

function keywords(text) {
  return [...new Set((text.toLowerCase().match(/[a-z0-9']+/g) || []).filter((w) => w.length > 2 && !STOPWORDS.has(w)))];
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
    (w) => !/^(AI|USA|UK|NBA|NFL|CEO|DIY|TV|PC|GPU|CPU|API|SAT|ACT|MCAT|LSAT|GPA|LDS|BYU|FAQ|ASMR|HTML|CSS|SQL|AWS|NASA|FBI|CIA)$/.test(w)
  );
  if (shouty.length >= 1) n++;
  if (shouty.length >= 3) n++;
  if (/!{2,}|\?{2,}|\?!/.test(title)) n++;
  if (/(you won'?t believe|shocking|insane|secret|nobody tells you|one trick|gone wrong|must see|changed my life|destroyed|exposed|the truth about|never do this|do this now)/i.test(title)) n++;
  if (/[\u{1F631}\u{1F92F}\u{1F525}\u{1F633}\u{1F480}\u{1F6A8}]/u.test(title)) n++;
  return n;
}

const clamp = (v) => Math.max(0, Math.min(10, Math.round(v)));

function scoreAnswers(answers, data, query) {
  const out = {
    verdict: String(answers.verdict || ""),
    summary: String(answers.summary || ""),
    is_advertisement: Boolean(answers.is_advertisement)
  };

  // Clickbait: model's judgment of overpromising, plus title red flags.
  const over = { no: 1, somewhat: 5, heavily: 8 }[answers.title_overpromises] ?? 4;
  out.clickbait_score = clamp(over + Math.min(2, titleBaitSignals(data.title || "")));

  // Filler.
  out.filler_score = { little: 2, some: 5, lots: 8 }[answers.filler] ?? 5;

  // Match: built up from evidence, so a high score has to be earned.
  if (query) {
    let topic = answers.topic_match;
    const coverage = keywordCoverage(query, data);
    if (topic === "exact" && coverage < 0.5) topic = "related"; // model said exact, but the words aren't there

    let match = { exact: 5, related: 2, different: 0 }[topic] ?? 2;
    if (answers.answers_search_directly && topic !== "different") match += 2;
    match += { superficial: 0, basic: 1, thorough: 2 }[answers.depth] ?? 0;
    if ((answers.concrete_takeaways || 0) >= 3) match += 1;

    if (!data.transcript) match = Math.min(match, 7); // can't be sure without hearing the video
    if (coverage < 0.34) match = Math.min(match, 3);
    if (out.is_advertisement) match = Math.min(match, 1);
    if (out.clickbait_score >= 8) match = Math.min(match, 6);
    out.match_score = clamp(match);
  } else {
    out.match_score = null;
  }
  return out;
}
