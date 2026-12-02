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
