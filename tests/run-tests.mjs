// Node unit tests for TriageSwarm agent logic. Run: node tests/run-tests.mjs
import assert from "node:assert";
import { intakeAgent } from "../js/agents/intake.js";
import { duplicateAgent, tokenize } from "../js/agents/duplicate.js";
import { severityAgent, cvssBaseScore, band } from "../js/agents/severity.js";
import { verifierAgent } from "../js/agents/verifier.js";
import { runSwarm } from "../js/orchestrator.js";
import { SCENARIOS } from "../js/scenarios.js";

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log("ok -", name); };
const ta = async (name, fn) => { await fn(); passed++; console.log("ok -", name); };

// Intake
const valid = intakeAgent(SCENARIOS.valid.text);
t("intake parses title/target/class/steps", () => {
  assert.match(valid.title, /IDOR/);
  assert.equal(valid.vulnClass, "IDOR");
  assert.ok(valid.steps.length >= 4, `steps=${valid.steps.length}`);
  assert.ok(valid.target.includes("example.com"));
  assert.ok(valid.impact.length > 20);
  assert.ok(valid.evidence.length > 0);
});
t("intake flags weak report as incomplete", () => {
  const weak = intakeAgent(SCENARIOS.weak.text);
  assert.ok(weak.missing.length >= 3, JSON.stringify(weak.missing));
  assert.equal(weak.claimedSeverity, "critical");
});

// Duplicate
t("duplicate agent catches near-copy of corpus report", () => {
  const dup = duplicateAgent(intakeAgent(SCENARIOS.duplicate.text));
  assert.equal(dup.matches[0].id, "RPT-1042");
  assert.ok(dup.topSimilarity >= 0.32, `sim=${dup.topSimilarity}`);
  assert.notEqual(dup.verdict, "likely-unique");
});
t("duplicate agent rates unrelated report as unique-ish", () => {
  const other = intakeAgent("Title: Race condition in coupon redemption\nSteps:\n1. Send two parallel requests\n2. Coupon applies twice\nImpact: Discount applied twice per coupon.");
  const dup = duplicateAgent(other);
  assert.ok(dup.topSimilarity < 0.32, `sim=${dup.topSimilarity}`);
});
t("tokenize drops stopwords and punctuation", () => {
  assert.deepEqual(tokenize("The user, and the admin!"), ["admin"]);
});

// Severity (CVSS reference values)
t("cvss: network/no-priv/no-ui full impact = 9.8", () => {
  assert.equal(cvssBaseScore({ AV: "N", AC: "L", PR: "N", UI: "N", S: "U", C: "H", I: "H", A: "H" }), 9.8);
});
t("cvss: no impact = 0", () => {
  assert.equal(cvssBaseScore({ AV: "N", AC: "L", PR: "N", UI: "N", S: "U", C: "N", I: "N", A: "N" }), 0);
});
t("severity: IDOR lands in medium/high band with vector string", () => {
  const sev = severityAgent(valid, SCENARIOS.valid.text);
  assert.ok(sev.score >= 4 && sev.score <= 8.5, `score=${sev.score}`);
  assert.match(sev.vectorString, /^CVSS:3\.1\//);
  assert.equal(band(sev.score), sev.band);
});
t("severity: unauthenticated keyword drops PR to none", () => {
  const r = intakeAgent("Title: IDOR unauthenticated\nSteps:\n1. Open /api/receipts/1 without logging in\n2. See other customer data\nImpact: anyone can read receipts");
  const sev = severityAgent(r, "unauthenticated, anyone");
  assert.equal(sev.vector.PR, "N");
});

// Verifier gate
t("gate passes a complete report", () => {
  const dup = duplicateAgent(valid);
  const sev = severityAgent(valid, SCENARIOS.valid.text);
  const v = verifierAgent(valid, dup, sev, SCENARIOS.valid.text);
  assert.notEqual(v.gate, "BLOCK", JSON.stringify(v.checks));
});
t("gate blocks the weak hype report", () => {
  const weak = intakeAgent(SCENARIOS.weak.text);
  const v = verifierAgent(weak, duplicateAgent(weak), severityAgent(weak, SCENARIOS.weak.text), SCENARIOS.weak.text);
  assert.equal(v.gate, "BLOCK");
  assert.ok(v.hardFails >= 2);
});

// Orchestrator end-to-end
await ta("orchestrator runs all 5 agents with trace + draft", async () => {
  const state = await runSwarm(SCENARIOS.valid.text);
  assert.equal(state.trace.filter((e) => e.phase === "done").length, 5);
  assert.match(state.draft.markdown, /Steps to reproduce/);
  assert.match(state.draft.markdown, /CVSS:3\.1/);
});
await ta("orchestrator fallback survives garbage input", async () => {
  const state = await runSwarm("bug");
  assert.equal(state.verifier.gate, "BLOCK");
  assert.ok(state.draft.markdown.length > 50);
});

console.log(`\n${passed} tests passed`);
