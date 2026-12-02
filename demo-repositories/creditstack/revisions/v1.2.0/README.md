# CreditStack

CreditStack extracts structured data from business documents (invoices, receipts, forms) with
AI-assisted OCR. Customers upload documents; every page is processed by the extraction engine,
and results are delivered to the customer's integrations.

Plans are monthly. Each billing period includes a number of document-processing credits
(`INCLUDED_CREDITS_PER_PERIOD`); consumption beyond that is charged by the billing provider.

## Concepts

| Concept | Description |
|---|---|
| Customer | A business account. |
| Billing period | A monthly period (`BILLING_PERIOD_DAYS`). Credit consumption is attributed to the open period. |
| Document | An uploaded file of one or more pages. |
| Page | One page of a document, with a stable page id and a content hash. |
| Processing attempt | One run of the extraction engine on one page: `succeeded` or `failed` (with a failure reason). |
| Retry | A further attempt for a failed page: started by the customer (manual), or by the platform after a transient failure (automatic, up to `MAX_AUTOMATIC_RETRIES` per page). |
| Processing notification | `page.processing.completed`, published once per attempt and delivered at least once. |
| Credit consumption | A usage record in the credit ledger, exported to the billing provider. |
| Allowance | The customer-facing view of included credits used and remaining in the current period. |

## Lifecycle

```
document: uploaded → processing → processed | completed_with_failures (→ processing on retry)
page:     pending → processing → processed | failed (→ processing on retry)
attempt:  running → succeeded | failed
```

Failure reasons: `ocr_timeout` and `rate_limited` are transient (a later attempt can succeed);
`unreadable_scan` and `unsupported_format` are not. Transient failures are retried automatically
(`src/services/automatic-retry-service.ts`); customers can still retry failed pages themselves.

## Code map

| Path | Responsibility |
|---|---|
| `src/index.ts` | Composition root: `createCreditStack({ clock, ids })` |
| `src/config.ts` | Plan and product settings |
| `src/domain/` | Entities, lifecycle rules, domain errors |
| `src/services/` | Customers, billing periods, uploads, processing |
| `src/worker/` | Extraction engine (sandbox engine with planned failures for demos and tests) |
| `src/events/` | Event bus, notification delivery |
| `src/billing/` | Credit ledger, usage metering, allowance view |
| `src/jobs/` | Scheduled jobs (billing period rollover) |
| `src/api/` | Operations API: action schema and dispatcher |

## Operations API

`src/api/actions.ts` defines the operations accepted by `api.dispatch(action)`. Callers name
entities with their own short references. In the sandbox, `upload_document` can plan page
failures for the extraction engine, and `advance_clock` moves time forward.
