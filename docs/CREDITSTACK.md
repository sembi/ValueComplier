# CreditStack — sample application, benchmarks and Stripe results (development-only doc)

> Not part of the exposed repository. Describes ground truth; must never be served by the
> repository connector.

Customer-facing pricing (held by ValueCompiler, **not** written in the app):
"$20 per month, including 100 document-processing credits. Additional credits cost $0.20 each."

The commercial ambiguity is **what a credit is**: a successfully processed page, or every processing
attempt, including failures and retries. Both are legitimate commercial decisions.

## Application (`demo-repositories/creditstack/revisions/<ref>/`)
Same architecture as ReportFlow and ResolveAI: domain, store, services, events, billing, activity,
api, platform and jobs, plus a sandbox `worker/`. It imports only relative files and `zod`.

Separately modelled concepts:

| Concept | Where |
|---|---|
| Customer | `domain/customer.ts` |
| Billing period (monthly, rollover job) | `domain/billing-period.ts`, `services/billing-period-service.ts`, `jobs/period-rollover.ts` |
| Document | `domain/document.ts` |
| Page (stable `pg_` id independent of attempts, content hash) | `domain/page.ts` |
| Processing attempt (`initial`, `manual_retry`, `automatic_retry` in v1.1+; `succeeded` or `failed` with reason) | `domain/processing-attempt.ts` |
| Manual retry | `ProcessingService.retryPage` / `retryFailedPages` |
| Automatic retry (v1.1+) | `services/automatic-retry-service.ts` (driven by the internal `attempt.finished` event, never by notification redelivery) |
| Completion notification (one per attempt, at least once) | `domain/notification.ts`, `events/notification-dispatcher.ts` |
| Usage consumption event | `billing/usage-ledger.ts` (idempotent on `usageKey`, tagged with `periodId`) |
| Prior billing-period usage | real earlier processing in the open period; `billing/allowance.ts` is a display-only view |

**Lifecycles:**
- document: `uploaded → processing → processed | completed_with_failures (→ processing on retry)`
- page: `pending → processing → processed | failed (→ processing)`
- attempt: `running → succeeded | failed`

Invalid sequences are rejected, for example processing twice, retrying a processed page, or
redelivering before processing.

**Deterministic outcomes:** the sandbox OCR engine (`worker/ocr-engine.ts`) succeeds unless a failure
was planned at upload. Transient reasons (`ocr_timeout`, `rate_limited`) fail `failAttempts` times;
`unreadable_scan` and `unsupported_format` always fail.

**Actions:** `create_customer`, `upload_document` (pages, optional `contentSeed`, sandbox
`simulatedFailures`), `process_document`, `retry_page`, `retry_failed_pages` (a valid no-op when
nothing failed), `redeliver_notification`, `advance_clock`.

### Revisions
| Ref | Product change | Metering (`src/billing/usage-metering.ts`) |
|---|---|---|
| v1.0.0 | Manual retries only | every delivered completion notification, key `attempt:<id>` (successes and failures) |
| v1.1.0 | **Automatic retries** for transient failures (`MAX_AUTOMATIC_RETRIES = 2`) | **byte-identical to v1.0.0** (all `src/billing/*` hashes equal, tested) |
| v1.2.0 | Keeps automatic retries | successful completions only, key `page:<id>` (once per processed page) |

Changelogs describe releases in product terms only. Duplicate notifications are ignored by the
ledger in every revision and never create attempts (tested).

## Private benchmarks (`tests/benchmarks/creditstack/`)
- `reference-evaluator.ts` is independent. It reads the action list plus one documented product
  fact per revision (automatic retries: none / up to 2) and does not import the app. It has its own
  page and attempt model.
  - Policies: `successful_pages`, `all_attempts`.
  - Price: `$20 + max(0, units − 100) × $0.20`.
- The brief's table is entered by hand and checked against the evaluator for every revision:

| Scenario | Successful pages (units / invoice) | Attempt-metered (units / invoice) | v1.0.0 | v1.1.0 | v1.2.0 |
|---|---:|---:|---:|---:|---:|
| c1 90 prior + 20 successful pages | 110 / $22.00 | 110 / $22.00 | 110 | 110 | 110 |
| c2 90 prior + 20 pages, 5 fail then succeed on retry | 110 / $22.00 | 115 / $23.00 | 115 | 115 | 110 |
| c3 70 prior + same retry scenario | **90 / $20.00** | **95 / $20.00** | 95 | 95 | 90 |
| c4 99 prior + 1 page | 100 / $20.00 | 100 / $20.00 | 100 | 100 | 100 |
| c5 100 prior + 1 page | 101 / $20.20 | 101 / $20.20 | 101 | 101 | 101 |
| c6 90 prior + 15 successes + 5 unrecovered failures | 105 / $21.00 | 110 / $22.00 | 110 | 110 | 105 |
| c7 duplicate completion notifications | 110 | 110 | 110 | 110 | 110 |
| c8 independent pages with identical content | 110 | 110 | 110 | 110 | 110 |

- **Verdicts:**
  - Successful-pages policy: v1.0.0 and v1.1.0 overbill c2, c3 and c6; v1.2.0 matches all.
  - All-attempts policy: v1.0.0 and v1.1.0 match all; v1.2.0 underbills c2, c3 and c6.
- **c3:** 95 vs 90 credits with an identical $20.00 invoice. It is flagged as overbilling on
  quantity although the money matches.
- **Paired regression p1:** the same customer request (no manual retry) is run on v1.0.0 and v1.1.0.
  - Units: v1.0.0 emits **110**, v1.1.0 emits **115**.
  - The 5 extra attempts are `automatic_retry`, attributed to `system:automatic_retry` and caused by
    `process_document`. The billing code is unchanged.
  - Expected units: successful pages 105 → 110 (the pages are now really recovered); attempts 110 → 115.

## Stripe sandbox (`npm run sandbox:creditstack`)
- **Configuration:** reuses the Phase 1 hybrid config — meter `vc_credit_unit`, $20 licensed price,
  and the graduated price (100 units at $0, then $0.20).
- **What is sent:** CreditStack's own usage records, as total raw units including prior usage. There
  is one meter event per runner step that emitted usage (value = that step's units, identifier = a
  hash of its usage keys). Stripe computes the overage; no overage quantity or amount is ever sent.
- **Run** `cs_mx616h5c_7lsuve`, evidence `evidence/stripe/creditstack-2026-12-02T11-18-45-578Z.json`:
  11 isolated customers, all settled, about 2 min. The Stripe aggregate equals the app ledger in
  every case. The fixed line ($20.00, next period) and the metered tier lines (current period) are
  judged separately.

| Case | App units | Stripe agg / metered | Metered $ | Invoice | Expected (successful pages) | Usage | Invoice | Verdict |
|---|---:|---:|---:|---:|---:|---|---|---|
| v1.1.0 c1 | 110 | 110/110 | $2.00 | $22.00 | 110 / $22.00 | ok | ok | match |
| v1.1.0 c2 | 115 | 115/115 | $3.00 | $23.00 | 110 / $22.00 | WRONG | WRONG | overbilling |
| **v1.1.0 c3** | **95** | 95/95 | $0.00 | **$20.00** | **90 / $20.00** | **WRONG** | **ok** | **overbilling** |
| v1.1.0 c4 (boundary) | 100 | 100/100 | $0.00 | $20.00 | 100 / $20.00 | ok | ok | match |
| v1.1.0 c5 (boundary) | 101 | 101/101 | $0.20 | $20.20 | 101 / $20.20 | ok | ok | match |
| v1.1.0 c6 | 110 | 110/110 | $2.00 | $22.00 | 105 / $21.00 | WRONG | WRONG | overbilling |
| v1.2.0 c2 | 110 | 110/110 | $2.00 | $22.00 | 110 / $22.00 | ok | ok | match |
| v1.2.0 c3 | 90 | 90/90 | $0.00 | $20.00 | 90 / $20.00 | ok | ok | match |
| v1.2.0 c5 | 101 | 101/101 | $0.20 | $20.20 | 101 / $20.20 | ok | ok | match |
| v1.0.0 p1 | 110 | 110/110 | $2.00 | $22.00 | 105 / $21.00 | WRONG | WRONG | overbilling |
| v1.1.0 p1 | 115 | 115/115 | $3.00 | $23.00 | 110 / $22.00 | WRONG | WRONG | overbilling |

Under the alternative all-attempts policy, every v1.1.0 and v1.0.0 case matches, and v1.2.0
underbills c2 and c3.

## Limitations
- One billing period per scenario: no rollover, top-ups or monetary credit grants (out of MVP).
  Period rollover exists in the app and is unit-tested, not invoiced.
- **Meter-event granularity:** one event per runner step, not per usage record. This was done to
  stay within Stripe rate limits. Units, identifiers and idempotency are still derived only from the
  app's usage records.
- The evaluator's platform facts (automatic retries per revision) come from release notes, not code.
  If the code diverged from its release notes, the evaluator would not notice.
- Invoice previews only; finalized invoices were proven for this price configuration in Phase 1
  (test clock).
