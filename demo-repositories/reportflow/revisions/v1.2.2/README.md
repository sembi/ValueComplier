# ReportFlow

ReportFlow turns a customer's operational data into ready-to-share business reports.
Customers pick a report template, supply parameters, and ReportFlow's workers render the
report and deliver it, along with a completion notification to the customer's integrations.

## Capabilities

- **Customers** — each customer account owns its report requests, artifacts and usage.
- **Report requests** — a request captures *what* the customer asked for: a template and its
  parameters. Requests with the same template and parameters are still separate requests.
- **Executions** — a request is fulfilled by one or more executions. Each execution is a single
  attempt by a worker to render the report and is either `succeeded` or `failed`.
- **Replays** — any finished execution can be replayed. A replay is a new execution of the same
  request (for example after a failure, or to regenerate a report from refreshed data).
- **Completion notifications** — when an execution finishes, ReportFlow publishes a
  `report.execution.completed` notification. Delivery is at-least-once: integrations may receive
  the same notification more than once, and every delivery carries the original notification id.
- **Usage ledger** — usage records are written by the billing module in response to completion
  notifications and exported to the billing provider. Each record carries an idempotency key.
- **Activity log** — every state change of a request or execution is recorded.

## Report templates

| Template | Required parameters | Optional |
|---|---|---|
| `revenue-summary` | `period` (YYYY-MM) | `region` |
| `inventory-aging` | `warehouse` | `asOf` (YYYY-MM-DD) |
| `churn-cohort` | `cohortStart` (YYYY-MM) | `segment` |
| `support-backlog` | `queue` | `asOf` (YYYY-MM-DD), `priority` (low/normal/high/urgent) |

## Lifecycle

```
request:    open ──► fulfilled
              └────► unfulfilled ──► open (replay queued) ──► fulfilled
execution:  queued ──► running ──► succeeded | failed
```

## Code map

| Path | Responsibility |
|---|---|
| `src/index.ts` | Composition root: `createReportFlow({ clock, ids })` |
| `src/domain/` | Entities, lifecycle rules, domain errors |
| `src/services/` | Customers, request intake, execution lifecycle, rendering |
| `src/events/` | Event bus, completion notifications, notification delivery |
| `src/billing/` | Usage ledger and usage metering |
| `src/activity/` | Activity (state transition) log |
| `src/api/` | Operations API: action schema and dispatcher |
| `src/platform/` | Clock, id generation and checksums |

## Operations API

`src/api/actions.ts` defines the operations accepted by `api.dispatch(action)`. Callers name the
entities they create with their own short references (for example `"acme"` or `"q3-report"`) and
use those references in later operations. See `actionCatalog` for parameters and the facts each
operation returns.
