# Commercial compiler and end-to-end reconciliation (Phase 5)

One workflow for all three applications:

```
select app + revision → pricing promise → investigate (real LLM, simulated GitHub MCP)
→ owner decisions (plain English) → compile policy (real LLM) → validate + explicit approval (signed)
→ AI-generated acceptance tests (real LLM; schema-validated; dry-run through the app)
→ execute the real application (runner never sees the policy) → independent expectation
→ application-level verdict (immediate) → Stripe sandbox (app-emitted usage only)
→ bounded polling → three-layer reconciliation → reuse the policy + suite on another revision
```

| Module | Responsibility |
|---|---|
| `lib/compiler/policy.ts` | Versioned Zod policy, per-dimension provenance, canonical hash |
| `lib/compiler/capabilities.ts` | Supported vocabulary per app, verifiability check |
| `lib/compiler/compile.ts` | LLM policy proposal, provenance validation, approval, signing |
| `lib/compiler/evaluator/` | Independent deterministic expectation (units and integer-cent charges) |
| `lib/compiler/tests-gen.ts` | LLM acceptance-test generation (actions only, no expected values) |
| `lib/compiler/run.ts` | Application-level execution and verdict, per-step discrepancy attribution |
| `lib/compiler/billing.ts` | Stripe submission (signed receipt), bounded status check, three-layer reconciliation |
| `lib/compiler/regress.ts` | Policy and suite reuse across revisions, change classification, source diff |
| `lib/compiler/signing.ts` | HMAC signing of client-held state (`RUN_SIGNING_SECRET`) |
| `app/api/*` | Frontend-ready routes; see "Asynchronous interfaces" |
| `scripts/e2e.ts` | Development harness for the complete workflow |

## Policy representation
`CommercialPolicy` (schema version 1) records:
- the promise, repository and revision, and the investigation run (fresh or recorded);
- the verbatim owner decisions (approved or deferred), with how each was applied;
- a billable-entity sentence;
- the rules, the supporting findings with their validated source references, and unresolved items;
- verifiability, status (`draft | approved`), version, hash and `approvedAt`.

Every rule dimension is `{ value, provenance }`, where provenance is one of:
- `"promise"`: only allowed for prices and plan amounts written in the promise;
- `"decision:<n>"`: an approved owner decision that lists this dimension as supported;
- `"unresolved"`: the value is `"undecided"`.

`validatePolicyProvenance` enforces this mechanically:
- A commercial dimension cannot be filled from the promise, a default or the model's judgement.
- An unsupported decision cannot set any dimension and must create an `unsupported_semantics` item.
- Deferred decisions set nothing and create a `deferred` item.

Approval (`approvePolicy`) re-validates, hashes the content and signs it. Only an approved,
unmodified, signed policy executes.

### Supported semantics
| App | Dimension | Values |
|---|---|---|
| ReportFlow | `billableUnit` | `original_successful_request`, `successful_execution` |
| | `duplicateNotifications` | `not_billable` |
| | `unitPriceCents` | |
| ResolveAI | `billableUnit` | `issue`, `resolution_episode` |
| | eligibility | `confirmedAutonomous`, `approvedAIExecution`, `assumedResolutionAfterSilence` + `silenceHours`, `humanTakeover`, `agentClosedAfterAIAnswer` |
| | lifecycle | `reopenWithinWindowVoids` + `verificationWindowHours` |
| | `eligibilityTime` | `event_time`, `delivery_time` |
| | other | `duplicateClosures: not_billable`, `unitPriceCents` |
| CreditStack | `creditUnit` | `successful_page`, `processing_attempt` |
| | attempt flags | `failedAttemptsConsume`, `automaticRetriesConsume` |
| | plan | `fixedFeeCents`, `includedUnitsPerPeriod`, `overageUnitCents` (monthly) |

Combinations of these dimensions are supported.

**Not supported**, and reported as `unsupported_semantics` rather than approximated:
- subjective outcome quality (for example "usable" output or customer satisfaction);
- per-document or per-file credits, content de-duplication, other tier shapes;
- refunds, credits, rollovers, top-ups, cross-period adjustments;
- anything outside the vocabulary.

A policy whose dimensions need domain events that a revision does not expose is `not_verifiable`.

## Independent expected-value evaluator
`evaluate(rules, actions, domainEvidence)` returns units, attribution of units to the causing step,
charge components in integer cents (fixed fee, included units, overage units, usage, total), an
explanation, and `determinate`.

**What it reads:**
- the approved policy;
- the scenario's structured actions;
- for CreditStack, the runner's non-billing processing facts (one event per attempt: page, trigger,
  status). Automatic retries only exist through execution.

**What it never reads:** usage records, the credit or usage ledger, Stripe results, or any
LLM-proposed amount.

**When the result is not determinate:**
- **Undecided dimensions:** evaluated under every supported value. If the result changes, the
  expectation is not determinate and names the deciding dimensions. An undecided price, silence
  threshold or window is also non-determinate when it is needed.
- **Open verification window:** if a resolution's window is still open at the end of the
  scenario, the result is inconclusive.
- **Multiple billing periods:** CreditStack scenarios spanning more than one period are
  inconclusive.

**Validation against the private benchmarks** (`tests/compiler/evaluator-vs-benchmarks.test.ts`,
73 tests): all hand-entered tables are reproduced exactly:
- ReportFlow: 6 scenarios × 2 policies;
- ResolveAI: 7 scenarios plus d1/d2 × 4 policies;
- CreditStack: c1–c8 × 2 policies × 3 revisions, plus the paired regression.

The benchmark fixtures stay in `tests/` and are never given to the agent or the test generator.

## AI-generated acceptance tests
**Model input:**
- the approved policy (plain-English rendering) and the findings;
- the revision's action catalog and its action JSON schema (`z.toJSONSchema(actionSchema)`);
- optional plain-English scenario requests from the owner.

**Model output:** 4–10 scenarios, each with `{id, title, plainEnglish, purpose, relatedFinding,
addressesRequest, actions}`. No expected values.

**Validation before acceptance:**
- every action is checked against the app's schema;
- every scenario is dry-run through the real application;
- every owner request must be addressed;
- failures go back to the model for repair.

Every scenario is labelled `origin: ai_generated`. Only JSON actions are executed, never code.
Benchmark fixtures are never retrieved.

## Outcomes
**Application level** (immediate):
- `passed`;
- `application_overbilling`, `application_underbilling`;
- `incorrect_consumption_no_monetary_discrepancy`: units differ, money equal;
- `inconclusive`, `unsupported_policy`, `scenario_unsupported_on_revision`.

Each comes with per-step discrepancies (step, action, expected units, application units).

**Final** (three layers: expectation vs application usage vs Stripe):
- the same application outcomes;
- `billing_provider_discrepancy`: Stripe's quantity differs from the application's, or Stripe's
  amount differs from the approved price applied to the application's quantity (configuration);
- `pending_stripe_verification`;
- `inconclusive`: Stripe errors, or no metered line where zero was expected.

An identical amount alone never passes. CreditStack tier lines are summed per price, and the fixed
fee line, billed in advance for the next period, is judged separately against the approved fee.
Zero is "confirmed" only when the preview shows a zero metered line after no events were
submitted. Missing data is never treated as zero.

## Asynchronous interfaces (frontend-ready, stateless)
| Route | Input | Output |
|---|---|---|
| `POST /api/analyze` | repo, revision, promise, mode | investigation run |
| `POST /api/compile` | promise, findings, decisions | draft policy + validation problems |
| `POST /api/policy/approve` | draft | **signed** approved policy |
| `POST /api/tests` | signed policy, findings, revision, requests | AI-generated scenarios |
| `POST /api/run` | signed policy, revision, scenarios, `submitToStripe` | app-level results immediately; **signed receipts** |
| `POST /api/billing-status` | signed receipt | one bounded Stripe check (`pending`, `settled` or `inconclusive`); poll |
| `POST /api/reconcile` | signed receipt | the server re-checks Stripe itself, then reconciles |
| `POST /api/regress` | signed policy, scenarios, base, head | regression rows + source changes |

**Security model:**
- Every route requires `x-demo-access` (404 when `DEMO_ACCESS_SECRET` is unset).
- Inputs are Zod-validated.
- Signed state is verified before use, so forged receipts or edited policies get a 400 and a client
  cannot inject Stripe customer ids or expectations.
- Nothing depends on function memory or a writable filesystem; credentials stay server-side.

## End-to-end evidence (actual runs, 2026-12-02)

> **Blocker:** the OpenAI account ran out of credits during this phase (`429 You have no credits
> remaining`). Runs that needed the model after that point failed explicitly; nothing was
> substituted. Outstanding items are listed below.

### ReportFlow: complete (live LLM, then a labelled replay after a harness fix)
1. **Live run `e2e_reportflow_mx61wrbm_7352`** (`evidence/e2e/e2e_reportflow_mx61wrbm_7352.json`):
   - **Fresh quick investigation** `inv_mx61yi0k_e47bd8`: 3 findings (replay adds a unit; identical
     submissions; unverified PDF), 14/14 citations valid, 48,850 tokens, 81 s.
   - **Compiled policies** (real LLM): `once_per_request` (billableUnit = original_successful_request
     [decision:1]) and `per_successful_execution`, about 2.6k tokens and 6–7 s each. The compiler
     listed findings the owner did not address as `not_addressed` rather than deciding them.
   - **AI-generated suite**: 8 scenarios (8,244 tokens, 31 s; one repair round after the app
     rejected missing template parameters). It covers normal, replay, failure → replay, duplicate
     notification, lost-response resubmission, independent identical requests, a still-running
     execution, and a failure notice redelivered.
   - **Application level:** under once-per-request, `success_then_replay` was **overbilling** (step 6
     `complete_execution`: expected 0, app 1); everything else passed. Under per-execution, all 8
     passed. Regression v1.0.0 → v1.2.0: the replay case **resolved**; the diff shows only
     `src/billing/usage-metering.ts` (+ changelog and version) changed.
   - **Stripe:** the once-per-request cases reconciled (7 passed, 1 overbilling at $2.00 vs $1.00).
     **All 6 billable per-execution cases came back `billing_provider_discrepancy`** with Stripe at 0
     units. Cause: a harness bug. Meter-event identifiers did not include the policy, so the same
     scenario under the second policy reused the first policy's identifiers and Stripe rejected them
     as duplicates. Reconciliation correctly refused to pass these.
2. **Fix:** identifiers now include the isolated customer and the policy hash. Reconciliation now
   reports rejected meter events in its explanation.
3. **Replay `e2e_reportflow_mx62735f_1133`**, labelled `replay_of_recorded_llm_outputs`: the same
   recorded investigation, compiled drafts (re-approved) and AI-generated suite, with no LLM calls.
   The application, Stripe and reconciliation stages ran fresh.

   | Policy | Outcome | Notes |
   |---|---|---|
   | per-execution | 8/8 passed | including the replay at 2 units / $2.00 |
   | once-per-request | 7 passed + 1 `application_overbilling` | replay: expected $1.00; app and Stripe both 2 units / $2.00 |

   Stripe equalled the application in all 16 cases, and all zero-unit cases were confirmed zero by
   the preview. Total 60 s.
4. A second live attempt `inv_mx623lu5_d015d7` (fresh quick investigation, 16/16 citations, 51,189
   tokens) completed, but compilation then failed on the exhausted credits. No e2e evidence file was
   written for it.

### ResolveAI: live run, all outcomes honestly inconclusive (`e2e_resolveai_mx621q98_8e8b`)
- **Investigation:** recorded run `inv_mx605n9p_dd0669` (labelled recorded, 9 findings).
- **Compiled policies** (real LLM; restrictive 4,430 tokens / 22 s, permissive 4,308 tokens /
  22 s). The compiler **refused to encode several decisions** and marked them `unsupported_semantics`:
  - restrictive: "approved execution AND customer confirmed", and "reopen by the customer";
  - permissive: the AI-work prerequisite across takeover and agent closure.

  It left those dimensions `undecided` instead of guessing.
- **AI-generated suite:** 10 scenarios (5,842 tokens, 41 s). They include Smart Close silence
  (`silence_after_answer`) and the agent-discovered behaviour (`replay_before_new_closure`: agent
  closes before any AI answer → reopen → AI answers → old notification redelivered).
- **Results:**
  - The evaluator is **inconclusive for every scenario**, because the outcome depends on undecided
    dimensions.
  - The regression v1.1.0 → v1.2.0 is therefore inconclusive too. The source diff is reported:
    Smart Close added, billing unchanged.
  - Stripe: 30 cases, all settled, and **Stripe equalled the application in every case** (for
    example 1/1 $2.00, 2/2 $4.00, 0/0 confirmed zero). Final outcome `inconclusive`, not passed.
- **Root cause:** the vocabulary wording, not the model. `approvedAIExecution` did not say it
  applies to confirmed resolutions, and the reopen flag did not say only customers can reopen.
- **Fixed after the run** (deterministic code only):
  - every ResolveAI dimension now states exactly which resolution paths it qualifies;
  - a "no prior AI work never qualifies" rule was added to the vocabulary, and the runtime evaluator
    was aligned (takeover only qualifies after AI work).

  The evaluator still reproduces every benchmark table. **Re-compiling needs the LLM and is
  outstanding.**

### CreditStack: deterministic stages verified; LLM stages outstanding
- **Fresh quick investigation** `inv_mx623nhs_149983` completed: 3 findings (a successful document
  can consume hundreds of credits; permanent failures consume credits; automatic retries add
  credits without a new request), 17/17 citations valid, 54,130 tokens, 90 s. **Policy compilation
  then failed: the OpenAI credits were exhausted.**
- **Authored run** `e2ea_creditstack_mx629llv_e82f`, labelled `authored_without_llm`: owner-authored
  structured policies and user-authored scenarios. It runs approval → the real application → the
  independent evaluator → real Stripe → reconciliation → regression.

| Scenario | successful_pages: expected / app / Stripe | Outcome | processing_attempts |
|---|---|---|---|
| 70 earlier + 20 pages, 5 retried | 90 ($20.00) / 95 ($20.00) / 95, $0 metered + $20 fixed | **incorrect_consumption_no_monetary_discrepancy** | passed |
| 90 earlier + 20 pages, 5 retried (overage) | 110 ($22.00) / 115 ($23.00) / 115, $3.00 + $20.00 | **application_overbilling** | passed |
| 99 earlier + 2 pages (boundary) | 101 ($20.20) / 101 / 101, $0.20 + $20.00 | passed | passed |
| 90 earlier + 20 pages, 5 unreadable | 105 ($21.00) / 110 ($22.00) / 110 | application_overbilling | passed |
| Duplicate page notification | 3 / 3 / 3 | passed | passed |

The regression v1.0.0 → v1.1.0 (successful_pages) gives `unchanged_fail` for the retry cases. These
scenarios include a manual retry, so both revisions make the same attempts. The paired
no-manual-retry consequence (110 → 115) is covered by the private benchmarks and Phase 2C Stripe
evidence.

## Outstanding (blocked on OpenAI credits)
1. **CreditStack:** LLM policy compilation and AI-generated acceptance tests (the required "real
   AI-generated scenarios" run for this app).
2. **ResolveAI:** re-compile both policies with the clarified vocabulary, then re-run the suite and
   Smart Close regression to obtain determinate verdicts.
3. **ReportFlow:** optionally, a fully live re-run with the identifier fix. It is currently proven
   by the live run plus a labelled replay.

To resume, add OpenAI credits, then run:
```
NODE_USE_ENV_PROXY=1 OPENAI_API_KEY=proxy-injected STRIPE_SECRET_KEY=sk_test_proxy_injected RUN_SIGNING_SECRET=<random> npm run e2e -- --app creditstack
npm run e2e -- --app resolveai
```

## Limitations
- The policy vocabulary is intentionally small; anything else is reported as `unsupported_semantics`.
- **One billing period per scenario.** CreditStack scenarios that roll over are inconclusive, and
  there are no refunds or credits.
- **Evaluator inputs:**
  - ResolveAI silence is measured on the evaluator's own clock (`advance_clock` only), so
    exact-boundary timing can differ from the app's hourly job grid.
  - CreditStack expectations rely on the app's processing facts (attempt events), not on its
    metering.
- **Stripe granularity:** CreditStack meter events are grouped per runner step; ReportFlow and
  ResolveAI send one event per usage record.
- **Harness approvals:** the harness approves policies and suites on the owner's behalf, as recorded
  in the evidence. A real UI must show the plain-English policy and suite and require a human.
- **Previews only:** Stripe results are invoice previews; finalized invoices were proven once in
  Phase 1 (test clock).
