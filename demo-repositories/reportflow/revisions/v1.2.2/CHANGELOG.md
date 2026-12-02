# Changelog

## 1.2.2
- Internal: the artifact checksum helper moved to `src/platform/checksum.ts`.
- Docs: code map updated.

## 1.2.1
- New report template: `support-backlog` (open tickets per queue, optional `asOf` date and
  `priority` filter).

## 1.2.0
- Usage: usage is recorded per report request, keyed by the request id. Replays and
  executions after a failure are attributed to the request they belong to (SUP-2317).

## 1.1.0
- Usage: replayed executions no longer record usage (SUP-2291).

## 1.0.0
- Report requests, executions and replays.
- Completion notifications with at-least-once delivery.
- Usage ledger: usage is recorded when report executions complete.
