# ReportFlow — sample application, benchmarks and sandbox results (development-only doc)

> This document is **not** part of the exposed repository. It describes ground truth and must
> never be served by the repository connector.

## What it is
A miniature report-generation service in `demo-repositories/reportflow/`, executed for real by
ValueCompiler's runner and exposable (read-only) to the investigation agent.

- Entities: customer, report request, report execution (attempt), report artifact, completion
  notification, notification delivery, usage record, usage-ledger entry, activity entry.
- Lifecycle: request `open → fulfilled | unfulfilled (→ open → fulfilled)`; execution
  `queued → running → succeeded | failed`. Replays create a new execution of the same request
  (`trigger: "replay"`, `replayOf`). Invalid transitions raise typed domain errors.
- Non-billing logic: template registry + parameter validation, deterministic renderer
  (row counts, checksums, storage keys), activity log, at-least-once notification dispatcher.
- Billing: `src/billing/usage-metering.ts` subscribes to `notification.delivered`; the
  `UsageLedger` is idempotent on `usageKey` and logs ignored duplicates.

## Revisions (full snapshots under `revisions/<ref>/`)
| Ref | Commit message | Metering (only file that differs, plus CHANGELOG/package.json) |
|---|---|---|
| v1.0.0 (A) | Record report usage on completion | key `execution:<id>` for every successful execution |
| v1.1.0 (B) | Exclude replayed executions from usage (SUP-2291) | same, but skips `trigger === "replay"` |
| v1.2.0 (C) | Meter usage per report request (SUP-2317) | key `request:<id>` → first success per request |

No source in the exposed repository says which revision is right; each is a plausible policy.

## Execution interface (`lib/runner/`)
- `executeScenario(repoId, ref, actions)` → `ExecutionTrace` with, per step: facts, state
  transitions, notification deliveries, usage records, ledger entries (incl. ignored
  duplicates); plus all usage with `causedByStep` / `causedByAction`, and final state.
- Input is **actions only**. Actions are validated against the app's own Zod schema
  (`src/api/actions.ts`) before anything runs; domain errors stop the run (`status: rejected`).
- Deterministic: simulated clock (start `2026-11-02T09:00Z`, +60 s per action), sequential ids.
- Actions: `create_customer`, `submit_report_request`, `start_execution`, `complete_execution`,
  `replay_execution`, `redeliver_notification`; entities are named by caller references, so
  new combinations can be generated rather than chosen from predefined scenarios.
- Designed to extend to ResolveAI (actions that advance the simulated clock) and CreditStack
  (quantities > 1, seeded prior usage) via `SampleAppRevision` / `AppInstance`.

## Private benchmarks (`tests/benchmarks/reportflow/`)
- `scenarios.ts`: six scenarios as action lists.
- `reference-evaluator.ts`: ground truth from the action list only; imports nothing from the
  app, runner, ledger or Stripe; separate minimal model. Policies `per_successful_request`,
  `per_successful_execution`.
- `expectations.ts`: brief table entered by hand; tested against the reference evaluator.

### Local verdict matrix (identical to real Stripe results below)
| Scenario | Expected / request | Expected / execution | A | B | C |
|---|---:|---:|---:|---:|---:|
| s1 single success | 1 | 1 | 1 | 1 | 1 |
| s2 success + replay | 1 | 2 | 2 | 1 | 1 |
| s3 failure + replay | 1 | 1 | 1 | 0 | 1 |
| s4 identical requests | 2 | 2 | 2 | 2 | 2 |
| s5 all fail | 0 | 0 | 0 | 0 | 0 |
| s6 duplicate notification | 1 | 1 | 1 | 1 | 1 |
| **Total** | **$6** | **$7** | **$7** | **$5** | **$6** |

- Policy *per successful request*: A over-bills s2; B under-bills s3; C matches all.
- Policy *per successful execution*: A matches all; B under-bills s2 and s3; C under-bills s2.

## Stripe sandbox suite (`npm run sandbox:reportflow`)
Run `rf_mx5xior1_ogeeaw` (2026-12-02), evidence `evidence/stripe/reportflow-2026-12-02T09-37-30-069Z.json`:
18 cases (3 refs × 6 scenarios), 18 isolated customers, existing `$1` meter `vc_smoke_unit`.
All 18 settled (aggregation 51–72 s); every Stripe aggregate equalled the app ledger (no
ingestion mismatch). Stripe preview totals **A $7.00, B $5.00, C $6.00** vs expected **$6.00**.
- Overbilling via real Stripe: `v1.0.0.s2` — $2.00 billed, $1.00 expected.
- Underbilling via real Stripe: `v1.1.0.s3` — $0.00 billed, $1.00 expected.
- Matching: all of `v1.2.0`.
Stripe event identifiers: `rf.<runId>.<ref>.<scenario>.<usageKey>`, e.g.
`rf.rf_mx5xior1_ogeeaw.v1.0.0.s2_success_then_replay.execution:exe_0002`.

## Connector preparation (`lib/repository/manifest.ts`)
- `npm run manifest` (also `prebuild`) writes `lib/repository/manifest.generated.json`:
  repo metadata + per-revision file list with sha256/bytes/lines. Only `demo-repositories/*/revisions/*`
  files with `.ts/.md/.json` extensions; no dotfiles or symlinks.
- `tests/connector/source-parity.test.ts`: manifest is fresh; registry imports exactly the
  manifest revisions; each revision's import graph stays inside its root, uses only `zod`, and
  every reachable/`src` file is in the manifest; actual diffs equal declared `changedFiles`;
  denylist scan (benchmark/expected/overbill/underbill/correct/bug/fix/policy/ValueCompiler/keys).

## Known limitations / risks
- Zero-quantity cases "settle" trivially in Stripe (nothing was sent); the underbilling verdict
  for `v1.1.0.s3` rests on the app ledger (0 emitted) plus a Stripe preview of $0.00.
- Sandbox suite supports one app customer per case (all six benchmarks).
- The leak denylist is heuristic; review prose in new revisions manually.
- The optional data-revision dimension is not modelled (not observable in the app).
- Revision snapshots duplicate shared files by design; parity test guards drift.
