// Unit tests for scoring.js, Skim's rules for turning the AI's answers into scores.
// Run: node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// scoring.js is a plain browser script; load it into a sandbox.
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(
  readFileSync(new URL("../src/shared/scoring.js", import.meta.url), "utf8") +
    "\nthis.api = { scoreAnswers, buildMeta, parseTimestamp };",
  sandbox,
);
const { scoreAnswers, buildMeta, parseTimestamp } = sandbox.api;

const query = "how to study for exams";
const transcript =
  "[0:00] Welcome [0:45] how to study for exams: active recall, spaced repetition, practice tests [3:42] more";
const meta = buildMeta(
  { title: "How to Study for Exams", description: "", transcript, lengthSeconds: 600 },
  query,
);
const answers = (extra = {}) => ({
  topic_match: "exact",
  answers_search_directly: true,
  depth: "basic",
  concrete_takeaways: 3,
  title_overpromises: "no",
  filler: "some",
  promotion: "none",
  ...extra,
});

test("a good, on-topic video scores high", () => {
  assert.ok(scoreAnswers(answers(), meta, query, "balanced").match_score >= 8);
});

test("a genuine ad is capped low on every strictness", () => {
  const ad = answers({
    promotion: "advertisement",
    depth: "superficial",
    concrete_takeaways: 0,
    answers_search_directly: false,
  });
  for (const level of ["lenient", "balanced", "strict"]) {
    const r = scoreAnswers(ad, meta, query, level);
    assert.equal(r.is_advertisement, true);
    assert.ok(r.match_score <= 4, `${level}: ${r.match_score}`);
  }
});

test("a real video wrongly called an ad is rescued unless strict", () => {
  const overflagged = answers({ promotion: "advertisement" });
  assert.equal(scoreAnswers(overflagged, meta, query, "balanced").is_advertisement, false);
  assert.equal(scoreAnswers(overflagged, meta, query, "strict").is_advertisement, true);
});

test("an off-topic video is capped even if the AI over-praises it", () => {
  const offTopic = buildMeta(
    { title: "My morning routine", description: "", transcript: "gym coffee" },
    query,
  );
  assert.ok(
    scoreAnswers(answers({ depth: "thorough", concrete_takeaways: 5 }), offTopic, query, "balanced")
      .match_score <= 4,
  );
});

test("shouty clickbait titles raise the clickbait score", () => {
  const bait = buildMeta(
    { title: "I STUDIED for 24 HOURS and THIS happened!!", transcript },
    query,
  );
  const calm = scoreAnswers(answers(), meta, query).clickbait_score;
  assert.ok(scoreAnswers(answers(), bait, query).clickbait_score > calm);
});

test("strictness orders the scores: lenient >= balanced >= strict", () => {
  const plug = answers({ promotion: "self_promo" });
  const [l, b, s] = ["lenient", "balanced", "strict"].map(
    (x) => scoreAnswers(plug, meta, query, x).match_score,
  );
  assert.ok(l >= b && b >= s, `${l} ${b} ${s}`);
});

test("jump-to moments are shown only when they're real", () => {
  const good = scoreAnswers(
    answers({ intro_ends_at: "[0:45]", answer_at: "3:42" }),
    meta,
    query,
  ).moments;
  assert.deepEqual({ ...good }, { introEnds: 45, answerAt: 222, answerLabel: "" });
  assert.equal(
    scoreAnswers(answers({ intro_ends_at: "0:05", answer_at: "" }), meta, query).moments,
    null,
    "short intros aren't worth a button",
  );
  assert.equal(
    scoreAnswers(answers({ answer_at: "25:00" }), meta, query).moments,
    null,
    "past the end of the video",
  );
  assert.equal(
    scoreAnswers(answers({ answer_at: "3:42", topic_match: "different" }), meta, query).moments,
    null,
  );
});

test("timestamps parse in every format", () => {
  assert.equal(parseTimestamp("3:42"), 222);
  assert.equal(parseTimestamp("[0:45]"), 45);
  assert.equal(parseTimestamp("1:02:03"), 3723);
  assert.equal(parseTimestamp(""), null);
});
