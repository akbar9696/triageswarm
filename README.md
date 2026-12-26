# TriageSwarm — Bug Bounty Agent Swarm

Five cooperating agents triage a bug bounty report end-to-end in the browser:
intake parsing, duplicate detection, CVSS severity inference, guardrail
gating, and a submittable markdown draft. No API key, no backend, no data
leaves the browser. Built for the Zyrelyx Global AI Hackathon (Dec 2026).

**Live demo:** https://akbar9696.github.io/triageswarm/ — try the one-click
scenarios, or deep-link `?demo=valid`, `?demo=duplicate`, `?demo=weak`.

## Why

Bug bounty triage is where good reports die: duplicates get closed, inflated
severity claims burn credibility, and reports without reproducible steps or
evidence are rejected unread. TriageSwarm runs the checks a senior triager
runs, before you hit submit, and shows its reasoning at every step.

## Architecture

```
                ┌──────────────────────────────────────────────┐
  raw report ──▶│ Orchestrator (shared state + trace + pacing) │
                └──────┬───────────────────────────────────────┘
                       ▼
  1. Intake Agent      free text → {title, target, class, steps,
                       impact, evidence, claimed severity, missing[]}
                       │  fallback re-parse if input is very sparse
                       ▼
  2. Duplicate Agent   TF-IDF vectors + cosine similarity vs embedded
                       corpus of prior reports → verdict + top matches
                       ▼
  3. Severity Agent    class + keyword evidence → inferred CVSS v3.1
                       vector → base score, band, explained reasons
                       ▼
  4. Verifier Agent    guardrail checks (steps, evidence, impact,
                       duplicate, hype, severity overclaim)
                       → gate: PASS / WARN / BLOCK
                       ▼
  5. Reporter Agent    clean markdown report with triage notes,
                       ready to copy into any bounty platform
```

Each agent is a pure, deterministic ES module (`js/agents/*.js`) with no
network calls. The orchestrator (`js/orchestrator.js`) runs them as a
pipeline over shared state, records a trace event per agent (start, decision,
duration), and applies a fallback parse when the input is too sparse for the
downstream agents. The same modules run unchanged in Node for unit tests.

## Run it

Any static file server works:

```bash
npx serve .        # or: python3 -m http.server 8000
```

Then open the page and click a demo scenario. (ES modules require http(s),
not `file://`.)

## Tests

```bash
node tests/run-tests.mjs
```

13 tests cover intake parsing, duplicate detection (near-copy vs unrelated),
CVSS reference values (e.g. AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H = 9.8),
keyword-driven vector adjustment, the PASS/BLOCK gate, and full-pipeline
runs including garbage input.

## Design choices

- **Deterministic over LLM calls.** Judges and users can run it with no key,
  results are reproducible, and every score is explainable. The agent
  boundaries are where an LLM could later be swapped in (e.g. semantic
  duplicate matching) without changing the pipeline contract.
- **Explainability.** The severity agent lists why each vector element was
  chosen; the verifier names the exact fix for every failed check.
- **Privacy.** Reports often contain unreleased vulnerability details, so
  everything runs client-side. History is kept only in `localStorage`.

## Honest limitations

- The duplicate corpus is a small set of 12 synthetic example reports written
  for this project, not a real program's history. Similarity is lexical
  (TF-IDF), so paraphrased duplicates can score lower than they should.
- CVSS vectors are inferred from class + keywords; they are a starting point
  for a human triager, not ground truth.
- It assists triage. It does not verify that a vulnerability is real — only
  reproduction does that.

## Third-party disclosure

No third-party libraries, fonts, or APIs. Vanilla HTML/CSS/JS, built during
the hackathon window. CVSS v3.1 scoring follows the FIRST.org specification.
Demo reports and the corpus are synthetic examples authored for this project.

## License

MIT — see `LICENSE`.
