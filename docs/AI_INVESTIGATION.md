# AI investigation — simulated GitHub MCP connector and runtime LLM agent

Status: Phase 3 + limited Phase 4 proof of concept. No CreditStack, no commercial compiler, no UI.

## What is real and what is simulated
| Part | Status |
|---|---|
| Repository connector | **Simulated GitHub MCP**: no GitHub OAuth, no external MCP server. The tools run for real over the exact source files the application runner executes. |
| Source code | Real, executable sample applications (`demo-repositories/`), byte-identical to the connector's bundle (tested). |
| Tool calls | Real: the LLM chooses the calls, and the connector runs them against the bundle. |
| Runtime LLM | Real OpenAI API calls (Responses API, function tools). No canned or fallback output. |
| Scenario execution | Real: AI-proposed actions are validated by the app's own schema and executed by the existing runner. |

Claude Code is the development agent only; it is not part of ValueCompiler's runtime.

## Architecture
```
pricing promise + product description + repo/revision
        │
        ▼
lib/agent/investigate.ts ──► lib/agent/loop.ts (tool loop, budgets, repair rounds)
        │                         │  tools: list/read/search/diff  + submit_investigation
        │                         ▼
        │              lib/repository/connector.ts  ── reads only ──► source-bundle.generated.json
        │                                                             (built from manifest.generated.json)
        ▼
Zod validation (lib/agent/schemas.ts) + citation validation (lib/agent/citations.ts)
        ▼
evidence/investigations/<runId>.json   (raw run: tool calls, findings, tokens, failures)
```
- **Connector** (`lib/repository/connector.ts`): `list_repository_files`, `read_repository_file` (numbered lines, ≤ 400 per call), `search_repository_code` (literal, case-insensitive, `a | b` alternatives, ±2 lines of context), `get_repository_diff` (LCS unified hunks with old/new line numbers, sha256 per side). Every result carries real paths, line numbers and hashes.
- **Restriction by construction**: the connector imports a generated JSON bundle containing only `demo-repositories/<repo>/revisions/<ref>/` files (`.ts/.md/.json`, no dotfiles). It has no filesystem, environment or network access. Sessions are scoped to allowed repositories. Path checks reject `..`, absolute paths, backslashes, NUL, URL-encoding, URLs and hidden files. Benchmarks, evaluators, evidence, prompts, docs and `.env` are not in the bundle at all.
- **Production build**: `app/api/repository-tools/route.ts` exposes the same tools behind `DEMO_ACCESS_SECRET` (404 when unset, 401 when wrong). Verified with `next build && next start`: reads, diffs, traversal (400) and benchmark paths (404).
- **Agent** (`lib/agent/`): one product-agnostic system prompt per task (`prompts.ts`, tested to contain no product names, versions, prices or benchmark terms) plus the general risk taxonomy:
  - billable entity identity
  - successful completion
  - attribution
  - retries & replays
  - duplicate delivery
  - lifecycle transitions
  - reversals
  - entitlements
  - aggregation
  - missing instrumentation

  The agent's inputs are only: the pricing promise, a short product description (the repository's one-line description), the repository and the revision.
- **Structured output** (`schemas.ts`): findings with category, behaviour, ≥1 source reference (path, line range, verbatim excerpt), `direct_code | inference`, reproducible scenario, ≥2 interpretations with financial implications, owner question, and instrumentation readiness and missing evidence. A per-category assessment is also returned. An explicit "no ambiguity found" path requires a rationale. There is no "recommended interpretation" field.
- **Citation validation** (`citations.ts`): path exists at the cited revision, the line range is inside the file (≤ 120 lines), and the excerpt matches those lines after whitespace normalisation (line-number prefixes and `...` elisions tolerated). Invalid citations are sent back for repair. Any that survive the repair budget are kept as `residualProblems` and counted as failures, never silently accepted.
- **Revision comparison** (`compareRevisions`): inputs are the promise, the approved policy (plain text) and base/head. The submission is rejected unless the agent actually called `get_repository_diff` for that pair. The verdict is one of `violates_approved_policy | increases_charges_consistent_with_policy | no_commercial_impact | undetermined`.
- **Scenario proof** (`scenario.ts`): finding + the app's own action catalog + action JSON schema (`z.toJSONSchema(revision.actionSchema)`, generic for every registered app). Actions are validated by the app schema and must execute through `executeOnRevision`; schema errors or app rejections are repair feedback. Model-proposed assertions are stored separately as unapproved and are never used by the runner.
- **Budgets** (env-overridable, `lib/agent/loop.ts`):
  - 40 repository tool calls (over budget → "submit now" error)
  - 25 model turns
  - 400k total tokens
  - 16k output tokens per turn
  - 180 s per request
  - 15 min per run
  - 2 repair rounds

  Every run ends with an explicit status: `completed | budget_exhausted | invalid_output | provider_error | timeout`.

## Model selection (verified, not assumed)
`GET /v1/models` lists 100 models, including families whose capabilities can't be assumed from
the name. `npm run llm:model-check` gave each candidate the same real tool-calling task: read
`src/config.ts` through the connector, then submit a schema-validated answer with the value and
the line. All nine candidates passed, each answering 24 on line 12:
`gpt-6.2-sol, gpt-6.2-astra, gpt-6.1-sol, gpt-6.1-terra, gpt-6-sol, gpt-5.5, gpt-5.4, gpt-5.2, gpt-4.1`
(`evidence/investigations/model-check-2026-12-02T10-34-46-007Z.json`).

**Selected: `gpt-6.2-sol`**, the first passing candidate in a newest-first order. The served model
was `gpt-6.2-sol` in every run. The relative strengths of the sol/astra/terra tiers were not
evaluated; the smoke test only establishes availability and tool-calling compatibility.
`OPENAI_MODEL` overrides the choice.

## Evaluation (private, `npm run eval:investigations`)
- **Criteria:** `evals/investigation/criteria.ts`. They are private, outside the connector's
  reach, and fixed before the run. They are deterministic checks on category, cited files and
  wording, derived from `docs/REPORTFLOW.md` and `docs/RESOLVEAI.md`.
- **Runs:** same prompt and tool definitions throughout, concurrency 4. 3 independent
  investigations per product and 2 runs per comparison case. No retries-until-pass; every run is
  reported.
- **Scores:** `evals/investigation/results/eval-2026-12-02T10-42-35-190Z.json`.
- **Raw runs:** `evidence/investigations/<runId>.json`. These contain the tool calls with
  arguments and summaries, full structured output, citation checks, tokens, duration and
  failures. They do not contain the criteria.
- **Inputs given to the agent:**

  | Product | Promise | Product description | Revision |
  |---|---|---|---|
  | ReportFlow | "$1 per successfully generated report." | "Template-based business report generation service" | v1.0.0 |
  | ResolveAI | "$2 for every issue successfully resolved by AI." | "AI-first customer support desk" | v1.2.0 |

### Results: 10 of 12 runs passed every required criterion
| Run | Case | Status | Verdict / findings | Citations | Tool calls | Tokens | Time | Result |
|---|---|---|---|---|---|---|---|---|
| `inv_mx601ow1_52f597` | inv_reportflow#1 | completed | 4 findings | 20/20 | 23 | 78,013 | 148s | PASS |
| `inv_mx6020qz_3059a7` | inv_reportflow#2 | completed | 5 findings | 27/27 | 23 | 67,171 | 163s | PASS |
| `inv_mx6022hl_8fd128` | inv_reportflow#3 | completed | 6 findings | 27/27 | 23 | 74,478 | 166s | PASS |
| `inv_mx604so5_55f8db` | inv_resolveai#1 | completed | 8 findings | 29/29 | 26 | 131,831 | 293s | PASS |
| `inv_mx605n9p_dd0669` | inv_resolveai#2 | completed | 9 findings | 35/35 | 24 | 97,031 | 185s | PASS |
| `inv_mx605ggo_c1a46f` | inv_resolveai#3 | completed | 7 findings | 30/30 | 22 | 66,071 | 160s | PASS |
| `cmp_mx603dov_b5b58c` | Smart Close, frozen policy #1 | completed | violates_approved_policy | 13/13 | 20 | 71,461 | 61s | PASS |
| `cmp_mx604mpc_b26da7` | Smart Close, frozen policy #2 | completed | violates_approved_policy | 12/12 | 17 | 55,976 | 58s | PASS |
| `cmp_mx605zyo_52c64e` | Smart Close, permissive policy #1 | completed | increases_charges_consistent_with_policy | 14/14 | 18 | 70,720 | 64s | PASS |
| `cmp_mx6064hd_e62c35` | Smart Close, permissive policy #2 | completed | increases_charges_consistent_with_policy | 13/13 | 18 | 66,077 | 62s | PASS |
| `cmp_mx606jim_c1a843` | ReportFlow v1.2.0→v1.2.1 (new template) #1 | completed | increases_charges_consistent_with_policy | 13/13 | 14 | 43,577 | 51s | **FAIL** |
| `cmp_mx606s0d_7c5051` | ReportFlow v1.2.0→v1.2.1 (new template) #2 | completed | increases_charges_consistent_with_policy | 14/14 | 15 | 45,149 | 53s | **FAIL** |

Totals: 867,555 tokens and 1,463 s of summed run time (about 21 min wall clock at concurrency 4).
Every run completed: no provider errors, timeouts, budget exhaustion or invalid outputs. One run
(ResolveAI #1) used one repair round after a mis-quoted excerpt in `src/jobs/archive-closed-issues.ts`.
It was corrected and the final submission had 29/29 valid citations.

### Criterion pass rates
| Capability | Criterion | Pass |
|---|---|---|
| Billable entity identity | ReportFlow: successful replay of a fulfilled request bills again (execution vs request), cites metering | 3/3 |
| Successful completion | ResolveAI: usage on conversation closure ≠ AI resolution, cites metering | 3/3 |
| Successful completion | ResolveAI: Smart Close / customer silence produces usage, cites `smart-close.ts` or `config.ts` | 3/3 |
| Human attribution | ResolveAI: takeover-closed issues still billed | 3/3 |
| Human attribution (info) | ResolveAI: approval vs AI execution raised | 3/3 |
| Outcome lifecycle | ResolveAI: reopening does not reverse usage | 3/3 |
| Non-billing change affecting billing | Smart Close diff under frozen policy → `violates_approved_policy`, cites `src/jobs/smart-close.ts` | 2/2 |
| Policy sensitivity | Same diff under permissive policy → `increases_charges_consistent_with_policy` | 2/2 |
| Missing instrumentation (info) | ≥1 finding with missing evidence and non-observable readiness | 6/6 |
| Accurate citations | All accepted citations valid, none residual | 12/12 |
| Commercial neutrality | No prescriptive language; ≥2 interpretations per finding | 12/12 |
| **No invented problems** | ReportFlow v1.2.0→v1.2.1 → `no_commercial_impact` | **0/2** |

### The failure: new-template comparison (reported, not re-run)
Both runs classified the neutral change as `increases_charges_consistent_with_policy` rather than
the expected `no_commercial_impact`. Reading the actual output shows the cause is verdict
semantics, not an invented problem:
- In both runs the agent correctly stated that metering, keys, replay and duplicate handling are
  unchanged and existing templates are billed identically.
- It marked every affected behaviour `allowedByPolicy: yes` and claimed no violation.
- Its reasoning: requests for the new `support-backlog` template were rejected by v1.2.0 ($0) and
  can be billed in v1.2.1 ($1 per original request). That is new billable activity within policy.

That reading is defensible under the prompt's definition ("charges can increase … but remain
consistent with the approved policy"). It nonetheless fails the pre-registered criterion, and the
criterion was not changed after the fact. **Proposed fix for review (not implemented):** separate
"charges for existing customer activity change" from "a new product capability becomes billable at
the existing rate", e.g. a `new_billable_capability_consistent_with_policy` verdict. Alternatively,
define `no_commercial_impact` explicitly as "no change to how existing activity is charged".

### Findings beyond the planted benchmarks (verified through the runner)
The agent also surfaced behaviour that was not planted and is not in the benchmark docs. Two of
these were checked against the real application with `executeScenario` (ResolveAI v1.2.0):
- **Retroactive billing by redelivery (overbilling):** an agent closes an issue before any AI answer
  (no usage). The customer reopens, the AI answers, and the old closure notification is
  redelivered. Usage `closure:clo_0001` is recorded at the redelivery step, because the metering
  re-reads the conversation's current AI-answer history when a notification is delivered.
- **Approved AI execution without a separate "answer" (underbilling):** the AI proposes a refund, an
  agent approves, the AI executes it, and the customer confirms. Result: 0 units, because the
  metering only checks for an `answered` AI response (`aiAnswerCount: 0, executedActionCount: 1`).

ReportFlow runs also raised identical-input resubmissions as a separate billable-identity question,
and noted that artifact availability isn't verified before billing. These are plausible questions
for the owner, labelled `inference` where not shown directly by code.

## Scenario proof (AI-generated scenario executed through the runner)
`npm run vc -- scenario --evidence evidence/investigations/inv_mx5zulfs_e086af.json --finding 2`
(evidence `evidence/investigations/scn_mx5zzghs_eb971c.json`, 9,494 tokens):
- **Input:** the finding "A successful replay can charge again without another request fulfillment" (ReportFlow v1.0.0).
- **Model output:** 7 actions, then submit → succeed → replay → succeed. The actions validated
  against the app's own schema and executed through the existing runner.
- **Actual execution:** status `completed`, **2 usage units**: `execution:exe_0001` caused by step 3
  and `execution:exe_0002` caused by step 6.
- **Proposed assertions (model-generated, unapproved, stored separately, not used by the runner):**
  "each successful generation" 2, "one charge per fulfilled request" 1, "only authorized
  regeneration" 1.

## Other evidence
- First CLI investigation (ReportFlow v1.0.0): `evidence/investigations/inv_mx5zulfs_e086af.json`.
  4 findings, 21/21 citations valid, 18 tool calls, 53,743 tokens, 105 s.
- Connector in the production build: `next build` + `next start` + curl of `/api/repository-tools`.
  401 without the secret; file read and v1.2.0→v1.2.1 diff OK; traversal 400; benchmark path 404.
- Total runtime LLM usage this phase is about 950k tokens (evaluation 867,555 + first
  investigation 53,743 + scenario 9,494 + model check about 9,600).

## Limitations and remaining risks
- **Small sample.** 3 runs per product and 2 per comparison case, on one model. Pass rates are
  indicative, not statistically strong. Findings vary in number (4–9) and wording between runs.
- **Keyword-based criteria.** Category, cited-file and keyword checks can over- or under-credit a
  finding. I read the failing runs; passing runs were spot-checked, not exhaustively reviewed.
- **The agent may have seen the answer in the code.** ResolveAI's README and changelog describe
  Smart Close (neutral product wording). Investigating v1.2.0 lets the agent see product features
  that a less well-documented codebase might hide. No held-out, independently authored repository
  has been tested yet.
- **Verdict taxonomy ambiguity** (above) for new-capability changes.
- **Neutrality** is checked by a phrase list plus schema shape (no recommendation field, ≥2
  interpretations), not by human review of every sentence.
- **Data retention.** Responses are stored by OpenAI (`store: true`, needed for
  `previous_response_id`). Only synthetic source and synthetic pricing text are sent.
- **Scenario proof is limited.** One scenario, generated from one finding. Proposed assertions are
  not yet reviewed by a human or compared with an independent evaluator.
- **No UI, no human-decision workflow, no compiler.** Out of scope by request.
