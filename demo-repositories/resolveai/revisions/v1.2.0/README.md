# ResolveAI

ResolveAI is an AI-first support desk. When an end customer writes in, the ResolveAI assistant
answers first; support agents step in to approve sensitive account changes or to take a
conversation over entirely.

## Concepts

| Concept | Description |
|---|---|
| Customer | A business using ResolveAI for its own end customers. Usage is recorded per customer. |
| Issue | A problem raised by an end customer. Each issue has one conversation. |
| Conversation | The message thread for an issue, handled by the AI or, after a takeover, by an agent. |
| AI response | A reply from the assistant: an answer, or a hand-off when it cannot help. |
| Proposed action | An account change the assistant wants to make (refund, replacement order, password reset, plan change). |
| Human approval | An agent approving or declining a proposed action. Approving does not perform it. |
| AI execution | The assistant carrying out an approved action. |
| Human takeover | An agent taking the conversation over; the assistant stops replying. |
| Customer confirmation | The end customer stating their problem is solved. |
| Conversation closure | The end of a conversation, with a reason, who closed it and a handling snapshot. |
| Issue reopening | The end customer reopening a closed issue. |
| Usage record | A metered `ai_resolutions` unit written by the billing module and exported to the billing provider. |

## Lifecycle

```
conversation: awaiting_ai ──answer──► awaiting_customer ──confirm / Smart Close──► closed
                 │   └─cannot answer─► awaiting_agent                  ▲
                 └─propose─► awaiting_approval ─approve/decline─► awaiting_ai
              any open state ──take over──► agent_assigned ──agent close──┘
issue:        open ──► closed ──(24h reopen window ends)──► archived
                        └──reopen──► open
```

- Customers can reopen a closed issue during the reopen window (`REOPEN_WINDOW_HOURS` in
  `src/config.ts`). After that the issue is archived and follow-ups need a new issue.
- Closure notifications (`conversation.closed`) are delivered at least once; integrations may
  receive the same notification more than once.
- Hourly jobs (`src/jobs/`) run on a schedule.

## Smart Close

Support queues used to fill up with conversations where the assistant had replied and the
customer never came back. Smart Close closes a conversation that is waiting on the customer
after `SMART_CLOSE_INACTIVITY_HOURS` without activity (`src/jobs/smart-close.ts`). The closure
reason is `inactivity` and it is closed by `system:smart-close`. Like any closure, it starts the
reopen window and publishes a `conversation.closed` notification.

## Code map

| Path | Responsibility |
|---|---|
| `src/index.ts` | Composition root: `createResolveAI({ clock, ids })` |
| `src/config.ts` | Product settings |
| `src/domain/` | Entities, lifecycle rules, domain errors |
| `src/services/` | Issues, conversations, assistant, approvals, closures |
| `src/jobs/` | Scheduled jobs |
| `src/events/` | Event bus, notification delivery |
| `src/billing/` | Usage ledger and usage metering |
| `src/activity/` | Activity (state transition) log with actors |
| `src/api/` | Operations API: action schema and dispatcher |

## Operations API

`src/api/actions.ts` defines the operations accepted by `api.dispatch(action)`. Callers name
entities with their own short references. `advance_clock` is available when ResolveAI runs with a
controllable clock (sandbox and simulation); it moves time forward hour by hour and runs the
scheduled jobs each hour.
