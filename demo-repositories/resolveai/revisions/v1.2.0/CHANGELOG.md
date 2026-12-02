# Changelog

## 1.2.0
- Smart Close: conversations waiting on the customer are closed automatically after 24 hours
  of inactivity (`SMART_CLOSE_INACTIVITY_HOURS`). Closure reason `inactivity`, closed by
  `system:smart-close`. Reduces stale conversations in agent queues.

## 1.1.0
- Conversations now end through a single closure workflow, whichever way they close
  (customer confirmation or agent close). Every closure records a reason, who closed it and
  a handling snapshot, and publishes a `conversation.closed` notification.
- Usage: AI resolutions are recorded from `conversation.closed` notifications for
  conversations the AI answered.

## 1.0.0
- Issues, conversations and the AI assistant (answers, proposed actions).
- Agent approvals for AI-proposed account actions; the AI performs approved actions.
- Agent takeover, agent close, customer confirmation.
- Customers can reopen a closed issue for 24 hours, after which it is archived.
- Usage: AI resolutions are recorded when the customer confirms the problem is solved.
