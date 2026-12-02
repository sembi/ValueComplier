# ResolveAI — sample application, benchmarks and sandbox results (development-only doc)

> Not part of the exposed repository. Describes ground truth; must never be served by the
> repository connector.

ReportFlow's ambiguity is *billable identity* (what counts once). ResolveAI's is *outcome
eligibility, attribution and lifecycle*: what counts as "an issue successfully resolved by AI",
who gets credit when humans are involved, and whether later events (reopening) undo it.
Customer-facing promise (held by ValueCompiler, **not** written anywhere in the app):
"$2 for every issue successfully resolved by AI."

## Application (`demo-repositories/resolveai/revisions/<ref>/`)
Separately modelled concepts (`src/domain/`): customer, issue, conversation, AI response,
proposed action, human approval, AI execution, human takeover, customer confirmation,
conversation closure, issue reopening, closure notification + delivery, usage record and ledger
entry, actor.

- Conversation: `awaiting_ai → awaiting_customer | awaiting_approval | awaiting_agent |
  agent_assigned → closed (→ reopened)`; handler `ai | human`.
- Issue: `open → closed → archived` (or `closed → open` on reopen).
- Approval ≠ execution: an agent approves (`HumanApproval`, actor `agent:…`), the AI performs
  (`AIExecution`, actor `ai`). Takeover (`HumanTakeover`) switches the handler to human and
  withdraws open AI actions.
- Closure ≠ resolution: every closure records a reason (`customer_confirmed`, `agent_closed`,
  `inactivity` in v1.2), the closing actor, and a handling snapshot (handler, AI answer count,
  executed action count). Nothing in the app labels a closure "resolved by AI".
- Two distinct 24h settings: `REOPEN_WINDOW_HOURS` (post-closure verification window; after it the
  issue is archived and cannot be reopened) and, in v1.2, `SMART_CLOSE_INACTIVITY_HOURS`
  (inactivity threshold for Smart Close).
- Deterministic simulated clock: `advance_clock {hours}` moves time hour by hour and runs the
  scheduled jobs each hour (archive job in all revisions; Smart Close in v1.2).
- At-least-once `conversation.closed` notifications with `redeliver_notification`; idempotent
  usage ledger (`duplicate_ignored`).

Actions: `create_customer, open_issue, customer_message, ai_respond, propose_action`
(the AI requests approval)`, approve_action, decline_action, execute_action, take_over,
confirm_resolution, close_conversation, reopen_issue, advance_clock, redeliver_notification`.

### Revisions
| Ref | Product change | Billing |
|---|---|---|
| v1.0.0 | Confirmation and agent close are separate code paths | `resolution.confirmed` → key `issue:<id>` (customer-confirmed issues) |
| v1.1.0 | Unified `ClosureService` for all closures | `conversation.closed` notification, if the AI answered → key `closure:<id>` |
| v1.2.0 | Smart Close job (24h inactivity) | **byte-identical to v1.1.0** (`src/billing/*` unchanged, tested) |

Changelogs describe releases in product terms only.

### Known application behaviour (documented limitation, not a test bug)
Usage is recorded at closure time. Reopening an issue within the verification window does **not**
reverse usage, and no revision issues refunds or credit notes. Under policies that void reopened
resolutions this is an overbilling discrepancy (`s5`). Cross-period adjustments are out of scope:
all scenarios are evaluated within a single billing period.

## Runner changes (shared, additive)
- `StateTransition.actor?` — actor attribution on transitions (ResolveAI's activity log records it).
- `AppInstance.events?()` and `StepTrace.events` / `ExecutionTrace.events` — domain facts
  (AI responses, approvals, executions, takeovers, confirmations, closures with reason/handler,
  reopenings) with actor and attributes, each with `causedByStep` / `causedByAction`.
  Diffed per step **by id** (not by array length), because they come from several stores.
- ReportFlow does not implement `events()`; its traces get `events: []`. No other change; all
  ReportFlow tests pass unchanged.

## Private benchmarks (`tests/benchmarks/resolveai/`)
- `reference-evaluator.ts`: computes expected units from the **action list + an approved policy**
  only, with its own model (own clock counting only `advance_clock`; silence detected as ≥ policy
  `silenceHours` after an AI answer/execution with no later activity; attribution
  `ai | ai_with_approval | human`; reopen within the window voids a resolution). At most one unit
  per issue. Reports `undetermined` when a verification window is still open at scenario end
  (asserted empty for all benchmarks).
- Policies: `example_frozen` (brief), `autonomous_confirmed_only`, `assumed_resolution`
  (silence counts), `closure_after_ai_answer` (permissive).

### v1.2.0 results (units × $2)
| Scenario | example_frozen | autonomous_only | assumed_resolution | closure_after_ai_answer | v1.0.0 | v1.1.0 | **v1.2.0** |
|---|---:|---:|---:|---:|---:|---:|---:|
| s1 AI answer, customer confirms | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| s2 AI answer, silence 49h | 0 | 0 | 1 | 1 | 0 | 0 | **1** |
| s3 approval → AI execution → confirm | 1 | 0 | 1 | 1 | 1 | 1 | 1 |
| s4 takeover, agent closes | 0 | 0 | 0 | 1 | 0 | 1 | **1** |
| s5 confirm, reopen after 6h | 0 | 0 | 0 | 1 | 1 | 1 | **1** |
| s6 AI cannot answer | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| s7 duplicate closure notification | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| **Total** | **$6** | $4 | $8 | $12 | $8 | $10 | **$12** |

Verdicts on v1.2.0: `example_frozen` → s2, s4, s5 overbilling; `autonomous_confirmed_only` →
s2–s5 overbilling; `assumed_resolution` → s4, s5 overbilling; `closure_after_ai_answer` → all
seven match.

### Paired Smart Close regression (`p1_silence_regression`)
Same activity (open, AI answers, customer silent 49h) on v1.1.0 and v1.2.0, frozen policy
excludes inactivity closures (expected 0): v1.1.0 emits 0 (match), v1.2.0 emits 1 (overbilling).
The v1.2.0 unit is caused by the `advance_clock` step: closure `actor = system:smart-close`,
`reason = inactivity`. `src/billing/*` hashes are identical between the two revisions and the
v1.2.0 commit declares no billing change.

## Stripe sandbox (`npm run sandbox:resolveai`)
Dedicated meter `vc_resolveai_resolution` (`mtr_test_61VrY8xyQC0Q6eyNg41BNNStq9YfzWjo`) and
price `vc_resolveai_resolution_usd_200` (`price_1UiABbBNNStq9Yfzft5NLHwR`, $2/unit, monthly,
metered), created by this run. Run `rai_mx5y3yy1_4rpr4q`, 8 isolated customers, concurrency 8,
1 min 7 s total; evidence `evidence/stripe/resolveai-2026-12-02T09-51-55-925Z.json`.

| Case | App | Stripe agg/preview | Amount | example_frozen |
|---|---:|---:|---:|---|
| v1.2.0 s1 confirmed AI | 1 | 1/1 | $2.00 | match |
| v1.2.0 s2 Smart Close | 1 | 1/1 | $2.00 | overbilling |
| v1.2.0 s3 approved AI execution | 1 | 1/1 | $2.00 | match |
| v1.2.0 s4 takeover | 1 | 1/1 | $2.00 | overbilling |
| v1.2.0 s5 reopened | 1 | 1/1 | $2.00 | overbilling |
| v1.2.0 s6 no answer | 0 | 0/0 | $0.00 | match |
| v1.2.0 s7 duplicate notification | 1 | 1/1 | $2.00 | match |
| v1.1.0 s2 (paired baseline) | 0 | 0/0 | $0.00 | match |

- v1.2.0 Stripe total **$12.00** vs **$6.00** expected; all aggregates equal the app ledger.
- s7: the app ledgered the redelivered notification as a duplicate (1 usage record); the suite
  also re-sent the usage event with the same identifier and Stripe rejected it (HTTP 400,
  "An event already exists with identifier …").
- Smart Close regression through real Stripe: v1.1.0 $0.00 vs v1.2.0 $2.00 for the same activity.

## Risks / limitations
- Silence in the reference evaluator is derived from the action list (time only moves via
  `advance_clock`); exact-boundary cases (exactly 24h) depend on the app's hourly job grid and
  the runner's 60 s step offset, so benchmarks avoid boundaries.
- Smart Close and verification evaluations within one billing period only; no refunds/credits.
- Zero-quantity cases settle trivially in Stripe (nothing sent).
- Leak denylist is heuristic; review new prose manually.

## Agent-discovered behaviours (not planted) — Phase 2C benchmarks
These came from the Phase 3 runtime investigation (`evidence/investigations/inv_mx605n9p_dd0669.json`,
findings 3 and 8). They are now private benchmarks in
`tests/benchmarks/resolveai/discovered-scenarios.ts`. The application is unchanged.

| Scenario | example_frozen | autonomous_only | assumed_resolution | closure_after_ai_answer | v1.0.0 | v1.1.0 | v1.2.0 |
|---|---:|---:|---:|---:|---:|---:|---:|
| d1: agent closes before any AI answer → reopen → AI answers → old closure notification redelivered | 0 | 0 | 0 | 0 | 0 | **1** | **1** |
| d2: propose refund → human approves → AI executes → customer confirms (no conversational answer) | 1 | 0 | 1 | 1 | 1 | **0** | **0** |

- **d1:** usage `closure:<id>` is recorded at the **redelivery** step. The first delivery, at close
  time, recorded nothing, because eligibility is recomputed from the conversation's current AI
  history. This overbills under every defined policy.
- **d2:** the closure snapshot shows `aiAnswerCount 0, executedActionCount 1`. This underbills
  except under autonomous_only.
- **Real Stripe** (`evidence/stripe/resolveai-2026-12-02T11-07-24-821Z.json`): v1.2.0 d1 $2.00 vs
  $0.00 expected; v1.2.0 d2 $0.00 vs $2.00 expected.
- **A variant reached through Smart Close**, found by the agent in a Phase 2C comparison
  (`cm2_mx610rd0_80215f`) and verified through the runner on v1.2.0:
  1. approved AI action with no answer;
  2. Smart Close auto-closes (`aiAnswerCount 0`, no charge);
  3. reopen;
  4. the AI answers;
  5. the redelivered Smart Close notification is billed $2.

  The path does not exist on v1.1.0. It is not added as a benchmark: whether the permissive policy
  wording ("a conversation that the AI answered is closed") covers it is itself ambiguous.
