// Orchestrator — runs the five agents as a pipeline over shared state,
// with a full trace (input summary, decision, duration) and fallbacks.
import { intakeAgent } from "./agents/intake.js";
import { duplicateAgent } from "./agents/duplicate.js";
import { severityAgent } from "./agents/severity.js";
import { verifierAgent } from "./agents/verifier.js";
import { reporterAgent } from "./agents/reporter.js";

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const AGENTS = [
  { id: "intake", name: "Intake Agent", role: "Parses free-form text into structured report state" },
  { id: "duplicate", name: "Duplicate Agent", role: "TF-IDF cosine similarity vs prior reports" },
  { id: "severity", name: "Severity Agent", role: "Infers CVSS v3.1 vector and base score" },
  { id: "verifier", name: "Verifier Agent", role: "Guardrail checks and submit gate" },
  { id: "reporter", name: "Reporter Agent", role: "Assembles the submittable markdown report" },
];

export async function runSwarm(rawText, hints = {}, onEvent = () => {}, pacingMs = 0) {
  const state = { rawText, hints };
  const trace = [];
  const emit = (e) => { trace.push(e); onEvent(e, state); };

  async function step(id, fn, summarize) {
    emit({ agent: id, phase: "start", at: new Date().toISOString() });
    if (pacingMs) await sleep(pacingMs);
    const t0 = now();
    try {
      const out = fn();
      const ms = Math.max(1, Math.round(now() - t0));
      emit({ agent: id, phase: "done", ms, decision: summarize(out) });
      return out;
    } catch (err) {
      emit({ agent: id, phase: "error", ms: Math.max(1, Math.round(now() - t0)), decision: `failed: ${err.message}` });
      throw err;
    }
  }

  state.report = await step("intake", () => {
    let r = intakeAgent(rawText, hints);
    if (r.missing.length >= 4) {
      // Fallback retry: treat the whole text as summary+impact so downstream
      // agents still have something to reason about, and flag it in trace.
      r = intakeAgent(`Title: ${r.title}\nImpact: ${rawText}`, hints);
      r.fallbackUsed = true;
    }
    return r;
  }, (r) => `${r.vulnClass}, completeness ${r.completeness}%${r.fallbackUsed ? " (fallback parse)" : ""}, missing: ${r.missing.join(", ") || "none"}`);

  state.duplicate = await step("duplicate", () => duplicateAgent(state.report),
    (d) => `${d.verdict}, top ${(d.topSimilarity * 100).toFixed(0)}% vs ${d.matches[0]?.id || "none"}`);

  state.severity = await step("severity", () => severityAgent(state.report, rawText),
    (s) => `${s.band} ${s.score.toFixed(1)} (${s.vectorString})`);

  state.verifier = await step("verifier", () => verifierAgent(state.report, state.duplicate, state.severity, rawText),
    (v) => `gate ${v.gate}, readiness ${v.readiness}%, ${v.hardFails} hard fail(s)`);

  state.draft = await step("reporter",
    () => reporterAgent(state.report, state.duplicate, state.severity, state.verifier),
    (d) => `markdown draft, ${d.markdown.split(/\s+/).length} words`);

  state.trace = trace;
  state.finishedAt = new Date().toISOString();
  return state;
}
